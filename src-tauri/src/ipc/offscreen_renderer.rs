//! AE-FOLLOWUP-03 · 无窗口自托管离屏渲染与自审计底座（OffscreenRendererHub）
//!
//! 利用 Tauri 内置辅助 WebView 窗口（`offscreen-renderer`，加载 `index.html?mode=offscreen`），
//! 在零外部重依赖（零 LibreOffice / 零 Chromium）的前提下，支持无可见窗口/未打开文件/后台标签的
//! L2 布局自审计（`ui_audit_layout`）与 L3 视觉自检（`ui_capture_visual`）。
//!
//! 关键安全与稳定性守卫：
//! - 懒启动 + 180s 空闲自动销毁，避免启动即常驻占内存；
//! - 串行队列锁（`tokio::sync::Mutex`），同一时刻仅渲染一篇文档，杜绝并发覆盖 DOM；
//! - macOS 采用屏外安全坐标（-20000, -20000）+ skip_taskbar + focusable(false) 避免 WKWebView App Nap 节流；
//! - 独立最小权限 capability（`capabilities/offscreen-renderer.json`），前端入口强制只读隔离。

use crate::ipc::IpcError;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::{Mutex as AsyncMutex, Notify};

/// 离屏渲染辅助窗口标签（与 `capabilities/offscreen-renderer.json` 一致）。
pub const OFFSCREEN_WINDOW_LABEL: &str = "offscreen-renderer";
/// 离屏前端就绪握手超时（ms）。
pub const OFFSCREEN_READY_TIMEOUT_MS: u64 = 6_000;
/// 离屏窗口空闲回收时长（秒）。
pub const OFFSCREEN_IDLE_TTL_SECS: u64 = 180;

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 离屏渲染窗口生命周期与串行调度中心（托管在 Tauri AppState 旁，零持久化）。
pub struct OffscreenRendererHub {
    /// 串行渲染锁：确保同一时刻仅一个自审计/视觉捕获任务占用离屏 DOM。
    serial_lock: Arc<AsyncMutex<()>>,
    /// 前端 `OffscreenRendererApp` 挂载完成并注册监听后置位。
    ready: Arc<AtomicBool>,
    ready_notify: Arc<Notify>,
    /// 最近一次任务完成或启动时间戳（秒），供空闲回收器判定。
    last_used_secs: Arc<AtomicU64>,
    /// 是否已启动空闲回收看门狗。
    reaper_started: Arc<AtomicBool>,
    /// 当前或最近一次关联的 AgentTurn `trace_id`（供脱离 `ACTIVE_TRACE_CTX` 的 IPC 握手与销毁埋点回填）。
    active_trace_id: Arc<StdMutex<Option<String>>>,
}

impl Default for OffscreenRendererHub {
    fn default() -> Self {
        Self {
            serial_lock: Arc::new(AsyncMutex::new(())),
            ready: Arc::new(AtomicBool::new(false)),
            ready_notify: Arc::new(Notify::new()),
            last_used_secs: Arc::new(AtomicU64::new(0)),
            reaper_started: Arc::new(AtomicBool::new(false)),
            active_trace_id: Arc::new(StdMutex::new(None)),
        }
    }
}

impl OffscreenRendererHub {
    /// 登记当前关联的 AgentTurn `trace_id`（`ag_offscreen_ready` 与窗口销毁回调位于独立任务中，
    /// 无法读取 `ACTIVE_TRACE_CTX`，通过该槽位确保 `offscreen.window_lifecycle` 不产生孤儿日志）。
    pub fn set_active_trace(&self, trace_id: Option<&str>) {
        if let Ok(mut guard) = self.active_trace_id.lock() {
            *guard = trace_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
        }
    }

    pub fn active_trace_id(&self) -> Option<String> {
        self.active_trace_id
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
    }

    /// 前端 `?mode=offscreen` 就绪握手回调（经 `ag_offscreen_ready` command 触发）。
    pub fn mark_ready(&self) {
        self.ready.store(true, Ordering::SeqCst);
        self.touch();
        self.ready_notify.notify_waiters();
        if crate::ag::dev_log::track_a_enabled() {
            let trace_id = self.active_trace_id();
            crate::ag::dev_log::emit(
                "AG_VISUAL",
                "INFO",
                trace_id.as_deref(),
                None,
                None,
                "offscreen.window_lifecycle",
                "phase=ready_handshake",
                None,
                Some(serde_json::json!({
                    "phase": "ready_handshake",
                    "offscreenUsed": true,
                })),
            );
        }
    }

    /// 刷新最近使用时间，重置空闲回收倒计时。
    pub fn touch(&self) {
        self.last_used_secs.store(now_epoch_secs(), Ordering::SeqCst);
    }

    /// 标记窗口已销毁/不可用。
    pub fn mark_closed(&self) {
        self.ready.store(false, Ordering::SeqCst);
        let trace_id = self.active_trace_id();
        if crate::ag::dev_log::track_a_enabled() {
            crate::ag::dev_log::emit(
                "AG_VISUAL",
                "INFO",
                trace_id.as_deref(),
                None,
                None,
                "offscreen.window_lifecycle",
                "phase=closed",
                None,
                Some(serde_json::json!({
                    "phase": "closed",
                    "offscreenUsed": true,
                })),
            );
        }
        self.set_active_trace(None);
    }

    pub fn is_ready(&self) -> bool {
        self.ready.load(Ordering::SeqCst)
    }

    /// 取得离屏串行渲染锁（持锁期间独占离屏 DOM，Drop 时刷新空闲时间戳）。
    pub async fn acquire_render_slot(&self) -> tokio::sync::OwnedMutexGuard<()> {
        let guard = Arc::clone(&self.serial_lock).lock_owned().await;
        self.touch();
        guard
    }

    /**
     * @GOV
     * codes:    BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-011
     * type:     EFFECT
     * chain:    SYS-UI-BRIDGE
     * rules:    BR-SYS-STATE-009
     * boundary: in=OffscreenRenderWindowDemand(callId,turnId,relPath,format) | out=ReadyHiddenOffscreenWebviewWindowOrUnifiedIpcError | effect=IPC-offscreen_render_request | caller_context=platform_runtime | does_not=show_or_focus_window_for_user_or_write_workspace_state
     */
    /// 确保 `offscreen-renderer` 窗口已创建并完成前端就绪握手（幂等、懒启动）。
    pub async fn ensure_ready<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        cancel_flag: Option<&AtomicBool>,
    ) -> Result<(), IpcError> {
        if cancel_flag.is_some_and(|f| f.load(Ordering::SeqCst)) {
            return Err(IpcError::new(
                "OFFSCREEN_RENDER_CANCELLED",
                "当前代理回合已取消，中止离屏渲染",
                false,
                false,
            ));
        }

        let existing = app.get_webview_window(OFFSCREEN_WINDOW_LABEL);
        if existing.is_some() && self.is_ready() {
            self.touch();
            return Ok(());
        }

        let cold_start_at = std::time::Instant::now();
        let mut cold_started = false;
        if existing.is_none() {
            cold_started = true;
            self.ready.store(false, Ordering::SeqCst);
            let builder = WebviewWindowBuilder::new(
                app,
                OFFSCREEN_WINDOW_LABEL,
                WebviewUrl::App("index.html?mode=offscreen".into()),
            )
            .title("Binder Offscreen Renderer")
            .inner_size(1280.0, 1600.0)
            .decorations(false)
            .shadow(false)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false);

            // macOS 上纯 visible(false) 会触发 WKWebView occlusion 节流暂停重绘，
            // 改用屏外安全坐标 + skip_taskbar + 透明不可聚焦，既维持完整渲染管线又对用户完全不可见。
            #[cfg(target_os = "macos")]
            let builder = builder
                .position(-20_000.0, -20_000.0)
                .visible(true)
                .transparent(true);

            #[cfg(not(target_os = "macos"))]
            let builder = builder.visible(false);

            builder.build().map_err(|e| {
                IpcError::new(
                    "OFFSCREEN_WINDOW_CREATE_FAILED",
                    &format!("创建无窗口离屏渲染实例失败: {e}"),
                    true,
                    false,
                )
            })?;
            self.touch();
            self.spawn_idle_reaper_if_needed(app.clone());
            if crate::ag::dev_log::track_a_enabled() {
                let trace_id = self.active_trace_id();
                crate::ag::dev_log::emit(
                    "AG_VISUAL",
                    "INFO",
                    trace_id.as_deref(),
                    None,
                    None,
                    "offscreen.window_lifecycle",
                    "phase=spawned",
                    None,
                    Some(serde_json::json!({
                        "phase": "spawned",
                        "offscreenUsed": true,
                        "offscreenColdStart": true,
                    })),
                );
            }
        }

        if self.is_ready() {
            return Ok(());
        }

        let deadline = tokio::time::Instant::now() + Duration::from_millis(OFFSCREEN_READY_TIMEOUT_MS);
        let mut poll = tokio::time::interval(Duration::from_millis(50));
        loop {
            if self.is_ready() {
                self.touch();
                if crate::ag::dev_log::track_a_enabled() && cold_started {
                    let cold_start_ms = cold_start_at.elapsed().as_millis() as u64;
                    let trace_id = self.active_trace_id();
                    crate::ag::dev_log::emit_v2(
                        "AG_VISUAL",
                        "INFO",
                        trace_id.as_deref(),
                        None,
                        None,
                        "offscreen.window_lifecycle",
                        &format!("phase=ready_complete cold_ms={cold_start_ms}"),
                        None,
                        Some(serde_json::json!({
                            "phase": "ready_complete",
                            "offscreenUsed": true,
                            "offscreenColdStart": true,
                            "coldStartMs": cold_start_ms,
                        })),
                        crate::ag::dev_log::EmitExtras {
                            duration_ms: Some(cold_start_ms),
                            ..Default::default()
                        },
                    );
                }
                return Ok(());
            }
            tokio::select! {
                _ = self.ready_notify.notified() => {
                    // 回到循环顶部统一完成 touch 与 cold_started 的 ready_complete 埋点
                }
                _ = tokio::time::sleep_until(deadline) => {
                    self.destroy_window(app);
                    return Err(IpcError::new(
                        "OFFSCREEN_READY_TIMEOUT",
                        "无窗口离屏渲染实例初始化超时，请稍后重试",
                        true,
                        false,
                    ));
                }
                _ = poll.tick() => {
                    if cancel_flag.is_some_and(|f| f.load(Ordering::SeqCst)) {
                        return Err(IpcError::new(
                            "OFFSCREEN_RENDER_CANCELLED",
                            "当前代理回合已取消，中止离屏渲染等待",
                            false,
                            false,
                        ));
                    }
                }
            }
        }
    }

    /// EMB-2-1（P2-4）：作废离屏就绪态并记录工作区切换事件。
    ///
    /// 拆出纯状态方法便于在无 Tauri `AppHandle` 的单测中验证生命周期；
    /// 在途请求由调用方取消结算，迟到响应会因 `UiBridgeHub` 的 `call_id` 校验自然丢弃。
    pub fn invalidate_state(&self, reason: &str) {
        let trace_id = self.active_trace_id();
        if crate::ag::dev_log::track_a_enabled() {
            crate::ag::dev_log::emit(
                "AG_VISUAL",
                "INFO",
                trace_id.as_deref(),
                None,
                None,
                "offscreen.window_lifecycle",
                "phase=invalidated_workspace_switch",
                None,
                Some(serde_json::json!({
                    "phase": "invalidated_workspace_switch",
                    "reason": reason,
                    "offscreenUsed": true,
                })),
            );
        }
        self.mark_closed();
    }

    /// 工作区切换时的主动清理：作废就绪态并销毁辅助窗口，避免跨工作区串档与内存常驻。
    pub fn invalidate_for_workspace_switch<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        reason: &str,
    ) {
        self.invalidate_state(reason);
        if let Some(win) = app.get_webview_window(OFFSCREEN_WINDOW_LABEL) {
            let _ = win.destroy();
        }
    }

    /// 销毁离屏辅助窗口并重置就绪态（空闲回收或主窗口关闭时调用）。
    pub fn destroy_window<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>) {
        self.mark_closed();
        if let Some(win) = app.get_webview_window(OFFSCREEN_WINDOW_LABEL) {
            let _ = win.destroy();
        }
    }

    fn spawn_idle_reaper_if_needed<R: tauri::Runtime>(&self, app: tauri::AppHandle<R>) {
        if self.reaper_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let last_used = Arc::clone(&self.last_used_secs);
        let ready = Arc::clone(&self.ready);
        let serial_lock = Arc::clone(&self.serial_lock);
        tauri::async_runtime::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(30));
            loop {
                ticker.tick().await;
                if !ready.load(Ordering::SeqCst) {
                    continue;
                }
                let last = last_used.load(Ordering::SeqCst);
                let now = now_epoch_secs();
                if last > 0 && now.saturating_sub(last) >= OFFSCREEN_IDLE_TTL_SECS {
                    // 仅在无在途渲染任务时回收，绝不打断正在进行的截图/审计
                    if let Ok(_guard) = serial_lock.try_lock() {
                        ready.store(false, Ordering::SeqCst);
                        if let Some(win) = app.get_webview_window(OFFSCREEN_WINDOW_LABEL) {
                            let _ = win.destroy();
                        }
                    }
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_switch_invalidation_clears_ready_state_and_is_idempotent() {
        let hub = OffscreenRendererHub::default();
        hub.set_active_trace(Some("trace-ws-switch"));
        hub.mark_ready();
        assert!(hub.is_ready(), "就绪前置条件");

        hub.invalidate_state("workspace_switch");
        assert!(!hub.is_ready(), "工作区切换后必须回到未就绪态，禁止跨工作区复用旧渲染面");
        assert!(hub.active_trace_id().is_none(), "作废后必须清空 trace_id，防止跨回合污染");

        // 幂等：重复作废不得 panic，也不得重新置为就绪。
        hub.invalidate_state("workspace_switch");
        assert!(!hub.is_ready());

        let snap = crate::ag::dev_log::snapshot();
        let ev = snap.entries.iter().find(|e| {
            e.summary == "phase=invalidated_workspace_switch"
                && e.meta
                    .as_ref()
                    .and_then(|m| m.get("reason"))
                    .and_then(|v| v.as_str())
                    == Some("workspace_switch")
        });
        assert!(ev.is_some(), "工作区切换必须留下 offscreen.window_lifecycle 审计事件");
    }

    #[tokio::test]
    async fn offscreen_hub_tracks_ready_state_and_serializes_render_slots() {
        let hub = OffscreenRendererHub::default();
        assert!(!hub.is_ready());
        hub.mark_ready();
        assert!(hub.is_ready());

        let guard = hub.acquire_render_slot().await;
        assert!(hub.serial_lock.try_lock().is_err(), "串行锁应阻止并发占用");
        drop(guard);
        assert!(hub.serial_lock.try_lock().is_ok(), "释放后应允许下一任务进入");

        hub.mark_closed();
        assert!(!hub.is_ready());
    }

    // covers: BR-SYS-STATE-009
    #[test]
    fn offscreen_hub_propagates_active_trace_id_to_ready_and_closed_lifecycle_events() {
        let hub = OffscreenRendererHub::default();
        assert_eq!(hub.active_trace_id(), None);

        hub.set_active_trace(Some("t-wave5-offscreen-1"));
        assert_eq!(hub.active_trace_id().as_deref(), Some("t-wave5-offscreen-1"));

        hub.mark_ready();
        assert!(hub.is_ready());
        assert_eq!(
            hub.active_trace_id().as_deref(),
            Some("t-wave5-offscreen-1"),
            "mark_ready 后应保留当前活跃 trace_id 供后续关闭埋点复用"
        );

        let snap_after_ready = crate::ag::dev_log::snapshot();
        let ready_ev = snap_after_ready
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "offscreen.window_lifecycle"
                    && e.summary == "phase=ready_handshake"
                    && e.trace_id.as_deref() == Some("t-wave5-offscreen-1")
            });
        assert!(
            ready_ev.is_some(),
            "mark_ready 应将 active_trace_id 写入 offscreen.window_lifecycle(ready_handshake)"
        );

        hub.mark_closed();
        assert!(!hub.is_ready());
        assert_eq!(
            hub.active_trace_id(),
            None,
            "mark_closed 埋点后应清空 trace_id，防止跨回合污染"
        );

        let snap_after_closed = crate::ag::dev_log::snapshot();
        let closed_ev = snap_after_closed
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "offscreen.window_lifecycle"
                    && e.summary == "phase=closed"
                    && e.trace_id.as_deref() == Some("t-wave5-offscreen-1")
            });
        assert!(
            closed_ev.is_some(),
            "mark_closed 应将 active_trace_id 写入 offscreen.window_lifecycle(closed)"
        );
    }
}
