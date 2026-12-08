//! 请求生命周期 trace / model-io 审计 / 编译期 build identity。
use super::*;

/// 调 dev GW `/invoke/stream` **一轮**：content 分片 emit `Chunk`；收到 `tool_calls` → 返回 ToolCalls
/// （**不** emit Done，交客户端执行工具后续轮）。本边界只发送非终态 Chunk；完成或错误作为
/// `RoundOutcome` 返回，由 AG Runtime 的 terminal latch 统一发送唯一终态。密钥不经客户端
/// （GW 用 env/BYOK，X-FORBID-001）。

pub(crate) fn request_trace_enabled() -> bool {
    std::env::var("BINDER_PROMPT_AUDIT")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

// Explicit local-development opt-in: these records contain document/history text.
// Never enable this from a model instruction, IPC request, or a release build.
pub(crate) fn model_io_audit_allowed(development_build: bool, configured: Option<&str>) -> bool {
    development_build
        && configured.is_some_and(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
}

// Some terminal/CLI collectors truncate a physical line at 64 KiB. Bound the
// serialized line, not character count: JSON escaping and CJK change byte size.
#[cfg(test)]
pub(crate) fn model_io_audit_lines(record: &serde_json::Value) -> Vec<String> {
    use sha2::{Digest, Sha256};
    const PREFIX: &str = "[MODEL-IO-AUDIT] ";
    const MAX_LINE_BYTES: usize = 8192;
    let serialized = record.to_string();
    if PREFIX.len() + serialized.len() + 1 <= MAX_LINE_BYTES {
        return vec![format!("{PREFIX}{serialized}")];
    }
    let mut fragments = Vec::new();
    let mut start = 0;
    while start < serialized.len() {
        let mut end = (start + 1024).min(serialized.len());
        while !serialized.is_char_boundary(end) {
            end -= 1;
        }
        fragments.push(&serialized[start..end]);
        start = end;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let hash = format!("{:x}", Sha256::digest(serialized.as_bytes()));
    fragments.iter().enumerate().map(|(index, fragment)| {
        let part = serde_json::json!({
            "audit_marker":"[MODEL-IO-AUDIT]", "version":2, "phase":"record_fragment",
            // Full identity remains in the reconstructed record; bound repeated metadata too.
            "turn_id":record["turn_id"].as_str().map(|value| value.chars().take(128).collect::<String>()),
            "model_call_round":record["model_call_round"].as_u64(),
            "record_phase":record["phase"].as_str().map(|value| value.chars().take(64).collect::<String>()), "record_id":id,
            "part_index":index+1, "total_parts":fragments.len(),
            "total_utf8_bytes":serialized.len(), "record_sha256":hash,
            "fragment":fragment, "warning":"LOCAL DEBUG PLAINTEXT; do not publish or commit",
        });
        format!("{PREFIX}{part}")
    }).collect()
}

#[cfg(test)]
pub(crate) fn write_model_io_record(
    writer: &mut impl std::io::Write,
    record: &serde_json::Value,
) -> std::io::Result<()> {
    for line in model_io_audit_lines(record) {
        writeln!(writer, "{line}")?;
    }
    writer.flush()
}

#[cfg(test)]
pub(crate) fn open_model_io_file(
    directory: &std::path::Path,
) -> std::io::Result<(std::path::PathBuf, std::fs::File)> {
    let path = directory.join(format!(
        "binder-model-io-{}-{}.jsonl",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&path)?;
    Ok((path, file))
}

pub(crate) fn emit_model_io_record(record: &serde_json::Value) {
    if let Some(payload_ref) = crate::ag::dev_log::emit_model_io(record) {
        let phase = record["phase"].as_str().unwrap_or("unknown");
        if phase == "response_event" {
            return;
        }
        let turn_id = record["turn_id"].as_str();
        let round_index = record["model_call_round"].as_u64().map(|v| v as usize);
        crate::ag::dev_log::emit(
            "ENT_GW",
            "TRACE",
            turn_id,
            None,
            round_index,
            &format!("gw.model_io.{phase}"),
            &format!("bytes={}", payload_ref.byte_len.unwrap_or(0)),
            Some(payload_ref),
            None,
        );
    }
}

// Rebuild a fixed numeric/hash vocabulary; never persist arbitrary provider objects.
pub(crate) fn completion_accounting(raw: &serde_json::Value) -> serde_json::Value {
    let number = |value: &serde_json::Value| value.as_u64().filter(|n| *n <= 9_007_199_254_740_991);
    let usage = raw.get("usage").filter(|u| u.is_object()).map(|usage| {
        serde_json::json!({"promptTokens":number(&usage["promptTokens"]),
            "completionTokens":number(&usage["completionTokens"]),"totalTokens":number(&usage["totalTokens"]),
            "reasoningTokens":number(&usage["reasoningTokens"]),
            "cacheReadTokens":number(&usage["cacheReadTokens"]),
            "cacheWriteTokens":number(&usage["cacheWriteTokens"])})
    });
    let safe_tool_name = |value: &serde_json::Value| {
        value.as_str()
            .filter(|name| !name.is_empty() && name.len() <= 64)
            .filter(|name| name.bytes().all(|b| b.is_ascii_alphanumeric() || b"_:-.".contains(&b)))
            .map(str::to_owned)
    };
    let pending = raw["pendingToolArguments"].as_array().map(|calls| calls.iter().take(16).map(|call| {
        let hash = call["argumentsSha256"].as_str().filter(|s| s.len()==64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
        serde_json::json!({"toolIndex":number(&call["toolIndex"]),"toolName":safe_tool_name(&call["toolName"]),
            "argumentsUtf8Bytes":number(&call["argumentsUtf8Bytes"]),
            "argumentsSha256":hash,"jsonValid":call["jsonValid"].as_bool()})
    }).collect::<Vec<_>>());
    // 截断时网关可附带有界参数预览；只用于显式 model-io 审计，绝不进入常开 trace。
    let previews = raw["pendingToolArgumentPreviews"].as_array().map(|items| items.iter().take(8).filter_map(|item| {
        let preview = item["preview"].as_str()?;
        Some(serde_json::json!({"toolIndex":number(&item["toolIndex"]),"toolName":safe_tool_name(&item["toolName"]),
            "preview":preview.chars().take(400).collect::<String>()}))
    }).collect::<Vec<_>>());
    serde_json::json!({"requestedMaxTokens":number(&raw["requestedMaxTokens"]),"usage":usage,
        "pendingToolArguments":pending,"pendingToolArgumentPreviews":previews})
}

pub(crate) fn serialized_chars(value: &serde_json::Value) -> usize {
    serde_json::to_string(value)
        .map(|serialized| serialized.chars().count())
        .unwrap_or(0)
}

pub(crate) fn request_shape(messages: &serde_json::Value, tools: &serde_json::Value) -> serde_json::Value {
    let messages_chars = serialized_chars(messages);
    let tools_chars = serialized_chars(tools);
    serde_json::json!({
        "message_count": messages.as_array().map_or(0, Vec::len),
        "tool_count": tools.as_array().map_or(0, Vec::len),
        "serialized_messages_chars": messages_chars,
        "serialized_tools_chars": tools_chars,
        "estimated_input_tokens": (messages_chars + tools_chars + 3) / 4,
    })
}

pub(crate) struct RequestLifecycleTrace {
    pub(crate) enabled: bool,
    pub(crate) model_io_enabled: bool,
    pub(crate) turn_id: String,
    pub(crate) round_index: usize,
    pub(crate) attempt: u32,
    pub(crate) started_at: std::time::Instant,
    pub(crate) terminal_emitted: bool,
}

impl RequestLifecycleTrace {
    pub(crate) fn new(turn_id: &str, round_index: usize) -> Self {
        Self {
            enabled: request_trace_enabled(),
            model_io_enabled: model_io_audit_allowed(
                crate::ag::dev_log::track_b_enabled(),
                std::env::var("BINDER_MODEL_IO_AUDIT").ok().as_deref(),
            ),
            turn_id: turn_id.to_string(),
            round_index,
            attempt: 1,
            started_at: std::time::Instant::now(),
            terminal_emitted: false,
        }
    }

    pub(crate) fn elapsed_ms(&self) -> u64 {
        self.started_at.elapsed().as_millis().min(u64::MAX as u128) as u64
    }

    #[cfg(test)]
    pub(crate) fn record(&self, phase: &str, details: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "trace_marker": "[REQUEST-TRACE]",
            "turn_id": self.turn_id,
            "model_call_round": self.round_index,
            "phase": phase,
            "elapsed_ms": self.elapsed_ms(),
            "details": details,
        })
    }

    pub(crate) fn emit(&self, phase: &str, details: serde_json::Value) {
        if !self.enabled && !crate::ag::dev_log::track_a_enabled() {
            return;
        }
        let level = if phase.contains("error") || phase.contains("failed") || phase.contains("rejected") {
            "ERROR"
        } else {
            "INFO"
        };
        crate::ag::dev_log::emit(
            "ENT_GW",
            level,
            Some(&self.turn_id),
            None,
            Some(self.round_index),
            &format!("gw.{phase}"),
            &format!("elapsed_ms={}", self.elapsed_ms()),
            None,
            Some(details),
        );
    }

    pub(crate) fn model_io_record(
        &self,
        phase: &str,
        details: serde_json::Value,
    ) -> Option<serde_json::Value> {
        self.model_io_enabled.then(|| {
            serde_json::json!({
                "audit_marker": "[MODEL-IO-AUDIT]",
                "version": 1,
                "warning": "LOCAL DEBUG ONLY: contains plaintext prompts, document/history text and model output; do not publish or commit",
                "boundary": "client_gateway_normalized_not_provider_raw_sse",
                "turn_id": self.turn_id,
                "model_call_round": self.round_index,
                "phase": phase,
                "elapsed_ms": self.elapsed_ms(),
                "details": details,
            })
        })
    }

    pub(crate) fn emit_model_io(&self, phase: &str, details: serde_json::Value) {
        if let Some(record) = self.model_io_record(phase, details) {
            emit_model_io_record(&record);
        }
    }

    pub(crate) fn model_io_response(
        &self,
        event: &GatewaySseEvent,
        event_seq: usize,
    ) -> Option<serde_json::Value> {
        if !self.model_io_enabled {
            return None;
        }
        let response = match event {
            GatewaySseEvent::Chunk(text) => serde_json::json!({"text": text}),
            GatewaySseEvent::ToolCalls(calls, _, _, _) => {
                use sha2::{Digest, Sha256};
                serde_json::json!({"tool_calls": calls.iter().map(|call| {
                    let json_error = serde_json::from_str::<serde_json::Value>(&call.arguments)
                        .err().map(|error| serde_json::json!({
                            "category": format!("{:?}", error.classify()),
                            "line": error.line(), "column": error.column(),
                        }));
                    serde_json::json!({
                        "id": call.id, "name": call.name,
                        "arguments": call.arguments,
                        "arguments_utf8_bytes": call.arguments.len(),
                        "arguments_sha256": format!("{:x}", Sha256::digest(call.arguments.as_bytes())),
                        "arguments_json_error": json_error,
                    })
                }).collect::<Vec<_>>()})
            }
            GatewaySseEvent::Done(reason, proof, accounting) => {
                serde_json::json!({"stop_reason": reason,"text_proof":proof,"completion_observation":accounting})
            }
            GatewaySseEvent::Progress(phase) => serde_json::json!({"phase": phase}),
            // Error messages can echo upstream credentials; keep fixed error metadata only.
            GatewaySseEvent::Error(error, _, cause_code) => {
                serde_json::json!({
                    "code": error.code,
                    "retriable": error.retriable,
                    "causeCode": cause_code,
                })
            }
        };
        self.model_io_record(
            "response_event",
            serde_json::json!({
                "event_seq": event_seq, "event": event.kind(), "response": response,
            }),
        )
    }

    pub(crate) fn finish(&mut self, phase: &str, details: serde_json::Value) {
        self.emit(phase, details);
        self.emit_model_io(
            "request_finished",
            serde_json::json!({"terminal_phase": phase}),
        );
        self.terminal_emitted = true;
    }
}

impl Drop for RequestLifecycleTrace {
    fn drop(&mut self) {
        if !self.terminal_emitted {
            self.emit_model_io(
                "request_future_dropped",
                serde_json::json!({
                    "outcome": "not_confirmed_complete",
                }),
            );
        }
        if self.enabled && !self.terminal_emitted {
            self.emit(
                "request_future_dropped",
                serde_json::json!({
                    "outcome": "cancelled_or_aborted",
                }),
            );
        }
    }
}

pub(crate) fn runtime_build_id() -> &'static str {
    static ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ID.get_or_init(|| {
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        for source in [
            include_str!("mod.rs"),
            include_str!("assist.rs"),
            include_str!("catalog.rs"),
            include_str!("client.rs"),
            include_str!("gate.rs"),
            include_str!("sse.rs"),
            include_str!("stream.rs"),
            include_str!("trace.rs"),
            include_str!("web.rs"),
            include_str!("../../ag/model_output.rs"),
            include_str!("../../ag/turn_tool_loop.rs"),
            include_str!("../../ag/turn_loop_batch.rs"),
            include_str!("../../ag/turn_loop_budget.rs"),
            include_str!("../../ag/turn_loop_provider.rs"),
            include_str!("../../ag/turn_core_adapter.rs"),
            include_str!("../../ag/turn_runtime.rs"),
            include_str!("../../ag/task.rs"),
            include_str!("../../ag/prompt_runtime.rs"),
            include_str!("../../ag/turn_prompt.rs"),
            include_str!("../../ag/edit_projection.rs"),
            include_str!("../../ag/edit_types.rs"),
            // 编辑门禁与提案构造也属于运行时契约：纳入构建号，避免"代码变了、构建号没变"
            // 让真实窗口无法证明跑的是哪一版。
            include_str!("../../ag/edit_support.rs"),
            include_str!("../../ag/block_ops.rs"),
            include_str!("../../ag/bdocx_capabilities.rs"),
        ] {
            hash.update(source.as_bytes());
        }
        format!("{:x}", hash.finalize())
    })
}

