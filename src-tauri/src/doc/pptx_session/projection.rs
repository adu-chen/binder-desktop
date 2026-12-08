//! PPTX session submodule: projection (mechanical extraction from the 8k-line monolith).
use super::*;

#[derive(Default)]
pub(crate) struct Node {
    pub(crate) name: String,
    pub(crate) attrs: BTreeMap<String, String>,
    pub(crate) children: Vec<Node>,
    pub(crate) text: Vec<Range<usize>>,
    pub(crate) outer_span: Range<usize>,
    pub(crate) inner_span: Range<usize>,
}

impl Node {
    pub(crate) fn attr(&self, name: &str) -> Result<&str> {
        self.attrs
            .get(name)
            .map(String::as_str)
            .ok_or_else(|| format!("missing {} on {}", name, self.name).into())
    }

    pub(crate) fn path(&self, path: &[&str]) -> Vec<&Node> {
        let mut current = vec![self];
        for name in path {
            current = current
                .into_iter()
                .flat_map(|n| n.children.iter())
                .filter(|n| n.name == *name)
                .collect();
        }
        current
    }

    pub(crate) fn graphic_frames(&self) -> Vec<&Node> {
        let mut frames = Vec::new();
        for child in &self.children {
            match child.name.as_str() {
                "p:graphicFrame" => frames.push(child),
                "p:grpSp" => frames.extend(child.graphic_frames()),
                _ => {}
            }
        }
        frames
    }

    pub(crate) fn span(&self) -> Result<Range<usize>> {
        if self.children.is_empty() && self.text.len() == 1 {
            Ok(self.text[0].clone())
        } else {
            Err("expected simple XML text".into())
        }
    }

    pub(crate) fn plain_text(&self, xml: &[u8]) -> String {
        let mut out = String::new();
        for (p_idx, p) in self.path(&["p:txBody", "a:p"]).iter().enumerate() {
            if p_idx > 0 {
                out.push('\n');
            }
            for t in p.path(&["a:r", "a:t"]) {
                if let Ok(span) = t.span() {
                    if let Ok(raw) = std::str::from_utf8(&xml[span]) {
                        if let Ok(unescaped) = quick_xml::escape::unescape(raw) {
                            out.push_str(&unescaped);
                        }
                    }
                }
            }
        }
        out
    }
}

pub(crate) fn one<T>(mut items: Vec<T>) -> Result<T> {
    if items.len() != 1 {
        return Err(format!("expected one match, got {}", items.len()).into());
    }
    Ok(items.pop().unwrap())
}

pub(crate) fn parse(xml: &[u8]) -> Result<Node> {
    let mut reader = NsReader::from_reader(xml);
    reader.expand_empty_elements(false);
    let mut stack = vec![Node::default()];
    loop {
        let start = reader.buffer_position();
        match reader.read_event()? {
            Event::Start(tag) => {
                if stack.len() >= 128 {
                    return Err("XML nesting exceeds session budget".into());
                }
                let inner_start = reader.buffer_position();
                let mut n = Node {
                    name: canonical(reader.resolve_element(tag.name()))?,
                    outer_span: start..inner_start,
                    inner_span: inner_start..inner_start,
                    ..Node::default()
                };
                for a in tag.attributes() {
                    let a = a?;
                    if a.key.as_ref() == b"xmlns" || a.key.as_ref().starts_with(b"xmlns:") {
                        continue;
                    }
                    let name = canonical(reader.resolve_attribute(a.key))?;
                    if n.attrs
                        .insert(name, a.unescape_value()?.into_owned())
                        .is_some()
                    {
                        return Err("duplicate expanded attribute".into());
                    }
                }
                stack.push(n);
            }
            Event::Empty(tag) => {
                if stack.len() >= 128 {
                    return Err("XML nesting exceeds session budget".into());
                }
                let end = reader.buffer_position();
                let mut n = Node {
                    name: canonical(reader.resolve_element(tag.name()))?,
                    outer_span: start..end,
                    inner_span: end..end,
                    ..Node::default()
                };
                for a in tag.attributes() {
                    let a = a?;
                    if a.key.as_ref() == b"xmlns" || a.key.as_ref().starts_with(b"xmlns:") {
                        continue;
                    }
                    let name = canonical(reader.resolve_attribute(a.key))?;
                    if n.attrs
                        .insert(name, a.unescape_value()?.into_owned())
                        .is_some()
                    {
                        return Err("duplicate expanded attribute".into());
                    }
                }
                stack.last_mut().ok_or("missing parent")?.children.push(n);
            }
            Event::Text(_) => stack
                .last_mut()
                .ok_or("missing parent")?
                .text
                .push(start..reader.buffer_position()),
            Event::End(_) => {
                let end = reader.buffer_position();
                let mut n = stack.pop().ok_or("missing element")?;
                n.outer_span.end = end;
                n.inner_span.end = start;
                stack.last_mut().ok_or("missing parent")?.children.push(n);
            }
            Event::Eof => break,
            Event::DocType(_) | Event::CData(_) => return Err("unsupported XML fixture".into()),
            _ => {}
        }
    }
    if stack.len() != 1 {
        return Err("incomplete XML".into());
    }
    one(stack.pop().unwrap().children)
}

pub(crate) fn rels_path_for(owner: &str) -> Result<String> {
    let file = Path::new(owner);
    let dir = file.parent().ok_or("missing parent")?;
    let rel = dir.join("_rels").join(format!(
        "{}.rels",
        file.file_name().ok_or("missing part")?.to_string_lossy()
    ));
    Ok(rel.to_str().ok_or("invalid relationship name")?.to_owned())
}

pub(crate) fn target(package: &Package, owner: &str, id: &str, kind: &str) -> Result<String> {
    let rel_path = rels_path_for(owner)?;
    let root = parse(&package.read(&rel_path)?)?;
    let link = one(
        root.path(&["rel:Relationship"])
            .into_iter()
            .filter(|r| r.attr("Id").ok() == Some(id))
            .collect(),
    )?;
    if link
        .attrs
        .get("TargetMode")
        .is_some_and(|mode| mode != "Internal")
        || link.attr("Type")? != format!("{OFFICE_RELS}/{kind}")
    {
        return Err("unsupported relationship".into());
    }
    resolve_rel_target(owner, link.attr("Target")?)
}

pub(crate) fn resolve_rel_target(owner: &str, rel_target: &str) -> Result<String> {
    let dir = Path::new(owner).parent().ok_or("missing parent")?;
    let mut normalized = if rel_target.starts_with('/') {
        std::path::PathBuf::new()
    } else {
        dir.to_path_buf()
    };
    for component in Path::new(rel_target.trim_start_matches('/')).components() {
        match component {
            Component::Normal(p) => normalized.push(p),
            Component::ParentDir if normalized.pop() => {}
            _ => return Err("invalid part path".into()),
        }
    }
    Ok(normalized.to_str().ok_or("invalid part name")?.into())
}

pub(crate) fn slide(package: &Package, page: usize) -> Result<String> {
    let main = package.office_part()?;
    let owner = main.as_str();
    let root = parse(&package.read(owner)?)?;
    let order = root.path(&["p:sldIdLst", "p:sldId"]);
    target(
        package,
        owner,
        order.get(page).ok_or("page out of range")?.attr("r:id")?,
        "slide",
    )
}

pub(crate) fn read_slide_notes(package: &Package, slide_part: &str) -> Result<String> {
    let rel_path = rels_path_for(slide_part)?;
    if !package.has_part(&rel_path) {
        return Ok(String::new());
    }
    let rel_root = parse(&package.read(&rel_path)?)?;
    let Some(notes_rel) = rel_root.path(&["rel:Relationship"]).into_iter().find(|r| {
        r.attr("Type").ok() == Some(concat!(
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
            "/notesSlide"
        ))
    }) else {
        return Ok(String::new());
    };
    let notes_path = resolve_rel_target(slide_part, notes_rel.attr("Target")?)?;
    let notes_xml = package.read(&notes_path)?;
    let notes_root = parse(&notes_xml)?;
    let mut chunks = Vec::new();
    for sp in notes_root.path(&["p:cSld", "p:spTree", "p:sp"]) {
        if sp
            .path(&["p:nvSpPr", "p:nvPr", "p:ph"])
            .iter()
            .any(|ph| ph.attr("type").ok() == Some("body"))
        {
            let text = sp.plain_text(&notes_xml);
            if !text.trim().is_empty() {
                chunks.push(text);
            }
        }
    }
    Ok(chunks.join("\n"))
}

pub(crate) fn extract_xfrm(node: &Node) -> (i64, i64, i64, i64, i64) {
    let xfrm = node
        .path(&["p:spPr", "a:xfrm"])
        .into_iter()
        .next()
        .or_else(|| node.path(&["p:xfrm"]).into_iter().next())
        .or_else(|| node.path(&["p:grpSpPr", "a:xfrm"]).into_iter().next());
    let Some(xnode) = xfrm else {
        return (0, 0, 0, 0, 0);
    };
    let (x, y) = xnode
        .path(&["a:off"])
        .first()
        .map(|o| {
            (
                o.attr("x").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
                o.attr("y").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
            )
        })
        .unwrap_or((0, 0));
    let (cx, cy) = xnode
        .path(&["a:ext"])
        .first()
        .map(|e| {
            (
                e.attr("cx").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
                e.attr("cy").ok().and_then(|v| v.parse().ok()).unwrap_or(0),
            )
        })
        .unwrap_or((0, 0));
    let rot = xnode
        .attr("rot")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    (x, y, cx, cy, rot)
}

pub(crate) fn extract_creation_id(nv_node: &Node) -> Option<String> {
    nv_node
        .path(&["a:extLst", "a:ext", "a16:creationId"])
        .first()
        .and_then(|n| n.attr("id").ok())
        .map(ToOwned::to_owned)
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Affine2D {
    ox: f64,
    oy: f64,
    sx: f64,
    sy: f64,
}

impl Affine2D {
    pub(crate) fn identity() -> Self {
        Self {
            ox: 0.0,
            oy: 0.0,
            sx: 1.0,
            sy: 1.0,
        }
    }

    pub(crate) fn compose_group(&self, grp_node: &Node) -> Self {
        let Some(xfrm) = grp_node.path(&["p:grpSpPr", "a:xfrm"]).into_iter().next() else {
            return *self;
        };
        let (gx, gy) = xfrm
            .path(&["a:off"])
            .first()
            .map(|o| {
                (
                    o.attr("x").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                    o.attr("y").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                )
            })
            .unwrap_or((0.0, 0.0));
        let (gcx, gcy) = xfrm
            .path(&["a:ext"])
            .first()
            .map(|e| {
                (
                    e.attr("cx").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                    e.attr("cy").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                )
            })
            .unwrap_or((0.0, 0.0));
        let (chx, chy) = xfrm
            .path(&["a:chOff"])
            .first()
            .map(|o| {
                (
                    o.attr("x").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                    o.attr("y").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                )
            })
            .unwrap_or((0.0, 0.0));
        let (chcx, chcy) = xfrm
            .path(&["a:chExt"])
            .first()
            .map(|e| {
                (
                    e.attr("cx").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                    e.attr("cy").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0),
                )
            })
            .unwrap_or((0.0, 0.0));
        let lsx = if chcx > 0.0 && gcx > 0.0 { gcx / chcx } else { 1.0 };
        let lsy = if chcy > 0.0 && gcy > 0.0 { gcy / chcy } else { 1.0 };
        // parent_coord = gx + (child_coord - chx) * lsx
        // world_coord  = self.ox + parent_coord * self.sx
        //              = (self.ox + (gx - chx * lsx) * self.sx) + child_coord * (self.sx * lsx)
        Self {
            ox: self.ox + (gx - chx * lsx) * self.sx,
            oy: self.oy + (gy - chy * lsy) * self.sy,
            sx: self.sx * lsx,
            sy: self.sy * lsy,
        }
    }

    pub(crate) fn apply_rect(&self, x: i64, y: i64, cx: i64, cy: i64) -> (i64, i64, i64, i64) {
        (
            (self.ox + (x as f64) * self.sx).round() as i64,
            (self.oy + (y as f64) * self.sy).round() as i64,
            ((cx as f64) * self.sx).round().max(0.0) as i64,
            ((cy as f64) * self.sy).round().max(0.0) as i64,
        )
    }

    pub(crate) fn invert_rect(&self, x: i64, y: i64, cx: i64, cy: i64) -> (i64, i64, i64, i64) {
        let inv_sx = if self.sx.abs() > 1e-9 { 1.0 / self.sx } else { 1.0 };
        let inv_sy = if self.sy.abs() > 1e-9 { 1.0 / self.sy } else { 1.0 };
        (
            (((x as f64) - self.ox) * inv_sx).round() as i64,
            (((y as f64) - self.oy) * inv_sy).round() as i64,
            ((cx as f64) * inv_sx).round().max(1.0) as i64,
            ((cy as f64) * inv_sy).round().max(1.0) as i64,
        )
    }
}

pub(crate) fn group_affine_for_path(root: &Node, group_path: &[String]) -> Result<Affine2D> {
    let mut container = one(root.path(&["p:cSld", "p:spTree"]))?;
    let mut affine = Affine2D::identity();
    for gid in group_path {
        let grp = one(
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
        affine = affine.compose_group(grp);
        container = grp;
    }
    Ok(affine)
}

#[derive(Default)]
pub(crate) struct TextStyleProjection {
    font_size_pt: Option<f32>,
    font_family: Option<String>,
    color_hex: Option<String>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strikethrough: Option<bool>,
    align: Option<String>,
}

pub(crate) fn on_off_attr(node: &Node, name: &str) -> Option<bool> {
    match node.attr(name).ok()? {
        "1" | "true" => Some(true),
        "0" | "false" => Some(false),
        _ => None,
    }
}

pub(crate) fn srgb_hex(node: &Node, path: &[&str]) -> Option<String> {
    let clr = node.path(path).into_iter().next()?;
    Some(format!("#{}", clr.attr("val").ok()?.to_ascii_uppercase()))
}

pub(crate) fn project_text_style(shape: &Node) -> TextStyleProjection {
    let mut out = TextStyleProjection::default();
    let rpr = shape
        .path(&["p:txBody", "a:p", "a:r", "a:rPr"])
        .into_iter()
        .next()
        .or_else(|| {
            shape
                .path(&["p:txBody", "a:p", "a:pPr", "a:defRPr"])
                .into_iter()
                .next()
        });
    if let Some(rpr) = rpr {
        if let Some(sz) = rpr.attr("sz").ok().and_then(|v| v.parse::<f32>().ok()) {
            out.font_size_pt = Some(sz / 100.0);
        }
        out.bold = on_off_attr(rpr, "b");
        out.italic = on_off_attr(rpr, "i");
        out.underline = rpr.attr("u").ok().map(|u| u != "none");
        out.strikethrough = rpr.attr("strike").ok().map(|s| s != "noStrike" && !s.is_empty());
        out.font_family = rpr
            .path(&["a:latin"])
            .into_iter()
            .next()
            .and_then(|n| n.attr("typeface").ok())
            .map(str::to_owned);
        out.color_hex = srgb_hex(rpr, &["a:solidFill", "a:srgbClr"]);
    }
    out.align = shape
        .path(&["p:txBody", "a:p", "a:pPr"])
        .into_iter()
        .next()
        .and_then(|n| n.attr("algn").ok())
        .map(str::to_owned);
    out
}

pub(crate) fn project_solid_fill(shape: &Node) -> Option<String> {
    let sp_pr = shape.path(&["p:spPr"]).into_iter().next()?;
    srgb_hex(sp_pr, &["a:solidFill", "a:srgbClr"])
}

pub(crate) fn project_stroke(shape: &Node) -> Option<String> {
    let sp_pr = shape.path(&["p:spPr"]).into_iter().next()?;
    let ln = sp_pr.path(&["a:ln"]).into_iter().next()?;
    if !ln.path(&["a:noFill"]).is_empty() {
        return None;
    }
    srgb_hex(ln, &["a:solidFill", "a:srgbClr"])
}

pub(crate) fn project_stroke_width(shape: &Node) -> Option<f64> {
    let sp_pr = shape.path(&["p:spPr"]).into_iter().next()?;
    let ln = sp_pr.path(&["a:ln"]).into_iter().next()?;
    let w = ln.attr("w").ok()?.parse::<f64>().ok()?;
    if w <= 0.0 {
        return None;
    }
    Some((w / 12700.0 * 100.0).round() / 100.0)
}

pub(crate) fn project_slide_background(root: &Node) -> Option<String> {
    let bg = root.path(&["p:cSld", "p:bg"]).into_iter().next()?;
    let bg_pr = bg.path(&["p:bgPr"]).into_iter().next()?;
    srgb_hex(bg_pr, &["a:solidFill", "a:srgbClr"])
}

pub(crate) fn project_transition_speed(root: &Node) -> Option<String> {
    let transition = root.path(&["p:transition"]).into_iter().next()?;
    let speed = transition.attr("spd").ok()?;
    matches!(speed, "slow" | "med" | "fast").then(|| speed.to_owned())
}

pub(crate) fn project_table_flags(frame: &Node) -> Option<TableStyleFlags> {
    let tbl_pr = frame
        .path(&["a:graphic", "a:graphicData", "a:tbl", "a:tblPr"])
        .into_iter()
        .next()?;
    Some(TableStyleFlags {
        first_row: on_off_attr(tbl_pr, "firstRow").unwrap_or(false),
        band_row: on_off_attr(tbl_pr, "bandRow").unwrap_or(false),
    })
}

pub(crate) fn project_slide_hidden(root: &Node) -> bool {
    root.attrs.get("show").is_some_and(|value| value == "0")
}

pub(crate) fn project_slide_transition(root: &Node) -> Option<String> {
    let transition = root.path(&["p:transition"]).into_iter().next()?;
    for name in [
        "p:fade", "p:push", "p:wipe", "p:cut", "p:cover", "p:dissolve", "p:zoom",
    ] {
        if !transition.path(&[name]).is_empty() {
            return Some(name.trim_start_matches("p:").to_owned());
        }
    }
    None
}

pub(crate) fn collect_objects(
    slide_part: &str,
    slide_xml: &[u8],
    container: &Node,
    group_path: &[String],
    affine: Affine2D,
    out: &mut Vec<SlideObjectProjection>,
) {
    for child in &container.children {
        match child.name.as_str() {
            "p:sp" => {
                let Some(cnv) = child.path(&["p:nvSpPr", "p:cNvPr"]).into_iter().next() else {
                    continue;
                };
                let Ok(shape_id) = cnv.attr("id") else {
                    continue;
                };
                let name = cnv.attr("name").unwrap_or("").to_owned();
                let is_title = child
                    .path(&["p:nvSpPr", "p:nvPr", "p:ph"])
                    .iter()
                    .any(|n| matches!(n.attr("type").ok(), Some("title" | "ctrTitle")));
                let is_txbox = child
                    .path(&["p:nvSpPr", "p:cNvSpPr"])
                    .iter()
                    .any(|n| n.attr("txBox").ok() == Some("1"));
                let kind = if is_title {
                    "title"
                } else if is_txbox {
                    "textbox"
                } else {
                    "shape"
                };
                let (lx, ly, lcx, lcy, rot) = extract_xfrm(child);
                let (x, y, cx, cy) = affine.apply_rect(lx, ly, lcx, lcy);
                let has_txbody = !child.path(&["p:txBody"]).is_empty();
                let text = if has_txbody {
                    Some(child.plain_text(slide_xml))
                } else {
                    None
                };
                let text_direction = child
                    .path(&["p:txBody", "a:bodyPr"])
                    .into_iter()
                    .next()
                    .and_then(|bp| bp.attr("vert").ok())
                    .filter(|v| matches!(*v, "eaVert" | "vert" | "vert270" | "wordArtVert"))
                    .map(|v| v.to_owned());
                let mut capabilities = vec![
                    "move_resize".to_owned(),
                    "delete".to_owned(),
                    "z_order".to_owned(),
                ];
                if has_txbody {
                    capabilities.push("edit_text".to_owned());
                }
                let object_hash = fnv1a_hex(&slide_xml[child.outer_span.clone()]);
                let style = project_text_style(child);
                out.push(SlideObjectProjection {
                    ref_id: SlideObjectRef {
                        slide_part: slide_part.to_owned(),
                        shape_id: shape_id.to_owned(),
                        creation_id: extract_creation_id(cnv),
                        group_path: group_path.to_vec(),
                        kind: kind.to_owned(),
                    },
                    name,
                    x,
                    y,
                    cx,
                    cy,
                    rot,
                    text,
                    text_direction,
                    font_size_pt: style.font_size_pt,
                    font_family: style.font_family,
                    color_hex: style.color_hex,
                    bold: style.bold,
                    italic: style.italic,
                    underline: style.underline,
                    strikethrough: style.strikethrough,
                    align: style.align,
                    fill_hex: project_solid_fill(child),
                    stroke_hex: project_stroke(child),
                    stroke_width_pt: project_stroke_width(child),
                    table_flags: None,
                    capabilities,
                    object_hash,
                });
            }
            "p:pic" => {
                let Some(cnv) = child.path(&["p:nvPicPr", "p:cNvPr"]).into_iter().next() else {
                    continue;
                };
                let Ok(shape_id) = cnv.attr("id") else {
                    continue;
                };
                let (lx, ly, lcx, lcy, rot) = extract_xfrm(child);
                let (x, y, cx, cy) = affine.apply_rect(lx, ly, lcx, lcy);
                let object_hash = fnv1a_hex(&slide_xml[child.outer_span.clone()]);
                out.push(SlideObjectProjection {
                    ref_id: SlideObjectRef {
                        slide_part: slide_part.to_owned(),
                        shape_id: shape_id.to_owned(),
                        creation_id: extract_creation_id(cnv),
                        group_path: group_path.to_vec(),
                        kind: "picture".to_owned(),
                    },
                    name: cnv.attr("name").unwrap_or("").to_owned(),
                    x,
                    y,
                    cx,
                    cy,
                    rot,
                    text: None,
                    text_direction: None,
                    font_size_pt: None,
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    fill_hex: None,
                    stroke_hex: project_stroke(child),
                    stroke_width_pt: project_stroke_width(child),
                    table_flags: None,
                    capabilities: vec![
                        "move_resize".to_owned(),
                        "delete".to_owned(),
                        "z_order".to_owned(),
                        "crop_picture".to_owned(),
                    ],
                    object_hash,
                });
            }
            "p:graphicFrame" => {
                let Some(cnv) = child
                    .path(&["p:nvGraphicFramePr", "p:cNvPr"])
                    .into_iter()
                    .next()
                else {
                    continue;
                };
                let Ok(shape_id) = cnv.attr("id") else {
                    continue;
                };
                let is_chart = !child
                    .path(&["a:graphic", "a:graphicData", "c:chart"])
                    .is_empty();
                let is_table = !child
                    .path(&["a:graphic", "a:graphicData", "a:tbl"])
                    .is_empty();
                let (kind, capabilities) = if is_chart {
                    (
                        "chart",
                        vec![
                            "edit_chart_data".to_owned(),
                            "move_resize".to_owned(),
                            "z_order".to_owned(),
                        ],
                    )
                } else if is_table {
                    (
                        "table",
                        vec![
                            "edit_table_cell".to_owned(),
                            "move_resize".to_owned(),
                            "z_order".to_owned(),
                        ],
                    )
                } else {
                    ("unsupported", vec![])
                };
                let (lx, ly, lcx, lcy, rot) = extract_xfrm(child);
                let (x, y, cx, cy) = affine.apply_rect(lx, ly, lcx, lcy);
                let object_hash = fnv1a_hex(&slide_xml[child.outer_span.clone()]);
                out.push(SlideObjectProjection {
                    ref_id: SlideObjectRef {
                        slide_part: slide_part.to_owned(),
                        shape_id: shape_id.to_owned(),
                        creation_id: extract_creation_id(cnv),
                        group_path: group_path.to_vec(),
                        kind: kind.to_owned(),
                    },
                    name: cnv.attr("name").unwrap_or("").to_owned(),
                    x,
                    y,
                    cx,
                    cy,
                    rot,
                    text: None,
                    text_direction: None,
                    font_size_pt: None,
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    fill_hex: None,
                    stroke_hex: None,
                    stroke_width_pt: None,
                    table_flags: project_table_flags(child),
                    capabilities,
                    object_hash,
                });
            }
            "p:grpSp" => {
                let Some(cnv) = child
                    .path(&["p:nvGrpSpPr", "p:cNvPr"])
                    .into_iter()
                    .next()
                else {
                    continue;
                };
                let Ok(gid) = cnv.attr("id") else {
                    continue;
                };
                let mut next_path = group_path.to_vec();
                next_path.push(gid.to_owned());
                let next_affine = affine.compose_group(child);
                collect_objects(slide_part, slide_xml, child, &next_path, next_affine, out);
            }
            _ => {}
        }
    }
}

