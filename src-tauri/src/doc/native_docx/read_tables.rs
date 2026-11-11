//! DOC-CONVERT · 表格合并、底纹与列宽 HTML 解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::OpenMetrics;
use super::read_paragraphs::parse_paragraph_props;
use super::read_runs::render_paragraph_children_html;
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
    shading_hex: Option<String>,
    width_twips: Option<u32>,
    inner_html: String,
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

            let mut cell_paragraphs = Vec::new();
            for p_el in direct_child_elements(tc_inner) {
                if p_el.name == "w:p" {
                    let p_inner = p_el.inner_xml(tc_inner);
                    let ppr = find_first_child(p_inner, "w:pPr")
                        .map(|el| parse_paragraph_props(el.inner_xml(p_inner), ctx))
                        .unwrap_or_default();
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
            }
            if cell_paragraphs.is_empty() {
                cell_paragraphs.push("<p></p>".to_string());
            }
            cells.push(RawParsedCell {
                col_start: col_cursor,
                colspan,
                vmerge,
                shading_hex,
                width_twips,
                inner_html: cell_paragraphs.join(""),
            });
            col_cursor += colspan;
        }
        raw_rows.push((is_header, cells));
    }

    let max_cols = raw_rows
        .iter()
        .map(|(_, row)| row.iter().map(|c| c.colspan).sum::<usize>())
        .max()
        .unwrap_or(0)
        .max(grid_widths_twips.len());
    let mut resolved_col_px: Vec<Option<u32>> = vec![None; max_cols];
    for (idx, tw) in grid_widths_twips.iter().enumerate() {
        if idx < max_cols {
            resolved_col_px[idx] = Some(twips_to_px(*tw));
        }
    }
    for (_, row) in &raw_rows {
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

    let colgroup_html = if max_cols > 0 && resolved_col_px.iter().all(|w| w.is_some()) {
        let cols: String = resolved_col_px
            .iter()
            .filter_map(|w| w.map(|px| format!(r#"<col style="width: {px}px">"#)))
            .collect();
        format!("<colgroup>{cols}</colgroup>")
    } else {
        String::new()
    };

    // 计算 vMerge restart 对应的 rowspan
    let mut rows_html = String::new();
    for r_idx in 0..raw_rows.len() {
        let (is_header, ref cells) = raw_rows[r_idx];
        let cell_tag = if is_header
            || (r_idx == 0 && raw_rows.len() > 1 && raw_rows.iter().all(|(h, _)| !*h))
        {
            if is_header {
                "th"
            } else {
                "td"
            }
        } else {
            "td"
        };
        let mut tr_inner_html = String::new();
        for cell in cells {
            if matches!(cell.vmerge, RawVmerge::Continue) {
                continue;
            }
            let mut rowspan = 1usize;
            if matches!(cell.vmerge, RawVmerge::Restart) {
                for next_r in (r_idx + 1)..raw_rows.len() {
                    let next_cell = raw_rows[next_r]
                        .1
                        .iter()
                        .find(|c| c.col_start == cell.col_start && c.colspan == cell.colspan);
                    if let Some(nc) = next_cell {
                        if matches!(nc.vmerge, RawVmerge::Continue) {
                            rowspan += 1;
                            continue;
                        }
                    }
                    break;
                }
            }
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
            tr_inner_html.push_str(&format!(
                "<{cell_tag}{attrs}>{}</{cell_tag}>",
                cell.inner_html
            ));
        }
        rows_html.push_str(&format!(
            r#"<tr data-repeat-header="{}">{tr_inner_html}</tr>"#,
            u8::from(is_header)
        ));
    }

    format!(
        r#"<table data-docx-index="{docx_index}">{colgroup_html}<tbody>{rows_html}</tbody></table>"#
    )
}
