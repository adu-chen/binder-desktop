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

export interface DeltaBlockProjection {
  blockId: string;
  blockIndex: number;
  nodeType: string;
  headingLevel?: number;
  styleId: string | null;
  ownStyle: Record<string, unknown>;
  effectiveStyle: Record<string, unknown>;
  logicalText: string;
  atoms: InlineAtomEntry[];
  /** 块内占比最高的主字符样式；`deltaRuns` 仅列出与主样式不同的差异片段，显著压缩 Token 并保持 100% 字符精度。 */
  dominantMarks: Array<{ type: string; attrs?: Record<string, unknown> }>;
  deltaRuns: InlineRunInfo[];
  fingerprint: string;
  capabilities: string[];
  page?: number;
}

export interface DocumentOverviewProjection {
  docRevision: number;
  contentHash: string;
  totalBlocks: number;
  outline: OutlineHeadingNode[];
  tableIds: string[];
  imageIds: string[];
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

/** 产出高信噪比文档全景总览（含大纲、表/图索引、8 大非内容域摘要及可选分页几何反馈）。 */
export function projectDocumentOverview(
  state: DocxUniversalState,
  layoutMetrics?: LayoutGeometryMetrics,
): DocumentOverviewProjection {
  const tableIds: string[] = [];
  const imageIds: string[] = [];
  let totalBlocks = 0;

  state.editorState.doc.descendants((node) => {
    if (typeof node.attrs?.blockId === "string" && node.attrs.blockId) totalBlocks += 1;
    if (node.type.name === "table" && typeof node.attrs?.tableId === "string") {
      tableIds.push(node.attrs.tableId);
    }
    if (node.type.name === "image" && typeof node.attrs?.binderImageId === "string") {
      imageIds.push(node.attrs.binderImageId);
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
    imageIds,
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
}

/**
 * 主样式差量块序列化（Dominant-Style Delta Serialization）：
 * - 对每个文本块计算主导字符 Mark（占比最长的 Mark 组合），`deltaRuns` 仅返回与主样式不同的片段；
 * - 携带 `ownStyle` / `effectiveStyle`、内联原子哨兵表、能力位图、规范指纹与可选所在页码。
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
  const out: DeltaBlockProjection[] = [];
  let blockIndex = 0;

  state.editorState.doc.descendants((node, pos) => {
    const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "";
    if (!bid) return true;
    const currentIdx = blockIndex;
    blockIndex += 1;
    if (filterIds && !filterIds.has(bid)) return true;

    const styleView = resolveEffectiveBlockStyle(node, styleRegistry);
    // AG-TBL-03: 单元格节点额外投影底纹、垂直对齐、竖排文字方向（tbRl/btLr）与逐边边框
    const ownStyle: Record<string, unknown> = { ...styleView.own };
    const effectiveStyle: Record<string, unknown> = { ...styleView.effective };
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
      if (typeof node.attrs?.backgroundColor === "string" && node.attrs.backgroundColor) {
        ownStyle.backgroundColor = node.attrs.backgroundColor;
        effectiveStyle.backgroundColor = node.attrs.backgroundColor;
      }
      if (typeof node.attrs?.ooxmlVAlign === "string" && node.attrs.ooxmlVAlign) {
        ownStyle.ooxmlVAlign = node.attrs.ooxmlVAlign;
        effectiveStyle.ooxmlVAlign = node.attrs.ooxmlVAlign;
      }
      if (typeof node.attrs?.ooxmlTextDirection === "string" && node.attrs.ooxmlTextDirection) {
        ownStyle.ooxmlTextDirection = node.attrs.ooxmlTextDirection;
        effectiveStyle.ooxmlTextDirection = node.attrs.ooxmlTextDirection;
      }
      if (
        node.attrs?.ooxmlBorders
        && typeof node.attrs.ooxmlBorders === "object"
        && Object.keys(node.attrs.ooxmlBorders as Record<string, unknown>).length > 0
      ) {
        ownStyle.ooxmlBorders = node.attrs.ooxmlBorders;
        effectiveStyle.ooxmlBorders = node.attrs.ooxmlBorders;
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
      effectiveStyle.coverStyle = coverStyle;
      effectiveStyle.accentColor = accentColor;
      effectiveStyle.coverAlign = coverAlign;
      effectiveStyle.titleColor = titleInlineColor ?? accentColor;
    }
    const isProtected = node.attrs?.docxProtected === "1";

    let logicalText = node.textContent;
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

    const page = options.layoutMetrics?.blockMetrics[bid]?.page;
    out.push({
      blockId: bid,
      blockIndex: currentIdx,
      nodeType: node.type.name,
      ...(node.type.name === "heading" ? { headingLevel: Number(node.attrs?.level ?? 1) } : {}),
      styleId: styleView.styleId,
      ownStyle,
      effectiveStyle,
      logicalText,
      atoms,
      dominantMarks,
      deltaRuns,
      fingerprint: computeCanonicalBlockFingerprint(node),
      capabilities,
      ...(page !== undefined ? { page } : {}),
    });

    return true;
  });

  if (filterIds) return out;
  const start = options.startIndex ?? 0;
  return options.limit !== undefined ? out.slice(start, start + options.limit) : out.slice(start);
}
