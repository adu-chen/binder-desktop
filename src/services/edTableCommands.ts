/**
 * 表格结构命令（ED-X-R-06 #6e）：整行上移/下移。
 *
 * 拖行与右键行移动共用事务，并保留跨行合并边界。
 */
import type { Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Fragment } from "@tiptap/pm/model";

/** 找到包含当前选区的表格节点与其位置。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-366
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDocAndPos | out=EnclosingTableOrNull | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-367
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDocAndPos | out=CurrentRowIndex | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-510
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=EditorAndRowDirection | out=TableRowMoved | effect=memory | does_not=own_db_truth
 */
export function moveTableRow(tr: Transaction, direction: -1 | 1): boolean {
  const source = currentRowIndex(tr);
  return source !== null && moveTableRowTo(tr, source + direction);
}

/** 移动当前行；只允许在不拆开跨行合并单元格的边界上取出和插入。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-511
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=EditorAndTargetRow | out=TableRowMoved | effect=memory | does_not=own_db_truth
 */
export function moveTableRowTo(tr: Transaction, target: number): boolean {
  const table = enclosingTable(tr);
  const source = currentRowIndex(tr);
  if (!table || source === null || source === target || target < 0 || target >= table.node.childCount) return false;

  const rows: PMNode[] = [];
  const blockedBoundaries = new Set<number>();
  table.node.forEach((row, _offset, rowIndex) => {
    rows.push(row);
    row.forEach(cell => {
      for (let i = 1; i < cell.attrs.rowspan && rowIndex + i < table.node.childCount; i++) {
        blockedBoundaries.add(rowIndex + i);
      }
    });
  });
  const insertBoundary = target > source ? target + 1 : target;
  if ([source, source + 1, insertBoundary].some(boundary => blockedBoundaries.has(boundary))) return false;
  const [row] = rows.splice(source, 1);
  rows.splice(target, 0, row);
  const replacement = table.node.copy(Fragment.fromArray(rows));
  tr.replaceWith(table.pos, table.pos + table.node.nodeSize, replacement);
  return true;
}
