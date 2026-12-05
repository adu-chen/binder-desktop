//! DOC-CONVERT · 字符样式、图片与段内 HTML 解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::blocks::NormalizedRun;
use super::body::OpenMetrics;
use super::math::{omml_local_name, project_formula, render_formula_html, resolve_word_rel_zip_path, FormulaProjection};
use super::styles::{
    resolve_color_from_open_tag, resolve_font_from_open_tag, resolve_shading_color_from_open_tag,
    DocxPackageContext,
};
use super::units::{format_emu_as_in, highlight_name_to_css, normalize_hex_color};
use super::xml::{
    direct_child_elements, escape_html_attr, escape_html_text, extract_tag_name, find_xml_tag_end,
    unescape_entities, xml_attr,
};

pub(super) fn extract_plain_text_from_w_t(xml: &str) -> String {
    let mut out = String::new();
    let mut pos = 0usize;
    while pos < xml.len() {
        let next_w = xml[pos..].find("<w:t").map(|o| (pos + o, "w:t"));
        let next_m = xml[pos..].find("<m:t").map(|o| (pos + o, "m:t"));
        let Some((start, expected_tag)) = (match (next_w, next_m) {
            (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }) else {
            break;
        };
        let Some(open_end) = find_xml_tag_end(xml, start) else {
            break;
        };
        let open_tag = &xml[start..open_end];
        if open_tag.trim_end().ends_with("/>") {
            pos = open_end;
            continue;
        }
        let name = extract_tag_name(open_tag);
        if name != expected_tag {
            pos = open_end;
            continue;
        }
        let close_needle = format!("</{expected_tag}>");
        let Some(close_rel) = xml[open_end..].find(&close_needle) else {
            break;
        };
        let inner = &xml[open_end..open_end + close_rel];
        out.push_str(&unescape_entities(inner));
        pos = open_end + close_rel + close_needle.len();
    }
    out
}

fn read_run_image(
    drawing_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Option<NormalizedRun> {
    let blip_tag = find_descendant_tag(drawing_xml, "a:blip")
        .or_else(|| find_descendant_tag(drawing_xml, "v:imagedata"))?;
    let r_id = xml_attr(&blip_tag, "r:embed").or_else(|| xml_attr(&blip_tag, "r:id"))?;
    metrics.detected_images += 1;
    let extent_span = find_descendant_tag(drawing_xml, "wp:extent");
    let (cx, cy) = match extent_span {
        Some(tag) => {
            metrics.detected_sized_images += 1;
            (
                xml_attr(&tag, "cx").and_then(|v| v.parse::<u64>().ok()),
                xml_attr(&tag, "cy").and_then(|v| v.parse::<u64>().ok()),
            )
        }
        None => (None, None),
    };
    let rel = ctx.relationships.get(&r_id)?;
    let zip_path = resolve_word_rel_zip_path(rel)?;
    let src = if let Some(rel_media) = zip_path.strip_prefix("word/media/") {
        format!("media/{rel_media}")
    } else if zip_path.starts_with("media/") {
        zip_path
    } else {
        let tail = zip_path.strip_prefix("word/").unwrap_or(&zip_path);
        format!("media/{tail}")
    };
    let alt = find_descendant_tag(drawing_xml, "wp:docPr")
        .and_then(|tag| xml_attr(&tag, "descr").or_else(|| xml_attr(&tag, "title")))
        .unwrap_or_default();

    let crop_pct = find_descendant_tag(drawing_xml, "a:srcRect").and_then(|tag| {
        let parse_pct = |name: &str| -> u8 {
            xml_attr(&tag, name)
                .and_then(|v| v.parse::<i64>().ok())
                .map(|raw| ((raw.max(0) + 500) / 1000).min(45) as u8)
                .unwrap_or(0)
        };
        let rect = [
            parse_pct("t"),
            parse_pct("r"),
            parse_pct("b"),
            parse_pct("l"),
        ];
        if rect.iter().any(|&v| v > 0) {
            Some(rect)
        } else {
            None
        }
    });

    if cx.is_some() || cy.is_some() {
        metrics.restored_sized_images += 1;
    }
    metrics.restored_images += 1;
    Some(NormalizedRun::Image { src, alt, width_emu: cx, height_emu: cy, crop_pct })
}

fn render_image_html(
    src: &str,
    alt: &str,
    cx: Option<u64>,
    cy: Option<u64>,
    crop_pct: Option<[u8; 4]>,
) -> String {
    let mut attrs = format!(r#"src="{}""#, escape_html_attr(src));
    if !alt.is_empty() {
        attrs.push_str(&format!(r#" alt="{}""#, escape_html_attr(alt)));
    }
    let mut styles = Vec::new();
    if let Some(cx_val) = cx {
        styles.push(format!("width:{}", format_emu_as_in(cx_val)));
    }
    if let Some(cy_val) = cy {
        styles.push(format!("height:{}", format_emu_as_in(cy_val)));
    }
    if let Some([t, r, b, l]) = crop_pct {
        if t > 0 { attrs.push_str(&format!(r#" data-crop-top="{t}""#)); }
        if r > 0 { attrs.push_str(&format!(r#" data-crop-right="{r}""#)); }
        if b > 0 { attrs.push_str(&format!(r#" data-crop-bottom="{b}""#)); }
        if l > 0 { attrs.push_str(&format!(r#" data-crop-left="{l}""#)); }
        if t > 0 || r > 0 || b > 0 || l > 0 {
            styles.push(format!("clip-path:inset({t}% {r}% {b}% {l}%)"));
        }
    }
    if !styles.is_empty() {
        attrs.push_str(&format!(r#" style="{}""#, styles.join(";")));
    }
    format!("<img {attrs}>")
}

pub(super) fn find_descendant_tag(xml: &str, tag_name: &str) -> Option<String> {
    let needle = format!("<{tag_name}");
    let mut search = 0usize;
    while let Some(rel) = xml[search..].find(&needle) {
        let start = search + rel;
        let end = find_xml_tag_end(xml, start)?;
        let open_tag = &xml[start..end];
        if extract_tag_name(open_tag) == tag_name {
            return Some(open_tag.to_string());
        }
        search = end;
    }
    None
}

#[derive(Debug, Clone, Default)]
pub(super) struct RunProps {
    pub(super) bold: bool,
    pub(super) italic: bool,
    pub(super) underline: bool,
    pub(super) strike: bool,
    pub(super) vert_align: Option<String>, // "superscript" | "subscript"
    pub(super) code: bool,
    pub(super) color: Option<String>,
    pub(super) has_unrecovered_color: bool,
    pub(super) highlight: Option<String>,
    pub(super) font_size_half_pt: Option<u32>,
    pub(super) font_family: Option<String>,
}

pub(super) fn parse_run_props(rpr_xml: &str, ctx: &DocxPackageContext) -> RunProps {
    let mut props = RunProps::default();
    for el in direct_child_elements(rpr_xml) {
        let open = el.open_tag(rpr_xml);
        let val = xml_attr(open, "w:val");
        let is_off = val.as_deref().is_some_and(|v| {
            v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("none")
        });
        match el.name.as_str() {
            "w:b" if !is_off => props.bold = true,
            "w:i" if !is_off => props.italic = true,
            "w:u" if !is_off => props.underline = true,
            "w:strike" | "w:dstrike" if !is_off => props.strike = true,
            "w:vertAlign" => {
                if let Some(v) = val {
                    if v.eq_ignore_ascii_case("superscript") || v.eq_ignore_ascii_case("subscript")
                    {
                        props.vert_align = Some(v.to_ascii_lowercase());
                    }
                }
            }
            "w:rStyle" => {
                if let Some(style_id) = val {
                    if style_id.to_ascii_lowercase().contains("verbatim")
                        || style_id.to_ascii_lowercase().contains("code")
                        || ctx.styles.get(&style_id).is_some_and(|s| s.is_code)
                    {
                        props.code = true;
                    } else if let Some(s) = ctx.styles.get(&style_id) {
                        if s.bold == Some(true) {
                            props.bold = true;
                        }
                        if s.italic == Some(true) {
                            props.italic = true;
                        }
                        if s.underline == Some(true) {
                            props.underline = true;
                        }
                        if s.strike == Some(true) {
                            props.strike = true;
                        }
                        if props.color.is_none() {
                            props.color = s.color.clone();
                        }
                        if props.highlight.is_none() {
                            props.highlight = s.highlight.clone();
                        }
                        if props.font_size_half_pt.is_none() {
                            props.font_size_half_pt = s.font_size_half_pt;
                        }
                        if props.font_family.is_none() {
                            props.font_family = s.font_family.clone();
                        }
                    }
                }
            }
            "w:color" => {
                if let Some(c) = resolve_color_from_open_tag(open, &ctx.theme) {
                    props.color = Some(c);
                    props.has_unrecovered_color = false;
                } else {
                    let is_explicit = xml_attr(open, "w:val").is_some_and(|v| {
                        let t = v.trim();
                        !t.is_empty() && !t.eq_ignore_ascii_case("auto")
                    }) || xml_attr(open, "w:themeColor").is_some();
                    if is_explicit {
                        props.has_unrecovered_color = true;
                    }
                }
            }
            "w:highlight" => {
                if let Some(v) = val {
                    if let Some(css_color) = highlight_name_to_css(&v) {
                        props.highlight = Some(css_color.to_string());
                    } else if let Some(hex) = normalize_hex_color(&v) {
                        props.highlight = Some(format!("#{hex}"));
                    }
                }
            }
            "w:shd" => {
                if let Some(shd_hex) = resolve_shading_color_from_open_tag(open, &ctx.theme) {
                    if props.highlight.is_none() {
                        props.highlight = Some(format!("#{shd_hex}"));
                    }
                }
            }
            "w:sz" => {
                if let Some(v) = val.and_then(|s| s.parse::<u32>().ok()) {
                    if v > 0 {
                        props.font_size_half_pt = Some(v);
                    }
                }
            }
            "w:rFonts" => {
                if let Some(font) = resolve_font_from_open_tag(open, &ctx.theme) {
                    props.font_family = Some(font);
                }
            }
            _ => {}
        }
    }
    props
}

pub(super) fn format_half_pt_as_css_pt(half_pt: u32) -> String {
    if half_pt % 2 == 0 {
        format!("{}pt", half_pt / 2)
    } else {
        format!("{}.5pt", half_pt / 2)
    }
}

fn read_run(
    xml: &str,
    context: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> (RunProps, Vec<NormalizedRun>) {
    let mut properties = RunProps::default();
    let mut content = Vec::new();
    let children = direct_child_elements(xml);
    for child in &children {
        if child.name == "w:rPr" {
            properties = parse_run_props(child.inner_xml(xml), context);
        }
    }
    for child in children {
        let run = match child.name.as_str() {
            "w:t" | "w:tab" => NormalizedRun::Text {
                text: if child.name == "w:tab" {
                    "\t".to_owned()
                } else {
                    unescape_entities(child.inner_xml(xml))
                },
                bold: properties.bold,
                italic: properties.italic,
                underline: properties.underline,
                strike: properties.strike,
                vert_align: properties.vert_align.clone(),
                code: properties.code,
                color: properties.color.clone(),
                highlight: properties.highlight.clone(),
                font_size_half_pt: properties.font_size_half_pt,
                font_family: properties.font_family.clone(),
                link_href: None,
            },
            "w:br" if xml_attr(child.open_tag(xml), "w:type").as_deref() == Some("page") => {
                NormalizedRun::PageBreak
            }
            "w:br" => NormalizedRun::LineBreak,
            "w:drawing" | "w:pict" => {
                content.extend(read_run_image(child.full_xml(xml), context, metrics));
                continue;
            }
            _ => continue,
        };
        content.push(run);
    }
    (properties, content)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-009
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=wordRunXmlAndDocxPackageContext | out=styledInlineHtml | consumer=render_paragraph_children_html
 */
/// 把读取侧行内结构摊平为块 IR 的 runs：超链接下沉为 `Text.link_href`，公式转 `Math`。
#[cfg(test)]
pub(super) fn flatten_paragraph_children(children: Vec<ParagraphChild>) -> Vec<NormalizedRun> {
    let mut out = Vec::new();
    for child in children {
        match child {
            ParagraphChild::Run((_, runs)) => out.extend(runs),
            ParagraphChild::Link { href, runs } => {
                for (_, runs) in runs {
                    for run in runs {
                        out.push(match run {
                            NormalizedRun::Text { text, bold, italic, strike, vert_align, code, color, highlight, font_size_half_pt, font_family, .. } => {
                                // 与打开侧 HTML 的链接渲染规则一致：链接自带下划线与默认蓝色，
                                // 不再重复包裹/着色，否则装载后会多出 underline 与 color 两个 mark。
                                NormalizedRun::Text {
                                    text,
                                    bold,
                                    italic,
                                    underline: false,
                                    strike,
                                    vert_align,
                                    code,
                                    color: color.filter(|hex| hex != "0563C1"),
                                    highlight,
                                    font_size_half_pt,
                                    font_family,
                                    link_href: Some(href.clone()),
                                }
                            }
                            other => other,
                        });
                    }
                }
            }
            ParagraphChild::Formula(formula) => {
                if !formula.latex.is_empty() {
                    out.push(NormalizedRun::Math { latex: formula.latex, display: formula.display });
                }
            }
        }
    }
    // 与 HTML 派生路径对齐：高亮色在 IR 中统一为大写（编辑器按 HTML 原文保留大小写）。
    for run in &mut out {
        if let NormalizedRun::Text { highlight: Some(highlight), .. } = run {
            *highlight = highlight.to_ascii_uppercase();
        }
    }
    out
}

fn render_run_element_html(
    run: (RunProps, Vec<NormalizedRun>),
    metrics: &mut OpenMetrics,
    in_hyperlink: bool,
) -> String {
    let (rpr, children) = run;
    let mut content_html = String::new();
    for child in children {
        match child {
            NormalizedRun::Text { text, .. } => content_html.push_str(&escape_html_text(&text)),
            NormalizedRun::PageBreak => content_html.push_str(r#"<br data-docx-page-break="1" />"#),
            NormalizedRun::LineBreak => content_html.push_str("<br>"),
            NormalizedRun::Image { src, alt, width_emu, height_emu, crop_pct } => {
                content_html.push_str(&render_image_html(&src, &alt, width_emu, height_emu, crop_pct));
            }
            NormalizedRun::Math { .. } => unreachable!("formula nodes are read at paragraph level"),
        }
    }

    if content_html.is_empty() {
        return String::new();
    }

    // 若包含图片或分页符且无纯文本，直接返回对应 HTML 标签
    if (content_html.starts_with("<img ") && !content_html.contains("</"))
        || content_html == r#"<br data-docx-page-break="1" />"#
    {
        return content_html;
    }

    let mut out = content_html;
    if rpr.code {
        out = format!("<code>{out}</code>");
    }
    if let Some(ref va) = rpr.vert_align {
        if va == "superscript" {
            out = format!("<sup>{out}</sup>");
        } else if va == "subscript" {
            out = format!("<sub>{out}</sub>");
        }
    }
    if rpr.strike {
        out = format!("<s>{out}</s>");
    }
    // 超链接自带默认下划线与蓝色时，避免冗余包裹影响链接结构，但若显式设置了非默认颜色则保留
    if rpr.underline && !in_hyperlink {
        out = format!("<u>{out}</u>");
    }
    if rpr.italic {
        out = format!("<em>{out}</em>");
    }
    if rpr.bold {
        out = format!("<strong>{out}</strong>");
    }
    if let Some(ref hl) = rpr.highlight {
        out = format!(r#"<mark data-color="{hl}">{out}</mark>"#);
    }

    let mut span_styles = Vec::new();
    if let Some(ref hex) = rpr.color {
        if !(in_hyperlink && hex == "0563C1") {
            metrics.color.detected_colored_runs += 1;
            metrics.color.restored_runs += 1;
            span_styles.push(format!("color:#{hex}"));
        }
    } else if rpr.has_unrecovered_color {
        metrics.color.detected_colored_runs += 1;
    }
    if let Some(half_pt) = rpr.font_size_half_pt {
        span_styles.push(format!("font-size:{}", format_half_pt_as_css_pt(half_pt)));
    }
    if let Some(ref family) = rpr.font_family {
        span_styles.push(format!("font-family:{}", escape_html_attr(family)));
    }
    if !span_styles.is_empty() {
        out = format!(r#"<span style="{}">{out}</span>"#, span_styles.join(";"));
    }
    out
}

pub(super) enum ParagraphChild {
    Run((RunProps, Vec<NormalizedRun>)),
    Link { href: String, runs: Vec<(RunProps, Vec<NormalizedRun>)> },
    Formula(FormulaProjection),
}

pub(super) fn read_paragraph_children(
    xml: &str,
    context: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> Vec<ParagraphChild> {
    direct_child_elements(xml).into_iter().filter_map(|child| {
        match child.name.as_str() {
            "w:r" => Some(ParagraphChild::Run(read_run(child.inner_xml(xml), context, metrics))),
            "w:hyperlink" => {
                let open = child.open_tag(xml);
                let href = xml_attr(open, "r:id")
                    .and_then(|id| context.relationships.get(&id).map(|rel| rel.target.clone()))
                    .or_else(|| xml_attr(open, "w:anchor").map(|anchor| format!("#{anchor}")))
                    .unwrap_or_else(|| "#".to_owned());
                let inner = child.inner_xml(xml);
                let runs = direct_child_elements(inner).into_iter()
                    .filter(|element| element.name == "w:r")
                    .map(|element| read_run(element.inner_xml(inner), context, metrics))
                    .collect();
                Some(ParagraphChild::Link { href, runs })
            }
            "w:drawing" | "w:pict" => read_run_image(child.full_xml(xml), context, metrics)
                .map(|image| ParagraphChild::Run((RunProps::default(), vec![image]))),
            name if matches!(omml_local_name(name), "oMathPara" | "oMath") => {
                Some(ParagraphChild::Formula(project_formula(
                    child.full_xml(xml),
                    omml_local_name(name) == "oMathPara",
                )))
            }
            _ => None,
        }
    }).collect()
}

pub(super) fn render_paragraph_children_html(
    p_inner_xml: &str,
    ctx: &DocxPackageContext,
    metrics: &mut OpenMetrics,
) -> String {
    let mut out = String::new();
    for child in read_paragraph_children(p_inner_xml, ctx, metrics) {
        match child {
            ParagraphChild::Run(run) => {
                out.push_str(&render_run_element_html(run, metrics, false));
            }
            ParagraphChild::Link { href, runs } => {
                let mut content = String::new();
                for run in runs {
                    content.push_str(&render_run_element_html(run, metrics, true));
                }
                if !content.is_empty() {
                    out.push_str(&format!(
                        r#"<a href="{}">{content}</a>"#,
                        escape_html_attr(&href),
                    ));
                }
            }
            ParagraphChild::Formula(formula) => out.push_str(&render_formula_html(formula)),
        }
    }
    out
}
