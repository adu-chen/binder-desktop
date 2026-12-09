import { Fragment, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { COVER_LINE_PRESENTATIONS } from "../components/ed/extensions/CoverPage";
import {
  allocateUniqueImageId,
  allocateUniqueNonParaBlockId,
  allocateUniqueParaBlockId,
  allocateUniqueTableId,
} from "../docxEngine/blockAnchors";
import { encodeFnPlotAlt, encodeVisualAssetAlt } from "../components/ed/extensions/ResizableImage";
import { buildFunctionPlotSvg } from "../services/edFunctionPlot";
import { buildCharIndexMap } from "./charIndexMap";
import { applyFormatPatchToMarks, findBlockById } from "./spanOps";
import {
  applyParagraphStylePatch,
  extractDominantRunMarks,
  extractInheritedParagraphAttrs,
} from "./styleCascade";
import type {
  BlockInsertSpec,
  InlineRunSpec,
  UdeBlockAndObjectOperation,
  UdeDiagnosticError,
  UdeDiffHighlight,
  UdeFunctionPlotInputSpec,
  UdeOpDiagnostic,
  UdeOperation,
  UdeVisualKind,
} from "./types";

// F-C04: 统一 Callout 语义 variant → Callout.ts / pmToDocxPatch 识别的 borderColor / bgColor 映射（供 block.insert 与 block.convert 共用）
const CALLOUT_VARIANT_COLORS: Record<string, { borderColor: string; bgColor: string }> = {
  info: { borderColor: "#2563EB", bgColor: "#EFF6FF" },
  warning: { borderColor: "#D97706", bgColor: "#FFFBEB" },
  success: { borderColor: "#16A34A", bgColor: "#F0FDF4" },
  danger: { borderColor: "#DC2626", bgColor: "#FEF2F2" },
  note: { borderColor: "#475569", bgColor: "#F8FAFC" },
};

/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-138, BR-ED-DATA-007-EFFECT-ED-ED-EDIT-138
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-DATA-007
 * boundary: in=EditorStateAndBlockTableObjectOp | out=SingleStepPmTransactionOrDiagnosticError | does_not=write_disk_or_mount_dom
 */

export interface UsedIdsPool {
  blockIds: Set<string>;
  tableIds: Set<string>;
  imageIds: Set<string>;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-067
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDocumentNode | out=UsedIdsPool | does_not=own_decision
 */
export function collectUsedIds(doc: PMNode): UsedIdsPool {
  const blockIds = new Set<string>();
  const tableIds = new Set<string>();
  const imageIds = new Set<string>();
  doc.descendants((node) => {
    if (typeof node.attrs?.blockId === "string" && node.attrs.blockId) blockIds.add(node.attrs.blockId);
    if (typeof node.attrs?.tableId === "string" && node.attrs.tableId) tableIds.add(node.attrs.tableId);
    if (typeof node.attrs?.binderImageId === "string" && node.attrs.binderImageId) imageIds.add(node.attrs.binderImageId);
  });
  return { blockIds, tableIds, imageIds };
}

/**
 * W-4 单一真值分配器：统一新建表格的 `blockId` 与 `tableId` 分配逻辑，
 * 供 `pinUdeOperationIds` 与 `buildBlockNodeFromSpec` 共用，消除重复实现。
 * - 未显式指定时两者共用同一 `b_tbl_<HEX8>`，保证写入回执与 `docx_inspect` 零双轨漂移；
 * - 仅指定其一时另一方复用同一值（冲突时安全回退分配唯一 ID）。
 */
function allocateUnifiedTableIds(
  explicitBlockId: string | null,
  explicitTableId: string | null,
  pool: UsedIdsPool,
): { blockId: string; tableId: string } {
  if (explicitBlockId && explicitTableId) {
    return {
      blockId: allocateUniqueNonParaBlockId(explicitBlockId, pool.blockIds),
      tableId: allocateUniqueTableId(explicitTableId, pool.tableIds),
    };
  }
  if (explicitTableId) {
    const tableId = allocateUniqueTableId(explicitTableId, pool.tableIds);
    const blockId = pool.blockIds.has(tableId)
      ? allocateUniqueNonParaBlockId(null, pool.blockIds)
      : (pool.blockIds.add(tableId), tableId);
    return { blockId, tableId };
  }
  if (explicitBlockId) {
    const blockId = allocateUniqueNonParaBlockId(explicitBlockId, pool.blockIds);
    const tableId = pool.tableIds.has(blockId)
      ? allocateUniqueTableId(null, pool.tableIds)
      : (pool.tableIds.add(blockId), blockId);
    return { blockId, tableId };
  }
  let unified = allocateUniqueTableId(null, pool.tableIds);
  while (pool.blockIds.has(unified)) {
    unified = allocateUniqueTableId(null, pool.tableIds);
  }
  pool.blockIds.add(unified);
  return { blockId: unified, tableId: unified };
}

/**
 * 为未显式指定 blockId / tableId / binderImageId / newBlockId 的 UDE 插入/拆分操作预分配稳定唯一 ID，
 * 确保 `ude_stage` 阶段写入 PendingDiff `_projection.blockId` 的 ID 与后续 `accept` 真正落库时完全一致，
 * 杜绝 `目标块已不可定位` 漂移。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-334
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=UdeOperations | out=PinnedUdeOperations | does_not=own_decision
 */
export function pinUdeOperationIds(doc: PMNode, operations: readonly UdeOperation[]): UdeOperation[] {
  const pool = collectUsedIds(doc);
  return operations.map((op) => {
    if (op.op === "block.insert") {
      const spec = op.spec as Record<string, unknown> | undefined;
      if (!spec || typeof spec !== "object") return op;
      const nodeType = spec.nodeType;
      const isParaLike = nodeType === "paragraph" || nodeType === "heading" || nodeType === "codeBlock";
      const nextSpec: Record<string, unknown> = { ...spec };
      if (nodeType === "table") {
        const rawBid = typeof nextSpec.blockId === "string" && nextSpec.blockId.trim() ? nextSpec.blockId.trim() : null;
        const rawTid = typeof nextSpec.tableId === "string" && nextSpec.tableId.trim() ? nextSpec.tableId.trim() : null;
        const ids = allocateUnifiedTableIds(rawBid, rawTid, pool);
        nextSpec.blockId = ids.blockId;
        nextSpec.tableId = ids.tableId;
      } else if (typeof nextSpec.blockId !== "string" || !nextSpec.blockId.trim()) {
        nextSpec.blockId = isParaLike
          ? allocateUniqueParaBlockId(null, pool.blockIds)
          : allocateUniqueNonParaBlockId(null, pool.blockIds);
      } else {
        pool.blockIds.add(nextSpec.blockId);
      }
      if (
        (nodeType === "imageBlock" || nodeType === "visualBlock")
        && (typeof nextSpec.binderImageId !== "string" || !nextSpec.binderImageId.trim())
      ) {
        nextSpec.binderImageId = allocateUniqueImageId(null, pool.imageIds);
      }
      return { ...op, spec: nextSpec as BlockInsertSpec };
    }
    if (op.op === "object.insert_visual") {
      const nextBlockId = typeof op.blockId === "string" && op.blockId.trim()
        ? (pool.blockIds.add(op.blockId), op.blockId)
        : allocateUniqueNonParaBlockId(null, pool.blockIds);
      const nextImageId = typeof op.binderImageId === "string" && op.binderImageId.trim()
        ? (pool.imageIds.add(op.binderImageId), op.binderImageId)
        : allocateUniqueImageId(null, pool.imageIds);
      return { ...op, blockId: nextBlockId, binderImageId: nextImageId };
    }
    if (op.op === "span.split_block") {
      if (typeof op.newBlockId === "string" && op.newBlockId.trim()) {
        pool.blockIds.add(op.newBlockId);
        return op;
      }
      return { ...op, newBlockId: allocateUniqueParaBlockId(null, pool.blockIds) };
    }
    return op;
  });
}

function coerceInlineRuns(content: unknown): InlineRunSpec[] {
  if (!content) return [];
  if (Array.isArray(content)) {
    const out: InlineRunSpec[] = [];
    for (const item of content) {
      if (typeof item === "string") {
        if (item.length > 0) out.push({ text: item });
      } else if (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string") {
        out.push(item as InlineRunSpec);
      }
    }
    return out;
  }
  if (typeof content === "object" && typeof (content as { text?: unknown }).text === "string") {
    return [content as InlineRunSpec];
  }
  return [];
}

function buildInlineNodes(
  schema: Schema,
  content: string | InlineRunSpec[] | InlineRunSpec | undefined,
  baseMarks: readonly Mark[] = [],
): PMNode[] {
  if (!content) return [];
  if (typeof content === "string") {
    return content.length > 0 ? [schema.text(content, baseMarks)] : [];
  }
  const runs = coerceInlineRuns(content);
  const out: PMNode[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const marks = run.format
      ? applyFormatPatchToMarks(schema, baseMarks, run.format)
      : baseMarks;
    out.push(schema.text(run.text, marks));
  }
  return out;
}

function plainTextOfInlineSpec(content: string | InlineRunSpec[] | InlineRunSpec | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return coerceInlineRuns(content).map((r) => r.text).join("");
}

function buildParagraphNode(
  schema: Schema,
  content: string | InlineRunSpec[] | InlineRunSpec | undefined,
  attrs: Record<string, unknown>,
  baseMarks: readonly Mark[] = [],
): PMNode {
  const inline = buildInlineNodes(schema, content, baseMarks);
  return schema.nodes.paragraph.create(attrs, inline);
}

/** 提取表格每列原生 OOXML twips 列宽（仅在 tblNode.attrs.ooxmlColWidthsTwips 有效时返回）。 */
function extractTableColWidthsTwips(tblNode: PMNode, map: TableMap): number[] | null {
  const raw = tblNode.attrs?.ooxmlColWidthsTwips;
  if (!Array.isArray(raw) || raw.length < map.width) return null;
  const out = raw.slice(0, map.width).map((v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0));
  if (out.some((v) => v <= 0)) return null;
  return out;
}

/** 提取表格每列像素宽度（优先取单元格 colwidth，缺省时按 ooxmlColWidthsTwips 折算）。 */
function extractTableColWidthsPx(tblNode: PMNode, map: TableMap): number[] | null {
  const widths = new Array<number>(map.width).fill(0);
  let hasAnyCellWidth = false;
  tblNode.forEach((rowNode) => {
    let col = 0;
    rowNode.forEach((cellNode) => {
      const span = Math.max(1, Number(cellNode.attrs?.colspan ?? 1));
      const cw = cellNode.attrs?.colwidth;
      if (Array.isArray(cw)) {
        for (let k = 0; k < span && col + k < map.width; k += 1) {
          const val = Number(cw[k]);
          if (Number.isFinite(val) && val > 0 && widths[col + k] <= 0) {
            widths[col + k] = Math.round(val);
            hasAnyCellWidth = true;
          }
        }
      }
      col += span;
    });
  });
  const twips = extractTableColWidthsTwips(tblNode, map);
  if (!hasAnyCellWidth && !twips) return null;
  for (let c = 0; c < map.width; c += 1) {
    if (widths[c] <= 0) {
      widths[c] = twips ? Math.max(48, Math.round((twips[c] * 96) / 1440)) : 120;
    }
  }
  return widths;
}

/** 插入新列时保持原表总宽不变：既有列按 n/(n+1) 等比缩放，新列承接剩余宽度。 */
function scaleWidthsForInsert(
  widths: number[],
  insertAt: number,
  minVal: number,
): { nextWidths: number[]; insertedWidth: number } {
  const total = widths.reduce((sum, w) => sum + w, 0);
  const scale = widths.length / (widths.length + 1);
  const scaled = widths.map((w) => Math.max(minVal, Math.round(w * scale)));
  const scaledSum = scaled.reduce((sum, w) => sum + w, 0);
  const insertedWidth = Math.max(minVal, total - scaledSum);
  const nextWidths = [...scaled];
  nextWidths.splice(Math.max(0, Math.min(insertAt, nextWidths.length)), 0, insertedWidth);
  return { nextWidths, insertedWidth };
}

/** 删除列时移除对应列宽并按原总宽等比回扩剩余列。 */
function scaleWidthsForDelete(widths: number[], deleteAt: number, minVal: number): number[] {
  const total = widths.reduce((sum, w) => sum + w, 0);
  const remaining = widths.filter((_, idx) => idx !== deleteAt);
  if (remaining.length === 0) return [];
  const remSum = remaining.reduce((sum, w) => sum + w, 0);
  if (remSum <= 0) return remaining.map(() => Math.max(minVal, Math.round(total / remaining.length)));
  const expanded = remaining.map((w) => Math.max(minVal, Math.round((w * total) / remSum)));
  const diff = total - expanded.reduce((sum, w) => sum + w, 0);
  if (diff !== 0 && expanded.length > 0) {
    expanded[expanded.length - 1] = Math.max(minVal, expanded[expanded.length - 1] + diff);
  }
  return expanded;
}

export interface NormalizedFunctionPlotSpec {
  expressions: string;
  xMin: string;
  xMax: string;
  yMin: string;
  yMax: string;
  strokeColor: string;
  strokeWidth: number;
  showGrid: boolean;
  showLegend: boolean;
  equalAspect: boolean;
  title: string;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-335
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawFunctionPlotInput | out=NormalizedFunctionPlotInput | does_not=own_decision
 */
export function normalizeFunctionPlotInput(
  raw: string | UdeFunctionPlotInputSpec,
): { ok: true; canonical: NormalizedFunctionPlotSpec; expressionsList: string[] } | { ok: false; error: UdeDiagnosticError } {
  const input: UdeFunctionPlotInputSpec = typeof raw === "string"
    ? { expressions: raw }
    : (raw && typeof raw === "object" ? raw : { expressions: "" });
  const rawExpr = typeof input.expressions === "string" ? input.expressions.trim() : "";
  const expressionsList = rawExpr
    .split(/\r?\n|;/)
    .map((line) => line.replace(/^[fyg]\s*\(\s*x\s*\)\s*=\s*/i, "").replace(/^y\s*=\s*/i, "").trim())
    .filter(Boolean);
  if (expressionsList.length === 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_OPERATION",
        message: "functionPlot 必须提供至少一条关于 x 的函数表达式（如 \"x^2 - 2*x - 3\"）",
        reason: "empty_function_expression",
      },
    };
  }
  const canonical: NormalizedFunctionPlotSpec = {
    expressions: expressionsList.join("\n"),
    xMin: input.xMin !== undefined && String(input.xMin).trim() !== "" ? String(input.xMin).trim() : "-6",
    xMax: input.xMax !== undefined && String(input.xMax).trim() !== "" ? String(input.xMax).trim() : "6",
    yMin: input.yMin !== undefined && String(input.yMin).trim() !== "" ? String(input.yMin).trim() : "",
    yMax: input.yMax !== undefined && String(input.yMax).trim() !== "" ? String(input.yMax).trim() : "",
    strokeColor: typeof input.strokeColor === "string" && input.strokeColor.trim() ? input.strokeColor.trim() : "#1D4ED8",
    strokeWidth: Number.isFinite(Number(input.strokeWidth)) && Number(input.strokeWidth) > 0 ? Number(input.strokeWidth) : 2,
    showGrid: input.showGrid !== false,
    showLegend: Boolean(input.showLegend),
    equalAspect: Boolean(input.equalAspect),
    title: typeof input.title === "string" ? input.title.trim() : "",
  };
  return { ok: true, canonical, expressionsList };
}

function svgStringToDataUrl(svg: string): string {
  try {
    const utf8 = new TextEncoder().encode(svg);
    let bin = "";
    for (let i = 0; i < utf8.length; i += 1) bin += String.fromCharCode(utf8[i]);
    if (typeof btoa === "function") {
      return `data:image/svg+xml;base64,${btoa(bin)}`;
    }
  } catch {
    // fallback to URI encoding
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 供同源注册表 1:1 治理单测校验：当前块与对象执行器真实支持的全部节点类型与视觉引擎。 */
export const UDE_IMPLEMENTED_BLOCK_NODE_TYPES = [
  "paragraph",
  "heading",
  "codeBlock",
  "blockquote",
  "callout",
  "bulletList",
  "orderedList",
  "taskList",
  "horizontalRule",
  "table",
  "tocBlock",
  "columnChart",
  "shape",
  "coverPage",
  "mathBlock",
  "imageBlock",
  "visualBlock",
] as const;

export const UDE_IMPLEMENTED_VISUAL_KINDS: readonly UdeVisualKind[] = [
  "abc",
  "functionPlot",
  "mermaid",
  "svg",
  "geoMap",
] as const;

/** 根据 `BlockInsertSpec` 构建符合统一 Schema 且携带持久化 ID 的 ProseMirror 块节点。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-336
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BlockSpec | out=ProseMirrorBlockNode | does_not=own_decision
 */
export function buildBlockNodeFromSpec(
  schema: Schema,
  spec: BlockInsertSpec,
  pool: UsedIdsPool,
  inheritedSiblingAttrs: Record<string, unknown> = {},
): { ok: true; node: PMNode; primaryBlockId: string } | { ok: false; error: UdeDiagnosticError } {
  if (spec.nodeType === "paragraph" || spec.nodeType === "heading" || spec.nodeType === "codeBlock") {
    const nodeType = schema.nodes[spec.nodeType];
    if (!nodeType) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: `Schema 缺少节点 ${spec.nodeType}`, reason: "missing_node_type" },
      };
    }
    const blockId = allocateUniqueParaBlockId(spec.blockId ?? null, pool.blockIds);
    let attrs: Record<string, unknown> = {
      ...(spec.nodeType === "paragraph" ? inheritedSiblingAttrs : {}),
      blockId,
    };
    if (spec.nodeType === "heading") attrs.level = spec.level ?? 1;
    if (spec.nodeType === "codeBlock" && spec.language) attrs.language = spec.language;
    if (spec.style) attrs = applyParagraphStylePatch(attrs, spec.style);
    // 兼容模型常见别名：spec.content / spec.runs / spec.text / spec.value / spec.children（含单对象 { text } 容错）
    const rawSpec = spec as unknown as {
      content?: string | InlineRunSpec[] | { text?: string };
      runs?: InlineRunSpec[];
      text?: string;
      value?: string;
      children?: string | InlineRunSpec[];
    };
    const rawCandidate = rawSpec.content ?? rawSpec.runs ?? rawSpec.text ?? rawSpec.value ?? rawSpec.children;
    const effectiveContent: string | InlineRunSpec[] | undefined =
      typeof rawCandidate === "string" || Array.isArray(rawCandidate)
        ? rawCandidate
        : (rawCandidate && typeof rawCandidate === "object" && typeof (rawCandidate as { text?: unknown }).text === "string"
            ? (rawCandidate as { text: string }).text
            : undefined);
    const inline = spec.nodeType === "codeBlock"
      ? buildInlineNodes(schema, plainTextOfInlineSpec(effectiveContent))
      : buildInlineNodes(schema, effectiveContent);
    return { ok: true, node: nodeType.create(attrs, inline), primaryBlockId: blockId };
  }

  if (spec.nodeType === "blockquote" || spec.nodeType === "callout") {
    const nodeType = schema.nodes[spec.nodeType];
    if (!nodeType) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: `Schema 缺少节点 ${spec.nodeType}`, reason: "missing_node_type" },
      };
    }
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const rawCalloutSpec = spec as unknown as {
      paragraphs?: Array<string | InlineRunSpec[]>;
      content?: string | InlineRunSpec[];
      text?: string;
    };
    const rawParas = Array.isArray(rawCalloutSpec.paragraphs) && rawCalloutSpec.paragraphs.length > 0
      ? rawCalloutSpec.paragraphs
      : (rawCalloutSpec.content !== undefined
          ? [rawCalloutSpec.content]
          : (typeof rawCalloutSpec.text === "string" ? [rawCalloutSpec.text] : [""]));
    const paras = [
      ...(spec.nodeType === "callout" && spec.title?.trim()
        ? [
            buildParagraphNode(
              schema,
              [{ text: spec.title.trim(), format: { bold: true } }],
              { blockId: allocateUniqueParaBlockId(null, pool.blockIds) },
            ),
          ]
        : []),
      ...rawParas.map((p) =>
        buildParagraphNode(schema, p, { blockId: allocateUniqueParaBlockId(null, pool.blockIds) }),
      ),
    ];
    const variantColors = spec.nodeType === "callout" && spec.variant
      ? CALLOUT_VARIANT_COLORS[spec.variant]
      : undefined;
    const attrs: Record<string, unknown> = {
      blockId,
      ...(variantColors ?? {}),
    };
    return { ok: true, node: nodeType.create(attrs, paras), primaryBlockId: blockId };
  }

  if (spec.nodeType === "bulletList" || spec.nodeType === "orderedList" || spec.nodeType === "taskList") {
    const listType = schema.nodes[spec.nodeType];
    const itemType = spec.nodeType === "taskList" ? schema.nodes.taskItem : schema.nodes.listItem;
    if (!listType || !itemType) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: `Schema 缺少列表节点 ${spec.nodeType}`, reason: "missing_node_type" },
      };
    }
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const rawListItems = Array.isArray(spec.items) && spec.items.length > 0 ? spec.items : [{ content: "" }];
    const items = rawListItems.map((item) => {
      const pId = allocateUniqueParaBlockId(null, pool.blockIds);
      const liId = allocateUniqueNonParaBlockId(`${pId}_li`, pool.blockIds);
      // FULL-STRESS-04: 兼容列表项传字符串或 { text, checked } / { content, checked }，杜绝静默生成空任务项
      const rawItem = typeof item === "string"
        ? { content: item }
        : (item as { content?: string | InlineRunSpec[]; text?: string | InlineRunSpec[]; checked?: boolean });
      const itemContent = rawItem.content !== undefined ? rawItem.content : (rawItem.text ?? "");
      const para = buildParagraphNode(schema, itemContent, { blockId: pId });
      const itemAttrs: Record<string, unknown> = {
        blockId: liId,
        ...(spec.nodeType === "taskList" ? { checked: Boolean(rawItem.checked) } : {}),
      };
      return itemType.create(itemAttrs, [para]);
    });
    return { ok: true, node: listType.create({ blockId }, items), primaryBlockId: blockId };
  }

  if (spec.nodeType === "horizontalRule") {
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const node = schema.nodes.horizontalRule.create({
      blockId,
      ...(spec.isPageBreak ? { dataPageBreak: "1" } : {}),
    });
    return { ok: true, node, primaryBlockId: blockId };
  }

  if (spec.nodeType === "table") {
    if (!Array.isArray(spec.rows) || !spec.rows.length || !Array.isArray(spec.rows[0]) || !spec.rows[0].length) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: "新建表格至少需要 1 行 1 列（rows 必须为二维数组）", reason: "empty_table" },
      };
    }
    const explicitBlockId = typeof spec.blockId === "string" && spec.blockId.trim() ? spec.blockId.trim() : null;
    const explicitTableId = typeof spec.tableId === "string" && spec.tableId.trim() ? spec.tableId.trim() : null;
    const { blockId, tableId } = allocateUnifiedTableIds(explicitBlockId, explicitTableId, pool);
    const colCount = Math.max(...spec.rows.map((r) => r.length));
    const rowNodes = spec.rows.map((row, rIdx) => {
      const isHeader = Boolean(spec.hasHeaderRow && rIdx === 0);
      const cellType = isHeader ? schema.nodes.tableHeader : schema.nodes.tableCell;
      const cellNodes: PMNode[] = [];
      for (let cIdx = 0; cIdx < colCount; cIdx += 1) {
        const cellId = allocateUniqueNonParaBlockId(`${blockId}_c_${rIdx}_${cIdx}`, pool.blockIds);
        const paraId = allocateUniqueParaBlockId(`${blockId}_p_${rIdx}_${cIdx}_0`, pool.blockIds);
        const para = buildParagraphNode(schema, row[cIdx] ?? "", { blockId: paraId });
        cellNodes.push(cellType.create({ blockId: cellId }, [para]));
      }
      return schema.nodes.tableRow.create(isHeader ? { repeatHeader: true } : {}, cellNodes);
    });
    const tblAttrs: Record<string, unknown> = {
      blockId,
      tableId,
      ...(spec.borderStyle !== undefined ? { borderStyle: spec.borderStyle } : {}),
      ...(spec.ooxmlTblStyleId !== undefined ? { ooxmlTblStyleId: spec.ooxmlTblStyleId } : {}),
      ...(spec.colWidthsTwips !== undefined ? { ooxmlColWidthsTwips: spec.colWidthsTwips } : {}),
    };
    return { ok: true, node: schema.nodes.table.create(tblAttrs, rowNodes), primaryBlockId: blockId };
  }

  if (spec.nodeType === "tocBlock") {
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const node = schema.nodes.tocBlock.create({
      blockId,
      ...(spec.title !== undefined ? { tocTitle: spec.title } : {}),
      ...(spec.maxLevel !== undefined ? { maxLevel: spec.maxLevel } : {}),
    });
    return { ok: true, node, primaryBlockId: blockId };
  }

  if (spec.nodeType === "columnChart") {
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const node = schema.nodes.columnChart.create({
      blockId,
      ...(spec.title !== undefined ? { title: spec.title } : {}),
      ...(spec.chartType !== undefined ? { chartType: spec.chartType } : {}),
      ...(spec.categories !== undefined ? { categories: spec.categories } : {}),
      ...(spec.series !== undefined ? { series: spec.series } : {}),
      ...(spec.columns !== undefined ? { columns: spec.columns } : {}),
    });
    return { ok: true, node, primaryBlockId: blockId };
  }

  if (spec.nodeType === "coverPage") {
    const nodeType = schema.nodes.coverPage;
    const coverLineType = schema.nodes.coverLine;
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const merged: Record<string, unknown> = { ...(spec.attrs ?? {}), ...(spec as unknown as Record<string, unknown>) };
    const accentCandidate = merged.accentColor ?? merged.themeColor ?? merged.color;
    const coverAttrs: Record<string, unknown> = {
      blockId,
      owned: true,
      breakAfter: typeof merged.breakAfter === "boolean" ? merged.breakAfter : true,
      ...(typeof merged.coverStyle === "string" && merged.coverStyle.trim() ? { coverStyle: merged.coverStyle.trim() } : {}),
      ...(typeof accentCandidate === "string" && accentCandidate.trim() ? { accentColor: accentCandidate.trim() } : {}),
      ...(typeof merged.coverAlign === "string" && merged.coverAlign.trim() ? { coverAlign: merged.coverAlign.trim() } : {}),
    };
    const titleColor = typeof merged.titleColor === "string" && merged.titleColor.trim() ? merged.titleColor.trim() : undefined;
    const titleFormat = (merged.titleFormat && typeof merged.titleFormat === "object"
      ? merged.titleFormat
      : undefined) as import("./types").SpanFormatPatch | undefined;
    const effectiveTitlePatch = titleFormat || titleColor
      ? { ...(titleFormat ?? {}), ...(titleColor ? { color: titleColor } : {}) }
      : undefined;

    const fieldSpecs: Array<{ field: "title" | "subtitle" | "author" | "date"; defaultText: string }> = [
      { field: "title", defaultText: "" },
      { field: "subtitle", defaultText: "" },
      { field: "author", defaultText: "" },
      { field: "date", defaultText: "" },
    ];
    const hasAnyExplicitField = fieldSpecs.some((f) => merged[f.field] !== undefined);
    const coverLines: PMNode[] = [];
    if (coverLineType) {
      for (const f of fieldSpecs) {
        const rawVal = merged[f.field];
        if (hasAnyExplicitField && rawVal === undefined) continue;
        let inlineNodes = buildInlineNodes(schema, (rawVal ?? f.defaultText) as string | InlineRunSpec[]);
        if (f.field === "title" && effectiveTitlePatch) {
          inlineNodes = inlineNodes.map((child) =>
            child.isText
              ? schema.text(child.text ?? "", applyFormatPatchToMarks(schema, child.marks, effectiveTitlePatch))
              : child,
          );
        }
        coverLines.push(
          coverLineType.create(
            { field: f.field, editable: true, presentation: COVER_LINE_PRESENTATIONS[f.field] },
            inlineNodes,
          ),
        );
      }
    }
    const node = coverLines.length > 0
      ? nodeType.create(coverAttrs, coverLines)
      : nodeType.createAndFill(coverAttrs);
    if (!node) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: "无法构造封面节点 coverPage", reason: "node_create_failed" },
      };
    }
    return { ok: true, node, primaryBlockId: blockId };
  }

  if (spec.nodeType === "shape") {
    const nodeType = schema.nodes.shape;
    const blockId = allocateUniqueNonParaBlockId(spec.blockId ?? null, pool.blockIds);
    const flatRest: Record<string, unknown> = { ...(spec as unknown as Record<string, unknown>) };
    delete flatRest.nodeType;
    delete flatRest.attrs;
    delete flatRest.blockId;
    const node = nodeType.createAndFill({ ...(spec.attrs ?? {}), ...flatRest, blockId });
    if (!node) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: "无法构造形状节点 shape", reason: "node_create_failed" },
      };
    }
    return { ok: true, node, primaryBlockId: blockId };
  }

  if (spec.nodeType === "mathBlock") {
    const blockId = allocateUniqueParaBlockId(spec.blockId ?? null, pool.blockIds);
    const mathId = allocateUniqueNonParaBlockId(null, pool.blockIds);
    // F-C03: MathNode.ts 严格要求 display 为 "block" | "inline" 字符串而非布尔值
    const mathNode = schema.nodes.math.create({ blockId: mathId, latex: spec.latex, display: "block" });
    const para = schema.nodes.paragraph.create({ blockId, textAlign: "center" }, [mathNode]);
    return { ok: true, node: para, primaryBlockId: blockId };
  }

  if (spec.nodeType === "imageBlock") {
    const blockId = allocateUniqueParaBlockId(spec.blockId ?? null, pool.blockIds);
    const binderImageId = allocateUniqueImageId(spec.binderImageId ?? null, pool.imageIds);
    const imgNode = schema.nodes.image.create({
      src: spec.src,
      binderImageId,
      ...(spec.alt !== undefined ? { alt: spec.alt } : {}),
      ...(spec.width !== undefined ? { width: spec.width } : {}),
      ...(spec.height !== undefined ? { height: spec.height } : {}),
      ...(spec.ooxmlWrap !== undefined ? { ooxmlWrap: spec.ooxmlWrap } : {}),
    });
    const para = schema.nodes.paragraph.create(
      { blockId, ...(spec.textAlign ? { textAlign: spec.textAlign } : {}) },
      [imgNode],
    );
    return { ok: true, node: para, primaryBlockId: blockId };
  }

  if (spec.nodeType === "visualBlock") {
    const kind = spec.kind;
    if (kind !== "abc" && kind !== "functionPlot" && kind !== "mermaid" && kind !== "svg" && kind !== "geoMap") {
      return {
        ok: false,
        error: {
          code: "INVALID_OPERATION",
          message: `不支持的视觉对象类型 "${String(kind)}"，支持 abc / functionPlot / mermaid / svg`,
          reason: "unsupported_visual_kind",
          availableValues: ["abc", "functionPlot", "mermaid", "svg"],
        },
      };
    }
    const widthNum = typeof spec.width === "number"
      ? spec.width
      : (typeof spec.width === "string" && spec.width.trim() ? Number.parseFloat(spec.width) : NaN);
    const targetWidthPx = Number.isFinite(widthNum) ? Math.max(120, Math.min(640, Math.round(widthNum))) : 480;

    let renderedSrc = spec._renderedSrc ?? "";
    let renderedWidth = spec._renderedWidth ?? targetWidthPx;
    let renderedHeight = spec._renderedHeight;
    let fnPlotSpecJson = spec._fnPlotSpecJson ?? null;
    let visualSpecStr: string | null = null;
    let cleanTitle = (spec.alt ?? "").trim();

    if (kind === "functionPlot") {
      const normalized = normalizeFunctionPlotInput(spec.spec);
      if (!normalized.ok) {
        return { ok: false, error: normalized.error };
      }
      fnPlotSpecJson = fnPlotSpecJson ?? JSON.stringify(normalized.canonical);
      if (!cleanTitle) {
        cleanTitle = normalized.canonical.title || `函数图像 ${normalized.canonical.expressions.replace(/\s*\n\s*/g, "; ")}`;
      }
      if (!renderedSrc) {
        try {
          const svg = buildFunctionPlotSvg({
            expressions: normalized.expressionsList,
            xMin: Number(normalized.canonical.xMin),
            xMax: Number(normalized.canonical.xMax),
            yMin: normalized.canonical.yMin.trim() === "" ? undefined : Number(normalized.canonical.yMin),
            yMax: normalized.canonical.yMax.trim() === "" ? undefined : Number(normalized.canonical.yMax),
            width: targetWidthPx,
            height: Math.round(targetWidthPx * 0.72),
            strokeColor: normalized.canonical.strokeColor,
            strokeWidth: normalized.canonical.strokeWidth,
            showGrid: normalized.canonical.showGrid,
            showLegend: Boolean(normalized.canonical.showLegend),
            equalAspect: Boolean(normalized.canonical.equalAspect),
            title: normalized.canonical.title,
          });
          renderedSrc = svgStringToDataUrl(svg);
          renderedHeight = renderedHeight ?? Math.round(targetWidthPx * 0.72);
        } catch (e) {
          return {
            ok: false,
            error: {
              code: "INVALID_OPERATION",
              message: `函数图像表达式无效: ${(e as Error)?.message ?? String(e)}`,
              reason: "invalid_function_plot_spec",
            },
          };
        }
      }
    } else {
      const normalizedSpecStr =
        typeof spec.spec === "string"
          ? spec.spec.trim()
          : (kind === "geoMap" && spec.spec && typeof spec.spec === "object"
              ? JSON.stringify(spec.spec)
              : "");
      if (!normalizedSpecStr) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: `${kind} 视觉对象必须提供非空 spec`,
            reason: "empty_visual_spec",
          },
        };
      }
      visualSpecStr = normalizedSpecStr;
      if (!cleanTitle) {
        cleanTitle = kind === "abc" ? "五线谱" : kind === "mermaid" ? "流程图示" : kind === "geoMap" ? "地理地图" : "矢量图示";
      }
      if (!renderedSrc) {
        if (kind === "svg" && /<svg[\s>]/i.test(visualSpecStr) && !/<script|foreignObject|on[a-z]+\s*=/i.test(visualSpecStr)) {
          renderedSrc = svgStringToDataUrl(visualSpecStr);
        } else {
          return {
            ok: false,
            error: {
              code: "INVALID_OPERATION",
              message: `${kind} 视觉对象需经前端离屏渲染器预渲染（未收到 _renderedSrc）`,
              reason: "visual_prerender_required",
            },
          };
        }
      }
    }

    const blockId = allocateUniqueParaBlockId(spec.blockId ?? null, pool.blockIds);
    const binderImageId = allocateUniqueImageId(spec.binderImageId ?? null, pool.imageIds);
    const encodedAlt = fnPlotSpecJson
      ? encodeFnPlotAlt(cleanTitle, fnPlotSpecJson)
      : encodeVisualAssetAlt(cleanTitle, { kind: kind as "abc" | "mermaid" | "svg", spec: visualSpecStr ?? "" });
    const imgNode = schema.nodes.image.create({
      src: renderedSrc,
      binderImageId,
      alt: encodedAlt,
      width: String(renderedWidth),
      ...(renderedHeight ? { height: String(renderedHeight) } : {}),
      ...(fnPlotSpecJson ? { fnPlotSpec: fnPlotSpecJson } : {}),
      ...(!fnPlotSpecJson && visualSpecStr ? { visualKind: kind, visualSpec: visualSpecStr } : {}),
    });
    const para = schema.nodes.paragraph.create(
      { blockId, textAlign: spec.textAlign ?? "center" },
      [imgNode],
    );
    return { ok: true, node: para, primaryBlockId: blockId };
  }

  return {
    ok: false,
    error: { code: "INVALID_OPERATION", message: "未知块插入类型", reason: "unknown_insert_node_type" },
  };
}

function findTableById(doc: PMNode, tableId: string): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "table" && (node.attrs?.tableId === tableId || node.attrs?.blockId === tableId)) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

function findObjectByTargetId(doc: PMNode, targetId: string): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (
      node.attrs?.blockId === targetId
      || node.attrs?.binderImageId === targetId
      || node.attrs?.tableId === targetId
    ) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

export type SingleOpApplyResult =
  | { ok: true; tr: Transaction; affectedBlockIds: string[]; highlight: UdeDiffHighlight }
  | { ok: false; error: UdeDiagnosticError; diagnostics?: UdeOpDiagnostic[] };

const MIN_COLWIDTH_PX = 24;

function parsePositivePxValue(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return Math.max(MIN_COLWIDTH_PX, Math.round(raw));
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const match = /^(\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(trimmed);
    if (!match) return null;
    const parsed = Number(match[1]);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.max(MIN_COLWIDTH_PX, Math.round(parsed));
  }
  return null;
}

/**
 * 归一化并严格校验 `table.set_cell` 的 `cellStyle.colwidth` 入参：
 * - `null` → 明确清除语义；
 * - 正数数组 `[148]` / 单正数 `148` / 带 px 字符串 `"148px"` / `["148px"]` → 统一转为正整数像素数组（下限 >= 24）；
 * - 任何无法解析或非正值（`"auto"` / `0` / `-10` / `{}` / `[]` 等）→ 严格拒止，绝不静默写入。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-337
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawColwidth | out=NormalizedColwidth | does_not=own_decision
 */
export function normalizeColwidth(
  raw: unknown,
  colspan: number,
): { ok: true; value: number[] | null } | { ok: false; reason: string } {
  const span = Math.max(1, Math.round(Number.isFinite(colspan) ? colspan : 1));
  if (raw === null) {
    return { ok: true, value: null };
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return { ok: false, reason: "colwidth 不能为空数组，请传入正整数像素数组（如 [148]）或 null" };
    }
    const parsed: number[] = [];
    for (const item of raw) {
      const px = parsePositivePxValue(item);
      if (px === null) {
        return { ok: false, reason: `colwidth 包含非法列宽值 ${JSON.stringify(item)}，仅接受正像素数（如 [148] 或 "148px"）或 null` };
      }
      parsed.push(px);
    }
    if (parsed.length === 1 && span > 1) {
      return { ok: true, value: Array<number>(span).fill(parsed[0]) };
    }
    return { ok: true, value: parsed };
  }
  const single = parsePositivePxValue(raw);
  if (single !== null) {
    return { ok: true, value: Array<number>(span).fill(single) };
  }
  return {
    ok: false,
    reason: `colwidth 值 ${JSON.stringify(raw)} 无法解析，仅接受正整数像素数组（如 [148]）、正像素字符串（如 "148px"）或 null`,
  };
}

/** 执行单条 Stage 3 块/表格/对象/受保护槽位算子，返回单一 ProseMirror `Transaction` 或机器可恢复诊断错误。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-496
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=EditorAndUdeOperation | out=AppliedBlockOrObjectOperation | effect=memory | does_not=own_db_truth
 */
export function applySingleBlockOrObjectOperation(
  state: EditorState,
  op: UdeBlockAndObjectOperation,
): SingleOpApplyResult {
  const { doc, schema } = state;
  const pool = collectUsedIds(doc);
  const tr = state.tr;

  if (op.op === "block.replace") {
    const loc = findBlockById(doc, op.blockId);
    if (!loc) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到块 ${op.blockId}`, reason: "block_not_found" } };
    }
    if (loc.node.attrs?.docxProtected === "1") {
      return { ok: false, error: { code: "PROTECTED_BLOCK", targetId: op.blockId, message: `块 ${op.blockId} 受 OOXML 保护`, reason: "protected_block" } };
    }
    if (!loc.node.isTextblock) {
      return { ok: false, error: { code: "BLOCK_NOT_TEXTBLOCK", targetId: op.blockId, message: `块 ${op.blockId} 不是文本块`, reason: "block_not_textblock" } };
    }
    const map = buildCharIndexMap(loc.node, loc.pos);
    const allowSet = new Set(op.allowAtomRemoval ?? []);
    const blockedAtoms = map.atoms.filter((a) => !a.autoRemovable && (!a.id || !allowSet.has(a.id)));
    if (blockedAtoms.length > 0) {
      return {
        ok: false,
        error: {
          code: "PROTECTED_INLINE_ATOM",
          targetId: op.blockId,
          message: `块 ${op.blockId} 包含受保护内联对象（${blockedAtoms.map((a) => a.label).join(", ")}），禁止整块覆盖`,
          reason: "protected_inline_atom_in_block",
          availableValues: blockedAtoms.map((a) => a.id ?? a.label),
        },
      };
    }

    const inherit = op.inheritFormatting !== false;
    const nextAttrs = inherit
      ? { ...loc.node.attrs, ...extractInheritedParagraphAttrs(loc.node, "replace"), ooxmlOriginalXml: null }
      : { blockId: op.blockId, ...(loc.node.type.name === "heading" ? { level: loc.node.attrs.level } : {}) };
    const dominantMarks = inherit ? extractDominantRunMarks(loc.node) : [];
    const inline = buildInlineNodes(schema, op.content, dominantMarks);
    const nextNode = loc.node.type.create(nextAttrs, inline);
    tr.replaceWith(loc.pos, loc.pos + loc.node.nodeSize, nextNode);
    return {
      ok: true,
      tr,
      affectedBlockIds: [op.blockId],
      highlight: {
        blockId: op.blockId,
        op: "block.replace",
        beforeText: map.logicalText,
        afterText: plainTextOfInlineSpec(op.content),
      },
    };
  }

  if (op.op === "block.insert") {
    let insertPos = doc.content.size;
    let siblingAttrs: Record<string, unknown> = {};
    if (op.position === "prepend") {
      insertPos = 0;
    } else if (op.position === "append") {
      insertPos = doc.content.size;
      if (op.inheritSiblingStyle !== false && doc.childCount > 0) {
        const last = doc.child(doc.childCount - 1);
        if (last.type.name === "paragraph") siblingAttrs = extractInheritedParagraphAttrs(last, "insert_sibling");
      }
    } else {
      if (!op.anchorBlockId) {
        return { ok: false, error: { code: "INVALID_OPERATION", message: `${op.position} 插入必须提供 anchorBlockId`, reason: "missing_anchor_block_id" } };
      }
      const anchor = findBlockById(doc, op.anchorBlockId);
      if (!anchor) {
        return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.anchorBlockId, message: `未找到锚点块 ${op.anchorBlockId}`, reason: "anchor_not_found" } };
      }
      insertPos = op.position === "before" ? anchor.pos : anchor.pos + anchor.node.nodeSize;
      if (op.inheritSiblingStyle !== false && anchor.node.type.name === "paragraph") {
        siblingAttrs = extractInheritedParagraphAttrs(anchor.node, "insert_sibling");
      }
    }
    const built = buildBlockNodeFromSpec(schema, op.spec, pool, siblingAttrs);
    if (!built.ok) return built;
    tr.insert(insertPos, built.node);
    return {
      ok: true,
      tr,
      affectedBlockIds: [built.primaryBlockId],
      highlight: {
        blockId: built.primaryBlockId,
        op: "block.insert",
        beforeText: "",
        afterText: built.node.textContent || `[${op.spec.nodeType}]`,
      },
    };
  }

  if (op.op === "block.delete") {
    const loc = findBlockById(doc, op.blockId);
    if (!loc) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到块 ${op.blockId}`, reason: "block_not_found" } };
    }
    if (loc.node.attrs?.docxProtected === "1" && !op.allowProtected) {
      return { ok: false, error: { code: "PROTECTED_BLOCK", targetId: op.blockId, message: `块 ${op.blockId} 受保护，删除需显式声明 allowProtected`, reason: "protected_block" } };
    }
    tr.delete(loc.pos, loc.pos + loc.node.nodeSize);
    return {
      ok: true,
      tr,
      affectedBlockIds: [op.blockId],
      highlight: {
        blockId: op.blockId,
        op: "block.delete",
        beforeText: loc.node.textContent || `[${loc.node.type.name}]`,
        afterText: "",
      },
    };
  }

  if (op.op === "block.convert") {
    const loc = findBlockById(doc, op.blockId);
    if (!loc) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到块 ${op.blockId}`, reason: "block_not_found" } };
    }
    if (loc.node.attrs?.docxProtected === "1") {
      return { ok: false, error: { code: "PROTECTED_BLOCK", targetId: op.blockId, message: `受保护块 ${op.blockId} 不支持类型转换`, reason: "protected_block" } };
    }
    // 提取源节点的段落内容（兼容 textblock 与 blockquote/callout/list 容器）
    const extractInnerContent = (node: PMNode): Fragment => {
      if (node.isTextblock) return node.content;
      const texts: PMNode[] = [];
      node.descendants((child) => {
        if (child.isTextblock && child.content.size > 0) {
          child.content.forEach((c) => texts.push(c));
          return false;
        }
        return true;
      });
      return Fragment.fromArray(texts);
    };
    const innerFrag = extractInnerContent(loc.node);
    const inherited = loc.node.isTextblock ? extractInheritedParagraphAttrs(loc.node, "replace") : {};
    // FULL-STRESS-01: 兼容 target 为字符串（如 "blockquote"）或 { type: "blockquote" } / { nodeType: "blockquote" }
    const rawTarget = (typeof op.target === "string"
      ? { nodeType: op.target }
      : (op.target ?? {})) as {
      nodeType?: string;
      type?: string;
      level?: number;
      language?: string;
      variant?: string;
      checked?: boolean;
    };
    const targetNodeType = rawTarget.nodeType ?? rawTarget.type;
    let converted: PMNode | null = null;

    if (targetNodeType === "paragraph") {
      converted = schema.nodes.paragraph.create({ ...inherited, blockId: op.blockId, ooxmlOriginalXml: null }, innerFrag);
    } else if (targetNodeType === "heading") {
      converted = schema.nodes.heading.create(
        { ...inherited, blockId: op.blockId, level: Math.max(1, Math.min(6, Number(rawTarget.level ?? 2))), ooxmlOriginalXml: null },
        innerFrag,
      );
    } else if (targetNodeType === "codeBlock") {
      const plain = loc.node.textContent;
      converted = schema.nodes.codeBlock.create(
        { blockId: op.blockId, ...(rawTarget.language ? { language: rawTarget.language } : {}) },
        plain ? [schema.text(plain)] : [],
      );
    } else if (targetNodeType === "blockquote" || targetNodeType === "callout") {
      const innerPId = allocateUniqueParaBlockId(null, pool.blockIds);
      const innerP = schema.nodes.paragraph.create({ ...inherited, blockId: innerPId, ooxmlOriginalXml: null }, innerFrag);
      const convertVariantColors = targetNodeType === "callout" && rawTarget.variant
        ? CALLOUT_VARIANT_COLORS[rawTarget.variant]
        : undefined;
      converted = schema.nodes[targetNodeType].create(
        {
          blockId: op.blockId,
          ...(convertVariantColors ?? {}),
        },
        [innerP],
      );
    } else if (targetNodeType === "bulletList" || targetNodeType === "orderedList" || targetNodeType === "taskList") {
      const innerPId = allocateUniqueParaBlockId(null, pool.blockIds);
      const liId = allocateUniqueNonParaBlockId(`${innerPId}_li`, pool.blockIds);
      const innerP = schema.nodes.paragraph.create({ blockId: innerPId }, innerFrag);
      const itemType = targetNodeType === "taskList" ? schema.nodes.taskItem : schema.nodes.listItem;
      const item = itemType.create(
        { blockId: liId, ...(targetNodeType === "taskList" ? { checked: Boolean(rawTarget.checked) } : {}) },
        [innerP],
      );
      converted = schema.nodes[targetNodeType].create({ blockId: op.blockId }, [item]);
    }

    if (!converted) {
      return { ok: false, error: { code: "UNSUPPORTED_CONVERSION", targetId: op.blockId, message: "不支持的目标转换类型", reason: "unsupported_conversion" } };
    }
    tr.replaceWith(loc.pos, loc.pos + loc.node.nodeSize, converted);
    return {
      ok: true,
      tr,
      affectedBlockIds: [op.blockId],
      highlight: {
        blockId: op.blockId,
        op: "block.convert",
        beforeText: loc.node.textContent,
        afterText: converted.textContent,
      },
    };
  }

  if (op.op === "block.format") {
    const loc = findBlockById(doc, op.blockId);
    if (!loc) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到块 ${op.blockId}`, reason: "block_not_found" } };
    }
    const isParagraphContainer = loc.node.type.name === "callout" || loc.node.type.name === "blockquote";
    const affectedIds: string[] = [op.blockId];
    let updatedInnerCount = 0;

    if (isParagraphContainer) {
      // Wave 3 F1：Callout / Blockquote 容器本身无 lineHeight/textAlign 等段落排版属性，
      // 须将段落级样式下传到内部所有子 paragraph/heading，彻底消除 block.format(lineHeight) 静默无效。
      if (loc.node.type.name === "callout" && op.style?.backgroundColor !== undefined) {
        tr.setNodeMarkup(loc.pos, undefined, {
          ...(loc.node.attrs ?? {}),
          bgColor: op.style.backgroundColor,
        });
      }
      loc.node.descendants((child, relPos) => {
        if (child.type.name === "paragraph" || child.type.name === "heading") {
          const nextChildAttrs = applyParagraphStylePatch(child.attrs ?? {}, op.style);
          tr.setNodeMarkup(loc.pos + 1 + relPos, undefined, nextChildAttrs);
          updatedInnerCount += 1;
          const childBid = typeof child.attrs?.blockId === "string" ? child.attrs.blockId : "";
          if (childBid) affectedIds.push(childBid);
          return false;
        }
        return true;
      });
    } else {
      const nextAttrs = applyParagraphStylePatch(loc.node.attrs ?? {}, op.style);
      tr.setNodeMarkup(loc.pos, undefined, nextAttrs);
    }

    const styleEntries = Object.entries(op.style ?? {})
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}=${v === null ? "clear" : Array.isArray(v) ? JSON.stringify(v) : String(v)}`);
    const containerNote = isParagraphContainer ? ` -> ${updatedInnerCount} inner paragraphs` : "";
    const styleSummary = styleEntries.length > 0 ? `[style: ${styleEntries.join(", ")}${containerNote}]` : "";
    const baseText = loc.node.textContent;
    return {
      ok: true,
      tr,
      affectedBlockIds: affectedIds,
      highlight: {
        blockId: op.blockId,
        op: "block.format",
        beforeText: baseText,
        afterText: styleSummary ? (baseText ? `${baseText} ${styleSummary}` : styleSummary) : baseText,
      },
    };
  }

  if (op.op === "block.move") {
    if (op.blockId === op.anchorBlockId) {
      return { ok: false, error: { code: "INVALID_OPERATION", targetId: op.blockId, message: "不能将块移动到自身", reason: "move_to_self" } };
    }
    const src = findBlockById(doc, op.blockId);
    if (!src) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到源块 ${op.blockId}`, reason: "block_not_found" } };
    }
    const anchor = findBlockById(doc, op.anchorBlockId);
    if (!anchor) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.anchorBlockId, message: `未找到锚点块 ${op.anchorBlockId}`, reason: "anchor_not_found" } };
    }
    const rawTargetPos = op.position === "before" ? anchor.pos : anchor.pos + anchor.node.nodeSize;
    tr.delete(src.pos, src.pos + src.node.nodeSize);
    const mappedTargetPos = tr.mapping.map(rawTargetPos);
    tr.insert(mappedTargetPos, src.node);
    return {
      ok: true,
      tr,
      affectedBlockIds: [op.blockId],
      highlight: {
        blockId: op.blockId,
        op: "block.move",
        beforeText: src.node.textContent || `[${src.node.type.name}]`,
        afterText: src.node.textContent || `[${src.node.type.name}]`,
      },
    };
  }

  // --- Table Operations (TableMap based, 100% zero-DOM) ---
  if (op.op.startsWith("table.")) {
    const tblOp = op as Extract<UdeBlockAndObjectOperation, { tableId: string }>;
    const foundTbl = findTableById(doc, tblOp.tableId);
    if (!foundTbl) {
      return { ok: false, error: { code: "TABLE_NOT_FOUND", targetId: tblOp.tableId, message: `未找到表格 ${tblOp.tableId}`, reason: "table_not_found" } };
    }
    const tblNode = foundTbl.node;
    const tblPos = foundTbl.pos;
    const tblBlockId = typeof tblNode.attrs?.blockId === "string" ? tblNode.attrs.blockId : tblOp.tableId;
    const map = TableMap.get(tblNode);

    if (op.op === "table.format") {
      const nextAttrs: Record<string, unknown> = { ...(tblNode.attrs ?? {}), ooxmlOriginalXml: null };
      const summaryParts: string[] = [];
      if (op.format.ooxmlTblStyleId !== undefined) {
        nextAttrs.ooxmlTblStyleId = op.format.ooxmlTblStyleId;
        summaryParts.push(`styleId=${op.format.ooxmlTblStyleId ?? "clear"}`);
      }
      if (op.format.borderStyle !== undefined) {
        nextAttrs.borderStyle = op.format.borderStyle;
        summaryParts.push(`borderStyle=${op.format.borderStyle ?? "clear"}`);
      }
      if (op.format.ooxmlBorders !== undefined) {
        nextAttrs.ooxmlBorders = op.format.ooxmlBorders;
        summaryParts.push(`borders=${op.format.ooxmlBorders ? Object.keys(op.format.ooxmlBorders).join("+") || "custom" : "clear"}`);
      }
      if (op.format.ooxmlColWidthsTwips !== undefined) {
        nextAttrs.ooxmlColWidthsTwips = op.format.ooxmlColWidthsTwips;
        summaryParts.push(
          `colWidths=${op.format.ooxmlColWidthsTwips ? `[${op.format.ooxmlColWidthsTwips.join(",")}]` : "clear"}`,
        );
      }
      tr.setNodeMarkup(tblPos, undefined, nextAttrs);
      // Wave 3 F2：table.format 更新 ooxmlColWidthsTwips 时同步下刷每行单元格 colwidth，
      // 确保编辑器 TableView 的 <colgroup><col> 与 table.style.width 即时收缩不残留旧宽。
      if (Array.isArray(op.format.ooxmlColWidthsTwips) && op.format.ooxmlColWidthsTwips.length > 0) {
        const colPx = op.format.ooxmlColWidthsTwips.map((tw) => Math.max(24, Math.round(tw / 15)));
        const seen = new Set<number>();
        for (const cellOffset of map.map) {
          if (seen.has(cellOffset)) continue;
          seen.add(cellOffset);
          const cNode = tblNode.nodeAt(cellOffset);
          if (!cNode) continue;
          const rect = map.findCell(cellOffset);
          const span = Math.max(1, rect.right - rect.left);
          const cw: number[] = [];
          for (let k = 0; k < span; k += 1) {
            const w = colPx[rect.left + k];
            if (typeof w === "number" && w > 0) cw.push(w);
          }
          if (cw.length === span) {
            tr.setNodeMarkup(tblPos + 1 + cellOffset, undefined, { ...(cNode.attrs ?? {}), colwidth: cw });
          }
        }
      }
      return {
        ok: true,
        tr,
        affectedBlockIds: [tblBlockId],
        highlight: {
          blockId: tblBlockId,
          op: "table.format",
          beforeText: "",
          afterText: summaryParts.length > 0 ? summaryParts.join(", ") : "table.format applied",
        },
      };
    }

    if (op.op === "table.set_cell") {
      if (op.row < 0 || op.row >= map.height || op.col < 0 || op.col >= map.width) {
        return {
          ok: false,
          error: {
            code: "TABLE_CELL_OUT_OF_RANGE",
            targetId: op.tableId,
            message: `单元格 (${op.row}, ${op.col}) 越界`,
            reason: "cell_out_of_range",
            validRange: `row: 0..${map.height - 1}, col: 0..${map.width - 1}`,
          },
        };
      }
      const cellRelPos = map.positionAt(op.row, op.col, tblNode);
      const cellAbsPos = tblPos + 1 + cellRelPos;
      const cellNode = doc.nodeAt(cellAbsPos);
      if (!cellNode) {
        return { ok: false, error: { code: "TABLE_CELL_OUT_OF_RANGE", targetId: op.tableId, message: "无法解析目标单元格节点", reason: "cell_node_missing" } };
      }
      const beforeText = cellNode.textContent;
      const nextCellAttrs: Record<string, unknown> = { ...(cellNode.attrs ?? {}) };
      let normalizedColwidth: number[] | null | undefined;
      if (op.cellStyle) {
        if (op.cellStyle.backgroundColor !== undefined) nextCellAttrs.backgroundColor = op.cellStyle.backgroundColor;
        const rawVAlign =
          op.cellStyle.ooxmlVAlign !== undefined
            ? op.cellStyle.ooxmlVAlign
            : op.cellStyle.vAlign !== undefined
              ? op.cellStyle.vAlign
              : op.cellStyle.verticalAlign;
        if (rawVAlign !== undefined) {
          nextCellAttrs.ooxmlVAlign = rawVAlign === "middle" ? "center" : rawVAlign;
        }
        if (op.cellStyle.ooxmlBorders !== undefined) nextCellAttrs.ooxmlBorders = op.cellStyle.ooxmlBorders;
        if (op.cellStyle.ooxmlTextDirection !== undefined) nextCellAttrs.ooxmlTextDirection = op.cellStyle.ooxmlTextDirection;
        if (op.cellStyle.colwidth !== undefined) {
          const cellColspan = Number(cellNode.attrs?.colspan ?? 1);
          const checkedColwidth = normalizeColwidth(op.cellStyle.colwidth, cellColspan);
          if (!checkedColwidth.ok) {
            const diag: UdeOpDiagnostic = {
              level: "error",
              code: "INVALID_COLWIDTH",
              op: "table.set_cell",
              targetId: op.tableId,
              rejectedFields: ["colwidth"],
              message: checkedColwidth.reason,
              suggestion: '请传入正整数像素数组（如 [148]）或 null（清除自定义列宽）',
            };
            return {
              ok: false,
              error: {
                code: "INVALID_OPERATION",
                targetId: op.tableId,
                reason: "invalid_colwidth",
                message: checkedColwidth.reason,
              },
              diagnostics: [diag],
            };
          }
          normalizedColwidth = checkedColwidth.value;
          nextCellAttrs.colwidth = normalizedColwidth;
        }
      }

      let nextContent: PMNode[] = [];
      if (op.content !== undefined) {
        const paraSpecs: Array<string | InlineRunSpec[]> =
          Array.isArray(op.content) && op.content.length > 0 && (typeof op.content[0] === "string" || Array.isArray(op.content[0]))
            ? (op.content as Array<string | InlineRunSpec[]>)
            : [op.content as string | InlineRunSpec[]];
        nextContent = paraSpecs.map((pSpec, pIdx) => {
          const existingP = cellNode.childCount > pIdx ? cellNode.child(pIdx) : null;
          const pId = typeof existingP?.attrs?.blockId === "string" && existingP.attrs.blockId
            ? existingP.attrs.blockId
            : allocateUniqueParaBlockId(`${tblBlockId}_p_${op.row}_${op.col}_${pIdx}`, pool.blockIds);
          let pAttrs: Record<string, unknown> = existingP
            ? { ...extractInheritedParagraphAttrs(existingP, "replace"), blockId: pId }
            : { blockId: pId };
          if (op.paragraphStyle) pAttrs = applyParagraphStylePatch(pAttrs, op.paragraphStyle);
          const dominant = existingP ? extractDominantRunMarks(existingP) : [];
          return buildParagraphNode(schema, pSpec, pAttrs, dominant);
        });
      } else {
        cellNode.forEach((child) => {
          if (op.paragraphStyle && child.type.name === "paragraph") {
            nextContent.push(child.type.create(applyParagraphStylePatch(child.attrs ?? {}, op.paragraphStyle), child.content));
          } else {
            nextContent.push(child);
          }
        });
      }
      const nextCell = cellNode.type.create(nextCellAttrs, nextContent);
      tr.replaceWith(cellAbsPos, cellAbsPos + cellNode.nodeSize, nextCell);
      // Wave 3 F2 & colwidth 严格归一/清除：
      // 1) 当 table.set_cell 设置正像素 colwidth 时，同步整列所有行的 colwidth 并刷新表级 ooxmlColWidthsTwips；
      // 2) 当 table.set_cell 显式传入 colwidth: null 时，同步清除该列所有受影响行单元格的 colwidth，
      //    并清空表级 ooxmlColWidthsTwips，使 DOM <colgroup> 与表格宽度完整恢复自适应。
      const nextTableAttrs: Record<string, unknown> = { ...(tblNode.attrs ?? {}), ooxmlOriginalXml: null };
      if (Array.isArray(normalizedColwidth) && normalizedColwidth.length > 0) {
        const targetRect = map.findCell(cellRelPos);
        const colOverride = new Map<number, number>();
        for (let k = 0; k < normalizedColwidth.length; k += 1) {
          const colIdx = targetRect.left + k;
          if (colIdx < map.width) colOverride.set(colIdx, Math.max(MIN_COLWIDTH_PX, Math.round(normalizedColwidth[k])));
        }
        if (colOverride.size > 0) {
          const seenOffsets = new Set<number>([cellRelPos]);
          for (const otherOffset of map.map) {
            if (seenOffsets.has(otherOffset)) continue;
            seenOffsets.add(otherOffset);
            const otherRect = map.findCell(otherOffset);
            let touchesCol = false;
            for (let c = otherRect.left; c < otherRect.right; c += 1) {
              if (colOverride.has(c)) {
                touchesCol = true;
                break;
              }
            }
            if (!touchesCol) continue;
            const otherNode = tblNode.nodeAt(otherOffset);
            if (!otherNode) continue;
            const span = Math.max(1, otherRect.right - otherRect.left);
            const prevCw = Array.isArray(otherNode.attrs?.colwidth)
              ? [...(otherNode.attrs.colwidth as number[])]
              : Array<number>(span).fill(0);
            for (let k = 0; k < span; k += 1) {
              const ov = colOverride.get(otherRect.left + k);
              if (ov !== undefined) prevCw[k] = ov;
            }
            const mappedPos = tr.mapping.map(tblPos + 1 + otherOffset);
            tr.setNodeMarkup(mappedPos, undefined, { ...(otherNode.attrs ?? {}), colwidth: prevCw });
          }
          // 同步更新表级 ooxmlColWidthsTwips（按最新每列 px * 15 折算）
          const basePx = extractTableColWidthsPx(tblNode, map) ?? Array<number>(map.width).fill(120);
          const nextTwips = basePx.map((w, idx) => Math.round((colOverride.get(idx) ?? w) * 15));
          nextTableAttrs.ooxmlColWidthsTwips = nextTwips;
        }
      } else if (normalizedColwidth === null) {
        const targetRect = map.findCell(cellRelPos);
        const clearedCols = new Set<number>();
        for (let c = targetRect.left; c < targetRect.right; c += 1) {
          clearedCols.add(c);
        }
        const seenOffsets = new Set<number>([cellRelPos]);
        for (const otherOffset of map.map) {
          if (seenOffsets.has(otherOffset)) continue;
          seenOffsets.add(otherOffset);
          const otherRect = map.findCell(otherOffset);
          let touchesCol = false;
          for (let c = otherRect.left; c < otherRect.right; c += 1) {
            if (clearedCols.has(c)) {
              touchesCol = true;
              break;
            }
          }
          if (!touchesCol) continue;
          const otherNode = tblNode.nodeAt(otherOffset);
          if (!otherNode) continue;
          const span = Math.max(1, otherRect.right - otherRect.left);
          let nextOtherColwidth: number[] | null = null;
          if (span > 1 && Array.isArray(otherNode.attrs?.colwidth)) {
            const prevCw = [...(otherNode.attrs.colwidth as number[])];
            for (let k = 0; k < span; k += 1) {
              if (clearedCols.has(otherRect.left + k)) prevCw[k] = 0;
            }
            nextOtherColwidth = prevCw.some((w) => typeof w === "number" && w > 0) ? prevCw : null;
          }
          const mappedPos = tr.mapping.map(tblPos + 1 + otherOffset);
          tr.setNodeMarkup(mappedPos, undefined, { ...(otherNode.attrs ?? {}), colwidth: nextOtherColwidth });
        }
        nextTableAttrs.ooxmlColWidthsTwips = null;
      }
      // 清除表格原 XML 透传快照以保证写回更新
      tr.setNodeMarkup(tblPos, undefined, nextTableAttrs);
      const cellStyleSummaryParts: string[] = [];
      if (op.cellStyle) {
        for (const [k, v] of Object.entries(op.cellStyle)) {
          if (v === undefined) continue;
          const effectiveVal = k === "colwidth" ? normalizedColwidth : v;
          cellStyleSummaryParts.push(
            `${k}=${effectiveVal === null ? "clear" : typeof effectiveVal === "object" ? JSON.stringify(effectiveVal) : String(effectiveVal)}`,
          );
        }
      }
      if (op.paragraphStyle) {
        for (const [k, v] of Object.entries(op.paragraphStyle)) {
          if (v === undefined) continue;
          cellStyleSummaryParts.push(`${k}=${v === null ? "clear" : String(v)}`);
        }
      }
      const cellStyleTag = cellStyleSummaryParts.length > 0
        ? `[r${op.row}c${op.col}: ${cellStyleSummaryParts.join(", ")}]`
        : "";
      const nextCellText = nextCell.textContent;
      return {
        ok: true,
        tr,
        affectedBlockIds: [tblBlockId],
        highlight: {
          blockId: tblBlockId,
          op: "table.set_cell",
          beforeText,
          afterText: cellStyleTag ? (nextCellText ? `${nextCellText} ${cellStyleTag}` : cellStyleTag) : nextCellText,
        },
      };
    }

    if (op.op === "table.insert_row") {
      if (op.at < 0 || op.at > tblNode.childCount) {
        return { ok: false, error: { code: "TABLE_CELL_OUT_OF_RANGE", targetId: op.tableId, message: `行索引 ${op.at} 越界`, reason: "row_out_of_range", validRange: `0..${tblNode.childCount}` } };
      }
      const cellType = op.isHeader ? schema.nodes.tableHeader : schema.nodes.tableCell;
      const colWidthsPx = extractTableColWidthsPx(tblNode, map);
      // AG-TBL-02: 选择邻近模板行继承列宽、垂直对齐与段落对齐（插入数据行时避开表头深色底纹）
      let refRowIdx = op.at > 0 ? op.at - 1 : 0;
      if (!op.isHeader && tblNode.childCount > 1 && refRowIdx === 0) {
        const firstRow = tblNode.child(0);
        if (firstRow.childCount > 0 && firstRow.child(0).type.name === "tableHeader") {
          refRowIdx = 1;
        }
      }
      const newCells: PMNode[] = [];
      for (let c = 0; c < map.width; c += 1) {
        const cId = allocateUniqueNonParaBlockId(null, pool.blockIds);
        const pId = allocateUniqueParaBlockId(null, pool.blockIds);
        const refRel = tblNode.childCount > 0 ? map.positionAt(refRowIdx, c, tblNode) : -1;
        const refCell = refRel >= 0 ? doc.nodeAt(tblPos + 1 + refRel) : null;
        const cellAttrs: Record<string, unknown> = { blockId: cId };
        if (colWidthsPx && colWidthsPx[c] !== undefined) {
          cellAttrs.colwidth = [colWidthsPx[c]];
        }
        if (typeof refCell?.attrs?.ooxmlVAlign === "string" && refCell.attrs.ooxmlVAlign) {
          cellAttrs.ooxmlVAlign = refCell.attrs.ooxmlVAlign;
        }
        if (op.isHeader && typeof refCell?.attrs?.backgroundColor === "string" && refCell.attrs.backgroundColor) {
          cellAttrs.backgroundColor = refCell.attrs.backgroundColor;
        }
        const refPara = refCell?.firstChild?.type.name === "paragraph" ? refCell.firstChild : null;
        const pAttrs: Record<string, unknown> = { blockId: pId };
        if (typeof refPara?.attrs?.textAlign === "string" && refPara.attrs.textAlign) {
          pAttrs.textAlign = refPara.attrs.textAlign;
        }
        const baseMarks = op.isHeader && refPara && typeof op.cells?.[c] === "string"
          ? extractDominantRunMarks(refPara)
          : [];
        newCells.push(cellType.create(cellAttrs, [buildParagraphNode(schema, op.cells?.[c] ?? "", pAttrs, baseMarks)]));
      }
      const newRow = schema.nodes.tableRow.create(op.isHeader ? { repeatHeader: true } : {}, newCells);
      const rows: PMNode[] = [];
      tblNode.forEach((r) => rows.push(r));
      rows.splice(op.at, 0, newRow);
      tr.replaceWith(tblPos, tblPos + tblNode.nodeSize, schema.nodes.table.create({ ...(tblNode.attrs ?? {}), ooxmlOriginalXml: null }, rows));
      return { ok: true, tr, affectedBlockIds: [tblBlockId], highlight: { blockId: tblBlockId, op: "table.insert_row", beforeText: "", afterText: newRow.textContent } };
    }

    if (op.op === "table.delete_row") {
      if (tblNode.childCount <= 1 || op.row < 0 || op.row >= tblNode.childCount) {
        return { ok: false, error: { code: "TABLE_CELL_OUT_OF_RANGE", targetId: op.tableId, message: `无法删除行 ${op.row}`, reason: "delete_row_invalid", validRange: tblNode.childCount > 1 ? `0..${tblNode.childCount - 1}` : "min_1_row" } };
      }
      const rows: PMNode[] = [];
      tblNode.forEach((r) => rows.push(r));
      const [removed] = rows.splice(op.row, 1);
      tr.replaceWith(tblPos, tblPos + tblNode.nodeSize, schema.nodes.table.create({ ...(tblNode.attrs ?? {}), ooxmlOriginalXml: null }, rows));
      return { ok: true, tr, affectedBlockIds: [tblBlockId], highlight: { blockId: tblBlockId, op: "table.delete_row", beforeText: removed.textContent, afterText: "" } };
    }

    if (op.op === "table.insert_column") {
      if (op.at < 0 || op.at > map.width) {
        return { ok: false, error: { code: "TABLE_CELL_OUT_OF_RANGE", targetId: op.tableId, message: `列索引 ${op.at} 越界`, reason: "col_out_of_range", validRange: `0..${map.width}` } };
      }
      // AG-TBL-01: 按原表总宽等比缩放既有列宽与 ooxmlColWidthsTwips，防止新列被挤出右边界
      const prevColPx = extractTableColWidthsPx(tblNode, map);
      const scaledPx = prevColPx ? scaleWidthsForInsert(prevColPx, op.at, 48) : null;
      const prevTwips = extractTableColWidthsTwips(tblNode, map);
      const scaledTwips = prevTwips ? scaleWidthsForInsert(prevTwips, op.at, 720) : null;

      const nextRows: PMNode[] = [];
      tblNode.forEach((rowNode, _off, rIdx) => {
        const isHeaderRow = rowNode.childCount > 0 && rowNode.child(0).type.name === "tableHeader";
        const cellType = isHeaderRow ? schema.nodes.tableHeader : schema.nodes.tableCell;
        const rawCells: PMNode[] = [];
        rowNode.forEach((c) => rawCells.push(c));
        // P2-1: OOXML 导入的表格首行可能未标记 w:tblHeader（解析为 tableCell），但全行表头均带加粗；
        // 识别为表头样式行以使新插入列的首行单元格继承表头字重与字色。
        const isHeaderLikeRow = isHeaderRow || (
          rIdx === 0
          && rawCells.length > 0
          && rawCells.every((c) => {
            const p = c.firstChild?.type.name === "paragraph" ? c.firstChild : null;
            return p ? extractDominantRunMarks(p).some((m) => m.type.name === "bold") : false;
          })
        );

        // 统计行级统一样式（避免把单格高亮如绿色「已通过」扩散到新列）
        const rowBgs = rawCells
          .map((c) => (typeof c.attrs?.backgroundColor === "string" && c.attrs.backgroundColor ? c.attrs.backgroundColor : null));
        const uniformRowBg = rowBgs.length > 0 && rowBgs[0] !== null && rowBgs.every((b) => b === rowBgs[0])
          ? rowBgs[0]
          : null;

        // 将已有单元格按逻辑列跨度回填缩放后的 colwidth
        const cells: PMNode[] = [];
        let logicalCol = 0;
        let insertSlot = rawCells.length;
        let insertSlotSet = false;
        for (let idx = 0; idx < rawCells.length; idx += 1) {
          const cell = rawCells[idx];
          const span = Math.max(1, Number(cell.attrs?.colspan ?? 1));
          if (!insertSlotSet && logicalCol >= op.at) {
            insertSlot = idx;
            insertSlotSet = true;
          }
          if (scaledPx) {
            const nextCellColwidth: number[] = [];
            for (let k = 0; k < span; k += 1) {
              const oldCol = logicalCol + k;
              const mappedCol = oldCol >= op.at ? oldCol + 1 : oldCol;
              nextCellColwidth.push(scaledPx.nextWidths[mappedCol] ?? scaledPx.insertedWidth);
            }
            cells.push(cell.type.create({ ...(cell.attrs ?? {}), colwidth: nextCellColwidth }, cell.content));
          } else {
            cells.push(cell);
          }
          logicalCol += span;
        }

        const refCell = rawCells[Math.min(Math.max(insertSlot - 1, 0), Math.max(rawCells.length - 1, 0))] ?? null;
        const cId = allocateUniqueNonParaBlockId(null, pool.blockIds);
        const pId = allocateUniqueParaBlockId(null, pool.blockIds);
        const newCellAttrs: Record<string, unknown> = { blockId: cId };
        if (scaledPx) {
          newCellAttrs.colwidth = [scaledPx.insertedWidth];
        }
        // AG-TBL-02: 继承同行邻格垂直对齐、表头/行级统一样式底纹与表头段落样式
        if (typeof refCell?.attrs?.ooxmlVAlign === "string" && refCell.attrs.ooxmlVAlign) {
          newCellAttrs.ooxmlVAlign = refCell.attrs.ooxmlVAlign;
        }
        if (isHeaderLikeRow && typeof refCell?.attrs?.backgroundColor === "string" && refCell.attrs.backgroundColor) {
          newCellAttrs.backgroundColor = refCell.attrs.backgroundColor;
        } else if (uniformRowBg) {
          newCellAttrs.backgroundColor = uniformRowBg;
        }
        const refPara = refCell?.firstChild?.type.name === "paragraph" ? refCell.firstChild : null;
        const newParaAttrs: Record<string, unknown> = { blockId: pId };
        if (typeof refPara?.attrs?.textAlign === "string" && refPara.attrs.textAlign) {
          newParaAttrs.textAlign = refPara.attrs.textAlign;
        }
        const baseMarks = isHeaderLikeRow && refPara && typeof op.cells?.[rIdx] === "string"
          ? extractDominantRunMarks(refPara)
          : [];
        cells.splice(
          insertSlot,
          0,
          cellType.create(newCellAttrs, [buildParagraphNode(schema, op.cells?.[rIdx] ?? "", newParaAttrs, baseMarks)]),
        );
        nextRows.push(rowNode.type.create(rowNode.attrs, cells));
      });
      const nextTableAttrs: Record<string, unknown> = {
        ...(tblNode.attrs ?? {}),
        ooxmlOriginalXml: null,
        ...(scaledTwips ? { ooxmlColWidthsTwips: scaledTwips.nextWidths } : {}),
      };
      tr.replaceWith(tblPos, tblPos + tblNode.nodeSize, schema.nodes.table.create(nextTableAttrs, nextRows));
      return {
        ok: true,
        tr,
        affectedBlockIds: [tblBlockId],
        highlight: { blockId: tblBlockId, op: "table.insert_column", beforeText: "", afterText: `insert_column at=${op.at}` },
      };
    }

    if (op.op === "table.delete_column") {
      if (map.width <= 1 || op.col < 0 || op.col >= map.width) {
        return { ok: false, error: { code: "TABLE_CELL_OUT_OF_RANGE", targetId: op.tableId, message: `无法删除列 ${op.col}`, reason: "delete_col_invalid", validRange: map.width > 1 ? `0..${map.width - 1}` : "min_1_col" } };
      }
      // AG-TBL-01: 删除列时同步从 ooxmlColWidthsTwips 移除并等比回扩剩余列宽
      const prevColPx = extractTableColWidthsPx(tblNode, map);
      const rebalancedPx = prevColPx ? scaleWidthsForDelete(prevColPx, op.col, 48) : null;
      const prevTwips = extractTableColWidthsTwips(tblNode, map);
      const rebalancedTwips = prevTwips ? scaleWidthsForDelete(prevTwips, op.col, 720) : null;

      const nextRows: PMNode[] = [];
      tblNode.forEach((rowNode) => {
        const rawCells: PMNode[] = [];
        rowNode.forEach((c) => rawCells.push(c));
        const cells: PMNode[] = [];
        let logicalCol = 0;
        let removedOne = false;
        for (let idx = 0; idx < rawCells.length; idx += 1) {
          const cell = rawCells[idx];
          const span = Math.max(1, Number(cell.attrs?.colspan ?? 1));
          const colStart = logicalCol;
          const colEnd = logicalCol + span;
          logicalCol = colEnd;
          if (!removedOne && op.col >= colStart && op.col < colEnd && rawCells.length > 1) {
            removedOne = true;
            if (span > 1) {
              const nextSpan = span - 1;
              const nextCellAttrs: Record<string, unknown> = { ...(cell.attrs ?? {}), colspan: nextSpan };
              if (rebalancedPx) {
                const cw: number[] = [];
                for (let k = 0; k < nextSpan; k += 1) {
                  cw.push(rebalancedPx[colStart + k] ?? 120);
                }
                nextCellAttrs.colwidth = cw;
              }
              cells.push(cell.type.create(nextCellAttrs, cell.content));
            }
            continue;
          }
          if (rebalancedPx) {
            const cw: number[] = [];
            for (let k = 0; k < span; k += 1) {
              const oldIdx = colStart + k;
              const mappedIdx = oldIdx > op.col ? oldIdx - 1 : oldIdx;
              cw.push(rebalancedPx[mappedIdx] ?? 120);
            }
            cells.push(cell.type.create({ ...(cell.attrs ?? {}), colwidth: cw }, cell.content));
          } else {
            cells.push(cell);
          }
        }
        nextRows.push(rowNode.type.create(rowNode.attrs, cells));
      });
      const nextTableAttrs: Record<string, unknown> = {
        ...(tblNode.attrs ?? {}),
        ooxmlOriginalXml: null,
        ...(rebalancedTwips ? { ooxmlColWidthsTwips: rebalancedTwips } : {}),
      };
      tr.replaceWith(tblPos, tblPos + tblNode.nodeSize, schema.nodes.table.create(nextTableAttrs, nextRows));
      return {
        ok: true,
        tr,
        affectedBlockIds: [tblBlockId],
        highlight: { blockId: tblBlockId, op: "table.delete_column", beforeText: "", afterText: `delete_column col=${op.col}` },
      };
    }

    if (op.op === "table.set_header_row") {
      if (op.row < 0 || op.row >= tblNode.childCount) {
        return { ok: false, error: { code: "TABLE_CELL_OUT_OF_RANGE", targetId: op.tableId, message: `行索引 ${op.row} 越界`, reason: "row_out_of_range", validRange: `0..${tblNode.childCount - 1}` } };
      }
      const nextRows: PMNode[] = [];
      tblNode.forEach((rowNode, _off, rIdx) => {
        if (rIdx !== op.row) {
          nextRows.push(rowNode);
          return;
        }
        const targetCellType = op.repeatHeader ? schema.nodes.tableHeader : schema.nodes.tableCell;
        const cells: PMNode[] = [];
        rowNode.forEach((c) => cells.push(targetCellType.create(c.attrs, c.content)));
        nextRows.push(rowNode.type.create({ ...(rowNode.attrs ?? {}), repeatHeader: op.repeatHeader }, cells));
      });
      tr.replaceWith(tblPos, tblPos + tblNode.nodeSize, schema.nodes.table.create({ ...(tblNode.attrs ?? {}), ooxmlOriginalXml: null }, nextRows));
      return {
        ok: true,
        tr,
        affectedBlockIds: [tblBlockId],
        highlight: { blockId: tblBlockId, op: "table.set_header_row", beforeText: "", afterText: `row=${op.row}, repeatHeader=${Boolean(op.repeatHeader)}` },
      };
    }
  }

  if (op.op === "object.insert_visual") {
    let insertPos = 0;
    if (op.position === "prepend") {
      insertPos = 0;
    } else if (op.position === "append") {
      insertPos = doc.content.size;
    } else {
      if (!op.anchorBlockId) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: `${op.position} 插入视觉对象必须提供 anchorBlockId`,
            reason: "missing_anchor_block_id",
          },
        };
      }
      const anchor = findBlockById(doc, op.anchorBlockId);
      if (!anchor) {
        return {
          ok: false,
          error: {
            code: "BLOCK_NOT_FOUND",
            targetId: op.anchorBlockId,
            message: `未找到锚点块 ${op.anchorBlockId}`,
            reason: "anchor_not_found",
          },
        };
      }
      insertPos = op.position === "before" ? anchor.pos : anchor.pos + anchor.node.nodeSize;
    }
    const built = buildBlockNodeFromSpec(
      schema,
      {
        nodeType: "visualBlock",
        kind: op.kind,
        spec: op.spec,
        alt: op.alt,
        width: op.width,
        textAlign: op.textAlign,
        blockId: op.blockId,
        binderImageId: op.binderImageId,
        _renderedSrc: op._renderedSrc,
        _renderedWidth: op._renderedWidth,
        _renderedHeight: op._renderedHeight,
        _fnPlotSpecJson: op._fnPlotSpecJson,
      },
      pool,
    );
    if (!built.ok) return built;
    tr.insert(insertPos, built.node);
    const label = op.alt?.trim() || (op.kind === "abc" ? "五线谱" : op.kind === "functionPlot" ? "函数图像" : op.kind === "geoMap" ? "地理地图" : op.kind);
    return {
      ok: true,
      tr,
      affectedBlockIds: [built.primaryBlockId],
      highlight: {
        blockId: built.primaryBlockId,
        op: "object.insert_visual",
        beforeText: "",
        afterText: `[${op.kind}: ${label}]`,
      },
    };
  }

  if (op.op === "object.update") {
    const found = findObjectByTargetId(doc, op.targetId);
    if (!found) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.targetId, message: `未找到对象 ${op.targetId}`, reason: "object_not_found" } };
    }
    const rawAttrs = (op.attrs && typeof op.attrs === "object" ? op.attrs : {}) as Record<string, unknown>;
    const affectedId = typeof found.node.attrs?.blockId === "string" ? found.node.attrs.blockId : op.targetId;

    // 封面（coverPage）专属增强：支持修改 accentColor/coverStyle/coverAlign/breakAfter，
    // 以及直接更新 title/subtitle/author/date 文案或对 title 行单独施加 titleColor/titleFormat，无需拆块。
    if (found.node.type.name === "coverPage") {
      const nextCoverAttrs: Record<string, unknown> = { ...(found.node.attrs ?? {}) };
      const accentCandidate = rawAttrs.accentColor ?? rawAttrs.themeColor ?? rawAttrs.color;
      if (typeof accentCandidate === "string" && accentCandidate.trim()) {
        nextCoverAttrs.accentColor = accentCandidate.trim();
      }
      if (typeof rawAttrs.coverStyle === "string" && rawAttrs.coverStyle.trim()) {
        nextCoverAttrs.coverStyle = rawAttrs.coverStyle.trim();
      }
      if (typeof rawAttrs.coverAlign === "string" && rawAttrs.coverAlign.trim()) {
        nextCoverAttrs.coverAlign = rawAttrs.coverAlign.trim();
      }
      if (typeof rawAttrs.breakAfter === "boolean") {
        nextCoverAttrs.breakAfter = rawAttrs.breakAfter;
      }
      if ("ooxmlOriginalXml" in nextCoverAttrs && !("ooxmlOriginalXml" in rawAttrs)) {
        nextCoverAttrs.ooxmlOriginalXml = null;
      }
      if ("ooxmlNativeSnapshot" in nextCoverAttrs && !("ooxmlNativeSnapshot" in rawAttrs)) {
        nextCoverAttrs.ooxmlNativeSnapshot = null;
      }

      const fieldKeys = ["title", "subtitle", "author", "date"] as const;
      const hasFieldTextUpdate = fieldKeys.some((k) => rawAttrs[k] !== undefined);
      const titleColor = typeof rawAttrs.titleColor === "string" && rawAttrs.titleColor.trim()
        ? rawAttrs.titleColor.trim()
        : undefined;
      const titleFormat = (rawAttrs.titleFormat && typeof rawAttrs.titleFormat === "object"
        ? rawAttrs.titleFormat
        : undefined) as import("./types").SpanFormatPatch | undefined;
      const effectiveTitlePatch = titleFormat || titleColor
        ? { ...(titleFormat ?? {}), ...(titleColor ? { color: titleColor } : {}) }
        : undefined;

      const hasAccentUpdate = typeof accentCandidate === "string" && accentCandidate.trim().length > 0;
      const shouldClearInlineColorForAccent = hasAccentUpdate && !titleColor && !titleFormat?.color;

      let updatedCoverText = found.node.textContent;
      if (hasFieldTextUpdate || effectiveTitlePatch || shouldClearInlineColorForAccent) {
        const nextLines: PMNode[] = [];
        const seenFields = new Set<string>();
        found.node.forEach((line) => {
          const field = typeof line.attrs?.field === "string" ? line.attrs.field : "";
          if (field) seenFields.add(field);
          const fieldSpec = field && (field === "title" || field === "subtitle" || field === "author" || field === "date")
            ? rawAttrs[field]
            : undefined;
          let inlineNodes: PMNode[];
          if (fieldSpec !== undefined) {
            inlineNodes = buildInlineNodes(schema, fieldSpec as string | InlineRunSpec[]);
          } else {
            inlineNodes = [];
            line.forEach((child) => inlineNodes.push(child));
          }
          if (shouldClearInlineColorForAccent) {
            inlineNodes = inlineNodes.map((child) =>
              child.isText
                ? schema.text(child.text ?? "", applyFormatPatchToMarks(schema, child.marks, { color: null }))
                : child,
            );
          }
          if (field === "title" && effectiveTitlePatch) {
            inlineNodes = inlineNodes.map((child) =>
              child.isText
                ? schema.text(child.text ?? "", applyFormatPatchToMarks(schema, child.marks, effectiveTitlePatch))
                : child,
            );
          }
          const nextLineAttrs: Record<string, unknown> = { ...(line.attrs ?? {}) };
          if (nextCoverAttrs.owned === true) {
            nextLineAttrs.editable = true;
            if (
              field && (field === "title" || field === "subtitle" || field === "author" || field === "date")
              && (!Array.isArray(nextLineAttrs.presentation) || nextLineAttrs.presentation.length < 2)
            ) {
              nextLineAttrs.presentation = COVER_LINE_PRESENTATIONS[field];
            }
          }
          nextLines.push(line.type.create(nextLineAttrs, inlineNodes));
        });
        // 补建缺失的 coverLine 子行（避免空封面或局部封面更新 title/subtitle/author/date 时被静默丢弃）
        const coverLineType = schema.nodes.coverLine;
        if (hasFieldTextUpdate && coverLineType) {
          for (const fk of fieldKeys) {
            if (rawAttrs[fk] !== undefined && !seenFields.has(fk)) {
              let inlineNodes = buildInlineNodes(schema, rawAttrs[fk] as string | InlineRunSpec[]);
              if (fk === "title" && effectiveTitlePatch) {
                inlineNodes = inlineNodes.map((child) =>
                  child.isText
                    ? schema.text(child.text ?? "", applyFormatPatchToMarks(schema, child.marks, effectiveTitlePatch))
                    : child,
                );
              }
              nextLines.push(
                coverLineType.create(
                  { field: fk, editable: true, presentation: COVER_LINE_PRESENTATIONS[fk] },
                  inlineNodes,
                ),
              );
            }
          }
        }
        const nextCover = found.node.type.create(nextCoverAttrs, nextLines);
        updatedCoverText = nextCover.textContent;
        tr.replaceWith(found.pos, found.pos + found.node.nodeSize, nextCover);
      } else {
        tr.setNodeMarkup(found.pos, undefined, nextCoverAttrs);
      }
      return {
        ok: true,
        tr,
        affectedBlockIds: [affectedId],
        highlight: {
          blockId: affectedId,
          op: "object.update",
          beforeText: found.node.textContent,
          afterText: `${updatedCoverText} (accent=${String(nextCoverAttrs.accentColor ?? "")})`.trim(),
        },
      };
    }

    const IMAGE_UPDATE_KEYS = ["src", "alt", "width", "height", "visualKind", "visualSpec", "fnPlotSpecJson", "fnPlotSpec", "ooxmlWrap"];
    const targetsInnerImage =
      found.node.type.name === "paragraph"
      && found.node.childCount === 1
      && found.node.firstChild?.type.name === "image"
      && IMAGE_UPDATE_KEYS.some((k) => k in rawAttrs);
    const targetNode = targetsInnerImage ? found.node.firstChild! : found.node;
    const targetPos = targetsInnerImage ? found.pos + 1 : found.pos;
    const nextAttrs: Record<string, unknown> = { ...(targetNode.attrs ?? {}), ...rawAttrs };
    if ("ooxmlOriginalXml" in nextAttrs && !("ooxmlOriginalXml" in rawAttrs)) {
      nextAttrs.ooxmlOriginalXml = null;
    }
    if ("ooxmlNativeSnapshot" in nextAttrs && !("ooxmlNativeSnapshot" in rawAttrs)) {
      nextAttrs.ooxmlNativeSnapshot = null;
    }
    tr.setNodeMarkup(targetPos, undefined, nextAttrs);
    return {
      ok: true,
      tr,
      affectedBlockIds: [affectedId],
      highlight: { blockId: affectedId, op: "object.update", beforeText: "", afterText: "" },
    };
  }

  if (op.op === "protected.edit_slot") {
    const loc = findBlockById(doc, op.blockId);
    if (!loc || loc.node.type.name !== "protectedDocxObject") {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到受保护对象 ${op.blockId}`, reason: "protected_object_not_found" } };
    }
    const isEditableSlot = loc.node.attrs?.docxProtectedKind === "textbox" || loc.node.attrs?.binderAuthored === "1";
    if (!isEditableSlot) {
      return { ok: false, error: { code: "PROTECTED_BLOCK", targetId: op.blockId, message: `受保护对象 ${op.blockId}（${loc.node.attrs?.docxProtectedKind ?? "unknown"}）不支持安全槽位文本编辑`, reason: "protected_object_readonly" } };
    }
    const lineType = schema.nodes.protectedDocxLine;
    const runType = schema.nodes.protectedDocxRun;
    const beforeText = loc.node.textContent;
    // F-C01: ProtectedDocxLine Schema 要求内容为 protectedDocxRun*，不得直接塞入裸 text
    const lineNodes = (op.lines.length ? op.lines : [""]).map((line, idx) => {
      if (runType) {
        const runNode = runType.create({ slot: `line_${idx}` }, line ? [schema.text(line)] : []);
        return lineType.create({}, [runNode]);
      }
      return lineType.create({}, line ? [schema.text(line)] : []);
    });
    const nextNode = loc.node.type.create(loc.node.attrs, lineNodes);
    tr.replaceWith(loc.pos, loc.pos + loc.node.nodeSize, nextNode);
    return {
      ok: true,
      tr,
      affectedBlockIds: [op.blockId],
      highlight: {
        blockId: op.blockId,
        op: "protected.edit_slot",
        beforeText,
        afterText: op.lines.join("\n"),
      },
    };
  }

  return { ok: false, error: { code: "INVALID_OPERATION", message: "未知操作类型", reason: "unknown_op" } };
}
