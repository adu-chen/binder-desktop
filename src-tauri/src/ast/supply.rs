//! PI-AST-03 · 记忆注入供给 · AST-MEMORY / BR-AST-DATA-002
//!
//! 承接 A-AST-M-T-01：记忆供给**仅当前 workspace 的 active 条目**（隔离 + revoked 不供给，复用 PI-AST-01
//! store::list_active）；按类型分级优先级筛选（preference/style 优先，session_context 最低）；载荷含
//! memory_kind + origin_turn（消费方可溯源）；**无相关记忆供给空集，不注入噪声**；载荷用 MemoryInjection
//! （不复用 RefInjection——其 target 语义不符）。相关性筛选机制延实现期（AST-04，A 类）；预算与裁剪归 AG
//! （BR-AG-DATA-001，AST 不裁剪）。

use crate::ast::{session, store, user};
use crate::types::MemoryInjection;
use rusqlite::Connection;

/// 权威层级优先级（数值越小越优先）：人类主导 L2（manual/explicit/confirmed）恒先于 Agent 自动记 L3（auto）。
fn authority_priority(source_tier: &str) -> u8 {
    if crate::ast::is_human_authored_tier(source_tier) {
        0
    } else {
        1
    }
}

/// 类型分级优先级（数值越小越优先）：preference/style 优先，session_context 最低。
fn kind_priority(kind: &str) -> u8 {
    match kind {
        "preference" | "style" => 0,
        "session_context" => 2,
        _ => 1,
    }
}

/// 记忆供给（BR-AST-DATA-002）：仅当前 workspace 的 active 条目（隔离、revoked 不供给）；按类型分级
/// 优先级稳定排序（preference/style > 其它 > session_context）；载荷含 memory_kind + origin_turn 可溯源；
/// **无记忆 → 空集**（不注入噪声）。不做预算裁剪（归 AG）。
/// 若在活跃 `dev_log::with_active_trace` 上下文内调用，埋点自动回填 `traceId` / `sessionId`；
/// 非异步或上下文外调用请使用 `supply_with_trace` 显式传入（情况二薄包装，由 `supply_with_trace` `@GOV` 覆盖）。
pub fn supply(conn: &Connection, workspace_id: &str) -> rusqlite::Result<Vec<MemoryInjection>> {
    supply_with_trace(conn, workspace_id, None, None)
}

/**
 * @GOV
 * codes:    BR-AST-DATA-002-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-003-QUERY-AST-AST-MEMORY-920, BR-AST-DATA-005-QUERY-AST-AST-MEMORY-920
 * type:     QUERY
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-002, BR-AST-DATA-003, BR-AST-DATA-005
 * boundary: in=WorkspaceIdAndOptionalTraceContext | out=MemoryInjections(userThenWorkspaceThenSessionActiveEnabledScopeTraceableEmptyWhenNone) | delegate=supply
 */
/// 带显式 Trace 上下文的记忆供给（BR-AST-DATA-002/003 / C5）：
/// 调用方（如 `turn_runtime` 装配记忆包阶段）可显式传入当前 `turn_id` / `session_id`，
/// 消除回合内 `memory.bundle_assembled` 的 `traceId: null`；传入 `None` 时自动回退到活跃 task-local Trace 上下文。
/// 顺序：用户级 → 项目级 → 会话级；各桶内部按 (authority_priority, kind_priority) 稳定排序；空集即不注入。
/// 仅当 `session_id` 为 Some 且非空时查询会话级；None 时行为与 2A 前一致。
pub fn supply_with_trace(
    conn: &Connection,
    workspace_id: &str,
    trace_id: Option<&str>,
    session_id: Option<&str>,
) -> rusqlite::Result<Vec<MemoryInjection>> {
    let mut items = user::list_active(conn)?; // 本机全局，仅 preference/style
    items.sort_by_key(|m| (authority_priority(&m.source_tier), kind_priority(&m.memory_kind)));
    let mut workspace_items = store::list_active(conn, workspace_id)?; // active+enabled + workspace 隔离
    workspace_items
        .sort_by_key(|m| (authority_priority(&m.source_tier), kind_priority(&m.memory_kind)));
    items.extend(workspace_items);
    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        let mut session_items = session::list_active(conn, workspace_id, sid)?;
        session_items
            .sort_by_key(|m| (authority_priority(&m.source_tier), kind_priority(&m.memory_kind)));
        items.extend(session_items);
    }
    if crate::ag::dev_log::track_a_enabled() {
        let ast_tokens: usize = items
            .iter()
            .map(|m| (m.content.chars().count() + 3) / 4)
            .sum();
        let user_count = items.iter().filter(|m| m.scope == "user").count();
        let session_count = items.iter().filter(|m| m.scope == "session").count();
        let workspace_count = items.len().saturating_sub(user_count).saturating_sub(session_count);
        crate::ag::dev_log::emit(
            "AG_KNOWLEDGE",
            "INFO",
            trace_id,
            session_id,
            None,
            "memory.bundle_assembled",
            &format!("记忆供给组装完成 entries={}", items.len()),
            None,
            Some(serde_json::json!({
                "astEntryCount": items.len(),
                "astUserEntryCount": user_count,
                "astWorkspaceEntryCount": workspace_count,
                "astSessionEntryCount": session_count,
                "astTokens": ast_tokens,
                "workspaceIsolated": true,
            })),
        );
    }
    Ok(items) // 空集即不注入
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ast::capture;
    use crate::db;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    // covers: BR-AST-DATA-002, BR-AST-DATA-003
    // 仅 active+enabled + workspace 隔离；revoked 不供给；用户级在前；分级优先级（preference 先于 fact）；可溯源。
    #[test]
    fn supplies_active_scoped_ranked_and_traceable() {
        let conn = fresh();
        crate::ast::user::create_memory_detailed(&conn, "style", "用户级风格", "t0").unwrap();
        capture::capture_memory(&conn, "ws1", "fact", "上下文事实", "t1").unwrap();
        capture::capture_memory(&conn, "ws1", "preference", "偏好简洁", "t2").unwrap();
        let revoke_id = capture::capture_memory(&conn, "ws1", "fact", "将撤销", "t3").unwrap();
        capture::capture_memory(&conn, "ws2", "preference", "他 workspace", "t4").unwrap();
        capture::revoke_memory(&conn, &revoke_id).unwrap();

        let out = supply(&conn, "ws1").unwrap();
        // ws1 active：preference + fact（revoked 的 fact 不供给；ws2 不含）；用户级 style 在前
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].scope, "user");
        assert_eq!(out[0].content, "用户级风格");
        assert_eq!(out[1].memory_kind, "preference");
        assert_eq!(out[2].memory_kind, "fact");
        // 可溯源
        assert_eq!(out[1].origin_turn, "t2");
    }

    // covers: BR-AST-DATA-002
    // 无记忆 → 空集（不注入噪声）。
    #[test]
    fn empty_when_no_memory() {
        let conn = fresh();
        assert!(supply(&conn, "ws_empty").unwrap().is_empty());
    }

    // covers: BR-AST-DATA-002
    // C5 / F6：显式传入 turn_id / session_id 时，memory.bundle_assembled 不得落为 traceId: null。
    #[test]
    fn supply_with_trace_emits_explicit_trace_and_session_id() {
        let conn = fresh();
        capture::capture_memory(&conn, "ws_trace", "preference", "使用简洁句式", "t0").unwrap();
        let tid = format!("ast-explicit-tid-{}", uuid::Uuid::new_v4());
        let sid = format!("ast-explicit-sid-{}", uuid::Uuid::new_v4());

        let out = supply_with_trace(&conn, "ws_trace", Some(&tid), Some(&sid)).unwrap();
        assert_eq!(out.len(), 1);

        let snap = crate::ag::dev_log::snapshot();
        let hit = snap
            .entries
            .iter()
            .rev()
            .find(|e| e.event == "memory.bundle_assembled" && e.trace_id.as_deref() == Some(tid.as_str()))
            .expect("memory.bundle_assembled should carry explicit trace_id");
        assert_eq!(hit.session_id.as_deref(), Some(sid.as_str()));
        assert_eq!(
            hit.meta.as_ref().and_then(|m| m["astEntryCount"].as_u64()),
            Some(1)
        );
    }

    // covers: BR-AST-DATA-002
    // C5 / F6：在活跃 with_active_trace 上下文内调用 supply() 时，自动回填 traceId / sessionId。
    #[tokio::test]
    async fn supply_inside_active_trace_context_backfills_trace_id() {
        let conn = fresh();
        let tid = format!("ast-ctx-tid-{}", uuid::Uuid::new_v4());
        let sid = format!("ast-ctx-sid-{}", uuid::Uuid::new_v4());

        let out = crate::ag::dev_log::with_active_trace(tid.clone(), sid.clone(), async {
            supply(&conn, "ws_ctx_empty")
        })
        .await
        .unwrap();
        assert!(out.is_empty());

        let snap = crate::ag::dev_log::snapshot();
        let hit = snap
            .entries
            .iter()
            .rev()
            .find(|e| e.event == "memory.bundle_assembled" && e.trace_id.as_deref() == Some(tid.as_str()))
            .expect("memory.bundle_assembled should inherit active task-local trace_id");
        assert_eq!(hit.session_id.as_deref(), Some(sid.as_str()));
    }

    // covers: BR-AST-DATA-002, BR-AST-DATA-004
    // 权威分层排序：人类主导 L2（manual/explicit/confirmed）恒先于 Agent 自动记 L3（auto）。
    #[test]
    fn ranks_human_authored_memories_before_auto_memories() {
        let conn = fresh();
        capture::capture_memory_with_source(
            &conn,
            "ws_rank",
            "preference",
            "AI 自动记的偏好",
            "auto-action:t1",
            "auto",
        )
        .unwrap();
        capture::capture_memory_with_source(
            &conn,
            "ws_rank",
            "fact",
            "人类手动写的关键事实",
            "manual:ui",
            "manual",
        )
        .unwrap();
        let out = supply(&conn, "ws_rank").unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].source_tier, "manual");
        assert_eq!(out[0].content, "人类手动写的关键事实");
        assert_eq!(out[1].source_tier, "auto");
        assert_eq!(out[1].content, "AI 自动记的偏好");
    }

    // covers: BR-AST-DATA-002
    // covers: BR-AST-DATA-005
    // 仅当 session_id 存在时并入 session 桶，顺序 user → workspace → session；None 时行为不变。
    #[test]
    fn supply_includes_session_bucket_only_when_session_id_present() {
        let conn = fresh();
        crate::ast::user::create_memory_detailed(&conn, "style", "全局风格", "t0").unwrap();
        capture::capture_memory(&conn, "ws_sess", "fact", "项目事实", "t1").unwrap();
        session::capture_session_memory(
            &conn,
            "ws_sess",
            "s1",
            "fact",
            "会话临时事实",
            "t2",
            "explicit",
        )
        .unwrap();

        let with_session = supply_with_trace(&conn, "ws_sess", None, Some("s1")).unwrap();
        assert_eq!(with_session.len(), 3);
        assert_eq!(with_session[0].scope, "user");
        assert_eq!(with_session[1].scope, "workspace");
        assert_eq!(with_session[2].scope, "session");
        assert_eq!(with_session[2].content, "会话临时事实");

        let without_session = supply(&conn, "ws_sess").unwrap();
        assert_eq!(without_session.len(), 2);
        assert!(without_session.iter().all(|m| m.scope != "session"));
    }
}
