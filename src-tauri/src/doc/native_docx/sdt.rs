//! DOC-CONVERT · 封面 SDT 编解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::{OpenMetrics, RenderedTopBlock};
use super::read_paragraphs::render_paragraph_top_block;
use super::styles::DocxPackageContext;
use crate::ipc::IpcError;
use std::ops::Range;

use super::read_runs::extract_plain_text_from_w_t;
use super::xml::{
    direct_child_elements, escape_html_attr, escape_xml_text, find_first_child, xml_attr,
};

const COVER_FIELDS: [&str; 4] = ["title", "subtitle", "author", "date"];

pub(super) fn paragraph_style(inner: &str) -> Option<String> {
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

fn cover_source(raw: &str) -> Option<(Vec<CoverParagraph<'_>>, bool, bool)> {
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
    Some((paragraphs, page_break, binder))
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
    let (paragraphs, page_break, owned) = cover_source(raw_xml)?;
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
            body.push_str(&format!(
                r#"<div data-cover-field="" data-cover-editable="{}">{html}</div>"#,
                u8::from(paragraph.text_range.is_some()),
            ));
        }
    }
    let attrs: String = COVER_FIELDS
        .into_iter()
        .zip(values)
        .map(|(name, value)| format!(r#" data-{name}="{}""#, escape_html_attr(&value)))
        .collect();
    Some(format!(
        r#"<div data-type="cover-page" data-docx-index="{docx_index}" data-cover-page-break="{}" data-cover-source="{}"{attrs}>{body}</div>"#,
        u8::from(page_break),
        if owned { "binder" } else { "office" },
    ))
}

pub(super) fn patch_cover_page_sdt(raw: &str, values: &[String]) -> Result<String, IpcError> {
    let ambiguous = || {
        IpcError::new(
            "DOCX_COVER_FIELD_UNSUPPORTED",
            "无法在原封面中安全定位要修改的文本",
            true,
            false,
        )
    };
    let (paragraphs, _, _) = cover_source(raw).ok_or_else(ambiguous)?;
    if paragraphs.len() != values.len() {
        return Err(ambiguous());
    }
    let mut edits = Vec::new();
    for (paragraph, value) in paragraphs.iter().zip(values) {
        if *value == paragraph.text {
            continue;
        }
        // 只有文本落在唯一 w:t 里的行才能安全替换；其余行保持原样（改了就拒绝，不静默丢失）。
        let range = paragraph.text_range.clone().ok_or_else(ambiguous)?;
        edits.push((range, escape_xml_text(value)));
    }
    let mut patched = raw.to_string();
    for (range, replacement) in edits.into_iter().rev() {
        patched.replace_range(range, &replacement);
    }
    Ok(patched)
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
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-213
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=rawCoverSdtXml | out=normalizedCoverPageBlockOrNone | consumer=read::read_docx_blocks
 */
/// 从封面 SDT 直接产出块 IR（不经 HTML）。字段取值与打开侧写出的 `data-*` 属性同源。
#[cfg(test)]
pub(super) fn render_cover_block(
    docx_index: usize,
    raw_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<super::blocks::NormalizedTopBlock> {
    let (paragraphs, page_break, owned) = cover_source(raw_xml)?;
    let mut values: [String; 4] = Default::default();
    let mut lines = Vec::new();
    for paragraph in paragraphs {
        // 行标签与样式必须与打开侧 HTML 完全一致，因此复用同一个段落渲染器再拆解；
        // 这是过渡桥（单个段落片段），封面行模型稳定后由段落样式发射器直接产出。
        let html = match render_paragraph_top_block(docx_index, paragraph.xml, ctx, metrics) {
            RenderedTopBlock::Normal(html) => html,
            _ => return None,
        };
        let element = direct_child_elements(&html).into_iter().next()?;
        let open = element.open_tag(&html);
        let field = paragraph.field;
        if let Some(field) = field {
            values[field] = paragraph.text.clone();
        }
        // 行内段落：直接由 OOXML 产出，供保存侧在格式变化时重生成该行。
        let row_paragraph = match super::read_paragraphs::render_paragraph_block(
            docx_index,
            paragraph.xml,
            ctx,
            metrics,
        ) {
            Some(super::blocks::NormalizedTopBlock {
                content: super::blocks::NormalizedBlockContent::Paragraph(row_paragraph),
                ..
            }) => row_paragraph,
            _ => return None,
        };
        lines.push(super::blocks::CoverLine {
            field: field.map(|index| COVER_FIELDS[index].to_string()),
            editable: paragraph.text_range.is_some(),
            tag: element.name.to_ascii_lowercase(),
            style: xml_attr(open, "style").unwrap_or_default(),
            text: paragraph.text,
            paragraph: row_paragraph,
        });
    }
    let [title, subtitle, author, date] = values;
    Some(super::blocks::NormalizedTopBlock {
        block_id: None,
        docx_index: Some(docx_index),
        protected: false,
        content: super::blocks::NormalizedBlockContent::CoverPage {
            title,
            subtitle,
            author,
            date,
            lines,
            page_break,
            owned,
        },
    })
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-218
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=coverLinesAndPackageState | out=regeneratedCoverSdtXml | consumer=patch::patch_submitted_blocks
 */
/// Binder 生成的封面整块重生成：行模型 → 段落 OOXML，外层 SDT 沿用 Binder 模板标记。
/// 仅对 `owned` 封面使用；Office 导入封面仍走文本补丁以保留原作者设计。
pub(super) fn generate_cover_sdt_from_lines(
    lines: &[super::blocks::CoverLine],
    page_break: bool,
    state: &mut super::package::PackageBuilderState,
    media_dir: Option<&std::path::Path>,
) -> Result<String, IpcError> {
    let mut body = String::new();
    for line in lines {
        body.push_str(&super::write_blocks::generate_paragraph_ooxml(
            &line.paragraph,
            None,
            state,
            media_dir,
        )?);
    }
    if page_break {
        body.push_str(r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#);
    }
    Ok(format!(
        concat!(
            r#"<w:sdt><w:sdtPr><w:tag w:val="binder-cover-page"/>"#,
            r#"<w:docPartObj><w:docPartGallery w:val="Cover Pages"/><w:docPartUnique/></w:docPartObj>"#,
            "</w:sdtPr><w:sdtContent>",
            "{}",
            "</w:sdtContent></w:sdt>",
        ),
        body
    ))
}

/// 提交的封面行文本是否与原封面完全一致（一致则整块原样保留，避免无谓重写）。
pub(super) fn cover_texts_unchanged(raw: &str, texts: &[String]) -> Result<bool, IpcError> {
    let Some((paragraphs, _, _)) = cover_source(raw) else {
        return Ok(false);
    };
    if paragraphs.len() != texts.len() {
        return Ok(false);
    }
    Ok(paragraphs
        .iter()
        .zip(texts)
        .all(|(paragraph, text)| paragraph.text == *text))
}
