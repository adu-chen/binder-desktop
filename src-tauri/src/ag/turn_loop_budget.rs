//! 回合预算测量、历史收缩、L1/L2 压缩与收尾编排（从 `turn_tool_loop.rs` 拆出，纯物理模块化）。

use super::*;

pub(super) fn runtime_context_fingerprint(
    facts: &crate::types::AgentContextFacts,
    active_doc_path: Option<&str>,
    active_snapshot: Option<&ag::blocks::AgentEditableSnapshot>,
) -> (String, serde_json::Value) {
    let snap_summary = active_snapshot.map(|s| {
        serde_json::json!({
            "source": s.source,
            "sessionVersion": s.session_version,
            "contentHash": s.content_hash,
        })
    });
    let mut facts_json = serde_json::to_value(facts).unwrap_or_default();
    if let Some(obj) = facts_json.as_object_mut() {
        // contextRevision / capturedAt 每次只读刷新都会递增，剔除后仅在真实文档/Diff/选区事实变化时才追加 delta。
        obj.remove("contextRevision");
        obj.remove("context_revision");
        obj.remove("capturedAt");
        obj.remove("captured_at");
    }
    let payload = serde_json::json!({
        "activeDocPath": active_doc_path,
        "activeSnapshot": snap_summary,
        "factsHash": ag::context::sha256_text(&facts_json.to_string()),
    });
    let hash = ag::context::sha256_text(&payload.to_string());
    (hash, payload)
}

/// V2 层 B 修复 (B-4) / R-2 统一收敛：直接委托纯内核单一真相源
/// `ag::compaction::prune_old_tool_results_json_aware`（>70% 预算时对非尾部 4 条的超大 tool 结果做 JSON 感知头尾裁剪）。
#[cfg(test)]
pub(super) fn prune_old_tool_results_if_needed(
    messages: &mut [serde_json::Value],
    tools: &serde_json::Value,
    input_limit_tokens: usize,
) -> (usize, usize) {
    ag::compaction::prune_old_tool_results_json_aware(
        messages,
        tools,
        &ag::token_meter::TokenMeter::default(),
        input_limit_tokens,
    )
}

/// 仅在旧工具裁剪后仍超过模型输入上限的极端场景下，按头尾各半紧急收缩 session_history，
/// 平时不触发以 100% 保护 Append-Only Prefix KV-Cache。
pub(super) fn shrink_session_history_if_exceeded(
    messages: &mut [serde_json::Value],
    tools: &serde_json::Value,
    input_limit_tokens: usize,
) -> bool {
    let measurement = ag::context::measure_prompt_budget(messages, tools);
    if measurement.estimated_tokens <= input_limit_tokens {
        return false;
    }
    let mut remaining_excess = (measurement.estimated_tokens - input_limit_tokens + 512) * 4;
    let mut shrunk = false;
    for msg in messages.iter_mut() {
        if remaining_excess == 0 {
            break;
        }
        let is_history = msg["layer"].as_str() == Some("session_history")
            || msg["content"]
                .as_str()
                .is_some_and(|s| s.contains("[DATA-ONLY session_history]"));
        if !is_history {
            continue;
        }
        if let Some(text) = msg["content"].as_str() {
            let total = text.chars().count();
            let target = total.saturating_sub(remaining_excess).max(512);
            if target + 128 < total {
                let head_len = target / 2;
                let tail_len = target.saturating_sub(head_len);
                let head: String = text.chars().take(head_len).collect();
                let tail: String = text.chars().skip(total.saturating_sub(tail_len)).collect();
                msg["content"] = serde_json::json!(format!(
                    "{head}\n\n[... 较早会话历史已自动收缩（非完整消息）以容纳本轮工具结果 ...]\n\n{tail}"
                ));
                let saved_chars = total.saturating_sub(target);
                remaining_excess = remaining_excess.saturating_sub(saved_chars);
                shrunk = true;
            }
        }
    }
    shrunk
}

impl<'a, R: tauri::Runtime> TurnToolLoopRunner<'a, R> {
    /// 回合收尾：纠正指令、只读失败守卫、SM-AG-01 转移、Prompt 重建与 Assembled。
    /// Prompt 重建的 Settle 失败在这里结算并返回 Ended；Propagate 失败向上传播。
    pub(super) async fn close_round(
        &mut self,
        model_call_ordinal: usize,
        response_rejected: bool,
        flags: &ToolCallFlags,
        protocol_correction_diagnostic: &Option<serde_json::Value>,
    ) -> Result<LoopFlow, IpcError> {
        if flags.final_only_correction_pending {
            self.st
                .continuation_messages
                .push(correction_instruction_for_protocol(
                    true,
                    &self.ctx.transport_protocol,
                ));
        } else if flags.parameter_correction_pending {
            let mut instruction =
                correction_instruction_for_protocol(false, &self.ctx.transport_protocol);
            if let Some(diagnostic) = protocol_correction_diagnostic.as_ref() {
                // Both values are generated from fixed schema vocabulary, never from the
                // rejected provider arguments. Give the model a precise repair target
                // without reintroducing the malformed payload as an example.
                let reason = diagnostic["reasonCode"]
                    .as_str()
                    .unwrap_or("schema_invalid");
                let field = diagnostic["fieldPath"].as_str().unwrap_or("$batch");
                let base = instruction["content"].as_str().unwrap_or_default();
                instruction["content"] = serde_json::json!(format!(
                    "本次拒绝位置：{field}；原因类别：{reason}。请从当前 schema 重新生成完整参数，不复制上一份被拒参数。\n{base}"
                ));
            }
            self.st.continuation_messages.push(instruction);
        }
        if flags.read_failure_final_pending {
            self.st.continuation_messages.push(serde_json::json!({
                "role":"user", "layer":"read_failure_final_only",
                "content":"[RUNTIME DIRECTIVE] 相同只读请求已重复失败，禁止再调用任何工具。请直接用自然语言说明已有成功证据、失败的读取及未完成范围，不能将失败读取视为已读，不能宣称原业务任务成功；如无法继续，明确说明需要用户补充或缩小什么范围。不要重放任何已有操作。"
            }));
        }
        if flags.round_tool_count > 0 {
            if flags.round_tool_success_count == 0 {
                self.st.consecutive_all_fail_rounds += 1;
            } else {
                self.st.consecutive_all_fail_rounds = 0;
            }
        }
        let approaching_loop_ceiling =
            self.st.current_round_index + 1 >= MAX_TOOL_LOOP_ROUNDS.saturating_sub(1);
        let stalled_all_fail =
            self.st.consecutive_all_fail_rounds >= CONSECUTIVE_ALL_FAIL_ROUNDS_LIMIT;
        if !self.st.wind_down_injected
            && !flags.read_failure_final_pending
            && (approaching_loop_ceiling || stalled_all_fail)
        {
            self.st.wind_down_injected = true;
            let wind_down_reason = if stalled_all_fail {
                "consecutive_all_fail"
            } else {
                "approaching_round_limit"
            };
            let wind_down_msg = if stalled_all_fail {
                format!(
                    "已连续 {} 轮所有工具调用均失败，为避免无效空转，禁止继续调用工具。请立即基于本回合已取得的成功证据向用户汇报当前结论、失败原因与尚未完成的范围，供用户决定下一步。",
                    self.st.consecutive_all_fail_rounds
                )
            } else {
                format!(
                    "本回合工具探索已接近最大轮次上限（{}/{}），禁止再调用新工具。请立即基于本回合已读取与处理的全部证据，输出完整阶段性成果或结论，并明确列出尚未覆盖的剩余部分供用户决定是否继续。",
                    self.st.current_round_index + 1,
                    MAX_TOOL_LOOP_ROUNDS
                )
            };
            self.st.continuation_messages.push(serde_json::json!({
                "role": "user",
                "layer": "loop_wind_down_final_only",
                "content": wind_down_msg,
            }));
            let _ = self.emitter.record_internal(
                "tool_loop_wind_down",
                serde_json::json!({
                    "roundIndex": self.st.current_round_index + 1,
                    "maxRounds": MAX_TOOL_LOOP_ROUNDS,
                    "consecutiveAllFailRounds": self.st.consecutive_all_fail_rounds,
                    "reason": wind_down_reason,
                }),
            );
        }
        if let Some((repeat_count, reminder_text)) = self.st.pending_repeat_reminder.take() {
            if !flags.read_failure_final_pending {
                self.st.continuation_messages.push(serde_json::json!({
                    "role": "user",
                    "layer": "repeat_tool_reminder",
                    "content": reminder_text,
                }));
                let _ = self.emitter.record_internal(
                    "repeat_tool_reminder_injected",
                    serde_json::json!({
                        "roundIndex": model_call_ordinal,
                        "repeatCount": repeat_count,
                    }),
                );
            }
        }
        if !self.st.pending_vision_attachments.is_empty() {
            // 观察桥模式：像素在进入主模型续轮前必须被替换为 DATA ONLY 观察报告（主模型零像素）。
            let observer = ag::vision_observer::resolve_vision_admission(
                &self.ctx.provider,
                &self.ctx.model,
            )
            .observer()
            .cloned();
            let pending: Vec<serde_json::Value> =
                self.st.pending_vision_attachments.drain(..).collect();
            for att in pending {
                let translated = match &observer {
                    Some(spec) => {
                        ag::vision_observer::translate_tool_attachment(
                            att,
                            spec,
                            &self.ctx.turn_id,
                            Some(self.ctx.session_id.as_str()),
                        )
                        .await
                    }
                    None => att,
                };
                self.st.continuation_messages.push(translated);
            }
            ag::vision_tools::offload_old_image_attachments(&mut self.st.continuation_messages, 3);
        }
        self.st.turn_state = ag::turn::transition(
            self.st.turn_state,
            if response_rejected {
                ag::turn::TurnEvent::ModelProtocolRejected
            } else {
                ag::turn::TurnEvent::ToolRoundCompleted
            },
        )
        .ok_or_else(sm_error)?;
        emit_ag01(&self.ctx.app, &self.ctx.turn_id, self.st.turn_state);
        // V2 层 B 修复 (B-1 + B-3 + B-4):
        // 1) 前缀严格 Append-Only（frozen_base_messages 永不原地改写），确保多轮历史持续命中 KV-Cache；
        // 2) 运行态快照仅在哈希真实变化时，于 continuation_messages 尾部追加一条轻量 runtime_context_delta；
        // 3) tools 数组全程保持恒定不置空；仅当预算 >70% 时触发较早 tool 结果头尾裁剪。
        let (ctx_hash, ctx_payload) = runtime_context_fingerprint(
            &self.st.agent_context_facts,
            self.ctx.active_doc_path.as_deref(),
            self.st.active_snapshot.as_ref(),
        );
        if ctx_hash != self.last_runtime_context_hash {
            self.st.continuation_messages.push(serde_json::json!({
                "role": "user",
                "layer": "runtime_context_delta",
                "content": format!(
                    "[RUNTIME CONTEXT UPDATE — DATA ONLY] 宿主编辑态已更新（覆盖此前旧快照）：{}",
                    ctx_payload
                )
            }));
            self.last_runtime_context_hash = ctx_hash;
        }
        // Phase 4: 将运行中 SteerInbox 纠偏消息尾追加进 continuation_messages（不破 KV-Cache）。
        let steer_messages = crate::ag::turn_control::drain_active_turn_steer(
            self.ctx.state,
            &self.ctx.session_id,
            &self.ctx.turn_id,
        );
        if !steer_messages.is_empty() {
            // 用户主动纠偏后重置重复调用计数器与无进展早停计数，避免历史策略计数干扰新指令。
            self.st.repeat_tool_counts.clear();
            self.st.pending_repeat_reminder = None;
            self.st.consecutive_all_fail_rounds = 0;
            self.st.wind_down_injected = false;
        }
        for steer_text in steer_messages {
            self.st.continuation_messages.push(serde_json::json!({
                "role": "user",
                "layer": "user_steer",
                "content": format!("[USER STEER UPDATE] {steer_text}"),
            }));
            let _ = self.emitter.record_internal(
                "user_steer_applied",
                serde_json::json!({ "roundIndex": model_call_ordinal }),
            );
        }
        let base_len = self.frozen_base_messages.len();
        let mut next_messages = self.frozen_base_messages.clone();
        next_messages.extend(self.st.continuation_messages.iter().cloned());
        let input_limit = self.ctx.model_capacity.input_tokens();
        // W4-2 快路径去重：先单次测量预算；未触及 70% 水位时跳过多余的 3–4 次全量 JSON 序列化。
        let mut budget_measurement =
            ag::context::measure_prompt_budget(&next_messages, &self.st.tools);
        let soft_limit = input_limit * 70 / 100;
        let mut anchored_est = self
            .token_meter
            .last_prompt_tokens()
            .map(|_| self.token_meter.estimate_tokens(&next_messages, &self.st.tools));
        let anchored_above_soft = anchored_est.is_some_and(|est| est > soft_limit);
        let mut pruned_tools = 0usize;
        if budget_measurement.estimated_tokens > soft_limit || anchored_above_soft {
            // 先检查是否被超长旧 session_history 挤爆（仅当超限时收缩，平时零改动保 KV-Cache），
            // 再对较早的超大 tool 结果做 B-4 裁剪，避免为了保旧历史而裁掉本轮刚读的页面。
            let history_shrunk =
                shrink_session_history_if_exceeded(&mut next_messages, &self.st.tools, soft_limit);
            let (_est_tokens, pruned) = ag::compaction::prune_old_tool_results_json_aware(
                &mut next_messages,
                &self.st.tools,
                &self.token_meter,
                input_limit,
            );
            pruned_tools = pruned;
            let history_shrunk_hard =
                shrink_session_history_if_exceeded(&mut next_messages, &self.st.tools, input_limit);
            // 将已触发的 L1 裁剪/历史收缩写回工作态，避免后续每续轮重复深拷贝并重跑同一批大工具输出裁剪。
            if (history_shrunk || history_shrunk_hard) && next_messages.len() >= base_len {
                self.frozen_base_messages = next_messages[..base_len].to_vec();
            }
            if pruned_tools > 0 && next_messages.len() >= base_len {
                self.st.continuation_messages = next_messages[base_len..].to_vec();
            }
            if history_shrunk || history_shrunk_hard || pruned_tools > 0 {
                budget_measurement =
                    ag::context::measure_prompt_budget(&next_messages, &self.st.tools);
                if self.token_meter.last_prompt_tokens().is_some() {
                    anchored_est = Some(
                        self.token_meter
                            .estimate_tokens(&next_messages, &self.st.tools),
                    );
                }
            }
        }
        // Phase 1: 若真实锚定（或重置锚点后的回退估算）水位仍超 82%，触发写作特化 6 段式 LLM 摘要压缩；
        // 受单回合退避/熔断约束，禁止失败后每轮盲目重试。
        let anchored_est = anchored_est.unwrap_or(budget_measurement.estimated_tokens);
        let mut l2_compacted = false;
        if anchored_est > input_limit.saturating_mul(ag::compaction::COMPACTION_TRIGGER_PCT) / 100
            && should_attempt_proactive_compaction(
                self.compaction_count,
                self.compaction_consecutive_failures,
                self.compaction_backoff_until_round,
                model_call_ordinal,
            )
            && (self.st.continuation_messages.len() >= 4 || self.frozen_base_messages.len() > 2)
        {
            match self.run_llm_compaction("budget_threshold", model_call_ordinal).await? {
                CompactionOutcome::Applied => {
                    l2_compacted = true;
                    next_messages = self.frozen_base_messages.clone();
                    next_messages.extend(self.st.continuation_messages.iter().cloned());
                    budget_measurement =
                        ag::context::measure_prompt_budget(&next_messages, &self.st.tools);
                }
                CompactionOutcome::Cancelled => {
                    self.finish_cancelled();
                    return Ok(LoopFlow::Ended);
                }
                CompactionOutcome::Skipped => {}
            }
        }
        let est_tokens = budget_measurement.estimated_tokens;
        let exceeded = est_tokens > input_limit;
        if ag::dev_log::track_a_enabled() {
            let utilization_pct = if input_limit > 0 {
                est_tokens.saturating_mul(100) / input_limit
            } else {
                0
            };
            let action = if exceeded {
                "reject"
            } else if l2_compacted {
                "l2_compact"
            } else if pruned_tools > 0 {
                "l1_prune"
            } else {
                "pass"
            };
            ag::dev_log::emit(
                "AG_PROMPT",
                if exceeded { "WARN" } else { "INFO" },
                Some(&self.ctx.turn_id),
                Some(&self.ctx.session_id),
                Some(model_call_ordinal),
                "prompt.budget_checked",
                &format!("est={est_tokens}/{input_limit} ({utilization_pct}%) action={action}"),
                None,
                Some(serde_json::json!({
                    "estimatedTokens": est_tokens,
                    "anchoredFromProvider": self.token_meter.last_prompt_tokens().is_some(),
                    "inputLimitTokens": input_limit,
                    "utilizationPct": utilization_pct,
                    "prunedOldToolResults": pruned_tools,
                    "action": action,
                })),
            );
        }
        let stage = if response_rejected {
            "protocol_correction"
        } else {
            "tool_result"
        };
        let _ = self.emitter.record_prompt_budget(
            stage,
            &budget_measurement,
            serde_json::json!({
                "appendOnlyPrefix": true,
                "prunedOldToolResults": pruned_tools,
            }),
            self.ctx.model_capacity,
        );
        if exceeded {
            let error = IpcError::new(
                "AG_PROMPT_BUDGET_EXCEEDED",
                &format!(
                    "当前回合累计上下文估算 {} tokens 超过模型输入上限 {} tokens，已停止继续请求。",
                    est_tokens, input_limit
                ),
                true,
                false,
            );
            settle_and_emit_ag_turn_error_from(
                self.ctx.state,
                self.st.task_run_id.as_deref(),
                self.emitter,
                &self.ctx.terminal_latch,
                &self.ctx.app,
                &self.ctx.turn_id,
                &error,
                ag::turn::TurnState::Assembling,
            );
            return Ok(LoopFlow::Ended);
        }
        self.st.messages = next_messages;
        self.emitter.record_internal(
            "prompt_rebuilt",
            serde_json::json!({
                "nextRound": model_call_ordinal + 1,
                "intentRevision": self.st.intent_result.revision,
                "contextTraceId": self.st.prompt_package.context_trace_id,
                "toolManifestHash": self.st.prompt_package.tool_manifest_hash,
                "appendOnlyPrefix": true,
            }),
        )?;
        self.st.turn_state =
            ag::turn::transition(self.st.turn_state, ag::turn::TurnEvent::Assembled)
                .ok_or_else(sm_error)?;
        emit_ag01(&self.ctx.app, &self.ctx.turn_id, self.st.turn_state);
        Ok(LoopFlow::Continue)
    }

    /**
     * @GOV
     * codes:    BR-ENT-VERIFY-001-GUARD-AG-AG-TURN-101, BR-AG-DATA-002-GUARD-AG-AG-TURN-101
     * type:     GUARD
     * chain:    AG-TURN
     * rules:    BR-ENT-VERIFY-001, BR-AG-DATA-002
     * term_ref: TERM-AG-001
     * boundary: in=FrozenBaseContinuationMessagesAndCancelSignal | out=CompactionOutcome(CompactedSkippedOrCancelled) | effect=net-gate | delegate=check_gate_detailed,stream_round_with_session | does_not=bypassServerGateOrMutatePersistedUiHistory | consumer=BR-ENT-VERIFY-001,BR-AG-DATA-002
     */
    /// Phase 1 / R-1 修复: 无工具内部 LLM 摘要压缩（Log vs. Model View 分离，仅改写模型上下文窗口，不改 UI 历史）。
    /// 接入与主循环一致的 `check_gate_detailed` + `install_agent_turn_abort_handle` + `Abortable`。
    pub(super) async fn run_llm_compaction(
        &mut self,
        trigger: &str,
        model_call_ordinal: usize,
    ) -> Result<CompactionOutcome, IpcError> {
        if self.ctx.cancelled.load(std::sync::atomic::Ordering::Acquire) {
            return Ok(CompactionOutcome::Cancelled);
        }
        let input_limit = self.ctx.model_capacity.input_tokens();
        let Some(plan) = ag::compaction::build_compaction_plan(
            &self.frozen_base_messages,
            &self.st.continuation_messages,
            input_limit,
        ) else {
            return Ok(CompactionOutcome::Skipped);
        };
        // BR-ENT-VERIFY-001：内部压缩调用统一经六边形 GatePort + LlmPort（AiGatewayLlmAdapter）执行。
        use crate::ag::core::ports::{CoreGateOutcome, CoreLlmOutcome, CoreLlmRequest, GatePort, LlmPort};
        let gate_adapter = super::core_adapter::BinderGateAdapter {
            state: self.ctx.state,
            session_id: &self.ctx.session_id,
            turn_id: &self.ctx.turn_id,
        };
        let compaction_model = compaction_model_for(&self.ctx.provider, &self.ctx.model);
        let shadowed_tokens = plan.shadowed_estimated_tokens;
        match gate_adapter.check_gate(model_call_ordinal).await {
            Ok(CoreGateOutcome::Passed) => {}
            Ok(CoreGateOutcome::Denied(err)) => {
                let _ = self.emitter.record_internal(
                    "context_compaction_gate_denied",
                    serde_json::json!({
                        "trigger": trigger,
                        "roundIndex": model_call_ordinal,
                        "code": err.code,
                    }),
                );
                self.record_compaction_failure(
                    trigger,
                    model_call_ordinal,
                    &compaction_model,
                    "gate_denied",
                    0,
                    shadowed_tokens,
                );
                return Ok(CompactionOutcome::Skipped);
            }
            Ok(CoreGateOutcome::Cancelled) => {
                let _ = self.emitter.record_internal(
                    "context_compaction_cancelled",
                    serde_json::json!({
                        "trigger": trigger,
                        "roundIndex": model_call_ordinal,
                    }),
                );
                return Ok(CompactionOutcome::Cancelled);
            }
            Err(_) => {
                self.record_compaction_failure(
                    trigger,
                    model_call_ordinal,
                    &compaction_model,
                    "gate_error",
                    0,
                    shadowed_tokens,
                );
                return Ok(CompactionOutcome::Skipped);
            }
        }
        let _ = self.emitter.emit(
            &self.ctx.terminal_latch,
            AgTurnEventPayload::StepProgress {
                action: "generating".to_string(),
                label: "正在整理较早对话…".to_string(),
                detail: None,
            },
        );
        let llm_adapter = super::core_adapter::AiGatewayLlmAdapter {
            state: Some(self.ctx.state),
            session_id: Some(self.ctx.session_id.clone()),
            provider: self.ctx.provider.clone(),
            model: compaction_model.clone(),
        };
        let mut sink_noop = |_chunk: String| {};
        let llm_outcome = llm_adapter
            .invoke_round(
                CoreLlmRequest {
                    turn_id: self.ctx.turn_id.clone(),
                    round_index: model_call_ordinal,
                    messages: plan.compaction_messages,
                    tools: serde_json::json!([]),
                    internal_compaction: true,
                    max_tokens: Some(COMPACTION_MAX_OUTPUT_TOKENS),
                },
                Arc::clone(&self.ctx.cancelled),
                &mut sink_noop,
            )
            .await;
        if self.ctx.cancelled.load(std::sync::atomic::Ordering::Acquire) {
            let _ = self.emitter.record_internal(
                "context_compaction_cancelled",
                serde_json::json!({
                    "trigger": trigger,
                    "roundIndex": model_call_ordinal,
                }),
            );
            return Ok(CompactionOutcome::Cancelled);
        }
        let summary = match llm_outcome {
            Ok(CoreLlmOutcome::Cancelled) => {
                let _ = self.emitter.record_internal(
                    "context_compaction_cancelled",
                    serde_json::json!({
                        "trigger": trigger,
                        "roundIndex": model_call_ordinal,
                    }),
                );
                return Ok(CompactionOutcome::Cancelled);
            }
            Ok(CoreLlmOutcome::Done { text, .. }) => text,
            Ok(CoreLlmOutcome::Failed { .. }) => {
                self.record_compaction_failure(
                    trigger,
                    model_call_ordinal,
                    &compaction_model,
                    "llm_failed",
                    0,
                    shadowed_tokens,
                );
                return Ok(CompactionOutcome::Skipped);
            }
            Ok(CoreLlmOutcome::ToolCalls { .. }) => {
                self.record_compaction_failure(
                    trigger,
                    model_call_ordinal,
                    &compaction_model,
                    "unexpected_tool_calls",
                    0,
                    shadowed_tokens,
                );
                return Ok(CompactionOutcome::Skipped);
            }
            Err(_) => {
                self.record_compaction_failure(
                    trigger,
                    model_call_ordinal,
                    &compaction_model,
                    "llm_error",
                    0,
                    shadowed_tokens,
                );
                return Ok(CompactionOutcome::Skipped);
            }
        };
        let summary_chars = summary.chars().count();
        let pinned_state = ag::compaction::PinnedRuntimeState {
            plan_compact_lines: self
                .st
                .working_plan
                .as_ref()
                .map(|p| p.to_compact_pinned_lines()),
            verified_anchors: self.st.pinned_anchors.clone(),
            loaded_skill_ids: self.st.loaded_skill_ids.clone(),
            completed_edits: self.st.completed_edits.clone(),
            shared_facts: self
                .st
                .working_plan
                .as_ref()
                .map(|plan| plan.shared_facts.iter().take(8).cloned().collect())
                .unwrap_or_default(),
            disk_verified_paths: self
                .st
                .working_plan
                .as_ref()
                .and_then(|plan| {
                    let root = self.ctx.ws_root.as_deref()?;
                    let mut verified = Vec::new();
                    for step in &plan.steps {
                        for target in &step.targets {
                            if verified.len() >= 8 {
                                break;
                            }
                            if let Ok(path) =
                                crate::workspace::resolve_in_workspace(std::path::Path::new(root), target)
                            {
                                if path.exists() {
                                    verified.push(target.clone());
                                }
                            }
                        }
                    }
                    Some(verified)
                })
                .unwrap_or_default(),
            discarded_draft_note: None,
        };
        let pinned_preview = ag::compaction::render_pinned_runtime_state(
            &pinned_state,
            ag::compaction::PINNED_STATE_DEFAULT_MAX_CHARS,
        );
        let combined_for_guard = match &pinned_preview {
            Some(block) => format!("{}\n\n{}", summary.trim(), block),
            None => summary.clone(),
        };
        let (effective_ok, use_pinned) = if ag::compaction::is_compaction_summary_effective(
            &combined_for_guard,
            shadowed_tokens,
        ) {
            (true, pinned_preview.is_some())
        } else if ag::compaction::is_compaction_summary_effective(&summary, shadowed_tokens) {
            (true, false)
        } else {
            (false, false)
        };
        if effective_ok {
            ag::compaction::apply_compaction_summary_with_pinned(
                &mut self.frozen_base_messages,
                &mut self.st.continuation_messages,
                plan.preserved_tail,
                &summary,
                use_pinned.then_some(&pinned_state),
            );
            let mut rebuilt = self.frozen_base_messages.clone();
            rebuilt.extend(self.st.continuation_messages.iter().cloned());
            self.st.messages = rebuilt;
            self.token_meter.reset_anchor();
            self.compaction_count += 1;
            // 无限会话（AG-SESSION-INFINITY-01）：L2 生效即落库检查点，供关闭重开热重载与 Session Fork 复用。
            // 与 AST 长期记忆表完全解耦；DB 锁只在本块内持有，避免与 record_internal 再次取锁死锁。
            {
                let density = self
                    .token_meter
                    .observed_tokens_per_kchars()
                    .map(|value| value as u32);
                let covered_through_turn_id = self
                    .ctx
                    .history
                    .iter()
                    .rev()
                    .find_map(|turn| turn.turn_id.clone());
                let updated_at = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                if let Ok(conn) = self.ctx.state.db.lock() {
                    let _ = ag::history::upsert_session_checkpoint(
                        &conn,
                        &ag::history::AgentSessionCheckpointRecord {
                            session_id: self.ctx.session_id.clone(),
                            workspace_id: self.ctx.workspace_id_for_turn.clone(),
                            summary_md: summary.clone(),
                            pinned_state_json: serde_json::to_string(&pinned_state)
                                .unwrap_or_else(|_| "{}".to_string()),
                            covered_through_turn_id,
                            observed_tokens_per_kchars: density,
                            compaction_count: self.compaction_count as i64,
                            updated_at,
                        },
                    );
                }
            }
            self.compaction_consecutive_failures = 0;
            self.compaction_backoff_until_round = 0;
            // Wave 4 A1：L2 压缩生效后清空本回合 docx_op_catalog 去重缓存并复位计数，
            // 防止早期目录回执被折叠出上下文后再次查询返回 deduplicated: true 死锁。
            let docx_catalog_dedup_reset_count = super::batch::reset_docx_catalog_dedup_cache(
                &mut self.st.queried_docx_catalog_keys,
                &mut self.st.docx_catalog_call_count,
            );
            let _ = self.emitter.record_internal(
                "context_compacted",
                serde_json::json!({
                    "trigger": trigger,
                    "roundIndex": model_call_ordinal,
                    "summarizedMessageCount": plan.summarized_message_count,
                    "summaryChars": summary_chars,
                    "compactionCount": self.compaction_count,
                    "docxCatalogDedupResetCount": docx_catalog_dedup_reset_count,
                    "pinnedAnchorsCount": if use_pinned { pinned_state.verified_anchors.len().min(10) } else { 0 },
                    "pinnedPlanAttached": use_pinned && pinned_state.plan_compact_lines.is_some(),
                    "pinnedSkillCount": if use_pinned { pinned_state.loaded_skill_ids.len() } else { 0 },
                }),
            );
            return Ok(CompactionOutcome::Applied);
        }
        let fail_reason = if summary.trim().is_empty() {
            "empty_summary"
        } else {
            "shrink_guard_rejected"
        };
        self.record_compaction_failure(
            trigger,
            model_call_ordinal,
            &compaction_model,
            fail_reason,
            summary_chars,
            shadowed_tokens,
        );
        Ok(CompactionOutcome::Skipped)
    }

    fn record_compaction_failure(
        &mut self,
        trigger: &str,
        model_call_ordinal: usize,
        compaction_model: &str,
        reason: &str,
        summary_chars: usize,
        shadowed_tokens: usize,
    ) {
        self.compaction_consecutive_failures = self.compaction_consecutive_failures.saturating_add(1);
        let backoff_until = next_compaction_backoff_until(
            model_call_ordinal,
            self.compaction_consecutive_failures,
        );
        self.compaction_backoff_until_round = backoff_until;
        let circuit_open = self.compaction_consecutive_failures >= COMPACTION_CIRCUIT_BREAKER_THRESHOLD;
        let _ = self.emitter.record_internal(
            "context_compaction_failed",
            serde_json::json!({
                "trigger": trigger,
                "roundIndex": model_call_ordinal,
                "reason": reason,
                "summaryChars": summary_chars,
                "shadowedTokens": shadowed_tokens,
                "consecutiveFailures": self.compaction_consecutive_failures,
                "backoffUntilRound": if circuit_open { None } else { Some(backoff_until) },
                "circuitOpen": circuit_open,
            }),
        );
        emit_compaction_l2_failed_warn(
            Some(&self.ctx.turn_id),
            Some(&self.ctx.session_id),
            model_call_ordinal,
            trigger,
            compaction_model,
            reason,
            summary_chars,
            shadowed_tokens,
            self.compaction_consecutive_failures,
            backoff_until,
            circuit_open,
        );
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn emit_compaction_l2_failed_warn(
    turn_id: Option<&str>,
    session_id: Option<&str>,
    round_index: usize,
    trigger: &str,
    compaction_model: &str,
    reason: &str,
    summary_chars: usize,
    shadowed_tokens: usize,
    consecutive_failures: u32,
    backoff_until_round: usize,
    circuit_open: bool,
) {
    ag::dev_log::emit(
        "AG_CONTEXT",
        "WARN",
        turn_id,
        session_id,
        Some(round_index),
        "compaction.l2_failed",
        &format!(
            "reason={reason} model={compaction_model} summary_chars={summary_chars} failures={consecutive_failures} circuit_open={circuit_open}"
        ),
        None,
        Some(serde_json::json!({
            "compactionLayer": "L2",
            "trigger": trigger,
            "model": compaction_model,
            "reason": reason,
            "summaryChars": summary_chars,
            "shadowedTokens": shadowed_tokens,
            "consecutiveFailures": consecutive_failures,
            "backoffUntilRound": if circuit_open { None } else { Some(backoff_until_round) },
            "circuitOpen": circuit_open,
        })),
    );
}

/// Wave 3 A1 · 主动 L2 压缩单次失败后的退避冷却轮数（首次失败跳过接下来 3 轮）。
pub(super) const COMPACTION_FAILURE_COOLDOWN_ROUNDS: usize = 3;
/// Wave 3 A1 · 同一回合主动 L2 压缩连续失败熔断阈值（连续 2 次失败后本回合不再盲目重试）。
pub(super) const COMPACTION_CIRCUIT_BREAKER_THRESHOLD: u32 = 2;

pub(super) fn next_compaction_backoff_until(
    current_round: usize,
    consecutive_failures: u32,
) -> usize {
    if consecutive_failures >= COMPACTION_CIRCUIT_BREAKER_THRESHOLD {
        usize::MAX
    } else {
        current_round.saturating_add(COMPACTION_FAILURE_COOLDOWN_ROUNDS + 1)
    }
}

pub(super) fn should_attempt_proactive_compaction(
    compaction_count: u32,
    consecutive_failures: u32,
    backoff_until_round: usize,
    current_round: usize,
) -> bool {
    compaction_count < 3
        && consecutive_failures < COMPACTION_CIRCUIT_BREAKER_THRESHOLD
        && current_round >= backoff_until_round
}

/// M5-A1 · 内部无工具 L2 摘要压缩模型选择：同供应商若当前使用重度推理档（如 `deepseek-v4-pro`），
/// 优先路由至同源轻量快档（`deepseek-flash`），避免一次无工具摘要耗 50s+ 阻塞交互。
pub(super) fn compaction_model_for(provider: &str, model: &str) -> String {
    let p = provider.trim().to_ascii_lowercase();
    let m = model.trim().to_ascii_lowercase();
    match (p.as_str(), m.as_str()) {
        ("deepseek", "deepseek-v4-pro") | ("deepseek", "deepseek-reasoner") => {
            "deepseek-flash".to_string()
        }
        _ => model.to_string(),
    }
}

/// Wave 3 A1 · L2 摘要压缩安全输出预算（配合压缩请求关闭思考，4096 tokens 作为充足兜底，防止空正文）。
pub(super) const COMPACTION_MAX_OUTPUT_TOKENS: usize = 4_096;

#[cfg(test)]
mod compaction_routing_tests {
    use super::*;

    #[test]
    fn compaction_routes_heavy_reasoning_models_to_fast_sibling_and_bounds_output() {
        assert_eq!(
            compaction_model_for("deepseek", "deepseek-v4-pro"),
            "deepseek-flash"
        );
        assert_eq!(
            compaction_model_for("deepseek", "deepseek-reasoner"),
            "deepseek-flash"
        );
        assert_eq!(
            compaction_model_for("deepseek", "deepseek-flash"),
            "deepseek-flash"
        );
        assert_eq!(
            compaction_model_for("anthropic", "claude-sonnet-4-6"),
            "claude-sonnet-4-6"
        );
        assert!(
            COMPACTION_MAX_OUTPUT_TOKENS >= 4_096,
            "compaction output budget must be >= 4096"
        );
    }

    #[test]
    fn compaction_failure_triggers_warn_backoff_and_circuit_breaker() {
        // 初始允许主动压缩
        assert!(should_attempt_proactive_compaction(0, 0, 0, 10));

        // 第 10 轮首次失败（如空摘要）：退避跳过第 11、12、13 轮，第 14 轮允许复试
        let backoff1 = next_compaction_backoff_until(10, 1);
        assert_eq!(backoff1, 14);
        assert!(!should_attempt_proactive_compaction(0, 1, backoff1, 11));
        assert!(!should_attempt_proactive_compaction(0, 1, backoff1, 12));
        assert!(!should_attempt_proactive_compaction(0, 1, backoff1, 13));
        assert!(should_attempt_proactive_compaction(0, 1, backoff1, 14));

        // 连续第 2 次失败：直接熔断，后续任意轮次不再盲目重试
        let backoff2 = next_compaction_backoff_until(14, 2);
        assert_eq!(backoff2, usize::MAX);
        assert!(!should_attempt_proactive_compaction(0, 2, backoff2, 15));
        assert!(!should_attempt_proactive_compaction(0, 2, backoff2, 100));

        // 发射 WARN 级别 compaction.l2_failed 观测事件不 panic 且能落盘
        emit_compaction_l2_failed_warn(
            Some("turn-compaction-warn"),
            Some("sess-compaction-warn"),
            10,
            "budget_threshold",
            "deepseek-flash",
            "empty_summary",
            0,
            12_000,
            1,
            backoff1,
            false,
        );
    }

    // covers: BR-AG-DATA-002
    // covers: BR-AG-OBS-002
    #[test]
    fn l2_compaction_dedup_reset_count_survives_audit_metadata_allowlist() {
        let payload = serde_json::json!({
            "compactionLayer": "L2",
            "shadowedTokens": 12000,
            "summaryTokens": 900,
            "summaryChars": 1800,
            "docxCatalogDedupResetCount": 3,
            "rawSummaryBody": "must-be-stripped-by-audit-allowlist"
        });
        let audited = crate::ag::turn_events::audit_metadata_level(&payload, true);
        assert_eq!(audited["compactionLayer"], "L2");
        assert_eq!(audited["docxCatalogDedupResetCount"], 3);
        assert!(
            audited.get("rawSummaryBody").is_none(),
            "audit_metadata_level 不得透出非白名单正文"
        );
    }
}
