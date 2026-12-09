import type { ReactNode } from "react";
import type { ChartAxisStyle, ChartModel, ChartSeries } from "./pptx-parser/chart";

const DEFAULT_PALETTE = [
  "#4472C4",
  "#ED7D31",
  "#A5A5A5",
  "#FFC000",
  "#5B9BD5",
  "#70AD47",
  "#264478",
  "#9E480E",
];

function seriesColor(chart: ChartModel, ser: ChartSeries, idx: number): string {
  if (ser.color) return ser.color;
  const pal = chart.themePalette?.length ? chart.themePalette : DEFAULT_PALETTE;
  const pIdx = ser.paletteIdx ?? idx;
  return pal[pIdx % pal.length] ?? DEFAULT_PALETTE[0]!;
}

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function niceRange(values: number[], explicitMin?: number, explicitMax?: number): { min: number; max: number } {
  const valid = values.filter((v) => Number.isFinite(v));
  let min = explicitMin ?? (valid.length ? Math.min(0, ...valid) : 0);
  let max = explicitMax ?? (valid.length ? Math.max(0, ...valid) : 100);
  if (max <= min) max = min + 10;
  if (explicitMax == null && max > 0) {
    const span = max - min;
    const step = Math.pow(10, Math.floor(Math.log10(span))) / 2;
    if (step > 0) max = Math.ceil(max / step) * step;
  }
  return { min, max };
}

function formatNum(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 10_000) return `${(val / 1_000).toFixed(1)}K`;
  if (Number.isInteger(val)) return String(val);
  if (Math.abs(val) < 1) return String(Number(val.toFixed(2)));
  return val.toFixed(1);
}

// ── 纯函数导出（数据标签 / 次轴 / gapWidth 回归断言入口）───────────────

export interface DataLabelState {
  /** 该系列是否显示数据标签（系列级 c:dLbls 覆盖 plot/chart 级） */
  show: boolean;
  /** 标签是否显示百分比（showPercent 且未开 showVal，饼/圆环图常用） */
  percent: boolean;
}

/** 合并 plot 级与系列级 c:dLbls：系列显式 false 优先，undefined 回落到图表级。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-069
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=ChartModelAndSeries | out=DataLabelState | does_not=own_decision
 */
export function resolveDataLabelState(chart: ChartModel, series: ChartSeries): DataLabelState {
  const show = series.dataLabels ?? chart.dataLabels ?? false;
  return { show, percent: Boolean(show && chart.dataLabelsPct) };
}

/**
 * 数据标签文本：饼/圆环图按 `percentOf`（分类合计）折算百分比；
 * `fmt` 含 `%` 时按 Excel 语义把数值 ×100；其余走紧凑数字格式。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-070
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=ValueAndFormatOptions | out=FormattedDataLabel | does_not=own_decision
 */
export function formatDataLabelValue(
  value: number,
  opts: { percentOf?: number; fmt?: string } = {},
): string {
  if (opts.percentOf != null && Number.isFinite(opts.percentOf) && opts.percentOf !== 0) {
    const pct = (value / opts.percentOf) * 100;
    return `${Number.isInteger(Math.round(pct * 10) / 10) ? Math.round(pct) : (Math.round(pct * 10) / 10).toFixed(1)}%`;
  }
  if (opts.fmt && opts.fmt.includes("%")) {
    const decimals = /0\.(0+)%/.exec(opts.fmt)?.[1].length ?? 0;
    return `${(value * 100).toFixed(decimals)}%`;
  }
  return formatNum(value);
}

/** 组合图是否带右侧次值轴（有声明的次轴样式，或任一系列被解析到次轴）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-071
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=ChartModel | out=SecondaryAxisBoolean | does_not=own_decision
 */
export function hasSecondaryAxis(chart: ChartModel): boolean {
  return Boolean(chart.valAxis2) || chart.series.some((s) => Boolean(s.secondaryAxis));
}

/** 次值轴的数据范围（无次轴时返回 null）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-072
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=ChartModel | out=SecondaryAxisRangeOrNull | does_not=own_decision
 */
export function resolveSecondaryAxisRange(chart: ChartModel): { min: number; max: number } | null {
  if (!hasSecondaryAxis(chart)) return null;
  const style = chart.valAxis2;
  const values: number[] = [];
  for (const s of chart.series) {
    if (!s.secondaryAxis) continue;
    for (const v of s.values) {
      if (v != null && Number.isFinite(v)) values.push(v);
    }
  }
  if (!values.length) {
    const min = style?.min ?? 0;
    const max = style?.max ?? 100;
    return { min, max: max > min ? max : min + 10 };
  }
  return niceRange(values, style?.min, style?.max);
}

/** c:gapWidth（柱宽百分比）→ 类别槽位中柱组宽度占比；PowerPoint 默认 150%。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-073
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=GapWidthPercent | out=BarWidthFactor | does_not=own_decision
 */
export function barWidthFactor(gapWidthPct?: number): number {
  const gap = gapWidthPct != null && Number.isFinite(gapWidthPct) ? Math.max(0, gapWidthPct) : 150;
  return clampNum(100 / (100 + gap), 0.05, 0.98);
}

// ── 轴 / 标签样式 ────────────────────────────────────────────────────

function axisLabelFont(axis: ChartAxisStyle | undefined, fallback = 9): number {
  const pt = axis?.labelSizePt;
  return pt && pt > 0 ? Math.max(6, pt) : fallback;
}

function axisLabelColor(axis: ChartAxisStyle | undefined, fallback: string): string {
  return axis?.labelColor ?? fallback;
}

function axisTitleColor(axis: ChartAxisStyle | undefined): string {
  return axis?.titleColor ?? axis?.labelColor ?? "#4B5563";
}

function axisTitleFont(axis: ChartAxisStyle | undefined): number {
  const pt = axis?.titleSizePt;
  return pt && pt > 0 ? Math.max(7, pt) : 10;
}

function axisTitleWeight(axis: ChartAxisStyle | undefined): number {
  return axis?.titleBold ? 600 : 400;
}

function axisValueText(chart: ChartModel, axis: ChartAxisStyle | undefined, val: number): string {
  if (chart.grouping === "percentStacked" && !axis?.numFmt) return `${Math.round(val)}%`;
  return formatNum(val);
}

function axisFontStyle(
  axis: ChartAxisStyle | undefined,
  fallback: number,
): { fontSize: number; fill: string; fontWeight: number } {
  return {
    fontSize: axisLabelFont(axis, fallback),
    fill: axisLabelColor(axis, "#6B7280"),
    fontWeight: axis?.labelBold ? 600 : 400,
  };
}

// ── 图表主体 ─────────────────────────────────────────────────────────

/**
 * 纯只读 SVG 图表渲染器（BR-PRV-DATA-001）：支持柱状图、条形图、折线图、饼图/圆环图、面积图、散点图与雷达图。
 * 组合图（主/次值轴）按系列所属轴分别取比例尺，并在右侧绘制次轴刻度。
 */
export function PptxChartView({
  chart,
  width,
  height,
}: {
  chart: ChartModel;
  width: number;
  height: number;
}) {
  const w = Math.max(120, Math.round(width));
  const h = Math.max(80, Math.round(height));
  const hasTitle = Boolean(chart.title);
  const hasLegend = Boolean(chart.legendPos && chart.series.length > 0);
  const titleH = hasTitle && !chart.titleOverlay ? 28 : 8;
  const legendBottom = hasLegend && (chart.legendPos === "b" || !chart.legendPos) ? 26 : 6;
  const legendTop = hasLegend && chart.legendPos === "t" ? 22 : 0;

  const isRound = chart.kind === "pie" || chart.kind === "radar";
  const horizontalBar = chart.kind === "bar" && chart.barDir === "bar";
  const secondary = !isRound && hasSecondaryAxis(chart);
  const secondaryRange = secondary ? resolveSecondaryAxisRange(chart) : null;
  const catTitle = !isRound && !chart.catAxis?.hidden ? chart.catAxis?.title : undefined;
  const valTitle = !isRound && !chart.valAxis?.hidden ? chart.valAxis?.title : undefined;
  const val2Title = secondary ? chart.valAxis2?.title : undefined;
  // 横向条形图：分类轴在左侧（标题竖排），值轴在底部（标题横排）；纵向柱/折线相反
  const leftTitle = horizontalBar ? catTitle : valTitle;
  const bottomTitle = horizontalBar ? valTitle : catTitle;

  const padL = isRound ? 16 : 44 + (leftTitle ? 14 : 0);
  const padR = secondary ? 16 + 36 + (val2Title ? 14 : 0) : 16;
  const padT = titleH + legendTop + 8;
  const padB =
    (isRound ? 14 : 28) + legendBottom + (bottomTitle ? 16 : 0);

  const plotX = padL;
  const plotY = padT;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);

  const bgColor =
    chart.bgFill?.type === "solid"
      ? chart.bgFill.color
      : "rgba(255, 255, 255, 0.92)";
  const borderColor = chart.border?.color ?? "rgba(0, 0, 0, 0.08)";

  const primaryValues: number[] = [];
  const stacked = chart.grouping === "stacked" && chart.series.length > 1;
  if (stacked) {
    const count = Math.max(
      chart.categories.length,
      ...chart.series.map((s) => s.values.length),
    );
    for (let ci = 0; ci < count; ci++) {
      let posSum = 0;
      let negSum = 0;
      for (const s of chart.series) {
        if (s.secondaryAxis) continue;
        const v = s.values[ci] ?? 0;
        if (v >= 0) posSum += v;
        else negSum += v;
      }
      primaryValues.push(posSum, negSum);
    }
  } else {
    for (const s of chart.series) {
      if (s.secondaryAxis) continue;
      for (const v of s.values) {
        if (v != null && Number.isFinite(v)) primaryValues.push(v);
      }
    }
  }

  const range =
    chart.grouping === "percentStacked"
      ? { min: 0, max: 100 }
      : niceRange(primaryValues, chart.valAxis?.min, chart.valAxis?.max);
  const range2 = secondaryRange ?? range;

  const catCount = Math.max(
    1,
    chart.categories.length,
    ...chart.series.map((s) => s.values.length),
  );

  const ratioOf = (v: number, r: { min: number; max: number }) =>
    clampNum((v - r.min) / Math.max(1e-6, r.max - r.min), 0, 1);
  const yOf = (v: number, sec = false) => {
    const r = sec ? range2 : range;
    return plotY + plotH - ratioOf(v, r) * plotH;
  };
  const zeroY = yOf(clampNum(0, range.min, range.max));
  const zeroY2 = yOf(clampNum(0, range2.min, range2.max), true);

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${w} ${h}`}
      style={{ display: "block", overflow: "hidden", userSelect: "none" }}
      aria-label={chart.title ? `图表: ${chart.title}` : "幻灯片图表"}
    >
      <rect
        x={0.5}
        y={0.5}
        width={w - 1}
        height={h - 1}
        fill={bgColor}
        stroke={borderColor}
        strokeWidth={1}
        rx={2}
      />

      {chart.title && (
        <text
          x={w / 2}
          y={18}
          textAnchor="middle"
          fontSize={Math.min(15, chart.titlePt ?? 13)}
          fontWeight={chart.titleBold !== false ? 600 : 400}
          fontStyle={chart.titleItalic ? "italic" : undefined}
          fill={chart.titleColor ?? "#222222"}
        >
          {chart.title}
        </text>
      )}

      {chart.kind === "pie" ? (
        renderPieChart(chart, plotX, plotY, plotW, plotH)
      ) : chart.kind === "radar" ? (
        renderRadarChart(chart, plotX, plotY, plotW, plotH, range)
      ) : chart.barDir === "bar" && chart.kind === "bar" ? (
        renderHorizontalBarChart(chart, plotX, plotY, plotW, plotH, catCount, range)
      ) : (
        <>
          {/* Value axis gridlines & ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
            const val = range.min + t * (range.max - range.min);
            const gy = plotY + plotH - t * plotH;
            return (
              <g key={i}>
                <line
                  x1={plotX}
                  y1={gy}
                  x2={plotX + plotW}
                  y2={gy}
                  stroke={chart.valAxis?.gridColor ?? "#E5E7EB"}
                  strokeWidth={0.8}
                />
                {!chart.valAxis?.hidden && !chart.valAxis?.tickLblHidden && (
                  <text
                    x={plotX - 5}
                    y={gy + 3}
                    textAnchor="end"
                    {...axisFontStyle(chart.valAxis, 9)}
                  >
                    {axisValueText(chart, chart.valAxis, val)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Secondary value axis (combo charts): right-hand ticks on the secondary scale */}
          {secondary &&
            (() => {
              const axis2 = chart.valAxis2;
              const axisColor = axis2?.lineColor ?? "#9CA3AF";
              return (
                <g>
                  <line
                    x1={plotX + plotW}
                    y1={plotY}
                    x2={plotX + plotW}
                    y2={plotY + plotH}
                    stroke={axisColor}
                    strokeWidth={0.9}
                  />
                  {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
                    const val = range2.min + t * (range2.max - range2.min);
                    const gy = plotY + plotH - t * plotH;
                    if (axis2?.gridColor && !axis2.gridColorAuto) {
                      return (
                        <g key={`sec-grid-${i}`}>
                          <line
                            x1={plotX}
                            y1={gy}
                            x2={plotX + plotW}
                            y2={gy}
                            stroke={axis2.gridColor}
                            strokeWidth={0.7}
                            strokeDasharray={axis2.gridDash ? "3 2" : undefined}
                          />
                          {!axis2.hidden && !axis2.tickLblHidden && (
                            <text
                              x={plotX + plotW + 5}
                              y={gy + 3}
                              textAnchor="start"
                              {...axisFontStyle(axis2, 9)}
                            >
                              {formatNum(val)}
                            </text>
                          )}
                        </g>
                      );
                    }
                    return (
                      <g key={`sec-${i}`}>
                        <line
                          x1={plotX + plotW}
                          y1={gy}
                          x2={plotX + plotW + 3}
                          y2={gy}
                          stroke={axisColor}
                          strokeWidth={0.9}
                        />
                        {!axis2?.hidden && !axis2?.tickLblHidden && (
                          <text
                            x={plotX + plotW + 5}
                            y={gy + 3}
                            textAnchor="start"
                            {...axisFontStyle(axis2, 9)}
                          >
                            {formatNum(val)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })()}

          {/* Category labels */}
          {!chart.catAxis?.hidden &&
            !chart.catAxis?.tickLblHidden &&
            Array.from({ length: catCount }, (_, ci) => {
              const label = chart.categories[ci] ?? String(ci + 1);
              const skip = chart.catAxis?.tickLblSkip ?? (catCount > 12 ? Math.ceil(catCount / 8) : 1);
              if (ci % skip !== 0) return null;
              const cx = plotX + ((ci + 0.5) / catCount) * plotW;
              const rotate = chart.catAxis?.labelRotDeg;
              return (
                <text
                  key={ci}
                  x={cx}
                  y={plotY + plotH + 14}
                  textAnchor={rotate ? "end" : "middle"}
                  transform={rotate ? `rotate(${rotate} ${cx} ${plotY + plotH + 14})` : undefined}
                  {...axisFontStyle(chart.catAxis, 9)}
                >
                  {label.length > 10 ? `${label.slice(0, 9)}…` : label}
                </text>
              );
            })}

          {/* Series rendering */}
          {renderCartesianSeries(
            chart,
            plotX,
            plotW,
            catCount,
            (v, sec) => yOf(v, Boolean(sec)),
            zeroY,
            secondary ? (v) => yOf(v, true) : undefined,
            secondary ? zeroY2 : undefined,
          )}

          {/* Axis titles */}
          {leftTitle && (
            <text
              x={12}
              y={plotY + plotH / 2}
              textAnchor="middle"
              transform={`rotate(-90 12 ${plotY + plotH / 2})`}
              fontSize={axisTitleFont(chart.valAxis)}
              fontWeight={axisTitleWeight(chart.valAxis)}
              fontStyle={chart.valAxis?.titleItalic ? "italic" : undefined}
              fill={axisTitleColor(chart.valAxis)}
            >
              {leftTitle.length > 18 ? `${leftTitle.slice(0, 17)}…` : leftTitle}
            </text>
          )}
          {bottomTitle && (
            <text
              x={plotX + plotW / 2}
              y={plotY + plotH + 30}
              textAnchor="middle"
              fontSize={axisTitleFont(chart.catAxis)}
              fontWeight={axisTitleWeight(chart.catAxis)}
              fontStyle={chart.catAxis?.titleItalic ? "italic" : undefined}
              fill={axisTitleColor(chart.catAxis)}
            >
              {bottomTitle.length > 24 ? `${bottomTitle.slice(0, 23)}…` : bottomTitle}
            </text>
          )}
          {secondary && val2Title && (
            <text
              x={w - 10}
              y={plotY + plotH / 2}
              textAnchor="middle"
              transform={`rotate(90 ${w - 10} ${plotY + plotH / 2})`}
              fontSize={axisTitleFont(chart.valAxis2)}
              fontWeight={axisTitleWeight(chart.valAxis2)}
              fill={axisTitleColor(chart.valAxis2)}
            >
              {val2Title.length > 18 ? `${val2Title.slice(0, 17)}…` : val2Title}
            </text>
          )}
        </>
      )}

      {/* Legend */}
      {hasLegend && (
        <g
          transform={`translate(${w / 2}, ${
            chart.legendPos === "t" ? titleH + 12 : h - 8
          })`}
        >
          {(() => {
            const items = chart.series.slice(0, 6);
            const itemW = Math.min(95, Math.max(54, (w - 24) / Math.max(1, items.length)));
            const totalW = items.length * itemW;
            return items.map((ser, si) => {
              const lx = -totalW / 2 + si * itemW;
              const col = seriesColor(chart, ser, si);
              const label = ser.name ?? `系列 ${si + 1}`;
              return (
                <g key={si} transform={`translate(${lx}, 0)`}>
                  <rect x={0} y={-7} width={8} height={8} rx={1.5} fill={col} />
                  <text x={12} y={0} fontSize={9} fill="#374151">
                    {label.length > 9 ? `${label.slice(0, 8)}…` : label}
                  </text>
                </g>
              );
            });
          })()}
        </g>
      )}
    </svg>
  );
}

/** 组合图的系列按主/次轴分组（同一绘图区内柱组宽度按分组数分摊）。 */
function seriesByAxis(chart: ChartModel): { primary: ChartSeries[]; secondary: ChartSeries[] } {
  const primary: ChartSeries[] = [];
  const secondary: ChartSeries[] = [];
  for (const s of chart.series) (s.secondaryAxis ? secondary : primary).push(s);
  return { primary, secondary };
}

function dataLabelFont(chart: ChartModel): number {
  const pt = chart.dataLabelPt;
  return pt && pt > 0 ? Math.max(6, pt) : 9;
}

function dataLabelText(
  chart: ChartModel,
  ser: ChartSeries,
  ci: number,
  value: number,
  total?: number,
): string {
  const state = resolveDataLabelState(chart, ser);
  const parts: string[] = [];
  if (chart.dataLabelSerName && ser.name) parts.push(ser.name);
  if (chart.dataLabelCatName && chart.categories[ci]) parts.push(chart.categories[ci]);
  if (!chart.dataLabelNoValue) {
    parts.push(
      chart.grouping === "percentStacked"
        ? `${Math.round(value)}%`
        : formatDataLabelValue(value, {
            ...(state.percent && total != null ? { percentOf: total } : {}),
            ...(chart.dataLabelFmt ? { fmt: chart.dataLabelFmt } : {}),
          }),
    );
  }
  return parts.filter(Boolean).join(" ");
}

function renderCartesianSeries(
  chart: ChartModel,
  plotX: number,
  plotW: number,
  catCount: number,
  yOf: (v: number, sec?: boolean) => number,
  zeroY: number,
  yOf2?: (v: number) => number,
  zeroY2?: number,
) {
  const groups = seriesByAxis(chart);
  const barSeries = chart.series.filter((s) => (s.plotKind ?? chart.kind) === "bar");
  const areaSeries = chart.series.filter((s) => (s.plotKind ?? chart.kind) === "area");
  const lineSeries = chart.series.filter(
    (s) => (s.plotKind ?? chart.kind) === "line" || (s.plotKind ?? chart.kind) === "scatter",
  );

  const slotW = plotW / catCount;
  const elements: ReactNode[] = [];
  const labelFont = dataLabelFont(chart);
  const labelWeight = chart.dataLabelBold ? 600 : 400;
  const yFor = (v: number, sec: boolean) => (sec && yOf2 ? yOf2(v) : yOf(v, sec));
  const zeroFor = (sec: boolean) => (sec && zeroY2 != null ? zeroY2 : zeroY);

  // 1. Area series
  areaSeries.forEach((ser) => {
    const sIdx = chart.series.indexOf(ser);
    const sec = Boolean(ser.secondaryAxis);
    const col = seriesColor(chart, ser, sIdx);
    const zy = zeroFor(sec);
    const pts: Array<[number, number]> = [];
    for (let ci = 0; ci < catCount; ci++) {
      const v = ser.values[ci];
      if (v == null || !Number.isFinite(v)) continue;
      pts.push([plotX + (ci + 0.5) * slotW, yFor(v, sec)]);
    }
    if (pts.length >= 2) {
      const poly = [
        `M ${pts[0]![0]} ${zy}`,
        ...pts.map(([x, y]) => `L ${x} ${y}`),
        `L ${pts[pts.length - 1]![0]} ${zy} Z`,
      ].join(" ");
      elements.push(
        <path
          key={`area-${sIdx}`}
          d={poly}
          fill={col}
          fillOpacity={0.35}
          stroke={col}
          strokeWidth={1.8}
        />,
      );
    }
  });

  // 2. Bar / Column series（主/次轴各占类别槽位的一半）
  if (barSeries.length > 0) {
    const barGroups = [
      groups.primary.filter((s) => barSeries.includes(s)),
      groups.secondary.filter((s) => barSeries.includes(s)),
    ].filter((g) => g.length > 0);
    const isStacked = chart.grouping === "stacked" || chart.grouping === "percentStacked";
    const widthFactor = barWidthFactor(chart.gapWidthPct);
    const slotsPerCat = Math.max(1, barGroups.length);
    const subSlotW = slotW / slotsPerCat;

    for (let ci = 0; ci < catCount; ci++) {
      barGroups.forEach((group, gi) => {
        const sec = Boolean(group[0]?.secondaryAxis);
        const groupW = subSlotW * widthFactor;
        const singleW = isStacked ? groupW : groupW / group.length;
        const slotStart = plotX + ci * slotW + gi * subSlotW + (subSlotW - groupW) / 2;
        let posStack = 0;
        let negStack = 0;
        const catTotal =
          chart.grouping === "percentStacked"
            ? group.reduce((acc, s) => acc + Math.abs(s.values[ci] ?? 0), 0) || 1
            : 1;

        group.forEach((ser, bi) => {
          const sIdx = chart.series.indexOf(ser);
          const raw = ser.values[ci];
          if (raw == null || !Number.isFinite(raw)) return;
          const val = chart.grouping === "percentStacked" ? (raw / catTotal) * 100 : raw;
          const col = ser.pointColors?.[ci] ?? seriesColor(chart, ser, sIdx);

          let bx: number;
          let by: number;
          let bh: number;
          if (isStacked) {
            bx = slotStart;
            if (val >= 0) {
              const yTop = yFor(posStack + val, sec);
              const yBot = yFor(posStack, sec);
              by = yTop;
              bh = Math.max(1, yBot - yTop);
              posStack += val;
            } else {
              const yTop = yFor(negStack, sec);
              const yBot = yFor(negStack + val, sec);
              by = yTop;
              bh = Math.max(1, yBot - yTop);
              negStack += val;
            }
          } else {
            bx = slotStart + bi * singleW;
            const zy = zeroFor(sec);
            const yVal = yFor(val, sec);
            by = Math.min(zy, yVal);
            bh = Math.max(1.5, Math.abs(zy - yVal));
          }

          elements.push(
            <rect
              key={`bar-${sIdx}-${ci}`}
              x={bx}
              y={by}
              width={Math.max(2, singleW - (isStacked ? 0 : 1.5))}
              height={bh}
              fill={col}
              rx={1}
            />,
          );

          // 数据标签：柱顶（负值在柱底下方）
          const state = resolveDataLabelState(chart, ser);
          if (state.show) {
            const label = dataLabelText(chart, ser, ci, val);
            if (label) {
              const lx = bx + Math.max(2, singleW - (isStacked ? 0 : 1.5)) / 2;
              const ly = val >= 0 ? by - 3 : by + bh + labelFont + 1;
              elements.push(
                <text
                  key={`bar-label-${sIdx}-${ci}`}
                  x={lx}
                  y={ly}
                  textAnchor="middle"
                  fontSize={labelFont}
                  fontWeight={labelWeight}
                  fill="#374151"
                >
                  {label}
                </text>,
              );
            }
          }
        });
      });
    }
  }

  // 3. Line / Scatter series
  lineSeries.forEach((ser) => {
    const sIdx = chart.series.indexOf(ser);
    const sec = Boolean(ser.secondaryAxis);
    const col = seriesColor(chart, ser, sIdx);
    const pts: Array<[number, number, number, number]> = [];
    for (let ci = 0; ci < catCount; ci++) {
      const v = ser.values[ci];
      if (v == null || !Number.isFinite(v)) continue;
      pts.push([plotX + (ci + 0.5) * slotW, yFor(v, sec), v, ci]);
    }
    if (pts.length >= 2 && chart.kind !== "scatter") {
      const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
      elements.push(
        <path
          key={`line-${sIdx}`}
          d={d}
          fill="none"
          stroke={col}
          strokeWidth={ser.lineWidthPt ? Math.max(1.2, ser.lineWidthPt) : 2}
          strokeDasharray={ser.dash && ser.dash !== "solid" ? "4 3" : undefined}
        />,
      );
    }
    pts.forEach(([x, y, v, ci], pi) => {
      if (ser.marker !== false || chart.kind === "scatter") {
        elements.push(
          <circle
            key={`pt-${sIdx}-${pi}`}
            cx={x}
            cy={y}
            r={3}
            fill="#FFFFFF"
            stroke={col}
            strokeWidth={1.8}
          />,
        );
      }
      const state = resolveDataLabelState(chart, ser);
      if (state.show) {
        const label = dataLabelText(chart, ser, ci, v);
        if (label) {
          elements.push(
            <text
              key={`line-label-${sIdx}-${pi}`}
              x={x}
              y={y - 6}
              textAnchor="middle"
              fontSize={labelFont}
              fontWeight={labelWeight}
              fill="#374151"
            >
              {label}
            </text>,
          );
        }
      }
    });
  });

  // Fallback for unknown chart kind: draw simple bars if series has values
  if (elements.length === 0 && chart.series.length > 0) {
    const ser = chart.series[0]!;
    const col = seriesColor(chart, ser, 0);
    ser.values.forEach((v, ci) => {
      if (v == null || !Number.isFinite(v)) return;
      const bx = plotX + ci * slotW + slotW * 0.2;
      const yVal = yOf(v, false);
      elements.push(
        <rect
          key={`fb-${ci}`}
          x={bx}
          y={Math.min(zeroY, yVal)}
          width={Math.max(2, slotW * 0.6)}
          height={Math.max(1.5, Math.abs(zeroY - yVal))}
          fill={col}
        />,
      );
    });
  }

  return <g clipPath="inset(0 0 0 0)">{elements}</g>;
}

function renderHorizontalBarChart(
  chart: ChartModel,
  plotX: number,
  plotY: number,
  plotW: number,
  plotH: number,
  catCount: number,
  range: { min: number; max: number },
) {
  const slotH = plotH / catCount;
  const xOf = (v: number) => {
    const ratio = (v - range.min) / Math.max(1e-6, range.max - range.min);
    return plotX + clampNum(ratio, 0, 1) * plotW;
  };
  const zeroX = xOf(clampNum(0, range.min, range.max));
  const groupH = slotH * barWidthFactor(chart.gapWidthPct);
  const singleH = groupH / Math.max(1, chart.series.length);
  const labelFont = dataLabelFont(chart);
  const labelWeight = chart.dataLabelBold ? 600 : 400;

  return (
    <g>
      {Array.from({ length: catCount }, (_, ci) => {
        const label = chart.categories[ci] ?? String(ci + 1);
        const cy = plotY + (ci + 0.5) * slotH;
        return (
          <g key={ci}>
            <text
              x={plotX - 5}
              y={cy + 3}
              textAnchor="end"
              {...axisFontStyle(chart.catAxis, 9)}
            >
              {label.length > 8 ? `${label.slice(0, 7)}…` : label}
            </text>
            {chart.series.map((ser, si) => {
              const v = ser.values[ci];
              if (v == null || !Number.isFinite(v)) return null;
              const col = ser.pointColors?.[ci] ?? seriesColor(chart, ser, si);
              const xv = xOf(v);
              const by = plotY + ci * slotH + (slotH - groupH) / 2 + si * singleH;
              const state = resolveDataLabelState(chart, ser);
              const dl = state.show ? dataLabelText(chart, ser, ci, v) : "";
              return (
                <g key={si}>
                  <rect
                    x={Math.min(zeroX, xv)}
                    y={by}
                    width={Math.max(1.5, Math.abs(xv - zeroX))}
                    height={Math.max(2, singleH - 1)}
                    fill={col}
                    rx={1}
                  />
                  {dl && (
                    <text
                      x={v >= 0 ? xv + 4 : xv - 4}
                      y={by + Math.max(2, singleH - 1) / 2 + labelFont / 3}
                      textAnchor={v >= 0 ? "start" : "end"}
                      fontSize={labelFont}
                      fontWeight={labelWeight}
                      fill="#374151"
                    >
                      {dl}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

function renderPieChart(
  chart: ChartModel,
  plotX: number,
  plotY: number,
  plotW: number,
  plotH: number,
) {
  const ser = chart.series[0];
  if (!ser) return null;
  const cx = plotX + plotW / 2;
  const cy = plotY + plotH / 2;
  const r = Math.max(16, Math.min(plotW, plotH) * 0.42);
  const innerR = chart.holePct ? r * Math.max(0, Math.min(0.85, chart.holePct / 100)) : 0;
  const vals = ser.values.map((v) => (v != null && v > 0 ? v : 0));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  const pal = chart.themePalette?.length ? chart.themePalette : DEFAULT_PALETTE;
  const labelState = resolveDataLabelState(chart, ser);
  const labelR = innerR > 0 ? (r + innerR) / 2 : r * 0.65;

  let curAngle = (((chart.firstSliceAngDeg ?? 0) - 90) * Math.PI) / 180;
  return (
    <g>
      {vals.map((val, i) => {
        if (val <= 0) return null;
        const sweep = (val / total) * Math.PI * 2;
        const start = curAngle;
        const end = curAngle + sweep;
        curAngle = end;
        const col =
          ser.pointColors?.[i] ??
          (chart.varyColors === false && ser.color ? ser.color : pal[i % pal.length]!);

        const mid = (start + end) / 2;
        const label = labelState.show ? dataLabelText(chart, ser, i, val, total) : "";

        if (sweep >= Math.PI * 2 - 1e-4) {
          return (
            <g key={i}>
              <circle cx={cx} cy={cy} r={r} fill={col} />
              {innerR > 0 && <circle cx={cx} cy={cy} r={innerR} fill="#FFFFFF" />}
              {label && (
                <text
                  x={cx}
                  y={cy + 3}
                  textAnchor="middle"
                  fontSize={dataLabelFont(chart)}
                  fontWeight={chart.dataLabelBold ? 600 : 400}
                  fill="#374151"
                >
                  {label}
                </text>
              )}
            </g>
          );
        }

        const x1 = cx + r * Math.cos(start);
        const y1 = cy + r * Math.sin(start);
        const x2 = cx + r * Math.cos(end);
        const y2 = cy + r * Math.sin(end);
        const largeArc = sweep > Math.PI ? 1 : 0;

        let d: string;
        if (innerR > 0) {
          const ix1 = cx + innerR * Math.cos(end);
          const iy1 = cy + innerR * Math.sin(end);
          const ix2 = cx + innerR * Math.cos(start);
          const iy2 = cy + innerR * Math.sin(start);
          d =
            `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} ` +
            `L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;
        } else {
          d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
        }

        return (
          <g key={i}>
            <path
              d={d}
              fill={ser.pointNoFill?.[i] ? "none" : col}
              stroke="#FFFFFF"
              strokeWidth={1.2}
            />
            {label && (
              <text
                x={cx + labelR * Math.cos(mid)}
                y={cy + labelR * Math.sin(mid) + 3}
                textAnchor="middle"
                fontSize={dataLabelFont(chart)}
                fontWeight={chart.dataLabelBold ? 600 : 400}
                fill="#374151"
              >
                {label}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

function renderRadarChart(
  chart: ChartModel,
  plotX: number,
  plotY: number,
  plotW: number,
  plotH: number,
  range: { min: number; max: number },
) {
  const cx = plotX + plotW / 2;
  const cy = plotY + plotH / 2;
  const r = Math.max(16, Math.min(plotW, plotH) * 0.38);
  const count = Math.max(3, chart.categories.length, ...chart.series.map((s) => s.values.length));

  return (
    <g>
      {[0.33, 0.66, 1].map((t, ri) => (
        <polygon
          key={ri}
          points={Array.from({ length: count }, (_, i) => {
            const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
            return `${cx + r * t * Math.cos(ang)},${cy + r * t * Math.sin(ang)}`;
          }).join(" ")}
          fill="none"
          stroke="#E5E7EB"
          strokeWidth={0.8}
        />
      ))}
      {chart.series.map((ser, si) => {
        const col = seriesColor(chart, ser, si);
        const pts = Array.from({ length: count }, (_, i) => {
          const val = ser.values[i] ?? range.min;
          const ratio = Math.max(0, Math.min(1, (val - range.min) / Math.max(1e-6, range.max - range.min)));
          const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
          return `${cx + r * ratio * Math.cos(ang)},${cy + r * ratio * Math.sin(ang)}`;
        }).join(" ");
        return (
          <polygon
            key={si}
            points={pts}
            fill={chart.radarStyle === "filled" ? col : "none"}
            fillOpacity={0.25}
            stroke={col}
            strokeWidth={1.8}
          />
        );
      })}
    </g>
  );
}
