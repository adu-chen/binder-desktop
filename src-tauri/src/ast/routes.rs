//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。
//!
//! AST-MEM-UI-01 / AST-MEM-USER-01：管理面 5 条 command 的实现；`lib.rs` 已完成注册与分发。

use crate::*;

fn resolve_scope(entry_id: &str, requested: Option<&str>) -> &'static str {
    match requested {
        Some("user") => "user",
        Some("workspace") => "workspace",
        _ if entry_id.starts_with("umem_") => "user",
        _ => "workspace",
    }
}

fn user_or_workspace_entry(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    entry_id: &str,
    scope: &str,
) -> serde_json::Value {
    if scope == "user" {
        let rows = ast::user::list_manageable(conn, true).unwrap_or_default();
        rows.into_iter()
            .find(|e| e.entry_id == entry_id)
            .map(|e| {
                serde_json::json!({
                    "entryId": e.entry_id,
                    "memoryKind": e.memory_kind,
                    "content": e.content,
                    "status": e.status,
                    "enabled": e.enabled,
                    "originTurn": e.origin_turn,
                    "sourceTier": e.source_tier,
                    "createdAt": e.created_at,
                    "scope": "user",
                })
            })
            .unwrap_or(serde_json::Value::Null)
    } else {
        let rows = ast::store::list_manageable_with(conn, workspace_id, true).unwrap_or_default();
        rows.into_iter()
            .find(|e| e.entry_id == entry_id)
            .map(|e| {
                serde_json::json!({
                    "entryId": e.entry_id,
                    "memoryKind": e.memory_kind,
                    "content": e.content,
                    "status": e.status,
                    "enabled": e.enabled,
                    "originTurn": e.origin_turn,
                    "sourceTier": e.source_tier,
                    "createdAt": e.created_at,
                    "scope": "workspace",
                })
            })
            .unwrap_or(serde_json::Value::Null)
    }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-007-API-AST-AST-MEMORY-940, BR-AST-DATA-001-API-AST-AST-MEMORY-940, BR-AST-DATA-003-API-AST-AST-MEMORY-940
 * type:     API
 * chain:    AST-MEMORY, REF-INJECT, IPC-CALL
 * rules:    BR-SYS-DATA-007, BR-AST-DATA-001, BR-AST-DATA-003
 * term_ref: TERM-AST-002, TERM-AST-003
 * boundary: in=workspaceId | out=allManageableEntriesIncludingRevokedWithEntryIdScopeEnabled(scopedNeverCloud)
 */
/// 路由 `ast.list_entries`（管理面列表）：返回当前 workspace 项目级 + 本机用户级条目，含 entryId/
/// scope/enabled/status/createdAt，供面板分段展示与“查看已删除”；workspace 作用域隔离、纯本地不上云。
pub(crate) fn route_ast_list_entries(state: &AppState) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let mut entries: Vec<serde_json::Value> = Vec::new();
    for e in ast::user::list_manageable(&conn, true)
        .map_err(|e| IpcError::new("AST_DB_ERROR", &e.to_string(), true, false))?
    {
        entries.push(serde_json::json!({
            "entryId": e.entry_id,
            "memoryKind": e.memory_kind,
            "content": e.content,
            "status": e.status,
            "enabled": e.enabled,
            "originTurn": e.origin_turn,
            "sourceTier": e.source_tier,
            "createdAt": e.created_at,
            "scope": "user",
        }));
    }
    for e in ast::store::list_manageable_with(&conn, &ws.workspace_id, true)
        .map_err(|e| IpcError::new("AST_DB_ERROR", &e.to_string(), true, false))?
    {
        entries.push(serde_json::json!({
            "entryId": e.entry_id,
            "memoryKind": e.memory_kind,
            "content": e.content,
            "status": e.status,
            "enabled": e.enabled,
            "originTurn": e.origin_turn,
            "sourceTier": e.source_tier,
            "createdAt": e.created_at,
            "scope": "workspace",
        }));
    }
    Ok(serde_json::Value::Array(entries))
}

/**
 * @GOV
 * codes:    BR-AST-DATA-001-API-AST-AST-MEMORY-941, BR-AST-DATA-003-API-AST-AST-MEMORY-941, BR-AST-DATA-004-API-AST-AST-MEMORY-941
 * type:     API
 * chain:    AST-MEMORY, IPC-CALL
 * rules:    BR-AST-DATA-001, BR-AST-DATA-003, BR-AST-DATA-004
 * term_ref: TERM-AST-003
 * boundary: in=ScopeKindContent | out=createdOrDedupedEntry(onlyPreferenceStyleForUser)
 */
pub(crate) fn route_ast_create_entry(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let scope = request
        .params
        .get("scope")
        .and_then(|v| v.as_str())
        .unwrap_or("workspace");
    let kind = request
        .params
        .get("kind")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let content = request
        .params
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let origin = request
        .params
        .get("originTurn")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if scope == "user" { "manual:user" } else { "manual:ui" });
    let outcome = if scope == "user" {
        ast::user::create_memory_detailed(&conn, kind, content, origin)?
    } else {
        ast::capture::capture_memory_detailed(&conn, &ws.workspace_id, kind, content, origin)?
    };
    Ok(serde_json::json!({
        "ok": true,
        "entryId": outcome.entry_id,
        "scope": if scope == "user" { "user" } else { "workspace" },
        "deduped": outcome.deduped,
    }))
}

/**
 * @GOV
 * codes:    BR-AST-STATE-001-API-AST-AST-MEMORY-942, BR-AST-DATA-004-API-AST-AST-MEMORY-942
 * type:     API
 * chain:    AST-MEMORY, IPC-CALL
 * rules:    BR-AST-STATE-001, BR-AST-DATA-004
 * boundary: in=EntryIdContent | out=updatedActiveEntry(rejectsRevokedDuplicate)
 */
pub(crate) fn route_ast_update_entry(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let entry_id = request
        .params
        .get("entryId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let content = request
        .params
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let scope = resolve_scope(
        entry_id,
        request.params.get("scope").and_then(|v| v.as_str()),
    );
    if scope == "user" {
        ast::user::update_memory(&conn, entry_id, content)?;
    } else {
        ast::capture::update_memory(&conn, &ws.workspace_id, entry_id, content)?;
    }
    Ok(serde_json::json!({ "ok": true, "entryId": entry_id, "scope": scope }))
}

/**
 * @GOV
 * codes:    BR-AST-DATA-002-API-AST-AST-MEMORY-943, BR-AST-DATA-003-API-AST-AST-MEMORY-943
 * type:     API
 * chain:    AST-MEMORY, IPC-CALL
 * rules:    BR-AST-DATA-002, BR-AST-DATA-003
 * boundary: in=EntryIdEnabled | out=supplyToggledActiveEntry(rejectsRevoked)
 */
pub(crate) fn route_ast_set_entry_enabled(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let entry_id = request
        .params
        .get("entryId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let enabled = request
        .params
        .get("enabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let scope = resolve_scope(
        entry_id,
        request.params.get("scope").and_then(|v| v.as_str()),
    );
    if scope == "user" {
        ast::user::set_enabled(&conn, entry_id, enabled)?;
    } else {
        ast::capture::set_memory_enabled(&conn, &ws.workspace_id, entry_id, enabled)?;
    }
    Ok(serde_json::json!({ "ok": true, "entryId": entry_id, "scope": scope, "enabled": enabled }))
}

/**
 * @GOV
 * codes:    BR-AST-STATE-001-API-AST-AST-MEMORY-944, BR-AST-DATA-003-API-AST-AST-MEMORY-944
 * type:     API
 * chain:    AST-MEMORY, IPC-CALL
 * rules:    BR-AST-STATE-001, BR-AST-DATA-003
 * boundary: in=EntryId | out=revokedEntry(supplyStopsGloballyOrWorkspaceScoped,irreversible)
 */
pub(crate) fn route_ast_revoke_entry(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let entry_id = request
        .params
        .get("entryId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let scope = resolve_scope(
        entry_id,
        request.params.get("scope").and_then(|v| v.as_str()),
    );
    let revoked = if entry_id.starts_with("smem_") {
        let session_id = request
            .params
            .get("sessionId")
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| {
                IpcError::new(
                    "AST_INVALID_SESSION",
                    "撤销会话记忆必须携带 sessionId",
                    false,
                    false,
                )
            })?;
        ast::session::revoke_memory(&conn, &ws.workspace_id, session_id, entry_id)
            .map_err(|e| IpcError::new("AST_DB_ERROR", &e.to_string(), true, false))?
    } else if scope == "user" {
        ast::user::revoke_memory(&conn, entry_id)
            .map_err(|e| IpcError::new("AST_DB_ERROR", &e.to_string(), true, false))?
    } else {
        ast::capture::revoke_memory_scoped(&conn, &ws.workspace_id, entry_id)
            .map_err(|e| IpcError::new("AST_DB_ERROR", &e.to_string(), true, false))?
    };
    Ok(serde_json::json!({
        "ok": true,
        "entryId": entry_id,
        "scope": scope,
        "revoked": revoked,
        "entry": user_or_workspace_entry(&conn, &ws.workspace_id, entry_id, scope),
    }))
}

/**
 * @GOV
 * codes:    BR-AST-DATA-004-API-AST-AST-MEMORY-945
 * type:     API
 * chain:    AST-MEMORY, IPC-CALL
 * rules:    BR-AST-DATA-004
 * boundary: in=EntryId | out=confirmedHumanAuthorityEntry(autoPromotedToL2)
 */
/// 路由 `ast.confirm_entry`：将 AI 自动沉淀的项目记忆一键确认为人类背书（`confirmed`，升至高优先 L2）。
pub(crate) fn route_ast_confirm_entry(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let entry_id = request
        .params
        .get("entryId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let scope = resolve_scope(
        entry_id,
        request.params.get("scope").and_then(|v| v.as_str()),
    );
    let tier = if scope == "user" {
        "manual".to_string()
    } else {
        ast::capture::confirm_memory(&conn, &ws.workspace_id, entry_id)?
    };
    Ok(serde_json::json!({
        "ok": true,
        "entryId": entry_id,
        "scope": scope,
        "sourceTier": tier,
    }))
}

/**
 * @GOV
 * codes:    BR-AST-STATE-002-EFFECT-AST-AST-MEMORY-967
 * type:     EFFECT
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-002
 * term_ref: TERM-AST-004
 * boundary: in=EntryIdTargetScopeAndSessionId | out=ReclassifiedEntry(oldRevokedNewActive) | effect=fs_write | does_not=mutateOtherWorkspaceOrSkipKindGuard
 */
/// `ast.reclassify_memory`：前端轻回执条一键升格/降级；走常规 dispatch，不新增直调命令。
pub(crate) fn route_ast_reclassify_memory(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let mut conn = lock_db(state)?;
    let entry_id = request
        .params
        .get("entryId")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim();
    let target_scope = request
        .params
        .get("targetScope")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim();
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let outcome = ast::reclassify::reclassify_memory(
        &mut conn,
        &ws.workspace_id,
        session_id,
        entry_id,
        target_scope,
    )?;
    Ok(serde_json::json!({
        "ok": true,
        "oldEntryId": outcome.old_entry_id,
        "entryId": outcome.new_entry_id,
        "fromScope": outcome.from_scope,
        "toScope": outcome.to_scope,
        "scope": outcome.to_scope,
    }))
}
