import { normalizeChartData } from "../components/ed/extensions/ColumnChart";
import { buildCharIndexMap } from "./charIndexMap";
import { computeCanonicalBlockFingerprint, stableJson } from "./fingerprint";
import { buildDocumentOutline, type OutlineHeadingNode } from "./queryEngine";
import { resolveEffectiveBlockStyle, type StyleRegistryCascadeEntry } from "./styleCascade";
import type { DocxUniversalState, InlineAtomEntry, InlineRunInfo } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-141, BR-ED-DATA-003-DATA-ED-ED-EDIT-141
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-ED-DATA-003
 * boundary: in=DocxUniversalStateAndOptionalLayoutMetrics | out=DominantStyleDeltaProjectionAndLayoutFeedback | does_not=mutate_state_or_access_dom
 */

export interface LayoutBlockMetric {
  page: number;
  heightPx: number;
  overflowsPage?: boolean;
  splitAcrossPages?: boolean;
}

export interface LayoutGeometryMetrics {
  totalPages: number;
  prevTotalPages?: number;
  blockMetrics: Record<string, LayoutBlockMetric>;
}

export interface LayoutGeometryFeedback {
  totalPages: number;
  pageDelta: number;
  orphanHeadings: Array<{ blockId: string; text: string; headingPage: number; nextBlockPage: number }>;
  splitTables: Array<{ blockId: string; page: number }>;
  overflowBlocks: Array<{ blockId: string; page: number; heightPx: number }>;
}

export interface ChartBlockSummary {
  title: string;
  chartType: string;
  categories: string[];
  series: Array<{ name: string; values: number[]; color?: string }>;
}

export interface DeltaBlockProjection {
  blockId: string;
  blockIndex: number;
  nodeType: string;
  headingLevel?: number;
  /** S3：表格块的规范 tableId 与行列摘要，消除 b_tbl_* 与 b_x_* 双 ID 割裂。 */
  tableId?: string;
  tableSummary?: { rows: number; cols: number };
  /** Wave 5 F3：图表块的结构化摘要（title / chartType / categories / series），避免 Agent 误判为空占位块。 */
  chartSummary?: ChartBlockSummary;
  /** S3：独立图片段落的规范 binderImageId。 */
  binderImageId?: string;
  /** S4：复合容器块（table / list / callout / blockquote / coverPage）的直接子项数。 */
  childCount?: number;
  styleId: string | null;
  ownStyle: Record<string, unknown>;
  /** S4：仅包含与 `ownStyle` 存在差异的继承/计算样式，避免重复冗余；无差异时省略。 */
  effectiveStyle?: Record<string, unknown>;
  logicalText: string;
  atoms?: InlineAtomEntry[];
  /** 块内占比最高的主字符样式；无显式字符样式时省略。 */
  dominantMarks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  /** 仅列出与主样式不同的差异片段；无差异时省略。 */
  deltaRuns?: InlineRunInfo[];
  fingerprint: string;
  /** S4：普通未受保护块省略静态 10 项全量列表；仅受保护块或显式请求 `includeCapabilities: true` 时返回。 */
  capabilities?: string[];
  page?: number;
}

export interface DocumentOverviewProjection {
  docRevision: number;
  contentHash: string;
  totalBlocks: number;
  outline: OutlineHeadingNode[];
  tableIds: string[];
  /** S3：表格块规范身份映射（blockId ↔ tableId + 行列规模）。 */
  tables?: Array<{ blockId: string; tableId: string; rows: number; cols: number }>;
  imageIds: string[];
  /** S3：图片块规范身份映射（blockId ↔ binderImageId）。 */
  images?: Array<{ blockId: string; binderImageId: string; alt?: string }>;
  sideDomains: {
    sectionCount: number;
    textDirections: string[];
    headerFooterUris: string[];
    styleIds: string[];
    numberingIds: string[];
    footnoteCount: number;
    endnoteCount: number;
    bookmarkCount: number;
    unresolvedCommentCount: number;
    pendingRevisionCount: number;
    watermarkSections: number[];
    metaTitle?: string;
    assetCount: number;
  };
  layoutFeedback?: LayoutGeometryFeedback;
}

/** 独有分页几何反馈桥（Layout Geometry Bridge）：将渲染层分页几何信号转化为代理可决策的版面诊断。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-387
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LayoutGeometryMetrics | out=LayoutGeometryFeedback | does_not=own_decision
 */
export function projectLayoutGeometryFeedback(
  state: DocxUniversalState,
  metrics: LayoutGeometryMetrics,
): LayoutGeometryFeedback {
  const orphanHeadings: LayoutGeometryFeedback["orphanHeadings"] = [];
  const splitTables: LayoutGeometryFeedback["splitTables"] = [];
  const overflowBlocks: LayoutGeometryFeedback["overflowBlocks"] = [];

  const doc = state.editorState.doc;
  for (let i = 0; i < doc.childCount; i += 1) {
    const child = doc.child(i);
    const bid = typeof child.attrs?.blockId === "string" ? child.attrs.blockId : "";
    if (!bid) continue;
    const m = metrics.blockMetrics[bid];
    if (!m) continue;

    if (m.overflowsPage) {
      overflowBlocks.push({ blockId: bid, page: m.page, heightPx: m.heightPx });
    }
    if (child.type.name === "table" && m.splitAcrossPages) {
      splitTables.push({ blockId: bid, page: m.page });
    }
    if (child.type.name === "heading" && i + 1 < doc.childCount) {
      const nextChild = doc.child(i + 1);
      const nextBid = typeof nextChild.attrs?.blockId === "string" ? nextChild.attrs.blockId : "";
      const nextM = nextBid ? metrics.blockMetrics[nextBid] : undefined;
      if (nextM && nextM.page > m.page) {
        orphanHeadings.push({
          blockId: bid,
          text: child.textContent.trim(),
          headingPage: m.page,
          nextBlockPage: nextM.page,
        });
      }
    }
  }

  return {
    totalPages: metrics.totalPages,
    pageDelta: metrics.prevTotalPages !== undefined ? metrics.totalPages - metrics.prevTotalPages : 0,
    orphanHeadings,
    splitTables,
    overflowBlocks,
  };
}

/** 产出高信噪比文档全景总览（含大纲、表/图规范索引、8 大非内容域摘要及可选分页几何反馈）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-388
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=UniversalState | out=DocumentOverviewProjection | does_not=own_decision
 */
export function projectDocumentOverview(
  state: DocxUniversalState,
  layoutMetrics?: LayoutGeometryMetrics,
): DocumentOverviewProjection {
  const tableIds: string[] = [];
  const tables: Array<{ blockId: string; tableId: string; rows: number; cols: number }> = [];
  const imageIds: string[] = [];
  const images: Array<{ blockId: string; binderImageId: string; alt?: string }> = [];
  let totalBlocks = 0;

  // S4：totalBlocks 对齐顶层块数，与 docx_inspect(mode="blocks") 默认顶层视图口径完全一致
  state.editorState.doc.forEach((child) => {
    if (typeof child.attrs?.blockId === "string" && child.attrs.blockId) {
      totalBlocks += 1;
    }
  });

  state.editorState.doc.descendants((node) => {
    if (node.type.name === "table" && typeof node.attrs?.tableId === "string") {
      const tableId = node.attrs.tableId;
      const blockId = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : tableId;
      const rows = node.childCount;
      const cols = rows > 0 ? node.child(0).childCount : 0;
      tableIds.push(tableId);
      tables.push({ blockId, tableId, rows, cols });
    }
    if (
      node.type.name === "paragraph"
      && node.childCount === 1
      && node.firstChild?.type.name === "image"
      && typeof node.firstChild.attrs?.binderImageId === "string"
    ) {
      const binderImageId = node.firstChild.attrs.binderImageId;
      const blockId = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : binderImageId;
      const alt = typeof node.firstChild.attrs?.alt === "string" && node.firstChild.attrs.alt.trim()
        ? node.firstChild.attrs.alt.trim()
        : undefined;
      imageIds.push(binderImageId);
      images.push({ blockId, binderImageId, ...(alt ? { alt } : {}) });
      return false;
    }
    if (node.type.name === "image" && typeof node.attrs?.binderImageId === "string") {
      const binderImageId = node.attrs.binderImageId;
      imageIds.push(binderImageId);
      const alt = typeof node.attrs?.alt === "string" && node.attrs.alt.trim()
        ? node.attrs.alt.trim()
        : undefined;
      images.push({ blockId: binderImageId, binderImageId, ...(alt ? { alt } : {}) });
    }
    return true;
  });

  const s = state.sideState;
  return {
    docRevision: state.docRevision,
    contentHash: state.contentHash,
    totalBlocks,
    outline: buildDocumentOutline(state),
    tableIds,
    ...(tables.length > 0 ? { tables } : {}),
    imageIds,
    ...(images.length > 0 ? { images } : {}),
    sideDomains: {
      sectionCount: s.sections.length,
      textDirections: s.sections.map((sec) => sec.textDirection),
      headerFooterUris: Object.keys(s.headersFooters),
      styleIds: Object.keys(s.styles),
      numberingIds: Object.keys(s.numbering),
      footnoteCount: Object.keys(s.notes.footnotes).length,
      endnoteCount: Object.keys(s.notes.endnotes).length,
      bookmarkCount: Object.keys(s.notes.bookmarks).length,
      unresolvedCommentCount: Object.values(s.review.comments).filter((c) => !c.resolved).length,
      pendingRevisionCount: Object.values(s.review.revisions).filter((r) => r.status === "pending").length,
      watermarkSections: Object.keys(s.watermarks).map(Number),
      metaTitle: s.meta.title,
      assetCount: Object.keys(s.assets).length,
    },
    ...(layoutMetrics ? { layoutFeedback: projectLayoutGeometryFeedback(state, layoutMetrics) } : {}),
  };
}

export interface ProjectBlocksOptions {
  blockIds?: readonly string[];
  startIndex?: number;
  limit?: number;
  layoutMetrics?: LayoutGeometryMetrics;
  /** S4：默认 `false` 仅返回顶层结构块（避免将表格单元格/列表子项/callout 子段落无差别拍平）；传 `true` 时展开全部嵌套块并继承顶层页码。 */
  includeNested?: boolean;
  /** S4：默认 `false`（普通未受保护块省略静态 10 项 capabilities）；传 `true` 时总是附带 capabilities。 */
  includeCapabilities?: boolean;
}

function buildChartSummary(node: import("@tiptap/pm/model").Node): ChartBlockSummary {
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  const title = typeof attrs.title === "string" ? attrs.title.trim() : "";
  const chartType = typeof attrs.chartType === "string" && attrs.chartType.trim()
    ? attrs.chartType.trim()
    : "column";
  const normalized = normalizeChartData(attrs);
  return {
    title,
    chartType,
    categories: [...normalized.categories],
    series: normalized.series.map((s) => ({
      name: s.name,
      values: [...s.values],
      ...(s.color ? { color: s.color } : {}),
    })),
  };
}

function summarizeContainerText(node: import("@tiptap/pm/model").Node): string {
  if (node.type.name === "table") {
    const rowPreviews: string[] = [];
    const maxRows = Math.min(node.childCount, 2);
    for (let r = 0; r < maxRows; r += 1) {
      const row = node.child(r);
      const cells: string[] = [];
      row.forEach((cell) => {
        cells.push(cell.textContent.trim().replace(/\s+/g, " "));
      });
      rowPreviews.push(cells.join(" | "));
    }
    const preview = rowPreviews.join(" / ");
    return preview.length > 160 ? `${preview.slice(0, 157)}...` : preview;
  }
  if (node.type.name === "columnChart") {
    const summary = buildChartSummary(node);
    const seriesText = summary.series
      .map((s) => `${s.name}${s.color ? `(${s.color})` : ""}=[${s.values.join(",")}]`)
      .join("; ");
    const parts = [
      `[chart:${summary.chartType}]`,
      summary.title || "未命名图表",
      summary.categories.length > 0 ? `categories=[${summary.categories.join(",")}]` : "",
      seriesText ? `series: ${seriesText}` : "",
    ].filter(Boolean);
    const preview = parts.join(" | ");
    return preview.length > 240 ? `${preview.slice(0, 237)}...` : preview;
  }
  if (node.type.name === "tocBlock") {
    const tocTitle = typeof node.attrs?.tocTitle === "string" && node.attrs.tocTitle.trim()
      ? node.attrs.tocTitle.trim()
      : "目录";
    const maxLevel = Number(node.attrs?.maxLevel ?? 3);
    let entryCount = 0;
    if (typeof node.attrs?.entriesJson === "string") {
      try {
        const parsed = JSON.parse(node.attrs.entriesJson);
        if (Array.isArray(parsed)) entryCount = parsed.length;
      } catch (err) {
        // ignore malformed entriesJson (ADU §5.5 log on catch)
        console.debug("[ED-ED-EDIT] projectTocBlock malformed entriesJson:", err instanceof Error ? err.message : String(err));
      }
    }
    return `[toc] ${tocTitle} (maxLevel=${maxLevel}, entries=${entryCount})`;
  }
  if (node.type.name === "shape") {
    const preset = typeof node.attrs?.preset === "string" && node.attrs.preset.trim()
      ? node.attrs.preset.trim()
      : "rect";
    const text = typeof node.attrs?.text === "string" ? node.attrs.text.trim() : "";
    const preview = text ? `[shape:${preset}] ${text}` : `[shape:${preset}]`;
    return preview.length > 240 ? `${preview.slice(0, 237)}...` : preview;
  }
  if (node.type.name === "mathBlock" || node.type.name === "math") {
    const latex = typeof node.attrs?.latex === "string" ? node.attrs.latex.trim() : "";
    const preview = latex ? `[math] ${latex}` : "[math]";
    return preview.length > 240 ? `${preview.slice(0, 237)}...` : preview;
  }
  const raw = node.textContent;
  return raw.length > 240 ? `${raw.slice(0, 237)}...` : raw;
}

function diffEffectiveStyle(
  own: Record<string, unknown>,
  effective: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const diff: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(effective)) {
    if (v === undefined) continue;
    if (stableJson(own[k]) !== stableJson(v)) {
      diff[k] = v;
    }
  }
  return Object.keys(diff).length > 0 ? diff : undefined;
}

/**
 * 主样式差量块序列化（Dominant-Style Delta Serialization）：
 * - S4 默认输出紧凑顶层结构视图（`includeNested=false`），不再把表格全部单元格、callout/列表内部子段落拍平为巨型数组；
 * - 嵌套块展开或按 `blockIds` 精准点查时，子块自动继承外层顶层块的 `page` 属性；
 * - 省略空的 `atoms`/`deltaRuns`/`dominantMarks`、与 `ownStyle` 重复的 `effectiveStyle`，以及普通未受保护块的静态 `capabilities`。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-389
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BlocksAndDeltaStyle | out=BlocksWithDeltaStyle | does_not=own_decision
 */
export function projectBlocksWithDeltaStyle(
  state: DocxUniversalState,
  options: ProjectBlocksOptions = {},
): DeltaBlockProjection[] {
  const styleRegistry = new Map<string, StyleRegistryCascadeEntry>();
  for (const def of Object.values(state.sideState.styles)) {
    styleRegistry.set(def.styleId, {
      styleId: def.styleId,
      basedOn: def.basedOn ?? undefined,
      paragraph: def.paragraph,
      run: def.run,
    });
  }

  const filterIds = options.blockIds?.length ? new Set(options.blockIds) : null;
  const includeNested = Boolean(options.includeNested || filterIds);
  const includeCapabilities = Boolean(options.includeCapabilities);
  const out: DeltaBlockProjection[] = [];
  let blockIndex = 0;

  const projectNode = (
    node: import("@tiptap/pm/model").Node,
    pos: number,
    inheritedPage: number | undefined,
  ): void => {
    const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "";
    if (!bid) return;
    // S3：跳过内联 math 节点避免在顶层 blocks 中重复输出（其已在父段落的 atoms 中声明）
    if (node.type.name === "math") return;

    const tableId = node.type.name === "table" && typeof node.attrs?.tableId === "string"
      ? node.attrs.tableId
      : undefined;
    const binderImageId = node.type.name === "paragraph"
      && node.childCount === 1
      && node.firstChild?.type.name === "image"
      && typeof node.firstChild.attrs?.binderImageId === "string"
      ? node.firstChild.attrs.binderImageId
      : undefined;

    const currentIdx = blockIndex;
    blockIndex += 1;
    if (
      filterIds
      && !filterIds.has(bid)
      && !(tableId && filterIds.has(tableId))
      && !(binderImageId && filterIds.has(binderImageId))
    ) {
      return;
    }

    const styleView = resolveEffectiveBlockStyle(node, styleRegistry);
    // AG-TBL-03: 单元格节点额外投影底纹、垂直对齐、竖排文字方向（tbRl/btLr）与逐边边框
    const ownStyle: Record<string, unknown> = { ...styleView.own };
    const effectiveStyleFull: Record<string, unknown> = { ...styleView.effective };
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
      if (typeof node.attrs?.backgroundColor === "string" && node.attrs.backgroundColor) {
        ownStyle.backgroundColor = node.attrs.backgroundColor;
        effectiveStyleFull.backgroundColor = node.attrs.backgroundColor;
      }
      if (typeof node.attrs?.ooxmlVAlign === "string" && node.attrs.ooxmlVAlign) {
        ownStyle.ooxmlVAlign = node.attrs.ooxmlVAlign;
        effectiveStyleFull.ooxmlVAlign = node.attrs.ooxmlVAlign;
      }
      if (typeof node.attrs?.ooxmlTextDirection === "string" && node.attrs.ooxmlTextDirection) {
        ownStyle.ooxmlTextDirection = node.attrs.ooxmlTextDirection;
        effectiveStyleFull.ooxmlTextDirection = node.attrs.ooxmlTextDirection;
      }
      if (
        node.attrs?.ooxmlBorders
        && typeof node.attrs.ooxmlBorders === "object"
        && Object.keys(node.attrs.ooxmlBorders as Record<string, unknown>).length > 0
      ) {
        ownStyle.ooxmlBorders = node.attrs.ooxmlBorders;
        effectiveStyleFull.ooxmlBorders = node.attrs.ooxmlBorders;
      }
    }
    if (node.type.name === "coverPage") {
      const coverStyle = String(node.attrs?.coverStyle || "classic");
      const accentColor = String(node.attrs?.accentColor || "#156082");
      const coverAlign = String(node.attrs?.coverAlign || "auto");
      const fields: Record<string, string> = {};
      let titleInlineColor: string | null = null;
      node.forEach((line) => {
        const field = typeof line.attrs?.field === "string" ? line.attrs.field : "";
        if (field) fields[field] = line.textContent;
        if (field === "title") {
          line.descendants((inlineNode) => {
            if (titleInlineColor) return false;
            const ts = inlineNode.marks?.find((m) => m.type.name === "textStyle");
            if (typeof ts?.attrs?.color === "string" && ts.attrs.color.trim()) {
              titleInlineColor = ts.attrs.color.trim();
            }
            return true;
          });
        }
      });
      ownStyle.coverStyle = coverStyle;
      ownStyle.accentColor = accentColor;
      ownStyle.coverAlign = coverAlign;
      if (titleInlineColor) ownStyle.titleColor = titleInlineColor;
      ownStyle.coverFields = fields;
      effectiveStyleFull.coverStyle = coverStyle;
      effectiveStyleFull.accentColor = accentColor;
      effectiveStyleFull.coverAlign = coverAlign;
      effectiveStyleFull.titleColor = titleInlineColor ?? accentColor;
    }
    const isProtected = node.attrs?.docxProtected === "1";

    let logicalText = node.isTextblock ? node.textContent : summarizeContainerText(node);
    let atoms: InlineAtomEntry[] = [];
    let dominantMarks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
    let deltaRuns: InlineRunInfo[] = [];

    if (node.isTextblock) {
      const map = buildCharIndexMap(node, pos);
      logicalText = map.logicalText;
      atoms = map.atoms;

      // 计算占比最长的主导 Mark 组合
      const markWeights = new Map<string, { weight: number; marks: InlineRunInfo["marks"] }>();
      for (const run of map.runs) {
        const key = stableJson(run.marks);
        const prev = markWeights.get(key);
        const len = run.end - run.start;
        if (prev) prev.weight += len;
        else markWeights.set(key, { weight: len, marks: run.marks });
      }
      let dominantKey = "[]";
      let bestWeight = -1;
      for (const [key, entry] of markWeights.entries()) {
        if (entry.weight > bestWeight) {
          bestWeight = entry.weight;
          dominantKey = key;
          dominantMarks = entry.marks;
        }
      }
      deltaRuns = map.runs.filter((r) => stableJson(r.marks) !== dominantKey);
    }

    const capabilities: string[] = [];
    if (isProtected || includeCapabilities) {
      if (!isProtected) {
        if (node.isTextblock) {
          capabilities.push("span.replace", "span.insert", "span.delete", "span.format", "span.annotate", "block.replace", "block.convert", "block.format", "block.move", "block.delete");
        } else if (node.type.name === "table") {
          capabilities.push("table.set_cell", "table.insert_row", "table.delete_row", "table.insert_column", "table.delete_column", "table.format", "block.move", "block.delete");
        } else {
          capabilities.push("object.update", "block.move", "block.delete");
        }
      } else if (node.attrs?.docxProtectedKind === "textbox" || node.attrs?.binderAuthored === "1") {
        capabilities.push("protected.edit_slot", "object.update", "block.move");
      }
    }

    const ownPage = options.layoutMetrics?.blockMetrics[bid]?.page;
    const page = ownPage ?? inheritedPage;
    const effectiveStyle = diffEffectiveStyle(ownStyle, effectiveStyleFull);
    const tableSummary = node.type.name === "table"
      ? { rows: node.childCount, cols: node.childCount > 0 ? node.child(0).childCount : 0 }
      : undefined;
    const chartSummary = node.type.name === "columnChart"
      ? buildChartSummary(node)
      : undefined;
    const isContainer = !node.isTextblock && node.childCount > 0 && node.type.name !== "table";

    out.push({
      blockId: bid,
      blockIndex: currentIdx,
      nodeType: node.type.name,
      ...(node.type.name === "heading" ? { headingLevel: Number(node.attrs?.level ?? 1) } : {}),
      ...(tableId ? { tableId } : {}),
      ...(tableSummary ? { tableSummary } : {}),
      ...(chartSummary ? { chartSummary } : {}),
      ...(binderImageId ? { binderImageId } : {}),
      ...(isContainer ? { childCount: node.childCount } : {}),
      styleId: styleView.styleId,
      ownStyle,
      ...(effectiveStyle ? { effectiveStyle } : {}),
      logicalText,
      ...(atoms.length > 0 ? { atoms } : {}),
      ...(dominantMarks.length > 0 || deltaRuns.length > 0 ? { dominantMarks } : {}),
      ...(deltaRuns.length > 0 ? { deltaRuns } : {}),
      fingerprint: computeCanonicalBlockFingerprint(node),
      ...(isProtected || includeCapabilities ? { capabilities } : {}),
      ...(page !== undefined ? { page } : {}),
    });
  };

  let topOffset = 0;
  state.editorState.doc.forEach((topChild) => {
    const topPos = topOffset;
    topOffset += topChild.nodeSize;
    const topBid = typeof topChild.attrs?.blockId === "string" ? topChild.attrs.blockId : "";
    const topPage = topBid ? options.layoutMetrics?.blockMetrics[topBid]?.page : undefined;

    projectNode(topChild, topPos, topPage);

    if (includeNested && !topChild.isTextblock && topChild.childCount > 0) {
      topChild.descendants((descNode, relPos) => {
        projectNode(descNode, topPos + 1 + relPos, topPage);
        return true;
      });
    }
  });

  if (filterIds) return out;
  const start = options.startIndex ?? 0;
  return options.limit !== undefined ? out.slice(start, start + options.limit) : out.slice(start);
}
