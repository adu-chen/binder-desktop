//! DOC-CONVERT · BDocx 结构化投影（编辑器语义的只读影子契约）。
//!
//! 规则边界见 A-DOC-I-P-01 §2 与 A-DOC-M-T-01；内部可见性限定于 DOC。
//!
//! 定位：把打开侧已产出的编辑 HTML 投影成**版本化结构**，供前端在不解析整篇 HTML 的前提下装载文档。
//! 本模块只做只读转换，不读盘、不物化媒体、不改写 HTML、不进入保存链。
//!
//! 单位约定：投影使用**编辑器语义**（CSS 字符串），与 `BlockIdExtension` 全局属性一一对应；
//! 换算规则与 `read_paragraphs` / `read_runs` 写进 HTML 的取值保持一致（twips/20 → pt、
//! half-pt → pt、EMU → in），避免同一文档在两条投影路径上出现数值差异。
//!
//! 已知缺口（见 BDOCX-STRUCTURED-EDIT-PROTOCOL-01）：标题/副标题的行内 color/font-size/font-family
//! 只存在于读取侧 `ParagraphProps`，保存侧块模型未承载，故本投影暂不输出；内容指纹与哈希规则未定，
//! 同样不在本版发布。

use super::blocks::{
    NormalizedBlockContent, NormalizedParagraph, NormalizedRun, NormalizedTable, NormalizedTopBlock,
};
#[cfg(test)]
use super::html::parse_html_to_top_blocks;
use super::read_runs::format_half_pt_as_css_pt;
use super::styles::ListKind;
use super::toc::TocEntryItem;
use serde::Serialize;

/// 投影契约版本。字段只允许增量新增；改变既有字段语义必须升版。
/// 生产路径：`read` 原生块 → `project_blocks`；HTML 派生仅保留给旧快照与对照测试。
pub(super) const PROJECTION_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DocProjection {
    pub(super) schema_version: u32,
    pub(super) block_count: usize,
    pub(super) blocks: Vec<ProjectedBlock>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedBlock {
    /// 打开链已注入的会话内锚（`block_backfill`，形如 `b_{时间戳}_{序号}`）。
    /// 每次打开重新生成，跨打开不稳定；投影原样透传，不在此处重新造 id。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) block_id: Option<String>,
    /// OOXML 正文源索引；插入块无来源时为空。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) docx_index: Option<usize>,
    /// paragraph | heading | blockquote | callout | listItem | table | coverPage | toc | protected | protectedText
    pub(super) kind: &'static str,
    pub(super) protected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) heading_level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) list: Option<ProjectedList>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) callout: Option<ProjectedCallout>,
    #[serde(skip_serializing_if = "ProjectedStyle::is_empty")]
    pub(super) style: ProjectedStyle,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(super) runs: Vec<ProjectedRun>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) table: Option<ProjectedTable>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) cover: Option<ProjectedCover>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) toc: Option<ProjectedToc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) protected_kind: Option<String>,
    /// 受保护对象的只读降级文本（opaque 对象装载时显示）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) protected_fallback: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) layout_section: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) layout_section_end: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) protected_layout: Option<ProjectedProtectedLayout>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) revision_model: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) columns: Option<super::chart::Columns>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) shape: Option<ProjectedShape>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedList {
    /// bullet | ordered
    pub(super) kind: &'static str,
    pub(super) level: u8,
    /// 有序列表标记类型（1/a/A/i/I）；无序列表为空。
    #[serde(skip_serializing_if = "Option::is_none", rename = "type")]
    pub(super) ordered_type: Option<String>,
    /// 有序列表起始序号；缺省即 1。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) start: Option<u32>,
    /// 编号定义 id：相邻但不同编号定义的列表必须保持为两个列表。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) group: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedCallout {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) border_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) bg_color: Option<String>,
    /// 边框/内边距声明串；编辑器据此还原 `paperStyle`。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) border_styles: Option<String>,
}

/// 与 `BlockIdExtension` 全局属性同名；值为 CSS 字符串，可直接进入编辑器 attrs。
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]

pub(super) struct ProjectedStyle {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) text_align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) docx_style_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) docx_style_role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) style_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) style_font_size: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) style_font_family: Option<String>,
    /// 标题上的目录书签（编辑器用于目录跳转）。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(super) toc_bookmarks: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) line_height: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) margin_top: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) margin_bottom: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) margin_left: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) margin_right: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) text_indent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) background_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) border_bottom: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) page_break_before: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) keep_next: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) keep_lines: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) widow_control: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedShape {
    pub(super) preset: String,
    pub(super) anchor: String,
    pub(super) x: f64,
    pub(super) y: f64,
    pub(super) width: f64,
    pub(super) height: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) rotation: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) fill_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) stroke_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) stroke_width_px: Option<f64>,
    pub(super) text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) shape_id: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    pub(super) flip_h: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub(super) flip_v: bool,
}

impl ProjectedStyle {
    pub(super) fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedRun {
    /// text | lineBreak | pageBreak | math | image
    pub(super) kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) marks: Option<ProjectedMarks>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) latex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) display: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) src: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) alt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) width: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) height: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedMarks {
    #[serde(skip_serializing_if = "is_false")]
    pub(super) bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub(super) italic: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub(super) underline: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub(super) strike: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub(super) code: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) vertical_align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) highlight: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) font_size: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) font_family: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) link: Option<String>,
}

impl ProjectedMarks {
    fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedTable {
    pub(super) col_widths_px: Vec<Option<u32>>,
    pub(super) rows: Vec<ProjectedTableRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedTableRow {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) repeat_header: Option<bool>,
    pub(super) cells: Vec<ProjectedTableCell>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedTableCell {
    pub(super) is_header: bool,
    pub(super) colspan: usize,
    pub(super) rowspan: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) shading: Option<String>,
    pub(super) blocks: Vec<ProjectedBlock>,
}

/// 受保护对象的版面结构（文本框/修订/批注）；与编辑器 `protectedDocxObject` 子树同构。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedProtectedLayout {
    pub(super) box_style: String,
    pub(super) lines: Vec<ProjectedProtectedLine>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedProtectedLine {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) align: Option<String>,
    pub(super) runs: Vec<ProjectedProtectedRun>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedProtectedRun {
    /// text | locked
    pub(super) kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) slot: Option<usize>,
    pub(super) text: String,
    pub(super) style: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) locked: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) revision_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedCover {
    pub(super) title: String,
    pub(super) subtitle: String,
    pub(super) author: String,
    pub(super) date: String,
    pub(super) page_break: bool,
    /// true = Binder 生成（可整块重生成）；false = Office 导入（保持字节保留）。
    pub(super) owned: bool,
    pub(super) lines: Vec<ProjectedCoverLine>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedCoverLine {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) field: Option<String>,
    pub(super) editable: bool,
    pub(super) tag: String,
    pub(super) style: String,
    pub(super) text: String,
    /// 行内内容：owned 封面可带格式（marks），导入封面为纯文本。
    pub(super) runs: Vec<ProjectedRun>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProjectedToc {
    pub(super) title: String,
    pub(super) max_level: u8,
    pub(super) entries: Vec<TocEntryItem>,
    pub(super) refreshable: bool,
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// 投影编辑 HTML 为版本化结构。纯函数：同一输入必得同一输出。仅供旧快照与对照测试。
#[cfg(test)]
pub(super) fn project_edit_html(html: &str) -> DocProjection {
    project_blocks(&parse_html_to_top_blocks(html), None)
}

/// 由块 IR 直接投影（不经过 HTML）。打开链在原生读取时即产出块，投影因此不再二次解析 HTML。
pub(super) fn project_blocks(
    blocks: &[NormalizedTopBlock],
    layout: Option<&super::DocumentLayoutMetadata>,
) -> DocProjection {
    let projected: Vec<ProjectedBlock> = blocks
        .iter()
        .map(|block| {
            let mut projected = project_block(block);
            // 分节归属：与 `layout::annotate_html` 的规则一致（按 docx_index 落在 [start, end]）。
            if let (Some(layout), Some(index)) = (layout, block.docx_index) {
                if let Some(section) = layout
                    .sections
                    .iter()
                    .find(|section| index >= section.start_index && index <= section.end_index.unwrap_or(usize::MAX))
                {
                    projected.layout_section = Some(section.id.clone());
                    if section.end_index == Some(index) {
                        projected.layout_section_end = Some(true);
                    }
                }
            }
            projected
        })
        .collect();
    DocProjection {
        schema_version: PROJECTION_SCHEMA_VERSION,
        block_count: projected.len(),
        blocks: projected,
    }
}

fn project_cover_line(line: &super::blocks::CoverLine) -> ProjectedCoverLine {
    ProjectedCoverLine {
        field: line.field.clone(),
        editable: line.editable,
        tag: line.tag.clone(),
        style: line.style.clone(),
        text: line.text.clone(),
        runs: line.paragraph.runs.iter().map(project_run).collect(),
    }
}

fn project_block(block: &NormalizedTopBlock) -> ProjectedBlock {
    match &block.content {
        NormalizedBlockContent::ColumnChart(rows) => ProjectedBlock {
            kind: "columnChart", block_id: block.block_id.clone(), docx_index: block.docx_index,
            columns: Some(rows.clone()), ..Default::default()
        },
        NormalizedBlockContent::Shape(shape) => project_shape(shape, block.docx_index),
        NormalizedBlockContent::Paragraph(paragraph) => project_paragraph(
            paragraph,
            block.block_id.clone(),
            block.docx_index,
            block.protected,
        ),
        NormalizedBlockContent::Table(table) => ProjectedBlock {
            block_id: block.block_id.clone(),
            docx_index: block.docx_index,
            kind: "table",
            protected: block.protected,
            heading_level: None,
            list: None,
            callout: None,
            style: ProjectedStyle::default(),
            runs: Vec::new(),
            table: Some(project_table(table)),
            cover: None,
            toc: None,
            protected_kind: None,
            protected_fallback: None,
            layout_section: None,
            layout_section_end: None,
            protected_layout: None,
            revision_model: None,
            columns: None,
            shape: None,
        },
        NormalizedBlockContent::CoverPage {
            title,
            subtitle,
            author,
            date,
            lines,
            page_break,
            owned,
        } => ProjectedBlock {
            block_id: block.block_id.clone(),
            docx_index: block.docx_index,
            kind: "coverPage",
            protected: block.protected,
            heading_level: None,
            list: None,
            callout: None,
            style: ProjectedStyle::default(),
            runs: Vec::new(),
            table: None,
            cover: Some(ProjectedCover {
                title: title.clone(),
                subtitle: subtitle.clone(),
                author: author.clone(),
                date: date.clone(),
                page_break: *page_break,
                owned: *owned,
                lines: lines.iter().map(project_cover_line).collect(),
            }),
            toc: None,
            protected_kind: None,
            protected_fallback: None,
            layout_section: None,
            layout_section_end: None,
            protected_layout: None,
            revision_model: None,
            columns: None,
            shape: None,
        },
        NormalizedBlockContent::Toc {
            title,
            max_level,
            entries,
            refreshable,
        } => ProjectedBlock {
            block_id: block.block_id.clone(),
            docx_index: block.docx_index,
            kind: "toc",
            protected: block.protected,
            heading_level: None,
            list: None,
            callout: None,
            style: ProjectedStyle::default(),
            runs: Vec::new(),
            table: None,
            cover: None,
            toc: Some(ProjectedToc {
                title: title.clone(),
                max_level: *max_level,
                entries: entries.clone(),
                refreshable: *refreshable,
            }),
            protected_kind: None,
            protected_fallback: None,
            layout_section: None,
            layout_section_end: None,
            protected_layout: None,
            revision_model: None,
            columns: None,
            shape: None,
        },
        NormalizedBlockContent::Protected { kind, fallback } => ProjectedBlock {
            block_id: block.block_id.clone(),
            docx_index: block.docx_index,
            kind: "protected",
            protected: true,
            heading_level: None,
            list: None,
            callout: None,
            style: ProjectedStyle::default(),
            runs: Vec::new(),
            table: None,
            cover: None,
            toc: None,
            protected_kind: Some(kind.clone()),
            protected_fallback: Some(fallback.clone()),
            layout_section: None,
            layout_section_end: None,
            protected_layout: None,
            revision_model: None,
            columns: None,
            shape: None,
        },
        NormalizedBlockContent::ProtectedText { kind, layout, .. } => ProjectedBlock {
            block_id: block.block_id.clone(),
            docx_index: block.docx_index,
            kind: "protectedText",
            protected: block.protected,
            heading_level: None,
            list: None,
            callout: None,
            style: ProjectedStyle::default(),
            runs: Vec::new(),
            table: None,
            cover: None,
            toc: None,
            protected_kind: Some(kind.clone()),
            protected_fallback: None,
            layout_section: None,
            layout_section_end: None,
            protected_layout: layout.as_ref().map(project_protected_layout),
            revision_model: Some(kind == "revision"),
            columns: None,
            shape: None,
        },
    }
}

fn project_protected_layout(
    layout: &super::blocks::ProtectedTextLayout,
) -> ProjectedProtectedLayout {
    ProjectedProtectedLayout {
        box_style: layout.box_style.clone(),
        lines: layout
            .lines
            .iter()
            .map(|line| ProjectedProtectedLine {
                align: line.align.clone(),
                runs: line
                    .runs
                    .iter()
                    .map(|run| match run {
                        super::blocks::ProtectedTextRun::Text { slot, text, style } => {
                            ProjectedProtectedRun {
                                kind: "text",
                                slot: Some(*slot),
                                text: text.clone(),
                                style: style.clone(),
                                locked: None,
                                revision_id: None,
                            }
                        }
                        super::blocks::ProtectedTextRun::Locked {
                            kind,
                            text,
                            style,
                            revision_id,
                        } => ProjectedProtectedRun {
                            kind: "locked",
                            slot: None,
                            text: text.clone(),
                            style: style.clone(),
                            locked: Some(kind.clone()),
                            revision_id: revision_id.clone(),
                        },
                    })
                    .collect(),
            })
            .collect(),
    }
}

fn project_paragraph(
    paragraph: &NormalizedParagraph,
    block_id: Option<String>,
    docx_index: Option<usize>,
    protected: bool,
) -> ProjectedBlock {
    let (kind, callout) = if paragraph.is_callout {
        (
            "callout",
            Some(ProjectedCallout {
                border_color: paragraph
                    .callout_border_color
                    .as_ref()
                    .map(|hex| hash_hex(hex)),
                bg_color: paragraph.shading_hex.as_ref().map(|hex| hash_hex(hex)),
                border_styles: paragraph.callout_border_styles.clone(),
            }),
        )
    } else if paragraph.list_kind.is_some() {
        ("listItem", None)
    } else if paragraph.heading_level.is_some() {
        ("heading", None)
    } else if paragraph.is_quote {
        ("blockquote", None)
    } else {
        ("paragraph", None)
    };
    ProjectedBlock {
        block_id,
        docx_index,
        kind,
        protected,
        heading_level: paragraph.heading_level.map(|level| level.clamp(1, 6)),
        list: paragraph.list_kind.map(|list_kind| ProjectedList {
            kind: match list_kind {
                ListKind::Bullet => "bullet",
                ListKind::Ordered => "ordered",
            },
            level: paragraph.list_level,
            ordered_type: paragraph.list_type.clone(),
            start: paragraph.list_start,
            group: paragraph.list_group.clone(),
        }),
        callout,
        style: project_style(paragraph),
        runs: paragraph.runs.iter().map(project_run).collect(),
        table: None,
        cover: None,
        toc: None,
        protected_kind: None,
        protected_fallback: None,
        layout_section: None,
        layout_section_end: None,
        protected_layout: None,
        revision_model: None,
        columns: None,
            shape: None,
    }
}

/// 与 `read_paragraphs` 写入 HTML 的取值规则一致：只输出非默认值，避免投影比 HTML 多出无声明的样式。
fn project_style(paragraph: &NormalizedParagraph) -> ProjectedStyle {
    ProjectedStyle {
        text_align: paragraph
            .align
            .as_ref()
            .filter(|align| align.as_str() != "left")
            .cloned(),
        docx_style_id: paragraph.style_id.clone(),
        docx_style_role: paragraph.style_role.clone(),
        style_color: paragraph.style_color.as_ref().map(|hex| hash_hex(hex)),
        style_font_size: paragraph.style_font_size_half_pt.map(format_half_pt_as_css_pt),
        style_font_family: paragraph.style_font_family.clone(),
        toc_bookmarks: paragraph.toc_bookmarks.clone(),
        line_height: paragraph.line_height_240.map(|value| {
            // 固定行距直传 pt（编辑器按 CSS 原样渲染），倍数行距仍用倍数。
            if paragraph.line_rule.as_deref() == Some("exact") {
                format!("{}pt", f64::from(value) / 20.0)
            } else {
                format!("{:.2}", f64::from(value) / 240.0)
            }
        }),
        margin_top: paragraph
            .space_before_twips
            .filter(|twips| *twips > 0)
            .map(pt_from_twips),
        margin_bottom: paragraph
            .space_after_twips
            .filter(|twips| *twips > 0)
            .map(pt_from_twips),
        margin_left: paragraph
            .indent_left_twips
            .filter(|twips| *twips > 0)
            .map(pt_from_twips),
        margin_right: paragraph
            .indent_right_twips
            .filter(|twips| *twips > 0)
            .map(pt_from_twips),
        text_indent: paragraph
            .indent_first_line_twips
            .filter(|twips| *twips != 0)
            .map(signed_pt_from_twips),
        background_color: paragraph.shading_hex.as_ref().map(|hex| hash_hex(hex)),
        border_bottom: paragraph
            .border_bottom_color
            .as_ref()
            .map(|hex| format!("1px solid {}", hash_hex(hex))),
        page_break_before: paragraph.page_break_before.then_some(true),
        keep_next: paragraph.keep_next,
        keep_lines: paragraph.keep_lines,
        widow_control: paragraph.widow_control,
    }
}

/// 与编辑器 `imageCssLengthToPx` 对齐：物理长度按 96dpi 归一为整数 px 字符串（编辑器 attr 无单位）。
fn format_emu_as_px(emu: u64) -> String {
    let px = ((emu as f64) / 914_400.0 * 96.0).round().max(1.0);
    format!("{px}")
}

/// IR 里 `color` 无前缀、`highlight` 带前缀，投影统一成单 `#`，避免出现 `##RRGGBB`。
fn hash_hex(value: &str) -> String {
    format!("#{}", value.trim_start_matches('#'))
}

fn pt_from_twips(twips: u32) -> String {
    format!("{}pt", f64::from(twips) / 20.0)
}

fn signed_pt_from_twips(twips: i32) -> String {
    format!("{}pt", f64::from(twips) / 20.0)
}

fn project_run(run: &NormalizedRun) -> ProjectedRun {
    match run {
        NormalizedRun::Text {
            text,
            bold,
            italic,
            underline,
            strike,
            vert_align,
            code,
            color,
            highlight,
            font_size_half_pt,
            font_family,
            link_href,
        } => {
            let marks = ProjectedMarks {
                bold: *bold,
                italic: *italic,
                underline: *underline,
                strike: *strike,
                code: *code,
                vertical_align: vert_align.clone(),
                color: color.as_ref().map(|hex| hash_hex(hex)),
                highlight: highlight.as_ref().map(|hex| hash_hex(hex)),
                font_size: font_size_half_pt.map(format_half_pt_as_css_pt),
                font_family: font_family.clone(),
                link: link_href.clone(),
            };
            ProjectedRun {
                kind: "text",
                text: Some(text.clone()),
                marks: (!marks.is_empty()).then_some(marks),
                latex: None,
                display: None,
                src: None,
                alt: None,
                width: None,
                height: None,
            }
        }
        NormalizedRun::LineBreak => ProjectedRun {
            kind: "lineBreak",
            text: None,
            marks: None,
            latex: None,
            display: None,
            src: None,
            alt: None,
            width: None,
            height: None,
        },
        NormalizedRun::PageBreak => ProjectedRun {
            kind: "pageBreak",
            text: None,
            marks: None,
            latex: None,
            display: None,
            src: None,
            alt: None,
            width: None,
            height: None,
        },
        NormalizedRun::Math { latex, display } => ProjectedRun {
            kind: "math",
            text: None,
            marks: None,
            latex: Some(latex.clone()),
            display: Some(*display),
            src: None,
            alt: None,
            width: None,
            height: None,
        },
        NormalizedRun::Image {
            src,
            alt,
            width_emu,
            height_emu,
            ..
        } => ProjectedRun {
            kind: "image",
            text: None,
            marks: None,
            latex: None,
            display: None,
            src: Some(src.clone()),
            alt: (!alt.is_empty()).then(|| alt.clone()),
            width: width_emu.map(format_emu_as_px),
            height: height_emu.map(format_emu_as_px),
        },
    }
}

fn project_table(table: &NormalizedTable) -> ProjectedTable {
    ProjectedTable {
        col_widths_px: table.col_widths_px.clone(),
        rows: table
            .rows
            .iter()
            .enumerate()
            .map(|(row_index, cells)| ProjectedTableRow {
                repeat_header: table.row_headers.get(row_index).copied().flatten(),
                cells: cells
                    .iter()
                    .map(|cell| ProjectedTableCell {
                        is_header: cell.is_header,
                        colspan: cell.colspan,
                        rowspan: cell.rowspan,
                        shading: cell.shading_hex.as_ref().map(|hex| hash_hex(hex)),
                        blocks: cell
                            .paragraphs
                            .iter()
                            .map(|paragraph| project_paragraph(paragraph, None, None, false))
                            .collect(),
                    })
                    .collect(),
            })
            .collect(),
    }
}

fn project_shape(shape: &super::shape_read::NormalizedShape, docx_index: Option<usize>) -> ProjectedBlock {
    let px = |emu: i64| ((emu as f64) / 9525.0 * 100.0).round() / 100.0;
    ProjectedBlock {
        block_id: None,
        docx_index,
        kind: "shape",
        protected: false,
        heading_level: None,
        list: None,
        callout: None,
        style: ProjectedStyle::default(),
        runs: Vec::new(),
        table: None,
        cover: None,
        toc: None,
        layout_section: None,
        layout_section_end: None,
        protected_kind: None,
        protected_fallback: None,
        protected_layout: None,
        revision_model: None,
        columns: None,
        shape: Some(ProjectedShape {
            preset: shape.preset.clone(),
            anchor: shape.anchor.clone(),
            x: px(shape.x_emu),
            y: px(shape.y_emu),
            width: px(shape.width_emu as i64),
            height: px(shape.height_emu as i64),
            rotation: shape.rotation_raw.map(|raw| raw as f64 / 60000.0),
            fill_color: shape.fill_color.clone(),
            stroke_color: shape.stroke_color.clone(),
            stroke_width_px: shape.stroke_width_emu.map(|emu| px(emu as i64)),
            text: shape.text.clone(),
            shape_id: shape.shape_id.clone(),
            flip_h: shape.flip_h,
            flip_v: shape.flip_v,
        }),
    }
}
