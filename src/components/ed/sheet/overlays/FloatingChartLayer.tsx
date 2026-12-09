import { forwardRef, useImperativeHandle, useRef, type CSSProperties, type MutableRefObject } from "react";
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

/** WP-2.4B-4 · 图表框最小 / 最大尺寸（视口像素，等价于 100% 缩放下的尺寸）。 */
export const CHART_MIN_WIDTH = 240;
export const CHART_MIN_HEIGHT = 160;
export const CHART_MAX_WIDTH = 820;
export const CHART_MAX_HEIGHT = 620;

/** 8 向缩放手柄：四角 + 四边。 */
export type ChartResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** 浮动图表矩形：`x/y` 为工作表世界坐标（与 `LayoutIndex.rowTop/colLeft` 同坐标系、含缩放）。 */
export interface ChartRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 图表世界坐标 → 视口像素的换算基准。
 * 与 `LayoutIndex.cellScreenRect` 同口径：左/上表头偏移固定加回，冻结象限不随滚动位移。
 */
export interface ChartViewportMetrics {
  headerWidth: number;
  headerHeight: number;
  freezeWidth: number;
  freezeHeight: number;
  scrollLeft: number;
  scrollTop: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/**
 * WP-2.4B-4 · 图表「世界坐标 → 视口像素」：渲染与滚动同步的唯一换算入口。
 * 世界坐标 x 落在冻结列内时不做滚动位移（与冻结象限一致），其余减去滚动偏移。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-SHEET-338
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartAndViewport | out=ChartViewportRect | does_not=own_decision
 */
export function chartViewportRect(rect: ChartRect, viewport: ChartViewportMetrics): ChartRect {
  const x =
    viewport.headerWidth + (rect.x < viewport.freezeWidth ? rect.x : rect.x - viewport.scrollLeft);
  const y =
    viewport.headerHeight + (rect.y < viewport.freezeHeight ? rect.y : rect.y - viewport.scrollTop);
  return { x, y, width: rect.width, height: rect.height };
}

/**
 * WP-2.4B-4 · 视口像素 → 世界坐标（拖拽落盘 / 首次迁移）。
 *
 * 反向换算一律走「可滚动区」口径：视口像素减去表头偏移再加回滚动位。
 * 首次迁移必须用它——旧口径渲染的图表从不考虑冻结，只有可滚动区反算才能保持
 * 旧坐标的视觉位置完全不变；新建图表同样落在可滚动区。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-SHEET-339
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartAndViewportPoint | out=WorldPoint | does_not=own_decision
 */
export function chartViewportToWorld(
  point: { x: number; y: number },
  viewport: Omit<ChartViewportMetrics, "freezeWidth" | "freezeHeight"> & {
    scrollLeft: number;
    scrollTop: number;
  },
): { x: number; y: number } {
  return {
    x: point.x - viewport.headerWidth + viewport.scrollLeft,
    y: point.y - viewport.headerHeight + viewport.scrollTop,
  };
}

/** 拖动图表标题栏：位置按世界坐标平移，左上越界钳制到 0（不脱离工作表原点）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-SHEET-340
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartRectAndDelta | out=MovedChartRect | does_not=own_decision
 */
export function moveChartRect(rect: ChartRect, dx: number, dy: number): ChartRect {
  return {
    ...rect,
    x: Math.max(0, rect.x + dx),
    y: Math.max(0, rect.y + dy),
  };
}

/**
 * WP-2.4B-4 · 8 向缩放手柄换算：左/上类手柄同时改位置与尺寸，尺寸钳制在
 * 240×160 ~ 820×620；越界到工作表原点时收缩尺寸而不是让 x/y 变负。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-SHEET-341
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartRectAndHandle | out=ResizedChartRect | does_not=own_decision
 */
export function resizeChartRect(
  rect: ChartRect,
  handle: ChartResizeHandle,
  dx: number,
  dy: number,
): ChartRect {
  let { x, y, width, height } = rect;
  if (handle.includes("w")) {
    const nextWidth = clamp(width - dx, CHART_MIN_WIDTH, CHART_MAX_WIDTH);
    x += width - nextWidth;
    width = nextWidth;
  } else if (handle.includes("e")) {
    width = clamp(width + dx, CHART_MIN_WIDTH, CHART_MAX_WIDTH);
  }
  if (handle.includes("n")) {
    const nextHeight = clamp(height - dy, CHART_MIN_HEIGHT, CHART_MAX_HEIGHT);
    y += height - nextHeight;
    height = nextHeight;
  } else if (handle.includes("s")) {
    height = clamp(height + dy, CHART_MIN_HEIGHT, CHART_MAX_HEIGHT);
  }
  if (x < 0) {
    width = clamp(width + x, CHART_MIN_WIDTH, CHART_MAX_WIDTH);
    x = 0;
  }
  if (y < 0) {
    height = clamp(height + y, CHART_MIN_HEIGHT, CHART_MAX_HEIGHT);
    y = 0;
  }
  return { x, y, width, height };
}

const CHART_RESIZE_HANDLES: ReadonlyArray<{
  dir: ChartResizeHandle;
  title: string;
  cursor: string;
  style: CSSProperties;
}> = [
  { dir: "nw", title: "左上缩放", cursor: "nwse-resize", style: { left: -4, top: -4 } },
  { dir: "n", title: "上边缩放", cursor: "ns-resize", style: { left: "50%", top: -4, marginLeft: -4 } },
  { dir: "ne", title: "右上缩放", cursor: "nesw-resize", style: { right: -4, top: -4 } },
  { dir: "e", title: "右边缩放", cursor: "ew-resize", style: { right: -4, top: "50%", marginTop: -4 } },
  { dir: "se", title: "右下缩放", cursor: "nwse-resize", style: { right: -4, bottom: -4 } },
  { dir: "s", title: "下边缩放", cursor: "ns-resize", style: { left: "50%", bottom: -4, marginLeft: -4 } },
  { dir: "sw", title: "左下缩放", cursor: "nesw-resize", style: { left: -4, bottom: -4 } },
  { dir: "w", title: "左边缩放", cursor: "ew-resize", style: { left: -4, top: "50%", marginTop: -4 } },
];

/** 从工作表选区抽取图表类别标签与数值序列（支持行列转置）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-SHEET-342
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartModel | out=ChartSeriesList | does_not=own_decision
 */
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

export interface FloatingChartLayerHandle {
  /** WP-2.4B-4：滚动期在同一 rAF 内命令式同步图表位置（不触发 React 整树重渲染）。 */
  syncScroll: () => void;
}

export interface FloatingChartLayerProps {
  charts: readonly FloatingChartSpec[];
  data: SheetDataModel;
  selectedChartId?: string | null;
  /** 当前工作表视口几何（表头偏移、冻结边界、渲染时滚动位）。 */
  viewport?: ChartViewportMetrics;
  /** 滚动位实时引用：滚动期由 `syncScroll` 读取，保证图表与 Canvas 同帧位移。 */
  scrollRef?: MutableRefObject<{ left: number; top: number }>;
  onSelectChart?: (id: string) => void;
  onUpdateChart: (id: string, patch: Partial<FloatingChartSpec>, commit?: boolean) => void;
  onRemoveChart: (id: string) => void;
  /** WP-3.4b：把图表导出为矢量 SVG / @2x PNG（供 DOCX 嵌入）。 */
  onExportChart?: (id: string, format: "png" | "svg") => void;
}

type ChartDragState =
  | { kind: "move"; id: string; startX: number; startY: number; orig: ChartRect }
  | {
      kind: "resize";
      id: string;
      startX: number;
      startY: number;
      orig: ChartRect;
      handle: ChartResizeHandle;
    };

/**
 * M6+ED-X-R-16 · 与工作表数据实时双向联动的浮动图表覆盖层（7 类图表 + 4 套配色 + 图例/数据标签/网格线/行列转置）。
 */
export const FloatingChartLayer = forwardRef<FloatingChartLayerHandle, FloatingChartLayerProps>(
  function FloatingChartLayer(
    {
      charts,
      data,
      selectedChartId,
      viewport,
      scrollRef,
      onSelectChart,
      onUpdateChart,
      onRemoveChart,
      onExportChart,
    },
    ref,
  ) {
    const dragState = useRef<ChartDragState | null>(null);
    const nodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    const latestRef = useRef({ charts, viewport, scrollRef });
    latestRef.current = { charts, viewport, scrollRef };

    const resolveViewport = (): ChartViewportMetrics => {
      const base = latestRef.current.viewport;
      const scroll = latestRef.current.scrollRef?.current;
      return {
        headerWidth: base?.headerWidth ?? 0,
        headerHeight: base?.headerHeight ?? 0,
        freezeWidth: base?.freezeWidth ?? 0,
        freezeHeight: base?.freezeHeight ?? 0,
        scrollLeft: scroll?.left ?? base?.scrollLeft ?? 0,
        scrollTop: scroll?.top ?? base?.scrollTop ?? 0,
      };
    };

    useImperativeHandle(
      ref,
      () => ({
        syncScroll() {
          const metrics = resolveViewport();
          for (const chart of latestRef.current.charts) {
            const node = nodeRefs.current.get(chart.id);
            if (!node) continue;
            const rect = chartViewportRect(chart, metrics);
            node.style.left = `${rect.x}px`;
            node.style.top = `${rect.y}px`;
          }
        },
      }),
      [],
    );

    const startWindowDrag = (next: ChartDragState) => {
      dragState.current = next;
      let lastPatch: Partial<FloatingChartSpec> | null = null;
      const onMove = (ev: MouseEvent) => {
        const d = dragState.current;
        if (!d) return;
        const dx = ev.clientX - d.startX;
        const dy = ev.clientY - d.startY;
        if (d.kind === "move") {
          const rect = moveChartRect(d.orig, dx, dy);
          lastPatch = { x: rect.x, y: rect.y };
        } else {
          const rect = resizeChartRect(d.orig, d.handle, dx, dy);
          lastPatch = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }
        onUpdateChart(d.id, lastPatch, false);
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

    const metrics = resolveViewport();

    return (
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 25 }}>
        {charts.map((chart) => {
          const parsed = extractChartSeries(data, chart.range, Boolean(chart.transpose));
          const isSelected = selectedChartId === chart.id;
          const readOnly = Boolean(chart.readOnly);
          const external = Boolean(chart.external);
          const locked = readOnly || external;
          const palette = CHART_PALETTES[(chart.paletteIdx ?? 0) % CHART_PALETTES.length]!;
          const screenRect = chartViewportRect(
            { x: chart.x, y: chart.y, width: chart.width, height: chart.height },
            metrics,
          );
          return (
            <div
              key={chart.id}
              data-testid={`sheet-chart-${chart.id}`}
              ref={(node) => {
                if (node) nodeRefs.current.set(chart.id, node);
                else nodeRefs.current.delete(chart.id);
              }}
              onMouseDown={() => onSelectChart?.(chart.id)}
              style={{
                position: "absolute",
                left: `${screenRect.x}px`,
                top: `${screenRect.y}px`,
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
                overflow: "visible",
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
                    orig: { x: chart.x, y: chart.y, width: chart.width, height: chart.height },
                  });
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "4px 8px",
                  background: "var(--bg-elevated, #F8F5EC)",
                  borderBottom: "1px solid var(--rule)",
                  borderRadius: "4px 4px 0 0",
                  cursor: locked ? "default" : "move",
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
                {!locked && onExportChart && (
                  <>
                    <button
                      type="button"
                      data-testid={`sheet-chart-export-png-${chart.id}`}
                      title="导出图表 PNG（@2x，供 DOCX 嵌入）"
                      onClick={() => onExportChart(chart.id, "png")}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "var(--ink-3)",
                        cursor: "pointer",
                        fontSize: "10px",
                        padding: "0 4px",
                      }}
                    >
                      PNG
                    </button>
                    <button
                      type="button"
                      data-testid={`sheet-chart-export-svg-${chart.id}`}
                      title="导出图表 SVG（矢量）"
                      onClick={() => onExportChart(chart.id, "svg")}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "var(--ink-3)",
                        cursor: "pointer",
                        fontSize: "10px",
                        padding: "0 4px",
                      }}
                    >
                      SVG
                    </button>
                  </>
                )}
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
            </div>
            {isSelected &&
              !locked &&
              CHART_RESIZE_HANDLES.map((handle) => (
                  <div
                    key={handle.dir}
                    data-testid={`sheet-chart-handle-${chart.id}-${handle.dir}`}
                    title={handle.title}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      startWindowDrag({
                        kind: "resize",
                        id: chart.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        orig: { x: chart.x, y: chart.y, width: chart.width, height: chart.height },
                        handle: handle.dir,
                      });
                    }}
                    style={{
                      position: "absolute",
                      width: "8px",
                      height: "8px",
                      background: "var(--bg-card, #FFFFFF)",
                      border: "1.5px solid var(--rust, #C24A2A)",
                      borderRadius: "1px",
                      boxSizing: "border-box",
                      cursor: handle.cursor,
                      zIndex: 6,
                      ...handle.style,
                    }}
                  />
                ))}
          </div>
        );
      })}
    </div>
  );
  },
);
