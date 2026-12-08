//! PI-AVW-01 · 后端代理反向请求前端 UI 桥接底座（SYS-UI-BRIDGE）
//!
//! 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-SYS-I-P-02 §5.2（BR-SYS-STATE-009）：
//! 后端活跃 AgentTurn 经 `ag:ui_tool_request` 向前端 `UiAgentBridge` 下发受控请求并挂起
//! 一次性回执通道；前端经注册 command `ag.ui_tool_response` 回传结果；超时或回合取消立即
//! 作废挂起通道并丢弃迟到回执，确保零副作用。

use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use tokio::sync::oneshot;

/// 下行请求事件名（A-SYS-I-P-02 §5.2）。
pub const UI_TOOL_REQUEST_EVENT: &str = "ag:ui_tool_request";
/// 无窗口离屏渲染定向请求事件名（仅由 `offscreen-renderer` 辅助窗口监听，与主窗口物理隔离）。
pub const OFFSCREEN_RENDER_REQUEST_EVENT: &str = "ag:offscreen_render_request";
/// 离屏视觉捕获完成后向主窗口同步聊天流预览缩略图的轻量事件名。
pub const VISUAL_CAPTURE_PREVIEW_EVENT: &str = "ag:visual_capture_preview";
/// 下行取消/作废通知事件名（超时或回合取消时广播，防止前端继续执行或延迟回传）。
pub const UI_TOOL_CANCEL_EVENT: &str = "ag:ui_tool_cancel";
/// 单图视觉捕获字节上限（与 `ag::vision_tools::MAX_IMAGE_BYTES` 对齐，≤ 4 MiB）。
pub const MAX_VISUAL_CAPTURE_BYTES: usize = 4 * 1024 * 1024;
/// 常规 UI 感知/命令默认超时（ms；SYS-HTML-1-1 放宽至 12s，覆盖 parse5 + iframe 探针体检 + DE 提案往返，≤ MAX 15s）。
pub const DEFAULT_UI_BRIDGE_TIMEOUT_MS: u64 = 12_000;
/// 视觉捕获默认超时（ms）。
pub const VISUAL_CAPTURE_TIMEOUT_MS: u64 = 8_000;
/// 允许设置的最大硬超时（ms）。
pub const MAX_UI_BRIDGE_TIMEOUT_MS: u64 = 15_000;

/// 反向 UI 桥接允许的操作枚举（A-SYS-I-P-01 §3.9）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UiBridgeOp {
    GetSnapshot,
    AuditLayout,
    CaptureVisual,
    ExecCommand,
    HighlightTarget,
    /// SYS-DOC-BRIDGE（S0 只读）：经前端 `edUdeBridge` 实时执行 DOCX 2.0 观测、AST 查询与 15 规则 Linter。
    UdeInspect,
    /// SYS-DOC-BRIDGE（S2 暂存试算）：经前端 `edUdeBridge` 在 `stage`/`dry_run` 模式试算复合 UDE 事务（零写盘、不改活跃视图）。
    UdeStage,
    /// HTML-UDE（S0 只读）：经前端 `edHtmlUdeBridge` 实时观测独立单文件 HTML 大纲、节点与运行态体检。
    HtmlUdeInspect,
    /// HTML-UDE（S2 暂存试算）：经前端 `edHtmlUdeBridge` 原子试算 `HtmlUdeOp[]` 并产出 DE DiffCard 载荷（零写盘）。
    HtmlUdeStage,
    /// AE-FOLLOWUP-03（S0 只读）：向主窗口查询指定文档是否存在尚未落盘的内存/无头 `LogicalState` 快照，供离屏渲染器保真自审。
    ExportHeadlessRenderSnapshot,
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-009-DATA-SYS-SYS-UI-BRIDGE-001
 * type:     DATA
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * term_ref: TERM-SYS-003
 * boundary: in=AgentUiBridgeCallArgs(callId,turnId,op,args,timeoutMs) | out=UiBridgeRequestV1AndUiBridgeResponseV1(boundedPureViewEnvelope) | does_not=persist_authority_business_state_to_workspace_db
 */
/// 后端下行至前端 `UiAgentBridge` 的请求信封（`UiBridgeRequestV1`）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiBridgeRequestV1 {
    pub call_id: String,
    pub turn_id: String,
    pub op: UiBridgeOp,
    pub args: Value,
    pub timeout_ms: u64,
    pub issued_at: i64,
}

impl UiBridgeRequestV1 {
    pub fn new(
        call_id: impl Into<String>,
        turn_id: impl Into<String>,
        op: UiBridgeOp,
        args: Value,
        timeout_ms: u64,
    ) -> Self {
        let clamped_timeout = timeout_ms.clamp(500, MAX_UI_BRIDGE_TIMEOUT_MS);
        let issued_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        Self {
            call_id: call_id.into(),
            turn_id: turn_id.into(),
            op,
            args,
            timeout_ms: clamped_timeout,
            issued_at,
        }
    }
}

/// 前端经 `ag.ui_tool_response` 回传的响应信封（`UiBridgeResponseV1`）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiBridgeResponseV1 {
    pub call_id: String,
    pub turn_id: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<IpcError>,
    #[serde(default)]
    pub deferred_by_user_lock: bool,
}

/// 后端在超时或回合取消时广播给前端的作废通知。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiBridgeCancelNoticeV1 {
    pub call_id: String,
    pub turn_id: String,
    pub reason: String,
}

struct PendingUiBridgeCall {
    turn_id: String,
    sender: oneshot::Sender<UiBridgeResponseV1>,
}

/// 反向 UI 桥接挂起通道中心（托管在 Tauri AppState 旁，零持久化）。
#[derive(Default)]
pub struct UiBridgeHub {
    pending: Mutex<HashMap<String, PendingUiBridgeCall>>,
}

impl UiBridgeHub {
    /**
     * @GOV
     * codes:    BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-002
     * type:     EFFECT
     * chain:    SYS-UI-BRIDGE
     * rules:    BR-SYS-STATE-009
     * term_ref: TERM-SYS-003
     * boundary: in=ActiveTurnUiBridgeCallRegistration(callId,turnId) | out=OneShotPendingChannelOrConflictError | does_not=execute_business_write_or_accept_duplicate_call_id
     */
    /// 登记一个一次性挂起通道；同一 `call_id` 不允许重复在途。
    pub fn register_pending(
        &self,
        call_id: &str,
        turn_id: &str,
    ) -> Result<oneshot::Receiver<UiBridgeResponseV1>, IpcError> {
        let mut guard = self.pending.lock().map_err(|_| {
            IpcError::new(
                "UI_BRIDGE_LOCK_POISONED",
                "UI 桥接通道锁异常",
                true,
                false,
            )
        })?;
        if guard.contains_key(call_id) {
            return Err(IpcError::new(
                "UI_BRIDGE_DUPLICATE_CALL",
                &format!("重复的 UI 桥接请求 call_id: {call_id}"),
                false,
                false,
            ));
        }
        let (tx, rx) = oneshot::channel();
        guard.insert(
            call_id.to_string(),
            PendingUiBridgeCall {
                turn_id: turn_id.to_string(),
                sender: tx,
            },
        );
        Ok(rx)
    }

    /**
     * @GOV
     * codes:    BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-003
     * type:     EFFECT
     * chain:    SYS-UI-BRIDGE
     * rules:    BR-SYS-STATE-009
     * term_ref: TERM-SYS-003
     * boundary: in=UiBridgeResponseV1(callId,turnId,ok,payload,error) | out=DeliveredFlag(true_when_matched_false_when_stale_dropped) | does_not=apply_late_response_after_timeout_or_cancel
     */
    /// 投递前端回执：
    /// - `call_id` 缺失（已超时、已取消或从未登记）→ 静默丢弃并返回 `Ok(false)`（零副作用）；
    /// - `turn_id` 不匹配 → 保留原通道并按协议错误拒绝；
    /// - 命中 → 唤醒挂起调用方并返回 `Ok(true)`。
    pub fn deliver_response(&self, response: UiBridgeResponseV1) -> Result<bool, IpcError> {
        let mut guard = self.pending.lock().map_err(|_| {
            IpcError::new(
                "UI_BRIDGE_LOCK_POISONED",
                "UI 桥接通道锁异常",
                true,
                false,
            )
        })?;
        let Some(existing) = guard.get(&response.call_id) else {
            if crate::ag::dev_log::track_a_enabled() {
                crate::ag::dev_log::emit(
                    "AG_VISUAL",
                    "DEBUG",
                    Some(&response.turn_id),
                    None,
                    None,
                    "ui_bridge.call_lifecycle",
                    &format!("late_dropped call={}", response.call_id),
                    None,
                    Some(serde_json::json!({
                        "callId": response.call_id,
                        "phase": "late_dropped",
                    })),
                );
            }
            return Ok(false);
        };
        if existing.turn_id != response.turn_id {
            return Err(IpcError::new(
                "UI_BRIDGE_TURN_MISMATCH",
                "UI 桥接回执与在途回合不匹配",
                false,
                false,
            ));
        }
        if let Some(entry) = guard.remove(&response.call_id) {
            let _ = entry.sender.send(response);
            return Ok(true);
        }
        Ok(false)
    }

    /// 主动移除单个挂起请求（超时/取消收尾）。
    pub fn remove_pending(&self, call_id: &str) -> bool {
        self.pending
            .lock()
            .ok()
            .and_then(|mut g| g.remove(call_id))
            .is_some()
    }

    /// 取消指定 `turn_id` 下的全部挂起请求，返回已作废的 `call_id` 列表。
    pub fn cancel_turn(&self, turn_id: &str) -> Vec<String> {
        let Ok(mut guard) = self.pending.lock() else {
            return Vec::new();
        };
        let to_remove: Vec<String> = guard
            .iter()
            .filter(|(_, v)| v.turn_id == turn_id)
            .map(|(k, _)| k.clone())
            .collect();
        for id in &to_remove {
            guard.remove(id);
        }
        to_remove
    }

    /// 取消全部在途挂起请求（工作区切换/关闭时统一收尾，防止跨工作区迟到回执干扰），
    /// 返回已作废的 `(call_id, turn_id)` 列表。
    pub fn cancel_all(&self) -> Vec<(String, String)> {
        let Ok(mut guard) = self.pending.lock() else {
            return Vec::new();
        };
        guard
            .drain()
            .map(|(call_id, entry)| (call_id, entry.turn_id))
            .collect()
    }

    #[cfg(test)]
    pub fn pending_count(&self) -> usize {
        self.pending.lock().map(|g| g.len()).unwrap_or(0)
    }
}

/// 取消指定回合在途的所有 UI 桥接请求，并向前端广播作废信号。
pub fn cancel_turn_bridge_calls<R: tauri::Runtime>(app: &tauri::AppHandle<R>, turn_id: &str) {
    let Some(hub) = app.try_state::<UiBridgeHub>() else {
        return;
    };
    let cancelled_ids = hub.cancel_turn(turn_id);
    for call_id in cancelled_ids {
        let _ = app.emit(
            UI_TOOL_CANCEL_EVENT,
            &UiBridgeCancelNoticeV1 {
                call_id,
                turn_id: turn_id.to_string(),
                reason: "turn_cancelled".to_string(),
            },
        );
    }
}

/// 取消全部在途 UI 桥接请求并向前端广播作废信号（工作区切换/关闭边界收尾）。
pub fn cancel_all_bridge_calls<R: tauri::Runtime>(app: &tauri::AppHandle<R>, reason: &str) {
    let Some(hub) = app.try_state::<UiBridgeHub>() else {
        return;
    };
    let cancelled = hub.cancel_all();
    for (call_id, turn_id) in cancelled {
        let _ = app.emit(
            UI_TOOL_CANCEL_EVENT,
            &UiBridgeCancelNoticeV1 {
                call_id,
                turn_id,
                reason: reason.to_string(),
            },
        );
    }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-004
 * type:     API
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-009
 * term_ref: TERM-SYS-003
 * boundary: in=TauriAppHandleAndUiBridgeRequestV1AndOptionalCancelFlag | out=UiBridgeResponseV1OrUnifiedIpcError(timeout,cancelled,bridgeUnavailable) | delegate=UiBridgeHub::register_pending,UiBridgeHub::remove_pending | does_not=mutate_disk_or_logical_document_state
 */
/// 后端向前端 `UiAgentBridge` 发起一次受控反向请求并异步等待回执（支持硬超时与取消轮询）。
pub async fn request_frontend<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    req: UiBridgeRequestV1,
    cancel_flag: Option<&AtomicBool>,
) -> Result<UiBridgeResponseV1, IpcError> {
    let target = app.get_webview_window("main").map(|_| "main");
    request_window(app, target, UI_TOOL_REQUEST_EVENT, req, cancel_flag).await
}

/// 主窗口未命中目标激活标签时返回 `UI_AUDIT_TARGET_NOT_ACTIVE` / `UI_CAPTURE_TARGET_NOT_ACTIVE`，
/// 属于自动切换离屏渲染的预期交接，不应在日志中误标 `WARN`。
fn ui_bridge_response_log_level(resp: &UiBridgeResponseV1) -> &'static str {
    if resp.ok {
        return "INFO";
    }
    let is_expected_offscreen_handoff = resp.error.as_ref().is_some_and(|e| {
        matches!(
            e.code.as_str(),
            "UI_AUDIT_TARGET_NOT_ACTIVE" | "UI_CAPTURE_TARGET_NOT_ACTIVE"
        )
    });
    if is_expected_offscreen_handoff {
        "INFO"
    } else {
        "WARN"
    }
}

/// 后端向指定窗口（或全局事件）发起受控反向请求并异步等待回执（供主窗口与 `offscreen-renderer` 共用）。
pub async fn request_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    target_window: Option<&str>,
    event_name: &str,
    req: UiBridgeRequestV1,
    cancel_flag: Option<&AtomicBool>,
) -> Result<UiBridgeResponseV1, IpcError> {
    if cancel_flag.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err(IpcError::new(
            "UI_BRIDGE_CANCELLED",
            "当前代理回合已取消，UI 桥接请求已作废",
            false,
            false,
        ));
    }
    let Some(hub) = app.try_state::<UiBridgeHub>() else {
        return Err(IpcError::new(
            "UI_BRIDGE_UNAVAILABLE",
            "前端 UI 桥接未就绪",
            true,
            false,
        ));
    };

    if target_window == Some(crate::ipc::offscreen_renderer::OFFSCREEN_WINDOW_LABEL)
        || req.op == UiBridgeOp::ExportHeadlessRenderSnapshot
    {
        if let Some(offscreen_hub) =
            app.try_state::<crate::ipc::offscreen_renderer::OffscreenRendererHub>()
        {
            offscreen_hub.set_active_trace(Some(&req.turn_id));
        }
    }

    let mut rx = hub.register_pending(&req.call_id, &req.turn_id)?;
    let emit_res = match target_window {
        Some(label) => app.emit_to(label, event_name, &req),
        None => app.emit(event_name, &req),
    };
    if let Err(err) = emit_res {
        hub.remove_pending(&req.call_id);
        return Err(IpcError::new(
            "UI_BRIDGE_EMIT_FAILED",
            &format!("发送前端 UI 桥接请求失败: {err}"),
            true,
            false,
        ));
    }

    let started_at = std::time::Instant::now();
    let route_label = if target_window == Some(crate::ipc::offscreen_renderer::OFFSCREEN_WINDOW_LABEL) {
        "offscreen_window"
    } else {
        "main_window"
    };
    let op_str = format!("{:?}", req.op);
    if crate::ag::dev_log::track_a_enabled() {
        crate::ag::dev_log::emit(
            "AG_VISUAL",
            "INFO",
            Some(&req.turn_id),
            None,
            None,
            "ui_bridge.call_lifecycle",
            &format!("dispatched op={op_str} route={route_label}"),
            None,
            Some(serde_json::json!({
                "callId": req.call_id,
                "uiBridgeOp": op_str,
                "route": route_label,
                "phase": "dispatched",
                "uiBridgeTimeoutMs": req.timeout_ms,
            })),
        );
    }

    let deadline = tokio::time::Instant::now() + Duration::from_millis(req.timeout_ms);
    let mut poll_interval = tokio::time::interval(Duration::from_millis(50));
    loop {
        tokio::select! {
            res = &mut rx => {
                let duration_ms = started_at.elapsed().as_millis() as u64;
                return match res {
                    Ok(resp) => {
                        if crate::ag::dev_log::track_a_enabled() {
                            crate::ag::dev_log::emit_v2(
                                "AG_VISUAL",
                                ui_bridge_response_log_level(&resp),
                                Some(&req.turn_id),
                                None,
                                None,
                                "ui_bridge.call_lifecycle",
                                &format!("responded op={op_str} ok={} ms={duration_ms}", resp.ok),
                                None,
                                Some(serde_json::json!({
                                    "callId": req.call_id,
                                    "uiBridgeOp": op_str,
                                    "route": route_label,
                                    "phase": "responded",
                                    "ok": resp.ok,
                                    "deferredByUserLock": resp.deferred_by_user_lock,
                                    "durationMs": duration_ms,
                                })),
                                crate::ag::dev_log::EmitExtras {
                                    duration_ms: Some(duration_ms),
                                    ..Default::default()
                                },
                            );
                        }
                        Ok(resp)
                    }
                    Err(_) => {
                        if crate::ag::dev_log::track_a_enabled() {
                            crate::ag::dev_log::emit(
                                "AG_VISUAL",
                                "WARN",
                                Some(&req.turn_id),
                                None,
                                None,
                                "ui_bridge.call_lifecycle",
                                &format!("cancelled op={op_str} ms={duration_ms}"),
                                None,
                                Some(serde_json::json!({
                                    "callId": req.call_id,
                                    "uiBridgeOp": op_str,
                                    "route": route_label,
                                    "phase": "cancelled",
                                    "durationMs": duration_ms,
                                })),
                            );
                        }
                        Err(IpcError::new(
                            "UI_BRIDGE_CANCELLED",
                            "UI 桥接请求已随回合取消而作废",
                            false,
                            false,
                        ))
                    }
                };
            }
            _ = tokio::time::sleep_until(deadline) => {
                hub.remove_pending(&req.call_id);
                let _ = app.emit(
                    UI_TOOL_CANCEL_EVENT,
                    &UiBridgeCancelNoticeV1 {
                        call_id: req.call_id.clone(),
                        turn_id: req.turn_id.clone(),
                        reason: "timeout".to_string(),
                    },
                );
                if crate::ag::dev_log::track_a_enabled() {
                    let duration_ms = started_at.elapsed().as_millis() as u64;
                    crate::ag::dev_log::emit(
                        "AG_VISUAL",
                        "WARN",
                        Some(&req.turn_id),
                        None,
                        None,
                        "ui_bridge.call_lifecycle",
                        &format!("timeout op={op_str} ms={duration_ms}"),
                        None,
                        Some(serde_json::json!({
                            "callId": req.call_id,
                            "uiBridgeOp": op_str,
                            "route": route_label,
                            "phase": "timeout",
                            "durationMs": duration_ms,
                        })),
                    );
                }
                return Err(IpcError::new(
                    "UI_BRIDGE_TIMEOUT",
                    &format!("前端 UI 桥接响应超过 {}ms 超时", req.timeout_ms),
                    true,
                    false,
                ));
            }
            _ = poll_interval.tick() => {
                if cancel_flag.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                    hub.remove_pending(&req.call_id);
                    let _ = app.emit(
                        UI_TOOL_CANCEL_EVENT,
                        &UiBridgeCancelNoticeV1 {
                            call_id: req.call_id.clone(),
                            turn_id: req.turn_id.clone(),
                            reason: "turn_cancelled".to_string(),
                        },
                    );
                    return Err(IpcError::new(
                        "UI_BRIDGE_CANCELLED",
                        "当前代理回合已取消，UI 桥接请求已作废",
                        false,
                        false,
                    ));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // covers: BR-SYS-DATA-009
    #[test]
    fn ui_bridge_request_clamps_timeout_and_roundtrips_json() {
        let req = UiBridgeRequestV1::new(
            "call-1",
            "turn-1",
            UiBridgeOp::GetSnapshot,
            json!({ "includeExpandedFolders": true }),
            999_999,
        );
        assert_eq!(req.timeout_ms, MAX_UI_BRIDGE_TIMEOUT_MS);
        let serialized = serde_json::to_string(&req).expect("serialize request");
        let parsed: UiBridgeRequestV1 =
            serde_json::from_str(&serialized).expect("deserialize request");
        assert_eq!(parsed.call_id, "call-1");
        assert_eq!(parsed.op, UiBridgeOp::GetSnapshot);
    }

    // covers: BR-SYS-STATE-009
    #[tokio::test]
    async fn hub_delivers_matched_response_and_rejects_turn_mismatch() {
        let hub = UiBridgeHub::default();
        let rx = hub
            .register_pending("call-ok", "turn-a")
            .expect("register pending");
        assert_eq!(hub.pending_count(), 1);

        let mismatch_err = hub
            .deliver_response(UiBridgeResponseV1 {
                call_id: "call-ok".to_string(),
                turn_id: "turn-other".to_string(),
                ok: true,
                payload: Some(json!({})),
                error: None,
                deferred_by_user_lock: false,
            })
            .expect_err("turn mismatch must be rejected");
        assert_eq!(mismatch_err.code, "UI_BRIDGE_TURN_MISMATCH");
        assert_eq!(hub.pending_count(), 1);

        let delivered = hub
            .deliver_response(UiBridgeResponseV1 {
                call_id: "call-ok".to_string(),
                turn_id: "turn-a".to_string(),
                ok: true,
                payload: Some(json!({ "activePanel": "files" })),
                error: None,
                deferred_by_user_lock: false,
            })
            .expect("deliver matched response");
        assert!(delivered);
        assert_eq!(hub.pending_count(), 0);

        let resp = rx.await.expect("receive response");
        assert!(resp.ok);
        assert_eq!(resp.payload.unwrap()["activePanel"], "files");
    }

    // covers: BR-SYS-STATE-009
    #[tokio::test]
    async fn hub_cancel_turn_invalidates_pending_and_drops_late_response_with_zero_side_effect() {
        let hub = UiBridgeHub::default();
        let rx1 = hub.register_pending("call-1", "turn-cancel").unwrap();
        let rx2 = hub.register_pending("call-2", "turn-keep").unwrap();

        let cancelled = hub.cancel_turn("turn-cancel");
        assert_eq!(cancelled, vec!["call-1".to_string()]);
        assert!(rx1.await.is_err(), "cancelled channel must close immediately");

        // Late response for cancelled call must be dropped silently (Ok(false)).
        let late = hub
            .deliver_response(UiBridgeResponseV1 {
                call_id: "call-1".to_string(),
                turn_id: "turn-cancel".to_string(),
                ok: true,
                payload: Some(json!({ "stale": true })),
                error: None,
                deferred_by_user_lock: false,
            })
            .expect("late response must drop cleanly");
        assert!(!late);

        // Other turn remains intact.
        assert!(hub
            .deliver_response(UiBridgeResponseV1 {
                call_id: "call-2".to_string(),
                turn_id: "turn-keep".to_string(),
                ok: true,
                payload: Some(json!({ "kept": true })),
                error: None,
                deferred_by_user_lock: false,
            })
            .unwrap());
        assert_eq!(rx2.await.unwrap().payload.unwrap()["kept"], true);
    }

    // covers: BR-SYS-STATE-009
    // SYS-UPG-02：工作区切换/关闭时 cancel_all 一次性作废全部回合的挂起桥接请求，防止跨工作区串档。
    #[tokio::test]
    async fn hub_cancel_all_clears_all_turns_for_workspace_switch() {
        let hub = UiBridgeHub::default();
        let rx1 = hub.register_pending("c-ws-1", "turn-a").unwrap();
        let rx2 = hub.register_pending("c-ws-2", "turn-b").unwrap();
        assert_eq!(hub.pending_count(), 2);

        let drained = hub.cancel_all();
        assert_eq!(drained.len(), 2);
        assert_eq!(hub.pending_count(), 0);
        assert!(rx1.await.is_err());
        assert!(rx2.await.is_err());
    }

    // covers: BR-SYS-STATE-009
    #[test]
    fn ui_bridge_response_log_level_downgrades_expected_offscreen_handoff_to_info() {
        let mk = |ok: bool, code: Option<&str>| UiBridgeResponseV1 {
            call_id: "c-log".to_string(),
            turn_id: "t-log".to_string(),
            ok,
            payload: None,
            error: code.map(|c| IpcError::new(c, "msg", false, false)),
            deferred_by_user_lock: false,
        };
        assert_eq!(ui_bridge_response_log_level(&mk(true, None)), "INFO");
        assert_eq!(
            ui_bridge_response_log_level(&mk(false, Some("UI_AUDIT_TARGET_NOT_ACTIVE"))),
            "INFO"
        );
        assert_eq!(
            ui_bridge_response_log_level(&mk(false, Some("UI_CAPTURE_TARGET_NOT_ACTIVE"))),
            "INFO"
        );
        assert_eq!(
            ui_bridge_response_log_level(&mk(false, Some("UDE_STALE_DOCUMENT"))),
            "WARN"
        );
    }
}
