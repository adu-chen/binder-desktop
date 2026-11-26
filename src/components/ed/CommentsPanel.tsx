import { useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import {
  deleteDocxV2Comment,
  getDocxV2Comments,
  upsertDocxV2Comment,
  type DocxV2CommentItem,
} from "../../docxEngine/v2SessionStore";
import { locateBlock } from "../../services/edLocate";

export interface CommentsPanelProps {
  relPath: string;
  editor: Editor | null;
  onDirty?: () => void;
  onClose: () => void;
}

function readSelectionAnchor(editor: Editor | null): { quote: string; blockId: string | null } {
  if (!editor) return { quote: "", blockId: null };
  const { from, to } = editor.state.selection;
  const quote = from < to
    ? editor.state.doc.textBetween(from, to, " ").trim().slice(0, 80)
    : "";
  let blockId: string | null = null;
  const $from = editor.state.selection.$from;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const id = $from.node(d).attrs?.blockId;
    if (typeof id === "string" && id.trim()) {
      blockId = id;
      break;
    }
  }
  return { quote, blockId };
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-114, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-114
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=relPathAndActiveEditorSelection | out=documentCommentsListAndBlockNavigation | does_not=write_disk_directly
 */
export function CommentsPanel({ relPath, editor, onDirty, onClose }: CommentsPanelProps) {
  const [comments, setComments] = useState<DocxV2CommentItem[]>(() => getDocxV2Comments(relPath));
  const [draftText, setDraftText] = useState("");
  const [filter, setFilter] = useState<"all" | "open">("all");

  const visibleComments = filter === "open"
    ? comments.filter((c) => !c.resolved)
    : comments;

  const handleAdd = () => {
    const text = draftText.trim();
    if (!text) return;
    const { quote, blockId } = readSelectionAnchor(editor);
    const nextItem: DocxV2CommentItem = {
      id: `cmt_${Date.now()}_${comments.length + 1}`,
      author: "审阅者",
      text,
      quote,
      blockId,
      resolved: false,
      createdAt: new Date().toISOString().slice(0, 16).replace("T", " "),
    };
    const next = upsertDocxV2Comment(relPath, nextItem);
    setComments(next);
    setDraftText("");
    onDirty?.();
  };

  const handleToggleResolve = (item: DocxV2CommentItem) => {
    const next = upsertDocxV2Comment(relPath, { ...item, resolved: !item.resolved });
    setComments(next);
    onDirty?.();
  };

  const handleDelete = (id: string) => {
    const next = deleteDocxV2Comment(relPath, id);
    setComments(next);
    onDirty?.();
  };

  const handleJump = (item: DocxV2CommentItem) => {
    if (item.blockId) {
      locateBlock(item.blockId);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <section
      className="ed-comments-panel"
      role="region"
      aria-label="文档批注面板"
      data-testid="ed-comments-panel"
      onKeyDown={onKeyDown}
    >
      <div className="ed-comments-head">
        <strong>批注 ({comments.length})</strong>
        <div className="ed-comments-filters">
          <button
            type="button"
            className={filter === "all" ? "active" : ""}
            onClick={() => setFilter("all")}
          >
            全部
          </button>
          <button
            type="button"
            className={filter === "open" ? "active" : ""}
            onClick={() => setFilter("open")}
          >
            未解决 ({comments.filter((c) => !c.resolved).length})
          </button>
          <button type="button" onClick={onClose} aria-label="关闭批注面板">
            关闭
          </button>
        </div>
      </div>

      <div className="ed-comments-add">
        <input
          type="text"
          className="ed-notes-input"
          aria-label="新增批注内容"
          placeholder="针对当前选区或段落输入批注…"
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
        />
        <button type="button" onClick={handleAdd} disabled={!draftText.trim()}>
          添加批注
        </button>
      </div>

      <div className="ed-comments-list">
        {visibleComments.length === 0 ? (
          <div className="ed-notes-empty">暂无批注，可在上方针对选中文字或当前段落添加批注。</div>
        ) : (
          visibleComments.map((item) => (
            <div
              key={item.id}
              className={`ed-comment-card${item.resolved ? " is-resolved" : ""}`}
              data-testid={`ed-comment-${item.id}`}
            >
              <div className="ed-comment-meta">
                <span>{item.author} · {item.createdAt}</span>
                <div className="ed-comment-actions">
                  {item.blockId && (
                    <button type="button" onClick={() => handleJump(item)}>
                      定位
                    </button>
                  )}
                  <button type="button" onClick={() => handleToggleResolve(item)}>
                    {item.resolved ? "重开" : "已解决"}
                  </button>
                  <button type="button" onClick={() => handleDelete(item.id)}>
                    删除
                  </button>
                </div>
              </div>
              {item.quote && <blockquote className="ed-comment-quote">“{item.quote}”</blockquote>}
              <div className="ed-comment-body">{item.text}</div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
