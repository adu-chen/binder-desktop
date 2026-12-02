import { emitBinderEvent } from "./binderEvents";
import { invoke } from "@tauri-apps/api/core";
import { deStore, resolveProposalBatchCohort, type DiffView, type ExpiredReason } from "../store/deStore";
import { agStore } from "../store/agStore";
import { edStore } from "../store/edStore";
import { closeStore } from "../store/closeStore";
import { tabsStore } from "../store/tabsStore";
import { openDocument, persistSessionSnapshot, reclaimHeadlessSessionIfClean } from "./edService";
import { loadDocs } from "./wsService";
import { applyEditOps, getActiveDocumentContent, getActiveEditor } from "./edLocate";
import type { DocumentImageSnapshot } from "./edImageOps";
import {
  applyStructuredBlockOperations,
  validateStructuredBlockOperations,
} from "./edBlockOps";
import {
  applyHeadlessBlockOps,
  applyHeadlessReplaceBlock,
} from "./edHeadlessPm";
import { getDocxV2Session, updateDocxV2PmDoc } from "../docxEngine/v2SessionStore";
import { syncSideDomainsToV2Session } from "../docxUde/adapters";
import { parseMarkdownForEditing } from "../components/ed/markdown/markdownCodec";
import type { JSONContent } from "@tiptap/core";
import { captureWorkspaceScope } from "./agWorkspaceRuntime";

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
    patch_kind?: "replace_block" | "block_ops" | "replace_document" | "style_ops" | "table_ops" | "image_ops" | "ude_batch";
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

export async function expireDiff(
  diffId: string,
  reason: ExpiredReason,
  errorCode: string,
  isCurrent?: () => boolean,
): Promise<void> {
  try {
    await callCommand("de.expire_diff", { diffId, reason: errorCode });
  } catch (e) {
    console.error(`de.expire_diff failed ${errMsg(e)}`);
  }
  if (isCurrent && !isCurrent()) return;
  deStore.expireLocal(diffId, { expiredReason: reason, errorCode });
}

export function extractDiffTargetBlockIds(diff: DiffView): string[] {
  const ids = new Set<string>();
  if (diff.blockId?.trim()) ids.add(diff.blockId.trim());
  if (diff.blockOpsPayload?.operations) {
    for (const op of diff.blockOpsPayload.operations) {
      if (op.blockId?.trim()) ids.add(op.blockId.trim());
      const afterAttrs = op.afterNode && typeof op.afterNode === "object"
        ? (op.afterNode as { attrs?: { blockId?: unknown } }).attrs
        : undefined;
      if (typeof afterAttrs?.blockId === "string" && afterAttrs.blockId.trim()) {
        ids.add(afterAttrs.blockId.trim());
      }
    }
  }
  if (diff.styleOpsPayload) {
    for (const op of diff.styleOpsPayload) {
      if (op.blockId?.trim()) ids.add(op.blockId.trim());
    }
  }
  if (diff.imageAffectedBlockIds) {
    for (const id of diff.imageAffectedBlockIds) {
      if (id?.trim()) ids.add(id.trim());
    }
  }
  if (diff.tableOpsPayload?.tableId?.trim()) {
    ids.add(diff.tableOpsPayload.tableId.trim());
  }
  if (diff.udeBatchPayload?.affectedBlockIds?.length) {
    for (const id of diff.udeBatchPayload.affectedBlockIds) {
      if (id?.trim()) ids.add(id.trim());
    }
  }
  return [...ids];
}

/**
 * 块级重叠即时覆盖失效：当同文档上后序 DiffCard 命中与前序 pending DiffCard 重叠的 blockId
 * （或任一方为 replace_document）并写入 LogicalState 时，前序重叠 pending DiffCard 立即进入 expired，
 * 清理其旧绿底并锁定接受/拒绝按钮；互不重叠的独立块 pending DiffCard 保持并存。
 */
export async function expireOverlappingPendingDiffs(
  relPath: string,
  exceptDiffIds: string[],
  targetBlockIds: string[],
  isFullDocumentReplace = false,
  isCurrent?: () => boolean,
): Promise<void> {
  if (!isFullDocumentReplace && targetBlockIds.length === 0) return;
  const exceptSet = new Set(exceptDiffIds);
  const targetSet = new Set(targetBlockIds);
  const diffs = deStore.getSnapshot().diffs;
  for (const d of diffs) {
    if (isCurrent && !isCurrent()) return;
    if (exceptSet.has(d.diffId)) continue;
    if (d.relPath !== relPath || d.state !== "pending") continue;
    const candidateIds = extractDiffTargetBlockIds(d);
    const overlaps = isFullDocumentReplace
      || d.patchKind === "replace_document"
      || candidateIds.some((id) => targetSet.has(id));
    if (overlaps) {
      await expireDiff(d.diffId, "document_revision_advanced", "DE_OVERLAPPING_BLOCK_SUPERSEDED", isCurrent);
    }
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

export async function loadDiffDetails(diffIds: string[]): Promise<DiffDetailDto[]> {
  const ids = Array.from(new Set(diffIds.filter(Boolean)));
  if (!ids.length) return [];
  return callCommand<DiffDetailDto[]>("de.list_diffs", { diffIds: ids });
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
  let nextPmDoc: JSONContent | null = null;
  let udeBasePmDoc: JSONContent | undefined;
  let udeInverseSnapshot: DiffView["udeInverseSnapshot"];
  let udeNextSideState: NonNullable<DiffView["udeInverseSnapshot"]>["sideState"] | undefined;
  let udeAffectedDomains: string[] = [];

  // DOCX 2.0 无头/非激活 BDocx 路径：直接经 edHeadlessPm / UDE 在 ProseMirror JSON 上执行前向事务
  if (session.editFormat === "html") {
    let basePmDoc: JSONContent | null = getDocxV2Session(diff.relPath)?.pmDoc ?? null;
    if (!basePmDoc) {
      try {
        const parsed = JSON.parse(session.content) as JSONContent;
        if (parsed && typeof parsed === "object" && parsed.type === "doc") basePmDoc = parsed;
      } catch {
        basePmDoc = null;
      }
    }
    if (basePmDoc) {
      if (diff.patchKind === "ude_batch" && diff.udeBatchPayload) {
        const { executeEditorUdeTransaction } = await import("./edUdeBridge");
        // G-1: 先以 stage 无副作用试算，待 edStore.applySessionContent 乐观锁通过后再提交 v2SessionStore 与非内容域，
        // 避免 syncSideDomainsToV2Session -> setPageSetup 提前自增 sessionVersion 导致自身乐观锁误判过期
        const udeRes = executeEditorUdeTransaction(diff.relPath, {
          operations: diff.udeBatchPayload.operations,
          expectedRevision: diff.udeBatchPayload.expectedRevision,
          expectedContentHash: diff.udeBatchPayload.expectedContentHash,
          commitMode: "stage",
        });
        if (!udeRes.ok) {
          await expireDiff(diffId, "block_resolve_failed", `UDE_${udeRes.error.code}`, isCurrent);
          return;
        }
        udeBasePmDoc = basePmDoc;
        udeInverseSnapshot = udeRes.inverseSnapshot;
        udeNextSideState = udeRes.nextState.sideState;
        udeAffectedDomains = [...udeRes.affectedDomains];
        nextPmDoc = udeRes.nextState.editorState.doc.toJSON() as JSONContent;
        nextContent = JSON.stringify(nextPmDoc);
      } else if (diff.patchKind === "block_ops" && diff.blockOpsPayload) {
        const res = applyHeadlessBlockOps(basePmDoc, diff.blockOpsPayload, "forward");
        if (!res.ok) {
          await expireDiff(diffId, "block_resolve_failed", res.reason, isCurrent);
          return;
        }
        nextPmDoc = res.nextDoc;
        nextContent = JSON.stringify(res.nextDoc);
      } else if (diff.patchKind === "replace_block") {
        const res = applyHeadlessReplaceBlock(
          basePmDoc,
          { blockId: diff.blockId, blockIndex: diff.blockIndex },
          diff.after,
        );
        if (!res.ok) {
          await expireDiff(diffId, "block_resolve_failed", res.reason, isCurrent);
          return;
        }
        nextPmDoc = res.nextDoc;
        nextContent = JSON.stringify(res.nextDoc);
      } else if (diff.patchKind === "replace_document") {
        let parsedDoc: JSONContent | null = null;
        try {
          const parsedAfter = JSON.parse(diff.after) as JSONContent;
          if (parsedAfter && typeof parsedAfter === "object" && parsedAfter.type === "doc") {
            parsedDoc = parsedAfter;
          }
        } catch {
          parsedDoc = null;
        }
        if (!parsedDoc && typeof DOMParser !== "undefined" && diff.after.trim().startsWith("<")) {
          try {
            const { DOMParser: PmDOMParser } = await import("@tiptap/pm/model");
            const { createUniversalDocxSchema } = await import("../docxUde/schema");
            const schema = createUniversalDocxSchema();
            const htmlDoc = new DOMParser().parseFromString(diff.after, "text/html");
            const pmNode = PmDOMParser.fromSchema(schema).parse(htmlDoc.body);
            parsedDoc = pmNode.toJSON() as JSONContent;
          } catch {
            parsedDoc = null;
          }
        }
        if (parsedDoc) {
          nextPmDoc = parsedDoc;
          nextContent = JSON.stringify(parsedDoc);
        }
      }
    }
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
  if (nextPmDoc) {
    updateDocxV2PmDoc(diff.relPath, nextPmDoc);
  }
  if (diff.patchKind === "ude_batch" && udeNextSideState && udeAffectedDomains.length > 0) {
    syncSideDomainsToV2Session(diff.relPath, udeNextSideState, udeAffectedDomains);
  }
  // 审计修复（2026-07-26 · D1）：open_session / headless_session diff 不再 auto-accept。
  await persistSessionSnapshot({
    ...applied.snapshot,
    source: session.isHeadless ? "headless_editor_session" : "open_editor_session",
    sessionMode: session.isHeadless ? "headless" : "ui_tab",
  });
  if (isCurrent && !isCurrent()) return;
  if (udeInverseSnapshot) {
    deStore.attachMeta(diffId, { udeInverseSnapshot });
  }
  deStore.markDraftApplied(
    diffId,
    session.content,
    session.tabState,
    nextContent,
    udeBasePmDoc as Record<string, unknown> | undefined,
  );
  await expireOverlappingPendingDiffs(
    diff.relPath,
    [diffId],
    extractDiffTargetBlockIds(diff),
    diff.patchKind === "replace_document",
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

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001
 * type:     API
 * chain:    DE-DIFF, ED-EDIT, WS-SAVE, WS-DIFF-APPLY
 * rules:    BR-CORE-STATE-001, BR-CORE-STATE-002, BR-CORE-STATE-003
 * boundary: in=UserDiffCardAccept | out=LogicalStateLifecycleOnlyOrBackgroundAtomicDiskApply
 */
/** 接受单条：已应用到打开编辑器的草稿 diff 只确认裁决态，不再触发 WS apply；保存由普通 ⌘S/save 链落盘。
 * 无 LogicalState 的后台 diff 才保留 de.accept_diff→ws.apply_diff 路径；BDocx 必须先进入编辑器草稿。
 *
 * D5 路径选择表见 A-DE-M-S-01 §4（A-CORE-C-T-01 §5.5 决议落地）：
 *   draftApplied=true → 草稿路径（de.accept_draft_diff）
 *   isDocxPath → 拒绝（必须先进草稿）
 *   其余 → 后台路径（de.accept_diff → ws.apply_diff）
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
    if (diff?.state === "error" && !diff.draftApplied) return;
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
        await callCommand<{ accepted: boolean }>("de.accept_draft_diff", {
          diffId,
          applyContext: diff.draftMode,
          baseSessionVersion: diff.baseSessionVersion,
          baseContentHash: diff.baseContentHash,
        });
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
      return;
    }
    if (diff?.relPath && edStore.getSnapshot().sessions[diff.relPath]) {
      deStore.setLocalView(diffId, "error", { errorCode: "DE_OPEN_DOC_REQUIRES_LOGICAL_STATE" });
      return;
    }
    // 审计修复（2026-07-26 · D2）：无逻辑状态→直写盘（BDocx 也不例外）。session 不存在已验证。 |

    const entry = await callCommand<{ entry_id: string; version_seq: number }>("de.accept_diff", { diffId });
    if (!scope.isCurrent()) return;
    // applying/accepted 经 SM-WS-02 + SM-DE-01 广播到达；此处仅回填展示元数据 + 重载编辑器。
    deStore.attachMeta(diffId, { timelineSeq: entry.version_seq });
    if (openPath) await openDocument(openPath);
  } catch (e) {
    if (!scope.isCurrent()) return;
    const x = e as { code?: string };
    deStore.setLocalView(diffId, "error", { errorCode: x?.code ?? "DE_ACCEPT_FAILED" });
    console.error(`de.accept_diff failed ${errMsg(e)}`);
  }
}

/** 拒绝单条：de.reject_diff（不写文件）；若 after 已进编辑器草稿，则按 before 回滚当前块。 */
export async function rejectDiff(diffId: string): Promise<void> {
  const scope = captureWorkspaceScope();
  try {
    const diff = deStore.getSnapshot().diffs.find((d) => d.diffId === diffId);
    // readonly 或已过期卡片后端状态已终结（继续调用 de.reject_diff 会触发 DE_ILLEGAL_TRANSITION），直接返回。
    if (diff?.readonly || diff?.state === "expired") return;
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
    const canBlockLevelReverseInactive = Boolean(
      inactiveSession
      && inactiveSession.content !== null
      && (
        (inactiveSession.editFormat === "html" && (diff?.blockOpsPayload || diff?.patchKind === "replace_block"))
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
    // G-5: 活跃文档整文档回滚（ude_batch / style_ops / table_ops / image_ops）若同文档后续已有已应用卡片，
    // 禁止乱序回滚先序卡以免整篇 replace_document 静默抹掉后序卡（须按 LIFO 先拒后序卡，或使用全部拒绝）
    const activeWholeDocRollback = Boolean(
      diff?.draftApplied
      && diff.relPath === edStore.getSnapshot().openPath
      && !diff.blockOpsPayload
      && (diff.patchKind === "ude_batch" || diff.styleOpsPayload?.length || diff.tableOpsPayload || diff.imageOpsPayload),
    );
    if (activeWholeDocRollback && diff?.relPath) {
      const allDiffs = deStore.getSnapshot().diffs;
      const myIdx = allDiffs.findIndex((x) => x.diffId === diffId);
      const hasLaterAppliedCard = myIdx >= 0 && allDiffs.slice(myIdx + 1).some(
        (other) => other.relPath === diff.relPath && other.draftApplied && (other.state === "pending" || other.state === "accepted"),
      );
      if (hasLaterAppliedCard) {
        deStore.setLocalView(diffId, "conflict", { errorCode: "ED_DRAFT_ROLLBACK_OUT_OF_ORDER" });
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
    const bundleSession = diff?.relPath ? edStore.getSnapshot().sessions[diff.relPath] : undefined;
    const result = await callCommand<{
      status: "rejected" | "expired";
      resource_discarded?: boolean;
      reason?: string;
    }>("de.reject_diff", {
      diffId,
      ...(bundleSession
        ? {
            logicalSessionVersion: bundleSession.sessionVersion,
            logicalContentHash: bundleSession.contentHash,
          }
        : {}),
    });
    if (!scope.isCurrent()) return;
    // The original parked AgentTurn is ended by the backend for create-bundle
    // rejection/expiry. Notify its owner instead of leaving a save wait behind.
    emitBinderEvent("binder:diff-settled", { diffId });
    if (result.status === "expired") {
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
    const { openPath, editFormat, contentFormat } = edStore.getSnapshot();
    if (inactiveSession && inactiveDraft && inactiveSession.content !== null) {
      let restoredContent: string | null = null;
      let restoredPmDoc: JSONContent | null = null;
      if (canBlockLevelReverseInactive) {
        if (inactiveSession.editFormat === "html") {
          let curPm: JSONContent | null = getDocxV2Session(inactiveDraft.relPath)?.pmDoc ?? null;
          if (!curPm) {
            try {
              const parsed = JSON.parse(inactiveSession.content) as JSONContent;
              if (parsed && typeof parsed === "object" && parsed.type === "doc") curPm = parsed;
            } catch {
              curPm = null;
            }
          }
          if (curPm) {
            const rev = diff?.blockOpsPayload
              ? applyHeadlessBlockOps(curPm, diff.blockOpsPayload, "reverse")
              : applyHeadlessReplaceBlock(
                  curPm,
                  { blockId: diff?.blockId, blockIndex: diff?.blockIndex },
                  diff?.before ?? "",
                );
            if (!rev.ok) {
              deStore.setLocalView(diffId, "error", { errorCode: rev.reason });
              return;
            }
            restoredPmDoc = rev.nextDoc;
            restoredContent = JSON.stringify(rev.nextDoc);
          }
        } else if (diff?.patchKind === "replace_block" && typeof diff.blockIndex === "number") {
          restoredContent = replaceTextBlock(inactiveSession.content, diff.blockIndex, diff.before);
        }
      } else if (inactiveDraft.baseContent !== undefined) {
        restoredContent = inactiveDraft.baseContent;
        // G-1: 非激活/无头 ude_batch 回滚时同步还原 v2SessionStore.pmDoc 与 D1–D7 非内容域
        if (diff?.patchKind === "ude_batch") {
          const basePm = (diff.draftBasePmDoc as JSONContent | undefined)
            ?? diff.udeInverseSnapshot?.doc
            ?? null;
          if (basePm) {
            restoredPmDoc = basePm;
          }
          if (diff.udeInverseSnapshot?.sideState) {
            syncSideDomainsToV2Session(
              inactiveDraft.relPath,
              diff.udeInverseSnapshot.sideState,
              diff.udeBatchPayload?.affectedDomains ?? [],
            );
          }
        }
      }
      if (restoredContent !== null) {
        edStore.updateContent(inactiveDraft.relPath, restoredContent);
        if (restoredPmDoc) {
          updateDocxV2PmDoc(inactiveDraft.relPath, restoredPmDoc);
        }
        const matchesBase = inactiveDraft.baseContent !== undefined && restoredContent === inactiveDraft.baseContent;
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
    if (
      diff?.draftApplied
      && diff.blockOpsPayload
      && diff.relPath === openPath
      && activeEditor
    ) {
      const reversed = applyStructuredBlockOperations(
        activeEditor,
        diff.blockOpsPayload,
        "reverse",
      );
      if (!reversed.ok) {
        deStore.setLocalView(diffId, "error", { errorCode: reversed.reason });
        return;
      }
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
    if (
      diff?.draftApplied &&
      diff.relPath === openPath &&
      (!diff.blockId || diff.styleOpsPayload?.length || diff.tableOpsPayload || diff.imageOpsPayload || diff.patchKind === "ude_batch") &&
      diff.draftBaseContent !== undefined
    ) {
      // D4 后置编辑检测（A-CORE-C-T-01 §5.4）：比较当前内容与 draftAfterContent。
      // 相等 = diff 生效后无用户编辑，不等 = 用户又编辑过内容。
      const preRollbackContent = getActiveDocumentContent(editFormat, contentFormat);
      const hasPostDraftEdit = diff.draftAfterContent !== undefined
        && preRollbackContent !== null
        && preRollbackContent !== diff.draftAfterContent;
      const restored = applyEditOps([{
        op: "replace_document",
        content: diff.draftBaseContent,
        format: editFormat,
        contentFormat,
        ...(diff.draftBasePmDoc ? { pmDoc: diff.draftBasePmDoc } : {}),
      }]);
      if (!restored.ok) {
        deStore.setLocalView(diffId, "error", { errorCode: "ED_DRAFT_ROLLBACK_RESTORE_FAILED" });
        return;
      }
      if (diff.patchKind === "ude_batch" && diff.udeInverseSnapshot?.sideState) {
        syncSideDomainsToV2Session(
          openPath,
          diff.udeInverseSnapshot.sideState,
          diff.udeBatchPayload?.affectedDomains ?? [],
        );
      }
      edStore.updateContent(openPath, diff.draftBaseContent);
      // draftBaseDirty（前置脏态）与 hasPostDraftEdit（后置编辑）二者取或。
      if (diff.draftBaseDirty || hasPostDraftEdit) {
        edStore.setTabState(openPath, "dirty");
      } else if (diff.draftBaseTabState) {
        edStore.setTabState(openPath, diff.draftBaseTabState);
      }
      return;
    }
    if (diff?.draftApplied && diff.blockId && diff.relPath === openPath) {
      const located = applyEditOps([{ op: "replace_block", blockId: diff.blockId, text: diff.before }]);
      if (!located.ok) deStore.setLocalView(diffId, "error", { errorCode: "ED_DRAFT_ROLLBACK_ANCHOR_LOST" });
      const currentContent = getActiveDocumentContent(editFormat, contentFormat);
      if (located.ok && currentContent !== null) {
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
export async function acceptAllDiffs(sessionId?: string): Promise<void> {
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
  deStore.setBatch("done", expired.length);
  if (dirtyBackgroundPaths.length > 0) {
    deStore.setAcceptedBackgroundPaths(dirtyBackgroundPaths);
  }
}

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
