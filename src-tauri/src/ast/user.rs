//! AST-MEM-USER-01 · 本机全局用户级写作偏好（UserMemoryEntry / BR-AST-DATA-003）
//!
//! 无 `workspace_id`：结构性保证用户级条目不会被按项目误查；只允许 `preference`/`style`，
//! SQL CHECK + Rust 双重校验；删除/撤销对所有 workspace 立即停止供给且不可复活。
//! 本模块复用 SM-AST-01 的生命周期语义（active/revoked），`enabled` 仅作供给过滤。

use crate::ipc::IpcError;
use crate::types::MemoryInjection;
use rusqlite::{Connection, OptionalExtension};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// 用户级 active 记忆上限（BR-AST-DATA-004）。
pub const MAX_USER_ACTIVE_MEMORIES: i64 = 100;
/// 单条记忆内容上限（字符）。
pub const MAX_USER_MEMORY_CONTENT_CHARS: usize = 400;
/// 用户级允许的类型（严格硬限制）。
pub const USER_MEMORY_KINDS: &[&str] = &["preference", "style"];

#[derive(Debug, Clone)]
pub struct UserMemoryEntry {
    pub entry_id: String,
    pub memory_kind: String,
    pub content: String,
    pub status: String,
    pub enabled: bool,
    pub origin_turn: String,
    pub source_tier: String,
    pub created_at: i64,
    pub scope: String,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

static SEQ: AtomicU64 = AtomicU64::new(0);

fn gen_entry_id() -> String {
    format!(
        "umem_{}_{}",
        now_millis(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

/**
 * @GOV
 * codes:    BR-AST-DATA-003-QUERY-AST-AST-MEMORY-930
 * type:     QUERY
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-003
 * term_ref: TERM-AST-003
 * boundary: in=none | out=activeEnabledUserMemoryEntries(onlyPreferenceStyle,noWorkspaceId)
 */
/// 用户级 active+enabled 条目（BR-AST-DATA-003）：无 workspace 参数，结构性保证本机全局；
/// 仅返回 preference/style；空集不注入噪声。
pub fn list_active(conn: &Connection) -> rusqlite::Result<Vec<MemoryInjection>> {
    let mut stmt = conn.prepare(
        "SELECT entry_id, memory_kind, content, origin_turn, source_tier FROM user_memory_entries \
         WHERE status='active' AND enabled=1 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(MemoryInjection {
            entry_id: r.get(0)?,
            memory_kind: r.get(1)?,
            content: r.get(2)?,
            origin_turn: r.get(3)?,
            scope: "user".to_string(),
            enabled: true,
            source_tier: r.get(4)?,
        })
    })?;
    rows.collect()
}

/**
 * @GOV
 * codes:    BR-AST-DATA-003-QUERY-AST-AST-MEMORY-931, BR-AST-DATA-004-QUERY-AST-AST-MEMORY-931
 * type:     QUERY
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-003, BR-AST-DATA-004
 * term_ref: TERM-AST-003
 * boundary: in=includeRevoked | out=manageableUserMemoryEntriesWithEnabledAndCreatedAt
 */
/// 管理面列举（BR-AST-DATA-003/004）：`include_revoked=true` 时含已删除条目（仅查看，不可恢复）。
pub fn list_manageable(
    conn: &Connection,
    include_revoked: bool,
) -> rusqlite::Result<Vec<UserMemoryEntry>> {
    let sql = if include_revoked {
        "SELECT entry_id, memory_kind, content, status, enabled, origin_turn, source_tier, created_at \
         FROM user_memory_entries ORDER BY created_at ASC"
    } else {
        "SELECT entry_id, memory_kind, content, status, enabled, origin_turn, source_tier, created_at \
         FROM user_memory_entries WHERE status='active' ORDER BY created_at ASC"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |r| {
        Ok(UserMemoryEntry {
            entry_id: r.get(0)?,
            memory_kind: r.get(1)?,
            content: r.get(2)?,
            status: r.get(3)?,
            enabled: r.get::<_, i64>(4)? != 0,
            origin_turn: r.get(5)?,
            source_tier: r.get(6)?,
            created_at: r.get(7)?,
            scope: "user".to_string(),
        })
    })?;
    rows.collect()
}

/// 按关键词检索本机用户级 active+enabled 偏好（按需召回兜底）。
pub fn search_active(
    conn: &Connection,
    query: &str,
    limit: usize,
) -> rusqlite::Result<Vec<MemoryInjection>> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|t| t.trim().to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    let mut items = list_active(conn)?;
    if !terms.is_empty() {
        items.retain(|item| {
            let haystack = format!("{} {}", item.memory_kind, item.content).to_lowercase();
            terms.iter().any(|t| haystack.contains(t))
        });
    }
    items.truncate(limit.max(1));
    Ok(items)
}

/**
 * @GOV
 * codes:    BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-932, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-932
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-003, BR-AST-DATA-004
 * term_ref: TERM-AST-003
 * boundary: in=UserMemoryCandidate | out=visibleGlobalEntry(onlyPreferenceStyle,deduped,limitedAt100)
 */
/// 用户级写入（BR-AST-DATA-003/004）：仅 preference/style；内容 1..=400；来源可溯；去重；active 上限
/// 100。命中同 kind+content 的 active 条目返回原 entry_id 并标记 `deduped`。
pub fn create_memory_detailed(
    conn: &Connection,
    memory_kind: &str,
    content: &str,
    origin_turn: &str,
) -> Result<crate::ast::MemoryWriteOutcome, IpcError> {
    let kind = memory_kind.trim();
    let content = content.trim();
    let origin = origin_turn.trim();
    if !USER_MEMORY_KINDS.contains(&kind) {
        return Err(IpcError::new(
            "AST_INVALID_USER_KIND",
            "用户级记忆仅允许 preference/style；项目事实不得写入全局记忆",
            false,
            false,
        ));
    }
    if content.is_empty() || content.chars().count() > MAX_USER_MEMORY_CONTENT_CHARS {
        return Err(IpcError::new(
            "AST_INVALID_CONTENT",
            "记忆内容必须为 1..=400 字符的非空字符串",
            false,
            false,
        ));
    }
    if origin.is_empty() {
        return Err(IpcError::new(
            "AST_CAPTURE_REJECTED",
            "记忆写入被拒：来源不可溯（无来源不写入）",
            false,
            false,
        ));
    }
    let tier = crate::ast::infer_source_tier(origin);
    if tier == "auto" {
        return Err(IpcError::new(
            "AST_AUTO_USER_FORBIDDEN",
            "Agent 自动记忆仅允许写入当前项目（workspace），不得自动写入所有项目（user）全局偏好",
            false,
            false,
        ));
    }
    if let Some(existing) = find_active_duplicate(conn, kind, content)
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆去重查询失败: {e}"), true, false))?
    {
        return Ok(crate::ast::MemoryWriteOutcome {
            entry_id: existing,
            deduped: true,
            source_tier: tier.to_string(),
            suppressed: false,
        });
    }
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM user_memory_entries WHERE status='active'",
            [],
            |r| r.get(0),
        )
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆计数失败: {e}"), true, false))?;
    if count >= MAX_USER_ACTIVE_MEMORIES {
        return Err(IpcError::new(
            "AST_MEMORY_LIMIT",
            "用户级记忆已达 100 条上限，请先删除或停用部分条目",
            false,
            false,
        ));
    }
    let entry_id = gen_entry_id();
    conn.execute(
        "INSERT INTO user_memory_entries \
         (entry_id, memory_kind, content, origin_turn, status, enabled, source_tier, created_at, revoked_at) \
         VALUES (?1, ?2, ?3, ?4, 'active', 1, ?5, ?6, NULL)",
        (&entry_id, kind, content, origin, tier, now_millis()),
    )
    .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆落库失败: {e}"), true, false))?;
    Ok(crate::ast::MemoryWriteOutcome {
        entry_id,
        deduped: false,
        source_tier: tier.to_string(),
        suppressed: false,
    })
}

fn find_active_duplicate(
    conn: &Connection,
    memory_kind: &str,
    content: &str,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT entry_id FROM user_memory_entries \
         WHERE memory_kind=?1 AND content=?2 AND status='active' LIMIT 1",
        (memory_kind, content),
        |r| r.get(0),
    )
    .optional()
}

/**
 * @GOV
 * codes:    BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-933, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-933
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-003, BR-AST-DATA-004
 * term_ref: TERM-AST-003
 * boundary: in=entryIdContent | out=updatedActiveUserEntry(rejectsDuplicateOrRevoked)
 */
/// 编辑用户级条目（BR-AST-DATA-003/004）：仅 active 可改；不得改成另一条 active 的重复内容。
pub fn update_memory(conn: &Connection, entry_id: &str, content: &str) -> Result<(), IpcError> {
    let content = content.trim();
    if content.is_empty() || content.chars().count() > MAX_USER_MEMORY_CONTENT_CHARS {
        return Err(IpcError::new(
            "AST_INVALID_CONTENT",
            "记忆内容必须为 1..=400 字符的非空字符串",
            false,
            false,
        ));
    }
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT status, memory_kind FROM user_memory_entries WHERE entry_id=?1",
            [entry_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆查询失败: {e}"), true, false))?;
    let (status, kind) = match row {
        Some(v) => v,
        None => {
            return Err(IpcError::new(
                "AST_MEMORY_NOT_FOUND",
                "未找到该用户级记忆条目",
                false,
                false,
            ))
        }
    };
    if status != "active" {
        return Err(IpcError::new(
            "AST_MEMORY_IMMUTABLE",
            "已撤销的记忆不可编辑或恢复",
            false,
            false,
        ));
    }
    let dup: Option<String> = conn
        .query_row(
            "SELECT entry_id FROM user_memory_entries \
             WHERE memory_kind=?1 AND content=?2 AND status='active' AND entry_id<>?3 LIMIT 1",
            (&kind, content, entry_id),
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆去重查询失败: {e}"), true, false))?;
    if dup.is_some() {
        return Err(IpcError::new(
            "AST_MEMORY_DUPLICATE",
            "已存在相同类型与内容的用户级记忆，请直接编辑原条目",
            false,
            false,
        ));
    }
    conn.execute(
        "UPDATE user_memory_entries SET content=?1 WHERE entry_id=?2 AND status='active'",
        (content, entry_id),
    )
    .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆更新失败: {e}"), true, false))?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AST-DATA-002-EFFECT-AST-AST-MEMORY-934, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-934
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-002, BR-AST-DATA-003
 * term_ref: TERM-AST-003
 * boundary: in=entryIdEnabled | out=userEntrySupplyToggled(rejectsRevoked)
 */
/// 启停用户级条目（BR-AST-DATA-002/003）：仅 active 可切换；`enabled` 只影响自动注入，不改变生命周期。
pub fn set_enabled(conn: &Connection, entry_id: &str, enabled: bool) -> Result<(), IpcError> {
    let n = conn
        .execute(
            "UPDATE user_memory_entries SET enabled=?1 WHERE entry_id=?2 AND status='active'",
            (if enabled { 1 } else { 0 }, entry_id),
        )
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("用户记忆启停失败: {e}"), true, false))?;
    if n == 0 {
        return Err(IpcError::new(
            "AST_MEMORY_IMMUTABLE",
            "条目不存在或已撤销，无法启停",
            false,
            false,
        ));
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-935, BR-AST-DATA-003-EFFECT-AST-AST-MEMORY-935
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-001, BR-AST-DATA-003
 * term_ref: TERM-AST-003
 * boundary: in=entryId | out=revokedUserEntry(supplyStopsGloballyIrreversible)
 */
/// 删除/撤销用户级条目（BR-AST-DATA-003）：置 revoked；对所有 workspace 立即停止供给；不可复活。
pub fn revoke_memory(conn: &Connection, entry_id: &str) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "UPDATE user_memory_entries SET status='revoked', revoked_at=?2 \
         WHERE entry_id=?1 AND status='active'",
        (entry_id, now_millis()),
    )?;
    Ok(n == 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    // covers: BR-AST-DATA-003
    #[test]
    fn rejects_project_facts_and_session_context_in_user_scope() {
        let conn = fresh();
        for kind in ["fact", "session_context", "project_fact", ""] {
            let err = create_memory_detailed(&conn, kind, "x", "manual:user").unwrap_err();
            assert_eq!(err.code, "AST_INVALID_USER_KIND");
        }
        let ok = create_memory_detailed(&conn, "style", "全文禁用感叹号", "manual:user").unwrap();
        assert!(!ok.deduped);
        assert!(ok.entry_id.starts_with("umem_"));
    }

    // covers: BR-AST-DATA-003, BR-AST-DATA-004
    #[test]
    fn dedupes_and_caps_user_memories() {
        let conn = fresh();
        let first = create_memory_detailed(&conn, "preference", "简洁", "manual:user").unwrap();
        let again = create_memory_detailed(&conn, "preference", "简洁", "manual:user").unwrap();
        assert!(again.deduped);
        assert_eq!(again.entry_id, first.entry_id);
        assert_eq!(list_active(&conn).unwrap().len(), 1);

        for i in 0..(MAX_USER_ACTIVE_MEMORIES - 1) {
            create_memory_detailed(&conn, "style", &format!("风格{i}"), "manual:user").unwrap();
        }
        assert_eq!(
            list_active(&conn).unwrap().len() as i64,
            MAX_USER_ACTIVE_MEMORIES
        );
        let err = create_memory_detailed(&conn, "style", "超限", "manual:user").unwrap_err();
        assert_eq!(err.code, "AST_MEMORY_LIMIT");
    }

    // covers: BR-AST-STATE-001, BR-AST-DATA-003
    #[test]
    fn edit_toggle_revoke_and_terminal_state() {
        let conn = fresh();
        let id = create_memory_detailed(&conn, "preference", "初稿", "manual:user")
            .unwrap()
            .entry_id;
        update_memory(&conn, &id, "改稿").unwrap();
        assert_eq!(list_active(&conn).unwrap()[0].content, "改稿");
        set_enabled(&conn, &id, false).unwrap();
        assert!(list_active(&conn).unwrap().is_empty());
        set_enabled(&conn, &id, true).unwrap();
        assert_eq!(list_active(&conn).unwrap().len(), 1);

        assert!(revoke_memory(&conn, &id).unwrap());
        assert!(!revoke_memory(&conn, &id).unwrap());
        assert!(list_active(&conn).unwrap().is_empty());
        assert_eq!(
            update_memory(&conn, &id, "复活").unwrap_err().code,
            "AST_MEMORY_IMMUTABLE"
        );
        assert_eq!(
            set_enabled(&conn, &id, true).unwrap_err().code,
            "AST_MEMORY_IMMUTABLE"
        );
        // 已删除仍可在管理面查看（include_revoked），但不可恢复
        assert_eq!(list_manageable(&conn, true).unwrap().len(), 1);
        assert_eq!(list_manageable(&conn, true).unwrap()[0].status, "revoked");
    }

    // covers: BR-AST-DATA-003
    #[test]
    fn user_scope_has_no_workspace_dimension() {
        let conn = fresh();
        create_memory_detailed(&conn, "style", "跨项目生效", "manual:user").unwrap();
        // 同一连接里没有任何 workspace 行，用户级条目仍可见：结构性证明无 workspace_id。
        let rows = list_active(&conn).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].scope, "user");
        assert_eq!(rows[0].entry_id.starts_with("umem_"), true);
    }
}
