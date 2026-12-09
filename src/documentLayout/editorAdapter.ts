import { measurePageObjects, type PageObjectHeights } from "./pageObjects";
import type { BlockBox } from "./pagination-types";
import { planDocumentPages, planMeasuredPages, sectionGeometries, sectionColumnGeometry, resolvePageFrames, type PageFrame } from "./engine";
import type { DocumentLayoutMetadata } from "./semantics";
export type PageBreakKind = "block" | "paragraph-line" | "table-row";
export interface RenderedFlowFragment {
  pos: number;
  height: number;
  kind: PageBreakKind;
  blockPos: number;
  lineIndex: number;
  lineCount: number;
  rowHeader?: boolean;
}
export interface RenderedFlowBlock {
  blockPos: number;
  endPos?: number;
  forcedLinePositions?: number[];
  kind: "atomic" | "paragraph" | "table";
  fragments: RenderedFlowFragment[];
  sectionId?: string;
  breakBefore?: boolean;
  breakAfter?: boolean;
  keepNext?: boolean;
  keepLines?: boolean;
  widowControl?: boolean;
  tableHeaderSignature?: string;
  tableHeaderRowCount?: number;
  overlayVisualHeight?: number;
}
export interface PageBreak {
  id: string;
  pos: number;
  kind: PageBreakKind;
  fill: number;
  compression?: number;
  blankPage?: boolean;
  tableHeaderRows?: number;
  tableHeaderSignature?: string;
  tablePos?: number;
}
export interface FragmentPlacement {
  from: number;
  to: number;
  inline: boolean;
  dx: number;
  dy: number;
}
export interface PageBreakPlan {
  breaks: PageBreak[];
  lastFill: number;
  lastCompression?: number;
  placements?: FragmentPlacement[];
  pages?: PageFrame[];
  pageObjectMetrics?: PageObjectHeights[];
}
/**
 * Restyle existing pages when the new page objects fit within the same body boundaries.
 * A numbering restart or section/typography change is handled by the shared planner.
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-374
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=PageBreakPlanAndLayouts | out=RefreshedPageObjects | effect=dom | does_not=dirtyDocumentModel
 */
export function refreshPageObjects(
  plan: PageBreakPlan,
  before: DocumentLayoutMetadata,
  after: DocumentLayoutMetadata,
): PageBreakPlan | undefined {
  if (!plan.pages?.length || !plan.pageObjectMetrics) return undefined;
  const geometryInputs = (layout: DocumentLayoutMetadata) => [
    layout.typography,
    layout.evenAndOddHeaders,
    layout.sections.map(({ headers: _h, footers: _f, startIndex: _s, endIndex: _e, pageNumberFormat: _fmt, ...section }) => section),
  ];
  if (JSON.stringify(geometryInputs(before)) !== JSON.stringify(geometryInputs(after))) return undefined;
  const metrics = measurePageObjects(after, undefined, plan.pages);
  const geometry = sectionGeometries(after, metrics);
  if (JSON.stringify(geometry) !== JSON.stringify(sectionGeometries(before, plan.pageObjectMetrics))) return undefined;
  const pages = resolvePageFrames(plan.pages.map(page => page.slice), geometry, after, metrics);
  if (pages.some((page, i) => page.top !== plan.pages![i].top || page.bottom !== plan.pages![i].bottom)) return undefined;
  return { ...plan, pages, pageObjectMetrics: metrics };
}

export interface PaginationFlowPlanner {
  wouldOverflow(height: number): boolean;
  append(block: RenderedFlowBlock): void;
  finish(): PageBreakPlan;
}
/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-032
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=proseMirrorMeasuredFragmentsAndSectionMetadata | out=positionMappedPageBreakPlan | delegate=planMeasuredPages | does_not=mutate_proseMirror_document
 */
export function createPaginationFlowPlanner(
  budget: number,
  metadata?: DocumentLayoutMetadata,
): PaginationFlowPlanner {
  const flow: RenderedFlowBlock[] = [];
  let finished: PageBreakPlan | undefined;
  const calculate = (): PageBreakPlan => {
    if (finished) return finished;
    if (!Number.isFinite(budget) || budget <= 0)
      return { breaks: [], lastFill: 0 };
    let top = 0;
    const fragments: Array<{ top: number; section: number; fragment: RenderedFlowFragment }> =
      [];
    const boxes: BlockBox[] = flow
      .filter((b) => b.fragments.length)
      .map((b) => {
        const start = top;
        const secIdx = Math.max(
          0,
          metadata?.sections.findIndex((s) => s.id === b.sectionId) ?? 0,
        );
        for (const f of b.fragments) {
          fragments.push({ top, section: secIdx, fragment: f });
          top += Math.max(0, Number.isFinite(f.height) ? f.height : 0);
        }
        let offset = 0;
        const lines =
          b.kind === "paragraph"
            ? b.fragments.map((f) => {
                const row = { offsetInBlock: offset, height: f.height };
                offset += f.height;
                return row;
              })
            : undefined;
        const isMultiColSec = (metadata?.sections[secIdx]?.settings?.columns ?? 1) > 1;
        const blockHeight = top - start;
        return {
          top: start,
          height: blockHeight,
          section: secIdx,
          innerBreaks: b.forcedLinePositions
            ?.map((pos) => {
              let y = 0;
              for (const f of b.fragments) {
                if (f.pos >= pos) return y;
                y += f.height;
              }
              return -1;
            })
            .filter((y) => y > 0 && y < blockHeight),
          breakBefore: b.breakBefore,
          breakAfter: b.breakAfter,
          keepNext: b.keepNext,
          ...(b.overlayVisualHeight !== undefined && b.overlayVisualHeight > blockHeight
            ? { overlayVisualHeight: b.overlayVisualHeight }
            : {}),
          // 多栏节内单段高度未超栏高时按整段换栏/换页，避免在多栏末列段内插入带负 margin-top 的
          // rm-page-gap-inline 触发 CSS 父段零高度钳位，进而导致下一页顶部幽灵空白与跨页错位。
          keepLines: b.keepLines || (isMultiColSec && b.kind === "paragraph" && blockHeight <= budget),
          ...(metadata
            ? { widowControl: b.widowControl }
            : { widowControl: false, splitMinLines: 1 }),
          lineBoxes: lines,
          tableRows: b.kind === "table" ? b.fragments.map((row) => ({
            height: row.height,
            cantSplit: true,
            isHeader: row.rowHeader,
          })) : undefined,
        };
      });
    if (!boxes.length && !metadata) return { breaks: [], lastFill: budget };
    const geoms = [{ contentHeight: budget, forceBreak: false }];
    const result = metadata
      ? planDocumentPages(boxes, top, "editor", metadata)
      : { ...planMeasuredPages(boxes, geoms, top, "editor"), metrics: undefined };
    const breaks = result.slices.slice(1).map((slice, i) => {
      // 优先匹配归属目标节的片段，防止上一节末尾的零高度分节占位块与下一节首块共享同一 top 时
      // 被误选为分页断点，导致上一节末段与下一节首段落入同一页。
      const source =
        fragments.find((f) => f.top >= slice.start - 0.01 && f.section === slice.section) ??
        fragments.find((f) => f.top >= slice.start - 0.01) ??
        fragments[fragments.length - 1];
      const previous = result.slices[i];
      const rowSource = source.fragment.kind === "table-row" ? flow.find((block) => block.blockPos === source.fragment.blockPos) : undefined;
      const repeated = Boolean(slice.repeatHeader) || slice.regions?.some((region) => region.columns.some((column) => column.repeatHeader));
      let tableHeaderRows = 0;
      if (repeated) {
        if (typeof rowSource?.tableHeaderRowCount === "number" && rowSource.tableHeaderRowCount > 0) {
          tableHeaderRows = rowSource.tableHeaderRowCount;
        } else {
          for (const row of rowSource?.fragments ?? []) {
            if (!row.rowHeader) break;
            tableHeaderRows++;
          }
        }
      }
      return {
        id: `pg-${i + 2}`,
        pos: source.fragment.pos,
        kind: source.fragment.kind,
        ...(rowSource ? { tablePos: rowSource.blockPos, tableHeaderRows, tableHeaderSignature: tableHeaderRows ? rowSource.tableHeaderSignature : undefined } : {}),
        ...(previous.physHeight !== undefined
          ? {
              compression: Math.max(
                0,
                previous.end - previous.start - previous.physHeight,
              ),
            }
          : {}),
        fill: Number(
          Math.max(
            0,
            (metadata
              ? result.pages[i].height -
                result.pages[i].top -
                result.pages[i].bottom
              : geoms[previous.section].contentHeight) -
              (previous.physHeight ?? previous.end - previous.start + (previous.repeatHeader?.height ?? 0)),
          ).toFixed(8),
        ),
      };
    });
    const last = result.slices[result.slices.length - 1];
    const placements: FragmentPlacement[] = [];
    if (metadata)
      for (const frame of result.pages) {
        const regions = frame.slice.regions ?? [];
        for (const region of regions) {
          const { gap, width: colW } = sectionColumnGeometry(metadata.sections[region.section]);
          region.columns.forEach((column, c) => {
            const dx = c * (colW + gap),
              dy = region.top - (column.start - frame.slice.start);
            if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
            for (const block of flow) {
              const selected = fragments.filter(
                (f) =>
                  f.fragment.blockPos === block.blockPos &&
                  f.section === region.section &&
                  f.top >= column.start - 0.01 &&
                  f.top < column.end - 0.01,
              );
              if (!selected.length) continue;
              if (block.kind === "paragraph" && block.endPos && selected.length < block.fragments.length) {
                const first = selected[0].fragment,
                  last = selected[selected.length - 1].fragment;
                const next = block.fragments[last.lineIndex + 1];
                const from =
                    first.kind === "block" ? block.blockPos + 1 : first.pos,
                  to = next?.pos ?? block.endPos - 1;
                if (to > from)
                  placements.push({ from, to, inline: true, dx, dy });
              } else if (block.endPos)
                placements.push({
                  from: block.blockPos,
                  to: block.endPos,
                  inline: false,
                  dx,
                  dy,
                });
            }
          });
        }
      }
    return {
      breaks,
      ...(metadata
        ? {
            placements,
            lastCompression: Math.max(
              0,
              last.end -
                last.start -
                (last.physHeight ?? last.end - last.start + (last.repeatHeader?.height ?? 0)),
            ),
          }
        : {}),
      lastFill: last
        ? Number(
            Math.max(
              0,
              (metadata
                ? result.pages[result.pages.length - 1].height -
                  result.pages[result.pages.length - 1].top -
                  result.pages[result.pages.length - 1].bottom
                : geoms[last.section].contentHeight) -
                (last.physHeight ?? last.end - last.start + (last.repeatHeader?.height ?? 0)),
            ).toFixed(8),
          )
        : budget,
      ...(metadata ? { pages: result.pages, pageObjectMetrics: result.metrics } : {}),
    };
  };
  return {
    wouldOverflow: (height) => budget > 0 && height > calculate().lastFill,
    append: (block) => {
      if (!finished) flow.push(block);
    },
    finish: () => finished ?? (finished = calculate()),
  };
}
