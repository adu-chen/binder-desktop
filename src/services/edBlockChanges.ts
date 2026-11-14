/**
 * S10-2：从编辑器文档回算块模型，与打开时的基线比较，生成块级变更集。
 *
 * 本切片只做**诊断**：变更集只记录、不应用；保存链仍走 HTML。
 * 比较键是 `blockId`（会话内稳定），顺序变化记为 move。
 */
import type { Node as PMNode } from "@tiptap/pm/model";

export type BlockChange =
  | { op: "update"; blockId: string; order: number }
  | { op: "insert"; blockId: string; order: number }
  | { op: "delete"; blockId: string; order: number }
  | { op: "move"; blockId: string; from: number; to: number };

export interface EditorBlock {
  blockId: string;
  docxIndex: string | null;
  type: string;
  /** 纯文本，用于诊断与快速比对。 */
  text: string;
  /** 类型 + 文本 + 归一化属性的稳定指纹。 */
  digest: string;
  order: number;
}

/** 参与块级比较的节点类型；容器（列表/表格）展开为子块。 */
const TEXT_BLOCK_TYPES = new Set(["paragraph", "heading", "blockquote", "codeBlock", "listItem"]);
const OPAQUE_BLOCK_TYPES = new Set([
  "table", "coverPage", "tocBlock", "protectedDocxObject",
]);
const LIST_CONTAINERS = new Set(["orderedList", "bulletList"]);

/** 比较时忽略的属性：会话级身份与纯呈现信息。 */
const IGNORED_ATTRS = new Set(["blockId"]);

function hashText(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function stableAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(attrs).sort()) {
    if (IGNORED_ATTRS.has(key)) continue;
    const value = attrs[key];
    if (value === null || value === undefined || value === "") continue;
    out[key] = value;
  }
  return out;
}

/** 把文档展开成有序块序列：列表容器透明，块节点各占一条。 */
export function normalizeEditorBlocks(doc: PMNode): EditorBlock[] {
  const blocks: EditorBlock[] = [];
  const visit = (node: PMNode) => {
    const name = node.type.name;
    if (LIST_CONTAINERS.has(name)) {
      node.forEach((child) => visit(child));
      return;
    }
    if (TEXT_BLOCK_TYPES.has(name) || OPAQUE_BLOCK_TYPES.has(name)) {
      const blockId = String(node.attrs.blockId ?? "");
      if (!blockId) return;
      const text = node.textContent;
      const payload = JSON.stringify({
        type: name,
        text,
        attrs: stableAttrs(node.attrs as Record<string, unknown>),
      });
      blocks.push({
        blockId,
        docxIndex: node.attrs.docxIndex ? String(node.attrs.docxIndex) : null,
        type: name,
        text,
        digest: hashText(payload),
        order: blocks.length,
      });
      return;
    }
    node.forEach((child) => visit(child));
  };
  doc.forEach((child) => visit(child));
  return blocks;
}

/** 比较基线与当前块序列，返回块级变更集。 */
export function diffBlocks(baseline: EditorBlock[], current: EditorBlock[]): BlockChange[] {
  const changes: BlockChange[] = [];
  const baselineById = new Map(baseline.map((block) => [block.blockId, block]));
  const currentIds = new Set(current.map((block) => block.blockId));

  for (const block of current) {
    const before = baselineById.get(block.blockId);
    if (!before) {
      changes.push({ op: "insert", blockId: block.blockId, order: block.order });
      continue;
    }
    if (before.digest !== block.digest) {
      changes.push({ op: "update", blockId: block.blockId, order: block.order });
    }
    if (before.order !== block.order) {
      changes.push({ op: "move", blockId: block.blockId, from: before.order, to: block.order });
    }
  }
  for (const block of baseline) {
    if (!currentIds.has(block.blockId)) {
      changes.push({ op: "delete", blockId: block.blockId, order: block.order });
    }
  }
  return changes;
}

const baselines = new Map<string, EditorBlock[]>();

export function captureEditorBaseline(relPath: string, doc: PMNode): EditorBlock[] {
  const blocks = normalizeEditorBlocks(doc);
  baselines.set(relPath, blocks);
  return blocks;
}

export function clearEditorBaseline(relPath: string): void {
  baselines.delete(relPath);
}

export function getEditorBaseline(relPath: string): EditorBlock[] | null {
  return baselines.get(relPath) ?? null;
}

export interface BlockChangeReport {
  relPath: string;
  baseline: number;
  current: number;
  changes: BlockChange[];
}

/** 诊断：当前文档相对打开基线的块级变更。 */
export function reportBlockChanges(relPath: string, doc: PMNode): BlockChangeReport {
  const baseline = baselines.get(relPath) ?? [];
  const current = normalizeEditorBlocks(doc);
  return {
    relPath,
    baseline: baseline.length,
    current: current.length,
    changes: diffBlocks(baseline, current),
  };
}

try {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__bdocxBlockChanges = (doc: PMNode, relPath = "active") => reportBlockChanges(relPath, doc);
} catch {
  // 受限宿主忽略。
}
