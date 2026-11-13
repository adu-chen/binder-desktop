//! PI-DOC-01 · docx 纯 Rust 原生 OOXML 编辑链 docx↔HTML 与 md/txt↔docx · DOC-CONVERT / BR-DOC-DATA-001 / BR-DOC-DATA-002
//!
//! 架构契约：编辑链产出**HTML**（因 TipTap/ProseMirror 是 HTML 模型，且 markdown 会丢失样式子集），
//! 全程由纯 Rust 原生 OOXML 引擎 `native_docx` 进程内完成，零外部 Pandoc / LibreOffice 子进程依赖：
//! - **打开（docx→可编辑 HTML）**：解析 `word/document.xml` / `styles.xml` / `numbering.xml` /
//!   `header/footer` / `media/*` 为正文片段 HTML 与 `PageSetupMeta`、`StyleReport`（超 15MB 拒绝防崩溃）；
//! - **保存（HTML→docx）**：存在基线 `base_docx` 时执行块级手术式 Patch，完整保留未改动块原始 XML
//!   切片、样式、主题、受保护复杂对象及页面设置。
//! 必需子集往返保真 + 部分支持保留并明示由此达成（BR-DOC-DATA-002）；全流程本地执行不上行
//! （BR-DOC-DATA-001）；转换或媒体异常回统一错误形状不静默降级。

#[cfg(test)]
use crate::doc::image_media;
use crate::doc::{native_docx, style_subset};
use crate::ipc::IpcError;
#[cfg(test)]
use std::io::Read;
use std::path::Path;

/// 编辑模式 HTML 上限（超限拒绝，防大文档崩溃）。
const MAX_EDIT_HTML_BYTES: usize = 15 * 1024 * 1024;

/// 打开编辑链的完整产物：HTML、样式报告与双向 OOXML 页面设置必须一起返回，防止报告/页面与内容脱节。
#[derive(Debug, Clone)]
pub struct EditHtml {
    pub html: String,
    pub style_report: style_subset::StyleReport,
    pub page_setup: Option<native_docx::PageSetupMeta>,
}

fn convert_fail(detail: &str) -> IpcError {
    IpcError::new(
        "DOC_EDIT_CONVERT_FAIL",
        &format!("编辑链转换失败: {detail}"),
        true,
        false,
    )
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-016, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-016
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=docxFileAndWorkdir | delegate=native_docx::docx_to_edit_html | out=editableHtml(stylesPreservedBlockIdBackfilledViaNativeOOXML)
 */
/// 打开 docx 为可编辑 HTML（BR-DOC-DATA-002 样式子集保留 / BR-DOC-DATA-001 本地不上行）：
/// 由原生 OOXML 解析引擎直接提取顶层块（带 `data-docx-index` 与 `data-block-id`）及内联样式、表格合并/底纹与图片媒体。
pub fn docx_to_html(docx_path: &Path, work_dir: &Path) -> Result<String, IpcError> {
    Ok(docx_to_edit_html(docx_path, work_dir)?.html)
}

/// 打开 docx 为编辑 HTML，并生成本次转换的样式报告（零外部子进程依赖）。
pub fn docx_to_edit_html(docx_path: &Path, work_dir: &Path) -> Result<EditHtml, IpcError> {
    if !docx_path.exists() {
        return Err(convert_fail(&format!("输入 docx 不存在: {docx_path:?}")));
    }
    checked_edit_html(native_docx::docx_to_edit_html(docx_path, work_dir)?)
}

pub(crate) fn docx_bytes_to_html(bytes: &[u8], work_dir: &Path) -> Result<String, IpcError> {
    Ok(checked_edit_html(native_docx::docx_bytes_to_edit_html(bytes, work_dir)?)?.html)
}

/// 打开 docx 并同时得到原生块投影（投影不解析编辑 HTML）。
pub(crate) fn docx_to_edit_with_projection(
    docx_path: &Path,
    work_dir: &Path,
) -> Result<(EditHtml, native_docx::DocProjection), IpcError> {
    if !docx_path.exists() {
        return Err(convert_fail(&format!("输入 docx 不存在: {docx_path:?}")));
    }
    let (edit_html, projection) = native_docx::docx_to_edit_html_with_projection(docx_path, work_dir)?;
    Ok((checked_edit_html(edit_html)?, projection))
}

fn checked_edit_html(result: EditHtml) -> Result<EditHtml, IpcError> {
    if result.html.len() > MAX_EDIT_HTML_BYTES {
        return Err(IpcError::new(
            "DOC_EDIT_TOO_LARGE",
            &format!(
                "文档转换后 HTML 过大（{} MB），超编辑模式上限 15MB",
                result.html.len() / 1024 / 1024
            ),
            false,
            false,
        ));
    }
    Ok(result)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-004
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=editedHtml | delegate=native_docx::html_to_docx | out=docxBytesNativeOOXML(stylesPreservedLocalNoUplink)
 */
/// 保存可编辑 HTML 为 docx（BR-DOC-DATA-002 往返保真 / BR-DOC-DATA-001 本地不上行）：
/// 由原生 OOXML 生成引擎直接生成合规 `.docx` 字节并执行图片媒体与尺寸校验。
pub fn html_to_docx(html: &str, media_dir: Option<&Path>) -> Result<Vec<u8>, IpcError> {
    native_docx::html_to_docx(html, media_dir)
}

/// 带页面设置的无基线 HTML → docx 生成。
pub fn html_to_docx_with_page_setup(
    html: &str,
    media_dir: Option<&Path>,
    page_setup: Option<&native_docx::PageSetupMeta>,
) -> Result<Vec<u8>, IpcError> {
    native_docx::html_to_docx_with_page_setup(html, media_dir, page_setup)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-021, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-021
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=baseDocxBytesAndHtmlAndMediaDir | delegate=native_docx::patch_docx_with_html | out=patchedDocxBytesSurgicalBlockPreserved
 */
/// 基于既有 `.docx` 字节执行块级手术式 Patch 保存：未修改块保持原始 OOXML 字节切片与全部包内附加部件不变。
pub fn patch_docx_with_html(
    base_docx: &[u8],
    html: &str,
    media_dir: Option<&Path>,
) -> Result<Vec<u8>, IpcError> {
    native_docx::patch_docx_with_html(base_docx, html, media_dir)
}

/// 带双向页面设置同步的块级手术式 Patch 保存。
pub fn patch_docx_with_html_and_page_setup(
    base_docx: &[u8],
    html: &str,
    media_dir: Option<&Path>,
    page_setup: Option<&native_docx::PageSetupMeta>,
) -> Result<Vec<u8>, IpcError> {
    native_docx::patch_docx_with_html_and_page_setup(base_docx, html, media_dir, page_setup)
}

/// 生成合规空白 `.docx` 字节（零外部子进程与外部模板文件依赖）。
pub fn build_blank_docx_bytes() -> Result<Vec<u8>, IpcError> {
    native_docx::build_blank_docx_bytes()
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-001
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-001
 * boundary: in=docxBytes | delegate=native_docx::docx_to_markdown | out=markdownTextOrConvertError(pureRustZeroSubprocess)
 */
/// 纯 Rust 将 `.docx` 字节导出为 Markdown（供 `prv.export` 使用，零外部子进程依赖）。
pub fn docx_to_markdown(docx_bytes: &[u8]) -> Result<String, IpcError> {
    native_docx::docx_to_markdown(docx_bytes)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-002
 * type:     IO
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-001
 * boundary: in=markdownOrPlainText | delegate=native_docx::markdown_to_docx | out=docxBytesNativeOOXML(pureRustZeroSubprocess)
 */
/// 纯 Rust 将 Markdown / 纯文本导出为合规 `.docx` 字节（供 `prv.export` 使用，零外部子进程依赖）。
pub fn markdown_to_docx(md: &str) -> Result<Vec<u8>, IpcError> {
    native_docx::markdown_to_docx(md)
}

/// 纯 Rust 提取 `.docx` 纯文本内容（供 `ref.build_injection` 读取只读 `.docx` 引用目标）。
pub fn extract_plain_text(docx_path: &Path) -> Result<String, IpcError> {
    native_docx::extract_plain_text(docx_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG_1X1: &[u8] = &[
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6,
        0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 240, 31,
        0, 5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ];

    // covers: BR-DOC-DATA-001, BR-DOC-DATA-002
    // 纯 Rust 原生空白文档、Markdown ↔ DOCX 互转及纯文本提取不依赖任何外部子进程或模板文件。
    #[test]
    fn native_blank_markdown_and_plain_text_work_without_external_tools() {
        let blank = build_blank_docx_bytes().expect("空白 docx 生成");
        assert!(&blank[..2] == b"PK");

        let md = "# 一级标题\n\n正文包含 **加粗** 与 $E=mc^2$。\n\n- 列表项 A\n- 列表项 B\n";
        let docx = markdown_to_docx(md).expect("markdown → docx");
        assert!(&docx[..2] == b"PK");
        let back_md = docx_to_markdown(&docx).expect("docx → markdown");
        assert!(back_md.contains("# 一级标题"));
        assert!(back_md.contains("加粗"));
        assert!(back_md.contains("列表项 A"));

        let base = std::env::temp_dir().join(format!("binder_native_txt_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let path = base.join("plain.docx");
        std::fs::write(&path, &docx).unwrap();
        let plain = extract_plain_text(&path).expect("extract_plain_text");
        assert!(plain.contains("一级标题") && plain.contains("列表项 B"));
        let _ = std::fs::remove_dir_all(&base);
    }

    // covers: BR-DOC-DATA-002
    // 端到端编辑链往返：颜色必须在保存侧写为 `w:color`，并在打开侧恢复为编辑器 HTML CSS。
    #[test]
    fn html_docx_roundtrip_preserves_subset_natively() {
        let html = r##"<h1>编辑标题</h1><p><strong>加粗</strong> 与 <span style="color:#ff0000">红字</span></p><table><tbody><tr><td data-binder-cell-shading="#FFE699" style="background-color:#FFE699"><p>底纹单元格</p></td></tr></tbody></table>"##;
        let docx = html_to_docx(html, None).expect("html→docx");
        assert!(!docx.is_empty() && &docx[..2] == b"PK", "docx 为 OOXML zip");
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&docx)).expect("读取 docx zip");
        let mut xml = String::new();
        use std::io::Read;
        archive
            .by_name("word/document.xml")
            .expect("document.xml")
            .read_to_string(&mut xml)
            .expect("读取 document.xml");
        assert!(
            xml.contains(r#"<w:color w:val="FF0000"/>"#),
            "颜色必须写入 DOCX OOXML"
        );
        assert!(
            xml.contains(r#"<w:shd w:val="clear" w:fill="FFE699"/>"#),
            "TableCellShading 必须写入 DOCX OOXML"
        );
        assert!(!xml.contains("BINDER_COLOR_"), "中转标记不得落入最终 DOCX");
        assert!(
            !xml.contains("BINDER_CELL_SHADING_"),
            "底纹中转标记不得落入最终 DOCX"
        );

        // 写 docx 到临时文件再开回 HTML（编辑链打开侧）
        let base = std::env::temp_dir().join(format!("binder_edit_e2e_{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let docx_path = base.join("doc.docx");
        std::fs::write(&docx_path, &docx).unwrap();
        let back = docx_to_html(&docx_path, &base.join("work")).expect("docx→html");
        assert!(back.contains("编辑标题"), "必需子集：标题往返保真");
        assert!(back.contains("加粗"), "必需子集：粗体往返保真");
        assert!(
            back.contains(r#"style="color:#FF0000""#),
            "文字颜色重开后必须恢复为 HTML 样式"
        );
        assert!(
            back.contains(r##"data-binder-cell-shading="#FFE699""##)
                && back.contains("background-color:#FFE699"),
            "TableCellShading 重开后必须恢复为 HTML 属性"
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    // 图片必须从 baseline 媒体目录嵌入，数量/资源/尺寸经最终 OOXML 和重开报告双重验证。
    #[test]
    fn image_roundtrip_preserves_resource_alt_and_dimensions_natively() {
        let root =
            std::env::temp_dir().join(format!("binder_image_roundtrip_{}", std::process::id()));
        let media_dir = root.join("source");
        let reopen_dir = root.join("reopen");
        std::fs::create_dir_all(media_dir.join("media")).expect("创建图片媒体目录");
        std::fs::write(media_dir.join("media/image1.png"), PNG_1X1).expect("写入测试图片");
        let html = r#"<p><img src="media/image1.png" alt="项目插图" width="120" height="72"></p>"#;
        let docx = html_to_docx(html, Some(&media_dir)).expect("图片 HTML→DOCX");

        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&docx)).expect("读取图片 DOCX");
        assert!(
            (0..archive.len()).any(|index| {
                archive
                    .by_index(index)
                    .map(|entry| entry.name().starts_with("word/media/"))
                    .unwrap_or(false)
            }),
            "输出包必须含 word/media 图片资源"
        );
        let mut document_xml = String::new();
        archive
            .by_name("word/document.xml")
            .expect("document.xml")
            .read_to_string(&mut document_xml)
            .expect("读取 document.xml");
        assert!(
            document_xml.contains("<w:drawing"),
            "输出 OOXML 必须含图片对象"
        );
        assert!(
            document_xml.contains(r#"cx="1143000""#) && document_xml.contains(r#"cy="685800""#),
            "120×72 CSS px 必须转换为 1.25×0.75in OOXML extent"
        );
        drop(archive);

        let docx_path = root.join("roundtrip.docx");
        std::fs::write(&docx_path, &docx).expect("写入重开 DOCX");
        let reopened = docx_to_edit_html(&docx_path, &reopen_dir).expect("重开图片 DOCX");
        assert!(reopened.html.contains("项目插图"), "图片 alt 文本必须保留");
        assert!(reopened.html.to_ascii_lowercase().contains("<img"));
        assert_eq!(reopened.style_report.image_recovery.detected_images, 1);
        assert_eq!(reopened.style_report.image_recovery.restored_images, 1);
        assert_eq!(reopened.style_report.image_recovery.unrecovered_images, 0);
        assert_eq!(
            reopened
                .style_report
                .image_recovery
                .unrecovered_sized_images,
            0
        );
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-DOC-DATA-002
    // 图片人工操作落入 HTML 后，DOC 转换必须保持次序、尺寸与删除结果；block/inline 布局由原生 OOXML 解析支持。
    #[test]
    fn image_interaction_results_roundtrip_in_document_flow_natively() {
        let root = std::env::temp_dir().join(format!(
            "binder_image_interaction_roundtrip_{}",
            std::process::id()
        ));
        let media_dir = root.join("source");
        std::fs::create_dir_all(media_dir.join("media")).expect("创建图片媒体目录");
        std::fs::write(media_dir.join("media/first.png"), PNG_1X1).expect("写入第一张图片");
        std::fs::write(media_dir.join("media/second.png"), PNG_1X1).expect("写入第二张图片");

        // 模拟 ED 已把独立图片段落移动到“中段”之后，并把第二张图拖宽到 144px。
        let moved_html = r#"<p>前段</p><p>中段</p><p><img src="media/second.png" alt="第二张图" width="144" data-display="block"></p><p><img src="media/first.png" alt="第一张图" width="96"></p><p>后段</p>"#;
        let moved_docx = html_to_docx(moved_html, Some(&media_dir)).expect("移动后 HTML→DOCX");
        let moved_path = root.join("moved.docx");
        std::fs::write(&moved_path, moved_docx).expect("写入移动后 DOCX");
        let moved =
            docx_to_edit_html(&moved_path, &root.join("moved-reopen")).expect("重开移动后 DOCX");
        let middle = moved.html.find("中段").expect("中段存在");
        let second = moved.html.find("第二张图").expect("第二张图存在");
        let first = moved.html.find("第一张图").expect("第一张图存在");
        let after = moved.html.find("后段").expect("后段存在");
        assert!(
            middle < second && second < first && first < after,
            "图片段落的文档流顺序必须保持"
        );
        assert!(
            moved.html.contains("width:1.5in"),
            "144px 图片宽度必须重开为等价 1.5in"
        );
        assert_eq!(moved.style_report.image_recovery.detected_images, 2);
        assert_eq!(moved.style_report.image_recovery.restored_images, 2);

        // 模拟 ED 删除第一张图片及其独立段落；保存和重开后实例数必须真实下降。
        let deleted_html = r#"<p>前段</p><p>中段</p><p><img src="media/second.png" alt="第二张图" width="144"></p><p>后段</p>"#;
        let deleted_docx = html_to_docx(deleted_html, Some(&media_dir)).expect("删除后 HTML→DOCX");
        let deleted_path = root.join("deleted.docx");
        std::fs::write(&deleted_path, deleted_docx).expect("写入删除后 DOCX");
        let deleted = docx_to_edit_html(&deleted_path, &root.join("deleted-reopen"))
            .expect("重开删除后 DOCX");
        assert!(deleted.html.contains("第二张图"));
        assert!(!deleted.html.contains("第一张图"));
        assert_eq!(deleted.style_report.image_recovery.detected_images, 1);
        assert_eq!(deleted.style_report.image_recovery.restored_images, 1);
        assert_eq!(deleted.style_report.image_recovery.unrecovered_images, 0);
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003, BR-WS-DATA-001
    #[test]
    fn agent_project_image_insert_roundtrips_resource_alt_width_and_block_position() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let baseline = unique as u64;
        let root = std::env::temp_dir().join(format!("binder_agent_project_image_{unique}"));
        std::fs::create_dir_all(root.join("images")).expect("创建项目图片目录");
        std::fs::write(root.join("images/cover.png"), PNG_1X1).expect("写入项目图片");
        let asset =
            image_media::inspect_project_image(&root, "images/cover.png").expect("校验项目图片");
        let materialized = image_media::materialize_project_image(
            &root,
            "images/cover.png",
            &asset.content_hash,
            baseline,
        )
        .expect("物化项目图片");
        let html = format!(
            r#"<p data-block-id="before">前段</p><p data-block-id="inserted" style="text-align:center"><img src="{media}" data-binder-media-src="{media}" data-binder-project-src="images/cover.png" data-binder-project-hash="{hash}" alt="代理封面" width="320"></p><p data-block-id="after">后段</p>"#,
            media = materialized.media_ref,
            hash = asset.content_hash,
        );
        let docx = html_to_docx(&html, Some(&image_media::edit_media_dir(baseline)))
            .expect("代理项目图片 HTML→DOCX");
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&docx)).expect("读取图片 DOCX");
        let mut xml = String::new();
        use std::io::Read;
        archive
            .by_name("word/document.xml")
            .expect("document.xml")
            .read_to_string(&mut xml)
            .expect("读取 document.xml");
        assert!(
            xml.contains(r#"<w:jc w:val="center"/>"#),
            "独立图片段落居中必须写入 w:jc"
        );
        let path = root.join("agent-image.docx");
        std::fs::write(&path, docx).expect("写入代理图片 DOCX");
        let reopened = docx_to_edit_html(&path, &root.join("reopen")).expect("重开代理图片 DOCX");
        let before = reopened.html.find("前段").expect("前段");
        let image = reopened.html.find("代理封面").expect("代理图片 alt");
        let after = reopened.html.find("后段").expect("后段");
        assert!(
            before < image && image < after,
            "独立图片 Block 位置必须保持"
        );
        assert!(
            reopened.html.contains("width:3.33333in"),
            "320px 图片宽度必须重开为等价物理长度"
        );
        assert!(
            reopened.html.contains("text-align: center")
                || reopened.html.contains("text-align:center"),
            "独立图片段落居中必须在 DOCX 重开后恢复"
        );
        assert_eq!(reopened.style_report.image_recovery.detected_images, 1);
        assert_eq!(reopened.style_report.image_recovery.restored_images, 1);
        assert_eq!(reopened.style_report.image_recovery.unrecovered_images, 0);
        assert_eq!(
            std::fs::read(root.join("images/cover.png")).unwrap(),
            PNG_1X1,
            "保存链不得改写项目源图片"
        );
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(image_media::edit_media_dir(baseline));
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003, BR-WS-PERSIST-001
    // 代理多图片操作的最终 LogicalState 必须经真实纯 Rust OOXML 保存重开；转换失败发生在原子写盘前。
    #[test]
    fn agent_image_operation_batch_saves_reopens_and_failed_conversion_keeps_original() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("binder_agent_image_e2e_{unique}"));
        let media_dir = root.join("edit");
        std::fs::create_dir_all(media_dir.join("media")).expect("创建编辑媒体目录");
        std::fs::write(media_dir.join("media/first.png"), PNG_1X1).expect("写入第一张图片");
        let mut second_png = PNG_1X1.to_vec();
        second_png.push(0);
        std::fs::write(media_dir.join("media/second.png"), &second_png).expect("写入第二张图片");
        std::fs::write(media_dir.join("media/deleted.png"), PNG_1X1).expect("写入待删除图片资源");

        let target = root.join("current.draft.docx");
        let original = html_to_docx("<p>原始文档</p>", None).expect("生成原始 DOCX");
        crate::workspace::save::save_atomic(&target, &original).expect("写入原始 DOCX");

        // 模拟 Editor 已完成：第二张图上移并右对齐、第一张图缩放并居中、第三张图删除。
        let edited_html = r#"<p>前段</p><p style="text-align:right"><img src="media/second.png" alt="第二张图" width="240"></p><p>中段</p><p style="text-align:center"><img src="media/first.png" alt="第一张图" width="120"></p><p>后段</p>"#;
        let edited = html_to_docx(edited_html, Some(&media_dir)).expect("组合图片操作 HTML→DOCX");
        crate::workspace::save::save_atomic(&target, &edited).expect("原子保存组合图片结果");
        let saved_bytes = std::fs::read(&target).expect("读取已保存 DOCX");
        let reopened = docx_to_edit_html(&target, &root.join("reopen")).expect("重开组合图片 DOCX");

        let before = reopened.html.find("前段").expect("前段");
        let second = reopened.html.find("第二张图").expect("第二张图");
        let middle = reopened.html.find("中段").expect("中段");
        let first = reopened.html.find("第一张图").expect("第一张图");
        let after = reopened.html.find("后段").expect("后段");
        assert!(
            before < second && second < middle && middle < first && first < after,
            "移动后的图片与正文顺序必须保存重开一致"
        );
        assert!(!reopened.html.contains("待删除图片"));
        assert!(
            reopened.html.contains("width:2.5in") && reopened.html.contains("width:1.25in"),
            "240px 与 120px 图片宽度必须保存为等价物理尺寸"
        );
        assert!(
            reopened.html.contains("text-align: right")
                || reopened.html.contains("text-align:right"),
            "第二张图右对齐必须恢复"
        );
        assert!(
            reopened.html.contains("text-align: center")
                || reopened.html.contains("text-align:center"),
            "第一张图居中必须恢复"
        );
        assert_eq!(reopened.style_report.image_recovery.detected_images, 2);
        assert_eq!(reopened.style_report.image_recovery.restored_images, 2);
        assert_eq!(reopened.style_report.image_recovery.unrecovered_images, 0);
        assert_eq!(
            std::fs::read(media_dir.join("media/first.png")).unwrap(),
            PNG_1X1,
            "保存不得改写媒体源"
        );
        assert_eq!(
            std::fs::read(media_dir.join("media/second.png")).unwrap(),
            second_png,
            "保存不得改写媒体源"
        );

        let conversion_error = html_to_docx(
            r#"<p><img src="media/missing.png" alt="缺失图片"></p>"#,
            Some(&media_dir),
        )
        .expect_err("缺失资源必须在原子写盘前阻断");
        assert_eq!(conversion_error.code, "DOC_IMAGE_RESOURCE_MISSING");
        assert_eq!(
            std::fs::read(&target).unwrap(),
            saved_bytes,
            "转换失败不得覆盖当前 DOCX"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn missing_image_resource_is_an_explicit_conversion_error() {
        let dir = std::env::temp_dir().join(format!("binder_missing_image_{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("创建空媒体目录");
        let error = html_to_docx(
            r#"<p><img src="media/missing.png" alt="不可静默丢失"></p>"#,
            Some(&dir),
        )
        .expect_err("缺失图片必须失败");
        assert_eq!(error.code, "DOC_IMAGE_RESOURCE_MISSING");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn output_image_count_drop_is_rejected() {
        let image_less = html_to_docx("<p>只有文字</p>", None).expect("生成无图 DOCX");
        let error = image_media::verify_docx_images(
            r#"<p><img src="data:image/png;base64,AAAA"></p>"#,
            &image_less,
            None,
        )
        .expect_err("图片数量下降必须失败");
        assert_eq!(error.code, "DOC_IMAGE_ROUNDTRIP_LOSS");
    }

    #[test]
    fn output_image_media_order_and_extent_mismatch_are_rejected() {
        let root = std::env::temp_dir().join(format!("binder_image_verify_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("media")).unwrap();
        std::fs::write(root.join("media/first.png"), PNG_1X1).unwrap();
        let mut second = PNG_1X1.to_vec();
        second.push(0);
        std::fs::write(root.join("media/second.png"), &second).unwrap();
        let html = r#"<p><img src="media/first.png" width="120"></p><p><img src="media/second.png" width="160"></p>"#;
        let docx = html_to_docx(html, Some(&root)).expect("生成双图 DOCX");

        let swapped = r#"<p><img src="media/second.png" width="120"></p><p><img src="media/first.png" width="160"></p>"#;
        assert_eq!(
            image_media::verify_docx_images(swapped, &docx, Some(&root))
                .unwrap_err()
                .code,
            "DOC_IMAGE_ROUNDTRIP_LOSS"
        );
        let wrong_width = html.replace(r#"width="120""#, r#"width="200""#);
        assert_eq!(
            image_media::verify_docx_images(&wrong_width, &docx, Some(&root))
                .unwrap_err()
                .code,
            "DOC_IMAGE_ROUNDTRIP_LOSS"
        );
        std::fs::write(root.join("media/first.png"), &second).unwrap();
        assert_eq!(
            image_media::verify_docx_images(html, &docx, Some(&root))
                .unwrap_err()
                .code,
            "DOC_IMAGE_ROUNDTRIP_LOSS"
        );
        let _ = std::fs::remove_dir_all(root);
    }
}
