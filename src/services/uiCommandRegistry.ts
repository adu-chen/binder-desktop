/**
 * PI-AVW-05 / PI-AVW-06 · 工作台统一命令总线（UiCommandRegistry）与导览状态
 *
 * 承接 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002 / X-FORBID-012 / TERM-SYS-004）：
 * 人类控件与 Agent 共享同一套白名单纯视图/导航/辅助态命令；严禁注册任何修改文档内容、
 * 写盘页面设置或绕过 WorkspaceOperation 的命令；所有可见命令附带轻提示状态。
 */

import { edStore, isDirtyTabState } from "../store/edStore";
import { edViewPrefsStore } from "../store/edViewPrefsStore";
import { layoutStore } from "../store/layoutStore";
import { tabsStore } from "../store/tabsStore";

export const ALLOWED_UI_VIEW_COMMANDS = [
  "ui.panel.switch",
  "ui.layout.setPaneWidth",
  "ui.layout.toggleEditor",
  "ui.fileTree.expandFolder",
  "ui.fileTree.collapseFolder",
  "ui.fileTree.revealFile",
  "ui.tabs.open",
  "ui.tabs.focus",
  "ui.tabs.closeClean",
  "ui.editor.scrollTo",
  "ui.view.setRuler",
  "ui.view.setGridlines",
  "ui.view.setFormattingMarks",
  "ui.view.setDarkPage",
  "ui.view.setZoom",
  "ui.view.switchMode",
  "ui.modal.open",
] as const;

export type UiViewCommandId = (typeof ALLOWED_UI_VIEW_COMMANDS)[number];

export const ALLOWED_UI_MODALS = [
  "model_config",
  "export",
  "print",
  "page_setup",
  "timeline",
] as const;

export type UiControlledModalId = (typeof ALLOWED_UI_MODALS)[number];

const ALLOWED_COMMAND_SET = new Set<string>(ALLOWED_UI_VIEW_COMMANDS);
const ALLOWED_MODAL_SET = new Set<string>(ALLOWED_UI_MODALS);

export type UiCommandHandler = (
  params: Record<string, unknown>,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

export interface UiFeedbackState {
  toast: { id: number; message: string } | null;
  spotlight: { id: number; targetId: string; label: string } | null;
}

const customHandlers = new Map<UiViewCommandId, UiCommandHandler>();
const feedbackListeners = new Set<() => void>();
let feedbackSeq = 0;
let feedbackState: UiFeedbackState = { toast: null, spotlight: null };
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function emitFeedback(): void {
  for (const listener of feedbackListeners) listener();
}

export function getUiFeedbackSnapshot(): UiFeedbackState {
  return feedbackState;
}

export function subscribeUiFeedback(listener: () => void): () => void {
  feedbackListeners.add(listener);
  return () => feedbackListeners.delete(listener);
}

export function showUiAgentToast(message: string): void {
  const text = message.trim();
  if (!text) return;
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  feedbackSeq += 1;
  feedbackState = { ...feedbackState, toast: { id: feedbackSeq, message: text } };
  emitFeedback();
  toastTimer = setTimeout(() => {
    feedbackState = { ...feedbackState, toast: null };
    toastTimer = null;
    emitFeedback();
  }, 3500);
}

export function dismissUiAgentToast(): void {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!feedbackState.toast) return;
  feedbackState = { ...feedbackState, toast: null };
  emitFeedback();
}

export function triggerUiSpotlight(targetId: string, label?: string): void {
  const cleanId = targetId.trim();
  if (!cleanId) return;
  feedbackSeq += 1;
  feedbackState = {
    ...feedbackState,
    spotlight: {
      id: feedbackSeq,
      targetId: cleanId,
      label: label?.trim() || "Agent 导览位置",
    },
  };
  emitFeedback();
}

export function dismissUiSpotlight(): void {
  if (!feedbackState.spotlight) return;
  feedbackState = { ...feedbackState, spotlight: null };
  emitFeedback();
}

export function registerUiCommandHandler(
  commandId: UiViewCommandId,
  handler: UiCommandHandler | null,
): void {
  if (handler) {
    customHandlers.set(commandId, handler);
  } else {
    customHandlers.delete(commandId);
  }
}

export function isAllowedUiViewCommand(commandId: string): commandId is UiViewCommandId {
  return ALLOWED_COMMAND_SET.has(commandId);
}

export function isAllowedUiModal(modalId: string): modalId is UiControlledModalId {
  return ALLOWED_MODAL_SET.has(modalId);
}

function resolveTargetDocPath(params: Record<string, unknown>): string | null {
  if (typeof params.path === "string" && params.path.trim()) return params.path.trim();
  const tabs = tabsStore.getSnapshot();
  const activeTab = tabs.tabs.find((t) => t.id === tabs.activeTabId);
  if (activeTab?.kind === "doc") return activeTab.path;
  return edStore.getSnapshot().activePath ?? edStore.getSnapshot().openPath ?? null;
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-010
 * type:     API
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-002
 * term_ref: TERM-SYS-004
 * boundary: in=UiCommandInvocation(commandId,params,toastHint) | out=PureViewCommandReceiptOrXForbid012Rejection | does_not=modify_document_logical_state_or_disk_files
 */
export async function executeUiCommand(
  commandId: string,
  params: Record<string, unknown> = {},
  toastHint?: string,
): Promise<{
  ok: boolean;
  result?: Record<string, unknown>;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}> {
  if (!isAllowedUiViewCommand(commandId)) {
    return {
      ok: false,
      error: {
        code: "UI_COMMAND_FORBIDDEN",
        message: `命令 ${commandId} 不在纯视图白名单内，禁止经 UI 绕过 Diff Edit 或 WorkspaceOperation（X-FORBID-012）`,
        retriable: false,
        reauth_required: false,
      },
    };
  }

  if (commandId === "ui.modal.open") {
    const modal = typeof params.modal === "string" ? params.modal.trim() : "";
    if (!isAllowedUiModal(modal)) {
      return {
        ok: false,
        error: {
          code: "UI_MODAL_FORBIDDEN",
          message: `弹窗 ${modal || "(empty)"} 不在受控导览白名单内`,
          retriable: false,
          reauth_required: false,
        },
      };
    }
  }

  const custom = customHandlers.get(commandId);
  if (custom) {
    try {
      const result = await custom(params);
      if (toastHint) showUiAgentToast(toastHint);
      return { ok: true, result };
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err && typeof (err as { code?: unknown }).code === "string"
          ? (err as { code: string }).code
          : "UI_COMMAND_EXEC_FAILED";
      return {
        ok: false,
        error: {
          code,
          message: err instanceof Error ? err.message : String(err),
          retriable: false,
          reauth_required: false,
        },
      };
    }
  }

  // 内置纯视图/导航/辅助态命令直接作用于非 X-FORBID-007 视图 Store
  switch (commandId) {
    case "ui.layout.setPaneWidth": {
      const pane = params.pane === "chat" ? "chat" : "side";
      const width = Number(params.width);
      if (!Number.isFinite(width)) {
        return {
          ok: false,
          error: {
            code: "UI_COMMAND_INVALID_PARAMS",
            message: "ui.layout.setPaneWidth 需要有效数字 width",
            retriable: false,
            reauth_required: false,
          },
        };
      }
      if (pane === "chat") layoutStore.setChatW(width);
      else layoutStore.setSideW(width);
      showUiAgentToast(toastHint ?? `Agent 已调整${pane === "chat" ? "对话" : "侧边"}栏宽度`);
      return { ok: true, result: { pane, ...layoutStore.getSnapshot() } };
    }
    case "ui.tabs.open": {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      const mode = params.mode === "preview" ? "preview" : "doc";
      if (!path) {
        return {
          ok: false,
          error: {
            code: "UI_COMMAND_INVALID_PARAMS",
            message: "ui.tabs.open 缺少 path 参数",
            retriable: false,
            reauth_required: false,
          },
        };
      }
      if (mode === "preview") tabsStore.openPreview(path);
      else tabsStore.openDoc(path);
      showUiAgentToast(toastHint ?? `Agent 已打开标签：${path}`);
      return { ok: true, result: { path, mode, activeTabId: tabsStore.getSnapshot().activeTabId } };
    }
    case "ui.tabs.focus": {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      const tab = tabsStore.getSnapshot().tabs.find((t) => t.path === path || t.id === path);
      if (!tab) {
        return {
          ok: false,
          error: {
            code: "UI_TAB_NOT_FOUND",
            message: `未找到已打开的标签：${path}`,
            retriable: false,
            reauth_required: false,
          },
        };
      }
      tabsStore.activate(tab.id);
      showUiAgentToast(toastHint ?? `Agent 已切换到：${tab.path}`);
      return { ok: true, result: { activeTabId: tab.id, path: tab.path } };
    }
    case "ui.tabs.closeClean": {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      const tab = tabsStore.getSnapshot().tabs.find((t) => t.path === path || t.id === path);
      if (!tab) {
        return {
          ok: false,
          error: {
            code: "UI_TAB_NOT_FOUND",
            message: `未找到标签：${path}`,
            retriable: false,
            reauth_required: false,
          },
        };
      }
      if (tab.kind === "doc") {
        const edSnap = edStore.getSnapshot();
        const tabState = edSnap.sessions[tab.path]?.tabState ?? (edSnap.activePath === tab.path ? edSnap.tabState : undefined);
        if (tabState && isDirtyTabState(tabState)) {
          return {
            ok: false,
            error: {
              code: "UI_TAB_DIRTY_PROTECTED",
              message: `标签 ${tab.path} 存在未保存修改，禁止自动关闭`,
              retriable: false,
              reauth_required: false,
            },
          };
        }
      }
      tabsStore.close(tab.id);
      showUiAgentToast(toastHint ?? `Agent 已关闭无未保存修改的标签：${tab.path}`);
      return { ok: true, result: { closedPath: tab.path } };
    }
    case "ui.view.setRuler":
    case "ui.view.setGridlines":
    case "ui.view.setFormattingMarks":
    case "ui.view.setDarkPage":
    case "ui.view.setZoom": {
      const docPath = resolveTargetDocPath(params);
      if (!docPath) {
        return {
          ok: false,
          error: {
            code: "UI_NO_ACTIVE_DOC",
            message: "当前无活动文档，无法调整视图辅助态",
            retriable: false,
            reauth_required: false,
          },
        };
      }
      if (commandId === "ui.view.setRuler") {
        const enabled = Boolean(params.enabled);
        edViewPrefsStore.setShowRuler(docPath, enabled);
        showUiAgentToast(toastHint ?? `Agent 已${enabled ? "开启" : "关闭"}标尺`);
      } else if (commandId === "ui.view.setGridlines") {
        const enabled = Boolean(params.enabled);
        edViewPrefsStore.setShowGridlines(docPath, enabled);
        showUiAgentToast(toastHint ?? `Agent 已${enabled ? "开启" : "关闭"}网格线`);
      } else if (commandId === "ui.view.setFormattingMarks") {
        const enabled = Boolean(params.enabled);
        edViewPrefsStore.setShowFormattingMarks(docPath, enabled);
        showUiAgentToast(toastHint ?? `Agent 已${enabled ? "开启" : "关闭"}格式标记`);
      } else if (commandId === "ui.view.setDarkPage") {
        const enabled = Boolean(params.enabled);
        edViewPrefsStore.setDarkPage(docPath, enabled);
        showUiAgentToast(toastHint ?? `Agent 已${enabled ? "开启" : "关闭"}深色纸张`);
      } else if (commandId === "ui.view.setZoom") {
        const zoom = Math.max(50, Math.min(200, Math.round(Number(params.zoom) || 100)));
        edViewPrefsStore.setZoom(docPath, zoom);
        showUiAgentToast(toastHint ?? `Agent 已调整缩放至 ${zoom}%`);
      }
      return { ok: true, result: { path: docPath, viewPrefs: edViewPrefsStore.getPrefs(docPath) } };
    }
    default:
      return {
        ok: false,
        error: {
          code: "UI_COMMAND_HANDLER_NOT_MOUNTED",
          message: `当前视图未挂载命令处理器：${commandId}`,
          retriable: true,
          reauth_required: false,
        },
      };
  }
}
