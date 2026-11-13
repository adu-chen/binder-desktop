//! DOC-CONVERT · 段落属性与顶层段落 HTML 解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::body::{detect_protected_kind, protected_kind_label, OpenMetrics, RenderedTopBlock};
use super::read_runs::{
    extract_plain_text_from_w_t, format_half_pt_as_css_pt, render_paragraph_children_html,
};
use super::styles::{
    detect_heading_level, detect_subtitle_style, detect_title_style,
    resolve_shading_color_from_open_tag, DocxPackageContext, ListKind,
};
use super::units::normalize_hex_color;
use super::xml::{
    direct_child_elements, escape_html_attr, escape_html_text, find_first_child, xml_attr,
};

#[derive(Debug, Clone, Default)]
pub(super) struct ParagraphProps {
    pub(super) keep_next: Option<bool>,
    pub(super) keep_lines: Option<bool>,
    pub(super) widow_control: Option<bool>,

    pub(super) style_id: Option<String>,
    pub(super) heading_level: Option<u8>,
    pub(super) is_title: bool,
    pub(super) is_subtitle: bool,
    pub(super) is_quote: bool,
    pub(super) list_info: Option<(ListKind, u8, String)>, // (kind, ilvl, num_id)
    pub(super) align: Option<String>,
    pub(super) outline_lvl: Option<u8>,
    pub(super) style_color: Option<String>,
    pub(super) style_font_size_half_pt: Option<u32>,
    pub(super) style_font_family: Option<String>,
    pub(super) shading_hex: Option<String>,
    pub(super) border_bottom_color: Option<String>,
    pub(super) is_callout: bool,
    pub(super) callout_border_color: Option<String>,
    pub(super) callout_border_styles: Option<String>,
    pub(super) line_spacing_twips: Option<u32>,
    pub(super) line_rule: Option<String>,
    pub(super) space_before_twips: Option<u32>,
    pub(super) space_after_twips: Option<u32>,
    pub(super) indent_left_twips: Option<i32>,
    pub(super) indent_right_twips: Option<i32>,
    pub(super) indent_first_line_twips: Option<i32>,
    pub(super) page_break_before: bool,
}

fn active_border_color(bdr_inner: &str, side_tag: &str) -> Option<String> {
    let el = find_first_child(bdr_inner, side_tag)?;
    let b_open = el.open_tag(bdr_inner);
    let val = xml_attr(b_open, "w:val").unwrap_or_default();
    if val.eq_ignore_ascii_case("none") || val.eq_ignore_ascii_case("nil") || val.is_empty() {
        return None;
    }
    Some(
        xml_attr(b_open, "w:color")
            .and_then(|c| normalize_hex_color(&c))
            .unwrap_or_else(|| "3B82F6".to_string()),
    )
}

pub(super) fn parse_paragraph_props(ppr_xml: &str, ctx: &DocxPackageContext) -> ParagraphProps {
    let mut props = ParagraphProps::default();
    let mut style_align = None;
    for el in direct_child_elements(ppr_xml) {
        let open = el.open_tag(ppr_xml);
        match el.name.as_str() {
            "w:pStyle" => {
                if let Some(val) = xml_attr(open, "w:val") {
                    if let Some(lvl) = detect_heading_level(&val, &val) {
                        props.heading_level = Some(lvl);
                    }
                    if detect_title_style(&val, &val) {
                        props.is_title = true;
                    } else if detect_subtitle_style(&val, &val) {
                        props.is_subtitle = true;
                    }
                    if let Some(style_def) = ctx.styles.get(&val) {
                        if let Some(lvl) = style_def.heading_level {
                            props.heading_level = Some(lvl);
                        } else if style_def.is_title {
                            props.is_title = true;
                        } else if style_def.is_subtitle {
                            props.is_subtitle = true;
                        } else if style_def.is_quote {
                            props.is_quote = true;
                        }
                        if style_def.align.is_some() {
                            style_align = style_def.align.clone();
                        }
                        if props.keep_next.is_none() {
                            props.keep_next = style_def.keep_next;
                        }
                        if props.keep_lines.is_none() {
                            props.keep_lines = style_def.keep_lines;
                        }
                        if props.widow_control.is_none() {
                            props.widow_control = style_def.widow_control;
                        }
                        if style_def.page_break_before == Some(true) {
                            props.page_break_before = true;
                        }
                        props.style_color = style_def.color.clone();
                        props.style_font_size_half_pt = style_def.font_size_half_pt;
                        props.style_font_family = style_def.font_family.clone();
                        if props.shading_hex.is_none() {
                            props.shading_hex = style_def.shading_hex.clone();
                        }
                        if props.line_spacing_twips.is_none() {
                            props.line_spacing_twips = style_def.line_spacing_twips;
                            props.line_rule = style_def.line_rule.clone();
                        }
                        if props.space_before_twips.is_none() {
                            props.space_before_twips = style_def.space_before_twips;
                        }
                        if props.space_after_twips.is_none() {
                            props.space_after_twips = style_def.space_after_twips;
                        }
                        if props.indent_left_twips.is_none() {
                            props.indent_left_twips = style_def.indent_left_twips;
                        }
                        if props.indent_right_twips.is_none() {
                            props.indent_right_twips = style_def.indent_right_twips;
                        }
                        if props.indent_first_line_twips.is_none() {
                            props.indent_first_line_twips = style_def.indent_first_line_twips;
                        }
                    } else if val.to_ascii_lowercase().contains("quote") {
                        props.is_quote = true;
                    }
                    props.style_id = Some(val);
                }
            }
            "w:outlineLvl" => {
                if let Some(lvl) = xml_attr(open, "w:val").and_then(|v| v.parse::<u8>().ok()) {
                    props.outline_lvl = Some(lvl);
                    if props.heading_level.is_none()
                        && !props.is_title
                        && !props.is_subtitle
                        && lvl < 6
                    {
                        props.heading_level = Some(lvl + 1);
                    }
                }
            }
            "w:jc" => {
                if let Some(val) = xml_attr(open, "w:val") {
                    let mapped = match val.to_ascii_lowercase().as_str() {
                        "center" => Some("center"),
                        "right" | "end" => Some("right"),
                        "both" | "distribute" | "justify" => Some("justify"),
                        "left" | "start" => Some("left"),
                        _ => None,
                    };
                    props.align = mapped.map(str::to_string);
                }
            }
            "w:spacing" => {
                if let Some(before) = xml_attr(open, "w:before").and_then(|v| v.parse::<u32>().ok())
                {
                    props.space_before_twips = Some(before);
                }
                if let Some(after) = xml_attr(open, "w:after").and_then(|v| v.parse::<u32>().ok()) {
                    props.space_after_twips = Some(after);
                }
                if let Some(line) = xml_attr(open, "w:line").and_then(|v| v.parse::<u32>().ok()) {
                    if line > 0 {
                        props.line_spacing_twips = Some(line);
                    }
                }
                if let Some(rule) = xml_attr(open, "w:lineRule") {
                    props.line_rule = Some(rule);
                }
            }
            "w:ind" => {
                if let Some(left) = xml_attr(open, "w:left")
                    .or_else(|| xml_attr(open, "w:start"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_left_twips = Some(left);
                }
                if let Some(right) = xml_attr(open, "w:right")
                    .or_else(|| xml_attr(open, "w:end"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_right_twips = Some(right);
                }
                if let Some(fl) = xml_attr(open, "w:firstLine").and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_first_line_twips = Some(fl);
                } else if let Some(fl_chars) =
                    xml_attr(open, "w:firstLineChars").and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_first_line_twips = Some((fl_chars as f64 * 2.4).round() as i32);
                } else if let Some(hang) =
                    xml_attr(open, "w:hanging").and_then(|v| v.parse::<i32>().ok())
                {
                    props.indent_first_line_twips = Some(-hang);
                }
            }
            "w:shd" => {
                if let Some(fill) = resolve_shading_color_from_open_tag(open, &ctx.theme) {
                    props.shading_hex = Some(fill);
                }
            }
            "w:pBdr" => {
                let bdr_inner = el.inner_xml(ppr_xml);
                let top = active_border_color(bdr_inner, "w:top");
                let left = active_border_color(bdr_inner, "w:left");
                let bottom = active_border_color(bdr_inner, "w:bottom");
                let right = active_border_color(bdr_inner, "w:right");
                if top.is_some() && left.is_some() && bottom.is_some() && right.is_some() {
                    props.is_callout = true;
                    let mut styles = Vec::new();
                    for (side, color) in [
                        ("top", &top),
                        ("right", &right),
                        ("bottom", &bottom),
                        ("left", &left),
                    ] {
                        let tag = format!("w:{side}");
                        if let (Some(element), Some(color)) =
                            (find_first_child(bdr_inner, &tag), color)
                        {
                            let open = element.open_tag(bdr_inner);
                            let width = xml_attr(open, "w:sz")
                                .and_then(|value| value.parse::<u16>().ok())
                                .unwrap_or(4);
                            let space = xml_attr(open, "w:space")
                                .and_then(|value| value.parse::<u16>().ok())
                                .unwrap_or(0);
                            let kind = match xml_attr(open, "w:val").as_deref() {
                                Some("double") => "double",
                                Some("dashed") => "dashed",
                                Some("dotted") => "dotted",
                                _ => "solid",
                            };
                            styles.push(format!(
                                "border-{side}: {}pt {kind} #{color}; padding-{side}: {space}pt",
                                f64::from(width) / 8.0
                            ));
                        }
                    }
                    props.callout_border_styles = Some(styles.join("; "));
                    props.callout_border_color = left.or(top).or(bottom);
                } else if let Some(b_el) = find_first_child(bdr_inner, "w:bottom") {
                    let b_open = b_el.open_tag(bdr_inner);
                    let val = xml_attr(b_open, "w:val").unwrap_or_default();
                    if !val.eq_ignore_ascii_case("none") && !val.eq_ignore_ascii_case("nil") {
                        let color = xml_attr(b_open, "w:color")
                            .and_then(|c| normalize_hex_color(&c))
                            .unwrap_or_else(|| "CBD5E1".to_string());
                        props.border_bottom_color = Some(color);
                    }
                }
            }
            "w:keepNext" => {
                props.keep_next = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:keepLines" => {
                props.keep_lines = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:widowControl" => {
                props.widow_control = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:pageBreakBefore" => {
                let val = xml_attr(open, "w:val");
                let is_off = val.as_deref().is_some_and(|v| {
                    v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("none")
                });
                props.page_break_before = !is_off;
            }
            "w:numPr" => {
                let num_inner = el.inner_xml(ppr_xml);
                let ilvl = find_first_child(num_inner, "w:ilvl")
                    .and_then(|n| xml_attr(n.open_tag(num_inner), "w:val"))
                    .and_then(|v| v.parse::<u8>().ok())
                    .unwrap_or(0);
                let num_id = find_first_child(num_inner, "w:numId")
                    .and_then(|n| xml_attr(n.open_tag(num_inner), "w:val"))
                    .unwrap_or_else(|| "0".to_string());
                if num_id != "0" {
                    let kind = ctx
                        .numbering_kind
                        .get(&(num_id.clone(), ilvl))
                        .or_else(|| ctx.numbering_kind.get(&(num_id.clone(), 0)))
                        .copied()
                        .unwrap_or(if num_id == "2" {
                            ListKind::Ordered
                        } else {
                            ListKind::Bullet
                        });
                    props.list_info = Some((kind, ilvl, num_id));
                }
            }
            _ => {}
        }
    }
    if props.align.is_none() {
        props.align = style_align;
    }
    props
}

pub(super) fn read_paragraph_properties(
    paragraph_body: &str,
    context: &DocxPackageContext,
) -> ParagraphProps {
    find_first_child(paragraph_body, "w:pPr")
        .map(|element| parse_paragraph_props(element.inner_xml(paragraph_body), context))
        .unwrap_or_default()
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-010
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=paragraphXmlAndDocxPackageContext | out=renderedParagraphOrProtectedHtml | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn render_paragraph_top_block(
    docx_index: usize,
    raw_p_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> RenderedTopBlock {
    if let Some(kind) = detect_protected_kind("w:p", raw_p_xml) {
        if let Some(html) = super::protected_text::render(raw_p_xml, docx_index, kind, ctx) {
            return RenderedTopBlock::Normal(html);
        }
        let fallback_text = extract_plain_text_from_w_t(raw_p_xml);
        let display = if fallback_text.trim().is_empty() {
            protected_kind_label(kind).to_string()
        } else {
            escape_html_text(&fallback_text)
        };
        return RenderedTopBlock::Normal(format!(
            r#"<p data-docx-index="{docx_index}" data-docx-protected="1" data-docx-protected-kind="{kind}" data-docx-text-layout="locked">{display}</p>"#
        ));
    }

    let Some(p_span) = direct_child_elements(raw_p_xml).into_iter().next() else {
        return RenderedTopBlock::Normal(format!(r#"<p data-docx-index="{docx_index}"></p>"#));
    };
    let p_inner = p_span.inner_xml(raw_p_xml);
    let ppr = read_paragraph_properties(p_inner, ctx);
    let inner_html = render_paragraph_children_html(p_inner, ctx, metrics);

    if ppr.is_callout {
        return RenderedTopBlock::CalloutPara {
            docx_index,
            border_hex: ppr
                .callout_border_color
                .unwrap_or_else(|| "3B82F6".to_string()),
            shading_hex: ppr.shading_hex,
            border_styles: ppr.callout_border_styles.unwrap_or_default(),
            left: ppr.indent_left_twips,
            right: ppr.indent_right_twips,
            align: ppr.align,
            inner_html,
        };
    }

    if let Some((kind, level, num_id)) = ppr.list_info {
        let presentation = ctx
            .numbering_presentation
            .get(&(num_id.clone(), level))
            .cloned()
            .unwrap_or_default();
        return RenderedTopBlock::ListItem {
            kind,
            level,
            num_id,
            presentation,
            docx_index,
            align: ppr.align,
            inner_html,
        };
    }

    let mut attr_str = format!(r#" data-docx-index="{docx_index}""#);
    if ppr.heading_level.is_some() {
        let bookmarks = super::toc::paragraph_bookmark_names(raw_p_xml);
        if !bookmarks.is_empty() {
            let json = serde_json::to_string(&bookmarks).unwrap_or_default();
            attr_str.push_str(&format!(
                r#" data-docx-toc-bookmarks="{}""#,
                escape_html_attr(&json)
            ));
        }
    }
    if let Some(value) = ppr.keep_next {
        attr_str.push_str(&format!(
            r#" data-layout-keep-next="{}""#,
            if value { "1" } else { "0" }
        ));
    }
    if let Some(value) = ppr.keep_lines {
        attr_str.push_str(&format!(
            r#" data-layout-keep-lines="{}""#,
            if value { "1" } else { "0" }
        ));
    }
    if let Some(value) = ppr.widow_control {
        attr_str.push_str(&format!(
            r#" data-layout-widow-control="{}""#,
            if value { "1" } else { "0" }
        ));
    }
    if ppr.is_title {
        let sid = ppr.style_id.as_deref().unwrap_or("Title");
        attr_str.push_str(&format!(
            r#" data-docx-style-id="{}" data-docx-style-role="title""#,
            escape_html_attr(sid)
        ));
    } else if ppr.is_subtitle {
        let sid = ppr.style_id.as_deref().unwrap_or("Subtitle");
        attr_str.push_str(&format!(
            r#" data-docx-style-id="{}" data-docx-style-role="subtitle""#,
            escape_html_attr(sid)
        ));
    } else if let Some(ref sid) = ppr.style_id {
        if !sid.eq_ignore_ascii_case("Normal") && !sid.eq_ignore_ascii_case("a") && !ppr.is_quote {
            attr_str.push_str(&format!(
                r#" data-docx-style-id="{}""#,
                escape_html_attr(sid)
            ));
        }
    }

    let mut block_styles = Vec::new();
    if let Some(ref align) = ppr.align {
        if align != "left" {
            block_styles.push(format!("text-align: {align}"));
        }
    }
    if ppr.is_title || ppr.is_subtitle || ppr.heading_level.is_some() {
        if let Some(ref c) = ppr.style_color {
            block_styles.push(format!("color: #{c}"));
        }
        if let Some(sz) = ppr.style_font_size_half_pt {
            block_styles.push(format!("font-size: {}", format_half_pt_as_css_pt(sz)));
        }
        if let Some(ref ff) = ppr.style_font_family {
            block_styles.push(format!("font-family: {}", escape_html_attr(ff)));
        }
    }
    if let Some(ref shd) = ppr.shading_hex {
        block_styles.push(format!("background-color: #{shd}"));
    }
    if let Some(ref bdr) = ppr.border_bottom_color {
        block_styles.push(format!("border-bottom: 1px solid #{bdr}"));
    }
    if let Some(line) = ppr.line_spacing_twips {
        if ppr.line_rule.as_deref() == Some("exact") {
            block_styles.push(format!("line-height: {}pt", line as f64 / 20.0));
        } else {
            let mult = (line as f64) / 240.0;
            block_styles.push(format!("line-height: {mult:.2}"));
        }
    }
    if let Some(before) = ppr.space_before_twips {
        if before > 0 {
            block_styles.push(format!("margin-top: {}pt", before as f64 / 20.0));
        }
    }
    if let Some(after) = ppr.space_after_twips {
        if after > 0 {
            block_styles.push(format!("margin-bottom: {}pt", after as f64 / 20.0));
        }
    }
    if let Some(left) = ppr.indent_left_twips {
        if left > 0 {
            block_styles.push(format!("margin-left: {}pt", left as f64 / 20.0));
        }
    }
    if let Some(right) = ppr.indent_right_twips {
        if right > 0 {
            block_styles.push(format!("margin-right: {}pt", right as f64 / 20.0));
        }
    }
    if let Some(first) = ppr.indent_first_line_twips {
        if first != 0 {
            block_styles.push(format!("text-indent: {}pt", first as f64 / 20.0));
        }
    }
    if ppr.page_break_before {
        attr_str.push_str(r#" data-page-break="before""#);
    }
    if !block_styles.is_empty() {
        attr_str.push_str(&format!(r#" style="{}""#, block_styles.join("; ")));
    }
    if let Some(lvl) = ppr.heading_level {
        let lvl = lvl.clamp(1, 6);
        return RenderedTopBlock::Normal(format!("<h{lvl}{attr_str}>{inner_html}</h{lvl}>"));
    }
    if ppr.is_quote {
        return RenderedTopBlock::QuotePara {
            docx_index,
            attr_str,
            inner_html,
        };
    }
    RenderedTopBlock::Normal(format!("<p{attr_str}>{inner_html}</p>"))
}
