import { useRef } from "react";
import { cellToEditText } from "../../../../services/xlsxService";
import type { GridRange } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";

export type SheetChartKind = "bar" | "line" | "pie";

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
}

export interface ChartSeriesData {
  labels: string[];
  seriesNames: string[];
  series: number[][];
}

const PALETTE = ["#C24A2A", "#2E6F4A", "#B58A2E", "#1D4ED8", "#6D28D9", "#374151"];

/** 从工作表选区抽取图表类别标签与数值序列（首列为类别，首行若为文本则为系列名）。 */
export function extractChartSeries(data: SheetDataModel, range: GridRange): ChartSeriesData {
  const rows = range.endRow - range.startRow + 1;
  const cols = range.endCol - range.startCol + 1;
  if (rows <= 0 || cols <= 0) return { labels: [], seriesNames: [], series: [] };

  // 单列数据：自动生成序号标签
  if (cols === 1) {
    const labels: string[] = [];
    const values: number[] = [];
    for (let r = range.startRow; r <= range.endRow; r += 1) {
      const cell = data.getCell(r, range.startCol);
      if (cell?.value.kind === "number" && Number.isFinite(cell.value.value)) {
        labels.push(`第${r + 1}行`);
        values.push(cell.value.value);
      }
    }
    return { labels, seriesNames: ["数值"], series: [values] };
  }

  // 检查首行是否为表头（第 2 列起为文本）
  const firstValCell = data.getCell(range.startRow, range.startCol + 1);
  const hasHeader = rows >= 2 && firstValCell?.value.kind === "text";
  const dataStartRow = hasHeader ? range.startRow + 1 : range.startRow;

  const seriesNames: string[] = [];
  for (let c = range.startCol + 1; c <= range.endCol; c += 1) {
    seriesNames.push(hasHeader ? cellToEditText(data.getCell(range.startRow, c)) || `系列${c}` : `系列${c - range.startCol}`);
  }

  const labels: string[] = [];
  const series: number[][] = seriesNames.map(() => []);
  for (let r = dataStartRow; r <= range.endRow; r += 1) {
    labels.push(cellToEditText(data.getCell(r, range.startCol)) || `项${r - dataStartRow + 1}`);
    for (let s = 0; s < seriesNames.length; s += 1) {
      const cell = data.getCell(r, range.startCol + 1 + s);
      const val = cell?.value.kind === "number" && Number.isFinite(cell.value.value) ? cell.value.value : 0;
      series[s]!.push(val);
    }
  }
  return { labels, seriesNames, series };
}

function ChartSvg({ kind, parsed, w, h }: { kind: SheetChartKind; parsed: ChartSeriesData; w: number; h: number }) {
  const { labels, series, seriesNames } = parsed;
  if (labels.length === 0 || series.length === 0) {
    return (
      <div style={{ padding: "24px", fontSize: "12px", color: "var(--ink-4)", textAlign: "center" }}>
        所选区域无可视化数值数据
      </div>
    );
  }

  const padL = 42;
  const padR = 14;
  const padT = 14;
  const padB = 30;
  const innerW = Math.max(40, w - padL - padR);
  const innerH = Math.max(40, h - padT - padB);

  if (kind === "pie") {
    const vals = series[0]!.map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = w * 0.4;
    const cy = h * 0.5;
    const radius = Math.min(w * 0.3, h * 0.38);
    let acc = -Math.PI / 2;
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block" }}>
        {vals.map((v, idx) => {
          const angle = (v / total) * Math.PI * 2;
          const x1 = cx + radius * Math.cos(acc);
          const y1 = cy + radius * Math.sin(acc);
          acc += angle;
          const x2 = cx + radius * Math.cos(acc);
          const y2 = cy + radius * Math.sin(acc);
          const large = angle > Math.PI ? 1 : 0;
          const d = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
          return (
            <path key={idx} d={d} fill={PALETTE[idx % PALETTE.length]} stroke="#FFFFFF" strokeWidth={1.5}>
              <title>{`${labels[idx]}: ${v} (${((v / total) * 100).toFixed(1)}%)`}</title>
            </path>
          );
        })}
        {labels.slice(0, 6).map((lbl, idx) => (
          <g key={idx} transform={`translate(${w * 0.72}, ${18 + idx * 18})`}>
            <rect width={9} height={9} rx={1} fill={PALETTE[idx % PALETTE.length]} />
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
      {/* Y 轴参考网格线 */}
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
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

      {/* 柱状图或折线图 */}
      {kind === "bar" &&
        labels.map((_, li) => {
          const barW = Math.max(4, Math.min(28, (groupW * 0.72) / series.length));
          const startX = padL + li * groupW + (groupW - barW * series.length) / 2;
          return series.map((sVals, si) => {
            const v = sVals[li] ?? 0;
            const y = yOf(Math.max(0, v));
            const bh = Math.max(1, Math.abs(yOf(v) - zeroY));
            return (
              <rect
                key={`${li}-${si}`}
                x={startX + si * barW}
                y={v >= 0 ? y : zeroY}
                width={barW - 1}
                height={bh}
                fill={PALETTE[si % PALETTE.length]}
                rx={1}
              >
                <title>{`${labels[li]} · ${seriesNames[si]}: ${v}`}</title>
              </rect>
            );
          });
        })}

      {kind === "line" &&
        series.map((sVals, si) => {
          const pts = sVals
            .map((v, li) => `${padL + li * groupW + groupW / 2},${yOf(v)}`)
            .join(" ");
          const color = PALETTE[si % PALETTE.length];
          return (
            <g key={si}>
              <polyline fill="none" stroke={color} strokeWidth={2} points={pts} />
              {sVals.map((v, li) => (
                <circle
                  key={li}
                  cx={padL + li * groupW + groupW / 2}
                  cy={yOf(v)}
                  r={3}
                  fill="#FFFFFF"
                  stroke={color}
                  strokeWidth={2}
                >
                  <title>{`${labels[li]} · ${seriesNames[si]}: ${v}`}</title>
                </circle>
              ))}
            </g>
          );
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
    </svg>
  );
}

export interface FloatingChartLayerProps {
  charts: readonly FloatingChartSpec[];
  data: SheetDataModel;
  onUpdateChart: (id: string, patch: Partial<FloatingChartSpec>) => void;
  onRemoveChart: (id: string) => void;
}

/**
 * M6 · 与工作表数据实时双向联动的浮动图表覆盖层（支持拖拽移动与柱/折/饼一键切换）。
 */
export function FloatingChartLayer({
  charts,
  data,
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
    const onMove = (ev: MouseEvent) => {
      const d = dragState.current;
      if (!d) return;
      if (d.kind === "move") {
        onUpdateChart(d.id, {
          x: Math.max(8, d.origX + (ev.clientX - d.startX)),
          y: Math.max(8, d.origY + (ev.clientY - d.startY)),
        });
      } else {
        onUpdateChart(d.id, {
          width: Math.max(240, Math.min(820, d.origW + (ev.clientX - d.startX))),
          height: Math.max(160, Math.min(620, d.origH + (ev.clientY - d.startY))),
        });
      }
    };
    const onUp = () => {
      dragState.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (charts.length === 0) return null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 25 }}>
      {charts.map((chart) => {
        const parsed = extractChartSeries(data, chart.range);
        return (
          <div
            key={chart.id}
            style={{
              position: "absolute",
              left: `${chart.x}px`,
              top: `${chart.y}px`,
              width: `${chart.width}px`,
              height: `${chart.height}px`,
              pointerEvents: "auto",
              background: "var(--bg-card, #FFFFFF)",
              border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
              borderRadius: "3px",
              boxShadow: "0 10px 28px rgba(14, 12, 10, 0.14)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div
              onMouseDown={(e) => {
                e.preventDefault();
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
              <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                {(["bar", "line", "pie"] as const).map((k) => (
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
                    {k === "bar" ? "柱" : k === "line" ? "折" : "饼"}
                  </button>
                ))}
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
              </div>
            </div>
            <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
              <ChartSvg kind={chart.kind} parsed={parsed} w={chart.width} h={chart.height - 28} />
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
            </div>
          </div>
        );
      })}
    </div>
  );
}
