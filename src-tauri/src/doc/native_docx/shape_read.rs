//! 形状读取（ED-X-R-07 P1）：把 `w:drawing` 里的 `wps:wsp` 解析成结构化模型。
//!
//! 只做解析，不接块识别与编辑器：先用 XML 字面量把映射钉住，再逐步接入。

use std::collections::BTreeMap;

use super::xml::{
    direct_child_elements, find_first_child, unescape_entities, xml_attr,
};

/// 与 `edShapeModel.ts` 对应的形状模型（px 单位由调用方换算）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct NormalizedShape {
    pub(super) preset: String,
    pub(super) anchor: String,
    pub(super) x_emu: i64,
    pub(super) y_emu: i64,
    pub(super) width_emu: u64,
    pub(super) height_emu: u64,
    pub(super) rotation_raw: Option<i64>,
    pub(super) flip_h: bool,
    pub(super) flip_v: bool,
    pub(super) fill_color: Option<String>,
    pub(super) stroke_color: Option<String>,
    pub(super) stroke_width_emu: Option<u64>,
    pub(super) text: String,
    pub(super) shape_id: Option<String>,
}

/// 支持的预设形状；未列出的（组合、自由曲线等）保持受保护对象。
fn preset_of(raw: &str) -> Option<&'static str> {
    match raw {
        "rect" => Some("rect"),
        "roundRect" => Some("roundRect"),
        "ellipse" => Some("ellipse"),
        "line" | "straightConnector1" => Some("line"),
        // 标注类：几何按比例近似（adjust 值暂不解析）。
        "borderCallout1" => Some("callout"),
        "downArrowCallout" => Some("arrowCallout"),
        _ => None,
    }
}

fn parse_emu(value: Option<String>) -> Option<i64> {
    value?.trim().parse::<i64>().ok()
}

fn solid_fill_color(node_xml: &str) -> Option<String> {
    let index = node_xml.find("a:solidFill")?;
    let tail = &node_xml[index..];
    let open = tail.split('>').next().unwrap_or("");
    let after = &tail[open.len()..];
    let children = direct_child_elements(after);
    for child in children {
        if child.name.eq_ignore_ascii_case("a:srgbClr") {
            return xml_attr(child.open_tag(after), "val").map(|value| value.to_ascii_uppercase());
        }
    }
    None
}

/// 收集 `w:txbxContent` 内的纯文本（段落之间以换行分隔）。
fn textbox_text(xml: &str) -> String {
    let Some(index) = xml.find("w:txbxContent") else {
        return String::new();
    };
    let tail = &xml[index..];
    let open = tail.split('>').next().unwrap_or("");
    let body = &tail[open.len()..];
    let mut paragraphs: Vec<String> = Vec::new();
    let mut pos = 0usize;
    while let Some(rel) = body[pos..].find("<w:p>").or_else(|| body[pos..].find("<w:p ")) {
        let start = pos + rel;
        let after = &body[start..];
        let end = after.find("</w:p>").map(|value| start + value);
        let Some(end) = end else { break };
        let inner = &body[start..end];
        let mut text = String::new();
        let mut cursor = 0usize;
        while let Some(t) = inner[cursor..].find("<w:t") {
            let at = cursor + t;
            let open_end = inner[at..].find('>').map(|value| at + value + 1);
            let Some(open_end) = open_end else { break };
            let close = inner[open_end..].find("</w:t>").map(|value| open_end + value);
            let Some(close) = close else { break };
            text.push_str(&unescape_entities(&inner[open_end..close]));
            cursor = close + "</w:t>".len();
        }
        paragraphs.push(text);
        pos = end + "</w:p>".len();
    }
    paragraphs.join("\n").trim().to_string()
}

/// 解析 `w:drawing` XML；不是受支持的 `wps:wsp` 时返回 None。
/// 主题色引用：`schemeClr val=...` + 可选 lumMod/lumOff。
fn scheme_color(xml: &str, colors: &BTreeMap<String, String>) -> Option<String> {
    let index = xml.find("a:schemeClr")?;
    let tail = &xml[index..];
    let open = tail.split('>').next().unwrap_or("");
    let name = xml_attr(open, "val")?;
    let base = colors.get(name.as_str())?.clone();
    // 亮度修正：lumMod 按百分比缩放，lumOff 叠加偏移。
    let lum_mod = tail
        .find("a:lumMod")
        .map(|at| &tail[at..])
        .and_then(|seg| xml_attr(seg.split('>').next().unwrap_or(""), "val"))
        .and_then(|value| value.trim().parse::<f64>().ok());
    let lum_off = tail
        .find("a:lumOff")
        .map(|at| &tail[at..])
        .and_then(|seg| xml_attr(seg.split('>').next().unwrap_or(""), "val"))
        .and_then(|value| value.trim().parse::<f64>().ok());
    if lum_mod.is_none() && lum_off.is_none() {
        return Some(base.to_ascii_uppercase());
    }
    let parse = |hex: &str, index: usize| u8::from_str_radix(&hex[index..index + 2], 16).unwrap_or(0) as f64;
    let apply = |channel: f64| -> u8 {
        let scaled = channel * lum_mod.map(|v| v / 100_000.0).unwrap_or(1.0)
            + 255.0 * lum_off.map(|v| v / 100_000.0).unwrap_or(0.0);
        scaled.clamp(0.0, 255.0).round() as u8
    };
    let r = apply(parse(&base, 0));
    let g = apply(parse(&base, 2));
    let b = apply(parse(&base, 4));
    Some(format!("{r:02X}{g:02X}{b:02X}"))
}

/// `wps:style` 中的引用色（fillRef / lnRef）。
fn style_ref_color(drawing_xml: &str, tag: &str, colors: &BTreeMap<String, String>) -> Option<String> {
    let start = drawing_xml.find(&format!("<{tag}"))?;
    let tail = &drawing_xml[start..];
    // fillRef idx="0" 表示无填充。
    let open = tail.split('>').next().unwrap_or("");
    if tag.ends_with("fillRef") && xml_attr(open, "idx").as_deref() == Some("0") {
        return None;
    }
    let end = tail.find("</")?;
    scheme_color(&tail[..end], colors)
}

pub(super) fn parse_shape(
    drawing_xml: &str,
    colors: &BTreeMap<String, String>,
) -> Option<NormalizedShape> {
    parse_shape_with_widths(drawing_xml, colors, &[6350, 12700, 19050])
}

/// `lnRef@idx` → 主题线型宽度（idx 从 1 开始；越界回退 1pt）。
fn style_ref_width(drawing_xml: &str, widths: &[u64]) -> Option<u64> {
    let start = drawing_xml.find("<a:lnRef")?;
    let tail = &drawing_xml[start..];
    let open = tail.split('>').next().unwrap_or("");
    let idx = xml_attr(open, "idx")?.trim().parse::<usize>().ok()?;
    if idx == 0 {
        return None;
    }
    Some(*widths.get(idx - 1).unwrap_or(&12700))
}

pub(super) fn parse_shape_with_widths(
    drawing_xml: &str,
    colors: &BTreeMap<String, String>,
    line_widths: &[u64],
) -> Option<NormalizedShape> {
    if !drawing_xml.contains("wps:wsp") {
        return None;
    }
    let anchor = if drawing_xml.contains("<wp:anchor") { "floating" } else { "inline" };
    // 尺寸：优先 wp:extent（画布尺寸），回退 a:ext。
    let extent_index = drawing_xml.find("wp:extent")?;
    let extent_tail = &drawing_xml[extent_index..];
    let extent_open = extent_tail.split('>').next().unwrap_or("");
    let width_emu = parse_emu(xml_attr(extent_open, "cx")).unwrap_or(0).max(0) as u64;
    let height_emu = parse_emu(xml_attr(extent_open, "cy")).unwrap_or(0).max(0) as u64;
    if width_emu == 0 || height_emu == 0 {
        return None;
    }

    // 位置：a:xfrm/a:off；缺失即 0。
    let (x_emu, y_emu, rotation_value, flip_h, flip_v) = match drawing_xml.find("a:xfrm") {
        Some(index) => {
            let tail = &drawing_xml[index..];
            let open = tail.split('>').next().unwrap_or("");
            let rotation = xml_attr(open, "rot")
                .and_then(|value| value.trim().parse::<i64>().ok());
            let flip_h = matches!(xml_attr(open, "flipH").as_deref(), Some("1") | Some("true"));
            let flip_v = matches!(xml_attr(open, "flipV").as_deref(), Some("1") | Some("true"));
            let off = find_first_child(&tail[open.len()..], "a:off");
            let off_attrs = off.map(|child| child.open_tag(&tail[open.len()..]));
            (
                off_attrs.and_then(|attrs| parse_emu(xml_attr(attrs, "x"))).unwrap_or(0),
                off_attrs.and_then(|attrs| parse_emu(xml_attr(attrs, "y"))).unwrap_or(0),
                rotation,
                flip_h,
                flip_v,
            )
        }
        None => (0, 0, None, false, false),
    };

    // 预设几何
    let geom_index = drawing_xml.find("a:prstGeom")?;
    let geom_tail = &drawing_xml[geom_index..];
    let geom_open = geom_tail.split('>').next().unwrap_or("");
    let mut preset = preset_of(xml_attr(geom_open, "prst")?.as_str())?.to_string();

    if preset == "line" && drawing_xml.contains(r#"<a:tailEnd type="triangle""#) { preset = "arrow".into(); }

    // 填充与描边（a:ln 内查找，避免误取描边颜色作为填充）
    let ln_start = drawing_xml.find("a:ln ").or_else(|| drawing_xml.find("a:ln>"));
    let fill_segment = match ln_start {
        Some(index) => &drawing_xml[..index],
        None => drawing_xml,
    };
    let fill_color = solid_fill_color(fill_segment)
        .or_else(|| style_ref_color(drawing_xml, "a:fillRef", colors));
    let (stroke_color, stroke_width_emu) = match ln_start {
        Some(index) => {
            let tail = &drawing_xml[index..];
            let open = tail.split('>').next().unwrap_or("");
            let width = parse_emu(xml_attr(open, "w")).map(|value| value.max(0) as u64);
            (
                solid_fill_color(&tail[open.len()..])
                    .or_else(|| style_ref_color(drawing_xml, "a:lnRef", colors)),
                width,
            )
        }
        None => (
            style_ref_color(drawing_xml, "a:lnRef", colors),
            style_ref_width(drawing_xml, line_widths),
        ),
    };

    let shape_id = drawing_xml
        .find("wp:docPr")
        .map(|index| &drawing_xml[index..])
        .and_then(|tail| xml_attr(tail.split('>').next().unwrap_or(""), "id"));

    Some(NormalizedShape {
        preset,
        anchor: anchor.to_string(),
        x_emu,
        y_emu,
        width_emu,
        height_emu,
        rotation_raw: rotation_value,
        flip_h,
        flip_v,
        fill_color,
        stroke_color,
        stroke_width_emu,
        text: textbox_text(drawing_xml),
        shape_id,
    })
}
