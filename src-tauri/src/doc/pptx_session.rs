//! DOC in-memory PPTX editing core (Route A: pure Rust surgical OOXML overlay).
//! Shared by production Tauri IPC (`pptx_routes.rs`) and offline probe tests (`docs/research/pptx-w1`).
use quick_xml::{
    events::Event,
    name::{LocalName, ResolveResult},
    reader::NsReader,
};
use std::{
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
const MAX_UNDO_DEPTH: usize = 64;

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
#[derive(Clone)]
struct Package {
    source: Arc<[u8]>,
    archive: ZipArchive<Cursor<Arc<[u8]>>>,
    changes: BTreeMap<String, Arc<[u8]>>,
    added: BTreeMap<String, Arc<[u8]>>,
    removed: BTreeSet<String>,
    books: BTreeMap<String, Package>,
    base_total: u64,
}

impl Package {
    fn open(source: Arc<[u8]>) -> Result<Self> {
        let mut archive = ZipArchive::new(Cursor::new(source.clone()))?;
        if archive.len() > 10_000 {
            return Err("ZIP entry count limit".into());
        }
        let mut names = BTreeSet::new();
        let mut total = 0u64;
        for i in 0..archive.len() {
            let f = archive.by_index_raw(i)?;
            if !names.insert(f.name().to_owned()) || f.enclosed_name().is_none() {
                return Err("ambiguous or invalid ZIP name".into());
            }
            if f.size() > MAX_PART {
                return Err("ZIP part size limit".into());
            }
            total += f.size();
            if total > MAX_TOTAL {
                return Err("ZIP total size limit".into());
            }
        }
        Ok(Self {
            source,
            archive,
            changes: BTreeMap::new(),
            added: BTreeMap::new(),
            removed: BTreeSet::new(),
            books: BTreeMap::new(),
            base_total: total,
        })
    }

    fn has_part(&self, name: &str) -> bool {
        if self.removed.contains(name) {
            return false;
        }
        if self.added.contains_key(name) || self.changes.contains_key(name) {
            return true;
        }
        let mut archive = self.archive.clone();
        let found = archive.by_name(name).is_ok();
        found
    }

    fn all_part_names(&self) -> Vec<String> {
        let mut names = BTreeSet::new();
        let mut archive = self.archive.clone();
        for i in 0..archive.len() {
            if let Ok(f) = archive.by_index_raw(i) {
                if !self.removed.contains(f.name()) {
                    names.insert(f.name().to_owned());
                }
            }
        }
        for name in self.added.keys() {
            if !self.removed.contains(name) {
                names.insert(name.clone());
            }
        }
        names.into_iter().collect()
    }

    fn read(&self, name: &str) -> Result<Arc<[u8]>> {
        if self.removed.contains(name) {
            return Err(format!("ZIP part removed: {name}").into());
        }
        if let Some(bytes) = self.added.get(name) {
            return Ok(bytes.clone());
        }
        if let Some(bytes) = self.changes.get(name) {
            return Ok(bytes.clone());
        }
        let mut archive = self.archive.clone();
        let f = archive.by_name(name)?;
        let expected = f.size();
        let mut bytes = Vec::new();
        f.take(expected + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != expected {
            return Err("ZIP part length mismatch".into());
        }
        Ok(bytes.into())
    }

    fn set(&mut self, name: String, value: Vec<u8>) -> Result<()> {
        if value.len() as u64 > MAX_PART {
            return Err("edited part size limit".into());
        }
        self.removed.remove(&name);
        let in_source = {
            let mut archive = self.archive.clone();
            let found = archive.by_name(&name).is_ok();
            found
        };
        if in_source {
            self.changes.insert(name, value.into());
        } else {
            self.added.insert(name, value.into());
        }
        Ok(())
    }

    fn remove_part(&mut self, name: &str) {
        self.changes.remove(name);
        self.added.remove(name);
        self.removed.insert(name.to_owned());
    }

    fn office_part(&self) -> Result<String> {
        let xml = self.read("_rels/.rels")?;
        let root = parse(&xml)?;
        let rel = one(
            root.path(&["rel:Relationship"])
                .into_iter()
                .filter(|r| {
                    r.attr("Type").ok()
                        == Some(concat!(
                            "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
                            "/officeDocument"
                        ))
                })
                .collect(),
        )?;
        let path = rel.attr("Target")?.trim_start_matches('/');
        if rel.attrs.get("TargetMode").is_some_and(|v| v != "Internal")
            || path.is_empty()
            || !Path::new(path)
                .components()
                .all(|c| matches!(c, Component::Normal(_)))
        {
            return Err("invalid main part target".into());
        }
        Ok(path.into())
    }

    fn embedded(&self, name: &str) -> Result<Self> {
        if let Some(book) = self.books.get(name) {
            return Ok(book.clone());
        }
        Self::open(self.read(name)?)
    }

    fn render(&self) -> Result<Vec<u8>> {
        if self.changes.is_empty()
            && self.added.is_empty()
            && self.removed.is_empty()
            && self.books.is_empty()
        {
            return Ok(self.source.to_vec());
        }
        let mut changes = self.changes.clone();
        let mut added = self.added.clone();
        for (name, book) in &self.books {
            let rendered: Arc<[u8]> = book.render()?.into();
            if added.contains_key(name) {
                added.insert(name.clone(), rendered);
            } else {
                changes.insert(name.clone(), rendered);
            }
        }
        let mut total = self.base_total;
        let mut archive = self.archive.clone();
        for (name, bytes) in &changes {
            if bytes.len() as u64 > MAX_PART {
                return Err("saved part size limit".into());
            }
            let old_size = archive.by_name(name)?.size();
            total = total.saturating_sub(old_size) + bytes.len() as u64;
        }
        for bytes in added.values() {
            if bytes.len() as u64 > MAX_PART {
                return Err("saved added part size limit".into());
            }
            total += bytes.len() as u64;
        }
        if total > MAX_TOTAL {
            return Err("saved package size limit".into());
        }
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..archive.len() {
            let f = archive.by_index(i)?;
            if self.removed.contains(f.name()) {
                continue;
            }
            if let Some(bytes) = changes.get(f.name()) {
                let mut opts = FileOptions::default()
                    .compression_method(f.compression())
                    .last_modified_time(f.last_modified());
                if let Some(mode) = f.unix_mode() {
                    opts = opts.unix_permissions(mode);
                }
                out.start_file(f.name(), opts)?;
                out.write_all(bytes)?;
            } else {
                out.raw_copy_file(f)?;
            }
        }
        for (name, bytes) in &added {
            if self.removed.contains(name) {
                continue;
            }
            let opts = FileOptions::default().compression_method(CompressionMethod::Deflated);
            out.start_file(name, opts)?;
            out.write_all(bytes)?;
        }
        Ok(out.finish()?.into_inner())
    }
}

/// Persistent object identity independent of display slide order (SYS-I-P-06 §2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlideObjectRef {
    pub slide_part: String,
    pub shape_id: String,
    pub creation_id: Option<String>,
    pub group_path: Vec<String>,
    pub kind: String,
}

/// Projected editable object on a slide.
#[derive(Debug, Clone, PartialEq)]
pub struct SlideObjectProjection {
    pub ref_id: SlideObjectRef,
    pub name: String,
    pub x: i64,
    pub y: i64,
    pub cx: i64,
    pub cy: i64,
    pub rot: i64,
    pub text: Option<String>,
    pub capabilities: Vec<String>,
    pub object_hash: String,
}

/// Projected slide summary and objects.
#[derive(Debug, Clone, PartialEq)]
pub struct SlideProjection {
    pub slide_index: usize,
    pub slide_part: String,
    pub title: String,
    pub notes_text: String,
    pub objects: Vec<SlideObjectProjection>,
}

/// Complete deck projection returned to ED and AG.
#[derive(Debug, Clone, PartialEq)]
pub struct DeckProjection {
    pub slide_width_emu: i64,
    pub slide_height_emu: i64,
    pub slides: Vec<SlideProjection>,
}

/// Result of applying a batch of operations or undo/redo.
#[derive(Debug, Clone, PartialEq)]
pub struct ApplyOutcome {
    pub revision: u64,
    pub affected_slide_parts: Vec<String>,
    pub undo_depth: usize,
    pub redo_depth: usize,
}

/// Legacy W1/W2 probe enum preserved for backward compatibility with `docs/research/pptx-w1/roundtrip.rs`.
pub enum Edit<'a> {
    Title {
        page: usize,
        id: &'a str,
        old: &'a str,
        new: &'a str,
    },
    ChartValue {
        page: usize,
        id: &'a str,
        old: i32,
        new: i32,
    },
}

/// Formal V1 typed operations shared by manual ED editing and AgentEdit (SYS-I-P-06 §3).
#[derive(Debug, Clone, PartialEq)]
pub enum PptxOp {
    SetText {
        target: SlideObjectRef,
        expected_text: Option<String>,
        new_text: String,
    },
    ReplaceTextRun {
        target: SlideObjectRef,
        paragraph_index: usize,
        run_index: usize,
        expected_text: Option<String>,
        new_text: String,
    },
    SetTextStyle {
        target: SlideObjectRef,
        font_size_pt: Option<f32>,
        color_hex: Option<String>,
        bold: Option<bool>,
        italic: Option<bool>,
        align: Option<String>,
    },
    InsertPicture {
        slide_part: String,
        media_ext: String,
        image_bytes: Vec<u8>,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
    },
    SetGeometry {
        target: SlideObjectRef,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
        rot: Option<i64>,
    },
    InsertTextbox {
        slide_part: String,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
        text: String,
    },
    InsertShape {
        slide_part: String,
        preset: String,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
        text: Option<String>,
        fill_hex: Option<String>,
        stroke_hex: Option<String>,
    },
    DeleteObject {
        target: SlideObjectRef,
    },
    SetTableCell {
        target: SlideObjectRef,
        row: usize,
        col: usize,
        expected_text: Option<String>,
        new_text: String,
    },
    SetChartPoint {
        target: SlideObjectRef,
        series_index: usize,
        point_index: usize,
        expected_value: f64,
        new_value: f64,
    },
    AddSlide {
        insert_after_slide_part: Option<String>,
    },
    DuplicateSlide {
        slide_part: String,
    },
    DeleteSlide {
        slide_part: String,
    },
    ReorderSlides {
        ordered_slide_parts: Vec<String>,
    },
    SetSlideNotes {
        slide_part: String,
        text: String,
    },
}

pub struct Session {
    live: Package,
    revision: u64,
    undo_stack: Vec<Package>,
    redo_stack: Vec<Package>,
}

impl Session {
    pub fn open(bytes: Vec<u8>) -> Result<Self> {
        let live = Package::open(bytes.into())?;
        let main = live.office_part()?;
        if parse(&live.read(&main)?)?.name != "p:presentation" {
            return Err("not a presentation".into());
        }
        Ok(Self {
            live,
            revision: 0,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
        })
    }

    pub fn create_blank() -> Result<Self> {
        Self::open(create_blank_pptx_bytes()?)
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn undo_depth(&self) -> usize {
        self.undo_stack.len()
    }

    pub fn redo_depth(&self) -> usize {
        self.redo_stack.len()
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
                collect_objects(&slide_part, &slide_xml, sp_tree, &[], &mut objects);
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
        self.commit_stage(stage);
        Ok(self.revision)
    }

    /// Atomically apply a batch of V1 `PptxOp` operations, recording undo state.
    pub fn apply_ops(&mut self, expected: u64, ops: &[PptxOp]) -> Result<ApplyOutcome> {
        if expected != self.revision {
            return Err("stale session revision".into());
        }
        if ops.is_empty() {
            return Ok(ApplyOutcome {
                revision: self.revision,
                affected_slide_parts: Vec::new(),
                undo_depth: self.undo_stack.len(),
                redo_depth: self.redo_stack.len(),
            });
        }
        let mut stage = self.live.clone();
        let mut affected = BTreeSet::new();
        for op in ops {
            apply_single_op(&mut stage, op, &mut affected)?;
        }
        self.commit_stage(stage);
        Ok(ApplyOutcome {
            revision: self.revision,
            affected_slide_parts: affected.into_iter().collect(),
            undo_depth: self.undo_stack.len(),
            redo_depth: self.redo_stack.len(),
        })
    }

    pub fn undo(&mut self) -> Result<ApplyOutcome> {
        let prev = self.undo_stack.pop().ok_or("nothing to undo")?;
        let current = std::mem::replace(&mut self.live, prev);
        self.redo_stack.push(current);
        self.revision += 1;
        Ok(ApplyOutcome {
            revision: self.revision,
            affected_slide_parts: Vec::new(),
            undo_depth: self.undo_stack.len(),
            redo_depth: self.redo_stack.len(),
        })
    }

    pub fn redo(&mut self) -> Result<ApplyOutcome> {
        let next = self.redo_stack.pop().ok_or("nothing to redo")?;
        let current = std::mem::replace(&mut self.live, next);
        self.undo_stack.push(current);
        self.revision += 1;
        Ok(ApplyOutcome {
            revision: self.revision,
            affected_slide_parts: Vec::new(),
            undo_depth: self.undo_stack.len(),
            redo_depth: self.redo_stack.len(),
        })
    }

    fn commit_stage(&mut self, stage: Package) {
        let prev = std::mem::replace(&mut self.live, stage);
        self.undo_stack.push(prev);
        if self.undo_stack.len() > MAX_UNDO_DEPTH {
            self.undo_stack.remove(0);
        }
        self.redo_stack.clear();
        self.revision += 1;
    }

    pub fn save_snapshot(&self) -> Result<(u64, Vec<u8>)> {
        Ok((self.revision, self.live.render()?))
    }

    /// Replace live package with a validated snapshot (used when rejecting an aggregated agent turn).
    pub fn restore_snapshot_bytes(&mut self, bytes: Vec<u8>) -> Result<u64> {
        let restored = Package::open(bytes.into())?;
        let main = restored.office_part()?;
        if parse(&restored.read(&main)?)?.name != "p:presentation" {
            return Err("not a presentation".into());
        }
        self.commit_stage(restored);
        Ok(self.revision)
    }
}

#[derive(Default)]
struct Node {
    name: String,
    attrs: BTreeMap<String, String>,
    children: Vec<Node>,
    text: Vec<Range<usize>>,
    outer_span: Range<usize>,
    inner_span: Range<usize>,
}

impl Node {
    fn attr(&self, name: &str) -> Result<&str> {
        self.attrs
            .get(name)
            .map(String::as_str)
            .ok_or_else(|| format!("missing {} on {}", name, self.name).into())
    }

    fn path(&self, path: &[&str]) -> Vec<&Node> {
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

    fn graphic_frames(&self) -> Vec<&Node> {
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

    fn span(&self) -> Result<Range<usize>> {
        if self.children.is_empty() && self.text.len() == 1 {
            Ok(self.text[0].clone())
        } else {
            Err("expected simple XML text".into())
        }
    }

    fn plain_text(&self, xml: &[u8]) -> String {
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

fn one<T>(mut items: Vec<T>) -> Result<T> {
    if items.len() != 1 {
        return Err(format!("expected one match, got {}", items.len()).into());
    }
    Ok(items.pop().unwrap())
}

fn parse(xml: &[u8]) -> Result<Node> {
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

fn rels_path_for(owner: &str) -> Result<String> {
    let file = Path::new(owner);
    let dir = file.parent().ok_or("missing parent")?;
    let rel = dir.join("_rels").join(format!(
        "{}.rels",
        file.file_name().ok_or("missing part")?.to_string_lossy()
    ));
    Ok(rel.to_str().ok_or("invalid relationship name")?.to_owned())
}

fn target(package: &Package, owner: &str, id: &str, kind: &str) -> Result<String> {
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

fn resolve_rel_target(owner: &str, rel_target: &str) -> Result<String> {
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

fn slide(package: &Package, page: usize) -> Result<String> {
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

fn read_slide_notes(package: &Package, slide_part: &str) -> Result<String> {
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

fn extract_xfrm(node: &Node) -> (i64, i64, i64, i64, i64) {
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

fn extract_creation_id(nv_node: &Node) -> Option<String> {
    nv_node
        .path(&["a:extLst", "a:ext", "a16:creationId"])
        .first()
        .and_then(|n| n.attr("id").ok())
        .map(ToOwned::to_owned)
}

fn collect_objects(
    slide_part: &str,
    slide_xml: &[u8],
    container: &Node,
    group_path: &[String],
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
                let (x, y, cx, cy, rot) = extract_xfrm(child);
                let has_txbody = !child.path(&["p:txBody"]).is_empty();
                let text = if has_txbody {
                    Some(child.plain_text(slide_xml))
                } else {
                    None
                };
                let mut capabilities = vec!["move_resize".to_owned(), "delete".to_owned()];
                if has_txbody {
                    capabilities.push("edit_text".to_owned());
                }
                let object_hash = fnv1a_hex(&slide_xml[child.outer_span.clone()]);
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
                let (x, y, cx, cy, rot) = extract_xfrm(child);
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
                    capabilities: vec!["move_resize".to_owned(), "delete".to_owned()],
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
                        vec!["edit_chart_data".to_owned(), "move_resize".to_owned()],
                    )
                } else if is_table {
                    (
                        "table",
                        vec!["edit_table_cell".to_owned(), "move_resize".to_owned()],
                    )
                } else {
                    ("unsupported", vec![])
                };
                let (x, y, cx, cy, rot) = extract_xfrm(child);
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
                collect_objects(slide_part, slide_xml, child, &next_path, out);
            }
            _ => {}
        }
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
        PptxOp::SetTextStyle {
            target,
            font_size_pt,
            color_hex,
            bold,
            italic,
            align,
        } => {
            op_set_text_style(
                package,
                target,
                *font_size_pt,
                color_hex.as_deref(),
                *bold,
                *italic,
                align.as_deref(),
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
        } => {
            op_insert_textbox(package, slide_part, *x, *y, *cx, *cy, text)?;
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
    }
    Ok(())
}

fn op_set_text(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    expected_text: Option<&str>,
    new_text: &str,
) -> Result<()> {
    validate_xml_text(new_text)?;
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let current = shape.plain_text(&xml);
    if let Some(exp) = expected_text {
        if current != exp {
            return Err("stale text value".into());
        }
    }
    let runs = shape.path(&["p:txBody", "a:p", "a:r", "a:t"]);
    let updated = if runs.len() == 1 && !new_text.contains('\n') {
        patch_node_text_unchecked(&xml, runs[0], new_text)?
    } else {
        // Multi-line or multi-run: preserve first paragraph/run formatting properties (`a:pPr`, `a:rPr`).
        let tx_body = one(shape.path(&["p:txBody"]))?;
        let first_p = tx_body.path(&["a:p"]).into_iter().next();
        let ppr_xml = first_p
            .and_then(|p| p.path(&["a:pPr"]).into_iter().next())
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_default();
        let rpr_xml = first_p
            .and_then(|p| p.path(&["a:r", "a:rPr"]).into_iter().next())
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_default();
        let body_pr = tx_body
            .path(&["a:bodyPr"])
            .into_iter()
            .next()
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_else(|| "<a:bodyPr/>".to_owned());
        let lst_style = tx_body
            .path(&["a:lstStyle"])
            .into_iter()
            .next()
            .map(|n| String::from_utf8_lossy(&xml[n.outer_span.clone()]).into_owned())
            .unwrap_or_else(|| "<a:lstStyle/>".to_owned());
        let mut paragraphs = String::new();
        for line in new_text.split('\n') {
            let escaped = quick_xml::escape::escape(line);
            paragraphs.push_str(&format!(
                "<a:p>{ppr_xml}<a:r>{rpr_xml}<a:t>{escaped}</a:t></a:r></a:p>"
            ));
        }
        let replacement = format!("{body_pr}{lst_style}{paragraphs}");
        let mut out = xml.to_vec();
        out.splice(tx_body.inner_span.clone(), replacement.into_bytes());
        out
    };
    package.set(target_ref.slide_part.clone(), updated)
}

/// Surgical run-level text replacement (ED-X-R-13 §2 Redline 2 & 3):
/// replaces only the targeted `<a:t>` inside paragraph `paragraph_index`, run `run_index`,
/// preserving all adjacent `<a:r>`, `<a:fld>` fields, hyperlinks, `<a:pPr>`, `<a:rPr>`, and inheritance.
fn op_replace_text_run(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    paragraph_index: usize,
    run_index: usize,
    expected_text: Option<&str>,
    new_text: &str,
) -> Result<()> {
    validate_xml_text(new_text)?;
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let tx_body = one(shape.path(&["p:txBody"]))?;
    let paragraphs = tx_body.path(&["a:p"]);
    let para = paragraphs
        .get(paragraph_index)
        .ok_or("paragraph index out of range")?;
    let runs = para.path(&["a:r"]);
    let run = runs.get(run_index).ok_or("run index out of range")?;
    let t_node = one(run.path(&["a:t"]))?;
    if let Some(exp) = expected_text {
        let cur = if let Ok(span) = t_node.span() {
            quick_xml::escape::unescape(std::str::from_utf8(&xml[span])?)?.into_owned()
        } else {
            String::new()
        };
        if cur != exp {
            return Err("stale run text value".into());
        }
    }
    let updated = patch_node_text_unchecked(&xml, t_node, new_text)?;
    package.set(target_ref.slide_part.clone(), updated)
}

fn op_set_text_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    font_size_pt: Option<f32>,
    color_hex: Option<&str>,
    bold: Option<bool>,
    italic: Option<bool>,
    align: Option<&str>,
) -> Result<()> {
    if let Some(a) = align {
        if !matches!(a, "l" | "ctr" | "r" | "just") {
            return Err("invalid paragraph align (expected l|ctr|r|just)".into());
        }
    }
    if let Some(sz) = font_size_pt {
        if !(4.0..=400.0).contains(&sz) {
            return Err("font size out of range (4..=400pt)".into());
        }
    }
    if let Some(hex) = color_hex {
        let clean = hex.trim_start_matches('#');
        if clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("invalid color hex".into());
        }
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let tx_body = one(shape.path(&["p:txBody"]))?;

    let mut edits: Vec<(Range<usize>, Vec<u8>)> = Vec::new();
    for p in tx_body.path(&["a:p"]) {
        if let Some(a) = align {
            if let Some(ppr) = p.path(&["a:pPr"]).into_iter().next() {
                let mut attrs = ppr.attrs.clone();
                attrs.insert("algn".to_owned(), a.to_owned());
                let attr_str: String = attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect();
                let inner = &xml[ppr.inner_span.clone()];
                let rebuilt = if inner.is_empty() {
                    format!("<a:pPr{attr_str}/>")
                } else {
                    format!("<a:pPr{attr_str}>{}</a:pPr>", String::from_utf8_lossy(inner))
                };
                edits.push((ppr.outer_span.clone(), rebuilt.into_bytes()));
            } else {
                let tag = format!("<a:pPr algn=\"{a}\"/>");
                edits.push((p.inner_span.start..p.inner_span.start, tag.into_bytes()));
            }
        }
        for r in p.path(&["a:r"]) {
            let has_run_style =
                font_size_pt.is_some() || color_hex.is_some() || bold.is_some() || italic.is_some();
            if !has_run_style {
                continue;
            }
            if let Some(rpr) = r.path(&["a:rPr"]).into_iter().next() {
                let mut attrs = rpr.attrs.clone();
                if let Some(sz) = font_size_pt {
                    attrs.insert("sz".to_owned(), format!("{}", (sz * 100.0).round() as i32));
                }
                if let Some(b) = bold {
                    attrs.insert("b".to_owned(), if b { "1" } else { "0" }.to_owned());
                }
                if let Some(i) = italic {
                    attrs.insert("i".to_owned(), if i { "1" } else { "0" }.to_owned());
                }
                let attr_str: String = attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect();
                let mut inner_str = String::from_utf8_lossy(&xml[rpr.inner_span.clone()]).into_owned();
                if let Some(hex) = color_hex {
                    let clean = hex.trim_start_matches('#').to_ascii_uppercase();
                    if let Some(sf) = rpr.path(&["a:solidFill"]).into_iter().next() {
                        let rel_start = sf.outer_span.start - rpr.inner_span.start;
                        let rel_end = sf.outer_span.end - rpr.inner_span.start;
                        inner_str.replace_range(
                            rel_start..rel_end,
                            &format!("<a:solidFill><a:srgbClr val=\"{clean}\"/></a:solidFill>"),
                        );
                    } else {
                        inner_str.insert_str(
                            0,
                            &format!("<a:solidFill><a:srgbClr val=\"{clean}\"/></a:solidFill>"),
                        );
                    }
                }
                let rebuilt = if inner_str.is_empty() {
                    format!("<a:rPr{attr_str}/>")
                } else {
                    format!("<a:rPr{attr_str}>{inner_str}</a:rPr>")
                };
                edits.push((rpr.outer_span.clone(), rebuilt.into_bytes()));
            } else {
                let mut attrs = String::new();
                if let Some(sz) = font_size_pt {
                    attrs.push_str(&format!(" sz=\"{}\"", (sz * 100.0).round() as i32));
                }
                if let Some(b) = bold {
                    attrs.push_str(&format!(" b=\"{}\"", if b { "1" } else { "0" }));
                }
                if let Some(i) = italic {
                    attrs.push_str(&format!(" i=\"{}\"", if i { "1" } else { "0" }));
                }
                let color_xml = color_hex
                    .map(|h| {
                        format!(
                            "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                            h.trim_start_matches('#').to_ascii_uppercase()
                        )
                    })
                    .unwrap_or_default();
                let tag = if color_xml.is_empty() {
                    format!("<a:rPr{attrs}/>")
                } else {
                    format!("<a:rPr{attrs}>{color_xml}</a:rPr>")
                };
                edits.push((r.inner_span.start..r.inner_span.start, tag.into_bytes()));
            }
        }
    }
    // Apply splices from back to front so byte offsets remain valid.
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    let mut out = xml.to_vec();
    for (range, bytes) in edits {
        out.splice(range, bytes);
    }
    package.set(target_ref.slide_part.clone(), out)
}

fn next_media_number(package: &Package) -> usize {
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

fn op_insert_picture(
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
    let content_type = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err("unsupported image extension".into()),
    };
    if image_bytes.is_empty() || cx <= 0 || cy <= 0 {
        return Err("invalid image bytes or geometry".into());
    }
    let media_num = next_media_number(package);
    let media_part = format!("ppt/media/image{media_num}.{ext}");
    package.set(media_part.clone(), image_bytes.to_vec())?;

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

    // Add relationship in slide _rels.
    let rels_path = rels_path_for(slide_part)?;
    let rels_xml = package.read(&rels_path)?;
    let rels_root = parse(&rels_xml)?;
    let rid = next_rel_id(&rels_root);
    let rel_tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/image\" Target=\"../media/image{media_num}.{ext}\"/>"
    );
    let mut out_rels = rels_xml.to_vec();
    let rel_pos = rels_root.inner_span.end;
    out_rels.splice(rel_pos..rel_pos, rel_tag.into_bytes());
    package.set(rels_path, out_rels)?;

    // Append <p:pic> to slide p:spTree.
    let slide_xml = package.read(slide_part)?;
    let slide_root = parse(&slide_xml)?;
    let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&slide_root) + 1;
    let pic_xml = format!(
        "<p:pic><p:nvPicPr><p:cNvPr id=\"{next_id}\" name=\"Picture {next_id}\"/><p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>"
    );
    let mut out_slide = slide_xml.to_vec();
    let pos = sp_tree.inner_span.end;
    out_slide.splice(pos..pos, pic_xml.into_bytes());
    package.set(slide_part.to_owned(), out_slide)
}

fn op_set_geometry(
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
    let replacement = format!(
        "<{tag_name}{rot_attr}><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></{tag_name}>"
    );
    let mut out = xml.to_vec();
    out.splice(xfrm.outer_span.clone(), replacement.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
}

fn op_insert_textbox(
    package: &mut Package,
    slide_part: &str,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
    text: &str,
) -> Result<()> {
    validate_xml_text(text)?;
    if cx <= 0 || cy <= 0 {
        return Err("textbox extent must be positive".into());
    }
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let sp_tree = one(root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&root) + 1;
    let escaped = quick_xml::escape::escape(text);
    let fragment = format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{next_id}\" name=\"TextBox {next_id}\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap=\"square\"/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"1800\"/><a:t>{escaped}</a:t></a:r></a:p></p:txBody></p:sp>"
    );
    let mut out = xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out.splice(insert_at..insert_at, fragment.into_bytes());
    package.set(slide_part.to_owned(), out)
}

#[allow(clippy::too_many_arguments)]
fn op_insert_shape(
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
        "rect" | "roundRect" | "ellipse" | "rightArrow" | "line"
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
    let fill_xml = match fill_hex {
        Some(hex) => format!(
            "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
            hex.trim_start_matches('#')
        ),
        None => "<a:solidFill><a:srgbClr val=\"3B82F6\"/></a:solidFill>".to_owned(),
    };
    let ln_xml = match stroke_hex {
        Some(hex) => format!(
            "<a:ln><a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill></a:ln>",
            hex.trim_start_matches('#')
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

fn op_delete_object(package: &mut Package, target_ref: &SlideObjectRef) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let node = find_target_node(&root, target_ref)?;
    let mut out = xml.to_vec();
    out.splice(node.outer_span.clone(), std::iter::empty());
    package.set(target_ref.slide_part.clone(), out)
}

fn op_set_table_cell(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row_idx: usize,
    col_idx: usize,
    expected_text: Option<&str>,
    new_text: &str,
) -> Result<()> {
    validate_xml_text(new_text)?;
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let rows = tbl.path(&["a:tr"]);
    let row = rows.get(row_idx).ok_or("table row out of range")?;
    let cells = row.path(&["a:tc"]);
    let cell = cells.get(col_idx).ok_or("table col out of range")?;
    let t_nodes = cell.path(&["a:txBody", "a:p", "a:r", "a:t"]);
    let current: String = t_nodes
        .iter()
        .filter_map(|t| t.span().ok())
        .filter_map(|s| std::str::from_utf8(&xml[s]).ok())
        .filter_map(|r| quick_xml::escape::unescape(r).ok())
        .collect();
    if let Some(exp) = expected_text {
        if current != exp {
            return Err("stale table cell text".into());
        }
    }
    let updated = if t_nodes.len() == 1 {
        patch_node_text_unchecked(&xml, t_nodes[0], new_text)?
    } else {
        let tx_body = one(cell.path(&["a:txBody"]))?;
        let escaped = quick_xml::escape::escape(new_text);
        let replacement = format!(
            "<a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{escaped}</a:t></a:r></a:p>"
        );
        let mut out = xml.to_vec();
        out.splice(tx_body.inner_span.clone(), replacement.into_bytes());
        out
    };
    package.set(target_ref.slide_part.clone(), updated)
}

fn col_letters_to_index(col: &str) -> Result<u32> {
    let mut acc = 0u32;
    for ch in col.chars() {
        if !ch.is_ascii_alphabetic() {
            return Err("invalid column letter".into());
        }
        acc = acc * 26 + (ch.to_ascii_uppercase() as u32 - 'A' as u32 + 1);
    }
    if acc == 0 {
        return Err("empty column letter".into());
    }
    Ok(acc)
}

fn index_to_col_letters(mut idx: u32) -> String {
    let mut chars = Vec::new();
    while idx > 0 {
        let rem = (idx - 1) % 26;
        chars.push((b'A' + rem as u8) as char);
        idx = (idx - 1) / 26;
    }
    chars.into_iter().rev().collect()
}

fn parse_cell_ref(cell: &str) -> Result<(u32, u32)> {
    let clean = cell.replace('$', "");
    let split_pos = clean
        .find(|c: char| c.is_ascii_digit())
        .ok_or("invalid A1 cell ref")?;
    let col = col_letters_to_index(&clean[..split_pos])?;
    let row: u32 = clean[split_pos..].parse()?;
    Ok((col, row))
}

fn resolve_range_cell(range: &str, point_index: usize) -> Result<String> {
    let (start_s, end_s) = range.split_once(':').unwrap_or((range, range));
    let (sc, sr) = parse_cell_ref(start_s)?;
    let (ec, er) = parse_cell_ref(end_s)?;
    let (col, row) = if sc == ec {
        let r = sr + point_index as u32;
        if r > er {
            return Err("point index out of range".into());
        }
        (sc, r)
    } else if sr == er {
        let c = sc + point_index as u32;
        if c > ec {
            return Err("point index out of range".into());
        }
        (c, sr)
    } else {
        return Err("only 1D chart ranges supported".into());
    };
    Ok(format!("{}{}", index_to_col_letters(col), row))
}

fn format_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

fn op_set_chart_point(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    series_index: usize,
    point_index: usize,
    expected_value: f64,
    new_value: f64,
) -> Result<()> {
    let slide_xml = package.read(&target_ref.slide_part)?;
    let slide_root = parse(&slide_xml)?;
    let frame = find_target_node(&slide_root, target_ref)?;
    let chart = one(frame.path(&["a:graphic", "a:graphicData", "c:chart"]))?;
    let chart_path = target(package, &target_ref.slide_part, chart.attr("r:id")?, "chart")?;
    let xml = package.read(&chart_path)?;
    let root = parse(&xml)?;
    let plot_area = one(root.path(&["c:chart", "c:plotArea"]))?;
    let mut series_list = Vec::new();
    for chart_type in &[
        "c:doughnutChart",
        "c:pieChart",
        "c:barChart",
        "c:lineChart",
        "c:areaChart",
    ] {
        series_list.extend(plot_area.path(&[chart_type, "c:ser", "c:val", "c:numRef"]));
    }
    let series = series_list
        .get(series_index)
        .ok_or("chart series index out of range")?;
    let formula = std::str::from_utf8(&xml[one(series.path(&["c:f"]))?.span()?])?;
    let (sheet_raw, range) = formula
        .split_once('!')
        .ok_or("expected sheet-qualified range")?;
    let sheet_name = sheet_raw.trim_matches('\'');
    let cell_addr = resolve_range_cell(range, point_index)?;

    let idx_str = point_index.to_string();
    let point = one(
        series
            .path(&["c:numCache", "c:pt"])
            .into_iter()
            .filter(|n| n.attr("idx").ok() == Some(idx_str.as_str()))
            .collect(),
    )?;
    let cache_v_node = one(point.path(&["c:v"]))?;
    let cache_cur: f64 = std::str::from_utf8(&xml[cache_v_node.span()?])?.parse()?;
    if (cache_cur - expected_value).abs() > 1e-9 {
        return Err("stale chart cache value".into());
    }
    let new_str = format_num(new_value);
    let updated_chart = patch_node_text_unchecked(&xml, cache_v_node, &new_str)?;

    let book_path = target(
        package,
        &chart_path,
        one(root.path(&["c:externalData"]))?.attr("r:id")?,
        "package",
    )?;
    let mut book = package.embedded(&book_path)?;
    let wb_main = book.office_part()?;
    let wb = parse(&book.read(&wb_main)?)?;
    let sheet = one(
        wb.path(&["x:sheets", "x:sheet"])
            .into_iter()
            .filter(|s| s.attr("name").ok() == Some(sheet_name))
            .collect(),
    )?;
    let sheet_path = target(&book, &wb_main, sheet.attr("r:id")?, "worksheet")?;
    let cells = book.read(&sheet_path)?;
    let ws = parse(&cells)?;
    let cell = one(
        ws.path(&["x:sheetData", "x:row", "x:c"])
            .into_iter()
            .filter(|c| c.attr("r").ok() == Some(cell_addr.as_str()))
            .collect(),
    )?;
    if !cell.path(&["x:f"]).is_empty() || !matches!(cell.attr("t").ok(), None | Some("n")) {
        return Err("expected plain numeric workbook cell".into());
    }
    let cell_v_node = one(cell.path(&["x:v"]))?;
    let cell_cur: f64 = std::str::from_utf8(&cells[cell_v_node.span()?])?.parse()?;
    if (cell_cur - expected_value).abs() > 1e-9 {
        return Err("stale workbook cell value".into());
    }
    let sheet_bytes = patch_node_text_unchecked(&cells, cell_v_node, &new_str)?;
    book.set(sheet_path, sheet_bytes)?;
    package.set(chart_path, updated_chart)?;
    package.books.insert(book_path, book);
    Ok(())
}

fn next_slide_number(package: &Package) -> usize {
    let mut max_n = 0usize;
    for name in package.all_part_names() {
        if let Some(rest) = name.strip_prefix("ppt/slides/slide") {
            if let Some(num_s) = rest.strip_suffix(".xml") {
                if let Ok(n) = num_s.parse::<usize>() {
                    max_n = max_n.max(n);
                }
            }
        }
    }
    max_n + 1
}

fn next_rel_id(rels_root: &Node) -> String {
    let mut max_n = 0usize;
    for r in rels_root.path(&["rel:Relationship"]) {
        if let Ok(id) = r.attr("Id") {
            if let Some(num_s) = id.strip_prefix("rId") {
                if let Ok(n) = num_s.parse::<usize>() {
                    max_n = max_n.max(n);
                }
            }
        }
    }
    format!("rId{}", max_n + 1)
}

fn next_sld_id(pres_root: &Node) -> u32 {
    let mut max_id = 255u32;
    for s in pres_root.path(&["p:sldIdLst", "p:sldId"]) {
        if let Ok(id) = s.attr("id").and_then(|v| Ok(v.parse::<u32>().unwrap_or(0))) {
            max_id = max_id.max(id);
        }
    }
    max_id + 1
}

fn register_slide_in_package(
    package: &mut Package,
    new_slide_part: &str,
    insert_after_slide_part: Option<&str>,
) -> Result<()> {
    let main = package.office_part()?;
    let pres_rels_path = rels_path_for(&main)?;
    let pres_rels_xml = package.read(&pres_rels_path)?;
    let pres_rels_root = parse(&pres_rels_xml)?;
    let new_rid = next_rel_id(&pres_rels_root);
    let rel_target = new_slide_part
        .strip_prefix("ppt/")
        .unwrap_or(new_slide_part);
    let new_rel_xml = format!(
        "<Relationship Id=\"{new_rid}\" Type=\"{OFFICE_RELS}/slide\" Target=\"{rel_target}\"/>"
    );
    let mut out_rels = pres_rels_xml.to_vec();
    let rels_end = pres_rels_root.inner_span.end;
    out_rels.splice(rels_end..rels_end, new_rel_xml.into_bytes());
    package.set(pres_rels_path, out_rels)?;

    let pres_xml = package.read(&main)?;
    let pres_root = parse(&pres_xml)?;
    let new_sid = next_sld_id(&pres_root);
    let new_sld_tag = format!("<p:sldId id=\"{new_sid}\" r:id=\"{new_rid}\"/>");
    let sld_id_lst = one(pres_root.path(&["p:sldIdLst"]))?;
    let insert_pos = if let Some(after_part) = insert_after_slide_part {
        let mut pos = sld_id_lst.inner_span.end;
        for sld_node in sld_id_lst.path(&["p:sldId"]) {
            if let Ok(rid) = sld_node.attr("r:id") {
                if let Ok(p) = target(package, &main, rid, "slide") {
                    if p == after_part {
                        pos = sld_node.outer_span.end;
                        break;
                    }
                }
            }
        }
        pos
    } else {
        sld_id_lst.inner_span.end
    };
    let mut out_pres = pres_xml.to_vec();
    out_pres.splice(insert_pos..insert_pos, new_sld_tag.into_bytes());
    package.set(main, out_pres)?;

    let ct_xml = package.read("[Content_Types].xml")?;
    let ct_root = parse(&ct_xml)?;
    let part_name = format!("/{new_slide_part}");
    let already = ct_root
        .path(&["ct:Override"])
        .iter()
        .any(|o| o.attr("PartName").ok() == Some(part_name.as_str()));
    if !already {
        let override_tag = format!(
            "<Override PartName=\"{part_name}\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>"
        );
        let mut out_ct = ct_xml.to_vec();
        let ct_end = ct_root.inner_span.end;
        out_ct.splice(ct_end..ct_end, override_tag.into_bytes());
        package.set("[Content_Types].xml".to_owned(), out_ct)?;
    }
    Ok(())
}

fn op_add_slide(package: &mut Package, insert_after: Option<&str>) -> Result<String> {
    let ref_slide = match insert_after {
        Some(p) => p.to_owned(),
        None => slide(package, 0)?,
    };
    let ref_rels_path = rels_path_for(&ref_slide)?;
    let layout_rel = if package.has_part(&ref_rels_path) {
        let r_root = parse(&package.read(&ref_rels_path)?)?;
        r_root
            .path(&["rel:Relationship"])
            .into_iter()
            .find(|r| r.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/slideLayout")))
            .and_then(|r| r.attr("Target").ok())
            .map(ToOwned::to_owned)
    } else {
        None
    }
    .unwrap_or_else(|| "../slideLayouts/slideLayout1.xml".to_owned());

    let n = next_slide_number(package);
    let new_part = format!("ppt/slides/slide{n}.xml");
    let new_rels = format!("ppt/slides/_rels/slide{n}.xml.rels");
    let blank_slide_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#;
    let slide_rels_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/slideLayout" Target="{layout_rel}"/></Relationships>"#
    );
    package.set(new_part.clone(), blank_slide_xml.as_bytes().to_vec())?;
    package.set(new_rels, slide_rels_xml.into_bytes())?;
    register_slide_in_package(package, &new_part, insert_after)?;
    Ok(new_part)
}

fn op_duplicate_slide(package: &mut Package, source_slide_part: &str) -> Result<String> {
    let src_xml = package.read(source_slide_part)?.to_vec();
    let src_rels_path = rels_path_for(source_slide_part)?;
    let n = next_slide_number(package);
    let new_part = format!("ppt/slides/slide{n}.xml");
    let new_rels = format!("ppt/slides/_rels/slide{n}.xml.rels");
    package.set(new_part.clone(), src_xml)?;
    if package.has_part(&src_rels_path) {
        let src_rels = package.read(&src_rels_path)?.to_vec();
        package.set(new_rels, src_rels)?;
    }
    register_slide_in_package(package, &new_part, Some(source_slide_part))?;
    Ok(new_part)
}

fn op_delete_slide(package: &mut Package, slide_part: &str) -> Result<()> {
    let main = package.office_part()?;
    let pres_xml = package.read(&main)?;
    let pres_root = parse(&pres_xml)?;
    let sld_nodes = pres_root.path(&["p:sldIdLst", "p:sldId"]);
    if sld_nodes.len() <= 1 {
        return Err("cannot delete the last remaining slide".into());
    }
    let mut target_span = None;
    for node in sld_nodes {
        let rid = node.attr("r:id")?;
        if target(package, &main, rid, "slide")? == slide_part {
            target_span = Some(node.outer_span.clone());
            break;
        }
    }
    let span = target_span.ok_or("slide not found in presentation")?;
    let mut out_pres = pres_xml.to_vec();
    out_pres.splice(span, std::iter::empty());
    package.set(main, out_pres)?;
    package.remove_part(slide_part);
    let rels_p = rels_path_for(slide_part)?;
    if package.has_part(&rels_p) {
        package.remove_part(&rels_p);
    }
    Ok(())
}

fn op_reorder_slides(package: &mut Package, ordered_parts: &[String]) -> Result<()> {
    let main = package.office_part()?;
    let pres_xml = package.read(&main)?;
    let pres_root = parse(&pres_xml)?;
    let sld_id_lst = one(pres_root.path(&["p:sldIdLst"]))?;
    let sld_nodes = sld_id_lst.path(&["p:sldId"]);
    if sld_nodes.len() != ordered_parts.len() {
        return Err("ordered slide count mismatch".into());
    }
    let mut by_part: BTreeMap<String, String> = BTreeMap::new();
    for node in sld_nodes {
        let rid = node.attr("r:id")?;
        let p = target(package, &main, rid, "slide")?;
        let raw = std::str::from_utf8(&pres_xml[node.outer_span.clone()])?.to_owned();
        by_part.insert(p, raw);
    }
    let mut rebuilt = String::new();
    let mut seen = BTreeSet::new();
    for part in ordered_parts {
        if !seen.insert(part) {
            return Err("duplicate slide in reorder list".into());
        }
        let raw = by_part.get(part).ok_or("unknown slide in reorder list")?;
        rebuilt.push_str(raw);
    }
    let mut out = pres_xml.to_vec();
    out.splice(sld_id_lst.inner_span.clone(), rebuilt.into_bytes());
    package.set(main, out)
}

fn op_set_slide_notes(package: &mut Package, slide_part: &str, text: &str) -> Result<()> {
    validate_xml_text(text)?;
    let rel_path = rels_path_for(slide_part)?;
    let rel_root = parse(&package.read(&rel_path)?)?;
    let notes_rel = one(
        rel_root
            .path(&["rel:Relationship"])
            .into_iter()
            .filter(|r| r.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/notesSlide")))
            .collect(),
    )?;
    let notes_path = resolve_rel_target(slide_part, notes_rel.attr("Target")?)?;
    let notes_xml = package.read(&notes_path)?;
    let notes_root = parse(&notes_xml)?;
    let body_sp = one(
        notes_root
            .path(&["p:cSld", "p:spTree", "p:sp"])
            .into_iter()
            .filter(|sp| {
                sp.path(&["p:nvSpPr", "p:nvPr", "p:ph"])
                    .iter()
                    .any(|ph| ph.attr("type").ok() == Some("body"))
            })
            .collect(),
    )?;
    let tx_body = one(body_sp.path(&["p:txBody"]))?;
    let escaped = quick_xml::escape::escape(text);
    let replacement = format!(
        "<a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{escaped}</a:t></a:r></a:p>"
    );
    let mut out = notes_xml.to_vec();
    out.splice(tx_body.inner_span.clone(), replacement.into_bytes());
    package.set(notes_path, out)
}

// Legacy W1 helpers preserved verbatim for `Edit::Title` and `Edit::ChartValue`.
fn title(package: &mut Package, page: usize, id: &str, old: &str, new: &str) -> Result<()> {
    let path = slide(package, page)?;
    let xml = package.read(&path)?;
    let root = parse(&xml)?;
    package.set(path, patch(&xml, title_run(&root, id)?, old, new)?)
}

fn title_run<'a>(root: &'a Node, id: &str) -> Result<&'a Node> {
    let shape = one(
        root.path(&["p:cSld", "p:spTree", "p:sp"])
            .into_iter()
            .filter(|s| {
                s.path(&["p:nvSpPr", "p:cNvPr"])
                    .iter()
                    .any(|n| n.attr("id").ok() == Some(id))
                    && s.path(&["p:nvSpPr", "p:nvPr", "p:ph"])
                        .iter()
                        .any(|n| matches!(n.attr("type").ok(), Some("title" | "ctrTitle")))
            })
            .collect(),
    )?;
    one(shape.path(&["p:txBody", "a:p", "a:r", "a:t"]))
}

fn chart_value(package: &mut Package, page: usize, id: &str, old: i32, new: i32) -> Result<()> {
    let slide_path = slide(package, page)?;
    let root = parse(&package.read(&slide_path)?)?;
    let frame = one(
        one(root.path(&["p:cSld", "p:spTree"]))?
            .graphic_frames()
            .into_iter()
            .filter(|s| {
                s.path(&["p:nvGraphicFramePr", "p:cNvPr"])
                    .iter()
                    .any(|n| n.attr("id").ok() == Some(id))
            })
            .collect(),
    )?;
    let chart = one(frame.path(&["a:graphic", "a:graphicData", "c:chart"]))?;
    let chart_path = target(package, &slide_path, chart.attr("r:id")?, "chart")?;
    let xml = package.read(&chart_path)?;
    let root = parse(&xml)?;
    let series = one(root.path(&[
        "c:chart",
        "c:plotArea",
        "c:doughnutChart",
        "c:ser",
        "c:val",
        "c:numRef",
    ]))?;
    let formula = std::str::from_utf8(&xml[one(series.path(&["c:f"]))?.span()?])?;
    let (sheet_name, range) = formula
        .split_once('!')
        .ok_or("expected sheet-qualified range")?;
    let first = range
        .split_once(':')
        .ok_or("expected range")?
        .0
        .replace('$', "");
    let point = one(
        series
            .path(&["c:numCache", "c:pt"])
            .into_iter()
            .filter(|n| n.attr("idx").ok() == Some("0"))
            .collect(),
    )?;
    let updated = patch(
        &xml,
        one(point.path(&["c:v"]))?,
        &old.to_string(),
        &new.to_string(),
    )?;
    let book_path = target(
        package,
        &chart_path,
        one(root.path(&["c:externalData"]))?.attr("r:id")?,
        "package",
    )?;
    let mut book = package.embedded(&book_path)?;
    let main = book.office_part()?;
    let owner = main.as_str();
    let wb = parse(&book.read(owner)?)?;
    let sheet = one(
        wb.path(&["x:sheets", "x:sheet"])
            .into_iter()
            .filter(|s| s.attr("name").ok() == Some(sheet_name))
            .collect(),
    )?;
    let sheet_path = target(&book, owner, sheet.attr("r:id")?, "worksheet")?;
    let cells = book.read(&sheet_path)?;
    let ws = parse(&cells)?;
    let cell = one(
        ws.path(&["x:sheetData", "x:row", "x:c"])
            .into_iter()
            .filter(|c| c.attr("r").ok() == Some(first.as_str()))
            .collect(),
    )?;
    if !cell.path(&["x:f"]).is_empty() || !matches!(cell.attr("t").ok(), None | Some("n")) {
        return Err("expected plain numeric workbook cell".into());
    }
    let sheet_bytes = patch(
        &cells,
        one(cell.path(&["x:v"]))?,
        &old.to_string(),
        &new.to_string(),
    )?;
    book.set(sheet_path, sheet_bytes)?;
    package.set(chart_path, updated)?;
    package.books.insert(book_path, book);
    Ok(())
}

/// Generate a valid minimal 16:9 blank `.pptx` archive (PowerPoint & PRV compatible).
pub fn create_blank_pptx_bytes() -> Result<Vec<u8>> {
    let entries: &[(&str, &str)] = &[
        (
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>"#,
        ),
        (
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>"#,
        ),
        (
            "ppt/presentation.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>"#,
        ),
        (
            "ppt/_rels/presentation.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>"#,
        ),
        (
            "ppt/theme/theme1.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Binder Default">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1F2937"/></a:dk2>
      <a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>
      <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
      <a:accent2><a:srgbClr val="10B981"/></a:accent2>
      <a:accent3><a:srgbClr val="F59E0B"/></a:accent3>
      <a:accent4><a:srgbClr val="EF4444"/></a:accent4>
      <a:accent5><a:srgbClr val="8B5CF6"/></a:accent5>
      <a:accent6><a:srgbClr val="06B6D4"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
      <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="PingFang SC"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="PingFang SC"/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Office">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>"#,
        ),
        (
            "ppt/slideMasters/slideMaster1.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>"#,
        ),
        (
            "ppt/slideMasters/_rels/slideMaster1.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>"#,
        ),
        (
            "ppt/slideLayouts/slideLayout1.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="title">
  <p:cSld name="Title Slide"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>"#,
        ),
        (
            "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>"#,
        ),
        (
            "ppt/slides/slide1.xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="10363200" cy="1371600"/></a:xfrm></p:spPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="4400" b="1"/><a:t>演示文稿标题</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="Subtitle 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="subTitle" idx="1"/></p:nvPr></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="1371600" y="3429000"/><a:ext cx="9448800" cy="914400"/></a:xfrm></p:spPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="2200"/><a:t>双击编辑副标题</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>"#,
        ),
        (
            "ppt/slides/_rels/slide1.xml.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>"#,
        ),
    ];
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    let opts = FileOptions::default().compression_method(CompressionMethod::Deflated);
    for (name, content) in entries {
        out.start_file(*name, opts)?;
        out.write_all(content.as_bytes())?;
    }
    Ok(out.finish()?.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_deck_supports_projection_edit_geometry_shapes_slides_and_undo_redo() {
        let mut session = Session::create_blank().expect("blank pptx");
        let proj = session.project().expect("project");
        assert_eq!(proj.slide_width_emu, 12_192_000);
        assert_eq!(proj.slides.len(), 1);
        assert_eq!(proj.slides[0].objects.len(), 2);

        let title_ref = proj.slides[0].objects[0].ref_id.clone();
        assert_eq!(title_ref.kind, "title");

        let outcome = session
            .apply_ops(
                0,
                &[
                    PptxOp::SetText {
                        target: title_ref.clone(),
                        expected_text: Some("演示文稿标题".into()),
                        new_text: "季度产品复盘 & 路线图".into(),
                    },
                    PptxOp::SetGeometry {
                        target: title_ref.clone(),
                        x: 1_100_000,
                        y: 1_900_000,
                        cx: 9_800_000,
                        cy: 1_400_000,
                        rot: Some(0),
                    },
                    PptxOp::InsertTextbox {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        x: 914_400,
                        y: 4_500_000,
                        cx: 4_000_000,
                        cy: 600_000,
                        text: "新增说明文字".into(),
                    },
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "roundRect".into(),
                        x: 5_500_000,
                        y: 4_500_000,
                        cx: 2_200_000,
                        cy: 700_000,
                        text: Some("关键指标".into()),
                        fill_hex: Some("#2563EB".into()),
                        stroke_hex: None,
                    },
                ],
            )
            .expect("apply batch");
        assert_eq!(outcome.revision, 1);
        assert_eq!(outcome.undo_depth, 1);

        let proj1 = session.project().expect("project after edit");
        assert_eq!(proj1.slides[0].objects.len(), 4);
        assert_eq!(
            proj1.slides[0].objects[0].text.as_deref(),
            Some("季度产品复盘 & 路线图")
        );
        assert_eq!(proj1.slides[0].objects[0].x, 1_100_000);

        // Add, duplicate, reorder, and delete slide
        session
            .apply_ops(
                1,
                &[
                    PptxOp::AddSlide {
                        insert_after_slide_part: Some("ppt/slides/slide1.xml".into()),
                    },
                    PptxOp::DuplicateSlide {
                        slide_part: "ppt/slides/slide1.xml".into(),
                    },
                ],
            )
            .expect("add and dup slide");
        let proj2 = session.project().expect("project 3 slides");
        assert_eq!(proj2.slides.len(), 3);

        let reordered: Vec<String> = proj2
            .slides
            .iter()
            .rev()
            .map(|s| s.slide_part.clone())
            .collect();
        session
            .apply_ops(
                2,
                &[PptxOp::ReorderSlides {
                    ordered_slide_parts: reordered.clone(),
                }],
            )
            .expect("reorder");
        assert_eq!(
            session.project().unwrap().slides[0].slide_part,
            reordered[0]
        );

        // Undo & redo
        session.undo().expect("undo reorder");
        assert_eq!(
            session.project().unwrap().slides[0].slide_part,
            "ppt/slides/slide1.xml"
        );
        session.redo().expect("redo reorder");
        assert_eq!(
            session.project().unwrap().slides[0].slide_part,
            reordered[0]
        );

        // Save snapshot and re-open cleanly
        let (_, bytes) = session.save_snapshot().expect("save");
        let reopened = Session::open(bytes).expect("reopen");
        assert_eq!(reopened.project().expect("reopen project").slides.len(), 3);
    }

    #[test]
    fn text_style_and_insert_picture_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().expect("proj");
        let title_ref = proj.slides[0].objects[0].ref_id.clone();

        // Minimal 1x1 PNG header bytes for package/rels/content-types verification
        let png_bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
        let outcome = session
            .apply_ops(
                0,
                &[
                    PptxOp::SetTextStyle {
                        target: title_ref,
                        font_size_pt: Some(36.0),
                        color_hex: Some("#DC2626".into()),
                        bold: Some(true),
                        italic: Some(true),
                        align: Some("ctr".into()),
                    },
                    PptxOp::InsertPicture {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        media_ext: "png".into(),
                        image_bytes: png_bytes.clone(),
                        x: 914_400,
                        y: 914_400,
                        cx: 1_828_800,
                        cy: 1_828_800,
                    },
                ],
            )
            .expect("apply style and picture");
        assert_eq!(outcome.revision, 1);

        let (_, bytes) = session.save_snapshot().expect("snapshot");
        let reopened = Session::open(bytes).expect("reopen");
        let p2 = reopened.project().expect("proj2");
        assert!(p2.slides[0]
            .objects
            .iter()
            .any(|o| o.ref_id.kind == "picture"));
        assert_eq!(
            reopened.live.read("ppt/media/image1.png").unwrap().as_ref(),
            png_bytes.as_slice()
        );
    }

    #[test]
    fn replace_text_run_preserves_adjacent_runs_and_fields() {
        let mut session = Session::create_blank().expect("blank");
        // Inject a multi-run paragraph with distinct color + <a:fld> slideNum field into slide1
        let orig_xml = String::from_utf8(
            session
                .live
                .read("ppt/slides/slide1.xml")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        let multi_run = orig_xml.replace(
            "<a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"4400\" b=\"1\"/><a:t>演示文稿标题</a:t></a:r></a:p>",
            "<a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"4400\" b=\"1\"/><a:t>前半段</a:t></a:r><a:r><a:rPr lang=\"zh-CN\" sz=\"2400\"><a:solidFill><a:srgbClr val=\"DC2626\"/></a:solidFill></a:rPr><a:t>高亮后半段</a:t></a:r><a:fld id=\"{1234}\" type=\"slidenum\"><a:t>1</a:t></a:fld></a:p>",
        );
        session
            .live
            .set("ppt/slides/slide1.xml".into(), multi_run.into_bytes())
            .unwrap();

        let proj = session.project().unwrap();
        let title_ref = proj.slides[0].objects[0].ref_id.clone();

        session
            .apply_ops(
                0,
                &[PptxOp::ReplaceTextRun {
                    target: title_ref,
                    paragraph_index: 0,
                    run_index: 0,
                    expected_text: Some("前半段".into()),
                    new_text: "外科局部更新".into(),
                }],
            )
            .expect("replace run 0");

        let patched = String::from_utf8(
            session
                .live
                .read("ppt/slides/slide1.xml")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(patched.contains("<a:t>外科局部更新</a:t>"));
        // Adjacent styled run and <a:fld> must remain untouched byte-for-byte
        assert!(patched.contains("val=\"DC2626\""));
        assert!(patched.contains("<a:t>高亮后半段</a:t>"));
        assert!(patched.contains("<a:fld id=\"{1234}\" type=\"slidenum\"><a:t>1</a:t></a:fld>"));
    }

    #[test]
    fn failed_batch_is_atomic_and_preserves_revision() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().expect("project");
        let title_ref = proj.slides[0].objects[0].ref_id.clone();

        let err = session.apply_ops(
            0,
            &[
                PptxOp::SetText {
                    target: title_ref.clone(),
                    expected_text: Some("演示文稿标题".into()),
                    new_text: "应当回滚".into(),
                },
                PptxOp::SetText {
                    target: title_ref,
                    expected_text: Some("错误的旧值".into()),
                    new_text: "不会生效".into(),
                },
            ],
        );
        assert!(err.is_err());
        assert_eq!(session.revision(), 0);
        assert_eq!(
            session.project().unwrap().slides[0].objects[0]
                .text
                .as_deref(),
            Some("演示文稿标题")
        );
    }
}
