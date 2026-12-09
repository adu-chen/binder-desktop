import type { Editor as TiptapEditor } from "@tiptap/core";
import type { DiffAnchor, DiffHostAdapter, LocateOutcome } from "../../diffCore";
import { subscribeDiffHostReady } from "../../diffCore";
import { edStore } from "../../store/edStore";
import { toGreenReview, type DiffView } from "../../store/deStore";
import { revealBlock } from "../../services/edLocate";
import type { GreenReviewValue } from "./extensions/DiffDecorationExtension";


/**
 * 收集单张 DiffCard 待插入/拆分出的目标块 ID（用于重载恢复时检测预览是否已应用，防重复插入）。
 * 同时兼容 block_ops 与 ude_batch 两种结构化载荷。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-083
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DiffView | out=InsertedBlockIdList | does_not=own_decision
 */
export function collectDiffInsertedBlockIds(diff: DiffView): string[] {
  const blockOpsInsertedIds = (diff.blockOpsPayload?.operations ?? []).flatMap((operation) => {
    const isInsert = operation.op === "insert_before"
      || operation.op === "insert_after"
      || operation.op === "append";
    const attrs = isInsert && operation.afterNode && typeof operation.afterNode === "object"
      ? (operation.afterNode as { attrs?: { blockId?: unknown } }).attrs
      : undefined;
    return typeof attrs?.blockId === "string" && attrs.blockId.trim() ? [attrs.blockId] : [];
  });
  if (blockOpsInsertedIds.length > 0) return blockOpsInsertedIds;

  if (diff.patchKind !== "ude_batch") return [];
  return (diff.udeBatchPayload?.operations ?? []).flatMap((operation) => {
    if (!operation || typeof operation !== "object") return [];
    const rec = operation as unknown as Record<string, unknown>;
    if (rec.op === "block.insert" && rec.spec && typeof rec.spec === "object") {
      const bid = (rec.spec as Record<string, unknown>).blockId;
      return typeof bid === "string" && bid.trim() ? [bid] : [];
    }
    if (rec.op === "object.insert_visual" && typeof rec.blockId === "string" && rec.blockId.trim()) {
      return [rec.blockId];
    }
    if (rec.op === "span.split_block" && typeof rec.newBlockId === "string" && rec.newBlockId.trim()) {
      return [rec.newBlockId];
    }
    return [];
  });
}

/**
 * 根据当前文档全部 DiffView 计算富文本编辑器的 GreenReview 装饰映射（纯逻辑，可独立单测）。
 * - ude_batch 按 affectedBlockIds 精准标绿；纯非内容域（页眉/页脚/水印/分节，affectedBlockIds 为空）不整篇标绿；
 * - block_ops 对插入/追加标在新块 afterNode.attrs.blockId 上，替换/删除标在目标块上；
 * - 仅未裁决且已应用预览的卡片进入映射，终态（accepted/rejected/expired）自动复位。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-441
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RichDocDiffState | out=GreenReviewMap | does_not=own_decision
 */
export function buildRichDocGreenReviewMap(
  diffs: readonly DiffView[],
  openPath: string,
  allDocumentBlockIds: () => string[],
): Map<string, GreenReviewValue> {
  const map = new Map<string, GreenReviewValue>();
  let cachedAllBlockIds: string[] | null = null;
  const getAllBlockIds = () => {
    if (cachedAllBlockIds === null) {
      cachedAllBlockIds = allDocumentBlockIds();
    }
    return cachedAllBlockIds;
  };

  for (const d of diffs) {
    const gr = toGreenReview(d.state);
    if (!gr || d.relPath !== openPath) continue;

    if (d.draftApplied && d.patchKind === "ude_batch" && d.udeBatchPayload) {
      for (const blockId of d.udeBatchPayload.affectedBlockIds ?? []) {
        if (blockId) map.set(blockId, gr);
      }
      continue;
    }
    if (d.draftApplied && d.imageAffectedBlockIds?.length) {
      for (const blockId of d.imageAffectedBlockIds) {
        if (blockId) map.set(blockId, gr);
      }
      continue;
    }
    if (d.draftApplied && d.blockOpsPayload) {
      for (const operation of d.blockOpsPayload.operations) {
        const inserted = operation.op === "insert_before"
          || operation.op === "insert_after"
          || operation.op === "append";
        const attrs = operation.afterNode && typeof operation.afterNode === "object"
          ? (operation.afterNode as { attrs?: { blockId?: unknown } }).attrs
          : undefined;
        const insertedId = typeof attrs?.blockId === "string" ? attrs.blockId : "";
        const target = inserted ? insertedId : operation.blockId;
        if (target) map.set(target, gr);
      }
      continue;
    }
    if (d.blockId && d.draftApplied) {
      if (d.styleOpsPayload?.length) {
        for (const op of d.styleOpsPayload) {
          if (op.blockId) map.set(op.blockId, gr);
        }
      }
      map.set(d.blockId, gr);
      continue;
    }
    if (d.draftApplied) {
      for (const blockId of getAllBlockIds()) {
        if (blockId) map.set(blockId, gr);
      }
    }
  }
  return map;
}

/** 创建富文本宿主（TipTap / DOCX / MD / TXT）的 DiffHostAdapter 实例。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-ED-ED-EDIT-403
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-DE-DATA-001
 * boundary: in=RichDocDiffAdapterDeps | out=RichDocDiffAdapter | does_not=own_db_truth | consumer=BR-DE-DATA-001
 */
export function createRichDocDiffAdapter(
  editor: TiptapEditor,
  isVisible: () => boolean,
): DiffHostAdapter {
  return {
    hostKind: "rich_doc",
    previewMode: "in_place_draft",
    isReady: (relPath: string) => {
      const snap = edStore.getSnapshot();
      return Boolean(
        isVisible()
        && !editor.isDestroyed
        && snap.openPath === relPath
        && snap.loadSeq > 0,
      );
    },
    onReady: (listener) => subscribeDiffHostReady("rich_doc", listener),
    locate: async (relPath: string, anchor: DiffAnchor): Promise<LocateOutcome> => {
      if (anchor.kind === "document_scope") {
        return { status: "located_document", domain: anchor.domain };
      }
      if (anchor.kind !== "rich_block") {
        return { status: "anchor_lost", triedTargets: [] };
      }
      const snap = edStore.getSnapshot();
      if (relPath && snap.openPath !== relPath) {
        return { status: "host_unavailable", reason: "ready_timeout" };
      }
      const candidates = [
        anchor.primaryBlockId,
        ...(anchor.fallbackBlockIds ?? []),
      ].filter((id): id is string => Boolean(id && id.trim()));
      if (candidates.length === 0) {
        return { status: "anchor_lost", triedTargets: [] };
      }
      for (let i = 0; i < candidates.length; i += 1) {
        const id = candidates[i];
        if (revealBlock(id) === "located") {
          return i === 0
            ? { status: "located", resolvedTarget: id }
            : { status: "located_fallback", resolvedTarget: id, reason: "primary_deleted_or_changed" };
        }
      }
      return { status: "anchor_lost", triedTargets: candidates };
    },
  };
}
