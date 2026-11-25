//! DOC-CONVERT · 编辑 HTML 到规范化段落/表格结构。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::read_runs::find_descendant_tag;
use super::toc::TocEntryItem;
use super::styles::ListKind;
use super::units::{css_font_size_to_half_pt, css_length_to_emu, normalize_hex_color};
use super::xml::{
    direct_child_elements, extract_tag_name, find_xml_tag_end, unescape_entities, xml_attr,
};

use super::blocks::{NormalizedBlockContent, NormalizedParagraph, NormalizedRun, NormalizedTable, NormalizedTableCell, NormalizedTopBlock};

#[derive(Debug, Clone, Default)]
pub(super) struct ActiveInlineMarks {
    pub(super) bold: bool,
    pub(super) italic: bool,
    pub(super) underline: bool,
    pub(super) strike: bool,
    pub(super) vert_align: Option<String>,
    pub(super) code: bool,
    pub(super) color: Option<String>,
    pub(super) highlight: Option<String>,
    pub(super) font_size_half_pt: Option<u32>,
    pub(super) font_family: Option<String>,
    pub(super) link_href: Option<String>,
}

fn strip_html_tags_plain(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    unescape_entities(&out)
}

fn css_length_to_px_rounded(raw: &str) -> Option<u32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "auto" {
        return None;
    }
    let val = if let Some(num) = s.strip_suffix("px") {
        num.trim().parse::<f64>().ok()?
    } else if let Some(num) = s.strip_suffix("pt") {
        num.trim().parse::<f64>().ok()? * 96.0 / 72.0
    } else if let Some(num) = s.strip_suffix("in") {
        num.trim().parse::<f64>().ok()? * 96.0
    } else if let Some(num) = s.strip_suffix("cm") {
        num.trim().parse::<f64>().ok()? * 96.0 / 2.54
    } else {
        s.parse::<f64>().ok()?
    };
    if val > 0.0 && val.is_finite() {
        Some(val.round().max(1.0) as u32)
    } else {
        None
    }
}

pub(super) fn parse_inline_html(
    inner_html: &str,
    marks: &ActiveInlineMarks,
    out: &mut Vec<NormalizedRun>,
) {
    let mut pos = 0usize;
    while pos < inner_html.len() {
        let Some(rel_lt) = inner_html[pos..].find('<') else {
            let text = unescape_entities(&inner_html[pos..]);
            push_normalized_text(out, &text, marks);
            break;
        };
        let lt = pos + rel_lt;
        if lt > pos {
            let text = unescape_entities(&inner_html[pos..lt]);
            push_normalized_text(out, &text, marks);
        }
        let rest = &inner_html[lt..];
        if rest.starts_with("<!--") {
            pos = rest.find("-->").map_or(inner_html.len(), |e| lt + e + 3);
            continue;
        }
        let Some(tag_end) = find_xml_tag_end(inner_html, lt) else {
            let text = unescape_entities(&inner_html[lt..]);
            push_normalized_text(out, &text, marks);
            break;
        };
        let open_tag = &inner_html[lt..tag_end];
        if open_tag.starts_with("</") {
            pos = tag_end;
            continue;
        }
        let tag_name = extract_tag_name(open_tag).to_ascii_lowercase();
        let self_closing = open_tag.trim_end().ends_with("/>")
            || matches!(tag_name.as_str(), "br" | "img" | "hr" | "col");

        if tag_name == "br" {
            out.push(
                if xml_attr(open_tag, "data-docx-page-break").as_deref() == Some("1") {
                    NormalizedRun::PageBreak
                } else {
                    NormalizedRun::LineBreak
                },
            );
            pos = tag_end;
            continue;
        }
        if tag_name == "hr" {
            let is_page_break = xml_attr(open_tag, "data-page-break")
                .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                || xml_attr(open_tag, "class").is_some_and(|c| c.contains("ed-page-break"));
            if is_page_break {
                out.push(NormalizedRun::PageBreak);
            }
            pos = tag_end;
            continue;
        }
        if tag_name == "img" {
            let src = xml_attr(open_tag, "data-binder-media-src")
                .or_else(|| xml_attr(open_tag, "src"))
                .unwrap_or_default();
            let alt = xml_attr(open_tag, "alt").unwrap_or_default();
            let width_emu = html_img_dimension_emu(open_tag, "width");
            let height_emu = html_img_dimension_emu(open_tag, "height");
            let parse_crop = |attr: &str| -> u8 {
                xml_attr(open_tag, attr)
                    .and_then(|v| v.trim().parse::<u8>().ok())
                    .map(|v| v.min(45))
                    .unwrap_or(0)
            };
            let crop_arr = [
                parse_crop("data-crop-top"),
                parse_crop("data-crop-right"),
                parse_crop("data-crop-bottom"),
                parse_crop("data-crop-left"),
            ];
            let crop_pct = if crop_arr.iter().any(|&v| v > 0) {
                Some(crop_arr)
            } else {
                None
            };
            out.push(NormalizedRun::Image {
                src,
                alt,
                width_emu,
                height_emu,
                crop_pct,
            });
            pos = tag_end;
            continue;
        }
        if self_closing {
            pos = tag_end;
            continue;
        }

        // 查找匹配闭合标签
        let (inner_end, close_end) = find_matching_html_close(inner_html, tag_end, &tag_name);
        let child_inner = &inner_html[tag_end..inner_end];
        if tag_name == "span" && xml_attr(open_tag, "data-type").as_deref() == Some("math") {
            let latex = xml_attr(open_tag, "data-latex")
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| strip_html_tags_plain(child_inner).trim().to_string());
            let display =
                xml_attr(open_tag, "data-display").is_some_and(|v| v.eq_ignore_ascii_case("block"));
            if !latex.is_empty() {
                out.push(NormalizedRun::Math { latex, display });
            }
            pos = close_end;
            continue;
        }
        let mut next_marks = marks.clone();
        match tag_name.as_str() {
            "strong" | "b" => next_marks.bold = true,
            "em" | "i" => next_marks.italic = true,
            "u" => next_marks.underline = true,
            "s" | "strike" | "del" => next_marks.strike = true,
            "sup" => next_marks.vert_align = Some("superscript".to_string()),
            "sub" => next_marks.vert_align = Some("subscript".to_string()),
            "code" => next_marks.code = true,
            "mark" => {
                let color = xml_attr(open_tag, "data-color")
                    .or_else(|| extract_css_prop(open_tag, "background-color"))
                    .unwrap_or_else(|| "#ffff00".to_string());
                next_marks.highlight = Some(color.to_ascii_uppercase());
            }
            "a" => {
                if let Some(href) = xml_attr(open_tag, "href") {
                    next_marks.link_href = Some(href);
                }
            }
            "span" => {
                if let Some(c) =
                    extract_css_prop(open_tag, "color").and_then(|v| normalize_hex_color(&v))
                {
                    next_marks.color = Some(c);
                }
                if let Some(bg) = extract_css_prop(open_tag, "background-color") {
                    let norm_bg = bg.trim().to_ascii_lowercase();
                    if !matches!(
                        norm_bg.as_str(),
                        "transparent" | "inherit" | "initial" | "none" | "rgba(0, 0, 0, 0)"
                    ) {
                        if next_marks.highlight.is_none() {
                            next_marks.highlight = Some(bg.to_ascii_uppercase());
                        }
                    }
                }
                if let Some(fs) = extract_css_prop(open_tag, "font-size")
                    .and_then(|v| css_font_size_to_half_pt(&v))
                {
                    next_marks.font_size_half_pt = Some(fs);
                }
                if let Some(ff) = extract_css_prop(open_tag, "font-family") {
                    let clean = ff.trim().trim_matches('"').trim_matches('\'').to_string();
                    if !clean.is_empty() {
                        next_marks.font_family = Some(clean);
                    }
                }
            }
            _ => {}
        }
        parse_inline_html(child_inner, &next_marks, out);
        pos = close_end;
    }
}

fn push_normalized_text(out: &mut Vec<NormalizedRun>, text: &str, marks: &ActiveInlineMarks) {
    if text.is_empty() {
        return;
    }
    if let Some(NormalizedRun::Text {
        text: prev_text,
        bold,
        italic,
        underline,
        strike,
        vert_align,
        code,
        color,
        highlight,
        font_size_half_pt,
        font_family,
        link_href,
    }) = out.last_mut()
    {
        if *bold == marks.bold
            && *italic == marks.italic
            && *underline == marks.underline
            && *strike == marks.strike
            && *vert_align == marks.vert_align
            && *code == marks.code
            && *color == marks.color
            && *highlight == marks.highlight
            && *font_size_half_pt == marks.font_size_half_pt
            && *font_family == marks.font_family
            && *link_href == marks.link_href
        {
            prev_text.push_str(text);
            return;
        }
    }
    out.push(NormalizedRun::Text {
        text: text.to_string(),
        bold: marks.bold,
        italic: marks.italic,
        underline: marks.underline,
        strike: marks.strike,
        vert_align: marks.vert_align.clone(),
        code: marks.code,
        color: marks.color.clone(),
        highlight: marks.highlight.clone(),
        font_size_half_pt: marks.font_size_half_pt,
        font_family: marks.font_family.clone(),
        link_href: marks.link_href.clone(),
    });
}

pub(super) fn find_matching_html_close(
    html: &str,
    after_open: usize,
    tag_name: &str,
) -> (usize, usize) {
    let mut depth = 1usize;
    let mut cursor = after_open;
    while let Some(rel_lt) = html[cursor..].find('<') {
        let lt = cursor + rel_lt;
        let rest = &html[lt..];
        if rest.starts_with("<!--") {
            cursor = rest.find("-->").map_or(html.len(), |e| lt + e + 3);
            continue;
        }
        let Some(tag_end) = find_xml_tag_end(html, lt) else {
            break;
        };
        let tag = &html[lt..tag_end];
        let name = extract_tag_name(tag).to_ascii_lowercase();
        if tag.starts_with("</") {
            if name == tag_name {
                depth -= 1;
                if depth == 0 {
                    return (lt, tag_end);
                }
            }
        } else if !tag.trim_end().ends_with("/>")
            && !matches!(name.as_str(), "br" | "img" | "hr")
            && name == tag_name
        {
            depth += 1;
        }
        cursor = tag_end;
    }
    (html.len(), html.len())
}

fn extract_css_prop(open_tag: &str, prop_name: &str) -> Option<String> {
    let style = xml_attr(open_tag, "style")?;
    for decl in style.split(';') {
        let Some((k, v)) = decl.split_once(':') else {
            continue;
        };
        if k.trim().eq_ignore_ascii_case(prop_name) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub(super) fn extract_html_align(open_tag: &str) -> Option<String> {
    let raw = extract_css_prop(open_tag, "text-align").or_else(|| xml_attr(open_tag, "align"))?;
    match raw.trim().to_ascii_lowercase().as_str() {
        "center" => Some("center".to_string()),
        "right" | "end" => Some("right".to_string()),
        "justify" | "both" => Some("justify".to_string()),
        _ => None,
    }
}

fn css_length_to_twips(raw: &str) -> Option<u32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "0" || s == "0px" || s == "0pt" {
        return None;
    }
    let val = if let Some(num) = s.strip_suffix("pt") {
        num.trim().parse::<f64>().ok()? * 20.0
    } else if let Some(num) = s.strip_suffix("px") {
        num.trim().parse::<f64>().ok()? * 15.0
    } else if let Some(num) = s.strip_suffix("em") {
        num.trim().parse::<f64>().ok()? * 240.0
    } else if let Some(num) = s.strip_suffix("in") {
        num.trim().parse::<f64>().ok()? * 1440.0
    } else if let Some(num) = s.strip_suffix("cm") {
        num.trim().parse::<f64>().ok()? * 566.929
    } else {
        s.parse::<f64>().ok()? * 20.0
    };
    if val <= 0.0 {
        None
    } else {
        Some(val.round() as u32)
    }
}

fn css_signed_length_to_twips(raw: &str) -> Option<i32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "0" || s == "0px" || s == "0pt" || s == "0em" {
        return None;
    }
    let val = if let Some(num) = s.strip_suffix("pt") {
        num.trim().parse::<f64>().ok()? * 20.0
    } else if let Some(num) = s.strip_suffix("px") {
        num.trim().parse::<f64>().ok()? * 15.0
    } else if let Some(num) = s.strip_suffix("em") {
        num.trim().parse::<f64>().ok()? * 240.0
    } else if let Some(num) = s.strip_suffix("in") {
        num.trim().parse::<f64>().ok()? * 1440.0
    } else if let Some(num) = s.strip_suffix("cm") {
        num.trim().parse::<f64>().ok()? * 566.929
    } else {
        s.parse::<f64>().ok()? * 20.0
    };
    let rounded = val.round() as i32;
    if rounded == 0 {
        None
    } else {
        Some(rounded)
    }
}

fn css_line_height_to_240(raw: &str) -> Option<u32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s == "normal" {
        return None;
    }
    let mult = if let Some(pct) = s.strip_suffix('%') {
        pct.trim().parse::<f64>().ok()? / 100.0
    } else {
        s.parse::<f64>().ok()?
    };
    if mult <= 0.0 {
        None
    } else {
        Some((mult * 240.0).round() as u32)
    }
}

fn extract_paragraph_base_from_open_tag(open_tag: &str) -> NormalizedParagraph {
    let style_id = xml_attr(open_tag, "data-docx-style-id").filter(|s| !s.trim().is_empty());
    let style_role = xml_attr(open_tag, "data-docx-style-role").filter(|s| !s.trim().is_empty());
    let align = extract_html_align(open_tag);
    // 固定行距：`line-height: 12pt` 无法回推为 240 的倍数，靠 data 标记精确还原。
    let exact_line_twips = if xml_attr(open_tag, "data-docx-line-rule").as_deref() == Some("exact") {
        extract_css_prop(open_tag, "line-height")
            .and_then(|value| css_length_to_twips(&value))
    } else {
        None
    };
    let line_height_240 = exact_line_twips.or_else(|| {
        extract_css_prop(open_tag, "line-height").and_then(|v| css_line_height_to_240(&v))
    });
    let line_rule = exact_line_twips.map(|_| "exact".to_string());
    let space_before_twips =
        extract_css_prop(open_tag, "margin-top").and_then(|v| css_length_to_twips(&v));
    let space_after_twips =
        extract_css_prop(open_tag, "margin-bottom").and_then(|v| css_length_to_twips(&v));
    let indent_left_twips = extract_css_prop(open_tag, "margin-left")
        .or_else(|| extract_css_prop(open_tag, "padding-left"))
        .and_then(|v| css_length_to_twips(&v));
    let indent_right_twips =
        extract_css_prop(open_tag, "margin-right").and_then(|v| css_length_to_twips(&v));
    let indent_first_line_twips =
        extract_css_prop(open_tag, "text-indent").and_then(|v| css_signed_length_to_twips(&v));
    let style_color = extract_css_prop(open_tag, "color").and_then(|v| normalize_hex_color(&v));
    let style_font_size_half_pt =
        extract_css_prop(open_tag, "font-size").and_then(|v| css_font_size_to_half_pt(&v));
    let style_font_family = extract_css_prop(open_tag, "font-family")
        .map(|v| v.trim().trim_matches('"').trim_matches('\'').to_string())
        .filter(|v| !v.is_empty());
    let shading_hex =
        extract_css_prop(open_tag, "background-color").and_then(|v| normalize_hex_color(&v));
    let border_bottom_color = extract_css_prop(open_tag, "border-bottom").and_then(|v| {
        let lower = v.to_ascii_lowercase();
        if lower.contains("none") {
            None
        } else if let Some(rgb_idx) = lower.find("rgb(") {
            let tail = &v[rgb_idx..];
            let end = tail.find(')').map_or(tail.len(), |i| i + 1);
            normalize_hex_color(&tail[..end]).or_else(|| Some("CBD5E1".to_string()))
        } else {
            v.split_whitespace()
                .find_map(normalize_hex_color)
                .or_else(|| Some("CBD5E1".to_string()))
        }
    });
    let toc_bookmarks = xml_attr(open_tag, "data-docx-toc-bookmarks")
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default();
    let page_break_before = xml_attr(open_tag, "data-page-break").is_some_and(|v| {
        v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("before")
    }) || extract_css_prop(open_tag, "page-break-before")
        .is_some_and(|v| v.eq_ignore_ascii_case("always"));

    NormalizedParagraph {
        keep_next: xml_attr(open_tag, "data-layout-keep-next").map(|v| v == "1"),
        keep_lines: xml_attr(open_tag, "data-layout-keep-lines").map(|v| v == "1"),
        widow_control: xml_attr(open_tag, "data-layout-widow-control").map(|v| v == "1"),
        style_id,
        style_role,
        style_color,
        style_font_size_half_pt,
        style_font_family,
        align,
        line_height_240,
        line_rule,
        space_before_twips,
        space_after_twips,
        indent_left_twips,
        indent_right_twips,
        indent_first_line_twips,
        shading_hex,
        border_bottom_color,
        page_break_before,
        toc_bookmarks,
        ..NormalizedParagraph::default()
    }
}

fn html_img_dimension_emu(open_tag: &str, name: &str) -> Option<u64> {
    xml_attr(open_tag, name)
        .and_then(|v| css_length_to_emu(&v, true))
        .or_else(|| extract_css_prop(open_tag, name).and_then(|v| css_length_to_emu(&v, false)))
}

fn parse_html_table(table_inner_html: &str, border_style: Option<String>) -> NormalizedTable {
    let mut rows = Vec::new();
    let mut row_headers = Vec::new();
    let mut col_widths_px: Vec<Option<u32>> = Vec::new();
    // 支持 <colgroup> / <thead> / <tbody> / <tfoot> 或直接 <tr>
    let mut tr_containers = Vec::new();
    for el in direct_child_elements(table_inner_html) {
        let name = el.name.to_ascii_lowercase();
        if name == "colgroup" {
            let cg_inner = el.inner_xml(table_inner_html);
            let mut pos = 0usize;
            while let Some(rel) = cg_inner[pos..].find('<') {
                let lt = pos + rel;
                let Some(end) = find_xml_tag_end(cg_inner, lt) else {
                    break;
                };
                let tag = &cg_inner[lt..end];
                if !tag.starts_with("</") && extract_tag_name(tag).eq_ignore_ascii_case("col") {
                    let w = extract_css_prop(tag, "width")
                        .and_then(|v| css_length_to_px_rounded(&v))
                        .or_else(|| {
                            xml_attr(tag, "width").and_then(|v| css_length_to_px_rounded(&v))
                        });
                    col_widths_px.push(w);
                }
                pos = end;
            }
        } else if matches!(name.as_str(), "thead" | "tbody" | "tfoot") {
            let section_inner = el.inner_xml(table_inner_html);
            for tr in direct_child_elements(section_inner) {
                if tr.name.eq_ignore_ascii_case("tr") {
                    tr_containers.push((
                        name == "thead",
                        tr.inner_xml(section_inner).to_string(),
                        xml_attr(tr.open_tag(section_inner), "data-repeat-header")
                            .map(|v| v == "1"),
                    ));
                }
            }
        } else if name == "tr" {
            tr_containers.push((
                false,
                el.inner_xml(table_inner_html).to_string(),
                xml_attr(el.open_tag(table_inner_html), "data-repeat-header").map(|v| v == "1"),
            ));
        }
    }

    let mut cell_col_widths: Vec<Option<u32>> = Vec::new();
    let mut active_rowspans: Vec<usize> = Vec::new();
    for (in_thead, tr_inner, repeat_header) in tr_containers {
        let mut cells = Vec::new();
        let mut col_cursor = 0usize;
        for cell_el in direct_child_elements(&tr_inner) {
            let cell_tag = cell_el.name.to_ascii_lowercase();
            if cell_tag != "td" && cell_tag != "th" {
                continue;
            }
            while active_rowspans.get(col_cursor).copied().unwrap_or(0) > 0 {
                active_rowspans[col_cursor] -= 1;
                col_cursor += 1;
            }
            let open = cell_el.open_tag(&tr_inner);
            let is_header = in_thead || cell_tag == "th";
            let colspan = xml_attr(open, "colspan")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            let rowspan = xml_attr(open, "rowspan")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            if let Some(cw_attr) = xml_attr(open, "colwidth") {
                let parts: Vec<Option<u32>> = cw_attr
                    .split(',')
                    .map(|p| css_length_to_px_rounded(p.trim()))
                    .collect();
                for offset in 0..colspan {
                    let target_col = col_cursor + offset;
                    if cell_col_widths.len() <= target_col {
                        cell_col_widths.resize(target_col + 1, None);
                    }
                    if cell_col_widths[target_col].is_none() {
                        if let Some(w) = parts.get(offset).copied().flatten() {
                            cell_col_widths[target_col] = Some(w);
                        }
                    }
                }
            }
            if active_rowspans.len() < col_cursor + colspan {
                active_rowspans.resize(col_cursor + colspan, 0);
            }
            if rowspan > 1 {
                for c in col_cursor..col_cursor + colspan {
                    active_rowspans[c] = rowspan - 1;
                }
            }
            col_cursor += colspan;
            let shading_hex = xml_attr(open, "data-binder-cell-shading")
                .or_else(|| extract_css_prop(open, "background-color"))
                .and_then(|v| normalize_hex_color(&v));

            let cell_inner = cell_el.inner_xml(&tr_inner);
            let child_elems = direct_child_elements(cell_inner);
            let mut paragraphs = Vec::new();
            let has_block_p = child_elems.iter().any(|e| {
                matches!(
                    e.name.to_ascii_lowercase().as_str(),
                    "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
                )
            });
            if has_block_p {
                for p_el in child_elems {
                    let p_name = p_el.name.to_ascii_lowercase();
                    if matches!(
                        p_name.as_str(),
                        "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
                    ) {
                        let p_open = p_el.open_tag(cell_inner);
                        let mut p = extract_paragraph_base_from_open_tag(p_open);
                        parse_inline_html(
                            p_el.inner_xml(cell_inner),
                            &ActiveInlineMarks::default(),
                            &mut p.runs,
                        );
                        paragraphs.push(p);
                    }
                }
            } else {
                let mut runs = Vec::new();
                parse_inline_html(cell_inner, &ActiveInlineMarks::default(), &mut runs);
                paragraphs.push(NormalizedParagraph {
                    align: extract_html_align(open),
                    runs,
                    ..NormalizedParagraph::default()
                });
            }
            if paragraphs.is_empty() {
                paragraphs.push(NormalizedParagraph::default());
            }
            cells.push(NormalizedTableCell {
                is_header,
                colspan,
                rowspan,
                shading_hex,
                paragraphs,
            });
        }
        while col_cursor < active_rowspans.len() {
            if active_rowspans[col_cursor] > 0 {
                active_rowspans[col_cursor] -= 1;
            }
            col_cursor += 1;
        }
        if !cells.is_empty() {
            rows.push(cells);
            row_headers.push(repeat_header);
        }
    }
    let total_cols = col_widths_px.len().max(cell_col_widths.len());
    let mut final_widths = vec![None; total_cols];
    for i in 0..total_cols {
        final_widths[i] = col_widths_px
            .get(i)
            .copied()
            .flatten()
            .or_else(|| cell_col_widths.get(i).copied().flatten());
    }
    if final_widths.iter().all(|w| w.is_none()) {
        final_widths.clear();
    }
    NormalizedTable {
        row_headers,
        col_widths_px: final_widths,
        border_style,
        rows,
    }
}

fn parse_html_list_items(
    list_inner_html: &str,
    kind: ListKind,
    level: u8,
    list_type: Option<&str>,
    list_start: Option<u32>,
    list_group: Option<&str>,
    out: &mut Vec<NormalizedTopBlock>,
) {
    for li_el in direct_child_elements(list_inner_html) {
        if !li_el.name.eq_ignore_ascii_case("li") {
            continue;
        }
        let li_open = li_el.open_tag(list_inner_html);
        let li_docx_index = xml_attr(li_open, "data-docx-index").and_then(|v| v.parse().ok());
        let li_inner = li_el.inner_xml(list_inner_html);
        let li_children = direct_child_elements(li_inner);

        // 若 <li> 内含 <p> 或嵌套 <ul>/<ol>
        let has_p_or_list = li_children
            .iter()
            .any(|c| matches!(c.name.to_ascii_lowercase().as_str(), "p" | "ul" | "ol"));
        if has_p_or_list {
            for child in li_children {
                let cname = child.name.to_ascii_lowercase();
                if cname == "p" {
                    let p_open = child.open_tag(li_inner);
                    let docx_index = xml_attr(p_open, "data-docx-index")
                        .and_then(|v| v.parse().ok())
                        .or(li_docx_index);
                    let mut p = extract_paragraph_base_from_open_tag(p_open);
                    if p.align.is_none() {
                        p.align = extract_html_align(li_open);
                    }
                    p.list_kind = Some(kind);
                    p.list_level = level;
                    if matches!(kind, ListKind::Ordered) {
                        p.list_type = list_type.map(str::to_string);
                        p.list_start = list_start;
                    }
                    p.list_group = list_group.map(str::to_string);
                    parse_inline_html(
                        child.inner_xml(li_inner),
                        &ActiveInlineMarks::default(),
                        &mut p.runs,
                    );
                    out.push(NormalizedTopBlock {
                        block_id: xml_attr(p_open, "data-block-id")
                            .or_else(|| xml_attr(li_open, "data-block-id")),
                        docx_index,
                        protected: false,
                        content: NormalizedBlockContent::Paragraph(p),
                    });
                } else if cname == "ul" {
                    let child_open = child.open_tag(li_inner);
                    parse_html_list_items(
                        child.inner_xml(li_inner),
                        ListKind::Bullet,
                        (level + 1).min(8),
                        None,
                        None,
                        xml_attr(child_open, "data-list-id").as_deref(),
                        out,
                    );
                } else if cname == "ol" {
                    let child_open = child.open_tag(li_inner);
                    parse_html_list_items(
                        child.inner_xml(li_inner),
                        ListKind::Ordered,
                        (level + 1).min(8),
                        xml_attr(child_open, "type").as_deref(),
                        xml_attr(child_open, "start").and_then(|v| v.parse().ok()),
                        xml_attr(child_open, "data-list-id").as_deref(),
                        out,
                    );
                }
            }
        } else {
            let mut p = extract_paragraph_base_from_open_tag(li_open);
            p.list_kind = Some(kind);
            p.list_level = level;
            if matches!(kind, ListKind::Ordered) {
                p.list_type = list_type.map(str::to_string);
                p.list_start = list_start;
            }
            p.list_group = list_group.map(str::to_string);
            parse_inline_html(li_inner, &ActiveInlineMarks::default(), &mut p.runs);
            out.push(NormalizedTopBlock {
                block_id: xml_attr(li_open, "data-block-id"),
                docx_index: li_docx_index,
                protected: false,
                content: NormalizedBlockContent::Paragraph(p),
            });
        }
    }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-021
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=editHtml | out=normalizedParagraphTableCoverTocAndProtectedBlocks | consumer=patch_docx_with_html_and_page_setup
 */
pub(super) fn parse_html_to_top_blocks(html: &str) -> Vec<NormalizedTopBlock> {
    let mut out = Vec::new();
    let top_elements = direct_child_elements(html);
    if top_elements.is_empty() && !html.trim().is_empty() {
        let mut runs = Vec::new();
        parse_inline_html(html, &ActiveInlineMarks::default(), &mut runs);
        out.push(NormalizedTopBlock {
            block_id: None,
            docx_index: None,
            protected: false,
            content: NormalizedBlockContent::Paragraph(NormalizedParagraph {
                runs,
                ..NormalizedParagraph::default()
            }),
        });
        return out;
    }

    for el in top_elements {
        let tag = el.name.to_ascii_lowercase();
        let open = el.open_tag(html);
        let docx_index = xml_attr(open, "data-docx-index").and_then(|v| v.parse::<usize>().ok());
        let protected = xml_attr(open, "data-docx-protected").as_deref() == Some("1");
        // Binder 插入的浮动文本框：首次保存无 docx_index，转换为受保护文本块并由写入侧生成 VML 文本盒。
        if protected
            && docx_index.is_none()
            && xml_attr(open, "data-docx-protected-kind").as_deref() == Some("textbox")
            && xml_attr(open, "data-docx-text-layout").as_deref() == Some("1")
        {
            out.push(NormalizedTopBlock {
                block_id: xml_attr(open, "data-block-id"),
                docx_index: None,
                protected: false,
                content: NormalizedBlockContent::ProtectedText {
                    kind: "textbox".to_string(),
                    edits: super::protected_text::submitted_text(el.inner_xml(html)),
                    layout: super::protected_text::layout_from_html(open, el.inner_xml(html)),
                },
            });
            continue;
        }
        if protected && docx_index.is_some() {
            let binder_authored = xml_attr(open, "data-binder-authored").as_deref() == Some("1");
            out.push(NormalizedTopBlock {
                block_id: xml_attr(open, "data-block-id"),
                docx_index,
                protected: !binder_authored,
                content: if xml_attr(open, "data-docx-text-layout").as_deref() == Some("1") {
                    NormalizedBlockContent::ProtectedText {
                        kind: xml_attr(open, "data-docx-protected-kind").unwrap_or_default(),
                        edits: super::protected_text::submitted_text(el.inner_xml(html)),
                        layout: super::protected_text::layout_from_html(open, el.inner_xml(html)),
                    }
                } else {
                    NormalizedBlockContent::Protected {
                        kind: xml_attr(open, "data-docx-protected-kind").unwrap_or_default(),
                        fallback: strip_html_tags_plain(el.inner_xml(html)).trim().to_string(),
                    }
                },
            });
            continue;
        }
        let inner = el.inner_xml(html);
        match tag.as_str() {
            "div" => {
                let data_type = xml_attr(open, "data-type").unwrap_or_default();
                match data_type.as_str() {
                    "columnChart" => {
                        let rows = xml_attr(open, "data-columns").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
                        out.push(NormalizedTopBlock {block_id: xml_attr(open, "data-block-id"), docx_index, protected: false, content: NormalizedBlockContent::ColumnChart(rows)});
                        continue;
                    }
                    "shape" => {
                        // ED-X-R-07 P1c：形状 div 解析（属性为 px / 原始旋转值 / 颜色）。
                        let px_to_emu = |value: Option<String>| -> i64 {
                            value
                                .and_then(|raw| raw.trim().trim_end_matches("px").parse::<f64>().ok())
                                .map(|px| (px * 9525.0).round() as i64)
                                .unwrap_or(0)
                        };
                        let emu_attr = |name: &str| -> Option<i64> {
                            xml_attr(open, name).and_then(|raw| raw.trim().parse::<i64>().ok())
                        };
                        let width = emu_attr("data-shape-width-emu")
                            .map(|value| value.max(0) as u64)
                            .unwrap_or_else(|| px_to_emu(xml_attr(open, "data-shape-width")).max(0) as u64);
                        let height = emu_attr("data-shape-height-emu")
                            .map(|value| value.max(0) as u64)
                            .unwrap_or_else(|| px_to_emu(xml_attr(open, "data-shape-height")).max(0) as u64);
                        if width > 0 && height > 0 {
                            out.push(NormalizedTopBlock {
                                block_id: xml_attr(open, "data-block-id"),
                                docx_index,
                                protected: false,
                                content: NormalizedBlockContent::Shape(Box::new(
                                    super::shape_read::NormalizedShape {
                                        preset: xml_attr(open, "data-shape-preset")
                                            .unwrap_or_else(|| "rect".to_string()),
                                        anchor: xml_attr(open, "data-shape-anchor")
                                            .unwrap_or_else(|| "inline".to_string()),
                                        x_emu: emu_attr("data-shape-x-emu")
                                            .unwrap_or_else(|| px_to_emu(xml_attr(open, "data-shape-x"))),
                                        y_emu: emu_attr("data-shape-y-emu")
                                            .unwrap_or_else(|| px_to_emu(xml_attr(open, "data-shape-y"))),
                                        width_emu: width,
                                        height_emu: height,
                                        rotation_raw: xml_attr(open, "data-shape-rotation")
                                            .and_then(|raw| raw.parse::<i64>().ok()),
                                        fill_color: xml_attr(open, "data-shape-fill"),
                                        stroke_color: xml_attr(open, "data-shape-stroke"),
                                        stroke_width_emu: emu_attr("data-shape-stroke-width-emu").map(|value| value.max(0) as u64).or_else(|| xml_attr(open, "data-shape-stroke-width")
                                            .and_then(|raw| raw.trim().trim_end_matches("px").parse::<f64>().ok())
                                            .map(|px| (px * 9525.0).round() as u64)),
                                        text: strip_html_tags_plain(inner).trim().to_string(),
                                        shape_id: xml_attr(open, "data-shape-id"),
                                        flip_h: xml_attr(open, "data-shape-flip-h").as_deref() == Some("1"),
                                        flip_v: xml_attr(open, "data-shape-flip-v").as_deref() == Some("1"),
                                    },
                                )),
                            });
                            continue;
                        }
                    }
                    "cover-page" => {
                        let mut title = xml_attr(open, "data-title")
                            .or_else(|| xml_attr(open, "data-cover-title"));
                        let mut subtitle = xml_attr(open, "data-subtitle")
                            .or_else(|| xml_attr(open, "data-cover-subtitle"));
                        let mut author = xml_attr(open, "data-author")
                            .or_else(|| xml_attr(open, "data-cover-author"));
                        let mut date = xml_attr(open, "data-date")
                            .or_else(|| xml_attr(open, "data-cover-date"));
                        if title.is_none()
                            && subtitle.is_none()
                            && author.is_none()
                            && date.is_none()
                        {
                            let children = direct_child_elements(inner);
                            let mut p_texts = Vec::new();
                            for c in children {
                                if c.name.eq_ignore_ascii_case("h1") && title.is_none() {
                                    title = Some(
                                        strip_html_tags_plain(c.inner_xml(inner))
                                            .trim()
                                            .to_string(),
                                    );
                                } else {
                                    p_texts.push(
                                        strip_html_tags_plain(c.inner_xml(inner))
                                            .trim()
                                            .to_string(),
                                    );
                                }
                            }
                            let mut it = p_texts.into_iter();
                            if title.is_none() {
                                title = it.next();
                            }
                            subtitle = it.next();
                            author = it.next();
                            date = it.next();
                        }
                        let mut lines = Vec::new();
                        for row in direct_child_elements(inner) {
                            if !row.name.eq_ignore_ascii_case("div") {
                                continue;
                            }
                            let row_open = row.open_tag(inner);
                            let Some(field) = xml_attr(row_open, "data-cover-field") else {
                                continue;
                            };
                            let row_inner = row.inner_xml(inner);
                            let Some(child) = direct_child_elements(row_inner).into_iter().next()
                            else {
                                continue;
                            };
                            let child_open = child.open_tag(row_inner);
                            let mut paragraph = extract_paragraph_base_from_open_tag(child_open);
                            parse_inline_html(
                                child.inner_xml(row_inner),
                                &ActiveInlineMarks::default(),
                                &mut paragraph.runs,
                            );
                            lines.push(super::blocks::CoverLine {
                                field: (!field.is_empty()).then_some(field),
                                editable: xml_attr(row_open, "data-cover-editable").as_deref()
                                    == Some("1"),
                                tag: child.name.to_ascii_lowercase(),
                                style: xml_attr(child_open, "style").unwrap_or_default(),
                                text: strip_html_tags_plain(child.inner_xml(row_inner))
                                    .trim()
                                    .to_string(),
                                paragraph,
                            });
                        }
                        let page_break = xml_attr(open, "data-cover-page-break").as_deref()
                            != Some("0");
                        let owned = xml_attr(open, "data-cover-source").as_deref()
                            == Some("binder");
                        out.push(NormalizedTopBlock {
                            block_id: xml_attr(open, "data-block-id"),
                            docx_index,
                            protected: false,
                            content: NormalizedBlockContent::CoverPage {
                                title: title.unwrap_or_default(),
                                subtitle: subtitle.unwrap_or_default(),
                                author: author.unwrap_or_default(),
                                date: date.unwrap_or_default(),
                                lines,
                                page_break,
                                owned,
                            },
                        });
                    }
                    "toc" => {
                        let title = xml_attr(open, "data-toc-title")
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "目录".to_string());
                        let max_level = xml_attr(open, "data-max-level")
                            .or_else(|| xml_attr(open, "data-toc-max-level"))
                            .and_then(|s| s.parse::<u8>().ok())
                            .unwrap_or(3)
                            .clamp(1, 6);
                        let entries = if let Some(json_str) = xml_attr(open, "data-entries-json")
                            .or_else(|| xml_attr(open, "data-toc-entries"))
                        {
                            serde_json::from_str::<Vec<TocEntryItem>>(&json_str).unwrap_or_default()
                        } else {
                            let mut list = Vec::new();
                            for c in direct_child_elements(inner) {
                                let t =
                                    strip_html_tags_plain(c.inner_xml(inner)).trim().to_string();
                                if t.is_empty() || t == title || t == "暂无标题" {
                                    continue;
                                }
                                let lvl = xml_attr(c.open_tag(inner), "data-level")
                                    .and_then(|s| s.parse::<u8>().ok())
                                    .unwrap_or(1)
                                    .clamp(1, 6);
                                list.push(TocEntryItem {
                                    level: lvl,
                                    text: t,
                                    ..TocEntryItem::default()
                                });
                            }
                            list
                        };
                        let refreshable =
                            xml_attr(open, "data-toc-refreshable").as_deref() != Some("0");
                        out.push(NormalizedTopBlock {
                            block_id: xml_attr(open, "data-block-id"),
                            docx_index,
                            protected: false,
                            content: NormalizedBlockContent::Toc {
                                title,
                                max_level,
                                entries,
                                refreshable,
                            },
                        });
                    }
                    "callout" => {
                        let border_color = xml_attr(open, "data-border-color")
                            .and_then(|v| normalize_hex_color(&v))
                            .or_else(|| {
                                extract_css_prop(open, "border-left")
                                    .or_else(|| extract_css_prop(open, "border"))
                                    .and_then(|v| {
                                        v.split_whitespace().find_map(normalize_hex_color).or_else(
                                            || {
                                                v.find("rgb(").and_then(|i| {
                                                    let tail = &v[i..];
                                                    let end = tail
                                                        .find(')')
                                                        .map_or(tail.len(), |k| k + 1);
                                                    normalize_hex_color(&tail[..end])
                                                })
                                            },
                                        )
                                    })
                            })
                            .or_else(|| Some("3B82F6".to_string()));
                        let border_styles = xml_attr(open, "style").map(|style| {
                            style
                                .split(';')
                                .map(str::trim)
                                .filter(|declaration| {
                                    let key = declaration
                                        .split_once(':')
                                        .map(|(key, _)| key.trim().to_ascii_lowercase())
                                        .unwrap_or_default();
                                    key.starts_with("border-") || key.starts_with("padding-")
                                })
                                .collect::<Vec<_>>()
                                .join("; ")
                        }).filter(|styles| !styles.is_empty());
                        // callout 的左右缩进写在容器 div 上，段落本身只有对齐；这里补回段落级缩进，
                        // 使原生块（来自 w:ind）与 HTML 派生块一致。
                        let callout_indent_left =
                            extract_css_prop(open, "margin-left").and_then(|v| css_length_to_twips(&v));
                        let callout_indent_right =
                            extract_css_prop(open, "margin-right").and_then(|v| css_length_to_twips(&v));
                        let bg_color = xml_attr(open, "data-bg-color")
                            .or_else(|| extract_css_prop(open, "background-color"))
                            .and_then(|v| normalize_hex_color(&v));
                        let children = direct_child_elements(inner);
                        let p_children: Vec<_> = children
                            .into_iter()
                            .filter(|c| {
                                matches!(
                                    c.name.to_ascii_lowercase().as_str(),
                                    "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
                                )
                            })
                            .collect();
                        if p_children.is_empty() {
                            let mut p = NormalizedParagraph {
                                align: extract_html_align(open),
                                shading_hex: bg_color,
                                is_callout: true,
                                callout_border_color: border_color,
                                callout_border_styles: border_styles,
                                indent_left_twips: callout_indent_left,
                                indent_right_twips: callout_indent_right,
                                ..NormalizedParagraph::default()
                            };
                            parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                            out.push(NormalizedTopBlock {
                                block_id: xml_attr(open, "data-block-id"),
                                docx_index,
                                protected: false,
                                content: NormalizedBlockContent::Paragraph(p),
                            });
                        } else {
                            for (c_idx, child) in p_children.into_iter().enumerate() {
                                let c_open = child.open_tag(inner);
                                let c_docx_index = xml_attr(c_open, "data-docx-index")
                                    .and_then(|v| v.parse::<usize>().ok())
                                    .or_else(|| (c_idx == 0).then_some(docx_index).flatten());
                                let mut p = extract_paragraph_base_from_open_tag(c_open);
                                p.is_callout = true;
                                p.callout_border_color = border_color.clone();
                                p.callout_border_styles = border_styles.clone();
                                if p.indent_left_twips.is_none() {
                                    p.indent_left_twips = callout_indent_left;
                                }
                                if p.indent_right_twips.is_none() {
                                    p.indent_right_twips = callout_indent_right;
                                }
                                if p.shading_hex.is_none() {
                                    p.shading_hex = bg_color.clone();
                                }
                                parse_inline_html(
                                    child.inner_xml(inner),
                                    &ActiveInlineMarks::default(),
                                    &mut p.runs,
                                );
                                out.push(NormalizedTopBlock {
                                    block_id: xml_attr(c_open, "data-block-id")
                                        .or_else(|| xml_attr(open, "data-block-id")),
                                    docx_index: c_docx_index,
                                    protected: false,
                                    content: NormalizedBlockContent::Paragraph(p),
                                });
                            }
                        }
                    }
                    "math" => {
                        let latex = xml_attr(open, "data-latex")
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| strip_html_tags_plain(inner).trim().to_string());
                        let mut p = NormalizedParagraph::default();
                        if !latex.is_empty() {
                            p.runs.push(NormalizedRun::Math {
                                latex,
                                display: true,
                            });
                        }
                        out.push(NormalizedTopBlock {
                            block_id: xml_attr(open, "data-block-id"),
                            docx_index,
                            protected: false,
                            content: NormalizedBlockContent::Paragraph(p),
                        });
                    }
                    _ => {
                        let mut p = extract_paragraph_base_from_open_tag(open);
                        parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                        out.push(NormalizedTopBlock {
                            block_id: xml_attr(open, "data-block-id"),
                            docx_index,
                            protected: false,
                            content: NormalizedBlockContent::Paragraph(p),
                        });
                    }
                }
            }
            "p" => {
                let mut p = extract_paragraph_base_from_open_tag(open);
                parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                if p.align.is_none()
                    && p.runs.len() == 1
                    && matches!(p.runs[0], NormalizedRun::Image { .. })
                {
                    if let Some(img_tag) = find_descendant_tag(inner, "img") {
                        if let Some(a) = xml_attr(&img_tag, "data-alignment") {
                            let lower = a.trim().to_ascii_lowercase();
                            if matches!(lower.as_str(), "center" | "right" | "justify") {
                                p.align = Some(lower);
                            }
                        }
                    }
                }
                out.push(NormalizedTopBlock {
                    block_id: xml_attr(open, "data-block-id"),
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                let lvl = tag[1..].parse::<u8>().unwrap_or(1);
                let mut p = extract_paragraph_base_from_open_tag(open);
                p.heading_level = Some(lvl);
                parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                out.push(NormalizedTopBlock {
                    block_id: xml_attr(open, "data-block-id"),
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "blockquote" => {
                let children = direct_child_elements(inner);
                let p_children: Vec<_> = children
                    .into_iter()
                    .filter(|c| {
                        matches!(
                            c.name.to_ascii_lowercase().as_str(),
                            "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
                        )
                    })
                    .collect();
                let bq_base = extract_paragraph_base_from_open_tag(open);
                if p_children.is_empty() {
                    let mut p = bq_base;
                    p.is_quote = true;
                    parse_inline_html(inner, &ActiveInlineMarks::default(), &mut p.runs);
                    out.push(NormalizedTopBlock {
                        block_id: xml_attr(open, "data-block-id"),
                        docx_index,
                        protected: false,
                        content: NormalizedBlockContent::Paragraph(p),
                    });
                } else {
                    for (c_idx, child) in p_children.into_iter().enumerate() {
                        let c_open = child.open_tag(inner);
                        let c_docx_index = xml_attr(c_open, "data-docx-index")
                            .and_then(|v| v.parse::<usize>().ok())
                            .or_else(|| (c_idx == 0).then_some(docx_index).flatten());
                        let mut p = extract_paragraph_base_from_open_tag(c_open);
                        if p.align.is_none() {
                            p.align = bq_base.align.clone();
                        }
                        if p.line_height_240.is_none() {
                            p.line_height_240 = bq_base.line_height_240;
                        }
                        if p.space_before_twips.is_none() {
                            p.space_before_twips = bq_base.space_before_twips;
                        }
                        if p.space_after_twips.is_none() {
                            p.space_after_twips = bq_base.space_after_twips;
                        }
                        if p.indent_left_twips.is_none() {
                            p.indent_left_twips = bq_base.indent_left_twips;
                        }
                        if p.indent_right_twips.is_none() {
                            p.indent_right_twips = bq_base.indent_right_twips;
                        }
                        if p.indent_first_line_twips.is_none() {
                            p.indent_first_line_twips = bq_base.indent_first_line_twips;
                        }
                        if p.shading_hex.is_none() {
                            p.shading_hex = bq_base.shading_hex.clone();
                        }
                        if p.border_bottom_color.is_none() {
                            p.border_bottom_color = bq_base.border_bottom_color.clone();
                        }
                        if !p.page_break_before {
                            p.page_break_before = bq_base.page_break_before;
                        }
                        p.is_quote = true;
                        parse_inline_html(
                            child.inner_xml(inner),
                            &ActiveInlineMarks::default(),
                            &mut p.runs,
                        );
                        out.push(NormalizedTopBlock {
                            block_id: xml_attr(c_open, "data-block-id")
                                .or_else(|| xml_attr(open, "data-block-id")),
                            docx_index: c_docx_index,
                            protected: false,
                            content: NormalizedBlockContent::Paragraph(p),
                        });
                    }
                }
            }
            "pre" => {
                let children = direct_child_elements(inner);
                let code_inner =
                    if children.len() == 1 && children[0].name.eq_ignore_ascii_case("code") {
                        children[0].inner_xml(inner)
                    } else {
                        inner
                    };
                let mut marks = ActiveInlineMarks::default();
                marks.code = true;
                let mut runs = Vec::new();
                parse_inline_html(code_inner, &marks, &mut runs);
                out.push(NormalizedTopBlock {
                    block_id: xml_attr(open, "data-block-id"),
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(NormalizedParagraph {
                        runs,
                        ..NormalizedParagraph::default()
                    }),
                });
            }
            "hr" => {
                let is_page_break = xml_attr(open, "data-page-break")
                    .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                    || xml_attr(open, "class").is_some_and(|c| c.contains("ed-page-break"));
                let mut p = NormalizedParagraph::default();
                if is_page_break {
                    p.page_break_before = true;
                } else {
                    p.border_bottom_color = Some("CBD5E1".to_string());
                }
                out.push(NormalizedTopBlock {
                    block_id: xml_attr(open, "data-block-id"),
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(p),
                });
            }
            "ul" => {
                parse_html_list_items(
                    inner,
                    ListKind::Bullet,
                    0,
                    None,
                    None,
                    xml_attr(open, "data-list-id").as_deref(),
                    &mut out,
                );
            }
            "ol" => {
                parse_html_list_items(
                    inner,
                    ListKind::Ordered,
                    0,
                    xml_attr(open, "type").as_deref(),
                    xml_attr(open, "start").and_then(|v| v.parse().ok()),
                    xml_attr(open, "data-list-id").as_deref(),
                    &mut out,
                );
            }
            "table" => {
                let border_style = xml_attr(open, "data-binder-table-border")
                    .filter(|v| matches!(v.as_str(), "grid" | "horizontal" | "none"));
                out.push(NormalizedTopBlock {
                    block_id: xml_attr(open, "data-block-id"),
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Table(parse_html_table(inner, border_style)),
                });
            }
            _ => {
                let mut runs = Vec::new();
                parse_inline_html(el.full_xml(html), &ActiveInlineMarks::default(), &mut runs);
                out.push(NormalizedTopBlock {
                    block_id: xml_attr(open, "data-block-id"),
                    docx_index,
                    protected: false,
                    content: NormalizedBlockContent::Paragraph(NormalizedParagraph {
                        runs,
                        ..NormalizedParagraph::default()
                    }),
                });
            }
        }
    }
    out
}
