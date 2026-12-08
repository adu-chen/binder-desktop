//! `/invoke/stream` 一轮调用、消费与证据校验。
use super::*;
use crate::ipc::IpcError;

#[derive(Default)]
pub(crate) struct StreamTraceCounters {
    network_chunk_count: usize,
    received_bytes: usize,
    sse_event_count: usize,
    content_chunk_count: usize,
    content_chars: usize,
    progress_event_count: usize,
    tool_call_event_count: usize,
    malformed_event_count: usize,
    unknown_event_count: usize,
}

pub(crate) struct GatewayStreamFailure {
    message: String,
    timed_out: bool,
}

impl From<reqwest::Error> for GatewayStreamFailure {
    fn from(error: reqwest::Error) -> Self {
        Self {
            message: error.to_string(),
            timed_out: error.is_timeout(),
        }
    }
}

#[cfg(test)]
impl From<String> for GatewayStreamFailure {
    fn from(message: String) -> Self {
        Self {
            message,
            timed_out: false,
        }
    }
}

#[cfg(test)]
impl From<&str> for GatewayStreamFailure {
    fn from(message: &str) -> Self {
        Self::from(message.to_string())
    }
}

pub(crate) fn gateway_stream_error(error: GatewayStreamFailure) -> IpcError {
    if error.timed_out {
        IpcError::new(
            "AG_GW_STREAM_TIMEOUT",
            "模型流在本轮期限内未完整结束；此前操作结果保留，请核对实际效果后显式重试。",
            true,
            false,
        )
    } else {
        IpcError::new(
            "AG_GW_STREAM",
            &format!("流式中断：{}", error.message),
            true,
            false,
        )
    }
}

impl StreamTraceCounters {
    pub(crate) fn to_json(&self) -> serde_json::Value {
        serde_json::json!({
            "network_chunk_count": self.network_chunk_count,
            "received_bytes": self.received_bytes,
            "sse_event_count": self.sse_event_count,
            "content_chunk_count": self.content_chunk_count,
            "content_chars": self.content_chars,
            "progress_event_count": self.progress_event_count,
            "tool_call_event_count": self.tool_call_event_count,
            "malformed_event_count": self.malformed_event_count,
            "unknown_event_count": self.unknown_event_count,
        })
    }
}

pub async fn stream_round<F, O>(
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    on_chunk: F,
    on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    stream_round_with_session(
        None,
        turn_id,
        round_index,
        provider,
        model,
        messages,
        tools,
        on_chunk,
        on_observation,
    )
    .await
}

/// 单轮流式调用；`max_tokens = None` 时按模型容量策略取默认输出预算。
/// 输出预算覆盖只作用于本次请求，不改变 Gate、grant 或任何副作用语义。
pub async fn stream_round_with_session<F, O>(
    session_id: Option<&str>,
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    on_chunk: F,
    on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    stream_round_with_session_and_budget(
        session_id,
        turn_id,
        round_index,
        provider,
        model,
        messages,
        tools,
        None,
        on_chunk,
        on_observation,
    )
    .await
}

pub(crate) fn infer_gateway_purpose(messages: &serde_json::Value, tools: &serde_json::Value) -> &'static str {
    let empty_tools = tools.as_array().is_some_and(Vec::is_empty);
    if empty_tools {
        if let Some(first_sys) = messages
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|msg| msg.get("content"))
            .and_then(serde_json::Value::as_str)
        {
            if first_sys.contains("上下文压缩器") {
                return "compaction";
            }
        }
    }
    "main_turn"
}

pub(crate) fn infer_gateway_max_tokens_tier(output_limit: usize, purpose: &str) -> &'static str {
    // W-3 双层封顶显式契约：与 AG（prompt_runtime.rs 8192/16384）和 GW（compact=8192 / standard=16384）对齐，
    // 绝不因未传 tier 而静默失配，也不自动放行 extended(32768) 绕过思考模式封顶护栏。
    if purpose == "compaction" || output_limit <= 8_192 {
        "compact"
    } else {
        "standard"
    }
}

/// 按 `(turn_id, round_index, purpose)` 追踪同轮重试序号（1, 2, 3, ...），
/// 使 `X-Binder-Attempt` 与网关 `gateway.log` 中的 `attempt` 严格对齐客户端真实重试次数。
pub(crate) fn next_gateway_attempt(turn_id: &str, round_index: usize, purpose: &str) -> u32 {
    use std::collections::VecDeque;
    use std::sync::{Mutex, OnceLock};
    const MAX_TRACKED_ROUNDS: usize = 256;
    static ATTEMPTS: OnceLock<Mutex<VecDeque<(String, usize, String, u32)>>> = OnceLock::new();
    let lock = ATTEMPTS.get_or_init(|| Mutex::new(VecDeque::new()));
    let Ok(mut entries) = lock.lock() else {
        return 1;
    };
    if let Some(pos) = entries
        .iter()
        .position(|(t, r, p, _)| t == turn_id && *r == round_index && p == purpose)
    {
        if let Some(mut item) = entries.remove(pos) {
            item.3 = item.3.saturating_add(1);
            let next = item.3;
            entries.push_back(item);
            return next;
        }
    }
    if entries.len() >= MAX_TRACKED_ROUNDS {
        entries.pop_front();
    }
    entries.push_back((turn_id.to_string(), round_index, purpose.to_string(), 1));
    1
}

pub(crate) fn sanitize_ascii_trace_header(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    if !trimmed.is_empty()
        && trimmed.len() <= 128
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
    {
        Some(trimmed)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct GatewayRoundOptions {
    pub purpose: Option<&'static str>,
    pub disable_thinking: bool,
}

#[allow(clippy::too_many_arguments)]
pub async fn stream_round_with_session_and_budget<F, O>(
    session_id: Option<&str>,
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    max_tokens: Option<usize>,
    on_chunk: F,
    on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    stream_round_with_options(
        session_id,
        turn_id,
        round_index,
        provider,
        model,
        messages,
        tools,
        max_tokens,
        GatewayRoundOptions::default(),
        on_chunk,
        on_observation,
    )
    .await
}

/**
 * @GOV
 * codes:    BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-004
 * type:     RB
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-STATE-001
 * boundary: in=SessionTurnModelMessagesToolsBudgetAndGatewayRoundOptions | out=StreamedRoundOutcomeWithPurposeAndThinkingControl | delegate=stream_round_with_session_and_budget | does_not=bypass_subscription_gate_or_store_provider_key | consumer=BR-ENT-STATE-001
 */
#[allow(clippy::too_many_arguments)]
pub async fn stream_round_with_options<F, O>(
    session_id: Option<&str>,
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    max_tokens: Option<usize>,
    options: GatewayRoundOptions,
    on_chunk: F,
    mut on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    let url = format!("{}/invoke/stream", resolve_gateway_base_url()?);
    let purpose = options
        .purpose
        .unwrap_or_else(|| infer_gateway_purpose(messages, tools));
    let disable_thinking = options.disable_thinking || purpose == "compaction";
    let eval_case_id = crate::ag::dev_log::eval_run_context().1;
    let attempt: u32 = next_gateway_attempt(turn_id, round_index, purpose);
    let mut trace = RequestLifecycleTrace::new(turn_id, round_index);
    trace.attempt = attempt;
    on_observation(
        "runtime_build_observed",
        serde_json::json!({
            "roundIndex": round_index, "clientBuildId": runtime_build_id(),
            "purpose": purpose, "attempt": attempt,
        }),
    )?;
    trace.emit(
        "request_started",
        serde_json::json!({
            "url": &url,
            "provider": provider,
            "model": model,
            "purpose": purpose,
            "attempt": attempt,
            "sessionId": session_id,
            "request": request_shape(messages, tools),
        }),
    );
    // 门禁前置（X-SEQ-001）：随调用上送会话令牌（dev auto-login）；GW 必裁决（PI-AG-GATE-01）。
    let token = ensure_session_token().await?;
    trace.emit(
        "auth_resolved",
        serde_json::json!({
            "token_present": true,
        }),
    );
    let default_output_limit =
        crate::ag::prompt_runtime::model_capacity(provider, model).output_tokens;
    // 不设本端输出硬上限：调用方（长度截断重试/预算回退）给出多少就用多少，
    // 真实天花板由 provider 决定，被拒时由 ag 侧学习并回退。
    let output_limit = max_tokens
        .filter(|limit| *limit > 0)
        .unwrap_or(default_output_limit);
    let (round_deadline, idle_deadline) = model_deadlines(provider, model);
    on_observation(
        "model_request_capacity",
        serde_json::json!({"roundIndex":round_index,"requestedMaxTokens":output_limit,
            "roundDeadlineMs":round_deadline.as_millis(),"streamIdleDeadlineMs":idle_deadline.as_millis()}),
    )?;
    let max_tokens_tier = infer_gateway_max_tokens_tier(output_limit, purpose);
    let mut body = serde_json::json!({
        "provider": provider, "model": model, "messages": messages, "tools": tools, "token": token,
        "max_tokens": output_limit,
        "max_tokens_tier": max_tokens_tier,
        "purpose": purpose,
    });
    if disable_thinking {
        body["disable_thinking"] = serde_json::Value::Bool(true);
    }
    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        body["session_id"] = serde_json::Value::String(sid.to_string());
    }
    // 截断参数预览属于显式开发审计：只有 model-io 开关打开时才允许网关回传正文片段。
    if trace.model_io_enabled {
        body["partial_argument_audit"] = serde_json::Value::Bool(true);
    }

    if trace.model_io_enabled {
        // Whitelist only model-bound fields, never the authenticated HTTP body or headers.
        trace.emit_model_io(
            "request_sending",
            serde_json::json!({
                "provider": provider, "model": model, "messages": messages, "tools": tools,
                "stream": true, "max_tokens": output_limit,
            }),
        );
    }
    let mut req_builder = invocation_client_with_read_timeout(Some(gateway_idle_deadline(idle_deadline)))?
        .post(&url)
        .header("X-Binder-Turn-Id", turn_id)
        .header("X-Binder-Round-Index", round_index.to_string())
        .header("X-Binder-Attempt", attempt.to_string())
        .header("X-Binder-Purpose", purpose)
        .header("X-Binder-Max-Tokens-Tier", max_tokens_tier);
    if let Some(case_id) = eval_case_id.as_deref() {
        req_builder = req_builder.header("X-Binder-Eval-Case", case_id);
    }
    let resp = match req_builder
        .json(&body)
        .timeout(gateway_deadline(round_deadline))
        .send()
        .await
    {
            Ok(r) => r,
            Err(e) => {
                trace.finish(
                    "http_send_failed",
                    serde_json::json!({
                        "error": e.to_string(),
                        "retriable": true,
                    }),
                );
                if !trace.enabled {
                    eprintln!("[ag-gw] ✗ unreachable {url}: {e}");
                }
                return Ok(RoundOutcome::Failed(if e.is_timeout() {
                    IpcError::new(
                    "AG_GW_TIMEOUT",
                    "模型网关在本轮期限内未返回响应；本次调用已停止，请核对实际效果后显式重试。",
                    true,
                    false,
                )
                } else {
                    IpcError::new(
                        "AG_GW_UNREACHABLE",
                        &format!("dev 网关不可达（{url}）：{e}。请先启动 cloud/dev-gateway。"),
                        true,
                        false,
                    )
                }));
            }
        };

    let status = resp.status();
    let response_content_type = resp
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();
    let gateway_build = resp
        .headers()
        .get("x-binder-gateway-build")
        .and_then(|v| v.to_str().ok())
        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()));
    let gw_request_id = resp
        .headers()
        .get("x-binder-request-id")
        .and_then(|v| v.to_str().ok())
        .and_then(sanitize_ascii_trace_header)
        .map(str::to_string);
    on_observation(
        "gateway_build_observed",
        serde_json::json!({
            "roundIndex": round_index,
            "gatewayBuildId": gateway_build,
            "gatewayBuildPresent": gateway_build.is_some(),
            "gwRequestId": gw_request_id,
            "purpose": purpose,
            "attempt": attempt,
        }),
    )?;
    trace.emit(
        "http_response_received",
        serde_json::json!({
            "status": status.as_u16(),
            "content_type": &response_content_type,
            "gwRequestId": gw_request_id,
            "purpose": purpose,
            "attempt": attempt,
            "sessionId": session_id,
        }),
    );

    if !status.is_success() {
        let code = status.as_u16();
        let now_unix_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if let Some(retry_after_ms) = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| parse_retry_after_header_ms(s, now_unix_ms))
        {
            let _ = on_observation(
                "provider_retry_after_observed",
                serde_json::json!({
                    "roundIndex": round_index,
                    "retryAfterMs": retry_after_ms,
                }),
            );
        }
        let body = resp.text().await.unwrap_or_default();
        // 诊断只记状态/内容类型，不把服务端原始响应体写进用户消息或常开日志。
        trace.finish(
            "http_error_response",
            serde_json::json!({
                "status": code,
                "content_type": response_content_type,
                "response_body_chars": body.chars().count(),
            }),
        );
        if !trace.enabled {
            eprintln!(
                "[ag-gw] ✗ HTTP {code} from {url} content-type=\"{response_content_type}\""
            );
        }
        let err = map_gateway_http_error(code, &body);
        let kind = classify_gateway_error(&err, None);
        trace.emit(
            "http_error_classified",
            serde_json::json!({ "kind": format!("{kind:?}"), "code": &err.code }),
        );
        return Ok(RoundOutcome::Failed(err));
    }

    consume_round_stream(resp.bytes_stream(), &mut trace, on_chunk, on_observation).await
}

// Compile-embedded source identity, not the current files on disk or a permission token.

/**
 * @GOV
 * codes: BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-002
 * type: RB
 * chain: CLOUD-INVOKE
 * rules: BR-ENT-STATE-001
 * boundary: in=GatewayByteStreamChunkAndEvidenceCallbacks | out=RoundOutcomeAndSafeCompletionEvidenceOrCallbackError | does_not=grantCapabilityOrEmitAgentTurnTerminal
 */
// HTTP 与测试字节流共享此解析路径；本函数不产生授权或 AgentTurn 终态。
pub(crate) fn provider_error_diagnostic_category(code: &str) -> Option<&'static str> {
    match code {
        "GW_UPSTREAM_NETWORK_ERR" => Some("network"),
        "AG_GW_STREAM_TIMEOUT" => Some("timeout"),
        "GW_PROVIDER_PROTOCOL" => Some("protocol"),
        "GW_STREAM_ERR" => Some("stream"),
        _ => None,
    }
}

pub(crate) async fn consume_round_stream<S, B, E, F, O>(
    stream: S,
    trace: &mut RequestLifecycleTrace,
    mut on_chunk: F,
    mut on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    use futures_util::StreamExt;
    futures_util::pin_mut!(stream);
    let mut decoder = GatewaySseDecoder::default();
    let mut tool_calls: Vec<GwToolCall> = Vec::new();
    let mut reasoning_state: Option<serde_json::Value> = None;
    let mut final_stop_reason: Option<String> = None;
    let mut counters = StreamTraceCounters::default();
    use sha2::{Digest, Sha256};
    let mut response_text_hash = Sha256::new();
    let mut response_text_bytes = 0usize;

    while let Some(item) = stream.next().await {
        let bytes = match item {
            Ok(b) => b,
            Err(e) => {
                let error = gateway_stream_error(e.into());
                on_observation(
                    "stream_failure_observed",
                    serde_json::json!({
                        "roundIndex":trace.round_index,"code":error.code,"textUtf8Bytes":response_text_bytes,
                        "textSha256":format!("{:x}",response_text_hash.clone().finalize()),
                        "contentChunkCount":counters.content_chunk_count,"providerCompletionSeen":final_stop_reason.is_some(),
                    }),
                )?;
                trace.finish(
                    "stream_transport_failed",
                    serde_json::json!({
                        "code": &error.code,
                        "counters": counters.to_json(),
                    }),
                );
                return Ok(RoundOutcome::Failed(error));
            }
        };
        let bytes = bytes.as_ref();
        counters.network_chunk_count += 1;
        counters.received_bytes += bytes.len();
        if counters.network_chunk_count == 1 {
            trace.emit(
                "first_network_chunk",
                serde_json::json!({
                    "bytes": bytes.len(),
                }),
            );
        }
        decoder.push(bytes);
        while let Some(parsed) = decoder.next_event() {
            let (event, data_chars) = match parsed {
                Ok(parsed) => parsed,
                Err(error) => {
                    counters.malformed_event_count += 1;
                    on_observation(
                        "stream_failure_observed",
                        serde_json::json!({
                            "roundIndex":trace.round_index,"code":error.code,"textUtf8Bytes":response_text_bytes,
                            "textSha256":format!("{:x}",response_text_hash.clone().finalize()),
                            "contentChunkCount":counters.content_chunk_count,"providerCompletionSeen":final_stop_reason.is_some(),
                        }),
                    )?;
                    trace.emit(
                        "malformed_sse_event",
                        serde_json::json!({ "code": &error.code }),
                    );
                    trace.finish("invalid_sse_event", counters.to_json());
                    return Ok(RoundOutcome::Failed(error));
                }
            };
            counters.sse_event_count += 1;
            if let Some(record) = trace.model_io_response(&event, counters.sse_event_count) {
                emit_model_io_record(&record);
            }
            if counters.sse_event_count == 1 {
                trace.emit(
                    "first_sse_event",
                    serde_json::json!({
                        "event": event.kind(),
                        "data_chars": data_chars,
                    }),
                );
            }
            match event {
                GatewaySseEvent::Chunk(text) => {
                    response_text_hash.update(text.as_bytes());
                    response_text_bytes += text.len();
                    counters.content_chunk_count += 1;
                    counters.content_chars += text.chars().count();
                    if counters.content_chunk_count == 1 {
                        trace.emit(
                            "first_content_chunk",
                            serde_json::json!({ "text_chars": text.chars().count() }),
                        );
                    }
                    on_chunk(text)?;
                }
                GatewaySseEvent::Progress(phase) => {
                    counters.progress_event_count += 1;
                    let _ = on_observation(
                        "provider_progress_observed",
                        serde_json::json!({
                            "roundIndex": trace.round_index,
                            "phase": phase,
                        }),
                    );
                    if counters.progress_event_count == 1 {
                        trace.emit(
                            "first_model_progress",
                            serde_json::json!({ "phase": phase }),
                        );
                    }
                }
                GatewaySseEvent::ToolCalls(calls, proofs, usage, rs) => {
                    if let Some(usage_val) = usage {
                        on_observation("provider_usage_observed", usage_val)?;
                    }
                    if rs.is_some() {
                        reasoning_state = rs;
                    }
                    let mut batch_proof_matches = true;
                    for (index, call) in calls.iter().enumerate() {
                        let argument_hash =
                            format!("{:x}", Sha256::digest(call.arguments.as_bytes()));
                        let proof_matches = proofs.as_ref().map(|value| {
                            value.as_array().is_some_and(|items| {
                                items.len() == calls.len()
                                    && items.get(index).is_some_and(|p| {
                                        p["toolIndex"].as_u64() == Some(index as u64)
                                            && p["toolCallId"].as_str() == Some(call.id.as_str())
                                            && p["toolName"].as_str() == Some(call.name.as_str())
                                            && p["argumentsUtf8Bytes"].as_u64()
                                                == Some(call.arguments.len() as u64)
                                            && p["argumentsSha256"].as_str()
                                                == Some(argument_hash.as_str())
                                    })
                            })
                        });
                        batch_proof_matches &= proof_matches != Some(false);
                        let json_error =
                            serde_json::from_str::<serde_json::Value>(&call.arguments).err();
                        on_observation(
                            "tool_arguments_observed",
                            serde_json::json!({
                                "roundIndex":trace.round_index,"toolIndex":index,
                                "toolCallId":call.id,"toolName":call.name,
                                "argumentsUtf8Bytes":call.arguments.len(),
                                "argumentsSha256":argument_hash,
                                "upstreamProofPresent":proofs.is_some(),"upstreamProofMatches":proof_matches,
                                "jsonErrorLine":json_error.as_ref().map(|e|e.line()),
                                "jsonErrorColumn":json_error.as_ref().map(|e|e.column()),
                            }),
                        )?;
                    }
                    if !batch_proof_matches {
                        return Ok(RoundOutcome::Failed(incomplete_sse_event(
                            "上下游工具参数摘要或身份不一致；本批未执行，不能继续使用",
                        )));
                    }
                    counters.tool_call_event_count += 1;
                    trace.emit(
                        "tool_calls_received",
                        serde_json::json!({
                            "event_tool_call_count": calls.len(),
                            "accepted_tool_call_count": calls.len(),
                            "accepted_tool_names": calls.iter().map(|call| call.name.as_str()).collect::<Vec<_>>(),
                        }),
                    );
                    tool_calls = calls;
                }
                GatewaySseEvent::Done(reason, proof, mut accounting) => {
                    // 参数预览属于显式审计内容：先从常开观测中剥离，只有 model-io 开关可写。
                    let partial_argument_previews = accounting
                        .as_mut()
                        .and_then(|value| value.as_object_mut())
                        .and_then(|object| object.remove("pendingToolArgumentPreviews"))
                        .filter(|value| !value.is_null());
                    if let Some(mut accounting) = accounting {
                        if let Some(usage_val) = accounting.get("usage").filter(|v| v.is_object()).cloned() {
                            on_observation("provider_usage_observed", usage_val)?;
                        }
                        accounting["roundIndex"] = trace.round_index.into();
                        on_observation("provider_capacity_observed", accounting)?;
                    }
                    let client_hash = format!("{:x}", response_text_hash.clone().finalize());
                    let proof_matches = proof.as_ref().map(|proof| {
                        proof["textUtf8Bytes"].as_u64() == Some(response_text_bytes as u64)
                            && proof["textSha256"].as_str() == Some(client_hash.as_str())
                            && proof["contentDeltaCount"].as_u64()
                                == Some(counters.content_chunk_count as u64)
                    });
                    on_observation(
                        "provider_completion_observed",
                        serde_json::json!({
                            "roundIndex":trace.round_index,"stopReason":reason,
                            "upstreamProofPresent":proof.is_some(),"upstreamProofMatches":proof_matches,
                            "textUtf8Bytes":response_text_bytes,"textSha256":client_hash,
                            "contentChunkCount":counters.content_chunk_count,
                        }),
                    )?;
                    if proof_matches == Some(false) {
                        return Ok(RoundOutcome::Failed(incomplete_sse_event(
                            "上下游正文摘要不一致；已保留接收片段，不能确认响应完整",
                        )));
                    }
                    if matches!(reason.as_str(), "length" | "max_tokens") {
                        if let Some(previews) = partial_argument_previews {
                            trace.emit_model_io(
                                "partial_tool_arguments",
                                serde_json::json!({
                                    "roundIndex": trace.round_index,
                                    "stopReason": &reason,
                                    "previews": previews,
                                }),
                            );
                        }
                        return Ok(RoundOutcome::Failed(incomplete_sse_event(
                            &format!("模型输出因长度限制提前结束（{reason}）；回答或工具参数不完整，不能标记为完成。已有执行结果保留，请核对后明确继续。"),
                        )));
                    }
                    if reason == "content_filter" {
                        // content_filter 属于确定性策略终止，非瞬时流中断，不可自动重试。
                        return Ok(RoundOutcome::Failed(IpcError::new(
                            "AG_CONTENT_FILTERED",
                            "模型因内容安全策略提前停止，请调整输入后重试。",
                            false,
                            false,
                        )));
                    }
                    // 仅记录 provider stop reason；唯一 wire 终态由上层 Runtime 发射。
                    final_stop_reason = Some(reason.clone());
                    trace.emit(
                        "provider_done",
                        serde_json::json!({
                            "stop_reason": reason,
                            "pending_tool_call_count": 0,
                        }),
                    );
                }
                GatewaySseEvent::Error(error, retry_after_ms, cause_code) => {
                    if let Some(ms) = retry_after_ms {
                        let _ = on_observation(
                            "provider_retry_after_observed",
                            serde_json::json!({
                                "roundIndex": trace.round_index,
                                "retryAfterMs": ms,
                            }),
                        );
                    }
                    let diagnostic_category = provider_error_diagnostic_category(&error.code);
                    trace.finish(
                        "provider_error",
                        serde_json::json!({
                            "code": &error.code,
                            "retriable": error.retriable,
                            "causeCode": cause_code,
                            "category": diagnostic_category,
                            "attempt": trace.attempt,
                            "counters": counters.to_json(),
                        }),
                    );
                    return Ok(RoundOutcome::Failed(error));
                }
            }
        }
    }

    if let Err(error) = decoder.finish() {
        on_observation(
            "stream_failure_observed",
            serde_json::json!({
                "roundIndex":trace.round_index,"code":error.code,"textUtf8Bytes":response_text_bytes,
                "textSha256":format!("{:x}",response_text_hash.clone().finalize()),
                "contentChunkCount":counters.content_chunk_count,"providerCompletionSeen":final_stop_reason.is_some(),
            }),
        )?;
        trace.finish("stream_completion_invalid", counters.to_json());
        return Ok(RoundOutcome::Failed(error));
    }
    let text_hash = format!("{:x}", response_text_hash.finalize());
    on_observation(
        "stream_completion_observed",
        serde_json::json!({
            "roundIndex":trace.round_index,"stopReason":final_stop_reason,
            "textUtf8Bytes":response_text_bytes,"textSha256":text_hash,
            "contentChunkCount":counters.content_chunk_count,
            "providerCompletionSeen":true,"toolCallCount":tool_calls.len(),
            "contentBasis":"normalized_content_including_control",
        }),
    )?;
    trace.emit_model_io(
        "response_text_fingerprint",
        serde_json::json!({
            "text_utf8_bytes":response_text_bytes,
            "text_sha256":text_hash,
            "complete_stream":true,
        }),
    );
    if !tool_calls.is_empty() {
        trace.finish(
            "request_completed",
            serde_json::json!({
                "outcome": "tool_calls",
                "tool_call_count": tool_calls.len(),
                "counters": counters.to_json(),
            }),
        );
        return Ok(RoundOutcome::ToolCalls(tool_calls, reasoning_state));
    }
    let Some(stop_reason) = final_stop_reason else {
        return Ok(RoundOutcome::Failed(incomplete_sse_event(
            "模型响应缺少完成事件",
        )));
    };
    trace.finish(
        "request_completed",
        serde_json::json!({
            "outcome": "done",
            "stop_reason": &stop_reason,
            "counters": counters.to_json(),
        }),
    );
    Ok(RoundOutcome::Done { stop_reason })
}

/// 测试仅替换字节来源，不替换生产 SSE 解析或调用方回调；无发布构建入口。
#[cfg(test)]
pub(crate) async fn fixed_round_stream<S, B, E, F>(
    stream: S,
    on_chunk: F,
) -> Result<RoundOutcome, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
    F: FnMut(String) -> Result<(), IpcError>,
{
    let mut trace = RequestLifecycleTrace {
        enabled: false,
        model_io_enabled: false,
        turn_id: "fixed-stream-test".into(),
        round_index: 1,
        attempt: 1,
        started_at: std::time::Instant::now(),
        terminal_emitted: false,
    };
    consume_round_stream(stream, &mut trace, on_chunk, |_, _| Ok(())).await
}
