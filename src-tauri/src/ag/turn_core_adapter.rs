//! 生产六边形端口适配器（Hexagonal Production Adapters）。
//!
//! 将 Binder 桌面宿主运行时（`TurnToolLoopRunner` / `TurnEventEmitter`）桥接到
//! `ag::core::ports::{TurnPolicyPort, TurnStorePort, TurnSinkPort}`，
//! 让生产主循环由 `ag::core::engine::run_hosted_turn` 统一驱动。

use super::*;
use crate::ag::core::ports::{
    BoxFuture, CoreError, CoreGateOutcome, CoreLlmOutcome, CoreLlmRequest, CoreRoundFlow,
    CoreToolCall, CoreToolOutcome, CoreTurnEvent, CoreUsage, GatePort, LlmPort, ToolHostPort,
    TurnPolicyPort, TurnSinkPort, TurnStorePort,
};
use std::sync::{atomic::{AtomicBool, Ordering}, Arc};

pub(crate) fn ipc_to_core_error(err: IpcError) -> CoreError {
    CoreError::new(err.code, err.message, err.retriable).with_reauth_required(err.reauth_required)
}

pub(crate) fn core_to_ipc_error(err: CoreError) -> IpcError {
    IpcError::new(&err.code, &err.message, err.retriable, err.reauth_required)
}

/// 生产端口实现：`GatePort` → `await_turn_operation(..., ent::gateway::check_gate_detailed())`。
pub(crate) struct BinderGateAdapter<'a> {
    pub state: &'a AppState,
    pub session_id: &'a str,
    pub turn_id: &'a str,
}

impl<'a> GatePort for BinderGateAdapter<'a> {
    fn check_gate<'b>(
        &'b self,
        attempt: usize,
    ) -> BoxFuture<'b, Result<CoreGateOutcome, CoreError>> {
        Box::pin(async move {
            match crate::ag::turn_control::await_turn_operation(
                self.state,
                self.session_id,
                self.turn_id,
                ent::gateway::check_gate_detailed(),
            )
            .await
            {
                Ok(decision) if decision.outcome == ent::gateway::GateOutcome::Pass => {
                    Ok(CoreGateOutcome::Passed)
                }
                Ok(decision) => Ok(CoreGateOutcome::Denied(map_gate_denial(&decision, attempt))),
                Err(error) if error.code == "AG_TURN_CANCELLED" => Ok(CoreGateOutcome::Cancelled),
                Err(error) => Err(ipc_to_core_error(error)),
            }
        })
    }
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-IO-AG-AG-TURN-100
 * type:     IO
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=CoreLlmRequestAndCancelToken | out=CoreLlmOutcomeWithUsageAndReasoningState | effect=net-gateway | delegate=stream_round_with_session,install_agent_turn_abort_handle | does_not=mutateTurnStateOrBypassCancellation | consumer=BR-AG-STATE-001
 */
/// 生产端口实现：`LlmPort` → `ent::gateway::stream_round_with_session`（含 `Abortable` 即时取消）。
/// 为六边形内核与生产压缩/续调路径提供统一网关传输实现，承接用量、思考签名与 `retry_after_ms` 观测。
pub struct AiGatewayLlmAdapter<'a> {
    pub state: Option<&'a AppState>,
    pub session_id: Option<String>,
    pub provider: String,
    pub model: String,
}

impl<'s> LlmPort for AiGatewayLlmAdapter<'s> {
    fn invoke_round<'a>(
        &'a self,
        request: CoreLlmRequest,
        cancelled: Arc<AtomicBool>,
        on_chunk: &'a mut (dyn FnMut(String) + Send),
    ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
        Box::pin(async move {
            let mut chunk_ok = |chunk: String| -> Result<(), CoreError> {
                on_chunk(chunk);
                Ok(())
            };
            let mut observe_noop =
                |_kind: &str, _payload: serde_json::Value| -> Result<(), CoreError> { Ok(()) };
            self.invoke_round_with_observer(request, cancelled, &mut chunk_ok, &mut observe_noop)
                .await
        })
    }

    fn invoke_round_with_observer<'a>(
        &'a self,
        request: CoreLlmRequest,
        cancelled: Arc<AtomicBool>,
        on_chunk: &'a mut (dyn FnMut(String) -> Result<(), CoreError> + Send),
        on_observe: &'a mut (dyn FnMut(&str, serde_json::Value) -> Result<(), CoreError> + Send),
    ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
        Box::pin(async move {
            if cancelled.load(Ordering::Acquire) {
                return Ok(CoreLlmOutcome::Cancelled);
            }
            let abort_registration = if let (Some(state), Some(session_id)) =
                (self.state, self.session_id.as_deref())
            {
                let (abort_handle, registration) = futures_util::future::AbortHandle::new_pair();
                if let Err(err) = install_agent_turn_abort_handle(
                    state,
                    session_id,
                    &request.turn_id,
                    abort_handle,
                ) {
                    if cancelled.load(Ordering::Acquire) {
                        return Ok(CoreLlmOutcome::Cancelled);
                    }
                    return Err(ipc_to_core_error(err));
                }
                Some(registration)
            } else {
                None
            };
            let messages_val = serde_json::Value::Array(request.messages);
            let mut text = String::new();
            let mut visible_chars = 0usize;
            let mut observed_usage: Option<CoreUsage> = None;
            let mut observed_retry_after_ms: Option<u64> = None;
            let stream_fut = ent::gateway::stream_round_with_options(
                self.session_id.as_deref(),
                &request.turn_id,
                request.round_index,
                &self.provider,
                &self.model,
                &messages_val,
                &request.tools,
                request.max_tokens,
                ent::gateway::GatewayRoundOptions {
                    purpose: request.internal_compaction.then_some("compaction"),
                    disable_thinking: request.internal_compaction,
                },
                |chunk| {
                    if cancelled.load(Ordering::Acquire) {
                        return Err(IpcError::new("AG_TURN_CANCELLED", "回合已取消", false, false));
                    }
                    visible_chars += chunk.chars().count();
                    text.push_str(&chunk);
                    on_chunk(chunk).map_err(core_to_ipc_error)
                },
                |kind, payload| {
                    if kind == "provider_usage_observed" {
                        observed_usage = Some(CoreUsage {
                            prompt_tokens: payload["promptTokens"].as_u64().map(|v| v as usize),
                            completion_tokens: payload["completionTokens"]
                                .as_u64()
                                .map(|v| v as usize),
                            cache_read_tokens: payload["cacheReadTokens"]
                                .as_u64()
                                .map(|v| v as usize),
                            cache_write_tokens: payload["cacheWriteTokens"]
                                .as_u64()
                                .map(|v| v as usize),
                        });
                    } else if kind == "provider_retry_after_observed" {
                        observed_retry_after_ms = payload["retryAfterMs"].as_u64();
                    }
                    on_observe(kind, payload).map_err(core_to_ipc_error)
                },
            );
            let round = if let Some(reg) = abort_registration {
                match futures_util::future::Abortable::new(stream_fut, reg).await {
                    Err(_) => return Ok(CoreLlmOutcome::Cancelled),
                    Ok(res) => res,
                }
            } else {
                stream_fut.await
            };

            if cancelled.load(Ordering::Acquire) {
                return Ok(CoreLlmOutcome::Cancelled);
            }
            match round {
                Ok(ent::gateway::RoundOutcome::Done { stop_reason }) => Ok(CoreLlmOutcome::Done {
                    stop_reason,
                    text,
                    usage: observed_usage,
                }),
                Ok(ent::gateway::RoundOutcome::ToolCalls(calls, reasoning_state)) => {
                    Ok(CoreLlmOutcome::ToolCalls {
                        calls: calls
                            .into_iter()
                            .map(|c| CoreToolCall {
                                id: c.id,
                                name: c.name,
                                arguments: c.arguments,
                            })
                            .collect(),
                        usage: observed_usage,
                        reasoning_state,
                    })
                }
                Ok(ent::gateway::RoundOutcome::Failed(err)) => Ok(CoreLlmOutcome::Failed {
                    error: ipc_to_core_error(err).with_retry_after(observed_retry_after_ms),
                    visible_output_chars: visible_chars,
                }),
                Err(err) if err.code == "AG_TURN_CANCELLED" => Ok(CoreLlmOutcome::Cancelled),
                Err(err) => Err(ipc_to_core_error(err).with_retry_after(observed_retry_after_ms)),
            }
        })
    }
}

/// 生产端口实现：`ToolHostPort` → `production_tool_platform()` + `exec_read_only_with_deadline`。
/// 承接六边形内核与生产并发只读预取批次的工具定义、并发安全判定与受控执行。
pub(super) struct BinderToolHostAdapter {
    pub read_ctx: ag::blocks::AgentReadContext,
    pub turn_id: String,
    pub tools: serde_json::Value,
}

impl ToolHostPort for BinderToolHostAdapter {
    fn tool_definitions(&self) -> serde_json::Value {
        self.tools.clone()
    }

    fn is_concurrency_safe(&self, tool_name: &str) -> bool {
        ag::tool_registry::is_concurrency_safe(tool_name)
    }

    fn execute_tool<'a>(
        &'a self,
        call: &'a CoreToolCall,
        parsed_args: &'a serde_json::Value,
        cancelled: Arc<AtomicBool>,
    ) -> BoxFuture<'a, CoreToolOutcome> {
        let ctx = self.read_ctx.clone();
        let turn_id = self.turn_id.clone();
        let tool_call_id = call.id.clone();
        let tool_name = call.name.clone();
        let args = parsed_args.clone();
        Box::pin(async move {
            match ag::tool_exec::exec_read_only_with_deadline(
                ctx,
                turn_id,
                tool_call_id.clone(),
                tool_name.clone(),
                args,
                cancelled,
            )
            .await
            {
                Ok(content) => CoreToolOutcome {
                    tool_call_id,
                    tool_name,
                    success: true,
                    content,
                },
                Err(err) => CoreToolOutcome {
                    tool_call_id,
                    tool_name,
                    success: false,
                    content: serde_json::json!({
                        "code": err.code,
                        "message": err.message,
                        "retriable": err.retriable,
                        "reauthRequired": err.reauth_required,
                    })
                    .to_string(),
                },
            }
        })
    }
}

/// 生产端口实现：`TurnStorePort` → SQLite `TurnEventEmitter::record_internal`。
pub(super) struct BinderTurnStoreAdapter<'a> {
    emitter: &'a TurnEventEmitter<'a>,
}

impl<'a> BinderTurnStoreAdapter<'a> {
    pub(super) fn new(emitter: &'a TurnEventEmitter<'a>) -> Self {
        Self { emitter }
    }
}

impl<'a> TurnStorePort for BinderTurnStoreAdapter<'a> {
    fn record_internal_event(&self, kind: &str, payload: serde_json::Value) {
        let _ = self.emitter.record_internal(kind, payload);
    }
}

/// 生产端口实现：`TurnSinkPort` → Binder `TurnEventEmitter` / Channel 投影。
pub(super) struct BinderTurnSinkAdapter<'a> {
    emitter: &'a TurnEventEmitter<'a>,
}

impl<'a> BinderTurnSinkAdapter<'a> {
    pub(super) fn new(emitter: &'a TurnEventEmitter<'a>) -> Self {
        Self { emitter }
    }
}

impl<'a> TurnSinkPort for BinderTurnSinkAdapter<'a> {
    fn emit(&self, event: CoreTurnEvent) {
        match event {
            CoreTurnEvent::Compacted {
                trigger,
                summarized_count,
            } => {
                let _ = self.emitter.record_internal(
                    "core_compacted",
                    serde_json::json!({
                        "trigger": trigger,
                        "summarizedCount": summarized_count,
                    }),
                );
            }
            CoreTurnEvent::RetryScheduled {
                round_index,
                attempt,
                code,
                delay_ms,
            } => {
                let _ = self.emitter.record_internal(
                    "core_retry_scheduled",
                    serde_json::json!({
                        "roundIndex": round_index,
                        "attempt": attempt,
                        "code": code,
                        "delayMs": delay_ms,
                    }),
                );
            }
            _ => {}
        }
    }
}

/// 生产端口实现：`TurnPolicyPort` → `TurnToolLoopRunner` 宿主策略执行器。
pub(super) struct BinderTurnPolicyAdapter<'r, 'a, R: tauri::Runtime> {
    runner: &'r mut TurnToolLoopRunner<'a, R>,
    store: BinderTurnStoreAdapter<'a>,
    sink: BinderTurnSinkAdapter<'a>,
}

impl<'r, 'a, R: tauri::Runtime> BinderTurnPolicyAdapter<'r, 'a, R> {
    pub(super) fn new(runner: &'r mut TurnToolLoopRunner<'a, R>) -> Self {
        let emitter = runner.emitter;
        Self {
            runner,
            store: BinderTurnStoreAdapter::new(emitter),
            sink: BinderTurnSinkAdapter::new(emitter),
        }
    }
}

impl<'r, 'a, R: tauri::Runtime> TurnPolicyPort for BinderTurnPolicyAdapter<'r, 'a, R> {
    fn max_rounds(&self) -> usize {
        MAX_TOOL_LOOP_ROUNDS
    }

    fn on_round_start(&mut self, round_index: usize) {
        self.runner.st.current_round_index = round_index;
    }

    fn on_max_rounds_reached<'b>(
        &'b mut self,
        round_index: usize,
        max_rounds: usize,
    ) -> BoxFuture<'b, Result<(), CoreError>> {
        Box::pin(async move {
            self.store.record_internal_event(
                "tool_loop_limit_reached",
                serde_json::json!({
                    "roundIndex": round_index,
                    "maxRounds": max_rounds,
                }),
            );
            let limit_msg = format!(
                "本轮代理回合已达最大轮次上限（{max_rounds}），已安全中止；请拆分为更小任务或明确下一步目标"
            );
            let error = IpcError::new("AG_TOOL_LOOP_LIMIT", &limit_msg, false, false);
            self.sink.emit(CoreTurnEvent::Error(ipc_to_core_error(error.clone())));
            if !ag::tool::is_terminal(self.runner.st.tool_loop_state) {
                self.runner.finish_failed_round(&error);
            } else {
                self.runner.settle_error(&error);
            }
            Ok(())
        })
    }

    fn on_cancelled_between_rounds<'b>(&'b mut self) -> BoxFuture<'b, Result<(), CoreError>> {
        Box::pin(async move {
            self.sink.emit(CoreTurnEvent::Cancelled);
            self.runner
                .cancel_between_rounds()
                .map_err(ipc_to_core_error)
        })
    }

    fn execute_round<'b>(
        &'b mut self,
        round_index: usize,
    ) -> BoxFuture<'b, Result<CoreRoundFlow, CoreError>> {
        Box::pin(async move {
            let model_call_ordinal = self.runner.ctx.previous_model_calls + round_index + 1;
            let (round, output_decoder, visible_output, visible_output_chars) = match self
                .runner
                .run_provider_round_with_gate(round_index, model_call_ordinal)
                .await
                .map_err(ipc_to_core_error)?
            {
                ProviderRoundOutcome::Ended => return Ok(CoreRoundFlow::Ended),
                ProviderRoundOutcome::Ready {
                    round,
                    decoder,
                    visible_output,
                    visible_output_chars,
                } => (round, decoder, visible_output, visible_output_chars),
            };
            let Some(validation) = self
                .runner
                .validate_and_correct_response(&round, &output_decoder, visible_output_chars)
                .map_err(ipc_to_core_error)?
            else {
                return Ok(CoreRoundFlow::Ended);
            };
            match Box::pin(self.runner.handle_round_outcome(
                round,
                validation,
                &visible_output,
                model_call_ordinal,
            ))
            .await
            .map_err(ipc_to_core_error)?
            {
                LoopFlow::Ended => Ok(CoreRoundFlow::Ended),
                LoopFlow::Continue => Ok(CoreRoundFlow::Continue),
            }
        })
    }
}

/// 将 ENT 门禁细化拒绝原因映射为结构化 `CoreError`（ENT P1-04 · 不再压扁为单一文案）。
fn map_gate_denial(decision: &ent::gateway::GateDecision, attempt: usize) -> CoreError {
    if decision.reauth_required {
        return CoreError::new("AG_GATE_DENIED", "登录态已失效，请重新登录后继续。", false)
            .with_reauth_required(true);
    }
    match decision.reason.as_deref() {
        Some("quota_exceeded") => CoreError::new(
            "AG_QUOTA_EXCEEDED",
            "当日模型调用额度已用尽，请升级订阅或切换 BYOK，本轮已停止。",
            false,
        ),
        Some("rate_limited") => CoreError::new(
            "AG_QUOTA_EXCEEDED",
            "请求过于频繁，已触发速率限制，请稍后重试。",
            true,
        ),
        Some("suspended") => CoreError::new(
            "AG_GATE_DENIED",
            "当前订阅已暂停，请前往官网账单中心恢复订阅后再继续。",
            false,
        ),
        Some("no_subscription") => CoreError::new(
            "AG_GATE_DENIED",
            "当前账号尚未开通可用订阅方案，请前往官网开通订阅。",
            false,
        ),
        Some("byok_not_allowed") => CoreError::new(
            "AG_GATE_DENIED",
            "当前订阅方案未开放自备 API Key（BYOK），请升级方案或切换预设模型。",
            false,
        ),
        _ => CoreError::new(
            "AG_GATE_DENIED",
            if attempt <= 1 {
                "门禁被服务端拒绝（订阅/权限/当日额度），本轮已停止。"
            } else {
                "续调门禁被服务端拒绝（订阅/权限/当日额度），本轮已停止。"
            },
            false,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ent::gateway::{GateDecision, GateOutcome};

    // covers: BR-AG-STATE-001
    #[test]
    fn gate_denial_preserves_distinct_commercial_reasons_and_reauth_flag() {
        let make = |reason: Option<&str>, reauth: bool| GateDecision {
            outcome: GateOutcome::Deny,
            reason: reason.map(str::to_string),
            reauth_required: reauth,
        };
        let suspended = map_gate_denial(&make(Some("suspended"), false), 1);
        assert_eq!(suspended.code, "AG_GATE_DENIED");
        assert!(suspended.message.contains("已暂停"));
        assert!(!suspended.retriable && !suspended.reauth_required);

        let no_sub = map_gate_denial(&make(Some("no_subscription"), false), 1);
        assert_eq!(no_sub.code, "AG_GATE_DENIED");
        assert!(no_sub.message.contains("尚未开通"));
        assert!(!no_sub.retriable);

        let byok = map_gate_denial(&make(Some("byok_not_allowed"), false), 1);
        assert_eq!(byok.code, "AG_GATE_DENIED");
        assert!(byok.message.contains("BYOK"));
        assert!(!byok.retriable);

        let quota = map_gate_denial(&make(Some("quota_exceeded"), false), 1);
        assert_eq!(quota.code, "AG_QUOTA_EXCEEDED");
        assert!(!quota.retriable);

        let reauth = map_gate_denial(&make(Some("suspended"), true), 1);
        assert_eq!(reauth.code, "AG_GATE_DENIED");
        assert!(reauth.reauth_required);
    }
}
