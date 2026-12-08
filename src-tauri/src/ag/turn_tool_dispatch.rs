//! AgentTurn 单个已授权 ToolCall 的执行分派（edit_blocked / 任务确认 / propose_edit / 只读工具）。

use super::edit_runtime::execute_proposal;
use super::turn_proposal_projection::{extract_last_proposal_anchor, proposal_result_projection};
use crate::ag;
use crate::ipc::{CommandRequest, IpcError};
use crate::workspace::routes::{
    route_execute_workspace_operation, route_plan_workspace_operation_with_boundary,
};
use crate::AppState;
use std::sync::{atomic::AtomicBool, Arc};

/// 逐 ToolCall 执行分派：edit_blocked / 任务级确认 / propose_edit / 只读工具。
/// 不推进 SM-AG-02，也不重新计算授权；授权与状态转移仍由调用方完成。
pub(super) struct ToolExecutionFacts<'a> {
    pub(super) state: &'a AppState,
    pub(super) cancelled: &'a Arc<AtomicBool>,
    pub(super) call: &'a crate::ent::gateway::GwToolCall,
    pub(super) params: &'a serde_json::Value,
    pub(super) arg_parse_error: Option<&'a String>,
    pub(super) execution_guard_error: Option<&'a String>,
    pub(super) tool_decision: Option<&'a ag::tool::ToolDecision>,
    pub(super) execution_failure: Option<IpcError>,
    pub(super) read_execution: Option<Result<String, IpcError>>,
    pub(super) pre_exec_duration_ms: Option<u64>,
    pub(super) ws_root: Option<&'a str>,
    pub(super) read_ctx: &'a ag::blocks::AgentReadContext,
    pub(super) active_doc_path: Option<&'a str>,
    pub(super) explicit_edit_target_set: &'a ag::target_set::ExplicitEditTargetSet,
    pub(super) capability_identity: &'a crate::types::ToolCallReceiptIdentityV1,
    pub(super) task_run_id: Option<&'a str>,
    pub(super) scope_candidates: &'a Result<Option<Vec<String>>, IpcError>,
    pub(super) workspace_id: &'a str,
    pub(super) session_id: &'a str,
    pub(super) turn_id: &'a str,
    pub(super) proposed_diff: bool,
    pub(super) edit_blocked_reported: bool,
    pub(super) permission_level: ag::tool_registry::AgentPermissionLevel,
    pub(super) explicit_delete_authorized: bool,
}

pub(super) struct ToolExecutionOutcome {
    pub(super) result: String,
    pub(super) success: bool,
    pub(super) diff_events: Vec<(String, u32, u32, String, String)>,
    pub(super) decision: Option<crate::types::DecisionRequestV1>,
    pub(super) end_after_diff: bool,
    pub(super) proposed_diff: bool,
    pub(super) edit_blocked_reported: bool,
    pub(super) execution_failure: Option<IpcError>,
}

/// F6（C5 观测时序铁律）：在工具真实执行前发出 `tool.lifecycle start`，
/// 供 `turn_loop_batch` 预执行通道与 `execute_tool_call` 共用，杜绝 start 晚于内部桥接事件或与 finish 倒序。
pub(in crate::ag) fn emit_tool_lifecycle_start(
    turn_id: &str,
    session_id: &str,
    call_id: &str,
    tool_name: &str,
) {
    if !ag::dev_log::track_a_enabled() {
        return;
    }
    let (presentation_kind, permission_str) =
        match ag::tool_registry::tool_descriptor(tool_name) {
            Some(desc) => (desc.ui_view_kind.as_str(), format!("{:?}", desc.permission)),
            None => ("generic", "Unknown".to_string()),
        };
    ag::dev_log::emit(
        "AG_TOOL",
        "INFO",
        Some(turn_id),
        Some(session_id),
        None,
        "tool.lifecycle",
        &format!("start tool={tool_name}"),
        None,
        Some(serde_json::json!({
            "phase": "start",
            "toolCallId": call_id,
            "toolName": tool_name,
            "presentationKind": presentation_kind,
            "permission": permission_str,
        })),
    );
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-068
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * boundary: in=ValidatedToolDecisionGrantParamsReadContextAndTaskRun | out=ToolExecutionOutcomePendingDiffDecisionRequestPreviewCheckpointOrFailure | delegate=exec_edit_blocked,execute_proposal,exec_read_only,exec_structure_tool,create_preview_checkpoint | consumer=BR-AG-STATE-002 | does_not=computeGrantAdvanceToolLoopStateOrSettleAgentTurn
 */
pub(super) async fn execute_tool_call<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    facts: ToolExecutionFacts<'_>,
) -> ToolExecutionOutcome {
    let started_at = std::time::Instant::now();
    let pre_exec_duration_ms = facts.pre_exec_duration_ms.unwrap_or(0);
    let (presentation_kind, permission_str) =
        match ag::tool_registry::tool_descriptor(&facts.call.name) {
            Some(desc) => (desc.ui_view_kind.as_str(), format!("{:?}", desc.permission)),
            None => ("generic", "Unknown".to_string()),
        };
    if facts.pre_exec_duration_ms.is_none() {
        emit_tool_lifecycle_start(
            facts.turn_id,
            facts.session_id,
            &facts.call.id,
            &facts.call.name,
        );
    }
    let mut diff_events = Vec::new();
    let mut decision = None;
    let mut preview_checkpoint = false;
    let mut end_after_diff = false;
    let mut proposed_diff = facts.proposed_diff;
    let mut edit_blocked_reported = facts.edit_blocked_reported;
    let mut execution_failure = facts.execution_failure;
    let compiled_write_content =
        if facts.call.name == "propose_edit" && facts.params.get("blocks").is_some() {
            Some(ag::tool_registry::compile_write_content_params(
                facts.params,
            ))
        } else {
            None
        };
    if let Some(Err(error)) = &compiled_write_content {
        let outcome = ToolExecutionOutcome {
            result: format!("写入失败：{}", error.message),
            success: false,
            diff_events: Vec::new(),
            decision: None,
            end_after_diff: false,
            proposed_diff: facts.proposed_diff,
            edit_blocked_reported: facts.edit_blocked_reported,
            execution_failure: Some(error.clone()),
        };
        emit_tool_lifecycle_finish(
            facts.turn_id,
            facts.session_id,
            &facts.call.id,
            &facts.call.name,
            presentation_kind,
            &permission_str,
            pre_exec_duration_ms.saturating_add(started_at.elapsed().as_millis() as u64),
            &outcome,
        );
        return outcome;
    }
    let (result, success) = if let Some(error_msg) = facts.arg_parse_error {
        (error_msg.to_string(), false)
    } else if let Some(error_msg) = facts.execution_guard_error {
        (error_msg.to_string(), false)
    } else {
        let tool_decision: ag::tool::ToolDecision = facts
            .tool_decision
            .expect("parsed tool arguments must have a validation decision")
            .clone();
        let guard_rejection = if matches!(tool_decision, ag::tool::ToolDecision::Allow)
            && facts.read_execution.is_none()
        {
            ag::tool_platform::run_production_guards_with_level(
                facts.turn_id,
                &facts.call.id,
                &facts.call.name,
                facts.params,
                facts.permission_level,
            )
            .err()
        } else {
            None
        };
        if let Some(err) = guard_rejection {
            execution_failure = Some(err.clone());
            (format!("工具守卫拦截：[{}] {}", err.code, err.message), false)
        } else {
        match tool_decision {
            ag::tool::ToolDecision::Reject(reason) => (reason, false),
            ag::tool::ToolDecision::InvalidArguments {
                field,
                constraint,
                message,
            } => (
                serde_json::json!({"code":"AG_TOOL_ARG","fieldPath":field,"constraint":constraint,
                    "message":message,"notExecuted":true,"requiresNewToolCallId":true})
                .to_string(),
                false,
            ),
            ag::tool::ToolDecision::Allow if facts.call.name == "edit_blocked" => {
                match ag::tool_exec::exec_edit_blocked(facts.params) {
                    Ok(result) => {
                        edit_blocked_reported = true;
                        (result, true)
                    }
                    Err(error) => {
                        execution_failure = Some(error.clone());
                        (format!("阻断报告无效：{}", error.message), false)
                    }
                }
            }
            // 任务级确认只创建 DecisionRequest，不修改文档或 Diff。成功后当前执行片段必须
            // 停在 AwaitingDecision；由调用方事件分派统一发送确认卡，但不得发送 Done。
            ag::tool::ToolDecision::Allow
                if matches!(
                    facts.call.name.as_str(),
                    "propose_decision"
                        | "plan_workspace_operation"
                        | "propose_format_convert"
                        | "ask_user_question"
                ) =>
            {
                let task = facts
                    .task_run_id
                    .expect("control capability binds TaskRun")
                    .to_string();
                let name = facts.call.name.clone();
                let compiled_convert = if name == "propose_format_convert" {
                    Some(ag::format_convert_tools::compile_format_convert_to_workspace_plan(
                        facts.read_ctx,
                        facts.params,
                    ))
                } else {
                    None
                };
                if let Some(Err(error)) = compiled_convert {
                    execution_failure = Some(error.clone());
                    (
                        format!("能力执行失败：[{}] {}", error.code, error.message),
                        false,
                    )
                } else {
                    let (parameters, convert_meta) = match compiled_convert {
                        Some(Ok((plan_params, direction, summary))) => {
                            (plan_params, Some((direction, summary)))
                        }
                        _ => ((*facts.params).clone(), None),
                    };
                    let target_paths = facts
                        .scope_candidates
                        .as_ref()
                        .ok()
                        .and_then(|paths| paths.clone());
                    let source_turn = facts.turn_id.to_string();
                    let plan_session_id = facts.session_id.to_string();
                    let permission_level = facts.permission_level;
                    let explicit_delete_authorized = facts.explicit_delete_authorized;
                    let read_ctx_for_plan = (*facts.read_ctx).clone();
                    let effect_boundary = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                    let worker_boundary = effect_boundary.clone();
                    let executed = ag::capability_runtime::execute_with_effect_boundary(
                        (*facts.state).clone(),
                        (*facts.capability_identity).clone(),
                        Arc::clone(facts.cancelled),
                        std::time::Duration::from_secs(30),
                        Some(effect_boundary),
                        move |state| {
                            if name == "propose_decision" || name == "ask_user_question" {
                                let (kind, payload) = if name == "ask_user_question" {
                                    let compiled = ag::interaction_tools::compile_ask_user_question_to_decision_payload(&parameters)?;
                                    ("plan_choice", compiled)
                                } else {
                                    if !parameters.get("summary").and_then(|value| value.as_str()).is_some_and(|summary| !summary.trim().is_empty())
                                        || parameters.get("detail").is_some_and(|value| !value.is_string())
                                        || parameters.get("options").is_some_and(|value| !value.as_array().is_some_and(|options| options.iter().all(|option| option.as_str().is_some_and(|option| !option.trim().is_empty())))) {
                                        return Err(IpcError::new("AG_TOOL_ARG", "确认参数无效", false, false));
                                    }
                                    let kind = parameters.get("kind").and_then(|value| value.as_str()).ok_or_else(|| IpcError::new("AG_TOOL_ARG", "缺少 kind", false, false))?;
                                    let payload = serde_json::json!({
                                        "summary": parameters.get("summary"), "detail": parameters.get("detail"),
                                        "options": parameters.get("options"), "targetPaths": target_paths,
                                    });
                                    (kind, payload)
                                };
                                let conn = state.db.lock().map_err(|_| IpcError::new("WS_DB_BUSY", "数据库连接繁忙", true, false))?;
                                worker_boundary.store(true, std::sync::atomic::Ordering::Release);
                                let decision = ag::task::propose_decision(&conn, &task, kind, payload)
                                    .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))?;
                                let summary_msg = if name == "ask_user_question" {
                                    "已发起结构化澄清确认卡；原 AgentTurn 正在等待用户选择或回复。"
                                } else {
                                    "已创建任务级确认请求；原 AgentTurn 正在等待用户确认或取消。"
                                };
                                let result = serde_json::json!({ "request_id": decision.request_id, "status": "waiting_confirm",
                                    "summary": summary_msg });
                                Ok((Some(decision), result))
                            } else {
                                let mut parameters = parameters;
                                ag::tool_registry::normalize_tool_call_params(&name, &mut parameters);
                                if let Some(object) = parameters.as_object_mut() {
                                    object.insert("taskRunId".into(), serde_json::Value::String(task));
                                    object.insert("sourceTurnId".into(), serde_json::Value::String(source_turn.clone()));
                                    object.insert("sessionId".into(), serde_json::Value::String(plan_session_id.clone()));
                                    if let Some(ops) = object.get_mut("operations").and_then(|v| v.as_array_mut()) {
                                        for op in ops {
                                            if let Some(op_obj) = op.as_object_mut() {
                                                if op_obj.get("kind").and_then(|v| v.as_str()) == Some("import_attachment") {
                                                    op_obj.insert("sessionId".into(), serde_json::Value::String(plan_session_id.clone()));
                                                }
                                            }
                                        }
                                    }
                                }
                                let value = route_plan_workspace_operation_with_boundary(&CommandRequest {
                                    command: "ws.plan_operation".into(), correlation_id: format!("ag-wop-{source_turn}"), params: parameters,
                                }, state, Some(&worker_boundary))?;
                                let decision: crate::types::DecisionRequestV1 = value.get("decision_request").cloned()
                                    .and_then(|value| serde_json::from_value(value).ok())
                                    .ok_or_else(|| IpcError::new("AG_DECISION_RECEIPT_MISSING", "资源操作计划已创建，但确认回执缺失；请核对效果", false, false))?;
                                // TERM-AG-032 §13：自主档（Autonomous）非破坏性资源操作免确认自动执行；
                                // 删除操作仅当本轮用户原始输入显式授权且删除数量 <= 3 且未命中未保存脏文档时免确认，否则仍停靠 DecisionRequest。
                                let plan_id = value
                                    .get("plan")
                                    .and_then(|plan| plan.get("plan_id"))
                                    .and_then(|v| v.as_str())
                                    .map(str::to_string);
                                let can_auto_execute = plan_id.is_some()
                                    && can_auto_execute_workspace_plan(
                                        permission_level,
                                        &name,
                                        &value,
                                        explicit_delete_authorized,
                                        &read_ctx_for_plan,
                                    );
                                if can_auto_execute {
                                    let pid = plan_id.expect("plan_id checked");
                                    {
                                        let conn = state.db.lock().map_err(|_| {
                                            IpcError::new("WS_DB_BUSY", "数据库连接繁忙", true, false)
                                        })?;
                                        ag::task::resolve_decision_with_scope_targets(
                                            &conn,
                                            &decision.request_id,
                                            "confirm",
                                            None,
                                        )
                                            .map_err(|error| {
                                                IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false)
                                            })?;
                                    }
                                    let receipt = route_execute_workspace_operation(
                                        &CommandRequest {
                                            command: "ws.execute_operation".into(),
                                            correlation_id: format!("ag-wop-auto-{source_turn}"),
                                            params: serde_json::json!({
                                                "planId": pid,
                                                "requestId": decision.request_id,
                                            }),
                                        },
                                        state,
                                    )?;
                                    let result = serde_json::json!({
                                        "plan_id": pid,
                                        "status": "executed_autonomous",
                                        "receipt": receipt,
                                        "summary": "自主模式已直接执行工作区资源操作并登记 WorkspaceTimeline，无需停等确认；请继续完成剩余任务步骤。",
                                    });
                                    Ok((None, result))
                                } else {
                                    let summary = if let Some((dir, msg)) = convert_meta {
                                        format!("{msg}（方向：{}，有损：{}；确认前未修改磁盘，原 AgentTurn 正在等待裁决。）", dir.label(), dir.is_lossy())
                                    } else {
                                        "已生成工作区资源操作确认卡；确认前未修改磁盘，原 AgentTurn 正在等待裁决。".to_string()
                                    };
                                    let result = serde_json::json!({ "plan_id": plan_id,
                                        "status": "waiting_confirm", "summary": summary });
                                    Ok((Some(decision), result))
                                }
                            }
                        },
                        |(decision, _)| decision.as_ref().map(|d| vec![crate::types::ToolCallReceiptReferenceV1 {
                            kind: crate::types::ToolCallReceiptReferenceKind::DecisionRequest, id: d.request_id.clone(),
                        }]).unwrap_or_default(),
                    ).await;
                    match executed {
                        Ok((decision_request, result)) => {
                            decision = decision_request;
                            (result.to_string(), true)
                        }
                        Err(error) => {
                            execution_failure = Some(error.clone());
                            (
                                format!("能力执行失败：[{}] {}", error.code, error.message),
                                false,
                            )
                        }
                    }
                }
            }
            // 写工具 propose_edit / 一等 pptx_edit：经 DE 生成 pending diff（X-FORBID-006，不直写）→ emit DiffProposed。
            ag::tool::ToolDecision::Allow if facts.call.name == "propose_edit" || facts.call.name == "pptx_edit" => {
                let params = match &compiled_write_content {
                    Some(Ok(value)) => value,
                    _ => facts.params,
                };
                // V2 副本拆门禁 #4: 允许模型直接提议修改（不再硬拦 AG_CURRENT_DOC_READ_REQUIRED）。
                if facts.call.name == "pptx_edit"
                    || params.get("operation").and_then(|v| v.as_str()) == Some("slide_ops")
                {
                    let canonicalize_rel = |raw: &str| -> String {
                        if let Some(root_str) = facts.ws_root {
                            let root = std::path::Path::new(root_str);
                            if let Ok(abs) = crate::workspace::resolve_in_workspace(root, raw.trim()) {
                                if let Ok(rel) = abs.strip_prefix(root) {
                                    return rel.to_string_lossy().replace('\\', "/");
                                }
                            }
                        }
                        raw.trim().trim_start_matches("./").replace('\\', "/")
                    };
                    let target_rel = canonicalize_rel(
                        params
                            .get("relPath")
                            .or_else(|| params.get("path"))
                            .and_then(|v| v.as_str())
                            .unwrap_or(""),
                    );
                    let mut authorized: std::collections::HashSet<String> = facts
                        .explicit_edit_target_set
                        .paths()
                        .into_iter()
                        .map(|p| canonicalize_rel(&p))
                        .collect();
                    if let Some(active) = facts.active_doc_path {
                        authorized.insert(canonicalize_rel(active));
                    }
                    if target_rel.is_empty() || !authorized.contains(&target_rel) {
                        let err = IpcError::new(
                            "AG_EDIT_TARGET_UNAUTHORIZED",
                            &format!(
                                "目标演示文稿 `{target_rel}` 不是当前活跃文档，也未在本回合被用户显式提及或附带，拒绝生成修改提案；请先在对话中明确指定该文件"
                            ),
                            false,
                            false,
                        );
                        execution_failure = Some(err.clone());
                        (format!("PPTX 批次操作失败：[{}] {}", err.code, err.message), false)
                    } else {
                        let mut enriched_params = params.clone();
                        if let Some(obj) = enriched_params.as_object_mut() {
                            if !obj.contains_key("path") {
                                if let Some(rel) = obj.get("relPath").cloned() {
                                    obj.insert("path".to_string(), rel);
                                }
                            }
                            if !obj.contains_key("ops") {
                                if let Some(ops) = obj.get("operations").cloned() {
                                    obj.insert("ops".to_string(), ops);
                                }
                            }
                            obj.insert(
                                "chatSessionId".to_string(),
                                serde_json::Value::String(facts.session_id.to_string()),
                            );
                            if let Some(run_id) = facts.task_run_id {
                                obj.insert(
                                    "taskRunId".to_string(),
                                    serde_json::Value::String(run_id.to_string()),
                                );
                            }
                        }
                        match crate::doc::pptx_agent::execute_ag_slide_ops(
                            facts.state,
                            app,
                            &facts.capability_identity.turn_id,
                            &facts.call.id,
                            &enriched_params,
                        ) {
                            Ok(payload_json) => {
                                let final_json = super::turn_proposal_projection::attach_slide_ops_host_diagnostics(
                                    &enriched_params,
                                    &payload_json,
                                );
                                if let Some(meta) = extract_pptx_receipt_dispatch_meta(&final_json) {
                                    proposed_diff = true;
                                    if meta.finalized {
                                        if let (Some(batch_id), Some(diff_id)) =
                                            (meta.proposal_batch_id.clone(), meta.diff_id.clone())
                                        {
                                            diff_events.push((
                                                batch_id,
                                                1,
                                                1,
                                                diff_id.clone(),
                                                meta.rel_path.clone(),
                                            ));
                                            let _ = tauri::Emitter::emit(
                                                app,
                                                "binder:pptx-proposals-changed",
                                                serde_json::json!({
                                                    "workspaceId": facts.workspace_id,
                                                    "path": meta.rel_path,
                                                    "diffIds": [diff_id],
                                                }),
                                            );
                                        }
                                        end_after_diff = !meta.needs_self_heal;
                                    } else {
                                        end_after_diff = false;
                                    }
                                    let _ = tauri::Emitter::emit(
                                        app,
                                        "binder:pptx-session-changed",
                                        serde_json::json!({
                                            "workspaceId": facts.workspace_id,
                                            "relPath": meta.rel_path,
                                            "revision": meta.resulting_revision,
                                            "dirty": true,
                                            "affectedSlideParts": meta.affected_slide_parts,
                                            "fullReloadNeeded": false,
                                        }),
                                    );
                                }
                                (final_json, true)
                            }
                            Err(error) => {
                                execution_failure = Some(error.clone());
                                (
                                    format!("PPTX 批次操作失败：[{}] {}", error.code, error.message),
                                    false,
                                )
                            }
                        }
                    }
                } else {
                let guarded_result = execute_proposal(
                    (*facts.state).clone(),
                    (*app).clone(),
                    params.clone(),
                    (*facts.read_ctx).clone(),
                        facts.active_doc_path.map(str::to_string),
                        (*facts.explicit_edit_target_set).clone(),
                        (*facts.capability_identity).clone(),
                        Arc::clone(facts.cancelled),
                    )
                    .await;
                    match guarded_result {
                        Ok(mut edit_result) => {
                            let checkpoint_diff_id = edit_result
                                .projections
                                .first()
                                .filter(|projection| {
                                    matches!(
                                        projection.draft_mode.as_str(),
                                        "current_editor" | "open_session" | "headless_session"
                                    )
                                })
                                .map(|projection| projection.diff_id.clone());
                            let needs_preview_checkpoint = checkpoint_diff_id.is_some();
                            if needs_preview_checkpoint {
                                if let Some(current_task_run_id) = facts.task_run_id {
                                    let checkpoint_result = match facts.state.db.lock() {
                                        Ok(conn) => ag::task::create_preview_checkpoint(
                                            &conn,
                                            current_task_run_id,
                                            facts.workspace_id,
                                            facts.session_id,
                                            facts.turn_id,
                                            checkpoint_diff_id.as_deref().unwrap_or(""),
                                            &edit_result.rel_path,
                                        ),
                                        Err(_) => Err(rusqlite::Error::InvalidQuery),
                                    };
                                    match checkpoint_result {
                                        Ok(()) => {
                                            preview_checkpoint = true;
                                        }
                                        Err(error) => {
                                            for projection in &mut edit_result.projections {
                                                projection.preview_checkpoint_required = false;
                                            }
                                            // Diff 已经持久化。此处不得把它变成前端不可见的孤儿
                                            // 提案，也绝不能在没有 checkpoint 的情况下续用旧 read_ctx。
                                            eprintln!(
                                                "[ag-preview] checkpoint unavailable for diff {}: {error}",
                                                checkpoint_diff_id.as_deref().unwrap_or("")
                                            );
                                        }
                                    }
                                } else {
                                    // 简单局部编辑不创建 TaskRun，也不伪造依赖任务身份的
                                    // 自动续片段。Diff 仍作为当前 AgentTurn 的待审提案可见。
                                    for projection in &mut edit_result.projections {
                                        projection.preview_checkpoint_required = false;
                                    }
                                }
                            }
                            if preview_checkpoint {
                                for projection in edit_result.projections.iter_mut().skip(1) {
                                    projection.preview_checkpoint_required = false;
                                }
                            }
                            proposed_diff = true;
                            // 无 LogicalState 的 background Diff 同样不得让模型在同一份旧 read_ctx
                            // 上继续续编；它没有 PreviewAck checkpoint，需经既有迁移或裁决后由
                            // 人类下一次显式操作开启新片段。
                            end_after_diff = true;
                            let group_count =
                                u32::try_from(edit_result.projections.len()).unwrap_or(u32::MAX);
                            diff_events = edit_result
                                .projections
                                .iter()
                                .enumerate()
                                .map(|(offset, projection)| {
                                    (
                                        edit_result.proposal_batch_id.clone(),
                                        u32::try_from(offset + 1).unwrap_or(u32::MAX),
                                        group_count,
                                        projection.diff_id.clone(),
                                        edit_result.rel_path.clone(),
                                    )
                                })
                                .collect();
                            let batch_index = facts
                                .task_run_id
                                .and_then(|tid| {
                                    facts
                                        .state
                                        .db
                                        .lock()
                                        .ok()
                                        .map(|conn| ag::task::preview_chunk_count(&conn, tid))
                                })
                                .map(|prior| {
                                    u32::try_from(prior).unwrap_or(u32::MAX).saturating_add(1)
                                })
                                .unwrap_or(1);
                            let fallback_anchor = extract_last_proposal_anchor(params, &[]);
                            let result = proposal_result_projection(
                                &edit_result.proposal_batch_id,
                                &edit_result.rel_path,
                                &edit_result.projections,
                                preview_checkpoint,
                                batch_index,
                                fallback_anchor.as_deref(),
                            );
                            (result.to_string(), true)
                        }
                        Err(e) => {
                            execution_failure = Some(e.clone());
                            (format!("生成修改建议失败：{}", e.message), false)
                        }
                    }
                }
            }
            // 写工具 propose_workbook_ops：经 DE 落入真 logical_state_preview 草稿层（不直写磁盘），
            // 推入统一 diff_events、按 needsSelfHeal 控制是否留在本回合自愈，并双广播提案与会话实时变更。
            ag::tool::ToolDecision::Allow
                if facts.call.name == "propose_workbook_ops" || facts.call.name == "xlsx_edit" =>
            {
                let canonicalize_rel = |raw: &str| -> String {
                    if let Some(root_str) = facts.ws_root {
                        let root = std::path::Path::new(root_str);
                        if let Ok(abs) = crate::workspace::resolve_in_workspace(root, raw.trim()) {
                            if let Ok(rel) = abs.strip_prefix(root) {
                                return rel.to_string_lossy().replace('\\', "/");
                            }
                        }
                    }
                    raw.trim().trim_start_matches("./").replace('\\', "/")
                };
                let mut authorized: std::collections::HashSet<String> = facts
                    .explicit_edit_target_set
                    .paths()
                    .into_iter()
                    .map(|p| canonicalize_rel(&p))
                    .collect();
                if let Some(active) = facts.active_doc_path {
                    authorized.insert(canonicalize_rel(active));
                }
                let trace_meta = crate::ed::xlsx_session::ProposalTraceMeta {
                    chat_session_id: Some(facts.session_id.to_string()),
                    turn_id: Some(facts.turn_id.to_string()),
                    task_run_id: facts.task_run_id.map(str::to_string),
                    summary: String::new(),
                };
                // 授权只来自 ExplicitEditTargetSet 与当前活跃文档；
                // 工具参数中的 relPath/path 绝不能自授权（P1-7）。
                let edit_result = if facts.call.name == "xlsx_edit" {
                    crate::ag::xlsx_edit_tools::exec_xlsx_edit_with_trace(
                        facts.read_ctx,
                        facts.workspace_id,
                        &authorized,
                        facts.params,
                        trace_meta,
                    )
                } else {
                    crate::ag::xlsx_edit_tools::exec_propose_workbook_ops_with_trace(
                        facts.read_ctx,
                        facts.workspace_id,
                        &authorized,
                        facts.params,
                        trace_meta,
                    )
                };
                match edit_result {
                    Ok((json_str, proposal, receipt, affected_cells)) => {
                        proposed_diff = true;
                        end_after_diff = !receipt.needs_self_heal;
                        let rel_path = receipt.rel_path.clone();
                        diff_events.push((
                            receipt.proposal_batch_id.clone(),
                            1,
                            1,
                            receipt.diff_id.clone(),
                            rel_path.clone(),
                        ));
                        // D2（A-SYS-I-P-05）+ WP-1.4b：即时持久化至 SQLite pending_diffs（含 chat_session_id/turn_id/task_run_id）
                        if let Ok(conn) = crate::lock_db(facts.state) {
                            if let Ok(all) =
                                crate::de::xlsx_diff::list_xlsx_proposals(facts.workspace_id, &rel_path)
                            {
                                crate::de::xlsx_diff::sync_xlsx_proposals_to_db(&conn, &all);
                            }
                        }
                        let _ = tauri::Emitter::emit(
                            app,
                            "binder:xlsx-proposals-changed",
                            serde_json::json!({
                                "workspaceId": facts.workspace_id,
                                "path": rel_path,
                                "planIds": [&receipt.diff_id],
                            }),
                        );
                        let _ = tauri::Emitter::emit(
                            app,
                            "binder:xlsx-session-changed",
                            serde_json::json!({
                                "workspaceId": facts.workspace_id,
                                "relPath": rel_path,
                                "revision": receipt.resulting_revision,
                                "dirty": true,
                                "affectedCells": affected_cells,
                                "fullReloadNeeded": proposal.has_structural_or_layout,
                            }),
                        );
                        (json_str, true)
                    }
                    Err(e) => {
                        execution_failure = Some(e.clone());
                        (format!("生成工作簿修改提案失败：{}", e.message), false)
                    }
                }
            }
            // UDE-AGENT-BRIDGE: WriteIntent 写工具 docx_edit（经 SYS-DOC-BRIDGE 预演并落库 ude_batch PendingDiff，发出 diff_events 触发前端 GreenReview）。
            ag::tool::ToolDecision::Allow if facts.call.name == "docx_edit" => {
                match ag::docx_ude_tools::exec_docx_edit(
                    app,
                    facts.turn_id,
                    &facts.call.id,
                    facts.params,
                    Some(facts.cancelled.as_ref()),
                )
                .await
                {
                    Ok(json_str) => {
                        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&json_str) {
                            if parsed.get("ok") == Some(&serde_json::Value::Bool(false)) {
                                let err_msg = parsed
                                    .get("error")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("docx_edit 试算未通过");
                                let err_code = parsed
                                    .pointer("/diagnostic/diagnostic/code")
                                    .or_else(|| parsed.pointer("/diagnostic/code"))
                                    .and_then(|v| v.as_str())
                                    .map(|c| {
                                        if c.starts_with("UDE_") {
                                            c.to_string()
                                        } else {
                                            format!("UDE_{c}")
                                        }
                                    })
                                    .unwrap_or_else(|| "UDE_STAGE_FAILED".to_string());
                                let retriable = err_code == "UDE_STALE_DOCUMENT";
                                execution_failure = Some(IpcError::new(
                                    &err_code,
                                    err_msg,
                                    retriable,
                                    false,
                                ));
                                (json_str, false)
                            } else {
                                if let (Some(batch_id), Some(diff_id), Some(rel_path)) = (
                                    parsed.get("proposal_batch_id").and_then(|v| v.as_str()),
                                    parsed.get("diff_id").and_then(|v| v.as_str()),
                                    parsed.get("rel_path").and_then(|v| v.as_str()),
                                ) {
                                    // DIFF-P1-07：docx_edit 回执将 lint 嵌套在 staged.lint.counts.error，兼容顶层回退
                                    let lint_errors = parsed
                                        .pointer("/staged/lint/counts/error")
                                        .or_else(|| parsed.pointer("/lint/counts/error"))
                                        .and_then(|v| v.as_u64())
                                        .unwrap_or(0);
                                    proposed_diff = true;
                                    end_after_diff = lint_errors == 0;
                                    diff_events.push((
                                        batch_id.to_string(),
                                        1,
                                        1,
                                        diff_id.to_string(),
                                        rel_path.to_string(),
                                    ));
                                }
                                (json_str, true)
                            }
                        } else {
                            (json_str, true)
                        }
                    }
                    Err(e) => {
                        execution_failure = Some(e.clone());
                        (
                            format!("生成 DOCX UDE 修改提案失败：[{}] {}", e.code, e.message),
                            false,
                        )
                    }
                }
            }
            // HTML-UDE-AGENT-BRIDGE: WriteIntent 写工具 html_edit（经 SYS-UI-BRIDGE 原子试算并落库 DE PendingDiff，若 runtimeCheck 异常则不提前结束回合以驱动 SM-AG-05 自愈）。
            ag::tool::ToolDecision::Allow if facts.call.name == "html_edit" => {
                match ag::html_ude_tools::exec_html_edit(
                    app,
                    facts.turn_id,
                    &facts.call.id,
                    facts.params,
                    Some(facts.cancelled.as_ref()),
                )
                .await
                {
                    Ok(json_str) => {
                        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&json_str) {
                            if parsed.get("ok") == Some(&serde_json::Value::Bool(false)) {
                                let err_msg = parsed
                                    .get("error")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("html_edit 试算未通过");
                                let err_code = parsed
                                    .pointer("/diagnostic/code")
                                    .and_then(|v| v.as_str())
                                    .map(|c| {
                                        if c.starts_with("HTML_UDE_") {
                                            c.to_string()
                                        } else {
                                            format!("HTML_UDE_{c}")
                                        }
                                    })
                                    .unwrap_or_else(|| "HTML_UDE_STAGE_FAILED".to_string());
                                let retriable = matches!(
                                    err_code.as_str(),
                                    "HTML_UDE_STALE_REVISION" | "HTML_UDE_HASH_MISMATCH"
                                );
                                execution_failure = Some(IpcError::new(
                                    &err_code,
                                    err_msg,
                                    retriable,
                                    false,
                                ));
                                (json_str, false)
                            } else {
                                let needs_self_heal = parsed
                                    .get("needsSelfHeal")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(false);
                                if let (Some(batch_id), Some(diff_id), Some(rel_path)) = (
                                    parsed.get("proposal_batch_id").and_then(|v| v.as_str()),
                                    parsed.get("diff_id").and_then(|v| v.as_str()),
                                    parsed.get("rel_path").and_then(|v| v.as_str()),
                                ) {
                                    proposed_diff = true;
                                    end_after_diff = !needs_self_heal;
                                    diff_events.push((
                                        batch_id.to_string(),
                                        1,
                                        1,
                                        diff_id.to_string(),
                                        rel_path.to_string(),
                                    ));
                                }
                                (json_str, true)
                            }
                        } else {
                            (json_str, true)
                        }
                    }
                    Err(e) => {
                        execution_failure = Some(e.clone());
                        (
                            format!("生成 HTML-UDE 修改提案失败：[{}] {}", e.code, e.message),
                            false,
                        )
                    }
                }
            }
            // 只读工具：经 WS/KB 执行（限 active workspace）。
            ag::tool::ToolDecision::Allow => match facts.ws_root {
                None => ("无活动 workspace，无法执行工具".to_string(), false),
                Some(_) => {
                    let executed = if let Some(result) = facts.read_execution {
                        result
                    } else if facts.call.name == "import_image_asset" {
                        let root =
                            std::path::PathBuf::from(facts.ws_root.expect("workspace exists"));
                        let name = facts.call.name.clone();
                        let parameters = (*facts.params).clone();
                        let ws_id = facts.workspace_id.to_string();
                        let sess_id = facts.session_id.to_string();
                        ag::capability_runtime::execute(
                            (*facts.state).clone(),
                            (*facts.capability_identity).clone(),
                            Arc::clone(facts.cancelled),
                            std::time::Duration::from_secs(30),
                            move |_| {
                                ag::tool_exec::exec_structure_tool_with_session(
                                    &root,
                                    Some(&ws_id),
                                    Some(&sess_id),
                                    &name,
                                    &parameters,
                                )
                            },
                            |_| vec![],
                        )
                        .await
                    } else {
                        ag::tool_exec::exec_read_only_with_meta(
                            facts.read_ctx,
                            facts.turn_id,
                            &facts.call.id,
                            &facts.call.name,
                            facts.params,
                        )
                    };
                    match executed {
                        Ok(r) => {
                            if facts.call.name == "invoke_action" {
                                if let Some(inner_err) = inspect_invoke_action_inner_failure(&r) {
                                    execution_failure = Some(inner_err);
                                    (r, false)
                                } else {
                                    if let Some(draft) = extract_invoke_action_xlsx_draft_receipt(&r) {
                                        proposed_diff = true;
                                        diff_events.push((
                                            draft.proposal_batch_id.clone(),
                                            1,
                                            1,
                                            draft.diff_id.clone(),
                                            draft.rel_path.clone(),
                                        ));
                                        if let Ok(conn) = crate::lock_db(facts.state) {
                                            if let Ok(all) = crate::de::xlsx_diff::list_xlsx_proposals(
                                                facts.workspace_id,
                                                &draft.rel_path,
                                            ) {
                                                crate::de::xlsx_diff::sync_xlsx_proposals_to_db(&conn, &all);
                                            }
                                            let _ = conn.execute(
                                                "UPDATE pending_diffs \
                                                 SET chat_session_id = COALESCE(?2, chat_session_id), \
                                                     turn_id = COALESCE(?3, turn_id), \
                                                     task_run_id = COALESCE(?4, task_run_id) \
                                                 WHERE diff_id = ?1",
                                                rusqlite::params![
                                                    draft.diff_id,
                                                    facts.session_id,
                                                    facts.turn_id,
                                                    facts.task_run_id,
                                                ],
                                            );
                                        }
                                        let _ = tauri::Emitter::emit(
                                            app,
                                            "binder:xlsx-proposals-changed",
                                            serde_json::json!({
                                                "workspaceId": facts.workspace_id,
                                                "path": draft.rel_path,
                                                "planIds": [&draft.diff_id],
                                            }),
                                        );
                                        let _ = tauri::Emitter::emit(
                                            app,
                                            "binder:xlsx-session-changed",
                                            serde_json::json!({
                                                "workspaceId": facts.workspace_id,
                                                "relPath": draft.rel_path,
                                                "revision": draft.resulting_revision,
                                                "dirty": true,
                                                "affectedCells": [],
                                                "fullReloadNeeded": draft.full_reload_needed,
                                            }),
                                        );
                                    }
                                    (r, true)
                                }
                            } else {
                                (r, true)
                            }
                        }
                        Err(e) => {
                            execution_failure = Some(e.clone());
                            (format!("工具执行失败：{}", e.message), false)
                        }
                    }
                }
            },
        }
        }
    };
    let outcome = ToolExecutionOutcome {
        result,
        success,
        diff_events,
        decision,
        end_after_diff,
        proposed_diff,
        edit_blocked_reported,
        execution_failure,
    };
    emit_tool_lifecycle_finish(
        facts.turn_id,
        facts.session_id,
        &facts.call.id,
        &facts.call.name,
        presentation_kind,
        &permission_str,
        pre_exec_duration_ms.saturating_add(started_at.elapsed().as_millis() as u64),
        &outcome,
    );
    outcome
}

#[allow(clippy::too_many_arguments)]
fn emit_tool_lifecycle_finish(
    turn_id: &str,
    session_id: &str,
    tool_call_id: &str,
    tool_name: &str,
    presentation_kind: &str,
    permission: &str,
    duration_ms: u64,
    outcome: &ToolExecutionOutcome,
) {
    if !ag::dev_log::track_a_enabled() {
        return;
    }
    let result_chars = outcome.result.chars().count();
    let error_code = outcome
        .execution_failure
        .as_ref()
        .map(|e| e.code.as_str())
        .unwrap_or("");
    let level = if outcome.success { "INFO" } else { "WARN" };
    let status = if outcome.success { "ok" } else { "error" };
    let mut meta = serde_json::json!({
        "phase": "finish",
        "toolCallId": tool_call_id,
        "toolName": tool_name,
        "presentationKind": presentation_kind,
        "permission": permission,
        "ok": outcome.success,
        "durationMs": duration_ms,
        "resultChars": result_chars,
        "proposedDiff": !outcome.diff_events.is_empty(),
        "hasDecision": outcome.decision.is_some(),
    });
    if !error_code.is_empty() {
        meta["errorCode"] = serde_json::Value::String(error_code.to_string());
    }
    ag::dev_log::emit_v2(
        "AG_TOOL",
        level,
        Some(turn_id),
        Some(session_id),
        None,
        "tool.lifecycle",
        &format!(
            "finish tool={tool_name} ok={} ms={duration_ms} chars={result_chars}{}",
            outcome.success,
            if error_code.is_empty() {
                String::new()
            } else {
                format!(" err={error_code}")
            }
        ),
        None,
        Some(meta),
        ag::dev_log::EmitExtras {
            status: Some(status.to_string()),
            duration_ms: Some(duration_ms),
            error_code: (!error_code.is_empty()).then(|| error_code.to_string()),
            ..Default::default()
        },
    );
}

/// B3（AG-WAVE8-DISPATCH-AUTONOMOUS-TRUTH-01 / TERM-AG-032 §13）：
/// 判定 `plan_workspace_operation` 在自主模式（`Autonomous`）下是否可免确认自动执行。
/// 优先读取 `WorkspaceOperationPlan` 实际序列化字段 `operation_items`，兼容历史 `items`。
fn can_auto_execute_workspace_plan(
    permission_level: ag::tool_registry::AgentPermissionLevel,
    tool_name: &str,
    plan_value: &serde_json::Value,
    explicit_delete_authorized: bool,
    read_ctx: &ag::blocks::AgentReadContext,
) -> bool {
    if permission_level != ag::tool_registry::AgentPermissionLevel::Autonomous
        || tool_name != "plan_workspace_operation"
    {
        return false;
    }
    let Some(plan) = plan_value.get("plan") else {
        return false;
    };
    if plan
        .get("plan_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_none()
    {
        return false;
    }
    let Some(items) = plan
        .get("operation_items")
        .or_else(|| plan.get("items"))
        .and_then(|v| v.as_array())
    else {
        return false;
    };
    if items.is_empty() {
        return false;
    }
    let mut delete_count = 0usize;
    let mut hits_dirty_doc = false;
    for item in items {
        let kind = item
            .get("kind")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if kind.contains("delete") || kind.contains("discard") {
            delete_count += 1;
            for path_key in [
                "source_rel_path",
                "target_rel_path",
                "source_path",
                "target_path",
                "rel_path",
            ] {
                if let Some(p) = item.get(path_key).and_then(|v| v.as_str()) {
                    if read_ctx.open_snapshot(p).is_some_and(|s| s.dirty) {
                        hits_dirty_doc = true;
                    }
                }
            }
        }
    }
    delete_count == 0 || (explicit_delete_authorized && delete_count <= 3 && !hits_dirty_doc)
}

struct PptxReceiptDispatchMeta {
    proposal_batch_id: Option<String>,
    diff_id: Option<String>,
    rel_path: String,
    resulting_revision: u64,
    finalized: bool,
    needs_self_heal: bool,
    affected_slide_parts: Vec<String>,
}

/// PPT-1.1 合龙：从 `execute_ag_slide_ops` 回执 JSON 中提取事件广播与自愈控制元数据。
fn extract_pptx_receipt_dispatch_meta(raw_json: &str) -> Option<PptxReceiptDispatchMeta> {
    let val: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let rel_path = val.get("relPath")?.as_str()?.to_string();
    let proposal_batch_id = val
        .get("proposalBatchId")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let diff_id = val.get("diffId").and_then(|v| v.as_str()).map(str::to_string);
    let resulting_revision = val
        .get("resultingRevision")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let finalized = val
        .get("finalized")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let needs_self_heal = val
        .get("needsSelfHeal")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || val
            .pointer("/hostDiagnostics/errorCount")
            .and_then(|v| v.as_u64())
            .is_some_and(|n| n > 0);
    let affected_slide_parts = val
        .get("affectedSlideParts")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Some(PptxReceiptDispatchMeta {
        proposal_batch_id,
        diff_id,
        rel_path,
        resulting_revision,
        finalized,
        needs_self_heal,
        affected_slide_parts,
    })
}

struct InvokeActionXlsxDraftMeta {
    proposal_batch_id: String,
    diff_id: String,
    rel_path: String,
    resulting_revision: u64,
    full_reload_needed: bool,
}

/// WP-1.4b：从 `invoke_action` 返回 JSON 中提取 `workbook.set_layout` / `workbook.set_merge`
/// 产出的草稿提案回执，供统一落库 `pending_diffs`、推入 `diff_events` 与双广播前端刷新。
fn extract_invoke_action_xlsx_draft_receipt(raw_json: &str) -> Option<InvokeActionXlsxDraftMeta> {
    let val: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let data = val.get("data")?;
    let receipt = data.get("receipt")?;
    let draft_applied = receipt
        .get("draftApplied")
        .or_else(|| data.get("draftApplied"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !draft_applied {
        return None;
    }
    let proposal_batch_id = receipt.get("proposalBatchId")?.as_str()?.to_string();
    let diff_id = receipt.get("diffId")?.as_str()?.to_string();
    let rel_path = receipt.get("relPath")?.as_str()?.to_string();
    let resulting_revision = receipt
        .get("resultingRevision")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let full_reload_needed = data
        .get("fullReloadNeeded")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    Some(InvokeActionXlsxDraftMeta {
        proposal_batch_id,
        diff_id,
        rel_path,
        resulting_revision,
        full_reload_needed,
    })
}

/// B4（AG-WAVE8-DISPATCH-AUTONOMOUS-TRUTH-01）：解析 `invoke_action` 返回的 `ActionInvokeResult` JSON；
/// 若内层动作返回 `ok: false` 或 `outcomeKind` 为 `"denied"` / `"invalid_params"` / `"unavailable"`，
/// 提取结构化 `IpcError` 以同步反映到外层 `ToolExecutionOutcome` 与 `tool.lifecycle (ok=false)`，
/// 避免掩盖真实失败率统计（同时完整保留原 JSON 引导载荷返回给模型）。
fn inspect_invoke_action_inner_failure(raw_json: &str) -> Option<IpcError> {
    let parsed: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let inner_ok = parsed.get("ok").and_then(serde_json::Value::as_bool);
    let outcome_kind = parsed
        .get("outcomeKind")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let failed = inner_ok == Some(false)
        || matches!(outcome_kind, "denied" | "invalid_params" | "unavailable");
    if !failed {
        return None;
    }
    if let Some(err_obj) = parsed.get("error").and_then(serde_json::Value::as_object) {
        if let Some(code) = err_obj
            .get("code")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let message = err_obj
                .get("message")
                .and_then(serde_json::Value::as_str)
                .unwrap_or(code);
            let retriable = err_obj
                .get("retriable")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(outcome_kind == "unavailable");
            let reauth_required = err_obj
                .get("reauth_required")
                .or_else(|| err_obj.get("reauthRequired"))
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            return Some(IpcError::new(code, message, retriable, reauth_required));
        }
    }
    let fallback_code = match outcome_kind {
        "denied" => "ACTION_DENIED",
        "invalid_params" => "ACTION_INVALID_PARAMS",
        "unavailable" => "ACTION_UNAVAILABLE",
        "diff_proposed" => "ACTION_REQUIRES_DIFF_EDIT",
        "decision_parked" => "ACTION_DECISION_REQUIRED",
        _ => "ACTION_EXECUTION_FAILED",
    };
    let action_id = parsed
        .get("actionId")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("unknown");
    Some(IpcError::new(
        fallback_code,
        &format!("invoke_action({action_id}) 返回失败（outcomeKind={outcome_kind}）"),
        outcome_kind == "unavailable",
        false,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::blocks::{AgentReadContext, OpenDocSnapshot};
    use crate::ag::tool_registry::AgentPermissionLevel;
    use serde_json::json;

    // covers: BR-AG-STATE-002
    #[test]
    fn autonomous_create_document_auto_executes_with_operation_items_and_guards_dirty_delete() {
        let dir = std::env::temp_dir().join(format!(
            "binder_autonomous_plan_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let dirty_snap = OpenDocSnapshot {
            rel_path: "drafts/dirty.md".to_string(),
            source: "active_editor".to_string(),
            edit_format: "markdown".to_string(),
            content_format: "markdown".to_string(),
            content: "# Unsaved".to_string(),
            dirty: true,
            baseline: None,
            session_version: 2,
            content_hash: "h2".to_string(),
            captured_at: 1_700_000_000_000,
            block_snapshots: vec![],
            table_snapshots: vec![],
            image_snapshots: vec![],
            page_setup: None,
        };
        let read_ctx = AgentReadContext::new(&dir, vec![dirty_snap]).unwrap();

        // 1. 真实 workspace/routes.rs 序列化结构使用 operation_items：自主模式 create_document 必须免确认放行
        let create_plan = json!({
            "plan": {
                "plan_id": "plan_create_1",
                "operation_items": [
                    {
                        "item_id": "item_1",
                        "seq": 1,
                        "kind": "create_document",
                        "source_rel_path": null,
                        "target_rel_path": "reports/q4.docx",
                        "resource_kind": "file",
                        "recursive": false
                    }
                ]
            }
        });
        assert!(
            can_auto_execute_workspace_plan(
                AgentPermissionLevel::Autonomous,
                "plan_workspace_operation",
                &create_plan,
                false,
                &read_ctx,
            ),
            "自主模式下 operation_items=[create_document] 必须免确认自动执行"
        );
        // 标准档仍需人工确认
        assert!(!can_auto_execute_workspace_plan(
            AgentPermissionLevel::Standard,
            "plan_workspace_operation",
            &create_plan,
            false,
            &read_ctx,
        ));

        // 2. 兼容历史 items 字段
        let legacy_create = json!({
            "plan": {
                "plan_id": "plan_create_legacy",
                "items": [{ "kind": "create_document", "target_path": "notes/a.md" }]
            }
        });
        assert!(can_auto_execute_workspace_plan(
            AgentPermissionLevel::Autonomous,
            "plan_workspace_operation",
            &legacy_create,
            false,
            &read_ctx,
        ));

        // 3. 删除操作未显式授权时必须停等确认；命中未保存脏文档（source_rel_path）即使显式授权也必须停等确认
        let delete_clean = json!({
            "plan": {
                "plan_id": "plan_del_clean",
                "operation_items": [{ "kind": "delete_resource", "source_rel_path": "old.md" }]
            }
        });
        assert!(!can_auto_execute_workspace_plan(
            AgentPermissionLevel::Autonomous,
            "plan_workspace_operation",
            &delete_clean,
            false,
            &read_ctx,
        ));
        assert!(can_auto_execute_workspace_plan(
            AgentPermissionLevel::Autonomous,
            "plan_workspace_operation",
            &delete_clean,
            true,
            &read_ctx,
        ));

        let delete_dirty = json!({
            "plan": {
                "plan_id": "plan_del_dirty",
                "operation_items": [{ "kind": "delete_resource", "source_rel_path": "drafts/dirty.md" }]
            }
        });
        assert!(!can_auto_execute_workspace_plan(
            AgentPermissionLevel::Autonomous,
            "plan_workspace_operation",
            &delete_dirty,
            true,
            &read_ctx,
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-OBS-002
    #[test]
    fn invoke_action_inner_failure_or_denied_maps_to_outer_failure() {
        let denied_res = crate::action_engine::spec::ActionInvokeResult {
            action_id: "doc.compare".to_string(),
            ok: false,
            outcome_kind: crate::action_engine::spec::ActionOutcomeKind::Denied,
            payload: Some(json!({ "policyBranch": "denied" })),
            error: Some(IpcError::new(
                "ACTION_PATH_OUT_OF_WORKSPACE",
                "路径越出工作区边界",
                false,
                false,
            )),
        };
        let denied_json = serde_json::to_string(&denied_res).unwrap();
        let err = inspect_invoke_action_inner_failure(&denied_json)
            .expect("ok=false / outcomeKind=denied 必须映射到外层失败");
        assert_eq!(err.code, "ACTION_PATH_OUT_OF_WORKSPACE");

        let denied_no_error_obj = json!({
            "actionId": "ui.modal.open",
            "ok": true,
            "outcomeKind": "denied"
        })
        .to_string();
        let fallback_err = inspect_invoke_action_inner_failure(&denied_no_error_obj)
            .expect("outcomeKind=denied 即使无 error 对象也必须判失败");
        assert_eq!(fallback_err.code, "ACTION_DENIED");

        let ok_json = json!({
            "actionId": "doc.compare",
            "ok": true,
            "outcomeKind": "executed",
            "payload": { "hunks": [] }
        })
        .to_string();
        assert!(inspect_invoke_action_inner_failure(&ok_json).is_none());

        let draft_json = serde_json::json!({
            "actionId": "workbook.set_layout",
            "outcomeKind": "executed",
            "ok": true,
            "data": {
                "relPath": "budget.xlsx",
                "draftApplied": true,
                "fullReloadNeeded": true,
                "receipt": {
                    "proposalBatchId": "xplan-layout-1",
                    "diffId": "xplan-layout-1",
                    "relPath": "budget.xlsx",
                    "resultingRevision": 4,
                    "draftApplied": true
                }
            }
        })
        .to_string();
        let meta = extract_invoke_action_xlsx_draft_receipt(&draft_json)
            .expect("workbook.set_layout 草稿回执应被提取以推送 diff_events 与前端刷新");
        assert_eq!(meta.proposal_batch_id, "xplan-layout-1");
        assert_eq!(meta.diff_id, "xplan-layout-1");
        assert_eq!(meta.rel_path, "budget.xlsx");
        assert_eq!(meta.resulting_revision, 4);
        assert!(meta.full_reload_needed);
        assert!(extract_invoke_action_xlsx_draft_receipt(&ok_json).is_none());

        let pptx_stream_json = serde_json::json!({
            "proposalBatchId": null,
            "diffId": null,
            "relPath": "deck.pptx",
            "resultingRevision": 2,
            "draftApplied": true,
            "finalized": false,
            "affectedSlideParts": ["ppt/slides/slide1.xml"],
            "needsSelfHeal": false
        })
        .to_string();
        let pm = extract_pptx_receipt_dispatch_meta(&pptx_stream_json)
            .expect("PPTX 流式批次草稿回执应被解析");
        assert!(!pm.finalized);
        assert_eq!(pm.rel_path, "deck.pptx");
        assert_eq!(pm.resulting_revision, 2);
        assert_eq!(pm.affected_slide_parts, vec!["ppt/slides/slide1.xml"]);

        let pptx_fin_json = serde_json::json!({
            "proposalBatchId": "pbatch-1",
            "diffId": "pdiff-1",
            "relPath": "deck.pptx",
            "resultingRevision": 3,
            "draftApplied": true,
            "finalized": true,
            "affectedSlideParts": ["ppt/slides/slide2.xml"],
            "hostDiagnostics": { "errorCount": 1, "warningCount": 0, "diagnostics": [] },
            "needsSelfHeal": false
        })
        .to_string();
        let pf = extract_pptx_receipt_dispatch_meta(&pptx_fin_json)
            .expect("PPTX 封口回执应被解析并识别 hostDiagnostics.errorCount 触发自愈");
        assert!(pf.finalized);
        assert!(pf.needs_self_heal);
        assert_eq!(pf.diff_id.as_deref(), Some("pdiff-1"));
    }
}
