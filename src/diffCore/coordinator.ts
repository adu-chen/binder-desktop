import type { DiffView } from "../store/deStore";
import { getDiffHostAdapter, resolveDiffHostKindForDiff } from "./hostRegistry";
import { collectRichBlockAnchorIds, deriveDiffAnchor, type DiffHostAdapter, type HostRollbackResult } from "./types";

/**
 * @GOV
 * codes:    BR-DE-DATA-001-API-DE-DE-DIFF-023, BR-DE-DATA-003-API-DE-DE-DIFF-023, BR-DE-STATE-001-API-DE-DE-DIFF-023, BR-SYS-STATE-008-API-DE-DE-DIFF-023
 * type:     API
 * chain:    DE-DIFF, ED-EDIT
 * rules:    BR-DE-DATA-001, BR-DE-DATA-003, BR-DE-STATE-001, BR-SYS-STATE-008
 * term_ref: TERM-DE-001, TERM-DE-003
 * boundary: in=PendingDiffCollectionAndActiveDocContext | out=ThreeTierDiffOverlapAnalysisAndLifoRollbackGuardDecision | does_not=mutate_document_or_call_ipc | consumer=BR-DE-DATA-003
 */

export interface DiffOverlapDescriptor {
  targetKeys: string[];
  isFullDocument: boolean;
}

/** 局部重叠 vs 完全覆盖分类（Wave 2 · F1）：防止单块重叠吞掉前序多操作卡的未重叠修改与回滚基线。 */
export type DiffOverlapRelation = "disjoint" | "partial" | "full_superseded";

export interface DiffOverlapAnalysis {
  relation: DiffOverlapRelation;
  overlappingKeys: string[];
  residualKeys: string[];
}

/**
 * 提取 DiffCard 在冲突/重叠失效检测中的目标块 ID 列表（向后兼容 v1 全部 7 种 patchKind）。
 * 同时被 Editor.tsx 与 deService.ts 共享，避免双份实现漂移。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-001
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffView | out=TargetBlockIdList | does_not=own_decision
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
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-002
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffView | out=DiffOverlapDescriptor | does_not=own_decision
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
  const keys = [...blockIds];
  if (diff.patchKind === "ude_batch" && diff.udeBatchPayload?.affectedDomains?.length) {
    for (const domain of diff.udeBatchPayload.affectedDomains) {
      const clean = typeof domain === "string" ? domain.trim() : "";
      if (clean && clean !== "body") {
        const domainKey = `ude:domain:${clean}`;
        if (!keys.includes(domainKey)) keys.push(domainKey);
      }
    }
  }
  return {
    targetKeys: keys,
    isFullDocument: keys.length === 0 && anchor.kind === "document_scope",
  };
}

/**
 * 精细重叠分析（Wave 2 · F1）：
 * - `disjoint`：目标完全不相交，前卡不受影响；
 * - `partial`：仅局部目标相交且前卡仍有未覆盖残余目标（`residualKeys.length > 0`），
 *   严禁将前卡整张标为 `superseded`，必须保留前卡为活跃 `pending` 以守住残余修改裁决权与 LIFO 完整回滚基线；
 * - `full_superseded`：后卡为整文档替换，或前卡全部目标均已被后卡（含累计局部覆盖）完全覆盖，
 *   可安全将前卡转入 `expired(superseded_by_diff)`。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-003-QUERY-DE-DE-DIFF-004
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-003
 * boundary: in=CandidateDiffViewAndTargetKeys | out=OverlapAnalysis | does_not=own_decision
 */
export function analyzeDiffOverlap(
  candidate: DiffView,
  targetKeys: readonly string[],
  isFullDocumentReplace = false,
): DiffOverlapAnalysis {
  const candidateDesc = computeDiffOverlapDescriptor(candidate);
  if (isFullDocumentReplace) {
    return {
      relation: "full_superseded",
      overlappingKeys: [...candidateDesc.targetKeys],
      residualKeys: [],
    };
  }
  if (candidate.patchKind === "replace_document" || candidateDesc.isFullDocument) {
    if (targetKeys.length === 0) {
      return { relation: "disjoint", overlappingKeys: [], residualKeys: [...candidateDesc.targetKeys] };
    }
    return {
      relation: "full_superseded",
      overlappingKeys: [...targetKeys],
      residualKeys: [],
    };
  }
  if (targetKeys.length === 0 || candidateDesc.targetKeys.length === 0) {
    return {
      relation: "disjoint",
      overlappingKeys: [],
      residualKeys: [...candidateDesc.targetKeys],
    };
  }
  const incomingSet = new Set(targetKeys);
  const overlappingKeys = candidateDesc.targetKeys.filter((key) => incomingSet.has(key));
  if (overlappingKeys.length === 0) {
    return {
      relation: "disjoint",
      overlappingKeys: [],
      residualKeys: [...candidateDesc.targetKeys],
    };
  }
  const cumulativeCovered = new Set<string>([
    ...(candidate.supersededTargetKeys ?? []),
    ...overlappingKeys,
  ]);
  const residualKeys = candidateDesc.targetKeys.filter((key) => !cumulativeCovered.has(key));
  if (residualKeys.length === 0) {
    return {
      relation: "full_superseded",
      overlappingKeys,
      residualKeys: [],
    };
  }
  return {
    relation: "partial",
    overlappingKeys,
    residualKeys,
  };
}

/**
 * G-5 LIFO 乱序回滚守卫（DIFF-P1-03）：
 * 活跃文档上采用整篇快照回滚的卡片（ude_batch / replace_document / style_ops / table_ops / image_ops），
 * 若同文档后续已有已应用卡片，禁止乱序回滚先序卡以免静默抹掉后序卡。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-QUERY-DE-DE-DIFF-008
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=ActiveDiffState | out=LifoGuardResult | does_not=own_db_truth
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

export interface DraftRollbackResult extends HostRollbackResult {
  /** block=仅恢复锚点区间；document=整篇恢复（既有行为）。 */
  scope: "block" | "document";
}

/**
 * 统一草稿回滚入口（ED-TXT-2-SCALE-DIFF-01）：优先走宿主的锚点局部回滚；宿主未实现或锚点不受支持时
 * 回退既有整文档回滚。调用方（如 DE reject 流程）可按 result.scope 记录实际回滚粒度。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-318
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffId | out=RolledBackDraft | effect=memory | does_not=own_db_truth
 */
export function rollbackDiffDraft(diff: DiffView, baseContent: string): DraftRollbackResult {
  const relPath = typeof diff.relPath === "string" ? diff.relPath.trim() : "";
  if (!relPath) return { ok: false, reason: "REL_PATH_MISSING", scope: "document" };
  const adapter = getDiffHostAdapter(resolveDiffHostKindForDiff(diff));
  if (!adapter) return { ok: false, reason: "HOST_UNAVAILABLE", scope: "document" };
  const anchor = deriveDiffAnchor(diff);
  if (anchor.kind === "text_line" && adapter.rollbackBlockDraft) {
    return { ...adapter.rollbackBlockDraft(relPath, baseContent, anchor), scope: "block" };
  }
  if (adapter.rollbackDocumentDraft) {
    return { ...adapter.rollbackDocumentDraft(relPath, baseContent), scope: "document" };
  }
  return { ok: false, reason: "NO_ROLLBACK", scope: "document" };
}

/** 解析并尝试通过已注册宿主适配器执行原地草稿整文档回滚。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-QUERY-DE-DE-DIFF-009
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffCard | out=ReadyHostAdapterOrNull | does_not=own_db_truth
 */
export function resolveReadyHostAdapterForDiff(
  diff: Pick<DiffView, "hostKind" | "relPath" | "anchor">,
  relPath: string,
): DiffHostAdapter | null {
  const hostKind = resolveDiffHostKindForDiff(diff);
  const adapter = getDiffHostAdapter(hostKind);
  if (!adapter || !adapter.isReady(relPath)) return null;
  return adapter;
}
