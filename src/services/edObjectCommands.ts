/**
 * 对象动作（ED-X-R-06 #6c 的动作层）：在事务上移动/删除/复制对象节点。
 *
 * 只做事务变换，不依赖编辑器实例；浮动条、右键菜单与快捷键共用。
 * 调用方负责派发事务与选中态维护。
 */
import type { Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";

export type ObjectMoveDirection = -1 | 1;

/** 节点在文档中的起始位置（未做边界校验）。 */
export function objectNodeAt(tr: Transaction, pos: number): PMNode | null {
  const node = tr.doc.nodeAt(pos);
  if (!node) return null;
  return node;
}

/** 上移/-1 下移/1；到达文档边界时返回 false。 */
export function moveObject(tr: Transaction, pos: number, direction: ObjectMoveDirection): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  if (direction === -1) {
    const before = tr.doc.resolve(pos).nodeBefore;
    if (!before) return false;
    const target = pos - before.nodeSize;
    tr.delete(pos, pos + node.nodeSize);
    tr.insert(target, node);
    return true;
  }
  const after = tr.doc.resolve(pos + node.nodeSize).nodeAfter;
  if (!after) return false;
  tr.delete(pos, pos + node.nodeSize);
  tr.insert(pos + after.nodeSize, node);
  return true;
}

/** 删除对象。 */
export function deleteObject(tr: Transaction, pos: number): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  tr.delete(pos, pos + node.nodeSize);
  return true;
}

/** 复制对象（紧随其后插入一份）。 */
export function duplicateObject(tr: Transaction, pos: number): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  tr.insert(pos + node.nodeSize, node.copy(node.content));
  return true;
}

/** 更新对象属性（浅合并）；对象不存在时返回 false。 */
export function updateObjectAttrs(
  tr: Transaction,
  pos: number,
  patch: Record<string, unknown>,
): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch });
  return true;
}
