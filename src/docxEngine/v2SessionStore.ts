import type { JSONContent } from "@tiptap/core";
import type { DocxStylePatch } from "./styleRegistry";
import type { HeaderFooterParagraphSpec, HeaderFooterPartKind } from "./headerFooterPatch";
import type { PageObjectParagraph } from "../documentLayout/semantics";
import type { NoteKind } from "./notes";
import type { NotePartOverrides } from "./notesPatch";
import type { PatchDocxOptions } from "./pmToDocxPatch";
import type { PageSetupMeta } from "../services/docService";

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
  /**
   * ED-MATH-HASH-FIX-01（F2）：活跃编辑器预览落盘后，若编辑器插件（如 TrailingNode / BlockIdExtension）
   * 在同一 docRevision 内补全了默认节点/属性，记录 stagedHash → liveHash 映射，避免无外部修改时误报 UDE_STALE_DOCUMENT。
   */
  previewHashAlias?: { revision: number; stagedHash: string; liveHash: string } | null;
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
  /** FULL-STRESS-07: D8 文档核心属性（docProps/core.xml）增量覆写。 */
  metaOverrides?: {
    title?: string;
    author?: string;
    subject?: string;
    description?: string;
    keywords?: string[];
  };
  /** D1/D7 分节版式与水印覆写（支持无头/非激活会话零丢数持久化）。 */
  pageSetupOverride?: PageSetupMeta | null;
  /** 已持久化到基准包中的脚注/尾注文本索引（供 UDE 水合、Linter 校验与多轮保存防假阳性）。 */
  initialNotes?: { footnotes: Record<string, string>; endnotes: Record<string, string> };
  comments: DocxV2CommentItem[];
  commentsDirty: boolean;
  /**
   * M-2：批注已随一次成功保存落盘。冷开（含首次打开、外部重载）为 false，`commitDocxV2SavedBytes`
   * 后为 true，用于决定是否回传 `commentIdLookup`——冷开不得产生补丁选项，Save #2 起必须保留锚点映射。
   */
  commentsPersisted: boolean;
  /** 由 word/styles.xml 派生的编辑器作用域 CSS（还原 Quote/标题颜色/斜体等样式表继承外观）。 */
  stylesCss?: string;
}

const sessions = new Map<string, DocxV2SessionEntry>();
const atomicRevisionDepth = new Map<string, number>();
const atomicRevisionDirty = new Set<string>();

function bumpRevision(relPath: string, entry: DocxV2SessionEntry): void {
  if ((atomicRevisionDepth.get(relPath) ?? 0) > 0) {
    atomicRevisionDirty.add(relPath);
    return;
  }
  entry.docRevision += 1;
}

/** 将同一 UDE 事务内的多次正文 + 非内容域写入合并为严格 +1 的原子 docRevision 递增。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-392
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocxSessionRelPathAndMutationFn | out=CommittedMutationResult | effect=memory | does_not=allowPartialReentrantCommit
 */
export function withDocxV2AtomicRevision<T>(relPath: string, fn: () => T): T {
  const depth = atomicRevisionDepth.get(relPath) ?? 0;
  atomicRevisionDepth.set(relPath, depth + 1);
  try {
    return fn();
  } finally {
    const nextDepth = (atomicRevisionDepth.get(relPath) ?? 1) - 1;
    if (nextDepth <= 0) {
      atomicRevisionDepth.delete(relPath);
      if (atomicRevisionDirty.delete(relPath)) {
        const entry = sessions.get(relPath);
        if (entry) entry.docRevision += 1;
      }
    } else {
      atomicRevisionDepth.set(relPath, nextDepth);
    }
  }
}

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
  initialNotes?: { footnotes: Record<string, string>; endnotes: Record<string, string> },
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
    metaOverrides: existing?.metaOverrides ? { ...existing.metaOverrides } : undefined,
    initialNotes: initialNotes
      ? { footnotes: { ...initialNotes.footnotes }, endnotes: { ...initialNotes.endnotes } }
      : (existing?.initialNotes ?? { footnotes: {}, endnotes: {} }),
    comments: preserveDirtyComments
      ? (existing?.comments ?? [])
      : (initialComments ? [...initialComments] : (existing?.comments ?? [])),
    commentsDirty: preserveDirtyComments,
    commentsPersisted: preserveDirtyComments ? Boolean(existing?.commentsPersisted) : false,
    stylesCss: stylesCss !== undefined ? stylesCss : existing?.stylesCss,
  });
  notifyCommentListeners(relPath);
}

/** 同步当前 BDocx 会话的实时 ProseMirror JSON（支持惰性 getter，长文档击键零全树序列化开销）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-391
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndPmDoc | out=UpdatedSessionEntry | effect=memory | does_not=dirtyDiskContent
 */
export function updateDocxV2PmDoc(
  relPath: string,
  pmDocOrGetter: JSONContent | (() => JSONContent),
  options?: { silent?: boolean },
): void {
  const existing = sessions.get(relPath);
  if (!existing) return;
  if (!options?.silent) {
    bumpRevision(relPath, existing);
  }
  if (typeof pmDocOrGetter === "function") {
    existing.pendingPmDocGetter = pmDocOrGetter;
  } else {
    existing.pendingPmDocGetter = null;
    existing.pmDoc = pmDocOrGetter;
  }
}

/** 读取当前 BDocx 会话的单调递增版本号（未加载会话返回 0）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-373
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=RevisionNumber | does_not=own_decision
 */
export function getDocxV2Revision(relPath: string): number {
  return sessions.get(relPath)?.docRevision ?? 0;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-372
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=DocxV2SessionEntryOrNull | does_not=own_decision
 */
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

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-371
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=StylesCssOrUndefined | does_not=own_decision
 */
export function getDocxV2StylesCss(relPath: string): string | undefined {
  return sessions.get(relPath)?.stylesCss;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-390
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=ClearedSessionEntry | effect=memory | does_not=touchDiskContent
 */
export function clearDocxV2Session(relPath: string): void {
  sessions.delete(relPath);
  notifyCommentListeners(relPath);
}

/** 切换/重置 workspace 时清空全部 BDocx 内存会话与独立批注缓存，防止跨工作区串档。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-389
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=AllSessionsCleared | effect=memory | does_not=touchDiskContent
 */
export function clearAllDocxV2Sessions(): void {
  sessions.clear();
  standaloneComments.clear();
  notifyCommentListeners(null);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-388
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndStylePatch | out=SessionWithStyleOverride | effect=memory | does_not=touchDiskContent
 */
export function recordDocxV2StyleOverride(
  relPath: string,
  styleId: string,
  patch: DocxStylePatch,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.styleOverrides[styleId] = { ...(entry.styleOverrides[styleId] ?? {}), ...patch };
  bumpRevision(relPath, entry);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-387
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndStyleId | out=SessionWithoutStyleOverride | effect=memory | does_not=touchDiskContent
 */
export function clearDocxV2StyleOverride(relPath: string, styleId: string): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  if (styleId in entry.styleOverrides) {
    delete entry.styleOverrides[styleId];
    bumpRevision(relPath, entry);
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-386
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndPageSetupMeta | out=SessionWithPageSetupOverride | effect=memory | does_not=touchDiskContent
 */
export function recordDocxV2PageSetupOverride(
  relPath: string,
  pageSetup: PageSetupMeta | null,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.pageSetupOverride = pageSetup ? { ...pageSetup } : null;
  bumpRevision(relPath, entry);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-370
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=PageSetupMetaOrNull | does_not=own_decision
 */
export function getDocxV2PageSetupOverride(relPath: string): PageSetupMeta | null {
  return sessions.get(relPath)?.pageSetupOverride ?? null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-385
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndMetaOverride | out=SessionWithMetaOverride | effect=memory | does_not=touchDiskContent
 */
export function recordDocxV2MetaOverride(
  relPath: string,
  meta: NonNullable<DocxV2SessionEntry["metaOverrides"]>,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.metaOverrides = { ...(entry.metaOverrides ?? {}), ...meta };
  bumpRevision(relPath, entry);
}

/** 原子整体替换（或清空）metaOverrides，供 UDE Reject 回滚时彻底撤销新增/修改的文档核心属性。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-384
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndMetaOverrides | out=SessionWithReplacedMetaOverride | effect=memory | does_not=touchDiskContent
 */
export function replaceDocxV2MetaOverride(
  relPath: string,
  meta: DocxV2SessionEntry["metaOverrides"],
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  const hasAny = Boolean(meta && Object.values(meta).some((v) => v !== undefined));
  entry.metaOverrides = hasAny && meta ? { ...meta } : undefined;
  bumpRevision(relPath, entry);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-383
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathPartKindAndParagraphs | out=SessionWithHeaderFooterOverride | effect=memory | does_not=touchDiskContent
 */
export function recordDocxV2HeaderFooterOverride(
  relPath: string,
  partPath: string,
  kind: HeaderFooterPartKind,
  paragraphs: readonly HeaderFooterParagraphSpec[],
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.headerFooterOverrides[partPath] = { kind, paragraphs };
  bumpRevision(relPath, entry);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-382
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathPartKindAndRichParagraphs | out=SessionWithRichHeaderFooterOverride | effect=memory | does_not=touchDiskContent
 */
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
  bumpRevision(relPath, entry);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-381
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndPartPath | out=SessionWithoutHeaderFooterOverride | effect=memory | does_not=touchDiskContent
 */
export function clearDocxV2HeaderFooterOverride(relPath: string, partPath: string): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  if (partPath in entry.headerFooterOverrides) {
    delete entry.headerFooterOverrides[partPath];
    bumpRevision(relPath, entry);
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-380
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathNoteKindAndOverrides | out=SessionWithNoteOverride | effect=memory | does_not=touchDiskContent
 */
export function recordDocxV2NoteOverride(
  relPath: string,
  kind: NoteKind,
  override: NotePartOverrides,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  const prev = entry.noteOverrides[kind] ?? {};
  // N-2: 同一 id 的 upsert/deleteIds 不再互相抵消，而是在写入时按「先 upsert 后 delete」应用，
  // 使删除始终胜出：既杜绝同会话「插后删」在保存时复活，也保留「编辑已有脚注后再删除」的编辑记录。
  const deleteSet = new Set(prev.deleteIds ?? []);
  const upsertList = [...(prev.upsert ?? [])];

  for (const delId of override.deleteIds ?? []) {
    deleteSet.add(delId);
  }
  for (const up of override.upsert ?? []) {
    if (up.id) {
      deleteSet.delete(up.id);
      const idx = upsertList.findIndex((item) => item.id === up.id);
      if (idx >= 0) upsertList[idx] = up;
      else upsertList.push(up);
    } else {
      upsertList.push(up);
    }
  }
  entry.noteOverrides[kind] = {
    upsert: upsertList,
    deleteIds: Array.from(deleteSet),
  };
  bumpRevision(relPath, entry);
}

/** 获取当前会话的实时脚注/尾注映射（合并 initialNotes 与增量 noteOverrides，供 UDE 水合与 Linter 使用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-369
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=DocxV2NotesView | does_not=own_decision
 */
export function getDocxV2Notes(relPath: string): {
  footnotes: Record<string, string>;
  endnotes: Record<string, string>;
} {
  const entry = sessions.get(relPath);
  const footnotes: Record<string, string> = { ...(entry?.initialNotes?.footnotes ?? {}) };
  const endnotes: Record<string, string> = { ...(entry?.initialNotes?.endnotes ?? {}) };
  if (entry) {
    for (const [kind, target] of [
      ["footnote", footnotes],
      ["endnote", endnotes],
    ] as const) {
      const ov = entry.noteOverrides[kind];
      if (!ov) continue;
      // 与写回侧保持一致：先 upsert 后 delete，删除始终胜出。
      for (const up of ov.upsert ?? []) {
        if (up.id) target[up.id] = up.text;
      }
      for (const delId of ov.deleteIds ?? []) {
        delete target[delId];
      }
    }
  }
  return { footnotes, endnotes };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-368
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=PatchDocxOptionsOrUndefined | does_not=own_decision
 */
export function peekDocxV2PatchOptions(relPath: string): PatchDocxOptions | undefined {
  const entry = sessions.get(relPath);
  const extraComments = standaloneComments.get(relPath) ?? [];
  const comments = entry ? entry.comments : extraComments;
  if (!entry && comments.length === 0) return undefined;
  const hasStyles = Boolean(entry && Object.keys(entry.styleOverrides).length > 0);
  const hasHf = Boolean(entry && Object.keys(entry.headerFooterOverrides).length > 0);
  const hasNotes = Boolean(entry && Object.keys(entry.noteOverrides).length > 0);
  const hasMeta = Boolean(entry?.metaOverrides && Object.keys(entry.metaOverrides).length > 0);
  const hasComments = entry ? entry.commentsDirty : comments.length > 0;
  // M-2: 冷开（commentsPersisted=false）不产生补丁选项；Save #2 起即使 commentsDirty=false，
  // 只要会话持有已落盘批注，仍传入 commentIdLookup，供正文 <w:commentRangeStart> 稳定映射
  // 前端 cmt_* ID → OOXML 数字 w:id，避免二次保存剥离锚点。
  const hasCommentLookup = !hasComments && comments.length > 0 && Boolean(entry?.commentsPersisted);
  if (!hasStyles && !hasHf && !hasNotes && !hasMeta && !hasComments && !hasCommentLookup) return undefined;
  return {
    ...(hasStyles && entry ? { styleOverrides: { ...entry.styleOverrides } } : {}),
    ...(hasHf && entry ? { headerFooterOverrides: { ...entry.headerFooterOverrides } } : {}),
    ...(hasNotes && entry ? { noteOverrides: { ...entry.noteOverrides } } : {}),
    ...(hasMeta && entry?.metaOverrides ? { metaOverrides: { ...entry.metaOverrides } } : {}),
    ...(hasComments ? { comments: [...comments] } : {}),
    ...(hasCommentLookup ? { commentIdLookup: [...comments] } : {}),
  };
}

/** 保存成功后原子更新基准字节；仅在无并发新编辑时清空已提交的增量部件覆写。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-379
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndSavedBytes | out=SessionWithCommittedBytes | effect=memory | does_not=dirtyDiskContent
 */
export function commitDocxV2SavedBytes(
  relPath: string,
  nextBytes: Uint8Array,
  options?: { preserveOverrides?: boolean },
): void {
  const existing = sessions.get(relPath);
  const mergedNotes = getDocxV2Notes(relPath);
  const keep = Boolean(options?.preserveOverrides);
  sessions.set(relPath, {
    baseBytes: nextBytes,
    initialPmDoc: null,
    pmDoc: existing?.pmDoc ?? null,
    docRevision: (existing?.docRevision ?? 0) + 1,
    styleOverrides: keep ? { ...(existing?.styleOverrides ?? {}) } : {},
    headerFooterOverrides: keep ? { ...(existing?.headerFooterOverrides ?? {}) } : {},
    noteOverrides: keep ? { ...(existing?.noteOverrides ?? {}) } : {},
    metaOverrides: keep ? existing?.metaOverrides : undefined,
    pageSetupOverride: keep ? existing?.pageSetupOverride : undefined,
    initialNotes: mergedNotes,
    comments: existing?.comments ?? [],
    commentsDirty: keep ? Boolean(existing?.commentsDirty) : false,
    commentsPersisted: true,
    stylesCss: existing?.stylesCss,
    previewHashAlias: null,
  });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-378
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathRevisionAndHashes | out=SessionWithPreviewHashAlias | effect=memory | does_not=touchDiskContent
 */
export function recordDocxV2PreviewHashAlias(
  relPath: string,
  revision: number,
  stagedHash: string,
  liveHash: string,
): void {
  const entry = sessions.get(relPath);
  if (!entry) return;
  entry.previewHashAlias = { revision, stagedHash, liveHash };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-367
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=PreviewHashAliasOrUndefined | does_not=own_decision
 */
export function getDocxV2PreviewHashAlias(
  relPath: string,
): { revision: number; stagedHash: string; liveHash: string } | null {
  const entry = sessions.get(relPath);
  if (!entry?.previewHashAlias) return null;
  if (entry.previewHashAlias.revision !== entry.docRevision) {
    entry.previewHashAlias = null;
    return null;
  }
  return entry.previewHashAlias;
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

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-377
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=CommentChangeListener | out=CommentSubscriptionDisposer | effect=memory | does_not=tearDownOtherSubscribers
 */
export function subscribeDocxV2Comments(listener: (relPath: string | null) => void): () => void {
  commentListeners.add(listener);
  return () => {
    commentListeners.delete(listener);
  };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-366
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=DocxV2CommentList | does_not=own_decision
 */
export function getDocxV2Comments(relPath: string): DocxV2CommentItem[] {
  const entry = sessions.get(relPath);
  if (entry) return [...entry.comments];
  return [...(standaloneComments.get(relPath) ?? [])];
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-376
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndCommentItem | out=SessionCommentList | effect=memory | does_not=touchDiskContent
 */
export function upsertDocxV2Comment(relPath: string, comment: DocxV2CommentItem): DocxV2CommentItem[] {
  const entry = sessions.get(relPath);
  const list = entry ? entry.comments : (standaloneComments.get(relPath) ?? []);
  const idx = list.findIndex((c) => c.id === comment.id);
  const next = idx >= 0 ? list.map((c, i) => (i === idx ? comment : c)) : [...list, comment];
  if (entry) {
    entry.comments = next;
    entry.commentsDirty = true;
    bumpRevision(relPath, entry);
  } else {
    standaloneComments.set(relPath, next);
  }
  notifyCommentListeners(relPath);
  return [...next];
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-375
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndCommentId | out=SessionCommentList | effect=memory | does_not=touchDiskContent
 */
export function deleteDocxV2Comment(relPath: string, commentId: string): DocxV2CommentItem[] {
  const entry = sessions.get(relPath);
  const list = entry ? entry.comments : (standaloneComments.get(relPath) ?? []);
  const next = list.filter((c) => c.id !== commentId);
  if (entry) {
    entry.comments = next;
    entry.commentsDirty = true;
    bumpRevision(relPath, entry);
  } else {
    standaloneComments.set(relPath, next);
  }
  notifyCommentListeners(relPath);
  return [...next];
}
