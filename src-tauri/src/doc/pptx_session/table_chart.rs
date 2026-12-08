//! PPTX session submodule: table_chart (mechanical extraction from the 8k-line monolith).
use super::*;

pub(crate) fn op_insert_table(
    package: &mut Package,
    slide_part: &str,
    rows: usize,
    cols: usize,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
) -> Result<()> {
    if !(1..=12).contains(&rows) || !(1..=10).contains(&cols) {
        return Err("table dimensions out of range (rows 1..=12, cols 1..=10)".into());
    }
    if cx <= 0 || cy <= 0 {
        return Err("table extent must be positive".into());
    }
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let sp_tree = one(root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&root) + 1;
    let col_w = (cx / cols as i64).max(127_000);
    let row_h = (cy / rows as i64).max(127_000);

    let mut grid_xml = String::new();
    for _ in 0..cols {
        grid_xml.push_str(&format!("<a:gridCol w=\"{col_w}\"/>"));
    }

    let border_xml = concat!(
        "<a:lnL w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnL>",
        "<a:lnR w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnR>",
        "<a:lnT w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnT>",
        "<a:lnB w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnB>"
    );

    let mut rows_xml = String::new();
    for r in 0..rows {
        rows_xml.push_str(&format!("<a:tr h=\"{row_h}\">"));
        let is_header = r == 0;
        let fill_hex = if is_header {
            "2563EB"
        } else if r % 2 == 1 {
            "FFFFFF"
        } else {
            "F8FAFC"
        };
        let text_color = if is_header { "FFFFFF" } else { "1E293B" };
        let bold_attr = if is_header { " b=\"1\"" } else { "" };
        for c in 0..cols {
            let label = if is_header {
                format!("表头 {}", c + 1)
            } else {
                String::new()
            };
            let escaped = quick_xml::escape::escape(&label);
            rows_xml.push_str(&format!(
                "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"1400\"{bold_attr}><a:solidFill><a:srgbClr val=\"{text_color}\"/></a:solidFill></a:rPr><a:t>{escaped}</a:t></a:r></a:p></a:txBody><a:tcPr marL=\"91440\" marR=\"91440\" marT=\"45720\" marB=\"45720\">{border_xml}<a:solidFill><a:srgbClr val=\"{fill_hex}\"/></a:solidFill></a:tcPr></a:tc>"
            ));
        }
        rows_xml.push_str("</a:tr>");
    }

    let fragment = format!(
        "<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{next_id}\" name=\"Table {next_id}\"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></p:xfrm><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\"><a:tbl><a:tblPr firstRow=\"1\" bandRow=\"1\"/><a:tblGrid>{grid_xml}</a:tblGrid>{rows_xml}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"
    );
    let mut out = xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out.splice(insert_at..insert_at, fragment.into_bytes());
    package.set(slide_part.to_owned(), out)
}

pub(crate) fn op_set_shape_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    fill_hex: Option<&str>,
    no_fill: Option<bool>,
    stroke_hex: Option<&str>,
    stroke_width_pt: Option<f32>,
) -> Result<()> {
    if let Some(hex) = fill_hex {
        let clean = hex.trim_start_matches('#');
        if clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("invalid fill color hex".into());
        }
    }
    if let Some(hex) = stroke_hex {
        let clean = hex.trim_start_matches('#');
        if !clean.is_empty()
            && clean != "none"
            && (clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()))
        {
            return Err("invalid stroke color hex".into());
        }
    }
    if let Some(w) = stroke_width_pt {
        if !(0.0..=50.0).contains(&w) {
            return Err("stroke width out of range (0..=50pt)".into());
        }
    }

    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let sp_pr = one(shape.path(&["p:spPr"]))?;

    let update_fill = no_fill.is_some() || fill_hex.is_some();
    let update_stroke = stroke_hex.is_some() || stroke_width_pt.is_some();
    if !update_fill && !update_stroke {
        return Ok(());
    }

    let fill_tags = ["a:solidFill", "a:gradFill", "a:pattFill", "a:blipFill", "a:noFill"];
    let mut pre_fill = Vec::<String>::new();
    let mut existing_fill = Vec::<String>::new();
    let mut existing_ln: Option<String> = None;
    let mut post_ln = Vec::<String>::new();

    for child in &sp_pr.children {
        let raw = String::from_utf8_lossy(&xml[child.outer_span.clone()]).into_owned();
        if matches!(child.name.as_str(), "a:xfrm" | "a:prstGeom" | "a:custGeom") {
            pre_fill.push(raw);
        } else if fill_tags.contains(&child.name.as_str()) {
            existing_fill.push(raw);
        } else if child.name == "a:ln" {
            existing_ln = Some(raw);
        } else {
            post_ln.push(raw);
        }
    }

    let final_fill = if update_fill {
        if no_fill == Some(true) {
            "<a:noFill/>".to_owned()
        } else if let Some(hex) = fill_hex {
            format!(
                "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                hex.trim_start_matches('#').to_ascii_uppercase()
            )
        } else {
            existing_fill.join("")
        }
    } else {
        existing_fill.join("")
    };

    let final_ln = if update_stroke {
        let width_emu = stroke_width_pt.map(|pt| (pt * 12700.0).round() as i64);
        let w_attr = width_emu.map(|w| format!(" w=\"{w}\"")).unwrap_or_default();
        match stroke_hex.map(|s| s.trim_start_matches('#')) {
            Some("none") | Some("") => "<a:ln><a:noFill/></a:ln>".to_owned(),
            Some(clean) => format!(
                "<a:ln{w_attr}><a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill></a:ln>",
                clean.to_ascii_uppercase()
            ),
            None => {
                // Only width changed; preserve existing stroke color or default to slate
                if let Some(prev) = existing_ln {
                    if let Some(w) = width_emu {
                        if let Some(gt) = prev.find('>') {
                            let inner = &prev[gt..];
                            format!("<a:ln w=\"{w}\"{inner}")
                        } else {
                            prev
                        }
                    } else {
                        prev
                    }
                } else {
                    format!("<a:ln{w_attr}><a:solidFill><a:srgbClr val=\"64748B\"/></a:solidFill></a:ln>")
                }
            }
        }
    } else {
        existing_ln.unwrap_or_default()
    };

    let rebuilt = format!(
        "{}{}{}{}",
        pre_fill.join(""),
        final_fill,
        final_ln,
        post_ln.join("")
    );
    let mut out = xml.to_vec();
    out.splice(sp_pr.inner_span.clone(), rebuilt.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_delete_object(package: &mut Package, target_ref: &SlideObjectRef) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let node = find_target_node(&root, target_ref)?;
    let mut out = xml.to_vec();
    out.splice(node.outer_span.clone(), std::iter::empty());
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_set_table_cell(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row_idx: usize,
    col_idx: usize,
    expected_text: Option<&str>,
    new_text: &str,
) -> Result<()> {
    validate_xml_text(new_text)?;
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let rows = tbl.path(&["a:tr"]);
    let row = rows.get(row_idx).ok_or("table row out of range")?;
    let cells = row.path(&["a:tc"]);
    let cell = cells.get(col_idx).ok_or("table col out of range")?;
    let t_nodes = cell.path(&["a:txBody", "a:p", "a:r", "a:t"]);
    let current: String = t_nodes
        .iter()
        .filter_map(|t| t.span().ok())
        .filter_map(|s| std::str::from_utf8(&xml[s]).ok())
        .filter_map(|r| quick_xml::escape::unescape(r).ok())
        .collect();
    if let Some(exp) = expected_text {
        if current != exp {
            return Err("stale table cell text".into());
        }
    }
    let updated = if t_nodes.len() == 1 {
        patch_node_text_unchecked(&xml, t_nodes[0], new_text)?
    } else {
        let tx_body = one(cell.path(&["a:txBody"]))?;
        let escaped = quick_xml::escape::escape(new_text);
        let replacement = format!(
            "<a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{escaped}</a:t></a:r></a:p>"
        );
        let mut out = xml.to_vec();
        out.splice(tx_body.inner_span.clone(), replacement.into_bytes());
        out
    };
    package.set(target_ref.slide_part.clone(), updated)
}

pub(crate) fn col_letters_to_index(col: &str) -> Result<u32> {
    let mut acc = 0u32;
    for ch in col.chars() {
        if !ch.is_ascii_alphabetic() {
            return Err("invalid column letter".into());
        }
        acc = acc * 26 + (ch.to_ascii_uppercase() as u32 - 'A' as u32 + 1);
    }
    if acc == 0 {
        return Err("empty column letter".into());
    }
    Ok(acc)
}

pub(crate) fn index_to_col_letters(mut idx: u32) -> String {
    let mut chars = Vec::new();
    while idx > 0 {
        let rem = (idx - 1) % 26;
        chars.push((b'A' + rem as u8) as char);
        idx = (idx - 1) / 26;
    }
    chars.into_iter().rev().collect()
}

pub(crate) fn parse_cell_ref(cell: &str) -> Result<(u32, u32)> {
    let clean = cell.replace('$', "");
    let split_pos = clean
        .find(|c: char| c.is_ascii_digit())
        .ok_or("invalid A1 cell ref")?;
    let col = col_letters_to_index(&clean[..split_pos])?;
    let row: u32 = clean[split_pos..].parse()?;
    Ok((col, row))
}

pub(crate) fn resolve_range_cell(range: &str, point_index: usize) -> Result<String> {
    let (start_s, end_s) = range.split_once(':').unwrap_or((range, range));
    let (sc, sr) = parse_cell_ref(start_s)?;
    let (ec, er) = parse_cell_ref(end_s)?;
    let (col, row) = if sc == ec {
        let r = sr + point_index as u32;
        if r > er {
            return Err("point index out of range".into());
        }
        (sc, r)
    } else if sr == er {
        let c = sc + point_index as u32;
        if c > ec {
            return Err("point index out of range".into());
        }
        (c, sr)
    } else {
        return Err("only 1D chart ranges supported".into());
    };
    Ok(format!("{}{}", index_to_col_letters(col), row))
}

pub(crate) fn format_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

pub(crate) fn op_set_chart_point(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    series_index: usize,
    point_index: usize,
    expected_value: f64,
    new_value: f64,
) -> Result<()> {
    let slide_xml = package.read(&target_ref.slide_part)?;
    let slide_root = parse(&slide_xml)?;
    let frame = find_target_node(&slide_root, target_ref)?;
    let chart = one(frame.path(&["a:graphic", "a:graphicData", "c:chart"]))?;
    let chart_path = target(package, &target_ref.slide_part, chart.attr("r:id")?, "chart")?;
    let xml = package.read(&chart_path)?;
    let root = parse(&xml)?;
    let plot_area = one(root.path(&["c:chart", "c:plotArea"]))?;
    // Collect series in document order so indices match the projection/agent enumeration.
    // Grouping by chart type reorders combo charts and silently edits the wrong series (B5).
    let supported_plots = [
        "c:doughnutChart",
        "c:pieChart",
        "c:barChart",
        "c:lineChart",
        "c:areaChart",
    ];
    let mut series_nodes: Vec<&Node> = Vec::new();
    for plot in &plot_area.children {
        if !supported_plots.contains(&plot.name.as_str()) {
            continue;
        }
        series_nodes.extend(plot.children.iter().filter(|c| c.name == "c:ser"));
    }
    let series_total = series_nodes.len();
    let series = series_nodes.get(series_index).ok_or_else(|| {
        format!("chart series index {series_index} out of range (chart has {series_total} series)")
    })?;
    let idx_str = point_index.to_string();
    let new_str = format_num(new_value);
    let num_ref = series.path(&["c:val", "c:numRef"]).into_iter().next();
    let num_lit = series.path(&["c:val", "c:numLit"]).into_iter().next();

    // numRef charts are dual-written to the embedded workbook; numLit charts (inserted
    // inline, no workbook) only carry the cached values and are patched in place.
    let (formula_cell, updated_chart) = match (num_ref, num_lit) {
        (Some(num_ref), _) => {
            let formula_node = one(num_ref.path(&["c:f"]))
                .map_err(|_| "chart series has no source formula (c:f)")?;
            let formula = std::str::from_utf8(&xml[formula_node.span()?])?;
            let (sheet_raw, range) = formula
                .split_once('!')
                .ok_or("chart range is not sheet-qualified")?;
            let sheet_name = sheet_raw.trim_matches('\'').to_owned();
            let cell_addr = resolve_range_cell(range, point_index)?;
            let cache_points: Vec<&Node> = num_ref
                .path(&["c:numCache", "c:pt"])
                .into_iter()
                .filter(|n| n.attr("idx").ok() == Some(idx_str.as_str()))
                .collect();
            let point = match cache_points.len() {
                1 => cache_points[0],
                0 => {
                    return Err(format!(
                        "cached chart point idx={point_index} is missing from c:numCache (sparse cache)"
                    )
                    .into())
                }
                _ => return Err(format!("duplicate cached chart point idx={point_index}").into()),
            };
            let cache_v_node = one(point.path(&["c:v"]))?;
            let cache_cur: f64 = std::str::from_utf8(&xml[cache_v_node.span()?])?.parse()?;
            if (cache_cur - expected_value).abs() > 1e-9 {
                return Err("stale chart cache value".into());
            }
            let updated = patch_node_text_unchecked(&xml, cache_v_node, &new_str)?;
            (Some((sheet_name, cell_addr)), updated)
        }
        (None, Some(num_lit)) => {
            let cache_points: Vec<&Node> = num_lit
                .path(&["c:pt"])
                .into_iter()
                .filter(|n| n.attr("idx").ok() == Some(idx_str.as_str()))
                .collect();
            let point = match cache_points.len() {
                1 => cache_points[0],
                0 => {
                    return Err(format!(
                        "cached chart point idx={point_index} is missing from c:numLit (sparse literal)"
                    )
                    .into())
                }
                _ => return Err(format!("duplicate cached chart point idx={point_index}").into()),
            };
            let cache_v_node = one(point.path(&["c:v"]))?;
            let cache_cur: f64 = std::str::from_utf8(&xml[cache_v_node.span()?])?.parse()?;
            if (cache_cur - expected_value).abs() > 1e-9 {
                return Err("stale chart literal value".into());
            }
            let updated = patch_node_text_unchecked(&xml, cache_v_node, &new_str)?;
            (None, updated)
        }
        (None, None) => {
            return Err(
                "chart series is not backed by a numeric reference or literal (strRef unsupported)"
                    .into(),
            )
        }
    };

    match formula_cell {
        Some((sheet_name, cell_addr)) => {
            let external = root
                .path(&["c:externalData"])
                .into_iter()
                .next()
                .ok_or("chart has no embedded workbook (c:externalData)")?;
            let book_path = target(package, &chart_path, external.attr("r:id")?, "package")
                .map_err(|e| format!("chart embedded workbook relationship is invalid: {e}"))?;
            let mut book = package
                .embedded(&book_path)
                .map_err(|e| format!("chart embedded workbook is unreadable: {e}"))?;
            let wb_main = book.office_part()?;
            let wb = parse(&book.read(&wb_main)?)?;
            let sheet = one(
                wb.path(&["x:sheets", "x:sheet"])
                    .into_iter()
                    .filter(|s| s.attr("name").ok() == Some(sheet_name.as_str()))
                    .collect(),
            )?;
            let sheet_path = target(&book, &wb_main, sheet.attr("r:id")?, "worksheet")?;
            let cells = book.read(&sheet_path)?;
            let ws = parse(&cells)?;
            let cell = one(
                ws.path(&["x:sheetData", "x:row", "x:c"])
                    .into_iter()
                    .filter(|c| c.attr("r").ok() == Some(cell_addr.as_str()))
                    .collect(),
            )?;
            if !cell.path(&["x:f"]).is_empty() || !matches!(cell.attr("t").ok(), None | Some("n")) {
                return Err(format!(
                    "expected plain numeric workbook cell (t={:?}, f={}, attrs={:?})",
                    cell.attr("t").ok(),
                    !cell.path(&["x:f"]).is_empty(),
                    cell.attrs
                )
                .into());
            }
            let cell_v_node = one(cell.path(&["x:v"]))?;
            let cell_cur: f64 = std::str::from_utf8(&cells[cell_v_node.span()?])?.parse()?;
            if (cell_cur - expected_value).abs() > 1e-9 {
                return Err("stale workbook cell value".into());
            }
            let sheet_bytes = patch_node_text_unchecked(&cells, cell_v_node, &new_str)?;
            book.set(sheet_path, sheet_bytes)?;
            package.set(chart_path, updated_chart)?;
            package.insert_book(book_path, book);
        }
        None => {
            // Literal-only chart: no workbook to keep in sync.
            package.set(chart_path, updated_chart)?;
        }
    }
    Ok(())
}


pub(crate) const CHART_NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub(crate) const CHART_CT: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

fn chart_cat_xml_bound(categories: &[String], binding: &ChartWorkbookBinding) -> String {
    let last = categories.len() + 1;
    let mut cache = String::new();
    for (idx, value) in categories.iter().enumerate() {
        cache.push_str(&format!(
            "<c:pt idx=\"{idx}\"><c:v>{}</c:v></c:pt>",
            quick_xml::escape::escape(value)
        ));
    }
    format!(
        "<c:cat><c:strRef><c:f>{sheet}!$A$2:$A${last}</c:f><c:strCache><c:ptCount val=\"{}\" />{cache}</c:strCache></c:strRef></c:cat>",
        categories.len(),
        sheet = binding.sheet_name,
        last = last
    )
}

pub(crate) fn chart_cat_xml(categories: &[String]) -> String {
    let mut out = format!(
        "<c:cat><c:strLit><c:ptCount val=\"{}\"/>",
        categories.len()
    );
    for (idx, value) in categories.iter().enumerate() {
        out.push_str(&format!(
            "<c:pt idx=\"{idx}\"><c:v>{}</c:v></c:pt>",
            quick_xml::escape::escape(value)
        ));
    }
    out.push_str("</c:strLit></c:cat>");
    out
}

/// Binding of a generated chart to its embedded workbook (formula refs + externalData).
pub(crate) struct ChartWorkbookBinding<'a> {
    pub sheet_name: &'a str,
    pub embed_rid: &'a str,
}

fn chart_col_letter(series_index: usize) -> String {
    index_to_col_letters(series_index as u32 + 2)
}

pub(crate) fn chart_ser_xml(
    idx: usize,
    spec: &ChartSeriesSpec,
    categories: &[String],
    binding: Option<&ChartWorkbookBinding>,
) -> String {
    let mut values = format!(
        "<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>",
        spec.values.len()
    );
    for (point, value) in spec.values.iter().enumerate() {
        values.push_str(&format!(
            "<c:pt idx=\"{point}\"><c:v>{}</c:v></c:pt>",
            format_num(*value)
        ));
    }
    values.push_str("</c:numLit></c:val>");
    let (tx, cat, val) = match binding {
        Some(binding) => {
            let col = chart_col_letter(idx);
            let last = spec.values.len() + 1;
            let name = quick_xml::escape::escape(&spec.name);
            let tx = format!(
                "<c:tx><c:strRef><c:f>{sheet}!${col}$1</c:f><c:strCache><c:ptCount val=\"1\"/><c:pt idx=\"0\"><c:v>{name}</c:v></c:pt></c:strCache></c:strRef></c:tx>",
                sheet = binding.sheet_name,
                col = col
            );
            let mut cache = String::new();
            for (point, value) in spec.values.iter().enumerate() {
                cache.push_str(&format!(
                    "<c:pt idx=\"{point}\"><c:v>{}</c:v></c:pt>",
                    format_num(*value)
                ));
            }
            let val = format!(
                "<c:val><c:numRef><c:f>{sheet}!${col}$2:${col}${last}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\" />{cache}</c:numCache></c:numRef></c:val>",
                spec.values.len(),
                sheet = binding.sheet_name,
                col = col,
                last = last
            );
            (tx, chart_cat_xml_bound(categories, binding), val)
        }
        None => (
            format!("<c:tx><c:v>{}</c:v></c:tx>", quick_xml::escape::escape(&spec.name)),
            chart_cat_xml(categories),
            values,
        ),
    };
    format!(
        "<c:ser><c:idx val=\"{idx}\"/><c:order val=\"{idx}\"/>{tx}{cat}{val}</c:ser>"
    )
}

pub(crate) fn chart_axes_xml(axis_base: u32) -> String {
    let cat = axis_base + 1;
    let val = axis_base + 2;
    format!(
        "<c:catAx><c:axId val=\"{cat}\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:crossAx val=\"{val}\"/></c:catAx><c:valAx><c:axId val=\"{val}\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/><c:crossAx val=\"{cat}\"/></c:valAx>"
    )
}

pub(crate) fn chart_plot_xml(
    kind: &str,
    categories: &[String],
    series: &[ChartSeriesSpec],
    axis_base: u32,
    binding: Option<&ChartWorkbookBinding>,
) -> Result<(String, String)> {
    let sers: String = series
        .iter()
        .enumerate()
        .map(|(idx, spec)| chart_ser_xml(idx, spec, categories, binding))
        .collect();
    match kind {
        "bar" => {
            let axes = chart_axes_xml(axis_base);
            Ok((
                format!(
                    "<c:barChart><c:barDir val=\"col\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>{sers}<c:axId val=\"{}\"/><c:axId val=\"{}\"/></c:barChart>",
                    axis_base + 1,
                    axis_base + 2
                ),
                axes,
            ))
        }
        "line" => {
            let axes = chart_axes_xml(axis_base);
            Ok((
                format!(
                    "<c:lineChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{sers}<c:marker val=\"1\"/><c:axId val=\"{}\"/><c:axId val=\"{}\"/></c:lineChart>",
                    axis_base + 1,
                    axis_base + 2
                ),
                axes,
            ))
        }
        "pie" => Ok((
            format!("<c:pieChart><c:varyColors val=\"1\"/>{sers}</c:pieChart>"),
            String::new(),
        )),
        _ => Err("unsupported chart kind (expected bar|line|pie)".into()),
    }
}

pub(crate) fn chart_space_xml(
    kind: &str,
    categories: &[String],
    series: &[ChartSeriesSpec],
    axis_base: u32,
    binding: Option<&ChartWorkbookBinding>,
) -> Result<String> {
    let (plot, axes) = chart_plot_xml(kind, categories, series, axis_base, binding)?;
    let external = binding
        .map(|binding| {
            format!(
                "<c:externalData r:id=\"{}\"><c:autoUpdate val=\"0\"/></c:externalData>",
                binding.embed_rid
            )
        })
        .unwrap_or_default();
    Ok(format!(
        r#"{}<c:chartSpace xmlns:c="{CHART_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{OFFICE_RELS}"><c:chart><c:plotArea><c:layout/>{plot}{axes}</c:plotArea></c:chart>{external}</c:chartSpace>"#,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
    ))
}


fn chart_cell_patch(row: u32, col: u32, value: crate::doc::native_xlsx::XlsxCellValue) -> crate::doc::native_xlsx::XlsxCellPatch {
    crate::doc::native_xlsx::XlsxCellPatch {
        sheet_id: "1".to_owned(),
        row,
        col,
        action: crate::doc::native_xlsx::XlsxCellPatchOp::SetValue { value },
    }
}

/// Build a standard embedded workbook (categories in column A, one series per column).
fn chart_workbook_bytes(categories: &[String], series: &[ChartSeriesSpec]) -> Result<Vec<u8>> {
    use crate::doc::native_xlsx::XlsxCellValue;
    let mut patches = vec![chart_cell_patch(0, 0, XlsxCellValue::Text("Category".to_owned()))];
    for (series_index, spec) in series.iter().enumerate() {
        let col = series_index as u32 + 1;
        patches.push(chart_cell_patch(0, col, XlsxCellValue::Text(spec.name.clone())));
        for (point, value) in spec.values.iter().enumerate() {
            patches.push(chart_cell_patch(point as u32 + 1, col, XlsxCellValue::Number(*value)));
        }
    }
    for (point, category) in categories.iter().enumerate() {
        patches.push(chart_cell_patch(point as u32 + 1, 0, XlsxCellValue::Text(category.clone())));
    }
    let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1"))
        .map_err(|e| e.message)?;
    let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &patches)
        .map_err(|e| e.message)?;
    Ok(bytes)
}

pub(crate) fn op_insert_chart(
    package: &mut Package,
    slide_part: &str,
    chart_kind: &str,
    categories: &[String],
    series: &[ChartSeriesSpec],
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
) -> Result<()> {
    if categories.is_empty() {
        return Err("chart requires at least one category".into());
    }
    if categories.len() > 60 {
        return Err("chart category count exceeds 60".into());
    }
    if series.is_empty() || series.len() > 12 {
        return Err("chart requires 1..=12 series".into());
    }
    for spec in series {
        if spec.values.len() != categories.len() {
            return Err("chart series length must match category count".into());
        }
        if spec.values.iter().any(|v| !v.is_finite()) {
            return Err("chart values must be finite".into());
        }
    }
    if cx <= 0 || cy <= 0 {
        return Err("chart extent must be positive".into());
    }

    let chart_part = next_numbered_part(package, "ppt/charts/chart", "xml");
    let chart_number: u32 = chart_part
        .trim_start_matches("ppt/charts/chart")
        .trim_end_matches(".xml")
        .parse()
        .unwrap_or(1);
    let axis_base = 100_000 + chart_number * 10;
    // Real embedded workbook so PowerPoint/WPS can edit the chart data in place.
    let embed_part = format!("ppt/embeddings/Microsoft_Excel_Worksheet{chart_number}.xlsx");
    package.set(embed_part.clone(), chart_workbook_bytes(categories, series)?)?;
    ensure_content_type_default(
        package,
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )?;
    let binding = ChartWorkbookBinding {
        sheet_name: "Sheet1",
        embed_rid: "rId1",
    };
    package.set(
        chart_part.clone(),
        chart_space_xml(chart_kind, categories, series, axis_base, Some(&binding))?.into_bytes(),
    )?;
    ensure_content_type_override(package, &chart_part, CHART_CT)?;
    let chart_rels_path = rels_path_for(&chart_part)?;
    let embed_target = relative_target_between(&chart_part, &embed_part);
    let chart_rels_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/package" Target="{embed_target}"/></Relationships>"#
    );
    package.set(chart_rels_path, chart_rels_xml.into_bytes())?;

    let rels_path = rels_path_for(slide_part)?;
    let rels_xml = package.read(&rels_path)?;
    let rels_root = parse(&rels_xml)?;
    let rid = next_rel_id(&rels_root);
    let rel_target = relative_target_between(slide_part, &chart_part);
    let rel_tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/chart\" Target=\"{rel_target}\"/>"
    );
    let mut out_rels = rels_xml.to_vec();
    out_rels.splice(rels_root.inner_span.end..rels_root.inner_span.end, rel_tag.into_bytes());
    package.set(rels_path, out_rels)?;

    let slide_xml = package.read(slide_part)?;
    let slide_root = parse(&slide_xml)?;
    let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&slide_root) + 1;
    let frame = format!(
        "<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{next_id}\" name=\"Chart {next_id}\"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></p:xfrm><a:graphic><a:graphicData uri=\"{CHART_NS}\"><c:chart xmlns:c=\"{CHART_NS}\" r:id=\"{rid}\"/></a:graphicData></a:graphic></p:graphicFrame>"
    );
    let mut out_slide = slide_xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out_slide.splice(insert_at..insert_at, frame.into_bytes());
    package.set(slide_part.to_owned(), out_slide)
}

pub(crate) fn parse_rgb_hex(hex: &str) -> Result<String> {
    let trimmed = hex.trim().trim_start_matches('#').to_ascii_uppercase();
    if trimmed.len() != 6 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("colorHex must be 6-digit RGB hex".into());
    }
    Ok(trimmed)
}

pub(crate) fn op_add_table_row(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    insert_after_row: Option<usize>,
    cells: &[String],
) -> Result<()> {
    for c in cells {
        validate_xml_text(c)?;
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let rows = tbl.path(&["a:tr"]);
    if rows.is_empty() {
        return Err("table has no existing rows".into());
    }
    let col_count = tbl
        .path(&["a:tblGrid", "a:gridCol"])
        .len()
        .max(rows[0].path(&["a:tc"]).len());
    if col_count == 0 {
        return Err("table has zero columns".into());
    }
    let template_row = match insert_after_row {
        Some(idx) => *rows.get(idx).ok_or("insert_after_row out of range")?,
        None => *rows.last().unwrap(),
    };
    let h_attr = template_row.attr("h").unwrap_or("370840");
    let mut new_row = format!("<a:tr h=\"{h_attr}\">");
    for c in 0..col_count {
        let text = cells.get(c).map(String::as_str).unwrap_or("");
        let escaped = quick_xml::escape::escape(text);
        new_row.push_str(&format!(
            "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{escaped}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>"
        ));
    }
    new_row.push_str("</a:tr>");

    let insert_pos = template_row.outer_span.end;
    let mut out = xml.to_vec();
    out.splice(insert_pos..insert_pos, new_row.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_delete_table_row(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row_idx: usize,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let rows = tbl.path(&["a:tr"]);
    if rows.len() <= 1 {
        return Err("cannot delete the last remaining table row".into());
    }
    let target_row = rows.get(row_idx).ok_or("table row out of range")?;
    let mut out = xml.to_vec();
    out.splice(target_row.outer_span.clone(), std::iter::empty());
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_add_table_col(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    width_emu: Option<i64>,
) -> Result<()> {
    let col_w = width_emu.unwrap_or(1_524_000).clamp(200_000, 12_000_000);
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let tbl_grid = one(tbl.path(&["a:tblGrid"]))?;
    let rows = tbl.path(&["a:tr"]);
    if rows.is_empty() {
        return Err("table has no rows".into());
    }
    let mut edits: Vec<(Range<usize>, Vec<u8>)> = Vec::new();
    let grid_col_xml = format!("<a:gridCol w=\"{col_w}\"/>");
    edits.push((tbl_grid.inner_span.end..tbl_grid.inner_span.end, grid_col_xml.into_bytes()));
    let empty_cell = "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t></a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>";
    for row in rows {
        edits.push((row.inner_span.end..row.inner_span.end, empty_cell.as_bytes().to_vec()));
    }
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    let mut out = xml.to_vec();
    for (range, bytes) in edits {
        out.splice(range, bytes);
    }
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_delete_table_col(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    col_idx: usize,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let grid_cols = tbl.path(&["a:tblGrid", "a:gridCol"]);
    if grid_cols.len() <= 1 {
        return Err("cannot delete the last remaining table column".into());
    }
    let target_col = grid_cols.get(col_idx).ok_or("table column out of range")?;
    let mut edits: Vec<(Range<usize>, Vec<u8>)> = Vec::new();
    edits.push((target_col.outer_span.clone(), Vec::new()));
    for row in tbl.path(&["a:tr"]) {
        let cells = row.path(&["a:tc"]);
        if let Some(tc) = cells.get(col_idx) {
            edits.push((tc.outer_span.clone(), Vec::new()));
        }
    }
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    let mut out = xml.to_vec();
    for (range, bytes) in edits {
        out.splice(range, bytes);
    }
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_set_table_style_flags(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    first_row: Option<bool>,
    band_row: Option<bool>,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let mut out = xml.to_vec();
    if let Some(tbl_pr) = tbl.path(&["a:tblPr"]).into_iter().next() {
        let mut attrs = tbl_pr.attrs.clone();
        if let Some(fr) = first_row {
            attrs.insert("firstRow".to_owned(), if fr { "1" } else { "0" }.to_owned());
        }
        if let Some(br) = band_row {
            attrs.insert("bandRow".to_owned(), if br { "1" } else { "0" }.to_owned());
        }
        let attr_str: String = attrs
            .iter()
            .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
            .collect();
        let inner = &xml[tbl_pr.inner_span.clone()];
        let rebuilt = if inner.is_empty() {
            format!("<a:tblPr{attr_str}/>")
        } else {
            format!("<a:tblPr{attr_str}>{}</a:tblPr>", String::from_utf8_lossy(inner))
        };
        out.splice(tbl_pr.outer_span.clone(), rebuilt.into_bytes());
    } else {
        let mut attrs = String::new();
        if let Some(fr) = first_row {
            attrs.push_str(&format!(" firstRow=\"{}\"", if fr { "1" } else { "0" }));
        }
        if let Some(br) = band_row {
            attrs.push_str(&format!(" bandRow=\"{}\"", if br { "1" } else { "0" }));
        }
        let tag = format!("<a:tblPr{attrs}/>");
        out.splice(tbl.inner_span.start..tbl.inner_span.start, tag.into_bytes());
    }
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn table_node<'a>(frame: &'a Node) -> Result<&'a Node> {
    one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))
}

pub(crate) fn table_row_nodes<'a>(tbl: &'a Node) -> Vec<&'a Node> {
    tbl.path(&["a:tr"])
}

pub(crate) fn table_cell_node<'a>(tbl: &'a Node, row: usize, col: usize) -> Result<&'a Node> {
    let rows = table_row_nodes(tbl);
    let tr = rows.get(row).ok_or("table row index out of range")?;
    let cells = tr.path(&["a:tc"]);
    cells
        .get(col)
        .copied()
        .ok_or_else(|| "table column index out of range".into())
}

/// Rebuild an element's start tag: strip `remove`, then replace/insert `set` attributes.
pub(crate) fn rebuild_start_tag(
    open_tag: &str,
    set: &[(&str, String)],
    remove: &[&str],
) -> Result<String> {
    let mut tag = open_tag.to_owned();
    let mut spans: Vec<Range<usize>> = Vec::new();
    for name in remove {
        if let Some(span) = open_tag_attr_span(&tag, name) {
            let bytes = tag.as_bytes();
            let mut start = span.start;
            while start > 0 && (bytes[start - 1] as char).is_ascii_whitespace() {
                start -= 1;
            }
            spans.push(start..span.end);
        }
    }
    spans.sort_by(|a, b| b.start.cmp(&a.start));
    for span in spans {
        tag.replace_range(span, "");
    }
    for (name, value) in set {
        let escaped = quick_xml::escape::escape(value);
        if let Some(span) = open_tag_attr_span(&tag, name) {
            tag.replace_range(span, &format!("{name}=\"{escaped}\""));
        } else {
            let insert_at = tag
                .rfind('>')
                .ok_or("malformed start tag")?;
            let insert_at = if tag[..insert_at].ends_with('/') {
                insert_at - 1
            } else {
                insert_at
            };
            tag.insert_str(insert_at, &format!(" {name}=\"{escaped}\""));
        }
    }
    Ok(tag)
}

pub(crate) fn table_cell_has_merge(tc: &Node) -> bool {
    ["gridSpan", "rowSpan", "hMerge", "vMerge"]
        .iter()
        .any(|name| tc.attrs.contains_key(*name))
}

pub(crate) fn apply_start_tag_edits(
    xml: &[u8],
    edits: Vec<(Range<usize>, String)>,
) -> Result<Vec<u8>> {
    let mut out = xml.to_vec();
    let mut edits = edits;
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    for (span, tag) in edits {
        out.splice(span, tag.into_bytes());
    }
    Ok(out)
}

pub(crate) fn op_merge_table_cells(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row: usize,
    col: usize,
    rows: usize,
    cols: usize,
) -> Result<()> {
    if rows == 0 || cols == 0 {
        return Err("merge span must be positive".into());
    }
    if rows > 64 || cols > 64 {
        return Err("merge span is too large".into());
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = table_node(frame)?;
    let row_nodes = table_row_nodes(tbl);
    if row + rows > row_nodes.len() {
        return Err("merge range exceeds table rows".into());
    }
    let col_count = row_nodes
        .first()
        .map(|tr| tr.path(&["a:tc"]).len())
        .unwrap_or(0);
    if col + cols > col_count {
        return Err("merge range exceeds table columns".into());
    }
    for r in row..row + rows {
        for c in col..col + cols {
            let tc = table_cell_node(tbl, r, c)?;
            if table_cell_has_merge(tc) {
                return Err("merge range overlaps an existing merge".into());
            }
        }
    }

    let mut edits: Vec<(Range<usize>, String)> = Vec::new();
    for r in row..row + rows {
        for c in col..col + cols {
            let tc = table_cell_node(tbl, r, c)?;
            let tag_start = tc.outer_span.start;
            let tag_end = tc.inner_span.start;
            let open_tag = std::str::from_utf8(&xml[tag_start..tag_end])?;
            let mut set: Vec<(&str, String)> = Vec::new();
            if r == row && c == col {
                if cols > 1 {
                    set.push(("gridSpan", cols.to_string()));
                }
                if rows > 1 {
                    set.push(("rowSpan", rows.to_string()));
                }
                edits.push((
                    tag_start..tag_end,
                    rebuild_start_tag(open_tag, &set, &["hMerge", "vMerge"])?,
                ));
                continue;
            }
            let mut set: Vec<(&str, String)> = Vec::new();
            if c > col {
                set.push(("hMerge", "1".to_owned()));
            }
            if r > row {
                set.push(("vMerge", "1".to_owned()));
            }
            edits.push((
                tag_start..tag_end,
                rebuild_start_tag(open_tag, &set, &["gridSpan", "rowSpan"])?,
            ));
        }
    }
    let updated = apply_start_tag_edits(&xml, edits)?;
    package.set(target_ref.slide_part.clone(), updated)
}

pub(crate) fn op_split_table_cells(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row: usize,
    col: usize,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = table_node(frame)?;
    let origin = table_cell_node(tbl, row, col)?;
    let row_span = origin
        .attr("rowSpan")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1);
    let col_span = origin
        .attr("gridSpan")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1);
    if row_span <= 1 && col_span <= 1 {
        return Err("cell is not merged".into());
    }

    let mut edits: Vec<(Range<usize>, String)> = Vec::new();
    for r in row..row + row_span {
        for c in col..col + col_span {
            let Some(tc) = table_row_nodes(tbl)
                .get(r)
                .and_then(|tr| tr.path(&["a:tc"]).get(c).copied())
            else {
                continue;
            };
            let tag_start = tc.outer_span.start;
            let tag_end = tc.inner_span.start;
            let open_tag = std::str::from_utf8(&xml[tag_start..tag_end])?;
            edits.push((
                tag_start..tag_end,
                rebuild_start_tag(
                    open_tag,
                    &[],
                    &["gridSpan", "rowSpan", "hMerge", "vMerge"],
                )?,
            ));
        }
    }
    let updated = apply_start_tag_edits(&xml, edits)?;
    package.set(target_ref.slide_part.clone(), updated)
}

pub(crate) fn op_set_table_cell_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row: usize,
    col: usize,
    fill_hex: Option<&str>,
    border_hex: Option<&str>,
    border_width_pt: Option<f32>,
) -> Result<()> {
    if let Some(width) = border_width_pt {
        if !(0.25..=20.0).contains(&width) {
            return Err("table border width out of range (0.25..=20pt)".into());
        }
    }
    let fill = match fill_hex {
        Some(hex) => Some(parse_rgb_hex(hex)?),
        None => None,
    };
    let border = match border_hex {
        Some(hex) => Some(parse_rgb_hex(hex)?),
        None => None,
    };
    if fill.is_none() && border.is_none() {
        return Ok(());
    }

    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = table_node(frame)?;
    let tc = table_cell_node(tbl, row, col)?;
    let width = ((border_width_pt.unwrap_or(1.0) as f64) * 12700.0).round() as i64;

    let mut content = String::new();
    if let Some(hex) = fill {
        content.push_str(&format!(
            "<a:solidFill><a:srgbClr val=\"{hex}\"/></a:solidFill>"
        ));
    }
    if let Some(hex) = border {
        for side in ["lnL", "lnR", "lnT", "lnB"] {
            content.push_str(&format!(
                "<a:{side} w=\"{width}\"><a:solidFill><a:srgbClr val=\"{hex}\"/></a:solidFill></a:{side}>"
            ));
        }
    }

    let tc_pr = tc.path(&["a:tcPr"]).into_iter().next();
    let mut out = xml.to_vec();
    match tc_pr {
        Some(tc_pr) => {
            // Preserve existing margins/anchors and any non-fill/non-border children.
            let mut kept = String::new();
            for child in &tc_pr.children {
                if matches!(
                    child.name.as_str(),
                    "a:solidFill" | "a:lnL" | "a:lnR" | "a:lnT" | "a:lnB"
                ) {
                    continue;
                }
                kept.push_str(std::str::from_utf8(&xml[child.outer_span.clone()])?);
            }
            let rebuilt = if tc_pr.outer_span.end == tc_pr.inner_span.end {
                // Self-closing `<a:tcPr/>`.
                let attrs = tc_pr
                    .attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect::<String>();
                format!("<a:tcPr{attrs}>{kept}{content}</a:tcPr>")
            } else {
                let mut inner = String::new();
                inner.push_str(&kept);
                inner.push_str(&content);
                let open_tag =
                    std::str::from_utf8(&xml[tc_pr.outer_span.start..tc_pr.inner_span.start])?;
                format!("{open_tag}{inner}</a:tcPr>")
            };
            out.splice(tc_pr.outer_span.clone(), rebuilt.into_bytes());
        }
        None => {
            let rebuilt = format!("<a:tcPr>{content}</a:tcPr>");
            let insert_at = tc.inner_span.end;
            out.splice(insert_at..insert_at, rebuilt.into_bytes());
        }
    }
    package.set(target_ref.slide_part.clone(), out)
}

