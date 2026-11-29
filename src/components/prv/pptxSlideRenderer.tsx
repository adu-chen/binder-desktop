import React from "react";
import type {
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

/** 96 DPI 下 1 px = 9525 EMU，1 pt = 12700 EMU */
const EMU_PER_PX = 9525;
const PT_TO_PX = 96 / 72;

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

const WEIGHT_SUFFIX_RE =
  /\s+(Thin|ExtraLight|UltraLight|Light|DemiLight|Normal|Regular|Book|Medium|SemiBold|Semibold|DemiBold|Bold|ExtraBold|UltraBold|Heavy|Black)$/i;

const WEIGHT_BY_SUFFIX: Record<string, number> = {
  thin: 200,
  extralight: 200,
  ultralight: 200,
  light: 300,
  demilight: 350,
  normal: 400,
  regular: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  heavy: 800,
  black: 900,
};

/**
 * 跨平台（Windows Office / WPS ↔ macOS CoreText）字体族同义名与同风格降级候选链。
 * 确保：
 * 1. 带字重后缀的 OOXML typeface（如 "思源黑体 CN Regular"、"等线 Light"）能剥离后缀命中系统字体族并还原字重；
 * 2. 新魏/魏碑/楷体/宋体/仿宋等衬线与书法体在 macOS 下优先映射到 Weibei SC / Kaiti SC / STKaiti / Songti SC / STSong，
 *    不再一刀切回退为无衬线黑体（PingFang SC）。
 */
function expandFontAliases(rawName: string): { families: string[]; inferredWeight?: number; isSerifLike: boolean } {
  const trimmed = rawName.trim().replace(/^['"]|['"]$/g, "");
  if (!trimmed) return { families: [], isSerifLike: false };

  let inferredWeight: number | undefined;
  let baseName = trimmed;
  const match = WEIGHT_SUFFIX_RE.exec(trimmed);
  if (match && match[1]) {
    const key = match[1].toLowerCase();
    inferredWeight = WEIGHT_BY_SUFFIX[key];
    baseName = trimmed.slice(0, match.index).trim();
  }

  const out: string[] = [trimmed];
  if (baseName && baseName !== trimmed) {
    out.push(baseName);
  }

  const norm = baseName.toLowerCase();
  let isSerifLike = false;

  if (norm.includes("新魏") || norm.includes("stxinwei") || norm.includes("魏碑") || norm.includes("weibei")) {
    isSerifLike = true;
    out.push(
      "华文新魏",
      "STXinwei",
      "Weibei SC",
      "魏碑-简",
      "Kaiti SC",
      "楷体-简",
      "STKaiti",
      "华文楷体",
      "Songti SC",
      "宋体-简",
      "STSong",
    );
  } else if (norm.includes("行楷") || norm.includes("xingkai")) {
    isSerifLike = true;
    out.push("华文行楷", "STXingkai", "Xingkai SC", "行楷-简", "Kaiti SC", "STKaiti", "Songti SC");
  } else if (norm.includes("楷") || norm.includes("kaiti") || norm.includes("stkaiti")) {
    isSerifLike = true;
    out.push("Kaiti SC", "楷体-简", "STKaiti", "华文楷体", "KaiTi", "楷体", "Songti SC", "STSong");
  } else if (norm.includes("仿宋") || norm.includes("fangsong")) {
    isSerifLike = true;
    out.push("Fangsong SC", "仿宋-简", "STFangsong", "华文仿宋", "FangSong", "仿宋", "Songti SC", "STSong");
  } else if (
    norm.includes("宋") ||
    norm.includes("simsun") ||
    norm.includes("nsimsun") ||
    norm.includes("stsong") ||
    norm.includes("stzhongsong") ||
    norm.includes("source han serif") ||
    norm.includes("noto serif")
  ) {
    isSerifLike = true;
    out.push(
      "Songti SC",
      "宋体-简",
      "STSong",
      "华文宋体",
      "STZhongsong",
      "SimSun",
      "宋体",
      "Source Han Serif SC",
      "Source Han Serif CN",
      "思源宋体 CN",
      "Noto Serif CJK SC",
    );
  } else if (norm.includes("等线") || norm.includes("dengxian")) {
    out.push("DengXian", "等线", "PingFang SC", "苹方-简", "Hiragino Sans GB", "STHeiti", "Microsoft YaHei");
  } else if (norm.includes("思源黑体") || norm.includes("source han sans") || norm.includes("noto sans cjk")) {
    out.push(
      "思源黑体 CN",
      "思源黑体",
      "Source Han Sans SC",
      "Source Han Sans CN",
      "Noto Sans CJK SC",
      "Noto Sans SC",
      "PingFang SC",
      "Hiragino Sans GB",
    );
  } else if (norm.includes("普惠") || norm.includes("puhuiti")) {
    out.push(
      "Alibaba PuHuiTi",
      "Alibaba PuHuiTi 2.0",
      "阿里巴巴普惠体",
      "PingFang SC",
      "Source Han Sans SC",
      "Microsoft YaHei",
    );
  } else if (norm.includes("雅黑") || norm.includes("yahei")) {
    out.push("Microsoft YaHei", "微软雅黑", "PingFang SC", "苹方-简", "Hiragino Sans GB", "Heiti SC", "STHeiti");
  } else if (norm.includes("黑体") || norm.includes("simhei") || norm.includes("stxihei") || norm.includes("stheiti")) {
    out.push("Heiti SC", "黑体-简", "STHeiti", "华文黑体", "SimHei", "黑体", "PingFang SC");
  } else if (norm.includes("圆") || norm.includes("youyuan") || norm.includes("yuanti")) {
    out.push("Yuanti SC", "圆体-简", "YouYuan", "幼圆", "PingFang SC");
  } else if (norm.includes("impact")) {
    out.push("Impact", "Arial Black", "Avenir Next Condensed Heavy", "Heiti SC");
  } else if (norm.includes("calibri")) {
    out.push("Calibri", "Carlito", "Helvetica Neue", "Arial");
  } else if (norm.includes("cambria")) {
    isSerifLike = true;
    out.push("Cambria", "Caladea", "Georgia", "Times New Roman", "Songti SC");
  } else if (norm.includes("roboto")) {
    out.push("Roboto", "Helvetica Neue", "Arial");
  } else if (norm.includes("阿里巴巴普惠体") || norm.includes("alibaba puhuiti")) {
    out.push("Alibaba PuHuiTi", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei");
  } else if (norm.includes("华文新魏") || norm.includes("stxinwei")) {
    isSerifLike = true;
    out.push("STXinwei", "Xingkai SC", "Baoli SC", "Kaiti SC", "Songti SC");
  } else if (norm.includes("思源黑体") || norm.includes("source han sans") || norm.includes("noto sans")) {
    out.push("Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB");
  } else if (norm.includes("楷体") || norm.includes("kaiti")) {
    isSerifLike = true;
    out.push("Kaiti SC", "STKaiti", "KaiTi", "Songti SC");
  } else if (norm.includes("segoe ui")) {
    out.push("Segoe UI", "-apple-system", "SF Pro Text", "Helvetica Neue", "Arial");
  }

  return { families: out, inferredWeight, isSerifLike };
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
    for (const fallback of [
      "PingFang SC",
      "Hiragino Sans GB",
      "Microsoft YaHei",
      "Noto Sans CJK SC",
      "Heiti SC",
      "Calibri",
      "Arial",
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

  const writingMode =
    body.vert === "eaVert" || body.vert === "vert"
      ? ("vertical-rl" as const)
      : body.vert === "vert270"
        ? ("vertical-lr" as const)
        : undefined;

  // Track auto-numbering counters per indent level
  const counters = new Map<number, number>();

  return (
    <div
      className="pptx-text-body"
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

function renderShapeOrTextElement(
  el: TextElement,
  slideBg: Fill | undefined,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
): React.ReactNode {
  const x = emuToPx(el.transform.offset.x);
  const y = emuToPx(el.transform.offset.y);
  const w = Math.max(1, emuToPx(el.transform.offset.cx));
  const h = Math.max(1, emuToPx(el.transform.offset.cy));
  const rotDeg = (el.transform.rot || 0) / 60000;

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
        height: `${h}px`,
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
                const tile = resolvePatternTileSpec(effectiveFill);
                const s = tile.size;
                return (
                  <pattern
                    id={patGeomId}
                    patternUnits="userSpaceOnUse"
                    width={s}
                    height={s}
                  >
                    <rect width={s} height={s} fill={tile.bg} />
                    {tile.kind === "dots" && (
                      <circle cx={s / 2} cy={s / 2} r={tile.strokeWidth / 2} fill={tile.fg} />
                    )}
                    {tile.kind === "horz" && (
                      <line x1={0} y1={s / 2} x2={s} y2={s / 2} stroke={tile.fg} strokeWidth={tile.strokeWidth} />
                    )}
                    {tile.kind === "vert" && (
                      <line x1={s / 2} y1={0} x2={s / 2} y2={s} stroke={tile.fg} strokeWidth={tile.strokeWidth} />
                    )}
                    {tile.kind === "dnDiag" && (
                      <line x1={0} y1={0} x2={s} y2={s} stroke={tile.fg} strokeWidth={tile.strokeWidth} />
                    )}
                    {tile.kind === "upDiag" && (
                      <line x1={0} y1={s} x2={s} y2={0} stroke={tile.fg} strokeWidth={tile.strokeWidth} />
                    )}
                    {tile.kind === "grid" && (
                      <path d={`M ${s} 0 L 0 0 0 ${s}`} fill="none" stroke={tile.fg} strokeWidth={tile.strokeWidth} />
                    )}
                    {tile.kind === "check" && (
                      <>
                        <rect x={0} y={0} width={s / 2} height={s / 2} fill={tile.fg} />
                        <rect x={s / 2} y={s / 2} width={s / 2} height={s / 2} fill={tile.fg} />
                      </>
                    )}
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
              const prstPath = buildPresetShapePath(el.presetGeometry, el.adjust, w, h);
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
        {el.previewShapes.map((shape) => renderSlideElement(shape, slideBg, mediaUrls, onJumpSlide))}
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

export function renderSlideElement(
  el: SlideElement,
  slideBg: Fill | undefined,
  mediaUrls: Record<string, string>,
  onJumpSlide?: (slideIdx: number) => void,
): React.ReactNode {
  switch (el.type) {
    case "text":
    case "shape":
      return renderShapeOrTextElement(el, slideBg, mediaUrls, onJumpSlide);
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
      return renderGroupElement(el, slideBg, mediaUrls, onJumpSlide);
    case "passthrough":
      return renderPassthroughElement(el, slideBg, mediaUrls, onJumpSlide);
    default:
      return null;
  }
}

/**
 * PRV-VIEW · BR-PRV-DATA-001
 * PPTX 单页幻灯片只读合成器：严格按 background → decorations → elements 叠放顺序渲染，不暴露任何编辑控件。
 */
export function PptxSlideView({
  slide,
  size,
  mediaUrls,
  scale = 1,
  interactive = true,
  onJumpSlide,
}: {
  slide: Slide;
  size: SlideSize;
  mediaUrls: Record<string, string>;
  /** 相对于幻灯片原始 96dpi 像素尺寸的缩放倍数 */
  scale?: number;
  /** 缩略图模式设为 false 禁用内部指针与选中，提升滚动性能 */
  interactive?: boolean;
  onJumpSlide?: (slideIdx: number) => void;
}) {
  const logicalW = Math.max(320, emuToPx(size.cx));
  const logicalH = Math.max(180, emuToPx(size.cy));
  const scaledW = Math.round(logicalW * scale);
  const scaledH = Math.round(logicalH * scale);

  return (
    <div
      className="pptx-slide-viewport"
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
            renderSlideElement(dec, slide.background, mediaUrls, onJumpSlide),
          )}

        {/* 幻灯片正文元素层 */}
        {slide.elements.map((el) =>
          renderSlideElement(el, slide.background, mediaUrls, onJumpSlide),
        )}
      </div>
    </div>
  );
}
