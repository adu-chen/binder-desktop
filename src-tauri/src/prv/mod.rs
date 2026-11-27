//! PI-BE-08 · PRV 预览（PRV-VIEW / BR-PRV-DATA-002）
//!
//! 承接 A-PRV-I-P-01 §2 `prv.preview` 与 A-PRV-M-T-01（管线归属决策、只读硬边界）：
//! 原生 DOCX / PPTX / XLSX / PDF / 媒体在前端原生或系统解码展示；旧版二进制格式声明不支持并引导本地打开；
//! 导出 PDF 收敛至原生「打印」，格式互转由纯 Rust 原生 OOXML 引擎承担 md/txt ↔ docx。

use crate::doc::edit_chain::{
    docx_to_html, docx_to_markdown, extract_plain_text, html_to_docx, markdown_to_docx,
};
use crate::ipc::IpcError;

/// Tauri command 适配层。
pub mod routes;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn io_error(context: &str, e: std::io::Error) -> IpcError {
    IpcError::new("PRV_IO_ERROR", &format!("{context}: {e}"), true, false)
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001
 * type:     IO
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=docAbsolutePathAndExt | out=previewPdfPath(readOnlyNativePdfOrUnsupportedRejected)
 */
/// 预览管线归属编排（BR-PRV-DATA-002）：原生 PDF 直接返回路径供 asset scope 授权；
/// 已剥离 LibreOffice，不再支持 office→PDF 中转；不支持格式 → 明确错误（PRV_UNSUPPORTED，不静默空白）。
/// 只读硬边界——本模块不产生编辑入口（A-PRV-M-T-01）。调用方负责 asset 授权。
pub fn render_preview(abs_path: &Path, ext: &str) -> Result<PathBuf, IpcError> {
    if ext.eq_ignore_ascii_case("pdf") {
        if !abs_path.is_file() {
            return Err(IpcError::new(
                "PRV_NOT_FOUND",
                "PDF 文件不存在",
                false,
                false,
            ));
        }
        return Ok(abs_path.to_path_buf());
    }
    Err(IpcError::new(
        "PRV_UNSUPPORTED",
        &format!("不支持内置转换预览的格式: {ext}（原生 .docx/.pptx/.xlsx 请走原生预览，旧版二进制 .doc/.ppt 请使用「本地打开」）"),
        false,
        false,
    ))
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-002-IO-PRV-PRV-VIEW-002
 * type:     IO
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=sourceAndTargetFormatAndDest | out=exportedFile(withinWorkspaceOrUnsupportedRejected)
 */
/// 导出管线归属编排（BR-PRV-DATA-002）：md/txt→docx（纯 Rust）、docx→md（纯 Rust）；
/// PDF 导出已全面收敛至原生预览与编辑器的「打印」功能（window.print / 存储为 PDF），不再依赖 LibreOffice。
/// 转换运行时归 DOC，本模块只做格式编排 + 落点写入（落点守界由调用方 resolve_in_workspace 保证，
/// X-FORBID-004）。不支持的源→目标组合明确拒绝（不静默产出空文件）。
fn temp_work_dir() -> Result<PathBuf, IpcError> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "binder_prv_convert_{}_{}",
        std::process::id(),
        stamp
    ));
    std::fs::create_dir_all(&dir).map_err(|e| io_error("创建转换工作目录失败", e))?;
    Ok(dir)
}

fn read_text_source(abs_src: &Path) -> Result<String, IpcError> {
    std::fs::read_to_string(abs_src).map_err(|e| io_error("读源文本失败", e))
}

fn html_body_fragment(html: &str) -> String {
    // 独立 .html 可能带 doctype/head/title；DOCX 转换器只接受正文片段。
    let lower = html.to_ascii_lowercase();
    if let Some(body_start) = lower.find("<body") {
        if let Some(open_end_rel) = html[body_start..].find('>') {
            let open_end = body_start + open_end_rel + 1;
            let close = lower[open_end..].find("</body>").map(|i| open_end + i).unwrap_or(html.len());
            return html[open_end..close].to_string();
        }
    }
    html.to_string()
}

fn source_to_docx(abs_src: &Path, src: &str) -> Result<Vec<u8>, IpcError> {
    match src {
        "docx" => std::fs::read(abs_src).map_err(|e| io_error("读源 DOCX 失败", e)),
        "html" | "htm" => {
            let html = read_text_source(abs_src)?;
            html_to_docx(&html_body_fragment(&html), None)
        }
        "md" | "markdown" | "txt" => {
            let text = read_text_source(abs_src)?;
            markdown_to_docx(&text)
        }
        _ => Err(IpcError::new(
            "PRV_EXPORT_UNSUPPORTED",
            &format!("不支持的源格式: {src}"),
            false,
            false,
        )),
    }
}

fn docx_bytes_to_html(bytes: &[u8], work: &Path) -> Result<String, IpcError> {
    let docx_path = work.join("convert.docx");
    std::fs::write(&docx_path, bytes).map_err(|e| io_error("写临时 DOCX 失败", e))?;
    docx_to_html(&docx_path, &work.join("media"))
}

fn export_inner(
    abs_src: &Path,
    src: &str,
    target_format: &str,
    abs_dest: &Path,
    work: &Path,
) -> Result<(), IpcError> {
    let write_err = |e: std::io::Error| io_error("写导出失败", e);
    let src_docx: Option<Vec<u8>> = match target_format {
        "docx" if src == "docx" => Some(std::fs::read(abs_src).map_err(|e| io_error("读源 DOCX 失败", e))?),
        _ => None,
    };
    match target_format {
        "docx" => {
            let bytes = match src_docx {
                Some(bytes) => bytes,
                None => source_to_docx(abs_src, src)?,
            };
            std::fs::write(abs_dest, bytes).map_err(write_err)?;
        }
        "md" => {
            if src == "md" || src == "markdown" || src == "txt" {
                let text = read_text_source(abs_src)?;
                std::fs::write(abs_dest, text).map_err(write_err)?;
            } else {
                let bytes = source_to_docx(abs_src, src)?;
                let md = docx_to_markdown(&bytes)?;
                std::fs::write(abs_dest, md).map_err(write_err)?;
            }
        }
        "html" => {
            if src == "html" || src == "htm" {
                let html = read_text_source(abs_src)?;
                std::fs::write(abs_dest, html).map_err(write_err)?;
            } else {
                let html = if src == "docx" {
                    docx_to_html(abs_src, &work.join("source_media"))?
                } else {
                    let bytes = source_to_docx(abs_src, src)?;
                    docx_bytes_to_html(&bytes, work)?
                };
                std::fs::write(abs_dest, html).map_err(write_err)?;
            }
        }
        "txt" => {
            if src == "txt" {
                let text = read_text_source(abs_src)?;
                std::fs::write(abs_dest, text).map_err(write_err)?;
            } else {
                let bytes = source_to_docx(abs_src, src)?;
                let docx_path = work.join("plain.docx");
                std::fs::write(&docx_path, bytes).map_err(|e| io_error("写临时 DOCX 失败", e))?;
                let text = extract_plain_text(&docx_path)?;
                std::fs::write(abs_dest, text).map_err(write_err)?;
            }
        }
        _ => {
            return Err(IpcError::new(
                "PRV_EXPORT_UNSUPPORTED",
                &format!("不支持的导出组合: {src} → {target_format}（PDF 由系统打印输出，旧版二进制格式不支持直接导出）"),
                false,
                false,
            ))
        }
    }
    Ok(())
}

/// 导出编排：DOCX/HTML/Markdown/TXT 以 DOCX 为保真中介互转；PDF 走系统打印。
/// 纯 Rust 转换；临时目录仅承载转换中间文件，结束时清理。
pub fn export(
    abs_src: &Path,
    src_ext: &str,
    target_format: &str,
    abs_dest: &Path,
) -> Result<(), IpcError> {
    let src = src_ext.to_ascii_lowercase();
    if !matches!(src.as_str(), "docx" | "html" | "htm" | "md" | "markdown" | "txt") {
        return Err(IpcError::new(
            "PRV_EXPORT_UNSUPPORTED",
            &format!("不支持的源格式: {src}"),
            false,
            false,
        ));
    }
    if !matches!(target_format, "docx" | "html" | "md" | "txt") {
        return Err(IpcError::new(
            "PRV_EXPORT_UNSUPPORTED",
            &format!("不支持的导出组合: {src} → {target_format}（PDF 由系统打印输出）"),
            false,
            false,
        ));
    }
    if target_format == src || (src == "htm" && target_format == "html") || (src == "markdown" && target_format == "md") {
        let bytes = std::fs::read(abs_src).map_err(|e| io_error("读源失败", e))?;
        std::fs::write(abs_dest, bytes).map_err(|e| io_error("写导出失败", e))?;
        return Ok(());
    }
    let work = temp_work_dir()?;
    let result = export_inner(abs_src, &src, target_format, abs_dest, &work);
    let _ = std::fs::remove_dir_all(&work);
    result
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-002-IO-PRV-PRV-VIEW-003
 * type:     IO
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=workspaceFileAbsolutePath | out=systemDefaultAppOpened(readOnlyNoWriteback)
 */
/// 本地打开（BR-PRV-DATA-002 只读边界）：以系统默认应用打开 workspace 内文件（macOS `open`），
/// 只读查看不写回；落点守界由调用方 resolve_in_workspace 保证（X-FORBID-004）。打开失败回明确错误。
pub fn open_external(abs_path: &Path) -> Result<(), IpcError> {
    if !abs_path.is_file() {
        return Err(IpcError::new("PRV_NOT_FOUND", "文件不存在", false, false));
    }
    std::process::Command::new("open")
        .arg(abs_path)
        .status()
        .map_err(|e| IpcError::new("PRV_OPEN_FAILED", &format!("打开失败: {e}"), true, false))?;
    Ok(())
}

/// 外部超链接跳转：仅允许 http/https/mailto 协议，交系统默认浏览器/邮件客户端打开。
pub fn open_url(url: &str) -> Result<(), IpcError> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let allowed = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:");
    if !allowed || trimmed.chars().any(|c| c.is_control()) {
        return Err(IpcError::new(
            "PRV_INVALID_URL",
            "仅支持打开 http://、https:// 或 mailto: 链接",
            false,
            false,
        ));
    }
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(trimmed).status();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("cmd")
        .args(["/C", "start", "", trimmed])
        .status();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = std::process::Command::new("xdg-open").arg(trimmed).status();

    status.map_err(|e| IpcError::new("PRV_OPEN_URL_FAILED", &format!("打开链接失败: {e}"), true, false))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-PRV-DATA-002
    // 预览管线归属：非 PDF 格式回明确 PRV_UNSUPPORTED，不调用外部重型进程；不存在的 PDF 报错。
    #[test]
    fn render_preview_rejects_unsupported_formats() {
        let dir = std::env::temp_dir().join(format!("binder_prv_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let doc_file = dir.join("legacy.doc");
        std::fs::write(&doc_file, b"legacy").unwrap();
        let err = render_preview(&doc_file, "doc").unwrap_err();
        assert_eq!(err.code, "PRV_UNSUPPORTED");

        let ppt_file = dir.join("legacy.ppt");
        std::fs::write(&ppt_file, b"legacy").unwrap();
        let err = render_preview(&ppt_file, "ppt").unwrap_err();
        assert_eq!(err.code, "PRV_UNSUPPORTED");

        let missing_pdf = dir.join("nonexistent.pdf");
        let err = render_preview(&missing_pdf, "pdf").unwrap_err();
        assert_eq!(err.code, "PRV_NOT_FOUND");

        let valid_pdf = dir.join("sample.pdf");
        std::fs::write(&valid_pdf, b"%PDF-1.4").unwrap();
        let path = render_preview(&valid_pdf, "pdf").unwrap();
        assert_eq!(path, valid_pdf);

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-PRV-DATA-002
    // 导出管线归属：仅支持 md/txt ↔ docx，PDF 导出与旧版二进制导出明确拒绝。
    #[test]
    fn export_pipeline_format_matrix() {
        let dir = std::env::temp_dir().join(format!("binder_prv_export_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let md_src = dir.join("source.md");
        std::fs::write(&md_src, "# Title\n\nBody content").unwrap();
        let docx_dest = dir.join("out.docx");
        export(&md_src, "md", "docx", &docx_dest).expect("md → docx 必须成功");
        assert!(docx_dest.is_file());

        let md_dest = dir.join("out.md");
        export(&docx_dest, "docx", "md", &md_dest).expect("docx → md 必须成功");
        assert!(md_dest.is_file());

        // DOCX/HTML 双向及 TXT 投影
        let html_src = dir.join("source.html");
        std::fs::write(
            &html_src,
            "<!doctype html><html><head><title>Doc</title></head><body><h1>Title</h1><p>Body content</p><ul><li>One</li><li>Two</li></ul></body></html>",
        )
        .unwrap();
        let html_docx = dir.join("from_html.docx");
        export(&html_src, "html", "docx", &html_docx).expect("html → docx 必须成功");
        assert!(html_docx.is_file());
        let docx_html = dir.join("from_docx.html");
        export(&html_docx, "docx", "html", &docx_html).expect("docx → html 必须成功");
        assert!(docx_html.is_file());
        let html_md = dir.join("from_html.md");
        export(&html_src, "html", "md", &html_md).expect("html → md 必须成功");
        assert!(html_md.is_file());
        let html_md_text = std::fs::read_to_string(&html_md).unwrap();
        assert!(html_md_text.contains("# Title"), "HTML -> Markdown 保留标题: {html_md_text}");
        assert!(html_md_text.contains("- One"), "HTML -> Markdown 保留列表: {html_md_text}");
        let html_txt = dir.join("from_html.txt");
        export(&html_src, "html", "txt", &html_txt).expect("html → txt 必须成功");
        assert!(html_txt.is_file());
        let html_txt_text = std::fs::read_to_string(&html_txt).unwrap();
        assert!(html_txt_text.contains("Title") && html_txt_text.contains("One"));
        let txt_html = dir.join("from_txt.html");
        export(&html_txt, "txt", "html", &txt_html).expect("txt → html 必须成功");
        assert!(txt_html.is_file());

        // 补齐互转矩阵的其余目标，避免只验证“能生成文件”而漏掉组合
        let md_html = dir.join("from_md.html");
        export(&md_src, "md", "html", &md_html).expect("md → html 必须成功");
        assert!(md_html.is_file());
        let md_txt = dir.join("from_md.txt");
        export(&md_src, "md", "txt", &md_txt).expect("md → txt 必须成功");
        assert!(md_txt.is_file());
        let txt_docx = dir.join("from_txt.docx");
        export(&html_txt, "txt", "docx", &txt_docx).expect("txt → docx 必须成功");
        assert!(txt_docx.is_file());
        let txt_md = dir.join("from_txt.md");
        export(&html_txt, "txt", "md", &txt_md).expect("txt → md 必须成功");
        assert!(txt_md.is_file());
        let docx_txt = dir.join("from_docx.txt");
        export(&html_docx, "docx", "txt", &docx_txt).expect("docx → txt 必须成功");
        assert!(docx_txt.is_file());

        // PDF 导出已收敛至打印，明确拒绝
        let pdf_dest = dir.join("out.pdf");
        let err = export(&docx_dest, "docx", "pdf", &pdf_dest).unwrap_err();
        assert_eq!(err.code, "PRV_EXPORT_UNSUPPORTED");

        // 旧版二进制 doc 不支持导出
        let legacy_doc = dir.join("legacy.doc");
        std::fs::write(&legacy_doc, b"doc-bytes").unwrap();
        let err = export(&legacy_doc, "doc", "md", &md_dest).unwrap_err();
        assert_eq!(err.code, "PRV_EXPORT_UNSUPPORTED");

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-PRV-DATA-002
    // 本地打开：不存在的文件必须明确报错（不静默成功）。
    #[test]
    fn open_external_missing_file_errors() {
        let missing = std::path::Path::new("/nonexistent/binder-open-external.docx");
        let err = open_external(missing).unwrap_err();
        assert_eq!(err.code, "PRV_NOT_FOUND");
    }
}
