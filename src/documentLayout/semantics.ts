import type { PageSetupMeta, WatermarkStyle } from "../services/docService";

export interface PageObjectRun {
  text: string;
  field?: "page" | "totalPages" | "date" | null;
  bold: boolean;
  italic: boolean;
  underline?: boolean;
  fontFamily?: string | null;
  fontSizePt?: number | null;
  colorHex?: string | null;
  /** 当为 true 时代表制表位分栏符（同一行实现左文右码或左/中/右三栏）。 */
  tab?: boolean;
}
export interface PageObjectParagraph {
  align?: string | null;
  runs: PageObjectRun[];
}

export interface HeaderFooterContent {
  part: string;
  text: string;
  pageNumber: boolean;
  watermark: string | null;
  watermarkStyle?: WatermarkStyle | null;
  paragraphs?: PageObjectParagraph[];
  align?: "left" | "center" | "right";
  bold?: boolean;
  italic?: boolean;
  colorHex?: string | null;
  borderRule?: boolean;
}
export interface HeaderFooterVariants {
  default: HeaderFooterContent | null;
  first: HeaderFooterContent | null;
  even: HeaderFooterContent | null;
}
export type SectionSettings = Pick<
  PageSetupMeta,
  | "paperSize"
  | "orientation"
  | "marginTopMm"
  | "marginRightMm"
  | "marginBottomMm"
  | "marginLeftMm"
  | "columns"
>;
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-038
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SectionSettings | out=NormalizedSectionSettings | does_not=own_decision
 */
export function sectionSettings(p: SectionSettings): SectionSettings {
  return {
    paperSize: p.paperSize,
    orientation: p.orientation,
    marginTopMm: p.marginTopMm,
    marginRightMm: p.marginRightMm,
    marginBottomMm: p.marginBottomMm,
    marginLeftMm: p.marginLeftMm,
    columns: p.columns,
  };
}
export type PageNumberPlacement =
  | "none"
  | "footer-left"
  | "footer-center"
  | "footer-right"
  | "footer-outside"
  | "footer-inside"
  | "footer-below-center"
  | "header-left"
  | "header-center"
  | "header-right"
  | "header-outside"
  | "header-inside";

export interface PageNumberStyle {
  fontFamily?: string | null;
  fontSizePt?: number | null;
  bold?: boolean;
  italic?: boolean;
  colorHex?: string | null;
}

export interface PageNumberRule {
  enabled: boolean;
  placement: PageNumberPlacement;
  template: string;
  skipFirstPage: boolean;
  style?: PageNumberStyle;
}

export interface ResolvedPageNumberSlot {
  zone: "header" | "footer";
  align: "left" | "center" | "right";
  separateLine: boolean;
}

/** 声明式解析某页的自动页码落点（支持奇偶页自动外侧/内侧镜像、独立底行与首页跳过）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-037
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageNumberRuleAndPageContext | out=PageNumberSlotValue | does_not=own_decision
 */
export function resolvePageNumberSlot(
  rule: PageNumberRule | null | undefined,
  ctx: { pageNumber: number; isFirstPage: boolean },
): ResolvedPageNumberSlot | null {
  if (!rule || !rule.enabled || rule.placement === "none") return null;
  if (rule.skipFirstPage && ctx.isFirstPage) return null;
  const isOdd = ctx.pageNumber % 2 !== 0;
  switch (rule.placement) {
    case "footer-left":
      return { zone: "footer", align: "left", separateLine: false };
    case "footer-center":
      return { zone: "footer", align: "center", separateLine: false };
    case "footer-right":
      return { zone: "footer", align: "right", separateLine: false };
    case "footer-outside":
      return { zone: "footer", align: isOdd ? "right" : "left", separateLine: false };
    case "footer-inside":
      return { zone: "footer", align: isOdd ? "left" : "right", separateLine: false };
    case "footer-below-center":
      return { zone: "footer", align: "center", separateLine: true };
    case "header-left":
      return { zone: "header", align: "left", separateLine: false };
    case "header-center":
      return { zone: "header", align: "center", separateLine: false };
    case "header-right":
      return { zone: "header", align: "right", separateLine: false };
    case "header-outside":
      return { zone: "header", align: isOdd ? "right" : "left", separateLine: false };
    case "header-inside":
      return { zone: "header", align: isOdd ? "left" : "right", separateLine: false };
    default:
      return null;
  }
}

export interface LayoutSection {
  id: string;
  startIndex: number;
  endIndex: number | null;
  settings: SectionSettings;
  pageWidth: number;
  pageHeight: number;
  columnGap?: number | null;
  columnWidths?: number[] | null;
  headerDistance: number;
  footerDistance: number;
  titlePage: boolean;
  /** W-1：区分「用户/上游显式设置 titlePage（含显式 false）」与默认未设置，防止封面页覆写用户显式关闭。 */
  titlePageExplicit?: boolean;
  startType: string;
  pageNumberStart: number | null;
  pageNumberFormat: string;
  pageNumberRule?: PageNumberRule | null;
  headers: HeaderFooterVariants;
  footers: HeaderFooterVariants;
}
export interface DocumentTypography {
  fontFamily: string;
  fontSizePt: number;
  color: string;
  lineSpacing: number;
  lineRule: string;
  lineRawTwips?: number | null;
  spaceBeforeTwips: number;
  spaceAfterTwips: number;
}
export interface DocumentLayoutMetadata {
  schemaVersion: 1;
  typography?: DocumentTypography;
  evenAndOddHeaders: boolean;
  sections: LayoutSection[];
  sourceAnchors?: Record<string, number>;
}
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-036
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TwipsValue | out=PixelsValue | does_not=own_decision
 */
export const twipsToPx = (n: number): number => n / 15;
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-035
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentLayoutMetadata | out=ValidatedLayoutContract | does_not=own_decision
 */
export function assertLayout(layout: DocumentLayoutMetadata): void {
  if (
    layout.schemaVersion !== 1 ||
    !layout.sections.length ||
    new Set(layout.sections.map((s) => s.id)).size !== layout.sections.length ||
    layout.sections.some(
      (s) =>
        !Number.isFinite(s.pageWidth) ||
        s.pageWidth <= 0 ||
        !Number.isFinite(s.pageHeight) ||
        s.pageHeight <= 0 ||
        Object.keys(s.settings).some(
          (key) =>
            ![
              "paperSize",
              "orientation",
              "marginTopMm",
              "marginRightMm",
              "marginBottomMm",
              "marginLeftMm",
              "columns",
            ].includes(key),
        ),
    )
  ) {
    throw new Error(
      "DOC_LAYOUT_INVALID: 页面元数据版本或分节结构无效，未自动重置文档",
    );
  }
}
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-034
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentLayoutMetadataAndSourceIndex | out=LayoutSection | does_not=own_decision
 */
export function sectionForSource(
  layout: DocumentLayoutMetadata,
  index: number,
): LayoutSection {
  assertLayout(layout);
  return (
    layout.sections.find(
      (s) =>
        index >= s.startIndex && (s.endIndex === null || index <= s.endIndex),
    ) ?? layout.sections[0]
  );
}
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-033
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocLikeNode | out=LeadingCoverPageBoolean | does_not=own_decision
 */
export function hasLeadingStandaloneCoverPage(docLike: unknown): boolean {
  if (!docLike || typeof docLike !== "object") return false;
  const maybePm = docLike as {
    childCount?: number;
    child?: (idx: number) => { type?: { name?: string }; attrs?: Record<string, unknown> };
  };
  if (typeof maybePm.childCount === "number" && maybePm.childCount > 0 && typeof maybePm.child === "function") {
    const first = maybePm.child(0);
    return first?.type?.name === "coverPage" && first.attrs?.breakAfter !== false;
  }
  const maybeJson = docLike as { content?: Array<{ type?: string; attrs?: Record<string, unknown> }> };
  if (Array.isArray(maybeJson.content) && maybeJson.content.length > 0) {
    const first = maybeJson.content[0];
    return first?.type === "coverPage" && first.attrs?.breakAfter !== false;
  }
  return false;
}

/**
 * W-1 单一真值判定：解析首节最终生效的「首页不同 (`titlePage`)」布尔值。
 * - 若显式指定了 `explicitTitlePage`（`true` 或 `false`），严格尊重显式值，绝不覆写；
 * - 若未显式指定（`undefined`），首块为独立封面页时默认返回 `true`，否则返回 `false`。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-032
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocLikeNodeAndExplicitTitlePage | out=EffectiveTitlePageBoolean | does_not=own_decision
 */
export function resolveEffectiveFirstPageTitlePg(
  docLike: unknown,
  explicitTitlePage: boolean | undefined,
): boolean {
  if (typeof explicitTitlePage === "boolean") return explicitTitlePage;
  return hasLeadingStandaloneCoverPage(docLike);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-031
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LayoutSectionAndPagePosition | out=HeaderFooterVariantKey | does_not=own_decision
 */
export function pageVariant(
  section: LayoutSection,
  first: boolean,
  pageNumber: number,
  evenOdd: boolean,
): keyof HeaderFooterVariants {
  return section.titlePage && first
    ? "first"
    : evenOdd && pageNumber % 2 === 0
      ? "even"
      : "default";
}
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-030
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageSetupMetaAndSectionVariant | out=ProjectedPageSetup | does_not=own_decision
 */
export function projectPageSetup(
  ps: PageSetupMeta,
  sectionId?: string,
  variant: keyof HeaderFooterVariants = "default",
): PageSetupMeta {
  if (!ps.layout) return ps;
  assertLayout(ps.layout);
  const section =
    ps.layout.sections.find((s) => s.id === sectionId) ?? ps.layout.sections[0];
  return {
    ...section.settings,
    pageColor: ps.pageColor,
    headerText: section.headers[variant]?.text ?? null,
    footerText: section.footers[variant]?.text ?? null,
    showPageNumber: section.footers[variant]?.pageNumber ?? false,
    showHeaderPageNumber: section.headers[variant]?.pageNumber ?? false,
    watermark: section.headers[variant]?.watermark ?? section.footers[variant]?.watermark ?? null,
    watermarkStyle:
      section.headers[variant]?.watermarkStyle ??
      section.footers[variant]?.watermarkStyle ??
      null,
    titlePage: section.titlePage,
    evenAndOddHeaders: ps.layout.evenAndOddHeaders,
    pageNumberStart: section.pageNumberStart,
    pageNumberFormat: section.pageNumberFormat,
    headerAlign: section.headers[variant]?.align ?? ps.headerAlign,
    footerAlign: section.footers[variant]?.align ?? ps.footerAlign,
    headerBold: section.headers[variant]?.bold ?? ps.headerBold,
    footerBold: section.footers[variant]?.bold ?? ps.footerBold,
    headerItalic: section.headers[variant]?.italic ?? ps.headerItalic,
    footerItalic: section.footers[variant]?.italic ?? ps.footerItalic,
    headerColorHex: section.headers[variant]?.colorHex ?? ps.headerColorHex ?? null,
    footerColorHex: section.footers[variant]?.colorHex ?? ps.footerColorHex ?? null,
    headerBorderRule: section.headers[variant]?.borderRule ?? ps.headerBorderRule,
    footerBorderRule: section.footers[variant]?.borderRule ?? ps.footerBorderRule,
    headerDistanceMm: Number(((section.headerDistance / 1440) * 25.4).toFixed(1)),
    footerDistanceMm: Number(((section.footerDistance / 1440) * 25.4).toFixed(1)),
    pageNumberRule: section.pageNumberRule ?? ps.pageNumberRule ?? null,
  };
}
/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-030
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002
 * boundary: in=sessionPageSetupSectionIdAndSettingsPatch | out=versionedSectionSettings | does_not=write_document_or_change_block_ids
 */
export function updateSectionSettings(
  ps: PageSetupMeta,
  sectionId: string | undefined,
  patch: Partial<PageSetupMeta>,
  target: { variant?: keyof HeaderFooterVariants; scope?: "shared" | "section" } = {},
): PageSetupMeta {
  if (!ps.layout) return { ...ps, ...patch };
  assertLayout(ps.layout);
  const id = sectionId ?? ps.layout.sections[0].id;
  const variant = target.variant ?? "default";
  const next: PageSetupMeta = {
    ...ps,
    ...(patch.pageColor !== undefined ? { pageColor: patch.pageColor } : {}),
    layout: {
      ...ps.layout,
      evenAndOddHeaders: patch.evenAndOddHeaders ?? ps.layout.evenAndOddHeaders,
      sections: ps.layout.sections.map((s) => {
        if (s.id !== id) return s;
        const content = (
          old: HeaderFooterContent | null,
          text: string | null | undefined,
          pageNumber = old?.pageNumber ?? false,
          explicitParagraphs?: PageObjectParagraph[] | null,
        ): HeaderFooterContent => {
          const value = text !== undefined ? text ?? "" : old?.text ?? "";
          let paragraphs = explicitParagraphs !== undefined
            ? (explicitParagraphs ?? undefined)
            : old?.paragraphs;
          if (explicitParagraphs === undefined && paragraphs && value !== old?.text) {
            if (!value && !pageNumber) {
              paragraphs = undefined;
            } else if (/\{(?:PAGE|NUMPAGES|DATE)\}/.test(value)) {
              // 用户显式设置了含域模板的页眉/页脚或页码样式，以新文本模板为准，不再被旧 paragraphs 遮蔽
              paragraphs = undefined;
            } else {
              const candidates = paragraphs.flatMap(p => p.runs).filter(r => !r.field && r.text.trim() === old?.text);
              if (candidates.length === 1 && old?.text) {
                paragraphs = paragraphs.map(p => ({ ...p, runs: p.runs.map(r => r === candidates[0] ?
                  { ...r, text: r.text.replace(old.text, value) } : r) }));
              } else if (!old?.text && value) {
                paragraphs = [...paragraphs, { runs: [{ text: value, bold: false, italic: false }] }];
              }
            }
          }
          if (explicitParagraphs === undefined && paragraphs && pageNumber !== old?.pageNumber) {
            paragraphs = pageNumber
              ? [...paragraphs, { runs: [{ text: "", field: "page", bold: false, italic: false }] }]
              : paragraphs.map(p => ({ ...p, runs: p.runs.filter(r => r.field !== "page") })).filter(p => p.runs.length);
          }
          return { part: old?.part ?? "", text: value, pageNumber, watermark: old?.watermark ?? null,
            ...(paragraphs ? { paragraphs } : {}) };
        };
        const sizes: Record<string, [number, number]> = {
          A4: [11906, 16838],
          A3: [16838, 23811],
          A5: [8391, 11906],
          Letter: [12240, 15840],
          Legal: [12240, 20160],
        };
        let [width, height] = patch.paperSize
          ? (sizes[patch.paperSize] ?? [s.pageWidth, s.pageHeight])
          : [s.pageWidth, s.pageHeight];
        const orientation = patch.orientation ?? s.settings.orientation;
        if ((patch.paperSize !== undefined || patch.orientation !== undefined) &&
          ((orientation === "landscape" && width < height) ||
           (orientation === "portrait" && width > height)))
          [width, height] = [height, width];
        return {
          ...s,
          pageWidth: width,
          pageHeight: height,
          settings: sectionSettings({ ...s.settings, ...patch }),
          columnWidths: patch.columns !== undefined && patch.columns !== s.settings.columns
            ? null : s.columnWidths,
          titlePage: patch.titlePage ?? s.titlePage,
          ...(patch.titlePage !== undefined ? { titlePageExplicit: true } : {}),
          headerDistance:
            patch.headerDistanceMm !== undefined && Number.isFinite(patch.headerDistanceMm)
              ? Math.round((Math.max(5, Math.min(40, patch.headerDistanceMm)) / 25.4) * 1440)
              : s.headerDistance,
          footerDistance:
            patch.footerDistanceMm !== undefined && Number.isFinite(patch.footerDistanceMm)
              ? Math.round((Math.max(5, Math.min(40, patch.footerDistanceMm)) / 25.4) * 1440)
              : s.footerDistance,
          pageNumberStart: patch.pageNumberStart !== undefined ? patch.pageNumberStart : s.pageNumberStart,
          pageNumberFormat: patch.pageNumberFormat ?? s.pageNumberFormat,
          pageNumberRule: patch.pageNumberRule !== undefined ? patch.pageNumberRule : s.pageNumberRule,
          headers:
            patch.headerText !== undefined ||
            patch.headerParagraphs !== undefined ||
            patch.watermark !== undefined ||
            patch.watermarkStyle !== undefined ||
            patch.showHeaderPageNumber !== undefined ||
            patch.headerAlign !== undefined ||
            patch.headerBold !== undefined ||
            patch.headerItalic !== undefined ||
            patch.headerColorHex !== undefined ||
            patch.headerBorderRule !== undefined
              ? {
                  ...s.headers,
                  [variant]: {
                    ...content(
                      s.headers[variant],
                      patch.headerText,
                      patch.showHeaderPageNumber ?? s.headers[variant]?.pageNumber,
                      patch.headerParagraphs,
                    ),
                    watermark:
                      patch.watermark !== undefined
                        ? patch.watermark
                        : (s.headers[variant]?.watermark ?? null),
                    watermarkStyle:
                      patch.watermarkStyle !== undefined
                        ? patch.watermarkStyle
                        : (s.headers[variant]?.watermarkStyle ?? null),
                    align: patch.headerAlign !== undefined ? patch.headerAlign : s.headers[variant]?.align,
                    bold: patch.headerBold !== undefined ? patch.headerBold : s.headers[variant]?.bold,
                    italic: patch.headerItalic !== undefined ? patch.headerItalic : s.headers[variant]?.italic,
                    colorHex: patch.headerColorHex !== undefined ? patch.headerColorHex : s.headers[variant]?.colorHex,
                    borderRule: patch.headerBorderRule !== undefined ? patch.headerBorderRule : s.headers[variant]?.borderRule,
                  },
                }
              : s.headers,
          footers:
            patch.footerText !== undefined ||
            patch.footerParagraphs !== undefined ||
            patch.showPageNumber !== undefined ||
            patch.footerAlign !== undefined ||
            patch.footerBold !== undefined ||
            patch.footerItalic !== undefined ||
            patch.footerColorHex !== undefined ||
            patch.footerBorderRule !== undefined
              ? {
                  ...s.footers,
                  [variant]: {
                    ...content(
                      s.footers[variant],
                      patch.footerText,
                      patch.showPageNumber ??
                        s.footers[variant]?.pageNumber ??
                        false,
                      patch.footerParagraphs,
                    ),
                    align: patch.footerAlign !== undefined ? patch.footerAlign : s.footers[variant]?.align,
                    bold: patch.footerBold !== undefined ? patch.footerBold : s.footers[variant]?.bold,
                    italic: patch.footerItalic !== undefined ? patch.footerItalic : s.footers[variant]?.italic,
                    colorHex: patch.footerColorHex !== undefined ? patch.footerColorHex : s.footers[variant]?.colorHex,
                    borderRule: patch.footerBorderRule !== undefined ? patch.footerBorderRule : s.footers[variant]?.borderRule,
                  },
                }
              : s.footers,
        };
      }),
    },
  };
  const before = ps.layout.sections.find((section) => section.id === id),
    after = next.layout!.sections.find((section) => section.id === id);
  if (before && after && target.scope !== "section")
    for (const kind of ["headers", "footers"] as const) {
      const part = before[kind][variant]?.part,
        replacement = after[kind][variant];
      if (!part || !replacement || replacement === before[kind][variant])
        continue;
      next.layout!.sections = next.layout!.sections.map((section) => ({
        ...section,
        [kind]: Object.fromEntries(
          Object.entries(section[kind]).map(([variant, content]) => [
            variant,
            content?.part === part ? { ...replacement } : content,
          ]),
        ) as unknown as HeaderFooterVariants,
      }));
    }
  return next;
}

/** Rebase source indices at the save boundary without replacing edited content or blockId. */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-029
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SavedHtmlAndLayoutMetadata | out=HtmlWithSourceAnchors | does_not=own_decision
 */
export function htmlWithSavedSourceAnchors(
  html: string,
  layout?: DocumentLayoutMetadata,
): string {
  if (!layout?.sourceAnchors) return html;
  const parsed = new DOMParser().parseFromString(html, "text/html");
  parsed.querySelectorAll("[data-block-id]").forEach((el) => {
    const index = layout.sourceAnchors?.[el.getAttribute("data-block-id")!];
    if (index !== undefined) el.setAttribute("data-docx-index", String(index));
    else el.removeAttribute("data-docx-index");
  });
  return parsed.body.innerHTML;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-028
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageNumberAndFormatName | out=FormattedPageNumberText | does_not=own_decision
 */
export function formatPageNumber(number: number, format: string): string {
  if (format === "upperRoman" || format === "lowerRoman") {
    if (number < 1 || number > 3999) return String(number);
    const values: [number, string][] = [
      [1000, "M"],
      [900, "CM"],
      [500, "D"],
      [400, "CD"],
      [100, "C"],
      [90, "XC"],
      [50, "L"],
      [40, "XL"],
      [10, "X"],
      [9, "IX"],
      [5, "V"],
      [4, "IV"],
      [1, "I"],
    ];
    let text = "",
      n = number;
    for (const [value, label] of values)
      while (n >= value) {
        text += label;
        n -= value;
      }
    return format === "lowerRoman" ? text.toLowerCase() : text;
  }
  if (format === "upperLetter" || format === "lowerLetter") {
    let text = "",
      n = number;
    while (n > 0) {
      n--;
      text = String.fromCharCode(65 + (n % 26)) + text;
      n = Math.floor(n / 26);
    }
    return format === "lowerLetter" ? text.toLowerCase() : text;
  }
  return format === "decimalZero"
    ? String(number).padStart(2, "0")
    : String(number);
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-036
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=orderedBlockSectionEndMarksAndSectionMetadata | out=currentSectionIdsOrBoundaryConflict | does_not=assign_section_from_moved_paragraph_provenance
 */
export function sectionsForBlockMarks(
  layout: DocumentLayoutMetadata,
  marks: Array<{ sectionEnd?: string | null }>,
): string[] {
  let section = 0;
  const seen = new Set<string>();
  const ids = marks.map((mark) => {
    const id = layout.sections[section]?.id;
    if (!id) throw new Error("DOC_LAYOUT_BOUNDARY_CONFLICT: 分节边界顺序无效");
    if (mark.sectionEnd) {
      if (
        mark.sectionEnd !== id ||
        seen.has(id) ||
        section >= layout.sections.length - 1
      )
        throw new Error("DOC_LAYOUT_BOUNDARY_CONFLICT: 分节边界被复制或重排");
      seen.add(id);
      section++;
    }
    return id;
  });
  if (seen.size !== layout.sections.length - 1)
    throw new Error("DOC_LAYOUT_BOUNDARY_CONFLICT: 分节边界已缺失，正文已保留");
  return ids;
}
