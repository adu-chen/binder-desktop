/**
 * PI-AVW-01 / PI-AVW-02 · 前端 UI 代理桥接（UiAgentBridge）· 薄分发入口
 *
 * 承接 A-SYS-I-P-02 §5.2（BR-SYS-STATE-009）与 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002 / TERM-SYS-003）：
 * 监听后端 `ag:ui_tool_request` 与 `ag:ui_tool_cancel`，维护取消账本，并按 op 分发给
 * `uiEmbodimentHandlers`（具身感知/操控）与 `uiUdeBridgeHandlers`（DOCX/HTML UDE）。
 *
 * EMB-2-1（P1-1）：本文件只保留监听注册、取消路由与薄分发；对外导出 100% 向后兼容。
 */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { devTrace } from "./feDevLog";
import { cacheVisualCapturePreview, type VisualCaptureTargetKind } from "./visualCapture";
import { syncUiActionAvailabilityNow } from "./uiCommandRegistry";
import { syncUdeOpCatalogNow } from "../docxUde";
import { executeUiEmbodimentOp } from "./uiAgentBridgeEmbodiment";
import { executeUiUdeBridgeOp } from "./uiAgentBridgeUde";

export type UiBridgeOp =
  | "get_snapshot"
  | "audit_layout"
  | "capture_visual"
  | "export_headless_render_snapshot"
  | "exec_command"
  | "highlight_target"
  | "ude_inspect"
  | "ude_stage"
  | "html_ude_inspect"
  | "html_ude_stage";

export interface UiBridgeRequestV1 {
  callId: string;
  turnId: string;
  op: UiBridgeOp;
  args: Record<string, unknown>;
  timeoutMs: number;
  issuedAt: number;
}

export interface UiBridgeError {
  code: string;
  message: string;
  retriable: boolean;
  reauth_required: boolean;
}

export interface UiBridgeResponseV1 {
  callId: string;
  turnId: string;
  ok: boolean;
  payload?: unknown;
  error?: UiBridgeError;
  deferredByUserLock: boolean;
}

export interface UiBridgeCancelNoticeV1 {
  callId: string;
  turnId: string;
  reason: string;
}

const unlisteners: UnlistenFn[] = [];
let startPromise: Promise<void> | null = null;
let bridgeGeneration = 0;
const cancelledCallIds = new Set<string>();
const MAX_CANCEL_HISTORY = 256;

function markCancelled(callId: string): void {
  if (cancelledCallIds.size >= MAX_CANCEL_HISTORY) {
    const first = cancelledCallIds.values().next().value;
    if (first !== undefined) cancelledCallIds.delete(first);
  }
  cancelledCallIds.add(callId);
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007, BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-007
 * type:     API
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-002, BR-SYS-STATE-009
 * term_ref: TERM-SYS-003
 * boundary: in=UiBridgeRequestV1(callId,turnId,op,args) | out=UiBridgeResponseV1(whitelistedReadResultOrUnifiedError) | delegate=collectUiSnapshot,runLayoutAudit | does_not=execute_unregistered_or_disk_mutating_command
 */
export async function executeUiBridgeRequest(
  req: UiBridgeRequestV1,
): Promise<UiBridgeResponseV1> {
  devTrace("AG_VISUAL", "INFO", "ui_bridge.call_lifecycle", `fe_received op=${req.op}`, {
    traceId: req.turnId,
    meta: { callId: req.callId, uiBridgeOp: req.op, phase: "fe_received", route: "main_window" },
  });
  if (cancelledCallIds.has(req.callId)) {
    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: false,
      error: {
        code: "UI_BRIDGE_CANCELLED",
        message: "请求已取消，跳过执行",
        retriable: false,
        reauth_required: false,
      },
      deferredByUserLock: false,
    };
  }

  try {
    const embodimentResponse = await executeUiEmbodimentOp(req);
    if (embodimentResponse) return embodimentResponse;

    const udeResponse = await executeUiUdeBridgeOp(req);
    if (udeResponse) return udeResponse;

    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: false,
      error: {
        code: "UI_BRIDGE_OP_UNSUPPORTED",
        message: `当前切片尚未开放 UI 桥接操作: ${req.op}`,
        retriable: false,
        reauth_required: false,
      },
      deferredByUserLock: false,
    };
  } catch (err) {
    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: false,
      error: {
        code: "UI_BRIDGE_EXEC_ERROR",
        message: err instanceof Error ? err.message : String(err),
        retriable: true,
        reauth_required: false,
      },
      deferredByUserLock: false,
    };
  }
}

export { expandHtmlEmbedHtmlAssetOps, expandHtmlEmbedImageOps } from "./uiAgentBridgeUde";

/** 启动前端 `UiAgentBridge` 监听（幂等，在 Workbench 挂载时调用）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-019
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=NoInput | out=BridgeDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export async function startUiAgentBridge(): Promise<void> {
  if (unlisteners.length > 0) return;
  if (startPromise) return startPromise;
  const generation = ++bridgeGeneration;
  const task = (async () => {
    const listeners: UnlistenFn[] = [];
    const register = async <Payload>(
      event: string,
      handler: (event: { payload: Payload }) => void,
    ) => {
      const unlisten = await listen<Payload>(event, handler);
      if (generation !== bridgeGeneration) {
        unlisten();
        for (const registered of listeners) registered();
        return false;
      }
      listeners.push(unlisten);
      return true;
    };

    if (
      !(await register<UiBridgeCancelNoticeV1>("ag:ui_tool_cancel", ({ payload }) => {
        markCancelled(payload.callId);
      }))
    ) {
      return;
    }

    if (
      !(await register<UiBridgeRequestV1>("ag:ui_tool_request", ({ payload }) => {
        void (async () => {
          const response = await executeUiBridgeRequest(payload);
          if (cancelledCallIds.has(payload.callId)) return;
          try {
            await invoke("ag_ui_tool_response", { response });
          } catch {
            /* 后端超时/回合终态后通道已释放，静默忽略 */
          }
        })();
      }))
    ) {
      return;
    }

    if (
      !(await register<{
        callId: string;
        mime: "image/png" | "image/jpeg";
        widthPx: number;
        heightPx: number;
        byteLen?: number;
        targetKind: VisualCaptureTargetKind;
        dataBase64: string;
      }>("ag:visual_capture_preview", ({ payload }) => {
        if (!payload?.callId || !payload?.dataBase64) return;
        cacheVisualCapturePreview(payload.callId, {
          mime: payload.mime,
          widthPx: payload.widthPx,
          heightPx: payload.heightPx,
          byteLen: payload.byteLen ?? 0,
          cropRect: { x: 0, y: 0, width: payload.widthPx, height: payload.heightPx },
          targetKind: payload.targetKind,
          dataBase64: payload.dataBase64,
        });
      }))
    ) {
      return;
    }

    unlisteners.push(...listeners);
    void syncUiActionAvailabilityNow();
    void syncUdeOpCatalogNow();
  })();

  startPromise = task;
  try {
    await task;
  } finally {
    if (startPromise === task) startPromise = null;
  }
}

/** 注销前端 `UiAgentBridge` 监听（Workbench 卸载时调用）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-020
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=NoInput | out=BridgeStopped | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function stopUiAgentBridge(): void {
  bridgeGeneration += 1;
  for (const un of unlisteners) un();
  unlisteners.length = 0;
  startPromise = null;
  cancelledCallIds.clear();
}
