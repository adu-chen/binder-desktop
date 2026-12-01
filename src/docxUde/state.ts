import type { JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { applySingleBlockOrObjectOperation } from "./blockAndObjectOps";
import { computeDocContentHash } from "./fingerprint";
import { createHeadlessEditorState, createUniversalDocxSchema, parsePmDocFromJson } from "./schema";
import {
  applySingleSideDomainOperation,
  cloneSideState,
  createDefaultSideState,
  type BodyBatchRunner,
} from "./sideDomains";
import { planAndApplySpanOperations } from "./spanOps";
import type {
  DocxUniversalState,
  UdeBlockAndObjectOperation,
  UdeCommitResult,
  UdeDiffHighlight,
  UdeInverseSnapshot,
  UdeOperation,
  UdeSideDomainOperation,
  UdeSideState,
  UdeSpanOperation,
  UdeTransactionRequest,
} from "./types";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-135, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-135
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * boundary: in=DocxUniversalStateAndTransactionRequest | out=AtomicUdeCommitResultOrStaleDiagnostic | does_not=write_disk_or_mount_dom
 */

export interface CreateUniversalStateOptions {
  schema?: Schema;
  docRevision?: number;
  sideState?: Partial<UdeSideState>;
}

/** 从 PM JSON 与可选的非内容域状态创建不可变的 `DocxUniversalState` 容器（零 DOM）。 */
export function createUniversalState(
  pmJson: JSONContent,
  options: CreateUniversalStateOptions = {},
): DocxUniversalState {
  const schema = options.schema ?? createUniversalDocxSchema();
  const editorState = createHeadlessEditorState(pmJson, schema);
  const sideState = createDefaultSideState(options.sideState);
  const contentHash = computeDocContentHash(editorState.doc, sideState as unknown as Record<string, unknown>);
  return {
    schema,
    editorState,
    docRevision: options.docRevision ?? 1,
    contentHash,
    sideState,
  };
}

/** 从已有 ProseMirror `EditorState`（例如活跃 TipTap 编辑器）包装 `DocxUniversalState`。 */
export function wrapEditorStateAsUniversalState(
  editorState: EditorState,
  docRevision = 1,
  sideState?: Partial<UdeSideState>,
): DocxUniversalState {
  const normalizedSide = createDefaultSideState(sideState);
  const contentHash = computeDocContentHash(editorState.doc, normalizedSide as unknown as Record<string, unknown>);
  return {
    schema: editorState.schema,
    editorState,
    docRevision,
    contentHash,
    sideState: normalizedSide,
  };
}

function isSpanBatchOp(op: UdeOperation): op is UdeSpanOperation {
  return op.op.startsWith("span.") || op.op === "block.merge";
}

function isBodyBlockOrObjectOp(op: UdeOperation): op is UdeBlockAndObjectOperation {
  return (
    op.op.startsWith("block.")
    || op.op.startsWith("table.")
    || op.op.startsWith("object.")
    || op.op.startsWith("protected.")
  ) && op.op !== "block.merge";
}

const runBodyBatch: BodyBatchRunner = (editorState, operations) => {
  let working = editorState;
  const affectedSet = new Set<string>();
  const highlights: UdeDiffHighlight[] = [];
  if (operations.every(isSpanBatchOp)) {
    const applied = planAndApplySpanOperations(working, operations);
    if (!applied.ok) return applied;
    working = working.apply(applied.tr);
    for (const id of applied.affectedBlockIds) affectedSet.add(id);
    highlights.push(...applied.highlights);
  } else {
    for (const op of operations) {
      if (isSpanBatchOp(op)) {
        const applied = planAndApplySpanOperations(working, [op]);
        if (!applied.ok) return applied;
        working = working.apply(applied.tr);
        for (const id of applied.affectedBlockIds) affectedSet.add(id);
        highlights.push(...applied.highlights);
      } else {
        const applied = applySingleBlockOrObjectOperation(working, op);
        if (!applied.ok) return applied;
        working = working.apply(applied.tr);
        for (const id of applied.affectedBlockIds) affectedSet.add(id);
        highlights.push(applied.highlight);
      }
    }
  }
  return { ok: true, nextEditorState: working, affectedBlockIds: [...affectedSet], highlights };
};

/**
 * UDE 复合事务协调器（Composite Transaction Coordinator）：
 * - 前置双层乐观锁校验（`expectedRevision` + `expectedContentHash`）；
 * - 支持正文（字符级/块/表/对象）与 8 大非内容域（D1–D8）在同一次事务内任意混合编排；
 * - 任一操作失败则整批次零写入，成功产出包含 `doc + sideState` 的完整 `inverseSnapshot`。
 */
export function executeUdeTransaction(
  state: DocxUniversalState,
  request: UdeTransactionRequest,
): UdeCommitResult {
  const commitMode = request.commitMode ?? "apply";

  if (request.expectedRevision !== undefined && request.expectedRevision !== state.docRevision) {
    return {
      ok: false,
      error: {
        code: "STALE_DOCUMENT",
        message: `文档版本已更新（期望 rev=${request.expectedRevision}，当前 rev=${state.docRevision}）`,
        reason: "revision_mismatch",
        currentRevision: state.docRevision,
        currentContentHash: state.contentHash,
      },
    };
  }

  if (request.expectedContentHash !== undefined && request.expectedContentHash !== state.contentHash) {
    return {
      ok: false,
      error: {
        code: "STALE_DOCUMENT",
        message: `文档内容哈希已变化（期望 ${request.expectedContentHash}，当前 ${state.contentHash}）`,
        reason: "content_hash_mismatch",
        currentRevision: state.docRevision,
        currentContentHash: state.contentHash,
      },
    };
  }

  const inverseSnapshot: UdeInverseSnapshot = {
    doc: state.editorState.doc.toJSON() as JSONContent,
    sideState: cloneSideState(state.sideState),
  };

  if (request.operations.length === 0) {
    return {
      ok: true,
      commitMode,
      prevRevision: state.docRevision,
      nextRevision: state.docRevision,
      contentHash: state.contentHash,
      nextState: state,
      affectedBlockIds: [],
      affectedDomains: [],
      highlights: [],
      inverseSnapshot,
    };
  }

  let workingEditorState = state.editorState;
  let workingSideState = cloneSideState(state.sideState);
  const affectedBlockSet = new Set<string>();
  const affectedDomainSet = new Set<string>();
  const highlights: UdeDiffHighlight[] = [];

  if (request.operations.every(isSpanBatchOp)) {
    const applied = planAndApplySpanOperations(workingEditorState, request.operations);
    if (!applied.ok) return { ok: false, error: applied.error };
    workingEditorState = workingEditorState.apply(applied.tr);
    for (const id of applied.affectedBlockIds) affectedBlockSet.add(id);
    highlights.push(...applied.highlights);
  } else {
    for (const op of request.operations) {
      if (isSpanBatchOp(op)) {
        const applied = planAndApplySpanOperations(workingEditorState, [op]);
        if (!applied.ok) return { ok: false, error: applied.error };
        workingEditorState = workingEditorState.apply(applied.tr);
        for (const id of applied.affectedBlockIds) affectedBlockSet.add(id);
        highlights.push(...applied.highlights);
      } else if (isBodyBlockOrObjectOp(op)) {
        const applied = applySingleBlockOrObjectOperation(workingEditorState, op);
        if (!applied.ok) return { ok: false, error: applied.error };
        workingEditorState = workingEditorState.apply(applied.tr);
        for (const id of applied.affectedBlockIds) affectedBlockSet.add(id);
        highlights.push(applied.highlight);
      } else {
        const applied = applySingleSideDomainOperation(
          workingEditorState,
          workingSideState,
          op as UdeSideDomainOperation,
          runBodyBatch,
        );
        if (!applied.ok) return { ok: false, error: applied.error };
        workingEditorState = applied.nextEditorState;
        workingSideState = applied.nextSideState;
        for (const id of applied.affectedBlockIds) affectedBlockSet.add(id);
        for (const dom of applied.affectedDomains) affectedDomainSet.add(dom);
        highlights.push(applied.highlight);
      }
    }
  }

  const nextContentHash = computeDocContentHash(
    workingEditorState.doc,
    workingSideState as unknown as Record<string, unknown>,
  );
  const nextRevision = commitMode === "apply" ? state.docRevision + 1 : state.docRevision;
  const nextState: DocxUniversalState = {
    schema: state.schema,
    editorState: workingEditorState,
    docRevision: nextRevision,
    contentHash: nextContentHash,
    sideState: workingSideState,
  };

  return {
    ok: true,
    commitMode,
    prevRevision: state.docRevision,
    nextRevision,
    contentHash: nextContentHash,
    nextState,
    affectedBlockIds: [...affectedBlockSet],
    affectedDomains: [...affectedDomainSet],
    highlights,
    inverseSnapshot,
  };
}

/** 根据 `inverseSnapshot` 将正文与全部 8 大非内容域原子精确回滚到事务前状态。 */
export function rollbackUdeTransaction(
  state: DocxUniversalState,
  inverseSnapshot: UdeInverseSnapshot,
): DocxUniversalState {
  const restoredDoc = parsePmDocFromJson(inverseSnapshot.doc, state.schema);
  const restoredEditorState = EditorState.create({ schema: state.schema, doc: restoredDoc });
  const restoredSide = cloneSideState(inverseSnapshot.sideState);
  const contentHash = computeDocContentHash(
    restoredEditorState.doc,
    restoredSide as unknown as Record<string, unknown>,
  );
  return {
    schema: state.schema,
    editorState: restoredEditorState,
    docRevision: state.docRevision + 1,
    contentHash,
    sideState: restoredSide,
  };
}
