import { Fragment, lazy, Suspense, useEffect, useRef, useState } from "react";
import { agStore, useAgStoreSelector } from "../../store/agStore";
import { MessageList } from "./MessageList";
import { TaskRunDock } from "./TaskRunDock";
import { Composer } from "./Composer";
import { DecisionBar } from "./DecisionBar";
import { QueueDock } from "./QueueDock";
import { DiffAllActionsBar } from "../de/DiffAllActionsBar";
import { startReferenceDrag } from "../../services/referenceDrag";
import { closeAgentSession, deleteAgentSession, newAgentSession, switchAgentSession } from "../../services/agService";

interface SessionTabMeta {
  id: string;
  title: string;
  archived: boolean;
  placeholder?: boolean;
  createdAt: number;
}

interface AgentPanelSlice {
  tabs: SessionTabMeta[];
  activeSessionId: string;
  sending: boolean;
}

function samePanelSlice(a: AgentPanelSlice, b: AgentPanelSlice): boolean {
  if (a.activeSessionId !== b.activeSessionId || a.sending !== b.sending) return false;
  if (a.tabs.length !== b.tabs.length) return false;
  for (let i = 0; i < a.tabs.length; i += 1) {
    const x = a.tabs[i];
    const y = b.tabs[i];
    if (
      x.id !== y.id
      || x.title !== y.title
      || x.archived !== y.archived
      || x.placeholder !== y.placeholder
      || x.createdAt !== y.createdAt
    ) {
      return false;
    }
  }
  return true;
}

// 开发验证入口默认隐藏；仅显式设置 VITE_ENABLE_AGENT_VERIFICATION=1 时在 dev 构建中恢复。
const VERIFICATION_ENTRY_ENABLED =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_AGENT_VERIFICATION === "1";
const VerificationPanel = VERIFICATION_ENTRY_ENABLED
  ? lazy(() => import("./AgentVerificationPanel").then((m) => ({ default: m.AgentVerificationPanel })))
  : null;

/**
 * 代理编辑面板 AgentPanel（A-SYS-C-T-02 §3 · PI-FE-06 / PI-AG-UI-01）。
 * 顶部=多会话标签栏（新建/关闭/历史重开，运行期内存态，持久化随 BR-AG-PERSIST-001 接线批）；
 * 中部=消息流（DiffCard 嵌入对应回合消息内）；输入框上方=批量裁决条（无待裁决自隐藏）；底部=Composer。
 * 编辑/代理构建模式切换已移入 Composer 框内（原顶部切换移除，逻辑同源 agStore session.mode）。
 * AI 调用前经订阅门禁硬门（X-SEQ-001，后端 ensure_gate_passed）；客户端不持密钥（X-FORBID-001）。
 */
export function AgentPanel() {
  const { tabs: sessions, activeSessionId, sending } = useAgStoreSelector<AgentPanelSlice>(
    (state) => ({
      tabs: state.sessions.map((s) => ({
        id: s.id,
        title: s.title,
        archived: s.archived,
        placeholder: s.placeholder,
        createdAt: s.createdAt,
      })),
      activeSessionId: state.activeSessionId,
      sending: state.sending,
    }),
    samePanelSlice,
  );
  const [histOpen, setHistOpen] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const open = sessions.filter((s) => !s.archived && !s.placeholder);
  const history = sessions.filter((s) => !s.placeholder).sort((a, b) => b.createdAt - a.createdAt);
  const showEmpty = open.length === 0;

  useEffect(() => {
    if (!histOpen) {
      setConfirmDelete(null);
      return;
    }
    function handleDocumentMouseDown(event: MouseEvent) {
      const target = event.target;
      if (target instanceof Node && historyMenuRef.current?.contains(target)) return;
      setHistOpen(false);
    }
    document.addEventListener("mousedown", handleDocumentMouseDown);
    return () => document.removeEventListener("mousedown", handleDocumentMouseDown);
  }, [histOpen]);

  async function executeDeleteSession(sessionId: string) {
    if (deletingSessionId || sending) return;
    setDeletingSessionId(sessionId);
    setDeleteError(null);
    setConfirmDelete(null);
    try {
      await deleteAgentSession(sessionId);
    } catch (e) {
      console.error(`ag.delete_session failed ${JSON.stringify(e)}`);
      setDeleteError("删除代理编辑会话失败，请稍后重试。");
    } finally {
      setDeletingSessionId(null);
    }
  }

  function requestDeleteSession(sessionId: string, title: string) {
    if (deletingSessionId || sending) return;
    setDeleteError(null);
    setConfirmDelete({ id: sessionId, title });
  }

  return (
    <div className="chatpanel">
      {VerificationPanel && <Suspense fallback={null}><VerificationPanel /></Suspense>}
      <div className="agtabs" data-tauri-drag-region>
        <div className="agtabs-list" role="tablist" data-tauri-drag-region>
          {open.map((s) => (
            <div
              key={s.id}
              role="tab"
              aria-selected={s.id === activeSessionId}
              className={`agtab${s.id === activeSessionId ? " active" : ""}`}
              draggable
              onDragStart={(e) => {
                const liveSession = agStore.getSnapshot().sessions.find((candidate) => candidate.id === s.id);
                startReferenceDrag(e.dataTransfer, {
                  kind: "session",
                  sessionId: s.id,
                  title: s.title,
                  messages: (liveSession?.messages ?? [])
                    .filter((m) => !m.error && m.content.trim())
                    .map((m) => ({ role: m.role, content: m.content })),
                });
              }}
              onClick={() => switchAgentSession(s.id)}
              title={s.title}
            >
              <span className="agtab-title">{s.title}</span>
              <button
                className="agtab-x"
                aria-label="关闭会话"
                onClick={(e) => {
                  e.stopPropagation();
                  closeAgentSession(s.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="agtabs-ops">
          <button className="agtabs-op" title="新建对话" onClick={() => newAgentSession()}>
            ＋
          </button>
          <div className="agtabs-hist-wrap" ref={historyMenuRef}>
            <button
              className={`agtabs-op${histOpen ? " active" : ""}`}
              title="历史会话"
              onClick={() => setHistOpen((v) => !v)}
            >
              🕘
            </button>
            {histOpen && (
              <div className="agtabs-history">
                {history.length === 0 && <p className="muted agtabs-history-note">暂无历史对话</p>}
                {history.map((s) => (
                  <Fragment key={s.id}>
                    <div className="agtabs-history-item">
                      <button
                        type="button"
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "var(--sp-2)",
                          flex: 1,
                          minWidth: 0,
                          border: "none",
                          background: "transparent",
                          color: "inherit",
                          textAlign: "left",
                          padding: 0,
                          cursor: "pointer",
                        }}
                        onClick={() => {
                          switchAgentSession(s.id);
                          setHistOpen(false);
                        }}
                      >
                        <span className="agtabs-history-title">{s.title}</span>
                        <span className="label">
                          {s.id === activeSessionId ? "当前" : s.archived ? "已关闭" : "打开中"}
                        </span>
                      </button>
                      <button
                        className="agtab-x"
                        aria-label={`删除会话 ${s.title}`}
                        disabled={Boolean(deletingSessionId) || sending}
                        onClick={(e) => {
                          e.stopPropagation();
                          requestDeleteSession(s.id, s.title);
                        }}
                      >
                        {deletingSessionId === s.id ? "..." : "×"}
                      </button>
                    </div>
                    {confirmDelete?.id === s.id && (
                      <div className="agtabs-confirm agtabs-confirm-inline" role="alertdialog" aria-label="确认删除会话">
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
                ))}
                {deleteError && (
                  <div className="agtabs-confirm is-error" role="alert">
                    <span>{deleteError}</span>
                    <button type="button" className="agtab-x" aria-label="关闭提示" onClick={() => setDeleteError(null)}>
                      ×
                    </button>
                  </div>
                )}
                <p className="muted agtabs-history-note">
                  历史保存在当前工作区，点击未打开标签即可加载
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
      {!histOpen && deleteError && (
        <div className="agtabs-confirm is-error" role="alert">
          <span>{deleteError}</span>
          <button type="button" className="agtab-x" aria-label="关闭提示" onClick={() => setDeleteError(null)}>
            ×
          </button>
        </div>
      )}

      {showEmpty ? (
        <div className="agent-empty-state" role="status">
          <div className="agent-empty-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <h2>还没有对话</h2>
          <p className="muted">直接输入内容发送，或新建对话、从历史会话继续。</p>
          <div className="agent-empty-actions">
            <button type="button" className="agent-empty-primary" onClick={() => newAgentSession()}>
              新建对话
            </button>
            <button type="button" onClick={() => setHistOpen(true)}>
              历史会话
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* B 原型：任务编排坞常驻在标签栏下方，绑定当前会话最新 TaskRun（无任务时自隐藏）。 */}
          <TaskRunDock />
          <div className="chatpanel-scroll">
            <MessageList />
          </div>

          {/* AG-1.0-DECISION-CARD-01：任务级裁决独立固定区（Composer 上方，待裁决时呈现）。 */}
          <DecisionBar />

          {/* diffedit 批量裁决条（PI-AG-UI-01 需求3）：仅在有待裁决/应用中呈现，组件内自隐藏。 */}
          <DiffAllActionsBar />
        </>
      )}

      <QueueDock />
      <Composer />
    </div>
  );
}
