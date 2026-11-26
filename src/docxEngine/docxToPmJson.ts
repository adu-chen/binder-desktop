import type { JSONContent } from "@tiptap/core";
import type {
  Block,
  ParaFormat,
  Run,
  SectionInfo,
  TableBorders,
  TableCell,
  TableModel,
} from "./types";
import { decodeFnPlotSpecFromAlt } from "../components/ed/extensions/ResizableImage";

function extractDocPrDescr(xml: string | null | undefined): string | null {
  if (!xml) return null;
  const docPr = /<wp:docPr\b[^>]*\/?>/.exec(xml)?.[0];
  if (!docPr) return null;
  const raw = /\bdescr="([^"]+)"/.exec(docPr)?.[1];
  if (!raw) return null;
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export interface ParsedDocxForPm {
  blocks: readonly Block[];
  sections?: readonly SectionInfo[];
}

export interface DocxToPmOptions {
  /** 可选自定义图片 src 投影（默认直接使用 block.imageDataUrl）。 */
  resolveImageSrc?: (block: Block) => string | null;
}

export interface DocxToPmResult {
  doc: JSONContent;
  blockCount: number;
  tableCount: number;
  protectedCount: number;
}

const OOXML_HIGHLIGHT_MAP: Record<string, string> = {
  yellow: "#FEF08A",
  green: "#BBF7D0",
  cyan: "#BAE6FD",
  magenta: "#FBCFE8",
  blue: "#BFDBFE",
  red: "#FECACA",
  darkBlue: "#93C5FD",
  darkCyan: "#A5F3FC",
  darkGreen: "#86EFAC",
  darkMagenta: "#F5D0FE",
  darkRed: "#FCA5A5",
  darkYellow: "#FDE047",
  darkGray: "#CBD5E1",
  lightGray: "#E2E8F0",
};

function twipsToPtCss(twips: number | undefined): string | null {
  if (typeof twips !== "number" || !Number.isFinite(twips)) return null;
  const pt = Math.round((twips / 20) * 100) / 100;
  return pt === 0 ? null : `${pt}pt`;
}

function twipsToPxInt(twips: number | undefined): number | null {
  if (typeof twips !== "number" || !Number.isFinite(twips) || twips <= 0) return null;
  return Math.max(25, Math.round((twips / 1440) * 96));
}

function normalizeHex(hex: string | undefined): string | null {
  if (!hex || hex === "auto" || hex === "none") return null;
  const cleaned = hex.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(cleaned) ? `#${cleaned.toUpperCase()}` : null;
}

function resolveHighlightColor(run: Run): string | null {
  if (run.highlight) {
    const mapped = OOXML_HIGHLIGHT_MAP[run.highlight];
    if (mapped) return mapped;
    const hex = normalizeHex(run.highlight);
    if (hex) return hex;
  }
  return normalizeHex(run.shading);
}

function clampCropFractionToPct(val: number | undefined): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return 0;
  const pct = val <= 1 ? val * 100 : val;
  return Math.min(45, Math.round(pct));
}

function detectTableBorderPreset(borders: TableBorders | undefined): "grid" | "horizontal" | "none" | null {
  if (!borders) return null;
  const isNone = (s: { style?: string } | undefined) =>
    !s || s.style === "none" || s.style === "nil";
  const allNone =
    isNone(borders.top)
    && isNone(borders.left)
    && isNone(borders.bottom)
    && isNone(borders.right)
    && isNone(borders.insideH)
    && isNone(borders.insideV);
  if (allNone) return "none";
  if (isNone(borders.left) && isNone(borders.right) && isNone(borders.insideV) && (!isNone(borders.top) || !isNone(borders.bottom))) {
    return "horizontal";
  }
  return "grid";
}

function buildParaAttrs(
  format: ParaFormat | undefined,
  extra?: {
    blockId?: string;
    docxIndex?: number | null;
    styleId?: string;
    rawPPr?: string;
    originalXml?: string | null;
    numId?: string;
    ilvl?: number;
  },
): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  if (extra?.blockId) attrs.blockId = extra.blockId;
  if (extra?.docxIndex !== undefined && extra?.docxIndex !== null) attrs.docxIndex = String(extra.docxIndex);
  if (extra?.styleId) attrs.ooxmlStyleId = extra.styleId;
  if (extra?.rawPPr) attrs.ooxmlRawPPr = extra.rawPPr;
  if (extra?.originalXml) attrs.ooxmlOriginalXml = extra.originalXml;
  if (extra?.numId) attrs.ooxmlNumId = extra.numId;
  if (extra?.ilvl !== undefined) attrs.ooxmlIlvl = extra.ilvl;

  if (format) {
    if (format.align && format.align !== "left") {
      attrs.textAlign = format.align === "justify" ? "justify" : format.align;
    }
    if (format.lineRule === "exact" && format.lineRawTwips) {
      attrs.lineHeight = `${Math.round((format.lineRawTwips / 20) * 100) / 100}pt`;
    } else if (typeof format.lineSpacing === "number" && Number.isFinite(format.lineSpacing) && format.lineSpacing > 0) {
      attrs.lineHeight = String(Math.round(format.lineSpacing * 100) / 100);
    }
    const mt = twipsToPtCss(format.spaceBefore);
    if (mt) attrs.marginTop = mt;
    const mb = twipsToPtCss(format.spaceAfter);
    if (mb) attrs.marginBottom = mb;
    const ml = twipsToPtCss(format.indentLeft);
    if (ml) attrs.marginLeft = ml;
    const mr = twipsToPtCss(format.indentRight);
    if (mr) attrs.marginRight = mr;
    const ti = twipsToPtCss(format.indentFirstLine);
    if (ti) attrs.textIndent = ti;
    const bg = normalizeHex(format.shadingDisplay ?? format.shadingFill);
    if (bg) attrs.backgroundColor = bg;
    if (format.borders?.includes("b")) {
      const bColor = normalizeHex(format.borderLines?.b?.color ?? format.borderStyle?.color) ?? "#94A3B8";
      attrs.borderBottom = `1px solid ${bColor}`;
    }
    if (format.keepNext !== undefined) attrs.keepNext = format.keepNext;
    if (format.keepLines !== undefined) attrs.keepLines = format.keepLines;
    if (format.widowControl !== undefined) attrs.widowControl = format.widowControl;
    if (format.pageBreakBefore) attrs.pageBreakBefore = "before";
    if (format.tabStops?.length) attrs.ooxmlTabs = format.tabStops;
  }
  return attrs;
}

function runsToPmInline(runs: readonly Run[] | undefined): JSONContent[] {
  if (!runs?.length) return [];
  const out: JSONContent[] = [];

  for (const run of runs) {
    // 跳过显式修订删除（只读保留于 originalXml，不在编辑态重复展示已删文字）
    if (run.del) continue;
    const text = run.text ?? "";
    if (!text) continue;

    const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
    if (run.bold) marks.push({ type: "bold" });
    if (run.italic) marks.push({ type: "italic" });
    if (run.underline) marks.push({ type: "underline" });
    if (run.strike) marks.push({ type: "strike" });
    if (run.vertAlign === "superscript") marks.push({ type: "superscript" });
    else if (run.vertAlign === "subscript") marks.push({ type: "subscript" });

    const tsAttrs: Record<string, string> = {};
    const color = normalizeHex(run.color);
    if (color) tsAttrs.color = color;
    if (typeof run.sizeHalfPoints === "number" && run.sizeHalfPoints > 0) {
      tsAttrs.fontSize = `${run.sizeHalfPoints / 2}pt`;
    }
    if (run.font) tsAttrs.fontFamily = run.font;
    if (Object.keys(tsAttrs).length > 0) {
      marks.push({ type: "textStyle", attrs: tsAttrs });
    }

    const hl = resolveHighlightColor(run);
    if (hl) marks.push({ type: "highlight", attrs: { color: hl } });
    if (run.link?.href) {
      marks.push({ type: "link", attrs: { href: run.link.href } });
    }

    // 处理段内显式换行符
    const segments = text.split("\n");
    segments.forEach((seg, idx) => {
      if (seg.length > 0) {
        out.push(marks.length ? { type: "text", text: seg, marks } : { type: "text", text: seg });
      }
      if (idx < segments.length - 1) {
        out.push({ type: "hardBreak" });
      }
    });
  }

  return out;
}

function computeCellRowspan(rows: TableCell[][], rowIdx: number, colIdx: number): number {
  let span = 1;
  for (let r = rowIdx + 1; r < rows.length; r += 1) {
    const below = rows[r]?.[colIdx];
    if (below?.vMerge === "continue") span += 1;
    else break;
  }
  return span;
}

function tableBlockToPmNode(
  block: Block,
  table: TableModel,
  allocBlockId: () => string,
  allocTableId: () => string,
): JSONContent {
  const colPx = (table.colWidthsTwips ?? []).map((tw) => twipsToPxInt(tw));
  const repeatRows = table.repeatHeaderRows;

  const pmRows: JSONContent[] = table.rows.map((row, rowIdx) => {
    const isHeaderRow = Boolean(repeatRows?.[rowIdx]);
    const pmCells: JSONContent[] = [];
    let logicalCol = 0;

    row.forEach((cell, cellIdx) => {
      const colspan = Math.max(1, cell.colSpan ?? 1);
      if (cell.vMerge === "continue") {
        logicalCol += colspan;
        return;
      }
      const rowspan = cell.vMerge === "restart" ? computeCellRowspan(table.rows, rowIdx, cellIdx) : 1;
      const cellWidths: number[] = [];
      for (let i = 0; i < colspan; i += 1) {
        const w = colPx[logicalCol + i];
        if (w) cellWidths.push(w);
      }
      logicalCol += colspan;

      const cellAttrs: Record<string, unknown> = {
        blockId: allocBlockId(),
        colspan,
        rowspan,
      };
      if (cellWidths.length === colspan) cellAttrs.colwidth = cellWidths;
      const bg = normalizeHex(cell.fill);
      if (bg) cellAttrs.backgroundColor = bg;
      if (cell.borders) cellAttrs.ooxmlBorders = cell.borders;
      if (cell.vAlign) cellAttrs.ooxmlVAlign = cell.vAlign;
      if (cell.rawTcPr) cellAttrs.ooxmlRawTcPr = cell.rawTcPr;

      const paras: JSONContent[] = [];
      if (cell.richParas?.length) {
        for (const rp of cell.richParas) {
          const content = runsToPmInline(rp.runs);
          const pAttrs = buildParaAttrs(rp, { blockId: allocBlockId() });
          paras.push(content.length ? { type: "paragraph", attrs: pAttrs, content } : { type: "paragraph", attrs: pAttrs });
        }
      } else if (cell.paras?.length) {
        for (const text of cell.paras) {
          const pAttrs = buildParaAttrs(cell.align ? { align: cell.align } : undefined, { blockId: allocBlockId() });
          paras.push(
            text
              ? { type: "paragraph", attrs: pAttrs, content: [{ type: "text", text }] }
              : { type: "paragraph", attrs: pAttrs },
          );
        }
      }
      if (!paras.length) {
        paras.push({ type: "paragraph", attrs: { blockId: allocBlockId() } });
      }

      pmCells.push({
        type: isHeaderRow ? "tableHeader" : "tableCell",
        attrs: cellAttrs,
        content: paras,
      });
    });

    if (!pmCells.length) {
      pmCells.push({
        type: isHeaderRow ? "tableHeader" : "tableCell",
        attrs: { blockId: allocBlockId(), colspan: 1, rowspan: 1 },
        content: [{ type: "paragraph", attrs: { blockId: allocBlockId() } }],
      });
    }

    return { type: "tableRow", content: pmCells };
  });

  const tableAttrs: Record<string, unknown> = {
    blockId: allocBlockId(),
    tableId: allocTableId(),
  };
  if (block.docxIndex !== null) tableAttrs.docxIndex = String(block.docxIndex);
  const borderPreset = detectTableBorderPreset(table.borders);
  if (borderPreset) tableAttrs.borderStyle = borderPreset;
  if (table.tblStyleId) tableAttrs.ooxmlTblStyleId = table.tblStyleId;
  if (table.borders) tableAttrs.ooxmlBorders = table.borders;
  if (table.colWidthsTwips?.length) tableAttrs.ooxmlColWidthsTwips = table.colWidthsTwips;
  if (block.originalXml) tableAttrs.ooxmlOriginalXml = block.originalXml;

  return {
    type: "table",
    attrs: tableAttrs,
    content: pmRows.length
      ? pmRows
      : [{
          type: "tableRow",
          content: [{
            type: "tableCell",
            attrs: { blockId: allocBlockId(), colspan: 1, rowspan: 1 },
            content: [{ type: "paragraph", attrs: { blockId: allocBlockId() } }],
          }],
        }],
  };
}

interface ListStackFrame {
  kind: "bullet" | "ordered";
  level: number;
  listNode: JSONContent;
  lastItem: JSONContent | null;
}

/**
 * @GOV
 * codes: BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-001, BR-ED-DATA-003, BR-ED-DATA-007
 * boundary: in=parsedDocxEngineBlocksAndSections | out=tiptapProseMirrorJsonDocWithStableIdsAndOoxmlAttrs | does_not=serialize_html_or_write_disk
 */
export function docxModelToPmJson(
  parsed: ParsedDocxForPm,
  options?: DocxToPmOptions,
): DocxToPmResult {
  let blockSeq = 0;
  let tableSeq = 0;
  let tableCount = 0;
  let protectedCount = 0;

  const allocBlockId = () => `b_v2_${++blockSeq}`;
  const allocTableId = () => `table_v2_${++tableSeq}`;

  const topContent: JSONContent[] = [];
  const listStack: ListStackFrame[] = [];

  const flushLists = () => {
    listStack.length = 0;
  };

  for (const block of parsed.blocks) {
    if (block.type === "listItem" && block.list) {
      const kind = block.list.kind === "ordered" ? "ordered" : "bullet";
      const level = Math.max(0, Math.min(8, block.list.ilvl ?? 0));
      const listType = kind === "ordered" ? "orderedList" : "bulletList";

      while (
        listStack.length > 0
        && (listStack[listStack.length - 1].level > level
          || (listStack[listStack.length - 1].level === level
            && listStack[listStack.length - 1].kind !== kind))
      ) {
        listStack.pop();
      }

      if (listStack.length === 0 || listStack[listStack.length - 1].level < level) {
        const listNode: JSONContent = {
          type: listType,
          attrs: { blockId: allocBlockId() },
          content: [],
        };
        const parent = listStack[listStack.length - 1];
        if (parent?.lastItem) {
          parent.lastItem.content = parent.lastItem.content ?? [];
          parent.lastItem.content.push(listNode);
        } else {
          topContent.push(listNode);
        }
        listStack.push({ kind, level, listNode, lastItem: null });
      }

      const inline = runsToPmInline(block.runs);
      const paraAttrs = buildParaAttrs(block.format, {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex,
        styleId: block.styleId,
        rawPPr: block.rawPPr,
        originalXml: block.originalXml,
        numId: block.list.numId,
        ilvl: level,
      });
      const itemNode: JSONContent = {
        type: "listItem",
        attrs: {
          blockId: allocBlockId(),
          ooxmlNumId: block.list.numId,
          ooxmlIlvl: level,
        },
        content: [
          inline.length
            ? { type: "paragraph", attrs: paraAttrs, content: inline }
            : { type: "paragraph", attrs: paraAttrs },
        ],
      };
      const frame = listStack[listStack.length - 1];
      frame.listNode.content = frame.listNode.content ?? [];
      frame.listNode.content.push(itemNode);
      frame.lastItem = itemNode;
      continue;
    }

    flushLists();

    if (block.type === "heading") {
      const level = Math.max(1, Math.min(6, block.level ?? 1));
      const inline = runsToPmInline(block.runs);
      const attrs = buildParaAttrs(block.format, {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex,
        styleId: block.styleId,
        rawPPr: block.rawPPr,
        originalXml: block.originalXml,
      });
      attrs.level = level;
      const bookmarks = [...(block.bookmarks ?? []), ...(block.hiddenBookmarks ?? [])];
      if (bookmarks.length) attrs.tocBookmarks = bookmarks;
      topContent.push(inline.length ? { type: "heading", attrs, content: inline } : { type: "heading", attrs });
      continue;
    }

    if (block.type === "paragraph") {
      const inline = runsToPmInline(block.runs);
      const attrs = buildParaAttrs(block.format, {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex,
        styleId: block.styleId,
        rawPPr: block.rawPPr,
        originalXml: block.originalXml,
      });
      topContent.push(inline.length ? { type: "paragraph", attrs, content: inline } : { type: "paragraph", attrs });
      continue;
    }

    if (block.type === "table" && block.table) {
      tableCount += 1;
      topContent.push(tableBlockToPmNode(block, block.table, allocBlockId, allocTableId));
      continue;
    }

    if (block.type === "image") {
      const src = options?.resolveImageSrc ? options.resolveImageSrc(block) : (block.imageDataUrl ?? null);
      if (src) {
        const imgAttrs: Record<string, unknown> = { src };
        const docPrDescr = extractDocPrDescr(block.originalXml);
        if (docPrDescr) {
          imgAttrs.alt = docPrDescr;
          const restoredFnPlotSpec = decodeFnPlotSpecFromAlt(docPrDescr);
          if (restoredFnPlotSpec) imgAttrs.fnPlotSpec = restoredFnPlotSpec;
        } else if (block.label) {
          imgAttrs.alt = block.label;
        }
        if (block.imageWidthPx) imgAttrs.width = String(Math.round(block.imageWidthPx));
        if (block.imageHeightPx) imgAttrs.height = String(Math.round(block.imageHeightPx));
        if (block.imageCrop) {
          imgAttrs.cropTop = clampCropFractionToPct(block.imageCrop.t);
          imgAttrs.cropRight = clampCropFractionToPct(block.imageCrop.r);
          imgAttrs.cropBottom = clampCropFractionToPct(block.imageCrop.b);
          imgAttrs.cropLeft = clampCropFractionToPct(block.imageCrop.l);
        }
        if (block.imageWrap) imgAttrs.ooxmlWrap = block.imageWrap;
        if (block.originalXml) imgAttrs.ooxmlOriginalXml = block.originalXml;

        const paraAttrs: Record<string, unknown> = { blockId: allocBlockId() };
        if (block.docxIndex !== null) paraAttrs.docxIndex = String(block.docxIndex);
        if (block.imageAlign && block.imageAlign !== "left") paraAttrs.textAlign = block.imageAlign;
        topContent.push({
          type: "paragraph",
          attrs: paraAttrs,
          content: [{ type: "image", attrs: imgAttrs }],
        });
        continue;
      }
    }

    // passthrough 或无可用 src 的复杂对象 → 受保护块原位透传，绝不丢弃
    protectedCount += 1;
    topContent.push({
      type: "protectedDocxObject",
      attrs: {
        blockId: allocBlockId(),
        docxIndex: block.docxIndex !== null ? String(block.docxIndex) : null,
        docxProtected: "1",
        docxProtectedKind: block.label ?? "object",
        fallback: block.previewText ?? block.label ?? "受保护对象",
      },
    });
  }

  if (!topContent.length) {
    topContent.push({ type: "paragraph", attrs: { blockId: allocBlockId() } });
  }

  return {
    doc: { type: "doc", content: topContent },
    blockCount: blockSeq,
    tableCount,
    protectedCount,
  };
}
