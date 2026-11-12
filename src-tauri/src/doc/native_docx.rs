//! DOC-CONVERT · 原生 OOXML 引擎公开入口。
//! 实现按编解码职责拆分于 native_docx/；调用方继续使用 doc::native_docx::*。
//! 保存仍由 DOC 返回字节，落盘与身份/基线守卫仍由现有路由和 WS 持有。

use crate::ipc::IpcError;

mod archive;
mod blank;
mod body;
mod html;
mod images;
mod markdown;
mod math;
mod layout;
pub use layout::{SectionSettings, DocumentTypography, DocumentLayoutMetadata, LayoutSection, HeaderFooterContent, HeaderFooterVariants};
mod package;
mod patch;
mod protected_text;
mod read;
mod read_paragraphs;
mod read_runs;
mod read_tables;
mod sdt;
mod toc;
mod sections;
mod styles;
mod units;
mod write_blocks;
mod xml;

#[cfg(test)]
mod tests;

pub use blank::build_blank_docx_bytes;
pub use images::verify_docx_image_layouts;
pub use markdown::{docx_to_markdown, extract_plain_text, markdown_to_docx};
pub use patch::{
    html_to_docx, html_to_docx_with_page_setup, patch_docx_with_html,
    patch_docx_with_html_and_page_setup,
};
pub use read::docx_to_edit_html;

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
const REL_TYPE_HEADER: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header";
const REL_TYPE_FOOTER: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer";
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
        }
    }
}

fn convert_fail(msg: impl Into<String>) -> IpcError {
    IpcError::new("DOC_CONVERT_FAILED", &msg.into(), true, false)
}

/// Read versioned page semantics without materializing media or replacing editor contents.
pub fn read_page_setup(bytes: &[u8]) -> Result<PageSetupMeta, IpcError> {
    Ok(read::parse_docx_bytes_to_raw_html_and_context(bytes, None)?.4)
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
pub fn saved_source_anchors(html: &str) -> std::collections::BTreeMap<String,usize> {
    html::parse_html_to_top_blocks(html).iter().enumerate().filter_map(|(i,b)|b.block_id.clone().map(|id|(id,i))).collect()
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
pub fn saved_edit_state(
    bytes: &[u8],
    submitted: &str,
    resolving_revisions: bool,
) -> Result<(PageSetupMeta, std::collections::BTreeMap<String, String>), IpcError> {
    let (raw, _, _, _, page_setup, _) = read::parse_docx_bytes_to_raw_html_and_context(bytes, None)?;
    let mut blocks = std::collections::BTreeMap::new();
    if !resolving_revisions {
        return Ok((page_setup, blocks));
    }
    let rendered: std::collections::BTreeMap<usize, &str> = xml::direct_child_elements(&raw)
        .iter()
        .filter_map(|el| {
            let index = xml::xml_attr(el.open_tag(&raw), "data-docx-index")?.parse().ok()?;
            Some((index, el.full_xml(&raw)))
        })
        .collect();
    for (index, block) in html::parse_html_to_top_blocks(submitted).into_iter().enumerate() {
        let html::NormalizedBlockContent::ProtectedText { edits: Some(edits), .. } = block.content else {
            continue;
        };
        if edits.decisions.is_empty() {
            continue;
        }
        let id = block.block_id.ok_or_else(|| convert_fail("处理修订的段落缺少编辑器标识"))?;
        let markup = rendered.get(&index).ok_or_else(|| convert_fail("无法定位保存后的修订段落"))?;
        if blocks.insert(id, (*markup).to_owned()).is_some() {
            return Err(convert_fail("处理修订的段落标识重复"));
        }
    }
    if blocks.is_empty() {
        return Err(convert_fail("无法识别提交中的修订操作"));
    }
    Ok((page_setup, blocks))
}
