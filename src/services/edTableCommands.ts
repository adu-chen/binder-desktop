/**
 * 表格结构命令（ED-X-R-06 #6e）：整行上移/下移。
 *
 * 拖拽换行需要手柄与命中测试；先以"命令 + 菜单"提供同等能力，后续可复用同一事务逻辑接拖拽。
 */
import type { Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Fragment } from "@tiptap/pm/model";

/** 找到包含当前选区的表格节点与其位置。 */
export function enclosingTable(
  tr: Transaction,
): { pos: number; node: PMNode } | null {
  const { $from } = tr.selection;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "table") return { pos: $from.before(depth), node };
  }
  return null;
}

/** 当前选区所在行的索引（相对表格）。 */
export function currentRowIndex(tr: Transaction): number | null {
  const table = enclosingTable(tr);
  if (!table) return null;
  const { $from } = tr.selection;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    if ($from.node(depth) === table.node) return $from.index(depth);
  }
  return null;
}

/** 整行上移/-1 或下移/1；越界返回 false。 */
export function moveTableRow(tr: Transaction, direction: -1 | 1): boolean {
  const table = enclosingTable(tr);
  if (!table) return false;
  const index = currentRowIndex(tr);
  if (index === null) return false;
  const target = index + direction;
  if (target < 0 || target >= table.node.childCount) return false;

  const rows: PMNode[] = [];
  table.node.forEach((row) => rows.push(row));
  const swapped = [...rows];
  [swapped[index], swapped[target]] = [swapped[target], swapped[index]];
  const replacement = table.node.type.create(table.node.attrs, Fragment.fromArray(swapped));
  tr.replaceWith(table.pos, table.pos + table.node.nodeSize, replacement);
  return true;
}
