//! DOC-CONVERT · 段内最小损伤文本补丁（W1b）。
//!
//! 对标 GenOffice `text-patch.ts`：当用户仅修改段落文字、未改变段落级属性与 run 样式拓扑时，
//! 直接在原始 `<w:p>` XML 切片内定点替换 `<w:t>` 文本，100% 保留：
//! - `<w:p>` 原始属性（`w:rsidR` / `w:rsidP` / `w14:paraId` 等）
//! - 完整 `<w:pPr>`（含未建模缩进、制表位、边框、分节符等）
//! - 段内所有 `<w:bookmarkStart/End>`、`<w:proofErr>`、`<w:permStart/End>`
//! - 每个 `<w:r>` 原始 `<w:rPr>`（含未建模 `w:spacing` / `w:w` / `w:kern` / `w:lang` / `w:rStyle` / `w14:*`）

use super::blocks::{NormalizedParagraph, NormalizedRun};
use super::xml::{direct_child_elements, escape_xml_text};

fn same_paragraph_properties(a: &NormalizedParagraph, b: &NormalizedParagraph) -> bool {
    a.heading_level == b.heading_level
        && a.style_id == b.style_id
        && a.style_role == b.style_role
        && a.style_color == b.style_color
        && a.style_font_size_half_pt == b.style_font_size_half_pt
        && a.style_font_family == b.style_font_family
        && a.is_quote == b.is_quote
        && a.is_callout == b.is_callout
        && a.callout_border_color == b.callout_border_color
        && a.callout_border_styles == b.callout_border_styles
        && a.list_kind == b.list_kind
        && a.list_level == b.list_level
        && a.list_type == b.list_type
        && a.list_start == b.list_start
        && a.list_group == b.list_group
        && a.align == b.align
        && a.line_height_240 == b.line_height_240
        && a.line_rule == b.line_rule
        && a.space_before_twips == b.space_before_twips
        && a.space_after_twips == b.space_after_twips
        && a.indent_left_twips == b.indent_left_twips
        && a.indent_right_twips == b.indent_right_twips
        && a.indent_first_line_twips == b.indent_first_line_twips
        && a.shading_hex == b.shading_hex
        && a.border_bottom_color == b.border_bottom_color
        && a.keep_next == b.keep_next
        && a.keep_lines == b.keep_lines
        && a.widow_control == b.widow_control
        && a.page_break_before == b.page_break_before
}

fn same_text_run_style(a: &NormalizedRun, b: &NormalizedRun) -> bool {
    match (a, b) {
        (
            NormalizedRun::Text {
                bold: a_b,
                italic: a_i,
                underline: a_u,
                strike: a_s,
                vert_align: a_va,
                code: a_c,
                color: a_col,
                highlight: a_hl,
                font_size_half_pt: a_sz,
                font_family: a_ff,
                link_href: a_href,
                ..
            },
            NormalizedRun::Text {
                bold: b_b,
                italic: b_i,
                underline: b_u,
                strike: b_s,
                vert_align: b_va,
                code: b_c,
                color: b_col,
                highlight: b_hl,
                font_size_half_pt: b_sz,
                font_family: b_ff,
                link_href: b_href,
                ..
            },
        ) => {
            a_b == b_b
                && a_i == b_i
                && a_u == b_u
                && a_s == b_s
                && a_va == b_va
                && a_c == b_c
                && a_col == b_col
                && a_hl == b_hl
                && a_sz == b_sz
                && a_ff == b_ff
                && a_href == b_href
                && a_href.is_none()
        }
        _ => false,
    }
}

fn format_w_t_element(text: &str) -> String {
    let escaped = escape_xml_text(text);
    format!(r#"<w:t xml:space="preserve">{escaped}</w:t>"#)
}

/// 替换单个 `<w:r>` 内的文本节点：保留 `<w:r>` 开标签、`<w:rPr>` 及其他非 `<w:t>` 子节点，
/// 若 `<w:r>` 含 `<w:br>` / `<w:tab>` / `<w:drawing>` / `<w:fldChar>` / `<w:instrText>` 则拒绝原位补丁。
fn patch_single_run_xml(run_xml: &str, new_text: &str) -> Option<String> {
    let run_span = direct_child_elements(run_xml).into_iter().next()?;
    if run_span.name != "w:r" || run_span.self_closing {
        return None;
    }
    let inner = run_span.inner_xml(run_xml);
    let children = direct_child_elements(inner);
    let mut t_spans = Vec::new();
    for child in &children {
        match child.name.as_str() {
            "w:t" => t_spans.push(child),
            "w:rPr" | "w:lastRenderedPageBreak" => {}
            // 若包含换行、制表符、绘图、域指令等非纯文本内容，保守回退完整生成
            _ => return None,
        }
    }
    if t_spans.is_empty() {
        return None;
    }

    let mut new_inner = String::with_capacity(inner.len() + new_text.len());
    let mut cursor = 0usize;
    for (idx, t_span) in t_spans.iter().enumerate() {
        new_inner.push_str(&inner[cursor..t_span.open_start]);
        if idx == 0 {
            new_inner.push_str(&format_w_t_element(new_text));
        }
        // 若单个 <w:r> 内原本有多个 <w:t>，后续 <w:t> 合并到首个 <w:t> 中
        cursor = t_span.close_end;
    }
    new_inner.push_str(&inner[cursor..]);

    Some(format!(
        "{}{}{}",
        &run_xml[..run_span.inner_start],
        new_inner,
        &run_xml[run_span.inner_end..]
    ))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-211
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=originalParagraphXmlOriginalParagraphAndEditedParagraph | out=patchedParagraphXmlOrNone | consumer=patch_docx_blocks
 */
/// 尝试在原 `<w:p>` XML 上执行段内最小损伤文本补丁。
/// 返回 `None` 时调用方安全回退到 `generate_paragraph_ooxml`。
pub(super) fn try_patch_paragraph_text_in_place(
    orig_p_xml: &str,
    orig_p: &NormalizedParagraph,
    new_p: &NormalizedParagraph,
) -> Option<String> {
    if !same_paragraph_properties(orig_p, new_p) {
        return None;
    }
    if orig_p.runs.is_empty() || new_p.runs.is_empty() {
        return None;
    }
    // 仅处理纯文本 runs（不含链接、公式、图片、换行）
    let new_texts: Vec<&str> = new_p
        .runs
        .iter()
        .map(|r| match r {
            NormalizedRun::Text {
                text, link_href, ..
            } if link_href.is_none() => Some(text.as_str()),
            _ => None,
        })
        .collect::<Option<Vec<_>>>()?;

    let p_span = direct_child_elements(orig_p_xml).into_iter().next()?;
    if p_span.name != "w:p" || p_span.self_closing {
        return None;
    }
    let p_inner = p_span.inner_xml(orig_p_xml);
    let children = direct_child_elements(p_inner);

    // 确认段落中不存在超链接、域容器、SDT、修订或数学公式等复杂容器
    let mut text_run_indices: Vec<usize> = Vec::new();
    for (idx, child) in children.iter().enumerate() {
        match child.name.as_str() {
            "w:pPr"
            | "w:bookmarkStart"
            | "w:bookmarkEnd"
            | "w:proofErr"
            | "w:permStart"
            | "w:permEnd" => {}
            "w:r" => {
                let run_inner = child.inner_xml(p_inner);
                let run_children = direct_child_elements(run_inner);
                let has_t = run_children.iter().any(|c| c.name == "w:t");
                let only_safe = run_children
                    .iter()
                    .all(|c| matches!(c.name.as_str(), "w:t" | "w:rPr" | "w:lastRenderedPageBreak"));
                if !only_safe {
                    return None;
                }
                if has_t {
                    text_run_indices.push(idx);
                }
            }
            _ => return None,
        }
    }
    if text_run_indices.is_empty() {
        return None;
    }

    // 情况 A：1 对 1 run 拓扑与样式完全一致
    let replacements: Vec<String> = if orig_p.runs.len() == new_p.runs.len()
        && text_run_indices.len() == new_p.runs.len()
        && orig_p
            .runs
            .iter()
            .zip(new_p.runs.iter())
            .all(|(a, b)| same_text_run_style(a, b))
    {
        text_run_indices
            .iter()
            .zip(new_texts.iter())
            .map(|(&child_idx, &txt)| {
                patch_single_run_xml(children[child_idx].full_xml(p_inner), txt)
            })
            .collect::<Option<Vec<_>>>()?
    } else if new_p.runs.len() == 1
        && orig_p
            .runs
            .iter()
            .all(|orig_run| same_text_run_style(orig_run, &new_p.runs[0]))
    {
        // 情况 B：Word 将同一样式的句子拆成多个 <w:r>（如 rsidR 拆分），编辑器合并为 1 个 run
        let mut out = Vec::with_capacity(text_run_indices.len());
        for (pos, &child_idx) in text_run_indices.iter().enumerate() {
            let txt = if pos == 0 { new_texts[0] } else { "" };
            out.push(patch_single_run_xml(
                children[child_idx].full_xml(p_inner),
                txt,
            )?);
        }
        out
    } else {
        return None;
    };

    // 按原始字节切片精确拼接回 <w:p>，保留所有书签与非文本节点
    let mut new_inner = String::with_capacity(p_inner.len() + 64);
    let mut cursor = 0usize;
    for (&child_idx, patched_run) in text_run_indices.iter().zip(replacements.iter()) {
        let span = &children[child_idx];
        new_inner.push_str(&p_inner[cursor..span.open_start]);
        new_inner.push_str(patched_run);
        cursor = span.close_end;
    }
    new_inner.push_str(&p_inner[cursor..]);

    Some(format!(
        "{}{}{}",
        &orig_p_xml[..p_span.inner_start],
        new_inner,
        &orig_p_xml[p_span.inner_end..]
    ))
}
