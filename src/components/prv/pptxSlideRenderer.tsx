import React from "react";
import type {
  ArrowEnd,
  Fill,
  GroupElement,
  Paragraph,
  PassthroughElement,
  PictureElement,
  Slide,
  SlideElement,
  SlideSize,
  Stroke,
  TableElement,
  TextBody,
  TextElement,
  TextRun,
} from "./pptx-parser/types";
import { buildPresetShapePath } from "./pptxPresetShapes";
import { PptxChartView } from "./pptxChartRenderer";
import {
  buildElementEffectFilter,
  buildTextShadowCss,
  computeInnerShadowFilterSpec,
  computeRadialGradientAttrs,
  resolvePatternTileSpec,
} from "./pptx-renderer/svgFills";
import { expandFontAliases } from "./pptx-renderer/fontAliases";

/** 96 DPI 下 1 px = 9525 EMU，1 pt = 12700 EMU */
const EMU_PER_PX = 9525;
const PT_TO_PX = 96 / 72;

/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-052
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=EmuValueOrUndefined | out=PixelsValue | does_not=own_decision
 */
export function emuToPx(emu: number | undefined): number {
  if (!emu || !Number.isFinite(emu)) return 0;
  return emu / EMU_PER_PX;
}

function cssBackgroundFromFill(
  fill: Fill | undefined,
  mediaUrls: Record<string, string>,
): React.CSSProperties {
  if (!fill || fill.type === "none") return {};
  if (fill.type === "solid") {
    return { backgroundColor: fill.color };
  }
  if (fill.type === "gradient") {
    const stops = fill.stops
      .map((s) => `${s.color} ${Math.round(s.pos * 100)}%`)
      .join(", ");
    if (fill.path === "circle" || fill.path === "rect" || fill.path === "shape") {
      return { backgroundImage: `radial-gradient(circle, ${stops})` };
    }
    const cssAngle = ((fill.angle ?? 0) + 90) % 360;
    return { backgroundImage: `linear-gradient(${cssAngle}deg, ${stops})` };
  }
  if (fill.type === "image") {
    const url = mediaUrls[fill.mediaRef];
    if (!url) return {};
    return {
      backgroundImage: `url("${url}")`,
      backgroundSize: fill.mode === "tile" ? "auto" : "cover",
      backgroundPosition: "center",
      backgroundRepeat: fill.mode === "tile" ? "repeat" : "no-repeat",
      ...(fill.alpha != null && fill.alpha < 1 ? { opacity: fill.alpha } : {}),
    };
  }
  if (fill.type === "pattern") {
    return { backgroundColor: fill.fg || fill.bg };
  }
  return {};
}

function formatAutoNumber(numType: string | undefined, n: number): string {
  switch (numType) {
    case "alphaLcPeriod":
      return `${String.fromCharCode(96 + ((n - 1) % 26) + 1)}.`;
    case "alphaUcPeriod":
      return `${String.fromCharCode(64 + ((n - 1) % 26) + 1)}.`;
    case "alphaLcParenR":
      return `${String.fromCharCode(96 + ((n - 1) % 26) + 1)})`;
    case "romanLcPeriod": {
      const romans = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
      return `${romans[(n - 1) % romans.length] ?? n}.`;
    }
    case "romanUcPeriod": {
      const romans = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
      return `${romans[(n - 1) % romans.length] ?? n}.`;
    }
    case "arabicParenR":
      return `${n})`;
    case "arabicPlain":
      return `${n}`;
    default:
      return `${n}.`;
  }
}

function strokeDashArray(dash: string | undefined, strokeW: number): string | undefined {
  const w = Math.max(1, strokeW);
  switch (dash) {
    case "dot":
    case "sysDot":
      return `${w} ${w * 2}`;
    case "dash":
    case "sysDash":
      return `${w * 3} ${w * 2}`;
    case "lgDash":
      return `${w * 6} ${w * 2.5}`;
    case "dashDot":
    case "sysDashDot":
      return `${w * 3} ${w * 1.5} ${w} ${w * 1.5}`;
    case "lgDashDot":
      return `${w * 6} ${w * 2} ${w} ${w * 2}`;
    case "lgDashDotDot":
    case "sysDashDotDot":
      return `${w * 5} ${w * 1.5} ${w} ${w * 1.5} ${w} ${w * 1.5}`;
    default:
      return undefined;
  }
}

// ── 图案填充（<a:pattFill prst="…">）─────────────────────────────────

/** 扩展后的 SVG 图案瓦片类型（覆盖 OOXML ST_PresetPatternVal 的 24+ 预设）。 */
type PatternTileKind =
  | "dots"
  | "horz"
  | "vert"
  | "dnDiag"
  | "upDiag"
  | "grid"
  | "check"
  | "cross"
  | "diagCross"
  | "brick"
  | "confetti"
  | "plaid"
  | "wave"
  | "zigzag"
  | "trellis"
  | "diamond"
  | "sphere";

interface PatternTileSpec {
  size: number;
  bg: string;
  fg: string;
  kind: PatternTileKind;
  strokeWidth: number;
  dash?: boolean;
}

/**
 * OOXML `a:pattFill@prst` → SVG 瓦片类型（键一律小写，匹配时统一 `toLowerCase()`）。
 * 覆盖 ST_PresetPatternVal 的常用取值 54 个；未登记的 prst 走 `resolvePatternTileSpec` 旧启发式兜底。
 */
const PATTERN_PRESET_TILES: Record<string, PatternTileKind> = {
  pct5: "dots",
  pct10: "dots",
  pct20: "dots",
  pct25: "dots",
  pct30: "dots",
  pct40: "dots",
  pct50: "dots",
  pct60: "dots",
  pct70: "dots",
  pct75: "dots",
  pct80: "dots",
  pct90: "dots",
  horz: "horz",
  lthorz: "horz",
  dkhorz: "horz",
  narhorz: "horz",
  dashhorz: "horz",
  vert: "vert",
  ltvert: "vert",
  dkvert: "vert",
  narvert: "vert",
  dashvert: "vert",
  dndiag: "dnDiag",
  ltdndiag: "dnDiag",
  dkdndiag: "dnDiag",
  wddndiag: "dnDiag",
  dashdndiag: "dnDiag",
  updiag: "upDiag",
  ltupdiag: "upDiag",
  dkupdiag: "upDiag",
  wdupdiag: "upDiag",
  dashupdiag: "upDiag",
  smgrid: "grid",
  lggrid: "grid",
  dotgrid: "grid",
  smcheck: "check",
  lgcheck: "check",
  cross: "cross",
  diagcross: "diagCross",
  horzbrick: "brick",
  diagbrick: "brick",
  shingle: "brick",
  smconfetti: "confetti",
  lgconfetti: "confetti",
  plaid: "plaid",
  wave: "wave",
  zigzag: "zigzag",
  trellis: "trellis",
  weave: "trellis",
  soliddmnd: "diamond",
  opendmnd: "diamond",
  dotdmnd: "diamond",
  sphere: "sphere",
  divot: "dots",
};

/** 已映射的 OOXML 图案预设数量（治理/回归断言用）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-053
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=NoInput | out=PatternPresetCount | does_not=own_decision
 */
export function patternPresetCount(): number {
  return Object.keys(PATTERN_PRESET_TILES).length;
}

/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-054
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=PatternPresetAndColors | out=PatternTileSpec | does_not=own_decision
 */
export function resolvePatternSpec(preset: string, fg: string, bg: string): PatternTileSpec {
  const key = (preset || "").toLowerCase();
  const kind = PATTERN_PRESET_TILES[key];
  if (!kind) {
    // 未登记预设沿用旧版解析器的启发式（按子串归类为点/线/格）
    const legacy = resolvePatternTileSpec({ type: "pattern", fg, bg, preset });
    return {
      size: legacy.size,
      bg: legacy.bg,
      fg: legacy.fg,
      kind: legacy.kind,
      strokeWidth: legacy.strokeWidth,
    };
  }
  const pct = /^pct(\d+)$/.exec(key);
  if (pct) {
    const density = Number(pct[1]);
    return {
      size: density >= 50 ? 8 : 6,
      bg,
      fg,
      kind: "dots",
      strokeWidth: density >= 50 ? 2.6 : 1.5,
    };
  }
  const dash = key.startsWith("dash");
  const light = key.startsWith("lt");
  const dark = key.startsWith("dk");
  const narrow = key.startsWith("nar");
  const wide = key.startsWith("wd");
  const strokeWidth = dark ? 3 : light ? 1 : kind === "dots" ? 1.4 : 1.6;
  let size = wide ? 14 : narrow ? 6 : kind === "grid" || kind === "check" ? 10 : 9;
  if (key === "smgrid" || key === "smcheck") size = 6;
  if (key === "lggrid" || key === "lgcheck") size = 14;
  if (kind === "sphere") size = 14;
  if (kind === "confetti") size = 11;
  if (kind === "brick") size = 12;
  return { size, bg, fg, kind, strokeWidth, dash };
}

function patternTileContent(tile: PatternTileSpec, s: number): React.ReactNode {
  const sw = Math.max(0.4, tile.strokeWidth);
  const stroke = { stroke: tile.fg, strokeWidth: sw } as const;
  const dash = tile.dash ? `${sw * 2} ${sw * 1.6}` : undefined;
  const s2 = s / 2;
  switch (tile.kind) {
    case "dots":
      return <circle cx={s2} cy={s2} r={Math.max(0.8, sw / 2)} fill={tile.fg} />;
    case "horz":
      return <line x1={0} y1={s2} x2={s} y2={s2} {...stroke} strokeDasharray={dash} />;
    case "vert":
      return <line x1={s2} y1={0} x2={s2} y2={s} {...stroke} strokeDasharray={dash} />;
    case "dnDiag":
      return <line x1={0} y1={0} x2={s} y2={s} {...stroke} strokeDasharray={dash} />;
    case "upDiag":
      return <line x1={0} y1={s} x2={s} y2={0} {...stroke} strokeDasharray={dash} />;
    case "grid":
      return <path d={`M ${s} 0 L 0 0 L 0 ${s}`} fill="none" {...stroke} />;
    case "check":
      return (
        <>
          <rect x={0} y={0} width={s2} height={s2} fill={tile.fg} />
          <rect x={s2} y={s2} width={s2} height={s2} fill={tile.fg} />
        </>
      );
    case "cross":
      return (
        <>
          <line x1={0} y1={s2} x2={s} y2={s2} {...stroke} />
          <line x1={s2} y1={0} x2={s2} y2={s} {...stroke} />
        </>
      );
    case "diagCross":
      return (
        <>
          <line x1={0} y1={0} x2={s} y2={s} {...stroke} />
          <line x1={0} y1={s} x2={s} y2={0} {...stroke} />
        </>
      );
    case "brick":
      return (
        <>
          <line x1={0} y1={s2} x2={s} y2={s2} {...stroke} />
          <line x1={0} y1={0} x2={0} y2={s2} {...stroke} />
          <line x1={s2} y1={s2} x2={s2} y2={s} {...stroke} />
        </>
      );
    case "confetti":
      return (
        <>
          <rect x={1} y={1} width={sw} height={sw} fill={tile.fg} />
          <rect x={s - sw - 1} y={s2} width={sw} height={sw} fill={tile.fg} />
          <rect x={s2} y={s - sw - 1} width={sw} height={sw} fill={tile.fg} />
        </>
      );
    case "plaid":
      return (
        <>
          <line x1={0} y1={s2} x2={s} y2={s2} {...stroke} strokeWidth={sw * 2} />
          <line x1={s2} y1={0} x2={s2} y2={s} {...stroke} strokeWidth={sw * 2} />
        </>
      );
    case "wave":
      return (
        <path
          d={`M 0 ${s2} Q ${s / 4} 0 ${s2} ${s2} T ${s} ${s2}`}
          fill="none"
          {...stroke}
        />
      );
    case "zigzag":
      return <path d={`M 0 ${s} L ${s2} 0 L ${s} ${s}`} fill="none" {...stroke} />;
    case "trellis":
      return (
        <>
          <line x1={0} y1={s2} x2={s} y2={s2} {...stroke} />
          <line x1={s2} y1={0} x2={s2} y2={s} {...stroke} />
          <line x1={0} y1={0} x2={s} y2={s} {...stroke} strokeWidth={Math.max(0.4, sw / 2)} />
        </>
      );
    case "diamond":
      return <path d={`M ${s2} 0 L ${s} ${s2} L ${s2} ${s} L 0 ${s2} Z`} fill="none" {...stroke} />;
    case "sphere":
      return (
        <>
          <circle cx={s2} cy={s2} r={s / 4} fill="none" {...stroke} />
          <circle cx={s2} cy={s2} r={s2} fill="none" {...stroke} />
        </>
      );
    default:
      return null;
  }
}

// ── 表格 banding（firstRow / bandRow / lastRow / firstCol / lastCol）──

export interface TableBandingFlags {
  firstRow: boolean;
  lastRow: boolean;
  firstCol: boolean;
  lastCol: boolean;
  bandRow: boolean;
  bandCol: boolean;
}

/** 无样式表格的兜底条纹；仅当解析层没有产出任何单元格填充时使用。 */
const TABLE_HEADER_TINT = "rgba(15, 23, 42, 0.06)";
const TABLE_BAND_TINT = "rgba(15, 23, 42, 0.035)";
const TABLE_EDGE_TINT = "rgba(15, 23, 42, 0.02)";

/** “无样式”表格 GUID：PowerPoint 不绘制 banding 填充，渲染层也不得补条纹。 */
const NO_FILL_TABLE_STYLES = new Set([
  "{2D5ABB26-0587-4C30-8999-92F81FD0307C}",
  "{5940675A-B579-460E-94D1-54222C63F5DA}",
]);

/**
 * 表格 banding 开关：`TableElement.styleFlags` 只投影了 firstRow/bandRow，
 * 其余三项从表格原始 XML 的 `<a:tblPr>` 属性补读（解析层未投影，但字节仍在 anchor 里）。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-055
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=TableStyleFlags | out=TableBandingFlags | does_not=own_decision
 */
export function resolveTableBandingFlags(
  styleFlags: { firstRow: boolean; bandRow: boolean } | undefined,
  originalXml: string | undefined,
): TableBandingFlags {
  const flags: TableBandingFlags = {
    firstRow: styleFlags?.firstRow ?? false,
    lastRow: false,
    firstCol: false,
    lastCol: false,
    bandRow: styleFlags?.bandRow ?? false,
    bandCol: false,
  };
  const tblPr = /<a:tblPr\b[^>]*\/?>/.exec(originalXml ?? "")?.[0];
  if (!tblPr) return flags;
  const on = (attr: string) => new RegExp(`\\b${attr}="(?:1|true)"`).test(tblPr);
  if (!styleFlags) {
    flags.firstRow = on("firstRow");
    flags.bandRow = on("bandRow");
  }
  flags.lastRow = on("lastRow");
  flags.firstCol = on("firstCol");
  flags.lastCol = on("lastCol");
  flags.bandCol = on("bandCol");
  return flags;
}

/** 该行是否落在 band2H 交替条纹上（首行/末行不参与 banding）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-056
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=BandingFlagsAndRowIndex | out=BandedRowBoolean | does_not=own_decision
 */
export function isTableBandedRow(flags: TableBandingFlags, rowIdx: number, rowCount: number): boolean {
  if (!flags.bandRow || rowCount < 2) return false;
  if (flags.firstRow && rowIdx === 0) return false;
  if (flags.lastRow && rowIdx === rowCount - 1) return false;
  const dataRow = rowIdx - (flags.firstRow ? 1 : 0);
  return dataRow >= 0 && dataRow % 2 === 1;
}

/** 该列是否落在 band2V 交替条纹上。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-057
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=BandingFlagsAndColumnIndex | out=BandedColumnBoolean | does_not=own_decision
 */
export function isTableBandedCol(flags: TableBandingFlags, colIdx: number, colCount: number): boolean {
  if (!flags.bandCol || colCount < 2) return false;
  if (flags.firstCol && colIdx === 0) return false;
  if (flags.lastCol && colIdx === colCount - 1) return false;
  const dataCol = colIdx - (flags.firstCol ? 1 : 0);
  return dataCol >= 0 && dataCol % 2 === 1;
}

function noFillTableStyle(originalXml: string | undefined): boolean {
  const id = /<a:tableStyleId>\s*\{([^}]+)\}\s*<\/a:tableStyleId>/i.exec(originalXml ?? "")?.[1];
  if (!id) return false;
  return NO_FILL_TABLE_STYLES.has(`{${id.toUpperCase()}}`);
}

// ── 文本量高（spAutoFit 撑高用）──────────────────────────────────────

/** 单个字符的近似字宽（em）：CJK 全角 1em，数字/标点按常见比例。 */
function estimateRunWidth(text: string, fontPx: number, letterSpacingPt: number | undefined): number {
  const spacing = (letterSpacingPt ?? 0) * PT_TO_PX;
  let width = 0;
  for (const ch of text) {
    if (ch === "\n") continue;
    const code = ch.codePointAt(0) ?? 0;
    let em: number;
    if (code >= 0x2e80) em = 1;
    else if (ch === " ") em = 0.28;
    else if (/[iIljtf.,;:'"!|`]/.test(ch)) em = 0.32;
    else if (/[MW@%&mw]/.test(ch)) em = 0.86;
    else if (code >= 0x30 && code <= 0x39) em = 0.56;
    else em = 0.54;
    width += em * fontPx + spacing;
  }
  return width;
}

/**
 * 估算文本块所需高度（spAutoFit / `<a:bodyPr><a:spAutoFit/>` 的撑高量）。
 * 采用与 `renderParagraph` 一致的字号 / 行距 / 段间距规则，按框宽换行估算行数；
 * 不依赖 DOM 测量，因此缩略图与放映层可直接复用。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-058
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=TextBodyAndBoxWidth | out=EstimatedHeightPx | does_not=own_decision
 */
export function estimateTextBodyHeight(body: TextBody, boxWidthPx: number): number {
  const fontScale = body.fontScale && body.fontScale > 0 ? body.fontScale : 1;
  const lnReduction = body.lnSpcReduction && body.lnSpcReduction > 0 ? body.lnSpcReduction : 0;
  const padT = body.insets ? emuToPx(body.insets.t) : 3.6;
  const padB = body.insets ? emuToPx(body.insets.b) : 3.6;
  const padL = body.insets ? emuToPx(body.insets.l) : 7.2;
  const padR = body.insets ? emuToPx(body.insets.r) : 7.2;
  const innerW = Math.max(8, boxWidthPx - padL - padR);
  let total = padT + padB;

  for (const para of body.paragraphs) {
    const runs = para.runs.filter((r) => !r.paraMark);
    const firstPt = runs[0]?.fontSize ?? para.defRPr?.fontSize ?? 18;
    const baseFontPx = firstPt * fontScale * PT_TO_PX;
    const linePx = para.lineExact
      ? para.lineExact * fontScale * PT_TO_PX
      : (para.lineHeight
          ? Math.max(0.85, (para.lineHeight / 100) * (1 - lnReduction) * 1.18)
          : 1.22) * baseFontPx;

    let textW = 0;
    let breaks = 0;
    for (const run of runs) {
      const runPx = (run.fontSize ?? firstPt) * fontScale * PT_TO_PX;
      textW += estimateRunWidth(run.text, runPx, run.letterSpacing);
      breaks += Math.max(0, run.text.split("\n").length - 1);
    }
    const lvl = para.level ?? 0;
    const marL = para.marL != null ? emuToPx(para.marL) : lvl * 20;
    const indent = para.indent != null ? emuToPx(para.indent) : 0;
    const padLeft = Math.max(0, marL + (indent < 0 ? indent : 0));
    const bulletW =
      para.bullet && para.bullet.type !== "none" && runs.length > 0 ? baseFontPx * 0.5 : 0;
    const usable = Math.max(12, innerW - padLeft - bulletW);
    const lines = breaks + Math.max(1, Math.ceil((textW + 0.5) / usable));
    const marginTop = para.spaceBefore
      ? para.spaceBefore * fontScale * PT_TO_PX
      : para.spaceBeforePct
        ? (para.spaceBeforePct / 100) * baseFontPx
        : 0;
    const marginBottom = para.spaceAfter
      ? para.spaceAfter * fontScale * PT_TO_PX
      : para.spaceAfterPct
        ? (para.spaceAfterPct / 100) * baseFontPx
        : 0;
    total += marginTop + marginBottom + lines * linePx;
  }
  return total;
}

// ── 连线箭头（<a:headEnd>/<a:tailEnd> → SVG marker）───────────────────

/**
 * 单个箭头 marker：viewBox 0..10，`preserveAspectRatio="none"` + 用户空间尺寸，
 * 因此箭头在屏幕上恒为 `scale × 线宽` 像素，不随元素框拉伸而变形。
 * atStart=true 时几何水平翻转（marker-start 的 auto 朝向沿路径正向，需反向绘制）。
 */
function arrowMarkerNode(
  id: string,
  end: ArrowEnd,
  color: string,
  strokeWidthPx: number,
  unitX: number,
  unitY: number,
  atStart: boolean,
): React.ReactNode {
  const wScale = end.w === "sm" ? 2.4 : end.w === "lg" ? 4.6 : 3.4;
  const lenScale = end.len === "sm" ? 2.2 : end.len === "lg" ? 4.6 : 3.2;
  const markerW = Math.max(0.01, lenScale * strokeWidthPx * unitX);
  const markerH = Math.max(0.01, wScale * strokeWidthPx * unitY);
  const centered = end.type === "diamond" || end.type === "oval";
  const refX = centered ? 5 : atStart ? 0 : 10;

  let shape: React.ReactNode = null;
  switch (end.type) {
    case "triangle":
      shape = <path d={atStart ? "M 10 0 L 0 5 L 10 10 Z" : "M 0 0 L 10 5 L 0 10 Z"} fill={color} />;
      break;
    case "stealth":
      shape = (
        <path
          d={atStart ? "M 10 0 L 0 5 L 10 10 L 7.2 5 Z" : "M 0 0 L 10 5 L 0 10 L 2.8 5 Z"}
          fill={color}
        />
      );
      break;
    case "diamond":
      shape = <path d="M 0 5 L 5 0 L 10 5 L 5 10 Z" fill={color} />;
      break;
    case "oval":
      shape = <circle cx={5} cy={5} r={4.6} fill={color} />;
      break;
    case "arrow":
      shape = (
        <path
          d={atStart ? "M 10 0 L 0 5 L 10 10" : "M 0 0 L 10 5 L 0 10"}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
      break;
    default:
      return null;
  }

  return (
    <marker
      id={id}
      viewBox="0 0 10 10"
      preserveAspectRatio="none"
      markerUnits="userSpaceOnUse"
      markerWidth={markerW}
      markerHeight={markerH}
      refX={refX}
      refY={5}
      orient="auto"
    >
      {shape}
    </marker>
  );
}

function borderCssFromStroke(stroke: Stroke | undefined): string {
  if (!stroke || stroke.fill.type === "none") return "none";
  const w = Math.max(1, emuToPx(stroke.width));
  const color =
    stroke.fill.type === "solid"
      ? stroke.fill.color
      : stroke.fill.type === "gradient"
        ? (stroke.fill.stops[0]?.color ?? "#9CA3AF")
        : "#9CA3AF";
  const style = stroke.dash && stroke.dash !== "solid" ? "dashed" : "solid";
  return `${w.toFixed(1)}px ${style} ${color}`;
}

function resolveRunTypography(
  run: TextRun,
  para: Paragraph,
): { fontFamily: string; fontWeight: number } {
  const seen = new Set<string>();
  const addQuoted = (f: string) => {
    const clean = f.trim().replace(/^['"]|['"]$/g, "");
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
  };

  let inferredWeight: number | undefined;
  let isSerifLike = false;

  const rawCandidates = [run.fontFamily, run.latinFamily, run.eaFont, run.latinFont].filter(
    (v): v is string => Boolean(v && !v.startsWith("+")),
  );

  const orderedList: string[] = [];
  const pushFamily = (f: string) => {
    const clean = f.trim().replace(/^['"]|['"]$/g, "");
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    orderedList.push(`"${clean}"`);
  };

  for (const raw of rawCandidates) {
    const expanded = expandFontAliases(raw);
    if (inferredWeight === undefined && expanded.inferredWeight !== undefined) {
      inferredWeight = expanded.inferredWeight;
    }
    if (expanded.isSerifLike) {
      isSerifLike = true;
    }
    for (const fam of expanded.families) {
      pushFamily(fam);
    }
  }
  void addQuoted;

  if (isSerifLike) {
    for (const fallback of ["Songti SC", "STSong", "Kaiti SC", "STKaiti", "Times New Roman", "Georgia"]) {
      pushFamily(fallback);
    }
    orderedList.push("serif");
  } else {
    // Latin metric-compatible sans-serif (Calibri/Carlito/Arial) before CJK sans-serif
    // prevents English/numeric glyphs from inflating width under CJK fonts.
    for (const fallback of [
      "Calibri",
      "Carlito",
      "Helvetica Neue",
      "Arial",
      "PingFang SC",
      "Hiragino Sans GB",
      "Microsoft YaHei",
      "Noto Sans CJK SC",
      "Heiti SC",
    ]) {
      pushFamily(fallback);
    }
    orderedList.push("sans-serif");
  }

  const explicitBold = run.bold ?? para.defRPr?.bold;
  const fontWeight = explicitBold ? 700 : (inferredWeight ?? 400);

  return {
    fontFamily: orderedList.join(", "),
    fontWeight,
  };
}

function renderTextBody(
  body: TextBody | undefined,
  onJumpSlide?: (slideIdx: number) => void,
): React.ReactNode {
  if (!body || body.paragraphs.length === 0) return null;

  const fontScale = body.fontScale && body.fontScale > 0 ? body.fontScale : 1;
  const lnReduction = body.lnSpcReduction && body.lnSpcReduction > 0 ? body.lnSpcReduction : 0;

  const padL = body.insets ? emuToPx(body.insets.l) : 7.2;
  const padT = body.insets ? emuToPx(body.insets.t) : 3.6;
  const padR = body.insets ? emuToPx(body.insets.r) : 7.2;
  const padB = body.insets ? emuToPx(body.insets.b) : 3.6;

  const justifyContent =
    body.anchor === "middle"
      ? "center"
      : body.anchor === "bottom"
        ? "flex-end"
        : "flex-start";

  const writingMode: React.CSSProperties["writingMode"] =
    body.vert === "eaVert" || body.vert === "vert" || body.vert === "wordArtVert"
      ? "vertical-rl"
      : body.vert === "vert270"
        ? "sideways-lr"
        : undefined;
  const textOrientation: React.CSSProperties["textOrientation"] =
    body.vert === "vert"
      ? "sideways"
      : body.vert === "eaVert" || body.vert === "wordArtVert"
        ? "mixed"
        : undefined;

  // Track auto-numbering counters per indent level
  const counters = new Map<number, number>();

  return (
    <div
      className="pptx-text-body"
      data-text-direction={body.vert}
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent,
        alignItems: body.anchorCtr ? "center" : "stretch",
        padding: `${padT}px ${padR}px ${padB}px ${padL}px`,
        boxSizing: "border-box",
        whiteSpace: body.wrap === false ? "pre" : "pre-wrap",
        wordBreak: "break-word",
        overflow: "visible",
        writingMode,
        textOrientation,
        ...(body.numCol && body.numCol > 1
          ? {
              columnCount: body.numCol,
              columnGap: `${emuToPx(body.spcCol ?? 91440)}px`,
            }
          : {}),
      }}
    >
      {body.paragraphs.map((para, pi) =>
        renderParagraph(para, pi, fontScale, lnReduction, counters, onJumpSlide),
      )}
    </div>
  );
}

function renderParagraph(
  para: Paragraph,
  pi: number,
  fontScale: number,
  lnReduction: number,
  counters: Map<number, number>,
  onJumpSlide?: (slideIdx: number) => void,
): React.ReactNode {
  const lvl = para.level ?? 0;
  const visibleRuns = para.runs.filter((r) => !r.paraMark);
  const firstRunPt = visibleRuns[0]?.fontSize ?? para.defRPr?.fontSize ?? 18;
  const baseFontPx = firstRunPt * fontScale * PT_TO_PX;

  let bulletNode: React.ReactNode = null;
  if (para.bullet && para.bullet.type !== "none" && visibleRuns.length > 0) {
    const buColor = para.bullet.color ?? visibleRuns[0]?.color ?? para.defRPr?.color ?? "inherit";
    const buScale = (para.bullet.sizePct ?? 100) / 100;
    let marker = "•";
    if (para.bullet.type === "char" && para.bullet.char) {
      // Map common Wingdings private-use bullets to standard Unicode bullets
      const code = para.bullet.char.codePointAt(0) ?? 0;
      if (code === 0xf06c || code === 0x006c) marker = "●";
      else if (code === 0xf06e || code === 0x006e) marker = "■";
      else if (code === 0xf075 || code === 0x0075) marker = "◆";
      else if (code === 0xf0d8 || code === 0x00d8) marker = "➢";
      else if (code === 0xf0fc || code === 0x00fc) marker = "✓";
      else if (code >= 0xf000 && code <= 0xf0ff) marker = "•";
      else marker = para.bullet.char;
      counters.delete(lvl);
    } else if (para.bullet.type === "number") {
      const startAt = para.bullet.startAt ?? 1;
      const cur = counters.get(lvl) ?? startAt;
      marker = formatAutoNumber(para.bullet.numType, cur);
      counters.set(lvl, cur + 1);
    }
    bulletNode = (
      <span
        className="pptx-bullet"
        style={{
          color: buColor,
          fontSize: `${Math.max(8, baseFontPx * buScale)}px`,
          marginRight: "0.38em",
          userSelect: "none",
          flexShrink: 0,
        }}
      >
        {marker}
      </span>
    );
  } else {
    counters.delete(lvl);
  }

  const lineHeight = para.lineExact
    ? `${para.lineExact * fontScale * PT_TO_PX}px`
    : para.lineHeight
      ? String(Math.max(0.85, (para.lineHeight / 100) * (1 - lnReduction) * 1.18))
      : "1.22";

  const marginTop = para.spaceBefore
    ? para.spaceBefore * fontScale * PT_TO_PX
    : para.spaceBeforePct
      ? (para.spaceBeforePct / 100) * baseFontPx
      : 0;
  const marginBottom = para.spaceAfter
    ? para.spaceAfter * fontScale * PT_TO_PX
    : para.spaceAfterPct
      ? (para.spaceAfterPct / 100) * baseFontPx
      : 0;

  const marL = para.marL != null ? emuToPx(para.marL) : lvl * 20;
  const indent = para.indent != null ? emuToPx(para.indent) : 0;
  const padLeft = Math.max(0, marL + (indent < 0 ? indent : 0));
  const textIndent = indent > 0 ? indent : 0;

  return (
    <div
      key={pi}
      className="pptx-paragraph"
      dir={para.rtl ? "rtl" : undefined}
      style={{
        textAlign: para.align ?? "left",
        ...(para.align === "justify" ? { textAlignLast: "justify" as const } : {}),
        lineHeight,
        marginTop: `${marginTop}px`,
        marginBottom: `${marginBottom}px`,
        paddingLeft: `${padLeft}px`,
        paddingRight: para.marR ? `${emuToPx(para.marR)}px` : undefined,
        textIndent: `${textIndent}px`,
        minHeight: visibleRuns.length === 0 ? `${baseFontPx * 0.9}px` : undefined,
      }}
    >
      {bulletNode}
      {visibleRuns.map((run, ri) => renderRun(run, ri, para, fontScale, onJumpSlide))}
    </div>
  );
}

function renderRun(
  run: TextRun,
  ri: number,
  para: Paragraph,
  fontScale: number,
  onJumpSlide?: (slideIdx: number) => void,
): React.ReactNode {
  if (run.text === "\n") return <br key={ri} />;

  const pt = run.fontSize ?? para.defRPr?.fontSize ?? 18;
  const fontSizePx = Math.max(6, pt * fontScale * PT_TO_PX);
  const italic = run.italic ?? para.defRPr?.italic ?? false;
  const color = run.color ?? para.defRPr?.color ?? "#111827";
  const cap = run.cap ?? para.defRPr?.cap;
  const typo = resolveRunTypography(run, para);

  const decorations: string[] = [];
  if (run.underline) decorations.push("underline");
  if (run.strike) decorations.push("line-through");

  const style: React.CSSProperties = {
    fontFamily: typo.fontFamily,
    fontSize: `${fontSizePx}px`,
    fontWeight: typo.fontWeight,
    fontStyle: italic ? "italic" : "normal",
    color,
    textDecoration: decorations.length ? decorations.join(" ") : undefined,
    backgroundColor: run.highlight ?? undefined,
    letterSpacing: run.letterSpacing ? `${run.letterSpacing * PT_TO_PX}px` : undefined,
    textTransform: cap === "all" ? "uppercase" : undefined,
    fontVariant: cap === "small" ? "small-caps" : undefined,
    ...(run.baseline
      ? {
          fontSize: `${fontSizePx * 0.72}px`,
          verticalAlign: run.baseline > 0 ? "super" : "sub",
        }
      : {}),
    ...(run.shadow
      ? {
          textShadow: buildTextShadowCss(run.shadow),
        }
      : {}),
    ...(run.outline
      ? {
          WebkitTextStroke: `${Math.max(0.5, emuToPx(run.outline.widthEmu))}px ${run.outline.color}`,
        }
      : {}),
  };

  if (run.hyperlink) {
    const hlink = run.hyperlink;
    return (
      <a
        key={ri}
        href={hlink.startsWith("slide:") ? `#${hlink}` : hlink}
        title={run.hyperlinkTooltip ?? hlink}
        style={{ ...style, cursor: "pointer" }}
        onClick={(e) => {
          e.preventDefault();
          if (hlink.startsWith("slide:") && onJumpSlide) {
            const targetIdx = parseInt(hlink.slice(6), 10);
            if (Number.isFinite(targetIdx)) onJumpSlide(targetIdx);
          }
        }}
      >
        {run.text}
      </a>
    );
  }

  return (
    <span key={ri} style={style}>
      {run.text}
    </span>
  );
}

/** 渲染上下文：per-view 的 id 前缀（SVG defs 去重）与幻灯片逻辑高度（autofit 上限）。 */
export interface PptxRenderScope {
  /** 每个挂载中的 PptxSlideView 唯一；用于箭头 marker 等 SVG defs id 去重 */
  idPrefix?: string;
  /** 幻灯片逻辑高度（px）；spAutoFit 撑高不得超过它 */
  slideHeightPx?: number;
}

function renderShapeOrTextElement(
  el: TextElement,
  slideBg: Fill | undefined,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
  scope?: PptxRenderScope,
): React.ReactNode {
  const x = emuToPx(el.transform.offset.x);
  const y = emuToPx(el.transform.offset.y);
  const w = Math.max(1, emuToPx(el.transform.offset.cx));
  const h = Math.max(1, emuToPx(el.transform.offset.cy));
  const rotDeg = (el.transform.rot || 0) / 60000;

  // <a:bodyPr><a:spAutoFit/>: 形状随文本增长（不缩小），上限为幻灯片底边
  const autofitHeight =
    el.text && el.text.autofit === "resize"
      ? Math.min(
          Math.max(h, estimateTextBodyHeight(el.text, w)),
          scope?.slideHeightPx != null
            ? Math.max(h, scope.slideHeightPx - y)
            : Number.POSITIVE_INFINITY,
        )
      : h;

  const effectiveFill = el.useBgFill ? (slideBg ?? el.fill) : el.fill;
  const hasFill = Boolean(effectiveFill && effectiveFill.type !== "none");
  const hasStroke = Boolean(el.stroke && el.stroke.fill.type !== "none");
  const hasGeom = Boolean(el.customGeometry || el.presetGeometry || hasFill || hasStroke);

  const shapeTransforms: string[] = [];
  if (rotDeg !== 0) shapeTransforms.push(`rotate(${rotDeg}deg)`);
  if (el.transform.flipH) shapeTransforms.push("scaleX(-1)");
  if (el.transform.flipV) shapeTransforms.push("scaleY(-1)");

  const gradId = `grad-${el.id}`;
  const patImgId = `imgfill-${el.id}`;
  const patGeomId = `patfill-${el.id}`;
  const strokeW = el.stroke ? Math.max(1, emuToPx(el.stroke.width)) : 0;
  const strokeColor =
    el.stroke?.fill.type === "solid"
      ? el.stroke.fill.color
      : el.stroke?.fill.type === "gradient"
        ? (el.stroke.fill.stops[0]?.color ?? "none")
        : "none";

  // 预设几何先算一次：开放路径（直线 / 连接线 / 弧线）才画 <a:headEnd>/<a:tailEnd> 箭头
  const presetPath = el.customGeometry
    ? undefined
    : buildPresetShapePath(el.presetGeometry, el.adjust, w, h);
  const headEnd = el.stroke?.headEnd;
  const tailEnd = el.stroke?.tailEnd;
  const hasArrows = Boolean(
    presetPath?.open && hasStroke && strokeColor !== "none" && (headEnd || tailEnd),
  );
  // marker id 带 per-view 前缀 + 元素 id，避免多页/缩略图同屏时 id 冲突
  const markerScope = `${scope?.idPrefix ?? "pptx"}-${el.id}`;
  const unitX = 1000 / w;
  const unitY = 1000 / h;

  const svgFillAttr =
    !effectiveFill || effectiveFill.type === "none"
      ? "none"
      : effectiveFill.type === "solid"
        ? effectiveFill.color
        : effectiveFill.type === "gradient"
          ? `url(#${gradId})`
          : effectiveFill.type === "image" && mediaUrls[effectiveFill.mediaRef]
            ? `url(#${patImgId})`
            : effectiveFill.type === "pattern"
              ? `url(#${patGeomId})`
              : "none";

  const filterShadow = buildElementEffectFilter(el.shadow, el.glow);
  const innerShadowSpec = computeInnerShadowFilterSpec(el.shadow);
  const innerShdwId = `pptx-ishdw-${el.id}`;

  return (
    <div
      key={el.id}
      className="pptx-element pptx-el-shape"
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        height: `${autofitHeight}px`,
        filter: filterShadow,
      }}
    >
      {hasGeom && (
        <svg
          width="100%"
          height="100%"
          viewBox={el.customGeometry ? "0 0 1 1" : "0 0 1000 1000"}
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: 0,
            overflow: "visible",
            pointerEvents: "none",
            transform: shapeTransforms.length ? shapeTransforms.join(" ") : undefined,
          }}
        >
          <defs>
            {hasArrows &&
              headEnd &&
              arrowMarkerNode(
                `${markerScope}-head`,
                headEnd,
                strokeColor,
                strokeW,
                unitX,
                unitY,
                true,
              )}
            {hasArrows &&
              tailEnd &&
              arrowMarkerNode(
                `${markerScope}-tail`,
                tailEnd,
                strokeColor,
                strokeW,
                unitX,
                unitY,
                false,
              )}
            {innerShadowSpec && (
              <filter id={innerShdwId} x="-20%" y="-20%" width="140%" height="140%">
                <feComponentTransfer in="SourceAlpha">
                  <feFuncA type="table" tableValues="1 0" />
                </feComponentTransfer>
                <feGaussianBlur stdDeviation={innerShadowSpec.stdDeviation} />
                <feOffset dx={innerShadowSpec.dx} dy={innerShadowSpec.dy} result="offsetblur" />
                <feFlood floodColor={innerShadowSpec.floodColor} result="color" />
                <feComposite in2="offsetblur" operator="in" />
                <feComposite in2="SourceAlpha" operator="in" />
                <feMerge>
                  <feMergeNode in="SourceGraphic" />
                  <feMergeNode />
                </feMerge>
              </filter>
            )}
            {effectiveFill?.type === "gradient" &&
              (effectiveFill.path === "circle" ||
              effectiveFill.path === "rect" ||
              effectiveFill.path === "shape" ? (
                (() => {
                  const radAttrs = computeRadialGradientAttrs(effectiveFill.fillTo);
                  return (
                    <radialGradient id={gradId} cx={radAttrs.cx} cy={radAttrs.cy} r={radAttrs.r}>
                      {effectiveFill.stops.map((st, idx) => (
                        <stop key={idx} offset={`${Math.round(st.pos * 100)}%`} stopColor={st.color} />
                      ))}
                    </radialGradient>
                  );
                })()
              ) : (
                (() => {
                  const rad = ((effectiveFill.angle ?? 0) * Math.PI) / 180;
                  const x1 = 50 - Math.cos(rad) * 50;
                  const y1 = 50 - Math.sin(rad) * 50;
                  const x2 = 50 + Math.cos(rad) * 50;
                  const y2 = 50 + Math.sin(rad) * 50;
                  return (
                    <linearGradient id={gradId} x1={`${x1}%`} y1={`${y1}%`} x2={`${x2}%`} y2={`${y2}%`}>
                      {effectiveFill.stops.map((st, idx) => (
                        <stop
                          key={idx}
                          offset={`${Math.round(st.pos * 100)}%`}
                          stopColor={st.color}
                        />
                      ))}
                    </linearGradient>
                  );
                })()
              ))}
            {effectiveFill?.type === "pattern" &&
              (() => {
                const tile = resolvePatternSpec(effectiveFill.preset, effectiveFill.fg, effectiveFill.bg);
                const s = tile.size;
                return (
                  <pattern
                    id={patGeomId}
                    patternUnits="userSpaceOnUse"
                    width={s}
                    height={s}
                  >
                    <rect width={s} height={s} fill={tile.bg} />
                    {patternTileContent(tile, s)}
                  </pattern>
                );
              })()}
            {effectiveFill?.type === "image" && mediaUrls[effectiveFill.mediaRef] && (
              <pattern id={patImgId} patternUnits="objectBoundingBox" width="1" height="1">
                <image
                  href={mediaUrls[effectiveFill.mediaRef]}
                  width={el.customGeometry ? 1 : 1000}
                  height={el.customGeometry ? 1 : 1000}
                  preserveAspectRatio="xMidYMid slice"
                  opacity={effectiveFill.alpha ?? 1}
                />
              </pattern>
            )}
          </defs>

          {el.customGeometry ? (
            <>
              {el.customGeometry.fillPath && (
                <path d={el.customGeometry.fillPath} fill={svgFillAttr} stroke="none" />
              )}
              {el.customGeometry.path && (
                <path
                  d={el.customGeometry.path}
                  fill={svgFillAttr}
                  stroke={hasStroke ? strokeColor : "none"}
                  strokeWidth={strokeW}
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={strokeDashArray(el.stroke?.dash, strokeW)}
                />
              )}
              {el.customGeometry.strokePath && (
                <path
                  d={el.customGeometry.strokePath}
                  fill="none"
                  stroke={hasStroke ? strokeColor : "none"}
                  strokeWidth={strokeW}
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={strokeDashArray(el.stroke?.dash, strokeW)}
                />
              )}
            </>
          ) : (
            (() => {
              const prstPath =
                presetPath ?? buildPresetShapePath(el.presetGeometry, el.adjust, w, h);
              return (
                <path
                  d={prstPath.d}
                  fill={prstPath.open ? "none" : svgFillAttr}
                  stroke={hasStroke ? strokeColor : "none"}
                  strokeWidth={strokeW}
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={strokeDashArray(el.stroke?.dash, strokeW)}
                  strokeLinecap={el.stroke?.cap === "flat" ? "butt" : (el.stroke?.cap ?? "butt")}
                  strokeLinejoin={el.stroke?.join ?? "miter"}
                  markerStart={hasArrows && headEnd ? `url(#${markerScope}-head)` : undefined}
                  markerEnd={hasArrows && tailEnd ? `url(#${markerScope}-tail)` : undefined}
                  filter={innerShadowSpec ? `url(#${innerShdwId})` : undefined}
                />
              );
            })()
          )}
        </svg>
      )}

      {el.text && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            transform: rotDeg !== 0 ? `rotate(${rotDeg}deg)` : undefined,
          }}
        >
          {renderTextBody(el.text, onJumpSlide)}
        </div>
      )}
    </div>
  );
}

function renderPictureElement(
  el: PictureElement,
  mediaUrls: Record<string, string>,
): React.ReactNode {
  const x = emuToPx(el.transform.offset.x);
  const y = emuToPx(el.transform.offset.y);
  const w = Math.max(1, emuToPx(el.transform.offset.cx));
  const h = Math.max(1, emuToPx(el.transform.offset.cy));
  const rotDeg = (el.transform.rot || 0) / 60000;
  const src = el.dataUrl ?? mediaUrls[el.mediaRef];

  const transforms: string[] = [];
  if (rotDeg !== 0) transforms.push(`rotate(${rotDeg}deg)`);
  if (el.transform.flipH) transforms.push("scaleX(-1)");
  if (el.transform.flipV) transforms.push("scaleY(-1)");

  const clipRadius =
    el.presetGeometry === "ellipse"
      ? "50%"
      : el.presetGeometry === "roundRect"
        ? `${Math.round(((el.adjust?.adj ?? 16667) / 100000) * Math.min(w, h))}px`
        : undefined;

  // Compute CSS crop window when srcRect is specified
  let imgStyle: React.CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: "fill",
    display: "block",
    pointerEvents: "none",
  };
  if (el.srcRect) {
    const l = el.srcRect.l ?? 0;
    const t = el.srcRect.t ?? 0;
    const r = el.srcRect.r ?? 0;
    const b = el.srcRect.b ?? 0;
    const visW = Math.max(0.05, 1 - l - r);
    const visH = Math.max(0.05, 1 - t - b);
    imgStyle = {
      position: "absolute",
      width: `${(1 / visW) * 100}%`,
      height: `${(1 / visH) * 100}%`,
      left: `${(-l / visW) * 100}%`,
      top: `${(-t / visH) * 100}%`,
      maxWidth: "none",
      maxHeight: "none",
      pointerEvents: "none",
    };
  }

  return (
    <div
      key={el.id}
      className="pptx-element pptx-el-picture"
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        height: `${h}px`,
        overflow: "hidden",
        borderRadius: clipRadius,
        opacity: el.opacity ?? 1,
        transform: transforms.length ? transforms.join(" ") : undefined,
        border: el.stroke ? borderCssFromStroke(el.stroke) : undefined,
        filter: buildElementEffectFilter(el.shadow, el.glow),
        ...cssBackgroundFromFill(el.fill, mediaUrls),
      }}
    >
      {src ? (
        <img src={src} alt={el.descr ?? el.name ?? ""} style={imgStyle} draggable={false} />
      ) : (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(156, 163, 175, 0.14)",
            color: "#6B7280",
            fontSize: "11px",
          }}
        >
          {el.name ?? "图片"}
        </div>
      )}
    </div>
  );
}

function renderTableElement(
  el: TableElement,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
): React.ReactNode {
  const x = emuToPx(el.transform.offset.x);
  const y = emuToPx(el.transform.offset.y);
  const w = Math.max(1, emuToPx(el.transform.offset.cx));
  const h = Math.max(1, emuToPx(el.transform.offset.cy));
  const totalColEmu = el.colWidths.reduce((a, b) => a + b, 0) || 1;

  // 表格 banding 重算：解析层在样式可解析时已把首行/条纹填充写进 cell.fill；
  // 这里补读 tblPr 的 5 个开关并只对“没有任何样式填充”的表格画中性条纹兜底
  //（"No Style" 类表格按 PowerPoint 语义保持无条纹）。
  const banding = resolveTableBandingFlags(el.styleFlags, el.anchor?.originalXml);
  const styleProvidesFill = el.rows.some((row) =>
    row.some((cell) => Boolean(cell.fill && cell.fill.type !== "none")),
  );
  const applyFallbackBanding = !styleProvidesFill && !noFillTableStyle(el.anchor?.originalXml);
  const rowCount = el.rows.length;
  const colCount = el.colWidths.length;

  return (
    <div
      key={el.id}
      className="pptx-element pptx-el-table"
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        minHeight: `${h}px`,
        ...cssBackgroundFromFill(el.bgFill, mediaUrls),
      }}
    >
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          tableLayout: "fixed",
          direction: el.rtl ? "rtl" : "ltr",
        }}
      >
        <colgroup>
          {el.colWidths.map((cw, ci) => (
            <col key={ci} style={{ width: `${((cw / totalColEmu) * 100).toFixed(2)}%` }} />
          ))}
        </colgroup>
        <tbody>
          {el.rows.map((row, ri) => {
            const rowH = emuToPx(el.rowHeights[ri] ?? 360000);
            return (
              <tr key={ri} style={{ height: `${Math.max(18, rowH)}px` }}>
                {row.map((cell, ci) => {
                  if (cell.merged) return null;
                  const cellHasFill = Boolean(cell.fill && cell.fill.type !== "none");
                  let bandTint: string | undefined;
                  if (applyFallbackBanding && !cellHasFill) {
                    if (banding.firstRow && ri === 0) bandTint = TABLE_HEADER_TINT;
                    else if (banding.lastRow && ri === rowCount - 1) bandTint = TABLE_EDGE_TINT;
                    else if (banding.firstCol && ci === 0) bandTint = TABLE_EDGE_TINT;
                    else if (banding.lastCol && ci === colCount - 1) bandTint = TABLE_EDGE_TINT;
                    else if (isTableBandedRow(banding, ri, rowCount)) bandTint = TABLE_BAND_TINT;
                    else if (isTableBandedCol(banding, ci, colCount)) bandTint = TABLE_EDGE_TINT;
                  }
                  return (
                    <td
                      key={ci}
                      colSpan={cell.gridSpan && cell.gridSpan > 1 ? cell.gridSpan : undefined}
                      rowSpan={cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined}
                      style={{
                        position: "relative",
                        padding: 0,
                        verticalAlign:
                          cell.text?.anchor === "middle"
                            ? "middle"
                            : cell.text?.anchor === "bottom"
                              ? "bottom"
                              : "top",
                        borderLeft: borderCssFromStroke(cell.borders?.l),
                        borderRight: borderCssFromStroke(cell.borders?.r),
                        borderTop: borderCssFromStroke(cell.borders?.t),
                        borderBottom: borderCssFromStroke(cell.borders?.b),
                        ...cssBackgroundFromFill(cell.fill, mediaUrls),
                        ...(bandTint ? { backgroundColor: bandTint } : {}),
                      }}
                    >
                      {cell.text && renderTextBody(cell.text, onJumpSlide)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * OOXML 规范（ECMA-376 §20.1.7.5）：当组合 <p:grpSp> 声明 flipH="1" / flipV="1" 时，
 * 只镜像子元素在组合 chOff/chExt 内的位置与形状几何翻转标志，绝不对内部文字字形做像素级镜像。
 */
function applyGroupFlipToChild(
  child: SlideElement,
  chOff: { x: number; y: number; cx: number; cy: number },
  flipH: boolean,
  flipV: boolean,
): SlideElement {
  if (!flipH && !flipV) return child;
  const oldX = child.transform.offset.x;
  const oldY = child.transform.offset.y;
  const cw = child.transform.offset.cx;
  const ch = child.transform.offset.cy;
  const newX = flipH ? chOff.x + chOff.cx - (oldX - chOff.x) - cw : oldX;
  const newY = flipV ? chOff.y + chOff.cy - (oldY - chOff.y) - ch : oldY;
  const oddFlip = flipH !== flipV;
  const oldRot = child.transform.rot || 0;
  const newRot = oddFlip && oldRot ? (21600000 - oldRot) % 21600000 : oldRot;
  return {
    ...child,
    transform: {
      ...child.transform,
      offset: {
        ...child.transform.offset,
        x: newX,
        y: newY,
      },
      rot: newRot,
      flipH: flipH ? !child.transform.flipH : child.transform.flipH,
      flipV: flipV ? !child.transform.flipV : child.transform.flipV,
    },
  };
}

function renderGroupElement(
  el: GroupElement,
  slideBg: Fill | undefined,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
  scope?: PptxRenderScope,
): React.ReactNode {
  const x = emuToPx(el.transform.offset.x);
  const y = emuToPx(el.transform.offset.y);
  const w = Math.max(1, emuToPx(el.transform.offset.cx));
  const h = Math.max(1, emuToPx(el.transform.offset.cy));
  const rotDeg = (el.transform.rot || 0) / 60000;

  const chOff = el.childOffset ?? {
    x: 0,
    y: 0,
    cx: el.transform.offset.cx || 1,
    cy: el.transform.offset.cy || 1,
  };
  const chW = Math.max(1, emuToPx(chOff.cx));
  const chH = Math.max(1, emuToPx(chOff.cy));
  const chX = emuToPx(chOff.x);
  const chY = emuToPx(chOff.y);
  const scaleX = w / chW;
  const scaleY = h / chH;

  const flipH = Boolean(el.transform.flipH);
  const flipV = Boolean(el.transform.flipV);

  return (
    <div
      key={el.id}
      className="pptx-element pptx-el-group"
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        height: `${h}px`,
        transform: rotDeg !== 0 ? `rotate(${rotDeg}deg)` : undefined,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: `${chW}px`,
          height: `${chH}px`,
          transformOrigin: "0 0",
          transform: `scale(${scaleX}, ${scaleY}) translate(${-chX}px, ${-chY}px)`,
        }}
      >
        {el.children.map((child) =>
          renderSlideElement(
            applyGroupFlipToChild(child, chOff, flipH, flipV),
            slideBg,
            mediaUrls,
            onJumpSlide,
            // 子元素处于 group 坐标系：marker id 仍去重，但不套用幻灯片的 autofit 高度上限
            scope ? { idPrefix: scope.idPrefix } : undefined,
          ),
        )}
      </div>
    </div>
  );
}

function renderPassthroughElement(
  el: PassthroughElement,
  slideBg: Fill | undefined,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
  scope?: PptxRenderScope,
): React.ReactNode {
  if (el.noChip && !el.previewShapes?.length && !el.previewPicture) return null;

  const x = emuToPx(el.transform.offset.x);
  const y = emuToPx(el.transform.offset.y);
  const w = Math.max(1, emuToPx(el.transform.offset.cx));
  const h = Math.max(1, emuToPx(el.transform.offset.cy));

  // SmartArt pre-rendered shapes: directly render them inside the graphicFrame box
  if (el.previewShapes && el.previewShapes.length > 0) {
    return (
      <div
        key={el.id}
        className="pptx-element pptx-el-smartart"
        style={{
          position: "absolute",
          left: `${x}px`,
          top: `${y}px`,
          width: `${w}px`,
          height: `${h}px`,
        }}
      >
        {el.previewShapes.map((shape) =>
          renderSlideElement(shape, slideBg, mediaUrls, onJumpSlide, scope),
        )}
      </div>
    );
  }

  // OLE embedded preview picture
  if (el.previewPicture) {
    return renderPictureElement(el.previewPicture, mediaUrls);
  }

  if (el.noChip) return null;

  return (
    <div
      key={el.id}
      className="pptx-element pptx-el-passthrough"
      style={{
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        height: `${h}px`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: "1px dashed rgba(107, 114, 128, 0.35)",
        borderRadius: "4px",
        background: "rgba(243, 244, 246, 0.65)",
        color: "#6B7280",
        fontSize: "11px",
      }}
    >
      [{el.kind.toUpperCase()} 预览占位]
    </div>
  );
}

/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-059
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=SlideElementAndMediaUrls | out=RenderedSlideElementNode | does_not=own_decision
 */
export function renderSlideElement(
  el: SlideElement,
  slideBg: Fill | undefined,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
  scope?: PptxRenderScope,
): React.ReactNode {
  switch (el.type) {
    case "text":
    case "shape":
      return renderShapeOrTextElement(el, slideBg, mediaUrls, onJumpSlide, scope);
    case "picture":
      return renderPictureElement(el, mediaUrls);
    case "table":
      return renderTableElement(el, mediaUrls, onJumpSlide);
    case "chart": {
      const x = emuToPx(el.transform.offset.x);
      const y = emuToPx(el.transform.offset.y);
      const w = Math.max(1, emuToPx(el.transform.offset.cx));
      const h = Math.max(1, emuToPx(el.transform.offset.cy));
      return (
        <div
          key={el.id}
          className="pptx-element pptx-el-chart"
          style={{
            position: "absolute",
            left: `${x}px`,
            top: `${y}px`,
            width: `${w}px`,
            height: `${h}px`,
          }}
        >
          <PptxChartView chart={el.chart} width={w} height={h} />
        </div>
      );
    }
    case "group":
      return renderGroupElement(el, slideBg, mediaUrls, onJumpSlide, scope);
    case "passthrough":
      return renderPassthroughElement(el, slideBg, mediaUrls, onJumpSlide, scope);
    default:
      return null;
  }
}

/** DOM 探针契约的顶层对象类型（SYS `ui_audit_layout` / `ui_capture_visual` 消费）。 */
export type PptxObjectProbeKind =
  | "text"
  | "shape"
  | "picture"
  | "table"
  | "chart"
  | "group"
  | "placeholder";

/**
 * 顶层对象 → `data-pptx-kind` 的稳定映射。
 * 占位符优先（标题/正文框继承自版式），passthrough 按被保护对象类型归类，
 * 其余未知类型归入 `shape`，保证探针永远拿到闭集内的值。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-060
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=SlideElement | out=PptxObjectProbeKind | does_not=own_decision
 */
export function pptxObjectKind(el: SlideElement): PptxObjectProbeKind {
  if (el.placeholder) return "placeholder";
  switch (el.type) {
    case "text":
    case "shape":
    case "picture":
    case "table":
    case "chart":
    case "group":
      return el.type;
    case "passthrough":
      if (el.kind === "chart") return "chart";
      if (el.kind === "table") return "table";
      if (el.kind === "smartart") return "group";
      return "shape";
    default:
      return "shape";
  }
}

/**
 * 只给顶层对象打探针属性：组内子对象沿用同一渲染函数，但不能再挂
 * `data-pptx-object`，否则 `ui_audit_layout` 会把组内坐标当作独立对象重复检测越界/重叠。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-061
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=SlideElement | out=PptxObjectProbeAttributes | does_not=own_decision
 */
export function pptxObjectProbeAttributes(
  el: SlideElement,
): { "data-pptx-object": string; "data-pptx-kind": PptxObjectProbeKind } {
  return { "data-pptx-object": el.id, "data-pptx-kind": pptxObjectKind(el) };
}

/** 每个 PptxSlideView 挂载递增；与 useId 组合后即使多 React root 也不会出现重复 marker id。 */
let slideViewMountSeq = 0;

/**
 * PRV-VIEW · BR-PRV-DATA-001
 * PPTX 单页幻灯片只读合成器：严格按 background → decorations → elements 叠放顺序渲染，不暴露任何编辑控件。
 *
 * DOM 探针契约（SYS ui_audit_layout / ui_capture_visual 只读消费，PRV 与 ED 共享同一路径）：
 * - 幻灯片根 `.pptx-slide-viewport`：`data-pptx-stage="true"`、`data-slide-part="{slide.path}"`，
 *   调用方已知展示序时再带 `data-slide-index="{0-based}"`；
 * - 每个顶层对象根：`data-pptx-object="{shapeId}"`、`data-pptx-kind`
 *   （text | shape | picture | table | chart | group | placeholder）。
 */
export function PptxSlideView({
  slide,
  size,
  mediaUrls,
  scale = 1,
  interactive = true,
  onJumpSlide,
  slideIndex,
}: {
  slide: Slide;
  size: SlideSize;
  mediaUrls: Record<string, string>;
  /** 相对于幻灯片原始 96dpi 像素尺寸的缩放倍数 */
  scale?: number;
  /** 缩略图模式设为 false 禁用内部指针与选中，提升滚动性能 */
  interactive?: boolean;
  onJumpSlide?: (slideIdx: number) => void;
  /** 展示序（0-based）；缩略图/无页序上下文不传时省略 data-slide-index，绝不猜测。 */
  slideIndex?: number;
}) {
  // per-mount 的 SVG defs 作用域：同一页在缩略图 / 主画布 / 放映层同时挂载时箭头 marker id 不冲突
  const reactId = React.useId();
  const [mountSeq] = React.useState(() => ++slideViewMountSeq);
  const scope: PptxRenderScope = {
    idPrefix: `pptx-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${mountSeq}`,
    slideHeightPx: Math.max(180, emuToPx(size.cy)),
  };

  const logicalW = Math.max(320, emuToPx(size.cx));
  const logicalH = Math.max(180, emuToPx(size.cy));
  const scaledW = Math.round(logicalW * scale);
  const scaledH = Math.round(logicalH * scale);

  return (
    <div
      className="pptx-slide-viewport"
      data-pptx-stage="true"
      data-slide-index={slideIndex}
      data-slide-part={slide.path}
      style={{
        width: `${scaledW}px`,
        height: `${scaledH}px`,
        position: "relative",
        overflow: "hidden",
        flexShrink: 0,
        userSelect: interactive ? "text" : "none",
        WebkitUserSelect: interactive ? "text" : "none",
        pointerEvents: interactive ? "auto" : "none",
      }}
    >
      <div
        className="pptx-slide-canvas"
        style={{
          width: `${logicalW}px`,
          height: `${logicalH}px`,
          position: "relative",
          overflow: "hidden",
          transformOrigin: "0 0",
          transform: scale !== 1 ? `scale(${scale})` : undefined,
          backgroundColor: "#FFFFFF",
          ...cssBackgroundFromFill(slide.background, mediaUrls),
        }}
      >
        {/* 母版/版式装饰层（Logo、色带、页码、页脚、日期） */}
        {!slide.masterSpHidden &&
          slide.decorations?.map((dec) =>
            renderSlideElement(dec, slide.background, mediaUrls, onJumpSlide, scope),
          )}

        {/* 幻灯片正文元素层。`data-pptx-sp-index` 与 XML 顶层形状顺序对齐，
            供放映层按 `p:spTgt@spid` 解析出的序号逐对象播放入场动画；
            `display: contents` 不生成布局盒，绝对定位仍相对 .pptx-slide-canvas。
            探针属性必须落在真正定位的对象根上（display:contents 没有 rect），
            因此用 cloneElement 给顶层对象补 `data-pptx-object` / `data-pptx-kind`。 */}
        {slide.elements.map((el, index) => {
          const rendered = renderSlideElement(el, slide.background, mediaUrls, onJumpSlide, scope);
          const probed =
            React.isValidElement(rendered)
              ? React.cloneElement(
                  rendered as React.ReactElement<Record<string, unknown>>,
                  pptxObjectProbeAttributes(el),
                )
              : rendered;
          return (
            <div key={el.id} data-pptx-sp-index={index} style={{ display: "contents" }}>
              {probed}
            </div>
          );
        })}
      </div>
    </div>
  );
}
