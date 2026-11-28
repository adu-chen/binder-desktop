//! 状态机广播 emit→listen 回路实跑验证（A-CORE-X-L-04 §5.3 · X-FORBID-007）。
//!
//! 用 tauri MockRuntime 实际经 Tauri 事件系统跑 `sm_events::emit_sm_state`，验证：
//! - 事件名格式 `sm:{machine_id}:state_changed` 正确，listen 真实收到；
//! - 载荷 JSON 字段与前端 `SmStatePayload`（smEvents.ts）对齐：machine_id/instance_id/state/terminal；
//! - 无分层段时 `segment` 省略（serde skip_serializing_if），有段时携带。
//! 这把「应该能工作」的广播原语变为「已观察到 emit→listen 实跑投递」。所有机器广播均经此单一原语。

use binder_lib::ag::ui_tools::{
    exec_ui_audit_layout, exec_ui_capture_visual, exec_ui_exec_command, exec_ui_get_snapshot,
    exec_ui_highlight_target,
};
use binder_lib::ipc::ui_bridge::{
    cancel_turn_bridge_calls, UiBridgeCancelNoticeV1, UiBridgeHub, UiBridgeRequestV1,
    UiBridgeResponseV1, UI_TOOL_CANCEL_EVENT, UI_TOOL_REQUEST_EVENT,
};
use binder_lib::sm_events::{emit_sm_state, SmStatePayload};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::{Listener, Manager};

fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
    mock_builder().build(mock_context(noop_assets())).unwrap()
}

/// 在 mock app 上监听某事件，发一条载荷，回收 listen 实际收到的 JSON。
fn roundtrip(event: &str, payload: SmStatePayload) -> serde_json::Value {
    let app = mock_app();
    let got: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let sink = got.clone();
    app.handle().listen(event.to_string(), move |ev| {
        *sink.lock().unwrap() = Some(ev.payload().to_string());
    });
    emit_sm_state(app.handle(), payload);
    let raw = got
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| panic!("未收到事件: {event}"));
    serde_json::from_str(&raw).unwrap()
}

// covers: BR-SYS-STATE-003
// SM-DE-01 终态广播：事件名 + 字段 + terminal=true；无段省略 segment（前端 deStore.applyBackendState 据此投影）。
#[test]
fn de01_terminal_broadcast_roundtrip() {
    let v = roundtrip(
        "sm:SM-DE-01:state_changed",
        SmStatePayload::new("SM-DE-01", "d1", "Accepted", true),
    );
    assert_eq!(v["machine_id"], "SM-DE-01");
    assert_eq!(v["instance_id"], "d1");
    assert_eq!(v["state"], "Accepted");
    assert_eq!(v["terminal"], true);
    assert!(v.get("segment").is_none(), "无分层段应省略 segment");
}

// SM-WS-01 保存机：rel_path 作实例、非终态 Saving（前端 edStore.applyWsSaveState 据此投影标签态）。
#[test]
fn ws01_saving_broadcast_roundtrip() {
    let v = roundtrip(
        "sm:SM-WS-01:state_changed",
        SmStatePayload::new("SM-WS-01", "doc/a.md", "Saving", false),
    );
    assert_eq!(v["machine_id"], "SM-WS-01");
    assert_eq!(v["instance_id"], "doc/a.md");
    assert_eq!(v["state"], "Saving");
    assert_eq!(v["terminal"], false);
}

// SM-AG-01 回合机：turn_id 实例 + Streaming 活动态，保留后端可观测性与集成契约；Agent UI 由 TurnEvent 驱动。
#[test]
fn ag01_streaming_broadcast_roundtrip() {
    let v = roundtrip(
        "sm:SM-AG-01:state_changed",
        SmStatePayload::new("SM-AG-01", "t-1", "Streaming", false),
    );
    assert_eq!(v["machine_id"], "SM-AG-01");
    assert_eq!(v["state"], "Streaming");
}

// 分层段（SM-SYS-01 ENT 承接段）：with_segment 携带 segment 字段（A-CORE-X-L-04 §4.2/§5.4）。
#[test]
fn segment_is_carried_when_present() {
    let v = roundtrip(
        "sm:SM-SYS-01:state_changed",
        SmStatePayload::new("SM-SYS-01", "sess-1", "Streaming", false).with_segment("ent_invoke"),
    );
    assert_eq!(v["segment"], "ent_invoke");
    assert_eq!(v["machine_id"], "SM-SYS-01");
}

fn mock_app_with_ui_bridge() -> tauri::App<tauri::test::MockRuntime> {
    mock_builder()
        .manage(UiBridgeHub::default())
        .build(mock_context(noop_assets()))
        .unwrap()
}

// covers: BR-SYS-STATE-009
// covers: BR-AG-DATA-017
// covers: BR-AG-VERIFY-002
/// VAL-AVW-01 / VAL-AVW-04：真实 Tauri MockRuntime 事件回路端到端验证
/// `exec_ui_get_snapshot` / `exec_ui_audit_layout` / `exec_ui_exec_command` / `exec_ui_highlight_target`。
#[tokio::test]
async fn ui_bridge_tauri_event_roundtrip_end_to_end() {
    let app = mock_app_with_ui_bridge();
    let handle = app.handle().clone();
    let seen_ops: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_ops_clone = seen_ops.clone();

    app.handle().listen(UI_TOOL_REQUEST_EVENT, move |ev| {
        let req: UiBridgeRequestV1 = serde_json::from_str(ev.payload()).unwrap();
        seen_ops_clone
            .lock()
            .unwrap()
            .push(format!("{:?}", req.op));
        let hub = handle.state::<UiBridgeHub>();
        let payload = match req.op {
            binder_lib::ipc::ui_bridge::UiBridgeOp::GetSnapshot => json!({
                "activePanel": "files",
                "viewPrefs": { "showRuler": true, "zoom": 125 }
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::AuditLayout => json!({
                "targetPath": "docs/overflow-table.docx",
                "pageCount": 2,
                "totalIssues": 1,
                "issues": [{ "kind": "horizontal_overflow", "pageIndex": 1, "elementId": "tbl-1" }]
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::ExecCommand => json!({
                "commandId": req.args["commandId"],
                "applied": true
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::HighlightTarget => json!({
                "highlighted": true,
                "targetId": req.args["targetId"]
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::CaptureVisual => json!({
                "mime": "image/png",
                "widthPx": 640,
                "heightPx": 360,
                "byteLen": 128,
                "cropRect": { "x": 0, "y": 0, "width": 640, "height": 360 },
                "dataBase64": "iVBORw0KGgo="
            }),
        };
        hub.deliver_response(UiBridgeResponseV1 {
            call_id: req.call_id,
            turn_id: req.turn_id,
            ok: true,
            payload: Some(payload),
            error: None,
            deferred_by_user_lock: false,
        })
        .unwrap();
    });

    let snap = exec_ui_get_snapshot(app.handle(), "t-e2e", "c-1", &json!({}), None)
        .await
        .unwrap();
    assert!(snap.contains("\"showRuler\":true"));

    let audit = exec_ui_audit_layout(app.handle(), "t-e2e", "c-2", &json!({}), None)
        .await
        .unwrap();
    assert!(audit.contains("horizontal_overflow"));

    // VAL-AVW-02: Vision 模型走真实事件桥获取截图并生成 DATA-ONLY 附件
    let (vis_meta, vis_att) = exec_ui_capture_visual(
        app.handle(),
        "t-e2e",
        "c-3",
        &json!({ "target_kind": "slide", "page_index": 1 }),
        true,
        "anthropic",
        "claude-sonnet-4-6",
        None,
    )
    .await
    .unwrap();
    assert!(vis_meta.contains("\"visual_attached\":true"));
    assert!(vis_att.is_some());

    // VAL-AVW-03: 纯文本模型不发前端请求，直接诚实降级
    let (downgraded_meta, downgraded_att) = exec_ui_capture_visual(
        app.handle(),
        "t-e2e",
        "c-4",
        &json!({ "target_kind": "page" }),
        false,
        "deepseek",
        "deepseek-chat",
        None,
    )
    .await
    .unwrap();
    assert!(downgraded_meta.contains("\"visual_attached\":false"));
    assert!(downgraded_meta.contains("ui_audit_layout"));
    assert!(downgraded_att.is_none());

    // VAL-AVW-04: 白名单视图命令放行
    let cmd_ok = exec_ui_exec_command(
        app.handle(),
        "t-e2e",
        "c-5",
        &json!({ "command_id": "ui.view.setRuler", "params": { "enabled": true } }),
        None,
    )
    .await
    .unwrap();
    assert!(cmd_ok.contains("\"applied\":true"));

    // VAL-AVW-05: X-FORBID-012 越权命令在发事件前即被硬拦截
    let forbidden_err = exec_ui_exec_command(
        app.handle(),
        "t-e2e",
        "c-6",
        &json!({ "command_id": "ws.deleteFile" }),
        None,
    )
    .await
    .unwrap_err();
    assert_eq!(forbidden_err.code, "AG_UI_COMMAND_FORBIDDEN");

    // VAL-AVW-05: Spotlight 导览放行
    let hl = exec_ui_highlight_target(
        app.handle(),
        "t-e2e",
        "c-7",
        &json!({ "target_id": "side-tab-outline", "label": "大纲入口" }),
        None,
    )
    .await
    .unwrap();
    assert!(hl.contains("side-tab-outline"));

    // 验证仅有合法且未降级的 5 次请求真正到达前端事件总线（c-4 降级与 c-6 越权均未下发）
    assert_eq!(seen_ops.lock().unwrap().len(), 5);
}

// covers: BR-SYS-STATE-009
/// VAL-AVW-04：回合取消时经 Tauri 事件总线广播 `ag:ui_tool_cancel`，挂起请求立即结算，迟到回执丢弃。
#[tokio::test]
async fn ui_bridge_cancel_broadcasts_and_drops_late_response() {
    let app = mock_app_with_ui_bridge();
    let cancel_received: Arc<Mutex<Vec<UiBridgeCancelNoticeV1>>> = Arc::new(Mutex::new(Vec::new()));
    let cancel_sink = cancel_received.clone();
    app.handle().listen(UI_TOOL_CANCEL_EVENT, move |ev| {
        let notice: UiBridgeCancelNoticeV1 = serde_json::from_str(ev.payload()).unwrap();
        cancel_sink.lock().unwrap().push(notice);
    });

    let handle = app.handle().clone();
    let cancelled = Arc::new(AtomicBool::new(false));
    let cancelled_bg = cancelled.clone();
    // 收到请求后主动触发回合取消而非回执
    app.handle().listen(UI_TOOL_REQUEST_EVENT, move |ev| {
        let req: UiBridgeRequestV1 = serde_json::from_str(ev.payload()).unwrap();
        cancelled_bg.store(true, Ordering::SeqCst);
        cancel_turn_bridge_calls(&handle, &req.turn_id);
    });

    let err = exec_ui_get_snapshot(
        app.handle(),
        "turn-stop",
        "call-stop",
        &json!({}),
        Some(cancelled.as_ref()),
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, "UI_BRIDGE_CANCELLED");

    let notices = cancel_received.lock().unwrap();
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0].call_id, "call-stop");
    assert_eq!(notices[0].turn_id, "turn-stop");

    // 模拟前端迟到回执：必须被静默丢弃（Ok(false)）
    let hub = app.handle().state::<UiBridgeHub>();
    let late_delivered = hub
        .deliver_response(UiBridgeResponseV1 {
            call_id: "call-stop".to_string(),
            turn_id: "turn-stop".to_string(),
            ok: true,
            payload: Some(json!({ "late": true })),
            error: None,
            deferred_by_user_lock: false,
        })
        .unwrap();
    assert!(!late_delivered);
}
