import type { DiffView } from "../store/deStore";
import { getDiffHostAdapter, resolveDiffHostKindForDiff } from "./hostRegistry";
import { collectRichBlockAnchorIds, deriveDiffAnchor, type DiffHostAdapter } from "./types";

/**
 * @GOV
 * codes:    BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023
 * type:     API
 * chain:    DE-DIFF, ED-EDIT
 * rules:    BR-DE-DATA-001, BR-DE-STATE-001, BR-SYS-STATE-008
 * term_ref: TERM-DE-001, TERM-DE-003
 * boundary: in=PendingDiffCollectionAndActiveDocContext | out=OverlapTargetKeysAndLifoRollbackGuardDecision | does_not=mutate_document_or_call_ipc
 */

export interface DiffOverlapDescriptor {
  targetKeys: string[];
  isFullDocument: boolean;
}

/**
 * 提取 DiffCard 在冲突/重叠失效检测中的目标块 ID 列表（向后兼容 v1 全部 7 种 patchKind）。
 * 同时被 Editor.tsx 与 deService.ts 共享，避免双份实现漂移。
 */
export function extractDiffTargetBlockIds(diff: DiffView): string[] {
  const ids = new Set<string>(collectRichBlockAnchorIds(diff));
  if (diff.tableOpsPayload?.tableId?.trim()) {
    ids.add(diff.tableOpsPayload.tableId.trim());
  }
  return [...ids];
}

/**
 * 计算跨宿主重叠判定键（支持 rich_block / html_dom / sheet_range / pptx_shape / document_scope）。
 */
export function computeDiffOverlapDescriptor(diff: DiffView): DiffOverlapDescriptor {
  if (diff.patchKind === "replace_document") {
    return { targetKeys: [], isFullDocument: true };
  }
  const anchor = deriveDiffAnchor(diff);
  if (anchor.kind === "html_dom") {
    const keys = [anchor.primarySid, ...(anchor.fallbackSids ?? [])]
      .filter((sid) => typeof sid === "number" && Number.isFinite(sid) && sid > 0)
      .map((sid) => `html:sid:${sid}`);
    return { targetKeys: keys, isFullDocument: keys.length === 0 };
  }
  if (anchor.kind === "text_line") {
    const keys: string[] = [];
    const start = Math.max(1, anchor.startLine);
    const end = Math.max(start, anchor.endLine);
    for (let ln = start; ln <= Math.min(end, start + 64); ln += 1) {
      keys.push(`plain:L${ln}`);
    }
    return { targetKeys: keys, isFullDocument: false };
  }
  if (anchor.kind === "sheet_range") {
    return {
      targetKeys: [`sheet:${anchor.sheetId}:${anchor.rangeA1}`],
      isFullDocument: false,
    };
  }
  if (anchor.kind === "pptx_shape") {
    const key = anchor.shapeId
      ? `pptx:${anchor.slideId ?? anchor.slideIndex}:${anchor.shapeId}`
      : `pptx:${anchor.slideId ?? anchor.slideIndex}`;
    return { targetKeys: [key], isFullDocument: false };
  }
  const blockIds = extractDiffTargetBlockIds(diff);
  return {
    targetKeys: blockIds,
    isFullDocument: blockIds.length === 0 && anchor.kind === "document_scope",
  };
}

/** 判断两张同文档 DiffCard 是否存在重叠冲突。 */
export function doDiffsOverlap(
  candidate: DiffView,
  targetKeys: readonly string[],
  isFullDocumentReplace = false,
): boolean {
  if (isFullDocumentReplace || candidate.patchKind === "replace_document") {
    return true;
  }
  if (targetKeys.length === 0) return false;
  const targetSet = new Set(targetKeys);
  const candidateDesc = computeDiffOverlapDescriptor(candidate);
  if (candidateDesc.isFullDocument) return true;
  return candidateDesc.targetKeys.some((key) => targetSet.has(key));
}

/**
 * G-5 LIFO 乱序回滚守卫（DIFF-P1-03）：
 * 活跃文档上采用整篇快照回滚的卡片（ude_batch / replace_document / style_ops / table_ops / image_ops），
 * 若同文档后续已有已应用卡片，禁止乱序回滚先序卡以免静默抹掉后序卡。
 */
export function checkActiveWholeDocLifoGuard(
  allDiffs: readonly DiffView[],
  diff: DiffView | undefined,
  openPath: string | null,
): { ok: true } | { ok: false; errorCode: "ED_DRAFT_ROLLBACK_OUT_OF_ORDER" } {
  const activeWholeDocRollback = Boolean(
    diff?.draftApplied
    && diff.relPath
    && diff.relPath === openPath
    && !diff.blockOpsPayload
    && (
      diff.patchKind === "ude_batch"
      || diff.patchKind === "replace_document"
      || diff.styleOpsPayload?.length
      || diff.tableOpsPayload
      || diff.imageOpsPayload
    ),
  );
  if (!activeWholeDocRollback || !diff?.relPath) {
    return { ok: true };
  }
  const myIdx = allDiffs.findIndex((x) => x.diffId === diff.diffId);
  const hasLaterAppliedCard = myIdx >= 0 && allDiffs.slice(myIdx + 1).some(
    (other) => other.relPath === diff.relPath && other.draftApplied && (other.state === "pending" || other.state === "accepted"),
  );
  if (hasLaterAppliedCard) {
    return { ok: false, errorCode: "ED_DRAFT_ROLLBACK_OUT_OF_ORDER" };
  }
  return { ok: true };
}

/** 解析并尝试通过已注册宿主适配器执行原地草稿整文档回滚。 */
export function resolveReadyHostAdapterForDiff(
  diff: Pick<DiffView, "hostKind" | "relPath" | "anchor">,
  relPath: string,
): DiffHostAdapter | null {
  const hostKind = resolveDiffHostKindForDiff(diff);
  const adapter = getDiffHostAdapter(hostKind);
  if (!adapter || !adapter.isReady(relPath)) return null;
  return adapter;
}
