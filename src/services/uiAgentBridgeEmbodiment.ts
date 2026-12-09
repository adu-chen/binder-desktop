/**
 * 具身桥接操作处理器（UiEmbodimentBridgeHandlers）
 *
 * EMB-2-1（P1-1）：从 1,248 行 `uiAgentBridge.ts` 拆出的「具身感知/操控」子模块，
 * 承载 `get_snapshot` / `audit_layout` / `capture_visual` / `exec_command` /
 * `highlight_target` / `export_headless_render_snapshot` 六类 op 的实现。
 * `uiAgentBridge.ts` 仅保留监听注册、取消路由与薄分发。
 */

import { collectUiSnapshot } from "./uiSnapshot";
import { checkLayoutAuditTargetActive, runLayoutAudit } from "./layoutAuditProbe";
import { cacheVisualCapturePreview, captureVisualTarget, type VisualCaptureTargetKind } from "./visualCapture";
import { executeUiCommand, isAllowedUiModal, showUiAgentToast, triggerUiSpotlight } from "./uiCommandRegistry";
import { isUserInteracting } from "./uiInteractionLock";
import { resolveSurfaceAuditContract, waitSurfaceRenderSettled } from "./surfaceRenderContract";
import { ensureBuiltinSurfaceContracts } from "./surfaces";
import { openDocument } from "./edService";
import { resolveOpenMode } from "../types/fileFormats";
import { edStore } from "../store/edStore";
import { tabsStore } from "../store/tabsStore";
import { getDocxV2Session } from "../docxEngine/index";
import type { UiBridgeRequestV1, UiBridgeResponseV1 } from "./uiAgentBridge";

/** 执行具身桥接 op；返回 null 表示非本模块负责的 op。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-022
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=EmbodimentOperation | out=EmbodimentOpResult | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export async function executeUiEmbodimentOp(
  req: UiBridgeRequestV1,
): Promise<UiBridgeResponseV1 | null> {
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
      // EMB-2-1（P1-2）：HTML / XLSX 不再走格式特判，统一由宿主契约的 auditLayout 收编。
      ensureBuiltinSurfaceContracts();
      const auditContract = resolveSurfaceAuditContract({
        root: null,
        relPath: effectivePath,
        preferDomOnly: true,
      });
      if (auditContract?.auditLayout) {
        const report = await auditContract.auditLayout(
          { root: null, relPath: effectivePath, preferDomOnly: true },
          { pageRange },
        );
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: true,
          payload: report,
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

  return null;
}
