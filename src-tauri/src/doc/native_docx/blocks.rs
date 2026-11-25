//! Normalized document blocks shared by OOXML writers and input adapters.

use super::styles::ListKind;
use super::toc::TocEntryItem;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum NormalizedRun {
    Text {
        text: String,
        bold: bool,
        italic: bool,
        underline: bool,
        strike: bool,
        vert_align: Option<String>,
        code: bool,
        color: Option<String>,
        highlight: Option<String>,
        font_size_half_pt: Option<u32>,
        font_family: Option<String>,
        link_href: Option<String>,
    },
    LineBreak,
    PageBreak,
    Math {
        latex: String,
        display: bool,
    },
    Image {
        src: String,
        alt: String,
        width_emu: Option<u64>,
        height_emu: Option<u64>,
        /// 非破坏性四边裁剪百分比 `[top, right, bottom, left]`（0..=45），对应 OOXML `<a:srcRect>`（1/1000%）。
        crop_pct: Option<[u8; 4]>,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct NormalizedParagraph {
    pub(super) keep_next: Option<bool>,
    pub(super) keep_lines: Option<bool>,
    pub(super) widow_control: Option<bool>,
    pub(super) style_id: Option<String>,
    pub(super) style_role: Option<String>,
    /// 标题/副标题的行内呈现（读取侧原本只写进 HTML，投影需要它才能等价装载）。
    pub(super) style_color: Option<String>,
    pub(super) style_font_size_half_pt: Option<u32>,
    pub(super) style_font_family: Option<String>,
    pub(super) heading_level: Option<u8>,
    pub(super) is_quote: bool,
    pub(super) is_callout: bool,
    pub(super) callout_border_color: Option<String>,
    /// callout 的边框/内边距声明串（编辑器 `paperStyle` 的来源），不含背景色与缩进。
    pub(super) callout_border_styles: Option<String>,
    pub(super) list_kind: Option<ListKind>,
    pub(super) list_level: u8,
    /// 有序列表标记类型（`<ol type>`）与起始序号（`<ol start>`）；无序列表为空。
    pub(super) list_type: Option<String>,
    pub(super) list_start: Option<u32>,
    /// 编号定义 id：相邻但编号定义不同的列表必须保持为两个列表，不能合并。
    pub(super) list_group: Option<String>,
    /// 标题段落上的书签名，供目录条目跳转使用。
    pub(super) toc_bookmarks: Vec<String>,
    pub(super) align: Option<String>,
    pub(super) line_height_240: Option<u32>,
    /// 行距规则（auto/exact/atLeast）；None 等价 auto。
    pub(super) line_rule: Option<String>,
    pub(super) space_before_twips: Option<u32>,
    pub(super) space_after_twips: Option<u32>,
    pub(super) indent_left_twips: Option<u32>,
    pub(super) indent_right_twips: Option<u32>,
    pub(super) indent_first_line_twips: Option<i32>,
    pub(super) shading_hex: Option<String>,
    pub(super) border_bottom_color: Option<String>,
    pub(super) page_break_before: bool,
    pub(super) runs: Vec<NormalizedRun>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct NormalizedTableCell {
    pub(super) is_header: bool,
    pub(super) colspan: usize,
    pub(super) rowspan: usize,
    pub(super) shading_hex: Option<String>,
    pub(super) paragraphs: Vec<NormalizedParagraph>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct NormalizedTable {
    pub(super) row_headers: Vec<Option<bool>>,
    pub(super) col_widths_px: Vec<Option<u32>>,
    /// 表格边框预设（`grid` | `horizontal` | `none`），对应 OOXML `<w:tblBorders>`。
    pub(super) border_style: Option<String>,
    pub(super) rows: Vec<Vec<NormalizedTableCell>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum NormalizedBlockContent {
    Paragraph(NormalizedParagraph),
    Table(NormalizedTable),
    CoverPage {
        title: String,
        subtitle: String,
        author: String,
        date: String,
        /// 封面行（文档顺序）：字段绑定 + 行标签/样式/文本，编辑器据此还原封面版式。
        lines: Vec<CoverLine>,
        /// 封面后是否插入分页（`data-cover-page-break`）。
        page_break: bool,
        /// 是否由 Binder 生成（`binder-cover-page` 标签）：owned 可整块重生成，导入封面保持字节保留。
        owned: bool,
    },
    Toc {
        title: String,
        max_level: u8,
        entries: Vec<TocEntryItem>,
        /// 目录是否可刷新（`data-toc-refreshable`）；false 时编辑器不显示刷新入口。
        refreshable: bool,
    },
    ColumnChart(super::chart::Columns),
    Shape(Box<super::shape_read::NormalizedShape>),
    Protected {
        /// 受保护对象类型（textbox/chart/smartart/sdt/…）。
        kind: String,
        /// 只读降级文本：编辑器无结构时的显示内容。
        fallback: String,
    },
    ProtectedText {
        kind: String,
        edits: Option<super::protected_text::ProtectedTextEdits>,
        /// 受保护对象的版面结构：打开侧据此生成 HTML，投影据此重建编辑器节点。
        layout: Option<ProtectedTextLayout>,
    },
}

/// 封面的一行：标签/样式/文本 + 可选字段绑定。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct CoverLine {
    pub(super) field: Option<String>,
    pub(super) editable: bool,
    pub(super) tag: String,
    pub(super) style: String,
    pub(super) text: String,
    /// 该行的段落模型：保存时若行内格式发生变化，用它重生成 OOXML。
    pub(super) paragraph: NormalizedParagraph,
}

/// 受保护对象的版面结构（文本框/修订/批注的盒子样式与行内片段）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct ProtectedTextLayout {
    pub(super) box_style: String,
    pub(super) lines: Vec<ProtectedTextLine>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct ProtectedTextLine {
    pub(super) align: Option<String>,
    pub(super) runs: Vec<ProtectedTextRun>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum ProtectedTextRun {
    Text {
        slot: usize,
        text: String,
        style: String,
    },
    Locked {
        kind: String,
        text: String,
        style: String,
        revision_id: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct NormalizedTopBlock {
    pub(super) block_id: Option<String>,
    pub(super) docx_index: Option<usize>,
    pub(super) protected: bool,
    pub(super) content: NormalizedBlockContent,
}

