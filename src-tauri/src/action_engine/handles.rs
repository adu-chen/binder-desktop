//! WP-AE-06 · Rust 编译期四级副作用能力句柄隔离（落实 X-FORBID-013）。
//!
//! 承接 A-SYS-I-P-01 §3.10（X-FORBID-013 Untrusted Metadata 原则）与
//! A-SYS-I-P-02 §5.3（BR-SYS-VERIFY-003）：
//! `AppActionSpec.effect_tier` 仅作发现与路由提示；真正阻止越权写盘的防线是 Rust 编译期类型系统——
//! `S0ReadHandle` 物理不包含写盘/DE/可变状态入口，`S1ReversibleHandle` 物理不允许覆写既有原件或删除资源，
//! `S2ProposalHandle` 仅允许产出 `PendingDiff`，`S3DecisionHandle` 仅允许编译前置裁决计划。

use crate::action_engine::spec::SideEffectTier;
use crate::ag::blocks::AgentReadContext;
use crate::ipc::IpcError;
use crate::workspace::resolve_in_workspace;
use rusqlite::Connection;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// `S0_PureRead` 编译期只读句柄：物理无写盘、`save_atomic`、`DE` 或可变会话写入口。
pub struct S0ReadHandle<'a> {
    read_ctx: &'a AgentReadContext,
    workspace_id: &'a str,
    ws_root: &'a Path,
    db: &'a Arc<Mutex<Connection>>,
    turn_id: &'a str,
    call_id: &'a str,
    cancelled: Option<&'a AtomicBool>,
}

impl<'a> S0ReadHandle<'a> {
    pub fn new(
        read_ctx: &'a AgentReadContext,
        workspace_id: &'a str,
        ws_root: &'a Path,
        db: &'a Arc<Mutex<Connection>>,
        turn_id: &'a str,
        call_id: &'a str,
        cancelled: Option<&'a AtomicBool>,
    ) -> Self {
        Self {
            read_ctx,
            workspace_id,
            ws_root,
            db,
            turn_id,
            call_id,
            cancelled,
        }
    }

    pub fn read_ctx(&self) -> &'a AgentReadContext {
        self.read_ctx
    }

    pub fn workspace_id(&self) -> &'a str {
        self.workspace_id
    }

    pub fn ws_root(&self) -> &'a Path {
        self.ws_root
    }

    pub fn turn_id(&self) -> &'a str {
        self.turn_id
    }

    pub fn call_id(&self) -> &'a str {
        self.call_id
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled
            .is_some_and(|flag| flag.load(Ordering::SeqCst))
    }

    /// 经 workspace 边界守卫解析只读文件路径（X-FORBID-004）。
    pub fn resolve_read_path(&self, rel_path: &str) -> Result<PathBuf, IpcError> {
        resolve_in_workspace(self.ws_root, rel_path)
    }

    /// 仅提供物理只读闭包查询 `workspace.db`（`PRAGMA query_only = ON` + RAII Drop 自动恢复），
    /// 不暴露 `AppState` 或写盘路由，从 SQLite 引擎层落实 `X-FORBID-013` 防止 `&Connection` 误写库。
    pub fn query_db<T, F>(&self, query: F) -> Result<T, IpcError>
    where
        F: FnOnce(&Connection) -> Result<T, IpcError>,
    {
        struct DbReadOnlyGuard<'c>(&'c Connection);
        impl Drop for DbReadOnlyGuard<'_> {
            fn drop(&mut self) {
                let _ = self.0.execute_batch("PRAGMA query_only = OFF;");
            }
        }

        let conn = self
            .db
            .lock()
            .map_err(|_| IpcError::new("WS_DB_LOCK", "数据库锁不可用", true, false))?;
        conn.execute_batch("PRAGMA query_only = ON;").map_err(|e| {
            IpcError::new(
                "WS_DB_READONLY_GUARD_FAILED",
                &format!("无法启用数据库只读保护: {e}"),
                true,
                false,
            )
        })?;
        let _guard = DbReadOnlyGuard(&conn);
        query(&conn)
    }
}

/// `S1_ReversibleLocal` 编译期可逆本地句柄：
/// 允许无损创建尚不存在的新派生文件（如草稿副本或导出到新路径），
/// 物理禁止覆写既有原件、禁止删除文件、禁止直接修改已有文档的 `LogicalState`。
pub struct S1ReversibleHandle<'a> {
    read: S0ReadHandle<'a>,
    overwrite_confirmed: bool,
}

impl<'a> S1ReversibleHandle<'a> {
    pub fn new(read: S0ReadHandle<'a>) -> Self {
        Self {
            read,
            overwrite_confirmed: false,
        }
    }

    /// 仅由动作路由器在 `ActionPolicyEngine` + 数据库裁决核验通过后构造，授权释放动态升格的 S1 覆写冲突。
    pub(crate) fn with_confirmed_overwrite(read: S0ReadHandle<'a>, confirmed: bool) -> Self {
        Self {
            read,
            overwrite_confirmed: confirmed,
        }
    }

    pub fn is_overwrite_confirmed(&self) -> bool {
        self.overwrite_confirmed
    }

    pub fn read(&self) -> &S0ReadHandle<'a> {
        &self.read
    }

    /// 校验工作区边界并原子检查目标路径是否已存在；若目标已存在则拒绝静默覆写，
    /// 由策略引擎升格为 `S3` 前置裁决（X-FORBID-013）。
    pub fn resolve_non_overwriting_target(
        &self,
        rel_path: &str,
    ) -> Result<(PathBuf, bool), IpcError> {
        let abs = resolve_in_workspace(self.read.ws_root(), rel_path)?;
        let already_exists = abs.exists();
        Ok((abs, already_exists))
    }

    /// 无损复制源文件到尚不存在的新目标路径（拒绝覆写既有文件）。
    pub fn copy_to_new_target(&self, src_rel: &str, dest_rel: &str) -> Result<PathBuf, IpcError> {
        let abs_src = resolve_in_workspace(self.read.ws_root(), src_rel)?;
        if !abs_src.exists() {
            return Err(IpcError::new("DOC_NOT_FOUND", "源文档不存在", false, false));
        }
        let (abs_dest, exists) = self.resolve_non_overwriting_target(dest_rel)?;
        if exists {
            return Err(IpcError::new(
                "ACTION_S1_OVERWRITE_FORBIDDEN",
                &format!("目标文件 {dest_rel} 已存在，S1 可逆句柄禁止静默覆写，须经 S3 前置裁决"),
                false,
                false,
            ));
        }
        if let Some(parent) = abs_dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                IpcError::new("WS_IO_FAILED", &format!("创建目标目录失败: {e}"), true, false)
            })?;
        }
        std::fs::copy(&abs_src, &abs_dest).map_err(|e| {
            IpcError::new("WS_IO_FAILED", &format!("复制新派生文件失败: {e}"), true, false)
        })?;
        Ok(abs_dest)
    }

    /// 将新创建的草稿标记为可编辑 BDocx（不改写原文件）。
    pub fn mark_new_bdocx_draft(&self, draft_rel: &str) -> Result<(), IpcError> {
        crate::workspace::listing::mark_bdocx(self.read.ws_root(), draft_rel)
    }

    /// 受控本地可逆资产写库入口（`S1_ReversibleLocal` 专用，承接 `X-FORBID-013`）：
    /// 允许写本地可逆资产表（`memory_entries` / `knowledge_entries` / `knowledge_entries_fts` / `templates` / `workflows`），
    /// 同时通过 SQLite `TEMP TRIGGER` + RAII Drop Guard 物理禁止修改核心控制态与裁决表
    /// （`workspaces` / `pending_diffs` / `diff_payloads` / `timeline` / `ed_session_snapshots` / `workspace_operation_plans` / `agent_turn_events`）。
    /// `S0ReadHandle::query_db` 仍保持 `PRAGMA query_only = ON` 不放松。
    pub fn mutate_local_assets_db<T, F>(&self, op: F) -> Result<T, IpcError>
    where
        F: FnOnce(&Connection) -> Result<T, IpcError>,
    {
        const PROTECTED_CONTROL_TABLES: [&str; 7] = [
            "workspaces",
            "pending_diffs",
            "diff_payloads",
            "timeline",
            "ed_session_snapshots",
            "workspace_operation_plans",
            "agent_turn_events",
        ];

        struct S1ControlTableGuard<'c> {
            conn: &'c Connection,
            trigger_names: Vec<String>,
        }
        impl Drop for S1ControlTableGuard<'_> {
            fn drop(&mut self) {
                for name in &self.trigger_names {
                    let _ = self
                        .conn
                        .execute_batch(&format!("DROP TRIGGER IF EXISTS temp.\"{name}\";"));
                }
            }
        }

        let conn = self
            .read
            .db
            .lock()
            .map_err(|_| IpcError::new("WS_DB_LOCK", "数据库锁不可用", true, false))?;

        let mut trigger_names = Vec::new();
        for table in PROTECTED_CONTROL_TABLES {
            let exists: bool = conn
                .query_row(
                    "SELECT COUNT(*) > 0 FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    [table],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            if !exists {
                continue;
            }
            for event in ["INSERT", "UPDATE", "DELETE"] {
                let trg_name = format!("__s1_forbid_{}_{}", table, event.to_lowercase());
                let ddl = format!(
                    "CREATE TEMP TRIGGER \"{trg_name}\" BEFORE {event} ON main.\"{table}\" \
                     BEGIN SELECT RAISE(ABORT, 'S1_FORBIDDEN_TABLE_WRITE: {table}'); END;"
                );
                conn.execute_batch(&ddl).map_err(|e| {
                    for prev in &trigger_names {
                        let _ = conn.execute_batch(&format!("DROP TRIGGER IF EXISTS temp.\"{prev}\";"));
                    }
                    IpcError::new(
                        "WS_DB_S1_GUARD_FAILED",
                        &format!("无法安装 S1 控制表写保护: {e}"),
                        true,
                        false,
                    )
                })?;
                trigger_names.push(trg_name);
            }
        }

        let _guard = S1ControlTableGuard {
            conn: &conn,
            trigger_names,
        };
        op(&conn)
    }
}

/// `S2_ContentProposal` 提案句柄：仅用于产出 `Diff Edit` 路由指令，无直接 `save_atomic` 入口。
pub struct S2ProposalHandle<'a> {
    pub read: S0ReadHandle<'a>,
}

/// `S3_DestructiveOrExternal` 前置裁决句柄：仅用于编译不可变 `DecisionRequest` 计划，确认前零写盘。
pub struct S3DecisionHandle<'a> {
    pub read: S0ReadHandle<'a>,
}

pub type S0ReadFn = Arc<dyn Fn(&S0ReadHandle<'_>, &Value) -> Result<Value, IpcError> + Send + Sync>;
pub type S1ReversibleFn =
    Arc<dyn Fn(&S1ReversibleHandle<'_>, &Value) -> Result<Value, IpcError> + Send + Sync>;
pub type S2ProposalFn =
    Arc<dyn Fn(&S2ProposalHandle<'_>, &Value) -> Result<Value, IpcError> + Send + Sync>;
pub type S3DecisionFn =
    Arc<dyn Fn(&S3DecisionHandle<'_>, &Value) -> Result<Value, IpcError> + Send + Sync>;

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-GUARD-SYS-SYS-ACTION-BUS-003
 * type:     GUARD
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-VERIFY-003
 * term_ref: TERM-SYS-005
 * boundary: in=TypedActionHandlerAndDeclaredSideEffectTier | out=CompileTimeBoundActionHandlerVariant | does_not=grant_disk_write_handle_to_s0_or_s1_action
 */
/// 强类型动作处理器枚举：每个变体仅接受对应副作用等级的编译期句柄，物理落实 `X-FORBID-013`。
#[derive(Clone)]
pub enum ActionHandler {
    S0Read(S0ReadFn),
    S1Reversible(S1ReversibleFn),
    S2Proposal(S2ProposalFn),
    S3Decision(S3DecisionFn),
    FrontendUi { ui_command_id: String },
    GuideOnly,
}

impl ActionHandler {
    pub fn matches_tier(&self, tier: SideEffectTier) -> bool {
        match self {
            Self::S0Read(_) => tier == SideEffectTier::S0PureRead,
            Self::S1Reversible(_) => tier == SideEffectTier::S1ReversibleLocal,
            Self::S2Proposal(_) => tier == SideEffectTier::S2ContentProposal,
            Self::S3Decision(_) => tier == SideEffectTier::S3DestructiveOrExternal,
            Self::FrontendUi { .. } => {
                matches!(
                    tier,
                    SideEffectTier::S0PureRead | SideEffectTier::S1ReversibleLocal
                )
            }
            Self::GuideOnly => tier == SideEffectTier::S0PureRead,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-SYS-VERIFY-003
    #[test]
    fn s1_reversible_handle_forbids_overwriting_existing_files_and_escapes() {
        let dir = std::env::temp_dir().join(format!("binder-s1-handle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("src.md"), "hello").unwrap();
        std::fs::write(dir.join("existing.md"), "do not clobber").unwrap();

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        let db = Arc::new(Mutex::new(conn));
        let read_ctx = AgentReadContext::new(&dir, vec![]).unwrap();
        let s0 = S0ReadHandle::new(&read_ctx, "ws-1", &dir, &db, "t-1", "c-1", None);
        let s1 = S1ReversibleHandle::new(s0);

        let escape_err = s1
            .resolve_non_overwriting_target("../outside.md")
            .expect_err("越界路径必须拒绝");
        assert_eq!(escape_err.code, "WS_PATH_ESCAPE");

        let overwrite_err = s1
            .copy_to_new_target("src.md", "existing.md")
            .expect_err("S1 句柄禁止覆写已存在文件");
        assert_eq!(overwrite_err.code, "ACTION_S1_OVERWRITE_FORBIDDEN");
        assert_eq!(
            std::fs::read_to_string(dir.join("existing.md")).unwrap(),
            "do not clobber"
        );

        let created = s1
            .copy_to_new_target("src.md", "derived.md")
            .expect("S1 句柄允许无损创建尚不存在的新目标");
        assert_eq!(std::fs::read_to_string(created).unwrap(), "hello");

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-SYS-VERIFY-003
    // SYS-UPG-02 红队单测：S0ReadHandle::query_db 经 SQLite PRAGMA query_only=ON 物理拦截一切写库并在退出/panic 后还原。
    #[test]
    fn s0_read_handle_query_db_physically_blocks_writes_and_restores_writable_state() {
        let dir = std::env::temp_dir().join(format!("binder-s0-ro-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-1', '/tmp/ws', 1, 1)",
            [],
        )
        .unwrap();
        let db = Arc::new(Mutex::new(conn));
        let read_ctx = AgentReadContext::new(&dir, vec![]).unwrap();
        let s0 = S0ReadHandle::new(&read_ctx, "ws-1", &dir, &db, "t-1", "c-1", None);

        // 1. 合法只读查询成功
        let ws_count: i64 = s0
            .query_db(|c| {
                c.query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0))
                    .map_err(|e| IpcError::new("DB_ERR", &e.to_string(), false, false))
            })
            .expect("只读 SELECT 应放行");
        assert_eq!(ws_count, 1);

        // 2. 尝试在 S0ReadHandle::query_db 中 DELETE/INSERT/DDL 全部物理失败且零副作用
        let delete_err = s0
            .query_db(|c| {
                c.execute("DELETE FROM workspaces", [])
                    .map_err(|e| IpcError::new("DB_WRITE_BLOCKED", &e.to_string(), false, false))
            })
            .expect_err("S0 句柄内 DELETE 必须被 SQLite query_only 物理拦截");
        assert!(
            delete_err.message.to_lowercase().contains("readonly"),
            "错误信息应来自 SQLite readonly 拦截: {}",
            delete_err.message
        );

        let ddl_err = s0
            .query_db(|c| {
                c.execute_batch("CREATE TABLE sneaky (id INTEGER);")
                    .map_err(|e| IpcError::new("DB_DDL_BLOCKED", &e.to_string(), false, false))
            })
            .expect_err("S0 句柄内 DDL 必须被 SQLite query_only 物理拦截");
        assert!(ddl_err.message.to_lowercase().contains("readonly"));

        // 3. 错误返回后主连接立即可写（未毒化且 query_only 已还原为 OFF）
        {
            let conn = db.lock().unwrap();
            let remaining: i64 = conn
                .query_row("SELECT COUNT(*) FROM workspaces", [], |r| r.get(0))
                .unwrap();
            assert_eq!(remaining, 1, "只读拦截后原记录必须完好");
            conn.execute(
                "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-2', '/tmp/ws2', 0, 2)",
                [],
            )
            .expect("退出 S0ReadHandle::query_db 后主连接必须恢复可写");
        }

        // 4. 闭包即使 panic，RAII Drop Guard 也在展开时还原 PRAGMA query_only=OFF（不残留只读态）
        let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _ = s0.query_db::<(), _>(|_| panic!("simulated panic in S0 query"));
        }));
        assert!(panicked.is_err());
        {
            let conn = db.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let query_only: i64 = conn
                .query_row("PRAGMA query_only;", [], |r| r.get(0))
                .unwrap();
            assert_eq!(query_only, 0, "panic 展开时 Drop Guard 必须恢复 PRAGMA query_only=OFF");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-SYS-VERIFY-003
    // SYS-UPG-02 补充红队单测：S1ReversibleHandle::mutate_local_assets_db 允许写本地可逆资产表，
    // 但物理拦截对 pending_diffs / workspaces / timeline 等核心控制态表的写操作，退出后自动撤销临时触发器。
    #[test]
    fn s1_mutate_local_assets_db_allows_assets_and_physically_blocks_control_tables() {
        let dir = std::env::temp_dir().join(format!("binder-s1-db-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-1', '/tmp/ws', 1, 1)",
            [],
        )
        .unwrap();
        let db = Arc::new(Mutex::new(conn));
        let read_ctx = AgentReadContext::new(&dir, vec![]).unwrap();
        let s0 = S0ReadHandle::new(&read_ctx, "ws-1", &dir, &db, "t-1", "c-1", None);
        let s1 = S1ReversibleHandle::new(s0);

        // 1. 允许写本地可逆资产表（memory_entries / knowledge_entries / templates）
        s1.mutate_local_assets_db(|c| {
            c.execute(
                "INSERT INTO memory_entries (entry_id, workspace_id, memory_kind, content, origin_turn, status, created_at) \
                 VALUES ('mem-1', 'ws-1', 'style', 'prefer concise headings', 't-1', 'active', 1)",
                [],
            )
            .map_err(|e| IpcError::new("DB_ERR", &e.to_string(), false, false))?;
            c.execute(
                "INSERT INTO knowledge_entries (entry_id, workspace_id, content, organization, source_ref, created_at, updated_at) \
                 VALUES ('kb-1', 'ws-1', 'summary', 'notes', 'a.md', 1, 1)",
                [],
            )
            .map_err(|e| IpcError::new("DB_ERR", &e.to_string(), false, false))?;
            c.execute(
                "INSERT INTO templates (template_id, workspace_id, template_kind, body, organization, created_at, updated_at) \
                 VALUES ('tpl-1', 'ws-1', 'report', '# Title', NULL, 1, 1)",
                [],
            )
            .map_err(|e| IpcError::new("DB_ERR", &e.to_string(), false, false))?;
            Ok(())
        })
        .expect("S1 本地可逆资产表写入应放行");

        // 2. 物理拦截对核心控制表（workspaces / pending_diffs）的写操作
        let ws_err = s1
            .mutate_local_assets_db(|c| {
                c.execute("DELETE FROM workspaces", [])
                    .map_err(|e| IpcError::new("S1_BLOCKED", &e.to_string(), false, false))
            })
            .expect_err("S1 严禁删除 workspaces 控制表");
        assert!(ws_err.message.contains("S1_FORBIDDEN_TABLE_WRITE"));

        let diff_err = s1
            .mutate_local_assets_db(|c| {
                c.execute(
                    "INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at) \
                     VALUES ('d-illegal', 'ws-1', 'a.md', 'AG', 'pending', 'p1', 1)",
                    [],
                )
                .map_err(|e| IpcError::new("S1_BLOCKED", &e.to_string(), false, false))
            })
            .expect_err("S1 严禁直接写 pending_diffs 表");
        assert!(diff_err.message.contains("S1_FORBIDDEN_TABLE_WRITE"));

        // 3. 退出后临时触发器已清理，正常业务路由可正常写 workspaces
        {
            let conn = db.lock().unwrap();
            conn.execute(
                "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-2', '/tmp/ws2', 0, 2)",
                [],
            )
            .expect("退出 S1 守卫后正常写控制表不受影响");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
