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
        /// 本轮失败前观测到的输出用量，用于区分「推理吃满预算」与「参数过大」。
        completion_tokens: Option<usize>,
        reasoning_tokens: Option<usize>,
    },
}

/// A2 · 判定当前轮次是否紧接非建档类 `propose_decision` / `ask_user_question` 恢复后的决策总结轮。
/// 工作区建档确认（`workspace_plan_completed == true`）后的续轮需要批量写文档，走工具轮预算（16,384）。
fn is_post_decision_summary_round(
    messages: &[serde_json::Value],
    workspace_plan_completed: bool,
) -> bool {
    if workspace_plan_completed {
        return false;
    }
    messages
        .iter()
        .rev()
        .find(|m| m["role"] == "user")
        .and_then(|m| m["content"].as_str())
        .is_some_and(|text| text.trim_start().starts_with("[DECISION RESULT — DATA ONLY]"))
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
    max_tokens: Option<usize>,
) -> Result<ProviderRoundResult, IpcError> {
    ag::dev_log::set_active_round(Some(model_call_ordinal));
    // Wave 3 F3：在剥离内部 `layer` 标签之前计算前缀指纹，确保 runtime_control 与前缀/尾追加分区精准可观测。
    ag::prompt_runtime::emit_prefix_fingerprint_telemetry(
        Some(turn_id),
        Some(session_id),
        Some(model_call_ordinal),
        messages,
        tools,
    );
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
    let mut observed_completion_tokens: Option<usize> = None;
    let mut observed_reasoning_tokens: Option<usize> = None;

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
    // 模型偶发把输入侧的历史围栏原样复述到正文（[DATA-ONLY …] + doc/turn 元数据）；
    // 在流式出口缓冲并剥离，避免内部围栏与元数据被展示给用户。
    let mut data_fence_buffer: Option<String> = None;
    let mut on_chunk = |text: String| -> Result<(), crate::ag::core::ports::CoreError> {
        for visible in decoder
            .push(&text)
            .map_err(super::core_adapter::ipc_to_core_error)?
        {
            let visible = if let Some(mut buffer) = data_fence_buffer.take() {
                buffer.push_str(&visible);
                let lower = buffer.to_ascii_lowercase();
                if lower.contains("[/data-only]") {
                    let body = strip_data_fence(&buffer);
                    if body.is_empty() {
                        continue;
                    }
                    body
                } else if is_data_fence_lead(&buffer) {
                    data_fence_buffer = Some(buffer);
                    continue;
                } else {
                    buffer
                }
            } else if visible_output.trim().is_empty() && is_data_fence_lead(&visible) {
                if visible.to_ascii_lowercase().contains("[/data-only]") {
                    let body = strip_data_fence(&visible);
                    if body.is_empty() {
                        continue;
                    }
                    body
                } else {
                    data_fence_buffer = Some(visible);
                    continue;
                }
            } else {
                visible
            };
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
                }
                observed_completion_tokens = details["completionTokens"].as_u64().map(|v| v as usize);
                observed_reasoning_tokens = details["reasoningTokens"].as_u64().map(|v| v as usize);
                round_completion_tokens = details["completionTokens"].as_u64().map(|v| v as usize);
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
                max_tokens,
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
                completion_tokens: observed_completion_tokens,
                reasoning_tokens: observed_reasoning_tokens,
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
                completion_tokens: observed_completion_tokens,
                reasoning_tokens: observed_reasoning_tokens,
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
    // 流结束时仍未闭合的围栏：剥离后补发，避免整段回答被丢弃。
    drop(on_chunk);
    if let Some(buffer) = data_fence_buffer.take() {
        let body = strip_data_fence(&buffer);
        if !body.is_empty() {
            visible_output_chars += body.chars().count();
            visible_output.push_str(&body);
            emitter.emit_stream_chunk(latch, body)?;
        }
    }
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

const LENGTH_RETRY_DIRECTIVE_ARGS: &str = "[RUNTIME DIRECTIVE] 上一轮工具参数因单次输出长度被截断，JSON 未完成且未执行。本批最多 6 个内容块、约 1500 个中文字符；只提交本批，不要重复已生成内容，继续使用当前任务与 currentDocument。";
const LENGTH_RETRY_DIRECTIVE_REASONING: &str = "[RUNTIME DIRECTIVE] 上一轮输出预算几乎全部消耗在内部推理上，正文与工具参数均未完成，且未执行任何操作。本轮请立即直接输出最小可执行的工具调用（或一句话正文），禁止再展开长篇推理；不要重复已生成内容，继续使用当前任务与 currentDocument。";

/// M4-WP4.3 · 长度截断后使用的纠正指令：按模型档位 Profile 提供的推理占比阈值区分「推理吃满」与「参数过大」。
/// 预算本身不再由本端预置墙；确实被上游拒绝时走 `record_output_limit_rejection` 学习。
pub(super) fn length_retry_directive_with_threshold(
    completion_tokens: Option<usize>,
    reasoning_tokens: Option<usize>,
    reasoning_dominant_percent: usize,
) -> &'static str {
    let threshold = reasoning_dominant_percent.clamp(30, 95);
    let reasoning_dominant = match (completion_tokens, reasoning_tokens) {
        (Some(completion), Some(reasoning)) if completion > 0 => {
            reasoning.saturating_mul(100) / completion >= threshold
        }
        _ => false,
    };
    if reasoning_dominant {
        LENGTH_RETRY_DIRECTIVE_REASONING
    } else {
        LENGTH_RETRY_DIRECTIVE_ARGS
    }
}

#[cfg(test)]
pub(super) fn length_retry_directive(
    completion_tokens: Option<usize>,
    reasoning_tokens: Option<usize>,
) -> &'static str {
    length_retry_directive_with_threshold(
        completion_tokens,
        reasoning_tokens,
        ag::prompt_runtime::DEFAULT_REASONING_DOMINANT_PERCENT,
    )
}

#[cfg(test)]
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
        // A2：按轮次角色收敛主回合默认输出/思考预算（工具/复检轮 ≤ 16,384，决策后总结/收尾轮 ≤ 8,192），
        // 避免高档推理模型默认 65,536 在异常循环中长时失控思考。
        let current_model_output_cap =
            crate::ag::prompt_runtime::model_capacity(&self.ctx.provider, &self.ctx.model)
                .output_tokens;
        let round_default_max_tokens = ag::prompt_runtime::select_round_output_budget(
            current_model_output_cap,
            ag::prompt_runtime::RoundOutputBudgetSignals {
                round_index: model_call_ordinal,
                has_tools: self.st.tools.as_array().is_some_and(|a| !a.is_empty()),
                is_post_decision_summary: is_post_decision_summary_round(
                    &active_messages,
                    self.ctx.workspace_plan_completed,
                ),
                is_wind_down_or_fail_recovery: self.st.wind_down_injected
                    || self.st.consecutive_all_fail_rounds > 0,
            },
        );
        let mut retry_max_tokens: Option<usize> = Some(round_default_max_tokens);
        let mut last_pre_send_est: usize;
        let provider_result = loop {
            attempt += 1;
            last_pre_send_est = self
                .token_meter
                .estimate_tokens(&active_messages, &self.st.tools);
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
                retry_max_tokens,
            )
            .await?;
            if let ProviderRoundResult::Failed {
                error,
                visible_output_chars,
                retry_after_ms,
                completion_tokens,
                reasoning_tokens,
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
                        "completionTokens": completion_tokens,
                        "reasoningTokens": reasoning_tokens,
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
                    let is_budget_reject =
                        ag::core::resilience::is_output_budget_rejection(&error.code, &error.message);
                    if is_len_trunc {
                        active_messages.push(serde_json::json!({
                            "role": "user",
                            "content": length_retry_directive_with_threshold(
                                *completion_tokens,
                                *reasoning_tokens,
                                self.ctx.model_capacity.reasoning_dominant_percent,
                            ),
                        }));
                        retry_max_tokens = Some(round_default_max_tokens);
                    } else if is_budget_reject {
                        // 上游拒绝本次 max_tokens：向下学习并立即用更小预算重试，不再撞同一面墙。
                        let attempted = retry_max_tokens.unwrap_or(round_default_max_tokens);
                        retry_max_tokens = Some(
                            crate::ag::prompt_runtime::record_output_limit_rejection(
                                &self.ctx.provider,
                                &self.ctx.model,
                                attempted,
                            )
                            .min(round_default_max_tokens),
                        );
                    } else {
                        retry_max_tokens = Some(round_default_max_tokens);
                    }
                    let reason = if is_len_trunc {
                        "length_truncation"
                    } else if is_budget_reject {
                        "output_budget_rejected"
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
                            "retryMaxTokens": retry_max_tokens,
                            "completionTokens": completion_tokens,
                            "reasoningTokens": reasoning_tokens,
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
                    self.token_meter.record_provider_usage_with_estimate(
                        prompt_tokens,
                        cache_read,
                        cache_write,
                        ready.sent_serialized_chars,
                        Some(last_pre_send_est),
                    );
                    self.token_meter
                        .record_anchored_images(ag::token_meter::count_images(&self.st.messages));
                    // 展示用合计：输入按各轮 prompt 计费求和（含工具续轮），输出按 completion 求和。
                    self.usage_input_tokens += prompt_tokens as u64;
                    self.usage_observed = true;
                    // 无限会话：实测 token 密度回写检查点（仅已有检查点时更新，不插空摘要）。
                    if let Some(density) = self.token_meter.observed_tokens_per_kchars() {
                        if let Ok(conn) = self.ctx.state.db.lock() {
                            let _ = ag::history::update_session_token_density(
                                &conn,
                                &self.ctx.workspace_id_for_turn,
                                &self.ctx.session_id,
                                density,
                            );
                        }
                    }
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

/// 判断一段正文是否以数据围栏 `[DATA-ONLY` 开头（含只到达前缀的分片）。
fn is_data_fence_lead(text: &str) -> bool {
    let trimmed = text.trim_start();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    let head: String = lower.chars().take("[data-only".len()).collect();
    "[data-only".starts_with(&head) || head.starts_with("[data-only")
}

/// 剥离模型复述的数据围栏：委托给 `ag::context::strip_data_fence`。
fn strip_data_fence(raw: &str) -> String {
    ag::context::strip_data_fence(raw)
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

    // covers: BR-AG-STATE-001
    #[test]
    fn length_retry_directive_switches_on_reasoning_share() {
        // 推理占比 ≥60% → 禁止长篇推理，直接输出。
        assert_eq!(
            length_retry_directive(Some(8_192), Some(6_565)),
            LENGTH_RETRY_DIRECTIVE_REASONING
        );
        // 参数型截断 → 拆小批次。
        assert_eq!(
            length_retry_directive(Some(8_192), Some(800)),
            LENGTH_RETRY_DIRECTIVE_ARGS
        );
        // 缺少 usage 时不臆断为推理型截断。
        assert_eq!(
            length_retry_directive(None, None),
            LENGTH_RETRY_DIRECTIVE_ARGS
        );
        // M4-WP4.3：按模型 Profile 阈值差异切换（62% 在 60% 档触发推理纠偏，在 65% 档触发参数拆批）。
        assert_eq!(
            length_retry_directive_with_threshold(Some(10_000), Some(6_200), 60),
            LENGTH_RETRY_DIRECTIVE_REASONING
        );
        assert_eq!(
            length_retry_directive_with_threshold(Some(10_000), Some(6_200), 65),
            LENGTH_RETRY_DIRECTIVE_ARGS
        );
    }

    // covers: BR-AG-STATE-001
    #[test]
    fn rejected_output_budget_is_detected_from_upstream_400() {
        assert!(crate::ag::core::resilience::is_output_budget_rejection(
            "HTTP_400",
            r#"{"error":{"message":"max_tokens must be less than or equal to 8192","param":"max_tokens"}}"#
        ));
        assert!(!crate::ag::core::resilience::is_output_budget_rejection(
            "HTTP_400",
            r#"{"error":{"message":"The supported API model names are deepseek-flash, deepseek-v4-pro"}}"#
        ));
        assert!(!crate::ag::core::resilience::is_output_budget_rejection(
            "HTTP_500",
            "max_tokens too large"
        ));
    }

    // covers: BR-AG-DATA-004
    #[test]
    fn echoed_data_fence_is_stripped_before_delivery() {
        let echoed = "[DATA-ONLY session_history]\ndoc=Some(\"a.docx\") turn=Some(\"t-1\")\n你好\n[/DATA-ONLY]";
        assert!(is_data_fence_lead(echoed));
        assert_eq!(strip_data_fence(echoed), "你好");
        let single_line = "[DATA-ONLY session_history] doc=Some(\"a.docx\") turn=Some(\"t-1\") 哈哈，我玩不了 [/DATA-ONLY]";
        assert_eq!(strip_data_fence(single_line), "哈哈，我玩不了");
        assert_eq!(
            strip_data_fence("[DATA-ONLY current_document]\n正文\n[/DATA-ONLY]"),
            "正文"
        );
        assert_eq!(strip_data_fence("普通回复"), "普通回复");
        assert!(is_data_fence_lead("[DATA"));
        assert!(!is_data_fence_lead("你好"));
    }

    #[test]
    fn post_decision_summary_round_distinguishes_decision_from_workspace_create() {
        let msgs = vec![
            serde_json::json!({ "role": "user", "content": "请把表格列宽调一下" }),
            serde_json::json!({
                "role": "user",
                "content": "[DECISION RESULT — DATA ONLY] {\"outcome\":\"confirm\"}\nContinue the same AgentTurn."
            }),
        ];
        assert!(is_post_decision_summary_round(&msgs, false));
        assert!(!is_post_decision_summary_round(&msgs, true));

        let normal = vec![serde_json::json!({ "role": "user", "content": "普通消息" })];
        assert!(!is_post_decision_summary_round(&normal, false));
    }
}
