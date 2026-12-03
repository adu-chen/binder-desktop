//! AgentTurn 编辑提案结果投影、新建块锚点提取、健康度自检与最新 base 回写。

pub(super) fn patch_tool_result_next_base(
    message: &mut serde_json::Value,
    tool_call_id: &str,
    version: u64,
    hash: &str,
) -> bool {
    if message.get("role").and_then(|v| v.as_str()) != Some("tool")
        || message.get("tool_call_id").and_then(|v| v.as_str()) != Some(tool_call_id)
    {
        return false;
    }
    let Some(content_str) = message.get("content").and_then(|v| v.as_str()) else {
        return false;
    };
    let Ok(mut wrapper) = serde_json::from_str::<serde_json::Value>(content_str) else {
        return false;
    };
    let apply_patch = |inner: &mut serde_json::Value| -> bool {
        let Some(obj) = inner.as_object_mut() else {
            return false;
        };
        obj.insert(
            "next_base".to_string(),
            serde_json::json!({
                "sessionVersion": version,
                "contentHash": hash,
            }),
        );
        if let Some(summary) = obj.get("summary").and_then(|v| v.as_str()) {
            let updated =
                format!("{summary} 最新 base: sessionVersion={version}, contentHash={hash}。");
            obj.insert("summary".to_string(), serde_json::Value::String(updated));
        }
        true
    };
    let updated = match wrapper.get_mut("toolResult") {
        Some(inner @ serde_json::Value::Object(_)) => apply_patch(inner),
        Some(serde_json::Value::String(tool_res_str)) => {
            if let Ok(mut inner) = serde_json::from_str::<serde_json::Value>(tool_res_str) {
                if apply_patch(&mut inner) {
                    wrapper["toolResult"] = serde_json::Value::String(inner.to_string());
                    true
                } else {
                    false
                }
            } else {
                false
            }
        }
        _ => false,
    };
    if updated {
        message["content"] = serde_json::Value::String(wrapper.to_string());
    }
    updated
}

/**
 * @GOV
 * codes:    BR-AG-DATA-012-DATA-AG-AG-TOOL-063
 * type:     DATA
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-012
 * boundary: in=ProposalBatchIdRelPathDiffProjectionsAndPreviewCheckpointOutcome | out=PendingReviewToolResultProjection | does_not=claimEditorPreviewAcceptanceOrDiskPersistence
 */
/// 从 block_ops 提案中提取本次新建块的稳定 id（插入/追加操作的 afterNode.attrs.blockId）。
pub(super) fn created_block_ids(projections: &[crate::types::DiffProjection]) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for projection in projections {
        let Some(operations) = projection
            .block_ops
            .as_ref()
            .and_then(|payload| payload.get("operations"))
            .and_then(serde_json::Value::as_array)
        else {
            continue;
        };
        for operation in operations {
            let op = operation
                .get("op")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("");
            if !matches!(op, "insert_before" | "insert_after" | "append") {
                continue;
            }
            if let Some(block_id) = operation
                .pointer("/afterNode/attrs/blockId")
                .and_then(serde_json::Value::as_str)
            {
                if !ids.iter().any(|existing| existing == block_id) {
                    ids.push(block_id.to_string());
                }
            }
        }
    }
    ids
}

pub(super) fn extract_last_proposal_anchor(
    params: &serde_json::Value,
    created_block_ids: &[String],
) -> Option<String> {
    if let Some(last) = created_block_ids.last() {
        if !last.trim().is_empty() {
            return Some(last.clone());
        }
    }
    if let Some(ops) = params
        .get("operations")
        .or_else(|| params.get("block_ops"))
        .and_then(|v| v.as_array())
    {
        for op in ops.iter().rev() {
            if let Some(id) = op
                .get("blockId")
                .or_else(|| op.get("block_id"))
                .or_else(|| op.get("anchor_block_id"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                return Some(id.to_string());
            }
        }
    }
    params
        .get("block_id")
        .or_else(|| params.get("replace_block").and_then(|v| v.get("block_id")))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn batch_pacing_hint(batch_index: u32) -> &'static str {
    if batch_index <= 3 {
        "continue"
    } else if batch_index <= 7 {
        "continue_or_conclude"
    } else {
        "wrap_up"
    }
}

const HEALTH_LONG_PARAGRAPH_CHARS: usize = 400;

fn contains_bare_html_pollution(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("&nbsp;")
        || [
            "<p>", "</p>", "<p ", "<div", "</div>", "<span", "</span>", "<br>", "<br/>", "<br />",
        ]
        .iter()
        .any(|needle| lower.contains(needle))
}

fn markdown_heading_level(line: &str) -> Option<u8> {
    let trimmed = line.trim_start();
    let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
    if (1..=6).contains(&hashes) && trimmed[hashes..].starts_with(' ') {
        u8::try_from(hashes).ok()
    } else {
        None
    }
}

#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
pub(super) struct HostDiagnosticV1 {
    pub code: &'static str,
    pub severity: &'static str,
    pub message: String,
}

fn collect_node_plain_text(node: &serde_json::Value, out: &mut String) {
    if let Some(t) = node.get("text").and_then(|v| v.as_str()) {
        out.push_str(t);
    }
    if let Some(children) = node.get("content").and_then(|v| v.as_array()) {
        for child in children {
            collect_node_plain_text(child, out);
        }
    }
}

fn inspect_proposal_diagnostics(
    rel_path: &str,
    projections: &[crate::types::DiffProjection],
) -> Vec<HostDiagnosticV1> {
    let lower_rel = rel_path.to_ascii_lowercase();
    let is_plain_text_doc = lower_rel.ends_with(".md")
        || lower_rel.ends_with(".markdown")
        || lower_rel.ends_with(".txt");
    let mut prev_heading: Option<u8> = None;
    let mut heading_skip: Option<(u8, u8)> = None;
    let mut bare_html = false;
    let mut max_long_para = 0usize;
    let mut has_orphan_trailing_heading = false;
    let mut has_excessive_empty_blocks = false;
    let mut has_empty_heading = false;
    let mut unclosed_markdown_fence = false;

    let mut record_heading = |level: u8| {
        if let Some(prev) = prev_heading {
            if level > prev + 1 && heading_skip.is_none() {
                heading_skip = Some((prev, level));
            }
        }
        prev_heading = Some(level);
    };

    for projection in projections {
        // 每张 projection 独立检查末尾悬空标题与连续空块，避免跨不连续局部编辑（如单独改写一个标题）误报。
        let mut proj_nodes = 0usize;
        let mut proj_last_is_heading = false;
        let mut consecutive_empty_blocks = 0usize;

        if let Some(ops) = projection
            .block_ops
            .as_ref()
            .and_then(|v| v.get("operations"))
            .and_then(|v| v.as_array())
        {
            for op in ops {
                let Some(node) = op.get("afterNode").or_else(|| op.get("node")) else {
                    continue;
                };
                let node_type = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
                proj_nodes += 1;
                proj_last_is_heading = node_type == "heading";
                if node_type == "heading" {
                    if let Some(level) = node
                        .pointer("/attrs/level")
                        .and_then(|v| v.as_u64())
                        .and_then(|n| u8::try_from(n).ok())
                    {
                        record_heading(level);
                    }
                }
                let mut plain_buf = String::new();
                collect_node_plain_text(node, &mut plain_buf);
                let is_empty_text_node = plain_buf.trim().is_empty()
                    && matches!(node_type, "heading" | "paragraph");
                if is_empty_text_node {
                    if node_type == "heading" {
                        has_empty_heading = true;
                    } else if node_type == "paragraph" {
                        consecutive_empty_blocks += 1;
                        if consecutive_empty_blocks >= 3 {
                            has_excessive_empty_blocks = true;
                        }
                    }
                } else {
                    consecutive_empty_blocks = 0;
                }
                if contains_bare_html_pollution(&plain_buf) {
                    bare_html = true;
                }
                if node_type == "paragraph" {
                    let len = plain_buf.chars().count();
                    if len > HEALTH_LONG_PARAGRAPH_CHARS {
                        max_long_para = max_long_para.max(len);
                    }
                }
            }
        }

        if projection.block_ops.is_none() && is_plain_text_doc {
            let mut in_fence = false;
            for line in projection.after_text.lines() {
                let trimmed = line.trim_start();
                if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
                    if in_fence {
                        // 正常闭合的代码围栏本身即为有效正文块，清除前置标题的悬空标记。
                        proj_nodes += 1;
                        proj_last_is_heading = false;
                    }
                    in_fence = !in_fence;
                    continue;
                }
                if in_fence {
                    continue;
                }
                if let Some(level) = markdown_heading_level(trimmed) {
                    proj_nodes += 1;
                    proj_last_is_heading = true;
                    record_heading(level);
                    continue;
                }
                if !trimmed.is_empty() {
                    proj_nodes += 1;
                    proj_last_is_heading = false;
                }
                if contains_bare_html_pollution(line) {
                    bare_html = true;
                }
                let len = trimmed.chars().count();
                if len > HEALTH_LONG_PARAGRAPH_CHARS {
                    max_long_para = max_long_para.max(len);
                }
            }
            if in_fence {
                unclosed_markdown_fence = true;
            }
        }

        if proj_nodes >= 2 && proj_last_is_heading {
            has_orphan_trailing_heading = true;
        }
    }

    let mut diagnostics = Vec::new();
    if let Some((from, to)) = heading_skip {
        diagnostics.push(HostDiagnosticV1 {
            code: "heading_level_skip",
            severity: "warning",
            message: format!("标题层级跳级（H{from} → H{to}），建议逐级递进"),
        });
    }
    if bare_html {
        diagnostics.push(HostDiagnosticV1 {
            code: "bare_html_pollution",
            severity: "warning",
            message: "检测到残留裸 HTML 标签或实体（如 <p>/<div>/&nbsp;），建议改用纯文本或对应语义块"
                .to_string(),
        });
    }
    if max_long_para > 0 {
        diagnostics.push(HostDiagnosticV1 {
            code: "oversized_paragraph",
            severity: "warning",
            message: format!(
                "存在超长段落（{max_long_para} 字符，超过 {HEALTH_LONG_PARAGRAPH_CHARS}），建议按主题拆分为多段"
            ),
        });
    }
    if has_orphan_trailing_heading {
        diagnostics.push(HostDiagnosticV1 {
            code: "orphan_trailing_heading",
            severity: "warning",
            message: "批次末尾存在悬空标题（无后续正文），建议补充正文或调整分批边界".to_string(),
        });
    }
    if has_empty_heading || has_excessive_empty_blocks {
        diagnostics.push(HostDiagnosticV1 {
            code: "empty_text_block",
            severity: "warning",
            message: "检测到空白标题或连续多个空段落，建议清理多余空块".to_string(),
        });
    }
    if unclosed_markdown_fence {
        diagnostics.push(HostDiagnosticV1 {
            code: "unclosed_markdown_fence",
            severity: "error",
            message: "Markdown 代码围栏（```/~~~）未闭合，建议补全结束围栏".to_string(),
        });
    }
    diagnostics
}

pub(super) fn proposal_result_projection(
    proposal_batch_id: &str,
    rel_path: &str,
    projections: &[crate::types::DiffProjection],
    preview_checkpoint_required: bool,
    batch_index: u32,
    fallback_anchor: Option<&str>,
) -> serde_json::Value {
    let group_count = u32::try_from(projections.len()).unwrap_or(u32::MAX);
    let diff_ids = projections
        .iter()
        .map(|projection| projection.diff_id.clone())
        .collect::<Vec<_>>();
    let created_block_ids = created_block_ids(projections);
    let next_anchor_block_id = created_block_ids
        .last()
        .cloned()
        .or_else(|| fallback_anchor.map(str::to_string));
    let pacing_hint = batch_pacing_hint(batch_index);
    let anchor_guidance = match next_anchor_block_id.as_deref() {
        Some(anchor) => format!(
            "断点锚点 next_anchor_block_id={anchor}：若需继续下一批，请以 {anchor} 作为 insert_after 锚点并直接使用 currentDocument 最新 base。"
        ),
        None => "若需继续下一批，请直接使用 currentDocument 最新 base。".to_string(),
    };
    let pacing_guidance = if pacing_hint == "wrap_up" {
        "当前已连续提交多批，完成收尾后直接自然告知结果即可。"
    } else {
        "DiffCard 裁决由用户异步处理，不阻断任务推进；若本轮任务仍有未完成步骤（如补充样式/标红/后续章节），请直接在下一轮继续调用工具完成，切勿停下来等待用户先确认或接受预览。"
    };
    let host_diagnostics = inspect_proposal_diagnostics(rel_path, projections);
    let health_warnings: Vec<String> = host_diagnostics.iter().map(|d| d.message.clone()).collect();
    let health_guidance = if health_warnings.is_empty() {
        String::new()
    } else {
        format!(" 健康度自检提醒：{}。", health_warnings.join("；"))
    };
    let mut payload = serde_json::json!({
        "summary": format!("第 {batch_index} 批已生成 {group_count} 张建议卡（proposal_batch_id={proposal_batch_id}）。{anchor_guidance}{pacing_guidance}{health_guidance}"),
        "proposal_batch_id": proposal_batch_id,
        "batch_index": batch_index,
        "diff_ids": diff_ids,
        "rel_path": rel_path,
        "created_block_ids": created_block_ids,
        "next_anchor_block_id": next_anchor_block_id,
        "pacing_hint": pacing_hint,
        "projections": projections,
        "preview_checkpoint_required": preview_checkpoint_required,
    });
    if !health_warnings.is_empty() {
        payload["health_warnings"] = serde_json::json!(health_warnings);
        payload["host_diagnostics"] = serde_json::json!(host_diagnostics);
    }
    payload
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_diagnostics_detects_orphan_heading_unclosed_fence_and_empty_blocks() {
        let md_proj = crate::types::DiffProjection {
            diff_id: "d-1".to_string(),
            rel_path: "notes/draft.md".to_string(),
            patch_kind: "replace_document".to_string(),
            block_id: None,
            block_index: None,
            before_text: String::new(),
            after_text: "# 一级标题\n正文段落\n## 悬空二级标题\n```rust\nfn main() {}".to_string(),
            location_label: "全文".to_string(),
            draft_mode: "active_editor".to_string(),
            snapshot_source: "active_editor".to_string(),
            base_session_version: None,
            base_content_hash: None,
            style_ops: None,
            block_ops: None,
            table_ops: None,
            image_ops: None,
            proposal_batch_id: "b-1".to_string(),
            group_index: 0,
            group_count: 1,
            preview_checkpoint_required: false,
            cross_doc: None,
        };
        let diags = inspect_proposal_diagnostics("notes/draft.md", &[md_proj]);
        let codes: Vec<&str> = diags.iter().map(|d| d.code).collect();
        assert!(codes.contains(&"orphan_trailing_heading"));
        assert!(codes.contains(&"unclosed_markdown_fence"));
    }

    #[test]
    fn host_diagnostics_does_not_flag_closed_fence_or_disjoint_heading_edit_as_orphan() {
        let closed_md = crate::types::DiffProjection {
            diff_id: "d-closed".to_string(),
            rel_path: "notes/guide.md".to_string(),
            patch_kind: "replace_document".to_string(),
            block_id: None,
            block_index: None,
            before_text: String::new(),
            after_text: "# 指南\n正文说明\n## 示例\n```rust\nfn main() {}\n```".to_string(),
            location_label: "全文".to_string(),
            draft_mode: "active_editor".to_string(),
            snapshot_source: "active_editor".to_string(),
            base_session_version: None,
            base_content_hash: None,
            style_ops: None,
            block_ops: None,
            table_ops: None,
            image_ops: None,
            proposal_batch_id: "b-closed".to_string(),
            group_index: 0,
            group_count: 1,
            preview_checkpoint_required: false,
            cross_doc: None,
        };
        let diags = inspect_proposal_diagnostics("notes/guide.md", &[closed_md]);
        let codes: Vec<&str> = diags.iter().map(|d| d.code).collect();
        assert!(!codes.contains(&"orphan_trailing_heading"));
        assert!(!codes.contains(&"unclosed_markdown_fence"));

        let para_edit = crate::types::DiffProjection {
            diff_id: "d-p".to_string(),
            rel_path: "docs/report.docx".to_string(),
            patch_kind: "block_ops".to_string(),
            block_id: Some("b_p1".to_string()),
            block_index: Some(0),
            before_text: "旧段".to_string(),
            after_text: "新段".to_string(),
            location_label: "第 1 段".to_string(),
            draft_mode: "active_editor".to_string(),
            snapshot_source: "active_editor".to_string(),
            base_session_version: None,
            base_content_hash: None,
            style_ops: None,
            block_ops: Some(serde_json::json!({
                "operations": [{
                    "kind": "replace_node",
                    "afterNode": { "type": "paragraph", "content": [{ "type": "text", "text": "新段" }] }
                }]
            })),
            table_ops: None,
            image_ops: None,
            proposal_batch_id: "b-disjoint".to_string(),
            group_index: 0,
            group_count: 2,
            preview_checkpoint_required: false,
            cross_doc: None,
        };
        let heading_edit = crate::types::DiffProjection {
            diff_id: "d-h".to_string(),
            rel_path: "docs/report.docx".to_string(),
            patch_kind: "block_ops".to_string(),
            block_id: Some("b_h2".to_string()),
            block_index: Some(5),
            before_text: "旧标题".to_string(),
            after_text: "新标题".to_string(),
            location_label: "第 6 段".to_string(),
            draft_mode: "active_editor".to_string(),
            snapshot_source: "active_editor".to_string(),
            base_session_version: None,
            base_content_hash: None,
            style_ops: None,
            block_ops: Some(serde_json::json!({
                "operations": [{
                    "kind": "replace_node",
                    "afterNode": { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "新标题" }] }
                }]
            })),
            table_ops: None,
            image_ops: None,
            proposal_batch_id: "b-disjoint".to_string(),
            group_index: 1,
            group_count: 2,
            preview_checkpoint_required: false,
            cross_doc: None,
        };
        let disjoint_diags = inspect_proposal_diagnostics("docs/report.docx", &[para_edit, heading_edit]);
        assert!(
            !disjoint_diags.iter().any(|d| d.code == "orphan_trailing_heading"),
            "disjoint single-heading edit should not be flagged as orphan_trailing_heading"
        );
    }
}
