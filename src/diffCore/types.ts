import type { EditorHostKind } from "../components/ed/editorHostRegistry";
import type { DiffView } from "../store/deStore";

/**
 * @GOV
 * codes:    BR-DE-DATA-001-DATA-DE-DE-DIFF-020, BR-DE-STATE-001-DATA-DE-DE-DIFF-020
 * type:     DATA
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001, BR-DE-STATE-001
 * term_ref: TERM-DE-001, TERM-DE-003
 * boundary: in=CrossHostDiffAnchorAndOutcomeContracts | out=HostAgnosticDiffCoreTypes | does_not=import_editor_specific_runtime
 */

export type DiffHostKind = Exclude<EditorHostKind, "preview">;

export type DiffPreviewMode = "in_place_draft" | "isolated_overlay";

/**
 * 多宿主统一 Diff 锚点模型（判别联合）：
 * - rich_block：DOCX / MD / 富文本块级主锚与回退锚点列表
 * - html_dom：独立 HTML 画布（iframe 探针 sid 与源码行号）
 * - sheet_range：XLSX 工作表范围（预留 P2 收编）
 * - pptx_shape：PPTX 幻灯片与形状（预留 P2 收编）
 * - text_line：纯文本行区间
 * - document_scope：整文档或纯非正文域（页眉/页脚/水印/样式表/元数据）
 */
export type DiffAnchor =
  | {
      kind: "rich_block";
      primaryBlockId: string;
      fallbackBlockIds?: string[];
      charRange?: { start: number; end: number };
      blockIndex?: number | null;
    }
  | {
      kind: "html_dom";
      primarySid: number;
      fallbackSids?: number[];
      cssPath?: string;
      line?: number;
    }
  | {
      kind: "sheet_range";
      sheetId: string;
      sheetName: string;
      rangeA1: string;
    }
  | {
      kind: "pptx_shape";
      slideIndex: number;
      slideId?: string;
      shapeId?: string;
    }
  | {
      kind: "text_line";
      startLine: number;
      endLine: number;
    }
  | {
      kind: "document_scope";
      domain?: string;
    };

/** 精细化定位诊断结果：区分主锚命中、回退锚命中、文档级定位、宿主未就绪与真正锚点失效。 */
export type LocateOutcome =
  | { status: "located"; resolvedTarget?: string }
  | { status: "located_fallback"; resolvedTarget: string; reason: "primary_deleted_or_changed" | "untrusted_preview_static" }
  | { status: "located_document"; domain?: string }
  | { status: "host_unavailable"; reason: "open_failed" | "ready_timeout" | "no_adapter" }
  | { status: "anchor_lost"; triedTargets: string[] };

export interface HostRollbackResult {
  ok: boolean;
  reason?: string;
}

/**
 * 编辑器宿主 Diff 适配器协议（DiffHostAdapter）。
 * DiffCore 编排内核零编辑器依赖，通过本协议与具体宿主（TipTap / HtmlCanvas / Sheet / Pptx）解耦通信。
 */
export interface DiffHostAdapter {
  readonly hostKind: DiffHostKind;
  readonly previewMode: DiffPreviewMode;

  /** 目标文档的编辑器宿主实例是否已挂载并完成首帧初始化。 */
  isReady(relPath: string): boolean;

  /** 订阅宿主就绪通知；返回取消订阅函数。 */
  onReady(listener: (relPath: string) => void): () => void;

  /** 按宿主原生方式精准定位锚点并滚动居中高亮。 */
  locate(relPath: string, anchor: DiffAnchor): Promise<LocateOutcome>;

  /** 可选：原地草稿宿主提供受控整文档回滚入口（如 HtmlCanvasEditor 的 commitSource）。 */
  rollbackDocumentDraft?(relPath: string, baseContent: string): HostRollbackResult;

  /**
   * 可选：块级/行级局部回滚（ED-TXT-2）。宿主按锚点只把目标区间恢复为 baseContent 对应区间，
   * 保留目标区间之外的用户后置编辑；不支持该锚点时返回 ok:false，由调用方回退整文档。
   */
  rollbackBlockDraft?(relPath: string, baseContent: string, anchor: DiffAnchor): HostRollbackResult;
}

function pushUnique(target: string[], value: string | null | undefined): void {
  const clean = typeof value === "string" ? value.trim() : "";
  if (clean && !target.includes(clean)) {
    target.push(clean);
  }
}

/** 从 DiffView 提取所有按优先级排列的 rich_block 候选 blockId（主锚优先，其后为各载荷受影响块）。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-015
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=RichBlockNodes | out=BlockAnchorIdList | does_not=own_decision
 */
export function collectRichBlockAnchorIds(diff: Pick<
  DiffView,
  "blockId" | "udeBatchPayload" | "imageAffectedBlockIds" | "blockOpsPayload" | "styleOpsPayload"
>): string[] {
  const ids: string[] = [];
  pushUnique(ids, diff.blockId);

  if (diff.udeBatchPayload?.affectedBlockIds?.length) {
    for (const id of diff.udeBatchPayload.affectedBlockIds) {
      pushUnique(ids, id);
    }
  }
  if (diff.udeBatchPayload?.operations?.length) {
    for (const op of diff.udeBatchPayload.operations) {
      if (!op || typeof op !== "object") continue;
      const rec = op as unknown as Record<string, unknown>;
      pushUnique(ids, typeof rec.blockId === "string" ? rec.blockId : undefined);
      pushUnique(ids, typeof rec.tableId === "string" ? rec.tableId : undefined);
      pushUnique(ids, typeof rec.targetBlockId === "string" ? rec.targetBlockId : undefined);
      pushUnique(ids, typeof rec.newBlockId === "string" ? rec.newBlockId : undefined);
      if (rec.spec && typeof rec.spec === "object") {
        const spec = rec.spec as Record<string, unknown>;
        pushUnique(ids, typeof spec.blockId === "string" ? spec.blockId : undefined);
      }
    }
  }
  if (diff.imageAffectedBlockIds?.length) {
    for (const id of diff.imageAffectedBlockIds) {
      pushUnique(ids, id);
    }
  }
  if (diff.blockOpsPayload?.operations?.length) {
    for (const op of diff.blockOpsPayload.operations) {
      const inserted = op.op === "insert_before" || op.op === "insert_after" || op.op === "append";
      const afterAttrs = op.afterNode && typeof op.afterNode === "object"
        ? (op.afterNode as { attrs?: { blockId?: unknown } }).attrs
        : undefined;
      const insertedId = typeof afterAttrs?.blockId === "string" ? afterAttrs.blockId : "";
      if (inserted && insertedId) pushUnique(ids, insertedId);
      pushUnique(ids, op.blockId);
    }
  }
  if (diff.styleOpsPayload?.length) {
    for (const op of diff.styleOpsPayload) {
      pushUnique(ids, op.blockId);
    }
  }
  return ids;
}

/** 从 DiffView 派生标准 DiffAnchor（优先使用显式 diff.anchor，向后兼容 v1 字段）。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-016
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffPayload | out=DiffAnchor | does_not=own_decision
 */
export function deriveDiffAnchor(diff: DiffView): DiffAnchor {
  if (diff.anchor) return diff.anchor;

  const richIds = collectRichBlockAnchorIds(diff);
  if (richIds.length > 0) {
    return {
      kind: "rich_block",
      primaryBlockId: richIds[0],
      fallbackBlockIds: richIds.slice(1),
      blockIndex: diff.blockIndex ?? null,
    };
  }

  // W2.3（DIFF-P1-01 / DIFF-P2-06）：纯文本/代码宿主的块级修改按 1-based 行号派生 text_line 锚点
  if (
    typeof diff.blockIndex === "number"
    && Number.isInteger(diff.blockIndex)
    && diff.blockIndex >= 0
    && (
      diff.hostKind === "plain_text"
      || (diff.patchKind === "replace_block" && Boolean(diff.relPath && !/\.(?:docx|md|markdown|html?|xlsx|pptx)$/i.test(diff.relPath)))
    )
  ) {
    const line = diff.blockIndex + 1;
    const afterLineCount = typeof diff.after === "string" && diff.after.length > 0
      ? diff.after.replace(/\r\n/g, "\n").split("\n").length
      : 1;
    return {
      kind: "text_line",
      startLine: line,
      endLine: line + Math.max(0, afterLineCount - 1),
    };
  }

  const nonContentDomain = diff.udeBatchPayload?.affectedDomains?.find(Boolean);
  return {
    kind: "document_scope",
    ...(nonContentDomain ? { domain: nonContentDomain } : {}),
  };
}

/** 判断 DiffView 是否具备可交互定位的锚点（非文档级锚点，或显式声明了 document_scope 锚点且有 relPath）。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-017
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffAnchor | out=LocatableAnchorBoolean | does_not=own_decision
 */
export function hasLocatableAnchor(diff: DiffView): boolean {
  const anchor = deriveDiffAnchor(diff);
  if (anchor.kind !== "document_scope") return true;
  return Boolean(diff.anchor?.kind === "document_scope" && diff.relPath?.trim());
}
