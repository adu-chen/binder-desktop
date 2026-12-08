//! PPTX session submodule: types (mechanical extraction from the 8k-line monolith).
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

/// One editable table-cell rectangle in slide EMU (PPT-2.3 canvas direct editing).
///
/// Coordinates are the proportional projection of `a:tblGrid/a:gridCol@w` and
/// `a:tr@h` into the graphicFrame's projected bbox, so a table whose grid is
/// stretched by `<a:xfrm>` still hit-tests exactly where the renderer draws it.
/// Cells covered by `hMerge`/`vMerge` are continuation placeholders and are
/// skipped: the origin cell carries the full `col_span`/`row_span`.
#[derive(Debug, Clone, PartialEq)]
pub struct TableCellRect {
    pub row: usize,
    pub col: usize,
    pub row_span: usize,
    pub col_span: usize,
    pub x: i64,
    pub y: i64,
    pub cx: i64,
    pub cy: i64,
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
    /// Editable cell rectangles for `kind == "table"`; always empty for other objects.
    pub table_cells: Vec<TableCellRect>,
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
    /// Character formatting for one `<a:r>` run inside a paragraph (PPT-2.3 canvas rich text).
    ///
    /// `paragraph_index`/`run_index` are 0-based indices into `a:p` and `a:r` respectively;
    /// only the targeted run's `a:rPr` is rebuilt, sibling runs/fields stay byte-identical.
    SetRunTextStyle {
        target: SlideObjectRef,
        paragraph_index: usize,
        run_index: usize,
        font_size_pt: Option<f32>,
        font_family: Option<String>,
        color_hex: Option<String>,
        bold: Option<bool>,
        italic: Option<bool>,
        underline: Option<bool>,
        strikethrough: Option<bool>,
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
    /// Create a slide bound to an existing layout (placeholder skeleton cloned from the layout).
    AddSlideWithLayout {
        layout_part: String,
        insert_after_slide_part: Option<String>,
    },
    /// Repoint an existing slide's slideLayout relationship.
    SetSlideLayout {
        slide_part: String,
        layout_part: String,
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

