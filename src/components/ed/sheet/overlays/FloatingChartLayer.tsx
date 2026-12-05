import { useRef } from "react";
import { cellToEditText } from "../../../../services/xlsxService";
import type { GridRange } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";

export type SheetChartKind = "bar" | "hbar" | "line" | "area" | "pie" | "doughnut" | "scatter";

export interface FloatingChartSpec {
  id: string;
  sheetId: string;
  kind: SheetChartKind;
  title: string;
  range: GridRange;
  x: number;
  y: number;
  width: number;
  height: number;
  showLegend?: boolean;
  showDataLabels?: boolean;
  showGridlines?: boolean;
  transpose?: boolean;
  paletteIdx?: number;
  readOnly?: boolean;
  external?: boolean;
  seriesNames?: string[];
}

export interface ChartSeriesData {
  labels: string[];
  seriesNames: string[];
  series: number[][];
}

export const CHART_PALETTES: readonly (readonly string[])[] = [
  ["#C24A2A", "#2E6F4A", "#B58A2E", "#1D4ED8", "#6D28D9", "#374151"], // 0: Binder 暖锈红
  ["#1D4ED8", "#0284C7", "#0F766E", "#4338CA", "#64748B", "#0E7490"], // 1: 商务深蓝
  ["#2E6F4A", "#15803D", "#65A30D", "#0D9488", "#B58A2E", "#374151"], // 2: 出版森绿
  ["#B58A2E", "#D97706", "#C24A2A", "#92400E", "#6B7280", "#2E6F4A"], // 3: 暖金典雅
];

/** 从工作表选区抽取图表类别标签与数值序列（支持行列转置）。 */
export function extractChartSeries(
  data: SheetDataModel,
  range: GridRange,
  transpose = false,
): ChartSeriesData {
  const rows = range.endRow - range.startRow + 1;
  const cols = range.endCol - range.startCol + 1;
  if (rows <= 0 || cols <= 0) return { labels: [], seriesNames: [], series: [] };

  let labels: string[] = [];
  let seriesNames: string[] = [];
  let series: number[][] = [];

  if (cols === 1) {
    const values: number[] = [];
    for (let r = range.startRow; r <= range.endRow; r += 1) {
      const cell = data.getCell(r, range.startCol);
      if (cell?.value.kind === "number" && Number.isFinite(cell.value.value)) {
        labels.push(`第${r + 1}行`);
        values.push(cell.value.value);
      }
    }
    seriesNames = ["数值"];
    series = [values];
  } else {
    const firstValCell = data.getCell(range.startRow, range.startCol + 1);
    const hasHeader = rows >= 2 && firstValCell?.value.kind === "text";
    const dataStartRow = hasHeader ? range.startRow + 1 : range.startRow;

    for (let c = range.startCol + 1; c <= range.endCol; c += 1) {
      seriesNames.push(
        hasHeader ? cellToEditText(data.getCell(range.startRow, c)) || `系列${c}` : `系列${c - range.startCol}`,
      );
    }

    series = seriesNames.map(() => []);
    for (let r = dataStartRow; r <= range.endRow; r += 1) {
      labels.push(cellToEditText(data.getCell(r, range.startCol)) || `项${r - dataStartRow + 1}`);
      for (let s = 0; s < seriesNames.length; s += 1) {
        const cell = data.getCell(r, range.startCol + 1 + s);
        const val = cell?.value.kind === "number" && Number.isFinite(cell.value.value) ? cell.value.value : 0;
        series[s]!.push(val);
      }
    }
  }

  if (transpose && labels.length > 0 && series.length > 0) {
    const nextLabels = seriesNames;
    const nextSeriesNames = labels;
    const nextSeries = labels.map((_, li) => series.map((s) => s[li] ?? 0));
    return { labels: nextLabels, seriesNames: nextSeriesNames, series: nextSeries };
  }

  return { labels, seriesNames, series };
}

function ChartSvg({
  kind,
  parsed,
  w,
  h,
  showLegend,
  showDataLabels,
  showGridlines,
  palette,
}: {
  kind: SheetChartKind;
  parsed: ChartSeriesData;
  w: number;
  h: number;
  showLegend: boolean;
  showDataLabels: boolean;
  showGridlines: boolean;
  palette: readonly string[];
}) {
  const { labels, series, seriesNames } = parsed;
  if (labels.length === 0 || series.length === 0) {
    return (
      <div style={{ padding: "24px", fontSize: "12px", color: "var(--ink-4)", textAlign: "center" }}>
        所选区域无可视化数值数据
      </div>
    );
  }

  const legendH = showLegend && kind !== "pie" && kind !== "doughnut" ? 20 : 0;
  const padL = kind === "hbar" ? 56 : 42;
  const padR = 14;
  const padT = 14 + legendH;
  const padB = 28;
  const innerW = Math.max(40, w - padL - padR);
  const innerH = Math.max(40, h - padT - padB);

  // 饼图 / 环形图
  if (kind === "pie" || kind === "doughnut") {
    const vals = series[0]!.map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = showLegend ? w * 0.38 : w * 0.5;
    const cy = h * 0.5;
    const radius = Math.min(w * (showLegend ? 0.28 : 0.38), h * 0.38);
    const innerR = kind === "doughnut" ? radius * 0.52 : 0;
    let acc = -Math.PI / 2;
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block" }}>
        {vals.map((v, idx) => {
          const angle = (v / total) * Math.PI * 2;
          const x1 = cx + radius * Math.cos(acc);
          const y1 = cy + radius * Math.sin(acc);
          const midA = acc + angle / 2;
          acc += angle;
          const x2 = cx + radius * Math.cos(acc);
          const y2 = cy + radius * Math.sin(acc);
          const large = angle > Math.PI ? 1 : 0;
          const d = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
          const pct = `${((v / total) * 100).toFixed(0)}%`;
          return (
            <g key={idx}>
              <path d={d} fill={palette[idx % palette.length]} stroke="#FFFFFF" strokeWidth={1.5}>
                <title>{`${labels[idx]}: ${v} (${((v / total) * 100).toFixed(1)}%)`}</title>
              </path>
              {showDataLabels && angle > 0.35 && (
                <text
                  x={cx + radius * 0.68 * Math.cos(midA)}
                  y={cy + radius * 0.68 * Math.sin(midA) + 3}
                  fontSize={9}
                  fontWeight={600}
                  textAnchor="middle"
                  fill="#FFFFFF"
                >
                  {pct}
                </text>
              )}
            </g>
          );
        })}
        {innerR > 0 && <circle cx={cx} cy={cy} r={innerR} fill="#FFFFFF" />}
        {showLegend &&
          labels.slice(0, 6).map((lbl, idx) => (
            <g key={idx} transform={`translate(${w * 0.72}, ${18 + idx * 18})`}>
              <rect width={9} height={9} rx={1.5} fill={palette[idx % palette.length]} />
              <text x={14} y={8} fontSize={10} fill="#221F1A">
                {lbl.slice(0, 8)}
              </text>
            </g>
          ))}
      </svg>
    );
  }

  const flat = series.flat();
  const maxVal = Math.max(1, ...flat);
  const minVal = Math.min(0, ...flat);
  const span = Math.max(1e-6, maxVal - minVal);
  const yOf = (v: number) => padT + innerH - ((v - minVal) / span) * innerH;
  const zeroY = yOf(0);
  const groupW = innerW / labels.length;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block" }}>
      {/* 顶部图例条 */}
      {showLegend && (
        <g transform={`translate(${padL}, 8)`}>
          {seriesNames.slice(0, 5).map((name, si) => (
            <g key={si} transform={`translate(${si * 72}, 0)`}>
              <rect width={8} height={8} rx={1.5} fill={palette[si % palette.length]} />
              <text x={12} y={7.5} fontSize={9.5} fill="rgba(14,12,10,0.72)">
                {name.slice(0, 6)}
              </text>
            </g>
          ))}
        </g>
      )}

      {/* 横向条形图 (hbar) */}
      {kind === "hbar" ? (
        <>
          {showGridlines &&
            [0, 0.25, 0.5, 0.75, 1].map((t) => {
              const x = padL + innerW * t;
              const tickVal = minVal + span * t;
              return (
                <g key={t}>
                  <line x1={x} y1={padT} x2={x} y2={padT + innerH} stroke="rgba(14,12,10,0.08)" strokeWidth={1} />
                  <text x={x} y={padT + innerH + 14} fontSize={9} textAnchor="middle" fill="rgba(14,12,10,0.55)">
                    {Number.isInteger(tickVal) ? tickVal : tickVal.toFixed(0)}
                  </text>
                </g>
              );
            })}
          {labels.map((lbl, li) => {
            const rowH = innerH / labels.length;
            const barH = Math.max(4, Math.min(18, (rowH * 0.72) / series.length));
            const startY = padT + li * rowH + (rowH - barH * series.length) / 2;
            return (
              <g key={li}>
                <text
                  x={padL - 5}
                  y={padT + li * rowH + rowH / 2 + 3}
                  fontSize={9.5}
                  textAnchor="end"
                  fill="rgba(14,12,10,0.70)"
                >
                  {lbl.slice(0, 7)}
                </text>
                {series.map((sVals, si) => {
                  const v = Math.max(0, sVals[li] ?? 0);
                  const bw = Math.max(2, ((v - minVal) / span) * innerW);
                  return (
                    <g key={si}>
                      <rect
                        x={padL}
                        y={startY + si * barH}
                        width={bw}
                        height={Math.max(2, barH - 1)}
                        fill={palette[si % palette.length]}
                        rx={1.5}
                      >
                        <title>{`${lbl} · ${seriesNames[si]}: ${v}`}</title>
                      </rect>
                      {showDataLabels && (
                        <text
                          x={padL + bw + 4}
                          y={startY + si * barH + barH / 2 + 3}
                          fontSize={8.5}
                          fill="rgba(14,12,10,0.65)"
                        >
                          {v}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </>
      ) : (
        <>
          {/* Y 轴参考网格线 */}
          {showGridlines &&
            [0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = padT + innerH * (1 - t);
              const tickVal = minVal + span * t;
              return (
                <g key={t}>
                  <line x1={padL} y1={y} x2={padL + innerW} y2={y} stroke="rgba(14,12,10,0.08)" strokeWidth={1} />
                  <text x={padL - 5} y={y + 3} fontSize={9} textAnchor="end" fill="rgba(14,12,10,0.55)">
                    {Number.isInteger(tickVal) ? tickVal : tickVal.toFixed(1)}
                  </text>
                </g>
              );
            })}

          {/* 柱状图 */}
          {kind === "bar" &&
            labels.map((_, li) => {
              const barW = Math.max(4, Math.min(28, (groupW * 0.72) / series.length));
              const startX = padL + li * groupW + (groupW - barW * series.length) / 2;
              return series.map((sVals, si) => {
                const v = sVals[li] ?? 0;
                const y = yOf(Math.max(0, v));
                const bh = Math.max(1, Math.abs(yOf(v) - zeroY));
                return (
                  <g key={`${li}-${si}`}>
                    <rect
                      x={startX + si * barW}
                      y={v >= 0 ? y : zeroY}
                      width={barW - 1}
                      height={bh}
                      fill={palette[si % palette.length]}
                      rx={1.5}
                    >
                      <title>{`${labels[li]} · ${seriesNames[si]}: ${v}`}</title>
                    </rect>
                    {showDataLabels && (
                      <text
                        x={startX + si * barW + (barW - 1) / 2}
                        y={(v >= 0 ? y : zeroY) - 3}
                        fontSize={8.5}
                        textAnchor="middle"
                        fill="rgba(14,12,10,0.72)"
                      >
                        {v}
                      </text>
                    )}
                  </g>
                );
              });
            })}

          {/* 折线图 / 面积图 */}
          {(kind === "line" || kind === "area") &&
            series.map((sVals, si) => {
              const coords = sVals.map((v, li) => ({
                x: padL + li * groupW + groupW / 2,
                y: yOf(v),
                v,
                li,
              }));
              const pts = coords.map((p) => `${p.x},${p.y}`).join(" ");
              const color = palette[si % palette.length];
              const areaPath =
                coords.length > 0
                  ? `M ${coords[0]!.x} ${zeroY} ` +
                    coords.map((p) => `L ${p.x} ${p.y}`).join(" ") +
                    ` L ${coords[coords.length - 1]!.x} ${zeroY} Z`
                  : "";
              return (
                <g key={si}>
                  {kind === "area" && areaPath && <path d={areaPath} fill={color} opacity={0.18} />}
                  <polyline fill="none" stroke={color} strokeWidth={2} points={pts} />
                  {coords.map((p) => (
                    <g key={p.li}>
                      <circle cx={p.x} cy={p.y} r={3} fill="#FFFFFF" stroke={color} strokeWidth={2}>
                        <title>{`${labels[p.li]} · ${seriesNames[si]}: ${p.v}`}</title>
                      </circle>
                      {showDataLabels && (
                        <text x={p.x} y={p.y - 6} fontSize={8.5} textAnchor="middle" fill="rgba(14,12,10,0.72)">
                          {p.v}
                        </text>
                      )}
                    </g>
                  ))}
                </g>
              );
            })}

          {/* 散点图 */}
          {kind === "scatter" &&
            series.map((sVals, si) => {
              const color = palette[si % palette.length];
              return sVals.map((v, li) => {
                const cx = padL + li * groupW + groupW / 2;
                const cy = yOf(v);
                return (
                  <g key={`${si}-${li}`}>
                    <circle cx={cx} cy={cy} r={4} fill={color} opacity={0.85}>
                      <title>{`${labels[li]} · ${seriesNames[si]}: ${v}`}</title>
                    </circle>
                    {showDataLabels && (
                      <text x={cx} y={cy - 6} fontSize={8.5} textAnchor="middle" fill="rgba(14,12,10,0.72)">
                        {v}
                      </text>
                    )}
                  </g>
                );
              });
            })}

          {/* X 轴标签 */}
          {labels.map((lbl, li) => (
            <text
              key={li}
              x={padL + li * groupW + groupW / 2}
              y={padT + innerH + 15}
              fontSize={10}
              textAnchor="middle"
              fill="rgba(14,12,10,0.70)"
            >
              {lbl.slice(0, 8)}
            </text>
          ))}
        </>
      )}
    </svg>
  );
}

export interface FloatingChartLayerProps {
  charts: readonly FloatingChartSpec[];
  data: SheetDataModel;
  selectedChartId?: string | null;
  onSelectChart?: (id: string) => void;
  onUpdateChart: (id: string, patch: Partial<FloatingChartSpec>, commit?: boolean) => void;
  onRemoveChart: (id: string) => void;
}

/**
 * M6+ED-X-R-16 · 与工作表数据实时双向联动的浮动图表覆盖层（7 类图表 + 4 套配色 + 图例/数据标签/网格线/行列转置）。
 */
export function FloatingChartLayer({
  charts,
  data,
  selectedChartId,
  onSelectChart,
  onUpdateChart,
  onRemoveChart,
}: FloatingChartLayerProps) {
  const dragState = useRef<
    | { kind: "move"; id: string; startX: number; startY: number; origX: number; origY: number }
    | { kind: "resize"; id: string; startX: number; startY: number; origW: number; origH: number }
    | null
  >(null);

  const startWindowDrag = (
    next:
      | { kind: "move"; id: string; startX: number; startY: number; origX: number; origY: number }
      | { kind: "resize"; id: string; startX: number; startY: number; origW: number; origH: number },
  ) => {
    dragState.current = next;
    let lastPatch: Partial<FloatingChartSpec> | null = null;
    const onMove = (ev: MouseEvent) => {
      const d = dragState.current;
      if (!d) return;
      if (d.kind === "move") {
        lastPatch = {
          x: Math.max(8, d.origX + (ev.clientX - d.startX)),
          y: Math.max(8, d.origY + (ev.clientY - d.startY)),
        };
        onUpdateChart(d.id, lastPatch, false);
      } else {
        lastPatch = {
          width: Math.max(240, Math.min(820, d.origW + (ev.clientX - d.startX))),
          height: Math.max(160, Math.min(620, d.origH + (ev.clientY - d.startY))),
        };
        onUpdateChart(d.id, lastPatch, false);
      }
    };
    const onUp = () => {
      const d = dragState.current;
      dragState.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (d && lastPatch) {
        onUpdateChart(d.id, lastPatch, true);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (charts.length === 0) return null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 25 }}>
      {charts.map((chart) => {
        const parsed = extractChartSeries(data, chart.range, Boolean(chart.transpose));
        const isSelected = selectedChartId === chart.id;
        const readOnly = Boolean(chart.readOnly);
        const external = Boolean(chart.external);
        const locked = readOnly || external;
        const palette = CHART_PALETTES[(chart.paletteIdx ?? 0) % CHART_PALETTES.length]!;
        return (
          <div
            key={chart.id}
            data-testid={`sheet-chart-${chart.id}`}
            onMouseDown={() => onSelectChart?.(chart.id)}
            style={{
              position: "absolute",
              left: `${chart.x}px`,
              top: `${chart.y}px`,
              width: `${chart.width}px`,
              height: `${chart.height}px`,
              pointerEvents: "auto",
              background: "var(--bg-card, #FFFFFF)",
              border: isSelected
                ? "1.5px solid var(--rust, #C24A2A)"
                : "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
              borderRadius: "4px",
              boxShadow: isSelected
                ? "0 12px 32px rgba(194, 74, 42, 0.16)"
                : "0 10px 28px rgba(14, 12, 10, 0.14)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                if (locked) return;
                startWindowDrag({
                  kind: "move",
                  id: chart.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: chart.x,
                  origY: chart.y,
                });
              }}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "4px 8px",
                background: "var(--bg-elevated, #F8F5EC)",
                borderBottom: "1px solid var(--rule)",
                cursor: "move",
                fontSize: "11px",
                userSelect: "none",
              }}
            >
              <strong style={{ color: "var(--ink)" }}>{chart.title}</strong>
              <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
                {locked && (
                  <span
                    data-testid={`sheet-chart-readonly-${chart.id}`}
                    title={
                      external
                        ? "原生图表（只读保留，不修改原样式）"
                        : "复杂图表仅只读展示，保存时原样保留"
                    }
                    style={{
                      fontSize: "10px",
                      padding: "1px 5px",
                      borderRadius: "2px",
                      background: "rgba(181, 138, 46, 0.16)",
                      color: "var(--gold, #B58A2E)",
                      fontWeight: 600,
                      maxWidth: "230px",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {external
                      ? "原生图表（只读保留，不修改原样式）"
                      : "只读"}
                  </span>
                )}
                {!locked && (
                  [
                    { k: "bar", t: "柱" },
                    { k: "line", t: "折" },
                    { k: "pie", t: "饼" },
                  ] as const
                ).map(({ k, t }) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => onUpdateChart(chart.id, { kind: k })}
                    style={{
                      border: "none",
                      background: chart.kind === k ? "var(--rust-bg)" : "transparent",
                      color: chart.kind === k ? "var(--rust)" : "var(--ink-3)",
                      fontSize: "11px",
                      padding: "1px 5px",
                      borderRadius: "2px",
                      cursor: "pointer",
                    }}
                  >
                    {t}
                  </button>
                ))}
                {!locked && (
                <button
                  type="button"
                  title="关闭图表"
                  onClick={() => onRemoveChart(chart.id)}
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "var(--ink-3)",
                    cursor: "pointer",
                    fontSize: "12px",
                    padding: "0 4px",
                  }}
                >
                  ✕
                </button>
                )}
              </div>
            </div>
            <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
              {readOnly ? (
                <div
                  style={{
                    height: "100%",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "6px",
                    color: "var(--ink-3)",
                    fontSize: "12px",
                    background:
                      "repeating-linear-gradient(135deg, rgba(181,138,46,0.04) 0 8px, transparent 8px 16px)",
                  }}
                >
                  <span style={{ fontSize: "18px" }}>🔒</span>
                  <span>复杂图表（只读展示）</span>
                  <span style={{ fontSize: "10px", color: "var(--ink-4)" }}>
                    保存时原 XML 原样保留
                  </span>
                </div>
              ) : (
                <ChartSvg
                  kind={chart.kind}
                  parsed={parsed}
                  w={chart.width}
                  h={chart.height - 28}
                  showLegend={chart.showLegend !== false}
                  showDataLabels={Boolean(chart.showDataLabels)}
                  showGridlines={chart.showGridlines !== false}
                  palette={palette}
                />
              )}
              {!locked && (
                <div
                  title="拖拽缩放图表尺寸"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    startWindowDrag({
                      kind: "resize",
                      id: chart.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origW: chart.width,
                      origH: chart.height,
                    });
                  }}
                  style={{
                    position: "absolute",
                    right: 0,
                    bottom: 0,
                    width: "14px",
                    height: "14px",
                    cursor: "nwse-resize",
                    background:
                      "linear-gradient(135deg, transparent 50%, var(--rule-strong, rgba(14,12,10,0.3)) 50%)",
                  }}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
