import type { ChartModel, ChartSeries } from "../../../packages/genoffice/pptx-engine/src/chart";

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
  return val.toFixed(1);
}

/**
 * 纯只读 SVG 图表渲染器（BR-PRV-DATA-001）：支持柱状图、条形图、折线图、饼图/圆环图、面积图、散点图与雷达图。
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
  const padL = chart.kind === "pie" || chart.kind === "radar" ? 16 : 44;
  const padR = 16;
  const padT = titleH + legendTop + 8;
  const padB = (chart.kind === "pie" || chart.kind === "radar" ? 14 : 28) + legendBottom;

  const plotX = padL;
  const plotY = padT;
  const plotW = Math.max(40, w - padL - padR);
  const plotH = Math.max(30, h - padT - padB);

  const bgColor =
    chart.bgFill?.type === "solid"
      ? chart.bgFill.color
      : "rgba(255, 255, 255, 0.92)";
  const borderColor = chart.border?.color ?? "rgba(0, 0, 0, 0.08)";

  const allValues: number[] = [];
  if (chart.grouping === "stacked" && chart.series.length > 1) {
    const count = Math.max(
      chart.categories.length,
      ...chart.series.map((s) => s.values.length),
    );
    for (let ci = 0; ci < count; ci++) {
      let posSum = 0;
      let negSum = 0;
      for (const s of chart.series) {
        const v = s.values[ci] ?? 0;
        if (v >= 0) posSum += v;
        else negSum += v;
      }
      allValues.push(posSum, negSum);
    }
  } else {
    for (const s of chart.series) {
      for (const v of s.values) {
        if (v != null && Number.isFinite(v)) allValues.push(v);
      }
    }
  }

  const range =
    chart.grouping === "percentStacked"
      ? { min: 0, max: 100 }
      : niceRange(allValues, chart.valAxis?.min, chart.valAxis?.max);

  const catCount = Math.max(
    1,
    chart.categories.length,
    ...chart.series.map((s) => s.values.length),
  );

  const yOf = (v: number) => {
    const ratio = (v - range.min) / Math.max(1e-6, range.max - range.min);
    return plotY + plotH - Math.max(0, Math.min(1, ratio)) * plotH;
  };
  const zeroY = yOf(Math.max(range.min, Math.min(range.max, 0)));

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
                    fontSize={9}
                    fill={chart.valAxis?.labelColor ?? "#6B7280"}
                  >
                    {chart.grouping === "percentStacked" ? `${Math.round(val)}%` : formatNum(val)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Category labels */}
          {!chart.catAxis?.hidden &&
            !chart.catAxis?.tickLblHidden &&
            Array.from({ length: catCount }, (_, ci) => {
              const label = chart.categories[ci] ?? String(ci + 1);
              const skip = chart.catAxis?.tickLblSkip ?? (catCount > 12 ? Math.ceil(catCount / 8) : 1);
              if (ci % skip !== 0) return null;
              const cx = plotX + ((ci + 0.5) / catCount) * plotW;
              return (
                <text
                  key={ci}
                  x={cx}
                  y={plotY + plotH + 14}
                  textAnchor="middle"
                  fontSize={9}
                  fill={chart.catAxis?.labelColor ?? "#4B5563"}
                >
                  {label.length > 10 ? `${label.slice(0, 9)}…` : label}
                </text>
              );
            })}

          {/* Series rendering */}
          {renderCartesianSeries(chart, plotX, plotW, catCount, yOf, zeroY)}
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

function renderCartesianSeries(
  chart: ChartModel,
  plotX: number,
  plotW: number,
  catCount: number,
  yOf: (v: number) => number,
  zeroY: number,
) {
  const barSeries = chart.series.filter((s) => (s.plotKind ?? chart.kind) === "bar");
  const areaSeries = chart.series.filter((s) => (s.plotKind ?? chart.kind) === "area");
  const lineSeries = chart.series.filter(
    (s) => (s.plotKind ?? chart.kind) === "line" || (s.plotKind ?? chart.kind) === "scatter",
  );

  const slotW = plotW / catCount;
  const elements: React.ReactNode[] = [];

  // 1. Area series
  areaSeries.forEach((ser) => {
    const sIdx = chart.series.indexOf(ser);
    const col = seriesColor(chart, ser, sIdx);
    const pts: Array<[number, number]> = [];
    for (let ci = 0; ci < catCount; ci++) {
      const v = ser.values[ci];
      if (v == null || !Number.isFinite(v)) continue;
      pts.push([plotX + (ci + 0.5) * slotW, yOf(v)]);
    }
    if (pts.length >= 2) {
      const poly = [
        `M ${pts[0]![0]} ${zeroY}`,
        ...pts.map(([x, y]) => `L ${x} ${y}`),
        `L ${pts[pts.length - 1]![0]} ${zeroY} Z`,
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

  // 2. Bar / Column series
  if (barSeries.length > 0) {
    const isStacked = chart.grouping === "stacked" || chart.grouping === "percentStacked";
    const groupW = slotW * 0.68;
    const singleW = isStacked ? groupW : groupW / barSeries.length;

    for (let ci = 0; ci < catCount; ci++) {
      let posStack = 0;
      let negStack = 0;
      const catTotal =
        chart.grouping === "percentStacked"
          ? barSeries.reduce((acc, s) => acc + Math.abs(s.values[ci] ?? 0), 0) || 1
          : 1;

      barSeries.forEach((ser, bi) => {
        const sIdx = chart.series.indexOf(ser);
        const raw = ser.values[ci];
        if (raw == null || !Number.isFinite(raw)) return;
        const val = chart.grouping === "percentStacked" ? (raw / catTotal) * 100 : raw;
        const col = ser.pointColors?.[ci] ?? seriesColor(chart, ser, sIdx);

        let bx: number;
        let by: number;
        let bh: number;
        if (isStacked) {
          bx = plotX + ci * slotW + (slotW - groupW) / 2;
          if (val >= 0) {
            const yTop = yOf(posStack + val);
            const yBot = yOf(posStack);
            by = yTop;
            bh = Math.max(1, yBot - yTop);
            posStack += val;
          } else {
            const yTop = yOf(negStack);
            const yBot = yOf(negStack + val);
            by = yTop;
            bh = Math.max(1, yBot - yTop);
            negStack += val;
          }
        } else {
          bx = plotX + ci * slotW + (slotW - groupW) / 2 + bi * singleW;
          const yVal = yOf(val);
          by = Math.min(zeroY, yVal);
          bh = Math.max(1.5, Math.abs(zeroY - yVal));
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
      });
    }
  }

  // 3. Line / Scatter series
  lineSeries.forEach((ser) => {
    const sIdx = chart.series.indexOf(ser);
    const col = seriesColor(chart, ser, sIdx);
    const pts: Array<[number, number, number]> = [];
    for (let ci = 0; ci < catCount; ci++) {
      const v = ser.values[ci];
      if (v == null || !Number.isFinite(v)) continue;
      pts.push([plotX + (ci + 0.5) * slotW, yOf(v), v]);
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
        />,
      );
    }
    pts.forEach(([x, y], pi) => {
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
    });
  });

  // Fallback for unknown chart kind: draw simple bars if series has values
  if (elements.length === 0 && chart.series.length > 0) {
    const ser = chart.series[0]!;
    const col = seriesColor(chart, ser, 0);
    ser.values.forEach((v, ci) => {
      if (v == null || !Number.isFinite(v)) return;
      const bx = plotX + ci * slotW + slotW * 0.2;
      const yVal = yOf(v);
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

  return <g clipPath={`inset(0 0 0 0)`}>{elements}</g>;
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
    return plotX + Math.max(0, Math.min(1, ratio)) * plotW;
  };
  const zeroX = xOf(Math.max(range.min, Math.min(range.max, 0)));
  const groupH = slotH * 0.68;
  const singleH = groupH / Math.max(1, chart.series.length);

  return (
    <g>
      {Array.from({ length: catCount }, (_, ci) => {
        const label = chart.categories[ci] ?? String(ci + 1);
        const cy = plotY + (ci + 0.5) * slotH;
        return (
          <g key={ci}>
            <text x={plotX - 5} y={cy + 3} textAnchor="end" fontSize={9} fill="#4B5563">
              {label.length > 8 ? `${label.slice(0, 7)}…` : label}
            </text>
            {chart.series.map((ser, si) => {
              const v = ser.values[ci];
              if (v == null || !Number.isFinite(v)) return null;
              const col = ser.pointColors?.[ci] ?? seriesColor(chart, ser, si);
              const xv = xOf(v);
              const by = plotY + ci * slotH + (slotH - groupH) / 2 + si * singleH;
              return (
                <rect
                  key={si}
                  x={Math.min(zeroX, xv)}
                  y={by}
                  width={Math.max(1.5, Math.abs(xv - zeroX))}
                  height={Math.max(2, singleH - 1)}
                  fill={col}
                  rx={1}
                />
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

        if (sweep >= Math.PI * 2 - 1e-4) {
          return (
            <g key={i}>
              <circle cx={cx} cy={cy} r={r} fill={col} />
              {innerR > 0 && <circle cx={cx} cy={cy} r={innerR} fill="#FFFFFF" />}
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
          <path
            key={i}
            d={d}
            fill={ser.pointNoFill?.[i] ? "none" : col}
            stroke="#FFFFFF"
            strokeWidth={1.2}
          />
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
  const count = Math.max(3, chart.categories.length, ...(chart.series.map((s) => s.values.length)));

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
