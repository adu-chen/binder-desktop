import { Node, mergeAttributes } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { setObjectLayoutOffset } from "../../../services/edObjectCommands";

export type Column = { label: string; value: string };
export type ChartType = "column" | "bar" | "line" | "area" | "combo" | "funnel" | "pie" | "donut" | "scatter" | "bubble" | "radar";
export type ChartPaletteId = "office" | "academic" | "pastel" | "forest" | "vivid" | "mono";
export type ChartStylePreset = "classic" | "modern" | "minimal" | "dark" | "academic" | "elevated";
export type ChartLegendPos = "top" | "bottom" | "right" | "none";
export type ChartAlign = "left" | "center" | "right";
export type ChartQuickAction = "elements" | "style" | "data";

export interface ChartSeries {
  name: string;
  color?: string;
  values: number[];
}

export interface ChartAttrs {
  columns: Column[];
  ooxmlWrap?: string | null;
  categories?: string[] | null;
  series?: ChartSeries[] | null;
  title?: string;
  chartType?: ChartType;
  barColor?: string;
  paletteId?: ChartPaletteId;
  stylePreset?: ChartStylePreset;
  legendPos?: ChartLegendPos;
  showDataLabels?: boolean;
  showGridlines?: boolean;
  smooth?: boolean;
  stacked?: boolean;
  rounded?: boolean;
  shadow?: boolean;
  xAxisTitle?: string;
  yAxisTitle?: string;
  bgColor?: string;
  borderColor?: string;
  width?: number;
  height?: number;
  align?: ChartAlign;
}

export interface ChartQuickActionDetail {
  pos: number;
  action: ChartQuickAction;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
}

export const CHART_QUICK_ACTION_EVENT = "binder:chart-quick-action";

const VALID_CHART_TYPES = new Set<ChartType>(["column", "bar", "line", "area", "combo", "funnel", "pie", "donut", "scatter", "bubble", "radar"]);

export const CHART_TYPE_LABELS: Record<ChartType, string> = {
  column: "柱状图",
  bar: "条形图",
  line: "折线图",
  area: "面积图",
  combo: "柱线组合图",
  funnel: "漏斗图",
  pie: "饼图",
  donut: "环形图",
  scatter: "散点图",
  bubble: "气泡图",
  radar: "雷达图",
};

export interface ChartPaletteDef {
  id: ChartPaletteId;
  label: string;
  colors: readonly string[];
}

export const CHART_PALETTES: readonly ChartPaletteDef[] = [
  { id: "office", label: "商务经典", colors: ["#156082", "#E97132", "#196B24", "#0F9ED5", "#A02B93", "#4EA72E"] },
  { id: "academic", label: "学术深蓝", colors: ["#1E3A8A", "#2563EB", "#0284C7", "#0D9488", "#64748B", "#475569"] },
  { id: "pastel", label: "莫兰迪柔", colors: ["#5B8C85", "#D48C70", "#7D9D9C", "#E4B363", "#8E7C93", "#A5B592"] },
  { id: "forest", label: "森林翠绿", colors: ["#14532D", "#15803D", "#22C55E", "#84CC16", "#0D9488", "#047857"] },
  { id: "vivid", label: "活力撞色", colors: ["#E11D48", "#F97316", "#EAB308", "#10B981", "#3B82F6", "#8B5CF6"] },
  { id: "mono", label: "极简单色", colors: ["#1E293B", "#475569", "#64748B", "#94A3B8", "#CBD5E1", "#334155"] },
];

export interface ChartStylePresetDef {
  id: ChartStylePreset;
  label: string;
  bgColor: string;
  borderColor: string;
  textColor: string;
  mutedColor: string;
  gridColor: string;
  axisColor: string;
  rounded: boolean;
  shadow: boolean;
  showGridlines: boolean;
  dark: boolean;
}

export const CHART_STYLE_PRESETS: readonly ChartStylePresetDef[] = [
  {
    id: "classic",
    label: "经典办公",
    bgColor: "#FFFFFF",
    borderColor: "#E2E8F0",
    textColor: "#1E293B",
    mutedColor: "#64748B",
    gridColor: "#E2E8F0",
    axisColor: "#94A3B8",
    rounded: false,
    shadow: false,
    showGridlines: true,
    dark: false,
  },
  {
    id: "modern",
    label: "现代圆角",
    bgColor: "#FFFFFF",
    borderColor: "#E5E7EB",
    textColor: "#111827",
    mutedColor: "#6B7280",
    gridColor: "#F1F5F9",
    axisColor: "#CBD5E1",
    rounded: true,
    shadow: false,
    showGridlines: true,
    dark: false,
  },
  {
    id: "minimal",
    label: "极简无框",
    bgColor: "transparent",
    borderColor: "transparent",
    textColor: "#1F2937",
    mutedColor: "#6B7280",
    gridColor: "#F3F4F6",
    axisColor: "#D1D5DB",
    rounded: true,
    shadow: false,
    showGridlines: false,
    dark: false,
  },
  {
    id: "dark",
    label: "深色暗黑",
    bgColor: "#181C24",
    borderColor: "#2E3545",
    textColor: "#F1F5F9",
    mutedColor: "#94A3B8",
    gridColor: "#283040",
    axisColor: "#475569",
    rounded: true,
    shadow: true,
    showGridlines: true,
    dark: true,
  },
  {
    id: "academic",
    label: "学术细线",
    bgColor: "#FFFFFF",
    borderColor: "#CBD5E1",
    textColor: "#0F172A",
    mutedColor: "#475569",
    gridColor: "#E2E8F0",
    axisColor: "#334155",
    rounded: false,
    shadow: false,
    showGridlines: true,
    dark: false,
  },
  {
    id: "elevated",
    label: "立体投影",
    bgColor: "#FAFBFD",
    borderColor: "#E2E8F0",
    textColor: "#0F172A",
    mutedColor: "#64748B",
    gridColor: "#E2E8F0",
    axisColor: "#94A3B8",
    rounded: true,
    shadow: true,
    showGridlines: true,
    dark: false,
  },
];

const INITIAL_COLUMNS: Column[] = [
  { label: "一月", value: "10" },
  { label: "二月", value: "20" },
  { label: "三月", value: "15" },
];

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-248
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawChartType | out=ChartType | does_not=own_decision
 */
export function normalizeChartType(raw: unknown): ChartType {
  return typeof raw === "string" && VALID_CHART_TYPES.has(raw as ChartType) ? (raw as ChartType) : "column";
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-249
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PresetId | out=ChartStylePresetDef | does_not=own_decision
 */
export function getStylePresetDef(id: unknown): ChartStylePresetDef {
  return CHART_STYLE_PRESETS.find((p) => p.id === id) ?? CHART_STYLE_PRESETS[0];
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-250
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PaletteId | out=ChartPaletteDef | does_not=own_decision
 */
export function getPaletteDef(id: unknown): ChartPaletteDef {
  return CHART_PALETTES.find((p) => p.id === id) ?? CHART_PALETTES[0];
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-251
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartAttributes | out=NormalizedChartData | does_not=own_decision
 */
export function normalizeChartData(attrs: Partial<ChartAttrs>): { categories: string[]; series: ChartSeries[] } {
  const rawCats = attrs.categories;
  const rawSeries = attrs.series;
  if (
    Array.isArray(rawCats) &&
    rawCats.length > 0 &&
    Array.isArray(rawSeries) &&
    rawSeries.length > 0 &&
    rawSeries.every((s) => s && typeof s.name === "string" && Array.isArray(s.values))
  ) {
    const categories = rawCats.map((c, idx) => (typeof c === "string" && c.trim() ? c : `分类 ${idx + 1}`));
    const series = rawSeries.map((s, sIdx) => ({
      name: s.name.trim() || `系列 ${sIdx + 1}`,
      color: typeof s.color === "string" && s.color ? s.color : undefined,
      values: categories.map((_, cIdx) => {
        const n = Number(s.values[cIdx]);
        return Number.isFinite(n) ? n : 0;
      }),
    }));
    return { categories, series };
  }

  const cols = Array.isArray(attrs.columns) && attrs.columns.length > 0 ? attrs.columns : INITIAL_COLUMNS;
  return {
    categories: cols.map((c) => c.label),
    series: [
      {
        name: "系列 1",
        values: cols.map((c) => {
          const n = Number(c.value);
          return Number.isFinite(n) ? n : 0;
        }),
      },
    ],
  };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-252
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartCategoriesAndSeries | out=ColumnList | does_not=own_decision
 */
export function syncColumnsFromMatrix(categories: string[], series: ChartSeries[]): Column[] {
  const first = series[0];
  return categories.map((label, idx) => ({
    label: label || `分类 ${idx + 1}`,
    value: String(first?.values[idx] ?? 0),
  }));
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-253
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartCategoriesAndSeries | out=TransposedChartData | does_not=own_decision
 */
export function transposeChartData(
  categories: string[],
  series: ChartSeries[],
): { categories: string[]; series: ChartSeries[] } {
  if (!categories.length || !series.length) return { categories, series };
  const nextCategories = series.map((s) => s.name);
  const nextSeries: ChartSeries[] = categories.map((cat, cIdx) => ({
    name: cat,
    values: series.map((s) => s.values[cIdx] ?? 0),
  }));
  return { categories: nextCategories, series: nextSeries };
}

function escapeSvgText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  const rounded = Math.round(n * 100) / 100;
  return String(rounded);
}

function computeNiceTicks(minVal: number, maxVal: number, count = 5): { min: number; max: number; ticks: number[] } {
  const lo = Math.min(0, minVal);
  const hi = Math.max(0, maxVal);
  const rawRange = hi - lo || 1;
  const roughStep = rawRange / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * mag;
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step * 0.001; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
    if (ticks.length > 10) break;
  }
  return { min: niceMin, max: niceMax === niceMin ? niceMin + 1 : niceMax, ticks };
}

function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

function resolveSeriesColor(series: ChartSeries, idx: number, paletteColors: readonly string[], barColor?: string, totalSeries = 1): string {
  if (series.color) return series.color;
  if (idx === 0 && totalSeries === 1 && barColor && barColor !== "#4679a8") {
    return barColor;
  }
  return paletteColors[idx % paletteColors.length];
}

/** 渲染出版级 SVG 字符串（支持全部 8 种图表、多系列、6 配色、6 视觉风格、图例、数据标签、网格线、轴标题）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-254
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ChartAttributes | out=ChartSvgText | does_not=own_decision
 */
export function renderChartSvg(attrs: Partial<ChartAttrs>): string {
  const { categories, series } = normalizeChartData(attrs);
  const chartType = normalizeChartType(attrs.chartType);
  const styleDef = getStylePresetDef(attrs.stylePreset);
  const paletteDef = getPaletteDef(attrs.paletteId);
  const colors = paletteDef.colors;
  const barColor = typeof attrs.barColor === "string" && attrs.barColor ? attrs.barColor : undefined;
  const title = typeof attrs.title === "string" ? attrs.title.trim() : "";
  const xAxisTitle = typeof attrs.xAxisTitle === "string" ? attrs.xAxisTitle.trim() : "";
  const yAxisTitle = typeof attrs.yAxisTitle === "string" ? attrs.yAxisTitle.trim() : "";
  const legendPos: ChartLegendPos =
    attrs.legendPos === "top" || attrs.legendPos === "bottom" || attrs.legendPos === "right" || attrs.legendPos === "none"
      ? attrs.legendPos
      : series.length > 1 || chartType === "pie" || chartType === "donut" || chartType === "funnel"
        ? "bottom"
        : "none";
  const showDataLabels = attrs.showDataLabels ?? true;
  const showGridlines = attrs.showGridlines ?? styleDef.showGridlines;
  const smooth = Boolean(attrs.smooth);
  const stacked = Boolean(attrs.stacked);
  const rounded = attrs.rounded ?? styleDef.rounded;

  const W = Math.max(320, Math.min(900, Number(attrs.width) || 540));
  const H = Math.max(200, Math.min(640, Number(attrs.height) || 290));

  const titleH = title ? 28 : 8;
  const legendItems =
    chartType === "pie" || chartType === "donut" || chartType === "funnel"
      ? categories.map((label, idx) => ({ label, color: colors[idx % colors.length] }))
      : series.map((s, idx) => ({
          label: s.name,
          color: resolveSeriesColor(s, idx, colors, barColor, series.length),
        }));
  const showLegend = legendPos !== "none" && legendItems.length > 0;
  const legendTopH = showLegend && legendPos === "top" ? 22 : 0;
  const legendBottomH = showLegend && legendPos === "bottom" ? 24 : 0;
  const legendRightW = showLegend && legendPos === "right" ? 108 : 0;

  const parts: string[] = [];

  // Title
  if (title) {
    parts.push(
      `<text x="${(W / 2).toFixed(1)}" y="21" text-anchor="middle" font-size="13.5" font-weight="600" fill="${styleDef.textColor}">${escapeSvgText(title)}</text>`,
    );
  }

  // P2-2: 按 CJK/ASCII 实际视觉宽度估算图例文本宽度，避免中文图例被硬截断在 10 字符
  const estimateLegendTextPx = (text: string): number => {
    let px = 0;
    for (const ch of text) {
      px += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 10.6 : 6.2;
    }
    return px;
  };
  const truncateLegendText = (text: string, maxPx: number): string => {
    if (estimateLegendTextPx(text) <= maxPx) return text;
    let acc = 0;
    let out = "";
    const budget = Math.max(16, maxPx - 9);
    for (const ch of text) {
      const w = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 10.6 : 6.2;
      if (acc + w > budget) return `${out}…`;
      acc += w;
      out += ch;
    }
    return out;
  };

  // Helper to render horizontal legend (top / bottom) or vertical legend (right)
  const renderLegend = () => {
    if (!showLegend) return;
    if (legendPos === "right") {
      const startX = W - legendRightW + 8;
      const startY = titleH + 22;
      const maxLabelPx = Math.max(48, legendRightW - 24);
      legendItems.slice(0, 10).forEach((item, idx) => {
        const y = startY + idx * 18;
        parts.push(
          `<rect x="${startX}" y="${y - 8}" width="9" height="9" rx="2" fill="${item.color}" />` +
            `<text x="${startX + 13}" y="${y}" font-size="10.5" fill="${styleDef.mutedColor}">${escapeSvgText(truncateLegendText(item.label, maxLabelPx))}</text>`,
        );
      });
    } else {
      const y = legendPos === "top" ? titleH + 14 : H - 9;
      const availRowW = Math.max(120, W - 32);
      const maxPerItemW = Math.max(72, availRowW / Math.max(1, legendItems.length));
      const measuredItems = legendItems.map((item) => {
        const display = truncateLegendText(item.label, Math.max(48, maxPerItemW - 24));
        const width = Math.min(maxPerItemW, Math.max(56, 18 + estimateLegendTextPx(display) + 12));
        return { item, display, width };
      });
      const totalW = measuredItems.reduce((sum, entry) => sum + entry.width, 0);
      let cursorX = Math.max(16, (W - totalW) / 2);
      measuredItems.forEach(({ item, display, width }) => {
        parts.push(
          `<rect x="${cursorX.toFixed(1)}" y="${(y - 8).toFixed(1)}" width="9" height="9" rx="2" fill="${item.color}" />` +
            `<text x="${(cursorX + 13).toFixed(1)}" y="${y.toFixed(1)}" font-size="10.5" fill="${styleDef.mutedColor}">${escapeSvgText(display)}</text>`,
        );
        cursorX += width;
      });
    }
  };

  if (chartType === "pie" || chartType === "donut") {
    const vals = categories.map((_, idx) => Math.max(0, series[0]?.values[idx] ?? 0));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const availW = W - legendRightW;
    const availTop = titleH + legendTopH + 6;
    const availH = H - availTop - legendBottomH - 6;
    const cx = availW / 2;
    const cy = availTop + availH / 2;
    const R = Math.max(36, Math.min(availW * 0.34, availH * 0.44));
    const innerR = chartType === "donut" ? R * 0.56 : 0;
    let startAngle = -Math.PI / 2;

    categories.forEach((cat, idx) => {
      const val = vals[idx];
      const frac = val / total;
      const sweep = frac * Math.PI * 2;
      const endAngle = startAngle + sweep;
      const color = colors[idx % colors.length];
      if (frac >= 0.999) {
        parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${R.toFixed(1)}" fill="${color}" />`);
      } else if (frac > 0) {
        const x1 = cx + R * Math.cos(startAngle);
        const y1 = cy + R * Math.sin(startAngle);
        const x2 = cx + R * Math.cos(endAngle);
        const y2 = cy + R * Math.sin(endAngle);
        const largeArc = sweep > Math.PI ? 1 : 0;
        const strokeCol = styleDef.dark ? styleDef.bgColor : "#FFFFFF";
        parts.push(
          `<path d="M${cx.toFixed(1)},${cy.toFixed(1)} L${x1.toFixed(1)},${y1.toFixed(1)} A${R.toFixed(1)},${R.toFixed(1)} 0 ${largeArc},1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${color}" stroke="${strokeCol}" stroke-width="1.6" />`,
        );
      }
      if (showDataLabels && frac >= 0.05) {
        const mid = startAngle + sweep / 2;
        const lr = R + 16;
        const lx = cx + lr * Math.cos(mid);
        const ly = cy + lr * Math.sin(mid);
        const anchor = Math.cos(mid) > 0.2 ? "start" : Math.cos(mid) < -0.2 ? "end" : "middle";
        const pct = Math.round(frac * 100);
        parts.push(
          `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="10" fill="${styleDef.textColor}">${escapeSvgText(cat.slice(0, 6))} ${pct}%</text>`,
        );
      }
      startAngle = endAngle;
    });

    if (chartType === "donut") {
      const holeFill = styleDef.bgColor === "transparent" ? "#FFFFFF" : styleDef.bgColor;
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${innerR.toFixed(1)}" fill="${holeFill}" />` +
          `<text x="${cx.toFixed(1)}" y="${(cy - 5).toFixed(1)}" text-anchor="middle" font-size="10" fill="${styleDef.mutedColor}">合计</text>` +
          `<text x="${cx.toFixed(1)}" y="${(cy + 13).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="700" fill="${styleDef.textColor}">${formatNum(total)}</text>`,
      );
    }
    renderLegend();
  } else if (chartType === "funnel") {
    const vals = categories.map((_, idx) => Math.max(0, series[0]?.values[idx] ?? 0));
    const maxV = Math.max(...vals, 1);
    const availW = W - legendRightW;
    const padX = Math.max(36, availW * 0.12);
    const maxBarW = Math.max(120, availW - padX * 2);
    const padT = titleH + legendTopH + 10;
    const padB = legendBottomH + 12;
    const innerH = Math.max(80, H - padT - padB);
    const n = Math.max(1, categories.length);
    const gap = 3;
    const segH = Math.max(18, (innerH - gap * (n - 1)) / n);
    const cx = availW / 2;

    categories.forEach((cat, idx) => {
      const v = vals[idx];
      const nextV = idx < n - 1 ? vals[idx + 1] : v * 0.62;
      const topW = Math.max(44, (v / maxV) * maxBarW);
      const botW = Math.max(32, (Math.min(v, nextV) / maxV) * maxBarW);
      const y1 = padT + idx * (segH + gap);
      const y2 = y1 + segH;
      const color = colors[idx % colors.length];
      const pts = [
        `${(cx - topW / 2).toFixed(1)},${y1.toFixed(1)}`,
        `${(cx + topW / 2).toFixed(1)},${y1.toFixed(1)}`,
        `${(cx + botW / 2).toFixed(1)},${y2.toFixed(1)}`,
        `${(cx - botW / 2).toFixed(1)},${y2.toFixed(1)}`,
      ].join(" ");
      parts.push(`<polygon points="${pts}" fill="${color}" fill-opacity="0.92" />`);
      const pct = Math.round((v / maxV) * 100);
      const labelText = showDataLabels ? `${cat.slice(0, 8)} · ${formatNum(v)} (${pct}%)` : cat.slice(0, 10);
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${((y1 + y2) / 2).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="10.5" font-weight="600" fill="#FFFFFF">${escapeSvgText(labelText)}</text>`,
      );
    });
    renderLegend();
  } else if (chartType === "radar") {
    const n = Math.max(3, categories.length);
    const availW = W - legendRightW;
    const availTop = titleH + legendTopH + 14;
    const availH = H - availTop - legendBottomH - 14;
    const cx = availW / 2;
    const cy = availTop + availH / 2;
    const R = Math.max(36, Math.min(availW * 0.34, availH * 0.42));
    const allVals = series.flatMap((s) => s.values.map((v) => Math.max(0, v)));
    const maxV = Math.max(...allVals, 1);

    // Concentric rings
    if (showGridlines) {
      [0.25, 0.5, 0.75, 1].forEach((ratio) => {
        const pts = Array.from({ length: n }, (_, i) => {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
          return `${(cx + R * ratio * Math.cos(a)).toFixed(1)},${(cy + R * ratio * Math.sin(a)).toFixed(1)}`;
        }).join(" ");
        parts.push(`<polygon points="${pts}" fill="none" stroke="${styleDef.gridColor}" stroke-width="1" />`);
      });
    }
    // Spokes + category labels
    categories.forEach((cat, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const x2 = cx + R * Math.cos(a);
      const y2 = cy + R * Math.sin(a);
      const lx = cx + (R + 15) * Math.cos(a);
      const ly = cy + (R + 13) * Math.sin(a);
      parts.push(
        `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${styleDef.gridColor}" stroke-width="1" />` +
          `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="10.5" fill="${styleDef.mutedColor}">${escapeSvgText(cat.slice(0, 8))}</text>`,
      );
    });
    // Series polygons
    series.forEach((s, sIdx) => {
      const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
      const pts = categories.map((_, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        const r = (Math.max(0, s.values[i] ?? 0) / maxV) * R;
        return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), v: s.values[i] ?? 0 };
      });
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      parts.push(`<polygon points="${poly}" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="2" />`);
      pts.forEach((p) => {
        parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="${color}" stroke="${styleDef.dark ? styleDef.bgColor : "#fff"}" stroke-width="1.2" />`);
        if (showDataLabels && series.length === 1) {
          parts.push(`<text x="${p.x.toFixed(1)}" y="${(p.y - 7).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${styleDef.textColor}">${formatNum(p.v)}</text>`);
        }
      });
    });
    renderLegend();
  } else if (chartType === "bar") {
    // Horizontal bar chart (grouped or stacked)
    const padL = Math.max(58, Math.min(108, Math.max(...categories.map((c) => c.length)) * 10 + 18)) + (yAxisTitle ? 14 : 0);
    const padR = 32 + legendRightW;
    const padT = titleH + legendTopH + 10;
    const padB = 28 + legendBottomH + (xAxisTitle ? 16 : 0);
    const innerW = Math.max(100, W - padL - padR);
    const innerH = Math.max(80, H - padT - padB);

    let maxVal = 0;
    let minVal = 0;
    if (stacked) {
      categories.forEach((_, cIdx) => {
        const posSum = series.reduce((acc, s) => acc + Math.max(0, s.values[cIdx] ?? 0), 0);
        const negSum = series.reduce((acc, s) => acc + Math.min(0, s.values[cIdx] ?? 0), 0);
        maxVal = Math.max(maxVal, posSum);
        minVal = Math.min(minVal, negSum);
      });
    } else {
      const all = series.flatMap((s) => s.values);
      maxVal = Math.max(0, ...all);
      minVal = Math.min(0, ...all);
    }
    const { min, max, ticks } = computeNiceTicks(minVal, maxVal, 5);
    const range = max - min || 1;
    const xOf = (v: number) => padL + ((v - min) / range) * innerW;
    const zeroX = xOf(0);

    // Vertical gridlines & X ticks
    ticks.forEach((t) => {
      const x = xOf(t);
      if (showGridlines) {
        parts.push(`<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${(padT + innerH).toFixed(1)}" stroke="${styleDef.gridColor}" stroke-width="1" />`);
      }
      parts.push(`<text x="${x.toFixed(1)}" y="${(padT + innerH + 14).toFixed(1)}" text-anchor="middle" font-size="10" fill="${styleDef.mutedColor}">${formatNum(t)}</text>`);
    });
    // Zero axis
    parts.push(`<line x1="${zeroX.toFixed(1)}" y1="${padT}" x2="${zeroX.toFixed(1)}" y2="${(padT + innerH).toFixed(1)}" stroke="${styleDef.axisColor}" stroke-width="1.2" />`);

    const slotH = innerH / Math.max(1, categories.length);
    const rx = rounded ? 3 : 0;

    categories.forEach((cat, cIdx) => {
      const slotY = padT + cIdx * slotH;
      parts.push(
        `<text x="${(padL - 8).toFixed(1)}" y="${(slotY + slotH / 2).toFixed(1)}" text-anchor="end" dominant-baseline="middle" font-size="10.5" fill="${styleDef.textColor}">${escapeSvgText(cat.slice(0, 10))}</text>`,
      );
      if (stacked) {
        let posAcc = 0;
        let negAcc = 0;
        const barH = Math.min(26, slotH * 0.62);
        const y = slotY + (slotH - barH) / 2;
        series.forEach((s, sIdx) => {
          const v = s.values[cIdx] ?? 0;
          const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
          const xStart = v >= 0 ? xOf(posAcc) : xOf(negAcc + v);
          const xEnd = v >= 0 ? xOf(posAcc + v) : xOf(negAcc);
          if (v >= 0) posAcc += v;
          else negAcc += v;
          const bw = Math.max(1.5, xEnd - xStart);
          parts.push(`<rect x="${xStart.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${barH.toFixed(1)}" rx="${rx}" fill="${color}" />`);
        });
        if (showDataLabels) {
          parts.push(
            `<text x="${(xOf(posAcc) + 5).toFixed(1)}" y="${(slotY + slotH / 2).toFixed(1)}" dominant-baseline="middle" font-size="10" fill="${styleDef.textColor}">${formatNum(posAcc)}</text>`,
          );
        }
      } else {
        const groupPad = slotH * 0.18;
        const usableH = slotH - groupPad * 2;
        const barH = Math.max(5, Math.min(22, usableH / Math.max(1, series.length) - 2));
        const totalBarsH = barH * series.length + (series.length - 1) * 2;
        const startY = slotY + (slotH - totalBarsH) / 2;
        series.forEach((s, sIdx) => {
          const v = s.values[cIdx] ?? 0;
          const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
          const xStart = Math.min(zeroX, xOf(v));
          const bw = Math.max(1.5, Math.abs(xOf(v) - zeroX));
          const y = startY + sIdx * (barH + 2);
          parts.push(`<rect x="${xStart.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${barH.toFixed(1)}" rx="${rx}" fill="${color}" />`);
          if (showDataLabels) {
            const tx = v >= 0 ? xStart + bw + 5 : xStart - 5;
            const anchor = v >= 0 ? "start" : "end";
            parts.push(
              `<text x="${tx.toFixed(1)}" y="${(y + barH / 2).toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="9.5" fill="${styleDef.textColor}">${formatNum(v)}</text>`,
            );
          }
        });
      }
    });

    if (xAxisTitle) {
      parts.push(`<text x="${(padL + innerW / 2).toFixed(1)}" y="${(padT + innerH + 28).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${styleDef.mutedColor}">${escapeSvgText(xAxisTitle)}</text>`);
    }
    renderLegend();
  } else {
    // Cartesian charts: column, line, area, scatter
    const padL = 44 + (yAxisTitle ? 14 : 0);
    const padR = 20 + legendRightW;
    const padT = titleH + legendTopH + 14;
    const padB = 30 + legendBottomH + (xAxisTitle ? 16 : 0);
    const innerW = Math.max(120, W - padL - padR);
    const innerH = Math.max(90, H - padT - padB);

    let maxVal = 0;
    let minVal = 0;
    if (stacked && (chartType === "column" || chartType === "area")) {
      categories.forEach((_, cIdx) => {
        const posSum = series.reduce((acc, s) => acc + Math.max(0, s.values[cIdx] ?? 0), 0);
        const negSum = series.reduce((acc, s) => acc + Math.min(0, s.values[cIdx] ?? 0), 0);
        maxVal = Math.max(maxVal, posSum);
        minVal = Math.min(minVal, negSum);
      });
    } else {
      const all = series.flatMap((s) => s.values);
      maxVal = Math.max(0, ...all);
      minVal = Math.min(0, ...all);
    }
    const { min, max, ticks } = computeNiceTicks(minVal, maxVal, 5);
    const range = max - min || 1;
    const yOf = (v: number) => padT + (1 - (v - min) / range) * innerH;
    const zeroY = yOf(0);

    // Horizontal gridlines & Y ticks
    ticks.forEach((t) => {
      const y = yOf(t);
      if (showGridlines) {
        parts.push(`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${(W - padR).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${styleDef.gridColor}" stroke-width="1" />`);
      }
      parts.push(`<text x="${(padL - 7).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${styleDef.mutedColor}">${formatNum(t)}</text>`);
    });
    // Axes
    parts.push(`<line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${(W - padR).toFixed(1)}" y2="${zeroY.toFixed(1)}" stroke="${styleDef.axisColor}" stroke-width="1.2" />`);
    if (styleDef.id === "academic" || chartType === "scatter") {
      parts.push(`<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${(padT + innerH).toFixed(1)}" stroke="${styleDef.axisColor}" stroke-width="1.2" />`);
    }

    const slotW = innerW / Math.max(1, categories.length);
    const catCenterX = (cIdx: number) =>
      chartType === "column" || chartType === "combo"
        ? padL + cIdx * slotW + slotW / 2
        : categories.length === 1
          ? padL + innerW / 2
          : padL + (cIdx / (categories.length - 1)) * innerW;

    // X labels
    categories.forEach((cat, cIdx) => {
      const x = catCenterX(cIdx);
      parts.push(
        `<text x="${x.toFixed(1)}" y="${(padT + innerH + 16).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${styleDef.mutedColor}">${escapeSvgText(cat.slice(0, 8))}</text>`,
      );
    });

    if (chartType === "column") {
      const rx = rounded ? 3.5 : 0;
      categories.forEach((_, cIdx) => {
        const slotX = padL + cIdx * slotW;
        if (stacked) {
          let posAcc = 0;
          let negAcc = 0;
          const barW = Math.min(44, slotW * 0.56);
          const x = slotX + (slotW - barW) / 2;
          series.forEach((s, sIdx) => {
            const v = s.values[cIdx] ?? 0;
            const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
            const yTop = v >= 0 ? yOf(posAcc + v) : yOf(negAcc);
            const yBot = v >= 0 ? yOf(posAcc) : yOf(negAcc + v);
            if (v >= 0) posAcc += v;
            else negAcc += v;
            const bh = Math.max(1.5, yBot - yTop);
            parts.push(`<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${rx}" fill="${color}" />`);
          });
          if (showDataLabels) {
            parts.push(
              `<text x="${(x + barW / 2).toFixed(1)}" y="${(yOf(posAcc) - 5).toFixed(1)}" text-anchor="middle" font-size="10" fill="${styleDef.textColor}">${formatNum(posAcc)}</text>`,
            );
          }
        } else {
          const groupPad = slotW * 0.16;
          const usableW = slotW - groupPad * 2;
          const gap = series.length > 1 ? 3 : 0;
          const barW = Math.max(6, Math.min(42, (usableW - gap * (series.length - 1)) / Math.max(1, series.length)));
          const totalW = barW * series.length + gap * (series.length - 1);
          const startX = slotX + (slotW - totalW) / 2;
          series.forEach((s, sIdx) => {
            const v = s.values[cIdx] ?? 0;
            const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
            const x = startX + sIdx * (barW + gap);
            const yTop = Math.min(zeroY, yOf(v));
            const bh = Math.max(1.5, Math.abs(yOf(v) - zeroY));
            parts.push(`<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${rx}" fill="${color}" />`);
            if (showDataLabels) {
              const ly = v >= 0 ? yTop - 5 : yTop + bh + 11;
              parts.push(
                `<text x="${(x + barW / 2).toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${styleDef.textColor}">${formatNum(v)}</text>`,
              );
            }
          });
        }
      });
    } else if (chartType === "combo") {
      const rx = rounded ? 3.5 : 0;
      const barSeries = series.length > 1 ? series.slice(0, -1) : series;
      const lineSeries = series.length > 1 ? series[series.length - 1] : null;
      const lineSeriesIdx = series.length - 1;
      categories.forEach((_, cIdx) => {
        const slotX = padL + cIdx * slotW;
        const groupPad = slotW * 0.2;
        const usableW = slotW - groupPad * 2;
        const gap = barSeries.length > 1 ? 3 : 0;
        const barW = Math.max(8, Math.min(38, (usableW - gap * (barSeries.length - 1)) / Math.max(1, barSeries.length)));
        const totalW = barW * barSeries.length + gap * (barSeries.length - 1);
        const startX = slotX + (slotW - totalW) / 2;
        barSeries.forEach((s, sIdx) => {
          const v = s.values[cIdx] ?? 0;
          const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
          const x = startX + sIdx * (barW + gap);
          const yTop = Math.min(zeroY, yOf(v));
          const bh = Math.max(1.5, Math.abs(yOf(v) - zeroY));
          parts.push(`<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${rx}" fill="${color}" fill-opacity="0.88" />`);
          if (showDataLabels) {
            const ly = v >= 0 ? yTop - 5 : yTop + bh + 11;
            parts.push(
              `<text x="${(x + barW / 2).toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${styleDef.textColor}">${formatNum(v)}</text>`,
            );
          }
        });
      });
      if (lineSeries) {
        const lineColor = resolveSeriesColor(lineSeries, lineSeriesIdx, colors, barColor, series.length);
        const pts = categories.map((_, cIdx) => {
          const v = lineSeries.values[cIdx] ?? 0;
          return { x: catCenterX(cIdx), y: yOf(v), v };
        });
        const linePath = smooth
          ? buildSmoothPath(pts)
          : pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        parts.push(`<path d="${linePath}" fill="none" stroke="${lineColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />`);
        pts.forEach((p) => {
          parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="${lineColor}" stroke="${styleDef.dark ? styleDef.bgColor : "#fff"}" stroke-width="1.6" />`);
        });
      }
    } else if (chartType === "line" || chartType === "area") {
      const cumPrev = categories.map(() => 0);
      series.forEach((s, sIdx) => {
        const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
        const pts = categories.map((_, cIdx) => {
          const rawV = s.values[cIdx] ?? 0;
          const base = stacked && chartType === "area" ? cumPrev[cIdx] : 0;
          const topVal = base + rawV;
          if (stacked && chartType === "area") cumPrev[cIdx] = topVal;
          return { x: catCenterX(cIdx), y: yOf(topVal), baseY: yOf(base), v: rawV };
        });

        const linePath = smooth
          ? buildSmoothPath(pts)
          : pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

        if (chartType === "area" && pts.length > 0) {
          const baseReturn = [...pts]
            .reverse()
            .map((p) => `L${p.x.toFixed(1)},${(stacked ? p.baseY : zeroY).toFixed(1)}`)
            .join(" ");
          parts.push(`<path d="${linePath} ${baseReturn} Z" fill="${color}" fill-opacity="0.24" />`);
        }

        parts.push(`<path d="${linePath}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />`);
        pts.forEach((p) => {
          parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="${color}" stroke="${styleDef.dark ? styleDef.bgColor : "#fff"}" stroke-width="1.5" />`);
          if (showDataLabels && (series.length <= 2 || sIdx === 0)) {
            parts.push(
              `<text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${styleDef.textColor}">${formatNum(p.v)}</text>`,
            );
          }
        });
      });
    } else if (chartType === "scatter") {
      series.forEach((s, sIdx) => {
        const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
        categories.forEach((_, cIdx) => {
          const v = s.values[cIdx] ?? 0;
          const x = catCenterX(cIdx) + (series.length > 1 ? (sIdx - (series.length - 1) / 2) * 8 : 0);
          const y = yOf(v);
          const dotColor = series.length === 1 ? colors[cIdx % colors.length] : color;
          parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="${dotColor}" fill-opacity="0.88" stroke="${styleDef.dark ? styleDef.bgColor : "#fff"}" stroke-width="1.5" />`);
          if (showDataLabels) {
            parts.push(`<text x="${x.toFixed(1)}" y="${(y - 9).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${styleDef.textColor}">${formatNum(v)}</text>`);
          }
        });
      });
    } else if (chartType === "bubble") {
      const maxAbs = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Math.abs(v ?? 0))));
      series.forEach((s, sIdx) => {
        const color = resolveSeriesColor(s, sIdx, colors, barColor, series.length);
        categories.forEach((_, cIdx) => {
          const v = s.values[cIdx] ?? 0;
          const x = catCenterX(cIdx) + (series.length > 1 ? (sIdx - (series.length - 1) / 2) * 10 : 0);
          const y = yOf(v);
          const ratio = Math.sqrt(Math.max(0, Math.abs(v)) / maxAbs);
          const r = 7 + ratio * 15;
          const dotColor = series.length === 1 ? colors[cIdx % colors.length] : color;
          parts.push(
            `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${dotColor}" fill-opacity="0.56" stroke="${dotColor}" stroke-width="1.8" />`,
          );
          if (showDataLabels) {
            parts.push(
              `<text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${styleDef.textColor}">${formatNum(v)}</text>`,
            );
          }
        });
      });
    }

    if (xAxisTitle) {
      parts.push(`<text x="${(padL + innerW / 2).toFixed(1)}" y="${(padT + innerH + 30).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${styleDef.mutedColor}">${escapeSvgText(xAxisTitle)}</text>`);
    }
    if (yAxisTitle) {
      parts.push(
        `<text x="14" y="${(padT + innerH / 2).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${styleDef.mutedColor}" transform="rotate(-90 14 ${(padT + innerH / 2).toFixed(1)})">${escapeSvgText(yAxisTitle)}</text>`,
      );
    }
    renderLegend();
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="ed-chart-svg" role="img" aria-label="${escapeSvgText(title || CHART_TYPE_LABELS[chartType])}">${parts.join("")}</svg>`;
}

function readColumns(el: HTMLElement): Column[] | null {
  try {
    const rows: unknown = JSON.parse(el.getAttribute("data-columns") ?? "null");
    return Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length <= 100 &&
      rows.every(
        (row) =>
          typeof row?.label === "string" &&
          typeof row.value === "string" &&
          row.value.trim() &&
          Number.isFinite(Number(row.value)),
      )
      ? rows
      : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function readJsonAttr<T>(el: HTMLElement, attr: string): T | null {
  const raw = el.getAttribute(attr);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function readBoolAttr(el: HTMLElement, attr: string, fallback: boolean): boolean {
  const raw = el.getAttribute(attr);
  if (raw === "true") return true;
  if (raw === "false") return false;
  return fallback;
}

export const ColumnChart = Node.create({
  name: "columnChart",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      columns: {
        default: INITIAL_COLUMNS,
        parseHTML: (el) => readColumns(el) ?? INITIAL_COLUMNS,
        renderHTML: (attrs) => ({ "data-columns": JSON.stringify(attrs.columns) }),
      },
      categories: {
        default: null,
        parseHTML: (el) => readJsonAttr<string[]>(el, "data-categories"),
        renderHTML: (attrs) => (attrs.categories ? { "data-categories": JSON.stringify(attrs.categories) } : {}),
      },
      series: {
        default: null,
        parseHTML: (el) => readJsonAttr<ChartSeries[]>(el, "data-series"),
        renderHTML: (attrs) => (attrs.series ? { "data-series": JSON.stringify(attrs.series) } : {}),
      },
      title: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-chart-title") ?? "",
        renderHTML: (attrs) => (attrs.title ? { "data-chart-title": String(attrs.title) } : {}),
      },
      chartType: {
        default: "column",
        parseHTML: (el) => normalizeChartType(el.getAttribute("data-chart-type")),
        renderHTML: (attrs) =>
          attrs.chartType && attrs.chartType !== "column" ? { "data-chart-type": normalizeChartType(attrs.chartType) } : {},
      },
      barColor: {
        default: "#4679a8",
        parseHTML: (el) => el.getAttribute("data-bar-color") ?? "#4679a8",
        renderHTML: (attrs) => (attrs.barColor ? { "data-bar-color": String(attrs.barColor) } : {}),
      },
      paletteId: {
        default: "office",
        parseHTML: (el) => (el.getAttribute("data-palette-id") as ChartPaletteId) || "office",
        renderHTML: (attrs) => (attrs.paletteId && attrs.paletteId !== "office" ? { "data-palette-id": String(attrs.paletteId) } : {}),
      },
      stylePreset: {
        default: "classic",
        parseHTML: (el) => (el.getAttribute("data-style-preset") as ChartStylePreset) || "classic",
        renderHTML: (attrs) => (attrs.stylePreset && attrs.stylePreset !== "classic" ? { "data-style-preset": String(attrs.stylePreset) } : {}),
      },
      legendPos: {
        default: "bottom",
        parseHTML: (el) => (el.getAttribute("data-legend-pos") as ChartLegendPos) || "bottom",
        renderHTML: (attrs) => (attrs.legendPos && attrs.legendPos !== "bottom" ? { "data-legend-pos": String(attrs.legendPos) } : {}),
      },
      showDataLabels: {
        default: true,
        parseHTML: (el) => readBoolAttr(el, "data-show-labels", true),
        renderHTML: (attrs) => (attrs.showDataLabels === false ? { "data-show-labels": "false" } : {}),
      },
      showGridlines: {
        default: true,
        parseHTML: (el) => readBoolAttr(el, "data-show-gridlines", true),
        renderHTML: (attrs) => (attrs.showGridlines === false ? { "data-show-gridlines": "false" } : {}),
      },
      smooth: {
        default: false,
        parseHTML: (el) => readBoolAttr(el, "data-smooth", false),
        renderHTML: (attrs) => (attrs.smooth ? { "data-smooth": "true" } : {}),
      },
      stacked: {
        default: false,
        parseHTML: (el) => readBoolAttr(el, "data-stacked", false),
        renderHTML: (attrs) => (attrs.stacked ? { "data-stacked": "true" } : {}),
      },
      rounded: {
        default: false,
        parseHTML: (el) => readBoolAttr(el, "data-rounded", false),
        renderHTML: (attrs) => (attrs.rounded ? { "data-rounded": "true" } : {}),
      },
      shadow: {
        default: false,
        parseHTML: (el) => readBoolAttr(el, "data-shadow", false),
        renderHTML: (attrs) => (attrs.shadow ? { "data-shadow": "true" } : {}),
      },
      xAxisTitle: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-x-axis-title") ?? "",
        renderHTML: (attrs) => (attrs.xAxisTitle ? { "data-x-axis-title": String(attrs.xAxisTitle) } : {}),
      },
      yAxisTitle: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-y-axis-title") ?? "",
        renderHTML: (attrs) => (attrs.yAxisTitle ? { "data-y-axis-title": String(attrs.yAxisTitle) } : {}),
      },
      bgColor: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-bg-color") ?? "",
        renderHTML: (attrs) => (attrs.bgColor ? { "data-bg-color": String(attrs.bgColor) } : {}),
      },
      borderColor: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-border-color") ?? "",
        renderHTML: (attrs) => (attrs.borderColor ? { "data-border-color": String(attrs.borderColor) } : {}),
      },
      width: {
        default: 540,
        parseHTML: (el) => Number(el.getAttribute("data-width")) || 540,
        renderHTML: (attrs) => (attrs.width && attrs.width !== 540 ? { "data-width": String(attrs.width) } : {}),
      },
      height: {
        default: 290,
        parseHTML: (el) => Number(el.getAttribute("data-height")) || 290,
        renderHTML: (attrs) => (attrs.height && attrs.height !== 290 ? { "data-height": String(attrs.height) } : {}),
      },
      align: {
        default: "center",
        parseHTML: (el) => (el.getAttribute("data-align") as ChartAlign) || "center",
        renderHTML: (attrs) => (attrs.align && attrs.align !== "center" ? { "data-align": String(attrs.align) } : {}),
      },
      nativeChartSnapshot: {
        default: null,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="columnChart"]', getAttrs: (el) => (readColumns(el) ? {} : false) }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const rawW = Number(node.attrs.width);
    const rawH = Number(node.attrs.height);
    const width = Number.isFinite(rawW) && rawW > 0 ? Math.round(rawW) : 540;
    const height = Number.isFinite(rawH) && rawH > 0 ? Math.round(rawH) : 290;
    const align = (node.attrs.align as ChartAlign) || "center";
    const marginStyle = align === "left"
      ? "margin:8px auto 8px 0;"
      : align === "right"
        ? "margin:8px 0 8px auto;"
        : "margin:8px auto;";
    const boxStyle = `display:block;width:${width}px;max-width:100%;height:${height}px;min-height:${height}px;box-sizing:border-box;${marginStyle}`;
    const existingStyle = typeof HTMLAttributes.style === "string" && HTMLAttributes.style.trim()
      ? `${HTMLAttributes.style.trim().replace(/;$/, "")};`
      : "";
    return [
      "div",
      mergeAttributes(
        { "data-type": "columnChart" },
        HTMLAttributes,
        { style: `${existingStyle}${boxStyle}` },
      ),
    ];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("figure");
      dom.className = "ed-column-chart";
      dom.contentEditable = "false";

      const frame = document.createElement("div");
      frame.className = "ed-chart-frame";

      const svgHost = document.createElement("div");
      svgHost.className = "ed-chart-svg-host";

      // 8-direction resize handles (快捷操作统一由 ObjectFloatingToolbar 承接，避免双浮动条重叠)
      const handles = document.createElement("div");
      handles.className = "ed-chart-handles";
      const sizeBadge = document.createElement("span");
      sizeBadge.className = "ed-obj-size-badge";
      sizeBadge.hidden = true;
      const edges = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
      for (const edge of edges) {
        const h = document.createElement("span");
        h.dataset.edge = edge;
        h.title = "拖动调整图表尺寸";
        h.addEventListener("pointerdown", (e) => {
          if (!editor.isEditable) return;
          e.preventDefault();
          e.stopPropagation();
          const startX = e.clientX;
          const startY = e.clientY;
          const initW = Number(current.attrs.width) || 540;
          const initH = Number(current.attrs.height) || 290;
          let nextW = initW;
          let nextH = initH;
          document.body.classList.add("ed-obj-dragging");
          sizeBadge.textContent = `${nextW} × ${nextH} px`;
          sizeBadge.hidden = false;
          const onMove = (ev: PointerEvent) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (edge.includes("e")) nextW = Math.round(Math.max(320, Math.min(760, initW + dx)));
            if (edge.includes("w")) nextW = Math.round(Math.max(320, Math.min(760, initW - dx)));
            if (edge.includes("s")) nextH = Math.round(Math.max(200, Math.min(560, initH + dy)));
            if (edge.includes("n")) nextH = Math.round(Math.max(200, Math.min(560, initH - dy)));
            frame.style.width = `${nextW}px`;
            frame.style.height = `${nextH}px`;
            sizeBadge.textContent = `${nextW} × ${nextH} px`;
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            document.body.classList.remove("ed-obj-dragging");
            sizeBadge.hidden = true;
            const pos = getPos();
            if (typeof pos !== "number") return;
            if (nextW !== initW || nextH !== initH) {
              editor.view.dispatch(
                closeHistory(
                  editor.state.tr.setNodeMarkup(pos, undefined, {
                    ...current.attrs,
                    width: nextW,
                    height: nextH,
                  }),
                ),
              );
            }
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        });
        handles.append(h);
      }

      frame.append(svgHost, handles, sizeBadge);

      // 浮于文字上方/衬于文字下方：拖拽图表外框自由移动偏移坐标（ED-X-R-09 Phase 2）
      frame.addEventListener("pointerdown", (down) => {
        if (down.target instanceof Element && down.target.closest(".ed-chart-handles")) return;
        const wm = current.attrs.ooxmlWrap;
        if (down.button !== 0 || !editor.isEditable || (wm !== "front" && wm !== "behind")) return;
        const startX = down.clientX;
        const startY = down.clientY;
        const baseX = typeof current.attrs.layoutOffsetX === "number" ? current.attrs.layoutOffsetX : 0;
        const baseY = typeof current.attrs.layoutOffsetY === "number" ? current.attrs.layoutOffsetY : 0;
        let nextX = baseX;
        let nextY = baseY;
        let moved = false;
        const onMove = (ev: PointerEvent) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (!moved && Math.hypot(dx, dy) < 3) return;
          if (!moved) {
            moved = true;
            document.body.classList.add("ed-obj-dragging");
          }
          nextX = Math.max(-400, Math.min(680, Math.round(baseX + dx)));
          nextY = Math.max(-600, Math.min(800, Math.round(baseY + dy)));
          dom.style.setProperty("--ed-offset-x", `${nextX}px`);
          dom.style.setProperty("--ed-offset-y", `${nextY}px`);
          sizeBadge.textContent = `X: ${nextX}, Y: ${nextY} px`;
          sizeBadge.hidden = false;
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove, true);
          window.removeEventListener("pointerup", onUp, true);
          document.body.classList.remove("ed-obj-dragging");
          sizeBadge.hidden = true;
          if (!moved) return;
          const pos = getPos();
          if (typeof pos !== "number") return;
          const tr = editor.state.tr;
          if (setObjectLayoutOffset(tr, pos, nextX, nextY)) {
            try {
              tr.setSelection(NodeSelection.create(tr.doc, pos));
            } catch {
              // ignore
            }
            editor.view.dispatch(tr);
          }
        };
        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
      });
      dom.append(frame);

      // Clicking selects the node in ProseMirror (triggers dynamic `图表工具` Ribbon tab)
      frame.addEventListener("mousedown", (e) => {
        if ((e.target as HTMLElement)?.closest(".ed-chart-quick-bar, .ed-chart-handles")) return;
        const pos = getPos();
        if (typeof pos !== "number") return;
        try {
          const sel = NodeSelection.create(editor.state.doc, pos);
          editor.view.dispatch(editor.state.tr.setSelection(sel));
          editor.view.focus();
        } catch {
          // ignore if pos is transient
        }
      });

      // Double-click opens Excel-like data editor modal
      frame.addEventListener("dblclick", (e) => {
        if (!editor.isEditable) return;
        if ((e.target as HTMLElement)?.closest(".ed-chart-quick-bar, .ed-chart-handles")) return;
        e.preventDefault();
        e.stopPropagation();
        const pos = getPos();
        if (typeof pos !== "number") return;
        const rect = frame.getBoundingClientRect();
        window.dispatchEvent(
          new CustomEvent<ChartQuickActionDetail>(CHART_QUICK_ACTION_EVENT, {
            detail: {
              pos,
              action: "data",
              rect: {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height,
              },
            },
          }),
        );
      });

      let current = node;

      function render() {
        const attrs = current.attrs as ChartAttrs;
        const chartType = normalizeChartType(attrs.chartType);
        const styleDef = getStylePresetDef(attrs.stylePreset);
        const bgColor = attrs.bgColor || styleDef.bgColor;
        const borderColor = attrs.borderColor || styleDef.borderColor;
        const hasShadow = attrs.shadow ?? styleDef.shadow;
        const width = Math.max(320, Math.min(760, Number(attrs.width) || 540));
        const height = Math.max(200, Math.min(560, Number(attrs.height) || 290));
        const align: ChartAlign = attrs.align === "left" || attrs.align === "right" ? attrs.align : "center";

        dom.dataset.chartType = chartType;
        dom.dataset.stylePreset = styleDef.id;
        dom.dataset.align = align;
        const wrapMode = typeof current.attrs.ooxmlWrap === "string" ? current.attrs.ooxmlWrap.trim() : "";
        if (wrapMode) dom.dataset.ooxmlWrap = wrapMode;
        else delete dom.dataset.ooxmlWrap;
        if (wrapMode === "front" || wrapMode === "behind") {
          const ox = typeof current.attrs.layoutOffsetX === "number" ? current.attrs.layoutOffsetX : 0;
          const oy = typeof current.attrs.layoutOffsetY === "number" ? current.attrs.layoutOffsetY : 0;
          dom.style.setProperty("--ed-offset-x", `${ox}px`);
          dom.style.setProperty("--ed-offset-y", `${oy}px`);
        } else {
          dom.style.removeProperty("--ed-offset-x");
          dom.style.removeProperty("--ed-offset-y");
        }

        frame.style.width = `${width}px`;
        frame.style.height = `${height}px`;
        frame.style.background = bgColor;
        frame.style.borderColor = borderColor;
        frame.classList.toggle("is-shadow", Boolean(hasShadow));
        frame.classList.toggle("is-dark", styleDef.dark);

        handles.hidden = !editor.isEditable;

        svgHost.innerHTML = renderChartSvg(attrs);
      }

      render();

      return {
        dom,
        stopEvent: (event) => {
          const target = event.target as HTMLElement | null;
          if (!target) return false;
          if (target.closest(".ed-chart-quick-bar") || target.closest(".ed-chart-handles")) return true;
          return false;
        },
        ignoreMutation: () => true,
        update(next) {
          if (next.type !== current.type) return false;
          if (JSON.stringify(next.attrs) !== JSON.stringify(current.attrs)) {
            current = next;
            render();
          } else {
            current = next;
          }
          return true;
        },
      };
    };
  },
});
