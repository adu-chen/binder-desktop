//! DOC-CONVERT · 主题、样式继承、编号与关系解码。
//! 规则边界见 A-DOC-M-T-01；内部可见性限定于 native_docx。

use super::units::{highlight_name_to_css, normalize_hex_color};
use super::xml::{direct_child_elements, find_first_child, xml_attr};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default)]
pub(super) struct DocxThemeInfo {
    pub(super) colors: BTreeMap<String, String>,
    /// 主题线型宽度表（`a:lnStyleLst/a:ln@w`，EMU）；`lnRef@idx` 按下标取用。
    pub(super) line_widths: Vec<u64>,
    pub(super) major_latin: Option<String>,
    pub(super) major_ea: Option<String>,
    pub(super) minor_latin: Option<String>,
    pub(super) minor_ea: Option<String>,
}

impl DocxThemeInfo {
    fn with_office_defaults() -> Self {
        let mut colors = BTreeMap::new();
        let line_widths: Vec<u64> = vec![6350, 12700, 19050];
        for (k, v) in [
            ("dk1", "000000"),
            ("lt1", "FFFFFF"),
            ("dk2", "0E2841"),
            ("lt2", "E8E8E8"),
            ("accent1", "156082"),
            ("accent2", "E97132"),
            ("accent3", "196B24"),
            ("accent4", "0F9ED5"),
            ("accent5", "A02B93"),
            ("accent6", "4EA72E"),
            ("hlink", "467886"),
            ("folHlink", "96607D"),
        ] {
            colors.insert(k.to_string(), v.to_string());
        }
        Self {
            colors,
            line_widths,
            major_latin: None,
            major_ea: None,
            minor_latin: None,
            minor_ea: None,
        }
    }
}

fn apply_theme_tint_or_shade(
    base_hex: &str,
    tint_hex: Option<&str>,
    shade_hex: Option<&str>,
) -> String {
    let Some(norm) = normalize_hex_color(base_hex) else {
        return base_hex.to_string();
    };
    let Ok(r) = u8::from_str_radix(&norm[0..2], 16) else {
        return norm;
    };
    let Ok(g) = u8::from_str_radix(&norm[2..4], 16) else {
        return norm;
    };
    let Ok(b) = u8::from_str_radix(&norm[4..6], 16) else {
        return norm;
    };

    let (mut rf, mut gf, mut bf) = (r as f64, g as f64, b as f64);
    if let Some(sh) = shade_hex.and_then(|s| u8::from_str_radix(s.trim(), 16).ok()) {
        let factor = (sh as f64) / 255.0;
        rf = (rf * factor).round().clamp(0.0, 255.0);
        gf = (gf * factor).round().clamp(0.0, 255.0);
        bf = (bf * factor).round().clamp(0.0, 255.0);
    } else if let Some(ti) = tint_hex.and_then(|s| u8::from_str_radix(s.trim(), 16).ok()) {
        let factor = (ti as f64) / 255.0;
        rf = (rf * factor + 255.0 * (1.0 - factor))
            .round()
            .clamp(0.0, 255.0);
        gf = (gf * factor + 255.0 * (1.0 - factor))
            .round()
            .clamp(0.0, 255.0);
        bf = (bf * factor + 255.0 * (1.0 - factor))
            .round()
            .clamp(0.0, 255.0);
    }
    format!("{:02X}{:02X}{:02X}", rf as u8, gf as u8, bf as u8)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-003
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=themeXml | out=DocxThemeInfo | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn parse_theme_xml(xml: &str) -> DocxThemeInfo {
    let mut theme = DocxThemeInfo::with_office_defaults();
    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("theme"))
    else {
        return theme;
    };
    let root_inner = root.inner_xml(xml);

    let Some(theme_els) = direct_child_elements(root_inner)
        .into_iter()
        .find(|e| e.name.ends_with("themeElements"))
    else {
        return theme;
    };
    let te_inner = theme_els.inner_xml(root_inner);
    for child in direct_child_elements(te_inner) {
        if child.name.ends_with("clrScheme") {
            let cs_inner = child.inner_xml(te_inner);
            for c_el in direct_child_elements(cs_inner) {
                let short_name = c_el
                    .name
                    .rsplit_once(':')
                    .map_or(c_el.name.as_str(), |(_, n)| n);
                let c_inner = c_el.inner_xml(cs_inner);
                for sub in direct_child_elements(c_inner) {
                    let sub_open = sub.open_tag(c_inner);
                    if sub.name.ends_with("srgbClr") {
                        if let Some(val) =
                            xml_attr(sub_open, "val").and_then(|v| normalize_hex_color(&v))
                        {
                            theme.colors.insert(short_name.to_string(), val);
                        }
                    } else if sub.name.ends_with("sysClr") {
                        if let Some(val) = xml_attr(sub_open, "lastClr")
                            .or_else(|| xml_attr(sub_open, "val"))
                            .and_then(|v| normalize_hex_color(&v))
                        {
                            theme.colors.insert(short_name.to_string(), val);
                        }
                    }
                }
            }
        } else if child.name.ends_with("fontScheme") {
            let fs_inner = child.inner_xml(te_inner);
            for f_el in direct_child_elements(fs_inner) {
                let is_major = f_el.name.ends_with("majorFont");
                let is_minor = f_el.name.ends_with("minorFont");
                if !is_major && !is_minor {
                    continue;
                }
                let f_inner = f_el.inner_xml(fs_inner);
                let mut latin = None;
                let mut ea = None;
                let mut hans = None;
                for sub in direct_child_elements(f_inner) {
                    let sub_open = sub.open_tag(f_inner);
                    if sub.name.ends_with("latin") {
                        if let Some(tf) = xml_attr(sub_open, "typeface") {
                            if !tf.trim().is_empty() {
                                latin = Some(tf.trim().to_string());
                            }
                        }
                    } else if sub.name.ends_with("ea") {
                        if let Some(tf) = xml_attr(sub_open, "typeface") {
                            if !tf.trim().is_empty() {
                                ea = Some(tf.trim().to_string());
                            }
                        }
                    } else if sub.name.ends_with("font") {
                        if xml_attr(sub_open, "script")
                            .is_some_and(|s| s.eq_ignore_ascii_case("Hans"))
                        {
                            if let Some(tf) = xml_attr(sub_open, "typeface") {
                                if !tf.trim().is_empty() {
                                    hans = Some(tf.trim().to_string());
                                }
                            }
                        }
                    }
                }
                if is_major {
                    theme.major_latin = latin;
                    theme.major_ea = ea.or(hans);
                } else {
                    theme.minor_latin = latin;
                    theme.minor_ea = ea.or(hans);
                }
            }
        }
    }
    theme
}

pub(super) fn resolve_color_from_open_tag(open_tag: &str, theme: &DocxThemeInfo) -> Option<String> {
    if let Some(val) = xml_attr(open_tag, "w:val").and_then(|v| normalize_hex_color(&v)) {
        return Some(val);
    }
    let theme_color = xml_attr(open_tag, "w:themeColor")?;
    let mapped_key = match theme_color.trim() {
        "text1" => "dk1",
        "background1" => "lt1",
        "text2" => "dk2",
        "background2" => "lt2",
        "hyperlink" => "hlink",
        "followedHyperlink" => "folHlink",
        other => other,
    };
    let base = theme.colors.get(mapped_key)?;
    let tint = xml_attr(open_tag, "w:themeTint");
    let shade = xml_attr(open_tag, "w:themeShade");
    Some(apply_theme_tint_or_shade(
        base,
        tint.as_deref(),
        shade.as_deref(),
    ))
}

pub(super) fn resolve_shading_color_from_open_tag(
    open_tag: &str,
    theme: &DocxThemeInfo,
) -> Option<String> {
    if let Some(val) = xml_attr(open_tag, "w:fill").and_then(|v| normalize_hex_color(&v)) {
        if val != "FFFFFF" && val != "000000" {
            return Some(val);
        }
    }
    let theme_fill =
        xml_attr(open_tag, "w:themeFill").or_else(|| xml_attr(open_tag, "w:themeColor"))?;
    let mapped_key = match theme_fill.trim() {
        "text1" => "dk1",
        "background1" => "lt1",
        "text2" => "dk2",
        "background2" => "lt2",
        "hyperlink" => "hlink",
        "followedHyperlink" => "folHlink",
        other => other,
    };
    let base = theme.colors.get(mapped_key)?;
    let tint = xml_attr(open_tag, "w:themeFillTint").or_else(|| xml_attr(open_tag, "w:themeTint"));
    let shade =
        xml_attr(open_tag, "w:themeFillShade").or_else(|| xml_attr(open_tag, "w:themeShade"));
    let resolved = apply_theme_tint_or_shade(base, tint.as_deref(), shade.as_deref());
    if resolved != "FFFFFF" && resolved != "000000" {
        Some(resolved)
    } else {
        None
    }
}

pub(super) fn resolve_font_from_open_tag(open_tag: &str, theme: &DocxThemeInfo) -> Option<String> {
    if let Some(explicit) = xml_attr(open_tag, "w:eastAsia")
        .or_else(|| xml_attr(open_tag, "w:ascii"))
        .or_else(|| xml_attr(open_tag, "w:hAnsi"))
    {
        if !explicit.trim().is_empty() {
            return Some(explicit.trim().to_string());
        }
    }
    if let Some(theme_key) = xml_attr(open_tag, "w:eastAsiaTheme")
        .or_else(|| xml_attr(open_tag, "w:asciiTheme"))
        .or_else(|| xml_attr(open_tag, "w:hAnsiTheme"))
    {
        let resolved = match theme_key.trim() {
            "majorEastAsia" => theme.major_ea.clone().or_else(|| theme.major_latin.clone()),
            "minorEastAsia" => theme.minor_ea.clone().or_else(|| theme.minor_latin.clone()),
            "majorHAnsi" | "majorAscii" | "majorBidi" => {
                theme.major_ea.clone().or_else(|| theme.major_latin.clone())
            }
            "minorHAnsi" | "minorAscii" | "minorBidi" => {
                theme.minor_ea.clone().or_else(|| theme.minor_latin.clone())
            }
            _ => None,
        };
        if let Some(f) = resolved {
            if !f.trim().is_empty() {
                return Some(f);
            }
        }
    }
    None
}

#[derive(Debug, Clone, Default)]
pub(super) struct DocxStyleDef {
    pub(super) keep_next: Option<bool>,
    pub(super) keep_lines: Option<bool>,
    pub(super) widow_control: Option<bool>,
    pub(super) page_break_before: Option<bool>,

    pub(super) style_id: String,
    pub(super) name: String,
    pub(super) based_on: Option<String>,
    pub(super) linked_style: Option<String>,
    pub(super) heading_level: Option<u8>,
    pub(super) is_title: bool,
    pub(super) is_subtitle: bool,
    pub(super) is_quote: bool,
    pub(super) is_code: bool,
    // 样式级段落与字符视觉属性（经过 basedOn / link 继承解析后）
    pub(super) align: Option<String>,
    pub(super) space_before_twips: Option<u32>,
    pub(super) space_after_twips: Option<u32>,
    pub(super) line_spacing_twips: Option<u32>,
    pub(super) line_rule: Option<String>,
    pub(super) indent_left_twips: Option<i32>,
    pub(super) indent_right_twips: Option<i32>,
    pub(super) indent_first_line_twips: Option<i32>,
    pub(super) shading_hex: Option<String>,
    pub(super) bold: Option<bool>,
    pub(super) italic: Option<bool>,
    pub(super) underline: Option<bool>,
    pub(super) strike: Option<bool>,
    pub(super) color: Option<String>,
    pub(super) font_size_half_pt: Option<u32>,
    pub(super) font_family: Option<String>,
    pub(super) highlight: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ListKind {
    Bullet,
    Ordered,
}

#[derive(Debug, Clone)]
pub(super) struct DocxRelationship {
    pub(super) id: String,
    pub(super) rel_type: String,
    pub(super) target: String,
    pub(super) target_mode: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub(super) struct DocxPackageContext {
    pub(super) chart_parts: BTreeMap<String, String>,
    pub(super) default_paragraph_style: DocxStyleDef,
    pub(super) theme: DocxThemeInfo,
    pub(super) styles: BTreeMap<String, DocxStyleDef>,
    pub(super) numbering_kind: BTreeMap<(String, u8), ListKind>,
    pub(super) numbering_presentation: BTreeMap<(String, u8), ListPresentation>,
    pub(super) default_bullet_num_id: String,
    pub(super) default_ordered_num_id: String,
    pub(super) relationships: BTreeMap<String, DocxRelationship>,
}

pub(super) fn detect_title_style(style_id: &str, style_name: &str) -> bool {
    for candidate in [style_id, style_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        if lower == "title"
            || lower == "doctitle"
            || lower == "document title"
            || lower == "标题"
            || lower == "文档标题"
        {
            return true;
        }
    }
    false
}

pub(super) fn detect_subtitle_style(style_id: &str, style_name: &str) -> bool {
    for candidate in [style_id, style_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        if lower == "subtitle" || lower == "docsubtitle" || lower == "副标题" {
            return true;
        }
    }
    false
}

fn parse_style_ppr_into(ppr_xml: &str, theme: &DocxThemeInfo, def: &mut DocxStyleDef) {
    for el in direct_child_elements(ppr_xml) {
        let open = el.open_tag(ppr_xml);
        match el.name.as_str() {
            "w:keepNext" => {
                def.keep_next = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:keepLines" => {
                def.keep_lines = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:widowControl" => {
                def.widow_control = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:pageBreakBefore" => {
                def.page_break_before = Some(
                    !xml_attr(open, "w:val")
                        .is_some_and(|v| v == "0" || v == "false" || v == "off"),
                )
            }
            "w:outlineLvl" => {
                if let Some(lvl) = xml_attr(open, "w:val").and_then(|v| v.parse::<u8>().ok()) {
                    if def.heading_level.is_none() && lvl < 6 {
                        def.heading_level = Some(lvl + 1);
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
                    if let Some(a) = mapped {
                        def.align = Some(a.to_string());
                    }
                }
            }
            "w:spacing" => {
                if let Some(before) = xml_attr(open, "w:before").and_then(|v| v.parse::<u32>().ok())
                {
                    def.space_before_twips = Some(before);
                }
                if let Some(after) = xml_attr(open, "w:after").and_then(|v| v.parse::<u32>().ok()) {
                    def.space_after_twips = Some(after);
                }
                if let Some(line) = xml_attr(open, "w:line").and_then(|v| v.parse::<u32>().ok()) {
                    if line > 0 {
                        def.line_spacing_twips = Some(line);
                    }
                }
                if let Some(rule) = xml_attr(open, "w:lineRule") {
                    def.line_rule = Some(rule);
                }
            }
            "w:ind" => {
                if let Some(left) = xml_attr(open, "w:left")
                    .or_else(|| xml_attr(open, "w:start"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_left_twips = Some(left);
                }
                if let Some(right) = xml_attr(open, "w:right")
                    .or_else(|| xml_attr(open, "w:end"))
                    .and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_right_twips = Some(right);
                }
                if let Some(fl) = xml_attr(open, "w:firstLine").and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_first_line_twips = Some(fl);
                } else if let Some(fl_chars) =
                    xml_attr(open, "w:firstLineChars").and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_first_line_twips = Some((fl_chars as f64 * 2.4).round() as i32);
                } else if let Some(hang) =
                    xml_attr(open, "w:hanging").and_then(|v| v.parse::<i32>().ok())
                {
                    def.indent_first_line_twips = Some(-hang);
                }
            }
            "w:shd" => {
                if let Some(fill) = resolve_shading_color_from_open_tag(open, theme) {
                    def.shading_hex = Some(fill);
                }
            }
            _ => {}
        }
    }
}

fn parse_style_rpr_into(rpr_xml: &str, theme: &DocxThemeInfo, def: &mut DocxStyleDef) {
    for el in direct_child_elements(rpr_xml) {
        let open = el.open_tag(rpr_xml);
        let val = xml_attr(open, "w:val");
        let is_off = val.as_deref().is_some_and(|v| {
            v == "0" || v.eq_ignore_ascii_case("false") || v.eq_ignore_ascii_case("none")
        });
        match el.name.as_str() {
            "w:b" => def.bold = Some(!is_off),
            "w:i" => def.italic = Some(!is_off),
            "w:u" => def.underline = Some(!is_off),
            "w:strike" | "w:dstrike" => def.strike = Some(!is_off),
            "w:color" => {
                if let Some(c) = resolve_color_from_open_tag(open, theme) {
                    def.color = Some(c);
                }
            }
            "w:sz" => {
                if let Some(sz) = val.and_then(|s| s.parse::<u32>().ok()) {
                    if sz > 0 {
                        def.font_size_half_pt = Some(sz);
                    }
                }
            }
            "w:rFonts" => {
                if let Some(ff) = resolve_font_from_open_tag(open, theme) {
                    def.font_family = Some(ff);
                }
            }
            "w:highlight" => {
                if let Some(v) = val {
                    if let Some(css_color) = highlight_name_to_css(&v) {
                        def.highlight = Some(css_color.to_string());
                    } else if let Some(hex) = normalize_hex_color(&v) {
                        def.highlight = Some(format!("#{hex}"));
                    }
                }
            }
            "w:shd" => {
                if let Some(shd_hex) = resolve_shading_color_from_open_tag(open, theme) {
                    if def.highlight.is_none() {
                        def.highlight = Some(format!("#{shd_hex}"));
                    }
                }
            }
            _ => {}
        }
    }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-002
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=stylesXmlAndDocxThemeInfo | out=resolvedDocxStyleDefinitions | consumer=parse_docx_bytes_to_raw_html_and_context
 */
pub(super) fn parse_styles_xml_with_theme(
    xml: &str,
    theme: &DocxThemeInfo,
) -> BTreeMap<String, DocxStyleDef> {
    let mut raw_map: BTreeMap<String, DocxStyleDef> = BTreeMap::new();
    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("styles"))
    else {
        return raw_map;
    };
    // 关键修复：必须对 root_inner 取切片，不能把外层 xml 传给子节点的 open_tag/inner_xml
    let styles_inner = root.inner_xml(xml);
    for el in direct_child_elements(styles_inner) {
        if el.name != "w:style" && !el.name.ends_with(":style") {
            continue;
        }
        let open = el.open_tag(styles_inner);
        let Some(style_id) = xml_attr(open, "w:styleId").or_else(|| xml_attr(open, "styleId"))
        else {
            continue;
        };
        let inner = el.inner_xml(styles_inner);
        let name = find_first_child(inner, "w:name")
            .and_then(|n| xml_attr(n.open_tag(inner), "w:val"))
            .unwrap_or_else(|| style_id.clone());
        let based_on =
            find_first_child(inner, "w:basedOn").and_then(|n| xml_attr(n.open_tag(inner), "w:val"));
        let linked_style =
            find_first_child(inner, "w:link").and_then(|n| xml_attr(n.open_tag(inner), "w:val"));

        let heading_level = detect_heading_level(&style_id, &name);
        let is_title = heading_level.is_none() && detect_title_style(&style_id, &name);
        let is_subtitle =
            heading_level.is_none() && !is_title && detect_subtitle_style(&style_id, &name);
        let lower_id = style_id.to_ascii_lowercase();
        let lower_name = name.to_ascii_lowercase();
        let is_quote =
            lower_id.contains("quote") || lower_name.contains("quote") || lower_name == "引用";
        let is_code = lower_id.contains("verbatim")
            || lower_id.contains("code")
            || lower_name.contains("verbatim")
            || lower_name.contains("source code");

        let mut def = DocxStyleDef {
            style_id: style_id.clone(),
            name,
            based_on,
            linked_style,
            heading_level,
            is_title,
            is_subtitle,
            is_quote,
            is_code,
            ..Default::default()
        };
        if let Some(ppr) = find_first_child(inner, "w:pPr") {
            parse_style_ppr_into(ppr.inner_xml(inner), theme, &mut def);
        }
        if let Some(rpr) = find_first_child(inner, "w:rPr") {
            parse_style_rpr_into(rpr.inner_xml(inner), theme, &mut def);
        }
        raw_map.insert(style_id, def);
    }

    // 解析 docDefaults 作为基底默认属性
    let mut doc_defaults = DocxStyleDef::default();
    if let Some(dd) = find_first_child(styles_inner, "w:docDefaults") {
        let dd_inner = dd.inner_xml(styles_inner);
        if let Some(rprd) = find_first_child(dd_inner, "w:rPrDefault") {
            if let Some(rpr) = find_first_child(rprd.inner_xml(dd_inner), "w:rPr") {
                parse_style_rpr_into(
                    rpr.inner_xml(rprd.inner_xml(dd_inner)),
                    theme,
                    &mut doc_defaults,
                );
            }
        }
        if let Some(pprd) = find_first_child(dd_inner, "w:pPrDefault") {
            if let Some(ppr) = find_first_child(pprd.inner_xml(dd_inner), "w:pPr") {
                parse_style_ppr_into(
                    ppr.inner_xml(pprd.inner_xml(dd_inner)),
                    theme,
                    &mut doc_defaults,
                );
            }
        }
    }

    // 解析 basedOn 与 link 链式继承（最多 8 层防环）
    let keys: Vec<String> = raw_map.keys().cloned().collect();
    let mut resolved_map = BTreeMap::new();
    for key in keys {
        let Some(mut cur) = raw_map.get(&key).cloned() else {
            continue;
        };
        // 1. 合并关联字符样式（w:link）的 rPr 属性（当前段落样式未显式指定时回退到 link 样式）
        if let Some(ref link_id) = cur.linked_style.clone() {
            if let Some(linked) = raw_map.get(link_id) {
                if cur.bold.is_none() {
                    cur.bold = linked.bold;
                }
                if cur.italic.is_none() {
                    cur.italic = linked.italic;
                }
                if cur.underline.is_none() {
                    cur.underline = linked.underline;
                }
                if cur.strike.is_none() {
                    cur.strike = linked.strike;
                }
                if cur.color.is_none() {
                    cur.color = linked.color.clone();
                }
                if cur.highlight.is_none() {
                    cur.highlight = linked.highlight.clone();
                }
                if cur.font_size_half_pt.is_none() {
                    cur.font_size_half_pt = linked.font_size_half_pt;
                }
                if cur.font_family.is_none() {
                    cur.font_family = linked.font_family.clone();
                }
            }
        }
        // 2. 沿 basedOn 链向上回退未定义属性
        let mut parent_id = cur.based_on.clone();
        let mut depth = 0usize;
        while let Some(pid) = parent_id {
            if depth >= 8 || pid == cur.style_id {
                break;
            }
            depth += 1;
            let Some(parent) = raw_map.get(&pid) else {
                break;
            };
            if cur.heading_level.is_none() && !cur.is_title && !cur.is_subtitle {
                cur.heading_level = parent.heading_level;
            }
            if !cur.is_title {
                cur.is_title = parent.is_title;
            }
            if !cur.is_subtitle {
                cur.is_subtitle = parent.is_subtitle;
            }
            if !cur.is_quote {
                cur.is_quote = parent.is_quote;
            }
            if !cur.is_code {
                cur.is_code = parent.is_code;
            }
            if cur.keep_next.is_none() {
                cur.keep_next = parent.keep_next;
            }
            if cur.keep_lines.is_none() {
                cur.keep_lines = parent.keep_lines;
            }
            if cur.widow_control.is_none() {
                cur.widow_control = parent.widow_control;
            }
            if cur.page_break_before.is_none() {
                cur.page_break_before = parent.page_break_before;
            }
            if cur.align.is_none() {
                cur.align = parent.align.clone();
            }
            if cur.space_before_twips.is_none() {
                cur.space_before_twips = parent.space_before_twips;
            }
            if cur.space_after_twips.is_none() {
                cur.space_after_twips = parent.space_after_twips;
            }
            if cur.line_spacing_twips.is_none() {
                cur.line_spacing_twips = parent.line_spacing_twips;
                cur.line_rule = parent.line_rule.clone();
            }
            if cur.indent_left_twips.is_none() {
                cur.indent_left_twips = parent.indent_left_twips;
            }
            if cur.indent_right_twips.is_none() {
                cur.indent_right_twips = parent.indent_right_twips;
            }
            if cur.indent_first_line_twips.is_none() {
                cur.indent_first_line_twips = parent.indent_first_line_twips;
            }
            if cur.shading_hex.is_none() {
                cur.shading_hex = parent.shading_hex.clone();
            }
            // ECMA-376 §17.7.3 Toggle 属性（w:b / w:i / w:strike）：
            // 子样式与父样式均显式开启（Some(true)）时触发布尔翻转（XOR -> false）；
            // 子样式未声明（None）时继承父样式；子样式显式关闭（Some(false)）时保持 false。
            cur.bold = match (cur.bold, parent.bold) {
                (None, p) => p,
                (Some(true), Some(true)) => Some(false),
                (Some(c), _) => Some(c),
            };
            cur.italic = match (cur.italic, parent.italic) {
                (None, p) => p,
                (Some(true), Some(true)) => Some(false),
                (Some(c), _) => Some(c),
            };
            if cur.underline.is_none() {
                cur.underline = parent.underline;
            }
            cur.strike = match (cur.strike, parent.strike) {
                (None, p) => p,
                (Some(true), Some(true)) => Some(false),
                (Some(c), _) => Some(c),
            };
            if cur.color.is_none() {
                cur.color = parent.color.clone();
            }
            if cur.highlight.is_none() {
                cur.highlight = parent.highlight.clone();
            }
            if cur.font_size_half_pt.is_none() {
                cur.font_size_half_pt = parent.font_size_half_pt;
            }
            if cur.font_family.is_none() {
                cur.font_family = parent.font_family.clone();
            }
            parent_id = parent.based_on.clone();
        }
        if cur.style_id.eq_ignore_ascii_case("Normal") || cur.name.eq_ignore_ascii_case("Normal") {
            if cur.font_family.is_none() {
                cur.font_family = doc_defaults.font_family.clone();
            }
            if cur.font_size_half_pt.is_none() {
                cur.font_size_half_pt = doc_defaults.font_size_half_pt;
            }
        }
        resolved_map.insert(key, cur);
    }
    resolved_map
}

pub(super) fn detect_heading_level(style_id: &str, style_name: &str) -> Option<u8> {
    for candidate in [style_id, style_name] {
        let lower = candidate.trim().to_ascii_lowercase();
        for lvl in 1..=6u8 {
            if lower == format!("heading{lvl}")
                || lower == format!("heading {lvl}")
                || lower == format!("标题 {lvl}")
                || lower == format!("标题{lvl}")
            {
                return Some(lvl);
            }
        }
    }
    None
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-004
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=numberingXml | out=numberingKindsAndDefaultListIds | consumer=parse_docx_bytes_to_raw_html_and_context
 */
#[derive(Debug, Clone, Default)]
pub(super) struct ListPresentation {
    pub(super) list_type: Option<&'static str>,
    pub(super) start: Option<i32>,
}

pub(super) fn parse_numbering_xml(
    xml: &str,
) -> (
    BTreeMap<(String, u8), ListKind>,
    String,
    String,
    BTreeMap<(String, u8), ListPresentation>,
) {
    let mut abstract_levels: BTreeMap<(String, u8), ListKind> = BTreeMap::new();
    let mut abstract_presentation = BTreeMap::new();
    let mut presentation = BTreeMap::new();
    let mut num_to_abstract: BTreeMap<String, String> = BTreeMap::new();
    let mut kind_map: BTreeMap<(String, u8), ListKind> = BTreeMap::new();
    let mut bullet_num_id = None;
    let mut ordered_num_id = None;

    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("numbering"))
    else {
        return (kind_map, "1".to_string(), "2".to_string(), presentation);
    };
    let root_inner = root.inner_xml(xml);

    for el in direct_child_elements(root_inner) {
        if el.name == "w:abstractNum" {
            let Some(abs_id) = xml_attr(el.open_tag(root_inner), "w:abstractNumId") else {
                continue;
            };
            let abs_inner = el.inner_xml(root_inner);
            for child in direct_child_elements(abs_inner) {
                if child.name == "w:lvl" {
                    let ilvl = xml_attr(child.open_tag(abs_inner), "w:ilvl")
                        .and_then(|v| v.parse::<u8>().ok())
                        .unwrap_or(0);
                    let lvl_inner = child.inner_xml(abs_inner);
                    let num_fmt = find_first_child(lvl_inner, "w:numFmt")
                        .and_then(|nf| xml_attr(nf.open_tag(lvl_inner), "w:val"))
                        .unwrap_or_else(|| "bullet".to_string());
                    let kind = if num_fmt.eq_ignore_ascii_case("bullet")
                        || num_fmt.eq_ignore_ascii_case("none")
                    {
                        ListKind::Bullet
                    } else {
                        ListKind::Ordered
                    };
                    abstract_levels.insert((abs_id.clone(), ilvl), kind);
                    let list_type = match num_fmt.as_str() {
                        "lowerLetter" => Some("a"),
                        "upperLetter" => Some("A"),
                        "lowerRoman" => Some("i"),
                        "upperRoman" => Some("I"),
                        _ => None,
                    };
                    let start = find_first_child(lvl_inner, "w:start")
                        .and_then(|node| xml_attr(node.open_tag(lvl_inner), "w:val"))
                        .and_then(|value| value.parse::<i32>().ok());
                    abstract_presentation.insert(
                        (abs_id.clone(), ilvl),
                        ListPresentation { list_type, start },
                    );
                }
            }
        } else if el.name == "w:num" {
            let Some(num_id) = xml_attr(el.open_tag(root_inner), "w:numId") else {
                continue;
            };
            let num_inner = el.inner_xml(root_inner);
            if let Some(abs_el) = find_first_child(num_inner, "w:abstractNumId") {
                if let Some(abs_id) = xml_attr(abs_el.open_tag(num_inner), "w:val") {
                    num_to_abstract.insert(num_id, abs_id);
                }
            }
        }
    }

    for (num_id, abs_id) in &num_to_abstract {
        for ilvl in 0..=8u8 {
            let kind = abstract_levels
                .get(&(abs_id.clone(), ilvl))
                .or_else(|| abstract_levels.get(&(abs_id.clone(), 0)))
                .copied()
                .unwrap_or(ListKind::Bullet);
            if ilvl == 0 {
                match kind {
                    ListKind::Bullet if bullet_num_id.is_none() => {
                        bullet_num_id = Some(num_id.clone())
                    }
                    ListKind::Ordered if ordered_num_id.is_none() => {
                        ordered_num_id = Some(num_id.clone())
                    }
                    _ => {}
                }
            }
            kind_map.insert((num_id.clone(), ilvl), kind);
            if let Some(format) = abstract_presentation.get(&(abs_id.clone(), ilvl)) {
                presentation.insert((num_id.clone(), ilvl), format.clone());
            }
        }
    }

    (
        kind_map,
        bullet_num_id.unwrap_or_else(|| "1".to_string()),
        ordered_num_id.unwrap_or_else(|| "2".to_string()),
        presentation,
    )
}

pub(super) fn parse_rels_xml(xml: &str) -> BTreeMap<String, DocxRelationship> {
    let mut map = BTreeMap::new();
    let Some(root) = direct_child_elements(xml)
        .into_iter()
        .find(|e| e.name.ends_with("Relationships"))
    else {
        return map;
    };
    let root_inner = root.inner_xml(xml);

    for el in direct_child_elements(root_inner) {
        if !el.name.ends_with("Relationship") {
            continue;
        }
        let open = el.open_tag(root_inner);
        let Some(id) = xml_attr(open, "Id") else {
            continue;
        };
        let Some(target) = xml_attr(open, "Target") else {
            continue;
        };
        let rel_type = xml_attr(open, "Type").unwrap_or_default();
        let target_mode = xml_attr(open, "TargetMode");
        map.insert(
            id.clone(),
            DocxRelationship {
                id,
                rel_type,
                target,
                target_mode,
            },
        );
    }
    map
}

/// Resolve the document default independently of an explicitly styled paragraph.
pub(super) fn default_paragraph_style(
    xml: &str,
    theme: &DocxThemeInfo,
    styles: &BTreeMap<String, DocxStyleDef>,
) -> DocxStyleDef {
    let mut defaults = DocxStyleDef::default();
    if let Some(root) = direct_child_elements(xml).into_iter().next() {
        let inner = root.inner_xml(xml);
        if let Some(doc) = find_first_child(inner, "w:docDefaults") {
            let props = doc.inner_xml(inner);
            for (container, tag) in [("w:pPrDefault", "w:pPr"), ("w:rPrDefault", "w:rPr")] {
                if let Some(c) = find_first_child(props, container) {
                    let body = c.inner_xml(props);
                    if let Some(p) = find_first_child(body, tag) {
                        if tag == "w:pPr" {
                            parse_style_ppr_into(p.inner_xml(body), theme, &mut defaults)
                        } else {
                            parse_style_rpr_into(p.inner_xml(body), theme, &mut defaults)
                        }
                    }
                }
            }
        }
        let id = direct_child_elements(inner)
            .into_iter()
            .filter(|e| e.name == "w:style")
            .find(|e| {
                xml_attr(e.open_tag(inner), "w:type").as_deref() == Some("paragraph")
                    && xml_attr(e.open_tag(inner), "w:default").as_deref() == Some("1")
            })
            .and_then(|e| xml_attr(e.open_tag(inner), "w:styleId"))
            .unwrap_or_else(|| "Normal".into());
        if let Some(style) = styles.get(&id).or_else(|| styles.get("a")) {
            macro_rules! overlay {($($field:ident),*)=>{$(if style.$field.is_some(){defaults.$field=style.$field.clone();})*};}
            overlay!(
                font_family,
                font_size_half_pt,
                color,
                bold,
                italic,
                line_spacing_twips,
                line_rule,
                space_before_twips,
                space_after_twips
            );
        }
    }
    defaults
}
