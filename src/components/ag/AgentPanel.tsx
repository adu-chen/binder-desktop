import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { agStore, useAgStoreSelector } from "../../store/agStore";
import { MessageList } from "./MessageList";
import { TaskRunDock } from "./TaskRunDock";
import { Composer } from "./Composer";
import { DecisionBar } from "./DecisionBar";
import { QueueDock } from "./QueueDock";
import { DiffAllActionsBar } from "../de/DiffAllActionsBar";
import { newAgentSession, switchAgentSession } from "../../services/agService";
import { emitBinderEvent } from "../../services/binderEvents";
import { openExternalUrl } from "../../services/prvService";
import { accountPortalUrl } from "../../services/acctPortal";
import { acctStore } from "../../store/acctStore";
import {
  AgentSessionProvider,
  selectBoundSession,
  type AgentWindowMode,
} from "./AgentSessionContext";
import {
  detachAgentSessionWindow,
  dispatchFloatAction,
  finishAgentFloatDrag,
  moveAgentSessionWindow,
} from "../../services/agentFloatBridge";
import { PaneHideButton } from "../shell/PaneHideButton";

export type AgentGateKind = "auth" | "quota" | "network" | "other";

const AUTH_ERROR_CODES = new Set([
  "ENT_NO_TOKEN",
  "ENT_AUTH_DENIED",
  "ENT_AUTH_HTTP_ERROR",
  "ENT_GATE_HTTP_401",
  "AG_GW_HTTP_401",
  "HTTP_401",
]);
const QUOTA_ERROR_CODES = new Set([
  "ENT_GATE_DENIED",
  "AG_GATE_DENIED",
  "AG_QUOTA_EXCEEDED",
  "ENT_QUOTA_EXCEEDED",
  "ENT_SUBSCRIPTION_SUSPENDED",
  "ENT_NO_SUBSCRIPTION",
  "ENT_BYOK_NOT_ALLOWED",
]);
const NETWORK_ERROR_CODES = new Set([
  "ENT_GATE_UNREACHABLE",
  "ENT_GATE_TIMEOUT",
  "AG_GW_UNREACHABLE",
  "AG_GW_TIMEOUT",
  "AG_GATE_OFFLINE",
]);

/** 拖动停靠标题栏触发脱离悬浮的位移阈值（CSS px）。 */
const DETACH_DRAG_THRESHOLD_PX = 12;

/** 拖出独立悬浮窗的默认宽高（宽 4 : 高 3）与最小宽度（CSS px）。 */
export const AGENT_FLOAT_DEFAULT_WIDTH = 640;
export const AGENT_FLOAT_DEFAULT_HEIGHT = 480;
export const AGENT_FLOAT_MIN_WIDTH = 360;
const AGENT_FLOAT_HEIGHT_RATIO = 3 / 4;

/**
 * 计算 Agent 窗口拖出悬浮后的目标逻辑尺寸：
 * - 固定宽 4 : 高 3（高 = 宽 × 3 / 4）；
 * - 默认 640 × 480；
 * - 当前编辑器窗口可见时，宽度不超过编辑器窗口宽度（下限 360px）。
 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-001
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=EditorVisibleWidth | out=AgentFloatWindowSize | does_not=own_decision
 */
export function resolveAgentFloatSize(editorWidth?: number | null): { width: number; height: number } {
  let targetWidth = AGENT_FLOAT_DEFAULT_WIDTH;
  if (typeof editorWidth === "number" && Number.isFinite(editorWidth) && editorWidth > 0) {
    targetWidth = Math.min(targetWidth, Math.floor(editorWidth));
  }
  const width = Math.max(AGENT_FLOAT_MIN_WIDTH, targetWidth);
  const height = Math.round(width * AGENT_FLOAT_HEIGHT_RATIO);
  return { width, height };
}

/** 三路门禁错误分流：认证失效 / 订阅额度拒绝 / 网络不可达。
 *  后端结构化 `reauthRequired` 优先级高于错误码映射，避免过期会话触发 `AG_GATE_DENIED` 时被误归入配额提示。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-002
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=AgentGateErrorTextAndReauthFlag | out=ClassifiedAgentGateError | does_not=own_decision
 */
export function classifyAgentGateError(
  content: string,
  reauthRequired = false,
): { kind: AgentGateKind; code: string } {
  const code = /^\[([A-Z0-9_]+)\]/.exec(content.trim())?.[1] ?? "";
  if (reauthRequired || AUTH_ERROR_CODES.has(code) || /reauth_required/i.test(content)) {
    return { kind: "auth", code };
  }
  if (QUOTA_ERROR_CODES.has(code)) return { kind: "quota", code };
  if (NETWORK_ERROR_CODES.has(code)) return { kind: "network", code };
  return { kind: "other", code };
}

export interface AgentPanelProps {
  onOpenSessionsPanel?: () => void;
  /** 停靠模式右上角隐藏当前 Agent 窗口回调；仅主应用仍有多于 1 个可见窗口时传入。 */
  onHidePane?: () => void;
  /** 独立悬浮窗模式下显式绑定的会话 ID；停靠模式留空，跟随 dockedSessionId / activeSessionId。 */
  sessionId?: string;
  windowMode?: AgentWindowMode;
}

interface ActiveSessionHead {
  id: string;
  title: string;
  parentSessionId?: string;
}

interface AgentPanelSlice {
  activeSession: ActiveSessionHead | null;
  hasOpenSession: boolean;
}

function samePanelSlice(a: AgentPanelSlice, b: AgentPanelSlice): boolean {
  if (a.hasOpenSession !== b.hasOpenSession) return false;
  if (a.activeSession === null && b.activeSession === null) return true;
  if (a.activeSession === null || b.activeSession === null) return false;
  return (
    a.activeSession.id === b.activeSession.id
    && a.activeSession.title === b.activeSession.title
    && a.activeSession.parentSessionId === b.activeSession.parentSessionId
  );
}

// 开发验证入口默认隐藏；仅显式设置 VITE_ENABLE_AGENT_VERIFICATION=1 时在 dev 构建中恢复。
const VERIFICATION_ENTRY_ENABLED =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_AGENT_VERIFICATION === "1";
const VerificationPanel = VERIFICATION_ENTRY_ENABLED
  ? lazy(() => import("./AgentVerificationPanel").then((m) => ({ default: m.AgentVerificationPanel })))
  : null;

/**
 * 代理编辑面板 AgentPanel（A-SYS-C-T-02 §3 · PI-FE-06 / PI-AG-UI-01）。
 * 支持双模式：
 * - docked（主工作台右侧停靠）：拖动标题栏超过阈值可脱离为独立 OS 悬浮窗口；
 * - floating（独立 OS 悬浮窗口）：拖动标题栏可自由移动并吸附回主窗顶部标题栏右侧停靠区，
 *   右上角提供关闭按钮（×）关闭悬浮窗口并同步清除列表打开状态。
 */
/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-022
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=AgentPanelProps | out=AgentPanelSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function AgentPanel({
  onOpenSessionsPanel,
  onHidePane,
  sessionId: boundSessionId,
  windowMode = "docked",
}: AgentPanelProps = {}) {
  const isFloating = windowMode === "floating";
  const panelRef = useRef<HTMLDivElement>(null);
  const [detaching, setDetaching] = useState(false);

  const { activeSession, hasOpenSession } = useAgStoreSelector<AgentPanelSlice>(
    (state) => {
      if (isFloating && boundSessionId) {
        const matched = state.sessions.find((s) => s.id === boundSessionId) ?? null;
        return {
          activeSession: matched
            ? { id: matched.id, title: matched.title, parentSessionId: matched.parentSessionId }
            : null,
          hasOpenSession: Boolean(matched),
        };
      }
      const open = state.sessions.filter((s) => !s.archived && !s.placeholder);
      const docked = state.dockedSessionId
        ? state.sessions.find((s) => s.id === state.dockedSessionId && !s.placeholder) ?? null
        : null;
      const active = docked ?? open.find((s) => s.id === state.activeSessionId) ?? open[0] ?? null;
      return {
        activeSession: active
          ? { id: active.id, title: active.title, parentSessionId: active.parentSessionId }
          : null,
        hasOpenSession: Boolean(active),
      };
    },
    samePanelSlice,
  );

  const effectiveSessionId = isFloating ? boundSessionId : activeSession?.id;

  const latestError = useAgStoreSelector(
    (state) => {
      const session = selectBoundSession(state, effectiveSessionId);
      const message = [...(session?.messages ?? [])].reverse().find((m) => m.error);
      return message
        ? { id: message.id, content: message.content, reauthRequired: message.reauthRequired === true }
        : null;
    },
    (a, b) => a?.id === b?.id && a?.reauthRequired === b?.reauthRequired,
  );
  const [gateNotice, setGateNotice] = useState<{ kind: AgentGateKind; code: string } | null>(null);

  useEffect(() => {
    if (!latestError) {
      setGateNotice(null);
      return;
    }
    const { kind, code } = classifyAgentGateError(latestError.content, latestError.reauthRequired);
    if (kind === "auth") {
      acctStore.markReauthRequired();
      // should_prompt_auth：本会话只主动提示一次，连续失败/断网不重复打扰。
      if (acctStore.claimAuthPrompt()) setGateNotice({ kind, code });
    } else if (kind === "quota") {
      setGateNotice({ kind, code });
    } else if (kind === "network") {
      setGateNotice({ kind, code });
    } else {
      setGateNotice(null);
    }
  }, [latestError]);

  const handleOpenSettings = (tab: "account" | "billing" | "models") => {
    if (isFloating) {
      void dispatchFloatAction({ type: "openSettings", tab });
    } else {
      emitBinderEvent("binder:open-settings", { tab });
    }
  };

  const handleNewSession = () => {
    if (isFloating) {
      void dispatchFloatAction({ type: "newSession" });
    } else {
      newAgentSession();
    }
  };

  const handleSwitchBranchParent = (parentSessionId: string) => {
    if (isFloating) {
      void dispatchFloatAction({ type: "switchSession", sessionId: parentSessionId });
    } else {
      switchAgentSession(parentSessionId);
    }
  };



  const handleTitlebarPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, [role='button']")) return;
    if (!activeSession) return;

    if (isFloating) {
      event.preventDefault();
      const sid = activeSession.id;
      const dragStartAt = Date.now();
      void import("@tauri-apps/api/window")
        .then(async ({ getCurrentWindow }) => {
          const win = getCurrentWindow();
          let finished = false;
          const finishOnce = () => {
            if (finished) return;
            finished = true;
            window.removeEventListener("pointerup", onRelease, true);
            window.removeEventListener("mouseup", onRelease, true);
            window.removeEventListener("pointermove", onMoveCheck, true);
            window.removeEventListener("blur", onRelease);
            void finishAgentFloatDrag({ windowLabel: win.label, sessionId: sid }).catch((err) => {
              console.error("[ag-float] finish drag failed", err);
            });
          };
          const onRelease = () => finishOnce();
          const onMoveCheck = (moveEv: PointerEvent) => {
            if (moveEv.buttons === 0) finishOnce();
          };
          window.addEventListener("pointerup", onRelease, true);
          window.addEventListener("mouseup", onRelease, true);
          window.addEventListener("pointermove", onMoveCheck, true);
          window.addEventListener("blur", onRelease);
          try {
            await win.startDragging();
          } catch (err) {
            finishOnce();
            throw err;
          }
          // 若 startDragging 同步阻塞至松手（耗时 >= 80ms）则立即收口；
          // 若 macOS 非阻塞立即返回，则交由松手/移出监听在真实松手时触发 finishAgentFloatDrag。
          if (Date.now() - dragStartAt >= 80) {
            finishOnce();
          }
        })
        .catch((err) => {
          console.error("[ag-float] floating drag failed", err);
        });
      return;
    }

    // 停靠模式：拖过阈值立即弹出置顶悬浮窗（不抢主窗焦点），由 documentElement 持有指针捕获，
    // 拖动全程通过 rAF + sys.move_agent_window 让真实窗口紧跟鼠标移动，松手后取消置顶并聚焦。
    const captureTarget = document.documentElement;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const initialRect = panelRef.current?.getBoundingClientRect();
    const editorEl = document.getElementById("workbench-editor");
    const editorVisible = Boolean(editorEl && editorEl.getAttribute("aria-hidden") !== "true");
    const editorWidth = editorVisible ? editorEl?.getBoundingClientRect().width ?? null : null;
    const { width, height } = resolveAgentFloatSize(editorWidth);
    const grabRatioX =
      initialRect && initialRect.width > 0
        ? Math.max(0, Math.min(1, (startX - initialRect.left) / initialRect.width))
        : 0.5;
    const grabOffsetX = Math.round(
      Math.max(48, Math.min(width - 48, grabRatioX * width)),
    );
    const grabOffsetY = Math.round(
      Math.max(12, Math.min(36, startY - (initialRect?.top ?? startY - 20))),
    );
    const sid = activeSession.id;
    const title = activeSession.title;
    const computeScreenPos = (clientX: number, clientY: number) => {
      const screenLeft = typeof window.screenX === "number" ? window.screenX : 0;
      const screenTop = typeof window.screenY === "number" ? window.screenY : 0;
      return {
        x: Math.round(screenLeft + clientX - grabOffsetX),
        y: Math.round(screenTop + clientY - grabOffsetY),
      };
    };
    let detached = false;
    let detachReady = false;
    let detachFailed = false;
    let detachPromise: Promise<void> | null = null;
    let moveInFlight = false;
    let pendingMove: { x: number; y: number } | null = null;
    let rafId: number | null = null;
    let finished = false;

    try {
      captureTarget.setPointerCapture?.(pointerId);
    } catch {
      // jsdom 或非支持环境下安全降级到 window 监听
    }

    const flushMove = () => {
      rafId = null;
      if (finished || !detachReady || detachFailed || moveInFlight || !pendingMove) return;
      const next = pendingMove;
      pendingMove = null;
      moveInFlight = true;
      void moveAgentSessionWindow({
        sessionId: sid,
        grabOffsetX,
        grabOffsetY,
        x: next.x,
        y: next.y,
      })
        .catch(() => {
          // 拖动帧偶发失败忽略，下一帧继续对齐系统鼠标
        })
        .finally(() => {
          moveInFlight = false;
          if (!finished && pendingMove && rafId === null) {
            rafId = window.requestAnimationFrame(flushMove);
          }
        });
    };

    const scheduleMove = () => {
      if (finished || !detachReady || detachFailed || moveInFlight || rafId !== null) return;
      rafId = window.requestAnimationFrame(flushMove);
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingMove = null;
      try {
        if (captureTarget.hasPointerCapture?.(pointerId)) {
          captureTarget.releasePointerCapture?.(pointerId);
        }
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      setDetaching(false);
    };

    const finalizeDetachedWindow = (finalPos?: { x: number; y: number }) => {
      const promise = detachPromise;
      if (!detached || !promise) return;
      void promise.finally(() => {
        if (detachFailed) return;
        void finishAgentFloatDrag({
          windowLabel: "",
          sessionId: sid,
          allowRedock: false,
          grabOffsetX,
          grabOffsetY,
          x: finalPos?.x,
          y: finalPos?.y,
        }).catch((err) => {
          console.error("[ag-float] finish detach drag failed", err);
        });
      });
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (finished) return;
      const pos = computeScreenPos(moveEvent.clientX, moveEvent.clientY);
      if (!detached) {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (Math.hypot(dx, dy) < DETACH_DRAG_THRESHOLD_PX) return;
        detached = true;
        agStore.detachSessionToFloat(sid);
        detachPromise = detachAgentSessionWindow({
          sessionId: sid,
          title,
          x: pos.x,
          y: pos.y,
          width,
          height,
          grabOffsetX,
          grabOffsetY,
          dragging: true,
        })
          .then(() => {
            detachReady = true;
            if (!finished && pendingMove) scheduleMove();
          })
          .catch((err) => {
            detachFailed = true;
            console.error("[ag-float] detach failed, rolling back to docked", err);
            agStore.redockSessionFromFloat(sid);
          });
        return;
      }
      if (detachFailed) return;
      pendingMove = pos;
      scheduleMove();
    };

    const onUp = (upEvent: PointerEvent) => {
      const finalPos = computeScreenPos(upEvent.clientX, upEvent.clientY);
      cleanup();
      finalizeDetachedWindow(finalPos);
    };

    const onCancel = () => {
      cleanup();
      finalizeDetachedWindow();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        cleanup();
        finalizeDetachedWindow();
      }
    };

    setDetaching(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
  };

  const showEmpty = !hasOpenSession;

  return (
    <AgentSessionProvider sessionId={isFloating ? boundSessionId : undefined} windowMode={windowMode}>
      <div
        ref={panelRef}
        className={`chatpanel${isFloating ? " is-floating" : ""}${detaching ? " is-detaching" : ""}`}
      >
        {VerificationPanel && !isFloating && (
          <Suspense fallback={null}><VerificationPanel /></Suspense>
        )}
        <div
          className={`agtabs agtabs-minimal${isFloating ? " is-floating" : ""}`}
          onPointerDown={handleTitlebarPointerDown}
          title={isFloating ? "拖动移动窗口；拖至主窗顶部标题栏可重新吸附停靠" : "拖动标题栏可脱离为独立悬浮窗口"}
        >
          <div className="aghead-main">
            {activeSession && (
              <>
                <span className="aghead-title" title={activeSession.title}>
                  {activeSession.title}
                </span>
                {activeSession.parentSessionId && (
                  <button
                    type="button"
                    className="agtab-branch"
                    aria-label="分支来源"
                    title="来自原会话 · 点击跳回"
                    onClick={() => handleSwitchBranchParent(activeSession.parentSessionId as string)}
                  >
                    分支
                  </button>
                )}
              </>
            )}
          </div>
          <div className="agtabs-ops">
            <button
              type="button"
              className="agtabs-op"
              title="新建对话"
              aria-label="新建对话"
              onClick={handleNewSession}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 3v10M3 8h10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            {!isFloating && onHidePane && (
              <PaneHideButton pane="agent" label="隐藏 Agent 窗口" onClick={onHidePane} className="agtabs-op" />
            )}
          </div>
        </div>

        {showEmpty ? (
          <div className="agent-empty-state" role="status">
            <div className="agent-empty-mark" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <h2>{isFloating ? "正在同步会话…" : "还没有对话"}</h2>
            {!isFloating && (
              <>
                <p className="muted">直接输入内容发送，或新建对话、从左侧会话列表继续。</p>
                <div className="agent-empty-actions">
                  <button type="button" className="agent-empty-primary" onClick={handleNewSession}>
                    新建对话
                  </button>
                  <button type="button" onClick={() => onOpenSessionsPanel?.()}>
                    历史会话
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {/* B 原型：任务编排坞常驻在标签栏下方，绑定当前会话最新 TaskRun（无任务时自隐藏）。 */}
            <TaskRunDock />
            {gateNotice && (
              <div className={`agent-gate-banner is-${gateNotice.kind}`} role="alert">
                {gateNotice.kind === "auth" && (
                  <>
                    <span>登录已失效，请重新认证后继续使用云端模型。</span>
                    <span className="agent-gate-actions">
                      <button type="button" className="agent-gate-primary" onClick={() => handleOpenSettings("account")}>
                        登录 / 重新认证
                      </button>
                    </span>
                  </>
                )}
                {gateNotice.kind === "quota" && (
                  <>
                    <span>
                      {gateNotice.code === "ENT_SUBSCRIPTION_SUSPENDED"
                        ? "当前订阅已暂停，请前往官网账单中心恢复订阅。"
                        : gateNotice.code === "ENT_NO_SUBSCRIPTION"
                          ? "当前账号尚未开通可用订阅方案，请前往官网开通订阅。"
                          : gateNotice.code === "ENT_BYOK_NOT_ALLOWED"
                            ? "当前订阅方案未开放自备 API Key（BYOK），请升级订阅或切换预设模型。"
                            : `当前订阅不允许本次调用或额度已耗尽（${gateNotice.code || "GateDenied"}）。`}
                    </span>
                    <span className="agent-gate-actions">
                      <button type="button" onClick={() => handleOpenSettings("billing")}>
                        查看订阅与配额
                      </button>
                      <button type="button" onClick={() => void openExternalUrl(accountPortalUrl("billing"))}>
                        前往官网账单中心
                      </button>
                      <button type="button" onClick={() => handleOpenSettings("models")}>
                        配置 BYOK
                      </button>
                    </span>
                  </>
                )}
                {gateNotice.kind === "network" && (
                  <span>网络或网关不可达，请检查连接后重试；本地写作、预览与导出不受影响。</span>
                )}
                <button type="button" className="agent-gate-close" aria-label="关闭门禁提示" onClick={() => setGateNotice(null)}>×</button>
              </div>
            )}
            <div className="chatpanel-scroll">
              <MessageList />
            </div>

            {/* AG-1.0-DECISION-CARD-01：任务级裁决独立固定区（Composer 上方，待裁决时呈现）。 */}
            <DecisionBar />

            {/* diffedit 批量裁决条（PI-AG-UI-01 需求3）：仅在有待裁决/应用中呈现，组件内自隐藏。 */}
            <DiffAllActionsBar />
          </>
        )}

        {!(isFloating && showEmpty) && (
          <>
            <QueueDock />
            <Composer />
          </>
        )}
      </div>
    </AgentSessionProvider>
  );
}
