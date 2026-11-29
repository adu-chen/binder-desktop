import { useEffect, useState, type KeyboardEvent } from "react";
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
  focusedCommentId?: string | null;
  onDirty?: () => void;
  onClose: () => void;
}

interface SelectionAnchor {
  from: number;
  to: number;
  quote: string;
  blockPreview: string;
  blockId: string | null;
}

function readSelectionAnchor(editor: Editor | null): SelectionAnchor {
  if (!editor?.state?.selection) {
    return { from: 0, to: 0, quote: "", blockPreview: "", blockId: null };
  }
  const { from, to } = editor.state.selection;
  const quote = from < to
    ? editor.state.doc.textBetween(from, to, " ").trim().slice(0, 80)
    : "";
  let blockId: string | null = null;
  let blockPreview = "";
  const $from = editor.state.selection.$from;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const node = $from.node(d);
    if (!blockPreview && node.isTextblock) {
      blockPreview = node.textContent.trim().slice(0, 60);
    }
    const id = node.attrs?.blockId;
    if (!blockId && typeof id === "string" && id.trim()) {
      blockId = id;
    }
  }
  return { from, to, quote, blockPreview, blockId };
}

function jumpToQuoteInEditor(editor: Editor, quote: string): boolean {
  const needle = quote.trim();
  if (!needle || !editor.state?.doc) return false;
  let found: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found) return false;
    if (node.isTextblock) {
      const text = node.textContent;
      const idx = text.indexOf(needle);
      if (idx >= 0) {
        const start = pos + 1 + idx;
        found = { from: start, to: Math.min(pos + node.nodeSize - 1, start + needle.length) };
        return false;
      }
    }
    return true;
  });
  if (!found) return false;
  const match = found as { from: number; to: number };
  editor.chain().focus().setTextSelection(match).scrollIntoView().run();
  try {
    const domInfo = editor.view.domAtPos(match.from);
    const el = domInfo.node instanceof Element ? domInfo.node : domInfo.node.parentElement;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  } catch {
    // ignore DOM scroll fallback errors in jsdom
  }
  return true;
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-114, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-114
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=relPathAndActiveEditorSelection | out=documentCommentsListAndBlockNavigation | does_not=write_disk_directly
 */
export function CommentsPanel({ relPath, editor, focusedCommentId, onDirty, onClose }: CommentsPanelProps) {
  const [comments, setComments] = useState<DocxV2CommentItem[]>(() => getDocxV2Comments(relPath));
  const [draftText, setDraftText] = useState("");
  const [filter, setFilter] = useState<"all" | "open">("all");
  const [anchor, setAnchor] = useState<SelectionAnchor>(() => readSelectionAnchor(editor));

  useEffect(() => {
    setComments(getDocxV2Comments(relPath));
  }, [relPath, focusedCommentId]);

  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      const next = readSelectionAnchor(editor);
      if (next.quote || next.blockPreview || next.blockId) {
        setAnchor(next);
      }
    };
    sync();
    editor.on("selectionUpdate", sync);
    return () => {
      editor.off("selectionUpdate", sync);
    };
  }, [editor]);

  const visibleComments = filter === "open"
    ? comments.filter((c) => !c.resolved)
    : comments;

  const handleAdd = () => {
    const text = draftText.trim();
    if (!text) return;
    const live = readSelectionAnchor(editor);
    const effective = (live.quote || live.blockPreview || live.blockId) ? live : anchor;
    const carrierQuote = effective.quote || effective.blockPreview;
    const nextId = `cmt_${Date.now()}_${comments.length + 1}`;
    // 为选区文字添加批注浅琥珀标记并写入 commentIds，使点击该高亮块可直接定位此批注
    if (editor && effective.from < effective.to && effective.to <= editor.state.doc.content.size) {
      try {
        editor
          .chain()
          .setTextSelection({ from: effective.from, to: effective.to })
          .setHighlight({ color: "#FEF3C7", commentIds: nextId } as { color: string })
          .run();
      } catch {
        // 兼容无 highlight 扩展的精简测试编辑器
      }
    }
    const nextItem: DocxV2CommentItem = {
      id: nextId,
      author: "审阅者",
      text,
      quote: carrierQuote,
      blockId: effective.blockId,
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
    let jumped = false;
    if (editor && item.quote) {
      jumped = jumpToQuoteInEditor(editor, item.quote);
    }
    if (!jumped && item.blockId) {
      locateBlock(item.blockId);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const anchorLabel = anchor.quote
    ? `批注载体（选区）：“${anchor.quote}”`
    : anchor.blockPreview
      ? `批注载体（当前段）：“${anchor.blockPreview}”`
      : "请先在正文中选中文字或定位段落";

  return (
    <section
      className="ed-comments-panel ed-rb-panel-strip"
      role="region"
      aria-label="文档批注面板"
      data-testid="ed-comments-panel"
      onKeyDown={onKeyDown}
    >
      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <div className="ed-comments-filter-stack">
            <strong className="ed-comments-count">批注 ({comments.length})</strong>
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
            </div>
          </div>
        </div>
        <div className="ed-rb-group-label">筛选</div>
      </div>

      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <div className="ed-comments-compose">
            <div className="ed-comments-anchor" title={anchorLabel}>
              {anchorLabel}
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
              <button type="button" className="ed-notes-btn is-primary" onClick={handleAdd} disabled={!draftText.trim()}>
                添加批注
              </button>
            </div>
          </div>
        </div>
        <div className="ed-rb-group-label">新建批注</div>
      </div>

      <div className="ed-rb-group ed-rb-panel-grow">
        <div className="ed-rb-group-body">
          <div className="ed-comments-list">
            {visibleComments.length === 0 ? (
              <div className="ed-notes-empty">暂无批注，可在左侧针对选中文字或段落添加。</div>
            ) : (
              visibleComments.map((item) => (
                <div
                  key={item.id}
                  className={`ed-comment-card${item.resolved ? " is-resolved" : ""}${focusedCommentId && String(item.id) === String(focusedCommentId) ? " is-focused" : ""}`}
                  data-testid={`ed-comment-${item.id}`}
                >
                  <div className="ed-comment-meta">
                    <span>{item.author} · {item.createdAt}</span>
                    <div className="ed-comment-actions">
                      {(item.blockId || item.quote) && (
                        <button type="button" onClick={() => handleJump(item)}>
                          定位
                        </button>
                      )}
                      <button type="button" onClick={() => handleToggleResolve(item)}>
                        {item.resolved ? "重开" : "已解决"}
                      </button>
                      <button type="button" className="is-danger" onClick={() => handleDelete(item.id)}>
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
        </div>
        <div className="ed-rb-group-label">批注列表</div>
      </div>

      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <button type="button" className="ed-notes-close" onClick={onClose} aria-label="关闭批注面板">
            关闭
          </button>
        </div>
        <div className="ed-rb-group-label">关闭</div>
      </div>
    </section>
  );
}
