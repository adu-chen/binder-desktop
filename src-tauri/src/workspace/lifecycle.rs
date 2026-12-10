//! PI-WS-05 · workspace 注册与生命周期持久化 · DATA-MIGRATE / BR-WS-PERSIST-002
//!
//! 承接 A-WS-M-T-01 §7：workspace 控制态持久化于 workspace.db（承 BR-SYS-PERSIST-001 迁移）。
//! 不变量：同一时刻至多一个 is_active；应用重启后活动 workspace 可恢复（active_workspace）。
//! workspace 级隔离与多 workspace 缓存策略为实现期债务（WS-04）；ID 生成算法实现期选型（A 类）。

use crate::types::WorkspaceRef;
use rusqlite::{Connection, OptionalExtension};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 不透明 workspace ID：`ws_` + UUIDv4（G-4 定档，A-CORE-X-R-03 §7；全局唯一、跨进程无碰撞）。
fn gen_workspace_id() -> String {
    format!("ws_{}", uuid::Uuid::new_v4())
}

/// 置某 workspace 为唯一活动态（清除其余 is_active）——单活动不变量的执行点。
fn set_unique_active(tx: &rusqlite::Transaction, workspace_id: &str) -> rusqlite::Result<()> {
    tx.execute("UPDATE workspaces SET is_active = 0", [])?;
    tx.execute(
        "UPDATE workspaces SET is_active = 1, last_active_at = ?2 WHERE workspace_id = ?1",
        (workspace_id, now_millis()),
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-001
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=rootPath | out=activeWorkspaceRef(persistedSingleActive)
 */
/// 打开 workspace（注册或复用 root_path 已有项）并置为唯一活动态（BR-WS-PERSIST-002）。
pub fn open_workspace(conn: &mut Connection, root_path: &str) -> rusqlite::Result<WorkspaceRef> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT workspace_id FROM workspaces WHERE root_path = ?1",
            [root_path],
            |r| r.get(0),
        )
        .optional()?;
    let id = existing.clone().unwrap_or_else(gen_workspace_id);

    let tx = conn.transaction()?;
    if existing.is_none() {
        tx.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) \
             VALUES (?1, ?2, 0, ?3)",
            (&id, root_path, now_millis()),
        )?;
    } else {
        // 曾被「从最近列表移除」的工作区再次打开时回到列表，复用原 workspace_id 与历史。
        tx.execute(
            "UPDATE workspaces SET removed_from_recent = 0 WHERE workspace_id = ?1",
            [&id],
        )?;
    }
    set_unique_active(&tx, &id)?;
    tx.commit()?;

    Ok(WorkspaceRef {
        workspace_id: id,
        root_path: root_path.to_string(),
        is_active: true,
    })
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-002
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceId | out=activeWorkspaceRef(enforcerSingleActive)
 */
/// 切换活动 workspace（BR-WS-PERSIST-002：维持单活动不变量）。
pub fn switch_workspace(
    conn: &mut Connection,
    workspace_id: &str,
) -> rusqlite::Result<WorkspaceRef> {
    let root: String = conn.query_row(
        "SELECT root_path FROM workspaces WHERE workspace_id = ?1",
        [workspace_id],
        |r| r.get(0),
    )?;
    let tx = conn.transaction()?;
    set_unique_active(&tx, workspace_id)?;
    tx.commit()?;
    Ok(WorkspaceRef {
        workspace_id: workspace_id.to_string(),
        root_path: root,
        is_active: true,
    })
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-003
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceId | out=deactivated(controlStateRetained)
 */
/// 关闭活动 workspace：解除活动态但保留控制态（BR-WS-PERSIST-002：关闭不丢控制态）。
pub fn close_workspace(conn: &Connection, workspace_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE workspaces SET is_active = 0 WHERE workspace_id = ?1",
        [workspace_id],
    )?;
    Ok(())
}

/** SQL 标识符引用（表名来自 sqlite_master，仍做最小转义防注入）。 */
fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-007
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceId | out=removedWorkspaceRootOrNone(recentHidden,historyRetained) | effect=db_write | does_not=delete_user_documents_or_workspace_history
 */
/// 从最近列表软移除：置 removed_from_recent=1 并退出活动态；保留 .binder、时间轴与全部历史。
pub fn remove_from_recent(
    conn: &Connection,
    workspace_id: &str,
) -> rusqlite::Result<Option<String>> {
    let root: Option<String> = conn
        .query_row(
            "SELECT root_path FROM workspaces WHERE workspace_id = ?1",
            [workspace_id],
            |r| r.get(0),
        )
        .optional()?;
    if root.is_some() {
        conn.execute(
            "UPDATE workspaces SET removed_from_recent = 1, is_active = 0 WHERE workspace_id = ?1",
            [workspace_id],
        )?;
    }
    Ok(root)
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-008
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceId | out=purgedWorkspaceScopedRowsAndRootPath | effect=db_write | does_not=delete_user_documents
 */
/// 物理删除 workspace 注册行及其全部 workspace_id 维度数据，返回 root_path 供调用方清理 .binder。
pub fn purge_workspace(conn: &mut Connection, workspace_id: &str) -> rusqlite::Result<String> {
    let root: String = conn.query_row(
        "SELECT root_path FROM workspaces WHERE workspace_id = ?1",
        [workspace_id],
        |r| r.get(0),
    )?;
    let tx = conn.transaction()?;
    let tables: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for table in tables {
        if table == "workspaces" {
            continue; // 父表最后删除，避免 FK 约束失败
        }
        let has_workspace_id = {
            let mut stmt = tx.prepare(&format!("PRAGMA table_info({})", quote_ident(&table)))?;
            let columns = stmt.query_map([], |r| r.get::<_, String>(1))?;
            let mut found = false;
            for column in columns {
                if column? == "workspace_id" {
                    found = true;
                    break;
                }
            }
            found
        };
        if has_workspace_id {
            tx.execute(
                &format!("DELETE FROM {} WHERE workspace_id = ?1", quote_ident(&table)),
                [workspace_id],
            )?;
        }
    }
    // 时间轴快照是跨 workspace 的内容寻址表：仅回收删除后不再被任何时间轴节点引用的快照。
    tx.execute(
        "DELETE FROM timeline_snapshots \
         WHERE snapshot_ref NOT IN (SELECT snapshot_ref FROM timeline)",
        [],
    )?;
    tx.execute("DELETE FROM workspaces WHERE workspace_id = ?1", [workspace_id])?;
    tx.commit()?;
    Ok(root)
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-009
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceRootPath | out=binderMetadataRemovedOrAbsent | effect=file_delete | does_not=delete_user_documents
 */
/// 删除 `<root>/.binder` 元数据目录（不跟随符号链接；目录不存在视为已清理）。
pub(crate) fn purge_binder_metadata(root_path: &str) -> std::io::Result<bool> {
    let binder = std::path::Path::new(root_path).join(".binder");
    match std::fs::symlink_metadata(&binder) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || meta.is_file() {
                std::fs::remove_file(&binder)?;
            } else {
                std::fs::remove_dir_all(&binder)?;
            }
            Ok(true)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}


/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-QUERY-WS-DATA-MIGRATE-001
 * type:     QUERY
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceDb | out=activeWorkspaceRef(restartRecovery)
 */
/// 重启恢复入口：读取持久化的活动 workspace（BR-WS-PERSIST-002：重启可恢复）。
pub fn active_workspace(conn: &Connection) -> rusqlite::Result<Option<WorkspaceRef>> {
    conn.query_row(
        "SELECT workspace_id, root_path FROM workspaces WHERE is_active = 1 LIMIT 1",
        [],
        |r| {
            Ok(WorkspaceRef {
                workspace_id: r.get(0)?,
                root_path: r.get(1)?,
                is_active: true,
            })
        },
    )
    .optional()
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-QUERY-WS-DATA-MIGRATE-002
 * type:     QUERY
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=workspaceDb | out=workspaceRefList(registry)
 */
/// 列出已注册 workspace（BR-WS-PERSIST-002：控制态可见可恢复）。
pub fn list_workspaces(conn: &Connection) -> rusqlite::Result<Vec<WorkspaceRef>> {
    let mut stmt = conn.prepare(
        "SELECT workspace_id, root_path, is_active FROM workspaces \
         WHERE removed_from_recent = 0 ORDER BY opened_at",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(WorkspaceRef {
            workspace_id: r.get(0)?,
            root_path: r.get(1)?,
            is_active: r.get::<_, i64>(2)? != 0,
        })
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn fresh_db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    // covers: BR-WS-PERSIST-002
    // 打开多个 workspace 维持单活动不变量；切换/关闭后活动态正确。
    #[test]
    fn single_active_invariant() {
        let mut conn = fresh_db();
        let a = open_workspace(&mut conn, "/ws/a").unwrap();
        assert!(a.is_active);
        let b = open_workspace(&mut conn, "/ws/b").unwrap();
        // 打开 B 后仅 B 活动
        let active = active_workspace(&conn).unwrap().unwrap();
        assert_eq!(active.workspace_id, b.workspace_id);
        let actives: usize = list_workspaces(&conn)
            .unwrap()
            .iter()
            .filter(|w| w.is_active)
            .count();
        assert_eq!(actives, 1);

        // 切回 A
        switch_workspace(&mut conn, &a.workspace_id).unwrap();
        assert_eq!(
            active_workspace(&conn).unwrap().unwrap().workspace_id,
            a.workspace_id
        );

        // 关闭活动 → 无活动，但两个 workspace 仍在册（控制态保留）
        close_workspace(&conn, &a.workspace_id).unwrap();
        assert!(active_workspace(&conn).unwrap().is_none());
        assert_eq!(list_workspaces(&conn).unwrap().len(), 2);
    }

    // covers: BR-WS-PERSIST-002
    // 重启可恢复：打开 workspace → 关闭连接 → 重开 db → 活动 workspace 完整恢复。
    #[test]
    fn active_workspace_survives_restart() {
        let mut path = std::env::temp_dir();
        path.push(format!("binder_ws_lifecycle_{}.db", now_millis()));

        let opened_id;
        {
            let mut conn = db::open_and_migrate(&path).unwrap();
            let w = open_workspace(&mut conn, "/ws/main").unwrap();
            opened_id = w.workspace_id;
        } // 关闭（模拟退出）

        let conn = db::open_and_migrate(&path).unwrap();
        let recovered = active_workspace(&conn).unwrap().unwrap();
        assert_eq!(recovered.workspace_id, opened_id);
        assert_eq!(recovered.root_path, "/ws/main");

        drop(conn);
        let _ = std::fs::remove_file(&path);
    }

    // covers: BR-WS-PERSIST-002
    #[test]
    fn remove_from_recent_hides_list_but_keeps_history_and_reopen_restores() {
        let mut conn = fresh_db();
        let a = open_workspace(&mut conn, "/ws/clean-a").unwrap();
        conn.execute(
            "INSERT INTO pending_diffs \
             (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at) \
             VALUES ('d-a', ?1, 'a.md', 'AG', 'pending', 'p-a', 1)",
            [&a.workspace_id],
        )
        .unwrap();

        let root = remove_from_recent(&conn, &a.workspace_id).unwrap();
        assert_eq!(root.as_deref(), Some("/ws/clean-a"));
        assert!(list_workspaces(&conn).unwrap().is_empty());
        assert!(active_workspace(&conn).unwrap().is_none());
        // 软移除保留历史行与 .binder 关联数据（workspace_id 不变）
        let diffs: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pending_diffs WHERE workspace_id = ?1",
                [&a.workspace_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(diffs, 1);
        assert_eq!(remove_from_recent(&conn, "ws_missing").unwrap(), None);

        // 再次打开同一 root 复用原 workspace_id，并重新出现在最近列表
        let reopened = open_workspace(&mut conn, "/ws/clean-a").unwrap();
        assert_eq!(reopened.workspace_id, a.workspace_id);
        let list = list_workspaces(&conn).unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].is_active);
    }

    // covers: BR-WS-PERSIST-002
    #[test]
    fn purge_workspace_deletes_target_scoped_rows_and_keeps_siblings() {
        let mut conn = fresh_db();
        let a = open_workspace(&mut conn, "/ws/clean-purge-a").unwrap();
        let b = open_workspace(&mut conn, "/ws/clean-purge-b").unwrap();
        for (workspace_id, diff, entry) in [
            (&a.workspace_id, "d-a", "tl-a"),
            (&b.workspace_id, "d-b", "tl-b"),
        ] {
            conn.execute(
                "INSERT INTO pending_diffs \
                 (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at) \
                 VALUES (?1, ?2, 'a.md', 'AG', 'pending', ?1, 1)",
                rusqlite::params![diff, workspace_id],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO timeline \
                 (entry_id, workspace_id, rel_path, version_seq, entry_kind, snapshot_ref, created_at) \
                 VALUES (?1, ?2, 'a.md', 1, 'save', ?1, 1)",
                rusqlite::params![entry, workspace_id],
            )
            .unwrap();
        }

        conn.execute(
            "INSERT INTO timeline_snapshots (snapshot_ref, content, created_at) \
             VALUES ('tl-a', X'61', 1), ('tl-b', X'62', 1), ('shared', X'63', 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO timeline \
             (entry_id, workspace_id, rel_path, version_seq, entry_kind, snapshot_ref, created_at) \
             VALUES ('tl-b2', ?1, 'a.md', 2, 'save', 'shared', 2)",
            [&b.workspace_id],
        )
        .unwrap();

        let root = purge_workspace(&mut conn, &a.workspace_id).unwrap();
        assert_eq!(root, "/ws/clean-purge-a");
        let remaining: Vec<String> = {
            let mut stmt = conn.prepare("SELECT workspace_id FROM workspaces").unwrap();
            let rows = stmt.query_map([], |r| r.get(0)).unwrap();
            rows.collect::<rusqlite::Result<Vec<_>>>().unwrap()
        };
        assert_eq!(remaining, vec![b.workspace_id.clone()]);
        for table in ["pending_diffs", "timeline"] {
            let target: i64 = conn
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE workspace_id = ?1"),
                    [&a.workspace_id],
                    |r| r.get(0),
                )
                .unwrap();
            let sibling: i64 = conn
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE workspace_id = ?1"),
                    [&b.workspace_id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(target, 0, "{table} target rows must be purged");
            assert_eq!(
                sibling,
                if table == "timeline" { 2 } else { 1 },
                "{table} sibling rows must be kept"
            );
        }
        // 仅回收不再被任何时间轴节点引用的内容寻址快照；兄弟 workspace 引用的快照保留。
        let snapshots: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT snapshot_ref FROM timeline_snapshots ORDER BY snapshot_ref")
                .unwrap();
            let rows = stmt.query_map([], |r| r.get(0)).unwrap();
            rows.collect::<rusqlite::Result<Vec<_>>>().unwrap()
        };
        assert_eq!(snapshots, vec!["shared", "tl-b"]);
    }

    // covers: BR-WS-PERSIST-002
    #[test]
    fn purge_binder_metadata_removes_only_binder_dir() {
        let root = std::env::temp_dir().join(format!("binder_ws_clean_{}", now_millis()));
        std::fs::create_dir_all(root.join(".binder")).unwrap();
        std::fs::write(root.join(".binder/book.json"), b"{}").unwrap();
        std::fs::write(root.join("doc.md"), b"keep").unwrap();

        assert!(purge_binder_metadata(root.to_str().unwrap()).unwrap());
        assert!(!root.join(".binder").exists());
        assert!(root.join("doc.md").exists());
        // 目录已不存在时视为已清理，不报错
        assert!(!purge_binder_metadata(root.to_str().unwrap()).unwrap());

        let _ = std::fs::remove_dir_all(&root);
    }
}
