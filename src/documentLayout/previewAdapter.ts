import { measureBlocks, tableRowFlags } from "./pagination-measure";
import { assignSections, explicitSectionColumnWidths } from "./pagination-sections";
import { planDocumentPages } from "./engine";
import type { Block } from "../docxEngine/types";
import type {
  ParsedDoc,
  SectionInfo,
  HfPartInfo,
} from "../docxEngine/types";
import type {
  DocumentLayoutMetadata,
  HeaderFooterContent,
  HeaderFooterVariants,
} from "./semantics";
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-049
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ParsedDocAndSectionsAndWatermarks | out=PreviewMetadata | does_not=own_decision
 */
export function previewMetadata(
  parsed: ParsedDoc,
  sections: SectionInfo[],
  watermarks: ReadonlyMap<string, string> = new Map(),
): DocumentLayoutMetadata {
  const resolve = (
    rid: string | undefined,
    previous: HeaderFooterContent | null,
    fallback?: HfPartInfo | null,
    fallbackKey = "default",
    fallbackWatermark: string | null = null,
  ): HeaderFooterContent | null => {
    const part = rid ? parsed.hfParts?.[rid] : fallback;
    return rid || fallback
      ? {
          part: rid ?? fallbackKey,
          text: part?.text ?? "",
          pageNumber: part?.hasPageNumber ?? false,
          watermark: rid ? watermarks.get(rid) ?? null : fallbackWatermark,
        }
      : previous;
  };
  let headers: HeaderFooterVariants = {
      default: null,
      first: null,
      even: null,
    },
    footers = { ...headers };
  return {
    schemaVersion: 1,
    evenAndOddHeaders: parsed.evenAndOddHeaders ?? false,
    sections: sections.map((s, i) => {
      const p = s.settings,
        mm = (n: number) => (n / 1440) * 25.4;
      headers = {
        default: resolve(
          s.headerRefs.default,
          headers.default,
          i === 0 && (parsed.headerText || parsed.headerParas?.length || parsed.headerImages?.length || parsed.watermarkText)
            ? {
                text: parsed.headerText ?? "",
                hasPageNumber: parsed.headerHasPageNumber ?? false,
                paras: parsed.headerParas ?? [],
                images: parsed.headerImages ?? undefined,
              }
            : null,
          "__default_header__",
          i === 0 ? parsed.watermarkText ?? null : null,
        ),
        first: resolve(
          s.headerRefs.first,
          headers.first,
          i === 0 ? parsed.headerFirst : null,
          "__first_header__",
        ),
        even: resolve(
          s.headerRefs.even,
          headers.even,
          i === 0 ? parsed.headerEven : null,
          "__even_header__",
        ),
      };
      footers = {
        default: resolve(
          s.footerRefs.default,
          footers.default,
          i === 0 && (parsed.footerText || parsed.footerParas?.length || parsed.footerImages?.length)
            ? {
                text: parsed.footerText ?? "",
                hasPageNumber: parsed.footerHasPageNumber ?? false,
                paras: parsed.footerParas ?? [],
                images: parsed.footerImages ?? undefined,
              }
            : null,
          "__default_footer__",
        ),
        first: resolve(
          s.footerRefs.first,
          footers.first,
          i === 0 ? parsed.footerFirst : null,
          "__first_footer__",
        ),
        even: resolve(
          s.footerRefs.even,
          footers.even,
          i === 0 ? parsed.footerEven : null,
          "__even_footer__",
        ),
      };
      return {
        id: `section-${i}`,
        startIndex: s.firstBlockIndex,
        endIndex: i === sections.length - 1 ? null : s.lastBlockIndex,
        pageWidth: p.pageWidth,
        pageHeight: p.pageHeight,
        columnGap: p.colSpace ?? 720,
        columnWidths: explicitSectionColumnWidths(s),
        headerDistance: p.headerDist ?? 720,
        footerDistance: p.footerDist ?? 720,
        titlePage: s.titlePg,
        startType: s.startType,
        pageNumberStart: s.pageNumberStart ?? null,
        pageNumberFormat: s.pageNumberFmt ?? "decimal",
        headers: { ...headers },
        footers: { ...footers },
        settings: {
          paperSize: "A4",
          orientation: p.orientation,
          marginTopMm: mm(p.marginTop),
          marginRightMm: mm(p.marginRight),
          marginBottomMm: mm(p.marginBottom),
          marginLeftMm: mm(p.marginLeft),
          columns: p.columns,
        },
      };
    }),
  };
}

/**
 * @GOV
 * codes: BR-PRV-DATA-002-RB-PRV-PRV-VIEW-031
 * type: RB
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-002
 * boundary: in=parsedDocxSectionsAndUnscaledRenderedBlocks | out=sharedPageFramesAndSourceFragments | delegate=planMeasuredPages
 */
export function measurePreviewPages(
  doc: {
    parsed: ParsedDoc;
    metadata: DocumentLayoutMetadata;
    sections: SectionInfo[];
  },
  renderedBlocks: Block[],
  el: HTMLElement,
  version: string,
  renderPageObject: (
    part: HeaderFooterContent,
    kind: "header" | "footer",
    number: string,
    total: number,
  ) => string,
  onPlanning?: () => void,
) {
  const origin = el.getBoundingClientRect().top;
  const measured = measureBlocks(el, origin, 1);
  if (
    !measured.blocks.length &&
    renderedBlocks.some((b) => b.runs?.some((r) => r.text?.trim()))
  )
    throw new Error("DOC_LAYOUT_MEASUREMENT_EMPTY: 未取得正文行盒");
  assignSections(measured.blocks, doc.sections);

  const blockByIndex = new Map<number, Block>();
  renderedBlocks.forEach((b, i) => {
    blockByIndex.set(b.docxIndex ?? i, b);
  });

  measured.blocks.forEach((b) => {
    const block = b.docxIndex !== undefined ? blockByIndex.get(b.docxIndex) : undefined;
    if (block?.fieldDisplay?.kind === "pageBreak") {
      b.breakAfter = true;
      b.breakForce = true;
    }
  });
  const layout = planDocumentPages(
    measured.blocks,
    measured.totalHeight,
    version,
    doc.metadata,
    renderPageObject,
    (docxIdx) => {
      const match = blockByIndex.get(docxIdx);
      if (!match) return undefined;
      const styleDisp = match.styleId
        ? doc.parsed.styles.get(match.styleId)?.display
        : undefined;
      const fmt = match.format;
      const rowFlags =
        match.type === "table" && match.originalXml
          ? tableRowFlags(match.originalXml).map((f) => ({
              ...f,
              // PRV 固定页片段按行边界整行落页，避免跨页把 2 行单元格文字与边框腰斩裁切；
              // 超整页单行仍由 sliceWithLineSplit 兜底切分。
              cantSplit: true,
            }))
          : undefined;
      return {
        keepNext: fmt?.keepNext ?? styleDisp?.keepNext,
        keepLines: fmt?.keepLines ?? styleDisp?.keepLines,
        breakBefore: fmt?.pageBreakBefore ?? styleDisp?.pageBreakBefore,
        ...(fmt?.widowControl === false
          ? { widowControl: false as const }
          : {}),
        ...(rowFlags?.length ? { tableRowFlags: rowFlags } : {}),
      };
    },
    onPlanning,
  );
  return {
    frames: layout.pages,
    totalPages: layout.slices.length,
    sourceBlocks: measured.blocks
      .filter((b): b is typeof b & { el: HTMLElement } => Boolean(b.el))
      .map((b) => ({ top: b.top, height: b.height, el: b.el })),
  };
}
