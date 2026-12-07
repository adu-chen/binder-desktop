//! DOC-CONVERT · 标准 XLSX 样式表（`xl/styles.xml`）与工作表列宽/行高解析器（BR-DOC-DATA-004 / 不变式 8）
//!
//! 从原生 `xl/styles.xml` 派生 `cellXfs[s]` 对应的展示样式（字体/字号/粗斜体/字色/填充色/边框/对齐/自动换行/数字格式），
//! 并解析工作表 `<cols>` 列宽与 `<row ht>` 行高，供 `SheetEditor` 与 `TablePreview` 共享高保真视觉呈现。

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 单个 `cellXfs[style_index]` 的派生展示样式。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxStyleDef {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub strike: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bg_color: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub border_top: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub border_right: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub border_bottom: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub border_left: bool,
    /// OOXML 13 种边框线型（thin/medium/thick/double/dashed/dotted/hair/mediumDashed/dashDot/mediumDashDot/dashDotDot/mediumDashDotDot/slantDashDot）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_top_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_right_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_bottom_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_left_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub h_align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub v_align: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wrap_text: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_rotation: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_fmt_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_fmt: Option<String>,
}

fn local_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(idx) => &raw[idx + 1..],
        None => raw,
    }
}

/// 将 OOXML ARGB/RGB（如 `"FF1F4E79"` 或 `"1F4E79"`）归一化为 CSS `#RRGGBB`。
fn normalize_ooxml_rgb(raw: &str) -> Option<String> {
    let hex = raw.trim().trim_start_matches('#');
    if hex.len() == 8 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        // 忽略全透明 00xxxxxx
        if &hex[..2] == "00" {
            return None;
        }
        return Some(format!("#{}", &hex[2..]));
    }
    if hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(format!("#{hex}"));
    }
    None
}

/// Office 默认主题调色板（工作簿无 `xl/theme/theme1.xml` 时的兜底），
/// 槽位顺序与 OOXML `theme` 属性编号严格一致：
/// `0=lt1 1=dk1 2=lt2 3=dk2 4..9=accent1..6 10=hlink 11=folHlink`。
pub const DEFAULT_THEME_PALETTE: [&str; 12] = [
    "#FFFFFF", "#1F2937", "#E7E6E6", "#44546A", "#4472C4", "#ED7D31", "#A5A5A5", "#FFC000",
    "#5B9BD5", "#70AD47", "#0563C1", "#954F72",
];

/// `xl/theme/theme1.xml` 解析出的 DrawingML 主题调色板（`a:clrScheme` 12 槽位）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxThemePalette {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// 12 个槽位的 `#RRGGBB`；缺失槽位为空串（回退 `DEFAULT_THEME_PALETTE`）。
    #[serde(default)]
    pub colors: Vec<String>,
}

impl XlsxThemePalette {
    /// 取指定主题索引的具体颜色（缺失或非法返回 `None`，由调用方回退默认调色板）。
    pub fn color(&self, theme: u32) -> Option<&str> {
        self.colors
            .get(theme as usize)
            .map(String::as_str)
            .filter(|value| value.len() == 7 && value.starts_with('#'))
    }
}

fn theme_slot_index(name: &[u8]) -> Option<usize> {
    Some(match name {
        b"lt1" => 0,
        b"dk1" => 1,
        b"lt2" => 2,
        b"dk2" => 3,
        b"accent1" => 4,
        b"accent2" => 5,
        b"accent3" => 6,
        b"accent4" => 7,
        b"accent5" => 8,
        b"accent6" => 9,
        b"hlink" => 10,
        b"folHlink" => 11,
        _ => return None,
    })
}

fn attr_value(e: &quick_xml::events::BytesStart<'_>, key: &[u8]) -> Option<String> {
    e.attributes()
        .flatten()
        .find(|attr| local_name(attr.key.as_ref()) == key)
        .and_then(|attr| attr.unescape_value().ok().map(|v| v.into_owned()))
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=XlsxThemePartXml | out=DrawingMlThemePalette12Slots | effect=none | does_not=rewriteThemeOrDefaultMissingSlotsSilently
 */
/// 解析 `xl/theme/theme1.xml` 的 `a:clrScheme` 为 12 槽位调色板（`a:srgbClr@val` 优先，`a:sysClr@lastClr` 兜底）。
pub fn parse_theme_palette(theme_xml: &[u8]) -> Option<XlsxThemePalette> {
    fn apply_element(
        e: &quick_xml::events::BytesStart<'_>,
        in_scheme: &mut bool,
        current: &mut Option<usize>,
        slots: &mut [Option<String>],
        scheme_name: &mut Option<String>,
    ) {
        let qn = e.name();
        let local = local_name(qn.as_ref());
        if local == b"clrScheme" {
            *in_scheme = true;
            *scheme_name = attr_value(e, b"name");
            *current = None;
            return;
        }
        if !*in_scheme {
            return;
        }
        if let Some(idx) = theme_slot_index(local) {
            *current = Some(idx);
            return;
        }
        if local == b"srgbClr" || local == b"sysClr" {
            let Some(idx) = *current else { return };
            let raw = if local == b"srgbClr" {
                attr_value(e, b"val")
            } else {
                attr_value(e, b"lastClr")
            };
            if let Some(hex) = raw.as_deref().and_then(normalize_ooxml_rgb) {
                slots[idx] = Some(hex);
            }
        }
    }

    let mut reader = Reader::from_reader(theme_xml);
    reader.trim_text(false);
    let mut slots: Vec<Option<String>> = vec![None; 12];
    let mut in_scheme = false;
    let mut current: Option<usize> = None;
    let mut scheme_name: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                apply_element(&e, &mut in_scheme, &mut current, &mut slots, &mut scheme_name)
            }
            Ok(Event::Empty(e)) => {
                apply_element(&e, &mut in_scheme, &mut current, &mut slots, &mut scheme_name)
            }
            Ok(Event::End(e)) => {
                if !in_scheme {
                    continue;
                }
                let qn = e.name();
                let local = local_name(qn.as_ref());
                if local == b"clrScheme" {
                    in_scheme = false;
                    current = None;
                } else if theme_slot_index(local).is_some() {
                    current = None;
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => return None,
            _ => {}
        }
    }

    if slots.iter().all(Option::is_none) {
        return None;
    }
    Some(XlsxThemePalette {
        name: scheme_name,
        colors: slots.into_iter().map(|c| c.unwrap_or_default()).collect(),
    })
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-304
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=ThemeColorIndexAndTintFactor | out=ConcreteRgbHexString | effect=none | does_not=mutatePaletteOrClampInvalidIndex
 */
/// 把 `<color theme="N" tint="±x"/>` 解析为具体 `#RRGGBB`（ECMA-376 `tint` 为 double：
/// `>0` 向白插值 `c + (255-c)*t`，`<0` 向黑插值 `c*(1+t)`）。
pub fn resolve_theme_color(
    palette: Option<&XlsxThemePalette>,
    theme: u32,
    tint: Option<f64>,
) -> Option<String> {
    let base = palette
        .and_then(|p| p.color(theme))
        .map(str::to_string)
        .or_else(|| DEFAULT_THEME_PALETTE.get(theme as usize).map(|s| s.to_string()))?;
    let hex = base.trim_start_matches('#');
    if hex.len() != 6 {
        return None;
    }
    let mut rgb = [0f64; 3];
    for (i, channel) in rgb.iter_mut().enumerate() {
        *channel = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()? as f64;
    }
    if let Some(tint) = tint {
        let t = tint.clamp(-1.0, 1.0);
        for channel in rgb.iter_mut() {
            let next = if t >= 0.0 {
                *channel + (255.0 - *channel) * t
            } else {
                *channel * (1.0 + t)
            };
            *channel = next.clamp(0.0, 255.0).round();
        }
    }
    Some(format!(
        "#{:02X}{:02X}{:02X}",
        rgb[0] as u8, rgb[1] as u8, rgb[2] as u8
    ))
}

fn extract_color_from_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    palette: Option<&XlsxThemePalette>,
) -> Option<String> {
    let mut rgb = None;
    let mut theme = None;
    let mut tint = None;
    for attr in e.attributes().flatten() {
        match local_name(attr.key.as_ref()) {
            b"rgb" => {
                if let Ok(v) = attr.unescape_value() {
                    rgb = normalize_ooxml_rgb(&v);
                }
            }
            b"theme" => {
                if let Ok(v) = attr.unescape_value() {
                    theme = v.parse::<u32>().ok();
                }
            }
            b"tint" => {
                if let Ok(v) = attr.unescape_value() {
                    tint = v.trim().parse::<f64>().ok();
                }
            }
            _ => {}
        }
    }
    rgb.or_else(|| theme.and_then(|idx| resolve_theme_color(palette, idx, tint)))
}

#[derive(Default, Clone)]
struct FontDef {
    family: Option<String>,
    size: Option<f64>,
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    color: Option<String>,
}

#[derive(Default, Clone)]
struct BorderDef {
    top: Option<String>,
    right: Option<String>,
    bottom: Option<String>,
    left: Option<String>,
    color: Option<String>,
}

/// 解析 `xl/styles.xml` 返回按 `styleIndex`（0-based `cellXfs` 索引）排列的展示样式表
/// （无主题调色板时按 Office 默认调色板解析 `<color theme="N"/>`）。
pub fn parse_styles_xml(xml: &[u8]) -> Vec<XlsxStyleDef> {
    parse_styles_xml_with_theme(xml, None)
}

/// 带上工作簿主题调色板解析样式表：`<color theme="N" tint="±x"/>` 解析为具体 `#RRGGBB`。
pub fn parse_styles_xml_with_theme(
    xml: &[u8],
    theme_palette: Option<&XlsxThemePalette>,
) -> Vec<XlsxStyleDef> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);

    let mut num_fmts: HashMap<u32, String> = HashMap::new();
    let mut fonts: Vec<FontDef> = Vec::new();
    let mut fills: Vec<Option<String>> = Vec::new();
    let mut borders: Vec<BorderDef> = Vec::new();
    let mut styles: Vec<XlsxStyleDef> = Vec::new();

    #[derive(PartialEq, Eq)]
    enum Section {
        None,
        Fonts,
        Fills,
        Borders,
        CellXfs,
    }
    let mut section = Section::None;
    let mut cur_font: Option<FontDef> = None;
    let mut cur_fill_pattern: Option<String> = None;
    let mut cur_fill_color: Option<String> = None;
    let mut cur_border: Option<BorderDef> = None;
    let mut cur_xf: Option<XlsxStyleDef> = None;

    let apply_xf_attrs = |xf: &mut XlsxStyleDef,
                          e: &quick_xml::events::BytesStart<'_>,
                          fonts: &[FontDef],
                          fills: &[Option<String>],
                          borders: &[BorderDef],
                          num_fmts: &HashMap<u32, String>| {
        for attr in e.attributes().flatten() {
            let Ok(v) = attr.unescape_value() else {
                continue;
            };
            match attr.key.as_ref() {
                b"fontId" => {
                    if let Ok(idx) = v.parse::<usize>() {
                        if let Some(f) = fonts.get(idx) {
                            xf.font_family = f.family.clone();
                            xf.font_size = f.size;
                            xf.bold = f.bold;
                            xf.italic = f.italic;
                            xf.underline = f.underline;
                            xf.strike = f.strike;
                            xf.text_color = f.color.clone();
                        }
                    }
                }
                b"fillId" => {
                    if let Ok(idx) = v.parse::<usize>() {
                        if let Some(bg) = fills.get(idx) {
                            xf.bg_color = bg.clone();
                        }
                    }
                }
                b"borderId" => {
                    if let Ok(idx) = v.parse::<usize>() {
                        if let Some(b) = borders.get(idx) {
                            xf.border_top = b.top.is_some();
                            xf.border_right = b.right.is_some();
                            xf.border_bottom = b.bottom.is_some();
                            xf.border_left = b.left.is_some();
                            xf.border_top_style = b.top.clone();
                            xf.border_right_style = b.right.clone();
                            xf.border_bottom_style = b.bottom.clone();
                            xf.border_left_style = b.left.clone();
                            xf.border_color = b.color.clone();
                        }
                    }
                }
                b"numFmtId" => {
                    if let Ok(id) = v.parse::<u32>() {
                        xf.num_fmt_id = Some(id);
                        if let Some(code) = num_fmts.get(&id) {
                            xf.num_fmt = Some(code.clone());
                        }
                    }
                }
                _ => {}
            }
        }
    };

    let apply_alignment = |xf: &mut XlsxStyleDef, e: &quick_xml::events::BytesStart<'_>| {
        for attr in e.attributes().flatten() {
            let Ok(v) = attr.unescape_value() else {
                continue;
            };
            match attr.key.as_ref() {
                b"horizontal" => xf.h_align = Some(v.into_owned()),
                b"vertical" => xf.v_align = Some(v.into_owned()),
                b"wrapText" => xf.wrap_text = v == "1" || v.eq_ignore_ascii_case("true"),
                b"indent" => {
                    if let Ok(n) = v.parse::<u32>() {
                        if n > 0 {
                            xf.indent = Some(n);
                        }
                    }
                }
                b"textRotation" => {
                    if let Ok(deg) = v.parse::<i32>() {
                        if deg != 0 {
                            xf.text_rotation = Some(deg);
                        }
                    }
                }
                _ => {}
            }
        }
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                match ln {
                    b"fonts" => section = Section::Fonts,
                    b"fills" => section = Section::Fills,
                    b"borders" => section = Section::Borders,
                    b"cellXfs" => section = Section::CellXfs,
                    b"font" if section == Section::Fonts => cur_font = Some(FontDef::default()),
                    b"fill" if section == Section::Fills => {
                        cur_fill_pattern = None;
                        cur_fill_color = None;
                    }
                    b"patternFill" if section == Section::Fills => {
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"patternType" {
                                cur_fill_pattern = attr.unescape_value().ok().map(|v| v.into_owned());
                            }
                        }
                    }
                    b"border" if section == Section::Borders => {
                        cur_border = Some(BorderDef::default())
                    }
                    b"left" | b"right" | b"top" | b"bottom" if cur_border.is_some() => {
                        let style_val = e.attributes().flatten().find_map(|a| {
                            if a.key.as_ref() == b"style" {
                                a.unescape_value()
                                    .ok()
                                    .map(|v| v.into_owned())
                                    .filter(|v| !v.is_empty() && v != "none")
                            } else {
                                None
                            }
                        });
                        if let Some(st_name) = style_val {
                            if let Some(b) = cur_border.as_mut() {
                                match ln {
                                    b"left" => b.left = Some(st_name),
                                    b"right" => b.right = Some(st_name),
                                    b"top" => b.top = Some(st_name),
                                    b"bottom" => b.bottom = Some(st_name),
                                    _ => {}
                                }
                            }
                        }
                    }
                    b"color" if cur_border.is_some() => {
                        if let Some(b) = cur_border.as_mut() {
                            if b.color.is_none() {
                                b.color = extract_color_from_attrs(&e, theme_palette);
                            }
                        }
                    }
                    b"xf" if section == Section::CellXfs => {
                        let mut xf = XlsxStyleDef::default();
                        apply_xf_attrs(&mut xf, &e, &fonts, &fills, &borders, &num_fmts);
                        cur_xf = Some(xf);
                    }
                    b"alignment" if cur_xf.is_some() => {
                        if let Some(xf) = cur_xf.as_mut() {
                            apply_alignment(xf, &e);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                match ln {
                    b"numFmt" => {
                        let mut id = None;
                        let mut code = None;
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"numFmtId" => {
                                    id = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok())
                                }
                                b"formatCode" => {
                                    code = attr.unescape_value().ok().map(|v| v.into_owned())
                                }
                                _ => {}
                            }
                        }
                        if let (Some(id), Some(code)) = (id, code) {
                            num_fmts.insert(id, code);
                        }
                    }
                    b"b" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            f.bold = true;
                        }
                    }
                    b"i" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            f.italic = true;
                        }
                    }
                    b"u" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            f.underline = true;
                        }
                    }
                    b"strike" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            f.strike = true;
                        }
                    }
                    b"sz" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"val" {
                                    f.size = attr.unescape_value().ok().and_then(|v| v.parse::<f64>().ok());
                                }
                            }
                        }
                    }
                    b"name" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            for attr in e.attributes().flatten() {
                                if attr.key.as_ref() == b"val" {
                                    f.family = attr.unescape_value().ok().map(|v| v.into_owned());
                                }
                            }
                        }
                    }
                    b"color" if cur_font.is_some() => {
                        if let Some(f) = cur_font.as_mut() {
                            f.color = extract_color_from_attrs(&e, theme_palette);
                        }
                    }
                    b"fgColor" if section == Section::Fills => {
                        cur_fill_color = extract_color_from_attrs(&e, theme_palette);
                    }
                    b"patternFill" if section == Section::Fills => {
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"patternType" {
                                cur_fill_pattern = attr.unescape_value().ok().map(|v| v.into_owned());
                            }
                        }
                    }
                    b"left" | b"right" | b"top" | b"bottom" if cur_border.is_some() => {
                        let style_val = e.attributes().flatten().find_map(|a| {
                            if a.key.as_ref() == b"style" {
                                a.unescape_value()
                                    .ok()
                                    .map(|v| v.into_owned())
                                    .filter(|v| !v.is_empty() && v != "none")
                            } else {
                                None
                            }
                        });
                        if let Some(st_name) = style_val {
                            if let Some(b) = cur_border.as_mut() {
                                match ln {
                                    b"left" => b.left = Some(st_name),
                                    b"right" => b.right = Some(st_name),
                                    b"top" => b.top = Some(st_name),
                                    b"bottom" => b.bottom = Some(st_name),
                                    _ => {}
                                }
                            }
                        }
                    }
                    b"color" if cur_border.is_some() => {
                        if let Some(b) = cur_border.as_mut() {
                            if b.color.is_none() {
                                b.color = extract_color_from_attrs(&e, theme_palette);
                            }
                        }
                    }
                    b"xf" if section == Section::CellXfs => {
                        let mut xf = XlsxStyleDef::default();
                        apply_xf_attrs(&mut xf, &e, &fonts, &fills, &borders, &num_fmts);
                        styles.push(xf);
                    }
                    b"alignment" if cur_xf.is_some() => {
                        if let Some(xf) = cur_xf.as_mut() {
                            apply_alignment(xf, &e);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                match ln {
                    b"fonts" | b"fills" | b"borders" | b"cellXfs" => section = Section::None,
                    b"font" if section == Section::Fonts => {
                        if let Some(f) = cur_font.take() {
                            fonts.push(f);
                        }
                    }
                    b"fill" if section == Section::Fills => {
                        let is_solid = cur_fill_pattern
                            .as_deref()
                            .map(|p| p.eq_ignore_ascii_case("solid"))
                            .unwrap_or(false);
                        fills.push(if is_solid { cur_fill_color.take() } else { None });
                    }
                    b"border" if section == Section::Borders => {
                        if let Some(b) = cur_border.take() {
                            borders.push(b);
                        }
                    }
                    b"xf" if section == Section::CellXfs => {
                        if let Some(xf) = cur_xf.take() {
                            styles.push(xf);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    styles
}

/// 从工作表 XML 解析列宽（0-based col -> Excel 字符宽）与自定义行高（0-based row -> pt）。
pub fn parse_sheet_dimensions_layout(xml: &[u8]) -> (HashMap<u32, f64>, HashMap<u32, f64>) {
    let mut col_widths = HashMap::new();
    let mut row_heights = HashMap::new();
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);

    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if ln == b"col" {
                    let mut min_c = None;
                    let mut max_c = None;
                    let mut width = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"min" => {
                                min_c = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok())
                            }
                            b"max" => {
                                max_c = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok())
                            }
                            b"width" => {
                                width = attr.unescape_value().ok().and_then(|v| v.parse::<f64>().ok())
                            }
                            _ => {}
                        }
                    }
                    if let (Some(c0), Some(c1), Some(w)) = (min_c, max_c, width) {
                        if c0 >= 1 && w > 0.0 && w.is_finite() {
                            // 上限最多展开前 256 列避免恶意全表 col 范围膨胀
                            let hi = c1.min(256);
                            for c in c0..=hi {
                                col_widths.insert(c - 1, w);
                            }
                        }
                    }
                } else if ln == b"row" {
                    let mut r1 = None;
                    let mut ht = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"r" => {
                                r1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok())
                            }
                            b"ht" => {
                                ht = attr.unescape_value().ok().and_then(|v| v.parse::<f64>().ok())
                            }
                            _ => {}
                        }
                    }
                    if let (Some(r), Some(h)) = (r1, ht) {
                        if r >= 1 && h > 0.0 && h.is_finite() {
                            row_heights.insert(r - 1, h);
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    (col_widths, row_heights)
}

/// 从工作表 XML 的 `<sheetViews><sheetView><pane .../></sheetView></sheetViews>` 解析冻结行列数 `(freeze_row, freeze_col)`。
pub fn parse_sheet_freeze_panes(xml: &[u8]) -> (u32, u32) {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut freeze_row = 0u32;
    let mut freeze_col = 0u32;
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                let qn = e.name();
                if local_name(qn.as_ref()) == b"pane" {
                    let mut x_split = 0u32;
                    let mut y_split = 0u32;
                    let mut is_frozen = false;
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"xSplit" => {
                                x_split = attr
                                    .unescape_value()
                                    .ok()
                                    .and_then(|v| v.parse::<f64>().ok())
                                    .map(|v| v.max(0.0).round() as u32)
                                    .unwrap_or(0);
                            }
                            b"ySplit" => {
                                y_split = attr
                                    .unescape_value()
                                    .ok()
                                    .and_then(|v| v.parse::<f64>().ok())
                                    .map(|v| v.max(0.0).round() as u32)
                                    .unwrap_or(0);
                            }
                            b"state" => {
                                if let Ok(v) = attr.unescape_value() {
                                    is_frozen = v == "frozen" || v == "frozenSplit";
                                }
                            }
                            _ => {}
                        }
                    }
                    if is_frozen || x_split > 0 || y_split > 0 {
                        freeze_row = y_split;
                        freeze_col = x_split;
                        break;
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    (freeze_row, freeze_col)
}

/// 工作表数据验证下拉列表定义（对应 OOXML `<dataValidation type="list" sqref="..."><formula1>"a,b,c"</formula1></dataValidation>`）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxDataValidationDef {
    pub sqref: String,
    pub options: Vec<String>,
}

/// 工作表条件格式定义（对应 OOXML `<conditionalFormatting sqref="..."><cfRule ...>`）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxConditionalFormatDef {
    pub sqref: String,
    /// `"data_bar"` | `"color_scale"` | `"highlight_gt"` | `"highlight_lt"`
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub low_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mid_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub high_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub threshold: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bg_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_color: Option<String>,
}

fn default_chart_true() -> bool {
    true
}

/// 工作表原生图表定义（对应 OOXML `xl/charts/chartN.xml` + `xl/drawings/drawingM.xml`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxChartDef {
    pub id: String,
    /// `"bar"` | `"hbar"` | `"line"` | `"area"` | `"pie"` | `"doughnut"` | `"scatter"`
    pub kind: String,
    pub title: String,
    /// A1 区域引用（如 `"B2:E5"`）
    pub range_ref: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default = "default_chart_true")]
    pub show_legend: bool,
    #[serde(default)]
    pub show_data_labels: bool,
    #[serde(default = "default_chart_true")]
    pub show_gridlines: bool,
    #[serde(default)]
    pub transpose: bool,
    #[serde(default)]
    pub palette_idx: u32,
    /// 外部复杂图表（雷达/组合/曲面等）只读展示，保存时原 XML 原样保留。
    #[serde(default)]
    pub read_only: bool,
    /// 非 Binder 托管的外部原生图表：渲染但禁止编辑/落盘，保存时原样保留。
    #[serde(default)]
    pub external: bool,
    /// 系列名称（外部图表解析；Binder 图表可为空）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub series_names: Vec<String>,
}

/// 数据透视表只读元数据（来自 `xl/pivotTables/pivotTableN.xml`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxPivotTableMeta {
    pub name: String,
    pub location_ref: String,
    #[serde(default)]
    pub row_field_count: u32,
    #[serde(default)]
    pub col_field_count: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub value_fields: Vec<String>,
}

/// 从工作表 XML 解析的扩展元数据：隐藏行列、标签颜色、自动筛选范围、数据验证下拉、条件格式。
#[derive(Debug, Clone, Default)]
pub struct XlsxSheetExtras {
    pub hidden_rows: Vec<u32>,
    pub hidden_cols: Vec<u32>,
    pub tab_color: Option<String>,
    pub auto_filter_ref: Option<String>,
    pub data_validations: Vec<XlsxDataValidationDef>,
    pub conditional_formats: Vec<XlsxConditionalFormatDef>,
    /// 全部 `<dataValidation ...>` 原始 XML（读取阶段透传；写回侧据此保留未建模的非 list 规则）。
    pub raw_data_validations: Vec<String>,
    /// 全部 `<conditionalFormatting ...>` 原始 XML（读取阶段透传；写回侧据此保留 iconSet/expression 等未建模规则）。
    pub raw_conditional_formats: Vec<String>,
}

/// 单次遍历收集未建模规则原始片段：`(dataValidation 列表, conditionalFormatting 列表)`。
fn collect_raw_fragments(xml: &[u8]) -> (Vec<String>, Vec<String>) {
    let mut dv_out = Vec::new();
    let mut cf_out = Vec::new();
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut dv_start: Option<usize> = None;
    let mut cf_start: Option<usize> = None;
    loop {
        let pos = reader.buffer_position();
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                match local_name(e.name().as_ref()) {
                    b"dataValidation" if dv_start.is_none() => dv_start = Some(pos),
                    b"conditionalFormatting" if cf_start.is_none() => cf_start = Some(pos),
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let end = reader.buffer_position();
                match local_name(e.name().as_ref()) {
                    b"dataValidation" if pos < end && end <= xml.len() => {
                        dv_out.push(String::from_utf8_lossy(&xml[pos..end]).into_owned());
                    }
                    b"conditionalFormatting" if pos < end && end <= xml.len() => {
                        cf_out.push(String::from_utf8_lossy(&xml[pos..end]).into_owned());
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let end = reader.buffer_position();
                match local_name(e.name().as_ref()) {
                    b"dataValidation" => {
                        if let Some(begin) = dv_start.take() {
                            if begin < end && end <= xml.len() {
                                dv_out.push(String::from_utf8_lossy(&xml[begin..end]).into_owned());
                            }
                        }
                    }
                    b"conditionalFormatting" => {
                        if let Some(begin) = cf_start.take() {
                            if begin < end && end <= xml.len() {
                                cf_out.push(String::from_utf8_lossy(&xml[begin..end]).into_owned());
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    (dv_out, cf_out)
}

pub fn parse_sheet_extras(xml: &[u8]) -> XlsxSheetExtras {
    let mut extras = XlsxSheetExtras::default();
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut in_dv_sqref: Option<String> = None;
    let mut in_formula1 = false;
    let mut formula1_buf = String::new();
    let mut in_cf_sqref: Option<String> = None;
    let mut cf_rule_kind: Option<String> = None;
    let mut cf_colors: Vec<String> = Vec::new();
    let mut cf_in_formula = false;
    let mut cf_formula_buf = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                match ln {
                    b"row" => {
                        let mut r1 = None;
                        let mut hidden = false;
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"r" => r1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok()),
                                b"hidden" => hidden = attr.unescape_value().map(|v| v == "1" || v == "true").unwrap_or(false),
                                _ => {}
                            }
                        }
                        if hidden {
                            if let Some(r) = r1.filter(|&n| n >= 1) {
                                extras.hidden_rows.push(r - 1);
                            }
                        }
                    }
                    b"col" => {
                        let (mut c0, mut c1, mut hidden) = (None, None, false);
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"min" => c0 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok()),
                                b"max" => c1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok()),
                                b"hidden" => hidden = attr.unescape_value().map(|v| v == "1" || v == "true").unwrap_or(false),
                                _ => {}
                            }
                        }
                        if hidden {
                            if let (Some(a), Some(b)) = (c0, c1) {
                                for c in a.max(1)..=b.min(256) {
                                    extras.hidden_cols.push(c - 1);
                                }
                            }
                        }
                    }
                    b"tabColor" => {
                        extras.tab_color = extract_color_from_attrs(&e, None);
                    }
                    b"autoFilter" => {
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"ref" {
                                if let Ok(v) = attr.unescape_value() {
                                    if !v.trim().is_empty() {
                                        extras.auto_filter_ref = Some(v.into_owned());
                                    }
                                }
                            }
                        }
                    }
                    b"dataValidation" => {
                        let mut is_list = false;
                        let mut sqref = None;
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"type" => is_list = attr.unescape_value().map(|v| v == "list").unwrap_or(false),
                                b"sqref" => sqref = attr.unescape_value().ok().map(|v| v.into_owned()),
                                _ => {}
                            }
                        }
                        if is_list {
                            in_dv_sqref = sqref;
                        }
                    }
                    b"formula1" if in_dv_sqref.is_some() => {
                        in_formula1 = true;
                        formula1_buf.clear();
                    }
                    b"conditionalFormatting" => {
                        in_cf_sqref = None;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"sqref" {
                                if let Ok(v) = attr.unescape_value() {
                                    if !v.trim().is_empty() {
                                        in_cf_sqref = Some(v.into_owned());
                                    }
                                }
                            }
                        }
                    }
                    b"cfRule" if in_cf_sqref.is_some() => {
                        let (mut rtype, mut op) = (String::new(), String::new());
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"type" => rtype = attr.unescape_value().map(|v| v.into_owned()).unwrap_or_default(),
                                b"operator" => op = attr.unescape_value().map(|v| v.into_owned()).unwrap_or_default(),
                                _ => {}
                            }
                        }
                        cf_colors.clear();
                        cf_formula_buf.clear();
                        cf_rule_kind = match rtype.as_str() {
                            "dataBar" => Some("data_bar".to_string()),
                            "colorScale" => Some("color_scale".to_string()),
                            "cellIs" if op == "greaterThan" => Some("highlight_gt".to_string()),
                            "cellIs" if op == "lessThan" => Some("highlight_lt".to_string()),
                            _ => None,
                        };
                    }
                    b"formula" if cf_rule_kind.is_some() => {
                        cf_in_formula = true;
                        cf_formula_buf.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                match ln {
                    b"row" => {
                        let mut r1 = None;
                        let mut hidden = false;
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"r" => r1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok()),
                                b"hidden" => hidden = attr.unescape_value().map(|v| v == "1" || v == "true").unwrap_or(false),
                                _ => {}
                            }
                        }
                        if hidden {
                            if let Some(r) = r1.filter(|&n| n >= 1) {
                                extras.hidden_rows.push(r - 1);
                            }
                        }
                    }
                    b"col" => {
                        let (mut c0, mut c1, mut hidden) = (None, None, false);
                        for attr in e.attributes().flatten() {
                            match attr.key.as_ref() {
                                b"min" => c0 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok()),
                                b"max" => c1 = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok()),
                                b"hidden" => hidden = attr.unescape_value().map(|v| v == "1" || v == "true").unwrap_or(false),
                                _ => {}
                            }
                        }
                        if hidden {
                            if let (Some(a), Some(b)) = (c0, c1) {
                                for c in a.max(1)..=b.min(256) {
                                    extras.hidden_cols.push(c - 1);
                                }
                            }
                        }
                    }
                    b"tabColor" => {
                        extras.tab_color = extract_color_from_attrs(&e, None);
                    }
                    b"autoFilter" => {
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"ref" {
                                if let Ok(v) = attr.unescape_value() {
                                    if !v.trim().is_empty() {
                                        extras.auto_filter_ref = Some(v.into_owned());
                                    }
                                }
                            }
                        }
                    }
                    b"color" if cf_rule_kind.is_some() => {
                        if let Some(hex) = extract_color_from_attrs(&e, None) {
                            cf_colors.push(hex);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(t)) if in_formula1 => {
                if let Ok(s) = t.unescape() {
                    formula1_buf.push_str(&s);
                }
            }
            Ok(Event::Text(t)) if cf_in_formula => {
                if let Ok(s) = t.unescape() {
                    cf_formula_buf.push_str(&s);
                }
            }
            Ok(Event::End(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if ln == b"formula1" && in_formula1 {
                    in_formula1 = false;
                    if let Some(sqref) = in_dv_sqref.take() {
                        let trimmed = formula1_buf.trim().trim_matches('"');
                        let options: Vec<String> = trimmed
                            .split(',')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect();
                        if !options.is_empty() {
                            extras.data_validations.push(XlsxDataValidationDef { sqref, options });
                        }
                    }
                } else if ln == b"dataValidation" {
                    in_dv_sqref = None;
                    in_formula1 = false;
                } else if ln == b"formula" && cf_in_formula {
                    cf_in_formula = false;
                } else if ln == b"cfRule" {
                    if let (Some(sqref), Some(kind)) = (in_cf_sqref.clone(), cf_rule_kind.take()) {
                        let def = match kind.as_str() {
                            "data_bar" => XlsxConditionalFormatDef {
                                sqref,
                                kind,
                                color: Some(cf_colors.first().cloned().unwrap_or_else(|| "#C24A2A".to_string())),
                                low_color: None,
                                mid_color: None,
                                high_color: None,
                                threshold: None,
                                bg_color: None,
                                text_color: None,
                            },
                            "color_scale" => XlsxConditionalFormatDef {
                                sqref,
                                kind,
                                color: None,
                                low_color: Some(cf_colors.first().cloned().unwrap_or_else(|| "#FEE2E2".to_string())),
                                mid_color: Some(cf_colors.get(1).cloned().unwrap_or_else(|| "#FEF3C7".to_string())),
                                high_color: Some(cf_colors.get(2).cloned().unwrap_or_else(|| "#DCFCE7".to_string())),
                                threshold: None,
                                bg_color: None,
                                text_color: None,
                            },
                            "highlight_gt" => XlsxConditionalFormatDef {
                                sqref,
                                kind,
                                color: None,
                                low_color: None,
                                mid_color: None,
                                high_color: None,
                                threshold: Some(cf_formula_buf.trim().parse::<f64>().unwrap_or(0.0)),
                                bg_color: Some("#DCFCE7".to_string()),
                                text_color: Some("#166534".to_string()),
                            },
                            _ => XlsxConditionalFormatDef {
                                sqref,
                                kind,
                                color: None,
                                low_color: None,
                                mid_color: None,
                                high_color: None,
                                threshold: Some(cf_formula_buf.trim().parse::<f64>().unwrap_or(0.0)),
                                bg_color: Some("#FEE2E2".to_string()),
                                text_color: Some("#991B1B".to_string()),
                            },
                        };
                        extras.conditional_formats.push(def);
                    }
                    cf_colors.clear();
                    cf_in_formula = false;
                } else if ln == b"conditionalFormatting" {
                    in_cf_sqref = None;
                    cf_rule_kind = None;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    extras.hidden_rows.sort_unstable();
    extras.hidden_rows.dedup();
    extras.hidden_cols.sort_unstable();
    extras.hidden_cols.dedup();
    let (raw_data_validations, raw_conditional_formats) = collect_raw_fragments(xml);
    extras.raw_data_validations = raw_data_validations;
    extras.raw_conditional_formats = raw_conditional_formats;
    extras
}

/// 局部样式补丁（用于「开始」Ribbon 与格式刷对选区做增量属性更新，未提供字段保持原样）。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxStylePatch {
    pub font_family: Option<Option<String>>,
    pub font_size: Option<Option<f64>>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strike: Option<bool>,
    /// `Some(Some("#RRGGBB"))` 设色，`Some(None)` 清除颜色，`None` 保持原样。
    pub text_color: Option<Option<String>>,
    /// `Some(Some("#RRGGBB"))` 设填充色，`Some(None)` 清除填充，`None` 保持原样。
    pub bg_color: Option<Option<String>>,
    pub border_top: Option<bool>,
    pub border_right: Option<bool>,
    pub border_bottom: Option<bool>,
    pub border_left: Option<bool>,
    pub border_top_style: Option<Option<String>>,
    pub border_right_style: Option<Option<String>>,
    pub border_bottom_style: Option<Option<String>>,
    pub border_left_style: Option<Option<String>>,
    pub border_color: Option<Option<String>>,
    pub h_align: Option<Option<String>>,
    pub v_align: Option<Option<String>>,
    pub wrap_text: Option<bool>,
    pub indent: Option<Option<u32>>,
    pub text_rotation: Option<Option<i32>>,
    pub num_fmt_id: Option<Option<u32>>,
    pub num_fmt: Option<Option<String>>,
}

/// WP-2.5B · 批量样式区段（多区段在**同一会话事务**内应用：斑马纹 / 仅外圈粗框线 / 格式刷平铺）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxStyleRangePatch {
    pub start_row: u32,
    pub end_row: u32,
    pub start_col: u32,
    pub end_col: u32,
    pub patch: XlsxStylePatch,
}

/// 将 `XlsxStylePatch` 增量合入基础样式。
pub fn apply_style_patch(base: &XlsxStyleDef, patch: &XlsxStylePatch) -> XlsxStyleDef {
    let mut out = base.clone();
    if let Some(ref v) = patch.font_family {
        out.font_family = v.clone();
    }
    if let Some(v) = patch.font_size {
        out.font_size = v;
    }
    if let Some(v) = patch.bold {
        out.bold = v;
    }
    if let Some(v) = patch.italic {
        out.italic = v;
    }
    if let Some(v) = patch.underline {
        out.underline = v;
    }
    if let Some(v) = patch.strike {
        out.strike = v;
    }
    if let Some(ref v) = patch.text_color {
        out.text_color = v.as_deref().and_then(normalize_ooxml_rgb);
    }
    if let Some(ref v) = patch.bg_color {
        out.bg_color = v.as_deref().and_then(normalize_ooxml_rgb);
    }
    if let Some(v) = patch.border_top {
        out.border_top = v;
        if !v {
            out.border_top_style = None;
        } else if out.border_top_style.is_none() {
            out.border_top_style = Some("thin".to_string());
        }
    }
    if let Some(v) = patch.border_right {
        out.border_right = v;
        if !v {
            out.border_right_style = None;
        } else if out.border_right_style.is_none() {
            out.border_right_style = Some("thin".to_string());
        }
    }
    if let Some(v) = patch.border_bottom {
        out.border_bottom = v;
        if !v {
            out.border_bottom_style = None;
        } else if out.border_bottom_style.is_none() {
            out.border_bottom_style = Some("thin".to_string());
        }
    }
    if let Some(v) = patch.border_left {
        out.border_left = v;
        if !v {
            out.border_left_style = None;
        } else if out.border_left_style.is_none() {
            out.border_left_style = Some("thin".to_string());
        }
    }
    if let Some(ref v) = patch.border_top_style {
        out.border_top_style = v.clone();
        out.border_top = v.is_some();
    }
    if let Some(ref v) = patch.border_right_style {
        out.border_right_style = v.clone();
        out.border_right = v.is_some();
    }
    if let Some(ref v) = patch.border_bottom_style {
        out.border_bottom_style = v.clone();
        out.border_bottom = v.is_some();
    }
    if let Some(ref v) = patch.border_left_style {
        out.border_left_style = v.clone();
        out.border_left = v.is_some();
    }
    if let Some(ref v) = patch.border_color {
        out.border_color = v.as_deref().and_then(normalize_ooxml_rgb);
    }
    if let Some(ref v) = patch.h_align {
        out.h_align = v.clone();
    }
    if let Some(ref v) = patch.v_align {
        out.v_align = v.clone();
    }
    if let Some(v) = patch.wrap_text {
        out.wrap_text = v;
    }
    if let Some(v) = patch.indent {
        out.indent = v.filter(|&n| n > 0);
    }
    if let Some(v) = patch.text_rotation {
        out.text_rotation = v.filter(|&d| d != 0);
    }
    if let Some(v) = patch.num_fmt_id {
        out.num_fmt_id = v;
    }
    if let Some(ref v) = patch.num_fmt {
        out.num_fmt = v.clone();
    }
    out
}

/// 在工作簿样式表中去重查找或追加目标样式，返回稳定 0-based `styleIndex`。
pub fn resolve_or_insert_style(styles: &mut Vec<XlsxStyleDef>, target: XlsxStyleDef) -> u32 {
    if styles.is_empty() {
        styles.push(XlsxStyleDef::default());
    }
    if let Some(idx) = styles.iter().position(|s| s == &target) {
        return idx as u32;
    }
    let idx = styles.len() as u32;
    styles.push(target);
    idx
}

fn xml_escape_attr(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn to_ooxml_argb(css_hex: &str) -> Option<String> {
    let hex = css_hex.trim().trim_start_matches('#');
    if hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(format!("FF{}", hex.to_ascii_uppercase()));
    }
    if hex.len() == 8 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Some(hex.to_ascii_uppercase());
    }
    None
}

/// `xl/styles.xml` 区块隔离计数与 `cellXfs` 引用摘要（供 `append_styles_to_styles_xml` 与 `xlsx_validator` 共用）。
/// 严格仅在 `<numFmts>` / `<fonts>` / `<fills>` / `<borders>` / `<cellXfs>` 内计数，绝不误计 `<dxfs>` / `<cellStyleXfs>` 子项。
#[derive(Debug, Clone, Default)]
pub(crate) struct StylesSectionSummary {
    pub num_fmt_count: usize,
    pub font_count: usize,
    pub fill_count: usize,
    pub border_count: usize,
    pub cell_xf_count: usize,
    pub max_num_fmt_id: u32,
    pub declared_num_fmt_count: Option<usize>,
    pub declared_font_count: Option<usize>,
    pub declared_fill_count: Option<usize>,
    pub declared_border_count: Option<usize>,
    pub declared_cell_xf_count: Option<usize>,
    pub custom_num_fmt_ids: std::collections::HashSet<u32>,
    /// `<cellXfs>` 内每条 `<xf>` 声明的 `(fontId, fillId, borderId, numFmtId)`。
    pub xf_refs: Vec<(Option<usize>, Option<usize>, Option<usize>, Option<u32>)>,
}

pub(crate) fn inspect_styles_sections(xml: &[u8]) -> StylesSectionSummary {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Section {
        None,
        NumFmts,
        Fonts,
        Fills,
        Borders,
        CellXfs,
        Ignored,
    }

    let mut summary = StylesSectionSummary {
        max_num_fmt_id: 163,
        ..Default::default()
    };
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut section = Section::None;
    let mut ignored_depth = 0usize;

    let parse_count_attr = |e: &quick_xml::events::BytesStart| -> Option<usize> {
        for attr in e.attributes().flatten() {
            if attr.key.as_ref() == b"count" {
                if let Ok(v) = attr.unescape_value() {
                    if let Ok(n) = v.parse::<usize>() {
                        return Some(n);
                    }
                }
            }
        }
        None
    };

    let parse_xf_ref = |e: &quick_xml::events::BytesStart| -> (Option<usize>, Option<usize>, Option<usize>, Option<u32>) {
        let (mut font_id, mut fill_id, mut border_id, mut num_fmt_id) = (None, None, None, None);
        for attr in e.attributes().flatten() {
            match attr.key.as_ref() {
                b"fontId" => {
                    font_id = attr.unescape_value().ok().and_then(|v| v.parse::<usize>().ok());
                }
                b"fillId" => {
                    fill_id = attr.unescape_value().ok().and_then(|v| v.parse::<usize>().ok());
                }
                b"borderId" => {
                    border_id = attr.unescape_value().ok().and_then(|v| v.parse::<usize>().ok());
                }
                b"numFmtId" => {
                    num_fmt_id = attr.unescape_value().ok().and_then(|v| v.parse::<u32>().ok());
                }
                _ => {}
            }
        }
        (font_id, fill_id, border_id, num_fmt_id)
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if section == Section::Ignored {
                    ignored_depth += 1;
                    continue;
                }
                match ln {
                    b"dxfs" | b"cellStyleXfs" | b"cellStyles" | b"tableStyles" | b"extLst"
                        if section == Section::None =>
                    {
                        section = Section::Ignored;
                        ignored_depth = 1;
                    }
                    b"numFmts" if section == Section::None => {
                        section = Section::NumFmts;
                        summary.declared_num_fmt_count = parse_count_attr(&e);
                    }
                    b"fonts" if section == Section::None => {
                        section = Section::Fonts;
                        summary.declared_font_count = parse_count_attr(&e);
                    }
                    b"fills" if section == Section::None => {
                        section = Section::Fills;
                        summary.declared_fill_count = parse_count_attr(&e);
                    }
                    b"borders" if section == Section::None => {
                        section = Section::Borders;
                        summary.declared_border_count = parse_count_attr(&e);
                    }
                    b"cellXfs" if section == Section::None => {
                        section = Section::CellXfs;
                        summary.declared_cell_xf_count = parse_count_attr(&e);
                    }
                    b"font" if section == Section::Fonts => summary.font_count += 1,
                    b"fill" if section == Section::Fills => summary.fill_count += 1,
                    b"border" if section == Section::Borders => summary.border_count += 1,
                    b"xf" if section == Section::CellXfs => {
                        summary.cell_xf_count += 1;
                        summary.xf_refs.push(parse_xf_ref(&e));
                    }
                    b"numFmt" if section == Section::NumFmts => {
                        summary.num_fmt_count += 1;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"numFmtId" {
                                if let Ok(v) = attr.unescape_value() {
                                    if let Ok(id) = v.parse::<u32>() {
                                        summary.max_num_fmt_id = summary.max_num_fmt_id.max(id);
                                        summary.custom_num_fmt_ids.insert(id);
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                if section == Section::Ignored {
                    continue;
                }
                let qn = e.name();
                match local_name(qn.as_ref()) {
                    b"numFmts" if section == Section::None => {
                        summary.declared_num_fmt_count = parse_count_attr(&e);
                    }
                    b"fonts" if section == Section::None => {
                        summary.declared_font_count = parse_count_attr(&e);
                    }
                    b"fills" if section == Section::None => {
                        summary.declared_fill_count = parse_count_attr(&e);
                    }
                    b"borders" if section == Section::None => {
                        summary.declared_border_count = parse_count_attr(&e);
                    }
                    b"cellXfs" if section == Section::None => {
                        summary.declared_cell_xf_count = parse_count_attr(&e);
                    }
                    b"font" if section == Section::Fonts => summary.font_count += 1,
                    b"fill" if section == Section::Fills => summary.fill_count += 1,
                    b"border" if section == Section::Borders => summary.border_count += 1,
                    b"xf" if section == Section::CellXfs => {
                        summary.cell_xf_count += 1;
                        summary.xf_refs.push(parse_xf_ref(&e));
                    }
                    b"numFmt" if section == Section::NumFmts => {
                        summary.num_fmt_count += 1;
                        for attr in e.attributes().flatten() {
                            if attr.key.as_ref() == b"numFmtId" {
                                if let Ok(v) = attr.unescape_value() {
                                    if let Ok(id) = v.parse::<u32>() {
                                        summary.max_num_fmt_id = summary.max_num_fmt_id.max(id);
                                        summary.custom_num_fmt_ids.insert(id);
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                if section == Section::Ignored {
                    ignored_depth = ignored_depth.saturating_sub(1);
                    if ignored_depth == 0 {
                        section = Section::None;
                    }
                    continue;
                }
                let qn = e.name();
                match (section, local_name(qn.as_ref())) {
                    (Section::NumFmts, b"numFmts")
                    | (Section::Fonts, b"fonts")
                    | (Section::Fills, b"fills")
                    | (Section::Borders, b"borders")
                    | (Section::CellXfs, b"cellXfs") => section = Section::None,
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    summary
}

fn count_existing_style_parts(xml: &[u8]) -> (usize, usize, usize, usize, usize, u32) {
    let summary = inspect_styles_sections(xml);
    (
        summary.num_fmt_count,
        summary.font_count,
        summary.fill_count,
        summary.border_count,
        summary.cell_xf_count,
        summary.max_num_fmt_id,
    )
}

fn update_tag_count(xml: &mut String, tag: &str, new_count: usize) {
    let open_prefix = format!("<{tag}");
    if let Some(start) = xml.find(&open_prefix) {
        if let Some(end_rel) = xml[start..].find('>') {
            let end = start + end_rel;
            let open_tag = &xml[start..end];
            if let Some(c_pos) = open_tag.find("count=\"") {
                let val_start = start + c_pos + 7;
                if let Some(q_rel) = xml[val_start..end].find('"') {
                    xml.replace_range(val_start..val_start + q_rel, &new_count.to_string());
                    return;
                }
            }
            let insert_at = if xml.as_bytes()[end - 1] == b'/' {
                end - 1
            } else {
                end
            };
            xml.insert_str(insert_at, &format!(" count=\"{new_count}\""));
        }
    }
}

fn insert_before_closing(xml: &mut String, tag: &str, snippet: &str) -> bool {
    let closing = format!("</{tag}>");
    if let Some(pos) = xml.rfind(&closing) {
        xml.insert_str(pos, snippet);
        return true;
    }
    false
}

const MINIMAL_STYLES_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>"#;

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-310
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=ExistingStylesXmlBytesAndAppendedStyleDefs | out=ValidOoxmlStylesXmlPreservingExistingIndices | effect=memory | does_not=reorderOrBreakExistingStyleIndices
 */
/// 将新增的 `XlsxStyleDef` 列表增量追加到 `xl/styles.xml`，100% 保留原有 `numFmts/fonts/fills/borders/cellXfs` 索引不变。
pub fn append_styles_to_styles_xml(
    existing_xml: Option<&[u8]>,
    appended_styles: &[XlsxStyleDef],
) -> Result<Vec<u8>, crate::ipc::IpcError> {
    let mut xml = match existing_xml {
        Some(bytes) if !bytes.is_empty() => String::from_utf8(bytes.to_vec()).map_err(|e| {
            crate::ipc::IpcError::new(
                "DOC_XLSX_STYLES_UTF8",
                &format!("styles.xml 非合法 UTF-8: {e}"),
                false,
                false,
            )
        })?,
        _ => MINIMAL_STYLES_XML.to_string(),
    };
    if appended_styles.is_empty() {
        return Ok(xml.into_bytes());
    }

    let (mut num_fmt_count, mut font_count, mut fill_count, mut border_count, mut cell_xf_count, mut next_num_fmt_id) =
        count_existing_style_parts(xml.as_bytes());
    next_num_fmt_id = next_num_fmt_id.max(163) + 1;

    let mut add_num_fmts = String::new();
    let mut add_fonts = String::new();
    let mut add_fills = String::new();
    let mut add_borders = String::new();
    let mut add_xfs = String::new();

    for st in appended_styles {
        // 1. numFmt
        let num_fmt_id = if let Some(ref code) = st.num_fmt {
            if !code.trim().is_empty() {
                let id = next_num_fmt_id;
                next_num_fmt_id += 1;
                num_fmt_count += 1;
                add_num_fmts.push_str(&format!(
                    "<numFmt numFmtId=\"{id}\" formatCode=\"{}\"/>",
                    xml_escape_attr(code)
                ));
                id
            } else {
                st.num_fmt_id.unwrap_or(0)
            }
        } else {
            st.num_fmt_id.unwrap_or(0)
        };

        // 2. font
        let font_id = font_count;
        font_count += 1;
        add_fonts.push_str("<font>");
        if st.bold {
            add_fonts.push_str("<b/>");
        }
        if st.italic {
            add_fonts.push_str("<i/>");
        }
        if st.underline {
            add_fonts.push_str("<u/>");
        }
        if st.strike {
            add_fonts.push_str("<strike/>");
        }
        let sz = st.font_size.unwrap_or(11.0);
        add_fonts.push_str(&format!("<sz val=\"{sz}\"/>"));
        if let Some(ref c) = st.text_color {
            if let Some(argb) = to_ooxml_argb(c) {
                add_fonts.push_str(&format!("<color rgb=\"{argb}\"/>"));
            }
        }
        let family = st.font_family.as_deref().unwrap_or("Calibri");
        add_fonts.push_str(&format!("<name val=\"{}\"/>", xml_escape_attr(family)));
        add_fonts.push_str("</font>");

        // 3. fill
        let fill_id = if let Some(ref bg) = st.bg_color {
            if let Some(argb) = to_ooxml_argb(bg) {
                let id = fill_count;
                fill_count += 1;
                add_fills.push_str(&format!(
                    "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"{argb}\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                ));
                id
            } else {
                0
            }
        } else {
            0
        };

        // 4. border（支持全部 13 种 OOXML 边框线型与自定义颜色）
        let has_border = st.border_top
            || st.border_right
            || st.border_bottom
            || st.border_left
            || st.border_top_style.is_some()
            || st.border_right_style.is_some()
            || st.border_bottom_style.is_some()
            || st.border_left_style.is_some();
        let border_id = if has_border {
            let id = border_count;
            border_count += 1;
            let color_tag = st
                .border_color
                .as_deref()
                .and_then(to_ooxml_argb)
                .map(|argb| format!("<color rgb=\"{argb}\"/>"))
                .unwrap_or_else(|| "<color auto=\"1\"/>".to_string());
            let side = |on: bool, st_opt: Option<&str>, name: &str| {
                let effective = st_opt.or(if on { Some("thin") } else { None });
                if let Some(style_name) = effective {
                    format!(
                        "<{name} style=\"{}\">{color_tag}</{name}>",
                        xml_escape_attr(style_name)
                    )
                } else {
                    format!("<{name}/>")
                }
            };
            add_borders.push_str(&format!(
                "<border>{}{}{}{}<diagonal/></border>",
                side(st.border_left, st.border_left_style.as_deref(), "left"),
                side(st.border_right, st.border_right_style.as_deref(), "right"),
                side(st.border_top, st.border_top_style.as_deref(), "top"),
                side(st.border_bottom, st.border_bottom_style.as_deref(), "bottom"),
            ));
            id
        } else {
            0
        };

        // 5. xf
        cell_xf_count += 1;
        let has_align = st.h_align.is_some()
            || st.v_align.is_some()
            || st.wrap_text
            || st.indent.is_some()
            || st.text_rotation.is_some();
        let apply_num = if num_fmt_id != 0 { " applyNumberFormat=\"1\"" } else { "" };
        let apply_fill = if fill_id != 0 { " applyFill=\"1\"" } else { "" };
        let apply_border = if border_id != 0 { " applyBorder=\"1\"" } else { "" };
        let apply_align = if has_align { " applyAlignment=\"1\"" } else { "" };

        if has_align {
            let mut align_attrs = String::new();
            if let Some(ref h) = st.h_align {
                align_attrs.push_str(&format!(" horizontal=\"{}\"", xml_escape_attr(h)));
            }
            if let Some(ref v) = st.v_align {
                align_attrs.push_str(&format!(" vertical=\"{}\"", xml_escape_attr(v)));
            }
            if st.wrap_text {
                align_attrs.push_str(" wrapText=\"1\"");
            }
            if let Some(ind) = st.indent {
                align_attrs.push_str(&format!(" indent=\"{ind}\""));
            }
            if let Some(rot) = st.text_rotation {
                align_attrs.push_str(&format!(" textRotation=\"{rot}\""));
            }
            add_xfs.push_str(&format!(
                "<xf numFmtId=\"{num_fmt_id}\" fontId=\"{font_id}\" fillId=\"{fill_id}\" borderId=\"{border_id}\" xfId=\"0\" applyFont=\"1\"{apply_num}{apply_fill}{apply_border}{apply_align}><alignment{align_attrs}/></xf>"
            ));
        } else {
            add_xfs.push_str(&format!(
                "<xf numFmtId=\"{num_fmt_id}\" fontId=\"{font_id}\" fillId=\"{fill_id}\" borderId=\"{border_id}\" xfId=\"0\" applyFont=\"1\"{apply_num}{apply_fill}{apply_border}/>"
            ));
        }
    }

    if !add_num_fmts.is_empty() {
        if insert_before_closing(&mut xml, "numFmts", &add_num_fmts) {
            update_tag_count(&mut xml, "numFmts", num_fmt_count);
        } else if let Some(fonts_pos) = xml.find("<fonts") {
            let block = format!("<numFmts count=\"{num_fmt_count}\">{add_num_fmts}</numFmts>");
            xml.insert_str(fonts_pos, &block);
        }
    }
    if !add_fonts.is_empty() {
        insert_before_closing(&mut xml, "fonts", &add_fonts);
        update_tag_count(&mut xml, "fonts", font_count);
    }
    if !add_fills.is_empty() {
        insert_before_closing(&mut xml, "fills", &add_fills);
        update_tag_count(&mut xml, "fills", fill_count);
    }
    if !add_borders.is_empty() {
        insert_before_closing(&mut xml, "borders", &add_borders);
        update_tag_count(&mut xml, "borders", border_count);
    }
    if !add_xfs.is_empty() {
        insert_before_closing(&mut xml, "cellXfs", &add_xfs);
        update_tag_count(&mut xml, "cellXfs", cell_xf_count);
    }

    Ok(xml.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-DOC-DATA-004
    #[test]
    fn theme_palette_parses_srgb_and_sysclr_slots_in_ooxml_order() {
        let theme_xml = br#"<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="44546A"/></a:dk2>
      <a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
      <a:accent1><a:srgbClr val="4472C4"/></a:accent1>
      <a:accent2><a:srgbClr val="ED7D31"/></a:accent2>
      <a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>
      <a:accent4><a:srgbClr val="FFC000"/></a:accent4>
      <a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>
      <a:accent6><a:srgbClr val="70AD47"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink>
      <a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
    </a:clrScheme>
  </a:themeElements>
</a:theme>"#;
        let palette = parse_theme_palette(theme_xml).expect("theme1.xml 必须解析出调色板");
        assert_eq!(palette.name.as_deref(), Some("Office"));
        // OOXML theme 索引顺序：0=lt1 1=dk1 2=lt2 3=dk2 4..9=accent1..6
        assert_eq!(palette.color(0), Some("#FFFFFF"));
        assert_eq!(palette.color(1), Some("#000000"));
        assert_eq!(palette.color(2), Some("#E7E6E6"));
        assert_eq!(palette.color(3), Some("#44546A"));
        assert_eq!(palette.color(4), Some("#4472C4"));
        assert_eq!(palette.color(9), Some("#70AD47"));
        assert_eq!(palette.color(10), Some("#0563C1"));
        assert_eq!(palette.color(11), Some("#954F72"));
        assert!(parse_theme_palette(b"<a:theme xmlns:a=\"x\"/>").is_none());
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn theme_color_tint_resolves_toward_white_and_black() {
        let palette = XlsxThemePalette {
            name: None,
            colors: vec![
                "#FFFFFF".into(),
                "#000000".into(),
                "#E7E6E6".into(),
                "#44546A".into(),
                "#4472C4".into(),
                "#ED7D31".into(),
                "#A5A5A5".into(),
                "#FFC000".into(),
                "#5B9BD5".into(),
                "#70AD47".into(),
                "#0563C1".into(),
                "#954F72".into(),
            ],
        };
        // 正 tint 向白插值：0x44 + (255-0x44)*0.5 ≈ 0xA1
        assert_eq!(
            resolve_theme_color(Some(&palette), 4, Some(0.5)).as_deref(),
            Some("#A2B9E2")
        );
        // 负 tint 向黑插值：0x44 * (1-0.5) = 0x22
        assert_eq!(
            resolve_theme_color(Some(&palette), 4, Some(-0.5)).as_deref(),
            Some("#223962")
        );
        // 无 tint 原样返回；无调色板时回退 Office 默认调色板。
        assert_eq!(resolve_theme_color(Some(&palette), 5, None).as_deref(), Some("#ED7D31"));
        assert_eq!(resolve_theme_color(None, 4, None).as_deref(), Some("#4472C4"));
        assert_eq!(resolve_theme_color(None, 99, None), None);
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn styles_resolve_theme_tint_colors_instead_of_hardcoded_fallback() {
        let styles_xml = br#"<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/><color theme="4" tint="0.5"/></font>
    <font><sz val="11"/><name val="Calibri"/><color theme="9"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor theme="5" tint="-0.5"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0"/>
  </cellXfs>
</styleSheet>"#;
        let palette = XlsxThemePalette {
            name: None,
            colors: vec![
                "#FFFFFF".into(),
                "#000000".into(),
                "#E7E6E6".into(),
                "#44546A".into(),
                "#4472C4".into(),
                "#ED7D31".into(),
                "#A5A5A5".into(),
                "#FFC000".into(),
                "#5B9BD5".into(),
                "#70AD47".into(),
                "#0563C1".into(),
                "#954F72".into(),
            ],
        };
        let styles = parse_styles_xml_with_theme(styles_xml, Some(&palette));
        assert_eq!(styles.len(), 3);
        // theme=4(accent1 #4472C4) tint=+0.5 向白 → #A2B9E2
        assert_eq!(styles[0].text_color.as_deref(), Some("#A2B9E2"));
        // theme=9(accent6 #70AD47) 无 tint → 原色
        assert_eq!(styles[1].text_color.as_deref(), Some("#70AD47"));
        // theme=5(accent2 #ED7D31) tint=-0.5 向黑 → #773F19
        assert_eq!(styles[2].bg_color.as_deref(), Some("#773F19"));
        // 无调色板时回退默认调色板（不再是旧的硬编码近似映射）。
        let fallback = parse_styles_xml(styles_xml);
        assert_eq!(fallback[1].text_color.as_deref(), Some("#70AD47"));
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn append_styles_roundtrips_bold_underline_strike_colors_borders_and_numfmt() {
        let mut custom = XlsxStyleDef::default();
        custom.font_family = Some("PingFang SC".into());
        custom.font_size = Some(14.0);
        custom.bold = true;
        custom.italic = true;
        custom.underline = true;
        custom.strike = true;
        custom.text_color = Some("#C24A2A".into());
        custom.bg_color = Some("#F8F5EC".into());
        custom.border_top = true;
        custom.border_bottom = true;
        custom.h_align = Some("center".into());
        custom.wrap_text = true;
        custom.num_fmt = Some("¥#,##0.00".into());

        let out = append_styles_to_styles_xml(None, &[custom.clone()]).unwrap();
        let parsed = parse_styles_xml(&out);
        assert_eq!(parsed.len(), 2);
        let p = &parsed[1];
        assert_eq!(p.font_family.as_deref(), Some("PingFang SC"));
        assert_eq!(p.font_size, Some(14.0));
        assert!(p.bold && p.italic && p.underline && p.strike);
        assert_eq!(p.text_color.as_deref(), Some("#C24A2A"));
        assert_eq!(p.bg_color.as_deref(), Some("#F8F5EC"));
        assert!(p.border_top && p.border_bottom && !p.border_left && !p.border_right);
        assert_eq!(p.h_align.as_deref(), Some("center"));
        assert!(p.wrap_text);
        assert_eq!(p.num_fmt.as_deref(), Some("¥#,##0.00"));
    }
}

/// 页面设置页边距（英寸，与 OOXML `<pageMargins>` 属性一一对应）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxPageMargins {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
    pub header: f64,
    pub footer: f64,
}

/// OOXML `paperSize` 代码 → 前端纸张名称。
pub fn page_setup_paper_name(code: u32) -> Option<&'static str> {
    match code {
        1 => Some("Letter"),
        8 => Some("A3"),
        9 => Some("A4"),
        11 => Some("A5"),
        13 => Some("B5"),
        _ => None,
    }
}

/// 前端纸张名称 → OOXML `paperSize` 代码（默认 A4）。
pub fn page_setup_paper_code(name: &str) -> u32 {
    match name {
        "Letter" => 1,
        "A3" => 8,
        "A5" => 11,
        "B5" => 13,
        _ => 9,
    }
}

/// 按 UI 边距标签给出标准英寸值；用于前端只提交标签时补齐精确边距。
pub fn default_page_margins(label: Option<&str>) -> XlsxPageMargins {
    match label {
        Some("narrow") => XlsxPageMargins {
            left: 0.25,
            right: 0.25,
            top: 0.75,
            bottom: 0.75,
            header: 0.3,
            footer: 0.3,
        },
        Some("wide") => XlsxPageMargins {
            left: 1.0,
            right: 1.0,
            top: 1.0,
            bottom: 1.0,
            header: 0.5,
            footer: 0.5,
        },
        _ => XlsxPageMargins {
            left: 0.7,
            right: 0.7,
            top: 0.75,
            bottom: 0.75,
            header: 0.3,
            footer: 0.3,
        },
    }
}

/// 解析单工作表 XML 的原生页面设置（`<pageMargins>`、`<pageSetup>`、`<sheetPr><pageSetUpPr>`）。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-325
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=WorksheetXml | out=ParsedPageMarginsPageSetupAndFitToPage | effect=none | does_not=mutateWorksheetOrWorkbook
 */
pub fn parse_sheet_page_setup(xml: &[u8]) -> Option<crate::doc::native_xlsx::XlsxPageSetup> {
    let mut reader = Reader::from_reader(xml);
    reader.trim_text(false);
    let mut margins: Option<XlsxPageMargins> = None;
    let mut orientation: Option<String> = None;
    let mut paper_code: Option<u32> = None;
    let mut scale: Option<u32> = None;
    let mut fit_width: Option<u32> = None;
    let mut fit_height: Option<u32> = None;
    let mut fit_to_page = false;
    let mut saw_page_setup = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let attrs = |name: &[u8]| -> Option<String> {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == name {
                            return attr.unescape_value().ok().map(|v| v.into_owned());
                        }
                    }
                    None
                };
                match local_name(e.name().as_ref()) {
                    b"pageMargins" => {
                        let num = |name: &[u8], fallback: f64| -> f64 {
                            attrs(name)
                                .and_then(|v| v.parse::<f64>().ok())
                                .unwrap_or(fallback)
                        };
                        margins = Some(XlsxPageMargins {
                            left: num(b"left", 0.7),
                            right: num(b"right", 0.7),
                            top: num(b"top", 0.75),
                            bottom: num(b"bottom", 0.75),
                            header: num(b"header", 0.3),
                            footer: num(b"footer", 0.3),
                        });
                    }
                    b"pageSetup" => {
                        saw_page_setup = true;
                        orientation = attrs(b"orientation");
                        paper_code = attrs(b"paperSize").and_then(|v| v.parse::<u32>().ok());
                        scale = attrs(b"scale").and_then(|v| v.parse::<u32>().ok());
                        fit_width = attrs(b"fitToWidth").and_then(|v| v.parse::<u32>().ok());
                        fit_height = attrs(b"fitToHeight").and_then(|v| v.parse::<u32>().ok());
                    }
                    b"pageSetUpPr" => {
                        if attrs(b"fitToPage").as_deref() == Some("1") {
                            fit_to_page = true;
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    if margins.is_none()
        && !saw_page_setup
        && orientation.is_none()
        && paper_code.is_none()
        && !fit_to_page
    {
        return None;
    }
    let fit_mode = if fit_to_page || fit_width.is_some() || fit_height.is_some() {
        match (fit_width.unwrap_or(1), fit_height.unwrap_or(1)) {
            (1, 0) => Some("fit_width".to_string()),
            (0, 1) => Some("fit_height".to_string()),
            (1, 1) => Some("fit_one".to_string()),
            _ => Some("auto".to_string()),
        }
    } else if saw_page_setup {
        Some("auto".to_string())
    } else {
        None
    };
    let margin_label = margins
        .as_ref()
        .map(|m| {
            let near = |value: f64, target: f64| (value - target).abs() < 0.06;
            if near(m.left, 0.25) && near(m.right, 0.25) {
                "narrow"
            } else if near(m.left, 1.0) && near(m.right, 1.0) {
                "wide"
            } else {
                "normal"
            }
        })
        .unwrap_or("normal")
        .to_string();
    Some(crate::doc::native_xlsx::XlsxPageSetup {
        orientation,
        paper_size: paper_code.and_then(page_setup_paper_name).map(str::to_string),
        margin: Some(margin_label),
        fit_to_page: fit_mode,
        print_area: None,
        print_titles: None,
        margins,
        paper_size_code: paper_code,
        scale,
        fit_to_width: fit_width,
        fit_to_height: fit_height,
    })
}
