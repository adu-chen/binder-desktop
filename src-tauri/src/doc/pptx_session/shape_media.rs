//! PPTX session submodule: shape_media (mechanical extraction from the 8k-line monolith).
use super::*;

pub(crate) fn next_media_number(package: &Package) -> usize {
    let mut max_n = 0usize;
    for name in package.all_part_names() {
        if let Some(rest) = name.strip_prefix("ppt/media/image") {
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(n) = digits.parse::<usize>() {
                max_n = max_n.max(n);
            }
        }
    }
    max_n + 1
}

pub(crate) fn media_sha256(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Reuse an existing `ppt/media/*` part with byte-identical content and the same extension.
pub(crate) fn media_content_type(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        "emf" => Some("image/x-emf"),
        "wmf" => Some("image/x-wmf"),
        _ => None,
    }
}

/// `<a:extLst>` payload that lets PowerPoint treat the embedded part as an SVG picture.
pub(crate) fn svg_blip_ext(rid: &str) -> String {
    format!(
        r#"<a:extLst><a:ext uri="{{96DAC541-7B7A-43D3-8B79-37D633B846F1}}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="{rid}"/></a:ext></a:extLst>"#
    )
}

pub(crate) fn find_media_by_content(package: &Package, ext: &str, image_bytes: &[u8]) -> Option<String> {
    let suffix = format!(".{ext}");
    let wanted = media_sha256(image_bytes);
    for name in package.all_part_names() {
        if !name.starts_with("ppt/media/") || !name.to_ascii_lowercase().ends_with(&suffix) {
            continue;
        }
        if let Ok(existing) = package.read(&name) {
            if existing.len() == image_bytes.len() && media_sha256(&existing) == wanted {
                return Some(name);
            }
        }
    }
    None
}

/// Existing `/image` relationship of `slide_part` pointing at `media_part`.
pub(crate) fn find_image_rel_id(package: &Package, slide_part: &str, media_part: &str) -> Option<String> {
    let rels_path = rels_path_for(slide_part).ok()?;
    if !package.has_part(&rels_path) {
        return None;
    }
    let root = parse(&package.read(&rels_path).ok()?).ok()?;
    for rel in root.path(&["rel:Relationship"]) {
        let Ok(ty) = rel.attr("Type") else { continue };
        if !ty.ends_with("/image") {
            continue;
        }
        let Ok(tgt) = rel.attr("Target") else { continue };
        if let Ok(part) = resolve_rel_target(slide_part, tgt) {
            if part == media_part {
                return rel.attr("Id").ok().map(str::to_owned);
            }
        }
    }
    None
}

pub(crate) fn slide_references_rid(xml: &[u8], rid: &str) -> bool {
    let needle_embed = format!("r:embed=\"{rid}\"");
    let needle_link = format!("r:link=\"{rid}\"");
    let text = String::from_utf8_lossy(xml);
    text.contains(&needle_embed) || text.contains(&needle_link)
}

pub(crate) fn op_insert_picture(
    package: &mut Package,
    slide_part: &str,
    media_ext: &str,
    image_bytes: &[u8],
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
) -> Result<()> {
    let ext = media_ext.trim_start_matches('.').to_ascii_lowercase();
    let content_type =
        media_content_type(&ext).ok_or("unsupported image extension")?;
    if image_bytes.is_empty() || cx <= 0 || cy <= 0 {
        return Err("invalid image bytes or geometry".into());
    }
    // Byte-identical media is reused instead of appended to the package on every insert (B4).
    let media_part = match find_media_by_content(package, &ext, image_bytes) {
        Some(existing) => existing,
        None => {
            let media_num = next_media_number(package);
            let part = format!("ppt/media/image{media_num}.{ext}");
            package.set(part.clone(), image_bytes.to_vec())?;
            part
        }
    };

    // Ensure [Content_Types].xml has Default entry for this image extension.
    let ct_xml = package.read("[Content_Types].xml")?;
    let ct_root = parse(&ct_xml)?;
    let has_ext = ct_root
        .path(&["ct:Default"])
        .iter()
        .any(|d| d.attr("Extension").ok().is_some_and(|e| e.eq_ignore_ascii_case(&ext)));
    if !has_ext {
        let tag = format!("<Default Extension=\"{ext}\" ContentType=\"{content_type}\"/>");
        let mut out_ct = ct_xml.to_vec();
        let pos = ct_root.inner_span.end;
        out_ct.splice(pos..pos, tag.into_bytes());
        package.set("[Content_Types].xml".to_owned(), out_ct)?;
    }

    // Reuse an existing image relationship when the media part is already referenced.
    let rels_path = rels_path_for(slide_part)?;
    let existing_rid = find_image_rel_id(package, slide_part, &media_part);
    let rid = match existing_rid {
        Some(existing) => existing,
        None => {
            let rels_xml = package.read(&rels_path)?;
            let rels_root = parse(&rels_xml)?;
            let rid = next_rel_id(&rels_root);
            let rel_target = relative_target_between(slide_part, &media_part);
            let rel_tag = format!(
                "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/image\" Target=\"{rel_target}\"/>"
            );
            let mut out_rels = rels_xml.to_vec();
            let rel_pos = rels_root.inner_span.end;
            out_rels.splice(rel_pos..rel_pos, rel_tag.into_bytes());
            package.set(rels_path, out_rels)?;
            rid
        }
    };

    // Append <p:pic> to slide p:spTree.
    let slide_xml = package.read(slide_part)?;
    let slide_root = parse(&slide_xml)?;
    let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&slide_root) + 1;
    let svg_ext = if ext == "svg" { svg_blip_ext(&rid) } else { String::new() };
    let pic_xml = format!(
        "<p:pic><p:nvPicPr><p:cNvPr id=\"{next_id}\" name=\"Picture {next_id}\"/><p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{rid}\">{svg_ext}</a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>"
    );
    let mut out_slide = slide_xml.to_vec();
    let pos = sp_tree.inner_span.end;
    out_slide.splice(pos..pos, pic_xml.into_bytes());
    package.set(slide_part.to_owned(), out_slide)
}

pub(crate) fn op_set_geometry(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
    rot: Option<i64>,
) -> Result<()> {
    if cx <= 0 || cy <= 0 {
        return Err("geometry extent must be positive".into());
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let (wx, wy, wcx, wcy) = if target_ref.group_path.is_empty() {
        (x, y, cx, cy)
    } else {
        let affine = group_affine_for_path(&root, &target_ref.group_path)?;
        affine.invert_rect(x, y, cx, cy)
    };
    let node = find_target_node(&root, target_ref)?;
    let xfrm = node
        .path(&["p:spPr", "a:xfrm"])
        .into_iter()
        .next()
        .or_else(|| node.path(&["p:xfrm"]).into_iter().next())
        .ok_or("target object has no xfrm")?;
    let tag_name = if xfrm.name == "p:xfrm" {
        "p:xfrm"
    } else {
        "a:xfrm"
    };
    let rot_attr = match rot {
        Some(r) if r != 0 => format!(" rot=\"{r}\""),
        None => xfrm
            .attr("rot")
            .ok()
            .map(|r| format!(" rot=\"{r}\""))
            .unwrap_or_default(),
        _ => String::new(),
    };
    let flip_attr = |name: &str| {
        xfrm.attr(name)
            .ok()
            .map(|v| format!(" {name}=\"{v}\""))
            .unwrap_or_default()
    };
    let flip_attrs = format!(
        "{}{}",
        flip_attr("flipH"),
        flip_attr("flipV")
    );
    let ns = namespace_attrs_from_tag(&xml, &xfrm.outer_span);
    let replacement = format!(
        "<{tag_name}{ns}{rot_attr}{flip_attrs}><a:off x=\"{wx}\" y=\"{wy}\"/><a:ext cx=\"{wcx}\" cy=\"{wcy}\"/></{tag_name}>"
    );
    let mut out = xml.to_vec();
    out.splice(xfrm.outer_span.clone(), replacement.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn op_insert_textbox(
    package: &mut Package,
    slide_part: &str,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
    text: &str,
    text_direction: Option<&str>,
) -> Result<()> {
    validate_xml_text(text)?;
    if cx <= 0 || cy <= 0 {
        return Err("textbox extent must be positive".into());
    }
    if let Some(td) = text_direction {
        if !matches!(td, "horz" | "eaVert" | "vert" | "vert270") {
            return Err("invalid text direction (expected horz|eaVert|vert|vert270)".into());
        }
    }
    let vert_attr = match text_direction {
        Some(td) if td != "horz" => format!(" vert=\"{td}\""),
        _ => String::new(),
    };
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let sp_tree = one(root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&root) + 1;
    let escaped = quick_xml::escape::escape(text);
    let fragment = format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{next_id}\" name=\"TextBox {next_id}\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap=\"square\"{vert_attr}/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"1800\"/><a:t>{escaped}</a:t></a:r></a:p></p:txBody></p:sp>"
    );
    let mut out = xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out.splice(insert_at..insert_at, fragment.into_bytes());
    package.set(slide_part.to_owned(), out)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn op_insert_shape(
    package: &mut Package,
    slide_part: &str,
    preset: &str,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
    text: Option<&str>,
    fill_hex: Option<&str>,
    stroke_hex: Option<&str>,
) -> Result<()> {
    if !matches!(
        preset,
        "rect"
            | "roundRect"
            | "ellipse"
            | "triangle"
            | "rtTriangle"
            | "diamond"
            | "pentagon"
            | "hexagon"
            | "star5"
            | "rightArrow"
            | "leftArrow"
            | "upArrow"
            | "downArrow"
            | "leftRightArrow"
            | "line"
            | "flowChartProcess"
            | "flowChartDecision"
            | "flowChartTerminator"
            | "wedgeRoundRectCallout"
            | "cloud"
            | "heart"
            | "plus"
            | "chevron"
            | "homePlate"
    ) {
        return Err("unsupported shape preset".into());
    }
    if cx <= 0 || cy <= 0 {
        return Err("shape extent must be positive".into());
    }
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let sp_tree = one(root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&root) + 1;
    // Never interpolate caller-provided color text into XML: reuse the strict RGB validator so
    // malformed values are rejected instead of corrupting the slide part (B9).
    let fill_xml = match fill_hex {
        Some(hex) => format!(
            "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
            parse_rgb_hex(hex)?
        ),
        None => "<a:solidFill><a:srgbClr val=\"3B82F6\"/></a:solidFill>".to_owned(),
    };
    let ln_xml = match stroke_hex {
        Some(hex) => format!(
            "<a:ln><a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill></a:ln>",
            parse_rgb_hex(hex)?
        ),
        None => "<a:ln><a:noFill/></a:ln>".to_owned(),
    };
    let body_text = text.unwrap_or("");
    validate_xml_text(body_text)?;
    let escaped = quick_xml::escape::escape(body_text);
    let tx_xml = if body_text.is_empty() {
        "<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>".to_owned()
    } else {
        format!(
            "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"1600\"/><a:t>{escaped}</a:t></a:r></a:p></p:txBody>"
        )
    };
    let fragment = format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{next_id}\" name=\"Shape {next_id}\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"{preset}\"><a:avLst/></a:prstGeom>{fill_xml}{ln_xml}</p:spPr>{tx_xml}</p:sp>"
    );
    let mut out = xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out.splice(insert_at..insert_at, fragment.into_bytes());
    package.set(slide_part.to_owned(), out)
}

pub(crate) fn op_set_picture_crop(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    left_pct: f32,
    top_pct: f32,
    right_pct: f32,
    bottom_pct: f32,
) -> Result<()> {
    if !left_pct.is_finite()
        || !top_pct.is_finite()
        || !right_pct.is_finite()
        || !bottom_pct.is_finite()
    {
        return Err("crop percentages must be finite".into());
    }
    let l = (left_pct.clamp(0.0, 90.0) * 1000.0).round() as i64;
    let t = (top_pct.clamp(0.0, 90.0) * 1000.0).round() as i64;
    let r = (right_pct.clamp(0.0, 90.0) * 1000.0).round() as i64;
    let b = (bottom_pct.clamp(0.0, 90.0) * 1000.0).round() as i64;
    if l + r > 95_000 || t + b > 95_000 {
        return Err("crop sum exceeds 95%".into());
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let pic = find_target_node(&root, target_ref)?;
    if pic.name != "p:pic" {
        return Err("target object is not a picture".into());
    }
    let blip_fill = one(pic.path(&["p:blipFill"]))?;
    let src_rect_tag = format!("<a:srcRect l=\"{l}\" t=\"{t}\" r=\"{r}\" b=\"{b}\"/>");
    let mut out = xml.to_vec();
    if let Some(existing) = blip_fill.path(&["a:srcRect"]).into_iter().next() {
        out.splice(existing.outer_span.clone(), src_rect_tag.into_bytes());
    } else {
        let blip = one(blip_fill.path(&["a:blip"]))?;
        let pos = blip.outer_span.end;
        out.splice(pos..pos, src_rect_tag.into_bytes());
    }
    package.set(target_ref.slide_part.clone(), out)
}

pub(crate) fn op_reorder_object(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    action: &str,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let mut container = one(root.path(&["p:cSld", "p:spTree"]))?;
    for gid in &target_ref.group_path {
        container = one(
            container
                .children
                .iter()
                .filter(|c| {
                    c.name == "p:grpSp"
                        && c.path(&["p:nvGrpSpPr", "p:cNvPr"])
                            .iter()
                            .any(|n| n.attr("id").ok() == Some(gid.as_str()))
                })
                .collect(),
        )?;
    }
    let visual: Vec<&Node> = container
        .children
        .iter()
        .filter(|c| {
            matches!(
                c.name.as_str(),
                "p:sp" | "p:pic" | "p:graphicFrame" | "p:grpSp" | "p:cxnSp"
            )
        })
        .collect();
    if visual.len() <= 1 {
        return Ok(());
    }
    let idx = visual
        .iter()
        .position(|c| {
            let cnv = match c.name.as_str() {
                "p:sp" => c.path(&["p:nvSpPr", "p:cNvPr"]),
                "p:pic" => c.path(&["p:nvPicPr", "p:cNvPr"]),
                "p:graphicFrame" => c.path(&["p:nvGraphicFramePr", "p:cNvPr"]),
                "p:grpSp" => c.path(&["p:nvGrpSpPr", "p:cNvPr"]),
                "p:cxnSp" => c.path(&["p:nvCxnSpPr", "p:cNvPr"]),
                _ => Vec::new(),
            };
            cnv.iter()
                .any(|n| n.attr("id").ok() == Some(target_ref.shape_id.as_str()))
        })
        .ok_or("target object not found in container")?;

    let new_idx = match action {
        "front" => visual.len() - 1,
        "back" => 0,
        "forward" => (idx + 1).min(visual.len() - 1),
        "backward" => idx.saturating_sub(1),
        _ => return Err("unsupported z-order action".into()),
    };
    if new_idx == idx {
        return Ok(());
    }

    let mut slices: Vec<Vec<u8>> = visual
        .iter()
        .map(|n| xml[n.outer_span.clone()].to_vec())
        .collect();
    let moved = slices.remove(idx);
    slices.insert(new_idx, moved);

    let region_start = visual.first().unwrap().outer_span.start;
    let region_end = visual.last().unwrap().outer_span.end;
    let mut rebuilt = Vec::with_capacity(region_end - region_start);
    for s in slices {
        rebuilt.extend_from_slice(&s);
    }
    let mut out = xml.to_vec();
    out.splice(region_start..region_end, rebuilt);
    package.set(target_ref.slide_part.clone(), out)
}


/// Replace an existing attribute value on a node's start tag (attribute must exist).
pub(crate) fn replace_attr_value(xml: &[u8], node: &Node, name: &str, value: &str) -> Result<Vec<u8>> {
    let tag_start = node.outer_span.start;
    let tag_end = node.inner_span.start;
    if tag_end <= tag_start || tag_end > xml.len() {
        return Err("invalid start tag span".into());
    }
    let open_tag = std::str::from_utf8(&xml[tag_start..tag_end])?;
    let span = open_tag_attr_span(open_tag, name).ok_or_else(|| format!("missing {name}"))?;
    let escaped = quick_xml::escape::escape(value);
    let replaced = format!("{name}=\"{escaped}\"");
    let mut out = xml.to_vec();
    out.splice(
        tag_start + span.start..tag_start + span.end,
        replaced.into_bytes(),
    );
    Ok(out)
}

/// `(a:off node, a:ext node)` of a shape / graphicFrame / group.
pub(crate) fn xfrm_off_ext<'a>(node: &'a Node) -> Option<(&'a Node, &'a Node)> {
    let (off_path, ext_path): (&[&str], &[&str]) = match node.name.as_str() {
        "p:graphicFrame" => (&["p:xfrm", "a:off"], &["p:xfrm", "a:ext"]),
        "p:grpSp" => (&["p:grpSpPr", "a:xfrm", "a:off"], &["p:grpSpPr", "a:xfrm", "a:ext"]),
        _ => (&["p:spPr", "a:xfrm", "a:off"], &["p:spPr", "a:xfrm", "a:ext"]),
    };
    let off = node.path(off_path).into_iter().next()?;
    let ext = node.path(ext_path).into_iter().next()?;
    Some((off, ext))
}

pub(crate) fn op_group_objects(
    package: &mut Package,
    slide_part: &str,
    targets: &[SlideObjectRef],
) -> Result<()> {
    if targets.len() < 2 {
        return Err("grouping requires at least two objects".into());
    }
    for target in targets {
        if target.slide_part != slide_part {
            return Err("group targets must belong to the same slide".into());
        }
        if !target.group_path.is_empty() {
            return Err("grouping objects that are already inside a group is unsupported".into());
        }
    }
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let _ = one(root.path(&["p:cSld", "p:spTree"]))?;

    let mut boxes = Vec::new();
    for target in targets {
        let node = find_target_node(&root, target)?;
        if node.name == "p:grpSp" {
            return Err("nesting a group inside a group is unsupported".into());
        }
        let (x, y, cx, cy, rot) = extract_xfrm(node);
        if rot != 0 {
            return Err("grouping rotated objects is unsupported".into());
        }
        if cx <= 0 || cy <= 0 {
            return Err("group target has empty extent".into());
        }
        boxes.push((node, x, y, cx, cy));
    }

    let min_x = boxes.iter().map(|b| b.1).min().ok_or("empty group")?;
    let min_y = boxes.iter().map(|b| b.2).min().ok_or("empty group")?;
    let max_x = boxes.iter().map(|b| b.1 + b.3).max().ok_or("empty group")?;
    let max_y = boxes.iter().map(|b| b.2 + b.4).max().ok_or("empty group")?;
    let bbox_cx = max_x - min_x;
    let bbox_cy = max_y - min_y;
    if bbox_cx <= 0 || bbox_cy <= 0 {
        return Err("group bounding box is empty".into());
    }

    let new_id = max_shape_id(&root) + 1;
    // Identity mapping: chOff/chExt mirror off/ext, so children keep their slide coordinates.
    let mut group = format!(
        "<p:grpSp><p:nvGrpSpPr><p:cNvPr id=\"{new_id}\" name=\"Group {new_id}\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"{min_x}\" y=\"{min_y}\"/><a:ext cx=\"{bbox_cx}\" cy=\"{bbox_cy}\"/><a:chOff x=\"{min_x}\" y=\"{min_y}\"/><a:chExt cx=\"{bbox_cx}\" cy=\"{bbox_cy}\"/></a:xfrm></p:grpSpPr>"
    );
    for (node, _, _, _, _) in &boxes {
        group.push_str(std::str::from_utf8(&xml[node.outer_span.clone()])?);
    }
    group.push_str("</p:grpSp>");

    let mut spans: Vec<Range<usize>> = boxes
        .iter()
        .map(|(node, _, _, _, _)| node.outer_span.clone())
        .collect();
    spans.sort_by_key(|span| span.start);
    let insert_at = spans.first().ok_or("empty group")?.start;
    let mut out = xml.to_vec();
    for span in spans.iter().rev() {
        out.splice(span.clone(), std::iter::empty());
    }
    out.splice(insert_at..insert_at, group.into_bytes());
    package.set(slide_part.to_owned(), out)
}

pub(crate) fn op_ungroup_objects(package: &mut Package, target: &SlideObjectRef) -> Result<()> {
    let group_id = target
        .group_path
        .first()
        .ok_or("target is not inside a group")?
        .clone();
    if target.group_path.len() > 1 {
        return Err("ungrouping nested groups is unsupported".into());
    }
    let xml = package.read(&target.slide_part)?;
    let root = parse(&xml)?;
    let sp_tree = one(root.path(&["p:cSld", "p:spTree"]))?;
    let group = one(
        sp_tree
            .children
            .iter()
            .filter(|child| {
                child.name == "p:grpSp"
                    && child
                        .path(&["p:nvGrpSpPr", "p:cNvPr"])
                        .iter()
                        .any(|n| n.attr("id").ok() == Some(group_id.as_str()))
            })
            .collect(),
    )?;

    let xfrm = one(group.path(&["p:grpSpPr", "a:xfrm"]))?;
    let read_pair = |name: &str| -> (i64, i64) {
        xfrm
            .path(&[name])
            .first()
            .map(|n| {
                (
                    n.attr("x").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
                    n.attr("y").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
                )
            })
            .unwrap_or((0, 0))
    };
    let read_ext = |name: &str| -> (i64, i64) {
        xfrm
            .path(&[name])
            .first()
            .map(|n| {
                (
                    n.attr("cx").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
                    n.attr("cy").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
                )
            })
            .unwrap_or((0, 0))
    };
    let (gx, gy) = read_pair("a:off");
    let (gcx, gcy) = read_ext("a:ext");
    let (chx, chy) = read_pair("a:chOff");
    let (chcx, chcy) = read_ext("a:chExt");
    let rot = xfrm.attr("rot").ok().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    if rot != 0 {
        return Err("ungrouping rotated groups is unsupported".into());
    }
    let identity = gx == chx && gy == chy && gcx == chcx && gcy == chcy;
    let sx = if chcx > 0 { gcx as f64 / chcx as f64 } else { 1.0 };
    let sy = if chcy > 0 { gcy as f64 / chcy as f64 } else { 1.0 };

    let mut lifted = String::new();
    for child in &group.children {
        if !matches!(
            child.name.as_str(),
            "p:sp" | "p:pic" | "p:graphicFrame" | "p:grpSp"
        ) {
            continue;
        }
        if identity {
            lifted.push_str(std::str::from_utf8(&xml[child.outer_span.clone()])?);
            continue;
        }
        if child.name == "p:grpSp" {
            return Err("ungrouping scaled groups that contain nested groups is unsupported".into());
        }
        let (lx, ly, lcx, lcy, _) = extract_xfrm(child);
        let nx = gx + ((lx - chx) as f64 * sx).round() as i64;
        let ny = gy + ((ly - chy) as f64 * sy).round() as i64;
        let ncx = ((lcx as f64 * sx).round() as i64).max(1);
        let ncy = ((lcy as f64 * sy).round() as i64).max(1);
        let (off, ext) = xfrm_off_ext(child).ok_or("shape has no xfrm")?;
        let mut child_xml = xml.to_vec();
        child_xml = replace_attr_value(&child_xml, off, "x", &nx.to_string())?;
        child_xml = replace_attr_value(&child_xml, off, "y", &ny.to_string())?;
        child_xml = replace_attr_value(&child_xml, ext, "cx", &ncx.to_string())?;
        child_xml = replace_attr_value(&child_xml, ext, "cy", &ncy.to_string())?;
        lifted.push_str(std::str::from_utf8(&child_xml[child.outer_span.clone()])?);
    }
    if lifted.is_empty() {
        return Err("group has no ungroupable children".into());
    }

    let mut out = xml.to_vec();
    out.splice(group.outer_span.clone(), lifted.into_bytes());
    package.set(target.slide_part.clone(), out)
}

pub(crate) fn op_replace_picture(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    media_ext: &str,
    image_bytes: &[u8],
) -> Result<()> {
    let ext = media_ext.trim_start_matches('.').to_ascii_lowercase();
    let content_type =
        media_content_type(&ext).ok_or("unsupported image extension")?;
    if image_bytes.is_empty() {
        return Err("replacement image bytes cannot be empty".into());
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let pic = find_target_node(&root, target_ref)?;
    let blip = one(pic.path(&["p:blipFill", "a:blip"]))?;
    let old_rid = blip.attr("r:embed").ok().map(str::to_owned);
    let old_media = old_rid
        .as_deref()
        .and_then(|rid| target(package, &target_ref.slide_part, rid, "image").ok());

    // Byte-identical media is reused instead of appended on every replace (B4).
    let media_part = match find_media_by_content(package, &ext, image_bytes) {
        Some(existing) => existing,
        None => {
            let media_num = next_media_number(package);
            let part = format!("ppt/media/image{media_num}.{ext}");
            package.set(part.clone(), image_bytes.to_vec())?;
            part
        }
    };

    let ct_xml = package.read("[Content_Types].xml")?;
    let ct_root = parse(&ct_xml)?;
    let has_ext = ct_root
        .path(&["ct:Default"])
        .iter()
        .any(|d| d.attr("Extension").ok().is_some_and(|e| e.eq_ignore_ascii_case(&ext)));
    if !has_ext {
        let tag = format!("<Default Extension=\"{ext}\" ContentType=\"{content_type}\"/>");
        let mut out_ct = ct_xml.to_vec();
        let pos = ct_root.inner_span.end;
        out_ct.splice(pos..pos, tag.into_bytes());
        package.set("[Content_Types].xml".to_owned(), out_ct)?;
    }

    let new_rid = match find_image_rel_id(package, &target_ref.slide_part, &media_part) {
        Some(rid) => rid,
        None => {
            let rels_path = rels_path_for(&target_ref.slide_part)?;
            let rels_xml = package.read(&rels_path)?;
            let rels_root = parse(&rels_xml)?;
            let rid = next_rel_id(&rels_root);
            let rel_target = relative_target_between(&target_ref.slide_part, &media_part);
            let rel_tag = format!(
                "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/image\" Target=\"{rel_target}\"/>"
            );
            let mut out_rels = rels_xml.to_vec();
            out_rels.splice(rels_root.inner_span.end..rels_root.inner_span.end, rel_tag.into_bytes());
            package.set(rels_path, out_rels)?;
            rid
        }
    };

    let mut attrs = blip.attrs.clone();
    attrs.insert("r:embed".to_owned(), new_rid.clone());
    let attr_str: String = attrs
        .iter()
        .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
        .collect();
    // Drop any previous SVG extension so replacing an SVG with a raster does not keep a
    // stale svgBlip pointing at reclaimed media.
    let mut inner = String::new();
    for child in &blip.children {
        if child.name == "a:extLst" && child.path(&["a:ext", "asvg:svgBlip"]).len() > 0 {
            continue;
        }
        inner.push_str(std::str::from_utf8(&xml[child.outer_span.clone()])?);
    }
    if ext == "svg" {
        inner.push_str(&svg_blip_ext(&new_rid));
    }
    let ns = namespace_attrs_from_tag(&xml, &blip.outer_span);
    let rebuilt = if inner.is_empty() {
        format!("<a:blip{ns}{attr_str}/>")
    } else {
        format!("<a:blip{ns}{attr_str}>{inner}</a:blip>")
    };
    let mut out_slide = xml.to_vec();
    out_slide.splice(blip.outer_span.clone(), rebuilt.into_bytes());
    package.set(target_ref.slide_part.clone(), out_slide)?;

    // Reclaim the previous media part when it is no longer referenced.
    if let (Some(old_rid), Some(old_media)) = (old_rid, old_media) {
        if old_rid != new_rid && old_media != media_part {
            let updated = package.read(&target_ref.slide_part)?;
            if !slide_references_rid(&updated, &old_rid) {
                remove_relationship(package, &target_ref.slide_part, &old_rid)?;
                if package.has_part(&old_media) && !part_referenced_by_rels(package, &old_media) {
                    package.remove_part(&old_media);
                }
            }
        }
    }
    Ok(())
}


