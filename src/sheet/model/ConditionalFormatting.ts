import type { GridRange } from "./LayoutIndex";
import type { SheetDataModel } from "./TileCache";

/**
 * S3 · 条件格式规则定义（数据条 / 三色阶 / 突出显示规则）。
 * 纯逻辑模块，供 Canvas 2D 渲染器在单格绘制阶段零 DOM 开销实时求值。
 */
export type ConditionalFormatRule =
  | {
      id: string;
      sheetId: string;
      range: GridRange;
      kind: "data_bar";
      color: string;
    }
  | {
      id: string;
      sheetId: string;
      range: GridRange;
      kind: "color_scale";
      lowColor: string;
      midColor: string;
      highColor: string;
    }
  | {
      id: string;
      sheetId: string;
      range: GridRange;
      kind: "highlight_gt" | "highlight_lt";
      threshold: number;
      bgColor: string;
      textColor: string;
    };

export interface CellConditionalVisual {
  bgColor?: string;
  textColor?: string;
  /** 0..1 之间的数据条占比 */
  barRatio?: number;
  barColor?: string;
}

export interface DataValidationRule {
  id: string;
  sheetId: string;
  range: GridRange;
  options: string[];
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-278
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=GridRangeAndCell | out=ContainsCellBoolean | does_not=own_decision
 */
export function rangeContainsCell(range: GridRange, row: number, col: number): boolean {
  return (
    row >= range.startRow &&
    row <= range.endRow &&
    col >= range.startCol &&
    col <= range.endCol
  );
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [248, 245, 236];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function lerpHex(c1: string, c2: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = parseHexRgb(c1);
  const [r2, g2, b2] = parseHexRgb(c2);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/** 计算给定范围内数值的最小/最大值（用于数据条和色阶归一化）。 */
function computeRangeMinMax(
  data: SheetDataModel,
  range: GridRange,
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  const maxRows = Math.min(range.endRow, range.startRow + 2000);
  const maxCols = Math.min(range.endCol, range.startCol + 64);
  for (let r = range.startRow; r <= maxRows; r += 1) {
    for (let c = range.startCol; c <= maxCols; c += 1) {
      const cell = data.getCell(r, c);
      if (cell && cell.value.kind === "number" && Number.isFinite(cell.value.value)) {
        if (cell.value.value < min) min = cell.value.value;
        if (cell.value.value > max) max = cell.value.value;
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

/**
 * 预计算当前工作表所有生效条件格式的单元格视觉映射（O(规则单元格数)，避免渲染循环内重复扫范围）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-279
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetDataAndConditionalRules | out=ConditionalFormatResultMap | does_not=own_decision
 */
export function evaluateConditionalFormats(
  data: SheetDataModel,
  rules: readonly ConditionalFormatRule[],
): Map<string, CellConditionalVisual> {
  const map = new Map<string, CellConditionalVisual>();
  for (const rule of rules) {
    const rEnd = Math.min(rule.range.endRow, rule.range.startRow + 2000);
    const cEnd = Math.min(rule.range.endCol, rule.range.startCol + 64);

    if (rule.kind === "data_bar" || rule.kind === "color_scale") {
      const stats = computeRangeMinMax(data, rule.range);
      if (!stats) continue;
      const span = stats.max - stats.min;
      for (let r = rule.range.startRow; r <= rEnd; r += 1) {
        for (let c = rule.range.startCol; c <= cEnd; c += 1) {
          const cell = data.getCell(r, c);
          if (!cell || cell.value.kind !== "number" || !Number.isFinite(cell.value.value)) continue;
          const ratio = span <= 1e-12 ? 1 : (cell.value.value - stats.min) / span;
          const k = `${r}:${c}`;
          const prev = map.get(k) ?? {};
          if (rule.kind === "data_bar") {
            map.set(k, {
              ...prev,
              barRatio: Math.max(0.04, Math.min(1, ratio)),
              barColor: rule.color,
            });
          } else {
            const bg =
              ratio <= 0.5
                ? lerpHex(rule.lowColor, rule.midColor, ratio * 2)
                : lerpHex(rule.midColor, rule.highColor, (ratio - 0.5) * 2);
            map.set(k, { ...prev, bgColor: bg });
          }
        }
      }
    } else {
      for (let r = rule.range.startRow; r <= rEnd; r += 1) {
        for (let c = rule.range.startCol; c <= cEnd; c += 1) {
          const cell = data.getCell(r, c);
          if (!cell || cell.value.kind !== "number" || !Number.isFinite(cell.value.value)) continue;
          const hit =
            rule.kind === "highlight_gt"
              ? cell.value.value > rule.threshold
              : cell.value.value < rule.threshold;
          if (!hit) continue;
          const k = `${r}:${c}`;
          const prev = map.get(k) ?? {};
          map.set(k, { ...prev, bgColor: rule.bgColor, textColor: rule.textColor });
        }
      }
    }
  }
  return map;
}
