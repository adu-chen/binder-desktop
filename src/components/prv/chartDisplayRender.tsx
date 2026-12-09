import type { ReactNode } from "react";
import type { ChartDisplay } from "../../docxEngine/types";
import { renderChartSvg, type ChartType } from "../ed/extensions/ColumnChart";

function normalizeHexColor(hex: string | undefined): string | undefined {
  if (!hex || hex === "auto") return undefined;
  const cleaned = hex.replace(/^#/, "").trim();
  return /^[0-9a-f]{6}$/i.test(cleaned) ? `#${cleaned}` : undefined;
}

function mapDisplayChartType(chart: ChartDisplay): ChartType | null {
  switch (chart.kind) {
    case "bar":
      return chart.horizontal ? "bar" : "column";
    case "line":
      return "line";
    case "area":
      return "area";
    case "pie":
      return typeof chart.holePct === "number" && chart.holePct > 0 ? "donut" : "pie";
    case "scatter":
      return "scatter";
    case "bubble":
      return "bubble";
    default:
      return null;
  }
}

/**
 * 原生图表（ChartDisplay）→ React SVG/卡片；
 * 常规 2D 图型（柱/条/折/面/饼/环/散点，含堆叠）复用编辑器 ColumnChart 的全图型 SVG 渲染器与 nice ticks；
 * 仅不支持的极端图型（bubble / other）降级为数据条卡片。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-074
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=ChartDisplayAndTextColor | out=RenderedChartNode | does_not=own_decision
 */
export function renderChartDisplay(chart: ChartDisplay, textColor: string | undefined): ReactNode {
  const palette = chart.palette?.map((c) => `#${c.replace(/^#/, "")}`) ?? [
    "#2563eb",
    "#059669",
    "#d97706",
    "#dc2626",
    "#7c3aed",
  ];
  const chartType = mapDisplayChartType(chart);
  const maxLen = Math.max(chart.categories.length, ...chart.series.map((s) => s.values.length), 0);
  if (chartType && chart.series.length > 0 && maxLen > 0) {
    const categories =
      chart.categories.length > 0
        ? chart.categories.slice(0, 64).map((c, idx) => (c && c.trim() ? c : `分类 ${idx + 1}`))
        : Array.from({ length: Math.min(maxLen, 64) }, (_, idx) => `分类 ${idx + 1}`);
    const series = chart.series.map((s, si) => {
      const color = normalizeHexColor(s.color) ?? palette[si % palette.length];
      return {
        name: s.name && s.name.trim() ? s.name.trim() : `系列 ${si + 1}`,
        ...(color ? { color } : {}),
        values: categories.map((_, vi) => {
          const v = s.values[vi];
          return typeof v === "number" && Number.isFinite(v) ? v : 0;
        }),
      };
    });
    const legendPos =
      chart.legendPos === "t"
        ? "top"
        : chart.legendPos === "b"
          ? "bottom"
          : chart.legendPos === "r" || chart.legendPos === "tr" || chart.legendPos === "l"
            ? "right"
            : "none";
    const width = typeof chart.widthPx === "number" && Number.isFinite(chart.widthPx)
      ? Math.max(320, Math.min(760, Math.round(chart.widthPx)))
      : 540;
    const height = typeof chart.heightPx === "number" && Number.isFinite(chart.heightPx)
      ? Math.max(200, Math.min(560, Math.round(chart.heightPx)))
      : 290;
    const svg = renderChartSvg({
      chartType,
      title: chart.title ?? "",
      categories,
      series,
      columns: categories.map((label, idx) => ({ label, value: String(series[0]?.values[idx] ?? 0) })),
      barColor: series[0]?.color ?? "#2563eb",
      stylePreset: "minimal",
      bgColor: "transparent",
      borderColor: "transparent",
      legendPos,
      showDataLabels: false,
      showGridlines: true,
      stacked: chart.grouping === "stacked" || chart.grouping === "percentStacked",
      width,
      height,
    });
    return (
      <div
        className="docx-chart-card"
        data-chart-kind={chartType}
        style={{ width: chart.widthPx ? `${chart.widthPx}px` : "100%", maxWidth: "100%", margin: "0 auto" }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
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
