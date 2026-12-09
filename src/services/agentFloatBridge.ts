import { callCommand } from "./ipcClient";
import {
  agStore,
  type AgFloatMirrorSnapshot,
  type AgentPermissionLevel,
} from "../store/agStore";
import { deStore, type DiffView } from "../store/deStore";
import { wsStore, type DocRefView } from "../store/wsStore";
import { modelStore, type CapabilityPref, type ModelOption } from "../store/modelStore";
import { workspaceShell } from "../store/workspaceShell";
import { tabsStore } from "../store/tabsStore";
import {
  acknowledgeEffects,
  cancelActiveTurn,
  compactSession,
  continueSavedResourceGroup,
  forkSession,
  newAgentSession,
  resolveDecisionAndContinue,
  startTurn,
  steerActiveTurn,
  switchAgentSession,
  type DecisionResolutionAnswer,
} from "./agService";
import { acceptAllDiffs, acceptDiff, rejectAllDiffs, rejectDiff } from "./deService";
import { openDocument, saveHeadlessSession } from "./edService";
import { locateDiff, tryLocateDiffSync } from "../diffCore";
import { emitBinderEvent } from "./binderEvents";
import {
  registerReferenceInsertFallback,
  requestReferenceInsert,
  type MessageContentPart,
  type ModelCapabilityResolution,
  type ReferencePayload,
  type StagedAttachmentRef,
} from "./referencePayload";

type StartTurnOpts = NonNullable<Parameters<typeof startTurn>[1]>;
type DiffBatchState = "idle" | "applying" | "done";

const EVENT_FLOAT_READY = "agent-float:ready";
const EVENT_FLOAT_STATE = "agent-float:state";
const EVENT_FLOAT_ACTION = "agent-float:action";
const EVENT_FLOAT_ACTION_RESULT = "agent-float:action-result";
const EVENT_FLOAT_REDOCK = "agent-float:redock";
const EVENT_FLOAT_CLOSED = "agent-float:closed";
const EVENT_FLOAT_DOCK_PREVIEW = "agent-float:dock-preview";
const EVENT_FLOAT_REF_INSERT = "agent-float:ref-insert";

const ACTION_TIMEOUT_MS = 120_000;

export interface DetachAgentWindowParams {
  sessionId: string;
  title: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  grabOffsetX?: number;
  grabOffsetY?: number;
  /** 为 true 时表示正在从停靠区实时拖出：窗口置顶跟随鼠标且暂不抢主窗焦点。 */
  dragging?: boolean;
}

export interface DetachAgentWindowResult {
  windowLabel: string;
  sessionId: string;
  alreadyOpen: boolean;
}

export interface FinishFloatDragResult {
  redocked: boolean;
  sessionId: string;
}

export interface AgentFloatMirrorPayload {
  ag: AgFloatMirrorSnapshot;
  de: {
    diffs: DiffView[];
    batchState: DiffBatchState;
    acceptedBackgroundPaths: string[];
  };
  wsDocs: DocRefView[];
  model: {
    models: ModelOption[];
    selectedKey: string;
    capabilityPref: CapabilityPref;
    visionResolutions: Record<string, ModelCapabilityResolution>;
  };
  workspaceId: string | null;
}

export type AgentFloatAction =
  | { type: "startTurn"; sessionId: string; prompt: string; opts?: StartTurnOpts }
  | { type: "cancelTurn"; sessionId: string }
  | { type: "steerTurn"; sessionId: string; prompt: string; references?: ReferencePayload[] }
  | {
      type: "enqueuePrompt";
      sessionId: string;
      item: {
        prompt: string;
        references?: ReferencePayload[];
        displayParts?: MessageContentPart[];
        attachments?: StagedAttachmentRef[];
      };
    }
  | { type: "updateQueuedPrompt"; sessionId: string; itemId: string; prompt: string }
  | { type: "removeQueuedPrompt"; sessionId: string; itemId: string }
  | { type: "setPermissionLevel"; sessionId: string; level: AgentPermissionLevel }
  | { type: "setMode"; sessionId: string; mode: "edit" | "build" }
  | {
      type: "resolveDecision";
      sessionId: string;
      requestId: string;
      outcome: "confirm" | "cancel";
      answer?: DecisionResolutionAnswer;
    }
  | { type: "continueSavedResourceGroup"; requestId: string }
  | { type: "acknowledgeEffects" }
  | { type: "compactSession"; sessionId: string }
  | { type: "forkSession"; sessionId: string }
  | { type: "newSession" }
  | { type: "switchSession"; sessionId: string }
  | { type: "acceptDiff"; diffId: string }
  | { type: "rejectDiff"; diffId: string }
  | { type: "acceptAllDiffs"; sessionId: string }
  | { type: "rejectAllDiffs"; sessionId: string }
  | { type: "dismissExpiredDiff"; diffId: string }
  | { type: "dismissBackgroundSaveNotice" }
  | { type: "saveAndOpenBackgroundDiffs" }
  | { type: "locateDiff"; diffId: string }
  | { type: "openDocument"; relPath: string }
  | { type: "openSettings"; tab: "billing" | "account" | "models" }
  | { type: "setModelPref"; modelKey: string };

interface ActionEnvelope {
  requestId: string;
  replyTo: string;
  action: AgentFloatAction;
}

interface ActionResultEnvelope {
  requestId: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__);
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-QUERY-AG-AG-TURN-078
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-003
 * boundary: in=NoInput | out=FloatingWindowBoolean | does_not=own_db_truth | consumer=BR-SYS-DATA-003
 */
export function isFloatingAgentWindow(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("mode") === "agent-float";
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-QUERY-AG-AG-TURN-079
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-003
 * boundary: in=NoInput | out=FloatingSessionId | does_not=own_db_truth | consumer=BR-SYS-DATA-003
 */
export function getFloatingSessionId(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("sessionId") ?? "";
}

let floatingWorkspaceId: string | undefined;

/** 悬浮窗内读取主窗口同步下来的当前 workspaceId，用于与主窗一致的草稿持久化键。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-QUERY-AG-AG-TURN-080
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-003
 * boundary: in=NoInput | out=FloatingWorkspaceIdOrUndefined | does_not=own_db_truth | consumer=BR-SYS-DATA-003
 */
export function getFloatingWorkspaceId(): string | undefined {
  return floatingWorkspaceId;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-007
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=DetachAgentWindowParams(sessionIdTitleLogicalBoundsGrabOffsetDragging) | out=DetachAgentWindowResult(windowLabelSessionIdAlreadyOpen) | effect=IPC-sys.detach_agent_window | does_not=createWebviewDirectlyOrBypassRegisteredCommandName
 */
/** 从停靠区拖出独立悬浮 OS 窗口。 */
export async function detachAgentSessionWindow(
  params: DetachAgentWindowParams,
): Promise<DetachAgentWindowResult> {
  return callCommand<DetachAgentWindowResult>("sys.detach_agent_window", { ...params });
}

/** 拖出过程中实时移动悬浮窗口跟随系统鼠标位置。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-011
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=SessionWindowMoveRequest | out=MovedSessionWindow | does_not=own_window_layout_policy
 */
export async function moveAgentSessionWindow(params: {
  sessionId: string;
  grabOffsetX?: number;
  grabOffsetY?: number;
  x?: number;
  y?: number;
}): Promise<{ moved: boolean }> {
  return callCommand<{ moved: boolean }>("sys.move_agent_window", { ...params });
}

/** 聚焦已存在的独立悬浮窗口。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-012
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=SessionId | out=WindowFocusResult | does_not=own_window_layout_policy
 */
export async function focusAgentSessionWindow(sessionId: string): Promise<{ focused: boolean }> {
  return callCommand<{ focused: boolean }>("sys.focus_agent_window", { sessionId });
}

/** 关闭指定会话的独立悬浮窗口。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-013
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=AgentSessionId | out=WindowClosedResult | does_not=own_window_layout_policy
 */
export async function closeAgentSessionWindow(sessionId: string): Promise<{ closed: boolean }> {
  return callCommand<{ closed: boolean }>("sys.close_agent_window", { sessionId });
}

/** 悬浮窗拖动结束后收口（松手落位/取消置顶/聚焦，或在独立拖动时判定是否吸附回主窗右侧停靠区）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-014
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=AgentWindowDragParams | out=FinishedDragResult | does_not=own_window_layout_policy
 */
export async function finishAgentFloatDrag(params: {
  windowLabel: string;
  sessionId: string;
  allowRedock?: boolean;
  grabOffsetX?: number;
  grabOffsetY?: number;
  x?: number;
  y?: number;
}): Promise<FinishFloatDragResult> {
  return callCommand<FinishFloatDragResult>("sys.finish_agent_float_drag", { ...params });
}

/** 关闭全部独立悬浮 Agent 窗口（切换项目或主窗退出时调用）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-015
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=NoInput | out=AllWindowsClosedResult | does_not=own_window_layout_policy
 */
export async function closeAllAgentWindows(): Promise<{ closedAll: boolean }> {
  return callCommand<{ closedAll: boolean }>("sys.close_all_agent_windows", {});
}

// ---------------------------------------------------------------------------
// 悬浮窗客户端：将所有业务变更代理回主窗口执行，避免双份状态与编辑器脱节
// ---------------------------------------------------------------------------

const pendingActionResolvers = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: number }
>();

function makeRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `float-act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 悬浮窗内发起代理动作并等待主窗口执行回执。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-AG-AG-TURN-012
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-003
 * boundary: in=AgentFloatAction | out=FloatingActionResult | does_not=own_db_truth | consumer=BR-SYS-DATA-003
 */
export async function dispatchFloatAction<T = unknown>(action: AgentFloatAction): Promise<T> {
  if (!isTauriRuntime()) {
    return (await executeActionInMain(action)) as T;
  }
  const [{ emitTo }, { getCurrentWindow }] = await Promise.all([
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/window"),
  ]);
  const requestId = makeRequestId();
  const replyTo = getCurrentWindow().label;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pendingActionResolvers.delete(requestId);
      reject(new Error(`悬浮窗口操作超时：${action.type}`));
    }, ACTION_TIMEOUT_MS);
    pendingActionResolvers.set(requestId, {
      resolve: resolve as (value: unknown) => void,
      reject,
      timer,
    });
    void emitTo("main", EVENT_FLOAT_ACTION, {
      requestId,
      replyTo,
      action,
    } satisfies ActionEnvelope).catch((err) => {
      window.clearTimeout(timer);
      pendingActionResolvers.delete(requestId);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

function buildMirrorPayload(): AgentFloatMirrorPayload {
  const ag = agStore.getSnapshot();
  const de = deStore.getSnapshot();
  const ws = wsStore.getSnapshot();
  const model = modelStore.getSnapshot();
  const activeWs = workspaceShell.getSnapshot().activeWorkspace;
  return {
    ag: {
      sessions: ag.sessions,
      activeSessionId: ag.activeSessionId,
      dockedSessionId: ag.dockedSessionId,
      floatingSessionIds: ag.floatingSessionIds,
      activeTurns: ag.activeTurns,
      pendingDecisions: ag.pendingDecisions,
      currentActions: ag.currentActions,
      contextBudgets: ag.contextBudgets,
    },
    de: {
      diffs: de.diffs,
      batchState: de.batchState,
      acceptedBackgroundPaths: de.acceptedBackgroundPaths,
    },
    wsDocs: ws.docs,
    model: {
      models: model.models,
      selectedKey: model.selectedKey,
      capabilityPref: model.capabilityPref,
      visionResolutions: model.visionResolutions,
    },
    workspaceId: activeWs?.workspaceId ?? null,
  };
}

function applyMirrorPayload(payload: AgentFloatMirrorPayload): void {
  if (!payload || typeof payload !== "object") return;
  floatingWorkspaceId = payload.workspaceId ?? undefined;
  if (payload.ag) {
    agStore.hydrateFloatMirror(payload.ag);
  }
  if (payload.de) {
    deStore.hydrateFloatMirror(
      payload.de.diffs ?? [],
      payload.de.batchState ?? "idle",
      payload.de.acceptedBackgroundPaths ?? [],
    );
  }
  if (Array.isArray(payload.wsDocs)) {
    wsStore._projectDocs(payload.wsDocs);
  }
  if (payload.model) {
    modelStore.hydrateFloatMirror(payload.model);
  }
}

async function executeActionInMain(
  action: AgentFloatAction,
  hostCallbacks?: AgentFloatHostCallbacks,
): Promise<unknown> {
  switch (action.type) {
    case "startTurn":
      return startTurn(action.prompt, {
        ...(action.opts ?? {}),
        targetSessionId: action.sessionId,
      });
    case "cancelTurn":
      return cancelActiveTurn(action.sessionId);
    case "steerTurn":
      return steerActiveTurn(action.prompt, action.references, action.sessionId);
    case "enqueuePrompt":
      return agStore.enqueuePrompt(action.sessionId, {
        prompt: action.item.prompt,
        references: action.item.references ?? [],
        displayParts: action.item.displayParts ?? [],
        attachments: action.item.attachments,
      });
    case "updateQueuedPrompt":
      agStore.updateQueuedPrompt(action.sessionId, action.itemId, action.prompt);
      return true;
    case "removeQueuedPrompt":
      agStore.removeQueuedPrompt(action.sessionId, action.itemId);
      return true;
    case "setPermissionLevel":
      agStore.setSessionPermissionLevel(action.sessionId, action.level);
      return true;
    case "setMode":
      agStore.setMode(action.mode, action.sessionId);
      return true;
    case "resolveDecision": {
      const resolution = await resolveDecisionAndContinue(
        action.requestId,
        action.outcome,
        action.answer,
      );
      const pending = agStore.getSnapshot().pendingDecisions[action.sessionId];
      if (pending && pending.requestId === action.requestId) {
        agStore.clearPendingDecision(pending);
      }
      return resolution;
    }
    case "continueSavedResourceGroup":
      return continueSavedResourceGroup(action.requestId);
    case "acknowledgeEffects":
      return acknowledgeEffects();
    case "compactSession":
      return compactSession(action.sessionId);
    case "forkSession":
      return forkSession(action.sessionId);
    case "newSession":
      newAgentSession();
      hostCallbacks?.onEnsureDockedVisible?.();
      return true;
    case "switchSession": {
      const snap = agStore.getSnapshot();
      if (snap.floatingSessionIds.includes(action.sessionId)) {
        await focusAgentSessionWindow(action.sessionId);
      } else {
        switchAgentSession(action.sessionId);
        hostCallbacks?.onEnsureDockedVisible?.();
      }
      return true;
    }
    case "acceptDiff":
      return acceptDiff(action.diffId);
    case "rejectDiff":
      return rejectDiff(action.diffId);
    case "acceptAllDiffs":
      return acceptAllDiffs(action.sessionId);
    case "rejectAllDiffs":
      return rejectAllDiffs(action.sessionId);
    case "dismissExpiredDiff":
      deStore.dismissExpired(action.diffId);
      return true;
    case "dismissBackgroundSaveNotice":
      deStore.dismissBackgroundSaveNotice();
      return true;
    case "saveAndOpenBackgroundDiffs": {
      const targets = [...deStore.getSnapshot().acceptedBackgroundPaths];
      const failedPaths: string[] = [];
      let firstSavedPath: string | null = null;
      for (const relPath of targets) {
        const outcome = await saveHeadlessSession(relPath);
        if (outcome && outcome.ok === false) {
          failedPaths.push(relPath);
        } else if (!firstSavedPath) {
          firstSavedPath = relPath;
        }
      }
      if (failedPaths.length === 0) {
        deStore.dismissBackgroundSaveNotice();
      } else {
        deStore.setAcceptedBackgroundPaths(failedPaths);
      }
      const openTarget = firstSavedPath ?? failedPaths[0];
      if (openTarget) {
        await openDocument(openTarget);
      }
      return { failedPaths };
    }
    case "locateDiff": {
      const diff = deStore.getSnapshot().diffs.find((d) => d.diffId === action.diffId);
      if (!diff) return { status: "unlocatable" };
      const syncOutcome = tryLocateDiffSync(diff);
      if (syncOutcome) return syncOutcome;
      return locateDiff(diff);
    }
    case "openDocument":
      tabsStore.openDoc(action.relPath);
      await openDocument(action.relPath);
      return true;
    case "openSettings":
      emitBinderEvent("binder:open-settings", { tab: action.tab });
      return true;
    case "setModelPref":
      modelStore.setCapabilityPref("agentEdit", { mode: "explicit", modelKey: action.modelKey });
      return true;
  }
}

export interface AgentFloatHostCallbacks {
  onRedocked?: (sessionId: string) => void;
  onDockPreview?: (active: boolean, sessionId: string) => void;
  onEnsureDockedVisible?: () => void;
}

/**
 * 主窗口侧宿主桥：
 * - 向所有活跃独立悬浮窗节流广播 ag/de/ws/model 状态镜像；
 * - 接收悬浮窗代理动作并在主窗口权威上下文执行（保障 100% Diff 联动与编辑器访问）；
 * - 响应吸附回停靠区（redock）、窗口关闭（closed）与顶部标题栏吸附预览（dock-preview）。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-EFFECT-AG-AG-TURN-124
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-003
 * boundary: in=HostCallbacks | out=HostDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-003
 */
export function startAgentFloatHost(callbacks: AgentFloatHostCallbacks = {}): () => void {
  if (!isTauriRuntime()) return () => {};
  let disposed = false;
  const activeLabels = new Map<string, string>(); // sessionId -> windowLabel
  let rafId: number | null = null;
  const unlisteners: Array<() => void> = [];

  const broadcastNow = () => {
    rafId = null;
    if (disposed || activeLabels.size === 0) return;
    const snapshot = buildMirrorPayload();
    void import("@tauri-apps/api/event")
      .then(({ emitTo }) => {
        for (const label of activeLabels.values()) {
          void emitTo(label, EVENT_FLOAT_STATE, snapshot).catch(() => {});
        }
      })
      .catch(() => {});
  };

  const scheduleBroadcast = () => {
    if (disposed || activeLabels.size === 0 || rafId !== null) return;
    rafId = window.requestAnimationFrame(broadcastNow);
  };

  const unsubAg = agStore.subscribe(scheduleBroadcast);
  const unsubDe = deStore.subscribe(scheduleBroadcast);
  const unsubWs = wsStore.subscribe(scheduleBroadcast);
  const unsubModel = modelStore.subscribe(scheduleBroadcast);

  // 当主窗停靠区已收起但存在悬浮窗时，侧栏「引用到对话」自动转发至最近活跃的悬浮窗。
  registerReferenceInsertFallback((payload) => {
    const labels = Array.from(activeLabels.values());
    const lastLabel = labels[labels.length - 1];
    if (!lastLabel) return;
    void import("@tauri-apps/api/event")
      .then(({ emitTo }) => emitTo(lastLabel, EVENT_FLOAT_REF_INSERT, payload))
      .catch(() => {});
  });

  void import("@tauri-apps/api/event")
    .then(async ({ listen, emitTo }) => {
      if (disposed) return;

      unlisteners.push(
        await listen<{ windowLabel?: string; sessionId?: string }>(EVENT_FLOAT_READY, (ev) => {
          const label = ev.payload?.windowLabel?.trim();
          const sessionId = ev.payload?.sessionId?.trim();
          if (!label || !sessionId) return;
          activeLabels.set(sessionId, label);
          void emitTo(label, EVENT_FLOAT_STATE, buildMirrorPayload()).catch(() => {});
        }),
      );

      unlisteners.push(
        await listen<ActionEnvelope>(EVENT_FLOAT_ACTION, (ev) => {
          const env = ev.payload;
          if (!env || !env.requestId || !env.replyTo || !env.action) return;
          void Promise.resolve()
            .then(() => executeActionInMain(env.action, callbacks))
            .then((data) => {
              void emitTo(env.replyTo, EVENT_FLOAT_ACTION_RESULT, {
                requestId: env.requestId,
                ok: true,
                data,
              } satisfies ActionResultEnvelope).catch(() => {});
            })
            .catch((err) => {
              const message = err instanceof Error ? err.message : String(err);
              void emitTo(env.replyTo, EVENT_FLOAT_ACTION_RESULT, {
                requestId: env.requestId,
                ok: false,
                error: message,
              } satisfies ActionResultEnvelope).catch(() => {});
            });
        }),
      );

      unlisteners.push(
        await listen<{ sessionId?: string }>(EVENT_FLOAT_REDOCK, (ev) => {
          const sessionId = ev.payload?.sessionId?.trim();
          if (!sessionId) return;
          activeLabels.delete(sessionId);
          agStore.redockSessionFromFloat(sessionId);
          callbacks.onDockPreview?.(false, sessionId);
          callbacks.onRedocked?.(sessionId);
        }),
      );

      unlisteners.push(
        await listen<{ sessionId?: string }>(EVENT_FLOAT_CLOSED, (ev) => {
          const sessionId = ev.payload?.sessionId?.trim();
          if (!sessionId) return;
          activeLabels.delete(sessionId);
          agStore.closeFloatingSession(sessionId);
          callbacks.onDockPreview?.(false, sessionId);
        }),
      );

      unlisteners.push(
        await listen<{ active?: boolean; sessionId?: string }>(EVENT_FLOAT_DOCK_PREVIEW, (ev) => {
          callbacks.onDockPreview?.(Boolean(ev.payload?.active), ev.payload?.sessionId ?? "");
        }),
      );

      if (disposed) {
        for (const fn of unlisteners.splice(0)) fn();
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    unsubAg();
    unsubDe();
    unsubWs();
    unsubModel();
    registerReferenceInsertFallback(null);
    for (const fn of unlisteners.splice(0)) fn();
  };
}

/**
 * 独立悬浮窗口侧客户端桥：
 * - 接收主窗口推送的完整镜像快照并注水本地 store；
 * - 接收动作回执并唤醒 dispatchFloatAction Promise；
 * - 接收侧栏引用转发并注入本窗 Composer；
 * - 向主窗口握手宣告 ready。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-003-EFFECT-AG-AG-TURN-125
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-003
 * boundary: in=SessionId | out=ClientDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-003
 */
export function startAgentFloatClient(sessionId: string): () => void {
  if (!isTauriRuntime()) return () => {};
  let disposed = false;
  const unlisteners: Array<() => void> = [];

  void Promise.all([
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/window"),
  ])
    .then(async ([{ listen, emitTo }, { getCurrentWindow }]) => {
      if (disposed) return;
      const windowLabel = getCurrentWindow().label;

      unlisteners.push(
        await listen<AgentFloatMirrorPayload>(EVENT_FLOAT_STATE, (ev) => {
          if (ev.payload) applyMirrorPayload(ev.payload);
        }),
      );

      unlisteners.push(
        await listen<ActionResultEnvelope>(EVENT_FLOAT_ACTION_RESULT, (ev) => {
          const res = ev.payload;
          if (!res?.requestId) return;
          const entry = pendingActionResolvers.get(res.requestId);
          if (!entry) return;
          window.clearTimeout(entry.timer);
          pendingActionResolvers.delete(res.requestId);
          if (res.ok) entry.resolve(res.data);
          else entry.reject(new Error(res.error || "操作执行失败"));
        }),
      );

      unlisteners.push(
        await listen<ReferencePayload>(EVENT_FLOAT_REF_INSERT, (ev) => {
          if (ev.payload) requestReferenceInsert(ev.payload);
        }),
      );

      if (disposed) {
        for (const fn of unlisteners.splice(0)) fn();
        return;
      }

      await emitTo("main", EVENT_FLOAT_READY, { windowLabel, sessionId });
    })
    .catch(() => {});

  return () => {
    disposed = true;
    floatingWorkspaceId = undefined;
    for (const [id, entry] of pendingActionResolvers) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error("悬浮窗口已关闭"));
      pendingActionResolvers.delete(id);
    }
    for (const fn of unlisteners.splice(0)) fn();
  };
}
