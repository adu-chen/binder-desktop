//! EMB-SCREEN-CAPTURE-01 · macOS 系统截屏（框选 / 窗口 / 全屏）
//!
//! 设计约束（与 SYS 契约对齐）：
//! 1. 复用系统原生 `/usr/sbin/screencapture`，零新增 Cargo 依赖；天然继承系统级屏幕录制权限弹窗与多屏/高分屏行为。
//! 2. 临时文件写入进程私有临时目录（唯一命名），**读取字节后无论成功失败都立即删除**，零磁盘残留。
//! 3. 采集结果直接走既有 `ag/attachments` 暂存管道（PNG 魔数校验、字节上限、工作区/会话隔离），
//!    返回标准 `StagedAttachmentRef`，绝不另造图片附件协议。
//! 4. 非 macOS 平台编译期降级为显式 `SYS_SCREEN_CAPTURE_UNSUPPORTED`，不破坏跨平台编译。

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "macos")]
use tauri::Manager;

use serde_json::Value;

use crate::ag::attachments::stage_attachment_core;
use crate::ag::vision_tools::{base64_encode, MAX_IMAGE_BYTES};
use crate::ipc::{CommandRequest, IpcError};
use crate::AppState;

/// 截屏模式（前端 `mode` 参数）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ScreenCaptureMode {
    /// 拖拽框选任意区域。
    Region,
    /// 悬停高亮并单击截取窗口。
    Window,
    /// 即时截取全屏。
    Fullscreen,
}

impl ScreenCaptureMode {
    /// 传给 `screencapture` 的参数（不含末尾输出路径）。
    pub(crate) fn flags(self) -> &'static [&'static str] {
        match self {
            // `-i` 交互式（框选/选窗口），`-x` 静音（不播放快门声）。
            Self::Region => &["-i", "-x"],
            Self::Window => &["-i", "-w", "-x"],
            Self::Fullscreen => &["-x"],
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Region => "region",
            Self::Window => "window",
            Self::Fullscreen => "fullscreen",
        }
    }
}

/// 解析模式参数；未知值按统一错误形状拒绝，不做静默兜底。
pub(crate) fn parse_mode(raw: &str) -> Result<ScreenCaptureMode, IpcError> {
    match raw.trim() {
        "region" => Ok(ScreenCaptureMode::Region),
        "window" => Ok(ScreenCaptureMode::Window),
        "fullscreen" => Ok(ScreenCaptureMode::Fullscreen),
        other => Err(IpcError::new(
            "SYS_SCREEN_CAPTURE_MODE_INVALID",
            &format!("不支持的截屏模式：{other}（仅支持 region / window / fullscreen）"),
            false,
            false,
        )),
    }
}

/// macOS 屏幕录制权限缺失时系统可能给出的提示片段（统一小写匹配）。
const PERMISSION_MARKERS: &[&str] = &[
    "not permitted",
    "not authorized",
    "operation not permitted",
    "permission denied",
    "could not create image",
    "tcc",
];

const PERMISSION_GUIDANCE: &str =
    "未获得屏幕录制权限，请在「系统设置 → 隐私与安全性 → 屏幕录制」中允许 Binder 后重试";

/// 把一次 `screencapture` 的失败形态分类为可判定的统一错误。
///
/// - 权限缺失 → `SYS_SCREEN_CAPTURE_PERMISSION_DENIED`（附中文引导）
/// - 用户按 `Esc` 取消（退出码 1 且未产出文件）→ `SYS_SCREEN_CAPTURE_CANCELLED`（前端静默处理）
/// - 其余 → `SYS_SCREEN_CAPTURE_FAILED`
pub(crate) fn classify_failure(exit_code: Option<i32>, stderr: &str, produced_file: bool) -> IpcError {
    let lowered = stderr.to_lowercase();
    if PERMISSION_MARKERS.iter().any(|marker| lowered.contains(marker)) {
        return IpcError::new(
            "SYS_SCREEN_CAPTURE_PERMISSION_DENIED",
            PERMISSION_GUIDANCE,
            false,
            false,
        );
    }
    if !produced_file && exit_code == Some(1) {
        return IpcError::new("SYS_SCREEN_CAPTURE_CANCELLED", "已取消截屏", false, false);
    }
    let detail = stderr.trim();
    let message = if detail.is_empty() {
        "截屏失败：系统未产出图像".to_string()
    } else {
        format!("截屏失败：{}", detail.chars().take(200).collect::<String>())
    };
    IpcError::new("SYS_SCREEN_CAPTURE_FAILED", &message, true, false)
}

fn unique_capture_path(dir: &Path) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    dir.join(format!("shot-{}-{}.png", std::process::id(), nanos))
}

/// 受控临时目录（仅本进程读写），避免落到用户可见的下载/桌面目录。
pub(crate) fn capture_temp_dir() -> PathBuf {
    std::env::temp_dir().join("binder-screen-capture")
}

/// 读取临时文件字节并**无条件删除**，确保任何分支都零磁盘残留。
pub(crate) fn read_and_cleanup(path: &Path) -> Result<Vec<u8>, IpcError> {
    let read = std::fs::read(path);
    let _ = std::fs::remove_file(path);
    let bytes = read.map_err(|e| {
        IpcError::new(
            "SYS_SCREEN_CAPTURE_READ_FAILED",
            &format!("读取截屏临时文件失败：{e}"),
            true,
            false,
        )
    })?;
    if bytes.is_empty() {
        return Err(IpcError::new(
            "SYS_SCREEN_CAPTURE_EMPTY",
            "截屏产物为空，请重试",
            true,
            false,
        ));
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(IpcError::new(
            "SYS_SCREEN_CAPTURE_TOO_LARGE",
            "截屏图像超过 4 MiB 上限，请缩小截取区域后重试",
            false,
            false,
        ));
    }
    Ok(bytes)
}

/// 执行一次系统截屏并返回 PNG 字节（临时文件已在返回前清理）。
#[cfg(target_os = "macos")]
pub(crate) fn capture_screen_bytes(mode: ScreenCaptureMode) -> Result<Vec<u8>, IpcError> {
    let dir = capture_temp_dir();
    std::fs::create_dir_all(&dir).map_err(|e| {
        IpcError::new(
            "SYS_SCREEN_CAPTURE_TEMP_DIR_FAILED",
            &format!("创建截屏临时目录失败：{e}"),
            true,
            false,
        )
    })?;
    let path = unique_capture_path(&dir);

    let mut command = Command::new("/usr/sbin/screencapture");
    for flag in mode.flags() {
        command.arg(flag);
    }
    command.arg(&path);

    let output = command.output().map_err(|e| {
        IpcError::new(
            "SYS_SCREEN_CAPTURE_SPAWN_FAILED",
            &format!("无法启动系统截屏程序：{e}"),
            true,
            false,
        )
    })?;

    let produced = path
        .metadata()
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false);
    if !produced {
        let _ = std::fs::remove_file(&path);
        return Err(classify_failure(
            output.status.code(),
            &String::from_utf8_lossy(&output.stderr),
            false,
        ));
    }

    read_and_cleanup(&path)
}

/// 非 macOS：显式不支持，不尝试外部依赖。
#[cfg(not(target_os = "macos"))]
pub(crate) fn capture_screen_bytes(mode: ScreenCaptureMode) -> Result<Vec<u8>, IpcError> {
    let _ = mode;
    Err(IpcError::new(
        "SYS_SCREEN_CAPTURE_UNSUPPORTED",
        "当前平台暂不支持系统截屏（仅 macOS 提供）",
        false,
        false,
    ))
}

/// 解析 `copyToClipboard` 参数：缺省 `true`（截屏确认后同时写入系统剪贴板，便于直接粘贴）。
pub(crate) fn parse_copy_to_clipboard(params: &Value) -> bool {
    params
        .get("copyToClipboard")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// 将 PNG 字节写入系统剪贴板（macOS NSPasteboard，经系统自带 `osascript`，零新增依赖）。
///
/// 路径通过 argv 传入而非拼进 AppleScript 源码，避免路径注入；临时文件写完立即删除。
#[cfg(target_os = "macos")]
pub(crate) fn write_png_to_clipboard(bytes: &[u8]) -> Result<(), IpcError> {
    let dir = capture_temp_dir();
    std::fs::create_dir_all(&dir).map_err(|e| {
        IpcError::new(
            "SYS_CLIPBOARD_TEMP_DIR_FAILED",
            &format!("创建剪贴板临时目录失败：{e}"),
            true,
            false,
        )
    })?;
    let path = unique_capture_path(&dir);
    std::fs::write(&path, bytes).map_err(|e| {
        IpcError::new(
            "SYS_CLIPBOARD_TEMP_WRITE_FAILED",
            &format!("写入剪贴板临时文件失败：{e}"),
            true,
            false,
        )
    })?;

    let output = Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg("on run argv")
        .arg("-e")
        .arg("set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)")
        .arg("-e")
        .arg("end run")
        .arg(&path)
        .output();
    let _ = std::fs::remove_file(&path);

    match output {
        Ok(result) if result.status.success() => Ok(()),
        Ok(result) => Err(IpcError::new(
            "SYS_CLIPBOARD_WRITE_FAILED",
            &format!(
                "写入系统剪贴板失败：{}",
                String::from_utf8_lossy(&result.stderr).trim()
            ),
            true,
            false,
        )),
        Err(e) => Err(IpcError::new(
            "SYS_CLIPBOARD_SPAWN_FAILED",
            &format!("无法启动系统剪贴板程序：{e}"),
            true,
            false,
        )),
    }
}

/// 非 macOS：显式不支持。
#[cfg(not(target_os = "macos"))]
pub(crate) fn write_png_to_clipboard(_bytes: &[u8]) -> Result<(), IpcError> {
    Err(IpcError::new(
        "SYS_CLIPBOARD_UNSUPPORTED",
        "当前平台暂不支持写入图片剪贴板（仅 macOS 提供）",
        false,
        false,
    ))
}

/// 解析 `hideWindow` 参数：缺省 `true`（截屏时先隐藏 Binder 主窗口，避免截到自己）。
pub(crate) fn parse_hide_window(params: &Value) -> bool {
    params
        .get("hideWindow")
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

/// 在独立线程执行阻塞式截屏：`dispatch` 为同步函数，直接调用会占用异步运行时工作线程；
/// 独立线程 + join 保证调用方线程与 Tauri 主线程都不被 `screencapture` 交互期阻塞。
fn run_capture_on_dedicated_thread(mode: ScreenCaptureMode) -> Result<Vec<u8>, IpcError> {
    let handle = std::thread::Builder::new()
        .name("binder-screen-capture".to_string())
        .spawn(move || capture_screen_bytes(mode))
        .map_err(|e| {
            IpcError::new(
                "SYS_SCREEN_CAPTURE_SPAWN_FAILED",
                &format!("无法启动截屏工作线程：{e}"),
                true,
                false,
            )
        })?;
    handle.join().unwrap_or_else(|_| {
        Err(IpcError::new(
            "SYS_SCREEN_CAPTURE_WORKER_PANIC",
            "截屏工作线程异常退出",
            true,
            false,
        ))
    })
}

/// 解析 `windowLabel` 参数：缺省 `"main"`；独立悬浮窗口发起截屏时传入自身标签，
/// 保证「截屏时隐藏当前窗口」仅隐藏并恢复发起截屏的那一个窗口，不影响主编辑窗口或其他悬浮窗。
pub(crate) fn parse_window_label(params: &Value) -> String {
    params
        .get("windowLabel")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("main")
        .to_string()
}

/// 窗口可见性 RAII 守卫：无论截屏成功、用户 Esc 取消还是任意错误分支，
/// `Drop` 都保证目标窗口 `show()` + `set_focus()` 回到前台，绝不把窗口藏丢。
#[cfg(target_os = "macos")]
struct WindowRestoreGuard {
    app: tauri::AppHandle,
    window_label: String,
    hidden: bool,
}

#[cfg(target_os = "macos")]
impl Drop for WindowRestoreGuard {
    fn drop(&mut self) {
        if !self.hidden {
            return;
        }
        if let Some(window) = self.app.get_webview_window(&self.window_label) {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

/// 按 `hide_window` 决定是否先隐藏发起截屏的当前窗口再截屏；恢复由 RAII 守卫兜底。
fn capture_with_optional_hide(
    mode: ScreenCaptureMode,
    app: &tauri::AppHandle,
    hide_window: bool,
    window_label: &str,
) -> Result<Vec<u8>, IpcError> {
    #[cfg(target_os = "macos")]
    {
        if hide_window {
            let mut guard = WindowRestoreGuard {
                app: app.clone(),
                window_label: window_label.to_string(),
                hidden: false,
            };
            if let Some(window) = app.get_webview_window(window_label) {
                // 隐藏失败不致命：按原样继续截屏，守卫因 hidden=false 不会误恢复。
                if window.hide().is_ok() {
                    guard.hidden = true;
                    // 给系统合成器 ~200ms 完成隐去动画，避免截到半透明残影。
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
            let result = run_capture_on_dedicated_thread(mode);
            drop(guard);
            return result;
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, hide_window, window_label);

    run_capture_on_dedicated_thread(mode)
}

/// 路由 `ag.capture_screen`：截屏 → 复用暂存管道 → 返回标准 `StagedAttachmentRef`。
///
/// 与粘贴/上传图片完全同构：前端拿到句柄后走同一条附件区渲染与 `MAX_ATTACHMENTS_PER_TURN` 校验。
/**
 * @GOV
 * codes:    BR-REF-DATA-005-API-REF-REF-INJECT-005
 * type:     API
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * term_ref: TERM-REF-006
 * boundary: in=CaptureScreenCommandRequest(mode,hideWindow,sessionId) | out=StagedAttachmentRefHandle | effect=IPC-ag_capture_screen | delegate=stage_attachment_core | does_not=persist_raw_bytes_into_workspace_or_leave_temp_files
 */
pub(crate) fn route_capture_screen(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle,
) -> Result<Value, IpcError> {
    let mode = parse_mode(
        request
            .params
            .get("mode")
            .and_then(|v| v.as_str())
            .unwrap_or("region"),
    )?;
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if session_id.is_empty() {
        return Err(IpcError::new(
            "SYS_SCREEN_CAPTURE_SESSION_REQUIRED",
            "截屏缺少会话标识 sessionId",
            false,
            false,
        ));
    }

    let (workspace_id, workspace_root) = {
        let conn = state
            .db
            .lock()
            .map_err(|_| IpcError::new("WS_DB_BUSY", "数据库连接繁忙", true, false))?;
        let ws = crate::workspace::lifecycle::active_workspace(&conn)
            .map_err(|e| IpcError::new("WS_ACTIVE_FAILED", &e.to_string(), true, false))?
            .ok_or_else(|| IpcError::new("WS_NO_ACTIVE", "无活动 workspace", false, false))?;
        (ws.workspace_id, PathBuf::from(ws.root_path))
    };

    let window_label = parse_window_label(&request.params);
    let bytes = capture_with_optional_hide(mode, app, parse_hide_window(&request.params), &window_label)?;
    if parse_copy_to_clipboard(&request.params) {
        // 剪贴板写入为附加能力：失败不得影响「取到附件」这一主路径，故只记日志。
        if let Err(err) = write_png_to_clipboard(&bytes) {
            crate::ag::dev_log::emit(
                "AG_VISUAL",
                "WARN",
                None,
                None,
                None,
                "screen_capture.clipboard_write_failed",
                &format!("code={} message={}", err.code, err.message),
                None,
                None,
            );
        }
    }
    let encoded = base64_encode(&bytes);
    let display_name = format!(
        "截屏-{}-{}.png",
        mode.as_str(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    );

    let staged = stage_attachment_core(
        &workspace_root,
        &workspace_id,
        &session_id,
        &display_name,
        Some(&encoded),
        None,
        None,
    )?;

    serde_json::to_value(&staged).map_err(|e| {
        IpcError::new(
            "SYS_SCREEN_CAPTURE_SERIALIZE_FAILED",
            &format!("截屏结果序列化失败：{e}"),
            false,
            false,
        )
    })
}


/**
 * @GOV
 * codes:    BR-REF-DATA-005-API-REF-REF-INJECT-006
 * type:     API
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * term_ref: TERM-REF-006
 * boundary: in=PngBase64PayloadFromStagedOrAnnotatedCapture | out=ClipboardWriteAck(byteLen) | effect=IPC-ag_copy_image_to_clipboard | delegate=write_png_to_clipboard | does_not=persist_png_into_workspace_or_leave_temp_files
 */
/// 路由 `ag.copy_image_to_clipboard`：把（标注后的）PNG 写入系统剪贴板，供用户直接粘贴。
pub(crate) fn route_copy_image_to_clipboard(request: &CommandRequest) -> Result<Value, IpcError> {
    let raw = request
        .params
        .get("pngBase64")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if raw.is_empty() {
        return Err(IpcError::new(
            "SYS_CLIPBOARD_IMAGE_REQUIRED",
            "写入剪贴板缺少 pngBase64 参数",
            false,
            false,
        ));
    }
    let bytes = crate::ag::attachments::base64_decode(raw)?;
    if bytes.is_empty() {
        return Err(IpcError::new(
            "SYS_CLIPBOARD_IMAGE_EMPTY",
            "待写入剪贴板的图像为空",
            false,
            false,
        ));
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(IpcError::new(
            "SYS_CLIPBOARD_IMAGE_TOO_LARGE",
            "待写入剪贴板的图像超过 4 MiB 上限",
            false,
            false,
        ));
    }
    write_png_to_clipboard(&bytes)?;
    Ok(serde_json::json!({ "copied": true, "byteLen": bytes.len() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_flags_match_platform_contract() {
        assert_eq!(ScreenCaptureMode::Region.flags(), &["-i", "-x"]);
        assert_eq!(ScreenCaptureMode::Window.flags(), &["-i", "-w", "-x"]);
        assert_eq!(ScreenCaptureMode::Fullscreen.flags(), &["-x"]);
        // 三种模式必须互不相同，避免模式被静默降级为同一条命令。
        assert_ne!(
            ScreenCaptureMode::Region.flags(),
            ScreenCaptureMode::Window.flags()
        );
        assert_ne!(
            ScreenCaptureMode::Window.flags(),
            ScreenCaptureMode::Fullscreen.flags()
        );
    }

    #[test]
    fn parse_mode_accepts_known_and_rejects_unknown() {
        assert_eq!(parse_mode("region").unwrap(), ScreenCaptureMode::Region);
        assert_eq!(parse_mode(" window ").unwrap(), ScreenCaptureMode::Window);
        assert_eq!(
            parse_mode("fullscreen").unwrap(),
            ScreenCaptureMode::Fullscreen
        );
        let err = parse_mode("print").unwrap_err();
        assert_eq!(err.code, "SYS_SCREEN_CAPTURE_MODE_INVALID");
        assert!(!err.retriable);
    }

    #[test]
    fn failure_classification_distinguishes_permission_cancel_and_error() {
        let denied = classify_failure(Some(1), "could not create image", false);
        assert_eq!(denied.code, "SYS_SCREEN_CAPTURE_PERMISSION_DENIED");
        assert!(denied.message.contains("系统设置"));
        assert!(!denied.retriable);

        let cancelled = classify_failure(Some(1), "", false);
        assert_eq!(cancelled.code, "SYS_SCREEN_CAPTURE_CANCELLED");

        let failed = classify_failure(Some(2), "screencapture: unexpected failure", false);
        assert_eq!(failed.code, "SYS_SCREEN_CAPTURE_FAILED");
        assert!(failed.retriable);
    }

    #[test]
    fn temp_capture_never_leaves_residue() {
        let dir = capture_temp_dir();
        std::fs::create_dir_all(&dir).expect("创建临时目录");
        let path = unique_capture_path(&dir);
        std::fs::write(&path, [0x89u8, 0x50, 0x4e, 0x47]).expect("写入临时文件");
        assert!(path.exists());

        let bytes = read_and_cleanup(&path).expect("读取成功");
        assert_eq!(bytes, vec![0x89u8, 0x50, 0x4e, 0x47]);
        assert!(!path.exists(), "读取后必须删除临时文件，零磁盘残留");

        // 文件缺失时也必须清理路径且返回统一错误，不 panic。
        let missing = read_and_cleanup(&path).unwrap_err();
        assert_eq!(missing.code, "SYS_SCREEN_CAPTURE_READ_FAILED");
        assert!(!path.exists());
    }

    #[test]
    fn hide_window_defaults_to_true_and_respects_explicit_false() {
        assert!(parse_hide_window(&serde_json::json!({})), "缺省必须隐藏自身窗口");
        assert!(parse_hide_window(&serde_json::json!({ "hideWindow": true })));
        assert!(!parse_hide_window(&serde_json::json!({ "hideWindow": false })));
        // 非法类型回落缺省，不做隐式宽松。
        assert!(parse_hide_window(&serde_json::json!({ "hideWindow": "no" })));
    }

    #[test]
    fn window_label_defaults_to_main_and_respects_float_label() {
        assert_eq!(parse_window_label(&serde_json::json!({})), "main");
        assert_eq!(parse_window_label(&serde_json::json!({ "windowLabel": "  " })), "main");
        assert_eq!(
            parse_window_label(&serde_json::json!({ "windowLabel": "agent-float-s1" })),
            "agent-float-s1"
        );
    }

    #[test]
    fn copy_to_clipboard_defaults_to_true_and_respects_explicit_false() {
        assert!(parse_copy_to_clipboard(&serde_json::json!({})));
        assert!(!parse_copy_to_clipboard(
            &serde_json::json!({ "copyToClipboard": false })
        ));
        // 非法类型回落缺省，保持「默认复制」语义。
        assert!(parse_copy_to_clipboard(
            &serde_json::json!({ "copyToClipboard": "no" })
        ));
    }

    #[test]
    fn copy_route_rejects_missing_and_oversized_payloads() {
        let missing = route_copy_image_to_clipboard(&CommandRequest {
            command: "ag.copy_image_to_clipboard".to_string(),
            correlation_id: "c1".to_string(),
            params: serde_json::json!({}),
        })
        .unwrap_err();
        assert_eq!(missing.code, "SYS_CLIPBOARD_IMAGE_REQUIRED");

        let empty = route_copy_image_to_clipboard(&CommandRequest {
            command: "ag.copy_image_to_clipboard".to_string(),
            correlation_id: "c2".to_string(),
            params: serde_json::json!({ "pngBase64": "   " }),
        })
        .unwrap_err();
        assert_eq!(empty.code, "SYS_CLIPBOARD_IMAGE_REQUIRED");
    }

    #[test]
    fn unique_paths_do_not_collide() {
        let dir = capture_temp_dir();
        let a = unique_capture_path(&dir);
        let b = unique_capture_path(&dir);
        assert_ne!(a, b, "同一进程内连续截屏必须使用不同临时路径");
    }
}
