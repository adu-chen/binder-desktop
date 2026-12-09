/**
 * PI-AVW-05 / PI-AVW-06 · 工作台统一命令总线（UiCommandRegistry）与导览状态
 *
 * 承接 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002 / X-FORBID-012 / TERM-SYS-004）：
 * 人类控件与 Agent 共享同一套白名单纯视图/导航/辅助态命令；严禁注册任何修改文档内容、
 * 写盘页面设置或绕过 WorkspaceOperation 的命令；所有可见命令附带轻提示状态。
 */

import { invoke } from "@tauri-apps/api/core";
import { edStore, isDirtyTabState } from "../store/edStore";
import { edViewPrefsStore } from "../store/edViewPrefsStore";
import { layoutStore } from "../store/layoutStore";
import { modelKey, modelStore } from "../store/modelStore";
import { tabsStore } from "../store/tabsStore";
import { devTrace } from "./feDevLog";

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
  "ui.model.select",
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

/** 依赖面板挂载的命令前缀：面板切换是异步渲染，同回合紧随的命令需要短暂等待。 */
const MOUNT_SENSITIVE_COMMAND_PREFIXES = ["ui.fileTree."] as const;
const HANDLER_READY_TIMEOUT_MS = 200;
const HANDLER_READY_POLL_MS = 20;

function isMountSensitiveCommand(commandId: string): boolean {
  return MOUNT_SENSITIVE_COMMAND_PREFIXES.some((prefix) => commandId.startsWith(prefix));
}

/**
 * 等待命令处理器挂载（仅用于依赖面板挂载态的命令）。
 * 消除「同一回合先 ui.panel.switch(files) 再 ui.fileTree.expandFolder」的竞态：
 * 面板切换触发的 React 渲染需要跨帧完成，此处最多轮询 200ms 后仍缺失才判未挂载。
 */
async function waitForCustomHandler(
  commandId: string,
  timeoutMs: number = HANDLER_READY_TIMEOUT_MS,
): Promise<UiCommandHandler | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const handler = customHandlers.get(commandId as UiViewCommandId);
    if (handler) return handler;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, HANDLER_READY_POLL_MS));
  }
}

export type UiCommandHandler = (
  params: Record<string, unknown>,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

export interface UiFeedbackState {
  toast: { id: number; message: string } | null;
  spotlight: {
    id: number;
    targetId: string;
    label: string;
    /** 多步导览序号（1 起）与总步数；单步导览省略。 */
    stepIndex?: number;
    stepTotal?: number;
    /** 附加提示（如「目标被弹窗遮挡」）。 */
    hint?: string;
  } | null;
}

const customHandlers = new Map<UiViewCommandId, UiCommandHandler>();
const feedbackListeners = new Set<() => void>();
let feedbackSeq = 0;
let feedbackState: UiFeedbackState = { toast: null, spotlight: null };
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let spotlightTimer: ReturnType<typeof setTimeout> | null = null;

function emitFeedback(): void {
  for (const listener of feedbackListeners) listener();
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-QUERY-SYS-SYS-UI-BRIDGE-015
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=NoInput | out=UiFeedbackSnapshot | does_not=own_db_truth | consumer=BR-SYS-DATA-013
 */
export function getUiFeedbackSnapshot(): UiFeedbackState {
  return feedbackState;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-027
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=FeedbackListener | out=UnsubscribeCallback | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-013
 */
export function subscribeUiFeedback(listener: () => void): () => void {
  feedbackListeners.add(listener);
  return () => feedbackListeners.delete(listener);
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-028
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=ToastMessageAndTone | out=ToastShown | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-013
 */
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

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-029
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=ToastId | out=ToastDismissed | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-013
 */
export function dismissUiAgentToast(): void {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (!feedbackState.toast) return;
  feedbackState = { ...feedbackState, toast: null };
  emitFeedback();
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-030
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=SpotlightTarget | out=SpotlightTriggered | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-013
 */
export function triggerUiSpotlight(
  targetId: string,
  label?: string,
  autoDismissMs?: number,
  options?: { stepIndex?: number; stepTotal?: number; hint?: string },
): void {
  const cleanId = targetId.trim();
  if (!cleanId) return;
  if (spotlightTimer) {
    clearTimeout(spotlightTimer);
    spotlightTimer = null;
  }
  feedbackSeq += 1;
  const currentId = feedbackSeq;
  feedbackState = {
    ...feedbackState,
    spotlight: {
      id: currentId,
      targetId: cleanId,
      label: label?.trim() || "Agent 导览位置",
      ...(typeof options?.stepIndex === "number" && typeof options?.stepTotal === "number"
        ? { stepIndex: options.stepIndex, stepTotal: options.stepTotal }
        : {}),
      ...(options?.hint?.trim() ? { hint: options.hint.trim() } : {}),
    },
  };
  emitFeedback();
  if (typeof autoDismissMs === "number" && autoDismissMs > 0) {
    spotlightTimer = setTimeout(() => {
      if (feedbackState.spotlight?.id === currentId) {
        feedbackState = { ...feedbackState, spotlight: null };
        emitFeedback();
      }
      spotlightTimer = null;
    }, autoDismissMs);
  }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-EFFECT-SYS-SYS-UI-BRIDGE-031
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=NoInput | out=SpotlightDismissed | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-013
 */
export function dismissUiSpotlight(): void {
  if (spotlightTimer) {
    clearTimeout(spotlightTimer);
    spotlightTimer = null;
  }
  if (!feedbackState.spotlight) return;
  feedbackState = { ...feedbackState, spotlight: null };
  emitFeedback();
}

const BUILTIN_STORE_BACKED_COMMANDS: readonly UiViewCommandId[] = [
  "ui.layout.setPaneWidth",
  "ui.tabs.open",
  "ui.tabs.focus",
  "ui.tabs.closeClean",
  "ui.view.setRuler",
  "ui.view.setGridlines",
  "ui.view.setFormattingMarks",
  "ui.view.setDarkPage",
  "ui.view.setZoom",
  "ui.model.select",
];

let availabilitySyncRevision = 0;
let availabilitySyncTimer: ReturnType<typeof setTimeout> | null = null;

export interface UiActionAvailabilityPayload {
  mountedActionIds: string[];
  mountedAnchors: string[];
  revision: number;
}

/** 采集当前前端已挂载的 UI 动作集合与 DOM `data-ui-target` 锚点集合。 */
/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-QUERY-SYS-SYS-UI-BRIDGE-014
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-003
 * boundary: in=UiActionRegistryState | out=UiActionAvailabilityList | does_not=own_db_truth | consumer=BR-SYS-VERIFY-003
 */
export function collectUiActionAvailability(): UiActionAvailabilityPayload {
  const mounted = new Set<string>(BUILTIN_STORE_BACKED_COMMANDS);
  mounted.add("ui.guide.spotlight");
  for (const id of customHandlers.keys()) {
    mounted.add(id);
  }
  const anchors = new Set<string>();
  if (typeof document !== "undefined") {
    const nodes = document.querySelectorAll<HTMLElement>("[data-ui-target]");
    for (const node of nodes) {
      const target = node.getAttribute("data-ui-target")?.trim();
      if (target) anchors.add(target);
    }
  }
  availabilitySyncRevision += 1;
  return {
    mountedActionIds: Array.from(mounted).sort(),
    mountedAnchors: Array.from(anchors).sort(),
    revision: availabilitySyncRevision,
  };
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-API-SYS-SYS-ACTION-BUS-009
 * type:     API
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-VERIFY-003
 * term_ref: TERM-SYS-004, TERM-SYS-006
 * boundary: in=MountedUiCommandHandlersAndDomAnchors | out=SyncedBackendActionRegistryAvailability | does_not=grant_write_permissions_or_persist_business_state
 */
/** 立即将当前前端挂载的 UI 动作与锚点同步至后端 `ActionRegistryHub`。 */
export async function syncUiActionAvailabilityNow(): Promise<UiActionAvailabilityPayload> {
  const payload = collectUiActionAvailability();
  try {
    await invoke("sys_sync_ui_action_availability", { sync: payload });
  } catch {
    /* 非 Tauri 环境（如纯浏览器/单测）静默忽略 */
  }
  return payload;
}

/** 防抖同步前端 UI 动作挂载状态，避免组件批量挂载期间高频 IPC。 */
/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-013
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-003
 * boundary: in=NoInput | out=ScheduledAvailabilitySync | effect=memory | does_not=own_command_availability_policy
 */
export function scheduleUiActionAvailabilitySync(): void {
  if (availabilitySyncTimer) {
    clearTimeout(availabilitySyncTimer);
  }
  availabilitySyncTimer = setTimeout(() => {
    availabilitySyncTimer = null;
    void syncUiActionAvailabilityNow();
  }, 50);
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-015
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-003
 * boundary: in=UiViewCommandIdAndHandler | out=RegisteredHandlerDisposer | effect=memory | does_not=own_availability_policy
 */
export function registerUiCommandHandler(
  commandId: UiViewCommandId,
  handler: UiCommandHandler | null,
): void {
  if (handler) {
    customHandlers.set(commandId, handler);
  } else {
    customHandlers.delete(commandId);
  }
  scheduleUiActionAvailabilitySync();
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-003-QUERY-SYS-SYS-UI-BRIDGE-010
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-003
 * boundary: in=CommandIdString | out=AllowedCommandIdNarrowing | does_not=own_decision
 */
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
    devTrace("AG_VISUAL", "WARN", "ui_cmd.executed", `blocked cmd=${commandId}`, {
      meta: { commandId, xForbid012Blocked: true, ok: false },
    });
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

  let custom = customHandlers.get(commandId);
  if (!custom && isMountSensitiveCommand(commandId)) {
    custom = (await waitForCustomHandler(commandId)) ?? undefined;
  }
  if (custom) {
    try {
      const result = await custom(params);
      if (toastHint) showUiAgentToast(toastHint);
      devTrace("AG_VISUAL", "INFO", "ui_cmd.executed", `ok cmd=${commandId}`, {
        meta: { commandId, xForbid012Blocked: false, ok: true },
      });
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
    case "ui.model.select": {
      const requestedModel = typeof params.model === "string" ? params.model.trim() : "";
      const requestedProvider = typeof params.provider === "string" ? params.provider.trim().toLowerCase() : "";
      const snap = modelStore.getSnapshot();
      const target = snap.models.find((m) => {
        const key = modelKey(m);
        if (requestedModel && (key === requestedModel || m.model === requestedModel)) return true;
        if (requestedProvider && requestedModel) {
          return m.provider.toLowerCase() === requestedProvider && m.model.toLowerCase().includes(requestedModel.toLowerCase());
        }
        if (requestedProvider && !requestedModel) {
          return m.provider.toLowerCase() === requestedProvider;
        }
        if (requestedModel) {
          return m.label.toLowerCase().includes(requestedModel.toLowerCase()) || m.model.toLowerCase().includes(requestedModel.toLowerCase());
        }
        return false;
      });
      if (!target) {
        return {
          ok: false,
          error: {
            code: "UI_MODEL_NOT_FOUND",
            message: `未找到匹配的已配置模型（可用模型：${snap.models.map((m) => `${m.provider}:${m.model}`).join(", ")}）`,
            retriable: false,
            reauth_required: false,
          },
        };
      }
      const key = modelKey(target);
      modelStore.select(key);
      showUiAgentToast(toastHint ?? `已切换对话模型为：${target.label}`);
      return {
        ok: true,
        result: {
          selectedKey: key,
          provider: target.provider,
          model: target.model,
          label: target.label,
        },
      };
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
        const raw = Number(params.zoom);
        if (!Number.isFinite(raw) || raw <= 0) {
          return {
            ok: false,
            error: {
              code: "UI_COMMAND_INVALID_PARAMS",
              message: "ui.view.setZoom 需要有效正数 zoom（倍率 0.5–2.0 或百分比 50–200）",
              retriable: false,
              reauth_required: false,
            },
          };
        }
        // edViewPrefsStore.zoom 使用倍率小数（0.5–2.0）；同时兼容模型传入百分比（50–200）自动换算。
        const normalized = raw > 10 ? raw / 100 : raw;
        const ratio = Math.round(Math.max(0.5, Math.min(2.0, normalized)) * 100) / 100;
        const pct = Math.round(ratio * 100);
        edViewPrefsStore.setZoom(docPath, ratio);
        showUiAgentToast(toastHint ?? `Agent 已调整缩放至 ${pct}%`);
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
