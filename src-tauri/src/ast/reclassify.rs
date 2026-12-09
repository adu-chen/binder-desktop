//! AST-AG-MEM-TIER3-01 2A · 跨层迁移事务（BR-AST-STATE-002）
//!
//! 按 `entry_id` 前缀定位 session / workspace / user 条目，在**单事务**内：
//! 1) 旧条目置 revoked（终态；workspace→session 降级时该 revoked 记录成为 auto 防诈尸屏障）；
//! 2) 目标层写入新条目（保留 origin_turn；目标 session 用 explicit，升格/横迁用 confirmed）。
//! 任一步失败整体回滚，不产生半写。

use crate::ast::{capture, session, user};
use crate::ipc::IpcError;
use rusqlite::{Connection, OptionalExtension};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReclassifyOutcome {
    pub old_entry_id: String,
    pub new_entry_id: String,
    pub from_scope: String,
    pub to_scope: String,
}

struct SourceEntry {
    memory_kind: String,
    content: String,
    origin_turn: String,
    status: String,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

static SEQ: AtomicU64 = AtomicU64::new(0);

fn gen_entry_id(prefix: &str) -> String {
    format!(
        "{}_{}_{}",
        prefix,
        now_millis(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

fn source_scope(entry_id: &str) -> Option<&'static str> {
    if entry_id.starts_with("smem_") {
        Some("session")
    } else if entry_id.starts_with("mem_") {
        Some("workspace")
    } else if entry_id.starts_with("umem_") {
        Some("user")
    } else {
        None
    }
}

fn target_kind_allowed(target_scope: &str, kind: &str) -> bool {
    match target_scope {
        "session" => session::SESSION_MEMORY_KINDS.contains(&kind),
        "workspace" => capture::WORKSPACE_MEMORY_KINDS.contains(&kind),
        "user" => user::USER_MEMORY_KINDS.contains(&kind),
        _ => false,
    }
}

fn read_source(
    tx: &rusqlite::Transaction<'_>,
    from_scope: &str,
    workspace_id: &str,
    session_id: Option<&str>,
    entry_id: &str,
) -> Result<SourceEntry, IpcError> {
    let row = match from_scope {
        "session" => {
            let sid = session_id.ok_or_else(|| {
                IpcError::new("AST_SESSION_REQUIRED", "会话级条目迁移必须提供 session_id", false, false)
            })?;
            tx.query_row(
                "SELECT memory_kind, content, origin_turn, status \
                 FROM session_memory_entries WHERE entry_id=?1 AND workspace_id=?2 AND session_id=?3",
                (entry_id, workspace_id, sid),
                |r| {
                    Ok(SourceEntry {
                        memory_kind: r.get(0)?,
                        content: r.get(1)?,
                        origin_turn: r.get(2)?,
                        status: r.get(3)?,
                    })
                },
            )
            .optional()
        }
        "workspace" => tx
            .query_row(
                "SELECT memory_kind, content, origin_turn, status \
                 FROM memory_entries WHERE entry_id=?1 AND workspace_id=?2",
                (entry_id, workspace_id),
                |r| {
                    Ok(SourceEntry {
                        memory_kind: r.get(0)?,
                        content: r.get(1)?,
                        origin_turn: r.get(2)?,
                        status: r.get(3)?,
                    })
                },
            )
            .optional(),
        "user" => tx
            .query_row(
                "SELECT memory_kind, content, origin_turn, status \
                 FROM user_memory_entries WHERE entry_id=?1",
                [entry_id],
                |r| {
                    Ok(SourceEntry {
                        memory_kind: r.get(0)?,
                        content: r.get(1)?,
                        origin_turn: r.get(2)?,
                        status: r.get(3)?,
                    })
                },
            )
            .optional(),
        _ => Ok(None),
    }
    .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("跨层迁移查询失败: {e}"), true, false))?;
    row.ok_or_else(|| {
        IpcError::new(
            "AST_MEMORY_NOT_FOUND",
            "未找到待迁移的记忆条目（作用域或 workspace 不匹配）",
            false,
            false,
        )
    })
}

/**
 * @GOV
 * codes:    BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-966
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-002
 * term_ref: TERM-AST-004, TERM-AST-005
 * boundary: in=EntryIdTargetScope | out=ReclassifyOutcome(oldRevoked,newActive,originPreserved,atomic)
 */
/// 跨层迁移（BR-AST-STATE-002）：按 `smem_`/`mem_`/`umem_` 前缀定位原条目，拒绝 revoked；
/// 校验目标层 kind 白名单；单事务内 revoke 旧条目 + 在目标层写新条目（保留 origin_turn）。
/// 目标 session 用 `source_tier='explicit'`（降级保守），目标 workspace/user 用 `'confirmed'`。
pub fn reclassify_memory(
    conn: &mut Connection,
    workspace_id: &str,
    session_id: Option<&str>,
    entry_id: &str,
    target_scope: &str,
) -> Result<ReclassifyOutcome, IpcError> {
    let workspace_id = workspace_id.trim();
    let entry_id = entry_id.trim();
    let target_scope = target_scope.trim();
    let session_id = session_id.map(str::trim).filter(|s| !s.is_empty());
    if entry_id.is_empty() {
        return Err(IpcError::new(
            "AST_INVALID_ENTRY_ID",
            "缺少 entry_id",
            false,
            false,
        ));
    }
    let from_scope = source_scope(entry_id).ok_or_else(|| {
        IpcError::new(
            "AST_INVALID_ENTRY_ID",
            "entry_id 前缀无法识别（仅支持 smem_/mem_/umem_）",
            false,
            false,
        )
    })?;
    if !matches!(target_scope, "session" | "workspace" | "user") {
        return Err(IpcError::new(
            "AST_INVALID_SCOPE",
            "目标作用域非法：仅支持 session/workspace/user",
            false,
            false,
        ));
    }
    if from_scope == target_scope {
        return Err(IpcError::new(
            "AST_RECLASSIFY_SAME_SCOPE",
            "源作用域与目标作用域相同，无需迁移",
            false,
            false,
        ));
    }
    if (from_scope == "session" || target_scope == "session") && session_id.is_none() {
        return Err(IpcError::new(
            "AST_SESSION_REQUIRED",
            "会话级条目迁移必须提供 session_id",
            false,
            false,
        ));
    }

    let tx = conn
        .transaction()
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("迁移事务开启失败: {e}"), true, false))?;
    let src = read_source(&tx, from_scope, workspace_id, session_id, entry_id)?;
    if src.status != "active" {
        return Err(IpcError::new(
            "AST_MEMORY_IMMUTABLE",
            "已撤销的记忆不可再迁移或复活",
            false,
            false,
        ));
    }
    if !target_kind_allowed(target_scope, &src.memory_kind) {
        return Err(IpcError::new(
            "AST_INVALID_KIND",
            "目标作用域不允许该记忆类型",
            false,
            false,
        ));
    }

    let revoked = match from_scope {
        "session" => session::revoke_memory(
            &tx,
            workspace_id,
            session_id.unwrap_or_default(),
            entry_id,
        ),
        "workspace" => capture::revoke_memory_scoped(&tx, workspace_id, entry_id),
        "user" => user::revoke_memory(&tx, entry_id),
        _ => Ok(false),
    }
    .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("迁移撤销旧条目失败: {e}"), true, false))?;
    if !revoked {
        return Err(IpcError::new(
            "AST_MEMORY_NOT_FOUND",
            "旧条目未命中 active 状态，迁移中止",
            false,
            false,
        ));
    }

    let new_entry_id = match target_scope {
        "session" => gen_entry_id("smem"),
        "workspace" => gen_entry_id("mem"),
        _ => gen_entry_id("umem"),
    };
    let target_tier = if target_scope == "session" {
        "explicit"
    } else {
        "confirmed"
    };
    let created_at = now_millis();
    match target_scope {
        "session" => {
            tx.execute(
                "INSERT INTO session_memory_entries \
                 (entry_id, workspace_id, session_id, memory_kind, content, origin_turn, source_tier, status, enabled, created_at, revoked_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', 1, ?8, NULL)",
                (
                    &new_entry_id,
                    workspace_id,
                    session_id.unwrap_or_default(),
                    &src.memory_kind,
                    &src.content,
                    &src.origin_turn,
                    target_tier,
                    created_at,
                ),
            )
        }
        "workspace" => tx.execute(
            "INSERT INTO memory_entries \
             (entry_id, workspace_id, memory_kind, content, origin_turn, status, enabled, source_tier, created_at, revoked_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, 'active', 1, ?6, ?7, NULL)",
            (
                &new_entry_id,
                workspace_id,
                &src.memory_kind,
                &src.content,
                &src.origin_turn,
                target_tier,
                created_at,
            ),
        ),
        _ => tx.execute(
            "INSERT INTO user_memory_entries \
             (entry_id, memory_kind, content, origin_turn, status, enabled, source_tier, created_at, revoked_at) \
             VALUES (?1, ?2, ?3, ?4, 'active', 1, ?5, ?6, NULL)",
            (
                &new_entry_id,
                &src.memory_kind,
                &src.content,
                &src.origin_turn,
                target_tier,
                created_at,
            ),
        ),
    }
    .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("迁移写入目标层失败: {e}"), true, false))?;

    tx.commit()
        .map_err(|e| IpcError::new("AST_DB_ERROR", &format!("迁移事务提交失败: {e}"), true, false))?;
    Ok(ReclassifyOutcome {
        old_entry_id: entry_id.to_string(),
        new_entry_id,
        from_scope: from_scope.to_string(),
        to_scope: target_scope.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ast::store;
    use crate::db;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    // covers: BR-AST-STATE-002
    // covers: BR-AST-DATA-005
    #[test]
    fn session_to_workspace_upgrade_keeps_origin_and_marks_confirmed() {
        let mut conn = fresh();
        let old_id = session::capture_session_memory(
            &conn, "ws1", "s1", "fact", "会话事实", "t1", "explicit",
        )
        .unwrap()
        .entry_id;
        let out = reclassify_memory(&mut conn, "ws1", Some("s1"), &old_id, "workspace").unwrap();
        assert_eq!(out.from_scope, "session");
        assert_eq!(out.to_scope, "workspace");
        assert!(out.new_entry_id.starts_with("mem_"));
        let old_status: String = conn
            .query_row(
                "SELECT status FROM session_memory_entries WHERE entry_id=?1",
                [&old_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(old_status, "revoked");
        let workspace = store::list_manageable(&conn, "ws1").unwrap();
        let new_entry = workspace
            .iter()
            .find(|e| e.entry_id == out.new_entry_id)
            .expect("new workspace entry");
        assert_eq!(new_entry.content, "会话事实");
        assert_eq!(new_entry.origin_turn, "t1");
        assert_eq!(new_entry.source_tier, "confirmed");
        assert!(session::list_active(&conn, "ws1", "s1").unwrap().is_empty());
    }

    // covers: BR-AST-STATE-002
    // covers: BR-AST-DATA-006
    #[test]
    fn workspace_to_session_downgrade_leaves_revoked_fingerprint_barrier() {
        let mut conn = fresh();
        let old_id = capture::capture_memory_with_source(
            &conn, "ws1", "fact", "项目临时约定", "explicit-action:t1", "explicit",
        )
        .unwrap()
        .entry_id;
        let out = reclassify_memory(&mut conn, "ws1", Some("s1"), &old_id, "session").unwrap();
        assert_eq!(out.to_scope, "session");
        assert!(out.new_entry_id.starts_with("smem_"));
        let old_status: String = conn
            .query_row(
                "SELECT status FROM memory_entries WHERE entry_id=?1",
                [&old_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(old_status, "revoked");
        let session_active = session::list_active(&conn, "ws1", "s1").unwrap();
        assert_eq!(session_active.len(), 1);
        assert_eq!(session_active[0].source_tier, "explicit");
        assert_eq!(session_active[0].origin_turn, "explicit-action:t1");

        // 原 workspace revoked 指纹阻断后续 auto 写回
        let auto = capture::capture_memory_with_source(
            &conn, "ws1", "fact", "项目临时约定", "auto-action:t2", "auto",
        )
        .unwrap();
        assert!(auto.suppressed);
        let explicit = capture::capture_memory_with_source(
            &conn, "ws1", "fact", "项目临时约定", "explicit-action:t3", "explicit",
        )
        .unwrap();
        assert!(!explicit.suppressed);
        assert!(explicit.entry_id.starts_with("mem_"));
    }

    // covers: BR-AST-STATE-002
    // covers: BR-AST-DATA-003
    #[test]
    fn reclassify_rejects_fact_to_user() {
        let mut conn = fresh();
        let id = session::capture_session_memory(
            &conn, "ws1", "s1", "fact", "项目事实", "t1", "explicit",
        )
        .unwrap()
        .entry_id;
        let err = reclassify_memory(&mut conn, "ws1", Some("s1"), &id, "user").unwrap_err();
        assert_eq!(err.code, "AST_INVALID_KIND");
        // 失败整体回滚：原条仍 active
        assert_eq!(session::list_active(&conn, "ws1", "s1").unwrap().len(), 1);
    }
}
