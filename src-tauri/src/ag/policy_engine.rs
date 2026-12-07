//! WP-AE-06 · 统一应用动作策略裁决引擎（ActionPolicyEngine）。
//!
//! 承接 A-AG-M-T-01（BR-AG-VERIFY-003 / TERM-AG-028 / TERM-AG-029）与
//! A-AG-M-S-01 §4.2（BR-AG-STATE-007 / SM-AG-02 策略分支）：
//! 只守 **3 条不可妥协的硬门禁**（边界/密钥/订阅、不可逆破坏写经 Diff Edit/DecisionRequest、
//! 外部与引用数据仅限 data-only）；在硬门禁之内对 `S0_PureRead` 与 `S1_ReversibleLocal`
//! 默认全面放行，遇目标已存在等动态冲突时自动升格至 `S3` 停泊裁决。

use crate::action_engine::spec::{ActionRuntime, AppActionSpec, SideEffectTier};
use crate::ag::tool_registry::AgentPermissionLevel;
use crate::ag::turn::AGENT_EDIT_1_0_PROFILE;
use crate::workspace::resolve_in_workspace;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;

/// `SM-AG-02` §4.2 五类显式策略裁决分支（BR-AG-STATE-007）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "branch", rename_all = "snake_case")]
pub enum PolicyDecision {
    DirectExec,
    RoutedToDiff {
        suggested_tool: String,
        reason: String,
    },
    ParkedForDecision {
        reason: String,
        escalation_from_s1: bool,
    },
    GuideOnly {
        ui_anchor: Option<String>,
        message: String,
    },
    Denied {
        code: String,
        reason: String,
    },
}

/// 策略裁决运行时硬事实输入（仅来自服务端可信运行态，绝不采信 Prompt 文本或外部 DATA-ONLY 内容）。
pub struct ActionPolicyContext<'a> {
    pub profile: &'a str,
    pub gate_passed: bool,
    pub cancelled: bool,
    pub terminal: bool,
    pub ws_root: Option<&'a Path>,
    pub mounted: bool,
    /// 动态冲突信号（如 `prv.export` 目标文件已存在、或 `doc.create_draft(overwrite=true)` 草稿已存在）。
    pub target_exists_conflict: bool,
    /// 当前回合是否已持有经服务端持久化核验的用户确认凭证（`decision_requests.status='resolved' AND outcome='confirm'`），
    /// 仅用于释放由 S1 动态升格的覆写冲突或协作档新建文件确认，绝不放宽真正 S3 破坏性动作。
    pub s1_conflict_decision_confirmed: bool,
    /// 当前会话权限档位（只读 / 协作 / 自主）。
    pub permission_level: AgentPermissionLevel,
    /// 本回合已授权编辑的目标文件规范化相对路径集合（`ExplicitEditTargetSet` + 活跃文档）。
    pub authorized_targets: Option<&'a HashSet<String>>,
}

/// 协作档（`Collaborative`）下须先向用户弹出确认卡的文件创建类 S1 动作。
pub fn is_collaborative_gated_file_creation_action(action_id: &str) -> bool {
    matches!(action_id, "doc.create_xlsx" | "doc.create_pptx")
}

/// 须受 `ExplicitEditTargetSet` 授权校验的工作簿写动作集合。
pub fn is_workbook_write_action(action_id: &str) -> bool {
    matches!(
        action_id,
        "workbook.set_layout"
            | "workbook.set_merge"
            | "workbook.mutate_grid"
            | "workbook.manage_sheet"
            | "workbook.data_ops"
    )
}

fn canonicalize_action_rel_path(ws_root: Option<&Path>, raw: &str) -> String {
    if let Some(root) = ws_root {
        if let Ok(abs) = resolve_in_workspace(root, raw.trim()) {
            if let Ok(rel) = abs.strip_prefix(root) {
                return rel.to_string_lossy().replace('\\', "/");
            }
        }
    }
    raw.trim().trim_start_matches("./").replace('\\', "/")
}

/// 受保护的密钥/认证/计费动作前缀：永不允许自动执行，仅允许 `GuideOnly` 导览。
const PROTECTED_SECRET_ACTION_PREFIXES: &[&str] = &[
    "acct.",
    "auth.",
    "byok.",
    "ent.billing",
    "ent.subscription",
    "sys.secret",
    "sys.keychain",
];

/// 提取动作参数中所有路径型字段并统一过工作区边界守卫（硬门禁 1：X-FORBID-004）。
fn validate_workspace_path_params(ws_root: Option<&Path>, params: &Value) -> Result<(), String> {
    let Some(obj) = params.as_object() else {
        return Ok(());
    };
    const PATH_KEYS: &[&str] = &[
        "path",
        "relPath",
        "rel_path",
        "sourcePath",
        "source_path",
        "targetPath",
        "target_path",
        "destPath",
        "dest_path",
        "folderPath",
        "folder_path",
        "pathA",
        "pathB",
        "path_a",
        "path_b",
    ];
    let mut candidate_paths: Vec<&str> = Vec::new();
    for key in PATH_KEYS {
        if let Some(s) = obj.get(*key).and_then(Value::as_str) {
            if !s.trim().is_empty() {
                candidate_paths.push(s);
            }
        }
    }
    if let Some(arr) = obj.get("paths").and_then(Value::as_array) {
        for item in arr {
            if let Some(s) = item.as_str() {
                if !s.trim().is_empty() {
                    candidate_paths.push(s);
                }
            }
        }
    }
    if candidate_paths.is_empty() {
        return Ok(());
    }
    let Some(root) = ws_root else {
        return Err("当前未打开活动工作区，禁止访问文件路径".to_string());
    };
    for p in candidate_paths {
        if p.contains('\0') {
            return Err(format!("路径 `{p}` 包含非法空字符"));
        }
        resolve_in_workspace(root, p).map_err(|e| format!("路径 `{p}` 越出工作区边界: {}", e.message))?;
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-VERIFY-003-GUARD-AG-AG-ACTION-ENGINE-001, BR-AG-STATE-007-GUARD-AG-AG-ACTION-ENGINE-001
 * type:     GUARD
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-VERIFY-003, BR-AG-STATE-007
 * term_ref: TERM-AG-028, TERM-AG-029
 * boundary: in=AppActionSpecActionPolicyContextAndParams | out=DeterministicPolicyDecisionForSmAg02Routing | does_not=trust_prompt_text_or_bypass_three_hard_gates
 */
/// 统一运行时策略裁决器：按 3 条硬门禁 × `SideEffectTier` 输出确定性 `PolicyDecision`。
pub fn evaluate_action_policy(
    spec: &AppActionSpec,
    ctx: &ActionPolicyContext<'_>,
    params: &Value,
) -> PolicyDecision {
    // 硬门禁 1a：Profile、服务端门禁与回合活动态（fail-closed）
    if ctx.profile != AGENT_EDIT_1_0_PROFILE {
        return PolicyDecision::Denied {
            code: "AG_PROFILE_UNSUPPORTED".to_string(),
            reason: format!("未授权的运行配置 `{}`", ctx.profile),
        };
    }
    if ctx.cancelled || ctx.terminal {
        return PolicyDecision::Denied {
            code: "ACTION_TURN_TERMINAL".to_string(),
            reason: "当前回合已取消或进入终态，禁止执行动作".to_string(),
        };
    }
    if !ctx.gate_passed {
        return PolicyDecision::Denied {
            code: "AG_GATE_REQUIRED".to_string(),
            reason: "未通过服务端订阅门禁（GatePassed），禁止执行动作".to_string(),
        };
    }

    // GuideOnly 受保护域：永不执行，直接返回精准导览与锚点
    if spec.runtime == ActionRuntime::GuideOnly {
        return PolicyDecision::GuideOnly {
            ui_anchor: spec.ui_anchor.clone(),
            message: format!(
                "「{}」需要由你亲自在界面中操作，请点击高亮入口完成。",
                spec.summary
            ),
        };
    }

    // 硬门禁 1b：禁止任何密钥/认证/计费执行类动作
    let lower_id = spec.action_id.to_ascii_lowercase();
    if PROTECTED_SECRET_ACTION_PREFIXES
        .iter()
        .any(|prefix| lower_id.starts_with(prefix))
    {
        return PolicyDecision::Denied {
            code: "ACTION_PROTECTED_DOMAIN_FORBIDDEN".to_string(),
            reason: format!("受保护域动作 `{}` 禁止由 Agent 自动执行", spec.action_id),
        };
    }

    // 硬门禁 1c：工作区文件路径守界（拒绝 ../ 与绝对路径逃逸）
    if let Err(reason) = validate_workspace_path_params(ctx.ws_root, params) {
        return PolicyDecision::Denied {
            code: "ACTION_PATH_OUT_OF_WORKSPACE".to_string(),
            reason,
        };
    }

    // 前端动作实时挂载核验（BR-SYS-VERIFY-003）
    if spec.runtime == ActionRuntime::FrontendUi && !ctx.mounted {
        return PolicyDecision::Denied {
            code: "ACTION_UI_NOT_MOUNTED".to_string(),
            reason: format!("前端视图动作 `{}` 当前未挂载，请检查对应面板/文档是否已打开", spec.action_id),
        };
    }

    // 权限档位护栏：只读档（Readonly）严格拒止全部非 S0 只读动作
    if ctx.permission_level == AgentPermissionLevel::Readonly
        && spec.effect_tier != SideEffectTier::S0PureRead
    {
        return PolicyDecision::Denied {
            code: "AG_PERMISSION_READONLY".to_string(),
            reason: format!(
                "当前处于只读权限档位，禁止执行非只读动作 `{}`",
                spec.action_id
            ),
        };
    }

    // 目标授权护栏：workbook.* 写动作须命中本回合 ExplicitEditTargetSet 或活跃文档
    if is_workbook_write_action(&spec.action_id) {
        if let Some(authorized) = ctx.authorized_targets {
            if let Some(raw_rel) = params
                .get("relPath")
                .or_else(|| params.get("rel_path"))
                .or_else(|| params.get("path"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let rel = canonicalize_action_rel_path(ctx.ws_root, raw_rel);
                if !authorized.contains(&rel) {
                    return PolicyDecision::Denied {
                        code: "AG_EDIT_TARGET_UNAUTHORIZED".to_string(),
                        reason: format!(
                            "目标工作簿 `{rel}` 不是当前活跃文档，也未在本回合被用户显式提及或附带，拒绝执行动作 `{}`；请先在对话中明确指定该文件",
                            spec.action_id
                        ),
                    };
                }
            }
        }
    }

    // 硬门禁 2：按 SideEffectTier 分级裁决（S0/S1 默认开放，协作档新建文件与目标冲突动态升格停泊确认，S2 强制 Diff Edit，S3 强制 DecisionRequest）
    match spec.effect_tier {
        SideEffectTier::S0PureRead => PolicyDecision::DirectExec,
        SideEffectTier::S1ReversibleLocal => {
            if ctx.target_exists_conflict && !ctx.s1_conflict_decision_confirmed {
                PolicyDecision::ParkedForDecision {
                    reason: format!(
                        "目标文件已存在，为避免直接覆盖需要用户确认；请调用 `propose_decision(kind=\"manual_confirm\")` 确认是否覆盖，或改用新文件名（动作：`{}`）。",
                        spec.action_id
                    ),
                    escalation_from_s1: true,
                }
            } else if ctx.permission_level == AgentPermissionLevel::Standard
                && is_collaborative_gated_file_creation_action(&spec.action_id)
                && !ctx.s1_conflict_decision_confirmed
            {
                let target_hint = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("新工作区文件");
                PolicyDecision::ParkedForDecision {
                    reason: format!(
                        "当前处于协作权限档位，新建工作区文件 `{target_hint}` 需要先向用户发起确认；请调用 `propose_decision(kind=\"manual_confirm\")` 展示确认卡并在用户确认后重试（动作：`{}`）。",
                        spec.action_id
                    ),
                    escalation_from_s1: true,
                }
            } else {
                PolicyDecision::DirectExec
            }
        }
        SideEffectTier::S2ContentProposal => PolicyDecision::RoutedToDiff {
            suggested_tool: "propose_edit".to_string(),
            reason: format!(
                "该操作会修改已有文档内容，请改用 `propose_edit` 生成修改建议供用户确认（动作：`{}`）。",
                spec.action_id
            ),
        },
        SideEffectTier::S3DestructiveOrExternal => PolicyDecision::ParkedForDecision {
            reason: format!(
                "该操作涉及文件变更或不可逆动作，请通过 `plan_workspace_operation` 或 `propose_decision` 向用户发起确认后再执行（动作：`{}`）。",
                spec.action_id
            ),
            escalation_from_s1: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::action_engine::spec::ActionDomain;

    fn sample_spec(id: &str, runtime: ActionRuntime, tier: SideEffectTier) -> AppActionSpec {
        AppActionSpec {
            action_id: id.into(),
            domain: ActionDomain::Document,
            runtime,
            summary: format!("action {id}"),
            keywords: vec![],
            effect_tier: tier,
            reversible: matches!(
                tier,
                SideEffectTier::S0PureRead | SideEffectTier::S1ReversibleLocal
            ),
            defer_loading: true,
            params_schema: serde_json::json!({ "type": "object" }),
            example_args: None,
            ui_anchor: Some("anchor-demo".into()),
            follow_up_action_ids: vec![],
            timeout_ms: 5_000,
        }
    }

    // covers: BR-AG-VERIFY-003
    // covers: BR-AG-STATE-007
    #[test]
    fn policy_engine_enforces_three_hard_gates_and_opens_s0_s1_by_default() {
        let dir = std::env::temp_dir().join(format!("binder-policy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let base_ctx = ActionPolicyContext {
            profile: AGENT_EDIT_1_0_PROFILE,
            gate_passed: true,
            cancelled: false,
            terminal: false,
            ws_root: Some(&dir),
            mounted: true,
            target_exists_conflict: false,
            s1_conflict_decision_confirmed: false,
            permission_level: AgentPermissionLevel::Autonomous,
            authorized_targets: None,
        };

        // 1. S0 & S1 默认全面开放
        let s0 = sample_spec("doc.check_quality", ActionRuntime::BackendRust, SideEffectTier::S0PureRead);
        assert_eq!(
            evaluate_action_policy(&s0, &base_ctx, &serde_json::json!({"relPath": "a.docx"})),
            PolicyDecision::DirectExec
        );
        let s1 = sample_spec("prv.export", ActionRuntime::BackendRust, SideEffectTier::S1ReversibleLocal);
        assert_eq!(
            evaluate_action_policy(&s1, &base_ctx, &serde_json::json!({"relPath": "a.md"})),
            PolicyDecision::DirectExec
        );

        // 2. S1 遇目标已存在动态升格为 S3 ParkedForDecision；持当前回合用户 confirm 凭证后放行 DirectExec
        let conflict_ctx = ActionPolicyContext {
            target_exists_conflict: true,
            ..base_ctx
        };
        assert!(matches!(
            evaluate_action_policy(&s1, &conflict_ctx, &serde_json::json!({"relPath": "a.md"})),
            PolicyDecision::ParkedForDecision { escalation_from_s1: true, .. }
        ));
        let confirmed_conflict_ctx = ActionPolicyContext {
            target_exists_conflict: true,
            s1_conflict_decision_confirmed: true,
            ..base_ctx
        };
        assert_eq!(
            evaluate_action_policy(&s1, &confirmed_conflict_ctx, &serde_json::json!({"relPath": "a.md"})),
            PolicyDecision::DirectExec
        );

        // 3. S2 强制 RoutedToDiff，S3 强制 ParkedForDecision（即便 s1_conflict_decision_confirmed=true 也不放宽真 S3）
        let s2 = sample_spec("doc.edit_body", ActionRuntime::BackendRust, SideEffectTier::S2ContentProposal);
        assert!(matches!(
            evaluate_action_policy(&s2, &base_ctx, &serde_json::json!({})),
            PolicyDecision::RoutedToDiff { .. }
        ));
        let s3 = sample_spec("ws.delete_file", ActionRuntime::BackendRust, SideEffectTier::S3DestructiveOrExternal);
        assert!(matches!(
            evaluate_action_policy(&s3, &confirmed_conflict_ctx, &serde_json::json!({})),
            PolicyDecision::ParkedForDecision { escalation_from_s1: false, .. }
        ));

        // 4. 硬门禁 1：路径越界 ../ 拒绝、未过门禁拒绝、受保护密钥域拒绝
        assert!(matches!(
            evaluate_action_policy(&s0, &base_ctx, &serde_json::json!({"relPath": "../../etc/passwd"})),
            PolicyDecision::Denied { code, .. } if code == "ACTION_PATH_OUT_OF_WORKSPACE"
        ));
        let no_gate = ActionPolicyContext {
            gate_passed: false,
            ..base_ctx
        };
        assert!(matches!(
            evaluate_action_policy(&s0, &no_gate, &serde_json::json!({})),
            PolicyDecision::Denied { code, .. } if code == "AG_GATE_REQUIRED"
        ));
        let secret = sample_spec("byok.delete_key", ActionRuntime::BackendRust, SideEffectTier::S0PureRead);
        assert!(matches!(
            evaluate_action_policy(&secret, &base_ctx, &serde_json::json!({})),
            PolicyDecision::Denied { code, .. } if code == "ACTION_PROTECTED_DOMAIN_FORBIDDEN"
        ));

        // 5. GuideOnly 与未挂载前端动作
        let guide = sample_spec("system.model_config", ActionRuntime::GuideOnly, SideEffectTier::S0PureRead);
        assert!(matches!(
            evaluate_action_policy(&guide, &base_ctx, &serde_json::json!({})),
            PolicyDecision::GuideOnly { .. }
        ));
        let ui = sample_spec("ui.view.setRuler", ActionRuntime::FrontendUi, SideEffectTier::S1ReversibleLocal);
        let unmounted = ActionPolicyContext {
            mounted: false,
            ..base_ctx
        };
        assert!(matches!(
            evaluate_action_policy(&ui, &unmounted, &serde_json::json!({})),
            PolicyDecision::Denied { code, .. } if code == "ACTION_UI_NOT_MOUNTED"
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-VERIFY-003
    // covers: BR-AG-STATE-007
    #[test]
    fn policy_engine_gates_collaborative_file_creation_readonly_and_workbook_targets() {
        let dir = std::env::temp_dir().join(format!("binder-policy-perm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let create_xlsx = sample_spec(
            "doc.create_xlsx",
            ActionRuntime::BackendRust,
            SideEffectTier::S1ReversibleLocal,
        );
        let create_pptx = sample_spec(
            "doc.create_pptx",
            ActionRuntime::BackendRust,
            SideEffectTier::S1ReversibleLocal,
        );
        let wb_layout = sample_spec(
            "workbook.set_layout",
            ActionRuntime::BackendRust,
            SideEffectTier::S1ReversibleLocal,
        );
        let read_only_action = sample_spec(
            "doc.check_quality",
            ActionRuntime::BackendRust,
            SideEffectTier::S0PureRead,
        );

        let mut authorized = HashSet::new();
        authorized.insert("allowed.xlsx".to_string());

        let collab_ctx = ActionPolicyContext {
            profile: AGENT_EDIT_1_0_PROFILE,
            gate_passed: true,
            cancelled: false,
            terminal: false,
            ws_root: Some(&dir),
            mounted: true,
            target_exists_conflict: false,
            s1_conflict_decision_confirmed: false,
            permission_level: AgentPermissionLevel::Standard,
            authorized_targets: Some(&authorized),
        };

        // 1. 协作档新建 .xlsx / .pptx 必须停泊确认卡；持确认凭证后放行；自主档直通
        assert!(matches!(
            evaluate_action_policy(
                &create_xlsx,
                &collab_ctx,
                &serde_json::json!({"relPath": "q3.xlsx"})
            ),
            PolicyDecision::ParkedForDecision {
                escalation_from_s1: true,
                ..
            }
        ));
        assert!(matches!(
            evaluate_action_policy(
                &create_pptx,
                &collab_ctx,
                &serde_json::json!({"relPath": "deck.pptx"})
            ),
            PolicyDecision::ParkedForDecision {
                escalation_from_s1: true,
                ..
            }
        ));
        let collab_confirmed = ActionPolicyContext {
            s1_conflict_decision_confirmed: true,
            ..collab_ctx
        };
        assert_eq!(
            evaluate_action_policy(
                &create_xlsx,
                &collab_confirmed,
                &serde_json::json!({"relPath": "q3.xlsx"})
            ),
            PolicyDecision::DirectExec
        );
        let auto_ctx = ActionPolicyContext {
            permission_level: AgentPermissionLevel::Autonomous,
            ..collab_ctx
        };
        assert_eq!(
            evaluate_action_policy(
                &create_xlsx,
                &auto_ctx,
                &serde_json::json!({"relPath": "q3.xlsx"})
            ),
            PolicyDecision::DirectExec
        );

        // 2. 只读档拒绝非 S0 动作，放行 S0
        let readonly_ctx = ActionPolicyContext {
            permission_level: AgentPermissionLevel::Readonly,
            ..collab_ctx
        };
        assert!(matches!(
            evaluate_action_policy(
                &create_xlsx,
                &readonly_ctx,
                &serde_json::json!({"relPath": "q3.xlsx"})
            ),
            PolicyDecision::Denied { code, .. } if code == "AG_PERMISSION_READONLY"
        ));
        assert_eq!(
            evaluate_action_policy(&read_only_action, &readonly_ctx, &serde_json::json!({})),
            PolicyDecision::DirectExec
        );

        // 3. workbook.* 写动作受 ExplicitEditTargetSet 校验
        assert!(matches!(
            evaluate_action_policy(
                &wb_layout,
                &collab_ctx,
                &serde_json::json!({"relPath": "other.xlsx", "sheetId": "1"})
            ),
            PolicyDecision::Denied { code, .. } if code == "AG_EDIT_TARGET_UNAUTHORIZED"
        ));
        assert_eq!(
            evaluate_action_policy(
                &wb_layout,
                &collab_ctx,
                &serde_json::json!({"relPath": "./allowed.xlsx", "sheetId": "1"})
            ),
            PolicyDecision::DirectExec
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
