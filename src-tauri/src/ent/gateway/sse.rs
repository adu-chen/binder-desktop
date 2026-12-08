//! 归一化 SSE 事件解析与解码。
use super::*;
use crate::ipc::IpcError;

/// GW 回传的一次工具调用（OpenAI function-calling 累积结果）。
#[derive(Debug, Clone, serde::Deserialize)]

pub struct GwToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String, // JSON 字符串（工具参数）
}

/// 一轮 GW 调用的结果：模型给出最终内容（Done）或请求执行工具（ToolCalls，含可选厂商不透明思考签名状态，需客户端执行后再续轮）。
pub enum RoundOutcome {
    Done { stop_reason: String },
    ToolCalls(Vec<GwToolCall>, Option<serde_json::Value>),
    Failed(IpcError),
}

pub(crate) enum GatewaySseEvent {
    Chunk(String),
    Progress(&'static str),
    ToolCalls(
        Vec<GwToolCall>,
        Option<serde_json::Value>,
        Option<serde_json::Value>,
        Option<serde_json::Value>,
    ),
    Done(String, Option<serde_json::Value>, Option<serde_json::Value>),
    Error(IpcError, Option<u64>, Option<String>),
}

impl GatewaySseEvent {
    pub(crate) fn kind(&self) -> &'static str {
        match self {
            Self::Chunk(_) => "chunk",
            Self::Progress(_) => "progress",
            Self::ToolCalls(..) => "tool_calls",
            Self::Done(..) => "done",
            Self::Error(..) => "error",
        }
    }
}

pub(crate) fn invalid_sse_event(message: &str) -> IpcError {
    IpcError::new("AG_GW_STREAM_INVALID_JSON", message, true, false)
}

pub(crate) fn incomplete_sse_event(message: &str) -> IpcError {
    IpcError::new("AG_GW_STREAM_INCOMPLETE", message, true, false)
}

pub(crate) fn parse_gateway_sse_frame(raw: &[u8]) -> Result<(GatewaySseEvent, usize), IpcError> {
    let raw = std::str::from_utf8(raw)
        .map_err(|_| invalid_sse_event("模型流事件包含非法 UTF-8，不能继续使用"))?;
    let normalized = raw.replace("\r\n", "\n");
    let (mut event, mut data) = (None, None);
    for line in normalized.lines() {
        if let Some(value) = line.strip_prefix("event:") {
            if event.replace(value.trim()).is_some() {
                return Err(invalid_sse_event("模型流事件重复声明 event 字段"));
            }
        } else if let Some(value) = line.strip_prefix("data:") {
            if data.replace(value.trim()).is_some() {
                return Err(invalid_sse_event("模型流事件重复声明 data 字段"));
            }
        } else {
            return Err(invalid_sse_event("模型流包含无法识别的 SSE 字段"));
        }
    }
    let event = event
        .filter(|value| !value.is_empty())
        .ok_or_else(|| invalid_sse_event("模型流事件缺少 event 字段"))?;
    let data = data
        .filter(|value| !value.is_empty())
        .ok_or_else(|| invalid_sse_event("模型流事件缺少 data 字段"))?;
    let data_chars = data.chars().count();
    let json: serde_json::Value = serde_json::from_str(data).map_err(|_| {
        invalid_sse_event("模型流事件包含非法 JSON，本次响应不可继续使用，请显式重试。")
    })?;
    let invalid_shape = || invalid_sse_event("模型流事件 JSON 结构非法，本次响应不可继续使用");
    let parsed = match event {
        "chunk" => GatewaySseEvent::Chunk(
            json.get("text")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(invalid_shape)?
                .to_string(),
        ),
        "progress" => {
            let Some(fields) = json.as_object() else {
                return Err(invalid_shape());
            };
            if fields.len() != 1 {
                return Err(invalid_shape());
            }
            let phase = match fields.get("phase").and_then(serde_json::Value::as_str) {
                Some("reasoning") => "reasoning",
                Some("upstream") => "upstream",
                Some("tool_arguments") => "tool_arguments",
                _ => return Err(invalid_shape()),
            };
            GatewaySseEvent::Progress(phase)
        }
        "tool_calls" => {
            let items = json
                .get("tool_calls")
                .and_then(serde_json::Value::as_array)
                .filter(|items| !items.is_empty())
                .ok_or_else(invalid_shape)?;
            let mut calls = Vec::with_capacity(items.len());
            let mut ids = std::collections::HashSet::new();
            for item in items {
                let call: GwToolCall =
                    serde_json::from_value(item.clone()).map_err(|_| invalid_shape())?;
                if call.id.trim().is_empty()
                    || call.name.trim().is_empty()
                    || !ids.insert(call.id.clone())
                {
                    return Err(invalid_shape());
                }
                calls.push(call);
            }
            GatewaySseEvent::ToolCalls(
                calls,
                json.get("argument_proofs").cloned(),
                json.get("usage").filter(|v| v.is_object()).cloned(),
                json.get("reasoning_state").filter(|v| v.is_object()).cloned(),
            )
        }
        "done" => {
            let reason = json
                .get("stop_reason")
                .and_then(serde_json::Value::as_str)
                .filter(|reason| !reason.is_empty())
                .ok_or_else(invalid_shape)?;
            if !matches!(
                reason,
                "stop" | "end_turn" | "stop_sequence" | "length" | "max_tokens" | "content_filter" | "pause_turn"
            ) {
                return Err(invalid_shape());
            }
            GatewaySseEvent::Done(
                reason.to_string(),
                json.get("text_proof").cloned(),
                json.get("completion_observation")
                    .filter(|value| value.is_object())
                    .map(completion_accounting),
            )
        }
        "error" => {
            let raw_code = json
                .get("code")
                .and_then(serde_json::Value::as_str)
                .filter(|code| !code.is_empty())
                .ok_or_else(invalid_shape)?;
            let message = json
                .get("message")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(invalid_shape)?;
            let raw_retriable = json
                .get("retriable")
                .and_then(serde_json::Value::as_bool)
                .ok_or_else(invalid_shape)?;
            let error_kind = json
                .get("error_kind")
                .and_then(serde_json::Value::as_str);
            let (code, retriable) = match error_kind {
                Some("quota_exceeded") => ("AG_QUOTA_EXCEEDED", false),
                Some("context_overflow") => ("GW_CONTEXT_OVERFLOW", false),
                _ => (raw_code, raw_retriable),
            };
            let retry_after_ms = json
                .get("retry_after_ms")
                .and_then(serde_json::Value::as_u64)
                .map(|ms| ms.min(30_000));
            let cause_code = json
                .get("causeCode")
                .or_else(|| json.get("cause_code"))
                .and_then(serde_json::Value::as_str)
                .and_then(sanitize_ascii_trace_header)
                .map(str::to_string);
            GatewaySseEvent::Error(
                IpcError::new(code, message, retriable, false),
                retry_after_ms,
                cause_code,
            )
        }
        _ => return Err(invalid_sse_event("模型流包含未知 SSE 事件")),
    };
    Ok((parsed, data_chars))
}

#[derive(Default)]
pub(crate) struct GatewaySseDecoder {
    pending: Vec<u8>,
    completion_seen: bool,
}

impl GatewaySseDecoder {
    pub(crate) fn push(&mut self, bytes: &[u8]) {
        self.pending.extend_from_slice(bytes);
    }

    pub(crate) fn next_event(&mut self) -> Option<Result<(GatewaySseEvent, usize), IpcError>> {
        let lf = self
            .pending
            .windows(2)
            .position(|bytes| bytes == b"\n\n")
            .map(|at| (at, 2));
        let crlf = self
            .pending
            .windows(4)
            .position(|bytes| bytes == b"\r\n\r\n")
            .map(|at| (at, 4));
        let (at, delimiter_len) = match (lf, crlf) {
            (Some(left), Some(right)) => {
                if left.0 < right.0 {
                    left
                } else {
                    right
                }
            }
            (Some(found), None) | (None, Some(found)) => found,
            (None, None) => return None,
        };
        let raw: Vec<u8> = self.pending.drain(..at).collect();
        self.pending.drain(..delimiter_len);
        if self.completion_seen {
            return Some(Err(incomplete_sse_event(
                "模型流在完成事件之后仍包含事件，本次响应不可继续使用",
            )));
        }
        let parsed = parse_gateway_sse_frame(&raw);
        if let Ok((GatewaySseEvent::Done(..) | GatewaySseEvent::ToolCalls(..), _)) = &parsed {
            self.completion_seen = true;
        }
        Some(parsed)
    }

    pub(crate) fn finish(&self) -> Result<(), IpcError> {
        if !self.pending.is_empty() {
            return Err(incomplete_sse_event(
                "模型响应在完整事件结束前中断，请显式重试。",
            ));
        }
        if !self.completion_seen {
            return Err(incomplete_sse_event(
                "模型响应缺少完成事件，不能确认本次响应完整，请显式重试。",
            ));
        }
        Ok(())
    }
}
