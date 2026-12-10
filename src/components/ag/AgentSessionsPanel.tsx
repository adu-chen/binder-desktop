import { Fragment, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { agStore, useAgStoreSelector } from "../../store/agStore";
import { startReferenceDrag } from "../../services/referenceDrag";
import {
  closeAgentSession,
  deleteAgentSession,
  newAgentSession,
  switchAgentSession,
} from "../../services/agService";
import {
  closeAgentSessionWindow,
  focusAgentSessionWindow,
} from "../../services/agentFloatBridge";
import { registerCommands, type CommandDef } from "../../services/commandRegistry";
import { SurfaceContextMenu } from "../ui/ContextMenu";

interface SessionItemMeta {
  id: string;
  title: string;
  archived: boolean;
  placeholder?: boolean;
  createdAt: number;
  messageCount: number;
  /** Session Fork 谱系：来源会话 id（undefined 表示根会话）。 */
  parentSessionId?: string;
}

interface AgentSessionsSlice {
  sessions: SessionItemMeta[];
  dockedSessionId: string | null;
  floatingSessionIds: string[];
  runningSessionIds: string[];
}

function sameStringList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameSessionsSlice(a: AgentSessionsSlice, b: AgentSessionsSlice): boolean {
  if (a.dockedSessionId !== b.dockedSessionId) return false;
  if (!sameStringList(a.floatingSessionIds, b.floatingSessionIds)) return false;
  if (!sameStringList(a.runningSessionIds, b.runningSessionIds)) return false;
  if (a.sessions.length !== b.sessions.length) return false;
  for (let i = 0; i < a.sessions.length; i += 1) {
    const x = a.sessions[i];
    const y = b.sessions[i];
    if (
      x.id !== y.id
      || x.title !== y.title
      || x.archived !== y.archived
      || x.placeholder !== y.placeholder
      || x.createdAt !== y.createdAt
      || x.messageCount !== y.messageCount
      || x.parentSessionId !== y.parentSessionId
    ) {
      return false;
    }
  }
  return true;
}

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-023
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=TimestampValue | out=FormattedSessionTime | does_not=own_decision
 */
export function formatSessionTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const now = new Date();
  const diffMs = now.getTime() - ts;
  if (diffMs < 60_000) return "刚刚";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分钟前`;
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const sameDay =
    d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hh}:${mm}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear()
    && d.getMonth() === yesterday.getMonth()
    && d.getDate() === yesterday.getDate();
  if (isYesterday) return `昨天 ${hh}:${mm}`;
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${mo}-${day} ${hh}:${mm}`;
}

export interface AgentSessionsPanelProps {
  /** 选中或新建停靠会话后回调，便于工作台在右侧 Agent 窗口隐藏时自动展开。 */
  onSessionActivated?: () => void;
}

/**
 * 左侧 Agent 会话管理面板：
 * 承载完整会话列表与操作（新建、切换、检索、拖拽引用、分支跳回、关闭窗口、删除确认）。
 * 打开状态严格与实际打开窗口对齐：
 * - 右侧停靠槽位最多仅 1 个会话显示「打开中」；
 * - 独立悬浮窗口可并行打开多个，均显示「悬浮中」；
 * - 凡窗口未打开的会话，不显示任何打开状态标签（无「当前」/「已关闭」）。
 */
/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-021
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=AgentSessionsPanelProps | out=AgentSessionsPanelSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function AgentSessionsPanel({ onSessionActivated }: AgentSessionsPanelProps = {}) {
  const { sessions, dockedSessionId, floatingSessionIds, runningSessionIds } =
    useAgStoreSelector<AgentSessionsSlice>(
      (state) => ({
        sessions: state.sessions.map((s) => ({
          id: s.id,
          title: s.title,
          archived: s.archived,
          placeholder: s.placeholder,
          createdAt: s.createdAt,
          messageCount: s.messages.length,
          parentSessionId: s.parentSessionId,
        })),
        dockedSessionId: state.dockedSessionId,
        floatingSessionIds: state.floatingSessionIds,
        runningSessionIds: Object.keys(state.activeTurns).sort(),
      }),
      sameSessionsSlice,
    );

  const [query, setQuery] = useState("");
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const history = sessions
    .filter((s) => !s.placeholder)
    .sort((a, b) => b.createdAt - a.createdAt);
  const trimmedQuery = query.trim().toLowerCase();
  const filtered = trimmedQuery
    ? history.filter((s) => s.title.toLowerCase().includes(trimmedQuery))
    : history;

  async function executeDeleteSession(sessionId: string) {
    if (deletingSessionId || agStore.getSnapshot().activeTurns[sessionId]) return;
    setDeletingSessionId(sessionId);
    setDeleteError(null);
    setConfirmDelete(null);
    try {
      if (agStore.getSnapshot().floatingSessionIds.includes(sessionId)) {
        await closeAgentSessionWindow(sessionId).catch(() => {});
      }
      await deleteAgentSession(sessionId);
    } catch (e) {
      console.error(`ag.delete_session failed ${JSON.stringify(e)}`);
      setDeleteError("删除代理编辑会话失败，请稍后重试。");
    } finally {
      setDeletingSessionId(null);
    }
  }

  function requestDeleteSession(sessionId: string, title: string) {
    if (deletingSessionId || agStore.getSnapshot().activeTurns[sessionId]) return;
    setDeleteError(null);
    setConfirmDelete({ id: sessionId, title });
  }

  function handleSelectSession(sessionId: string) {
    if (floatingSessionIds.includes(sessionId)) {
      void focusAgentSessionWindow(sessionId)
        .then((res) => {
          if (res && res.focused === false) {
            // 若 OS 悬浮窗已意外销毁但前端残留悬浮态，自动自愈并在右侧停靠打开。
            agStore.closeFloatingSession(sessionId);
            switchAgentSession(sessionId);
            onSessionActivated?.();
          }
        })
        .catch((err) => {
          console.error("[ag-float] focus window failed", err);
        });
      return;
    }
    switchAgentSession(sessionId);
    onSessionActivated?.();
  }

  function handleCloseSessionWindow(sessionId: string) {
    if (floatingSessionIds.includes(sessionId)) {
      agStore.closeFloatingSession(sessionId);
      void closeAgentSessionWindow(sessionId).catch((err) => {
        console.error("[ag-float] close window failed", err);
      });
      return;
    }
    closeAgentSession(sessionId);
  }

  function handleNewSession() {
    newAgentSession();
    onSessionActivated?.();
  }

  const sessionMenuTargetRef = useRef<{ id: string; title: string } | null>(null);
  const sessionMenuActionsRef = useRef({
    floating: floatingSessionIds,
    running: runningSessionIds,
    select: handleSelectSession,
    close: handleCloseSessionWindow,
    requestDelete: requestDeleteSession,
  });
  sessionMenuActionsRef.current = {
    floating: floatingSessionIds,
    running: runningSessionIds,
    select: handleSelectSession,
    close: handleCloseSessionWindow,
    requestDelete: requestDeleteSession,
  };
  const [sessionMenu, setSessionMenu] = useState<{ x: number; y: number; sessionId: string } | null>(null);

  useEffect(() => {
    const commands: CommandDef[] = [
      {
        id: "ag.session.switch",
        label: "切换到此会话",
        category: "navigation",
        scope: "agent",
        contextMenus: [{ surface: "agent.session", group: "session", order: 10 }],
        run: (ctx) => {
          const sessionId = typeof ctx.sessionId === "string" ? ctx.sessionId : "";
          if (sessionId) sessionMenuActionsRef.current.select(sessionId);
        },
      },
      {
        id: "ag.session.focus_floating",
        label: "聚焦独立浮窗",
        category: "window",
        scope: "agent",
        when: (ctx) => ctx.floating === true,
        contextMenus: [{ surface: "agent.session", group: "session", order: 20 }],
        run: (ctx) => {
          const sessionId = typeof ctx.sessionId === "string" ? ctx.sessionId : "";
          if (sessionId) void focusAgentSessionWindow(sessionId).catch(() => {});
        },
      },
      {
        id: "ag.session.close",
        label: "关闭会话",
        category: "window",
        scope: "agent",
        contextMenus: [{ surface: "agent.session", group: "session", order: 30 }],
        run: (ctx) => {
          const sessionId = typeof ctx.sessionId === "string" ? ctx.sessionId : "";
          if (sessionId) sessionMenuActionsRef.current.close(sessionId);
        },
      },
      {
        id: "ag.session.delete",
        label: "删除会话",
        category: "file",
        scope: "agent",
        danger: true,
        disabled: (ctx) => ctx.running === true,
        contextMenus: [{ surface: "agent.session", group: "danger", order: 10 }],
        run: () => {
          const target = sessionMenuTargetRef.current;
          if (!target) return;
          sessionMenuActionsRef.current.requestDelete(target.id, target.title);
        },
      },
    ];
    return registerCommands(commands);
  }, []);

  const openSessionMenu = (event: ReactMouseEvent<HTMLDivElement>, session: SessionItemMeta) => {
    event.preventDefault();
    event.stopPropagation();
    sessionMenuTargetRef.current = { id: session.id, title: session.title };
    setSessionMenu({ x: event.clientX, y: event.clientY, sessionId: session.id });
  };

  return (
    <div className="agsessions" data-ui-target="agent-sessions-panel">
      <div className="filetree-hd agsessions-hd">
        <span className="label">Agent 会话</span>
        <span className="agsessions-count" aria-label={`${history.length} 个会话`}>
          {history.length}
        </span>
        <button
          type="button"
          className="ghost agsessions-new"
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
      </div>

      {history.length >= 2 && (
        <div className="agsessions-search">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7.2" cy="7.2" r="4.6" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M10.8 10.8L13.8 13.8"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="检索会话标题…"
            aria-label="检索历史会话"
          />
        </div>
      )}

      {deleteError && (
        <div className="agtabs-confirm is-error" role="alert">
          <span>{deleteError}</span>
          <button
            type="button"
            className="agtab-x"
            aria-label="关闭提示"
            onClick={() => setDeleteError(null)}
          >
            ×
          </button>
        </div>
      )}

      <div className="agsessions-list" role="list" aria-label="Agent 会话列表">
        {history.length === 0 ? (
          <div className="agsessions-empty">
            <p className="muted">暂无对话</p>
            <button
              type="button"
              className="agsessions-empty-btn"
              onClick={handleNewSession}
            >
              新建对话
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="agsessions-empty-msg">未匹配到包含「{query}」的会话</p>
        ) : (
          filtered.map((s) => {
            const isFloating = floatingSessionIds.includes(s.id);
            const isDocked = s.id === dockedSessionId && !isFloating;
            const isWindowOpen = isDocked || isFloating;
            const isRunning = runningSessionIds.includes(s.id);
            const relTime = formatSessionTime(s.createdAt);

            return (
              <Fragment key={s.id}>
                <div
                  role="listitem"
                  className={`agsessions-item${isDocked ? " is-docked" : ""}${isFloating ? " is-floating" : ""}`}
                  onContextMenu={(event) => openSessionMenu(event, s)}
                  draggable
                  onDragStart={(e) => {
                    const liveSession = agStore
                      .getSnapshot()
                      .sessions.find((candidate) => candidate.id === s.id);
                    startReferenceDrag(e.dataTransfer, {
                      kind: "session",
                      sessionId: s.id,
                      title: s.title,
                      messages: (liveSession?.messages ?? [])
                        .filter((m) => !m.error && m.content.trim())
                        .map((m) => ({ role: m.role, content: m.content })),
                    });
                  }}
                >
                  <button
                    type="button"
                    className="agsessions-main"
                    onClick={() => handleSelectSession(s.id)}
                  >
                    <div className="agsessions-top">
                      <span className="agsessions-title" title={s.title}>
                        {s.title}
                      </span>
                      <span className="agsessions-badges">
                        {isRunning && (
                          <span className="agsessions-badge is-running">运行中</span>
                        )}
                        {isFloating && (
                          <span className="agsessions-badge is-floating">悬浮中</span>
                        )}
                        {isDocked && (
                          <span className="agsessions-badge is-open">打开中</span>
                        )}
                      </span>
                    </div>
                    <div className="agsessions-meta">
                      {relTime && <span>{relTime}</span>}
                      {s.messageCount > 0 && (
                        <span>
                          {relTime ? ` · ${s.messageCount} 条消息` : `${s.messageCount} 条消息`}
                        </span>
                      )}
                    </div>
                  </button>
                  <div className="agsessions-ops">
                    {s.parentSessionId && (
                      <button
                        type="button"
                        className="agtab-branch"
                        aria-label="分支来源"
                        title="来自原会话 · 点击跳回"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectSession(s.parentSessionId as string);
                        }}
                      >
                        分支
                      </button>
                    )}
                    {isWindowOpen && (
                      <button
                        type="button"
                        className="agsessions-op"
                        aria-label={`关闭会话 ${s.title}`}
                        title={isFloating ? "关闭悬浮窗口" : "关闭会话窗口"}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseSessionWindow(s.id);
                        }}
                      >
                        ×
                      </button>
                    )}
                    <button
                      type="button"
                      className="agsessions-op is-danger"
                      aria-label={`删除会话 ${s.title}`}
                      title="删除会话"
                      disabled={Boolean(deletingSessionId) || isRunning}
                      onClick={(e) => {
                        e.stopPropagation();
                        requestDeleteSession(s.id, s.title);
                      }}
                    >
                      {deletingSessionId === s.id ? (
                        <span className="agsessions-op-busy">…</span>
                      ) : (
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <path
                            d="M3 4.5h10M6.2 4.5V3.2c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.1c0 .5.4.9.9.9h4c.5 0 .9-.4.9-.9l.6-8.1"
                            stroke="currentColor"
                            strokeWidth="1.35"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>
                {confirmDelete?.id === s.id && (
                  <div
                    className="agtabs-confirm agtabs-confirm-inline"
                    role="alertdialog"
                    aria-label="确认删除会话"
                  >
                    <p className="agtabs-confirm-msg">
                      确认删除会话“{confirmDelete.title}”？该操作会删除此会话已持久化的聊天记录，待裁决修改不会被删除。
                    </p>
                    <div className="agtabs-confirm-actions">
                      <button
                        type="button"
                        className="agtabs-confirm-danger"
                        onClick={() => void executeDeleteSession(confirmDelete.id)}
                      >
                        确认删除
                      </button>
                      <button type="button" onClick={() => setConfirmDelete(null)}>
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </Fragment>
            );
          })
        )}
      </div>

      <p className="muted agsessions-note">
        点击任意会话在右侧打开，悬浮窗口可并行保持独立运行
      </p>
      {sessionMenu && (
        <SurfaceContextMenu
          surface="agent.session"
          context={{
            sessionId: sessionMenu.sessionId,
            floating: floatingSessionIds.includes(sessionMenu.sessionId),
            running: runningSessionIds.includes(sessionMenu.sessionId),
            title: sessionMenuTargetRef.current?.title ?? "",
          }}
          x={sessionMenu.x}
          y={sessionMenu.y}
          onClose={() => setSessionMenu(null)}
          ariaLabel="会话操作"
        />
      )}
    </div>
  );
}
