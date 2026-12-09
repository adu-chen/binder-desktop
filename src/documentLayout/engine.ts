import { measurePageObjects, type PageObjectHeights } from "./pageObjects";
import { sliceWithLineSplit } from "./pagination-lines";
import type {
  BlockBox,
  BlockMetaOf,
  PageSlice,
  SectionGeom,
} from "./pagination-types";
import {
  formatPageNumber,
  assertLayout,
  pageVariant,
  twipsToPx,
  type DocumentLayoutMetadata,
  type HeaderFooterContent,
  type LayoutSection,
  type PageNumberRule,
} from "./semantics";

export interface PageFrame {
  index: number;
  section: number;
  number: number;
  displayNumber: string;
  isFirstInSection: boolean;
  pageNumberRule?: PageNumberRule | null;
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  headerDistance: number;
  footerDistance: number;
  header: HeaderFooterContent | null;
  footer: HeaderFooterContent | null;
  slice: PageSlice;
}
export interface PageLayoutResult {
  pages: PageFrame[];
  slices: PageSlice[];
  version: string;
}
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-053
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LayoutSectionAndPageObjectHeights | out=SectionGeometry | does_not=own_decision
 */
export function sectionGeometry(
  s: LayoutSection,
  metrics?: PageObjectHeights,
  evenOdd = false,
): SectionGeom {
  const p = s.settings,
    mm = 96 / 25.4;
  const capacity = (variant: "default" | "first" | "even") =>
    twipsToPx(s.pageHeight) -
    Math.max(
      p.marginTopMm * mm,
      metrics?.[variant].header
        ? twipsToPx(s.headerDistance) + metrics[variant].header
        : 0,
    ) -
    Math.max(
      p.marginBottomMm * mm,
      metrics?.[variant].footer
        ? twipsToPx(s.footerDistance) + metrics[variant].footer
        : 0,
    );
  return {
    contentHeight: capacity("default"),
    firstContentHeight: s.titlePage ? capacity("first") : undefined,
    evenContentHeight: evenOdd ? capacity("even") : undefined,
    pageNumberStart: s.pageNumberStart ?? undefined,
    contentWidth:
      twipsToPx(s.pageWidth) - (p.marginLeftMm + p.marginRightMm) * mm,
    forceBreak: s.startType !== "continuous",
    startType: s.startType as SectionGeom["startType"],
    cols: p.columns,
  };
}
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-052
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentLayoutMetadataAndMetrics | out=SectionGeometryList | does_not=own_decision
 */
export function sectionGeometries(
  metadata: DocumentLayoutMetadata,
  metrics?: PageObjectHeights[],
): SectionGeom[] {
  return metadata.sections.map((section, index, sections) => {
    const geometry = sectionGeometry(section, metrics?.[index], metadata.evenAndOddHeaders);
    const previous = sections[index - 1];
    if (!previous) return { ...geometry, forceBreak: false };
    const changedPaper = previous.pageWidth !== section.pageWidth || previous.pageHeight !== section.pageHeight;
    const startsColumn = section.startType === "nextColumn" &&
      section.settings.columns > 1 && section.settings.columns === previous.settings.columns;
    return {
      ...geometry,
      forceBreak: changedPaper || (!startsColumn && section.startType !== "continuous"),
      ...(startsColumn && !changedPaper ? { colBreakStart: true } : {}),
    };
  });
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-051
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LayoutSection | out=SectionColumnGeometry | does_not=own_decision
 */
export function sectionColumnGeometry(section: LayoutSection) {
  const left = section.settings.marginLeftMm * 96 / 25.4;
  const right = section.settings.marginRightMm * 96 / 25.4;
  const count = Math.max(1, section.settings.columns);
  const gap = twipsToPx(section.columnGap ?? 720);
  const width = (twipsToPx(section.pageWidth) - left - right - (count - 1) * gap) / count;
  return { left, right, count, gap, width };
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-031
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=measuredDocumentBlocksSectionGeometryAndLayoutRevision | out=pageSlicesAndSectionFrames | delegate=sliceWithLineSplit | does_not=write_logical_state
 */
export function planMeasuredPages(
  blocks: BlockBox[],
  geometry: SectionGeom[],
  totalHeight: number,
  version: string,
  metadata?: DocumentLayoutMetadata,
  metaOf?: BlockMetaOf,
  pageObjects?: PageObjectHeights[],
): PageLayoutResult {
  if (metadata) assertLayout(metadata);
  if (
    !geometry.length ||
    geometry.some(
      (g) => !Number.isFinite(g.contentHeight) || g.contentHeight <= 0,
    )
  )
    throw new Error("DOC_LAYOUT_GEOMETRY_INVALID");
  blocks.forEach((b, i) => {
    if (
      i > 0 &&
      !b.lineBoxes?.length &&
      b.height > geometry[b.section ?? 0].contentHeight &&
      !b.floated
    )
      b.breakBefore = true;
  });
  const slices: PageSlice[] = blocks.length
    ? sliceWithLineSplit(blocks, geometry, totalHeight, 1, metaOf)
    : [
        {
          start: 0,
          end: 0,
          section: 0,
          pageNumber: metadata?.sections[0].pageNumberStart ?? 1,
        },
      ];
  return { pages: resolvePageFrames(slices, geometry, metadata, pageObjects), slices, version };
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-039, BR-PRV-DATA-002-RB-ED-ED-EDIT-039
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003, BR-PRV-DATA-002
 * boundary: in=measuredDocumentBlocksAndPageObjectVariants | out=stablePageLayoutResultAndVariantMetrics | does_not=mutate_document_content
 */
export function planDocumentPages(
  blocks: BlockBox[],
  totalHeight: number,
  version: string,
  metadata: DocumentLayoutMetadata,
  renderPageObject?: Parameters<typeof measurePageObjects>[1],
  metaOf?: BlockMetaOf,
  onPlanning?: () => void,
): PageLayoutResult & { metrics: PageObjectHeights[] } {
  if (metadata.sections.some(section => section.columnWidths != null)) {
    throw new Error("DOC_LAYOUT_UNEQUAL_COLUMNS: 当前分页不支持不等宽分栏，原文档分栏设置已保留");
  }
  let metrics = measurePageObjects(metadata, renderPageObject);
  onPlanning?.();
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = planMeasuredPages(blocks.map(block => ({ ...block })),
      sectionGeometries(metadata, metrics), totalHeight, version, metadata, metaOf, metrics);
    const measured = measurePageObjects(metadata, renderPageObject, plan.pages);
    if (JSON.stringify(metrics) === JSON.stringify(measured)) return { ...plan, metrics };
    metrics = measured;
  }
  throw new Error("DOC_LAYOUT_PAGE_OBJECTS_NOT_STABLE: 页眉页脚测量未收敛");
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-050
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageSlicesAndSectionGeomsAndMetadata | out=PageFrameList | does_not=own_decision
 */
export function resolvePageFrames(
  slices: PageSlice[],
  geometry: SectionGeom[],
  metadata?: DocumentLayoutMetadata,
  pageObjects?: PageObjectHeights[],
): PageFrame[] {
  let previous = -1,
    number = 0;
  return slices.map((slice, index): PageFrame => {
    const section = metadata?.sections[slice.section];
    const first = slice.section !== previous;
    number =
      slice.pageNumber ??
      (first && section?.pageNumberStart != null
        ? section.pageNumberStart
        : number + 1);
    previous = slice.section;
    const variant = section
      ? pageVariant(section, first, number, metadata!.evenAndOddHeaders)
      : "default";
    const p = section?.settings,
      mm = 96 / 25.4;
    return {
      index,
      section: slice.section,
      number,
      displayNumber: formatPageNumber(
        number,
        section?.pageNumberFormat ?? "decimal",
      ),
      isFirstInSection: first,
      pageNumberRule: section?.pageNumberRule ?? null,
      width: section
        ? twipsToPx(section.pageWidth)
        : (geometry[slice.section].contentWidth ?? 600),
      height: section
        ? twipsToPx(section.pageHeight)
        : geometry[slice.section].contentHeight,
      left: (p?.marginLeftMm ?? 0) * mm,
      right: (p?.marginRightMm ?? 0) * mm,
      top: Math.max(
        (p?.marginTopMm ?? 0) * mm,
        section && pageObjects?.[slice.section]?.[variant].header
          ? twipsToPx(section.headerDistance) +
              pageObjects[slice.section][variant].header
          : 0,
      ),
      bottom: Math.max(
        (p?.marginBottomMm ?? 0) * mm,
        section && pageObjects?.[slice.section]?.[variant].footer
          ? twipsToPx(section.footerDistance) +
              pageObjects[slice.section][variant].footer
          : 0,
      ),
      headerDistance: section ? twipsToPx(section.headerDistance) : 0,
      footerDistance: section ? twipsToPx(section.footerDistance) : 0,
      header: section?.headers[variant] ?? null,
      footer: section?.footers[variant] ?? null,
      slice,
    };
  });
}

/** Revision ownership for asynchronous resource/measurement work. No document mutation. */
/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-033
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=layoutRevisionAndRequestedPhase | out=acceptedPhaseOrStaleRejection | does_not=write_logical_state
 */
export class LayoutRun {
  private revision = 0;
  state: "WaitingResources" | "Measuring" | "Planning" | "Stable" | "Failed" =
    "WaitingResources";
  begin(): number {
    this.state = "WaitingResources";
    return ++this.revision;
  }
  advance(token: number, state: LayoutRun["state"]): boolean {
    if (token !== this.revision) return false;
    const next: Record<LayoutRun["state"], LayoutRun["state"][]> = {
      WaitingResources: ["Measuring", "Failed"],
      Measuring: ["Planning", "Failed"],
      Planning: ["Measuring", "Stable", "Failed"],
      Stable: [],
      Failed: [],
    };
    if (!next[this.state].includes(state))
      throw new Error(`DOC_LAYOUT_PHASE_INVALID: ${this.state} -> ${state}`);
    this.state = state;
    return true;
  }
  cancel(): void {
    ++this.revision;
    this.state = "WaitingResources";
  }
}
