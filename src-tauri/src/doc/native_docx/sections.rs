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
use super::{PageSetupMeta, NS_O, NS_V};
use std::collections::BTreeMap;

fn twips_to_mm_round1(twips: u32) -> f64 {
    ((twips as f64 * 25.4 / 1440.0) * 10.0).round() / 10.0
}

fn mm_to_twips(mm: f64) -> u32 {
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
    } else {
        "A4"
    }
}

pub(super) fn paper_size_portrait_twips(paper: &str) -> (u32, u32) {
    match paper {
        "Letter" => (12240, 15840),
        "Legal" => (12240, 20160),
        "A3" => (16838, 23811),
        _ => (11906, 16838),
    }
}

fn field_instr_is_page(instr: &str) -> bool {
    instr
        .split_whitespace()
        .next()
        .is_some_and(|token| token.eq_ignore_ascii_case("PAGE"))
}

pub(super) fn extract_header_footer_non_field_text(xml: &str) -> (String, bool, Option<String>) {
    let mut has_page_number = false;
    let mut watermark = None;
    if let Some(pos) = xml.find("<v:textpath") {
        if let Some(end) = find_xml_tag_end(xml, pos) {
            if let Some(s) = xml_attr(&xml[pos..end], "string") {
                if !s.trim().is_empty() {
                    watermark = Some(s.trim().to_string());
                }
            }
        }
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

/// Retain real field positions for page display. Unsupported structures remain
/// available to the native preview and are kept as source XML on save.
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
                    let props = node.inner_xml(paragraph);
                    runs.push(PageObjectRun {
                        text: String::new(),
                        field: Some("page".into()),
                        bold: props.contains("<w:b/>"),
                        italic: props.contains("<w:i/>"),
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
                if instr
                    .split_whitespace()
                    .next()?
                    .eq_ignore_ascii_case("NUMPAGES")
                {
                    runs.push(PageObjectRun {
                        text: String::new(),
                        field: Some("totalPages".into()),
                        bold: contents.contains("<w:b/>"),
                        italic: contents.contains("<w:i/>"),
                    });
                    continue;
                }
                return None;
            }
            if node.name != "w:r" {
                return None;
            }
            let props =
                find_first_child(contents, "w:rPr").map_or("", |props| props.inner_xml(contents));
            let mut text = String::new();
            for child in direct_child_elements(contents) {
                match child.name.as_str() {
                    "w:rPr" => {}
                    "w:t" => text.push_str(&unescape_entities(child.inner_xml(contents))),
                    "w:tab" => text.push('\t'),
                    "w:br" => text.push('\n'),
                    _ => return None,
                }
            }
            if !text.is_empty() {
                runs.push(PageObjectRun {
                    text,
                    field: None,
                    bold: props.contains("<w:b/>"),
                    italic: props.contains("<w:i/>"),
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
                } else if let Some(pos) = existing.rfind("</w:settings>") {
                    let mut s = existing.to_string();
                    s.insert_str(pos, "<w:displayBackgroundShape/>");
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

#[derive(Debug, Clone, Copy)]
pub(super) enum DefaultRefAction<'a> {
    KeepOriginal,
    RemoveDefault,
    SetDefault(&'a str),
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

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-017
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=originalSectPrPageSetupAndDefaultReferenceActions | out=sectPrXml | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn build_or_update_sect_pr(
    orig_sect_pr: &str,
    ps: &PageSetupMeta,
    has_cover_page: bool,
    header_action: DefaultRefAction<'_>,
    footer_action: DefaultRefAction<'_>,
) -> String {
    let (mut w, mut h) = paper_size_portrait_twips(&ps.paper_size);
    let orient_attr = if ps.orientation.eq_ignore_ascii_case("landscape") {
        std::mem::swap(&mut w, &mut h);
        r#" w:orient="landscape""#
    } else {
        ""
    };
    let top = mm_to_twips(ps.margin_top_mm);
    let right = mm_to_twips(ps.margin_right_mm);
    let bottom = mm_to_twips(ps.margin_bottom_mm);
    let left = mm_to_twips(ps.margin_left_mm);
    let cols = ps.columns.clamp(1, 4);

    // 按 ECMA-376 Part 1 §17.6.17 CT_SectPr 严格顺序收集子节点
    let mut header_refs = String::new();
    let mut footer_refs = String::new();
    let mut has_non_default_ref = false;
    let mut notes_pr = String::new();
    let mut sect_type = String::new();
    let mut mid_pg = String::new();
    let mut post_cols = String::new();
    let mut had_orig_title_pg = false;
    let mut after_title_pg = String::new();
    let mut pgmar_header = "720".to_string();
    let mut pgmar_footer = "720".to_string();
    let mut pgmar_gutter = "0".to_string();
    let mut cols_space = "425".to_string();

    if let Some(sect_el) = direct_child_elements(orig_sect_pr).into_iter().next() {
        let s_inner = sect_el.inner_xml(orig_sect_pr);
        for child in direct_child_elements(s_inner) {
            let open = child.open_tag(s_inner);
            match child.name.as_str() {
                "w:headerReference" => {
                    let is_default =
                        xml_attr(open, "w:type").is_none_or(|t| t.eq_ignore_ascii_case("default"));
                    if !is_default {
                        has_non_default_ref = true;
                        header_refs.push_str(child.full_xml(s_inner));
                    } else if matches!(header_action, DefaultRefAction::KeepOriginal) {
                        header_refs.push_str(child.full_xml(s_inner));
                    }
                }
                "w:footerReference" => {
                    let is_default =
                        xml_attr(open, "w:type").is_none_or(|t| t.eq_ignore_ascii_case("default"));
                    if !is_default {
                        has_non_default_ref = true;
                        footer_refs.push_str(child.full_xml(s_inner));
                    } else if matches!(footer_action, DefaultRefAction::KeepOriginal) {
                        footer_refs.push_str(child.full_xml(s_inner));
                    }
                }
                "w:footnotePr" | "w:endnotePr" => notes_pr.push_str(child.full_xml(s_inner)),
                "w:type" => sect_type.push_str(child.full_xml(s_inner)),
                "w:pgSz" => {}
                "w:pgMar" => {
                    if let Some(v) = xml_attr(open, "w:header") {
                        pgmar_header = v;
                    }
                    if let Some(v) = xml_attr(open, "w:footer") {
                        pgmar_footer = v;
                    }
                    if let Some(v) = xml_attr(open, "w:gutter") {
                        pgmar_gutter = v;
                    }
                }
                "w:paperSrc" | "w:pgBorders" | "w:lnNumType" | "w:pgNumType" => {
                    mid_pg.push_str(child.full_xml(s_inner));
                }
                "w:cols" => {
                    if let Some(v) = xml_attr(open, "w:space") {
                        cols_space = v;
                    }
                }
                "w:formProt" | "w:vAlign" | "w:noEndnote" => {
                    post_cols.push_str(child.full_xml(s_inner));
                }
                "w:titlePg" => {
                    had_orig_title_pg = true;
                }
                _ => after_title_pg.push_str(child.full_xml(s_inner)),
            }
        }
    }

    if let DefaultRefAction::SetDefault(rid) = header_action {
        header_refs.push_str(&format!(
            r#"<w:headerReference w:type="default" r:id="{}"/>"#,
            escape_xml_attr(rid)
        ));
    }
    if let DefaultRefAction::SetDefault(rid) = footer_action {
        footer_refs.push_str(&format!(
            r#"<w:footerReference w:type="default" r:id="{}"/>"#,
            escape_xml_attr(rid)
        ));
    }

    let mut parts = String::new();
    parts.push_str(&header_refs);
    parts.push_str(&footer_refs);
    parts.push_str(&notes_pr);
    parts.push_str(&sect_type);
    parts.push_str(&format!(r#"<w:pgSz w:w="{w}" w:h="{h}"{orient_attr}/>"#));
    parts.push_str(&format!(
        r#"<w:pgMar w:top="{top}" w:right="{right}" w:bottom="{bottom}" w:left="{left}" w:header="{}" w:footer="{}" w:gutter="{}"/>"#,
        escape_xml_attr(&pgmar_header),
        escape_xml_attr(&pgmar_footer),
        escape_xml_attr(&pgmar_gutter),
    ));
    parts.push_str(&mid_pg);
    if cols > 1 {
        parts.push_str(&format!(
            r#"<w:cols w:num="{cols}" w:space="{}"/>"#,
            escape_xml_attr(&cols_space)
        ));
    } else {
        parts.push_str(&format!(
            r#"<w:cols w:space="{}"/>"#,
            escape_xml_attr(&cols_space)
        ));
    }
    parts.push_str(&post_cols);
    if has_cover_page || (had_orig_title_pg && has_non_default_ref) {
        parts.push_str("<w:titlePg/>");
    }
    parts.push_str(&after_title_pg);
    format!("<w:sectPr>{parts}</w:sectPr>")
}
