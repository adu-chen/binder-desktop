import type { JSONContent } from "@tiptap/core";
import { computeCanonicalBlockFingerprint } from "../docxUde/fingerprint";
import { createHeadlessEditorState, parsePmDocFromJson } from "../docxUde/schema";
import { projectAgentEditableBlocksFromPmDoc } from "./edBlockOps";
import { planTableOperations, type TableEditPayload } from "./edTableOps";
import type {
  AgentEditableBlockSnapshot,
  StructuredBlockEditPayload,
  StructuredBlockOperation,
} from "../store/edStore";

/**
 * 无 DOM ProseMirror JSON 块级事务执行器（DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01）。
 *
 * 为未打开文档的无头 LogicalState（`headless_session`）与非激活富文档会话提供
 * 与活动 TipTap 编辑器同构的块级前向预览、反向精确回滚与块快照投影能力，
 * 无需挂载 DOM / WKWebView，同时 100% 保留 OOXML 节点属性与持久化 `blockId`。
 */

export type HeadlessApplyResult =
  | { ok: true; nextDoc: JSONContent; affectedBlockIds: string[] }
  | { ok: false; reason: string };

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function extractPlainText(node: JSONContent | null | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(extractPlainText).join("");
}

function nodeBlockId(node: JSONContent | null | undefined): string | null {
  const id = node?.attrs?.blockId;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

interface NodeLocation {
  parentContent: JSONContent[];
  index: number;
  node: JSONContent;
}

function findNodeByBlockId(doc: JSONContent, targetId: string): NodeLocation | null {
  const walk = (content: JSONContent[] | undefined): NodeLocation | null => {
    if (!Array.isArray(content)) return null;
    for (let i = 0; i < content.length; i += 1) {
      const child = content[i];
      if (nodeBlockId(child) === targetId) {
        return { parentContent: content, index: i, node: child };
      }
      const nested = walk(child.content);
      if (nested) return nested;
    }
    return null;
  };
  return walk(doc.content);
}

function findTopBlockByIndex(doc: JSONContent, blockIndex: number): NodeLocation | null {
  const content = doc.content;
  if (!Array.isArray(content) || blockIndex < 0 || blockIndex >= content.length) return null;
  return { parentContent: content, index: blockIndex, node: content[blockIndex] };
}

/** 记录无头 `delete_node` 删除前的原始插入索引，确保逆向回滚精确还原原位而非末尾追加。 */
const deletedNodeOriginByBlockId = new Map<string, { index: number }>();

function applySingleOpForward(doc: JSONContent, op: StructuredBlockOperation): { ok: true; affected: string[] } | { ok: false; reason: string } {
  const affected: string[] = [];
  if (op.op === "append") {
    if (!op.afterNode) return { ok: false, reason: "ED_HEADLESS_APPEND_NODE_MISSING" };
    if (!Array.isArray(doc.content)) doc.content = [];
    const next = cloneJson(op.afterNode) as JSONContent;
    doc.content.push(next);
    const id = nodeBlockId(next);
    if (id) affected.push(id);
    return { ok: true, affected };
  }

  const loc = findNodeByBlockId(doc, op.blockId);
  if (!loc) return { ok: false, reason: "ED_HEADLESS_ANCHOR_LOST" };

  if (op.op === "replace_node") {
    if (!op.afterNode) return { ok: false, reason: "ED_HEADLESS_AFTER_NODE_MISSING" };
    const next = cloneJson(op.afterNode) as JSONContent;
    if (!nodeBlockId(next)) {
      next.attrs = { ...(next.attrs ?? {}), blockId: op.blockId };
    }
    loc.parentContent[loc.index] = next;
    affected.push(op.blockId);
    return { ok: true, affected };
  }

  if (op.op === "insert_before") {
    if (!op.afterNode) return { ok: false, reason: "ED_HEADLESS_INSERT_NODE_MISSING" };
    const next = cloneJson(op.afterNode) as JSONContent;
    loc.parentContent.splice(loc.index, 0, next);
    const id = nodeBlockId(next);
    if (id) affected.push(id);
    return { ok: true, affected };
  }

  if (op.op === "insert_after") {
    if (!op.afterNode) return { ok: false, reason: "ED_HEADLESS_INSERT_NODE_MISSING" };
    const next = cloneJson(op.afterNode) as JSONContent;
    loc.parentContent.splice(loc.index + 1, 0, next);
    const id = nodeBlockId(next);
    if (id) affected.push(id);
    return { ok: true, affected };
  }

  if (op.op === "delete_node") {
    deletedNodeOriginByBlockId.set(op.blockId, { index: loc.index });
    loc.parentContent.splice(loc.index, 1);
    affected.push(op.blockId);
    return { ok: true, affected };
  }

  return { ok: false, reason: "ED_HEADLESS_UNSUPPORTED_OP" };
}

function applySingleOpReverse(doc: JSONContent, op: StructuredBlockOperation): { ok: true; affected: string[] } | { ok: false; reason: string } {
  const affected: string[] = [];
  if (op.op === "replace_node") {
    const afterId = nodeBlockId(op.afterNode as JSONContent | null) ?? op.blockId;
    const loc = findNodeByBlockId(doc, afterId);
    if (!loc) return { ok: false, reason: "ED_HEADLESS_REVERSE_ANCHOR_LOST" };
    const prev = cloneJson(op.beforeNode) as JSONContent;
    if (!nodeBlockId(prev)) {
      prev.attrs = { ...(prev.attrs ?? {}), blockId: op.blockId };
    }
    loc.parentContent[loc.index] = prev;
    affected.push(op.blockId);
    return { ok: true, affected };
  }

  if (op.op === "insert_before" || op.op === "insert_after" || op.op === "append") {
    const insertedId = nodeBlockId(op.afterNode as JSONContent | null);
    if (!insertedId) return { ok: false, reason: "ED_HEADLESS_REVERSE_INSERT_ID_MISSING" };
    const loc = findNodeByBlockId(doc, insertedId);
    if (!loc) return { ok: false, reason: "ED_HEADLESS_REVERSE_ANCHOR_LOST" };
    loc.parentContent.splice(loc.index, 1);
    affected.push(insertedId);
    return { ok: true, affected };
  }

  if (op.op === "delete_node") {
    if (!Array.isArray(doc.content)) doc.content = [];
    const prev = cloneJson(op.beforeNode) as JSONContent;
    if (!nodeBlockId(prev)) {
      prev.attrs = { ...(prev.attrs ?? {}), blockId: op.blockId };
    }
    const origin = deletedNodeOriginByBlockId.get(op.blockId);
    deletedNodeOriginByBlockId.delete(op.blockId);
    const insertAt = origin ? Math.max(0, Math.min(doc.content.length, origin.index)) : doc.content.length;
    doc.content.splice(insertAt, 0, prev);
    affected.push(op.blockId);
    return { ok: true, affected };
  }

  return { ok: false, reason: "ED_HEADLESS_UNSUPPORTED_OP" };
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-120, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-120
 * type:     EFFECT
 * chain:    ED-EDIT, DE-DIFF
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * boundary: in=HeadlessPmDocAndStructuredBlockPayload | out=UpdatedPmDocOrRejection(atomicNoPartialMutation) | does_not=write_disk_or_mount_dom
 */
export function applyHeadlessBlockOps(
  pmDoc: JSONContent,
  payload: StructuredBlockEditPayload,
  direction: "forward" | "reverse",
): HeadlessApplyResult {
  const working = cloneJson(pmDoc);
  const ops = direction === "forward" ? payload.operations : [...payload.operations].reverse();
  const affected = new Set<string>();
  for (const op of ops) {
    const res = direction === "forward"
      ? applySingleOpForward(working, op)
      : applySingleOpReverse(working, op);
    if (!res.ok) return { ok: false, reason: res.reason };
    for (const id of res.affected) affected.add(id);
  }
  return { ok: true, nextDoc: working, affectedBlockIds: [...affected] };
}

/**
 * 在无头 ProseMirror JSON 文档上按 `blockId`（优先）或 `blockIndex` 替换单个段落/标题文本，
 * 完整保留原节点的 `blockId`、`docxIndex` 及所有 OOXML 样式属性。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-399
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=PmJsonAndBlockTarget | out=BlocksReplacedPmJson | effect=memory | does_not=dirty_saved_document
 */
export function applyHeadlessReplaceBlock(
  pmDoc: JSONContent,
  target: { blockId?: string | null; blockIndex?: number | null },
  nextText: string,
): HeadlessApplyResult {
  const working = cloneJson(pmDoc);
  const loc = target.blockId
    ? findNodeByBlockId(working, target.blockId)
    : typeof target.blockIndex === "number"
      ? findTopBlockByIndex(working, target.blockIndex)
      : null;
  if (!loc) return { ok: false, reason: "ED_HEADLESS_BLOCK_NOT_FOUND" };
  loc.node.content = nextText ? [{ type: "text", text: nextText }] : [];
  const id = nodeBlockId(loc.node);
  return { ok: true, nextDoc: working, affectedBlockIds: id ? [id] : [] };
}

/** 从无头 ProseMirror JSON 投影 `AgentEditableBlockSnapshot[]`（与活跃编辑器 100% 同构）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-407
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HeadlessDoc | out=HeadlessBlockSnapshotList | does_not=own_decision
 */
export function extractHeadlessBlockSnapshots(pmDoc: JSONContent): AgentEditableBlockSnapshot[] {
  try {
    const parsedDoc = parsePmDocFromJson(pmDoc);
    return projectAgentEditableBlocksFromPmDoc(parsedDoc);
  } catch {
    // 兼容极少数非标准测试片段：保留统一规范指纹算法，绝不退回不兼容的旧哈希
    const out: AgentEditableBlockSnapshot[] = [];
    const content = Array.isArray(pmDoc.content) ? pmDoc.content : [];
    content.forEach((node, index) => {
      const blockId = nodeBlockId(node);
      if (!blockId) return;
      const nodeType = node.type ?? "paragraph";
      const text = extractPlainText(node);
      const isProtected = node.attrs?.docxProtected === "1";
      const role = nodeType === "bulletList" || nodeType === "orderedList" || nodeType === "taskList" || nodeType === "table"
        ? "container"
        : nodeType === "horizontalRule" || nodeType === "protectedDocxObject" || nodeType === "coverPage" || nodeType === "tocBlock" || nodeType === "shape" || nodeType === "columnChart" || nodeType === "math" || nodeType === "embeddedComponent"
          ? "atom"
          : "content";
      out.push({
        blockId,
        blockIndex: index,
        blockType: nodeType === "paragraph" ? "p" : nodeType === "heading" ? `h${Number(node.attrs?.level ?? 1)}` : nodeType,
        nodeType,
        role,
        parentBlockId: null,
        depth: 0,
        ordinal: index,
        text,
        attrs: { ...(node.attrs ?? {}) },
        marks: [],
        nodeJson: cloneJson(node) as Record<string, unknown>,
        fingerprint: computeCanonicalBlockFingerprint(node),
        capabilities: role === "content" && !isProtected ? ["replace_node", "style_ops", "delete_node"] : [],
      });
    });
    return out;
  }
}

/**
 * 借助 UDE 零 DOM 统一 Schema `EditorState`，在无头 ProseMirror JSON 上执行与活跃编辑器
 * 100% 同构的 `table_ops` 事务（消除 Headless BDocx 无法执行表格操作的缺口）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-524
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=HeadlessDocAndTableOps | out=HeadlessTableOpsApplied | effect=memory | does_not=own_db_truth
 */
export function applyHeadlessTableOps(
  pmDoc: JSONContent,
  payload: TableEditPayload,
): HeadlessApplyResult {
  try {
    const state = createHeadlessEditorState(pmDoc);
    const planned = planTableOperations(state, payload);
    if (!planned.ok) return { ok: false, reason: planned.reason };
    return {
      ok: true,
      nextDoc: planned.state.doc.toJSON() as JSONContent,
      affectedBlockIds: [payload.tableId],
    };
  } catch (err) {
    return { ok: false, reason: `ED_HEADLESS_TABLE_OPS_FAILED:${String(err)}` };
  }
}
