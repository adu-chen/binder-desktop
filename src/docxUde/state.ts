import type { JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { hasLeadingStandaloneCoverPage } from "../documentLayout/semantics";
import { latexToOmml } from "../docxEngine/math";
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
  UdeOpDiagnostic,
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-074
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PmJsonContentAndOptions | out=UniversalUdeState | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-091
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorStateAndRevision | out=UniversalUdeState | does_not=own_decision
 */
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
const ALLOWED_PARAGRAPH_STYLE_KEYS = new Set([
  "ooxmlStyleId", "docxStyleId", "textAlign", "textAlignLast", "lineHeight",
  "marginTop", "marginBottom", "marginLeft", "marginRight", "textIndent",
  "backgroundColor", "borderBottom", "keepNext", "keepLines", "widowControl",
  "pageBreakBefore", "ooxmlNumId", "ooxmlIlvl", "ooxmlTabs",
]);

const ALLOWED_SPAN_FORMAT_KEYS = new Set([
  "bold", "italic", "underline", "underlineStyle", "strike",
  "subscript", "superscript", "script", "code", "link",
  "highlight", "color", "fontSize", "fontSizePt", "fontFamily",
  "letterSpacing", "emphasisMark",
]);

const ALLOWED_TABLE_FORMAT_KEYS = new Set([
  "ooxmlTblStyleId", "borderStyle", "ooxmlBorders", "ooxmlColWidthsTwips",
]);

const ALLOWED_COVER_PAGE_KEYS = new Set([
  "nodeType", "blockId", "attrs", "owned",
  "title", "subtitle", "author", "date",
  "accentColor", "themeColor", "color",
  "coverStyle", "coverAlign", "breakAfter",
  "titleColor", "titleFormat", "ooxmlOriginalXml",
]);

const ALLOWED_BLOCK_INSERT_KEYS: Record<string, Set<string>> = {
  paragraph: new Set(["nodeType", "content", "runs", "text", "style", "blockId"]),
  heading: new Set(["nodeType", "level", "content", "runs", "text", "style", "blockId"]),
  codeBlock: new Set(["nodeType", "language", "content", "runs", "text", "style", "blockId"]),
  blockquote: new Set(["nodeType", "variant", "title", "paragraphs", "blockId"]),
  callout: new Set(["nodeType", "variant", "title", "paragraphs", "blockId"]),
  bulletList: new Set(["nodeType", "items", "blockId"]),
  orderedList: new Set(["nodeType", "items", "blockId"]),
  taskList: new Set(["nodeType", "items", "blockId"]),
  horizontalRule: new Set(["nodeType", "isPageBreak", "blockId"]),
  table: new Set(["nodeType", "rows", "hasHeaderRow", "borderStyle", "ooxmlTblStyleId", "colWidthsTwips", "blockId", "tableId"]),
  tocBlock: new Set(["nodeType", "title", "maxLevel", "blockId"]),
  columnChart: new Set(["nodeType", "title", "chartType", "categories", "series", "columns", "blockId"]),
  shape: new Set(["nodeType", "attrs", "shapeKind", "text", "fillColor", "strokeColor", "textColor", "width", "height", "blockId"]),
  coverPage: ALLOWED_COVER_PAGE_KEYS,
  mathBlock: new Set(["nodeType", "latex", "blockId"]),
  imageBlock: new Set(["nodeType", "src", "alt", "width", "height", "textAlign", "ooxmlWrap", "blockId", "binderImageId"]),
  visualBlock: new Set(["nodeType", "kind", "spec", "alt", "width", "textAlign", "blockId", "binderImageId"]),
};

function findUnknownKeys(obj: Record<string, unknown>, allowed: Set<string>): string[] {
  return Object.keys(obj).filter((k) => !k.startsWith("_") && obj[k] !== undefined && !allowed.has(k));
}

function findObjectNodeByTargetId(doc: EditorState["doc"], targetId: string) {
  let matched: { node: EditorState["doc"] } | null = null;
  doc.descendants((node) => {
    if (matched) return false;
    const attrs = (node.attrs ?? {}) as Record<string, unknown>;
    if (attrs.blockId === targetId || attrs.tableId === targetId || attrs.binderImageId === targetId) {
      matched = { node };
      return false;
    }
    return true;
  });
  return matched as { node: EditorState["doc"] } | null;
}

/**
 * 契约一（严禁静默吞字段）：
 * 在执行单条 UDE 操作前检查未识别/未消费字段。
 * - 若操作携带的所有业务字段均不被识别（纯空操作），返回阻断错误；
 * - 若仅部分字段不被识别，产出结构化 warning 写入 `diagnostics[]`，随 `hostDiagnostics[]` 回传模型。
 */
function preflightMathLatex(
  latex: unknown,
  opName: string,
  targetId?: string,
): { ok: true } | { ok: false; error: { code: "INVALID_OPERATION"; message: string; reason: string; targetId?: string }; diagnostics: UdeOpDiagnostic[] } {
  if (typeof latex !== "string" || !latex.trim()) {
    const message = `${opName} 的数学公式 latex 不能为空。`;
    return {
      ok: false,
      error: { code: "INVALID_OPERATION", targetId, reason: "invalid_math_latex", message },
      diagnostics: [{
        level: "error",
        code: "INVALID_MATH_LATEX",
        op: opName,
        targetId,
        rejectedFields: ["latex"],
        message,
        suggestion: "请传入非空的合法 LaTeX 数学公式字符串。",
      }],
    };
  }
  try {
    latexToOmml(latex);
    return { ok: true };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const message = `${opName} 的数学公式无法转换为 OOXML（${detail}），已在暂存阶段拦截，避免保存失败。`;
    return {
      ok: false,
      error: { code: "INVALID_OPERATION", targetId, reason: "invalid_math_latex", message },
      diagnostics: [{
        level: "error",
        code: "INVALID_MATH_LATEX",
        op: opName,
        targetId,
        rejectedFields: ["latex"],
        message,
        suggestion: "请替换或移除不受支持的 LaTeX 宏命令后重试。",
      }],
    };
  }
}

function validateUdeOperationFields(
  doc: EditorState["doc"],
  op: UdeOperation,
): { ok: true; diagnostics: UdeOpDiagnostic[] } | { ok: false; error: { code: "INVALID_OPERATION"; message: string; reason: string; targetId?: string }; diagnostics?: UdeOpDiagnostic[] } {
  const diagnostics: UdeOpDiagnostic[] = [];

  if (op.op === "block.insert") {
    const spec = (op.spec && typeof op.spec === "object" ? op.spec : null) as Record<string, unknown> | null;
    const nodeType = typeof spec?.nodeType === "string" ? spec.nodeType : "";
    const allowed = ALLOWED_BLOCK_INSERT_KEYS[nodeType];
    if (spec && allowed) {
      const rejected = findUnknownKeys(spec, allowed);
      if (nodeType === "coverPage" && spec.attrs && typeof spec.attrs === "object") {
        const attrRejected = findUnknownKeys(spec.attrs as Record<string, unknown>, ALLOWED_COVER_PAGE_KEYS);
        for (const k of attrRejected) rejected.push(`attrs.${k}`);
      }
      if (rejected.length > 0) {
        const nonMetaKeys = Object.keys(spec).filter((k) => k !== "nodeType" && k !== "blockId" && !k.startsWith("_") && spec[k] !== undefined);
        if (nonMetaKeys.length > 0 && rejected.length >= nonMetaKeys.length) {
          return {
            ok: false,
            error: {
              code: "INVALID_OPERATION",
              targetId: op.anchorBlockId,
              reason: "all_fields_rejected",
              message: `block.insert(${nodeType}) 传入的字段全部不被识别（${rejected.join(", ")}），已拒绝空写入；请先通过 docx_op_catalog 核对 specExamples。`,
            },
          };
        }
        diagnostics.push({
          level: "warning",
          code: "DOCX_FIELD_REJECTED",
          op: op.op,
          targetId: typeof spec.blockId === "string" ? spec.blockId : op.anchorBlockId,
          rejectedFields: rejected,
          message: `block.insert(${nodeType}) 包含未识别字段（${rejected.join(", ")}），这些字段未生效。`,
          suggestion: "请核对 docx_op_catalog.specExamples 中的标准字段名后重试。",
        });
      }
    }
    if (nodeType === "mathBlock") {
      const checkedMath = preflightMathLatex(
        spec?.latex,
        "block.insert(mathBlock)",
        typeof spec?.blockId === "string" ? spec.blockId : op.anchorBlockId,
      );
      if (!checkedMath.ok) return checkedMath;
    }
  } else if (op.op === "span.insert") {
    const items = Array.isArray(op.content) ? op.content : [op.content];
    for (const item of items) {
      if (item && typeof item === "object" && (item as { kind?: unknown }).kind === "math") {
        const checkedMath = preflightMathLatex(
          (item as { latex?: unknown }).latex,
          "span.insert(math)",
          op.blockId,
        );
        if (!checkedMath.ok) return checkedMath;
      }
    }
  } else if (op.op === "object.update") {
    const rawAttrs = (op.attrs && typeof op.attrs === "object" ? op.attrs : {}) as Record<string, unknown>;
    const providedKeys = Object.keys(rawAttrs).filter((k) => !k.startsWith("_") && rawAttrs[k] !== undefined);
    if (providedKeys.length === 0) {
      return {
        ok: false,
        error: {
          code: "INVALID_OPERATION",
          targetId: op.targetId,
          reason: "empty_attrs",
          message: `object.update(${op.targetId}) 的 attrs 为空，未指定任何待更新字段。`,
        },
      };
    }
    const found = findObjectNodeByTargetId(doc, op.targetId);
    if (found) {
      const nodeName = found.node.type.name;
      let allowed: Set<string> | null = null;
      if (nodeName === "coverPage") {
        allowed = ALLOWED_COVER_PAGE_KEYS;
      } else if (
        nodeName === "image"
        || (nodeName === "paragraph" && found.node.childCount === 1 && found.node.firstChild?.type.name === "image")
      ) {
        allowed = new Set([
          "src", "alt", "width", "height", "visualKind", "visualSpec",
          "fnPlotSpecJson", "fnPlotSpec", "ooxmlWrap", "binderImageId", "textAlign", "ooxmlOriginalXml",
        ]);
      } else {
        const schemaAttrs = Object.keys(found.node.type.spec.attrs ?? {});
        if (schemaAttrs.length > 0) {
          allowed = new Set([...schemaAttrs, "ooxmlOriginalXml"]);
        }
      }
      if (allowed) {
        const rejected = findUnknownKeys(rawAttrs, allowed);
        if (rejected.length > 0) {
          if (rejected.length >= providedKeys.length) {
            return {
              ok: false,
              error: {
                code: "INVALID_OPERATION",
                targetId: op.targetId,
                reason: "all_fields_rejected",
                message: `object.update(${nodeName}#${op.targetId}) 传入的 attrs 字段全部不被识别（${rejected.join(", ")}），已拒绝静默空更新。`,
              },
            };
          }
          diagnostics.push({
            level: "warning",
            code: "DOCX_FIELD_REJECTED",
            op: op.op,
            targetId: op.targetId,
            rejectedFields: rejected,
            message: `object.update(${nodeName}#${op.targetId}) 包含未识别字段（${rejected.join(", ")}），这些字段未生效。`,
          });
        }
      }
    }
    if (rawAttrs.latex !== undefined) {
      const checkedMath = preflightMathLatex(rawAttrs.latex, "object.update(math)", op.targetId);
      if (!checkedMath.ok) return checkedMath;
    }
  } else if (op.op === "block.format") {
    const patch = (op.style && typeof op.style === "object" ? op.style : {}) as Record<string, unknown>;
    const provided = Object.keys(patch).filter((k) => !k.startsWith("_") && patch[k] !== undefined);
    const rejected = findUnknownKeys(patch, ALLOWED_PARAGRAPH_STYLE_KEYS);
    if (rejected.length > 0) {
      if (provided.length > 0 && rejected.length >= provided.length) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            targetId: op.blockId,
            reason: "all_fields_rejected",
            message: `block.format 传入的样式字段全部不被识别（${rejected.join(", ")}），已拒绝空更新。`,
          },
        };
      }
      diagnostics.push({
        level: "warning",
        code: "DOCX_FIELD_REJECTED",
        op: op.op,
        targetId: op.blockId,
        rejectedFields: rejected,
        message: `block.format 包含未识别样式字段（${rejected.join(", ")}），已忽略。`,
      });
    }
    const targetNode = findObjectNodeByTargetId(doc, op.blockId)?.node;
    if (
      targetNode
      && !targetNode.isTextblock
      && targetNode.type.name !== "callout"
      && targetNode.type.name !== "blockquote"
    ) {
      diagnostics.push({
        level: "warning",
        code: "DOCX_FIELD_REJECTED",
        op: op.op,
        targetId: op.blockId,
        rejectedFields: provided,
        message: `block.format 目标块 ${op.blockId}（${targetNode.type.name}）不支持段落级样式字段（${provided.join(", ")}），请改用对应对象/表格算子或作用到内部段落。`,
      });
    }
  } else if (op.op === "span.format") {
    const patch = (op.format && typeof op.format === "object" ? op.format : {}) as Record<string, unknown>;
    const provided = Object.keys(patch).filter((k) => !k.startsWith("_") && patch[k] !== undefined);
    const rejected = findUnknownKeys(patch, ALLOWED_SPAN_FORMAT_KEYS);
    if (rejected.length > 0) {
      if (provided.length > 0 && rejected.length >= provided.length) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            targetId: op.blockId,
            reason: "all_fields_rejected",
            message: `span.format 传入的字符样式字段全部不被识别（${rejected.join(", ")}），已拒绝空更新。`,
          },
        };
      }
      diagnostics.push({
        level: "warning",
        code: "DOCX_FIELD_REJECTED",
        op: op.op,
        targetId: op.blockId,
        rejectedFields: rejected,
        message: `span.format 包含未识别字符样式字段（${rejected.join(", ")}），已忽略。`,
      });
    }
  } else if (op.op === "table.format") {
    const patch = (op.format && typeof op.format === "object" ? op.format : {}) as Record<string, unknown>;
    const provided = Object.keys(patch).filter((k) => !k.startsWith("_") && patch[k] !== undefined);
    const rejected = findUnknownKeys(patch, ALLOWED_TABLE_FORMAT_KEYS);
    if (rejected.length > 0) {
      if (provided.length > 0 && rejected.length >= provided.length) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            targetId: op.tableId,
            reason: "all_fields_rejected",
            message: `table.format 传入的表格样式字段全部不被识别（${rejected.join(", ")}），已拒绝空更新。`,
          },
        };
      }
      diagnostics.push({
        level: "warning",
        code: "DOCX_FIELD_REJECTED",
        op: op.op,
        targetId: op.tableId,
        rejectedFields: rejected,
        message: `table.format 包含未识别表格样式字段（${rejected.join(", ")}），已忽略。`,
      });
    }
  }

  return { ok: true, diagnostics };
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-528
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=UdeTransactionAndEditor | out=UdeTransactionExecuted | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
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

  const hashMatches =
    request.expectedContentHash === undefined
    || request.expectedContentHash === state.contentHash
    || Boolean(state.equivalentContentHashes?.includes(request.expectedContentHash));
  if (!hashMatches) {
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
  const diagnostics: UdeOpDiagnostic[] = [];
  let explicitFirstPageSet = false;

  if (request.operations.every(isSpanBatchOp)) {
    for (const op of request.operations) {
      const checked = validateUdeOperationFields(workingEditorState.doc, op);
      if (!checked.ok) {
        const merged = checked.diagnostics ? [...diagnostics, ...checked.diagnostics] : diagnostics;
        return { ok: false, error: checked.error, ...(merged.length > 0 ? { diagnostics: merged } : {}) };
      }
      diagnostics.push(...checked.diagnostics);
    }
    const applied = planAndApplySpanOperations(workingEditorState, request.operations);
    if (!applied.ok) return { ok: false, error: applied.error };
    workingEditorState = workingEditorState.apply(applied.tr);
    for (const id of applied.affectedBlockIds) affectedBlockSet.add(id);
    highlights.push(...applied.highlights);
  } else {
    for (const op of request.operations) {
      const checked = validateUdeOperationFields(workingEditorState.doc, op);
      if (!checked.ok) {
        const merged = checked.diagnostics ? [...diagnostics, ...checked.diagnostics] : diagnostics;
        return { ok: false, error: checked.error, ...(merged.length > 0 ? { diagnostics: merged } : {}) };
      }
      diagnostics.push(...checked.diagnostics);
      if (
        op.op === "section.update"
        && typeof (op as { patch?: { differentFirstPage?: unknown } }).patch?.differentFirstPage === "boolean"
      ) {
        explicitFirstPageSet = true;
      }

      if (isSpanBatchOp(op)) {
        const applied = planAndApplySpanOperations(workingEditorState, [op]);
        if (!applied.ok) return { ok: false, error: applied.error };
        workingEditorState = workingEditorState.apply(applied.tr);
        for (const id of applied.affectedBlockIds) affectedBlockSet.add(id);
        highlights.push(...applied.highlights);
      } else if (isBodyBlockOrObjectOp(op)) {
        const applied = applySingleBlockOrObjectOperation(workingEditorState, op);
        if (!applied.ok) {
          const mergedDiagnostics = applied.diagnostics
            ? [...diagnostics, ...applied.diagnostics]
            : diagnostics;
          return {
            ok: false,
            error: applied.error,
            ...(mergedDiagnostics.length > 0 ? { diagnostics: mergedDiagnostics } : {}),
          };
        }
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

  // 契约一：严禁空封面静默成功——若本次事务触及的 coverPage 仍无任何可见文本，产出显式 warning 写入 diagnostics[]
  if (affectedBlockSet.size > 0) {
    workingEditorState.doc.forEach((child) => {
      if (child.type.name === "coverPage") {
        const cid = typeof child.attrs?.blockId === "string" ? child.attrs.blockId : "";
        if (cid && affectedBlockSet.has(cid) && child.textContent.trim().length === 0) {
          diagnostics.push({
            level: "warning",
            code: "EMPTY_COVER_PAGE",
            op: "coverPage",
            targetId: cid,
            message: `封面块 ${cid} 当前为空（未包含标题/副标题/作者/日期），请通过 title/subtitle/author/date 补全封面文字。`,
            suggestion: "使用 object.update(targetId, attrs: { title, subtitle, ... }) 补全封面文字。",
          });
        }
      }
    });
  }

  // Wave 4 F1 / 清源第 3 轮 W-1：仅当本事务「新引入」首块独立封面且未显式设置 differentFirstPage 时，
  // 才自动开启 sections[0].differentFirstPage = true 并标记 affectedDomain "section:0"（确保写回 v2SessionStore）；
  // 对已有封面的普通编辑绝不覆写用户显式关闭的 titlePage: false。
  if (
    !explicitFirstPageSet
    && workingSideState.sections.length > 0
    && !workingSideState.sections[0].differentFirstPage
    && !hasLeadingStandaloneCoverPage(state.editorState.doc)
    && hasLeadingStandaloneCoverPage(workingEditorState.doc)
  ) {
    workingSideState.sections[0] = {
      ...workingSideState.sections[0],
      differentFirstPage: true,
    };
    affectedDomainSet.add("section:0");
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
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
    inverseSnapshot,
  };
}

/** 根据 `inverseSnapshot` 将正文与全部 8 大非内容域原子精确回滚到事务前状态。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-529
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=UdeTransactionId | out=UdeTransactionRolledBack | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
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
