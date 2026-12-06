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
        // 契约一（S2）：DOCX UDE 回执（含 staged.nextRevision / staged.postEditContentHash）
        // 统一以 UDE 的 docRevision + doc-v1-* postEditContentHash 作为 next_base，
        // 严禁回灌 1.0 edStore 的 sessionVersion / 裸 HTML contentHash 导致版本与哈希双轨割裂。
        if let Some((doc_rev, doc_hash)) = obj
            .get("staged")
            .and_then(|v| v.as_object())
            .and_then(|staged| {
                let ude_rev = staged
                    .get("nextRevision")
                    .or_else(|| staged.get("docRevision"))
                    .and_then(|v| v.as_u64())?;
                let ude_hash = staged
                    .get("postEditContentHash")
                    .or_else(|| staged.get("contentHash"))
                    .and_then(|v| v.as_str())
                    .filter(|h| !h.is_empty())
                    .map(ToString::to_string)?;
                Some((ude_rev, ude_hash))
            })
        {
            obj.insert(
                "next_base".to_string(),
                serde_json::json!({
                    "docRevision": doc_rev,
                    "contentHash": doc_hash,
                }),
            );
            if let Some(summary) = obj.get("summary").and_then(|v| v.as_str()) {
                let updated = format!(
                    "{summary} 最新 base: docRevision={doc_rev}, contentHash={doc_hash}。"
                );
                obj.insert("summary".to_string(), serde_json::Value::String(updated));
            }
            return true;
        }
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
#[serde(rename_all = "camelCase")]
pub(crate) struct HostDiagnosticV1 {
    pub code: String,
    pub severity: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    pub message: String,
    pub auto_fixable: bool,
}

pub(crate) fn host_diagnostics_error_hint(diagnostics: &[HostDiagnosticV1]) -> Option<String> {
    let err_count = diagnostics.iter().filter(|d| d.severity == "error").count();
    if err_count > 0 {
        Some(format!(
            "检测到 {err_count} 处结构/公式硬伤，请优先修正后再交付。"
        ))
    } else {
        None
    }
}

pub(crate) fn emit_host_diagnostics_telemetry(tool_name: &str, diagnostics: &[HostDiagnosticV1]) {
    if !super::dev_log::track_a_enabled() || diagnostics.is_empty() {
        return;
    }
    let err_count = diagnostics.iter().filter(|d| d.severity == "error").count();
    let warn_count = diagnostics.len().saturating_sub(err_count);
    super::dev_log::emit(
        "AG_TOOL",
        if err_count > 0 { "WARN" } else { "INFO" },
        None,
        None,
        None,
        "tool.host_diagnostics",
        &format!(
            "tool={tool_name} total={} err={err_count} warn={warn_count}",
            diagnostics.len()
        ),
        None,
        Some(serde_json::json!({
            "toolName": tool_name,
            "hostDiagnosticsCount": diagnostics.len(),
            "hostDiagnosticsErrorCount": err_count,
            "hostDiagnosticsWarnCount": warn_count,
        })),
    );
}

/// M2-WP2.3 · 对 `slide_ops`（PPTX）参数执行确定性轻量体检（页码越界 / 坐标负值 / 单块文本严重超载）。
pub(crate) fn inspect_slide_ops_diagnostics(params: &serde_json::Value) -> Vec<HostDiagnosticV1> {
    let mut diagnostics = Vec::new();
    let Some(ops) = params.get("ops").and_then(|v| v.as_array()) else {
        return diagnostics;
    };
    for (idx, op) in ops.iter().enumerate() {
        if let Some(page) = op.get("page").and_then(|v| v.as_i64()) {
            if page <= 0 {
                diagnostics.push(HostDiagnosticV1 {
                    code: "PPTX_INVALID_PAGE".to_string(),
                    severity: "error",
                    location: Some(format!("ops[{idx}]")),
                    message: format!("页码 page={page} 非法（PPTX 页码从 1 起算）"),
                    auto_fixable: true,
                });
            }
        }
        for coord in ["x", "y", "w", "h", "left", "top", "width", "height"] {
            if let Some(val) = op.get(coord).and_then(|v| v.as_f64()) {
                if val < 0.0 {
                    diagnostics.push(HostDiagnosticV1 {
                        code: "PPTX_NEGATIVE_COORD".to_string(),
                        severity: "warning",
                        location: Some(format!("ops[{idx}].{coord}")),
                        message: format!("元素几何坐标 {coord}={val} 为负值，可能越出幻灯片画布"),
                        auto_fixable: true,
                    });
                    break;
                }
            }
        }
        let text_len = op
            .get("text")
            .or_else(|| op.get("newText"))
            .or_else(|| op.get("content"))
            .and_then(|v| v.as_str())
            .map(|s| s.chars().count())
            .unwrap_or(0);
        if text_len > 600 {
            diagnostics.push(HostDiagnosticV1 {
                code: "PPTX_TEXT_OVERLOAD".to_string(),
                severity: "warning",
                location: Some(format!("ops[{idx}]")),
                message: format!(
                    "单元素文本长达 {text_len} 字符（建议单页/单框精炼在 600 字以内以防溢出）"
                ),
                auto_fixable: true,
            });
        }
    }
    diagnostics
}

/// 将 `slide_ops` 诊断规范注入到工具回执 JSON（保留原字段，统一补齐 `hostDiagnostics[]`）。
pub(crate) fn attach_slide_ops_host_diagnostics(
    params: &serde_json::Value,
    payload_json: &str,
) -> String {
    let diagnostics = inspect_slide_ops_diagnostics(params);
    emit_host_diagnostics_telemetry("propose_edit:slide_ops", &diagnostics);
    let Ok(mut val) = serde_json::from_str::<serde_json::Value>(payload_json) else {
        return payload_json.to_string();
    };
    if let Some(obj) = val.as_object_mut() {
        obj.insert("hostDiagnostics".to_string(), serde_json::json!(diagnostics));
        if let Some(hint) = host_diagnostics_error_hint(&diagnostics) {
            obj.insert("diagnosticHint".to_string(), serde_json::Value::String(hint));
        }
    }
    serde_json::to_string(&val).unwrap_or_else(|_| payload_json.to_string())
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
            code: "heading_level_skip".to_string(),
            severity: "warning",
            location: Some(rel_path.to_string()),
            message: format!("标题层级跳级（H{from} → H{to}），建议逐级递进"),
            auto_fixable: true,
        });
    }
    if bare_html {
        diagnostics.push(HostDiagnosticV1 {
            code: "bare_html_pollution".to_string(),
            severity: "warning",
            location: Some(rel_path.to_string()),
            message: "检测到残留裸 HTML 标签或实体（如 <p>/<div>/&nbsp;），建议改用纯文本或对应语义块"
                .to_string(),
            auto_fixable: true,
        });
    }
    if max_long_para > 0 {
        diagnostics.push(HostDiagnosticV1 {
            code: "oversized_paragraph".to_string(),
            severity: "warning",
            location: Some(rel_path.to_string()),
            message: format!(
                "存在超长段落（{max_long_para} 字符，超过 {HEALTH_LONG_PARAGRAPH_CHARS}），建议按主题拆分为多段"
            ),
            auto_fixable: true,
        });
    }
    if has_orphan_trailing_heading {
        diagnostics.push(HostDiagnosticV1 {
            code: "orphan_trailing_heading".to_string(),
            severity: "warning",
            location: Some(rel_path.to_string()),
            message: "批次末尾存在悬空标题（无后续正文），建议补充正文或调整分批边界".to_string(),
            auto_fixable: true,
        });
    }
    if has_empty_heading || has_excessive_empty_blocks {
        diagnostics.push(HostDiagnosticV1 {
            code: "empty_text_block".to_string(),
            severity: "warning",
            location: Some(rel_path.to_string()),
            message: "检测到空白标题或连续多个空段落，建议清理多余空块".to_string(),
            auto_fixable: true,
        });
    }
    if unclosed_markdown_fence {
        diagnostics.push(HostDiagnosticV1 {
            code: "unclosed_markdown_fence".to_string(),
            severity: "error",
            location: Some(rel_path.to_string()),
            message: "Markdown 代码围栏（```/~~~）未闭合，建议补全结束围栏".to_string(),
            auto_fixable: true,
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
        Some(anchor) => format!(" next_anchor_block_id={anchor}。"),
        None => String::new(),
    };
    let pacing_guidance = if pacing_hint == "wrap_up" {
        "已连续多批，完成后可收尾。"
    } else {
        ""
    };
    let host_diagnostics = inspect_proposal_diagnostics(rel_path, projections);
    emit_host_diagnostics_telemetry("propose_edit", &host_diagnostics);
    let health_warnings: Vec<String> = host_diagnostics.iter().map(|d| d.message.clone()).collect();
    let error_hint = host_diagnostics_error_hint(&host_diagnostics);
    let health_guidance = match (&error_hint, health_warnings.is_empty()) {
        (Some(hint), _) => format!(" {hint}（详情：{}）", health_warnings.join("；")),
        (None, false) => format!(" 自检提醒：{}。", health_warnings.join("；")),
        (None, true) => String::new(),
    };
    let mut payload = serde_json::json!({
        "summary": format!("第 {batch_index} 批已生成 {group_count} 张建议卡（{proposal_batch_id}）。{anchor_guidance}{pacing_guidance}{health_guidance}"),
        "proposal_batch_id": proposal_batch_id,
        "batch_index": batch_index,
        "diff_ids": diff_ids,
        "rel_path": rel_path,
        "created_block_ids": created_block_ids,
        "next_anchor_block_id": next_anchor_block_id,
        "pacing_hint": pacing_hint,
        "projections": projections,
        "preview_checkpoint_required": preview_checkpoint_required,
        "hostDiagnostics": host_diagnostics,
    });
    if !health_warnings.is_empty() {
        payload["health_warnings"] = serde_json::json!(health_warnings);
        payload["host_diagnostics"] = serde_json::json!(host_diagnostics);
    }
    if let Some(hint) = error_hint {
        payload["diagnosticHint"] = serde_json::Value::String(hint);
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
        let codes: Vec<&str> = diags.iter().map(|d| d.code.as_str()).collect();
        assert!(codes.contains(&"orphan_trailing_heading"));
        assert!(codes.contains(&"unclosed_markdown_fence"));
        assert!(host_diagnostics_error_hint(&diags).is_some());

        let slide_diags = inspect_slide_ops_diagnostics(&serde_json::json!({
            "operation": "slide_ops",
            "ops": [
                { "kind": "add_text", "page": 0, "x": -1.0, "text": "x".repeat(650) }
            ]
        }));
        assert!(slide_diags.iter().any(|d| d.code == "PPTX_INVALID_PAGE" && d.severity == "error"));
        assert!(slide_diags.iter().any(|d| d.code == "PPTX_NEGATIVE_COORD"));
        assert!(slide_diags.iter().any(|d| d.code == "PPTX_TEXT_OVERLOAD"));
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
        let codes: Vec<&str> = diags.iter().map(|d| d.code.as_str()).collect();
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

    // covers: BR-AG-DATA-012
    #[test]
    fn patch_tool_result_next_base_preserves_docx_ude_revision_and_falls_back_for_legacy() {
        let ude_inner = serde_json::json!({
            "ok": true,
            "summary": "已暂存 2 项 UDE 修改。",
            "staged": {
                "nextRevision": 7,
                "postEditContentHash": "doc-v1-abc123"
            }
        });
        let mut ude_msg = serde_json::json!({
            "role": "tool",
            "tool_call_id": "call-ude",
            "content": serde_json::json!({
                "toolResult": ude_inner.to_string()
            })
            .to_string()
        });
        assert!(patch_tool_result_next_base(
            &mut ude_msg,
            "call-ude",
            99,
            "legacy-html-hash"
        ));
        let ude_wrapper: serde_json::Value =
            serde_json::from_str(ude_msg["content"].as_str().unwrap()).unwrap();
        let ude_patched: serde_json::Value =
            serde_json::from_str(ude_wrapper["toolResult"].as_str().unwrap()).unwrap();
        assert_eq!(ude_patched["next_base"]["docRevision"], 7);
        assert_eq!(ude_patched["next_base"]["contentHash"], "doc-v1-abc123");
        assert!(ude_patched["next_base"].get("sessionVersion").is_none());
        assert!(ude_patched["summary"]
            .as_str()
            .unwrap()
            .contains("docRevision=7, contentHash=doc-v1-abc123"));

        let legacy_inner = serde_json::json!({
            "summary": "第 1 批已生成 1 张建议卡。"
        });
        let mut legacy_msg = serde_json::json!({
            "role": "tool",
            "tool_call_id": "call-legacy",
            "content": serde_json::json!({
                "toolResult": legacy_inner
            })
            .to_string()
        });
        assert!(patch_tool_result_next_base(
            &mut legacy_msg,
            "call-legacy",
            12,
            "h-12"
        ));
        let legacy_wrapper: serde_json::Value =
            serde_json::from_str(legacy_msg["content"].as_str().unwrap()).unwrap();
        assert_eq!(legacy_wrapper["toolResult"]["next_base"]["sessionVersion"], 12);
        assert_eq!(legacy_wrapper["toolResult"]["next_base"]["contentHash"], "h-12");
    }
}
