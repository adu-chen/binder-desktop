import { memo, useState } from "react";
import { activeSession, agStore, shallowEqual, useAgStoreSelector, type QueuedPromptItem } from "../../store/agStore";
import { steerActiveTurn } from "../../services/agService";

const EMPTY_QUEUE: QueuedPromptItem[] = [];

/**
 * 轻量待发队列坞（next-turn Followup，上限 3 条）：
 * 允许用户在 Agent 运行中预先排入后续修改要求，支持行内编辑、删除或一键转为「补充纠偏」。
 */
export const QueueDock = memo(function QueueDock() {
  const { sessionId, items, sending } = useAgStoreSelector((state) => {
    const session = activeSession(state);
    return {
      sessionId: session.id,
      items: session.queuedPrompts ?? EMPTY_QUEUE,
      sending: state.sending,
    };
  }, shallowEqual);

  const [expanded, setExpanded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  if (items.length === 0) return null;

  const showAll = items.length === 1 || expanded;

  const beginEdit = (item: QueuedPromptItem) => {
    setEditingId(item.id);
    setEditText(item.prompt);
  };

  const commitEdit = (itemId: string) => {
    if (editText.trim()) {
      agStore.updateQueuedPrompt(sessionId, itemId, editText);
    }
    setEditingId(null);
    setEditText("");
  };

  const promoteToSteer = async (item: QueuedPromptItem) => {
    if (!sending) return;
    const accepted = await steerActiveTurn(item.prompt);
    if (accepted) {
      agStore.removeQueuedPrompt(sessionId, item.id);
    }
  };

  return (
    <div className="queuedock" role="region" aria-label="待发送队列">
      {items.length > 1 && (
        <button
          type="button"
          className="queuedock-header"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{expanded ? "▾" : "▸"} 待发送队列 · {items.length} 条</span>
          <span className="queuedock-hint">当前回合完成后自动顺序执行</span>
        </button>
      )}
      {showAll && (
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
                    className="queuedock-btn"
                    title="编辑"
                    onClick={() => beginEdit(item)}
                  >
                    编辑
                  </button>
                )}
                {sending && (
                  <button
                    type="button"
                    className="queuedock-btn"
                    title="不等待结束，立即作为补充纠偏注入当前回合"
                    onClick={() => void promoteToSteer(item)}
                  >
                    转纠偏
                  </button>
                )}
                <button
                  type="button"
                  className="queuedock-btn queuedock-del"
                  aria-label="移除队列项"
                  title="移除"
                  onClick={() => agStore.removeQueuedPrompt(sessionId, item.id)}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
