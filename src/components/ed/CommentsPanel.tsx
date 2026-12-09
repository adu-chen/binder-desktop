import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/core";
import {
  deleteDocxV2Comment,
  getDocxV2Comments,
  subscribeDocxV2Comments,
  upsertDocxV2Comment,
  type DocxV2CommentItem,
  type DocxV2CommentReply,
} from "../../docxEngine/v2SessionStore";
import { locateBlock } from "../../services/edLocate";
import { ToolIcon } from "./editorToolbarIcons";

export interface CommentsPanelProps {
  relPath: string;
  editor: Editor | null;
  focusedCommentId?: string | null;
  composeRequestTick?: number;
  overlay?: boolean;
  onFocusComment?: (commentId: string | null) => void;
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

export interface CommentEditorRange {
  from: number;
  to: number;
  kind: "mark" | "block" | "quote";
}

const DEFAULT_COMMENT_HIGHLIGHT_COLORS = new Set(["#fef3c7", "#fde68a"]);

function nowStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatShortTime(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "";
  const today = nowStamp().slice(0, 10);
  if (clean.startsWith(today)) {
    return clean.slice(11, 16) || "今天";
  }
  const year = today.slice(0, 4);
  if (clean.startsWith(`${year}-`)) {
    return clean.slice(5, 16);
  }
  return clean.slice(0, 16);
}

function authorInitial(author: string): string {
  const clean = author.trim();
  return clean ? clean.slice(0, 1).toUpperCase() : "审";
}

function readSelectionAnchor(editor: Editor | null): SelectionAnchor {
  if (!editor?.state?.selection) {
    return { from: 0, to: 0, quote: "", blockPreview: "", blockId: null };
  }
  const { from, to } = editor.state.selection;
  const quote = from < to
    ? editor.state.doc.textBetween(from, to, " ").trim().slice(0, 120)
    : "";
  let blockId: string | null = null;
  let blockPreview = "";
  const $from = editor.state.selection.$from;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const node = $from.node(d);
    if (!blockPreview && node.isTextblock) {
      blockPreview = node.textContent.trim().slice(0, 80);
    }
    const id = node.attrs?.blockId;
    if (!blockId && typeof id === "string" && id.trim()) {
      blockId = id;
    }
  }
  return { from, to, quote, blockPreview, blockId };
}

function parseCommentIdsAttr(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

/** 精确查找批注在编辑器中的锚点位置：优先 commentIds mark，次选 blockId，末选 quote 文本。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-QUERY-ED-ED-EDIT-454
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=CommentAnchorId | out=CommentRangeOrNull | does_not=own_db_truth
 */
export function findCommentRangeInEditor(
  editor: Editor | null,
  item: Pick<DocxV2CommentItem, "id" | "blockId" | "quote">,
): CommentEditorRange | null {
  if (!editor?.state?.doc) return null;
  const doc = editor.state.doc;
  const hlType = editor.state.schema.marks.highlight;

  if (hlType) {
    let markFrom = -1;
    let markTo = -1;
    doc.descendants((node, pos) => {
      if (!node.isText) return true;
      const hl = hlType.isInSet(node.marks);
      const ids = parseCommentIdsAttr(hl?.attrs?.commentIds);
      if (ids.includes(item.id)) {
        if (markFrom < 0) markFrom = pos;
        markTo = pos + node.nodeSize;
      }
      return false;
    });
    if (markFrom >= 0 && markTo > markFrom) {
      return { from: markFrom, to: markTo, kind: "mark" };
    }
  }

  if (item.blockId) {
    let blockRange: CommentEditorRange | null = null;
    doc.descendants((node, pos) => {
      if (blockRange) return false;
      if (node.attrs?.blockId === item.blockId) {
        const start = node.isTextblock ? pos + 1 : pos;
        const end = node.isTextblock ? pos + node.nodeSize - 1 : pos + node.nodeSize;
        blockRange = { from: start, to: Math.max(start, end), kind: "block" };
        return false;
      }
      return true;
    });
    if (blockRange) return blockRange;
  }

  const needle = item.quote.trim();
  if (needle) {
    let found: CommentEditorRange | null = null;
    doc.descendants((node, pos) => {
      if (found) return false;
      if (node.isTextblock) {
        const idx = node.textContent.indexOf(needle);
        if (idx >= 0) {
          const start = pos + 1 + idx;
          found = {
            from: start,
            to: Math.min(pos + node.nodeSize - 1, start + needle.length),
            kind: "quote",
          };
          return false;
        }
      }
      return true;
    });
    if (found) return found;
  }

  return null;
}

/** 滚动正文到指定批注锚点；可选是否同步选中并聚焦正文。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-EFFECT-ED-ED-EDIT-501
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=ActiveEditorAndCommentId | out=CommentJumped | effect=memory | does_not=own_db_truth
 */
export function jumpToCommentInEditor(
  editor: Editor | null,
  item: Pick<DocxV2CommentItem, "id" | "blockId" | "quote">,
  opts?: { focusEditor?: boolean },
): boolean {
  if (!editor?.state?.doc) {
    if (item.blockId) {
      locateBlock(item.blockId);
      return true;
    }
    return false;
  }

  const range = findCommentRangeInEditor(editor, item);
  if (!range) {
    if (item.blockId) {
      locateBlock(item.blockId);
      return true;
    }
    return false;
  }

  if (opts?.focusEditor) {
    try {
      const sel = range.kind === "block"
        ? { from: range.from, to: range.from }
        : { from: range.from, to: range.to };
      editor.chain().focus().setTextSelection(sel).scrollIntoView().run();
    } catch {
      // ignore selection fallback errors in headless tests
    }
  }

  try {
    const domInfo = editor.view.domAtPos(range.from);
    const baseEl = domInfo.node instanceof Element ? domInfo.node : domInfo.node.parentElement;
    const anchorEl = baseEl?.closest?.("[data-comment-ids]") ?? baseEl;
    if (anchorEl && typeof anchorEl.scrollIntoView === "function") {
      anchorEl.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  } catch {
    // ignore DOM scroll fallback errors in jsdom
  }
  return true;
}

/** 删除批注时同步清理正文中的 commentIds 锚点；保留共驻的其他批注与用户自定义底色高亮。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-EFFECT-ED-ED-EDIT-502
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=ActiveEditorAndCommentId | out=CommentAnchorRemoved | effect=memory | does_not=own_db_truth
 */
export function removeCommentAnchorFromEditor(editor: Editor | null, commentId: string): boolean {
  if (!editor?.state?.doc) return false;
  const hlType = editor.state.schema.marks.highlight;
  if (!hlType) return false;

  const tr = editor.state.tr;
  let changed = false;

  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const hl = hlType.isInSet(node.marks);
    const ids = parseCommentIdsAttr(hl?.attrs?.commentIds);
    if (!ids.includes(commentId)) return false;

    const nextIds = ids.filter((id) => id !== commentId);
    const color = typeof hl?.attrs?.color === "string" ? hl.attrs.color : null;
    const isCommentDefaultColor = color !== null && DEFAULT_COMMENT_HIGHLIGHT_COLORS.has(color.toLowerCase());

    tr.removeMark(pos, pos + node.nodeSize, hlType);
    if (nextIds.length > 0) {
      tr.addMark(
        pos,
        pos + node.nodeSize,
        hlType.create({ ...hl?.attrs, color, commentIds: nextIds.join(",") }),
      );
    } else if (color && !isCommentDefaultColor) {
      tr.addMark(
        pos,
        pos + node.nodeSize,
        hlType.create({ ...hl?.attrs, color, commentIds: null }),
      );
    }
    changed = true;
    return false;
  });

  if (changed) {
    editor.view.dispatch(tr);
  }
  return changed;
}

/** 按正文出现顺序排序批注；失锚批注单独归组置于底部。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-344
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CommentList | out=SortedCommentList | does_not=own_decision
 */
export function sortCommentsByDocumentOrder(
  editor: Editor | null,
  comments: readonly DocxV2CommentItem[],
): { anchored: DocxV2CommentItem[]; unanchored: DocxV2CommentItem[] } {
  const anchoredEntries: Array<{ item: DocxV2CommentItem; pos: number; idx: number }> = [];
  const unanchored: DocxV2CommentItem[] = [];

  comments.forEach((item, idx) => {
    const range = findCommentRangeInEditor(editor, item);
    if (range) {
      anchoredEntries.push({ item, pos: range.from, idx });
    } else {
      unanchored.push(item);
    }
  });

  anchoredEntries.sort((a, b) => (a.pos !== b.pos ? a.pos - b.pos : a.idx - b.idx));
  return {
    anchored: anchoredEntries.map((e) => e.item),
    unanchored,
  };
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-114, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-114
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=relPathAndActiveEditorSelection | out=documentCommentsListAndBlockNavigation | does_not=write_disk_directly
 */
export function CommentsPanel({
  relPath,
  editor,
  focusedCommentId,
  composeRequestTick = 0,
  overlay = false,
  onFocusComment,
  onDirty,
  onClose,
}: CommentsPanelProps) {
  const [comments, setComments] = useState<DocxV2CommentItem[]>(() => getDocxV2Comments(relPath));
  const [filter, setFilter] = useState<"all" | "open" | "resolved">("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [composing, setComposing] = useState<boolean>(() => getDocxV2Comments(relPath).length === 0 || composeRequestTick > 0);
  const [draftText, setDraftText] = useState("");
  const [anchor, setAnchor] = useState<SelectionAnchor>(() => readSelectionAnchor(editor));
  const [docTick, setDocTick] = useState(0);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [expandedResolved, setExpandedResolved] = useState<Record<string, boolean>>({});
  const [localFocusedId, setLocalFocusedId] = useState<string | null>(focusedCommentId ?? null);

  const composeInputRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const prevComposeTickRef = useRef(composeRequestTick);

  const activeFocusedId = focusedCommentId !== undefined ? focusedCommentId : localFocusedId;
  const setFocused = (id: string | null) => {
    setLocalFocusedId(id);
    onFocusComment?.(id);
  };

  useEffect(() => {
    const syncList = () => setComments(getDocxV2Comments(relPath));
    syncList();
    return subscribeDocxV2Comments((changedPath) => {
      if (changedPath === null || changedPath === relPath) {
        syncList();
      }
    });
  }, [relPath]);

  useEffect(() => {
    if (focusedCommentId) {
      setLocalFocusedId(focusedCommentId);
      const target = comments.find((c) => c.id === focusedCommentId);
      if (target?.resolved) {
        setExpandedResolved((prev) => (prev[focusedCommentId] ? prev : { ...prev, [focusedCommentId]: true }));
      }
    }
  }, [focusedCommentId, comments]);

  useEffect(() => {
    if (composeRequestTick > prevComposeTickRef.current) {
      prevComposeTickRef.current = composeRequestTick;
      const live = readSelectionAnchor(editor);
      if (live.quote || live.blockPreview || live.blockId) {
        setAnchor(live);
      }
      setComposing(true);
      window.requestAnimationFrame(() => {
        composeInputRef.current?.focus();
      });
    }
  }, [composeRequestTick, editor]);

  useEffect(() => {
    if (composing) {
      composeInputRef.current?.focus();
    }
  }, [composing]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!editor) return;
    const syncSelection = () => {
      const next = readSelectionAnchor(editor);
      if (next.quote || next.blockPreview || next.blockId) {
        setAnchor(next);
      }
    };
    const syncDoc = () => {
      setDocTick((v) => v + 1);
    };
    syncSelection();
    editor.on("selectionUpdate", syncSelection);
    editor.on("update", syncDoc);
    return () => {
      editor.off("selectionUpdate", syncSelection);
      editor.off("update", syncDoc);
    };
  }, [editor]);

  // 双向视觉同步：驱动正文中的 .ed-comment-anchor 激活态与已解决降噪态
  useEffect(() => {
    if (!editor) return;
    let root: HTMLElement | null = null;
    try {
      root = editor.view?.dom ?? null;
    } catch {
      root = null;
    }
    if (!root) return;

    const resolvedMap = new Map(comments.map((c) => [c.id, c.resolved]));
    const marks = Array.from(root.querySelectorAll<HTMLElement>("[data-comment-ids]"));
    for (const el of marks) {
      const ids = parseCommentIdsAttr(el.getAttribute("data-comment-ids"));
      const isActive = Boolean(activeFocusedId && ids.includes(activeFocusedId));
      const knownIds = ids.filter((id) => resolvedMap.has(id));
      const allResolved = knownIds.length > 0 && knownIds.every((id) => resolvedMap.get(id) === true);
      el.classList.toggle("is-active-comment", isActive);
      el.classList.toggle("is-resolved-comment", allResolved);
    }

    return () => {
      for (const el of marks) {
        el.classList.remove("is-active-comment");
      }
    };
  }, [editor, activeFocusedId, comments, docTick]);

  // 当聚焦批注变化时，侧边栏平滑滚动到对应卡片
  useEffect(() => {
    if (!activeFocusedId || !bodyRef.current) return;
    const escapedId = typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(activeFocusedId)
      : activeFocusedId;
    const card = bodyRef.current.querySelector<HTMLElement>(
      `[data-testid="ed-comment-${escapedId}"]`,
    );
    if (card && typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [activeFocusedId]);

  const openCount = useMemo(() => comments.filter((c) => !c.resolved).length, [comments]);
  const resolvedCount = comments.length - openCount;

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return comments.filter((item) => {
      if (filter === "open" && item.resolved) return false;
      if (filter === "resolved" && !item.resolved) return false;
      if (!q) return true;
      if (item.text.toLowerCase().includes(q)) return true;
      if (item.quote.toLowerCase().includes(q)) return true;
      if (item.author.toLowerCase().includes(q)) return true;
      return (item.replies ?? []).some(
        (r) => r.text.toLowerCase().includes(q) || r.author.toLowerCase().includes(q),
      );
    });
  }, [comments, filter, searchQuery]);

  const { anchored, unanchored } = useMemo(
    () => sortCommentsByDocumentOrder(editor, filtered),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, filtered, docTick],
  );

  const orderedVisible = useMemo(() => [...anchored, ...unanchored], [anchored, unanchored]);
  const activeIdx = activeFocusedId
    ? orderedVisible.findIndex((c) => c.id === activeFocusedId)
    : -1;

  const handleStartCompose = () => {
    const live = readSelectionAnchor(editor);
    if (live.quote || live.blockPreview || live.blockId) {
      setAnchor(live);
    }
    setComposing(true);
    window.requestAnimationFrame(() => {
      composeInputRef.current?.focus();
    });
  };

  const handleAdd = () => {
    const text = draftText.trim();
    if (!text) return;
    const live = readSelectionAnchor(editor);
    const effective = (live.quote || live.blockPreview || live.blockId) ? live : anchor;
    const carrierQuote = effective.quote || effective.blockPreview;
    const nextId = `cmt_${Date.now()}_${comments.length + 1}`;

    if (editor && effective.from < effective.to && effective.to <= editor.state.doc.content.size) {
      try {
        // 兼容同一选区已有批注：保留已有 commentIds 叠加新 ID
        const existingIds = new Set<string>();
        const hlType = editor.state.schema.marks.highlight;
        if (hlType) {
          editor.state.doc.nodesBetween(effective.from, effective.to, (node) => {
            if (!node.isText) return true;
            const hl = hlType.isInSet(node.marks);
            for (const id of parseCommentIdsAttr(hl?.attrs?.commentIds)) {
              existingIds.add(id);
            }
            return false;
          });
        }
        existingIds.add(nextId);
        editor
          .chain()
          .setTextSelection({ from: effective.from, to: effective.to })
          .setHighlight({ color: "#FEF3C7", commentIds: [...existingIds].join(",") } as { color: string })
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
      createdAt: nowStamp(),
      replies: [],
    };
    const next = upsertDocxV2Comment(relPath, nextItem);
    setComments(next);
    setDraftText("");
    setComposing(false);
    setFocused(nextId);
    onDirty?.();
  };

  const handleStartEdit = (item: DocxV2CommentItem) => {
    setEditingId(item.id);
    setEditingText(item.text);
    setFocused(item.id);
  };

  const handleSaveEdit = (item: DocxV2CommentItem) => {
    const text = editingText.trim();
    if (!text) return;
    const next = upsertDocxV2Comment(relPath, {
      ...item,
      text,
      updatedAt: nowStamp(),
    });
    setComments(next);
    setEditingId(null);
    setEditingText("");
    onDirty?.();
  };

  const handleAddReply = (item: DocxV2CommentItem) => {
    const raw = (replyDrafts[item.id] ?? "").trim();
    if (!raw) return;
    const reply: DocxV2CommentReply = {
      id: `${item.id}_r_${Date.now()}`,
      author: "审阅者",
      text: raw,
      createdAt: nowStamp(),
    };
    const next = upsertDocxV2Comment(relPath, {
      ...item,
      replies: [...(item.replies ?? []), reply],
    });
    setComments(next);
    setReplyDrafts((prev) => ({ ...prev, [item.id]: "" }));
    setReplyTargetId(null);
    onDirty?.();
  };

  const handleDeleteReply = (item: DocxV2CommentItem, replyId: string) => {
    const next = upsertDocxV2Comment(relPath, {
      ...item,
      replies: (item.replies ?? []).filter((r) => r.id !== replyId),
    });
    setComments(next);
    onDirty?.();
  };

  const handleToggleResolve = (item: DocxV2CommentItem) => {
    const nextResolved = !item.resolved;
    const next = upsertDocxV2Comment(relPath, { ...item, resolved: nextResolved });
    setComments(next);
    if (nextResolved) {
      setExpandedResolved((prev) => ({ ...prev, [item.id]: false }));
      if (activeFocusedId === item.id) {
        setFocused(null);
      }
    } else {
      setFocused(item.id);
    }
    onDirty?.();
  };

  const handleDelete = (item: DocxV2CommentItem) => {
    removeCommentAnchorFromEditor(editor, item.id);
    const next = deleteDocxV2Comment(relPath, item.id);
    setComments(next);
    if (activeFocusedId === item.id) {
      setFocused(null);
    }
    if (editingId === item.id) {
      setEditingId(null);
    }
    onDirty?.();
  };

  const handleSelectCard = (item: DocxV2CommentItem, focusEditor = false) => {
    setFocused(item.id);
    jumpToCommentInEditor(editor, item, { focusEditor });
  };

  const handleStep = (dir: "prev" | "next") => {
    if (orderedVisible.length === 0) return;
    const nextIdx = activeIdx < 0
      ? (dir === "next" ? 0 : orderedVisible.length - 1)
      : (activeIdx + (dir === "next" ? 1 : -1) + orderedVisible.length) % orderedVisible.length;
    const target = orderedVisible[nextIdx];
    if (target) {
      if (target.resolved) {
        setExpandedResolved((prev) => ({ ...prev, [target.id]: true }));
      }
      handleSelectCard(target, false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (editingId) {
      setEditingId(null);
      setEditingText("");
      return;
    }
    if (replyTargetId) {
      setReplyTargetId(null);
      return;
    }
    if (composing && comments.length > 0) {
      setComposing(false);
      setDraftText("");
      return;
    }
    onClose();
  };

  const anchorBadgeKind = anchor.quote ? "选区" : anchor.blockPreview ? "当前段" : null;
  const anchorPreviewText = anchor.quote || anchor.blockPreview;

  const renderCard = (item: DocxV2CommentItem, isUnanchored: boolean) => {
    const isFocused = Boolean(activeFocusedId && String(item.id) === String(activeFocusedId));
    const isEditing = editingId === item.id;
    const replies = item.replies ?? [];
    const showReplyBox = isFocused || replyTargetId === item.id;
    const isCompactResolved = item.resolved && !expandedResolved[item.id] && !isFocused;

    if (isCompactResolved) {
      return (
        <div
          key={item.id}
          className="ed-comment-card is-resolved is-compact"
          data-testid={`ed-comment-${item.id}`}
        >
          <button
            type="button"
            className="ed-comment-compact-main"
            onClick={() => {
              setExpandedResolved((prev) => ({ ...prev, [item.id]: true }));
              handleSelectCard(item, false);
            }}
            title="点击展开已解决批注"
          >
            <span className="ed-comment-resolved-pill">已解决</span>
            <span className="ed-comment-compact-author">{item.author}</span>
            <span className="ed-comment-compact-snippet">{item.text}</span>
          </button>
          <button
            type="button"
            className="ed-comment-mini-btn"
            onClick={() => handleToggleResolve(item)}
            title="重新打开此批注"
          >
            重开
          </button>
        </div>
      );
    }

    return (
      <article
        key={item.id}
        className={`ed-comment-card${item.resolved ? " is-resolved" : ""}${isFocused ? " is-focused" : ""}`}
        data-testid={`ed-comment-${item.id}`}
        onClick={() => {
          if (!isFocused) handleSelectCard(item, false);
        }}
      >
        <div className="ed-comment-head">
          <div className="ed-comment-author-wrap">
            <span className="ed-comment-avatar" aria-hidden="true">
              {authorInitial(item.author)}
            </span>
            <div className="ed-comment-author-meta">
              <span className="ed-comment-author">{item.author}</span>
              <span className="ed-comment-time" title={item.updatedAt ? `${item.createdAt}（编辑于 ${item.updatedAt}）` : item.createdAt}>
                {formatShortTime(item.createdAt)}
                {item.updatedAt ? " · 已编辑" : ""}
              </span>
            </div>
          </div>
          <div className="ed-comment-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`ed-comment-act-btn${item.resolved ? " is-reopen" : ""}`}
              title={item.resolved ? "重新打开批注" : "标记批注为已解决"}
              onClick={() => handleToggleResolve(item)}
            >
              {item.resolved ? "重开" : "解决"}
            </button>
            <button
              type="button"
              className="ed-comment-act-btn"
              title="编辑批注内容"
              onClick={() => handleStartEdit(item)}
            >
              编辑
            </button>
            <button
              type="button"
              className="ed-comment-act-btn is-danger"
              title="删除批注并清除正文锚点"
              onClick={() => handleDelete(item)}
            >
              删除
            </button>
          </div>
        </div>

        {(item.quote || isUnanchored) && (
          <button
            type="button"
            className={`ed-comment-quote${isUnanchored ? " is-orphaned" : ""}`}
            title={item.quote ? `点击定位正文：“${item.quote}”` : "原正文位置已变更"}
            onClick={(e) => {
              e.stopPropagation();
              handleSelectCard(item, true);
            }}
          >
            <span className="ed-comment-quote-text">
              {item.quote ? `“${item.quote}”` : "未关联选区"}
            </span>
            {isUnanchored && <span className="ed-comment-orphan-tag">原选区已变更</span>}
          </button>
        )}

        {isEditing ? (
          <div className="ed-comment-edit-box" onClick={(e) => e.stopPropagation()}>
            <textarea
              className="ed-comment-textarea"
              aria-label="编辑批注内容"
              rows={3}
              value={editingText}
              onChange={(e) => setEditingText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleSaveEdit(item);
                }
              }}
              autoFocus
            />
            <div className="ed-comment-edit-footer">
              <button
                type="button"
                className="ed-comment-mini-btn"
                onClick={() => {
                  setEditingId(null);
                  setEditingText("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="ed-comment-mini-btn is-primary"
                disabled={!editingText.trim()}
                onClick={() => handleSaveEdit(item)}
              >
                保存
              </button>
            </div>
          </div>
        ) : (
          <div className="ed-comment-body">{item.text}</div>
        )}

        {replies.length > 0 && (
          <div className="ed-comment-replies" onClick={(e) => e.stopPropagation()}>
            {replies.map((reply) => (
              <div key={reply.id} className="ed-comment-reply-item">
                <div className="ed-comment-reply-head">
                  <span className="ed-comment-reply-author">{reply.author}</span>
                  <span className="ed-comment-reply-time" title={reply.createdAt}>
                    {formatShortTime(reply.createdAt)}
                  </span>
                  <button
                    type="button"
                    className="ed-comment-reply-del"
                    title="删除此条回复"
                    aria-label="删除回复"
                    onClick={() => handleDeleteReply(item, reply.id)}
                  >
                    ×
                  </button>
                </div>
                <div className="ed-comment-reply-body">{reply.text}</div>
              </div>
            ))}
          </div>
        )}

        {!isEditing && (
          <div className="ed-comment-card-foot" onClick={(e) => e.stopPropagation()}>
            {showReplyBox ? (
              <div className="ed-comment-reply-form">
                <input
                  type="text"
                  className="ed-comment-reply-input"
                  aria-label="回复批注"
                  placeholder="输入回复… (Enter 发送)"
                  value={replyDrafts[item.id] ?? ""}
                  onChange={(e) =>
                    setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleAddReply(item);
                    }
                  }}
                />
                <button
                  type="button"
                  className="ed-comment-mini-btn is-primary"
                  disabled={!(replyDrafts[item.id] ?? "").trim()}
                  onClick={() => handleAddReply(item)}
                >
                  回复
                </button>
              </div>
            ) : (
              <div className="ed-comment-card-links">
                <button
                  type="button"
                  className="ed-comment-link-btn"
                  onClick={() => {
                    setFocused(item.id);
                    setReplyTargetId(item.id);
                  }}
                >
                  {replies.length > 0 ? `回复 (${replies.length})` : "回复"}
                </button>
                {(item.blockId || item.quote) && (
                  <button
                    type="button"
                    className="ed-comment-link-btn"
                    onClick={() => handleSelectCard(item, true)}
                  >
                    定位
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <aside
      className={`ed-comments-sidebar${overlay ? " is-overlay" : ""}`}
      role="complementary"
      aria-label="文档批注侧边栏"
      data-testid="ed-comments-panel"
      onKeyDown={onKeyDown}
    >
      <header className="ed-comments-header">
        <div className="ed-comments-title-wrap">
          <ToolIcon name="comment" size={14} />
          <h3 className="ed-comments-title">批注</h3>
          <span className="ed-comments-badge" aria-label={`共 ${comments.length} 条批注`}>
            {comments.length}
          </span>
        </div>
        <div className="ed-comments-header-actions">
          <button
            type="button"
            className="ed-comments-new-btn"
            title="针对当前选区或段落新建批注 (⌥⌘M)"
            onClick={handleStartCompose}
          >
            + 新建
          </button>
          <button
            type="button"
            className={`ed-comments-icon-btn${searchOpen ? " active" : ""}`}
            title={searchOpen ? "关闭批注搜索" : "搜索批注"}
            aria-label="搜索批注"
            aria-pressed={searchOpen}
            onClick={() => {
              setSearchOpen((v) => {
                if (v) setSearchQuery("");
                return !v;
              });
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <button
            type="button"
            className="ed-comments-icon-btn"
            title="关闭批注侧边栏 (Esc)"
            aria-label="关闭批注侧边栏"
            onClick={onClose}
          >
            <ToolIcon name="close" size={13} />
          </button>
        </div>
      </header>

      <div className="ed-comments-toolbar">
        <div className="ed-comments-seg" role="tablist" aria-label="批注状态筛选">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "open"}
            className={filter === "open" ? "active" : ""}
            onClick={() => setFilter("open")}
          >
            未解决 ({openCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "all"}
            className={filter === "all" ? "active" : ""}
            onClick={() => setFilter("all")}
          >
            全部 ({comments.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "resolved"}
            className={filter === "resolved" ? "active" : ""}
            onClick={() => setFilter("resolved")}
          >
            已解决 ({resolvedCount})
          </button>
        </div>
        {searchOpen && (
          <div className="ed-comments-search-row">
            <input
              ref={searchInputRef}
              type="search"
              className="ed-comments-search-input"
              aria-label="搜索批注内容"
              placeholder="搜索批注、原文或作者…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="ed-comments-body" ref={bodyRef}>
        {composing && (
          <div className="ed-comment-composer" data-testid="ed-comment-composer">
            <div className="ed-comment-composer-anchor" title={anchorPreviewText || "未选中正文内容"}>
              {anchorBadgeKind ? (
                <>
                  <span className={`ed-comment-anchor-kind${anchor.quote ? " is-selection" : ""}`}>
                    {anchorBadgeKind}
                  </span>
                  <span className="ed-comment-anchor-text">“{anchorPreviewText}”</span>
                </>
              ) : (
                <span className="ed-comment-anchor-empty">请先在正文中选中文字或定位段落</span>
              )}
            </div>
            <textarea
              ref={composeInputRef}
              className="ed-comment-textarea"
              aria-label="新增批注内容"
              placeholder="输入批注意见… (⌘Enter 发布)"
              rows={3}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleAdd();
                }
              }}
            />
            <div className="ed-comment-composer-footer">
              <span className="ed-comment-composer-hint">⌘Enter 发布</span>
              <div className="ed-comment-composer-btns">
                {comments.length > 0 && (
                  <button
                    type="button"
                    className="ed-comment-mini-btn"
                    onClick={() => {
                      setComposing(false);
                      setDraftText("");
                    }}
                  >
                    取消
                  </button>
                )}
                <button
                  type="button"
                  className="ed-comment-mini-btn is-primary"
                  onClick={handleAdd}
                  disabled={!draftText.trim()}
                >
                  添加批注
                </button>
              </div>
            </div>
          </div>
        )}

        {orderedVisible.length === 0 ? (
          <div className="ed-comments-empty">
            {comments.length === 0 ? (
              <p>暂无批注。在正文中选中文字后点击「+ 新建」或按 ⌥⌘M 添加批注。</p>
            ) : searchQuery.trim() ? (
              <p>未找到与“{searchQuery.trim()}”匹配的批注。</p>
            ) : filter === "open" ? (
              <p>暂无未解决批注。</p>
            ) : (
              <p>暂无已解决批注。</p>
            )}
          </div>
        ) : (
          <div className="ed-comments-list">
            {anchored.map((item) => renderCard(item, false))}
            {unanchored.length > 0 && anchored.length > 0 && (
              <div className="ed-comments-section-divider">未定位批注 ({unanchored.length})</div>
            )}
            {unanchored.map((item) => renderCard(item, true))}
          </div>
        )}
      </div>

      {orderedVisible.length >= 2 && (
        <footer className="ed-comments-footer" aria-label="批注巡检导航">
          <button
            type="button"
            className="ed-comment-nav-btn"
            title="跳转到上一条批注"
            onClick={() => handleStep("prev")}
          >
            ↑ 上一条
          </button>
          <span className="ed-comment-nav-pos">
            {activeIdx >= 0 ? `${activeIdx + 1} / ${orderedVisible.length}` : `共 ${orderedVisible.length} 条`}
          </span>
          <button
            type="button"
            className="ed-comment-nav-btn"
            title="跳转到下一条批注"
            onClick={() => handleStep("next")}
          >
            下一条 ↓
          </button>
        </footer>
      )}
    </aside>
  );
}
