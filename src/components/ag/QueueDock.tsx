import { memo, useRef, useState } from "react";
import { agStore, selectSessionTurnState, shallowEqual, useAgStoreSelector, type QueuedPromptItem } from "../../store/agStore";
import { startTurn, steerActiveTurn } from "../../services/agService";
import { selectBoundSession, useAgentWindowMode, useBoundSessionIdOverride } from "./AgentSessionContext";
import { dispatchFloatAction } from "../../services/agentFloatBridge";

const EMPTY_QUEUE: QueuedPromptItem[] = [];

/**
 * 轻量待发队列坞（next-turn Followup，上限 3 条）：
 * 允许用户在 Agent 运行中预先排入后续修改要求，支持行内编辑、删除，以及任意行立即补充/发送。
 * 运行中行按钮为「补充」（不打断当前回合）；停止或空态后行按钮为「发送」（正常新回合）。
 * 不展示自动发送/停止后手动发送等提示；禁止状态下按钮不可点击，仅通过 title 表达原因。
 */
export const QueueDock = memo(function QueueDock() {
  const boundSessionId = useBoundSessionIdOverride();
  const isFloating = useAgentWindowMode() === "floating";
  const { sessionId, items, sendingInThisSession, blockedByDecision } = useAgStoreSelector((state) => {
    const session = selectBoundSession(state, boundSessionId);
    const turnState = selectSessionTurnState(state, session.id);
    return {
      sessionId: turnState.sessionId,
      items: session.queuedPrompts ?? EMPTY_QUEUE,
      sendingInThisSession: turnState.sendingInThisSession,
      blockedByDecision: turnState.blockedByDecision,
    };
  }, shallowEqual);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [deliveringIds, setDeliveringIds] = useState<Set<string>>(new Set());
  const deliveringRef = useRef(new Set<string>());

  if (items.length === 0) return null;

  const beginEdit = (item: QueuedPromptItem) => {
    setEditingId(item.id);
    setEditText(item.prompt);
  };

  const commitEdit = (itemId: string) => {
    if (editText.trim()) {
      if (isFloating) {
        void dispatchFloatAction({ type: "updateQueuedPrompt", sessionId, itemId, prompt: editText });
      } else {
        agStore.updateQueuedPrompt(sessionId, itemId, editText);
      }
    }
    setEditingId(null);
    setEditText("");
  };

  const removeItem = (itemId: string) => {
    if (isFloating) {
      void dispatchFloatAction({ type: "removeQueuedPrompt", sessionId, itemId });
    } else {
      agStore.removeQueuedPrompt(sessionId, itemId);
    }
  };

  const deliver = async (item: QueuedPromptItem) => {
    const liveTurn = selectSessionTurnState(agStore.getSnapshot(), sessionId);
    if (liveTurn.blockedByDecision || deliveringRef.current.has(item.id)) return;
    deliveringRef.current.add(item.id);
    setDeliveringIds((prev) => new Set(prev).add(item.id));
    try {
      if (liveTurn.sendingInThisSession) {
        // 运行中仅允许向当前会话的活跃回合补充；成功才移除，失败保留队列项。
        const accepted = isFloating
          ? await dispatchFloatAction<boolean>({
              type: "steerTurn",
              sessionId,
              prompt: item.prompt,
              references: item.references,
            })
          : await steerActiveTurn(item.prompt, item.references, sessionId);
        if (accepted) {
          removeItem(item.id);
        }
        return;
      }
      // 停止/空闲态：先移出队列再派发，防止 startTurn 结束时 done 自动出队重复执行同一项；
      // 仅在 startTurn 抛错/拒绝时回插队首避免丢消息。
      removeItem(item.id);
      try {
        if (isFloating) {
          await dispatchFloatAction({
            type: "startTurn",
            sessionId,
            prompt: item.prompt,
            opts: {
              targetSessionId: sessionId,
              references: item.references,
              displayParts: item.displayParts,
            },
          });
        } else {
          await Promise.resolve(startTurn(item.prompt, {
            targetSessionId: sessionId,
            references: item.references,
            displayParts: item.displayParts,
          }));
        }
      } catch (error) {
        if (!isFloating) agStore.prependQueuedPrompt(sessionId, item);
        console.error("[ag-queue] manual dispatch failed", error);
      }
    } finally {
      deliveringRef.current.delete(item.id);
      setDeliveringIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  return (
    <div className="queuedock" role="region" aria-label="待发送队列">
      {items.length > 1 && (
        <div className="queuedock-header">
          <span>待发队列 · {items.length} 条</span>
        </div>
      )}
      <div className="queuedock-list">
        {items.map((item, idx) => (
          <div key={item.id} className="queuedock-item">
            <span className="queuedock-idx">{items.length > 1 ? `${idx + 1}.` : "排队"}</span>
            {editingId === item.id ? (
              <input
                type="text"
                className="queuedock-edit"
                aria-label="编辑待发内容"
                autoFocus
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitEdit(item.id);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingId(null);
                  }
                }}
                onBlur={() => commitEdit(item.id)}
              />
            ) : (
              <span className="queuedock-text" title={item.prompt}>
                {item.prompt}
              </span>
            )}
            <div className="queuedock-ops">
              {editingId !== item.id && (
                <button
                  type="button"
                  className="queuedock-btn queuedock-edit"
                  title="编辑"
                  aria-label="编辑"
                  onClick={() => beginEdit(item)}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                className="queuedock-btn queuedock-send"
                title={
                  blockedByDecision
                    ? "存在待决策项，暂不可操作"
                    : sendingInThisSession
                      ? "补充到当前回合"
                      : "发送"
                }
                aria-label={sendingInThisSession ? "补充" : "发送"}
                disabled={blockedByDecision || deliveringIds.has(item.id)}
                onClick={() => void deliver(item)}
              >
                {sendingInThisSession ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 14 4 9l5-5" />
                    <path d="M4 9h9a7 7 0 0 1 7 7v3" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 19V5" />
                    <path d="m5 12 7-7 7 7" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className="queuedock-btn queuedock-del"
                aria-label="移除队列项"
                title="移除"
                onClick={() => removeItem(item.id)}
              >
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});
