// covers: BR-ED-DATA-018
import { describe, expect, it } from "vitest";
import { LayoutIndex } from "./model/LayoutIndex";
import { SheetDataModel } from "./model/TileCache";
import { formatCellForCanvas } from "./model/NumFmtEngine";
import { renderSpreadsheetCanvas, type GridRenderState } from "./renderer/GridCanvasRenderer";

import {
  computeAutoScrollDelta,
  findDataValidationViolation,
  formatQualifiedFormulaRef,
  formatSheetQualifier,
  insertFormulaReference,
  toggleFormulaRefAbsolute,
  serializeSelectionToHtml,
  buildAutoSumPatches,
  buildFillHandlePatches,
  buildMatrixPastePatches,
  extractFormulaRefHighlights,
  findDataBoundary,
  parseA1Address,
  parseTsvToPatches,
  serializeSelectionToHtml,
  serializeSelectionToTsv,
  shiftFormulaReferences,
} from "./interaction/SheetInteractionUtils";
import {
  FIND_MAX_COLS,
  FIND_MAX_ROWS,
  buildReplaceAllPatches,
  buildTotalRowPatches,
  rowMatchesFilters,
  serializeMatrixToCsv,
  serializeMatrixToMarkdown,
  collectColumnFilterValues,
  computeHiddenRowsForFilters,
  findMatchingCells,
  findMatchingCellsAuthoritative,
  isRangeTilesLoaded,
  resolveSortTarget,
  serializeSheetToCsv,
} from "./interaction/SheetDataOps";
import { parseAssistTableText, stripAssistCodeFence } from "./interaction/AssistTableParse";
import { buildRangeSvg } from "./export/SheetVisualExport";
import { summarizeXlsxProposalChanges } from "./interaction/XlsxProposalSummary";
import { extractChartSeries } from "../components/ed/sheet/overlays/FloatingChartLayer";
import {
  CHART_MAX_HEIGHT,
  CHART_MAX_WIDTH,
  CHART_MIN_HEIGHT,
  CHART_MIN_WIDTH,
  chartViewportRect,
  chartViewportToWorld,
  moveChartRect,
  resizeChartRect,
} from "../components/ed/sheet/overlays/FloatingChartLayer";
import { evaluateConditionalFormats, rangeContainsCell } from "./model/ConditionalFormatting";
import type { XlsxCell, XlsxMergeRange, XlsxStyleDef } from "../services/xlsxService";

// covers: BR-ED-DATA-011
// covers: BR-DOC-DATA-004
describe("BXlsx M0-M2 Canvas 表格内核（LayoutIndex / TileCache / NumFmt / FillHandle）", () => {
  it("LayoutIndex 支持 10 万行 O(log N) 坐标互查、四象限冻结与动态列宽调整", () => {
    const layout = new LayoutIndex({
      rowCount: 100_000,
      colCount: 256,
      colWidths: { "0": 140, "1": 80 },
      rowHeights: { "0": 36 },
      freezeRows: 1,
      freezeCols: 1,
    });
    expect(layout.getColWidth(0)).toBe(140);
    expect(layout.getRowHeight(0)).toBe(36);
    expect(layout.freezeHeight).toBe(36);
    expect(layout.freezeWidth).toBe(140);

    // 冻结区内点击始终命中第 0 行/第 0 列，不受滚动偏移影响
    const frozenHit = layout.hitCell(layout.headerWidth + 20, layout.headerHeight + 10, 500, 2000);
    expect(frozenHit).toEqual({ row: 0, col: 0 });

    // 主滚动区点击准确映射深层行号
    const deepY = layout.rowTop(50_000);
    expect(layout.rowAtY(deepY + 2)).toBe(50_000);

    // 调整列宽即时更新前缀和
    layout.setColWidth(0, 200);
    expect(layout.colLeft(1)).toBe(200);

    // 动态增量扩容：200×30 触界时 +100 行 / +20 列，保留既有几何与冻结边界。
    const bounded = new LayoutIndex({
      rowCount: 200,
      colCount: 30,
      rowHeights: { "0": 36 },
      colWidths: { "0": 140 },
      freezeRows: 1,
      freezeCols: 1,
    });
    const beforeHeight = bounded.totalHeight;
    expect(bounded.ensureCapacity(200, 30)).toBe(true);
    expect(bounded.rowCount).toBe(300);
    expect(bounded.colCount).toBe(50);
    expect(bounded.getRowHeight(0)).toBe(36);
    expect(bounded.getColWidth(0)).toBe(140);
    expect(bounded.freezeRows).toBe(1);
    expect(bounded.freezeCols).toBe(1);
    expect(bounded.totalHeight).toBe(beforeHeight + 100 * 24);
    expect(bounded.ensureCapacity(250, 40)).toBe(false);
  });

  it("SheetDataModel 正确扩张合并区选区并计算实时聚合统计", () => {
    const model = new SheetDataModel("1", [
      { startRow: 0, startCol: 0, endRow: 1, endCol: 2, refA1: "A1:C2" },
    ]);
    model.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "text", value: "标题" } },
      { row: 2, col: 0, address: "A3", value: { kind: "number", value: 10 } },
      { row: 3, col: 0, address: "A4", value: { kind: "number", value: 25 } },
      { row: 4, col: 0, address: "A5", value: { kind: "number", value: 55 } },
    ]);

    expect(model.resolveAnchor(1, 2)).toEqual({ row: 0, col: 0 });
    expect(
      model.expandRangeForMerges({ startRow: 1, startCol: 2, endRow: 2, endCol: 2 }),
    ).toEqual({ startRow: 0, startCol: 0, endRow: 2, endCol: 2 });

    const stats = model.computeSelectionStats([
      { startRow: 2, startCol: 0, endRow: 4, endCol: 0 },
    ]);
    expect(stats.count).toBe(3);
    expect(stats.numericCount).toBe(3);
    expect(stats.sum).toBe(90);
    expect(stats.average).toBe(30);
    expect(stats.min).toBe(10);
    expect(stats.max).toBe(55);
  });

  it("NumFmtEngine 准确格式化货币、百分比、负数红字与 1900 日期序列号", () => {
    const currency = formatCellForCanvas(
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: 12345.6 } },
      { numFmt: "¥#,##0.00" },
    );
    expect(currency.text).toBe("¥12,345.60");

    const pct = formatCellForCanvas(
      { row: 0, col: 1, address: "B1", value: { kind: "number", value: 0.125 } },
      { numFmt: "0.0%" },
    );
    expect(pct.text).toBe("12.5%");

    const neg = formatCellForCanvas(
      { row: 0, col: 2, address: "C1", value: { kind: "number", value: -88 } },
      { numFmt: "#,##0;[Red]-#,##0" },
    );
    expect(neg.overrideColor).toBe("#B91C1C");

    // Excel 序列号 45658 = 2025-01-01
    const date = formatCellForCanvas(
      { row: 0, col: 3, address: "D1", value: { kind: "number", value: 45658 } },
      { numFmtId: 14 },
    );
    expect(date.text).toBe("2025-01-01");
  });

  it("NumFmtEngine 纯时间与累计时长（[h]）按 Excel 语义显示", () => {
    const time = formatCellForCanvas(
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: 0.5 } },
      { numFmt: "h:mm:ss" },
    );
    expect(time.text).toBe("12:00:00");

    const shortTime = formatCellForCanvas(
      { row: 0, col: 1, address: "B1", value: { kind: "number", value: 0.53125 } },
      { numFmt: "h:mm" },
    );
    expect(shortTime.text).toBe("12:45");

    // 1.5 天 = 36 小时：累计时长段不得折返成 12 点。
    const duration = formatCellForCanvas(
      { row: 0, col: 2, address: "C1", value: { kind: "number", value: 1.5 } },
      { numFmt: "[h]:mm:ss" },
    );
    expect(duration.text).toBe("36:00:00");

    const builtin = formatCellForCanvas(
      { row: 0, col: 3, address: "D1", value: { kind: "number", value: 0.25 } },
      { numFmtId: 46 },
    );
    expect(builtin.text).toBe("6:00:00");
  });

  it("NumFmtEngine 括号负数、会计对齐与颜色段", () => {
    const paren = formatCellForCanvas(
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: -1234 } },
      { numFmt: "#,##0.00;(#,##0.00)" },
    );
    expect(paren.text).toBe("(1,234.00)");

    const accounting = formatCellForCanvas(
      { row: 0, col: 1, address: "B1", value: { kind: "number", value: 1234 } },
      { numFmt: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-' },
    );
    // `_x` 落空格、`*x` 落填充空格；数值本体必须仍是标准千分位。
    expect(accounting.text).toContain("1,234.00");
    expect(accounting.text.startsWith(" ")).toBe(true);

    const zeroAccounting = formatCellForCanvas(
      { row: 0, col: 2, address: "C1", value: { kind: "number", value: 0 } },
      { numFmt: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-' },
    );
    expect(zeroAccounting.text).toContain("-");

    const blue = formatCellForCanvas(
      { row: 0, col: 3, address: "D1", value: { kind: "number", value: 7 } },
      { numFmt: "[Blue]0" },
    );
    expect(blue.overrideColor).toBe("#0000FF");
  });

  it("NumFmtEngine 中文万亿（条件段 + 缩放逗号 + ! 小数点移位）", () => {
    const fmt = '[>=100000000]0!!.00,,"亿";[>=10000]0!.00,"万";0.00';
    const yi = formatCellForCanvas(
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: 123456789 } },
      { numFmt: fmt },
    );
    expect(yi.text).toBe("1.23亿");

    const wan = formatCellForCanvas(
      { row: 0, col: 1, address: "B1", value: { kind: "number", value: 12345 } },
      { numFmt: fmt },
    );
    expect(wan.text).toBe("1.23万");

    const plain = formatCellForCanvas(
      { row: 0, col: 2, address: "C1", value: { kind: "number", value: 123 } },
      { numFmt: fmt },
    );
    expect(plain.text).toBe("123.00");
  });

  it("NumFmtEngine 四段式文本段、科学计数与空格占位", () => {
    const textSection = formatCellForCanvas(
      { row: 0, col: 0, address: "A1", value: { kind: "text", value: "abc" } },
      { numFmt: '0;[Red]-0;0;"前缀"@"后缀"' },
    );
    expect(textSection.text).toBe("前缀abc后缀");

    const scientific = formatCellForCanvas(
      { row: 0, col: 1, address: "B1", value: { kind: "number", value: 12345 } },
      { numFmt: "0.00E+00" },
    );
    expect(scientific.text).toBe("1.23E+04");

    const negativeScientific = formatCellForCanvas(
      { row: 0, col: 2, address: "C1", value: { kind: "number", value: -0.5 } },
      { numFmt: "0.00E+00" },
    );
    expect(negativeScientific.text).toBe("-5.00E-01");
  });

  it("填充柄支持等差数值延续、公式相对引用偏移（尊重 $ 锁）与自动求和及 TSV 编解码", () => {
    expect(parseA1Address("AA12")).toEqual({ row: 11, col: 26 });
    expect(shiftFormulaReferences("=B2*$C$1+A2", 2, 0)).toBe("=B4*$C$1+A4");

    const model = new SheetDataModel("1");
    model.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: 10 } },
      { row: 1, col: 0, address: "A2", value: { kind: "number", value: 20 } },
      { row: 0, col: 1, address: "B1", value: { kind: "number", value: 100 }, formula: "A1*10" },
    ]);

    // 数值序列 10, 20 → 30, 40
    const seqPatches = buildFillHandlePatches(
      "1",
      model,
      { startRow: 0, startCol: 0, endRow: 1, endCol: 0 },
      { startRow: 0, startCol: 0, endRow: 3, endCol: 0 },
    );
    expect(seqPatches).toEqual([
      { sheetId: "1", row: 2, col: 0, op: "set_value", value: { kind: "number", value: 30 } },
      { sheetId: "1", row: 3, col: 0, op: "set_value", value: { kind: "number", value: 40 } },
    ]);

    // 公式向下拖拽自动偏移引用
    const formulaPatches = buildFillHandlePatches(
      "1",
      model,
      { startRow: 0, startCol: 1, endRow: 0, endCol: 1 },
      { startRow: 0, startCol: 1, endRow: 1, endCol: 1 },
    );
    expect(formulaPatches).toEqual([
      { sheetId: "1", row: 1, col: 1, op: "set_formula", formula: "=A2*10" },
    ]);

    // 自动求和
    const sumPatches = buildAutoSumPatches("1", model, 2, 0, undefined);
    expect(sumPatches).toEqual([
      { sheetId: "1", row: 2, col: 0, op: "set_formula", formula: "=SUM(A1:A2)" },
    ]);

    // TSV 保留前导零文本
    const parsed = parseTsvToPatches("1", 0, 0, "00123\t42\t=A1");
    expect(parsed[0]).toEqual({
      sheetId: "1",
      row: 0,
      col: 0,
      op: "set_value",
      value: { kind: "text", value: "00123" },
    });
    expect(serializeSelectionToTsv(model, { startRow: 0, startCol: 0, endRow: 0, endCol: 1 })).toBe(
      "10\t=A1*10",
    );
  });

  it("M5 排序目标解析、自动筛选计算隐藏行、全部替换与 RFC-4180 CSV 导出正确", () => {
    const layout = new LayoutIndex({ rowCount: 50, colCount: 10 });
    const model = new SheetDataModel("1");
    model.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "text", value: "品名" } },
      { row: 0, col: 1, address: "B1", value: { kind: "text", value: "单价" } },
      { row: 1, col: 0, address: "A2", value: { kind: "text", value: "服务器" } },
      { row: 1, col: 1, address: "B2", value: { kind: "number", value: 300 } },
      { row: 2, col: 0, address: "A3", value: { kind: "text", value: "网线" } },
      { row: 2, col: 1, address: "B3", value: { kind: "number", value: 50 } },
      { row: 3, col: 0, address: "A4", value: { kind: "text", value: "交换机" } },
      { row: 3, col: 1, address: "B4", value: { kind: "number", value: 180 } },
    ]);

    // 1. 排序目标解析：单格按 B 列探测连续数据块并识别表头；实际排序由 Rust
    //    `ed.xlsx_sort_range` 在「磁盘基线 + 未保存增量」上执行，前端不再生成清除补丁。
    const target = resolveSortTarget(
      model,
      layout,
      { startRow: 2, endRow: 2, startCol: 1, endCol: 1 },
      1,
    );
    expect(target.range).toEqual({ startRow: 0, startCol: 0, endRow: 3, endCol: 1 });
    expect(target.hasHeader).toBe(true);
    // 显式多格选区原样返回，不依赖本地缓存是否加载完整。
    expect(
      resolveSortTarget(model, layout, { startRow: 1, endRow: 3, startCol: 0, endCol: 1 }, 1),
    ).toEqual({
      range: { startRow: 1, endRow: 3, startCol: 0, endCol: 1 },
      hasHeader: false,
    });

    // 2. 自动筛选仅保留「网线」
    const opts = collectColumnFilterValues(model, 3, 0, 0);
    expect(opts.map((o) => o.value)).toContain("网线");
    const hidden = computeHiddenRowsForFilters(model, 3, 0, new Map([[0, new Set(["网线"])]]));
    expect(hidden.has(1)).toBe(true);
    expect(hidden.has(2)).toBe(false);
    expect(hidden.has(3)).toBe(true);
    layout.setHiddenRows(hidden);
    expect(layout.getRowHeight(1)).toBe(0);
    expect(layout.getRowHeight(2)).toBeGreaterThan(0);

    // 3. 查找与全部替换
    expect(findMatchingCells(model, 5, 5, "机")).toEqual([{ row: 3, col: 0 }]);
    const repl = buildReplaceAllPatches("1", model, 5, 5, "交换机", "核心交换机");
    expect(repl).toEqual([
      { sheetId: "1", row: 3, col: 0, op: "set_value", value: { kind: "text", value: "核心交换机" } },
    ]);

    // 4. UTF-8 BOM CSV 导出
    const csv = serializeSheetToCsv(model, 5, 3);
    expect(csv.startsWith("\uFEFF品名,单价\r\n")).toBe(true);

    // 5. 增量公式重算回传：applyAffected 直接写入下游公式格的最新值与缓存态，Canvas 立即显示结果。
    model.applyAffected([
      {
        sheetId: "1",
        row: 4,
        col: 4,
        address: "E5",
        value: { kind: "number", value: 25 },
        formula: "SUM(A1,5)",
        cacheState: "verified",
      },
    ]);
    const recalculated = model.getCell(4, 4);
    expect(recalculated?.value).toEqual({ kind: "number", value: 25 });
    expect(recalculated?.formula).toBe("SUM(A1,5)");
    expect(formatCellForCanvas(recalculated, undefined).text).toBe("25");

    // 6. 未加载范围守卫与 tile 失效：前端剩余批量操作必须在范围未加载时被阻断。
    const tileModel = new SheetDataModel("2");
    tileModel.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "text", value: "x" } },
    ]);
    const tileRange = { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
    expect(isRangeTilesLoaded(tileModel, tileRange, 200, 40)).toBe(false);
    tileModel.markTileLoaded(0, 0);
    expect(isRangeTilesLoaded(tileModel, tileRange, 200, 40)).toBe(true);
    tileModel.invalidateRange(tileRange, 200, 40);
    expect(isRangeTilesLoaded(tileModel, tileRange, 200, 40)).toBe(false);
    expect(tileModel.getCell(0, 0)).toBeUndefined();

    // 7. M6 浮动图表数据抽取（自动识别首行表头与类别列）
    const chart = extractChartSeries(model, { startRow: 0, endRow: 3, startCol: 0, endCol: 1 });
    expect(chart.seriesNames).toEqual(["单价"]);
    expect(chart.labels).toEqual(["服务器", "网线", "交换机"]);
    expect(chart.series).toEqual([[300, 50, 180]]);
  });

  it("S2 公式彩色引用提取、⌘+方向跳数据边界与 HTML/选择性粘贴", () => {
    const refs = extractFormulaRefHighlights("=SUM(A1:B3)+$C$5+IF(D1>0,\"E1\",A1:B3)");
    expect(refs.map((r) => r.range)).toEqual([
      { startRow: 0, endRow: 2, startCol: 0, endCol: 1 },
      { startRow: 4, endRow: 4, startCol: 2, endCol: 2 },
      { startRow: 0, endRow: 0, startCol: 3, endCol: 3 },
    ]);

    const model = new SheetDataModel("1", []);
    model.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: 1 } },
      { row: 1, col: 0, address: "A2", value: { kind: "number", value: 2 } },
      { row: 2, col: 0, address: "A3", value: { kind: "number", value: 3 } },
      { row: 6, col: 0, address: "A7", value: { kind: "number", value: 9 } },
    ]);
    // 连续区起点向下跳到最后一个非空格 A3 (row 2)
    expect(findDataBoundary(model, 50, 20, 0, 0, 1, 0)).toEqual({ row: 2, col: 0 });
    // 从 A3 跨空白跳到下一个非空格 A7 (row 6)
    expect(findDataBoundary(model, 50, 20, 2, 0, 1, 0)).toEqual({ row: 6, col: 0 });

    const html = serializeSelectionToHtml(model, { startRow: 0, endRow: 1, startCol: 0, endCol: 0 });
    expect(html).toContain("<table><tbody><tr><td>1</td></tr><tr><td>2</td></tr></tbody></table>");

    const transposed = buildMatrixPastePatches(
      "1",
      0,
      0,
      [
        ["A", "B"],
        ["=1+2", "D"],
      ],
      { valuesOnly: true, transpose: true },
    );
    expect(transposed).toContainEqual({
      sheetId: "1",
      row: 0,
      col: 1,
      op: "set_value",
      value: { kind: "text", value: "1+2" },
    });
  });

  it("S3 条件格式（数据条 / 三色阶 / 突出显示）与区域包含判定", () => {
    const model = new SheetDataModel("1", []);
    model.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: -10 } },
      { row: 1, col: 0, address: "A2", value: { kind: "number", value: 50 } },
      { row: 2, col: 0, address: "A3", value: { kind: "number", value: 110 } },
    ]);
    const range = { startRow: 0, endRow: 2, startCol: 0, endCol: 0 };
    expect(rangeContainsCell(range, 1, 0)).toBe(true);
    expect(rangeContainsCell(range, 3, 0)).toBe(false);

    const visuals = evaluateConditionalFormats(model, [
      { id: "r1", sheetId: "1", range, kind: "data_bar", color: "#C24A2A" },
      {
        id: "r2",
        sheetId: "1",
        range,
        kind: "color_scale",
        lowColor: "#FEE2E2",
        midColor: "#FEF3C7",
        highColor: "#DCFCE7",
      },
      {
        id: "r3",
        sheetId: "1",
        range,
        kind: "highlight_lt",
        threshold: 0,
        bgColor: "#FEE2E2",
        textColor: "#991B1B",
      },
    ]);
    expect(visuals.get("2:0")?.barRatio).toBe(1);
    expect(visuals.get("2:0")?.bgColor).toBe("#dcfce7");
    expect(visuals.get("0:0")?.textColor).toBe("#991B1B");
  });
});

interface Recorded {
  strokes: Array<{ style: string; width: number }>;
  texts: string[];
  rects: Array<{ x: number; y: number; w: number; h: number }>;
  rotations: number[];
  translates: Array<{ x: number; y: number }>;
}

function createFakeContext(): { ctx: CanvasRenderingContext2D; rec: Recorded } {
  const rec: Recorded = { strokes: [], texts: [], rects: [], rotations: [], translates: [] };
  const ctx = {
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    lineDashOffset: 0,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    clip() {},
    rect(x: number, y: number, w: number, h: number) {
      rec.rects.push({ x, y, w, h });
    },
    moveTo() {},
    lineTo() {},
    stroke() {
      rec.strokes.push({ style: String(ctx.strokeStyle), width: Number(ctx.lineWidth) });
    },
    fill() {},
    fillRect() {},
    strokeRect() {
      rec.strokes.push({ style: String(ctx.strokeStyle), width: Number(ctx.lineWidth) });
    },
    fillText(text: string) {
      rec.texts.push(text);
    },
    measureText(text: string) {
      return { width: text.length * 7 } as TextMetrics;
    },
    setLineDash() {},
    translate(x: number, y: number) {
      rec.translates.push({ x, y });
    },
    rotate(rad: number) {
      rec.rotations.push(rad);
    },
    scale() {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, rec };
}

function buildState(opts: {
  styles?: XlsxStyleDef[];
  cells?: XlsxCell[];
  merges?: XlsxMergeRange[];
}): GridRenderState {
  const layout = new LayoutIndex({
    rowCount: 12,
    colCount: 12,
    colWidths: {},
    rowHeights: {},
    hiddenRows: [],
    hiddenCols: [],
    freezeRows: 0,
    freezeCols: 0,
    zoom: 1,
  });
  const data = new SheetDataModel("1", opts.merges ?? []);
  data.mergeRangeResult(opts.cells ?? []);
  return {
    layout,
    data,
    styles: opts.styles ?? [],
    date1904: false,
    scrollLeft: 0,
    scrollTop: 0,
    viewportWidth: 640,
    viewportHeight: 420,
    activeRow: 0,
    activeCol: 0,
    selections: [{ startRow: 0, startCol: 0, endRow: 0, endCol: 0 }],
    showGridlines: true,
    showHeaders: true,
    showFormulas: false,
    fillPreviewRange: null,
    clipboardRange: null,
    resizeGuideX: null,
    resizeGuideY: null,
    proposalBadges: new Map(),
    antsOffset: 0,
  };
}

function textCell(row: number, col: number, text: string, styleIndex?: number): XlsxCell {
  return {
    row,
    col,
    address: `${String.fromCharCode(65 + col)}${row + 1}`,
    value: { kind: "text", value: text },
    styleIndex,
  };
}

function render(state: GridRenderState) {
  const { ctx, rec } = createFakeContext();
  const canvas = {
    width: 0,
    height: 0,
    style: {} as CSSStyleDeclaration,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  renderSpreadsheetCanvas(canvas, state);
  return rec;
}

describe("GridCanvasRenderer 保真渲染（WP-2.3）", () => {
  it("合并单元格四边取真实边缘格样式，而非仅锚格边框", () => {
    const merges: XlsxMergeRange[] = [
      { startRow: 0, startCol: 0, endRow: 1, endCol: 1, refA1: "A1:B2" },
    ];
    const styles: XlsxStyleDef[] = [
      {},
      { borderTopStyle: "thick", borderColor: "#FF0000" },
      { borderBottomStyle: "medium", borderColor: "#00AA00" },
    ];
    // 锚格 A1 无边框；上边缘 B1 有粗红上框；下边缘 B2 有中绿下框。
    const cells: XlsxCell[] = [
      textCell(0, 0, "合并", 0),
      textCell(0, 1, "", 1),
      textCell(1, 1, "", 2),
    ];
    const rec = render(buildState({ styles, cells, merges }));
    expect(rec.strokes.some((s) => s.style === "#FF0000" && s.width >= 2.4)).toBe(true);
    expect(rec.strokes.some((s) => s.style === "#00AA00" && s.width >= 1.7)).toBe(true);
  });

  it("textRotation 以单元格中心旋转绘制（45° 逆时针为负弧度）", () => {
    const styles: XlsxStyleDef[] = [{ textRotation: 45 }];
    const cells: XlsxCell[] = [textCell(0, 0, "旋转", 0)];
    const rec = render(buildState({ styles, cells }));
    expect(rec.rotations.some((rad) => Math.abs(rad + Math.PI / 4) < 1e-6)).toBe(true);
    expect(rec.texts).toContain("旋转");
  });

  it("textRotation=255 按竖排逐字符绘制", () => {
    const styles: XlsxStyleDef[] = [{ textRotation: 255 }];
    const cells: XlsxCell[] = [textCell(0, 0, "竖排", 0)];
    const rec = render(buildState({ styles, cells }));
    expect(rec.texts).toContain("竖");
    expect(rec.texts).toContain("排");
    expect(rec.rotations).toHaveLength(0);
  });

  it("居中对齐文字向两侧空邻格溢出（三向溢出），并在有内容邻格处截断", () => {
    const styles: XlsxStyleDef[] = [{ hAlign: "center" }];
    const cells: XlsxCell[] = [textCell(0, 2, "AAAAAAAAAAAAAAAA", 0)];
    const rec = render(buildState({ styles, cells }));
    // 文本裁剪矩形高度≈行高，据此与象限/视口裁剪矩形区分。
    const textClip = rec.rects.filter((r) => r.w > 100 && r.h >= 18 && r.h <= 23);
    expect(textClip.length).toBeGreaterThan(0);

    // 两侧邻格都有内容时不得溢出：文本裁剪矩形回到单元格宽度以内。
    const blocked = render(
      buildState({
        styles,
        cells: [
          textCell(0, 1, "x", 0),
          textCell(0, 2, "AAAAAAAAAAAAAAAA", 0),
          textCell(0, 3, "x", 0),
        ],
      }),
    );
    expect(blocked.rects.filter((r) => r.w > 100 && r.h >= 18 && r.h <= 23)).toHaveLength(0);
  });
});

describe("WP-2.4a 剪贴板保真（带样式 HTML / 公式相对位移）", () => {
  it("序列化选区为带内联样式的 text/html 表格", () => {
    const model = new SheetDataModel("1", []);
    model.mergeRangeResult([
      { row: 0, col: 0, address: "A1", value: { kind: "number", value: 1 }, styleIndex: 0 },
      { row: 1, col: 0, address: "A2", value: { kind: "text", value: "x" }, styleIndex: 1 },
    ]);
    const styles: XlsxStyleDef[] = [
      {
        bold: true,
        textColor: "#C24A2A",
        bgColor: "#FFF2CC",
        hAlign: "center",
        borderTopStyle: "thick",
        borderColor: "#000000",
      },
      { italic: true, underline: true },
    ];
    const html = serializeSelectionToHtml(
      model,
      { startRow: 0, startCol: 0, endRow: 1, endCol: 0 },
      styles,
    );
    expect(html).toContain("font-weight:600");
    expect(html).toContain("color:#C24A2A");
    expect(html).toContain("background-color:#FFF2CC");
    expect(html).toContain("border-top:3px solid #000000");
    expect(html).toContain("text-align:center");
    expect(html).toContain("font-style:italic");
    expect(html).toContain("text-decoration:underline");
    // 无样式时保持极简 td，避免把空样式粘进 DOCX。
    const plain = serializeSelectionToHtml(model, { startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
    expect(plain).toContain("<td>1</td>");
  });

  it("应用内粘贴按源选区位移偏移公式相对引用（$ 锁定不动）", () => {
    // =B2*$C$1 从 A1 粘到 C3：Δrow=2、Δcol=2 → =D4*$C$1
    const shifted = buildMatrixPastePatches("1", 2, 2, [["=B2*$C$1"]], {
      origin: { row: 0, col: 0 },
    });
    expect(shifted).toHaveLength(1);
    expect(shifted[0]!.op).toBe("set_formula");
    expect(shifted[0]!.formula).toBe("=D4*$C$1");

    // 无 origin（外部剪贴板或同址粘贴）保持原样，值与文本不变。
    const untouched = buildMatrixPastePatches("1", 2, 2, [["=B2"]], {});
    expect(untouched[0]!.formula).toBe("=B2");
    const valueOnly = buildMatrixPastePatches("1", 2, 2, [["=B2"]], {
      origin: { row: 0, col: 0 },
      valuesOnly: true,
    });
    expect(valueOnly[0]!.op).toBe("set_value");
  });
});

describe("WP-2.4a-2 缩放态命中与覆盖层像素换算", () => {
  it("缩放后 hitCell / rangeScreenRect 与行列几何保持一致", () => {
    const make = (zoom: number) =>
      new LayoutIndex({
        rowCount: 40,
        colCount: 12,
        colWidths: {},
        rowHeights: {},
        hiddenRows: [],
        hiddenCols: [],
        freezeRows: 0,
        freezeCols: 0,
        zoom,
      });

    const scaled = make(1.5);
    // 92px 默认列宽 × 1.5 = 138；表头宽 46（ROW_HEADER_WIDTH×1.5 取整）。
    const headerW = scaled.headerWidth;
    const headerH = scaled.headerHeight;
    const hit = scaled.hitCell(headerW + 140, headerH + 40, 0, 0);
    expect(hit).toEqual({ row: 1, col: 1 });
    expect(scaled.getColWidth(1)).toBe(138);
    const rect = scaled.cellScreenRect(1, 1, 0, 0);
    expect(rect.width).toBe(138);
    expect(rect.x).toBe(headerW + 138);

    // 缩放减半后，同样的屏幕点命中更靠后的行列（命中换算始终走当前缩放前缀）。
    scaled.setZoom(0.5);
    // 表头尺寸同样随缩放变化，命中点必须相对新表头换算。
    const halfHit = scaled.hitCell(
      scaled.headerWidth + 140,
      scaled.headerHeight + 40,
      0,
      0,
    );
    expect(halfHit).toEqual({ row: 3, col: 3 });
    expect(scaled.getColWidth(1)).toBe(46);
  });

  it("缩放锚定：先取锚点行列，再按新几何还原滚动偏移", () => {
    const layout = new LayoutIndex({
      rowCount: 200,
      colCount: 30,
      colWidths: {},
      rowHeights: {},
      hiddenRows: [],
      hiddenCols: [],
      freezeRows: 0,
      freezeCols: 0,
      zoom: 1.5,
    });
    const anchorRow = layout.rowAtY(480);
    const anchorCol = layout.colAtX(276);
    const oldTop = layout.rowTop(anchorRow);
    const oldLeft = layout.colLeft(anchorCol);

    layout.setZoom(0.75);
    // 锚点行列不变，滚动偏移按新缩放等比缩小（内容不跳动）。
    expect(layout.rowTop(anchorRow)).toBe(Math.round(oldTop / 2));
    expect(layout.colLeft(anchorCol)).toBe(Math.round(oldLeft / 2));
  });
});

describe("WP-2.4b 交互 P1（公式 Point Mode / 数据验证拦截 / 行高自适应）", () => {
  it("F4 循环切换最后一个公式引用的绝对/相对模式", () => {
    expect(toggleFormulaRefAbsolute("=B2*C1")).toBe("=B2*$C$1");
    expect(toggleFormulaRefAbsolute("=B2*$C$1")).toBe("=B2*C$1");
    expect(toggleFormulaRefAbsolute("=B2*C$1")).toBe("=B2*$C1");
    expect(toggleFormulaRefAbsolute("=B2*$C1")).toBe("=B2*C1");
    // 非公式文本与无引用公式原样返回。
    expect(toggleFormulaRefAbsolute("普通文本")).toBe("普通文本");
    expect(toggleFormulaRefAbsolute("=SUM(")).toBe("=SUM(");
  });

  it("数据验证拦截：非选项值被拒绝、空值与无规则放行", () => {
    const rules = [
      {
        sheetId: "1",
        range: { startRow: 0, startCol: 0, endRow: 3, endCol: 0 },
        options: ["进行中", "已完成"],
      },
    ];
    expect(findDataValidationViolation(rules, "1", 1, 0, "已完成")).toBeNull();
    const blocked = findDataValidationViolation(rules, "1", 1, 0, "已取消");
    expect(blocked?.options).toEqual(["进行中", "已完成"]);
    // 空值放行（允许清除单元格）；规则外单元格放行；其他工作表放行。
    expect(findDataValidationViolation(rules, "1", 1, 0, "")).toBeNull();
    expect(findDataValidationViolation(rules, "1", 9, 0, "已取消")).toBeNull();
    expect(findDataValidationViolation(rules, "1", 1, 3, "已取消")).toBeNull();
    expect(findDataValidationViolation(rules, "2", 1, 0, "已取消")).toBeNull();
    // 首尾空格按 trim 后比较。
    expect(findDataValidationViolation(rules, "1", 0, 0, " 进行中 ")).toBeNull();
  });
});


describe("WP-2.4b-2 拖拽边缘 Auto-scroll", () => {
  it("按指针到视口边缘的距离给出成比例的滚动增量，中心区域为 0", () => {
    const viewport = { width: 640, height: 420 };
    expect(computeAutoScrollDelta({ x: 320, y: 210 }, viewport)).toEqual({ dx: 0, dy: 0 });

    const left = computeAutoScrollDelta({ x: 4, y: 210 }, viewport);
    expect(left.dx).toBeLessThan(0);
    expect(Math.abs(left.dx)).toBeLessThanOrEqual(14);
    expect(left.dy).toBe(0);

    const right = computeAutoScrollDelta({ x: 638, y: 210 }, viewport);
    expect(right.dx).toBeGreaterThan(0);
    expect(Math.abs(right.dx)).toBeLessThanOrEqual(14);

    const corner = computeAutoScrollDelta({ x: 632, y: 416 }, viewport);
    expect(corner.dx).toBeGreaterThan(0);
    expect(corner.dy).toBeGreaterThan(0);

    // 越靠边缘增量越大。
    const nearEdge = computeAutoScrollDelta({ x: 615, y: 210 }, viewport);
    expect(right.dx).toBeGreaterThanOrEqual(nearEdge.dx);
  });
});

describe("WP-2.4B-3 图表数据源彩框", () => {
  it("选中图表时按数据源区域绘制琥珀金虚线彩框", () => {
    const styles: XlsxStyleDef[] = [];
    const cells: XlsxCell[] = [textCell(0, 0, "1", 0)];
    const state = buildState({ styles, cells });
    (state as { chartSourceRange?: { startRow: number; startCol: number; endRow: number; endCol: number } | null }).chartSourceRange = {
      startRow: 0,
      startCol: 0,
      endRow: 3,
      endCol: 2,
    };
    const rec = render(state);
    expect(rec.strokes.some((s2) => s2.style === "#B58A2E" && s2.width === 2)).toBe(true);
  });
});

describe("WP-2.4B-4 浮动图表随滚与 8 向手柄", () => {
  it("0.5×/1×/2× 缩放与滚动下图表世界坐标换算与网格几何严格同步、反算无漂移", () => {
    const layout = new LayoutIndex({
      rowCount: 200,
      colCount: 40,
      freezeRows: 1,
      freezeCols: 1,
    });
    const anchorRow = 8;
    const anchorCol = 5;
    for (const zoom of [0.5, 1, 2]) {
      layout.setZoom(zoom);
      const scrollLeft = 260;
      const scrollTop = 180;
      const metrics = {
        headerWidth: layout.headerWidth,
        headerHeight: layout.headerHeight,
        freezeWidth: layout.freezeWidth,
        freezeHeight: layout.freezeHeight,
        scrollLeft,
        scrollTop,
      };
      const world = {
        x: layout.colLeft(anchorCol),
        y: layout.rowTop(anchorRow),
        width: 380,
        height: 240,
      };
      const chartRect = chartViewportRect(world, metrics);
      const cellRect = layout.cellScreenRect(anchorRow, anchorCol, scrollLeft, scrollTop);
      // 与 Canvas 同一换算真源：图表左上角与锚定单元格左上角像素一致。
      expect(chartRect.x).toBeCloseTo(cellRect.x, 6);
      expect(chartRect.y).toBeCloseTo(cellRect.y, 6);

      // 滚动 120/70 px：图表与网格同步位移，不产生漂移。
      const scrolled = chartViewportRect(world, {
        ...metrics,
        scrollLeft: scrollLeft + 120,
        scrollTop: scrollTop + 70,
      });
      const scrolledCell = layout.cellScreenRect(
        anchorRow,
        anchorCol,
        scrollLeft + 120,
        scrollTop + 70,
      );
      expect(scrolled.x).toBeCloseTo(scrolledCell.x, 6);
      expect(scrolled.y).toBeCloseTo(scrolledCell.y, 6);
      expect(scrolled.x).toBeCloseTo(chartRect.x - 120, 6);
      expect(scrolled.y).toBeCloseTo(chartRect.y - 70, 6);

      // 视口像素反算世界坐标 = 拖拽落盘闭环（可与 chartViewportRect 互逆）。
      const back = chartViewportToWorld({ x: scrolled.x, y: scrolled.y }, {
        headerWidth: metrics.headerWidth,
        headerHeight: metrics.headerHeight,
        freezeWidth: metrics.freezeWidth,
        freezeHeight: metrics.freezeHeight,
        scrollLeft: metrics.scrollLeft + 120,
        scrollTop: metrics.scrollTop + 70,
      });
      expect(back.x).toBeCloseTo(world.x, 6);
      expect(back.y).toBeCloseTo(world.y, 6);
    }
  });

  it("冻结象限内的图表不随滚动位移，表头偏移由 LayoutIndex 统一提供", () => {
    const layout = new LayoutIndex({ rowCount: 60, colCount: 20, freezeRows: 2, freezeCols: 2 });
    const frozen = { x: layout.colLeft(1), y: layout.rowTop(1), width: 300, height: 200 };
    const metrics = {
      headerWidth: layout.headerWidth,
      headerHeight: layout.headerHeight,
      freezeWidth: layout.freezeWidth,
      freezeHeight: layout.freezeHeight,
      scrollLeft: 0,
      scrollTop: 0,
    };
    const before = chartViewportRect(frozen, metrics);
    const after = chartViewportRect(frozen, {
      ...metrics,
      scrollLeft: 640,
      scrollTop: 480,
    });
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    // 冻结区图表位置 = 表头 + 世界坐标（不扣滚动）。
    expect(before.x).toBeCloseTo(metrics.headerWidth + frozen.x, 6);
    expect(before.y).toBeCloseTo(metrics.headerHeight + frozen.y, 6);
  });

  it("8 向手柄按 240×160 ~ 820×620 约束改尺寸与位置，拖动标题栏不越出原点", () => {
    const base = { x: 100, y: 80, width: 380, height: 240 };
    expect(resizeChartRect(base, "e", 60, 0)).toEqual({ x: 100, y: 80, width: 440, height: 240 });
    expect(resizeChartRect(base, "e", 1000, 0)).toEqual({
      x: 100,
      y: 80,
      width: CHART_MAX_WIDTH,
      height: 240,
    });
    expect(resizeChartRect(base, "e", -1000, 0)).toEqual({
      x: 100,
      y: 80,
      width: CHART_MIN_WIDTH,
      height: 240,
    });
    // 左边手柄：宽度变化同时改 x，使右边界保持不动。
    expect(resizeChartRect(base, "w", 60, 0)).toEqual({ x: 160, y: 80, width: 320, height: 240 });
    // 上边手柄：高度变化同时改 y，下边界保持不动。
    expect(resizeChartRect(base, "n", 0, 40)).toEqual({ x: 100, y: 120, width: 380, height: 200 });
    expect(resizeChartRect(base, "se", 900, 900)).toEqual({
      x: 100,
      y: 80,
      width: CHART_MAX_WIDTH,
      height: CHART_MAX_HEIGHT,
    });
    expect(resizeChartRect(base, "nw", -1000, -1000)).toEqual({
      x: 0,
      y: 0,
      // 先钳到 820×620，再按「右/下边界不动」回收到原点内。
      width: 480,
      height: 320,
    });
    // 越界到原点时收缩尺寸而不是让 x/y 变负。
    expect(resizeChartRect({ x: 0, y: 0, width: 300, height: 200 }, "nw", -100, -100)).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
    expect(moveChartRect({ x: 5, y: 6, width: 300, height: 200 }, -50, -60)).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
  });
});

describe("WP-2.4B-5 公式 Point Mode 与全表查找", () => {
  it("引用在光标位插入、区间 F4 整体切换、跨表限定前缀", () => {
    // 光标位插入（越界落末尾，插入后光标停在引用之后）
    expect(insertFormulaReference("=SUM()", "B2:C3", 5)).toEqual({
      text: "=SUM(B2:C3)",
      caret: 10,
    });
    expect(insertFormulaReference("=A1+", "B2", 0)).toEqual({ text: "B2=A1+", caret: 2 });
    expect(insertFormulaReference("=A1", "B2", 99)).toEqual({ text: "=A1B2", caret: 5 });

    // A1:B3 作为整体循环：A1:B3 → $A$1:$B$3 → A$1:B$3 → $A1:$B3 → A1:B3
    expect(toggleFormulaRefAbsolute("=SUM(A1:B3)")).toBe("=SUM($A$1:$B$3)");
    expect(toggleFormulaRefAbsolute("=SUM($A$1:$B$3)")).toBe("=SUM(A$1:B$3)");
    expect(toggleFormulaRefAbsolute("=SUM(A$1:B$3)")).toBe("=SUM($A1:$B3)");
    expect(toggleFormulaRefAbsolute("=SUM($A1:$B3)")).toBe("=SUM(A1:B3)");
    // 跨表前缀原地保留；函数名不被误判为引用；只切换最后一个引用。
    expect(toggleFormulaRefAbsolute("=SUM(Sheet2!A1:B3)")).toBe("=SUM(Sheet2!$A$1:$B$3)");
    expect(toggleFormulaRefAbsolute("=SUM('My Sheet'!A1:B3)")).toBe(
      "=SUM('My Sheet'!$A$1:$B$3)",
    );
    expect(toggleFormulaRefAbsolute("=LOG10(A1)")).toBe("=LOG10($A$1)");
    expect(toggleFormulaRefAbsolute("=A1+SUM(B2:C3)")).toBe("=A1+SUM($B$2:$C$3)");

    // 跨表引用限定前缀：普通表名不加引号，含空格/单引号按 Excel 规则转义。
    expect(formatSheetQualifier("预算")).toBe("预算!");
    expect(formatQualifiedFormulaRef("汇总", "A1")).toBe("汇总!A1");
    expect(formatSheetQualifier("My Sheet")).toBe("'My Sheet'!");
    expect(formatQualifiedFormulaRef("O'Brien", "A1")).toBe("'O''Brien'!A1");
  });

  it("权威分块查找：1200 行工作表命中数与全表实际一致，不受未加载区域影响", async () => {
    interface FakeCell {
      row: number;
      col: number;
      text: string;
    }
    const rows = 1200;
    const cols = 40;
    const cells: FakeCell[] = [{ row: 0, col: 0, text: "预算科目" }];
    for (let r = 0; r < rows; r += 100) {
      cells.push({ row: r, col: 3, text: `机关${r}` });
    }
    // 超过 5000 行上限的命中不得计入（沿用既有常量）。
    cells.push({ row: FIND_MAX_ROWS + 100, col: 0, text: "机关越界" });
    const readRange = async (
      startRow: number,
      endRow: number,
      startCol: number,
      endCol: number,
    ): Promise<FakeCell[]> =>
      cells.filter(
        (cell) =>
          cell.row >= startRow &&
          cell.row <= endRow &&
          cell.col >= startCol &&
          cell.col <= endCol,
      );
    const hits = await findMatchingCellsAuthoritative({
      query: "机关",
      maxRow: rows + 10,
      maxCol: cols,
      rowChunk: 250,
      readRange,
    });
    const expected = cells
      .filter((cell) => cell.row <= Math.min(rows + 9, FIND_MAX_ROWS - 1))
      .filter((cell) => cell.col < FIND_MAX_COLS && cell.text.includes("机关"))
      .sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
      .map((cell) => ({ row: cell.row, col: cell.col }));
    expect(hits).toEqual(expected);
    expect(hits).toHaveLength(12);
    // 第 1100 行（远超首屏 200 行 tile）的命中必须存在——这正是旧实现跳项的根因。
    expect(hits[hits.length - 1]).toEqual({ row: 1100, col: 3 });
    expect(hits.some((hit) => hit.row === 0)).toBe(true);
    // 分块边界重复返回不产生重复命中。
    const duplicated = await findMatchingCellsAuthoritative({
      query: "机关",
      maxRow: rows,
      maxCol: cols,
      rowChunk: 250,
      readRange,
    });
    expect(new Set(duplicated.map((hit) => `${hit.row}:${hit.col}`)).size).toBe(duplicated.length);
    // 空查询直接返回空集，不触发任何读取。
    let reads = 0;
    const empty = await findMatchingCellsAuthoritative({
      query: "   ",
      maxRow: rows,
      maxCol: cols,
      readRange: async (...args) => {
        reads += 1;
        return readRange(...args);
      },
    });
    expect(empty).toEqual([]);
    expect(reads).toBe(0);
  });
});

describe("WP-2.5B Ribbon 命令（筛选 CSV / 汇总行）", () => {
  it("筛选 CSV：按筛选条件排除隐藏行，保留 RFC-4180 转义与 UTF-8 BOM", () => {
    const matrix = [
      ["科目", "金额"],
      ["收入", "1,200"],
      ["支出", "300"],
      ["", ""],
    ];
    const csv = serializeMatrixToCsv(matrix);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual(["科目,金额", '收入,"1,200"', "支出,300"]);

    // 第 3 行被筛选隐藏后不再导出
    const hidden = new Set([2]);
    expect(serializeMatrixToCsv(matrix, hidden).slice(1).split("\r\n")).toEqual([
      "科目,金额",
      '收入,"1,200"',
    ]);

    // 行级筛选判定：任一筛选列的值不在允许集合内即隐藏
    const filters = new Map<number, ReadonlySet<string>>([[0, new Set(["收入"])]]);
    expect(rowMatchesFilters((col) => matrix[1]![col] ?? "", filters)).toBe(true);
    expect(rowMatchesFilters((col) => matrix[2]![col] ?? "", filters)).toBe(false);
  });

  it("插入汇总行：末行写「合计」标签与 SUBTOTAL(9,…) 公式，首列不重复求和", () => {
    const colLetter = (col: number) => String.fromCharCode(65 + col);
    const patches = buildTotalRowPatches({
      sheetId: "1",
      targetRow: 5,
      startCol: 0,
      endCol: 2,
      dataStartRow: 1,
      lastDataRow: 4,
      numericCols: [0, 1, 2],
      colLetter,
    });
    // 首列放「合计」标签，其余数值列各一条 SUBTOTAL(9,…)
    expect(patches).toHaveLength(3);
    expect(patches[0]).toMatchObject({
      sheetId: "1",
      row: 5,
      col: 0,
      op: "set_value",
      value: { kind: "text", value: "合计" },
    });
    expect(patches[1]).toMatchObject({
      row: 5,
      col: 1,
      op: "set_formula",
      formula: "=SUBTOTAL(9,B2:B5)",
    });
    expect(patches[2]).toMatchObject({
      row: 5,
      col: 2,
      op: "set_formula",
      formula: "=SUBTOTAL(9,C2:C5)",
    });
  });
});

describe("WP-2.5C 复制为 Markdown", () => {
  it("转义竖线/折叠换行、排除筛选隐藏行并保留表头分隔行", () => {
    const matrix = [
      ["项目", "金额"],
      ["A|B", "1,200"],
      ["多行\n文本", "300"],
    ];
    expect(serializeMatrixToMarkdown(matrix).split("\n")).toEqual([
      "| 项目 | 金额 |",
      "| --- | --- |",
      "| A\\|B | 1,200 |",
      "| 多行 文本 | 300 |",
    ]);
    // 筛选隐藏行整行排除（分隔行仍跟随首行）
    expect(serializeMatrixToMarkdown(matrix, new Set([2])).split("\n")).toEqual([
      "| 项目 | 金额 |",
      "| --- | --- |",
      "| A\\|B | 1,200 |",
    ]);
    expect(serializeMatrixToMarkdown([])).toBe("");
  });
});

// covers: BR-DE-DATA-004
describe("XlsxProposalSummary（WP-3.3 提案变更摘要）", () => {
  it("折叠单元格/样式补丁并统计格数", () => {
    const summary = summarizeXlsxProposalChanges({
      ops: [
        {
          opKind: "cellPatches",
          sheetId: "1",
          patches: [{ op: "set_value" }, { op: "set_formula" }, { op: "set_style" }],
        },
      ],
      touchedSheets: ["1"],
    });
    expect(summary.tags).toContain("数据 3 格");
    expect(summary.cellCount).toBe(2);
    expect(summary.styleCellCount).toBe(1);
    expect(summary.items.map((item) => item.kind)).toEqual(["styles", "cells"]);
  });

  it("合并增量为正/负时给出增减标签", () => {
    const summary = summarizeXlsxProposalChanges({
      ops: [
        { opKind: "mergeDelta", sheetId: "1", beforeMerges: [{}], afterMerges: [{}, {}] },
        { opKind: "mergeDelta", sheetId: "2", beforeMerges: [{}, {}], afterMerges: [{}] },
      ],
    });
    expect(summary.tags).toContain("合并区");
    expect(summary.items[0].label).toBe("合并区 +1");
    expect(summary.items[1].label).toBe("合并区 -1");
    expect(summary.sheetIds).toEqual(["1", "2"]);
    expect(summary.hasStructuralOrLayout).toBe(true);
  });

  it("布局增量按字段折叠为图表/条件格式/冻结/筛选/页面设置标签", () => {
    const summary = summarizeXlsxProposalChanges({
      ops: [
        {
          opKind: "layoutDelta",
          sheetId: "1",
          after: {
            colWidths: { "0": 18 },
            freezeRow: 1,
            freezeCol: 0,
            autoFilterRef: "A1:D20",
            charts: [{ id: "c1" }],
            conditionalFormats: [{ sqref: "B2:B9" }],
            dataValidations: [{ sqref: "C2:C9" }],
            pageSetup: { orientation: "landscape" },
            tabColor: "#C24A2A",
          },
        },
      ],
    });
    expect(summary.tags).toEqual(
      expect.arrayContaining(["布局", "冻结", "筛选", "图表", "条件格式", "数据验证"]),
    );
    const deletion = summarizeXlsxProposalChanges({
      ops: [
        {
          opKind: "layoutDelta",
          sheetId: "1",
          before: {
            charts: [{ id: "old-1" }, { id: "old-2" }],
            conditionalFormats: [{ sqref: "A1:A2" }],
            dataValidations: [{ sqref: "B1:B2" }],
            autoFilterRef: "A1:B5",
          },
          after: {
            charts: [],
            conditionalFormats: [],
            dataValidations: [],
            autoFilterRef: null,
          },
        },
      ],
    });
    expect(deletion.tags).toEqual(
      expect.arrayContaining(["图表", "条件格式", "数据验证", "筛选"]),
    );
    const deletionLabels = deletion.items.map((item) => item.label);
    expect(deletionLabels).toContain("图表 −2");
    expect(deletionLabels).toContain("条件格式 −1");
    expect(deletionLabels).toContain("数据验证 −1");
    expect(deletionLabels).toContain("筛选已清除");

    const labels = summary.items.map((item) => item.label);
    expect(labels).toContain("列宽 ×1");
    expect(labels).toContain("冻结 1 行 / 0 列");
    expect(labels).toContain("筛选区 A1:D20");
    expect(labels).toContain("图表 ×1");
    expect(labels).toContain("页面设置");
    expect(labels).toContain("标签颜色");
  });

  it("无 ops 时回退 patches，未知算子忽略", () => {
    const summary = summarizeXlsxProposalChanges({
      ops: [{ opKind: "unknownFutureOp" }],
      patches: [{ op: "set_value", sheetId: "1" }],
    });
    expect(summary.cellCount).toBe(1);
    expect(summary.tags).toContain("数据 1 格");
    expect(summary.items).toHaveLength(1); // 未知算子不产生 item，仅回退出的 cells
  });
});

// covers: BR-AG-STATE-003
describe("AssistTableParse（WP-3.4 局部 AI 结果解析）", () => {
  it("解析 TSV 并去除代码围栏", () => {
    const parsed = parseAssistTableText("```\n名称\t金额\nA\t1200\n```");
    expect(parsed.rows).toEqual([
      ["名称", "金额"],
      ["A", "1200"],
    ]);
    expect(parsed.lookedLikeTable).toBe(true);
    expect(stripAssistCodeFence("```tsv\na\tb\n```")).toBe("a\tb");
  });

  it("解析 Markdown 表格并丢弃分隔行/还原转义竖线", () => {
    const parsed = parseAssistTableText(
      "| 名称 | 备注 |\n| --- | --- |\n| A\\|B | 首行 |\n",
    );
    expect(parsed.rows).toEqual([
      ["名称", "备注"],
      ["A|B", "首行"],
    ]);
  });

  it("非表格纯文本按单列处理，空输入返回空矩阵", () => {
    expect(parseAssistTableText("只有一行说明").rows).toEqual([["只有一行说明"]]);
    expect(parseAssistTableText("   ").rows).toEqual([]);
    expect(parseAssistTableText("a\tb\nc\td", 1, 1).rows).toEqual([["a"]]);
  });
});

// covers: BR-ED-DATA-011
describe("buildRangeSvg（WP-3.4b 选区视觉导出）", () => {
  it("生成含转义文本、加粗与底色的 SVG", () => {
    const cells: Record<string, unknown> = {
      "0:0": {
        row: 0,
        col: 0,
        address: "A1",
        value: { kind: "text", value: "<A&B>" },
        styleIndex: 0,
      },
      "1:0": { row: 1, col: 0, address: "A2", value: { kind: "number", value: 42 } },
    };
    const source = { getCell: (r: number, c: number) => cells[`${r}:${c}`] as never };
    const out = buildRangeSvg(
      source,
      { startRow: 0, startCol: 0, endRow: 1, endCol: 1 },
      {
        colWidths: [100, 80],
        rowHeights: [24, 24],
        styles: [{ bold: true, bgColor: "#FFF2CC" }],
        merges: [],
      },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.svg).toContain("<svg");
    expect(out.svg).toContain('viewBox="0 0 180 48"');
    expect(out.svg).toContain("&lt;A&amp;B&gt;");
    expect(out.svg).toContain('font-weight="700"');
    expect(out.svg).toContain('fill="#FFF2CC"');
    expect(out.width).toBe(180);
    expect(out.height).toBe(48);
  });

  it("合并区只绘制锚格并跨列合并宽度", () => {
    const cells: Record<string, unknown> = {
      "0:0": { row: 0, col: 0, address: "A1", value: { kind: "text", value: "标题" } },
      "0:1": { row: 0, col: 1, address: "B1", value: { kind: "text", value: "不应出现" } },
    };
    const source = { getCell: (r: number, c: number) => cells[`${r}:${c}`] as never };
    const out = buildRangeSvg(
      source,
      { startRow: 0, startCol: 0, endRow: 0, endCol: 1 },
      {
        colWidths: [100, 80],
        rowHeights: [24],
        merges: [{ startRow: 0, startCol: 0, endRow: 0, endCol: 1, refA1: "A1:B1" }],
      },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.svg).toContain('width="180.00"');
    expect(out.svg).toContain("标题");
    expect(out.svg).not.toContain("不应出现");
  });

  it("超过上限时等比缩放", () => {
    const source = { getCell: () => undefined as never };
    const out = buildRangeSvg(
      source,
      { startRow: 0, startCol: 0, endRow: 0, endCol: 1 },
      { colWidths: [1000, 1000], rowHeights: [100], maxWidth: 500 },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.width).toBeLessThanOrEqual(500);
    expect(out.height).toBeLessThanOrEqual(25);
    const oversized = buildRangeSvg(
      source,
      { startRow: 0, startCol: 0, endRow: 1, endCol: 1 },
      { colWidths: [100, 100], rowHeights: [20, 20], maxCells: 3 },
    );
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) expect(oversized.reason).toContain("超过视觉导出上限");
  });
});
