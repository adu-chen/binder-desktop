import { describe, expect, it } from "vitest";
import { LayoutIndex } from "./model/LayoutIndex";
import { SheetDataModel } from "./model/TileCache";
import { formatCellForCanvas } from "./model/NumFmtEngine";
import {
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
  buildReplaceAllPatches,
  collectColumnFilterValues,
  computeHiddenRowsForFilters,
  findMatchingCells,
  isRangeTilesLoaded,
  resolveSortTarget,
  serializeSheetToCsv,
} from "./interaction/SheetDataOps";
import { extractChartSeries } from "../components/ed/sheet/overlays/FloatingChartLayer";
import { evaluateConditionalFormats, rangeContainsCell } from "./model/ConditionalFormatting";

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
