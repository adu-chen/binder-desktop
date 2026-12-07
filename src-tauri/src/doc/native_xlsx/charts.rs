use super::*;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use std::io::Cursor;
use zip::ZipArchive;

/// 生成标准 ECMA-376 `xl/charts/chartN.xml`（兼容 Excel 打开，并在 `<c:extLst>` 保存 Binder 布局与配色元数据以实现无损往返）。
pub(super) fn build_ooxml_chart_xml(
    chart: &crate::doc::xlsx_styles::XlsxChartDef,
    sheet_name: &str,
) -> Vec<u8> {
    let quoted_sheet = if sheet_name.contains(' ') || sheet_name.contains('!') || sheet_name.contains('\'') {
        format!("'{}'", sheet_name.replace('\'', "''"))
    } else {
        sheet_name.to_string()
    };
    let clean_range = chart.range_ref.trim();
    let full_ref = if clean_range.contains('!') {
        clean_range.to_string()
    } else {
        format!("{quoted_sheet}!{clean_range}")
    };
    let show_dlbl = if chart.show_data_labels { "1" } else { "0" };
    let series_block = format!(
        "<c:ser><c:idx val=\"0\"/><c:order val=\"0\"/><c:tx><c:v>{}</c:v></c:tx><c:val><c:numRef><c:f>{}</c:f></c:numRef></c:val></c:ser><c:dLbls><c:showVal val=\"{show_dlbl}\"/></c:dLbls>",
        xml_escape(&chart.title),
        xml_escape(&full_ref)
    );
    let plot_body = match chart.kind.as_str() {
        "hbar" => format!("<c:barChart><c:barDir val=\"bar\"/><c:grouping val=\"clustered\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:barChart>"),
        "line" => format!("<c:lineChart><c:grouping val=\"standard\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:lineChart>"),
        "area" => format!("<c:areaChart><c:grouping val=\"standard\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:areaChart>"),
        "pie" => format!("<c:pieChart>{series_block}</c:pieChart>"),
        "doughnut" => format!("<c:doughnutChart>{series_block}<c:holeSize val=\"50\"/></c:doughnutChart>"),
        "scatter" => format!("<c:scatterChart><c:scatterStyle val=\"lineMarker\"/><c:ser><c:idx val=\"0\"/><c:order val=\"0\"/><c:yVal><c:numRef><c:f>{}</c:f></c:numRef></c:yVal></c:ser><c:dLbls><c:showVal val=\"{show_dlbl}\"/></c:dLbls><c:axId val=\"1\"/><c:axId val=\"2\"/></c:scatterChart>", xml_escape(&full_ref)),
        _ => format!("<c:barChart><c:barDir val=\"col\"/><c:grouping val=\"clustered\"/>{series_block}<c:axId val=\"1\"/><c:axId val=\"2\"/></c:barChart>"),
    };
    let axes = if chart.kind == "pie" || chart.kind == "doughnut" {
        String::new()
    } else if chart.kind == "scatter" {
        // ECMA-376 §21.2.2.161：scatterChart 必须配对两个 <c:valAx>（X 数值轴 + Y 数值轴），禁止使用 <c:catAx>
        let grid = if chart.show_gridlines { "<c:majorGridlines/>" } else { "" };
        format!(
            "<c:valAx><c:axId val=\"1\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:crossAx val=\"2\"/></c:valAx><c:valAx><c:axId val=\"2\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/>{grid}<c:crossAx val=\"1\"/></c:valAx>"
        )
    } else {
        let grid = if chart.show_gridlines { "<c:majorGridlines/>" } else { "" };
        format!(
            "<c:catAx><c:axId val=\"1\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:crossAx val=\"2\"/></c:catAx><c:valAx><c:axId val=\"2\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/>{grid}<c:crossAx val=\"1\"/></c:valAx>"
        )
    };
    let legend = if chart.show_legend {
        "<c:legend><c:legendPos val=\"t\"/></c:legend>"
    } else {
        ""
    };
    let meta_json = serde_json::to_string(chart).unwrap_or_default();
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<c:chartSpace xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">\
<c:chart>\
<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title>\
<c:plotArea><c:layout/>{plot_body}{axes}</c:plotArea>\
{legend}\
</c:chart>\
<c:extLst><c:ext uri=\"{{BINDER-CHART-META-V1}}\"><binderChartMeta>{}</binderChartMeta></c:ext></c:extLst>\
</c:chartSpace>",
        xml_escape(&chart.title),
        xml_escape(&meta_json),
    );
    xml.into_bytes()
}

/// 生成工作表绘图部件 `xl/drawings/drawing_*.xml` 与对应 `.rels`。
pub(super) fn build_chart_anchor(
    ch: &crate::doc::xlsx_styles::XlsxChartDef,
    rid: &str,
    shape_id: u32,
) -> String {
    let from_col = ((ch.x / 88.0).max(0.0) as u32).min(40);
    let from_row = ((ch.y / 24.0).max(0.0) as u32).min(200);
    let to_col = from_col + ((ch.width / 88.0).ceil().max(3.0) as u32);
    let to_row = from_row + ((ch.height / 24.0).ceil().max(8.0) as u32);
    format!(
        "<xdr:twoCellAnchor><xdr:from><xdr:col>{from_col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{from_row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>\
<xdr:to><xdr:col>{to_col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{to_row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>\
<xdr:graphicFrame macro=\"\"><xdr:nvGraphicFramePr><xdr:cNvPr id=\"{shape_id}\" name=\"{}\"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>\
<xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm>\
<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/chart\"><c:chart xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" r:id=\"{rid}\"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>",
        xml_escape(&ch.title)
    )
}

pub(super) fn build_ooxml_drawing_and_rels(
    sheet_stem: &str,
    charts: &[crate::doc::xlsx_styles::XlsxChartDef],
) -> (Vec<u8>, Vec<u8>) {
    let mut anchors = String::new();
    let mut rels = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">",
    );
    for (idx, ch) in charts.iter().enumerate() {
        let rid = format!("rId{}", idx + 1);
        anchors.push_str(&build_chart_anchor(ch, &rid, idx as u32 + 2));
        rels.push_str(&format!(
            "<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart\" Target=\"../charts/chart_binder_{sheet_stem}_{}.xml\"/>",
            idx + 1
        ));
    }
    rels.push_str("</Relationships>");
    let drawing = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><xdr:wsDr xmlns:xdr=\"http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">{anchors}</xdr:wsDr>"
    );
    (drawing.into_bytes(), rels.into_bytes())
}

pub(super) fn find_sheet_existing_drawing(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    sheet_meta: &XlsxSheetMeta,
) -> Option<(String, String, String)> {
    let sheet_bytes = read_zip_part(archive, &sheet_meta.part_path).ok()?;
    let sheet_text = String::from_utf8_lossy(&sheet_bytes);
    let drawing = drawing_elements(&sheet_text);
    let rid = drawing
        .iter()
        .find(|(_, _, rid)| rid.as_deref() != Some("rIdBinderDrawing"))
        .or_else(|| drawing.first())
        .and_then(|(_, _, rid)| rid.clone())?;
    let sheet_file = sheet_meta.part_path.rsplit('/').next().unwrap_or("sheet1.xml");
    let sheet_rels_path = format!("xl/worksheets/_rels/{sheet_file}.rels");
    let rels_bytes = read_zip_part(archive, &sheet_rels_path).ok()?;
    let rels = parse_relationships_map(&rels_bytes);
    let target = rels.get(&rid)?;
    let drawing_path = resolve_ooxml_relative_target("xl/worksheets", target);
    let drawing_file = drawing_path.rsplit('/').next().unwrap_or("drawing1.xml");
    let drawing_rels_path = format!("xl/drawings/_rels/{drawing_file}.rels");
    Some((rid, drawing_path, drawing_rels_path))
}

/// 把 Binder 托管图表增量合并到既有 `drawingN.xml`：保留 pic/sp/外图表锚点，仅替换 Binder 锚点。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-332
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=ExistingDrawingXmlAndBinderChartDefs | out=DrawingXmlWithReplacedBinderAnchorsAndPreservedPicSp | effect=none | does_not=dropExternalImagesShapesOrReadOnlyCharts
 */
pub(super) fn merge_binder_charts_into_drawing(
    drawing_xml: &[u8],
    drawing_rels_xml: &[u8],
    sheet_stem: &str,
    sheet_name: &str,
    charts: &[crate::doc::xlsx_styles::XlsxChartDef],
) -> (Vec<u8>, Vec<u8>, Vec<(String, Vec<u8>)>) {
    let drawing_text = String::from_utf8_lossy(drawing_xml).into_owned();
    let rels_text = String::from_utf8_lossy(drawing_rels_xml).into_owned();
    let binder_markers = [
        format!("chart_{sheet_stem}_"),
        format!("chart_binder_{sheet_stem}_"),
    ];
    let mut kept_rels = String::with_capacity(rels_text.len() + 256);
    let mut removed_rids: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut used_rids: std::collections::HashSet<String> = std::collections::HashSet::new();
    let rels_head_end = rels_text.find('>').map(|pos| pos + 1).unwrap_or(0);
    kept_rels.push_str(&rels_text[..rels_head_end]);
    let mut rest = &rels_text[rels_head_end..];
    while let Some(pos) = rest.find("<Relationship ") {
        kept_rels.push_str(&rest[..pos]);
        let after = &rest[pos..];
        let Some(end) = after.find("/>") else {
            kept_rels.push_str(after);
            rest = "";
            break;
        };
        let element = &after[..end + 2];
        let attrs = parse_raw_attributes(element);
        let id = attr_value(&attrs, "Id").unwrap_or("").to_string();
        let target = attr_value(&attrs, "Target").unwrap_or("");
        used_rids.insert(id.clone());
        if binder_markers.iter().any(|marker| target.contains(marker)) {
            removed_rids.insert(id);
        } else {
            kept_rels.push_str(element);
        }
        rest = &after[end + 2..];
    }
    kept_rels.push_str(rest);

    let mut drawing_out = String::with_capacity(drawing_text.len() + 2048);
    let mut cursor = 0usize;
    let mut anchor_spans = collect_element_spans(&drawing_text, "xdr:twoCellAnchor");
    anchor_spans.extend(collect_element_spans(&drawing_text, "xdr:oneCellAnchor"));
    anchor_spans.sort_unstable();
    for (start, end) in anchor_spans {
        drawing_out.push_str(&drawing_text[cursor..start]);
        let block = &drawing_text[start..end];
        let chart_rid = block
            .find("<c:chart")
            .and_then(|pos| {
                let tag = &block[pos..];
                let tag_end = find_tag_end(tag, 0)?;
                let tag = &tag[..=tag_end];
                tag.find("r:id=\"")
                    .map(|id_pos| &tag[id_pos + 6..])
                    .and_then(|rest| rest.find('"').map(|q| rest[..q].to_string()))
            });
        if chart_rid
            .as_deref()
            .map(|rid| removed_rids.contains(rid))
            .unwrap_or(false)
        {
            // Binder 托管旧锚点：丢弃，由本次 charts 重建。
        } else {
            drawing_out.push_str(block);
        }
        cursor = end;
    }
    drawing_out.push_str(&drawing_text[cursor..]);

    let mut new_parts = Vec::new();
    let mut shape_id = drawing_out
        .match_indices("<xdr:cNvPr id=\"")
        .filter_map(|(pos, _)| {
            let rest = &drawing_out[pos + 14..];
            rest.find('"')
                .and_then(|end| rest[..end].parse::<u32>().ok())
        })
        .max()
        .unwrap_or(1)
        + 1;
    let mut chart_index = 1usize;
    let mut rels_to_add = String::new();
    let mut anchors_to_add = String::new();
    for ch in charts {
        let mut rid = format!("rIdBinderChart{chart_index}");
        while used_rids.contains(&rid) {
            chart_index += 1;
            rid = format!("rIdBinderChart{chart_index}");
        }
        used_rids.insert(rid.clone());
        let chart_file = format!("chart_binder_{sheet_stem}_{chart_index}.xml");
        let chart_path = format!("xl/charts/{chart_file}");
        chart_index += 1;
        rels_to_add.push_str(&format!(
            "<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart\" Target=\"../charts/{chart_file}\"/>"
        ));
        anchors_to_add.push_str(&build_chart_anchor(ch, &rid, shape_id));
        shape_id += 1;
        new_parts.push((chart_path, build_ooxml_chart_xml(ch, sheet_name)));
    }
    if !anchors_to_add.is_empty() {
        // WP-1.1 严禁把新锚点追加到 </xdr:wsDr> 之后导致多根损坏 XML；必须精确插入到 </xdr:wsDr>（或 </wsDr>）之前
        if let Some(close_pos) = drawing_out
            .rfind("</xdr:wsDr>")
            .or_else(|| drawing_out.rfind("</wsDr>"))
        {
            drawing_out.insert_str(close_pos, &anchors_to_add);
        } else if let Some(self_close) = drawing_out.rfind("/>") {
            let root_tag = if drawing_out.contains("<xdr:wsDr") {
                "</xdr:wsDr>"
            } else {
                "</wsDr>"
            };
            drawing_out.replace_range(
                self_close..self_close + 2,
                &format!(">{anchors_to_add}{root_tag}"),
            );
        }
    }
    if !rels_to_add.is_empty() {
        if let Some(pos) = kept_rels.rfind("</Relationships>") {
            kept_rels.insert_str(pos, &rels_to_add);
        }
    }
    (drawing_out.into_bytes(), kept_rels.into_bytes(), new_parts)
}

pub(super) struct ParsedChartAnchor {
    rid: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub(super) fn xml_text_between<'a>(text: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let start = text.find(open)? + open.len();
    let end = text[start..].find(close)? + start;
    Some(text[start..end].trim())
}

pub(super) fn first_tag_text(text: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let start = text.find(&open)?;
    let tag_end = find_tag_end(text, start)?;
    let end = text[tag_end + 1..].find(&close)? + tag_end + 1;
    Some(text[tag_end + 1..end].trim().to_string())
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-330
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=DrawingXmlAnchorsAndChartRelationshipIds | out=ChartAnchorPixelRectangles | effect=none | does_not=readChartPartsOrMutateDrawing
 */
pub(super) fn parse_drawing_chart_anchors(drawing_xml: &str) -> Vec<ParsedChartAnchor> {
    let mut spans = collect_element_spans(drawing_xml, "xdr:twoCellAnchor");
    spans.extend(collect_element_spans(drawing_xml, "xdr:oneCellAnchor"));
    spans.sort_unstable();
    let mut out = Vec::new();
    for (start, end) in spans {
        let block = &drawing_xml[start..end];
        let Some(rid) = block
            .find("<c:chart")
            .and_then(|pos| {
                let tag = &block[pos..];
                let tag_end = find_tag_end(tag, 0)?;
                let tag = &tag[..=tag_end];
                tag.find("r:id=\"")
                    .map(|id_pos| &tag[id_pos + 6..])
                    .and_then(|rest| rest.find('"').map(|q| rest[..q].to_string()))
            })
        else {
            continue;
        };
        let from_block = xml_text_between(block, "<xdr:from>", "</xdr:from>").unwrap_or("");
        let from_col = first_tag_text(from_block, "xdr:col")
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(0.0);
        let from_row = first_tag_text(from_block, "xdr:row")
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(0.0);
        let (to_col, to_row) = if block.contains("<xdr:to>") {
            let to_block = xml_text_between(block, "<xdr:to>", "</xdr:to>").unwrap_or("");
            (
                first_tag_text(to_block, "xdr:col")
                    .and_then(|v| v.parse::<f64>().ok())
                    .unwrap_or(from_col + 6.0),
                first_tag_text(to_block, "xdr:row")
                    .and_then(|v| v.parse::<f64>().ok())
                    .unwrap_or(from_row + 10.0),
            )
        } else {
            (from_col + 6.0, from_row + 10.0)
        };
        let (ext_cx, ext_cy) = block
            .find("<xdr:ext ")
            .map(|pos| {
                let tag = &block[pos..];
                let tag_end = find_tag_end(tag, 0).unwrap_or(0);
                let tag = &tag[..=tag_end];
                let attr_num = |name: &str| -> f64 {
                    tag.find(&format!("{name}=\""))
                        .map(|i| &tag[i + name.len() + 2..])
                        .and_then(|rest| rest.find('"').map(|q| rest[..q].to_string()))
                        .and_then(|v| v.parse::<f64>().ok())
                        .unwrap_or(0.0)
                };
                (attr_num("cx"), attr_num("cy"))
            })
            .unwrap_or((0.0, 0.0));
        let width = if ext_cx > 0.0 {
            ext_cx / 9525.0
        } else {
            ((to_col - from_col).max(2.0)) * 64.0
        };
        let height = if ext_cy > 0.0 {
            ext_cy / 9525.0
        } else {
            ((to_row - from_row).max(5.0)) * 20.0
        };
        out.push(ParsedChartAnchor {
            rid,
            x: from_col * 64.0,
            y: from_row * 20.0,
            width: width.max(120.0),
            height: height.max(80.0),
        });
    }
    out
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-331
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=ChartXmlPlotAreaTypeTags | out=ModeledChartKindAndReadOnlyFlag | effect=none | does_not=rewriteUnsupportedChartXml
 */
pub(super) fn chart_kind_and_read_only(chart_xml: &str) -> (String, bool) {
    let has_bar = chart_xml.contains("<c:barChart");
    let has_line = chart_xml.contains("<c:lineChart");
    let has_pie = chart_xml.contains("<c:pieChart");
    let has_doughnut = chart_xml.contains("<c:doughnutChart");
    let has_area = chart_xml.contains("<c:areaChart");
    let has_scatter = chart_xml.contains("<c:scatterChart");
    let unsupported = chart_xml.contains("<c:radarChart")
        || chart_xml.contains("<c:surfaceChart")
        || chart_xml.contains("<c:stockChart")
        || chart_xml.contains("<c:bubbleChart")
        || chart_xml.contains("<c:ofPieChart");
    let modeled_count = [has_bar, has_line, has_pie, has_doughnut, has_area, has_scatter]
        .iter()
        .filter(|value| **value)
        .count();
    let read_only = unsupported || modeled_count != 1;
    let kind = if has_bar {
        if chart_xml.contains("<c:barDir val=\"bar\"") {
            "hbar"
        } else {
            "bar"
        }
    } else if has_line {
        "line"
    } else if has_area {
        "area"
    } else if has_doughnut {
        "doughnut"
    } else if has_pie {
        "pie"
    } else if has_scatter {
        "scatter"
    } else {
        "bar"
    };
    (kind.to_string(), read_only)
}

pub(super) fn chart_title_text(chart_xml: &str) -> String {
    let Some(start) = chart_xml.find("<c:title") else {
        return String::new();
    };
    let Some(end_rel) = chart_xml[start..].find("</c:title>") else {
        return String::new();
    };
    let block = &chart_xml[start..start + end_rel];
    xml_text_between(block, "<a:t>", "</a:t>")
        .map(str::to_string)
        .unwrap_or_default()
}

pub(super) fn chart_series_names(chart_xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cursor = 0usize;
    while let Some(start) = chart_xml[cursor..].find("<c:ser>") {
        let start = cursor + start;
        let Some(end_rel) = chart_xml[start..].find("</c:ser>") else {
            break;
        };
        let end = start + end_rel;
        let block = &chart_xml[start..end];
        if let Some(tx_start) = block.find("<c:tx>") {
            if let Some(tx_end) = block[tx_start..].find("</c:tx>") {
                let tx = &block[tx_start..tx_start + tx_end];
                let name = xml_text_between(tx, "<c:v>", "</c:v>")
                    .filter(|v| !v.is_empty())
                    .map(str::to_string)
                    .or_else(|| xl_f_refs(tx).into_iter().next());
                if let Some(name) = name {
                    out.push(name);
                }
            }
        }
        cursor = end + 1;
    }
    out
}

pub(super) fn xl_f_refs(text: &str) -> Vec<String> {
    let mut refs = Vec::new();
    let mut cursor = 0usize;
    while let Some(start) = text[cursor..].find("<c:f>") {
        let start = cursor + start + 5;
        let Some(end) = text[start..].find("</c:f>") else {
            break;
        };
        let raw = text[start..start + end].trim();
        if !raw.is_empty() {
            refs.push(raw.to_string());
        }
        cursor = start + end + 6;
    }
    refs
}

pub(super) fn normalize_chart_range_ref(raw: &str) -> Option<(Option<String>, String)> {
    let raw = raw.trim().trim_start_matches('=');
    let (sheet, range) = match raw.rsplit_once('!') {
        Some((sheet, range)) => (Some(sheet.trim_matches('\'').to_string()), range),
        None => (None, raw),
    };
    let cleaned = range.replace('$', "");
    let parts: Vec<&str> = cleaned.split(':').collect();
    let (r0, c0) = parse_a1(parts.first()?)?;
    let (r1, c1) = parts
        .get(1)
        .and_then(|part| parse_a1(part))
        .unwrap_or((r0, c0));
    let (ra, rb) = (r0.min(r1), r0.max(r1));
    let (ca, cb) = (c0.min(c1), c0.max(c1));
    let normalized = if ra == rb && ca == cb {
        format_a1(ra, ca)
    } else {
        format!("{}:{}", format_a1(ra, ca), format_a1(rb, cb))
    };
    Some((sheet, normalized))
}

pub(super) fn chart_data_range(chart_xml: &str) -> String {
    let mut refs: Vec<String> = Vec::new();
    for tag in ["c:cat", "c:val", "c:xVal", "c:yVal"] {
        let open = format!("<{tag}>");
        let close = format!("</{tag}>");
        let mut cursor = 0usize;
        while let Some(start) = chart_xml[cursor..].find(&open) {
            let start = cursor + start;
            let Some(end_rel) = chart_xml[start..].find(&close) else {
                break;
            };
            let block = &chart_xml[start..start + end_rel];
            refs.extend(xl_f_refs(block));
            cursor = start + end_rel + close.len();
        }
    }
    if refs.is_empty() {
        refs = xl_f_refs(chart_xml);
    }
    let mut best: Option<(String, String)> = None;
    for raw in refs {
        let Some((sheet, range)) = normalize_chart_range_ref(&raw) else {
            continue;
        };
        let parts: Vec<&str> = range.split(':').collect();
        let Some((r0, c0)) = parse_a1(parts[0]) else {
            continue;
        };
        let (r1, c1) = parts
            .get(1)
            .and_then(|part| parse_a1(part))
            .unwrap_or((r0, c0));
        let sheet = sheet.unwrap_or_default();
        if let Some((best_range, best_sheet)) = &mut best {
            if !best_sheet.is_empty() && sheet != *best_sheet {
                continue;
            }
            let best_parts: Vec<&str> = best_range.split(':').collect();
            if let Some((br0, bc0)) = parse_a1(best_parts[0]) {
                let (br1, bc1) = best_parts
                    .get(1)
                    .and_then(|part| parse_a1(part))
                    .unwrap_or((br0, bc0));
                let nr0 = br0.min(r0);
                let nc0 = bc0.min(c0);
                let nr1 = br1.max(r1);
                let nc1 = bc1.max(c1);
                *best_range = if nr0 == nr1 && nc0 == nc1 {
                    format_a1(nr0, nc0)
                } else {
                    format!("{}:{}", format_a1(nr0, nc0), format_a1(nr1, nc1))
                };
                if best_sheet.is_empty() {
                    *best_sheet = sheet;
                }
            }
        } else {
            best = Some((range, sheet));
        }
    }
    best.map(|(range, _)| range)
        .unwrap_or_else(|| "A1:B5".to_string())
}

/// 从工作簿 ZIP 解析单个工作表关联的原生 OOXML 图表（兼容 Binder 扩展元数据与外部 Excel 生成的图表）。
pub(super) fn parse_sheet_charts_from_archive(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    sheet_part_path: &str,
    sheet_xml: &[u8],
) -> Vec<crate::doc::xlsx_styles::XlsxChartDef> {
    let sheet_text = String::from_utf8_lossy(sheet_xml);
    let mut drawing_rids: Vec<String> = Vec::new();
    let mut scan = sheet_text.as_ref();
    while let Some(pos) = scan.find("<drawing ") {
        let rest = &scan[pos..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..end];
        if let Some(rid_pos) = tag.find("r:id=\"") {
            let after = &tag[rid_pos + 6..];
            if let Some(q) = after.find('"') {
                drawing_rids.push(after[..q].to_string());
            }
        }
        scan = &rest[end + 1..];
    }
    if drawing_rids.is_empty() {
        return Vec::new();
    }
    let sheet_file = sheet_part_path.rsplit('/').next().unwrap_or("sheet1.xml");
    let sheet_rels_path = format!("xl/worksheets/_rels/{sheet_file}.rels");
    let Ok(sheet_rels_bytes) = read_zip_part(archive, &sheet_rels_path) else {
        return Vec::new();
    };
    let sheet_rels = parse_relationships_map(&sheet_rels_bytes);
    let mut out = Vec::new();
    for drid in drawing_rids {
        let Some(target) = sheet_rels.get(&drid) else { continue };
        let drawing_path = resolve_ooxml_relative_target("xl/worksheets", target);
        let drawing_file = drawing_path.rsplit('/').next().unwrap_or("drawing1.xml");
        let drawing_rels_path = format!("xl/drawings/_rels/{drawing_file}.rels");
        let Ok(drawing_bytes) = read_zip_part(archive, &drawing_path) else {
            continue;
        };
        let drawing_text = String::from_utf8_lossy(&drawing_bytes);
        let anchors = parse_drawing_chart_anchors(&drawing_text);
        let Ok(drawing_rels_bytes) = read_zip_part(archive, &drawing_rels_path) else {
            continue;
        };
        let drawing_rels = parse_relationships_map(&drawing_rels_bytes);
        let mut chart_targets: Vec<(String, String)> = drawing_rels
            .iter()
            .filter(|(_, target)| target.contains("chart"))
            .map(|(rid, target)| (rid.clone(), target.clone()))
            .collect();
        chart_targets.sort_by(|a, b| a.0.cmp(&b.0));
        for (idx, (chart_rid, chart_target)) in chart_targets.into_iter().enumerate() {
            let chart_path = resolve_ooxml_relative_target("xl/drawings", &chart_target);
            let Ok(chart_bytes) = read_zip_part(archive, &chart_path) else {
                continue;
            };
            let chart_text = String::from_utf8_lossy(&chart_bytes);
            let anchor = anchors.iter().find(|anchor| anchor.rid == chart_rid);
            if let Some(start) = chart_text.find("<binderChartMeta>") {
                if let Some(end_rel) = chart_text[start..].find("</binderChartMeta>") {
                    let raw = &chart_text[start + "<binderChartMeta>".len()..start + end_rel];
                    let unescaped = raw
                        .replace("&quot;", "\"")
                        .replace("&amp;", "&")
                        .replace("&lt;", "<")
                        .replace("&gt;", ">");
                    if let Ok(def) =
                        serde_json::from_str::<crate::doc::xlsx_styles::XlsxChartDef>(&unescaped)
                    {
                        if let Some(anchor) = anchor {
                            let mut def = def;
                            def.x = anchor.x;
                            def.y = anchor.y;
                            def.width = anchor.width;
                            def.height = anchor.height;
                            out.push(def);
                        } else {
                            out.push(def);
                        }
                        continue;
                    }
                }
            }
            let (kind, read_only) = chart_kind_and_read_only(&chart_text);
            let title = chart_title_text(&chart_text);
            let series_names = chart_series_names(&chart_text);
            let range_ref = chart_data_range(&chart_text);
            let (x, y, width, height) = anchor
                .map(|anchor| (anchor.x, anchor.y, anchor.width, anchor.height))
                .unwrap_or((120.0 + idx as f64 * 32.0, 64.0 + idx as f64 * 32.0, 380.0, 240.0));
            out.push(crate::doc::xlsx_styles::XlsxChartDef {
                id: format!("chart-ooxml-{}-{}", sheet_file, chart_rid),
                kind,
                title: if title.is_empty() {
                    format!("图表 {}", idx + 1)
                } else {
                    title
                },
                range_ref,
                x,
                y,
                width,
                height,
                show_legend: chart_text.contains("<c:legend"),
                show_data_labels: chart_text.contains("<c:showVal val=\"1\""),
                show_gridlines: chart_text.contains("Gridlines"),
                transpose: false,
                palette_idx: 0,
                read_only,
                series_names,
                external: true,
            });
        }
    }
    out
}

pub(super) fn parse_relationships_map(xml: &[u8]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(true);
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if local_name(e.name().as_ref()) == b"Relationship" {
                    let (mut id, mut target) = (None, None);
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"Id" => id = attr.unescape_value().ok().map(|v| v.into_owned()),
                            b"Target" => target = attr.unescape_value().ok().map(|v| v.into_owned()),
                            _ => {}
                        }
                    }
                    if let (Some(i), Some(t)) = (id, target) {
                        map.insert(i, t);
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    map
}

pub(super) fn resolve_ooxml_relative_target(base_dir: &str, target: &str) -> String {
    let clean = target.trim_start_matches('/');
    if clean.starts_with("xl/") {
        return clean.to_string();
    }
    let mut parts: Vec<&str> = base_dir.split('/').collect();
    for seg in clean.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

