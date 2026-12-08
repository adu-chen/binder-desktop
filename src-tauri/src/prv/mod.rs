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
// 与 `export_book` 的 pub(crate) 签名保持一致：EPUB 类型/打包器在 crate 内可按路径访问，
// 避免私有模块导致参数/返回值有效可见性低于函数本身。
pub(crate) mod epub;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn io_error(context: &str, e: std::io::Error) -> IpcError {
    IpcError::new("PRV_IO_ERROR", &format!("{context}: {e}"), true, false)
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-DATA-PRV-PRV-VIEW-007
 * type:     DATA
 * chain:    PRV-VIEW
 * rules:    BR-SYS-DATA-012
 * boundary: in=StaticBackendFormatDeclaration | out=BackendFormatCapabilityTable | does_not=route_frontend_host_or_parse_document
 */
/// 格式能力单一真源的 Rust 对等表（BR-SYS-DATA-012）。
///
/// 前端 `src/types/fileFormats.ts` 决定 UI 打开表面与宿主；本表只承担**后端直出与转换判定**：
/// `prv.preview` 的可直出格式、`prv.export` 的源/目标格式、以及「本地打开」时的浏览器可预览判定。
/// 新增格式必须同时更新两侧表并各自补测试；未登记扩展名一律判定为 false/不支持（失败关闭）。
pub(crate) struct BackendFormatCapability {
    /// 小写扩展名，不含点。
    pub ext: &'static str,
    /// 可由系统浏览器直接打开预览（`prv.open_external` 路由）。
    pub browser_openable: bool,
    /// `prv.preview` 可直接直出（当前仅原生 PDF）。
    pub native_preview: bool,
    /// `prv.export` 可作为源格式。
    pub export_source: bool,
    /// `prv.export` 可作为目标格式。
    pub export_target: bool,
}

pub(crate) const BACKEND_FORMAT_CAPABILITIES: &[BackendFormatCapability] = &[
    // 文档/网页互转（prv.export 白名单）
    BackendFormatCapability { ext: "docx", browser_openable: false, native_preview: false, export_source: true, export_target: true },
    BackendFormatCapability { ext: "epub", browser_openable: false, native_preview: false, export_source: false, export_target: true },
    BackendFormatCapability { ext: "html", browser_openable: true, native_preview: false, export_source: true, export_target: true },
    BackendFormatCapability { ext: "htm", browser_openable: true, native_preview: false, export_source: true, export_target: false },
    BackendFormatCapability { ext: "xhtml", browser_openable: true, native_preview: false, export_source: false, export_target: false },
    BackendFormatCapability { ext: "md", browser_openable: false, native_preview: false, export_source: true, export_target: true },
    BackendFormatCapability { ext: "markdown", browser_openable: false, native_preview: false, export_source: true, export_target: false },
    BackendFormatCapability { ext: "txt", browser_openable: false, native_preview: false, export_source: true, export_target: true },
    // 直出与媒体
    BackendFormatCapability { ext: "pdf", browser_openable: true, native_preview: true, export_source: false, export_target: false },
    BackendFormatCapability { ext: "svg", browser_openable: true, native_preview: false, export_source: false, export_target: false },
    BackendFormatCapability { ext: "png", browser_openable: true, native_preview: false, export_source: false, export_target: false },
    BackendFormatCapability { ext: "jpg", browser_openable: true, native_preview: false, export_source: false, export_target: false },
    BackendFormatCapability { ext: "jpeg", browser_openable: true, native_preview: false, export_source: false, export_target: false },
    BackendFormatCapability { ext: "gif", browser_openable: true, native_preview: false, export_source: false, export_target: false },
    BackendFormatCapability { ext: "webp", browser_openable: true, native_preview: false, export_source: false, export_target: false },
];

fn backend_capability(ext: &str) -> Option<&'static BackendFormatCapability> {
    BACKEND_FORMAT_CAPABILITIES
        .iter()
        .find(|capability| capability.ext.eq_ignore_ascii_case(ext))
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
    if backend_capability(ext).is_some_and(|capability| capability.native_preview) {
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

fn base64_encode_bytes(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((data.len() + 2) / 3) * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 0x3F) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 0x3F) as usize] as char } else { '=' });
    }
    out
}

fn mime_for_image_ext(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

/// 将 DOCX → HTML 导出过程中解压到临时目录的图片内联为 data URI，避免临时目录销毁后 HTML 图片裂图（BUG-EXPORT-1）。
fn inline_exported_media_images(html: &str, media_dir: &Path) -> String {
    let entries = match std::fs::read_dir(media_dir) {
        Ok(rd) => rd,
        Err(_) => return html.to_string(),
    };
    let mut out = html.to_string();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(fname) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let mime = mime_for_image_ext(&path);
        let data_uri = format!("data:{mime};base64,{}", base64_encode_bytes(&bytes));
        let abs_str = path.to_string_lossy().to_string();
        let file_uri = format!("file://{abs_str}");
        let rel_media = format!("media/{fname}");
        let rel_source_media = format!("source_media/{fname}");
        for candidate in [&file_uri, &abs_str, &rel_media, &rel_source_media] {
            if out.contains(candidate.as_str()) {
                out = out.replace(candidate.as_str(), &data_uri);
            }
        }
    }
    out
}

fn docx_bytes_to_html(bytes: &[u8], work: &Path) -> Result<String, IpcError> {
    let docx_path = work.join("convert.docx");
    std::fs::write(&docx_path, bytes).map_err(|e| io_error("写临时 DOCX 失败", e))?;
    let media_dir = work.join("media");
    let raw = docx_to_html(&docx_path, &media_dir)?;
    Ok(inline_exported_media_images(&raw, &media_dir))
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-005-RB-PRV-PRV-VIEW-011
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=SourceFileAndExtAndWorkDir | out=ChapterHtmlWithMediaDir | delegate=doc::edit_chain
 */
/// 单章源 → 编辑器 HTML + 媒体目录（多章节打包与单源 EPUB 共用）。
fn build_chapter_source(
    abs_src: &Path,
    src: &str,
    work: &Path,
) -> Result<epub::ChapterSource, IpcError> {
    std::fs::create_dir_all(work).map_err(|e| io_error("创建 EPUB 工作目录失败", e))?;
    let bytes = if src == "docx" {
        std::fs::read(abs_src).map_err(|e| io_error("读源 DOCX 失败", e))?
    } else {
        source_to_docx(abs_src, src)?
    };
    let docx_path = work.join("source.docx");
    std::fs::write(&docx_path, bytes).map_err(|e| io_error("写临时 DOCX 失败", e))?;
    let media_dir = work.join("media");
    let html = docx_to_html(&docx_path, &media_dir)?;
    let fallback = abs_src
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("章节")
        .to_string();
    Ok(epub::ChapterSource {
        fallback_title: fallback,
        html,
        media_dir,
    })
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-005-RB-PRV-PRV-VIEW-012
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=OrderedSourceFilesMetaAndCover | out=BookSummary(atomicEpubInWorkspace) | delegate=epub::write_book
 */
/// 多章节 EPUB 导出编排（无全局状态）：逐章转 HTML 后交给纯打包器。
pub(crate) fn export_book(
    abs_dest: &Path,
    meta: epub::BookMeta,
    chapters: &[(std::path::PathBuf, String)],
    cover: Option<epub::CoverImage>,
) -> Result<epub::BookSummary, IpcError> {
    if chapters.is_empty() {
        return Err(IpcError::new(
            "PRV_EPUB_NO_CHAPTERS",
            "EPUB 至少需要一个章节",
            false,
            false,
        ));
    }
    let work = temp_work_dir()?;
    let mut sources = Vec::with_capacity(chapters.len());
    let result = (|| -> Result<epub::BookSummary, IpcError> {
        for (index, (path, ext)) in chapters.iter().enumerate() {
            let dir = work.join(format!("chapter_{index:03}"));
            let mut source = build_chapter_source(path, ext, &dir)?;
            if meta.title.trim().is_empty() && index == 0 {
                source.fallback_title = source.fallback_title.clone();
            }
            sources.push(source);
        }
        epub::write_book(abs_dest, &meta, &sources, cover.as_ref())
    })();
    let _ = std::fs::remove_dir_all(&work);
    result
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
                    let media_dir = work.join("source_media");
                    let raw = docx_to_html(abs_src, &media_dir)?;
                    inline_exported_media_images(&raw, &media_dir)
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
        "epub" => {
            let chapter = build_chapter_source(abs_src, src, &work.join("epub-chapter"))?;
            let meta = epub::BookMeta {
                title: chapter.fallback_title.clone(),
                author: None,
                language: "zh".into(),
            };
            epub::write_book(abs_dest, &meta, &[chapter], None)?;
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
    if !backend_capability(&src).is_some_and(|capability| capability.export_source) {
        return Err(IpcError::new(
            "PRV_EXPORT_UNSUPPORTED",
            &format!("不支持的源格式: {src}"),
            false,
            false,
        ));
    }
    if !backend_capability(target_format).is_some_and(|capability| capability.export_target) {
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

/// 本地打开结果：`office`（Word/WPS 等办公工具）、`browser`（浏览器）、`app`（指定应用）、`system`（系统默认应用）、`reveal`（打开文件路径）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenExternalOutcome {
    pub mode: &'static str,
    pub app: Option<&'static str>,
}

/// 外部打开目标策略（向后兼容：未传时默认为 Auto）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenExternalTarget<'a> {
    Auto,
    Default,
    Browser,
    Reveal,
    App(&'a str),
}

/// 本机已安装候选应用描述（供「审阅 → 打开方式」动态展示，只返回已安装项）。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct OpenAppCandidate {
    pub id: &'static str,
    pub label: &'static str,
    pub kind: &'static str,
}

/// 判断扩展名是否支持浏览器直接预览打开（DOCX/PPTX/XLSX 等非网页二进制明确不支持）。
pub fn is_browser_openable_ext(ext_lower: &str) -> bool {
    backend_capability(ext_lower).is_some_and(|capability| capability.browser_openable)
}

fn office_app_candidates(ext_lower: &str) -> &'static [(&'static str, &'static str)] {
    match ext_lower {
        "doc" | "docx" => &[
            ("Microsoft Word", "Microsoft Word"),
            ("WPS Office", "WPS Office"),
            ("wpsoffice", "WPS Office"),
            ("Pages", "Pages"),
            ("LibreOffice", "LibreOffice"),
        ],
        "xls" | "xlsx" => &[
            ("Microsoft Excel", "Microsoft Excel"),
            ("WPS Office", "WPS Office"),
            ("wpsoffice", "WPS Office"),
            ("Numbers", "Numbers"),
            ("LibreOffice", "LibreOffice"),
        ],
        "ppt" | "pptx" => &[
            ("Microsoft PowerPoint", "Microsoft PowerPoint"),
            ("WPS Office", "WPS Office"),
            ("wpsoffice", "WPS Office"),
            ("Keynote", "Keynote"),
            ("LibreOffice", "LibreOffice"),
        ],
        _ => &[],
    }
}

const BROWSER_APP_CANDIDATES: &[(&str, &str)] = &[
    ("Google Chrome", "Google Chrome"),
    ("Safari", "Safari"),
    ("Microsoft Edge", "Microsoft Edge"),
    ("Arc", "Arc"),
    ("Firefox", "Firefox"),
];

const TEXT_EDITOR_APP_CANDIDATES: &[(&str, &str)] = &[
    ("Visual Studio Code", "VS Code"),
    ("Cursor", "Cursor"),
    ("Typora", "Typora"),
    ("TextEdit", "文本编辑"),
];

fn lookup_allowed_app(app_id: &str) -> Option<(&'static str, &'static str, &'static str)> {
    for &(id, label) in &[
        ("Microsoft Word", "Microsoft Word"),
        ("Microsoft PowerPoint", "Microsoft PowerPoint"),
        ("Microsoft Excel", "Microsoft Excel"),
        ("WPS Office", "WPS Office"),
        ("wpsoffice", "WPS Office"),
        ("Pages", "Pages"),
        ("Keynote", "Keynote"),
        ("Numbers", "Numbers"),
        ("LibreOffice", "LibreOffice"),
    ] {
        if id == app_id {
            return Some((id, label, "office"));
        }
    }
    for &(id, label) in BROWSER_APP_CANDIDATES {
        if id == app_id {
            return Some((id, label, "browser"));
        }
    }
    for &(id, label) in TEXT_EDITOR_APP_CANDIDATES {
        if id == app_id {
            return Some((id, label, "editor"));
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn macos_app_installed(app_name: &str) -> bool {
    std::process::Command::new("open")
        .args(["-Ra", app_name])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn try_open_macos_app(abs_path: &Path, app_name: &str) -> bool {
    if !macos_app_installed(app_name) {
        return false;
    }
    std::process::Command::new("open")
        .arg("-a")
        .arg(app_name)
        .arg(abs_path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// 探测本机可用于打开该文件的已安装应用（只读探测，不修改磁盘）。
pub fn list_open_apps(abs_path: &Path) -> Result<Vec<OpenAppCandidate>, IpcError> {
    if !abs_path.is_file() {
        return Err(IpcError::new("PRV_NOT_FOUND", "文件不存在", false, false));
    }
    let ext_lower = abs_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut out: Vec<OpenAppCandidate> = Vec::new();
    let mut seen_labels: Vec<&'static str> = Vec::new();

    #[cfg(target_os = "macos")]
    {
        let mut push_if_installed = |id: &'static str, label: &'static str, kind: &'static str| {
            if seen_labels.contains(&label) {
                return;
            }
            if macos_app_installed(id) {
                seen_labels.push(label);
                out.push(OpenAppCandidate { id, label, kind });
            }
        };

        for &(id, label) in office_app_candidates(&ext_lower) {
            push_if_installed(id, label, "office");
        }
        if is_browser_openable_ext(&ext_lower) {
            for &(id, label) in BROWSER_APP_CANDIDATES {
                push_if_installed(id, label, "browser");
            }
        }
        if matches!(
            ext_lower.as_str(),
            "md" | "markdown" | "txt" | "html" | "htm" | "css" | "js" | "ts" | "json" | "xml" | "csv" | "svg"
        ) {
            for &(id, label) in TEXT_EDITOR_APP_CANDIDATES {
                push_if_installed(id, label, "editor");
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (&ext_lower, &mut seen_labels);
    }

    Ok(out)
}

#[cfg(target_os = "macos")]
fn reveal_in_file_manager(abs_path: &Path) -> Result<(), IpcError> {
    let status = std::process::Command::new("open")
        .arg("-R")
        .arg(abs_path)
        .status()
        .map_err(|e| IpcError::new("PRV_OPEN_FAILED", &format!("打开文件位置失败: {e}"), true, false))?;
    if !status.success() {
        return Err(IpcError::new("PRV_OPEN_FAILED", "打开文件位置失败", true, false));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn reveal_in_file_manager(abs_path: &Path) -> Result<(), IpcError> {
    std::process::Command::new("explorer")
        .arg(format!("/select,{}", abs_path.display()))
        .status()
        .map_err(|e| IpcError::new("PRV_OPEN_FAILED", &format!("打开文件位置失败: {e}"), true, false))?;
    Ok(())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn reveal_in_file_manager(abs_path: &Path) -> Result<(), IpcError> {
    let target = abs_path.parent().unwrap_or(abs_path);
    std::process::Command::new("xdg-open")
        .arg(target)
        .status()
        .map_err(|e| IpcError::new("PRV_OPEN_FAILED", &format!("打开文件位置失败: {e}"), true, false))?;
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
/// 本地打开（BR-PRV-DATA-002 只读边界）：
/// - Office 文档优先使用本机 Word / WPS 等办公工具打开；未安装或拉起失败则降级打开文件路径；
/// - 非 Office 文档（宽松模式）使用系统默认应用打开，打不开则降级打开文件路径；
/// - 落点守界由调用方 resolve_in_workspace 保证（X-FORBID-004）。
pub fn open_external(abs_path: &Path) -> Result<OpenExternalOutcome, IpcError> {
    open_external_with_target(abs_path, OpenExternalTarget::Auto)
}

/// 按目标策略外部打开 workspace 内文件（只读边界，X-FORBID-004 守界由调用方保证）。
pub fn open_external_with_target(
    abs_path: &Path,
    target: OpenExternalTarget<'_>,
) -> Result<OpenExternalOutcome, IpcError> {
    if !abs_path.is_file() {
        return Err(IpcError::new("PRV_NOT_FOUND", "文件不存在", false, false));
    }
    let ext_lower = abs_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    match target {
        OpenExternalTarget::Reveal => {
            reveal_in_file_manager(abs_path)?;
            return Ok(OpenExternalOutcome { mode: "reveal", app: None });
        }
        OpenExternalTarget::Browser => {
            if !is_browser_openable_ext(&ext_lower) {
                return Err(IpcError::new(
                    "PRV_BROWSER_UNSUPPORTED",
                    "当前文档格式不支持在浏览器中直接打开",
                    false,
                    false,
                ));
            }
            #[cfg(target_os = "macos")]
            {
                for &(app_name, label) in BROWSER_APP_CANDIDATES {
                    if try_open_macos_app(abs_path, app_name) {
                        return Ok(OpenExternalOutcome { mode: "browser", app: Some(label) });
                    }
                }
                return Err(IpcError::new(
                    "PRV_BROWSER_NOT_FOUND",
                    "未检测到可用的本地浏览器",
                    false,
                    false,
                ));
            }
            #[cfg(not(target_os = "macos"))]
            {
                return open_external_with_target(abs_path, OpenExternalTarget::Default);
            }
        }
        OpenExternalTarget::App(app_id) => {
            let Some((allowed_id, label, kind)) = lookup_allowed_app(app_id) else {
                return Err(IpcError::new(
                    "PRV_UNSUPPORTED_APP",
                    "不支持指定的外部应用程序",
                    false,
                    false,
                ));
            };
            if kind == "browser" && !is_browser_openable_ext(&ext_lower) {
                return Err(IpcError::new(
                    "PRV_BROWSER_UNSUPPORTED",
                    "当前文档格式不支持在浏览器中直接打开",
                    false,
                    false,
                ));
            }
            #[cfg(target_os = "macos")]
            {
                if try_open_macos_app(abs_path, allowed_id) {
                    return Ok(OpenExternalOutcome { mode: "app", app: Some(label) });
                }
                return Err(IpcError::new(
                    "PRV_OPEN_FAILED",
                    &format!("无法使用 {label} 打开当前文件"),
                    true,
                    false,
                ));
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (allowed_id, label);
                return open_external_with_target(abs_path, OpenExternalTarget::Default);
            }
        }
        OpenExternalTarget::Default => {
            #[cfg(target_os = "macos")]
            {
                let opened = std::process::Command::new("open")
                    .arg(abs_path)
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if opened {
                    return Ok(OpenExternalOutcome { mode: "system", app: None });
                }
                reveal_in_file_manager(abs_path)?;
                return Ok(OpenExternalOutcome { mode: "reveal", app: None });
            }
            #[cfg(target_os = "windows")]
            {
                let opened = std::process::Command::new("cmd")
                    .args(["/C", "start", "", &abs_path.to_string_lossy()])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if opened {
                    return Ok(OpenExternalOutcome { mode: "system", app: None });
                }
                reveal_in_file_manager(abs_path)?;
                return Ok(OpenExternalOutcome { mode: "reveal", app: None });
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                let opened = std::process::Command::new("xdg-open")
                    .arg(abs_path)
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if opened {
                    return Ok(OpenExternalOutcome { mode: "system", app: None });
                }
                reveal_in_file_manager(abs_path)?;
                return Ok(OpenExternalOutcome { mode: "reveal", app: None });
            }
        }
        OpenExternalTarget::Auto => {}
    }

    let office_candidates = office_app_candidates(&ext_lower);

    #[cfg(target_os = "macos")]
    {
        if !office_candidates.is_empty() {
            for &(app_name, label) in office_candidates {
                if try_open_macos_app(abs_path, app_name) {
                    return Ok(OpenExternalOutcome { mode: "office", app: Some(label) });
                }
            }
            reveal_in_file_manager(abs_path)?;
            return Ok(OpenExternalOutcome { mode: "reveal", app: None });
        }

        let opened = std::process::Command::new("open")
            .arg(abs_path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if opened {
            return Ok(OpenExternalOutcome { mode: "system", app: None });
        }
        reveal_in_file_manager(abs_path)?;
        return Ok(OpenExternalOutcome { mode: "reveal", app: None });
    }

    #[cfg(target_os = "windows")]
    {
        let opened = std::process::Command::new("cmd")
            .args(["/C", "start", "", &abs_path.to_string_lossy()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if opened {
            return Ok(OpenExternalOutcome {
                mode: if office_candidates.is_empty() { "system" } else { "office" },
                app: None,
            });
        }
        reveal_in_file_manager(abs_path)?;
        return Ok(OpenExternalOutcome { mode: "reveal", app: None });
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let opened = std::process::Command::new("xdg-open")
            .arg(abs_path)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if opened {
            return Ok(OpenExternalOutcome {
                mode: if office_candidates.is_empty() { "system" } else { "office" },
                app: None,
            });
        }
        reveal_in_file_manager(abs_path)?;
        Ok(OpenExternalOutcome { mode: "reveal", app: None })
    }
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
    use std::io::Read;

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

    // covers: BR-SYS-DATA-012
    // 扩展名判定单一真源：浏览器可打开 / 原生直出 / 导出源与目标全部来自同一张能力表，未知扩展名失败关闭。
    #[test]
    fn backend_format_capabilities_are_single_source() {
        for ext in ["html", "htm", "xhtml", "svg", "pdf", "png", "jpg", "jpeg", "gif", "webp"] {
            assert!(is_browser_openable_ext(ext), "{ext} 应可浏览器打开");
        }
        for ext in ["docx", "pptx", "xlsx", "doc", "ppt", "md", "txt", "exe"] {
            assert!(!is_browser_openable_ext(ext), "{ext} 不应可浏览器打开");
        }
        for ext in ["docx", "html", "htm", "md", "markdown", "txt"] {
            assert!(
                backend_capability(ext).is_some_and(|capability| capability.export_source),
                "{ext} 应可作为导出源"
            );
        }
        for ext in ["docx", "html", "md", "txt"] {
            assert!(
                backend_capability(ext).is_some_and(|capability| capability.export_target),
                "{ext} 应可作为导出目标"
            );
        }
        for ext in ["htm", "markdown", "pdf", "png"] {
            assert!(
                !backend_capability(ext).is_some_and(|capability| capability.export_target),
                "{ext} 不应作为导出目标"
            );
        }
        assert!(backend_capability("pdf").is_some_and(|capability| capability.native_preview));
        assert!(!backend_capability("docx").is_some_and(|capability| capability.native_preview));
        assert!(backend_capability("exe").is_none(), "未知扩展名不得登记能力");

        let mut seen = std::collections::HashSet::new();
        for capability in BACKEND_FORMAT_CAPABILITIES {
            assert!(seen.insert(capability.ext), "重复扩展名登记: {}", capability.ext);
        }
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

        // EPUB：单源导出必须产出合法 EPUB 3 包，且后端能力表明确「可导出、不可预览」。
        let epub_dest = dir.join("from_md.epub");
        export(&md_src, "md", "epub", &epub_dest).expect("md → epub 必须成功");
        assert!(epub_dest.is_file());
        let epub_raw = std::fs::read(&epub_dest).unwrap();
        assert_eq!(&epub_raw[..4], b"PK\x03\x04");
        let epub_file = std::fs::File::open(&epub_dest).unwrap();
        let mut epub_zip = zip::ZipArchive::new(epub_file).unwrap();
        let mut mimetype = String::new();
        epub_zip
            .by_name("mimetype")
            .unwrap()
            .read_to_string(&mut mimetype)
            .unwrap();
        assert_eq!(mimetype, "application/epub+zip");
        let mut container = String::new();
        epub_zip
            .by_name("META-INF/container.xml")
            .unwrap()
            .read_to_string(&mut container)
            .unwrap();
        assert!(container.contains("OEBPS/content.opf"));
        let epub_cap = backend_capability("epub").expect("epub 必须登记能力表");
        assert!(epub_cap.export_target);
        assert!(!epub_cap.native_preview);
        assert!(!epub_cap.browser_openable);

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

    // covers: BR-PRV-DATA-002
    // 本地打开：Office 扩展名映射 Word/Excel/PPT/WPS，非 Office 走宽松默认模式。
    #[test]
    fn office_app_candidates_match_extensions() {
        assert!(office_app_candidates("docx").iter().any(|(_, label)| *label == "Microsoft Word"));
        assert!(office_app_candidates("docx").iter().any(|(_, label)| *label == "WPS Office"));
        assert!(office_app_candidates("xlsx").iter().any(|(_, label)| *label == "Microsoft Excel"));
        assert!(office_app_candidates("pptx").iter().any(|(_, label)| *label == "Microsoft PowerPoint"));
        assert!(office_app_candidates("md").is_empty());
        assert!(office_app_candidates("txt").is_empty());
    }

    // covers: BR-PRV-DATA-002
    // 浏览器打开格式守卫：仅允许 HTML / PDF / 图片等浏览器可渲染格式，DOCX/PPTX 明确拒绝。
    #[test]
    fn open_external_browser_and_app_allowlist_guard() {
        assert!(is_browser_openable_ext("html"));
        assert!(is_browser_openable_ext("pdf"));
        assert!(is_browser_openable_ext("png"));
        assert!(!is_browser_openable_ext("docx"));
        assert!(!is_browser_openable_ext("pptx"));
        assert!(!is_browser_openable_ext("xlsx"));
        assert!(!is_browser_openable_ext("md"));

        let dir = std::env::temp_dir().join(format!("binder-prv-open-ext-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let docx = dir.join("sample.docx");
        std::fs::write(&docx, b"fake-docx").unwrap();

        let err_browser = open_external_with_target(&docx, OpenExternalTarget::Browser).unwrap_err();
        assert_eq!(err_browser.code, "PRV_BROWSER_UNSUPPORTED");

        let err_app = open_external_with_target(&docx, OpenExternalTarget::App("malicious-bin")).unwrap_err();
        assert_eq!(err_app.code, "PRV_UNSUPPORTED_APP");

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-PRV-DATA-005
    // 多章节书稿合并导出：包结构（mimetype Stored 首条 / container / OPF / nav）与章节内容必须
    // 与输入顺序一致，且 BookSummary 的章节数/字节数必须反映真实产物。
    #[test]
    fn export_book_merges_multiple_chapters_into_epub_package() {
        let dir = std::env::temp_dir().join(format!(
            "binder_prv_export_book_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let sources = [
            ("第一章", "正文一"),
            ("第二章", "正文二"),
            ("第三章", "正文三"),
        ];
        let chapters: Vec<(std::path::PathBuf, String)> = sources
            .iter()
            .enumerate()
            .map(|(index, (title, body))| {
                let path = dir.join(format!("chapter_{}.md", index + 1));
                std::fs::write(&path, format!("# {title}\n\n{body}")).unwrap();
                (path, "md".to_string())
            })
            .collect();

        let dest = dir.join("book.epub");
        let meta = epub::BookMeta {
            title: "三章合集".into(),
            author: Some("作者".into()),
            language: "zh".into(),
        };
        let summary = export_book(&dest, meta, &chapters, None).expect("多章节 EPUB 导出应成功");
        assert_eq!(summary.chapters, 3);
        assert_eq!(summary.images, 0);
        assert_eq!(summary.bytes, std::fs::metadata(&dest).unwrap().len());

        let raw = std::fs::read(&dest).unwrap();
        assert_eq!(&raw[..4], b"PK\x03\x04");
        assert_eq!(
            u16::from_le_bytes([raw[8], raw[9]]),
            0,
            "mimetype 必须是首条 Stored 条目"
        );

        let file = std::fs::File::open(&dest).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        // `file_names()` 不保证归档顺序；以中央目录索引 0 验证 mimetype 是首条。
        assert_eq!(zip.by_index(0).unwrap().name(), "mimetype");
        let mut mimetype = String::new();
        zip.by_name("mimetype")
            .unwrap()
            .read_to_string(&mut mimetype)
            .unwrap();
        assert_eq!(mimetype, "application/epub+zip");

        let mut container = String::new();
        zip.by_name("META-INF/container.xml")
            .unwrap()
            .read_to_string(&mut container)
            .unwrap();
        assert!(container.contains("OEBPS/content.opf"));

        let mut opf = String::new();
        zip.by_name("OEBPS/content.opf")
            .unwrap()
            .read_to_string(&mut opf)
            .unwrap();
        assert!(opf.contains("<dc:title>三章合集</dc:title>"));
        assert!(opf.contains("<dc:creator>作者</dc:creator>"));
        assert!(opf.contains("<dc:language>zh</dc:language>"));
        let spine_positions: Vec<_> = (1..=3)
            .map(|index| opf.find(&format!("idref=\"ch{index}\"")).unwrap())
            .collect();
        assert!(
            spine_positions.windows(2).all(|pair| pair[0] < pair[1]),
            "spine 顺序必须与输入章节顺序一致: {opf}"
        );

        let mut nav = String::new();
        zip.by_name("OEBPS/nav.xhtml")
            .unwrap()
            .read_to_string(&mut nav)
            .unwrap();
        let nav_positions: Vec<_> = sources
            .iter()
            .map(|(title, _)| nav.find(title).unwrap())
            .collect();
        assert!(
            nav_positions.windows(2).all(|pair| pair[0] < pair[1]),
            "nav 顺序必须与输入章节顺序一致: {nav}"
        );

        for (index, (title, body)) in sources.iter().enumerate() {
            let mut chapter = String::new();
            zip.by_name(&format!("OEBPS/chapters/ch_{:03}.xhtml", index + 1))
                .unwrap()
                .read_to_string(&mut chapter)
                .unwrap();
            assert!(chapter.contains(title), "章节 {index} 缺少标题: {chapter}");
            assert!(chapter.contains(body), "章节 {index} 缺少正文: {chapter}");
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
