//! DOC-CONVERT · 封面与目录 SDT 编解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::{OpenMetrics, RenderedTopBlock};
use super::read_paragraphs::render_paragraph_top_block;
use super::styles::DocxPackageContext;
use crate::ipc::IpcError;
use std::ops::Range;

use super::read_runs::extract_plain_text_from_w_t;
use super::xml::{
    direct_child_elements, escape_html_attr, escape_html_text, escape_xml_text, find_first_child,
    xml_attr,
};

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(super) struct TocEntryItem {
    pub(super) level: u8,
    pub(super) text: String,
}

const COVER_FIELDS: [&str; 4] = ["title", "subtitle", "author", "date"];

fn paragraph_style(inner: &str) -> Option<String> {
    let properties = find_first_child(inner, "w:pPr")?.inner_xml(inner);
    let style = find_first_child(properties, "w:pStyle")?;
    xml_attr(style.open_tag(properties), "w:val")
}

struct CoverParagraph<'a> {
    xml: &'a str,
    text: String,
    field: Option<usize>,
    text_range: Option<Range<usize>>,
}

fn cover_source(raw: &str) -> Option<(Vec<CoverParagraph<'_>>, bool)> {
    let sdt = direct_child_elements(raw).into_iter().next()?;
    if sdt.name != "w:sdt" {
        return None;
    }
    let inner = sdt.inner_xml(raw);
    let properties = find_first_child(inner, "w:sdtPr")?.inner_xml(inner);
    let binder = find_first_child(properties, "w:tag")
        .and_then(|tag| xml_attr(tag.open_tag(properties), "w:val"))
        .is_some_and(|tag| tag == "binder-cover-page");
    let gallery = find_first_child(properties, "w:docPartObj")
        .and_then(|part| {
            let part = part.inner_xml(properties);
            xml_attr(
                find_first_child(part, "w:docPartGallery")?.open_tag(part),
                "w:val",
            )
        })
        .is_some_and(|gallery| gallery == "Cover Pages");
    if !binder && !gallery {
        return None;
    }
    let content = find_first_child(inner, "w:sdtContent")?;
    let base = sdt.inner_start + content.inner_start;
    let body = content.inner_xml(inner);
    let mut paragraphs = Vec::new();
    let mut used = [false; 4];
    let mut page_break = false;
    for p in direct_child_elements(body) {
        if p.name != "w:p" || page_break {
            return None;
        }
        let p_inner = p.inner_xml(body);
        let mut text_nodes = Vec::new();
        let mut breaks = 0;
        for run in direct_child_elements(p_inner) {
            match run.name.as_str() {
                "w:pPr" | "w:bookmarkStart" | "w:bookmarkEnd" => continue,
                "w:r" => {}
                _ => return None,
            }
            let r_inner = run.inner_xml(p_inner);
            for item in direct_child_elements(r_inner) {
                match item.name.as_str() {
                    "w:rPr" => {}
                    "w:t" => {
                        let offset = base + p.inner_start + run.inner_start;
                        if item.self_closing {
                            text_nodes.push(None);
                        } else {
                            text_nodes
                                .push(Some(offset + item.inner_start..offset + item.inner_end));
                        }
                    }
                    "w:br"
                        if xml_attr(item.open_tag(r_inner), "w:type").as_deref()
                            == Some("page") =>
                    {
                        breaks += 1
                    }
                    _ => return None,
                }
            }
        }
        if breaks != 0 {
            if breaks != 1 || !text_nodes.is_empty() || find_first_child(p_inner, "w:pPr").is_some()
            {
                return None;
            }
            page_break = true;
            continue;
        }
        let xml = p.full_xml(body);
        let field = match paragraph_style(p_inner).as_deref() {
            Some(style) if style.eq_ignore_ascii_case("Title") => Some(0),
            Some(style) if style.eq_ignore_ascii_case("Subtitle") => Some(1),
            _ => None,
        };
        if let Some(field) = field {
            if used[field] {
                return None;
            }
            used[field] = true;
        }
        paragraphs.push(CoverParagraph {
            xml,
            text: extract_plain_text_from_w_t(xml),
            field,
            text_range: if text_nodes.len() == 1 {
                text_nodes.pop().flatten()
            } else {
                None
            },
        });
    }
    // Explicitly styled titles reserve their slots before assigning the remaining fields.
    let mut remaining = (0..4).filter(|field| !used[*field]);
    for paragraph in &mut paragraphs {
        if paragraph.field.is_none()
            && (paragraph.text_range.is_some() || !paragraph.text.is_empty())
        {
            paragraph.field = remaining.next();
        }
    }
    Some((paragraphs, page_break))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-012
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=structuredDocumentTagXml | out=coverPageHtmlOrNone | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn try_render_cover_page_sdt(
    docx_index: usize,
    raw_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<String> {
    let (paragraphs, page_break) = cover_source(raw_xml)?;
    let mut values = [String::new(), String::new(), String::new(), String::new()];
    let mut body = String::new();
    for paragraph in paragraphs {
        let RenderedTopBlock::Normal(html) =
            render_paragraph_top_block(docx_index, paragraph.xml, ctx, metrics)
        else {
            return None;
        };
        if let Some(field) = paragraph.field {
            let name = COVER_FIELDS[field];
            values[field] = paragraph.text;
            body.push_str(&format!(
                r#"<div data-cover-field="{name}" data-cover-editable="{}">{html}</div>"#,
                u8::from(paragraph.text_range.is_some()),
            ));
        } else {
            body.push_str(&format!(r#"<div data-cover-field="">{html}</div>"#));
        }
    }
    let attrs: String = COVER_FIELDS
        .into_iter()
        .zip(values)
        .map(|(name, value)| format!(r#" data-{name}="{}""#, escape_html_attr(&value)))
        .collect();
    Some(format!(
        r#"<div data-type="cover-page" data-docx-index="{docx_index}" data-cover-page-break="{}"{attrs}>{body}</div>"#,
        u8::from(page_break),
    ))
}

pub(super) fn patch_cover_page_sdt(raw: &str, values: [&str; 4]) -> Result<String, IpcError> {
    let ambiguous = || {
        IpcError::new(
            "DOCX_COVER_FIELD_UNSUPPORTED",
            "无法在原封面中安全定位要修改的字段",
            true,
            false,
        )
    };
    let (paragraphs, _) = cover_source(raw).ok_or_else(ambiguous)?;
    let mut present = [false; 4];
    let mut edits = Vec::new();
    for paragraph in paragraphs {
        let Some(field) = paragraph.field else {
            continue;
        };
        present[field] = true;
        if values[field] != paragraph.text {
            let range = paragraph.text_range.ok_or_else(ambiguous)?;
            edits.push((range, escape_xml_text(values[field])));
        }
    }
    if (0..4).any(|field| !present[field] && !values[field].is_empty()) {
        return Err(ambiguous());
    }
    let mut patched = raw.to_string();
    for (range, replacement) in edits.into_iter().rev() {
        patched.replace_range(range, &replacement);
    }
    Ok(patched)
}

fn toc_paragraphs(content: &str) -> impl Iterator<Item = &str> {
    let mut pending = vec![direct_child_elements(content)
        .into_iter()
        .map(|element| element.full_xml(content))
        .collect::<Vec<_>>()
        .into_iter()];
    std::iter::from_fn(move || loop {
        let Some(next) = pending.last_mut()?.next() else {
            pending.pop();
            continue;
        };
        let Some(element) = direct_child_elements(next).into_iter().next() else {
            continue;
        };
        if element.name == "w:p" {
            return Some(next);
        }
        if element.name == "w:sdt" {
            let inner = element.inner_xml(next);
            if let Some(body) = find_first_child(inner, "w:sdtContent") {
                let xml = body.inner_xml(inner);
                pending.push(
                    direct_child_elements(xml)
                        .into_iter()
                        .map(|item| item.full_xml(xml))
                        .collect::<Vec<_>>()
                        .into_iter(),
                );
            }
        }
    })
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-013
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=structuredDocumentTagXml | out=tocHtmlOrNone | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn try_render_toc_sdt(docx_index: usize, raw_xml: &str) -> Option<String> {
    let sdt_el = direct_child_elements(raw_xml).into_iter().next()?;
    let inner = sdt_el.inner_xml(raw_xml);
    let sdt_pr = find_first_child(inner, "w:sdtPr")?;
    let sdt_pr_xml = sdt_pr.inner_xml(inner);
    let has_binder_tag = find_first_child(sdt_pr_xml, "w:tag")
        .and_then(|t| xml_attr(t.open_tag(sdt_pr_xml), "w:val"))
        .is_some_and(|v| v == "binder-toc");
    let has_toc_gallery = raw_xml.contains(r#"docPartGallery w:val="Table of Contents""#)
        || raw_xml.contains(r#"docPartGallery val="Table of Contents""#);
    if !has_binder_tag && !has_toc_gallery {
        return None;
    }
    let content = find_first_child(inner, "w:sdtContent")?;
    let content_inner = content.inner_xml(inner);
    let mut title = "目录".to_string();
    let mut max_level = 3u8;
    let mut entries: Vec<TocEntryItem> = Vec::new();
    if let Some(pos) = content_inner.find(r#"TOC \o "1-"#) {
        let tail = &content_inner[pos + r#"TOC \o "1-"#.len()..];
        if let Some(ch) = tail.chars().next().and_then(|c| c.to_digit(10)) {
            max_level = (ch as u8).clamp(1, 6);
        }
    }
    for p_xml in toc_paragraphs(content_inner) {
        let p_inner = direct_child_elements(p_xml)[0].inner_xml(p_xml);
        let style_val = paragraph_style(p_inner).unwrap_or_default();
        let text = extract_plain_text_from_w_t(p_xml).trim().to_string();
        if style_val.eq_ignore_ascii_case("TOCHeading") && !text.is_empty() {
            title = text;
        } else if let Some(lvl_str) = style_val.to_ascii_lowercase().strip_prefix("toc") {
            if let Ok(lvl) = lvl_str.trim().parse::<u8>() {
                if !text.is_empty() && text != "暂无标题，插入标题后自动更新" {
                    entries.push(TocEntryItem {
                        level: lvl.clamp(1, 6),
                        text,
                    });
                }
            }
        }
    }
    let entries_json = serde_json::to_string(&entries).unwrap_or_else(|_| "[]".to_string());
    let summary_html = if entries.is_empty() {
        "<p>暂无标题</p>".to_string()
    } else {
        entries
            .iter()
            .map(|e| format!("<p>{}</p>", escape_html_text(&e.text)))
            .collect::<Vec<_>>()
            .join("")
    };
    Some(format!(
        r#"<div data-type="toc" data-docx-index="{docx_index}" data-toc-title="{}" data-max-level="{max_level}" data-entries-json="{}"><p>{}</p>{summary_html}</div>"#,
        escape_html_attr(&title),
        escape_html_attr(&entries_json),
        escape_html_text(&title),
    ))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-014
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=coverTitleSubtitleAuthorAndDate | out=coverPageSdtXml | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn generate_cover_page_sdt_ooxml(
    title: &str,
    subtitle: &str,
    author: &str,
    date: &str,
) -> String {
    format!(
        concat!(
            "<w:sdt><w:sdtPr>",
            r#"<w:tag w:val="binder-cover-page"/>"#,
            r#"<w:docPartObj><w:docPartGallery w:val="Cover Pages"/><w:docPartUnique/></w:docPartObj>"#,
            "</w:sdtPr><w:sdtContent>",
            r#"<w:p><w:pPr><w:pStyle w:val="Title"/><w:spacing w:before="1440" w:after="240"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="56"/><w:szCs w:val="56"/><w:color w:val="0F172A"/></w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:pStyle w:val="Subtitle"/><w:spacing w:after="480"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="475569"/></w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:spacing w:before="960" w:after="120"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/><w:color w:val="334155"/></w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:spacing w:after="240"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="64748B"/></w:rPr><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
            r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#,
            "</w:sdtContent></w:sdt>",
        ),
        escape_xml_text(title),
        escape_xml_text(subtitle),
        escape_xml_text(author),
        escape_xml_text(date),
    )
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-015
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=tocTitleDepthAndEntries | out=tocSdtXml | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn generate_toc_sdt_ooxml(
    title: &str,
    max_level: u8,
    entries: &[TocEntryItem],
) -> String {
    let clamped = max_level.clamp(1, 6);
    let effective_title = if title.trim().is_empty() {
        "目录"
    } else {
        title.trim()
    };
    let mut body = format!(
        r#"<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
        escape_xml_text(effective_title),
    );
    if entries.is_empty() {
        body.push_str(&format!(
            concat!(
                r#"<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>"#,
                r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r>"#,
                r#"<w:r><w:instrText xml:space="preserve"> TOC \o "1-{clamped}" \h \z \u </w:instrText></w:r>"#,
                r#"<w:r><w:fldChar w:fldCharType="separate"/></w:r>"#,
                "<w:r><w:t>暂无标题，插入标题后自动更新</w:t></w:r>",
                r#"<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#,
            ),
            clamped = clamped,
        ));
    } else {
        for (idx, entry) in entries.iter().enumerate() {
            let lvl = entry.level.clamp(1, 6);
            let mut runs = String::new();
            if idx == 0 {
                runs.push_str(&format!(
                    r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \o "1-{clamped}" \h \z \u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>"#
                ));
            }
            runs.push_str(&format!(
                r#"<w:r><w:t xml:space="preserve">{}</w:t></w:r>"#,
                escape_xml_text(&entry.text)
            ));
            if idx + 1 == entries.len() {
                runs.push_str(r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#);
            }
            body.push_str(&format!(
                r#"<w:p><w:pPr><w:pStyle w:val="TOC{lvl}"/></w:pPr>{runs}</w:p>"#
            ));
        }
    }
    format!(
        concat!(
            "<w:sdt><w:sdtPr>",
            r#"<w:tag w:val="binder-toc"/>"#,
            r#"<w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj>"#,
            "</w:sdtPr><w:sdtContent>{body}</w:sdtContent></w:sdt>",
        ),
        body = body,
    )
}
