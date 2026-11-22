//! Write inline DrawingML shapes. Imported objects keep their original graphical content.
use quick_xml::events::BytesStart;
use serde::Deserialize;

use super::package::PackageBuilderState;
use super::shape_read::NormalizedShape;
use super::xml::{extract_tag_name, find_xml_tag_end};
use super::{convert_fail, IpcError};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ShapeGeometry {
    preset: String,
    anchor: String,
    width: f64,
    height: f64,
    rotation: Option<f64>,
    shape_id: Option<String>,
    fill_color: Option<String>,
    stroke_color: Option<String>,
    stroke_width_px: Option<f64>,
}

impl From<&NormalizedShape> for ShapeGeometry {
    fn from(shape: &NormalizedShape) -> Self {
        Self {
            preset: shape.preset.clone(),
            anchor: shape.anchor.clone(),
            width: shape.width_emu as f64 / 9525.0,
            height: shape.height_emu as f64 / 9525.0,
            rotation: shape.rotation_raw.map(|r| r as f64 / 60000.0),
            shape_id: shape.shape_id.clone(),
            fill_color: shape.fill_color.clone(),
            stroke_color: shape.stroke_color.clone(),
            stroke_width_px: shape.stroke_width_emu.map(|w| w as f64 / 9525.0),
        }
    }
}

fn patch_geometry_tag(
    xml: &mut String,
    name: &str,
    attrs: &[(&str, String)],
) -> Result<(), IpcError> {
    let needle = format!("<{name}");
    let mut tags = xml.match_indices(&needle).filter_map(|(start, _)| {
        let end = find_xml_tag_end(xml, start)?;
        (extract_tag_name(&xml[start..end]) == name).then_some(start..end)
    });
    let range = tags
        .next()
        .ok_or_else(|| convert_fail(format!("形状缺少 {name}")))?;
    if tags.next().is_some() {
        return Err(convert_fail(format!("复合形状的 {name} 不唯一")));
    }
    let open = &xml[range.clone()];
    let empty = open.ends_with("/>");
    let content = open[1..open.len() - if empty { 2 } else { 1 }].trim_end();
    let mut tag = BytesStart::new(name);
    for attr in BytesStart::from_content(content, name.len()).attributes() {
        let attr = attr.map_err(|e| convert_fail(e.to_string()))?;
        if !attrs
            .iter()
            .any(|(key, _)| key.as_bytes() == attr.key.as_ref())
        {
            tag.push_attribute(attr);
        }
    }
    for (key, value) in attrs {
        tag.push_attribute((*key, value.as_str()));
    }
    let tag = std::str::from_utf8(&tag).map_err(|e| convert_fail(e.to_string()))?;
    xml.replace_range(range, &format!("<{tag}{}>", if empty { "/" } else { "" }));
    Ok(())
}

/// Apply explicit solid paints at their DrawingML positions while retaining geometry, effects and arrowheads.
fn patch_paint(
    xml: &mut String,
    parent: &str,
    child: &str,
    replacement: &str,
) -> Result<(), IpcError> {
    use super::xml::direct_child_elements;
    let prefix = format!("<{parent}");
    let offset = xml
        .match_indices(&prefix)
        .find_map(|(i, _)| {
            let end = find_xml_tag_end(xml, i)?;
            (extract_tag_name(&xml[i..end]) == parent).then_some(i)
        })
        .ok_or_else(|| convert_fail(format!("形状缺少 {parent}")))?;
    let tail = &xml[offset..];
    let root = direct_child_elements(tail)
        .into_iter()
        .next()
        .ok_or_else(|| convert_fail("形状属性 XML 无效"))?;
    if root.self_closing {
        let open = root.open_tag(tail).trim_end_matches("/>");
        let expanded = format!("{open}>{replacement}</{parent}>");
        xml.replace_range(offset..offset + root.close_end, &expanded);
        return Ok(());
    }
    let inner = root.inner_xml(tail);
    let children = direct_child_elements(inner);
    let is_fill = |name: &str| {
        matches!(
            name,
            "a:noFill" | "a:solidFill" | "a:gradFill" | "a:blipFill" | "a:pattFill" | "a:grpFill"
        )
    };
    let base = offset + root.inner_start;
    if let Some(old) = children
        .iter()
        .find(|el| el.name == child || (child == "a:solidFill" && is_fill(&el.name)))
    {
        xml.replace_range(base + old.open_start..base + old.close_end, replacement);
    } else {
        let before = children.iter().find(|el| match parent {
            "a:ln" => true,
            _ => {
                !matches!(el.name.as_str(), "a:xfrm" | "a:prstGeom" | "a:custGeom")
                    && (child == "a:solidFill" || !is_fill(&el.name))
            }
        });
        xml.insert_str(
            base + before.map_or(inner.len(), |el| el.open_start),
            replacement,
        );
    }
    Ok(())
}

fn solid_color(color: &str) -> String {
    format!(r#"<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>"#)
}

pub(super) fn write_shape(
    shape: &ShapeGeometry,
    original: Option<&str>,
    state: &mut PackageBuilderState,
) -> Result<String, IpcError> {
    if ![shape.width, shape.height]
        .iter()
        .all(|v| v.is_finite() && *v > 0.0 && *v * 9525.0 <= 2147483647.0)
    {
        return Err(convert_fail("形状尺寸超出范围"));
    }
    let cx = (shape.width * 9525.0).round() as u64;
    let cy = (shape.height * 9525.0).round() as u64;
    let angle = shape.rotation.unwrap_or(0.0);
    if !angle.is_finite() {
        return Err(convert_fail("形状旋转值无效"));
    }
    let rot = (angle * 60000.0).round() as i64;
    let color = |raw: &str| {
        super::units::normalize_hex_color(raw).ok_or_else(|| convert_fail("形状颜色无效"))
    };
    let fill = shape.fill_color.as_deref().map(color).transpose()?;
    let stroke = shape.stroke_color.as_deref().map(color).transpose()?;
    if shape
        .stroke_width_px
        .is_some_and(|w| !w.is_finite() || !(0.0..=1000.0).contains(&w))
    {
        return Err(convert_fail("形状描边宽度无效"));
    }
    let weight = shape.stroke_width_px.map(|w| (w * 9525.0).round() as u64);
    if let Some(raw) = original {
        let source = super::shape_read::parse_shape_with_widths(
            raw,
            &state.shape_theme.colors,
            &state.shape_theme.line_widths,
        )
        .ok_or_else(|| convert_fail("无法定位原始形状"))?;
        if shape.shape_id.is_some() && source.shape_id != shape.shape_id
            || source.preset != shape.preset
            || source.anchor != shape.anchor
        {
            return Err(convert_fail("原始形状与编辑对象不一致"));
        }
        // 投影精度为 0.01 px，单纯格式转换不应重写原始 EMU。
        let resized = source.width_emu.abs_diff(cx) > 48 || source.height_emu.abs_diff(cy) > 48;
        let rotated = source.rotation_raw.unwrap_or(0) != rot;
        let new_fill = fill
            .as_ref()
            .filter(|c| Some(c.as_str()) != source.fill_color.as_deref());
        let new_stroke = stroke
            .as_ref()
            .filter(|c| Some(c.as_str()) != source.stroke_color.as_deref());
        let new_weight = weight.filter(|w| {
            source
                .stroke_width_emu
                .is_none_or(|old| old.abs_diff(*w) > 48)
        });
        if !resized
            && !rotated
            && new_fill.is_none()
            && new_stroke.is_none()
            && new_weight.is_none()
        {
            return Ok(raw.to_owned());
        }
        if source.anchor != "inline" {
            return Err(convert_fail("浮动形状的几何属性受保护"));
        }
        let mut xml = raw.to_owned();
        if resized {
            let attrs = [("cx", cx.to_string()), ("cy", cy.to_string())];
            patch_geometry_tag(&mut xml, "wp:extent", &attrs)?;
            patch_geometry_tag(&mut xml, "a:ext", &attrs)?;
        }
        if rotated {
            patch_geometry_tag(&mut xml, "a:xfrm", &[("rot", rot.to_string())])?;
        }
        if let Some(paint) = new_fill {
            patch_paint(&mut xml, "wps:spPr", "a:solidFill", &solid_color(paint))?;
        }
        if new_stroke.is_some() || new_weight.is_some() {
            let has_line = xml.match_indices("<a:ln").any(|(i, _)| {
                find_xml_tag_end(&xml, i)
                    .is_some_and(|end| extract_tag_name(&xml[i..end]) == "a:ln")
            });
            if !has_line {
                patch_paint(&mut xml, "wps:spPr", "a:ln", "<a:ln/>")?;
            }
            if let Some(paint) = new_stroke {
                patch_paint(&mut xml, "a:ln", "a:solidFill", &solid_color(paint))?;
            }
            if let Some(w) = new_weight {
                patch_geometry_tag(&mut xml, "a:ln", &[("w", w.to_string())])?;
            }
        }
        return Ok(xml);
    }
    if shape.anchor != "inline" {
        return Err(convert_fail("新建形状只支持行内锚定"));
    }
    let preset = match shape.preset.as_str() {
        "rect" | "roundRect" | "ellipse" | "line" => shape.preset.as_str(),
        "arrow" => "line",
        _ => return Err(convert_fail("无法新建此预设形状")),
    };
    let tip = if shape.preset == "arrow" {
        r#"<a:tailEnd type="triangle"/>"#
    } else {
        ""
    };
    let fill = fill.as_deref().unwrap_or("E0F2FE");
    let stroke = stroke.as_deref().unwrap_or("0369A1");
    let weight = weight.unwrap_or(9525);
    let id = state.alloc_doc_pr_id();
    Ok(format!(
        r#"<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{id}" name="Shape {id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:cNvSpPr/><wps:spPr><a:xfrm rot="{rot}"><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="{preset}"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{fill}"/></a:solidFill><a:ln w="{weight}"><a:solidFill><a:srgbClr val="{stroke}"/></a:solidFill>{tip}</a:ln></wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#
    ))
}
