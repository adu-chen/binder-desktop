//! WP-AE-07 / WP-AE-09 · `discover_actions` 与 `invoke_action` 元工具实现。
//!
//! 承接 A-AG-I-P-01 §13（BR-AG-DATA-018 / TERM-AG-030）与
//! A-AG-M-S-01 §4.2（BR-AG-STATE-007 / SM-AG-02 策略分流）：
//! - `discover_actions`：在本地确定性检索 `ActionRegistryHub`（< 5ms，零云端调用）；
//! - `invoke_action`：执行存在性检查 → `params_schema` 字段级校验 → 动态冲突探测 →
//!   `ActionPolicyEngine` 裁决（5 分支）→ `ActionRouter` 双路路由执行。

use crate::action_engine::registry::ActionRegistryHub;
use crate::action_engine::router::{
    dispatch_backend_action, dispatch_frontend_ui_action, ActionRouterContext,
};
use crate::action_engine::spec::{
    validate_action_params, ActionDomain, ActionInvokeResult, ActionOutcomeKind, ActionRuntime,
    SideEffectTier,
};
use crate::ag::action_providers::{compute_draft_rel_path, compute_export_dest_rel_path};
use crate::ag::blocks::AgentReadContext;
use crate::ag::policy_engine::{
    evaluate_action_policy, is_collaborative_gated_file_creation_action, ActionPolicyContext,
    PolicyDecision,
};
use crate::ag::tool_registry::AgentPermissionLevel;
use crate::ipc::IpcError;
use crate::workspace::resolve_in_workspace;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

/// OpenAI function-calling schema for `discover_actions`（常驻 L1 元原语）。
pub fn discover_actions_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "discover_actions",
            "description": "按中英文关键词与领域检索 Binder 统一应用动作注册表（涵盖文档质检/草稿派生/导出/表格会话（新建工作簿、样式布局、合并、行列、排序去重）/新建演示文稿/计算/知识库/模板/时间轴、前端视图导览与模型配置/系统能力）。遇到常驻工具未直接覆盖的需求或用户询问软件功能时优先调用本工具查证实时可用动作、参数 Schema、副作用分级与挂载状态。新建 .xlsx/.pptx 二进制文档、工作簿样式与布局编辑必须经本工具查到 doc.create_xlsx / doc.create_pptx / workbook.* 后再 invoke_action 执行。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "中英文检索关键词，如「导出pdf」「创建草稿」「新建表格」「合并单元格」「标尺」「时间轴」「模型配置」「统计计算」「知识库」"
                    },
                    "domain": {
                        "type": "string",
                        "enum": ["document", "workspace", "history", "export", "view", "visual", "asset", "system"],
                        "description": "可选领域过滤"
                    },
                    "include_guide_only": {
                        "type": "boolean",
                        "description": "是否包含仅导览受保护功能（默认 true，便于精准指路）"
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条数，默认 5，最大 8"
                    }
                },
                "required": ["query"]
            }
        }
    })
}

/// OpenAI function-calling schema for `invoke_action`（常驻 L1 元原语）。
pub fn invoke_action_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "invoke_action",
            "description": "按 action_id 调用通过 discover_actions 发现的 Binder 应用动作。运行时将执行参数 Schema 字段级校验与 ActionPolicyEngine 三门禁分级裁决：S0 只读与 S1 可逆本地动作直接执行；S2 内容修改路由至 propose_edit；S3 破坏性或目标冲突覆写停泊至 DecisionRequest；GuideOnly 返回界面导览锚点。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action_id": {
                        "type": "string",
                        "description": "discover_actions 返回的精确动作 ID（如 prv.export、doc.create_draft、ui.view.setRuler）"
                    },
                    "params": {
                        "type": "object",
                        "description": "符合该动作 params_schema 的业务参数对象"
                    },
                    "toast_hint": {
                        "type": "string",
                        "description": "可选：前端可见 UI 动作执行时向用户展示的简短轻提示文案"
                    }
                },
                "required": ["action_id"]
            }
        }
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-ACTION-ENGINE-002
 * type:     QUERY
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-DATA-018
 * term_ref: TERM-AG-030, TERM-SYS-006
 * boundary: in=DiscoverActionsQueryDomainLimitAndActionRegistryHub | out=DeterministicTopKActionCatalogJsonWithMountedStatus | does_not=execute_any_action_or_call_cloud_service
 */
/// 执行 `discover_actions`：纯本地毫秒级确定性检索。
pub fn exec_discover_actions(hub: &ActionRegistryHub, args: &Value) -> Result<String, IpcError> {
    let started_at = std::time::Instant::now();
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let domain = args
        .get("domain")
        .and_then(Value::as_str)
        .and_then(ActionDomain::parse_str);
    let include_guide_only = args
        .get("include_guide_only")
        .or_else(|| args.get("includeGuideOnly"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(5)
        .clamp(1, 8) as usize;

    let (matches, total_registered) = hub.discover(query, domain, include_guide_only, limit);
    if super::dev_log::track_a_enabled() {
        let latency_ms = started_at.elapsed().as_millis() as u64;
        let query_token_count = query.split_whitespace().count();
        let returned_ids: Vec<&str> = matches.iter().map(|m| m.action_id.as_str()).collect();
        super::dev_log::emit_v2(
            "AG_ACTION",
            "INFO",
            None,
            None,
            None,
            "action.discover_executed",
            &format!(
                "matched={}/{} ms={latency_ms}",
                matches.len(),
                total_registered
            ),
            None,
            Some(json!({
                "queryTokenCount": query_token_count,
                "domainFilter": domain.map(ActionDomain::as_str).unwrap_or("all"),
                "matchedCount": matches.len(),
                "totalRegistered": total_registered,
                "returnedIds": returned_ids,
                "latencyMs": latency_ms,
            })),
            super::dev_log::EmitExtras {
                duration_ms: Some(latency_ms),
                ..Default::default()
            },
        );
    }
    let hint = if matches.is_empty() {
        "未在实时动作注册表中找到匹配项；可尝试更换更简短的中英文关键词或省略 domain 过滤，若确无对应能力请如实告知用户。".to_string()
    } else {
        "请按用户需求粒度调用最匹配的 invoke_action：若同时命中专用轻量动作（如交互卡片/直接执行动作）与通用弹窗（ui.modal.open），默认优先专用动作，仅在用户需要完整管理界面时打开弹窗；若 policyHint 为 guide_only 请引导用户操作对应 uiAnchor；若 mounted 为 false 请先提示用户打开对应面板或文档。".to_string()
    };

    serde_json::to_string(&json!({
        "query": query,
        "domain": domain.map(ActionDomain::as_str),
        "matches": matches,
        "totalRegistered": total_registered,
        "hint": hint,
    }))
    .map_err(|e| IpcError::new("AG_JSON_ENCODE", &e.to_string(), false, false))
}

/// 检测 S1 本地派生动作是否存在目标已存在冲突（存在时由策略引擎动态升格至 S3 停泊裁决）。
pub fn detect_s1_target_exists_conflict(
    action_id: &str,
    ws_root: Option<&Path>,
    params: &Value,
) -> bool {
    let Some(root) = ws_root else {
        return false;
    };
    match action_id {
        "prv.export" => {
            let Some(rel_path) = params
                .get("relPath")
                .or_else(|| params.get("path"))
                .and_then(Value::as_str)
            else {
                return false;
            };
            let Some(format) = params.get("format").and_then(Value::as_str) else {
                return false;
            };
            let dest_rel = compute_export_dest_rel_path(rel_path, format);
            resolve_in_workspace(root, &dest_rel)
                .map(|abs| abs.exists())
                .unwrap_or(false)
        }
        "doc.create_draft" => {
            let overwrite = params
                .get("overwrite")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if !overwrite {
                // overwrite=false 时 doc.create_draft 幂等返回已有草稿，无覆写风险
                return false;
            }
            let Some(rel_path) = params
                .get("relPath")
                .or_else(|| params.get("path"))
                .and_then(Value::as_str)
            else {
                return false;
            };
            compute_draft_rel_path(rel_path)
                .ok()
                .and_then(|(draft_rel, _)| resolve_in_workspace(root, &draft_rel).ok())
                .map(|abs| abs.exists())
                .unwrap_or(false)
        }
        "doc.create_xlsx" => {
            let Some(raw_rel) = params
                .get("relPath")
                .or_else(|| params.get("path"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return false;
            };
            let rel_path = if raw_rel.to_ascii_lowercase().ends_with(".xlsx") {
                raw_rel.to_string()
            } else {
                format!("{raw_rel}.xlsx")
            };
            resolve_in_workspace(root, &rel_path)
                .map(|abs| abs.exists())
                .unwrap_or(false)
        }
        "doc.create_pptx" => {
            let Some(raw_rel) = params
                .get("relPath")
                .or_else(|| params.get("path"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return false;
            };
            let rel_path = if raw_rel.to_ascii_lowercase().ends_with(".pptx") {
                raw_rel.to_string()
            } else {
                format!("{raw_rel}.pptx")
            };
            resolve_in_workspace(root, &rel_path)
                .map(|abs| abs.exists())
                .unwrap_or(false)
        }
        _ => false,
    }
}

/// `invoke_action` 运行上下文（同时支持生产 Tauri Runtime 与无头单元测试）。
pub struct InvokeActionRuntime<'a> {
    pub hub: &'a ActionRegistryHub,
    pub profile: &'a str,
    pub gate_passed: bool,
    pub cancelled_flag: bool,
    pub terminal: bool,
    pub read_ctx: &'a AgentReadContext,
    pub workspace_id: &'a str,
    pub ws_root: &'a Path,
    pub db: &'a Arc<Mutex<Connection>>,
    pub turn_id: &'a str,
    pub call_id: &'a str,
    pub cancelled: Option<&'a AtomicBool>,
    /// 当前回合已关联的 `DecisionRequest` 凭证 ID（由 `execution_grant.decision_receipt_ids` 透传）。
    pub decision_receipt_ids: &'a [String],
    /// 当前会话权限档位（只读 / 协作 / 自主）。
    pub permission_level: AgentPermissionLevel,
    /// 本回合已授权编辑的目标文件集合（`ExplicitEditTargetSet` + 活跃文档）。
    pub authorized_targets: Option<&'a HashSet<String>>,
}

/// 核验当前 `(workspace_id, turn_id)` 是否持有至少一条持久化状态为 `resolved` 且 `outcome='confirm'` 的裁决凭证。
/// 任何数据库异常、身份不匹配或 `outcome='cancel'` 均严格 fail-closed 返回 `false`。
fn has_confirmed_decision_for_turn(
    db: &Arc<Mutex<Connection>>,
    workspace_id: &str,
    turn_id: &str,
    decision_receipt_ids: &[String],
) -> bool {
    if decision_receipt_ids.is_empty() {
        return false;
    }
    let Ok(conn) = db.lock() else {
        return false;
    };
    for request_id in decision_receipt_ids {
        let confirmed = conn
            .query_row(
                "SELECT 1 FROM decision_requests d \
                 JOIN task_runs r ON r.task_run_id = d.task_run_id \
                 JOIN agent_turns t ON t.task_run_id = r.task_run_id \
                 WHERE r.workspace_id = ?1 \
                   AND t.turn_id = ?2 \
                   AND t.workspace_id = ?1 \
                   AND d.request_id = ?3 \
                   AND d.status = 'resolved' \
                   AND d.outcome = 'confirm' \
                 LIMIT 1",
                rusqlite::params![workspace_id, turn_id, request_id],
                |_| Ok(true),
            )
            .unwrap_or(false);
        if confirmed {
            return true;
        }
    }
    false
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-RB-AG-AG-ACTION-ENGINE-003, BR-AG-STATE-007-RB-AG-AG-ACTION-ENGINE-003
 * type:     RB
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-DATA-018, BR-AG-STATE-007
 * term_ref: TERM-AG-029, TERM-SYS-006
 * boundary: in=InvokeActionArgsRuntimeContextAndOptionalTauriAppHandle | out=ActionInvokeResultJsonWithSmAg02PolicyBranch | does_not=bypass_schema_validation_policy_engine_or_compile_time_handles
 */
/// 执行 `invoke_action`（支持后端 Rust 动作直调与经 Tauri `UiBridgeHub` 转发前端动作）。
pub async fn exec_invoke_action<R: tauri::Runtime>(
    app: Option<&tauri::AppHandle<R>>,
    rt: &InvokeActionRuntime<'_>,
    args: &Value,
) -> Result<String, IpcError> {
    let action_id = args
        .get("action_id")
        .or_else(|| args.get("actionId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if action_id.is_empty() {
        return Err(IpcError::new(
            "ACTION_INVALID_PARAMS",
            "invoke_action 缺少必填参数 action_id，请先调用 discover_actions 获取准确动作 ID",
            false,
            false,
        ));
    }

    let params = args
        .get("params")
        .cloned()
        .unwrap_or_else(|| Value::Object(serde_json::Map::new()));
    let toast_hint = args
        .get("toast_hint")
        .or_else(|| args.get("toastHint"))
        .and_then(Value::as_str);

    // 1. 查 ActionRegistry
    let Some((registered, mounted)) = rt.hub.get_action(action_id) else {
        let out = ActionInvokeResult {
            action_id: action_id.to_string(),
            ok: false,
            outcome_kind: ActionOutcomeKind::Unavailable,
            payload: Some(json!({
                "policyBranch": "denied",
                "hint": "请先调用 discover_actions 查询实时已注册的 action_id"
            })),
            error: Some(IpcError::new(
                "ACTION_NOT_FOUND",
                &format!("动作 `{action_id}` 未在 ActionRegistry 中注册"),
                false,
                false,
            )),
        };
        return encode_invoke_result(&out);
    };

    // 2. 字段级 JSON Schema 严格校验（零副作用，供模型单轮自纠错）
    if let Err(val_err) = validate_action_params(&registered.spec.params_schema, &params) {
        let out = ActionInvokeResult {
            action_id: action_id.to_string(),
            ok: false,
            outcome_kind: ActionOutcomeKind::InvalidParams,
            payload: Some(json!({
                "policyBranch": "denied",
                "validationErrors": val_err,
            })),
            error: Some(IpcError::new(
                "ACTION_INVALID_PARAMS",
                &val_err.summary_message(),
                false,
                false,
            )),
        };
        return encode_invoke_result(&out);
    }

    // 3. 动态冲突探测（如 S1 导出/新建目标文件已存在，或协作档新建文件 → 升格 S3 停泊裁决；持当前回合用户 confirm 凭证放行）
    let target_exists_conflict = if registered.spec.effect_tier == SideEffectTier::S1ReversibleLocal
    {
        detect_s1_target_exists_conflict(action_id, Some(rt.ws_root), &params)
    } else {
        false
    };
    let collaborative_create_requires_confirm = registered.spec.effect_tier
        == SideEffectTier::S1ReversibleLocal
        && rt.permission_level == AgentPermissionLevel::Standard
        && is_collaborative_gated_file_creation_action(action_id);
    let s1_decision_confirmed = (target_exists_conflict || collaborative_create_requires_confirm)
        && has_confirmed_decision_for_turn(
            rt.db,
            rt.workspace_id,
            rt.turn_id,
            rt.decision_receipt_ids,
        );
    let s1_conflict_decision_confirmed = target_exists_conflict && s1_decision_confirmed;

    // 4. ActionPolicyEngine 裁决（3 条硬门禁 × 权限档位 × S0/S1/S2/S3 → SM-AG-02 五分支）
    let policy_ctx = ActionPolicyContext {
        profile: rt.profile,
        gate_passed: rt.gate_passed,
        cancelled: rt.cancelled_flag,
        terminal: rt.terminal,
        ws_root: Some(rt.ws_root),
        mounted,
        target_exists_conflict,
        s1_conflict_decision_confirmed: s1_decision_confirmed,
        permission_level: rt.permission_level,
        authorized_targets: rt.authorized_targets,
    };
    let decision = evaluate_action_policy(&registered.spec, &policy_ctx, &params);
    if super::dev_log::track_a_enabled() {
        let (policy_branch, escalation_from_s1, deny_code) = match &decision {
            PolicyDecision::DirectExec => ("direct_exec", false, None),
            PolicyDecision::RoutedToDiff { .. } => ("routed_to_diff", false, None),
            PolicyDecision::ParkedForDecision {
                escalation_from_s1, ..
            } => ("parked_for_decision", *escalation_from_s1, None),
            PolicyDecision::GuideOnly { .. } => ("guide_only", false, None),
            PolicyDecision::Denied { code, .. } => ("denied", false, Some(code.as_str())),
        };
        let tier_str = format!("{:?}", registered.spec.effect_tier);
        let runtime_str = format!("{:?}", registered.spec.runtime);
        let domain_str = registered.spec.domain.as_str();
        let mut meta = json!({
            "actionId": action_id,
            "domain": domain_str,
            "runtime": runtime_str,
            "sideEffectTier": tier_str,
            "policyBranch": policy_branch,
            "escalationFromS1": escalation_from_s1,
            "mounted": mounted,
        });
        if let Some(code) = deny_code {
            meta["denyCode"] = json!(code);
        }
        super::dev_log::emit(
            "AG_ACTION",
            if deny_code.is_some() { "WARN" } else { "INFO" },
            Some(rt.turn_id),
            None,
            None,
            "action.policy_evaluated",
            &format!(
                "action={action_id} branch={policy_branch} tier={tier_str}{}",
                if escalation_from_s1 { " s1_escalated=true" } else { "" }
            ),
            None,
            Some(meta),
        );
        if let Some(code) = deny_code {
            let gate_rule = match code {
                "ACTION_PATH_OUT_OF_WORKSPACE" => Some("G2_WORKSPACE"),
                "ACTION_PROTECTED_DOMAIN_FORBIDDEN" => Some("G2_SECRET"),
                "AG_GATE_REQUIRED" => Some("G1_GATE"),
                "AG_PROFILE_UNSUPPORTED" => Some("G1_PROFILE"),
                _ => None,
            };
            if let Some(rule) = gate_rule {
                super::dev_log::emit(
                    "AG_ACTION",
                    "WARN",
                    Some(rt.turn_id),
                    None,
                    None,
                    "auth.boundary_violation_blocked",
                    &format!("gate={rule} action={action_id} code={code}"),
                    None,
                    Some(json!({
                        "gateRule": rule,
                        "toolOrAction": action_id,
                        "errorCode": code,
                    })),
                );
            }
        }
    }

    let result = match decision {
        PolicyDecision::Denied { code, reason } => ActionInvokeResult {
            action_id: action_id.to_string(),
            ok: false,
            outcome_kind: if code == "ACTION_UI_NOT_MOUNTED" {
                ActionOutcomeKind::Unavailable
            } else {
                ActionOutcomeKind::Denied
            },
            payload: Some(json!({
                "policyBranch": "denied",
                "mounted": mounted,
            })),
            error: Some(IpcError::new(&code, &reason, code == "ACTION_UI_NOT_MOUNTED", false)),
        },
        PolicyDecision::GuideOnly { ui_anchor, message } => ActionInvokeResult {
            action_id: action_id.to_string(),
            ok: true,
            outcome_kind: ActionOutcomeKind::GuideOnly,
            payload: Some(json!({
                "policyBranch": "guide_only",
                "guideOnly": true,
                "uiAnchor": ui_anchor,
                "message": message,
                "summary": registered.spec.summary,
            })),
            error: None,
        },
        PolicyDecision::RoutedToDiff {
            suggested_tool,
            reason,
        } => ActionInvokeResult {
            action_id: action_id.to_string(),
            ok: false,
            outcome_kind: ActionOutcomeKind::DiffProposed,
            payload: Some(json!({
                "policyBranch": "routed_to_diff",
                "suggestedTool": suggested_tool,
                "reason": reason,
                "executed": false,
            })),
            error: Some(IpcError::new("ACTION_REQUIRES_DIFF_EDIT", &reason, false, false)),
        },
        PolicyDecision::ParkedForDecision {
            reason,
            escalation_from_s1,
        } => ActionInvokeResult {
            action_id: action_id.to_string(),
            ok: false,
            outcome_kind: ActionOutcomeKind::DecisionParked,
            payload: Some(json!({
                "policyBranch": "parked_for_decision",
                "decisionRequired": true,
                "escalationFromS1": escalation_from_s1,
                "suggestedTool": if escalation_from_s1 { "propose_decision" } else { "plan_workspace_operation" },
                "reason": reason,
                "executed": false,
            })),
            error: Some(IpcError::new("ACTION_DECISION_REQUIRED", &reason, false, false)),
        },
        PolicyDecision::DirectExec => match registered.spec.runtime {
            ActionRuntime::BackendRust => {
                if action_id == "system.list_models" {
                    let provider_filter = params
                        .get("provider")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let (models, source) = match crate::ent::gateway::fetch_models().await {
                        Ok(list) => (list, "gateway_live"),
                        Err(_) => (crate::ent::gateway::cached_model_catalog(), "cached"),
                    };
                    let filtered: Vec<Value> = models
                        .into_iter()
                        .filter(|m| {
                            provider_filter
                                .map(|p| m.provider.eq_ignore_ascii_case(p))
                                .unwrap_or(true)
                        })
                        .map(|m| {
                            json!({
                                "provider": m.provider,
                                "model": m.model,
                                "label": m.label,
                            })
                        })
                        .collect();
                    let count = filtered.len();
                    ActionInvokeResult {
                        action_id: action_id.to_string(),
                        ok: true,
                        outcome_kind: ActionOutcomeKind::Executed,
                        payload: Some(json!({
                            "policyBranch": "direct_exec",
                            "source": source,
                            "count": count,
                            "models": filtered,
                        })),
                        error: None,
                    }
                } else if action_id == "system.byok_test_connection" {
                    let provider = params
                        .get("provider")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("");
                    let model = params.get("model").and_then(Value::as_str);
                    match crate::ent::byok::test_connection(provider, model).await {
                        Ok(mut payload) => {
                            if let Some(map) = payload.as_object_mut() {
                                map.insert("policyBranch".into(), json!("direct_exec"));
                            }
                            ActionInvokeResult {
                                action_id: action_id.to_string(),
                                ok: true,
                                outcome_kind: ActionOutcomeKind::Executed,
                                payload: Some(payload),
                                error: None,
                            }
                        }
                        Err(err) => ActionInvokeResult {
                            action_id: action_id.to_string(),
                            ok: false,
                            outcome_kind: ActionOutcomeKind::Unavailable,
                            payload: Some(json!({ "policyBranch": "direct_exec" })),
                            error: Some(err),
                        },
                    }
                } else {
                    let router_ctx = ActionRouterContext {
                        read_ctx: rt.read_ctx,
                        workspace_id: rt.workspace_id,
                        ws_root: rt.ws_root,
                        db: rt.db,
                        turn_id: rt.turn_id,
                        call_id: rt.call_id,
                        cancelled: rt.cancelled,
                        s1_overwrite_confirmed: s1_conflict_decision_confirmed,
                    };
                    let mut res = dispatch_backend_action(&registered, &router_ctx, &params);
                    let has_interactive_card = res
                        .payload
                        .as_ref()
                        .and_then(|v| v.get("interactiveCard"))
                        .is_some_and(Value::is_object);
                    if res.ok && has_interactive_card {
                        res.outcome_kind = ActionOutcomeKind::InteractiveCard;
                    }
                    if let Some(Value::Object(ref mut map)) = res.payload {
                        map.insert("policyBranch".into(), json!("direct_exec"));
                    }
                    res
                }
            }
            ActionRuntime::FrontendUi => {
                if let Some(app_handle) = app {
                    let mut res = dispatch_frontend_ui_action(
                        app_handle,
                        &registered,
                        mounted,
                        rt.turn_id,
                        rt.call_id,
                        &params,
                        toast_hint,
                        rt.cancelled,
                    )
                    .await;
                    if let Some(Value::Object(ref mut map)) = res.payload {
                        map.insert("policyBranch".into(), json!("direct_exec"));
                    }
                    res
                } else {
                    ActionInvokeResult {
                        action_id: action_id.to_string(),
                        ok: false,
                        outcome_kind: ActionOutcomeKind::Unavailable,
                        payload: Some(json!({ "policyBranch": "direct_exec", "mounted": mounted })),
                        error: Some(IpcError::new(
                            "ACTION_UI_BRIDGE_UNAVAILABLE",
                            "当前无头运行环境不支持前端 UI 桥接分发",
                            false,
                            false,
                        )),
                    }
                }
            }
            ActionRuntime::GuideOnly => unreachable!("GuideOnly already handled"),
        },
    };

    encode_invoke_result(&result)
}

fn encode_invoke_result(res: &ActionInvokeResult) -> Result<String, IpcError> {
    serde_json::to_string(res)
        .map_err(|e| IpcError::new("AG_JSON_ENCODE", &e.to_string(), false, false))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::action_engine::spec::UiActionAvailabilitySyncV1;
    use crate::ag::turn::AGENT_EDIT_1_0_PROFILE;

    // covers: BR-AG-DATA-018, BR-AG-STATE-007, BR-AG-VERIFY-003
    #[tokio::test]
    async fn discover_and_invoke_end_to_end_covers_s0_s1_escalation_s3_and_invalid_params() {
        let dir = std::env::temp_dir().join(format!("binder-meta-tools-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("note.md"), "# 标题\n\n正文内容").unwrap();

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        let db = Arc::new(Mutex::new(conn));
        let read_ctx = AgentReadContext::new(&dir, vec![]).unwrap();
        let hub = ActionRegistryHub::new_with_builtin_providers();

        // 1. discover_actions 毫秒级命中（NFR < 5ms）
        let t0 = std::time::Instant::now();
        let disc_json = exec_discover_actions(&hub, &json!({ "query": "数学计算", "limit": 5 }))
            .expect("discover_actions 应成功");
        assert!(
            t0.elapsed().as_millis() < 50,
            "本地检索应极速完成: {:?}",
            t0.elapsed()
        );
        assert!(disc_json.contains("compute.math"));

        let rt = InvokeActionRuntime {
            hub: &hub,
            profile: AGENT_EDIT_1_0_PROFILE,
            gate_passed: true,
            cancelled_flag: false,
            terminal: false,
            read_ctx: &read_ctx,
            workspace_id: "ws-test",
            ws_root: &dir,
            db: &db,
            turn_id: "turn-1",
            call_id: "call-1",
            cancelled: None,
            decision_receipt_ids: &[],
            permission_level: AgentPermissionLevel::Autonomous,
            authorized_targets: None,
        };

        // 2. S0 直接执行 compute.math
        let math_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({ "action_id": "compute.math", "params": { "expression": "15 * 4 + 2" } }),
        )
        .await
        .unwrap();
        let math_val: Value = serde_json::from_str(&math_res).unwrap();
        assert_eq!(math_val["ok"], true);
        assert_eq!(math_val["outcomeKind"], "executed");
        assert_eq!(math_val["payload"]["policyBranch"], "direct_exec");

        // 3. 缺少必填参数 → 字段级自纠错诊断（invalid_params）
        let bad_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({ "action_id": "prv.export", "params": { "format": "invalid_fmt" } }),
        )
        .await
        .unwrap();
        let bad_val: Value = serde_json::from_str(&bad_res).unwrap();
        assert_eq!(bad_val["ok"], false);
        assert_eq!(bad_val["outcomeKind"], "invalid_params");
        assert_eq!(
            bad_val["payload"]["validationErrors"]["missingFields"][0],
            "relPath"
        );

        // 4. S1 目标已存在时自动升格 S3 decision_parked（绝不静默覆写）
        std::fs::write(dir.join("note.html"), "existing html").unwrap();
        let esc_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({ "action_id": "prv.export", "params": { "relPath": "note.md", "format": "html" } }),
        )
        .await
        .unwrap();
        let esc_val: Value = serde_json::from_str(&esc_res).unwrap();
        assert_eq!(esc_val["ok"], false);
        assert_eq!(esc_val["outcomeKind"], "decision_parked");
        assert_eq!(esc_val["payload"]["escalationFromS1"], true);
        assert_eq!(
            std::fs::read_to_string(dir.join("note.html")).unwrap(),
            "existing html"
        );

        // 4b. 仅持有 cancel 裁决凭证时仍拒绝覆写（fail-closed）；持有同回合 confirm 凭证后放行覆写
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO task_runs (task_run_id, workspace_id, session_id, status, created_at, updated_at) \
                 VALUES ('run-1', 'ws-test', 'sess-1', 'running', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO agent_turns (turn_id, workspace_id, rel_path, payload_ref, created_at, task_run_id) \
                 VALUES ('turn-1', 'ws-test', 'note.md', 'ref', 1, 'run-1')",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO decision_requests (request_id, task_run_id, kind, payload_json, status, outcome, proposed_at, resolved_at) \
                 VALUES ('dec-cancel', 'run-1', 'manual_confirm', '{}', 'resolved', 'cancel', 1, 2), \
                        ('dec-confirm', 'run-1', 'manual_confirm', '{}', 'resolved', 'confirm', 1, 2)",
                [],
            )
            .unwrap();
        }
        let cancel_ids = vec!["dec-cancel".to_string()];
        let rt_cancel = InvokeActionRuntime {
            decision_receipt_ids: &cancel_ids,
            ..rt
        };
        let cancel_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt_cancel,
            &json!({ "action_id": "prv.export", "params": { "relPath": "note.md", "format": "html" } }),
        )
        .await
        .unwrap();
        let cancel_val: Value = serde_json::from_str(&cancel_res).unwrap();
        assert_eq!(cancel_val["ok"], false);
        assert_eq!(cancel_val["outcomeKind"], "decision_parked");
        assert_eq!(
            std::fs::read_to_string(dir.join("note.html")).unwrap(),
            "existing html"
        );

        let confirm_ids = vec!["dec-confirm".to_string()];
        let rt_confirm = InvokeActionRuntime {
            decision_receipt_ids: &confirm_ids,
            ..rt
        };
        let confirm_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt_confirm,
            &json!({ "action_id": "prv.export", "params": { "relPath": "note.md", "format": "html" } }),
        )
        .await
        .unwrap();
        let confirm_val: Value = serde_json::from_str(&confirm_res).unwrap();
        assert_eq!(confirm_val["ok"], true);
        assert_eq!(confirm_val["outcomeKind"], "executed");
        assert_eq!(confirm_val["payload"]["policyBranch"], "direct_exec");
        let overwritten = std::fs::read_to_string(dir.join("note.html")).unwrap();
        assert_ne!(overwritten, "existing html");
        assert!(overwritten.contains("正文内容"));

        // 4c. WP-1.4a：协作档新建 doc.create_xlsx 必须停泊 decision_parked；cancel 凭证仍拦截；confirm 凭证后成功建表；workbook.* 越权目标被拒
        let mut allowed_wb = HashSet::new();
        allowed_wb.insert("authorized.xlsx".to_string());
        let rt_collab = InvokeActionRuntime {
            permission_level: AgentPermissionLevel::Standard,
            authorized_targets: Some(&allowed_wb),
            ..rt
        };
        let collab_parked_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt_collab,
            &json!({ "action_id": "doc.create_xlsx", "params": { "relPath": "q3_sales.xlsx" } }),
        )
        .await
        .unwrap();
        let collab_parked: Value = serde_json::from_str(&collab_parked_res).unwrap();
        assert_eq!(collab_parked["ok"], false);
        assert_eq!(collab_parked["outcomeKind"], "decision_parked");
        assert_eq!(collab_parked["payload"]["escalationFromS1"], true);
        assert!(!dir.join("q3_sales.xlsx").exists());

        let rt_collab_confirm = InvokeActionRuntime {
            decision_receipt_ids: &confirm_ids,
            ..rt_collab
        };
        let collab_ok_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt_collab_confirm,
            &json!({ "action_id": "doc.create_xlsx", "params": { "relPath": "q3_sales.xlsx" } }),
        )
        .await
        .unwrap();
        let collab_ok: Value = serde_json::from_str(&collab_ok_res).unwrap();
        assert_eq!(collab_ok["ok"], true);
        assert_eq!(collab_ok["outcomeKind"], "executed");
        assert!(dir.join("q3_sales.xlsx").exists());

        let unauth_wb_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt_collab,
            &json!({ "action_id": "workbook.set_layout", "params": { "relPath": "q3_sales.xlsx", "sheetId": "1" } }),
        )
        .await
        .unwrap();
        let unauth_wb: Value = serde_json::from_str(&unauth_wb_res).unwrap();
        assert_eq!(unauth_wb["ok"], false);
        assert_eq!(unauth_wb["error"]["code"], "AG_EDIT_TARGET_UNAUTHORIZED");

        // 5. 未挂载 UI 动作快速诚实拒绝
        hub.sync_ui_availability(UiActionAvailabilitySyncV1 {
            mounted_action_ids: vec!["ui.panel.switch".into()],
            mounted_anchors: vec![],
            revision: 1,
        });
        let unmounted_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({ "action_id": "ui.view.setRuler", "params": { "enabled": true } }),
        )
        .await
        .unwrap();
        let unmounted_val: Value = serde_json::from_str(&unmounted_res).unwrap();
        assert_eq!(unmounted_val["ok"], false);
        assert_eq!(unmounted_val["error"]["code"], "ACTION_UI_NOT_MOUNTED");

        // 6. InteractiveCard（AE-FOLLOWUP-02）：system.byok_setup_card 零密钥入参返回 interactive_card
        let card_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({
                "action_id": "system.byok_setup_card",
                "params": { "provider": "openai", "userPastedKeyInChat": true }
            }),
        )
        .await
        .unwrap();
        let card_val: Value = serde_json::from_str(&card_res).unwrap();
        assert_eq!(card_val["ok"], true);
        assert_eq!(card_val["outcomeKind"], "interactive_card");
        assert_eq!(card_val["payload"]["interactiveCard"]["kind"], "byok_setup");
        assert_eq!(card_val["payload"]["interactiveCard"]["defaultProvider"], "openai");
        assert_eq!(card_val["payload"]["interactiveCard"]["userPastedKeyInChat"], true);

        // 7. S1 资产沉淀动作：kb.ingest 与 tpl.create 落库当前工作区且可立即检索回读
        let kb_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({
                "action_id": "kb.ingest",
                "params": { "content": "Binder V2.1 具身验收结论", "sourceRef": "note.md" }
            }),
        )
        .await
        .unwrap();
        let kb_val: Value = serde_json::from_str(&kb_res).unwrap();
        assert_eq!(kb_val["ok"], true);
        assert!(kb_val["payload"]["entryId"].as_str().is_some());

        let tpl_res = exec_invoke_action::<tauri::Wry>(
            None,
            &rt,
            &json!({
                "action_id": "tpl.create",
                "params": { "templateKind": "项目周报", "body": "# 本周进展\n" }
            }),
        )
        .await
        .unwrap();
        let tpl_val: Value = serde_json::from_str(&tpl_res).unwrap();
        assert_eq!(tpl_val["ok"], true);
        assert!(tpl_val["payload"]["templateId"].as_str().is_some());

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-OBS-002
    // covers: BR-AG-OBS-003
    #[test]
    fn action_discover_and_policy_telemetry_never_leak_raw_query_or_break_denial() {
        let mut reg = crate::action_engine::registry::ActionRegistry::new();
        crate::ag::action_providers::register_all_builtin_providers(&mut reg).unwrap();
        let hub = ActionRegistryHub::new(reg);
        let raw = exec_discover_actions(
            &hub,
            &json!({ "query": "导出 PDF 绝密合同内容", "limit": 3 }),
        )
        .expect("discover_actions should succeed with observability enabled");
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert!(parsed["totalRegistered"].as_u64().unwrap_or(0) > 0);
        // 核验 dev_log 环形缓冲中的 action.discover_executed 不含原始查询正文
        let snap = crate::ag::dev_log::snapshot();
        let discover_evt = snap
            .entries
            .iter()
            .rev()
            .find(|e| e.event == "action.discover_executed")
            .expect("action.discover_executed event should be recorded");
        let serialized = serde_json::to_string(discover_evt).unwrap();
        assert!(
            !serialized.contains("绝密合同内容"),
            "action.discover_executed must never leak raw query text: {serialized}"
        );
    }
}
