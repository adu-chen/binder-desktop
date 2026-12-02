//! DOC-CONVERT · 页面设置、页眉页脚与节属性编解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::html::find_matching_html_close;
use super::math::resolve_word_rel_zip_path;
use super::package::DEFAULT_SETTINGS_XML;
use super::styles::DocxPackageContext;
use super::units::normalize_hex_color;
use super::xml::{
    direct_child_elements, escape_xml_attr, escape_xml_text, extract_tag_name, find_first_child,
    find_xml_tag_end, unescape_entities, xml_attr,
};
use super::{PageSetupMeta, WatermarkStyle, NS_O, NS_V};
use std::collections::BTreeMap;

fn twips_to_mm_round1(twips: u32) -> f64 {
    ((twips as f64 * 25.4 / 1440.0) * 10.0).round() / 10.0
}

pub(super) fn mm_to_twips(mm: f64) -> u32 {
    (mm.clamp(0.0, 200.0) * 1440.0 / 25.4).round() as u32
}

fn classify_paper_size(w_twips: u32, h_twips: u32) -> &'static str {
    let short = w_twips.min(h_twips);
    let long = w_twips.max(h_twips);
    let near = |a: u32, b: u32, ta: u32, tb: u32| a.abs_diff(ta) <= 150 && b.abs_diff(tb) <= 150;
    if near(short, long, 12240, 15840) {
        "Letter"
    } else if near(short, long, 12240, 20160) {
        "Legal"
    } else if near(short, long, 16838, 23811) {
        "A3"
    } else if near(short, long, 10318, 14570) {
        "B5"
    } else if near(short, long, 8391, 11906) {
        "A5"
    } else {
        "A4"
    }
}

pub(super) fn paper_size_portrait_twips(paper: &str) -> (u32, u32) {
    match paper {
        "Letter" => (12240, 15840),
        "Legal" => (12240, 20160),
        "A3" => (16838, 23811),
        "B5" => (10318, 14570),
        "A5" => (8391, 11906),
        _ => (11906, 16838),
    }
}

fn field_instr_is_page(instr: &str) -> bool {
    instr
        .split_whitespace()
        .next()
        .is_some_and(|token| token.eq_ignore_ascii_case("PAGE"))
}

fn parse_vml_style_prop<'a>(style: &'a str, key: &str) -> Option<&'a str> {
    for part in style.split(';') {
        if let Some((k, v)) = part.split_once(':') {
            if k.trim().eq_ignore_ascii_case(key) {
                let val = v.trim();
                if !val.is_empty() {
                    return Some(val);
                }
            }
        }
    }
    None
}

fn normalize_vml_color(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.eq_ignore_ascii_case("silver") {
        return "#C0C0C0".to_string();
    }
    if trimmed.eq_ignore_ascii_case("gray") || trimmed.eq_ignore_ascii_case("grey") {
        return "#808080".to_string();
    }
    trimmed.to_string()
}

pub(super) fn extract_watermark_style(xml: &str) -> Option<WatermarkStyle> {
    let mut search_from = 0usize;
    let (tp_pos, tp_end) = loop {
        let rel = xml[search_from..].find("<v:textpath")?;
        let pos = search_from + rel;
        let end = find_xml_tag_end(xml, pos)?;
        if xml_attr(&xml[pos..end], "string").is_some() {
            break (pos, end);
        }
        search_from = end;
    };
    let tp_tag = &xml[tp_pos..tp_end];

    let mut style = WatermarkStyle::default();
    if let Some(tp_style) = xml_attr(tp_tag, "style") {
        if let Some(ff) = parse_vml_style_prop(&tp_style, "font-family") {
            let cleaned = ff.trim_matches(|c| c == '"' || c == '\'').trim();
            if !cleaned.is_empty() {
                style.font_family = Some(cleaned.to_string());
            }
        }
    }

    if let Some(shape_pos) = xml[..tp_pos].rfind("<v:shape") {
        if let Some(shape_end) = find_xml_tag_end(xml, shape_pos) {
            let shape_tag = &xml[shape_pos..shape_end];
            if let Some(fc) = xml_attr(shape_tag, "fillcolor") {
                if !fc.trim().is_empty() {
                    style.color = Some(normalize_vml_color(&fc));
                }
            }
            if let Some(s) = xml_attr(shape_tag, "style") {
                if let Some(rot_str) = parse_vml_style_prop(&s, "rotation") {
                    if let Ok(deg) = rot_str.parse::<f64>() {
                        let norm = (deg.round() as i32).rem_euclid(360);
                        let css_deg = if norm > 180 { norm - 360 } else { norm };
                        style.rotation = Some(css_deg);
                    }
                }
                if let Some(w_str) = parse_vml_style_prop(&s, "width") {
                    let pt = w_str
                        .trim_end_matches("pt")
                        .trim()
                        .parse::<f64>()
                        .ok();
                    if let Some(w) = pt {
                        style.size = Some(if w < 360.0 {
                            "sm".to_string()
                        } else if w > 520.0 {
                            "lg".to_string()
                        } else {
                            "md".to_string()
                        });
                    }
                }
            }
        }
        let shape_slice = &xml[shape_pos..tp_pos];
        if let Some(fill_pos) = shape_slice.find("<v:fill") {
            if let Some(fill_end) = find_xml_tag_end(shape_slice, fill_pos) {
                if let Some(op_str) = xml_attr(&shape_slice[fill_pos..fill_end], "opacity") {
                    let op_trim = op_str.trim();
                    let parsed = if let Some(pct) = op_trim.strip_suffix('%') {
                        pct.trim().parse::<f64>().ok().map(|v| v / 100.0)
                    } else {
                        op_trim.parse::<f64>().ok()
                    };
                    if let Some(val) = parsed {
                        if val.is_finite() && val > 0.0 {
                            style.opacity = Some(val.clamp(0.05, 1.0));
                        }
                    }
                }
            }
        }
    }

    if style == WatermarkStyle::default() {
        None
    } else {
        Some(style)
    }
}

pub(super) fn extract_header_footer_non_field_text(xml: &str) -> (String, bool, Option<String>) {
    let mut has_page_number = false;
    let mut watermark = None;
    let mut wm_search = 0usize;
    while let Some(rel) = xml[wm_search..].find("<v:textpath") {
        let pos = wm_search + rel;
        let Some(end) = find_xml_tag_end(xml, pos) else {
            break;
        };
        if let Some(s) = xml_attr(&xml[pos..end], "string") {
            if !s.trim().is_empty() {
                watermark = Some(s.trim().to_string());
                break;
            }
        }
        wm_search = end;
    }
    // Strip fldSimple, instrText, fldChar field results & w:pict before extracting text
    let mut clean = String::new();
    let mut pos = 0usize;
    let mut fld_depth = 0usize;
    let mut in_field_result = false;
    while let Some(rel_lt) = xml[pos..].find('<') {
        let lt = pos + rel_lt;
        let Some(end) = find_xml_tag_end(xml, lt) else {
            break;
        };
        let tag = &xml[lt..end];
        let name = extract_tag_name(tag);
        if name == "w:fldSimple" {
            if xml_attr(tag, "w:instr").is_some_and(|i| field_instr_is_page(&i)) {
                has_page_number = true;
            }
            if !tag.trim_end().ends_with("/>") {
                let (_inner_end, close_end) = find_matching_html_close(xml, end, "w:fldsimple");
                pos = close_end;
                continue;
            }
            pos = end;
            continue;
        }
        if name == "w:instrText" {
            if !tag.trim_end().ends_with("/>") {
                if let Some(close_rel) = xml[end..].find("</w:instrText>") {
                    let instr = unescape_entities(&xml[end..end + close_rel]);
                    if field_instr_is_page(&instr) {
                        has_page_number = true;
                    }
                    pos = end + close_rel + "</w:instrText>".len();
                    continue;
                }
            }
            pos = end;
            continue;
        }
        if name == "w:pict" && !tag.trim_end().ends_with("/>") {
            let (_, close_end) = find_matching_html_close(xml, end, "w:pict");
            pos = close_end;
            continue;
        }
        if name == "w:fldChar" {
            if let Some(ftype) = xml_attr(tag, "w:fldCharType") {
                if ftype == "begin" {
                    fld_depth += 1;
                } else if ftype == "separate" {
                    in_field_result = true;
                } else if ftype == "end" {
                    fld_depth = fld_depth.saturating_sub(1);
                    if fld_depth == 0 {
                        in_field_result = false;
                    }
                }
            }
        } else if name == "w:t" && !tag.trim_end().ends_with("/>") && !in_field_result {
            if let Some(close_rel) = xml[end..].find("</w:t>") {
                let text = unescape_entities(&xml[end..end + close_rel]);
                clean.push_str(&text);
                pos = end + close_rel + "</w:t>".len();
                continue;
            }
        }
        pos = end;
    }
    (clean.trim().to_string(), has_page_number, watermark)
}

const PAGE_FIELD: &str = r#"<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>"#;

/// Byte ranges within the paragraph. Complex fields are editable only when their runs
/// contain no surrounding text, bookmark, or other element that the operation could remove.
fn page_field_ranges(paragraph: &str) -> Result<Vec<std::ops::Range<usize>>, ()> {
    let nodes = direct_child_elements(paragraph);
    let mut fields = Vec::new();
    let mut open: Option<(usize, String, bool, bool)> = None;
    for node in nodes {
        if node.name == "w:fldSimple" && open.is_none() {
            if xml_attr(node.open_tag(paragraph), "w:instr")
                .is_some_and(|s| field_instr_is_page(&s))
            {
                fields.push(node.open_start..node.close_end);
            }
            continue;
        }
        if node.name != "w:r" {
            if let Some((_, _, _, safe)) = open.as_mut() {
                *safe = false;
            }
            continue;
        }
        let inner = node.inner_xml(paragraph);
        let children = direct_child_elements(inner);
        if open.is_none() && children.len() == 1 && children[0].name == "w:pgNum" {
            fields.push(node.open_start..node.close_end);
            continue;
        }
        let mut ends = false;
        let mut safe_run = true;
        for child in children {
            if child.name == "w:rPr" {
                continue;
            }
            if ends {
                safe_run = false;
            }
            match child.name.as_str() {
                "w:fldChar" => match xml_attr(child.open_tag(inner), "w:fldCharType").as_deref() {
                    Some("begin") => {
                        if open.is_some() {
                            return Err(());
                        }
                        open = Some((node.open_start, String::new(), false, safe_run));
                    }
                    Some("separate") => open.as_mut().ok_or(())?.2 = true,
                    Some("end") => {
                        if open.is_none() {
                            return Err(());
                        }
                        ends = true;
                    }
                    _ => return Err(()),
                },
                "w:instrText" => {
                    if let Some((_, instruction, false, _)) = open.as_mut() {
                        instruction.push_str(&unescape_entities(child.inner_xml(inner)));
                    } else {
                        safe_run = false;
                    }
                }
                "w:t" if !ends && open.as_ref().is_some_and(|f| f.2) => {}
                _ => safe_run = false,
            }
        }
        if let Some((_, _, _, safe)) = open.as_mut() {
            *safe &= safe_run;
        }
        if ends {
            let (start, instruction, _, safe) = open.take().ok_or(())?;
            if field_instr_is_page(&instruction) {
                if !safe {
                    return Err(());
                }
                fields.push(start..node.close_end);
            }
        }
    }
    if open.is_some() {
        return Err(());
    }
    Ok(fields)
}

/// 检测页眉（底部分隔线）或页脚（顶部分隔线）是否含有效 `<w:pBdr>` 规则线（F-D02）。
pub(super) fn extract_header_footer_border_rule(xml: &str, is_header: bool) -> bool {
    let side = if is_header { "w:bottom" } else { "w:top" };
    let mut search = 0usize;
    while let Some(rel) = xml[search..].find("<w:pBdr") {
        let start = search + rel;
        let Some(end_rel) = xml[start..].find("</w:pBdr>") else {
            break;
        };
        let bdr = &xml[start..start + end_rel];
        if let Some(side_rel) = bdr.find(&format!("<{side}")) {
            let side_slice = &bdr[side_rel..];
            if let Some(tag_end) = find_xml_tag_end(side_slice, 0) {
                let tag = &side_slice[..tag_end];
                let val = xml_attr(tag, "w:val").unwrap_or_default();
                if !val.is_empty()
                    && !val.eq_ignore_ascii_case("none")
                    && !val.eq_ignore_ascii_case("nil")
                {
                    return true;
                }
            }
        }
        search = start + end_rel + "</w:pBdr>".len();
    }
    false
}

fn parse_hf_rpr(props: &str) -> (bool, bool, Option<bool>, Option<String>, Option<String>, Option<f64>) {
    let bold = props.contains("<w:b/>")
        || props.contains("<w:b />")
        || xml_tag_flag_on(props, "w:b");
    let italic = props.contains("<w:i/>")
        || props.contains("<w:i />")
        || xml_tag_flag_on(props, "w:i");
    let underline = if let Some(u_pos) = props.find("<w:u") {
        find_xml_tag_end(props, u_pos).and_then(|u_end| {
            let tag = &props[u_pos..u_end];
            let next_ch = tag.as_bytes().get(4).copied();
            if !matches!(next_ch, Some(b' ' | b'/' | b'>')) {
                return None;
            }
            let val = xml_attr(tag, "w:val").unwrap_or_else(|| "single".to_string());
            if val.eq_ignore_ascii_case("none") {
                None
            } else {
                Some(true)
            }
        })
    } else {
        None
    };
    let color_hex = props.find("<w:color").and_then(|c_pos| {
        let c_end = find_xml_tag_end(props, c_pos)?;
        let raw = xml_attr(&props[c_pos..c_end], "w:val")?;
        let trimmed = raw.trim().trim_start_matches('#');
        if trimmed.len() == 6 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
            Some(format!("#{}", trimmed.to_ascii_uppercase()))
        } else {
            None
        }
    });
    let font_family = props.find("<w:rFonts").and_then(|f_pos| {
        let f_end = find_xml_tag_end(props, f_pos)?;
        let tag = &props[f_pos..f_end];
        xml_attr(tag, "w:eastAsia")
            .or_else(|| xml_attr(tag, "w:ascii"))
            .or_else(|| xml_attr(tag, "w:hAnsi"))
            .filter(|s| !s.trim().is_empty())
    });
    let font_size_pt = props.find("<w:sz").and_then(|s_pos| {
        let s_end = find_xml_tag_end(props, s_pos)?;
        let tag = &props[s_pos..s_end];
        if !matches!(tag.as_bytes().get(5).copied(), Some(b' ' | b'/' | b'>')) {
            return None;
        }
        let half_pt = xml_attr(tag, "w:val")?.parse::<f64>().ok()?;
        if half_pt > 0.0 {
            Some((half_pt / 2.0 * 10.0).round() / 10.0)
        } else {
            None
        }
    });
    (bold, italic, underline, color_hex, font_family, font_size_pt)
}

fn xml_tag_flag_on(xml: &str, tag_name: &str) -> bool {
    let needle = format!("<{tag_name}");
    let mut search = 0usize;
    while let Some(rel) = xml[search..].find(&needle) {
        let pos = search + rel;
        let Some(end) = find_xml_tag_end(xml, pos) else {
            break;
        };
        let tag = &xml[pos..end];
        let next_ch = tag.as_bytes().get(needle.len()).copied();
        if matches!(next_ch, Some(b' ' | b'/' | b'>')) {
            match xml_attr(tag, "w:val") {
                None => return true,
                Some(v) => {
                    let v = v.trim();
                    if v != "0" && !v.eq_ignore_ascii_case("false") && !v.eq_ignore_ascii_case("off") {
                        return true;
                    }
                }
            }
        }
        search = end;
    }
    false
}

/// Retain real field positions & rich formatting for page display (F-D01/F-D02).
pub(super) fn page_object_paragraphs(xml: &str) -> Option<Vec<super::layout::PageObjectParagraph>> {
    use super::layout::{PageObjectParagraph, PageObjectRun};
    let root = direct_child_elements(xml).into_iter().next()?;
    let inner = root.inner_xml(xml);
    let mut paragraphs = Vec::new();
    for p in direct_child_elements(inner) {
        if p.name != "w:p" {
            return None;
        }
        let paragraph = p.inner_xml(inner);
        if paragraph.contains("<v:textpath")
            && !paragraph.contains("<w:t>")
            && !paragraph.contains("<w:t ")
        {
            continue;
        }
        let page_fields = page_field_ranges(paragraph).ok()?;
        let props = find_first_child(paragraph, "w:pPr").map(|props| props.inner_xml(paragraph));
        let align = props.and_then(|props| {
            find_first_child(props, "w:jc").and_then(|el| xml_attr(el.open_tag(props), "w:val"))
        });
        let mut runs = Vec::new();
        for node in direct_child_elements(paragraph) {
            if let Some(field) = page_fields.iter().find(|f| f.contains(&node.open_start)) {
                if node.open_start == field.start {
                    let node_inner = node.inner_xml(paragraph);
                    let rpr = find_first_child(node_inner, "w:rPr")
                        .map_or(node_inner, |el| el.inner_xml(node_inner));
                    let (bold, italic, underline, color_hex, font_family, font_size_pt) =
                        parse_hf_rpr(rpr);
                    runs.push(PageObjectRun {
                        text: String::new(),
                        field: Some("page".into()),
                        bold,
                        italic,
                        underline,
                        color_hex,
                        font_family,
                        font_size_pt,
                        tab: None,
                    });
                }
                continue;
            }
            if node.name == "w:pPr"
                || node.name == "w:bookmarkStart"
                || node.name == "w:bookmarkEnd"
            {
                continue;
            }
            let contents = node.inner_xml(paragraph);
            if node.name == "w:fldSimple" {
                let instr = xml_attr(node.open_tag(paragraph), "w:instr")?;
                let kw = instr.split_whitespace().next()?;
                let mapped_field = if kw.eq_ignore_ascii_case("NUMPAGES") {
                    Some("totalPages")
                } else if kw.eq_ignore_ascii_case("PAGE") {
                    Some("page")
                } else if kw.eq_ignore_ascii_case("DATE") {
                    Some("date")
                } else {
                    None
                };
                if let Some(field_name) = mapped_field {
                    let rpr = find_first_child(contents, "w:r")
                        .and_then(|r| {
                            let ri = r.inner_xml(contents);
                            find_first_child(ri, "w:rPr").map(|p| p.inner_xml(ri))
                        })
                        .unwrap_or(contents);
                    let (bold, italic, underline, color_hex, font_family, font_size_pt) =
                        parse_hf_rpr(rpr);
                    runs.push(PageObjectRun {
                        text: String::new(),
                        field: Some(field_name.into()),
                        bold,
                        italic,
                        underline,
                        color_hex,
                        font_family,
                        font_size_pt,
                        tab: None,
                    });
                    continue;
                }
                return None;
            }
            if node.name != "w:r" {
                return None;
            }
            let rpr =
                find_first_child(contents, "w:rPr").map_or("", |props| props.inner_xml(contents));
            let (bold, italic, underline, color_hex, font_family, font_size_pt) = parse_hf_rpr(rpr);
            let mut text = String::new();
            for child in direct_child_elements(contents) {
                match child.name.as_str() {
                    "w:rPr" => {}
                    "w:t" => text.push_str(&unescape_entities(child.inner_xml(contents))),
                    "w:tab" => {
                        if !text.is_empty() {
                            runs.push(PageObjectRun {
                                text: std::mem::take(&mut text),
                                field: None,
                                bold,
                                italic,
                                underline,
                                color_hex: color_hex.clone(),
                                font_family: font_family.clone(),
                                font_size_pt,
                                tab: None,
                            });
                        }
                        runs.push(PageObjectRun {
                            text: String::new(),
                            field: None,
                            bold: false,
                            italic: false,
                            underline: None,
                            color_hex: None,
                            font_family: None,
                            font_size_pt: None,
                            tab: Some(true),
                        });
                    }
                    "w:br" => text.push('\n'),
                    _ => return None,
                }
            }
            if !text.is_empty() {
                runs.push(PageObjectRun {
                    text,
                    field: None,
                    bold,
                    italic,
                    underline,
                    color_hex,
                    font_family,
                    font_size_pt,
                    tab: None,
                });
            }
        }
        if !runs.is_empty() {
            paragraphs.push(PageObjectParagraph { align, runs });
        }
    }
    Some(paragraphs)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-199
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=originalHeaderFooterPartAndRequestedPageObjectChanges | out=locallyPatchedHeaderFooterXmlOrProtectedPartError | does_not=regenerateExistingPart
 */
pub(super) fn patch_existing_page_object(
    xml: &str,
    kind: &str,
    before: &super::layout::HeaderFooterContent,
    after: &super::layout::HeaderFooterContent,
) -> Result<String, crate::ipc::IpcError> {
    let protected = || {
        super::convert_fail(
        "DOC_LAYOUT_PAGE_OBJECT_PROTECTED: 无法定位页眉页脚中的独立编辑目标，原内容和未保存编辑已保留",
    )
    };
    let root = direct_child_elements(xml)
        .into_iter()
        .next()
        .ok_or_else(protected)?;
    if root.name != if kind == "header" { "w:hdr" } else { "w:ftr" } {
        return Err(protected());
    }
    if root.self_closing && before != after {
        let open = root.open_tag(xml).trim_end_matches("/>").trim_end();
        let expanded = format!(
            "{}{open}></{}>{}",
            &xml[..root.open_start],
            root.name,
            &xml[root.close_end..]
        );
        return patch_existing_page_object(&expanded, kind, before, after);
    }
    let inner = root.inner_xml(xml);
    let paragraphs = direct_child_elements(inner);
    let mut changes = Vec::new();
    if before.page_number != after.page_number {
        let mut fields = Vec::new();
        for paragraph in paragraphs.iter().filter(|p| p.name == "w:p") {
            let ranges = page_field_ranges(paragraph.inner_xml(inner)).map_err(|_| protected())?;
            let offset = root.inner_start + paragraph.inner_start;
            fields.extend(
                ranges
                    .into_iter()
                    .map(|r| (offset + r.start)..(offset + r.end)),
            );
        }
        if after.page_number {
            if !fields.is_empty() || root.self_closing {
                return Err(protected());
            }
            let paragraph =
                format!(r#"<w:p><w:pPr><w:jc w:val="center"/></w:pPr>{PAGE_FIELD}</w:p>"#);
            changes.push((root.inner_end..root.inner_end, paragraph));
        } else {
            if fields.len() != 1 {
                return Err(protected());
            }
            changes.push((fields.pop().unwrap(), String::new()));
        }
    }
    if before.text != after.text {
        let mut text_nodes = Vec::new();
        for paragraph in paragraphs.iter().filter(|p| p.name == "w:p") {
            let content = paragraph.inner_xml(inner);
            // Treat ordinary text surrounding fields as independent source ranges.
            // A whole-text control cannot unambiguously redistribute text over multiple runs.
            let field_ranges = page_field_ranges(content).map_err(|_| protected())?;
            for run in direct_child_elements(content)
                .into_iter()
                .filter(|r| r.name == "w:r")
            {
                if field_ranges
                    .iter()
                    .any(|range| range.contains(&run.open_start))
                {
                    continue;
                }
                let run_content = run.inner_xml(content);
                for node in direct_child_elements(run_content)
                    .into_iter()
                    .filter(|n| n.name == "w:t" && !n.self_closing)
                {
                    if before.text == unescape_entities(node.inner_xml(run_content)).trim() {
                        let offset = root.inner_start + paragraph.inner_start + run.inner_start;
                        text_nodes.push((offset + node.inner_start)..(offset + node.inner_end));
                    }
                }
            }
        }
        if let [range] = text_nodes.as_slice() {
            let original = &xml[range.clone()];
            let first = original.len() - original.trim_start().len();
            let last = original.trim_end().len();
            changes.push((
                range.clone(),
                format!(
                    "{}{}{}",
                    &original[..first],
                    escape_xml_text(&after.text),
                    &original[last.max(first)..]
                ),
            ));
        } else if before.text.is_empty()
            && !root.self_closing
            && paragraphs.iter().all(|p| p.name == "w:p")
        {
            let text = escape_xml_text(&after.text);
            changes.push((
                root.inner_end..root.inner_end,
                format!(r#"<w:p><w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>"#),
            ));
        } else {
            return Err(protected());
        }
    }
    if before.watermark != after.watermark {
        let dedicated = paragraphs
            .iter()
            .filter_map(|p| {
                if p.name != "w:p" {
                    return None;
                }
                let raw = p.full_xml(inner);
                (raw.contains("<v:textpath") && !raw.contains("<w:t>") && !raw.contains("<w:t "))
                    .then_some(p)
            })
            .collect::<Vec<_>>();
        if before.watermark.is_some() && dedicated.len() != 1 {
            return Err(protected());
        }
        if let Some(paragraph) = dedicated.first() {
            let raw = paragraph.full_xml(inner);
            let replacement = if let Some(text) = after.watermark.as_deref() {
                let start = raw.find("<v:textpath").ok_or_else(protected)?;
                let end = find_xml_tag_end(raw, start).ok_or_else(protected)?;
                let tag = &raw[start..end];
                let marker = "string=\"";
                let from = tag.find(marker).ok_or_else(protected)? + marker.len();
                let to = from + tag[from..].find('"').ok_or_else(protected)?;
                format!(
                    "{}{}{}",
                    &raw[..start + from],
                    escape_xml_attr(text),
                    &raw[start + to..]
                )
            } else {
                let body = paragraph.inner_xml(inner);
                let mut content = direct_child_elements(body)
                    .into_iter()
                    .filter(|child| child.name != "w:pPr");
                let run = content
                    .next()
                    .filter(|child| child.name == "w:r")
                    .ok_or_else(protected)?;
                if content.next().is_some() {
                    return Err(protected());
                }
                let run = run.inner_xml(body);
                let mut content = direct_child_elements(run)
                    .into_iter()
                    .filter(|child| child.name != "w:rPr");
                let pict = content
                    .next()
                    .filter(|child| child.name == "w:pict")
                    .ok_or_else(protected)?;
                if content.next().is_some() {
                    return Err(protected());
                }
                let shape_nodes = direct_child_elements(pict.inner_xml(run));
                if shape_nodes
                    .iter()
                    .filter(|child| child.name == "v:shape")
                    .count()
                    != 1
                    || shape_nodes
                        .iter()
                        .any(|child| child.name != "v:shapetype" && child.name != "v:shape")
                    || raw.matches("<v:textpath").count() != 1
                {
                    return Err(protected());
                }
                String::new()
            };
            changes.push((
                (root.inner_start + paragraph.open_start)..(root.inner_start + paragraph.close_end),
                replacement,
            ));
        } else if let Some(text) = after.watermark.as_deref() {
            if kind != "header" || root.self_closing {
                return Err(protected());
            }
            let generated = build_header_xml(&PageSetupMeta {
                watermark: Some(text.into()),
                ..PageSetupMeta::default()
            })
            .ok_or_else(protected)?;
            let el = direct_child_elements(&generated)
                .into_iter()
                .next()
                .ok_or_else(protected)?;
            let paragraph = el.inner_xml(&generated).replacen(
                "<w:pict>",
                &format!(r#"<w:pict xmlns:v="{NS_V}" xmlns:o="{NS_O}">"#),
                1,
            );
            changes.push((root.inner_end..root.inner_end, paragraph));
        }
    }
    changes.sort_by_key(|(range, _)| range.start);
    if changes
        .windows(2)
        .any(|pair| pair[0].0.end > pair[1].0.start)
    {
        return Err(protected());
    }
    let mut result = xml.to_string();
    for (range, replacement) in changes.into_iter().rev() {
        result.replace_range(range, &replacement);
    }
    Ok(result)
}

pub(super) fn find_default_sect_ref_rid_and_target(
    s_inner: &str,
    tag_name: &str,
    ctx: &DocxPackageContext,
    fallback_zip_path: &str,
) -> Option<(String, String)> {
    let ref_el = direct_child_elements(s_inner).into_iter().find(|el| {
        el.name == tag_name
            && xml_attr(el.open_tag(s_inner), "w:type")
                .is_none_or(|t| t.eq_ignore_ascii_case("default"))
    })?;
    let rid = xml_attr(ref_el.open_tag(s_inner), "r:id")?;
    let target_key = match ctx.relationships.get(&rid) {
        Some(rel) => resolve_word_rel_zip_path(rel)?,
        None => fallback_zip_path.to_string(),
    };
    Some((rid, target_key))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-016
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=documentXmlSectPrAndPackageParts | out=PageSetupMeta | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn extract_page_setup(
    document_xml: &str,
    sect_pr_xml: &str,
    ctx: &DocxPackageContext,
    parts_xml: &BTreeMap<String, String>,
) -> PageSetupMeta {
    let mut ps = PageSetupMeta::default();
    if let Some(doc_el) = direct_child_elements(document_xml)
        .into_iter()
        .find(|e| e.name == "w:document" || e.name.ends_with(":document"))
    {
        let doc_inner = doc_el.inner_xml(document_xml);
        if let Some(bg) = find_first_child(doc_inner, "w:background") {
            if let Some(c) =
                xml_attr(bg.open_tag(doc_inner), "w:color").and_then(|v| normalize_hex_color(&v))
            {
                ps.page_color = Some(format!("#{c}"));
            }
        }
    }
    if let Some(sect_el) = direct_child_elements(sect_pr_xml).into_iter().next() {
        let s_inner = sect_el.inner_xml(sect_pr_xml);
        if let Some(pgsz) = find_first_child(s_inner, "w:pgSz") {
            let open = pgsz.open_tag(s_inner);
            let w = xml_attr(open, "w:w")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(11906);
            let h = xml_attr(open, "w:h")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(16838);
            let orient = xml_attr(open, "w:orient");
            ps.paper_size = classify_paper_size(w, h).to_string();
            ps.orientation = if orient.as_deref() == Some("landscape") || w > h {
                "landscape".to_string()
            } else {
                "portrait".to_string()
            };
        }
        if let Some(pgmar) = find_first_child(s_inner, "w:pgMar") {
            let open = pgmar.open_tag(s_inner);
            if let Some(v) = xml_attr(open, "w:top").and_then(|s| s.parse::<u32>().ok()) {
                ps.margin_top_mm = twips_to_mm_round1(v);
            }
            if let Some(v) = xml_attr(open, "w:right").and_then(|s| s.parse::<u32>().ok()) {
                ps.margin_right_mm = twips_to_mm_round1(v);
            }
            if let Some(v) = xml_attr(open, "w:bottom").and_then(|s| s.parse::<u32>().ok()) {
                ps.margin_bottom_mm = twips_to_mm_round1(v);
            }
            if let Some(v) = xml_attr(open, "w:left").and_then(|s| s.parse::<u32>().ok()) {
                ps.margin_left_mm = twips_to_mm_round1(v);
            }
        }
        if let Some(cols) = find_first_child(s_inner, "w:cols") {
            if let Some(n) =
                xml_attr(cols.open_tag(s_inner), "w:num").and_then(|s| s.parse::<u32>().ok())
            {
                ps.columns = n.clamp(1, 4);
            }
        }
        if let Some((_rid, target_key)) = find_default_sect_ref_rid_and_target(
            s_inner,
            "w:headerReference",
            ctx,
            "word/header1.xml",
        ) {
            if let Some(hdr_xml) = parts_xml.get(&target_key) {
                let (text, _, watermark) = extract_header_footer_non_field_text(hdr_xml);
                if !text.is_empty() {
                    ps.header_text = Some(text);
                }
                ps.watermark = watermark;
                ps.watermark_style = extract_watermark_style(hdr_xml);
            }
        }
        if let Some((_rid, target_key)) = find_default_sect_ref_rid_and_target(
            s_inner,
            "w:footerReference",
            ctx,
            "word/footer1.xml",
        ) {
            if let Some(ftr_xml) = parts_xml.get(&target_key) {
                let (text, has_pg, _) = extract_header_footer_non_field_text(ftr_xml);
                if !text.is_empty() {
                    ps.footer_text = Some(text);
                }
                ps.show_page_number = has_pg;
            }
        }
    }
    ps
}

pub(super) fn page_setup_equivalent(a: &PageSetupMeta, b: &PageSetupMeta) -> bool {
    let opt_str = |s: &Option<String>| {
        s.as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    let opt_color = |s: &Option<String>| s.as_deref().and_then(normalize_hex_color);
    a.paper_size == b.paper_size
        && a.orientation == b.orientation
        && (a.margin_top_mm - b.margin_top_mm).abs() < 0.25
        && (a.margin_right_mm - b.margin_right_mm).abs() < 0.25
        && (a.margin_bottom_mm - b.margin_bottom_mm).abs() < 0.25
        && (a.margin_left_mm - b.margin_left_mm).abs() < 0.25
        && a.columns.max(1) == b.columns.max(1)
        && opt_color(&a.page_color) == opt_color(&b.page_color)
        && opt_str(&a.header_text) == opt_str(&b.header_text)
        && opt_str(&a.footer_text) == opt_str(&b.footer_text)
        && a.show_page_number == b.show_page_number
        && opt_str(&a.watermark) == opt_str(&b.watermark)
}

pub(super) fn sync_settings_display_background_shape(
    settings_xml: Option<&str>,
    enable: bool,
) -> Option<String> {
    if enable {
        match settings_xml {
            None => Some(DEFAULT_SETTINGS_XML.to_string()),
            Some(existing) => {
                if existing.contains("displayBackgroundShape") {
                    Some(existing.to_string())
                } else if let Some(root) = direct_child_elements(existing)
                    .into_iter()
                    .find(|el| el.name == "w:settings" || el.name.ends_with(":settings"))
                {
                    let inner = root.inner_xml(existing);
                    let target_pos = super::ooxml_validator::SETTINGS_CHILD_ORDER
                        .iter()
                        .position(|&n| n == "displayBackgroundShape")
                        .unwrap_or(6);
                    let mut insert_at = root.inner_end;
                    for child in direct_child_elements(inner) {
                        let local = child
                            .name
                            .rsplit_once(':')
                            .map_or(child.name.as_str(), |(_, l)| l);
                        if let Some(child_pos) = super::ooxml_validator::SETTINGS_CHILD_ORDER
                            .iter()
                            .position(|&n| n == local)
                        {
                            if child_pos > target_pos {
                                insert_at = root.inner_start + child.open_start;
                                break;
                            }
                        }
                    }
                    let mut s = existing.to_string();
                    s.insert_str(insert_at, "<w:displayBackgroundShape/>");
                    Some(s)
                } else {
                    Some(DEFAULT_SETTINGS_XML.to_string())
                }
            }
        }
    } else {
        settings_xml.map(|existing| {
            let mut s = existing.to_string();
            while let Some(pos) = s.find("<w:displayBackgroundShape") {
                if let Some(end) = find_xml_tag_end(&s, pos) {
                    let tag = &s[pos..end];
                    let remove_end = if tag.trim_end().ends_with("/>") {
                        end
                    } else if let Some(rel) = s[end..].find("</w:displayBackgroundShape>") {
                        end + rel + "</w:displayBackgroundShape>".len()
                    } else {
                        end
                    };
                    s.replace_range(pos..remove_end, "");
                } else {
                    break;
                }
            }
            s
        })
    }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-018
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=PageSetupMeta | out=headerXmlOrNone | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn build_header_xml(ps: &PageSetupMeta) -> Option<String> {
    let header = ps
        .header_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let watermark = ps
        .watermark
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if header.is_none() && watermark.is_none() {
        return None;
    }
    let mut inner = String::new();
    if let Some(wm) = watermark {
        let wm_esc = escape_xml_attr(wm);
        inner.push_str(&format!(
            concat!(
                r#"<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:rPr><w:noProof/></w:rPr><w:pict>"#,
                r#"<v:shapetype id="_x0000_t136" coordsize="21600,21600" o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e">"#,
                r#"<v:path textpathok="t" o:connecttype="custom"/></v:shapetype>"#,
                r##"<v:shape id="PowerPlusWaterMarkObject1" o:spid="_x0000_s2049" type="#_x0000_t136" style="position:absolute;margin-left:0;margin-top:0;width:468pt;height:117pt;rotation:315;z-index:-251657216;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin" fillcolor="silver" stroked="f">"##,
                r#"<v:fill opacity=".5"/><v:textpath style="font-family:&quot;SimSun&quot;;font-size:1pt" string="{wm_esc}"/>"#,
                r#"</v:shape></w:pict></w:r></w:p>"#,
            ),
            wm_esc = wm_esc,
        ));
    }
    if let Some(h_text) = header {
        inner.push_str(&format!(
            r#"<w:p><w:pPr><w:pStyle w:val="Header"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
            escape_xml_text(h_text),
        ));
    }
    Some(format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="{NS_V}" xmlns:o="{NS_O}">{inner}</w:hdr>"#
    ))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-019
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=PageSetupMeta | out=footerXmlOrNone | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn build_footer_xml(ps: &PageSetupMeta) -> Option<String> {
    let footer = ps
        .footer_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if footer.is_none() && !ps.show_page_number {
        return None;
    }
    let mut inner = String::new();
    if let Some(f_text) = footer {
        inner.push_str(&format!(
            r#"<w:p><w:pPr><w:pStyle w:val="Footer"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
            escape_xml_text(f_text),
        ));
    }
    if ps.show_page_number {
        inner.push_str(
            r#"<w:p><w:pPr><w:pStyle w:val="Footer"/><w:jc w:val="center"/></w:pPr><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>"#,
        );
    }
    Some(format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">{inner}</w:ftr>"#
    ))
}

pub(super) fn apply_page_color_to_body_prefix(
    body_prefix: &str,
    page_color: Option<&str>,
) -> String {
    let mut prefix = body_prefix.to_string();
    if let Some(bg_pos) = prefix.find("<w:background") {
        if let Some(body_pos) = prefix.find("<w:body") {
            if bg_pos < body_pos {
                if let Some(open_end) = find_xml_tag_end(&prefix, bg_pos) {
                    let open_tag = &prefix[bg_pos..open_end];
                    let remove_end = if open_tag.trim_end().ends_with("/>") {
                        open_end
                    } else if let Some(rel_close) =
                        prefix[open_end..body_pos].find("</w:background>")
                    {
                        open_end + rel_close + "</w:background>".len()
                    } else {
                        open_end
                    };
                    prefix.replace_range(bg_pos..remove_end, "");
                }
            }
        }
    }
    if let Some(hex) = page_color.and_then(normalize_hex_color) {
        if let Some(body_pos) = prefix.rfind("<w:body") {
            prefix.insert_str(body_pos, &format!(r#"<w:background w:color="{hex}"/>"#));
        }
    }
    prefix
}
