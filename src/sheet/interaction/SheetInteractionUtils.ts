import {
  cellToEditText,
  colIndexToLetters0,
  formatA1Address,
  normalizeRawInputToPatch,
  type XlsxCellPatch,
  type XlsxStyleDef,
} from "../../services/xlsxService";
import type { GridRange } from "../model/LayoutIndex";
import type { SheetDataModel } from "../model/TileCache";

/**
 * M4 · 选区地址解析、智能填充柄推演、自动求和与剪贴板 TSV 编解码工具集。
 */

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-095
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=A1AddressText | out=RowColPairOrNull | does_not=own_decision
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

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-096
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=GridSelectionAndRange | out=SelectionLabelText | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-114
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FormulaTextAndRowColDelta | out=ShiftedFormulaText | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-115
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndSourceTargetRange | out=FillHandlePatchList | does_not=own_decision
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

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-099
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndGridRange | out=TsvText | does_not=own_decision
 */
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

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-100
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TsvTextAndAnchorCell | out=CellPatchList | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-116
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndActiveCell | out=AutoSumPatchList | does_not=own_decision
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

const FORMULA_REF_PALETTE = [
  "#1D4ED8",
  "#C24A2A",
  "#6D28D9",
  "#2E6F4A",
  "#B58A2E",
  "#0F766E",
] as const;

/**
 * S2 · 从正在编辑的公式文本中提取所有同表单元格/区域引用，供 Canvas 绘制彩色高亮框。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-117
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FormulaText | out=FormulaRefHighlightList | does_not=own_decision
 */
export function extractFormulaRefHighlights(
  formula: string,
): Array<{ range: GridRange; color: string }> {
  if (!formula.startsWith("=")) return [];
  // 去掉字符串字面量避免误匹配引号内文本
  const stripped = formula.replace(/"(?:""|[^"])*"/g, " ");
  const out: Array<{ range: GridRange; color: string }> = [];
  const seen = new Set<string>();
  const re = /(?<![A-Za-z0-9_!])(\$?[A-Za-z]{1,3}\$?[0-9]{1,7})(?::(\$?[A-Za-z]{1,3}\$?[0-9]{1,7}))?(?![A-Za-z0-9_(!])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stripped)) !== null) {
    const p1 = parseA1Address(m[1]!.replace(/\$/g, ""));
    if (!p1) continue;
    const p2 = m[2] ? parseA1Address(m[2].replace(/\$/g, "")) : p1;
    if (!p2) continue;
    const range: GridRange = {
      startRow: Math.min(p1.row, p2.row),
      endRow: Math.max(p1.row, p2.row),
      startCol: Math.min(p1.col, p2.col),
      endCol: Math.max(p1.col, p2.col),
    };
    const key = `${range.startRow}:${range.startCol}:${range.endRow}:${range.endCol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ range, color: FORMULA_REF_PALETTE[out.length % FORMULA_REF_PALETTE.length]! });
  }
  return out;
}

/**
 * S2 · Excel 语义的 `⌘+方向键` / `Ctrl+方向键` 跳至数据边界。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-118
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndStartCell | out=DataBoundaryCell | does_not=own_decision
 */
export function findDataBoundary(
  data: SheetDataModel,
  rowCount: number,
  colCount: number,
  startRow: number,
  startCol: number,
  dr: number,
  dc: number,
): { row: number; col: number } {
  const isNonEmpty = (r: number, c: number): boolean => {
    const cell = data.getCell(r, c);
    return Boolean(cell && (cell.value.kind !== "empty" || cell.formula));
  };
  const inBounds = (r: number, c: number) => r >= 0 && r < rowCount && c >= 0 && c < colCount;
  const nr = startRow + dr;
  const nc = startCol + dc;
  if (!inBounds(nr, nc)) return { row: startRow, col: startCol };

  const curFilled = isNonEmpty(startRow, startCol);
  const nextFilled = isNonEmpty(nr, nc);
  let r = nr;
  let c = nc;

  if (curFilled && nextFilled) {
    // 沿连续非空区走到最后一个非空格
    while (inBounds(r + dr, c + dc) && isNonEmpty(r + dr, c + dc)) {
      r += dr;
      c += dc;
    }
    return { row: r, col: c };
  }
  // 跨过空白区直到遇到下一个非空格或边界
  while (inBounds(r, c) && !isNonEmpty(r, c)) {
    if (!inBounds(r + dr, c + dc)) return { row: r, col: c };
    r += dr;
    c += dc;
  }
  return { row: r, col: c };
}

/** 单个方向的 CSS 边框（WP-2.4a：把 OOXML 13 种线型折叠为近似 CSS 线型）。 */
function borderCss(style: XlsxStyleDef | undefined, side: "top" | "right" | "bottom" | "left"): string {
  if (!style) return "";
  const declared =
    side === "top"
      ? style.borderTopStyle
      : side === "right"
        ? style.borderRightStyle
        : side === "bottom"
          ? style.borderBottomStyle
          : style.borderLeftStyle;
  const flagged =
    side === "top"
      ? style.borderTop
      : side === "right"
        ? style.borderRight
        : side === "bottom"
          ? style.borderBottom
          : style.borderLeft;
  const kind: string | undefined = declared ?? (flagged ? "thin" : undefined);
  if (!kind || kind === "none") return "";
  const width =
    kind === "thick" ? "3px" : kind === "double" ? "3px" : kind.startsWith("medium") ? "2px" : "1px";
  const cssStyle =
    kind === "double"
      ? "double"
      : kind.includes("Dashed") || kind === "dashed"
        ? "dashed"
        : kind === "dotted" || kind === "hair"
          ? "dotted"
          : "solid";
  const color = style.borderColor ?? "#5B5446";
  return `border-${side}:${width} ${cssStyle} ${color};`;
}

/** 把单元格样式展开为内联 CSS（供 `text/html` 剪贴板把表格带样式粘进 DOCX/Word）。 */
function styleToInlineCss(style: XlsxStyleDef | undefined): string {
  if (!style) return "";
  const parts: string[] = [];
  if (style.bold) parts.push("font-weight:600;");
  if (style.italic) parts.push("font-style:italic;");
  const decoration = [style.underline ? "underline" : "", style.strike ? "line-through" : ""]
    .filter(Boolean)
    .join(" ");
  if (decoration) parts.push(`text-decoration:${decoration};`);
  if (style.fontFamily) parts.push(`font-family:'${style.fontFamily}';`);
  if (style.fontSize) parts.push(`font-size:${style.fontSize}pt;`);
  if (style.textColor) parts.push(`color:${style.textColor};`);
  if (style.bgColor) parts.push(`background-color:${style.bgColor};`);
  if (style.hAlign) parts.push(`text-align:${style.hAlign};`);
  if (style.vAlign) parts.push(`vertical-align:${style.vAlign};`);
  if (style.wrapText) parts.push("white-space:pre-wrap;");
  if (style.indent) parts.push(`padding-left:${style.indent * 8 + 4}px;`);
  parts.push(borderCss(style, "top"), borderCss(style, "right"), borderCss(style, "bottom"), borderCss(style, "left"));
  return parts.filter(Boolean).join("");
}

/**
 * S2 · 将选区序列化为标准 HTML `<table>`（用于与 Excel / WPS / DOCX 双向剪贴板互拷）。
 * WP-2.4a：传入 `styles` 时把字体/颜色/填充/边框/对齐打成内联 CSS，粘到 Word/DOCX 保真。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-119
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataRangeAndStyles | out=SelectionHtmlTable | does_not=own_decision
 */
export function serializeSelectionToHtml(
  data: SheetDataModel,
  range: GridRange,
  styles?: readonly XlsxStyleDef[],
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const rows: string[] = [];
  for (let r = range.startRow; r <= range.endRow; r += 1) {
    const cols: string[] = [];
    for (let c = range.startCol; c <= range.endCol; c += 1) {
      const cell = data.getCell(r, c);
      const style =
        styles && cell?.styleIndex !== undefined && cell.styleIndex >= 0
          ? styles[cell.styleIndex]
          : undefined;
      const css = style ? styleToInlineCss(style) : "";
      const txt = cellToEditText(cell);
      cols.push(css ? `<td style="${esc(css)}">${esc(txt)}</td>` : `<td>${esc(txt)}</td>`);
    }
    rows.push(`<tr>${cols.join("")}</tr>`);
  }
  return `<table><tbody>${rows.join("")}</tbody></table>`;
}

/**
 * WP-2.4b · 拖拽边缘 Auto-scroll：指针进入视口边缘阈值区时给出每帧滚动增量。
 * 越靠近边缘增量越大（线性 1→step），离开阈值区返回 0（调用方据此停帧）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-120
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PointerAndViewportBounds | out=AutoScrollDelta | does_not=own_decision
 */
export function computeAutoScrollDelta(
  pointer: { x: number; y: number },
  viewport: { width: number; height: number },
  edge = 24,
  step = 14,
): { dx: number; dy: number } {
  const ramp = (distanceInside: number) =>
    Math.max(1, Math.ceil(step * Math.min(1, Math.max(0, distanceInside) / edge)));
  let dx = 0;
  let dy = 0;
  if (pointer.x < edge) dx = -ramp(edge - pointer.x);
  else if (pointer.x > viewport.width - edge) dx = ramp(pointer.x - (viewport.width - edge));
  if (pointer.y < edge) dy = -ramp(edge - pointer.y);
  else if (pointer.y > viewport.height - edge) dy = ramp(pointer.y - (viewport.height - edge));
  return { dx, dy };
}

/**
 * WP-2.4b · 公式 Point Mode：把公式中**最后一个** A1 引用按 Excel 语义循环切换绝对/相对：
 * `A1 → $A$1 → A$1 → $A1 → A1`（含 `$` 锁定的行列分别翻转）。
 *
 * WP-2.4b-5：区间引用 `A1:B3` 作为**整体**切换（两个端点取同一锁状态，按首端点当前状态推进），
 * 表名前缀（如 `Sheet2!`）原地保留。函数名、字符串字面量内的字母数字不会被误判为引用。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-121
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FormulaText | out=ToggledFormulaText | does_not=own_decision
 */
export function toggleFormulaRefAbsolute(formula: string): string {
  if (!formula.trimStart().startsWith("=")) return formula;
  const re =
    /(?<![A-Za-z0-9_])(\$?[A-Z]{1,3}\$?\d{1,7})(?::(\$?[A-Z]{1,3}\$?\d{1,7}))?(?![A-Za-z0-9_(!])/g;
  let last: { index: number; text: string; first: string; second?: string } | null = null;
  for (const match of formula.matchAll(re)) {
    last = {
      index: match.index ?? 0,
      text: match[0],
      first: match[1]!,
      second: match[2],
    };
  }
  if (!last) return formula;
  const firstParts = splitFormulaRefToken(last.first);
  const lock = nextFormulaRefLockState(firstParts.colLock, firstParts.rowLock);
  const rebuild = (token: string): string => {
    const parts = splitFormulaRefToken(token);
    return `${lock.colLock ? "$" : ""}${parts.col}${lock.rowLock ? "$" : ""}${parts.row}`;
  };
  const next = last.second ? `${rebuild(last.first)}:${rebuild(last.second)}` : rebuild(last.first);
  return `${formula.slice(0, last.index)}${next}${formula.slice(last.index + last.text.length)}`;
}

/** 拆分 A1 引用记号（`$A$1` → 列字母/行号 + 行列锁）。 */
function splitFormulaRefToken(token: string): {
  colLock: boolean;
  col: string;
  rowLock: boolean;
  row: string;
} {
  const match = /^(\$?)([A-Z]{1,3})(\$?)(\d{1,7})$/.exec(token);
  if (!match) return { colLock: false, col: token, rowLock: false, row: "" };
  return {
    colLock: match[1] === "$",
    col: match[2]!,
    rowLock: match[3] === "$",
    row: match[4]!,
  };
}

/** 绝对/相对四态循环：A1 → $A$1 → A$1 → $A1 → A1。 */
function nextFormulaRefLockState(
  colLock: boolean,
  rowLock: boolean,
): { colLock: boolean; rowLock: boolean } {
  if (!colLock && !rowLock) return { colLock: true, rowLock: true };
  if (colLock && rowLock) return { colLock: false, rowLock: true };
  if (!colLock && rowLock) return { colLock: true, rowLock: false };
  return { colLock: false, rowLock: false };
}

/**
 * WP-2.4b-5 · 公式 Point Mode：在草稿文本的**光标位**插入引用片段（如 `A1` / `A1:B3`）。
 * 光标越界或非法时落到末尾；返回插入后的文本与新光标位（停在引用之后）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-122
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FormulaDraftAndReference | out=InsertedReferenceText | does_not=own_decision
 */
export function insertFormulaReference(
  draft: string,
  reference: string,
  caret: number,
): { text: string; caret: number } {
  const raw = Number.isFinite(caret) ? Math.trunc(caret) : draft.length;
  const pos = Math.max(0, Math.min(draft.length, raw));
  return {
    text: `${draft.slice(0, pos)}${reference}${draft.slice(pos)}`,
    caret: pos + reference.length,
  };
}

/**
 * WP-2.4b-5 · 跨表 Point Mode 引用前缀：表名含空格/特殊字符时按 Excel 规则加单引号，
 * 并转义表名内单引号（`O'Brien` → `'O''Brien'!A1`）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-123
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetName | out=QualifiedSheetName | does_not=own_decision
 */
export function formatSheetQualifier(sheetName: string): string {
  const name = sheetName.trim();
  if (!name) return "";
  const plain = /^[A-Za-z_\u4e00-\u9fff][A-Za-z0-9_.\u4e00-\u9fff]*$/.test(name);
  return `${plain ? name : `'${name.replace(/'/g, "''")}'`}!`;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-109
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetNameAndReference | out=QualifiedFormulaReference | does_not=own_decision
 */
export function formatQualifiedFormulaRef(sheetName: string, reference: string): string {
  return `${formatSheetQualifier(sheetName)}${reference}`;
}

/** 带范围与选项的数据验证规则（与工作表侧 DTO 同构）。 */
export interface DataValidationLike {
  sheetId: string;
  range: GridRange;
  options: string[];
}

/**
 * WP-2.4b · 数据验证输入拦截：返回命中的违规规则；非空且不在选项内即拒绝写入。
 * 空值与无规则命中一律放行（与 Excel 的“允许空值”默认一致）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-124
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ValidationRulesAndValue | out=ViolationOrNull | does_not=own_decision
 */
export function findDataValidationViolation<T extends DataValidationLike>(
  rules: readonly T[],
  sheetId: string,
  row: number,
  col: number,
  value: string,
): T | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  for (const rule of rules) {
    if (rule.sheetId !== sheetId) continue;
    if (row < rule.range.startRow || row > rule.range.endRow) continue;
    if (col < rule.range.startCol || col > rule.range.endCol) continue;
    return rule.options.includes(trimmed) ? null : rule;
  }
  return null;
}

/**
 * S2 · 从 HTML `<table>` 片段解析二维字符串矩阵（用于从 Excel / WPS / 网页粘贴）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-125
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlTableText | out=CellMatrixOrNull | does_not=own_decision
 */
export function parseHtmlTableToMatrix(html: string): string[][] | null {
  if (!html || !/<table[\s>]/i.test(html)) return null;
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const trs = Array.from(doc.querySelectorAll("tr"));
  if (trs.length === 0) return null;
  const matrix: string[][] = [];
  for (const tr of trs) {
    const cells = Array.from(tr.querySelectorAll("td, th")).map((td) =>
      (td.textContent ?? "").replace(/\r\n/g, "\n").trimEnd(),
    );
    if (cells.length > 0) matrix.push(cells);
  }
  return matrix.length > 0 ? matrix : null;
}

/**
 * S2 · 将二维矩阵转为补丁（支持普通粘贴、仅粘贴值、转置粘贴）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-126
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MatrixTextAndAnchorCell | out=CellPatchList | does_not=own_decision
 */
export function buildMatrixPastePatches(
  sheetId: string,
  startRow: number,
  startCol: number,
  matrix: readonly (readonly string[])[],
  opts?: {
    valuesOnly?: boolean;
    transpose?: boolean;
    /** 应用内复制的源选区左上角：传入后公式按 (Δrow, Δcol) 做相对引用位移。 */
    origin?: { row: number; col: number };
  },
): XlsxCellPatch[] {
  const patches: XlsxCellPatch[] = [];
  const shiftRow = opts?.origin ? startRow - opts.origin.row : 0;
  const shiftCol = opts?.origin ? startCol - opts.origin.col : 0;
  const shiftFormulas =
    !opts?.valuesOnly && !opts?.transpose && (shiftRow !== 0 || shiftCol !== 0);
  matrix.forEach((rowVals, rOff) => {
    rowVals.forEach((raw, cOff) => {
      const rr = opts?.transpose ? startRow + cOff : startRow + rOff;
      const cc = opts?.transpose ? startCol + rOff : startCol + cOff;
      let effective = opts?.valuesOnly && raw.trim().startsWith("=") ? raw.trim().slice(1) : raw;
      if (shiftFormulas && effective.trimStart().startsWith("=")) {
        effective = shiftFormulaReferences(effective, shiftRow, shiftCol);
      }
      patches.push(normalizeRawInputToPatch(sheetId, rr, cc, effective));
    });
  });
  return patches;
}
