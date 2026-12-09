/**
 * Multi-selection AI EditQueue service (Wave 2b).
 * Sequential edit queue (Apache-2.0 modified derivative, see THIRD-PARTY-NOTICES.txt) upgraded for Binder's
 * stable `blockId` + `AgentTurn` + `PendingDiff` governance pipeline.
 */
import { useSyncExternalStore } from "react";
import { registerWorkspaceCollection } from "./agWorkspaceRuntime";
import type { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection, type Selection } from "@tiptap/pm/state";
import {
  addQueueAnchor,
  clearQueueAnchors,
  queueAnchorRange,
  removeQueueAnchors,
} from "../components/ed/extensions/AiQueueAnchorsExtension";

/** Hard cap on queued edits per document so one batch stays within turn budget. */
export const EDIT_QUEUE_MAX = 10;
/** Max length for a single queued instruction. */
export const EDIT_INSTRUCTION_MAX = 500;

export interface EditQueueItem {
  qid: string;
  docPath: string;
  instruction: string;
  capturedText: string;
  createdAt: number;
}

export interface ResolvedEditQueueTarget {
  blockIds: string[];
  startIndex: number;
  endIndex: number;
  from: number;
  to: number;
  excerpt: string;
}

export interface ResolvedEditQueueItem {
  item: EditQueueItem;
  /** null means the anchored text was deleted since annotation. */
  target: ResolvedEditQueueTarget | null;
}

export type LiveEditQueueItem = ResolvedEditQueueItem & {
  target: ResolvedEditQueueTarget;
};

const EMPTY_LIST: EditQueueItem[] = [];
const queuesByDoc = new Map<string, EditQueueItem[]>();
const listeners = new Set<() => void>();
let seq = 0;

function emit(): void {
  for (const listener of listeners) listener();
}

registerWorkspaceCollection({
  clear() {
    if (queuesByDoc.size > 0) {
      queuesByDoc.clear();
      emit();
    }
  },
});

function nextQid(): string {
  seq += 1;
  return `eq-${Date.now().toString(36)}-${seq}`;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-153
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ExcerptTextAndLimit | out=TruncatedExcerpt | does_not=own_decision
 */
export function truncateExcerpt(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function getEditQueueSnapshot(docPath: string | null | undefined): EditQueueItem[] {
  if (!docPath) return EMPTY_LIST;
  return queuesByDoc.get(docPath) ?? EMPTY_LIST;
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-443
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=QueueChangeListener | out=SubscriptionDisposer | effect=memory | does_not=own_db_truth
 */
export function subscribeEditQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-RB-ED-ED-EDIT-357
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPath | out=EditQueueItemList | does_not=own_decision
 */
export function useEditQueue(docPath: string | null | undefined): EditQueueItem[] {
  return useSyncExternalStore(
    subscribeEditQueue,
    () => getEditQueueSnapshot(docPath),
    () => EMPTY_LIST,
  );
}

function blockCoverageOfPositions(
  editor: Editor,
  from: number,
  to: number,
): { startIndex: number; endIndex: number; blockIds: string[] } {
  let startIndex = -1;
  let endIndex = -1;
  const blockIds: string[] = [];
  let index = 0;
  editor.state.doc.forEach((node, offset) => {
    if (offset + node.nodeSize > from && offset < to) {
      if (startIndex === -1) startIndex = index;
      endIndex = index;
      const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "";
      if (bid) blockIds.push(bid);
    }
    index += 1;
  });
  if (startIndex === -1) {
    startIndex = Math.max(0, editor.state.doc.childCount - 1);
    endIndex = startIndex;
  }
  return { startIndex, endIndex, blockIds };
}

/**
 * @GOV
 * codes: BR-ED-DATA-001-RB-ED-ED-EDIT-094
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-001
 * term_ref: TERM-ED-001, TERM-ED-005
 * boundary: in=editorSelectionDocPathAndInstruction | out=enqueuedEditItemOrError | does_not=mutate_document_content_or_disk
 */
export function enqueueSelectionEdit(
  editor: Editor,
  docPath: string,
  instruction = "",
): { ok: true; item: EditQueueItem } | { ok: false; reason: string } {
  const normalizedPath = docPath.trim();
  if (!normalizedPath) return { ok: false, reason: "缺少文档路径" };
  const { from, to } = editor.state.selection;
  if (from >= to) return { ok: false, reason: "请先在文档中选中要修改的内容" };
  const trimmedInstruction = instruction.trim();
  if (trimmedInstruction.length > EDIT_INSTRUCTION_MAX) {
    return { ok: false, reason: `单条修改指令不能超过 ${EDIT_INSTRUCTION_MAX} 字` };
  }
  const current = queuesByDoc.get(normalizedPath) ?? [];
  if (current.length >= EDIT_QUEUE_MAX) {
    return { ok: false, reason: `单文档排队修改最多 ${EDIT_QUEUE_MAX} 条，请先提交或清理` };
  }
  const capturedText = editor.state.doc
    .textBetween(from, to, " ")
    .replace(/\s+/g, " ")
    .trim();
  const qid = nextQid();
  addQueueAnchor(editor, qid, from, to);
  const item: EditQueueItem = {
    qid,
    docPath: normalizedPath,
    instruction: trimmedInstruction,
    capturedText: capturedText || "(非文本对象)",
    createdAt: Date.now(),
  };
  queuesByDoc.set(normalizedPath, [...current, item]);
  emit();
  return { ok: true, item };
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-444
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentQueueItemAndInstruction | out=QueueInstructionUpdated | effect=memory | does_not=own_db_truth
 */
export function updateEditQueueInstruction(
  docPath: string,
  qid: string,
  instruction: string,
): boolean {
  const current = queuesByDoc.get(docPath);
  if (!current) return false;
  const clamped = instruction.slice(0, EDIT_INSTRUCTION_MAX);
  let changed = false;
  const next = current.map((item) => {
    if (item.qid !== qid) return item;
    if (item.instruction === clamped) return item;
    changed = true;
    return { ...item, instruction: clamped };
  });
  if (changed) {
    queuesByDoc.set(docPath, next);
    emit();
  }
  return changed;
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-445
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorAndQueueItem | out=QueueItemRemoved | effect=memory | does_not=own_db_truth
 */
export function removeEditQueueItem(
  editor: Editor | null,
  docPath: string,
  qid: string,
): void {
  const current = queuesByDoc.get(docPath);
  if (!current) return;
  const next = current.filter((item) => item.qid !== qid);
  if (next.length === 0) queuesByDoc.delete(docPath);
  else queuesByDoc.set(docPath, next);
  if (editor) removeQueueAnchors(editor, [qid]);
  emit();
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-446
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorAndDocumentRelPath | out=QueueCleared | effect=memory | does_not=own_db_truth
 */
export function clearEditQueue(editor: Editor | null, docPath: string): void {
  if (!queuesByDoc.has(docPath)) return;
  queuesByDoc.delete(docPath);
  if (editor) clearQueueAnchors(editor);
  emit();
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-417
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorAndQueueItem | out=ResolvedQueueItem | does_not=own_decision
 */
export function resolveEditQueueItem(
  editor: Editor,
  item: EditQueueItem,
): ResolvedEditQueueItem {
  const range = queueAnchorRange(editor.state, item.qid);
  if (!range) return { item, target: null };
  const coverage = blockCoverageOfPositions(editor, range.from, range.to);
  const text = editor.state.doc
    .textBetween(range.from, range.to, " ")
    .replace(/\s+/g, " ")
    .trim();
  const node = editor.state.doc.child(coverage.startIndex);
  const excerpt = text || `(${node.type.name} 块)`;
  return {
    item,
    target: {
      ...coverage,
      from: range.from,
      to: range.to,
      excerpt,
    },
  };
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-418
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorAndQueueItems | out=ResolvedQueueItemList | does_not=own_decision
 */
export function resolveEditQueue(
  editor: Editor,
  items: EditQueueItem[],
): ResolvedEditQueueItem[] {
  return items.map((item) => resolveEditQueueItem(editor, item));
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-154
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ResolvedEditQueueItems | out=LiveEditQueueItems | does_not=own_decision
 */
export function liveEditQueueItems(resolved: ResolvedEditQueueItem[]): LiveEditQueueItem[] {
  return resolved.filter((r): r is LiveEditQueueItem => r.target !== null);
}

export function selectionForQueueAnchor(editor: Editor, qid: string): Selection | null {
  const range = queueAnchorRange(editor.state, qid);
  if (!range) return null;
  const doc = editor.state.doc;
  const node = doc.nodeAt(range.from);
  if (node && !node.isText && !node.isTextblock && range.to <= range.from + node.nodeSize) {
    return NodeSelection.create(doc, range.from);
  }
  return TextSelection.between(doc.resolve(range.from), doc.resolve(range.to));
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-447
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorAndQueueId | out=QueueAnchorFocused | effect=memory | does_not=own_db_truth
 */
export function focusQueueAnchor(editor: Editor, qid: string): boolean {
  const selection = selectionForQueueAnchor(editor, qid);
  if (!selection) return false;
  editor.view.dispatch(
    editor.state.tr.setSelection(selection).scrollIntoView().setMeta("addToHistory", false),
  );
  editor.view.focus();
  return true;
}

/**
 * Build a bottom-up ordered batch instruction for Binder's `AgentTurn`.
 * Sorting bottom-up guarantees earlier edits never shift block positions of remaining items.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-155
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LiveEditQueueItemsAndDocPath | out=EditQueuePromptText | does_not=own_decision
 */
export function buildEditQueuePrompt(entries: LiveEditQueueItem[], docPath: string): string {
  const ordered = [...entries].sort(
    (a, b) => b.target.startIndex - a.target.startIndex || b.target.from - a.target.from,
  );
  const lines = ordered.map((entry, idx) => {
    const anchor =
      entry.target.blockIds.length > 0
        ? `blockId=${entry.target.blockIds.join(",")}`
        : `Block ${entry.target.startIndex}`;
    const instruction = entry.item.instruction.trim() || "请按上下文优化此段表达";
    return `${idx + 1}. [${anchor}] 原文摘录：「${truncateExcerpt(entry.target.excerpt, 160)}」\n   修改要求：${instruction}`;
  });
  return [
    `请对当前文档（${docPath}）中用户标记的以下 ${ordered.length} 处选区按顺序（已自底向上排列）生成统一修改建议，不要改动未提及的段落：`,
    "",
    ...lines,
  ].join("\n");
}
