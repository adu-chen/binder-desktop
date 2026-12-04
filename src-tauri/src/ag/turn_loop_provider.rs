//! 模型回合门禁等待、流式调用、重试退避与用量锚定（从 `turn_tool_loop.rs` 拆出，纯物理模块化）。

use super::*;

/**
 * @GOV
 * codes:    BR-AG-VERIFY-001-RB-AG-AG-TURN-076
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-VERIFY-001
 * boundary: in=ContinuationRoundSessionTurnAndGateProbe | out=RoundGateProceedCancelledDeniedOrFailed | delegate=await_turn_operation,check_gate_detailed | consumer=BR-AG-VERIFY-001,BR-SYS-VERIFY-001,BR-SYS-STATE-001 | does_not=transitionTurnStateOrSettleTerminal
 */
pub(super) async fn await_round_gate(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    session_id: &str,
    turn_id: &str,
    model_call_ordinal: usize,
) -> Result<RoundGate, IpcError> {
    emitter.record_internal(
        "gate_requested",
        serde_json::json!({"attempt": model_call_ordinal}),
    )?;
    use crate::ag::core::ports::{CoreGateOutcome, GatePort};
    let gate_adapter = super::core_adapter::BinderGateAdapter {
        state,
        session_id,
        turn_id,
    };
    match gate_adapter.check_gate(model_call_ordinal).await {
        Ok(CoreGateOutcome::Passed) => {
            emitter.record_internal(
                "gate_evaluated",
                serde_json::json!({"attempt": model_call_ordinal, "outcome": "passed"}),
            )?;
            Ok(RoundGate::Proceed)
        }
        Ok(CoreGateOutcome::Denied(err)) => {
            emitter.record_internal(
                "gate_evaluated",
                serde_json::json!({
                    "attempt": model_call_ordinal,
                    "outcome": "denied",
                    "code": &err.code,
                    "reauthRequired": err.reauth_required,
                }),
            )?;
            Ok(RoundGate::Denied(super::core_adapter::core_to_ipc_error(err)))
        }
        Ok(CoreGateOutcome::Cancelled) => {
            emitter.record_internal(
                "gate_evaluated",
                serde_json::json!({"attempt": model_call_ordinal, "outcome": "cancelled"}),
            )?;
            Ok(RoundGate::Cancelled)
        }
        Err(err) => {
            let error = super::core_adapter::core_to_ipc_error(err);
            emitter.record_internal(
                "gate_evaluated",
                serde_json::json!({
                    "attempt": model_call_ordinal,
                    "outcome": "error",
                    "code": &error.code,
                }),
            )?;
            Ok(RoundGate::Failed(error))
        }
    }
}

/// 执行一次 provider 流式调用并返回结果/取消/失败归类。
/// 只记录 provider_started/provider_finished；abort 安装失败、传输错误的终态转移与结算仍由调用方完成。
struct ProviderRoundReady {
    round: ent::gateway::RoundOutcome,
    decoder: ag::model_output::ModelOutputDecoder,
    visible_output: String,
    visible_output_chars: usize,
    observed_usage: Option<(usize, Option<usize>, Option<usize>)>,
    completion_tokens: Option<usize>,
    sent_serialized_chars: usize,
}

enum ProviderRoundResult {
    Ready(ProviderRoundReady),
    Cancelled,
    Failed {
        error: IpcError,
        visible_output_chars: usize,
        retry_after_ms: Option<u64>,
    },
}

/// 进度相位 → (action, label)。思考相位只提示「模型思考中…」，思考正文不进入事件流。
fn progress_label(phase: &str) -> (&'static str, &'static str) {
    match phase {
        "reasoning" => ("generating", "模型思考中…"),
        "tool_arguments" => ("generating", "正在组织工具参数…"),
        _ => ("generating", "正在等待模型响应…"),
    }
}

#[allow(clippy::too_many_arguments)]
/**
 * @GOV
 * codes:    BR-AG-VERIFY-001-EFFECT-AG-AG-TURN-077
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-VERIFY-001
 * boundary: in=PreparedProviderMessagesToolsAuditContextAndAbortState | out=ProviderRoundReadyCancelledOrFailedWithVisibleOutput | delegate=stream_round_with_session,install_agent_turn_abort_handle | effect=IPC-stream_round_with_session | consumer=BR-AG-VERIFY-001 | does_not=transitionTurnStateOrSettleTerminal
 */
async fn run_provider_round(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    cancelled: &Arc<AtomicBool>,
    session_id: &str,
    turn_id: &str,
    provider: &str,
    model: &str,
    runtime_profile: &str,
    messages: &[serde_json::Value],
    tools: &serde_json::Value,
    prompt_package: &ag::context::PromptPackageV2,
    final_prompt_audit: &mut Option<FinalPromptAuditLog>,
    model_call_ordinal: usize,
    workspace_plan_completed: bool,
) -> Result<ProviderRoundResult, IpcError> {
    let provider_messages = provider_messages_for_model(messages);
    if let Some(audit_log) = final_prompt_audit.as_mut() {
        let audit = build_prompt_audit_record(
            turn_id,
            session_id,
            model_call_ordinal,
            runtime_profile,
            provider,
            model,
            prompt_package,
            tools,
            &provider_messages,
        );
        audit_log.capture(audit);
    }
    emitter.record_internal(
        "provider_started",
        serde_json::json!({
            "roundIndex": model_call_ordinal,
            "provider": provider,
            "model": model,
            "protocolVersion": "binder-response-v2",
        }),
    )?;
    let mut decoder = ag::model_output::ModelOutputDecoder::default();
    let mut visible_output_chars = 0usize;
    let mut visible_output = String::new();
    let sent_serialized_chars = ag::token_meter::serialized_chars_len(messages, tools);
    let mut observed_usage: Option<(usize, Option<usize>, Option<usize>)> = None;
    // 展示用：本轮 completion tokens（与重试判定用的变量解耦，保证提交版本自洽）。
    let mut round_completion_tokens: Option<usize> = None;
    let mut observed_retry_after_ms: Option<u64> = None;

    use crate::ag::core::ports::{CoreLlmOutcome, CoreLlmRequest, LlmPort};
    let llm_adapter = super::core_adapter::AiGatewayLlmAdapter {
        state: Some(state),
        session_id: Some(session_id.to_string()),
        provider: provider.to_string(),
        model: model.to_string(),
    };
    // 本轮首个可见正文分片到达时，把“模型思考中…”回落为通用执行文案；
    // 思考正文本身始终不进入事件流，前端只看到这段提示。
    let mut answer_phase_announced = false;
    let mut on_chunk = |text: String| -> Result<(), crate::ag::core::ports::CoreError> {
        for visible in decoder
            .push(&text)
            .map_err(super::core_adapter::ipc_to_core_error)?
        {
            // Reject a resource-final handoff before exposing its finished-looking
            // prose. The response can then be corrected without a duplicate answer.
            if decoder.parsed_control().is_some_and(|control| {
                control.next_action == ag::model_output::ModelNextAction::Final
                    && control.intent.side_effect_intent
                        == ag::context::SideEffectIntentV2::StructurePlan
                    && control.completion.is_none()
                    && !workspace_plan_completed
            }) {
                continue;
            }
            if !answer_phase_announced {
                answer_phase_announced = true;
                let _ = emitter.emit(
                    latch,
                    AgTurnEventPayload::StepProgress {
                        action: "generating".to_string(),
                        label: "正在执行中…".to_string(),
                        detail: None,
                    },
                );
            }
            visible_output_chars += visible.chars().count();
            visible_output.push_str(&visible);
            emitter
                .emit_stream_chunk(latch, visible)
                .map_err(super::core_adapter::ipc_to_core_error)?;
        }
        Ok(())
    };
    let mut on_observe =
        |kind: &str, details: serde_json::Value| -> Result<(), crate::ag::core::ports::CoreError> {
            if kind == "provider_usage_observed" {
                if let Some(pt) = details["promptTokens"].as_u64() {
                    observed_usage = Some((
                        pt as usize,
                        details["cacheReadTokens"].as_u64().map(|v| v as usize),
                        details["cacheWriteTokens"].as_u64().map(|v| v as usize),
                    ));
                    round_completion_tokens = details["completionTokens"].as_u64().map(|v| v as usize);
                }
            } else if kind == "provider_retry_after_observed" {
                if let Some(ms) = details["retryAfterMs"].as_u64() {
                    observed_retry_after_ms = Some(ms);
                }
            } else if kind == "provider_progress_observed" {
                let phase = details["phase"].as_str().unwrap_or("upstream");
                let (action, label) = progress_label(phase);
                let _ = emitter.emit(
                    latch,
                    AgTurnEventPayload::StepProgress {
                        action: action.to_string(),
                        label: label.to_string(),
                        detail: None,
                    },
                );
            }
            emitter
                .record_internal(kind, details)
                .map(|_| ())
                .map_err(super::core_adapter::ipc_to_core_error)
        };
    let round = match llm_adapter
        .invoke_round_with_observer(
            CoreLlmRequest {
                turn_id: turn_id.to_string(),
                round_index: model_call_ordinal,
                messages: provider_messages,
                tools: tools.clone(),
                internal_compaction: false,
            },
            Arc::clone(cancelled),
            &mut on_chunk,
            &mut on_observe,
        )
        .await
    {
        Ok(CoreLlmOutcome::Cancelled) => {
            let _ = emitter.flush_stream_chunks(latch);
            emitter.record_internal(
                "provider_finished",
                serde_json::json!({"roundIndex": model_call_ordinal, "outcome": "cancelled"}),
            )?;
            return Ok(ProviderRoundResult::Cancelled);
        }
        Err(core_err) => {
            let retry_after_ms = core_err.retry_after_ms.or(observed_retry_after_ms);
            let error = super::core_adapter::core_to_ipc_error(core_err);
            let _ = emitter.flush_stream_chunks(latch);
            emitter.record_internal(
                "provider_finished",
                serde_json::json!({
                    "roundIndex": model_call_ordinal,
                    "outcome": if error.code.starts_with("AG_MODEL_CONTROL_") {
                        "model_protocol_rejected"
                    } else { "transport_error" },
                    "code": &error.code,
                    "prefixKind": decoder.prefix_kind(),
                }),
            )?;
            return Ok(ProviderRoundResult::Failed {
                error,
                visible_output_chars,
                retry_after_ms,
            });
        }
        Ok(CoreLlmOutcome::Failed { error: core_err, .. }) => {
            emitter.flush_stream_chunks(latch)?;
            emitter.record_internal(
                "provider_finished",
                serde_json::json!({"roundIndex": model_call_ordinal, "outcome": "failed"}),
            )?;
            let retry_after_ms = core_err.retry_after_ms.or(observed_retry_after_ms);
            return Ok(ProviderRoundResult::Failed {
                error: super::core_adapter::core_to_ipc_error(core_err),
                visible_output_chars,
                retry_after_ms,
            });
        }
        Ok(CoreLlmOutcome::Done { stop_reason, .. }) => {
            emitter.flush_stream_chunks(latch)?;
            emitter.record_internal(
                "provider_finished",
                serde_json::json!({"roundIndex": model_call_ordinal, "outcome": "done"}),
            )?;
            ent::gateway::RoundOutcome::Done { stop_reason }
        }
        Ok(CoreLlmOutcome::ToolCalls {
            calls,
            reasoning_state,
            ..
        }) => {
            emitter.flush_stream_chunks(latch)?;
            emitter.record_internal(
                "provider_finished",
                serde_json::json!({"roundIndex": model_call_ordinal, "outcome": "tool_calls"}),
            )?;
            ent::gateway::RoundOutcome::ToolCalls(
                calls
                    .into_iter()
                    .map(|c| ent::gateway::GwToolCall {
                        id: c.id,
                        name: c.name,
                        arguments: c.arguments,
                    })
                    .collect(),
                reasoning_state,
            )
        }
    };
    Ok(ProviderRoundResult::Ready(ProviderRoundReady {
        round,
        decoder,
        visible_output,
        visible_output_chars,
        observed_usage,
        completion_tokens: round_completion_tokens,
        sent_serialized_chars,
    }))
}

/// 只在“首字节前超时且没有任何可见输出”时自动重试：已输出正文的重试会重复展示。
/// 底层规则统一委派给纯内核 `ag::core::resilience`（单一真相源）。
pub(super) fn stream_length_truncation(error: &IpcError) -> bool {
    ag::core::resilience::is_stream_length_truncation(&error.code, &error.message)
}

pub(super) fn is_transient_http_retryable(code: &str) -> bool {
    ag::core::resilience::is_transient_http_retryable(code)
}

pub(super) fn stream_timeout_is_retryable(
    error: &IpcError,
    visible_output_chars: usize,
    attempt: u32,
) -> bool {
    ag::core::resilience::is_retryable_failure(
        &error.code,
        &error.message,
        error.retriable,
        visible_output_chars,
        attempt,
    )
}

pub(super) fn compute_retry_backoff_ms(attempt: u32, turn_id: &str) -> u64 {
    ag::core::resilience::compute_retry_backoff_ms(attempt, turn_id)
}

pub(super) async fn await_retry_backoff(
    delay_ms: u64,
    cancelled: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> bool {
    ag::core::resilience::await_cancellable_backoff(delay_ms, cancelled).await
}

impl<'a, R: tauri::Runtime> TurnToolLoopRunner<'a, R> {
    pub(super) async fn run_provider_round_with_gate(
        &mut self,
        round_index: usize,
        model_call_ordinal: usize,
    ) -> Result<ProviderRoundOutcome, IpcError> {
        use ag::tool::{ToolLoopEvent as TlEv, ToolLoopState as TlSt};
        let _round = round_index;
        if _round > 0 {
            debug_assert_eq!(self.st.turn_state, ag::turn::TurnState::AwaitingGate);
            match await_round_gate(
                self.ctx.state,
                self.emitter,
                &self.ctx.session_id,
                &self.ctx.turn_id,
                model_call_ordinal,
            )
            .await?
            {
                RoundGate::Proceed => {
                    self.st.turn_state =
                        ag::turn::transition(self.st.turn_state, ag::turn::TurnEvent::GatePassed)
                            .ok_or_else(sm_error)?;
                    emit_ag01(&self.ctx.app, &self.ctx.turn_id, self.st.turn_state);
                    // SM-AG-01 已完成 Assembling→AwaitingGate→GatePassed；这里是新的嵌套激活起点，
                    // 从初始态 ModelStreaming 开始，不是同一 SM-AG-02 激活内的状态转移。
                    self.st.tool_loop_state = TlSt::ModelStreaming;
                }
                RoundGate::Cancelled => {
                    // The preceding nested loop completed before this Gate wait.
                    self.finish_cancelled();
                    return Ok(ProviderRoundOutcome::Ended);
                }
                RoundGate::Denied(error) | RoundGate::Failed(error) => {
                    if let Ok(conn) = self.ctx.state.db.lock() {
                        settle_optional_task_run(
                            &conn,
                            self.st.task_run_id.as_deref(),
                            &self.ctx.turn_id,
                            ag::task::TurnOutcome::Failed,
                        );
                    }
                    if matches!(error.code.as_str(), "AG_GATE_DENIED" | "AG_QUOTA_EXCEEDED") {
                        emit_ag_turn_denied(
                            self.emitter,
                            &self.ctx.terminal_latch,
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &error,
                        );
                    } else {
                        emit_ag_turn_error_from(
                            self.emitter,
                            &self.ctx.terminal_latch,
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &error,
                            self.st.turn_state,
                        );
                    }
                    return Ok(ProviderRoundOutcome::Ended);
                }
            }
        }
        debug_assert_eq!(self.st.tool_loop_state, TlSt::ModelStreaming);
        // layer 是审计/装配内部元数据，发送 provider 前剥离（不进入模型输入）。
        let mut active_messages = self.st.messages.clone();
        let mut attempt = 0u32;
        let provider_result = loop {
            attempt += 1;
            self.emitter.record_internal(
                "attempt_started",
                serde_json::json!({
                    "roundIndex": model_call_ordinal,
                    "attempt": attempt,
                }),
            )?;
            let result = run_provider_round(
                self.ctx.state,
                self.emitter,
                &self.ctx.terminal_latch,
                &self.ctx.cancelled,
                &self.ctx.session_id,
                &self.ctx.turn_id,
                &self.ctx.provider,
                &self.ctx.model,
                &self.ctx.runtime_profile,
                &active_messages,
                &self.st.tools,
                &self.st.prompt_package,
                &mut self.st.final_prompt_audit,
                model_call_ordinal,
                self.ctx.workspace_plan_completed,
            )
            .await?;
            if let ProviderRoundResult::Failed {
                error,
                visible_output_chars,
                retry_after_ms,
            } = &result
            {
                self.emitter.record_internal(
                    "attempt_failed",
                    serde_json::json!({
                        "roundIndex": model_call_ordinal,
                        "attempt": attempt,
                        "code": error.code,
                        "retriable": error.retriable,
                        "visibleOutputChars": visible_output_chars,
                        "retryAfterMs": retry_after_ms,
                    }),
                )?;
                // Phase 1: 上游上下文窗口溢出自动救场（每回合最多 1 次，仅在尚未输出可见正文时触发）
                if ag::token_meter::is_context_window_exceeded(error)
                    && *visible_output_chars == 0
                    && !self.overflow_compaction_used
                {
                    self.overflow_compaction_used = true;
                    match self.run_llm_compaction("overflow_rescue", model_call_ordinal).await? {
                        CompactionOutcome::Applied => {
                            active_messages = self.st.messages.clone();
                            self.emitter.record_internal(
                                "context_overflow_rescued",
                                serde_json::json!({
                                    "roundIndex": model_call_ordinal,
                                    "attempt": attempt,
                                    "code": error.code,
                                }),
                            )?;
                            continue;
                        }
                        CompactionOutcome::Cancelled => {
                            break ProviderRoundResult::Cancelled;
                        }
                        CompactionOutcome::Skipped => {
                            // 兜底溢出自救：当 continuation < 4 无法走 LLM 摘要时，卸载较早多模态图片（含首轮与续轮）并收缩旧历史。
                            let offloaded_cont = ag::compaction::offload_oldest_images(
                                &mut self.st.continuation_messages,
                                4,
                            );
                            let offloaded_base = ag::compaction::offload_oldest_images(
                                &mut self.frozen_base_messages,
                                4,
                            );
                            let offloaded = offloaded_cont + offloaded_base;
                            let shrunk = shrink_session_history_if_exceeded(
                                &mut self.frozen_base_messages,
                                &self.st.tools,
                                self.ctx.model_capacity.input_tokens() * 75 / 100,
                            );
                            if offloaded > 0 || shrunk {
                                self.token_meter.reset_anchor();
                                self.st.messages = self.frozen_base_messages.clone();
                                self.st
                                    .messages
                                    .extend(self.st.continuation_messages.iter().cloned());
                                active_messages = self.st.messages.clone();
                                self.emitter.record_internal(
                                    "context_overflow_rescued",
                                    serde_json::json!({
                                        "roundIndex": model_call_ordinal,
                                        "attempt": attempt,
                                        "code": error.code,
                                        "offloadedImages": offloaded,
                                        "historyShrunk": shrunk,
                                    }),
                                )?;
                                continue;
                            }
                        }
                    }
                }
                if stream_timeout_is_retryable(error, *visible_output_chars, attempt) {
                    let is_len_trunc = stream_length_truncation(error);
                    let reason = if is_len_trunc {
                        active_messages.push(serde_json::json!({
                            "role": "user",
                            "content": "[RUNTIME DIRECTIVE] 上一轮工具参数因单次输出长度被截断，JSON 未完成且未执行。本批最多 6 个内容块、约 1500 个中文字符；只提交本批，不要重复已生成内容，继续使用当前任务与 currentDocument。"
                        }));
                        "length_truncation"
                    } else if is_transient_http_retryable(&error.code) {
                        "transient_http_backoff"
                    } else {
                        "no_visible_output"
                    };
                    let delay_ms = if is_len_trunc {
                        0
                    } else {
                        ag::core::resilience::compute_effective_retry_delay_ms(
                            compute_retry_backoff_ms(attempt, &self.ctx.turn_id),
                            *retry_after_ms,
                        )
                    };
                    self.emitter.record_internal(
                        "attempt_retry",
                        serde_json::json!({
                            "roundIndex": model_call_ordinal,
                            "attempt": attempt,
                            "code": error.code,
                            "reason": reason,
                            "delayMs": delay_ms,
                        }),
                    )?;
                    if delay_ms > 0 {
                        let wait_secs = delay_ms.div_ceil(1000).max(1);
                        let _ = self.emitter.emit(
                            &self.ctx.terminal_latch,
                            AgTurnEventPayload::StepProgress {
                                action: "generating".to_string(),
                                label: format!("网络繁忙，{wait_secs} 秒后自动重试…"),
                                detail: None,
                            },
                        );
                        if !ag::core::resilience::await_cancellable_backoff(
                            delay_ms,
                            &self.ctx.cancelled,
                        )
                        .await
                        {
                            break ProviderRoundResult::Cancelled;
                        }
                    }
                    continue;
                }
            }
            break result;
        };
        match provider_result {
            ProviderRoundResult::Ready(ready) => {
                if let Some((prompt_tokens, cache_read, cache_write)) = ready.observed_usage {
                    self.token_meter.record_provider_usage(
                        prompt_tokens,
                        cache_read,
                        cache_write,
                        ready.sent_serialized_chars,
                    );
                    self.token_meter
                        .record_anchored_images(ag::token_meter::count_images(&self.st.messages));
                    // 展示用合计：输入按各轮 prompt 计费求和（含工具续轮），输出按 completion 求和。
                    self.usage_input_tokens += prompt_tokens as u64;
                    self.usage_observed = true;
                }
                if let Some(completion_tokens) = ready.completion_tokens {
                    self.usage_output_tokens += completion_tokens as u64;
                    self.usage_observed = true;
                }
                Ok(ProviderRoundOutcome::Ready {
                    round: ready.round,
                    decoder: ready.decoder,
                    visible_output: ready.visible_output,
                    visible_output_chars: ready.visible_output_chars,
                })
            }
            ProviderRoundResult::Cancelled => {
                if !self.advance_or_settle(TlEv::Cancel) {
                    return Ok(ProviderRoundOutcome::Ended);
                }
                self.finish_cancelled();
                Ok(ProviderRoundOutcome::Ended)
            }
            ProviderRoundResult::Failed { error, .. } => {
                self.finish_failed_round(&error);
                Ok(ProviderRoundOutcome::Ended)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reasoning_progress_uses_thinking_label_without_exposing_details() {
        assert_eq!(progress_label("reasoning"), ("generating", "模型思考中…"));
        assert_eq!(progress_label("tool_arguments"), ("generating", "正在组织工具参数…"));
        assert_eq!(progress_label("upstream"), ("generating", "正在等待模型响应…"));
        assert_eq!(progress_label("unknown"), ("generating", "正在等待模型响应…"));
    }
}
