import type { ParaBorderLine, ParaFormat, StyleDisplay, StyleInfo, TableModel } from "./types";

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-DATA-ED-ED-EDIT-153, BR-ED-DATA-003-DATA-ED-ED-EDIT-153
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=ParsedParaFormatStyleDisplayAndTableModel | out=UnifiedEffectiveStyleAndScopedCssDecls | does_not=mutate_dom_or_pm_state
 */

/**
 * Binder DOCX 样式还原显式策略边界（Policy Layer）：
 * 集中声明 Binder 刻意不同于 Word 的产品取舍，避免策略散落在各组件和 CSS 中隐式覆盖。
 */
export const DOCX_STYLE_RENDER_POLICY = {
  /** 颜色、底纹与边框仅在浅色纸张模式生效，确保深色护眼模式（.ed-dark-page）始终可读。 */
  lightPageScopeSelector: ".editor-paper:not(.ed-dark-page)",
  /**
   * 命名样式表级外观（如 Title 底线、Quote 左竖线、样式底纹）统一由 buildDocxStylesCss 承接，
   * 不拍平写入 ProseMirror 节点的 own 属性，避免保存写回时把样式表规则污染成逐段内联硬覆写。
   */
  flattenNamedStyleBordersToPm: false,
  /** 预览与编辑态统一尊重 w:tblLayout="fixed" 声明的总列宽，不强行压回 100% 正文宽度。 */
  respectFixedTableLayoutWidth: true,
  /** 正文 Normal 样式保留编辑器可读默认字体与字号，非 Normal 命名样式（Title/Heading/Subtitle 等）完整投影字号与字体。 */
  projectFontAndSizeOnlyForNonNormalStyles: true,
} as const;

export type ParaBorderSide = "t" | "r" | "b" | "l";

/** 统一规范化 OOXML 6 位十六进制颜色为 `#RRGGBB`（忽略 `auto` / `none` / 空值）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-449
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=RawOoxmlColorValue | out=NormalizedHexColorOrNull | does_not=own_decision
 */
export function normalizeOoxmlHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, "");
  if (!cleaned || /^auto$/i.test(cleaned) || /^none$/i.test(cleaned)) return null;
  if (/^[0-9a-f]{6}$/i.test(cleaned)) return `#${cleaned.toUpperCase()}`;
  return null;
}

/**
 * 解析段落单侧**直接**边框（仅 own 级别，不读取命名样式表）：
 * - 受 `format.borders` 门控（例如 Callout 内段剥离 `borders` 后不重复透传）；
 * - 供编辑态 PM 节点属性使用，严禁把样式表级边框拍平为节点自有覆写。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-448
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ParagraphFormatAndBorderSide | out=DirectParaBorderLineOrNull | does_not=own_decision
 */
export function resolveDirectParaBorderSide(
  format: ParaFormat | undefined,
  side: ParaBorderSide,
): ParaBorderLine | undefined {
  if (!format || format.borderReset?.includes(side)) return undefined;
  const hasDirect = Boolean(format.borders?.includes(side));
  if (!hasDirect) return undefined;
  const directLine = format.borderLines?.[side];
  if (directLine) return directLine;
  return {
    szPt: format.borderStyle?.szEighths ? format.borderStyle.szEighths / 8 : 0.75,
    color: format.borderStyle?.color,
  };
}

/**
 * 解析段落单侧**最终生效**边框（单一真源级联：`Direct > Named Style (basedOn)`，支持 `borderReset` 显式取消）。
 * 供只读预览与最终样式计算共用。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-447
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ParagraphFormatAndStyleDisplayAndSide | out=EffectiveParaBorderLineOrNull | does_not=own_decision
 */
export function resolveEffectiveParaBorderSide(
  format: ParaFormat | undefined,
  styleDisplay: StyleDisplay | undefined,
  side: ParaBorderSide,
): ParaBorderLine | undefined {
  if (format?.borderReset?.includes(side)) return undefined;
  const direct = resolveDirectParaBorderSide(format, side);
  if (direct) return direct;
  // 兼容仅写入 borderLines 而未写 borders 摘要的解析路径
  const directLineOnly = format?.borders === undefined ? format?.borderLines?.[side] : undefined;
  if (directLineOnly) return directLineOnly;
  return styleDisplay?.borderSides?.[side] ?? undefined;
}

/** 将 `ParaBorderLine` 统一格式化为 CSS 边框值（如 `1pt solid #4F81BD`）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-446
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ParaBorderLineAndFallbackColor | out=BorderCssDeclaration | does_not=own_decision
 */
export function formatParaBorderCss(
  border: ParaBorderLine | null | undefined,
  fallbackColor = "#595959",
): string | undefined {
  if (!border) return undefined;
  const szPt = typeof border.szPt === "number" && Number.isFinite(border.szPt) && border.szPt > 0
    ? border.szPt
    : 0.75;
  const color = normalizeOoxmlHex(border.color) ?? fallbackColor;
  return `${szPt}pt solid ${color}`;
}

/** 解析段落最终生效底纹色（`Direct shadingDisplay > Direct shadingFill > Style shadingFill`）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-445
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ParagraphFormatAndStyleDisplay | out=EffectiveParaShadingOrUndefined | does_not=own_decision
 */
export function resolveEffectiveParaShading(
  format: ParaFormat | undefined,
  styleDisplay: StyleDisplay | undefined,
): string | null {
  return normalizeOoxmlHex(format?.shadingDisplay ?? format?.shadingFill ?? styleDisplay?.shadingFill);
}

/**
 * 统一表格显示宽度计算（预览与编辑共用）：
 * - 百分比表优先 `${widthPct}%`；
 * - 启用 `respectFixedTableLayoutWidth` 且 `fixedLayout && colWidthsTwips` 有效时，保留声明像素总宽；
 * - 其余回落 `"100%"`。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-444
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=TableWidthModel | out=TableWidthCss | does_not=own_decision
 */
export function resolveTableDisplayWidthCss(
  table: Pick<TableModel, "widthPct" | "fixedLayout" | "colWidthsTwips">,
  twipsToPxFn: (twips: number) => number,
): string {
  if (table.widthPct && table.widthPct > 0) return `${table.widthPct}%`;
  if (
    DOCX_STYLE_RENDER_POLICY.respectFixedTableLayoutWidth
    && table.fixedLayout
    && table.colWidthsTwips?.length
  ) {
    const totalTwips = table.colWidthsTwips.reduce((sum, w) => sum + w, 0);
    if (totalTwips > 0) return `${twipsToPxFn(totalTwips)}px`;
  }
  return "100%";
}

function escapeCssQuote(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isQuoteLikeStyleName(name: string | undefined): boolean {
  if (!name) return false;
  return /^(quote|intense quote|block text|blockquote|引用|显著引用)$/i.test(name.trim());
}

export interface StyleDisplayCssProjection {
  /** 仅在浅色纸张模式（`.editor-paper:not(.ed-dark-page)`）生效的声明（字色/边框/底纹）。 */
  lightDecls: string[];
  /** 深浅模式通用的结构排版声明（字号/粗斜/对齐/间距/缩进/修饰）。 */
  sharedDecls: string[];
  /** 是否属于引用块样式（由 blockquote 专用规则承接左竖线与底纹，避免在内部 p 重复）。 */
  isQuoteStyle: boolean;
}

/**
 * 将 `StyleInfo`（已由 `parse-styles.ts` 完成 `basedOn` 链展开）投影为编辑态样式表 CSS 声明。
 * 统一承接字色、粗斜、字号、字体、对齐、四边 `pBdr`（如 Title 底线）、底纹、段距与缩进，
 * 避免把样式表属性拍平写入 ProseMirror 节点的 own 属性。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-443
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=StyleInfo | out=StyleDisplayCssProjection | does_not=own_decision
 */
export function resolveStyleDisplayCssDecls(style: StyleInfo): StyleDisplayCssProjection {
  const lightDecls: string[] = [];
  const sharedDecls: string[] = [];
  const d = style.display;
  const isQuoteStyle = Boolean(d?.borderSides?.l || isQuoteLikeStyleName(style.name));
  if (!d) return { lightDecls, sharedDecls, isQuoteStyle };

  const colorHex = normalizeOoxmlHex(d.color);
  if (colorHex) lightDecls.push(`color:${colorHex}`);

  if (d.italic === true) sharedDecls.push("font-style:italic");
  else if (d.italic === false) sharedDecls.push("font-style:normal");
  if (d.bold === true) sharedDecls.push("font-weight:700");
  else if (d.bold === false) sharedDecls.push("font-weight:400");

  const isNonNormalStyle =
    Boolean(style.headingLevel) ||
    (!style.isDefault && style.styleId.toLowerCase() !== "normal");

  if (
    (!DOCX_STYLE_RENDER_POLICY.projectFontAndSizeOnlyForNonNormalStyles || isNonNormalStyle)
    && typeof d.sizeHalfPoints === "number"
    && d.sizeHalfPoints > 0
  ) {
    sharedDecls.push(`font-size:${(d.sizeHalfPoints / 2).toFixed(1)}pt`);
  }
  if (d.align && d.align !== "left") {
    sharedDecls.push(`text-align:${d.align}`);
  }
  if (d.underline && d.strike) sharedDecls.push("text-decoration:underline line-through");
  else if (d.underline) sharedDecls.push("text-decoration:underline");
  else if (d.strike) sharedDecls.push("text-decoration:line-through");
  if (d.caps === "all") sharedDecls.push("text-transform:uppercase");
  else if (d.caps === "small") sharedDecls.push("font-variant:small-caps");

  // 样式表级段落四边边框（如 Title 底线、双线标题框等；Quote 左竖线交由 blockquote 专用规则避免内段重复）
  const bTop = formatParaBorderCss(d.borderSides?.t);
  const bRight = formatParaBorderCss(d.borderSides?.r);
  const bBottom = formatParaBorderCss(d.borderSides?.b);
  const bLeft = !isQuoteStyle ? formatParaBorderCss(d.borderSides?.l) : undefined;
  if (bTop) lightDecls.push(`border-top:${bTop}`);
  if (bRight) lightDecls.push(`border-right:${bRight}`);
  if (bBottom) lightDecls.push(`border-bottom:${bBottom}`);
  if (bLeft) lightDecls.push(`border-left:${bLeft}`);
  if (bTop && bBottom && (bLeft || bRight)) {
    sharedDecls.push("padding:4px 8px");
  } else if (bBottom) {
    sharedDecls.push("padding-bottom:2px");
  }

  // 非 Quote / 非代码样式的段落底纹
  const isCodeStyle = /^(code|codeblock|sourcecode|verbatim|preformatted)$/i.test(style.styleId);
  const shadingHex = normalizeOoxmlHex(d.shadingFill);
  if (shadingHex && !isQuoteStyle && !isCodeStyle) {
    lightDecls.push(`background-color:${shadingHex}`);
  }

  // 非 Normal 样式的字体、段距与缩进（Quote 的 margin-left 交由 blockquote 规则）
  if (isNonNormalStyle && d.font && !isCodeStyle) {
    sharedDecls.push(`font-family:"${escapeCssQuote(d.font)}",sans-serif`);
  }
  if (isNonNormalStyle) {
    if (typeof d.spaceBeforeTwips === "number" && d.spaceBeforeTwips > 0) {
      sharedDecls.push(`margin-top:${(d.spaceBeforeTwips / 20).toFixed(1)}pt`);
    }
    if (typeof d.spaceAfterTwips === "number" && d.spaceAfterTwips > 0) {
      sharedDecls.push(`margin-bottom:${(d.spaceAfterTwips / 20).toFixed(1)}pt`);
    }
    if (d.lineRule === "exact" && typeof d.lineRawTwips === "number" && d.lineRawTwips > 0) {
      sharedDecls.push(`line-height:${(d.lineRawTwips / 20).toFixed(1)}pt`);
    } else if (typeof d.lineSpacing === "number" && Number.isFinite(d.lineSpacing) && d.lineSpacing > 0) {
      sharedDecls.push(`line-height:${Math.round(d.lineSpacing * 100) / 100}`);
    }
  }
  if (!isQuoteStyle) {
    if (typeof d.indentLeftTwips === "number" && d.indentLeftTwips > 0) {
      sharedDecls.push(`margin-left:${(d.indentLeftTwips / 20).toFixed(1)}pt`);
    }
    if (typeof d.indentRightTwips === "number" && d.indentRightTwips > 0) {
      sharedDecls.push(`margin-right:${(d.indentRightTwips / 20).toFixed(1)}pt`);
    }
    if (typeof d.indentFirstLineTwips === "number" && d.indentFirstLineTwips !== 0) {
      sharedDecls.push(`text-indent:${(d.indentFirstLineTwips / 20).toFixed(1)}pt`);
    }
  }

  return { lightDecls, sharedDecls, isQuoteStyle };
}
