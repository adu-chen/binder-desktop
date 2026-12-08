/**
 * PI-AVW-01 / PI-AVW-02 · 前端 UI 代理桥接（UiAgentBridge）
 *
 * 承接 A-SYS-I-P-02 §5.2（BR-SYS-STATE-009）与 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002 / TERM-SYS-003）：
 * 监听后端 `ag:ui_tool_request` 与 `ag:ui_tool_cancel`，在白名单内执行 L1/L2 只读感知
 * （后续 Slice 2/3 接入 L3 视觉捕获、统一命令总线与 Spotlight），并通过 `ag_ui_tool_response` 回传。
 */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { collectUiSnapshot } from "./uiSnapshot";
import {
  buildLayoutAuditReportFromHtmlProbe,
  checkLayoutAuditTargetActive,
  runLayoutAudit,
} from "./layoutAuditProbe";
import {
  cacheVisualCapturePreview,
  captureVisualTarget,
  type VisualCaptureTargetKind,
} from "./visualCapture";
import {
  executeUiCommand,
  isAllowedUiModal,
  showUiAgentToast,
  syncUiActionAvailabilityNow,
  triggerUiSpotlight,
} from "./uiCommandRegistry";
import { isUserInteracting } from "./uiInteractionLock";
import { waitSurfaceRenderSettled } from "./surfaceRenderContract";
import { ensureBuiltinSurfaceContracts } from "./surfaces";
import { devTrace } from "./feDevLog";
import { ensureHeadlessSession, openDocument } from "./edService";
import { isNativeDocxPreview } from "./docService";
import { mediaSrc } from "./prvService";
import { resolveOpenMode } from "../types/fileFormats";
import { nativeDocxDraftPath } from "./edDraft";
import { edStore } from "../store/edStore";
import { tabsStore } from "../store/tabsStore";
import { getDocxV2Session } from "../docxEngine/index";
import {
  executeEditorUdeTransaction,
  extractActiveEditorLayoutMetrics,
  getEditorUdeState,
  lintEditorDocx,
  prepareUdeVisualOperations,
  projectEditorDocxBlocks,
  projectEditorDocxOverview,
  queryEditorDocxBlocks,
  queryEditorDocxSpans,
  queryEditorDocxTableCells,
} from "./edUdeBridge";
import {
  inspectHtmlDocument,
  stageHtmlEditTransaction,
  type HtmlInspectMode,
} from "./edHtmlUdeBridge";
import { requestActiveHtmlLayoutProbe, type HtmlUdeOp } from "../htmlUde";
import { lintDocxUniversalState, projectLayoutGeometryFeedback, syncUdeOpCatalogNow } from "../docxUde";
import { pinUdeOperationIds } from "../docxUde/blockAndObjectOps";
import {
  buildPendingDiffTargetIndex,
  projectAgentDiffAwareness,
  projectSupersededDiffLinks,
} from "../diffCore";
import type {
  BlockQueryFilter,
  ProjectBlocksOptions,
  SpanQueryFilter,
  TableCellQueryFilter,
  UdeOperation,
} from "../docxUde";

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
    if (req.op === "get_snapshot") {
      const includeExpandedFolders =
        typeof req.args?.includeExpandedFolders === "boolean"
          ? req.args.includeExpandedFolders
          : true;
      const snapshot = collectUiSnapshot({ includeExpandedFolders });
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: snapshot,
        deferredByUserLock: false,
      };
    }

    if (req.op === "export_headless_render_snapshot") {
      const relPath =
        typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      if (!relPath) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: true,
          payload: { hasInMemoryContent: false },
          deferredByUserLock: false,
        };
      }
      const session = edStore.getSnapshot().sessions[relPath];
      const v2Session = getDocxV2Session(relPath);
      const v2PmDoc = v2Session?.pmDoc ?? v2Session?.initialPmDoc ?? null;
      if (v2Session && v2PmDoc) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: true,
          payload: {
            hasInMemoryContent: true,
            editFormat: session?.editFormat ?? "html",
            contentFormat: "pm_json",
            content: JSON.stringify(v2PmDoc),
            stylesCss: v2Session.stylesCss ?? "",
            docRevision: v2Session.docRevision,
          },
          deferredByUserLock: false,
        };
      }
      if (session && session.content !== null) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: true,
          payload: {
            hasInMemoryContent: true,
            editFormat: session.editFormat,
            contentFormat: session.contentFormat,
            content: session.content,
            docRevision: session.sessionVersion,
          },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: { hasInMemoryContent: false },
        deferredByUserLock: false,
      };
    }

    if (req.op === "audit_layout") {
      const relPath =
        typeof req.args?.relPath === "string" ? req.args.relPath : null;
      const targetCheck = checkLayoutAuditTargetActive(relPath);
      if (!targetCheck.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "UI_AUDIT_TARGET_NOT_ACTIVE",
            message:
              targetCheck.reason ??
              "目标文档未处于激活渲染状态，拒绝跨文档布局体检",
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const pageRange = Array.isArray(req.args?.pageRange) && req.args.pageRange.length === 2
        ? ([Number(req.args.pageRange[0]), Number(req.args.pageRange[1])] as [number, number])
        : null;
      const effectivePath = relPath ?? targetCheck.activePath;
      if (effectivePath && /\.html?$/i.test(effectivePath)) {
        const probeRes = await requestActiveHtmlLayoutProbe(effectivePath, 4000).catch(() => ({
          ok: false as const,
          error: "HTML_PROBE_REQUEST_FAILED",
        }));
        if (probeRes.ok && probeRes.report) {
          return {
            callId: req.callId,
            turnId: req.turnId,
            ok: true,
            payload: buildLayoutAuditReportFromHtmlProbe(
              effectivePath,
              probeRes.report,
              Boolean(probeRes.stale),
            ),
            deferredByUserLock: false,
          };
        }
        const fallbackReport = runLayoutAudit({ relPath, pageRange });
        if (probeRes.error && !fallbackReport.degradedReasons.includes(probeRes.error)) {
          fallbackReport.degradedReasons.push(probeRes.error);
        }
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: true,
          payload: fallbackReport,
          deferredByUserLock: false,
        };
      }
      const report = runLayoutAudit({ relPath, pageRange });
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: report,
        deferredByUserLock: false,
      };
    }

    if (req.op === "capture_visual") {
      const relPath =
        typeof req.args?.relPath === "string" && req.args.relPath.trim()
          ? req.args.relPath.trim()
          : null;
      const autoOpen = req.args?.autoOpen === true;
      const restoreTab = req.args?.restoreTab === true;
      const rawKind = typeof req.args?.targetKind === "string" ? req.args.targetKind : "page";
      const targetKind = (
        ["page", "slide", "block", "selection", "diff_preview", "workbench"].includes(rawKind)
          ? rawKind
          : "page"
      ) as VisualCaptureTargetKind;
      const pageIndex =
        typeof req.args?.pageIndex === "number" ? req.args.pageIndex : undefined;
      const blockId =
        typeof req.args?.blockId === "string" && req.args.blockId.trim()
          ? req.args.blockId.trim()
          : undefined;

      const targetCheck = checkLayoutAuditTargetActive(relPath);
      let prevActiveTabId: string | null = null;
      let autoSwitched = false;

      if (!targetCheck.ok) {
        if (!autoOpen || !relPath) {
          return {
            callId: req.callId,
            turnId: req.turnId,
            ok: false,
            error: {
              code: "UI_CAPTURE_TARGET_NOT_ACTIVE",
              message:
                targetCheck.reason ??
                "目标文档未处于激活渲染状态，拒绝跨文档视觉截图",
              retriable: false,
              reauth_required: false,
            },
            deferredByUserLock: false,
          };
        }

        // 方案 A：自动切换/打开目标文档并等待首帧渲染就绪，再执行视觉截图（支持截完可选切回原标签）
        const tabsSnap = tabsStore.getSnapshot();
        prevActiveTabId = tabsSnap.activeTabId;
        const norm = (p: string) => p.trim().replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");
        const targetNorm = norm(relPath);
        const existingTab = tabsSnap.tabs.find((t) => norm(t.path) === targetNorm);
        if (existingTab) {
          tabsStore.activate(existingTab.id);
          showUiAgentToast(`Agent 已切换到「${relPath}」以查看渲染画面`);
        } else {
          // 打开表面统一查格式能力表（BR-SYS-DATA-012）：原生 office/PDF/媒体进只读预览，
          // 可编辑格式（含草稿）进文档标签；避免对二进制走文本读盘失败。
          if (resolveOpenMode(relPath) === "preview") {
            tabsStore.openPreview(relPath);
          } else {
            tabsStore.openDoc(relPath);
            const sess = edStore.getSnapshot().sessions[relPath];
            if (!sess || sess.isHeadless) {
              await openDocument(relPath).catch(() => {});
            }
          }
          showUiAgentToast(`Agent 已打开「${relPath}」以查看渲染画面`);
        }
        autoSwitched = true;

        // 等待目标标签对应的文档画布首帧挂载与渲染就绪（上限 2400ms，避免截到空白加载帧）
        const deadline = Date.now() + 2400;
        while (Date.now() < deadline) {
          const readyCheck = checkLayoutAuditTargetActive(relPath);
          const hasDomSurface =
            typeof document !== "undefined" &&
            (blockId
              ? Boolean(
                  document.querySelector(
                    `[data-block-id="${typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(blockId) : blockId.replace(/"/g, '\\"')}"]`,
                  ),
                )
              : Boolean(
                  document.querySelector(
                    ".editor-paper .ProseMirror, .ed-canvas, .ProseMirror, .prv-panel, .pptx-slide-canvas, [data-pptx-stage='true'], [data-html-canvas-stage='true']",
                  ),
                ));
          if (readyCheck.ok && hasDomSurface) break;
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        // 契约二：渲染就绪等待交由宿主渲染面契约统一处理；
        // 无宿主接管时仍会等一帧，保证不会比既有行为更早截图。
        ensureBuiltinSurfaceContracts();
        await waitSurfaceRenderSettled(
          {
            root: typeof document !== "undefined" ? document : null,
            relPath,
            preferDomOnly: true,
          },
          { timeoutMs: 400 },
        );
      }

      try {
        const captured = await captureVisualTarget({ targetKind, pageIndex, blockId, relPath });
        cacheVisualCapturePreview(req.callId, captured);
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: true,
          payload: {
            ...captured,
            autoOpened: autoSwitched,
            restoredPreviousTab: Boolean(autoSwitched && restoreTab && prevActiveTabId),
          },
          deferredByUserLock: false,
        };
      } finally {
        if (autoSwitched && restoreTab && prevActiveTabId) {
          tabsStore.activate(prevActiveTabId);
        }
      }
    }

    if (req.op === "exec_command") {
      if (isUserInteracting()) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "UI_DEFERRED_BY_USER_LOCK",
            message: "用户正在输入或拖拽操作，已避让本次视图命令以防抢占焦点",
            retriable: true,
            reauth_required: false,
          },
          deferredByUserLock: true,
        };
      }
      const commandId =
        typeof req.args?.commandId === "string" ? req.args.commandId : "";
      const params =
        req.args?.params && typeof req.args.params === "object" && !Array.isArray(req.args.params)
          ? (req.args.params as Record<string, unknown>)
          : {};
      const toastHint =
        typeof req.args?.toastHint === "string" ? req.args.toastHint : undefined;
      const execRes = await executeUiCommand(commandId, params, toastHint);
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: execRes.ok,
        payload: execRes.result,
        error: execRes.error,
        deferredByUserLock: false,
      };
    }

    if (req.op === "highlight_target") {
      const targetId =
        typeof req.args?.targetId === "string" ? req.args.targetId.trim() : "";
      const label =
        typeof req.args?.label === "string" ? req.args.label : undefined;
      const openModal =
        typeof req.args?.openModal === "string" ? req.args.openModal.trim() : "";

      if (openModal) {
        if (!isAllowedUiModal(openModal)) {
          return {
            callId: req.callId,
            turnId: req.turnId,
            ok: false,
            error: {
              code: "UI_MODAL_FORBIDDEN",
              message: `弹窗 ${openModal} 不在受控导览白名单内`,
              retriable: false,
              reauth_required: false,
            },
            deferredByUserLock: false,
          };
        }
        const modalRes = await executeUiCommand("ui.modal.open", { modal: openModal }, label);
        if (!modalRes.ok) {
          return {
            callId: req.callId,
            turnId: req.turnId,
            ok: false,
            error: modalRes.error,
            deferredByUserLock: false,
          };
        }
      }

      if (targetId) {
        const escaped =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(targetId)
            : targetId.replace(/"/g, '\\"');
        const targetEl =
          typeof document !== "undefined"
            ? document.querySelector<HTMLElement>(`[data-ui-target="${escaped}"]`)
            : null;
        if (!targetEl && !openModal) {
          return {
            callId: req.callId,
            turnId: req.turnId,
            ok: false,
            error: {
              code: "UI_TARGET_NOT_FOUND",
              message: `当前界面未找到导览锚点 data-ui-target="${targetId}"，无法渲染 Spotlight 高亮`,
              retriable: false,
              reauth_required: false,
            },
            deferredByUserLock: false,
          };
        }
        if (targetEl) {
          triggerUiSpotlight(targetId, label);
        }
      }

      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: {
          highlighted: Boolean(targetId),
          targetId: targetId || null,
          openedModal: openModal || null,
        },
        deferredByUserLock: false,
      };
    }

    if (req.op === "ude_inspect") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      if (!relPath) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: { code: "UDE_REL_PATH_REQUIRED", message: "ude_inspect 缺少 relPath 参数", retriable: false, reauth_required: false },
          deferredByUserLock: false,
        };
      }
      // G-2: 原生 .docx 经 ensureHeadlessSession 派生到同目录 *.draft.docx，须使用解析后的 targetPath
      let targetPath = relPath;
      if (!getEditorUdeState(targetPath)) {
        const snap = await ensureHeadlessSession(relPath);
        if (snap?.relPath) {
          targetPath = snap.relPath;
        } else if (isNativeDocxPreview(relPath)) {
          targetPath = nativeDocxDraftPath(relPath);
        }
      }
      const liveState = getEditorUdeState(targetPath);
      const liveMeta = liveState
        ? { docRevision: liveState.docRevision, contentHash: liveState.contentHash }
        : {};
      const pendingDiffs = projectAgentDiffAwareness({ relPath: targetPath, onlyPending: true });
      const supersededDiffs = projectSupersededDiffLinks(targetPath);
      const pendingDiffMeta = {
        ...(pendingDiffs.length > 0 ? { pendingDiffs } : {}),
        ...(supersededDiffs.length > 0 ? { supersededDiffs } : {}),
      };
      const mode = typeof req.args?.mode === "string" ? req.args.mode : "overview";
      let payload: unknown;
      if (mode === "overview") {
        const overview = projectEditorDocxOverview(targetPath);
        payload = overview ? { ...overview, ...pendingDiffMeta } : null;
      } else if (mode === "blocks") {
        const opts = (req.args?.options && typeof req.args.options === "object"
          ? req.args.options
          : {}) as ProjectBlocksOptions;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const hasBlockFilter = Array.isArray(opts.blockIds) && opts.blockIds.length > 0;
        const startIndex = typeof opts.startIndex === "number" && opts.startIndex >= 0 ? opts.startIndex : 0;
        const effectiveLimit = !hasBlockFilter && opts.limit === undefined ? 40 : opts.limit;
        const allMatching = projectEditorDocxBlocks(targetPath, {
          ...opts,
          startIndex: 0,
          limit: undefined,
        });
        const totalBlocks = allMatching.length;
        const rawBlocks = hasBlockFilter
          ? allMatching
          : effectiveLimit !== undefined
            ? allMatching.slice(startIndex, startIndex + effectiveLimit)
            : allMatching.slice(startIndex);
        const blocks = targetIdx
          ? rawBlocks.map((b) => {
              const hit = targetIdx.get(b.blockId);
              return hit?.length ? { ...b, pendingDiffIds: hit } : b;
            })
          : rawBlocks;
        const hasMore = !hasBlockFilter && startIndex + blocks.length < totalBlocks;
        payload = {
          ...liveMeta,
          ...pendingDiffMeta,
          totalBlocks,
          returnedCount: blocks.length,
          hasMore,
          ...(hasMore ? { nextStartIndex: startIndex + blocks.length } : {}),
          blocks,
        };
      } else if (mode === "query_blocks") {
        const filter = (req.args?.filter && typeof req.args.filter === "object"
          ? req.args.filter
          : {}) as BlockQueryFilter;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const rawHits = queryEditorDocxBlocks(targetPath, filter);
        const hits = targetIdx
          ? rawHits.map((h) => {
              const hit = targetIdx.get(h.blockId);
              return hit?.length ? { ...h, pendingDiffIds: hit } : h;
            })
          : rawHits;
        payload = { ...liveMeta, ...pendingDiffMeta, hits };
      } else if (mode === "query_spans") {
        const filter = (req.args?.filter && typeof req.args.filter === "object"
          ? req.args.filter
          : {}) as SpanQueryFilter;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const rawHits = queryEditorDocxSpans(targetPath, filter);
        const hits = targetIdx
          ? rawHits.map((h) => {
              const hit = targetIdx.get(h.blockId);
              return hit?.length ? { ...h, pendingDiffIds: hit } : h;
            })
          : rawHits;
        payload = { ...liveMeta, ...pendingDiffMeta, hits };
      } else if (mode === "query_table_cells") {
        const filter = (req.args?.filter && typeof req.args.filter === "object"
          ? req.args.filter
          : {}) as TableCellQueryFilter;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const rawHits = queryEditorDocxTableCells(targetPath, filter);
        const hits = targetIdx
          ? rawHits.map((h) => {
              const hit = targetIdx.get(h.tableId);
              return hit?.length ? { ...h, pendingDiffIds: hit } : h;
            })
          : rawHits;
        payload = { ...liveMeta, ...pendingDiffMeta, hits };
      } else if (mode === "lint") {
        const lintReport = lintEditorDocx(targetPath);
        payload = lintReport ? { ...liveMeta, ...lintReport } : null;
      } else {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "UDE_INSPECT_MODE_INVALID",
            message: `不支持的 ude_inspect mode: ${mode}（可选 overview/blocks/query_blocks/query_spans/query_table_cells/lint）`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      if (payload === null) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: { code: "UDE_SESSION_UNAVAILABLE", message: `无法加载 DOCX 2.0 会话: ${targetPath}`, retriable: false, reauth_required: false },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload,
        deferredByUserLock: false,
      };
    }

    if (req.op === "ude_stage") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      const operations = Array.isArray(req.args?.operations) ? (req.args.operations as UdeOperation[]) : null;
      if (!relPath || !operations || operations.length === 0) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: { code: "UDE_STAGE_ARGS_INVALID", message: "ude_stage 必须提供 relPath 与非空 operations 数组", retriable: false, reauth_required: false },
          deferredByUserLock: false,
        };
      }
      // G-2: 解析原生 .docx → *.draft.docx 映射后的实际会话路径
      let targetPath = relPath;
      if (!getEditorUdeState(targetPath)) {
        const snap = await ensureHeadlessSession(relPath);
        if (snap?.relPath) {
          targetPath = snap.relPath;
        } else if (isNativeDocxPreview(relPath)) {
          targetPath = nativeDocxDraftPath(relPath);
        }
      }
      const preUdeState = getEditorUdeState(targetPath);
      const edSnapBefore = edStore.getSnapshot();
      const edSessBefore = edSnapBefore.sessions[targetPath];
      const dryRun = Boolean(req.args?.dryRun);
      const expectedRevision = typeof req.args?.expectedRevision === "number"
        ? req.args.expectedRevision
        : typeof req.args?.expectedDocRevision === "number"
          ? req.args.expectedDocRevision
          : undefined;
      const rawExpectedContentHash = typeof req.args?.expectedContentHash === "string"
        ? req.args.expectedContentHash.trim()
        : undefined;
      // AG-TBL-04: 若模型传入了系统提示词 openDocs 里的 edStore.contentHash（非 doc-v1-* 格式），
      // 且其与当前活跃会话的实时 contentHash 严格相等，说明文档未过期，归一化为 UDE 实时哈希避免误报 STALE_DOCUMENT。
      const expectedContentHash = rawExpectedContentHash
        && !rawExpectedContentHash.startsWith("doc-v1-")
        && edSessBefore?.contentHash
        && rawExpectedContentHash === edSessBefore.contentHash
        && preUdeState?.contentHash
        ? preUdeState.contentHash
        : rawExpectedContentHash || undefined;
      const preparedVisuals = await prepareUdeVisualOperations(operations, targetPath);
      if (!preparedVisuals.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: { diagnostic: preparedVisuals.error },
          error: {
            code: `UDE_${preparedVisuals.error.code}`,
            message: preparedVisuals.error.message,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const effectiveOperations = preUdeState
        ? pinUdeOperationIds(preUdeState.editorState.doc, preparedVisuals.operations)
        : preparedVisuals.operations;
      const staged = executeEditorUdeTransaction(targetPath, {
        operations: effectiveOperations,
        expectedRevision,
        expectedContentHash,
        commitMode: dryRun ? "dry_run" : "stage",
      });
      if (!staged.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: {
            diagnostic: staged.error,
            ...(staged.diagnostics && staged.diagnostics.length > 0
              ? { diagnostics: staged.diagnostics }
              : {}),
          },
          error: {
            code: `UDE_${staged.error.code}`,
            message: staged.error.message,
            retriable: staged.error.code === "STALE_DOCUMENT",
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      // 诚实边界守卫：拦截尚未接入 OOXML 落盘持久化的纯内存非内容域，禁止静默返回 ok:true 后保存丢数
      const UNPERSISTED_DOMAIN_PREFIXES = ["theme:", "numbering:", "bookmark:", "revision:", "asset:"];
      const unpersistedDomains = staged.affectedDomains.filter((d) =>
        UNPERSISTED_DOMAIN_PREFIXES.some((prefix) => d.startsWith(prefix)),
      );
      if (unpersistedDomains.length > 0) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: {
            diagnostic: {
              code: "DOMAIN_PERSISTENCE_UNSUPPORTED",
              message: `以下非内容域当前尚未接入 DOCX 2.0 磁盘持久化（${unpersistedDomains.join(", ")}），为避免保存后静默丢数，已拒绝暂存。`,
              reason: "unpersisted_side_domain",
              unpersistedDomains,
            },
          },
          error: {
            code: "UDE_DOMAIN_PERSISTENCE_UNSUPPORTED",
            message: `非内容域 ${unpersistedDomains.join(", ")} 尚未接入 DOCX 2.0 磁盘写回，拒绝静默吞掉修改。`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const liveLayoutMetrics = extractActiveEditorLayoutMetrics(targetPath);
      const liveLayoutFeedback = liveLayoutMetrics
        ? projectLayoutGeometryFeedback(staged.nextState, liveLayoutMetrics)
        : undefined;
      const postLint = lintDocxUniversalState(staged.nextState, liveLayoutFeedback);
      // G-1 / G-6: 回传真实的 draftMode / snapshotSource / baseSessionVersion / baseContentHash / prevContentHash
      const edSnap = edStore.getSnapshot();
      const edSess = edSnap.sessions[targetPath];
      const draftMode = edSnap.openPath === targetPath
        ? "current_editor"
        : edSess?.isHeadless
          ? "headless_session"
          : "open_session";
      const snapshotSource = draftMode === "current_editor"
        ? "active_editor"
        : draftMode === "headless_session"
          ? "headless_editor_session"
          : "open_editor_session";
      const liveRevision = preUdeState?.docRevision ?? staged.prevRevision;
      const liveContentHash = preUdeState?.contentHash ?? null;
      // 计算点击「定位」时在变更后文档中依然存活的锚点 blockId（纯 block.delete 时回退到相邻存活兄弟块）
      const survivingIds = new Set<string>();
      staged.nextState.editorState.doc.descendants((node) => {
        if (typeof node.attrs?.blockId === "string" && node.attrs.blockId) {
          survivingIds.add(node.attrs.blockId);
        }
      });
      let locateBlockId: string | null = staged.affectedBlockIds.find((id) => survivingIds.has(id)) ?? null;
      if (!locateBlockId && preUdeState && staged.affectedBlockIds.length > 0) {
        const deletedSet = new Set(staged.affectedBlockIds);
        const topLevelIds: string[] = [];
        preUdeState.editorState.doc.forEach((child) => {
          if (typeof child.attrs?.blockId === "string" && child.attrs.blockId) {
            topLevelIds.push(child.attrs.blockId);
          }
        });
        const firstDelIdx = topLevelIds.findIndex((id) => deletedSet.has(id));
        if (firstDelIdx >= 0) {
          for (let i = firstDelIdx - 1; i >= 0; i -= 1) {
            if (survivingIds.has(topLevelIds[i])) {
              locateBlockId = topLevelIds[i];
              break;
            }
          }
          if (!locateBlockId) {
            for (let i = firstDelIdx + 1; i < topLevelIds.length; i += 1) {
              if (survivingIds.has(topLevelIds[i])) {
                locateBlockId = topLevelIds[i];
                break;
              }
            }
          }
        }
      }
      const didMutate =
        !dryRun &&
        (staged.contentHash !== liveContentHash ||
          staged.affectedBlockIds.length > 0 ||
          staged.affectedDomains.length > 0);
      // UDE stage 模式自身不递增 docRevision（state.ts 仅 apply 时 +1），但预览落入编辑器后
      // v2SessionStore.withDocxV2AtomicRevision 严格递增 +1；此处回传 postEditRevision 使
      // next_base 与 postEditContentHash 同属预览后版本，根治连环 UDE_STALE_DOCUMENT。
      const postEditRevision = didMutate
        ? Math.max(staged.nextRevision, liveRevision + 1)
        : liveRevision;
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: {
          targetPath,
          draftMode,
          snapshotSource,
          baseSessionVersion: edSess?.sessionVersion ?? null,
          // edStore.applyOpenSessionDiff 校验 LogicalState 短哈希（edSess.contentHash），
          // 不可用 UDE doc-v1-* 哈希覆盖，否则后台已打开的 BDocx 会触发 ED_OPEN_SESSION_BASE_MISMATCH。
          baseContentHash: edSess?.contentHash ?? liveContentHash ?? null,
          prevContentHash: liveContentHash,
          currentRevision: liveRevision,
          currentContentHash: liveContentHash,
          postEditContentHash: staged.contentHash,
          commitMode: staged.commitMode,
          prevRevision: staged.prevRevision,
          nextRevision: postEditRevision,
          docRevision: postEditRevision,
          // AG-TBL-04: dryRun 未改变文档状态，contentHash 保持实时文档哈希，避免后续正式提交误传试算后哈希触发 STALE_DOCUMENT
          contentHash: dryRun ? (liveContentHash ?? staged.contentHash) : staged.contentHash,
          ...(dryRun
            ? { lockHint: "dryRun 未修改文档；正式提交请沿用 currentRevision/currentContentHash（或省略乐观锁字段），勿传 postEditContentHash。" }
            : {}),
          preparedOperations: effectiveOperations,
          ...(locateBlockId ? { locateBlockId } : {}),
          affectedBlockIds: staged.affectedBlockIds,
          affectedDomains: staged.affectedDomains,
          highlights: staged.highlights,
          ...(staged.diagnostics && staged.diagnostics.length > 0 ? { diagnostics: staged.diagnostics } : {}),
          lint: {
            ok: postLint.ok,
            score: postLint.score,
            counts: postLint.counts,
            issues: postLint.issues.slice(0, 12),
          },
        },
        deferredByUserLock: false,
      };
    }

    if (req.op === "html_ude_inspect") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      if (!relPath) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_REL_PATH_REQUIRED",
            message: "html_ude_inspect 缺少 relPath 参数",
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const rawMode = typeof req.args?.mode === "string" ? req.args.mode : "overview";
      const validModes = new Set<HtmlInspectMode>([
        "overview",
        "outline",
        "query",
        "read_node",
        "runtime_check",
      ]);
      if (!validModes.has(rawMode as HtmlInspectMode)) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_INSPECT_MODE_INVALID",
            message: `不支持的 html_ude_inspect mode: ${rawMode}`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const options =
        req.args?.options && typeof req.args.options === "object" && !Array.isArray(req.args.options)
          ? (req.args.options as Record<string, unknown>)
          : {};
      const payload = await inspectHtmlDocument(relPath, rawMode as HtmlInspectMode, options);
      if (!payload) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_SESSION_UNAVAILABLE",
            message: `无法加载 HTML-UDE 会话: ${relPath}`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload,
        deferredByUserLock: false,
      };
    }

    if (req.op === "html_ude_stage") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      const operations = Array.isArray(req.args?.operations)
        ? (req.args.operations as HtmlUdeOp[])
        : null;
      if (!relPath || !operations || operations.length === 0) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_STAGE_ARGS_INVALID",
            message: "html_ude_stage 必须提供 relPath 与非空 operations 数组",
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      let expandedOperations: HtmlUdeOp[];
      try {
        const withImages = await expandHtmlEmbedImageOps(operations);
        expandedOperations = await expandHtmlEmbedHtmlAssetOps(withImages);
      } catch (error) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_EMBED_IMAGE_FAILED",
            message: error instanceof Error ? error.message : String(error),
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const staged = await stageHtmlEditTransaction(relPath, {
        operations: expandedOperations,
        expectedRevision:
          typeof req.args?.expectedRevision === "number" ? req.args.expectedRevision : undefined,
        expectedContentHash:
          typeof req.args?.expectedContentHash === "string"
            ? req.args.expectedContentHash.trim() || undefined
            : undefined,
        dryRun: Boolean(req.args?.dryRun),
      });
      if (!staged.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: { diagnostic: staged.error },
          error: {
            code: `HTML_UDE_${staged.error.code}`,
            message: staged.error.message,
            retriable:
              staged.error.code === "STALE_REVISION" || staged.error.code === "HASH_MISMATCH",
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: staged,
        deferredByUserLock: false,
      };
    }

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

const EMBED_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * 把 `embed_image` 展开为 `insert_html`：读取工作区图片资产并内联为 data URL，
 * 保证 HTML 自包含且不把 Base64 回注给模型上下文。
 * 注入 `resolveAssetUrl`/`fetchImpl` 便于单测；生产默认走 `mediaSrc` + `fetch`。
 */
export async function expandHtmlEmbedImageOps(
  operations: HtmlUdeOp[],
  resolveAssetUrl: (relPath: string) => Promise<string> = mediaSrc,
  fetchImpl: typeof fetch = fetch,
  toBase64: (bytes: Uint8Array) => string = (bytes) => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  },
): Promise<HtmlUdeOp[]> {
  const expanded: HtmlUdeOp[] = [];
  for (const op of operations) {
    if (op.op !== "embed_image") {
      expanded.push(op);
      continue;
    }
    const source = typeof op.sourceRelPath === "string" ? op.sourceRelPath.trim() : "";
    if (!source) throw new Error("embed_image 需要 sourceRelPath（工作区相对路径）");
    if (/^(https?:|data:|blob:)/i.test(source)) {
      throw new Error("embed_image 只接受工作区相对路径，不接受远程或 data URL");
    }
    const assetUrl = await resolveAssetUrl(source);
    const response = await fetchImpl(assetUrl);
    if (!response.ok) {
      throw new Error(`读取地图资产失败（${source}，HTTP ${response.status}）`);
    }
    const blob = await response.blob();
    if (blob.size > EMBED_IMAGE_MAX_BYTES) {
      throw new Error(`embed_image 资产超过 ${EMBED_IMAGE_MAX_BYTES / (1024 * 1024)}MB 上限`);
    }
    const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const dataUrl = `data:${mime};base64,${toBase64(bytes)}`;
    const attrs = [`src="${dataUrl}"`];
    if (op.alt?.trim()) attrs.push(`alt="${escapeHtmlAttribute(op.alt.trim())}"`);
    if (op.width !== undefined && op.width !== "") attrs.push(`width="${escapeHtmlAttribute(String(op.width))}"`);
    if (op.height !== undefined && op.height !== "") attrs.push(`height="${escapeHtmlAttribute(String(op.height))}"`);
    attrs.push('style="max-width:100%;height:auto"');
    expanded.push({
      op: "insert_html",
      sid: op.sid,
      position: op.position,
      html: `<img ${attrs.join(" ")} />`,
    });
  }
  return expanded;
}

const EMBED_HTML_MAX_CHARS = 2 * 1024 * 1024;

/**
 * 把 `embed_html_asset` 展开为 `insert_html`：内联 `.binder/assets/` 下的自包含 HTML 片段
 * （M3 交互地图），避免把大段 HTML 放进模型上下文。
 */
export async function expandHtmlEmbedHtmlAssetOps(
  operations: HtmlUdeOp[],
  resolveAssetUrl: (relPath: string) => Promise<string> = mediaSrc,
  fetchImpl: typeof fetch = fetch,
): Promise<HtmlUdeOp[]> {
  const expanded: HtmlUdeOp[] = [];
  for (const op of operations) {
    if (op.op !== "embed_html_asset") {
      expanded.push(op);
      continue;
    }
    const source = typeof op.sourceRelPath === "string"
      ? op.sourceRelPath.trim().replace(/\\/g, "/")
      : "";
    if (!source.startsWith(".binder/assets/") || !source.toLowerCase().endsWith(".html")) {
      throw new Error("embed_html_asset 仅接受 .binder/assets/ 下的 .html 片段");
    }
    const assetUrl = await resolveAssetUrl(source);
    const response = await fetchImpl(assetUrl);
    if (!response.ok) {
      throw new Error(`读取 HTML 资产失败（${source}，HTTP ${response.status}）`);
    }
    const text = await response.text();
    if (text.length > EMBED_HTML_MAX_CHARS) {
      throw new Error(`embed_html_asset 片段超过 ${EMBED_HTML_MAX_CHARS / (1024 * 1024)}MB 上限`);
    }
    if (!text.trim()) throw new Error("embed_html_asset 片段为空");
    expanded.push({ op: "insert_html", sid: op.sid, position: op.position, html: text });
  }
  return expanded;
}

/** 启动前端 `UiAgentBridge` 监听（幂等，在 Workbench 挂载时调用）。 */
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
export function stopUiAgentBridge(): void {
  bridgeGeneration += 1;
  for (const un of unlisteners) un();
  unlisteners.length = 0;
  startPromise = null;
  cancelledCallIds.clear();
}
