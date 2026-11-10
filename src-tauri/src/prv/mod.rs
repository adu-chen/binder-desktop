//! PI-BE-08 · PRV 预览（PRV-VIEW / BR-PRV-DATA-002）
//!
//! 承接 A-PRV-I-P-01 §2 `prv.preview` 与 A-PRV-M-T-01（管线归属决策、只读硬边界）：
//! 原生 DOCX / PPTX / XLSX / PDF / 媒体在前端原生或系统解码展示；旧版二进制格式声明不支持并引导本地打开；
//! 导出 PDF 收敛至原生「打印」，格式互转由纯 Rust 原生 OOXML 引擎承担 md/txt ↔ docx。

use crate::doc::edit_chain::{docx_to_markdown, markdown_to_docx};
use crate::ipc::IpcError;

/// Tauri command 适配层。
pub mod routes;
use std::path::{Path, PathBuf};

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
pub fn export(
    abs_src: &Path,
    src_ext: &str,
    target_format: &str,
    abs_dest: &Path,
) -> Result<(), IpcError> {
    let read_err = |e: std::io::Error| io_error("读源失败", e);
    let write_err = |e: std::io::Error| io_error("写导出失败", e);
    let src = src_ext.to_ascii_lowercase();
    match target_format {
        // 文本（md/txt）→ docx
        "docx" if matches!(src.as_str(), "md" | "markdown" | "txt") => {
            let md = std::fs::read_to_string(abs_src).map_err(read_err)?;
            let bytes = markdown_to_docx(&md)?;
            std::fs::write(abs_dest, bytes).map_err(write_err)?;
        }
        // docx → markdown（仅原生 docx，旧版二进制 doc 不支持）
        "md" if src == "docx" => {
            let docx = std::fs::read(abs_src).map_err(read_err)?;
            let md = docx_to_markdown(&docx)?;
            std::fs::write(abs_dest, md).map_err(write_err)?;
        }
        _ => {
            return Err(IpcError::new(
                "PRV_EXPORT_UNSUPPORTED",
                &format!("不支持的导出组合: {src} → {target_format}（PDF 导出已收敛至原生预览/编辑「打印」功能，旧版二进制格式不支持直接导出）"),
                false,
                false,
            ))
        }
    }
    Ok(())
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
