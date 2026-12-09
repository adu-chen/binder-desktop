/**
 * @GOV
 * codes:    BR-ED-DATA-003-DATA-ED-ED-EDIT-311
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * term_ref: TERM-ED-010, TERM-ED-011, TERM-ED-012
 * boundary: in=VerticalBlockMeasuredWidthsAndPageContentBox | out=VerticalPageBreaksAndBlockPlacements | does_not=mutate_dom_or_pm_doc
 */
/**
 * 竖排文字方向分页几何计算（横测竖摆方案）。
 *
 * 原理：
 * 1. 测量阶段：撤下竖排装饰，令块在水平流中按 `lineLenPx`（= 纸张可用正文高度）折行，
 *    测得每个块的流高度 `extentPx`（即竖排后该块占用的实际列宽），并以 `fillWidthPx`（= 纸张可用正文宽度）
 *    作为分页容量切出多页；
 * 2. 呈现阶段：对每页内每个块施加 `writing-mode`（`tbRl`/`tbRlV` 为 `vertical-rl`，`btLr` 为 `sideways-lr`）、
 *    固定高度 `lineLenPx`、`transform: translate(dx, dy)`（将每列拉回页顶并按右→左或左→右排布），
 *    并用负 `margin-bottom` 将每页净流高度精确对齐到 `lineLenPx`（= 物理纸张正文高），
 *    从而完整保留多页纸张衬底、分页缝、页眉页脚与页面边框。
 */

export type TextFlowDirection = "tbRl" | "tbRlV" | "btLr";
export type DocTextDirection = "lrTb" | TextFlowDirection;

export interface VerticalBlockInput {
  from: number;
  to: number;
  height: number;
  breakBefore?: boolean;
  breakAfter?: boolean;
}

export interface VerticalColumnSlice {
  pos: number;
  widthPx: number;
}

/**
 * 竖排超长单段跨页折列切分（P2-5）：
 * 当单个段落的竖排总列宽超出 `fillWidthPx` 时，按各列实测宽度在列边界切出段内分页断点，
 * 避免超长单段独占整页后溢出页边距。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-295
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=VerticalColumnSlices | out=ParagraphColumnBreakPlan | does_not=own_decision
 */
export function planVerticalParagraphColumnBreaks(
  columns: readonly VerticalColumnSlice[],
  fillWidthPx: number,
): number[] {
  if (columns.length <= 1 || fillWidthPx <= 0) return [];
  const breaks: number[] = [];
  let used = 0;
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    const w = Math.max(0, col.widthPx);
    if (i > 0 && used > 0 && used + w > fillWidthPx + 0.5) {
      breaks.push(col.pos);
      used = 0;
    }
    used += w;
  }
  return breaks;
}

/**
 * 按竖排单页列宽预算 `fillWidthPx` 切分分页断点（返回每个新页首块的 `from` 位置）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-296
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=VerticalBlockInputs | out=VerticalPageBreakPlan | does_not=own_decision
 */
export function planVerticalPageBreaks(
  blocks: readonly VerticalBlockInput[],
  fillWidthPx: number,
): number[] {
  if (blocks.length <= 1 || fillWidthPx <= 0) return [];
  const breaks: number[] = [];
  let used = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const h = Math.max(0, b.height);
    if (i > 0) {
      const prevForcedAfter = Boolean(blocks[i - 1]?.breakAfter);
      if (b.breakBefore || prevForcedAfter || (used > 0 && used + h > fillWidthPx + 0.5)) {
        breaks.push(b.from);
        used = 0;
      }
    }
    used += h;
  }
  return breaks;
}

export interface VerticalBlockPlacement {
  from: number;
  to: number;
  mode: TextFlowDirection;
  lineLenPx: number;
  dx: number;
  dy: number;
  marginBottomPx: number;
  firstOnPage: boolean;
}

/** 兼容旧版 horizontal / vertical-rl / vertical-lr 与标准 OOXML lrTb / tbRl / tbRlV / btLr。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-297
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawTextDirection | out=DocTextDirection | does_not=own_decision
 */
export function normalizeTextDirection(raw: string | null | undefined): DocTextDirection {
  if (raw === "tbRl" || raw === "vertical-rl") return "tbRl";
  if (raw === "tbRlV") return "tbRlV";
  if (raw === "btLr" || raw === "vertical-lr") return "btLr";
  return "lrTb";
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-298
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawTextDirection | out=VerticalDirectionBoolean | does_not=own_decision
 */
export function isVerticalTextDirection(raw: string | null | undefined): raw is TextFlowDirection {
  const norm = normalizeTextDirection(raw);
  return norm === "tbRl" || norm === "tbRlV" || norm === "btLr";
}

/**
 * 计算单个竖排块的位移：
 * - `tbRl` / `tbRlV`：从页右侧开始依次向左排布（`dx = fillWidthPx - off - extentPx`）；
 * - `btLr`：从页左侧开始依次向右排布（`dx = off`）；
 * - `dy = -off` 将块从其水平流位置拉回当页顶端齐平。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-299
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TextFlowModeAndGeometry | out=VerticalBlockShift | does_not=own_decision
 */
export function verticalBlockShift(
  mode: TextFlowDirection,
  fillWidthPx: number,
  off: number,
  extentPx: number,
): { dx: number; dy: number } {
  // 当单个超长块（如超宽表格或超长单段）独占整页且宽度超过 fillWidthPx 时，
  // 将 tbRl/tbRlV 的 dx 下限钳制在 0，避免整块向左飞出左页边距外。
  const rawDx = mode === "btLr"
    ? off
    : off === 0 && extentPx > fillWidthPx
      ? 0
      : fillWidthPx - off - extentPx;
  return {
    dx: (Math.round(rawDx * 100) / 100) || 0,
    dy: (Math.round(-off * 100) / 100) || 0,
  };
}

/**
 * 按分页断点将整篇文档块切分为每页的竖排布局规格：
 * - 页内非末块：`marginBottomPx = height - lineLenPx`，使下一块在流中恰好位于 `off + height`；
 * - 页内末块：`marginBottomPx = -off`，使整页净流高度严格等于 `off + (lineLenPx - off) = lineLenPx`（= 物理正文高），
 *   下一页纸张与页眉页脚坐标与水平分页 100% 一致。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-300
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=VerticalBlocksAndBreakPlan | out=VerticalBlockPlacements | does_not=own_decision
 */
export function computeVerticalBlockPlacements(
  blocks: readonly VerticalBlockInput[],
  breakPositions: readonly number[],
  opts: {
    mode: TextFlowDirection;
    lineLenPx: number;
    fillWidthPx: number;
  },
): VerticalBlockPlacement[] {
  const { mode, lineLenPx, fillWidthPx } = opts;
  if (blocks.length === 0 || lineLenPx <= 0 || fillWidthPx <= 0) return [];

  const sortedBreaks = [...breakPositions].sort((a, b) => a - b);
  const pages: VerticalBlockInput[][] = [[]];
  let brkIdx = 0;

  for (const blk of blocks) {
    while (brkIdx < sortedBreaks.length && blk.from >= sortedBreaks[brkIdx]) {
      pages.push([]);
      brkIdx += 1;
    }
    pages[pages.length - 1].push(blk);
  }

  const out: VerticalBlockPlacement[] = [];
  for (const page of pages) {
    if (page.length === 0) continue;
    let off = 0;
    for (let i = 0; i < page.length; i += 1) {
      const b = page[i];
      const h = Math.max(0, b.height);
      const isLast = i === page.length - 1;
      const { dx, dy } = verticalBlockShift(mode, fillWidthPx, off, h);
      const marginBottomPx = isLast
        ? ((Math.round(-off * 100) / 100) || 0)
        : ((Math.round((h - lineLenPx) * 100) / 100) || 0);
      out.push({
        from: b.from,
        to: b.to,
        mode,
        lineLenPx: Math.round(lineLenPx * 100) / 100,
        dx,
        dy,
        marginBottomPx,
        firstOnPage: i === 0,
      });
      off += h;
    }
  }

  return out;
}
