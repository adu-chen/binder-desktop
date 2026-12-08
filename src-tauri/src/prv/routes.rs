//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。

use crate::*;

/// 路由 `prv.preview`：为工作区内原生 `.pdf` 文件逐文件授权 asset 协议并返回绝对路径（守界 X-FORBID-004）。
/// 前端以 convertFileSrc 生成 asset URL 交由预览器加载；DOCX/XLSX/PPTX 由前端原生引擎直接渲染。
pub(crate) fn route_preview(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (_, abs) = resolve_active(state, &rel_path)?;
    let ext = std::path::Path::new(&rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    eprintln!("[prv-route] command=prv.preview rel_path={rel_path} ext={ext} pipeline=native_pdf");
    let pdf_path = prv::render_preview(&abs, ext)?;
    app.asset_protocol_scope()
        .allow_file(&pdf_path)
        .map_err(|e| {
            IpcError::new(
                "PRV_SCOPE_FAILED",
                &format!("授权预览访问失败: {e}"),
                false,
                false,
            )
        })?;
    Ok(serde_json::json!({ "format": "pdf", "abs_path": pdf_path.to_string_lossy() }))
}

/// 路由 `prv.open_external`：按目标策略外部打开 workspace 内文件（只读查看，X-FORBID-004 守界）。
pub(crate) fn route_open_external(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (_, abs) = resolve_active(state, &rel_path)?;
    let target_raw = request
        .params
        .get("target")
        .and_then(|v| v.as_str())
        .unwrap_or("auto");
    let app_name = request
        .params
        .get("appName")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let target = match target_raw {
        "auto" | "" => prv::OpenExternalTarget::Auto,
        "default" => prv::OpenExternalTarget::Default,
        "browser" => prv::OpenExternalTarget::Browser,
        "reveal" => prv::OpenExternalTarget::Reveal,
        "app" => {
            if app_name.trim().is_empty() {
                return Err(IpcError::new(
                    "PRV_APP_NAME_REQUIRED",
                    "缺少目标应用名称",
                    false,
                    false,
                ));
            }
            prv::OpenExternalTarget::App(app_name.trim())
        }
        _ => {
            return Err(IpcError::new(
                "PRV_INVALID_TARGET",
                "不支持的外部打开方式",
                false,
                false,
            ));
        }
    };
    let outcome = prv::open_external_with_target(&abs, target)?;
    Ok(serde_json::json!({
        "opened": true,
        "mode": outcome.mode,
        "app": outcome.app,
    }))
}

/// 路由 `prv.list_open_apps`：只读探测本机可用于打开该 workspace 文件的已安装应用（X-FORBID-004 守界）。
pub(crate) fn route_list_open_apps(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (_, abs) = resolve_active(state, &rel_path)?;
    let ext_lower = abs
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let apps = prv::list_open_apps(&abs)?;
    Ok(serde_json::json!({
        "apps": apps,
        "browserSupported": prv::is_browser_openable_ext(&ext_lower),
    }))
}

/// 路由 `prv.open_url`：安全校验 http/https/mailto 后用系统默认浏览器打开超链接。
pub(crate) fn route_open_url(request: &CommandRequest) -> Result<serde_json::Value, IpcError> {
    let url = str_param(request, "url", "PRV_URL_REQUIRED")?;
    prv::open_url(&url)?;
    Ok(serde_json::json!({ "opened": true }))
}

/// 路由 `prv.media_src`：守界解析媒体文件绝对路径（X-FORBID-004）+ 仅把**该单个文件**加入 asset 协议
/// scope（最小暴露，不开放整目录）；前端 convertFileSrc(abs) 流式播放音视频（不进内存，只读）。
pub(crate) fn route_media_src(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle,
) -> Result<serde_json::Value, IpcError> {
    use tauri::Manager;
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (_, abs) = resolve_active(state, &rel_path)?;
    if !abs.is_file() {
        return Err(IpcError::new(
            "PRV_NOT_FOUND",
            "媒体文件不存在",
            false,
            false,
        ));
    }
    app.asset_protocol_scope().allow_file(&abs).map_err(|e| {
        IpcError::new(
            "PRV_SCOPE_FAILED",
            &format!("授权媒体访问失败: {e}"),
            false,
            false,
        )
    })?;
    eprintln!(
        "[prv-route] command=prv.media_src rel_path={rel_path} abs_path={} pipeline=direct_asset_stream",
        abs.display()
    );
    Ok(serde_json::json!({ "abs_path": abs.to_string_lossy() }))
}

/// 路由 `prv.table_data`（2026-07-03 #1 表格式预览）：xlsx/xls → 结构化表格数据（DOC calamine 管线，
/// X-SEQ-004；只读值投影，BR-PRV-DATA-001）。守界（X-FORBID-004）；csv/tsv 为文本格式由前端解析不经此。
pub(crate) fn route_table_data(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (_, abs) = resolve_active(state, &rel_path)?;
    if !abs.is_file() {
        return Err(IpcError::new(
            "PRV_NOT_FOUND",
            "表格文件不存在",
            false,
            false,
        ));
    }
    let (sheets, truncated) = doc::table_preview::xlsx_to_sheets(&abs)?;
    Ok(serde_json::json!({ "sheets": sheets, "truncated": truncated }))
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-005-RB-PRV-PRV-VIEW-013
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=BookMetaOrderedChapterPathsAndCover | out=ExportedEpubRelPathAndSummary(workspaceBoundedAtomic) | delegate=prv::export_book
 */
/// 路由 `prv.export_book`：多章节 EPUB 导出（守界；目标已存在需显式 overwrite）。
pub(crate) fn route_export_book(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let title = str_param(request, "title", "PRV_BOOK_TITLE_REQUIRED")?;
    let author = request
        .params
        .get("author")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let language = request
        .params
        .get("language")
        .and_then(|v| v.as_str())
        .filter(|v| !v.trim().is_empty())
        .unwrap_or("zh")
        .trim()
        .to_string();
    let cover_rel = request
        .params
        .get("cover")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    let chapters_value = request
        .params
        .get("chapters")
        .and_then(|v| v.as_array())
        .ok_or_else(|| IpcError::new("PRV_BOOK_NO_CHAPTERS", "缺少 chapters 参数", false, false))?;
    let chapters: Vec<String> = chapters_value
        .iter()
        .filter_map(|value| value.as_str().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string))
        .collect();
    if chapters.is_empty() {
        return Err(IpcError::new("PRV_BOOK_NO_CHAPTERS", "EPUB 至少需要一个章节", false, false));
    }
    let mut sources = Vec::with_capacity(chapters.len());
    for rel in &chapters {
        let ext = std::path::Path::new(rel)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "md" | "markdown" | "txt" | "docx") {
            return Err(IpcError::new(
                "PRV_BOOK_CHAPTER_UNSUPPORTED",
                &format!("不支持的章节格式: {rel}"),
                false,
                false,
            ));
        }
        let (_, abs) = resolve_active(state, rel)?;
        if !abs.is_file() {
            return Err(IpcError::new(
                "PRV_BOOK_CHAPTER_MISSING",
                &format!("章节文件不存在: {rel}"),
                false,
                false,
            ));
        }
        sources.push((abs, ext));
    }
    let cover = match cover_rel.as_deref() {
        None => None,
        Some(rel) => {
            let (_, abs) = resolve_active(state, rel)?;
            let bytes = std::fs::read(&abs).map_err(|e| {
                IpcError::new("PRV_BOOK_COVER_FAILED", &format!("读取封面失败: {e}"), true, false)
            })?;
            let ext = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "png"
            } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
                "jpg"
            } else {
                return Err(IpcError::new(
                    "PRV_BOOK_COVER_INVALID",
                    "封面仅支持 PNG/JPEG",
                    false,
                    false,
                ));
            };
            Some(super::epub::CoverImage { bytes, ext: ext.into() })
        }
    };
    let dest_rel = request
        .params
        .get("output")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("{}.epub", safe_book_stem(&title)));
    let overwrite = bool_param(request, "overwrite", false);
    let (_, abs_dest) = resolve_active(state, &dest_rel)?;
    if abs_dest.exists() && !overwrite {
        return Err(IpcError::new(
            "PRV_BOOK_EXISTS",
            &format!("目标已存在: {dest_rel}（确认覆盖后重试）"),
            false,
            false,
        ));
    }
    if let Some(parent) = abs_dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            IpcError::new("PRV_BOOK_WRITE_FAILED", &format!("创建导出目录失败: {e}"), true, false)
        })?;
    }
    let meta = super::epub::BookMeta {
        title: title.trim().to_string(),
        author: (!author.is_empty()).then_some(author),
        language,
    };
    let summary = super::export_book(&abs_dest, meta, &sources, cover)?;
    Ok(serde_json::json!({
        "rel_path": dest_rel,
        "chapters": summary.chapters,
        "images": summary.images,
        "bytes": summary.bytes,
    }))
}

/// 书名 → 文件名 stem（保留中文与常规字符，替换路径/控制字符）。
fn safe_book_stem(title: &str) -> String {
    let mut out = String::new();
    for ch in title.trim().chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            out.push('_');
        } else {
            out.push(ch);
        }
        if out.chars().count() >= 80 {
            break;
        }
    }
    let trimmed = out.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "book".to_string()
    } else {
        trimmed
    }
}

/// 路由 `prv.print`：调起 macOS/系统原生 WebView 打印预览对话框（支持「存储为 PDF」，无需实体打印机）。
/// macOS WKWebView 中前端直接调 `window.print()` 默认无响应，必须经 Tauri 2 `WebviewWindow::print()` 触发。
pub(crate) fn route_print(app: &tauri::AppHandle) -> Result<serde_json::Value, IpcError> {
    use tauri::Manager;
    let win = app
        .get_webview_window("main")
        .or_else(|| app.webview_windows().into_values().next())
        .ok_or_else(|| IpcError::new("PRV_PRINT_NO_WINDOW", "找不到可打印的主窗口", false, false))?;
    win.print().map_err(|e| {
        IpcError::new(
            "PRV_PRINT_FAILED",
            &format!("调起系统打印预览失败: {e}"),
            true,
            false,
        )
    })?;
    Ok(serde_json::json!({ "opened": true }))
}

/// 路由 `prv.export`：源文档导出为目标格式，落点 = 同目录同名换扩展（workspace 内，守界 X-FORBID-004）。
pub(crate) fn route_export(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let format = str_param(request, "format", "PRV_FORMAT_REQUIRED")?;
    let src_ext = std::path::Path::new(&rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_string();
    // 落点：源 rel_path 去扩展 + 目标扩展（同目录）。
    let stem = rel_path
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(&rel_path);
    let dest_rel = format!("{stem}.{format}");
    let (_, abs_src) = resolve_active(state, &rel_path)?;
    let (_, abs_dest) = resolve_active(state, &dest_rel)?;
    prv::export(&abs_src, &src_ext, &format, &abs_dest)?;
    Ok(serde_json::json!({ "rel_path": dest_rel }))
}

use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::http::{Request, Response, StatusCode};

pub(crate) const COMPONENT_SCHEME: &str = "binder-preview";
const COMPONENT_ORIGIN: &str = if cfg!(windows) {
    "http://binder-preview.localhost"
} else {
    "binder-preview://localhost"
};
pub(crate) fn is_component_preview_url(url: &tauri::Url) -> bool {
    url.scheme() == COMPONENT_SCHEME || url.host_str() == Some("binder-preview.localhost")
}

const MAX_COMPONENT_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_COMPONENT_SESSIONS: usize = 128;

#[derive(Default)]
pub(crate) struct ComponentSessions(Mutex<HashMap<uuid::Uuid, ComponentSession>>);

#[derive(Clone)]
struct ComponentSession {
    workspace_id: String,
    root: PathBuf,
    entry: PathBuf,
    scripts: bool,
    inline_hashes: Option<Vec<String>>,
    probe_hash: Option<String>,
    preview_html: Option<Arc<[u8]>>,
}

impl ComponentSessions {
    pub(crate) fn clear(&self) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.clear();
        }
    }
}

/// Decode URL path components individually so encoded separators never change the resource boundary.
fn decode_component_segment(segment: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(segment.len());
    let mut source = segment.bytes();
    while let Some(byte) = source.next() {
        let byte = if byte == b'%' {
            let high = char::from(source.next()?).to_digit(16)?;
            let low = char::from(source.next()?).to_digit(16)?;
            ((high << 4) | low) as u8
        } else {
            byte
        };
        if byte.is_ascii_control() || matches!(byte, b'/' | b'\\' | b':') {
            return None;
        }
        bytes.push(byte);
    }
    let segment = String::from_utf8(bytes).ok()?;
    (!segment.is_empty()).then_some(segment)
}

fn component_error(message: &str) -> IpcError {
    IpcError::new("PRV_COMPONENT_UNAVAILABLE", message, true, false)
}

/**
 * @GOV
 * codes: BR-PRV-DATA-003-IO-PRV-PRV-VIEW-015
 * type: IO
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-003
 * boundary: in=MarkdownDocumentPathAndComponentReference | out=ScopedComponentSessionOrIpcError
 */
pub(crate) fn route_open_component(
    request: &CommandRequest,
    state: &AppState,
    sessions: &ComponentSessions,
) -> Result<serde_json::Value, IpcError> {
    let document = str_param(request, "documentPath", "WS_REL_PATH_REQUIRED")?;
    let reference = str_param(request, "reference", "WS_REL_PATH_REQUIRED")?;
    let (workspace, doc) = resolve_active(state, &document)?;
    let workspace_root = Path::new(&workspace.root_path)
        .canonicalize()
        .map_err(|_| component_error("无法读取工作区"))?;
    if !matches!(
        doc.extension()
            .and_then(|ext| ext.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("md" | "markdown")
    ) || !doc
        .canonicalize()
        .is_ok_and(|path| path.starts_with(&workspace_root) && path.is_file())
    {
        return Err(component_error("组件必须插入工作区内的 Markdown 文件"));
    }

    let decoded = reference
        .split('/')
        .map(decode_component_segment)
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| component_error("组件引用无效"))?;
    let document_dir = Path::new(&document)
        .parent()
        .unwrap_or_else(|| Path::new(""));
    let rel_path = document_dir.join(decoded.join("/"));
    let path = workspace::resolve_in_workspace(&workspace_root, &rel_path.to_string_lossy())?;
    create_component_session(
        sessions,
        workspace.workspace_id,
        &workspace_root,
        &path,
        request,
        None,
        None,
    )
}

#[derive(Default, serde::Serialize, serde::Deserialize)]
struct HtmlTrustManifest {
    #[serde(default)]
    trusted_sha256: HashMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HtmlIntegrityReport {
    pub(crate) ok: bool,
    pub(crate) truncated: bool,
    pub(crate) digest_mismatch: bool,
    pub(crate) disk_sha256: String,
}

fn normalize_html_rel_path(rel_path: &str) -> String {
    rel_path.replace('\\', "/").trim_start_matches('/').to_string()
}

fn sha256_hex_bytes(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn html_trust_manifest_path(workspace_root: &Path) -> PathBuf {
    workspace_root.join(".binder").join("html_trust.json")
}

fn load_html_trust_manifest(workspace_root: &Path) -> HtmlTrustManifest {
    let path = html_trust_manifest_path(workspace_root);
    let Ok(bytes) = std::fs::read(path) else {
        return HtmlTrustManifest::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_html_trust_manifest(
    workspace_root: &Path,
    manifest: &HtmlTrustManifest,
) -> Result<(), IpcError> {
    let dir = workspace_root.join(".binder");
    std::fs::create_dir_all(&dir).map_err(|e| component_error(&format!("创建 HTML 信任目录失败: {e}")))?;
    let bytes = serde_json::to_vec_pretty(manifest)
        .map_err(|e| component_error(&format!("序列化 HTML 信任清单失败: {e}")))?;
    std::fs::write(html_trust_manifest_path(workspace_root), bytes)
        .map_err(|e| component_error(&format!("写入 HTML 信任清单失败: {e}")))
}

fn read_bounded_html_file(entry: &Path) -> Result<Vec<u8>, IpcError> {
    let mut bytes = Vec::new();
    std::fs::File::open(entry)
        .map_err(|_| component_error("读取 HTML 原文件失败"))?
        .take(MAX_COMPONENT_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| component_error("读取 HTML 原文件失败"))?;
    if bytes.len() as u64 > MAX_COMPONENT_FILE_BYTES {
        return Err(component_error("HTML 文件超出 16MB 安全预览上限"));
    }
    Ok(bytes)
}

/// 核验独立 HTML 是否缺少末尾 `</html>` 闭合，或携带不匹配的 `<meta name="binder-integrity" content="sha256:...">`。
pub(crate) fn inspect_html_integrity(bytes: &[u8]) -> HtmlIntegrityReport {
    let disk_sha256 = sha256_hex_bytes(bytes);
    let text = String::from_utf8_lossy(bytes);
    let lower = text.to_ascii_lowercase();
    let has_html_open = lower.contains("<html");
    let truncated = has_html_open && !lower.contains("</html>");

    let mut digest_mismatch = false;
    if let Some(meta_pos) = lower.find("name=\"binder-integrity\"").or_else(|| lower.find("name='binder-integrity'")) {
        let tag_start = lower[..meta_pos].rfind('<').unwrap_or(meta_pos);
        let tag_end = lower[meta_pos..].find('>').map(|i| meta_pos + i + 1).unwrap_or(text.len());
        let tag_slice = &text[tag_start..tag_end];
        let tag_lower = tag_slice.to_ascii_lowercase();
        if let Some(prefix_idx) = tag_lower.find("sha256:") {
            let hash_start = prefix_idx + "sha256:".len();
            let declared: String = tag_slice[hash_start..]
                .chars()
                .take_while(|c| c.is_ascii_hexdigit())
                .collect();
            if declared.len() == 64 {
                let abs_hash_start = tag_start + hash_start;
                let abs_hash_end = abs_hash_start + 64;
                let mut normalized = Vec::with_capacity(bytes.len());
                normalized.extend_from_slice(&text.as_bytes()[..abs_hash_start]);
                normalized.extend_from_slice(&[b'0'; 64]);
                normalized.extend_from_slice(&text.as_bytes()[abs_hash_end..]);
                let expected = sha256_hex_bytes(&normalized);
                digest_mismatch = !declared.eq_ignore_ascii_case(&expected);
            } else {
                digest_mismatch = true;
            }
        }
    }

    HtmlIntegrityReport {
        ok: !truncated && !digest_mismatch,
        truncated,
        digest_mismatch,
        disk_sha256,
    }
}

pub(crate) fn is_html_trusted_in_workspace(
    workspace_root: &Path,
    rel_path: &str,
    disk_bytes: &[u8],
) -> (bool, HtmlIntegrityReport) {
    let integrity = inspect_html_integrity(disk_bytes);
    if !integrity.ok {
        return (false, integrity);
    }
    if disk_bytes.is_empty() {
        return (true, integrity);
    }
    let norm = normalize_html_rel_path(rel_path);
    let manifest = load_html_trust_manifest(workspace_root);
    let trusted = manifest
        .trusted_sha256
        .get(&norm)
        .is_some_and(|recorded| recorded.eq_ignore_ascii_case(&integrity.disk_sha256));
    (trusted, integrity)
}

pub(crate) fn set_html_trust_in_workspace(
    workspace_root: &Path,
    rel_path: &str,
    abs_path: &Path,
    trusted: bool,
) -> Result<(bool, HtmlIntegrityReport), IpcError> {
    let bytes = read_bounded_html_file(abs_path)?;
    let integrity = inspect_html_integrity(&bytes);
    let norm = normalize_html_rel_path(rel_path);
    let mut manifest = load_html_trust_manifest(workspace_root);
    if trusted {
        if integrity.truncated || integrity.digest_mismatch {
            return Err(component_error("HTML 文件疑似被截断或完整性摘要不匹配，拒绝授予脚本执行信任"));
        }
        manifest.trusted_sha256.insert(norm, integrity.disk_sha256.clone());
        save_html_trust_manifest(workspace_root, &manifest)?;
        Ok((true, integrity))
    } else {
        manifest.trusted_sha256.remove(&norm);
        save_html_trust_manifest(workspace_root, &manifest)?;
        Ok((false, integrity))
    }
}

/// D1（SYS-HTML-1-1）：仅对已在工作区信任清单中的 HTML 文件在显式保存落盘后自动续签 SHA-256；
/// 未授信文件绝不自动授信；若保存内容完整性异常则自动撤销既有信任。
pub(crate) fn retrust_html_if_already_trusted(
    workspace_root: &Path,
    rel_path: &str,
    saved_bytes: &[u8],
) -> Result<bool, IpcError> {
    let norm = normalize_html_rel_path(rel_path);
    let mut manifest = load_html_trust_manifest(workspace_root);
    if !manifest.trusted_sha256.contains_key(&norm) {
        return Ok(false);
    }
    let integrity = inspect_html_integrity(saved_bytes);
    if integrity.ok {
        manifest.trusted_sha256.insert(norm, integrity.disk_sha256);
        save_html_trust_manifest(workspace_root, &manifest)?;
        Ok(true)
    } else {
        manifest.trusted_sha256.remove(&norm);
        save_html_trust_manifest(workspace_root, &manifest)?;
        Ok(false)
    }
}

/**
 * @GOV
 * codes: BR-PRV-DATA-004-IO-PRV-PRV-VIEW-018
 * type: IO
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-004
 * boundary: in=WorkspaceHtmlRelPathAndTrustDecision | out=UpdatedWorkspaceHtmlTrustStateOrIntegrityError
 */
pub(crate) fn route_set_html_trust(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (workspace, path) = resolve_active(state, &rel_path)?;
    let workspace_root = Path::new(&workspace.root_path)
        .canonicalize()
        .map_err(|_| component_error("无法读取工作区"))?;
    let entry = path
        .canonicalize()
        .ok()
        .filter(|p| p.starts_with(&workspace_root) && p.is_file())
        .ok_or_else(|| component_error("找不到 HTML 文件"))?;
    let ext = entry.extension().and_then(|e| e.to_str()).unwrap_or_default();
    if !ext.eq_ignore_ascii_case("html") && !ext.eq_ignore_ascii_case("htm") {
        return Err(component_error("仅支持对 .html/.htm 文件设置沙箱信任状态"));
    }
    let trusted = request
        .params
        .get("trusted")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let (now_trusted, integrity) =
        set_html_trust_in_workspace(&workspace_root, &rel_path, &entry, trusted)?;
    Ok(serde_json::json!({
        "relPath": normalize_html_rel_path(&rel_path),
        "trustState": if now_trusted { "trusted" } else { "untrusted" },
        "integrity": integrity,
    }))
}

/**
 * @GOV
 * codes: BR-PRV-DATA-003-IO-PRV-PRV-VIEW-017, BR-PRV-DATA-004-IO-PRV-PRV-VIEW-017
 * type: IO
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-003, BR-PRV-DATA-004
 * boundary: in=WorkspaceHtmlPathAndPreviewSource | out=ScopedHtmlPreviewSessionOrIpcError
 */
pub(crate) fn route_open_html_preview(
    request: &CommandRequest,
    state: &AppState,
    sessions: &ComponentSessions,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (workspace, path) = resolve_active(state, &rel_path)?;
    let workspace_root = Path::new(&workspace.root_path)
        .canonicalize()
        .map_err(|_| component_error("无法读取工作区"))?;
    let source = match request.params.get("previewHtml") {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(html)) if html.len() as u64 <= MAX_COMPONENT_FILE_BYTES => {
            Some(Arc::from(html.as_bytes()))
        }
        _ => return Err(component_error("HTML 预览内容无效或超出大小限制")),
    };
    let hashes = html_script_hashes(&request.params)?;
    let probe_hash = html_probe_hash(&request.params)?;
    let entry = path
        .canonicalize()
        .ok()
        .filter(|p| p.starts_with(&workspace_root) && p.is_file())
        .ok_or_else(|| component_error("找不到组件 HTML 文件"))?;
    let disk_bytes = read_bounded_html_file(&entry)?;
    let (trusted, integrity) = is_html_trusted_in_workspace(&workspace_root, &rel_path, &disk_bytes);

    let mut response = create_component_session_with_trust(
        sessions,
        workspace.workspace_id,
        &workspace_root,
        &path,
        request,
        Some(hashes),
        probe_hash,
        source,
        trusted,
    )?;
    response["trustState"] = serde_json::json!(if trusted { "trusted" } else { "untrusted" });
    response["integrity"] = serde_json::json!(integrity);
    Ok(response)
}

fn is_valid_sha256_b64(hash: &str) -> bool {
    hash.len() == 44
        && hash.ends_with('=')
        && hash.as_bytes()[..43]
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/'))
}

// Accept only SHA-256 base64 digests as CSP tokens from the editor's parsed script list.
fn html_script_hashes(params: &serde_json::Value) -> Result<Vec<String>, IpcError> {
    let hashes: Vec<String> = serde_json::from_value(params.get("inlineHashes").cloned().unwrap_or_default())
        .map_err(|_| component_error("HTML 预览脚本清单无效，请重新打开当前版本的 Binder"))?;
    if hashes.len() > 256 || hashes.iter().any(|hash| !is_valid_sha256_b64(hash)) {
        return Err(component_error("HTML 预览脚本清单无效或超限"));
    }
    Ok(hashes)
}

// Accept an optional single SHA-256 base64 digest for Binder's own read-only editor probe script.
fn html_probe_hash(params: &serde_json::Value) -> Result<Option<String>, IpcError> {
    match params.get("probeHash") {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(serde_json::Value::String(hash)) if is_valid_sha256_b64(hash) => Ok(Some(hash.clone())),
        _ => Err(component_error("HTML 编辑器探针哈希无效")),
    }
}

fn create_component_session(
    sessions: &ComponentSessions,
    workspace_id: String,
    workspace_root: &Path,
    path: &Path,
    request: &CommandRequest,
    inline_hashes: Option<Vec<String>>,
    preview_html: Option<Arc<[u8]>>,
) -> Result<serde_json::Value, IpcError> {
    create_component_session_with_trust(
        sessions,
        workspace_id,
        workspace_root,
        path,
        request,
        inline_hashes,
        None,
        preview_html,
        true,
    )
}

#[allow(clippy::too_many_arguments)]
fn create_component_session_with_trust(
    sessions: &ComponentSessions,
    workspace_id: String,
    workspace_root: &Path,
    path: &Path,
    request: &CommandRequest,
    inline_hashes: Option<Vec<String>>,
    probe_hash: Option<String>,
    preview_html: Option<Arc<[u8]>>,
    trusted_origin: bool,
) -> Result<serde_json::Value, IpcError> {
    let standalone = inline_hashes.is_some();
    let root = if standalone {
        workspace_root.to_path_buf()
    } else {
        path.parent()
            .and_then(|parent| parent.canonicalize().ok())
            .filter(|parent| parent.starts_with(workspace_root))
            .ok_or_else(|| component_error("组件目录不在工作区内"))?
    };
    let entry = path
        .canonicalize()
        .ok()
        .filter(|path| path.starts_with(&root) && path.is_file())
        .ok_or_else(|| component_error("找不到组件 HTML 文件"))?;
    let extension = entry
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default();
    if !extension.eq_ignore_ascii_case("html") && !extension.eq_ignore_ascii_case("htm") {
        return Err(component_error("组件入口必须是 HTML 文件"));
    }

    let id = uuid::Uuid::new_v4();
    let mut url =
        tauri::Url::parse(COMPONENT_ORIGIN).map_err(|_| component_error("预览来源无效"))?;
    {
        let mut segs = url
            .path_segments_mut()
            .map_err(|_| component_error("预览来源无效"))?;
        segs.push(&id.to_string());
        if standalone {
            let rel_entry = entry
                .strip_prefix(&root)
                .map_err(|_| component_error("组件入口不在工作区内"))?;
            for comp in rel_entry.components() {
                let std::path::Component::Normal(part) = comp else {
                    return Err(component_error("组件路径无效"));
                };
                let part_str = part.to_str().ok_or_else(|| component_error("组件文件名无效"))?;
                segs.push(part_str);
            }
        } else {
            let file = path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| component_error("组件文件名无效"))?;
            segs.push(file);
        }
    }

    let mut active = sessions
        .0
        .lock()
        .map_err(|_| component_error("无法创建预览会话"))?;
    if active.len() >= MAX_COMPONENT_SESSIONS {
        return Err(component_error("打开的组件过多，请关闭其他文档后重试"));
    }
    let requested = request.params.get(if standalone { "hasScript" } else { "scripts" })
        .and_then(|flag| flag.as_bool()).unwrap_or(false);
    // 零信任门禁：独立 HTML 未命中工作区信任清单（外部未知来源或被篡改）时，强制降级为静态零脚本态；
    // 若调用方传入合法 probeHash，则进入 inspect 层（仅放行单条探针哈希，文档脚本与 .js 资产仍 100% 阻断）。
    let allowed_by_trust = !standalone || trusted_origin;
    let scripts = requested && allowed_by_trust && (!standalone || cfg!(target_os = "macos"));
    let script_status = if scripts {
        "enabled"
    } else if requested && allowed_by_trust {
        "unsupported"
    } else {
        "static"
    };
    let effective_probe_hash = if standalone { probe_hash } else { None };
    let inspect_mode = if scripts {
        "run"
    } else if effective_probe_hash.is_some() {
        "inspect"
    } else {
        "static"
    };
    active.insert(
        id,
        ComponentSession {
            workspace_id,
            root,
            entry,
            scripts,
            inline_hashes,
            probe_hash: effective_probe_hash,
            preview_html,
        },
    );
    let mut response = serde_json::json!({ "id": id.to_string(), "url": url.as_str() });
    if standalone {
        response["scriptStatus"] = serde_json::json!(script_status);
        response["inspectMode"] = serde_json::json!(inspect_mode);
    }
    Ok(response)
}

pub(crate) fn route_close_component(
    request: &CommandRequest,
    sessions: &ComponentSessions,
) -> Result<serde_json::Value, IpcError> {
    let id = str_param(request, "id", "PRV_COMPONENT_ID_REQUIRED")?;
    let id = uuid::Uuid::parse_str(&id).map_err(|_| component_error("预览会话编号无效"))?;
    sessions
        .0
        .lock()
        .map_err(|_| component_error("无法关闭预览会话"))?
        .remove(&id);
    Ok(serde_json::json!({ "closed": true }))
}

fn component_asset(
    session: &ComponentSession,
    segments: &[&str],
) -> Option<(&'static str, Vec<u8>)> {
    let mut path = session.root.clone();
    for segment in segments {
        let name = decode_component_segment(segment)?;
        if matches!(name.as_str(), "." | "..") || name.starts_with('.') {
            return None;
        }
        path.push(name);
    }
    let path = path.canonicalize().ok()?;
    if !path.starts_with(&session.root) || !path.is_file() {
        return None;
    }
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "html" | "htm" if path == session.entry => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" if session.scripts => "text/javascript; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        _ => return None,
    };
    if path == session.entry {
        if let Some(html) = &session.preview_html {
            return Some((mime, html.to_vec()));
        }
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(MAX_COMPONENT_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= MAX_COMPONENT_FILE_BYTES).then_some((mime, bytes))
}

fn build_component_csp(
    origin: &str,
    scripts: bool,
    inline_hashes: Option<&[String]>,
    probe_hash: Option<&str>,
) -> String {
    let script_sources = match (scripts, inline_hashes) {
        (false, Some(_)) => match probe_hash {
            Some(probe) => format!("'sha256-{probe}'"),
            None => "'none'".to_owned(),
        },
        (false, None) => "'none'".to_owned(),
        (true, Some(hashes)) => {
            let mut tokens = Vec::with_capacity(hashes.len() + 2);
            tokens.push(origin.to_owned());
            for hash in hashes {
                tokens.push(format!("'sha256-{hash}'"));
            }
            if let Some(probe) = probe_hash {
                let probe_token = format!("'sha256-{probe}'");
                if !tokens.contains(&probe_token) {
                    tokens.push(probe_token);
                }
            }
            tokens.join(" ")
        }
        (true, None) => format!("{origin} 'unsafe-inline'"),
    };
    format!(
        "default-src 'none'; script-src {script_sources}; style-src {origin} 'unsafe-inline'; img-src {origin} data: blob:; font-src {origin} data:; media-src {origin} data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none'; connect-src 'none'; worker-src 'none'; object-src 'none'"
    )
}

/**
 * @GOV
 * codes: BR-PRV-DATA-003-IO-PRV-PRV-VIEW-016
 * type: IO
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-003
 * boundary: in=ComponentSessionAndResourceUrl | out=BoundedComponentAssetOrDeniedResponse
 */
pub(crate) fn serve_component(
    context: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let asset = || -> Option<_> {
        if context.webview_label() != "main" || request.method() != tauri::http::Method::GET {
            return None;
        }
        let mut parts = request.uri().path().strip_prefix('/')?.split('/');
        let id = uuid::Uuid::parse_str(parts.next()?).ok()?;
        let segments = parts.collect::<Vec<_>>();
        let app = context.app_handle();
        let session = app
            .try_state::<ComponentSessions>()?
            .0
            .lock()
            .ok()?
            .get(&id)?
            .clone();
        let state = app.try_state::<AppState>()?;
        let workspace = active_ws(&state).ok()?;
        if workspace.workspace_id != session.workspace_id {
            return None;
        }
        let (mime, bytes) = component_asset(&session, &segments)?;
        Some((id, session.scripts, session.inline_hashes, session.probe_hash, mime, bytes))
    };
    let Some((id, scripts, inline_hashes, probe_hash, mime, bytes)) = asset() else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("Content-Security-Policy", "default-src 'none'")
            .body("组件资源不可用".as_bytes().to_vec())
            .expect("valid component error response");
    };
    let origin = if cfg!(windows) {
        COMPONENT_ORIGIN
    } else {
        "binder-preview:"
    };
    let origin = if inline_hashes.is_some() { format!("{COMPONENT_ORIGIN}/{id}/") } else { origin.to_owned() };
    let csp = build_component_csp(
        &origin,
        scripts,
        inline_hashes.as_deref(),
        probe_hash.as_deref(),
    );
    Response::builder()
        .header("Content-Type", mime)
        .header("Content-Security-Policy", csp)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .header("Referrer-Policy", "no-referrer")
        .body(bytes)
        .expect("valid component response")
}

#[cfg(test)]
mod embedded_component_tests {
    use super::*;

    // covers: BR-PRV-DATA-003
    #[test]
    fn component_asset_respects_directory_and_script_authorization() {
        let dir = std::env::temp_dir().join(format!("binder-component-{}", uuid::Uuid::new_v4()));
        let root = dir.join("component");
        std::fs::create_dir_all(&root).unwrap();
        for (path, value) in [
            (root.join("index.html"), "<p>motion</p>"),
            (root.join("motion.js"), "window.ready = true"),
            (root.join("other.html"), "<p>other</p>"),
            (root.join("样式.css"), "#ball { color: red; }"),
            (dir.join("other.css"), "body {}"),
        ] {
            std::fs::write(path, value).unwrap();
        }
        let mut session = ComponentSession {
            workspace_id: "test".to_string(),
            root: root.canonicalize().unwrap(),
            entry: root.join("index.html").canonicalize().unwrap(),
            scripts: false,
            inline_hashes: None,
            probe_hash: None,
            preview_html: None,
        };
        assert_eq!(
            component_asset(&session, &["index.html"]).unwrap().0,
            "text/html; charset=utf-8"
        );
        assert_eq!(
            component_asset(&session, &["%E6%A0%B7%E5%BC%8F.css"])
                .unwrap()
                .0,
            "text/css; charset=utf-8"
        );
        assert!(component_asset(&session, &["motion.js"]).is_none());
        assert!(component_asset(&session, &["other.html"]).is_none());
        assert!(component_asset(&session, &["%2e%2e", "other.css"]).is_none());
        assert!(component_asset(&session, &["%2e%2e%2fother.css"]).is_none());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("other.css"), root.join("outside.css")).unwrap();
            assert!(component_asset(&session, &["outside.css"]).is_none());
        }
        let original_html = std::fs::read(root.join("index.html")).unwrap();
        session.preview_html = Some(Arc::from(&b"<canvas></canvas>"[..]));
        assert_eq!(
            component_asset(&session, &["index.html"]).unwrap().1,
            b"<canvas></canvas>"
        );
        assert_eq!(
            std::fs::read(root.join("index.html")).unwrap(),
            original_html
        );
        assert!(component_asset(&session, &["other.html"]).is_none());
        session.scripts = true;
        assert_eq!(
            component_asset(&session, &["motion.js"]).unwrap().0,
            "text/javascript; charset=utf-8"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    // covers: BR-PRV-DATA-003
    #[test]
    fn component_session_close_and_workspace_reset_release_grants() {
        let sessions = ComponentSessions::default();
        let session = ComponentSession {
            workspace_id: "test".to_string(),
            root: PathBuf::from("component"),
            entry: PathBuf::from("component/index.html"),
            scripts: false,
            inline_hashes: None,
            probe_hash: None,
            preview_html: None,
        };
        let id = uuid::Uuid::new_v4();
        sessions.0.lock().unwrap().insert(id, session.clone());
        let request = CommandRequest {
            command: "prv.close_component".to_string(),
            correlation_id: "test".to_string(),
            params: serde_json::json!({ "id": id.to_string() }),
        };
        assert!(route_close_component(&request, &sessions).is_ok());
        assert!(route_close_component(&request, &sessions).is_ok());
        assert!(!sessions.0.lock().unwrap().contains_key(&id));
        sessions.0.lock().unwrap().insert(id, session);
        sessions.clear();
        assert!(sessions.0.lock().unwrap().is_empty());
    }

    // covers: BR-PRV-DATA-004
    #[test]
    fn html_zero_trust_defaults_external_to_static_and_invalidates_on_tamper() {
        let dir = std::env::temp_dir().join(format!("binder-html-trust-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let html_path = dir.join("external.html");
        let raw_html = b"<!DOCTYPE html><html><head></head><body><h1>Ext</h1><script>alert(1)</script></body></html>";
        std::fs::write(&html_path, raw_html).unwrap();

        let (trusted0, integrity0) =
            is_html_trusted_in_workspace(&dir, "external.html", raw_html);
        assert!(!trusted0, "external HTML must default to untrusted");
        assert!(integrity0.ok && !integrity0.truncated && !integrity0.digest_mismatch);

        let sessions = ComponentSessions::default();
        let req = CommandRequest {
            command: "prv.open_html_preview".to_string(),
            correlation_id: "c1".to_string(),
            params: serde_json::json!({ "hasScript": true }),
        };
        let ws_root = dir.canonicalize().unwrap();
        let untrusted_resp = create_component_session_with_trust(
            &sessions,
            "ws1".to_string(),
            &ws_root,
            &html_path,
            &req,
            Some(vec![]),
            None,
            None,
            trusted0,
        )
        .unwrap();
        assert_eq!(untrusted_resp["scriptStatus"], "static");
        assert_eq!(untrusted_resp["inspectMode"], "static");

        // Explicitly grant trust to current SHA-256
        let (granted, _) =
            set_html_trust_in_workspace(&ws_root, "external.html", &html_path, true).unwrap();
        assert!(granted);
        let (trusted1, _) = is_html_trusted_in_workspace(&ws_root, "external.html", raw_html);
        assert!(trusted1);

        // External tamper changes bytes -> trust automatically revoked!
        let tampered = b"<!DOCTYPE html><html><body><h1>Tampered</h1><script>evil()</script></body></html>";
        std::fs::write(&html_path, tampered).unwrap();
        let (trusted_after_tamper, _) =
            is_html_trusted_in_workspace(&ws_root, "external.html", tampered);
        assert!(!trusted_after_tamper);

        // Truncated HTML (missing </html>) is flagged and refused trust grant
        let truncated = b"<!DOCTYPE html><html><body><h1>Cut off";
        std::fs::write(&html_path, truncated).unwrap();
        let (_, trunc_rep) = is_html_trusted_in_workspace(&ws_root, "external.html", truncated);
        assert!(trunc_rep.truncated && !trunc_rep.ok);
        assert!(set_html_trust_in_workspace(&ws_root, "external.html", &html_path, true).is_err());

        std::fs::remove_dir_all(dir).unwrap();
    }

    // covers: BR-PRV-DATA-004
    #[test]
    fn html_inspect_tier_decouples_probe_hash_from_doc_scripts_and_resolves_workspace_assets() {
        let dir = std::env::temp_dir().join(format!("binder-html-inspect-{}", uuid::Uuid::new_v4()));
        let nested = dir.join("reports").join("q4");
        let assets = dir.join("reports").join("assets");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::create_dir_all(&assets).unwrap();
        let html_path = nested.join("index.html");
        let raw_html = b"<!DOCTYPE html><html><body><img src=\"../assets/logo.png\"/><script>evil()</script></body></html>";
        std::fs::write(&html_path, raw_html).unwrap();
        std::fs::write(assets.join("logo.png"), b"\x89PNG").unwrap();
        std::fs::write(assets.join("doc.js"), b"window.pwn=1").unwrap();

        let ws_root = dir.canonicalize().unwrap();
        let probe_hash = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".to_string();
        let doc_hash = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=".to_string();
        let sessions = ComponentSessions::default();
        let req = CommandRequest {
            command: "prv.open_html_preview".to_string(),
            correlation_id: "c-inspect".to_string(),
            params: serde_json::json!({ "hasScript": true, "probeHash": probe_hash }),
        };
        let resp = create_component_session_with_trust(
            &sessions,
            "ws1".to_string(),
            &ws_root,
            &html_path,
            &req,
            Some(vec![doc_hash.clone()]),
            Some(probe_hash.clone()),
            None,
            false,
        )
        .unwrap();
        assert_eq!(resp["scriptStatus"], "static");
        assert_eq!(resp["inspectMode"], "inspect");
        let url = resp["url"].as_str().unwrap();
        assert!(url.ends_with("/reports/q4/index.html"), "unexpected url: {url}");

        let id = uuid::Uuid::parse_str(resp["id"].as_str().unwrap()).unwrap();
        let session = sessions.0.lock().unwrap().get(&id).unwrap().clone();
        // Relative ../assets/logo.png resolves cleanly via workspace-rooted URL segments!
        assert_eq!(
            component_asset(&session, &["reports", "assets", "logo.png"]).unwrap().0,
            "image/png"
        );
        // Document JS remains strictly blocked in inspect tier (scripts == false).
        assert!(component_asset(&session, &["reports", "assets", "doc.js"]).is_none());
        // Hidden workspace files remain strictly blocked.
        std::fs::create_dir_all(dir.join(".binder")).unwrap();
        std::fs::write(dir.join(".binder").join("secret.css"), b"body{}").unwrap();
        assert!(component_asset(&session, &[".binder", "secret.css"]).is_none());

        // Inspect-tier CSP permits ONLY the single editor probe hash (no origin, no doc hash, no unsafe-inline).
        let inspect_csp = build_component_csp(
            "binder-preview://localhost/test/",
            false,
            Some(&[doc_hash.clone()]),
            Some(&probe_hash),
        );
        let inspect_script_src = inspect_csp
            .split(';')
            .map(str::trim)
            .find(|d| d.starts_with("script-src "))
            .unwrap();
        assert_eq!(inspect_script_src, format!("script-src 'sha256-{probe_hash}'"));
        assert!(!inspect_script_src.contains(&doc_hash));
        assert!(!inspect_script_src.contains("'unsafe-inline'"));

        // Run-tier CSP permits origin + doc hashes + probe hash.
        let run_csp = build_component_csp(
            "binder-preview://localhost/test/",
            true,
            Some(&[doc_hash.clone()]),
            Some(&probe_hash),
        );
        assert!(run_csp.contains(&format!(
            "script-src binder-preview://localhost/test/ 'sha256-{doc_hash}' 'sha256-{probe_hash}';"
        )));

        // Auto-retrust on explicit save: untrusted stays untrusted; trusted updates SHA-256; truncated revokes.
        assert!(!retrust_html_if_already_trusted(&ws_root, "reports/q4/index.html", raw_html).unwrap());
        set_html_trust_in_workspace(&ws_root, "reports/q4/index.html", &html_path, true).unwrap();
        let updated = b"<!DOCTYPE html><html><body><h1>Updated</h1></body></html>";
        assert!(retrust_html_if_already_trusted(&ws_root, "reports/q4/index.html", updated).unwrap());
        assert!(is_html_trusted_in_workspace(&ws_root, "reports/q4/index.html", updated).0);
        let broken = b"<!DOCTYPE html><html><body><h1>Truncated";
        assert!(!retrust_html_if_already_trusted(&ws_root, "reports/q4/index.html", broken).unwrap());
        assert!(!is_html_trusted_in_workspace(&ws_root, "reports/q4/index.html", updated).0);

        std::fs::remove_dir_all(dir).unwrap();
    }
}
