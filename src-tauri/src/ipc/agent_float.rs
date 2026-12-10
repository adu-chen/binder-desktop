//! 系统级独立悬浮 Agent 会话窗口管理（Tauri `WebviewWindow`）。
//!
//! 设计要点：
//! - 每个悬浮会话对应唯一窗口标签 `agent-float-<sanitized_session_id>`，杜绝同一会话重复弹出；
//! - 主窗口（`main`）保持单一前端状态权威，悬浮窗口通过 `index.html?mode=agent-float&sessionId=...`
//!   挂载轻量实时投影与动作代理，保证选区拖拽引用、Diff 联动、无头会话与编辑器上下文 100% 原样继承；
//! - 拖动悬浮窗时由 Rust 监听 `WindowEvent::Moved` 并结合主窗口顶部标题栏物理坐标判定粘合预览，
//!   松手调用 `sys.finish_agent_float_drag` 命中后发 `agent-float:redock` 并关闭悬浮窗。

use crate::ipc::{CommandRequest, IpcError};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// 悬浮 Agent 窗口标签前缀（与 `capabilities/agent-float.json` 一致）。
pub const AGENT_FLOAT_WINDOW_PREFIX: &str = "agent-float-";

/// 主窗口顶部标题栏吸附判定带高度（逻辑像素，含 8px 顶部容差）。
const TITLEBAR_SNAP_HEIGHT_LOGICAL: f64 = 56.0;
const TITLEBAR_SNAP_TOP_SLACK_LOGICAL: f64 = 8.0;

pub fn is_agent_float_window(label: &str) -> bool {
    label.starts_with(AGENT_FLOAT_WINDOW_PREFIX) && label.len() > AGENT_FLOAT_WINDOW_PREFIX.len()
}

pub fn float_window_label(session_id: &str) -> String {
    let sanitized: String = session_id
        .trim()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    format!("{AGENT_FLOAT_WINDOW_PREFIX}{sanitized}")
}

fn percent_encode_query_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.as_bytes() {
        let ch = *byte as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// 纯几何计算：优先基于松手瞬间的系统鼠标逻辑坐标与抓取偏移计算悬浮窗左上角，
/// 保证新窗口直接出现在鼠标停留位置且标题栏处于屏幕可视区域内。
pub(crate) fn resolve_detach_position(
    cursor_logical: Option<(f64, f64)>,
    fallback_logical: Option<(f64, f64)>,
    grab_offset_x: f64,
    grab_offset_y: f64,
    width: f64,
    height: f64,
    monitor_logical_bounds: Option<(f64, f64, f64, f64)>,
) -> Option<(f64, f64)> {
    let gx = grab_offset_x.clamp(48.0, (width - 48.0).max(48.0));
    let gy = grab_offset_y.clamp(12.0, 36.0);
    let (mut px, mut py) = if let Some((cx, cy)) = cursor_logical {
        (cx - gx, cy - gy)
    } else {
        fallback_logical?
    };
    if !px.is_finite() || !py.is_finite() {
        return None;
    }
    if let Some((mx, my, mw, mh)) = monitor_logical_bounds {
        let min_x = mx - width + 120.0;
        let max_x = mx + mw - 120.0;
        let min_y = my;
        let max_y = (my + mh - 80.0).max(min_y);
        px = px.clamp(min_x, max_x.max(min_x));
        py = py.clamp(min_y, max_y);
        let _ = height;
    }
    Some((px, py))
}

/// 纯几何判定：给定物理坐标 `(px, py)` 是否落入主窗口顶部任意标题栏区域。
pub(crate) fn point_in_titlebar_band(
    px: f64,
    py: f64,
    main_x: f64,
    main_y: f64,
    main_w: f64,
    scale: f64,
) -> bool {
    if main_w <= 0.0 || scale <= 0.0 {
        return false;
    }
    let min_x = main_x;
    let max_x = main_x + main_w;
    let min_y = main_y - TITLEBAR_SNAP_TOP_SLACK_LOGICAL * scale;
    let max_y = main_y + TITLEBAR_SNAP_HEIGHT_LOGICAL * scale;
    px >= min_x && px <= max_x && py >= min_y && py <= max_y
}

/// 读取系统鼠标物理坐标；Tauri `MockRuntime::cursor_position` 未实现（直接 `unimplemented!`），
/// 单元测试期回退 `None` 以走既有 fallback 坐标路径，生产构建行为不变。
fn query_cursor_position<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<(f64, f64)> {
    #[cfg(test)]
    {
        let _ = app;
        None
    }
    #[cfg(not(test))]
    {
        app.cursor_position().ok().map(|p| (p.x, p.y))
    }
}

#[derive(Default)]
pub struct AgentFloatHub {
    /// `window_label -> session_id`
    windows: Mutex<HashMap<String, String>>,
    /// `window_label -> last_emitted_dock_preview`
    preview_active: Mutex<HashMap<String, bool>>,
    /// 正在从停靠区拖出跟随鼠标的窗口集合（拖出期间抑制顶部吸附预览）。
    detaching_windows: Mutex<HashSet<String>>,
}

impl AgentFloatHub {
    fn session_id_for_label(&self, label: &str) -> Option<String> {
        self.windows
            .lock()
            .ok()
            .and_then(|map| map.get(label).cloned())
    }

    fn set_preview_state(&self, label: &str, active: bool) -> bool {
        let Ok(mut map) = self.preview_active.lock() else {
            return false;
        };
        let prev = map.insert(label.to_string(), active).unwrap_or(false);
        prev != active
    }

    fn clear_preview_state(&self, label: &str) -> bool {
        self.preview_active
            .lock()
            .ok()
            .and_then(|mut map| map.remove(label))
            .unwrap_or(false)
    }

    fn is_over_main_titlebar<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        float_label: &str,
    ) -> Option<bool> {
        let main_win = app.get_webview_window("main")?;
        let main_pos = main_win.outer_position().ok()?;
        let main_size = main_win.outer_size().ok()?;
        let scale = main_win.scale_factor().unwrap_or(1.0);

        let (px, py) = query_cursor_position(app).or_else(|| {
                let float_win = app.get_webview_window(float_label)?;
                let pos = float_win.outer_position().ok()?;
                let size = float_win.outer_size().ok()?;
                Some((
                    pos.x as f64 + (size.width as f64) * 0.5,
                    pos.y as f64 + 18.0 * scale,
                ))
            })?;

        Some(point_in_titlebar_band(
            px,
            py,
            main_pos.x as f64,
            main_pos.y as f64,
            main_size.width as f64,
            scale,
        ))
    }

    /// 拖动悬浮窗过程中实时检测鼠标是否进入主窗口顶部任意标题栏区域，仅在边界变化时发预览事件。
    pub fn handle_window_moved<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        window_label: &str,
    ) {
        if !is_agent_float_window(window_label) {
            return;
        }
        if self
            .detaching_windows
            .lock()
            .ok()
            .is_some_and(|set| set.contains(window_label))
        {
            return;
        }
        let Some(session_id) = self.session_id_for_label(window_label) else {
            return;
        };
        let hit = self.is_over_main_titlebar(app, window_label).unwrap_or(false);
        if self.set_preview_state(window_label, hit) {
            let _ = app.emit_to(
                "main",
                "agent-float:dock-preview",
                json!({
                    "active": hit,
                    "sessionId": session_id,
                    "windowLabel": window_label,
                }),
            );
        }
    }

    /// 悬浮窗被关闭/销毁（点 `×` 或系统红灯关闭）时清理映射并通知主窗口清除打开状态。
    pub fn handle_window_destroyed<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        window_label: &str,
    ) {
        if !is_agent_float_window(window_label) {
            return;
        }
        let session_id = self
            .windows
            .lock()
            .ok()
            .and_then(|mut map| map.remove(window_label));
        if let Ok(mut detaching) = self.detaching_windows.lock() {
            detaching.remove(window_label);
        }
        let was_preview = self.clear_preview_state(window_label);
        if was_preview {
            let _ = app.emit_to(
                "main",
                "agent-float:dock-preview",
                json!({
                    "active": false,
                    "sessionId": session_id.as_deref().unwrap_or(""),
                    "windowLabel": window_label,
                }),
            );
        }
        if let Some(session_id) = session_id {
            let _ = app.emit_to(
                "main",
                "agent-float:closed",
                json!({
                    "sessionId": session_id,
                    "windowLabel": window_label,
                }),
            );
        }
    }

    /// 关闭所有悬浮 Agent 窗口（主窗口关闭或工作区切换时调用）。
    pub fn close_all<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>) {
        let labels: Vec<String> = self
            .windows
            .lock()
            .ok()
            .map(|mut map| map.drain().map(|(k, _)| k).collect())
            .unwrap_or_default();
        if let Ok(mut preview) = self.preview_active.lock() {
            preview.clear();
        }
        if let Ok(mut detaching) = self.detaching_windows.lock() {
            detaching.clear();
        }
        for label in labels {
            if let Some(win) = app.get_webview_window(&label) {
                let _ = win.destroy();
            }
        }
    }

    fn cursor_and_monitor_logical<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
    ) -> (Option<(f64, f64)>, Option<(f64, f64, f64, f64)>) {
        let fallback_scale = app
            .get_webview_window("main")
            .and_then(|w| w.scale_factor().ok())
            .filter(|s| *s > 0.0)
            .unwrap_or(1.0);
        let Some((cursor_x, cursor_y)) = query_cursor_position(app) else {
            return (None, None);
        };
        if let Ok(monitors) = app.available_monitors() {
            for monitor in monitors {
                let pos = monitor.position();
                let size = monitor.size();
                let left = pos.x as f64;
                let top = pos.y as f64;
                let right = left + size.width as f64;
                let bottom = top + size.height as f64;
                if cursor_x >= left && cursor_x <= right && cursor_y >= top && cursor_y <= bottom {
                    let scale = monitor.scale_factor();
                    let safe_scale = if scale > 0.0 { scale } else { fallback_scale };
                    return (
                        Some((cursor_x / safe_scale, cursor_y / safe_scale)),
                        Some((
                            left / safe_scale,
                            top / safe_scale,
                            size.width as f64 / safe_scale,
                            size.height as f64 / safe_scale,
                        )),
                    );
                }
            }
        }
        (
            Some((cursor_x / fallback_scale, cursor_y / fallback_scale)),
            None,
        )
    }

    fn reposition_window_to_cursor<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        win: &tauri::WebviewWindow<R>,
        grab_offset_x: Option<f64>,
        grab_offset_y: Option<f64>,
        x: Option<f64>,
        y: Option<f64>,
    ) -> Option<(f64, f64)> {
        let scale = win.scale_factor().ok().filter(|s| *s > 0.0).unwrap_or(1.0);
        let (w, h) = win
            .outer_size()
            .ok()
            .map(|sz| (sz.width as f64 / scale, sz.height as f64 / scale))
            .unwrap_or((640.0, 480.0));
        let (cursor_logical, monitor_bounds) = self.cursor_and_monitor_logical(app);
        let fallback_logical = match (x, y) {
            (Some(px), Some(py)) if px.is_finite() && py.is_finite() => Some((px, py)),
            _ => None,
        };
        let resolved = resolve_detach_position(
            cursor_logical,
            fallback_logical,
            grab_offset_x.unwrap_or(w * 0.5),
            grab_offset_y.unwrap_or(20.0),
            w,
            h,
            monitor_bounds,
        )?;
        let _ = win.set_position(tauri::LogicalPosition::new(resolved.0, resolved.1));
        Some(resolved)
    }

    pub fn detach_window<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        session_id: &str,
        title: &str,
        x: Option<f64>,
        y: Option<f64>,
        width: f64,
        height: f64,
        grab_offset_x: Option<f64>,
        grab_offset_y: Option<f64>,
        dragging: bool,
    ) -> Result<Value, IpcError> {
        let session_id = session_id.trim();
        if session_id.is_empty() {
            return Err(IpcError::new(
                "SYS_AGENT_FLOAT_SESSION_REQUIRED",
                "缺少会话标识 sessionId",
                false,
                false,
            ));
        }
        let label = float_window_label(session_id);
        if let Some(existing) = app.get_webview_window(&label) {
            if let Ok(mut map) = self.windows.lock() {
                map.insert(label.clone(), session_id.to_string());
            }
            if dragging {
                if let Ok(mut detaching) = self.detaching_windows.lock() {
                    detaching.insert(label.clone());
                }
                let _ = existing.set_always_on_top(true);
                let _ = self.reposition_window_to_cursor(
                    app,
                    &existing,
                    grab_offset_x,
                    grab_offset_y,
                    x,
                    y,
                );
                let _ = existing.unminimize();
                let _ = existing.show();
            } else {
                let _ = existing.unminimize();
                let _ = existing.show();
                let _ = existing.set_focus();
            }
            return Ok(json!({
                "windowLabel": label,
                "sessionId": session_id,
                "alreadyOpen": true,
            }));
        }

        let clamped_w = width.clamp(360.0, 960.0);
        let clamped_h = height.clamp(270.0, 1100.0);
        let url = format!(
            "index.html?mode=agent-float&sessionId={}",
            percent_encode_query_value(session_id)
        );
        let window_title = if title.trim().is_empty() {
            "Agent 会话".to_string()
        } else {
            format!("{} · Binder", title.trim())
        };

        let (cursor_logical, monitor_bounds) = self.cursor_and_monitor_logical(app);
        let fallback_logical = match (x, y) {
            (Some(px), Some(py)) if px.is_finite() && py.is_finite() => Some((px, py)),
            _ => None,
        };
        let resolved_pos = resolve_detach_position(
            cursor_logical,
            fallback_logical,
            grab_offset_x.unwrap_or(clamped_w * 0.5),
            grab_offset_y.unwrap_or(20.0),
            clamped_w,
            clamped_h,
            monitor_bounds,
        );

        // 拖出中：always_on_top(true) 确保悬浮窗始终浮在主窗上方，focused(false) 避免抢走主窗指针捕获。
        let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
            .title(window_title)
            .inner_size(clamped_w, clamped_h)
            .min_inner_size(360.0, 270.0)
            .resizable(true)
            .decorations(true)
            .always_on_top(dragging)
            .focused(!dragging)
            .visible(true);

        if let Some((px, py)) = resolved_pos {
            builder = builder.position(px, py);
        }

        #[cfg(target_os = "macos")]
        {
            builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true);
        }

        if dragging {
            if let Ok(mut detaching) = self.detaching_windows.lock() {
                detaching.insert(label.clone());
            }
        }

        let win = builder.build().map_err(|e| {
            if dragging {
                if let Ok(mut detaching) = self.detaching_windows.lock() {
                    detaching.remove(&label);
                }
            }
            IpcError::new(
                "SYS_AGENT_FLOAT_CREATE_FAILED",
                &format!("创建独立悬浮 Agent 窗口失败: {e}"),
                true,
                false,
            )
        })?;
        let _ = win.unminimize();
        let _ = win.show();
        if !dragging {
            let _ = win.set_focus();
        }

        if let Ok(mut map) = self.windows.lock() {
            map.insert(label.clone(), session_id.to_string());
        }

        Ok(json!({
            "windowLabel": label,
            "sessionId": session_id,
            "alreadyOpen": false,
        }))
    }

    /// 拖出过程中跟随系统鼠标实时更新悬浮窗位置。
    pub fn move_window<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        session_id: &str,
        grab_offset_x: Option<f64>,
        grab_offset_y: Option<f64>,
        x: Option<f64>,
        y: Option<f64>,
    ) -> Result<Value, IpcError> {
        let label = float_window_label(session_id);
        let Some(win) = app.get_webview_window(&label) else {
            return Ok(json!({ "moved": false, "windowLabel": label }));
        };
        let moved = self.reposition_window_to_cursor(app, &win, grab_offset_x, grab_offset_y, x, y);
        Ok(json!({
            "moved": moved.is_some(),
            "windowLabel": label,
            "x": moved.map(|p| p.0),
            "y": moved.map(|p| p.1),
        }))
    }

    pub fn focus_window<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        session_id: &str,
    ) -> Result<Value, IpcError> {
        let label = float_window_label(session_id);
        let Some(win) = app.get_webview_window(&label) else {
            return Ok(json!({ "focused": false, "windowLabel": label }));
        };
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        Ok(json!({ "focused": true, "windowLabel": label }))
    }

    pub fn close_window<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        session_id: &str,
    ) -> Result<Value, IpcError> {
        let label = float_window_label(session_id);
        let existed = app.get_webview_window(&label).is_some();
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.destroy();
        }
        // 若 destroy 未及时触发 Destroyed 回调，确保 hub 状态一致清理。
        self.handle_window_destroyed(app, &label);
        Ok(json!({ "closed": existed, "windowLabel": label }))
    }

    pub fn finish_drag<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        window_label: &str,
        session_id: &str,
        allow_redock: bool,
        grab_offset_x: Option<f64>,
        grab_offset_y: Option<f64>,
        x: Option<f64>,
        y: Option<f64>,
    ) -> Result<Value, IpcError> {
        let resolved_label = if window_label.trim().is_empty() {
            float_window_label(session_id)
        } else {
            window_label.trim().to_string()
        };
        let resolved_session = if session_id.trim().is_empty() {
            self.session_id_for_label(&resolved_label)
                .unwrap_or_default()
        } else {
            session_id.trim().to_string()
        };

        if let Ok(mut detaching) = self.detaching_windows.lock() {
            detaching.remove(&resolved_label);
        }
        let was_preview = self.clear_preview_state(&resolved_label);

        if !allow_redock {
            if was_preview {
                let _ = app.emit_to(
                    "main",
                    "agent-float:dock-preview",
                    json!({
                        "active": false,
                        "sessionId": resolved_session,
                        "windowLabel": resolved_label,
                    }),
                );
            }
            if let Some(win) = app.get_webview_window(&resolved_label) {
                let _ = self.reposition_window_to_cursor(
                    app,
                    &win,
                    grab_offset_x,
                    grab_offset_y,
                    x,
                    y,
                );
                let _ = win.set_always_on_top(false);
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            return Ok(json!({
                "redocked": false,
                "sessionId": resolved_session,
                "windowLabel": resolved_label,
            }));
        }

        let over_titlebar = self.is_over_main_titlebar(app, &resolved_label);
        // 优先使用松手瞬间实时坐标；仅当坐标不可得时才回落到最近预览态，防止拖离标题栏后误粘合。
        let should_redock = over_titlebar.unwrap_or(was_preview);

        let _ = app.emit_to(
            "main",
            "agent-float:dock-preview",
            json!({
                "active": false,
                "sessionId": resolved_session,
                "windowLabel": resolved_label,
            }),
        );

        if should_redock && !resolved_session.is_empty() {
            // 先移除映射，防止 destroy 后再触发重复 `agent-float:closed` 事件把刚粘合的会话清掉。
            if let Ok(mut map) = self.windows.lock() {
                map.remove(&resolved_label);
            }
            let _ = app.emit_to(
                "main",
                "agent-float:redock",
                json!({
                    "sessionId": resolved_session,
                    "windowLabel": resolved_label,
                }),
            );
            if let Some(win) = app.get_webview_window(&resolved_label) {
                let _ = win.destroy();
            }
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.set_focus();
            }
            return Ok(json!({
                "redocked": true,
                "sessionId": resolved_session,
                "windowLabel": resolved_label,
            }));
        }

        Ok(json!({
            "redocked": false,
            "sessionId": resolved_session,
            "windowLabel": resolved_label,
        }))
    }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-008
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=CommandRequest(sys.detach_agent_windowParams) | out=DetachWindowResult(windowLabelSessionIdAlreadyOpen)OrUnifiedIpcError | effect=IPC-sys.detach_agent_window | does_not=acceptUnregisteredCommandOrSkipCommandEnvelope
 */
pub(crate) fn route_detach_agent_window<R: tauri::Runtime>(
    request: &CommandRequest,
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let hub = app.state::<AgentFloatHub>();
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let title = request
        .params
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let x = request.params.get("x").and_then(|v| v.as_f64());
    let y = request.params.get("y").and_then(|v| v.as_f64());
    let width = request
        .params
        .get("width")
        .and_then(|v| v.as_f64())
        .unwrap_or(640.0);
    let height = request
        .params
        .get("height")
        .and_then(|v| v.as_f64())
        .unwrap_or(480.0);
    let grab_offset_x = request.params.get("grabOffsetX").and_then(|v| v.as_f64());
    let grab_offset_y = request.params.get("grabOffsetY").and_then(|v| v.as_f64());
    let dragging = request
        .params
        .get("dragging")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    hub.detach_window(
        app,
        session_id,
        title,
        x,
        y,
        width,
        height,
        grab_offset_x,
        grab_offset_y,
        dragging,
    )
}

pub(crate) fn route_move_agent_window<R: tauri::Runtime>(
    request: &CommandRequest,
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let hub = app.state::<AgentFloatHub>();
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let grab_offset_x = request.params.get("grabOffsetX").and_then(|v| v.as_f64());
    let grab_offset_y = request.params.get("grabOffsetY").and_then(|v| v.as_f64());
    let x = request.params.get("x").and_then(|v| v.as_f64());
    let y = request.params.get("y").and_then(|v| v.as_f64());
    hub.move_window(app, session_id, grab_offset_x, grab_offset_y, x, y)
}

pub(crate) fn route_focus_agent_window<R: tauri::Runtime>(
    request: &CommandRequest,
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let hub = app.state::<AgentFloatHub>();
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    hub.focus_window(app, session_id)
}

pub(crate) fn route_close_agent_window<R: tauri::Runtime>(
    request: &CommandRequest,
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let hub = app.state::<AgentFloatHub>();
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    hub.close_window(app, session_id)
}

pub(crate) fn route_finish_agent_float_drag<R: tauri::Runtime>(
    request: &CommandRequest,
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let hub = app.state::<AgentFloatHub>();
    let window_label = request
        .params
        .get("windowLabel")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let session_id = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let allow_redock = request
        .params
        .get("allowRedock")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let grab_offset_x = request.params.get("grabOffsetX").and_then(|v| v.as_f64());
    let grab_offset_y = request.params.get("grabOffsetY").and_then(|v| v.as_f64());
    let x = request.params.get("x").and_then(|v| v.as_f64());
    let y = request.params.get("y").and_then(|v| v.as_f64());
    hub.finish_drag(
        app,
        window_label,
        session_id,
        allow_redock,
        grab_offset_x,
        grab_offset_y,
        x,
        y,
    )
}

pub(crate) fn route_close_all_agent_windows<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let hub = app.state::<AgentFloatHub>();
    hub.close_all(app);
    Ok(json!({ "closedAll": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn float_window_label_sanitizes_and_detects_prefix() {
        let label = float_window_label("s-123/abc:def");
        assert_eq!(label, "agent-float-s-123_abc_def");
        assert!(is_agent_float_window(&label));
        assert!(!is_agent_float_window("main"));
        assert!(!is_agent_float_window("agent-float-"));
    }

    #[test]
    fn titlebar_band_hit_test_matches_top_strip_only() {
        // 主窗位于 (100, 50)，宽 1200，scale=2.0 -> 顶部吸附带 y ∈ [34, 162]，x ∈ [100, 1300]
        assert!(point_in_titlebar_band(400.0, 90.0, 100.0, 50.0, 1200.0, 2.0));
        assert!(point_in_titlebar_band(1280.0, 50.0, 100.0, 50.0, 1200.0, 2.0));
        // 低于标题栏区域不命中
        assert!(!point_in_titlebar_band(400.0, 220.0, 100.0, 50.0, 1200.0, 2.0));
        // 主窗口横向范围外不命中
        assert!(!point_in_titlebar_band(50.0, 90.0, 100.0, 50.0, 1200.0, 2.0));
    }

    #[test]
    fn percent_encode_preserves_safe_chars_and_escapes_reserved() {
        assert_eq!(percent_encode_query_value("s-1_a.b"), "s-1_a.b");
        assert_eq!(percent_encode_query_value("a b&c=1"), "a%20b%26c%3D1");
    }

    #[test]
    fn detach_position_prefers_os_cursor_and_clamps_to_monitor() {
        let pos = resolve_detach_position(
            Some((820.0, 300.0)),
            Some((0.0, 900.0)),
            200.0,
            20.0,
            420.0,
            680.0,
            Some((0.0, 0.0, 1440.0, 900.0)),
        );
        assert_eq!(pos, Some((620.0, 280.0)));
    }

    fn make_req(command: &str, params: Value) -> CommandRequest {
        CommandRequest {
            command: command.to_string(),
            correlation_id: "test-corr".to_string(),
            params,
        }
    }

    // covers: BR-SYS-DATA-003
    #[test]
    fn float_routes_cover_detach_move_focus_drag_redock_and_close_lifecycle() {
        let app = tauri::test::mock_builder()
            .manage(AgentFloatHub::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let handle = app.handle();

        // 1) 空 sessionId 必须返回明确错误码
        let empty_err = route_detach_agent_window(
            &make_req("sys.detach_agent_window", json!({ "sessionId": "   " })),
            handle,
        )
        .unwrap_err();
        assert_eq!(empty_err.code, "SYS_AGENT_FLOAT_SESSION_REQUIRED");

        // 2) 首次 detach 建窗并登记 hub，二次 detach 幂等返回 alreadyOpen=true
        let first = route_detach_agent_window(
            &make_req(
                "sys.detach_agent_window",
                json!({
                    "sessionId": "s-1",
                    "title": "测试会话",
                    "x": 300.0,
                    "y": 120.0,
                    "width": 520.0,
                    "height": 640.0,
                    "dragging": true
                }),
            ),
            handle,
        )
        .unwrap();
        assert_eq!(first["alreadyOpen"], false);
        assert_eq!(first["windowLabel"], "agent-float-s-1");
        assert_eq!(first["sessionId"], "s-1");
        assert!(handle.get_webview_window("agent-float-s-1").is_some());

        let second = route_detach_agent_window(
            &make_req("sys.detach_agent_window", json!({ "sessionId": "s-1" })),
            handle,
        )
        .unwrap();
        assert_eq!(second["alreadyOpen"], true);
        assert_eq!(second["windowLabel"], "agent-float-s-1");

        // 3) move / focus：已打开会话成功，不存在会话返回 false
        let moved = route_move_agent_window(
            &make_req(
                "sys.move_agent_window",
                json!({ "sessionId": "s-1", "x": 420.0, "y": 160.0 }),
            ),
            handle,
        )
        .unwrap();
        assert_eq!(moved["moved"], true);
        assert_eq!(moved["windowLabel"], "agent-float-s-1");

        let missing_move = route_move_agent_window(
            &make_req(
                "sys.move_agent_window",
                json!({ "sessionId": "s-missing", "x": 100.0, "y": 100.0 }),
            ),
            handle,
        )
        .unwrap();
        assert_eq!(missing_move["moved"], false);

        let focused = route_focus_agent_window(
            &make_req("sys.focus_agent_window", json!({ "sessionId": "s-1" })),
            handle,
        )
        .unwrap();
        assert_eq!(focused["focused"], true);
        let missing_focus = route_focus_agent_window(
            &make_req("sys.focus_agent_window", json!({ "sessionId": "s-missing" })),
            handle,
        )
        .unwrap();
        assert_eq!(missing_focus["focused"], false);

        // 4) finish_drag：allowRedock=false 清理 detaching 集合且不吸回；预览态下 allowRedock=true 吸回并移出 hub
        let finish_no_redock = route_finish_agent_float_drag(
            &make_req(
                "sys.finish_agent_float_drag",
                json!({
                    "sessionId": "s-1",
                    "allowRedock": false,
                    "x": 450.0,
                    "y": 180.0
                }),
            ),
            handle,
        )
        .unwrap();
        assert_eq!(finish_no_redock["redocked"], false);
        {
            let hub = handle.state::<AgentFloatHub>();
            assert!(!hub.detaching_windows.lock().unwrap().contains("agent-float-s-1"));
            hub.set_preview_state("agent-float-s-1", true);
        }
        let finish_redock = route_finish_agent_float_drag(
            &make_req(
                "sys.finish_agent_float_drag",
                json!({ "sessionId": "s-1", "allowRedock": true }),
            ),
            handle,
        )
        .unwrap();
        assert_eq!(finish_redock["redocked"], true);
        assert_eq!(finish_redock["sessionId"], "s-1");
        {
            let hub = handle.state::<AgentFloatHub>();
            assert!(!hub.windows.lock().unwrap().contains_key("agent-float-s-1"));
        }

        // 5) close_window 与 close_all_agent_windows 全量回收
        route_detach_agent_window(
            &make_req("sys.detach_agent_window", json!({ "sessionId": "s-2" })),
            handle,
        )
        .unwrap();
        route_detach_agent_window(
            &make_req("sys.detach_agent_window", json!({ "sessionId": "s-3" })),
            handle,
        )
        .unwrap();

        let closed_s2 = route_close_agent_window(
            &make_req("sys.close_agent_window", json!({ "sessionId": "s-2" })),
            handle,
        )
        .unwrap();
        assert_eq!(closed_s2["closed"], true);
        {
            let hub = handle.state::<AgentFloatHub>();
            assert!(!hub.windows.lock().unwrap().contains_key("agent-float-s-2"));
        }
        let closed_missing = route_close_agent_window(
            &make_req(
                "sys.close_agent_window",
                json!({ "sessionId": "s-never-opened" }),
            ),
            handle,
        )
        .unwrap();
        assert_eq!(closed_missing["closed"], false);

        let closed_all = route_close_all_agent_windows(handle).unwrap();
        assert_eq!(closed_all["closedAll"], true);
        {
            let hub = handle.state::<AgentFloatHub>();
            assert!(hub.windows.lock().unwrap().is_empty());
        }
    }
}
