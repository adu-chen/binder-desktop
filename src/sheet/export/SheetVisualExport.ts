import { formatCellForCanvas } from "../model/NumFmtEngine";
import type { GridRange } from "../model/LayoutIndex";
import type { XlsxCell, XlsxMergeRange, XlsxStyleDef } from "../../services/xlsxService";

/**
 * WP-3.4b · XLSX 选区/图表视觉导出（纯函数 + 浏览器下载）。
 * - `buildRangeSvg`：把选区渲染为矢量 SVG 表格（值/公式/基础样式/合并区/网格线），
 *   供 DOCX 嵌入或高清 PNG 转换；不依赖 Canvas，可在测试环境直接断言。
 * - `serializeSvgElement`：把画布上的图表 SVG DOM 序列化为字符串。
 * - `downloadVisual` / `svgDataUrl`：浏览器下载（PNG/SVG data URL）。
 */

export interface RangeVisualCellSource {
  getCell(row: number, col: number): XlsxCell | undefined;
}

type SizeSource = number[] | ((index: number) => number);

export interface RangeVisualOptions {
  colWidths: SizeSource;
  rowHeights: SizeSource;
  merges?: readonly XlsxMergeRange[];
  styles?: readonly XlsxStyleDef[];
  maxWidth?: number;
  maxHeight?: number;
  fontSize?: number;
  /** 可测试的导出格数上限；默认 20,000 格，超限显式失败而非遍历全表。 */
  maxCells?: number;
}

export const RANGE_VISUAL_MAX_CELLS = 20_000;

export type RangeVisualResult =
  | { ok: true; svg: string; width: number; height: number }
  | { ok: false; reason: string };

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-269
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawXmlText | out=XmlEscapedText | does_not=own_decision
 */
export function escapeXmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colorOr(fallback: string, value: string | undefined): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed) || /^#[0-9a-f]{3}$/i.test(trimmed)) return trimmed;
  return fallback;
}

/** 把选区渲染为矢量 SVG；超过 maxWidth/maxHeight 时整体等比缩放。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-270
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RangeVisualSourceAndGridRange | out=RangeSvgText | does_not=own_decision
 */
export function buildRangeSvg(
  source: RangeVisualCellSource,
  range: GridRange,
  options: RangeVisualOptions,
): RangeVisualResult {
  const rows = range.endRow - range.startRow + 1;
  const cols = range.endCol - range.startCol + 1;
  const maxCells = options.maxCells ?? RANGE_VISUAL_MAX_CELLS;
  const cellCount = rows * cols;
  if (cellCount > maxCells) {
    return {
      ok: false,
      reason: `选中 ${cellCount} 格，超过视觉导出上限 ${maxCells} 格；请缩小选区或分批导出`,
    };
  }
  const baseFont = options.fontSize ?? 12;
  const sizeAt = (source: SizeSource, index: number): number =>
    typeof source === "function" ? source(index) : (source[index] ?? 0);
  const rawWidths: number[] = [];
  const rawHeights: number[] = [];
  for (let c = 0; c < cols; c += 1) {
    rawWidths.push(Math.max(24, Math.round(sizeAt(options.colWidths, range.startCol + c) || 80)));
  }
  for (let r = 0; r < rows; r += 1) {
    rawHeights.push(Math.max(18, Math.round(sizeAt(options.rowHeights, range.startRow + r) || 20)));
  }
  const rawW = rawWidths.reduce((a, b) => a + b, 0);
  const rawH = rawHeights.reduce((a, b) => a + b, 0);
  const maxW = options.maxWidth ?? 2400;
  const maxH = options.maxHeight ?? 2400;
  const scale = Math.min(1, maxW / Math.max(1, rawW), maxH / Math.max(1, rawH));

  const widths = rawWidths.map((w) => w * scale);
  const heights = rawHeights.map((h) => h * scale);
  const totalW = widths.reduce((a, b) => a + b, 0);
  const totalH = heights.reduce((a, b) => a + b, 0);
  const xs: number[] = [];
  const ys: number[] = [];
  let accX = 0;
  for (const w of widths) {
    xs.push(accX);
    accX += w;
  }
  let accY = 0;
  for (const h of heights) {
    ys.push(accY);
    accY += h;
  }

  const merges = (options.merges ?? []).filter(
    (m) =>
      m.endRow >= range.startRow &&
      m.startRow <= range.endRow &&
      m.endCol >= range.startCol &&
      m.startCol <= range.endCol,
  );
  const covered = new Set<string>();
  const anchorByCell = new Map<string, XlsxMergeRange>();
  for (const merge of merges) {
    anchorByCell.set(`${merge.startRow}:${merge.startCol}`, merge);
    for (let r = merge.startRow; r <= merge.endRow; r += 1) {
      for (let c = merge.startCol; c <= merge.endCol; c += 1) {
        if (r !== merge.startRow || c !== merge.startCol) covered.add(`${r}:${c}`);
      }
    }
  }

  const parts: string[] = [];
  const grid = "#D9D6CE";
  const fontFamily = "PingFang SC, Microsoft YaHei, sans-serif";
  for (let r = range.startRow; r <= range.endRow; r += 1) {
    for (let c = range.startCol; c <= range.endCol; c += 1) {
      const key = `${r}:${c}`;
      if (covered.has(key)) continue;
      const merge = anchorByCell.get(key);
      const cell = source.getCell(r, c);
      const style = cell?.styleIndex != null ? options.styles?.[cell.styleIndex] : undefined;
      const formatted = formatCellForCanvas(cell, style, false);
      const x = xs[c - range.startCol] ?? 0;
      const y = ys[r - range.startRow] ?? 0;
      let w = widths[c - range.startCol] ?? 0;
      let h = heights[r - range.startRow] ?? 0;
      if (merge) {
        for (let mc = merge.startCol; mc <= merge.endCol; mc += 1) {
          if (mc !== merge.startCol) w += widths[mc - range.startCol] ?? 0;
        }
        for (let mr = merge.startRow; mr <= merge.endRow; mr += 1) {
          if (mr !== merge.startRow) h += heights[mr - range.startRow] ?? 0;
        }
      }
      const fill = colorOr("#FFFFFF", style?.bgColor);
      parts.push(
        `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}" stroke="${grid}" stroke-width="0.5"/>`,
      );
      const text = (formatted.text ?? "").replace(/\r?\n/g, " ");
      if (text) {
        const pad = 4;
        const maxChars = Math.max(1, Math.floor((w - pad * 2) / (baseFont * 0.62)));
        const clipped = text.length > maxChars ? `${text.slice(0, Math.max(1, maxChars - 1))}…` : text;
        const color = colorOr(
          formatted.isError ? "#B91C1C" : "#1F2937",
          formatted.overrideColor ?? style?.textColor,
        );
        const weight = style?.bold ? ' font-weight="700"' : "";
        const italic = style?.italic ? ' font-style="italic"' : "";
        parts.push(
          `<text x="${(x + pad).toFixed(2)}" y="${(y + h / 2 + baseFont * 0.35).toFixed(2)}" font-family="${fontFamily}" font-size="${baseFont}" fill="${color}"${weight}${italic}>${escapeXmlText(clipped)}</text>`,
        );
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(totalW)}" height="${Math.ceil(totalH)}" viewBox="0 0 ${Math.ceil(totalW)} ${Math.ceil(totalH)}"><rect x="0" y="0" width="100%" height="100%" fill="#FFFFFF"/>${parts.join("")}</svg>`;
  return { ok: true, svg, width: Math.ceil(totalW), height: Math.ceil(totalH) };
}

/** 把画布内图表 SVG DOM 序列化为字符串（补 xmlns，避免离线栅格化失败）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-018-QUERY-ED-ED-EDIT-449
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-018
 * boundary: in=SvgDomElement | out=SerializedSvgText | does_not=own_decision
 */
export function serializeSvgElement(element: Element): string {
  const raw = new XMLSerializer().serializeToString(element);
  if (/xmlns\s*=/.test(raw)) return raw;
  return raw.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-271
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SvgText | out=SvgDataUrl | does_not=own_decision
 */
export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/** 浏览器下载 data URL；文件名做最小清理，避免路径字符。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-018-EFFECT-ED-ED-EDIT-494
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-018
 * boundary: in=DataUrlAndFilename | out=VisualDownloadTriggered | effect=memory | does_not=own_db_truth
 */
export function downloadVisual(dataUrl: string, filename: string): void {
  const safe = filename.replace(/[\\/:*?"<>|]+/g, "-").trim() || "export";
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = safe;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
