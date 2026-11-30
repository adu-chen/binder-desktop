import {
  cellToEditText,
  normalizeRawInputToPatch,
  type XlsxCell,
  type XlsxCellPatch,
} from "../../services/xlsxService";
import type { GridRange, LayoutIndex } from "../model/LayoutIndex";
import type { SheetDataModel } from "../model/TileCache";

/**
 * M5 · 电子表格数据操作引擎（排序 / 自动筛选 / 查找替换 / CSV 导出）。
 * 所有写操作均生成单一原子 `XlsxCellPatch[]` 批次，经 Rust `ed.xlsx_commit_tx` 提交并支持一步 `⌘Z` 撤销。
 */

function compareCells(a: XlsxCell | undefined, b: XlsxCell | undefined, ascending: boolean): number {
  const aEmpty = !a || a.value.kind === "empty";
  const bEmpty = !b || b.value.kind === "empty";
  // 空单元格在升序和降序时始终排在末尾（Excel 标准行为）
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let cmp = 0;
  if (a.value.kind === "number" && b.value.kind === "number") {
    cmp = a.value.value - b.value.value;
  } else {
    const ta = cellToEditText(a);
    const tb = cellToEditText(b);
    cmp = ta.localeCompare(tb, "zh-CN", { numeric: true, sensitivity: "base" });
  }
  return ascending ? cmp : -cmp;
}

/**
 * 对目标选区（或当前单元格所在的连续数据表）按 `keyCol` 执行升序/降序排序。
 * 若首行为表头（文本为主而次行含数值），自动保留首行表头不动。
 */
export function buildSortRangePatches(
  sheetId: string,
  data: SheetDataModel,
  layout: LayoutIndex,
  selection: GridRange,
  keyCol: number,
  ascending: boolean,
): { patches: XlsxCellPatch[]; sortedRange: GridRange } {
  let { startRow, endRow, startCol, endCol } = selection;

  // 若仅选中单格，自动探测所在连续数据块
  if (startRow === endRow && startCol === endCol) {
    let r0 = startRow;
    let r1 = startRow;
    let c0 = startCol;
    let c1 = startCol;
    while (r0 > 0 && hasAnyDataInRow(data, r0 - 1, Math.max(0, c0 - 1), Math.min(layout.colCount - 1, c1 + 10))) {
      r0 -= 1;
    }
    while (
      r1 + 1 < layout.rowCount &&
      hasAnyDataInRow(data, r1 + 1, Math.max(0, c0 - 1), Math.min(layout.colCount - 1, c1 + 10))
    ) {
      r1 += 1;
    }
    while (c0 > 0 && hasAnyDataInCol(data, c0 - 1, r0, r1)) c0 -= 1;
    while (c1 + 1 < layout.colCount && hasAnyDataInCol(data, c1 + 1, r0, r1)) c1 += 1;
    startRow = r0;
    endRow = r1;
    startCol = c0;
    endCol = c1;

    // 探测首行是否为表头（首行关键格为文本，次行关键格为数字）
    if (endRow > startRow) {
      const topCell = data.getCell(startRow, keyCol);
      const nextCell = data.getCell(startRow + 1, keyCol);
      if (topCell?.value.kind === "text" && nextCell?.value.kind === "number") {
        startRow += 1;
      }
    }
  }

  if (endRow <= startRow) {
    return { patches: [], sortedRange: { startRow, endRow, startCol, endCol } };
  }

  const rowIndices: number[] = [];
  for (let r = startRow; r <= endRow; r += 1) rowIndices.push(r);

  const sortedIndices = [...rowIndices].sort((ra, rb) =>
    compareCells(data.getCell(ra, keyCol), data.getCell(rb, keyCol), ascending),
  );

  // 快照原行数据再写入目标行
  const patches: XlsxCellPatch[] = [];
  for (let i = 0; i < rowIndices.length; i += 1) {
    const destRow = rowIndices[i]!;
    const srcRow = sortedIndices[i]!;
    if (destRow === srcRow) continue;
    for (let c = startCol; c <= endCol; c += 1) {
      if (data.isMergeCoveredNonAnchor(destRow, c)) continue;
      const srcCell = data.getCell(srcRow, c);
      if (!srcCell || (srcCell.value.kind === "empty" && !srcCell.formula)) {
        patches.push({ sheetId, row: destRow, col: c, op: "clear" });
      } else if (srcCell.formula) {
        patches.push({
          sheetId,
          row: destRow,
          col: c,
          op: "set_formula",
          formula: srcCell.formula.startsWith("=") ? srcCell.formula : `=${srcCell.formula}`,
        });
      } else {
        patches.push({ sheetId, row: destRow, col: c, op: "set_value", value: srcCell.value });
      }
      if (srcCell?.styleIndex !== undefined) {
        patches.push({ sheetId, row: destRow, col: c, op: "set_style", styleIndex: srcCell.styleIndex });
      }
    }
  }
  return { patches, sortedRange: { startRow, endRow, startCol, endCol } };
}

function hasAnyDataInRow(data: SheetDataModel, row: number, c0: number, c1: number): boolean {
  for (let c = c0; c <= c1; c += 1) {
    const cell = data.getCell(row, c);
    if (cell && (cell.value.kind !== "empty" || cell.formula)) return true;
  }
  return false;
}

function hasAnyDataInCol(data: SheetDataModel, col: number, r0: number, r1: number): boolean {
  for (let r = r0; r <= r1; r += 1) {
    const cell = data.getCell(r, col);
    if (cell && (cell.value.kind !== "empty" || cell.formula)) return true;
  }
  return false;
}

export interface FilterValueOption {
  value: string;
  label: string;
  count: number;
}

/** 收集某列在筛选表头之下的去重值与出现次数，供 `FilterPopover` 呈现。 */
export function collectColumnFilterValues(
  data: SheetDataModel,
  maxRow: number,
  headerRow: number,
  col: number,
): FilterValueOption[] {
  const counts = new Map<string, number>();
  const scanEnd = Math.min(maxRow, headerRow + 5000);
  for (let r = headerRow + 1; r <= scanEnd; r += 1) {
    const cell = data.getCell(r, col);
    const val = cell ? cellToEditText(cell) : "";
    counts.set(val, (counts.get(val) ?? 0) + 1);
  }
  const out: FilterValueOption[] = [];
  for (const [value, count] of counts.entries()) {
    out.push({ value, label: value === "" ? "(空白)" : value, count });
  }
  out.sort((a, b) => {
    if (a.value === "") return 1;
    if (b.value === "") return -1;
    return a.value.localeCompare(b.value, "zh-CN", { numeric: true });
  });
  return out;
}

/** 根据各列已选中的允许值集合，计算需要隐藏的数据行号集合。 */
export function computeHiddenRowsForFilters(
  data: SheetDataModel,
  maxRow: number,
  headerRow: number,
  activeFilters: ReadonlyMap<number, ReadonlySet<string>>,
): Set<number> {
  const hidden = new Set<number>();
  if (activeFilters.size === 0) return hidden;
  const scanEnd = Math.min(maxRow, headerRow + 5000);
  for (let r = headerRow + 1; r <= scanEnd; r += 1) {
    for (const [col, allowed] of activeFilters.entries()) {
      const val = cellToEditText(data.getCell(r, col));
      if (!allowed.has(val)) {
        hidden.add(r);
        break;
      }
    }
  }
  return hidden;
}

/** 在当前工作表中查找所有匹配的单元格坐标。 */
export function findMatchingCells(
  data: SheetDataModel,
  maxRow: number,
  maxCol: number,
  query: string,
): Array<{ row: number; col: number }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Array<{ row: number; col: number }> = [];
  const rLim = Math.min(maxRow, 5000);
  const cLim = Math.min(maxCol, 128);
  for (let r = 0; r < rLim; r += 1) {
    for (let c = 0; c < cLim; c += 1) {
      const txt = cellToEditText(data.getCell(r, c));
      if (txt && txt.toLowerCase().includes(q)) {
        hits.push({ row: r, col: c });
      }
    }
  }
  return hits;
}

/** 生成「全部替换」原子补丁批次（大小写不敏感子串替换，支持一步 ⌘Z 撤销）。 */
export function buildReplaceAllPatches(
  sheetId: string,
  data: SheetDataModel,
  maxRow: number,
  maxCol: number,
  query: string,
  replacement: string,
): XlsxCellPatch[] {
  const hits = findMatchingCells(data, maxRow, maxCol, query);
  if (hits.length === 0) return [];
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(escaped, "gi");
  const patches: XlsxCellPatch[] = [];
  for (const { row, col } of hits) {
    if (data.isMergeCoveredNonAnchor(row, col)) continue;
    const oldTxt = cellToEditText(data.getCell(row, col));
    const nextTxt = oldTxt.replace(re, replacement);
    if (nextTxt !== oldTxt) {
      patches.push(normalizeRawInputToPatch(sheetId, row, col, nextTxt));
    }
  }
  return patches;
}

/** 将工作表当前有效区域序列化为 RFC-4180 标准 CSV 字符串（带 UTF-8 BOM，Excel 双击打开无乱码）。 */
export function serializeSheetToCsv(
  data: SheetDataModel,
  rowCount: number,
  colCount: number,
  hiddenRows?: ReadonlySet<number>,
): string {
  const lines: string[] = [];
  const maxR = Math.min(rowCount, 10_000);
  const maxC = Math.min(colCount, 128);
  for (let r = 0; r < maxR; r += 1) {
    if (hiddenRows?.has(r)) continue;
    const cols: string[] = [];
    let rowHasValue = false;
    for (let c = 0; c < maxC; c += 1) {
      const raw = cellToEditText(data.getCell(r, c));
      if (raw !== "") rowHasValue = true;
      if (raw.includes(",") || raw.includes('"') || raw.includes("\n") || raw.includes("\r")) {
        cols.push(`"${raw.replace(/"/g, '""')}"`);
      } else {
        cols.push(raw);
      }
    }
    if (rowHasValue) {
      while (cols.length > 0 && cols[cols.length - 1] === "") cols.pop();
      lines.push(cols.join(","));
    }
  }
  return `\uFEFF${lines.join("\r\n")}`;
}
