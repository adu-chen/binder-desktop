//! PI-AST-* · 记忆写入机SM-AST-01/隔离/供给 · AST-MEMORY（workspace级隔离）
//!
//! G4 已落（全 3 规则）：PI-AST-01 store（workspace 级隔离查询，BR-AST-DATA-001）、PI-AST-02 capture
//! （自动写入机 SM-AST-01 + 撤销不可复活，BR-AST-STATE-001）、PI-AST-03 supply（记忆注入供给：active+
//! 分级/空集不注入/可溯源，BR-AST-DATA-002）。承接 L2 见 A-AST-M-T-01 / A-AST-M-S-01 / A-AST-X-L-01。

/// PI-AST-01 · 记忆条目存储与 workspace 级隔离（BR-AST-DATA-001）。
pub mod store;

/// PI-AST-02 · 自动写入机 SM-AST-01 与类型分级（BR-AST-STATE-001）。
pub mod capture;

/// PI-AST-03 · 记忆注入供给（BR-AST-DATA-002）。
pub mod supply;

/// AST-MEM-USER-01 · 本机全局用户级写作偏好（BR-AST-DATA-003）。
pub mod user;

/// AST-AG-MEM-TIER3-01 2A · 会话级记忆（BR-AST-DATA-005）。
pub mod session;

/// AST-AG-MEM-TIER3-01 2A · 确定性记忆分级守卫（BR-AST-DATA-006）。
pub mod tier_guard;

/// AST-AG-MEM-TIER3-01 2A · 跨层迁移事务（BR-AST-STATE-002）。
pub mod reclassify;

/// Tauri command 适配层。
pub mod routes;

/// 写入结果（AST-MEM-UI-01 / AST-MEM-AUTO-01）：
/// - `deduped=true`：命中已有 active 条目，未新增行；
/// - `suppressed=true`：`auto` 写入命中用户已删除（revoked）指纹，静默抑制防复发。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemoryWriteOutcome {
    pub entry_id: String,
    pub deduped: bool,
    pub source_tier: String,
    pub suppressed: bool,
}

/// 归一化记忆内容指纹（忽略首尾空白、折叠连续空白并转小写），用于去重与已删除抑制。
pub fn normalize_memory_fingerprint(content: &str) -> String {
    content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// 判定是否为人类主导记忆（L2：manual / explicit / confirmed），优先级高于 Agent 自动记忆（L3：auto）。
pub fn is_human_authored_tier(source_tier: &str) -> bool {
    source_tier != "auto"
}

/// 从 origin_turn 推断默认来源权威层。
pub fn infer_source_tier(origin_turn: &str) -> &'static str {
    let trimmed = origin_turn.trim();
    if trimmed.starts_with("auto-action:") {
        "auto"
    } else if trimmed.starts_with("explicit-action:") {
        "explicit"
    } else {
        "manual"
    }
}
