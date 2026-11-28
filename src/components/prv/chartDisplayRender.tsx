import type { ReactNode } from "react";
import type { ChartDisplay } from "../../docxEngine/types";

function normalizeHexColor(hex: string | undefined): string | undefined {
  if (!hex || hex === "auto") return undefined;
  const cleaned = hex.replace(/^#/, "").trim();
  return /^[0-9a-f]{6}$/i.test(cleaned) ? `#${cleaned}` : undefined;
}

/** 原生图表（ChartDisplay）→ React SVG/卡片；预览与编辑草稿的受保护图表共用，保证两端观感一致。 */
export function renderChartDisplay(chart: ChartDisplay, textColor: string | undefined): ReactNode {
  const palette = chart.palette?.map((c) => `#${c.replace(/^#/, "")}`) ?? [
    "#2563eb",
    "#059669",
    "#d97706",
    "#dc2626",
    "#7c3aed",
  ];
  if (chart.kind === "bar" && !chart.grouping && chart.categories.length && chart.series.length) {
    const width = 600;
    const height = 340;
    const horizontal = chart.horizontal === true;
    const left = horizontal ? 104 : 52;
    const right = width - 24;
    const top = chart.title ? 42 : 18;
    const bottom = height - (chart.legendPos ? 68 : 46);
    const categories = chart.categories.slice(0, 64);
    const values = chart.series.flatMap((series) => series.values.slice(0, categories.length).filter((value): value is number => value !== null && Number.isFinite(value)));
    const min = values.reduce((limit, value) => Math.min(limit, value), 0);
    const max = values.reduce((limit, value) => Math.max(limit, value), 1);
    const valuePosition = (value: number) => horizontal
      ? left + (value - min) / (max - min) * (right - left)
      : bottom - (value - min) / (max - min) * (bottom - top);
    const zero = valuePosition(0);
    const band = (horizontal ? bottom - top : right - left) / categories.length;
    const bar = band * 0.76 / chart.series.length;
    const seriesColor = (index: number) => normalizeHexColor(chart.series[index].color) ?? palette[index % palette.length] ?? "#2563eb";
    return (
      <div className="docx-chart-card" style={{ width: chart.widthPx ? `${chart.widthPx}px` : "100%", maxWidth: "100%", margin: "0 auto" }}>
        <svg role="img" aria-label={chart.title ?? "柱状图"} viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet" style={{ display: "block", width: "100%", aspectRatio: chart.widthPx && chart.heightPx ? `${chart.widthPx} / ${chart.heightPx}` : `${width} / ${height}` }}>
          {chart.title && <text x={width / 2} y={25} textAnchor="middle" fontSize="17" fill={textColor}>{chart.title}</text>}
          {[0, 1, 2, 3, 4].map((step) => {
            const value = min + (max - min) * step / 4;
            const at = valuePosition(value);
            return horizontal
              ? <g key={step}><line x1={at} x2={at} y1={top} y2={bottom} stroke="#d7dee6" /><text x={at} y={bottom + 17} textAnchor="middle" fontSize="11">{Number(value.toPrecision(4))}</text></g>
              : <g key={step}><line x1={left} x2={right} y1={at} y2={at} stroke="#d7dee6" /><text x={left - 7} y={at + 4} textAnchor="end" fontSize="11">{Number(value.toPrecision(4))}</text></g>;
          })}
          {categories.map((category, index) => {
            const start = (horizontal ? top : left) + index * band;
            return (
              <g key={index}>
                {chart.series.map((series, seriesIndex) => {
                  const value = series.values[index];
                  if (value == null || !Number.isFinite(value)) return null;
                  const at = valuePosition(value);
                  const axis = start + band * 0.12 + seriesIndex * bar;
                  return <rect key={seriesIndex} x={horizontal ? Math.min(zero, at) : axis}
                    y={horizontal ? axis : Math.min(zero, at)}
                    width={horizontal ? Math.abs(at - zero) : bar}
                    height={horizontal ? bar : Math.abs(at - zero)} fill={seriesColor(seriesIndex)}>
                    <title>{`${category} · ${series.name ?? ""} ${value}`}</title>
                  </rect>;
                })}
                {(categories.length <= 14 || index % Math.ceil(categories.length / 14) === 0) && (
                  horizontal
                    ? <text x={left - 7} y={start + band / 2 + 4} textAnchor="end" fontSize="11">{category.slice(0, 14)}</text>
                    : <text x={start + band / 2} y={bottom + 17} textAnchor="middle" fontSize="11">{category.slice(0, 14)}</text>
                )}
              </g>
            );
          })}
          {chart.legendPos && chart.series.slice(0, 5).map((series, index) => {
            const x = 56 + index * (width - 104) / Math.min(chart.series.length, 5);
            return <g key={index}><rect x={x} y={height - 21} width={10} height={10} fill={seriesColor(index)} /><text x={x + 14} y={height - 12} fontSize="11">{series.name?.slice(0, 12)}</text></g>;
          })}
        </svg>
      </div>
    );
  }
  return (
    <div
      className="docx-chart-card"
      style={{
        width: chart.widthPx ? `${Math.min(chart.widthPx, 640)}px` : "100%",
        maxWidth: "100%",
        border: "1px solid #e5e7eb",
        borderRadius: 6,
        padding: "12px 16px",
        margin: "8px 0",
        background: "#fafafa",
      }}
    >
      {chart.title && (
        <div style={{ fontWeight: 600, fontSize: "11pt", textAlign: "center", marginBottom: 8, color: textColor }}>
          {chart.title}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {chart.series.map((s, si) => {
          const color = normalizeHexColor(s.color) ?? palette[si % palette.length];
          const maxVal = Math.max(1, ...s.values.map((v) => Math.abs(v ?? 0)));
          return (
            <div key={si} style={{ fontSize: "9.5pt" }}>
              {s.name && <div style={{ fontWeight: 500, marginBottom: 2, color: "#374151" }}>{s.name}</div>}
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                {s.values.slice(0, 8).map((val, vi) => {
                  const pct = val !== null ? Math.round((Math.abs(val) / maxVal) * 100) : 0;
                  const cat = chart.categories[vi] ?? `${vi + 1}`;
                  return (
                    <div key={vi} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 72, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#6b7280" }}>
                        {cat}
                      </span>
                      <div style={{ flex: 1, height: 10, background: "#e5e7eb", borderRadius: 3, overflow: "hidden" }}>
                        <div style={{ width: `${pct}%`, height: "100%", background: color }} />
                      </div>
                      <span style={{ width: 48, textAlign: "right", fontVariantNumeric: "tabular-nums", color: "#374151" }}>
                        {val ?? "-"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

