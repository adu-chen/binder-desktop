import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";

export type TableBorderStyleValue = "grid" | "horizontal" | "none";

export interface ActiveTableLocation {
  tablePos: number;
  tableNode: PMNode;
  map: TableMap;
  row: number;
  col: number;
  cellPos: number | null;
}

/** 定位当前选区所在的表格、逻辑行列与活动单元格位置。 */
export function findActiveTableLocation(editor: Editor | null): ActiveTableLocation | null {
  if (!editor || editor.isDestroyed || !editor.state?.selection) return null;
  const { doc, selection } = editor.state;
  let tablePos: number | null = null;
  let cellPos: number | null = null;

  if (selection instanceof NodeSelection && selection.node.type.name === "table") {
    tablePos = selection.from;
  } else {
    const $from = selection.$from;
    for (let d = $from.depth; d > 0; d -= 1) {
      const node = $from.node(d);
      if (cellPos === null && (node.type.name === "tableCell" || node.type.name === "tableHeader")) {
        cellPos = $from.before(d);
      }
      if (node.type.name === "table") {
        tablePos = $from.before(d);
        break;
      }
    }
  }

  if (tablePos === null) return null;
  const tableNode = doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== "table") return null;

  const map = TableMap.get(tableNode);
  if (map.width === 0 || map.height === 0) return null;

  let row = 0;
  let col = 0;
  if (cellPos !== null) {
    try {
      const rect = map.findCell(cellPos - (tablePos + 1));
      row = rect.top;
      col = rect.left;
    } catch {
      row = 0;
      col = 0;
    }
  }

  return { tablePos, tableNode, map, row, col, cellPos };
}

/** 选中整张表格。 */
export function selectWholeTable(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || loc.map.map.length === 0) return false;
  const firstCell = loc.tablePos + 1 + loc.map.map[0];
  const lastCell = loc.tablePos + 1 + loc.map.map[loc.map.map.length - 1];
  const sel = CellSelection.create(editor.state.doc, firstCell, lastCell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
  return true;
}

/** 选中光标所在的整行。 */
export function selectTableRow(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, map, row } = loc;
  const rowStart = row * map.width;
  const firstCell = tablePos + 1 + map.map[rowStart];
  const lastCell = tablePos + 1 + map.map[rowStart + map.width - 1];
  const sel = CellSelection.create(editor.state.doc, firstCell, lastCell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
  return true;
}

/** 选中光标所在的整列。 */
export function selectTableColumn(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, map, col } = loc;
  const topCell = tablePos + 1 + map.map[col];
  const bottomCell = tablePos + 1 + map.map[(map.height - 1) * map.width + col];
  const sel = CellSelection.create(editor.state.doc, topCell, bottomCell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
  return true;
}

/** 在当前行下方复制整行（若当前为表头行，复制出的新行自动转为普通数据单元格）。 */
export function duplicateCurrentTableRow(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode, row } = loc;
  if (row < 0 || row >= tableNode.childCount) return false;

  const { schema } = editor.state;
  const tableCellType = schema.nodes.tableCell;
  const tableRowType = schema.nodes.tableRow;
  if (!tableCellType || !tableRowType) return false;

  let rowOffset = 0;
  for (let i = 0; i < row; i += 1) {
    rowOffset += tableNode.child(i).nodeSize;
  }
  const sourceRow = tableNode.child(row);
  const insertPos = tablePos + 1 + rowOffset + sourceRow.nodeSize;

  const clonedCells: PMNode[] = [];
  sourceRow.forEach((cell) => {
    const nextType = cell.type.name === "tableHeader" ? tableCellType : cell.type;
    clonedCells.push(nextType.create({ ...cell.attrs, rowspan: 1 }, cell.content, cell.marks));
  });
  const clonedRow = tableRowType.create(
    { ...sourceRow.attrs, repeatHeader: null },
    clonedCells,
    sourceRow.marks,
  );

  const tr = editor.state.tr.insert(insertPos, clonedRow);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 2)));
  } catch {
    // 保留默认选区
  }
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

/** 读取当前逻辑列的显式列宽（px），未设置返回 null。 */
export function readActiveColumnWidth(editor: Editor): number | null {
  const loc = findActiveTableLocation(editor);
  if (!loc) return null;
  const { tableNode, map, row, col } = loc;
  const offset = map.map[row * map.width + col];
  const cell = tableNode.nodeAt(offset);
  if (!cell || !Array.isArray(cell.attrs.colwidth)) return null;
  const startCol = map.colCount(offset);
  const w = cell.attrs.colwidth[col - startCol];
  return typeof w === "number" && w > 0 ? Math.round(w) : null;
}

/** 精确设置当前逻辑列宽度（40–1000 px），同步更新该列所有单元格的 colwidth。 */
export function setActiveColumnWidth(editor: Editor, widthPx: number): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || !Number.isFinite(widthPx)) return false;
  const clamped = Math.max(40, Math.min(1000, Math.round(widthPx)));
  const { tablePos, tableNode, map, col } = loc;
  const tr = editor.state.tr;
  const seen = new Set<number>();

  for (let r = 0; r < map.height; r += 1) {
    const offset = map.map[r * map.width + col];
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell) continue;
    const colspan = Math.max(1, Number(cell.attrs.colspan ?? 1));
    const startCol = map.colCount(offset);
    const rel = col - startCol;
    if (rel < 0 || rel >= colspan) continue;
    const widths = Array.isArray(cell.attrs.colwidth)
      ? [...cell.attrs.colwidth]
      : Array(colspan).fill(0);
    widths[rel] = clamped;
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, { ...cell.attrs, colwidth: widths });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 清空整表固定列宽，恢复自动适应内容宽度。 */
export function resetTableColumnWidths(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode, map } = loc;
  const tr = editor.state.tr;
  const seen = new Set<number>();

  for (const offset of map.map) {
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell || cell.attrs.colwidth == null) continue;
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, { ...cell.attrs, colwidth: null });
  }

  if (tableNode.attrs.ooxmlColWidthsTwips != null) {
    tr.setNodeMarkup(tablePos, undefined, { ...tableNode.attrs, ooxmlColWidthsTwips: null });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 均分表格各列宽度。 */
export function distributeTableColumns(editor: Editor, totalWidth = 600): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || loc.map.width <= 0) return false;
  const { tablePos, tableNode, map } = loc;
  const equalWidth = Math.max(48, Math.round(totalWidth / map.width));
  const tr = editor.state.tr;
  const seen = new Set<number>();

  for (const offset of map.map) {
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell) continue;
    const colspan = Math.max(1, Number(cell.attrs.colspan ?? 1));
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, {
      ...cell.attrs,
      colwidth: Array.from({ length: colspan }, () => equalWidth),
    });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 应用表格边框预设（写入真实 borderStyle 并清除冲突的 ooxmlBorders，保证所见即所得与 DOCX 往返）。 */
export function applyTableBorderStyle(editor: Editor, borderStyle: TableBorderStyleValue): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode } = loc;
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(tablePos, undefined, {
      ...tableNode.attrs,
      borderStyle,
      ooxmlBorders: null,
    }),
  );
  return true;
}

/** 判断表格数据行当前是否启用隔行斑马纹。 */
export function hasTableBandedRows(tableNode: PMNode | null): boolean {
  if (!tableNode || tableNode.type.name !== "table" || tableNode.childCount < 2) return false;
  let oddHasBg = false;
  let evenNoBg = true;
  for (let r = 1; r < tableNode.childCount; r += 1) {
    const firstCell = tableNode.child(r).firstChild;
    const bg = typeof firstCell?.attrs?.backgroundColor === "string" && firstCell.attrs.backgroundColor.trim() !== "";
    if (r % 2 === 1 && bg) oddHasBg = true;
    if (r % 2 === 0 && bg) evenNoBg = false;
  }
  return oddHasBg && evenNoBg;
}

/** 切换表格数据行隔行斑马纹（保留首行表头底纹不变）。 */
export function toggleTableBandedRows(editor: Editor, bandColor = "#F8FAFC"): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || loc.tableNode.childCount < 2) return false;
  const { tablePos, tableNode } = loc;
  const currentlyBanded = hasTableBandedRows(tableNode);
  const tr = editor.state.tr;

  let rowOffset = 0;
  for (let r = 0; r < tableNode.childCount; r += 1) {
    const rowNode = tableNode.child(r);
    if (r >= 1) {
      const targetBg = currentlyBanded ? null : r % 2 === 1 ? bandColor : null;
      let cellOffset = 0;
      rowNode.forEach((cell) => {
        if (cell.type.name === "tableCell" || cell.type.name === "tableHeader") {
          tr.setNodeMarkup(tablePos + 1 + rowOffset + 1 + cellOffset, undefined, {
            ...cell.attrs,
            backgroundColor: targetBg,
          });
        }
        cellOffset += cell.nodeSize;
      });
    }
    rowOffset += rowNode.nodeSize;
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

function isHeaderRowNode(rowNode: PMNode): boolean {
  if (rowNode.attrs?.repeatHeader === true) return true;
  let hasHeaderCell = false;
  rowNode.forEach((cell) => {
    if (cell.type.name === "tableHeader") hasHeaderCell = true;
  });
  return hasHeaderCell;
}

/** 检查当前表格是否支持按列排序（存在跨行合并 rowspan > 1 或数据行不足 2 行时拒绝）。 */
export function canSortActiveTable(editor: Editor | null): { ok: boolean; reason?: string } {
  const loc = findActiveTableLocation(editor);
  if (!loc) return { ok: false, reason: "未选中表格" };
  const { tableNode } = loc;
  const headerCount = tableNode.childCount > 0 && isHeaderRowNode(tableNode.child(0)) ? 1 : 0;
  const dataRowCount = tableNode.childCount - headerCount;
  if (dataRowCount < 2) return { ok: false, reason: "数据行不足 2 行" };

  for (let r = headerCount; r < tableNode.childCount; r += 1) {
    let hasRowspan = false;
    tableNode.child(r).forEach((cell) => {
      if (Number(cell.attrs?.rowspan ?? 1) > 1) hasRowspan = true;
    });
    if (hasRowspan) return { ok: false, reason: "含跨行合并单元格，暂不支持排序" };
  }
  return { ok: true };
}

function parseSortableNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/[,，\s¥$€%]/g, "");
  if (!cleaned || !/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function rowCellTextAtColumn(rowNode: PMNode, targetCol: number): string {
  let cursor = 0;
  for (let i = 0; i < rowNode.childCount; i += 1) {
    const cell = rowNode.child(i);
    const span = Math.max(1, Number(cell.attrs?.colspan ?? 1));
    if (targetCol >= cursor && targetCol < cursor + span) {
      return cell.textContent.trim();
    }
    cursor += span;
  }
  return "";
}

/** 按当前光标所在列对数据行进行升序/降序排序（自动跳过首行表头，支持数字与中文自然序）。 */
export function sortTableByActiveColumn(editor: Editor, direction: "asc" | "desc"): boolean {
  const check = canSortActiveTable(editor);
  if (!check.ok) return false;
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;

  const { tablePos, tableNode, col } = loc;
  const headerCount = tableNode.childCount > 0 && isHeaderRowNode(tableNode.child(0)) ? 1 : 0;
  const fixedRows: PMNode[] = [];
  const dataRows: Array<{ node: PMNode; key: string; index: number }> = [];

  for (let r = 0; r < tableNode.childCount; r += 1) {
    const rowNode = tableNode.child(r);
    if (r < headerCount) {
      fixedRows.push(rowNode);
    } else {
      dataRows.push({ node: rowNode, key: rowCellTextAtColumn(rowNode, col), index: r });
    }
  }

  const mult = direction === "asc" ? 1 : -1;
  dataRows.sort((a, b) => {
    const na = parseSortableNumber(a.key);
    const nb = parseSortableNumber(b.key);
    if (na !== null && nb !== null && na !== nb) return (na - nb) * mult;
    const cmp = a.key.localeCompare(b.key, "zh-CN", { numeric: true, sensitivity: "base" });
    return cmp !== 0 ? cmp * mult : a.index - b.index;
  });

  const nextTable = tableNode.type.create(
    tableNode.attrs,
    [...fixedRows, ...dataRows.map((entry) => entry.node)],
    tableNode.marks,
  );
  const tr = editor.state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(tablePos + 2)));
  } catch {
    // 保留默认选区
  }
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}
