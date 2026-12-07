//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。

use crate::*;

fn now_millis() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn route_persist_session_snapshot(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let snapshot_value = request.params.get("snapshot").cloned().ok_or_else(|| {
        IpcError::new(
            "ED_SESSION_SNAPSHOT_REQUIRED",
            "缺少 snapshot 参数",
            false,
            false,
        )
    })?;
    let snapshot_baseline = match snapshot_value.get("baseline") {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::Number(value)) => Some(value.as_u64().ok_or_else(|| {
            IpcError::new(
                "ED_SESSION_SNAPSHOT_INVALID",
                "BDocx snapshot baseline 必须是 u64",
                false,
                false,
            )
        })?),
        Some(serde_json::Value::String(value)) => Some(value.parse::<u64>().map_err(|_| {
            IpcError::new(
                "ED_SESSION_SNAPSHOT_INVALID",
                "BDocx snapshot baseline 必须是 u64 字符串",
                false,
                false,
            )
        })?),
        Some(_) => {
            return Err(IpcError::new(
                "ED_SESSION_SNAPSHOT_INVALID",
                "BDocx snapshot baseline 类型无效",
                false,
                false,
            ))
        }
    };
    let requested_session_mode = snapshot_value
        .get("sessionMode")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let snapshot: ag::blocks::OpenDocSnapshot =
        serde_json::from_value(snapshot_value).map_err(|e| {
            IpcError::new(
                "ED_SESSION_SNAPSHOT_INVALID",
                &format!("OpenDocSnapshot 解析失败: {e}"),
                false,
                false,
            )
        })?;
    if snapshot.content_hash.trim().is_empty() {
        return Err(IpcError::new(
            "ED_SESSION_SNAPSHOT_INVALID",
            "OpenDocSnapshot 缺少 content_hash",
            false,
            false,
        ));
    }
    workspace::resolve_in_workspace(std::path::Path::new(&ws.root_path), &snapshot.rel_path)?;
    let session_version = i64::try_from(snapshot.session_version).map_err(|_| {
        IpcError::new(
            "ED_SESSION_SNAPSHOT_INVALID",
            "session_version 超出持久化范围",
            false,
            false,
        )
    })?;
    // 所有编辑格式均须保留加载基准；否则恢复后的既有文本文件会被误判为新建。
    // 复用内部 envelope，读取时解包，不让存储元数据进入 LogicalState。
    let persisted_content =
        doc::image_media::encode_snapshot_content(&snapshot.content, snapshot_baseline);
    let page_setup_json = snapshot
        .page_setup
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| {
            IpcError::new(
                "ED_SESSION_SNAPSHOT_INVALID",
                &format!("OpenDocSnapshot pageSetup 序列化失败: {e}"),
                false,
                false,
            )
        })?;
    let session_mode = if requested_session_mode.as_deref() == Some("headless")
        || snapshot.source == "headless_editor_session"
    {
        "headless"
    } else {
        "ui_tab"
    };
    let conn = lock_db(state)?;
    conn.execute(
        "INSERT OR REPLACE INTO ed_session_snapshots \
         (workspace_id, rel_path, content, edit_format, content_format, dirty, session_version, content_hash, page_setup_json, session_mode, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        rusqlite::params![
            ws.workspace_id,
            snapshot.rel_path,
            persisted_content,
            snapshot.edit_format,
            snapshot.content_format,
            if snapshot.dirty { 1 } else { 0 },
            session_version,
            snapshot.content_hash,
            page_setup_json,
            session_mode,
            now_millis(),
        ],
    )
    .map_err(|e| IpcError::new("ED_SESSION_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({ "ok": true }))
}

pub(crate) fn route_delete_session_snapshot(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let rel_path = str_param(request, "relPath", "ED_SESSION_REL_PATH_REQUIRED")?;
    workspace::resolve_in_workspace(std::path::Path::new(&ws.root_path), &rel_path)?;
    let conn = lock_db(state)?;
    conn.execute(
        "DELETE FROM ed_session_snapshots WHERE workspace_id = ?1 AND rel_path = ?2",
        rusqlite::params![ws.workspace_id, rel_path],
    )
    .map_err(|e| IpcError::new("ED_SESSION_DB_ERROR", &e.to_string(), true, false))?;
    // DIFF-P0-06：显式放弃单文档会话时，同步翻转该路径残留的 accepted+awaiting_save 效果态，防止关闭门禁死锁。
    conn.execute(
        "UPDATE pending_diffs SET effect_status = 'discarded_on_abnormal_exit', terminal_reason = 'user_discarded_session' \
         WHERE workspace_id = ?1 AND rel_path = ?2 AND status = 'accepted' AND effect_status = 'awaiting_save'",
        rusqlite::params![ws.workspace_id, rel_path],
    )
    .map_err(|e| IpcError::new("ED_SESSION_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({ "ok": true }))
}

pub(crate) fn route_list_session_snapshots(
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let ws_root = std::path::PathBuf::from(&ws.root_path);
    let ws_root_exists = ws_root.exists();
    let conn = lock_db(state)?;
    let mut stmt = conn
        .prepare(
            "SELECT rel_path, content, edit_format, content_format, dirty, session_version, content_hash, page_setup_json, session_mode, updated_at \
             FROM ed_session_snapshots WHERE workspace_id = ?1 ORDER BY updated_at ASC",
        )
        .map_err(|e| IpcError::new("ED_SESSION_DB_ERROR", &e.to_string(), true, false))?;
    let rows = stmt
        .query_map([ws.workspace_id.as_str()], |r| {
            let rel_path: String = r.get(0)?;
            let stored_content: String = r.get(1)?;
            let (content, baseline) = doc::image_media::decode_snapshot_content(&stored_content);
            let dirty: i64 = r.get(4)?;
            let session_version: i64 = r.get(5)?;
            let page_setup_json: Option<String> = r.get(7)?;
            let (page_setup, layout_error) = match page_setup_json {
                None => (None,None),
                Some(raw) => match serde_json::from_str::<doc::native_docx::PageSetupMeta>(&raw) {
                    Ok(p) => (Some(serde_json::to_value(p).map_err(|e|rusqlite::Error::FromSqlConversionFailure(7,rusqlite::types::Type::Text,Box::new(e)))?),None),
                    Err(e) => (None,Some(format!("DOC_LAYOUT_RECOVERY_FAILED: {e}；正文快照已保留，未重置页面设置"))),
                },
            };
            let session_mode: String = r.get::<_, Option<String>>(8)?.unwrap_or_else(|| "ui_tab".to_string());
            let updated_at: i64 = r.get(9)?;
            let source = if session_mode == "headless" {
                "headless_editor_session"
            } else {
                "open_editor_session"
            };
            Ok((
                rel_path.clone(),
                dirty != 0,
                serde_json::json!({
                    "relPath": rel_path,
                    "content": content,
                    "baseline": baseline.map(|value| value.to_string()),
                    "editFormat": r.get::<_, String>(2)?,
                    "contentFormat": r.get::<_, String>(3)?,
                    "source": source,
                    "sessionMode": session_mode,
                    "dirty": dirty != 0,
                    "sessionVersion": session_version.max(0),
                    "contentHash": r.get::<_, String>(6)?,
                    "pageSetup": page_setup,
                    "layoutRecoveryError": layout_error,
                    "capturedAt": updated_at,
                }),
            ))
        })
        .map_err(|e| IpcError::new("ED_SESSION_DB_ERROR", &e.to_string(), true, false))?;
    let collected = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| IpcError::new("ED_SESSION_DB_ERROR", &e.to_string(), true, false))?;
    drop(stmt);

    let mut snapshots = Vec::with_capacity(collected.len());
    let mut stale_clean_paths = Vec::new();
    for (rel_path, is_dirty, item) in collected {
        // 外部已删除且无未保存改动的干净快照不得复活为「已保存」幽灵标签页，直接从 DB 清理。
        if !is_dirty && ws_root_exists && !ws_root.join(&rel_path).exists() {
            stale_clean_paths.push(rel_path);
            continue;
        }
        snapshots.push(item);
    }
    for rel_path in stale_clean_paths {
        let _ = conn.execute(
            "DELETE FROM ed_session_snapshots WHERE workspace_id = ?1 AND rel_path = ?2",
            rusqlite::params![ws.workspace_id, rel_path],
        );
        let _ = conn.execute(
            "DELETE FROM ed_open_tabs WHERE workspace_id = ?1 AND rel_path = ?2",
            rusqlite::params![ws.workspace_id, rel_path],
        );
    }
    Ok(serde_json::json!({ "snapshots": snapshots }))
}

pub(crate) fn route_persist_open_tabs(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let tabs = request
        .params
        .get("tabs")
        .and_then(|v| v.as_array())
        .ok_or_else(|| IpcError::new("ED_OPEN_TABS_REQUIRED", "tabs 必须是数组", false, false))?;
    let mut rows: Vec<(String, String, i64, bool)> = Vec::with_capacity(tabs.len());
    let mut active_count = 0usize;
    for (idx, tab) in tabs.iter().enumerate() {
        let rel_path = tab
            .get("relPath")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| {
                IpcError::new("ED_OPEN_TAB_INVALID", "打开标签缺少 relPath", false, false)
            })?
            .to_string();
        workspace::resolve_in_workspace(std::path::Path::new(&ws.root_path), &rel_path)?;
        let kind = tab
            .get("kind")
            .and_then(|v| v.as_str())
            .unwrap_or("doc")
            .to_string();
        if kind != "doc" {
            return Err(IpcError::new(
                "ED_OPEN_TAB_INVALID",
                "当前仅支持持久化 doc 类型编辑标签",
                false,
                false,
            ));
        }
        let open_index = tab
            .get("openIndex")
            .and_then(|v| v.as_i64())
            .unwrap_or(idx as i64);
        if open_index < 0 {
            return Err(IpcError::new(
                "ED_OPEN_TAB_INVALID",
                "openIndex 不能为负数",
                false,
                false,
            ));
        }
        let is_active = tab
            .get("isActive")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if is_active {
            active_count += 1;
        }
        rows.push((rel_path, kind, open_index, is_active));
    }
    if rows.len() > 1 && active_count != 1 {
        return Err(IpcError::new(
            "ED_OPEN_TABS_ACTIVE_INVALID",
            "多个打开文档必须且只能有一个当前文档",
            false,
            false,
        ));
    }
    if rows.len() == 1 && active_count == 0 {
        rows[0].3 = true;
    }

    let mut conn = lock_db(state)?;
    let tx = conn
        .transaction()
        .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "DELETE FROM ed_open_tabs WHERE workspace_id = ?1",
        [ws.workspace_id.as_str()],
    )
    .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    let updated_at = now_millis();
    for (rel_path, kind, open_index, is_active) in rows {
        tx.execute(
            "INSERT INTO ed_open_tabs \
             (workspace_id, rel_path, kind, open_index, is_active, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                ws.workspace_id.as_str(),
                rel_path,
                kind,
                open_index,
                if is_active { 1 } else { 0 },
                updated_at,
            ],
        )
        .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    }
    tx.commit()
        .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({ "ok": true }))
}

pub(crate) fn route_list_open_tabs(state: &AppState) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let mut stmt = conn
        .prepare(
            "SELECT rel_path, kind, open_index, is_active, updated_at \
             FROM ed_open_tabs WHERE workspace_id = ?1 ORDER BY open_index ASC",
        )
        .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    let rows = stmt
        .query_map([ws.workspace_id], |r| {
            let is_active: i64 = r.get(3)?;
            Ok(serde_json::json!({
                "relPath": r.get::<_, String>(0)?,
                "kind": r.get::<_, String>(1)?,
                "openIndex": r.get::<_, i64>(2)?,
                "isActive": is_active != 0,
                "updatedAt": r.get::<_, i64>(4)?,
            }))
        })
        .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    let tabs = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| IpcError::new("ED_OPEN_TABS_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({ "tabs": tabs }))
}

/// 路由 `ed.xlsx_open_session`：打开或复用标准 XLSX 工作簿编辑/只读视口会话（BR-ED-DATA-011）。
pub(crate) fn route_xlsx_open_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let read_only = bool_param(request, "readOnly", false);
    let force_reload = bool_param(request, "forceReload", false);
    let discard_unsaved = bool_param(request, "discardUnsaved", false);
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::open_or_get_session_with_options(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        read_only,
        force_reload,
        discard_unsaved,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化会话失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_list_dirty_sessions`：列出当前工作区所有含未保存改动或待审草稿的可写工作簿会话（含无头后台会话，供 Save All 纳管）。
pub(crate) fn route_xlsx_list_dirty_sessions(
    _request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let sessions = crate::ed::xlsx_session::list_dirty_sessions(&ws.workspace_id);
    Ok(serde_json::json!({ "sessions": sessions }))
}

/// 路由 `ed.xlsx_sort_range`：在权威会话内按范围排序（BR-ED-DATA-011）。
///
/// 排序以「磁盘基线 + 未保存增量」为唯一真值，不依赖前端 tile 快照；
/// 正/逆补丁同批构造，整次排序作为单条 journal 事务支持一步撤销。
pub(crate) fn route_xlsx_sort_range(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "ED_XLSX_SHEET_ID_REQUIRED")?;
    let range_value = request.params.get("range").cloned().ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_SORT_RANGE_REQUIRED",
            "缺少排序范围 range",
            false,
            false,
        )
    })?;
    let range: crate::ed::xlsx_session::XlsxSortRange =
        serde_json::from_value(range_value).map_err(|e| {
            IpcError::new(
                "ED_XLSX_SORT_RANGE_INVALID",
                &format!("排序范围 range 解析失败: {e}"),
                false,
                false,
            )
        })?;
    let keys_value = request
        .params
        .get("keys")
        .cloned()
        .unwrap_or(serde_json::Value::Array(Vec::new()));
    let keys: Vec<crate::ed::xlsx_session::XlsxSortKey> =
        serde_json::from_value(keys_value).map_err(|e| {
            IpcError::new(
                "ED_XLSX_SORT_KEYS_INVALID",
                &format!("排序键 keys 解析失败: {e}"),
                false,
                false,
            )
        })?;
    let has_header = bool_param(request, "hasHeader", false);
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::sort_range_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        range,
        &keys,
        has_header,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化排序结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_replace_all`：以权威会话全表为范围执行大小写不敏感替换（单事务可撤销）。
pub(crate) fn route_xlsx_replace_all(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "ED_XLSX_SHEET_ID_REQUIRED")?;
    let query = str_param(request, "query", "ED_XLSX_REPLACE_QUERY_REQUIRED")?;
    let replacement = request
        .params
        .get("replacement")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::replace_all_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        &query,
        replacement,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化替换结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_remove_duplicates`：全表去重并按 Excel 语义上移后续行（单事务可撤销）。
pub(crate) fn route_xlsx_remove_duplicates(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "ED_XLSX_SHEET_ID_REQUIRED")?;
    let range_value = request.params.get("range").cloned().ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_DEDUPE_RANGE_REQUIRED",
            "缺少去重范围 range",
            false,
            false,
        )
    })?;
    let range: crate::ed::xlsx_session::XlsxSortRange =
        serde_json::from_value(range_value).map_err(|e| {
            IpcError::new(
                "ED_XLSX_DEDUPE_RANGE_INVALID",
                &format!("去重范围 range 解析失败: {e}"),
                false,
                false,
            )
        })?;
    let has_header = bool_param(request, "hasHeader", false);
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::remove_duplicates_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        range.start_row,
        range.end_row,
        range.start_col,
        range.end_col,
        has_header,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化去重结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_export_csv`：导出整张工作表的权威数据为 CSV。
pub(crate) fn route_xlsx_export_csv(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "ED_XLSX_SHEET_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::export_sheet_csv(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化 CSV 结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_recalculate_session`：内存级重算，保留 overlay/journal/revision/dirty（BR-ED-DATA-011）。
pub(crate) fn route_xlsx_recalculate_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::recalculate_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化重算结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_read_range`：从工作簿会话读取合并磁盘基线与未保存增量的类型化范围。
pub(crate) fn route_xlsx_session_read_range(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let start_row = request
        .params
        .get("startRow")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;
    let end_row = request
        .params
        .get("endRow")
        .and_then(|v| v.as_u64())
        .unwrap_or(start_row as u64 + 199) as u32;
    let start_col = request
        .params
        .get("startCol")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;
    let end_col = request
        .params
        .get("endCol")
        .and_then(|v| v.as_u64())
        .unwrap_or(start_col as u64 + 31) as u32;
    let max_cells = request
        .params
        .get("maxCells")
        .and_then(|v| v.as_u64())
        .unwrap_or(crate::doc::native_xlsx::DEFAULT_MAX_READ_CELLS as u64) as usize;
    let ws = active_ws(state)?;
    let (range, revision) = crate::ed::xlsx_session::read_range_with_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        max_cells,
    )?;
    Ok(serde_json::json!({
        "revision": revision,
        "range": range,
    }))
}

/// 路由 `ed.xlsx_commit_tx`：提交一次手工工作簿事务（幂等 requestId + 基线 revision 校验）。
pub(crate) fn route_xlsx_commit_tx(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let request_id = str_param(request, "requestId", "ED_XLSX_REQUEST_ID_REQUIRED")?;
    let base_revision = request
        .params
        .get("baseRevision")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| {
            IpcError::new("ED_XLSX_BASE_REVISION_REQUIRED", "缺少 baseRevision 参数", false, false)
        })?;
    let patches_val = request.params.get("patches").cloned().ok_or_else(|| {
        IpcError::new("DOC_XLSX_PATCHES_REQUIRED", "缺少 patches 参数", false, false)
    })?;
    let patches: Vec<crate::doc::native_xlsx::XlsxCellPatch> = serde_json::from_value(patches_val)
        .map_err(|e| {
            IpcError::new(
                "DOC_XLSX_PATCHES_INVALID",
                &format!("无法解析事务补丁: {e}"),
                false,
                false,
            )
        })?;
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::commit_transaction(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &request_id,
        base_revision,
        "manual",
        patches,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化事务结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_undo` / `ed.xlsx_redo`：执行后端唯一事务历史撤销/重做。
pub(crate) fn route_xlsx_step_history(
    request: &CommandRequest,
    state: &AppState,
    redo: bool,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::step_history(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        redo,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化历史结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_save_session`：冻结当前会话版本并原子写回磁盘（活动/后台 Save All 通用）。
/// D2（A-SYS-I-P-05）：显式保存有效 pending 预览视同先确认接受进入 LogicalState，随后原子写盘并翻转 `awaiting_save -> saved`。
pub(crate) fn route_xlsx_save_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let allow_override = bool_param(request, "override", false);
    let ws = active_ws(state)?;
    let ws_root = std::path::Path::new(&ws.root_path);
    let accepted_before_save = crate::de::xlsx_diff::accept_pending_xlsx_for_save(
        ws_root,
        &ws.workspace_id,
        &rel_path,
    )?;
    if !accepted_before_save.is_empty() {
        if let Ok(conn) = lock_db(state) {
            for item in &accepted_before_save {
                let _ = crate::de::xlsx_diff::sync_xlsx_proposal_status_to_db(&conn, &item.proposal);
            }
        }
    }
    let res = crate::ed::xlsx_session::save_session(
        ws_root,
        &ws.workspace_id,
        &rel_path,
        allow_override,
    )?;
    if let Ok(conn) = lock_db(state) {
        let _ = crate::de::lifecycle::flip_awaiting_save_to_saved(&conn, &ws.workspace_id, &rel_path);
    }
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化保存结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_apply_style_batch`：对多矩形区段在**同一会话事务**内应用样式
/// （斑马纹 / 仅外圈粗框线 / 格式刷多格平铺），只推进一次 revision、一条 journal。
pub(crate) fn route_xlsx_apply_style_batch(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let request_id = str_param(request, "requestId", "ED_XLSX_REQUEST_ID_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let base_revision = request
        .params
        .get("baseRevision")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| IpcError::new("ED_XLSX_BASE_REVISION_REQUIRED", "缺少 baseRevision", false, false))?;
    let ranges_val = request.params.get("ranges").cloned().ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_STYLE_RANGES_REQUIRED",
            "缺少 ranges 参数",
            false,
            false,
        )
    })?;
    let ranges: Vec<crate::doc::xlsx_styles::XlsxStyleRangePatch> =
        serde_json::from_value(ranges_val).map_err(|e| {
            IpcError::new(
                "ED_XLSX_STYLE_RANGES_INVALID",
                &format!("无法解析批量样式区段: {e}"),
                false,
                false,
            )
        })?;
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::commit_style_patches(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &request_id,
        base_revision,
        &sheet_id,
        ranges,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化样式更新结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_close_session`：关闭内存工作簿会话。
pub(crate) fn route_xlsx_close_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let ws = active_ws(state)?;
    let closed = crate::ed::xlsx_session::close_session(&ws.workspace_id, &rel_path)?;
    Ok(serde_json::json!({ "closed": closed }))
}

/// 路由 `ed.xlsx_apply_style`：对矩形选区增量应用样式补丁（支持一步撤销与 `styles.xml` 写回）。
pub(crate) fn route_xlsx_apply_style(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let request_id = str_param(request, "requestId", "ED_XLSX_REQUEST_ID_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let base_revision = request
        .params
        .get("baseRevision")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| IpcError::new("ED_XLSX_BASE_REVISION_REQUIRED", "缺少 baseRevision", false, false))?;
    let start_row = request.params.get("startRow").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_row = request.params.get("endRow").and_then(|v| v.as_u64()).unwrap_or(start_row as u64) as u32;
    let start_col = request.params.get("startCol").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_col = request.params.get("endCol").and_then(|v| v.as_u64()).unwrap_or(start_col as u64) as u32;
    let patch_val = request.params.get("patch").cloned().ok_or_else(|| {
        IpcError::new("ED_XLSX_STYLE_PATCH_REQUIRED", "缺少 patch 参数", false, false)
    })?;
    let patch: crate::doc::xlsx_styles::XlsxStylePatch = serde_json::from_value(patch_val)
        .map_err(|e| {
            IpcError::new(
                "ED_XLSX_STYLE_PATCH_INVALID",
                &format!("无法解析样式补丁: {e}"),
                false,
                false,
            )
        })?;
    let ws = active_ws(state)?;
    let res = crate::ed::xlsx_session::commit_style_patch(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &request_id,
        base_revision,
        &sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        patch,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化样式更新结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_set_merge`：合并或取消合并矩形选区。
pub(crate) fn route_xlsx_set_merge(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let base_revision = request
        .params
        .get("baseRevision")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| IpcError::new("ED_XLSX_BASE_REVISION_REQUIRED", "缺少 baseRevision", false, false))?;
    let start_row = request.params.get("startRow").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_row = request.params.get("endRow").and_then(|v| v.as_u64()).unwrap_or(start_row as u64) as u32;
    let start_col = request.params.get("startCol").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_col = request.params.get("endCol").and_then(|v| v.as_u64()).unwrap_or(start_col as u64) as u32;
    let merge = bool_param(request, "merge", true);
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::commit_merge_cells(
        &ws.workspace_id,
        &rel_path,
        base_revision,
        &sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        merge,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化合并结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_add_sheet`：向工作簿追加空白工作表。
pub(crate) fn route_xlsx_add_sheet(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_name = str_param(request, "sheetName", "DOC_XLSX_SHEET_NAME_REQUIRED")?;
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::add_sheet_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_name,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化会话失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_rename_sheet`：重命名指定工作表。
pub(crate) fn route_xlsx_rename_sheet(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let new_name = str_param(request, "newName", "DOC_XLSX_SHEET_NAME_REQUIRED")?;
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::rename_sheet_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        &new_name,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化会话失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_delete_sheet`：删除指定工作表（至少保留一张表）。
pub(crate) fn route_xlsx_delete_sheet(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::delete_sheet_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化会话失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_set_layout`：持久化更新工作表列宽、行高或冻结窗格（随显式保存写入 OOXML）。
pub(crate) fn route_xlsx_set_layout(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let col_widths: std::collections::HashMap<u32, f64> = request
        .params
        .get("colWidths")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let row_heights: std::collections::HashMap<u32, f64> = request
        .params
        .get("rowHeights")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let freeze_row = request
        .params
        .get("freezeRow")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);
    let freeze_col = request
        .params
        .get("freezeCol")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);
    let hidden_rows: Option<Vec<u32>> = request
        .params
        .get("hiddenRows")
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    let hidden_cols: Option<Vec<u32>> = request
        .params
        .get("hiddenCols")
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    let tab_color: Option<Option<String>> = request.params.get("tabColor").map(|v| {
        if v.is_null() {
            None
        } else {
            v.as_str().map(|s| s.to_string())
        }
    });
    let auto_filter_ref: Option<Option<String>> = request.params.get("autoFilterRef").map(|v| {
        if v.is_null() {
            None
        } else {
            v.as_str().map(|s| s.to_string())
        }
    });
    let data_validations: Option<Vec<crate::doc::xlsx_styles::XlsxDataValidationDef>> = request
        .params
        .get("dataValidations")
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    let conditional_formats: Option<Vec<crate::doc::xlsx_styles::XlsxConditionalFormatDef>> =
        request
            .params
            .get("conditionalFormats")
            .and_then(|v| serde_json::from_value(v.clone()).ok());
    let charts: Option<Vec<crate::doc::xlsx_styles::XlsxChartDef>> = request
        .params
        .get("charts")
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    let page_setup: Option<crate::doc::native_xlsx::XlsxPageSetup> = request
        .params
        .get("pageSetup")
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::commit_layout_update(
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        col_widths,
        row_heights,
        freeze_row,
        freeze_col,
        hidden_rows,
        hidden_cols,
        tab_color,
        auto_filter_ref,
        data_validations,
        conditional_formats,
        charts,
        page_setup,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化布局结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_duplicate_sheet`：复制指定工作表（保留内容、样式、合并与布局）。
pub(crate) fn route_xlsx_duplicate_sheet(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let new_name = str_param(request, "newName", "DOC_XLSX_SHEET_NAME_REQUIRED")?;
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::duplicate_sheet_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        &new_name,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化复制工作表结果失败: {e}"), false, false)
    })
}

/// 路由 `ed.xlsx_mutate_grid`：在工作表中插入或删除行/列（自动移位公式引用与合并区）。
pub(crate) fn route_xlsx_mutate_grid(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let axis = str_param(request, "axis", "ED_XLSX_AXIS_REQUIRED")?;
    let is_row = match axis.as_str() {
        "row" => true,
        "col" => false,
        _ => {
            return Err(IpcError::new(
                "ED_XLSX_INVALID_AXIS",
                "axis 必须为 row 或 col",
                false,
                false,
            ));
        }
    };
    let at_index = request
        .params
        .get("atIndex")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;
    let delta = request
        .params
        .get("delta")
        .and_then(|v| v.as_i64())
        .unwrap_or(0) as i32;
    let ws = active_ws(state)?;
    let snap = crate::ed::xlsx_session::mutate_grid_structure_in_session(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &rel_path,
        &sheet_id,
        is_row,
        at_index,
        delta,
    )?;
    serde_json::to_value(snap).map_err(|e| {
        IpcError::new("ED_XLSX_SERIALIZE_FAILED", &format!("序列化行列变更结果失败: {e}"), false, false)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_session_snapshot_clears_discarded_dirty_row_from_inspect_close() {
        let root = std::env::temp_dir().join(format!("binder-ed-del-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-ed-del', ?1, 1, 0)",
            [root.to_string_lossy().as_ref()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ed_session_snapshots (workspace_id, rel_path, content, edit_format, content_format, dirty, session_version, content_hash, session_mode, updated_at) \
             VALUES ('ws-ed-del', 'note.md', 'dirty draft', 'markdown', 'text', 1, 2, 'h2', 'ui_tab', 1)",
            [],
        )
        .unwrap();
        let state = AppState {
            db: std::sync::Arc::new(std::sync::Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
            active_agent_turns: std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        };
        let before = crate::workspace::routes::route_inspect_close(&state).unwrap();
        assert_eq!(before["dirtyDocuments"].as_array().unwrap().len(), 1);

        let req = CommandRequest {
            command: "ed.delete_session_snapshot".into(),
            correlation_id: "del-1".into(),
            params: serde_json::json!({ "relPath": "note.md" }),
        };
        route_delete_session_snapshot(&req, &state).unwrap();

        let after = crate::workspace::routes::route_inspect_close(&state).unwrap();
        assert_eq!(after["dirtyDocuments"].as_array().unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn list_session_snapshots_drops_clean_orphan_rows_and_preserves_dirty_or_existing() {
        let root = std::env::temp_dir().join(format!("binder-ed-orphan-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("alive.md"), "ok").unwrap();
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-orphan', ?1, 1, 0)",
            [root.to_string_lossy().as_ref()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ed_session_snapshots (workspace_id, rel_path, content, edit_format, content_format, dirty, session_version, content_hash, session_mode, updated_at) VALUES \
             ('ws-orphan', 'alive.md', 'ok', 'markdown', 'text', 0, 1, 'h1', 'ui_tab', 1),\
             ('ws-orphan', 'deleted_clean.draft.docx', '{}', 'html', 'html', 0, 1, 'h2', 'ui_tab', 2),\
             ('ws-orphan', 'deleted_dirty.draft.docx', '{}', 'html', 'html', 1, 2, 'h3', 'ui_tab', 3)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ed_open_tabs (workspace_id, rel_path, kind, open_index, is_active, updated_at) VALUES \
             ('ws-orphan', 'deleted_clean.draft.docx', 'doc', 0, 1, 2)",
            [],
        )
        .unwrap();
        let state = AppState {
            db: std::sync::Arc::new(std::sync::Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
            active_agent_turns: std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        };
        let listed = route_list_session_snapshots(&state).unwrap();
        let rels: Vec<&str> = listed["snapshots"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|s| s["relPath"].as_str())
            .collect();
        assert_eq!(rels, vec!["alive.md", "deleted_dirty.draft.docx"]);
        // 已清理孤儿行与对应 open_tab
        let db = state.db.lock().unwrap();
        let tab_cnt: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM ed_open_tabs WHERE workspace_id='ws-orphan' AND rel_path='deleted_clean.draft.docx'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(tab_cnt, 0);
        let _ = std::fs::remove_dir_all(&root);
    }
}
