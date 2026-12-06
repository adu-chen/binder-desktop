//! AgentTurn 的模型续轮、CapabilityGrant 校验、工具执行、结果注入与终态结算。

use super::prompt_runtime::{
    build_prompt_audit_record, is_current_doc_read_tool, prompt_audit_enabled,
    provider_messages_for_model, FinalPromptAuditLog,
};
use super::task_runtime::{edit_intent_has_terminal_tool_result, settle_optional_task_run};
use super::turn_control::{
    bind_agent_turn_task_run, install_agent_turn_abort_handle, park_agent_turn_for_clarification,
    park_agent_turn_for_decision, release_failed_parked_turn, AgentTurnRuntimeCheckpoint,
};
use super::turn_events::{
    emit_ag01, emit_ag02, emit_ag_turn_denied, emit_ag_turn_done, emit_ag_turn_error_from,
    settle_and_emit_ag_turn_error, settle_and_emit_ag_turn_error_from, sm_error, TurnEventEmitter,
};
use super::turn_proposal_projection::patch_tool_result_next_base;
#[cfg(test)]
use super::turn_proposal_projection::{extract_last_proposal_anchor, proposal_result_projection};
use super::turn_tool_dispatch::{execute_tool_call, ToolExecutionFacts};
use crate::ag;
use crate::ipc::{AgTurnEvent, AgTurnEventPayload, IpcError};
use crate::{ent, AppState};
use std::collections::BTreeSet;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

// A protocol repair must never turn an already issued non-read operation into a new call.
// A matching runtime rejection proves the call never crossed the execution boundary.
// Missing/conflicting receipts and any actual/unknown non-read effect stay conservative.
#[path = "turn_loop_budget.rs"]
mod budget;
#[path = "turn_loop_provider.rs"]
mod provider;
#[path = "turn_loop_batch.rs"]
mod batch;
#[path = "turn_core_adapter.rs"]
pub(super) mod core_adapter;
use budget::{runtime_context_fingerprint, shrink_session_history_if_exceeded};
#[cfg(test)]
use budget::prune_old_tool_results_if_needed;
#[cfg(test)]
use provider::{await_retry_backoff, compute_retry_backoff_ms, stream_length_truncation, stream_timeout_is_retryable};

fn correction_final_only(_messages: &[serde_json::Value], _scope: (&str, &str, &str)) -> bool {
    // V2 层 B 修复 (B-3): 不因历史已有非只读调用而在参数 JSON 写坏时一刀切冻结全部工具；
    // 允许模型收到具体报错后拆小批次重试，避免 tools=0 击穿 KV-Cache。
    false
}

fn has_non_read_calls(messages: &[serde_json::Value], scope: (&str, &str, &str)) -> bool {
    messages.iter().any(|message| {
        message
            .get("tool_calls")
            .and_then(|v| v.as_array())
            .is_some_and(|calls| {
                calls.iter().any(|call| {
                    let name = call
                        .pointer("/function/name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    !ag::tool_registry::lookup(name).is_some_and(|tool| {
                        tool.permission == ag::tool_registry::ToolPermission::ReadOnly
                    }) && !rejected_before_execution(messages, call, name, scope)
                })
            })
    })
}

fn rejected_before_execution(
    messages: &[serde_json::Value],
    call: &serde_json::Value,
    name: &str,
    scope: (&str, &str, &str),
) -> bool {
    let Some(id) = call["id"].as_str().filter(|id| !id.is_empty()) else {
        return false;
    };
    let mut replies = messages
        .iter()
        .filter(|m| m["role"] == "tool" && m["tool_call_id"] == id);
    let Some(reply) = replies.next() else {
        return false;
    };
    if replies.next().is_some() {
        return false;
    }
    let receipt = reply["content"]
        .as_str()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        .and_then(|mut v| v.get_mut("executionReceipt").map(serde_json::Value::take))
        .and_then(|v| serde_json::from_value::<crate::types::ToolCallReceiptV1>(v).ok());
    receipt.is_some_and(|r| {
        r.identity.tool_call_id == id
            && r.identity.tool_name == name
            && r.identity.workspace_id == scope.0
            && r.identity.session_id == scope.1
            && r.identity.turn_id == scope.2
            && r.execution_status == crate::types::ToolCallExecutionStatus::Rejected
            && r.completion_status == crate::types::ToolCallCompletionStatus::Blocked
            && r.effect_status == crate::types::ToolCallEffectStatus::NotStarted
            && r.next_action == crate::types::ToolCallNextAction::RespondBlocked
            && r.failure.is_some()
            && r.references.is_empty()
            && r.evidence_ids.is_empty()
    })
}

fn checkpoint_after_read_clarification(
    messages: &mut Vec<serde_json::Value>,
    scope: (&str, &str, &str),
) {
    // Parking cannot execute anything. A validated user clarification may choose a new
    // read scope on resume. Never release a guard protecting any prior non-read operation
    // (including uncertain/rejected receipts).
    let read_guard = messages.iter().any(|message| {
        matches!(message["role"].as_str(), Some("system" | "user"))
            && message["layer"] == "read_failure_final_only"
    });
    if read_guard && !has_non_read_calls(messages, scope) {
        messages.retain(|message| {
            !(matches!(message["role"].as_str(), Some("system" | "user"))
                && matches!(
                    message["layer"].as_str(),
                    Some("read_failure_final_only" | "protocol_correction_final_only")
                ))
        });
    }
}

#[cfg(test)]
fn correction_instruction(final_only: bool) -> serde_json::Value {
    correction_instruction_for_protocol(final_only, ag::model_output::BATCH_TOOL_PROTOCOL)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-004-DATA-AG-AG-TURN-062
 * type:     DATA
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-004
 * boundary: in=RejectionKindAndFrozenTransportProtocol | out=ProtocolCorrectionSystemMessage | does_not=grantToolsReplayOperationsOrChangeBudget | consumer=BR-AG-DATA-004
 */
fn correction_instruction_for_protocol(final_only: bool, protocol: &str) -> serde_json::Value {
    serde_json::json!({
        "role":"user",
        "layer": if final_only { "protocol_correction_final_only" } else { "protocol_correction" },
        "content": if final_only {
            if protocol == ag::model_output::BATCH_TOOL_PROTOCOL {
                "上一响应的控制封套或工具参数被拒绝。受拒调用未执行，其他调用的事实以已有回执为准。工具权限已冻结，禁止重新提交工具或重放操作。只重新输出合法 final 或 clarify 控制封套及回答；只能陈述既有回执支持的事实。"
            } else {
                "[RUNTIME DIRECTIVE] 上一响应的工具参数被拒绝且工具权限已冻结，受拒调用未执行，禁止重新提交工具或重放操作。请直接用自然语言如实说明已有回执支持的事实，严禁输出任何控制标签或 JSON 封套。"
            }
        } else if protocol == ag::model_output::BATCH_TOOL_PROTOCOL {
            "上一响应的控制封套或工具参数被拒绝。受拒调用未执行，其他调用的事实以已有回执为准。直接回答/澄清（包括工具失败、受阻或解释错误）都须先输出合法final/clarify控制封套，再输出正文；不得以Markdown标题开头。修正未执行参数可用新调用ID提交一次binder_tool_batch，参数含唯一control及calls[{toolName,params}]，业务params不重复控制；不能增加范围或重放已执行/效果未知操作。不要输出代码围栏或前置说明。"
        } else {
            "[RUNTIME DIRECTIVE] 上一响应的工具调用参数被拒绝。受拒调用未执行，其他调用的事实以已有回执为准。修正未执行参数时请直接调用本轮授权的原生业务工具，只传入工具 schema 定义的业务参数（严禁附带控制标签或多余封套）；多项仅限独立只读，计划、提案和裁决须单项提交；不能增加范围或重放已执行/效果未知操作。若无需调用工具，直接用自然语言作答。"
        }
    })
}

#[cfg(test)]
fn response_correction_instruction(final_only: bool, rejection_kind: &str) -> serde_json::Value {
    response_correction_instruction_for_protocol(
        final_only,
        rejection_kind,
        ag::model_output::BATCH_TOOL_PROTOCOL,
    )
}

fn response_correction_instruction_for_protocol(
    final_only: bool,
    rejection_kind: &str,
    protocol: &str,
) -> serde_json::Value {
    let mut instruction = correction_instruction_for_protocol(final_only, protocol);
    let detail = match rejection_kind {
        "text_tool_action" if final_only => "本次实际错误：没有原生工具调用，模型却把工具动作写进了文本；该文本未触发工具。当前工具权限已冻结，只能如实说明未执行和已有回执，不能重放操作。",
        "text_tool_action" if protocol == ag::model_output::BATCH_TOOL_PROTOCOL => "本次实际错误：没有原生工具调用，模型却把nextAction=tool写进了文本；该文本未触发工具。若仍需工具，下一响应必须调用API原生函数binder_tool_batch，把control.nextAction=tool和calls放在函数arguments内；不要在content中打印工具JSON、控制标签或供应商内部工具标记。若无需工具则以合法final/clarify文本封套如实说明未执行。",
        "text_tool_action" => "本次实际错误：没有原生工具调用，模型却把工具调用写进了文本；该文本未触发工具。若仍需工具，下一响应请直接通过 API 原生 function call 调用本轮授权的业务工具，不要在正文中打印工具 JSON 或控制标签；无需工具则直接用自然语言说明。",
        "control_incomplete" => "本次实际错误：文本控制封套未以精确的</binder-turn-control>结束，正文未展示。请完整输出一个final或clarify控制封套，再输出正文；不要输出伪工具标记。",
        "control_missing" => "本次实际错误：文本回答没有以<binder-turn-control>开始，正文未展示。直接回答或澄清时须先输出合法final/clarify控制封套。",
        _ => "本次实际错误：响应格式无效，正文未展示。请按本轮协议重新输出，不要重复无效结构。",
    };
    let base = instruction["content"].as_str().unwrap_or_default();
    instruction["content"] = serde_json::json!(format!("{detail}\n{base}"));
    instruction
}

fn repeated_read_failure(
    seen: &mut BTreeSet<String>,
    tool_name: &str,
    params: &serde_json::Value,
    failure_code: &str,
) -> bool {
    let params_fingerprint =
        ag::context::sha256_text(&serde_json::to_string(params).unwrap_or_default());
    let signature = format!("{tool_name}:{failure_code}:{params_fingerprint}");
    !seen.insert(signature)
}

fn apply_model_control(
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    current: &ag::context::IntentResultV2,
    control: &ag::model_output::ModelTurnControl,
) -> Result<ag::context::IntentResultV2, IpcError> {
    let source_event_seq = emitter
        .record_internal(
            "model_semantics_received",
            serde_json::json!({
                "nextAction": control.next_action,
                "intentType": control.intent.intent_type,
            }),
        )?
        .ok_or_else(|| {
            IpcError::new(
                "AG_TURN_ALREADY_TERMINAL",
                "模型语义到达时 AgentTurn 已终结",
                false,
                false,
            )
        })?;
    let next = control.intent_result(current.revision + 1, source_event_seq);
    emitter.emit(
        latch,
        AgTurnEventPayload::IntentUpdated {
            revision: next.revision,
            projection: serde_json::to_value(&next).map_err(|error| {
                IpcError::new(
                    "AG_MODEL_CONTROL_INVALID",
                    &format!("IntentResultV2 无法投影：{error}"),
                    false,
                    false,
                )
            })?,
        },
    )?;
    emitter.emit(
        latch,
        AgTurnEventPayload::RouteUpdated {
            revision: next.revision,
            summary: control.route.summary.clone(),
            steps: control
                .route
                .steps
                .iter()
                .cloned()
                .map(serde_json::Value::String)
                .collect(),
        },
    )?;
    Ok(next)
}

/// 内容提案执行前确保稳定 TaskRun：没有任务身份就不能生成 diff/checkpoint。
/// 纯读/聊天不建；已有任务直接复用；新建失败则拒绝本次写入。
fn ensure_task_run_for_content_proposal(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    session_id: &str,
    workspace_id: &str,
    turn_id: &str,
    explicit_edit_target_set: &ag::target_set::ExplicitEditTargetSet,
    task_run_id: &mut Option<String>,
) -> Result<(), IpcError> {
    if task_run_id.is_some() {
        return Ok(());
    }
    let created = {
        let conn = state.db.lock().map_err(|_| {
            IpcError::new(
                "WS_DB_BUSY",
                "数据库连接繁忙，无法建立任务身份",
                true,
                false,
            )
        })?;
        let created =
            ag::task::begin_turn(&conn, workspace_id, session_id, Some("内容提案与后续批次"))
                .map_err(|error| {
                    IpcError::new(
                        "AG_TASK_PROJECTION_FAILED",
                        &error.to_string(),
                        false,
                        false,
                    )
                })?;
        ag::task::link_turn(&conn, turn_id, &created)
            .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))?;
        ag::target_set::persist_for_task_run(&conn, &created, explicit_edit_target_set)
            .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))?;
        created
    };
    bind_agent_turn_task_run(state, session_id, turn_id, &created)?;
    emitter.record_internal(
        "task_projected",
        serde_json::json!({
            "taskRunId": &created,
            "goal": "内容提案与后续批次",
            "reason": "content_proposal",
        }),
    )?;
    *task_run_id = Some(created);
    Ok(())
}

fn ensure_route_task_projection(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    session_id: &str,
    workspace_id: &str,
    turn_id: &str,
    explicit_edit_target_set: &ag::target_set::ExplicitEditTargetSet,
    task_run_id: &mut Option<String>,
    control: &ag::model_output::ModelTurnControl,
) -> Result<(), IpcError> {
    if task_run_id.is_some()
        || !ag::task::route_requires_task_projection(
            &control.route.steps,
            &control.intent.confirmation_points,
            &explicit_edit_target_set.paths(),
        )
    {
        return Ok(());
    }
    let created = {
        let conn = state.db.lock().map_err(|_| {
            IpcError::new(
                "WS_DB_BUSY",
                "数据库连接繁忙，无法建立任务投影身份",
                true,
                false,
            )
        })?;
        let created = ag::task::begin_for_model_route(
            &conn,
            workspace_id,
            session_id,
            &control.intent.goal,
            &control.route.steps,
            &control.intent.confirmation_points,
            &explicit_edit_target_set.paths(),
        )
        .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))?
        .ok_or_else(|| {
            IpcError::new(
                "AG_TASK_PROJECTION_DRIFT",
                "复杂路线判据与 TaskRun 创建边界不一致",
                false,
                false,
            )
        })?;
        ag::task::link_turn(&conn, turn_id, &created)
            .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))?;
        *task_run_id = Some(created.clone());
        ag::target_set::persist_for_task_run(&conn, &created, explicit_edit_target_set)
            .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))?;
        created
    };
    bind_agent_turn_task_run(state, session_id, turn_id, &created)?;
    emitter.record_internal(
        "task_projected",
        serde_json::json!({
            "taskRunId": &created,
            "goal": &control.intent.goal,
            "reason": "complex_route",
        }),
    )?;
    Ok(())
}

#[allow(dead_code)]
fn terminal_tool_is_missing(
    required_terminal_tool: Option<&str>,
    proposed_diff: bool,
    edit_blocked_reported: bool,
) -> bool {
    match required_terminal_tool {
        Some("propose_edit") => {
            !edit_intent_has_terminal_tool_result(proposed_diff, edit_blocked_reported)
        }
        // 成功的资源计划会在 DecisionRequest 事件分支提前结束；仍在模型循环中即尚未满足。
        Some("plan_workspace_operation") => true,
        _ => false,
    }
}

#[allow(dead_code)]
fn required_terminal_tool_error(
    required_terminal_tool: Option<&str>,
    any_tool_called: bool,
) -> IpcError {
    if required_terminal_tool == Some("plan_workspace_operation") {
        return IpcError::new(
            "AG_WORKSPACE_PLAN_TOOL_REQUIRED",
            "本轮是工作区资源请求，但工具循环结束前未生成 WorkspaceOperationPlan；请调用 plan_workspace_operation 生成待确认计划。工作区没有被修改。",
            true,
            false,
        );
    }
    IpcError::new(
        "AG_EDIT_TOOL_REQUIRED",
        if any_tool_called {
            "本轮是编辑请求，模型读取了文档但未生成修改建议；请基于已读内容直接调用 propose_edit 生成 DiffCard，或明确说明为何无法修改。文档没有被修改。"
        } else {
            "本轮是编辑请求，但模型未调用任何工具；请直接调用 propose_edit 生成修改建议（可先调用 read_doc/list_blocks 读取目标内容，再在同一轮继续调用 propose_edit）。文档没有被修改，请重试。"
        },
        true,
        false,
    )
}

fn requested_report_scope(
    intent: &ag::context::IntentResultV2,
    active_doc_path: Option<&str>,
) -> Vec<String> {
    let mut scope = BTreeSet::new();
    for candidate in &intent.target_candidates {
        if let Some(path) = candidate.rel_path.as_deref() {
            scope.insert(path.to_string());
        } else if matches!(candidate.kind.as_str(), "current_document" | "selection") {
            if let Some(path) = active_doc_path {
                scope.insert(path.to_string());
            }
        } else if candidate.kind == "workspace" {
            scope.insert(".".to_string());
        }
    }
    if scope.is_empty() {
        scope.insert(active_doc_path.unwrap_or(".").to_string());
    }
    scope.into_iter().collect()
}

/// Channel/补流只公开工具身份、目标路径和参数键，不复制查询正文、文档块或修改载荷。
fn safe_tool_params(params: &serde_json::Value) -> serde_json::Value {
    let Some(object) = params.as_object() else {
        return serde_json::json!({});
    };
    let mut keys = object.keys().cloned().collect::<Vec<_>>();
    keys.sort();
    let rel_path = object
        .get("relPath")
        .or_else(|| object.get("path"))
        .and_then(|value| value.as_str());
    serde_json::json!({
        "parameterKeys": keys,
        "relPath": rel_path,
    })
}

// Diagnostic overlaps are observations, not proof that the model used a source or that a path is authorized.
fn target_source_overlaps(
    value: &str,
    initial_user_input: &str,
    history: &[ag::context::HistTurn],
    model_messages: &[serde_json::Value],
    active_doc_path: Option<&str>,
    references: &[ag::context::PromptDataEnvelopeV1],
    continuation: &[serde_json::Value],
) -> serde_json::Value {
    serde_json::json!({
        "initialUserInput": initial_user_input.contains(value),
        "followupUserInput": continuation.iter().any(|item| {
            item.get("role").and_then(serde_json::Value::as_str) == Some("user")
                && item.get("content").and_then(serde_json::Value::as_str)
                    .is_some_and(|content| content.contains(value))
        }),
        "sameSessionHistorySubmitted": history.iter().any(|item| item.content.contains(value)),
        "sameSessionHistoryVisible": model_messages.iter().any(|item| {
            matches!(item.get("layer").and_then(serde_json::Value::as_str), Some("history" | "cross_doc_history"))
                && item.get("content").and_then(serde_json::Value::as_str)
                    .is_some_and(|content| content.contains(value))
        }),
        "activeTarget": active_doc_path == Some(value),
        "explicitReference": references.iter().any(|item| item.source_id.contains(value) || item.payload.contains(value)),
        "priorToolResult": continuation.iter().any(|item| {
            item.get("role").and_then(serde_json::Value::as_str) == Some("tool")
                && item.get("content").and_then(serde_json::Value::as_str)
                    .is_some_and(|content| content.contains(value))
        }),
    })
}

fn target_candidate_observation(
    intent: &ag::context::IntentResultV2,
    current_input: &str,
    history: &[ag::context::HistTurn],
    model_messages: &[serde_json::Value],
    active_doc_path: Option<&str>,
    references: &[ag::context::PromptDataEnvelopeV1],
    continuation: &[serde_json::Value],
) -> serde_json::Value {
    serde_json::json!({
        "revision": intent.revision,
        "ambiguity": intent.ambiguity,
        "candidates": intent.target_candidates.iter().map(|candidate| {
            serde_json::json!({
                "kind": candidate.kind,
                "hasPath": candidate.rel_path.is_some(),
                "pathHash": candidate.rel_path.as_deref().map(ag::context::sha256_text),
                "sourceOverlaps": candidate.rel_path.as_deref().map(|path| target_source_overlaps(
                    path, current_input, history, model_messages, active_doc_path, references, continuation,
                )),
            })
        }).collect::<Vec<_>>(),
    })
}

fn workspace_glob_query_observation(
    params: &serde_json::Value,
    current_input: &str,
    history: &[ag::context::HistTurn],
    model_messages: &[serde_json::Value],
    active_doc_path: Option<&str>,
    references: &[ag::context::PromptDataEnvelopeV1],
    continuation: &[serde_json::Value],
) -> serde_json::Value {
    let pattern = params.get("pattern").and_then(serde_json::Value::as_str);
    serde_json::json!({
        "hasPattern": pattern.is_some(),
        "patternHash": pattern.map(ag::context::sha256_text),
        "patternChars": pattern.map(|value| value.chars().count()),
        "patternShape": pattern.map(|value| if value.chars().any(|ch| matches!(ch, '*' | '?' | '[')) { "glob" } else { "exact" }),
        "sourceOverlaps": pattern.map(|value| target_source_overlaps(
            value, current_input, history, model_messages, active_doc_path, references, continuation,
        )),
    })
}

/// 模型继续推理仍接收本地完整结果；TurnEvent 安全投影只保存不会复制正文的执行摘要。
fn safe_tool_result(tool_name: &str, success: bool) -> String {
    if success {
        format!("{tool_name} 执行成功")
    } else {
        format!("{tool_name} 执行失败")
    }
}

fn safe_tool_receipt_summary(
    tool_name: &str,
    validation_allows_execution: bool,
    success: bool,
) -> String {
    if validation_allows_execution {
        safe_tool_result(tool_name, success)
    } else {
        format!("{tool_name} 请求受阻，工具未执行")
    }
}

/// 仅对零敏感内容的结构化前端交互卡片载荷（`invoke_action` 的 `interactiveCard` 与 `present_deliverables` 清单）
/// 透传安全 JSON 至前端 `ToolResult.result`，其余工具仍保持 `safe_tool_receipt_summary` 脱敏摘要。
fn safe_ui_card_result_payload(tool_name: &str, success: bool, raw_result: &str) -> Option<String> {
    if !success {
        return None;
    }
    match tool_name {
        "invoke_action" => {
            let parsed: serde_json::Value = serde_json::from_str(raw_result).ok()?;
            let card = parsed
                .pointer("/payload/interactiveCard")
                .or_else(|| parsed.get("interactiveCard"))
                .filter(|v| v.is_object())?;
            serde_json::to_string(&serde_json::json!({
                "interactiveCard": card,
            }))
            .ok()
        }
        "present_deliverables" => {
            let parsed: serde_json::Value = serde_json::from_str(raw_result).ok()?;
            if parsed.get("deliverables").is_some() || parsed.get("items").is_some() {
                Some(raw_result.to_string())
            } else {
                None
            }
        }
        _ => None,
    }
}

pub(super) fn tool_is_visible_in_manifest(tools: &serde_json::Value, tool_name: &str) -> bool {
    tools.as_array().is_some_and(|definitions| {
        definitions.iter().any(|definition| {
            definition["function"]["name"].as_str() == Some(tool_name)
                || (definition["function"]["name"].as_str()
                    == Some(ag::model_output::TOOL_BATCH_NAME)
                    && definition
                        .pointer("/function/parameters/properties/calls/items/oneOf")
                        .and_then(|v| v.as_array())
                        .is_some_and(|variants| {
                            variants.iter().any(|variant| {
                                variant
                                    .pointer("/properties/toolName/enum")
                                    .and_then(|v| v.as_array())
                                    .is_some_and(|names| {
                                        names.iter().any(|name| name.as_str() == Some(tool_name))
                                    })
                            })
                        }))
        })
    })
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-EFFECT-AG-AG-TOOL-038
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * term_ref: TERM-AG-002
 * boundary: in=CurrentToolLoopStateAndToolLoopEvent | out=TransitionValidatedToolLoopStateBroadcast | effect=SM-AG-02-state_changed | delegate=ag::tool::transition | does_not=broadcastUnregisteredTransitionOrSettleAgentTurn | consumer=BR-AG-STATE-002
 */
fn advance_tool_loop<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    turn_id: &str,
    state: &mut ag::tool::ToolLoopState,
    event: ag::tool::ToolLoopEvent,
) -> Result<ag::tool::ToolLoopState, IpcError> {
    let next = ag::tool::transition(*state, event).ok_or_else(|| {
        IpcError::new(
            "AG_TOOL_LOOP_STATE_INVALID",
            &format!("SM-AG-02 非法转移：{:?} + {:?}", state, event),
            false,
            false,
        )
    })?;
    *state = next;
    emit_ag02(app, turn_id, next);
    Ok(next)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-011-DATA-AG-AG-TOOL-062
 * type:     DATA
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-011
 * boundary: in=ValidatedToolCallBoundGrantCreatedPendingDiffIdsAndDecisionRequestId | out=ToolCallReceiptIdentityReceiptReferencesAndModelToolMessage | does_not=fabricateExecutionOutcomeEvidenceOrReferenceUncreatedProducts
 */
fn tool_call_receipt_identity(
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
    tool_call_id: &str,
    tool_name: &str,
    grant_id: &str,
) -> crate::types::ToolCallReceiptIdentityV1 {
    crate::types::ToolCallReceiptIdentityV1 {
        workspace_id: workspace_id.to_string(),
        session_id: session_id.to_string(),
        turn_id: turn_id.to_string(),
        tool_call_id: tool_call_id.to_string(),
        tool_name: tool_name.to_string(),
        capability_id: ag::tool_registry::lookup(tool_name)
            .map(|tool| tool.capability_id)
            .unwrap_or("unregistered")
            .into(),
        grant_id: grant_id.to_string(),
        attempt: 1,
    }
}

fn tool_result_references(
    pending_diff_ids: impl IntoIterator<Item = String>,
    decision_request_id: Option<&str>,
) -> Vec<crate::types::ToolCallReceiptReferenceV1> {
    let mut references = pending_diff_ids
        .into_iter()
        .map(|diff_id| crate::types::ToolCallReceiptReferenceV1 {
            kind: crate::types::ToolCallReceiptReferenceKind::PendingDiff,
            id: diff_id,
        })
        .collect::<Vec<_>>();
    if let Some(request_id) = decision_request_id {
        references.push(crate::types::ToolCallReceiptReferenceV1 {
            kind: crate::types::ToolCallReceiptReferenceKind::DecisionRequest,
            id: request_id.to_string(),
        });
    }
    references
}

fn model_tool_result_message(
    tool_call_id: &str,
    result: &str,
    evidence_ids: &[String],
    receipt: &crate::types::ToolCallReceiptV1,
) -> serde_json::Value {
    let content = serde_json::json!({
        "toolResult": serde_json::from_str::<serde_json::Value>(result)
            .unwrap_or_else(|_| serde_json::Value::String(result.to_string())),
        "evidenceIds": evidence_ids,
        "executionReceipt": receipt,
    })
    .to_string();
    serde_json::json!({
        "role": "tool",
        "tool_call_id": tool_call_id,
        "content": content,
    })
}

/**
 * @GOV
 * codes:    BR-AG-STATE-005-EFFECT-AG-AG-TURN-071
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-005
 * boundary: in=EvidenceBackedCompletionStatusAndStructureWarning | out=CompletionStageEventUserClosingChunkTaskRunOutcomeAndDoneTerminal | does_not=resetExecutionAllowanceReopenToolsOrMarkPartialCompletionAsCompleted
 */
fn completed_turn_stop_reason<'a>(
    completion: Option<&'a ag::model_output::ModelCompletion>,
    structure_warning: Option<&str>,
    stop_reason: &'a str,
) -> &'a str {
    if completion.is_none() && structure_warning.is_some() {
        "answer_incomplete"
    } else {
        completion
            .map(|completion| completion.status.as_str())
            .unwrap_or(stop_reason)
    }
}

fn completion_settles_as_failed(
    completion: Option<&ag::model_output::ModelCompletion>,
    side_effect_intent: &ag::context::SideEffectIntentV2,
) -> bool {
    completion.is_some_and(|completion| {
        completion.status == "blocked"
            || (completion.status == "report_only"
                && side_effect_intent != &ag::context::SideEffectIntentV2::None)
    })
}

#[allow(clippy::too_many_arguments)]
fn settle_completed_turn<R: tauri::Runtime>(
    state: &AppState,
    app: &tauri::AppHandle<R>,
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    turn_id: &str,
    task_run_id: Option<&str>,
    completion: Option<&ag::model_output::ModelCompletion>,
    side_effect_intent: &ag::context::SideEffectIntentV2,
    structure_warning: Option<&str>,
    stop_reason: &str,
    usage: Option<crate::ipc::TurnUsage>,
) -> Result<(), IpcError> {
    let final_stop_reason = completed_turn_stop_reason(completion, structure_warning, stop_reason);
    emitter.record_internal(
        "terminal_reason",
        serde_json::json!({
            "status": final_stop_reason,
            "claimedReasonCode": completion.and_then(|completion| completion.reason_code.clone()),
            "reasonSource": "model",
        }),
    )?;
    let preview_chunk_count = task_run_id
        .and_then(|task_run_id| {
            state
                .db
                .lock()
                .ok()
                .map(|conn| ag::task::preview_chunk_count(&conn, task_run_id))
        })
        .unwrap_or(0);
    emitter.record_internal(
        "turn_metrics",
        serde_json::json!({
            "stopReason": final_stop_reason,
            "previewChunkCount": preview_chunk_count,
        }),
    )?;
    if completion.is_some() {
        emitter.record_internal(
            "completion_stage",
            serde_json::json!({"completionStatus": final_stop_reason}),
        )?;
    }
    // Diff 裁决与预览回执只属于编辑器审阅层，不阻断或拖延 TaskRun 终态收敛；
    // 只有模型明确声明 partial（尚有未完成步骤）时才保持 Active 等待续跑。
    if let Ok(conn) = state.db.lock() {
        settle_optional_task_run(
            &conn,
            task_run_id,
            turn_id,
            if final_stop_reason == "partial" {
                ag::task::TurnOutcome::Partial
            } else if completion_settles_as_failed(completion, side_effect_intent) {
                ag::task::TurnOutcome::Failed
            } else {
                ag::task::TurnOutcome::Completed
            },
        );
    }
    emit_ag_turn_done(
        emitter,
        latch,
        app,
        turn_id,
        final_stop_reason,
        usage,
        ag::turn::TurnState::Finalizing,
    );
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-013-RB-AG-AG-TOOL-065
 * type:     RB
 * chain:    AG-TOOL, AG-TURN
 * rules:    BR-AG-DATA-013
 * boundary: in=GatewayRoundOutcomeStreamedModelControlAndContinuationGuards | out=ValidatedModelTurnControlOrIpcError | does_not=projectIntentCreateTaskRunOrExecuteToolBeforeValidation
 */
fn validate_round_response(
    round: &ent::gateway::RoundOutcome,
    decoder: &ag::model_output::ModelOutputDecoder,
    _workspace_plan_completed: bool,
    visible_output_chars: usize,
    _any_tool_called: bool,
    continuation_messages: &[serde_json::Value],
) -> Result<Option<ag::model_output::ModelTurnControl>, IpcError> {
    match round {
        ent::gateway::RoundOutcome::Done { .. } => decoder.clone().finish().and_then(|control| {
            // V2 副本拆门禁 #1: 不因终态意图与工具不匹配强判 Error，放行模型正常完结答复。
            if control.next_action == ag::model_output::ModelNextAction::Tool {
                return Err(IpcError::new(
                    "AG_MODEL_CONTROL_INVALID",
                    "tool 动作缺少原生工具调用",
                    true,
                    false,
                ));
            }
            if control.next_action == ag::model_output::ModelNextAction::Final
                && visible_output_chars == 0
            {
                return Err(IpcError::new(
                    "AG_MODEL_FINAL_EMPTY",
                    "final 缺少可见回答",
                    true,
                    false,
                ));
            }
            Ok(Some(control))
        }),
        ent::gateway::RoundOutcome::ToolCalls(..) => {
            if super::turn_prompt::final_only_continuation(continuation_messages) {
                Err(IpcError::new(
                    "AG_MODEL_CONTROL_INVALID",
                    "结果纠错禁止重新提交工具；请依据已保留回执回答或澄清",
                    true,
                    false,
                ))
            } else {
                decoder.clone().finish_optional()
            }
        }
        ent::gateway::RoundOutcome::Failed(_) => Ok(None),
    }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-RB-AG-AG-TOOL-064
 * type:     RB
 * chain:    AG-TOOL, AG-TURN
 * rules:    BR-SYS-STATE-008
 * term_ref: TERM-AG-012, TERM-AG-015
 * boundary: in=ValidatedModelControlObservationFactsAndExplicitEditTargetSet | out=IntentUpdatedRouteUpdatedTargetCandidateObservationAndOptionalTaskRunProjection | consumer=BR-SYS-STATE-008 | does_not=treatModelControlAsAuthorizationOrCreateTaskRunForSimpleTurn
 */
#[allow(clippy::too_many_arguments)]
fn apply_control_and_observe(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    session_id: &str,
    workspace_id: &str,
    turn_id: &str,
    explicit_edit_target_set: &ag::target_set::ExplicitEditTargetSet,
    task_run_id: &mut Option<String>,
    intent_result: &mut ag::context::IntentResultV2,
    control: &ag::model_output::ModelTurnControl,
    raw_prompt: &str,
    history: &[ag::context::HistTurn],
    messages: &[serde_json::Value],
    active_doc_path: Option<&str>,
    references: &[ag::context::PromptDataEnvelopeV1],
    continuation_messages: &[serde_json::Value],
) -> Result<(), IpcError> {
    *intent_result = apply_model_control(emitter, latch, intent_result, control)?;
    emitter.record_internal(
        "target_candidate_observed",
        target_candidate_observation(
            intent_result,
            raw_prompt,
            history,
            messages,
            active_doc_path,
            references,
            continuation_messages,
        ),
    )?;
    ensure_route_task_projection(
        state,
        emitter,
        session_id,
        workspace_id,
        turn_id,
        explicit_edit_target_set,
        task_run_id,
        control,
    )
}

/**
 * @GOV
 * codes:    BR-AG-OBS-001-EFFECT-AG-AG-TURN-072
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-OBS-001
 * term_ref: TERM-AG-021, TERM-AG-023
 * boundary: in=IntentResultVisibleAnswerEvidenceLedgerAndModelFindings | out=ProjectReportTurnEventOrSkipForToolFreeAnswer | effect=DB-rebuild_evidence_ledger | does_not=acceptModelClaimedCoverageOrTreatProjectReportAsCompletionGate | consumer=BR-AG-OBS-001
 */
#[allow(clippy::too_many_arguments)]
fn emit_project_report(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    workspace_id: &str,
    turn_id: &str,
    intent: &ag::context::IntentResultV2,
    active_doc_path: Option<&str>,
    findings: &[ag::model_output::ModelFinalFindingV2],
    any_tool_called: bool,
) -> Result<bool, IpcError> {
    // 直接回答且没有工具或证据结论时，不把打开资源的 session_metadata
    // 强行包装成项目调查报告；专业事实仍保留在 EvidenceLedger 中。
    if intent.intent_type == ag::context::IntentTypeV2::Answer
        && !any_tool_called
        && findings.is_empty()
    {
        return Ok(true);
    }
    let evidence_ledger = {
        let conn = state.db.lock().map_err(|_| {
            IpcError::new(
                "WS_DB_BUSY",
                "数据库连接繁忙，无法派生 ProjectReport",
                true,
                false,
            )
        })?;
        super::turn_events::rebuild_evidence_ledger(&conn, workspace_id, turn_id)?
    };
    let project_report = ag::tool_exec::derive_project_report(
        turn_id,
        requested_report_scope(intent, active_doc_path),
        &evidence_ledger,
        findings,
    );
    emitter.emit(
        latch,
        AgTurnEventPayload::ProjectReport {
            report: project_report,
        },
    )
}

/// 记录一次 ToolCall 的结果、证据与回执，并把同一回执回注模型。
/// 规则由 BR-AG-DATA-011（回执/回注）、BR-AG-OBS-001（证据账本）与
/// BR-AG-STATE-002（ToolResult 事实）的既有块承接；本函数不新增授权、终态或错误分类判断。
struct ToolResultFacts<'a> {
    workspace_id: &'a str,
    turn_id: &'a str,
    tool_call_id: &'a str,
    tool_name: &'a str,
    params: &'a serde_json::Value,
    read_ctx: &'a ag::blocks::AgentReadContext,
    result: &'a str,
    success: bool,
    validation_allows_execution: bool,
    execution_failure: Option<&'a IpcError>,
    context_failure_summary: Option<String>,
    identity: &'a crate::types::ToolCallReceiptIdentityV1,
    diff_events: &'a [(String, u32, u32, String, String)],
    decision: Option<&'a crate::types::DecisionRequestV1>,
    repeated_read_failure: bool,
    control_error: bool,
    task_run_id: Option<&'a str>,
}

/**
 * @GOV
 * codes:    BR-AG-DATA-011-EFFECT-AG-AG-TOOL-070
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-011
 * boundary: in=ExecutedToolCallResultEvidenceAndReceipt | out=ToolResultEventEvidenceLedgerItemsDiffProposedEventsAndModelToolMessage | delegate=tool_call_receipt_identity,tool_result_references,model_tool_result_message | consumer=BR-AG-DATA-011 | does_not=fabricateEvidenceOrEmitSecondTerminal
 */
fn record_tool_result(
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    facts: ToolResultFacts<'_>,
    messages: &mut Vec<serde_json::Value>,
    continuation_messages: &mut Vec<serde_json::Value>,
) -> Result<bool, IpcError> {
    let pending_evidence = if facts.success {
        ag::tool_exec::successful_tool_evidence(
            facts.read_ctx,
            facts.tool_name,
            facts.params,
            facts.result,
        )
    } else {
        Vec::new()
    };
    let evidence_ids = ag::tool_exec::evidence_ids(
        facts.workspace_id,
        facts.turn_id,
        facts.tool_call_id,
        &pending_evidence,
    );
    let is_dry_run = facts
        .params
        .get("dryRun")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let execution_receipt = ag::tool_exec::tool_call_receipt_with_dry_run(
        facts.identity.clone(),
        facts.validation_allows_execution,
        facts.success,
        facts.execution_failure,
        tool_result_references(
            facts
                .diff_events
                .iter()
                .map(|(_, _, _, diff_id, _)| diff_id.clone()),
            facts.decision.map(|decision| decision.request_id.as_str()),
        ),
        evidence_ids.clone(),
        is_dry_run,
    );
    let tool_result_event = emitter.emit_recorded(
        latch,
        AgTurnEventPayload::ToolResult {
            tool_call_id: facts.tool_call_id.to_string(),
            tool_name: facts.tool_name.to_string(),
            result: facts
                .context_failure_summary
                .or_else(|| safe_ui_card_result_payload(facts.tool_name, facts.success, facts.result))
                .unwrap_or_else(|| {
                    safe_tool_receipt_summary(
                        facts.tool_name,
                        facts.validation_allows_execution,
                        facts.success,
                    )
                }),
            success: facts.success,
            evidence_ids: evidence_ids.clone(),
            execution_receipt: Some(execution_receipt.clone()),
            diagnostic: (!facts.success).then(|| {
                crate::ipc::AgentFailureDiagnostic::observed(
                    if facts.validation_allows_execution {
                        "tool_execution"
                    } else {
                        "tool_validation"
                    },
                    facts
                        .execution_failure
                        .map(|error| error.code.as_str())
                        .unwrap_or(""),
                )
            }),
        },
    )?;
    let Some(source_event) = tool_result_event else {
        return Ok(false);
    };
    let evidence_items = ag::tool_exec::materialize_evidence(
        facts.workspace_id,
        facts.turn_id,
        &source_event.event_id,
        source_event.seq,
        facts.tool_call_id,
        pending_evidence,
    );
    if !evidence_items.is_empty() {
        emitter.record_internal(
            "evidence_recorded",
            serde_json::json!({ "evidenceItems": evidence_items }),
        )?;
    }
    if facts.repeated_read_failure {
        emitter.record_internal(
            "repeated_read_failure_detected",
            serde_json::json!({
                "toolName": facts.tool_name,
                "failureCode": facts.execution_failure.map(|error| error.code.as_str()),
                "attempt": 2,
                "parametersLogged": false,
            }),
        )?;
    }
    for (proposal_batch_id, group_index, group_count, diff_id, rel_path) in facts.diff_events {
        emitter.emit(
            latch,
            AgTurnEventPayload::DiffProposed {
                proposal_batch_id: proposal_batch_id.clone(),
                group_index: *group_index,
                group_count: *group_count,
                diff_id: diff_id.clone(),
                rel_path: rel_path.clone(),
                task_run_id: facts.task_run_id.map(str::to_string),
            },
        )?;
    }
    let tool_message = model_tool_result_message(
        facts.tool_call_id,
        facts.result,
        &evidence_ids,
        &execution_receipt,
    );
    messages.push(tool_message.clone());
    if !facts.control_error {
        continuation_messages.push(tool_message);
    }
    Ok(true)
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-074
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=ActiveAgentTurnCancellationSourceStateAndOptionalTaskRun | out=SettledCancelledTaskRunAndSingleCancelledTerminalEvent | effect=DB-settle_optional_task_run | consumer=BR-AG-STATE-001 | does_not=emitSecondTerminalOrMarkCompleted
 */
/// 结算取消终态：TaskRun 取消 + SM-AG-01 Cancelled 广播。
/// 规则由 BR-AG-STATE-001 / BR-SYS-STATE-007 的既有块承接；调用方负责先推进 SM-AG-02 取消转移。
fn finish_cancelled_turn<R: tauri::Runtime>(
    state: &AppState,
    app: &tauri::AppHandle<R>,
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    turn_id: &str,
    task_run_id: Option<&str>,
    turn_state: ag::turn::TurnState,
) {
    if let Err(error) = super::cancel_settlement::settle_cancelled_turn(
        state,
        app,
        emitter,
        latch,
        turn_id,
        task_run_id,
        turn_state,
    ) {
        eprintln!(
            "[ag-trace] turn_id={turn_id} cancel_settlement_failed={}",
            error.message
        );
    }
}

/// 重建下一轮 PromptPackage 并记录预算证据；装配与预算规则由既有 Prompt 规则块承接。
/// 本函数不新增授权、终态或错误分类判断；`history_assembled` 的写事件失败仍按原路径向上传播。
/**
 * @GOV
 * codes:    BR-AG-DATA-008-EFFECT-AG-AG-TURN-073
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-008
 * boundary: in=FreshHostContextRequestPreviousContextFactsAndAgentReadContext | out=RefreshedContextFactsReadContextActiveSnapshotOrToolContextFailure | consumer=BR-AG-DATA-008 | does_not=executeToolOrTreatContextRefreshAsAuthorization
 */
/// 为需要新鲜宿主上下文的工具刷新 AgentContextFacts / AgentReadContext。
/// Ok(None)=无需刷新或刷新成功；Ok(Some(error))=工具级上下文失败（非终态）；
/// Err(error)=context_frozen 写事件失败，按原路径向上传播，不在这里结算终态。
#[allow(clippy::too_many_arguments)]
async fn refresh_tool_context(
    emitter: &TurnEventEmitter<'_>,
    on_context_request: Option<&tauri::ipc::Channel<super::turn_runtime::AgentContextRequest>>,
    agent_context_facts: &mut crate::types::AgentContextFacts,
    read_ctx: &mut ag::blocks::AgentReadContext,
    active_snapshot: &mut Option<ag::blocks::AgentEditableSnapshot>,
    active_doc_path: Option<&str>,
    tool_call_id: &str,
    tool_name: &str,
    params: &serde_json::Value,
    cancelled: Arc<AtomicBool>,
) -> Result<Option<IpcError>, IpcError> {
    let crate::types::AgentContextFacts::V2(previous) = &*agent_context_facts else {
        return Ok(None);
    };
    match super::turn_runtime::refresh_agent_context(
        on_context_request,
        previous,
        read_ctx,
        tool_name,
        params,
        cancelled,
    )
    .await
    {
        Ok((facts, context)) => {
            emitter.record_internal(
                "context_frozen",
                serde_json::json!({
                    "contextVersion": facts.version(),
                    "contextRevision": facts.revision(),
                    "activeTarget": previous.active_target,
                    "toolCallId": tool_call_id,
                    "readyDocuments": facts.ready_documents(),
                }),
            )?;
            *active_snapshot = active_doc_path.and_then(|path| {
                context
                    .open_snapshot(path)
                    .and_then(|_| context.snapshot(path).ok())
            });
            *agent_context_facts = facts;
            *read_ctx = context;
            Ok(None)
        }
        Err(error) => Ok(Some(error)),
    }
}

#[allow(clippy::too_many_arguments)]
async fn refresh_segment_tool_context(
    emitter: &TurnEventEmitter<'_>,
    on_context_request: Option<&tauri::ipc::Channel<super::turn_runtime::AgentContextRequest>>,
    agent_context_facts: &mut crate::types::AgentContextFacts,
    read_ctx: &mut ag::blocks::AgentReadContext,
    active_snapshot: &mut Option<ag::blocks::AgentEditableSnapshot>,
    active_doc_path: Option<&str>,
    tool_call_id: &str,
    tools_and_params: &[(&str, &serde_json::Value)],
    cancelled: Arc<AtomicBool>,
) -> Result<Option<IpcError>, IpcError> {
    let crate::types::AgentContextFacts::V2(previous) = &*agent_context_facts else {
        return Ok(None);
    };
    match super::turn_runtime::refresh_agent_context_batch(
        on_context_request,
        previous,
        read_ctx,
        tools_and_params,
        cancelled,
    )
    .await
    {
        Ok((facts, context)) => {
            emitter.record_internal(
                "context_frozen",
                serde_json::json!({
                    "contextVersion": facts.version(),
                    "contextRevision": facts.revision(),
                    "activeTarget": previous.active_target,
                    "toolCallId": tool_call_id,
                    "readyDocuments": facts.ready_documents(),
                }),
            )?;
            *active_snapshot = active_doc_path.and_then(|path| {
                context
                    .open_snapshot(path)
                    .and_then(|_| context.snapshot(path).ok())
            });
            *agent_context_facts = facts;
            *read_ctx = context;
            Ok(None)
        }
        Err(error) => Ok(Some(error)),
    }
}

/// 计算 propose_decision(kind=scope) 可追加的显式目标候选；非 scope 调用返回 Ok(None)。
/// 不在本函数内追加目标，也不把读取/历史发现升级为目标。
fn compute_scope_candidates(
    tool_decision: Option<&ag::tool::ToolDecision>,
    tool_name: &str,
    params: &serde_json::Value,
    ws_root: Option<&str>,
    explicit_edit_target_set: &ag::target_set::ExplicitEditTargetSet,
) -> Result<Option<Vec<String>>, IpcError> {
    if !matches!(tool_decision, Some(ag::tool::ToolDecision::Allow))
        || tool_name != "propose_decision"
        || params.get("kind").and_then(|value| value.as_str()) != Some("scope")
    {
        return Ok(None);
    }
    let raw_paths = params
        .get("targetPaths")
        .and_then(|value| value.as_array())
        .map(|paths| {
            paths
                .iter()
                .filter_map(|path| path.as_str().map(str::to_string))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    match ws_root {
        Some(root) => ag::target_set::validated_scope_candidates(
            std::path::Path::new(root),
            &raw_paths,
            explicit_edit_target_set,
        )
        .map(Some),
        None => Err(IpcError::new(
            "WS_NO_ACTIVE",
            "缺少 active workspace，不能冻结范围追加目标",
            false,
            false,
        )),
    }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TOOL-071
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-SYS-STATE-008
 * boundary: in=AllowedToolProductExplicitEditTargetSetAndGoal | out=PersistedAndBoundTaskRunOrPreparationFailure | effect=DB-begin_for_tool_product | consumer=BR-SYS-STATE-008 | does_not=executeToolOrCreateTaskRunForSimpleTurn
 */
/// 仅当已获准的任务级工具真的到达执行边界且尚无 TaskRun 时，创建/绑定/持久化 TaskRun 投影。
/// 返回 Some(error) 表示本调用的 TaskRun 投影失败；不在这里执行工具或推进 SM-AG-02。
#[allow(clippy::too_many_arguments)]
fn prepare_task_run_for_tool(
    state: &AppState,
    emitter: &TurnEventEmitter<'_>,
    session_id: &str,
    workspace_id: &str,
    turn_id: &str,
    tool_name: &str,
    goal: &str,
    explicit_edit_target_set: &ag::target_set::ExplicitEditTargetSet,
    scope_candidates_ok: bool,
    tool_decision_allows: bool,
    task_run_id: &mut Option<String>,
) -> Option<IpcError> {
    let effective_tool_name = match tool_name {
        "propose_format_convert" => "plan_workspace_operation",
        "ask_user_question" => "propose_decision",
        _ => tool_name,
    };
    if !tool_decision_allows
        || !scope_candidates_ok
        || !ag::task::tool_requires_task_run(effective_tool_name)
        || task_run_id.is_some()
    {
        return None;
    }
    let created = match state.db.lock() {
        Ok(conn) => ag::task::begin_for_tool_product(&conn, workspace_id, session_id, effective_tool_name)
            .map_err(|error| IpcError::new("AG_TASK_DB_ERROR", &error.to_string(), true, false))
            .and_then(|task_run_id| {
                task_run_id.ok_or_else(|| {
                    IpcError::new(
                        "AG_TASK_REQUIREMENT_DRIFT",
                        "任务级工具判据在 TaskRun 创建边界发生漂移",
                        false,
                        false,
                    )
                })
            }),
        Err(_) => Err(IpcError::new(
            "WS_DB_BUSY",
            "数据库连接繁忙，无法创建任务级产物",
            true,
            false,
        )),
    };
    let created_task_run_id = match created {
        Ok(created_task_run_id) => created_task_run_id,
        Err(error) => return Some(error),
    };
    *task_run_id = Some(created_task_run_id.clone());
    match bind_agent_turn_task_run(state, session_id, turn_id, &created_task_run_id) {
        Ok(()) => match state.db.lock() {
            Ok(conn) => {
                if let Err(error) = ag::task::link_turn(&conn, turn_id, &created_task_run_id)
                    .and_then(|_| {
                        ag::target_set::persist_for_task_run(
                            &conn,
                            &created_task_run_id,
                            explicit_edit_target_set,
                        )
                    })
                {
                    return Some(IpcError::new(
                        "AG_TASK_DB_ERROR",
                        &format!("TaskRun 无法固化当前回合范围：{error}"),
                        true,
                        false,
                    ));
                }
            }
            Err(_) => {
                return Some(IpcError::new(
                    "WS_DB_BUSY",
                    "数据库连接繁忙，无法固化 TaskRun 回合范围",
                    true,
                    false,
                ))
            }
        },
        Err(error) => return Some(error),
    }
    if let Err(error) = emitter.record_internal(
        "task_projected",
        serde_json::json!({
            "taskRunId": created_task_run_id,
            "goal": goal,
            "reason": "task_level_waiting_point",
        }),
    ) {
        return Some(error);
    }
    None
}

/// 计算本次 ToolCall 的一次性 CapabilityGrantV2，并完成注册/权限/参数校验与参数纠错标注。
/// Propagate = 事件写失败或授权边界发现回合已终结。
struct ToolGrantFacts<'a> {
    latch: &'a ag::turn::TerminalLatch,
    cancelled: &'a Arc<AtomicBool>,
    runtime_profile: &'a str,
    turn_id: &'a str,
    has_task_run: bool,
    capability_factors: &'a ag::tool_registry::CapabilityFactorsV2,
    model_call_ordinal: usize,
    explicit_edit_target_set: &'a ag::target_set::ExplicitEditTargetSet,
    tools: &'a serde_json::Value,
    ws_root: Option<&'a str>,
    read_failure_final_pending: bool,
    arg_parse_error_none: bool,
    final_only_after_rejection: bool,
    call: &'a crate::ent::gateway::GwToolCall,
    params: &'a serde_json::Value,
    capability_use_tracker: &'a mut ag::tool_registry::CapabilityGrantUseTrackerV2,
    correction_counted_this_round: &'a mut bool,
    parameter_correction_pending: &'a mut bool,
    final_only_correction_pending: &'a mut bool,
}

enum ToolGrantFailure {
    Propagate(IpcError),
}

struct ToolGrantOutcome {
    execution_grant: ag::tool_registry::CapabilityGrantV2,
    tool_decision: Option<ag::tool::ToolDecision>,
    parameter_contract_rejection: bool,
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-067
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * boundary: in=ToolCallBoundGrantFacts | out=ToolGrantOutcomeOrToolGrantPropagateFailure | delegate=resolve_capability_grant_v2,validate_requested_tool_for_grant | consumer=BR-AG-STATE-002 | does_not=executeToolAdvanceToolLoopStateOrSettleAgentTurn
 */
fn resolve_execution_grant_and_decision(
    emitter: &TurnEventEmitter<'_>,
    facts: ToolGrantFacts<'_>,
) -> Result<ToolGrantOutcome, ToolGrantFailure> {
    let computed_at_seq = emitter
        .record_internal(
            "capability_grant_boundary",
            serde_json::json!({
                "toolCallId": &facts.call.id,
                "gateAttempt": facts.model_call_ordinal,
            }),
        )
        .map_err(ToolGrantFailure::Propagate)?
        .ok_or_else(|| {
            ToolGrantFailure::Propagate(IpcError::new(
                "AG_CAPABILITY_GRANT_TERMINAL",
                "AgentTurn 已终结，不能再计算工具执行授权",
                false,
                false,
            ))
        })?;
    let mut action_factors = facts.capability_factors.clone();
    action_factors.has_task_run = facts.has_task_run;
    action_factors.gate_attempt = facts.model_call_ordinal as u32;
    action_factors.gate_passed = true;
    action_factors.cancelled = facts.cancelled.load(Ordering::Acquire);
    action_factors.terminal = facts.latch.is_set();
    let execution_grant = ag::tool_registry::resolve_capability_grant_v2(
        facts.runtime_profile,
        facts.turn_id,
        &facts.explicit_edit_target_set.paths(),
        action_factors,
        ag::tool_registry::CapabilityGrantPurposeV2::ToolCall {
            tool_call_id: facts.call.id.clone(),
            computed_at_seq,
        },
    );
    emitter
        .record_internal(
            "capability_grant_computed",
            serde_json::json!({
                "grantId": &execution_grant.grant_id,
                "toolCallId": &facts.call.id,
                "computedAtSeq": computed_at_seq,
                "authorizationFactsHash": &execution_grant.authorization_facts_hash,
                "allowedToolCount": execution_grant.allowed_tools.len(),
            }),
        )
        .map_err(ToolGrantFailure::Propagate)?;
    let tool_was_visible = tool_is_visible_in_manifest(facts.tools, &facts.call.name);
    let tool_decision = facts.arg_parse_error_none.then(|| {
        let validated = ag::tool_registry::validate_requested_tool_for_grant(
            &facts.call.name,
            facts.params,
            &execution_grant,
            facts.turn_id,
            &facts.call.id,
            computed_at_seq,
            facts.ws_root.map(std::path::Path::new),
            facts.capability_use_tracker,
        );
        if facts.read_failure_final_pending {
            ag::tool::ToolDecision::Reject(
                "重复只读失败后禁止继续工具调用；此前证据保留，请说明未完成范围。".into(),
            )
        } else if matches!(validated, ag::tool::ToolDecision::Allow)
            && !tool_was_visible
            && !matches!(
                facts.call.name.as_str(),
                "docx_op_catalog"
                    | "docx_inspect"
                    | "docx_edit"
                    | "html_op_catalog"
                    | "html_inspect"
                    | "html_edit"
                    | "propose_workbook_ops"
                    | "read_workbook_session_overview"
                    | "read_workbook_session_range"
                    | "read_image"
                    | "web_search"
                    | "web_fetch"
            )
        {
            ag::tool::ToolDecision::Reject(format!(
                "工具 {} 不在当前 Prompt Tool Manifest 中",
                facts.call.name
            ))
        } else {
            validated
        }
    });
    let parameter_contract_rejection = tool_decision
        .as_ref()
        .and_then(|decision| match decision {
            ag::tool::ToolDecision::Reject(reason) => Some(reason.as_str()),
            ag::tool::ToolDecision::Allow | ag::tool::ToolDecision::InvalidArguments { .. } => None,
        })
        .is_some_and(|reason| {
            reason.starts_with(&format!("工具 {} 参数", facts.call.name))
                || reason.starts_with("工具参数结构")
        })
        || matches!(
            tool_decision.as_ref(),
            Some(ag::tool::ToolDecision::InvalidArguments { .. })
        );
    let parameter_diagnostic = match tool_decision.as_ref() {
        Some(ag::tool::ToolDecision::InvalidArguments {
            field, constraint, ..
        }) => Some(serde_json::json!({"fieldPath":field,"constraint":constraint})),
        _ => None,
    };
    if parameter_contract_rejection && !*facts.correction_counted_this_round {
        *facts.parameter_correction_pending = true;
        if facts.final_only_after_rejection {
            // Append only after the assistant tool-call/result group is paired.
            *facts.final_only_correction_pending = true;
        }
        *facts.correction_counted_this_round = true;
        emitter
            .record_internal(
                "tool_parameter_contract_rejected",
                serde_json::json!({
                    "code":"AG_TOOL_ARG",
                    "rejectionStage":"tool_validation",
                    "toolName": &facts.call.name,
                    "parameterKeys": safe_tool_params(facts.params)["parameterKeys"],
                    "parameterDiagnostic": parameter_diagnostic,
                }),
            )
            .map_err(ToolGrantFailure::Propagate)?;
    }
    Ok(ToolGrantOutcome {
        execution_grant,
        tool_decision,
        parameter_contract_rejection,
    })
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-GUARD-AG-AG-TOOL-066
 * type:     GUARD
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * boundary: in=ToolCallCapabilityFactorsManifestAndPreflightGrant | out=boolean（true 当 预检校验允许进入上下文刷新） | consumer=BR-AG-STATE-002 | does_not=executeToolOrReplaceExecutionGrant
 */
/// 执行前的 acquisition 预检：同一硬边界下计算临时 grant 并校验，仅决定是否需要刷新上下文。
/// 该临时 grant 不执行工具，也不替代后续真实的一次性执行授权。
#[allow(clippy::too_many_arguments)]
fn preflight_tool_acquisition_allowed(
    capability_factors: &ag::tool_registry::CapabilityFactorsV2,
    cancelled: &Arc<AtomicBool>,
    latch: &ag::turn::TerminalLatch,
    runtime_profile: &str,
    turn_id: &str,
    explicit_edit_target_set: &ag::target_set::ExplicitEditTargetSet,
    model_call_ordinal: usize,
    tools: &serde_json::Value,
    ws_root: Option<&str>,
    read_failure_final_pending: bool,
    arg_parse_error_none: bool,
    call: &crate::ent::gateway::GwToolCall,
    params: &serde_json::Value,
) -> bool {
    let mut acquisition_factors = capability_factors.clone();
    acquisition_factors.gate_passed = true;
    acquisition_factors.gate_attempt = model_call_ordinal as u32;
    acquisition_factors.cancelled = cancelled.load(Ordering::Acquire);
    acquisition_factors.terminal = latch.is_set();
    let acquisition_grant = ag::tool_registry::resolve_capability_grant_v2(
        runtime_profile,
        turn_id,
        &explicit_edit_target_set.paths(),
        acquisition_factors,
        ag::tool_registry::CapabilityGrantPurposeV2::ToolCall {
            tool_call_id: call.id.clone(),
            computed_at_seq: 1,
        },
    );
    !read_failure_final_pending
        && arg_parse_error_none
        && tool_is_visible_in_manifest(tools, &call.name)
        && matches!(
            ag::tool_registry::validate_requested_tool_for_grant(
                &call.name,
                params,
                &acquisition_grant,
                turn_id,
                &call.id,
                1,
                ws_root.map(std::path::Path::new),
                &mut Default::default()
            ),
            ag::tool::ToolDecision::Allow
        )
}

/// 组合本次 ToolCall 的初始执行失败与 guard 文案；只做错误优先级归并，不执行工具或推进状态。
fn compute_execution_failure(
    control_error: Option<&IpcError>,
    parameter_contract_rejection: bool,
    tool_decision: Option<&ag::tool::ToolDecision>,
    tool_name: &str,
    params: &serde_json::Value,
    read_failure_final_pending: bool,
    context_refresh_error: Option<&IpcError>,
    scope_candidates: &Result<Option<Vec<String>>, IpcError>,
    task_run_prepare_error: Option<&IpcError>,
) -> (Option<IpcError>, Option<String>) {
    let execution_failure = control_error
        .cloned()
        .or_else(|| {
            parameter_contract_rejection.then(|| {
                ag::tool_exec::validate_read_arguments(tool_name, params)
                    .err()
                    .unwrap_or_else(|| {
                        let message = match tool_decision {
                            Some(ag::tool::ToolDecision::InvalidArguments { message, .. }) => {
                                message.as_str()
                            }
                            _ => "工具参数不符合声明；本次未执行，请依据工具契约修正。",
                        };
                        IpcError::new("AG_TOOL_ARG", message, true, false)
                    })
            })
        })
        .or_else(|| {
            read_failure_final_pending.then(|| {
                IpcError::new(
                    "AG_TOOL_REPEATED_FAILURE",
                    "重复只读失败后停止工具调用，请依据已有回执说明未完成范围。",
                    false,
                    false,
                )
            })
        })
        .or_else(|| context_refresh_error.cloned())
        .or_else(|| scope_candidates.as_ref().err().cloned())
        .or_else(|| task_run_prepare_error.cloned());
    let execution_guard_error = if context_refresh_error.is_some() {
        context_refresh_error.map(|error| format!("[{}] {}", error.code, error.message))
    } else if let Err(error) = scope_candidates {
        Some(error.message.clone())
    } else if task_run_prepare_error.is_some() {
        task_run_prepare_error.map(|error| error.message.clone())
    } else {
        None
    };
    (execution_failure, execution_guard_error)
}

/// 归一化并校验一个模型工具批次：transport group/expand、空批、重复 ID、batch parse、控制应用。
/// Propagate = 事件写失败；Settle = 空批/重复 ID/纠错达上限/控制应用失败，由调用方 LoopError + 结算。
struct ToolBatchFacts<'a> {
    state: &'a AppState,
    latch: &'a ag::turn::TerminalLatch,
    session_id: &'a str,
    workspace_id: &'a str,
    turn_id: &'a str,
    explicit_edit_target_set: &'a ag::target_set::ExplicitEditTargetSet,
    calls: Vec<crate::ent::gateway::GwToolCall>,
    transport_protocol: &'a str,
    output_control: Option<ag::model_output::ModelTurnControl>,
    seen_tool_call_ids: &'a mut BTreeSet<String>,
    protocol_correction_diagnostic: &'a mut Option<serde_json::Value>,
    task_run_id: &'a mut Option<String>,
    intent_result: &'a mut ag::context::IntentResultV2,
    raw_prompt: &'a str,
    history: &'a [ag::context::HistTurn],
    messages: &'a [serde_json::Value],
    active_doc_path: Option<&'a str>,
    reference_envelopes: &'a [ag::context::PromptDataEnvelopeV1],
    continuation_messages: &'a [serde_json::Value],
}

struct PreparedToolBatch {
    calls: Vec<crate::ent::gateway::GwToolCall>,
    parsed_params: Vec<serde_json::Value>,
    control_error: Option<IpcError>,
    native_transport: Option<crate::ent::gateway::GwToolCall>,
}

enum ToolBatchFailure {
    Propagate(IpcError),
    Settle(IpcError),
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-069
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * boundary: in=RawToolCallBatchTransportProtocolContinuationAndSeenIds | out=PreparedToolBatchOrToolBatchFailure | delegate=validate_transport_call_group,expand_native_batch,parse_tool_batch_detailed_with_policy,apply_control_and_observe | consumer=BR-AG-STATE-002 | does_not=executeToolOrSettleAgentTurn
 */
fn prepare_tool_batch(
    emitter: &TurnEventEmitter<'_>,
    facts: ToolBatchFacts<'_>,
) -> Result<PreparedToolBatch, ToolBatchFailure> {
    let group_rejection =
        ag::model_output::validate_transport_call_group(facts.transport_protocol, &facts.calls)
            .err();
    let native_transport = (facts.calls.len() == 1
        && facts.calls[0].name == ag::model_output::TOOL_BATCH_NAME)
        .then(|| facts.calls[0].clone());
    let (calls, transport_rejection) = match group_rejection
        .map_or_else(|| ag::model_output::expand_native_batch(&facts.calls), Err)
    {
        Ok(Some(expanded)) => (expanded, None),
        Ok(None) => (facts.calls, None),
        Err(error) => (facts.calls, Some(error)),
    };
    if calls.is_empty() {
        return Err(ToolBatchFailure::Settle(IpcError::new(
            "AG_TOOL_CALLS_EMPTY",
            "模型返回了空 ToolCall 集合，当前工具循环已中止。",
            true,
            false,
        )));
    }
    // Validate the whole batch before creating any task/tool product. Continuation
    // messages belong to this AgentTurn and survive decision parking/resumption.
    if calls
        .iter()
        .any(|call| call.id.trim().is_empty() || !facts.seen_tool_call_ids.insert(call.id.clone()))
    {
        return Err(ToolBatchFailure::Settle(IpcError::new(
            "AG_MODEL_TOOL_ID_INVALID",
            "模型工具调用标识为空或重复；本批未执行。此前执行证据保留，请核对结果后显式重试。",
            true,
            false,
        )));
    }
    let arguments = calls
        .iter()
        .map(|call| call.arguments.as_str())
        .collect::<Vec<_>>();
    let independent_read_only_direct_group = facts.transport_protocol
        == ag::model_output::DIRECT_TOOL_PROTOCOL
        && calls.iter().all(|call| {
            ag::tool_registry::lookup(&call.name)
                .is_some_and(|tool| tool.permission == ag::tool_registry::ToolPermission::ReadOnly)
        });
    let (control, parsed_params, control_error) = match transport_rejection.map_or_else(
        || {
            ag::model_output::parse_tool_batch_detailed_with_policy(
                &arguments,
                facts.output_control,
                independent_read_only_direct_group,
            )
        },
        Err,
    ) {
        Ok(batch) => {
            if !batch.observations.is_empty() {
                emitter
                        .record_internal(
                            "model_control_description_reconciled",
                            serde_json::json!({"toolCallCount":calls.len(),"observations":batch.observations}),
                        )
                        .map_err(ToolBatchFailure::Propagate)?;
            }
            (Some(batch.control), batch.params, None)
        }
        Err(rejection) => {
            let protocol_diagnostic = rejection.diagnostic();
            *facts.protocol_correction_diagnostic = Some(protocol_diagnostic.clone());
            let error = rejection.error;
            emitter
                .record_internal(
                    "model_control_rejected",
                    serde_json::json!({
                        "code": &error.code,
                        "toolCallCount": calls.len(),
                        "rejectionStage":"tool_batch",
                        "protocolDiagnostic": protocol_diagnostic,
                        "conflictFieldsOnly": (error.code == "AG_MODEL_CONTROL_CONFLICT")
                            .then_some(error.message.as_str()),
                    }),
                )
                .map_err(ToolBatchFailure::Propagate)?;
            // 一整批均未执行；逐个回注失败，复用 ValidateFail→Recorded→Assembling→Gate。
            // 不从工具名猜测意图，不复用旧语义替代本次模型结论。
            (None, vec![serde_json::json!({}); calls.len()], Some(error))
        }
    };
    if let Some(control) = control {
        if let Err(error) = apply_control_and_observe(
            facts.state,
            emitter,
            facts.latch,
            facts.session_id,
            facts.workspace_id,
            facts.turn_id,
            facts.explicit_edit_target_set,
            facts.task_run_id,
            facts.intent_result,
            &control,
            facts.raw_prompt,
            facts.history,
            facts.messages,
            facts.active_doc_path,
            facts.reference_envelopes,
            facts.continuation_messages,
        ) {
            return Err(ToolBatchFailure::Settle(error));
        }
    }
    Ok(PreparedToolBatch {
        calls,
        parsed_params,
        control_error,
        native_transport,
    })
}

/// 续调轮次的门禁等待与结果归类；只记录 gate 事件并返回结果，状态转移/终态结算仍由调用方完成。
/// Err = gate 事件写失败，按原路径向上传播。
enum RoundGate {
    Proceed,
    Cancelled,
    Denied(IpcError),
    Failed(IpcError),
}


#[derive(Debug, Clone, PartialEq, Eq)]
struct WriteToolBlockedFact {
    reason: String,
    reason_code: Option<String>,
}

fn build_write_tool_blocked_fact(
    result: &str,
    execution_failure: Option<&IpcError>,
) -> WriteToolBlockedFact {
    let reason_code = if result.contains("ExplicitEditTargetSet")
        || execution_failure.is_some_and(|error| {
            matches!(
                error.code.as_str(),
                "AG_EDIT_TARGET_NOT_AUTHORIZED" | "AG_EDIT_TARGET_UNAUTHORIZED"
            )
        })
    {
        Some("missing_authorization".to_string())
    } else if execution_failure.is_some_and(|error| {
        matches!(
            error.code.as_str(),
            "AG_BLOCK_OPERATION_BASE_STALE"
                | "ED_DRAFT_BASE_ADVANCED"
                | "DE_BASE_MISMATCH"
                | "UDE_STALE_DOCUMENT"
                | "HTML_UDE_STALE_REVISION"
                | "HTML_UDE_HASH_MISMATCH"
                | "AG_TABLE_STALE_SNAPSHOT"
                | "AG_IMAGE_STALE_SNAPSHOT"
        )
    }) {
        Some("baseline_stale".to_string())
    } else {
        None
    };
    WriteToolBlockedFact {
        reason: result.chars().take(240).collect(),
        reason_code,
    }
}

/// 当本轮写工具已被拒绝/受阻且模型以非空说明正文正常结束但漏填 `completion` 时，
/// 自动补齐 `blocked` 结算，避免误报 `AG_EDIT_TOOL_REQUIRED`。
fn resolve_effective_completion<'a>(
    control_completion: Option<&'a ag::model_output::ModelCompletion>,
    synthesized_storage: &'a mut Option<ag::model_output::ModelCompletion>,
    intent: &ag::context::IntentResultV2,
    proposed_diff: bool,
    edit_blocked_reported: bool,
    visible_output: &str,
    write_tool_blocked: Option<&WriteToolBlockedFact>,
) -> Option<&'a ag::model_output::ModelCompletion> {
    if let Some(completion) = control_completion {
        return Some(completion);
    }
    if !proposed_diff
        && !edit_blocked_reported
        && !visible_output.trim().is_empty()
        && intent.side_effect_intent == ag::context::SideEffectIntentV2::ContentProposal
    {
        if let Some(blocked) = write_tool_blocked {
            *synthesized_storage = Some(ag::model_output::ModelCompletion {
                status: "blocked".to_string(),
                reason: blocked.reason.clone(),
                reason_code: blocked.reason_code.clone(),
            });
            return synthesized_storage.as_ref();
        }
    }
    None
}

/// 判定 final 响应是否缺少本轮必需的终态工具产物；返回 Some(error) 表示应终止本轮。
/// 已提供 completion 时明确不要求终态工具。
fn terminal_tool_requirement_error(
    _has_completion: bool,
    _workspace_plan_completed: bool,
    _intent: &ag::context::IntentResultV2,
    _proposed_diff: bool,
    _edit_blocked_reported: bool,
    _any_tool_called: bool,
) -> Option<IpcError> {
    // V2 副本拆门禁 #1: 模型正常完结即放行，不再强报 AG_EDIT_TOOL_REQUIRED / AG_WORKSPACE_PLAN_TOOL_REQUIRED。
    None
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-075
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=ClarificationQuestionIntentInitialPromptAndContinuationMessages | out=ParkedAwaitingClarificationCheckpointAndClarificationRequiredEvent | effect=DB-park_agent_turn_for_clarification | consumer=BR-AG-STATE-001 | does_not=createNewAgentTurnOrAutoResume
 */
/// 进入 AwaitingClarification：整理 checkpoint、转移 SM-AG-01、停放并广播澄清请求。
/// 写事件/停放失败按原路径向上传播；不新建 AgentTurn。
#[allow(clippy::too_many_arguments)]
fn park_clarification<R: tauri::Runtime>(
    state: &AppState,
    app: &tauri::AppHandle<R>,
    emitter: &TurnEventEmitter<'_>,
    latch: &ag::turn::TerminalLatch,
    session_id: &str,
    turn_id: &str,
    task_run_id: Option<&str>,
    turn_state: &mut ag::turn::TurnState,
    cancelled: &Arc<AtomicBool>,
    intent: ag::context::IntentResultV2,
    initial_prompt: String,
    question: String,
    continuation_messages: Vec<serde_json::Value>,
    workspace_id: &str,
    restored_carryover: ResumedLoopRuntimeState,
    frozen_base_messages: Vec<serde_json::Value>,
    tool_manifest_hash: String,
) -> Result<(), IpcError> {
    let mut checkpoint_messages = continuation_messages;
    checkpoint_after_read_clarification(
        &mut checkpoint_messages,
        (workspace_id, session_id, turn_id),
    );
    checkpoint_messages.push(serde_json::json!({
        "role": "assistant",
        "content": question,
    }));
    *turn_state = ag::turn::transition(*turn_state, ag::turn::TurnEvent::ModelClarification)
        .ok_or_else(sm_error)?;
    let park_result = park_agent_turn_for_clarification(
        state,
        session_id,
        turn_id,
        task_run_id,
        AgentTurnRuntimeCheckpoint {
            intent,
            initial_prompt,
            continuation_messages: checkpoint_messages,
            working_plan: restored_carryover.working_plan,
            loaded_skill_ids: restored_carryover.loaded_skill_ids,
            loaded_skill_tokens: restored_carryover.loaded_skill_tokens,
            pinned_anchors: restored_carryover.pinned_anchors,
            completed_edits: restored_carryover.completed_edits,
            frozen_base_messages: Some(frozen_base_messages),
            tool_manifest_hash: Some(tool_manifest_hash),
            observed_tokens_per_kchars: restored_carryover.observed_tokens_per_kchars,
            visual_self_check: restored_carryover.visual_self_check,
        },
    );
    if let Err(error) = park_result {
        if cancelled.load(Ordering::Acquire) {
            finish_cancelled_turn(
                state,
                app,
                emitter,
                latch,
                turn_id,
                task_run_id,
                *turn_state,
            );
            return Ok(());
        }
        return Err(error);
    }
    let projected = match emitter.emit(
        latch,
        AgTurnEventPayload::ClarificationRequired { text: question },
    ) {
        Ok(projected) => projected,
        Err(error) => {
            let _ = release_failed_parked_turn(state, session_id, turn_id);
            return Err(error);
        }
    };
    if !projected {
        let _ = release_failed_parked_turn(state, session_id, turn_id);
        return Ok(());
    }
    emit_ag01(app, turn_id, *turn_state);
    Ok(())
}

/// final 回答的收尾：派生/emit ProjectReport，并在成功时执行终态结算。
/// ProjectReport 失败仍按原路径结算 TaskRun Failed 并广播 Finalizing 错误；不推进 SM-AG-01。
struct FinalAnswerFacts<'a> {
    state: &'a AppState,
    latch: &'a ag::turn::TerminalLatch,
    workspace_id: &'a str,
    turn_id: &'a str,
    task_run_id: Option<&'a str>,
    intent: &'a ag::context::IntentResultV2,
    active_doc_path: Option<&'a str>,
    findings: &'a [ag::model_output::ModelFinalFindingV2],
    any_tool_called: bool,
    completion: Option<&'a ag::model_output::ModelCompletion>,
    side_effect_intent: &'a ag::context::SideEffectIntentV2,
    structure_warning: Option<&'a str>,
    stop_reason: &'a str,
    usage: Option<crate::ipc::TurnUsage>,
}

/**
 * @GOV
 * codes:    BR-AG-STATE-005-EFFECT-AG-AG-TURN-079, BR-AG-OBS-001-EFFECT-AG-AG-TURN-079
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-005, BR-AG-OBS-001
 * boundary: in=FinalAnswerIntentFindingsAndCompletion | out=ProjectReportEventCompletedSettlementOrReportFailureSettlement | delegate=emit_project_report,settle_completed_turn | consumer=BR-AG-STATE-005,BR-AG-OBS-001 | does_not=advanceToolLoopTransitionOrCreateNewEvidence
 */
fn finish_final_answer<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    emitter: &TurnEventEmitter<'_>,
    facts: FinalAnswerFacts<'_>,
) -> Result<(), IpcError> {
    match emit_project_report(
        facts.state,
        emitter,
        facts.latch,
        facts.workspace_id,
        facts.turn_id,
        facts.intent,
        facts.active_doc_path,
        facts.findings,
        facts.any_tool_called,
    ) {
        Ok(true) => {}
        Ok(false) => return Ok(()),
        Err(error) => {
            settle_and_emit_ag_turn_error_from(
                facts.state,
                facts.task_run_id,
                emitter,
                facts.latch,
                app,
                facts.turn_id,
                &error,
                ag::turn::TurnState::Finalizing,
            );
            return Ok(());
        }
    }
    settle_completed_turn(
        facts.state,
        app,
        emitter,
        facts.latch,
        facts.turn_id,
        facts.task_run_id,
        facts.completion,
        facts.side_effect_intent,
        facts.structure_warning,
        facts.stop_reason,
        facts.usage,
    )
}

struct RoundContext<'a, R: tauri::Runtime> {
    state: &'a AppState,
    app: tauri::AppHandle<R>,
    cancelled: Arc<AtomicBool>,
    terminal_latch: ag::turn::TerminalLatch,
    turn_id: String,
    session_id: String,
    workspace_id_for_turn: String,
    provider: String,
    model: String,
    runtime_profile: String,
    active_doc_path: Option<String>,
    explicit_edit_target_set: ag::target_set::ExplicitEditTargetSet,
    ws_root: Option<String>,
    history: Vec<ag::context::HistTurn>,
    raw_prompt: String,
    #[allow(dead_code)]
    mention_block: Option<String>,
    reference_envelopes: Vec<ag::context::PromptDataEnvelopeV1>,
    on_context_request: Option<tauri::ipc::Channel<super::turn_runtime::AgentContextRequest>>,
    transport_protocol: String,
    model_capacity: ag::prompt_runtime::ModelCapacity,
    workspace_plan_completed: bool,
    previous_model_calls: usize,
}

/// 生产主循环最大回合轮数，与 `ag::core::engine::CoreTurnConfig::default().max_rounds` 对齐（SM-AG-02 LoopLimit 护栏）。
const MAX_TOOL_LOOP_ROUNDS: usize = 150;
/// 连续全失败轮次早停阈值：连续 4 轮所有工具调用均失败时触发优雅收尾（`loop_wind_down_final_only`），避免无效空转。
const CONSECUTIVE_ALL_FAIL_ROUNDS_LIMIT: usize = 4;

fn canonical_json_value(value: &serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Object(map) => {
            let mut entries: Vec<(&String, &serde_json::Value)> = map.iter().collect();
            entries.sort_by(|a, b| a.0.cmp(b.0));
            let mut out = serde_json::Map::new();
            for (k, v) in entries {
                out.insert(k.clone(), canonical_json_value(v));
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(canonical_json_value).collect())
        }
        other => other.clone(),
    }
}

fn canonical_tool_signature(tool_name: &str, params: &serde_json::Value) -> String {
    let canonical = canonical_json_value(params).to_string();
    format!("{tool_name}:{}", ag::context::sha256_text(&canonical))
}

fn record_repeat_tool_call(
    counts: &mut std::collections::BTreeMap<String, usize>,
    tool_name: &str,
    params: &serde_json::Value,
) -> Option<(usize, String)> {
    let sig = canonical_tool_signature(tool_name, params);
    let count = counts.entry(sig).or_insert(0);
    *count = count.saturating_add(1);
    let current = *count;
    if current == 3 {
        Some((
            current,
            format!(
                "提醒：你已连续 3 次以完全相同的参数调用 `{tool_name}`。请检查已有工具结果是否已足够推进任务，更换查询/块范围或直接向用户说明进展，避免重复空转。"
            ),
        ))
    } else if current == 5 || (current > 5 && current % 3 == 0) {
        Some((
            current,
            format!(
                "警告：你已 {current} 次以完全相同的参数重复调用 `{tool_name}`。请立即停止重复相同调用，改用不同参数/工具，或基于已有证据直接给出最终答复或向用户澄清。"
            ),
        ))
    } else {
        None
    }
}

struct RoundState {
    messages: Vec<serde_json::Value>,
    tools: serde_json::Value,
    capability_factors: ag::tool_registry::CapabilityFactorsV2,
    read_ctx: ag::blocks::AgentReadContext,
    active_snapshot: Option<ag::blocks::AgentEditableSnapshot>,
    intent_result: ag::context::IntentResultV2,
    continuation_messages: Vec<serde_json::Value>,
    task_run_id: Option<String>,
    failed_read_signatures: BTreeSet<String>,
    repeat_tool_counts: std::collections::BTreeMap<String, usize>,
    pending_repeat_reminder: Option<(usize, String)>,
    pending_vision_attachments: Vec<serde_json::Value>,
    visual_self_check: ag::visual_self_check::VisualSelfCheckContext,
    current_round_index: usize,
    consecutive_all_fail_rounds: usize,
    wind_down_injected: bool,
    seen_tool_call_ids: BTreeSet<String>,
    tool_loop_state: ag::tool::ToolLoopState,
    turn_state: ag::turn::TurnState,
    current_doc_prompt_coverage: Option<&'static str>,
    current_doc_requires_tool_read: bool,
    current_doc_read_confirmed: bool,
    any_tool_called: bool,
    proposed_diff: bool,
    edit_blocked_reported: bool,
    write_tool_blocked: Option<WriteToolBlockedFact>,
    final_prompt_audit: Option<FinalPromptAuditLog>,
    capability_use_tracker: ag::tool_registry::CapabilityGrantUseTrackerV2,
    prompt_package: ag::context::PromptPackageV2,
    agent_context_facts: crate::types::AgentContextFacts,
    loaded_skill_ids: Vec<String>,
    loaded_skill_tokens: usize,
    working_plan: Option<ag::plan_tools::WorkingPlanV1>,
    pinned_anchors: Vec<ag::compaction::PinnedAnchorRef>,
    /// M5-A1 · 宿主确定的已完成编辑摘要账本（跨段 & 跨 L2 压缩保真）。
    completed_edits: Vec<String>,
    /// M5-A3 · 本回合已查询的 `docx_op_catalog` 规范键去重集合与次数计数。
    queried_docx_catalog_keys: BTreeSet<String>,
    docx_catalog_call_count: usize,
}

/// M5-A1 / A2 / A5 · 跨 Decision/Clarification 段恢复进下一段 `RoundState` 的运行时状态载体。
#[derive(Debug, Clone, Default)]
pub(super) struct ResumedLoopRuntimeState {
    pub(super) working_plan: Option<ag::plan_tools::WorkingPlanV1>,
    pub(super) loaded_skill_ids: Vec<String>,
    pub(super) loaded_skill_tokens: usize,
    pub(super) pinned_anchors: Vec<ag::compaction::PinnedAnchorRef>,
    pub(super) completed_edits: Vec<String>,
    pub(super) observed_tokens_per_kchars: Option<usize>,
    pub(super) visual_self_check: Option<ag::visual_self_check::VisualSelfCheckContext>,
}

/// 从成功的 read_doc(blocks) 结果提取已验证锚点。只读取身份/类型/指纹/基线，不保留正文。
fn verified_anchors_from_read(result: &str) -> Vec<ag::task::VerifiedAnchor> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(result) else {
        return Vec::new();
    };
    let rel_path = value
        .get("rel_path")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let base_version = value
        .get("session_version")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let content_hash = value
        .get("content_hash")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    if rel_path.is_empty() || base_version == 0 || content_hash.is_empty() {
        return Vec::new();
    }
    value
        .get("blocks")
        .and_then(serde_json::Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| {
                    let block_id = block.get("block_id")?.as_str()?.to_string();
                    let node_type = block
                        .get("node_type")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let fingerprint = block
                        .get("fingerprint")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let label: String = block
                        .get("text")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .chars()
                        .take(40)
                        .collect();
                    Some(ag::task::VerifiedAnchor {
                        rel_path: rel_path.to_string(),
                        block_id,
                        node_type,
                        fingerprint,
                        base_version,
                        content_hash: content_hash.to_string(),
                        label,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Wave 1B: 只读工具并发池上限（Fail-Closed，仅 ReadOnly 工具可并发）。
use ag::core::scheduler::MAX_PARALLEL_READ_TOOLS;
/// Wave 1C: 429 / 5xx / 瞬时断流最大重试次数（不含首次调用，共 4 次尝试）。
#[cfg(test)]
use super::core::resilience::RETRY_MAX_DELAY_MS;


enum LoopFlow {
    Continue,
    Ended,
}

enum ToolCallFlow {
    Continue { stop: bool },
    Ended,
}

#[derive(Default)]
struct ToolCallFlags {
    final_only_correction_pending: bool,
    parameter_correction_pending: bool,
    read_failure_final_pending: bool,
    round_tool_count: usize,
    round_tool_success_count: usize,
}

struct ToolCallAuthOutcome {
    capability_identity: crate::types::ToolCallReceiptIdentityV1,
    tool_decision: Option<ag::tool::ToolDecision>,
    execution_failure: Option<IpcError>,
    execution_guard_error: Option<String>,
    read_execution: Option<Result<String, IpcError>>,
    pre_exec_duration_ms: Option<u64>,
    validation_allows_execution: bool,
    scope_candidates: Result<Option<Vec<String>>, IpcError>,
    context_failure_summary: Option<String>,
}

struct ToolCallExecOutcome {
    success: bool,
    end_after_diff_proposal: bool,
    decision: Option<crate::types::DecisionRequestV1>,
    repeated_read_failure: bool,
}

enum CompactionOutcome {
    Applied,
    Skipped,
    Cancelled,
}

enum ProviderRoundOutcome {
    Ready {
        round: crate::ent::gateway::RoundOutcome,
        decoder: ag::model_output::ModelOutputDecoder,
        visible_output: String,
        visible_output_chars: usize,
    },
    Ended,
}

struct ResponseValidationOutcome {
    control: Result<Option<ag::model_output::ModelTurnControl>, IpcError>,
    rejected: bool,
    final_only_after_rejection: bool,
}

/// 回合工具循环执行器：持有不可变回合上下文与可变回合状态，避免跨层重复装箱/拆箱。
struct TurnToolLoopRunner<'a, R: tauri::Runtime> {
    emitter: &'a TurnEventEmitter<'a>,
    ctx: RoundContext<'a, R>,
    st: RoundState,
    /// V2 层 B 修复 (B-1): 回合第 1 轮冻结的不可变前缀，r>=2 严格只尾部追加不原地改写。
    frozen_base_messages: Vec<serde_json::Value>,
    last_runtime_context_hash: String,
    /// Phase 1: 真实 Provider Usage 锚定计量器 + LLM Compaction 防重入状态。
    token_meter: ag::token_meter::TokenMeter,
    overflow_compaction_used: bool,
    compaction_count: u32,
    /// 本回合所有模型调用的真实用量合计（仅展示，不参与授权或预算门禁）。
    usage_input_tokens: u64,
    usage_output_tokens: u64,
    usage_observed: bool,
}


use ag::core::scheduler::{plan_tool_batch_segments, ToolBatchSegment};

impl<'a, R: tauri::Runtime> TurnToolLoopRunner<'a, R> {
    fn advance_or_settle(&mut self, event: ag::tool::ToolLoopEvent) -> bool {
        match advance_tool_loop(
            &self.ctx.app,
            &self.ctx.turn_id,
            &mut self.st.tool_loop_state,
            event,
        ) {
            Ok(_) => true,
            Err(error) => {
                self.settle_error(&error);
                false
            }
        }
    }

    fn settle_error(&self, error: &IpcError) {
        settle_and_emit_ag_turn_error(
            self.ctx.state,
            self.st.task_run_id.as_deref(),
            self.emitter,
            &self.ctx.terminal_latch,
            &self.ctx.app,
            &self.ctx.turn_id,
            error,
        );
    }

    /// 本回合展示用用量合计；没有任何一轮观测到 usage 时不展示。
    fn turn_usage(&self) -> Option<crate::ipc::TurnUsage> {
        self.usage_observed.then_some(crate::ipc::TurnUsage {
            input_tokens: self.usage_input_tokens,
            output_tokens: self.usage_output_tokens,
        })
    }

    fn finish_cancelled(&self) {
        finish_cancelled_turn(
            self.ctx.state,
            &self.ctx.app,
            self.emitter,
            &self.ctx.terminal_latch,
            &self.ctx.turn_id,
            self.st.task_run_id.as_deref(),
            self.st.turn_state,
        );
    }

    fn cancel_between_rounds(&mut self) -> Result<(), IpcError> {
        if !ag::tool::is_terminal(self.st.tool_loop_state)
            && !self.advance_or_settle(ag::tool::ToolLoopEvent::Cancel)
        {
            return Ok(());
        }
        self.finish_cancelled();
        Ok(())
    }

    fn finish_failed_round(&mut self, error: &IpcError) {
        if !self.advance_or_settle(ag::tool::ToolLoopEvent::LoopError) {
            return;
        }
        self.settle_error(error);
    }


    /// 处理本轮 Done 结果：应用控制、澄清停放、终态工具检查与 final 收尾。
    /// 该分支必然结束本轮；状态转移/结算仍在本函数内完成，错误按原路径传播。
    fn handle_done_round(
        &mut self,
        control: ag::model_output::ModelTurnControl,
        visible_output: &str,
        stop_reason: &str,
        model_call_ordinal: usize,
    ) -> Result<(), IpcError> {
        if self.ctx.cancelled.load(Ordering::Acquire) {
            let _ = advance_tool_loop(
                &self.ctx.app,
                &self.ctx.turn_id,
                &mut self.st.tool_loop_state,
                ag::tool::ToolLoopEvent::Cancel,
            );
            self.finish_cancelled();
            return Ok(());
        }
        let structure_warning = ag::model_output::answer_structure_warning(visible_output);
        self.emitter.record_internal(
            "answer_delivery_observed",
            serde_json::json!({
                "roundIndex": model_call_ordinal,
                "stopReason": stop_reason,
                "textUtf8Bytes": visible_output.len(),
                "textSha256": ag::context::sha256_text(visible_output),
                "contentBasis": "visible_body_excluding_control",
                "answerStructureWarning": structure_warning,
            }),
        )?;
        if let Err(error) = apply_control_and_observe(
            self.ctx.state,
            self.emitter,
            &self.ctx.terminal_latch,
            &self.ctx.session_id,
            &self.ctx.workspace_id_for_turn,
            &self.ctx.turn_id,
            &self.ctx.explicit_edit_target_set,
            &mut self.st.task_run_id,
            &mut self.st.intent_result,
            &control,
            self.ctx.raw_prompt.as_str(),
            &self.ctx.history,
            &self.st.messages,
            self.ctx.active_doc_path.as_deref(),
            &self.ctx.reference_envelopes,
            &self.st.continuation_messages,
        ) {
            self.finish_failed_round(&error);
            return Ok(());
        }
        match control.next_action {
            ag::model_output::ModelNextAction::Clarify => {
                let clarification_question = control
                    .clarification_question
                    .expect("validated clarification must include a question");
                let continuation_messages = std::mem::take(&mut self.st.continuation_messages);
                let carryover = ResumedLoopRuntimeState {
                    working_plan: self.st.working_plan.clone(),
                    loaded_skill_ids: self.st.loaded_skill_ids.clone(),
                    loaded_skill_tokens: self.st.loaded_skill_tokens,
                    pinned_anchors: self.st.pinned_anchors.clone(),
                    completed_edits: self.st.completed_edits.clone(),
                    observed_tokens_per_kchars: self.token_meter.observed_tokens_per_kchars(),
                    visual_self_check: Some(self.st.visual_self_check.clone()),
                };
                park_clarification(
                    self.ctx.state,
                    &self.ctx.app,
                    self.emitter,
                    &self.ctx.terminal_latch,
                    &self.ctx.session_id,
                    &self.ctx.turn_id,
                    self.st.task_run_id.as_deref(),
                    &mut self.st.turn_state,
                    &self.ctx.cancelled,
                    self.st.intent_result.clone(),
                    self.ctx.raw_prompt.clone(),
                    clarification_question,
                    continuation_messages,
                    &self.ctx.workspace_id_for_turn,
                    carryover,
                    self.frozen_base_messages.clone(),
                    self.st.prompt_package.tool_manifest_hash.clone(),
                )?;
                return Ok(());
            }
            ag::model_output::ModelNextAction::Tool => {
                let error = IpcError::new(
                    "AG_MODEL_CONTROL_INVALID",
                    "无 ToolCall 的模型响应不能声明 nextAction=tool",
                    true,
                    false,
                );
                self.finish_failed_round(&error);
                return Ok(());
            }
            ag::model_output::ModelNextAction::Final => {}
        }
        let mut synthesized_completion = None;
        let effective_completion = resolve_effective_completion(
            control.completion.as_ref(),
            &mut synthesized_completion,
            &self.st.intent_result,
            self.st.proposed_diff,
            self.st.edit_blocked_reported,
            visible_output,
            self.st.write_tool_blocked.as_ref(),
        );
        if let Some(error) = terminal_tool_requirement_error(
            effective_completion.is_some(),
            self.ctx.workspace_plan_completed,
            &self.st.intent_result,
            self.st.proposed_diff,
            self.st.edit_blocked_reported,
            self.st.any_tool_called,
        ) {
            ag::dev_log::emit(
                "AG_TURN",
                "WARN",
                Some(&self.ctx.turn_id),
                None,
                None,
                "turn.terminal_tool_missing",
                &format!(
                    "code={} intent={:?} side_effect={:?} plan_completed={} proposed_diff={} any_tool={}",
                    error.code,
                    self.st.intent_result.intent_type,
                    self.st.intent_result.side_effect_intent,
                    self.ctx.workspace_plan_completed,
                    self.st.proposed_diff,
                    self.st.any_tool_called
                ),
                None,
                Some(serde_json::json!({
                    "code": &error.code,
                    "intentType": &self.st.intent_result.intent_type,
                    "sideEffectIntent": &self.st.intent_result.side_effect_intent,
                    "hasCompletion": effective_completion.is_some(),
                    "workspacePlanCompleted": self.ctx.workspace_plan_completed,
                    "proposedDiff": self.st.proposed_diff,
                    "editBlockedReported": self.st.edit_blocked_reported,
                    "anyToolCalled": self.st.any_tool_called,
                })),
            );
            self.finish_failed_round(&error);
            return Ok(());
        }
        if self.ctx.cancelled.load(Ordering::Acquire) {
            let _ = advance_tool_loop(
                &self.ctx.app,
                &self.ctx.turn_id,
                &mut self.st.tool_loop_state,
                ag::tool::ToolLoopEvent::Cancel,
            );
            self.finish_cancelled();
            return Ok(());
        }
        if !self.advance_or_settle(ag::tool::ToolLoopEvent::FinalAnswer) {
            return Ok(());
        }
        self.st.turn_state =
            ag::turn::transition(self.st.turn_state, ag::turn::TurnEvent::ModelFinal)
                .ok_or_else(sm_error)?;
        emit_ag01(&self.ctx.app, &self.ctx.turn_id, self.st.turn_state);
        finish_final_answer(
            &self.ctx.app,
            self.emitter,
            FinalAnswerFacts {
                state: self.ctx.state,
                latch: &self.ctx.terminal_latch,
                workspace_id: &self.ctx.workspace_id_for_turn,
                turn_id: &self.ctx.turn_id,
                task_run_id: self.st.task_run_id.as_deref(),
                intent: &self.st.intent_result,
                active_doc_path: self.ctx.active_doc_path.as_deref(),
                findings: &control.findings,
                any_tool_called: self.st.any_tool_called,
                completion: effective_completion,
                side_effect_intent: &control.intent.side_effect_intent,
                structure_warning,
                stop_reason,
                usage: self.turn_usage(),
            },
        )
    }


    /// 决策停放：可选 final-only 纠正、DecisionHandoff 转移、DecisionProposed 终态停放与广播。
    /// 该路径必然结束本轮；停车失败且已取消时走取消结算，其余错误向上传播。
    fn park_decision_handoff(
        &mut self,
        decision: crate::types::DecisionRequestV1,
        final_only_correction_pending: bool,
    ) -> Result<(), IpcError> {
        let mut continuation_messages = std::mem::take(&mut self.st.continuation_messages);
        if final_only_correction_pending {
            continuation_messages.push(correction_instruction_for_protocol(
                true,
                &self.ctx.transport_protocol,
            ));
        }
        let request_id = decision.request_id.clone();
        if !self.advance_or_settle(ag::tool::ToolLoopEvent::DecisionHandoff) {
            return Ok(());
        }
        self.st.turn_state =
            ag::turn::transition(self.st.turn_state, ag::turn::TurnEvent::DecisionProposed)
                .ok_or_else(sm_error)?;
        let current_task_run_id = self
            .st
            .task_run_id
            .as_deref()
            .expect("DecisionRequest must retain its TaskRun");
        let park_result = park_agent_turn_for_decision(
            self.ctx.state,
            &self.ctx.session_id,
            &self.ctx.turn_id,
            current_task_run_id,
            &request_id,
            AgentTurnRuntimeCheckpoint {
                intent: self.st.intent_result.clone(),
                initial_prompt: self.ctx.raw_prompt.clone(),
                continuation_messages,
                working_plan: self.st.working_plan.clone(),
                loaded_skill_ids: self.st.loaded_skill_ids.clone(),
                loaded_skill_tokens: self.st.loaded_skill_tokens,
                pinned_anchors: self.st.pinned_anchors.clone(),
                completed_edits: self.st.completed_edits.clone(),
                frozen_base_messages: Some(self.frozen_base_messages.clone()),
                tool_manifest_hash: Some(self.st.prompt_package.tool_manifest_hash.clone()),
                observed_tokens_per_kchars: self.token_meter.observed_tokens_per_kchars(),
                visual_self_check: Some(self.st.visual_self_check.clone()),
            },
        );
        if let Err(error) = park_result {
            if self.ctx.cancelled.load(Ordering::Acquire) {
                self.finish_cancelled();
                return Ok(());
            }
            return Err(error);
        }
        let projected = match self.emitter.emit(
            &self.ctx.terminal_latch,
            AgTurnEventPayload::DecisionRequestProposed {
                request_id: decision.request_id,
                kind: decision.kind,
                payload: decision.payload,
            },
        ) {
            Ok(projected) => projected,
            Err(error) => {
                let _ = release_failed_parked_turn(
                    self.ctx.state,
                    &self.ctx.session_id,
                    &self.ctx.turn_id,
                );
                return Err(error);
            }
        };
        if !projected {
            let _ = release_failed_parked_turn(
                self.ctx.state,
                &self.ctx.session_id,
                &self.ctx.turn_id,
            );
            return Ok(());
        }
        if let Err(error) = self.emitter.record_internal(
            "decision_wait_started",
            serde_json::json!({"requestId": request_id}),
        ) {
            let _ = release_failed_parked_turn(
                self.ctx.state,
                &self.ctx.session_id,
                &self.ctx.turn_id,
            );
            return Err(error);
        }
        emit_ag01(&self.ctx.app, &self.ctx.turn_id, self.st.turn_state);
        Ok(())
    }


    fn handle_response_rejection(
        &mut self,
        final_only: bool,
        response_rejection_kind: Option<&str>,
        error: &IpcError,
        output_decoder: &ag::model_output::ModelOutputDecoder,
        visible_output_chars: usize,
    ) -> Result<LoopFlow, IpcError> {
        self.emitter.record_internal(
            "model_control_rejected",
            serde_json::json!({
                "code": error.code, "prefixKind": output_decoder.prefix_kind(),
                "rejectionStage":"response_completion",
                "providerCompletionSeen":true, "finalOnly":final_only,
                "responseRejectionKind":response_rejection_kind,
            }),
        )?;
        // Once visible body has streamed, do not append a second answer to the same body.
        // Oversized quarantine failures also stop immediately in the callback above.
        // A response with no visible body is corrected until the model itself returns
        // final/clarify or the turn is cancelled/failed.
        if visible_output_chars > 0 {
            self.finish_failed_round(error);
            return Ok(LoopFlow::Ended);
        }
        let instruction = response_rejection_kind.map_or_else(
            || correction_instruction_for_protocol(final_only, &self.ctx.transport_protocol),
            |kind| {
                response_correction_instruction_for_protocol(
                    final_only,
                    kind,
                    &self.ctx.transport_protocol,
                )
            },
        );
        self.st.continuation_messages.push(instruction);
        if error.code == "AG_WORKSPACE_PLAN_TOOL_REQUIRED" {
            self.st.continuation_messages.push(serde_json::json!({"role":"user", "layer":"action_handoff_correction", "content":"[RUNTIME DIRECTIVE] 上一回复声明需要结构计划但未调用 plan_workspace_operation。若本轮需创建/删除/重命名/移动资源，请核对当前对象后调用 plan_workspace_operation 生成真实裁决请求；缺信息则调用 ask_user_question；若确实仅报告或阻断，请直接用自然语言如实说明原因，不得假称已执行或已进入等待，不得重放已有操作。"}));
        }
        if !self.advance_or_settle(ag::tool::ToolLoopEvent::ProtocolRejected) {
            return Ok(LoopFlow::Ended);
        }
        Ok(LoopFlow::Continue)
    }

    async fn handle_tool_calls_round(
        &mut self,
        response_control: Result<Option<ag::model_output::ModelTurnControl>, IpcError>,
        calls: Vec<crate::ent::gateway::GwToolCall>,
        reasoning_state: Option<serde_json::Value>,
        final_only_after_rejection: bool,
        model_call_ordinal: usize,
        flags: &mut ToolCallFlags,
        protocol_correction_diagnostic: &mut Option<serde_json::Value>,
    ) -> Result<LoopFlow, IpcError> {
        let output_control = response_control.expect("validated optional control");
        let prepared = match prepare_tool_batch(
            self.emitter,
            ToolBatchFacts {
                state: self.ctx.state,
                latch: &self.ctx.terminal_latch,
                session_id: &self.ctx.session_id,
                workspace_id: &self.ctx.workspace_id_for_turn,
                turn_id: &self.ctx.turn_id,
                explicit_edit_target_set: &self.ctx.explicit_edit_target_set,
                calls,
                transport_protocol: &self.ctx.transport_protocol,
                output_control,
                seen_tool_call_ids: &mut self.st.seen_tool_call_ids,
                protocol_correction_diagnostic,
                task_run_id: &mut self.st.task_run_id,
                intent_result: &mut self.st.intent_result,
                raw_prompt: &self.ctx.raw_prompt,
                history: &self.ctx.history,
                messages: &self.st.messages,
                active_doc_path: self.ctx.active_doc_path.as_deref(),
                reference_envelopes: &self.ctx.reference_envelopes,
                continuation_messages: &self.st.continuation_messages,
            },
        ) {
            Ok(prepared) => prepared,
            Err(ToolBatchFailure::Propagate(error)) => return Err(error),
            Err(ToolBatchFailure::Settle(error)) => {
                self.finish_failed_round(&error);
                return Ok(LoopFlow::Ended);
            }
        };
        let calls = prepared.calls;
        let parsed_params = prepared.parsed_params;
        let control_error = prepared.control_error;
        let native_transport = prepared.native_transport;
        let correction_counted_this_round = control_error.is_some();
        if control_error.is_some() {
            // The response-level rejection happened before the per-tool parameter
            // branch below. It still needs an explicit correction on the next model
            // request; otherwise the model sees neither the rejected arguments nor
            // the reason to rebuild them.
            if final_only_after_rejection {
                flags.final_only_correction_pending = true;
            } else {
                flags.parameter_correction_pending = true;
            }
        }
        let tool_call_requires_read = matches!(
            self.st.intent_result.side_effect_intent,
            ag::context::SideEffectIntentV2::ContentProposal
        ) && self.st.current_doc_prompt_coverage != Some("full_document")
            && !self.st.current_doc_read_confirmed;
        self.st.current_doc_requires_tool_read = tool_call_requires_read;
        self.st.any_tool_called = true;
        // 先把 assistant 的 tool_calls 入历史（OpenAI 要求 tool 结果前有对应 assistant.tool_calls）。
        let tc_json: Vec<serde_json::Value> = calls
            .iter()
            .map(|c| {
                serde_json::json!({
                    "id": c.id, "type": "function",
                    "function": { "name": c.name, "arguments": c.arguments }
                })
            })
            .collect();
        let mut assistant_tool_calls =
            serde_json::json!({ "role": "assistant", "content": null, "tool_calls": tc_json });
        // Adapter V2：原样保留厂商不透明思考签名块（Anthropic thinking+signature / Gemini thoughtSignature / DeepSeek reasoning_content），
        // 供下一轮续调经网关驱动无损回传，绝不暴露至用户可见正文。
        if let Some(rs) = reasoning_state {
            assistant_tool_calls["_reasoning_state"] = rs;
        }
        if control_error.is_none() {
            if let Some(native) = native_transport.as_ref() {
                self.emitter.record_internal(
                    "tool_transport_observed",
                    serde_json::json!({"protocolVersion":"binder-tool-batch-v1","businessCallCount":calls.len()}),
                )?;
                assistant_tool_calls["nativeBatch"] = serde_json::json!({"id":native.id,"type":"function","function":{"name":native.name,"arguments":native.arguments}});
            } else {
                self.emitter.record_internal(
                    "tool_transport_observed",
                    serde_json::json!({"protocolVersion":&self.ctx.transport_protocol,"businessCallCount":calls.len()}),
                )?;
            }
        }
        self.st.messages.push(assistant_tool_calls.clone());
        // A batch rejected before execution must remain in the internal event and
        // receipt trail, but its malformed arguments are not a useful model example.
        // Keep only the safe correction instruction in the next provider request.
        if control_error.is_none() {
            self.st.continuation_messages.push(assistant_tool_calls);
        }
        self.run_tool_call_loop(
            &calls,
            &parsed_params,
            control_error.as_ref(),
            final_only_after_rejection,
            model_call_ordinal,
            correction_counted_this_round,
            flags,
        )
        .await
    }



    fn validate_and_correct_response(
        &mut self,
        round: &crate::ent::gateway::RoundOutcome,
        decoder: &ag::model_output::ModelOutputDecoder,
        visible_output_chars: usize,
    ) -> Result<Option<ResponseValidationOutcome>, IpcError> {
        let final_only_after_rejection = correction_final_only(
            &self.st.continuation_messages,
            (
                &self.ctx.workspace_id_for_turn,
                &self.ctx.session_id,
                &self.ctx.turn_id,
            ),
        );
        let response_control = validate_round_response(
            round,
            decoder,
            self.ctx.workspace_plan_completed,
            visible_output_chars,
            self.st.any_tool_called,
            &self.st.continuation_messages,
        );
        let response_rejected = response_control.is_err();
        let response_rejection_kind = matches!(round, ent::gateway::RoundOutcome::Done { .. })
            .then(|| decoder.response_rejection_kind());
        if let Err(error) = &response_control {
            match self.handle_response_rejection(
                final_only_after_rejection,
                response_rejection_kind,
                error,
                decoder,
                visible_output_chars,
            )? {
                LoopFlow::Continue => {}
                LoopFlow::Ended => return Ok(None),
            }
        }
        Ok(Some(ResponseValidationOutcome {
            control: response_control,
            rejected: response_rejected,
            final_only_after_rejection,
        }))
    }

    /**
     * @GOV
     * codes:    BR-AG-STATE-001-RB-AG-AG-TOOL-085, BR-AG-STATE-002-RB-AG-AG-TOOL-085
     * type:     RB
     * chain:    AG-TURN, AG-TOOL
     * rules:    BR-AG-STATE-001, BR-AG-STATE-002
     * boundary: in=ValidatedRoundOutcomeAndOwnedRoundState | out=RoundOutcomeContinueWithClosedRoundOrEndedTerminal | delegate=finish_failed_round,handle_done_round,handle_tool_calls_round,close_round | consumer=BR-AG-STATE-001,BR-AG-STATE-002 | does_not=callProviderOrValidateResponse
     */
    async fn handle_round_outcome(
        &mut self,
        round: crate::ent::gateway::RoundOutcome,
        validation: ResponseValidationOutcome,
        visible_output: &str,
        model_call_ordinal: usize,
    ) -> Result<LoopFlow, IpcError> {
        let mut flags = ToolCallFlags::default();
        let mut protocol_correction_diagnostic = None;
        match round {
            _ if validation.rejected => {}
            ent::gateway::RoundOutcome::Failed(error) => {
                self.finish_failed_round(&error);
                return Ok(LoopFlow::Ended);
            }
            ent::gateway::RoundOutcome::Done { stop_reason } => {
                // 若用户在终答流式期间提交了 mid-turn steer（ag_steer_turn 已返回 Ok(true)），
                // 将已生成的可见回复与用户补充一并入 continuation 并续跑一轮，绝不静默丢弃用户输入。
                if model_call_ordinal < MAX_TOOL_LOOP_ROUNDS {
                    let pending_steers = crate::ag::turn_control::drain_active_turn_steer(
                        self.ctx.state,
                        &self.ctx.session_id,
                        &self.ctx.turn_id,
                    );
                    if !pending_steers.is_empty() {
                        if !visible_output.trim().is_empty() {
                            self.st.continuation_messages.push(serde_json::json!({
                                "role": "assistant",
                                "content": visible_output,
                            }));
                        }
                        for note in pending_steers {
                            let _ = self.emitter.record_internal(
                                "steer_injected_on_done_round",
                                serde_json::json!({ "roundIndex": model_call_ordinal }),
                            );
                            self.st.continuation_messages.push(serde_json::json!({
                                "role": "user",
                                "layer": "mid_turn_steer",
                                "content": format!("[USER STEER — FOLLOW-UP INSTRUCTION]\n{note}"),
                            }));
                        }
                        return Ok(LoopFlow::Continue);
                    }
                }
                let control = validation
                    .control
                    .expect("validated response")
                    .expect("done control");
                self.handle_done_round(control, visible_output, &stop_reason, model_call_ordinal)?;
                return Ok(LoopFlow::Ended);
            }
            ent::gateway::RoundOutcome::ToolCalls(calls, reasoning_state) => {
                match self
                    .handle_tool_calls_round(
                        validation.control,
                        calls,
                        reasoning_state,
                        validation.final_only_after_rejection,
                        model_call_ordinal,
                        &mut flags,
                        &mut protocol_correction_diagnostic,
                    )
                    .await?
                {
                    LoopFlow::Ended => return Ok(LoopFlow::Ended),
                    LoopFlow::Continue => {}
                }
            }
        }
        self.close_round(
            model_call_ordinal,
            validation.rejected,
            &flags,
            &protocol_correction_diagnostic,
        )
        .await
    }
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-072
 * type:     RB
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-AG-STATE-002
 * term_ref: TERM-AG-014, TERM-AG-015, TERM-AG-016, TERM-AG-020
 * boundary: in=RoundContextAndRoundState | out=SingleAgentTurnTerminalOrContinuedRoundFacts | delegate=cancel_between_rounds,await_round_gate,run_provider_round,run_provider_round_with_gate,validate_and_correct_response,handle_round_outcome,handle_tool_calls_round,prepare_tool_batch,run_tool_call_loop,handle_response_rejection,park_decision_handoff,execute_tool_call,record_tool_result,handle_done_round,close_round,finish_final_answer | consumer=BR-AG-STATE-002 | does_not=executeToolOutsideFreshGrantOrTreatPromptIntentAsAuthorization
 */
/// 执行回合的 provider/tool 循环：经六边形核心引擎 `ag::core::engine::run_hosted_turn`
/// 与生产端口适配器 `BinderTurnPolicyAdapter` 统一驱动。
async fn run_round_loop<R: tauri::Runtime>(
    emitter: &TurnEventEmitter<'_>,
    ctx: RoundContext<'_, R>,
    round: RoundState,
    initial_observed_tokens_per_kchars: Option<usize>,
) -> Result<(), IpcError> {
    let base_len = round
        .messages
        .len()
        .saturating_sub(round.continuation_messages.len());
    let frozen_base_messages = round.messages[..base_len].to_vec();
    let (last_runtime_context_hash, _) = runtime_context_fingerprint(
        &round.agent_context_facts,
        ctx.active_doc_path.as_deref(),
        round.active_snapshot.as_ref(),
    );
    let cancelled = ctx.cancelled.clone();
    let mut token_meter = ag::token_meter::TokenMeter::default();
    token_meter.seed_observed_tokens_per_kchars(initial_observed_tokens_per_kchars);
    let mut runner = TurnToolLoopRunner {
        emitter,
        ctx,
        st: round,
        frozen_base_messages,
        last_runtime_context_hash,
        token_meter,
        overflow_compaction_used: false,
        compaction_count: 0,
        usage_input_tokens: 0,
        usage_output_tokens: 0,
        usage_observed: false,
    };
    let mut policy = core_adapter::BinderTurnPolicyAdapter::new(&mut runner);
    let _ = ag::core::engine::run_hosted_turn(&mut policy, &cancelled)
        .await
        .map_err(core_adapter::core_to_ipc_error)?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-018
 * type:     RB
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-AG-STATE-002
 * term_ref: TERM-AG-014, TERM-AG-015, TERM-AG-016, TERM-AG-020
 * boundary: in=PreparedPromptAgentContextFactsPromptManifestCapabilityFactorsAndActiveAgentTurnWithOptionalTaskRun | out=PerToolCallCapabilityGrantValidatedToolResultsEvidenceLedgerDerivedProjectReportPendingDiffOrWorkspaceOperationDecisionRequestAndSingleAgentTurnTerminal | delegate=run_round_loop,resolve_capability_grant_v2,validate_requested_tool_for_grant,advance_tool_loop,validate_round_response,apply_control_and_observe,emit_project_report,record_tool_result,finish_cancelled_turn,execute_tool_call,refresh_tool_context,compute_scope_candidates,prepare_task_run_for_tool,preflight_tool_acquisition_allowed,resolve_execution_grant_and_decision,compute_execution_failure,prepare_tool_batch,await_round_gate,run_provider_round,terminal_tool_requirement_error,park_clarification,finish_final_answer,tool_call_receipt_identity,tool_result_references,model_tool_result_message,proposal_result_projection,settle_completed_turn | consumer=OptionalTaskRunStatus,BR-AG-STATE-002| does_not=executeToolOutsideFreshGrantOrTreatPromptIntentProjectReportOrWorkspaceOperationPlanAsAuthorization
 */
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_turn_tool_loop<R: tauri::Runtime>(
    state: &AppState,
    app: tauri::AppHandle<R>,
    on_event: tauri::ipc::Channel<AgTurnEvent>,
    cancelled: Arc<AtomicBool>,
    terminal_latch: ag::turn::TerminalLatch,
    turn_id: String,
    session_id: String,
    task_run_id: Option<String>,
    workspace_id_for_turn: String,
    provider: String,
    model: String,
    runtime_profile: String,
    prompt_package: ag::context::PromptPackageV2,
    agent_context_facts: crate::types::AgentContextFacts,
    current_doc_prompt_coverage: Option<&'static str>,
    messages: Vec<serde_json::Value>,
    tools: serde_json::Value,
    capability_factors: ag::tool_registry::CapabilityFactorsV2,
    read_ctx: ag::blocks::AgentReadContext,
    active_doc_path: Option<String>,
    explicit_edit_target_set: ag::target_set::ExplicitEditTargetSet,
    ws_root: Option<String>,
    current_doc_requires_tool_read: bool,
    intent_result: ag::context::IntentResultV2,
    continuation_messages: Vec<serde_json::Value>,
    history: Vec<ag::context::HistTurn>,
    raw_prompt: String,
    #[allow(dead_code)]
    mention_block: Option<String>,
    reference_envelopes: Vec<ag::context::PromptDataEnvelopeV1>,
    active_snapshot: Option<ag::blocks::AgentEditableSnapshot>,
    on_context_request: Option<tauri::ipc::Channel<super::turn_runtime::AgentContextRequest>>,
    resumed_state: Option<ResumedLoopRuntimeState>,
) -> Result<(), IpcError> {
    let event_emitter = TurnEventEmitter::new(&state, &on_event, &turn_id);
    let transport_protocol = event_emitter.frozen_transport_protocol()?.ok_or_else(|| {
        IpcError::new(
            "AG_MODEL_PROTOCOL_VERSION_UNSUPPORTED",
            "AgentTurn 尚未冻结模型工具传输协议",
            false,
            false,
        )
    })?;
    let model_capacity = ag::prompt_runtime::model_capacity(&provider, &model);
    let workspace_plan_completed = event_emitter.has_workspace_plan_receipt()?;
    let (open_resource_path_hashes, selection_path_hashes) = match &agent_context_facts {
        crate::types::AgentContextFacts::V1(facts) => (
            facts
                .open_docs
                .iter()
                .map(|item| ag::context::sha256_text(&item.rel_path))
                .collect::<Vec<_>>(),
            facts
                .selections
                .iter()
                .map(|item| ag::context::sha256_text(&item.rel_path))
                .collect::<Vec<_>>(),
        ),
        crate::types::AgentContextFacts::V2(facts) => (
            facts
                .open_resources
                .iter()
                .map(|item| ag::context::sha256_text(&item.rel_path))
                .collect::<Vec<_>>(),
            facts
                .selections
                .iter()
                .map(|item| ag::context::sha256_text(&item.rel_path))
                .collect::<Vec<_>>(),
        ),
    };
    event_emitter.record_internal(
        "target_resolution_inputs",
        serde_json::json!({
            "sameSessionHistorySubmittedCount": history.len(),
            "sameSessionHistoryVisible": messages.iter().any(|item| {
                matches!(item.get("layer").and_then(serde_json::Value::as_str), Some("history" | "cross_doc_history"))
            }),
            "activeTargetPresent": active_doc_path.is_some(),
            "activeTargetPathHash": active_doc_path.as_deref().map(ag::context::sha256_text),
            "openResourcePathHashes": open_resource_path_hashes,
            "selectionPathHashes": selection_path_hashes,
            "explicitReferenceEnvelopeCount": reference_envelopes.len(),
            "selectionCount": agent_context_facts.selection_count(),
            "contextRevision": agent_context_facts.revision(),
        }),
    )?;
    let proposed_diff = false;
    let edit_blocked_reported = false;
    let write_tool_blocked = None;

    // SM-AG-02 工具循环：注册/权限校验与本回合冻结的执行策略。
    // 循环经状态机驱动 + 广播 sm:SM-AG-02（ModelStreaming→ToolValidating→ToolExecuting→ResultRecording→
    // Recorded 后回归 SM-AG-01 并重新装配；FinalAnswer→LoopCompleted；达上限→LoopAborted。
    // 工具卡数据仍由 Channel 投影（互不替代）。
    use ag::tool::ToolLoopState as TlSt;
    let current_doc_read_confirmed = !current_doc_requires_tool_read;
    // AG-CTX-01：本轮是否调用过任何工具（用于区分"已读未提案"与"零工具调用"的失败文案）。
    let any_tool_called = false;
    let previous_model_calls = event_emitter.protocol_attempt_counts()?;
    let failed_read_signatures = BTreeSet::new();
    // Rejected tool IDs are still used by this AgentTurn. Do not make malformed
    // arguments model-visible merely to retain duplicate-ID protection.
    let seen_tool_call_ids = continuation_messages
        .iter()
        .filter_map(|message| {
            message
                .get("tool_calls")
                .and_then(serde_json::Value::as_array)
        })
        .flatten()
        .filter_map(|call| call.get("id").and_then(serde_json::Value::as_str))
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    // 完整 Prompt 审计只保留本次 AgentTurn 最后一次实际发给模型的请求；回合退出时由 Drop
    // 统一输出一次，避免工具续轮把前序 messages/tools 反复打印。
    let final_prompt_audit = prompt_audit_enabled().then(FinalPromptAuditLog::default);
    let tool_loop_state = TlSt::ModelStreaming;
    let capability_use_tracker = ag::tool_registry::CapabilityGrantUseTrackerV2::default();
    let turn_state = ag::turn::TurnState::Streaming;
    let round_context = RoundContext {
        state,
        app,
        cancelled,
        terminal_latch,
        turn_id: turn_id.clone(),
        session_id,
        workspace_id_for_turn,
        provider,
        model,
        runtime_profile,
        active_doc_path,
        explicit_edit_target_set,
        ws_root,
        history,
        raw_prompt,
        mention_block,
        reference_envelopes,
        on_context_request,
        transport_protocol,
        model_capacity,
        workspace_plan_completed,
        previous_model_calls,
    };
    let resumed = resumed_state.unwrap_or_default();
    let initial_observed_rate = resumed.observed_tokens_per_kchars;
    let initial_visual_self_check = resumed.visual_self_check.unwrap_or_else(|| {
        ag::visual_self_check::VisualSelfCheckContext::new(
            ag::vision_tools::supports_vision(&round_context.provider, &round_context.model),
        )
    });
    let round_state = RoundState {
        messages,
        tools,
        capability_factors,
        read_ctx,
        active_snapshot,
        intent_result,
        continuation_messages,
        task_run_id,
        failed_read_signatures,
        repeat_tool_counts: std::collections::BTreeMap::new(),
        pending_repeat_reminder: None,
        pending_vision_attachments: Vec::new(),
        visual_self_check: initial_visual_self_check,
        current_round_index: 0,
        consecutive_all_fail_rounds: 0,
        wind_down_injected: false,
        seen_tool_call_ids,
        tool_loop_state,
        turn_state,
        current_doc_prompt_coverage,
        current_doc_requires_tool_read,
        current_doc_read_confirmed,
        any_tool_called,
        proposed_diff,
        edit_blocked_reported,
        write_tool_blocked,
        final_prompt_audit,
        capability_use_tracker,
        prompt_package,
        agent_context_facts,
        loaded_skill_ids: resumed.loaded_skill_ids,
        loaded_skill_tokens: resumed.loaded_skill_tokens,
        working_plan: resumed.working_plan,
        pinned_anchors: resumed.pinned_anchors,
        completed_edits: resumed.completed_edits,
        queried_docx_catalog_keys: BTreeSet::new(),
        docx_catalog_call_count: 0,
    };
    run_round_loop(&event_emitter, round_context, round_state, initial_observed_rate).await
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-STATE-002
    #[test]
    fn correction_final_only_distinguishes_read_and_non_read_calls() {
        // V2 B-3: correction_final_only 不再一刀切冻结工具（保 KV-Cache）；
        // 底层 has_non_read_calls 仍精确区分只读与非只读调用。
        assert!(!has_non_read_calls(
            &[
                serde_json::json!({"role":"assistant","tool_calls":[{"function":{"name":"workspace_glob"}}]})
            ],
            ("w", "s", "t")
        ));
        assert!(has_non_read_calls(
            &[
                serde_json::json!({"role":"assistant","tool_calls":[{"function":{"name":"plan_workspace_operation"}}]})
            ],
            ("w", "s", "t")
        ));
        assert!(!correction_final_only(
            &[
                serde_json::json!({"role":"assistant","tool_calls":[{"function":{"name":"plan_workspace_operation"}}]})
            ],
            ("w", "s", "t")
        ));
    }

    // covers: BR-AG-STATE-001, BR-AG-STATE-002
    #[test]
    fn text_tool_action_correction_is_specific_and_never_grants_execution() {
        let instruction = response_correction_instruction(false, "text_tool_action");
        let content = instruction["content"].as_str().unwrap();
        assert_eq!(instruction["role"], "user");
        assert_eq!(instruction["layer"], "protocol_correction");
        assert!(content.contains("没有原生工具调用"));
        assert!(content.contains("binder_tool_batch"));
        assert!(content.contains("该文本未触发工具"));
        assert!(!content.contains("</｜｜DSML｜｜"));
        let frozen = response_correction_instruction(true, "text_tool_action");
        assert_eq!(frozen["layer"], "protocol_correction_final_only");
        assert!(frozen["content"]
            .as_str()
            .unwrap()
            .contains("当前工具权限已冻结"));
        assert!(!frozen["content"]
            .as_str()
            .unwrap()
            .contains("下一响应必须调用"));
    }

    // covers: BR-AG-STATE-002, BR-SYS-STATE-007
    #[test]
    fn correction_uses_owned_pre_execution_receipt_not_transport_name() {
        let call = serde_json::json!({"id":"batch-1","function":{"name":ag::model_output::TOOL_BATCH_NAME}});
        let assistant = serde_json::json!({"role":"assistant","tool_calls":[call]});
        let receipt = serde_json::json!({"version":"tool-call-receipt-v1","workspaceId":"w","sessionId":"s","turnId":"t",
            "toolCallId":"batch-1","toolName":ag::model_output::TOOL_BATCH_NAME,"capabilityId":"unregistered","grantId":"g","attempt":1,
            "executionStatus":"rejected","completionStatus":"blocked","effectStatus":"not_started","references":[],"evidenceIds":[],
            "failure":{"code":"AG_MODEL_CONTROL_INVALID","retriable":true,"reauthRequired":false},"nextAction":"respond_blocked"});
        let reply = |receipt: &serde_json::Value| serde_json::json!({"role":"tool","tool_call_id":"batch-1","content":serde_json::json!({"executionReceipt":receipt}).to_string()});
        assert!(has_non_read_calls(&[assistant.clone()], ("w", "s", "t")));
        assert!(!has_non_read_calls(
            &[assistant.clone(), reply(&receipt)],
            ("w", "s", "t")
        ));
        for (field, value) in [
            ("workspaceId", serde_json::json!("other")),
            ("sessionId", serde_json::json!("other")),
            ("turnId", serde_json::json!("other")),
            ("toolCallId", serde_json::json!("other")),
            ("toolName", serde_json::json!("read_doc")),
            ("effectStatus", serde_json::json!("unknown")),
            ("effectStatus", serde_json::json!("resource_executed")),
            ("executionStatus", serde_json::json!("succeeded")),
            ("completionStatus", serde_json::json!("waiting")),
            (
                "references",
                serde_json::json!([{"kind":"pending_diff","id":"d"}]),
            ),
            ("evidenceIds", serde_json::json!(["e"])),
            ("failure", serde_json::Value::Null),
        ] {
            let mut changed = receipt.clone();
            changed[field] = value;
            assert!(
                has_non_read_calls(&[assistant.clone(), reply(&changed)], ("w", "s", "t")),
                "unsafe receipt field {field}"
            );
        }
        assert!(has_non_read_calls(
            &[assistant.clone(), reply(&receipt), reply(&receipt)],
            ("w", "s", "t")
        ));
        let non_read = serde_json::json!({"role":"assistant","tool_calls":[{"id":"issued","function":{"name":"propose_edit"}}]});
        assert!(has_non_read_calls(
            &[non_read, assistant, reply(&receipt)],
            ("w", "s", "t")
        ));
    }

    #[test]
    fn read_failure_convergence_requires_same_tool_arguments_and_error() {
        let mut seen = BTreeSet::new();
        let params = serde_json::json!({"path":"oversized.txt"});
        assert!(!repeated_read_failure(
            &mut seen,
            "read_doc",
            &params,
            "AG_TOOL_RESULT_TOO_LARGE"
        ));
        assert!(repeated_read_failure(
            &mut seen,
            "read_doc",
            &params,
            "AG_TOOL_RESULT_TOO_LARGE"
        ));
        assert!(!repeated_read_failure(
            &mut seen,
            "read_doc",
            &serde_json::json!({"path":"smaller.txt"}),
            "AG_TOOL_RESULT_TOO_LARGE"
        ));
        assert!(!repeated_read_failure(
            &mut seen,
            "read_doc",
            &params,
            "AG_READ_VERSION_STALE"
        ));
    }

    // covers: BR-AG-STATE-002, BR-AG-DATA-005
    #[test]
    fn clarification_can_release_only_read_failure_guards_not_non_read_protection() {
        let guards = vec![
            serde_json::json!({"role":"system","layer":"read_failure_final_only"}),
            correction_instruction(true),
        ];
        let mut read = guards.clone();
        read.push(
            serde_json::json!({"role":"assistant","tool_calls":[{"function":{"name":"read_doc"}}]}),
        );
        checkpoint_after_read_clarification(&mut read, ("w", "s", "t"));
        assert!(!super::super::turn_prompt::final_only_continuation(&read));
        assert_eq!(read.len(), 1);
        let mut non_read = guards.clone();
        non_read.push(serde_json::json!({"role":"assistant","tool_calls":[{"function":{"name":"propose_decision"}}]}));
        checkpoint_after_read_clarification(&mut non_read, ("w", "s", "t"));
        assert!(super::super::turn_prompt::final_only_continuation(
            &non_read
        ));
        assert_eq!(non_read.len(), 3);
        let mut only_protocol = vec![correction_instruction(true)];
        checkpoint_after_read_clarification(&mut only_protocol, ("w", "s", "t"));
        assert_eq!(only_protocol.len(), 1);
    }

    // covers: BR-SYS-STATE-007, BR-AG-PERSIST-001
    #[test]
    fn safe_tool_projection_keeps_identity_but_not_document_or_edit_body() {
        let params = serde_json::json!({
            "path": "notes/a.md",
            "query": "机密查询正文",
            "new_text": "整段文档改写内容",
        });
        let safe = safe_tool_params(&params);
        assert_eq!(safe["relPath"], "notes/a.md");
        assert_eq!(
            safe["parameterKeys"],
            serde_json::json!(["new_text", "path", "query"])
        );
        let serialized = safe.to_string();
        assert!(!serialized.contains("机密查询正文"));
        assert!(!serialized.contains("整段文档改写内容"));
        assert_eq!(safe_tool_result("read_doc", true), "read_doc 执行成功");
        assert_eq!(
            safe_tool_receipt_summary("read_doc", false, false),
            "read_doc 请求受阻，工具未执行"
        );
        assert_eq!(
            safe_tool_receipt_summary("read_doc", true, false),
            "read_doc 执行失败"
        );
        // 交互式卡片仅透传安全 interactiveCard 对象，绝不透传普通工具或非卡片字段
        let card_raw = serde_json::json!({
            "ok": true,
            "outcomeKind": "interactive_card",
            "payload": {
                "interactiveCard": {
                    "kind": "byok_setup",
                    "defaultProvider": "deepseek",
                    "defaultModel": "deepseek-chat"
                },
                "extraInternal": "should-not-leak"
            }
        })
        .to_string();
        let card_out = safe_ui_card_result_payload("invoke_action", true, &card_raw)
            .expect("invoke_action interactiveCard 应透传至前端");
        let card_val: serde_json::Value = serde_json::from_str(&card_out).unwrap();
        assert_eq!(card_val["interactiveCard"]["kind"], "byok_setup");
        assert_eq!(card_val["interactiveCard"]["defaultProvider"], "deepseek");
        assert!(!card_out.contains("should-not-leak"));
        assert!(safe_ui_card_result_payload("invoke_action", false, &card_raw).is_none());
        assert!(safe_ui_card_result_payload("read_doc", true, &card_raw).is_none());
    }

    // covers: BR-AG-DATA-004, BR-AG-OBS-001
    #[test]
    fn target_resolution_diagnostics_distinguish_history_overlap_without_logging_paths() {
        let path = "qa/old-target.txt";
        let history = vec![ag::context::HistTurn {
            workspace_id: "ws".into(),
            session_id: "session".into(),
            role: "user".into(),
            content: format!("此前提过 {path}"),
            rel_path: None,
            turn_id: Some("old-turn".into()),
        }];
        let mut intent = ag::context::IntentResultV2::unresolved();
        intent
            .target_candidates
            .push(ag::context::IntentTargetCandidateV2 {
                kind: "explicit_document".into(),
                rel_path: Some(path.into()),
            });
        let visible_history = vec![serde_json::json!({
            "role": "system", "layer": "history", "content": format!("此前提过 {path}"),
        })];
        let observed = target_candidate_observation(
            &intent,
            "把那个 TXT 文件改名",
            &history,
            &visible_history,
            None,
            &[],
            &[],
        );
        assert_eq!(
            observed["candidates"][0]["sourceOverlaps"]["initialUserInput"],
            false
        );
        assert_eq!(
            observed["candidates"][0]["sourceOverlaps"]["sameSessionHistorySubmitted"],
            true
        );
        assert_eq!(
            observed["candidates"][0]["sourceOverlaps"]["sameSessionHistoryVisible"],
            true
        );
        assert_eq!(
            observed["candidates"][0]["pathHash"],
            ag::context::sha256_text(path)
        );
        assert!(!observed.to_string().contains(path));

        let query = workspace_glob_query_observation(
            &serde_json::json!({"pattern": path}),
            "把那个 TXT 文件改名",
            &history,
            &visible_history,
            None,
            &[],
            &[],
        );
        assert_eq!(query["patternShape"], "exact");
        assert_eq!(query["patternHash"], ag::context::sha256_text(path));
        assert_eq!(query["sourceOverlaps"]["sameSessionHistorySubmitted"], true);
        assert!(!query.to_string().contains(path));

        let broad = workspace_glob_query_observation(
            &serde_json::json!({"pattern": "**/*.txt"}),
            "把那个 TXT 文件改名",
            &[],
            &[],
            None,
            &[],
            &[],
        );
        assert_eq!(broad["patternShape"], "glob");
    }

    #[test]
    fn terminal_tool_requirement_distinguishes_content_and_workspace_side_effects() {
        assert!(!terminal_tool_is_missing(None, false, false));
        assert!(terminal_tool_is_missing(Some("propose_edit"), false, false,));
        assert!(!terminal_tool_is_missing(Some("propose_edit"), true, false,));
        assert!(!terminal_tool_is_missing(Some("propose_edit"), false, true,));
        assert!(terminal_tool_is_missing(
            Some("plan_workspace_operation"),
            false,
            false,
        ));
        assert_eq!(
            required_terminal_tool_error(Some("plan_workspace_operation"), false).code,
            "AG_WORKSPACE_PLAN_TOOL_REQUIRED"
        );
    }

    // covers: BR-AG-STATE-002
    // 生产状态广播只能由 advance_tool_loop 内真实转移成功后产生，防止回退为装饰性广播。
    #[test]
    fn production_tool_loop_has_one_transition_validated_state_broadcast_owner() {
        let cluster = [
            include_str!("turn_tool_loop.rs"),
            include_str!("turn_loop_batch.rs"),
            include_str!("turn_loop_budget.rs"),
            include_str!("turn_loop_provider.rs"),
            include_str!("turn_core_adapter.rs"),
        ]
        .join("\n");
        let broadcast_call = ["emit_ag02", "("].concat();
        let transition_call = ["ag::tool::transition", "("].concat();

        assert_eq!(cluster.matches(&broadcast_call).count(), 1);
        assert_eq!(cluster.matches(&transition_call).count(), 1);
    }

    // covers: BR-AG-STATE-001, BR-AG-STATE-002, BR-AG-VERIFY-001
    #[test]
    fn every_continuation_provider_call_is_reassembled_and_gate_checked() {
        let provider_src = include_str!("turn_loop_provider.rs");
        let budget_src = include_str!("turn_loop_budget.rs");
        let continuation_guard = provider_src
            .find("if _round > 0")
            .expect("continuation rounds must have an explicit guard");
        let gate = provider_src[continuation_guard..]
            .find("await_round_gate(")
            .map(|offset| continuation_guard + offset)
            .expect("continuation rounds must check Gate");
        let provider = provider_src[gate..]
            .find("run_provider_round(")
            .map(|offset| gate + offset)
            .expect("Gate must precede the provider call");
        assert!(continuation_guard < gate && gate < provider);

        let tool_round_completed = budget_src
            .rfind("TurnEvent::ToolRoundCompleted")
            .expect("ToolResult must return SM-AG-01 to Assembling");
        let rebuild = budget_src[tool_round_completed..]
            .find("record_prompt_budget(")
            .map(|offset| tool_round_completed + offset)
            .expect("ToolResult must re-measure and rebuild prompt budget");
        let assembled = budget_src[rebuild..]
            .find("TurnEvent::Assembled")
            .map(|offset| rebuild + offset)
            .expect("rebuilt PromptPackage must transition to AwaitingGate");
        assert!(tool_round_completed < rebuild && rebuild < assembled);
    }

    // covers: BR-AG-STATE-002, BR-SYS-STATE-007
    #[test]
    fn every_tool_call_recomputes_and_validates_a_bound_grant_before_executing() {
        let batch_src = [
            include_str!("turn_tool_loop.rs"),
            include_str!("turn_loop_batch.rs"),
        ]
        .join("\n");
        let boundary = batch_src
            .find("\"capability_grant_boundary\"")
            .expect("ToolCall must establish a fresh authorization boundary");
        let recompute = batch_src[boundary..]
            .find("resolve_capability_grant_v2(")
            .map(|offset| boundary + offset)
            .expect("ToolCall must recompute CapabilityGrantV2");
        let validate = batch_src[recompute..]
            .find("validate_requested_tool_for_grant(")
            .map(|offset| recompute + offset)
            .expect("fresh grant must be bound and validated");
        let manifest_guard = batch_src[validate..]
            .find("tool_was_visible")
            .map(|offset| validate + offset)
            .expect("execution cannot expand beyond the current Prompt manifest");
        let executing = batch_src[manifest_guard..]
            .find("TlEv::ValidateOk")
            .map(|offset| manifest_guard + offset)
            .expect("ToolExecuting must occur only after grant validation");
        assert!(boundary < recompute && recompute < validate && validate < executing);
    }

    // covers: BR-AG-DATA-011
    #[test]
    fn tool_receipt_projection_binds_grant_identity_and_actual_products() {
        let identity = tool_call_receipt_identity(
            "ws",
            "session",
            "turn",
            "call-1",
            "propose_edit",
            "grant-1",
        );
        assert_eq!(identity.workspace_id, "ws");
        assert_eq!(identity.session_id, "session");
        assert_eq!(identity.turn_id, "turn");
        assert_eq!(identity.tool_call_id, "call-1");
        assert_eq!(identity.tool_name, "propose_edit");
        assert_eq!(identity.grant_id, "grant-1");
        assert_eq!(identity.attempt, 1);

        let references = tool_result_references(
            vec!["diff-1".to_string(), "diff-2".to_string()],
            Some("decision-1"),
        );
        assert_eq!(references.len(), 3);
        assert_eq!(
            references[0].kind,
            crate::types::ToolCallReceiptReferenceKind::PendingDiff
        );
        assert_eq!(references[0].id, "diff-1");
        assert_eq!(
            references[2].kind,
            crate::types::ToolCallReceiptReferenceKind::DecisionRequest
        );
        assert_eq!(references[2].id, "decision-1");

        let receipt = ag::tool_exec::tool_call_receipt(
            identity,
            true,
            true,
            None,
            references,
            vec!["ev-1".to_string()],
        );
        let message =
            model_tool_result_message("call-1", "{\"ok\":true}", &["ev-1".to_string()], &receipt);
        assert_eq!(message["role"], "tool");
        assert_eq!(message["tool_call_id"], "call-1");
        let content = serde_json::from_str::<serde_json::Value>(
            message["content"]
                .as_str()
                .expect("tool content is a string"),
        )
        .expect("tool content is JSON");
        assert_eq!(content["toolResult"]["ok"], true);
        assert_eq!(content["evidenceIds"][0], "ev-1");
        assert_eq!(content["executionReceipt"]["toolCallId"], "call-1");
        assert_eq!(content["executionReceipt"]["grantId"], "grant-1");
        assert_eq!(content["executionReceipt"]["evidenceIds"][0], "ev-1");
    }

    fn test_projection(diff_id: &str) -> crate::types::DiffProjection {
        crate::types::DiffProjection {
            diff_id: diff_id.into(),
            rel_path: "notes/a.md".into(),
            patch_kind: "block_ops".into(),
            block_id: None,
            block_index: None,
            before_text: String::new(),
            after_text: String::new(),
            location_label: "…".into(),
            draft_mode: "current_editor".into(),
            snapshot_source: "active_editor".into(),
            base_session_version: Some(1),
            base_content_hash: Some("hash".into()),
            style_ops: None,
            block_ops: None,
            table_ops: None,
            image_ops: None,
            proposal_batch_id: "batch-1".into(),
            group_index: 1,
            group_count: 2,
            preview_checkpoint_required: true,
            cross_doc: None,
        }
    }

    // covers: BR-AG-DATA-012
    #[test]
    fn proposal_result_projection_derives_card_count_and_keeps_pending_semantics() {
        let mut first = test_projection("diff-1");
        first.block_ops = Some(serde_json::json!({
            "operations": [
                {"op": "insert_before", "blockId": "anchor", "afterNode": {"type": "paragraph", "attrs": {"blockId": "new-1"}, "content": []}},
                {"op": "append", "blockId": "", "afterNode": {"type": "paragraph", "attrs": {"blockId": "new-2"}, "content": []}}
            ]
        }));
        let projections = vec![first, test_projection("diff-2")];
        let result =
            proposal_result_projection("batch-1", "notes/a.md", &projections, false, 1, None);
        let summary = result["summary"].as_str().expect("summary string");
        assert!(summary.contains("第 1 批"), "{summary}");
        assert!(summary.contains("2 张"), "{summary}");
        assert!(!summary.contains("待确认"), "{summary}");
        assert_eq!(result["proposal_batch_id"], "batch-1");
        assert_eq!(result["batch_index"], 1);
        assert_eq!(result["next_anchor_block_id"], "new-2");
        assert_eq!(result["pacing_hint"], "continue");
        assert_eq!(result["diff_ids"], serde_json::json!(["diff-1", "diff-2"]));
        assert_eq!(result["rel_path"], "notes/a.md");
        assert_eq!(
            result["projections"].as_array().map(Vec::len),
            Some(projections.len())
        );
        assert!(result.get("proposal_status").is_none());
        assert!(result.get("editor_preview_status").is_none());
        assert!(result.get("disk_persistence_status").is_none());
        assert_eq!(result["preview_checkpoint_required"], false);
        assert_eq!(
            result["created_block_ids"],
            serde_json::json!(["new-1", "new-2"])
        );

        let wrap_up = proposal_result_projection(
            "batch-8",
            "notes/a.md",
            &[test_projection("diff-8")],
            false,
            8,
            Some("fallback-anchor"),
        );
        assert_eq!(wrap_up["batch_index"], 8);
        assert_eq!(wrap_up["next_anchor_block_id"], "fallback-anchor");
        assert_eq!(wrap_up["pacing_hint"], "wrap_up");
        assert_eq!(
            extract_last_proposal_anchor(
                &serde_json::json!({"replace_block": {"block_id": "rb-9"}}),
                &[],
            )
            .as_deref(),
            Some("rb-9")
        );
        assert!(result.get("health_warnings").is_none());
    }

    #[test]
    fn proposal_health_check_detects_heading_skip_bare_html_and_long_paragraph() {
        let mut md = test_projection("diff-md");
        let long_para = "字".repeat(420);
        md.after_text = format!("# 标题\n### 跳级\n<p>污染&nbsp;</p>\n```\n<p>ignored</p>\n```\n{long_para}");
        let result = proposal_result_projection("batch-h", "notes/h.md", &[md], false, 1, None);
        let warnings = result["health_warnings"]
            .as_array()
            .expect("health_warnings array");
        assert_eq!(warnings.len(), 3, "{warnings:?}");
        assert!(warnings[0].as_str().unwrap().contains("H1 → H3"));
        assert!(warnings[1].as_str().unwrap().contains("裸 HTML"));
        assert!(warnings[2].as_str().unwrap().contains("420 字符"));
        assert!(result["summary"].as_str().unwrap().contains("自检提醒"));

        let mut docx = test_projection("diff-docx");
        docx.after_text = "<p>正常HTML投影</p>".to_string();
        let clean_docx =
            proposal_result_projection("batch-d", "docs/d.docx", &[docx], false, 1, None);
        assert!(clean_docx.get("health_warnings").is_none());
    }

    #[test]
    fn stream_timeout_retry_only_before_visible_output() {
        let timeout =
            crate::ipc::IpcError::new("AG_GW_STREAM_TIMEOUT", "模型流未完整结束", true, false);
        assert!(stream_timeout_is_retryable(&timeout, 0, 1));
        assert!(stream_timeout_is_retryable(&timeout, 0, 2));
        assert!(stream_timeout_is_retryable(&timeout, 0, 3));
        assert!(!stream_timeout_is_retryable(&timeout, 0, 4));
        assert!(!stream_timeout_is_retryable(&timeout, 1, 1));
        let rate_limit = crate::ipc::IpcError::new("AG_GW_HTTP_429", "限流", false, false);
        assert!(stream_timeout_is_retryable(&rate_limit, 0, 1));
        assert!(stream_timeout_is_retryable(&rate_limit, 0, 3));
        assert!(!stream_timeout_is_retryable(&rate_limit, 0, 4));
        assert!(!stream_timeout_is_retryable(&rate_limit, 1, 1));
        let server_err = crate::ipc::IpcError::new("HTTP_503", "上游繁忙", true, false);
        assert!(stream_timeout_is_retryable(&server_err, 0, 1));
        let bad_req = crate::ipc::IpcError::new("AG_GW_HTTP_400", "参数错误", false, false);
        assert!(!stream_timeout_is_retryable(&bad_req, 0, 1));
        let delay1 = compute_retry_backoff_ms(1, "turn-backoff");
        let delay2 = compute_retry_backoff_ms(2, "turn-backoff");
        let delay3 = compute_retry_backoff_ms(3, "turn-backoff");
        assert!((450..=550).contains(&delay1));
        assert!((900..=1100).contains(&delay2));
        assert!((1800..=2200).contains(&delay3));
        let other = crate::ipc::IpcError::new("AG_GW_STREAM", "流中断", true, false);
        assert!(!stream_timeout_is_retryable(&other, 0, 1));
        let stream_err = crate::ipc::IpcError::new("GW_STREAM_ERR", "流异常结束", true, false);
        assert!(stream_timeout_is_retryable(&stream_err, 0, 1));
        assert!(!stream_timeout_is_retryable(&stream_err, 1, 1));
        let length = crate::ipc::IpcError::new(
            "AG_GW_STREAM_INCOMPLETE",
            "模型输出因长度限制提前结束（length）；参数不完整",
            true,
            false,
        );
        assert!(stream_length_truncation(&length));
        assert!(stream_timeout_is_retryable(&length, 0, 1));
        assert!(!stream_timeout_is_retryable(&length, 0, 2));
        assert!(!stream_timeout_is_retryable(&length, 1, 1));
        let other_incomplete = crate::ipc::IpcError::new(
            "AG_GW_STREAM_INCOMPLETE",
            "模型在完整答复前停止",
            true,
            false,
        );
        assert!(!stream_length_truncation(&other_incomplete));
        assert!(!stream_timeout_is_retryable(&other_incomplete, 0, 1));
    }

    // covers: BR-AG-STATE-005
    #[test]
    fn completion_settlement_keeps_partial_active_but_marks_blocked_and_report_only_failed() {
        let none = ag::context::SideEffectIntentV2::None;
        let proposal = ag::context::SideEffectIntentV2::ContentProposal;
        let completion = |status: &str| ag::model_output::ModelCompletion {
            status: status.to_string(),
            reason: "test".to_string(),
            reason_code: None,
        };
        assert!(!completion_settles_as_failed(
            Some(&completion("partial")),
            &none
        ));
        assert!(completion_settles_as_failed(
            Some(&completion("blocked")),
            &none
        ));
        assert!(completion_settles_as_failed(
            Some(&completion("report_only")),
            &proposal
        ));
        assert!(!completion_settles_as_failed(
            Some(&completion("report_only")),
            &none
        ));
        assert!(!completion_settles_as_failed(
            Some(&completion("completed")),
            &proposal
        ));
        assert!(!completion_settles_as_failed(None, &proposal));

        assert_eq!(
            completed_turn_stop_reason(None, Some("warning"), "stop"),
            "answer_incomplete"
        );
        let partial = completion("partial");
        assert_eq!(
            completed_turn_stop_reason(Some(&partial), None, "stop"),
            "partial"
        );
        assert_eq!(completed_turn_stop_reason(None, None, "stop"), "stop");
    }

    // covers: BR-AG-DATA-013
    #[test]
    fn round_response_validation_rejects_final_only_tools_and_defers_failed_rounds() {
        let decoder = ag::model_output::ModelOutputDecoder::default();
        let failed = ent::gateway::RoundOutcome::Failed(IpcError::new(
            "AG_GATEWAY_TEST",
            "test transport failure",
            false,
            false,
        ));
        assert!(
            validate_round_response(&failed, &decoder, false, 0, false, &[])
                .expect("failed round has no control")
                .is_none()
        );

        let tools = ent::gateway::RoundOutcome::ToolCalls(Vec::new(), None);
        let final_only = vec![serde_json::json!({
            "role": "system",
            "layer": "read_failure_final_only",
        })];
        let error = validate_round_response(&tools, &decoder, false, 0, false, &final_only)
            .expect_err("final-only continuation must reject tool calls");
        assert_eq!(error.code, "AG_MODEL_CONTROL_INVALID");
        assert!(validate_round_response(&tools, &decoder, false, 0, false, &[]).is_ok());
    }

    // covers: BR-AG-STATE-002
    // 同批多 ToolCall 必须经 nextToolCall 转移；直接赋值状态只允许出现在每次激活起点。
    #[test]
    fn multi_tool_call_batch_uses_transition_instead_of_direct_state_reset() {
        let source = include_str!("turn_tool_loop.rs");
        let main_prod = &source[..source
            .rfind("#[cfg(test)]")
            .expect("test module starts after production code")];
        let production = format!(
            "{main_prod}\n{}\n{}\n{}\n{}",
            include_str!("turn_loop_budget.rs"),
            include_str!("turn_loop_provider.rs"),
            include_str!("turn_loop_batch.rs"),
            include_str!("turn_core_adapter.rs"),
        );
        let next = production
            .find("TlEv::NextToolCall")
            .expect("同批下一 ToolCall 必须有显式转移");
        let branch = production[..next]
            .rfind("let has_more_calls")
            .expect("NextToolCall 必须位于同批剩余调用判断之后");
        assert!(branch < next);
        assert_eq!(
            production
                .matches("tool_loop_state = TlSt::ModelStreaming")
                .count(),
            2,
            "唯一允许的直接赋值是初始状态与每次 provider 激活起点"
        );
    }

    #[test]
    fn execution_failure_priority_and_guard_projection_are_stable() {
        let control = IpcError::new("AG_CONTROL", "control failure", true, false);
        let refresh = IpcError::new("AG_CONTEXT", "context failure", true, false);
        let scope: Result<Option<Vec<String>>, IpcError> =
            Err(IpcError::new("WS_SCOPE", "scope failure", false, false));
        let task = IpcError::new("AG_TASK", "task failure", true, false);

        let (failure, guard) = compute_execution_failure(
            Some(&control),
            true,
            Some(&ag::tool::ToolDecision::InvalidArguments {
                field: "operations",
                constraint: "required",
                message: "missing".into(),
            }),
            "read_doc",
            &serde_json::json!({}),
            true,
            Some(&refresh),
            &scope,
            Some(&task),
        );
        assert_eq!(failure.expect("control error wins").code, "AG_CONTROL");
        assert_eq!(guard.as_deref(), Some("[AG_CONTEXT] context failure"));

        let (failure, guard) = compute_execution_failure(
            None,
            false,
            None,
            "read_doc",
            &serde_json::json!({}),
            false,
            None,
            &scope,
            Some(&task),
        );
        assert_eq!(
            failure.expect("scope error wins over task").code,
            "WS_SCOPE"
        );
        assert_eq!(guard.as_deref(), Some("scope failure"));
    }

    #[test]
    fn terminal_tool_requirement_error_matches_existing_terminal_semantics() {
        // V2 拆门禁 #1: 正常 Final 回复不再因未调写工具而强行报 AG_EDIT_TOOL_REQUIRED / AG_WORKSPACE_PLAN_TOOL_REQUIRED。
        let mut intent = ag::context::IntentResultV2::unresolved();
        intent.side_effect_intent = ag::context::SideEffectIntentV2::ContentProposal;
        assert!(
            terminal_tool_requirement_error(true, false, &intent, false, false, false).is_none()
        );
        assert!(
            terminal_tool_requirement_error(false, false, &intent, false, false, false).is_none()
        );
        assert!(
            terminal_tool_requirement_error(false, false, &intent, true, false, false).is_none()
        );
        intent.side_effect_intent = ag::context::SideEffectIntentV2::StructurePlan;
        assert!(
            terminal_tool_requirement_error(false, true, &intent, false, false, false).is_none()
        );
        assert!(
            terminal_tool_requirement_error(false, false, &intent, false, false, false).is_none()
        );
        intent.side_effect_intent = ag::context::SideEffectIntentV2::None;
        assert!(
            terminal_tool_requirement_error(false, false, &intent, false, false, false).is_none()
        );
    }

    // covers: BR-AG-STATE-005
    // covers: BR-AG-DATA-003
    #[test]
    fn write_tool_blocked_synthesizes_blocked_completion_instead_of_edit_tool_required() {
        let mut intent = ag::context::IntentResultV2::unresolved();
        intent.side_effect_intent = ag::context::SideEffectIntentV2::ContentProposal;
        let blocked = build_write_tool_blocked_fact(
            "既有文档 2026_Q4客户端架构重构方案.docx 不在当前 ExplicitEditTargetSet",
            None,
        );
        assert_eq!(blocked.reason_code.as_deref(), Some("missing_authorization"));

        let mut storage = None;
        let effective = resolve_effective_completion(
            None,
            &mut storage,
            &intent,
            false,
            false,
            "目标文档不在授权范围内，无法修改。",
            Some(&blocked),
        )
        .expect("synthesized blocked completion");
        assert_eq!(effective.status, "blocked");
        assert_eq!(
            effective.reason_code.as_deref(),
            Some("missing_authorization")
        );
        assert!(
            terminal_tool_requirement_error(true, false, &intent, false, false, true).is_none()
        );

        // 未发生写工具被拒且未提供 completion 时，仍必须触发 AG_EDIT_TOOL_REQUIRED。
        let mut empty_storage = None;
        assert!(resolve_effective_completion(
            None,
            &mut empty_storage,
            &intent,
            false,
            false,
            "只读了文档，尚未调用 propose_edit。",
            None,
        )
        .is_none());
    }

    #[test]
    fn patch_tool_result_next_base_updates_object_tool_result_and_summary() {
        let identity = tool_call_receipt_identity(
            "ws",
            "session",
            "turn",
            "call-edit-1",
            "propose_edit",
            "grant-1",
        );
        let receipt = ag::tool_exec::tool_call_receipt(identity, true, true, None, vec![], vec![]);
        let projection = proposal_result_projection(
            "batch-1",
            "notes/a.md",
            &[test_projection("diff-1")],
            false,
            1,
            None,
        );
        let mut message = model_tool_result_message(
            "call-edit-1",
            &projection.to_string(),
            &[],
            &receipt,
        );
        assert!(!patch_tool_result_next_base(
            &mut message,
            "other-call-id",
            9,
            "hash-9"
        ));
        assert!(patch_tool_result_next_base(
            &mut message,
            "call-edit-1",
            9,
            "hash-9"
        ));
        let content: serde_json::Value =
            serde_json::from_str(message["content"].as_str().unwrap()).unwrap();
        assert_eq!(content["toolResult"]["next_base"]["sessionVersion"], 9);
        assert_eq!(content["toolResult"]["next_base"]["contentHash"], "hash-9");
        assert!(content["toolResult"]["summary"]
            .as_str()
            .unwrap()
            .contains("sessionVersion=9, contentHash=hash-9"));
    }

    #[test]
    fn v2_retry_backoff_and_cancellation_behavior() {
        // 1. 瞬态错误判定与重试上限 (MAX_TRANSIENT_RETRIES = 3)
        for code in ["AG_GW_HTTP_429", "HTTP_429", "AG_GW_HTTP_502", "AG_GW_HTTP_503", "HTTP_504"] {
            let err = IpcError::new(code, "transient", true, false);
            assert!(stream_timeout_is_retryable(&err, 0, 1), "{code} attempt 1 should retry");
            assert!(stream_timeout_is_retryable(&err, 0, 3), "{code} attempt 3 should retry");
            assert!(!stream_timeout_is_retryable(&err, 0, 4), "{code} attempt 4 should stop");
            assert!(!stream_timeout_is_retryable(&err, 5, 1), "{code} with visible output must not retry");
        }
        let non_retryable = IpcError::new("AG_GW_HTTP_400", "bad request", false, false);
        assert!(!stream_timeout_is_retryable(&non_retryable, 0, 1));
        let local_500 = IpcError::new("AG_GW_HTTP_500", "local gateway 500", false, false);
        assert!(!stream_timeout_is_retryable(&local_500, 0, 1));

        // 2. 指数退避 + ±10% 抖动范围与上限
        let d1 = compute_retry_backoff_ms(1, "turn-v1");
        let d2 = compute_retry_backoff_ms(2, "turn-v1");
        let d3 = compute_retry_backoff_ms(3, "turn-v1");
        let d8 = compute_retry_backoff_ms(8, "turn-v1");
        assert!((450..=550).contains(&d1), "attempt 1 backoff {d1} out of [450, 550]");
        assert!((900..=1100).contains(&d2), "attempt 2 backoff {d2} out of [900, 1100]");
        assert!((1800..=2200).contains(&d3), "attempt 3 backoff {d3} out of [1800, 2200]");
        assert!(d8 <= RETRY_MAX_DELAY_MS, "backoff {d8} exceeded cap");

        // 3. 退避期间取消可立即中断（<400ms 退出，不傻等 5000ms）
        tauri::async_runtime::block_on(async {
            let not_cancelled = Arc::new(AtomicBool::new(false));
            assert!(await_retry_backoff(60, &not_cancelled).await);

            let cancelled = Arc::new(AtomicBool::new(false));
            let trigger = cancelled.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(60));
                trigger.store(true, Ordering::Release);
            });
            let started = std::time::Instant::now();
            let completed = await_retry_backoff(5_000, &cancelled).await;
            let elapsed = started.elapsed();
            assert!(!completed, "cancelled backoff must return false");
            assert!(
                elapsed < std::time::Duration::from_millis(400),
                "cancelled backoff took too long: {elapsed:?}"
            );
        });
    }

    #[test]
    fn v2_prune_old_tool_results_respects_70_percent_budget_and_tail_protection() {
        let tools = serde_json::json!([]);
        let big_old_tool = format!("OLD_HEAD_{}_OLD_TAIL", "A".repeat(12_000));
        let big_recent_tool = format!("RECENT_HEAD_{}_RECENT_TAIL", "B".repeat(12_000));
        let make_messages = || {
            vec![
                serde_json::json!({"role": "system", "content": "sys"}),
                serde_json::json!({"role": "user", "content": "req"}),
                serde_json::json!({"role": "tool", "tool_call_id": "call-old", "content": big_old_tool}),
                serde_json::json!({"role": "assistant", "content": "step 1"}),
                serde_json::json!({"role": "tool", "tool_call_id": "call-recent", "content": big_recent_tool}),
                serde_json::json!({"role": "assistant", "content": "step 2"}),
                serde_json::json!({"role": "user", "content": "follow up"}),
            ]
        };

        // 1. 预算充足（<70%）：零裁剪，字节完全不变
        let mut under_budget = make_messages();
        let before = under_budget.clone();
        let (_est, pruned) = prune_old_tool_results_if_needed(&mut under_budget, &tools, 100_000);
        assert_eq!(pruned, 0);
        assert_eq!(under_budget, before);

        // 2. 超过 70% 预算（~6000 tokens > 70% of 8000）：仅裁剪非最后 4 条的旧 tool 结果
        let mut over_budget = make_messages();
        let (after_est, pruned) = prune_old_tool_results_if_needed(&mut over_budget, &tools, 8_000);
        assert_eq!(pruned, 1, "应只裁剪 1 条较早的超大 tool 消息");
        assert!(after_est < 6_000, "裁剪后估算 token 应下降");
        assert_eq!(over_budget[2]["tool_call_id"], "call-old");
        let pruned_text = over_budget[2]["content"].as_str().unwrap();
        assert!(pruned_text.starts_with("OLD_HEAD_"));
        assert!(pruned_text.contains("较早工具输出中间已裁剪"));
        assert!(pruned_text.ends_with("_OLD_TAIL"));
        // 最近 4 条内的超大 tool 结果必须受到保护，不得裁剪
        assert_eq!(over_budget[4]["content"].as_str().unwrap(), big_recent_tool);
    }

    // covers: BR-AG-STATE-002
    #[test]
    fn production_max_tool_loop_rounds_matches_core_engine_limit() {
        assert_eq!(
            MAX_TOOL_LOOP_ROUNDS,
            ag::core::engine::CoreTurnConfig::default().max_rounds
        );
        assert_eq!(MAX_TOOL_LOOP_ROUNDS, 150);
        assert_eq!(CONSECUTIVE_ALL_FAIL_ROUNDS_LIMIT, 4);

        let sample = serde_json::json!({
            "path": "a.md",
            "path_a": "b.md",
            "path_b": "a.md",
            "source_path": "c.txt"
        });
        let paths = super::super::turn_runtime::extract_tool_context_paths(&sample);
        assert_eq!(paths, vec!["a.md", "b.md", "c.txt"]);
    }

    // covers: BR-AG-STATE-002
    #[test]
    fn repeat_tool_call_detector_canonicalizes_keys_and_escalates_at_3_and_5() {
        let mut counts = std::collections::BTreeMap::new();
        let a = serde_json::json!({"path": "a.md", "view": "text", "limit_chars": 2000});
        let b = serde_json::json!({"limit_chars": 2000, "view": "text", "path": "a.md"});
        assert_eq!(
            canonical_tool_signature("read_doc", &a),
            canonical_tool_signature("read_doc", &b)
        );
        assert!(record_repeat_tool_call(&mut counts, "read_doc", &a).is_none());
        assert!(record_repeat_tool_call(&mut counts, "read_doc", &b).is_none());
        let third = record_repeat_tool_call(&mut counts, "read_doc", &a)
            .expect("第 3 次相同参数调用应触发温和提醒");
        assert_eq!(third.0, 3);
        assert!(third.1.contains("提醒"));
        assert!(record_repeat_tool_call(&mut counts, "read_doc", &b).is_none());
        let fifth = record_repeat_tool_call(&mut counts, "read_doc", &a)
            .expect("第 5 次相同参数调用应触发强提醒");
        assert_eq!(fifth.0, 5);
        assert!(fifth.1.contains("警告"));
    }

    // covers: BR-AG-STATE-002
    #[test]
    fn write_barrier_segment_planner_splits_mixed_read_and_write_batches() {
        assert_eq!(
            plan_tool_batch_segments(&[true, true, false, true, true, false]),
            vec![
                ToolBatchSegment::ReadRange { start: 0, end: 2 },
                ToolBatchSegment::Exclusive(2),
                ToolBatchSegment::ReadRange { start: 3, end: 5 },
                ToolBatchSegment::Exclusive(5),
            ]
        );
        assert_eq!(
            plan_tool_batch_segments(&[true, true, true]),
            vec![ToolBatchSegment::ReadRange { start: 0, end: 3 }]
        );
        assert_eq!(
            plan_tool_batch_segments(&[false, false]),
            vec![ToolBatchSegment::Exclusive(0), ToolBatchSegment::Exclusive(1)]
        );
    }

    // covers: BR-AG-DATA-005
    #[test]
    fn shrink_session_history_decrements_remaining_excess_and_preserves_newest_turn() {
        let tools = serde_json::json!([]);
        let oldest = format!("OLD_HEAD{}OLD_TAIL", "甲".repeat(6_000));
        let newest = format!("NEW_HEAD{}NEW_TAIL", "乙".repeat(6_000));
        let mut messages = vec![
            serde_json::json!({"role": "system", "layer": "system", "content": "SYS"}),
            serde_json::json!({"role": "assistant", "layer": "session_history", "content": oldest}),
            serde_json::json!({"role": "assistant", "layer": "session_history", "content": newest.clone()}),
            serde_json::json!({"role": "user", "layer": "current_user", "content": "继续"}),
        ];
        // 当前约 ~4,500+ tokens；设置上限为 3,800 tokens，收缩第一条历史即可满足预算，不应误伤最新一条历史。
        let before_est = ag::context::measure_prompt_budget(&messages, &tools).estimated_tokens;
        let limit = before_est.saturating_sub(800);
        let shrunk = shrink_session_history_if_exceeded(&mut messages, &tools, limit);
        assert!(shrunk);
        assert!(messages[1]["content"].as_str().unwrap().contains("非完整消息"));
        assert_eq!(
            messages[2]["content"].as_str().unwrap(),
            newest.as_str(),
            "newest session_history turn must remain intact once excess budget is reclaimed"
        );
    }
}
