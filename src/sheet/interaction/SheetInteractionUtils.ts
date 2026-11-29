import {
  cellToEditText,
  colIndexToLetters0,
  formatA1Address,
  normalizeRawInputToPatch,
  type XlsxCellPatch,
} from "../../services/xlsxService";
import type { GridRange } from "../model/LayoutIndex";
import type { SheetDataModel } from "../model/TileCache";

/**
 * M4 · 选区地址解析、智能填充柄推演、自动求和与剪贴板 TSV 编解码工具集。
 */

export function parseA1Address(raw: string): { row: number; col: number } | null {
  const m = raw.trim().toUpperCase().match(/^([A-Z]{1,3})(\d{1,7})$/);
  if (!m) return null;
  const letters = m[1]!;
  const rowNum = Number(m[2]!);
  if (!Number.isInteger(rowNum) || rowNum < 1) return null;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { row: rowNum - 1, col: col - 1 };
}

export function formatSelectionLabel(
  activeRow: number,
  activeCol: number,
  primary: GridRange | undefined,
): string {
  if (!primary || (primary.startRow === primary.endRow && primary.startCol === primary.endCol)) {
    return formatA1Address(activeRow, activeCol);
  }
  return `${formatA1Address(primary.startRow, primary.startCol)}:${formatA1Address(primary.endRow, primary.endCol)}`;
}

/** 移动公式中的相对单元格引用（尊重 $A$1 绝对锁标），供填充柄拖拽公式时使用。 */
export function shiftFormulaReferences(formula: string, dRow: number, dCol: number): string {
  return formula.replace(/(\$?)([A-Z]{1,3})(\$?)(\d{1,7})/g, (full, colLock, colStr, rowLock, rowStr) => {
    let col = 0;
    for (let i = 0; i < colStr.length; i += 1) {
      col = col * 26 + (colStr.charCodeAt(i) - 64);
    }
    const row = Number(rowStr);
    const nextCol = colLock ? col - 1 : Math.max(0, col - 1 + dCol);
    const nextRow = rowLock ? row - 1 : Math.max(0, row - 1 + dRow);
    if (!Number.isFinite(nextRow) || !Number.isFinite(nextCol)) return full;
    return `${colLock}${colIndexToLetters0(nextCol)}${rowLock}${nextRow + 1}`;
  });
}

/**
 * 智能填充柄（Fill Handle）补丁生成：
 * - 若源序列为等差数值（≥2 个数字），按公差线性延续；
 * - 若源格为公式，按行列偏移自动重写相对引用；
 * - 否则循环复制源区域值。
 */
export function buildFillHandlePatches(
  sheetId: string,
  data: SheetDataModel,
  source: GridRange,
  target: GridRange,
): XlsxCellPatch[] {
  const patches: XlsxCellPatch[] = [];
  const srcRows = source.endRow - source.startRow + 1;
  const srcCols = source.endCol - source.startCol + 1;

  const isVertical =
    target.startCol === source.startCol &&
    target.endCol === source.endCol &&
    (target.endRow > source.endRow || target.startRow < source.startRow);

  if (isVertical) {
    for (let c = source.startCol; c <= source.endCol; c += 1) {
      // 检查是否等差数值序列
      const nums: number[] = [];
      let allNumeric = srcRows >= 2;
      for (let r = source.startRow; r <= source.endRow; r += 1) {
        const cell = data.getCell(r, c);
        if (cell && !cell.formula && cell.value.kind === "number") {
          nums.push(cell.value.value);
        } else {
          allNumeric = false;
          break;
        }
      }
      const step = allNumeric ? nums[1]! - nums[0]! : 0;
      const isLinear =
        allNumeric &&
        nums.every((v, idx) => idx === 0 || Math.abs(v - nums[idx - 1]! - step) < 1e-9);

      for (let r = target.startRow; r <= target.endRow; r += 1) {
        if (r >= source.startRow && r <= source.endRow) continue;
        if (isLinear) {
          const offsetFromFirst = r - source.startRow;
          const nextVal = Number((nums[0]! + offsetFromFirst * step).toPrecision(12));
          patches.push({ sheetId, row: r, col: c, op: "set_value", value: { kind: "number", value: nextVal } });
        } else {
          const srcIdx = ((r - source.startRow) % srcRows + srcRows) % srcRows;
          const srcR = source.startRow + srcIdx;
          const srcCell = data.getCell(srcR, c);
          if (!srcCell) {
            patches.push({ sheetId, row: r, col: c, op: "clear" });
          } else if (srcCell.formula) {
            const shifted = shiftFormulaReferences(srcCell.formula, r - srcR, 0);
            patches.push({
              sheetId,
              row: r,
              col: c,
              op: "set_formula",
              formula: shifted.startsWith("=") ? shifted : `=${shifted}`,
            });
          } else {
            patches.push({ sheetId, row: r, col: c, op: "set_value", value: srcCell.value });
          }
        }
      }
    }
    return patches;
  }

  // 水平填充
  for (let r = source.startRow; r <= source.endRow; r += 1) {
    for (let c = target.startCol; c <= target.endCol; c += 1) {
      if (c >= source.startCol && c <= source.endCol) continue;
      const srcIdx = ((c - source.startCol) % srcCols + srcCols) % srcCols;
      const srcC = source.startCol + srcIdx;
      const srcCell = data.getCell(r, srcC);
      if (!srcCell) {
        patches.push({ sheetId, row: r, col: c, op: "clear" });
      } else if (srcCell.formula) {
        const shifted = shiftFormulaReferences(srcCell.formula, 0, c - srcC);
        patches.push({
          sheetId,
          row: r,
          col: c,
          op: "set_formula",
          formula: shifted.startsWith("=") ? shifted : `=${shifted}`,
        });
      } else {
        patches.push({ sheetId, row: r, col: c, op: "set_value", value: srcCell.value });
      }
    }
  }
  return patches;
}

export function serializeSelectionToTsv(data: SheetDataModel, range: GridRange): string {
  const rows: string[] = [];
  for (let r = range.startRow; r <= range.endRow; r += 1) {
    const cols: string[] = [];
    for (let c = range.startCol; c <= range.endCol; c += 1) {
      cols.push(cellToEditText(data.getCell(r, c)));
    }
    rows.push(cols.join("\t"));
  }
  return rows.join("\n");
}

export function parseTsvToPatches(
  sheetId: string,
  startRow: number,
  startCol: number,
  tsv: string,
): XlsxCellPatch[] {
  const lines = tsv.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const patches: XlsxCellPatch[] = [];
  lines.forEach((line, rOff) => {
    line.split("\t").forEach((raw, cOff) => {
      patches.push(normalizeRawInputToPatch(sheetId, startRow + rOff, startCol + cOff, raw));
    });
  });
  return patches;
}

/**
 * Excel 风格自动求和（Σ）：
 * - 若选中多行单列/多列区域，在选区下方紧邻一行插入每列 `=SUM(...)`；
 * - 若选中单格，自动向上探测连续数值区生成 `=SUM(colStart:colEnd)`。
 */
export function buildAutoSumPatches(
  sheetId: string,
  data: SheetDataModel,
  activeRow: number,
  activeCol: number,
  primary: GridRange | undefined,
): XlsxCellPatch[] {
  if (primary && primary.endRow > primary.startRow) {
    const targetRow = primary.endRow + 1;
    const patches: XlsxCellPatch[] = [];
    for (let c = primary.startCol; c <= primary.endCol; c += 1) {
      const startA1 = formatA1Address(primary.startRow, c);
      const endA1 = formatA1Address(primary.endRow, c);
      patches.push({
        sheetId,
        row: targetRow,
        col: c,
        op: "set_formula",
        formula: `=SUM(${startA1}:${endA1})`,
      });
    }
    return patches;
  }

  // 向上探测连续数值单元格
  let top = activeRow - 1;
  while (top >= 0) {
    const cell = data.getCell(top, activeCol);
    if (cell && cell.value.kind === "number") {
      top -= 1;
    } else {
      break;
    }
  }
  const startRow = top + 1;
  if (startRow < activeRow) {
    return [
      {
        sheetId,
        row: activeRow,
        col: activeCol,
        op: "set_formula",
        formula: `=SUM(${formatA1Address(startRow, activeCol)}:${formatA1Address(activeRow - 1, activeCol)})`,
      },
    ];
  }
  return [];
}
