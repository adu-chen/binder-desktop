import type { JSONContent } from "@tiptap/core";
import type { DocxStylePatch } from "./styleRegistry";
import type { HeaderFooterParagraphSpec, HeaderFooterPartKind } from "./headerFooterPatch";
import type { PageObjectParagraph } from "../documentLayout/semantics";
import type { NoteKind } from "./notes";
import type { NotePartOverrides } from "./notesPatch";
import type { PatchDocxOptions } from "./pmToDocxPatch";

export interface DocxV2CommentReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DocxV2CommentItem {
  id: string;
  author: string;
  text: string;
  quote: string;
  blockId: string | null;
  resolved: boolean;
  createdAt: string;
  updatedAt?: string;
  replies?: DocxV2CommentReply[];
}

export interface DocxV2SessionEntry {
  baseBytes: Uint8Array;
  initialPmDoc: JSONContent | null;
  /** 编辑器最新实时 ProseMirror JSON（供切标签、重载与后台 saveAll 零 HTML 保存）。 */
  pmDoc: JSONContent | null;
  /** 惰性 PM JSON 采样器：长文档每次击键只挂轻量闭包，读取时按需 materialize 并缓存。 */
  pendingPmDocGetter?: (() => JSONContent) | null;
  /** UDE 文档级单调递增版本号（每次正文或 SideState 变更原子自增，防陈旧写入）。 */
  docRevision: number;
  styleOverrides: Record<string, DocxStylePatch>;
  headerFooterOverrides: Record<
    string,
    {
      kind: HeaderFooterPartKind;
      paragraphs: readonly HeaderFooterParagraphSpec[];
      richParagraphs?: readonly PageObjectParagraph[];
      borderRule?: "bottom" | "top";
    }
  >;
  noteOverrides: Partial<Record<NoteKind, NotePartOverrides>>;
  comments: DocxV2CommentItem[];
  commentsDirty: boolean;
  /** 由 word/styles.xml 派生的编辑器作用域 CSS（还原 Quote/标题颜色/斜体等样式表继承外观）。 */
  stylesCss?: string;
}

const sessions = new Map<string, DocxV2SessionEntry>();

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-110, BR-ED-DATA-003-DATA-ED-ED-EDIT-110
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * term_ref: TERM-ED-016
 * boundary: in=relPathBaseDocxBytesAndPendingOoxmlOverrides | out=inMemoryV2SessionState | does_not=write_disk_or_mutate_ed_store
 */
export function setDocxV2BaseSession(
  relPath: string,
  baseBytes: Uint8Array,
  initialPmDoc: JSONContent | null = null,
  initialComments?: DocxV2CommentItem[],
  stylesCss?: string,
): void {
  const existing = sessions.get(relPath);
  const preserveDirtyComments = Boolean(existing?.commentsDirty);
  sessions.set(relPath, {
    baseBytes,
    initialPmDoc,
    pmDoc: initialPmDoc ?? existing?.pmDoc ?? null,
    docRevision: (existing?.docRevision ?? 0) + 1,
    styleOverrides: existing?.styleOverrides ?? {},
    headerFooterOverrides: existing?.headerFooterOverrides ?? {},
    noteOverrides: existing?.noteOverrides ?? {},
    comments: preserveDirtyComments
      ? (existing?.comments ?? [])
      : (initialComments ? [...initialComments] : (existing?.comments ?? [])),
    commentsDirty: preserveDirtyComments,
    stylesCss: stylesCss !== undefined ? stylesCss : existing?.stylesCss,
  });
  notifyCommentListeners(relPath);
}

/** 同步当前 BDocx 会话的实时 ProseMirror JSON（支持惰性 getter，长文档击键零全树序列化开销）。 */
export function updateDocxV2PmDoc(relPath: string, pmDocOrGetter: JSONContent | (() => JSONContent)): void {
  const existing = sessions.get(relPath);
  if (!existing) return;
  existing.docRevision += 1;
  if (typeof pmDocOrGetter === "function") {
    existing.pendingPmDocGetter = pmDocOrGetter;
  } else {
    existing.pendingPmDocGetter = null;
    existing.pmDoc = pmDocOrGetter;
  }
}

/** 读取当前 BDocx 会话的单调递增版本号（未加载会话返回 0）。 */
export function getDocxV2Revision(relPath: string): number {
  return sessions.get(relPath)?.docRevision ?? 0;
}

export function getDocxV2Session(relPath: string): DocxV2SessionEntry | null {
  const existing = sessions.get(relPath);
  if (!existing) return null;
  if (existing.pendingPmDocGetter) {
    const getter = existing.pendingPmDocGetter;
    existing.pendingPmDocGetter = null;
    try {
      existing.pmDoc = getter();
    } catch {
      // 编辑器已销毁时保留上次缓存的 pmDoc
    }
  }
  return existing;
}

export function getDocxV2StylesCss(relPath: string): string | undefined {
  return sessions.get(relPath)?.stylesCss;
}

export function clearDocxV2Session(relPath: string): void {
  sessions.delete(relPath);
  notifyCommentListeners(relPath);
}

/** 切换/重置 workspace 时清空全部 BDocx 内存会话与独立批注缓存，防止跨工作区串档。 */
export function clearAllDocxV2Sessions(): void {
  sessions.clear();
  standaloneComments.clear();
  notifyCommentListeners(null);
}

export function recordDocxV2StyleOverride(
  relPath: string,
  styleId: string,
  patch: DocxStylePatch,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.styleOverrides[styleId] = { ...(entry.styleOverrides[styleId] ?? {}), ...patch };
  entry.docRevision += 1;
}

export function recordDocxV2HeaderFooterOverride(
  relPath: string,
  partPath: string,
  kind: HeaderFooterPartKind,
  paragraphs: readonly HeaderFooterParagraphSpec[],
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.headerFooterOverrides[partPath] = { kind, paragraphs };
  entry.docRevision += 1;
}

export function recordDocxV2RichHeaderFooterOverride(
  relPath: string,
  partPath: string,
  kind: HeaderFooterPartKind,
  richParagraphs: readonly PageObjectParagraph[],
  borderRule?: "bottom" | "top",
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.headerFooterOverrides[partPath] = { kind, paragraphs: [], richParagraphs, borderRule };
  entry.docRevision += 1;
}

export function clearDocxV2HeaderFooterOverride(relPath: string, partPath: string): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  if (partPath in entry.headerFooterOverrides) {
    delete entry.headerFooterOverrides[partPath];
    entry.docRevision += 1;
  }
}

export function recordDocxV2NoteOverride(
  relPath: string,
  kind: NoteKind,
  override: NotePartOverrides,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  const prev = entry.noteOverrides[kind] ?? {};
  entry.noteOverrides[kind] = {
    upsert: [...(prev.upsert ?? []), ...(override.upsert ?? [])],
    deleteIds: [...(prev.deleteIds ?? []), ...(override.deleteIds ?? [])],
  };
  entry.docRevision += 1;
}

export function peekDocxV2PatchOptions(relPath: string): PatchDocxOptions | undefined {
  const entry = sessions.get(relPath);
  const extraComments = standaloneComments.get(relPath) ?? [];
  const comments = entry ? entry.comments : extraComments;
  if (!entry && comments.length === 0) return undefined;
  const hasStyles = Boolean(entry && Object.keys(entry.styleOverrides).length > 0);
  const hasHf = Boolean(entry && Object.keys(entry.headerFooterOverrides).length > 0);
  const hasNotes = Boolean(entry && Object.keys(entry.noteOverrides).length > 0);
  const hasComments = entry ? entry.commentsDirty : comments.length > 0;
  if (!hasStyles && !hasHf && !hasNotes && !hasComments) return undefined;
  return {
    ...(hasStyles && entry ? { styleOverrides: { ...entry.styleOverrides } } : {}),
    ...(hasHf && entry ? { headerFooterOverrides: { ...entry.headerFooterOverrides } } : {}),
    ...(hasNotes && entry ? { noteOverrides: { ...entry.noteOverrides } } : {}),
    ...(hasComments ? { comments: [...comments] } : {}),
  };
}

/** 保存成功后原子更新基准字节并清空已提交的增量部件覆写。 */
export function commitDocxV2SavedBytes(relPath: string, nextBytes: Uint8Array): void {
  const existing = sessions.get(relPath);
  sessions.set(relPath, {
    baseBytes: nextBytes,
    initialPmDoc: null,
    pmDoc: existing?.pmDoc ?? null,
    docRevision: (existing?.docRevision ?? 0) + 1,
    styleOverrides: {},
    headerFooterOverrides: {},
    noteOverrides: {},
    comments: existing?.comments ?? [],
    commentsDirty: false,
    stylesCss: existing?.stylesCss,
  });
}

const standaloneComments = new Map<string, DocxV2CommentItem[]>();
const commentListeners = new Set<(relPath: string | null) => void>();

function notifyCommentListeners(relPath: string | null): void {
  for (const listener of commentListeners) {
    try {
      listener(relPath);
    } catch {
      // 忽略单个监听方异常，确保其他订阅者收到通知
    }
  }
}

export function subscribeDocxV2Comments(listener: (relPath: string | null) => void): () => void {
  commentListeners.add(listener);
  return () => {
    commentListeners.delete(listener);
  };
}

export function getDocxV2Comments(relPath: string): DocxV2CommentItem[] {
  const entry = sessions.get(relPath);
  if (entry) return [...entry.comments];
  return [...(standaloneComments.get(relPath) ?? [])];
}

export function upsertDocxV2Comment(relPath: string, comment: DocxV2CommentItem): DocxV2CommentItem[] {
  const entry = sessions.get(relPath);
  const list = entry ? entry.comments : (standaloneComments.get(relPath) ?? []);
  const idx = list.findIndex((c) => c.id === comment.id);
  const next = idx >= 0 ? list.map((c, i) => (i === idx ? comment : c)) : [...list, comment];
  if (entry) {
    entry.comments = next;
    entry.commentsDirty = true;
    entry.docRevision += 1;
  } else {
    standaloneComments.set(relPath, next);
  }
  notifyCommentListeners(relPath);
  return [...next];
}

export function deleteDocxV2Comment(relPath: string, commentId: string): DocxV2CommentItem[] {
  const entry = sessions.get(relPath);
  const list = entry ? entry.comments : (standaloneComments.get(relPath) ?? []);
  const next = list.filter((c) => c.id !== commentId);
  if (entry) {
    entry.comments = next;
    entry.commentsDirty = true;
    entry.docRevision += 1;
  } else {
    standaloneComments.set(relPath, next);
  }
  notifyCommentListeners(relPath);
  return [...next];
}
