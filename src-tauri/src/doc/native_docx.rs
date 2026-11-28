//! DOC-CONVERT · 原生 OOXML 引擎公开入口。
//! 实现按编解码职责拆分于 native_docx/；调用方继续使用 doc::native_docx::*。
//! 保存仍由 DOC 返回字节，落盘与身份/基线守卫仍由现有路由和 WS 持有。

use crate::ipc::IpcError;
use std::path::Path;

mod archive;
mod blank;
#[allow(dead_code)] // S10-3b：已实现并测试，IPC 接线在下一片
mod block_apply;

pub(crate) use block_apply::apply_block_changes;
mod body;
mod blocks;
mod html;
mod images;
mod markdown;
mod math;
mod layout;
pub use layout::{SectionSettings, DocumentTypography, DocumentLayoutMetadata, LayoutSection, HeaderFooterContent, HeaderFooterVariants};
#[allow(dead_code)] // W1a：供测试与受控校验路径消费
mod ooxml_validator;
mod package;
pub(crate) use ooxml_validator::validate_docx_bytes;
mod patch;
mod projection;
mod protected_text;
pub mod quality_check;
#[allow(dead_code)] // ED-X-R-07 P1：解析先行，块识别与投影在后续切片
mod shape_read;
mod chart;
mod shape_write;
mod read;
mod read_paragraphs;
mod read_runs;
mod read_tables;
mod sdt;
mod toc;
mod sections;
mod styles;
mod text_patch;
mod units;
mod write_blocks;
mod xml;

#[cfg(test)]
mod tests;

pub use blank::build_blank_docx_bytes;
pub use markdown::{
    docx_to_markdown, extract_plain_text, extract_plain_text_from_bytes, markdown_to_docx,
};
pub use patch::{
    html_to_docx, html_to_docx_with_page_setup, patch_docx_with_html,
    patch_docx_with_html_and_page_setup,
};
pub use read::docx_to_edit_html;
pub(crate) use projection::DocProjection;
pub(crate) use read::docx_bytes_to_edit_html;

const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_WP: &str = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_PIC: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const NS_M: &str = "http://schemas.openxmlformats.org/officeDocument/2006/math";
const NS_V: &str = "urn:schemas-microsoft-com:vml";
const NS_O: &str = "urn:schemas-microsoft-com:office:office";
const REL_TYPE_IMAGE: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const REL_TYPE_HYPERLINK: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const REL_TYPE_NUMBERING: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";
const REL_TYPE_SETTINGS: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings";

/// OOXML 文档级页面设置与页眉/页脚/水印元数据（双向 `<w:sectPr>` / `<w:background>` / `header1.xml` / `footer1.xml`）。
/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-012
 * type: DATA
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=extract_page_setup | out=PageSetupMeta | consumer=build_or_update_sect_pr
 */
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSetupMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<DocumentLayoutMetadata>,
    pub paper_size: String,
    pub orientation: String,
    pub margin_top_mm: f64,
    pub margin_right_mm: f64,
    pub margin_bottom_mm: f64,
    pub margin_left_mm: f64,
    pub columns: u32,
    #[serde(default)]
    pub page_color: Option<String>,
    #[serde(default)]
    pub header_text: Option<String>,
    #[serde(default)]
    pub footer_text: Option<String>,
    #[serde(default)]
    pub show_page_number: bool,
    #[serde(default)]
    pub watermark: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watermark_style: Option<WatermarkStyle>,
}

impl Default for PageSetupMeta {
    fn default() -> Self {
        Self {
            layout: None,
            paper_size: "A4".to_string(),
            orientation: "portrait".to_string(),
            margin_top_mm: 25.4,
            margin_right_mm: 25.4,
            margin_bottom_mm: 25.4,
            margin_left_mm: 25.4,
            columns: 1,
            page_color: None,
            header_text: None,
            footer_text: None,
            show_page_number: false,
            watermark: None,
            watermark_style: None,
        }
    }
}

fn convert_fail(msg: impl Into<String>) -> IpcError {
    IpcError::new("DOC_CONVERT_FAILED", &msg.into(), true, false)
}

/// Read versioned page semantics without materializing media or replacing editor contents.
pub fn read_page_setup(bytes: &[u8]) -> Result<PageSetupMeta, IpcError> {
    read::read_page_metadata(bytes)
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-209
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=editorHtml | out=versionedDocProjection | consumer=doc.open_for_edit
 */
/// 打开链一次读取同时产出编辑 HTML 与原生块投影（投影不再解析 HTML）。
pub(crate) fn docx_to_edit_html_with_projection(
    docx_path: &Path,
    work_dir: &Path,
) -> Result<(super::edit_chain::EditHtml, DocProjection), IpcError> {
    let bytes = std::fs::read(docx_path)
        .map_err(|e| IpcError::new("DOC_CONVERT_FAILED", &format!("读 docx 失败: {e}"), true, false))?;
    read::docx_bytes_to_edit_html_with_projection(&bytes, work_dir)
}

/// 把打开侧产出的编辑 HTML 投影为版本化结构（HTML 派生路径，仅保留给旧快照与对照测试）。
#[cfg(test)]
///
/// 纯函数且无副作用：不读盘、不物化媒体、不改写 HTML、不进入保存链。
/// 与保存侧共用同一 HTML 解析（`html::parse_html_to_top_blocks`），不复制第二套解析逻辑。
pub(crate) fn project_edit_document(html: &str) -> projection::DocProjection {
    projection::project_edit_html(html)
}

pub(crate) struct SubmittedEdit<'a> {
    html: &'a str,
    blocks: Vec<blocks::NormalizedTopBlock>,
}

impl<'a> SubmittedEdit<'a> {
    pub(crate) fn parse(html: &'a str) -> Self {
        Self { html, blocks: html::parse_html_to_top_blocks(html) }
    }

    pub(crate) fn patch(
        self,
        base: &[u8],
        media_dir: Option<&std::path::Path>,
        page_setup: Option<&PageSetupMeta>,
    ) -> Result<Vec<u8>, IpcError> {
        patch::patch_submitted_blocks(base, self.html, self.blocks, media_dir, page_setup)
    }

    pub(crate) fn source_anchors(&self) -> std::collections::BTreeMap<String, usize> {
        self.blocks.iter().enumerate()
            .filter_map(|(index, block)| block.block_id.clone().map(|id| (id, index)))
            .collect()
    }

    pub(crate) fn revision_targets(&self) -> Vec<(usize, Option<String>)> {
        self.blocks.iter().enumerate().filter_map(|(index, block)| {
            match &block.content {
                blocks::NormalizedBlockContent::ProtectedText { edits: Some(edits), .. }
                    if !edits.decisions.is_empty() => Some((index, block.block_id.clone())),
                _ => None,
            }
        }).collect()
    }
}

/// Source provenance for the just-saved HTML; never changes block identities.
/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-198
 * type: DATA
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=savedEditorHtml | out=blockIdToSavedSourceIndexMap | consumer=doc.save_from_edit
 */
#[cfg(test)]
pub fn saved_source_anchors(html: &str) -> std::collections::BTreeMap<String,usize> {
    SubmittedEdit::parse(html).source_anchors()
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-DOC-DOC-CONVERT-200
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=patchedDocxArchiveAndSubmittedEditorHtml | out=PageSetupMetaAndCanonicalRevisionParagraphs | consumer=doc.save_from_edit
 */
/// Reproject paragraphs whose revision state changed, using their saved source positions.
#[cfg(test)]
pub fn saved_edit_state(
    bytes: &[u8],
    submitted: &str,
    resolving_revisions: bool,
) -> Result<(PageSetupMeta, std::collections::BTreeMap<String, String>), IpcError> {
    saved_edit_state_from_targets(bytes, &SubmittedEdit::parse(submitted).revision_targets(), resolving_revisions)
}

pub(crate) fn saved_edit_state_from_targets(
    bytes: &[u8],
    targets: &[(usize, Option<String>)],
    resolving_revisions: bool,
) -> Result<(PageSetupMeta, std::collections::BTreeMap<String, String>), IpcError> {
    if !resolving_revisions {
        return Ok((read_page_setup(bytes)?, std::collections::BTreeMap::new()));
    }
    let (page_setup, rendered) =
        read::read_saved_revision_paragraphs(bytes, targets.iter().map(|(index, _)| *index))?;
    let mut blocks = std::collections::BTreeMap::new();
    for (index, id) in targets {
        let id = id.clone().ok_or_else(|| convert_fail("处理修订的段落缺少编辑器标识"))?;
        let markup = rendered.get(index).ok_or_else(|| convert_fail("无法定位保存后的修订段落"))?;
        if blocks.insert(id, markup.clone()).is_some() {
            return Err(convert_fail("处理修订的段落标识重复"));
        }
    }
    if blocks.is_empty() {
        return Err(convert_fail("无法识别提交中的修订操作"));
    }
    Ok((page_setup, blocks))
}
