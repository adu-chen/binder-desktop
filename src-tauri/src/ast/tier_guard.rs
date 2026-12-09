//! AST-AG-MEM-TIER3-01 2A · 确定性记忆分级守卫（MemoryTier / BR-AST-DATA-006）
//!
//! 纯函数、零 LLM 成本：在写入前把 Agent 请求的 scope 收敛到 session / workspace / user。
//! 4 条硬规则（顺序固定，严禁弱化）：
//! 1. auto + user → 拒绝（防自动污染用户级）；
//! 2. user 且 kind 非 preference/style → 降级 workspace；
//! 3. 临时/测试信号且无显式长期声明 → 强制 session（防跨会话串话）；
//! 4. requested_scope 为空/非法 → 保守 session。

use crate::ipc::IpcError;

pub const TIER_SESSION: &str = "session";
pub const TIER_WORKSPACE: &str = "workspace";
pub const TIER_USER: &str = "user";

/// 临时/测试信号词表（大小写不敏感子串匹配）。
pub const TEMPORARY_SIGNALS: &[&str] = &[
    "测试代号",
    "测试编号",
    "本次测试",
    "这次测试",
    "仅本次",
    "临时",
    "先记住",
    "当前对话",
    "本会话",
    "这次任务",
    "本次任务",
    "debug",
    "test code",
    "test_code",
    "smoke test",
    "adutest",
];

/// 显式长期跨会话声明词表（大小写不敏感子串匹配）。
pub const LONG_TERM_DECLARATIONS: &[&str] = &[
    "本项目以后",
    "这个项目以后",
    "所有项目",
    "以后每次",
    "全局",
    "永久",
    "长期遵守",
    "跨会话",
];

/// 分级守卫输入（纯数据，不触库）。
#[derive(Debug)]
pub struct MemoryTierInput<'a> {
    pub requested_scope: &'a str, // "session" | "workspace" | "user"
    pub kind: &'a str,
    pub content: &'a str,
    pub source: &'a str, // "explicit" | "auto"
    pub scope_reason: &'a str,
}

/// 分级守卫输出。
#[derive(Debug)]
pub struct ResolvedMemoryTier {
    pub effective_scope: &'static str, // "session" | "workspace" | "user"
    pub downgraded: bool,
    pub downgrade_reason: Option<String>,
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    let lower = haystack.to_lowercase();
    needles.iter().any(|needle| lower.contains(needle))
}

/**
 * @GOV
 * codes:    BR-AST-DATA-006-RB-AST-AST-MEMORY-965
 * type:     RB
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-006
 * term_ref: TERM-AST-005
 * boundary: in=MemoryTierInput | out=ResolvedMemoryTier(deterministicNoLlm,autoUserForbidden,tempForcedSession)
 */
/// 确定性分级（BR-AST-DATA-006）：按 4 条硬规则返回 effective_scope；仅 auto+user 返回错误，
/// 其余非法/越权输入保守降级，不把决定权交回 LLM。
pub fn resolve_memory_tier(
    input: &MemoryTierInput<'_>,
) -> Result<ResolvedMemoryTier, IpcError> {
    let requested = input.requested_scope.trim();
    let valid_scope = matches!(requested, "session" | "workspace" | "user");
    if !valid_scope {
        return Ok(ResolvedMemoryTier {
            effective_scope: TIER_SESSION,
            downgraded: true,
            downgrade_reason: Some("作用域缺省或非法，已默认仅当前会话有效".to_string()),
        });
    }

    let is_auto = input.source.trim().eq_ignore_ascii_case("auto");
    if is_auto && requested == "user" {
        return Err(IpcError::new(
            "AST_AUTO_USER_FORBIDDEN",
            "用户级记忆禁止 Agent 自动写入；请由用户显式创建或确认",
            false,
            false,
        ));
    }

    let mut effective: &'static str = match requested {
        "user" => TIER_USER,
        "workspace" => TIER_WORKSPACE,
        _ => TIER_SESSION,
    };
    let mut reasons: Vec<String> = Vec::new();

    // 规则 2：用户级仅允许 preference/style，否则先降到 workspace，再走规则 3 复核。
    if effective == TIER_USER && !matches!(input.kind, "preference" | "style") {
        effective = TIER_WORKSPACE;
        reasons.push("用户级仅允许 preference/style，已降级".to_string());
    }

    // 规则 3：临时/测试信号且无显式长期声明 → 强制 session。
    let has_temporary = contains_any(input.content, TEMPORARY_SIGNALS)
        || contains_any(input.scope_reason, TEMPORARY_SIGNALS);
    let has_long_term = contains_any(input.content, LONG_TERM_DECLARATIONS)
        || contains_any(input.scope_reason, LONG_TERM_DECLARATIONS);
    if requested != "session" && has_temporary && !has_long_term && effective != TIER_SESSION {
        effective = TIER_SESSION;
        reasons.push(
            "检测到临时/测试上下文信号，已自动限定为仅当前会话有效".to_string(),
        );
    }

    let downgraded = !reasons.is_empty();
    Ok(ResolvedMemoryTier {
        effective_scope: effective,
        downgraded,
        downgrade_reason: if reasons.is_empty() {
            None
        } else {
            Some(reasons.join("；"))
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input<'a>(scope: &'a str, kind: &'a str, content: &'a str, source: &'a str) -> MemoryTierInput<'a> {
        MemoryTierInput {
            requested_scope: scope,
            kind,
            content,
            source,
            scope_reason: "",
        }
    }

    // covers: BR-AST-DATA-006
    #[test]
    fn temporary_test_signal_forces_session() {
        let out = resolve_memory_tier(&input(
            "workspace",
            "fact",
            "测试代号：adutest009",
            "explicit",
        ))
        .unwrap();
        assert_eq!(out.effective_scope, "session");
        assert!(out.downgraded);
        assert!(out.downgrade_reason.unwrap().contains("临时"));
    }

    // covers: BR-AST-DATA-006
    #[test]
    fn explicit_long_term_declaration_keeps_user_scope() {
        let out = resolve_memory_tier(&input(
            "user",
            "style",
            "所有项目禁用感叹号",
            "explicit",
        ))
        .unwrap();
        assert_eq!(out.effective_scope, "user");
        assert!(!out.downgraded);
    }

    // covers: BR-AST-DATA-006
    #[test]
    fn auto_user_is_forbidden() {
        let err = resolve_memory_tier(&input("user", "preference", "自动偏好", "auto"))
            .unwrap_err();
        assert_eq!(err.code, "AST_AUTO_USER_FORBIDDEN");
    }

    // covers: BR-AST-DATA-006
    #[test]
    fn user_fact_downgrades_to_workspace() {
        let out = resolve_memory_tier(&input("user", "fact", "项目设定", "explicit")).unwrap();
        assert_eq!(out.effective_scope, "workspace");
        assert!(out.downgraded);
        assert!(out.downgrade_reason.unwrap().contains("用户级"));
    }

    // covers: BR-AST-DATA-006
    #[test]
    fn invalid_scope_defaults_to_session() {
        let out = resolve_memory_tier(&input("", "fact", "x", "explicit")).unwrap();
        assert_eq!(out.effective_scope, "session");
        assert!(out.downgraded);
    }
}
