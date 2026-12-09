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
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-428
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndPosition | out=ObjectNodeOrNull | does_not=own_decision
 */
export function objectNodeAt(tr: Transaction, pos: number): PMNode | null {
  const node = tr.doc.nodeAt(pos);
  if (!node) return null;
  return node;
}

/** 上移/-1 下移/1；到达文档边界时返回 false。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-464
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndObjectPosition | out=ObjectMoved | effect=memory | does_not=own_db_truth
 */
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
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-465
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndObjectPosition | out=ObjectDeleted | effect=memory | does_not=own_db_truth
 */
export function deleteObject(tr: Transaction, pos: number): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  tr.delete(pos, pos + node.nodeSize);
  return true;
}

/** 复制对象（紧随其后插入一份）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-466
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndObjectPosition | out=ObjectDuplicated | effect=memory | does_not=own_db_truth
 */
export function duplicateObject(tr: Transaction, pos: number): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  tr.insert(pos + node.nodeSize, node.copy(node.content));
  return true;
}

/** 更新对象属性（浅合并）；对象不存在时返回 false。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-467
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndAttrPatch | out=ObjectAttrsUpdated | effect=memory | does_not=own_db_truth
 */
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

export type ObjectWrapMode =
  | ""
  | "topBottom"
  | "square-left"
  | "square-right"
  | "front"
  | "behind";

/**
 * 统一对象环绕/嵌入模式切换命令（ED-X-R-09 Phase 1）：
 * - 收敛属性互斥：非 front/behind 模式清零浮动偏移；image 清理遗留 display="block"；
 * - 句中图片保护：当图片位于含文字段落内部且切换为 topBottom / square-left / square-right 时，
 *   自动提升为该段落前的独立锚点图片段落，避免撕裂所在句子。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-468
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndWrapMode | out=ObjectWrapModeSet | effect=memory | does_not=own_db_truth
 */
export function setObjectWrapMode(
  tr: Transaction,
  pos: number,
  wrapMode: ObjectWrapMode,
): { ok: boolean; nextPos: number } {
  const node = objectNodeAt(tr, pos);
  if (!node) return { ok: false, nextPos: pos };
  const isOverlay = wrapMode === "front" || wrapMode === "behind";
  const nextAttrs: Record<string, unknown> = {
    ...node.attrs,
    ooxmlWrap: wrapMode || null,
    layoutOffsetX: isOverlay ? (typeof node.attrs.layoutOffsetX === "number" ? node.attrs.layoutOffsetX : 0) : null,
    layoutOffsetY: isOverlay ? (typeof node.attrs.layoutOffsetY === "number" ? node.attrs.layoutOffsetY : 0) : null,
  };
  if (node.type.name === "image") {
    nextAttrs.display = "inline";
  }
  if (node.type.name === "protectedDocxObject") {
    tr.setMeta("allowProtectedMutation", true);
  }

  // 句中图片切为上下型或四周环绕时，自动提升为紧邻其前的独立图片段落
  const needsPromotion =
    node.type.name === "image"
    && (wrapMode === "topBottom" || wrapMode === "square-left" || wrapMode === "square-right");
  if (needsPromotion) {
    const $pos = tr.doc.resolve(pos);
    const parent = $pos.depth > 0 ? $pos.parent : null;
    if (parent && parent.type.name === "paragraph" && parent.childCount > 1) {
      const paraPos = $pos.before($pos.depth);
      const promotedImage = node.type.create(nextAttrs);
      const standalonePara = parent.type.create(null, [promotedImage]);
      tr.delete(pos, pos + node.nodeSize);
      tr.insert(paraPos, standalonePara);
      return { ok: true, nextPos: paraPos + 1 };
    }
  }

  tr.setNodeMarkup(pos, undefined, nextAttrs);
  return { ok: true, nextPos: pos };
}

/** 更新浮动对象（front/behind）的画布相对偏移坐标（px）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-469
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TransactionAndLayoutOffset | out=ObjectOffsetSet | effect=memory | does_not=own_db_truth
 */
export function setObjectLayoutOffset(
  tr: Transaction,
  pos: number,
  offsetX: number,
  offsetY: number,
): boolean {
  const node = objectNodeAt(tr, pos);
  if (!node) return false;
  const clampedX = Math.max(-400, Math.min(680, Math.round(offsetX)));
  const clampedY = Math.max(-600, Math.min(800, Math.round(offsetY)));
  if (node.type.name === "protectedDocxObject") {
    tr.setMeta("allowProtectedMutation", true);
  }
  tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    layoutOffsetX: clampedX,
    layoutOffsetY: clampedY,
  });
  return true;
}
