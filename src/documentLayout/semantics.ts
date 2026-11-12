import type { PageSetupMeta } from "../services/docService";

export interface PageObjectRun {
  text: string;
  field?: "page" | "totalPages" | null;
  bold: boolean;
  italic: boolean;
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
  paragraphs?: PageObjectParagraph[];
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
  startType: string;
  pageNumberStart: number | null;
  pageNumberFormat: string;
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
export const twipsToPx = (n: number): number => n / 15;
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
    titlePage: section.titlePage,
    evenAndOddHeaders: ps.layout.evenAndOddHeaders,
    pageNumberStart: section.pageNumberStart,
    pageNumberFormat: section.pageNumberFormat,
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
        ): HeaderFooterContent => {
          const value = text !== undefined ? text ?? "" : old?.text ?? "";
          let paragraphs = old?.paragraphs;
          if (paragraphs && value !== old?.text) {
            const candidates = paragraphs.flatMap(p => p.runs).filter(r => !r.field && r.text.trim() === old?.text);
            if (candidates.length === 1 && old?.text) {
              paragraphs = paragraphs.map(p => ({ ...p, runs: p.runs.map(r => r === candidates[0] ?
                { ...r, text: r.text.replace(old.text, value) } : r) }));
            } else if (!old?.text && value) {
              paragraphs = [...paragraphs, { runs: [{ text: value, bold: false, italic: false }] }];
            }
          }
          if (paragraphs && pageNumber !== old?.pageNumber) {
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
          pageNumberStart: patch.pageNumberStart !== undefined ? patch.pageNumberStart : s.pageNumberStart,
          pageNumberFormat: patch.pageNumberFormat ?? s.pageNumberFormat,
          headers:
            patch.headerText !== undefined || patch.watermark !== undefined || patch.showHeaderPageNumber !== undefined
              ? {
                  ...s.headers,
                  [variant]: {
                    ...content(s.headers[variant], patch.headerText, patch.showHeaderPageNumber ?? s.headers[variant]?.pageNumber),
                    watermark:
                      patch.watermark !== undefined
                        ? patch.watermark
                        : (s.headers[variant]?.watermark ?? null),
                  },
                }
              : s.headers,
          footers:
            patch.footerText !== undefined || patch.showPageNumber !== undefined
              ? {
                  ...s.footers,
                  [variant]: content(
                    s.footers[variant],
                    patch.footerText,
                    patch.showPageNumber ??
                      s.footers[variant]?.pageNumber ??
                      false,
                  ),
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
