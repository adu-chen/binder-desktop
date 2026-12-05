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

/// Read-only table style flags surfaced for ribbon/menu echo.
#[derive(Debug, Clone, PartialEq)]
pub struct TableStyleFlags {
    pub first_row: bool,
    pub band_row: bool,
}

/// Projected editable object on a slide.
///
/// The style fields are read-only echoes for the ribbon/inspector; they never
/// participate in identity and are `None` when the value is inherited or absent.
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
    pub text_direction: Option<String>,
    pub font_size_pt: Option<f32>,
    pub font_family: Option<String>,
    pub color_hex: Option<String>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strikethrough: Option<bool>,
    pub align: Option<String>,
    pub fill_hex: Option<String>,
    pub stroke_hex: Option<String>,
    pub stroke_width_pt: Option<f64>,
    pub table_flags: Option<TableStyleFlags>,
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
    pub hidden: bool,
    pub transition: Option<String>,
    pub transition_speed: Option<String>,
    pub background_hex: Option<String>,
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

/// One inline (literal) data series used by `PptxOp::InsertChart`.
#[derive(Debug, Clone, PartialEq)]
pub struct ChartSeriesSpec {
    pub name: String,
    pub values: Vec<f64>,
}

/// Spec for one generated slide in `PptxOp::GenerateOutlineSlides`.
#[derive(Debug, Clone, PartialEq)]
pub struct OutlineSlideSpec {
    pub title: String,
    pub bullets: Vec<String>,
    pub background_hex: Option<String>,
}

/// Formal V1/V2 typed operations shared by manual ED editing and AgentEdit (SYS-I-P-06 §3).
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
        font_family: Option<String>,
        color_hex: Option<String>,
        bold: Option<bool>,
        italic: Option<bool>,
        underline: Option<bool>,
        strikethrough: Option<bool>,
        align: Option<String>,
        bullet: Option<String>,
        line_spacing: Option<f32>,
        vertical_align: Option<String>,
        text_direction: Option<String>,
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
        text_direction: Option<String>,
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
    InsertTable {
        slide_part: String,
        rows: usize,
        cols: usize,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
    },
    SetShapeStyle {
        target: SlideObjectRef,
        fill_hex: Option<String>,
        no_fill: Option<bool>,
        stroke_hex: Option<String>,
        stroke_width_pt: Option<f32>,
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
    SetPictureCrop {
        target: SlideObjectRef,
        left_pct: f32,
        top_pct: f32,
        right_pct: f32,
        bottom_pct: f32,
    },
    ReorderObject {
        target: SlideObjectRef,
        action: String,
    },
    ImportSlideFromBytes {
        source_pptx_bytes: Vec<u8>,
        source_slide_index: usize,
        insert_after_slide_part: Option<String>,
    },
    AddTableRow {
        target: SlideObjectRef,
        insert_after_row: Option<usize>,
        cells: Vec<String>,
    },
    DeleteTableRow {
        target: SlideObjectRef,
        row: usize,
    },
    SetSlideBackground {
        slide_part: String,
        color_hex: Option<String>,
    },
    SetThemeAccentColor {
        slot: String,
        color_hex: String,
    },
    SetSlideTransition {
        slide_part: String,
        effect: String,
        speed: Option<String>,
    },
    GenerateOutlineSlides {
        slides: Vec<OutlineSlideSpec>,
        insert_after_slide_part: Option<String>,
    },
    ApplyDeckUniformStyle {
        title_font_size_pt: Option<f32>,
        body_font_size_pt: Option<f32>,
        title_color_hex: Option<String>,
        body_color_hex: Option<String>,
        background_hex: Option<String>,
        transition_effect: Option<String>,
    },
    SetSlideSize {
        width_emu: i64,
        height_emu: i64,
    },
    AddTableCol {
        target: SlideObjectRef,
        width_emu: Option<i64>,
    },
    DeleteTableCol {
        target: SlideObjectRef,
        col: usize,
    },
    SetTableStyleFlags {
        target: SlideObjectRef,
        first_row: Option<bool>,
        band_row: Option<bool>,
    },
    ReplacePicture {
        target: SlideObjectRef,
        media_ext: String,
        image_bytes: Vec<u8>,
    },
    GroupObjects {
        slide_part: String,
        targets: Vec<SlideObjectRef>,
    },
    UngroupObjects {
        target: SlideObjectRef,
    },
    InsertChart {
        slide_part: String,
        chart_kind: String,
        categories: Vec<String>,
        series: Vec<ChartSeriesSpec>,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
    },
    MergeTableCells {
        target: SlideObjectRef,
        row: usize,
        col: usize,
        rows: usize,
        cols: usize,
    },
    SplitTableCells {
        target: SlideObjectRef,
        row: usize,
        col: usize,
    },
    SetTableCellStyle {
        target: SlideObjectRef,
        row: usize,
        col: usize,
        fill_hex: Option<String>,
        border_hex: Option<String>,
        border_width_pt: Option<f32>,
    },
    SetSlideHidden {
        slide_part: String,
        hidden: bool,
    },
    SetObjectAnimation {
        target: SlideObjectRef,
        effect: String,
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

#[derive(Debug, Clone, Copy)]
struct Affine2D {
    ox: f64,
    oy: f64,
    sx: f64,
    sy: f64,
}

impl Affine2D {
    fn identity() -> Self {
        Self {
            ox: 0.0,
            oy: 0.0,
            sx: 1.0,
            sy: 1.0,
        }
    }

    fn compose_group(&self, grp_node: &Node) -> Self {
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

    fn apply_rect(&self, x: i64, y: i64, cx: i64, cy: i64) -> (i64, i64, i64, i64) {
        (
            (self.ox + (x as f64) * self.sx).round() as i64,
            (self.oy + (y as f64) * self.sy).round() as i64,
            ((cx as f64) * self.sx).round().max(0.0) as i64,
            ((cy as f64) * self.sy).round().max(0.0) as i64,
        )
    }

    fn invert_rect(&self, x: i64, y: i64, cx: i64, cy: i64) -> (i64, i64, i64, i64) {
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

fn group_affine_for_path(root: &Node, group_path: &[String]) -> Result<Affine2D> {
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
struct TextStyleProjection {
    font_size_pt: Option<f32>,
    font_family: Option<String>,
    color_hex: Option<String>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strikethrough: Option<bool>,
    align: Option<String>,
}

fn on_off_attr(node: &Node, name: &str) -> Option<bool> {
    match node.attr(name).ok()? {
        "1" | "true" => Some(true),
        "0" | "false" => Some(false),
        _ => None,
    }
}

fn srgb_hex(node: &Node, path: &[&str]) -> Option<String> {
    let clr = node.path(path).into_iter().next()?;
    Some(format!("#{}", clr.attr("val").ok()?.to_ascii_uppercase()))
}

fn project_text_style(shape: &Node) -> TextStyleProjection {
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

fn project_solid_fill(shape: &Node) -> Option<String> {
    let sp_pr = shape.path(&["p:spPr"]).into_iter().next()?;
    srgb_hex(sp_pr, &["a:solidFill", "a:srgbClr"])
}

fn project_stroke(shape: &Node) -> Option<String> {
    let sp_pr = shape.path(&["p:spPr"]).into_iter().next()?;
    let ln = sp_pr.path(&["a:ln"]).into_iter().next()?;
    if !ln.path(&["a:noFill"]).is_empty() {
        return None;
    }
    srgb_hex(ln, &["a:solidFill", "a:srgbClr"])
}

fn project_stroke_width(shape: &Node) -> Option<f64> {
    let sp_pr = shape.path(&["p:spPr"]).into_iter().next()?;
    let ln = sp_pr.path(&["a:ln"]).into_iter().next()?;
    let w = ln.attr("w").ok()?.parse::<f64>().ok()?;
    if w <= 0.0 {
        return None;
    }
    Some((w / 12700.0 * 100.0).round() / 100.0)
}

fn project_slide_background(root: &Node) -> Option<String> {
    let bg = root.path(&["p:cSld", "p:bg"]).into_iter().next()?;
    let bg_pr = bg.path(&["p:bgPr"]).into_iter().next()?;
    srgb_hex(bg_pr, &["a:solidFill", "a:srgbClr"])
}

fn project_transition_speed(root: &Node) -> Option<String> {
    let transition = root.path(&["p:transition"]).into_iter().next()?;
    let speed = transition.attr("spd").ok()?;
    matches!(speed, "slow" | "med" | "fast").then(|| speed.to_owned())
}

fn project_table_flags(frame: &Node) -> Option<TableStyleFlags> {
    let tbl_pr = frame
        .path(&["a:graphic", "a:graphicData", "a:tbl", "a:tblPr"])
        .into_iter()
        .next()?;
    Some(TableStyleFlags {
        first_row: on_off_attr(tbl_pr, "firstRow").unwrap_or(false),
        band_row: on_off_attr(tbl_pr, "bandRow").unwrap_or(false),
    })
}

fn project_slide_hidden(root: &Node) -> bool {
    root.attrs.get("show").is_some_and(|value| value == "0")
}

fn project_slide_transition(root: &Node) -> Option<String> {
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

fn collect_objects(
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

fn op_set_slide_size(package: &mut Package, width_emu: i64, height_emu: i64) -> Result<()> {
    if !(1_828_800..=51_206_400).contains(&width_emu)
        || !(1_828_800..=51_206_400).contains(&height_emu)
    {
        return Err("slide size out of valid OOXML range".into());
    }
    let xml = package.read("ppt/presentation.xml")?;
    let root = parse(&xml)?;
    let sld_sz = one(root.path(&["p:sldSz"]))?;
    let mut attrs = sld_sz.attrs.clone();
    attrs.insert("cx".to_owned(), width_emu.to_string());
    attrs.insert("cy".to_owned(), height_emu.to_string());
    if width_emu == 9_144_000 && height_emu == 6_858_000 {
        attrs.insert("type".to_owned(), "screen4x3".to_owned());
    } else if width_emu == 12_192_000 && height_emu == 6_858_000 {
        attrs.remove("type");
    } else {
        attrs.insert("type".to_owned(), "custom".to_owned());
    }
    let attr_str: String = attrs
        .iter()
        .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
        .collect();
    let rebuilt = format!("<p:sldSz{attr_str}/>");
    let mut out = xml.to_vec();
    out.splice(sld_sz.outer_span.clone(), rebuilt.into_bytes());
    package.set("ppt/presentation.xml".to_owned(), out)
}

#[allow(clippy::too_many_arguments)]
fn op_set_text_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    font_size_pt: Option<f32>,
    font_family: Option<&str>,
    color_hex: Option<&str>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strikethrough: Option<bool>,
    align: Option<&str>,
    bullet: Option<&str>,
    line_spacing: Option<f32>,
    vertical_align: Option<&str>,
    text_direction: Option<&str>,
) -> Result<()> {
    if let Some(a) = align {
        if !matches!(a, "l" | "ctr" | "r" | "just") {
            return Err("invalid paragraph align (expected l|ctr|r|just)".into());
        }
    }
    if let Some(b) = bullet {
        if !matches!(b, "none" | "bullet" | "number") {
            return Err("invalid bullet mode (expected none|bullet|number)".into());
        }
    }
    if let Some(va) = vertical_align {
        if !matches!(va, "t" | "ctr" | "b") {
            return Err("invalid vertical align (expected t|ctr|b)".into());
        }
    }
    if let Some(td) = text_direction {
        if !matches!(td, "horz" | "eaVert" | "vert" | "vert270") {
            return Err("invalid text direction (expected horz|eaVert|vert|vert270)".into());
        }
    }
    if let Some(ls) = line_spacing {
        if !(0.5..=4.0).contains(&ls) {
            return Err("line spacing out of range (0.5..=4.0)".into());
        }
    }
    if let Some(sz) = font_size_pt {
        if !(4.0..=400.0).contains(&sz) {
            return Err("font size out of range (4..=400pt)".into());
        }
    }
    if let Some(ff) = font_family {
        validate_xml_text(ff)?;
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

    if vertical_align.is_some() || text_direction.is_some() {
        if let Some(body_pr) = tx_body.path(&["a:bodyPr"]).into_iter().next() {
            let mut attrs = body_pr.attrs.clone();
            if let Some(va) = vertical_align {
                attrs.insert("anchor".to_owned(), va.to_owned());
            }
            if let Some(td) = text_direction {
                if td == "horz" {
                    attrs.remove("vert");
                } else {
                    attrs.insert("vert".to_owned(), td.to_owned());
                }
            }
            let attr_str: String = attrs
                .iter()
                .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                .collect();
            let inner = &xml[body_pr.inner_span.clone()];
            let rebuilt = if inner.is_empty() {
                format!("<a:bodyPr{attr_str}/>")
            } else {
                format!("<a:bodyPr{attr_str}>{}</a:bodyPr>", String::from_utf8_lossy(inner))
            };
            edits.push((body_pr.outer_span.clone(), rebuilt.into_bytes()));
        }
    }

    for p in tx_body.path(&["a:p"]) {
        let has_para_style = align.is_some() || bullet.is_some() || line_spacing.is_some();
        if has_para_style {
            let ln_spc_xml = line_spacing.map(|ls| {
                format!(
                    "<a:lnSpc><a:spcPct val=\"{}\"/></a:lnSpc>",
                    (ls * 100_000.0).round() as i32
                )
            });
            let bullet_xml = bullet.map(|b| match b {
                "bullet" => "<a:buChar char=\"•\"/>".to_owned(),
                "number" => "<a:buAutoNum type=\"arabicPeriod\"/>".to_owned(),
                _ => "<a:buNone/>".to_owned(),
            });

            if let Some(ppr) = p.path(&["a:pPr"]).into_iter().next() {
                let mut attrs = ppr.attrs.clone();
                if let Some(a) = align {
                    attrs.insert("algn".to_owned(), a.to_owned());
                }
                if let Some(b) = bullet {
                    if b == "none" {
                        attrs.remove("marL");
                        attrs.remove("indent");
                    } else {
                        attrs.entry("marL".to_owned()).or_insert_with(|| "228600".to_owned());
                        attrs.entry("indent".to_owned()).or_insert_with(|| "-171450".to_owned());
                    }
                }
                let attr_str: String = attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect();

                // Strip old lnSpc / bullet children that are being replaced.
                let mut strip_ranges: Vec<Range<usize>> = Vec::new();
                if line_spacing.is_some() {
                    for node in ppr.path(&["a:lnSpc"]) {
                        strip_ranges.push(
                            (node.outer_span.start - ppr.inner_span.start)
                                ..(node.outer_span.end - ppr.inner_span.start),
                        );
                    }
                }
                if bullet.is_some() {
                    for tag in ["a:buNone", "a:buChar", "a:buAutoNum"] {
                        for node in ppr.path(&[tag]) {
                            strip_ranges.push(
                                (node.outer_span.start - ppr.inner_span.start)
                                    ..(node.outer_span.end - ppr.inner_span.start),
                            );
                        }
                    }
                }
                strip_ranges.sort_by(|a, b| b.start.cmp(&a.start));
                let mut inner_str = String::from_utf8_lossy(&xml[ppr.inner_span.clone()]).into_owned();
                for r in strip_ranges {
                    inner_str.replace_range(r, "");
                }
                if let Some(ls_xml) = &ln_spc_xml {
                    inner_str.insert_str(0, ls_xml);
                }
                if let Some(bu_xml) = &bullet_xml {
                    inner_str.push_str(bu_xml);
                }
                let rebuilt = if inner_str.is_empty() {
                    format!("<a:pPr{attr_str}/>")
                } else {
                    format!("<a:pPr{attr_str}>{inner_str}</a:pPr>")
                };
                edits.push((ppr.outer_span.clone(), rebuilt.into_bytes()));
            } else {
                let mut attrs = String::new();
                if let Some(a) = align {
                    attrs.push_str(&format!(" algn=\"{a}\""));
                }
                if matches!(bullet, Some("bullet") | Some("number")) {
                    attrs.push_str(" marL=\"228600\" indent=\"-171450\"");
                }
                let mut inner = String::new();
                if let Some(ls_xml) = &ln_spc_xml {
                    inner.push_str(ls_xml);
                }
                if let Some(bu_xml) = &bullet_xml {
                    inner.push_str(bu_xml);
                }
                let tag = if inner.is_empty() {
                    format!("<a:pPr{attrs}/>")
                } else {
                    format!("<a:pPr{attrs}>{inner}</a:pPr>")
                };
                edits.push((p.inner_span.start..p.inner_span.start, tag.into_bytes()));
            }
        }
        for r in p.path(&["a:r"]) {
            let has_run_style = font_size_pt.is_some()
                || font_family.is_some()
                || color_hex.is_some()
                || bold.is_some()
                || italic.is_some()
                || underline.is_some()
                || strikethrough.is_some();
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
                if let Some(u) = underline {
                    if u {
                        attrs.insert("u".to_owned(), "sng".to_owned());
                    } else {
                        attrs.remove("u");
                    }
                }
                if let Some(s) = strikethrough {
                    if s {
                        attrs.insert("strike".to_owned(), "sngStrike".to_owned());
                    } else {
                        attrs.remove("strike");
                    }
                }
                let attr_str: String = attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect();

                let mut strip_ranges: Vec<Range<usize>> = Vec::new();
                if color_hex.is_some() {
                    for sf in rpr.path(&["a:solidFill"]) {
                        strip_ranges.push(
                            (sf.outer_span.start - rpr.inner_span.start)
                                ..(sf.outer_span.end - rpr.inner_span.start),
                        );
                    }
                }
                if font_family.is_some() {
                    for tag in ["a:latin", "a:ea"] {
                        for node in rpr.path(&[tag]) {
                            strip_ranges.push(
                                (node.outer_span.start - rpr.inner_span.start)
                                    ..(node.outer_span.end - rpr.inner_span.start),
                            );
                        }
                    }
                }
                strip_ranges.sort_by(|a, b| b.start.cmp(&a.start));
                let mut inner_str = String::from_utf8_lossy(&xml[rpr.inner_span.clone()]).into_owned();
                for range in strip_ranges {
                    inner_str.replace_range(range, "");
                }
                if let Some(hex) = color_hex {
                    let clean = hex.trim_start_matches('#').to_ascii_uppercase();
                    inner_str.insert_str(
                        0,
                        &format!("<a:solidFill><a:srgbClr val=\"{clean}\"/></a:solidFill>"),
                    );
                }
                if let Some(ff) = font_family {
                    let esc = quick_xml::escape::escape(ff);
                    inner_str.push_str(&format!("<a:latin typeface=\"{esc}\"/><a:ea typeface=\"{esc}\"/>"));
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
                if underline == Some(true) {
                    attrs.push_str(" u=\"sng\"");
                }
                if strikethrough == Some(true) {
                    attrs.push_str(" strike=\"sngStrike\"");
                }
                let mut inner = String::new();
                if let Some(h) = color_hex {
                    inner.push_str(&format!(
                        "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                        h.trim_start_matches('#').to_ascii_uppercase()
                    ));
                }
                if let Some(ff) = font_family {
                    let esc = quick_xml::escape::escape(ff);
                    inner.push_str(&format!("<a:latin typeface=\"{esc}\"/><a:ea typeface=\"{esc}\"/>"));
                }
                let tag = if inner.is_empty() {
                    format!("<a:rPr{attrs}/>")
                } else {
                    format!("<a:rPr{attrs}>{inner}</a:rPr>")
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

fn media_sha256(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Reuse an existing `ppt/media/*` part with byte-identical content and the same extension.
fn media_content_type(ext: &str) -> Option<&'static str> {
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
fn svg_blip_ext(rid: &str) -> String {
    format!(
        r#"<a:extLst><a:ext uri="{{96DAC541-7B7A-43D3-8B79-37D633B846F1}}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="{rid}"/></a:ext></a:extLst>"#
    )
}

fn find_media_by_content(package: &Package, ext: &str, image_bytes: &[u8]) -> Option<String> {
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
fn find_image_rel_id(package: &Package, slide_part: &str, media_part: &str) -> Option<String> {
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

fn slide_references_rid(xml: &[u8], rid: &str) -> bool {
    let needle_embed = format!("r:embed=\"{rid}\"");
    let needle_link = format!("r:link=\"{rid}\"");
    let text = String::from_utf8_lossy(xml);
    text.contains(&needle_embed) || text.contains(&needle_link)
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
    let replacement = format!(
        "<{tag_name}{rot_attr}><a:off x=\"{wx}\" y=\"{wy}\"/><a:ext cx=\"{wcx}\" cy=\"{wcy}\"/></{tag_name}>"
    );
    let mut out = xml.to_vec();
    out.splice(xfrm.outer_span.clone(), replacement.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
}

#[allow(clippy::too_many_arguments)]
fn op_insert_textbox(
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

fn op_insert_table(
    package: &mut Package,
    slide_part: &str,
    rows: usize,
    cols: usize,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
) -> Result<()> {
    if !(1..=12).contains(&rows) || !(1..=10).contains(&cols) {
        return Err("table dimensions out of range (rows 1..=12, cols 1..=10)".into());
    }
    if cx <= 0 || cy <= 0 {
        return Err("table extent must be positive".into());
    }
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let sp_tree = one(root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&root) + 1;
    let col_w = (cx / cols as i64).max(127_000);
    let row_h = (cy / rows as i64).max(127_000);

    let mut grid_xml = String::new();
    for _ in 0..cols {
        grid_xml.push_str(&format!("<a:gridCol w=\"{col_w}\"/>"));
    }

    let border_xml = concat!(
        "<a:lnL w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnL>",
        "<a:lnR w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnR>",
        "<a:lnT w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnT>",
        "<a:lnB w=\"12700\"><a:solidFill><a:srgbClr val=\"CBD5E1\"/></a:solidFill></a:lnB>"
    );

    let mut rows_xml = String::new();
    for r in 0..rows {
        rows_xml.push_str(&format!("<a:tr h=\"{row_h}\">"));
        let is_header = r == 0;
        let fill_hex = if is_header {
            "2563EB"
        } else if r % 2 == 1 {
            "FFFFFF"
        } else {
            "F8FAFC"
        };
        let text_color = if is_header { "FFFFFF" } else { "1E293B" };
        let bold_attr = if is_header { " b=\"1\"" } else { "" };
        for c in 0..cols {
            let label = if is_header {
                format!("表头 {}", c + 1)
            } else {
                String::new()
            };
            let escaped = quick_xml::escape::escape(&label);
            rows_xml.push_str(&format!(
                "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"1400\"{bold_attr}><a:solidFill><a:srgbClr val=\"{text_color}\"/></a:solidFill></a:rPr><a:t>{escaped}</a:t></a:r></a:p></a:txBody><a:tcPr marL=\"91440\" marR=\"91440\" marT=\"45720\" marB=\"45720\">{border_xml}<a:solidFill><a:srgbClr val=\"{fill_hex}\"/></a:solidFill></a:tcPr></a:tc>"
            ));
        }
        rows_xml.push_str("</a:tr>");
    }

    let fragment = format!(
        "<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{next_id}\" name=\"Table {next_id}\"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></p:xfrm><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\"><a:tbl><a:tblPr firstRow=\"1\" bandRow=\"1\"/><a:tblGrid>{grid_xml}</a:tblGrid>{rows_xml}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"
    );
    let mut out = xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out.splice(insert_at..insert_at, fragment.into_bytes());
    package.set(slide_part.to_owned(), out)
}

fn op_set_shape_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    fill_hex: Option<&str>,
    no_fill: Option<bool>,
    stroke_hex: Option<&str>,
    stroke_width_pt: Option<f32>,
) -> Result<()> {
    if let Some(hex) = fill_hex {
        let clean = hex.trim_start_matches('#');
        if clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("invalid fill color hex".into());
        }
    }
    if let Some(hex) = stroke_hex {
        let clean = hex.trim_start_matches('#');
        if !clean.is_empty()
            && clean != "none"
            && (clean.len() != 6 || !clean.chars().all(|c| c.is_ascii_hexdigit()))
        {
            return Err("invalid stroke color hex".into());
        }
    }
    if let Some(w) = stroke_width_pt {
        if !(0.0..=50.0).contains(&w) {
            return Err("stroke width out of range (0..=50pt)".into());
        }
    }

    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let shape = find_target_node(&root, target_ref)?;
    let sp_pr = one(shape.path(&["p:spPr"]))?;

    let update_fill = no_fill.is_some() || fill_hex.is_some();
    let update_stroke = stroke_hex.is_some() || stroke_width_pt.is_some();
    if !update_fill && !update_stroke {
        return Ok(());
    }

    let fill_tags = ["a:solidFill", "a:gradFill", "a:pattFill", "a:blipFill", "a:noFill"];
    let mut pre_fill = Vec::<String>::new();
    let mut existing_fill = Vec::<String>::new();
    let mut existing_ln: Option<String> = None;
    let mut post_ln = Vec::<String>::new();

    for child in &sp_pr.children {
        let raw = String::from_utf8_lossy(&xml[child.outer_span.clone()]).into_owned();
        if matches!(child.name.as_str(), "a:xfrm" | "a:prstGeom" | "a:custGeom") {
            pre_fill.push(raw);
        } else if fill_tags.contains(&child.name.as_str()) {
            existing_fill.push(raw);
        } else if child.name == "a:ln" {
            existing_ln = Some(raw);
        } else {
            post_ln.push(raw);
        }
    }

    let final_fill = if update_fill {
        if no_fill == Some(true) {
            "<a:noFill/>".to_owned()
        } else if let Some(hex) = fill_hex {
            format!(
                "<a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill>",
                hex.trim_start_matches('#').to_ascii_uppercase()
            )
        } else {
            existing_fill.join("")
        }
    } else {
        existing_fill.join("")
    };

    let final_ln = if update_stroke {
        let width_emu = stroke_width_pt.map(|pt| (pt * 12700.0).round() as i64);
        let w_attr = width_emu.map(|w| format!(" w=\"{w}\"")).unwrap_or_default();
        match stroke_hex.map(|s| s.trim_start_matches('#')) {
            Some("none") | Some("") => "<a:ln><a:noFill/></a:ln>".to_owned(),
            Some(clean) => format!(
                "<a:ln{w_attr}><a:solidFill><a:srgbClr val=\"{}\"/></a:solidFill></a:ln>",
                clean.to_ascii_uppercase()
            ),
            None => {
                // Only width changed; preserve existing stroke color or default to slate
                if let Some(prev) = existing_ln {
                    if let Some(w) = width_emu {
                        if let Some(gt) = prev.find('>') {
                            let inner = &prev[gt..];
                            format!("<a:ln w=\"{w}\"{inner}")
                        } else {
                            prev
                        }
                    } else {
                        prev
                    }
                } else {
                    format!("<a:ln{w_attr}><a:solidFill><a:srgbClr val=\"64748B\"/></a:solidFill></a:ln>")
                }
            }
        }
    } else {
        existing_ln.unwrap_or_default()
    };

    let rebuilt = format!(
        "{}{}{}{}",
        pre_fill.join(""),
        final_fill,
        final_ln,
        post_ln.join("")
    );
    let mut out = xml.to_vec();
    out.splice(sp_pr.inner_span.clone(), rebuilt.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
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
    // Collect series in document order so indices match the projection/agent enumeration.
    // Grouping by chart type reorders combo charts and silently edits the wrong series (B5).
    let supported_plots = [
        "c:doughnutChart",
        "c:pieChart",
        "c:barChart",
        "c:lineChart",
        "c:areaChart",
    ];
    let mut series_nodes: Vec<&Node> = Vec::new();
    for plot in &plot_area.children {
        if !supported_plots.contains(&plot.name.as_str()) {
            continue;
        }
        series_nodes.extend(plot.children.iter().filter(|c| c.name == "c:ser"));
    }
    let series_total = series_nodes.len();
    let series = series_nodes.get(series_index).ok_or_else(|| {
        format!("chart series index {series_index} out of range (chart has {series_total} series)")
    })?;
    let idx_str = point_index.to_string();
    let new_str = format_num(new_value);
    let num_ref = series.path(&["c:val", "c:numRef"]).into_iter().next();
    let num_lit = series.path(&["c:val", "c:numLit"]).into_iter().next();

    // numRef charts are dual-written to the embedded workbook; numLit charts (inserted
    // inline, no workbook) only carry the cached values and are patched in place.
    let (formula_cell, updated_chart) = match (num_ref, num_lit) {
        (Some(num_ref), _) => {
            let formula_node = one(num_ref.path(&["c:f"]))
                .map_err(|_| "chart series has no source formula (c:f)")?;
            let formula = std::str::from_utf8(&xml[formula_node.span()?])?;
            let (sheet_raw, range) = formula
                .split_once('!')
                .ok_or("chart range is not sheet-qualified")?;
            let sheet_name = sheet_raw.trim_matches('\'').to_owned();
            let cell_addr = resolve_range_cell(range, point_index)?;
            let cache_points: Vec<&Node> = num_ref
                .path(&["c:numCache", "c:pt"])
                .into_iter()
                .filter(|n| n.attr("idx").ok() == Some(idx_str.as_str()))
                .collect();
            let point = match cache_points.len() {
                1 => cache_points[0],
                0 => {
                    return Err(format!(
                        "cached chart point idx={point_index} is missing from c:numCache (sparse cache)"
                    )
                    .into())
                }
                _ => return Err(format!("duplicate cached chart point idx={point_index}").into()),
            };
            let cache_v_node = one(point.path(&["c:v"]))?;
            let cache_cur: f64 = std::str::from_utf8(&xml[cache_v_node.span()?])?.parse()?;
            if (cache_cur - expected_value).abs() > 1e-9 {
                return Err("stale chart cache value".into());
            }
            let updated = patch_node_text_unchecked(&xml, cache_v_node, &new_str)?;
            (Some((sheet_name, cell_addr)), updated)
        }
        (None, Some(num_lit)) => {
            let cache_points: Vec<&Node> = num_lit
                .path(&["c:pt"])
                .into_iter()
                .filter(|n| n.attr("idx").ok() == Some(idx_str.as_str()))
                .collect();
            let point = match cache_points.len() {
                1 => cache_points[0],
                0 => {
                    return Err(format!(
                        "cached chart point idx={point_index} is missing from c:numLit (sparse literal)"
                    )
                    .into())
                }
                _ => return Err(format!("duplicate cached chart point idx={point_index}").into()),
            };
            let cache_v_node = one(point.path(&["c:v"]))?;
            let cache_cur: f64 = std::str::from_utf8(&xml[cache_v_node.span()?])?.parse()?;
            if (cache_cur - expected_value).abs() > 1e-9 {
                return Err("stale chart literal value".into());
            }
            let updated = patch_node_text_unchecked(&xml, cache_v_node, &new_str)?;
            (None, updated)
        }
        (None, None) => {
            return Err(
                "chart series is not backed by a numeric reference or literal (strRef unsupported)"
                    .into(),
            )
        }
    };

    match formula_cell {
        Some((sheet_name, cell_addr)) => {
            let external = root
                .path(&["c:externalData"])
                .into_iter()
                .next()
                .ok_or("chart has no embedded workbook (c:externalData)")?;
            let book_path = target(package, &chart_path, external.attr("r:id")?, "package")
                .map_err(|e| format!("chart embedded workbook relationship is invalid: {e}"))?;
            let mut book = package
                .embedded(&book_path)
                .map_err(|e| format!("chart embedded workbook is unreadable: {e}"))?;
            let wb_main = book.office_part()?;
            let wb = parse(&book.read(&wb_main)?)?;
            let sheet = one(
                wb.path(&["x:sheets", "x:sheet"])
                    .into_iter()
                    .filter(|s| s.attr("name").ok() == Some(sheet_name.as_str()))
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
        }
        None => {
            // Literal-only chart: no workbook to keep in sync.
            package.set(chart_path, updated_chart)?;
        }
    }
    Ok(())
}


const CHART_NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const CHART_CT: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";

fn chart_cat_xml(categories: &[String]) -> String {
    let mut out = format!(
        "<c:cat><c:strLit><c:ptCount val=\"{}\"/>",
        categories.len()
    );
    for (idx, value) in categories.iter().enumerate() {
        out.push_str(&format!(
            "<c:pt idx=\"{idx}\"><c:v>{}</c:v></c:pt>",
            quick_xml::escape::escape(value)
        ));
    }
    out.push_str("</c:strLit></c:cat>");
    out
}

fn chart_ser_xml(idx: usize, spec: &ChartSeriesSpec, categories: &[String]) -> String {
    let mut values = format!(
        "<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>",
        spec.values.len()
    );
    for (point, value) in spec.values.iter().enumerate() {
        values.push_str(&format!(
            "<c:pt idx=\"{point}\"><c:v>{}</c:v></c:pt>",
            format_num(*value)
        ));
    }
    values.push_str("</c:numLit></c:val>");
    format!(
        "<c:ser><c:idx val=\"{idx}\"/><c:order val=\"{idx}\"/><c:tx><c:v>{}</c:v></c:tx>{}{}</c:ser>",
        quick_xml::escape::escape(&spec.name),
        chart_cat_xml(categories),
        values
    )
}

fn chart_axes_xml(axis_base: u32) -> String {
    let cat = axis_base + 1;
    let val = axis_base + 2;
    format!(
        "<c:catAx><c:axId val=\"{cat}\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:crossAx val=\"{val}\"/></c:catAx><c:valAx><c:axId val=\"{val}\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/><c:crossAx val=\"{cat}\"/></c:valAx>"
    )
}

fn chart_plot_xml(kind: &str, categories: &[String], series: &[ChartSeriesSpec], axis_base: u32) -> Result<(String, String)> {
    let sers: String = series
        .iter()
        .enumerate()
        .map(|(idx, spec)| chart_ser_xml(idx, spec, categories))
        .collect();
    match kind {
        "bar" => {
            let axes = chart_axes_xml(axis_base);
            Ok((
                format!(
                    "<c:barChart><c:barDir val=\"col\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>{sers}<c:axId val=\"{}\"/><c:axId val=\"{}\"/></c:barChart>",
                    axis_base + 1,
                    axis_base + 2
                ),
                axes,
            ))
        }
        "line" => {
            let axes = chart_axes_xml(axis_base);
            Ok((
                format!(
                    "<c:lineChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{sers}<c:marker val=\"1\"/><c:axId val=\"{}\"/><c:axId val=\"{}\"/></c:lineChart>",
                    axis_base + 1,
                    axis_base + 2
                ),
                axes,
            ))
        }
        "pie" => Ok((
            format!("<c:pieChart><c:varyColors val=\"1\"/>{sers}</c:pieChart>"),
            String::new(),
        )),
        _ => Err("unsupported chart kind (expected bar|line|pie)".into()),
    }
}

fn chart_space_xml(kind: &str, categories: &[String], series: &[ChartSeriesSpec], axis_base: u32) -> Result<String> {
    let (plot, axes) = chart_plot_xml(kind, categories, series, axis_base)?;
    Ok(format!(
        r#"{}<c:chartSpace xmlns:c="{CHART_NS}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{OFFICE_RELS}"><c:chart><c:plotArea><c:layout/>{plot}{axes}</c:plotArea></c:chart></c:chartSpace>"#,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
    ))
}

fn op_insert_chart(
    package: &mut Package,
    slide_part: &str,
    chart_kind: &str,
    categories: &[String],
    series: &[ChartSeriesSpec],
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
) -> Result<()> {
    if categories.is_empty() {
        return Err("chart requires at least one category".into());
    }
    if categories.len() > 60 {
        return Err("chart category count exceeds 60".into());
    }
    if series.is_empty() || series.len() > 12 {
        return Err("chart requires 1..=12 series".into());
    }
    for spec in series {
        if spec.values.len() != categories.len() {
            return Err("chart series length must match category count".into());
        }
        if spec.values.iter().any(|v| !v.is_finite()) {
            return Err("chart values must be finite".into());
        }
    }
    if cx <= 0 || cy <= 0 {
        return Err("chart extent must be positive".into());
    }

    let chart_part = next_numbered_part(package, "ppt/charts/chart", "xml");
    let chart_number: u32 = chart_part
        .trim_start_matches("ppt/charts/chart")
        .trim_end_matches(".xml")
        .parse()
        .unwrap_or(1);
    let axis_base = 100_000 + chart_number * 10;
    package.set(
        chart_part.clone(),
        chart_space_xml(chart_kind, categories, series, axis_base)?.into_bytes(),
    )?;
    ensure_content_type_override(package, &chart_part, CHART_CT)?;

    let rels_path = rels_path_for(slide_part)?;
    let rels_xml = package.read(&rels_path)?;
    let rels_root = parse(&rels_xml)?;
    let rid = next_rel_id(&rels_root);
    let rel_target = relative_target_between(slide_part, &chart_part);
    let rel_tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/chart\" Target=\"{rel_target}\"/>"
    );
    let mut out_rels = rels_xml.to_vec();
    out_rels.splice(rels_root.inner_span.end..rels_root.inner_span.end, rel_tag.into_bytes());
    package.set(rels_path, out_rels)?;

    let slide_xml = package.read(slide_part)?;
    let slide_root = parse(&slide_xml)?;
    let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;
    let next_id = max_shape_id(&slide_root) + 1;
    let frame = format!(
        "<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{next_id}\" name=\"Chart {next_id}\"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></p:xfrm><a:graphic><a:graphicData uri=\"{CHART_NS}\"><c:chart xmlns:c=\"{CHART_NS}\" r:id=\"{rid}\"/></a:graphicData></a:graphic></p:graphicFrame>"
    );
    let mut out_slide = slide_xml.to_vec();
    let insert_at = sp_tree.inner_span.end;
    out_slide.splice(insert_at..insert_at, frame.into_bytes());
    package.set(slide_part.to_owned(), out_slide)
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

    // Never blind-copy the source `.rels`: the duplicate must own its notes slide and chart data,
    // otherwise editing the copy mutates the original page (B3).
    let mut rebuilt = rels_header();
    let mut used_ids: BTreeSet<String> = BTreeSet::new();
    let mut notes_src: Option<String> = None;
    let mut notes_type: Option<String> = None;
    if package.has_part(&src_rels_path) {
        let rels_root = parse(&package.read(&src_rels_path)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            used_ids.insert(id.to_owned());
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            let Ok(resolved) = resolve_rel_target(source_slide_part, tgt) else {
                continue;
            };
            if ty.ends_with("/notesSlide") {
                notes_src = Some(resolved);
                notes_type = Some(ty.to_owned());
                continue;
            }
            if ty.ends_with("/chart") && package.has_part(&resolved) {
                let dst_chart = duplicate_chart_part(package, &resolved)?;
                let target = relative_target_between(&new_part, &dst_chart);
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                ));
                continue;
            }
            // Layout / master / media / hyperlinks are read-only through the op surface and can
            // stay shared; keep the original rId so slide XML references stay valid.
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"/>",
                quick_xml::escape::escape(tgt)
            ));
        }
    }
    if let (Some(notes), Some(notes_ty)) = (notes_src, notes_type) {
        if let Some(dst_notes) = duplicate_notes_slide(package, &notes)? {
            let rid = next_rel_id_after(&used_ids);
            let target = relative_target_between(&new_part, &dst_notes);
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{rid}\" Type=\"{notes_ty}\" Target=\"{target}\"/>"
            ));
        }
    }
    rebuilt.push_str("</Relationships>");
    package.set(new_rels, rebuilt.into_bytes())?;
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
    let mut target_rid: Option<String> = None;
    for node in sld_nodes {
        let rid = node.attr("r:id")?;
        if target(package, &main, rid, "slide")? == slide_part {
            target_span = Some(node.outer_span.clone());
            target_rid = Some(rid.to_owned());
            break;
        }
    }
    let span = target_span.ok_or("slide not found in presentation")?;
    let notes_part = find_internal_rel(package, slide_part, "/notesSlide").map(|(_, part)| part);
    let mut out_pres = pres_xml.to_vec();
    out_pres.splice(span, std::iter::empty());
    package.set(main.clone(), out_pres)?;
    package.remove_part(slide_part);
    let rels_p = rels_path_for(slide_part)?;
    if package.has_part(&rels_p) {
        package.remove_part(&rels_p);
    }
    // Drop the presentation relationship that pointed at the removed slide, otherwise the
    // package keeps a dangling internal target (B2).
    if let Some(rid) = target_rid.as_deref() {
        remove_relationship(package, &main, rid)?;
    }
    // Remove the notes slide only when this slide was its sole owner.
    if let Some(notes) = notes_part {
        if !part_referenced_by_rels(package, &notes) {
            package.remove_part(&notes);
            let notes_rels = rels_path_for(&notes)?;
            if package.has_part(&notes_rels) {
                package.remove_part(&notes_rels);
            }
            remove_content_type_override(package, &notes)?;
        }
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
    if !package.has_part(&rel_path) {
        return Err("slide has no relationship part".into());
    }
    let notes_path = find_internal_rel(package, slide_part, "/notesSlide").map(|(_, part)| part);
    match notes_path {
        // No notes slide yet: build one (plus notes master when the package has none) so the
        // op is create-or-update instead of "only existing notes can be edited" (C1).
        None => create_notes_slide(package, slide_part, text).map(|_| ()),
        Some(notes_part) => write_notes_text(package, &notes_part, text),
    }
}

const NOTES_SLIDE_CT: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
const NOTES_MASTER_CT: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml";

fn notes_master_xml() -> String {
    format!(
        r#"{}<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{OFFICE_RELS}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>"#,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
    )
}

fn notes_slide_xml(text: &str) -> String {
    let escaped = quick_xml::escape::escape(text);
    format!(
        r#"{}<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{OFFICE_RELS}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="备注占位符 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN"/><a:t>{escaped}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"#,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
    )
}

fn ensure_presentation_rel(package: &mut Package, part: &str, kind: &str) -> Result<()> {
    let main = package.office_part()?;
    let rels_path = rels_path_for(&main)?;
    if !package.has_part(&rels_path) {
        return Ok(());
    }
    let rels_xml = package.read(&rels_path)?;
    let rels_root = parse(&rels_xml)?;
    let already = rels_root.path(&["rel:Relationship"]).into_iter().any(|rel| {
        rel.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/{kind}"))
    });
    if already {
        return Ok(());
    }
    let target = relative_target_between(&main, part);
    let rid = next_rel_id(&rels_root);
    let tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/{kind}\" Target=\"{target}\"/>"
    );
    let mut out = rels_xml.to_vec();
    out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
    package.set(rels_path, out)
}

fn ensure_notes_master(package: &mut Package) -> Result<Option<String>> {
    if let Some(existing) = package
        .all_part_names()
        .into_iter()
        .find(|n| n.starts_with("ppt/notesMasters/") && n.ends_with(".xml"))
    {
        ensure_presentation_rel(package, &existing, "notesMaster")?;
        return Ok(Some(existing));
    }
    let part = "ppt/notesMasters/notesMaster1.xml";
    package.set(part.to_owned(), notes_master_xml().into_bytes())?;
    ensure_content_type_override(package, part, NOTES_MASTER_CT)?;
    ensure_presentation_rel(package, part, "notesMaster")?;
    Ok(Some(part.to_owned()))
}

fn create_notes_slide(package: &mut Package, slide_part: &str, text: &str) -> Result<String> {
    let master = ensure_notes_master(package)?;
    let notes_part = next_numbered_part(package, "ppt/notesSlides/notesSlide", "xml");
    package.set(notes_part.clone(), notes_slide_xml(text).into_bytes())?;
    ensure_content_type_override(package, &notes_part, NOTES_SLIDE_CT)?;

    if let Some(master) = master {
        let target = relative_target_between(&notes_part, &master);
        let rels = format!(
            r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/notesMaster" Target="{target}"/></Relationships>"#,
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        );
        package.set(rels_path_for(&notes_part)?, rels.into_bytes())?;
    }

    let slide_rels = rels_path_for(slide_part)?;
    let rels_xml = package.read(&slide_rels)?;
    let rels_root = parse(&rels_xml)?;
    let rid = next_rel_id(&rels_root);
    let target = relative_target_between(slide_part, &notes_part);
    let tag = format!(
        "<Relationship Id=\"{rid}\" Type=\"{OFFICE_RELS}/notesSlide\" Target=\"{target}\"/>"
    );
    let mut out = rels_xml.to_vec();
    out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
    package.set(slide_rels, out)?;
    Ok(notes_part)
}

fn write_notes_text(package: &mut Package, notes_path: &str, text: &str) -> Result<()> {
    validate_xml_text(text)?;
    let notes_xml = package.read(notes_path)?;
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
    package.set(notes_path.to_owned(), out)
}

fn op_set_picture_crop(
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

fn op_reorder_object(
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
fn replace_attr_value(xml: &[u8], node: &Node, name: &str, value: &str) -> Result<Vec<u8>> {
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
fn xfrm_off_ext<'a>(node: &'a Node) -> Option<(&'a Node, &'a Node)> {
    let (off_path, ext_path): (&[&str], &[&str]) = match node.name.as_str() {
        "p:graphicFrame" => (&["p:xfrm", "a:off"], &["p:xfrm", "a:ext"]),
        "p:grpSp" => (&["p:grpSpPr", "a:xfrm", "a:off"], &["p:grpSpPr", "a:xfrm", "a:ext"]),
        _ => (&["p:spPr", "a:xfrm", "a:off"], &["p:spPr", "a:xfrm", "a:ext"]),
    };
    let off = node.path(off_path).into_iter().next()?;
    let ext = node.path(ext_path).into_iter().next()?;
    Some((off, ext))
}

fn op_group_objects(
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

fn op_ungroup_objects(package: &mut Package, target: &SlideObjectRef) -> Result<()> {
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

fn copy_embedded_workbook(package: &mut Package, src_book: &str) -> Result<String> {
    let ext = src_book
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_owned());
    let dst_book = next_numbered_part(package, "ppt/embeddings/embedded", &ext);
    let bytes = package.read(src_book)?.to_vec();
    package.set(dst_book.clone(), bytes)?;
    if ext == "xlsx" {
        ensure_content_type_default(
            package,
            "xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )?;
    }
    Ok(dst_book)
}

/// Deep-copy a chart part (and its embedded workbook) so a duplicated slide owns its own data.
fn duplicate_chart_part(package: &mut Package, src_chart: &str) -> Result<String> {
    let chart_xml = package.read(src_chart)?.to_vec();
    let dst_chart = next_numbered_part(package, "ppt/charts/chart", "xml");
    package.set(dst_chart.clone(), chart_xml)?;
    ensure_content_type_override(
        package,
        &dst_chart,
        "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
    )?;
    let src_rels = rels_path_for(src_chart)?;
    let mut rebuilt = rels_header();
    if package.has_part(&src_rels) {
        let rels_root = parse(&package.read(&src_rels)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if ty.ends_with("/package") {
                if let Ok(resolved) = resolve_rel_target(src_chart, tgt) {
                    if package.has_part(&resolved) {
                        let dst_book = copy_embedded_workbook(package, &resolved)?;
                        let target = relative_target_between(&dst_chart, &dst_book);
                        rebuilt.push_str(&format!(
                            "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                        ));
                        continue;
                    }
                }
            }
            // Colors/style and other read-only companions stay shared.
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"/>",
                quick_xml::escape::escape(tgt)
            ));
        }
    }
    package.set(rels_path_for(&dst_chart)?, rebuilt.into_bytes())?;
    Ok(dst_chart)
}

/// Copy a notes slide so the duplicate owns independent notes text. Returns `None` when the
/// destination package has no notes master (a notes slide would then be invalid).
fn duplicate_notes_slide(package: &mut Package, src_notes: &str) -> Result<Option<String>> {
    let Some(dst_master) = package
        .all_part_names()
        .into_iter()
        .find(|n| n.starts_with("ppt/notesMasters/") && n.ends_with(".xml"))
    else {
        return Ok(None);
    };
    if !package.has_part(src_notes) {
        return Ok(None);
    }
    let notes_xml = package.read(src_notes)?.to_vec();
    let dst_notes = next_numbered_part(package, "ppt/notesSlides/notesSlide", "xml");
    package.set(dst_notes.clone(), notes_xml)?;
    ensure_content_type_override(
        package,
        &dst_notes,
        "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
    )?;
    let src_rels = rels_path_for(src_notes)?;
    let mut rebuilt = rels_header();
    if package.has_part(&src_rels) {
        let rels_root = parse(&package.read(&src_rels)?)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            if rel
                .attrs
                .get("TargetMode")
                .is_some_and(|mode| mode != "Internal")
            {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if ty.ends_with("/notesMaster") {
                let target = relative_target_between(&dst_notes, &dst_master);
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{target}\"/>"
                ));
                continue;
            }
            rebuilt.push_str(&format!(
                "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\"/>",
                quick_xml::escape::escape(tgt)
            ));
        }
    }
    rebuilt.push_str("</Relationships>");
    package.set(rels_path_for(&dst_notes)?, rebuilt.into_bytes())?;
    Ok(Some(dst_notes))
}

fn relative_target_between(from_part: &str, to_part: &str) -> String {
    let from_dirs: Vec<&str> = from_part
        .rsplit_once('/')
        .map(|(d, _)| d.split('/').filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let to_segs: Vec<&str> = to_part.split('/').filter(|s| !s.is_empty()).collect();
    let mut common = 0usize;
    while common < from_dirs.len() && common + 1 < to_segs.len() && from_dirs[common] == to_segs[common]
    {
        common += 1;
    }
    let mut out = Vec::new();
    for _ in common..from_dirs.len() {
        out.push("..");
    }
    for seg in &to_segs[common..] {
        out.push(seg);
    }
    out.join("/")
}

fn copy_part_closure(
    src_pkg: &Package,
    dst_pkg: &mut Package,
    src_part: &str,
    rel_type: &str,
    copied: &mut BTreeMap<String, String>,
) -> Result<String> {
    if let Some(existing) = copied.get(src_part) {
        return Ok(existing.clone());
    }
    let ext = src_part
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_owned());
    let dst_part = if rel_type.ends_with("/image") || src_part.starts_with("ppt/media/") {
        let m = next_media_number(dst_pkg);
        let p = format!("ppt/media/image{m}.{ext}");
        let ct = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            _ => "application/octet-stream",
        };
        ensure_content_type_default(dst_pkg, &ext, ct)?;
        p
    } else if rel_type.ends_with("/chart") || src_part.starts_with("ppt/charts/") {
        let p = next_numbered_part(dst_pkg, "ppt/charts/chart", "xml");
        ensure_content_type_override(
            dst_pkg,
            &p,
            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        )?;
        p
    } else if src_part.starts_with("ppt/embeddings/") || ext == "xlsx" {
        let p = next_numbered_part(dst_pkg, "ppt/embeddings/embedded", &ext);
        if ext == "xlsx" {
            ensure_content_type_default(
                dst_pkg,
                "xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )?;
        }
        p
    } else {
        next_numbered_part(dst_pkg, "ppt/imported/part", &ext)
    };

    let bytes = src_pkg.read(src_part)?.to_vec();
    dst_pkg.set(dst_part.clone(), bytes)?;
    copied.insert(src_part.to_owned(), dst_part.clone());

    let src_rels = rels_path_for(src_part)?;
    if src_pkg.has_part(&src_rels) {
        let rels_xml = src_pkg.read(&src_rels)?;
        let rels_root = parse(&rels_xml)?;
        let mut rebuilt = String::from(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        );
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            let is_ext = rel.attr("TargetMode").ok() == Some("External");
            if is_ext {
                rebuilt.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if let Ok(resolved) = resolve_rel_target(src_part, tgt) {
                if src_pkg.has_part(&resolved) {
                    let child_dst = copy_part_closure(src_pkg, dst_pkg, &resolved, ty, copied)?;
                    let rel_tgt = relative_target_between(&dst_part, &child_dst);
                    rebuilt.push_str(&format!(
                        "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{rel_tgt}\"/>"
                    ));
                }
            }
        }
        rebuilt.push_str("</Relationships>");
        let dst_rels = rels_path_for(&dst_part)?;
        dst_pkg.set(dst_rels, rebuilt.into_bytes())?;
    }
    Ok(dst_part)
}

fn op_import_slide_from_bytes(
    package: &mut Package,
    source_pptx_bytes: &[u8],
    source_slide_index: usize,
    insert_after: Option<&str>,
) -> Result<String> {
    let src_pkg = Package::open(Arc::from(source_pptx_bytes.to_vec()))?;
    let src_slide_part = slide(&src_pkg, source_slide_index)?;
    let src_slide_xml = src_pkg.read(&src_slide_part)?.to_vec();

    // Determine a valid slideLayout target in the destination package.
    let dst_ref_slide = match insert_after {
        Some(p) => p.to_owned(),
        None => slide(package, 0)?,
    };
    let dst_ref_rels = rels_path_for(&dst_ref_slide)?;
    let dst_layout_rel = if package.has_part(&dst_ref_rels) {
        let r_root = parse(&package.read(&dst_ref_rels)?)?;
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
    let dst_slide_part = format!("ppt/slides/slide{n}.xml");
    let dst_rels_path = format!("ppt/slides/_rels/slide{n}.xml.rels");
    package.set(dst_slide_part.clone(), src_slide_xml)?;

    let mut copied = BTreeMap::new();
    let mut rebuilt_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    );
    let mut has_layout = false;
    let src_rels_path = rels_path_for(&src_slide_part)?;
    if src_pkg.has_part(&src_rels_path) {
        let rels_xml = src_pkg.read(&src_rels_path)?;
        let rels_root = parse(&rels_xml)?;
        for rel in rels_root.path(&["rel:Relationship"]) {
            let Ok(id) = rel.attr("Id") else { continue };
            let Ok(ty) = rel.attr("Type") else { continue };
            let Ok(tgt) = rel.attr("Target") else { continue };
            let is_ext = rel.attr("TargetMode").ok() == Some("External");
            if is_ext {
                rebuilt_rels.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{}\" TargetMode=\"External\"/>",
                    quick_xml::escape::escape(tgt)
                ));
                continue;
            }
            if ty.ends_with("/slideLayout") {
                has_layout = true;
                rebuilt_rels.push_str(&format!(
                    "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{dst_layout_rel}\"/>"
                ));
                continue;
            }
            // Skip notesSlide during cross-deck import to avoid dangling notesMaster refs
            if ty.ends_with("/notesSlide") {
                continue;
            }
            if let Ok(resolved) = resolve_rel_target(&src_slide_part, tgt) {
                if src_pkg.has_part(&resolved) {
                    let dst_child =
                        copy_part_closure(&src_pkg, package, &resolved, ty, &mut copied)?;
                    let rel_tgt = relative_target_between(&dst_slide_part, &dst_child);
                    rebuilt_rels.push_str(&format!(
                        "<Relationship Id=\"{id}\" Type=\"{ty}\" Target=\"{rel_tgt}\"/>"
                    ));
                }
            }
        }
    }
    if !has_layout {
        rebuilt_rels.push_str(&format!(
            "<Relationship Id=\"rId999\" Type=\"{OFFICE_RELS}/slideLayout\" Target=\"{dst_layout_rel}\"/>"
        ));
    }
    rebuilt_rels.push_str("</Relationships>");
    package.set(dst_rels_path, rebuilt_rels.into_bytes())?;
    register_slide_in_package(package, &dst_slide_part, insert_after)?;
    Ok(dst_slide_part)
}

fn parse_rgb_hex(hex: &str) -> Result<String> {
    let trimmed = hex.trim().trim_start_matches('#').to_ascii_uppercase();
    if trimmed.len() != 6 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("colorHex must be 6-digit RGB hex".into());
    }
    Ok(trimmed)
}

fn op_add_table_row(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    insert_after_row: Option<usize>,
    cells: &[String],
) -> Result<()> {
    for c in cells {
        validate_xml_text(c)?;
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let rows = tbl.path(&["a:tr"]);
    if rows.is_empty() {
        return Err("table has no existing rows".into());
    }
    let col_count = tbl
        .path(&["a:tblGrid", "a:gridCol"])
        .len()
        .max(rows[0].path(&["a:tc"]).len());
    if col_count == 0 {
        return Err("table has zero columns".into());
    }
    let template_row = match insert_after_row {
        Some(idx) => *rows.get(idx).ok_or("insert_after_row out of range")?,
        None => *rows.last().unwrap(),
    };
    let h_attr = template_row.attr("h").unwrap_or("370840");
    let mut new_row = format!("<a:tr h=\"{h_attr}\">");
    for c in 0..col_count {
        let text = cells.get(c).map(String::as_str).unwrap_or("");
        let escaped = quick_xml::escape::escape(text);
        new_row.push_str(&format!(
            "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{escaped}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>"
        ));
    }
    new_row.push_str("</a:tr>");

    let insert_pos = template_row.outer_span.end;
    let mut out = xml.to_vec();
    out.splice(insert_pos..insert_pos, new_row.into_bytes());
    package.set(target_ref.slide_part.clone(), out)
}

fn op_delete_table_row(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row_idx: usize,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let rows = tbl.path(&["a:tr"]);
    if rows.len() <= 1 {
        return Err("cannot delete the last remaining table row".into());
    }
    let target_row = rows.get(row_idx).ok_or("table row out of range")?;
    let mut out = xml.to_vec();
    out.splice(target_row.outer_span.clone(), std::iter::empty());
    package.set(target_ref.slide_part.clone(), out)
}

fn op_add_table_col(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    width_emu: Option<i64>,
) -> Result<()> {
    let col_w = width_emu.unwrap_or(1_524_000).clamp(200_000, 12_000_000);
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let tbl_grid = one(tbl.path(&["a:tblGrid"]))?;
    let rows = tbl.path(&["a:tr"]);
    if rows.is_empty() {
        return Err("table has no rows".into());
    }
    let mut edits: Vec<(Range<usize>, Vec<u8>)> = Vec::new();
    let grid_col_xml = format!("<a:gridCol w=\"{col_w}\"/>");
    edits.push((tbl_grid.inner_span.end..tbl_grid.inner_span.end, grid_col_xml.into_bytes()));
    let empty_cell = "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t></a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>";
    for row in rows {
        edits.push((row.inner_span.end..row.inner_span.end, empty_cell.as_bytes().to_vec()));
    }
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    let mut out = xml.to_vec();
    for (range, bytes) in edits {
        out.splice(range, bytes);
    }
    package.set(target_ref.slide_part.clone(), out)
}

fn op_delete_table_col(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    col_idx: usize,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let grid_cols = tbl.path(&["a:tblGrid", "a:gridCol"]);
    if grid_cols.len() <= 1 {
        return Err("cannot delete the last remaining table column".into());
    }
    let target_col = grid_cols.get(col_idx).ok_or("table column out of range")?;
    let mut edits: Vec<(Range<usize>, Vec<u8>)> = Vec::new();
    edits.push((target_col.outer_span.clone(), Vec::new()));
    for row in tbl.path(&["a:tr"]) {
        let cells = row.path(&["a:tc"]);
        if let Some(tc) = cells.get(col_idx) {
            edits.push((tc.outer_span.clone(), Vec::new()));
        }
    }
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    let mut out = xml.to_vec();
    for (range, bytes) in edits {
        out.splice(range, bytes);
    }
    package.set(target_ref.slide_part.clone(), out)
}

fn op_set_table_style_flags(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    first_row: Option<bool>,
    band_row: Option<bool>,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))?;
    let mut out = xml.to_vec();
    if let Some(tbl_pr) = tbl.path(&["a:tblPr"]).into_iter().next() {
        let mut attrs = tbl_pr.attrs.clone();
        if let Some(fr) = first_row {
            attrs.insert("firstRow".to_owned(), if fr { "1" } else { "0" }.to_owned());
        }
        if let Some(br) = band_row {
            attrs.insert("bandRow".to_owned(), if br { "1" } else { "0" }.to_owned());
        }
        let attr_str: String = attrs
            .iter()
            .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
            .collect();
        let inner = &xml[tbl_pr.inner_span.clone()];
        let rebuilt = if inner.is_empty() {
            format!("<a:tblPr{attr_str}/>")
        } else {
            format!("<a:tblPr{attr_str}>{}</a:tblPr>", String::from_utf8_lossy(inner))
        };
        out.splice(tbl_pr.outer_span.clone(), rebuilt.into_bytes());
    } else {
        let mut attrs = String::new();
        if let Some(fr) = first_row {
            attrs.push_str(&format!(" firstRow=\"{}\"", if fr { "1" } else { "0" }));
        }
        if let Some(br) = band_row {
            attrs.push_str(&format!(" bandRow=\"{}\"", if br { "1" } else { "0" }));
        }
        let tag = format!("<a:tblPr{attrs}/>");
        out.splice(tbl.inner_span.start..tbl.inner_span.start, tag.into_bytes());
    }
    package.set(target_ref.slide_part.clone(), out)
}

fn op_replace_picture(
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
    let rebuilt = if inner.is_empty() {
        format!("<a:blip{attr_str}/>")
    } else {
        format!("<a:blip{attr_str}>{inner}</a:blip>")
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


fn table_node<'a>(frame: &'a Node) -> Result<&'a Node> {
    one(frame.path(&["a:graphic", "a:graphicData", "a:tbl"]))
}

fn table_row_nodes<'a>(tbl: &'a Node) -> Vec<&'a Node> {
    tbl.path(&["a:tr"])
}

fn table_cell_node<'a>(tbl: &'a Node, row: usize, col: usize) -> Result<&'a Node> {
    let rows = table_row_nodes(tbl);
    let tr = rows.get(row).ok_or("table row index out of range")?;
    let cells = tr.path(&["a:tc"]);
    cells
        .get(col)
        .copied()
        .ok_or_else(|| "table column index out of range".into())
}

/// Rebuild an element's start tag: strip `remove`, then replace/insert `set` attributes.
fn rebuild_start_tag(
    open_tag: &str,
    set: &[(&str, String)],
    remove: &[&str],
) -> Result<String> {
    let mut tag = open_tag.to_owned();
    let mut spans: Vec<Range<usize>> = Vec::new();
    for name in remove {
        if let Some(span) = open_tag_attr_span(&tag, name) {
            let bytes = tag.as_bytes();
            let mut start = span.start;
            while start > 0 && (bytes[start - 1] as char).is_ascii_whitespace() {
                start -= 1;
            }
            spans.push(start..span.end);
        }
    }
    spans.sort_by(|a, b| b.start.cmp(&a.start));
    for span in spans {
        tag.replace_range(span, "");
    }
    for (name, value) in set {
        let escaped = quick_xml::escape::escape(value);
        if let Some(span) = open_tag_attr_span(&tag, name) {
            tag.replace_range(span, &format!("{name}=\"{escaped}\""));
        } else {
            let insert_at = tag
                .rfind('>')
                .ok_or("malformed start tag")?;
            let insert_at = if tag[..insert_at].ends_with('/') {
                insert_at - 1
            } else {
                insert_at
            };
            tag.insert_str(insert_at, &format!(" {name}=\"{escaped}\""));
        }
    }
    Ok(tag)
}

fn table_cell_has_merge(tc: &Node) -> bool {
    ["gridSpan", "rowSpan", "hMerge", "vMerge"]
        .iter()
        .any(|name| tc.attrs.contains_key(*name))
}

fn apply_start_tag_edits(
    xml: &[u8],
    edits: Vec<(Range<usize>, String)>,
) -> Result<Vec<u8>> {
    let mut out = xml.to_vec();
    let mut edits = edits;
    edits.sort_by(|a, b| b.0.start.cmp(&a.0.start));
    for (span, tag) in edits {
        out.splice(span, tag.into_bytes());
    }
    Ok(out)
}

fn op_merge_table_cells(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row: usize,
    col: usize,
    rows: usize,
    cols: usize,
) -> Result<()> {
    if rows == 0 || cols == 0 {
        return Err("merge span must be positive".into());
    }
    if rows > 64 || cols > 64 {
        return Err("merge span is too large".into());
    }
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = table_node(frame)?;
    let row_nodes = table_row_nodes(tbl);
    if row + rows > row_nodes.len() {
        return Err("merge range exceeds table rows".into());
    }
    let col_count = row_nodes
        .first()
        .map(|tr| tr.path(&["a:tc"]).len())
        .unwrap_or(0);
    if col + cols > col_count {
        return Err("merge range exceeds table columns".into());
    }
    for r in row..row + rows {
        for c in col..col + cols {
            let tc = table_cell_node(tbl, r, c)?;
            if table_cell_has_merge(tc) {
                return Err("merge range overlaps an existing merge".into());
            }
        }
    }

    let mut edits: Vec<(Range<usize>, String)> = Vec::new();
    for r in row..row + rows {
        for c in col..col + cols {
            let tc = table_cell_node(tbl, r, c)?;
            let tag_start = tc.outer_span.start;
            let tag_end = tc.inner_span.start;
            let open_tag = std::str::from_utf8(&xml[tag_start..tag_end])?;
            let mut set: Vec<(&str, String)> = Vec::new();
            if r == row && c == col {
                if cols > 1 {
                    set.push(("gridSpan", cols.to_string()));
                }
                if rows > 1 {
                    set.push(("rowSpan", rows.to_string()));
                }
                edits.push((
                    tag_start..tag_end,
                    rebuild_start_tag(open_tag, &set, &["hMerge", "vMerge"])?,
                ));
                continue;
            }
            let mut set: Vec<(&str, String)> = Vec::new();
            if c > col {
                set.push(("hMerge", "1".to_owned()));
            }
            if r > row {
                set.push(("vMerge", "1".to_owned()));
            }
            edits.push((
                tag_start..tag_end,
                rebuild_start_tag(open_tag, &set, &["gridSpan", "rowSpan"])?,
            ));
        }
    }
    let updated = apply_start_tag_edits(&xml, edits)?;
    package.set(target_ref.slide_part.clone(), updated)
}

fn op_split_table_cells(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row: usize,
    col: usize,
) -> Result<()> {
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = table_node(frame)?;
    let origin = table_cell_node(tbl, row, col)?;
    let row_span = origin
        .attr("rowSpan")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1);
    let col_span = origin
        .attr("gridSpan")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1);
    if row_span <= 1 && col_span <= 1 {
        return Err("cell is not merged".into());
    }

    let mut edits: Vec<(Range<usize>, String)> = Vec::new();
    for r in row..row + row_span {
        for c in col..col + col_span {
            let Some(tc) = table_row_nodes(tbl)
                .get(r)
                .and_then(|tr| tr.path(&["a:tc"]).get(c).copied())
            else {
                continue;
            };
            let tag_start = tc.outer_span.start;
            let tag_end = tc.inner_span.start;
            let open_tag = std::str::from_utf8(&xml[tag_start..tag_end])?;
            edits.push((
                tag_start..tag_end,
                rebuild_start_tag(
                    open_tag,
                    &[],
                    &["gridSpan", "rowSpan", "hMerge", "vMerge"],
                )?,
            ));
        }
    }
    let updated = apply_start_tag_edits(&xml, edits)?;
    package.set(target_ref.slide_part.clone(), updated)
}

fn op_set_table_cell_style(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    row: usize,
    col: usize,
    fill_hex: Option<&str>,
    border_hex: Option<&str>,
    border_width_pt: Option<f32>,
) -> Result<()> {
    if let Some(width) = border_width_pt {
        if !(0.25..=20.0).contains(&width) {
            return Err("table border width out of range (0.25..=20pt)".into());
        }
    }
    let fill = match fill_hex {
        Some(hex) => Some(parse_rgb_hex(hex)?),
        None => None,
    };
    let border = match border_hex {
        Some(hex) => Some(parse_rgb_hex(hex)?),
        None => None,
    };
    if fill.is_none() && border.is_none() {
        return Ok(());
    }

    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let frame = find_target_node(&root, target_ref)?;
    let tbl = table_node(frame)?;
    let tc = table_cell_node(tbl, row, col)?;
    let width = ((border_width_pt.unwrap_or(1.0) as f64) * 12700.0).round() as i64;

    let mut content = String::new();
    if let Some(hex) = fill {
        content.push_str(&format!(
            "<a:solidFill><a:srgbClr val=\"{hex}\"/></a:solidFill>"
        ));
    }
    if let Some(hex) = border {
        for side in ["lnL", "lnR", "lnT", "lnB"] {
            content.push_str(&format!(
                "<a:{side} w=\"{width}\"><a:solidFill><a:srgbClr val=\"{hex}\"/></a:solidFill></a:{side}>"
            ));
        }
    }

    let tc_pr = tc.path(&["a:tcPr"]).into_iter().next();
    let mut out = xml.to_vec();
    match tc_pr {
        Some(tc_pr) => {
            // Preserve existing margins/anchors and any non-fill/non-border children.
            let mut kept = String::new();
            for child in &tc_pr.children {
                if matches!(
                    child.name.as_str(),
                    "a:solidFill" | "a:lnL" | "a:lnR" | "a:lnT" | "a:lnB"
                ) {
                    continue;
                }
                kept.push_str(std::str::from_utf8(&xml[child.outer_span.clone()])?);
            }
            let rebuilt = if tc_pr.outer_span.end == tc_pr.inner_span.end {
                // Self-closing `<a:tcPr/>`.
                let attrs = tc_pr
                    .attrs
                    .iter()
                    .map(|(k, v)| format!(" {k}=\"{}\"", quick_xml::escape::escape(v)))
                    .collect::<String>();
                format!("<a:tcPr{attrs}>{kept}{content}</a:tcPr>")
            } else {
                let mut inner = String::new();
                inner.push_str(&kept);
                inner.push_str(&content);
                let open_tag =
                    std::str::from_utf8(&xml[tc_pr.outer_span.start..tc_pr.inner_span.start])?;
                format!("{open_tag}{inner}</a:tcPr>")
            };
            out.splice(tc_pr.outer_span.clone(), rebuilt.into_bytes());
        }
        None => {
            let rebuilt = format!("<a:tcPr>{content}</a:tcPr>");
            let insert_at = tc.inner_span.end;
            out.splice(insert_at..insert_at, rebuilt.into_bytes());
        }
    }
    package.set(target_ref.slide_part.clone(), out)
}

fn op_set_slide_hidden(package: &mut Package, slide_part: &str, hidden: bool) -> Result<()> {
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    // Only patch the `show` attribute in place. Rebuilding `<p:sld ...>` would drop the
    // namespace declarations that `parse()` intentionally ignores (B1).
    let updated = set_start_tag_attr(&xml, &root, "show", if hidden { Some("0") } else { None })?;
    package.set(slide_part.to_owned(), updated)
}

fn node_contains_shape_target(node: &Node, spid: &str) -> bool {
    if node.name == "p:spTgt" && node.attr("spid").ok() == Some(spid) {
        return true;
    }
    node.children
        .iter()
        .any(|child| node_contains_shape_target(child, spid))
}

/// Innermost `p:par` inside `node` that still contains the target `spid`.
fn innermost_animation_par<'a>(node: &'a Node, spid: &str) -> Option<&'a Node> {
    for child in &node.children {
        if child.name == "p:par" {
            if node_contains_shape_target(child, spid) {
                return Some(innermost_animation_par(child, spid).unwrap_or(child));
            }
        } else if node_contains_shape_target(child, spid) {
            if let Some(found) = innermost_animation_par(child, spid) {
                return Some(found);
            }
        }
    }
    None
}

fn collect_animation_pars(node: &Node, spid: &str, out: &mut Vec<Range<usize>>) {
    for child in &node.children {
        if child.name == "p:par" {
            if !node_contains_shape_target(child, spid) {
                continue;
            }
            let span = innermost_animation_par(child, spid)
                .map(|p| p.outer_span.clone())
                .unwrap_or_else(|| child.outer_span.clone());
            out.push(span);
        } else {
            collect_animation_pars(child, spid, out);
        }
    }
}

fn max_timing_node_id(node: &Node) -> u32 {
    let mut max_id = 0u32;
    if node.name == "p:cTn" {
        if let Ok(id) = node.attr("id").and_then(|s| Ok(s.parse::<u32>().unwrap_or(0))) {
            max_id = max_id.max(id);
        }
    }
    for child in &node.children {
        max_id = max_id.max(max_timing_node_id(child));
    }
    max_id
}

fn animation_effect_par(pid: u32, spid: &str, par_id: u32, effect_id: u32, set_id: u32) -> String {
    let spid = quick_xml::escape::escape(spid);
    format!(
        "<p:par><p:cTn id=\"{par_id}\" fill=\"hold\"><p:stCondLst><p:cond delay=\"indefinite\"/></p:stCondLst><p:childTnLst><p:par><p:cTn id=\"{effect_id}\" presetID=\"{pid}\" presetClass=\"entr\" presetSubtype=\"0\" fill=\"hold\" nodeType=\"clickEffect\"><p:stCondLst><p:cond delay=\"0\"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id=\"{set_id}\" dur=\"1\" fill=\"hold\"><p:stCondLst><p:cond delay=\"0\"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid=\"{spid}\"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val=\"visible\"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>"
    )
}

fn animation_timing_wrapper(effect_par: &str) -> String {
    format!(
        "<p:timing><p:tnLst><p:par><p:cTn id=\"1\" dur=\"indefinite\" restart=\"never\" nodeType=\"tmRoot\"><p:childTnLst><p:seq concurrent=\"1\" nextAc=\"seek\"><p:cTn id=\"2\" dur=\"indefinite\" nodeType=\"mainSeq\"><p:childTnLst>{effect_par}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>"
    )
}

/// Byte position where a new effect par may be appended inside the main sequence.
fn animation_insert_pos(root: &Node) -> Result<usize> {
    if let Some(seq) = root
        .path(&["p:timing", "p:tnLst", "p:par", "p:cTn", "p:childTnLst", "p:seq"])
        .into_iter()
        .next()
    {
        if let Some(ctn) = seq.path(&["p:cTn"]).into_iter().next() {
            if let Some(list) = ctn.path(&["p:childTnLst"]).into_iter().next() {
                return Ok(list.inner_span.end);
            }
        }
        return Ok(seq.inner_span.end);
    }
    if let Some(list) = root
        .path(&["p:timing", "p:tnLst", "p:par", "p:cTn", "p:childTnLst"])
        .into_iter()
        .next()
    {
        return Ok(list.inner_span.end);
    }
    Err("unsupported p:timing structure".into())
}

fn op_set_object_animation(
    package: &mut Package,
    target_ref: &SlideObjectRef,
    effect: &str,
) -> Result<()> {
    let preset_id = match effect {
        "none" => None,
        "appear" => Some(1),
        "fly" => Some(2),
        "fade" => Some(10),
        "zoom" => Some(23),
        _ => return Err("unsupported object animation effect".into()),
    };
    let xml = package.read(&target_ref.slide_part)?;
    let root = parse(&xml)?;
    let _ = find_target_node(&root, target_ref)?;
    let spid = target_ref.shape_id.clone();
    let has_timing = root.path(&["p:timing"]).into_iter().next().is_some();

    if !has_timing {
        let Some(pid) = preset_id else {
            // Nothing to remove: leave the slide untouched.
            return Ok(());
        };
        let effect_par = animation_effect_par(pid, &spid, 3, 4, 5);
        let timing_xml = animation_timing_wrapper(&effect_par);
        let insert_pos = root
            .path(&["p:extLst"])
            .into_iter()
            .next()
            .map(|n| n.outer_span.start)
            .unwrap_or(root.inner_span.end);
        let mut out = xml.to_vec();
        out.splice(insert_pos..insert_pos, timing_xml.into_bytes());
        return package.set(target_ref.slide_part.clone(), out);
    }

    // Timing already exists: only touch the nodes that target this shape, never the whole block.
    let mut spans: Vec<Range<usize>> = Vec::new();
    if let Some(timing) = root.path(&["p:timing"]).into_iter().next() {
        collect_animation_pars(timing, &spid, &mut spans);
    }
    let mut out = xml.to_vec();
    if !spans.is_empty() {
        spans.sort_by(|a, b| b.start.cmp(&a.start));
        for span in spans {
            out.splice(span, std::iter::empty());
        }
        package.set(target_ref.slide_part.clone(), out)?;
    }
    let Some(pid) = preset_id else {
        return Ok(());
    };

    // Re-parse the trimmed part so insertion offsets are fresh.
    let current = package.read(&target_ref.slide_part)?;
    let current_root = parse(&current)?;
    let base = max_timing_node_id(&current_root) + 1;
    let effect_par = animation_effect_par(pid, &spid, base, base + 1, base + 2);
    let insert_pos = animation_insert_pos(&current_root)?;
    let mut next = current.to_vec();
    next.splice(insert_pos..insert_pos, effect_par.into_bytes());
    package.set(target_ref.slide_part.clone(), next)
}

fn op_set_slide_background(
    package: &mut Package,
    slide_part: &str,
    color_hex: Option<&str>,
) -> Result<()> {
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let c_sld = one(root.path(&["p:cSld"]))?;
    let existing_bg = c_sld.path(&["p:bg"]).into_iter().next();
    let mut out = xml.to_vec();
    match color_hex {
        None => {
            if let Some(bg) = existing_bg {
                out.splice(bg.outer_span.clone(), std::iter::empty());
            }
        }
        Some(raw) => {
            let rgb = parse_rgb_hex(raw)?;
            let bg_xml = format!(
                "<p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"{rgb}\"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"
            );
            if let Some(bg) = existing_bg {
                out.splice(bg.outer_span.clone(), bg_xml.into_bytes());
            } else {
                let sp_tree = one(c_sld.path(&["p:spTree"]))?;
                let pos = sp_tree.outer_span.start;
                out.splice(pos..pos, bg_xml.into_bytes());
            }
        }
    }
    package.set(slide_part.to_owned(), out)
}

fn op_set_theme_accent_color(
    package: &mut Package,
    slot: &str,
    color_hex: &str,
) -> Result<()> {
    let allowed = [
        "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5",
        "accent6", "hlink", "folHlink",
    ];
    if !allowed.contains(&slot) {
        return Err("unsupported theme color slot".into());
    }
    let rgb = parse_rgb_hex(color_hex)?;
    let theme_part = package
        .all_part_names()
        .into_iter()
        .find(|n| n.starts_with("ppt/theme/theme") && n.ends_with(".xml"))
        .ok_or("no theme XML part found in package")?;
    let xml = package.read(&theme_part)?;
    let root = parse(&xml)?;
    let slot_tag = format!("a:{slot}");
    let slot_node = one(root.path(&["a:themeElements", "a:clrScheme", &slot_tag]))?;
    let replacement = format!("<a:srgbClr val=\"{rgb}\"/>");
    let mut out = xml.to_vec();
    out.splice(slot_node.inner_span.clone(), replacement.into_bytes());
    package.set(theme_part, out)
}

fn op_set_slide_transition(
    package: &mut Package,
    slide_part: &str,
    effect: &str,
    speed: Option<&str>,
) -> Result<()> {
    let spd = match speed.unwrap_or("med") {
        "slow" => "slow",
        "fast" => "fast",
        _ => "med",
    };
    let effect_tag = match effect {
        "none" => None,
        "fade" => Some("<p:fade/>"),
        "push" => Some("<p:push dir=\"l\"/>"),
        "wipe" => Some("<p:wipe dir=\"l\"/>"),
        "cut" => Some("<p:cut/>"),
        "cover" => Some("<p:cover dir=\"l\"/>"),
        _ => return Err("unsupported slide transition effect".into()),
    };
    let xml = package.read(slide_part)?;
    let root = parse(&xml)?;
    let existing = root.path(&["p:transition"]).into_iter().next();
    let mut out = xml.to_vec();
    match effect_tag {
        None => {
            if let Some(tr) = existing {
                out.splice(tr.outer_span.clone(), std::iter::empty());
            }
        }
        Some(inner) => {
            let tr_xml = format!("<p:transition spd=\"{spd}\">{inner}</p:transition>");
            if let Some(tr) = existing {
                out.splice(tr.outer_span.clone(), tr_xml.into_bytes());
            } else {
                // Schema order in p:sld: cSld, clrMapOvr, transition, timing, extLst
                let insert_pos = root
                    .path(&["p:timing"])
                    .into_iter()
                    .next()
                    .or_else(|| root.path(&["p:extLst"]).into_iter().next())
                    .map(|n| n.outer_span.start)
                    .unwrap_or(root.inner_span.end);
                out.splice(insert_pos..insert_pos, tr_xml.into_bytes());
            }
        }
    }
    package.set(slide_part.to_owned(), out)
}

fn op_generate_outline_slides(
    package: &mut Package,
    specs: &[OutlineSlideSpec],
    insert_after: Option<&str>,
) -> Result<Vec<String>> {
    if specs.is_empty() || specs.len() > 50 {
        return Err("outline slide count must be between 1 and 50".into());
    }
    let mut created = Vec::with_capacity(specs.len());
    let mut cursor: Option<String> = insert_after.map(ToOwned::to_owned);
    for spec in specs {
        validate_xml_text(&spec.title)?;
        for b in &spec.bullets {
            validate_xml_text(b)?;
        }
        let new_part = op_add_slide(package, cursor.as_deref())?;
        let slide_xml = package.read(&new_part)?;
        let slide_root = parse(&slide_xml)?;
        let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;

        let esc_title = quick_xml::escape::escape(&spec.title);
        let mut shapes_xml = format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Title\"/><p:cNvSpPr/><p:nvPr><p:ph type=\"title\"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"457200\"/><a:ext cx=\"10820400\" cy=\"1000000\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr anchor=\"ctr\"/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"3200\" b=\"1\"><a:solidFill><a:srgbClr val=\"0F172A\"/></a:solidFill></a:rPr><a:t>{esc_title}</a:t></a:r></a:p></p:txBody></p:sp>"
        );
        if !spec.bullets.is_empty() {
            let mut paras = String::new();
            for b in &spec.bullets {
                let esc_b = quick_xml::escape::escape(b);
                paras.push_str(&format!(
                    "<a:p><a:pPr marL=\"228600\" indent=\"-228600\"><a:buChar char=\"•\"/></a:pPr><a:r><a:rPr lang=\"zh-CN\" sz=\"1800\"><a:solidFill><a:srgbClr val=\"334155\"/></a:solidFill></a:rPr><a:t>{esc_b}</a:t></a:r></a:p>"
                ));
            }
            shapes_xml.push_str(&format!(
                "<p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Content\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"685800\" y=\"1650000\"/><a:ext cx=\"10820400\" cy=\"4500000\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap=\"square\"/><a:lstStyle/>{paras}</p:txBody></p:sp>"
            ));
        }

        let mut out_slide = slide_xml.to_vec();
        let pos = sp_tree.inner_span.end;
        out_slide.splice(pos..pos, shapes_xml.into_bytes());
        package.set(new_part.clone(), out_slide)?;

        if let Some(bg) = spec.background_hex.as_deref() {
            op_set_slide_background(package, &new_part, Some(bg))?;
        }
        cursor = Some(new_part.clone());
        created.push(new_part);
    }
    Ok(created)
}

fn op_apply_deck_uniform_style(
    package: &mut Package,
    title_font_size_pt: Option<f32>,
    body_font_size_pt: Option<f32>,
    title_color_hex: Option<&str>,
    body_color_hex: Option<&str>,
    background_hex: Option<&str>,
    transition_effect: Option<&str>,
) -> Result<Vec<String>> {
    let slide_parts: Vec<String> = package
        .all_part_names()
        .into_iter()
        .filter(|n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml"))
        .collect();
    let mut touched = Vec::new();
    for slide_part in slide_parts {
        let mut changed_this = false;
        if let Some(bg) = background_hex {
            op_set_slide_background(package, &slide_part, Some(bg))?;
            changed_this = true;
        }
        if let Some(eff) = transition_effect {
            op_set_slide_transition(package, &slide_part, eff, Some("med"))?;
            changed_this = true;
        }
        if title_font_size_pt.is_some()
            || body_font_size_pt.is_some()
            || title_color_hex.is_some()
            || body_color_hex.is_some()
        {
            let slide_xml = package.read(&slide_part)?;
            let slide_root = parse(&slide_xml)?;
            let sp_tree = one(slide_root.path(&["p:cSld", "p:spTree"]))?;
            let mut objs = Vec::new();
            collect_objects(
                &slide_part,
                &slide_xml,
                sp_tree,
                &[],
                Affine2D::identity(),
                &mut objs,
            );
            for obj in objs {
                if !obj.capabilities.iter().any(|c| c == "edit_text") {
                    continue;
                }
                let is_title = obj.ref_id.kind == "title";
                let sz = if is_title { title_font_size_pt } else { body_font_size_pt };
                let clr = if is_title { title_color_hex } else { body_color_hex };
                if sz.is_some() || clr.is_some() {
                    op_set_text_style(
                        package,
                        &obj.ref_id,
                        sz,
                        None,
                        clr,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                    )?;
                    changed_this = true;
                }
            }
        }
        if changed_this {
            touched.push(slide_part);
        }
    }
    Ok(touched)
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

pub use crate::doc::pptx_template::create_blank_pptx_bytes;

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
                        text_direction: None,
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
                        font_family: Some("Microsoft YaHei".into()),
                        color_hex: Some("#DC2626".into()),
                        bold: Some(true),
                        italic: Some(true),
                        underline: Some(true),
                        strikethrough: Some(false),
                        align: Some("ctr".into()),
                        bullet: Some("bullet".into()),
                        line_spacing: Some(1.5),
                        vertical_align: Some("ctr".into()),
                        text_direction: None,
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

    #[test]
    fn w6_nested_group_affine_projection_and_inverse_geometry() {
        let mut session = Session::create_blank().expect("blank");
        let slide1 = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        let grp_xml = concat!(
            r#"<p:grpSp>"#,
            r#"<p:nvGrpSpPr><p:cNvPr id="50" name="Group 50"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>"#,
            r#"<p:grpSpPr><a:xfrm><a:off x="1000000" y="500000"/><a:ext cx="4000000" cy="2000000"/><a:chOff x="200000" y="100000"/><a:chExt cx="2000000" cy="1000000"/></a:xfrm></p:grpSpPr>"#,
            r#"<p:sp><p:nvSpPr><p:cNvPr id="51" name="Grouped Box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>"#,
            r#"<p:spPr><a:xfrm><a:off x="400000" y="300000"/><a:ext cx="500000" cy="250000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>"#,
            r#"<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>编组内文本</a:t></a:r></a:p></p:txBody></p:sp>"#,
            r#"</p:grpSp></p:spTree>"#
        );
        let replaced = slide1.replace("</p:spTree>", grp_xml);
        session
            .live
            .set("ppt/slides/slide1.xml".to_owned(), replaced.into_bytes())
            .unwrap();

        let proj = session.project().unwrap();
        let grouped = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == "51")
            .expect("grouped shape");
        // Scale is 2x in both axes:
        // x = 1_000_000 + (400_000 - 200_000) * 2 = 1_400_000
        // y = 500_000 + (300_000 - 100_000) * 2 = 900_000
        assert_eq!((grouped.x, grouped.y, grouped.cx, grouped.cy), (1400000, 900000, 1000000, 500000));

        // Now set geometry in slide-space EMU and verify inverse transform maps cleanly back
        session
            .apply_ops(
                0,
                &[PptxOp::SetGeometry {
                    target: grouped.ref_id.clone(),
                    x: 2000000,
                    y: 1100000,
                    cx: 1200000,
                    cy: 600000,
                    rot: None,
                }],
            )
            .unwrap();
        let proj2 = session.project().unwrap();
        let grouped2 = proj2.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == "51")
            .unwrap();
        assert_eq!(
            (grouped2.x, grouped2.y, grouped2.cx, grouped2.cy),
            (2000000, 1100000, 1200000, 600000)
        );
    }

    #[test]
    fn w6_picture_crop_and_z_order_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        let tiny_png: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE,
        ];
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "rect".into(),
                        x: 1000000,
                        y: 1000000,
                        cx: 1500000,
                        cy: 1000000,
                        text: Some("底层形状".into()),
                        fill_hex: Some("#2563EB".into()),
                        stroke_hex: None,
                    },
                    PptxOp::InsertPicture {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        media_ext: "png".into(),
                        image_bytes: tiny_png,
                        x: 2000000,
                        y: 1500000,
                        cx: 2000000,
                        cy: 1500000,
                    },
                ],
            )
            .unwrap();
        let proj = session.project().unwrap();
        let title_ref = proj.slides[0].objects[0].ref_id.clone();
        let pic_ref = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "picture")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                1,
                &[
                    PptxOp::SetPictureCrop {
                        target: pic_ref.clone(),
                        left_pct: 10.0,
                        top_pct: 5.0,
                        right_pct: 15.0,
                        bottom_pct: 20.0,
                    },
                    PptxOp::ReorderObject {
                        target: title_ref.clone(),
                        action: "front".into(),
                    },
                ],
            )
            .unwrap();

        let proj2 = session.project().unwrap();
        assert_eq!(
            proj2.slides[0].objects.last().unwrap().ref_id.shape_id,
            title_ref.shape_id
        );
        let xml = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(xml.contains(r#"<a:srcRect l="10000" t="5000" r="15000" b="20000"/>"#));
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "validator errors: {:?}", val.errors);
    }

    #[test]
    fn w6_cross_deck_slide_import_copies_media_and_passes_validator() {
        let mut src = Session::create_blank().expect("src blank");
        let tiny_png: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE,
        ];
        let src_title = src.project().unwrap().slides[0].objects[0].ref_id.clone();
        src.apply_ops(
            0,
            &[
                PptxOp::SetText {
                    target: src_title,
                    expected_text: None,
                    new_text: "来自源文稿的页面".into(),
                },
                PptxOp::InsertPicture {
                    slide_part: "ppt/slides/slide1.xml".into(),
                    media_ext: "png".into(),
                    image_bytes: tiny_png,
                    x: 1000000,
                    y: 2000000,
                    cx: 2000000,
                    cy: 1500000,
                },
            ],
        )
        .unwrap();
        let (_, src_bytes) = src.save_snapshot().unwrap();

        let mut dst = Session::create_blank().expect("dst blank");
        dst.apply_ops(
            0,
            &[PptxOp::ImportSlideFromBytes {
                source_pptx_bytes: src_bytes,
                source_slide_index: 0,
                insert_after_slide_part: Some("ppt/slides/slide1.xml".into()),
            }],
        )
        .unwrap();

        let proj = dst.project().unwrap();
        assert_eq!(proj.slides.len(), 2);
        assert!(proj.slides[1]
            .objects
            .iter()
            .any(|o| o.text.as_deref() == Some("来自源文稿的页面")));
        assert!(proj.slides[1]
            .objects
            .iter()
            .any(|o| o.ref_id.kind == "picture"));
        let (_, saved) = dst.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "imported deck validator errors: {:?}", val.errors);
    }

    #[test]
    fn w7_table_add_and_delete_row_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        let slide1 = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        let tbl_xml = concat!(
            r#"<p:graphicFrame>"#,
            r#"<p:nvGraphicFramePr><p:cNvPr id="70" name="Table 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>"#,
            r#"<p:xfrm><a:off x="914400" y="1828800"/><a:ext cx="6000000" cy="1200000"/></p:xfrm>"#,
            r#"<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">"#,
            r#"<a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="3000000"/></a:tblGrid>"#,
            r#"<a:tr h="370840"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>项目</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>金额</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr>"#,
            r#"</a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree>"#
        );
        session
            .live
            .set(
                "ppt/slides/slide1.xml".to_owned(),
                slide1.replace("</p:spTree>", tbl_xml).into_bytes(),
            )
            .unwrap();
        let tbl_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == "70")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                0,
                &[
                    PptxOp::AddTableRow {
                        target: tbl_ref.clone(),
                        insert_after_row: Some(0),
                        cells: vec!["云服务".into(), "120万".into()],
                    },
                    PptxOp::AddTableRow {
                        target: tbl_ref.clone(),
                        insert_after_row: None,
                        cells: vec!["待删除行".into(), "0".into()],
                    },
                    PptxOp::DeleteTableRow {
                        target: tbl_ref,
                        row: 2,
                    },
                ],
            )
            .unwrap();

        let xml = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(xml.contains("<a:t>云服务</a:t>"));
        assert!(xml.contains("<a:t>120万</a:t>"));
        assert!(!xml.contains("待删除行"));
        let (_, saved) = session.save_snapshot().unwrap();
        assert!(crate::doc::pptx_validator::validate_pptx_bytes(&saved).ok);
    }

    #[test]
    fn w7_slide_background_theme_color_and_transition_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[
                    PptxOp::SetSlideBackground {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        color_hex: Some("#0f172a".into()),
                    },
                    PptxOp::SetThemeAccentColor {
                        slot: "accent1".into(),
                        color_hex: "#10b981".into(),
                    },
                    PptxOp::SetSlideTransition {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        effect: "fade".into(),
                        speed: Some("fast".into()),
                    },
                ],
            )
            .unwrap();

        let slide_xml = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(slide_xml.contains(r#"<p:bg><p:bgPr><a:solidFill><a:srgbClr val="0F172A"/>"#));
        assert!(slide_xml.contains(r#"<p:transition spd="fast"><p:fade/></p:transition>"#));
        let theme_xml = String::from_utf8(session.live.read("ppt/theme/theme1.xml").unwrap().to_vec()).unwrap();
        assert!(theme_xml.contains(r#"<a:accent1><a:srgbClr val="10B981"/></a:accent1>"#));

        // Update transition to wipe, then clear background & transition
        session
            .apply_ops(
                1,
                &[
                    PptxOp::SetSlideTransition {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        effect: "wipe".into(),
                        speed: Some("med".into()),
                    },
                    PptxOp::SetSlideBackground {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        color_hex: None,
                    },
                ],
            )
            .unwrap();
        let slide_xml2 = String::from_utf8(session.live.read("ppt/slides/slide1.xml").unwrap().to_vec()).unwrap();
        assert!(!slide_xml2.contains("<p:bg>"));
        assert!(slide_xml2.contains(r#"<p:transition spd="med"><p:wipe dir="l"/></p:transition>"#));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "W7 validator errors: {:?}", val.errors);
    }

    #[test]
    fn w8_generate_outline_slides_and_uniform_deck_style_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::GenerateOutlineSlides {
                    slides: vec![
                        OutlineSlideSpec {
                            title: "一、季度经营概览".into(),
                            bullets: vec!["营收同比增长 28%".into(), "毛利率提升 3.2pp".into()],
                            background_hex: Some("#ffffff".into()),
                        },
                        OutlineSlideSpec {
                            title: "二、核心产品进展".into(),
                            bullets: vec!["Binder PPTX 引擎落地".into(), "AgentEdit 单卡审阅闭环".into()],
                            background_hex: None,
                        },
                        OutlineSlideSpec {
                            title: "三、下季度规划".into(),
                            bullets: vec!["企业级客户试点".into()],
                            background_hex: None,
                        },
                    ],
                    insert_after_slide_part: Some("ppt/slides/slide1.xml".into()),
                }],
            )
            .unwrap();
        assert_eq!(session.project().unwrap().slides.len(), 4);

        session
            .apply_ops(
                1,
                &[PptxOp::ApplyDeckUniformStyle {
                    title_font_size_pt: Some(36.0),
                    body_font_size_pt: Some(16.0),
                    title_color_hex: Some("#1E3A8A".into()),
                    body_color_hex: Some("#334155".into()),
                    background_hex: Some("#F8FAFC".into()),
                    transition_effect: Some("fade".into()),
                }],
            )
            .unwrap();

        let proj = session.project().unwrap();
        assert_eq!(proj.slides.len(), 4);
        assert_eq!(proj.slides[1].title, "一、季度经营概览");
        assert_eq!(proj.slides[2].title, "二、核心产品进展");
        assert_eq!(proj.slides[3].title, "三、下季度规划");
        for idx in 1..=4 {
            let xml = String::from_utf8(
                session
                    .live
                    .read(&format!("ppt/slides/slide{idx}.xml"))
                    .unwrap()
                    .to_vec(),
            )
            .unwrap();
            assert!(xml.contains(r#"<a:srgbClr val="F8FAFC"/>"#));
            assert!(xml.contains(r#"<p:transition spd="med"><p:fade/></p:transition>"#));
            assert!(xml.contains(r#"sz="3600""#));
        }

        // Undo uniform style + undo outline returns cleanly to 1 slide; redo restores all 4
        session.undo().unwrap();
        session.undo().unwrap();
        assert_eq!(session.project().unwrap().slides.len(), 1);
        session.redo().unwrap();
        session.redo().unwrap();
        assert_eq!(session.project().unwrap().slides.len(), 4);

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "W8 outline+uniform validator errors: {:?}", val.errors);
    }

    #[test]
    fn p0_insert_table_and_set_shape_style_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertTable {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        rows: 3,
                        cols: 4,
                        x: 500_000,
                        y: 1_200_000,
                        cx: 7_200_000,
                        cy: 2_400_000,
                    },
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "roundRect".into(),
                        x: 500_000,
                        y: 3_800_000,
                        cx: 2_500_000,
                        cy: 800_000,
                        text: Some("高亮卡片".into()),
                        fill_hex: Some("#3B82F6".into()),
                        stroke_hex: None,
                    },
                ],
            )
            .unwrap();

        let proj = session.project().unwrap();
        let table_obj = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "table")
            .expect("inserted table projected");
        let shape_obj = proj.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "shape")
            .expect("inserted shape projected");

        session
            .apply_ops(
                1,
                &[
                    PptxOp::SetTableCell {
                        target: table_obj.ref_id.clone(),
                        row: 1,
                        col: 2,
                        expected_text: Some(String::new()),
                        new_text: "¥128万".into(),
                    },
                    PptxOp::SetShapeStyle {
                        target: shape_obj.ref_id.clone(),
                        fill_hex: Some("#10B981".into()),
                        no_fill: None,
                        stroke_hex: Some("#047857".into()),
                        stroke_width_pt: Some(2.0),
                    },
                ],
            )
            .unwrap();

        let xml = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(xml.contains("¥128万"));
        assert!(xml.contains(r#"<a:srgbClr val="10B981"/>"#));
        assert!(xml.contains(r#"w="25400""#));
        assert!(xml.contains(r#"<a:srgbClr val="047857"/>"#));

        // Switch shape to no_fill + no stroke
        session
            .apply_ops(
                2,
                &[PptxOp::SetShapeStyle {
                    target: shape_obj.ref_id.clone(),
                    fill_hex: None,
                    no_fill: Some(true),
                    stroke_hex: Some("none".into()),
                    stroke_width_pt: None,
                }],
            )
            .unwrap();
        let xml2 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(xml2.contains("<a:noFill/>"));
        assert!(xml2.contains("<a:ln><a:noFill/></a:ln>"));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "P0 table/shape style validator errors: {:?}", val.errors);
    }

    #[test]
    fn pptx_phase2_text_style_shapes_and_slide_size_pass_validator() {
        let mut session = Session::create_blank().expect("blank");
        let title_ref = session.project().unwrap().slides[0].objects[0].ref_id.clone();

        session
            .apply_ops(
                0,
                &[
                    PptxOp::SetTextStyle {
                        target: title_ref,
                        font_size_pt: Some(24.0),
                        font_family: Some("Microsoft YaHei".into()),
                        color_hex: Some("#0F172A".into()),
                        bold: Some(true),
                        italic: Some(false),
                        underline: Some(true),
                        strikethrough: Some(true),
                        align: Some("l".into()),
                        bullet: Some("number".into()),
                        line_spacing: Some(1.5),
                        vertical_align: Some("ctr".into()),
                        text_direction: None,
                    },
                    PptxOp::InsertShape {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        preset: "star5".into(),
                        x: 1_000_000,
                        y: 1_000_000,
                        cx: 1_500_000,
                        cy: 1_500_000,
                        text: Some("五角星".into()),
                        fill_hex: Some("#D97706".into()),
                        stroke_hex: None,
                    },
                    PptxOp::SetSlideSize {
                        width_emu: 9_144_000,
                        height_emu: 6_858_000,
                    },
                ],
            )
            .unwrap();

        let s1 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(s1.contains(r#"typeface="Microsoft YaHei""#));
        assert!(s1.contains(r#"u="sng""#));
        assert!(s1.contains(r#"strike="sngStrike""#));
        assert!(s1.contains(r#"<a:buAutoNum type="arabicPeriod"/>"#));
        assert!(s1.contains(r#"<a:spcPct val="150000"/>"#));
        assert!(s1.contains(r#"anchor="ctr""#));
        assert!(s1.contains(r#"prst="star5""#));

        let pres = String::from_utf8(
            session.live.read("ppt/presentation.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(pres.contains(r#"cx="9144000""#));
        assert!(pres.contains(r#"type="screen4x3""#));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "Phase 2 validator errors: {:?}", val.errors);
    }

    #[test]
    fn pptx_phase3_table_cols_replace_pic_hidden_and_animation_pass_validator() {
        let mut session = Session::create_blank().expect("blank");
        let tiny_png: Vec<u8> = vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
            0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78,
            0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
            0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertTable {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        rows: 2,
                        cols: 2,
                        x: 500_000,
                        y: 1_200_000,
                        cx: 4_000_000,
                        cy: 1_500_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        media_ext: "png".into(),
                        image_bytes: tiny_png.clone(),
                        x: 5_000_000,
                        y: 1_200_000,
                        cx: 2_000_000,
                        cy: 1_500_000,
                    },
                ],
            )
            .unwrap();

        let objs = &session.project().unwrap().slides[0].objects;
        let tbl_ref = objs
            .iter()
            .find(|o| o.ref_id.kind == "table")
            .unwrap()
            .ref_id
            .clone();
        let pic_ref = objs
            .iter()
            .find(|o| o.ref_id.kind == "picture")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                1,
                &[
                    PptxOp::AddTableCol {
                        target: tbl_ref.clone(),
                        width_emu: Some(1_800_000),
                    },
                    PptxOp::SetTableStyleFlags {
                        target: tbl_ref.clone(),
                        first_row: Some(true),
                        band_row: Some(true),
                    },
                    PptxOp::DeleteTableCol {
                        target: tbl_ref,
                        col: 0,
                    },
                    PptxOp::ReplacePicture {
                        target: pic_ref.clone(),
                        media_ext: "png".into(),
                        image_bytes: tiny_png,
                    },
                    PptxOp::SetObjectAnimation {
                        target: pic_ref,
                        effect: "fade".into(),
                    },
                    PptxOp::SetSlideHidden {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        hidden: true,
                    },
                ],
            )
            .unwrap();

        let s1 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(s1.contains(r#"firstRow="1""#));
        assert!(s1.contains(r#"bandRow="1""#));
        assert!(s1.contains(r#"show="0""#));
        assert!(s1.contains(r#"presetID="10""#));
        assert!(s1.contains("<p:timing>"));

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "Phase 3 validator errors: {:?}", val.errors);
    }

    // covers: BR-DOC-DATA-002, BR-ED-DATA-003, BR-DE-DATA-001
    #[test]
    fn vertical_and_multi_angle_textbox_insert_and_direction_switch_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertTextbox {
                    slide_part: "ppt/slides/slide1.xml".into(),
                    x: 914_400,
                    y: 914_400,
                    cx: 914_400,
                    cy: 4_114_800,
                    text: "竖排文本框".into(),
                    text_direction: Some("eaVert".into()),
                }],
            )
            .expect("insert vertical textbox");

        let proj1 = session.project().expect("proj1");
        let tb = proj1.slides[0]
            .objects
            .iter()
            .find(|o| o.text.as_deref() == Some("竖排文本框"))
            .expect("inserted vertical textbox projected");
        assert_eq!(tb.text_direction.as_deref(), Some("eaVert"));

        let s1 = String::from_utf8(
            session.live.read("ppt/slides/slide1.xml").unwrap().to_vec(),
        )
        .unwrap();
        assert!(s1.contains(r#"vert="eaVert""#));

        // 切换为旋转 270°（vert270），再切回横排（horz 移除 vert 属性）
        let tb_ref = tb.ref_id.clone();
        session
            .apply_ops(
                1,
                &[PptxOp::SetTextStyle {
                    target: tb_ref.clone(),
                    font_size_pt: None,
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    bullet: None,
                    line_spacing: None,
                    vertical_align: None,
                    text_direction: Some("vert270".into()),
                }],
            )
            .expect("switch to vert270");
        let proj2 = session.project().expect("proj2");
        let tb2 = proj2.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == tb_ref.shape_id)
            .unwrap();
        assert_eq!(tb2.text_direction.as_deref(), Some("vert270"));

        session
            .apply_ops(
                2,
                &[PptxOp::SetTextStyle {
                    target: tb_ref.clone(),
                    font_size_pt: None,
                    font_family: None,
                    color_hex: None,
                    bold: None,
                    italic: None,
                    underline: None,
                    strikethrough: None,
                    align: None,
                    bullet: None,
                    line_spacing: None,
                    vertical_align: None,
                    text_direction: Some("horz".into()),
                }],
            )
            .expect("switch back to horz");
        let proj3 = session.project().expect("proj3");
        let tb3 = proj3.slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.shape_id == tb_ref.shape_id)
            .unwrap();
        assert_eq!(tb3.text_direction, None);

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "vertical textbox validator errors: {:?}", val.errors);
    }
    // ── Batch 1 regression fixtures (ED-PPTX-BATCH1-01) ─────────────────────────

    const SLIDE1: &str = "ppt/slides/slide1.xml";
    const CHART_PART: &str = "ppt/charts/chart1.xml";
    const BOOK_PART: &str = "ppt/embeddings/embedded1.xlsx";
    const NOTES_PART: &str = "ppt/notesSlides/notesSlide1.xml";
    const NOTES_MASTER_PART: &str = "ppt/notesMasters/notesMaster1.xml";

    const DRAWING_NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const CHART_NS: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
    const REL_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const PRES_NS: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";

    fn xml_decl() -> &'static str {
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#
    }

    fn notes_master_xml() -> String {
        format!(
            r#"{}{}"#,
            xml_decl(),
            format!(
                r#"<p:notesMaster xmlns:a="{DRAWING_NS}" xmlns:r="{REL_NS}" xmlns:p="{PRES_NS}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>"#
            )
        )
    }

    fn notes_slide_xml(text: &str) -> String {
        format!(
            r#"{}{}"#,
            xml_decl(),
            format!(
                r#"<p:notes xmlns:a="{DRAWING_NS}" xmlns:r="{REL_NS}" xmlns:p="{PRES_NS}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="备注占位符"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>"#
            )
        )
    }

    /// Injects a notes master + one notes slide and links it to `slide_part`.
    fn install_notes_slide(session: &mut Session, slide_part: &str) {
        session
            .live
            .set(NOTES_MASTER_PART.into(), notes_master_xml().into_bytes())
            .unwrap();
        ensure_content_type_override(
            &mut session.live,
            NOTES_MASTER_PART,
            "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml",
        )
        .unwrap();
        session
            .live
            .set(NOTES_PART.into(), notes_slide_xml("原始备注").into_bytes())
            .unwrap();
        ensure_content_type_override(
            &mut session.live,
            NOTES_PART,
            "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
        )
        .unwrap();
        let notes_rels = format!(
            r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{OFFICE_RELS}/notesMaster" Target="../notesMasters/notesMaster1.xml"/></Relationships>"#,
            xml_decl()
        );
        session
            .live
            .set(rels_path_for(NOTES_PART).unwrap(), notes_rels.into_bytes())
            .unwrap();

        let slide_rels_path = rels_path_for(slide_part).unwrap();
        let rels_xml = session.live.read(&slide_rels_path).unwrap();
        let rels_root = parse(&rels_xml).unwrap();
        let rid = next_rel_id(&rels_root);
        let tag = format!(
            r#"<Relationship Id="{rid}" Type="{OFFICE_RELS}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>"#
        );
        let mut out = rels_xml.to_vec();
        out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
        session.live.set(slide_rels_path, out).unwrap();
    }

    fn tiny_png(seed: u8) -> Vec<u8> {
        vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, seed, seed,
        ]
    }

    fn media_count(session: &Session) -> usize {
        session
            .live
            .all_part_names()
            .into_iter()
            .filter(|n| n.starts_with("ppt/media/"))
            .count()
    }

    fn slide_image_rel_count(session: &Session, slide_part: &str) -> usize {
        let rels_path = rels_path_for(slide_part).unwrap();
        let root = parse(&session.live.read(&rels_path).unwrap()).unwrap();
        root.path(&["rel:Relationship"])
            .into_iter()
            .filter(|r| r.attr("Type").ok() == Some(&format!("{OFFICE_RELS}/image")))
            .count()
    }

    fn build_embedded_workbook() -> Vec<u8> {
        use std::io::Write as _;
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        let opts = || FileOptions::default().compression_method(CompressionMethod::Deflated);
        out.start_file("[Content_Types].xml", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("_rels/.rels", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("xl/workbook.xml", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{REL_NS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("xl/_rels/workbook.xml.rels", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.start_file("xl/worksheets/sheet1.xml", opts()).unwrap();
        out.write_all(
            format!(
                r#"{}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="B2"><v>120</v></c><c r="C2"><v>180</v></c></row><row r="3"><c r="B3"><v>130</v></c><c r="C3"><v>190</v></c></row></sheetData></worksheet>"#,
                xml_decl()
            )
            .as_bytes(),
        )
        .unwrap();
        out.finish().unwrap().into_inner()
    }

    fn chart_series_xml(kind: &str, label: &str, range: &str, v1: i32, v2: i32) -> String {
        format!(
            r#"<c:{kind}><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Sheet1!$A$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{label}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:val><c:numRef><c:f>{range}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>{v1}</c:v></c:pt><c:pt idx="1"><c:v>{v2}</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:{kind}>"#
        )
    }

    fn chart_xml(with_external: bool) -> String {
        let line = chart_series_xml("lineChart", "Line", "Sheet1!$B$2:$B$3", 120, 130);
        let bar = chart_series_xml("barChart", "Bar", "Sheet1!$C$2:$C$3", 180, 190);
        let external = if with_external {
            r#"<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>"#
        } else {
            ""
        };
        format!(
            r#"{}<c:chartSpace xmlns:c="{CHART_NS}" xmlns:a="{DRAWING_NS}" xmlns:r="{REL_NS}"><c:chart><c:plotArea>{line}{bar}</c:plotArea></c:chart>{external}</c:chartSpace>"#,
            xml_decl()
        )
    }

    /// Adds a combo chart (line series first, bar series second) to `slide_part`.
    fn install_combo_chart(
        session: &mut Session,
        slide_part: &str,
        with_external: bool,
    ) -> SlideObjectRef {
        session
            .live
            .set(CHART_PART.into(), chart_xml(with_external).into_bytes())
            .unwrap();
        ensure_content_type_override(
            &mut session.live,
            CHART_PART,
            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        )
        .unwrap();
        let mut chart_rels = format!(
            r#"{}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
            xml_decl()
        );
        if with_external {
            session
                .live
                .set(BOOK_PART.into(), build_embedded_workbook())
                .unwrap();
            ensure_content_type_default(
                &mut session.live,
                "xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
            .unwrap();
            chart_rels.push_str(&format!(
                r#"<Relationship Id="rId1" Type="{OFFICE_RELS}/package" Target="../embeddings/embedded1.xlsx"/>"#
            ));
        }
        chart_rels.push_str("</Relationships>");
        session
            .live
            .set(rels_path_for(CHART_PART).unwrap(), chart_rels.into_bytes())
            .unwrap();

        let slide_rels_path = rels_path_for(slide_part).unwrap();
        let rels_xml = session.live.read(&slide_rels_path).unwrap();
        let rels_root = parse(&rels_xml).unwrap();
        let rid = next_rel_id(&rels_root);
        let mut out = rels_xml.to_vec();
        let tag = format!(
            r#"<Relationship Id="{rid}" Type="{OFFICE_RELS}/chart" Target="../charts/chart1.xml"/>"#
        );
        out.splice(rels_root.inner_span.end..rels_root.inner_span.end, tag.into_bytes());
        session.live.set(slide_rels_path, out).unwrap();

        let mut slide_xml = String::from_utf8(session.live.read(slide_part).unwrap().to_vec()).unwrap();
        if !slide_xml.contains("xmlns:c=") {
            slide_xml = slide_xml.replacen(
                "<p:sld ",
                &format!(r#"<p:sld xmlns:c="{CHART_NS}" "#),
                1,
            );
        }
        let insert_at = slide_xml.rfind("</p:spTree>").expect("spTree close");
        let frame = format!(
            r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="90" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="4000000" cy="3000000"/></p:xfrm><a:graphic><a:graphicData uri="{CHART_NS}"><c:chart r:id="{rid}"/></a:graphicData></a:graphic></p:graphicFrame>"#
        );
        slide_xml.insert_str(insert_at, &frame);
        session.live.set(slide_part.into(), slide_xml.into_bytes()).unwrap();

        session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "chart")
            .expect("chart object projected")
            .ref_id
            .clone()
    }

    #[test]
    fn set_slide_hidden_patches_attribute_only_and_keeps_namespaces() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::SetSlideHidden {
                    slide_part: SLIDE1.into(),
                    hidden: true,
                }],
            )
            .expect("hide slide");

        let hidden_xml =
            String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(
            hidden_xml.contains("xmlns:p="),
            "namespace declarations must survive hide: {hidden_xml}"
        );
        assert!(hidden_xml.contains(r#"show="0""#));
        session.project().expect("projection after hide");
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "hide validator errors: {:?}", val.errors);

        session
            .apply_ops(
                1,
                &[PptxOp::SetSlideHidden {
                    slide_part: SLIDE1.into(),
                    hidden: false,
                }],
            )
            .expect("unhide slide");
        let shown_xml = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(shown_xml.contains("xmlns:p="));
        assert!(!shown_xml.contains(r#"show=""#));
        session.project().expect("projection after unhide");
    }

    #[test]
    fn delete_slide_removes_presentation_rel_and_exclusive_notes() {
        let mut session = Session::create_blank().expect("blank");
        let outcome = session
            .apply_ops(0, &[PptxOp::AddSlide { insert_after_slide_part: None }])
            .expect("add slide");
        let new_slide = outcome
            .affected_slide_parts
            .first()
            .expect("new slide part")
            .clone();
        install_notes_slide(&mut session, &new_slide);
        assert!(session.live.has_part(NOTES_PART));

        session
            .apply_ops(
                1,
                &[PptxOp::DeleteSlide {
                    slide_part: new_slide.clone(),
                }],
            )
            .expect("delete slide");

        assert!(!session.live.has_part(&new_slide));
        assert!(
            !session.live.has_part(NOTES_PART),
            "exclusive notes slide must be removed with its slide"
        );
        let pres_rels = String::from_utf8(
            session
                .live
                .read("ppt/_rels/presentation.xml.rels")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(
            !pres_rels.contains(&new_slide),
            "presentation relationship must be removed: {pres_rels}"
        );
        let proj = session.project().expect("project after delete");
        assert_eq!(proj.slides.len(), 1);
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "delete validator errors: {:?}", val.errors);
    }

    #[test]
    fn duplicate_slide_isolates_notes_from_source() {
        let mut session = Session::create_blank().expect("blank");
        install_notes_slide(&mut session, SLIDE1);
        let outcome = session
            .apply_ops(
                0,
                &[PptxOp::DuplicateSlide {
                    slide_part: SLIDE1.into(),
                }],
            )
            .expect("duplicate");
        let dup_part = outcome
            .affected_slide_parts
            .first()
            .expect("duplicate part")
            .clone();
        let dup_notes = find_internal_rel(&session.live, &dup_part, "/notesSlide")
            .expect("duplicate owns a notes slide")
            .1;
        assert_ne!(
            dup_notes, NOTES_PART,
            "duplicate must not share the source notes part"
        );

        session
            .apply_ops(
                1,
                &[PptxOp::SetSlideNotes {
                    slide_part: dup_part.clone(),
                    text: "副本备注".into(),
                }],
            )
            .expect("edit duplicate notes");
        let proj = session.project().unwrap();
        assert_eq!(proj.slides[0].notes_text, "原始备注");
        assert_eq!(proj.slides[1].notes_text, "副本备注");
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "duplicate validator errors: {:?}", val.errors);
    }

    #[test]
    fn insert_picture_reuses_identical_media_bytes() {
        let mut session = Session::create_blank().expect("blank");
        let png = tiny_png(0x11);
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "png".into(),
                        image_bytes: png.clone(),
                        x: 100_000,
                        y: 100_000,
                        cx: 900_000,
                        cy: 900_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "png".into(),
                        image_bytes: png,
                        x: 1_200_000,
                        y: 100_000,
                        cx: 900_000,
                        cy: 900_000,
                    },
                ],
            )
            .expect("insert pictures");
        assert_eq!(media_count(&session), 1, "identical bytes must share media");
        assert_eq!(slide_image_rel_count(&session, SLIDE1), 1);
        let pictures = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .filter(|o| o.ref_id.kind == "picture")
            .count();
        assert_eq!(pictures, 2);
    }

    #[test]
    fn replace_picture_reclaims_orphan_media_and_rel() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertPicture {
                    slide_part: SLIDE1.into(),
                    media_ext: "png".into(),
                    image_bytes: tiny_png(0x11),
                    x: 100_000,
                    y: 100_000,
                    cx: 900_000,
                    cy: 900_000,
                }],
            )
            .expect("insert");
        let pic_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "picture")
            .unwrap()
            .ref_id
            .clone();
        assert_eq!(media_count(&session), 1);

        session
            .apply_ops(
                1,
                &[PptxOp::ReplacePicture {
                    target: pic_ref,
                    media_ext: "png".into(),
                    image_bytes: tiny_png(0x22),
                }],
            )
            .expect("replace");
        assert_eq!(
            media_count(&session),
            1,
            "replaced media part must be reclaimed"
        );
        assert_eq!(slide_image_rel_count(&session, SLIDE1), 1);
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "replace validator errors: {:?}", val.errors);
    }

    #[test]
    fn set_chart_point_uses_document_order_for_combo_charts() {
        let mut session = Session::create_blank().expect("blank");
        let chart_ref = install_combo_chart(&mut session, SLIDE1, true);

        // Document order is line series (B: 120) first, bar series (C: 180) second.
        session
            .apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_ref.clone(),
                    series_index: 0,
                    point_index: 0,
                    expected_value: 120.0,
                    new_value: 999.0,
                }],
            )
            .expect("edit line series through index 0");

        let chart_body = String::from_utf8(
            session.live.read(CHART_PART).unwrap().to_vec(),
        )
        .unwrap();
        assert!(chart_body.contains("<c:v>999</c:v>"), "line cache updated");
        assert!(chart_body.contains("<c:v>180</c:v>"), "bar series untouched");

        let book = session.live.embedded(BOOK_PART).expect("workbook");
        let wb_main = book.office_part().unwrap();
        let sheet_part = target(&book, &wb_main, "rId1", "worksheet").unwrap();
        let cells = String::from_utf8(book.read(&sheet_part).unwrap().to_vec()).unwrap();
        assert!(cells.contains("<v>999</v>"), "B2 workbook cell updated: {cells}");
        assert!(cells.contains("<v>180</v>"), "C2 workbook cell untouched");

        let err = session
            .apply_ops(
                1,
                &[PptxOp::SetChartPoint {
                    target: chart_ref,
                    series_index: 5,
                    point_index: 0,
                    expected_value: 1.0,
                    new_value: 2.0,
                }],
            )
            .unwrap_err()
            .to_string();
        assert!(err.contains("out of range"), "unexpected error: {err}");
    }

    #[test]
    fn set_chart_point_reports_missing_workbook() {
        let mut session = Session::create_blank().expect("blank");
        let chart_ref = install_combo_chart(&mut session, SLIDE1, false);
        let err = session
            .apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_ref,
                    series_index: 0,
                    point_index: 0,
                    expected_value: 120.0,
                    new_value: 121.0,
                }],
            )
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("no embedded workbook"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn set_object_animation_keeps_other_objects_animations() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        let first = proj.slides[0].objects[0].ref_id.clone();
        let second = proj.slides[0].objects[1].ref_id.clone();

        session
            .apply_ops(
                0,
                &[PptxOp::SetObjectAnimation {
                    target: first.clone(),
                    effect: "fade".into(),
                }],
            )
            .expect("animate first");
        session
            .apply_ops(
                1,
                &[PptxOp::SetObjectAnimation {
                    target: second.clone(),
                    effect: "fly".into(),
                }],
            )
            .expect("animate second");

        let both = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(both.contains(&format!(r#"spid="{}""#, first.shape_id)));
        assert!(
            both.contains(&format!(r#"spid="{}""#, second.shape_id)),
            "second object animation must be kept when adding another: {both}"
        );

        session
            .apply_ops(
                2,
                &[PptxOp::SetObjectAnimation {
                    target: first.clone(),
                    effect: "none".into(),
                }],
            )
            .expect("remove first animation");
        let only_second = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(
            !only_second.contains(&format!(r#"spid="{}""#, first.shape_id)),
            "target animation must be removed"
        );
        assert!(
            only_second.contains(&format!(r#"spid="{}""#, second.shape_id)),
            "other object animations must survive"
        );
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "animation validator errors: {:?}", val.errors);
    }

    #[test]
    fn delete_object_removes_shape_and_passes_validator() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        assert!(proj.slides[0].objects.len() >= 2);
        let victim = proj.slides[0].objects[1].ref_id.clone();
        session
            .apply_ops(0, &[PptxOp::DeleteObject { target: victim.clone() }])
            .expect("delete object");
        let after = session.project().unwrap();
        assert!(after.slides[0]
            .objects
            .iter()
            .all(|o| o.ref_id.shape_id != victim.shape_id));
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "delete object validator errors: {:?}", val.errors);
    }

    #[test]
    fn set_slide_notes_creates_then_updates() {
        let mut session = Session::create_blank().expect("blank");
        // No notes slide in the blank deck: the op must create one (C1).
        session
            .apply_ops(
                0,
                &[PptxOp::SetSlideNotes {
                    slide_part: SLIDE1.into(),
                    text: "新建的备注".into(),
                }],
            )
            .expect("create notes slide");
        assert_eq!(
            session.project().unwrap().slides[0].notes_text,
            "新建的备注"
        );
        let notes_part = find_internal_rel(&session.live, SLIDE1, "/notesSlide")
            .expect("notes relationship created")
            .1;
        assert!(session.live.has_part(&notes_part));
        assert!(
            session
                .live
                .all_part_names()
                .iter()
                .any(|n| n.starts_with("ppt/notesMasters/")),
            "a notes master is created when the package has none"
        );
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "created notes validator errors: {:?}", val.errors);

        // Existing notes slide: update in place instead of creating a second part.
        session
            .apply_ops(
                1,
                &[PptxOp::SetSlideNotes {
                    slide_part: SLIDE1.into(),
                    text: "更新后的备注".into(),
                }],
            )
            .expect("update notes");
        assert_eq!(
            session.project().unwrap().slides[0].notes_text,
            "更新后的备注"
        );
        let notes_after = find_internal_rel(&session.live, SLIDE1, "/notesSlide")
            .expect("notes relationship kept")
            .1;
        assert_eq!(notes_part, notes_after);
    }

    #[test]
    fn insert_shape_rejects_invalid_color_hex() {
        let mut session = Session::create_blank().expect("blank");
        let err = session
            .apply_ops(
                0,
                &[PptxOp::InsertShape {
                    slide_part: SLIDE1.into(),
                    preset: "rect".into(),
                    x: 100_000,
                    y: 100_000,
                    cx: 900_000,
                    cy: 900_000,
                    text: None,
                    fill_hex: Some("\"><bad".into()),
                    stroke_hex: None,
                }],
            )
            .unwrap_err()
            .to_string();
        assert!(err.contains("6-digit RGB hex"), "unexpected error: {err}");
        assert_eq!(session.revision(), 0);
    }

    #[test]
    fn insert_chart_and_literal_point_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertChart {
                    slide_part: SLIDE1.into(),
                    chart_kind: "bar".into(),
                    categories: vec!["Q1".into(), "Q2".into()],
                    series: vec![ChartSeriesSpec {
                        name: "营收".into(),
                        values: vec![120.0, 180.0],
                    }],
                    x: 900_000,
                    y: 1_200_000,
                    cx: 5_000_000,
                    cy: 3_000_000,
                }],
            )
            .expect("insert chart");
        let chart_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "chart")
            .expect("chart projected")
            .ref_id
            .clone();
        let chart_part = find_internal_rel(&session.live, SLIDE1, "/chart")
            .expect("chart relationship")
            .1;
        let chart_xml =
            String::from_utf8(session.live.read(&chart_part).unwrap().to_vec()).unwrap();
        assert!(chart_xml.contains("<c:numLit>"));
        assert!(chart_xml.contains("<c:strLit>"));
        assert!(!chart_xml.contains("<c:externalData"));

        session
            .apply_ops(
                1,
                &[PptxOp::SetChartPoint {
                    target: chart_ref,
                    series_index: 0,
                    point_index: 1,
                    expected_value: 180.0,
                    new_value: 210.0,
                }],
            )
            .expect("edit literal point");
        let updated =
            String::from_utf8(session.live.read(&chart_part).unwrap().to_vec()).unwrap();
        assert!(updated.contains("<c:v>210</c:v>"));
        assert!(updated.contains("<c:v>120</c:v>"), "other point untouched");

        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "insert chart validator errors: {:?}", val.errors);
    }

    #[test]
    fn group_and_ungroup_preserve_geometry() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        let first = proj.slides[0].objects[0].ref_id.clone();
        let second = proj.slides[0].objects[1].ref_id.clone();
        let before: Vec<_> = proj.slides[0]
            .objects
            .iter()
            .map(|o| (o.ref_id.shape_id.clone(), o.x, o.y, o.cx, o.cy))
            .collect();

        session
            .apply_ops(
                0,
                &[PptxOp::GroupObjects {
                    slide_part: SLIDE1.into(),
                    targets: vec![first.clone(), second.clone()],
                }],
            )
            .expect("group");
        let slide_xml = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(slide_xml.contains("<p:grpSp>"));
        let grouped = session.project().unwrap();
        assert_eq!(grouped.slides[0].objects.len(), 2);
        for obj in &grouped.slides[0].objects {
            assert_eq!(obj.ref_id.group_path.len(), 1);
        }
        for (id, x, y, cx, cy) in &before {
            let obj = grouped.slides[0]
                .objects
                .iter()
                .find(|o| &o.ref_id.shape_id == id)
                .expect("object kept");
            assert_eq!((obj.x, obj.y, obj.cx, obj.cy), (*x, *y, *cx, *cy));
        }

        let child = grouped.slides[0].objects[0].ref_id.clone();
        session
            .apply_ops(1, &[PptxOp::UngroupObjects { target: child }])
            .expect("ungroup");
        let ungrouped = session.project().unwrap();
        assert_eq!(ungrouped.slides[0].objects.len(), 2);
        for obj in &ungrouped.slides[0].objects {
            assert!(obj.ref_id.group_path.is_empty());
        }
        for (id, x, y, cx, cy) in &before {
            let obj = ungrouped.slides[0]
                .objects
                .iter()
                .find(|o| &o.ref_id.shape_id == id)
                .expect("object kept after ungroup");
            assert_eq!((obj.x, obj.y, obj.cx, obj.cy), (*x, *y, *cx, *cy));
        }
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "group validator errors: {:?}", val.errors);
    }

    #[test]
    fn table_merge_split_and_cell_style_roundtrip() {
        let mut session = Session::create_blank().expect("blank");
        session
            .apply_ops(
                0,
                &[PptxOp::InsertTable {
                    slide_part: SLIDE1.into(),
                    rows: 2,
                    cols: 2,
                    x: 500_000,
                    y: 1_200_000,
                    cx: 4_000_000,
                    cy: 1_500_000,
                }],
            )
            .expect("insert table");
        let table_ref = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "table")
            .unwrap()
            .ref_id
            .clone();

        session
            .apply_ops(
                1,
                &[PptxOp::MergeTableCells {
                    target: table_ref.clone(),
                    row: 0,
                    col: 0,
                    rows: 1,
                    cols: 2,
                }],
            )
            .expect("merge row");
        let merged = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(merged.contains(r#"gridSpan="2""#));
        assert!(merged.contains(r#"hMerge="1""#));
        assert!(!merged.contains(r#"rowSpan="#));

        session
            .apply_ops(
                2,
                &[PptxOp::SplitTableCells {
                    target: table_ref.clone(),
                    row: 0,
                    col: 0,
                }],
            )
            .expect("split");
        let split = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(!split.contains(r#"gridSpan="2""#));
        assert!(!split.contains(r#"hMerge="1""#));

        session
            .apply_ops(
                3,
                &[PptxOp::SetTableCellStyle {
                    target: table_ref.clone(),
                    row: 1,
                    col: 1,
                    fill_hex: Some("#FFCC00".into()),
                    border_hex: Some("#112233".into()),
                    border_width_pt: Some(1.5),
                }],
            )
            .expect("cell style");
        let styled = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(styled.contains(r#"val="FFCC00""#));
        assert!(styled.contains(r#"val="112233""#));
        assert!(styled.contains(r#"<a:lnL w="19050">"#));
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "table validator errors: {:?}", val.errors);
    }

    #[test]
    fn insert_picture_accepts_svg_emf_and_wmf() {
        let mut session = Session::create_blank().expect("blank");
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>"#.to_vec();
        session
            .apply_ops(
                0,
                &[
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "svg".into(),
                        image_bytes: svg,
                        x: 100_000,
                        y: 100_000,
                        cx: 600_000,
                        cy: 600_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "emf".into(),
                        image_bytes: vec![1, 2, 3, 4],
                        x: 800_000,
                        y: 100_000,
                        cx: 600_000,
                        cy: 600_000,
                    },
                    PptxOp::InsertPicture {
                        slide_part: SLIDE1.into(),
                        media_ext: "wmf".into(),
                        image_bytes: vec![5, 6, 7, 8],
                        x: 1_500_000,
                        y: 100_000,
                        cx: 600_000,
                        cy: 600_000,
                    },
                ],
            )
            .expect("insert svg/emf/wmf");
        let slide_xml = String::from_utf8(session.live.read(SLIDE1).unwrap().to_vec()).unwrap();
        assert!(slide_xml.contains("asvg:svgBlip"));
        let ct = String::from_utf8(
            session
                .live
                .read("[Content_Types].xml")
                .unwrap()
                .to_vec(),
        )
        .unwrap();
        assert!(ct.contains("image/svg+xml"));
        assert!(ct.contains("image/x-emf"));
        assert!(ct.contains("image/x-wmf"));
        let pictures = session
            .project()
            .unwrap()
            .slides[0]
            .objects
            .iter()
            .filter(|o| o.ref_id.kind == "picture")
            .count();
        assert_eq!(pictures, 3);
        let (_, saved) = session.save_snapshot().unwrap();
        let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
        assert!(val.ok, "svg/emf/wmf validator errors: {:?}", val.errors);
    }

    #[test]
    fn projection_reports_strikethrough_stroke_width_background_and_transition_speed() {
        let mut session = Session::create_blank().expect("blank");
        let proj = session.project().unwrap();
        let title = proj.slides[0].objects[0].ref_id.clone();
        session
            .apply_ops(
                0,
                &[
                    PptxOp::SetTextStyle {
                        target: title.clone(),
                        font_size_pt: None,
                        font_family: None,
                        color_hex: None,
                        bold: None,
                        italic: None,
                        underline: None,
                        strikethrough: Some(true),
                        align: None,
                        bullet: None,
                        line_spacing: None,
                        vertical_align: None,
                        text_direction: None,
                    },
                    PptxOp::SetShapeStyle {
                        target: title.clone(),
                        fill_hex: None,
                        no_fill: None,
                        stroke_hex: Some("#112233".into()),
                        stroke_width_pt: Some(2.5),
                    },
                    PptxOp::SetSlideBackground {
                        slide_part: SLIDE1.into(),
                        color_hex: Some("#336699".into()),
                    },
                    PptxOp::SetSlideTransition {
                        slide_part: SLIDE1.into(),
                        effect: "fade".into(),
                        speed: Some("fast".into()),
                    },
                ],
            )
            .expect("apply projection ops");
        let after = session.project().unwrap();
        let obj = &after.slides[0].objects[0];
        assert_eq!(obj.strikethrough, Some(true), "strikethrough projection");
        assert_eq!(obj.stroke_width_pt, Some(2.5), "stroke width projection");
        assert_eq!(obj.stroke_hex.as_deref(), Some("#112233"));
        assert_eq!(after.slides[0].background_hex.as_deref(), Some("#336699"));
        assert_eq!(after.slides[0].transition_speed.as_deref(), Some("fast"));
    }

}
