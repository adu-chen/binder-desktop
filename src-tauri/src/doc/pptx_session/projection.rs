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

/// Cell rectangles for a `p:graphicFrame` table, in slide EMU.
///
/// The declared grid (`gridCol@w` + `tr@h`) is scaled proportionally into the
/// frame's projected bbox. `hMerge`/`vMerge` continuation cells are skipped so
/// every returned rect is a real editable origin cell with its span attached.
pub(crate) fn project_table_cells(
    frame: &Node,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
) -> Vec<TableCellRect> {
    let Some(tbl) = frame
        .path(&["a:graphic", "a:graphicData", "a:tbl"])
        .into_iter()
        .next()
    else {
        return Vec::new();
    };
    let rows = tbl.path(&["a:tr"]);
    if rows.is_empty() || cx <= 0 || cy <= 0 {
        return Vec::new();
    }
    let declared_w: Vec<i64> = tbl
        .path(&["a:tblGrid", "a:gridCol"])
        .iter()
        .map(|n| n.attr("w").ok().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0))
        .collect();
    // Grid width falls back to the widest declared row so a malformed/absent
    // `tblGrid` still yields proportional hit rects instead of vanishing.
    let col_count = declared_w.len().max(
        rows.iter()
            .map(|tr| tr.path(&["a:tc"]).len())
            .max()
            .unwrap_or(0),
    );
    if col_count == 0 {
        return Vec::new();
    }
    let col_w: Vec<i64> = if declared_w.len() == col_count && declared_w.iter().all(|w| *w > 0) {
        declared_w
    } else {
        vec![1; col_count]
    };
    let declared_h: Vec<i64> = rows
        .iter()
        .map(|tr| tr.attr("h").ok().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0))
        .collect();
    let row_h: Vec<i64> = if declared_h.iter().all(|h| *h > 0) {
        declared_h
    } else {
        vec![1; rows.len()]
    };
    let total_w: i64 = col_w.iter().sum();
    let total_h: i64 = row_h.iter().sum();
    if total_w <= 0 || total_h <= 0 {
        return Vec::new();
    }
    let scale = |offset: i64, total_declared: i64, projected: i64| -> i64 {
        offset.saturating_mul(projected).saturating_add(total_declared / 2) / total_declared
    };

    let mut cells = Vec::new();
    let mut row_offset = 0i64;
    for (row_index, tr) in rows.iter().enumerate() {
        let mut col_offset = 0i64;
        let mut grid_col = 0usize;
        for tc in tr.path(&["a:tc"]) {
            if grid_col >= col_count {
                break;
            }
            let col_span = tc
                .attr("gridSpan")
                .ok()
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .clamp(1, col_count - grid_col);
            let row_span = tc
                .attr("rowSpan")
                .ok()
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .clamp(1, rows.len() - row_index);
            let span_w: i64 = col_w[grid_col..grid_col + col_span].iter().sum();
            let span_h: i64 = row_h[row_index..row_index + row_span].iter().sum();
            let is_continuation = on_off_attr(tc, "hMerge").unwrap_or(false)
                || on_off_attr(tc, "vMerge").unwrap_or(false);
            if !is_continuation {
                cells.push(TableCellRect {
                    row: row_index,
                    col: grid_col,
                    row_span,
                    col_span,
                    x: x + scale(col_offset, total_w, cx),
                    y: y + scale(row_offset, total_h, cy),
                    cx: scale(span_w, total_w, cx),
                    cy: scale(span_h, total_h, cy),
                });
            }
            col_offset += span_w;
            grid_col += col_span;
        }
        row_offset += row_h[row_index];
    }
    cells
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
                    table_cells: Vec::new(),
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
                    table_cells: Vec::new(),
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
                    table_cells: project_table_cells(child, x, y, cx, cy),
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


// ===== PPT-1.3 inspection surface (read-only projections consumed by ag/) =====

#[derive(Debug, Clone)]
pub(crate) struct RelEdge {
    pub(crate) id: String,
    pub(crate) kind: String,
    pub(crate) target: String,
}

pub(crate) fn rel_edges(package: &Package, owner: &str) -> Result<Vec<RelEdge>> {
    let rp = rels_path_for(owner)?;
    if !package.has_part(&rp) {
        return Ok(Vec::new());
    }
    let xml = package.read(&rp)?;
    let root = parse(&xml)?;
    let mut out = Vec::new();
    for rel in root.path(&["rel:Relationship"]) {
        let id = rel.attr("Id")?.to_owned();
        let ty = rel.attr("Type")?;
        let kind = ty.rsplit('/').next().unwrap_or(ty).to_owned();
        let raw = rel.attr("Target")?;
        let external = rel
            .attrs
            .get("TargetMode")
            .is_some_and(|mode| mode != "Internal");
        let target = if external {
            raw.to_owned()
        } else {
            resolve_rel_target(owner, raw)?
        };
        out.push(RelEdge { id, kind, target });
    }
    Ok(out)
}

fn part_display_name(root: &Node) -> String {
    root.path(&["p:cSld"])
        .first()
        .and_then(|n| n.attr("name").ok())
        .unwrap_or_default()
        .to_owned()
}

fn raw_text(node: &Node, xml: &[u8]) -> String {
    fn walk(node: &Node, xml: &[u8], out: &mut String) {
        for child in &node.children {
            if child.name == "a:t" {
                if let Ok(span) = child.span() {
                    if let Ok(raw) = std::str::from_utf8(&xml[span]) {
                        out.push_str(
                            &quick_xml::escape::unescape(raw).unwrap_or_else(|_| raw.into()),
                        );
                    }
                }
            } else {
                walk(child, xml, out);
            }
        }
    }
    let mut out = String::new();
    walk(node, xml, &mut out);
    out
}

fn placeholder_json(sp: &Node) -> Option<serde_json::Value> {
    let ph = sp.path(&["p:nvSpPr", "p:nvPr", "p:ph"]).into_iter().next()?;
    let name = sp
        .path(&["p:nvSpPr", "p:cNvPr"])
        .first()
        .and_then(|n| n.attr("name").ok())
        .unwrap_or_default();
    Some(serde_json::json!({
        "type": ph.attrs.get("type").cloned().unwrap_or_else(|| "body".to_owned()),
        "idx": ph.attrs.get("idx").and_then(|v| v.parse::<u32>().ok()),
        "name": name,
    }))
}

fn paragraphs_json(sp: &Node, xml: &[u8]) -> Vec<serde_json::Value> {
    let mut out = Vec::new();
    for p in sp.path(&["p:txBody", "a:p"]) {
        let ppr = p.path(&["a:pPr"]).into_iter().next();
        let bullet = match ppr {
            Some(n) if !n.path(&["a:buNone"]).is_empty() => "none",
            Some(n) if !n.path(&["a:buAutoNum"]).is_empty() => "number",
            Some(n) if !n.path(&["a:buChar"]).is_empty() => "bullet",
            _ => "inherit",
        };
        let mut runs = Vec::new();
        for r in p.path(&["a:r"]) {
            let rpr = r.path(&["a:rPr"]).into_iter().next();
            let color = rpr
                .and_then(|n| n.path(&["a:solidFill", "a:srgbClr"]).into_iter().next())
                .and_then(|n| n.attr("val").ok());
            let font = rpr
                .and_then(|n| n.path(&["a:latin"]).into_iter().next())
                .and_then(|n| n.attr("typeface").ok());
            runs.push(serde_json::json!({
                "text": raw_text(r, xml),
                "fontSizePt": rpr.and_then(|n| n.attr("sz").ok()).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 100.0),
                "bold": rpr.and_then(|n| n.attr("b").ok()).map(|v| v == "1" || v.eq_ignore_ascii_case("true")),
                "italic": rpr.and_then(|n| n.attr("i").ok()).map(|v| v == "1" || v.eq_ignore_ascii_case("true")),
                "underline": rpr.and_then(|n| n.attr("u").ok()).map(|v| v != "none"),
                "strikethrough": rpr.and_then(|n| n.attr("strike").ok()).map(|v| v != "noStrike"),
                "colorHex": color,
                "fontFamily": font,
            }));
        }
        out.push(serde_json::json!({
            "level": ppr.and_then(|n| n.attr("lvl").ok()).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0),
            "align": ppr.and_then(|n| n.attr("algn").ok()),
            "bullet": bullet,
            "lineSpacing": ppr
                .and_then(|n| n.path(&["a:lnSpc", "a:spcPct"]).into_iter().next())
                .and_then(|n| n.attr("val").ok())
                .and_then(|v| v.parse::<f64>().ok())
                .map(|v| v / 100_000.0),
            "runs": runs,
        }));
    }
    out
}

fn table_json(sp: &Node, xml: &[u8]) -> Option<serde_json::Value> {
    let frame = if sp.name == "p:graphicFrame" {
        sp
    } else {
        sp.path(&["p:graphicFrame"]).into_iter().next()?
    };
    let tbl = frame
        .path(&["a:graphic", "a:graphicData", "a:tbl"])
        .into_iter()
        .next()?;
    let rows = tbl.path(&["a:tr"]);
    let grid: Vec<serde_json::Value> = rows
        .iter()
        .map(|tr| {
            let cells: Vec<serde_json::Value> = tr
                .path(&["a:tc"])
                .iter()
                .map(|tc| {
                    serde_json::json!({
                        "text": raw_text(tc, xml),
                        "gridSpan": tc.attr("gridSpan").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(1),
                        "rowSpan": tc.attr("rowSpan").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(1),
                        "hMerge": tc.attr("hMerge").ok().map(|v| v == "1" || v.eq_ignore_ascii_case("true")).unwrap_or(false),
                        "vMerge": tc.attr("vMerge").ok().map(|v| v == "1" || v.eq_ignore_ascii_case("true")).unwrap_or(false),
                        "fillHex": tc.path(&["a:tcPr", "a:solidFill", "a:srgbClr"]).first().and_then(|n| n.attr("val").ok()),
                    })
                })
                .collect();
            serde_json::json!({ "cells": cells })
        })
        .collect();
    Some(serde_json::json!({
        "rows": rows.len(),
        "cols": grid.first().and_then(|r| r["cells"].as_array().map(|c| c.len())).unwrap_or(0),
        "grid": grid,
    }))
}

fn chart_json(package: &Package, slide_part: &str, sp: &Node) -> Option<serde_json::Value> {
    let frame = if sp.name == "p:graphicFrame" {
        sp
    } else {
        sp.path(&["p:graphicFrame"]).into_iter().next()?
    };
    let rid = frame
        .path(&["a:graphic", "a:graphicData", "c:chart"])
        .into_iter()
        .next()?
        .attrs
        .get("r:id")
        .cloned()?;
    let edges = rel_edges(package, slide_part).ok()?;
    let chart_part = edges.iter().find(|e| e.id == rid)?.target.clone();
    let xml = package.read(&chart_part).ok()?;
    let root = parse(&xml).ok()?;
    let plot = root.path(&["c:chart", "c:plotArea"]).into_iter().next()?;
    let plot_kind_node = plot.children.iter().find(|n| n.name.ends_with("Chart"))?;
    let kind = plot_kind_node
        .name
        .trim_start_matches("c:")
        .trim_end_matches("Chart")
        .to_owned();
    let series_nodes = plot_kind_node.path(&["c:ser"]);
    let categories: Vec<String> = series_nodes
        .first()
        .map(|s| {
            s.path(&["c:cat"])
                .into_iter()
                .flat_map(|cat| {
                    cat.path(&["c:strLit", "c:pt"])
                        .into_iter()
                        .chain(cat.path(&["c:numLit", "c:pt"]))
                        .chain(cat.path(&["c:strRef", "c:strCache", "c:pt"]))
                        .chain(cat.path(&["c:numRef", "c:numCache", "c:pt"]))
                })
                .filter_map(|pt| pt.path(&["c:v"]).first().and_then(|v| v.span().ok()))
                .filter_map(|span| {
                    std::str::from_utf8(&xml[span])
                        .ok()
                        .map(|s| quick_xml::escape::unescape(s).unwrap_or_else(|_| s.into()).into_owned())
                })
                .collect()
        })
        .unwrap_or_default();
    let series: Vec<serde_json::Value> = series_nodes
        .iter()
        .map(|s| {
            let name_node = s
                .path(&["c:tx", "c:v"])
                .into_iter()
                .next()
                .or_else(|| {
                    s.path(&["c:tx", "c:strRef", "c:strCache", "c:pt", "c:v"])
                        .into_iter()
                        .next()
                });
            let name = name_node
                .and_then(|v| v.span().ok())
                .and_then(|span| std::str::from_utf8(&xml[span]).ok())
                .unwrap_or_default()
                .to_owned();
            let values: Vec<String> = s
                .path(&["c:val", "c:numLit", "c:pt"])
                .into_iter()
                .chain(s.path(&["c:val", "c:numRef", "c:numCache", "c:pt"]))
                .filter_map(|pt| pt.path(&["c:v"]).first().and_then(|v| v.span().ok()))
                .filter_map(|span| std::str::from_utf8(&xml[span]).ok().map(str::to_owned))
                .collect();
            serde_json::json!({ "name": name, "values": values })
        })
        .collect();
    Some(serde_json::json!({
        "chartPart": chart_part,
        "chartKind": kind,
        "categories": categories,
        "series": series,
    }))
}

fn picture_json(package: &Package, slide_part: &str, sp: &Node) -> Option<serde_json::Value> {
    let pic = if sp.name == "p:pic" {
        sp
    } else {
        sp.path(&["p:pic"]).into_iter().next()?
    };
    let blip = pic.path(&["p:blipFill", "a:blip"]).into_iter().next()?;
    let rid = blip.attrs.get("r:embed").cloned();
    let media = rid.as_ref().and_then(|rid| {
        rel_edges(package, slide_part)
            .ok()?
            .into_iter()
            .find(|e| &e.id == rid)
            .map(|e| e.target)
    });
    let src = pic.path(&["p:blipFill", "a:srcRect"]).into_iter().next();
    Some(serde_json::json!({
        "mediaPart": media,
        "mediaExt": media.as_deref().and_then(|p| p.rsplit('.').next()).unwrap_or_default(),
        "crop": {
            "leftPct": src.and_then(|n| n.attr("l").ok()).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 1000.0),
            "topPct": src.and_then(|n| n.attr("t").ok()).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 1000.0),
            "rightPct": src.and_then(|n| n.attr("r").ok()).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 1000.0),
            "bottomPct": src.and_then(|n| n.attr("b").ok()).and_then(|v| v.parse::<f64>().ok()).map(|v| v / 1000.0),
        },
    }))
}

impl Session {
    /// Theme color scheme + theme fonts (clrScheme / fontScheme).
    pub(crate) fn theme_summary(&self) -> Result<serde_json::Value> {
        let pres = self.live.office_part()?;
        let edges = rel_edges(&self.live, &pres)?;
        let Some(theme) = edges.iter().find(|e| e.kind == "theme") else {
            return Ok(serde_json::json!({}));
        };
        let xml = self.live.read(&theme.target)?;
        let root = parse(&xml)?;
        let mut scheme = serde_json::Map::new();
        for name in [
            "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5",
            "accent6", "hlink", "folHlink",
        ] {
            let key = format!("a:{name}");
            if let Some(node) = root
                .path(&["a:themeElements", "a:clrScheme", key.as_str()])
                .into_iter()
                .next()
            {
                if let Some(color) = node.children.first() {
                    let val = color
                        .attr("val")
                        .or_else(|_| color.attr("lastClr"))
                        .unwrap_or_default();
                    scheme.insert(name.to_owned(), serde_json::json!(val));
                }
            }
        }
        let mut fonts = serde_json::Map::new();
        for (slot, tag) in [("major", "a:majorFont"), ("minor", "a:minorFont")] {
            if let Some(node) = root
                .path(&["a:themeElements", "a:fontScheme", tag, "a:latin"])
                .into_iter()
                .next()
            {
                fonts.insert(
                    slot.to_owned(),
                    serde_json::json!({ "latin": node.attr("typeface").unwrap_or_default() }),
                );
            }
        }
        Ok(serde_json::json!({
            "themePart": theme.target,
            "colorScheme": scheme,
            "fonts": fonts,
        }))
    }

    /// Master/layout/placeholder catalog.
    pub(crate) fn layout_catalog(&self) -> Result<serde_json::Value> {
        let pres = self.live.office_part()?;
        let edges = rel_edges(&self.live, &pres)?;
        let mut masters = Vec::new();
        for master in edges.iter().filter(|e| e.kind == "slideMaster") {
            let master_xml = self.live.read(&master.target)?;
            let master_root = parse(&master_xml)?;
            let mut layouts = Vec::new();
            for layout in rel_edges(&self.live, &master.target)?
                .into_iter()
                .filter(|e| e.kind == "slideLayout")
            {
                let layout_xml = self.live.read(&layout.target)?;
                let layout_root = parse(&layout_xml)?;
                let placeholders: Vec<serde_json::Value> = layout_root
                    .path(&["p:cSld", "p:spTree", "p:sp"])
                    .iter()
                    .filter_map(|sp| placeholder_json(sp))
                    .collect();
                layouts.push(serde_json::json!({
                    "layoutPart": layout.target,
                    "layoutName": part_display_name(&layout_root),
                    "placeholders": placeholders,
                }));
            }
            masters.push(serde_json::json!({
                "masterPart": master.target,
                "masterName": part_display_name(&master_root),
                "layouts": layouts,
            }));
        }
        Ok(serde_json::json!({ "masters": masters }))
    }

    pub(crate) fn slide_layout_name(&self, slide_part: &str) -> Result<String> {
        if let Some(edge) = rel_edges(&self.live, slide_part)?
            .into_iter()
            .find(|e| e.kind == "slideLayout")
        {
            let xml = self.live.read(&edge.target)?;
            return Ok(part_display_name(&parse(&xml)?));
        }
        Ok(String::new())
    }

    /// One slide with full object detail (paragraph runs / table grid / chart data / picture crop).
    pub(crate) fn inspect_slide_detail(&self, slide_index: usize) -> Result<serde_json::Value> {
        let projection = self.project()?;
        let slide = projection
            .slides
            .get(slide_index)
            .ok_or_else(|| format!("slide index out of range: {slide_index}"))?;
        let xml = self.live.read(&slide.slide_part)?;
        let root = parse(&xml)?;
        let mut objects = Vec::new();
        for (z, object) in slide.objects.iter().enumerate() {
            let Ok(node) = find_target_node(&root, &object.ref_id) else {
                continue;
            };
            objects.push(serde_json::json!({
                "refId": {
                    "slidePart": object.ref_id.slide_part,
                    "shapeId": object.ref_id.shape_id,
                    "creationId": object.ref_id.creation_id,
                    "groupPath": object.ref_id.group_path,
                    "kind": object.ref_id.kind,
                },
                "name": object.name,
                "zOrder": z,
                "placeholder": placeholder_json(node),
                "bbox": { "x": object.x, "y": object.y, "cx": object.cx, "cy": object.cy, "rot": object.rot },
                "textDirection": object.text_direction,
                "text": object.text,
                "paragraphs": paragraphs_json(node, &xml),
                "table": table_json(node, &xml),
                "chart": chart_json(&self.live, &slide.slide_part, node),
                "picture": picture_json(&self.live, &slide.slide_part, node),
            }));
        }
        Ok(serde_json::json!({
            "slideIndex": slide.slide_index,
            "slidePart": slide.slide_part,
            "layoutName": self.slide_layout_name(&slide.slide_part)?,
            "hidden": slide.hidden,
            "size": { "cx": projection.slide_width_emu, "cy": projection.slide_height_emu },
            "objects": objects,
        }))
    }

    /// Deck overview (paged) with canvas EMU, masters/layouts, theme palette and per-slide summary.
    pub(crate) fn deck_overview(
        &self,
        start_slide: usize,
        limit: usize,
    ) -> Result<(serde_json::Value, usize)> {
        let projection = self.project()?;
        let total = projection.slides.len();
        let start = start_slide.saturating_sub(1).min(total);
        let end = (start + limit.max(1)).min(total);
        let mut slides = Vec::new();
        for slide in &projection.slides[start..end] {
            slides.push(serde_json::json!({
                "slideIndex": slide.slide_index,
                "slidePart": slide.slide_part,
                "layoutName": self.slide_layout_name(&slide.slide_part)?,
                "title": slide.title,
                "hidden": slide.hidden,
                "objectCount": slide.objects.len(),
                "notesPreview": slide.notes_text.chars().take(160).collect::<String>(),
            }));
        }
        let layouts = self.layout_catalog()?;
        Ok((
            serde_json::json!({
                "slideWidthEmu": projection.slide_width_emu,
                "slideHeightEmu": projection.slide_height_emu,
                "slideCount": total,
                "theme": self.theme_summary()?,
                "masters": layouts["masters"],
                "slides": slides,
                "pagination": {
                    "startSlide": start + 1,
                    "returned": end - start,
                    "total": total,
                    "hasMore": end < total,
                },
            }),
            total,
        ))
    }
}

// ===== PPT-1.3 L1 diagnostics =====

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PptxDiagnostic {
    pub(crate) code: String,
    pub(crate) severity: String,
    pub(crate) location: String,
    pub(crate) message: String,
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PptxLinterReport {
    pub(crate) error_count: usize,
    pub(crate) warning_count: usize,
    pub(crate) diagnostics: Vec<PptxDiagnostic>,
}

fn overlap_area(a: &SlideObjectProjection, b: &SlideObjectProjection) -> i64 {
    let x = (a.x + a.cx).min(b.x + b.cx) - a.x.max(b.x);
    let y = (a.y + a.cy).min(b.y + b.cy) - a.y.max(b.y);
    if x > 0 && y > 0 {
        x * y
    } else {
        0
    }
}

/// Real L1 layout diagnostics for the affected slides (empty slice = whole deck).
pub(crate) fn inspect_pptx_session_diagnostics(
    session: &Session,
    affected_slide_parts: &[String],
) -> PptxLinterReport {
    let mut report = PptxLinterReport::default();
    let Ok(projection) = session.project() else {
        report.diagnostics.push(PptxDiagnostic {
            code: "PPTX_PROJECTION_FAILED".to_owned(),
            severity: "error".to_owned(),
            location: "deck".to_owned(),
            message: "无法投影演示文稿，诊断跳过".to_owned(),
        });
        report.error_count = 1;
        return report;
    };
    let width = projection.slide_width_emu;
    let height = projection.slide_height_emu;
    let mut push = |code: &str, severity: &str, location: String, message: String| {
        if severity == "error" {
            report.error_count += 1;
        } else {
            report.warning_count += 1;
        }
        report.diagnostics.push(PptxDiagnostic {
            code: code.to_owned(),
            severity: severity.to_owned(),
            location,
            message,
        });
    };
    for slide in &projection.slides {
        if !affected_slide_parts.is_empty() && !affected_slide_parts.contains(&slide.slide_part) {
            continue;
        }
        for object in &slide.objects {
            let loc = format!("{}#{}", slide.slide_part, object.ref_id.shape_id);
            if object.x < 0 || object.y < 0 || object.x + object.cx > width || object.y + object.cy > height {
                push(
                    "PPTX_OUT_OF_BOUNDS",
                    "error",
                    loc.clone(),
                    format!(
                        "对象超出画布范围 (x={}, y={}, cx={}, cy={}; canvas {}x{})",
                        object.x, object.y, object.cx, object.cy, width, height
                    ),
                );
            }
            if let Some(text) = object.text.as_deref().filter(|t| !t.trim().is_empty()) {
                let size = object.font_size_pt.unwrap_or(18.0).max(1.0) as f64;
                if size < 10.0 {
                    push(
                        "PPTX_FONT_TOO_SMALL",
                        "warning",
                        loc.clone(),
                        format!("正文字号 {size}pt 小于 10pt"),
                    );
                }
                let chars = text.chars().count() as f64;
                let chars_per_line = (object.cx as f64 / (size * 12_700.0 * 0.55)).max(1.0);
                let lines = (chars / chars_per_line).ceil().max(1.0);
                let needed = lines * size * 12_700.0 * 1.25;
                if needed > object.cy as f64 * 1.05 {
                    push(
                        "PPTX_TEXT_OVERFLOW",
                        "warning",
                        loc.clone(),
                        format!(
                            "文本估算高度 {:.0}EMU 超出文本框 {}EMU（{lines} 行）",
                            needed, object.cy
                        ),
                    );
                }
            } else if object.name.to_ascii_lowercase().contains("placeholder")
                || object.name.to_ascii_lowercase().starts_with("title")
                || object.name.to_ascii_lowercase().starts_with("content")
            {
                push(
                    "PPTX_EMPTY_PLACEHOLDER",
                    "warning",
                    loc.clone(),
                    format!("占位符「{}」为空", object.name),
                );
            }
        }
        let objects: Vec<&SlideObjectProjection> = slide
            .objects
            .iter()
            .filter(|o| o.ref_id.group_path.is_empty() && o.text.is_some())
            .collect();
        for i in 0..objects.len() {
            for j in (i + 1)..objects.len() {
                let (a, b) = (objects[i], objects[j]);
                let area = overlap_area(a, b);
                let min_area = (a.cx * a.cy).min(b.cx * b.cy).max(1);
                if area * 100 >= min_area * 15 {
                    push(
                        "PPTX_ELEMENT_OVERLAP",
                        "warning",
                        format!("{}#{}~{}", slide.slide_part, a.ref_id.shape_id, b.ref_id.shape_id),
                        format!("元素重叠面积占比过高（{} 平方 EMU）", area),
                    );
                }
            }
        }
    }
    report
}
