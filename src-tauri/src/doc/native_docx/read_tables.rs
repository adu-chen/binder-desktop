//! DOC-CONVERT · 表格合并、底纹与列宽 HTML 解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

#[cfg(test)]
use super::blocks::{
    NormalizedBlockContent, NormalizedParagraph, NormalizedTable, NormalizedTableCell,
    NormalizedTopBlock,
};
use super::body::OpenMetrics;
use super::read_paragraphs::read_paragraph_properties;
use super::read_runs::render_paragraph_children_html;
#[cfg(test)]
use super::read_runs::{flatten_paragraph_children, read_paragraph_children};
use super::styles::{resolve_shading_color_from_open_tag, DocxPackageContext};
use super::xml::{direct_child_elements, find_first_child, xml_attr};

#[derive(Debug, Clone)]
enum RawVmerge {
    None,
    Restart,
    Continue,
}

#[derive(Debug, Clone)]
struct RawParsedCell {
    col_start: usize,
    colspan: usize,
    vmerge: RawVmerge,
    /// 带 `#` 前缀，直接用于 HTML 属性与内联样式。
    shading_hex: Option<String>,
    width_twips: Option<u32>,
    /// 单元格内每个 `w:p` 的内部 XML：HTML 与块两条消费路径各自解析一次，避免重复计数统计指标。
    paragraph_inner: Vec<String>,
}

struct ParsedTable {
    grid_widths_twips: Vec<u32>,
    rows: Vec<(bool, Vec<RawParsedCell>)>,
}

fn parse_table_raw(tbl_inner: &str, ctx: &DocxPackageContext, metrics: &mut OpenMetrics) -> ParsedTable {
    let mut grid_widths_twips: Vec<u32> = Vec::new();
    if let Some(grid_el) = find_first_child(tbl_inner, "w:tblGrid") {
        let g_inner = grid_el.inner_xml(tbl_inner);
        for gc in direct_child_elements(g_inner) {
            if gc.name == "w:gridCol" {
                if let Some(w) =
                    xml_attr(gc.open_tag(g_inner), "w:w").and_then(|v| v.parse::<u32>().ok())
                {
                    if w > 0 {
                        grid_widths_twips.push(w);
                    }
                }
            }
        }
    }

    let mut raw_rows: Vec<(bool, Vec<RawParsedCell>)> = Vec::new();
    for row_el in direct_child_elements(tbl_inner) {
        if row_el.name != "w:tr" {
            continue;
        }
        let tr_inner = row_el.inner_xml(tbl_inner);
        let is_header = find_first_child(tr_inner, "w:trPr")
            .and_then(|trpr| find_first_child(trpr.inner_xml(tr_inner), "w:tblHeader"))
            .is_some();
        let mut cells = Vec::new();
        let mut col_cursor = 0usize;
        for cell_el in direct_child_elements(tr_inner) {
            if cell_el.name != "w:tc" {
                continue;
            }
            let tc_inner = cell_el.inner_xml(tr_inner);
            let mut colspan = 1usize;
            let mut vmerge = RawVmerge::None;
            let mut shading_hex = None;
            let mut width_twips = None;
            if let Some(tcpr) = find_first_child(tc_inner, "w:tcPr") {
                let tcpr_inner = tcpr.inner_xml(tc_inner);
                if let Some(gs) = find_first_child(tcpr_inner, "w:gridSpan") {
                    if let Some(n) = xml_attr(gs.open_tag(tcpr_inner), "w:val")
                        .and_then(|v| v.parse::<usize>().ok())
                    {
                        colspan = n.max(1);
                    }
                }
                if let Some(tcw) = find_first_child(tcpr_inner, "w:tcW") {
                    let tcw_open = tcw.open_tag(tcpr_inner);
                    let w_type = xml_attr(tcw_open, "w:type").unwrap_or_else(|| "dxa".to_string());
                    if w_type == "dxa" {
                        if let Some(w) =
                            xml_attr(tcw_open, "w:w").and_then(|v| v.parse::<u32>().ok())
                        {
                            if w > 0 {
                                width_twips = Some(w);
                            }
                        }
                    }
                }
                if let Some(vm) = find_first_child(tcpr_inner, "w:vMerge") {
                    let val = xml_attr(vm.open_tag(tcpr_inner), "w:val")
                        .unwrap_or_else(|| "continue".to_string());
                    if val.eq_ignore_ascii_case("restart") {
                        vmerge = RawVmerge::Restart;
                    } else {
                        vmerge = RawVmerge::Continue;
                    }
                }
                if let Some(shd) = find_first_child(tcpr_inner, "w:shd") {
                    let shd_open = shd.open_tag(tcpr_inner);
                    let shd_val = xml_attr(shd_open, "w:val").unwrap_or_default();
                    let has_pattern = !shd_val.is_empty()
                        && !matches!(
                            shd_val.to_ascii_lowercase().as_str(),
                            "clear" | "nil" | "none" | "auto"
                        );
                    if !has_pattern {
                        if let Some(hex) = resolve_shading_color_from_open_tag(shd_open, &ctx.theme)
                        {
                            metrics.cell_shading.detected_shaded_cells += 1;
                            metrics.cell_shading.restored_cells += 1;
                            shading_hex = Some(format!("#{hex}"));
                        } else {
                            let has_explicit_fill = xml_attr(shd_open, "w:fill").is_some_and(|f| {
                                let t = f.trim();
                                !t.is_empty()
                                    && !t.eq_ignore_ascii_case("auto")
                                    && !t.eq_ignore_ascii_case("FFFFFF")
                                    && !t.eq_ignore_ascii_case("000000")
                            }) || xml_attr(shd_open, "w:themeFill")
                                .is_some();
                            if has_explicit_fill {
                                metrics.cell_shading.detected_shaded_cells += 1;
                            }
                        }
                    } else {
                        metrics.cell_shading.detected_shaded_cells += 1;
                    }
                }
            }
            let paragraph_inner: Vec<String> = direct_child_elements(tc_inner)
                .into_iter()
                .filter(|p_el| p_el.name == "w:p")
                .map(|p_el| p_el.inner_xml(tc_inner).to_string())
                .collect();
            cells.push(RawParsedCell {
                col_start: col_cursor,
                colspan,
                vmerge,
                shading_hex,
                width_twips,
                paragraph_inner,
            });
            col_cursor += colspan;
        }
        raw_rows.push((is_header, cells));
    }

    ParsedTable { grid_widths_twips, rows: raw_rows }
}

fn resolve_table_columns(table: &ParsedTable) -> (usize, Vec<Option<u32>>) {
    let max_cols = table
        .rows
        .iter()
        .map(|(_, row)| row.iter().map(|c| c.colspan).sum::<usize>())
        .max()
        .unwrap_or(0)
        .max(table.grid_widths_twips.len());
    let mut resolved_col_px: Vec<Option<u32>> = vec![None; max_cols];
    for (idx, tw) in table.grid_widths_twips.iter().enumerate() {
        if idx < max_cols {
            resolved_col_px[idx] = Some(twips_to_px(*tw));
        }
    }
    for (_, row) in &table.rows {
        for cell in row {
            if cell.colspan == 1
                && cell.col_start < max_cols
                && resolved_col_px[cell.col_start].is_none()
            {
                if let Some(tw) = cell.width_twips {
                    resolved_col_px[cell.col_start] = Some(twips_to_px(tw));
                }
            }
        }
    }
    (max_cols, resolved_col_px)
}

/// vMerge restart 的行跨度：向下数连续 `Continue` 单元格。
fn cell_rowspan(table: &ParsedTable, row_index: usize, cell: &RawParsedCell) -> usize {
    if !matches!(cell.vmerge, RawVmerge::Restart) {
        return 1;
    }
    let mut rowspan = 1usize;
    for next_row in (row_index + 1)..table.rows.len() {
        let next_cell = table.rows[next_row]
            .1
            .iter()
            .find(|c| c.col_start == cell.col_start && c.colspan == cell.colspan);
        match next_cell {
            Some(next) if matches!(next.vmerge, RawVmerge::Continue) => rowspan += 1,
            _ => break,
        }
    }
    rowspan
}


fn twips_to_px(twips: u32) -> u32 {
    ((twips as f64) / 15.0).round().max(24.0) as u32
}

pub(super) fn protected_table_kind(xml: &str) -> Option<&'static str> {
    if let Some(kind) = super::body::detect_protected_kind("w:tbl", xml) {
        return Some(kind);
    }
    let table = direct_child_elements(xml).into_iter().next()?;
    let body = table.inner_xml(xml);
    if body.contains("<m:oMath")
        || body.contains("<w:cellIns")
        || body.contains("<w:cellDel")
        || body.contains("<w:cellMerge")
        || body.contains("<w:tblPrChange")
        || body.contains("<w:trPrChange")
        || body.contains("<w:tcPrChange")
    {
        return Some("table");
    }
    for row in direct_child_elements(body) {
        if matches!(row.name.as_str(), "w:tblPr" | "w:tblGrid") {
            continue;
        }
        if row.name != "w:tr" {
            return Some("table");
        }
        for cell in direct_child_elements(row.inner_xml(body)) {
            let inner = row.inner_xml(body);
            if matches!(cell.name.as_str(), "w:trPr" | "w:tblPrEx") {
                continue;
            }
            if cell.name != "w:tc"
                || direct_child_elements(cell.inner_xml(inner))
                    .iter()
                    .any(|part| !matches!(part.name.as_str(), "w:p" | "w:tcPr"))
            {
                return Some("table");
            }
        }
    }
    None
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-011
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=tableXmlAndDocxPackageContext | out=tableHtmlWithMergeShadingAndColumnWidths | consumer=parse_docx_bytes_to_raw_html_and_context
 */

/// 从 `<w:tblPr>/<w:tblBorders>` 推导 Binder 边框预设（`horizontal` 三线表 / `none` 无边框）。
fn detect_table_border_style(tbl_inner: &str) -> Option<String> {
    let pr = find_first_child(tbl_inner, "w:tblPr")?;
    let pr_inner = pr.inner_xml(tbl_inner);
    let borders = find_first_child(pr_inner, "w:tblBorders")?;
    let b_inner = borders.inner_xml(pr_inner);
    let side_is_none = |name: &str| -> bool {
        find_first_child(b_inner, name)
            .and_then(|el| xml_attr(el.open_tag(b_inner), "w:val"))
            .is_some_and(|v| v.eq_ignore_ascii_case("none") || v.eq_ignore_ascii_case("nil"))
    };
    let side_present_non_none = |name: &str| -> bool {
        find_first_child(b_inner, name)
            .and_then(|el| xml_attr(el.open_tag(b_inner), "w:val"))
            .is_some_and(|v| !v.eq_ignore_ascii_case("none") && !v.eq_ignore_ascii_case("nil"))
    };
    let all_none = ["w:top", "w:left", "w:bottom", "w:right", "w:insideH", "w:insideV"]
        .iter()
        .all(|s| side_is_none(s));
    if all_none {
        return Some("none".to_string());
    }
    if side_is_none("w:left")
        && side_is_none("w:right")
        && side_is_none("w:insideV")
        && (side_present_non_none("w:top") || side_present_non_none("w:bottom"))
    {
        return Some("horizontal".to_string());
    }
    None
}

pub(super) fn render_table_top_block(
    docx_index: usize,
    raw_tbl_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> String {
    let Some(tbl_span) = direct_child_elements(raw_tbl_xml).into_iter().next() else {
        return format!(r#"<table data-docx-index="{docx_index}"><tbody></tbody></table>"#);
    };
    let tbl_inner = tbl_span.inner_xml(raw_tbl_xml);
    let table = parse_table_raw(tbl_inner, ctx, metrics);
    let (max_cols, resolved_col_px) = resolve_table_columns(&table);

    let colgroup_html = if max_cols > 0 && resolved_col_px.iter().all(|w| w.is_some()) {
        let cols: String = resolved_col_px
            .iter()
            .filter_map(|w| w.map(|px| format!(r#"<col style="width: {px}px">"#)))
            .collect();
        format!("<colgroup>{cols}</colgroup>")
    } else {
        String::new()
    };

    let mut rows_html = String::new();
    for (row_index, (is_header, cells)) in table.rows.iter().enumerate() {
        let cell_tag = if *is_header { "th" } else { "td" };
        let mut tr_inner_html = String::new();
        for cell in cells {
            if matches!(cell.vmerge, RawVmerge::Continue) {
                continue;
            }
            let rowspan = cell_rowspan(&table, row_index, cell);
            let mut attrs = String::new();
            if cell.colspan > 1 {
                attrs.push_str(&format!(r#" colspan="{}""#, cell.colspan));
            }
            if rowspan > 1 {
                attrs.push_str(&format!(r#" rowspan="{}""#, rowspan));
            }
            let cell_col_widths: Vec<String> = (cell.col_start..cell.col_start + cell.colspan)
                .filter_map(|ci| {
                    resolved_col_px
                        .get(ci)
                        .and_then(|v| *v)
                        .map(|px| px.to_string())
                })
                .collect();
            if cell_col_widths.len() == cell.colspan && !cell_col_widths.is_empty() {
                attrs.push_str(&format!(r#" colwidth="{}""#, cell_col_widths.join(",")));
            }
            if let Some(ref hex) = cell.shading_hex {
                attrs.push_str(&format!(
                    r#" data-binder-cell-shading="{hex}" style="background-color:{hex}""#
                ));
            }
            let mut cell_paragraphs: Vec<String> = Vec::new();
            for p_inner in &cell.paragraph_inner {
                let ppr = read_paragraph_properties(p_inner, ctx);
                let p_html = render_paragraph_children_html(p_inner, ctx, metrics);
                let mut p_styles = Vec::new();
                if let Some(ref a) = ppr.align {
                    if a != "left" {
                        p_styles.push(format!("text-align: {a}"));
                    }
                }
                if let Some(ref shd) = ppr.shading_hex {
                    p_styles.push(format!("background-color: #{shd}"));
                }
                let align_attr = if p_styles.is_empty() {
                    String::new()
                } else {
                    format!(r#" style="{}""#, p_styles.join("; "))
                };
                cell_paragraphs.push(format!("<p{align_attr}>{p_html}</p>"));
            }
            if cell_paragraphs.is_empty() {
                cell_paragraphs.push("<p></p>".to_string());
            }
            tr_inner_html.push_str(&format!(
                "<{cell_tag}{attrs}>{}</{cell_tag}>",
                cell_paragraphs.join("")
            ));
        }
        rows_html.push_str(&format!(
            r#"<tr data-repeat-header="{}">{tr_inner_html}</tr>"#,
            u8::from(*is_header)
        ));
    }

    let border_attr = detect_table_border_style(tbl_inner)
        .map(|b| format!(r#" data-binder-table-border="{b}""#))
        .unwrap_or_default();
    format!(
        r#"<table data-docx-index="{docx_index}"{border_attr}>{colgroup_html}<tbody>{rows_html}</tbody></table>"#
    )
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-212
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=rawTableXmlAndPackageContext | out=normalizedTableBlockOrNone | consumer=read::read_docx_blocks
 */
/// 从 OOXML 表格直接产出块 IR（不经 HTML）：合并单元格解析为 colspan/rowspan，
/// 列宽按 tblGrid + tcW 解析；单元格段落只保留打开侧 HTML 同样承载的对齐与底纹。
#[cfg(test)]
pub(super) fn render_table_block(
    docx_index: usize,
    raw_tbl_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<NormalizedTopBlock> {
    let tbl_span = direct_child_elements(raw_tbl_xml).into_iter().next()?;
    let tbl_inner = tbl_span.inner_xml(raw_tbl_xml);
    let table = parse_table_raw(tbl_inner, ctx, metrics);
    let (max_cols, resolved_col_px) = resolve_table_columns(&table);
    // 与 HTML 的 `<colgroup>` 生成条件一致：只有全部列宽都已知时才给出列宽表。
    let col_widths_px: Vec<Option<u32>> = if max_cols > 0
        && resolved_col_px.iter().all(|width| width.is_some())
    {
        resolved_col_px.clone()
    } else {
        Vec::new()
    };

    let mut row_headers: Vec<Option<bool>> = Vec::new();
    let mut rows: Vec<Vec<NormalizedTableCell>> = Vec::new();
    for (row_index, (is_header, cells)) in table.rows.iter().enumerate() {
        row_headers.push(Some(*is_header));
        let mut out_cells = Vec::new();
        for cell in cells {
            if matches!(cell.vmerge, RawVmerge::Continue) {
                continue;
            }
            let rowspan = cell_rowspan(&table, row_index, cell);
            let mut paragraphs: Vec<NormalizedParagraph> = Vec::new();
            for p_inner in &cell.paragraph_inner {
                let ppr = read_paragraph_properties(p_inner, ctx);
                let runs = flatten_paragraph_children(read_paragraph_children(p_inner, ctx, metrics));
                paragraphs.push(NormalizedParagraph {
                    align: ppr.align.clone().filter(|value| value != "left"),
                    shading_hex: ppr.shading_hex.clone(),
                    runs,
                    ..NormalizedParagraph::default()
                });
            }
            if paragraphs.is_empty() {
                paragraphs.push(NormalizedParagraph::default());
            }
            out_cells.push(NormalizedTableCell {
                is_header: *is_header,
                colspan: cell.colspan,
                rowspan,
                shading_hex: cell
                    .shading_hex
                    .as_ref()
                    .and_then(|hex| hex.strip_prefix('#').map(str::to_string)),
                paragraphs,
            });
        }
        rows.push(out_cells);
    }

    Some(NormalizedTopBlock {
        block_id: None,
        docx_index: Some(docx_index),
        protected: false,
        content: NormalizedBlockContent::Table(NormalizedTable {
            row_headers,
            col_widths_px,
            border_style: detect_table_border_style(tbl_inner),
            rows,
        }),
    })
}
