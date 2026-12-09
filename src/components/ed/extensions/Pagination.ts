import { documentFontDecorations } from "../../../documentLayout/editorFonts";
import {
  hasLeadingStandaloneCoverPage,
  resolveEffectiveFirstPageTitlePg,
  resolvePageNumberSlot,
  sectionsForBlockMarks,
} from "../../../documentLayout/semantics";
import { docxLineHeight, resolveDocxFontStack } from "../../../documentLayout/fonts";
import { awaitLayoutResources } from "../../../documentLayout/resources";
import { appendAutoPageNumberToStrip, populatePageObject } from "../../../documentLayout/pageObjects";
import type { DocumentLayoutMetadata } from "../../../documentLayout/semantics";
import { LayoutRun, sectionColumnGeometry } from "../../../documentLayout/engine";
import type { PageFrame } from "../../../documentLayout/engine";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  getPageGeometry,
  pageContentHeight,
  type PageGeometry,
} from "../../../store/edViewPrefsStore";
import {
  computeClampedViewportScrollTop,
  computeViewportAnchorScrollDelta,
  shouldApplyViewportAnchorCorrection,
} from "./paginationViewportAnchor";
import {
  createPaginationFlowPlanner,
  refreshPageObjects,
  type PageBreak,
  type PageBreakPlan,
  type RenderedFlowBlock,
  type RenderedFlowFragment,
} from "../../../documentLayout/editorAdapter";
import { FollowUpChain } from "../../../documentLayout/pagination-loop";
import {
  canSkipSingleBlockRepagination,
  singleInlineEditIndex,
  type MeasuredBlockSnapshot,
} from "./paginationFastPath";
import { installProseMirrorPerf } from "./prosemirrorPerf";
import {
  computeVerticalBlockPlacements,
  isVerticalTextDirection,
  normalizeTextDirection,
  planVerticalPageBreaks,
  type DocTextDirection,
  type TextFlowDirection,
  type VerticalBlockInput,
  type VerticalBlockPlacement,
} from "./verticalTextLayout";

export type { PageBreak, PageBreakKind, PageBreakPlan } from "../../../documentLayout/editorAdapter";

/**
 * 分页呈现层扩展（ED-EDIT · BR-ED-DATA-003 · PI-ED-04/PI-ED-06）。
 * A4/Word 风格分页：按测量的视觉流片段在 Block 边界或普通段落视觉行间插入分页缝（Decoration.widget），
 * 内容连续流经缝隙自然下推——纯呈现层，**不改文档模型、不落盘、不产生脏态**（BR-ED-DATA-003）；
 * 经 ED 声明的 ProseMirror Decoration 扩展点叠加，不替换 DOM、不阻挡编辑（X-FORBID-005）。
 *
 * PI-ED-06 页高修复：每个分页缝携带 **fill（页尾留白补足）**——非末页视觉高度恒等所选纸张
 * 内容区预算（Word 语义：内容未满页也补足空白）；末页经 end-filler 撑满整页比例。
 * 纸张几何动态（A4/A3/A5/Letter × 横竖排，edViewPrefsStore 视图偏好）经 syncPaginationLayout 切换。
 *
 * 切页判定由纯逻辑 `planMeasuredPages` 完成，与 DOM 测量解耦、可单测；实际视觉行测量和分页缝渲染属
 * 视觉层，jsdom 无布局引擎不可完整验收。仅在 `enabled` 时分页（docx 编辑默认开、md/纯文本关）；
 * 第一阶段只拆分顶层普通段落，复杂容器、标题、引用、代码、表格与媒体仍按原子 Block 分页。
 */

/** 默认几何：A4 竖排（向后兼容导出；动态几何经 syncPaginationLayout）。 */
export const PAGE_GEOMETRY: PageGeometry = getPageGeometry("A4", "portrait");

/** 连续内容输入静默期：期间保持旧 break plan，避免慢速输入逐字触发真实分页。 */

/** 分页测量相等判定使用的亚像素容差；布局值本身不再逐页取整。 */
export const PAGINATION_PLAN_EPSILON = 0.5;

/**
 * 分页层主动修正滚动位置后的内部信号。Editor 的光标激活周期据此更新滚动基线，
 * 不把分页结构补偿误判成用户主动滚动。
 */
export const PAGINATION_VIEWPORT_CORRECTION_EVENT = "binder:pagination-viewport-correction";

/**
 * 展平文档块：将 orderedList/bulletList 容器块展开为其 listItem 子节点，
 * 使分页能在列表项之间切分，避免整个列表被视为不可分割块导致页面大空当。
 * 审计修复（2026-07-25）：A+D 方案分页层独立补丁。
 */
function flattenBlocks(doc: PMNode): Array<{ node: PMNode; pos: number; inList?: boolean }> {
  const blocks: Array<{ node: PMNode; pos: number; inList?: boolean }> = [];
  let p = 0;
  doc.forEach((node) => {
    if (node.type.name === "orderedList" || node.type.name === "bulletList") {
      let cp = p + 1; // 跳过容器块开口标签
      node.forEach((child) => {
        blocks.push({ node: child, pos: cp, inList: true });
        cp += child.nodeSize;
      });
    } else {
      blocks.push({ node, pos: p });
    }
    p += node.nodeSize;
  });
  return blocks;
}

function measuredSectionIds(blocks: ReturnType<typeof flattenBlocks>, metadata: DocumentLayoutMetadata) {
  return sectionsForBlockMarks(metadata, blocks.map(({ node }) => {
    const ends = new Set<string>();
    if (node.attrs.layoutSectionEnd === "1" && node.attrs.layoutSection) ends.add(node.attrs.layoutSection);
    node.descendants((child) => {
      if (child.attrs.layoutSectionEnd === "1" && child.attrs.layoutSection) ends.add(child.attrs.layoutSection);
    });
    if (ends.size > 1) throw new Error("DOC_LAYOUT_CONTAINER_CROSSES_SECTIONS: 当前原子容器包含多个分节边界");
    return { sectionEnd: [...ends][0] };
  }));
}

/**
 * 编辑态版面透传：保留真实多栏与混排纸张配置；多栏跨页稳定性由 editorAdapter 的
 * 块级换栏/换页（keepLines）+ 闭环纸张校准（syncPageBackdropsToRealGaps）共同保证。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-156
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentLayoutMetadataOrUndefined | out=NormalizedLayoutMetadata | does_not=own_decision
 */
export function normalizeEditorLayoutMetadata(
  metadata: DocumentLayoutMetadata | undefined,
): DocumentLayoutMetadata | undefined {
  return metadata;
}

function sectionGeometryDecorations(doc: PMNode, metadata?: DocumentLayoutMetadata): DecorationSet {
  if (!metadata) return DecorationSet.empty;
  const effective = normalizeEditorLayoutMetadata(metadata) ?? metadata;
  const blocks = flattenBlocks(doc);
  let ids: string[];
  try {
    ids = measuredSectionIds(blocks, effective);
  } catch {
    // Measurement reports this unsupported container through the layout failure state.
    return DecorationSet.empty;
  }
  const maxWidthPx = Math.max(...effective.sections.map((s) => (s.pageWidth || 11906) / 15));
  const firstLeft = sectionColumnGeometry(effective.sections[0]).left;
  const length = (value: unknown) => typeof value === "string" && /^-?[\d.]+(?:px|pt|in|mm|cm|em|rem|%)$/.test(value) ? value : "0px";
  const decorations: Decoration[] = [];
  blocks.forEach(({ node, pos, inList }, index) => {
    const secId = ids[index];
    const secIdx = Math.max(0, effective.sections.findIndex((s) => s.id === secId));
    const section = effective.sections[secIdx] ?? effective.sections[0];
    const column = sectionColumnGeometry(section);
    const secWidthPx = (section.pageWidth || 11906) / 15;
    const centerOffset = Math.max(0, Math.round((maxWidthPx - secWidthPx) / 2));
    const listIndent = inList ? " - var(--rm-list-indent, 1.6em)" : "";
    const leftPx = centerOffset + column.left - firstLeft;
    const style = `width:calc(${column.width}px${listIndent} - ${length(node.attrs.marginLeft)} - ${length(node.attrs.marginRight)});position:relative;left:${leftPx}px`;
    const isMultiCol = (section.settings?.columns ?? 1) > 1;
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, isMultiCol ? { style, "data-rm-multicol": "1" } : { style }),
    );
  });
  return DecorationSet.create(doc, decorations);
}

/** 两个方案的分页缝结构是否相等。fill 是稳定 widget 上的 CSS 值，不属于 Decoration 身份。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-157
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageBreakPlanAndPageBreakPlan | out=BreaksEqualBoolean | does_not=own_decision
 */
export function sameBreaks(a: PageBreakPlan, b: PageBreakPlan): boolean {
  const frames = (p: PageBreakPlan) => p.pages?.map(({slice: _slice, ...frame}) => frame);
  if (JSON.stringify(a.placements) !== JSON.stringify(b.placements)) return false;
  if (JSON.stringify(frames(a)) !== JSON.stringify(frames(b))) return false;
  if (a.breaks.length !== b.breaks.length) return false;
  for (let i = 0; i < a.breaks.length; i++) {
    if (a.breaks[i].pos !== b.breaks[i].pos || a.breaks[i].kind !== b.breaks[i].kind
      || a.breaks[i].tableHeaderRows !== b.breaks[i].tableHeaderRows
      || a.breaks[i].tableHeaderSignature !== b.breaks[i].tableHeaderSignature) return false;
  }
  return true;
}

/** 两个完整切页方案近似相等（包含末页补白）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-158
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageBreakPlanAndPageBreakPlan | out=PlanEqualBoolean | does_not=own_decision
 */
export function samePlan(a: PageBreakPlan, b: PageBreakPlan): boolean {
  if (!sameBreaks(a, b)) return false;
  for (let i = 0; i < a.breaks.length; i++) {
    if ((a.breaks[i].compression??0)!==(b.breaks[i].compression??0)) return false;
    if (Math.abs(a.breaks[i].fill - b.breaks[i].fill) > PAGINATION_PLAN_EPSILON) return false;
  }
  return (a.lastCompression??0)===(b.lastCompression??0) && Math.abs(a.lastFill - b.lastFill) <= PAGINATION_PLAN_EPSILON;
}

function isValidParagraphLineBreak(doc: PMNode, pos: number): boolean {
  if (pos <= 0 || pos >= doc.content.size) return false;
  try {
    const resolved = doc.resolve(pos);
    return resolved.depth === 1
      && resolved.parent.type.name === "paragraph"
      && resolved.parentOffset > 0
      && resolved.parentOffset < resolved.parent.content.size;
  } catch {
    return false;
  }
}

/**
 * 输入冻结期间同步映射 position 型分页计划。widget 使用 side:-1，因此断点也以 assoc=-1 映射；
 * 被删除或不再位于顶层普通段落内部的行间断点安全丢弃，不保留猜测位置。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-159
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageBreakPlanAndTransaction | out=RemappedPageBreakPlan | does_not=own_decision
 */
export function mapPageBreakPlan(plan: PageBreakPlan, transaction: Transaction): PageBreakPlan {
  const breaks: PageBreak[] = [];
  const seen = new Set<string>();
  for (const pageBreak of plan.breaks) {
    const mapped = transaction.mapping.mapResult(pageBreak.pos, -1);
    if (mapped.deleted) continue;
    if (pageBreak.kind === "paragraph-line"
      && !isValidParagraphLineBreak(transaction.doc, mapped.pos)) continue;
    if (pageBreak.kind === "table-row") {
      const $row = transaction.doc.resolve(mapped.pos);
      if ($row.parent.type.name !== "table" || $row.nodeAfter?.type.name !== "tableRow") continue;
    }
    const key = `${mapped.pos}:${pageBreak.kind}:${pageBreak.blankPage?pageBreak.id:"content"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    breaks.push({ ...pageBreak, pos: mapped.pos });
  }
  return {
    breaks: breaks.map((pageBreak, index) => ({
      ...pageBreak,
      ...(pageBreak.tablePos !== undefined ? { tablePos: transaction.mapping.map(pageBreak.tablePos, 1) } : {}),
      id: `pg-${index + 2}`,
    })),
    lastFill: plan.lastFill,
    ...(plan.pages ? {pages:plan.pages} : {}),
    ...(plan.pageObjectMetrics ? {pageObjectMetrics:plan.pageObjectMetrics} : {}),
    ...(plan.lastCompression!==undefined?{lastCompression:plan.lastCompression}:{}),
    ...(plan.placements?{placements:plan.placements.map(p=>({...p,from:transaction.mapping.map(p.from,1),to:transaction.mapping.map(p.to,-1)})).filter(p=>p.to>p.from)}:{}),
  };
}

/** 普通分页缝仅由分页结构驱动；末页补白改由 CSS 变量独立更新。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-160
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PreviousAndNextPageBreakPlan | out=RebuildDecorationsBoolean | does_not=own_decision
 */
export function shouldRebuildPageGapDecorations(previous: PageBreakPlan, next: PageBreakPlan): boolean {
  return !sameBreaks(previous, next);
}

/** 分页重测量只能由内容/几何等外部输入触发。
 * `plan` 提交本身会改变分页缝与末页补白的高度，若也作为测量输入便会形成
 * “重排 → 编辑器自身变高 → ResizeObserver → 再重排”的正反馈。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-161
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PaginationMeasureInput | out=ShouldMeasureBoolean | does_not=own_decision
 */
export function shouldMeasurePagination(input: {
  wasEnabled: boolean;
  enabled: boolean;
  docChanged: boolean;
  geometryChanged: boolean;
  layoutReset?: boolean;
}): boolean {
  if (!input.enabled) return false;
  return (!input.wasEnabled && input.enabled) || input.docChanged || input.geometryChanged || input.layoutReset === true;
}

/** 在下一次可用的测量帧结算布局失效。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-162
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PaginationMeasureInput | out=MeasureDelayMilliseconds | does_not=own_decision
 */
export function paginationMeasureDelay(input: {
  wasEnabled: boolean;
  enabled: boolean;
  docChanged: boolean;
  geometryChanged: boolean;
  layoutReset?: boolean;
}): number | null {
  if (!shouldMeasurePagination(input)) return null;
  return 0;
}

/** 纸张几何是视图状态；相同值不得重置分页方案。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-163
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageGeometryAndPageGeometry | out=GeometryEqualBoolean | does_not=own_decision
 */
export function samePageGeometry(a: PageGeometry, b: PageGeometry): boolean {
  return JSON.stringify(a.margins) === JSON.stringify(b.margins) && a.width === b.width
    && a.height === b.height
    && a.marginX === b.marginX
    && a.marginY === b.marginY
    && a.gap === b.gap;
}

interface PaginationState {
  error: string | null;
  enabled: boolean;
  plan: PageBreakPlan;
  verticalBlocks: VerticalBlockPlacement[];
  decorations: DecorationSet;
  /** 同一帧内撤下段内 widget 读取真实可见自然行；Block 页缝继续保留。 */
  measuringNaturalLines: boolean;
  /** 外部输入使布局失效时递增；plan 提交本身不能递增。 */
  measureRevision: number;
  /** 本轮布局测量的调度延迟。 */
  measureDelay: number;
  settledRevision?: number;
  /** 最近一次单段纯文本行内编辑的顶层块索引（供快路径跳过全量重排）。 */
  lastInlineEditIndex?: number | null;
}

interface PaginationMeta {
  failed?: string;
  enabled?: boolean;
  plan?: PageBreakPlan;
  verticalBlocks?: VerticalBlockPlacement[];
  /** 几何变更（纸张/方向切换）：更新 CSS 变量并强制下轮重测。 */
  geometryChanged?: boolean;
  /** 新文档已装载：即使几何相同，也必须丢弃上一文档的分页方案并重新测量。 */
  layoutReset?: boolean;
  /** 本轮分页测量已收敛；供 Editor 按当前 loadSeq 揭示 BDocx。 */
  settled?: boolean;
  /** 仅供同步测量事务：true 时 DecorationSet 暂时排除 paragraph-line 页缝与竖排位移装饰。 */
  measuringNaturalLines?: boolean;
}

const EMPTY_PLAN: PageBreakPlan = { breaks: [], lastFill: 0 };

export const paginationKey = new PluginKey<PaginationState>("pagination");

/**
 * @GOV
 * codes: BR-ED-DATA-003-QUERY-ED-ED-EDIT-043
 * type: QUERY
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * term_ref: TERM-ED-018
 * boundary: in=ProseMirrorPositionAndCommittedPagePlan | out=PrintedSectionPageLabelOrUnsettled
 */
/** Printed page label for a position in the current committed layout. */
export function pageNumberAtPosition(state: EditorState, pos: number): string | undefined {
  const pagination = paginationKey.getState(state);
  if (!pagination?.enabled || pagination.error || pagination.settledRevision !== pagination.measureRevision) return undefined;
  let page = 0;
  for (const boundary of pagination.plan.breaks) {
    if (boundary.pos > pos) break;
    page += 1;
  }
  return pagination.plan.pages?.[page]?.displayNumber ?? String(page + 1);
}

/** Editor 生命周期只消费 settled 信号，不读取分页插件内部状态。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-081
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PaginationTransaction | out=SettledTransactionBoolean | does_not=own_decision
 */
export function isPaginationSettledTransaction(transaction: Transaction): boolean {
  return (transaction.getMeta(paginationKey) as PaginationMeta | undefined)?.settled === true;
}

export function paginationFailure(transaction: Transaction): string | undefined {
  return (transaction.getMeta(paginationKey) as PaginationMeta | undefined)?.failed;
}

/** 从当前 PaginationState 计算页数（关闭分页时返回 0）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-384
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=EditorStateAndPaginationPlan | out=PageCountNumber | does_not=own_decision
 */
export function getPaginationPageCount(state: EditorState): number {
  const ps = paginationKey.getState(state);
  if (!ps?.enabled) return 0;
  return (ps.plan?.breaks?.length ?? 0) + 1;
}

/**
 * F2 协同（Wave 2）：判断文档首块是否为独立封面页（`coverPage` 且 `breakAfter !== false`）。
 * 独立封面页在未显式指定首页（`slot="first"`）页眉/页脚时，默认开启首页不同（`titlePage=true`），
 * 封面页不渲染正文 `default` 页眉/页脚与自动页码，正文页眉/页码从第 2 页起显示。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-GUARD-ED-ED-EDIT-348
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ProseMirrorDocNode | out=boolean（true 当文档首块为独立 coverPage 且 breakAfter !== false） | consumer=BR-ED-DATA-003
 */
export function hasStandaloneCoverPage(doc: PMNode): boolean {
  return hasLeadingStandaloneCoverPage(doc);
}

/**
 * F2 协同（Wave 2 / W-1 收敛）：为含独立封面页的文档推导生效的分页布局元数据。
 * 严格区分「未显式设置（封面默认开启 `titlePage: true`）」与「用户在工具栏显式关闭（`titlePageExplicit: true && titlePage: false）」：
 * 绝不覆写用户显式关闭，确保编辑画布、UDE 与 `.docx` 导出三端行为 100% 一致。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-358
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ProseMirrorDocNodeAndDocumentLayoutMetadata | out=EffectiveDocumentLayoutMetadata(titlePageEnabledForStandaloneCover) | guard=hasStandaloneCoverPage | consumer=BR-ED-DATA-003
 */
export function resolveEffectiveLayoutMetadataForDoc(
  doc: PMNode,
  metadata: DocumentLayoutMetadata | undefined,
): DocumentLayoutMetadata | undefined {
  if (!metadata || !metadata.sections?.length) {
    return metadata;
  }
  const sec0 = metadata.sections[0];
  const explicitTitlePage = sec0.titlePageExplicit
    ? sec0.titlePage
    : (sec0.titlePage ? true : undefined);
  const effectiveTitlePage = resolveEffectiveFirstPageTitlePg(doc, explicitTitlePage);
  if (!effectiveTitlePage) return metadata;
  const needsTitlePage = !sec0.titlePage;
  const needsSuppressAutoNum = Boolean(sec0.pageNumberRule && !sec0.pageNumberRule.skipFirstPage);
  if (!needsTitlePage && !needsSuppressAutoNum) return metadata;
  const nextSec0 = {
    ...sec0,
    titlePage: true,
    ...(sec0.pageNumberRule
      ? { pageNumberRule: { ...sec0.pageNumberRule, skipFirstPage: true } }
      : {}),
  };
  return {
    ...metadata,
    sections: [nextSec0, ...metadata.sections.slice(1)],
  };
}

function pageStrip(page: PageFrame, kind: "header"|"footer", totalPages?: number): HTMLElement {
  const strip=document.createElement("span"); strip.className=`rm-page-${kind}`;
  strip.dataset.hfKind = kind;
  strip.dataset.hfPage = String(page.displayNumber);
  strip.dataset.hfLabel = `${kind === "header" ? "页眉" : "页脚"} · 第 ${page.displayNumber} 页`;
  const content=kind==="header"?page.header:page.footer;
  const autoSlot = resolvePageNumberSlot(page.pageNumberRule, {
    pageNumber: page.number,
    isFirstPage: page.isFirstInSection,
  });
  const hasAutoNum = Boolean(autoSlot && autoSlot.zone === kind);
  if (content) {
    populatePageObject(strip, content, page.displayNumber, totalPages ?? 1, kind);
  }
  if (hasAutoNum && page.pageNumberRule && autoSlot) {
    appendAutoPageNumberToStrip(strip, page.pageNumberRule, autoSlot, page.displayNumber, totalPages ?? 1);
  }
  if (!content && !hasAutoNum) {
    strip.dataset.hfEmpty = "1";
  }
  strip.contentEditable="false"; strip.setAttribute("aria-hidden","true");
  strip.style.left=`${page.left}px`; strip.style.width=`${page.width-page.left-page.right}px`;
  return strip;
}

/** 分页缝 widget：Block 断点用 div，普通段落行间断点用 span，均为纯呈现且不可交互。 */
function renderGap(pageNumber: number, pageBreak: PageBreak, pages?: PageFrame[]): HTMLElement {
  const gap = document.createElement(pageBreak.kind === "paragraph-line" ? "span" : "div");
  gap.className = `rm-page-gap rm-page-gap-${pageBreak.kind === "paragraph-line" ? "inline" : "block"}`;
  // position 会随事务映射而变化，DOM 只能用同一方案内稳定的 id 识别。
  gap.dataset.rmPageBreakId = pageBreak.id;
  gap.dataset.rmPageBreakKind = pageBreak.kind;
  gap.style.marginTop = `${-(pageBreak.compression ?? 0)}px`;
  gap.contentEditable = "false";
  gap.setAttribute("aria-hidden", "true");
  const childTag = pageBreak.kind === "paragraph-line" ? "span" : "div";
  const filler = document.createElement(childTag);
  filler.className = "rm-page-gap-fill";
  gap.appendChild(filler);
  const gutter = document.createElement(childTag);
  gutter.className = "rm-page-gap-gutter";
  gap.appendChild(gutter);
  const before=pages?.[pageNumber-2], after=pages?.[pageNumber-1];
  if(before && after) {gutter.style.marginTop=`${before.bottom}px`;gutter.style.marginBottom=`${after.top}px`;}
  return gap;
}

function renderTablePageGap(view: EditorView, gap: HTMLElement, pageBreak: PageBreak): HTMLElement {
  const row = document.createElement("tr");
  row.className = "ed-table-page-seam";
  row.contentEditable = "false";
  row.setAttribute("aria-hidden", "true");
  const cell = row.insertCell();
  const table = pageBreak.tablePos === undefined ? null : view.nodeDOM(pageBreak.tablePos);
  const source = table instanceof HTMLTableElement ? table : table instanceof HTMLElement ? table.querySelector("table") : null;
  const originalRows = source ? Array.from(source.rows).filter((item) => !item.classList.contains("ed-table-page-seam")) : [];
  cell.colSpan = Math.max(1, ...originalRows.map((item) => Array.from(item.cells).reduce((span, td) => span + td.colSpan, 0)));
  cell.appendChild(gap);
  if (source && pageBreak.tableHeaderRows) {
    const header = source.cloneNode(false) as HTMLTableElement;
    header.className = "ed-table-page-repeat";
    // ED-TABLE-COLWIDTH-CLIP-FIX-01（B1-b）：若源表有显式像素宽（如 490px），首帧即继承到跨页重复表头，
    // 防止 CSS calc(100% - margins) 602px 宽于主表并干扰横向溢出审计。
    if (/^\d+(?:\.\d+)?px$/i.test(source.style.width.trim())) {
      header.style.width = source.style.width;
      header.style.minWidth = "0";
      header.style.maxWidth = "100%";
      header.style.tableLayout = "fixed";
    }
    const columns = source.querySelector(":scope > colgroup");
    if (columns) header.appendChild(columns.cloneNode(true));
    const body = header.createTBody();
    for (const original of originalRows.slice(0, pageBreak.tableHeaderRows)) {
      const clonedRow = original.cloneNode(true) as HTMLTableRowElement;
      clonedRow.setAttribute("data-ed-table-repeat-row", "1");
      body.appendChild(clonedRow);
    }
    header.querySelectorAll("[data-block-id], [contenteditable]").forEach((el) => {
      el.removeAttribute("data-block-id");
      el.removeAttribute("contenteditable");
    });
    gap.appendChild(header);
  }
  return row;
}

/**
 * 真实行尾测量只撤下会改变段落换行拓扑的 paragraph-line widget。
 * Block 页缝定义纸张边界，任何测量阶段都必须保留。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-GUARD-ED-ED-EDIT-019
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=PageBreakKindAndNaturalLineMeasurementState | out=PhysicalPageGapRenderDecision(blockGapAlwaysRetained)
 */
export function shouldRenderPageBreak(
  pageBreak: Pick<PageBreak, "kind">,
  measuringNaturalLines: boolean,
): boolean {
  return !measuringNaturalLines || pageBreak.kind !== "paragraph-line";
}

/** 由切页方案 + 文档构建装饰集：各缝（块前，side:-1）。末页补白通过 CSS padding-bottom 实现，
 *  不进入 DecorationSet（避免每次 keystroke 重映射 widget 导致 DOM 变更触发滚动跳动）。
 *  审计修复（2026-07-25）：end-fill 从 Decoration.widget 改为 CSS --rm-page-end-fill。 */
function buildDecorations(
  doc: PMNode,
  plan: PageBreakPlan,
  measuringNaturalLines = false,
  verticalBlocks: readonly VerticalBlockPlacement[] = [],
): DecorationSet {
  const decos: Decoration[] = [];
  if(!measuringNaturalLines) for(const placement of plan.placements??[]) {
    if(placement.from<0||placement.to>doc.content.size||placement.to<=placement.from)continue;
    const attrs={style:placement.inline?`position:relative;left:${placement.dx}px;top:${placement.dy}px`:`transform:translate(${placement.dx}px,${placement.dy}px)`};
    decos.push(placement.inline?Decoration.inline(placement.from,placement.to,attrs):Decoration.node(placement.from,placement.to,attrs));
  }
  if (!measuringNaturalLines && verticalBlocks.length > 0) {
    for (const vb of verticalBlocks) {
      if (vb.from < 0 || vb.to > doc.content.size || vb.to <= vb.from) continue;
      const cls = `rm-vert-block rm-vert-${vb.mode}${vb.firstOnPage ? " rm-vert-first" : ""}`;
      decos.push(
        Decoration.node(vb.from, vb.to, {
          class: cls,
          style: `--rm-vert-h:${vb.lineLenPx}px;--rm-vert-dx:${vb.dx}px;--rm-vert-dy:${vb.dy}px;--rm-vert-mb:${vb.marginBottomPx}px;`,
        }),
      );
    }
  }
  plan.breaks.forEach((brk, ord) => {
    if (!shouldRenderPageBreak(brk, measuringNaturalLines)) return;
    if (brk.pos < 0 || brk.pos > doc.content.size) return;
    const pageNumber = ord + 2;
    decos.push(
      Decoration.widget(brk.pos, (view) => {
        const gap = renderGap(pageNumber, brk, plan.pages);
        return brk.kind === "table-row" ? renderTablePageGap(view, gap, brk) : gap;
      }, {
        side: -1,
        key: JSON.stringify([brk.id, brk.tableHeaderSignature, plan.pages?.length, plan.pages?.[ord], plan.pages?.[ord + 1]], (key, value) => key === "slice" ? undefined : value),
        marks: [],
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
  });
  if(plan.pages?.length) {
    decos.push(Decoration.widget(0,()=>{
      const group=document.createElement("span");group.contentEditable="false";group.setAttribute("aria-hidden","true");
      const maxFrameWidth = Math.max(...plan.pages!.map((p) => p.width));
      let y=0;
      for(const page of plan.pages!) {
        const offsetX = Math.max(0, Math.round((maxFrameWidth - page.width) / 2));
        const paper=document.createElement("span");paper.className="rm-page-backdrop";
        paper.dataset.rmPageIndex = String(page.index);
        Object.assign(paper.style,{
          top:`calc(${y}px + ${page.index} * var(--rm-page-gap))`,
          left:`${offsetX}px`,
          width:`${page.width}px`,
          height:`${page.height}px`,
        });
        const text=page.header?.watermark??page.footer?.watermark;
        if(text) {
          const wmStyle=page.header?.watermarkStyle??page.footer?.watermarkStyle;
          const watermark=document.createElement("span");
          watermark.className="rm-page-watermark";
          watermark.textContent=text;
          const sizeKey=wmStyle?.size==="sm"||wmStyle?.size==="lg"?wmStyle.size:"md";
          const basePx=sizeKey==="sm"?64:sizeKey==="lg"?132:98;
          const fontPx=text.length>4?Math.max(38,Math.round((basePx*4)/text.length)):basePx;
          const rot=typeof wmStyle?.rotation==="number"&&Number.isFinite(wmStyle.rotation)?wmStyle.rotation:-45;
          watermark.style.color=wmStyle?.color||"#CBD5E1";
          watermark.style.opacity=typeof wmStyle?.opacity==="number"&&Number.isFinite(wmStyle.opacity)?String(wmStyle.opacity):"0.38";
          watermark.style.fontSize=`${fontPx}px`;
          if(wmStyle?.fontFamily) watermark.style.fontFamily=`"${wmStyle.fontFamily}", "PingFang SC", "Microsoft YaHei", sans-serif`;
          watermark.style.transform=`translate(-50%, -50%) rotate(${rot}deg)`;
          paper.appendChild(watermark);
        }
        group.appendChild(paper);
        for (const kind of ["header", "footer"] as const) {
          const strip = pageStrip(page, kind, plan.pages?.length);
          strip.dataset.rmPageIndex = String(page.index);
          strip.dataset.rmStripKind = kind;
          strip.style.left = `${offsetX + page.left}px`;
          const offset = kind === "header" ? (page.headerDistance || 36) : page.height - (page.footerDistance || 36);
          strip.style.top = `calc(${y + offset}px + ${page.index} * var(--rm-page-gap))`;
          if (kind === "footer") strip.style.transform = "translateY(-100%)";
          strip.style.zIndex = "1";
          group.appendChild(strip);
        }
        y += page.height;
      }
      return group;
    },{side:-1,key:JSON.stringify(["layout-paper-frames",plan.pages], (key, value) => key === "slice" ? undefined : value),ignoreSelection:true}));
    decos.push(Decoration.widget(doc.content.size, () => {
      const anchor = document.createElement("span");
      anchor.className = "rm-last-footer-anchor";
      anchor.style.marginTop = "calc(-1 * var(--rm-page-end-compression,0px))";
      return anchor;
    }, {side:1,key:"layout-end-compression",ignoreSelection:true}));
  }
  return DecorationSet.create(doc, decos);
}

/** 更新稳定分页缝 DOM 的 fill；同一断点 id 的高度变化不得重建 Decoration.widget。
 *  注意：绝不能在此处直接修改 ProseMirror 内容节点（如 <p>）的 style/dataset，
 *  否则会触发 ProseMirror DOMObserver 死循环卡死页面。 */
function applyGapFills(dom: HTMLElement, plan: PageBreakPlan) {
  const fills = new Map(plan.breaks.map(brk => [brk.id, brk]));
  dom.querySelectorAll<HTMLElement>(".rm-page-gap[data-rm-page-break-id]").forEach((gap) => {
    const brk = fills.get(gap.dataset.rmPageBreakId ?? "");
    gap.style.marginTop = `${-(brk?.compression ?? 0)}px`;
    const value = `${Math.max(0, brk?.fill ?? 0)}px`;
    if (gap.style.getPropertyValue("--rm-page-fill") !== value) {
      gap.style.setProperty("--rm-page-fill", value);
    }
  });
}

/**
 * 闭环纸张校准：以真实 DOM 中的 `.rm-page-gap-gutter` 物理边界为准，
 * 同步校准每一页 `.rm-page-backdrop` 与对应页眉/页脚的 `top` / `height`。
 * 这些元素均位于 `Decoration.widget(0, { ignoreSelection: true })` 纯装饰层内且 `position: absolute`，
 * 更新它们绝不会改变正文流高度或触发 ProseMirror DOMObserver，从根本上消灭跨页累积漂移。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-400
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=CanvasDomAndPageBreakPlan | out=BackdropsSyncedBoolean | effect=dom | does_not=dirtyDocumentModel
 */
export function syncPageBackdropsToRealGaps(dom: HTMLElement, plan: PageBreakPlan): boolean {
  const pages = plan.pages;
  if (!pages || pages.length === 0) return false;
  const rootRect = dom.getBoundingClientRect();
  if (!Number.isFinite(rootRect.height) || rootRect.height <= 0) return false;
  const gutters = Array.from(dom.querySelectorAll<HTMLElement>(".rm-page-gap-gutter"));
  if (gutters.length !== pages.length - 1) return false;
  const backdrops = dom.querySelectorAll<HTMLElement>(".rm-page-backdrop[data-rm-page-index]");
  if (backdrops.length !== pages.length) return false;

  const scale = dom.offsetWidth > 0 ? rootRect.width / dom.offsetWidth : 1;
  const invScale = Number.isFinite(scale) && scale > 0.05 ? 1 / scale : 1;
  const rootHeight = rootRect.height * invScale;
  const gutterBounds = gutters.map((g) => {
    const r = g.getBoundingClientRect();
    return {
      top: (r.top - rootRect.top) * invScale,
      bottom: (r.bottom - rootRect.top) * invScale,
    };
  });

  const backdropByIdx = new Map<number, HTMLElement>();
  backdrops.forEach((el) => {
    const idx = Number.parseInt(el.dataset.rmPageIndex ?? "", 10);
    if (Number.isInteger(idx)) backdropByIdx.set(idx, el);
  });
  const headersByIdx = new Map<number, HTMLElement>();
  const footersByIdx = new Map<number, HTMLElement>();
  dom.querySelectorAll<HTMLElement>("[data-rm-strip-kind][data-rm-page-index]").forEach((el) => {
    const idx = Number.parseInt(el.dataset.rmPageIndex ?? "", 10);
    if (!Number.isInteger(idx)) return;
    if (el.dataset.rmStripKind === "header") headersByIdx.set(idx, el);
    else if (el.dataset.rmStripKind === "footer") footersByIdx.set(idx, el);
  });

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const top = i === 0 ? 0 : gutterBounds[i - 1].bottom;
    const bottom = i < gutterBounds.length
      ? gutterBounds[i].top
      : Math.max(top + page.height, rootHeight);
    const rawHeight = Math.max(120, bottom - top);
    // 守卫上限：闭环校准仅吸收合理误差/跨页表格缝增量（<= 18%），防止上游异常流把单张纸无限拉长成双页
    const height = Math.min(rawHeight, Math.round(page.height * 1.18));
    const paper = backdropByIdx.get(page.index);
    if (paper) {
      const nextTop = `${top.toFixed(2)}px`;
      const nextHeight = `${height.toFixed(2)}px`;
      if (paper.style.top !== nextTop) paper.style.top = nextTop;
      if (paper.style.height !== nextHeight) paper.style.height = nextHeight;
    }
    const header = headersByIdx.get(page.index);
    if (header) {
      const nextHeaderTop = `${(top + (page.headerDistance || 36)).toFixed(2)}px`;
      if (header.style.top !== nextHeaderTop) header.style.top = nextHeaderTop;
    }
    const footer = footersByIdx.get(page.index);
    if (footer) {
      const nextFooterTop = `${(top + height - (page.footerDistance || 36)).toFixed(2)}px`;
      if (footer.style.top !== nextFooterTop) footer.style.top = nextFooterTop;
    }
  }
  return true;
}

/** 将末页补白高度写入 CSS 变量，使 .ProseMirror 通过 padding-bottom 撑开。
 *  仅在 lastFill 变化时才更新 DOM，消除每次 keystroke 的 widget 重映射开销。 */
function applyEndFill(dom: HTMLElement, lastFill: number) {
  const value = `${Math.max(0, lastFill)}px`;
  if (dom.style.getPropertyValue("--rm-page-end-fill") === value) return;
  dom.style.setProperty("--rm-page-end-fill", value);
}

type PaginationViewportAnchor = {
  paper: HTMLElement;
  position: number;
  kind: "selection-dom" | "selection-pos" | "block";
  beforeTop: number;
};

function rectIntersectsViewport(
  rect: Pick<DOMRect, "top" | "bottom">,
  viewport: Pick<DOMRect, "top" | "bottom">,
): boolean {
  return rect.bottom > viewport.top && rect.top < viewport.bottom;
}

function scrollContainerFor(view: EditorView): HTMLElement | null {
  return (view.dom as HTMLElement).closest(".editor-paper") as HTMLElement | null;
}

/**
 * 读取浏览器当前实际绘制的光标位置。分页缝是 widget，位于 PM position 的同一边界时
 * `coordsAtPos` 可按 decoration side 返回缝的另一侧；原生 Selection range 才是用户正在看见的
 * 光标位置。仅接受属于本编辑器的选择，避免页面其它控件的 selection 混入。
 */
function renderedSelectionTop(view: EditorView): number | null {
  const selection = view.root instanceof Document
    ? view.root.getSelection()
    : view.root.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const focusNode = selection.focusNode;
  if (!focusNode || !view.dom.contains(focusNode)) return null;
  try {
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (Number.isFinite(rect.top) && (rect.height > 0 || rect.width > 0)) return rect.top;
    const lineRect = range.getClientRects().item(0);
    return lineRect && Number.isFinite(lineRect.top) ? lineRect.top : null;
  } catch {
    return null;
  }
}

/** `Selection` 在某些 WebKit decoration 更新期间会短暂不可读，按 position 重建 DOM range 作降级。 */
function renderedPositionTop(view: EditorView, position: number): number | null {
  try {
    const range = document.createRange();
    const point = view.domAtPos(position);
    range.setStart(point.node, point.offset);
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    const top = Number.isFinite(rect.top) && (rect.height > 0 || rect.width > 0)
      ? rect.top
      : range.getClientRects().item(0)?.top;
    range.detach();
    return top !== undefined && Number.isFinite(top) ? top : null;
  } catch {
    return null;
  }
}

/**
 * 在结构分页提交前捕获可见锚：优先当前光标，退化为视口首个内容块。
 * 分页不改变 ProseMirror 文档，position 在 decoration 提交后仍可解析。
 */
function captureViewportAnchor(view: EditorView): PaginationViewportAnchor | null {
  const paper = scrollContainerFor(view);
  if (!paper) return null;
  const viewport = paper.getBoundingClientRect();
  const selectionTop = renderedSelectionTop(view);
  if (selectionTop !== null && selectionTop >= viewport.top && selectionTop < viewport.bottom) {
    return {
      paper,
      position: view.state.selection.head,
      kind: "selection-dom",
      beforeTop: selectionTop,
    };
  }
  const positionTop = renderedPositionTop(view, view.state.selection.head);
  if (positionTop !== null && positionTop >= viewport.top && positionTop < viewport.bottom) {
    return {
      paper,
      position: view.state.selection.head,
      kind: "selection-pos",
      beforeTop: positionTop,
    };
  }
  for (const { pos } of flattenBlocks(view.state.doc)) {
    const node = view.nodeDOM(pos);
    if (!(node instanceof HTMLElement)) continue;
    const rect = node.getBoundingClientRect();
    if (rectIntersectsViewport(rect, viewport)) {
      return { paper, position: pos, kind: "block", beforeTop: rect.top };
    }
  }
  return null;
}

function anchorTopAfterLayout(view: EditorView, anchor: PaginationViewportAnchor): number | null {
  if (anchor.kind === "selection-dom") {
    return renderedSelectionTop(view) ?? renderedPositionTop(view, anchor.position);
  }
  if (anchor.kind === "selection-pos") return renderedPositionTop(view, anchor.position);
  const node = view.nodeDOM(anchor.position);
  return node instanceof HTMLElement ? node.getBoundingClientRect().top : null;
}

/**
 * 分页结构变化后只补偿一次。若用户已在该帧手动滚动，则不覆盖用户意图。
 * editor-paper 未缩放时比例为 1；仍运行时校准，避免未来容器缩放引入坐标混算。
 */
function restoreViewportAnchor(view: EditorView, anchor: PaginationViewportAnchor): void {
  const afterTop = anchorTopAfterLayout(view, anchor);
  if (afterTop === null) return;
  const paperRect = anchor.paper.getBoundingClientRect();
  const viewportPixelsPerScrollPixel = paperRect.height / anchor.paper.clientHeight;
  const delta = computeViewportAnchorScrollDelta({
    beforeTop: anchor.beforeTop,
    afterTop,
    viewportPixelsPerScrollPixel,
  });
  if (!shouldApplyViewportAnchorCorrection(delta)) return;
  const target = computeClampedViewportScrollTop({
    currentScrollTop: anchor.paper.scrollTop,
    delta,
    scrollHeight: anchor.paper.scrollHeight,
    clientHeight: anchor.paper.clientHeight,
  });
  if (Math.abs(target - anchor.paper.scrollTop) > 0.5) {
    anchor.paper.scrollTop = target;
    view.dom.dispatchEvent(new CustomEvent(PAGINATION_VIEWPORT_CORRECTION_EVENT, {
      detail: { scrollTop: anchor.paper.scrollTop },
    }));
  }
}

/**
 * 位置差分法块高纯逻辑（2026-07-03 页高修复二轮，供测量与单测共用）：
 * 块 i 实占高 = tops[i+1] − tops[i]——**天然包含 margin 塌陷后的真实间距**。旧法
 * （rect.height + marginTop + marginBottom 逐块求和）把每对相邻塌陷 margin 计了两份，
 * 加上 h1/ul 等 UA 默认 margin 放大，累计导致 fill 补偿不足 → 页偏矮（方形/扁矩形，#8 二轮根因）。
 * 末块 = lastBottom − tops[last] + lastMarginBottom。Σheights = 精确渲染跨度 → fill 补足后
 * 页视觉高度精确等于纸张比例。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-164
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BlockTopsAndLastBottom | out=ExtentDiffList | does_not=own_decision
 */
export function diffExtents(tops: number[], lastBottom: number, lastMarginBottom: number): number[] {
  const n = tops.length;
  if (n === 0) return [];
  const heights: number[] = [];
  for (let i = 0; i < n - 1; i++) heights.push(Math.max(0, tops[i + 1] - tops[i]));
  heights.push(Math.max(0, lastBottom - tops[n - 1] + lastMarginBottom));
  return heights;
}

export interface RenderedBlockExtent {
  pos: number;
  endPos: number;
  top: number;
  bottom: number;
}

export interface RenderedPageGap {
  compression?: number;
  id: string;
  /** 分页缝在当前 ProseMirror 文档中的映射位置。 */
  pos: number;
  /** 已归一到未缩放 CSS px 的实际布局高度。 */
  height: number;
  /** 已归一到未缩放 CSS px 的分页缝视觉顶边与底边（块间分页缝用于精确分离跨页外边距归属）。 */
  top?: number;
  bottom?: number;
}

export type GapPositionBias = "before" | "after";

/** 指定 position 之前的分页缝累计高度；after 包含同 position 的 side:-1 widget，before 不包含。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-165
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RenderedGapsAndPosition | out=GapHeightPx | does_not=own_decision
 */
export function gapHeightBeforePosition(
  gaps: RenderedPageGap[],
  pos: number,
  bias: GapPositionBias,
): number {
  return gaps.reduce((height, gap) => {
    const precedes = gap.pos < pos || (bias === "after" && gap.pos === pos);
    return precedes ? height + Math.max(0, gap.height) - (gap.compression??0) : height;
  }, 0);
}

/** 可见分页树坐标恢复为无分页缝的连续内容坐标。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-166
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RenderedYAndPosition | out=NormalizedRenderedY | does_not=own_decision
 */
export function normalizeRenderedPositionY(
  renderedY: number,
  pos: number,
  bias: GapPositionBias,
  gaps: RenderedPageGap[],
): number {
  return renderedY - gapHeightBeforePosition(gaps, pos, bias);
}

/** 从带分页缝的可见布局恢复无缝内容高度序列。
 *  分页缝本身没有外边距，widget 的实际 rect.height 已包含其内部 fill/gutter 形成的全部布局高度。
 *  同时处理两类结构性漂移源：
 *  1) 首块上方的 margin-top（firstBlockLeadingTop）必须计入首块高度；
 *  2) 块间分页缝（display: flow-root）打断相邻块外边距塌陷后，利用缝自身的 top/bottom
 *     将上一页末块的 margin-bottom 留在上一页、将下一页首块的 margin-top 归属到下一页，
 *     保证每页块高之和恒等于真实 DOM 中页顶到页尾分页缝的像素跨度。
 *  只读取既有几何，不向正在编辑的 DOM 写入临时测量 class，避免 WebKit 在隐藏/恢复缝时重锚定滚动。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-167
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BlockExtentsAndGaps | out=ExtentDiffList | does_not=own_decision
 */
export function diffExtentsWithoutPageGaps(
  blocks: RenderedBlockExtent[],
  gaps: RenderedPageGap[],
  lastMarginBottom: number,
  firstBlockLeadingTop = 0,
): number[] {
  if (blocks.length === 0) return [];
  const blockGapsByPos = new Map<number, { firstTop: number; lastBottom: number }>();
  for (const gap of gaps) {
    if (gap.top === undefined || gap.bottom === undefined) continue;
    // 多栏分页缝带负 margin-top: -compression，视觉顶边被上拉了 compression px；
    // 还原上一页末块真实底边时必须加回 compression，与 gapHeightBeforePosition 的扣除口径严格守恒。
    const uncompressedTop = gap.top + Math.max(0, gap.compression ?? 0);
    const existing = blockGapsByPos.get(gap.pos);
    if (!existing) {
      blockGapsByPos.set(gap.pos, { firstTop: uncompressedTop, lastBottom: gap.bottom });
    } else {
      existing.firstTop = Math.min(existing.firstTop, uncompressedTop);
      existing.lastBottom = Math.max(existing.lastBottom, gap.bottom);
    }
  }
  const normalizedTops = blocks.map((block) => normalizeRenderedPositionY(
    block.top,
    block.pos,
    "after",
    gaps,
  ));
  const n = blocks.length;
  const heights: number[] = [];
  for (let i = 0; i < n; i++) {
    const block = blocks[i];
    let startY = normalizedTops[i];
    if (i === 0) {
      startY -= Math.max(0, firstBlockLeadingTop);
    } else {
      const gapBefore = blockGapsByPos.get(block.pos);
      if (gapBefore) {
        startY -= Math.max(0, block.top - gapBefore.lastBottom);
      }
    }
    let endY: number;
    if (i < n - 1) {
      const nextBlock = blocks[i + 1];
      const gapAfter = blockGapsByPos.get(nextBlock.pos);
      endY = gapAfter
        ? normalizeRenderedPositionY(gapAfter.firstTop, nextBlock.pos, "before", gaps)
        : normalizedTops[i + 1];
    } else {
      endY = normalizeRenderedPositionY(block.bottom, block.endPos, "before", gaps) + lastMarginBottom;
    }
    heights.push(Math.max(0, endY - startY));
  }
  return heights;
}

/** rect 坐标 → 未缩放 CSS px 的换算因子（2026-07-04 三轮修复·实测定标）：
 *  真机诊断证实 **WKWebView 的 getBoundingClientRect 不包含 CSS zoom**（rect 即未缩放 CSS px，
 *  原先 /zoom 归一化属过度校正——zoom 0.5 时全部尺寸被放大 2 倍）。不假设引擎行为，运行时自校准：
 *  scale = view.dom 的 rect 宽 ÷ computed 宽（computed 恒为未缩放 CSS px）。rect 含 zoom 的引擎
 *  scale≈zoom、不含的引擎 scale≈1——除以 scale 在两种引擎下都得到正确 CSS px。 */
function rectScale(view: EditorView): number {
  const rectW = view.dom.getBoundingClientRect().width;
  const layoutW = parseFloat(window.getComputedStyle(view.dom).width);
  if (!Number.isFinite(rectW) || !Number.isFinite(layoutW) || layoutW <= 0 || rectW <= 0) return 1;
  return rectW / layoutW;
}

interface MeasurableBlock {
  node: PMNode;
  pos: number;
  dom: HTMLElement | null;
  extent: RenderedBlockExtent;
  overlayVisualHeight?: number;
}

type SegmenterPart = { index: number };
type GraphemeSegmenter = { segment(input: string): Iterable<SegmenterPart> };
type SegmenterConstructor = new (
  locales?: string | string[],
  options?: { granularity: "grapheme" },
) => GraphemeSegmenter;

type NaturalLineRect = Pick<DOMRect, "top" | "bottom" | "left" | "right" | "width" | "height">;

interface ParagraphFlowPositions {
  positions: number[];
  contentEnd: number;
  inlineFormulas: Set<number>;
}

function graphemeOffsets(text: string): number[] {
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
  if (Segmenter) {
    const segmenter = new Segmenter(undefined, { granularity: "grapheme" });
    return Array.from(segmenter.segment(text), (part) => part.index);
  }
  const offsets: number[] = [];
  let offset = 0;
  for (const codePoint of text) {
    offsets.push(offset);
    offset += codePoint.length;
  }
  return offsets;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-GUARD-ED-ED-EDIT-020
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ProseMirrorParagraphModel | out=NaturalLineSplitEligibility(textInlineFormulaOrExplicitPageBreakAwareTextLines)
 */
export function isParagraphEligibleForNaturalLineSplit(node: PMNode): boolean {
  if (node.type.name !== "paragraph" || !node.isTextblock || node.content.size === 0) return false;
  let eligible = true, hasPageBreak = false;
  node.forEach(child=>{if(child.type.name==="hardBreak"&&child.attrs.docxPageBreak)hasPageBreak=true;});
  node.forEach(child=>{
    const inlineMath = child.type.name === "math" && child.attrs.display !== "block";
    if (!child.isText && !inlineMath && !(hasPageBreak && child.type.name === "hardBreak")) eligible = false;
  });
  return eligible;
}

/** 顶层普通段落的文字和行内公式各提供自然行的候选起点。 */
function paragraphLineBreakPositions(
  view: EditorView,
  block: MeasurableBlock,
): ParagraphFlowPositions | null {
  if (!isParagraphEligibleForNaturalLineSplit(block.node)
    || !block.dom
    || block.dom.parentElement !== view.dom) return null;

  const contentStart = block.pos + 1;
  const contentEnd = contentStart + block.node.content.size;
  const positions = new Set<number>([contentStart]);
  const inlineFormulas = new Set<number>();
  block.node.forEach((child, offset) => {
    const childStart = contentStart + offset;
    if (child.isText) {
      graphemeOffsets(child.text ?? "").forEach((graphemeOffset) => {
        const position = childStart + graphemeOffset;
        if (position < contentEnd) positions.add(position);
      });
    } else if (child.type.name === "math") {
      positions.add(childStart);
      inlineFormulas.add(childStart);
    }
  });
  if (positions.size < 2) return null;
  return {
    positions: [...positions].sort((a, b) => a - b),
    contentEnd,
    inlineFormulas,
  };
}

/**
 * 行尾断点的保守验证：后一个 grapheme 必须进入更低的视觉行，且水平方向回到行首一侧。
 * 仅纵坐标改变不足以证明换行——字号、上下标等 inline 样式也会改变字形 top。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-GUARD-ED-ED-EDIT-018
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=AdjacentGraphemeClientRectanglesAndTextDirection | out=NaturalVisualLineBoundaryDecision
 */
export function isNaturalLineReset(
  previous: NaturalLineRect,
  next: NaturalLineRect,
  direction: "ltr" | "rtl",
): boolean {
  const verticallyAdvanced = next.top > previous.top + PAGINATION_PLAN_EPSILON
    && next.bottom > previous.bottom + PAGINATION_PLAN_EPSILON;
  if (!verticallyAdvanced) return false;
  return direction === "rtl"
    ? next.right >= previous.right - PAGINATION_PLAN_EPSILON
    : next.left <= previous.left + PAGINATION_PLAN_EPSILON;
}

/** 读取已经撤下段内 widget 的当前可见正文 grapheme 矩形。 */
function renderedTextRect(
  view: EditorView,
  from: number,
  to: number,
): NaturalLineRect | null {
  try {
    const start = view.domAtPos(from, 1);
    const end = view.domAtPos(to, -1);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const clientRect = range.getClientRects().item(0);
    const rect = clientRect ?? range.getBoundingClientRect();
    range.detach();
    if (!Number.isFinite(rect.top)
      || !Number.isFinite(rect.bottom)
      || !Number.isFinite(rect.left)
      || !Number.isFinite(rect.right)
      || (rect.width <= 0 && rect.height <= 0)) return null;
    return rect;
  } catch {
    return null;
  }
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-DATA-ED-ED-EDIT-038
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=unscaledGlyphLineTopsAndMeasuredBlockHeight | out=fontMetricNeutralLineAdvances
 */
export function lineFragmentHeights(tops:number[],flowHeight:number):number[] {
  if(!tops.length)return [];
  return tops.map((top,index)=>index+1<tops.length?tops[index+1]-top:flowHeight-(top-tops[0]));
}

/**
 * 在当前可见 ProseMirror 中定位自然视觉行起点。调用方必须先在同一帧撤下 paragraph-line widget；
 * 因而测量宽度、字体、marks、缩放与最终编辑排版完全同源，不再使用逻辑副本推测行尾。
 */
function measureParagraphFlowBlock(
  view: EditorView,
  block: MeasurableBlock,
  renderedFlowHeight: number,
  leadingSpace = 0,
): RenderedFlowBlock | null {
  const flowPositions = paragraphLineBreakPositions(view, block);
  if (!flowPositions || !block.dom) return null;
  const { positions, contentEnd, inlineFormulas } = flowPositions;
  const scale = rectScale(view);
  const rectCache = new Map<number, NaturalLineRect | null>();
  const rectAt = (index: number) => {
    if (!rectCache.has(index)) {
      const pos = positions[index];
      if (inlineFormulas.has(pos)) {
        const formula = view.nodeDOM(pos);
        rectCache.set(index, formula instanceof HTMLElement ? formula.getBoundingClientRect() : null);
      } else {
        rectCache.set(index, renderedTextRect(view, pos, positions[index + 1] ?? contentEnd));
      }
    }
    return rectCache.get(index) ?? null;
  };
  const blockRect = block.dom.getBoundingClientRect();
  const blockTop = blockRect.top / scale;
  if (!Number.isFinite(blockTop)
    || !Number.isFinite(renderedFlowHeight)
    || renderedFlowHeight <= PAGINATION_PLAN_EPSILON) return null;

  const writingMode = window.getComputedStyle(block.dom).writingMode;
  if (writingMode && writingMode !== "horizontal-tb") return null;
  const direction = window.getComputedStyle(block.dom).direction === "rtl" ? "rtl" : "ltr";
  let currentIndex = 0;
  let currentRect = rectAt(0);
  if (!currentRect) return null;

  const linePositions = [positions[0]];
  const lineTops = [currentRect.top / scale];
  if (inlineFormulas.size) {
    // A formula may be taller than its neighbours. Compare its position along the
    // line as well as vertical overlap, then keep the whole atom on that line.
    let lineRect = currentRect;
    for (let index = 1; index < positions.length; index++) {
      const rect = rectAt(index);
      if (!rect) return null;
      const overlap = Math.min(lineRect.bottom, rect.bottom) - Math.max(lineRect.top, rect.top);
      const reset = direction === "rtl"
        ? rect.right > currentRect.left + PAGINATION_PLAN_EPSILON
        : rect.left < currentRect.right - PAGINATION_PLAN_EPSILON;
      const advanced = (rect.top + rect.bottom) / 2 > (lineRect.top + lineRect.bottom) / 2;
      if (reset && advanced && overlap < Math.min(lineRect.height, rect.height) / 2) {
        linePositions.push(positions[index]);
        lineTops.push(rect.top / scale);
        lineRect = rect;
      } else if (inlineFormulas.has(positions[index - 1]) && !inlineFormulas.has(positions[index])) {
        // Prefer text metrics when a line started with a tall formula.
        if (linePositions[linePositions.length - 1] === positions[index - 1]) lineTops[lineTops.length - 1] = rect.top / scale;
        lineRect = rect;
      }
      currentRect = rect;
    }
  } else {
    while (currentIndex < positions.length - 1) {
      let probe = currentIndex + 1;
      let step = 1;
      let probeRect = rectAt(probe);
      if (!probeRect || probeRect.top < currentRect.top - PAGINATION_PLAN_EPSILON) return null;
      while (probeRect.top <= currentRect.top + PAGINATION_PLAN_EPSILON
        && probe < positions.length - 1) {
        step *= 2;
        probe = Math.min(positions.length - 1, currentIndex + step);
        probeRect = rectAt(probe);
        if (!probeRect || probeRect.top < currentRect.top - PAGINATION_PLAN_EPSILON) return null;
      }
      if (probeRect.top <= currentRect.top + PAGINATION_PLAN_EPSILON) break;

      let low = currentIndex + 1;
      let high = probe;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        const midRect = rectAt(mid);
        if (!midRect || midRect.top < currentRect.top - PAGINATION_PLAN_EPSILON) return null;
        if (midRect.top > currentRect.top + PAGINATION_PLAN_EPSILON) high = mid;
        else low = mid + 1;
      }
      const nextRect = rectAt(low);
      if (!nextRect || nextRect.top <= currentRect.top + PAGINATION_PLAN_EPSILON) return null;
      const previousRect = rectAt(low - 1);
      let modeledBreak=false;
      block.node.forEach((child,offset)=>{const pos=block.pos+1+offset;if(child.type.name==="hardBreak"&&pos>positions[low-1]&&pos<positions[low])modeledBreak=true;});
      if (!previousRect || (!modeledBreak&&!isNaturalLineReset(previousRect, nextRect, direction))) return null;
      linePositions.push(positions[low]);
      lineTops.push(nextRect.top / scale);
      currentIndex = low;
      currentRect = nextRect;
    }
  }

  if (linePositions.length < 2) return null;
  // Font rectangles may extend above a tight line box; advances use differences between measured lines.
  // 首块或页首段落的 margin-top（leadingSpace）必须归入第 0 行，而不是混入末行高度。
  const normalizedLeading = Math.max(0, Math.min(leadingSpace, renderedFlowHeight - PAGINATION_PLAN_EPSILON));
  const heights = lineFragmentHeights(lineTops, renderedFlowHeight - normalizedLeading);
  if (normalizedLeading > 0 && heights.length > 0) heights[0] += normalizedLeading;
  if (heights.some((height) => !Number.isFinite(height) || height <= PAGINATION_PLAN_EPSILON)) return null;
  if (Math.abs(heights.reduce((sum, height) => sum + height, 0) - renderedFlowHeight)
    > PAGINATION_PLAN_EPSILON) return null;

  return {
    blockPos: block.pos,
    kind: "paragraph",
    fragments: heights.map((height, lineIndex): RenderedFlowFragment => ({
      pos: lineIndex === 0 ? block.pos : linePositions[lineIndex],
      height,
      kind: lineIndex === 0 ? "block" : "paragraph-line",
      blockPos: block.pos,
      lineIndex,
      lineCount: heights.length,
    })),
  };
}

function measureTableFlowBlock(
  view: EditorView,
  block: MeasurableBlock,
  height: number,
  gaps: RenderedPageGap[],
): RenderedFlowBlock | null {
  if (!block.dom) return null;
  const scale = rectScale(view);
  const tableTop = normalizeRenderedPositionY(block.extent.top, block.pos, "after", gaps);
  const rows: Array<{ pos: number; top: number; header: boolean }> = [];
  let joinedUntil = 0;
  block.node.forEach((row, offset, index) => {
    const pos = block.pos + 1 + offset;
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLTableRowElement)) return;
    if (index >= joinedUntil) {
      rows.push({
        pos: index === 0 ? block.pos : pos,
        top: index === 0 ? 0 : normalizeRenderedPositionY(dom.getBoundingClientRect().top / scale, pos, "after", gaps) - tableTop,
        header: row.attrs.repeatHeader === true,
      });
    }
    row.forEach((cell) => { joinedUntil = Math.max(joinedUntil, index + (Number(cell.attrs.rowspan) || 1)); });
  });
  if (rows.length < 2) return null;
  const fragments = rows.map((row, index): RenderedFlowFragment => ({
    pos: row.pos,
    height: (rows[index + 1]?.top ?? height) - row.top,
    kind: index === 0 ? "block" : "table-row",
    blockPos: block.pos,
    lineIndex: index,
    lineCount: rows.length,
    rowHeader: row.header,
  }));
  if (fragments.some((row) => !Number.isFinite(row.height) || row.height <= PAGINATION_PLAN_EPSILON)) return null;
  let physicalHeaderRows = 0;
  let scanningHeaders = true;
  let headerSpanUntil = 0;
  block.node.forEach((row, _offset, index) => {
    if (!scanningHeaders) return;
    if (row.attrs.repeatHeader === true || index < headerSpanUntil) {
      physicalHeaderRows = index + 1;
      row.forEach((cell) => {
        headerSpanUntil = Math.max(headerSpanUntil, index + (Number(cell.attrs.rowspan) || 1));
      });
    } else {
      scanningHeaders = false;
    }
  });
  const headers: unknown[] = [];
  for (let index = 0; index < physicalHeaderRows && index < block.node.childCount; index++) {
    headers.push(block.node.child(index).toJSON());
  }
  return {
    blockPos: block.pos, kind: "table", fragments,
    tableHeaderSignature: headers.length ? JSON.stringify(headers) : undefined,
    ...(physicalHeaderRows > 0 ? { tableHeaderRowCount: physicalHeaderRows } : {}),
  };
}

/**
 * 浮动/浮层对象的分页测量守卫（ED-X-R-09 Phase 3）：
 * - front / behind 浮层脱离文档流，返回零占位区间 [lastBottom, lastBottom]，避免拖拽偏移破坏单调高度差；
 * - square-left / square-right 浮动块或含浮动图片的段落把真实底边纳入 activeFloatBottom，
 *   确保伴随正文段落至少覆盖浮动对象底边，靠近页底时整体换页而非被分页缝截断。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-168
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LayoutAwareExtentParams | out=ResolvedExtent | does_not=own_decision
 */
export function resolveLayoutAwareExtent(params: {
  wrapMode: string | null;
  top: number;
  bottom: number;
  floatedChildBottom: number | null;
  lastBottom: number;
  activeFloatBottom: number;
}): { top: number; bottom: number; nextLastBottom: number; nextActiveFloatBottom: number } {
  const { wrapMode, top, bottom, floatedChildBottom, lastBottom, activeFloatBottom } = params;
  if (wrapMode === "front" || wrapMode === "behind") {
    return {
      top: lastBottom,
      bottom: lastBottom,
      nextLastBottom: lastBottom,
      nextActiveFloatBottom: activeFloatBottom,
    };
  }
  const isSideFloat = wrapMode === "square-left" || wrapMode === "square-right";
  const effectiveFloatBottom = Math.max(
    activeFloatBottom,
    isSideFloat ? bottom : 0,
    floatedChildBottom ?? 0,
  );
  const effectiveBottom =
    effectiveFloatBottom > bottom && (isSideFloat || floatedChildBottom !== null || top < effectiveFloatBottom)
      ? effectiveFloatBottom
      : bottom;
  const nextActiveFloatBottom = top >= effectiveFloatBottom ? 0 : effectiveFloatBottom;
  return {
    top,
    bottom: effectiveBottom,
    nextLastBottom: Math.max(lastBottom, effectiveBottom),
    nextActiveFloatBottom,
  };
}

/** 测量视觉流并直接生成 position 型分页方案。
 *  先以位置差分取得所有 Block 高度，只对当前页实际放不下的顶层普通段落启动自然视觉行定位。
 *  调用方在同一 rAF 内只撤下旧 paragraph-line widget；Block 页缝一直保留并从坐标中扣除。
 *  无法取得可靠行几何时按原子 Block 继续。 */
function measurePaginationPlan(
  view: EditorView,
  plan: PageBreakPlan,
  budget: number,
  paragraphGapsRendered: boolean,
  metadata?: DocumentLayoutMetadata,
): PageBreakPlan | null {
  const doc = view.state.doc;
  const scale = rectScale(view);
  const renderedGapRects = new Map<string, { height: number; top: number; bottom: number; appliedCompression: number }>();
  view.dom.querySelectorAll<HTMLElement>(".rm-page-gap[data-rm-page-break-id]").forEach((gap) => {
    const id = gap.dataset.rmPageBreakId;
    if (id) {
      const rect = gap.getBoundingClientRect();
      // 直接读取该缝 DOM 当前实际生效的负 marginTop，确保 renderedGaps.compression 与 DOM 几何 100% 同源，
      // 避免 widget 重建或首帧未同步时 plan.compression 与真实 DOM 负外边距脱节。
      const parsedMarginTop = parseFloat(gap.style.marginTop);
      const appliedCompression = Number.isFinite(parsedMarginTop) ? Math.max(0, -parsedMarginTop) : 0;
      renderedGapRects.set(id, {
        height: rect.height / scale,
        top: rect.top / scale,
        bottom: rect.bottom / scale,
        appliedCompression,
      });
    }
  });
  const expectedRenderedBreaks = paragraphGapsRendered
    ? plan.breaks
    : plan.breaks.filter((pageBreak) => pageBreak.kind !== "paragraph-line");
  // 当应在场的分页缝尚未挂入 DOM 时，本轮不以不完整坐标重排；paragraph-line 在真实行测量态下
  // 被有意撤下，不属于缺失。
  if (!expectedRenderedBreaks.every((pageBreak) => renderedGapRects.has(pageBreak.id))) return null;
  const renderedGaps: RenderedPageGap[] = expectedRenderedBreaks.map((pageBreak) => {
    const rect = renderedGapRects.get(pageBreak.id);
    return {
      id: pageBreak.id,
      pos: pageBreak.pos,
      height: rect?.height ?? 0,
      top: rect?.top,
      bottom: rect?.bottom,
      compression: rect ? rect.appliedCompression : pageBreak.compression,
    };
  });

  const blocks: MeasurableBlock[] = [];
  let lastBottom = 0;
  let activeFloatBottom = 0;
  let lastDom: HTMLElement | null = null;
  // 展平遍历：容器块（orderedList/bulletList）透明，listItem 直接参与测量。
  const flat=flattenBlocks(doc);
  const sectionIds = metadata ? measuredSectionIds(flat, metadata) : [];
  flat.forEach(({ node, pos }) => {
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) {
      blocks.push({
        node,
        pos,
        dom: null,
        extent: { pos, endPos: pos + node.nodeSize, top: lastBottom, bottom: lastBottom },
      });
      return;
    }
    const rect = dom.getBoundingClientRect();
    const rawTop = rect.top / scale;
    const rawBottom = rect.bottom / scale;
    const wrapMode = dom.dataset.ooxmlWrap ?? null;
    const floatedChild =
      !wrapMode
        ? dom.querySelector<HTMLElement>(
            ':scope > .ed-img-view[data-ooxml-wrap="square-left"], :scope > .ed-img-view[data-ooxml-wrap="square-right"]',
          )
        : null;
    const floatedChildBottom = floatedChild ? floatedChild.getBoundingClientRect().bottom / scale : null;
    // 检测锚点块自身或其直接子级携带的 front/behind 浮层对象向下延伸高度，用于分页底边防骑缝校验
    let overlayVisualHeight: number | undefined;
    if (wrapMode === "front" || wrapMode === "behind") {
      const h = rawBottom - rawTop;
      if (Number.isFinite(h) && h > 1) overlayVisualHeight = h;
    } else if (!wrapMode) {
      const overlayChild = dom.querySelector<HTMLElement>(
        ':scope > .ed-img-view[data-ooxml-wrap="front"], :scope > .ed-img-view[data-ooxml-wrap="behind"]',
      );
      if (overlayChild) {
        const h = overlayChild.getBoundingClientRect().bottom / scale - rawTop;
        if (Number.isFinite(h) && h > 1) overlayVisualHeight = h;
      }
    }
    const resolved = resolveLayoutAwareExtent({
      wrapMode,
      top: rawTop,
      bottom: rawBottom,
      floatedChildBottom,
      lastBottom,
      activeFloatBottom,
    });
    blocks.push({
      node,
      pos,
      dom,
      extent: { pos, endPos: pos + node.nodeSize, top: resolved.top, bottom: resolved.bottom },
      ...(overlayVisualHeight !== undefined ? { overlayVisualHeight } : {}),
    });
    lastBottom = resolved.nextLastBottom;
    activeFloatBottom = resolved.nextActiveFloatBottom;
    if (wrapMode !== "front" && wrapMode !== "behind") {
      lastDom = dom;
    }
  });
  // marginBottom 只有末块需要——大文档（数千块）逐块 getComputedStyle 是主要卡顿源之一（2026-07-04）。
  const lastMb = lastDom ? parseFloat(window.getComputedStyle(lastDom).marginBottom) || 0 : 0;
  // 首块 margin-top（如 Heading1 的 space-before）位于 .ProseMirror content-box 顶边与 blocks[0].top 之间，
  // 必须纳入首块高度，否则整篇文档流会相对绝对定位的 .rm-page-backdrop 永久下沉。
  const rootRect = view.dom.getBoundingClientRect();
  const rootPaddingTop = parseFloat(window.getComputedStyle(view.dom).paddingTop) || 0;
  const rootContentTop = rootRect.top / scale + rootPaddingTop;
  const firstMarginTop = blocks[0]?.dom && rootRect.height > 0
    ? Math.max(0, blocks[0].extent.top - rootContentTop)
    : 0;
  const gapBottomByPos = new Map<number, number>();
  for (const gap of renderedGaps) {
    if (gap.bottom === undefined) continue;
    const prev = gapBottomByPos.get(gap.pos);
    gapBottomByPos.set(gap.pos, prev === undefined ? gap.bottom : Math.max(prev, gap.bottom));
  }
  const heights = diffExtentsWithoutPageGaps(
    blocks.map((block) => block.extent),
    renderedGaps,
    lastMb,
    firstMarginTop,
  );
  // 顶层四周环绕块（square-left / square-right）防高度差分归零：
  // 若其脱离文档流且后续块未被推至其底边之下，保底保留其真实视觉高度，避免分页器误算为 0px 吞并分页。
  for (let i = 0; i < blocks.length; i += 1) {
    const wrapMode = blocks[i].dom?.dataset.ooxmlWrap ?? null;
    if (wrapMode !== "square-left" && wrapMode !== "square-right") continue;
    if (heights[i] >= 1) continue;
    const ownHeight = Math.max(0, blocks[i].extent.bottom - blocks[i].extent.top);
    if (ownHeight < 1) continue;
    const nextPushesPast =
      i + 2 < blocks.length && blocks[i + 2].extent.top >= blocks[i].extent.bottom - 1;
    if (!nextPushesPast) {
      heights[i] = ownHeight;
    }
  }
  const effectiveMetadata = resolveEffectiveLayoutMetadataForDoc(view.state.doc, metadata);
  const planner = createPaginationFlowPlanner(budget, effectiveMetadata);
  blocks.forEach((block, index) => {
    const measuredHeight = heights[index] ?? 0;
    const sectionId=sectionIds[index];
    const hardBreaks:number[]=[];
    if(block.node.type.name!=="table")block.node.descendants((node,pos)=>{if(node.type.name==="hardBreak"&&node.attrs.docxPageBreak)hardBreaks.push(block.pos+1+pos);});
    const semantics = {sectionId,keepNext:block.node.attrs.keepNext??undefined,keepLines:block.node.attrs.keepLines??undefined,widowControl:block.node.attrs.widowControl??undefined, forcedLinePositions:hardBreaks.map(pos=>pos+1), breakBefore: Boolean(block.node.attrs.pageBreakBefore),
      ...(block.overlayVisualHeight !== undefined ? { overlayVisualHeight: block.overlayVisualHeight } : {}),
      breakAfter: hardBreaks.includes(block.pos+block.node.nodeSize-2) || (block.node.type.name === "coverPage" && block.node.attrs.breakAfter) || (block.node.type.name === "tocBlock" && block.node.attrs.breakAfter) || (block.node.type.name === "horizontalRule" && block.node.attrs.dataPageBreak === "1")};
    const atomic: RenderedFlowBlock = {
      ...semantics,
      endPos:block.pos+block.node.nodeSize,
      blockPos: block.pos,
      kind: "atomic",
      fragments: [{
        pos: block.pos,
        height: measuredHeight,
        kind: "block",
        blockPos: block.pos,
        lineIndex: 0,
        lineCount: 1,
      }],
    };
    if (block.node.type.name === "table") {
      const table = measureTableFlowBlock(view, block, measuredHeight, renderedGaps);
      planner.append(table ? { ...table, ...semantics, endPos: atomic.endPos } : atomic);
      return;
    }
    if (block.node.type.name !== "paragraph") {
      if(hardBreaks.some(pos=>pos!==block.pos+block.node.nodeSize-2))throw new Error("DOC_LAYOUT_ATOMIC_PAGE_BREAK: 当前原子容器内部包含分页符，不能静默忽略");
      planner.append(atomic);
      return;
    }
    const blockLeadingSpace = index === 0
      ? firstMarginTop
      : gapBottomByPos.has(block.pos)
        ? Math.max(0, block.extent.top - gapBottomByPos.get(block.pos)!)
        : 0;
    const paragraph = measureParagraphFlowBlock(view, block, measuredHeight, blockLeadingSpace);
    if(!paragraph&&hardBreaks.some(pos=>pos!==block.pos+block.node.nodeSize-2))throw new Error("DOC_LAYOUT_PAGE_BREAK_MEASUREMENT: 无法取得显式分页符两侧的真实行盒，正文已保留");
    planner.append(paragraph ? {...paragraph, ...semantics, endPos:block.pos+block.node.nodeSize} : atomic);
  });
  const result=planner.finish();
  return result;
}

/** 解析竖排测量与摆位所用的物理正文宽高：有文档分节元数据时与 `framePlanner` 保持同源，无元数据时回退 `geo`。 */
function resolveVerticalContentBox(
  geo: PageGeometry,
  metadata?: DocumentLayoutMetadata,
): { lineLenPx: number; fillWidthPx: number; pageWidth: number; pageHeight: number; left: number; right: number; top: number; bottom: number } {
  const sec = metadata?.sections?.[0];
  if (sec && Number.isFinite(sec.pageWidth) && Number.isFinite(sec.pageHeight) && sec.pageWidth > 0 && sec.pageHeight > 0) {
    const mmToPx = (mm: number) => (mm / 25.4) * 96;
    const pageWidth = Math.round(sec.pageWidth / 15);
    const pageHeight = Math.round(sec.pageHeight / 15);
    const left = Math.round(mmToPx(sec.settings.marginLeftMm));
    const right = Math.round(mmToPx(sec.settings.marginRightMm));
    const top = Math.round(mmToPx(sec.settings.marginTopMm));
    const bottom = Math.round(mmToPx(sec.settings.marginBottomMm));
    return {
      pageWidth,
      pageHeight,
      left,
      right,
      top,
      bottom,
      lineLenPx: Math.max(200, pageHeight - top - bottom),
      fillWidthPx: Math.max(200, pageWidth - left - right),
    };
  }
  const left = geo.margins?.left ?? geo.marginX;
  const right = geo.margins?.right ?? geo.marginX;
  const top = geo.margins?.top ?? geo.marginY;
  const bottom = geo.margins?.bottom ?? geo.marginY;
  return {
    pageWidth: geo.width,
    pageHeight: geo.height,
    left,
    right,
    top,
    bottom,
    lineLenPx: Math.max(200, geo.height - top - bottom),
    fillWidthPx: Math.max(200, geo.width - left - right),
  };
}

/**
 * 竖排文字方向分页测量（横测竖摆方案）：
 * 在 `.rm-measuring-vertical` 下按 `lineLenPx`（= 纸张正文高度）水平测量每个块的流高度（即竖排列宽），
 * 按 `fillWidthPx`（= 纸张正文宽度）切分多页，再为每页块生成 `rm-vert-block` 竖排位移与负底边距规格。
 */
function measureVerticalPaginationPlan(
  view: EditorView,
  geo: PageGeometry,
  mode: TextFlowDirection,
  metadata?: DocumentLayoutMetadata,
): { plan: PageBreakPlan; verticalBlocks: VerticalBlockPlacement[] } {
  const doc = view.state.doc;
  const scale = rectScale(view);
  const box = resolveVerticalContentBox(geo, metadata);
  const { lineLenPx, fillWidthPx, left: leftMargin, right: rightMargin, top: topMargin, bottom: bottomMargin } = box;

  const blockInputs: VerticalBlockInput[] = [];
  const VERTICAL_BLOCK_GAP_PX = 6;
  doc.forEach((node, pos) => {
    const dom = view.nodeDOM(pos);
    let height = 24;
    if (dom instanceof HTMLElement) {
      const rect = dom.getBoundingClientRect();
      // 直接读取竖排测量态下的真实物理列宽（含 ul/ol 列表缩进、blockquote 边框内边距、表格与拼音度规），
      // 并附加固定列间距，从数学上保证相邻块绝不重叠。
      const measured = rect.width / scale;
      if (Number.isFinite(measured) && measured > 1) {
        height = measured + VERTICAL_BLOCK_GAP_PX;
      }
    }
    const breakBefore = Boolean(node.attrs?.pageBreakBefore);
    const breakAfter =
      (node.type.name === "coverPage" && Boolean(node.attrs?.breakAfter))
      || (node.type.name === "tocBlock" && Boolean(node.attrs?.breakAfter))
      || (node.type.name === "horizontalRule" && node.attrs?.dataPageBreak === "1");
    blockInputs.push({
      from: pos,
      to: pos + node.nodeSize,
      height,
      breakBefore,
      breakAfter,
    });
  });

  const breakPositions = planVerticalPageBreaks(blockInputs, fillWidthPx);
  const verticalBlocks = computeVerticalBlockPlacements(blockInputs, breakPositions, {
    mode,
    lineLenPx,
    fillWidthPx,
  });

  const breaks: PageBreak[] = breakPositions.map((pos, idx) => ({
    id: `vbrk-${idx + 1}-${pos}`,
    pos,
    fill: 0,
    compression: 0,
    kind: "block",
  }));

  // 复用文档布局元数据生成真实物理页框（含页眉/页脚/水印/页边距），页数与竖排断点一一对应。
  const pageCount = Math.max(1, breaks.length + 1);
  let pages: PageFrame[] | undefined;
  const effectiveMetadata = resolveEffectiveLayoutMetadataForDoc(view.state.doc, metadata);
  if (effectiveMetadata) {
    const framePlanner = createPaginationFlowPlanner(lineLenPx, effectiveMetadata);
    for (let p = 0; p < pageCount; p += 1) {
      framePlanner.append({
        blockPos: p,
        endPos: p + 1,
        kind: "atomic",
        breakBefore: p > 0,
        fragments: [{ pos: p, height: 10, kind: "block", blockPos: p, lineIndex: 0, lineCount: 1 }],
      });
    }
    pages = framePlanner.finish().pages?.slice(0, pageCount);
  } else {
    pages = Array.from({ length: pageCount }, (_, i) => ({
      index: i,
      section: 0,
      number: i + 1,
      displayNumber: String(i + 1),
      isFirstInSection: i === 0,
      width: geo.width,
      height: geo.height,
      left: leftMargin,
      right: rightMargin,
      top: topMargin,
      bottom: bottomMargin,
      headerDistance: 36,
      footerDistance: 36,
      header: null,
      footer: null,
      slice: { start: i * lineLenPx, end: (i + 1) * lineLenPx, section: 0, fill: 0 },
    }));
  }

  return {
    plan: {
      breaks,
      lastFill: 0,
      lastCompression: 0,
      pages,
    },
    verticalBlocks,
  };
}

/** 把几何写为编辑器 CSS 变量（TS 值为单一来源，CSS 消费）。 */
function applyGeometryVars(dom: HTMLElement, geo: PageGeometry) {
  dom.style.setProperty("--rm-page-width", `${geo.width}px`);
  dom.style.setProperty("--rm-page-height", `${geo.height}px`);
  dom.style.setProperty("--rm-page-margin-x", `${geo.marginX}px`);
  dom.style.setProperty("--rm-page-margin-y", `${geo.marginY}px`);
  dom.style.setProperty("--rm-page-gap", `${geo.gap}px`);
  for(const side of ["left","right","top","bottom"] as const) dom.style.setProperty(`--rm-page-margin-${side}`,`${geo.margins?.[side]??(side==="left"||side==="right"?geo.marginX:geo.marginY)}px`);
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    pagination: {
      /** 同步纸张、分节与文字方向，只有装载文档或方向切换才重置已显示的计划。 */
      syncPaginationLayout: (
        enabled: boolean,
        geo?: PageGeometry,
        layout?: DocumentLayoutMetadata,
        options?: { reset?: boolean; retry?: boolean; textDirection?: DocTextDirection },
      ) => ReturnType;
    };
  }
  interface Storage {
    pagination: { geometry: PageGeometry; layout?: DocumentLayoutMetadata; textDirection: DocTextDirection };
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-005
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=proseMirrorDocumentSectionMetadataAndResourceRevision | out=pageLayoutDecorationsOrExplicitFailure(noModelChangeNoDirty) | delegate=planMeasuredPages
 */
/// 分页呈现守则（BR-ED-DATA-003）：按测量视觉流在 Block 边界或普通段落视觉行间叠加分页缝
/// Decoration.widget（含页尾补足使每页恒等所选纸张比例，PI-ED-06），不改文档模型、不落盘、分页重排
/// 不产生脏态（仅 setMeta 事务、docChanged=false）；复杂节点与不可测段落原子降级。经 ED 声明的
/// Decoration 扩展点叠加不替换 DOM、不阻挡编辑（X-FORBID-005）；打印/导出归 PRV。
export const PaginationExtension = Extension.create({
  name: "pagination",

  addStorage() {
    return {
      geometry: PAGE_GEOMETRY,
      layout: undefined as DocumentLayoutMetadata | undefined,
      textDirection: "lrTb" as DocTextDirection,
    };
  },

  onCreate() {
    applyGeometryVars(this.editor.view.dom as HTMLElement, this.storage.geometry);
  },

  addCommands() {
    return {
      syncPaginationLayout:
        (
          enabled: boolean,
          geo?: PageGeometry,
          layout?: DocumentLayoutMetadata,
          options: { reset?: boolean; retry?: boolean; textDirection?: DocTextDirection } = { reset: true },
        ) =>
        ({ view, tr, dispatch }) => {
          const current = paginationKey.getState(view.state);
          const signature = (metadata?: DocumentLayoutMetadata) => metadata && JSON.stringify([
            metadata.typography,
            metadata.evenAndOddHeaders,
            metadata.sections.map(({startIndex: _start, endIndex: _end, headers, footers, ...section}) => {
              const content = (variants: typeof headers) => Object.values(variants).map((part) => {
                if (!part) return null;
                const { part: _identity, ...display } = part;
                return display;
              });
              return [section, content(headers), content(footers)];
            }),
          ]);
          const before = this.storage.layout;
          const nextDir = options.textDirection !== undefined
            ? normalizeTextDirection(options.textDirection)
            : this.storage.textDirection;
          const dirChanged = nextDir !== this.storage.textDirection;
          const paperChanged = geo ? !samePageGeometry(this.storage.geometry, geo) : false;
          const geometryChanged = paperChanged || dirChanged || signature(layout) !== signature(before);
          if (!dispatch) return true;
          this.storage.layout = layout;
          this.storage.textDirection = nextDir;
          const forceReset = options.reset === true || dirChanged;
          if (current?.enabled === enabled && !geometryChanged && !forceReset && !options.retry) return true;
          if (current?.enabled && enabled && !paperChanged && !forceReset && !options.retry &&
              !view.composing && current.settledRevision === current.measureRevision && before && layout) {
            const normBefore = normalizeEditorLayoutMetadata(before);
            const normLayout = normalizeEditorLayoutMetadata(layout);
            const refreshed = normBefore && normLayout ? refreshPageObjects(current.plan, normBefore, normLayout) : undefined;
            if (refreshed) {
              tr.setMeta(paginationKey, { plan: refreshed } as PaginationMeta).setMeta("addToHistory", false);
              dispatch(tr);
              return true;
            }
          }
          const viewportAnchor = current?.enabled ? captureViewportAnchor(view) : null;
          const dom=this.editor.view.dom as HTMLElement,t=layout?.typography;
          if(t) {
            const line=String(docxLineHeight(t.lineRule,t.lineRawTwips,t.lineSpacing,t.fontSizePt));
            dom.style.setProperty("--rm-doc-font",resolveDocxFontStack(t.fontFamily).fontFamily);
            dom.style.setProperty("--rm-doc-font-size",`${t.fontSizePt}pt`);dom.style.setProperty("--rm-doc-line-height",line);dom.style.setProperty("--rm-doc-color",t.color);
            dom.style.setProperty("--rm-doc-space-before",`${t.spaceBeforeTwips/15}px`);dom.style.setProperty("--rm-doc-space-after",`${t.spaceAfterTwips/15}px`);
          } else for(const name of ["font","font-size","line-height","color","space-before","space-after"])dom.style.removeProperty(`--rm-doc-${name}`);
          if (geo && (geometryChanged || forceReset)) {
            this.storage.geometry = geo;
            if (forceReset || !current?.plan.pages?.length) applyGeometryVars(view.dom as HTMLElement, geo);
          }
          tr.setMeta(paginationKey, {
            enabled,
            geometryChanged: geometryChanged || options.retry === true,
            layoutReset: forceReset,
          } as PaginationMeta).setMeta("addToHistory", false);
          dispatch(tr);
          if (viewportAnchor) restoreViewportAnchor(view, viewportAnchor);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    installProseMirrorPerf();
    const ext = this;
    let decorationDoc: PMNode | undefined;
    let decorationLayout: DocumentLayoutMetadata | undefined;
    let decorationVertical = false;
    let bodyDecorations = DecorationSet.empty;
    return [
      new Plugin<PaginationState>({
        key: paginationKey,
        state: {
          init: () => ({
            error: null,
            enabled: false,
            plan: EMPTY_PLAN,
            verticalBlocks: [],
            decorations: DecorationSet.empty,
            measuringNaturalLines: false,
            measureRevision: 0,
            measureDelay: 0,
          }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(paginationKey) as PaginationMeta | undefined;
            let enabled = prev.enabled;
            let plan = prev.plan;
            let verticalBlocks = prev.verticalBlocks;
            const measuringNaturalLines = meta?.measuringNaturalLines ?? prev.measuringNaturalLines;
            const measurementModeChanged = measuringNaturalLines !== prev.measuringNaturalLines;
            if (meta?.enabled !== undefined) enabled = meta.enabled;
            if (meta?.plan !== undefined) plan = meta.plan;
            else if (tr.docChanged) plan = mapPageBreakPlan(prev.plan, tr);
            if (meta?.verticalBlocks !== undefined) verticalBlocks = meta.verticalBlocks;
            else if (tr.docChanged && prev.verticalBlocks.length > 0) {
              verticalBlocks = prev.verticalBlocks.map((vb) => ({
                ...vb,
                from: tr.mapping.map(vb.from),
                to: tr.mapping.map(vb.to),
              }));
            }
            const requestedDelay = paginationMeasureDelay({
              wasEnabled: prev.enabled,
              enabled,
              docChanged: tr.docChanged,
              geometryChanged: meta?.geometryChanged === true,
              layoutReset: meta?.layoutReset === true,
            });
            const measureRevision = prev.measureRevision + Number(requestedDelay !== null);
            const measureDelay = requestedDelay ?? prev.measureDelay;
            const settledRevision = meta?.settled ? measureRevision : prev.settledRevision;
            const error = requestedDelay !== null ? null : meta?.failed ?? prev.error;
            if (meta?.failed) return { ...prev, error, plan: EMPTY_PLAN, verticalBlocks: [], decorations: DecorationSet.empty, measuringNaturalLines: false };
            if (!enabled) {
              // 关闭：复位所有分页缝 + end-fill，无残留。
              return {
                error,
                enabled,
                plan: EMPTY_PLAN,
                verticalBlocks: [],
                decorations: DecorationSet.empty,
                measuringNaturalLines: false,
                measureRevision,
                measureDelay,
                settledRevision,
              };
            }
            // 新文档或文字方向切换必须清空上一计划；纸张变化则保留旧断点到即时结算，避免先撤缝再加缝。
            if (meta?.layoutReset) {
              return {
                error,
                enabled,
                plan: EMPTY_PLAN,
                verticalBlocks: [],
                decorations: DecorationSet.empty,
                measuringNaturalLines: false,
                measureRevision,
                measureDelay,
                settledRevision,
              };
            }
            // 同步自然行测量会暂时撤下 paragraph-line widget 与竖排变换装饰；最终 plan 与测量模式在同一事务恢复。
            if (meta?.plan !== undefined || meta?.verticalBlocks !== undefined || measurementModeChanged) {
              const verticalChanged = meta?.verticalBlocks !== undefined;
              return {
                error,
                enabled,
                plan,
                verticalBlocks,
                decorations: measurementModeChanged || verticalChanged || shouldRebuildPageGapDecorations(prev.plan, plan)
                  ? buildDecorations(newState.doc, plan, measuringNaturalLines, verticalBlocks)
                  : prev.decorations,
                measuringNaturalLines,
                measureRevision,
                measureDelay,
                settledRevision,
              };
            }
            const mappedDecorations = tr.docChanged
              ? prev.decorations.map(tr.mapping, tr.doc)
              : prev.decorations;
            return {
              error,
              enabled,
              plan,
              verticalBlocks,
              // 输入事务先映射 widget，下一测量帧按当前正文结算。
              decorations: tr.docChanged && plan.breaks.length !== prev.plan.breaks.length
                ? buildDecorations(newState.doc, plan, measuringNaturalLines, verticalBlocks)
                : mappedDecorations,
              measuringNaturalLines,
              measureRevision,
              measureDelay,
              settledRevision,
              lastInlineEditIndex: tr.docChanged && meta?.geometryChanged !== true && meta?.layoutReset !== true
                ? singleInlineEditIndex(tr)
                : null,
            };
          },
        },
        props: {
          decorations(state) {
            const pagination=paginationKey.getState(state);
            if(!pagination?.enabled)return DecorationSet.empty;
            const layout = ext.storage.layout;
            const isVert = isVerticalTextDirection(ext.storage.textDirection);
            if (decorationDoc !== state.doc || decorationLayout !== layout || decorationVertical !== isVert) {
              decorationDoc = state.doc;
              decorationLayout = layout;
              decorationVertical = isVert;
              const fontDecos = documentFontDecorations(state.doc, layout?.typography?.fontFamily);
              bodyDecorations = isVert
                ? fontDecos
                : sectionGeometryDecorations(state.doc, layout).add(state.doc, fontDecos.find());
            }
            return bodyDecorations.add(state.doc, pagination.decorations.find());
          },
        },
        view: (initialView: EditorView) => {
          const syncClass = (v: EditorView) => {
            const on = paginationKey.getState(v.state)?.enabled ?? false;
            v.dom.classList.toggle("rm-paginated", on);
          };
          syncClass(initialView);
          let measureDebounce: number | null = null;
          let measureFrame: number | null = null;
          let destroyed = false;
          let isComposing = false;
          let measureEpoch = 0;
          const followUp = new FollowUpChain();
          const lastBlockHeights = new Map<number, MeasuredBlockSnapshot>();
          let resourceController:AbortController|null=null;
          const run = new LayoutRun();
          const recordTopBlockHeights = (view: EditorView) => {
            lastBlockHeights.clear();
            let pos = 0;
            for (let i = 0; i < view.state.doc.childCount; i += 1) {
              const child = view.state.doc.child(i);
              if (child.type.name === "paragraph" || child.type.name === "heading") {
                const dom = view.nodeDOM(pos);
                if (dom instanceof HTMLElement) {
                  const rect = dom.getBoundingClientRect();
                  if (Number.isFinite(rect.height) && rect.height > 0) {
                    lastBlockHeights.set(i, {
                      height: rect.height,
                      empty: (dom.textContent ?? "").trim().length === 0,
                    });
                  }
                }
              }
              pos += child.nodeSize;
            }
          };
          const failLayout = (view: EditorView, epoch: number, message: string) => {
            if (destroyed || epoch !== measureEpoch) return;
            run.advance(epoch, "Failed");
            view.dispatch(view.state.tr.setMeta(paginationKey, { failed: message, measuringNaturalLines: false } as PaginationMeta).setMeta("addToHistory", false));
          };
          const clearScheduledMeasure = () => {
            resourceController?.abort();resourceController=null;
            if (measureDebounce !== null) {
              window.clearTimeout(measureDebounce);
              measureDebounce = null;
            }
            if (measureFrame !== null) {
              cancelAnimationFrame(measureFrame);
              measureFrame = null;
            }
          };
          const commitSettledPlan = (
            view: EditorView,
            next: PageBreakPlan,
            epoch: number,
            preMeasurementAnchor: PaginationViewportAnchor | null,
          ) => {
            const cur = paginationKey.getState(view.state);
            if (!cur?.enabled || destroyed || epoch !== measureEpoch) return;
            const viewportAnchor = preMeasurementAnchor ?? captureViewportAnchor(view);
            // 分页缝首次挂载或断点位置变更会打断相邻块 CSS margin-collapse；
            // 通过 FollowUpChain（最多 6 轮、同原因最多 3 次）做有界收敛并阻断振荡死循环。
            if (!sameBreaks(cur.plan, next) && next.breaks.length > 0) {
              const verdict = followUp.request("break-convergence", next.breaks[0]?.pos ?? null);
              if (verdict === "run") {
                followUp.beginPass();
                view.dispatch(
                  view.state.tr
                    .setMeta(paginationKey, {
                      plan: next,
                      measuringNaturalLines: false,
                    } as PaginationMeta)
                    .setMeta("addToHistory", false),
                );
                if (viewportAnchor && !destroyed && epoch === measureEpoch) {
                  restoreViewportAnchor(view, viewportAnchor);
                }
                if (!destroyed && epoch === measureEpoch) {
                  measureAfterLayout(view, epoch, 0);
                }
                return;
              }
            }
            run.advance(epoch, "Stable");
            recordTopBlockHeights(view);
            if (samePlan(next, cur.plan) && JSON.stringify(next.pageObjectMetrics) === JSON.stringify(cur.plan.pageObjectMetrics)) {
              view.dispatch(
                view.state.tr
                  .setMeta(paginationKey, {
                    settled: true,
                    measuringNaturalLines: false,
                  } as PaginationMeta)
                  .setMeta("addToHistory", false),
              );
              if (viewportAnchor) restoreViewportAnchor(view, viewportAnchor);
              return;
            }
            view.dispatch(
              view.state.tr
                .setMeta(paginationKey, {
                  plan: next,
                  verticalBlocks: [],
                  settled: true,
                  measuringNaturalLines: false,
                } as PaginationMeta)
                .setMeta("addToHistory", false),
            );
            // ProseMirror 已先完成 Decoration/Selection/preserve；这里只校验并修正剩余残差。
            if (viewportAnchor && !destroyed && epoch === measureEpoch) {
              restoreViewportAnchor(view, viewportAnchor);
            }
          };
          const measureAfterLayout = (view: EditorView, epoch: number, retry = 0) => {
            measureFrame = requestAnimationFrame(() => {
              measureFrame = null;
              let preMeasurementAnchor: PaginationViewportAnchor | null = null;
              try {
                if (destroyed || isComposing || view.composing || epoch !== measureEpoch) return;
                const beforeMeasure = paginationKey.getState(view.state);
                if (!beforeMeasure?.enabled) return;
                const textDir = ext.storage.textDirection;
                const isVertical = isVerticalTextDirection(textDir);
                const hasParagraphGaps =
                  isVertical
                  || Boolean(beforeMeasure.verticalBlocks.length)
                  || Boolean(beforeMeasure.plan.placements?.length)
                  || beforeMeasure.plan.breaks.some(
                    (pageBreak) => pageBreak.kind === "paragraph-line",
                  );
                if (hasParagraphGaps) {
                  // 同一 rAF 回调内先撤下段内 widget 与竖排变换装饰、强制读取真实可见行盒、再恢复最终 plan。
                  // 浏览器在回调返回前不会绘制中间态；Block 页缝始终保留，物理分页未被关闭。
                  preMeasurementAnchor = captureViewportAnchor(view);
                  view.dispatch(
                    view.state.tr
                      .setMeta(paginationKey, { measuringNaturalLines: true } as PaginationMeta)
                      .setMeta("addToHistory", false),
                  );
                }
                if(run.state!=="Measuring")run.advance(epoch, "Measuring");
                if (isVertical) {
                  const geo = ext.storage.geometry;
                  const normalizedMeta = normalizeEditorLayoutMetadata(ext.storage.layout);
                  const { lineLenPx } = resolveVerticalContentBox(geo, normalizedMeta);
                  const dom = view.dom as HTMLElement;
                  let verticalResult: { plan: PageBreakPlan; verticalBlocks: VerticalBlockPlacement[] };
                  dom.style.setProperty("--rm-vert-measure-h", `${lineLenPx}px`);
                  dom.dataset.rmVertMode = textDir;
                  dom.classList.add("rm-measuring-vertical");
                  try {
                    verticalResult = measureVerticalPaginationPlan(
                      view,
                      geo,
                      textDir,
                      normalizedMeta,
                    );
                  } finally {
                    dom.classList.remove("rm-measuring-vertical");
                    delete dom.dataset.rmVertMode;
                    dom.style.removeProperty("--rm-vert-measure-h");
                  }
                  run.advance(epoch, "Planning");
                  run.advance(epoch, "Stable");
                  view.dispatch(
                    view.state.tr
                      .setMeta(paginationKey, {
                        plan: verticalResult.plan,
                        verticalBlocks: verticalResult.verticalBlocks,
                        settled: true,
                        measuringNaturalLines: false,
                      } as PaginationMeta)
                      .setMeta("addToHistory", false),
                  );
                  if (preMeasurementAnchor && !destroyed && epoch === measureEpoch) {
                    restoreViewportAnchor(view, preMeasurementAnchor);
                  }
                  return;
                }
                const budget = pageContentHeight(ext.storage.geometry);
                const nextPlan = measurePaginationPlan(
                  view,
                  beforeMeasure.plan,
                  budget,
                  !hasParagraphGaps,
                  normalizeEditorLayoutMetadata(ext.storage.layout),
                );
                if (!nextPlan) {
                  if (hasParagraphGaps && paginationKey.getState(view.state)?.measuringNaturalLines) {
                    view.dispatch(
                      view.state.tr
                        .setMeta(paginationKey, { measuringNaturalLines: false } as PaginationMeta)
                        .setMeta("addToHistory", false),
                    );
                    if (preMeasurementAnchor) restoreViewportAnchor(view, preMeasurementAnchor);
                  }
                  if (retry < 2) measureAfterLayout(view, epoch, retry + 1);
                  else failLayout(view, epoch, "页面布局测量未收敛，正文已保留，请重试布局。");
                  return;
                }
                run.advance(epoch,"Planning");
                commitSettledPlan(view, nextPlan, epoch, preMeasurementAnchor);
              } catch (error) {
                if (preMeasurementAnchor) restoreViewportAnchor(view, preMeasurementAnchor);
                failLayout(view, epoch, error instanceof Error ? error.message : String(error));
              }
            });
          };
          const scheduleMeasure = (view: EditorView, delay: number, reusePending = false) => {
            // A queued frame measures the latest editor state, including edits received since it was queued.
            if (reusePending && (measureDebounce !== null || measureFrame !== null)) return;
            const epoch = run.begin();
            measureEpoch = epoch;
            followUp.reset();
            clearScheduledMeasure();
            const st = paginationKey.getState(view.state);
            if (!st?.enabled || isComposing || view.composing) return;
            measureDebounce = window.setTimeout(() => {
              measureDebounce = null;
              const controller=new AbortController();resourceController=controller;
              void awaitLayoutResources(view.dom as HTMLElement,controller.signal).then(()=>{
                if(!destroyed&&epoch===measureEpoch)measureAfterLayout(view,epoch);
              }).catch((error:unknown)=>{
                if(!controller.signal.aborted)failLayout(view,epoch,error instanceof Error?error.message:String(error));
              });
            }, delay);
          };
          // 只订阅真正的外部布局输入。不能观察整个 ProseMirror：分页 widget/end-fill 本身会改变其高度，
          // 进而把自身渲染误判为内容变化，导致页面越靠后越严重的重排振荡。
          const measuredImages = new Map<string, string>();
          const onExternalLayoutChange = (event?: Event) => {
            const image = event?.target;
            if (image instanceof HTMLImageElement) {
              const source = image.currentSrc || image.src;
              const dimensions = `${event?.type}:${image.naturalWidth}:${image.naturalHeight}`;
              if (measuredImages.get(source) === dimensions) return;
              measuredImages.set(source, dimensions);
            }
            scheduleMeasure(initialView, 0);
          };
          const onCompositionStart = () => {
            isComposing = true;
            run.cancel();
            measureEpoch += 1;
            clearScheduledMeasure();
          };
          const onCompositionEnd = () => {
            isComposing = false;
            scheduleMeasure(initialView, 0);
          };
          const fontSet = typeof document !== "undefined" ? document.fonts : undefined;
          initialView.dom.addEventListener("load", onExternalLayoutChange, true);
          initialView.dom.addEventListener("error", onExternalLayoutChange, true);
          initialView.dom.addEventListener("compositionstart", onCompositionStart);
          initialView.dom.addEventListener("compositionend", onCompositionEnd);
          fontSet?.addEventListener?.("loadingdone", onExternalLayoutChange);
          void fontSet?.ready.then(() => {
            if (!destroyed) onExternalLayoutChange();
          });
          return {
            destroy: () => {
              destroyed = true;
              run.cancel();
              clearScheduledMeasure();
              initialView.dom.removeEventListener("load", onExternalLayoutChange, true);
              initialView.dom.removeEventListener("error", onExternalLayoutChange, true);
              initialView.dom.removeEventListener("compositionstart", onCompositionStart);
              initialView.dom.removeEventListener("compositionend", onCompositionEnd);
              fontSet?.removeEventListener?.("loadingdone", onExternalLayoutChange);
            },
            update: (view: EditorView, previousState) => {
              const st = paginationKey.getState(view.state);
              const previous = paginationKey.getState(previousState);
              view.dom.classList.toggle("rm-paginated", Boolean(st?.enabled && !st.error));
              (view.dom as HTMLElement).dataset.layoutStatus = st?.error ? "Failed" : run.state;
              // 同步稳定 gap/end-fill CSS 变量；fill 改变不能重建同一 widget。
              if (st?.enabled) {
                applyGapFills(view.dom as HTMLElement, st.plan);
                if(st.plan.pages?.length) {
                  const dom=view.dom as HTMLElement,first=st.plan.pages[0],last=st.plan.pages[st.plan.pages.length-1];
                  dom.style.setProperty("--rm-page-end-compression",`${st.plan.lastCompression??0}px`);
                  dom.style.setProperty("--rm-page-width",`${Math.max(...st.plan.pages.map(p=>p.width))}px`);
                  dom.style.setProperty("--rm-page-margin-left",`${first.left}px`);
                  dom.style.setProperty("--rm-page-margin-right",`${first.right}px`);
                  dom.style.setProperty("--rm-page-margin-top",`${first.top}px`);
                  dom.style.setProperty("--rm-page-margin-bottom",`${last.bottom}px`);
                }
                applyEndFill(view.dom as HTMLElement, st.plan.lastFill || 0);
                if (!st.measuringNaturalLines) {
                  syncPageBackdropsToRealGaps(view.dom as HTMLElement, st.plan);
                }
              } else {
                applyEndFill(view.dom as HTMLElement, 0);
              }
              if (st?.enabled && st.measureRevision !== previous?.measureRevision) {
                if (
                  !isVerticalTextDirection(ext.storage.textDirection) &&
                  view.state.doc !== previousState.doc &&
                  st.lastInlineEditIndex != null &&
                  st.lastInlineEditIndex < view.state.doc.childCount
                ) {
                  let startPos = 0;
                  for (let i = 0; i < st.lastInlineEditIndex; i += 1) {
                    startPos += view.state.doc.child(i).nodeSize;
                  }
                  const child = view.state.doc.child(st.lastInlineEditIndex);
                  const dom = view.nodeDOM(startPos);
                  if (
                    canSkipSingleBlockRepagination(
                      dom instanceof HTMLElement ? dom : null,
                      startPos,
                      startPos + child.nodeSize,
                      lastBlockHeights.get(st.lastInlineEditIndex),
                      st.plan,
                    )
                  ) {
                    return;
                  }
                }
                scheduleMeasure(view, st.measureDelay, view.state.doc !== previousState.doc);
              }
            },
          };
        },
      }),
    ];
  },
});
