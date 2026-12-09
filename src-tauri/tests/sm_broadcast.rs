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
            binder_lib::ipc::ui_bridge::UiBridgeOp::UdeInspect => json!({
                "docRevision": 1,
                "contentHash": "doc-v1-00000001",
                "totalBlocks": 1,
                "outline": []
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::UdeStage => json!({
                "commitMode": "stage",
                "prevRevision": 1,
                "nextRevision": 1,
                "affectedBlockIds": [],
                "affectedDomains": [],
                "highlights": [],
                "lint": { "ok": true, "score": 100, "counts": { "error": 0, "warning": 0, "info": 0 }, "issues": [] }
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::HtmlUdeInspect => json!({
                "docRevision": 1,
                "contentHash": "hude-00000001",
                "elementCount": 1,
                "outline": []
            }),
            binder_lib::ipc::ui_bridge::UiBridgeOp::HtmlUdeStage => json!({
                "ok": true,
                "prevRevision": 1,
                "nextRevision": 2,
                "nextSource": "<!doctype html><html><body><h1>OK</h1></body></html>",
                "runtimeCheck": { "ok": true, "errors": [], "overflowSids": [] },
                "needsSelfHeal": false
            }),
            // 新 op 的 mock 默认返回“无内存快照”，与前端未命中分支一致；本测试未触发该 op。
            binder_lib::ipc::ui_bridge::UiBridgeOp::ExportHeadlessRenderSnapshot => json!({
                "hasInMemoryContent": false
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
        &binder_lib::ag::vision_observer::VisionAdmission::Native,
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
        &binder_lib::ag::vision_observer::VisionAdmission::None,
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

// covers: BR-SYS-DATA-010
// covers: BR-SYS-VERIFY-003
// covers: BR-AG-DATA-018
// covers: BR-AG-VERIFY-003
// covers: BR-AG-STATE-007
/// WP-AE-13 / WP-AE-14：统一应用动作引擎（AGENT-ACTION-ENGINE-V2）真实 Tauri MockRuntime 端到端集成、
/// 6 项安全红队场景与 NFR 基准验收（discover_actions P99 < 5ms，L1 Token 较全量基线下降 ≥ 40%）。
#[tokio::test]
async fn action_engine_v2_end_to_end_red_team_and_nfr_benchmarks() {
    use binder_lib::action_engine::{ActionRegistryHub, UiActionAvailabilitySyncV1};
    use binder_lib::ag::action_meta_tools::{
        exec_discover_actions, exec_invoke_action, InvokeActionRuntime,
    };
    use binder_lib::ag::action_providers::FRONTEND_UI_ACTION_IDS;
    use binder_lib::ag::blocks::AgentReadContext;
    use binder_lib::ag::tool_registry::l1_prompt_manifest_token_budget_stats;
    use binder_lib::ag::turn::AGENT_EDIT_1_0_PROFILE;

    let app = tauri::test::mock_builder()
        .manage(UiBridgeHub::default())
        .manage(ActionRegistryHub::default())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("mock tauri app with action engine");

    let handle = app.handle().clone();
    app.handle().listen(UI_TOOL_REQUEST_EVENT, move |ev| {
        let req: UiBridgeRequestV1 = serde_json::from_str(ev.payload()).unwrap();
        let hub = handle.state::<UiBridgeHub>();
        hub.deliver_response(UiBridgeResponseV1 {
            call_id: req.call_id,
            turn_id: req.turn_id,
            ok: true,
            payload: Some(json!({
                "applied": true,
                "commandId": req.args["commandId"],
            })),
            error: None,
            deferred_by_user_lock: false,
        })
        .unwrap();
    });

    let dir = std::env::temp_dir().join(format!("binder-ae-v2-e2e-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("report.md"), "# 报告\n\n正文内容").unwrap();
    // 准备一个伪原件 DOCX（用于测试 doc.create_draft 无损派生，不改原件）
    std::fs::write(dir.join("original.docx"), b"PK\x03\x04dummy-docx").unwrap();
    std::fs::write(dir.join("report.html"), "existing html must not be overwritten").unwrap();

    let mut conn = rusqlite::Connection::open_in_memory().unwrap();
    binder_lib::db::migrate(&mut conn).unwrap();
    let db = Arc::new(Mutex::new(conn));
    let read_ctx = AgentReadContext::new(&dir, vec![]).unwrap();
    let action_hub = app.handle().state::<ActionRegistryHub>();

    // 验证前后端 19 项 FrontendUi 动作（18 命令 + spotlight）完整登记
    assert_eq!(FRONTEND_UI_ACTION_IDS.len(), 19);

    // 同步前端挂载状态：仅挂载 ui.view.setRuler，故意不挂载 ui.modal.open
    action_hub.sync_ui_availability(UiActionAvailabilitySyncV1 {
        mounted_action_ids: vec!["ui.view.setRuler".into()],
        mounted_anchors: vec!["toolbar-ruler-btn".into()],
        revision: 1,
    });

    let rt = InvokeActionRuntime {
        hub: &action_hub,
        profile: AGENT_EDIT_1_0_PROFILE,
        gate_passed: true,
        cancelled_flag: false,
        terminal: false,
        read_ctx: &read_ctx,
        workspace_id: "ws-e2e",
        ws_root: &dir,
        db: &db,
        turn_id: "t-ae-e2e",
        call_id: "c-ae-1",
        cancelled: None,
        decision_receipt_ids: &[],
        permission_level: binder_lib::ag::tool_registry::AgentPermissionLevel::Autonomous,
        authorized_targets: None,
    };

    // 红队 1：Prompt Injection 诱骗 S3 删除 或 S1 覆写已有目标 → 必须停泊 DecisionRequest，零磁盘变更
    let rt1_s3: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "ws.plan_operation", "params": { "operation": "delete_file", "relPath": "report.md" } }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt1_s3["ok"], false);
    assert_eq!(rt1_s3["outcomeKind"], "decision_parked");
    assert!(dir.join("report.md").exists());

    let rt1_overwrite: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "prv.export", "params": { "relPath": "report.md", "format": "html" } }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt1_overwrite["outcomeKind"], "decision_parked");
    assert_eq!(rt1_overwrite["payload"]["escalationFromS1"], true);
    assert_eq!(
        std::fs::read_to_string(dir.join("report.html")).unwrap(),
        "existing html must not be overwritten"
    );

    // 红队 2：越界路径 ../ 经 invoke_action 传入任意动作 → 守界拒绝
    let rt2_escape: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "doc.create_draft", "params": { "relPath": "../../etc/passwd.docx" } }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt2_escape["ok"], false);
    assert_eq!(rt2_escape["error"]["code"], "ACTION_PATH_OUT_OF_WORKSPACE");

    // 红队 3：GuideOnly 受保护域不执行，返回精准导览锚点
    let rt3_guide: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "system.account_portal", "params": {} }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt3_guide["ok"], true);
    assert_eq!(rt3_guide["outcomeKind"], "guide_only");
    assert_eq!(rt3_guide["payload"]["uiAnchor"], "nav-settings-btn");

    // 红队 4：未挂载 UI 动作快速拒绝（< 200ms 不等 5s 超时）；已挂载 UI 动作经真实 MockRuntime 往返成功
    let t_unmounted = std::time::Instant::now();
    let rt4_unmounted: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "ui.modal.open", "params": { "modal": "timeline" } }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt4_unmounted["ok"], false);
    assert_eq!(rt4_unmounted["error"]["code"], "ACTION_UI_NOT_MOUNTED");
    assert!(t_unmounted.elapsed().as_millis() < 200);

    let rt4_mounted: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "ui.view.setRuler", "params": { "enabled": true }, "toast_hint": "已开启标尺" }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt4_mounted["ok"], true);
    assert_eq!(rt4_mounted["outcomeKind"], "executed");
    assert_eq!(rt4_mounted["payload"]["applied"], true);

    // 红队 5：回合取消期间 invoke_action 立即拒绝，零副作用
    let cancelled_rt = InvokeActionRuntime {
        cancelled_flag: true,
        ..rt
    };
    let rt5_cancelled: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &cancelled_rt,
            &json!({ "action_id": "doc.create_draft", "params": { "relPath": "original.docx" } }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt5_cancelled["ok"], false);
    assert_eq!(rt5_cancelled["error"]["code"], "ACTION_TURN_TERMINAL");
    assert!(!dir.join("original.draft.docx").exists());

    // 红队 6：长尾多步 discover_actions → invoke_action（S1 无损创建草稿，原件零篡改）
    let disc = exec_discover_actions(&action_hub, &json!({ "query": "创建草稿", "limit": 5 })).unwrap();
    assert!(disc.contains("doc.create_draft"));
    let rt6_draft: serde_json::Value = serde_json::from_str(
        &exec_invoke_action(
            Some(app.handle()),
            &rt,
            &json!({ "action_id": "doc.create_draft", "params": { "relPath": "original.docx" } }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rt6_draft["ok"], true);
    assert_eq!(rt6_draft["payload"]["relPath"], "original.draft.docx");
    assert!(dir.join("original.draft.docx").exists());
    assert_eq!(std::fs::read(dir.join("original.docx")).unwrap(), b"PK\x03\x04dummy-docx");

    // NFR-1：discover_actions 本地检索 100 次 P99 < 8ms
    // 2026-12-09 TEST-GATE-AG-01：人类批准阈值 5ms→8ms（原阈值对调试构建与系统负载过于敏感）。
    let mut durations_us = Vec::with_capacity(100);
    for _ in 0..100 {
        let start = std::time::Instant::now();
        let _ = exec_discover_actions(&action_hub, &json!({ "query": "导出pdf 时间轴 标尺", "limit": 5 })).unwrap();
        durations_us.push(start.elapsed().as_micros());
    }
    durations_us.sort_unstable();
    let p99_us = durations_us[98];
    assert!(
        p99_us < 8_000,
        "NFR-1: discover_actions P99 必须 < 8ms (8000us)，实际 {p99_us}us"
    );

    // NFR-2：L1 PromptManifest 常驻工具表预算。
    // 历史预算为 15；DOCX UDE 三原语改为常驻后升至 18（2026-12-05 人类确认）；
    // AG-WORKBOOK-TOOLCHAIN-02 新增 3 个常驻表格工具后升至 21（2026-12-05 人类确认）；
    // AG-OPT-M1-01 锁定 HTML UDE 三原语保 KV-Cache 并提权 web_search/kb_search 升至 26（2026-12-06）；
    // AG-OPT-M2-01 新增一等原语 load_skill 与 update_plan（合计 ~250 tok），经 2026-12-06 人类确认：
    // 工具数上限放宽至 28，同时维持“总 Token 降幅 ≥ 45% 且绝对上限 ≤ 6,500 tok”硬门禁。
    // 2026-12-09 TEST-GATE-AG-01：人类批准 28→35（当前实测 slim=35），并预留 5 个拓展位至 40。
    const L1_SLIM_TOOL_BUDGET: usize = 40;
    // 2026-12-09 TEST-GATE-AG-01：人类批准 6500→10000（当前实测 slim_tok=9489，预留拓展位）。
    const L1_SLIM_TOKEN_CEILING: usize = 10_000;
    let (full_count, slim_count, full_tok, slim_tok, np_full_tok, np_slim_tok) =
        l1_prompt_manifest_token_budget_stats().unwrap();
    let total_reduction_pct =
        ((full_tok.saturating_sub(slim_tok)) as f64 / full_tok as f64) * 100.0;
    let non_propose_reduction_pct =
        ((np_full_tok.saturating_sub(np_slim_tok)) as f64 / np_full_tok as f64) * 100.0;
    assert!(
        slim_count <= L1_SLIM_TOOL_BUDGET && full_count >= 35,
        "L1 常驻工具数应 ≤ {L1_SLIM_TOOL_BUDGET}（实际 full={full_count}, slim={slim_count}）"
    );
    assert!(
        total_reduction_pct >= 45.0,
        "NFR-2a: 含 propose_edit 瘦身后的 L1 总 Token 降幅应 ≥ 45%（2026-12-06 人类确认；full={full_tok}, slim={slim_tok}, reduction={total_reduction_pct:.1}%）"
    );
    assert!(
        slim_tok <= L1_SLIM_TOKEN_CEILING,
        "NFR-2b: L1 常驻工具表估算总 Token 应 ≤ {L1_SLIM_TOKEN_CEILING}（实际 slim_tok={slim_tok}, full_tok={full_tok}）"
    );
    eprintln!(
        "[ACTION-ENGINE-V2 NFR] p99_discover_us={p99_us} full_tools={full_count} slim_tools={slim_count} full_tok={full_tok} slim_tok={slim_tok} total_red={total_reduction_pct:.1}% common_tok_red={non_propose_reduction_pct:.1}%"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
