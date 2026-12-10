//! DOC PPTX editing Tauri IPC routes (SYS-I-P-06 §4).
//! Manages in-memory `Session` handles, WS path guard, SHA-256 disk baseline verification,
//! atomic temporary-file save with roundtrip self-check, and workspace timeline recording.

use crate::doc::pptx_session::{
    ApplyOutcome, DeckProjection, PptxOp, Session, SlideObjectProjection, SlideObjectRef,
    SlideProjection,
};
use crate::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

static PPTX_SESSIONS: OnceLock<Mutex<PptxSessionRegistry>> = OnceLock::new();

/// PPTX sessions indexed twice: by opaque `session_id` (frontend compatibility) and by
/// `(workspace_id, normalized_rel_path)` so an open request can never fork a second live
/// session over the same document.
#[derive(Default)]
pub(crate) struct PptxSessionRegistry {
    by_id: HashMap<String, ManagedPptxSession>,
    by_key: HashMap<String, String>,
}

pub(crate) fn normalize_pptx_rel_path(rel_path: &str) -> String {
    rel_path
        .replace('\\', "/")
        .split('/')
        .filter(|seg| !seg.is_empty() && *seg != ".")
        .collect::<Vec<_>>()
        .join("/")
}

fn pptx_session_key(workspace_id: &str, rel_path: &str) -> String {
    format!("{workspace_id}\u{1f}{}", normalize_pptx_rel_path(rel_path))
}

impl PptxSessionRegistry {
    pub(crate) fn insert(
        &mut self,
        session_id: String,
        managed: ManagedPptxSession,
    ) -> Option<ManagedPptxSession> {
        let key = pptx_session_key(&managed.workspace_id, &managed.rel_path);
        if let Some(old) = self.by_key.insert(key, session_id.clone()) {
            if old != session_id {
                self.by_id.remove(&old);
            }
        }
        self.by_id.insert(session_id, managed)
    }

    pub(crate) fn get(&self, session_id: &str) -> Option<&ManagedPptxSession> {
        self.by_id.get(session_id)
    }

    pub(crate) fn get_mut(&mut self, session_id: &str) -> Option<&mut ManagedPptxSession> {
        self.by_id.get_mut(session_id)
    }

    pub(crate) fn remove(&mut self, session_id: &str) -> Option<ManagedPptxSession> {
        let removed = self.by_id.remove(session_id);
        if let Some(managed) = &removed {
            let key = pptx_session_key(&managed.workspace_id, &managed.rel_path);
            if self.by_key.get(&key).map(String::as_str) == Some(session_id) {
                self.by_key.remove(&key);
            }
        }
        removed
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = (&String, &ManagedPptxSession)> {
        self.by_id.iter()
    }

    pub(crate) fn values(&self) -> impl Iterator<Item = &ManagedPptxSession> {
        self.by_id.values()
    }

    /// Locate the live session for a workspace/path pair (single-source invariant).
    pub(crate) fn find_id(&self, workspace_id: &str, rel_path: &str) -> Option<String> {
        self.by_key
            .get(&pptx_session_key(workspace_id, rel_path))
            .cloned()
    }
}

pub(crate) fn pptx_sessions() -> &'static Mutex<PptxSessionRegistry> {
    PPTX_SESSIONS.get_or_init(|| Mutex::new(PptxSessionRegistry::default()))
}

pub(crate) struct ManagedPptxSession {
    pub(crate) workspace_id: String,
    pub(crate) rel_path: String,
    pub(crate) base_sha256: String,
    pub(crate) saved_revision: u64,
    /// Opened through a read-only view: mutations/saves are refused at the route layer.
    pub(crate) read_only: bool,
    pub(crate) session: Session,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SlideObjectRefDto {
    pub slide_part: String,
    pub shape_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creation_id: Option<String>,
    #[serde(default)]
    pub group_path: Vec<String>,
    #[serde(default)]
    pub kind: String,
}

impl From<SlideObjectRef> for SlideObjectRefDto {
    fn from(r: SlideObjectRef) -> Self {
        Self {
            slide_part: r.slide_part,
            shape_id: r.shape_id,
            creation_id: r.creation_id,
            group_path: r.group_path,
            kind: r.kind,
        }
    }
}

impl From<SlideObjectRefDto> for SlideObjectRef {
    fn from(d: SlideObjectRefDto) -> Self {
        Self {
            slide_part: d.slide_part,
            shape_id: d.shape_id,
            creation_id: d.creation_id,
            group_path: d.group_path,
            kind: d.kind,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TableStyleFlagsDto {
    first_row: bool,
    band_row: bool,
}

impl From<crate::doc::pptx_session::TableStyleFlags> for TableStyleFlagsDto {
    fn from(flags: crate::doc::pptx_session::TableStyleFlags) -> Self {
        Self {
            first_row: flags.first_row,
            band_row: flags.band_row,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TableCellRectDto {
    row: usize,
    col: usize,
    row_span: usize,
    col_span: usize,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SlideObjectProjectionDto {
    ref_id: SlideObjectRefDto,
    name: String,
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
    rot: i64,
    text: Option<String>,
    text_direction: Option<String>,
    font_size_pt: Option<f32>,
    font_family: Option<String>,
    color_hex: Option<String>,
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strikethrough: Option<bool>,
    align: Option<String>,
    fill_hex: Option<String>,
    stroke_hex: Option<String>,
    stroke_width_pt: Option<f64>,
    table_flags: Option<TableStyleFlagsDto>,
    table_cells: Vec<TableCellRectDto>,
    capabilities: Vec<String>,
    object_hash: String,
}

impl From<SlideObjectProjection> for SlideObjectProjectionDto {
    fn from(o: SlideObjectProjection) -> Self {
        Self {
            ref_id: o.ref_id.into(),
            name: o.name,
            x: o.x,
            y: o.y,
            cx: o.cx,
            cy: o.cy,
            rot: o.rot,
            text: o.text,
            text_direction: o.text_direction,
            font_size_pt: o.font_size_pt,
            font_family: o.font_family,
            color_hex: o.color_hex,
            bold: o.bold,
            italic: o.italic,
            underline: o.underline,
            strikethrough: o.strikethrough,
            align: o.align,
            fill_hex: o.fill_hex,
            stroke_hex: o.stroke_hex,
            stroke_width_pt: o.stroke_width_pt,
            table_flags: o.table_flags.map(Into::into),
            table_cells: o
                .table_cells
                .into_iter()
                .map(|cell| TableCellRectDto {
                    row: cell.row,
                    col: cell.col,
                    row_span: cell.row_span,
                    col_span: cell.col_span,
                    x: cell.x,
                    y: cell.y,
                    cx: cell.cx,
                    cy: cell.cy,
                })
                .collect(),
            capabilities: o.capabilities,
            object_hash: o.object_hash,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SlideProjectionDto {
    slide_index: usize,
    slide_part: String,
    title: String,
    notes_text: String,
    hidden: bool,
    transition: Option<String>,
    transition_speed: Option<String>,
    background_hex: Option<String>,
    objects: Vec<SlideObjectProjectionDto>,
}

impl From<SlideProjection> for SlideProjectionDto {
    fn from(s: SlideProjection) -> Self {
        Self {
            slide_index: s.slide_index,
            slide_part: s.slide_part,
            title: s.title,
            notes_text: s.notes_text,
            hidden: s.hidden,
            transition: s.transition,
            transition_speed: s.transition_speed,
            background_hex: s.background_hex,
            objects: s.objects.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeckProjectionDto {
    slide_width_emu: i64,
    slide_height_emu: i64,
    slides: Vec<SlideProjectionDto>,
}

impl From<DeckProjection> for DeckProjectionDto {
    fn from(d: DeckProjection) -> Self {
        Self {
            slide_width_emu: d.slide_width_emu,
            slide_height_emu: d.slide_height_emu,
            slides: d.slides.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OutlineSlideSpecDto {
    pub title: String,
    #[serde(default)]
    pub bullets: Vec<String>,
    #[serde(default)]
    pub background_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartSeriesSpecDto {
    pub name: String,
    pub values: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum PptxOpDto {
    #[serde(rename_all = "camelCase")]
    SetText {
        target: SlideObjectRefDto,
        expected_text: Option<String>,
        new_text: String,
    },
    #[serde(rename_all = "camelCase")]
    ReplaceTextRun {
        target: SlideObjectRefDto,
        paragraph_index: usize,
        run_index: usize,
        expected_text: Option<String>,
        new_text: String,
    },
    #[serde(rename_all = "camelCase")]
    SetRunTextStyle {
        target: SlideObjectRefDto,
        paragraph_index: usize,
        run_index: usize,
        #[serde(default)]
        font_size_pt: Option<f32>,
        #[serde(default)]
        font_family: Option<String>,
        #[serde(default)]
        color_hex: Option<String>,
        #[serde(default)]
        bold: Option<bool>,
        #[serde(default)]
        italic: Option<bool>,
        #[serde(default)]
        underline: Option<bool>,
        #[serde(default)]
        strikethrough: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetTextStyle {
        target: SlideObjectRefDto,
        font_size_pt: Option<f32>,
        #[serde(default)]
        font_family: Option<String>,
        color_hex: Option<String>,
        bold: Option<bool>,
        italic: Option<bool>,
        #[serde(default)]
        underline: Option<bool>,
        #[serde(default)]
        strikethrough: Option<bool>,
        align: Option<String>,
        #[serde(default)]
        bullet: Option<String>,
        #[serde(default)]
        line_spacing: Option<f32>,
        #[serde(default)]
        vertical_align: Option<String>,
        #[serde(default)]
        text_direction: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    InsertPicture {
        slide_part: String,
        #[serde(default)]
        source_rel_path: Option<String>,
        #[serde(default)]
        image_base64: Option<String>,
        #[serde(default)]
        media_ext: Option<String>,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
    },
    #[serde(rename_all = "camelCase")]
    SetGeometry {
        target: SlideObjectRefDto,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
        rot: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    InsertTextbox {
        slide_part: String,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
        text: String,
        #[serde(default)]
        text_direction: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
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
    #[serde(rename_all = "camelCase")]
    InsertTable {
        slide_part: String,
        rows: usize,
        cols: usize,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
    },
    #[serde(rename_all = "camelCase")]
    SetShapeStyle {
        target: SlideObjectRefDto,
        fill_hex: Option<String>,
        no_fill: Option<bool>,
        stroke_hex: Option<String>,
        stroke_width_pt: Option<f32>,
    },
    #[serde(rename_all = "camelCase")]
    DeleteObject { target: SlideObjectRefDto },
    #[serde(rename_all = "camelCase")]
    SetTableCell {
        target: SlideObjectRefDto,
        row: usize,
        col: usize,
        expected_text: Option<String>,
        new_text: String,
    },
    #[serde(rename_all = "camelCase")]
    SetChartPoint {
        target: SlideObjectRefDto,
        series_index: usize,
        point_index: usize,
        expected_value: f64,
        new_value: f64,
    },
    #[serde(rename_all = "camelCase")]
    AddSlide {
        insert_after_slide_part: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    AddSlideWithLayout {
        layout_part: String,
        #[serde(default)]
        insert_after_slide_part: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetSlideLayout {
        slide_part: String,
        layout_part: String,
    },
    #[serde(rename_all = "camelCase")]
    DuplicateSlide { slide_part: String },
    #[serde(rename_all = "camelCase")]
    DeleteSlide { slide_part: String },
    #[serde(rename_all = "camelCase")]
    ReorderSlides { ordered_slide_parts: Vec<String> },
    #[serde(rename_all = "camelCase")]
    SetSlideNotes { slide_part: String, text: String },
    #[serde(rename_all = "camelCase")]
    SetPictureCrop {
        target: SlideObjectRefDto,
        left_pct: f32,
        top_pct: f32,
        right_pct: f32,
        bottom_pct: f32,
    },
    #[serde(rename_all = "camelCase")]
    ReorderObject {
        target: SlideObjectRefDto,
        action: String,
    },
    #[serde(rename_all = "camelCase")]
    ImportSlide {
        source_rel_path: String,
        source_slide_index: usize,
        insert_after_slide_part: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    AddTableRow {
        target: SlideObjectRefDto,
        insert_after_row: Option<usize>,
        cells: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    DeleteTableRow {
        target: SlideObjectRefDto,
        row: usize,
    },
    #[serde(rename_all = "camelCase")]
    SetSlideBackground {
        slide_part: String,
        color_hex: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetThemeAccentColor {
        slot: String,
        color_hex: String,
    },
    #[serde(rename_all = "camelCase")]
    SetSlideTransition {
        slide_part: String,
        effect: String,
        speed: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    GenerateOutlineSlides {
        slides: Vec<OutlineSlideSpecDto>,
        insert_after_slide_part: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ApplyDeckUniformStyle {
        title_font_size_pt: Option<f32>,
        body_font_size_pt: Option<f32>,
        title_color_hex: Option<String>,
        body_color_hex: Option<String>,
        background_hex: Option<String>,
        transition_effect: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetSlideSize {
        width_emu: i64,
        height_emu: i64,
    },
    #[serde(rename_all = "camelCase")]
    AddTableCol {
        target: SlideObjectRefDto,
        #[serde(default)]
        width_emu: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    DeleteTableCol {
        target: SlideObjectRefDto,
        col: usize,
    },
    #[serde(rename_all = "camelCase")]
    SetTableStyleFlags {
        target: SlideObjectRefDto,
        #[serde(default)]
        first_row: Option<bool>,
        #[serde(default)]
        band_row: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    ReplacePicture {
        target: SlideObjectRefDto,
        image_base64: String,
        #[serde(default)]
        media_ext: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetSlideHidden {
        slide_part: String,
        hidden: bool,
    },
    #[serde(rename_all = "camelCase")]
    SetObjectAnimation {
        target: SlideObjectRefDto,
        effect: String,
    },
    #[serde(rename_all = "camelCase")]
    GroupObjects {
        slide_part: String,
        targets: Vec<SlideObjectRefDto>,
    },
    #[serde(rename_all = "camelCase")]
    UngroupObjects {
        target: SlideObjectRefDto,
    },
    #[serde(rename_all = "camelCase")]
    InsertChart {
        slide_part: String,
        chart_kind: String,
        categories: Vec<String>,
        series: Vec<ChartSeriesSpecDto>,
        x: i64,
        y: i64,
        cx: i64,
        cy: i64,
    },
    #[serde(rename_all = "camelCase")]
    MergeTableCells {
        target: SlideObjectRefDto,
        row: usize,
        col: usize,
        rows: usize,
        cols: usize,
    },
    #[serde(rename_all = "camelCase")]
    SplitTableCells {
        target: SlideObjectRefDto,
        row: usize,
        col: usize,
    },
    #[serde(rename_all = "camelCase")]
    SetTableCellStyle {
        target: SlideObjectRefDto,
        row: usize,
        col: usize,
        #[serde(default)]
        fill_hex: Option<String>,
        #[serde(default)]
        border_hex: Option<String>,
        #[serde(default)]
        border_width_pt: Option<f32>,
    },
}

fn decode_base64_bytes(input: &str) -> Result<Vec<u8>, &'static str> {
    let mut vals = Vec::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => 64,
            _ => return Err("invalid base64 character"),
        };
        vals.push(v);
    }
    if vals.len() % 4 != 0 {
        return Err("invalid base64 length");
    }
    let mut out = Vec::with_capacity(vals.len() / 4 * 3);
    for chunk in vals.chunks_exact(4) {
        if chunk[0] == 64 || chunk[1] == 64 {
            return Err("invalid base64 padding");
        }
        let b0 = (chunk[0] << 2) | (chunk[1] >> 4);
        out.push(b0);
        if chunk[2] != 64 {
            let b1 = (chunk[1] << 4) | (chunk[2] >> 2);
            out.push(b1);
            if chunk[3] != 64 {
                let b2 = (chunk[2] << 6) | chunk[3];
                out.push(b2);
            }
        } else if chunk[3] != 64 {
            return Err("invalid base64 padding");
        }
    }
    Ok(out)
}

pub(crate) fn resolve_dto_ops(
    state: &AppState,
    dto_ops: &[PptxOpDto],
) -> Result<Vec<PptxOp>, IpcError> {
    let mut out = Vec::with_capacity(dto_ops.len());
    for dto in dto_ops {
        let op = match dto.clone() {
            PptxOpDto::SetText {
                target,
                expected_text,
                new_text,
            } => PptxOp::SetText {
                target: target.into(),
                expected_text,
                new_text,
            },
            PptxOpDto::ReplaceTextRun {
                target,
                paragraph_index,
                run_index,
                expected_text,
                new_text,
            } => PptxOp::ReplaceTextRun {
                target: target.into(),
                paragraph_index,
                run_index,
                expected_text,
                new_text,
            },
            PptxOpDto::SetRunTextStyle {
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
            } => PptxOp::SetRunTextStyle {
                target: target.into(),
                paragraph_index,
                run_index,
                font_size_pt,
                font_family,
                color_hex,
                bold,
                italic,
                underline,
                strikethrough,
            },
            PptxOpDto::SetTextStyle {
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
            } => PptxOp::SetTextStyle {
                target: target.into(),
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
            },
            PptxOpDto::InsertPicture {
                slide_part,
                source_rel_path,
                image_base64,
                media_ext,
                x,
                y,
                cx,
                cy,
            } => {
                let (ext, image_bytes) = if let Some(b64) =
                    image_base64.as_deref().filter(|s| !s.trim().is_empty())
                {
                    let (inferred_ext, raw_b64) = if let Some(rest) = b64.strip_prefix("data:") {
                        let (meta, payload) = rest.split_once(',').ok_or_else(|| {
                            IpcError::new(
                                "DOC_PPTX_INVALID_IMAGE",
                                "图片 Data URL 格式无效",
                                false,
                                false,
                            )
                        })?;
                        let ext = if meta.contains("jpeg") || meta.contains("jpg") {
                            "jpg"
                        } else if meta.contains("webp") {
                            "webp"
                        } else if meta.contains("gif") {
                            "gif"
                        } else {
                            "png"
                        };
                        (ext.to_owned(), payload)
                    } else {
                        ("png".to_owned(), b64)
                    };
                    let ext = media_ext
                        .as_deref()
                        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
                        .filter(|s| !s.is_empty())
                        .unwrap_or(inferred_ext);
                    let decoded = decode_base64_bytes(raw_b64).map_err(|e| {
                        IpcError::new(
                            "DOC_PPTX_INVALID_IMAGE",
                            &format!("图片 Base64 解码失败: {e}"),
                            false,
                            false,
                        )
                    })?;
                    (ext, decoded)
                } else if let Some(rel) =
                    source_rel_path.as_deref().filter(|s| !s.trim().is_empty())
                {
                    let (_, abs) = resolve_active(state, rel)?;
                    let ext = abs
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    let image_bytes = std::fs::read(&abs).map_err(|e| {
                        IpcError::new("WS_READ_FAILED", &format!("读取图片失败: {e}"), true, false)
                    })?;
                    (ext, image_bytes)
                } else {
                    return Err(IpcError::new(
                        "DOC_PPTX_INVALID_IMAGE",
                        "insert_picture 需要提供 sourceRelPath 或 imageBase64",
                        false,
                        false,
                    ));
                };
                PptxOp::InsertPicture {
                    slide_part,
                    media_ext: ext,
                    image_bytes,
                    x,
                    y,
                    cx,
                    cy,
                }
            }
            PptxOpDto::SetGeometry {
                target,
                x,
                y,
                cx,
                cy,
                rot,
            } => PptxOp::SetGeometry {
                target: target.into(),
                x,
                y,
                cx,
                cy,
                rot,
            },
            PptxOpDto::InsertTextbox {
                slide_part,
                x,
                y,
                cx,
                cy,
                text,
                text_direction,
            } => PptxOp::InsertTextbox {
                slide_part,
                x,
                y,
                cx,
                cy,
                text,
                text_direction,
            },
            PptxOpDto::InsertShape {
                slide_part,
                preset,
                x,
                y,
                cx,
                cy,
                text,
                fill_hex,
                stroke_hex,
            } => PptxOp::InsertShape {
                slide_part,
                preset,
                x,
                y,
                cx,
                cy,
                text,
                fill_hex,
                stroke_hex,
            },
            PptxOpDto::InsertTable {
                slide_part,
                rows,
                cols,
                x,
                y,
                cx,
                cy,
            } => PptxOp::InsertTable {
                slide_part,
                rows,
                cols,
                x,
                y,
                cx,
                cy,
            },
            PptxOpDto::SetShapeStyle {
                target,
                fill_hex,
                no_fill,
                stroke_hex,
                stroke_width_pt,
            } => PptxOp::SetShapeStyle {
                target: target.into(),
                fill_hex,
                no_fill,
                stroke_hex,
                stroke_width_pt,
            },
            PptxOpDto::DeleteObject { target } => PptxOp::DeleteObject {
                target: target.into(),
            },
            PptxOpDto::SetTableCell {
                target,
                row,
                col,
                expected_text,
                new_text,
            } => PptxOp::SetTableCell {
                target: target.into(),
                row,
                col,
                expected_text,
                new_text,
            },
            PptxOpDto::SetChartPoint {
                target,
                series_index,
                point_index,
                expected_value,
                new_value,
            } => PptxOp::SetChartPoint {
                target: target.into(),
                series_index,
                point_index,
                expected_value,
                new_value,
            },
            PptxOpDto::AddSlide {
                insert_after_slide_part,
            } => PptxOp::AddSlide {
                insert_after_slide_part,
            },
            PptxOpDto::AddSlideWithLayout {
                layout_part,
                insert_after_slide_part,
            } => PptxOp::AddSlideWithLayout {
                layout_part,
                insert_after_slide_part,
            },
            PptxOpDto::SetSlideLayout {
                slide_part,
                layout_part,
            } => PptxOp::SetSlideLayout {
                slide_part,
                layout_part,
            },
            PptxOpDto::DuplicateSlide { slide_part } => PptxOp::DuplicateSlide { slide_part },
            PptxOpDto::DeleteSlide { slide_part } => PptxOp::DeleteSlide { slide_part },
            PptxOpDto::ReorderSlides {
                ordered_slide_parts,
            } => PptxOp::ReorderSlides {
                ordered_slide_parts,
            },
            PptxOpDto::SetSlideNotes { slide_part, text } => {
                PptxOp::SetSlideNotes { slide_part, text }
            }
            PptxOpDto::SetPictureCrop {
                target,
                left_pct,
                top_pct,
                right_pct,
                bottom_pct,
            } => PptxOp::SetPictureCrop {
                target: target.into(),
                left_pct,
                top_pct,
                right_pct,
                bottom_pct,
            },
            PptxOpDto::ReorderObject { target, action } => PptxOp::ReorderObject {
                target: target.into(),
                action,
            },
            PptxOpDto::ImportSlide {
                source_rel_path,
                source_slide_index,
                insert_after_slide_part,
            } => {
                let (_, abs) = resolve_active(state, &source_rel_path)?;
                let source_pptx_bytes = std::fs::read(&abs).map_err(|e| {
                    IpcError::new(
                        "WS_READ_FAILED",
                        &format!("读取源演示文稿失败: {e}"),
                        true,
                        false,
                    )
                })?;
                PptxOp::ImportSlideFromBytes {
                    source_pptx_bytes,
                    source_slide_index,
                    insert_after_slide_part,
                }
            }
            PptxOpDto::AddTableRow {
                target,
                insert_after_row,
                cells,
            } => PptxOp::AddTableRow {
                target: target.into(),
                insert_after_row,
                cells,
            },
            PptxOpDto::DeleteTableRow { target, row } => PptxOp::DeleteTableRow {
                target: target.into(),
                row,
            },
            PptxOpDto::SetSlideBackground {
                slide_part,
                color_hex,
            } => PptxOp::SetSlideBackground {
                slide_part,
                color_hex,
            },
            PptxOpDto::SetThemeAccentColor { slot, color_hex } => {
                PptxOp::SetThemeAccentColor { slot, color_hex }
            }
            PptxOpDto::SetSlideTransition {
                slide_part,
                effect,
                speed,
            } => PptxOp::SetSlideTransition {
                slide_part,
                effect,
                speed,
            },
            PptxOpDto::GenerateOutlineSlides {
                slides,
                insert_after_slide_part,
            } => PptxOp::GenerateOutlineSlides {
                slides: slides
                    .into_iter()
                    .map(|s| crate::doc::pptx_session::OutlineSlideSpec {
                        title: s.title,
                        bullets: s.bullets,
                        background_hex: s.background_hex,
                    })
                    .collect(),
                insert_after_slide_part,
            },
            PptxOpDto::ApplyDeckUniformStyle {
                title_font_size_pt,
                body_font_size_pt,
                title_color_hex,
                body_color_hex,
                background_hex,
                transition_effect,
            } => PptxOp::ApplyDeckUniformStyle {
                title_font_size_pt,
                body_font_size_pt,
                title_color_hex,
                body_color_hex,
                background_hex,
                transition_effect,
            },
            PptxOpDto::SetSlideSize {
                width_emu,
                height_emu,
            } => PptxOp::SetSlideSize {
                width_emu,
                height_emu,
            },
            PptxOpDto::AddTableCol { target, width_emu } => PptxOp::AddTableCol {
                target: target.into(),
                width_emu,
            },
            PptxOpDto::DeleteTableCol { target, col } => PptxOp::DeleteTableCol {
                target: target.into(),
                col,
            },
            PptxOpDto::SetTableStyleFlags {
                target,
                first_row,
                band_row,
            } => PptxOp::SetTableStyleFlags {
                target: target.into(),
                first_row,
                band_row,
            },
            PptxOpDto::ReplacePicture {
                target,
                image_base64,
                media_ext,
            } => {
                let (inferred_ext, raw_b64) = if let Some(rest) = image_base64.strip_prefix("data:") {
                    let (meta, payload) = rest
                        .split_once(',')
                        .ok_or_else(|| IpcError::new("INVALID_ARGS", "图片 data URL 格式无效", false, false))?;
                    let ext = if meta.contains("jpeg") || meta.contains("jpg") {
                        "jpg"
                    } else if meta.contains("webp") {
                        "webp"
                    } else if meta.contains("gif") {
                        "gif"
                    } else if meta.contains("svg") {
                        "svg"
                    } else if meta.contains("x-emf") || meta.contains("emf") {
                        "emf"
                    } else if meta.contains("x-wmf") || meta.contains("wmf") {
                        "wmf"
                    } else {
                        "png"
                    };
                    (ext.to_owned(), payload)
                } else {
                    (media_ext.clone().unwrap_or_else(|| "png".to_owned()), image_base64.as_str())
                };
                let bytes = decode_base64_bytes(raw_b64)
                    .map_err(|m| IpcError::new("INVALID_ARGS", &format!("替换图片 Base64 无效：{m}"), false, false))?;
                PptxOp::ReplacePicture {
                    target: target.into(),
                    media_ext: media_ext.unwrap_or(inferred_ext),
                    image_bytes: bytes,
                }
            }
            PptxOpDto::SetSlideHidden { slide_part, hidden } => {
                PptxOp::SetSlideHidden { slide_part, hidden }
            }
            PptxOpDto::SetObjectAnimation { target, effect } => PptxOp::SetObjectAnimation {
                target: target.into(),
                effect,
            },
            PptxOpDto::GroupObjects {
                slide_part,
                targets,
            } => PptxOp::GroupObjects {
                slide_part,
                targets: targets.into_iter().map(Into::into).collect(),
            },
            PptxOpDto::UngroupObjects { target } => PptxOp::UngroupObjects {
                target: target.into(),
            },
            PptxOpDto::InsertChart {
                slide_part,
                chart_kind,
                categories,
                series,
                x,
                y,
                cx,
                cy,
            } => PptxOp::InsertChart {
                slide_part,
                chart_kind,
                categories,
                series: series
                    .into_iter()
                    .map(|spec| crate::doc::pptx_session::ChartSeriesSpec {
                        name: spec.name,
                        values: spec.values,
                    })
                    .collect(),
                x,
                y,
                cx,
                cy,
            },
            PptxOpDto::MergeTableCells {
                target,
                row,
                col,
                rows,
                cols,
            } => PptxOp::MergeTableCells {
                target: target.into(),
                row,
                col,
                rows,
                cols,
            },
            PptxOpDto::SplitTableCells { target, row, col } => {
                PptxOp::SplitTableCells {
                    target: target.into(),
                    row,
                    col,
                }
            }
            PptxOpDto::SetTableCellStyle {
                target,
                row,
                col,
                fill_hex,
                border_hex,
                border_width_pt,
            } => PptxOp::SetTableCellStyle {
                target: target.into(),
                row,
                col,
                fill_hex,
                border_hex,
                border_width_pt,
            },
        };
        out.push(op);
    }
    Ok(out)
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub(crate) fn is_pptx_rel_path(rel_path: &str) -> bool {
    std::path::Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("pptx"))
}

pub(crate) fn read_pptx_disk_bytes(path: &std::path::Path) -> Result<Vec<u8>, IpcError> {
    use std::io::Read;
    const LIMIT: u64 = crate::doc::image_media::MAX_TOTAL_UNCOMPRESSED_BYTES;
    let io_err = |e: std::io::Error| IpcError::new("WS_READ_FAILED", &e.to_string(), true, false);
    let file = std::fs::File::open(path).map_err(io_err)?;
    let meta = file.metadata().map_err(io_err)?;
    if !meta.is_file() || meta.len() > LIMIT {
        return Err(IpcError::new(
            "DOC_PPTX_SIZE_LIMIT",
            "演示文稿不是常规文件或超出读取大小预算",
            false,
            false,
        ));
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(io_err)?;
    if bytes.len() as u64 > LIMIT {
        return Err(IpcError::new(
            "DOC_PPTX_SIZE_LIMIT",
            "演示文稿超出读取大小预算",
            false,
            false,
        ));
    }
    Ok(bytes)
}

pub(crate) fn pptx_err(e: Box<dyn std::error::Error>) -> IpcError {
    IpcError::new("DOC_PPTX_ERROR", &e.to_string(), false, false)
}

pub(crate) fn build_session_payload(
    session_id: &str,
    managed: &ManagedPptxSession,
    outcome: Option<&ApplyOutcome>,
) -> Result<serde_json::Value, IpcError> {
    let projection: DeckProjectionDto = managed.session.project().map_err(pptx_err)?.into();
    let dirty = managed.session.revision() != managed.saved_revision;
    Ok(serde_json::json!({
        "sessionId": session_id,
        "workspaceId": managed.workspace_id,
        "relPath": managed.rel_path,
        "revision": managed.session.revision(),
        "savedRevision": managed.saved_revision,
        "dirty": dirty,
        "readOnly": managed.read_only,
        "pendingProposalIds": managed.session.active_agent_proposals(),
        "baseSha256": managed.base_sha256,
        "undoDepth": managed.session.undo_depth(),
        "redoDepth": managed.session.redo_depth(),
        "affectedSlideParts": outcome.map(|o| o.affected_slide_parts.clone()).unwrap_or_default(),
        "layouts": managed
            .session
            .layout_catalog()
            .map_err(pptx_err)?
            .get("masters")
            .and_then(|masters| masters.as_array())
            .map(|masters| {
                masters
                    .iter()
                    .flat_map(|master| {
                        let master_part = master.get("masterPart").cloned().unwrap_or(serde_json::Value::Null);
                        master
                            .get("layouts")
                            .and_then(|layouts| layouts.as_array())
                            .cloned()
                            .unwrap_or_default()
                            .into_iter()
                            .map(move |layout| {
                                serde_json::json!({
                                    "masterPart": master_part,
                                    "layoutPart": layout.get("layoutPart").cloned().unwrap_or(serde_json::Value::Null),
                                    "layoutName": layout.get("layoutName").cloned().unwrap_or(serde_json::Value::Null),
                                })
                            })
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default(),
        "projection": projection,
    }))
}

pub(crate) fn route_pptx_open_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = normalize_pptx_rel_path(&str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?);
    let force_reload = bool_param(request, "forceReload", false);
    let discard_unsaved = bool_param(request, "discardUnsaved", false);
    let read_only = bool_param(request, "readOnly", false);
    if !is_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_PPTX_UNSUPPORTED_FORMAT",
            "仅支持打开普通未加密的 .pptx 演示文稿",
            false,
            false,
        ));
    }
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if !read_only
        && !crate::workspace::listing::is_editable_pptx(
            std::path::Path::new(&ws.root_path),
            &rel_path,
        )
    {
        return Err(IpcError::new(
            "WS_PPTX_READONLY_ORIGINAL",
            "该 .pptx 未登记为可编辑演示文稿，原件仅允许只读预览",
            false,
            false,
        ));
    }

    // Single-source reuse: never fork a second live session over the same (workspace, path).
    {
        let guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        if let Some(sid) = guard.find_id(&ws.workspace_id, &rel_path) {
            let managed = guard.get(&sid).ok_or_else(|| {
                IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "活动会话索引失效", false, false)
            })?;
            let dirty = managed.session.revision() != managed.saved_revision;
            if !force_reload && !(discard_unsaved && dirty) && (!managed.read_only || read_only) {
                return build_session_payload(&sid, managed, None);
            }
            if force_reload && dirty && !discard_unsaved {
                return Err(IpcError::new(
                    "WS_PPTX_SESSION_DIRTY",
                    "该演示文稿存在未保存修改，需显式 discardUnsaved 才能从磁盘重载",
                    false,
                    false,
                ));
            }
        }
    }
    {
        let mut guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        if let Some(sid) = guard.find_id(&ws.workspace_id, &rel_path) {
            guard.remove(&sid);
        }
    }

    let bytes = read_pptx_disk_bytes(&abs)?;
    let base_sha256 = sha256_hex(&bytes);
    let session = Session::open(bytes).map_err(pptx_err)?;
    let session_id = format!("pptx_{}", uuid::Uuid::new_v4());
    let managed = ManagedPptxSession {
        workspace_id: ws.workspace_id,
        rel_path,
        base_sha256,
        saved_revision: 0,
        read_only,
        session,
    };
    let payload = build_session_payload(&session_id, &managed, None)?;
    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    guard.insert(session_id, managed);
    Ok(payload)
}

pub(crate) fn route_pptx_create_blank(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = normalize_pptx_rel_path(&str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?);
    if !is_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_PPTX_UNSUPPORTED_FORMAT",
            "新建演示文稿必须使用 .pptx 扩展名",
            false,
            false,
        ));
    }
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if abs.exists() {
        return Err(IpcError::new(
            "WS_ALREADY_EXISTS",
            "目标 .pptx 文件已存在",
            false,
            false,
        ));
    }
    let bytes = crate::doc::pptx_session::create_blank_pptx_bytes().map_err(pptx_err)?;
    crate::doc::pptx_validator::validate_pptx_bytes(&bytes)
        .into_result()
        .map_err(|e| {
            IpcError::new(
                "DOC_OOXML_VALIDATION_FAILED",
                &format!("空白演示文稿硬校验失败，未落盘: {e}"),
                false,
                false,
            )
        })?;
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| IpcError::new("WS_IO_ERROR", &e.to_string(), true, false))?;
    }
    workspace::save::save_atomic(&abs, &bytes)?;
    let base_sha256 = sha256_hex(&bytes);
    crate::workspace::listing::register_editable_pptx(
        std::path::Path::new(&ws.root_path),
        &rel_path,
        "blank",
        None,
        &base_sha256,
    )?;
    let session = Session::open(bytes).map_err(pptx_err)?;
    let session_id = format!("pptx_{}", uuid::Uuid::new_v4());
    let managed = ManagedPptxSession {
        workspace_id: ws.workspace_id,
        rel_path,
        base_sha256,
        saved_revision: 0,
        read_only: false,
        session,
    };
    let payload = build_session_payload(&session_id, &managed, None)?;
    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    guard.insert(session_id, managed);
    Ok(payload)
}

pub(crate) fn route_pptx_apply_ops(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let expected_rev = request
        .params
        .get("expectedRevision")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| {
            IpcError::new(
                "DOC_PPTX_REVISION_REQUIRED",
                "缺少 expectedRevision",
                false,
                false,
            )
        })?;
    let ops_val = request.params.get("ops").cloned().ok_or_else(|| {
        IpcError::new("DOC_PPTX_OPS_REQUIRED", "缺少 ops 操作列表", false, false)
    })?;
    let dto_ops: Vec<PptxOpDto> = serde_json::from_value(ops_val).map_err(|e| {
        IpcError::new(
            "DOC_PPTX_OPS_INVALID",
            &format!("无效的 PPTX 操作载荷: {e}"),
            false,
            false,
        )
    })?;
    let ops = resolve_dto_ops(state, &dto_ops)?;
    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let managed = guard.get_mut(&session_id).ok_or_else(|| {
        IpcError::new(
            "DOC_PPTX_SESSION_NOT_FOUND",
            "未找到对应的 PPTX 编辑会话",
            false,
            false,
        )
    })?;
    if managed.read_only {
        return Err(IpcError::new(
            "WS_PPTX_READONLY_SESSION",
            "只读会话不允许修改",
            false,
            false,
        ));
    }
    let outcome = managed
        .session
        .apply_ops(expected_rev, &ops)
        .map_err(pptx_err)?;
    build_session_payload(&session_id, managed, Some(&outcome))
}

pub(crate) fn route_pptx_undo(
    request: &CommandRequest,
    _state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let managed = guard.get_mut(&session_id).ok_or_else(|| {
        IpcError::new(
            "DOC_PPTX_SESSION_NOT_FOUND",
            "未找到对应的 PPTX 编辑会话",
            false,
            false,
        )
    })?;
    if managed.read_only {
        return Err(IpcError::new(
            "WS_PPTX_READONLY_SESSION",
            "只读会话不允许修改",
            false,
            false,
        ));
    }
    let outcome = managed.session.undo().map_err(pptx_err)?;
    build_session_payload(&session_id, managed, Some(&outcome))
}

pub(crate) fn route_pptx_redo(
    request: &CommandRequest,
    _state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let managed = guard.get_mut(&session_id).ok_or_else(|| {
        IpcError::new(
            "DOC_PPTX_SESSION_NOT_FOUND",
            "未找到对应的 PPTX 编辑会话",
            false,
            false,
        )
    })?;
    if managed.read_only {
        return Err(IpcError::new(
            "WS_PPTX_READONLY_SESSION",
            "只读会话不允许修改",
            false,
            false,
        ));
    }
    let outcome = managed.session.redo().map_err(pptx_err)?;
    build_session_payload(&session_id, managed, Some(&outcome))
}

pub(crate) fn route_pptx_get_render_bytes(
    request: &CommandRequest,
    _state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let managed = guard.get(&session_id).ok_or_else(|| {
        IpcError::new(
            "DOC_PPTX_SESSION_NOT_FOUND",
            "未找到对应的 PPTX 编辑会话",
            false,
            false,
        )
    })?;
    let (revision, bytes) = managed.session.save_snapshot().map_err(pptx_err)?;
    Ok(serde_json::json!({
        "sessionId": session_id,
        "revision": revision,
        "bytesBase64": encode_base64(&bytes),
    }))
}

pub(crate) fn route_pptx_get_slide_parts(
    request: &CommandRequest,
    _state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let slide_parts: Vec<String> = request
        .params
        .get("slideParts")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let managed = guard.get(&session_id).ok_or_else(|| {
        IpcError::new(
            "DOC_PPTX_SESSION_NOT_FOUND",
            "未找到对应的 PPTX 编辑会话",
            false,
            false,
        )
    })?;
    let (revision, media_count, pairs) = managed
        .session
        .read_slide_parts_utf8(&slide_parts)
        .map_err(pptx_err)?;
    let mut parts_map = serde_json::Map::new();
    for (k, v) in pairs {
        parts_map.insert(k, serde_json::Value::String(v));
    }
    Ok(serde_json::json!({
        "sessionId": session_id,
        "revision": revision,
        "mediaCount": media_count,
        "parts": parts_map,
    }))
}

pub(crate) fn route_pptx_save_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let override_conflict = bool_param(request, "overrideConflict", false);
    let (rel_path, expected_sha, frozen_rev, out_bytes, session_ws, read_only) = {
        let guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        let managed = guard.get(&session_id).ok_or_else(|| {
            IpcError::new(
                "DOC_PPTX_SESSION_NOT_FOUND",
                "未找到对应的 PPTX 编辑会话",
                false,
                false,
            )
        })?;
        let (rev, bytes) = managed.session.save_snapshot().map_err(pptx_err)?;
        (
            managed.rel_path.clone(),
            managed.base_sha256.clone(),
            rev,
            bytes,
            managed.workspace_id.clone(),
            managed.read_only,
        )
    };

    // Hard package validator + roundtrip self-check before touching disk (ED-X-R-13 §3 Invariant 6).
    crate::doc::pptx_validator::validate_pptx_bytes(&out_bytes)
        .into_result()
        .map_err(|e| {
            IpcError::new(
                "DOC_OOXML_VALIDATION_FAILED",
                &format!("PPTX 包硬校验失败，原文件未修改: {e}"),
                false,
                false,
            )
        })?;
    Session::open(out_bytes.clone()).map_err(|e| {
        IpcError::new(
            "DOC_PPTX_VERIFY_FAILED",
            &format!("保存前包自检失败: {e}"),
            false,
            false,
        )
    })?;

    let (ws, abs) = resolve_active(state, &rel_path)?;
    if session_ws != ws.workspace_id {
        return Err(IpcError::new(
            "WS_WORKSPACE_MISMATCH",
            "该演示文稿会话属于另一个工作区，已阻止跨工作区写盘",
            false,
            false,
        ));
    }
    if read_only {
        return Err(IpcError::new(
            "WS_PPTX_READONLY_SESSION",
            "只读会话不允许保存",
            false,
            false,
        ));
    }
    if !override_conflict && abs.exists() {
        let disk_bytes = read_pptx_disk_bytes(&abs)?;
        let disk_sha = sha256_hex(&disk_bytes);
        if disk_sha != expected_sha {
            return Err(IpcError::new(
                "WS_SAVE_CONFLICT",
                "磁盘上的演示文稿已被外部修改，已阻止覆盖",
                false,
                false,
            ));
        }
    }

    // Write unique temp file in same directory and atomically rename.
    let dir = abs
        .parent()
        .ok_or_else(|| IpcError::new("WS_PATH_INVALID", "目标路径无父目录", false, false))?;
    let tmp_name = format!(
        ".{}.{}.tmp",
        abs.file_name().and_then(|n| n.to_str()).unwrap_or("pptx"),
        uuid::Uuid::new_v4()
    );
    let tmp_path = dir.join(tmp_name);
    let io_err = |e: std::io::Error| IpcError::new("WS_IO_ERROR", &e.to_string(), true, false);
    std::fs::write(&tmp_path, &out_bytes).map_err(io_err)?;
    std::fs::rename(&tmp_path, &abs).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        io_err(e)
    })?;

    let new_sha = sha256_hex(&out_bytes);
    // Only proposals whose draft bytes are actually in the written package may be accepted;
    // every other pending card is explicitly expired instead of being stamped as saved.
    let active_proposals = {
        let guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        guard
            .get(&session_id)
            .map(|managed| managed.session.active_agent_proposals())
            .unwrap_or_default()
    };
    crate::doc::pptx_agent::seal_and_accept_on_save(
        state,
        &ws.workspace_id,
        &rel_path,
        &active_proposals,
    )?;
    crate::workspace::listing::update_pptx_baseline(
        std::path::Path::new(&ws.root_path),
        &rel_path,
        &new_sha,
    )?;
    {
        let conn = lock_db(state)?;
        let doc = crate::types::DocRef {
            workspace_id: ws.workspace_id.clone(),
            doc_type: "pptx".to_owned(),
            rel_path: rel_path.clone(),
        };
        workspace::timeline::record_save_node(&conn, &doc, &out_bytes).map_err(|e| {
            IpcError::new(
                "WS_DB_ERROR",
                &format!("演示文稿已保存，但时间轴记录失败: {e}"),
                true,
                false,
            )
        })?;
    }

    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let dirty = if let Some(managed) = guard.get_mut(&session_id) {
        managed.base_sha256 = new_sha.clone();
        managed.saved_revision = frozen_rev;
        managed.session.revision() != managed.saved_revision
    } else {
        false
    };

    Ok(serde_json::json!({
        "sessionId": session_id,
        "savedRevision": frozen_rev,
        "newBaseSha256": new_sha,
        "dirty": dirty,
    }))
}

pub(crate) fn route_pptx_close_session(
    request: &CommandRequest,
    _state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let mut guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let existed = guard.remove(&session_id).is_some();
    Ok(serde_json::json!({ "closed": existed }))
}

/// `doc.pptx_list_dirty_sessions`: authoritative dirty-session list for Save All / close guard,
/// independent of whether the corresponding editor tab is currently mounted.
pub(crate) fn route_pptx_list_dirty_sessions(
    _request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = crate::workspace::routes::active_ws(state)?;
    let guard = pptx_sessions()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
    let sessions: Vec<serde_json::Value> = guard
        .iter()
        .filter(|(_, managed)| {
            managed.workspace_id == ws.workspace_id
                && managed.session.revision() != managed.saved_revision
                && !managed.read_only
        })
        .map(|(sid, managed)| {
            serde_json::json!({
                "sessionId": sid,
                "relPath": managed.rel_path,
                "workspaceId": managed.workspace_id,
                "readOnly": managed.read_only,
                "dirty": managed.session.revision() != managed.saved_revision,
                "revision": managed.session.revision(),
                "savedRevision": managed.saved_revision,
                "pendingProposalIds": managed.session.active_agent_proposals(),
            })
        })
        .collect();
    Ok(serde_json::json!({ "sessions": sessions }))
}

/// `doc.pptx_create_draft`: derive `{stem}.draft.pptx` (BPptx / TERM-DOC-006) from native `.pptx`
/// without mutating the source file; refuses to overwrite an existing draft unless `overwrite=true`.
pub(crate) fn route_pptx_create_draft(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    if !is_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_PPTX_UNSUPPORTED_FORMAT",
            "仅支持从普通 .pptx 派生编辑草稿（*.draft.pptx）",
            false,
            false,
        ));
    }
    if rel_path.to_ascii_lowercase().ends_with(".draft.pptx") {
        return Err(IpcError::new(
            "DOC_DRAFT_SOURCE_IS_BPPTX",
            "当前文稿已是可编辑 BPptx 草稿，无需重复派生",
            false,
            false,
        ));
    }
    let overwrite = bool_param(request, "overwrite", false);
    let p = std::path::Path::new(&rel_path);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| IpcError::new("DOC_PATH_INVALID", "无法解析文件名", false, false))?;
    let parent = p
        .parent()
        .map(|x| x.to_string_lossy().to_string())
        .filter(|s| !s.is_empty());
    let draft_rel = match parent {
        Some(d) => format!("{d}/{stem}.draft.pptx"),
        None => format!("{stem}.draft.pptx"),
    };
    let (_, abs_src) = resolve_active(state, &rel_path)?;
    let (_, abs_draft) = resolve_active(state, &draft_rel)?;
    if !abs_src.exists() {
        return Err(IpcError::new("DOC_NOT_FOUND", "原演示文稿不存在", false, false));
    }
    if abs_draft.exists() && !overwrite {
        return Ok(serde_json::json!({
            "relPath": draft_rel,
            "alreadyExisted": true,
        }));
    }
    let bytes = read_pptx_disk_bytes(&abs_src)?;
    crate::doc::pptx_validator::validate_pptx_bytes(&bytes)
        .into_result()
        .map_err(|e| {
            IpcError::new(
                "DOC_OOXML_VALIDATION_FAILED",
                &format!("源 PPTX 结构校验失败，无法创建编辑草稿: {e}"),
                false,
                false,
            )
        })?;
    workspace::save::save_atomic(&abs_draft, &bytes)?;
    let (ws, _) = resolve_active(state, &draft_rel)?;
    crate::workspace::listing::register_editable_pptx(
        std::path::Path::new(&ws.root_path),
        &draft_rel,
        "draft",
        Some(&rel_path),
        &sha256_hex(&bytes),
    )?;
    Ok(serde_json::json!({
        "relPath": draft_rel,
        "alreadyExisted": false,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::pptx_session::Session;

    // Corpus benchmark: depends on the private pptx-preview-samples corpus, which is not in git.
    #[test]
    #[ignore = "requires local pptx-preview-samples corpus"]
    fn real_sample_chart_f64_dual_part_roundtrip_via_persistent_ref() {
        let sample_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../pptx-preview-samples/商务汇报.pptx");
        assert!(
            sample_path.exists(),
            "corpus benchmark requires ../pptx-preview-samples/商务汇报.pptx"
        );
        let orig_bytes = std::fs::read(&sample_path).expect("read sample pptx");
        let mut session = Session::open(orig_bytes).expect("open sample");
        let proj = session.project().expect("project sample");
        assert!(proj.slides.len() >= 14);
        let slide14 = &proj.slides[13];
        let chart_obj = slide14
            .objects
            .iter()
            .find(|o| o.ref_id.kind == "chart" && o.ref_id.shape_id == "54")
            .expect("locate chart 54 on slide 14 via persistent ref");
        assert!(!chart_obj.ref_id.group_path.is_empty());

        let outcome = session
            .apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_obj.ref_id.clone(),
                    series_index: 0,
                    point_index: 0,
                    expected_value: 5.0,
                    new_value: 8.5,
                }],
            )
            .expect("update chart point to 8.5");
        assert_eq!(outcome.revision, 1);

        let (_, saved_bytes) = session.save_snapshot().expect("snapshot");
        let mut reopened = Session::open(saved_bytes).expect("reopen saved");
        // Verify both cache and embedded workbook now expect 8.5
        reopened
            .apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_obj.ref_id.clone(),
                    series_index: 0,
                    point_index: 0,
                    expected_value: 8.5,
                    new_value: 5.0,
                }],
            )
            .expect("revert chart point back to 5.0");
    }

    #[test]
    fn route_lifecycle_create_edit_save_conflict_and_close() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-route-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::db::open_and_migrate(&dir.join("ws.db")).unwrap();
        let ws_id = crate::workspace::lifecycle::open_workspace(&mut conn, dir.to_str().unwrap())
            .unwrap()
            .workspace_id;
        let state = AppState {
            db: std::sync::Arc::new(Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: std::sync::Arc::new(Mutex::new(HashMap::new())),
        };
        let req = |cmd: &str, params: serde_json::Value| CommandRequest {
            command: cmd.to_owned(),
            correlation_id: "test".to_owned(),
            params,
        };

        // Create blank
        let created = route_pptx_create_blank(
            &req("doc.pptx_create_blank", serde_json::json!({ "relPath": "demo.pptx" })),
            &state,
        )
        .expect("create blank");
        let sid = created["sessionId"].as_str().unwrap().to_owned();
        assert_eq!(created["workspaceId"].as_str().unwrap(), ws_id);
        let title_ref = created["projection"]["slides"][0]["objects"][0]["refId"].clone();

        // Apply op
        let edited = route_pptx_apply_ops(
            &req(
                "doc.pptx_apply_ops",
                serde_json::json!({
                    "sessionId": sid,
                    "expectedRevision": 0,
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "新标题"
                    }]
                }),
            ),
            &state,
        )
        .expect("apply edit");
        assert_eq!(edited["revision"].as_u64(), Some(1));
        assert_eq!(edited["dirty"].as_bool(), Some(true));

        // Render bytes
        let render = route_pptx_get_render_bytes(
            &req("doc.pptx_get_render_bytes", serde_json::json!({ "sessionId": sid })),
            &state,
        )
        .expect("render bytes");
        assert!(!render["bytesBase64"].as_str().unwrap().is_empty());

        // Save cleanly
        let saved = route_pptx_save_session(
            &req("doc.pptx_save_session", serde_json::json!({ "sessionId": sid })),
            &state,
        )
        .expect("save session");
        assert_eq!(saved["dirty"].as_bool(), Some(false));

        // Simulate external disk modification -> must block silent overwrite
        std::fs::write(dir.join("demo.pptx"), b"external-change").unwrap();
        let conflict = route_pptx_save_session(
            &req("doc.pptx_save_session", serde_json::json!({ "sessionId": sid })),
            &state,
        );
        assert_eq!(conflict.unwrap_err().code, "WS_SAVE_CONFLICT");

        // Close
        let closed = route_pptx_close_session(
            &req("doc.pptx_close_session", serde_json::json!({ "sessionId": sid })),
            &state,
        )
        .expect("close");
        assert_eq!(closed["closed"].as_bool(), Some(true));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn zip_part_map(bytes: &[u8]) -> std::collections::BTreeMap<String, Vec<u8>> {
        use std::io::Read;
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut map = std::collections::BTreeMap::new();
        for i in 0..archive.len() {
            let mut f = archive.by_index(i).unwrap();
            let mut data = Vec::new();
            f.read_to_end(&mut data).unwrap();
            map.insert(f.name().to_owned(), data);
        }
        map
    }

    fn changed_zip_parts(before: &[u8], after: &[u8]) -> Vec<String> {
        let a = zip_part_map(before);
        let b = zip_part_map(after);
        let mut changed = Vec::new();
        for (k, v) in &b {
            if a.get(k) != Some(v) {
                changed.push(k.clone());
            }
        }
        for k in a.keys() {
            if !b.contains_key(k) {
                changed.push(format!("-{k}"));
            }
        }
        changed
    }

    // Corpus benchmark (S1–S5): depends on the private pptx-preview-samples corpus.
    #[test]
    #[ignore = "requires local pptx-preview-samples corpus"]
    fn phase3_real_corpus_roundtrip_validation_and_metrics() {
        use std::time::Instant;
        let samples_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../pptx-preview-samples");
        assert!(
            samples_dir.exists(),
            "corpus benchmark requires ../pptx-preview-samples; run with --ignored on a corpus machine"
        );
        let out_dir = std::path::PathBuf::from("/tmp/binder-pptx-phase3-outputs");
        let _ = std::fs::create_dir_all(&out_dir);

        // S1: 01_standard_business.pptx (template ctrTitle run-level surgical edit)
        let s1_path = samples_dir.join("01_standard_business.pptx");
        if s1_path.exists() {
            let orig = std::fs::read(&s1_path).unwrap();
            let t0 = Instant::now();
            let mut sess = Session::open(orig.clone()).unwrap();
            let open_ms = t0.elapsed().as_millis();
            let proj = sess.project().unwrap();
            let title_obj = proj.slides[0]
                .objects
                .iter()
                .find(|o| o.capabilities.contains(&"edit_text".to_owned()))
                .expect("S1 editable text");
            let t1 = Instant::now();
            sess.apply_ops(
                0,
                &[PptxOp::ReplaceTextRun {
                    target: title_obj.ref_id.clone(),
                    paragraph_index: 0,
                    run_index: 0,
                    expected_text: None,
                    new_text: "Binder Phase 3 商务演示验证".into(),
                }],
            )
            .unwrap();
            let op_ms = t1.elapsed().as_millis();
            let t2 = Instant::now();
            let (_, saved) = sess.save_snapshot().unwrap();
            let save_ms = t2.elapsed().as_millis();
            let t3 = Instant::now();
            let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
            let val_ms = t3.elapsed().as_millis();
            assert!(val.ok, "S1 validator errors: {:?}", val.errors);
            let changed = changed_zip_parts(&orig, &saved);
            assert_eq!(changed, vec!["ppt/slides/slide1.xml"]);
            let _ = std::fs::write(out_dir.join("S1_standard_business_edited.pptx"), &saved);
            println!(
                "[PHASE3][S1] slides={} open={}ms op={}ms save={}ms validate={}ms changed={:?}",
                proj.slides.len(),
                open_ms,
                op_ms,
                save_ms,
                val_ms,
                changed
            );
        }

        // S2: 05_unicode_cjk_emoji.pptx (CJK + Emoji + XML escape roundtrip)
        let s2_path = samples_dir.join("05_unicode_cjk_emoji.pptx");
        if s2_path.exists() {
            let orig = std::fs::read(&s2_path).unwrap();
            let t0 = Instant::now();
            let mut sess = Session::open(orig.clone()).unwrap();
            let open_ms = t0.elapsed().as_millis();
            let proj = sess.project().unwrap();
            let title_obj = proj.slides[0]
                .objects
                .iter()
                .find(|o| o.capabilities.contains(&"edit_text".to_owned()))
                .expect("S2 editable text");
            let new_cjk = "中文排版 & Emoji 🚀 <保真校验>";
            sess.apply_ops(
                0,
                &[PptxOp::SetText {
                    target: title_obj.ref_id.clone(),
                    expected_text: None,
                    new_text: new_cjk.into(),
                }],
            )
            .unwrap();
            let (_, saved) = sess.save_snapshot().unwrap();
            let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
            assert!(val.ok, "S2 validator errors: {:?}", val.errors);
            let changed = changed_zip_parts(&orig, &saved);
            assert_eq!(changed, vec!["ppt/slides/slide1.xml"]);
            let reopened = Session::open(saved.clone()).unwrap();
            let r_proj = reopened.project().unwrap();
            assert_eq!(
                r_proj.slides[0]
                    .objects
                    .iter()
                    .find(|o| o.ref_id.shape_id == title_obj.ref_id.shape_id)
                    .and_then(|o| o.text.as_deref()),
                Some(new_cjk)
            );
            let _ = std::fs::write(out_dir.join("S2_unicode_cjk_emoji_edited.pptx"), &saved);
            println!(
                "[PHASE3][S2] slides={} open={}ms changed={:?}",
                proj.slides.len(),
                open_ms,
                changed
            );
        }

        // S3: 01_综合能力全覆盖演示.pptx (tables + charts untouched, text + geometry edited)
        let s3_path = samples_dir.join("01_综合能力全覆盖演示.pptx");
        if s3_path.exists() {
            let orig = std::fs::read(&s3_path).unwrap();
            let t0 = Instant::now();
            let mut sess = Session::open(orig.clone()).unwrap();
            let open_ms = t0.elapsed().as_millis();
            let proj = sess.project().unwrap();
            let target_obj = proj.slides[0]
                .objects
                .iter()
                .find(|o| o.capabilities.contains(&"edit_text".to_owned()))
                .expect("S3 editable text");
            sess.apply_ops(
                0,
                &[
                    PptxOp::SetText {
                        target: target_obj.ref_id.clone(),
                        expected_text: None,
                        new_text: "综合能力全覆盖 · 已局部改写".into(),
                    },
                    PptxOp::SetGeometry {
                        target: target_obj.ref_id.clone(),
                        x: target_obj.x + 180_000,
                        y: target_obj.y,
                        cx: target_obj.cx,
                        cy: target_obj.cy,
                        rot: Some(target_obj.rot),
                    },
                ],
            )
            .unwrap();
            let (_, saved) = sess.save_snapshot().unwrap();
            let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
            assert!(val.ok, "S3 validator errors: {:?}", val.errors);
            let changed = changed_zip_parts(&orig, &saved);
            assert_eq!(changed, vec!["ppt/slides/slide1.xml"]);
            let _ = std::fs::write(out_dir.join("S3_comprehensive_edited.pptx"), &saved);
            println!(
                "[PHASE3][S3] slides={} open={}ms changed={:?}",
                proj.slides.len(),
                open_ms,
                changed
            );
        }

        // S4: 商务汇报.pptx (21 slides, 4.4MB, grouped doughnut chart + embedded xlsx dual sync)
        let s4_path = samples_dir.join("商务汇报.pptx");
        if s4_path.exists() {
            let orig = std::fs::read(&s4_path).unwrap();
            let t0 = Instant::now();
            let mut sess = Session::open(orig.clone()).unwrap();
            let open_ms = t0.elapsed().as_millis();
            let t_proj = Instant::now();
            let proj = sess.project().unwrap();
            let proj_ms = t_proj.elapsed().as_millis();
            let chart_obj = proj.slides[13]
                .objects
                .iter()
                .find(|o| o.ref_id.kind == "chart" && o.ref_id.shape_id == "54")
                .expect("S4 slide14 chart 54");
            let t1 = Instant::now();
            sess.apply_ops(
                0,
                &[PptxOp::SetChartPoint {
                    target: chart_obj.ref_id.clone(),
                    series_index: 0,
                    point_index: 0,
                    expected_value: 5.0,
                    new_value: 8.5,
                }],
            )
            .unwrap();
            let op_ms = t1.elapsed().as_millis();
            let t2 = Instant::now();
            let (_, saved) = sess.save_snapshot().unwrap();
            let save_ms = t2.elapsed().as_millis();
            let t3 = Instant::now();
            let val = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
            let val_ms = t3.elapsed().as_millis();
            assert!(val.ok, "S4 validator errors: {:?}", val.errors);
            let changed = changed_zip_parts(&orig, &saved);
            assert_eq!(
                changed,
                vec![
                    "ppt/charts/chart1.xml",
                    "ppt/embeddings/Microsoft_Excel____1.xlsx"
                ]
            );
            let _ = std::fs::write(out_dir.join("S4_business_report_chart85.pptx"), &saved);
            println!(
                "[PHASE3][S4] bytes={} slides={} open={}ms proj={}ms op={}ms save={}ms validate={}ms changed={:?}",
                orig.len(),
                proj.slides.len(),
                open_ms,
                proj_ms,
                op_ms,
                save_ms,
                val_ms,
                changed
            );
        }

        // S5: 02_SmartArt与OLE降级预览验证.pptx (protected diagrams preserved byte-for-byte)
        let s5_path = samples_dir.join("02_SmartArt与OLE降级预览验证.pptx");
        if s5_path.exists() {
            let orig = std::fs::read(&s5_path).unwrap();
            let mut sess = Session::open(orig.clone()).unwrap();
            let proj = sess.project().unwrap();
            let target_obj = proj.slides[0]
                .objects
                .iter()
                .find(|o| o.capabilities.contains(&"edit_text".to_owned()))
                .expect("S5 editable text");
            sess.apply_ops(
                0,
                &[PptxOp::SetText {
                    target: target_obj.ref_id.clone(),
                    expected_text: None,
                    new_text: "SmartArt 透传验证".into(),
                }],
            )
            .unwrap();
            let (_, saved) = sess.save_snapshot().unwrap();
            let val_orig = crate::doc::pptx_validator::validate_pptx_bytes(&orig);
            let val_saved = crate::doc::pptx_validator::validate_pptx_bytes(&saved);
            // Fixture slide2.xml has a pre-existing dangling OLE rId3 (only previewPicture rId2 exists);
            // verify editing slide1 introduces zero new validation errors and preserves all other parts byte-for-byte.
            assert_eq!(
                val_saved.errors, val_orig.errors,
                "S5 introduced new validator errors: orig={:?} saved={:?}",
                val_orig.errors, val_saved.errors
            );
            let changed = changed_zip_parts(&orig, &saved);
            assert_eq!(changed, vec!["ppt/slides/slide1.xml"]);
            // Verify every diagram & OLE slide part is 100% preserved byte-for-byte
            assert!(!changed.iter().any(|p| p.contains("diagrams/")));
            assert!(!changed.iter().any(|p| p == "ppt/slides/slide2.xml"));
            let _ = std::fs::write(out_dir.join("S5_smartart_ole_passthrough.pptx"), &saved);
            println!(
                "[PHASE3][S5] slides={} changed={:?} pre_existing_fixture_errors={:?} (diagrams & slide2 untouched)",
                proj.slides.len(),
                changed,
                val_orig.errors
            );
        }
    }
    /// Rebuild the standard blank package with parts mutated/removed (no external fixtures).
    fn rebuild_blank_pptx(
        mutate: impl FnOnce(&mut std::collections::BTreeMap<String, Vec<u8>>),
    ) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let blank = crate::doc::pptx_session::create_blank_pptx_bytes().expect("blank package");
        let mut archive = zip::ZipArchive::new(Cursor::new(blank)).expect("zip archive");
        let mut parts = std::collections::BTreeMap::new();
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).expect("zip entry");
            let name = entry.name().to_owned();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).expect("read entry");
            parts.insert(name, bytes);
        }
        mutate(&mut parts);
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::FileOptions::default();
        for (name, bytes) in parts {
            writer.start_file(name, options).expect("start part");
            writer.write_all(&bytes).expect("write part");
        }
        writer.finish().expect("finish zip").into_inner()
    }

    /// Every corrupted package must be rejected by the hard validator, and container-level
    /// corruption must additionally fail the open/projection path. `open_must_fail` is false
    /// only for packages whose envelope is still readable (e.g. a missing `[Content_Types].xml`):
    /// `Session::open` intentionally defers package-structure validation to `validate_pptx_bytes`,
    /// which remains the mandatory save gate.
    fn assert_corrupt_package_rejected(label: &str, bytes: &[u8], open_must_fail: bool) {
        let opened = Session::open(bytes.to_vec())
            .and_then(|session| session.project().map(|_| ()));
        if open_must_fail {
            assert!(
                opened.is_err(),
                "{label}: Session::open/project must reject the corrupted package"
            );
        } else {
            assert!(
                opened.is_ok(),
                "{label}: expected the read envelope to stay tolerant, validator must reject"
            );
        }
        let report = crate::doc::pptx_validator::validate_pptx_bytes(bytes);
        assert!(
            !report.ok,
            "{label}: validate_pptx_bytes must reject the corrupted package (errors={:?})",
            report.errors
        );
    }

    #[test]
    fn corrupted_pptx_packages_are_rejected_without_external_fixtures() {
        // 1a. Non-ZIP garbage bytes.
        assert_corrupt_package_rejected("garbage bytes", b"this is definitely not a zip archive", true);
        // 1b. Truncated ZIP: valid local header prefix but no complete central directory.
        let blank = crate::doc::pptx_session::create_blank_pptx_bytes().expect("blank package");
        assert_corrupt_package_rejected("truncated zip", &blank[..blank.len() / 2], true);

        // 2a. Valid ZIP but missing [Content_Types].xml.
        let missing_content_types = rebuild_blank_pptx(|parts| {
            parts.remove("[Content_Types].xml");
        });
        assert_corrupt_package_rejected("missing [Content_Types].xml", &missing_content_types, false);
        // 2b. Valid ZIP but missing ppt/presentation.xml.
        let missing_presentation = rebuild_blank_pptx(|parts| {
            parts.remove("ppt/presentation.xml");
        });
        assert_corrupt_package_rejected("missing ppt/presentation.xml", &missing_presentation, true);

        // 3. Unparseable (unclosed) slide XML inside an otherwise valid package.
        let malformed_slide = rebuild_blank_pptx(|parts| {
            parts.insert(
                "ppt/slides/slide1.xml".to_owned(),
                b"<p:sld><p:cSld><p:spTree>".to_vec(),
            );
        });
        assert_corrupt_package_rejected("malformed slide1.xml", &malformed_slide, true);
    }

}
