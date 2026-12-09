import type { JSONContent } from "@tiptap/core";
import type { DiffView } from "../store/deStore";
import { deStore } from "../store/deStore";
import { getDocxV2Session, updateDocxV2PmDoc } from "../docxEngine/v2SessionStore";
import { syncSideDomainsToV2Session } from "../docxUde/adapters";
import { applyHeadlessBlockOps, applyHeadlessReplaceBlock } from "./edHeadlessPm";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-180, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-180
 * type:     EFFECT
 * chain:    ED-EDIT, DE-DIFF
 * rules:    BR-CORE-STATE-001, BR-DE-DATA-001
 * term_ref: TERM-DE-001, TERM-ED-001
 * boundary: in=InactiveOrHeadlessDocxSessionAndPendingDiff | out=NextProseMirrorDocAndInverseSnapshotOrErrorCode | does_not=write_disk_or_change_sm_de_terminal
 */

export type RichDocOpenSessionPreviewResult =
  | {
      ok: true;
      nextContent: string;
      nextPmDoc: JSONContent;
      udeBasePmDoc?: JSONContent;
      udeInverseSnapshot?: DiffView["udeInverseSnapshot"];
      udeNextSideState?: NonNullable<DiffView["udeInverseSnapshot"]>["sideState"];
      udeAffectedDomains: string[];
    }
  | {
      ok: false;
      errorCode: string;
    };

function resolveBasePmDoc(relPath: string, sessionContent: string): JSONContent | null {
  let basePmDoc: JSONContent | null = getDocxV2Session(relPath)?.pmDoc ?? null;
  if (!basePmDoc) {
    try {
      const parsed = JSON.parse(sessionContent) as JSONContent;
      if (parsed && typeof parsed === "object" && parsed.type === "doc") basePmDoc = parsed;
    } catch {
      basePmDoc = null;
    }
  }
  return basePmDoc;
}

/**
 * 在非激活/无头 DOCX 2.0（editFormat === "html"）会话上执行前向试算预览：
 * 统一承载 ude_batch / block_ops / replace_block / replace_document 四种富文本载荷，
 * 使 deService.ts 不直接依赖 ProseMirror Schema、edHeadlessPm 与 UDE 事务细节。
 */
/**
 * @GOV
 * codes:    BR-ED-STATE-001-EFFECT-ED-ED-EDIT-516
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-001
 * boundary: in=RichDocSessionAndDiff | out=PreviewedSessionDiff | effect=memory | does_not=own_db_truth
 */
export async function previewRichDocOpenSessionDiff(
  diff: DiffView,
  relPath: string,
  sessionContent: string,
): Promise<RichDocOpenSessionPreviewResult> {
  const basePmDoc = resolveBasePmDoc(relPath, sessionContent);
  if (!basePmDoc) {
    return { ok: false, errorCode: "ED_OPEN_SESSION_APPLY_FAILED" };
  }

  if (diff.patchKind === "ude_batch" && diff.udeBatchPayload) {
    const { executeEditorUdeTransaction } = await import("./edUdeBridge");
    // G-1: 先以 stage 无副作用试算，待 edStore.applySessionContent 乐观锁通过后再提交 v2SessionStore 与非内容域
    let udeRes = executeEditorUdeTransaction(relPath, {
      operations: diff.udeBatchPayload.operations,
      expectedRevision: diff.udeBatchPayload.expectedRevision,
      expectedContentHash: diff.udeBatchPayload.expectedContentHash,
      commitMode: "stage",
    });
    if (!udeRes.ok && udeRes.error.code === "STALE_DOCUMENT") {
      const hasEarlierAppliedUde = deStore
        .getSnapshot()
        .diffs
        .some((other) => other.diffId !== diff.diffId && other.relPath === relPath && other.draftApplied && other.patchKind === "ude_batch");
      if (hasEarlierAppliedUde) {
        udeRes = executeEditorUdeTransaction(relPath, {
          operations: diff.udeBatchPayload.operations,
          commitMode: "stage",
        });
      }
    }
    if (!udeRes.ok) {
      return { ok: false, errorCode: `UDE_${udeRes.error.code}` };
    }
    const nextPmDoc = udeRes.nextState.editorState.doc.toJSON() as JSONContent;
    return {
      ok: true,
      nextContent: JSON.stringify(nextPmDoc),
      nextPmDoc,
      udeBasePmDoc: basePmDoc,
      udeInverseSnapshot: udeRes.inverseSnapshot,
      udeNextSideState: udeRes.nextState.sideState,
      udeAffectedDomains: [...udeRes.affectedDomains],
    };
  }

  if (diff.patchKind === "block_ops" && diff.blockOpsPayload) {
    const res = applyHeadlessBlockOps(basePmDoc, diff.blockOpsPayload, "forward");
    if (!res.ok) return { ok: false, errorCode: res.reason };
    return {
      ok: true,
      nextContent: JSON.stringify(res.nextDoc),
      nextPmDoc: res.nextDoc,
      udeAffectedDomains: [],
    };
  }

  if (diff.patchKind === "replace_block") {
    const res = applyHeadlessReplaceBlock(
      basePmDoc,
      { blockId: diff.blockId, blockIndex: diff.blockIndex },
      diff.after,
    );
    if (!res.ok) return { ok: false, errorCode: res.reason };
    return {
      ok: true,
      nextContent: JSON.stringify(res.nextDoc),
      nextPmDoc: res.nextDoc,
      udeAffectedDomains: [],
    };
  }

  if (diff.patchKind === "replace_document") {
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
      return {
        ok: true,
        nextContent: JSON.stringify(parsedDoc),
        nextPmDoc: parsedDoc,
        udeAffectedDomains: [],
      };
    }
  }

  return { ok: false, errorCode: "ED_OPEN_SESSION_APPLY_FAILED" };
}

/** 提交非激活/无头 DOCX 预览到 v2SessionStore 与非内容域。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-001-EFFECT-ED-ED-EDIT-517
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-001
 * boundary: in=RichDocSessionAndPreview | out=CommittedSessionPreview | effect=memory | does_not=own_db_truth
 */
export function commitRichDocOpenSessionPreview(
  relPath: string,
  result: Extract<RichDocOpenSessionPreviewResult, { ok: true }>,
  patchKind: DiffView["patchKind"],
): void {
  updateDocxV2PmDoc(relPath, result.nextPmDoc);
  if (patchKind === "ude_batch" && result.udeNextSideState && result.udeAffectedDomains.length > 0) {
    syncSideDomainsToV2Session(relPath, result.udeNextSideState, result.udeAffectedDomains);
  }
}

/** 逆向回滚非激活/无头 DOCX 的块级修改（block_ops / replace_block）。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-001-EFFECT-ED-ED-EDIT-518
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-001
 * boundary: in=RichDocSessionAndBlockDiff | out=ReversedBlockDiff | effect=memory | does_not=own_db_truth
 */
export function reverseRichDocInactiveBlockDiff(
  diff: DiffView,
  relPath: string,
  sessionContent: string,
): { ok: true; restoredContent: string; restoredPmDoc: JSONContent } | { ok: false; errorCode: string } {
  const curPm = resolveBasePmDoc(relPath, sessionContent);
  if (!curPm) {
    return { ok: false, errorCode: "ED_OPEN_SESSION_PM_MISSING" };
  }
  const rev = diff.blockOpsPayload
    ? applyHeadlessBlockOps(curPm, diff.blockOpsPayload, "reverse")
    : applyHeadlessReplaceBlock(
        curPm,
        { blockId: diff.blockId, blockIndex: diff.blockIndex },
        diff.before ?? "",
      );
  if (!rev.ok) {
    return { ok: false, errorCode: rev.reason };
  }
  return {
    ok: true,
    restoredContent: JSON.stringify(rev.nextDoc),
    restoredPmDoc: rev.nextDoc,
  };
}

/** 回滚非激活/无头 ude_batch 的 v2SessionStore 非内容域并返回基线 PM 文档。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-001-EFFECT-ED-ED-EDIT-519
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-001
 * boundary: in=RichDocSessionAndSideDomains | out=RestoredSideDomains | effect=memory | does_not=own_db_truth
 */
export function restoreRichDocUdeSideDomains(
  diff: DiffView,
  relPath: string,
): JSONContent | null {
  if (diff.patchKind !== "ude_batch") return null;
  if (diff.udeInverseSnapshot?.sideState) {
    syncSideDomainsToV2Session(
      relPath,
      diff.udeInverseSnapshot.sideState,
      diff.udeBatchPayload?.affectedDomains ?? [],
    );
  }
  return (diff.draftBasePmDoc as JSONContent | undefined)
    ?? diff.udeInverseSnapshot?.doc
    ?? null;
}
