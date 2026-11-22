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
        .get("replace_block")
        .and_then(|v| v.get("block_id"))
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

fn inspect_proposal_health(
    rel_path: &str,
    projections: &[crate::types::DiffProjection],
) -> Vec<String> {
    let is_plain_text_doc = rel_path.ends_with(".md")
        || rel_path.ends_with(".markdown")
        || rel_path.ends_with(".txt");
    let mut prev_heading: Option<u8> = None;
    let mut heading_skip: Option<(u8, u8)> = None;
    let mut bare_html = false;
    let mut max_long_para = 0usize;

    let mut record_heading = |level: u8| {
        if let Some(prev) = prev_heading {
            if level > prev + 1 && heading_skip.is_none() {
                heading_skip = Some((prev, level));
            }
        }
        prev_heading = Some(level);
    };

    for projection in projections {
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
                if let Some(content) = node.get("content").and_then(|v| v.as_array()) {
                    for child in content {
                        if let Some(t) = child.get("text").and_then(|v| v.as_str()) {
                            plain_buf.push_str(t);
                        }
                    }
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
                    in_fence = !in_fence;
                    continue;
                }
                if in_fence {
                    continue;
                }
                if let Some(level) = markdown_heading_level(trimmed) {
                    record_heading(level);
                    continue;
                }
                if contains_bare_html_pollution(line) {
                    bare_html = true;
                }
                let len = trimmed.chars().count();
                if len > HEALTH_LONG_PARAGRAPH_CHARS {
                    max_long_para = max_long_para.max(len);
                }
            }
        }
    }

    let mut warnings = Vec::new();
    if let Some((from, to)) = heading_skip {
        warnings.push(format!("标题层级跳级（H{from} → H{to}），建议逐级递进"));
    }
    if bare_html {
        warnings.push(
            "检测到残留裸 HTML 标签或实体（如 <p>/<div>/&nbsp;），建议改用纯文本或对应语义块"
                .to_string(),
        );
    }
    if max_long_para > 0 {
        warnings.push(format!(
            "存在超长段落（{max_long_para} 字符，超过 {HEALTH_LONG_PARAGRAPH_CHARS}），建议按主题拆分为多段"
        ));
    }
    warnings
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
        "当前已连续提交多批，建议在完成收尾后直接总结交付。"
    } else {
        "若仍有剩余章节，可在同一回合继续提交下一批。"
    };
    let health_warnings = inspect_proposal_health(rel_path, projections);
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
    }
    payload
}
