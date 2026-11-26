//! 生产六边形端口适配器（Hexagonal Production Adapters）。
//!
//! 将 Binder 桌面宿主运行时（`TurnToolLoopRunner` / `TurnEventEmitter`）桥接到
//! `ag::core::ports::{TurnPolicyPort, TurnStorePort, TurnSinkPort}`，
//! 让生产主循环由 `ag::core::engine::run_hosted_turn` 统一驱动。

use super::*;
use crate::ag::core::ports::{
    BoxFuture, CoreError, CoreLlmOutcome, CoreLlmRequest, CoreRoundFlow, CoreToolCall,
    CoreTurnEvent, CoreUsage, LlmPort, TurnPolicyPort, TurnSinkPort, TurnStorePort,
};
use std::sync::{atomic::{AtomicBool, Ordering}, Arc};

fn ipc_to_core_error(err: IpcError) -> CoreError {
    CoreError::new(err.code, err.message, err.retriable).with_reauth_required(err.reauth_required)
}

pub(super) fn core_to_ipc_error(err: CoreError) -> IpcError {
    IpcError::new(&err.code, &err.message, err.retriable, err.reauth_required)
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-IO-AG-AG-TURN-100
 * type:     IO
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=CoreLlmRequestAndCancelToken | out=CoreLlmOutcomeWithUsageAndReasoningState | effect=net-gateway | delegate=stream_round_with_session | does_not=mutateTurnStateOrBypassCancellation | consumer=BR-AG-STATE-001
 */
/// 生产端口实现：`LlmPort` → `ent::gateway::stream_round_with_session`。
/// 为六边形内核 `CoreTurnEngine` 提供真实网关传输实现，统一用量、思考签名与 `retry_after_ms` 观测。
#[allow(dead_code)]
pub struct AiGatewayLlmAdapter {
    pub session_id: Option<String>,
    pub provider: String,
    pub model: String,
}

impl LlmPort for AiGatewayLlmAdapter {
    fn invoke_round<'a>(
        &'a self,
        request: CoreLlmRequest,
        cancelled: Arc<AtomicBool>,
        on_chunk: &'a mut (dyn FnMut(String) + Send),
    ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
        Box::pin(async move {
            if cancelled.load(Ordering::Acquire) {
                return Ok(CoreLlmOutcome::Cancelled);
            }
            let messages_val = serde_json::Value::Array(request.messages);
            let mut text = String::new();
            let mut visible_chars = 0usize;
            let mut observed_usage: Option<CoreUsage> = None;
            let mut observed_retry_after_ms: Option<u64> = None;
            let round = ent::gateway::stream_round_with_session(
                self.session_id.as_deref(),
                &request.turn_id,
                request.round_index,
                &self.provider,
                &self.model,
                &messages_val,
                &request.tools,
                |chunk| {
                    if cancelled.load(Ordering::Acquire) {
                        return Err(IpcError::new("AG_TURN_CANCELLED", "回合已取消", false, false));
                    }
                    visible_chars += chunk.chars().count();
                    text.push_str(&chunk);
                    on_chunk(chunk);
                    Ok(())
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
                    Ok(())
                },
            )
            .await;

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
