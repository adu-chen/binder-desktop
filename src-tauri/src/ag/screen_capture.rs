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
use std::time::{SystemTime, UNIX_EPOCH};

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

/// 路由 `ag.capture_screen`：截屏 → 复用暂存管道 → 返回标准 `StagedAttachmentRef`。
///
/// 与粘贴/上传图片完全同构：前端拿到句柄后走同一条附件区渲染与 `MAX_ATTACHMENTS_PER_TURN` 校验。
pub(crate) fn route_capture_screen(
    request: &CommandRequest,
    state: &AppState,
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

    let bytes = capture_screen_bytes(mode)?;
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
    fn unique_paths_do_not_collide() {
        let dir = capture_temp_dir();
        let a = unique_capture_path(&dir);
        let b = unique_capture_path(&dir);
        assert_ne!(a, b, "同一进程内连续截屏必须使用不同临时路径");
    }
}
