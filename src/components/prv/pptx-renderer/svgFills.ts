import type { Fill } from "../pptx-parser/types";

export interface ShadowSpec {
  dist?: number;
  dirDeg?: number;
  blurRad?: number;
  color: string;
  inner?: boolean;
}

export interface GlowSpec {
  color: string;
  radius: number;
}

const EMU_PER_PX = 9525;

function emuToPxLocal(emu: number | undefined): number {
  if (!emu || !Number.isFinite(emu)) return 0;
  return emu / EMU_PER_PX;
}

/**
 * Compute exact SVG radialGradient (cx, cy, r) from OOXML <a:fillToRect l/t/r/b>.
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-062
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=RadialGradientFill | out=SvgGradientAttributes | does_not=own_decision
 */
export function computeRadialGradientAttrs(fillTo?: {
  l: number;
  t: number;
  r: number;
  b: number;
}): { cx: string; cy: string; r: string } {
  if (!fillTo) {
    return { cx: "50%", cy: "50%", r: "65%" };
  }
  const cxNum = Math.max(0, Math.min(1, (fillTo.l + (1 - fillTo.r)) / 2));
  const cyNum = Math.max(0, Math.min(1, (fillTo.t + (1 - fillTo.b)) / 2));
  // Distance to farthest corner of [0,1]x[0,1] ensures smooth coverage to edges
  const dx = Math.max(cxNum, 1 - cxNum);
  const dy = Math.max(cyNum, 1 - cyNum);
  const radius = Math.max(0.5, Math.hypot(dx, dy));
  return {
    cx: `${(cxNum * 100).toFixed(1)}%`,
    cy: `${(cyNum * 100).toFixed(1)}%`,
    r: `${(radius * 100).toFixed(1)}%`,
  };
}

/**
 * Calibrated CSS drop-shadow for OOXML <a:outerShdw>:
 * - Preserves sub-pixel (dx, dy) along dirDeg
 * - Scales OOXML blurRad by 0.5 to match CSS Gaussian std-dev perception in PowerPoint
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-063
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=OuterShadowSpec | out=OuterShadowCssOrUndefined | does_not=own_decision
 */
export function buildOuterShadowCss(shadow?: ShadowSpec): string | undefined {
  if (!shadow || shadow.inner) return undefined;
  const distPx = emuToPxLocal(shadow.dist);
  const rad = ((shadow.dirDeg ?? 0) * Math.PI) / 180;
  const dx = (distPx * Math.cos(rad)).toFixed(2);
  const dy = (distPx * Math.sin(rad)).toFixed(2);
  const blur = Math.max(0.5, emuToPxLocal(shadow.blurRad) * 0.5).toFixed(2);
  return `drop-shadow(${dx}px ${dy}px ${blur}px ${shadow.color})`;
}

/**
 * Calibrated CSS drop-shadow for OOXML <a:glow>.
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-064
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=GlowSpec | out=GlowCssOrUndefined | does_not=own_decision
 */
export function buildGlowCss(glow?: GlowSpec): string | undefined {
  if (!glow || !glow.radius) return undefined;
  const blur = Math.max(1, emuToPxLocal(glow.radius) * 0.6).toFixed(2);
  return `drop-shadow(0 0 ${blur}px ${glow.color})`;
}

/**
 * Combine outer shadow and glow into a single CSS filter string.
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-065
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=ShadowAndGlowSpecs | out=EffectFilterCssOrUndefined | does_not=own_decision
 */
export function buildElementEffectFilter(
  shadow?: ShadowSpec,
  glow?: GlowSpec,
): string | undefined {
  const parts: string[] = [];
  const sh = buildOuterShadowCss(shadow);
  if (sh) parts.push(sh);
  const gl = buildGlowCss(glow);
  if (gl) parts.push(gl);
  return parts.length ? parts.join(" ") : undefined;
}

/**
 * Compute SVG <filter> parameters for OOXML <a:innerShdw>.
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-066
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=InnerShadowSpec | out=InnerShadowFilterSpec | does_not=own_decision
 */
export function computeInnerShadowFilterSpec(shadow?: ShadowSpec): {
  dx: number;
  dy: number;
  stdDeviation: number;
  floodColor: string;
} | null {
  if (!shadow || !shadow.inner) return null;
  const distPx = emuToPxLocal(shadow.dist);
  const rad = ((shadow.dirDeg ?? 45) * Math.PI) / 180;
  return {
    dx: Number((distPx * Math.cos(rad)).toFixed(2)),
    dy: Number((distPx * Math.sin(rad)).toFixed(2)),
    stdDeviation: Number(Math.max(0.5, emuToPxLocal(shadow.blurRad) * 0.5).toFixed(2)),
    floodColor: shadow.color,
  };
}

/**
 * Calibrated CSS text-shadow for OOXML run <a:outerShdw> (using actual dist & dirDeg).
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-067
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=TextShadowSpec | out=TextShadowCssOrUndefined | does_not=own_decision
 */
export function buildTextShadowCss(shadow?: ShadowSpec): string | undefined {
  if (!shadow) return undefined;
  const distPx = emuToPxLocal(shadow.dist);
  const rad = ((shadow.dirDeg ?? 45) * Math.PI) / 180;
  const dx = (distPx * Math.cos(rad)).toFixed(2);
  const dy = (distPx * Math.sin(rad)).toFixed(2);
  const blur = Math.max(0.5, emuToPxLocal(shadow.blurRad) * 0.5).toFixed(2);
  return `${dx}px ${dy}px ${blur}px ${shadow.color}`;
}

export interface PatternTileSpec {
  size: number;
  bg: string;
  fg: string;
  kind: "dots" | "horz" | "vert" | "dnDiag" | "upDiag" | "grid" | "check";
  strokeWidth: number;
}

/**
 * Map OOXML <a:pattFill prst="..."> presets to crisp SVG <pattern> tile specs.
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-068
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=PatternFill | out=PatternTileSpec | does_not=own_decision
 */
export function resolvePatternTileSpec(
  fill: Extract<Fill, { type: "pattern" }>,
): PatternTileSpec {
  const prst = (fill.preset || "").toLowerCase();
  const fg = fill.fg || "#334155";
  const bg = fill.bg || "transparent";

  if (prst.includes("horz")) {
    return { size: 8, bg, fg, kind: "horz", strokeWidth: prst.includes("dk") ? 3 : 1.5 };
  }
  if (prst.includes("vert")) {
    return { size: 8, bg, fg, kind: "vert", strokeWidth: prst.includes("dk") ? 3 : 1.5 };
  }
  if (prst.includes("dndiag")) {
    return { size: 8, bg, fg, kind: "dnDiag", strokeWidth: prst.includes("dk") || prst.includes("wd") ? 2.5 : 1.2 };
  }
  if (prst.includes("updiag")) {
    return { size: 8, bg, fg, kind: "upDiag", strokeWidth: prst.includes("dk") || prst.includes("wd") ? 2.5 : 1.2 };
  }
  if (prst.includes("grid") || prst.includes("cross") || prst.includes("trellis")) {
    return { size: prst.includes("lg") ? 12 : 8, bg, fg, kind: "grid", strokeWidth: 1.2 };
  }
  if (prst.includes("check")) {
    return { size: prst.includes("lg") ? 12 : 8, bg, fg, kind: "check", strokeWidth: 1 };
  }
  // pct5..pct90, dotGrid, dotDmnd, shingle, etc.
  const pctMatch = /^pct(\d+)$/.exec(prst);
  const density = pctMatch ? Number(pctMatch[1]) : 25;
  return {
    size: density >= 50 ? 6 : 8,
    bg,
    fg,
    kind: "dots",
    strokeWidth: density >= 50 ? 2.2 : 1.4,
  };
}
