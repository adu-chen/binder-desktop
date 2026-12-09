import {
  cellToEditText,
  normalizeRawInputToPatch,
  type XlsxCellPatch,
} from "../../services/xlsxService";
import type { GridRange, LayoutIndex } from "../model/LayoutIndex";
import type { SheetDataModel } from "../model/TileCache";

/**
 * M5 · 电子表格数据操作引擎（排序目标解析 / 自动筛选 / 查找替换 / CSV 导出）。
 *
 * 排序已下沉到 Rust 权威会话（`ed.xlsx_sort_range`）：本模块只负责确定排序范围与表头，
 * **不再读取前端 TileCache 生成任何补丁**，从根本上消除「未加载 tile 被当成空值清空」的风险。
 * 其余批量操作仍使用前端缓存，执行前必须通过 `isRangeTilesLoaded` 守卫。
 */

export interface SortTarget {
  range: GridRange;
  hasHeader: boolean;
}

/**
 * WP-2.4b-5 · 全表查找上限（沿用既有实现常量）：最多扫描 5000 行 × 128 列。
 * 前端 Tile 缓存扫描与权威会话分块扫描共用，避免两套口径漂移。
 */
export const FIND_MAX_ROWS = 5000;
export const FIND_MAX_COLS = 128;
/** 权威会话分块读取的默认行块大小（与打印预览 400 行分块一致）。 */
export const FIND_ROW_CHUNK = 400;

/**
 * 解析排序目标：
 * - 多格选区（含 ⌘A 全选）原样作为排序范围，由后端按「磁盘基线 + 未保存增量」排序；
 * - 单格选区沿用「连续数据块 + 表头」自动探测，仅用于确定范围，不再读取/生成任何清除补丁。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-134
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataLayoutAndSelection | out=SortTargetRange | does_not=own_decision
 */
export function resolveSortTarget(
  data: SheetDataModel,
  layout: LayoutIndex,
  selection: GridRange,
  keyCol: number,
): SortTarget {
  let { startRow, endRow, startCol, endCol } = selection;

  if (startRow !== endRow || startCol !== endCol) {
    return { range: { startRow, endRow, startCol, endCol }, hasHeader: false };
  }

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

  // 探测首行是否为表头（首行关键格为文本，次行关键格为数字），表头行不参与排序。
  let hasHeader = false;
  if (endRow > startRow) {
    const topCell = data.getCell(startRow, keyCol);
    const nextCell = data.getCell(startRow + 1, keyCol);
    if (topCell?.value.kind === "text" && nextCell?.value.kind === "number") {
      hasHeader = true;
    }
  }

  return { range: { startRow, endRow, startCol, endCol }, hasHeader };
}

/**
 * 判断矩形范围是否完全落在已加载 tile 内。
 * 供仍依赖前端缓存的批量操作（全部替换 / 删除重复行 / CSV 导出）在执行前阻断，
 * 严禁把未加载区域当成空值处理。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-135
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataRangeAndTileDims | out=TilesLoadedBoolean | does_not=own_decision
 */
export function isRangeTilesLoaded(
  data: SheetDataModel,
  range: GridRange,
  tileRows: number,
  tileCols: number,
): boolean {
  if (tileRows <= 0 || tileCols <= 0) return false;
  const startRow = Math.max(0, range.startRow);
  const startCol = Math.max(0, range.startCol);
  const endRow = Math.max(startRow, range.endRow);
  const endCol = Math.max(startCol, range.endCol);
  const tr0 = Math.floor(startRow / tileRows);
  const tr1 = Math.floor(endRow / tileRows);
  const tc0 = Math.floor(startCol / tileCols);
  const tc1 = Math.floor(endCol / tileCols);
  for (let tr = tr0; tr <= tr1; tr += 1) {
    for (let tc = tc0; tc <= tc1; tc += 1) {
      if (!data.isTileLoaded(tr, tc)) return false;
    }
  }
  return true;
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-136
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndColumnBounds | out=ColumnFilterValueMap | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-137
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndActiveFilters | out=HiddenRowIndexSet | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-138
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndQuery | out=FindCellHitList | does_not=own_decision
 */
export function findMatchingCells(
  data: SheetDataModel,
  maxRow: number,
  maxCol: number,
  query: string,
): Array<{ row: number; col: number }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Array<{ row: number; col: number }> = [];
  const rLim = Math.min(maxRow, FIND_MAX_ROWS);
  const cLim = Math.min(maxCol, FIND_MAX_COLS);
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

/** 权威查找命中的单元格坐标（行列从 0 开始，按行列升序）。 */
export interface FindCellHit {
  row: number;
  col: number;
}

/** 权威会话分块读取回调：返回 `[startRow,endRow] × [startCol,endCol]` 内的非空单元格文本。 */
export type ReadFindRange = (
  startRow: number,
  endRow: number,
  startCol: number,
  endCol: number,
) => Promise<ReadonlyArray<{ row: number; col: number; text: string }>>;

/**
 * WP-2.4b-5 · 全表查找（防跳项）：先按工作表范围分块读取**权威会话**再匹配，
 * 不再依赖前端 TileCache 的加载状态，因此命中数不随滚动/加载进度变化。
 *
 * - 扫描范围沿用既有上限（5000 行 × 128 列），按行分块读取（默认 400 行/块）；
 * - 结果按行优先、列升序稳定排序，并做一次去重防御（分块边界重复返回不产生重复项）；
 * - 任一分块读取失败直接向上抛错，由调用方提示，绝不返回「不完整命中」冒充全表结果。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-139
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AuthoritativeFindOptions | out=FindCellHitList | does_not=own_decision
 */
export async function findMatchingCellsAuthoritative(options: {
  query: string;
  maxRow: number;
  maxCol: number;
  readRange: ReadFindRange;
  rowChunk?: number;
}): Promise<FindCellHit[]> {
  const q = options.query.trim().toLowerCase();
  if (!q) return [];
  const rLim = Math.min(Math.max(0, options.maxRow), FIND_MAX_ROWS);
  const cLim = Math.min(Math.max(0, options.maxCol), FIND_MAX_COLS);
  const rowChunk = Math.max(1, options.rowChunk ?? FIND_ROW_CHUNK);
  const hits: FindCellHit[] = [];
  for (let startRow = 0; startRow < rLim; startRow += rowChunk) {
    const endRow = Math.min(rLim - 1, startRow + rowChunk - 1);
    const cells = await options.readRange(startRow, endRow, 0, cLim - 1);
    for (const cell of cells) {
      if (cell.row < startRow || cell.row > endRow) continue;
      if (cell.col < 0 || cell.col >= cLim) continue;
      const text = cell.text.trim();
      if (!text || !text.toLowerCase().includes(q)) continue;
      hits.push({ row: cell.row, col: cell.col });
    }
  }
  hits.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));
  return hits.filter(
    (hit, index) =>
      index === 0 || hit.row !== hits[index - 1]!.row || hit.col !== hits[index - 1]!.col,
  );
}

/** 生成「全部替换」原子补丁批次（大小写不敏感子串替换，支持一步 ⌘Z 撤销）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-140
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndReplacePlan | out=CellPatchList | does_not=own_decision
 */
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

/** WP-2.5B · 行是否命中当前筛选条件：任一筛选列的值不在允许集合内即视为被隐藏。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-141
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RowTextAccessorAndFilters | out=RowMatchBoolean | does_not=own_decision
 */
export function rowMatchesFilters(
  getText: (col: number) => string,
  filters: ReadonlyMap<number, ReadonlySet<string>>,
): boolean {
  for (const [col, allowed] of filters.entries()) {
    if (!allowed.has(getText(col))) return false;
  }
  return true;
}

/**
 * WP-2.5B · 二维**格式化文本**矩阵 → RFC-4180 CSV（带 UTF-8 BOM）。
 * 与 `serializeSheetToCsv` 同一转义/去尾空列口径，供「导出筛选结果」按权威会话矩阵导出。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-142
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CellMatrixAndHiddenRows | out=CsvText | does_not=own_decision
 */
export function serializeMatrixToCsv(
  matrix: ReadonlyArray<ReadonlyArray<string>>,
  hiddenRows?: ReadonlySet<number>,
): string {
  const lines: string[] = [];
  matrix.forEach((row, r) => {
    if (hiddenRows?.has(r)) return;
    const cols: string[] = [];
    let rowHasValue = false;
    for (const raw of row) {
      if (raw !== "") rowHasValue = true;
      if (raw.includes(",") || raw.includes('"') || raw.includes("\n") || raw.includes("\r")) {
        cols.push(`"${raw.replace(/"/g, '""')}"`);
      } else {
        cols.push(raw);
      }
    }
    if (!rowHasValue) return;
    while (cols.length > 0 && cols[cols.length - 1] === "") cols.pop();
    lines.push(cols.join(","));
  });
  return `\uFEFF${lines.join("\r\n")}`;
}

/**
 * WP-2.5C · 二维**展示值**矩阵 → Markdown 表格（转义 `|`、折叠换行、首行后补分隔行）。
 * `hiddenRows` 中的行（筛选隐藏行）整行跳过。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-143
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CellMatrixAndHiddenRows | out=MarkdownTableText | does_not=own_decision
 */
export function serializeMatrixToMarkdown(
  matrix: ReadonlyArray<ReadonlyArray<string>>,
  hiddenRows?: ReadonlySet<number>,
): string {
  const visible = matrix.filter((_, row) => !hiddenRows?.has(row));
  if (visible.length === 0) return "";
  const lines: string[] = [];
  visible.forEach((row, index) => {
    const cells = row.map((value) =>
      value.replace(/\|/g, "\\|").replace(/\r?\n/g, " "),
    );
    lines.push(`| ${cells.join(" | ")} |`);
    if (index === 0) {
      lines.push(`| ${row.map(() => "---").join(" | ")} |`);
    }
  });
  return lines.join("\n");
}

export interface TotalRowPlanInput {
  sheetId: string;
  /** 汇总行写入的 0-based 行号（数据末行 + 1）。 */
  targetRow: number;
  startCol: number;
  endCol: number;
  /** 数据区首行（不含表头）与末行（0-based，含）。 */
  dataStartRow: number;
  lastDataRow: number;
  /** 需要写 `=SUBTOTAL(9,…)` 的数值列（0-based）。 */
  numericCols: readonly number[];
  colLetter: (col: number) => string;
}

/**
 * WP-2.5B · 构建「插入汇总行」补丁：首列写「合计」标签，其余数值列写
 * `=SUBTOTAL(9,列首:列末)`（9 = SUM，筛选后只汇总可见行），整批一次事务提交。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-144
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TotalRowPlanInput | out=CellPatchList | does_not=own_decision
 */
export function buildTotalRowPatches(input: TotalRowPlanInput): XlsxCellPatch[] {
  const patches: XlsxCellPatch[] = [
    normalizeRawInputToPatch(input.sheetId, input.targetRow, input.startCol, "合计"),
  ];
  for (const col of input.numericCols) {
    if (col === input.startCol) continue;
    const letter = input.colLetter(col);
    const ref = `${letter}${input.dataStartRow + 1}:${letter}${input.lastDataRow + 1}`;
    patches.push(
      normalizeRawInputToPatch(input.sheetId, input.targetRow, col, `=SUBTOTAL(9,${ref})`),
    );
  }
  return patches;
}

/** 将工作表当前有效区域序列化为 RFC-4180 标准 CSV 字符串（带 UTF-8 BOM，Excel 双击打开无乱码）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-145
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndBounds | out=CsvText | does_not=own_decision
 */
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
