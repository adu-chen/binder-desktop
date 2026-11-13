//! DOC-CONVERT · 正文切片、复杂对象识别与列表/容器装配。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::convert_fail;
use super::styles::{ListKind, ListPresentation};
use super::xml::direct_child_elements;
use crate::doc::docx_cell_shading::CellShadingRecovery;
use crate::doc::docx_color::ColorRecovery;
use crate::ipc::IpcError;

#[derive(Debug, Clone)]
pub(super) struct RawBodyElement {
    pub(super) docx_index: usize,
    pub(super) name: String,
    pub(super) raw_xml: String,
    pub(super) leading_markers: String,
    pub(super) trailing_markers: String,
}

impl RawBodyElement {
    pub(super) fn full_slice_with_markers(&self) -> String {
        if self.leading_markers.is_empty() && self.trailing_markers.is_empty() {
            self.raw_xml.clone()
        } else {
            format!(
                "{}{}{}",
                self.leading_markers, self.raw_xml, self.trailing_markers
            )
        }
    }
}

#[derive(Debug, Clone)]
pub(super) enum RenderedTopBlock {
    Normal(String),
    ListItem {
        kind: ListKind,
        level: u8,
        num_id: String,
        presentation: ListPresentation,
        docx_index: usize,
        align: Option<String>,
        inner_html: String,
    },
    CalloutPara {
        docx_index: usize,
        border_hex: String,
        shading_hex: Option<String>,
        border_styles: String,
        left: Option<i32>,
        right: Option<i32>,
        align: Option<String>,
        inner_html: String,
    },
    QuotePara {
        docx_index: usize,
        attr_str: String,
        inner_html: String,
    },
}

pub(super) struct OpenMetrics {
    pub(super) color: ColorRecovery,
    pub(super) cell_shading: CellShadingRecovery,
    pub(super) detected_images: usize,
    pub(super) restored_images: usize,
    pub(super) detected_sized_images: usize,
    pub(super) restored_sized_images: usize,
    pub(super) detected_resources: usize,
}

/// 判断 `<w:body>` 顶层直接子节点是否为非可视范围标记（如 `<w:bookmarkStart/>`、`<w:bookmarkEnd/>`、`<w:proofErr/>` 等）。
/// 这类节点不构成可见段落块，不应在编辑器中渲染为 `[复杂块]`，而在 `RawBodyElement` 前后原样挂载保留。
fn is_invisible_body_marker(el_name: &str) -> bool {
    let short = el_name.rsplit_once(':').map_or(el_name, |(_, local)| local);
    matches!(
        short,
        "bookmarkStart"
            | "bookmarkEnd"
            | "proofErr"
            | "permStart"
            | "permEnd"
            | "commentRangeStart"
            | "commentRangeEnd"
            | "commentReference"
            | "moveFromRangeStart"
            | "moveFromRangeEnd"
            | "moveToRangeStart"
            | "moveToRangeEnd"
            | "customXmlInsRangeStart"
            | "customXmlInsRangeEnd"
            | "customXmlDelRangeStart"
            | "customXmlDelRangeEnd"
            | "customXmlMoveFromRangeStart"
            | "customXmlMoveFromRangeEnd"
            | "customXmlMoveToRangeStart"
            | "customXmlMoveToRangeEnd"
    )
}

/// 将 `word/document.xml` 切分为 `(body_prefix, Vec<RawBodyElement>, sect_pr_xml, body_suffix)`。
/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-005
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=documentXml | out=bodyPrefixRawBodyElementsSectPrAndSuffix | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn split_document_body(
    document_xml: &str,
) -> Result<(String, Vec<RawBodyElement>, String, String), IpcError> {
    let doc_el = direct_child_elements(document_xml)
        .into_iter()
        .find(|e| e.name == "w:document" || e.name.ends_with(":document"))
        .ok_or_else(|| convert_fail("word/document.xml 缺少 w:document 根节点"))?;
    let doc_inner = doc_el.inner_xml(document_xml);
    let body_el = direct_child_elements(doc_inner)
        .into_iter()
        .find(|e| e.name == "w:body" || e.name.ends_with(":body"))
        .ok_or_else(|| convert_fail("word/document.xml 缺少 w:body 节点"))?;

    let body_inner_abs_start = doc_el.inner_start + body_el.inner_start;
    let body_inner_abs_end = doc_el.inner_start + body_el.inner_end;
    let body_prefix = document_xml[..body_inner_abs_start].to_string();
    let body_suffix = document_xml[body_inner_abs_end..].to_string();

    let body_inner = &document_xml[body_inner_abs_start..body_inner_abs_end];
    let children = direct_child_elements(body_inner);
    let mut elements: Vec<RawBodyElement> = Vec::new();
    let mut pending_leading_markers = String::new();
    let mut sect_pr_xml = String::new();
    for (idx, child) in children.iter().enumerate() {
        let is_last = idx + 1 == children.len();
        if is_last && (child.name == "w:sectPr" || child.name.ends_with(":sectPr")) {
            sect_pr_xml = child.full_xml(body_inner).to_string();
        } else if is_invisible_body_marker(&child.name) {
            if let Some(last) = elements.last_mut() {
                last.trailing_markers.push_str(child.full_xml(body_inner));
            } else {
                pending_leading_markers.push_str(child.full_xml(body_inner));
            }
        } else {
            let docx_index = elements.len();
            elements.push(RawBodyElement {
                docx_index,
                name: child.name.clone(),
                raw_xml: child.full_xml(body_inner).to_string(),
                leading_markers: std::mem::take(&mut pending_leading_markers),
                trailing_markers: String::new(),
            });
        }
    }
    if !pending_leading_markers.is_empty() {
        sect_pr_xml = format!("{pending_leading_markers}{sect_pr_xml}");
    }
    Ok((body_prefix, elements, sect_pr_xml, body_suffix))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-001
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=ooxmlElementNameAndXmlSlice | out=protectedObjectKindOrNone | consumer=render_paragraph_top_block
 */
pub(super) fn detect_protected_kind(el_name: &str, raw_xml: &str) -> Option<&'static str> {
    if raw_xml.contains("<w:txbxContent") || raw_xml.contains("<v:textbox") {
        return Some("textbox");
    }
    if raw_xml.contains("<c:chart") {
        return Some("chart");
    }
    if raw_xml.contains("<dgm:relIds") || raw_xml.contains("<dgm:") {
        return Some("smartart");
    }
    if el_name == "w:ins"
        || el_name == "w:del"
        || raw_xml.contains("<w:ins ")
        || raw_xml.contains("<w:ins>")
        || raw_xml.contains("<w:del ")
        || raw_xml.contains("<w:del>")
    {
        return Some("revision");
    }
    if raw_xml.contains("<w:commentReference") || raw_xml.contains("<w:commentRangeStart") {
        return Some("comment");
    }
    if raw_xml.contains("<w:footnoteReference") {
        return Some("footnote");
    }
    if raw_xml.contains("<w:endnoteReference") {
        return Some("endnote");
    }
    if el_name == "mc:AlternateContent" || raw_xml.contains("<mc:AlternateContent") {
        return Some("alternate_content");
    }
    if raw_xml.contains("<w:fldSimple") || raw_xml.contains("<w:instrText") {
        return Some("field");
    }
    if el_name == "w:sdt" || raw_xml.contains("<w:sdt") {
        return Some("sdt");
    }
    if el_name.starts_with("w:customXml") || raw_xml.contains("<w:customXml") {
        return Some("custom_xml");
    }
    if raw_xml.contains("<w:drawing")
        && !raw_xml.contains("<a:blip")
        && !raw_xml.contains("<v:imagedata")
    {
        return Some("drawing");
    }
    None
}

pub(super) fn protected_kind_label(kind: &str) -> &'static str {
    match kind {
        "revision" => "[复杂对象 · 修订]",
        "comment" => "[复杂对象 · 批注]",
        "footnote" => "[复杂对象 · 脚注]",
        "endnote" => "[复杂对象 · 尾注]",
        "textbox" => "[复杂对象 · 文本框]",
        "chart" => "[复杂对象 · 图表]",
        "smartart" => "[复杂对象 · SmartArt]",
        "alternate_content" => "[复杂对象 · 兼容块]",
        "field" => "[复杂对象 · 域]",
        "sdt" => "[复杂对象 · 内容控件]",
        "drawing" => "[复杂对象 · 绘图]",
        "custom_xml" => "[复杂对象 · 自定义XML]",
        _ => "[复杂对象]",
    }
}

fn close_open_containers(
    out: &mut String,
    open_list: &mut Vec<(ListKind, String)>,
    open_callout: &mut Option<(String, Option<String>, String, Option<i32>, Option<i32>)>,
    open_quote: &mut bool,
) {
    while let Some((kind, _)) = open_list.pop() {
        out.push_str(match kind {
            ListKind::Bullet => "</li></ul>",
            ListKind::Ordered => "</li></ol>",
        });
    }
    if open_callout.take().is_some() {
        out.push_str("</div>");
    }
    if *open_quote {
        out.push_str("</blockquote>");
        *open_quote = false;
    }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-006
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=renderedParagraphsAndListContainers | out=assembledEditHtml | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn assemble_top_blocks_html(blocks: Vec<RenderedTopBlock>) -> String {
    let mut out = String::new();
    let mut open_list: Vec<(ListKind, String)> = Vec::new();
    let mut open_callout: Option<(String, Option<String>, String, Option<i32>, Option<i32>)> = None;
    let mut open_quote = false;

    for block in blocks {
        match block {
            RenderedTopBlock::ListItem {
                kind,
                level,
                num_id,
                presentation,
                docx_index,
                align,
                inner_html,
            } => {
                if open_list.is_empty() {
                    close_open_containers(
                        &mut out,
                        &mut open_list,
                        &mut open_callout,
                        &mut open_quote,
                    );
                }
                let depth = usize::from(level).min(open_list.len());
                while open_list.len() > depth + 1 {
                    let (kind, _) = open_list.pop().unwrap();
                    out.push_str(if kind == ListKind::Bullet {
                        "</li></ul>"
                    } else {
                        "</li></ol>"
                    });
                }
                if let Some((previous, source)) = open_list.get(depth) {
                    out.push_str("</li>");
                    if *previous != kind || *source != num_id {
                        out.push_str(if *previous == ListKind::Bullet {
                            "</ul>"
                        } else {
                            "</ol>"
                        });
                        open_list.pop();
                    }
                }
                if open_list.len() == depth {
                    if kind == ListKind::Bullet {
                        out.push_str(&format!(r#"<ul data-list-id="{num_id}">"#));
                    } else {
                        out.push_str(&format!(r#"<ol data-list-id="{num_id}""#));
                        if let Some(marker) = presentation.list_type {
                            out.push_str(&format!(r#" type="{marker}""#));
                        }
                        if let Some(start) = presentation.start.filter(|value| *value != 1) {
                            out.push_str(&format!(r#" start="{start}""#));
                        }
                        out.push('>');
                    }
                    open_list.push((kind, num_id));
                }
                let align_attr = align
                    .as_deref()
                    .filter(|a| *a != "left")
                    .map(|a| format!(r#" style="text-align: {a}""#))
                    .unwrap_or_default();
                out.push_str(&format!(
                    r#"<li data-docx-index="{docx_index}"><p data-docx-index="{docx_index}"{align_attr}>{inner_html}</p>"#
                ));
            }
            RenderedTopBlock::CalloutPara {
                docx_index,
                border_hex,
                shading_hex,
                border_styles,
                left,
                right,
                align,
                inner_html,
            } => {
                let key = (
                    border_hex.clone(),
                    shading_hex.clone(),
                    border_styles.clone(),
                    left,
                    right,
                );
                if open_callout.as_ref() != Some(&key) {
                    close_open_containers(
                        &mut out,
                        &mut open_list,
                        &mut open_callout,
                        &mut open_quote,
                    );
                    let bg_attr = shading_hex
                        .as_deref()
                        .map(|h| format!(r##" data-bg-color="#{h}""##))
                        .unwrap_or_default();
                    let bg_style = shading_hex
                        .as_deref()
                        .map(|h| format!("; background-color: #{h}"))
                        .unwrap_or_default();
                    let indent = [("left", left), ("right", right)]
                        .into_iter()
                        .filter_map(|(side, twips)| {
                            twips.map(|value| {
                                format!("; margin-{side}: {}pt", f64::from(value) / 20.0)
                            })
                        })
                        .collect::<String>();
                    out.push_str(&format!(
                        r##"<div data-type="callout" data-docx-index="{docx_index}" data-border-color="#{border_hex}"{bg_attr} style="{border_styles}{bg_style}{indent}">"##
                    ));
                    open_callout = Some(key);
                }
                let p_align = align
                    .as_deref()
                    .filter(|a| *a != "left")
                    .map(|a| format!(r#" style="text-align: {a}""#))
                    .unwrap_or_default();
                out.push_str(&format!(
                    r#"<p data-docx-index="{docx_index}"{p_align}>{inner_html}</p>"#
                ));
            }
            RenderedTopBlock::QuotePara {
                docx_index,
                attr_str,
                inner_html,
            } => {
                if !open_quote {
                    close_open_containers(
                        &mut out,
                        &mut open_list,
                        &mut open_callout,
                        &mut open_quote,
                    );
                    out.push_str(&format!(r#"<blockquote data-docx-index="{docx_index}">"#));
                    open_quote = true;
                }
                out.push_str(&format!("<p{attr_str}>{inner_html}</p>"));
            }
            RenderedTopBlock::Normal(html) => {
                close_open_containers(&mut out, &mut open_list, &mut open_callout, &mut open_quote);
                out.push_str(&html);
            }
        }
    }

    close_open_containers(&mut out, &mut open_list, &mut open_callout, &mut open_quote);
    out
}
