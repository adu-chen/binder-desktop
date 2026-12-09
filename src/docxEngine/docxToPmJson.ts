import type { JSONContent } from "@tiptap/core";
import type {
  Block,
  ParaFormat,
  Run,
  SectionInfo,
  StyleInfo,
  TableBorders,
  TableCell,
  TableModel,
} from "./types";
import { COVER_LINE_PRESENTATIONS } from "../components/ed/extensions/CoverPage";
import { decodeFnPlotSpecFromAlt, decodeVisualAssetMetaFromAlt } from "../components/ed/extensions/ResizableImage";
import { ommlToLatex } from "./math";
import { formatParaBorderCss, resolveDirectParaBorderSide } from "./styleCascadeResolver";
import {
  allocateUniqueImageId,
  allocateUniqueNonParaBlockId,
  allocateUniqueParaBlockId,
  allocateUniqueTableId,
  computeBlockAnchorFingerprint,
  computeImageAnchorFingerprint,
  createAnchorResolver,
  extractParaBlockIdFromXml,
  type BinderAnchorEntry,
} from "./blockAnchors";

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function extractDocPrDescr(xml: string | null | undefined): string | null {
  if (!xml) return null;
  const docPr = /<wp:docPr\b[^>]*\/?>/.exec(xml)?.[0];
  if (!docPr) return null;
  const raw = /\bdescr="([^"]+)"/.exec(docPr)?.[1];
  if (!raw) return null;
  return decodeXmlEntities(raw);
}

function extractDocPrTitle(xml: string | null | undefined): string | null {
  if (!xml) return null;
  const docPr = /<wp:docPr\b[^>]*\/?>/.exec(xml)?.[0];
  if (!docPr) return null;
  const raw = /\btitle="([^"]+)"/.exec(docPr)?.[1];
  if (!raw) return null;
  return decodeXmlEntities(raw);
}

function extractParagraphTextsFromXml(xml: string): string[] {
  const paras: string[] = [];
  const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(xml)) !== null) {
    const tParts: string[] = [];
    const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*)?\/>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(pm[1])) !== null) {
      if (tm[0].startsWith("<w:tab")) tParts.push("\t");
      else if (tm[1] !== undefined) tParts.push(decodeXmlEntities(tm[1]));
    }
    paras.push(tParts.join(""));
  }
  return paras;
}

function parseCssLenToPx(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(pt|px|in|cm|mm)?$/i);
  if (!m) return fallback;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const unit = (m[2] ?? "px").toLowerCase();
  if (unit === "pt") return Math.round((n * 96) / 72);
  if (unit === "in") return Math.round(n * 96);
  if (unit === "cm") return Math.round((n * 96) / 2.54);
  if (unit === "mm") return Math.round((n * 96) / 25.4);
  return Math.round(n);
}

/**
 * 计算 columnChart 可编辑属性的规范化指纹，用于外部原生 OOXML `<c:chart>`
 * 解码为可编辑 `columnChart` 后的脏检查：未编辑时写回字节级保留原 `chartN.xml`。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-510
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ColumnChartAttributes | out=ColumnChartFingerprint | does_not=own_decision
 */
export function computeColumnChartFingerprint(attrs: Record<string, unknown>): string {
  const normCols = Array.isArray(attrs.columns)
    ? attrs.columns.map((c: unknown) => {
        const obj = (c && typeof c === "object" ? c : {}) as { label?: unknown; value?: unknown };
        return { label: String(obj.label ?? ""), value: String(obj.value ?? "0") };
      })
    : [];
  const normCats = Array.isArray(attrs.categories)
    ? attrs.categories.map((c: unknown) => String(c ?? ""))
    : null;
  const normSeries = Array.isArray(attrs.series)
    ? attrs.series.map((s: unknown) => {
        const obj = (s && typeof s === "object" ? s : {}) as { name?: unknown; color?: unknown; values?: unknown[] };
        return {
          name: String(obj.name ?? ""),
          color: typeof obj.color === "string" && obj.color ? obj.color.toUpperCase() : null,
          values: Array.isArray(obj.values) ? obj.values.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)) : [],
        };
      })
    : null;
  return JSON.stringify({
    columns: normCols,
    categories: normCats,
    series: normSeries,
    title: typeof attrs.title === "string" ? attrs.title : "",
    chartType: typeof attrs.chartType === "string" && attrs.chartType ? attrs.chartType : "column",
    barColor: typeof attrs.barColor === "string" && attrs.barColor ? attrs.barColor.toUpperCase() : "#4679A8",
    paletteId: typeof attrs.paletteId === "string" && attrs.paletteId ? attrs.paletteId : "office",
    stylePreset: typeof attrs.stylePreset === "string" && attrs.stylePreset ? attrs.stylePreset : "classic",
    legendPos: typeof attrs.legendPos === "string" && attrs.legendPos ? attrs.legendPos : "bottom",
    showDataLabels: attrs.showDataLabels !== false,
    showGridlines: attrs.showGridlines !== false,
    smooth: Boolean(attrs.smooth),
    stacked: Boolean(attrs.stacked),
    rounded: Boolean(attrs.rounded),
    shadow: Boolean(attrs.shadow),
    xAxisTitle: typeof attrs.xAxisTitle === "string" ? attrs.xAxisTitle : "",
    yAxisTitle: typeof attrs.yAxisTitle === "string" ? attrs.yAxisTitle : "",
    bgColor: typeof attrs.bgColor === "string" ? attrs.bgColor : "",
    borderColor: typeof attrs.borderColor === "string" ? attrs.borderColor : "",
    width: Number(attrs.width) || 540,
    height: Number(attrs.height) || 290,
    align: typeof attrs.align === "string" && attrs.align ? attrs.align : "center",
    ooxmlWrap: typeof attrs.ooxmlWrap === "string" && attrs.ooxmlWrap ? attrs.ooxmlWrap : null,
    layoutOffsetX: typeof attrs.layoutOffsetX === "number" && Number.isFinite(attrs.layoutOffsetX) ? Math.round(attrs.layoutOffsetX) : null,
    layoutOffsetY: typeof attrs.layoutOffsetY === "number" && Number.isFinite(attrs.layoutOffsetY) ? Math.round(attrs.layoutOffsetY) : null,
  });
}

/**
 * 计算高级容器块（coverPage / tocBlock / shape / callout）的规范化内容与关键属性指纹，
 * 用于外科写回时的脏检查：未编辑时字节级保留原 OOXML，编辑后原生重写。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-509
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ProseMirrorBlockNode | out=BlockNodeFingerprint | does_not=own_decision
 */
export function computeBlockNodeFingerprint(node: JSONContent): string {
  const cleanVal = (v: unknown, nodeType?: string): unknown => {
    if (v === undefined || v === null || v === "" || v === false) return null;
    if (Array.isArray(v)) return v.map((item) => cleanVal(item));
    if (typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        if (
          k === "blockId"
          || k === "tableId"
          || k === "binderImageId"
          || k === "docxIndex"
          || k === "ooxmlOriginalXml"
          || k === "ooxmlNativeSnapshot"
          || k === "ooxmlRawPPr"
          || k === "ooxmlRawTcPr"
          || k === "layoutSection"
          || k === "layoutSectionEnd"
        ) {
          continue;
        }
        const rawVal = (v as Record<string, unknown>)[k];
        // Normalize TipTap schema default values that may be omitted before ProseMirror round-trip
        if (k === "colspan" && rawVal === 1) continue;
        if (k === "rowspan" && rawVal === 1) continue;
        if (nodeType === "orderedList" && k === "start" && rawVal === 1) continue;
        if (nodeType === "math" && k === "display" && rawVal === "inline") continue;
        const cv = cleanVal(rawVal);
        if (cv !== null) out[k] = cv;
      }
      return out;
    }
    return v;
  };
  const walk = (n: JSONContent): unknown => {
    const t = n.type ?? "";
    const cleanedAttrs = n.attrs ? cleanVal(n.attrs, t) : null;
    const hasAttrs = cleanedAttrs !== null && typeof cleanedAttrs === "object" && Object.keys(cleanedAttrs as Record<string, unknown>).length > 0;
    return {
      t,
      ...(typeof n.text === "string" ? { x: n.text } : {}),
      ...(hasAttrs ? { a: cleanedAttrs } : {}),
      ...(Array.isArray(n.marks) && n.marks.length
        ? {
            m: n.marks
              .map((m) => ({ t: m.type, a: cleanVal(m.attrs ?? {}) }))
              .sort((a, b) => a.t.localeCompare(b.t)),
          }
        : {}),
      ...(Array.isArray(n.content) && n.content.length ? { c: n.content.map(walk) } : {}),
    };
  };
  return JSON.stringify(walk(node));
}

function attachNativeSnapshot(node: JSONContent, origXml: string | null | undefined): JSONContent {
  if (!origXml) return node;
  const attrs: Record<string, unknown> = { ...(node.attrs ?? {}), ooxmlOriginalXml: origXml };
  const stamped: JSONContent = { ...node, attrs };
  attrs.ooxmlNativeSnapshot = computeBlockNodeFingerprint(stamped);
  return stamped;
}

function mapNativeChartKind(
  cd: NonNullable<Block["chartDisplay"]>,
): "column" | "bar" | "line" | "area" | "pie" | "donut" | "scatter" | "bubble" | null {
  switch (cd.kind) {
    case "bar":
      return cd.horizontal ? "bar" : "column";
    case "line":
      return "line";
    case "area":
      return "area";
    case "pie":
      return typeof cd.holePct === "number" && cd.holePct > 0 ? "donut" : "pie";
    case "scatter":
      return "scatter";
    case "bubble":
      return "bubble";
    default:
      return null;
  }
}

function normalizeChartHex(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/^#/, "").trim();
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `#${clean.toUpperCase()}` : undefined;
}

function tryDecodeColumnChartBlock(block: Block, allocBlockId: () => string): JSONContent | null {
  const xml = block.originalXml ?? "";
  if (!xml) return null;
  const isBinderChart = xml.includes("Binder Column Chart") || (xml.includes("<c:chart") && xml.includes("descr=\"["));
  if (isBinderChart) {
    const descr = extractDocPrDescr(xml);
    if (descr) {
      try {
        const parsed = JSON.parse(descr);
        if (Array.isArray(parsed) && parsed.length) {
          const columns = parsed
            .filter((r): r is { label?: unknown; value?: unknown } => Boolean(r && typeof r === "object"))
            .map((r) => ({
              label: typeof r.label === "string" ? r.label : String(r.label ?? ""),
              value: String(r.value ?? "0"),
            }));
          if (columns.length) {
            let title = "";
            let barColor = "#4679a8";
            const extraAttrs: Record<string, unknown> = {};
            const metaRaw = extractDocPrTitle(xml);
            if (metaRaw) {
              try {
                const meta = JSON.parse(metaRaw) as Record<string, unknown>;
                if (typeof meta.title === "string") title = meta.title;
                if (typeof meta.barColor === "string" && /^#[0-9a-f]{6}$/i.test(meta.barColor)) barColor = meta.barColor;
                if (typeof meta.chartType === "string") extraAttrs.chartType = meta.chartType;
                if (Array.isArray(meta.categories)) extraAttrs.categories = meta.categories;
                if (Array.isArray(meta.series)) extraAttrs.series = meta.series;
                if (typeof meta.paletteId === "string") extraAttrs.paletteId = meta.paletteId;
                if (typeof meta.stylePreset === "string") extraAttrs.stylePreset = meta.stylePreset;
                if (typeof meta.legendPos === "string") extraAttrs.legendPos = meta.legendPos;
                if (typeof meta.showDataLabels === "boolean") extraAttrs.showDataLabels = meta.showDataLabels;
                if (typeof meta.showGridlines === "boolean") extraAttrs.showGridlines = meta.showGridlines;
                if (typeof meta.smooth === "boolean") extraAttrs.smooth = meta.smooth;
                if (typeof meta.stacked === "boolean") extraAttrs.stacked = meta.stacked;
                if (typeof meta.rounded === "boolean") extraAttrs.rounded = meta.rounded;
                if (typeof meta.shadow === "boolean") extraAttrs.shadow = meta.shadow;
                if (typeof meta.xAxisTitle === "string") extraAttrs.xAxisTitle = meta.xAxisTitle;
                if (typeof meta.yAxisTitle === "string") extraAttrs.yAxisTitle = meta.yAxisTitle;
                if (typeof meta.width === "number") extraAttrs.width = meta.width;
                if (typeof meta.height === "number") extraAttrs.height = meta.height;
                if (typeof meta.align === "string") extraAttrs.align = meta.align;
              } catch {
                title = metaRaw;
              }
            }
            const layout = extractOoxmlLayoutFromXml(xml);
            return {
              type: "columnChart",
              attrs: {
                blockId: allocBlockId(),
                docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
                columns,
                title,
                barColor,
                ...(layout.ooxmlWrap ? { ooxmlWrap: layout.ooxmlWrap } : {}),
                ...(layout.layoutOffsetX !== undefined ? { layoutOffsetX: layout.layoutOffsetX } : {}),
                ...(layout.layoutOffsetY !== undefined ? { layoutOffsetY: layout.layoutOffsetY } : {}),
                ...extraAttrs,
              },
            };
          }
        }
      } catch {
        // 回退到原生 chartDisplay 解码
      }
    }
  }

  // 外部 Word/WPS 原生 <c:chart>（柱/条/折/面/饼/环/散点）→ 升格为一等公民可编辑 columnChart，
  // 并附带 nativeChartSnapshot 指纹：未编辑保存时字节级保留原 chartN.xml，编辑后按最新数据重写。
  const cd = block.chartDisplay;
  if (!cd || !cd.series.length) return null;
  const chartType = mapNativeChartKind(cd);
  if (!chartType) return null;
  const maxLen = Math.max(cd.categories.length, ...cd.series.map((s) => s.values.length), 0);
  if (maxLen === 0) return null;

  const categories =
    cd.categories.length > 0
      ? cd.categories.map((c, idx) => (c && c.trim() ? c : `分类 ${idx + 1}`))
      : Array.from({ length: maxLen }, (_, idx) => `分类 ${idx + 1}`);

  const series = cd.series.map((s, idx) => {
    const color = normalizeChartHex(s.color) ?? normalizeChartHex(cd.palette?.[idx]);
    return {
      name: (s.name && s.name.trim()) ? s.name.trim() : `系列 ${idx + 1}`,
      ...(color ? { color } : {}),
      values: categories.map((_, cIdx) => {
        const v = s.values[cIdx];
        return typeof v === "number" && Number.isFinite(v) ? v : 0;
      }),
    };
  });

  const columns = categories.map((label, i) => ({
    label,
    value: String(series[0]?.values[i] ?? 0),
  }));
  const barColor = series[0]?.color ?? "#4679a8";
  const legendPos =
    cd.legendPos === "t"
      ? "top"
      : cd.legendPos === "b"
        ? "bottom"
        : cd.legendPos === "r" || cd.legendPos === "tr" || cd.legendPos === "l"
          ? "right"
          : "none";
  const stacked = cd.grouping === "stacked" || cd.grouping === "percentStacked";
  const width = typeof cd.widthPx === "number" && Number.isFinite(cd.widthPx)
    ? Math.max(320, Math.min(760, Math.round(cd.widthPx)))
    : 540;
  const height = typeof cd.heightPx === "number" && Number.isFinite(cd.heightPx)
    ? Math.max(200, Math.min(560, Math.round(cd.heightPx)))
    : 290;
  const align = block.imageAlign === "left" || block.imageAlign === "right" ? block.imageAlign : "center";
  const layout = extractOoxmlLayoutFromXml(xml);

  const attrs: Record<string, unknown> = {
    blockId: allocBlockId(),
    docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
    columns,
    categories,
    series,
    title: cd.title ?? "",
    chartType,
    barColor,
    legendPos,
    showDataLabels: false,
    showGridlines: true,
    stacked,
    width,
    height,
    align,
    ...(layout.ooxmlWrap ? { ooxmlWrap: layout.ooxmlWrap } : {}),
    ...(layout.layoutOffsetX !== undefined ? { layoutOffsetX: layout.layoutOffsetX } : {}),
    ...(layout.layoutOffsetY !== undefined ? { layoutOffsetY: layout.layoutOffsetY } : {}),
  };
  attrs.nativeChartSnapshot = computeColumnChartFingerprint(attrs);
  return {
    type: "columnChart",
    attrs,
  };
}

/** 从 DrawingML <wp:anchor> 或 VML <w10:wrap> 提取统一布局属性（ooxmlWrap + 浮动偏移坐标）。 */
function extractOoxmlLayoutFromXml(xml: string | undefined): {
  ooxmlWrap: string | null;
  layoutOffsetX?: number;
  layoutOffsetY?: number;
} {
  if (!xml) return { ooxmlWrap: null };
  if (/<wp:anchor\b/.test(xml)) {
    const behind = /<wp:anchor\b[^>]*\bbehindDoc="(?:1|true)"/.test(xml);
    let ooxmlWrap: string | null = null;
    if (/<wp:wrapTopAndBottom\b/.test(xml)) ooxmlWrap = "topBottom";
    else if (/<wp:wrap(?:Square|Tight|Through)\b/.test(xml)) {
      const rightAlign = /<wp:positionH\b[^>]*>[\s\S]*?<wp:align>\s*right\s*<\/wp:align>/i.test(xml);
      ooxmlWrap = rightAlign ? "square-right" : "square-left";
    } else if (/<wp:wrapNone\b/.test(xml) || behind) {
      ooxmlWrap = behind ? "behind" : "front";
    }
    if (ooxmlWrap === "front" || ooxmlWrap === "behind") {
      const posHMatch = /<wp:positionH\b[^>]*>[\s\S]*?<wp:posOffset>(-?\d+)<\/wp:posOffset>/i.exec(xml)?.[1];
      const posVMatch = /<wp:positionV\b[^>]*>[\s\S]*?<wp:posOffset>(-?\d+)<\/wp:posOffset>/i.exec(xml)?.[1];
      return {
        ooxmlWrap,
        ...(posHMatch !== undefined ? { layoutOffsetX: Math.round(Number(posHMatch) / 9525) } : {}),
        ...(posVMatch !== undefined ? { layoutOffsetY: Math.round(Number(posVMatch) / 9525) } : {}),
      };
    }
    return { ooxmlWrap };
  }
  const vmlWrapMatch = /<w10:wrap\b([^>]*)\/?>/i.exec(xml)?.[1];
  if (vmlWrapMatch) {
    const typeVal = /\btype="([^"]+)"/i.exec(vmlWrapMatch)?.[1]?.toLowerCase() ?? "";
    if (typeVal === "topandbottom") return { ooxmlWrap: "topBottom" };
    if (typeVal === "square" || typeVal === "tight" || typeVal === "through") {
      const isRight = /mso-position-horizontal\s*:\s*right/i.test(xml) || /\bside="left"/i.test(vmlWrapMatch);
      return { ooxmlWrap: isRight ? "square-right" : "square-left" };
    }
    if (typeVal === "none") {
      const ooxmlWrap = /\bz-index\s*:\s*-/i.test(xml) ? "behind" : "front";
      const mlMatch = /\bmargin-left\s*:\s*(-?\d+(?:\.\d+)?)(pt|px)?/i.exec(xml);
      const mtMatch = /\bmargin-top\s*:\s*(-?\d+(?:\.\d+)?)(pt|px)?/i.exec(xml);
      const toPx = (m: RegExpExecArray | null) => {
        if (!m) return undefined;
        const n = Number.parseFloat(m[1]);
        if (!Number.isFinite(n)) return undefined;
        return Math.round((m[2]?.toLowerCase() === "px") ? n : (n * 96) / 72);
      };
      const ox = toPx(mlMatch);
      const oy = toPx(mtMatch);
      return {
        ooxmlWrap,
        ...(ox !== undefined ? { layoutOffsetX: ox } : {}),
        ...(oy !== undefined ? { layoutOffsetY: oy } : {}),
      };
    }
  }
  return { ooxmlWrap: null };
}

function applyImageStyleFromXml(xml: string | undefined, imgAttrs: Record<string, unknown>): void {
  if (!xml) return;
  const layout = extractOoxmlLayoutFromXml(xml);
  if (!imgAttrs.ooxmlWrap && layout.ooxmlWrap) {
    imgAttrs.ooxmlWrap = layout.ooxmlWrap;
  }
  if (layout.layoutOffsetX !== undefined) imgAttrs.layoutOffsetX = layout.layoutOffsetX;
  if (layout.layoutOffsetY !== undefined) imgAttrs.layoutOffsetY = layout.layoutOffsetY;
  const titleRaw = extractDocPrTitle(xml);
  if (titleRaw) {
    try {
      const meta = JSON.parse(titleRaw) as Record<string, unknown>;
      if (meta && meta.binderImgStyle === 1) {
        if (typeof meta.rotation === "number") imgAttrs.rotation = meta.rotation;
        if (typeof meta.flipH === "boolean") imgAttrs.flipH = meta.flipH;
        if (typeof meta.flipV === "boolean") imgAttrs.flipV = meta.flipV;
        if (typeof meta.stylePreset === "string") imgAttrs.stylePreset = meta.stylePreset;
        if (typeof meta.borderColor === "string") imgAttrs.borderColor = meta.borderColor;
        if (typeof meta.borderWidth === "number") imgAttrs.borderWidth = meta.borderWidth;
        if (typeof meta.borderStyle === "string") imgAttrs.borderStyle = meta.borderStyle;
        if (typeof meta.borderRadius === "number") imgAttrs.borderRadius = meta.borderRadius;
        if (typeof meta.shadow === "string") imgAttrs.shadow = meta.shadow;
        if (typeof meta.opacity === "number") imgAttrs.opacity = meta.opacity;
        if (typeof meta.filterPreset === "string") imgAttrs.filterPreset = meta.filterPreset;
        if (typeof meta.brightness === "number") imgAttrs.brightness = meta.brightness;
        if (typeof meta.contrast === "number") imgAttrs.contrast = meta.contrast;
        return;
      }
    } catch {
      // ignore non-JSON title
    }
  }
  // 通用 OOXML <a:xfrm> 兜底解析
  const xfrm = /<a:xfrm\b([^>]*)>/.exec(xml)?.[1];
  if (xfrm) {
    const rotMatch = /\brot="(-?\d+)"/.exec(xfrm);
    if (rotMatch) {
      const deg = Math.round(Number(rotMatch[1]) / 60000);
      if (Number.isFinite(deg) && deg !== 0) imgAttrs.rotation = ((deg % 360) + 360) % 360;
    }
    if (/\bflipH="1"/.test(xfrm)) imgAttrs.flipH = true;
    if (/\bflipV="1"/.test(xfrm)) imgAttrs.flipV = true;
  }
}

function tryDecodeShapeBlock(block: Block, allocBlockId: () => string): JSONContent | null {
  const xml = block.originalXml ?? "";
  if (!xml) return null;

  // 1) Binder VML shape (id="binder_shape_...")
  const vShapeOpen = /<v:shape\b([^>]*)>/.exec(xml)?.[1];
  if (vShapeOpen && /\bid="binder_shape_/.test(vShapeOpen)) {
    const style = /\bstyle="([^"]+)"/.exec(vShapeOpen)?.[1] ?? "";
    const widthMatch = /\bwidth:\s*([^;]+)/i.exec(style)?.[1];
    const heightMatch = /\bheight:\s*([^;]+)/i.exec(style)?.[1];
    const rotMatch = /\brotation:\s*(-?\d+(?:\.\d+)?)/i.exec(style)?.[1];
    const fillColor = /\bfillcolor="([^"]+)"/i.exec(vShapeOpen)?.[1] ?? "#E0F2FE";
    const strokeColor = /\bstrokecolor="([^"]+)"/i.exec(vShapeOpen)?.[1] ?? "#0369A1";
    const strokeWeight = /\bstrokeweight="([^"]+)"/i.exec(vShapeOpen)?.[1];
    const presetRaw = /\balt="([^"]+)"/i.exec(vShapeOpen)?.[1] ?? "rect";
    const textParas = extractParagraphTextsFromXml(xml);
    const text = textParas.join("\n").trim();
    const layout = extractOoxmlLayoutFromXml(xml);
    return {
      type: "shape",
      attrs: {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
        preset: presetRaw,
        anchor: "inline",
        width: parseCssLenToPx(widthMatch, 160),
        height: parseCssLenToPx(heightMatch, 90),
        rotation: rotMatch ? Number.parseFloat(rotMatch) : null,
        fillColor,
        strokeColor,
        strokeWidthPx: strokeWeight ? Math.max(1, Math.round((parseCssLenToPx(strokeWeight, 1) || 1))) : 1,
        text,
        ...(layout.ooxmlWrap ? { ooxmlWrap: layout.ooxmlWrap } : {}),
        ...(layout.layoutOffsetX !== undefined ? { layoutOffsetX: layout.layoutOffsetX } : {}),
        ...(layout.layoutOffsetY !== undefined ? { layoutOffsetY: layout.layoutOffsetY } : {}),
      },
    };
  }

  // 2) OOXML DrawingML wps:wsp shape（txBox="1" 为原生文本框，交由 tryDecodeTextBoxBlock 解码为多段实时可编辑文本框）
  if (xml.includes("<wps:wsp") && !/<wps:cNvSpPr\b[^>]*\btxBox="(?:1|true)"/i.test(xml)) {
    const prst = /<a:prstGeom\b[^>]*\bprst="([^"]+)"/.exec(xml)?.[1] ?? "rect";
    const extMatch = /<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(xml)
      ?? /<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(xml);
    const width = extMatch ? Math.max(16, Math.round(Number(extMatch[1]) / 9525)) : 160;
    const height = extMatch ? Math.max(12, Math.round(Number(extMatch[2]) / 9525)) : 90;
    const rotRaw = /<a:xfrm\b[^>]*\brot="(-?\d+)"/.exec(xml)?.[1];
    const rotation = rotRaw ? Math.round(Number(rotRaw) / 60000) : null;
    const fillHex = /<a:solidFill>\s*<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/.exec(xml)?.[1];
    const lnBlock = /<a:ln\b([\s\S]*?)<\/a:ln>/.exec(xml)?.[0] ?? "";
    const strokeHex = /<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/.exec(lnBlock)?.[1];
    const strokeW = /\bw="(\d+)"/.exec(lnBlock)?.[1];
    const txbx = /<w:txbxContent>([\s\S]*?)<\/w:txbxContent>/.exec(xml)?.[1] ?? "";
    const text = txbx ? extractParagraphTextsFromXml(txbx).join("\n").trim() : "";
    const layout = extractOoxmlLayoutFromXml(xml);
    return {
      type: "shape",
      attrs: {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
        preset: prst,
        anchor: "inline",
        width,
        height,
        rotation,
        fillColor: fillHex ? `#${fillHex.toUpperCase()}` : "#E0F2FE",
        strokeColor: strokeHex ? `#${strokeHex.toUpperCase()}` : "#0369A1",
        strokeWidthPx: strokeW ? Math.max(1, Math.round(Number(strokeW) / 9525)) : 1,
        text,
        ...(layout.ooxmlWrap ? { ooxmlWrap: layout.ooxmlWrap } : {}),
        ...(layout.layoutOffsetX !== undefined ? { layoutOffsetX: layout.layoutOffsetX } : {}),
        ...(layout.layoutOffsetY !== undefined ? { layoutOffsetY: layout.layoutOffsetY } : {}),
      },
    };
  }

  return null;
}

function tryDecodeTextBoxBlock(block: Block, allocBlockId: () => string): JSONContent | null {
  const xml = block.originalXml ?? "";
  if (!xml || (!xml.includes("<v:textbox") && !xml.includes("<w:txbxContent"))) return null;
  const txbxInner = /<w:txbxContent>([\s\S]*?)<\/w:txbxContent>/.exec(xml)?.[1] ?? xml;
  const rawLines = extractParagraphTextsFromXml(txbxInner);
  const nonEmptyOrOne = rawLines.length ? rawLines : [""];
  const vShapeOpen = /<v:shape\b([^>]*)>/.exec(xml)?.[1] ?? "";
  const vTextboxOpen = /<v:textbox\b([^>]*)>/i.exec(xml)?.[1] ?? "";
  const vTextboxStyle = /\bstyle="([^"]+)"/i.exec(vTextboxOpen)?.[1] ?? "";
  const wpsBodyPrOpen = /<wps:bodyPr\b([^>]*)>/i.exec(xml)?.[1] ?? "";
  const wpsVert = /\bvert="([^"]+)"/i.exec(wpsBodyPrOpen)?.[1] ?? "";
  const vStrokeTag = /<v:stroke\b([^>]*)\/?>/i.exec(xml)?.[1] ?? "";
  const styleRaw = /\bstyle="([^"]+)"/.exec(vShapeOpen)?.[1] ?? "";
  const dmlExt = /<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(xml)
    ?? /<wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(xml);
  const emuToPt = (emuStr: string) => `${Math.round((Number(emuStr) / 12700) * 10) / 10}pt`;
  const widthStr =
    /\bwidth:\s*([^;]+)/i.exec(styleRaw)?.[1]?.trim()
    ?? (dmlExt ? emuToPt(dmlExt[1]) : "240pt");
  const heightStr =
    /\bheight:\s*([^;]+)/i.exec(styleRaw)?.[1]?.trim()
    ?? (dmlExt ? emuToPt(dmlExt[2]) : "96pt");
  const spPrBlock = /<wps:spPr\b[^>]*>([\s\S]*?)<\/wps:spPr>/.exec(xml)?.[1] ?? "";
  const lnBlock = /<a:ln\b([\s\S]*?)<\/a:ln>/.exec(spPrBlock)?.[0] ?? "";
  const spPrWithoutLn = lnBlock ? spPrBlock.replace(lnBlock, "") : spPrBlock;
  const dmlFillHex = /<a:solidFill>\s*<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/.exec(spPrWithoutLn)?.[1];
  const dmlStrokeHex = /<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/.exec(lnBlock)?.[1];
  const dmlStrokeW = /\bw="(\d+)"/.exec(lnBlock)?.[1];
  const dmlNoStroke = Boolean(lnBlock && /<a:noFill\s*\/>/.test(lnBlock));
  const isRoundRect = /<a:prstGeom\b[^>]*\bprst="roundRect"/i.test(spPrBlock);
  const tbDisplay = block.textboxes?.[0];
  const fill =
    /\bfillcolor="([^"]+)"/i.exec(vShapeOpen)?.[1]
    ?? (tbDisplay?.fill ? `#${tbDisplay.fill.replace(/^#/, "")}` : undefined)
    ?? (dmlFillHex ? `#${dmlFillHex.toUpperCase()}` : undefined);
  const strokeOff =
    /\bstroked="(?:f|false)"/i.test(vShapeOpen)
    || /\bon="(?:f|false)"/i.test(vStrokeTag)
    || dmlNoStroke;
  const stroke =
    /\bcolor="([^"]+)"/i.exec(vStrokeTag)?.[1]
    ?? /\bstrokecolor="([^"]+)"/i.exec(vShapeOpen)?.[1]
    ?? (tbDisplay?.borderColor ? `#${tbDisplay.borderColor.replace(/^#/, "")}` : undefined)
    ?? (dmlStrokeHex ? `#${dmlStrokeHex.toUpperCase()}` : undefined);
  const strokeWeight =
    /\bweight="([^"]+)"/i.exec(vStrokeTag)?.[1]?.trim()
    ?? /\bstrokeweight="([^"]+)"/i.exec(vShapeOpen)?.[1]?.trim()
    ?? (dmlStrokeW ? emuToPt(dmlStrokeW) : undefined);
  const styleParts = [`width:${widthStr}`, `min-height:${heightStr}`];
  if (fill) styleParts.push(`background:${fill}`);
  if (strokeOff) {
    styleParts.push("border:none");
  } else {
    if (stroke) styleParts.push(`border-color:${stroke}`);
    if (strokeWeight) styleParts.push(`border-width:${strokeWeight}`);
  }
  if (isRoundRect) styleParts.push("border-radius:8px");

  const paraXmlMatches = Array.from(txbxInner.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g));
  const lines: JSONContent[] = nonEmptyOrOne.map((lineText, idx) => {
    const pXml = paraXmlMatches[idx]?.[1] ?? "";
    const rPr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(pXml)?.[1] ?? "";
    const runStyles: string[] = [];
    const colorHex = /<w:color\b[^>]*\bw:val="([0-9A-Fa-f]{6})"/.exec(rPr)?.[1];
    if (colorHex) runStyles.push(`color:#${colorHex.toUpperCase()}`);
    if (/<w:b(?:\s*\/>|\s+w:val="(?:1|true)")/i.test(rPr)) runStyles.push("font-weight:700");
    if (/<w:i(?:\s*\/>|\s+w:val="(?:1|true)")/i.test(rPr)) runStyles.push("font-style:italic");
    return {
      type: "protectedDocxLine",
      content: [
        {
          type: "protectedDocxRun",
          attrs: {
            slot: 0,
            ...(runStyles.length ? { paperStyle: runStyles.join("; ") } : {}),
          },
          content: lineText ? [{ type: "text", text: lineText }] : [],
        },
      ],
    };
  });

  const decodedTextDirection: "lrTb" | "tbRl" | "tbRlV" | "btLr" | undefined =
    tbDisplay?.textDirection && tbDisplay.textDirection !== "lrTb"
      ? tbDisplay.textDirection
      : wpsVert === "eaVert" || wpsVert === "wordArtVert"
        ? "tbRl"
        : wpsVert === "vert"
          ? "tbRlV"
          : wpsVert === "vert270" || wpsVert === "mongolianVert"
            ? "btLr"
            : /mso-layout-flow-alt\s*:\s*bottom-to-top/i.test(vTextboxStyle)
              ? "btLr"
              : /layout-flow\s*:\s*vertical-ideographic/i.test(vTextboxStyle)
                ? "tbRl"
                : /layout-flow\s*:\s*vertical\b/i.test(vTextboxStyle)
                  ? "tbRlV"
                  : undefined;

  const layout = extractOoxmlLayoutFromXml(xml);
  return {
    type: "protectedDocxObject",
    attrs: {
      blockId: allocBlockId(),
      docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
      docxProtected: "1",
      docxProtectedKind: "textbox",
      binderAuthored: "1",
      editLayout: "1",
      fallback: "",
      paperStyle: styleParts.join("; "),
      ...(decodedTextDirection ? { textDirection: decodedTextDirection } : {}),
      ...(layout.ooxmlWrap ? { ooxmlWrap: layout.ooxmlWrap } : {}),
      ...(layout.layoutOffsetX !== undefined ? { layoutOffsetX: layout.layoutOffsetX } : {}),
      ...(layout.layoutOffsetY !== undefined ? { layoutOffsetY: layout.layoutOffsetY } : {}),
    },
    content: lines,
  };
}

const COVER_FALLBACK_STYLES: Record<string, string> = {
  title: "margin-top:72pt;margin-bottom:12pt;font-size:28pt;font-weight:bold;color:#0F172A",
  subtitle: "margin-bottom:24pt;font-size:14pt;color:#475569",
  author: "margin-top:48pt;margin-bottom:6pt;font-size:12pt;color:#334155",
  date: "margin-bottom:12pt;font-size:11pt;color:#64748B",
};

function isCoverSdtOpenXml(openXml: string): boolean {
  return /docPartGallery\b[^>]*val="Cover Pages"/i.test(openXml) || /<w:tag\b[^>]*w:val="binder-cover-page/i.test(openXml);
}

function buildCoverPageFromBlocks(
  groupBlocks: readonly Block[],
  allocBlockId: () => string,
  styles?: ReadonlyMap<string, { name?: string; display?: StyleInfo["display"] }>,
): JSONContent {
  const fields = ["title", "subtitle", "author", "date"];
  let breakAfter = false;
  const contentBlocks: Block[] = [];
  for (const b of groupBlocks) {
    const hasPageBreak = Boolean(b.originalXml && /<w:br\b[^>]*w:type="page"/i.test(b.originalXml));
    const hasText = (b.runs ?? []).some((r) => !r.del && Boolean((r.text ?? "").trim() || r.math?.omml || r.image?.dataUrl));
    if (hasPageBreak && !hasText) {
      breakAfter = true;
      continue;
    }
    if (hasPageBreak) breakAfter = true;
    contentBlocks.push(b);
  }

  const openXml = groupBlocks[0]?.sdtShell?.openXml ?? "";
  const tagMatch = /binder:cover:style=([a-z]+);accent=(#[0-9A-Fa-f]{6});align=([a-z]+)/i.exec(openXml);
  const coverStyle = tagMatch?.[1] && ["classic", "accent", "academic", "minimal", "darkblock"].includes(tagMatch[1])
    ? tagMatch[1]
    : "classic";
  // 原生无标签封面导入时，若主标题整行带有统一颜色（如 #0F4761 / #C0504D），自动提升为 accentColor 并剥离冗余行内色，
  // 避免封面工具栏显示默认 #156082 且切换主题色时被残余行内色锁死。
  let inferredNativeAccent: string | null = null;
  if (!tagMatch && contentBlocks.length > 0) {
    const titleBlock = contentBlocks.find((b) => {
      const sid = (b.styleId ?? "").toLowerCase();
      const sname = (b.styleId ? styles?.get(b.styleId)?.name : undefined)?.toLowerCase().replace(/\s+/g, "") ?? "";
      return sid === "title" || sname === "title";
    }) ?? contentBlocks[0];
    const coloredRuns = (titleBlock?.runs ?? []).filter((r) => (r.text ?? "").trim().length > 0);
    const runHexes = new Set(
      coloredRuns
        .map((r) => (r.color && r.color !== "auto" ? `#${r.color.replace(/^#/, "").toUpperCase()}` : ""))
        .filter((h) => /^#[0-9A-F]{6}$/.test(h)),
    );
    if (runHexes.size === 1 && coloredRuns.every((r) => Boolean(r.color && r.color !== "auto"))) {
      inferredNativeAccent = Array.from(runHexes)[0];
    } else if (runHexes.size === 0 && titleBlock?.styleId) {
      const dispColor = styles?.get(titleBlock.styleId)?.display?.color;
      if (dispColor && dispColor !== "auto") {
        const hex = `#${dispColor.replace(/^#/, "").toUpperCase()}`;
        if (/^#[0-9A-F]{6}$/.test(hex)) inferredNativeAccent = hex;
      }
    }
  }
  const accentColor = tagMatch?.[2]
    ? tagMatch[2].toUpperCase()
    : (inferredNativeAccent ?? "#156082");
  const coverAlign = tagMatch?.[3] && ["auto", "left", "center", "right"].includes(tagMatch[3])
    ? tagMatch[3]
    : "auto";
  const syntheticCoverColors = tagMatch
    ? new Set(["#FFFFFF", "#0F172A", "#475569", "#334155", accentColor])
    : (inferredNativeAccent ? new Set([inferredNativeAccent]) : null);

  const lines: JSONContent[] = contentBlocks.map((b, idx) => {
    const styleIdLower = (b.styleId ?? "").toLowerCase();
    const styleNameLower = (b.styleId ? styles?.get(b.styleId)?.name : undefined)?.toLowerCase().replace(/\s+/g, "") ?? "";
    const field =
      styleIdLower === "title" || styleNameLower === "title"
        ? "title"
        : styleIdLower === "subtitle" || styleNameLower === "subtitle"
          ? "subtitle"
          : (fields[idx] ?? null);
    const fmt = b.format;
    const styleParts: string[] = [];
    if (!tagMatch) {
      const align = fmt?.align ?? "center";
      styleParts.push(`text-align:${align}`);
    }

    const mt = twipsToPtCss(fmt?.spaceBefore);
    const mb = twipsToPtCss(fmt?.spaceAfter);
    if (mt) styleParts.push(`margin-top:${mt}`);
    else if (field === "title") styleParts.push("margin-top:48pt");
    else if (field === "author") styleParts.push("margin-top:40pt");

    if (mb) styleParts.push(`margin-bottom:${mb}`);
    else if (field === "title") styleParts.push("margin-bottom:12pt");
    else if (field === "subtitle") styleParts.push("margin-bottom:24pt");
    else if (field === "author") styleParts.push("margin-bottom:6pt");
    else if (field === "date") styleParts.push("margin-bottom:12pt");

    const hasRunSize = (b.runs ?? []).some((r) => typeof r.sizeHalfPoints === "number" && r.sizeHalfPoints > 0);
    const styleDisp = b.styleId ? styles?.get(b.styleId)?.display : undefined;
    if (!hasRunSize) {
      if (typeof styleDisp?.sizeHalfPoints === "number" && styleDisp.sizeHalfPoints > 0) {
        styleParts.push(`font-size:${styleDisp.sizeHalfPoints / 2}pt`);
        if (styleDisp.bold) styleParts.push("font-weight:bold");
        if (!tagMatch && styleDisp.color && styleDisp.color !== "auto" && !(b.runs ?? []).some((r) => Boolean(r.color))) {
          const hex = normalizeHex(styleDisp.color);
          if (hex) styleParts.push(`color:${hex}`);
        }
      } else if (field && COVER_FALLBACK_STYLES[field]) {
        const sizeMatch = /font-size:[^;]+/.exec(COVER_FALLBACK_STYLES[field])?.[0];
        const weightMatch = /font-weight:[^;]+/.exec(COVER_FALLBACK_STYLES[field])?.[0];
        const colorMatch = /color:[^;]+/.exec(COVER_FALLBACK_STYLES[field])?.[0];
        if (sizeMatch) styleParts.push(sizeMatch);
        if (weightMatch) styleParts.push(weightMatch);
        if (!tagMatch && colorMatch && !(b.runs ?? []).some((r) => Boolean(r.color))) styleParts.push(colorMatch);
      }
    }

    const normalizedRuns = syntheticCoverColors
      ? (b.runs ?? []).map((r) => {
          const hex = r.color ? `#${r.color.replace(/^#/, "").toUpperCase()}` : null;
          return hex && syntheticCoverColors.has(hex) ? { ...r, color: undefined } : r;
        })
      : b.runs;
    const inline = runsToPmInline(normalizedRuns, false, styles);
    return {
      type: "coverLine",
      attrs: {
        field,
        editable: true,
        presentation: [field === "title" ? "h1" : "p", { style: styleParts.join(";") }],
      },
      content: inline,
    };
  });

  if (!lines.length) {
    lines.push({
      type: "coverLine",
      attrs: {
        field: "title",
        editable: true,
        presentation: COVER_LINE_PRESENTATIONS.title,
      },
      content: [{ type: "text", text: "文档标题" }],
    });
  }

  return {
    type: "coverPage",
    attrs: {
      blockId: allocBlockId(),
      docxIndex: groupBlocks[0]?.docxIndex !== null && groupBlocks[0]?.docxIndex !== undefined
        ? String(groupBlocks[0].docxIndex)
        : null,
      owned: Boolean(tagMatch),
      breakAfter,
      coverStyle,
      accentColor,
      coverAlign,
    },
    content: lines,
  };
}

function tryDecodeSdtSpecialBlock(
  block: Block,
  allocBlockId: () => string,
  styles?: ReadonlyMap<string, { name?: string }>,
): JSONContent | null {
  const xml = block.originalXml ?? "";
  const sdtHeaderXml = `${block.sdtShell?.openXml ?? ""}\n${xml}`;
  if (!sdtHeaderXml.includes("<w:sdt")) return null;

  // 1) Cover Page SDT
  if (/docPartGallery\b[^>]*val="Cover Pages"/i.test(xml)) {
    const contentXml = /<w:sdtContent>([\s\S]*?)<\/w:sdtContent>/.exec(xml)?.[1] ?? xml;
    const breakAfter = /<w:br\b[^>]*w:type="page"/i.test(contentXml);
    const rawParas = extractParagraphTextsFromXml(contentXml).filter((t, idx, arr) => {
      if (t.trim().length > 0) return true;
      return idx < arr.length - 1;
    });
    const fields = ["title", "subtitle", "author", "date"];
    const lines: JSONContent[] = (rawParas.length ? rawParas : ["文档标题"]).map((text, idx) => ({
      type: "coverLine",
      attrs: {
        field: fields[idx] ?? null,
        editable: true,
      },
      content: text ? [{ type: "text", text }] : [],
    }));
    return {
      type: "coverPage",
      attrs: {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
        owned: true,
        breakAfter,
      },
      content: lines,
    };
  }

  // 2) Table of Contents SDT
  if (/docPartGallery\b[^>]*val="Table of Contents"/i.test(sdtHeaderXml)) {
    const contentXml = /<w:sdtContent>([\s\S]*?)<\/w:sdtContent>/.exec(xml)?.[1] ?? xml;
    const maxLevelMatch = /TOC\s+\\o\s+"1-(\d)"/i.exec(contentXml);
    const maxLevel = maxLevelMatch ? Number.parseInt(maxLevelMatch[1], 10) : 3;
    const tocTagMatch = /binder:toc:style=([a-z]+);pages=([01]);leader=([a-z]+);break=([01])/i.exec(sdtHeaderXml);
    const tocStyle = tocTagMatch?.[1] === "modern" || tocTagMatch?.[1] === "compact" ? tocTagMatch[1] : "classic";
    const showPageNumbers = tocTagMatch ? tocTagMatch[2] !== "0" : true;
    const leader = tocTagMatch?.[3] === "dash" || tocTagMatch?.[3] === "none" ? tocTagMatch[3] : "dot";
    const breakAfter = tocTagMatch ? tocTagMatch[4] === "1" : /<w:br\b[^>]*w:type="page"/i.test(contentXml);
    let tocTitle = "目录";
    const entries: Array<{ text: string; level: number; page?: string }> = [];
    const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(contentXml)) !== null) {
      const pInner = pm[1];
      const styleId = /<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(pInner)?.[1] ?? "";
      const text = extractParagraphTextsFromXml(`<w:p>${pInner}</w:p>`)[0]?.trim() ?? "";
      if (!text) continue;
      const styleName = (styleId ? styles?.get(styleId)?.name : undefined)?.replace(/\s+/g, "") ?? "";
      if (/^TOCHeading$/i.test(styleId) || /^TOCHeading$/i.test(styleName)) {
        tocTitle = text;
        continue;
      }
      const tocLvlMatch = /^TOC(\d)$/i.exec(styleId) ?? /^TOC(\d)$/i.exec(styleName);
      if (tocLvlMatch) {
        const parts = text.split("\t");
        const label = parts[0]?.trim() ?? text;
        const page = parts.length > 1 ? parts[parts.length - 1]?.trim() : undefined;
        entries.push({
          text: label,
          level: Number.parseInt(tocLvlMatch[1], 10),
          ...(page ? { page } : {}),
        });
      }
    }
    return {
      type: "tocBlock",
      attrs: {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
        tocTitle,
        maxLevel,
        tocStyle,
        showPageNumbers,
        leader,
        breakAfter,
        entriesJson: JSON.stringify(entries),
        generated: true,
        canRefresh: true,
      },
    };
  }

  return null;
}

function detectCalloutStyle(block: Block): { borderColor: string; bgColor: string } | null {
  if (block.type !== "paragraph" || !block.originalXml) return null;
  const xml = block.originalXml;
  const leftBdr = /<w:left\b([^>]*)\/>/.exec(xml)?.[1];
  if (!leftBdr) return null;
  const szMatch = /\bw:sz="(\d+)"/.exec(leftBdr)?.[1];
  const sz = szMatch ? Number.parseInt(szMatch, 10) : 0;
  if (sz < 12) return null;
  const shdFill = /<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/.exec(xml)?.[1];
  if (!shdFill) return null;
  const bdrColor = /\bw:color="([0-9A-Fa-f]{6})"/.exec(leftBdr)?.[1];
  return {
    borderColor: bdrColor ? `#${bdrColor.toUpperCase()}` : "#2563EB",
    bgColor: `#${shdFill.toUpperCase()}`,
  };
}

export interface ParsedDocxForPm {
  blocks: readonly Block[];
  sections?: readonly SectionInfo[];
  binderAnchors?: readonly BinderAnchorEntry[];
  /** styleId → StyleInfo；用于 WPS 等生成的不透明样式 id（如 "16"）按样式名识别 Quote/Code 及字符样式级联 */
  styles?: ReadonlyMap<string, { name?: string; display?: StyleInfo["display"] }>;
  /** numId → 编号定义；用于多级有序列表还原 lowerLetter/lowerRoman 等编号格式 */
  numbering?: ReadonlyMap<string, { levels?: Record<number, { numFmt?: string }> }>;
}

export interface DocxToPmOptions {
  /** 可选自定义图片 src 投影（默认直接使用 block.imageDataUrl）。 */
  resolveImageSrc?: (block: Block) => string | null;
}

export interface DocxToPmResult {
  doc: JSONContent;
  blockCount: number;
  tableCount: number;
  protectedCount: number;
}

const OOXML_HIGHLIGHT_MAP: Record<string, string> = {
  yellow: "#FEF08A",
  green: "#BBF7D0",
  cyan: "#BAE6FD",
  magenta: "#FBCFE8",
  blue: "#BFDBFE",
  red: "#FECACA",
  darkBlue: "#93C5FD",
  darkCyan: "#A5F3FC",
  darkGreen: "#86EFAC",
  darkMagenta: "#F5D0FE",
  darkRed: "#FCA5A5",
  darkYellow: "#FDE047",
  darkGray: "#CBD5E1",
  lightGray: "#E2E8F0",
};

function twipsToPtCss(twips: number | undefined): string | null {
  if (typeof twips !== "number" || !Number.isFinite(twips)) return null;
  const pt = Math.round((twips / 20) * 100) / 100;
  return pt === 0 ? null : `${pt}pt`;
}

function twipsToPxInt(twips: number | undefined): number | null {
  if (typeof twips !== "number" || !Number.isFinite(twips) || twips <= 0) return null;
  return Math.max(25, Math.round((twips / 1440) * 96));
}

function normalizeHex(hex: string | undefined): string | null {
  if (!hex || hex === "auto" || hex === "none") return null;
  const cleaned = hex.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(cleaned) ? `#${cleaned.toUpperCase()}` : null;
}

function resolveHighlightColor(run: Run): string | null {
  if (run.highlight) {
    const mapped = OOXML_HIGHLIGHT_MAP[run.highlight];
    if (mapped) return mapped;
    const hex = normalizeHex(run.highlight);
    if (hex) return hex;
  }
  return normalizeHex(run.shading);
}

function clampCropFractionToPct(val: number | undefined): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return 0;
  const pct = val <= 1 ? val * 100 : val;
  return Math.min(45, Math.round(pct));
}

function detectTableBorderPreset(borders: TableBorders | undefined): "grid" | "horizontal" | "none" | null {
  if (!borders) return null;
  const isNone = (s: { style?: string } | undefined) =>
    !s || s.style === "none" || s.style === "nil";
  const allNone =
    isNone(borders.top)
    && isNone(borders.left)
    && isNone(borders.bottom)
    && isNone(borders.right)
    && isNone(borders.insideH)
    && isNone(borders.insideV);
  if (allNone) return "none";
  if (isNone(borders.left) && isNone(borders.right) && isNone(borders.insideV) && (!isNone(borders.top) || !isNone(borders.bottom))) {
    return "horizontal";
  }
  return "grid";
}

function buildParaAttrs(
  format: ParaFormat | undefined,
  extra?: {
    blockId?: string;
    docxIndex?: number | null;
    styleId?: string;
    styleDisplay?: StyleInfo["display"];
    rawPPr?: string;
    originalXml?: string | null;
    numId?: string;
    ilvl?: number;
  },
): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  if (extra?.blockId) attrs.blockId = extra.blockId;
  if (extra?.docxIndex !== undefined && extra?.docxIndex !== null) attrs.docxIndex = String(extra.docxIndex);
  if (extra?.styleId) attrs.ooxmlStyleId = extra.styleId;
  if (extra?.rawPPr) attrs.ooxmlRawPPr = extra.rawPPr;
  if (extra?.originalXml) attrs.ooxmlOriginalXml = extra.originalXml;
  if (extra?.numId) attrs.ooxmlNumId = extra.numId;
  if (extra?.ilvl !== undefined) attrs.ooxmlIlvl = extra.ilvl;

  if (format) {
    if (format.align && format.align !== "left") {
      attrs.textAlign = format.align === "justify" ? "justify" : format.align;
    }
    if (format.lineRule === "exact" && format.lineRawTwips) {
      attrs.lineHeight = `${Math.round((format.lineRawTwips / 20) * 100) / 100}pt`;
    } else if (typeof format.lineSpacing === "number" && Number.isFinite(format.lineSpacing) && format.lineSpacing > 0) {
      attrs.lineHeight = String(Math.round(format.lineSpacing * 100) / 100);
    }
    const mt = twipsToPtCss(format.spaceBefore);
    if (mt) attrs.marginTop = mt;
    const mb = twipsToPtCss(format.spaceAfter);
    if (mb) attrs.marginBottom = mb;
    const ml = twipsToPtCss(format.indentLeft);
    if (ml) attrs.marginLeft = ml;
    const mr = twipsToPtCss(format.indentRight);
    if (mr) attrs.marginRight = mr;
    const ti = twipsToPtCss(format.indentFirstLine);
    if (ti) attrs.textIndent = ti;
    const bg = normalizeHex(format.shadingDisplay ?? format.shadingFill);
    if (bg) attrs.backgroundColor = bg;
    if (format.keepNext !== undefined) attrs.keepNext = format.keepNext;
    if (format.keepLines !== undefined) attrs.keepLines = format.keepLines;
    if (format.widowControl !== undefined) attrs.widowControl = format.widowControl;
    if (format.pageBreakBefore) attrs.pageBreakBefore = "before";
    if (format.tabStops?.length) attrs.ooxmlTabs = format.tabStops;
  }
  // 段落底边框：仅提取节点自有（direct）pBdr，避免把 styles.xml（如 Title 底线）拍平污染 PM own 属性；
  // 命名样式表级底边框统一由 buildDocxStylesCss 通过 [data-ooxml-style-id] 承接展示。
  const directBottom = resolveDirectParaBorderSide(format, "b");
  const directBottomCss = formatParaBorderCss(directBottom, "#94A3B8");
  if (directBottomCss) {
    attrs.borderBottom = directBottomCss;
  }
  return attrs;
}

function runsToPmInline(
  runs: readonly Run[] | undefined,
  isBlockMathPara = false,
  styles?: ReadonlyMap<string, { name?: string; display?: StyleInfo["display"] }>,
): JSONContent[] {
  if (!runs?.length) return [];
  const out: JSONContent[] = [];

  for (const run of runs) {
    // 1) 原生 OMML 数学公式 → TipTap math 节点（DOCX2-NATIVE-PARITY-RESTORE-01）
    if (run.math?.omml) {
      if (run.del) continue;
      const latex = (ommlToLatex(run.math.omml) ?? run.text ?? "").trim();
      if (latex) {
        out.push({
          type: "math",
          attrs: { latex, display: isBlockMathPara ? "block" : "inline" },
        });
      }
      continue;
    }

    // 2) 段内混排图片 → TipTap image 节点
    if (run.image?.dataUrl) {
      const imgAttrs: Record<string, unknown> = { src: run.image.dataUrl };
      if (run.image.widthPx) imgAttrs.width = String(Math.round(run.image.widthPx));
      if (run.image.heightPx) imgAttrs.height = String(Math.round(run.image.heightPx));
      if (run.image.wrap) imgAttrs.ooxmlWrap = run.image.wrap;
      const descr = extractDocPrDescr(run.image.xml);
      if (descr) {
        imgAttrs.alt = descr;
        const spec = decodeFnPlotSpecFromAlt(descr);
        if (spec) imgAttrs.fnPlotSpec = spec;
        const visualMeta = decodeVisualAssetMetaFromAlt(descr);
        if (visualMeta) {
          imgAttrs.visualKind = visualMeta.kind;
          imgAttrs.visualSpec = visualMeta.spec;
        }
      }
      applyImageStyleFromXml(run.image.xml, imgAttrs);
      out.push({ type: "image", attrs: imgAttrs });
      continue;
    }

    // 3) 脚注/尾注引用原子节点（保留 kind + id，编辑写回不丢 <w:footnoteReference>/<w:endnoteReference>）
    if (run.noteRef) {
      const refText = (run.text ?? "").trim() || run.noteRef.id;
      out.push({
        type: "noteRef",
        attrs: {
          kind: run.noteRef.kind,
          id: run.noteRef.id,
          label: refText,
        },
      });
      continue;
    }

    const text = run.text ?? "";
    if (!text) continue;

    const rDisp = run.styleId ? styles?.get(run.styleId)?.display : undefined;
    const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
    if (run.bold ?? rDisp?.bold) marks.push({ type: "bold" });
    if (run.italic ?? rDisp?.italic) marks.push({ type: "italic" });
    if (run.underline || rDisp?.underline || run.ins) marks.push({ type: "underline" });
    if (run.strike || rDisp?.strike || run.del) marks.push({ type: "strike" });
    if (run.vertAlign === "superscript") marks.push({ type: "superscript" });
    else if (run.vertAlign === "subscript") marks.push({ type: "subscript" });

    const tsAttrs: Record<string, string> = {};
    const styleColor = rDisp?.color && rDisp.color !== "auto" ? normalizeHex(rDisp.color) : undefined;
    const color = normalizeHex(run.color) ?? styleColor ?? (run.del ? "#B91C1C" : run.ins ? "#15803D" : undefined);
    if (color) tsAttrs.color = color;
    const sizeHalf = typeof run.sizeHalfPoints === "number" && run.sizeHalfPoints > 0
      ? run.sizeHalfPoints
      : (typeof rDisp?.sizeHalfPoints === "number" && rDisp.sizeHalfPoints > 0 ? rDisp.sizeHalfPoints : undefined);
    if (sizeHalf) {
      tsAttrs.fontSize = `${sizeHalf / 2}pt`;
    }
    const font = run.font ?? rDisp?.font;
    if (font) tsAttrs.fontFamily = font;
    if (Object.keys(tsAttrs).length > 0) {
      marks.push({ type: "textStyle", attrs: tsAttrs });
    }

    const styleShading = rDisp?.shadingFill ? normalizeHex(rDisp.shadingFill) : undefined;
    const hl = resolveHighlightColor(run)
      ?? styleShading
      ?? (run.del ? "#FEE2E2" : run.ins ? "#DCFCE7" : run.commentIds?.length ? "#FEF3C7" : undefined);
    if (hl) {
      marks.push({
        type: "highlight",
        attrs: {
          color: hl,
          ...(run.commentIds?.length ? { commentIds: run.commentIds.join(",") } : {}),
        },
      });
    }
    if (run.link?.href) {
      marks.push({ type: "link", attrs: { href: run.link.href } });
    }
    if (run.em) {
      marks.push({
        type: "emphasisMark",
        attrs: {
          style: run.em === "circle" ? "circle" : "dot",
          position: "under",
        },
      });
    }

    if (run.ruby) {
      out.push({
        type: "ruby",
        attrs: { base: text, reading: run.ruby.rt ?? "" },
        ...(marks.length ? { marks } : {}),
      });
      continue;
    }

    // 处理段内显式换行符
    const segments = text.split("\n");
    segments.forEach((seg, idx) => {
      if (seg.length > 0) {
        out.push(marks.length ? { type: "text", text: seg, marks } : { type: "text", text: seg });
      }
      if (idx < segments.length - 1) {
        out.push({ type: "hardBreak" });
      }
    });
  }

  return out;
}

function computeCellRowspan(rows: TableCell[][], rowIdx: number, targetLogicalCol: number): number {
  let span = 1;
  for (let r = rowIdx + 1; r < rows.length; r += 1) {
    let col = 0;
    let below: TableCell | undefined;
    for (const c of rows[r] ?? []) {
      if (col === targetLogicalCol) {
        below = c;
        break;
      }
      col += Math.max(1, c.colSpan ?? 1);
      if (col > targetLogicalCol) break;
    }
    if (below?.vMerge === "continue") span += 1;
    else break;
  }
  return span;
}

function tableModelToPmNode(
  table: TableModel,
  allocBlockId: () => string,
  allocTableId: () => string,
  styles?: ReadonlyMap<string, { name?: string; display?: StyleInfo["display"] }>,
  block?: Block,
): JSONContent {
  const colPx = (table.colWidthsTwips ?? []).map((tw) => twipsToPxInt(tw));
  const repeatRows = table.repeatHeaderRows;
  const maxRowCols = table.rows.reduce(
    (max, r) => Math.max(max, r.reduce((s, c) => s + Math.max(1, c.colSpan ?? 1), 0)),
    0,
  );
  const totalCols = Math.max(colPx.length, maxRowCols);

  const pmRows: JSONContent[] = table.rows.map((row, rowIdx) => {
    const isHeaderRow = Boolean(repeatRows?.[rowIdx]);
    const pmCells: JSONContent[] = [];
    let logicalCol = 0;

    row.forEach((cell) => {
      const colspan = Math.max(1, cell.colSpan ?? 1);
      if (cell.vMerge === "continue") {
        logicalCol += colspan;
        return;
      }
      const rowspan = cell.vMerge === "restart" ? computeCellRowspan(table.rows, rowIdx, logicalCol) : 1;
      const cellWidths: number[] = [];
      for (let i = 0; i < colspan; i += 1) {
        const w = colPx[logicalCol + i];
        if (w) cellWidths.push(w);
      }
      logicalCol += colspan;

      const cellAttrs: Record<string, unknown> = {
        blockId: allocBlockId(),
        colspan,
        rowspan,
      };
      if (cellWidths.length === colspan) cellAttrs.colwidth = cellWidths;
      const bg = normalizeHex(cell.fill);
      if (bg) cellAttrs.backgroundColor = bg;
      if (cell.borders) cellAttrs.ooxmlBorders = cell.borders;
      if (cell.vAlign) cellAttrs.ooxmlVAlign = cell.vAlign;
      if (cell.textDirection) cellAttrs.ooxmlTextDirection = cell.textDirection;
      if (cell.cellMarTwips) cellAttrs.ooxmlCellMar = cell.cellMarTwips;
      if (cell.rawTcPr) cellAttrs.ooxmlRawTcPr = cell.rawTcPr;

      const cellBlocks: JSONContent[] = [];
      const cellListStack: ListStackFrame[] = [];
      const flushCellLists = () => {
        cellListStack.length = 0;
      };
      const pushCellListItem = (kind: "bullet" | "ordered", ilvl: number, pNode: JSONContent) => {
        const level = Math.max(0, Math.min(8, ilvl));
        while (cellListStack.length > 0 && cellListStack[cellListStack.length - 1].level > level) {
          cellListStack.pop();
        }
        if (
          cellListStack.length > 0
          && cellListStack[cellListStack.length - 1].level === level
          && cellListStack[cellListStack.length - 1].kind !== kind
        ) {
          cellListStack.pop();
        }
        const listType = kind === "ordered" ? "orderedList" : "bulletList";
        if (cellListStack.length === 0 || cellListStack[cellListStack.length - 1].level < level) {
          const newList: JSONContent = {
            type: listType,
            attrs: { blockId: allocBlockId() },
            content: [],
          };
          if (cellListStack.length > 0 && cellListStack[cellListStack.length - 1].lastItem) {
            const parentItem = cellListStack[cellListStack.length - 1].lastItem!;
            parentItem.content = [...(parentItem.content ?? []), newList];
          } else {
            cellBlocks.push(newList);
          }
          cellListStack.push({ kind, level, listNode: newList, lastItem: null });
        }
        const frame = cellListStack[cellListStack.length - 1];
        const li: JSONContent = {
          type: "listItem",
          attrs: { blockId: allocBlockId() },
          content: [pNode],
        };
        frame.listNode.content = [...(frame.listNode.content ?? []), li];
        frame.lastItem = li;
      };

      const nestedTables = cell.nestedTables ?? [];
      const nestedAnchors = cell.nestedTableAnchors ?? [];
      const emittedNested = new Set<number>();
      const emitNestedAt = (paraIndex: number) => {
        for (let ni = 0; ni < nestedTables.length; ni += 1) {
          if (emittedNested.has(ni)) continue;
          const anchor = nestedAnchors[ni] ?? Number.MAX_SAFE_INTEGER;
          if (anchor <= paraIndex) {
            flushCellLists();
            cellBlocks.push(tableModelToPmNode(nestedTables[ni], allocBlockId, allocTableId, styles));
            emittedNested.add(ni);
          }
        }
      };

      if (cell.richParas?.length) {
        cell.richParas.forEach((rp, rpIdx) => {
          emitNestedAt(rpIdx);
          const nonDelRuns = (rp.runs ?? []).filter((r) => !r.del);
          const isPureMathPara =
            nonDelRuns.some((r) => Boolean(r.math?.omml))
            && nonDelRuns.every((r) => Boolean(r.math?.omml) || !(r.text ?? "").trim());
          const content = runsToPmInline(rp.runs, isPureMathPara, styles);
          const pAttrs = buildParaAttrs(rp, {
            blockId: allocBlockId(),
            styleId: rp.styleId,
            numId: rp.list?.numId,
            ilvl: rp.list?.ilvl,
          });
          const pNode: JSONContent = content.length
            ? { type: "paragraph", attrs: pAttrs, content }
            : { type: "paragraph", attrs: pAttrs };
          if (rp.list) {
            pushCellListItem(rp.list.kind === "ordered" ? "ordered" : "bullet", rp.list.ilvl ?? 0, pNode);
          } else {
            flushCellLists();
            cellBlocks.push(pNode);
          }
        });
      } else if (cell.paras?.length) {
        cell.paras.forEach((text, pIdx) => {
          emitNestedAt(pIdx);
          const pAttrs = buildParaAttrs(cell.align ? { align: cell.align } : undefined, { blockId: allocBlockId() });
          cellBlocks.push(
            text
              ? { type: "paragraph", attrs: pAttrs, content: [{ type: "text", text }] }
              : { type: "paragraph", attrs: pAttrs },
          );
        });
      }
      emitNestedAt(Number.MAX_SAFE_INTEGER);
      flushCellLists();

      if (!cellBlocks.length) {
        cellBlocks.push({ type: "paragraph", attrs: { blockId: allocBlockId() } });
      }

      pmCells.push({
        type: isHeaderRow ? "tableHeader" : "tableCell",
        attrs: cellAttrs,
        content: cellBlocks,
      });
    });

    // Pad short rows (fewer grid columns than tblGrid) with trailing empty cells so
    // ProseMirror TableMap aligns every column identically to Word/WPS.
    while (logicalCol < totalCols) {
      const padAttrs: Record<string, unknown> = {
        blockId: allocBlockId(),
        colspan: 1,
        rowspan: 1,
      };
      const w = colPx[logicalCol];
      if (w) padAttrs.colwidth = [w];
      pmCells.push({
        type: isHeaderRow ? "tableHeader" : "tableCell",
        attrs: padAttrs,
        content: [{ type: "paragraph", attrs: { blockId: allocBlockId() } }],
      });
      logicalCol += 1;
    }

    if (!pmCells.length) {
      pmCells.push({
        type: isHeaderRow ? "tableHeader" : "tableCell",
        attrs: { blockId: allocBlockId(), colspan: 1, rowspan: 1 },
        content: [{ type: "paragraph", attrs: { blockId: allocBlockId() } }],
      });
    }

    return isHeaderRow
      ? { type: "tableRow", attrs: { repeatHeader: true }, content: pmCells }
      : { type: "tableRow", content: pmCells };
  });

  const tableAttrs: Record<string, unknown> = {
    blockId: allocBlockId(),
    tableId: allocTableId(),
  };
  if (block && block.docxIndex !== null) tableAttrs.docxIndex = String(block.docxIndex);
  const borderPreset = detectTableBorderPreset(table.borders);
  if (borderPreset) tableAttrs.borderStyle = borderPreset;
  if (table.tblStyleId) tableAttrs.ooxmlTblStyleId = table.tblStyleId;
  if (table.borders) tableAttrs.ooxmlBorders = table.borders;
  if (table.colWidthsTwips?.length) tableAttrs.ooxmlColWidthsTwips = table.colWidthsTwips;
  if (table.bidiVisual) tableAttrs.ooxmlBidiVisual = true;
  if (table.cellSpacingTwips && table.cellSpacingTwips > 0) tableAttrs.ooxmlCellSpacing = table.cellSpacingTwips;
  if (table.widthPct && table.widthPct > 0) tableAttrs.ooxmlWidthPct = table.widthPct;
  if (table.cellMarTwips) tableAttrs.ooxmlCellMar = table.cellMarTwips;
  if (table.align) tableAttrs.ooxmlAlign = table.align;
  if (block?.originalXml) tableAttrs.ooxmlOriginalXml = block.originalXml;

  return {
    type: "table",
    attrs: tableAttrs,
    content: pmRows.length
      ? pmRows
      : [{
          type: "tableRow",
          content: [{
            type: "tableCell",
            attrs: { blockId: allocBlockId(), colspan: 1, rowspan: 1 },
            content: [{ type: "paragraph", attrs: { blockId: allocBlockId() } }],
          }],
        }],
  };
}

function tableBlockToPmNode(
  block: Block,
  table: TableModel,
  allocBlockId: () => string,
  allocTableId: () => string,
  styles?: ReadonlyMap<string, { name?: string; display?: StyleInfo["display"] }>,
): JSONContent {
  return tableModelToPmNode(table, allocBlockId, allocTableId, styles, block);
}

interface ListStackFrame {
  kind: "bullet" | "ordered";
  level: number;
  listNode: JSONContent;
  lastItem: JSONContent | null;
}

/**
 * @GOV
 * codes: BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-DATA-007
 * boundary: in=parsedDocxEngineBlocksAndSections | out=tiptapProseMirrorJsonDocWithStableIdsAndOoxmlAttrs | does_not=serialize_html_or_write_disk
 */
export function docxModelToPmJson(
  parsed: ParsedDocxForPm,
  options?: DocxToPmOptions,
): DocxToPmResult {
  let blockSeq = 0;
  let tableSeq = 0;
  let tableCount = 0;
  let protectedCount = 0;
  const styleMatches = (re: RegExp, styleId: string | undefined): boolean => {
    const id = styleId ?? "";
    if (re.test(id)) return true;
    const name = parsed.styles?.get(id)?.name;
    return Boolean(name && re.test(name.replace(/\s+/g, "")));
  };

  const allocBlockId = () => `b_v2_${++blockSeq}`;
  const allocTableId = () => `table_v2_${++tableSeq}`;

  const topContent: JSONContent[] = [];
  const listStack: ListStackFrame[] = [];

  const flushLists = () => {
    listStack.length = 0;
  };

  for (let blockIdx = 0; blockIdx < parsed.blocks.length; blockIdx += 1) {
    const block = parsed.blocks[blockIdx];

    // 0. 跳过末尾分节属性 <w:sectPr>（DOCX2-NATIVE-PARITY-RESTORE-01：由 trailingSectPr 保留，绝不渲染为黄色占位框）
    if (
      block.type === "passthrough"
      && (block.label === "Section properties" || /^\s*<w:sectPr\b/.test(block.originalXml ?? ""))
    ) {
      continue;
    }

    // 0a. 跳过顶层不可见范围标记（w:bookmarkStart/End、w:commentRangeStart/End、w:proofErr 等）：
    // 与预览层 docxEngineBridge（!b.invisibleMarker）对齐，绝不渲染为可见 protectedDocxObject 块；
    // 写回时由 pmToDocxPatch 按原 document.xml 相邻块位置原位保真还原。
    if (block.invisibleMarker) {
      continue;
    }

    // 0b. 聚合 parseDocx 拆开的 Cover Pages / Table of Contents SDT 块组（同一 sdtShell.group）
    if (
      block.sdtShell?.openXml
      && (isCoverSdtOpenXml(block.sdtShell.openXml)
        || /docPartGallery\b[^>]*val="Table of Contents"/i.test(block.sdtShell.openXml))
    ) {
      flushLists();
      const groupId = block.sdtShell.group;
      const groupBlocks: Block[] = [];
      let cursor = blockIdx;
      while (cursor < parsed.blocks.length && parsed.blocks[cursor].sdtShell?.group === groupId) {
        groupBlocks.push(parsed.blocks[cursor]);
        cursor += 1;
      }
      if (isCoverSdtOpenXml(block.sdtShell.openXml)) {
        blockIdx = cursor - 1;
        const coverOrigXml = groupBlocks.map((b) => b.originalXml ?? "").join("");
        topContent.push(
          attachNativeSnapshot(
            buildCoverPageFromBlocks(groupBlocks, allocBlockId, parsed.styles),
            coverOrigXml,
          ),
        );
        continue;
      }
      const tocOrigXml = groupBlocks.map((b) => b.originalXml ?? "").join("");
      const syntheticBlock: Block = {
        ...block,
        originalXml: tocOrigXml,
      };
      const decodedSdtGroup = tryDecodeSdtSpecialBlock(syntheticBlock, allocBlockId, parsed.styles);
      if (decodedSdtGroup?.type === "tocBlock" && decodedSdtGroup.attrs?.entriesJson === "[]") {
        // WPS/第三方生成的 TOC 条目使用不透明样式 id（如 "9"/"10"），无法靠 TOCn 识别：
        // 回退到分组内「TOC entry」透传块的文本，并以同名标题块推断层级。
        const headingLevelByText = new Map<string, number>();
        for (const b of parsed.blocks) {
          if (b.type !== "heading" || typeof b.level !== "number") continue;
          const t = (b.runs ?? []).map((r) => r.text ?? "").join("").trim();
          if (t && !headingLevelByText.has(t)) headingLevelByText.set(t, b.level);
        }
        const fallbackEntries: Array<{ text: string; level: number; page?: string }> = [];
        for (const gb of groupBlocks) {
          if (gb.label !== "TOC entry") continue;
          const parts = (gb.previewText ?? "").split("\t");
          const text = (parts[0] ?? "").trim();
          if (!text) continue;
          const last = parts.length > 1 ? parts[parts.length - 1].trim() : "";
          fallbackEntries.push({
            text,
            level: Math.max(1, Math.min(9, headingLevelByText.get(text) ?? 1)),
            ...(/^\d+$/.test(last) ? { page: last } : {}),
          });
        }
        if (fallbackEntries.length) decodedSdtGroup.attrs = { ...decodedSdtGroup.attrs, entriesJson: JSON.stringify(fallbackEntries) };
      }
      if (decodedSdtGroup) {
        blockIdx = cursor - 1;
        topContent.push(attachNativeSnapshot(decodedSdtGroup, tocOrigXml));
        continue;
      }
    }

    if (block.type === "listItem" && block.list) {
      const kind = block.list.kind === "ordered" ? "ordered" : "bullet";
      const level = Math.max(0, Math.min(8, block.list.ilvl ?? 0));
      const listType = kind === "ordered" ? "orderedList" : "bulletList";

      while (
        listStack.length > 0
        && (listStack[listStack.length - 1].level > level
          || (listStack[listStack.length - 1].level === level
            && listStack[listStack.length - 1].kind !== kind))
      ) {
        listStack.pop();
      }

      if (listStack.length === 0 || listStack[listStack.length - 1].level < level) {
        const numFmt = parsed.numbering?.get(block.list.numId)?.levels?.[level]?.numFmt;
        const orderedType =
          listType === "orderedList"
            ? (numFmt === "lowerLetter"
                ? "a"
                : numFmt === "upperLetter"
                  ? "A"
                  : numFmt === "lowerRoman"
                    ? "i"
                    : numFmt === "upperRoman"
                      ? "I"
                      : null)
            : null;
        const listNode: JSONContent = {
          type: listType,
          attrs: {
            blockId: allocBlockId(),
            ...(orderedType ? { type: orderedType } : {}),
          },
          content: [],
        };
        const parent = listStack[listStack.length - 1];
        if (parent?.lastItem) {
          parent.lastItem.content = parent.lastItem.content ?? [];
          parent.lastItem.content.push(listNode);
        } else {
          topContent.push(listNode);
        }
        listStack.push({ kind, level, listNode, lastItem: null });
      }

      const inline = runsToPmInline(block.runs, false, parsed.styles);
      const paraAttrs = buildParaAttrs(block.format, {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex,
        styleId: block.styleId,
        rawPPr: block.rawPPr,
        originalXml: block.originalXml,
        numId: block.list.numId,
        ilvl: level,
      });
      const itemNode: JSONContent = {
        type: "listItem",
        attrs: {
          blockId: allocBlockId(),
          ooxmlNumId: block.list.numId,
          ooxmlIlvl: level,
        },
        content: [
          inline.length
            ? { type: "paragraph", attrs: paraAttrs, content: inline }
            : { type: "paragraph", attrs: paraAttrs },
        ],
      };
      const frame = listStack[listStack.length - 1];
      frame.listNode.content = frame.listNode.content ?? [];
      frame.listNode.content.push(itemNode);
      frame.lastItem = itemNode;
      continue;
    }

    flushLists();

    if (block.type === "heading") {
      const level = Math.max(1, Math.min(6, block.level ?? 1));
      const inline = runsToPmInline(block.runs, false, parsed.styles);
      const attrs = buildParaAttrs(block.format, {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex,
        styleId: block.styleId,
        styleDisplay: block.styleId ? parsed.styles?.get(block.styleId)?.display : undefined,
        rawPPr: block.rawPPr,
        originalXml: block.originalXml,
      });
      attrs.level = level;
      const bookmarks = [...(block.bookmarks ?? []), ...(block.hiddenBookmarks ?? [])];
      if (bookmarks.length) attrs.tocBookmarks = bookmarks;
      topContent.push(inline.length ? { type: "heading", attrs, content: inline } : { type: "heading", attrs });
      continue;
    }

    if (block.type === "paragraph") {
      // 1) 独立分页符 / 水平分隔线空段落还原为 horizontalRule
      const hasVisibleRun = (block.runs ?? []).some(
        (r) => Boolean((r.text ?? "").trim() || r.math?.omml || r.image?.dataUrl || r.noteRef),
      );
      if (!hasVisibleRun && block.originalXml) {
        if (/<w:br\b[^>]*w:type="page"/i.test(block.originalXml)) {
          topContent.push({
            type: "horizontalRule",
            attrs: {
              blockId: allocBlockId(),
              docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
              dataPageBreak: "1",
            },
          });
          continue;
        }
        if (/<w:pBdr>[\s\S]*?<w:bottom\b/.test(block.originalXml) && !/<w:shd\b/.test(block.originalXml)) {
          const bLine = block.format?.borderLines?.b;
          const bottomTag = /<w:bottom\b[^>]*>/i.exec(block.originalXml)?.[0] ?? "";
          const rawVal = /w:val="([^"]+)"/i.exec(bottomTag)?.[1]?.toLowerCase() ?? "single";
          const rawSz = Number(/w:sz="(\d+)"/i.exec(bottomTag)?.[1] ?? "");
          const rawColor = /w:color="([0-9a-fA-F]{6})"/i.exec(bottomTag)?.[1];
          const szPt = bLine?.szPt ?? (Number.isFinite(rawSz) && rawSz > 0 ? rawSz / 8 : 0.75);
          const colorHex = normalizeHex(bLine?.color ?? rawColor) ?? "#595959";
          const cssStyle = rawVal === "double"
            ? "double"
            : rawVal.includes("dash")
              ? "dashed"
              : rawVal.includes("dot")
                ? "dotted"
                : "solid";
          topContent.push({
            type: "horizontalRule",
            attrs: {
              blockId: allocBlockId(),
              docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
              borderBottom: `${szPt}pt ${cssStyle} ${colorHex}`,
            },
          });
          continue;
        }
      }

      // 2) 连续带左粗框+底纹的提示框段落聚合还原为 callout 容器（显式 CodeBlock 样式优先归入代码块）
      const isExplicitCodeStyle = styleMatches(/^(code|codeblock|sourcecode|verbatim|preformatted)$/i, block.styleId);
      const calloutStyle = isExplicitCodeStyle ? null : detectCalloutStyle(block);
      if (calloutStyle) {
        const calloutParas: JSONContent[] = [];
        let cursor = blockIdx;
        while (cursor < parsed.blocks.length) {
          const cand = parsed.blocks[cursor];
          const candStyle = detectCalloutStyle(cand);
          if (!candStyle || candStyle.borderColor !== calloutStyle.borderColor || candStyle.bgColor !== calloutStyle.bgColor) {
            break;
          }
          const cInline = runsToPmInline(cand.runs, false, parsed.styles);
          // 外框四边 w:pBdr 已由 callout 容器承接，子段落不再重复透传 borders（避免内部多出一条底线）
          const innerFmt = cand.format ? { ...cand.format, borders: undefined } : undefined;
          const cAttrs = buildParaAttrs(innerFmt, {
            blockId: allocBlockId(),
            docxIndex: cand.docxIndex,
          });
          calloutParas.push(cInline.length ? { type: "paragraph", attrs: cAttrs, content: cInline } : { type: "paragraph", attrs: cAttrs });
          cursor += 1;
        }
        const calloutOrigXml = parsed.blocks.slice(blockIdx, cursor).map((b) => b.originalXml ?? "").join("");
        blockIdx = cursor - 1;
        topContent.push(
          attachNativeSnapshot(
            {
              type: "callout",
              attrs: {
                blockId: allocBlockId(),
                borderColor: calloutStyle.borderColor,
                bgColor: calloutStyle.bgColor,
              },
              content: calloutParas,
            },
            calloutOrigXml,
          ),
        );
        continue;
      }

      // 3) Quote / Blockquote 样式段落还原为 blockquote 容器（P2-6）
      const isQuoteBlock = (b: Block | undefined): boolean =>
        Boolean(b && b.type === "paragraph" && styleMatches(/^(quote|intensequote|blocktext|blockquote)$/i, b.styleId));
      if (isQuoteBlock(block)) {
        const quoteParas: JSONContent[] = [];
        let cursor = blockIdx;
        while (cursor < parsed.blocks.length && isQuoteBlock(parsed.blocks[cursor])) {
          const cand = parsed.blocks[cursor];
          const qInline = runsToPmInline(cand.runs, false, parsed.styles);
          const qAttrs = buildParaAttrs(cand.format, {
            blockId: allocBlockId(),
            docxIndex: cand.docxIndex,
            styleId: cand.styleId,
            rawPPr: cand.rawPPr,
            originalXml: cand.originalXml,
          });
          quoteParas.push(qInline.length ? { type: "paragraph", attrs: qAttrs, content: qInline } : { type: "paragraph", attrs: qAttrs });
          cursor += 1;
        }
        blockIdx = cursor - 1;
        topContent.push({
          type: "blockquote",
          attrs: {
            blockId: allocBlockId(),
            ...(block.styleId ? { ooxmlStyleId: block.styleId } : {}),
          },
          content: quoteParas,
        });
        continue;
      }

      // 4) CodeBlock / VerbatimChar 整段代码还原为 codeBlock 节点（P2-7）
      const isCodeBlockPara = (b: Block | undefined): boolean => {
        if (!b || b.type !== "paragraph") return false;
        if (styleMatches(/^(code|codeblock|sourcecode|verbatim|preformatted)$/i, b.styleId)) return true;
        const nonEmptyRuns = (b.runs ?? []).filter((r) => Boolean((r.text ?? "").trim()));
        if (!nonEmptyRuns.length) return false;
        const rStyleMatch = b.originalXml ? /<w:rStyle\s+w:val="([^"]+)"/i.exec(b.originalXml)?.[1] : undefined;
        if (rStyleMatch && styleMatches(/^(?:VerbatimChar|SourceCode|CodeChar)$/i, rStyleMatch)) {
          // 仅当整段所有非空 run 均为等宽代码字体时才识别为代码块，避免把行内代码段落误升为代码块
          return nonEmptyRuns.every((r) => Boolean(r.font && /^(consolas|menlo|monaco|courier|fira code|jetbrains mono|sf mono|monospace)/i.test(r.font)));
        }
        return false;
      };
      if (isCodeBlockPara(block)) {
        const codeLines: string[] = [];
        const firstDocxIndex = block.docxIndex;
        let cursor = blockIdx;
        while (cursor < parsed.blocks.length && isCodeBlockPara(parsed.blocks[cursor])) {
          const cand = parsed.blocks[cursor];
          const lineText = (cand.runs ?? []).map((r) => r.text ?? "").join("");
          codeLines.push(lineText);
          cursor += 1;
        }
        blockIdx = cursor - 1;
        const fullCode = codeLines.join("\n");
        topContent.push({
          type: "codeBlock",
          attrs: {
            blockId: allocBlockId(),
            ...(firstDocxIndex !== null ? { docxIndex: String(firstDocxIndex) } : {}),
            ...(block.styleId ? { ooxmlStyleId: block.styleId } : {}),
          },
          ...(fullCode ? { content: [{ type: "text", text: fullCode }] } : {}),
        });
        continue;
      }

      const isBlockMathPara = Boolean(block.originalXml?.includes("<m:oMathPara"))
        && (block.runs ?? []).filter((r) => !r.del).every((r) => Boolean(r.math?.omml) || !(r.text ?? "").trim());
      const inline = runsToPmInline(block.runs, isBlockMathPara, parsed.styles);
      const attrs = buildParaAttrs(block.format, {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex,
        styleId: block.styleId,
        styleDisplay: block.styleId ? parsed.styles?.get(block.styleId)?.display : undefined,
        rawPPr: block.rawPPr,
        originalXml: block.originalXml,
      });
      topContent.push(inline.length ? { type: "paragraph", attrs, content: inline } : { type: "paragraph", attrs });
      continue;
    }

    if (block.type === "table" && block.table) {
      tableCount += 1;
      topContent.push(tableBlockToPmNode(block, block.table, allocBlockId, allocTableId, parsed.styles));
      continue;
    }

    if (block.type === "image") {
      const src = options?.resolveImageSrc ? options.resolveImageSrc(block) : (block.imageDataUrl ?? null);
      if (src) {
        const imgAttrs: Record<string, unknown> = { src };
        const docPrDescr = extractDocPrDescr(block.originalXml);
        if (docPrDescr) {
          imgAttrs.alt = docPrDescr;
          const restoredFnPlotSpec = decodeFnPlotSpecFromAlt(docPrDescr);
          if (restoredFnPlotSpec) imgAttrs.fnPlotSpec = restoredFnPlotSpec;
          const restoredVisual = decodeVisualAssetMetaFromAlt(docPrDescr);
          if (restoredVisual) {
            imgAttrs.visualKind = restoredVisual.kind;
            imgAttrs.visualSpec = restoredVisual.spec;
          }
        } else if (block.label) {
          imgAttrs.alt = block.label;
        }
        if (block.imageWidthPx) imgAttrs.width = String(Math.round(block.imageWidthPx));
        if (block.imageHeightPx) imgAttrs.height = String(Math.round(block.imageHeightPx));
        if (block.imageCrop) {
          imgAttrs.cropTop = clampCropFractionToPct(block.imageCrop.t);
          imgAttrs.cropRight = clampCropFractionToPct(block.imageCrop.r);
          imgAttrs.cropBottom = clampCropFractionToPct(block.imageCrop.b);
          imgAttrs.cropLeft = clampCropFractionToPct(block.imageCrop.l);
        }
        if (block.imageWrap) imgAttrs.ooxmlWrap = block.imageWrap;
        if (block.originalXml) {
          imgAttrs.ooxmlOriginalXml = block.originalXml;
          applyImageStyleFromXml(block.originalXml, imgAttrs);
        }

        const paraAttrs: Record<string, unknown> = { blockId: allocBlockId() };
        if (block.docxIndex !== null) paraAttrs.docxIndex = String(block.docxIndex);
        if (block.imageAlign && block.imageAlign !== "left") paraAttrs.textAlign = block.imageAlign;
        topContent.push({
          type: "paragraph",
          attrs: paraAttrs,
          content: [{ type: "image", attrs: imgAttrs }],
        });
        continue;
      }
    }

    // passthrough 复杂对象原生解码还原（独立块级公式 / 柱状图 / 形状 / 可编辑文本框 / 封面页 / 目录块），未识别的再只读透传
    if (block.formulaDisplay) {
      const latex = (
        block.formulaDisplay.latex
        ?? (block.formulaDisplay.omml ? ommlToLatex(block.formulaDisplay.omml) : null)
        ?? block.formulaDisplay.tokens.join("")
        ?? ""
      ).trim();
      if (latex) {
        const eqAttrs = buildParaAttrs(block.format, {
          blockId: allocBlockId(),
          docxIndex: block.docxIndex,
          styleId: block.styleId,
          rawPPr: block.rawPPr,
          originalXml: block.originalXml,
        });
        if (!eqAttrs.textAlign) eqAttrs.textAlign = "center";
        topContent.push({
          type: "paragraph",
          attrs: eqAttrs,
          content: [{ type: "math", attrs: { latex, display: "block" } }],
        });
        continue;
      }
    }
    const decodedChart = tryDecodeColumnChartBlock(block, allocBlockId);
    if (decodedChart) {
      topContent.push(decodedChart);
      continue;
    }
    const decodedShape = tryDecodeShapeBlock(block, allocBlockId);
    if (decodedShape) {
      topContent.push(attachNativeSnapshot(decodedShape, block.originalXml));
      continue;
    }
    const decodedTextBox = tryDecodeTextBoxBlock(block, allocBlockId);
    if (decodedTextBox) {
      topContent.push(decodedTextBox);
      continue;
    }
    const decodedSdt = tryDecodeSdtSpecialBlock(block, allocBlockId, parsed.styles);
    if (decodedSdt) {
      topContent.push(attachNativeSnapshot(decodedSdt, block.originalXml));
      continue;
    }

    // 其余未知复杂对象 → 受保护块原位透传，绝不丢弃
    protectedCount += 1;
    topContent.push({
      type: "protectedDocxObject",
      attrs: {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
        docxProtected: "1",
        docxProtectedKind: block.label ?? "object",
        fallback: block.previewText ?? block.label ?? "受保护对象",
        ...(block.chartDisplay ? { chartJson: JSON.stringify(block.chartDisplay) } : {}),
      },
    });
  }

  if (!topContent.length) {
    topContent.push({ type: "paragraph", attrs: { blockId: allocBlockId() } });
  }

  // DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01（BR-DOC-DATA-002 / BR-ED-DATA-001）：
  // 统一把临时序号替换为跨会话持久化 blockId：
  // - 段落/标题（<w:p>）优先继承 w14:paraId（b_p_<HEX8>）；
  // - 非段落顶级块优先继承 customXml/binder-anchors.xml（docxIndex+kind → kind+fingerprint 回退）；
  // - 表格单元格及单元格段落派生自稳定 tableBlockId，确保重开后全树 100% 稳定。
  const blockByDocxIndex = new Map<number, Block>();
  for (const b of parsed.blocks) {
    if (b.docxIndex !== null && !blockByDocxIndex.has(b.docxIndex)) {
      blockByDocxIndex.set(b.docxIndex, b);
    }
  }
  const usedBlockIds = new Set<string>();
  const usedTableIds = new Set<string>();
  const usedImageIds = new Set<string>();
  const anchorResolver = createAnchorResolver(parsed.binderAnchors ?? []);

  const assignImageIdsRecursive = (node: JSONContent, ownerDocxIdx: number | null): void => {
    if (node.type === "image") {
      const existingId = typeof node.attrs?.binderImageId === "string" && node.attrs.binderImageId.trim()
        ? node.attrs.binderImageId.trim()
        : null;
      const fp = computeImageAnchorFingerprint(node.attrs as Record<string, unknown> | undefined);
      const matched = existingId ?? anchorResolver.match(ownerDocxIdx, "image", fp);
      const imageId = allocateUniqueImageId(matched, usedImageIds);
      node.attrs = { ...(node.attrs ?? {}), binderImageId: imageId };
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        assignImageIdsRecursive(child, ownerDocxIdx);
      }
    }
  };

  const extractPmPlainText = (node: JSONContent): string => {
    if (typeof node.text === "string") return node.text;
    if (!Array.isArray(node.content)) return "";
    return node.content.map(extractPmPlainText).join("");
  };

  const parseDocxIndexAttr = (node: JSONContent): number | null => {
    const raw = node.attrs?.docxIndex;
    if (raw === null || raw === undefined || raw === "") return null;
    const n = Number.parseInt(String(raw), 10);
    return Number.isFinite(n) ? n : null;
  };

  const assignListIds = (listNode: JSONContent): string | null => {
    let firstItemParaId: string | null = null;
    for (const item of listNode.content ?? []) {
      if (item.type !== "listItem" && item.type !== "taskItem") continue;
      let itemParaId: string | null = null;
      for (const child of item.content ?? []) {
        if (child.type === "paragraph" || child.type === "heading") {
          const idx = parseDocxIndexAttr(child);
          const srcBlock = idx !== null ? blockByDocxIndex.get(idx) : undefined;
          const preferred = srcBlock?.persistedBlockId ?? extractParaBlockIdFromXml(srcBlock?.originalXml);
          const id = allocateUniqueParaBlockId(preferred, usedBlockIds);
          child.attrs = { ...(child.attrs ?? {}), blockId: id };
          assignImageIdsRecursive(child, idx);
          if (!itemParaId) itemParaId = id;
        } else if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
          assignListIds(child);
        }
      }
      const liPreferred = itemParaId ? `${itemParaId}_li` : null;
      const liId = allocateUniqueNonParaBlockId(liPreferred, usedBlockIds);
      item.attrs = { ...(item.attrs ?? {}), blockId: liId };
      if (!firstItemParaId && itemParaId) firstItemParaId = itemParaId;
    }
    const listPreferred = firstItemParaId ? `${firstItemParaId}_list` : null;
    const listId = allocateUniqueNonParaBlockId(listPreferred, usedBlockIds);
    listNode.attrs = { ...(listNode.attrs ?? {}), blockId: listId };
    return firstItemParaId;
  };

  for (const node of topContent) {
    const type = node.type ?? "paragraph";
    const docxIdx = parseDocxIndexAttr(node);
    if (type === "paragraph" || type === "heading") {
      const srcBlock = docxIdx !== null ? blockByDocxIndex.get(docxIdx) : undefined;
      const preferred = srcBlock?.persistedBlockId ?? extractParaBlockIdFromXml(srcBlock?.originalXml);
      const id = allocateUniqueParaBlockId(preferred, usedBlockIds);
      node.attrs = { ...(node.attrs ?? {}), blockId: id };
      assignImageIdsRecursive(node, docxIdx);
    } else if (type === "bulletList" || type === "orderedList" || type === "taskList") {
      assignListIds(node);
    } else {
      const fp = computeBlockAnchorFingerprint(type, extractPmPlainText(node));
      const matchedEntry = anchorResolver.matchEntry(docxIdx, type, fp);
      const id = allocateUniqueNonParaBlockId(matchedEntry?.blockId ?? null, usedBlockIds);
      node.attrs = { ...(node.attrs ?? {}), blockId: id };
      if (type === "table") {
        // W-4 边界声明（历史 DOCX 稳定锚点契约）：
        // 从磁盘 .docx 导入的既有表格必须沿用 customXml/binder-anchors.xml 既有双字段契约
        // （blockId = b_x_<HEX8>、tableId = b_tbl_<HEX8>，同源 8 位 HEX 后缀），以保证跨会话保存/重开锚点 100% 稳定；
        // UDE 运行时通过 block.insert(table) 新建的表格则由 allocateUnifiedTableIds 统一为 blockId === tableId === b_tbl_<HEX8>，
        // 且 spanOps.findBlockById / projector 对导入态与新建态均双向透明寻址。
        const assignTableIdsRecursive = (
          tblNode: JSONContent,
          tblBlockId: string,
          preferredTblId: string | null,
        ) => {
          const tableId = allocateUniqueTableId(preferredTblId, usedTableIds);
          tblNode.attrs = { ...(tblNode.attrs ?? {}), blockId: tblBlockId, tableId };
          const rows = Array.isArray(tblNode.content) ? tblNode.content : [];
          rows.forEach((row, rIdx) => {
            const cells = Array.isArray(row.content) ? row.content : [];
            cells.forEach((cell, cIdx) => {
              const cellId = allocateUniqueNonParaBlockId(`${tblBlockId}_c_${rIdx}_${cIdx}`, usedBlockIds);
              cell.attrs = { ...(cell.attrs ?? {}), blockId: cellId };
              const children = Array.isArray(cell.content) ? cell.content : [];
              children.forEach((child, pIdx) => {
                if (child.type === "table") {
                  const nestedId = allocateUniqueNonParaBlockId(`${tblBlockId}_nt_${rIdx}_${cIdx}_${pIdx}`, usedBlockIds);
                  assignTableIdsRecursive(child, nestedId, `b_tbl_${nestedId}`);
                } else if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
                  const assignCellListIds = (lst: JSONContent, prefix: string) => {
                    const lstId = allocateUniqueNonParaBlockId(prefix, usedBlockIds);
                    lst.attrs = { ...(lst.attrs ?? {}), blockId: lstId };
                    (lst.content ?? []).forEach((li, liIdx) => {
                      const liId = allocateUniqueNonParaBlockId(`${prefix}_li_${liIdx}`, usedBlockIds);
                      li.attrs = { ...(li.attrs ?? {}), blockId: liId };
                      (li.content ?? []).forEach((inner, inIdx) => {
                        if (inner.type === "bulletList" || inner.type === "orderedList" || inner.type === "taskList") {
                          assignCellListIds(inner, `${prefix}_li_${liIdx}_sub_${inIdx}`);
                        } else {
                          const pId = allocateUniqueParaBlockId(`${prefix}_p_${liIdx}_${inIdx}`, usedBlockIds);
                          inner.attrs = { ...(inner.attrs ?? {}), blockId: pId };
                          assignImageIdsRecursive(inner, docxIdx);
                        }
                      });
                    });
                  };
                  assignCellListIds(child, `${tblBlockId}_l_${rIdx}_${cIdx}_${pIdx}`);
                } else {
                  const pId = allocateUniqueParaBlockId(`${tblBlockId}_p_${rIdx}_${cIdx}_${pIdx}`, usedBlockIds);
                  child.attrs = { ...(child.attrs ?? {}), blockId: pId };
                  assignImageIdsRecursive(child, docxIdx);
                }
              });
            });
          });
        };
        const preferredTableId =
          matchedEntry?.tableId
          ?? (id.startsWith("b_x_") ? `b_tbl_${id.slice(4)}` : null);
        assignTableIdsRecursive(node, id, preferredTableId);
        // 表格全树稳定快照：未触碰的原表格写回时 100% 字节级透传（保护 SDT / gridBefore / bidiVisual / hMerge / 嵌套表 / OMML 等）
        if (typeof node.attrs?.ooxmlOriginalXml === "string" && node.attrs.ooxmlOriginalXml) {
          node.attrs = {
            ...(node.attrs ?? {}),
            ooxmlNativeSnapshot: computeBlockNodeFingerprint(node),
          };
        }
      } else if (type === "callout" || type === "blockquote") {
        const inner = Array.isArray(node.content) ? node.content : [];
        inner.forEach((child, cIdx) => {
          if (child.type === "paragraph" || child.type === "heading") {
            const cId = allocateUniqueParaBlockId(`${id}_p_${cIdx}`, usedBlockIds);
            child.attrs = { ...(child.attrs ?? {}), blockId: cId };
          }
          assignImageIdsRecursive(child, docxIdx);
        });
      } else {
        assignImageIdsRecursive(node, docxIdx);
      }
    }
  }

  // 节边界标注（layoutSection / layoutSectionEnd）：
  // 按 parsed.blocks 中真实的 <w:sectPr> 位置计算节区间，避免 parseDocx 展开 <w:sdt>
  // 导致 docxIndex 相对 Rust 顶层子元素序号偏移，进而引发分页器 DOC_LAYOUT_BOUNDARY_CONFLICT。
  const sectionRanges: Array<{ id: string; startIndex: number; endIndex: number | null }> = [];
  {
    let first = 0;
    for (const b of parsed.blocks) {
      const xml = b.originalXml ?? "";
      if (b.docxIndex == null || !xml.includes("<w:sectPr")) continue;
      const isTrailingSectPr =
        b.type === "passthrough" && (b.label === "Section properties" || /^\s*<w:sectPr\b/.test(xml));
      sectionRanges.push({
        id: `section-${sectionRanges.length}`,
        startIndex: first,
        endIndex: isTrailingSectPr ? null : b.docxIndex,
      });
      first = b.docxIndex + 1;
    }
    if (sectionRanges.length > 0 && sectionRanges[sectionRanges.length - 1].endIndex !== null) {
      sectionRanges.push({
        id: `section-${sectionRanges.length}`,
        startIndex: first,
        endIndex: null,
      });
    }
  }
  if (sectionRanges.length >= 2) {
    const findSectionIndex = (docxIdx: number | null, fallbackIdx: number): number => {
      if (docxIdx === null) return fallbackIdx;
      const found = sectionRanges.findIndex(
        (s) => docxIdx >= s.startIndex && docxIdx <= (s.endIndex ?? Number.MAX_SAFE_INTEGER),
      );
      return found >= 0 ? found : fallbackIdx;
    };
    const firstListItemDocxIdx = (item: JSONContent): number | null => {
      for (const child of item.content ?? []) {
        const idx = parseDocxIndexAttr(child);
        if (idx !== null) return idx;
      }
      return null;
    };
    const lastNodeBySection = new Map<number, JSONContent>();
    let curSecIdx = 0;
    for (const node of topContent) {
      if (node.type === "bulletList" || node.type === "orderedList") {
        for (const item of node.content ?? []) {
          if (item.type !== "listItem") continue;
          curSecIdx = findSectionIndex(firstListItemDocxIdx(item), curSecIdx);
          item.attrs = { ...(item.attrs ?? {}), layoutSection: sectionRanges[curSecIdx].id };
          lastNodeBySection.set(curSecIdx, item);
        }
        continue;
      }
      curSecIdx = findSectionIndex(parseDocxIndexAttr(node), curSecIdx);
      node.attrs = { ...(node.attrs ?? {}), layoutSection: sectionRanges[curSecIdx].id };
      lastNodeBySection.set(curSecIdx, node);
    }
    for (let sIdx = 0; sIdx < sectionRanges.length - 1; sIdx += 1) {
      const endNode = lastNodeBySection.get(sIdx);
      if (endNode) {
        endNode.attrs = { ...(endNode.attrs ?? {}), layoutSectionEnd: "1" };
      }
    }
  }

  return {
    doc: { type: "doc", content: topContent },
    blockCount: usedBlockIds.size || blockSeq,
    tableCount,
    protectedCount,
  };
}
