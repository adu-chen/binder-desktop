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
import { emitBinderEvent } from "../../services/binderEvents";
import { openExternalUrl } from "../../services/prvService";
import { accountPortalUrl } from "../../services/acctPortal";
import { acctStore } from "../../store/acctStore";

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

/** 三路门禁错误分流：认证失效 / 订阅额度拒绝 / 网络不可达。
 *  后端结构化 `reauthRequired` 优先级高于错误码映射，避免过期会话触发 `AG_GATE_DENIED` 时被误归入配额提示。 */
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

interface SessionTabMeta {
  id: string;
  title: string;
  archived: boolean;
  placeholder?: boolean;
  createdAt: number;
  messageCount: number;
  /** Session Fork 谱系：来源会话 id（null 表示根会话）。 */
  parentSessionId?: string;
}

function formatSessionTime(ts: number): string {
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

interface AgentPanelSlice {
  tabs: SessionTabMeta[];
  activeSessionId: string;
  runningSessionIds: string[];
}

function samePanelSlice(a: AgentPanelSlice, b: AgentPanelSlice): boolean {
  if (a.activeSessionId !== b.activeSessionId) return false;
  if (a.runningSessionIds.length !== b.runningSessionIds.length) return false;
  for (let i = 0; i < a.runningSessionIds.length; i += 1) {
    if (a.runningSessionIds[i] !== b.runningSessionIds[i]) return false;
  }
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
      || x.messageCount !== y.messageCount
      || x.parentSessionId !== y.parentSessionId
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
  const { tabs: sessions, activeSessionId, runningSessionIds } = useAgStoreSelector<AgentPanelSlice>(
    (state) => ({
      tabs: state.sessions.map((s) => ({
        id: s.id,
        title: s.title,
        archived: s.archived,
        placeholder: s.placeholder,
        createdAt: s.createdAt,
        messageCount: s.messages.length,
        parentSessionId: s.parentSessionId,
      })),
      activeSessionId: state.activeSessionId,
      runningSessionIds: Object.keys(state.activeTurns).sort(),
    }),
    samePanelSlice,
  );

  const latestError = useAgStoreSelector(
    (state) => {
      const session = state.sessions.find((candidate) => candidate.id === state.activeSessionId);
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
  const [histOpen, setHistOpen] = useState(false);
  const [histQuery, setHistQuery] = useState("");
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const open = sessions.filter((s) => !s.archived && !s.placeholder);
  const history = sessions.filter((s) => !s.placeholder).sort((a, b) => b.createdAt - a.createdAt);
  const trimmedHistQuery = histQuery.trim().toLowerCase();
  const filteredHistory = trimmedHistQuery
    ? history.filter((s) => s.title.toLowerCase().includes(trimmedHistQuery))
    : history;
  const showEmpty = open.length === 0;

  useEffect(() => {
    if (!histOpen) {
      setConfirmDelete(null);
      setHistQuery("");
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
    if (deletingSessionId || agStore.getSnapshot().activeTurns[sessionId]) return;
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
    if (deletingSessionId || agStore.getSnapshot().activeTurns[sessionId]) return;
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
              {s.parentSessionId && (
                <button
                  type="button"
                  className="agtab-branch"
                  aria-label="分支来源"
                  title="来自原会话 · 点击跳回"
                  onClick={(event) => {
                    event.stopPropagation();
                    switchAgentSession(s.parentSessionId as string);
                  }}
                >
                  分支
                </button>
              )}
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
          <button
            type="button"
            className="agtabs-op"
            title="新建对话"
            aria-label="新建对话"
            onClick={() => newAgentSession()}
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
          <div className="agtabs-hist-wrap" ref={historyMenuRef}>
            <button
              type="button"
              className={`agtabs-op${histOpen ? " active" : ""}`}
              title="历史会话"
              aria-label="历史会话"
              aria-expanded={histOpen}
              onClick={() => setHistOpen((v) => !v)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M2.6 8a5.4 5.4 0 1 0 1.4-3.65L2.5 5.8"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M2.5 3.1v2.7h2.7"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M8 5.1v3.1l2.2 1.3"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            {histOpen && (
              <div className="agtabs-history" role="dialog" aria-label="历史会话">
                <div className="agtabs-history-hd">
                  <span className="agtabs-history-hd-title">历史会话</span>
                  <span className="agtabs-history-hd-count">{history.length}</span>
                </div>
                {history.length >= 2 && (
                  <div className="agtabs-history-search">
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <circle cx="7.2" cy="7.2" r="4.6" stroke="currentColor" strokeWidth="1.5" />
                      <path d="M10.8 10.8L13.8 13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                    <input
                      type="text"
                      value={histQuery}
                      onChange={(e) => setHistQuery(e.target.value)}
                      placeholder="检索会话标题…"
                      aria-label="检索历史会话"
                    />
                  </div>
                )}
                <div className="agtabs-history-list">
                  {history.length === 0 ? (
                    <p className="agtabs-history-empty">暂无历史对话</p>
                  ) : filteredHistory.length === 0 ? (
                    <p className="agtabs-history-empty">未匹配到包含「{histQuery}」的会话</p>
                  ) : (
                    filteredHistory.map((s) => {
                      const isCurrent = s.id === activeSessionId;
                      const statusClass = isCurrent ? "is-current" : s.archived ? "is-archived" : "is-open";
                      const statusLabel = isCurrent ? "当前" : s.archived ? "已关闭" : "打开中";
                      const relTime = formatSessionTime(s.createdAt);
                      return (
                        <Fragment key={s.id}>
                          <div className={`agtabs-history-item${isCurrent ? " is-current" : ""}`}>
                            <button
                              type="button"
                              className="agtabs-history-main"
                              onClick={() => {
                                switchAgentSession(s.id);
                                setHistOpen(false);
                              }}
                            >
                              <div className="agtabs-history-top">
                                <span className="agtabs-history-title" title={s.title}>
                                  {s.title}
                                </span>
                                <span className={`agtabs-history-badge ${statusClass}`}>
                                  {statusLabel}
                                </span>
                              </div>
                              <div className="agtabs-history-meta">
                                {relTime && <span>{relTime}</span>}
                                {s.messageCount > 0 && (
                                  <span>{relTime ? ` · ${s.messageCount} 条消息` : `${s.messageCount} 条消息`}</span>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              className="agtabs-history-del"
                              aria-label={`删除会话 ${s.title}`}
                              title="删除会话"
                              disabled={Boolean(deletingSessionId) || runningSessionIds.includes(s.id)}
                              onClick={(e) => {
                                e.stopPropagation();
                                requestDeleteSession(s.id, s.title);
                              }}
                            >
                              {deletingSessionId === s.id ? (
                                <span className="agtabs-history-del-busy">…</span>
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
                      );
                    })
                  )}
                </div>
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
          {gateNotice && (
            <div className={`agent-gate-banner is-${gateNotice.kind}`} role="alert">
              {gateNotice.kind === "auth" && (
                <>
                  <span>登录已失效，请重新认证后继续使用云端模型。</span>
                  <span className="agent-gate-actions">
                    <button type="button" className="agent-gate-primary" onClick={() => emitBinderEvent("binder:open-settings", { tab: "account" })}>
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
                    <button type="button" onClick={() => emitBinderEvent("binder:open-settings", { tab: "billing" })}>
                      查看订阅与配额
                    </button>
                    <button type="button" onClick={() => void openExternalUrl(accountPortalUrl("billing"))}>
                      前往官网账单中心
                    </button>
                    <button type="button" onClick={() => emitBinderEvent("binder:open-settings", { tab: "models" })}>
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

      <QueueDock />
      <Composer />
    </div>
  );
}
