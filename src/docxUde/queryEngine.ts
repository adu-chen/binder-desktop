import type { Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { buildCharIndexMap } from "./charIndexMap";
import { createHeadlessEditorState } from "./schema";
import type { DocxUniversalState } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-140, BR-ED-DATA-003-DATA-ED-ED-EDIT-140
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-ED-DATA-003
 * boundary: in=DocxUniversalStateAndQueryFilter | out=StructuredAstBlockSpanTableCellMatches | does_not=mutate_state_or_access_dom
 */

export interface BlockQueryFilter {
  /** 限定在指定标题块子树下的全部内容块（直到下一个同级或更高级标题为止）。 */
  underHeadingBlockId?: string;
  nodeTypes?: readonly string[];
  styleIds?: readonly string[];
  textContains?: string;
  textRegex?: string;
  hasInlineImage?: boolean;
  hasNoteRef?: boolean;
  isProtected?: boolean;
  limit?: number;
  offset?: number;
}

export interface BlockQueryHit {
  blockId: string;
  blockIndex: number;
  nodeType: string;
  headingLevel?: number;
  styleId: string | null;
  text: string;
  isProtected: boolean;
}

export interface OutlineHeadingNode {
  blockId: string;
  level: number;
  text: string;
  blockIndex: number;
}

export interface SpanQueryFilter {
  quote?: string;
  regex?: string;
  flags?: string;
  captureGroup?: number;
  blockIds?: readonly string[];
  includeSideDomains?: ReadonlyArray<"headersFooters" | "footnotes" | "endnotes">;
  limit?: number;
}

export interface SpanQueryHit {
  domainUri: string; // "body" | "header:0:default" | "footnote:fn_1" ...
  blockId: string;
  start: number;
  end: number;
  matchedText: string;
  context: string;
  occurrenceInBlock: number;
}

export interface TableCellQueryFilter {
  tableId: string;
  /** 按表头列文字语义定位整列（如 "金额"），自动匹配首行对应列索引。 */
  columnHeaderText?: string;
  rowRange?: [number, number];
  colRange?: [number, number];
  containsText?: string;
  hasBackgroundColor?: boolean;
}

export interface TableCellQueryHit {
  tableId: string;
  row: number;
  col: number;
  blockId: string | null;
  text: string;
  colspan: number;
  rowspan: number;
  backgroundColor: string | null;
  ooxmlVAlign: string | null;
  ooxmlTextDirection: string | null;
  ooxmlBorders?: Record<string, unknown>;
}

/** 提取文档大纲标题树（h1..h6）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-354
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxDocument | out=DocumentOutline | does_not=own_decision
 */
export function buildDocumentOutline(state: DocxUniversalState): OutlineHeadingNode[] {
  const out: OutlineHeadingNode[] = [];
  let blockIndex = 0;
  state.editorState.doc.descendants((node) => {
    const bid = node.attrs?.blockId;
    if (typeof bid === "string" && bid) {
      if (node.type.name === "heading") {
        out.push({
          blockId: bid,
          level: Number(node.attrs?.level ?? 1),
          text: node.textContent.trim(),
          blockIndex,
        });
      }
      blockIndex += 1;
    }
    return true;
  });
  return out;
}

/** 声明式结构 AST 块查询（支持标题子树、节点类型、命名样式、文本/正则、内联原子与保护态复合过滤）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-355
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxDocumentAndFilter | out=BlockQueryResult | does_not=own_decision
 */
export function queryBlocks(state: DocxUniversalState, filter: BlockQueryFilter = {}): BlockQueryHit[] {
  const topDoc = state.editorState.doc;
  const nodeTypeSet = filter.nodeTypes?.length ? new Set(filter.nodeTypes) : null;
  const styleIdSet = filter.styleIds?.length ? new Set(filter.styleIds) : null;
  let regex: RegExp | null = null;
  if (filter.textRegex) {
    try {
      regex = new RegExp(filter.textRegex);
    } catch {
      return [];
    }
  }

  // 若指定 underHeadingBlockId，先计算顶层标题子树范围
  let allowedTopIndices: Set<number> | null = null;
  if (filter.underHeadingBlockId) {
    allowedTopIndices = new Set<number>();
    let inSubtree = false;
    let rootLevel = 7;
    for (let i = 0; i < topDoc.childCount; i += 1) {
      const child = topDoc.child(i);
      const bid = child.attrs?.blockId;
      if (!inSubtree) {
        if (bid === filter.underHeadingBlockId && child.type.name === "heading") {
          inSubtree = true;
          rootLevel = Number(child.attrs?.level ?? 1);
          allowedTopIndices.add(i);
        }
      } else {
        if (child.type.name === "heading" && Number(child.attrs?.level ?? 1) <= rootLevel) {
          break;
        }
        allowedTopIndices.add(i);
      }
    }
  }

  const hits: BlockQueryHit[] = [];
  let blockIndex = 0;

  for (let topIdx = 0; topIdx < topDoc.childCount; topIdx += 1) {
    const topChild = topDoc.child(topIdx);
    const topInScope = !allowedTopIndices || allowedTopIndices.has(topIdx);
    const visitNode = (node: PMNode) => {
      const bid = node.attrs?.blockId;
      if (typeof bid === "string" && bid) {
        const currentIndex = blockIndex;
        blockIndex += 1;
        if (topInScope) {
          const styleId = (typeof node.attrs?.ooxmlStyleId === "string" && node.attrs.ooxmlStyleId)
            || (typeof node.attrs?.docxStyleId === "string" && node.attrs.docxStyleId)
            || null;
          const text = node.textContent;
          const isProtected = node.attrs?.docxProtected === "1";

          let hasImg = false;
          let hasNote = false;
          if (filter.hasInlineImage !== undefined || filter.hasNoteRef !== undefined) {
            node.descendants((desc) => {
              if (desc.type.name === "image") hasImg = true;
              if (desc.type.name === "noteRef") hasNote = true;
            });
          }

          const matches =
            (!nodeTypeSet || nodeTypeSet.has(node.type.name))
            && (!styleIdSet || (styleId !== null && styleIdSet.has(styleId)))
            && (filter.textContains === undefined || text.includes(filter.textContains))
            && (!regex || regex.test(text))
            && (filter.hasInlineImage === undefined || hasImg === filter.hasInlineImage)
            && (filter.hasNoteRef === undefined || hasNote === filter.hasNoteRef)
            && (filter.isProtected === undefined || isProtected === filter.isProtected);

          if (matches) {
            hits.push({
              blockId: bid,
              blockIndex: currentIndex,
              nodeType: node.type.name,
              ...(node.type.name === "heading" ? { headingLevel: Number(node.attrs?.level ?? 1) } : {}),
              styleId,
              text,
              isProtected,
            });
          }
        }
      }
      if (!node.isLeaf && !node.isTextblock) {
        node.forEach((child) => visitNode(child));
      }
    };
    visitNode(topChild);
  }

  const start = filter.offset ?? 0;
  return filter.limit !== undefined ? hits.slice(start, start + filter.limit) : hits.slice(start);
}

function searchSpansInDoc(
  doc: PMNode,
  domainUri: string,
  filter: SpanQueryFilter,
  out: SpanQueryHit[],
): void {
  const blockIdSet = filter.blockIds?.length ? new Set(filter.blockIds) : null;
  const maxHits = filter.limit ?? Number.MAX_SAFE_INTEGER;
  let re: RegExp | null = null;
  if (filter.regex) {
    const baseFlags = filter.flags ?? "";
    const withG = baseFlags.includes("g") ? baseFlags : `${baseFlags}g`;
    const withGD = withG.includes("d") ? withG : `${withG}d`;
    try {
      re = new RegExp(filter.regex, withGD);
    } catch {
      try {
        re = new RegExp(filter.regex, withG);
      } catch {
        return;
      }
    }
  }
  const groupIdx = filter.captureGroup ?? 0;

  doc.descendants((node, pos) => {
    if (out.length >= maxHits) return false;
    if (!node.isTextblock) return true;
    const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "";
    if (!bid || (blockIdSet && !blockIdSet.has(bid))) return false;

    const map = buildCharIndexMap(node, pos);
    const text = map.logicalText;
    let occ = 0;

    if (filter.quote) {
      let from = 0;
      while (from <= text.length && out.length < maxHits) {
        const idx = text.indexOf(filter.quote, from);
        if (idx < 0) break;
        occ += 1;
        const end = idx + filter.quote.length;
        out.push({
          domainUri,
          blockId: bid,
          start: idx,
          end,
          matchedText: filter.quote,
          context: `${text.slice(Math.max(0, idx - 12), idx)}【${filter.quote}】${text.slice(end, Math.min(text.length, end + 12))}`,
          occurrenceInBlock: occ,
        });
        from = idx + 1;
      }
    } else if (re) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null && out.length < maxHits) {
        if (m[0].length === 0) {
          re.lastIndex += 1;
          continue;
        }
        const matchedText = groupIdx > 0 ? (m[groupIdx] ?? "") : m[0];
        if (!matchedText) continue;
        occ += 1;
        const indices = (m as RegExpExecArray & { indices?: Array<[number, number] | undefined> }).indices;
        const groupSpan = groupIdx > 0 ? indices?.[groupIdx] : undefined;
        const start = groupSpan ? groupSpan[0] : m.index + (groupIdx > 0 ? Math.max(0, m[0].indexOf(matchedText)) : 0);
        const end = groupSpan ? groupSpan[1] : start + matchedText.length;
        out.push({
          domainUri,
          blockId: bid,
          start,
          end,
          matchedText,
          context: `${text.slice(Math.max(0, start - 12), start)}【${matchedText}】${text.slice(end, Math.min(text.length, end + 12))}`,
          occurrenceInBlock: occ,
        });
      }
    }
    return false;
  });
}

/** 跨正文与非内容域（页眉页脚/脚注/尾注）的精确字符跨度检索。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-356
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxDocumentAndFilter | out=SpanQueryResult | does_not=own_decision
 */
export function querySpans(state: DocxUniversalState, filter: SpanQueryFilter): SpanQueryHit[] {
  const out: SpanQueryHit[] = [];
  searchSpansInDoc(state.editorState.doc, "body", filter, out);

  const sides = new Set(filter.includeSideDomains ?? []);
  if (sides.has("headersFooters")) {
    for (const part of Object.values(state.sideState.headersFooters)) {
      const mini = createHeadlessEditorState(part.doc, state.schema);
      searchSpansInDoc(mini.doc, part.uri, filter, out);
    }
  }
  if (sides.has("footnotes")) {
    for (const fn of Object.values(state.sideState.notes.footnotes)) {
      const mini = createHeadlessEditorState(fn.doc, state.schema);
      searchSpansInDoc(mini.doc, `footnote:${fn.id}`, filter, out);
    }
  }
  if (sides.has("endnotes")) {
    for (const en of Object.values(state.sideState.notes.endnotes)) {
      const mini = createHeadlessEditorState(en.doc, state.schema);
      searchSpansInDoc(mini.doc, `endnote:${en.id}`, filter, out);
    }
  }
  return out;
}

/** 表格语义单元格查询（支持按表头列文字、行列范围、文本内容与底色精准检索）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-357
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxDocumentAndFilter | out=TableCellQueryResult | does_not=own_decision
 */
export function queryTableCells(state: DocxUniversalState, filter: TableCellQueryFilter): TableCellQueryHit[] {
  let tableNode: PMNode | null = null;
  let tablePos = -1;
  state.editorState.doc.descendants((node, pos) => {
    if (tableNode) return false;
    if (node.type.name === "table" && (node.attrs?.tableId === filter.tableId || node.attrs?.blockId === filter.tableId)) {
      tableNode = node;
      tablePos = pos;
      return false;
    }
    return true;
  });
  if (!tableNode || tablePos < 0) return [];
  const tbl = tableNode as PMNode;
  const map = TableMap.get(tbl);

  let targetColByHeader: number | null = null;
  if (filter.columnHeaderText !== undefined && map.height > 0) {
    for (let c = 0; c < map.width; c += 1) {
      const cellRel = map.positionAt(0, c, tbl);
      const cell = state.editorState.doc.nodeAt(tablePos + 1 + cellRel);
      if (cell && cell.textContent.trim().includes(filter.columnHeaderText)) {
        targetColByHeader = c;
        break;
      }
    }
    if (targetColByHeader === null) return [];
  }

  const hits: TableCellQueryHit[] = [];
  const seenRelPos = new Set<number>();

  for (let r = 0; r < map.height; r += 1) {
    if (filter.rowRange && (r < filter.rowRange[0] || r > filter.rowRange[1])) continue;
    for (let c = 0; c < map.width; c += 1) {
      if (targetColByHeader !== null && c !== targetColByHeader) continue;
      if (filter.colRange && (c < filter.colRange[0] || c > filter.colRange[1])) continue;
      const rel = map.positionAt(r, c, tbl);
      if (seenRelPos.has(rel)) continue;
      seenRelPos.add(rel);
      const cell = state.editorState.doc.nodeAt(tablePos + 1 + rel);
      if (!cell) continue;
      const text = cell.textContent;
      const bg = typeof cell.attrs?.backgroundColor === "string" ? cell.attrs.backgroundColor : null;
      if (filter.containsText !== undefined && !text.includes(filter.containsText)) continue;
      if (filter.hasBackgroundColor !== undefined && Boolean(bg) !== filter.hasBackgroundColor) continue;
      const ooxmlBorders = cell.attrs?.ooxmlBorders && typeof cell.attrs.ooxmlBorders === "object"
        ? (cell.attrs.ooxmlBorders as Record<string, unknown>)
        : null;
      hits.push({
        tableId: filter.tableId,
        row: r,
        col: c,
        blockId: typeof cell.attrs?.blockId === "string" ? cell.attrs.blockId : null,
        text,
        colspan: Number(cell.attrs?.colspan ?? 1),
        rowspan: Number(cell.attrs?.rowspan ?? 1),
        backgroundColor: bg,
        ooxmlVAlign: typeof cell.attrs?.ooxmlVAlign === "string" ? cell.attrs.ooxmlVAlign : null,
        ooxmlTextDirection: typeof cell.attrs?.ooxmlTextDirection === "string" ? cell.attrs.ooxmlTextDirection : null,
        ...(ooxmlBorders && Object.keys(ooxmlBorders).length > 0 ? { ooxmlBorders } : {}),
      });
    }
  }
  return hits;
}
