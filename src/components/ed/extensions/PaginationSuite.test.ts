import { describe, expect, it } from "vitest";
import { pageContentHeight } from "../../../store/edViewPrefsStore";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import {
  lineFragmentHeights,
  gapHeightBeforePosition,
  isPaginationSettledTransaction,
  isNaturalLineReset,
  isParagraphEligibleForNaturalLineSplit,
  mapPageBreakPlan,
  normalizeRenderedPositionY,
  paginationKey,
  samePlan,
  sameBreaks,
  shouldRebuildPageGapDecorations,
  shouldMeasurePagination,
  paginationMeasureDelay,
  samePageGeometry,
  shouldRenderPageBreak,
  diffExtents,
  diffExtentsWithoutPageGaps,
  PAGE_GEOMETRY,
  type PageBreakPlan,
} from "./Pagination";
import {
  createPaginationFlowPlanner,
  type RenderedFlowBlock,
} from "../../../documentLayout/editorAdapter";
import type { DocumentLayoutMetadata } from "../../../documentLayout/semantics";
import {
  computeClientViewportRect,
  computeClampedViewportScrollTop,
  computeViewportAnchorScrollDelta,
  estimatePointerActivatedCaretRect,
  isRenderedRectInsideViewport,
  normalizeViewportPixelsPerScrollPixel,
  shouldArmPointerActivatedInputScroll,
  shouldApplyViewportAnchorCorrection,
  shouldSuppressPaginatedSelectionScroll,
  shouldSuppressPointerActivatedInputScroll,
} from "./paginationViewportAnchor";
import { clampZoom, stepZoom, formatZoom, ZOOM } from "../zoom";

function computePageBreaks(blockHeights: number[], budget: number): PageBreakPlan {
  const planner = createPaginationFlowPlanner(budget);
  blockHeights.forEach((height, index) => {
    planner.append({
      blockPos: index,
      kind: "atomic",
      fragments: [{
        pos: index,
        height,
        kind: "block",
        blockPos: index,
        lineIndex: 0,
        lineCount: 1,
      }],
    });
  });
  return planner.finish();
}

// Migrated intact from src/components/ed/extensions/Pagination.test.ts
{
// covers: BR-ED-DATA-003
// 切页判定纯逻辑（PI-ED-06 页高修复版）：块级不切分，累计超页高在块前换页；每页携带页尾补足 fill；
// 不变量：非溢出页 used + fill = 预算（每页视觉高度恒等所选纸张内容区，#8 修复）；末页 lastFill 撑满。
// 纯逻辑与 DOM 测量解耦（测量属视觉层，jsdom 无布局不可单测，真机验收）。
describe("Pagination · computePageBreaks (BR-ED-DATA-003 · PI-ED-06)", () => {
  it("空序列 → 无缝 + 末页满补", () => {
    expect(computePageBreaks([], 1000)).toEqual({ breaks: [], lastFill: 1000 });
  });

  it("全部块放得下一页 → 无缝，末页补足余量", () => {
    expect(computePageBreaks([300, 300, 300], 1000)).toEqual({ breaks: [], lastFill: 100 });
  });

  it("累计恰好等于页高不换页（用 > 而非 >=），fill=0", () => {
    // 500+500=1000 = 页高；第三块溢出 → 缝@2，页1 fill=0；末页 500 → lastFill=500
    expect(computePageBreaks([500, 500, 500], 1000)).toEqual({
      breaks: [{ id: "pg-2", pos: 2, kind: "block", fill: 0 }],
      lastFill: 500,
    });
  });

  it("页高不变量：非溢出页 used + fill = 预算（#8 核心修复断言）", () => {
    const heights = [600, 600, 600, 400, 300];
    const budget = 1000;
    const plan = computePageBreaks(heights, budget);
    // 重放：按缝切分各页，校验每页 used+fill=budget（末页 used+lastFill=budget）
    let page: number[] = [];
    let bi = 0;
    for (let i = 0; i < heights.length; i++) {
      if (bi < plan.breaks.length && plan.breaks[bi].pos === i) {
        const used = page.reduce((a, b) => a + b, 0);
        expect(used + plan.breaks[bi].fill).toBe(budget);
        page = [];
        bi += 1;
      }
      page.push(heights[i]);
    }
    const lastUsed = page.reduce((a, b) => a + b, 0);
    expect(lastUsed + plan.lastFill).toBe(budget);
  });

  it("首块永不换页（首块超页高也不在其前插缝）", () => {
    const plan = computePageBreaks([1500, 100], 1000);
    expect(plan.breaks).toEqual([{ id: "pg-2", pos: 1, kind: "block", fill: 0 }]); // 页1 超预算 → fill 钳 0
    expect(plan.lastFill).toBe(900);
    expect(computePageBreaks([1500], 1000)).toEqual({ breaks: [], lastFill: 0 }); // 超页末页不补负
  });

  it("单块高于整页 → 独占其页且 fill=0（溢出不补负）", () => {
    const plan = computePageBreaks([400, 2000, 300], 1000);
    expect(plan.breaks).toEqual([
      { id: "pg-2", pos: 1, kind: "block", fill: 600 }, // 页1: 400 → 补 600
      { id: "pg-3", pos: 2, kind: "block", fill: 0 }, // 页2: 2000 超预算 → 钳 0
    ]);
    expect(plan.lastFill).toBe(700); // 末页 300 → 补 700
  });

  it("fill 保留小数，避免逐页取整形成累计漂移", () => {
    const plan = computePageBreaks([600.4, 600], 1000);
    expect(plan.breaks[0].fill).toBeCloseTo(399.6);
    expect(plan.lastFill).toBe(400);
  });

  it("页高 ≤ 0（异常/未布局）→ 空方案，安全兜底", () => {
    expect(computePageBreaks([500, 500], 0)).toEqual({ breaks: [], lastFill: 0 });
    expect(computePageBreaks([500], -10)).toEqual({ breaks: [], lastFill: 0 });
  });

  it("A4 内容高度常量为正（几何自洽）", () => {
    expect(pageContentHeight(PAGE_GEOMETRY)).toBeGreaterThan(0);
  });
});

// covers: BR-ED-DATA-003
// 方案近似比较：0.5px 亚像素容差消测量抖动；Decoration 身份只由缝数/位置决定。
describe("Pagination · samePlan", () => {
  const base: PageBreakPlan = {
    breaks: [{ id: "pg-2", pos: 20, kind: "block", fill: 100 }],
    lastFill: 50,
  };

  it("完全相同 → true；0.5px 容差内 → true", () => {
    expect(samePlan(base, {
      breaks: [{ id: "changed-id", pos: 20, kind: "block", fill: 100 }],
      lastFill: 50,
    })).toBe(true);
    expect(samePlan(base, {
      breaks: [{ id: "pg-2", pos: 20, kind: "block", fill: 100.5 }],
      lastFill: 49.5,
    })).toBe(true);
  });

  it("fill 差超容差 / position 或 kind 不同 / 缝数不同 → false", () => {
    expect(samePlan(base, {
      breaks: [{ id: "pg-2", pos: 20, kind: "block", fill: 100.6 }],
      lastFill: 50,
    })).toBe(false);
    expect(samePlan(base, {
      breaks: [{ id: "pg-2", pos: 21, kind: "block", fill: 100 }],
      lastFill: 50,
    })).toBe(false);
    expect(samePlan(base, {
      breaks: [{ id: "pg-2", pos: 20, kind: "paragraph-line", fill: 100 }],
      lastFill: 50,
    })).toBe(false);
    expect(samePlan(base, { breaks: [], lastFill: 50 })).toBe(false);
  });

  it("仅末页补白变化：完整方案不同，但普通分页缝保持相同", () => {
    const next: PageBreakPlan = {
      breaks: [{ id: "pg-2", pos: 20, kind: "block", fill: 100 }],
      lastFill: 42,
    };
    expect(samePlan(base, next)).toBe(false);
    expect(sameBreaks(base, next)).toBe(true);
    expect(shouldRebuildPageGapDecorations(base, next)).toBe(false);
  });

  it("只有分页位置改变时重建普通分页缝，fill 改走稳定 DOM CSS 变量", () => {
    expect(shouldRebuildPageGapDecorations(base, {
      breaks: [{ id: "pg-2", pos: 21, kind: "block", fill: 100 }], lastFill: 50,
    })).toBe(true);
    expect(shouldRebuildPageGapDecorations(base, {
      breaks: [{ id: "pg-2", pos: 20, kind: "block", fill: 103 }], lastFill: 50,
    })).toBe(false);
    expect(sameBreaks(base, {
      breaks: [{ id: "pg-2", pos: 20, kind: "block", fill: 999 }], lastFill: 0,
    })).toBe(true);
  });
});

// covers: BR-ED-DATA-003
describe("Pagination · position plan transaction mapping", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "paragraph+" },
      paragraph: { content: "text*" },
      text: {},
    },
  });
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, schema.text("abcd")),
    schema.node("paragraph", null, schema.text("ef")),
  ]);
  const base: PageBreakPlan = {
    breaks: [
      { id: "pg-2", pos: 3, kind: "paragraph-line", fill: 20 },
      { id: "pg-3", pos: 6, kind: "block", fill: 30 },
    ],
    lastFill: 40,
  };

  it("断点前插入时 plan 与 side:-1 widget 同步后移", () => {
    const state = EditorState.create({ schema, doc });
    expect(mapPageBreakPlan(base, state.tr.insertText("X", 1))).toEqual({
      breaks: [
        { id: "pg-2", pos: 4, kind: "paragraph-line", fill: 20 },
        { id: "pg-3", pos: 7, kind: "block", fill: 30 },
      ],
      lastFill: 40,
    });
  });

  it("恰在断点插入时 assoc=-1 保持断点在新增内容之前", () => {
    const state = EditorState.create({ schema, doc });
    const mapped = mapPageBreakPlan(base, state.tr.insertText("X", 3));
    expect(mapped.breaks[0].pos).toBe(3);
  });

  it("删除覆盖行间断点时安全丢弃，后续 Block 断点继续映射", () => {
    const state = EditorState.create({ schema, doc });
    expect(mapPageBreakPlan(base, state.tr.delete(2, 4))).toEqual({
      breaks: [{ id: "pg-2", pos: 4, kind: "block", fill: 30 }],
      lastFill: 40,
    });
  });
});

// covers: BR-ED-DATA-003
// 分页输出本身不可回灌为测量输入，否则打开大文档会形成重排正反馈。
describe("Pagination · measurement invalidation", () => {
  it("真实行尾测量只撤下段内页缝，Block 物理分页始终保留", () => {
    expect(shouldRenderPageBreak({ kind: "block" }, true)).toBe(true);
    expect(shouldRenderPageBreak({ kind: "paragraph-line" }, true)).toBe(false);
    expect(shouldRenderPageBreak({ kind: "paragraph-line" }, false)).toBe(true);
  });

  it("仅分页方案提交不会触发下一轮测量", () => {
    expect(shouldMeasurePagination({
      wasEnabled: true,
      enabled: true,
      docChanged: false,
      geometryChanged: false,
    })).toBe(false);
  });

  it("仅内容、启用或纸张几何变化触发测量", () => {
    expect(shouldMeasurePagination({ wasEnabled: false, enabled: true, docChanged: false, geometryChanged: false })).toBe(true);
    expect(shouldMeasurePagination({ wasEnabled: true, enabled: true, docChanged: true, geometryChanged: false })).toBe(true);
    expect(shouldMeasurePagination({ wasEnabled: true, enabled: true, docChanged: false, geometryChanged: true })).toBe(true);
    expect(shouldMeasurePagination({ wasEnabled: true, enabled: true, docChanged: false, geometryChanged: false, layoutReset: true })).toBe(true);
  });

  it("内容输入、首次启用、几何和载入重置均在下一可用测量帧结算", () => {
    expect(paginationMeasureDelay({
      wasEnabled: true,
      enabled: true,
      docChanged: true,
      geometryChanged: false,
    })).toBe(0);
    expect(paginationMeasureDelay({
      wasEnabled: false,
      enabled: true,
      docChanged: false,
      geometryChanged: false,
    })).toBe(0);
    expect(paginationMeasureDelay({
      wasEnabled: true,
      enabled: true,
      docChanged: false,
      geometryChanged: true,
    })).toBe(0);
    expect(paginationMeasureDelay({
      wasEnabled: true,
      enabled: true,
      docChanged: false,
      geometryChanged: false,
      layoutReset: true,
    })).toBe(0);
    expect(paginationMeasureDelay({
      wasEnabled: true,
      enabled: true,
      docChanged: false,
      geometryChanged: false,
    })).toBeNull();
  });

  it("首轮测量只有显式 settled meta 才能揭示 BDocx", () => {
    const schema = new Schema({
      nodes: {
        doc: { content: "text*" },
        text: {},
      },
    });
    const state = EditorState.create({ schema });
    expect(isPaginationSettledTransaction(state.tr)).toBe(false);
    expect(isPaginationSettledTransaction(
      state.tr.setMeta(paginationKey, { settled: true }),
    )).toBe(true);
  });
});

describe("Pagination · layout configuration", () => {
  it("相同纸张几何不应触发重复重置", () => {
    expect(samePageGeometry(
      { width: 794, height: 1123, marginX: 76, marginY: 60, gap: 28 },
      { width: 794, height: 1123, marginX: 76, marginY: 60, gap: 28 },
    )).toBe(true);
  });

  it("任一纸张几何字段变化都必须重新分页", () => {
    expect(samePageGeometry(
      { width: 794, height: 1123, marginX: 76, marginY: 60, gap: 28 },
      { width: 1123, height: 794, marginX: 76, marginY: 60, gap: 28 },
    )).toBe(false);
  });
});

// covers: BR-ED-DATA-003
// 位置差分法（页高修复二轮）：块高=相邻 top 差（含塌陷后真实间距），Σ=精确渲染跨度；
// 旧求和法对塌陷 margin 重复计数导致页偏矮的回归防线。
describe("Pagination · diffExtents（位置差分）", () => {
  it("相邻 top 差分 + 末块 bottom+marginBottom", () => {
    // 三块：top=0/100/250，末块 bottom=300、mb=12 → [100,150,62]
    expect(diffExtents([0, 100, 250], 300, 12)).toEqual([100, 150, 62]);
  });
  it("Σ差分 = 总跨度 + 末 margin（塌陷不重复计数的不变量）", () => {
    const tops = [0, 80, 200, 330];
    const hs = diffExtents(tops, 400, 10);
    expect(hs.reduce((a, b) => a + b, 0)).toBe(400 - 0 + 10);
  });
  it("空/单块边界", () => {
    expect(diffExtents([], 0, 0)).toEqual([]);
    expect(diffExtents([50], 120, 8)).toEqual([78]);
  });
  it("乱序防御：负差钳 0", () => {
    expect(diffExtents([100, 50], 60, 0)).toEqual([0, 10]);
  });
});

// covers: BR-ED-DATA-003
// 分页重测量稳定性：从当前可见树读取 gap 高度并扣除，不能先隐藏/恢复可见分页缝。
describe("Pagination · diffExtentsWithoutPageGaps", () => {
  it("扣除一个分页缝后恢复连续内容坐标", () => {
    const blocks = [
      { pos: 0, endPos: 10, top: 0, bottom: 100 },
      { pos: 10, endPos: 20, top: 100, bottom: 200 },
      { pos: 20, endPos: 30, top: 350, bottom: 450 },
      { pos: 30, endPos: 40, top: 450, bottom: 530 },
    ];
    expect(diffExtentsWithoutPageGaps(blocks, [{ id: "pg-2", pos: 20, height: 150 }], 10))
      .toEqual([100, 100, 100, 90]);
  });

  it("多个分页缝按 position 累计扣除，输入数组顺序不影响结果", () => {
    const blocks = [
      { pos: 0, endPos: 10, top: 0, bottom: 50 },
      { pos: 10, endPos: 20, top: 150, bottom: 220 },
      { pos: 20, endPos: 30, top: 220, bottom: 280 },
      { pos: 30, endPos: 40, top: 500, bottom: 560 },
    ];
    const gaps = [
      { id: "pg-3", pos: 30, height: 220 },
      { id: "pg-2", pos: 10, height: 100 },
    ];
    expect(diffExtentsWithoutPageGaps(blocks, gaps, 0)).toEqual([50, 70, 60, 60]);
  });

  it("段落内部行间 gap 会从本 Block bottom 和后续 Block 坐标同时扣除", () => {
    const blocks = [
      { pos: 0, endPos: 100, top: 0, bottom: 250 },
      { pos: 100, endPos: 200, top: 250, bottom: 330 },
    ];
    const gaps = [{ id: "pg-2", pos: 50, height: 150 }];
    expect(diffExtentsWithoutPageGaps(blocks, gaps, 0)).toEqual([100, 80]);
  });

  it("同 position bias 与 side:-1 对齐：top/行首包含 gap，Block bottom 排除下一块 gap", () => {
    const gaps = [{ id: "pg-2", pos: 10, height: 150 }];
    expect(gapHeightBeforePosition(gaps, 10, "before")).toBe(0);
    expect(gapHeightBeforePosition(gaps, 10, "after")).toBe(150);
    expect(normalizeRenderedPositionY(250, 10, "after", gaps)).toBe(100);
    expect(normalizeRenderedPositionY(100, 10, "before", gaps)).toBe(100);
  });

  it("无分页缝时等价于普通位置差分", () => {
    const blocks = [
      { pos: 0, endPos: 10, top: 20, bottom: 80 },
      { pos: 10, endPos: 20, top: 100, bottom: 180 },
    ];
    expect(diffExtentsWithoutPageGaps(blocks, [], 8)).toEqual(diffExtents([20, 100], 180, 8));
  });
});

// covers: BR-ED-DATA-003
describe("Pagination · natural paragraph line boundary", () => {
  const rect = (
    top: number,
    bottom: number,
    left: number,
    right: number,
  ) => ({
    top,
    bottom,
    left,
    right,
    width: right - left,
    height: bottom - top,
  });

  it("LTR 只有纵向进入下一行且横向回到行首才接受断点", () => {
    const previous = rect(10, 26, 610, 620);
    expect(isNaturalLineReset(previous, rect(36, 52, 80, 90), "ltr")).toBe(true);
    // 字号/上下标可能改变 top，但横向仍在本行继续，不能误判为自然换行。
    expect(isNaturalLineReset(previous, rect(14, 32, 624, 636), "ltr")).toBe(false);
    // 只有横向回退、纵向仍在同一行也不是合法行尾。
    expect(isNaturalLineReset(previous, rect(10, 26, 80, 90), "ltr")).toBe(false);
  });

  it("RTL 使用相反的水平回行方向验证", () => {
    const previous = rect(10, 26, 80, 90);
    expect(isNaturalLineReset(previous, rect(36, 52, 610, 620), "rtl")).toBe(true);
    expect(isNaturalLineReset(previous, rect(36, 52, 68, 78), "rtl")).toBe(false);
  });

  it("含 hardBreak 的段落不参与段内分页，避免短行或旧 widget 污染被当成自然行尾", () => {
    const schema = new Schema({
      nodes: {
        doc: { content: "paragraph+" },
        paragraph: { content: "(text | hardBreak | math)*" },
        math: { inline: true, atom: true, attrs: { display: { default: "inline" } } },
        hardBreak: { group: "inline", inline: true,attrs:{docxPageBreak:{default:false}} },
        text: {},
      },
    });
    expect(isParagraphEligibleForNaturalLineSplit(
      schema.node("paragraph", null, schema.text("纯文本自然换行")),
    )).toBe(true);
    expect(isParagraphEligibleForNaturalLineSplit(
      schema.node("paragraph", null, [
        schema.text("前半"),
        schema.node("hardBreak"),
        schema.text("后半"),
      ]),
    )).toBe(false);
    for (const display of ["inline", "block"]) {
      const paragraph = schema.node("paragraph", null, [
        schema.text("公式"), schema.node("math", { display }), schema.text("之后"),
      ]);
      expect(isParagraphEligibleForNaturalLineSplit(paragraph)).toBe(display === "inline");
    }
    expect(isParagraphEligibleForNaturalLineSplit(schema.node("paragraph",null,[schema.text("封面"),schema.node("hardBreak",{docxPageBreak:true}),schema.text("正文")]))).toBe(true);
  });
});
}
// Migrated intact from src/components/ed/extensions/paginationFlow.test.ts
{
function atomic(pos: number, height: number): RenderedFlowBlock {
  return {
    blockPos: pos,
    kind: "atomic",
    fragments: [{
      pos,
      height,
      kind: "block",
      blockPos: pos,
      lineIndex: 0,
      lineCount: 1,
    }],
  };
}

function paragraph(pos: number, heights: number[]): RenderedFlowBlock {
  return {
    blockPos: pos,
    kind: "paragraph",
    fragments: heights.map((height, lineIndex) => ({
      pos: pos + lineIndex,
      height,
      kind: lineIndex === 0 ? "block" : "paragraph-line",
      blockPos: pos,
      lineIndex,
      lineCount: heights.length,
    })),
  };
}

function plan(budget: number, blocks: RenderedFlowBlock[]) {
  const planner = createPaginationFlowPlanner(budget);
  blocks.forEach((block) => planner.append(block));
  return planner.finish();
}

// covers: BR-ED-DATA-003
describe("shared layout adapter · position 分页规划", () => {
  it("原子 Block 与旧规则等价，并保留精确满页语义", () => {
    expect(plan(100, [atomic(0, 60), atomic(10, 60)])).toEqual({
      breaks: [{ id: "pg-2", pos: 10, kind: "block", fill: 40 }],
      lastFill: 40,
    });
    expect(plan(100, [atomic(0, 50), atomic(10, 50)])).toEqual({
      breaks: [],
      lastFill: 0,
    });
  });

  it("段落在当前页保留所有能完整容纳的视觉行，断点使用下一行行首 position", () => {
    expect(plan(100, [atomic(0, 80), paragraph(100, [10, 10, 10, 10])])).toEqual({
      breaks: [{ id: "pg-2", pos: 102, kind: "paragraph-line", fill: 0 }],
      lastFill: 80,
    });
  });

  it("当前页只能再放一行时仍保留该行；一行都放不下才在段落前换页", () => {
    expect(plan(100, [atomic(0, 90), paragraph(100, [10, 10, 10, 10])])).toEqual({
      breaks: [{ id: "pg-2", pos: 101, kind: "paragraph-line", fill: 0 }],
      lastFill: 70,
    });
    expect(plan(100, [atomic(0, 95), paragraph(100, [10, 10])])).toEqual({
      breaks: [{ id: "pg-2", pos: 100, kind: "block", fill: 5 }],
      lastFill: 80,
    });
  });

  it("下一页只剩一行时不回退本可容纳的行，优先填满当前页", () => {
    expect(plan(100, [atomic(0, 40), paragraph(100, [20, 20, 20, 20])])).toEqual({
      breaks: [{ id: "pg-2", pos: 103, kind: "paragraph-line", fill: 0 }],
      lastFill: 80,
    });
  });

  it("2–3 行段落同样按剩余空间贪心拆分，不整段移页", () => {
    expect(plan(100, [atomic(0, 60), paragraph(100, [20, 20, 20])])).toEqual({
      breaks: [{ id: "pg-2", pos: 102, kind: "paragraph-line", fill: 0 }],
      lastFill: 80,
    });
  });

  it("长段落跨多页时每页均使用最大可容纳行数", () => {
    expect(plan(100, [paragraph(0, Array.from({ length: 10 }, () => 30))])).toEqual({
      breaks: [
        { id: "pg-2", pos: 3, kind: "paragraph-line", fill: 10 },
        { id: "pg-3", pos: 6, kind: "paragraph-line", fill: 10 },
        { id: "pg-4", pos: 9, kind: "paragraph-line", fill: 10 },
      ],
      lastFill: 70,
    });
  });

  it("单行高于整页时仍保证前进，溢出页 fill 钳为 0", () => {
    expect(plan(100, [paragraph(0, [150, 20, 20])])).toEqual({
      breaks: [{ id: "pg-2", pos: 1, kind: "paragraph-line", fill: 0 }],
      lastFill: 60,
    });
  });

  it("fill 保留小数且页面 id 按页序确定", () => {
    expect(plan(100, [atomic(0, 60.4), atomic(10, 60), atomic(20, 60)])).toEqual({
      breaks: [
        { id: "pg-2", pos: 10, kind: "block", fill: 39.6 },
        { id: "pg-3", pos: 20, kind: "block", fill: 40 },
      ],
      lastFill: 40,
    });
  });

  it("无效预算安全返回空方案；wouldOverflow 反映当前页余量", () => {
    expect(plan(0, [atomic(0, 50)])).toEqual({ breaks: [], lastFill: 0 });
    const planner = createPaginationFlowPlanner(100);
    expect(planner.wouldOverflow(101)).toBe(true);
    planner.append(atomic(0, 60));
    expect(planner.wouldOverflow(41)).toBe(true);
    expect(planner.wouldOverflow(40)).toBe(false);
  });
});
}

// Migrated intact from src/components/ed/extensions/paginationViewportAnchor.test.ts
{
describe("pagination viewport anchor", () => {
  it("分页缝把锚点向下推时，正向滚动补偿保持屏幕位置", () => {
    expect(computeViewportAnchorScrollDelta({
      beforeTop: 240,
      afterTop: 388,
      viewportPixelsPerScrollPixel: 1,
    })).toBe(148);
  });

  it("容器存在屏幕/滚动比例时按比例换算，内容 zoom 不直接参与计算", () => {
    expect(computeViewportAnchorScrollDelta({
      beforeTop: 200,
      afterTop: 250,
      viewportPixelsPerScrollPixel: 0.5,
    })).toBe(100);
  });

  it("无效比例安全回落为 1；亚像素噪声不写滚动", () => {
    expect(normalizeViewportPixelsPerScrollPixel(0)).toBe(1);
    expect(normalizeViewportPixelsPerScrollPixel(Number.NaN)).toBe(1);
    expect(shouldApplyViewportAnchorCorrection(0.5)).toBe(false);
    expect(shouldApplyViewportAnchorCorrection(0.51)).toBe(true);
  });

  it("补偿目标钳制在滚动容器合法范围", () => {
    expect(computeClampedViewportScrollTop({
      currentScrollTop: 100,
      delta: 40,
      scrollHeight: 1000,
      clientHeight: 400,
    })).toBe(140);
    expect(computeClampedViewportScrollTop({
      currentScrollTop: 590,
      delta: 40,
      scrollHeight: 1000,
      clientHeight: 400,
    })).toBe(600);
    expect(computeClampedViewportScrollTop({
      currentScrollTop: 10,
      delta: -40,
      scrollHeight: 1000,
      clientHeight: 400,
    })).toBe(0);
  });

  it("从 border rect 计算排除边框和滚动条的 client viewport", () => {
    expect(computeClientViewportRect({
      borderRect: {
        left: 10,
        right: 414,
        top: 20,
        bottom: 324,
        width: 404,
        height: 304,
      },
      offsetWidth: 202,
      offsetHeight: 152,
      clientLeft: 1,
      clientTop: 1,
      clientWidth: 200,
      clientHeight: 150,
    })).toEqual({
      left: 12,
      right: 412,
      top: 22,
      bottom: 322,
    });
  });

  it("光标与 viewport 同处屏幕坐标时，缩放不改变可见性判断", () => {
    expect(isRenderedRectInsideViewport(
      { left: 200, right: 200, top: 80, bottom: 98 },
      { left: 0, right: 400, top: 0, bottom: 300 },
    )).toBe(true);
    expect(isRenderedRectInsideViewport(
      { left: 100, right: 100, top: 40, bottom: 49 },
      { left: 0, right: 200, top: 0, bottom: 150 },
    )).toBe(true);
  });

  it("仅容忍 1px 亚像素误差，真实越界交回原生滚动", () => {
    const viewport = { left: 0, right: 400, top: 0, bottom: 300 };
    expect(isRenderedRectInsideViewport(
      { left: 20, right: 20, top: -0.5, bottom: 18 },
      viewport,
    )).toBe(true);
    expect(isRenderedRectInsideViewport(
      { left: 20, right: 20, top: -1.1, bottom: 18 },
      viewport,
    )).toBe(false);
    expect(isRenderedRectInsideViewport(
      { left: 20, right: 20, top: 285, bottom: 302 },
      viewport,
    )).toBe(false);
    expect(isRenderedRectInsideViewport(
      { left: -2, right: 0, top: 80, bottom: 98 },
      viewport,
    )).toBe(false);
  });

  it("只接管分页、已揭示、非 composition 的折叠文本光标", () => {
    const visible = {
      renderedRect: { left: 200, right: 200, top: 80, bottom: 98 },
      viewportRect: { left: 0, right: 400, top: 0, bottom: 300 },
    };
    expect(shouldSuppressPaginatedSelectionScroll({
      paginated: true,
      loading: false,
      composing: false,
      collapsedTextSelection: true,
      ...visible,
    })).toBe(true);
    expect(shouldSuppressPaginatedSelectionScroll({
      paginated: false,
      loading: false,
      composing: false,
      collapsedTextSelection: true,
      ...visible,
    })).toBe(false);
    expect(shouldSuppressPaginatedSelectionScroll({
      paginated: true,
      loading: true,
      composing: false,
      collapsedTextSelection: true,
      ...visible,
    })).toBe(false);
    expect(shouldSuppressPaginatedSelectionScroll({
      paginated: true,
      loading: false,
      composing: true,
      collapsedTextSelection: true,
      ...visible,
    })).toBe(false);
    expect(shouldSuppressPaginatedSelectionScroll({
      paginated: true,
      loading: false,
      composing: false,
      collapsedTextSelection: false,
      ...visible,
    })).toBe(false);
    expect(shouldSuppressPaginatedSelectionScroll({
      paginated: true,
      loading: false,
      composing: false,
      collapsedTextSelection: true,
      renderedRect: null,
      viewportRect: visible.viewportRect,
    })).toBe(false);
  });

  it("只在最终选区为单击折叠光标时建立指针激活周期", () => {
    const base = {
      button: 0,
      clickCount: 1,
      paginated: true,
      loading: false,
      collapsedTextSelection: true,
      activationPoint: { x: 200, y: 120 },
      viewportRect: { left: 0, right: 400, top: 0, bottom: 300 },
    };
    expect(shouldArmPointerActivatedInputScroll(base)).toBe(true);
    expect(shouldArmPointerActivatedInputScroll({ ...base, clickCount: 2 })).toBe(false);
    expect(shouldArmPointerActivatedInputScroll({ ...base, collapsedTextSelection: false })).toBe(false);
    expect(shouldArmPointerActivatedInputScroll({
      ...base,
      activationPoint: { x: 200, y: 320 },
    })).toBe(false);
  });

  it("用指针屏幕锚与Range相对位移估算缩放后的真实光标位置", () => {
    expect(estimatePointerActivatedCaretRect({
      activationPoint: { x: 200, y: 120 },
      activationRenderedRect: { left: 300, right: 300, top: 400, bottom: 436 },
      currentRenderedRect: { left: 316, right: 316, top: 448, bottom: 484 },
      renderedDeltaScale: 0.5,
    })).toEqual({
      left: 207.5,
      right: 208.5,
      top: 135,
      bottom: 153,
    });
  });

  it("激活周期内连续文档变化保持抑制，真实越界或用户滚动时释放", () => {
    const base = {
      scrollTopAtPointer: 480,
      currentScrollTop: 480,
      activationPoint: { x: 200, y: 120 },
      activationRenderedRect: { left: 300, right: 300, top: 400, bottom: 436 },
      renderedDeltaScale: 0.5,
      viewportRect: { left: 0, right: 400, top: 0, bottom: 300 },
    };
    expect(shouldSuppressPointerActivatedInputScroll({
      ...base,
      documentChangedSinceLastDecision: true,
      currentRenderedRect: { left: 300, right: 300, top: 400, bottom: 436 },
    })).toBe(true);
    expect(shouldSuppressPointerActivatedInputScroll({
      ...base,
      documentChangedSinceLastDecision: true,
      currentRenderedRect: { left: 304, right: 304, top: 400, bottom: 436 },
    })).toBe(true);
    expect(shouldSuppressPointerActivatedInputScroll({
      ...base,
      documentChangedSinceLastDecision: false,
      currentRenderedRect: { left: 304, right: 304, top: 400, bottom: 436 },
    })).toBe(false);
    expect(shouldSuppressPointerActivatedInputScroll({
      ...base,
      documentChangedSinceLastDecision: true,
      currentScrollTop: 482,
      currentRenderedRect: { left: 304, right: 304, top: 400, bottom: 436 },
    })).toBe(false);
    // 分页层内部补偿会把激活周期基线同步到新 scrollTop；相同位置随后继续输入仍受保护。
    expect(shouldSuppressPointerActivatedInputScroll({
      ...base,
      documentChangedSinceLastDecision: true,
      scrollTopAtPointer: 512,
      currentScrollTop: 512,
      currentRenderedRect: { left: 304, right: 304, top: 400, bottom: 436 },
    })).toBe(true);
    expect(shouldSuppressPointerActivatedInputScroll({
      ...base,
      documentChangedSinceLastDecision: true,
      currentRenderedRect: { left: 304, right: 304, top: 780, bottom: 816 },
    })).toBe(false);
  });
});
}

// Migrated intact from src/components/ed/zoom.test.ts
{
describe("ed/zoom · clampZoom", () => {
  it("区间内保留（规整 2 位小数）", () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(1.2)).toBe(1.2);
  });
  it("越界钳到 min/max", () => {
    expect(clampZoom(0.1)).toBe(ZOOM.min);
    expect(clampZoom(5)).toBe(ZOOM.max);
  });
  it("消 FP 漂移", () => {
    expect(clampZoom(0.7999999999)).toBe(0.8);
  });
  it("非有限 → 默认 100%", () => {
    expect(clampZoom(NaN)).toBe(ZOOM.default);
    expect(clampZoom(Infinity)).toBe(ZOOM.default);
  });
});

describe("ed/zoom · stepZoom", () => {
  it("放大/缩小一步且钳制", () => {
    expect(stepZoom(1, ZOOM.step)).toBe(1.1);
    expect(stepZoom(1, -ZOOM.step)).toBe(0.9);
  });
  it("连续步进无 FP 漂移", () => {
    let z = 1;
    for (let i = 0; i < 3; i++) z = stepZoom(z, -ZOOM.step);
    expect(z).toBe(0.7);
  });
  it("到达边界不越界", () => {
    expect(stepZoom(ZOOM.max, ZOOM.step)).toBe(ZOOM.max);
    expect(stepZoom(ZOOM.min, -ZOOM.step)).toBe(ZOOM.min);
  });
});

describe("ed/zoom · formatZoom", () => {
  it("格式化为百分比整数", () => {
    expect(formatZoom(1)).toBe("100%");
    expect(formatZoom(1.2)).toBe("120%");
    expect(formatZoom(0.5)).toBe("50%");
  });
});
}

// covers: BR-ED-DATA-003
// Shared core: capacity comes from the actual page variant, not a document-wide height.
describe("shared layout · page variants",()=>{
  it("default, even and first page capacities are applied to the same continuous flow",async()=>{
    const {planMeasuredPages}=await import("../../../documentLayout/engine");
    const blocks=Array.from({length:7},(_,i)=>({top:i*30,height:30,section:0}));
    const result=planMeasuredPages(blocks,[{contentHeight:100,evenContentHeight:60,firstContentHeight:30,forceBreak:false}],210,"variant-test");
    expect(result.slices.map(s=>s.end-s.start)).toEqual([30,60,90,30]);
    expect(result.slices.map(s=>s.start)).toEqual([0,30,90,180]);
  });
  it("model break after forces a page even while all contents otherwise fit",async()=>{
    const {planMeasuredPages}=await import("../../../documentLayout/engine");
    const result=planMeasuredPages([{top:0,height:10,breakAfter:true},{top:10,height:10}],[{contentHeight:100,forceBreak:false}],20,"cover");
    expect(result.slices.map(s=>[s.start,s.end])).toEqual([[0,10],[10,20]]);
    const inline=createPaginationFlowPlanner(100);
    inline.append({blockPos:0,endPos:12,kind:"paragraph",forcedLinePositions:[5],fragments:[{pos:0,height:20,kind:"block",blockPos:0,lineIndex:0,lineCount:2},{pos:6,height:20,kind:"paragraph-line",blockPos:0,lineIndex:1,lineCount:2}]});
    expect(inline.finish().breaks).toMatchObject([{pos:6,kind:"paragraph-line",fill:80}]);
  });
});

// covers: BR-ED-DATA-003
it("layout revisions reject stale commits and invalid stage transitions",async()=>{
  const {LayoutRun}=await import("../../../documentLayout/engine");const run=new LayoutRun();
  const old=run.begin(),current=run.begin();expect(run.advance(old,"Measuring")).toBe(false);
  expect(()=>run.advance(current,"Stable")).toThrow("DOC_LAYOUT_PHASE_INVALID");
  expect(run.advance(current,"Measuring")).toBe(true);expect(run.advance(current,"Planning")).toBe(true);expect(run.advance(current,"Stable")).toBe(true);
  run.cancel();expect(run.advance(current,"Failed")).toBe(false);
});
// covers: BR-ED-DATA-003
it("odd-section parity blanks are allocated before choosing subsequent even-page capacity",async()=>{
  const {planMeasuredPages}=await import("../../../documentLayout/engine");
  const blocks=[{top:0,height:20,section:0},...Array.from({length:5},(_,i)=>({top:20+i*30,height:30,section:1}))];
  const result=planMeasuredPages(blocks,[{contentHeight:100,forceBreak:false},{contentHeight:90,evenContentHeight:30,forceBreak:true,startType:"oddPage"}],170,"parity");
  expect(result.slices.map(s=>[s.start,s.end,s.pageNumber])).toEqual([[0,20,1],[20,20,2],[20,110,3],[110,140,4],[140,170,5]]);
});

// covers: BR-ED-DATA-003, BR-DOC-DATA-002
it("section edits retain linked header identity while preserving explicit empty first-page content",async()=>{
  const {updateSectionSettings,formatPageNumber,sectionsForBlockMarks,sectionSettings,projectPageSetup}=await import("../../../documentLayout/semantics");
  const {defaultPageSetup}=await import("../../../store/edViewPrefsStore");
  const header={part:"word/header.xml",text:"原页眉",pageNumber:false,watermark:null};
  const blank={...header,part:"word/first.xml",text:""};
  const section={id:"s0",startIndex:0,endIndex:0,settings:sectionSettings(defaultPageSetup()),pageWidth:11906,pageHeight:16838,headerDistance:720,footerDistance:720,titlePage:true,startType:"nextPage",pageNumberStart:1,pageNumberFormat:"lowerRoman",headers:{default:header,first:blank,even:null},footers:{default:null,first:null,even:null}};
  const setup={...defaultPageSetup(),layout:{schemaVersion:1 as const,evenAndOddHeaders:false,sections:[section,{...section,id:"s1",startIndex:1,endIndex:null}]}};
  const changed=updateSectionSettings(setup,"s0",{headerText:"新页眉",marginTopMm:32});
  expect(changed.layout?.sections.map(s=>s.headers.default?.text)).toEqual(["新页眉","新页眉"]);
  expect(changed.layout?.sections[1].headers.first?.text).toBe("");
  expect(changed.layout?.sections[1].settings.marginTopMm).toBe(25.4);
  expect(sectionsForBlockMarks(setup.layout,[{sectionEnd:"s0"},{},{}])).toEqual(["s0","s1","s1"]);
  expect(()=>sectionsForBlockMarks(setup.layout,[{},{}])).toThrow("DOC_LAYOUT_BOUNDARY_CONFLICT");
  expect(projectPageSetup(updateSectionSettings(changed,"s0",{watermark:"内部"}),"s1").watermark).toBe("内部");
  expect(formatPageNumber(4,"lowerRoman")).toBe("iv");expect(formatPageNumber(27,"upperLetter")).toBe("AA");
});

// covers: BR-ED-DATA-003
it("tight document line spacing is independent of glyph bounds above the paragraph box",()=>{
  const heights=lineFragmentHeights([-2,16.4,34.8],55.2);
  expect(heights).toHaveLength(3);for(const height of heights)expect(height).toBeCloseTo(18.4,8);
  expect(heights.reduce((sum,height)=>sum+height,0)).toBeCloseTo(55.2,8);
});

// covers: BR-ED-DATA-003, BR-PRV-DATA-002
it("a continuous change of paper size has one shared page-break decision", async () => {
  const { planMeasuredPages, sectionGeometries } = await import("../../../documentLayout/engine");
  const { sectionSettings } = await import("../../../documentLayout/semantics");
  const { defaultPageSetup } = await import("../../../store/edViewPrefsStore");
  const variants = { default: null, first: null, even: null };
  const section = { id: "s1", startIndex: 0, endIndex: 0, settings: sectionSettings(defaultPageSetup()),
    pageWidth: 11906, pageHeight: 16838, headerDistance: 720, footerDistance: 720, titlePage: false,
    startType: "nextPage", pageNumberStart: null, pageNumberFormat: "decimal", headers: variants, footers: variants };
  const metadata = { schemaVersion: 1 as const, evenAndOddHeaders: false, sections: [section, {
    ...section, id: "s2", startIndex: 1, endIndex: null, startType: "continuous", pageWidth: 16838, pageHeight: 11906,
  }] };
  const blocks = [{ top: 0, height: 100, section: 0 }, { top: 100, height: 100, section: 1 }];
  const layout = planMeasuredPages(blocks, sectionGeometries(metadata), 200, "mixed-paper", metadata);
  expect(layout.pages.map(p => [p.section, p.width, p.slice.start])).toEqual([[0, 11906 / 15, 0], [1, 16838 / 15, 100]]);
});

// covers: BR-ED-DATA-003
describe("Pagination · 垂直漂移与单栏跨页表头回归", () => {
  it("diffExtentsWithoutPageGaps 纳入首块 margin-top 并按块间缝 top/bottom 分离跨页外边距归属", () => {
    // 模拟真实 DOM 坐标：
    // - .ProseMirror content-box 顶边 = 100
    // - 首块 Heading1 margin-top = 16 -> top=116, bottom=156, margin-bottom=8 -> 下一块 top=164
    // - 第 2 块 top=164, bottom=220, margin-bottom=12 -> 分页缝 top=232, height=180 -> 分页缝 bottom=412
    // - 下一页首块 Heading2 margin-top=14 -> top=426, bottom=466, lastMarginBottom=10
    const heights = diffExtentsWithoutPageGaps(
      [
        { pos: 0, endPos: 10, top: 116, bottom: 156 },
        { pos: 10, endPos: 20, top: 164, bottom: 220 },
        { pos: 20, endPos: 30, top: 426, bottom: 466 },
      ],
      [{ id: "pg-2", pos: 20, height: 180, top: 232, bottom: 412 }],
      10,
      16,
    );
    // 第 1 页：首块 = 16 + (164-116) = 64；第 2 块 = 232 - 164 = 68；第 1 页总高 = 132 === 232 - 100
    expect(heights[0]).toBe(64);
    expect(heights[1]).toBe(68);
    expect(heights[0] + heights[1]).toBe(232 - 100);
    // 第 2 页：首块 = (426 - 412) + (466 - 426) + 10 = 14 + 40 + 10 = 64 === (466 + 10) - 412
    expect(heights[2]).toBe(64);
  });

  it("单栏跨页表格正确识别 repeatHeader 并从续页 fill 中扣除重复表头高度", () => {
    const planner = createPaginationFlowPlanner(100);
    planner.append({
      blockPos: 0,
      kind: "table",
      tableHeaderSignature: '[{"type":"tableRow"}]',
      fragments: [
        { pos: 0, height: 30, kind: "block", blockPos: 0, lineIndex: 0, lineCount: 4, rowHeader: true },
        { pos: 10, height: 40, kind: "table-row", blockPos: 0, lineIndex: 1, lineCount: 4 },
        { pos: 20, height: 40, kind: "table-row", blockPos: 0, lineIndex: 2, lineCount: 4 },
        { pos: 30, height: 20, kind: "table-row", blockPos: 0, lineIndex: 3, lineCount: 4 },
      ],
    });
    const plan = planner.finish();
    expect(plan.breaks).toHaveLength(1);
    expect(plan.breaks[0].kind).toBe("table-row");
    expect(plan.breaks[0].tableHeaderRows).toBe(1);
    expect(plan.breaks[0].fill).toBe(30); // 第 1 页：30 + 40 = 70 -> fill = 30
    expect(plan.lastFill).toBe(10); // 第 2 页：重复表头 30 + 行 40 + 行 20 = 90 -> lastFill = 10
  });
});

// covers: BR-ED-DATA-003
describe("Wave 3a · 分页性能三件套（FollowUpChain / paginationFastPath / prosemirrorPerf）", () => {
  it("FollowUpChain 放行有界收敛并在重复原因 >3 次或总轮次 >=6 时熔断", async () => {
    const { FollowUpChain, MAX_FOLLOW_UP_PASSES } = await import("../../../documentLayout/pagination-loop");
    const chain = new FollowUpChain();
    // 同一原因允许最多 3 次，第 4 次触发 repeat
    for (let i = 0; i < 3; i += 1) {
      expect(chain.request("break-convergence", 120)).toBe("run");
      chain.beginPass();
    }
    expect(chain.request("break-convergence", 120)).toBe("repeat");
    expect(chain.stops).toBe(1);

    // reset 后清零，达到 MAX_FOLLOW_UP_PASSES 触发 cap
    chain.reset();
    for (let i = 0; i < MAX_FOLLOW_UP_PASSES; i += 1) {
      expect(chain.request(`reason-${i}`, i)).toBe("run");
      chain.beginPass();
    }
    expect(chain.request("extra", 99)).toBe("cap");
  });

  it("paginationFastPath 精确识别单段行内文本编辑并按高度变化判定是否跳过全量重排", async () => {
    const { singleInlineEditIndex, canSkipSingleBlockRepagination } = await import("./paginationFastPath");
    const { Schema } = await import("@tiptap/pm/model");
    const { EditorState } = await import("@tiptap/pm/state");
    const schema = new Schema({
      nodes: {
        doc: { content: "block+" },
        paragraph: { group: "block", content: "text*" },
        heading: { group: "block", content: "text*" },
        text: { inline: true },
      },
    });
    const doc = schema.node("doc", null, [
      schema.node("heading", null, [schema.text("标题")]),
      schema.node("paragraph", null, [schema.text("第一段正文")]),
    ]);
    const state = EditorState.create({ doc });

    // 单段纯文本替换 → 命中索引 1
    const inlineTr = state.tr.insertText("增字", 6, 6);
    expect(singleInlineEditIndex(inlineTr)).toBe(1);

    // 拆段（改变顶层子块数）→ 返回 null
    const splitTr = state.tr.split(6);
    expect(singleInlineEditIndex(splitTr)).toBeNull();

    // 高度不变（误差 <= 0.5px）→ 跳过重排；高度变化 > 0.5px 或跨段分页缝 → 触发重排
    const el = {
      textContent: "第一段正文增字",
      querySelector: () => null,
      getBoundingClientRect: () => ({ height: 24.3 } as DOMRect),
    } as unknown as HTMLElement;
    const emptyPlan = { breaks: [], lastFill: 0 };
    expect(canSkipSingleBlockRepagination(el, 4, 12, { height: 24.0, empty: false }, emptyPlan)).toBe(true);
    expect(canSkipSingleBlockRepagination(el, 4, 12, { height: 48.0, empty: false }, emptyPlan)).toBe(false);
    const splitPlan = {
      breaks: [{ id: "b0", pos: 8, kind: "paragraph-line" as const, fill: 0 }],
      lastFill: 0,
    };
    expect(canSkipSingleBlockRepagination(el, 4, 12, { height: 24.0, empty: false }, splitPlan)).toBe(false);
  });

  it("prosemirrorPerf 在 120 段长文档上与 ProseMirror 原生 findIndex / forChild 100% 等价", async () => {
    const {
      installProseMirrorPerf,
      withOriginalFindIndex,
      withOriginalForChild,
    } = await import("./prosemirrorPerf");
    const { Schema } = await import("@tiptap/pm/model");
    const { Decoration, DecorationSet } = await import("@tiptap/pm/view");

    installProseMirrorPerf();
    const schema = new Schema({
      nodes: {
        doc: { content: "paragraph+" },
        paragraph: { group: "block", content: "text*" },
        text: { inline: true },
      },
    });
    const paras = Array.from({ length: 120 }, (_, i) =>
      schema.node("paragraph", null, [schema.text(`第${i}段测试正文内容`)]),
    );
    const doc = schema.node("doc", null, paras);

    // 1. Fragment.findIndex 逐边界抽样对比
    const fragment = doc.content as unknown as {
      size: number;
      findIndex(pos: number): { index: number; offset: number };
    };
    for (let pos = 0; pos <= fragment.size; pos += 7) {
      const fast = fragment.findIndex(pos);
      const orig = withOriginalFindIndex(() => fragment.findIndex(pos));
      expect(fast).toEqual(orig);
    }

    // 2. DecorationSet.forChild 混合节点装饰 + 行内装饰对比
    const decos: import("@tiptap/pm/view").Decoration[] = [];
    let offset = 0;
    for (let i = 0; i < doc.childCount; i += 1) {
      const child = doc.child(i);
      decos.push(Decoration.node(offset, offset + child.nodeSize, { class: "para-deco" }));
      if (i % 10 === 0) {
        decos.push(Decoration.inline(offset + 1, offset + 4, { class: "inline-hl" }));
      }
      offset += child.nodeSize;
    }
    const decoSet = DecorationSet.create(doc, decos);
    offset = 0;
    for (let i = 0; i < doc.childCount; i += 1) {
      const child = doc.child(i);
      const fastChild = (decoSet.forChild(offset, child) as import("@tiptap/pm/view").DecorationSet)
        .find()
        .map((d) => [d.from, d.to]);
      const origChild = withOriginalForChild(() =>
        (decoSet.forChild(offset, child) as import("@tiptap/pm/view").DecorationSet)
          .find()
          .map((d) => [d.from, d.to]),
      );
      expect(fastChild).toEqual(origChild);
      offset += child.nodeSize;
    }
  });
});

// covers: BR-ED-DATA-003
describe("ED-X-R-09 Phase 3 · 分页引擎浮动与浮层对象安全测量", () => {
  it("front/behind 浮层节点返回零占位单调区间，不因拖拽负偏移破坏分页高度计算", async () => {
    const { resolveLayoutAwareExtent } = await import("./Pagination");
    const overlay = resolveLayoutAwareExtent({
      wrapMode: "front",
      top: 40, // 拖拽上移到前一段上方
      bottom: 180,
      floatedChildBottom: null,
      lastBottom: 220,
      activeFloatBottom: 0,
    });
    expect(overlay.top).toBe(220);
    expect(overlay.bottom).toBe(220);
    expect(overlay.nextLastBottom).toBe(220);
  });

  it("square-left/right 浮动图片段落及伴随正文段落保留浮动底边高度，避免跨页截断", async () => {
    const { resolveLayoutAwareExtent } = await import("./Pagination");
    // 锚点段落自身因 float 塌缩（top=100, bottom=100），但内部浮动图片底边在 260
    const anchorPara = resolveLayoutAwareExtent({
      wrapMode: null,
      top: 100,
      bottom: 100,
      floatedChildBottom: 260,
      lastBottom: 100,
      activeFloatBottom: 0,
    });
    expect(anchorPara.bottom).toBe(260);
    expect(anchorPara.nextActiveFloatBottom).toBe(260);

    // 伴随右侧正文段落较短（top=100, bottom=160），测量底边扩展至浮动图底边 260
    const companionPara = resolveLayoutAwareExtent({
      wrapMode: null,
      top: 100,
      bottom: 160,
      floatedChildBottom: null,
      lastBottom: anchorPara.nextLastBottom,
      activeFloatBottom: anchorPara.nextActiveFloatBottom,
    });
    expect(companionPara.bottom).toBe(260);

    // 浮动图下方的新段落（top=270 >= 260）恢复正常测量并清空 activeFloatBottom
    const clearedPara = resolveLayoutAwareExtent({
      wrapMode: null,
      top: 270,
      bottom: 320,
      floatedChildBottom: null,
      lastBottom: companionPara.nextLastBottom,
      activeFloatBottom: companionPara.nextActiveFloatBottom,
    });
    expect(clearedPara.bottom).toBe(320);
    expect(clearedPara.nextActiveFloatBottom).toBe(0);
  });

  it("多栏节保留真实 columns=2，且短段整段换栏/换页避免产生段内负压缩页缝，整段右栏使用块级 placement", async () => {
    const { normalizeEditorLayoutMetadata } = await import("./Pagination");
    const variants = { default: null, first: null, even: null };
    const baseSettings = {
      paperSize: "A4" as const,
      orientation: "portrait" as const,
      marginTopMm: 25.4,
      marginRightMm: 25.4,
      marginBottomMm: 25.4,
      marginLeftMm: 25.4,
      columns: 2 as 1 | 2 | 3,
    };
    const meta = {
      schemaVersion: 1 as const,
      evenAndOddHeaders: false,
      sections: [
        {
          id: "section-0",
          startIndex: 0,
          endIndex: null,
          settings: baseSettings,
          pageWidth: 11906,
          pageHeight: 16838,
          headerDistance: 720,
          footerDistance: 720,
          titlePage: false,
          startType: "nextPage",
          pageNumberStart: null,
          pageNumberFormat: "decimal",
          headers: variants,
          footers: variants,
        },
      ],
    };
    expect(normalizeEditorLayoutMetadata(meta)?.sections[0].settings.columns).toBe(2);

    // 构造多段多栏流：每段 3 行 × 40px = 120px，18 段超出单页双栏容量 → 触发换页
    const planner = createPaginationFlowPlanner(930, meta);
    let pos = 0;
    for (let i = 0; i < 18; i += 1) {
      const startPos = pos;
      const endPos = pos + 30;
      planner.append({
        blockPos: startPos,
        endPos,
        sectionId: "section-0",
        kind: "paragraph",
        fragments: [
          { pos: startPos, height: 40, kind: "block", blockPos: startPos, lineIndex: 0, lineCount: 3 },
          { pos: startPos + 10, height: 40, kind: "paragraph-line", blockPos: startPos, lineIndex: 1, lineCount: 3 },
          { pos: startPos + 20, height: 40, kind: "paragraph-line", blockPos: startPos, lineIndex: 2, lineCount: 3 },
        ],
      });
      pos = endPos;
    }
    const plan = planner.finish();
    // 1) 真实双栏必须产生右栏块级 placements（inline=false, dx > 0）
    expect((plan.placements ?? []).some((p) => !p.inline && p.dx > 0)).toBe(true);
    // 2) 多栏换页全部落在块边界（block），不产生会触发 CSS 零高度钳位的 paragraph-line 页缝
    expect(plan.breaks.length).toBeGreaterThan(0);
    expect(plan.breaks.every((b) => b.kind === "block")).toBe(true);
  });

  it("syncPageBackdropsToRealGaps 按真实分页缝 DOM 闭环校准纸张、页眉与页脚位置，消除跨页累积漂移", async () => {
    const { syncPageBackdropsToRealGaps } = await import("./Pagination");
    const makeEl = (dataset: Record<string, string>, rect?: Partial<DOMRect>) => ({
      dataset,
      style: { top: "", height: "" },
      getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, ...rect } as DOMRect),
    });
    const p0 = makeEl({ rmPageIndex: "0" });
    const p1 = makeEl({ rmPageIndex: "1" });
    const h1 = makeEl({ rmPageIndex: "1", rmStripKind: "header" });
    const f0 = makeEl({ rmPageIndex: "0", rmStripKind: "footer" });
    // 模拟第 0 页因表格跨页缝实际比标称 1123px 多出 45px（gutter top=1268, bottom=1296，相对 root top=100）
    const gutter = makeEl({}, { top: 1268, bottom: 1296, left: 0, right: 794, width: 794, height: 28 });
    const root = {
      offsetWidth: 794,
      getBoundingClientRect: () => ({ top: 100, bottom: 2500, left: 0, right: 794, width: 794, height: 2400 } as DOMRect),
      querySelectorAll: (sel: string) => {
        if (sel === ".rm-page-gap-gutter") return [gutter];
        if (sel === ".rm-page-backdrop[data-rm-page-index]") return [p0, p1];
        if (sel === "[data-rm-strip-kind][data-rm-page-index]") return [h1, f0];
        return [];
      },
    } as unknown as HTMLElement;

    const synced = syncPageBackdropsToRealGaps(root, {
      breaks: [],
      lastFill: 0,
      pages: [
        { index: 0, number: 1, isFirstInSection: true, header: null, footer: null, width: 794, height: 1123, left: 96, right: 96, top: 96, bottom: 96, headerDistance: 48, footerDistance: 48, section: 0, displayNumber: "1", slice: { start: 0, end: 900, section: 0 } },
        { index: 1, number: 2, isFirstInSection: false, header: null, footer: null, width: 794, height: 1123, left: 96, right: 96, top: 96, bottom: 96, headerDistance: 48, footerDistance: 48, section: 0, displayNumber: "2", slice: { start: 900, end: 1800, section: 0 } },
      ],
    });
    expect(synced).toBe(true);
    // 第 0 页贴合真实 gutter top (1268 - 100 = 1168)
    expect(p0.style.top).toBe("0.00px");
    expect(p0.style.height).toBe("1168.00px");
    expect(f0.style.top).toBe("1120.00px"); // 1168 - 48
    // 第 1 页紧接真实 gutter bottom (1296 - 100 = 1196)，绝不与第 0 页漂移错位
    expect(p1.style.top).toBe("1196.00px");
    expect(h1.style.top).toBe("1244.00px"); // 1196 + 48

    // 异常超长拉伸守卫：当上游流把单页拉到 2200px（远超 1123 * 1.18 = 1325px）时，单页纸张钳位在 1325px 内
    const runawayGutter = makeEl({}, { top: 2300, bottom: 2328, left: 0, right: 794, width: 794, height: 28 });
    const runawayRoot = {
      offsetWidth: 794,
      getBoundingClientRect: () => ({ top: 100, bottom: 3600, left: 0, right: 794, width: 794, height: 3500 } as DOMRect),
      querySelectorAll: (sel: string) => {
        if (sel === ".rm-page-gap-gutter") return [runawayGutter];
        if (sel === ".rm-page-backdrop[data-rm-page-index]") return [p0, p1];
        if (sel === "[data-rm-strip-kind][data-rm-page-index]") return [h1, f0];
        return [];
      },
    } as unknown as HTMLElement;
    expect(syncPageBackdropsToRealGaps(runawayRoot, {
      breaks: [],
      lastFill: 0,
      pages: [
        { index: 0, number: 1, isFirstInSection: true, header: null, footer: null, width: 794, height: 1123, left: 96, right: 96, top: 96, bottom: 96, headerDistance: 48, footerDistance: 48, section: 0, displayNumber: "1", slice: { start: 0, end: 900, section: 0 } },
        { index: 1, number: 2, isFirstInSection: false, header: null, footer: null, width: 794, height: 1123, left: 96, right: 96, top: 96, bottom: 96, headerDistance: 48, footerDistance: 48, section: 0, displayNumber: "2", slice: { start: 900, end: 1800, section: 0 } },
      ],
    })).toBe(true);
    expect(p0.style.height).toBe(`${Math.round(1123 * 1.18).toFixed(2)}px`);
  });

  // covers: BR-ED-DATA-003
  it("双栏纵向节末尾含零高度分节符转横向节时，断点精准落在横向节首块且不与上一节末段同页；双行合并表头正确上报 tableHeaderRows=2", () => {
    const variants = { default: null, first: null, even: null };
    const metadata: DocumentLayoutMetadata = {
      schemaVersion: 1,
      evenAndOddHeaders: false,
      sections: [
        {
          id: "section-0",
          startIndex: 0,
          endIndex: 2,
          pageWidth: 11906,
          pageHeight: 16838,
          headerDistance: 720,
          footerDistance: 720,
          titlePage: false,
          startType: "nextPage",
          pageNumberStart: null,
          pageNumberFormat: "decimal",
          headers: variants,
          footers: variants,
          settings: {
            paperSize: "A4",
            orientation: "portrait",
            marginTopMm: 25.4,
            marginRightMm: 21.2,
            marginBottomMm: 25.4,
            marginLeftMm: 21.2,
            columns: 2,
          },
        },
        {
          id: "section-1",
          startIndex: 3,
          endIndex: null,
          pageWidth: 16838,
          pageHeight: 11906,
          headerDistance: 600,
          footerDistance: 600,
          titlePage: false,
          startType: "nextPage",
          pageNumberStart: null,
          pageNumberFormat: "decimal",
          headers: variants,
          footers: variants,
          settings: {
            paperSize: "A4",
            orientation: "landscape",
            marginTopMm: 19.05,
            marginRightMm: 19.05,
            marginBottomMm: 19.05,
            marginLeftMm: 19.05,
            columns: 1,
          },
        },
      ],
    };
    const planner = createPaginationFlowPlanner(930, metadata);
    // section-0 末段（pos=100, height=130） + 零高度 Section break paragraph（pos=200, height=0）
    planner.append({
      blockPos: 100,
      endPos: 200,
      kind: "paragraph",
      sectionId: "section-0",
      fragments: [{ pos: 100, height: 130, kind: "block", blockPos: 100, lineIndex: 0, lineCount: 1 }],
    });
    planner.append({
      blockPos: 200,
      endPos: 202,
      kind: "atomic",
      sectionId: "section-0",
      fragments: [{ pos: 200, height: 0, kind: "block", blockPos: 200, lineIndex: 0, lineCount: 1 }],
    });
    // section-1 首段（pos=202, 横向节）
    planner.append({
      blockPos: 202,
      endPos: 260,
      kind: "paragraph",
      sectionId: "section-1",
      fragments: [{ pos: 202, height: 40, kind: "block", blockPos: 202, lineIndex: 0, lineCount: 1 }],
    });
    // section-1 内跨页表格，前两行合并为一个逻辑表头片段（tableHeaderRowCount=2）
    planner.append({
      blockPos: 260,
      endPos: 900,
      kind: "table",
      sectionId: "section-1",
      tableHeaderRowCount: 2,
      tableHeaderSignature: '[{"h":1},{"h":2}]',
      fragments: [
        { pos: 260, height: 80, kind: "block", blockPos: 260, lineIndex: 0, lineCount: 6, rowHeader: true },
        { pos: 350, height: 160, kind: "table-row", blockPos: 260, lineIndex: 1, lineCount: 6 },
        { pos: 450, height: 160, kind: "table-row", blockPos: 260, lineIndex: 2, lineCount: 6 },
        { pos: 550, height: 160, kind: "table-row", blockPos: 260, lineIndex: 3, lineCount: 6 },
        { pos: 650, height: 160, kind: "table-row", blockPos: 260, lineIndex: 4, lineCount: 6 },
        { pos: 750, height: 160, kind: "table-row", blockPos: 260, lineIndex: 5, lineCount: 6 },
      ],
    });

    const plan = planner.finish();
    // 第 1 页纵向（width≈794），第 2 页起横向（width≈1123）
    expect(plan.pages?.length).toBeGreaterThanOrEqual(3);
    expect(plan.pages![0]!.width).toBeLessThan(900);
    expect(plan.pages![1]!.width).toBeGreaterThan(1000);
    // 节边界断点必须精确落在 section-1 首块 pos=202，而不是零高度分节块 pos=200 或上节末段 pos=100
    expect(plan.breaks[0]!.pos).toBe(202);
    // 跨页表格断点必须上报完整的 2 行合并表头
    const tableBreak = plan.breaks.find((b) => b.kind === "table-row");
    expect(tableBreak).toBeTruthy();
    expect(tableBreak?.tableHeaderRows).toBe(2);

    // 多栏分页缝（带负 margin-top: -compression）还原上一页末块高度时必须加回 compression，
    // 确保连续多页（含页末 margin-bottom 与页首 margin-top）高度严格守恒、不归零。
    const multiColHeights = diffExtentsWithoutPageGaps(
      [
        { pos: 0, endPos: 10, top: 300, bottom: 420 }, // 第 1 页左栏末块（自然 300..420，高 120）
        { pos: 10, endPos: 20, top: 420, bottom: 540 }, // 第 1 页右栏末块（自然 420..540，margin-bottom=10 → 550）
        { pos: 20, endPos: 30, top: 744, bottom: 864 }, // 第 2 页左栏首块（pg-2: top=550-120=430, h=300 → bottom=730, margin-top=14 → 744）
        { pos: 30, endPos: 40, top: 864, bottom: 984 }, // 第 2 页右栏末块（自然 864..984，高 120）
        { pos: 40, endPos: 50, top: 1124, bottom: 1244 }, // 第 3 页首块（pg-3: top=984-160=824, h=300 → bottom=1124）
      ],
      [
        { id: "pg-2", pos: 20, height: 300, top: 430, bottom: 730, compression: 120 },
        { id: "pg-3", pos: 40, height: 300, top: 824, bottom: 1124, compression: 160 },
      ],
      0,
      0,
    );
    expect(multiColHeights).toEqual([120, 130, 134, 120, 120]);
  });

  // covers: BR-ED-DATA-003
  it("页底 front/behind 浮层锚点若剩余页高不足以容纳浮层底边，整体推进到下一页防跨缝垂落，且不改变后续正文重叠流高", () => {
    const planner = createPaginationFlowPlanner(400);
    // 前置内容占 320px，本页仅余 80px
    planner.append({
      blockPos: 0,
      endPos: 50,
      kind: "atomic",
      fragments: [{ pos: 0, height: 320, kind: "block", blockPos: 0, lineIndex: 0, lineCount: 1 }],
    });
    // 锚点段自身仅高 20px，但携带 240px 高的 front 浮层图（240 > 80）→ 必须整体换到第 2 页
    planner.append({
      blockPos: 50,
      endPos: 80,
      kind: "atomic",
      overlayVisualHeight: 240,
      fragments: [{ pos: 50, height: 20, kind: "block", blockPos: 50, lineIndex: 0, lineCount: 1 }],
    });
    // 紧随其后的伴随说明段（高 40px）仍正常流在锚点段后（不额外扣 240px 占高）
    planner.append({
      blockPos: 80,
      endPos: 120,
      kind: "atomic",
      fragments: [{ pos: 80, height: 40, kind: "block", blockPos: 80, lineIndex: 0, lineCount: 1 }],
    });
    const plan = planner.finish();
    expect(plan.breaks).toHaveLength(1);
    expect(plan.breaks[0]!.pos).toBe(50);
    // 第 2 页实际流高仅 20 + 40 = 60px，末页补白 = 400 - 60 = 340px
    expect(plan.lastFill).toBeCloseTo(340, 1);
  });

  // covers: BR-ED-DATA-003
  it("F2 协同（Wave 2）：首块为独立 coverPage 且未设 slot=first 时，默认开启首页不同（封面页零页眉/零页脚，正文页眉页码从第 2 页起显示）", async () => {
    const { hasStandaloneCoverPage, resolveEffectiveLayoutMetadataForDoc } = await import("./Pagination");
    const defaultHeader = { text: "Q3 业务复盘汇报", pageNumber: false, borderRule: true };
    const defaultFooter = { text: "", pageNumber: true, borderRule: false };
    const baseMeta = {
      schemaVersion: 1 as const,
      evenAndOddHeaders: false,
      sections: [
        {
          id: "s0",
          startIndex: 0,
          endIndex: null,
          settings: {
            paperSize: "A4" as const,
            orientation: "portrait" as const,
            marginTopMm: 25.4,
            marginRightMm: 25.4,
            marginBottomMm: 25.4,
            marginLeftMm: 25.4,
            columns: 1 as const,
          },
          pageWidth: 11906,
          pageHeight: 16838,
          headerDistance: 720,
          footerDistance: 720,
          titlePage: false,
          startType: "nextPage" as const,
          pageNumberStart: 1,
          pageNumberFormat: "decimal" as const,
          headers: { default: defaultHeader, first: null, even: null },
          footers: { default: defaultFooter, first: null, even: null },
        },
      ],
    };

    const fakeCoverDoc = {
      childCount: 2,
      child: (idx: number) =>
        idx === 0
          ? { type: { name: "coverPage" }, attrs: { breakAfter: true } }
          : { type: { name: "paragraph" }, attrs: {} },
    } as unknown as import("@tiptap/pm/model").Node;

    expect(hasStandaloneCoverPage(fakeCoverDoc)).toBe(true);
    const effective = resolveEffectiveLayoutMetadataForDoc(fakeCoverDoc, baseMeta);
    expect(effective?.sections[0]?.titlePage).toBe(true);

    const planner = createPaginationFlowPlanner(900, effective);
    planner.append({
      blockPos: 0,
      endPos: 10,
      kind: "atomic",
      breakAfter: true,
      fragments: [{ pos: 0, height: 600, kind: "block", blockPos: 0, lineIndex: 0, lineCount: 1 }],
    });
    planner.append({
      blockPos: 10,
      endPos: 30,
      kind: "atomic",
      fragments: [{ pos: 10, height: 120, kind: "block", blockPos: 10, lineIndex: 0, lineCount: 1 }],
    });
    const plan = planner.finish();
    expect(plan.pages).toHaveLength(2);
    // 第 1 页（封面页）抑制正文 default 页眉与页脚
    expect(plan.pages![0]!.header).toBeNull();
    expect(plan.pages![0]!.footer).toBeNull();
    // 第 2 页（正文首页）正常渲染正文 default 页眉与页脚
    expect(plan.pages![1]!.header?.text).toBe("Q3 业务复盘汇报");
    expect(plan.pages![1]!.footer?.pageNumber).toBe(true);

    // 若显式设置了 slot="first" 页眉，封面页仍保留用户指定的首页内容
    const explicitFirstMeta = {
      ...baseMeta,
      sections: [
        {
          ...baseMeta.sections[0]!,
          headers: { default: defaultHeader, first: { text: "机密封面页眉", pageNumber: false }, even: null },
        },
      ],
    };
    const effectiveFirst = resolveEffectiveLayoutMetadataForDoc(fakeCoverDoc, explicitFirstMeta);
    const plannerFirst = createPaginationFlowPlanner(900, effectiveFirst);
    plannerFirst.append({
      blockPos: 0,
      endPos: 10,
      kind: "atomic",
      breakAfter: true,
      fragments: [{ pos: 0, height: 600, kind: "block", blockPos: 0, lineIndex: 0, lineCount: 1 }],
    });
    plannerFirst.append({
      blockPos: 10,
      endPos: 30,
      kind: "atomic",
      fragments: [{ pos: 10, height: 120, kind: "block", blockPos: 10, lineIndex: 0, lineCount: 1 }],
    });
    const planFirst = plannerFirst.finish();
    expect(planFirst.pages![0]!.header?.text).toBe("机密封面页眉");
    expect(planFirst.pages![1]!.header?.text).toBe("Q3 业务复盘汇报");

    // 无封面页的普通文档不受影响，第 1 页正常渲染 default 页眉页脚
    const normalDoc = {
      childCount: 1,
      child: () => ({ type: { name: "paragraph" }, attrs: {} }),
    } as unknown as import("@tiptap/pm/model").Node;
    expect(hasStandaloneCoverPage(normalDoc)).toBe(false);
    expect(resolveEffectiveLayoutMetadataForDoc(normalDoc, baseMeta)?.sections[0]?.titlePage).toBe(false);

    // W-1 收敛单测：含封面文档在工具栏显式关闭 titlePage: false（titlePageExplicit: true）时，
    // 渲染层不得覆写显式 false，画布第 1 页正常显示页眉/页脚，与 UDE / 导出三端 100% 一致
    const explicitOffMeta = {
      ...baseMeta,
      sections: [
        {
          ...baseMeta.sections[0]!,
          titlePage: false,
          titlePageExplicit: true,
        },
      ],
    };
    const effectiveOff = resolveEffectiveLayoutMetadataForDoc(fakeCoverDoc, explicitOffMeta);
    expect(effectiveOff?.sections[0]?.titlePage).toBe(false);
    const plannerOff = createPaginationFlowPlanner(900, effectiveOff);
    plannerOff.append({
      blockPos: 0,
      endPos: 10,
      kind: "atomic",
      breakAfter: true,
      fragments: [{ pos: 0, height: 600, kind: "block", blockPos: 0, lineIndex: 0, lineCount: 1 }],
    });
    plannerOff.append({
      blockPos: 10,
      endPos: 30,
      kind: "atomic",
      fragments: [{ pos: 10, height: 120, kind: "block", blockPos: 10, lineIndex: 0, lineCount: 1 }],
    });
    const planOff = plannerOff.finish();
    expect(planOff.pages).toHaveLength(2);
    expect(planOff.pages![0]!.header?.text).toBe("Q3 业务复盘汇报");
    expect(planOff.pages![0]!.footer?.pageNumber).toBe(true);
  });
});
