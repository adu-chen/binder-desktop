import { emitBinderEvent } from "./binderEvents";
import { invoke } from "@tauri-apps/api/core";
import {
  canRetryDiffError,
  deStore,
  resolveProposalBatchCohort,
  type DiffView,
  type ExpiredReason,
} from "../store/deStore";
import { agStore } from "../store/agStore";
import { edStore } from "../store/edStore";
import { closeStore } from "../store/closeStore";
import { tabsStore } from "../store/tabsStore";
import { openDocument, persistSessionSnapshot, reclaimHeadlessSessionIfClean } from "./edService";
import { loadDocs } from "./wsService";
import { agentResolvePptxCard, type PptxReviewCard } from "./docServicePptx";
import { acceptXlsxProposal, rejectXlsxProposal, type XlsxProposal } from "./xlsxService";
import { syncXlsxRustSession } from "../xlsxEngine/v2SessionStore";
import { applyEditOps, getActiveDocumentContent, getActiveEditor } from "./edLocate";
import type { DocumentImageSnapshot } from "./edImageOps";
import {
  applyStructuredBlockOperations,
  validateStructuredBlockOperations,
} from "./edBlockOps";
import {
  commitRichDocOpenSessionPreview,
  previewRichDocOpenSessionDiff,
  restoreRichDocUdeSideDomains,
  reverseRichDocInactiveBlockDiff,
} from "./edRichDocDiffRuntime";
import { updateDocxV2PmDoc } from "../docxEngine/v2SessionStore";
import {
  acceptHtmlUdeProposal,
  getHtmlUdeSession,
  rejectHtmlUdeProposal,
  replayHtmlJournal,
  upsertHtmlUdeSession,
} from "../htmlUde";
import { parseMarkdownForEditing } from "../components/ed/markdown/markdownCodec";
import type { JSONContent } from "@tiptap/core";
import { captureWorkspaceScope } from "./agWorkspaceRuntime";
import { devTrace } from "./feDevLog";
import {
  analyzeDiffOverlap,
  checkActiveWholeDocLifoGuard,
  computeDiffOverlapDescriptor,
  extractDiffTargetBlockIds,
  getDiffHostAdapter,
  resolveDiffHostKindForDiff,
  resolveReadyHostAdapterForDiff,
  rollbackDiffDraft,
  type DiffAnchor,
  type DiffHostKind,
} from "../diffCore";

export { extractDiffTargetBlockIds };

/**
 * DE 模块 Service（X-SEQ-002）：diff 生成/裁决经 dispatch 信封触达后端（PI-BE-02 的 de.*）。
 * 当前编辑器草稿 diff 的 accepted 只确认裁决态，落盘归 ED→WS save；后台 text/html diff 保留旧 apply 路径。
 * 示例修改入口用确定性本地变换绕过仍是桩的 AG 模型，使 DE→WS 落盘链端到端可演示。
 */

interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}

let seq = 0;
async function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `de-${Date.now()}-${(seq += 1)}`, params };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response.error) throw response.error;
  if (response.result === undefined) {
    throw { code: "IPC_EMPTY_RESULT", message: `${command} 无返回`, retriable: false, reauth_required: false };
  }
  return response.result;
}

const snippet = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n)}…` : s);
// 2026-11-27（DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01）：常规未打开文档（含 BDocx/MD/TXT/HTML）统一经 headless_session 进入 LogicalState，
// 仅无前端编辑模型的后台格式保留 background 路径并强制 base_disk_hash 冲突校验。
const errMsg = (e: unknown) => {
  const x = e as { code?: string; message?: string };
  return x?.code ? `[${x.code}] ${x.message ?? ""}` : String(e);
};

interface PendingDiffDto {
  diff_id: string;
  target: { rel_path: string };
  status: "pending" | "accepted" | "rejected" | "expired";
  effect_status?: "not_applicable" | "awaiting_save" | "saved" | "discarded_on_abnormal_exit";
  terminal_reason?: string | null;
  created_at: number;
  projection?: {
    proposal_batch_id?: string;
    group_index?: number;
    group_count?: number;
    patch_kind?: DiffView["patchKind"];
    host_kind?: DiffHostKind | null;
    anchor?: DiffAnchor | null;
    block_id?: string | null;
    block_index?: number | null;
    before_text?: string;
    after_text?: string;
    location_label?: string;
    draft_mode?: DiffView["draftMode"];
    snapshot_source?: DiffView["snapshotSource"];
    base_session_version?: number | null;
    base_content_hash?: string | null;
    ude_batch?: unknown;
  };
}

export interface DiffDetailDto extends PendingDiffDto {
  projection?: {
    proposal_batch_id?: string;
    group_index?: number;
    group_count?: number;
    patch_kind?: "replace_block" | "block_ops" | "replace_document" | "style_ops" | "table_ops" | "image_ops" | "ude_batch" | "pptx_operation";
    host_kind?: DiffHostKind | null;
    anchor?: DiffAnchor | null;
    block_id?: string | null;
    block_index?: number | null;
    before_text?: string;
    after_text?: string;
    location_label?: string;
    draft_mode?: "current_editor" | "open_session" | "headless_session" | "background";
    snapshot_source?: "active_editor" | "active_editor_session" | "open_editor_session" | "headless_editor_session" | "disk_snapshot";
    base_session_version?: number | null;
    base_content_hash?: string | null;
    style_ops?: unknown;
    block_ops?: unknown;
    table_ops?: unknown;
    image_ops?: unknown;
    ude_batch?: unknown;
    image_before?: unknown;
    image_after?: unknown;
    image_affected_block_ids?: unknown;
  };
}

function replaceTextBlock(content: string, blockIndex: number | undefined, nextText: string): string | null {
  if (blockIndex === undefined || blockIndex < 0) return null;
  // 审计修复（2026-07-24）：统一换行符为 \n，防止 \r\n 导致 split 偏移
  const normalized = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split("\n");
  if (blockIndex >= blocks.length) return null;
  blocks[blockIndex] = nextText;
  return blocks.join("\n");
}

function applyOpenSessionPatch(diff: DiffView, content: string, editFormat: string, contentFormat: string): string | null {
  if (diff.patchKind === "block_ops" || diff.patchKind === "style_ops" || diff.patchKind === "table_ops" || diff.patchKind === "image_ops" || diff.patchKind === "ude_batch") return null;
  // 非激活 Markdown WYSIWYG 会话（contentFormat=html）：replace_document 经同一 Codec 解析为安全 HTML LogicalState。
  if (editFormat === "markdown" && contentFormat === "html") {
    if (diff.patchKind !== "replace_document") return null;
    const parsed = parseMarkdownForEditing(diff.after);
    return parsed.ok && parsed.html ? parsed.html : null;
  }
  // html_file 在无头/纯源码态下 contentFormat === "text"，应允许按文本行/整文档补丁应用。
  const isRich = contentFormat === "html" || editFormat === "html";
  if (isRich) return null;
  if (diff.patchKind === "replace_document") return diff.after;
  if (diff.patchKind === "replace_block") {
    const index = typeof diff.blockIndex === "number" ? diff.blockIndex : undefined;
    return replaceTextBlock(content, index, diff.after);
  }
  return null;
}

function resolveTurnSessionForDiff(
  diffId: string,
  supersededByDiffId?: string,
  explicit?: { turnId?: string; sessionId?: string },
): { turnId?: string; sessionId?: string } {
  const diffs = deStore.getSnapshot().diffs;
  const target = diffs.find((d) => d.diffId === diffId);
  const superseding = supersededByDiffId
    ? diffs.find((d) => d.diffId === supersededByDiffId)
    : undefined;
  const agSnap = agStore.getSnapshot();
  const sessionId =
    explicit?.sessionId?.trim()
    || target?.sessionId?.trim()
    || superseding?.sessionId?.trim()
    || agSnap.activeTurn?.sessionId?.trim()
    || agSnap.activeSessionId?.trim()
    || undefined;
  const turnId =
    explicit?.turnId?.trim()
    || target?.turnId?.trim()
    || superseding?.turnId?.trim()
    || (sessionId ? agSnap.activeTurns[sessionId]?.trim() : undefined)
    || agSnap.activeTurn?.turnId?.trim()
    || undefined;
  return { turnId, sessionId };
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-312
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffIdAndReason | out=ExpiredDiff | effect=memory | does_not=own_db_truth
 */
export async function expireDiff(
  diffId: string,
  reason: ExpiredReason,
  errorCode: string,
  isCurrent?: () => boolean,
  options?: { supersededByDiffId?: string; turnId?: string; sessionId?: string },
): Promise<void> {
  const supersededByDiffId = options?.supersededByDiffId?.trim() || undefined;
  const { turnId, sessionId } = resolveTurnSessionForDiff(diffId, supersededByDiffId, options);
  try {
    await callCommand("de.expire_diff", {
      diffId,
      reason: supersededByDiffId ? "superseded_by_diff" : errorCode,
      ...(supersededByDiffId ? { supersededByDiffId } : {}),
      ...(turnId ? { turnId } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
  } catch (e) {
    console.error(`de.expire_diff failed ${errMsg(e)}`);
  }
  if (isCurrent && !isCurrent()) return;
  deStore.expireLocal(diffId, {
    expiredReason: reason,
    errorCode,
    ...(supersededByDiffId
      ? {
          supersededByDiffId,
          terminalReason: `superseded_by_diff:${supersededByDiffId}`,
        }
      : {}),
  });
}

/**
 * 块级重叠分级处理（F4 决策 D5=B + Wave 2 F1 非重叠残余保留）：
 * - `full_superseded`（后卡整篇替换，或前卡全部目标均已被后卡/累计覆盖）：前卡立即转 `expired(superseded_by_diff)`
 *   并记录 `diff.superseded` 与因果链；
 * - `partial`（仅局部目标重叠且前卡仍有未覆盖的非重叠残余目标）：**严禁吞掉前卡**，保持前卡活跃 `pending`
 *   及完整回滚基线，仅标注已重叠键与残余键并记录 `diff.partial_overlap_retained`，确保「全部接受/全部拒绝」
 *   与 LIFO 完整回滚覆盖全部未落盘修改；
 * - `disjoint`：互不重叠的独立块并存。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-313
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=RelPathAndRange | out=ExpiredOverlappingDiffs | effect=memory | does_not=own_db_truth
 */
export async function expireOverlappingPendingDiffs(
  relPath: string,
  exceptDiffIds: string[],
  targetBlockIds: string[],
  isFullDocumentReplace = false,
  isCurrent?: () => boolean,
): Promise<void> {
  const exceptSet = new Set(exceptDiffIds);
  const supersedingDiffId = exceptDiffIds[0]?.trim() || undefined;
  const diffs = deStore.getSnapshot().diffs;
  const supersedingDiff = supersedingDiffId
    ? diffs.find((x) => x.diffId === supersedingDiffId)
    : undefined;
  const enrichedKeys = Array.from(
    new Set([
      ...targetBlockIds,
      ...(supersedingDiff ? computeDiffOverlapDescriptor(supersedingDiff).targetKeys : []),
    ]),
  );
  if (!isFullDocumentReplace && enrichedKeys.length === 0) return;

  for (const d of diffs) {
    if (isCurrent && !isCurrent()) return;
    if (exceptSet.has(d.diffId)) continue;
    if (d.relPath !== relPath || d.state !== "pending") continue;
    const analysis = analyzeDiffOverlap(d, enrichedKeys, isFullDocumentReplace);
    if (analysis.relation === "disjoint") continue;

    const { turnId, sessionId } = resolveTurnSessionForDiff(d.diffId, supersedingDiffId);

    if (analysis.relation === "partial") {
      const nextSupersededKeys = Array.from(
        new Set([...(d.supersededTargetKeys ?? []), ...analysis.overlappingKeys]),
      );
      const nextOverlapIds = supersedingDiffId
        ? Array.from(new Set([...(d.partialOverlapByDiffIds ?? []), supersedingDiffId]))
        : (d.partialOverlapByDiffIds ?? []);
      deStore.attachMeta(d.diffId, {
        supersededTargetKeys: nextSupersededKeys,
        residualTargetKeys: analysis.residualKeys,
        partialOverlapByDiffIds: nextOverlapIds,
      });
      devTrace(
        "DE_DIFF",
        "INFO",
        "diff.partial_overlap_retained",
        `pending diff ${d.diffId} retained (${analysis.residualKeys.length} residual targets after partial overlap with ${supersedingDiffId ?? "unknown"})`,
        {
          traceId: turnId,
          sessionId,
          meta: {
            diffId: d.diffId,
            overlappedByDiffId: supersedingDiffId ?? "",
            relPath,
            overlappingKeys: analysis.overlappingKeys.slice(0, 8),
            residualKeyCount: analysis.residualKeys.length,
            residualKeys: analysis.residualKeys.slice(0, 8),
            turnId: turnId ?? "",
          },
        },
      );
      continue;
    }

    devTrace(
      "DE_DIFF",
      "INFO",
      "diff.superseded",
      `pending diff ${d.diffId} superseded by ${supersedingDiffId ?? "unknown"}`,
      {
        traceId: turnId,
        sessionId,
        meta: {
          diffId: d.diffId,
          supersededByDiffId: supersedingDiffId ?? "",
          relPath,
          priorPatchKind: d.patchKind ?? "unknown",
          isFullDocumentReplace,
          overlapKeyCount: analysis.overlappingKeys.length,
          overlapKeys: analysis.overlappingKeys.slice(0, 8),
          turnId: turnId ?? "",
        },
      },
    );
    await expireDiff(
      d.diffId,
      "superseded_by_diff",
      "DE_OVERLAPPING_BLOCK_SUPERSEDED",
      isCurrent,
      { supersededByDiffId: supersedingDiffId, turnId, sessionId },
    );
  }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-DE-DE-DIFF-008
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT
 * rules:    BR-SYS-STATE-008
 * boundary: in=NewProposalBaseAdvanced | out=PriorStalePendingCardsExpired(documentRevisionAdvanced) | does_not=rollback_or_touch_disk | consumer=BR-SYS-STATE-008
 */
/** 显式失效工具（保留给显式冲突/测试）：不再由新 Proposal 生成或预览自动调用。
 * PI-AG-CONTINUATION-13 起，多批 pending 卡并存；旧卡是否可安全裁决由 accept/save 按实际 base 校验。 */
export async function expireStalePendingForPath(
  relPath: string,
  exceptDiffId: string,
  base: { sessionVersion?: number | null; contentHash?: string | null } | null,
): Promise<void> {
  const diffs = deStore.getSnapshot().diffs;
  for (const d of diffs) {
    if (d.diffId === exceptDiffId) continue;
    if (d.relPath !== relPath) continue;
    if (d.state !== "pending") continue;
    const stale =
      (typeof base?.sessionVersion === "number" &&
        typeof d.baseSessionVersion === "number" &&
        d.baseSessionVersion < base.sessionVersion) ||
      (base?.contentHash != null && d.baseContentHash != null && d.baseContentHash !== base.contentHash);
    if (stale) {
      await expireDiff(d.diffId, "document_revision_advanced", "DE_CONSECUTIVE_PROPOSAL_ADVANCED");
    }
  }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-API-DE-DE-DIFF-305
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-SYS-STATE-008
 * boundary: in=DiffIdList | out=LoadedDiffDetailList | does_not=own_diff_decision | consumer=BR-SYS-STATE-008
 */
export async function loadDiffDetails(diffIds: string[]): Promise<DiffDetailDto[]> {
  const ids = Array.from(new Set(diffIds.filter(Boolean)));
  if (!ids.length) return [];
  return callCommand<DiffDetailDto[]>("de.list_diffs", { diffIds: ids });
}

/**
 * D3（BPptx 统一入 deStore 单源投影）：
 * 将 `doc.pptx_agent_list_cards` 返回的 BPptx 提案卡投影到单一 `deStore`，
 * 使 `AgentPanel` `DiffCard`、`PptxEditor` 顶部审阅条、`DiffAllActionsBar` 与 `closeService`
 * 共享同一裁决数据源与终态同步，不再分裂为两套平行业务状态。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-003-EFFECT-DE-DE-DIFF-308
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-003
 * boundary: in=PptxReviewCardList | out=DeStoreProjection | effect=store | does_not=own_pptx_session_truth
 */
export function syncPptxReviewCardsToDeStore(
  relPath: string,
  cards: PptxReviewCard[],
  isOpenSession = true,
): void {
  const existingById = new Map(deStore.getSnapshot().diffs.map((d) => [d.diffId, d]));
  const activeIds = new Set<string>();
  for (const card of cards) {
    activeIds.add(card.diffId);
    const prev = existingById.get(card.diffId);
    const slidePart = card.summary.affectedSlideParts?.[0];
    const slideMatch = slidePart?.match(/slide(\d+)\.xml/i);
    const slideIndex = slideMatch ? Math.max(0, Number.parseInt(slideMatch[1]!, 10) - 1) : 0;
    const shapeId = card.summary.affectedObjectKeys?.[0];
    const opCount = card.summary.opCount ?? 1;
    const batchCount = card.summary.batchCount ?? 1;
    const summaryText = `幻灯片修改（${batchCount} 批 / ${opCount} 项操作）`;
    const anchor: DiffAnchor = {
      kind: "pptx_shape",
      slideIndex,
      ...(slidePart ? { slideId: slidePart } : {}),
      ...(shapeId ? { shapeId } : {}),
    };
    const mappedState: DiffView["state"] = card.status === "expired" ? "expired" : "pending";
    if (!prev) {
      deStore.addDiff({
        diffId: card.diffId,
        turnId: card.turnId || undefined,
        blockId: shapeId ?? slidePart ?? "",
        relPath,
        hostKind: "pptx",
        anchor,
        patchKind: "pptx_operation",
        title: summaryText,
        before: "修改前幻灯片快照",
        after: summaryText,
        locationLabel: `第 ${slideIndex + 1} 页`,
        draftMode: isOpenSession ? "current_editor" : "background",
        draftApplied: isOpenSession && card.status === "pending",
        draftPreviewState: isOpenSession && card.status === "pending" ? "applied" : undefined,
        state: mappedState,
        terminalReason: card.status === "expired" ? "abnormal_exit" : undefined,
      });
    } else if (prev.state === "pending" && card.status === "expired") {
      deStore.expireLocal(card.diffId, {
        expiredReason: "document_revision_advanced",
        terminalReason: "abnormal_exit",
      });
    }
  }
  // 若某张先前在 deStore 中的 pending BPptx 卡已不在服务端 pending 列表中（例如由保存或别处裁决），
  // 由后端 SM-DE-01 广播驱动终态；此处不自行猜测 accepted/rejected，仅确保新建与过期及时同步。
  void activeIds;
}

function formatXlsxSampleSide(sample: Record<string, unknown>, side: "before" | "after"): string {
  const display = sample[side === "before" ? "beforeDisplay" : "afterDisplay"];
  if (typeof display === "string" && display.trim()) return display.trim();
  const direct = sample[side];
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const formula = sample[side === "before" ? "beforeFormula" : "afterFormula"];
  if (typeof formula === "string" && formula.trim()) {
    return formula.startsWith("=") ? formula : `=${formula}`;
  }
  const val = sample[side === "before" ? "beforeValue" : "afterValue"];
  if (val === null || val === undefined) return "（空）";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return String(val);
  if (typeof val === "object") {
    const rec = val as Record<string, unknown>;
    // Rust XlsxCellValue: #[serde(tag = "kind", content = "value", rename_all = "snake_case")]
    if (typeof rec.kind === "string") {
      if (rec.kind === "empty") return "（空）";
      if (rec.kind === "bool") return rec.value ? "TRUE" : "FALSE";
      if (rec.kind === "text" || rec.kind === "number" || rec.kind === "error") {
        return rec.value === undefined || rec.value === null ? "（空）" : String(rec.value);
      }
    }
    if ("Text" in rec) return String(rec.Text ?? "");
    if ("Number" in rec) return String(rec.Number ?? "");
    if ("Bool" in rec) return rec.Bool ? "TRUE" : "FALSE";
    if ("Error" in rec) return String(rec.Error ?? "");
    if ("Empty" in rec) return "（空）";
  }
  return "（空）";
}

/**
 * D2（A-SYS-I-P-05 · BXlsx 统一入 deStore 单源投影）：
 * 将 `de.xlsx_list_proposals` 返回的 BXlsx 提案投影到单一 `deStore`，
 * 使 `AgentPanel` `DiffCard`、`SheetDiffOverlay`、`DiffAllActionsBar` 与 `closeService` 共享同一真源。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-314
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=XlsxProposals | out=SyncedProposals | effect=memory | does_not=own_db_truth
 */
export function syncXlsxProposalsToDeStore(relPath: string, proposals: XlsxProposal[]): void {
  const existingById = new Map(deStore.getSnapshot().diffs.map((d) => [d.diffId, d]));
  for (const prop of proposals) {
    const prev = existingById.get(prop.planId);
    const locationLabel = `${prop.sheetName}!${prop.targetRangeA1}`;
    const anchor: DiffAnchor = {
      kind: "sheet_range",
      sheetId: prop.sheetId,
      sheetName: prop.sheetName,
      rangeA1: prop.targetRangeA1,
    };
    const samples = (prop.samples ?? []) as unknown as Array<Record<string, unknown>>;
    const before = samples.length > 0
      ? samples.slice(0, 4).map((s) => `${String(s.address ?? "")}: ${formatXlsxSampleSide(s, "before")}`).join("；")
      : locationLabel;
    const after = samples.length > 0
      ? samples.slice(0, 4).map((s) => `${String(s.address ?? "")}: ${formatXlsxSampleSide(s, "after")}`).join("；")
      : prop.summary || "工作簿单元格修改";
    const supersededMatch = prop.expiredReason?.startsWith("superseded_by_diff:")
      ? prop.expiredReason.slice("superseded_by_diff:".length).trim()
      : undefined;
    if (!prev) {
      deStore.addDiff({
        diffId: prop.planId,
        blockId: locationLabel,
        relPath,
        hostKind: "sheet",
        anchor,
        patchKind: "xlsx_ops",
        title: prop.summary || "工作簿修改建议",
        before,
        after,
        locationLabel,
        draftMode: "current_editor",
        draftApplied: prop.draftApplied ?? (prop.state === "pending" || prop.state === "accepted"),
        draftPreviewState: (prop.draftApplied ?? (prop.state === "pending" || prop.state === "accepted")) ? "applied" : undefined,
        state: prop.state,
        effectStatus: prop.state === "accepted" ? "awaiting_save" : "not_applicable",
        ...(prop.state === "expired"
          ? {
              expiredReason: supersededMatch ? "superseded_by_diff" : "document_revision_advanced",
              supersededByDiffId: supersededMatch || undefined,
              terminalReason: prop.expiredReason,
            }
          : {}),
      });
    } else if (prev.state !== prop.state) {
      if (prop.state === "accepted") {
        deStore.applyBackendState(prop.planId, "Accepted", true);
      } else if (prop.state === "rejected") {
        deStore.applyBackendState(prop.planId, "Rejected", true);
      } else if (prop.state === "expired") {
        deStore.expireLocal(prop.planId, {
          expiredReason: supersededMatch ? "superseded_by_diff" : "document_revision_advanced",
          supersededByDiffId: supersededMatch || undefined,
          terminalReason: prop.expiredReason,
        });
      }
    }
  }
}

/**
 * D4（事件驱动过期校验 · BR-DE-STATE-002）：
 * 由文档重载/外部变更事件按需调用，不启用后台轮询定时器；仅对后端确认过期的纯后台卡更新本地态。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-QUERY-DE-DE-DIFF-007
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffCard | out=ExpiryState | does_not=own_db_truth
 */
export async function checkPendingDiffExpiry(
  relPath?: string,
  timeoutMs?: number,
): Promise<{ checked: number; expiredDiffIds: string[] }> {
  try {
    const res = await callCommand<{
      checked: number;
      expiredDiffIds: string[];
      reasons?: Record<string, string>;
    }>("de.check_expiry", {
      ...(relPath ? { relPath } : {}),
      ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
    });
    for (const diffId of res.expiredDiffIds ?? []) {
      const reasonRaw = res.reasons?.[diffId];
      const expiredReason: ExpiredReason =
        reasonRaw === "external_file_changed" ? "external_file_changed" : "document_revision_advanced";
      deStore.expireLocal(diffId, {
        expiredReason,
        errorCode: reasonRaw === "external_file_changed" ? "DE_EXTERNAL_FILE_CHANGED" : "DE_EXPIRED_TIMEOUT",
      });
    }
    return { checked: res.checked ?? 0, expiredDiffIds: res.expiredDiffIds ?? [] };
  } catch (e) {
    console.error(`de.check_expiry failed ${errMsg(e)}`);
    return { checked: 0, expiredDiffIds: [] };
  }
}

/**
 * @GOV
 * codes:    BR-DE-DATA-002-EFFECT-DE-DE-DIFF-009
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-002
 * term_ref: TERM-DE-004, TERM-ED-008
 * boundary: in=ImageOperationDiffIdAndBeforeAfterImageSnapshots | out=PersistedImageReviewSnapshotAcknowledgement | effect=IPC-de.update_image_diff_snapshots | does_not=write_document_content_or_change_diff_terminal
 */
export async function persistImageDiffSnapshots(
  diffId: string,
  before: DocumentImageSnapshot[],
  after: DocumentImageSnapshot[],
  affectedBlockIds: string[],
): Promise<void> {
  await callCommand<{ persisted: boolean }>("de.update_image_diff_snapshots", {
    diffId,
    before,
    after,
    affectedBlockIds,
  });
}

/**
 * @GOV
 * codes:    BR-DE-DATA-002-EFFECT-DE-DE-DIFF-304
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-002
 * boundary: in=PersistedDiffQuery | out=PersistedDiffListProjection | effect=store | does_not=write_disk
 */
export async function loadPersistedDiffs(isCurrent?: () => boolean): Promise<void> {
  try {
    const list = await callCommand<PendingDiffDto[]>("de.list_diffs", { status: "pending" });
    if (isCurrent && !isCurrent()) return;
    const existing = new Set(deStore.getSnapshot().diffs.map((d) => d.diffId));
    for (const d of list) {
      if (existing.has(d.diff_id)) continue;
      existing.add(d.diff_id);
      const projection = d.projection;
      const batchId = projection?.proposal_batch_id;
      const groupIndex = projection?.group_index;
      const groupCount = projection?.group_count;
      const validBatch = typeof batchId === "string"
        && Boolean(batchId.trim())
        && Number.isSafeInteger(groupIndex)
        && Number.isSafeInteger(groupCount)
        && (groupIndex ?? 0) >= 1
        && (groupCount ?? 0) >= 1
        && (groupIndex ?? 0) <= (groupCount ?? 0);
      deStore.addDiff({
        diffId: d.diff_id,
        blockId: projection?.block_id ?? "",
        hostKind: projection?.host_kind ?? undefined,
        anchor: projection?.anchor ?? undefined,
        blockIndex: projection?.block_index ?? null,
        relPath: d.target.rel_path,
        locationLabel: projection?.location_label ?? undefined,
        patchKind: projection?.patch_kind,
        draftMode: projection?.draft_mode,
        snapshotSource: projection?.snapshot_source,
        baseSessionVersion: projection?.base_session_version ?? undefined,
        baseContentHash: projection?.base_content_hash ?? undefined,
        title: validBatch
          ? `待裁决修改 ${d.target.rel_path}`
          : `待裁决修改批次信息不可用 ${d.target.rel_path}`,
        before: projection?.before_text ?? "",
        after: projection?.after_text ?? "",
        state: validBatch ? "pending" : "error",
        errorCode: validBatch ? undefined : "DE_PROPOSAL_BATCH_INVALID",
        readonly: !validBatch,
        proposalBatch: validBatch ? {
          id: batchId!,
          groupIndex: groupIndex!,
          groupCount: groupCount!,
        } : undefined,
        udeBatchPayload: projection?.ude_batch && typeof projection.ude_batch === "object" && Array.isArray((projection.ude_batch as Record<string, unknown>).operations)
          ? (projection.ude_batch as NonNullable<DiffView["udeBatchPayload"]>)
          : undefined,
        createdAt: d.created_at,
      });
    }
  } catch (e) {
    console.error(`de.list_diffs failed ${errMsg(e)}`);
  }
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-DE-ED-EDIT-010
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=PendingDiffForExistingInactiveLogicalState | out=ControlledLogicalStatePreviewWithoutAcceptanceOrDiskWrite
 */
export async function applyOpenSessionDiff(diffId: string, isCurrent?: () => boolean): Promise<void> {
  const diff = deStore.getSnapshot().diffs.find((d) => d.diffId === diffId);
  if (!diff || (diff.draftMode !== "open_session" && diff.draftMode !== "headless_session") || diff.state !== "pending") return;
  if (diff.draftApplied) return;
  if (!diff.relPath) {
    await expireDiff(diffId, "block_resolve_failed", "DE_OPEN_SESSION_REL_PATH_MISSING", isCurrent);
    return;
  }
  if (diff.relPath === edStore.getSnapshot().openPath) {
    await expireDiff(diffId, "document_revision_advanced", "DE_OPEN_SESSION_ACTIVE_PATH", isCurrent);
    return;
  }
  if (typeof diff.baseSessionVersion !== "number" || !diff.baseContentHash) {
    await expireDiff(diffId, "document_revision_advanced", "DE_OPEN_SESSION_BASE_MISSING", isCurrent);
    return;
  }
  const session = edStore.getSnapshot().sessions[diff.relPath];
  if (!session || session.content === null) {
    await expireDiff(diffId, "block_resolve_failed", "ED_OPEN_SESSION_REQUIRED", isCurrent);
    return;
  }
  if (diff.patchKind === "style_ops" || diff.patchKind === "table_ops" || diff.patchKind === "image_ops") {
    await expireDiff(diffId, "apply_replace_failed", "ED_OPEN_SESSION_STRUCTURED_OPS_UNSUPPORTED", isCurrent);
    return;
  }

  let nextContent: string | null = null;
  let richPreviewResult: Extract<Awaited<ReturnType<typeof previewRichDocOpenSessionDiff>>, { ok: true }> | null = null;

  // DOCX 2.0 无头/非激活 BDocx 路径：委托 edRichDocDiffRuntime 在 ProseMirror JSON 上执行前向事务
  if (session.editFormat === "html") {
    const preview = await previewRichDocOpenSessionDiff(diff, diff.relPath, session.content);
    if (!preview.ok) {
      await expireDiff(diffId, "block_resolve_failed", preview.errorCode, isCurrent);
      return;
    }
    richPreviewResult = preview;
    nextContent = preview.nextContent;
  } else {
    if (diff.patchKind === "block_ops") {
      await expireDiff(diffId, "apply_replace_failed", "ED_OPEN_SESSION_STRUCTURED_OPS_UNSUPPORTED", isCurrent);
      return;
    }
    nextContent = applyOpenSessionPatch(diff, session.content, session.editFormat, session.contentFormat);
  }

  if (nextContent === null) {
    await expireDiff(diffId, "block_resolve_failed", "ED_OPEN_SESSION_APPLY_FAILED", isCurrent);
    return;
  }
  const applied = edStore.applySessionContent(
    diff.relPath,
    nextContent,
    diff.baseSessionVersion,
    diff.baseContentHash,
  );
  if (!applied.ok) {
    await expireDiff(diffId, "document_revision_advanced", applied.code, isCurrent);
    return;
  }
  if (richPreviewResult) {
    commitRichDocOpenSessionPreview(diff.relPath, richPreviewResult, diff.patchKind);
  }
  if (session.editFormat === "html_file") {
    // SYS-HTML-1-1（D2 / P0-4）：无头/非活动标签应用 HTML diff 后同步推进 htmlUde 会话快照，
    // 防止连续 Agent html_edit 读取旧 base 导致二次覆盖。
    upsertHtmlUdeSession(diff.relPath, nextContent);
  }
  // 审计修复（2026-07-26 · D1）：open_session / headless_session diff 不再 auto-accept。
  await persistSessionSnapshot({
    ...applied.snapshot,
    source: session.isHeadless ? "headless_editor_session" : "open_editor_session",
    sessionMode: session.isHeadless ? "headless" : "ui_tab",
  });
  if (isCurrent && !isCurrent()) return;
  if (richPreviewResult?.udeInverseSnapshot) {
    deStore.attachMeta(diffId, { udeInverseSnapshot: richPreviewResult.udeInverseSnapshot });
  }
  deStore.markDraftApplied(
    diffId,
    session.content,
    session.tabState,
    nextContent,
    richPreviewResult?.udeBasePmDoc as Record<string, unknown> | undefined,
  );
  const overlap = computeDiffOverlapDescriptor(diff);
  await expireOverlappingPendingDiffs(
    diff.relPath,
    [diffId],
    overlap.targetKeys,
    overlap.isFullDocument,
    isCurrent,
  );
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-003-EFFECT-DE-ED-EDIT-011
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT, ED-DECOR, WS-SAVE
 * rules:    BR-CORE-STATE-003
 * boundary: in=PendingBackgroundDiffAfterTargetOpenCreatesLogicalState | out=PendingDiffCardRoutedToLogicalStatePreviewAndSavePath
 */
/** 背景 PendingDiff 的目标在卡片待裁决期间被打开后，编辑器已先建立 LogicalState。
 * 此处只迁移 DiffCard 的分流归属，保持 pending；后续预览、接受/拒绝均按 LogicalState 路径执行。 */
export async function promotePendingDiffOnOpen(diffId: string, blockId = ""): Promise<void> {
  const diff = deStore.getSnapshot().diffs.find((item) => item.diffId === diffId);
  if (!diff || diff.draftMode !== "background" || diff.state !== "pending") return;
  try {
    await callCommand<{ pending: boolean }>("de.promote_pending_diff_on_open", { diffId });
    deStore.migrateDraftMode(diffId, blockId || diff.blockId, "current_editor");
  } catch (e) {
    deStore.setLocalView(diffId, "error", { errorCode: (e as { code?: string }).code ?? "DE_PROMOTE_ON_OPEN_FAILED" });
    console.error(`de.promote_pending_diff_on_open failed ${errMsg(e)}`);
  }
}

/**
 * 对当前打开文档生成示例修改（绕过桩模型）：确定性变换 → de.generate_diff 持久化 → deStore 投影。
 * 无打开文档则忽略。before/after 预览本地保留（DiffCard 展示），真实内容已持久化为 DiffPayload。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-003-EFFECT-DE-DE-DIFF-305
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-CORE-STATE-003
 * boundary: in=SampleDiffRequest | out=SampleDiffProjection | effect=memory | does_not=write_disk
 */
export async function generateSampleDiff(): Promise<void> {
  // 关闭屏障（BR-SYS-STATE-004，APP-CLOSE-DIFF-LIFECYCLE-01）：关闭请求建立后拒绝新 diff 生成。
  if (closeStore.getSnapshot().phase !== "idle") {
    console.error("de.generate_diff blocked: application close in progress");
    return;
  }
  const { openPath, loadedContent, editFormat, contentFormat } = edStore.getSnapshot();
  if (!openPath) return;
  const baseContent = getActiveDocumentContent(editFormat, contentFormat) ?? loadedContent;
  if (baseContent === null) return;
  const after = `${baseContent}\n\n> （示例修改）AI 追加的一段说明文字。`;
  try {
    const { diff_id } = await callCommand<{ diff_id: string }>("de.generate_diff", {
      relPath: openPath,
      afterContent: after,
      originModule: "AG",
    });
    deStore.addDiff({
      diffId: diff_id,
      blockId: "", // 整文档变换，不绑定单块 blockId（块级 GreenReview 留待块级 diff）
      relPath: openPath, // 按文件归属，供文件树/标签投影 pending
      title: "对当前文档追加一段",
      before: snippet(baseContent.slice(-48)),
      after: "…追加：AI 追加的一段说明文字。",
      state: "pending",
    });
  } catch (e) {
    console.error(`de.generate_diff failed ${errMsg(e)}`);
  }
}

/** 接受单条：已应用到打开编辑器的草稿 diff 只确认裁决态，不再触发 WS apply；保存由普通 ⌘S/save 链落盘。
 * 无 LogicalState 的后台 diff 才保留 de.accept_diff→ws.apply_diff 路径；BDocx 必须先进入编辑器草稿。
 *
 * D5 路径选择表见 A-DE-M-S-01 §4（A-CORE-C-T-01 §5.5 决议落地）：
 *   draftApplied=true → 草稿路径（de.accept_draft_diff）
 *   isDocxPath → 拒绝（必须先进草稿）
 *   其余 → 后台路径（de.accept_diff → ws.apply_diff）
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001
 * type:     API
 * chain:    DE-DIFF, ED-EDIT, WS-SAVE, WS-DIFF-APPLY
 * rules:    BR-CORE-STATE-001, BR-CORE-STATE-002, BR-CORE-STATE-003
 * boundary: in=UserDiffCardAccept | out=LogicalStateLifecycleOnlyOrBackgroundAtomicDiskApply
 */
export async function acceptDiff(diffId: string): Promise<void> {
  const scope = captureWorkspaceScope();
  try {
    const allDiffs = deStore.getSnapshot().diffs;
    const diff = allDiffs.find((d) => d.diffId === diffId);
    // 当前编辑器预览尚未完成，或所属 ProposalBatch 尚未收齐/已失效时，拒绝接受。
    if (diff?.draftPreviewState === "queued") return;
    if (diff) {
      const cohort = resolveProposalBatchCohort(allDiffs, diff);
      if (cohort.status === "waiting" || cohort.status === "invalid") return;
    }
    if (diff?.state === "error" && !canRetryDiffError(diff)) return;
    // D2（BXlsx / A-SYS-I-P-05 单源接受）：hostKind=sheet 经 `de.xlsx_accept_proposal` 提交进权威会话（待保存落盘）
    if (diff && (diff.hostKind === "sheet" || diff.patchKind === "xlsx_ops")) {
      const res = await acceptXlsxProposal(diffId);
      if (!scope.isCurrent()) return;
      if (res.session && diff.relPath) {
        syncXlsxRustSession(diff.relPath, res.session);
      }
      deStore.applyBackendState(diffId, "Accepted", true);
      if (diff.relPath) {
        emitBinderEvent("binder:xlsx-proposals-changed", { path: diff.relPath });
      }
      return;
    }
    // D3（BPptx 单源裁决）：hostKind=pptx 的 DiffCard 与 PptxEditor 顶部条共享同一 deService 入口，
    // 经 `doc.pptx_agent_resolve_card` 走 SM-DE-01 守护并同步回写 deStore。
    if (diff && (diff.hostKind === "pptx" || (diff.patchKind === "pptx_operation" && /\.pptx$/i.test(diff.relPath ?? "")))) {
      const res = await agentResolvePptxCard(diffId, "accept");
      if (!scope.isCurrent()) return;
      deStore.applyBackendState(diffId, "Accepted", true);
      if (res.effectStatus === "saved" && diff.relPath) {
        deStore.markDraftSaved(diff.relPath);
      }
      if (diff.relPath && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("binder:pptx-proposals-changed", {
            detail: { path: diff.relPath, diffIds: [diffId] },
          }),
        );
      }
      return;
    }
    const { openPath } = edStore.getSnapshot();
    if (diff?.draftApplied && diff.blockOpsPayload) {
      const activeEditor = getActiveEditor();
      if (diff.relPath === openPath) {
        if (!activeEditor) {
          deStore.setLocalView(diffId, "conflict", { errorCode: "ED_BLOCK_OPERATION_EDITOR_MISSING" });
          return;
        }
        const preflight = validateStructuredBlockOperations(
          activeEditor,
          diff.blockOpsPayload,
          "reverse",
        );
        if (!preflight.ok) {
          deStore.setLocalView(diffId, "conflict", { errorCode: preflight.reason });
          return;
        }
      } else if (!diff.relPath || !edStore.getSnapshot().sessions[diff.relPath]?.content) {
        deStore.setLocalView(diffId, "conflict", { errorCode: "ED_BLOCK_OPERATION_EDITOR_MISSING" });
        return;
      }
    }
    if (diff?.draftMode === "open_session" || diff?.draftMode === "headless_session") {
      // open_session / headless_session 在 diff 返回时已受控预览；此处仅由用户显式确认卡片。
      await applyOpenSessionDiff(diffId);
      if (!scope.isCurrent()) return;
      if (deStore.getSnapshot().diffs.find((d) => d.diffId === diffId)?.draftApplied) {
        const session = diff.relPath ? edStore.getSnapshot().sessions[diff.relPath] : undefined;
        const result = await callCommand<{ accepted: boolean; expired?: boolean; reason?: string }>("de.accept_draft_diff", {
          diffId,
          applyContext: diff.draftMode,
          baseSessionVersion: diff.baseSessionVersion ?? session?.sessionVersion,
          baseContentHash: diff.baseContentHash ?? session?.contentHash,
          ...(session
            ? {
                logicalSessionVersion: session.sessionVersion,
                logicalContentHash: session.contentHash,
              }
            : {}),
        });
        if (!scope.isCurrent()) return;
        if (result.expired) {
          deStore.expireLocal(diffId, {
            expiredReason: "document_revision_advanced",
            errorCode: result.reason ?? "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
          });
        }
      }
      return;
    }
    if (diff?.draftApplied && diff.relPath && edStore.getSnapshot().sessions[diff.relPath]) {
      const session = edStore.getSnapshot().sessions[diff.relPath];
      const applyContext = diff.relPath === openPath
        ? "current_editor"
        : session.isHeadless
          ? "headless_session"
          : "open_session";
      const result = await callCommand<{ accepted: boolean; expired?: boolean; reason?: string }>("de.accept_draft_diff", {
        diffId,
        applyContext,
        // DIFF-P0-07：切离标签页后接受已应用草稿，补齐 open_session/headless_session 基线参数
        ...(applyContext !== "current_editor"
          ? {
              baseSessionVersion: diff.baseSessionVersion ?? session.sessionVersion,
              baseContentHash: diff.baseContentHash ?? session.contentHash,
            }
          : {}),
        ...(session
          ? {
              logicalSessionVersion: session.sessionVersion,
              logicalContentHash: session.contentHash,
            }
          : {}),
      });
      if (!scope.isCurrent()) return;
      if (result.expired) {
        deStore.expireLocal(diffId, {
          expiredReason: "document_revision_advanced",
          errorCode: result.reason ?? "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
        });
      } else if (session.editFormat === "html_file") {
        // SYS-HTML-1-3：接受 HTML 提案后封存对应日志条目，防止后续误回滚。
        acceptHtmlUdeProposal(diff.relPath, diffId);
      }
      return;
    }
    if (diff?.relPath && edStore.getSnapshot().sessions[diff.relPath]) {
      deStore.setLocalView(diffId, "error", { errorCode: "DE_OPEN_DOC_REQUIRES_LOGICAL_STATE" });
      return;
    }
    // 审计修复（2026-07-26 · D2）：无逻辑状态→直写盘（BDocx 也不例外）。session 不存在已验证。 |

    const isRetry = diff?.state === "error";
    const entry = await callCommand<{ entry_id: string; version_seq: number }>("de.accept_diff", {
      diffId,
      ...(isRetry ? { retry: true } : {}),
    });
    if (!scope.isCurrent()) return;
    devTrace("AG_DE_WS", "INFO", "de.adjudicated", `fe accept diff=${diffId}`, {
      meta: { diffId, outcome: "accepted", draftMode: "background_disk", timelineSeq: entry.version_seq },
    });
    // applying/accepted 经 SM-WS-02 + SM-DE-01 广播到达；此处仅回填展示元数据 + 重载编辑器。
    deStore.attachMeta(diffId, { timelineSeq: entry.version_seq });
    if (openPath) await openDocument(openPath);
  } catch (e) {
    if (!scope.isCurrent()) return;
    const x = e as { code?: string };
    const code = x?.code ?? "DE_ACCEPT_FAILED";
    if (code === "WS_SAVE_CONFLICT") {
      deStore.setLocalView(diffId, "conflict", { errorCode: code });
    } else {
      deStore.setLocalView(diffId, "error", { errorCode: code });
    }
    console.error(`de.accept_diff failed ${errMsg(e)}`);
  }
}

/** 拒绝单条：de.reject_diff（不写文件）；若 after 已进编辑器草稿，则按 before 回滚当前块。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-315
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffIdAndReason | out=RejectedDiff | effect=memory | does_not=own_db_truth
 */
export async function rejectDiff(diffId: string): Promise<void> {
  const scope = captureWorkspaceScope();
  try {
    const diff = deStore.getSnapshot().diffs.find((d) => d.diffId === diffId);
    // readonly 或已过期卡片后端状态已终结（继续调用 de.reject_diff 会触发 DE_ILLEGAL_TRANSITION），直接返回。
    if (diff?.readonly || diff?.state === "expired") return;
    // D2（BXlsx / A-SYS-I-P-05 单源拒绝）：经 `de.xlsx_reject_proposal` 精准回滚草稿事务并保留手工输入
    if (diff && (diff.hostKind === "sheet" || diff.patchKind === "xlsx_ops")) {
      const res = await rejectXlsxProposal(diffId);
      if (!scope.isCurrent()) return;
      if (res?.session && diff.relPath) {
        syncXlsxRustSession(diff.relPath, res.session);
      }
      deStore.applyBackendState(diffId, "Rejected", true);
      if (diff.relPath) {
        emitBinderEvent("binder:xlsx-proposals-changed", { path: diff.relPath });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("binder:xlsx-session-changed", {
              detail: {
                relPath: diff.relPath,
                revision: res?.session?.revision,
                dirty: res?.session?.dirty,
                affectedCells: res?.affectedCells ?? [],
                fullReloadNeeded: Boolean(res?.fullReloadNeeded),
              },
            }),
          );
        }
      }
      return;
    }
    // D3（BPptx 单源拒绝 / PPT-1.1 可屏蔽日志精准回滚）：优先派发局部刷新事件保留撤销栈与手工编辑，仅全量需要时回退重载。
    if (diff && (diff.hostKind === "pptx" || (diff.patchKind === "pptx_operation" && /\.pptx$/i.test(diff.relPath ?? "")))) {
      const res = (await agentResolvePptxCard(diffId, "reject")) as {
        diffId?: string;
        state?: string;
        session?: { revision?: number; dirty?: boolean };
        affectedSlideParts?: string[];
        fullReloadNeeded?: boolean;
      };
      if (!scope.isCurrent()) return;
      deStore.applyBackendState(diffId, "Rejected", true);
      if (diff.relPath) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("binder:pptx-proposals-changed", {
              detail: { path: diff.relPath, diffIds: [diffId] },
            }),
          );
          window.dispatchEvent(
            new CustomEvent("binder:pptx-session-changed", {
              detail: {
                relPath: diff.relPath,
                revision: res?.session?.revision,
                dirty: res?.session?.dirty,
                affectedSlideParts: res?.affectedSlideParts ?? [],
                fullReloadNeeded: Boolean(res?.fullReloadNeeded),
              },
            }),
          );
        }
        if (res?.fullReloadNeeded || !Array.isArray(res?.affectedSlideParts)) {
          emitBinderEvent("binder:doc-restored", { path: diff.relPath });
        }
      }
      return;
    }
    const inactiveDraft = diff?.draftApplied && diff.relPath && diff.relPath !== edStore.getSnapshot().openPath
      ? {
          relPath: diff.relPath,
          afterContent: diff.draftAfterContent,
          baseContent: diff.draftBaseContent,
          baseDirty: diff.draftBaseDirty,
          baseTabState: diff.draftBaseTabState,
        }
      : undefined;
    const inactiveSession = inactiveDraft ? edStore.getSnapshot().sessions[inactiveDraft.relPath] : undefined;
    const htmlTargetSession = diff?.relPath ? edStore.getSnapshot().sessions[diff.relPath] : undefined;
    const htmlUdeSnapshot = diff?.draftApplied && diff.relPath && htmlTargetSession?.editFormat === "html_file"
      ? getHtmlUdeSession(diff.relPath)
      : null;
    const hasHtmlJournalEntry = Boolean(
      htmlUdeSnapshot?.journal.some((entry) => entry.diffId === diffId && !entry.tombstoned),
    );
    const canBlockLevelReverseInactive = Boolean(
      inactiveSession
      && inactiveSession.content !== null
      && (
        (inactiveSession.editFormat === "html" && (diff?.blockOpsPayload || diff?.patchKind === "replace_block"))
        || (inactiveSession.editFormat === "html_file" && hasHtmlJournalEntry)
        || (inactiveSession.editFormat !== "html" && diff?.patchKind === "replace_block" && typeof diff.blockIndex === "number")
      ),
    );
    if (
      inactiveSession
      && !canBlockLevelReverseInactive
      && inactiveDraft?.afterContent !== undefined
      && inactiveSession.content !== inactiveDraft.afterContent
    ) {
      deStore.setLocalView(diffId, "conflict", { errorCode: "ED_OPEN_SESSION_AFTER_MISMATCH" });
      return;
    }
    // G-5: 活跃文档整文档回滚（ude_batch / style_ops / table_ops / image_ops）经 DiffPreviewCoordinator 执行 LIFO 乱序守卫；
    // HTML 可屏蔽事务日志支持任意顺序 tombstone + replay，无需整篇 LIFO 阻断。
    if (!hasHtmlJournalEntry) {
      const lifoCheck = checkActiveWholeDocLifoGuard(
        deStore.getSnapshot().diffs,
        diff,
        edStore.getSnapshot().openPath,
      );
      if (!lifoCheck.ok) {
        deStore.setLocalView(diffId, "conflict", { errorCode: lifoCheck.errorCode });
        return;
      }
    }
    const activeEditor = diff?.draftApplied && diff.blockOpsPayload && diff.relPath === edStore.getSnapshot().openPath ? getActiveEditor() : null;
    if (diff?.draftApplied && diff.blockOpsPayload && diff.relPath === edStore.getSnapshot().openPath) {
      if (!activeEditor) {
        deStore.setLocalView(diffId, "conflict", { errorCode: "ED_BLOCK_OPERATION_EDITOR_MISSING" });
        return;
      }
      const preflight = validateStructuredBlockOperations(
        activeEditor,
        diff.blockOpsPayload,
        "reverse",
      );
      if (!preflight.ok) {
        deStore.setLocalView(diffId, "conflict", { errorCode: preflight.reason });
        return;
      }
    }
    // DIFF-P0-04：两阶段原子拒绝（先校验并预演/执行前端回滚，失败即停止而不提交后端不可逆 rejected 终态；
    // 后端返 expired 或 IPC 失败时补偿还原前端编辑器内容，杜绝“卡片已拒绝但正文留僵尸改稿”）。
    let precomputedInactiveContent: string | null = null;
    let precomputedInactivePmDoc: JSONContent | null = null;
    if (inactiveSession && inactiveDraft && inactiveSession.content !== null) {
      if (canBlockLevelReverseInactive) {
        if (inactiveSession.editFormat === "html" && diff) {
          const rev = reverseRichDocInactiveBlockDiff(diff, inactiveDraft.relPath, inactiveSession.content);
          if (!rev.ok) {
            deStore.setLocalView(diffId, "error", { errorCode: rev.errorCode });
            return;
          }
          precomputedInactivePmDoc = rev.restoredPmDoc;
          precomputedInactiveContent = rev.restoredContent;
        } else if (inactiveSession.editFormat === "html_file" && hasHtmlJournalEntry && htmlUdeSnapshot) {
          // SYS-HTML-1-3（P0-3）：非活动/无头 HTML 先纯函数预演 tombstone+replay，零副作用校验冲突。
          const tombstoned = htmlUdeSnapshot.journal.map((entry) =>
            entry.diffId === diffId ? { ...entry, tombstoned: true } : entry,
          );
          const preflight = replayHtmlJournal(
            htmlUdeSnapshot.originSource,
            tombstoned,
            htmlUdeSnapshot.journalCursor,
          );
          if (preflight.ok) {
            precomputedInactiveContent = preflight.source;
          } else if (
            inactiveDraft.afterContent !== undefined
            && inactiveSession.content !== inactiveDraft.afterContent
          ) {
            deStore.setLocalView(diffId, "conflict", {
              errorCode: preflight.conflict?.reason ?? "ED_OPEN_SESSION_AFTER_MISMATCH",
            });
            return;
          } else if (inactiveDraft.baseContent !== undefined) {
            precomputedInactiveContent = inactiveDraft.baseContent;
          }
        } else if (diff?.patchKind === "replace_block" && typeof diff.blockIndex === "number") {
          // W2.3/W3：非激活纯文本行级拒绝前校验目标行仍匹配 diff.after，防止覆盖后续编辑。
          const normalizedLines = inactiveSession.content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
          const expectedAfter = diff.after.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
          const expectedLines = expectedAfter.split("\n");
          const currentSlice = normalizedLines.slice(diff.blockIndex, diff.blockIndex + expectedLines.length).join("\n");
          if (diff.blockIndex < 0 || diff.blockIndex >= normalizedLines.length || currentSlice !== expectedAfter) {
            deStore.setLocalView(diffId, "conflict", { errorCode: "ED_OPEN_SESSION_AFTER_MISMATCH" });
            return;
          }
          normalizedLines.splice(diff.blockIndex, expectedLines.length, ...diff.before.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n"));
          precomputedInactiveContent = normalizedLines.join("\n");
        }
      } else if (inactiveDraft.baseContent !== undefined) {
        precomputedInactiveContent = inactiveDraft.baseContent;
      }
    }

    const { openPath, editFormat, contentFormat } = edStore.getSnapshot();
    const bundleSession = diff?.relPath ? edStore.getSnapshot().sessions[diff.relPath] : undefined;
    const bundleSessionVersion = bundleSession?.sessionVersion;
    const bundleContentHash = bundleSession?.contentHash;

    // 活跃文档回滚前置执行（失败直接中止，不触达 de.reject_diff）
    let activeRollbackKind: "none" | "block_ops" | "whole_doc" | "block_draft" | "replace_block" = "none";
    let activePreRollbackContent: string | null = null;
    let activeWholeDocRestoredContent: string | null = null;
    let activePreRollbackPmDoc: Record<string, unknown> | undefined;
    let activePreRollbackHtmlSession: {
      source: string;
      revision: number;
      journal: NonNullable<typeof htmlUdeSnapshot>["journal"];
      journalCursor: number;
    } | null = null;
    let activeHasPostDraftEdit = false;

    const compensateActiveRollback = () => {
      if (activeRollbackKind === "none" || !openPath || !diff) return;
      if (activeRollbackKind === "block_ops" && activeEditor && diff.blockOpsPayload) {
        applyStructuredBlockOperations(activeEditor, diff.blockOpsPayload, "forward", diff.blockOpsPayload.base);
        return;
      }
      if ((activeRollbackKind === "whole_doc" || activeRollbackKind === "block_draft") && activePreRollbackContent !== null) {
        if (activePreRollbackHtmlSession) {
          upsertHtmlUdeSession(openPath, activePreRollbackHtmlSession.source, {
            revision: activePreRollbackHtmlSession.revision,
            journal: activePreRollbackHtmlSession.journal,
            journalCursor: activePreRollbackHtmlSession.journalCursor,
          });
        }
        const hostAdapter = getDiffHostAdapter(resolveDiffHostKindForDiff(diff));
        if (hostAdapter?.rollbackDocumentDraft) {
          hostAdapter.rollbackDocumentDraft(openPath, activePreRollbackContent);
        } else {
          applyEditOps([{
            op: "replace_document",
            content: activePreRollbackContent,
            format: editFormat,
            contentFormat,
            ...(activePreRollbackPmDoc ? { pmDoc: activePreRollbackPmDoc } : {}),
          }]);
        }
        return;
      }
      if (activeRollbackKind === "replace_block" && diff.blockId) {
        applyEditOps([{ op: "replace_block", blockId: diff.blockId, text: diff.after }]);
      }
    };

    if (!inactiveSession && diff?.draftApplied && diff.relPath === openPath) {
      if (diff.blockOpsPayload && activeEditor) {
        const reversed = applyStructuredBlockOperations(
          activeEditor,
          diff.blockOpsPayload,
          "reverse",
        );
        if (!reversed.ok) {
          deStore.setLocalView(diffId, "error", { errorCode: reversed.reason });
          return;
        }
        activeRollbackKind = "block_ops";
      } else if (
        (!diff.blockId || diff.styleOpsPayload?.length || diff.tableOpsPayload || diff.imageOpsPayload || diff.patchKind === "ude_batch")
        && diff.draftBaseContent !== undefined
      ) {
        // D4 后置编辑检测（A-CORE-C-T-01 §5.4）：比较当前内容与 draftAfterContent。
        // 相等 = diff 生效后无用户编辑，不等 = 用户又编辑过内容。
        activePreRollbackContent = getActiveDocumentContent(editFormat, contentFormat);
        const liveEditor = getActiveEditor();
        if (editFormat === "html" && liveEditor && typeof liveEditor.getJSON === "function") {
          activePreRollbackPmDoc = liveEditor.getJSON() as Record<string, unknown>;
        }
        activeHasPostDraftEdit = diff.draftAfterContent !== undefined
          && activePreRollbackContent !== null
          && activePreRollbackContent !== diff.draftAfterContent;
        let rollbackTargetContent = diff.draftBaseContent;
        if (editFormat === "html_file" && hasHtmlJournalEntry && htmlUdeSnapshot) {
          // SYS-HTML-1-3（P0-3）：活跃 HTML 优先经可屏蔽事务日志 tombstone+replay 精准回滚，保留后置人工编辑与兄弟提案。
          activePreRollbackHtmlSession = {
            source: htmlUdeSnapshot.source,
            revision: htmlUdeSnapshot.docRevision,
            journal: htmlUdeSnapshot.journal,
            journalCursor: htmlUdeSnapshot.journalCursor,
          };
          const rej = rejectHtmlUdeProposal(openPath, diffId);
          if (rej.ok && rej.nextSource !== undefined) {
            rollbackTargetContent = rej.nextSource;
          } else if (rej.conflict && activeHasPostDraftEdit) {
            deStore.setLocalView(diffId, "conflict", { errorCode: rej.conflict.reason });
            return;
          }
        }
        const hostKind = resolveDiffHostKindForDiff(diff);
        const hostAdapter = getDiffHostAdapter(hostKind);
        // 优先尝试锚点局部回滚（当前仅 plain_text），成功且 scope=block 时保留区间外编辑；
        // HTML UDE journal 分支的宿主没有 rollbackBlockDraft，仍走原整篇路径，行为不变。
        const coordinated = hostAdapter?.rollbackBlockDraft
          ? rollbackDiffDraft(diff, rollbackTargetContent)
          : null;
        const blockRollbackApplied = Boolean(coordinated?.ok && coordinated.scope === "block");
        const restored = coordinated?.ok
          ? coordinated
          : hostAdapter?.rollbackDocumentDraft
            ? hostAdapter.rollbackDocumentDraft(openPath, rollbackTargetContent)
            : applyEditOps([{
                op: "replace_document",
                content: rollbackTargetContent,
                format: editFormat,
                contentFormat,
                ...(diff.draftBasePmDoc ? { pmDoc: diff.draftBasePmDoc } : {}),
              }]);
        if (!restored.ok) {
          deStore.setLocalView(diffId, "error", { errorCode: "ED_DRAFT_ROLLBACK_RESTORE_FAILED" });
          return;
        }
        if (blockRollbackApplied) {
          activeRollbackKind = "block_draft";
        } else {
          activeWholeDocRestoredContent = rollbackTargetContent;
          activeRollbackKind = "whole_doc";
        }
      } else if (diff.blockId) {
        const located = applyEditOps([{ op: "replace_block", blockId: diff.blockId, text: diff.before }]);
        if (!located.ok) {
          deStore.setLocalView(diffId, "error", { errorCode: "ED_DRAFT_ROLLBACK_ANCHOR_LOST" });
          return;
        }
        activeRollbackKind = "replace_block";
      }
    }

    let result: {
      status: "rejected" | "expired";
      resource_discarded?: boolean;
      reason?: string;
    };
    try {
      result = await callCommand<{
        status: "rejected" | "expired";
        resource_discarded?: boolean;
        reason?: string;
      }>("de.reject_diff", {
        diffId,
        ...(bundleSessionVersion !== undefined && bundleContentHash !== undefined
          ? {
              logicalSessionVersion: bundleSessionVersion,
              logicalContentHash: bundleContentHash,
            }
          : {}),
      });
    } catch (err) {
      compensateActiveRollback();
      throw err;
    }
    if (!scope.isCurrent()) return;
    // The original parked AgentTurn is ended by the backend for create-bundle
    // rejection/expiry. Notify its owner instead of leaving a save wait behind.
    emitBinderEvent("binder:diff-settled", { diffId });
    if (result.status === "expired") {
      compensateActiveRollback();
      deStore.expireLocal(diffId, {
        expiredReason: "document_revision_advanced",
        errorCode: result.reason ?? "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
      });
      return;
    }
    if (result.resource_discarded && diff?.relPath) {
      const tab = tabsStore.getSnapshot().tabs.find((candidate) => (
        candidate.kind === "doc" && candidate.path === diff.relPath
      ));
      if (tab) tabsStore.close(tab.id, { force: true });
      await loadDocs();
      return;
    }
    if (inactiveSession && inactiveDraft && inactiveSession.content !== null) {
      let restoredPmDoc = precomputedInactivePmDoc;
      if (!canBlockLevelReverseInactive && diff?.patchKind === "ude_batch") {
        // G-1: 非激活/无头 ude_batch 回滚时同步还原 v2SessionStore.pmDoc 与 D1–D7 非内容域
        restoredPmDoc = restoreRichDocUdeSideDomains(diff, inactiveDraft.relPath);
      }
      if (precomputedInactiveContent !== null) {
        if (diff) {
          const inactiveHostAdapter = resolveReadyHostAdapterForDiff(diff, inactiveDraft.relPath);
          if (inactiveHostAdapter?.rollbackDocumentDraft) {
            inactiveHostAdapter.rollbackDocumentDraft(inactiveDraft.relPath, precomputedInactiveContent);
          }
        }
        edStore.updateContent(inactiveDraft.relPath, precomputedInactiveContent);
        if (inactiveSession.editFormat === "html_file") {
          if (hasHtmlJournalEntry) {
            const committed = rejectHtmlUdeProposal(inactiveDraft.relPath, diffId);
            if (!committed.ok) {
              upsertHtmlUdeSession(inactiveDraft.relPath, precomputedInactiveContent);
            }
          } else {
            upsertHtmlUdeSession(inactiveDraft.relPath, precomputedInactiveContent);
          }
        }
        if (restoredPmDoc) {
          updateDocxV2PmDoc(inactiveDraft.relPath, restoredPmDoc);
        }
        const matchesBase = inactiveDraft.baseContent !== undefined && precomputedInactiveContent === inactiveDraft.baseContent;
        edStore.setTabState(
          inactiveDraft.relPath,
          matchesBase
            ? (inactiveDraft.baseDirty ? "dirty" : (inactiveDraft.baseTabState ?? "normal"))
            : "dirty",
        );
        const restored = edStore.getSnapshot().sessions[inactiveDraft.relPath];
        if (restored?.content !== null) {
          await persistSessionSnapshot({
            relPath: inactiveDraft.relPath,
            content: restored.content,
            editFormat: restored.editFormat,
            contentFormat: restored.contentFormat,
            source: restored.isHeadless ? "headless_editor_session" : "open_editor_session",
            sessionMode: restored.isHeadless ? "headless" : "ui_tab",
            dirty: restored.tabState === "dirty",
            sessionVersion: restored.sessionVersion,
            contentHash: restored.contentHash,
            capturedAt: Date.now(),
          });
          if (restored.isHeadless && typeof reclaimHeadlessSessionIfClean === "function") {
            reclaimHeadlessSessionIfClean(inactiveDraft.relPath);
          }
        }
      }
      return;
    }
    if (activeRollbackKind === "block_ops" && diff && openPath) {
      const currentContent = getActiveDocumentContent(editFormat, contentFormat);
      if (currentContent !== null) {
        edStore.updateContent(openPath, currentContent);
        if (currentContent === diff.draftBaseContent) {
          if (diff.draftBaseDirty) {
            edStore.setTabState(openPath, "dirty");
          } else if (diff.draftBaseTabState) {
            edStore.setTabState(openPath, diff.draftBaseTabState);
          }
        } else {
          edStore.setTabState(openPath, "dirty");
        }
      }
      return;
    }
    if (activeRollbackKind === "whole_doc" && diff && openPath && diff.draftBaseContent !== undefined) {
      if (diff.patchKind === "ude_batch") {
        restoreRichDocUdeSideDomains(diff, openPath);
      }
      const restoredContent = activeWholeDocRestoredContent ?? diff.draftBaseContent;
      edStore.updateContent(openPath, restoredContent);
      // draftBaseDirty（前置脏态）、activeHasPostDraftEdit（后置编辑）或回放结果偏离草稿基线（保留了人工/兄弟修改）三者取或。
      if (diff.draftBaseDirty || activeHasPostDraftEdit || restoredContent !== diff.draftBaseContent) {
        edStore.setTabState(openPath, "dirty");
      } else if (diff.draftBaseTabState) {
        edStore.setTabState(openPath, diff.draftBaseTabState);
      }
      return;
    }
    if ((activeRollbackKind === "replace_block" || activeRollbackKind === "block_draft") && diff && openPath) {
      const currentContent = getActiveDocumentContent(editFormat, contentFormat);
      if (currentContent !== null) {
        edStore.updateContent(openPath, currentContent);
        // 块级路径：如果 currentContent !== draftBaseContent，其他块可能有未保存编辑，
        // tabState 已由 editor onUpdate→markDirty 维护，不需额外恢复。
        if (currentContent === diff.draftBaseContent) {
          if (diff.draftBaseDirty) {
            edStore.setTabState(openPath, "dirty");
          } else if (diff.draftBaseTabState) {
            edStore.setTabState(openPath, diff.draftBaseTabState);
          }
        }
      }
    }
  } catch (e) {
    console.error(`de.reject_diff failed ${errMsg(e)}`);
  }
}

/**
 * 全部接受（倒序）：从文档靠后的 diff 先 de.accept_diff，避免先序落盘造成后序位置偏移（参考稿 §6.5）。
 * 过期/冲突/error 不计入可应用集，计入失效统计。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-316
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffIdList | out=AcceptedAllDiffs | effect=memory | does_not=own_db_truth
 */
export async function acceptAllDiffs(sessionId?: string): Promise<void> {
  // DIFF-P2-02：重入守卫与 try/finally 恢复，防止双击并发或异常永久锁死 batchState="applying"
  if (deStore.getSnapshot().batchState === "applying") return;
  const scope = captureWorkspaceScope();
  const { diffs } = deStore.getSnapshot();
  const defaultSessionId = agStore.getSnapshot().sessions[0]?.id ?? "";
  const inScope = (d: DiffView) => !sessionId || (d.sessionId ?? defaultSessionId) === sessionId;
  const appliable = diffs.filter((d) => {
    if (d.state !== "pending" || d.readonly || d.draftPreviewState === "queued" || !inScope(d)) {
      return false;
    }
    const cohort = resolveProposalBatchCohort(diffs, d);
    return cohort.status !== "waiting" && cohort.status !== "invalid";
  });
  const expired = diffs.filter((d) => ["expired", "conflict", "error"].includes(d.state) && inScope(d));
  if (appliable.length === 0) return;
  const openBefore = edStore.getSnapshot().openPath;
  const backgroundPaths = new Set<string>();
  deStore.setBatch("applying", expired.length);
  try {
    for (const d of [...appliable].reverse()) {
      if (!scope.isCurrent()) return;
      if (d.relPath && d.relPath !== openBefore) {
        backgroundPaths.add(d.relPath);
      }
      await acceptDiff(d.diffId);
    }
    if (!scope.isCurrent()) return;
    const dirtyBackgroundPaths = Array.from(backgroundPaths).filter((p) => {
      const sess = edStore.getSnapshot().sessions[p];
      return sess ? sess.tabState === "dirty" : false;
    });
    if (dirtyBackgroundPaths.length > 0) {
      deStore.setAcceptedBackgroundPaths(dirtyBackgroundPaths);
    }
  } finally {
    if (scope.isCurrent()) {
      deStore.setBatch("done", expired.length);
    }
  }
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-317
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffIdList | out=RejectedAllDiffs | effect=memory | does_not=own_db_truth
 */
export async function rejectAllDiffs(sessionId?: string): Promise<void> {
  if (deStore.getSnapshot().batchState === "applying") return;
  const scope = captureWorkspaceScope();
  const { diffs } = deStore.getSnapshot();
  const defaultSessionId = agStore.getSnapshot().sessions[0]?.id ?? "";
  const inScope = (d: DiffView) => !sessionId || (d.sessionId ?? defaultSessionId) === sessionId;
  const pending = diffs.filter((x) => x.state === "pending" && !x.readonly && inScope(x));
  if (pending.length === 0) return;
  deStore.setBatch("applying");
  try {
    // G-4: 全部拒绝必须按 LIFO 倒序回滚（与 acceptAllDiffs 对称），避免先回滚卡 1 再回滚卡 2 将卡 1 复活
    for (const d of [...pending].reverse()) {
      if (!scope.isCurrent()) return;
      await rejectDiff(d.diffId);
    }
  } finally {
    if (scope.isCurrent()) deStore.setBatch("idle");
  }
}
