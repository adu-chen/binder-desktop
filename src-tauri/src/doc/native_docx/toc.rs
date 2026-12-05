//! DOC-CONVERT · Native table of contents fields, cached entries, and heading bookmarks.

use super::body::RawBodyElement;
use super::blocks::{NormalizedBlockContent, NormalizedTopBlock};
use super::layout::LayoutSection;
use super::read_runs::extract_plain_text_from_w_t;
use super::sdt::paragraph_style;
use super::xml::{
    direct_child_elements, escape_html_attr, escape_html_text, escape_xml_attr, escape_xml_text,
    find_first_child, find_xml_tag_end, unescape_entities, xml_attr,
};
use crate::ipc::IpcError;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TocEntryItem {
    pub(super) level: u8,
    pub(super) text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) anchor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) target_block_id: Option<String>,
}

impl PartialEq for TocEntryItem {
    fn eq(&self, other: &Self) -> bool {
        self.level == other.level
            && self.text == other.text
            && self.anchor == other.anchor
            && self.page == other.page
    }
}
impl Eq for TocEntryItem {}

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

fn toc_instructions(xml: &str) -> Vec<String> {
    xml.match_indices("<w:instrText")
        .filter_map(|(start, _)| {
            let body = find_xml_tag_end(xml, start)?;
            let end = body + xml[body..].find("</w:instrText>")?;
            Some(unescape_entities(&xml[body..end]))
        })
        .collect()
}

fn toc_options(content: &str) -> Option<Vec<String>> {
    if direct_child_elements(content)
        .iter()
        .any(|element| element.name != "w:p")
        || [
            "<w:ins ",
            "<w:ins>",
            "<w:del",
            "<w:drawing",
            "<w:pict",
            "<w:comment",
            "<w:bookmark",
            "<w:fldSimple",
        ]
        .iter()
        .any(|name| content.contains(name))
    {
        return None;
    }
    let instructions = toc_instructions(content);
    let mut outer = instructions
        .iter()
        .filter(|instruction| instruction.split_whitespace().next() == Some("TOC"));
    let tokens: Vec<_> = outer.next()?.split_whitespace().collect();
    if outer.next().is_some()
        || instructions.iter().any(|instruction| {
            !matches!(
                instruction.split_whitespace().next(),
                Some("TOC" | "PAGEREF")
            )
        })
    {
        return None;
    }
    let mut flags = Vec::new();
    let mut args = tokens[1..].iter().copied();
    let mut has_levels = false;
    while let Some(arg) = args.next() {
        match arg {
            r"\o" if !has_levels => {
                let levels = args.next()?.strip_prefix("\"1-")?.strip_suffix('"')?;
                if !(1..=6).contains(&levels.parse::<u8>().ok()?) {
                    return None;
                }
                has_levels = true;
            }
            r"\h" | r"\z" | r"\u" if !flags.iter().any(|flag| flag == arg) => {
                flags.push(arg.to_owned())
            }
            _ => return None,
        }
    }
    has_levels.then_some(flags)
}

fn toc_row_content(paragraph: &str) -> (String, Option<String>, Option<String>) {
    let anchor = paragraph
        .find("<w:hyperlink ")
        .and_then(|start| {
            let end = find_xml_tag_end(paragraph, start)?;
            xml_attr(&paragraph[start..end], "w:anchor")
        })
        .or_else(|| {
            toc_instructions(paragraph)
                .into_iter()
                .find_map(|instruction| {
                    let mut words = instruction.split_whitespace();
                    (words.next() == Some("PAGEREF"))
                        .then(|| words.next().map(str::to_owned))
                        .flatten()
                })
        });
    let tab = paragraph.match_indices("<w:tab").find_map(|(start, _)| {
        let end = find_xml_tag_end(paragraph, start)?;
        let tag = &paragraph[start..end];
        (super::xml::extract_tag_name(tag) == "w:tab" && xml_attr(tag, "w:val").is_none())
            .then_some(start)
    });
    let (left, page) = if let Some(start) = tab {
        let number = extract_plain_text_from_w_t(&paragraph[start..])
            .trim()
            .to_owned();
        (&paragraph[..start], (!number.is_empty()).then_some(number))
    } else {
        (paragraph, None)
    };
    (
        extract_plain_text_from_w_t(left).trim().to_owned(),
        anchor,
        page,
    )
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-013
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=structuredDocumentTagXml | out=tocHtmlOrNone | consumer=parse_docx_bytes_to_raw_html_and_context
 */
struct TocData {
    title: String,
    max_level: u8,
    entries: Vec<TocEntryItem>,
    refreshable: bool,
}

fn parse_toc(raw_xml: &str) -> Option<TocData> {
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
        let (text, anchor, page) = toc_row_content(p_xml);
        if style_val.eq_ignore_ascii_case("TOCHeading") && !text.is_empty() {
            title = text;
        } else if let Some(lvl_str) = style_val.to_ascii_lowercase().strip_prefix("toc") {
            if let Ok(lvl) = lvl_str.trim().parse::<u8>() {
                if !text.is_empty() && text != "暂无标题，插入标题后自动更新" {
                    entries.push(TocEntryItem {
                        level: lvl.clamp(1, 6),
                        text,
                        anchor,
                        page,
                        target_block_id: None,
                    });
                }
            }
        }
    }
    let refreshable = toc_options(content_inner).is_some();
    Some(TocData { title, max_level, entries, refreshable })
}

pub(super) fn try_render_toc_sdt(docx_index: usize, raw_xml: &str) -> Option<String> {
    let data = parse_toc(raw_xml)?;
    let TocData { title, max_level, entries, refreshable } = data;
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
        r#"<div data-type="toc" data-docx-index="{docx_index}" data-toc-title="{}" data-max-level="{max_level}" data-entries-json="{}"{}><p>{}</p>{summary_html}</div>"#,
        escape_html_attr(&title),
        escape_html_attr(&entries_json),
        if refreshable { "" } else { r#" data-toc-refreshable="0""# },
        escape_html_text(&title),
    ))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-214
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=rawTocSdtXml | out=normalizedTocBlockOrNone | consumer=read::read_docx_blocks
 */
/// 从目录 SDT 直接产出块 IR（不经 HTML）。标题、层级与条目与打开侧 `data-*` 属性同源。
#[cfg(test)]
pub(super) fn render_toc_block(
    docx_index: usize,
    raw_xml: &str,
) -> Option<super::blocks::NormalizedTopBlock> {
    let data = parse_toc(raw_xml)?;
    Some(super::blocks::NormalizedTopBlock {
        block_id: None,
        docx_index: Some(docx_index),
        protected: false,
        content: super::blocks::NormalizedBlockContent::Toc {
            title: data.title,
            max_level: data.max_level,
            entries: data.entries,
            refreshable: data.refreshable,
        },
    })
}

pub(super) fn toc_tab_stop(section: &LayoutSection) -> u32 {
    if let Some(first) = section
        .column_widths
        .as_ref()
        .and_then(|widths| widths.first())
    {
        return *first;
    }
    let s = &section.settings;
    let columns = s.columns.max(1);
    let margins = super::sections::mm_to_twips(s.margin_left_mm)
        .saturating_add(super::sections::mm_to_twips(s.margin_right_mm));
    let gaps = section
        .column_gap
        .unwrap_or(720)
        .saturating_mul(columns - 1);
    section
        .page_width
        .saturating_sub(margins)
        .saturating_sub(gaps)
        .max(columns)
        / columns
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
    tab_stop: u32,
) -> String {
    let body = render_toc_body(
        title,
        max_level,
        entries,
        &[r"\h".into(), r"\z".into(), r"\u".into()],
        None,
        (tab_stop, tab_stop),
    );
    format!(
        concat!(
            "<w:sdt><w:sdtPr>",
            r#"<w:tag w:val="binder-toc"/><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj>"#,
            "</w:sdtPr><w:sdtContent>{}</w:sdtContent></w:sdt>"
        ),
        body
    )
}

fn render_toc_body(
    title: &str,
    max_level: u8,
    entries: &[TocEntryItem],
    flags: &[String],
    source: Option<&str>,
    (previous_tab_stop, tab_stop): (u32, u32),
) -> String {
    let clamped = max_level.clamp(1, 6);
    let instruction = format!(r#" TOC \o "1-{clamped}" {} "#, flags.join(" "));
    let begin = format!(
        r#"<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">{}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>"#,
        escape_xml_text(&instruction),
    );
    let end = r#"<w:r><w:fldChar w:fldCharType="end"/></w:r>"#;
    let default_title = format!(
        r#"<w:p><w:pPr><w:pStyle w:val="TOCHeading"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
        escape_xml_text(if title.trim().is_empty() {
            "目录"
        } else {
            title.trim()
        }),
    );
    let mut body = source
        .and_then(|content| toc_title_paragraph(content))
        .map_or(default_title, str::to_owned);
    if entries.is_empty() {
        body.push_str(&format!(r#"<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>{begin}<w:r><w:t>暂无标题，插入标题后自动更新</w:t></w:r>{end}</w:p>"#));
    }
    let mut templates = Vec::new();
    if let Some(content) = source {
        for paragraph in toc_paragraphs(content) {
            let Some(span) = direct_child_elements(paragraph).into_iter().next() else {
                continue;
            };
            let inner = span.inner_xml(paragraph);
            if let (Some(style), Some(properties)) =
                (paragraph_style(inner), find_first_child(inner, "w:pPr"))
            {
                let (text, anchor, _) = toc_row_content(paragraph);
                templates.push((
                    style,
                    text,
                    anchor,
                    properties.full_xml(inner),
                    toc_leading_run_properties(inner),
                ));
            }
        }
    }
    for (index, entry) in entries.iter().enumerate() {
        let level = entry.level.clamp(1, 6);
        let style = format!("TOC{level}");
        let tabs = format!("<w:tabs>{}</w:tabs>", generated_tab(tab_stop));
        let default_props = format!(r#"<w:pPr><w:pStyle w:val="{style}"/>{tabs}</w:pPr>"#);
        let mut matching = templates.iter().filter(|(level, text, anchor, _, _)| {
            level.eq_ignore_ascii_case(&style)
                && (entry.anchor.is_some() && entry.anchor == *anchor || entry.text == *text)
        });
        let exact = matching.next().filter(|_| matching.next().is_none());
        let template = exact.or_else(|| {
            templates
                .iter()
                .find(|(level, ..)| level.eq_ignore_ascii_case(&style))
        });
        let mut props = template.map_or(default_props, |template| template.3.to_owned());
        // Move only the generated right-aligned tab when it still matches the prior column edge.
        // Other positions and tab settings belong to the source directory.
        if previous_tab_stop != tab_stop {
            props = props.replacen(
                &generated_tab(previous_tab_stop),
                &generated_tab(tab_stop),
                1,
            );
        }
        if entry.anchor.is_some() && !props.contains("<w:tabs") {
            let offset = direct_child_elements(&props).first().map(|root| {
                let inner = root.inner_xml(&props);
                let children = direct_child_elements(inner);
                root.inner_start
                    + children
                        .iter()
                        .take_while(|node| {
                            matches!(
                                node.name.as_str(),
                                "w:pStyle"
                                    | "w:keepNext"
                                    | "w:keepLines"
                                    | "w:pageBreakBefore"
                                    | "w:framePr"
                                    | "w:widowControl"
                                    | "w:numPr"
                                    | "w:suppressLineNumbers"
                                    | "w:pBdr"
                                    | "w:shd"
                            )
                        })
                        .last()
                        .map_or(0, |node| node.close_end)
            });
            if let Some(offset) = offset {
                props.insert_str(offset, &tabs);
            }
        }
        let run_style = exact.and_then(|template| template.4).unwrap_or("");
        let mut runs = format!(
            r#"<w:r>{run_style}<w:t xml:space="preserve">{}</w:t></w:r>"#,
            escape_xml_text(&entry.text)
        );
        if let Some(anchor) = entry.anchor.as_ref().filter(|name| valid_bookmark(name)) {
            let name = escape_xml_attr(anchor);
            let number = entry.page.as_deref().unwrap_or("");
            runs.push_str(&format!(
                concat!(r#"<w:r><w:tab/></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r>"#,
                        r#"<w:r><w:instrText xml:space="preserve"> PAGEREF {} \h </w:instrText></w:r>"#,
                        r#"<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#),
                escape_xml_text(anchor), escape_xml_text(number),
            ));
            if flags.iter().any(|flag| flag == r"\h") {
                runs =
                    format!(r#"<w:hyperlink w:anchor="{name}" w:history="1">{runs}</w:hyperlink>"#);
            }
        }
        body.push_str(&format!(
            "<w:p>{props}{}{runs}{}</w:p>",
            if index == 0 { &begin } else { "" },
            if index + 1 == entries.len() { end } else { "" },
        ));
    }
    body
}

fn toc_leading_run_properties(xml: &str) -> Option<&str> {
    for node in direct_child_elements(xml) {
        let inner = node.inner_xml(xml);
        if node.name == "w:r" && find_first_child(inner, "w:t").is_some() {
            return find_first_child(inner, "w:rPr").map(|p| p.full_xml(inner));
        }
        if node.name == "w:hyperlink" {
            return toc_leading_run_properties(inner);
        }
    }
    None
}

fn toc_title_paragraph(content: &str) -> Option<&str> {
    toc_paragraphs(content).find(|p| {
        direct_child_elements(p)
            .first()
            .and_then(|span| paragraph_style(span.inner_xml(p)))
            .is_some_and(|style| style.eq_ignore_ascii_case("TOCHeading"))
    })
}

fn generated_tab(stop: u32) -> String {
    format!(r#"<w:tab w:val="right" w:leader="dot" w:pos="{stop}"/>"#)
}

fn toc_entry_properties(content: &str) -> impl Iterator<Item = &str> {
    toc_paragraphs(content).filter_map(|paragraph| {
        let root = direct_child_elements(paragraph).into_iter().next()?;
        let inner = root.inner_xml(paragraph);
        let style = paragraph_style(inner)?;
        style
            .to_ascii_uppercase()
            .strip_prefix("TOC")?
            .parse::<u8>()
            .ok()?;
        Some(find_first_child(inner, "w:pPr")?.full_xml(inner))
    })
}

fn binder_toc(inner: &str) -> bool {
    find_first_child(inner, "w:sdtPr").is_some_and(|props| {
        let content = props.inner_xml(inner);
        find_first_child(content, "w:tag").is_some_and(|tag| {
            xml_attr(tag.open_tag(content), "w:val").as_deref() == Some("binder-toc")
        })
    })
}

pub(super) fn has_generated_toc_tab(raw: &str, stop: u32) -> bool {
    let tab = generated_tab(stop);
    direct_child_elements(raw).first().is_some_and(|root| {
        let inner = root.inner_xml(raw);
        binder_toc(inner)
            && find_first_child(inner, "w:sdtContent").is_some_and(|body| {
                let content = body.inner_xml(inner);
                toc_options(content).is_some()
                    && toc_entry_properties(content).any(|props| props.contains(&tab))
            })
    })
}

fn replace_toc_title(content: &str, title: &str) -> Option<String> {
    let paragraph = toc_title_paragraph(content)?;
    let mut hits = paragraph.match_indices("<w:t").filter(|(start, _)| {
        paragraph
            .as_bytes()
            .get(start + "<w:t".len())
            .is_some_and(|byte| matches!(byte, b'>' | b' '))
    });
    let (open, _) = hits.next()?;
    if hits.next().is_some() {
        return None;
    }
    let start = find_xml_tag_end(paragraph, open)?;
    let end = start + paragraph[start..].find("</w:t>")?;
    let base = paragraph.as_ptr() as usize - content.as_ptr() as usize;
    let mut result = content.to_owned();
    result.replace_range(base + start..base + end, &escape_xml_text(title));
    Some(result)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-205
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=SourceTocFieldAndHeadingEntriesAndSectionTabStops | out=LocallyPatchedTocFieldOrUnsupportedFieldError
 */
pub(super) fn patch_toc_sdt(
    raw: &str,
    title: &str,
    max_level: u8,
    entries: &[TocEntryItem],
    title_changed: bool,
    entries_changed: bool,
    tab_stops: (u32, u32),
) -> Result<String, IpcError> {
    let invalid = || {
        IpcError::new(
            "DOCX_TOC_UNSUPPORTED",
            "无法安全更新此目录字段，请保留原目录或转为手动目录",
            true,
            false,
        )
    };
    let root = direct_child_elements(raw)
        .into_iter()
        .next()
        .ok_or_else(invalid)?;
    let inner = root.inner_xml(raw);
    let body = find_first_child(inner, "w:sdtContent").ok_or_else(invalid)?;
    let content = body.inner_xml(inner);
    let renamed = if title_changed {
        replace_toc_title(content, title).ok_or_else(invalid)?
    } else {
        content.to_owned()
    };
    let tab_stops = if binder_toc(inner) {
        tab_stops
    } else {
        (tab_stops.1, tab_stops.1)
    };
    let replacement = if entries_changed {
        let flags = toc_options(content).ok_or_else(invalid)?;
        render_toc_body(title, max_level, entries, &flags, Some(&renamed), tab_stops)
    } else if tab_stops.0 != tab_stops.1 && toc_options(content).is_some() {
        let old = generated_tab(tab_stops.0);
        let new = generated_tab(tab_stops.1);
        let replacements: Vec<_> = toc_entry_properties(&renamed)
            .filter_map(|props| {
                let index =
                    props.find(&old)? + (props.as_ptr() as usize - renamed.as_ptr() as usize);
                Some(index)
            })
            .collect();
        let mut result = renamed;
        for index in replacements.into_iter().rev() {
            result.replace_range(index..index + old.len(), &new);
        }
        result
    } else {
        renamed
    };
    let mut result = raw.to_owned();
    let base = root.inner_start;
    result.replace_range(base + body.inner_start..base + body.inner_end, &replacement);
    Ok(result)
}

fn valid_bookmark(name: &str) -> bool {
    name.len() <= 40
        && name
            .as_bytes()
            .first()
            .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

fn bookmark_starts(xml: &str) -> impl Iterator<Item = &str> {
    xml.match_indices("<w:bookmarkStart ")
        .filter_map(|(start, _)| {
            let end = find_xml_tag_end(xml, start)?;
            Some(&xml[start..end])
        })
}

pub(super) fn paragraph_bookmark_names(xml: &str) -> Vec<String> {
    bookmark_starts(xml)
        .filter_map(|open| xml_attr(open, "w:name"))
        .collect()
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-206
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=SubmittedTocHeadingReferencesAndSourceBookmarks | out=HeadingBookmarkInsertionsOrAmbiguousSourceError
 */
pub(super) fn bookmark_requests(
    blocks: &mut [NormalizedTopBlock],
    source: &BTreeMap<usize, &RawBodyElement>,
    document: &str,
) -> Result<BTreeMap<usize, Vec<String>>, IpcError> {
    let headings: BTreeMap<_, _> = blocks
        .iter()
        .enumerate()
        .filter_map(|(index, block)| match &block.content {
            NormalizedBlockContent::Paragraph(p) if p.heading_level.is_some() => {
                Some((block.block_id.clone()?, (index, block.docx_index)))
            }
            _ => None,
        })
        .collect();
    let mut occupied_ids: BTreeSet<u64> = bookmark_starts(document)
        .filter_map(|open| xml_attr(open, "w:id")?.parse().ok())
        .collect();
    let mut names: BTreeSet<String> = paragraph_bookmark_names(document).into_iter().collect();
    let mut assigned = BTreeSet::new();
    let mut next_id = 0;
    let mut result = BTreeMap::<usize, Vec<String>>::new();
    for block in blocks {
        let NormalizedBlockContent::Toc { entries, .. } = &mut block.content else {
            continue;
        };
        for entry in entries {
            let Some(target) = entry.target_block_id.as_ref() else {
                continue;
            };
            let Some((index, source_index)) = headings.get(target) else {
                entry.anchor = None;
                entry.page = None;
                continue;
            };
            let Some(anchor) = entry.anchor.as_ref().filter(|name| valid_bookmark(name)) else {
                continue;
            };
            if !assigned.insert((*index, anchor.clone())) {
                continue;
            }
            let has_bookmark = source_index
                .and_then(|i| source.get(&i))
                .is_some_and(|element| {
                    paragraph_bookmark_names(&element.raw_xml).contains(anchor)
                        || paragraph_bookmark_names(&element.leading_markers).contains(anchor)
                });
            if has_bookmark {
                continue;
            }
            if !anchor.starts_with("_TocB") || !names.insert(anchor.clone()) {
                return Err(super::convert_fail("目录书签来源不明确，请更新目录后重试"));
            }
            while occupied_ids.contains(&next_id) {
                next_id += 1;
            }
            occupied_ids.insert(next_id);
            result.entry(*index).or_default().push(format!(
                r#"<w:bookmarkStart w:id="{next_id}" w:name="{}"/><w:bookmarkEnd w:id="{next_id}"/>"#,
                escape_xml_attr(anchor)
            ));
        }
    }
    Ok(result)
}

pub(super) fn add_paragraph_bookmarks(xml: &mut String, markers: &[String]) {
    if markers.is_empty() {
        return;
    }
    let Some(root) = direct_child_elements(xml).into_iter().next() else {
        return;
    };
    if root.name != "w:p" || root.self_closing {
        return;
    }
    let inner = root.inner_xml(xml);
    let offset =
        root.inner_start + find_first_child(inner, "w:pPr").map_or(0, |span| span.close_end);
    xml.insert_str(offset, &markers.concat());
}

pub(super) fn restore_toc_bookmarks(xml: &mut String, raw: &str) {
    let Some(root) = direct_child_elements(raw).into_iter().next() else {
        return;
    };
    let inner = root.inner_xml(raw);
    let children = direct_child_elements(inner);
    let mut starts = Vec::new();
    let mut ends = Vec::new();
    for (index, start) in children.iter().enumerate() {
        if start.name != "w:bookmarkStart" {
            continue;
        }
        let open = start.open_tag(inner);
        if !xml_attr(open, "w:name").is_some_and(|name| name.starts_with("_Toc")) {
            continue;
        }
        let Some(id) = xml_attr(open, "w:id") else {
            continue;
        };
        let Some((end_index, end)) =
            children
                .iter()
                .enumerate()
                .skip(index + 1)
                .find(|(_, end)| {
                    end.name == "w:bookmarkEnd"
                        && xml_attr(end.open_tag(inner), "w:id").as_deref() == Some(&id)
                })
        else {
            continue;
        };
        if end_index == index + 1 {
            starts.push(inner[start.open_start..end.close_end].to_owned());
        } else {
            starts.push(start.full_xml(inner).to_owned());
            ends.push((end_index, end.full_xml(inner)));
        }
    }
    if !ends.is_empty() {
        ends.sort_by_key(|(index, _)| *index);
        if let Some(end) = xml.rfind("</w:p>") {
            xml.insert_str(
                end,
                &ends.into_iter().map(|(_, xml)| xml).collect::<String>(),
            );
        }
    }
    add_paragraph_bookmarks(xml, &starts);
}
