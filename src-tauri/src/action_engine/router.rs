//! WP-AE-07 · 统一应用动作双路路由器（ActionRouter）。
//!
//! 承接 A-SYS-I-P-02 §5.3（SYS-ACTION-BUS / BR-SYS-VERIFY-003）：
//! - `BackendRust` 动作经对应编译期能力句柄直调；
//! - `FrontendUi` 动作先校验实时挂载态，未挂载立即快速失败，已挂载经 `UiBridgeHub` 转发；
//! - `GuideOnly` 动作不执行任何副作用，仅返回导览锚点与说明。

use crate::action_engine::handles::{
    ActionHandler, S0ReadHandle, S1ReversibleHandle, S2ProposalHandle, S3DecisionHandle,
};
use crate::action_engine::registry::RegisteredAction;
use crate::action_engine::spec::{ActionInvokeResult, ActionOutcomeKind};
use crate::ag::blocks::AgentReadContext;
use crate::ipc::ui_bridge::{
    request_frontend, UiBridgeOp, UiBridgeRequestV1, DEFAULT_UI_BRIDGE_TIMEOUT_MS,
};
use crate::ipc::IpcError;
use rusqlite::Connection;
use serde_json::Value;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// 后端动作路由上下文。
pub struct ActionRouterContext<'a> {
    pub read_ctx: &'a AgentReadContext,
    pub workspace_id: &'a str,
    pub ws_root: &'a Path,
    pub db: &'a Arc<Mutex<Connection>>,
    pub turn_id: &'a str,
    pub call_id: &'a str,
    pub cancelled: Option<&'a AtomicBool>,
    pub s1_overwrite_confirmed: bool,
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-006
 * type:     IO
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-VERIFY-003
 * term_ref: TERM-SYS-006
 * boundary: in=PolicyApprovedBackendActionAndScopedContext | out=ActionInvokeResultFromCompileTimeIsolatedHandle | does_not=bypass_handle_isolation_or_execute_when_cancelled
 */
/// 执行已通过 `ActionPolicyEngine` 裁决的后端动作（按编译期句柄隔离）。
pub fn dispatch_backend_action(
    registered: &RegisteredAction,
    ctx: &ActionRouterContext<'_>,
    params: &Value,
) -> ActionInvokeResult {
    let action_id = registered.spec.action_id.clone();
    if ctx
        .cancelled
        .is_some_and(|flag| flag.load(Ordering::SeqCst))
    {
        return ActionInvokeResult {
            action_id,
            ok: false,
            outcome_kind: ActionOutcomeKind::Denied,
            payload: None,
            error: Some(IpcError::new(
                "ACTION_TURN_CANCELLED",
                "回合已取消，动作未执行",
                false,
                false,
            )),
        };
    }

    let s0 = S0ReadHandle::new(
        ctx.read_ctx,
        ctx.workspace_id,
        ctx.ws_root,
        ctx.db,
        ctx.turn_id,
        ctx.call_id,
        ctx.cancelled,
    );

    let result = match &registered.handler {
        ActionHandler::S0Read(func) => func(&s0, params),
        ActionHandler::S1Reversible(func) => {
            let s1 = S1ReversibleHandle::with_confirmed_overwrite(s0, ctx.s1_overwrite_confirmed);
            func(&s1, params)
        }
        ActionHandler::S2Proposal(func) => {
            let s2 = S2ProposalHandle { read: s0 };
            func(&s2, params)
        }
        ActionHandler::S3Decision(func) => {
            let s3 = S3DecisionHandle { read: s0 };
            func(&s3, params)
        }
        ActionHandler::GuideOnly => {
            return ActionInvokeResult {
                action_id,
                ok: true,
                outcome_kind: ActionOutcomeKind::GuideOnly,
                payload: Some(serde_json::json!({
                    "guideOnly": true,
                    "summary": registered.spec.summary,
                    "uiAnchor": registered.spec.ui_anchor,
                })),
                error: None,
            };
        }
        ActionHandler::FrontendUi { .. } => {
            return ActionInvokeResult {
                action_id,
                ok: false,
                outcome_kind: ActionOutcomeKind::Unavailable,
                payload: None,
                error: Some(IpcError::new(
                    "ACTION_RUNTIME_MISMATCH",
                    "FrontendUi 动作须经 dispatch_frontend_ui_action 路由",
                    false,
                    false,
                )),
            };
        }
    };

    match result {
        Ok(payload) => ActionInvokeResult {
            action_id,
            ok: true,
            outcome_kind: ActionOutcomeKind::Executed,
            payload: Some(payload),
            error: None,
        },
        Err(err) => ActionInvokeResult {
            action_id,
            ok: false,
            outcome_kind: ActionOutcomeKind::Denied,
            payload: None,
            error: Some(err),
        },
    }
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-IO-SYS-SYS-ACTION-BUS-007
 * type:     IO
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-VERIFY-003
 * term_ref: TERM-SYS-003, TERM-SYS-006
 * boundary: in=PolicyApprovedFrontendUiActionMountedFlagAndTauriAppHandle | out=ActionInvokeResultViaUiBridgeHubOrFastUnmountedRejection | does_not=wait_bridge_timeout_when_unmounted_or_bypass_x_forbid_012
 */
/// 路由已授权的前端 `FrontendUi` 动作：未挂载时即时快速拒绝；已挂载经 `UiBridgeHub` 下发。
pub async fn dispatch_frontend_ui_action<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    registered: &RegisteredAction,
    mounted: bool,
    turn_id: &str,
    call_id: &str,
    params: &Value,
    toast_hint: Option<&str>,
    cancelled: Option<&AtomicBool>,
) -> ActionInvokeResult {
    let action_id = registered.spec.action_id.clone();
    if !mounted {
        return ActionInvokeResult {
            action_id: action_id.clone(),
            ok: false,
            outcome_kind: ActionOutcomeKind::Unavailable,
            payload: Some(serde_json::json!({
                "mounted": false,
                "uiAnchor": registered.spec.ui_anchor,
            })),
            error: Some(IpcError::new(
                "ACTION_UI_NOT_MOUNTED",
                &format!("前端视图动作 `{action_id}` 当前未挂载，已即时拒绝（不等待超时）"),
                true,
                false,
            )),
        };
    }

    let ui_command_id = match &registered.handler {
        ActionHandler::FrontendUi { ui_command_id } => ui_command_id.clone(),
        _ => {
            return ActionInvokeResult {
                action_id,
                ok: false,
                outcome_kind: ActionOutcomeKind::Unavailable,
                payload: None,
                error: Some(IpcError::new(
                    "ACTION_RUNTIME_MISMATCH",
                    "非 FrontendUi 动作不可走前端桥接路由",
                    false,
                    false,
                )),
            };
        }
    };

    let (op, bridge_args) = if ui_command_id == "ui.guide.spotlight" {
        (
            UiBridgeOp::HighlightTarget,
            serde_json::json!({
                "targetId": params.get("targetId").or_else(|| params.get("target_id")).cloned().unwrap_or(Value::String(String::new())),
                "label": params.get("label").cloned().unwrap_or(Value::Null),
                "openModal": params.get("openModal").or_else(|| params.get("open_modal")).cloned().unwrap_or(Value::Null),
            }),
        )
    } else {
        (
            UiBridgeOp::ExecCommand,
            serde_json::json!({
                "commandId": ui_command_id,
                "params": params,
                "toastHint": toast_hint,
            }),
        )
    };

    let req = UiBridgeRequestV1::new(
        call_id,
        turn_id,
        op,
        bridge_args,
        registered
            .spec
            .timeout_ms
            .max(DEFAULT_UI_BRIDGE_TIMEOUT_MS),
    );
    match request_frontend(app, req, cancelled).await {
        Ok(resp) if resp.ok => ActionInvokeResult {
            action_id,
            ok: true,
            outcome_kind: ActionOutcomeKind::Executed,
            payload: resp.payload.or_else(|| Some(serde_json::json!({ "ok": true }))),
            error: None,
        },
        Ok(resp) => ActionInvokeResult {
            action_id,
            ok: false,
            outcome_kind: if resp.deferred_by_user_lock {
                ActionOutcomeKind::Unavailable
            } else {
                ActionOutcomeKind::Denied
            },
            payload: Some(serde_json::json!({
                "deferredByUserLock": resp.deferred_by_user_lock,
            })),
            error: Some(resp.error.unwrap_or_else(|| {
                IpcError::new("UI_COMMAND_FAILED", "前端视图动作执行失败", true, false)
            })),
        },
        Err(err) => ActionInvokeResult {
            action_id,
            ok: false,
            outcome_kind: ActionOutcomeKind::Unavailable,
            payload: None,
            error: Some(err),
        },
    }
}
