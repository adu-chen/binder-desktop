//! AST-AG-MEM-TIER3-01 2A · 会话级记忆（SessionMemoryEntry / BR-AST-DATA-005）
//!
//! 会话级临时约定：以 `(workspace_id, session_id)` 双键隔离；`smem_` 前缀与项目级 `mem_`、
//! 用户级 `umem_` 严格区分；active 上限 50；Fork 继承 active 条目、删除会话级联清理。
//! 复用 SM-AST-01 生命周期语义（active/revoked），`enabled` 仅作供给过滤。

use crate::ipc::IpcError;
use crate::types::MemoryInjection;
use rusqlite::Connection;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// 单会话 active 记忆上限（BR-AST-DATA-005）。
pub const MAX_SESSION_ACTIVE_MEMORIES: i64 = 50;
/// 单条记忆内容上限（字符）。
pub const MAX_SESSION_MEMORY_CONTENT_CHARS: usize = 400;
/// 会话级允许的类型。
pub const SESSION_MEMORY_KINDS: &[&str] =
    &["preference", "style", "fact", "lesson", "session_context"];
/// 会话级来源权威层（与 v30 全局 source_tier 对齐）。
pub const SESSION_SOURCE_TIERS: &[&str] = &["manual", "explicit", "confirmed", "auto"];

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

static SEQ: AtomicU64 = AtomicU64::new(0);

fn gen_entry_id() -> String {
    format!(
        "smem_{}_{}",
        now_millis(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

fn normalize_tier<'a>(source_tier: &'a str, origin_turn: &str) -> &'a str {
    let trimmed = source_tier.trim();
    if SESSION_SOURCE_TIERS.contains(&trimmed) {
        trimmed
    } else {
        crate::ast::infer_source_tier(origin_turn)
    }
}

/**
 * @GOV
 * codes:    BR-AST-DATA-005-QUERY-AST-AST-MEMORY-960
 * type:     QUERY
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-005
 * term_ref: TERM-AST-004
 * boundary: in=workspaceIdSessionId | out=activeEnabledSessionMemoryEntries(scoped)
 */
/// 会话级 active+enabled 条目（BR-AST-DATA-005）：仅当前 workspace + session 可见；
/// 他会话/他 workspace 不可见；返回 `scope="session"`，空集不注入。
pub fn list_active(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<MemoryInjection>> {
    let mut stmt = conn.prepare(
        "SELECT entry_id, memory_kind, content, origin_turn, source_tier \
         FROM session_memory_entries \
         WHERE workspace_id=?1 AND session_id=?2 AND status='active' AND enabled=1 \
         ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map((workspace_id, session_id), |r| {
        Ok(MemoryInjection {
            entry_id: r.get(0)?,
            memory_kind: r.get(1)?,
            content: r.get(2)?,
            origin_turn: r.get(3)?,
            scope: "session".to_string(),
            enabled: true,
            source_tier: r.get(4)?,
        })
    })?;
    rows.collect()
}

/**
 * @GOV
 * codes:    BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-961, BR-AST-DATA-004-EFFECT-AST-AST-MEMORY-961
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-005, BR-AST-DATA-004
 * term_ref: TERM-AST-004
 * boundary: in=SessionMemoryCandidate | out=visibleSessionEntry(deduped,autoRevokedSuppressed,limitedAt50)
 */
/// 会话级写入（BR-AST-DATA-005/004）：
/// - kind 白名单 5 类；内容 1..=400；origin 可溯；source_tier 归一化；
/// - 同会话同 kind 归一化指纹：active 命中返回原条目；revoked 命中且本次为 `auto` → 静默抑制
///   （`suppressed=true`），不复活；
/// - active 上限 50。
pub fn capture_session_memory(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    memory_kind: &str,
    content: &str,
    origin_turn: &str,
    source_tier: &str,
) -> Result<crate::ast::MemoryWriteOutcome, IpcError> {
    let kind = memory_kind.trim();
    let content = content.trim();
    let origin = origin_turn.trim();
    let workspace_id = workspace_id.trim();
    let session_id = session_id.trim();
    if workspace_id.is_empty() || session_id.is_empty() {
        return Err(IpcError::new(
            "AST_INVALID_SESSION",
            "会话级记忆必须带 workspace_id 与 session_id",
            false,
            false,
        ));
    }
    if !SESSION_MEMORY_KINDS.contains(&kind) {
        return Err(IpcError::new(
            "AST_INVALID_KIND",
            "会话级记忆类型非法：仅允许 preference/style/fact/lesson/session_context",
            false,
            false,
        ));
    }
    if content.is_empty() || content.chars().count() > MAX_SESSION_MEMORY_CONTENT_CHARS {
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
    let tier = normalize_tier(source_tier, origin);
    let target_fp = crate::ast::normalize_memory_fingerprint(content);
    let mut stmt = conn
        .prepare(
            "SELECT entry_id, content, status, source_tier FROM session_memory_entries \
             WHERE workspace_id=?1 AND session_id=?2 AND memory_kind=?3 \
             ORDER BY created_at ASC",
        )
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("会话记忆查询失败: {e}"), true, false))?;
    let rows = stmt
        .query_map((workspace_id, session_id, kind), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("会话记忆查询失败: {e}"), true, false))?;
    for row in rows {
        let (entry_id, existing_content, status, existing_tier) = row
            .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("会话记忆读取失败: {e}"), true, false))?;
        if crate::ast::normalize_memory_fingerprint(&existing_content) != target_fp {
            continue;
        }
        if status == "active" {
            return Ok(crate::ast::MemoryWriteOutcome {
                entry_id,
                deduped: true,
                source_tier: existing_tier,
                suppressed: false,
            });
        }
        if status == "revoked" && tier == "auto" {
            return Ok(crate::ast::MemoryWriteOutcome {
                entry_id: String::new(),
                deduped: false,
                source_tier: "auto".to_string(),
                suppressed: true,
            });
        }
    }
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM session_memory_entries \
             WHERE workspace_id=?1 AND session_id=?2 AND status='active'",
            (workspace_id, session_id),
            |r| r.get(0),
        )
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("会话记忆计数失败: {e}"), true, false))?;
    if count >= MAX_SESSION_ACTIVE_MEMORIES {
        return Err(IpcError::new(
            "AST_MEMORY_LIMIT",
            "当前会话记忆已达 50 条上限，请先删除部分条目",
            false,
            false,
        ));
    }
    let entry_id = gen_entry_id();
    conn.execute(
        "INSERT INTO session_memory_entries \
         (entry_id, workspace_id, session_id, memory_kind, content, origin_turn, source_tier, status, enabled, created_at, revoked_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', 1, ?8, NULL)",
        (
            &entry_id,
            workspace_id,
            session_id,
            kind,
            content,
            origin,
            tier,
            now_millis(),
        ),
    )
    .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("会话记忆落库失败: {e}"), true, false))?;
    Ok(crate::ast::MemoryWriteOutcome {
        entry_id,
        deduped: false,
        source_tier: tier.to_string(),
        suppressed: false,
    })
}

/**
 * @GOV
 * codes:    BR-AST-STATE-001-EFFECT-AST-AST-MEMORY-962, BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-962
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-001, BR-AST-DATA-005
 * term_ref: TERM-AST-004
 * boundary: in=workspaceIdSessionIdEntryId | out=revokedSessionEntry(irreversible,scoped)
 */
/// 撤销会话级条目（BR-AST-DATA-005）：仅当前 workspace+session 的 active 条目；终态不可复活。
pub fn revoke_memory(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    entry_id: &str,
) -> rusqlite::Result<bool> {
    let n = conn.execute(
        "UPDATE session_memory_entries SET status='revoked', revoked_at=?4 \
         WHERE entry_id=?1 AND workspace_id=?2 AND session_id=?3 AND status='active'",
        (entry_id, workspace_id, session_id, now_millis()),
    )?;
    Ok(n == 1)
}

/**
 * @GOV
 * codes:    BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-963
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-005
 * term_ref: TERM-AST-004
 * boundary: in=workspaceIdSourceSessionTargetSession | out=clonedActiveEntries(newIds,originPreserved,scoped)
 */
/// Fork 继承（BR-AST-DATA-005）：把父会话 active+enabled 条目复制到目标会话，生成新 `smem_` ID，
/// 保留 `origin_turn` 与 `source_tier`；目标会话已有同 kind+指纹时跳过；受目标 50 上限约束。
pub fn clone_active_for_fork(
    conn: &Connection,
    workspace_id: &str,
    source_session_id: &str,
    target_session_id: &str,
) -> rusqlite::Result<usize> {
    if workspace_id.trim().is_empty()
        || source_session_id.trim().is_empty()
        || target_session_id.trim().is_empty()
        || source_session_id == target_session_id
    {
        return Ok(0);
    }
    let mut target_active: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT memory_kind, content FROM session_memory_entries \
             WHERE workspace_id=?1 AND session_id=?2 AND status='active'",
        )?;
        let rows = stmt.query_map((workspace_id, target_session_id), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            target_active.push(row?);
        }
    }
    let target_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM session_memory_entries \
         WHERE workspace_id=?1 AND session_id=?2 AND status='active'",
        (workspace_id, target_session_id),
        |r| r.get(0),
    )?;
    let mut remaining = MAX_SESSION_ACTIVE_MEMORIES.saturating_sub(target_count).max(0) as usize;
    if remaining == 0 {
        return Ok(0);
    }
    let mut source_rows: Vec<(String, String, String, String)> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT memory_kind, content, origin_turn, source_tier FROM session_memory_entries \
             WHERE workspace_id=?1 AND session_id=?2 AND status='active' AND enabled=1 \
             ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map((workspace_id, source_session_id), |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        for row in rows {
            source_rows.push(row?);
        }
    }
    let mut inserted = 0usize;
    for (kind, content, origin, tier) in source_rows {
        if remaining == 0 {
            break;
        }
        let fp = crate::ast::normalize_memory_fingerprint(&content);
        if target_active.iter().any(|(target_kind, target_content)| {
            target_kind == &kind
                && crate::ast::normalize_memory_fingerprint(target_content) == fp
        }) {
            continue;
        }
        conn.execute(
            "INSERT INTO session_memory_entries \
             (entry_id, workspace_id, session_id, memory_kind, content, origin_turn, source_tier, status, enabled, created_at, revoked_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', 1, ?8, NULL)",
            (
                gen_entry_id(),
                workspace_id,
                target_session_id,
                &kind,
                &content,
                &origin,
                &tier,
                now_millis(),
            ),
        )?;
        target_active.push((kind, content));
        inserted += 1;
        remaining -= 1;
    }
    Ok(inserted)
}

/**
 * @GOV
 * codes:    BR-AST-DATA-005-EFFECT-AST-AST-MEMORY-964
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-005
 * term_ref: TERM-AST-004
 * boundary: in=workspaceIdSessionId | out=purgedSessionRows(count,scoped)
 */
/// 删除会话时级联清理（BR-AST-DATA-005）：删除当前 workspace+session 的全部 session 记忆
/// （active + revoked），返回删除行数。
pub fn purge_session(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM session_memory_entries WHERE workspace_id=?1 AND session_id=?2",
        (workspace_id, session_id),
    )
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

    // covers: BR-AST-DATA-005
    #[test]
    fn writes_lists_and_isolates_by_workspace_and_session() {
        let conn = fresh();
        let out = capture_session_memory(
            &conn, "ws1", "s1", "fact", "本次测试临时约定", "t1", "explicit",
        )
        .unwrap();
        assert!(!out.deduped);
        assert!(out.entry_id.starts_with("smem_"));
        assert_eq!(list_active(&conn, "ws1", "s1").unwrap().len(), 1);
        assert!(list_active(&conn, "ws1", "s2").unwrap().is_empty());
        assert!(list_active(&conn, "ws2", "s1").unwrap().is_empty());
        assert_eq!(list_active(&conn, "ws1", "s1").unwrap()[0].scope, "session");
    }

    // covers: BR-AST-DATA-005
    #[test]
    fn fork_clones_active_entries_with_new_ids_and_keeps_origin() {
        let conn = fresh();
        let a = capture_session_memory(
            &conn, "ws1", "parent", "preference", "父会话偏好", "t1", "explicit",
        )
        .unwrap();
        let b = capture_session_memory(
            &conn, "ws1", "parent", "fact", "父会话事实", "t2", "confirmed",
        )
        .unwrap();
        let inserted = clone_active_for_fork(&conn, "ws1", "parent", "child").unwrap();
        assert_eq!(inserted, 2);
        let child = list_active(&conn, "ws1", "child").unwrap();
        assert_eq!(child.len(), 2);
        assert!(!child.iter().any(|e| e.entry_id == a.entry_id || e.entry_id == b.entry_id));
        assert!(child.iter().any(|e| e.origin_turn == "t1"));
        assert_eq!(list_active(&conn, "ws1", "parent").unwrap().len(), 2);
    }

    // covers: BR-AST-DATA-005
    #[test]
    fn purge_removes_active_and_revoked_rows_for_session_only() {
        let conn = fresh();
        let id = capture_session_memory(&conn, "ws1", "s1", "fact", "待删除", "t1", "explicit")
            .unwrap()
            .entry_id;
        assert!(revoke_memory(&conn, "ws1", "s1", &id).unwrap());
        capture_session_memory(&conn, "ws1", "s2", "fact", "保留", "t2", "explicit").unwrap();
        let purged = purge_session(&conn, "ws1", "s1").unwrap();
        assert_eq!(purged, 1);
        assert!(list_active(&conn, "ws1", "s1").unwrap().is_empty());
        assert_eq!(list_active(&conn, "ws1", "s2").unwrap().len(), 1);
    }

    // covers: BR-AST-DATA-005
    // covers: BR-AST-DATA-004
    #[test]
    fn revoked_auto_fingerprint_is_suppressed_but_explicit_can_rewrite() {
        let conn = fresh();
        let id = capture_session_memory(&conn, "ws1", "s1", "fact", "临时约定", "t1", "explicit")
            .unwrap()
            .entry_id;
        assert!(revoke_memory(&conn, "ws1", "s1", &id).unwrap());
        let auto = capture_session_memory(&conn, "ws1", "s1", "fact", "临时约定", "auto-action:t2", "auto")
            .unwrap();
        assert!(auto.suppressed);
        assert!(list_active(&conn, "ws1", "s1").unwrap().is_empty());
        let again = capture_session_memory(&conn, "ws1", "s1", "fact", "临时约定", "t3", "explicit")
            .unwrap();
        assert!(!again.suppressed);
        assert_eq!(list_active(&conn, "ws1", "s1").unwrap().len(), 1);
    }
}
