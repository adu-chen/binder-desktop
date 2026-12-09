//! Binder 后端骨架（Tauri 2）。
//! 模块边界承接 A-SYS-C-T-01 §4 分层与各模块 Plan Item 的文件范围；
//! 各模块为 G3 脚手架占位，@GOV 块在 G4 实现时随实际逻辑落入对应模块。
//! 分层约束 X-SEQ-002：前端经 command 触达，后端经领域逻辑触达 FS/db。

#![recursion_limit = "512"]

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{Emitter, Manager, State};

/// macOS 的 Cmd+Q 不会在当前 Tao 运行时版本中转换为 Tauri `RunEvent::ExitRequested`：
/// Tao 直接在 `applicationWillTerminate:` 才结束 event loop，届时已无法取消。这里在 Tauri
/// 已安装的 app delegate 外再包一层无状态子类，为 `applicationShouldTerminate:` 提供可取消
/// 的原生入口，并复用前端的 `sys:exit-requested` 关闭编排。
///
/// 不添加 ivar、只覆写一个 ABI 兼容的方法；因此 `object_setClass` 满足 Objective-C 运行时
/// 的对象布局要求。非 macOS 平台不会编译此模块。
#[cfg(target_os = "macos")]
mod macos_exit_guard {
    use std::{
        ffi::{c_char, c_void},
        sync::OnceLock,
    };
    use tauri::{AppHandle, Emitter, Manager};

    type ObjcId = *mut c_void;

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

    #[link(name = "objc")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> ObjcId;
        fn object_getClass(object: ObjcId) -> ObjcId;
        fn objc_allocateClassPair(
            superclass: ObjcId,
            name: *const c_char,
            extra_bytes: usize,
        ) -> ObjcId;
        fn objc_registerClassPair(class: ObjcId);
        fn class_addMethod(
            class: ObjcId,
            selector: ObjcId,
            implementation: unsafe extern "C" fn(ObjcId, ObjcId, ObjcId) -> usize,
            types: *const c_char,
        ) -> bool;
        fn object_setClass(object: ObjcId, class: ObjcId) -> ObjcId;
        #[link_name = "objc_msgSend"]
        fn objc_msg_send_id(receiver: ObjcId, selector: ObjcId) -> ObjcId;
        fn sel_registerName(name: *const c_char) -> ObjcId;
    }

    /// `NSApplicationTerminateReply`: `NSTerminateCancel = 0`, `NSTerminateNow = 1`.
    /// 有主窗口时必须取消原生终止并进入可交互的决策流；窗口已销毁时让 Tauri 正常收束
    /// event loop，避免留下无窗口后台进程。
    unsafe extern "C" fn application_should_terminate(
        _delegate: ObjcId,
        _selector: ObjcId,
        _sender: ObjcId,
    ) -> usize {
        let Some(app_handle) = APP_HANDLE.get() else {
            return 1;
        };
        if app_handle.get_webview_window("main").is_none() {
            return 1;
        }

        match app_handle.emit("sys:exit-requested", ()) {
            Ok(()) => eprintln!(
                "[app-close] macOS Cmd+Q 已在 applicationShouldTerminate 拦截，已向前端广播 sys:exit-requested"
            ),
            Err(error) => eprintln!(
                "[app-close] macOS Cmd+Q 已拦截，但广播 sys:exit-requested 失败: {error}"
            ),
        }
        0
    }

    /// 将 Tao 的 app delegate 运行时替换为零 ivar 的子类，保留其余所有 delegate 方法的
    /// superclass 分派。此操作只在 Tauri setup 后执行一次，此时 delegate 已创建且仍在主线程。
    pub fn install(app_handle: &AppHandle) -> Result<(), String> {
        APP_HANDLE
            .set(app_handle.clone())
            .map_err(|_| "macOS exit guard 重复安装".to_string())?;

        // SAFETY: setup 在 macOS 主线程执行；新类不新增 ivar，并且仅覆写与 AppKit 约定一致的
        // `applicationShouldTerminate:` 签名。Tao 创建的 delegate 在应用生命周期内保持有效。
        unsafe {
            let app_class = objc_getClass(c"NSApplication".as_ptr());
            if app_class.is_null() {
                return Err("无法找到 NSApplication 类".to_string());
            }
            let shared_application =
                objc_msg_send_id(app_class, sel_registerName(c"sharedApplication".as_ptr()));
            if shared_application.is_null() {
                return Err("无法获取 NSApplication 实例".to_string());
            }
            let delegate =
                objc_msg_send_id(shared_application, sel_registerName(c"delegate".as_ptr()));
            if delegate.is_null() {
                return Err("Tauri app delegate 尚未就绪".to_string());
            }
            let superclass = object_getClass(delegate);
            if superclass.is_null() {
                return Err("无法读取 Tauri app delegate 类".to_string());
            }

            let guard_class =
                objc_allocateClassPair(superclass, c"BinderMacExitGuardDelegate".as_ptr(), 0);
            if guard_class.is_null() {
                return Err("无法创建 macOS 退出守卫 delegate 类".to_string());
            }
            if !class_addMethod(
                guard_class,
                sel_registerName(c"applicationShouldTerminate:".as_ptr()),
                application_should_terminate,
                c"Q@:@".as_ptr(),
            ) {
                return Err("无法安装 applicationShouldTerminate: 拦截器".to_string());
            }
            objc_registerClassPair(guard_class);
            let previous_class = object_setClass(delegate, guard_class);
            if previous_class != superclass {
                return Err("Tauri app delegate 在安装退出守卫时发生并发变化".to_string());
            }
        }
        Ok(())
    }
}

// —— 系统底座（PI-SYS-01~04）——
pub mod action_engine; // AGENT-ACTION-ENGINE-V2 统一应用动作引擎底座（SYS-ACTION-BUS）
pub mod db; // PI-SYS-03 workspace.db schema 与版本化迁移
pub mod ipc; // PI-SYS-01 IPC 信封/错误/command 注册表
pub mod session;
pub mod sm_events; // A-CORE-X-L-04 §5 状态机运行时广播（sm:{id}:state_changed）
pub mod types; // PI-SYS-02 跨模块共享数据结构 // PI-SYS-04 会话与订阅门禁状态机骨架

// —— P2 编辑核心 ——
pub mod doc;
pub mod workspace; // PI-WS-* 工作台 // PI-DOC-* 文档转换（编辑链/预览链）

// —— P3 代理与 Diff Edit ——
pub mod ag; // PI-AG-* 代理（门禁前置/工具/辅助）
pub mod de; // PI-DE-* Diff Edit（diff 终态；旧称对话编辑，2026-07-04 更名）
pub mod ed; // PI-ED-* 编辑器后端会话路由
pub mod map; // PI-AG-* 内置离线地图引擎（REQ-AG-025 / BR-AG-DATA-021）
pub mod reference; // PI-REF-* 引用（@mention）

// —— P4 上层能力 ——
pub mod ast; // PI-AST-* 记忆
pub mod cbt; // PI-CBT-* 构建
pub mod fonts; // ED-FONT-LOCAL-LIBRARY-01 本地字体库只读枚举
pub mod kb; // PI-KB-* 知识库
pub mod prv;
pub mod tpl; // PI-TPL-* 模板/工作流 // PI-PRV-* 预览输出

// —— 商业化客户端侧 ——
pub mod acct; // PI-ACCT-* 账号会话
pub mod ent; // PI-ENT-* 订阅门控

use ag::runtime::*;
use ast::routes::*;
use de::routes::*;
use doc::routes::*;
use ed::routes::*;
use ent::commands::*;
use fonts::routes::*;
use ipc::{CommandRegistry, CommandRequest, CommandResponse, IpcError};
use prv::routes::*;
use reference::routes::*;
use rusqlite::{Connection, OptionalExtension};
use workspace::routes::*;

/// 应用运行时状态：workspace.db 连接 + command 注册表（PI-FE-00 联通后端）。
#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) db: Arc<Mutex<Connection>>,
    pub(crate) registry: CommandRegistry,
    pub(crate) assist_terminals: Arc<Mutex<HashMap<String, ag::assist::AssistState>>>,
    pub(crate) active_agent_turns: Arc<Mutex<HashMap<String, ag::runtime::ActiveAgentTurn>>>,
}

/// 已注册 command 清单（实现期各模块在此登记；未注册即按 BR-SYS-DATA-003 拒绝）。
fn build_registry() -> CommandRegistry {
    let mut reg = CommandRegistry::new();
    reg.register("ws.open_workspace");
    reg.register("ws.list_workspaces");
    reg.register("ws.switch_workspace");
    reg.register("ws.close_workspace");
    reg.register("ws.active_workspace");
    reg.register("ws.list_docs");
    reg.register("ws.search");
    reg.register("ws.read_doc");
    reg.register("ws.save_doc");
    reg.register("ws.book_read");
    reg.register("ws.book_save");
    reg.register("ws.discard_unsaved_sessions");
    reg.register("sys.inspect_close");
    reg.register("sys.detach_agent_window");
    reg.register("sys.move_agent_window");
    reg.register("sys.focus_agent_window");
    reg.register("sys.close_agent_window");
    reg.register("sys.finish_agent_float_drag");
    reg.register("sys.close_all_agent_windows");
    reg.register("ws.create_doc");
    reg.register("ws.create_folder");
    reg.register("ws.rename_doc");
    reg.register("ws.delete_doc");
    reg.register("ws.delete_folder");
    reg.register("ws.plan_operation");
    reg.register("ws.execute_operation");
    reg.register("ws.cancel_operation");
    reg.register("ws.list_operations");
    reg.register("ws.project_create_document_bundle");
    reg.register("ws.compensate_create_document_open_failure");
    reg.register("ws.compensate_create_document_projection_preflight_failure");
    reg.register("ws.compensate_create_document_preview_failure");
    reg.register("prv.preview");
    reg.register("prv.export");
    reg.register("prv.export_book");
    reg.register("prv.print");
    reg.register("prv.media_src");
    reg.register("prv.open_component");
    reg.register("prv.open_html_preview");
    reg.register("prv.set_html_trust");
    reg.register("prv.close_component");
    reg.register("prv.table_data");
    reg.register("prv.open_external");
    reg.register("prv.list_open_apps");
    reg.register("prv.open_url");
    reg.register("fonts.list_fonts");
    reg.register("doc.create_draft");
    reg.register("ws.create_xlsx");
    reg.register("ws.create_xlsx_copy");
    reg.register("ed.xlsx_open_session");
    reg.register("ed.xlsx_list_dirty_sessions");
    reg.register("ed.xlsx_read_range");
    reg.register("ed.xlsx_commit_tx");
    reg.register("ed.xlsx_undo");
    reg.register("ed.xlsx_redo");
    reg.register("ed.xlsx_save_session");
    reg.register("ed.xlsx_close_session");
    reg.register("ed.xlsx_apply_style");
    reg.register("ed.xlsx_apply_style_batch");
    reg.register("ed.xlsx_set_merge");
    reg.register("ed.xlsx_set_layout");
    reg.register("ed.xlsx_mutate_grid");
    reg.register("ed.xlsx_add_sheet");
    reg.register("ed.xlsx_duplicate_sheet");
    reg.register("ed.xlsx_rename_sheet");
    reg.register("ed.xlsx_delete_sheet");
    reg.register("ed.xlsx_sort_range");
    reg.register("ed.xlsx_recalculate_session");
    reg.register("ed.xlsx_replace_all");
    reg.register("ed.xlsx_export_csv");
    reg.register("ed.xlsx_remove_duplicates");
    reg.register("de.xlsx_list_proposals");
    reg.register("de.xlsx_accept_proposal");
    reg.register("de.xlsx_reject_proposal");
    reg.register("de.xlsx_pending_proposal_counts");
    reg.register("doc.open_ooxml_package");
    reg.register("doc.restore_edit_media");
    reg.register("doc.import_project_image");
    reg.register("doc.check_quality");
    reg.register("doc.save_ooxml_package");
    reg.register("doc.write_edit_media");
    reg.register("doc.pptx_create_draft");
    reg.register("doc.pptx_open_session");
    reg.register("doc.pptx_create_blank");
    reg.register("doc.pptx_apply_ops");
    reg.register("doc.pptx_undo");
    reg.register("doc.pptx_redo");
    reg.register("doc.pptx_get_render_bytes");
    reg.register("doc.pptx_get_slide_parts");
    reg.register("doc.pptx_save_session");
    reg.register("doc.pptx_close_session");
    reg.register("doc.pptx_list_dirty_sessions");
    reg.register("doc.pptx_agent_read");
    reg.register("doc.pptx_agent_submit_batch");
    reg.register("doc.pptx_agent_finalize_turn");
    reg.register("doc.pptx_agent_resolve_card");
    reg.register("doc.pptx_agent_repropose");
    reg.register("doc.pptx_agent_list_cards");
    reg.register("doc.pptx_agent_promote_on_open");
    reg.register("ws.list_timeline");
    reg.register("ws.preview_node");
    reg.register("ws.restore_node");
    reg.register("de.generate_diff");
    reg.register("de.propose_pptx");
    reg.register("de.repropose_pptx");
    reg.register("de.accept_draft_diff");
    reg.register("de.promote_pending_diff_on_open");
    reg.register("de.accept_diff");
    reg.register("de.reject_diff");
    reg.register("de.expire_diff");
    reg.register("de.check_expiry");
    reg.register("de.list_diffs");
    reg.register("de.update_image_diff_snapshots");
    reg.register("ed.persist_session_snapshot");
    reg.register("ed.delete_session_snapshot");
    reg.register("ed.list_session_snapshots");
    reg.register("ed.persist_open_tabs");
    reg.register("ed.list_open_tabs");
    reg.register("ag.capture_screen");
    reg.register("ag.copy_image_to_clipboard");
    reg.register("ag.list_blocks");
    reg.register("ag.list_sessions");
    reg.register("ag.save_session");
    reg.register("ag.save_turn");
    reg.register("ag.list_turns");
    reg.register("ag.list_turn_events");
    reg.register("ag.delete_session");
    reg.register("ag.compact_session");
    reg.register("ag.fork_session");
    // AG-1.0-IMP-TASKRUN-UI-01：按会话列受限任务实例（SM-AG-04 状态/步骤，前端会话摘要呈现）。
    reg.register("ag.list_task_runs");
    reg.register("ag.list_unresolved_effects");
    reg.register("ag.acknowledge_effects");
    // AG-1.0-TASKRUN-REWORK-IMP-RUNTIME-01：任务级裁决（DecisionRequest，三层分离）。
    reg.register("ag.propose_decision");
    reg.register("ag.resolve_decision");
    reg.register("ag.finish_operation_interaction");
    // TaskPlan 仅保留 TurnEvent 派生查询；不存在外部登记或执行入口。
    reg.register("ag.list_plans");
    reg.register("ref.list_candidates");
    reg.register("ref.resolve_anchor");
    reg.register("ref.verify_anchor");
    reg.register("ref.build_injection");
    reg.register("ast.list_entries");
    reg.register("ast.create_entry");
    reg.register("ast.update_entry");
    reg.register("ast.set_entry_enabled");
    reg.register("ast.revoke_entry");
    reg.register("ast.confirm_entry");
    reg.register("ast.reclassify_memory");
    reg
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-005
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=RegisteredEditPersistenceCommandRequest | out=SharedRustRouteResult(WryOrMockRuntimeSameStateMachineAndDiskEffects) | does_not=duplicate_test_only_route_or_bypass_command_registry
 */
/// 编辑持久化 G5 链共用的生产路由选择。Wry `dispatch` 与 Tauri Mock Webview 系统测试必须命中同一函数，
/// 避免测试复制一套“能过但生产未接线”的 command 映射；注册校验仍由调用方在进入本函数前执行。
fn route_edit_persistence_command<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Option<Result<serde_json::Value, IpcError>> {
    match request.command.as_str() {
        "ws.read_doc" => Some(route_read_doc(request, state)),
        "ws.save_doc" => Some(route_save_doc(request, state, app)),
        "ws.book_read" => Some(route_book_read(state)),
        "ws.book_save" => Some(route_book_save(request, state)),
        "de.propose_pptx" | "de.repropose_pptx" => Some(route_pptx_review(request, state)),
        "de.generate_diff" => Some(route_generate_diff(request, state)),
        "de.accept_draft_diff" => Some(route_accept_draft_diff(request, state, app)),
        "de.promote_pending_diff_on_open" => {
            Some(route_promote_pending_diff_on_open(request, state))
        }
        "de.reject_diff" => Some(route_reject_diff(request, state, app)),
        _ => None,
    }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-002
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * term_ref: TERM-WS-001
 * boundary: in=CommandRequest | out=CommandResponse(workspaceRefOrIpcError)
 */
/// 统一 command 分发器（BR-SYS-DATA-003）：前端经此单一 Tauri 入口投递 CommandRequest 信封，
/// 经注册表校验后路由到领域逻辑（X-SEQ-002）；未注册 command 一律按统一错误形状拒绝，不进入路由。
/// 物理传输选型（单 dispatch vs per-command，SY-02）为 A 类债务，本入口落 envelope 路由骨架。
#[tauri::command(async)]
fn dispatch(
    app: tauri::AppHandle,
    request: CommandRequest,
    state: State<'_, AppState>,
) -> CommandResponse {
    let correlation_id = request.correlation_id.clone();
    if let Err(err) = state.registry.validate(&request) {
        return CommandResponse {
            correlation_id,
            result: None,
            error: Some(err),
        };
    }
    let routed = route_edit_persistence_command(&request, &state, &app).unwrap_or_else(|| {
        match request.command.as_str() {
            "ag.capture_screen" => {
                crate::ag::screen_capture::route_capture_screen(&request, &state, &app)
            }
            "ag.copy_image_to_clipboard" => {
                crate::ag::screen_capture::route_copy_image_to_clipboard(&request)
            }
            "ws.open_workspace" => route_open_workspace(&request, &state),
            "ws.list_workspaces" => route_list_workspaces(&state),
            "ws.switch_workspace" => route_switch_workspace(&request, &state),
            "ws.close_workspace" => route_close_workspace(&request, &state),
            "ws.active_workspace" => route_active_workspace(&state),
            "ws.list_docs" => route_list_docs(&state),
            "ws.search" => route_search(&request, &state),
            "ws.discard_unsaved_sessions" => route_discard_unsaved_sessions(&state),
            "sys.inspect_close" => route_inspect_close(&state),
            "sys.detach_agent_window" => ipc::agent_float::route_detach_agent_window(&request, &app),
            "sys.move_agent_window" => ipc::agent_float::route_move_agent_window(&request, &app),
            "sys.focus_agent_window" => ipc::agent_float::route_focus_agent_window(&request, &app),
            "sys.close_agent_window" => ipc::agent_float::route_close_agent_window(&request, &app),
            "sys.finish_agent_float_drag" => ipc::agent_float::route_finish_agent_float_drag(&request, &app),
            "sys.close_all_agent_windows" => ipc::agent_float::route_close_all_agent_windows(&app),
            "ws.create_doc" => route_create_doc(&request, &state),
            "ws.create_folder" => route_create_folder(&request, &state),
            "ws.rename_doc" => route_rename_doc(&request, &state),
            "ws.delete_doc" => route_delete_doc(&request, &state),
            "ws.delete_folder" => route_delete_folder(&request, &state),
            "ws.plan_operation" => route_plan_workspace_operation(&request, &state),
            "ws.execute_operation" => route_execute_workspace_operation(&request, &state),
            "ws.cancel_operation" => route_cancel_workspace_operation(&request, &state),
            "ws.list_operations" => route_list_workspace_operations(&request, &state),
            "ws.project_create_document_bundle" => {
                route_project_create_document_bundle(&request, &state)
            }
            "ws.compensate_create_document_open_failure" => {
                route_compensate_create_document_open_failure(&request, &state)
            }
            "ws.compensate_create_document_projection_preflight_failure" => {
                route_compensate_create_document_projection_preflight_failure(&request, &state)
            }
            "ws.compensate_create_document_preview_failure" => {
                route_compensate_create_document_preview_failure(&request, &state)
            }
            "prv.preview" => route_preview(&request, &state, &app),
            "prv.export" => route_export(&request, &state),
            "prv.export_book" => route_export_book(&request, &state),
            "prv.print" => prv::routes::route_print(&app),
            "prv.media_src" => route_media_src(&request, &state, &app),
            "prv.open_component" => route_open_component(&request, &state, &app.state()),
            "prv.open_html_preview" => route_open_html_preview(&request, &state, &app.state()),
            "prv.set_html_trust" => route_set_html_trust(&request, &state),
            "prv.close_component" => route_close_component(&request, &app.state()),
            "prv.table_data" => route_table_data(&request, &state),
            "prv.open_external" => route_open_external(&request, &state),
            "prv.list_open_apps" => route_list_open_apps(&request, &state),
            "prv.open_url" => route_open_url(&request),
            "fonts.list_fonts" => route_list_fonts(),
            "doc.create_draft" => route_create_draft(&request, &state),
            "ws.create_xlsx" => route_create_xlsx(&request, &state),
            "ws.create_xlsx_copy" => route_create_xlsx_copy(&request, &state),
            "ed.xlsx_open_session" => route_xlsx_open_session(&request, &state),
            "ed.xlsx_list_dirty_sessions" => route_xlsx_list_dirty_sessions(&request, &state),
            "ed.xlsx_read_range" => route_xlsx_session_read_range(&request, &state),
            "ed.xlsx_commit_tx" => route_xlsx_commit_tx(&request, &state),
            "ed.xlsx_undo" => route_xlsx_step_history(&request, &state, false),
            "ed.xlsx_redo" => route_xlsx_step_history(&request, &state, true),
            "ed.xlsx_save_session" => route_xlsx_save_session(&request, &state),
            "ed.xlsx_close_session" => route_xlsx_close_session(&request, &state),
            "ed.xlsx_apply_style" => route_xlsx_apply_style(&request, &state),
            "ed.xlsx_apply_style_batch" => route_xlsx_apply_style_batch(&request, &state),
            "ed.xlsx_set_merge" => route_xlsx_set_merge(&request, &state),
            "ed.xlsx_set_layout" => route_xlsx_set_layout(&request, &state),
            "ed.xlsx_mutate_grid" => route_xlsx_mutate_grid(&request, &state),
            "ed.xlsx_add_sheet" => route_xlsx_add_sheet(&request, &state),
            "ed.xlsx_duplicate_sheet" => route_xlsx_duplicate_sheet(&request, &state),
            "ed.xlsx_rename_sheet" => route_xlsx_rename_sheet(&request, &state),
            "ed.xlsx_delete_sheet" => route_xlsx_delete_sheet(&request, &state),
            "ed.xlsx_sort_range" => route_xlsx_sort_range(&request, &state),
            "ed.xlsx_recalculate_session" => route_xlsx_recalculate_session(&request, &state),
            "ed.xlsx_replace_all" => route_xlsx_replace_all(&request, &state),
            "ed.xlsx_export_csv" => route_xlsx_export_csv(&request, &state),
            "ed.xlsx_remove_duplicates" => route_xlsx_remove_duplicates(&request, &state),
            "de.xlsx_list_proposals" => route_xlsx_list_proposals(&request, &state),
            "de.xlsx_accept_proposal" => route_xlsx_accept_proposal(&request, &state, &app),
            "de.xlsx_reject_proposal" => route_xlsx_reject_proposal(&request, &state, &app),
            "de.xlsx_pending_proposal_counts" => route_xlsx_pending_proposal_counts(&request, &state),
            "doc.open_ooxml_package" => route_open_ooxml_package(&request, &state, &app),
            "doc.restore_edit_media" => route_restore_edit_media(&request, &state, &app),
            "doc.import_project_image" => route_import_project_image(&request, &state, &app),
            "doc.check_quality" => route_check_quality(&request, &state),
            "doc.save_ooxml_package" => route_save_ooxml_package(&request, &state, &app),
            "doc.write_edit_media" => route_write_edit_media(&request, &state, &app),
            "doc.pptx_create_draft" => doc::pptx_routes::route_pptx_create_draft(&request, &state),
            "doc.pptx_open_session" => doc::pptx_routes::route_pptx_open_session(&request, &state),
            "doc.pptx_create_blank" => doc::pptx_routes::route_pptx_create_blank(&request, &state),
            "doc.pptx_apply_ops" => doc::pptx_routes::route_pptx_apply_ops(&request, &state),
            "doc.pptx_undo" => doc::pptx_routes::route_pptx_undo(&request, &state),
            "doc.pptx_redo" => doc::pptx_routes::route_pptx_redo(&request, &state),
            "doc.pptx_get_render_bytes" => {
                doc::pptx_routes::route_pptx_get_render_bytes(&request, &state)
            }
            "doc.pptx_get_slide_parts" => {
                doc::pptx_routes::route_pptx_get_slide_parts(&request, &state)
            }
            "doc.pptx_save_session" => doc::pptx_routes::route_pptx_save_session(&request, &state),
            "doc.pptx_close_session" => {
                doc::pptx_routes::route_pptx_close_session(&request, &state)
            }
            "doc.pptx_list_dirty_sessions" => {
                doc::pptx_routes::route_pptx_list_dirty_sessions(&request, &state)
            }
            "doc.pptx_agent_read" => doc::pptx_agent::route_pptx_agent_read(&request, &state),
            "doc.pptx_agent_submit_batch" => {
                doc::pptx_agent::route_pptx_agent_submit_batch(&request, &state)
            }
            "doc.pptx_agent_finalize_turn" => {
                doc::pptx_agent::route_pptx_agent_finalize_turn(&request, &state)
            }
            "doc.pptx_agent_resolve_card" => {
                doc::pptx_agent::route_pptx_agent_resolve_card_with_app(&request, &state, Some(&app))
            }
            "doc.pptx_agent_repropose" => {
                doc::pptx_agent::route_pptx_agent_repropose(&request, &state)
            }
            "doc.pptx_agent_list_cards" => {
                doc::pptx_agent::route_pptx_agent_list_cards(&request, &state)
            }
            "doc.pptx_agent_promote_on_open" => {
                doc::pptx_agent::route_pptx_agent_promote_on_open(&request, &state)
            }
            "ws.list_timeline" => route_list_timeline(&request, &state),
            "ws.preview_node" => route_preview_node(&request, &state),
            "ws.restore_node" => route_restore_node(&request, &state, &app),
            "de.accept_diff" => route_accept_diff(&request, &state, &app),
            "de.expire_diff" => route_expire_diff(&request, &state, &app),
            "de.check_expiry" => route_check_expiry(&request, &state, &app),
            "de.list_diffs" => route_list_diffs(&request, &state),
            "de.update_image_diff_snapshots" => route_update_image_diff_snapshots(&request, &state),
            "ed.persist_session_snapshot" => route_persist_session_snapshot(&request, &state),
            "ed.delete_session_snapshot" => route_delete_session_snapshot(&request, &state),
            "ed.list_session_snapshots" => route_list_session_snapshots(&state),
            "ed.persist_open_tabs" => route_persist_open_tabs(&request, &state),
            "ed.list_open_tabs" => route_list_open_tabs(&state),
            "ag.list_blocks" => route_list_blocks(&request, &state),
            "ag.list_sessions" => route_list_agent_sessions(&state),
            "ag.save_session" => route_save_agent_session(&request, &state),
            "ag.save_turn" => route_save_agent_turn(&request, &state),
            "ag.list_turns" => route_list_agent_turns(&request, &state),
            "ag.list_turn_events" => {
                ag::history_routes::route_list_agent_turn_events(&request, &state)
            }
            "ag.list_unresolved_effects" => {
                ag::history_routes::route_list_unresolved_effects(&state)
            }
            "ag.acknowledge_effects" => {
                ag::history_routes::route_acknowledge_effects(&request, &state)
            }
            "ag.list_task_runs" => route_list_agent_task_runs(&request, &state),
            "ag.propose_decision" => route_propose_decision(&request, &state),
            "ag.resolve_decision" => route_resolve_decision(&request, &state),
            "ag.finish_operation_interaction" => {
                ag::task_runtime::route_finish_operation_interaction(&request, &state)
            }
            "ag.list_plans" => route_list_plans(&request, &state),
            "ag.delete_session" => route_delete_agent_session(&request, &state),
            "ag.compact_session" => ag::history_routes::route_compact_session(&request, &state),
            "ag.fork_session" => ag::history_routes::route_fork_session(&request, &state),
            "ref.list_candidates" => route_ref_list_candidates(&request, &state),
            "ref.resolve_anchor" => route_ref_resolve_anchor(&request, &state),
            "ref.verify_anchor" => route_ref_verify_anchor(&request, &state),
            "ref.build_injection" => route_ref_build_injection(&request, &state),
            "ast.list_entries" => route_ast_list_entries(&state),
            "ast.create_entry" => route_ast_create_entry(&request, &state),
            "ast.update_entry" => route_ast_update_entry(&request, &state),
            "ast.set_entry_enabled" => route_ast_set_entry_enabled(&request, &state),
            "ast.revoke_entry" => route_ast_revoke_entry(&request, &state),
            "ast.confirm_entry" => route_ast_confirm_entry(&request, &state),
            "ast.reclassify_memory" => route_ast_reclassify_memory(&request, &state),
            // 注册表已放行但路由缺失：实现期补全各模块 command（视为内部错误）。
            other => Err(IpcError::new(
                "IPC_ROUTE_MISSING",
                &format!("command 已注册但未接线: {other}"),
                false,
                false,
            )),
        }
    });
    if routed.is_ok()
        && matches!(
            request.command.as_str(),
            "ws.open_workspace" | "ws.switch_workspace" | "ws.close_workspace"
        )
    {
        if let Some(sessions) = app.try_state::<ComponentSessions>() {
            sessions.clear();
        }
        // SYS-UPG-02 / EMB-2-1：工作区边界切换时作废所有在途 UI 桥接挂起请求与离屏渲染会话，并执行被动 WAL 检查点，防止跨项目串档与 WAL 膨胀。
        ipc::ui_bridge::cancel_all_bridge_calls(&app, "workspace_changed");
        if let Some(offscreen_hub) =
            app.try_state::<ipc::offscreen_renderer::OffscreenRendererHub>()
        {
            offscreen_hub.invalidate_for_workspace_switch(&app, "workspace_changed");
        }
        if let Some(float_hub) = app.try_state::<ipc::agent_float::AgentFloatHub>() {
            float_hub.close_all(&app);
        }
        if let Ok(conn) = state.db.lock() {
            let _ = db::checkpoint_and_optimize(&conn);
        }
    }
    match routed {
        Ok(result) => CommandResponse {
            correlation_id,
            result: Some(result),
            error: None,
        },
        Err(error) => CommandResponse {
            correlation_id,
            result: None,
            error: Some(error),
        },
    }
}

/// 默认窗口宽 1440；启动时按当前屏幕可用宽度钳制，避免小屏窗口溢出，同时保留 minWidth。
fn clamp_initial_window_width<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let screen = monitor.size().to_logical::<f64>(scale);
    let max_width = (screen.width - 80.0).max(1080.0);
    if max_width >= 1440.0 {
        return;
    }
    let height = window
        .inner_size()
        .ok()
        .map(|size| size.to_logical::<f64>(scale).height)
        .unwrap_or(800.0);
    let _ = window.set_size(tauri::LogicalSize::new(max_width, height));
}

/// PI-AVW-01 · 前端 `UiAgentBridge` 回传反向 UI 工具执行回执（BR-SYS-STATE-009）。
#[tauri::command]
fn ag_ui_tool_response(
    response: ipc::ui_bridge::UiBridgeResponseV1,
    hub: tauri::State<'_, ipc::ui_bridge::UiBridgeHub>,
) -> Result<bool, IpcError> {
    hub.deliver_response(response)
}

/// AE-FOLLOWUP-03 · 离屏无窗口渲染宿主就绪握手。
#[tauri::command]
fn ag_offscreen_ready(
    hub: tauri::State<'_, ipc::offscreen_renderer::OffscreenRendererHub>,
) {
    hub.mark_ready();
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-008
 * type:     API
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-VERIFY-003
 * term_ref: TERM-SYS-006
 * boundary: in=UiActionAvailabilitySyncV1FromFrontend | out=SyncedCountsAndRevisionJson | does_not=persist_to_workspace_db_or_execute_business_write
 */
/// 前端 `UiCommandRegistry` 挂载/卸载处理器或 `data-ui-target` 锚点变化时同步实时可用动作集合。
#[tauri::command]
fn sys_sync_ui_action_availability(
    sync: action_engine::UiActionAvailabilitySyncV1,
    hub: tauri::State<'_, action_engine::ActionRegistryHub>,
) -> Result<serde_json::Value, IpcError> {
    let (actions_count, anchors_count, revision) = hub.sync_ui_availability(sync);
    Ok(serde_json::json!({
        "mountedActions": actions_count,
        "mountedAnchors": anchors_count,
        "revision": revision,
    }))
}

#[tauri::command]
fn sys_sync_ude_op_catalog(
    catalog: serde_json::Value,
) -> Result<serde_json::Value, IpcError> {
    let (domains, version) = ag::docx_ude_tools::sync_live_ude_catalog(catalog)?;
    Ok(serde_json::json!({
        "syncedDomains": domains,
        "version": version,
    }))
}

#[cfg(target_os = "macos")]
const MENU_EDIT_SELECT_ALL_ID: &str = "edit.select_all";
/// 原生 View → 外观 菜单：只广播偏好，主题解析仍由前端 themeStore 统一负责。
const MENU_THEME_SYSTEM_ID: &str = "view.theme.system";
const MENU_THEME_LIGHT_ID: &str = "view.theme.light";
const MENU_THEME_DARK_ID: &str = "view.theme.dark";

/// macOS 菜单栏（与 Tauri 默认菜单结构对齐），仅将 Edit -> Select All（⌘A）从
/// `PredefinedMenuItem::select_all` 替换为受控菜单项：AppKit 原生 `selectAll:` 会在
/// 派发前拦截 ⌘A、绕过前端 `keydown` 并在分页 ProseMirror / 表格编辑器 / 预览面失效。
/// 改为广播 `sys:menu-select-all` 后，由前端统一按当前焦点上下文执行全选。
#[cfg(target_os = "macos")]
fn build_macos_app_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};

    let app_name = app.package_info().name.clone();
    let app_submenu = Submenu::with_items(
        app,
        app_name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    let file_submenu = Submenu::with_items(
        app,
        "File",
        true,
        &[&PredefinedMenuItem::close_window(app, None)?],
    )?;

    let select_all_item = MenuItem::with_id(
        app,
        MENU_EDIT_SELECT_ALL_ID,
        "Select All",
        true,
        Some("CmdOrCtrl+A"),
    )?;
    let edit_submenu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &select_all_item,
        ],
    )?;

    let theme_system_item =
        MenuItem::with_id(app, MENU_THEME_SYSTEM_ID, "Follow System", true, None::<&str>)?;
    let theme_light_item =
        MenuItem::with_id(app, MENU_THEME_LIGHT_ID, "Light", true, None::<&str>)?;
    let theme_dark_item =
        MenuItem::with_id(app, MENU_THEME_DARK_ID, "Dark", true, None::<&str>)?;
    let view_submenu = Submenu::with_items(
        app,
        "View",
        true,
        &[&theme_system_item, &theme_light_item, &theme_dark_item],
    )?;

    let window_submenu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    Menu::with_items(
        app,
        &[&app_submenu, &file_submenu, &edit_submenu, &view_submenu, &window_submenu],
    )
}

/// SYS-UPG-02：离屏渲染辅助窗口最小 IPC 白名单（防止渲染不可信文档时越权触发写盘/账号/代理命令）。
pub(crate) fn is_offscreen_command_allowed(command: &str) -> bool {
    #[cfg(debug_assertions)]
    if command == "ag_dev_log_ingest" {
        return true;
    }
    matches!(command, "ag_offscreen_ready" | "ag_ui_tool_response")
}

/// SYS-UPG-02：统一 WebView 导航安全白名单——主窗口与 `offscreen-renderer` 均禁止外网与 `file://` 导航。
pub(crate) fn is_webview_navigation_allowed(
    window_label: &str,
    url: &tauri::Url,
    dev_url: Option<&tauri::Url>,
    is_dev: bool,
) -> bool {
    let is_main = window_label == "main";
    let is_agent_float = ipc::agent_float::is_agent_float_window(window_label);
    let is_offscreen = window_label == ipc::offscreen_renderer::OFFSCREEN_WINDOW_LABEL;
    if !is_main && !is_agent_float && !is_offscreen {
        return false;
    }
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "binder-preview" | "asset" => (is_main || is_agent_float) && url.host_str() == Some("localhost"),
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "blob" => true,
        "http" | "https" => {
            let allowed_local_host = if is_main || is_agent_float {
                matches!(
                    url.host_str(),
                    Some("tauri.localhost" | "asset.localhost" | "binder-preview.localhost")
                )
            } else {
                matches!(url.host_str(), Some("tauri.localhost"))
            };
            allowed_local_host || (is_dev && dev_url.is_some_and(|dev| dev.origin() == url.origin()))
        }
        _ => false,
    }
}

pub fn run() {
    tauri::Builder::default()
        .manage(ComponentSessions::default())
        .manage(ipc::ui_bridge::UiBridgeHub::default())
        .manage(ipc::offscreen_renderer::OffscreenRendererHub::default())
        .manage(ipc::agent_float::AgentFloatHub::default())
        .manage(action_engine::ActionRegistryHub::default())
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Moved(_) => {
                if ipc::agent_float::is_agent_float_window(window.label()) {
                    if let Some(hub) = window
                        .app_handle()
                        .try_state::<ipc::agent_float::AgentFloatHub>()
                    {
                        hub.handle_window_moved(window.app_handle(), window.label());
                    }
                }
            }
            tauri::WindowEvent::Destroyed => {
                if window.label() == "main" {
                    if let Some(hub) = window
                        .app_handle()
                        .try_state::<ipc::agent_float::AgentFloatHub>()
                    {
                        hub.close_all(window.app_handle());
                    }
                    if let Some(hub) = window
                        .app_handle()
                        .try_state::<ipc::offscreen_renderer::OffscreenRendererHub>()
                    {
                        hub.destroy_window(window.app_handle());
                    }
                    // SYS-UPG-02：主窗口销毁退出前执行被动 WAL checkpoint + PRAGMA optimize，确保控制态刷回主库。
                    if let Some(state) = window.app_handle().try_state::<AppState>() {
                        if let Ok(conn) = state.db.lock() {
                            let _ = db::checkpoint_and_optimize(&conn);
                        }
                    }
                } else if window.label() == ipc::offscreen_renderer::OFFSCREEN_WINDOW_LABEL {
                    if let Some(hub) = window
                        .app_handle()
                        .try_state::<ipc::offscreen_renderer::OffscreenRendererHub>()
                    {
                        hub.mark_closed();
                    }
                } else if ipc::agent_float::is_agent_float_window(window.label()) {
                    if let Some(hub) = window
                        .app_handle()
                        .try_state::<ipc::agent_float::AgentFloatHub>()
                    {
                        hub.handle_window_destroyed(window.app_handle(), window.label());
                    }
                }
            }
            _ => {}
        })
        .register_uri_scheme_protocol(COMPONENT_SCHEME, serve_component)
        .plugin(tauri::plugin::Builder::<tauri::Wry>::new("local-navigation")
            .on_navigation(|webview, url| {
                is_webview_navigation_allowed(
                    webview.label(),
                    url,
                    webview.app_handle().config().build.dev_url.as_ref(),
                    tauri::is_dev(),
                )
            }).build())
        .plugin(tauri_plugin_dialog::init())
        .on_menu_event(|app, event| {
            #[cfg(target_os = "macos")]
            if event.id() == MENU_EDIT_SELECT_ALL_ID {
                let focused = app
                    .webview_windows()
                    .into_values()
                    .find(|win| win.is_focused().unwrap_or(false));
                if let Some(win) = focused {
                    let _ = win.emit("sys:menu-select-all", ());
                } else if let Some(win) = app.get_webview_window("main") {
                    let _ = win.emit("sys:menu-select-all", ());
                } else {
                    let _ = app.emit("sys:menu-select-all", ());
                }
            }
            let theme_preference = if event.id() == MENU_THEME_SYSTEM_ID {
                Some("system")
            } else if event.id() == MENU_THEME_LIGHT_ID {
                Some("light")
            } else if event.id() == MENU_THEME_DARK_ID {
                Some("dark")
            } else {
                None
            };
            if let Some(preference) = theme_preference {
                // 广播到主窗口与所有独立悬浮窗口，保持外观一致。
                let _ = app.emit("sys:theme-preference", preference);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        })
        .setup(|app| {
            clamp_initial_window_width(&app.handle());
            #[cfg(debug_assertions)]
            ag::dev_log::attach_app_handle(&app.handle());
            #[cfg(target_os = "macos")]
            {
                let menu = build_macos_app_menu(&app.handle())?;
                app.set_menu(menu)?;
                macos_exit_guard::install(&app.handle())
                    .map_err(std::io::Error::other)?;
            }
            // workspace.db 与 doc-runtime 落应用数据目录（控制态与运行期工作目录，非用户正文；承 BR-SYS-PERSIST-001）。
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            doc::init_runtime_root(&data_dir.join("doc-runtime"));
            let conn = db::open_and_migrate(&data_dir.join("workspace.db"))?;
            // 异常退出清算（BR-SYS-STATE-005）：必须先于任何 workspace/会话/历史恢复执行——残留
            // pending diff 一律过期，残留未保存内容一律丢弃，不得被当作可信态复活（APP-CLOSE-DIFF-LIFECYCLE-01）。
            for (workspace_id, report) in de::lifecycle::sweep_all_workspaces_on_startup(&conn)?
            {
                if report.expired_pending > 0
                    || report.discarded_dirty_snapshots > 0
                    || report.discarded_awaiting_save_diffs > 0
                {
                    eprintln!(
                        "[app-close] workspace_id={workspace_id} 异常退出清算：expired_pending={} discarded_dirty_snapshots={} discarded_awaiting_save_diffs={}",
                        report.expired_pending,
                        report.discarded_dirty_snapshots,
                        report.discarded_awaiting_save_diffs
                    );
                }
            }
            let interrupted_task_runs = ag::task::mark_all_stale_as_interrupted(&conn)?;
            if interrupted_task_runs > 0 {
                eprintln!(
                    "[agent-task] startup cleanup: interrupted_task_runs={interrupted_task_runs}"
                );
            }
            let interrupted_workspace_operations =
                workspace::operation::interrupt_nonterminal_plans(&conn)?;
            if interrupted_workspace_operations > 0 {
                eprintln!(
                    "[workspace-operation] startup cleanup: interrupted_plans={interrupted_workspace_operations}"
                );
            }
            app.manage(AppState {
                db: std::sync::Arc::new(Mutex::new(conn)),
                registry: build_registry(),
                assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
                active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
            });
            Ok(())
        })
        .invoke_handler(|invoke: tauri::ipc::Invoke<tauri::Wry>| {
            if invoke.message.webview().url().is_ok_and(|url| is_component_preview_url(&url)) {
                invoke.resolver.reject("组件预览不能调用 Binder 命令");
                return true;
            }
            if invoke.message.webview().label() == ipc::offscreen_renderer::OFFSCREEN_WINDOW_LABEL
                && !is_offscreen_command_allowed(invoke.message.command())
            {
                invoke
                    .resolver
                    .reject("离屏渲染窗口仅允许只读就绪与回执命令");
                return true;
            }
            #[cfg(debug_assertions)]
            if matches!(
                invoke.message.command(),
                "ag_verify_run" | "ag_verify_cancel" | "ag_dev_log_ingest" | "ag_dev_log_snapshot"
            ) {
                let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                    ag::verification::ag_verify_run,
                    ag::verification::ag_verify_cancel,
                    ag::dev_log::ag_dev_log_ingest,
                    ag::dev_log::ag_dev_log_snapshot
                ];
                return handler(invoke);
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            dispatch,
            ag_start_turn,
            ag::history_routes::ag_compact_session,
            ag::attachments::ag_stage_attachment,
            ag::attachments::ag_unstage_attachment,
            ag::attachments::ag_read_attachment_preview,
            ag::attachments::ag_probe_model_capabilities,
            ag::turn_runtime::ag_supply_context,
            ag_cancel_turn,
            ag::turn_control::ag_steer_turn,
            ag_ack_preview,
            ag_ui_tool_response,
            ag_offscreen_ready,
            sys_sync_ui_action_availability,
            sys_sync_ude_op_catalog,
            byok_upload,
            byok_list_providers,
            byok_delete_key,
            byok_test_connection,
            list_models,
            ent::commands::ent_subscription_status,
            ent::commands::ent_telemetry_get_opt_in,
            ent::commands::ent_telemetry_set_opt_in,
            ent::commands::ent_telemetry_emit,
            acct::commands::acct_status,
            acct::commands::acct_login,
            acct::commands::acct_logout,
            ag_request_assist,
            ag_finish_assist
        ];
            handler(invoke)
        })
        .build(tauri::generate_context!())
        .expect("error while building Binder")
        .run(|app_handle, event| {
            /*
             * @GOV
             * codes:    BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-004
             * type:     GUARD
             * chain:    APP-CLOSE
             * rules:    BR-SYS-STATE-004
             * boundary: in=ExitRequestedAndMainWindowPresence | out=frontendCloseRequestEmittedOrRuntimeExitAllowed(noHeadlessProcessResidue)
             */
            // BR-SYS-STATE-004（APP-CLOSE-DIFF-LIFECYCLE-01）：Cmd+Q / Dock 退出 / 系统关机到达的是
            // 应用级 RunEvent::ExitRequested，不经过窗口的 WindowEvent::CloseRequested。此前只有
            // App.tsx 的 onCloseRequested 拦截窗口关闭按钮一条路径，Cmd+Q 完全绕过关闭前清点/弹窗。
            // 主窗口仍存在时拦截默认退出，并显式广播给 React 进入 requestClose()。不能在此直接
            // window.close()：实测该路径不会可靠触发 WebView 的 onCloseRequested，因此会绕过弹窗。
            // 窗口已经销毁时不能再 prevent_exit：Tauri 会因最后一个窗口销毁再次派发 ExitRequested；
            // 若仍拦截，会留下无窗口的后台进程。
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if app_handle.get_webview_window("main").is_some() {
                    api.prevent_exit();
                    match app_handle.emit("sys:exit-requested", ()) {
                        Ok(()) => eprintln!(
                            "[app-close] 原生退出已拦截，已向前端广播 sys:exit-requested"
                        ),
                        Err(error) => eprintln!(
                            "[app-close] 原生退出已拦截，但广播 sys:exit-requested 失败: {error}"
                        ),
                    }
                } else {
                    eprintln!(
                        "[app-close] 原生退出未拦截：main 窗口已不存在，允许运行时退出"
                    );
                }
            }
        });
}
