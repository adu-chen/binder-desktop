//! Phase 2 高频写作/审稿只读工具（承接 REQ-AG-009 / REQ-CORE-007 / BR-AG-DATA-003 / BR-WS-DATA-002）：
//! 1. 增强 `search_text`（子目录/后缀过滤、大小写敏感、通配/多词模式、相邻块上下文）
//! 2. `compare_docs`（双文档块级结构化差异对比，优先读取 LogicalState）
//! 3. `read_doc_history`（只读查询 DocumentTimeline 历史版本列表与指定快照预览，绝不触发还原写入）

use crate::ag::blocks::AgentReadContext;
use crate::ipc::IpcError;
use crate::types::DocRef;
use rusqlite::Connection;
use std::path::Path;

/// 线性时间通配符匹配（`*` 匹配任意长度、`?` 匹配单字符），零回溯爆炸风险。
pub(crate) fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_p, mut star_t) = (None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_p = Some(pi);
            pi += 1;
            star_t = ti;
        } else if let Some(sp) = star_p {
            pi = sp + 1;
            star_t += 1;
            ti = star_t;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

pub(crate) fn block_matches_query(
    text: &str,
    query: &str,
    match_mode: &str,
    case_sensitive: bool,
) -> bool {
    let q = query.trim();
    if q.is_empty() {
        return false;
    }
    let (hay, needle) = if case_sensitive {
        (text.to_string(), q.to_string())
    } else {
        (text.to_lowercase(), q.to_lowercase())
    };
    match match_mode {
        "wildcard" => {
            let pat = if needle.contains('*') || needle.contains('?') {
                format!("*{needle}*")
            } else {
                format!("*{needle}*")
            };
            wildcard_match(&pat, &hay)
        }
        "any_term" => needle
            .split(|c: char| c == '|' || c.is_whitespace())
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .any(|term| hay.contains(term)),
        _ => hay.contains(&needle),
    }
}

fn clip_preview(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        let head: String = trimmed.chars().take(max_chars).collect();
        format!("{head}…")
    }
}

fn normalize_rel_prefix(root: &Path, raw: &str) -> Result<String, IpcError> {
    let trimmed = raw.trim().trim_matches('/');
    if trimmed.is_empty() || trimmed == "." {
        return Ok(String::new());
    }
    let abs = crate::workspace::resolve_in_workspace(root, trimmed)?;
    abs.strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/").trim_matches('/').to_string())
        .map_err(|_| IpcError::new("WS_PATH_OUT_OF_BOUNDS", "path_prefix 越出工作区边界", false, false))
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-QUERY-AG-AG-TOOL-102
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-003
 * term_ref: TERM-AG-002
 * boundary: in=AgentReadContextAndEnhancedSearchArgs | out=FilteredJsonSearchHitsWithOptionalContextBlocks | effect=memory | does_not=readOutsideWorkspaceOrMutateState | consumer=BR-AG-DATA-003
 */
pub(super) fn exec_enhanced_search_text(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("");
    let match_mode = args
        .get("match_mode")
        .and_then(|v| v.as_str())
        .unwrap_or("contains");
    let case_sensitive = args
        .get("case_sensitive")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let context_blocks = args
        .get("context_blocks")
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(2) as usize;
    let max_hits = args
        .get("max_hits")
        .and_then(|v| v.as_u64())
        .unwrap_or(200)
        .clamp(1, 200) as usize;
    let path_prefix = match args.get("path_prefix").and_then(|v| v.as_str()) {
        Some(raw) if !raw.trim().is_empty() => normalize_rel_prefix(ctx.root(), raw)?,
        _ => String::new(),
    };
    let extensions: Vec<String> = args
        .get("extensions")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let mut hits: Vec<serde_json::Value> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    if !query.trim().is_empty() {
        for entry in crate::workspace::listing::list_docs(ctx.root())? {
            if entry.is_dir {
                continue;
            }
            if !path_prefix.is_empty()
                && entry.rel_path != path_prefix
                && !entry.rel_path.starts_with(&format!("{path_prefix}/"))
            {
                continue;
            }
            if !extensions.is_empty() {
                let ext = entry
                    .rel_path
                    .rsplit_once('.')
                    .map(|(_, e)| e.to_ascii_lowercase())
                    .unwrap_or_default();
                if !extensions.contains(&ext) {
                    continue;
                }
            }
            let Ok(snapshot) = ctx.snapshot(&entry.rel_path) else {
                skipped.push(entry.rel_path.clone());
                continue;
            };
            let blocks = &snapshot.blocks;
            for (idx, block) in blocks.iter().enumerate() {
                if !block_matches_query(&block.text, query, match_mode, case_sensitive) {
                    continue;
                }
                let preview = clip_preview(&block.text, 160);
                let mut hit = serde_json::json!({
                    "rel_path": entry.rel_path.clone(),
                    "block_index": block.block_index,
                    "block_id": block.block_id,
                    "preview": preview,
                });
                if context_blocks > 0 {
                    let mut before: Vec<String> = blocks[..idx]
                        .iter()
                        .rev()
                        .filter(|b| !b.text.trim().is_empty())
                        .take(context_blocks)
                        .map(|b| clip_preview(&b.text, 100))
                        .collect();
                    before.reverse();
                    let after: Vec<String> = blocks[(idx + 1)..]
                        .iter()
                        .filter(|b| !b.text.trim().is_empty())
                        .take(context_blocks)
                        .map(|b| clip_preview(&b.text, 100))
                        .collect();
                    hit["before_context"] = serde_json::json!(before);
                    hit["after_context"] = serde_json::json!(after);
                }
                hits.push(hit);
                if hits.len() >= max_hits {
                    break;
                }
            }
            if hits.len() >= max_hits {
                break;
            }
        }
    }
    if !skipped.is_empty() {
        skipped.sort();
        skipped.dedup();
        hits.push(serde_json::json!({
            "partial": true,
            "skipped_resources": skipped,
        }));
    }
    Ok(serde_json::to_string(&hits).unwrap_or_else(|_| "[]".into()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum DiffOp {
    Equal(usize, usize),
    Remove(usize),
    Add(usize),
}

fn diff_block_slices(a: &[String], b: &[String]) -> Vec<DiffOp> {
    // 1. 先剥离首尾完全相同的块，大幅压缩 DP 规模。
    let mut prefix = 0usize;
    while prefix < a.len() && prefix < b.len() && a[prefix] == b[prefix] {
        prefix += 1;
    }
    let mut suffix = 0usize;
    while suffix < (a.len() - prefix)
        && suffix < (b.len() - prefix)
        && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let mid_a = &a[prefix..(a.len() - suffix)];
    let mid_b = &b[prefix..(b.len() - suffix)];

    let mut ops = Vec::with_capacity(a.len().max(b.len()));
    for i in 0..prefix {
        ops.push(DiffOp::Equal(i, i));
    }

    // 若中间差异区过大（乘积 > 400_000），退化为线性位置比对，保证 O(N) 永不超时。
    if mid_a.len().saturating_mul(mid_b.len()) > 400_000 {
        let common = mid_a.len().min(mid_b.len());
        for i in 0..common {
            if mid_a[i] == mid_b[i] {
                ops.push(DiffOp::Equal(prefix + i, prefix + i));
            } else {
                ops.push(DiffOp::Remove(prefix + i));
                ops.push(DiffOp::Add(prefix + i));
            }
        }
        for i in common..mid_a.len() {
            ops.push(DiffOp::Remove(prefix + i));
        }
        for j in common..mid_b.len() {
            ops.push(DiffOp::Add(prefix + j));
        }
    } else {
        let n = mid_a.len();
        let m = mid_b.len();
        let mut dp = vec![vec![0u32; m + 1]; n + 1];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                dp[i][j] = if mid_a[i] == mid_b[j] {
                    dp[i + 1][j + 1] + 1
                } else {
                    dp[i + 1][j].max(dp[i][j + 1])
                };
            }
        }
        let (mut i, mut j) = (0usize, 0usize);
        while i < n && j < m {
            if mid_a[i] == mid_b[j] {
                ops.push(DiffOp::Equal(prefix + i, prefix + j));
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                ops.push(DiffOp::Remove(prefix + i));
                i += 1;
            } else {
                ops.push(DiffOp::Add(prefix + j));
                j += 1;
            }
        }
        while i < n {
            ops.push(DiffOp::Remove(prefix + i));
            i += 1;
        }
        while j < m {
            ops.push(DiffOp::Add(prefix + j));
            j += 1;
        }
    }

    for k in 0..suffix {
        ops.push(DiffOp::Equal(
            a.len() - suffix + k,
            b.len() - suffix + k,
        ));
    }
    ops
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-QUERY-AG-AG-TOOL-103
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-003
 * term_ref: TERM-AG-002, TERM-CORE-002
 * boundary: in=AgentReadContextAndTwoWorkspaceDocPaths | out=StructuredBlockDiffSummaryAndHunks | effect=memory | does_not=modifyDocumentsOrReadOutsideWorkspace | consumer=BR-AG-DATA-003
 */
pub(super) fn exec_compare_docs(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let path_a = args
        .get("path_a")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "compare_docs 缺少 path_a", false, false))?;
    let path_b = args
        .get("path_b")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "compare_docs 缺少 path_b", false, false))?;
    let max_hunks = args
        .get("max_hunks")
        .and_then(|v| v.as_u64())
        .unwrap_or(40)
        .clamp(1, 80) as usize;

    let snap_a = ctx.snapshot(path_a)?;
    let snap_b = ctx.snapshot(path_b)?;

    let lines_a: Vec<String> = snap_a.blocks.iter().map(|b| b.text.clone()).collect();
    let lines_b: Vec<String> = snap_b.blocks.iter().map(|b| b.text.clone()).collect();
    let ops = diff_block_slices(&lines_a, &lines_b);

    let mut unchanged = 0usize;
    let mut added = 0usize;
    let mut removed = 0usize;
    let mut modified = 0usize;
    let mut hunks: Vec<serde_json::Value> = Vec::new();
    let mut truncated = false;

    let mut idx = 0usize;
    while idx < ops.len() {
        match ops[idx] {
            DiffOp::Equal(_, _) => {
                unchanged += 1;
                idx += 1;
            }
            DiffOp::Remove(_) => {
                let mut removes = Vec::new();
                while idx < ops.len() {
                    if let DiffOp::Remove(ai) = ops[idx] {
                        removes.push(ai);
                        idx += 1;
                    } else {
                        break;
                    }
                }
                let mut adds = Vec::new();
                while idx < ops.len() {
                    if let DiffOp::Add(bi) = ops[idx] {
                        adds.push(bi);
                        idx += 1;
                    } else {
                        break;
                    }
                }
                let paired = removes.len().min(adds.len());
                for p in 0..paired {
                    let ai = removes[p];
                    let bi = adds[p];
                    modified += 1;
                    if hunks.len() < max_hunks {
                        hunks.push(serde_json::json!({
                            "kind": "modified",
                            "block_a_index": ai,
                            "block_a_id": snap_a.blocks[ai].block_id,
                            "block_b_index": bi,
                            "block_b_id": snap_b.blocks[bi].block_id,
                            "before": clip_preview(&lines_a[ai], 360),
                            "after": clip_preview(&lines_b[bi], 360),
                        }));
                    } else {
                        truncated = true;
                    }
                }
                for &ai in &removes[paired..] {
                    removed += 1;
                    if hunks.len() < max_hunks {
                        hunks.push(serde_json::json!({
                            "kind": "removed",
                            "block_a_index": ai,
                            "block_a_id": snap_a.blocks[ai].block_id,
                            "before": clip_preview(&lines_a[ai], 360),
                        }));
                    } else {
                        truncated = true;
                    }
                }
                for &bi in &adds[paired..] {
                    added += 1;
                    if hunks.len() < max_hunks {
                        hunks.push(serde_json::json!({
                            "kind": "added",
                            "block_b_index": bi,
                            "block_b_id": snap_b.blocks[bi].block_id,
                            "after": clip_preview(&lines_b[bi], 360),
                        }));
                    } else {
                        truncated = true;
                    }
                }
            }
            DiffOp::Add(bi) => {
                added += 1;
                if hunks.len() < max_hunks {
                    hunks.push(serde_json::json!({
                        "kind": "added",
                        "block_b_index": bi,
                        "block_b_id": snap_b.blocks[bi].block_id,
                        "after": clip_preview(&lines_b[bi], 360),
                    }));
                } else {
                    truncated = true;
                }
                idx += 1;
            }
        }
    }

    let identical = added == 0 && removed == 0 && modified == 0;
    Ok(serde_json::json!({
        "path_a": snap_a.rel_path,
        "path_b": snap_b.rel_path,
        "source_a": snap_a.source,
        "source_b": snap_b.source,
        "version_a": snap_a.content_hash,
        "version_b": snap_b.content_hash,
        "identical": identical,
        "summary": {
            "added": added,
            "removed": removed,
            "modified": modified,
            "unchanged": unchanged,
        },
        "hunks": hunks,
        "truncated": truncated,
    })
    .to_string())
}

/**
 * @GOV
 * codes:    BR-WS-DATA-002-QUERY-AG-AG-TOOL-104
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-WS-DATA-002
 * term_ref: TERM-AG-002, TERM-WS-002
 * boundary: in=DbConnectionAndWorkspaceIdAndHistoryQueryArgs | out=ReadOnlyTimelineEntriesOrSnapshotPreviewJson | effect=db | does_not=restoreTimelineOrWriteDisk | consumer=BR-WS-DATA-002,BR-WS-STATE-002
 */
pub(super) fn exec_read_doc_history(
    conn: &Connection,
    workspace_id: &str,
    ws_root: &Path,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let raw_path = args
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "read_doc_history 缺少 path", false, false))?;
    let abs = crate::workspace::resolve_in_workspace(ws_root, raw_path)?;
    let rel_path = abs
        .strip_prefix(ws_root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .map_err(|_| IpcError::new("WS_PATH_OUT_OF_BOUNDS", "路径越出工作区边界", false, false))?;

    if let Some(entry_id) = args
        .get("entry_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let db_err = |e: rusqlite::Error| IpcError::new("WS_DB_ERROR", &e.to_string(), true, false);
        let (located_path, _) = crate::workspace::timeline::node_locator(conn, entry_id)
            .map_err(db_err)?
            .ok_or_else(|| IpcError::new("WS_NODE_NOT_FOUND", "时间轴节点不存在", false, false))?;
        if located_path != rel_path {
            return Err(IpcError::new(
                "AG_HISTORY_SCOPE_MISMATCH",
                "指定 entry_id 不属于目标文档，已拒绝跨文档读取",
                false,
                false,
            ));
        }
        let bytes = crate::workspace::timeline::preview_node(conn, entry_id)?;
        let max_chars = args
            .get("max_chars")
            .and_then(|v| v.as_u64())
            .unwrap_or(4_000)
            .clamp(500, 8_000) as usize;
        match String::from_utf8(bytes) {
            Ok(text) => {
                let total_chars = text.chars().count();
                let truncated = total_chars > max_chars;
                let content: String = if truncated {
                    text.chars().take(max_chars).collect()
                } else {
                    text
                };
                return Ok(serde_json::json!({
                    "rel_path": rel_path,
                    "mode": "preview",
                    "entry_id": entry_id,
                    "source": "document_timeline",
                    "data_only": true,
                    "binary_snapshot": false,
                    "total_chars": total_chars,
                    "truncated": truncated,
                    "content": content,
                })
                .to_string());
            }
            Err(err) => {
                let byte_len = err.into_bytes().len();
                return Ok(serde_json::json!({
                    "rel_path": rel_path,
                    "mode": "preview",
                    "entry_id": entry_id,
                    "source": "document_timeline",
                    "data_only": true,
                    "binary_snapshot": true,
                    "byte_len": byte_len,
                    "note": "该历史快照为二进制文档（如 .docx），当前仅提供只读元信息，不伪造纯文本正文。",
                })
                .to_string());
            }
        }
    }

    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(15)
        .clamp(1, 30) as usize;
    let doc_ref = DocRef {
        workspace_id: workspace_id.to_string(),
        rel_path: rel_path.clone(),
        doc_type: rel_path
            .rsplit_once('.')
            .map(|(_, e)| e.to_string())
            .unwrap_or_default(),
    };
    let mut entries = crate::workspace::timeline::list_timeline(conn, &doc_ref)
        .map_err(|e| IpcError::new("WS_DB_ERROR", &e.to_string(), true, false))?;
    let total_entries = entries.len();
    entries.reverse(); // 最新版本排在前面，便于审稿快速定位最近变更
    entries.truncate(limit);
    let projected: Vec<serde_json::Value> = entries
        .into_iter()
        .map(|e| {
            serde_json::json!({
                "entry_id": e.entry_id,
                "version_seq": e.version_seq,
                "label": e.label,
                "created_at": e.created_at,
            })
        })
        .collect();
    Ok(serde_json::json!({
        "rel_path": rel_path,
        "mode": "list",
        "source": "document_timeline",
        "total_entries": total_entries,
        "entries": projected,
    })
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::blocks::AgentReadContext;

    // covers: BR-AG-DATA-003
    #[test]
    fn enhanced_search_text_supports_filters_wildcard_any_term_and_context_blocks() {
        let dir = std::env::temp_dir().join(format!("ag-search-enh-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("chapters")).unwrap();
        std::fs::write(
            dir.join("chapters/ch1.md"),
            "前情提要段落\n\n这里讨论 Binder-2026 架构方案\n\n后续总结段落",
        )
        .unwrap();
        std::fs::write(dir.join("notes.txt"), "这里也有 Binder-2026 记录").unwrap();
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let out = exec_enhanced_search_text(
            &ctx,
            &serde_json::json!({
                "query": "Binder*方案",
                "match_mode": "wildcard",
                "path_prefix": "chapters",
                "extensions": ["md"],
                "case_sensitive": true,
                "context_blocks": 1
            }),
        )
        .unwrap();
        let hits: Vec<serde_json::Value> = serde_json::from_str(&out).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["rel_path"], "chapters/ch1.md");
        assert_eq!(hits[0]["before_context"][0], "前情提要段落");
        assert_eq!(hits[0]["after_context"][0], "后续总结段落");

        let any_out = exec_enhanced_search_text(
            &ctx,
            &serde_json::json!({
                "query": "不存在词|架构方案",
                "match_mode": "any_term"
            }),
        )
        .unwrap();
        let any_hits: Vec<serde_json::Value> = serde_json::from_str(&any_out).unwrap();
        assert_eq!(any_hits.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-003
    #[test]
    fn compare_docs_produces_structured_block_hunks_and_summary() {
        let dir = std::env::temp_dir().join(format!("ag-cmp-docs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v1.md"), "第一段不变\n第二段旧文案\n第三段将被删除").unwrap();
        std::fs::write(dir.join("v2.md"), "第一段不变\n第二段新文案\n第四段新增").unwrap();
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let out = exec_compare_docs(
            &ctx,
            &serde_json::json!({ "path_a": "v1.md", "path_b": "v2.md" }),
        )
        .unwrap();
        let val: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(val["identical"], false);
        assert_eq!(val["summary"]["unchanged"], 1);
        assert_eq!(val["summary"]["modified"], 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-WS-DATA-002
    #[test]
    fn read_doc_history_lists_previews_and_blocks_cross_document_entry_id() {
        let dir = std::env::temp_dir().join(format!("ag-hist-tool-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.md"), "v2").unwrap();
        std::fs::write(dir.join("b.md"), "other").unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-1', ?1, 1, 0)",
            [dir.to_string_lossy().as_ref()],
        )
        .unwrap();
        let doc_a = DocRef {
            workspace_id: "ws-1".into(),
            rel_path: "a.md".into(),
            doc_type: "md".into(),
        };
        crate::workspace::timeline::store_snapshot(&conn, "snap-1", b"hello v1").unwrap();
        let entry = crate::workspace::timeline::append_node(
            &conn,
            &doc_a,
            "save",
            "snap-1",
            Some("初稿保存"),
        )
        .unwrap();

        let list_out = exec_read_doc_history(
            &conn,
            "ws-1",
            &dir,
            &serde_json::json!({ "path": "a.md" }),
        )
        .unwrap();
        let list_json: serde_json::Value = serde_json::from_str(&list_out).unwrap();
        assert_eq!(list_json["total_entries"], 1);
        assert_eq!(list_json["entries"][0]["entry_id"], entry.entry_id);

        let prev_out = exec_read_doc_history(
            &conn,
            "ws-1",
            &dir,
            &serde_json::json!({ "path": "a.md", "entry_id": entry.entry_id }),
        )
        .unwrap();
        let prev_json: serde_json::Value = serde_json::from_str(&prev_out).unwrap();
        assert_eq!(prev_json["content"], "hello v1");

        let cross_err = exec_read_doc_history(
            &conn,
            "ws-1",
            &dir,
            &serde_json::json!({ "path": "b.md", "entry_id": entry.entry_id }),
        )
        .expect_err("跨文档 entry_id 必须被拒绝");
        assert_eq!(cross_err.code, "AG_HISTORY_SCOPE_MISMATCH");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
