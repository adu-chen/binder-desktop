//! Phase 2 本地智能资产按需只读工具（承接 BR-KB-DATA-002 / BR-TPL-DATA-001 / BR-AG-DATA-003）：
//! 1. `kb_search` — 纯本地检索当前工作区知识库存续条目（无网络上行、data-only、可溯源）
//! 2. `list_templates` — 列出当前工作区可用写作模板（workspace_id 严格隔离）
//! 3. `load_template` — 按需只读加载指定写作模板正文（不直接写盘）

use crate::ipc::IpcError;
use rusqlite::{Connection, OptionalExtension};

fn clip_text(raw: &str, max_chars: usize) -> (String, bool) {
    let total = raw.chars().count();
    if total <= max_chars {
        (raw.to_string(), false)
    } else {
        (raw.chars().take(max_chars).collect(), true)
    }
}

/**
 * @GOV
 * codes:    BR-KB-DATA-002-QUERY-AG-AG-TOOL-105
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-KB-DATA-002
 * term_ref: TERM-AG-002, TERM-KB-001
 * boundary: in=DbConnectionAndWorkspaceIdAndKbSearchArgs | out=LocalKnowledgeSearchJsonDataOnly | effect=db | does_not=sendKnowledgeOverNetworkOrMutateKb | consumer=BR-KB-DATA-002,BR-AG-DATA-003
 */
pub(super) fn exec_kb_search(
    conn: &Connection,
    workspace_id: &str,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if query.is_empty() || query.chars().count() > 200 {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "kb_search.query 必须为 1..200 字符的非空字符串",
            false,
            false,
        ));
    }
    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(8)
        .clamp(1, 20) as usize;
    let max_chars_per_entry = args
        .get("max_chars_per_entry")
        .and_then(|v| v.as_u64())
        .unwrap_or(1_000)
        .clamp(200, 3_000) as usize;

    let all = crate::kb::retrieve::retrieve(conn, workspace_id, query)
        .map_err(|e| IpcError::new("KB_DB_ERROR", &e.to_string(), true, false))?;
    let total_hits = all.len();
    let entries: Vec<serde_json::Value> = all
        .into_iter()
        .take(limit)
        .map(|item| {
            let (content, truncated) = clip_text(&item.content, max_chars_per_entry);
            serde_json::json!({
                "source_ref": item.source_ref,
                "organization": item.organization,
                "content": content,
                "truncated": truncated,
            })
        })
        .collect();
    Ok(serde_json::json!({
        "source": "knowledge_base",
        "data_only": true,
        "query": query,
        "total_hits": total_hits,
        "returned_hits": entries.len(),
        "entries": entries,
    })
    .to_string())
}

/**
 * @GOV
 * codes:    BR-TPL-DATA-001-QUERY-AG-AG-TOOL-106
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-TPL-DATA-001
 * term_ref: TERM-AG-002, TERM-TPL-001
 * boundary: in=DbConnectionAndWorkspaceId | out=WorkspaceTemplateCatalogJson | effect=db | does_not=exposeCrossWorkspaceTemplatesOrWriteDisk | consumer=BR-TPL-DATA-001,BR-AG-DATA-003
 */
pub(super) fn exec_list_templates(
    conn: &Connection,
    workspace_id: &str,
) -> Result<String, IpcError> {
    let rows = crate::tpl::template::list_templates(conn, workspace_id)
        .map_err(|e| IpcError::new("TPL_DB_ERROR", &e.to_string(), true, false))?;
    let templates: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|(template_id, template_kind)| {
            serde_json::json!({
                "template_id": template_id,
                "template_kind": template_kind,
            })
        })
        .collect();
    Ok(serde_json::json!({
        "source": "template_catalog",
        "data_only": true,
        "total": templates.len(),
        "templates": templates,
    })
    .to_string())
}

/**
 * @GOV
 * codes:    BR-TPL-DATA-001-QUERY-AG-AG-TOOL-107
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-TPL-DATA-001
 * term_ref: TERM-AG-002, TERM-TPL-001
 * boundary: in=DbConnectionAndWorkspaceIdAndTemplateId | out=ReadOnlyTemplateBodyJson | effect=db | does_not=instantiateToDiskOrReadCrossWorkspaceTemplate | consumer=BR-TPL-DATA-001,BR-AG-DATA-003
 */
pub(super) fn exec_load_template(
    conn: &Connection,
    workspace_id: &str,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let template_id = args
        .get("template_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "load_template 缺少 template_id", false, false))?;
    let max_chars = args
        .get("max_chars")
        .and_then(|v| v.as_u64())
        .unwrap_or(6_000)
        .clamp(500, 10_000) as usize;

    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT template_kind, body FROM templates WHERE template_id=?1 AND workspace_id=?2",
            (template_id, workspace_id),
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| IpcError::new("TPL_DB_ERROR", &e.to_string(), true, false))?;

    let (template_kind, body) = row.ok_or_else(|| {
        IpcError::new(
            "TPL_NOT_FOUND",
            "当前工作区未找到指定 template_id 的写作模板",
            false,
            false,
        )
    })?;
    let total_chars = body.chars().count();
    let (content, truncated) = clip_text(&body, max_chars);
    Ok(serde_json::json!({
        "source": "template_catalog",
        "data_only": true,
        "template_id": template_id,
        "template_kind": template_kind,
        "total_chars": total_chars,
        "truncated": truncated,
        "body": content,
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-a', '/a', 1, 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-b', '/b', 0, 0)",
            [],
        )
        .unwrap();
        conn
    }

    // covers: BR-KB-DATA-002
    #[test]
    fn kb_search_returns_scoped_local_hits_only() {
        let conn = setup_db();
        crate::kb::store::ingest(&conn, "ws-a", "Binder 写作规范：先列提纲再成稿", "guide.md", None)
            .unwrap();
        crate::kb::store::ingest(&conn, "ws-b", "跨工作区 Binder 机密资料", "secret.md", None)
            .unwrap();

        let out = exec_kb_search(&conn, "ws-a", &serde_json::json!({ "query": "Binder" })).unwrap();
        let val: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(val["source"], "knowledge_base");
        assert_eq!(val["data_only"], true);
        assert_eq!(val["total_hits"], 1);
        assert_eq!(val["entries"][0]["source_ref"], "guide.md");
    }

    // covers: BR-TPL-DATA-001
    #[test]
    fn list_and_load_template_enforce_workspace_isolation() {
        let conn = setup_db();
        let tid_prd = crate::tpl::template::create_template(
            &conn,
            "ws-a",
            "prd",
            "# {{title}}\n## 背景",
            None,
        )
        .unwrap();
        let tid_other =
            crate::tpl::template::create_template(&conn, "ws-b", "note", "other", None).unwrap();

        let list_out = exec_list_templates(&conn, "ws-a").unwrap();
        let list_val: serde_json::Value = serde_json::from_str(&list_out).unwrap();
        assert_eq!(list_val["total"], 1);
        assert_eq!(list_val["templates"][0]["template_id"], tid_prd);

        let load_out =
            exec_load_template(&conn, "ws-a", &serde_json::json!({ "template_id": tid_prd }))
                .unwrap();
        let load_val: serde_json::Value = serde_json::from_str(&load_out).unwrap();
        assert!(load_val["body"].as_str().unwrap().contains("## 背景"));

        let err = exec_load_template(
            &conn,
            "ws-a",
            &serde_json::json!({ "template_id": tid_other }),
        )
        .expect_err("跨工作区模板必须拒绝读取");
        assert_eq!(err.code, "TPL_NOT_FOUND");
    }
}
