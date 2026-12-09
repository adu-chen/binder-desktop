//! 工具批次鉴权、并发只读预取、写屏障独占派发与结果回填（从 `turn_tool_loop.rs` 拆出，纯物理模块化）。

use super::*;

/// SM-AG-05 检查周期前置复位 helper：将非锁存终态复位至 `Idle`，并在 `RefiningProposal` 态推进 `ProposalRefined`；
/// `CheckBudgetExhausted` 与 `Cancelled` 永久锁存，绝不复位。
fn prepare_visual_self_check_cycle(ctx: &mut ag::visual_self_check::VisualSelfCheckContext) {
    if matches!(
        ctx.state,
        ag::visual_self_check::VisualSelfCheckState::CheckPassed
            | ag::visual_self_check::VisualSelfCheckState::BridgeTimedOut
            | ag::visual_self_check::VisualSelfCheckState::BridgeFailed
    ) {
        ctx.state = ag::visual_self_check::VisualSelfCheckState::Idle;
    }
    if ctx.state == ag::visual_self_check::VisualSelfCheckState::RefiningProposal {
        let _ = ag::visual_self_check::transition(
            ctx,
            ag::visual_self_check::VisualSelfCheckEvent::ProposalRefined,
        );
    }
}

impl<'a, R: tauri::Runtime> TurnToolLoopRunner<'a, R> {
    pub(super) fn emit_tool_call_request(
        &self,
        c: &crate::ent::gateway::GwToolCall,
        params: &serde_json::Value,
        arg_parse_error_none: bool,
    ) -> Result<(), IpcError> {
        if c.name == "workspace_glob" && arg_parse_error_none {
            self.emitter.record_internal(
                "workspace_glob_query_observed",
                serde_json::json!({
                    "toolCallId": &c.id,
                    "query": workspace_glob_query_observation(
                        params,
                        &self.ctx.raw_prompt,
                        &self.ctx.history,
                        &self.st.messages,
                        self.ctx.active_doc_path.as_deref(),
                        &self.ctx.reference_envelopes,
                        &self.st.continuation_messages,
                    ),
                }),
            )?;
        }
        self.emitter.emit(
            &self.ctx.terminal_latch,
            AgTurnEventPayload::ToolRequest {
                tool_call_id: c.id.clone(),
                tool_name: c.name.clone(),
                params: safe_tool_params(params),
            },
        )?;
        // AG-1.0-TASKRUN-REWORK-IMP-RUNTIME-01：实时当前动作（信息流底部状态条，不伪造）。
        self.emitter.emit(
            &self.ctx.terminal_latch,
            AgTurnEventPayload::StepProgress {
                action: if matches!(
                    c.name.as_str(),
                    "propose_decision"
                        | "plan_workspace_operation"
                        | "propose_format_convert"
                        | "ask_user_question"
                ) {
                    "deciding".to_string()
                } else {
                    "tool".to_string()
                },
                label: c.name.clone(),
                detail: None,
            },
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn authorize_one_tool_call(
        &mut self,
        flags: &mut ToolCallFlags,
        c: &crate::ent::gateway::GwToolCall,
        params: &serde_json::Value,
        arg_parse_error: Option<&String>,
        control_error: Option<&IpcError>,
        final_only_after_rejection: bool,
        model_call_ordinal: usize,
        correction_counted_this_round: &mut bool,
        prefetched_read: Option<Result<String, IpcError>>,
        skip_context_refresh: bool,
    ) -> Result<Option<ToolCallAuthOutcome>, IpcError> {
        use ag::tool::ToolLoopEvent as TlEv;
        let acquisition_allowed = preflight_tool_acquisition_allowed(
            &self.st.capability_factors,
            &self.ctx.cancelled,
            &self.ctx.terminal_latch,
            &self.ctx.runtime_profile,
            &self.ctx.turn_id,
            &self.ctx.explicit_edit_target_set,
            model_call_ordinal,
            &self.st.tools,
            self.ctx.ws_root.as_deref(),
            flags.read_failure_final_pending,
            arg_parse_error.is_none(),
            c,
            params,
        );
        let context_refresh_error = if acquisition_allowed
            && !skip_context_refresh
            && ag::tool_registry::lookup(&c.name).is_some_and(|tool| tool.requires_fresh_host_context)
        {
            refresh_tool_context(
                self.emitter,
                self.ctx.on_context_request.as_ref(),
                &mut self.st.agent_context_facts,
                &mut self.st.read_ctx,
                &mut self.st.active_snapshot,
                self.ctx.active_doc_path.as_deref(),
                &c.id,
                &c.name,
                params,
                self.ctx.cancelled.clone(),
            )
            .await?
        } else {
            None
        };
        let context_failure_summary = context_refresh_error.as_ref().map(|error| {
            // 具体原因必须同时回给模型与事件：只给代号会让模型重复同一错误直到纠错上限。
            format!(
                "[{}] {}；本次工具未执行，请按上述原因修正后重试。",
                error.code, error.message
            )
        });
        // 每个 ToolCall 在真实 GatePassed 后重新取得一次性 CapabilityGrantV2。Prompt Manifest
        // 只决定模型当时可见的工具，不能拿来执行；TaskPlan/IntentResult/ToolResult 内容均不授权。
        let grant = match resolve_execution_grant_and_decision(
            self.emitter,
            ToolGrantFacts {
                latch: &self.ctx.terminal_latch,
                cancelled: &self.ctx.cancelled,
                runtime_profile: &self.ctx.runtime_profile,
                turn_id: &self.ctx.turn_id,
                has_task_run: self.st.task_run_id.is_some(),
                capability_factors: &self.st.capability_factors,
                model_call_ordinal,
                explicit_edit_target_set: &self.ctx.explicit_edit_target_set,
                tools: &self.st.tools,
                ws_root: self.ctx.ws_root.as_deref(),
                read_failure_final_pending: flags.read_failure_final_pending,
                arg_parse_error_none: arg_parse_error.is_none(),
                final_only_after_rejection,
                call: c,
                params,
                capability_use_tracker: &mut self.st.capability_use_tracker,
                correction_counted_this_round,
                parameter_correction_pending: &mut flags.parameter_correction_pending,
                final_only_correction_pending: &mut flags.final_only_correction_pending,
            },
        ) {
            Ok(grant) => grant,
            Err(ToolGrantFailure::Propagate(error)) => return Err(error),
        };
        let execution_grant = grant.execution_grant;
        let tool_decision = grant.tool_decision;
        let parameter_contract_rejection = grant.parameter_contract_rejection;
        let scope_candidates = compute_scope_candidates(
            tool_decision.as_ref(),
            &c.name,
            params,
            self.ctx.ws_root.as_deref(),
            &self.ctx.explicit_edit_target_set,
        );
        // 简单回合保持无 TaskRun。只有已获准的任务级工具真的到达执行边界时，
        // 才在创建 DecisionRequest / WorkspaceOperationPlan 之前取得并绑定 TaskRun。
        let task_run_prepare_error = prepare_task_run_for_tool(
            self.ctx.state,
            self.emitter,
            &self.ctx.session_id,
            &self.ctx.workspace_id_for_turn,
            &self.ctx.turn_id,
            &c.name,
            &self.st.intent_result.goal,
            &self.ctx.explicit_edit_target_set,
            scope_candidates.is_ok(),
            matches!(tool_decision.as_ref(), Some(ag::tool::ToolDecision::Allow)),
            &mut self.st.task_run_id,
        );
        let (execution_failure, execution_guard_error) = compute_execution_failure(
            control_error,
            parameter_contract_rejection,
            tool_decision.as_ref(),
            &c.name,
            params,
            flags.read_failure_final_pending,
            context_refresh_error.as_ref(),
            &scope_candidates,
            task_run_prepare_error.as_ref(),
        );
        let pre_exec_started = std::time::Instant::now();
        let read_execution = if arg_parse_error.is_none()
            && execution_guard_error.is_none()
            && matches!(tool_decision.as_ref(), Some(ag::tool::ToolDecision::Allow))
            && (self.ctx.ws_root.is_some()
                || matches!(c.name.as_str(), "load_skill" | "update_plan"))
            && ag::tool_registry::lookup(&c.name)
                .is_some_and(|tool| tool.permission == ag::tool_registry::ToolPermission::ReadOnly)
        {
            if !self.advance_or_settle(TlEv::ValidateOk) {
                return Ok(None);
            }
            // F6（C5 时序铁律）：在预执行只读/具身/动作工具前发出 tool.lifecycle start，
            // 确保 start 严格早于 ui_bridge.call_lifecycle / skill.loaded / plan.updated / action.policy_evaluated。
            crate::ag::turn_tool_dispatch::emit_tool_lifecycle_start(
                &self.ctx.turn_id,
                &self.ctx.session_id,
                &c.id,
                &c.name,
            );
            if let Some(prefetched) = prefetched_read {
                Some(prefetched)
            } else if c.name == "load_skill" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    match ag::skill_registry::exec_load_skill(
                        params,
                        &mut self.st.loaded_skill_ids,
                        &mut self.st.loaded_skill_tokens,
                    ) {
                        Ok(outcome) => {
                            if ag::dev_log::track_a_enabled() {
                                ag::dev_log::emit(
                                    "AG_PROMPT",
                                    "INFO",
                                    Some(&self.ctx.turn_id),
                                    Some(&self.ctx.session_id),
                                    Some(model_call_ordinal),
                                    "skill.loaded",
                                    &format!(
                                        "loaded={} total={} tok={} source={}",
                                        outcome.newly_loaded_ids.len(),
                                        outcome.total_loaded_count,
                                        outcome.total_loaded_tokens,
                                        outcome.asset_source
                                    ),
                                    None,
                                    Some(serde_json::json!({
                                        "newlyLoadedIds": outcome.newly_loaded_ids,
                                        "loadedSkillCount": outcome.total_loaded_count,
                                        "skillTokensTotal": outcome.total_loaded_tokens,
                                        "assetSource": outcome.asset_source,
                                    })),
                                );
                            }
                            Some(Ok(outcome.json_receipt))
                        }
                        Err(err) => Some(Err(err)),
                    }
                }
            } else if c.name == "update_plan" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    match ag::plan_tools::exec_update_plan(params, &mut self.st.working_plan) {
                        Ok((updated_plan, receipt)) => {
                            let _ = self.emitter.emit(
                                &self.ctx.terminal_latch,
                                AgTurnEventPayload::RouteUpdated {
                                    revision: updated_plan.revision,
                                    summary: updated_plan.goal.clone(),
                                    steps: updated_plan.to_route_updated_steps(),
                                    shared_facts: updated_plan.shared_facts.clone(),
                                },
                            );
                            if ag::dev_log::track_a_enabled() {
                                ag::dev_log::emit(
                                    "AG_TURN",
                                    "INFO",
                                    Some(&self.ctx.turn_id),
                                    Some(&self.ctx.session_id),
                                    Some(model_call_ordinal),
                                    "plan.updated",
                                    &format!(
                                        "rev={} steps={}/{} facts={}",
                                        updated_plan.revision,
                                        updated_plan.done_count(),
                                        updated_plan.steps.len(),
                                        updated_plan.shared_facts.len()
                                    ),
                                    None,
                                    Some(serde_json::json!({
                                        "planStepTotal": updated_plan.steps.len(),
                                        "planStepDone": updated_plan.done_count(),
                                        "sharedFactsCount": updated_plan.shared_facts.len(),
                                    })),
                                );
                            }
                            Some(Ok(receipt))
                        }
                        Err(err) => Some(Err(err)),
                    }
                }
            } else if c.name == "read_image" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                let admission = ag::vision_observer::resolve_vision_admission(
                    &self.ctx.provider,
                    &self.ctx.model,
                );
                let read_ctx = self.st.read_ctx.clone();
                let params_owned = params.clone();
                let provider_owned = self.ctx.provider.clone();
                let model_owned = self.ctx.model.clone();
                let ws_id_owned = self.ctx.workspace_id_for_turn.clone();
                let session_id_owned = self.ctx.session_id.clone();
                let timeout_ms = ag::tool_registry::timeout_ms_for(&c.name);
                let task = tokio::task::spawn_blocking(move || {
                    ag::vision_tools::exec_read_image_with_session(
                        &read_ctx,
                        Some(&ws_id_owned),
                        Some(&session_id_owned),
                        &params_owned,
                        &admission,
                        &provider_owned,
                        &model_owned,
                    )
                });
                let res = match tokio::time::timeout(
                    std::time::Duration::from_millis(timeout_ms),
                    task,
                )
                .await
                {
                    Ok(Ok(Ok((meta_json, att)))) => {
                        if let Some(attachment) = att {
                            self.st.pending_vision_attachments.push(attachment);
                        }
                        Ok(meta_json)
                    }
                    Ok(Ok(Err(err))) => Err(err),
                    Ok(Err(join_err)) => Err(IpcError::new(
                        "AG_TOOL_PANIC",
                        &format!("read_image 执行任务异常终止: {join_err}"),
                        true,
                        false,
                    )),
                    Err(_) => Err(IpcError::new(
                        "AG_TOOL_TIMEOUT",
                        &format!("read_image 执行超过 {}ms 超时", timeout_ms),
                        true,
                        false,
                    )),
                };
                Some(res)
                }
            } else if c.name == "docx_op_catalog" || c.name == "docx_inspect" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    let res = if c.name == "docx_op_catalog" {
                        exec_docx_op_catalog_with_dedup(
                            params,
                            &mut self.st.queried_docx_catalog_keys,
                            &mut self.st.docx_catalog_call_count,
                        )
                    } else {
                        ag::docx_ude_tools::exec_docx_inspect(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await
                    };
                    Some(res)
                }
            } else if c.name == "html_op_catalog" || c.name == "html_inspect" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    let res = if c.name == "html_op_catalog" {
                        ag::html_ude_tools::exec_html_op_catalog(params)
                    } else {
                        ag::html_ude_tools::exec_html_inspect(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await
                    };
                    Some(res)
                }
            } else if c.name == "ui_get_snapshot" || c.name == "ui_audit_layout" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    let res = if c.name == "ui_get_snapshot" {
                        ag::ui_tools::exec_ui_get_snapshot(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await
                    } else {
                        prepare_visual_self_check_cycle(&mut self.st.visual_self_check);
                        if matches!(
                            self.st.visual_self_check.state,
                            ag::visual_self_check::VisualSelfCheckState::Idle
                                | ag::visual_self_check::VisualSelfCheckState::CapturingVisual
                        ) {
                            let _ = ag::visual_self_check::transition(
                                &mut self.st.visual_self_check,
                                ag::visual_self_check::VisualSelfCheckEvent::UiToolDispatched,
                            );
                        }
                        let raw = ag::ui_tools::exec_ui_audit_layout(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await;
                        match raw {
                            Ok(json_str) => Ok(apply_layout_audit_self_check_verdict(
                                &mut self.st.visual_self_check,
                                json_str,
                            )),
                            Err(err) => {
                                let ev = if err.code == "UI_BRIDGE_TIMEOUT" {
                                    ag::visual_self_check::VisualSelfCheckEvent::UiBridgeTimeout
                                } else if err.code == "UI_BRIDGE_CANCELLED" {
                                    ag::visual_self_check::VisualSelfCheckEvent::TurnCancelled
                                } else {
                                    ag::visual_self_check::VisualSelfCheckEvent::UiBridgeError
                                };
                                let _ = ag::visual_self_check::transition(
                                    &mut self.st.visual_self_check,
                                    ev,
                                );
                                Err(err)
                            }
                        }
                    };
                    Some(res)
                }
            } else if c.name == "ui_capture_visual" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    let admission = ag::vision_observer::resolve_vision_admission(
                        &self.ctx.provider,
                        &self.ctx.model,
                    );
                    self.st
                        .visual_self_check
                        .set_vision_mode(admission.self_check_mode());
                    if !admission.attaches_pixels() {
                        // A1（BR-AG-STATE-006）：纯文本模型严禁进入 CapturingVisual，
                        // 直接走 exec_ui_capture_visual 诚实降级并引导调用 ui_audit_layout。
                        match ag::ui_tools::exec_ui_capture_visual(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            &admission,
                            &self.ctx.provider,
                            &self.ctx.model,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await
                        {
                            Ok((meta_json, _)) => Some(Ok(meta_json)),
                            Err(err) => Some(Err(err)),
                        }
                    } else if self.st.visual_self_check.visual_captures_used
                        >= self.st.visual_self_check.max_visual_captures
                    {
                        // 配额检查前置到 Idle → AwaitingUiBridge 转移之前，避免超配额污染状态机。
                        Some(Err(IpcError::new(
                            "SM_AG_05_CAPTURE_QUOTA_EXCEEDED",
                            "单回合局部视觉捕获配额（3 次）已用尽，请基于已有 L1/L2/L3 证据收尾",
                            false,
                            false,
                        )))
                    } else {
                        // A1（契约二 SM-AG-05 闭环）：将 ui_capture_visual 正式纳入状态机，
                        // 杜绝跳过 ui_audit_layout 导致 SM-AG-05 滞留 Idle 及写后无法触发脏态重置。
                        prepare_visual_self_check_cycle(&mut self.st.visual_self_check);
                        if self.st.visual_self_check.state
                            == ag::visual_self_check::VisualSelfCheckState::Idle
                        {
                            let _ = ag::visual_self_check::transition(
                                &mut self.st.visual_self_check,
                                ag::visual_self_check::VisualSelfCheckEvent::UiToolDispatched,
                            );
                        }
                        match ag::visual_self_check::transition(
                            &mut self.st.visual_self_check,
                            ag::visual_self_check::VisualSelfCheckEvent::VisualRequested,
                        ) {
                            Err(err) => Some(Err(err)),
                            Ok(_) => {
                                match ag::ui_tools::exec_ui_capture_visual(
                                    &self.ctx.app,
                                    &self.ctx.turn_id,
                                    &c.id,
                                    params,
                                    &admission,
                                    &self.ctx.provider,
                                    &self.ctx.model,
                                    Some(self.ctx.cancelled.as_ref()),
                                )
                                .await
                                {
                                    Ok((meta_json, att)) => {
                                        if let Some(attachment) = att {
                                            self.st.pending_vision_attachments.push(attachment);
                                        }
                                        Some(Ok(meta_json))
                                    }
                                    Err(err) => {
                                        let ev = if err.code == "UI_BRIDGE_TIMEOUT" {
                                            ag::visual_self_check::VisualSelfCheckEvent::UiBridgeTimeout
                                        } else if err.code == "UI_BRIDGE_CANCELLED" {
                                            ag::visual_self_check::VisualSelfCheckEvent::TurnCancelled
                                        } else {
                                            ag::visual_self_check::VisualSelfCheckEvent::UiBridgeError
                                        };
                                        let _ = ag::visual_self_check::transition(
                                            &mut self.st.visual_self_check,
                                            ev,
                                        );
                                        Some(Err(err))
                                    }
                                }
                            }
                        }
                    }
                }
            } else if c.name == "discover_actions" || c.name == "invoke_action" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    use tauri::Manager;
                    let hub = self.ctx.app.state::<crate::action_engine::ActionRegistryHub>();
                    if c.name == "discover_actions" {
                        Some(ag::action_meta_tools::exec_discover_actions(&hub, params))
                    } else {
                        let ws_root = self.st.read_ctx.root();
                        let canonicalize_rel = |raw: &str| -> String {
                            if let Ok(abs) = crate::workspace::resolve_in_workspace(ws_root, raw.trim()) {
                                if let Ok(rel) = abs.strip_prefix(ws_root) {
                                    return rel.to_string_lossy().replace('\\', "/");
                                }
                            }
                            raw.trim().trim_start_matches("./").replace('\\', "/")
                        };
                        let mut authorized_targets: std::collections::HashSet<String> = self
                            .ctx
                            .explicit_edit_target_set
                            .paths()
                            .into_iter()
                            .map(|p| canonicalize_rel(&p))
                            .collect();
                        if let Some(active) = self.ctx.active_doc_path.as_deref() {
                            authorized_targets.insert(canonicalize_rel(active));
                        }
                        let rt = ag::action_meta_tools::InvokeActionRuntime {
                            hub: &hub,
                            profile: &self.ctx.runtime_profile,
                            gate_passed: execution_grant.gate_passed,
                            cancelled_flag: self
                                .ctx
                                .cancelled
                                .load(std::sync::atomic::Ordering::SeqCst),
                            terminal: self.ctx.terminal_latch.is_set(),
                            read_ctx: &self.st.read_ctx,
                            workspace_id: &self.ctx.workspace_id_for_turn,
                            ws_root,
                            db: &self.ctx.state.db,
                            turn_id: &self.ctx.turn_id,
                            call_id: &c.id,
                            cancelled: Some(self.ctx.cancelled.as_ref()),
                            decision_receipt_ids: &execution_grant.decision_receipt_ids,
                            permission_level: self.st.capability_factors.permission_level,
                            authorized_targets: Some(&authorized_targets),
                        };
                        let invoke_res = ag::action_meta_tools::exec_invoke_action(
                            Some(&self.ctx.app),
                            &rt,
                            params,
                        )
                        .await;
                        if let Ok(ref res_json) = invoke_res {
                            if let Some(created_rel) = extract_created_editable_rel_path(
                                self.st.read_ctx.root(),
                                res_json,
                            ) {
                                self.ctx.explicit_edit_target_set.insert_authorized(
                                    created_rel,
                                    ag::target_set::SOURCE_CREATE_DOCUMENT_BUNDLE,
                                    Some(c.id.clone()),
                                );
                                let _ = crate::ag::turn_control::bind_agent_turn_edit_target_set(
                                    self.ctx.state,
                                    &self.ctx.session_id,
                                    &self.ctx.turn_id,
                                    &self.ctx.explicit_edit_target_set,
                                );
                                if let Some(task_run_id) = self.st.task_run_id.as_deref() {
                                    if let Ok(conn) = self.ctx.state.db.lock() {
                                        let _ = ag::target_set::persist_for_task_run(
                                            &conn,
                                            task_run_id,
                                            &self.ctx.explicit_edit_target_set,
                                        );
                                    }
                                }
                            }
                        }
                        Some(invoke_res)
                    }
                }
            } else if c.name == "ui_exec_command" || c.name == "ui_highlight_target" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    let res = if c.name == "ui_exec_command" {
                        ag::ui_tools::exec_ui_exec_command(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await
                    } else {
                        ag::ui_tools::exec_ui_highlight_target(
                            &self.ctx.app,
                            &self.ctx.turn_id,
                            &c.id,
                            params,
                            Some(self.ctx.cancelled.as_ref()),
                        )
                        .await
                    };
                    Some(res)
                }
            } else if matches!(
                c.name.as_str(),
                "read_doc_history"
                    | "kb_search"
                    | "list_templates"
                    | "load_template"
                    | "read_workbook_session_overview"
                    | "read_workbook_session_range"
            ) {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                let db = std::sync::Arc::clone(&self.ctx.state.db);
                let tool_name = c.name.clone();
                let ws_id = self.ctx.workspace_id_for_turn.clone();
                let root = self.st.read_ctx.root().to_path_buf();
                let read_ctx_owned = self.st.read_ctx.clone();
                let params_owned = params.clone();
                let timeout_ms = ag::tool_registry::timeout_ms_for(&c.name);
                let task = tokio::task::spawn_blocking(move || {
                    db.lock()
                        .map_err(|_| IpcError::new("WS_DB_LOCK", "数据库锁不可用", true, false))
                        .and_then(|conn| match tool_name.as_str() {
                            "read_doc_history" => ag::doc_review_tools::exec_read_doc_history(
                                &conn,
                                &ws_id,
                                &root,
                                &params_owned,
                            ),
                            "kb_search" => {
                                ag::local_assets_tools::exec_kb_search(&conn, &ws_id, &params_owned)
                            }
                            "list_templates" => {
                                ag::local_assets_tools::exec_list_templates(&conn, &ws_id)
                            }
                            "load_template" => ag::local_assets_tools::exec_load_template(
                                &conn,
                                &ws_id,
                                &params_owned,
                            ),
                            "read_workbook_session_overview" => {
                                ag::xlsx_edit_tools::exec_read_workbook_session_overview(
                                    &read_ctx_owned,
                                    &ws_id,
                                    &params_owned,
                                )
                            }
                            "read_workbook_session_range" => {
                                ag::xlsx_edit_tools::exec_read_workbook_session_range(
                                    &read_ctx_owned,
                                    &ws_id,
                                    &params_owned,
                                )
                            }
                            _ => unreachable!(),
                        })
                });
                let res = match tokio::time::timeout(
                    std::time::Duration::from_millis(timeout_ms),
                    task,
                )
                .await
                {
                    Ok(Ok(inner)) => inner,
                    Ok(Err(join_err)) => Err(IpcError::new(
                        "AG_TOOL_PANIC",
                        &format!("{} 执行任务异常终止: {join_err}", c.name),
                        true,
                        false,
                    )),
                    Err(_) => Err(IpcError::new(
                        "AG_TOOL_TIMEOUT",
                        &format!("{} 执行超过 {}ms 超时", c.name, timeout_ms),
                        true,
                        false,
                    )),
                };
                Some(res)
                }
            } else if c.name == "pptx_inspect" {
                if let Err(err) = ag::tool_platform::run_production_guards(
                    &self.ctx.turn_id,
                    &c.id,
                    &c.name,
                    params,
                ) {
                    Some(Err(err))
                } else {
                    let state_owned = self.ctx.state.clone();
                    let root = self.st.read_ctx.root().to_path_buf();
                    let params_owned = params.clone();
                    let timeout_ms = ag::tool_registry::timeout_ms_for(&c.name);
                    let task = tokio::task::spawn_blocking(move || {
                        ag::pptx_ude_tools::exec_pptx_inspect(&state_owned, &root, &params_owned)
                    });
                    let res = match tokio::time::timeout(
                        std::time::Duration::from_millis(timeout_ms),
                        task,
                    )
                    .await
                    {
                        Ok(Ok(inner)) => inner,
                        Ok(Err(join_err)) => Err(IpcError::new(
                            "AG_TOOL_PANIC",
                            &format!("pptx_inspect 执行任务异常终止: {join_err}"),
                            true,
                            false,
                        )),
                        Err(_) => Err(IpcError::new(
                            "AG_TOOL_TIMEOUT",
                            &format!("pptx_inspect 执行超过 {timeout_ms}ms 超时"),
                            true,
                            false,
                        )),
                    };
                    Some(res)
                }
            } else {
                Some(
                    ag::tool_exec::exec_read_only_with_deadline(
                        self.st.read_ctx.clone(),
                        self.ctx.turn_id.clone(),
                        c.id.clone(),
                        c.name.clone(),
                        params.clone(),
                        self.ctx.cancelled.clone(),
                    )
                    .await,
                )
            }
        } else {
            None
        };
        let pre_exec_duration_ms = read_execution
            .as_ref()
            .map(|_| pre_exec_started.elapsed().as_millis().min(u64::MAX as u128) as u64);
        let capability_identity = tool_call_receipt_identity(
            &self.ctx.workspace_id_for_turn,
            &self.ctx.session_id,
            &self.ctx.turn_id,
            &c.id,
            &c.name,
            &execution_grant.grant_id,
        );
        let validation_allows_execution = arg_parse_error.is_none()
            && execution_guard_error.is_none()
            && matches!(tool_decision.as_ref(), Some(ag::tool::ToolDecision::Allow));
        if validation_allows_execution && read_execution.is_none() {
            if !self.advance_or_settle(TlEv::ValidateOk) {
                return Ok(None);
            }
        } else if !validation_allows_execution && !self.advance_or_settle(TlEv::ValidateFail) {
            return Ok(None);
        }
        Ok(Some(ToolCallAuthOutcome {
            capability_identity,
            tool_decision,
            execution_failure,
            execution_guard_error,
            read_execution,
            pre_exec_duration_ms,
            validation_allows_execution,
            scope_candidates,
            context_failure_summary,
        }))
    }

    async fn execute_and_record_tool_call(
        &mut self,
        c: &crate::ent::gateway::GwToolCall,
        params: &serde_json::Value,
        arg_parse_error: Option<&String>,
        control_error: Option<&IpcError>,
        auth: ToolCallAuthOutcome,
        _verified_selection_blocks: BTreeSet<String>,
    ) -> Result<Option<ToolCallExecOutcome>, IpcError> {
        use ag::tool::ToolLoopEvent as TlEv;
        let execution = execute_tool_call(
            &self.ctx.app,
            ToolExecutionFacts {
                state: self.ctx.state,
                cancelled: &self.ctx.cancelled,
                workspace_id: &self.ctx.workspace_id_for_turn,
                session_id: &self.ctx.session_id,
                turn_id: &self.ctx.turn_id,
                task_run_id: self.st.task_run_id.as_deref(),
                pre_exec_duration_ms: auth.pre_exec_duration_ms,
                call: c,
                params,
                arg_parse_error,
                execution_guard_error: auth.execution_guard_error.as_ref(),
                tool_decision: auth.tool_decision.as_ref(),
                scope_candidates: &auth.scope_candidates,
                capability_identity: &auth.capability_identity,
                read_ctx: &self.st.read_ctx,
                active_doc_path: self.ctx.active_doc_path.as_deref(),
                explicit_edit_target_set: &self.ctx.explicit_edit_target_set,
                ws_root: self.ctx.ws_root.as_deref(),
                read_execution: auth.read_execution,
                proposed_diff: self.st.proposed_diff,
                edit_blocked_reported: self.st.edit_blocked_reported,
                permission_level: self.st.capability_factors.permission_level,
                explicit_delete_authorized: self.st.capability_factors.explicit_delete_authorized,
                execution_failure: auth.execution_failure,
            },
        )
        .await;
        let result = execution.result;
        let success = execution.success;
        let diff_events_after_tool = execution.diff_events;
        let decision_event_after_tool = execution.decision;
        let end_after_diff_proposal = execution.end_after_diff;
        self.st.proposed_diff = execution.proposed_diff;
        self.st.edit_blocked_reported = execution.edit_blocked_reported;
        let execution_failure = execution.execution_failure;
        if !success && c.name == "propose_edit" {
            self.st.write_tool_blocked = Some(build_write_tool_blocked_fact(
                &result,
                execution_failure.as_ref(),
            ));
        }
        // 只把“目标属于本轮 ExplicitEditTargetSet 的真实块读取”记为已验证锚点；
        // 检查失败、正文分页、未授权目标都不进入后续回合的锚点事实。
        if success && c.name == "read_doc" && params.get("blocks").is_some() {
            let anchors = verified_anchors_from_read(&result);
            if !anchors.is_empty() {
                for a in &anchors {
                    self.st
                        .pinned_anchors
                        .retain(|x| !(x.rel_path == a.rel_path && x.block_id == a.block_id));
                    self.st.pinned_anchors.push(ag::compaction::PinnedAnchorRef {
                        rel_path: a.rel_path.clone(),
                        block_id: a.block_id.clone(),
                        fingerprint: a.fingerprint.clone(),
                        session_version: a.base_version,
                        label: a.label.clone(),
                    });
                }
                if self.st.pinned_anchors.len() > 12 {
                    let drop_n = self.st.pinned_anchors.len() - 12;
                    self.st.pinned_anchors.drain(0..drop_n);
                }
            }
            if let (Some(task_run_id), Some(path)) = (
                self.st.task_run_id.as_deref(),
                params.get("path").and_then(serde_json::Value::as_str),
            ) {
                if self
                    .ctx
                    .explicit_edit_target_set
                    .paths()
                    .iter()
                    .any(|target| target == path)
                {
                    if !anchors.is_empty() {
                        if let Ok(conn) = self.ctx.state.db.lock() {
                            let _ = ag::task::record_verified_anchors(
                                &conn,
                                task_run_id,
                                &self.ctx.workspace_id_for_turn,
                                &self.ctx.session_id,
                                &anchors,
                            );
                        }
                    }
                }
            }
        }
        // 方案 A：Autonomous 自主模式直接完成 plan_workspace_operation(create_document) 时，
        // 同步将新建文件路径纳入当回合 ExplicitEditTargetSet，确保下轮即可直接调用 docx_edit。
        if success && c.name == "plan_workspace_operation" {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&result) {
                if parsed.get("status").and_then(serde_json::Value::as_str)
                    == Some("executed_autonomous")
                {
                    if let Some(ops) = params.get("operations").and_then(serde_json::Value::as_array)
                    {
                        let mut authorized = Vec::new();
                        for op in ops {
                            if op.get("kind").and_then(serde_json::Value::as_str)
                                == Some("create_document")
                                && op.get("resourceKind").and_then(serde_json::Value::as_str)
                                    == Some("file")
                            {
                                if let Some(raw_rel) =
                                    op.get("targetPath").and_then(serde_json::Value::as_str)
                                {
                                    if let Ok(target) = ag::target_set::normalize_existing_target(
                                        self.st.read_ctx.root(),
                                        raw_rel,
                                    ) {
                                        self.ctx.explicit_edit_target_set.insert_authorized(
                                            target.clone(),
                                            ag::target_set::SOURCE_CREATE_DOCUMENT_BUNDLE,
                                            Some(c.id.clone()),
                                        );
                                        authorized.push(target);
                                    }
                                }
                            }
                        }
                        if !authorized.is_empty() {
                            if let Some(task_run_id) = self.st.task_run_id.as_deref() {
                                if let Ok(conn) = self.ctx.state.db.lock() {
                                    let _ = ag::target_set::append_task_run_targets_with_trace(
                                        &conn,
                                        task_run_id,
                                        &authorized,
                                        ag::target_set::SOURCE_CREATE_DOCUMENT_BUNDLE,
                                        parsed.get("plan_id").and_then(serde_json::Value::as_str),
                                        Some(&self.ctx.turn_id),
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
        // M2-WP2.4 / M5-A1：将全格式读/写工具（propose_edit/docx_inspect/docx_edit/html_edit/propose_workbook_ops）
        // 的锚点与已完成编辑事实钉入压缩免疫列表，杜绝 DOCX 链路 pinned_anchors=0 与摘要遗忘已写入数据。
        if success
            && matches!(
                c.name.as_str(),
                "propose_edit"
                    | "docx_inspect"
                    | "docx_edit"
                    | "html_edit"
                    | "propose_workbook_ops"
                    | "xlsx_edit"
                    | "pptx_edit"
            )
        {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&result) {
                let rel_path = parsed
                    .get("rel_path")
                    .or_else(|| parsed.get("relPath"))
                    .or_else(|| params.get("relPath"))
                    .or_else(|| params.get("path"))
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("");
                let push_anchor =
                    |anchors: &mut Vec<ag::compaction::PinnedAnchorRef>,
                     path: &str,
                     block_id: &str,
                     fp: &str,
                     ver: u64,
                     label: &str| {
                        if path.is_empty() || block_id.is_empty() {
                            return;
                        }
                        anchors.retain(|x| !(x.rel_path == path && x.block_id == block_id));
                        anchors.push(ag::compaction::PinnedAnchorRef {
                            rel_path: path.to_string(),
                            block_id: block_id.to_string(),
                            fingerprint: fp.to_string(),
                            session_version: ver,
                            label: label.to_string(),
                        });
                        if anchors.len() > 12 {
                            let drop_n = anchors.len() - 12;
                            anchors.drain(0..drop_n);
                        }
                    };
                match c.name.as_str() {
                    "docx_inspect" => {
                        let rev = parsed
                            .get("docRevision")
                            .or_else(|| parsed.pointer("/meta/docRevision"))
                            .and_then(serde_json::Value::as_u64)
                            .unwrap_or(0);
                        let hash = parsed
                            .get("contentHash")
                            .or_else(|| parsed.pointer("/meta/contentHash"))
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("ude_inspect");
                        if let Some(items) = parsed
                            .get("outline")
                            .or_else(|| parsed.get("blocks"))
                            .and_then(serde_json::Value::as_array)
                        {
                            for item in items.iter().take(4) {
                                let bid = item
                                    .get("blockId")
                                    .or_else(|| item.get("id"))
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("");
                                let lbl = item
                                    .get("text")
                                    .or_else(|| item.get("preview"))
                                    .or_else(|| item.get("type"))
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("docx_block");
                                push_anchor(&mut self.st.pinned_anchors, rel_path, bid, hash, rev, lbl);
                            }
                        } else if !rel_path.is_empty() {
                            push_anchor(
                                &mut self.st.pinned_anchors,
                                rel_path,
                                "doc_root",
                                hash,
                                rev,
                                "docx_inspect",
                            );
                        }
                    }
                    "docx_edit" => {
                        let is_dry_run = params
                            .get("dryRun")
                            .and_then(serde_json::Value::as_bool)
                            .unwrap_or(false);
                        let rev = parsed
                            .pointer("/staged/nextRevision")
                            .and_then(serde_json::Value::as_u64)
                            .unwrap_or(0);
                        let hash = parsed
                            .pointer("/staged/postEditContentHash")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("ude_staged");
                        let mut edit_labels = Vec::new();
                        if let Some(highlights) = parsed
                            .pointer("/staged/highlights")
                            .and_then(serde_json::Value::as_array)
                        {
                            for h in highlights.iter().take(4) {
                                let bid = h
                                    .get("blockId")
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("");
                                let op = h
                                    .get("op")
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("edit");
                                let after: String = h
                                    .get("afterText")
                                    .and_then(serde_json::Value::as_str)
                                    .unwrap_or("")
                                    .chars()
                                    .take(24)
                                    .collect();
                                let lbl = if after.is_empty() {
                                    op.to_string()
                                } else {
                                    format!("{op}:{after}")
                                };
                                push_anchor(&mut self.st.pinned_anchors, rel_path, bid, hash, rev, &lbl);
                                edit_labels.push(lbl);
                            }
                        } else if let Some(ids) = parsed
                            .pointer("/staged/affectedBlockIds")
                            .and_then(serde_json::Value::as_array)
                        {
                            for bid in ids.iter().take(4).filter_map(serde_json::Value::as_str) {
                                push_anchor(
                                    &mut self.st.pinned_anchors,
                                    rel_path,
                                    bid,
                                    hash,
                                    rev,
                                    "docx_edit",
                                );
                            }
                        }
                        if !is_dry_run && !rel_path.is_empty() {
                            let op_count = params
                                .get("operations")
                                .and_then(serde_json::Value::as_array)
                                .map(|a| a.len())
                                .unwrap_or(0);
                            let summary = if edit_labels.is_empty() {
                                format!("{rel_path}: docx_edit({op_count} ops, rev={rev})")
                            } else {
                                format!(
                                    "{rel_path}: docx_edit({op_count} ops, rev={rev}) [{}]",
                                    edit_labels.join("; ")
                                )
                            };
                            self.st.completed_edits.push(summary);
                            if self.st.completed_edits.len() > 12 {
                                self.st.completed_edits.remove(0);
                            }
                        }
                    }
                    "propose_edit" => {
                        let anchor_id = parsed
                            .get("next_anchor_block_id")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or("");
                        let ver = self
                            .st
                            .active_snapshot
                            .as_ref()
                            .filter(|s| s.rel_path == rel_path)
                            .and_then(|s| s.session_version)
                            .unwrap_or(0);
                        push_anchor(
                            &mut self.st.pinned_anchors,
                            rel_path,
                            anchor_id,
                            "post_proposal",
                            ver,
                            "next_anchor_block_id",
                        );
                        if !rel_path.is_empty() {
                            let op = params
                                .get("operation")
                                .and_then(serde_json::Value::as_str)
                                .unwrap_or("edit");
                            self.st
                                .completed_edits
                                .push(format!("{rel_path}: propose_edit({op})"));
                            if self.st.completed_edits.len() > 12 {
                                self.st.completed_edits.remove(0);
                            }
                        }
                    }
                    "html_edit" | "propose_workbook_ops" => {
                        if !rel_path.is_empty() {
                            self.st
                                .completed_edits
                                .push(format!("{rel_path}: {} staged", c.name));
                            if self.st.completed_edits.len() > 12 {
                                self.st.completed_edits.remove(0);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        if let Some(reminder) =
            record_repeat_tool_call(&mut self.st.repeat_tool_counts, &c.name, params)
        {
            self.st.pending_repeat_reminder = Some(reminder);
        }
        let repeated_read_failure = if auth.validation_allows_execution && !success {
            let is_read_only = ag::tool_registry::lookup(&c.name)
                .is_some_and(|tool| tool.permission == ag::tool_registry::ToolPermission::ReadOnly);
            execution_failure.as_ref().is_some_and(|error| {
                (is_read_only || error.code == "AG_EDITOR_SNAPSHOT_REQUIRED")
                    && repeated_read_failure(
                        &mut self.st.failed_read_signatures,
                        &c.name,
                        params,
                        &error.code,
                    )
            })
        } else {
            false
        };
        if let Some(error) = &execution_failure {
            self.emitter.record_internal("tool_failure_observed", serde_json::json!({
                "toolName": &c.name, "toolCallId": &c.id, "code": &error.code,
                "rejectionStage": if auth.validation_allows_execution { "tool_execution" } else { "tool_validation" },
                "hasExpectedHash": params.get("expected_hash").is_some(),
                "hasCursor": params.get("cursor").is_some(),
                "nonInitialPage": params.get("cursor").is_some() || params.get("offset").and_then(|v|v.as_u64()).is_some_and(|offset|offset>0),
                "requestFingerprint": ag::context::sha256_text(&params.to_string()),
                "requestedReadOffset": params.get("offset").and_then(|value|value.as_u64()),
                "requestedLimitChars": params.get("limit_chars").and_then(|value|value.as_u64()),
                "requestedDirectoryLimit": params.get("limit").and_then(|value|value.as_u64()),
                "requestedBlockCount": params.get("blocks").and_then(|value|value.as_array()).map(|blocks|blocks.len()),
                "resultLimitChars": ag::prompt_runtime::TOOL_RESULT_MAX_SERIALIZED_CHARS,
                "repeatedFailure": repeated_read_failure,
            }))?;
        }
        if success
            && is_current_doc_read_tool(&c.name, params, self.ctx.active_doc_path.as_deref())
        {
            self.st.current_doc_read_confirmed = true;
        }
        if self.ctx.cancelled.load(Ordering::Acquire) {
            if !self.advance_or_settle(TlEv::Cancel) {
                return Ok(None);
            }
            self.finish_cancelled();
            return Ok(None);
        }
        if auth.validation_allows_execution {
            let ev = if success {
                TlEv::ExecOk
            } else {
                TlEv::ExecFail
            };
            if !self.advance_or_settle(ev) {
                return Ok(None);
            }
        }
        if let Some(error) = execution_failure.as_ref().filter(|error| {
            matches!(
                error.code.as_str(),
                "AG_CAPABILITY_TIMEOUT"
                    | "AG_CAPABILITY_WORKER_FAILED"
                    | "AG_EFFECT_FACT_UNAVAILABLE"
                    | "AG_EFFECT_PENDING"
            )
        }) {
            self.finish_failed_round(error);
            return Ok(None);
        }
        if success && c.name == "read_doc" {
            if let Ok(read) = serde_json::from_str::<serde_json::Value>(&result) {
                self.emitter.record_internal("read_result_observed", serde_json::json!({
                    "toolCallId": c.id, "toolName": c.name,
                    "requestFingerprint": ag::context::sha256_text(&params.to_string()),
                    "readView": read.get("view").and_then(|value|value.as_str()).unwrap_or("structure"),
                    "requestedBlockCount": params.get("blocks").and_then(|value|value.as_array()).map(|blocks|blocks.len()),
                    "returnedBlockCount": read.get("blocks").and_then(|value|value.as_array()).map(|blocks|blocks.len()),
                    "readOffset": read.get("offset"), "readEndOffset": read.get("end_offset"),
                    "readTotalChars": read.get("total_chars"), "readHasMore": read.get("has_more"),
                    "readComplete": read.get("complete"), "readVersion": read.get("version_hash"),
                    "resultChars": serde_json::to_string(&result).expect("String serialization").chars().count(),
                    "resultLimitChars": ag::prompt_runtime::TOOL_RESULT_MAX_SERIALIZED_CHARS,
                }))?;
            }
        }
        if !record_tool_result(
            self.emitter,
            &self.ctx.terminal_latch,
            ToolResultFacts {
                workspace_id: &self.ctx.workspace_id_for_turn,
                turn_id: &self.ctx.turn_id,
                tool_call_id: &c.id,
                tool_name: &c.name,
                params,
                read_ctx: &self.st.read_ctx,
                result: &result,
                success,
                validation_allows_execution: auth.validation_allows_execution,
                execution_failure: execution_failure.as_ref(),
                context_failure_summary: auth.context_failure_summary,
                identity: &auth.capability_identity,
                diff_events: &diff_events_after_tool,
                decision: decision_event_after_tool.as_ref(),
                repeated_read_failure,
                control_error: control_error.is_some(),
                task_run_id: self.st.task_run_id.as_deref(),
            },
            &mut self.st.messages,
            &mut self.st.continuation_messages,
        )? {
            return Ok(None);
        }
        Ok(Some(ToolCallExecOutcome {
            success,
            end_after_diff_proposal,
            decision: decision_event_after_tool,
            repeated_read_failure,
        }))
    }

    #[allow(clippy::too_many_arguments)]
    fn finalize_tool_call(
        &mut self,
        c: &crate::ent::gateway::GwToolCall,
        params: &serde_json::Value,
        flags: &mut ToolCallFlags,
        exec: ToolCallExecOutcome,
        call_index: usize,
        calls_len: usize,
        remaining_calls: &[crate::ent::gateway::GwToolCall],
        remaining_params: &[serde_json::Value],
        control_error: Option<&IpcError>,
    ) -> Result<ToolCallFlow, IpcError> {
        use ag::tool::ToolLoopEvent as TlEv;
        let mut stop_after_current_tool = false;
        if let Some(decision) = exec.decision {
            // 挂起决策前为同一批次未执行的尾部 tool_call 补齐 skipped 回执，防止恢复回合因孤儿 tool_call_id 报 HTTP 400。
            self.append_skipped_tool_receipts(
                remaining_calls,
                control_error,
                "DECISION_HANDOFF_EARLY_STOP",
                "前序工具调用已挂起等待用户决策并暂停本批执行，本调用已延后跳过，未产生任何副作用。",
            );
            self.park_decision_handoff(decision, flags.final_only_correction_pending)?;
            return Ok(ToolCallFlow::Ended);
        }
        // Stop tool retries, not the user's entire conversation. The next response
        // may only explain existing evidence or ask for clarification. It still
        // passes the original Gate, prompt budget and cancellation.
        flags.read_failure_final_pending |= exec.repeated_read_failure;
        flags.round_tool_count += 1;
        if exec.success {
            flags.round_tool_success_count += 1;
        }
        let has_more_calls = call_index + 1 < calls_len;
        let should_stop_after_proposal = exec.end_after_diff_proposal
            && exec.success
            && should_early_stop_after_proposal(&c.name, params, remaining_calls, remaining_params);
        if should_stop_after_proposal {
            if !self.advance_or_settle(TlEv::ProposalRecorded) {
                return Ok(ToolCallFlow::Ended);
            }
            stop_after_current_tool = true;
        } else if has_more_calls {
            // 同一响应还有独立 ToolCall：经转移引擎保持当前激活，
            // 不直接改写状态，也不回归 SM-AG-01。
            if !self.advance_or_settle(TlEv::NextToolCall) {
                return Ok(ToolCallFlow::Ended);
            }
        } else if self.st.current_round_index + 1 >= MAX_TOOL_LOOP_ROUNDS {
            let _ = self.emitter.record_internal(
                "tool_loop_limit_reached",
                serde_json::json!({
                    "roundIndex": self.st.current_round_index + 1,
                    "maxRounds": MAX_TOOL_LOOP_ROUNDS,
                }),
            );
            if !self.advance_or_settle(TlEv::LoopLimit) {
                return Ok(ToolCallFlow::Ended);
            }
            let limit_msg = format!(
                "本轮工具调用已达最大轮次上限（{MAX_TOOL_LOOP_ROUNDS}），已安全中止；请拆分为更小任务或明确下一步目标"
            );
            self.settle_error(&IpcError::new(
                "AG_TOOL_LOOP_LIMIT",
                &limit_msg,
                false,
                false,
            ));
            return Ok(ToolCallFlow::Ended);
        } else if !self.advance_or_settle(TlEv::Recorded) {
            return Ok(ToolCallFlow::Ended);
        }
        Ok(ToolCallFlow::Continue {
            stop: stop_after_current_tool,
        })
    }

    /**
     * @GOV
     * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-078, BR-AG-STATE-001-RB-AG-AG-TOOL-078
     * type:     RB
     * chain:    AG-TOOL, AG-TURN
     * rules:    BR-AG-STATE-002, BR-AG-STATE-001
     * boundary: in=SingleToolCallAndOwnedToolCallState | out=ToolCallStepContinueOrEndedTerminal | delegate=preflight_tool_acquisition_allowed,refresh_tool_context,resolve_execution_grant_and_decision,compute_scope_candidates,prepare_task_run_for_tool,compute_execution_failure,execute_tool_call,record_tool_result,park_decision_handoff | consumer=BR-AG-STATE-002,BR-AG-STATE-001 | does_not=skipFreshGrantOrExecuteOutsideToolLoopState
     */
    #[allow(clippy::too_many_arguments)]
    async fn run_one_tool_call(
        &mut self,
        c: &crate::ent::gateway::GwToolCall,
        params: &serde_json::Value,
        call_index: usize,
        calls_len: usize,
        remaining_calls: &[crate::ent::gateway::GwToolCall],
        remaining_params: &[serde_json::Value],
        control_error: Option<&IpcError>,
        final_only_after_rejection: bool,
        model_call_ordinal: usize,
        flags: &mut ToolCallFlags,
        correction_counted_this_round: &mut bool,
        prefetched_read: Option<Result<String, IpcError>>,
        skip_context_refresh: bool,
    ) -> Result<ToolCallFlow, IpcError> {
        use ag::tool::ToolLoopEvent as TlEv;
        if self.ctx.cancelled.load(Ordering::Acquire) {
            if !self.advance_or_settle(TlEv::Cancel) {
                return Ok(ToolCallFlow::Ended);
            }
            self.finish_cancelled();
            return Ok(ToolCallFlow::Ended);
        }
        if !self.advance_or_settle(TlEv::ToolRequest) {
            return Ok(ToolCallFlow::Ended);
        }
        let arg_parse_error = control_error.map(|error| {
            serde_json::json!({
                "code": &error.code,
                "message": format!("{}；本批没有执行任何工具。{}", error.message,
                    if self.ctx.transport_protocol == ag::model_output::BATCH_TOOL_PROTOCOL {
                        "请按当前schema修正并仅提交一次binder_tool_batch，参数为唯一control和calls[{toolName,params}]，业务params不得含_binderTurn；不要重复已有操作。"
                    } else {
                        "请按本原回合已冻结的工具schema修正响应控制，不得更换协议或重复已有操作。"
                    }),
                "retriable": true,
            })
            .to_string()
        });
        self.emit_tool_call_request(c, params, arg_parse_error.is_none())?;
        let Some(auth) = self
            .authorize_one_tool_call(
                flags,
                c,
                params,
                arg_parse_error.as_ref(),
                control_error,
                final_only_after_rejection,
                model_call_ordinal,
                correction_counted_this_round,
                prefetched_read,
                skip_context_refresh,
            )
            .await?
        else {
            return Ok(ToolCallFlow::Ended);
        };
        if auth.validation_allows_execution
            && matches!(
                c.name.as_str(),
                "propose_edit"
                    | "docx_edit"
                    | "html_edit"
                    | "propose_workbook_ops"
                    | "xlsx_edit"
                    | "pptx_edit"
            )
            && matches!(
                auth.tool_decision.as_ref(),
                Some(ag::tool::ToolDecision::Allow)
            )
        {
            ensure_task_run_for_content_proposal(
                self.ctx.state,
                self.emitter,
                &self.ctx.session_id,
                &self.ctx.workspace_id_for_turn,
                &self.ctx.turn_id,
                &self.ctx.explicit_edit_target_set,
                &mut self.st.task_run_id,
            )?;
        }
        let verified_selection_blocks = ag::prompt_runtime::verified_selection_block_ids(
            &self.st.agent_context_facts,
            self.ctx.active_doc_path.as_deref(),
            &[],
        );
        let Some(exec) = self
            .execute_and_record_tool_call(
                c,
                params,
                arg_parse_error.as_ref(),
                control_error,
                auth,
                verified_selection_blocks,
            )
            .await?
        else {
            return Ok(ToolCallFlow::Ended);
        };
        if exec.success
            && matches!(
                c.name.as_str(),
                "propose_edit"
                    | "docx_edit"
                    | "html_edit"
                    | "propose_workbook_ops"
                    | "xlsx_edit"
                    | "pptx_edit"
            )
        {
            // 契约二脏态重置铁律：自检通过后若文档再被修改，必须失效旧 CheckPassed 并提示复检。
            if ag::visual_self_check::invalidate_on_document_mutation(
                &mut self.st.visual_self_check,
            ) {
                let patch_invalidated = |msg: &mut serde_json::Value| {
                    if msg.get("role").and_then(|v| v.as_str()) != Some("tool")
                        || msg.get("tool_call_id").and_then(|v| v.as_str()) != Some(c.id.as_str())
                    {
                        return;
                    }
                    let Some(content_str) = msg.get("content").and_then(|v| v.as_str()) else {
                        return;
                    };
                    let Ok(mut wrapper) = serde_json::from_str::<serde_json::Value>(content_str)
                    else {
                        return;
                    };
                    let note = "文档已发生新修改，此前版式自检结论已失效；若需宣称新版式验收通过，必须重新执行 ui_audit_layout / ui_capture_visual 复检。";
                    let mut touched = false;
                    if let Some(obj) = wrapper.as_object_mut() {
                        if let Some(res_obj) = obj.get_mut("result").and_then(|v| v.as_object_mut())
                        {
                            res_obj.insert(
                                "visual_self_check_invalidated".to_string(),
                                serde_json::json!(true),
                            );
                            res_obj.insert(
                                "visual_self_check_note".to_string(),
                                serde_json::json!(note),
                            );
                            touched = true;
                        } else {
                            obj.insert(
                                "visual_self_check_invalidated".to_string(),
                                serde_json::json!(true),
                            );
                            obj.insert(
                                "visual_self_check_note".to_string(),
                                serde_json::json!(note),
                            );
                            touched = true;
                        }
                    }
                    if touched {
                        if let Ok(serialized) = serde_json::to_string(&wrapper) {
                            msg["content"] = serde_json::Value::String(serialized);
                        }
                    }
                };
                if let Some(last_msg) = self.st.messages.last_mut() {
                    patch_invalidated(last_msg);
                }
                if let Some(last_cont) = self.st.continuation_messages.last_mut() {
                    patch_invalidated(last_cont);
                }
            }
            // M5-A6：若本回合已建立工作计划且仍有未完成步骤，在写工具回执轻量附带进度提醒，
            // 引导模型在下一工具批次并发调用 `update_plan` 推进状态（零额外轮次成本）。
            if let Some(plan) = self.st.working_plan.as_ref() {
                let done = plan.done_count();
                let total = plan.steps.len();
                if done < total {
                    let progress_hint = format!(
                        "{done}/{total} done（阶段完成后可在下一工具批次并发调用 update_plan 推进状态）"
                    );
                    let patch_plan_hint = |msg: &mut serde_json::Value| {
                        if msg.get("role").and_then(|v| v.as_str()) != Some("tool")
                            || msg.get("tool_call_id").and_then(|v| v.as_str()) != Some(c.id.as_str())
                        {
                            return;
                        }
                        let Some(content_str) = msg.get("content").and_then(|v| v.as_str()) else {
                            return;
                        };
                        let Ok(mut wrapper) = serde_json::from_str::<serde_json::Value>(content_str) else {
                            return;
                        };
                        if let Some(obj) = wrapper.as_object_mut() {
                            if let Some(res_obj) = obj.get_mut("result").and_then(|v| v.as_object_mut()) {
                                res_obj.insert("activePlanProgress".to_string(), serde_json::json!(progress_hint));
                            } else {
                                obj.insert("activePlanProgress".to_string(), serde_json::json!(progress_hint));
                            }
                            if let Ok(serialized) = serde_json::to_string(&wrapper) {
                                msg["content"] = serde_json::Value::String(serialized);
                            }
                        }
                    };
                    if let Some(last_msg) = self.st.messages.last_mut() {
                        patch_plan_hint(last_msg);
                    }
                    if let Some(last_cont) = self.st.continuation_messages.last_mut() {
                        patch_plan_hint(last_cont);
                    }
                }
            }
        }
        if exec.success
            && matches!(c.name.as_str(), "propose_edit" | "docx_edit" | "html_edit")
            && self.ctx.on_context_request.is_some()
        {
            let _ = refresh_tool_context(
                self.emitter,
                self.ctx.on_context_request.as_ref(),
                &mut self.st.agent_context_facts,
                &mut self.st.read_ctx,
                &mut self.st.active_snapshot,
                self.ctx.active_doc_path.as_deref(),
                &c.id,
                "post_propose_edit",
                params,
                self.ctx.cancelled.clone(),
            )
            .await?;
            // B3（AG-WAVE9-CHECKPASSED-CROSSFILE-FIX-01）：仅当编辑目标路径与当前 active_snapshot 路径
            // 规范化匹配时才回填最新 sessionVersion / contentHash（并移除 propose_workbook_ops），
            // 杜绝将活动 DOCX 文档的 contentHash 串台写入 XLSX 或其他文档提案回执。
            if let Some(snap) = self.st.active_snapshot.as_ref() {
                if should_backfill_next_base_from_active_snapshot(&c.name, params, &snap.rel_path) {
                    if let (Some(version), Some(hash)) =
                        (snap.session_version, snap.content_hash.as_deref())
                    {
                        if let Some(last_msg) = self.st.messages.last_mut() {
                            patch_tool_result_next_base(last_msg, &c.id, version, hash);
                        }
                        if let Some(last_cont) = self.st.continuation_messages.last_mut() {
                            patch_tool_result_next_base(last_cont, &c.id, version, hash);
                        }
                    }
                }
            }
        }
        self.finalize_tool_call(
            c,
            params,
            flags,
            exec,
            call_index,
            calls_len,
            remaining_calls,
            remaining_params,
            control_error,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) async fn run_tool_call_loop(
        &mut self,
        calls: &[crate::ent::gateway::GwToolCall],
        parsed_params: &[serde_json::Value],
        control_error: Option<&IpcError>,
        final_only_after_rejection: bool,
        model_call_ordinal: usize,
        mut correction_counted_this_round: bool,
        flags: &mut ToolCallFlags,
    ) -> Result<LoopFlow, IpcError> {
        // Phase 1 Wave 1B: 写屏障分段并行（对齐 ag::core::scheduler）。
        // 连续 >= 2 个 ReadOnly 工具并发预取（上限 MAX_PARALLEL_READ_TOOLS），
        // 写/控制工具作为独占屏障串行执行；授权、SM-AG-02、EvidenceLedger 与 ToolResult 仍严格按模型原序提交。
        let concurrency_flags: Vec<bool> = calls
            .iter()
            .map(|c| ag::tool_registry::is_concurrency_safe(&c.name))
            .collect();
        let segments = plan_tool_batch_segments(&concurrency_flags);

        for segment in segments {
            match segment {
                ToolBatchSegment::ReadRange { start, end } => {
                    let mut prefetched_reads: std::collections::HashMap<
                        String,
                        Result<String, IpcError>,
                    > = std::collections::HashMap::new();
                    let mut segment_context_refreshed = false;
                    let can_parallel_segment = end.saturating_sub(start) >= 2
                        && control_error.is_none()
                        && self.ctx.ws_root.is_some()
                        && !flags.read_failure_final_pending
                        && !self.ctx.cancelled.load(Ordering::Acquire);
                    if can_parallel_segment {
                        let slice = &calls[start..end];
                        let needs_refresh = slice.iter().any(|c| {
                            ag::tool_registry::lookup(&c.name)
                                .is_some_and(|tool| tool.requires_fresh_host_context)
                        });
                        if needs_refresh && self.ctx.on_context_request.is_some() {
                            let refresh_pairs: Vec<(&str, &serde_json::Value)> = slice
                                .iter()
                                .enumerate()
                                .filter(|(_, c)| {
                                    ag::tool_registry::lookup(&c.name)
                                        .is_some_and(|tool| tool.requires_fresh_host_context)
                                })
                                .map(|(rel_idx, c)| (c.name.as_str(), &parsed_params[start + rel_idx]))
                                .collect();
                            if let Some(first_need) = slice.iter().find(|c| {
                                ag::tool_registry::lookup(&c.name)
                                    .is_some_and(|tool| tool.requires_fresh_host_context)
                            }) {
                                let refresh_err = refresh_segment_tool_context(
                                    self.emitter,
                                    self.ctx.on_context_request.as_ref(),
                                    &mut self.st.agent_context_facts,
                                    &mut self.st.read_ctx,
                                    &mut self.st.active_snapshot,
                                    self.ctx.active_doc_path.as_deref(),
                                    &first_need.id,
                                    &refresh_pairs,
                                    self.ctx.cancelled.clone(),
                                )
                                .await?;
                                segment_context_refreshed = refresh_err.is_none();
                            }
                        }
                        if !needs_refresh
                            || self.ctx.on_context_request.is_none()
                            || segment_context_refreshed
                        {
                            use futures_util::stream::{self, StreamExt};
                            let started = std::time::Instant::now();
                            let jobs: Vec<(String, String, serde_json::Value)> = (start..end)
                                .filter(|&idx| {
                                    ag::tool_registry::is_parallel_read_prefetch_safe(
                                        &calls[idx].name,
                                    ) && preflight_tool_acquisition_allowed(
                                            &self.st.capability_factors,
                                            &self.ctx.cancelled,
                                            &self.ctx.terminal_latch,
                                            &self.ctx.runtime_profile,
                                            &self.ctx.turn_id,
                                            &self.ctx.explicit_edit_target_set,
                                            model_call_ordinal,
                                            &self.st.tools,
                                            self.ctx.ws_root.as_deref(),
                                            flags.read_failure_final_pending,
                                            true,
                                            &calls[idx],
                                            &parsed_params[idx],
                                        )
                                })
                                .map(|idx| {
                                    (
                                        calls[idx].id.clone(),
                                        calls[idx].name.clone(),
                                        parsed_params[idx].clone(),
                                    )
                                })
                                .collect();
                            let job_count = jobs.len();
                            if job_count > 1 {
                                use crate::ag::core::ports::{CoreToolCall, ToolHostPort};
                                let host_adapter = std::sync::Arc::new(
                                    super::core_adapter::BinderToolHostAdapter {
                                        read_ctx: self.st.read_ctx.clone(),
                                        turn_id: self.ctx.turn_id.clone(),
                                        tools: self.st.tools.clone(),
                                    },
                                );
                                let cancelled = self.ctx.cancelled.clone();
                                let results: Vec<(String, Result<String, IpcError>)> =
                                    stream::iter(jobs)
                                        .map(|(id, name, params)| {
                                            let host = std::sync::Arc::clone(&host_adapter);
                                            let cancel = cancelled.clone();
                                            async move {
                                                let call = CoreToolCall {
                                                    id: id.clone(),
                                                    name,
                                                    arguments: params.to_string(),
                                                };
                                                let outcome =
                                                    host.execute_tool(&call, &params, cancel).await;
                                                let res = if outcome.success {
                                                    Ok(outcome.content)
                                                } else if let Ok(v) = serde_json::from_str::<
                                                    serde_json::Value,
                                                >(&outcome.content)
                                                {
                                                    Err(IpcError::new(
                                                        v["code"].as_str().unwrap_or("AG_TOOL_FAILED"),
                                                        v["message"]
                                                            .as_str()
                                                            .unwrap_or(&outcome.content),
                                                        v["retriable"].as_bool().unwrap_or(false),
                                                        v["reauthRequired"].as_bool().unwrap_or(false),
                                                    ))
                                                } else {
                                                    Err(IpcError::new(
                                                        "AG_TOOL_FAILED",
                                                        &outcome.content,
                                                        false,
                                                        false,
                                                    ))
                                                };
                                                (id, res)
                                            }
                                        })
                                        .buffer_unordered(MAX_PARALLEL_READ_TOOLS)
                                        .collect()
                                        .await;
                                for (id, out) in results {
                                    prefetched_reads.insert(id, out);
                                }
                                let _ = self.emitter.record_internal(
                                    "parallel_read_batch_executed",
                                    serde_json::json!({
                                        "batchSize": job_count,
                                        "concurrencyLimit": MAX_PARALLEL_READ_TOOLS,
                                        "elapsedMs": started.elapsed().as_millis() as u64,
                                    }),
                                );
                            }
                        }
                    }
                    for call_index in start..end {
                        let c = &calls[call_index];
                        let prefetched = prefetched_reads.remove(&c.id);
                        match self
                            .run_one_tool_call(
                                c,
                                &parsed_params[call_index],
                                call_index,
                                calls.len(),
                                &calls[call_index + 1..],
                                &parsed_params[call_index + 1..],
                                control_error,
                                final_only_after_rejection,
                                model_call_ordinal,
                                flags,
                                &mut correction_counted_this_round,
                                prefetched,
                                segment_context_refreshed,
                            )
                            .await?
                        {
                            ToolCallFlow::Ended => return Ok(LoopFlow::Ended),
                            ToolCallFlow::Continue { stop } => {
                                if stop {
                                    self.append_skipped_tool_receipts(
                                        &calls[call_index + 1..],
                                        control_error,
                                        "PROPOSAL_RECORDED_EARLY_STOP",
                                        "前序修改已生成建议卡并刷新文档基线，为避免旧基线冲突本批后续调用已延后。Diff 裁决不阻断任务推进，请在下一轮直接基于最新文档状态继续执行未完成步骤，切勿停下来等待用户先确认或接受预览。",
                                    );
                                    return Ok(LoopFlow::Continue);
                                }
                            }
                        }
                    }
                }
                ToolBatchSegment::Exclusive(call_index) => {
                    let c = &calls[call_index];
                    match self
                        .run_one_tool_call(
                            c,
                            &parsed_params[call_index],
                            call_index,
                            calls.len(),
                            &calls[call_index + 1..],
                            &parsed_params[call_index + 1..],
                            control_error,
                            final_only_after_rejection,
                            model_call_ordinal,
                            flags,
                            &mut correction_counted_this_round,
                            None,
                            false,
                        )
                        .await?
                    {
                        ToolCallFlow::Ended => return Ok(LoopFlow::Ended),
                        ToolCallFlow::Continue { stop } => {
                            if stop {
                                self.append_skipped_tool_receipts(
                                    &calls[call_index + 1..],
                                    control_error,
                                    "PROPOSAL_RECORDED_EARLY_STOP",
                                    "前序修改已生成建议卡并刷新文档基线，为避免旧基线冲突本批后续调用已延后。Diff 裁决不阻断任务推进，请在下一轮直接基于最新文档状态继续执行未完成步骤，切勿停下来等待用户先确认或接受预览。",
                                );
                                return Ok(LoopFlow::Continue);
                            }
                        }
                    }
                }
            }
        }
        Ok(LoopFlow::Continue)
    }

    /// 当 propose_edit 成功或触发决策挂起而提前结束本批工具循环时，为同一 assistant.tool_calls 中未执行的尾部调用
    /// 补齐 role="tool" 跳过回执，维持 1:1 tool_call_id 配对，避免下一轮被四大 Provider 拒判 HTTP 400。
    fn append_skipped_tool_receipts(
        &mut self,
        remaining_calls: &[crate::ent::gateway::GwToolCall],
        control_error: Option<&IpcError>,
        reason: &str,
        message: &str,
    ) {
        if remaining_calls.is_empty() {
            return;
        }
        let skipped_payload = serde_json::json!({
            "skipped": true,
            "reason": reason,
            "message": message,
        })
        .to_string();
        for skipped in remaining_calls {
            let msg = serde_json::json!({
                "role": "tool",
                "tool_call_id": skipped.id,
                "content": skipped_payload,
            });
            self.st.messages.push(msg.clone());
            if control_error.is_none() {
                self.st.continuation_messages.push(msg);
            }
            if ag::dev_log::track_a_enabled() {
                ag::dev_log::emit(
                    "AG_TOOL",
                    "INFO",
                    Some(&self.ctx.turn_id),
                    Some(&self.ctx.session_id),
                    None,
                    "tool_call_skipped",
                    &format!(
                        "skipped tool={} call_id={} reason={reason}",
                        skipped.name, skipped.id
                    ),
                    None,
                    Some(serde_json::json!({
                        "toolCallId": skipped.id,
                        "toolName": skipped.name,
                        "reason": reason,
                    })),
                );
            }
        }
    }
}

/// 规范化工具参数或快照中的工作区相对路径，供跨文件写批放行与 `next_base` 路径一致性校验使用。
fn normalize_tool_target_rel_path(raw: &str) -> Option<String> {
    let mut s = raw.trim().replace('\\', "/");
    while let Some(rest) = s.strip_prefix("./") {
        s = rest.to_string();
    }
    let s = s.trim_start_matches('/').trim();
    if s.is_empty() {
        return None;
    }
    let mut normalized = String::with_capacity(s.len());
    let mut prev_slash = false;
    for ch in s.chars() {
        if ch == '/' {
            if !prev_slash {
                normalized.push('/');
            }
            prev_slash = true;
        } else {
            prev_slash = false;
            normalized.push(ch);
        }
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let normalized = normalized.to_ascii_lowercase();
    Some(normalized)
}

fn extract_tool_target_rel_path(tool_name: &str, params: &serde_json::Value) -> Option<String> {
    let direct_keys = ["relPath", "rel_path", "path", "targetPath", "sourcePath"];
    for key in direct_keys {
        if let Some(raw) = params.get(key).and_then(serde_json::Value::as_str) {
            if let Some(norm) = normalize_tool_target_rel_path(raw) {
                return Some(norm);
            }
        }
    }
    if tool_name == "invoke_action" {
        if let Some(inner) = params.get("params") {
            for key in direct_keys {
                if let Some(raw) = inner.get(key).and_then(serde_json::Value::as_str) {
                    if let Some(norm) = normalize_tool_target_rel_path(raw) {
                        return Some(norm);
                    }
                }
            }
        }
    }
    None
}

fn is_write_tool_for_early_stop(tool_name: &str) -> bool {
    ag::tool_registry::lookup(tool_name)
        .map(|tool| tool.permission != ag::tool_registry::ToolPermission::ReadOnly)
        .unwrap_or(true)
}

/// B2（AG-WAVE9-CHECKPASSED-CROSSFILE-FIX-01）：
/// 仅当 `remaining_calls` 为空，或其中存在指向同一规范化目标文件（或无法识别目标路径）的写工具时，
/// 才触发 `PROPOSAL_RECORDED_EARLY_STOP`；对跨文件写调用（如 `propose_workbook_ops(.xlsx)` 后接 `docx_edit(.docx)`）
/// 允许串行继续执行。
fn should_early_stop_after_proposal(
    current_tool_name: &str,
    current_params: &serde_json::Value,
    remaining_calls: &[crate::ent::gateway::GwToolCall],
    remaining_params: &[serde_json::Value],
) -> bool {
    if remaining_calls.is_empty() {
        return true;
    }
    let current_target = extract_tool_target_rel_path(current_tool_name, current_params);
    for (idx, call) in remaining_calls.iter().enumerate() {
        if !is_write_tool_for_early_stop(&call.name) {
            continue;
        }
        let next_target = remaining_params
            .get(idx)
            .and_then(|p| extract_tool_target_rel_path(&call.name, p));
        match (&current_target, &next_target) {
            (Some(cur), Some(next)) if cur != next => {}
            _ => return true,
        }
    }
    false
}

/// B3（AG-WAVE9-CHECKPASSED-CROSSFILE-FIX-01）：
/// 仅允许 `propose_edit` / `docx_edit` / `html_edit` 在目标路径与 `active_snapshot.rel_path`
/// 规范化匹配时回填 `next_base`（`propose_workbook_ops` 永不参与），防止活动文档哈希串台。
fn should_backfill_next_base_from_active_snapshot(
    tool_name: &str,
    params: &serde_json::Value,
    active_snapshot_rel_path: &str,
) -> bool {
    if !matches!(tool_name, "propose_edit" | "docx_edit" | "html_edit") {
        return false;
    }
    let Some(edited_target) = extract_tool_target_rel_path(tool_name, params) else {
        return false;
    };
    let Some(active_target) = normalize_tool_target_rel_path(active_snapshot_rel_path) else {
        return false;
    };
    edited_target == active_target
}

/// Wave 4 A1 · 单回合 `docx_op_catalog` 去重与 3 次预算提示统一执行入口。
pub(super) fn exec_docx_op_catalog_with_dedup(
    params: &serde_json::Value,
    queried_keys: &mut BTreeSet<String>,
    call_count: &mut usize,
) -> Result<String, IpcError> {
    let query_key = ag::docx_ude_tools::canonical_docx_catalog_query_key(params);
    if !queried_keys.insert(query_key) {
        return Ok(serde_json::json!({
            "deduplicated": true,
            "note": "本回合已查询过相同的 docx_op_catalog 域/关键词，请直接参考前文回执中的算子规格执行 docx_edit，不要重复盲查消耗上下文。"
        })
        .to_string());
    }
    *call_count += 1;
    let count = *call_count;
    match ag::docx_ude_tools::exec_docx_op_catalog(params) {
        Ok(raw) if count >= 3 => {
            if let Ok(mut parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(obj) = parsed.as_object_mut() {
                    let hint = if count >= 5 {
                        format!(
                            "本回合已累计查询 {count} 次 docx_op_catalog（已超单回合建议上限），请立即停止查目录并基于已获取规格直接执行 docx_edit（勿反复 dryRun）。"
                        )
                    } else {
                        format!(
                            "本回合已累计查询 {count} 次 docx_op_catalog，请基于已获取规格直接执行 docx_edit，避免继续查询目录。"
                        )
                    };
                    obj.insert("catalogBudgetHint".to_string(), serde_json::json!(hint));
                }
                Ok(parsed.to_string())
            } else {
                Ok(raw)
            }
        }
        other => other,
    }
}

/// Wave 4 A1 · L2 压缩生效后清空本回合 `docx_op_catalog` 已查询去重集合并复位查询计数，
/// 避免早期算子规格被折叠出上下文后再次查询被 `deduplicated: true` 死锁。
pub(super) fn reset_docx_catalog_dedup_cache(
    queried_keys: &mut BTreeSet<String>,
    call_count: &mut usize,
) -> usize {
    let cleared = queried_keys.len();
    queried_keys.clear();
    *call_count = 0;
    cleared
}

/// Wave 4 A3 · `ui_audit_layout` 回执严重级统计（契约二：`SM-AG-05` 仅对 `error` 强制返工）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct LayoutAuditSeverityCounts {
    pub(super) error_count: usize,
    pub(super) warning_count: usize,
}

pub(super) fn count_layout_audit_severities(parsed: &serde_json::Value) -> LayoutAuditSeverityCounts {
    if let Some(issues) = parsed.get("issues").and_then(|v| v.as_array()) {
        let mut error_count = 0usize;
        let mut warning_count = 0usize;
        for issue in issues {
            match issue
                .get("severity")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_lowercase())
                .as_deref()
            {
                Some("error") => error_count += 1,
                Some("warning") => warning_count += 1,
                _ => {}
            }
        }
        return LayoutAuditSeverityCounts {
            error_count,
            warning_count,
        };
    }
    let fallback_errors = parsed
        .get("errorCount")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as usize;
    LayoutAuditSeverityCounts {
        error_count: fallback_errors,
        warning_count: 0,
    }
}

fn collect_residual_error_kinds(parsed: &serde_json::Value) -> Vec<String> {
    let mut kinds = Vec::new();
    if let Some(issues) = parsed.get("issues").and_then(serde_json::Value::as_array) {
        for item in issues {
            let sev = item
                .get("severity")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("error");
            if !sev.eq_ignore_ascii_case("error") {
                continue;
            }
            if let Some(kind) = item
                .get("kind")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                if !kinds.iter().any(|existing: &String| existing == kind) {
                    kinds.push(kind.to_string());
                }
            }
        }
    }
    kinds
}

/// Wave 4 A3（BR-AG-STATE-006）：解析 `ui_audit_layout` 回执的 `issues[]` 驱动 `SM-AG-05` 裁决：
/// - 存在 `severity == "error"` 时触发 `LayoutIssuesFound` → `RefiningProposal`（达上限则 `CheckBudgetExhausted`）；
/// - 0 error 且仅有非阻断 `warning`（或 0 issue）时走 `LayoutClean` → `CheckPassed`，并保留原 `issues[]` 与摘要供模型参考。
pub(super) fn apply_layout_audit_self_check_verdict(
    ctx: &mut ag::visual_self_check::VisualSelfCheckContext,
    json_str: String,
) -> String {
    let _ = ag::visual_self_check::transition(
        ctx,
        ag::visual_self_check::VisualSelfCheckEvent::UiBridgeLayoutAuditResponded,
    );
    let parsed_opt = serde_json::from_str::<serde_json::Value>(&json_str).ok();
    let counts = parsed_opt
        .as_ref()
        .map(count_layout_audit_severities)
        .unwrap_or(LayoutAuditSeverityCounts {
            error_count: 0,
            warning_count: 0,
        });
    if counts.error_count > 0 {
        let next_state = ag::visual_self_check::transition(
            ctx,
            ag::visual_self_check::VisualSelfCheckEvent::LayoutIssuesFound,
        );
        if matches!(
            next_state,
            Ok(ag::visual_self_check::VisualSelfCheckState::CheckBudgetExhausted)
        ) {
            if let Some(mut parsed) = parsed_opt {
                let residual_kinds = collect_residual_error_kinds(&parsed);
                let residual_summary = if residual_kinds.is_empty() {
                    format!("当前仍残留 {} 条 error 级版式报错", counts.error_count)
                } else {
                    format!(
                        "当前仍残留 {} 条 error 级版式报错（涉及类型：{}）",
                        counts.error_count,
                        residual_kinds.join("、")
                    )
                };
                parsed["self_check_budget_exhausted"] = serde_json::json!(true);
                parsed["self_check_error_count"] = serde_json::json!(counts.error_count);
                parsed["self_check_residual_error_kinds"] = serde_json::json!(residual_kinds);
                parsed["self_check_note"] = serde_json::json!(format!(
                    "已达到单回合排版自检修正轮次硬上限（2 轮），请停止继续微调并将当前结果交由用户裁决。{residual_summary}。终态汇报必须如实逐项列出所有残留 error（含 horizontal_overflow 与 vertical_clip 等对应页码、元素与像素偏差），禁止用 docx_inspect 静态分或无告警结果替代、掩盖或否定未解决的 ui_audit_layout 报错。"
                ));
                return parsed.to_string();
            }
        }
        return json_str;
    }

    let _ = ag::visual_self_check::transition(
        ctx,
        ag::visual_self_check::VisualSelfCheckEvent::LayoutClean,
    );
    if let Some(mut parsed) = parsed_opt {
        if let Some(obj) = parsed.as_object_mut() {
            if counts.warning_count > 0 {
                obj.insert(
                    "self_check_status".to_string(),
                    serde_json::json!("passed_with_warnings"),
                );
                obj.insert(
                    "self_check_error_count".to_string(),
                    serde_json::json!(0),
                );
                obj.insert(
                    "self_check_warning_count".to_string(),
                    serde_json::json!(counts.warning_count),
                );
                obj.insert(
                    "self_check_note".to_string(),
                    serde_json::json!(format!(
                        "版式体检无阻断级 error（含 {} 条非阻断 warning，已保留供参考），SM-AG-05 已放行 CheckPassed，无需为纯 warning 强行返工。",
                        counts.warning_count
                    )),
                );
            } else {
                obj.insert(
                    "self_check_status".to_string(),
                    serde_json::json!("passed"),
                );
                obj.insert(
                    "self_check_error_count".to_string(),
                    serde_json::json!(0),
                );
                obj.insert(
                    "self_check_warning_count".to_string(),
                    serde_json::json!(0),
                );
                obj.insert(
                    "self_check_note".to_string(),
                    serde_json::json!(
                        "版式体检已全绿放行（0 error / 0 warning，SM-AG-05 CheckPassed）；若本回合交付物已齐备，请直接收尾输出终稿，勿再重复调用 docx_inspect 空转。"
                    ),
                );
            }
        }
        return parsed.to_string();
    }
    json_str
}

/// 当 `invoke_action` 在当前回合成功新建可编辑工作簿/演示文稿/草稿时，提取规范化后的工作区相对路径，
/// 以便将该产物纳入当回合 `ExplicitEditTargetSet`，避免自建文件后立刻编辑却触发 `AG_EDIT_TARGET_UNAUTHORIZED`。
fn extract_created_editable_rel_path(
    ws_root: &std::path::Path,
    action_result_json: &str,
) -> Option<String> {
    let val: serde_json::Value = serde_json::from_str(action_result_json).ok()?;
    if val.get("ok").and_then(serde_json::Value::as_bool) != Some(true) {
        return None;
    }
    if val.get("outcomeKind").and_then(serde_json::Value::as_str) != Some("executed") {
        return None;
    }
    let action_id = val.get("actionId").and_then(serde_json::Value::as_str)?;
    if !matches!(action_id, "doc.create_xlsx" | "doc.create_pptx" | "doc.create_draft") {
        return None;
    }
    let payload = val.get("payload")?;
    let raw_rel = payload
        .get("relPath")
        .or_else(|| payload.get("draftPath"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let abs = crate::workspace::resolve_in_workspace(ws_root, raw_rel).ok()?;
    let rel = abs.strip_prefix(ws_root).ok()?;
    Some(rel.to_string_lossy().replace('\\', "/"))
}

#[cfg(test)]
mod created_target_auth_tests {
    use super::extract_created_editable_rel_path;

    #[test]
    fn extracts_rel_path_for_executed_doc_create_xlsx() {
        let dir = std::env::temp_dir().join(format!(
            "binder-create-xlsx-auth-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let json = serde_json::json!({
            "actionId": "doc.create_xlsx",
            "ok": true,
            "outcomeKind": "executed",
            "payload": { "relPath": "mario_pixel_art.xlsx" }
        })
        .to_string();
        assert_eq!(
            extract_created_editable_rel_path(&dir, &json).as_deref(),
            Some("mario_pixel_art.xlsx")
        );
        let denied = serde_json::json!({
            "actionId": "doc.create_xlsx",
            "ok": false,
            "outcomeKind": "denied",
            "payload": { "relPath": "mario_pixel_art.xlsx" }
        })
        .to_string();
        assert_eq!(extract_created_editable_rel_path(&dir, &denied), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-002
    #[test]
    fn docx_op_catalog_dedup_resets_after_l2_compaction() {
        let mut queried = super::BTreeSet::new();
        let mut count = 0usize;

        let table_params = serde_json::json!({ "domains": ["table"] });
        let first_raw =
            super::exec_docx_op_catalog_with_dedup(&table_params, &mut queried, &mut count)
                .expect("first catalog query succeeds");
        let first: serde_json::Value = serde_json::from_str(&first_raw).unwrap();
        assert!(first.get("deduplicated").is_none());
        assert_eq!(count, 1);

        // 压缩前同域重复查询必须被去重收敛
        let dup_raw =
            super::exec_docx_op_catalog_with_dedup(&table_params, &mut queried, &mut count)
                .expect("duplicate query returns deduplicated receipt");
        let dup: serde_json::Value = serde_json::from_str(&dup_raw).unwrap();
        assert_eq!(dup["deduplicated"], serde_json::json!(true));
        assert_eq!(count, 1);

        // 再查两个不同域，第 3 次命中单回合 3 次预算提示
        let _ = super::exec_docx_op_catalog_with_dedup(
            &serde_json::json!({ "domains": ["object"] }),
            &mut queried,
            &mut count,
        )
        .unwrap();
        let third_raw = super::exec_docx_op_catalog_with_dedup(
            &serde_json::json!({ "domains": ["headerFooter"] }),
            &mut queried,
            &mut count,
        )
        .unwrap();
        let third: serde_json::Value = serde_json::from_str(&third_raw).unwrap();
        let hint_3 = third["catalogBudgetHint"]
            .as_str()
            .expect("3rd call should carry budget hint");
        assert!(hint_3.contains("3 次"), "第 3 次应如实提示 3 次: {hint_3}");
        assert_eq!(count, 3);
        assert_eq!(queried.len(), 3);

        // 第 4 / 5 次查询必须打印真实累计次数，且 >= 5 次给出更紧凑的收敛提示
        let fourth_raw = super::exec_docx_op_catalog_with_dedup(
            &serde_json::json!({ "domains": ["span"] }),
            &mut queried,
            &mut count,
        )
        .unwrap();
        let fourth: serde_json::Value = serde_json::from_str(&fourth_raw).unwrap();
        let hint_4 = fourth["catalogBudgetHint"].as_str().unwrap();
        assert!(hint_4.contains("4 次"), "第 4 次应如实提示 4 次: {hint_4}");
        assert!(!hint_4.contains("3 次"));

        let fifth_raw = super::exec_docx_op_catalog_with_dedup(
            &serde_json::json!({ "domains": ["section"] }),
            &mut queried,
            &mut count,
        )
        .unwrap();
        let fifth: serde_json::Value = serde_json::from_str(&fifth_raw).unwrap();
        let hint_5 = fifth["catalogBudgetHint"].as_str().unwrap();
        assert!(hint_5.contains("5 次"), "第 5 次应如实提示 5 次: {hint_5}");
        assert!(hint_5.contains("立即停止"), "第 5 次应给出更紧凑收敛提示: {hint_5}");
        assert_eq!(count, 5);
        assert_eq!(queried.len(), 5);

        // 模拟 L2 压缩生效后重置去重缓存与查询计数
        let cleared = super::reset_docx_catalog_dedup_cache(&mut queried, &mut count);
        assert_eq!(cleared, 5);
        assert!(queried.is_empty());
        assert_eq!(count, 0);

        // 压缩后再次查询早期已被压掉的 table 域，必须返回真实目录规格而非 deduplicated: true 死锁
        let after_raw =
            super::exec_docx_op_catalog_with_dedup(&table_params, &mut queried, &mut count)
                .expect("re-query after L2 compaction succeeds");
        let after: serde_json::Value = serde_json::from_str(&after_raw).unwrap();
        assert!(
            after.get("deduplicated").is_none(),
            "L2 压缩重置后不得返回 deduplicated: true"
        );
        assert!(
            after.get("catalogBudgetHint").is_none(),
            "重置计数后首次查询不应触发 3 次预算提示"
        );
        assert_eq!(count, 1);
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn sm_ag_05_passes_warning_only_audit_and_only_refines_on_error() {
        use super::ag::visual_self_check::{
            transition, VisualSelfCheckContext, VisualSelfCheckEvent, VisualSelfCheckState,
        };

        // 场景 1：0 error + 2 条非阻断 warning → 走 LayoutClean → CheckPassed，且保留原 warning 供模型参考
        let mut warn_ctx = VisualSelfCheckContext::new(false);
        warn_ctx.needs_recheck_after_edit = true;
        transition(&mut warn_ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        let warn_payload = serde_json::json!({
            "targetPath": "reports/q3.docx",
            "pageCount": 4,
            "totalIssues": 2,
            "issuesTruncated": false,
            "issues": [
                { "kind": "cramped_line_height", "pageIndex": 1, "elementId": "b_1", "severity": "warning", "metrics": { "ratio": 1.18 } },
                { "kind": "font_fallback", "pageIndex": 2, "elementId": "b_2", "severity": "warning", "metrics": { "font": "SimSun" } }
            ]
        })
        .to_string();
        let warn_out_raw = super::apply_layout_audit_self_check_verdict(&mut warn_ctx, warn_payload);
        assert_eq!(warn_ctx.state, VisualSelfCheckState::CheckPassed);
        assert_eq!(warn_ctx.self_check_round, 0, "纯 warning 不得消耗返工轮次");
        assert!(!warn_ctx.needs_recheck_after_edit);
        let warn_out: serde_json::Value = serde_json::from_str(&warn_out_raw).unwrap();
        assert_eq!(warn_out["self_check_status"], "passed_with_warnings");
        assert_eq!(warn_out["self_check_error_count"], 0);
        assert_eq!(warn_out["self_check_warning_count"], 2);
        assert_eq!(warn_out["issues"].as_array().map(|a| a.len()), Some(2));

        // 场景 2：含 1 条 error（混合 warning）→ 必须触发 LayoutIssuesFound → RefiningProposal
        let mut err_ctx = VisualSelfCheckContext::new(false);
        transition(&mut err_ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        let err_payload = serde_json::json!({
            "targetPath": "reports/q3.docx",
            "pageCount": 4,
            "totalIssues": 2,
            "issuesTruncated": false,
            "issues": [
                { "kind": "font_fallback", "pageIndex": 1, "elementId": "b_1", "severity": "warning", "metrics": {} },
                { "kind": "horizontal_overflow", "pageIndex": 2, "elementId": "b_tbl_1", "severity": "error", "metrics": { "overflowPx": 48 } }
            ]
        })
        .to_string();
        let _ = super::apply_layout_audit_self_check_verdict(&mut err_ctx, err_payload.clone());
        assert_eq!(err_ctx.state, VisualSelfCheckState::RefiningProposal);
        assert_eq!(err_ctx.self_check_round, 1);

        // 场景 3：连续 error 达到 2 轮上限后进入 CheckBudgetExhausted 并附带硬上限提示
        transition(&mut err_ctx, VisualSelfCheckEvent::ProposalRefined).unwrap();
        transition(&mut err_ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        let _ = super::apply_layout_audit_self_check_verdict(&mut err_ctx, err_payload.clone());
        assert_eq!(err_ctx.state, VisualSelfCheckState::RefiningProposal);
        assert_eq!(err_ctx.self_check_round, 2);

        transition(&mut err_ctx, VisualSelfCheckEvent::ProposalRefined).unwrap();
        transition(&mut err_ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        let multi_err_payload = serde_json::json!({
            "targetPath": "reports/q3.docx",
            "pageCount": 4,
            "totalIssues": 3,
            "issuesTruncated": false,
            "issues": [
                { "kind": "font_fallback", "pageIndex": 1, "elementId": "b_1", "severity": "warning", "metrics": {} },
                { "kind": "horizontal_overflow", "pageIndex": 2, "elementId": "b_tbl_1", "severity": "error", "metrics": { "overflowPx": 48 } },
                { "kind": "vertical_clip", "pageIndex": 3, "elementId": "b_chart_1", "severity": "error", "metrics": { "clippedPx": 22 } }
            ]
        })
        .to_string();
        let exhausted_raw =
            super::apply_layout_audit_self_check_verdict(&mut err_ctx, multi_err_payload);
        assert_eq!(err_ctx.state, VisualSelfCheckState::CheckBudgetExhausted);
        let exhausted: serde_json::Value = serde_json::from_str(&exhausted_raw).unwrap();
        assert_eq!(exhausted["self_check_budget_exhausted"], true);
        assert_eq!(exhausted["self_check_error_count"], 2);
        assert_eq!(
            exhausted["self_check_residual_error_kinds"],
            serde_json::json!(["horizontal_overflow", "vertical_clip"])
        );
        let note = exhausted["self_check_note"].as_str().unwrap();
        assert!(note.contains("如实逐项列出所有残留 error"));
        assert!(note.contains("horizontal_overflow"));
        assert!(note.contains("vertical_clip"));
        assert!(note.contains("禁止用 docx_inspect 静态分"));
        assert!(note.contains("ui_audit_layout"));

        // 场景 4：0 error / 0 warning → CheckPassed 且注入明确全绿收敛提示，防止重复 docx_inspect 空转
        let mut clean_ctx = VisualSelfCheckContext::new(false);
        transition(&mut clean_ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        let clean_raw = super::apply_layout_audit_self_check_verdict(
            &mut clean_ctx,
            serde_json::json!({ "totalIssues": 0, "issues": [] }).to_string(),
        );
        assert_eq!(clean_ctx.state, VisualSelfCheckState::CheckPassed);
        let clean_val: serde_json::Value = serde_json::from_str(&clean_raw).unwrap();
        assert_eq!(clean_val["self_check_status"], "passed");
        assert_eq!(clean_val["self_check_error_count"], 0);
        assert_eq!(clean_val["self_check_warning_count"], 0);
        let clean_note = clean_val["self_check_note"].as_str().unwrap();
        assert!(clean_note.contains("全绿放行"));
        assert!(clean_note.contains("直接收尾"));
        assert!(clean_note.contains("docx_inspect"));
    }

    // covers: BR-AG-STATE-002
    #[test]
    fn cross_file_writes_continue_serially_while_same_file_or_unknown_target_early_stops() {
        let mk_call = |id: &str, name: &str| crate::ent::gateway::GwToolCall {
            id: id.to_string(),
            name: name.to_string(),
            arguments: "{}".to_string(),
        };

        // 1. 跨文件写批：propose_workbook_ops(.xlsx) 后接 docx_edit(.docx) → 允许继续执行
        assert!(
            !super::should_early_stop_after_proposal(
                "propose_workbook_ops",
                &serde_json::json!({ "relPath": "models/q3.xlsx" }),
                &[mk_call("c2", "docx_edit")],
                &[serde_json::json!({ "relPath": "reports/q3.docx" })],
            ),
            "跨文件写调用不应触发 PROPOSAL_RECORDED_EARLY_STOP"
        );

        // 2. 同文件写批（含 ./ 前缀差异）：docx_edit(reports/q3.docx) 后接 docx_edit(./reports/q3.docx) → 触发 early stop
        assert!(
            super::should_early_stop_after_proposal(
                "docx_edit",
                &serde_json::json!({ "relPath": "reports/q3.docx" }),
                &[mk_call("c2", "docx_edit")],
                &[serde_json::json!({ "relPath": "./reports/q3.docx" })],
            ),
            "同文件写调用必须触发 PROPOSAL_RECORDED_EARLY_STOP 避免旧基线冲突"
        );

        // 3. 无法识别目标路径的写工具 → 保守触发 early stop
        assert!(
            super::should_early_stop_after_proposal(
                "docx_edit",
                &serde_json::json!({ "relPath": "reports/q3.docx" }),
                &[mk_call("c2", "propose_edit")],
                &[serde_json::json!({})],
            ),
            "无法识别目标路径的写工具必须保守触发 early stop"
        );

        // 4. 后续仅含只读/计划工具（如 update_plan）→ 允许继续执行
        assert!(!super::should_early_stop_after_proposal(
            "docx_edit",
            &serde_json::json!({ "relPath": "reports/q3.docx" }),
            &[mk_call("c2", "update_plan")],
            &[serde_json::json!({ "goal": "sync" })],
        ));

        // 5. 无后续调用 → 正常走 ProposalRecorded 收尾
        assert!(super::should_early_stop_after_proposal(
            "docx_edit",
            &serde_json::json!({ "relPath": "reports/q3.docx" }),
            &[],
            &[],
        ));
    }

    // covers: BR-AG-DATA-008
    #[test]
    fn next_base_backfill_excludes_workbook_ops_and_requires_matching_active_snapshot_path() {
        // propose_workbook_ops 永不从活动文档快照回填 next_base（杜绝 DOCX contentHash 串台进 XLSX）
        assert!(!super::should_backfill_next_base_from_active_snapshot(
            "propose_workbook_ops",
            &serde_json::json!({ "relPath": "reports/q3.xlsx" }),
            "reports/q3.docx",
        ));
        assert!(!super::should_backfill_next_base_from_active_snapshot(
            "propose_workbook_ops",
            &serde_json::json!({ "relPath": "reports/q3.xlsx" }),
            "reports/q3.xlsx",
        ));

        // docx_edit / propose_edit / html_edit 仅在目标路径与 active_snapshot 匹配时回填
        assert!(super::should_backfill_next_base_from_active_snapshot(
            "docx_edit",
            &serde_json::json!({ "relPath": "./reports/q3.docx" }),
            "reports/q3.docx",
        ));
        assert!(!super::should_backfill_next_base_from_active_snapshot(
            "docx_edit",
            &serde_json::json!({ "relPath": "reports/other.docx" }),
            "reports/q3.docx",
        ));
        assert!(super::should_backfill_next_base_from_active_snapshot(
            "propose_edit",
            &serde_json::json!({ "path": "notes/plan.md" }),
            "notes/plan.md",
        ));
        assert!(!super::should_backfill_next_base_from_active_snapshot(
            "html_edit",
            &serde_json::json!({}),
            "index.html",
        ));
    }
}
