//! DOC in-memory PPTX editing core (Route A: pure Rust surgical OOXML overlay).
//! Shared by production Tauri IPC (`pptx_routes.rs`) and offline probe tests (`docs/research/pptx-w1`).
pub(crate) use quick_xml::{
    events::Event,
    name::{LocalName, ResolveResult},
    reader::NsReader,
};
pub(crate) use std::{
    collections::{BTreeMap, BTreeSet},
    error::Error,
    io::{Cursor, Read, Write},
    ops::Range,
    path::{Component, Path},
    sync::Arc,
};
use zip::{write::FileOptions, CompressionMethod, ZipArchive, ZipWriter};

pub type Result<T> = std::result::Result<T, Box<dyn Error>>;
const OFFICE_RELS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MAX_PART: u64 = 64 * 1024 * 1024;
const MAX_TOTAL: u64 = 256 * 1024 * 1024;


mod types;
pub(crate) use types::*;
// Integration tests (`tests/core_chain.rs`) consume the legacy Edit probe surface and the
// typed op surface used to build deterministic fixtures.
pub use types::{Edit, PptxOp};
mod package;
pub(crate) use package::*;
mod journal;
pub(crate) use journal::*;
mod projection;
pub(crate) use projection::*;

fn canonical((ns, local): (ResolveResult, LocalName)) -> Result<String> {
    let name = std::str::from_utf8(local.as_ref())?;
    let prefix = match ns {
        ResolveResult::Unknown(_) => return Err("undeclared XML prefix".into()),
        ResolveResult::Unbound => return Ok(name.into()),
        ResolveResult::Bound(uri) => match std::str::from_utf8(uri.as_ref())? {
            "http://schemas.openxmlformats.org/presentationml/2006/main" => "p",
            "http://schemas.openxmlformats.org/drawingml/2006/main" => "a",
            "http://schemas.openxmlformats.org/drawingml/2006/chart" => "c",
            "http://schemas.openxmlformats.org/spreadsheetml/2006/main" => "x",
            "http://schemas.openxmlformats.org/package/2006/relationships" => "rel",
            "http://schemas.openxmlformats.org/package/2006/content-types" => "ct",
            "http://schemas.microsoft.com/office/drawing/2014/main" => "a16",
            OFFICE_RELS => "r",
            other => return Ok(format!("{{{other}}}{name}")),
        },
    };
    Ok(format!("{prefix}:{name}"))
}

fn fnv1a_hex(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn validate_xml_text(s: &str) -> Result<()> {
    if !s.chars().all(|c| {
        matches!(
            c,
            '\t' | '\r'
                | '\n'
                | '\u{20}'..='\u{d7ff}'
                | '\u{e000}'..='\u{fffd}'
                | '\u{10000}'..='\u{10ffff}'
        )
    }) {
        return Err("invalid XML text".into());
    }
    Ok(())
}

// An archive clone shares compressed source bytes and the ZIP directory; a batch
// stages only part replacements/additions/removals. Embedded workbooks use the same overlay.
mod text_ops;
pub(crate) use text_ops::*;
mod shape_media;
pub(crate) use shape_media::*;
mod table_chart;
pub(crate) use table_chart::*;
mod slide_lifecycle;
pub(crate) use slide_lifecycle::*;

pub struct Session {
    live: Package,
    revision: u64,
    /// Immutable source package; `live` is always `origin_bytes + journal[..cursor]`.
    origin_bytes: Arc<[u8]>,
    journal: Vec<PptxTransaction>,
    cursor: usize,
}

impl Session {
    pub fn open(bytes: Vec<u8>) -> Result<Self> {
        let origin_bytes: Arc<[u8]> = bytes.clone().into();
        let live = Package::open(bytes.into())?;
        let main = live.office_part()?;
        if parse(&live.read(&main)?)?.name != "p:presentation" {
            return Err("not a presentation".into());
        }
        Ok(Self {
            live,
            revision: 0,
            origin_bytes,
            journal: Vec::new(),
            cursor: 0,
        })
    }

    pub fn create_blank() -> Result<Self> {
        Self::open(create_blank_pptx_bytes()?)
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn undo_depth(&self) -> usize {
        self.cursor
    }

    pub fn redo_depth(&self) -> usize {
        self.journal.len().saturating_sub(self.cursor)
    }

    pub fn title_text(&self, page: usize, id: &str) -> Result<String> {
        let path = slide(&self.live, page)?;
        let xml = self.live.read(&path)?;
        let root = parse(&xml)?;
        let span = title_run(&root, id)?.span()?;
        Ok(quick_xml::escape::unescape(std::str::from_utf8(&xml[span])?)?.into_owned())
    }

    /// Build a complete V1 deck projection with persistent `SlideObjectRef` identities.
    pub fn project(&self) -> Result<DeckProjection> {
        let main = self.live.office_part()?;
        let pres_xml = self.live.read(&main)?;
        let pres_root = parse(&pres_xml)?;
        let (slide_width_emu, slide_height_emu) = pres_root
            .path(&["p:sldSz"])
            .first()
            .map(|sz| {
                (
                    sz.attr("cx").ok().and_then(|v| v.parse().ok()).unwrap_or(9_144_000),
                    sz.attr("cy").ok().and_then(|v| v.parse().ok()).unwrap_or(5_143_500),
                )
            })
            .unwrap_or((9_144_000, 5_143_500));

        let order = pres_root.path(&["p:sldIdLst", "p:sldId"]);
        let mut slides = Vec::with_capacity(order.len());
        for (idx, sld_id) in order.iter().enumerate() {
            let rel_id = sld_id.attr("r:id")?;
            let slide_part = target(&self.live, &main, rel_id, "slide")?;
            let slide_xml = self.live.read(&slide_part)?;
            let slide_root = parse(&slide_xml)?;
            let mut objects = Vec::new();
            if let Some(sp_tree) = slide_root.path(&["p:cSld", "p:spTree"]).first() {
                collect_objects(
                    &slide_part,
                    &slide_xml,
                    sp_tree,
                    &[],
                    Affine2D::identity(),
                    &mut objects,
                );
            }
            let title = objects
                .iter()
                .find(|o| o.ref_id.kind == "title")
                .and_then(|o| o.text.clone())
                .filter(|t| !t.trim().is_empty())
                .or_else(|| {
                    objects
                        .iter()
                        .find_map(|o| o.text.clone().filter(|t| !t.trim().is_empty()))
                })
                .unwrap_or_else(|| format!("幻灯片 {}", idx + 1));
            let notes_text = read_slide_notes(&self.live, &slide_part).unwrap_or_default();
            slides.push(SlideProjection {
                slide_index: idx + 1,
                slide_part,
                title,
                notes_text,
                hidden: project_slide_hidden(&slide_root),
                transition: project_slide_transition(&slide_root),
                transition_speed: project_transition_speed(&slide_root),
                background_hex: project_slide_background(&slide_root),
                objects,
            });
        }
        Ok(DeckProjection {
            slide_width_emu,
            slide_height_emu,
            slides,
        })
    }

    /**
     * @GOV
     * codes:    BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031
     * type:     GUARD
     * chain:    DE-DIFF
     * rules:    BR-DE-DATA-001
     * boundary: in=PresentationObjectOperationsAndExpectedRevision | out=AtomicPresentationRevisionWithLocatedObjects
     */
    pub fn apply(&mut self, expected: u64, edits: &[Edit]) -> Result<u64> {
        if expected != self.revision {
            return Err("stale session revision".into());
        }
        if edits.is_empty() {
            return Ok(self.revision);
        }
        let mut stage = self.live.clone();
        for edit in edits {
            match *edit {
                Edit::Title { page, id, old, new } => title(&mut stage, page, id, old, new)?,
                Edit::ChartValue { page, id, old, new } => {
                    chart_value(&mut stage, page, id, old, new)?
                }
            }
        }
        let revision = self.revision + 1;
        let rendered = stage.render()?;
        *self = Session::open(rendered)?;
        self.revision = revision;
        Ok(self.revision)
    }

    /// Atomically apply a batch of V1 `PptxOp` operations (manual origin).
    pub fn apply_ops(&mut self, expected: u64, ops: &[PptxOp]) -> Result<ApplyOutcome> {
        self.apply_ops_with(expected, ops, PptxTxOrigin::Manual, None)
    }

    pub fn undo(&mut self) -> Result<ApplyOutcome> {
        self.undo_transaction()
    }

    pub fn redo(&mut self) -> Result<ApplyOutcome> {
        self.redo_transaction()
    }

    pub fn save_snapshot(&self) -> Result<(u64, Vec<u8>)> {
        Ok((self.revision, self.live.render()?))
    }

    /// Read specific slide XML parts (and their linked notes XML if present) as UTF-8
    /// along with the current media part count for fast per-slide incremental IPC refresh.
    pub fn read_slide_parts_utf8(
        &self,
        slide_parts: &[String],
    ) -> Result<(u64, usize, Vec<(String, String)>)> {
        let mut out = Vec::new();
        let mut seen = BTreeSet::new();
        for sp in slide_parts {
            if seen.insert(sp.clone()) && self.live.has_part(sp) {
                let bytes = self.live.read(sp)?;
                let text = String::from_utf8(bytes.to_vec())
                    .map_err(|_| format!("part is not valid UTF-8: {sp}"))?;
                out.push((sp.clone(), text));
                // Include linked notesSlide XML if present so notes drawer stays in sync
                if let Ok(rel_path) = rels_path_for(sp) {
                    if self.live.has_part(&rel_path) {
                        if let Ok(rel_root) = parse(&self.live.read(&rel_path)?) {
                            for r in rel_root.path(&["rel:Relationship"]) {
                                if r.attr("Type").ok()
                                    == Some(concat!(
                                        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                                        "/notesSlide"
                                    ))
                                {
                                    if let Ok(t) = r.attr("Target") {
                                        if let Ok(notes_path) = resolve_rel_target(sp, t) {
                                            if seen.insert(notes_path.clone())
                                                && self.live.has_part(&notes_path)
                                            {
                                                if let Ok(nb) = self.live.read(&notes_path) {
                                                    if let Ok(nt) = String::from_utf8(nb.to_vec()) {
                                                        out.push((notes_path, nt));
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        let media_count = self
            .live
            .all_part_names()
            .into_iter()
            .filter(|n| n.starts_with("ppt/media/"))
            .count();
        Ok((self.revision, media_count, out))
    }

    /// Replace live package with a validated snapshot (used when rejecting an aggregated agent turn).
    pub fn restore_snapshot_bytes(&mut self, bytes: Vec<u8>) -> Result<u64> {
        let restored = Package::open(bytes.clone().into())?;
        let main = restored.office_part()?;
        if parse(&restored.read(&main)?)?.name != "p:presentation" {
            return Err("not a presentation".into());
        }
        self.live = restored;
        self.origin_bytes = bytes.into();
        self.journal.clear();
        self.cursor = 0;
        self.revision += 1;
        Ok(self.revision)
    }
}

fn find_target_node<'a>(root: &'a Node, target_ref: &SlideObjectRef) -> Result<&'a Node> {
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
    let matches: Vec<&Node> = container
        .children
        .iter()
        .filter(|c| {
            let cnv = match c.name.as_str() {
                "p:sp" => c.path(&["p:nvSpPr", "p:cNvPr"]),
                "p:pic" => c.path(&["p:nvPicPr", "p:cNvPr"]),
                "p:graphicFrame" => c.path(&["p:nvGraphicFramePr", "p:cNvPr"]),
                "p:grpSp" => c.path(&["p:nvGrpSpPr", "p:cNvPr"]),
                _ => Vec::new(),
            };
            cnv.iter()
                .any(|n| n.attr("id").ok() == Some(target_ref.shape_id.as_str()))
        })
        .collect();
    one(matches)
}

fn max_shape_id(node: &Node) -> u32 {
    let mut max_id = 1u32;
    if node.name == "p:cNvPr" {
        if let Ok(id) = node.attr("id").and_then(|s| Ok(s.parse::<u32>().unwrap_or(0))) {
            max_id = max_id.max(id);
        }
    }
    for child in &node.children {
        max_id = max_id.max(max_shape_id(child));
    }
    max_id
}

/// Byte span of one `name="value"` attribute occurrence inside a start tag.
fn open_tag_attr_span(open_tag: &str, name: &str) -> Option<Range<usize>> {
    let bytes = open_tag.as_bytes();
    let mut search = 0usize;
    while let Some(rel) = open_tag[search..].find(name) {
        let start = search + rel;
        let prev_ok = start > 0 && (bytes[start - 1] as char).is_ascii_whitespace();
        let mut i = start + name.len();
        while i < bytes.len() && (bytes[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        if prev_ok && i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && (bytes[i] as char).is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                let value_start = i + 1;
                if let Some(vrel) = open_tag[value_start..].find(quote as char) {
                    return Some(start..value_start + vrel + 1);
                }
            }
        }
        search = start + name.len();
    }
    None
}

/// Insert / replace / remove one attribute on an element's start tag only, preserving every other
/// byte (notably `xmlns:*` declarations and `mc:Ignorable`, which `parse()` deliberately drops
/// from `attrs`). Used where rewriting the whole tag would break namespace resolution.
fn set_start_tag_attr(
    xml: &[u8],
    root: &Node,
    name: &str,
    value: Option<&str>,
) -> Result<Vec<u8>> {
    let tag_start = root.outer_span.start;
    let tag_end = root.inner_span.start;
    if tag_end <= tag_start || tag_end > xml.len() {
        return Err("invalid start tag span".into());
    }
    let open_tag = std::str::from_utf8(&xml[tag_start..tag_end])?;
    let mut out = xml.to_vec();
    match (open_tag_attr_span(open_tag, name), value) {
        (Some(span), Some(v)) => {
            let escaped = quick_xml::escape::escape(v);
            let replaced = format!("{name}=\"{escaped}\"");
            out.splice(
                tag_start + span.start..tag_start + span.end,
                replaced.into_bytes(),
            );
        }
        (Some(span), None) => {
            let bytes = open_tag.as_bytes();
            let mut start = span.start;
            while start > 0 && (bytes[start - 1] as char).is_ascii_whitespace() {
                start -= 1;
            }
            out.splice(tag_start + start..tag_start + span.end, std::iter::empty());
        }
        (None, Some(v)) => {
            let escaped = quick_xml::escape::escape(v);
            let insert_at = tag_end - 1;
            out.splice(insert_at..insert_at, format!(" {name}=\"{escaped}\"").into_bytes());
        }
        (None, None) => {}
    }
    Ok(out)
}

/// Preserve `xmlns`/`xmlns:*` declarations when an element start tag must be rebuilt.
pub(crate) fn namespace_attrs_from_tag(xml: &[u8], outer: &std::ops::Range<usize>) -> String {
    let end = outer.end.min(xml.len());
    if outer.start >= end {
        return String::new();
    }
    let text = String::from_utf8_lossy(&xml[outer.start..end]);
    let tag_end = text.find('>').unwrap_or(text.len());
    let tag = &text[..tag_end];
    let bytes = tag.as_bytes();
    let mut out = String::new();
    let mut search = 0usize;
    while let Some(pos) = tag[search..].find("xmlns") {
        let abs = search + pos;
        let boundary = abs == 0 || bytes[abs - 1].is_ascii_whitespace();
        if boundary {
            if let Some(eq) = tag[abs..].find('=') {
                let vstart = abs + eq + 1;
                if let Some(&quote) = bytes.get(vstart) {
                    if quote == b'"' || quote == b'\'' {
                        let q = quote as char;
                        if let Some(rel_end) = tag[vstart + 1..].find(q) {
                            let vend = vstart + 1 + rel_end + 1;
                            out.push(' ');
                            out.push_str(&tag[abs..vend]);
                            search = vend;
                            continue;
                        }
                    }
                }
            }
        }
        search = abs + 5;
    }
    out
}

fn patch(xml: &[u8], node: &Node, expected: &str, new: &str) -> Result<Vec<u8>> {
    let span = node.span()?;
    if quick_xml::escape::unescape(std::str::from_utf8(&xml[span.clone()])?)? != expected {
        return Err("stale value".into());
    }
    validate_xml_text(new)?;
    let mut out = xml.to_vec();
    out.splice(
        span,
        quick_xml::escape::escape(new).as_bytes().iter().copied(),
    );
    Ok(out)
}

fn patch_node_text_unchecked(xml: &[u8], node: &Node, new: &str) -> Result<Vec<u8>> {
    validate_xml_text(new)?;
    let mut out = xml.to_vec();
    let escaped = quick_xml::escape::escape(new);
    if node.children.is_empty() && node.text.len() == 1 {
        out.splice(node.text[0].clone(), escaped.as_bytes().iter().copied());
    } else if node.children.is_empty() && node.text.is_empty() {
        let replacement = format!("<a:t>{escaped}</a:t>");
        out.splice(node.outer_span.clone(), replacement.into_bytes());
    } else {
        return Err("expected simple text node".into());
    }
    Ok(out)
}

fn apply_single_op(
    package: &mut Package,
    op: &PptxOp,
    affected: &mut BTreeSet<String>,
) -> Result<()> {
    match op {
        PptxOp::SetText {
            target,
            expected_text,
            new_text,
        } => {
            op_set_text(package, target, expected_text.as_deref(), new_text)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::ReplaceTextRun {
            target,
            paragraph_index,
            run_index,
            expected_text,
            new_text,
        } => {
            op_replace_text_run(
                package,
                target,
                *paragraph_index,
                *run_index,
                expected_text.as_deref(),
                new_text,
            )?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetRunTextStyle {
            target,
            paragraph_index,
            run_index,
            font_size_pt,
            font_family,
            color_hex,
            bold,
            italic,
            underline,
            strikethrough,
        } => {
            op_set_run_text_style(
                package,
                target,
                *paragraph_index,
                *run_index,
                *font_size_pt,
                font_family.as_deref(),
                color_hex.as_deref(),
                *bold,
                *italic,
                *underline,
                *strikethrough,
            )?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetTextStyle {
            target,
            font_size_pt,
            font_family,
            color_hex,
            bold,
            italic,
            underline,
            strikethrough,
            align,
            bullet,
            line_spacing,
            vertical_align,
            text_direction,
        } => {
            op_set_text_style(
                package,
                target,
                *font_size_pt,
                font_family.as_deref(),
                color_hex.as_deref(),
                *bold,
                *italic,
                *underline,
                *strikethrough,
                align.as_deref(),
                bullet.as_deref(),
                *line_spacing,
                vertical_align.as_deref(),
                text_direction.as_deref(),
            )?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::InsertPicture {
            slide_part,
            media_ext,
            image_bytes,
            x,
            y,
            cx,
            cy,
        } => {
            op_insert_picture(package, slide_part, media_ext, image_bytes, *x, *y, *cx, *cy)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::SetGeometry {
            target,
            x,
            y,
            cx,
            cy,
            rot,
        } => {
            op_set_geometry(package, target, *x, *y, *cx, *cy, *rot)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::InsertTextbox {
            slide_part,
            x,
            y,
            cx,
            cy,
            text,
            text_direction,
        } => {
            op_insert_textbox(
                package,
                slide_part,
                *x,
                *y,
                *cx,
                *cy,
                text,
                text_direction.as_deref(),
            )?;
            affected.insert(slide_part.clone());
        }
        PptxOp::InsertShape {
            slide_part,
            preset,
            x,
            y,
            cx,
            cy,
            text,
            fill_hex,
            stroke_hex,
        } => {
            op_insert_shape(
                package,
                slide_part,
                preset,
                *x,
                *y,
                *cx,
                *cy,
                text.as_deref(),
                fill_hex.as_deref(),
                stroke_hex.as_deref(),
            )?;
            affected.insert(slide_part.clone());
        }
        PptxOp::DeleteObject { target } => {
            op_delete_object(package, target)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetTableCell {
            target,
            row,
            col,
            expected_text,
            new_text,
        } => {
            op_set_table_cell(package, target, *row, *col, expected_text.as_deref(), new_text)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetChartPoint {
            target,
            series_index,
            point_index,
            expected_value,
            new_value,
        } => {
            op_set_chart_point(
                package,
                target,
                *series_index,
                *point_index,
                *expected_value,
                *new_value,
            )?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::AddSlideWithLayout {
            layout_part,
            insert_after_slide_part,
        } => {
            let new_part = op_add_slide_with_layout(
                package,
                layout_part,
                insert_after_slide_part.as_deref(),
            )?;
            affected.insert(new_part);
        }
        PptxOp::SetSlideLayout {
            slide_part,
            layout_part,
        } => {
            op_set_slide_layout(package, slide_part, layout_part)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::AddSlide {
            insert_after_slide_part,
        } => {
            let new_part = op_add_slide(package, insert_after_slide_part.as_deref())?;
            affected.insert(new_part);
        }
        PptxOp::DuplicateSlide { slide_part } => {
            let new_part = op_duplicate_slide(package, slide_part)?;
            affected.insert(new_part);
        }
        PptxOp::DeleteSlide { slide_part } => {
            op_delete_slide(package, slide_part)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::ReorderSlides {
            ordered_slide_parts,
        } => {
            op_reorder_slides(package, ordered_slide_parts)?;
            for p in ordered_slide_parts {
                affected.insert(p.clone());
            }
        }
        PptxOp::SetSlideNotes { slide_part, text } => {
            op_set_slide_notes(package, slide_part, text)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::SetPictureCrop {
            target,
            left_pct,
            top_pct,
            right_pct,
            bottom_pct,
        } => {
            op_set_picture_crop(
                package,
                target,
                *left_pct,
                *top_pct,
                *right_pct,
                *bottom_pct,
            )?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::ReorderObject { target, action } => {
            op_reorder_object(package, target, action)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::ImportSlideFromBytes {
            source_pptx_bytes,
            source_slide_index,
            insert_after_slide_part,
        } => {
            let new_part = op_import_slide_from_bytes(
                package,
                source_pptx_bytes,
                *source_slide_index,
                insert_after_slide_part.as_deref(),
            )?;
            affected.insert(new_part);
        }
        PptxOp::AddTableRow {
            target,
            insert_after_row,
            cells,
        } => {
            op_add_table_row(package, target, *insert_after_row, cells)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::DeleteTableRow { target, row } => {
            op_delete_table_row(package, target, *row)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetSlideBackground {
            slide_part,
            color_hex,
        } => {
            op_set_slide_background(package, slide_part, color_hex.as_deref())?;
            affected.insert(slide_part.clone());
        }
        PptxOp::SetThemeAccentColor { slot, color_hex } => {
            op_set_theme_accent_color(package, slot, color_hex)?;
            for s in package
                .all_part_names()
                .into_iter()
                .filter(|n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml"))
            {
                affected.insert(s);
            }
        }
        PptxOp::SetSlideTransition {
            slide_part,
            effect,
            speed,
        } => {
            op_set_slide_transition(package, slide_part, effect, speed.as_deref())?;
            affected.insert(slide_part.clone());
        }
        PptxOp::GenerateOutlineSlides {
            slides: specs,
            insert_after_slide_part,
        } => {
            let created =
                op_generate_outline_slides(package, specs, insert_after_slide_part.as_deref())?;
            for p in created {
                affected.insert(p);
            }
        }
        PptxOp::ApplyDeckUniformStyle {
            title_font_size_pt,
            body_font_size_pt,
            title_color_hex,
            body_color_hex,
            background_hex,
            transition_effect,
        } => {
            let touched = op_apply_deck_uniform_style(
                package,
                *title_font_size_pt,
                *body_font_size_pt,
                title_color_hex.as_deref(),
                body_color_hex.as_deref(),
                background_hex.as_deref(),
                transition_effect.as_deref(),
            )?;
            for p in touched {
                affected.insert(p);
            }
        }
        PptxOp::SetSlideSize {
            width_emu,
            height_emu,
        } => {
            op_set_slide_size(package, *width_emu, *height_emu)?;
            affected.insert("ppt/presentation.xml".to_owned());
        }
        PptxOp::AddTableCol { target, width_emu } => {
            op_add_table_col(package, target, *width_emu)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::DeleteTableCol { target, col } => {
            op_delete_table_col(package, target, *col)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetTableStyleFlags {
            target,
            first_row,
            band_row,
        } => {
            op_set_table_style_flags(package, target, *first_row, *band_row)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::ReplacePicture {
            target,
            media_ext,
            image_bytes,
        } => {
            op_replace_picture(package, target, media_ext, image_bytes)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::GroupObjects {
            slide_part,
            targets,
        } => {
            op_group_objects(package, slide_part, targets)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::UngroupObjects { target } => {
            op_ungroup_objects(package, target)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::MergeTableCells {
            target,
            row,
            col,
            rows,
            cols,
        } => {
            op_merge_table_cells(package, target, *row, *col, *rows, *cols)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SplitTableCells { target, row, col } => {
            op_split_table_cells(package, target, *row, *col)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::SetTableCellStyle {
            target,
            row,
            col,
            fill_hex,
            border_hex,
            border_width_pt,
        } => {
            op_set_table_cell_style(
                package,
                target,
                *row,
                *col,
                fill_hex.as_deref(),
                border_hex.as_deref(),
                *border_width_pt,
            )?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::InsertChart {
            slide_part,
            chart_kind,
            categories,
            series,
            x,
            y,
            cx,
            cy,
        } => {
            op_insert_chart(
                package,
                slide_part,
                chart_kind,
                categories,
                series,
                *x,
                *y,
                *cx,
                *cy,
            )?;
            affected.insert(slide_part.clone());
        }
        PptxOp::SetSlideHidden { slide_part, hidden } => {
            op_set_slide_hidden(package, slide_part, *hidden)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::SetObjectAnimation { target, effect } => {
            op_set_object_animation(package, target, effect)?;
            affected.insert(target.slide_part.clone());
        }
        PptxOp::InsertTable {
            slide_part,
            rows,
            cols,
            x,
            y,
            cx,
            cy,
        } => {
            op_insert_table(package, slide_part, *rows, *cols, *x, *y, *cx, *cy)?;
            affected.insert(slide_part.clone());
        }
        PptxOp::SetShapeStyle {
            target,
            fill_hex,
            no_fill,
            stroke_hex,
            stroke_width_pt,
        } => {
            op_set_shape_style(
                package,
                target,
                fill_hex.as_deref(),
                *no_fill,
                stroke_hex.as_deref(),
                *stroke_width_pt,
            )?;
            affected.insert(target.slide_part.clone());
        }
    }
    Ok(())
}


fn next_numbered_part(package: &Package, prefix: &str, ext: &str) -> String {
    let mut max_n = 0u32;
    for name in package.all_part_names() {
        if let Some(rest) = name.strip_prefix(prefix) {
            if let Some(dot) = rest.find('.') {
                if let Ok(n) = rest[..dot].parse::<u32>() {
                    max_n = max_n.max(n);
                }
            }
        }
    }
    format!("{prefix}{}.{ext}", max_n + 1)
}

fn ensure_content_type_default(package: &mut Package, ext: &str, content_type: &str) -> Result<()> {
    let ct_xml = package.read("[Content_Types].xml")?;
    let ct_root = parse(&ct_xml)?;
    let exists = ct_root
        .path(&["ct:Default"])
        .iter()
        .any(|d| d.attr("Extension").ok().is_some_and(|e| e.eq_ignore_ascii_case(ext)));
    if !exists {
        let tag = format!("<Default Extension=\"{ext}\" ContentType=\"{content_type}\"/>");
        let mut out = ct_xml.to_vec();
        let pos = ct_root.inner_span.end;
        out.splice(pos..pos, tag.into_bytes());
        package.set("[Content_Types].xml".to_owned(), out)?;
    }
    Ok(())
}

fn ensure_content_type_override(
    package: &mut Package,
    part_path: &str,
    content_type: &str,
) -> Result<()> {
    let ct_xml = package.read("[Content_Types].xml")?;
    let ct_root = parse(&ct_xml)?;
    let part_name = format!("/{part_path}");
    let exists = ct_root
        .path(&["ct:Override"])
        .iter()
        .any(|o| o.attr("PartName").ok() == Some(part_name.as_str()));
    if !exists {
        let tag = format!("<Override PartName=\"{part_name}\" ContentType=\"{content_type}\"/>");
        let mut out = ct_xml.to_vec();
        let pos = ct_root.inner_span.end;
        out.splice(pos..pos, tag.into_bytes());
        package.set("[Content_Types].xml".to_owned(), out)?;
    }
    Ok(())
}

/// Owner part of a `.rels` path (`ppt/slides/_rels/slide1.xml.rels` → `ppt/slides/slide1.xml`).
fn owner_of_rels_path(rels: &str) -> Option<String> {
    if rels == "_rels/.rels" {
        return Some(String::new());
    }
    let (dir, file) = rels.rsplit_once('/')?;
    let dir = dir.strip_suffix("/_rels")?;
    let file = file.strip_suffix(".rels")?;
    Some(if dir.is_empty() {
        file.to_owned()
    } else {
        format!("{dir}/{file}")
    })
}

/// Resolve a relationship target against an owner part, tolerating the package root (`""`).
fn resolve_rel_from(owner: &str, target: &str) -> Result<String> {
    if !owner.is_empty() {
        return resolve_rel_target(owner, target);
    }
    let mut normalized = std::path::PathBuf::new();
    for component in Path::new(target.trim_start_matches('/')).components() {
        match component {
            Component::Normal(p) => normalized.push(p),
            _ => return Err("invalid part path".into()),
        }
    }
    Ok(normalized.to_str().ok_or("invalid part name")?.into())
}

/// First internal relationship of `owner` whose type ends with `type_suffix` → `(rId, part)`.
fn find_internal_rel(
    package: &Package,
    owner: &str,
    type_suffix: &str,
) -> Option<(String, String)> {
    let rels_path = rels_path_for(owner).ok()?;
    if !package.has_part(&rels_path) {
        return None;
    }
    let root = parse(&package.read(&rels_path).ok()?).ok()?;
    for rel in root.path(&["rel:Relationship"]) {
        let Ok(ty) = rel.attr("Type") else { continue };
        if !ty.ends_with(type_suffix) {
            continue;
        }
        if rel
            .attrs
            .get("TargetMode")
            .is_some_and(|mode| mode != "Internal")
        {
            continue;
        }
        let Ok(tgt) = rel.attr("Target") else { continue };
        let Ok(part) = resolve_rel_from(owner, tgt) else {
            continue;
        };
        let Ok(id) = rel.attr("Id") else { continue };
        return Some((id.to_owned(), part));
    }
    None
}

fn remove_relationship(package: &mut Package, owner: &str, rid: &str) -> Result<()> {
    let rels_path = rels_path_for(owner)?;
    if !package.has_part(&rels_path) {
        return Ok(());
    }
    let xml = package.read(&rels_path)?;
    let root = parse(&xml)?;
    let Some(node) = root
        .path(&["rel:Relationship"])
        .into_iter()
        .find(|r| r.attr("Id").ok() == Some(rid))
    else {
        return Ok(());
    };
    let mut out = xml.to_vec();
    out.splice(node.outer_span.clone(), std::iter::empty());
    package.set(rels_path, out)
}

fn remove_content_type_override(package: &mut Package, part: &str) -> Result<()> {
    let xml = package.read("[Content_Types].xml")?;
    let root = parse(&xml)?;
    let part_name = format!("/{part}");
    let Some(node) = root
        .path(&["ct:Override"])
        .into_iter()
        .find(|o| o.attr("PartName").ok() == Some(part_name.as_str()))
    else {
        return Ok(());
    };
    let mut out = xml.to_vec();
    out.splice(node.outer_span.clone(), std::iter::empty());
    package.set("[Content_Types].xml".to_owned(), out)
}

/// True when any remaining `.rels` in the package still targets `part`.
fn part_referenced_by_rels(package: &Package, part: &str) -> bool {
    for name in package.all_part_names() {
        let is_root_rels = name == "_rels/.rels";
        if !is_root_rels && !(name.ends_with(".rels") && name.contains("/_rels/")) {
            continue;
        }
        let Some(owner) = owner_of_rels_path(&name) else {
            continue;
        };
        let Ok(xml) = package.read(&name) else { continue };
        let Ok(root) = parse(&xml) else { continue };
        for rel in root.path(&["rel:Relationship"]) {
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                continue;
            }
            let Ok(target) = rel.attr("Target") else { continue };
            if let Ok(resolved) = resolve_rel_from(&owner, target) {
                if resolved == part {
                    return true;
                }
            }
        }
    }
    false
}

fn next_rel_id_after(used: &BTreeSet<String>) -> String {
    let mut max_n = 0usize;
    for id in used {
        if let Some(rest) = id.strip_prefix("rId") {
            if let Ok(n) = rest.parse::<usize>() {
                max_n = max_n.max(n);
            }
        }
    }
    format!("rId{}", max_n + 1)
}

fn rels_header() -> String {
    String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    )
}


#[cfg(test)]
mod tests;
