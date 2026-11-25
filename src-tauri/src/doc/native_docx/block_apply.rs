//! DOC-CONVERT · 结构化块变更应用（S10-3b）。
//!
//! 入参是"块级变更集"（结构化载荷），按 `docxIndex` 定位既有块：
//! - `update`：用新块模型重生成该块 OOXML（传原 XML 以保留未表达样式）；
//! - `delete`：移除该块切片；
//! - `insert`：在锚点块之后插入新块（无锚点则插到文首）。
//!
//! 未改动的块始终沿用原文切片，保持字节不变。当前只处理段落类块
//! （paragraph / heading / blockquote / callout / listItem）；其余类型显式报错，
//! 由调用方回退整篇 HTML 保存。

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde_json::Value;

use super::archive::{
    prepare_package, read_package, write_package_splicing_base, PackagePartUpdates,
};
use super::blocks::{NormalizedParagraph, NormalizedRun, NormalizedTable, NormalizedTableCell};
use super::styles::ListKind;
use super::body::split_document_body;
use super::package::PackageBuilderState;
use super::read::parse_docx_bytes_to_raw_html_and_context;
use super::write_blocks::{generate_paragraph_ooxml, generate_table_ooxml};
use super::{convert_fail, IpcError};

/// 应用块级变更集，返回新的 docx 字节。
pub(crate) fn apply_block_changes(
    base_docx: &[u8],
    changes: &Value,
    media_dir: Option<&Path>,
) -> Result<Vec<u8>, IpcError> {
    let loaded = read_package(base_docx)?;
    let (raw_html, ctx, _elements, _metrics, page_setup, _sect_pr) =
        parse_docx_bytes_to_raw_html_and_context(base_docx, media_dir)?;
    let orig_parsed = super::html::parse_html_to_top_blocks(&raw_html);
    let mut orig_paragraphs: HashMap<usize, NormalizedParagraph> = HashMap::new();
    for b in orig_parsed {
        if let (Some(idx), super::blocks::NormalizedBlockContent::Paragraph(p)) =
            (b.docx_index, b.content)
        {
            orig_paragraphs.insert(idx, p);
        }
    }
    let (body_prefix, elements, sect_pr_xml, body_suffix) =
        split_document_body(&loaded.base_document_xml)?;
    let mut state = PackageBuilderState::new(&ctx, loaded.existing_media.clone());
    state.reserve_drawing_ids(&loaded.base_document_xml)?;
    // 目录重生成需要分节 tab stop（与打开链同一取值）。
    let toc_tab_stop = page_setup
        .layout
        .as_ref()
        .and_then(|layout| layout.sections.first())
        .map(super::toc::toc_tab_stop)
        .unwrap_or(8306);

    let total = elements.len();
    let mut updates: HashMap<usize, Value> = HashMap::new();
    let mut deletes: HashSet<usize> = HashSet::new();
    let mut inserts_after: HashMap<Option<usize>, Vec<Value>> = HashMap::new();

    let list = changes
        .get("changes")
        .and_then(Value::as_array)
        .ok_or_else(|| convert_fail("DOC_BLOCK_CHANGES_INVALID"))?;
    for change in list {
        let op = change.get("op").and_then(Value::as_str).unwrap_or("");
        match op {
            "update" => {
                let index = require_index(change, "docxIndex", total)?;
                updates.insert(index, change.get("block").cloned().unwrap_or(Value::Null));
            }
            "delete" => {
                let index = require_index(change, "docxIndex", total)?;
                deletes.insert(index);
            }
            "insert" => {
                let anchor = match change.get("afterDocxIndex").and_then(Value::as_u64) {
                    Some(_) => Some(require_index(change, "afterDocxIndex", total)?),
                    None => None,
                };
                inserts_after
                    .entry(anchor)
                    .or_default()
                    .push(change.get("block").cloned().unwrap_or(Value::Null));
            }
            other => {
                return Err(convert_fail(format!(
                    "DOC_BLOCK_CHANGES_UNKNOWN_OP: {other}"
                )))
            }
        }
    }

    let mut body_inner = String::new();
    if let Some(blocks) = inserts_after.get(&None) {
        for block in blocks {
            body_inner.push_str(&render_block(block, None, None, &mut state, media_dir, toc_tab_stop)?);
        }
    }
    for (index, element) in elements.iter().enumerate() {
        if (deletes.contains(&index) || updates.contains_key(&index))
            && element.raw_xml.contains("<c:chart")
            && super::chart::read(&element.raw_xml, &ctx).is_none()
        {
            return Err(convert_fail("来源图表受保护"));
        }
        if !deletes.contains(&index) {
            match updates.get(&index) {
                Some(block) => {
                    let generated = render_block(
                        block,
                        Some(&element.raw_xml),
                        orig_paragraphs.get(&index),
                        &mut state,
                        media_dir,
                        toc_tab_stop,
                    )?;
                    body_inner.push_str(&element.leading_markers);
                    body_inner.push_str(&generated);
                    body_inner.push_str(&element.trailing_markers);
                }
                None => body_inner.push_str(&element.full_slice_with_markers()),
            }
        }
        if let Some(blocks) = inserts_after.get(&Some(index)) {
            for block in blocks {
                body_inner.push_str(&render_block(block, None, None, &mut state, media_dir, toc_tab_stop)?);
            }
        }
    }
    body_inner.push_str(&sect_pr_xml);
    let new_document_xml = format!("{body_prefix}{body_inner}{body_suffix}");

    let entries = prepare_package(
        loaded.zip_entries,
        state,
        loaded.has_numbering_xml,
        PackagePartUpdates {
            new_document_xml,
            updated_settings_xml: None,
        },
    );
    write_package_splicing_base(base_docx, entries, &loaded.original_fingerprints)
}

fn require_index(change: &Value, key: &str, total: usize) -> Result<usize, IpcError> {
    let index = change
        .get(key)
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .ok_or_else(|| convert_fail(format!("DOC_BLOCK_CHANGES_MISSING_INDEX: {key}")))?;
    if index >= total {
        return Err(convert_fail(format!(
            "DOC_BLOCK_CHANGES_INDEX_OUT_OF_RANGE: {index} >= {total}"
        )));
    }
    Ok(index)
}

fn render_block(
    block: &Value,
    original_xml: Option<&str>,
    orig_paragraph: Option<&NormalizedParagraph>,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
    toc_tab_stop: u32,
) -> Result<String, IpcError> {
    if block["kind"] == "columnChart" {
        let rows: super::chart::Columns = serde_json::from_value(block["columns"].clone()).map_err(|e| convert_fail(format!("柱状图数据无效: {e}")))?;
        return super::chart::write(&rows, original_xml, state);
    }
    if block.get("kind").and_then(Value::as_str) == Some("shape") {
        let geometry = serde_json::from_value(block["shape"].clone()).map_err(|e| convert_fail(format!("形状属性无效: {e}")))?;
        return super::shape_write::write_shape(&geometry, original_xml, state);
    }
    if block.get("kind").and_then(Value::as_str) == Some("toc") {
        return render_toc(block, toc_tab_stop);
    }
    if block.get("kind").and_then(Value::as_str) == Some("coverPage") {
        return render_cover(block, original_xml, state, media_dir);
    }
    if block.get("kind").and_then(Value::as_str) == Some("table") {
        let table = block_to_table(block)?;
        return generate_table_ooxml(&table, original_xml, state, media_dir);
    }
    let paragraph = block_to_paragraph(block)?;
    if let (Some(raw), Some(orig_p)) = (original_xml, orig_paragraph) {
        if let Some(patched) =
            super::text_patch::try_patch_paragraph_text_in_place(raw, orig_p, &paragraph)
        {
            return Ok(patched);
        }
    }
    generate_paragraph_ooxml(&paragraph, original_xml, state, media_dir)
}

/// 目录：按条目整块重生成（与打开侧同一生成器与 tab stop）。
fn render_toc(block: &Value, tab_stop: u32) -> Result<String, IpcError> {
    let toc = block
        .get("toc")
        .ok_or_else(|| convert_fail("DOC_BLOCK_TOC_PAYLOAD_MISSING"))?;
    let title = toc.get("title").and_then(Value::as_str).unwrap_or("目录");
    let max_level = toc
        .get("maxLevel")
        .and_then(Value::as_u64)
        .unwrap_or(3)
        .clamp(1, 6) as u8;
    let entries: Vec<super::toc::TocEntryItem> = toc
        .get("entries")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| serde_json::from_value(item.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    Ok(super::toc::generate_toc_sdt_ooxml(title, max_level, &entries, tab_stop))
}

/// 封面：导入封面按行打文本补丁（与 HTML 保存同一策略）；Binder 生成封面需整块重生成，暂回退。
fn render_cover(
    block: &Value,
    original_xml: Option<&str>,
    state: &mut PackageBuilderState,
    media_dir: Option<&Path>,
) -> Result<String, IpcError> {
    let cover = block
        .get("cover")
        .ok_or_else(|| convert_fail("DOC_BLOCK_COVER_PAYLOAD_MISSING"))?;
    if cover.get("owned").and_then(Value::as_bool).unwrap_or(false) {
        // Binder 生成封面：按行模型整块重生成（样式由行 presentation 反解）。
        let lines = cover_lines(cover)?;
        if lines.is_empty() {
            return Err(convert_fail("DOC_BLOCK_COVER_LINES_MISSING"));
        }
        let page_break = cover
            .get("pageBreak")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        return super::sdt::generate_cover_sdt_from_lines(&lines, page_break, state, media_dir);
    }
    let raw = original_xml.ok_or_else(|| convert_fail("DOC_BLOCK_COVER_ORIGINAL_MISSING"))?;
    let texts: Vec<String> = cover
        .get("lines")
        .and_then(Value::as_array)
        .map(|lines| {
            lines
                .iter()
                .map(|line| line.get("text").and_then(Value::as_str).unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default();
    super::sdt::patch_cover_page_sdt(raw, &texts)
}

/// 行 presentation 的 CSS 声明 → 段落样式（对齐/字号/颜色/间距/行高）。
fn apply_cover_style(paragraph: &mut NormalizedParagraph, style: &str) {
    for part in style.split(';') {
        let Some(colon) = part.find(':') else { continue };
        let key = part[..colon].trim().to_ascii_lowercase();
        let value = part[colon + 1..].trim();
        if value.is_empty() {
            continue;
        }
        match key.as_str() {
            "text-align" if value != "left" => paragraph.align = Some(value.to_string()),
            "font-size" => paragraph.style_font_size_half_pt = pt_to_half_pt(value),
            "font-family" => paragraph.style_font_family = Some(value.trim_matches('"').to_string()),
            "color" => paragraph.style_color = hex_of(value),
            "background-color" => paragraph.shading_hex = hex_of(value),
            "margin-top" => paragraph.space_before_twips = pt_to_twips(value),
            "margin-bottom" => paragraph.space_after_twips = pt_to_twips(value),
            "margin-left" => paragraph.indent_left_twips = pt_to_twips(value),
            "text-indent" => {
                paragraph.indent_first_line_twips = pt_to_twips(value).map(|twips| twips as i32)
            }
            "line-height" => {
                paragraph.line_height_240 = as_f64(&Value::String(value.to_string()))
                    .map(|mult| (mult * 240.0).round().max(0.0) as u32)
            }
            _ => {}
        }
    }
}

fn cover_lines(cover: &Value) -> Result<Vec<super::blocks::CoverLine>, IpcError> {
    let mut lines: Vec<super::blocks::CoverLine> = Vec::new();
    for line in cover
        .get("lines")
        .and_then(Value::as_array)
        .unwrap_or(&Vec::new())
    {
        let style = line.get("style").and_then(Value::as_str).unwrap_or("");
        let mut paragraph = NormalizedParagraph::default();
        apply_cover_style(&mut paragraph, style);
        if let Some(runs) = line.get("runs").and_then(Value::as_array) {
            for run in runs {
                paragraph.runs.push(run_to_normalized(run)?);
            }
        }
        if paragraph.runs.is_empty() {
            let text = line.get("text").and_then(Value::as_str).unwrap_or("");
            if !text.is_empty() {
                paragraph.runs.push(NormalizedRun::Text {
                    text: text.to_string(),
                    bold: false,
                    italic: false,
                    underline: false,
                    strike: false,
                    vert_align: None,
                    code: false,
                    color: None,
                    highlight: None,
                    font_size_half_pt: None,
                    font_family: None,
                    link_href: None,
                });
            }
        }
        lines.push(super::blocks::CoverLine {
            field: line.get("field").and_then(Value::as_str).map(str::to_string),
            editable: line.get("editable").and_then(Value::as_bool).unwrap_or(false),
            tag: line.get("tag").and_then(Value::as_str).unwrap_or("p").to_string(),
            style: style.to_string(),
            text: line.get("text").and_then(Value::as_str).unwrap_or("").to_string(),
            paragraph,
        });
    }
    Ok(lines)
}

fn block_to_table(block: &Value) -> Result<NormalizedTable, IpcError> {
    let table = block
        .get("table")
        .ok_or_else(|| convert_fail("DOC_BLOCK_TABLE_PAYLOAD_MISSING"))?;
    let col_widths_px = table
        .get("colWidthsPx")
        .and_then(Value::as_array)
        .map(|widths| {
            widths
                .iter()
                .map(|width| width.as_u64().map(|value| value as u32))
                .collect()
        })
        .unwrap_or_default();
    let rows_json = table
        .get("rows")
        .and_then(Value::as_array)
        .ok_or_else(|| convert_fail("DOC_BLOCK_TABLE_ROWS_MISSING"))?;
    let mut rows: Vec<Vec<NormalizedTableCell>> = Vec::new();
    let mut row_headers: Vec<Option<bool>> = Vec::new();
    for row in rows_json {
        row_headers.push(row.get("repeatHeader").and_then(Value::as_bool));
        let mut cells: Vec<NormalizedTableCell> = Vec::new();
        for cell in row.get("cells").and_then(Value::as_array).unwrap_or(&Vec::new()) {
            let mut paragraphs: Vec<NormalizedParagraph> = Vec::new();
            for child in cell.get("blocks").and_then(Value::as_array).unwrap_or(&Vec::new()) {
                paragraphs.push(block_to_paragraph(child)?);
            }
            cells.push(NormalizedTableCell {
                is_header: cell.get("isHeader").and_then(Value::as_bool).unwrap_or(false),
                colspan: cell.get("colspan").and_then(Value::as_u64).unwrap_or(1).max(1) as usize,
                rowspan: cell.get("rowspan").and_then(Value::as_u64).unwrap_or(1).max(1) as usize,
                shading_hex: cell.get("shading").and_then(Value::as_str).and_then(hex_of),
                paragraphs,
            });
        }
        rows.push(cells);
    }
    let border_style = table
        .get("borderStyle")
        .and_then(Value::as_str)
        .filter(|v| matches!(*v, "grid" | "horizontal" | "none"))
        .map(str::to_string);
    Ok(NormalizedTable {
        row_headers,
        col_widths_px,
        border_style,
        rows,
    })
}

fn as_f64(value: &Value) -> Option<f64> {
    value.as_f64().or_else(|| value.as_str()?.parse::<f64>().ok())
}

fn pt_to_twips(value: &str) -> Option<u32> {
    let raw = value.trim();
    let number = raw.strip_suffix("pt")?.trim().parse::<f64>().ok()?;
    Some((number * 20.0).round().max(0.0) as u32)
}

fn pt_to_half_pt(value: &str) -> Option<u32> {
    let raw = value.trim();
    let number = raw.strip_suffix("pt")?.trim().parse::<f64>().ok()?;
    Some((number * 2.0).round().max(1.0) as u32)
}

fn hex_of(value: &str) -> Option<String> {
    let trimmed = value.trim().trim_start_matches('#');
    if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Some(trimmed.to_ascii_uppercase());
    }
    None
}

fn block_to_paragraph(block: &Value) -> Result<NormalizedParagraph, IpcError> {
    let kind = block.get("kind").and_then(Value::as_str).unwrap_or("paragraph");
    let mut paragraph = NormalizedParagraph::default();
    match kind {
        "paragraph" | "blockquote" | "callout" | "listItem" => {}
        "heading" => {
            let level = block.get("headingLevel").and_then(Value::as_u64).unwrap_or(1);
            paragraph.heading_level = Some(level.clamp(1, 6) as u8);
        }
        other => {
            return Err(convert_fail(format!(
                "DOC_BLOCK_UNSUPPORTED: {other}"
            )))
        }
    }
    paragraph.is_quote = kind == "blockquote";
    paragraph.is_callout = kind == "callout";
    if kind == "callout" {
        if let Some(callout) = block.get("callout") {
            paragraph.callout_border_color = callout
                .get("borderColor")
                .and_then(Value::as_str)
                .and_then(hex_of);
            paragraph.callout_border_styles = callout
                .get("borderStyles")
                .and_then(Value::as_str)
                .map(str::to_string);
        }
    }

    if let Some(style) = block.get("style") {
        paragraph.align = style
            .get("textAlign")
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|value| value != "left");
        paragraph.style_id = style
            .get("docxStyleId")
            .and_then(Value::as_str)
            .map(str::to_string);
        paragraph.style_role = style
            .get("docxStyleRole")
            .and_then(Value::as_str)
            .map(str::to_string);
        paragraph.style_color = style
            .get("styleColor")
            .and_then(Value::as_str)
            .and_then(hex_of);
        paragraph.style_font_size_half_pt = style
            .get("styleFontSize")
            .and_then(Value::as_str)
            .and_then(pt_to_half_pt);
        paragraph.style_font_family = style
            .get("styleFontFamily")
            .and_then(Value::as_str)
            .map(str::to_string);
        if let Some(line_height) = style.get("lineHeight") {
            let raw = line_height.as_str().unwrap_or("").trim().to_string();
            if let Some(pt) = raw.strip_suffix("pt") {
                // 固定行距：pt → twips，并带上 exact 规则。
                paragraph.line_height_240 = pt.trim().parse::<f64>().ok().map(|value| {
                    (value * 20.0).round().max(0.0) as u32
                });
                paragraph.line_rule = Some("exact".to_string());
            } else if let Some(value) = as_f64(line_height) {
                paragraph.line_height_240 = Some((value * 240.0).round().max(0.0) as u32);
            }
        }
        paragraph.space_before_twips = style
            .get("marginTop")
            .and_then(Value::as_str)
            .and_then(pt_to_twips);
        paragraph.space_after_twips = style
            .get("marginBottom")
            .and_then(Value::as_str)
            .and_then(pt_to_twips);
        paragraph.indent_left_twips = style
            .get("marginLeft")
            .and_then(Value::as_str)
            .and_then(pt_to_twips);
        paragraph.indent_right_twips = style
            .get("marginRight")
            .and_then(Value::as_str)
            .and_then(pt_to_twips);
        paragraph.indent_first_line_twips = style
            .get("textIndent")
            .and_then(Value::as_str)
            .and_then(pt_to_twips)
            .map(|value| value as i32);
        paragraph.shading_hex = style
            .get("backgroundColor")
            .and_then(Value::as_str)
            .and_then(hex_of);
        paragraph.border_bottom_color = style
            .get("borderBottom")
            .and_then(Value::as_str)
            .and_then(hex_of);
        paragraph.keep_next = style.get("keepNext").and_then(Value::as_bool);
        paragraph.keep_lines = style.get("keepLines").and_then(Value::as_bool);
        paragraph.widow_control = style.get("widowControl").and_then(Value::as_bool);
        paragraph.page_break_before = style
            .get("pageBreakBefore")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if let Some(bookmarks) = style.get("tocBookmarks").and_then(Value::as_array) {
            paragraph.toc_bookmarks = bookmarks
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect();
        }
    }

    if let Some(list) = block.get("list") {
        paragraph.list_kind = Some(match list.get("kind").and_then(Value::as_str) {
            Some("ordered") => ListKind::Ordered,
            _ => ListKind::Bullet,
        });
        paragraph.list_level = list
            .get("level")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .min(8) as u8;
        paragraph.list_type = list
            .get("type")
            .and_then(Value::as_str)
            .map(str::to_string);
        paragraph.list_start = list
            .get("start")
            .and_then(Value::as_u64)
            .and_then(|value| u32::try_from(value).ok());
        // 编号层级负责缩进；段落本身仍承载行高和段前后距。
        paragraph.indent_left_twips = None;
        paragraph.indent_right_twips = None;
        paragraph.indent_first_line_twips = None;
    }

    let runs = block
        .get("runs")
        .and_then(Value::as_array)
        .ok_or_else(|| convert_fail("DOC_BLOCK_CHANGES_RUNS_MISSING"))?;
    for run in runs {
        paragraph.runs.push(run_to_normalized(run)?);
    }
    Ok(paragraph)
}

fn run_to_normalized(run: &Value) -> Result<NormalizedRun, IpcError> {
    match run.get("kind").and_then(Value::as_str).unwrap_or("") {
        "text" => {
            let marks = run.get("marks");
            let flag = |key: &str| {
                marks
                    .and_then(|value| value.get(key))
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
            };
            let text_of = |key: &str| {
                marks
                    .and_then(|value| value.get(key))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            };
            Ok(NormalizedRun::Text {
                text: run.get("text").and_then(Value::as_str).unwrap_or("").to_string(),
                bold: flag("bold"),
                italic: flag("italic"),
                underline: flag("underline"),
                strike: flag("strike"),
                vert_align: None,
                code: flag("code"),
                color: text_of("color").and_then(|value| hex_of(&value)),
                highlight: text_of("highlight").and_then(|value| hex_of(&value)),
                font_size_half_pt: text_of("fontSize").and_then(|value| pt_to_half_pt(&value)),
                font_family: text_of("fontFamily"),
                link_href: text_of("link"),
            })
        }
        "image" => {
            let src = run.get("src").and_then(Value::as_str).unwrap_or("").to_string();
            if src.is_empty() {
                return Err(convert_fail("DOC_BLOCK_IMAGE_SRC_MISSING"));
            }
            let px_to_emu = |value: &Value| -> Option<u64> {
                value
                    .as_str()?
                    .trim()
                    .trim_end_matches("px")
                    .parse::<f64>()
                    .ok()
                    .map(|px| (px * 9525.0).round().max(1.0) as u64)
            };
            Ok(NormalizedRun::Image {
                src,
                alt: run.get("alt").and_then(Value::as_str).unwrap_or("").to_string(),
                width_emu: run.get("width").and_then(px_to_emu),
                height_emu: run.get("height").and_then(px_to_emu),
                crop_pct: None,
            })
        }
        "lineBreak" => Ok(NormalizedRun::LineBreak),
        "pageBreak" => Ok(NormalizedRun::PageBreak),
        "math" => Ok(NormalizedRun::Math {
            latex: run.get("latex").and_then(Value::as_str).unwrap_or("").to_string(),
            display: run.get("display").and_then(Value::as_bool).unwrap_or(false),
        }),
        other => Err(convert_fail(format!(
            "DOC_BLOCK_UNSUPPORTED_RUN: {other}"
        ))),
    }
}
