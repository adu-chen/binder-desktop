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

    // 列表项与普通段落共用属性串（行高/段距一并落位），渲染延后到样式组装之后。
    let list_render = ppr.list_info.map(|(kind, level, num_id)| {
        let presentation = ctx
            .numbering_presentation
            .get(&(num_id.clone(), level))
            .cloned()
            .unwrap_or_default();
        (kind, level, num_id, presentation)
    });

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
        // 列表项的样式 id 在 IR 中按打开侧规则清空，属性串保持同源。
        if list_render.is_none()
            && !sid.eq_ignore_ascii_case("Normal")
            && !sid.eq_ignore_ascii_case("a")
            && !ppr.is_quote
        {
            attr_str.push_str(&format!(
                r#" data-docx-style-id="{}""#,
                escape_html_attr(sid)
            ));
        }
    }

    let mut block_extra_attrs = String::new();
    if ppr.line_rule.as_deref() == Some("exact") {
        block_extra_attrs.push_str(r#" data-docx-line-rule="exact""#);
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
    // 列表项的缩进由编号层级决定，不写进段落样式（避免与列表缩进叠加）。
    if list_render.is_none() {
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
    }
    if let Some(first) = ppr.indent_first_line_twips {
        if first != 0 {
            block_styles.push(format!("text-indent: {}pt", first as f64 / 20.0));
        }
    }
    if ppr.page_break_before {
        attr_str.push_str(r#" data-page-break="before""#);
    }
    attr_str.push_str(&block_extra_attrs);
    if !block_styles.is_empty() {
        attr_str.push_str(&format!(r#" style="{}""#, block_styles.join("; ")));
    }
    if let Some((kind, level, num_id, presentation)) = list_render {
        return RenderedTopBlock::ListItem {
            kind,
            level,
            num_id,
            presentation,
            docx_index,
            attr_str,
            inner_html,
        };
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

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-210
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=rawParagraphXmlAndPackageContext | out=normalizedTopBlockOrNone | consumer=read::read_docx_paragraph_blocks
 */
/// 从 OOXML 段落直接产出块 IR（不经 HTML）。受保护段落与无法定位的段落返回 `None`，
/// 由调用方决定回退，不在此处静默伪造结构。
#[cfg(test)]
pub(super) fn render_paragraph_block(
    docx_index: usize,
    raw_p_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<super::blocks::NormalizedTopBlock> {
    if let Some(kind) = detect_protected_kind("w:p", raw_p_xml) {
        let layout = super::protected_text::render_layout(raw_p_xml, kind, ctx);
        let content = match layout {
            Some(layout) => super::blocks::NormalizedBlockContent::ProtectedText {
                kind: kind.to_string(),
                edits: None,
                layout: Some(layout),
            },
            None => {
                let fallback = extract_plain_text_from_w_t(raw_p_xml);
                super::blocks::NormalizedBlockContent::Protected {
                    kind: kind.to_string(),
                    fallback: if fallback.trim().is_empty() {
                        protected_kind_label(kind).to_string()
                    } else {
                        fallback
                    },
                }
            }
        };
        let authored = kind == "textbox" && super::protected_text::is_binder_authored_textbox(raw_p_xml);
        return Some(super::blocks::NormalizedTopBlock {
            block_id: None,
            docx_index: Some(docx_index),
            protected: !authored,
            content,
        });
    }
    let p_span = direct_child_elements(raw_p_xml).into_iter().next()?;
    let p_inner = p_span.inner_xml(raw_p_xml);
    let ppr = read_paragraph_properties(p_inner, ctx);
    let runs = super::read_runs::flatten_paragraph_children(
        super::read_runs::read_paragraph_children(p_inner, ctx, metrics),
    );

    let (list_kind, list_level, list_type, list_start, list_group) = match ppr.list_info.as_ref() {
        Some((kind, level, num_id)) => {
            let presentation = ctx
                .numbering_presentation
                .get(&(num_id.clone(), *level))
                .cloned()
                .unwrap_or_default();
            (
                Some(*kind),
                *level,
                presentation.list_type.map(str::to_string),
                presentation.start.filter(|value| *value != 1).and_then(|value| u32::try_from(value).ok()),
                Some(num_id.clone()),
            )
        }
        None => (None, 0, None, None, None),
    };

    // 与打开侧 HTML 的取值条件保持一致：只有非 Normal/非引用段才写出样式 id。
    let style_id = if ppr.is_title {
        Some(ppr.style_id.clone().unwrap_or_else(|| "Title".to_string()))
    } else if ppr.is_subtitle {
        Some(ppr.style_id.clone().unwrap_or_else(|| "Subtitle".to_string()))
    } else {
        ppr.style_id
            .clone()
            .filter(|sid| {
                !sid.eq_ignore_ascii_case("Normal")
                    && !sid.eq_ignore_ascii_case("a")
                    && !ppr.is_quote
            })
    };
    let style_role = if ppr.is_title {
        Some("title".to_string())
    } else if ppr.is_subtitle {
        Some("subtitle".to_string())
    } else {
        None
    };

    // 打开侧 HTML 只在标题/副标题/标题级别上写行内 color/font-size/font-family；
    // 普通段落与引用的这层样式由样式表承担，原生实现先与之一致。
    let emits_inline_style = ppr.is_title || ppr.is_subtitle || ppr.heading_level.is_some();
    let mut paragraph = super::blocks::NormalizedParagraph {
            keep_next: ppr.keep_next,
            keep_lines: ppr.keep_lines,
            widow_control: ppr.widow_control,
            style_id,
            style_role,
            style_color: if emits_inline_style { ppr.style_color } else { None },
            style_font_size_half_pt: if emits_inline_style { ppr.style_font_size_half_pt } else { None },
            style_font_family: if emits_inline_style { ppr.style_font_family } else { None },
            heading_level: ppr.heading_level,
            is_quote: ppr.is_quote,
            is_callout: ppr.is_callout,
            callout_border_color: ppr.callout_border_color,
            callout_border_styles: ppr.callout_border_styles,
            list_kind,
            list_level,
            list_type,
            list_start,
            list_group,
            toc_bookmarks: if ppr.heading_level.is_some() {
                super::toc::paragraph_bookmark_names(raw_p_xml)
            } else {
                Vec::new()
            },
            align: ppr.align,
            // 固定行距在 HTML 往返里会丢（`line-height: 12pt` 无法解析回 240），此处与之一致。
            line_height_240: ppr.line_spacing_twips,
            line_rule: ppr.line_rule.clone(),
            space_before_twips: ppr.space_before_twips,
            space_after_twips: ppr.space_after_twips,
            indent_left_twips: ppr.indent_left_twips.filter(|value| *value > 0).map(|value| value as u32),
            indent_right_twips: ppr.indent_right_twips.filter(|value| *value > 0).map(|value| value as u32),
            indent_first_line_twips: ppr.indent_first_line_twips,
            shading_hex: ppr.shading_hex,
            border_bottom_color: ppr.border_bottom_color,
            page_break_before: ppr.page_break_before,
            runs,
        };

    // 列表项在打开侧 HTML 里是 `<li><p data-docx-index style="text-align">`，除对齐外不承载
    // 任何块级样式。原生实现先与之一致，保证切换装载路径时行为不变；恢复这层保真作为独立变更。
    if paragraph.list_kind.is_some() {
        paragraph.style_id = None;
        paragraph.keep_next = None;
        paragraph.keep_lines = None;
        paragraph.widow_control = None;
        // 列表项保留行高与段距（按原文档显示）；缩进仍由编号层级决定，不叠加段落缩进。
        paragraph.indent_left_twips = None;
        paragraph.indent_right_twips = None;
        paragraph.indent_first_line_twips = None;
        paragraph.shading_hex = None;
        paragraph.border_bottom_color = None;
        paragraph.page_break_before = false;
    }

    Some(super::blocks::NormalizedTopBlock {
        block_id: None,
        docx_index: Some(docx_index),
        protected: false,
        content: super::blocks::NormalizedBlockContent::Paragraph(paragraph),
    })
}
