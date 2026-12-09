import {
  EDIT_QUEUE_MAX,
  buildEditQueuePrompt,
  clearEditQueue,
  focusQueueAnchor,
  liveEditQueueItems,
  removeEditQueueItem,
  resolveEditQueue,
  truncateExcerpt,
  updateEditQueueInstruction,
  useEditQueue,
} from "../../services/edEditQueue";
import { getActiveEditor } from "../../services/edLocate";
import { useEdStore } from "../../store/edStore";

interface EditQueueBarProps {
  disabled: boolean;
  onSubmitBatch: (prompt: string) => boolean;
}

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-025
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=EditQueueBarProps | out=EditQueueBarSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function EditQueueBar({ disabled, onSubmitBatch }: EditQueueBarProps) {
  const { openPath: docPath } = useEdStore();
  const items = useEditQueue(docPath);
  if (!docPath || items.length === 0) return null;

  const editor = getActiveEditor();
  const resolved = editor ? resolveEditQueue(editor, items) : items.map((item) => ({ item, target: null }));
  const live = liveEditQueueItems(resolved);

  const handleSubmit = () => {
    if (disabled || live.length === 0) return;
    const prompt = buildEditQueuePrompt(live, docPath);
    if (onSubmitBatch(prompt)) {
      clearEditQueue(editor, docPath);
    }
  };

  return (
    <div className="edit-queue-bar" aria-label="排队修改列表">
      <div className="edit-queue-header">
        <span className="edit-queue-title">
          排队修改 ({items.length}/{EDIT_QUEUE_MAX})
        </span>
        <div className="edit-queue-actions">
          <button
            type="button"
            className="edit-queue-btn-clear"
            onClick={() => clearEditQueue(editor, docPath)}
            disabled={disabled}
          >
            清空
          </button>
          <button
            type="button"
            className="edit-queue-btn-submit"
            onClick={handleSubmit}
            disabled={disabled || live.length === 0}
          >
            一次提交 ({live.length})
          </button>
        </div>
      </div>
      <div className="edit-queue-list">
        {resolved.map(({ item, target }) => (
          <div
            key={item.qid}
            className={`edit-queue-item${target ? "" : " is-stale"}`}
          >
            <div className="edit-queue-item-head">
              <button
                type="button"
                className="edit-queue-jump"
                disabled={!target || !editor}
                onClick={() => {
                  if (editor) focusQueueAnchor(editor, item.qid);
                }}
                title={target ? "定位到文档中的该选区" : "目标选区已被删除"}
              >
                {target
                  ? truncateExcerpt(target.excerpt, 36)
                  : `已删除：${truncateExcerpt(item.capturedText, 28)}`}
              </button>
              <button
                type="button"
                className="edit-queue-remove"
                aria-label="移除该条排队修改"
                onClick={() => removeEditQueueItem(editor, docPath, item.qid)}
              >
                ×
              </button>
            </div>
            <input
              type="text"
              className="edit-queue-input"
              value={item.instruction}
              placeholder="输入对这处选区的修改要求（回车直接保留，点上方一次提交）"
              onChange={(e) => updateEditQueueInstruction(docPath, item.qid, e.target.value)}
              disabled={disabled || !target}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
