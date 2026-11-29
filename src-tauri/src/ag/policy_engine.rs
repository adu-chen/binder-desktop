//! WP-AE-06 · 统一应用动作策略裁决引擎（ActionPolicyEngine）。
//!
//! 承接 A-AG-M-T-01（BR-AG-VERIFY-003 / TERM-AG-028 / TERM-AG-029）与
//! A-AG-M-S-01 §4.2（BR-AG-STATE-007 / SM-AG-02 策略分支）：
//! 只守 **3 条不可妥协的硬门禁**（边界/密钥/订阅、不可逆破坏写经 Diff Edit/DecisionRequest、
//! 外部与引用数据仅限 data-only）；在硬门禁之内对 `S0_PureRead` 与 `S1_ReversibleLocal`
//! 默认全面放行，遇目标已存在等动态冲突时自动升格至 `S3` 停泊裁决。

use crate::action_engine::spec::{ActionRuntime, AppActionSpec, SideEffectTier};
use crate::ag::turn::AGENT_EDIT_1_0_PROFILE;
use crate::workspace::resolve_in_workspace;
use serde::{Deserialize, Serialize};
use serde_json::Value;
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
    /// 仅用于释放由 S1 动态升格的覆写冲突，绝不放宽真正 S3 破坏性动作。
    pub s1_conflict_decision_confirmed: bool,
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
                "「{}」属于用户自主操作区（GuideOnly），请引导用户点击对应入口完成操作。",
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

    // 硬门禁 2：按 SideEffectTier 分级裁决（S0/S1 默认全面开放，S2 强制 Diff Edit，S3 强制 DecisionRequest）
    match spec.effect_tier {
        SideEffectTier::S0PureRead => PolicyDecision::DirectExec,
        SideEffectTier::S1ReversibleLocal => {
            if ctx.target_exists_conflict && !ctx.s1_conflict_decision_confirmed {
                PolicyDecision::ParkedForDecision {
                    reason: format!(
                        "动作 `{}` 目标文件已存在，为防静默覆写已动态升格为 S3 前置裁决；请调用 `propose_decision(kind=\"manual_confirm\")` 向用户确认是否覆盖或改用新文件名。",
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
                "动作 `{}` 涉及既有文档内容修改（S2），必须经 `propose_edit` 生成 DiffCard 供用户后置裁决（X-FORBID-006）。",
                spec.action_id
            ),
        },
        SideEffectTier::S3DestructiveOrExternal => PolicyDecision::ParkedForDecision {
            reason: format!(
                "动作 `{}` 属于破坏性/磁盘资源变更或外部操作（S3），必须经 `plan_workspace_operation` 或 `propose_decision` 停泊于 DecisionRequest，待用户明确确认后执行。",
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
}
