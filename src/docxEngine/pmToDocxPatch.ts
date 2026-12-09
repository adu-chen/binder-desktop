import type { JSONContent } from "@tiptap/core";
import type JSZip from "jszip";
import { loadDocxZip } from "./zip-load";
import { resolveMainDocumentPath } from "./parse-package";
import { scanBody } from "./scan";
import { latexToOmml, ommlToLatex } from "./math";
import { patchStylesXml, type DocxStylePatch } from "./styleRegistry";
import {
  patchHeaderFooterXml,
  patchHeaderFooterXmlFromRichParagraphs,
  type HeaderFooterParagraphSpec,
  type HeaderFooterPartKind,
} from "./headerFooterPatch";
import { resolveEffectiveFirstPageTitlePg, type PageObjectParagraph } from "../documentLayout/semantics";
import {
  NOTE_CONTENT_TYPE,
  NOTE_PART_PATH,
  NOTE_REL_TYPE,
  type NoteKind,
} from "./notes";
import {
  buildEmptyNotesXml,
  deleteNoteInXml,
  ensureContentTypeOverride,
  ensureRelationship,
  upsertNoteInXml,
  type NotePartOverrides,
} from "./notesPatch";
import {
  assignOoxmlCommentIds,
  buildCommentsXml,
  COMMENTS_PART_PATH,
  ensureCommentsPackageEntries,
} from "./commentsPatch";
import { encodeFnPlotAlt, encodeVisualAssetAlt, type VisualAssetKind } from "../components/ed/extensions/ResizableImage";
import { patchWatermarkInHeaderXml, readWatermarkStyle, readWatermarkText } from "./watermark";
import type { WatermarkStyle } from "../services/docService";
import type { DocxV2CommentItem } from "./v2SessionStore";
import type { CellBorders, TableBorders, TabStop } from "./types";
import {
  BINDER_ANCHORS_CONTENT_TYPE,
  BINDER_ANCHORS_PART_PATH,
  BINDER_ANCHORS_REL_TYPE,
  W14_NAMESPACE,
  blockIdToParaIdHex,
  buildBinderAnchorsXml,
  computeBlockAnchorFingerprint,
  computeImageAnchorFingerprint,
  ensureParaIdOnParagraphXml,
  type BinderAnchorEntry,
} from "./blockAnchors";
import { computeBlockNodeFingerprint, computeColumnChartFingerprint } from "./docxToPmJson";

const IMAGE_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const HYPERLINK_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const CHART_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart";
const NUMBERING_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";
const CHART_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const NUMBERING_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml";

const XMLNS_BY_PREFIX: Record<string, string> = {
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  m: "http://schemas.openxmlformats.org/officeDocument/2006/math",
  v: "urn:schemas-microsoft-com:vml",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  w10: "urn:schemas-microsoft-com:office:word",
  w14: W14_NAMESPACE,
};

type OoxmlWrapMode = "square-left" | "square-right" | "topBottom" | "behind" | "front";

function normalizeOoxmlWrap(raw: unknown): OoxmlWrapMode | null {
  if (
    raw === "square-left"
    || raw === "square-right"
    || raw === "topBottom"
    || raw === "behind"
    || raw === "front"
  ) {
    return raw;
  }
  return null;
}

/** 按 ooxmlWrap + layoutOffsetX/Y/ZOrder 生成标准 DrawingML <wp:inline> 或 <wp:anchor> 包装（符合 ECMA-376 元素顺序）。 */
function wrapDrawingXml(
  wrapMode: OoxmlWrapMode | null,
  docPrId: number,
  cx: number,
  cy: number,
  afterExtentXml: string,
  offsetX?: unknown,
  offsetY?: unknown,
  zOrder?: unknown,
): string {
  if (!wrapMode) {
    return (
      `<wp:inline distT="0" distB="0" distL="0" distR="0">`
      + `<wp:extent cx="${cx}" cy="${cy}"/>`
      + `<wp:effectExtent l="0" t="0" r="0" b="0"/>`
      + afterExtentXml
      + `</wp:inline>`
    );
  }
  const behindDoc = wrapMode === "behind" ? "1" : "0";
  const zDelta = typeof zOrder === "number" && Number.isFinite(zOrder) ? Math.round(zOrder) : 0;
  const oxPx = typeof offsetX === "number" && Number.isFinite(offsetX) ? Math.round(offsetX) : 0;
  const oyPx = typeof offsetY === "number" && Number.isFinite(offsetY) ? Math.round(offsetY) : 0;
  const isOverlay = wrapMode === "front" || wrapMode === "behind";
  const hAlign = wrapMode === "square-right" ? "right" : wrapMode === "square-left" ? "left" : "center";
  const posHXml = isOverlay
    ? `<wp:positionH relativeFrom="column"><wp:posOffset>${Math.round(oxPx * 9525)}</wp:posOffset></wp:positionH>`
    : `<wp:positionH relativeFrom="column"><wp:align>${hAlign}</wp:align></wp:positionH>`;
  const posVXml = `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${isOverlay ? Math.round(oyPx * 9525) : 0}</wp:posOffset></wp:positionV>`;
  const wrapTag =
    wrapMode === "square-left" || wrapMode === "square-right"
      ? `<wp:wrapSquare wrapText="bothSides"/>`
      : wrapMode === "topBottom"
        ? `<wp:wrapTopAndBottom/>`
        : `<wp:wrapNone/>`;
  return (
    `<wp:anchor distT="114300" distB="114300" distL="114300" distR="114300" simplePos="0" relativeHeight="${251658240 + docPrId + zDelta}" behindDoc="${behindDoc}" locked="0" layoutInCell="1" allowOverlap="1">`
    + `<wp:simplePos x="0" y="0"/>`
    + posHXml
    + posVXml
    + `<wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:effectExtent l="0" t="0" r="0" b="0"/>`
    + wrapTag
    + afterExtentXml
    + `</wp:anchor>`
  );
}

/** 为 VML 形状与文本框生成标准 Word <w10:wrap> 与位置/层级样式片段。 */
function buildVmlWrapFragments(
  ctx: PackagePatchContext,
  wrapMode: OoxmlWrapMode | null,
  offsetX?: unknown,
  offsetY?: unknown,
  zOrder?: unknown,
): { styleSuffix: string; wrapXml: string } {
  if (!wrapMode) return { styleSuffix: "", wrapXml: "" };
  ctx.neededNamespaces.add("w10");
  const oxPx = typeof offsetX === "number" && Number.isFinite(offsetX) ? Math.round(offsetX) : 0;
  const oyPx = typeof offsetY === "number" && Number.isFinite(offsetY) ? Math.round(offsetY) : 0;
  const zDelta = typeof zOrder === "number" && Number.isFinite(zOrder) ? Math.round(zOrder) : 0;
  if (wrapMode === "square-left") {
    return {
      styleSuffix: ";mso-position-horizontal:left;mso-wrap-style:square",
      wrapXml: `<w10:wrap type="square" side="right"/>`,
    };
  }
  if (wrapMode === "square-right") {
    return {
      styleSuffix: ";mso-position-horizontal:right;mso-wrap-style:square",
      wrapXml: `<w10:wrap type="square" side="left"/>`,
    };
  }
  if (wrapMode === "topBottom") {
    return {
      styleSuffix: ";mso-position-horizontal:center",
      wrapXml: `<w10:wrap type="topAndBottom"/>`,
    };
  }
  const marginStyle = `;position:absolute;margin-left:${(oxPx * 0.75).toFixed(2)}pt;margin-top:${(oyPx * 0.75).toFixed(2)}pt`;
  if (wrapMode === "behind") {
    return {
      styleSuffix: `${marginStyle};z-index:${-251658240 + zDelta};mso-wrap-style:none`,
      wrapXml: `<w10:wrap type="none"/>`,
    };
  }
  return {
    styleSuffix: `${marginStyle};z-index:${251658240 + zDelta};mso-wrap-style:none`,
    wrapXml: `<w10:wrap type="none"/>`,
  };
}

const DEFAULT_NUMBERING_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;

type BorderSideSpec = CellBorders["top"];

const VALID_TAB_VALS = new Set(["left", "center", "right", "decimal", "bar", "clear"]);
const VALID_TAB_LEADERS = new Set(["dot", "hyphen", "underscore", "heavy", "middleDot"]);

export interface PatchDocxOptions {
  /** 需要同步回写至 word/styles.xml 的样式定义变更表 */
  styleOverrides?: Record<string, DocxStylePatch>;
  /** 需要同步回写的页眉/页脚部件变更（key 为 ZIP 内部件路径，如 word/header1.xml） */
  headerFooterOverrides?: Record<
    string,
    {
      kind: HeaderFooterPartKind;
      paragraphs: readonly HeaderFooterParagraphSpec[];
      richParagraphs?: readonly PageObjectParagraph[];
      borderRule?: "bottom" | "top";
      /** M-1: 仅当基准 ZIP 尚未包含该页眉/页脚部件时才写入（用于快照恢复兜底，绝不在二次保存时覆写已落盘的富样式 XML） */
      fallbackOnlyIfPartMissing?: boolean;
    }
  >;
  /** 需要同步回写的脚注/尾注变更（自动维护 Content_Types 与 document.xml.rels） */
  noteOverrides?: Partial<Record<NoteKind, NotePartOverrides>>;
  /** FULL-STRESS-07: 需要同步回写至 docProps/core.xml 的文档核心元数据 */
  metaOverrides?: {
    title?: string;
    author?: string;
    subject?: string;
    description?: string;
    keywords?: string[];
  };
  /** 需要同步回写的文档批注列表（写入 word/comments.xml 与包关系） */
  comments?: readonly DocxV2CommentItem[];
  /** M-2: 仅用于正文 commentRangeStart/End 的前端批注 ID→OOXML 数字 w:id 查找表（commentsDirty=false 时不重写 comments.xml） */
  commentIdLookup?: readonly DocxV2CommentItem[];
  /** 需要同步回写的页面设置（纸张尺寸、方向、页边距，写入末尾 <w:sectPr>） */
  pageSetup?: {
    paperSize?: string;
    orientation?: string;
    columns?: number;
    pageColor?: string | null;
    marginTopMm?: number;
    marginRightMm?: number;
    marginBottomMm?: number;
    marginLeftMm?: number;
    headerDistanceMm?: number;
    footerDistanceMm?: number;
    pageNumberFormat?: string;
    pageNumberStart?: number | null;
    titlePage?: boolean;
    evenAndOddHeaders?: boolean;
    watermark?: string | null;
    watermarkStyle?: WatermarkStyle | null;
    textDirection?: "lrTb" | "tbRl" | "tbRlV" | "btLr";
    pageBorder?: {
      style: "none" | "solid" | "double" | "dashed" | "dotted" | "shadow";
      color: string;
      widthPx: number;
      sides?: { top: boolean; bottom: boolean; left: boolean; right: boolean };
    };
    lineNumbers?: "none" | "continuous" | "perPage";
    noteSettings?: {
      footnoteFormat?: string;
      endnoteFormat?: string;
      footnoteStartAt?: number;
      endnoteStartAt?: number;
      footnotePosition?: string;
      endnotePosition?: string;
    };
  } | null;
  /** 可选自定义图片字节解析器（用于将非 data: URL 解析为二进制图像） */
  resolveMediaBytes?: (src: string) => Promise<{ bytes: Uint8Array; ext: string; contentType: string } | null>;
}

const PAPER_SIZE_TWIPS: Record<string, [number, number]> = {
  A4: [11906, 16838],
  A5: [8391, 11906],
  Letter: [12240, 15840],
  B5: [10318, 14570],
  A3: [16838, 23811],
  Legal: [12240, 20160],
};

function mmToTwips(mm: number): number {
  return Math.max(0, Math.round((mm / 25.4) * 1440));
}

/** ECMA-376 CT_SectPr 法定子元素顺序（与 Rust ooxml_validator.rs SECT_PR_CHILD_ORDER 严格一致）。 */
const SECT_PR_CHILD_ORDER: Readonly<Record<string, number>> = {
  headerReference: 0,
  footerReference: 1,
  footnotePr: 2,
  endnotePr: 3,
  type: 4,
  pgSz: 5,
  pgMar: 6,
  paperSrc: 7,
  pgBorders: 8,
  lnNumType: 9,
  pgNumType: 10,
  cols: 11,
  formProt: 12,
  vAlign: 13,
  noEndnote: 14,
  titlePg: 15,
  textDirection: 16,
  bidi: 17,
  rtlGutter: 18,
  docGrid: 19,
  printerSettings: 20,
  sectPrChange: 21,
};

/**
 * 按 ECMA-376 CT_SectPr 的 xsd:sequence 法定顺序稳定重排单个 <w:sectPr> 的直接子元素；
 * 已合法时原样返回，外部工具导出的乱序 <w:sectPr>（如 headerReference 在 pgMar 之后）自动规范化。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-525
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=SectPrXmlFragment | out=NormalizedSectPrXml | does_not=own_decision
 */
export function normalizeSectPrChildOrder(sectPrXml: string): string {
  const openMatch = /^<w:sectPr\b[^>]*>/.exec(sectPrXml);
  if (!openMatch || !sectPrXml.endsWith("</w:sectPr>")) return sectPrXml;
  const openTag = openMatch[0];
  const inner = sectPrXml.slice(openTag.length, -"</w:sectPr>".length);
  if (!inner.trim()) return sectPrXml;

  const children: Array<{ xml: string; rank: number; idx: number }> = [];
  let cursor = 0;
  let depth = 0;
  let elemStart = -1;
  let elemLocal = "";
  const len = inner.length;

  while (cursor < len) {
    const lt = inner.indexOf("<", cursor);
    if (lt < 0) break;
    if (inner.startsWith("<!--", lt)) {
      const end = inner.indexOf("-->", lt + 4);
      if (end < 0) return sectPrXml;
      cursor = end + 3;
      continue;
    }
    const gt = inner.indexOf(">", lt + 1);
    if (gt < 0) return sectPrXml;
    const rawTag = inner.slice(lt + 1, gt);
    const isClosing = rawTag.startsWith("/");
    const isSelfClosing = rawTag.endsWith("/");
    if (isClosing) {
      depth -= 1;
      if (depth === 0 && elemStart >= 0) {
        const xml = inner.slice(elemStart, gt + 1);
        const rank = SECT_PR_CHILD_ORDER[elemLocal] ?? 999;
        children.push({ xml, rank, idx: children.length });
        elemStart = -1;
        elemLocal = "";
      }
    } else {
      const nameMatch = /^([^\s/>]+)/.exec(rawTag);
      const qname = nameMatch?.[1] ?? "";
      const local = qname.includes(":") ? qname.slice(qname.indexOf(":") + 1) : qname;
      if (depth === 0) {
        if (isSelfClosing) {
          const xml = inner.slice(lt, gt + 1);
          const rank = SECT_PR_CHILD_ORDER[local] ?? 999;
          children.push({ xml, rank, idx: children.length });
        } else {
          elemStart = lt;
          elemLocal = local;
          depth = 1;
        }
      } else if (!isSelfClosing) {
        depth += 1;
      }
    }
    cursor = gt + 1;
  }

  if (depth !== 0 || children.length <= 1) return sectPrXml;
  let alreadyOrdered = true;
  for (let i = 1; i < children.length; i += 1) {
    if (children[i].rank < children[i - 1].rank) {
      alreadyOrdered = false;
      break;
    }
  }
  if (alreadyOrdered) return sectPrXml;

  children.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx));
  return `${openTag}${children.map((c) => c.xml).join("")}</w:sectPr>`;
}

function normalizeAllSectPrsInXml(xml: string): string {
  if (!xml.includes("<w:sectPr")) return xml;
  return xml.replace(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g, (match) => normalizeSectPrChildOrder(match));
}

function patchSectPrPageSetup(
  trailingSectPr: string,
  pageSetup: PatchDocxOptions["pageSetup"],
): string {
  if (!pageSetup) return trailingSectPr;
  const hasSize = Boolean(pageSetup.paperSize || pageSetup.orientation);
  const hasMargins =
    typeof pageSetup.marginTopMm === "number"
    && typeof pageSetup.marginRightMm === "number"
    && typeof pageSetup.marginBottomMm === "number"
    && typeof pageSetup.marginLeftMm === "number";
  const hasHfDist =
    (typeof pageSetup.headerDistanceMm === "number" && Number.isFinite(pageSetup.headerDistanceMm))
    || (typeof pageSetup.footerDistanceMm === "number" && Number.isFinite(pageSetup.footerDistanceMm));
  const hasPageNum =
    (typeof pageSetup.pageNumberFormat === "string" && pageSetup.pageNumberFormat.length > 0)
    || pageSetup.pageNumberStart !== undefined;
  const hasTitlePage = typeof pageSetup.titlePage === "boolean";
  const hasTextDirection = typeof pageSetup.textDirection === "string";
  const hasPageBorder = Boolean(pageSetup.pageBorder);
  const hasLineNumbers = typeof pageSetup.lineNumbers === "string";
  const hasNoteSettings = Boolean(pageSetup.noteSettings);
  const hasColumns =
    typeof pageSetup.columns === "number"
    && Number.isFinite(pageSetup.columns)
    && pageSetup.columns >= 1;
  if (
    !hasSize && !hasMargins && !hasHfDist && !hasPageNum && !hasTitlePage
    && !hasTextDirection && !hasPageBorder && !hasLineNumbers && !hasNoteSettings
    && !hasColumns
  ) return trailingSectPr;

  let sectPr = trailingSectPr && trailingSectPr.includes("<w:sectPr")
    ? trailingSectPr
    : "<w:sectPr></w:sectPr>";

  if (hasSize) {
    const key = Object.keys(PAPER_SIZE_TWIPS).find(
      (k) => k.toLowerCase() === String(pageSetup.paperSize ?? "A4").toLowerCase(),
    ) ?? "A4";
    const [baseW, baseH] = PAPER_SIZE_TWIPS[key];
    const landscape = String(pageSetup.orientation ?? "portrait").toLowerCase() === "landscape";
    const w = landscape ? baseH : baseW;
    const h = landscape ? baseW : baseH;
    const orientAttr = landscape ? ' w:orient="landscape"' : "";
    const pgSzTag = `<w:pgSz w:w="${w}" w:h="${h}"${orientAttr}/>`;
    if (/<w:pgSz\b[^>]*\/>/.test(sectPr)) {
      sectPr = sectPr.replace(/<w:pgSz\b[^>]*\/>/, pgSzTag);
    } else if (/<w:pgMar\b/.test(sectPr)) {
      sectPr = sectPr.replace(/<w:pgMar\b/, `${pgSzTag}<w:pgMar`);
    } else {
      sectPr = sectPr.replace(/<\/w:sectPr>/, `${pgSzTag}</w:sectPr>`);
    }
  }

  if (hasMargins || hasHfDist) {
    const existingMar = /<w:pgMar\b([^>]*)\/>/.exec(sectPr)?.[1] ?? "";
    const top = hasMargins ? mmToTwips(pageSetup.marginTopMm!) : (/\bw:top="(\d+)"/.exec(existingMar)?.[1] ?? "1440");
    const right = hasMargins ? mmToTwips(pageSetup.marginRightMm!) : (/\bw:right="(\d+)"/.exec(existingMar)?.[1] ?? "1440");
    const bottom = hasMargins ? mmToTwips(pageSetup.marginBottomMm!) : (/\bw:bottom="(\d+)"/.exec(existingMar)?.[1] ?? "1440");
    const left = hasMargins ? mmToTwips(pageSetup.marginLeftMm!) : (/\bw:left="(\d+)"/.exec(existingMar)?.[1] ?? "1440");
    const headerAttr =
      typeof pageSetup.headerDistanceMm === "number" && Number.isFinite(pageSetup.headerDistanceMm)
        ? `w:header="${mmToTwips(pageSetup.headerDistanceMm)}"`
        : (/\bw:header="[^"]*"/.exec(existingMar)?.[0] ?? 'w:header="851"');
    const footerAttr =
      typeof pageSetup.footerDistanceMm === "number" && Number.isFinite(pageSetup.footerDistanceMm)
        ? `w:footer="${mmToTwips(pageSetup.footerDistanceMm)}"`
        : (/\bw:footer="[^"]*"/.exec(existingMar)?.[0] ?? 'w:footer="992"');
    const gutterAttr = /\bw:gutter="[^"]*"/.exec(existingMar)?.[0] ?? 'w:gutter="0"';
    const pgMarTag = `<w:pgMar w:top="${top}" w:right="${right}" w:bottom="${bottom}" w:left="${left}" ${headerAttr} ${footerAttr} ${gutterAttr}/>`;
    if (/<w:pgMar\b[^>]*\/>/.test(sectPr)) {
      sectPr = sectPr.replace(/<w:pgMar\b[^>]*\/>/, pgMarTag);
    } else if (/<w:pgSz\b[^>]*\/>/.test(sectPr)) {
      sectPr = sectPr.replace(/(<w:pgSz\b[^>]*\/>)/, `$1${pgMarTag}`);
    } else {
      sectPr = sectPr.replace(/<\/w:sectPr>/, `${pgMarTag}</w:sectPr>`);
    }
  }

  if (hasPageNum) {
    const existingPgNum = /<w:pgNumType\b([^>]*)\/>/.exec(sectPr)?.[1] ?? "";
    const fmt = typeof pageSetup.pageNumberFormat === "string" && pageSetup.pageNumberFormat.trim()
      ? pageSetup.pageNumberFormat.trim()
      : (/\bw:fmt="([^"]+)"/.exec(existingPgNum)?.[1] ?? undefined);
    const start = pageSetup.pageNumberStart === null
      ? undefined
      : typeof pageSetup.pageNumberStart === "number" && Number.isInteger(pageSetup.pageNumberStart) && pageSetup.pageNumberStart >= 0
        ? pageSetup.pageNumberStart
        : (() => {
            const raw = /\bw:start="(\d+)"/.exec(existingPgNum)?.[1];
            return raw !== undefined ? Number(raw) : undefined;
          })();
    sectPr = sectPr.replace(/<w:pgNumType\b[^>]*\/>/g, "");
    if (fmt !== undefined || start !== undefined) {
      const attrs = [
        fmt !== undefined ? `w:fmt="${escapeXml(fmt)}"` : "",
        start !== undefined ? `w:start="${start}"` : "",
      ].filter(Boolean).join(" ");
      sectPr = sectPr.replace(/<\/w:sectPr>/, `<w:pgNumType ${attrs}/></w:sectPr>`);
    }
  }

  if (hasTitlePage) {
    sectPr = sectPr.replace(/<w:titlePg\b[^>]*\/>/g, "");
    if (pageSetup.titlePage) {
      sectPr = sectPr.replace(/<\/w:sectPr>/, "<w:titlePg/></w:sectPr>");
    }
  }

  if (hasTextDirection) {
    sectPr = sectPr.replace(/<w:textDirection\b[^>]*\/?>/g, "");
    const dir = pageSetup.textDirection;
    if (dir === "tbRl" || dir === "tbRlV" || dir === "btLr") {
      sectPr = sectPr.replace(/<\/w:sectPr>/, `<w:textDirection w:val="${dir}"/></w:sectPr>`);
    }
  }

  if (hasPageBorder && pageSetup.pageBorder) {
    sectPr = sectPr.replace(/<w:pgBorders\b[^>]*>[\s\S]*?<\/w:pgBorders>|<w:pgBorders\b[^>]*\/>/g, "");
    const pb = pageSetup.pageBorder;
    if (pb.style !== "none") {
      const valMap: Record<string, string> = {
        solid: "single",
        double: "double",
        dashed: "dashed",
        dotted: "dotted",
        shadow: "single",
      };
      const wVal = valMap[pb.style] ?? "single";
      const widthPx = Number.isFinite(pb.widthPx) ? pb.widthPx : 1.5;
      const sz = Math.max(4, Math.min(96, Math.round(widthPx * 6)));
      const rawColor = typeof pb.color === "string"
        ? pb.color
        : typeof (pb as unknown as { colorHex?: unknown }).colorHex === "string"
          ? String((pb as unknown as { colorHex?: string }).colorHex)
          : "334155";
      const hex = rawColor.replace(/^#/, "").toUpperCase();
      const color = /^[0-9A-F]{6}$/.test(hex) ? hex : "334155";
      const shadowAttr = pb.style === "shadow" ? ' w:shadow="1"' : "";
      const sides = pb.sides ?? { top: true, bottom: true, left: true, right: true };
      const sideXml = (["top", "left", "bottom", "right"] as const)
        .filter((s) => sides[s])
        .map((s) => `<w:${s} w:val="${wVal}" w:sz="${sz}" w:space="24" w:color="${color}"${shadowAttr}/>`)
        .join("");
      if (sideXml) {
        sectPr = sectPr.replace(/<\/w:sectPr>/, `<w:pgBorders w:offsetFrom="page">${sideXml}</w:pgBorders></w:sectPr>`);
      }
    }
  }

  if (hasLineNumbers) {
    sectPr = sectPr.replace(/<w:lnNumType\b[^>]*\/?>/g, "");
    if (pageSetup.lineNumbers === "continuous") {
      sectPr = sectPr.replace(/<\/w:sectPr>/, '<w:lnNumType w:countBy="1" w:restart="continuous"/></w:sectPr>');
    } else if (pageSetup.lineNumbers === "perPage") {
      sectPr = sectPr.replace(/<\/w:sectPr>/, '<w:lnNumType w:countBy="1" w:restart="newPage"/></w:sectPr>');
    }
  }

  if (hasNoteSettings && pageSetup.noteSettings) {
    const ns = pageSetup.noteSettings;
    const mapFmt = (raw?: string): string | null => {
      if (!raw) return null;
      if (raw === "circled") return "decimalEnclosedCircle";
      if (raw === "decimal" || raw === "lowerRoman" || raw === "upperRoman" || raw === "lowerLetter" || raw === "upperLetter") return raw;
      return null;
    };
    const fnFmt = mapFmt(ns.footnoteFormat);
    const fnPos = ns.footnotePosition === "beneathText" ? "beneathText" : ns.footnotePosition === "pageBottom" ? "pageBottom" : null;
    const fnStart = typeof ns.footnoteStartAt === "number" && Number.isInteger(ns.footnoteStartAt) && ns.footnoteStartAt >= 1 ? ns.footnoteStartAt : null;
    if (fnFmt || fnPos || fnStart !== null) {
      sectPr = sectPr.replace(/<w:footnotePr\b[^>]*>[\s\S]*?<\/w:footnotePr>|<w:footnotePr\b[^>]*\/>/g, "");
      const inner = [
        fnPos ? `<w:pos w:val="${fnPos}"/>` : "",
        fnFmt ? `<w:numFmt w:val="${fnFmt}"/>` : "",
        fnStart !== null ? `<w:numStart w:val="${fnStart}"/>` : "",
      ].join("");
      sectPr = sectPr.replace(/<\/w:sectPr>/, `<w:footnotePr>${inner}</w:footnotePr></w:sectPr>`);
    }
    const enFmt = mapFmt(ns.endnoteFormat);
    const enPos =
      ns.endnotePosition === "sectionEnd" || ns.endnotePosition === "sectEnd"
        ? "sectEnd"
        : ns.endnotePosition === "documentEnd" || ns.endnotePosition === "docEnd"
          ? "docEnd"
          : null;
    const enStart = typeof ns.endnoteStartAt === "number" && Number.isInteger(ns.endnoteStartAt) && ns.endnoteStartAt >= 1 ? ns.endnoteStartAt : null;
    if (enFmt || enPos || enStart !== null) {
      sectPr = sectPr.replace(/<w:endnotePr\b[^>]*>[\s\S]*?<\/w:endnotePr>|<w:endnotePr\b[^>]*\/>/g, "");
      const inner = [
        enPos ? `<w:pos w:val="${enPos}"/>` : "",
        enFmt ? `<w:numFmt w:val="${enFmt}"/>` : "",
        enStart !== null ? `<w:numStart w:val="${enStart}"/>` : "",
      ].join("");
      sectPr = sectPr.replace(/<\/w:sectPr>/, `<w:endnotePr>${inner}</w:endnotePr></w:sectPr>`);
    }
  }

  if (hasColumns) {
    const cols = Math.max(1, Math.min(4, Math.round(pageSetup.columns!)));
    const existingCols = /<w:cols\b([^>]*)(?:\/>|>[\s\S]*?<\/w:cols>)/.exec(sectPr);
    const existingNum = existingCols
      ? Number.parseInt(/\bw:num="(\d+)"/.exec(existingCols[1])?.[1] ?? "1", 10)
      : 1;
    if (cols !== existingNum) {
      sectPr = sectPr.replace(/<w:cols\b[^>]*\/>|<w:cols\b[^>]*>[\s\S]*?<\/w:cols>/g, "");
      const space = (existingCols && /\bw:space="(\d+)"/.exec(existingCols[1])?.[1]) || "425";
      const colsTag = cols > 1
        ? `<w:cols w:num="${cols}" w:space="${space}"/>`
        : `<w:cols w:space="${space}"/>`;
      sectPr = sectPr.replace(/<\/w:sectPr>/, `${colsTag}</w:sectPr>`);
    }
  }

  return normalizeSectPrChildOrder(sectPr);
}

interface PackagePatchContext {
  zip: JSZip;
  relsXml: string;
  relsDirty: boolean;
  contentTypesXml: string;
  ctDirty: boolean;
  nextRelId: number;
  nextDocPrId: number;
  mediaSeq: number;
  chartSeq: number;
  needNumbering: boolean;
  neededNamespaces: Set<string>;
  resolveMediaBytes?: PatchDocxOptions["resolveMediaBytes"];
  /** F-25: 前端批注 ID（如 cmt_1）→ OOXML 数字 w:id（如 "1"）映射，供正文 commentRangeStart/End 与 word/comments.xml 共享对齐 */
  commentIdMap?: ReadonlyMap<string, string>;
}

function maxNumericId(xml: string, regex: RegExp, floor: number): number {
  let max = floor;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(xml)) !== null) {
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

function allocateRel(
  ctx: PackagePatchContext,
  type: string,
  target: string,
  external = false,
): string {
  const id = `rId${ctx.nextRelId++}`;
  const modeAttr = external ? ' TargetMode="External"' : "";
  const entry = `<Relationship Id="${id}" Type="${escapeXml(type)}" Target="${escapeXml(target)}"${modeAttr}/>`;
  ctx.relsXml = ctx.relsXml.includes("</Relationships>")
    ? ctx.relsXml.replace("</Relationships>", `${entry}</Relationships>`)
    : `${ctx.relsXml}${entry}`;
  ctx.relsDirty = true;
  ctx.neededNamespaces.add("r");
  return id;
}

function ensureDefaultContentType(
  ctx: PackagePatchContext,
  ext: string,
  contentType: string,
): void {
  const lower = ext.toLowerCase();
  const re = new RegExp(`Extension=["']${lower}["']`, "i");
  if (re.test(ctx.contentTypesXml)) return;
  const tag = `<Default Extension="${lower}" ContentType="${escapeXml(contentType)}"/>`;
  if (ctx.contentTypesXml.includes("</Types>")) {
    ctx.contentTypesXml = ctx.contentTypesXml.replace("</Types>", `${tag}</Types>`);
    ctx.ctDirty = true;
  }
}

function ensureDocumentNamespaces(docXml: string, prefixes: ReadonlySet<string>): string {
  if (prefixes.size === 0) return docXml;
  return docXml.replace(/<w:document\b([^>]*)>/, (_full, attrs: string) => {
    let nextAttrs = attrs;
    for (const prefix of prefixes) {
      const uri = XMLNS_BY_PREFIX[prefix];
      if (!uri) continue;
      if (!new RegExp(`\\bxmlns:${prefix}=`).test(nextAttrs)) {
        nextAttrs += ` xmlns:${prefix}="${uri}"`;
      }
    }
    return `<w:document${nextAttrs}>`;
  });
}

function decodeDataImageUrl(src: string): { bytes: Uint8Array; ext: string; contentType: string } | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(src.trim());
  if (!m) return null;
  const contentType = m[1].toLowerCase();
  const extMap: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpeg",
    "image/jpg": "jpeg",
    "image/gif": "gif",
    "image/webp": "webp",
  };
  const ext = extMap[contentType] ?? "png";
  const cleaned = m[2].replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, ext, contentType };
}

async function resolveImagePayload(
  ctx: PackagePatchContext,
  src: string,
): Promise<{ bytes: Uint8Array; ext: string; contentType: string } | null> {
  if (!src) return null;
  const fromData = decodeDataImageUrl(src);
  if (fromData) return fromData;
  if (ctx.resolveMediaBytes) {
    const custom = await ctx.resolveMediaBytes(src);
    if (custom) return custom;
  }
  if (typeof fetch === "function" && /^(asset:|https?:|blob:)/i.test(src)) {
    try {
      const res = await fetch(src);
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const ct = (res.headers.get("content-type") ?? "image/png").split(";")[0].trim().toLowerCase();
      const ext = ct.includes("jpeg") || ct.includes("jpg") ? "jpeg" : ct.includes("gif") ? "gif" : ct.includes("webp") ? "webp" : "png";
      return { bytes, ext, contentType: ct.startsWith("image/") ? ct : "image/png" };
    } catch {
      return null;
    }
  }
  return null;
}

function parseImagePxDimension(raw: unknown, fallbackPx: number): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string") {
    const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(px|in|cm|mm|pt)?$/i);
    if (m) {
      const n = Number.parseFloat(m[1]);
      if (Number.isFinite(n) && n > 0) {
        const unit = (m[2] ?? "px").toLowerCase();
        if (unit === "in") return n * 96;
        if (unit === "cm") return (n * 96) / 2.54;
        if (unit === "mm") return (n * 96) / 25.4;
        if (unit === "pt") return (n * 96) / 72;
        return n;
      }
    }
  }
  return fallbackPx;
}

async function buildImageRunXml(ctx: PackagePatchContext, imgNode: JSONContent): Promise<string> {
  const attrs = imgNode.attrs ?? {};
  const src = typeof attrs.src === "string" ? attrs.src : "";
  const payload = await resolveImagePayload(ctx, src);
  if (!payload) {
    const fallbackLabel = typeof attrs.alt === "string" && attrs.alt.trim() ? attrs.alt.trim() : "图片";
    return `<w:r><w:t xml:space="preserve">[${escapeXml(fallbackLabel)}]</w:t></w:r>`;
  }
  const mediaName = `image_v2_${ctx.mediaSeq++}.${payload.ext}`;
  const mediaZipPath = `word/media/${mediaName}`;
  ctx.zip.file(mediaZipPath, payload.bytes);
  ensureDefaultContentType(ctx, payload.ext, payload.contentType);
  const relId = allocateRel(ctx, IMAGE_REL_TYPE, `media/${mediaName}`);
  const docPrId = ctx.nextDocPrId++;

  const widthPx = parseImagePxDimension(attrs.width, 480);
  const heightPx = parseImagePxDimension(attrs.height, Math.round(widthPx * 0.625));
  const cx = Math.max(95250, Math.round(widthPx * 9525));
  const cy = Math.max(95250, Math.round(heightPx * 9525));

  const fnPlotSpec = typeof attrs.fnPlotSpec === "string" && attrs.fnPlotSpec.trim() ? attrs.fnPlotSpec.trim() : null;
  const visualKind = attrs.visualKind === "mermaid" || attrs.visualKind === "svg" || attrs.visualKind === "abc" || attrs.visualKind === "chart"
    ? (attrs.visualKind as VisualAssetKind)
    : null;
  const visualSpec = typeof attrs.visualSpec === "string" && attrs.visualSpec.trim() ? attrs.visualSpec : null;
  const rawAlt = typeof attrs.alt === "string" ? attrs.alt : "";
  const descrText = fnPlotSpec
    ? encodeFnPlotAlt(rawAlt, fnPlotSpec)
    : (visualKind && visualSpec ? encodeVisualAssetAlt(rawAlt, { kind: visualKind, spec: visualSpec }) : rawAlt);
  const descrAttr = descrText ? ` descr="${escapeXml(descrText)}"` : "";

  const cropL = Math.max(0, Math.min(45, Number(attrs.cropLeft ?? 0) || 0)) * 1000;
  const cropT = Math.max(0, Math.min(45, Number(attrs.cropTop ?? 0) || 0)) * 1000;
  const cropR = Math.max(0, Math.min(45, Number(attrs.cropRight ?? 0) || 0)) * 1000;
  const cropB = Math.max(0, Math.min(45, Number(attrs.cropBottom ?? 0) || 0)) * 1000;
  const srcRectXml =
    cropL || cropT || cropR || cropB
      ? `<a:srcRect l="${cropL}" t="${cropT}" r="${cropR}" b="${cropB}"/>`
      : "";

  const rot = Number(attrs.rotation ?? 0) || 0;
  const flipH = Boolean(attrs.flipH);
  const flipV = Boolean(attrs.flipV);
  const xfrmAttrs = [
    rot ? `rot="${Math.round(((rot % 360) + 360) % 360 * 60000)}"` : "",
    flipH ? `flipH="1"` : "",
    flipV ? `flipV="1"` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const xfrmOpen = xfrmAttrs ? `<a:xfrm ${xfrmAttrs}>` : "<a:xfrm>";

  const stylePreset = typeof attrs.stylePreset === "string" ? attrs.stylePreset : "none";
  const borderWidth = Math.max(0, Math.min(8, Number(attrs.borderWidth ?? 0) || 0));
  const borderHex = parseHex6(attrs.borderColor);
  const borderStyle = attrs.borderStyle === "dashed" ? "dash" : attrs.borderStyle === "dotted" ? "sysDot" : "solid";
  const borderRadius = Math.max(0, Math.min(50, Number(attrs.borderRadius ?? 0) || 0));
  const shadow = typeof attrs.shadow === "string" ? attrs.shadow : "none";
  const opacity = Math.max(10, Math.min(100, Number(attrs.opacity ?? 100) || 100));
  const filterPreset = typeof attrs.filterPreset === "string" ? attrs.filterPreset : "none";
  const brightness = Math.max(50, Math.min(150, Number(attrs.brightness ?? 100) || 100));
  const contrast = Math.max(50, Math.min(150, Number(attrs.contrast ?? 100) || 100));

  const geomPrst = stylePreset === "circle" || borderRadius >= 50 ? "ellipse" : borderRadius > 0 ? "roundRect" : "rect";
  const lnXml =
    borderWidth > 0 && borderHex
      ? `<a:ln w="${Math.round(borderWidth * 9525)}"><a:solidFill><a:srgbClr val="${borderHex}"/></a:solidFill><a:prstDash val="${borderStyle}"/></a:ln>`
      : "";
  const effectXml =
    shadow && shadow !== "none"
      ? `<a:effectLst><a:outerShdw blurRad="${shadow === "elevated" ? 152400 : 101600}" dist="${shadow === "elevated" ? 76200 : 38100}" dir="5400000" algn="tl"><a:srgbClr val="0F172A"><a:alpha val="${shadow === "elevated" ? 32000 : 22000}"/></a:srgbClr></a:outerShdw></a:effectLst>`
      : "";
  const blipChildren = [
    opacity < 100 ? `<a:alphaModFix amt="${opacity * 1000}"/>` : "",
    filterPreset === "grayscale" ? "<a:grayscl/>" : "",
  ].join("");
  const blipXml = blipChildren
    ? `<a:blip r:embed="${relId}">${blipChildren}</a:blip>`
    : `<a:blip r:embed="${relId}"/>`;

  const hasImgStyleMeta =
    rot !== 0 || flipH || flipV || stylePreset !== "none" || borderWidth > 0 || borderRadius > 0
    || shadow !== "none" || opacity < 100 || filterPreset !== "none" || brightness !== 100 || contrast !== 100;
  const imgStyleMetaAttr = hasImgStyleMeta
    ? ` title="${escapeXml(JSON.stringify({
        binderImgStyle: 1,
        rotation: rot,
        flipH,
        flipV,
        stylePreset,
        borderColor: borderHex ? `#${borderHex}` : "",
        borderWidth,
        borderStyle: attrs.borderStyle || "solid",
        borderRadius,
        shadow,
        opacity,
        filterPreset,
        brightness,
        contrast,
      }))}"`
    : "";

  ctx.neededNamespaces.add("wp");
  ctx.neededNamespaces.add("a");
  ctx.neededNamespaces.add("pic");
  ctx.neededNamespaces.add("r");

  const wrapMode = normalizeOoxmlWrap(attrs.ooxmlWrap);
  const afterExtentXml =
    `<wp:docPr id="${docPrId}" name="${escapeXml(mediaName)}"${descrAttr}${imgStyleMetaAttr}/>`
    + `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
    + `<pic:pic>`
    + `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${escapeXml(mediaName)}"${descrAttr}/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill>${blipXml}${srcRectXml}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr>${xfrmOpen}<a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="${geomPrst}"><a:avLst/></a:prstGeom>${lnXml}${effectXml}</pic:spPr>`
    + `</pic:pic>`
    + `</a:graphicData></a:graphic>`;

  return `<w:r><w:drawing>${wrapDrawingXml(wrapMode, docPrId, cx, cy, afterExtentXml, attrs.layoutOffsetX, attrs.layoutOffsetY, attrs.layoutZOrder)}</w:drawing></w:r>`;
}

async function buildInlineNodeXml(ctx: PackagePatchContext, node: JSONContent): Promise<string> {
  if (node.type === "math") {
    const latex = typeof node.attrs?.latex === "string" ? node.attrs.latex : "";
    const innerOmml = latexToOmml(latex);
    const wrapped = innerOmml.startsWith("<m:oMath") ? innerOmml : `<m:oMath>${innerOmml}</m:oMath>`;
    ctx.neededNamespaces.add("m");
    if (node.attrs?.display === true || node.attrs?.display === "block") {
      return `<m:oMathPara>${wrapped}</m:oMathPara>`;
    }
    return wrapped;
  }
  if (node.type === "image") {
    return buildImageRunXml(ctx, node);
  }
  if (node.type === "noteRef") {
    const kind = node.attrs?.kind === "endnote" ? "endnote" : "footnote";
    const id = String(node.attrs?.id ?? "").trim();
    if (!id) return "";
    const style = kind === "endnote" ? "EndnoteReference" : "FootnoteReference";
    const tag = kind === "endnote" ? "w:endnoteReference" : "w:footnoteReference";
    return `<w:r><w:rPr><w:rStyle w:val="${style}"/><w:vertAlign w:val="superscript"/></w:rPr><${tag} w:id="${escapeXml(id)}"/></w:r>`;
  }
  if (node.type === "text" && node.text && Array.isArray(node.marks)) {
    const linkMark = node.marks.find((m) => m.type === "link" && typeof m.attrs?.href === "string" && m.attrs.href.trim());
    if (linkMark && typeof linkMark.attrs?.href === "string") {
      const href = linkMark.attrs.href.trim();
      const runXml = buildRunXml(node);
      if (href.startsWith("#") && href.length > 1) {
        return `<w:hyperlink w:anchor="${escapeXml(href.slice(1))}">${runXml}</w:hyperlink>`;
      }
      const relId = allocateRel(ctx, HYPERLINK_REL_TYPE, href, true);
      return `<w:hyperlink r:id="${relId}">${runXml}</w:hyperlink>`;
    }
  }
  return buildRunXml(node);
}

function extractRunCommentIds(
  node: JSONContent,
  commentIdMap?: ReadonlyMap<string, string>,
): string[] {
  const marks = Array.isArray(node.marks) ? node.marks : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const mark of marks) {
    if (mark.type !== "highlight" || !mark.attrs || typeof mark.attrs.commentIds !== "string") continue;
    for (const raw of mark.attrs.commentIds.split(",")) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      let resolved: string | null = null;
      if (commentIdMap) {
        resolved = commentIdMap.get(trimmed) ?? null;
      } else if (/^\d+$/.test(trimmed)) {
        resolved = trimmed;
      }
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        out.push(resolved);
      }
    }
  }
  return out;
}

async function buildInlineChildrenWithCommentsXml(
  ctx: PackagePatchContext,
  children: readonly JSONContent[],
): Promise<string> {
  const parts: string[] = [];
  const active: string[] = [];
  for (const child of children) {
    const nextIds = extractRunCommentIds(child, ctx.commentIdMap);
    const nextSet = new Set(nextIds);
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const cid = active[i];
      if (!nextSet.has(cid)) {
        const esc = escapeXml(cid);
        parts.push(`<w:commentRangeEnd w:id="${esc}"/><w:r><w:commentReference w:id="${esc}"/></w:r>`);
        active.splice(i, 1);
      }
    }
    for (const cid of nextIds) {
      if (!active.includes(cid)) {
        parts.push(`<w:commentRangeStart w:id="${escapeXml(cid)}"/>`);
        active.push(cid);
      }
    }
    parts.push(await buildInlineNodeXml(ctx, child));
  }
  for (let i = active.length - 1; i >= 0; i -= 1) {
    const esc = escapeXml(active[i]);
    parts.push(`<w:commentRangeEnd w:id="${esc}"/><w:r><w:commentReference w:id="${esc}"/></w:r>`);
  }
  return parts.join("");
}

async function buildParagraphXmlAsync(ctx: PackagePatchContext, node: JSONContent): Promise<string> {
  const attrs = node.attrs ?? {};
  let effectiveNode = node;
  if (attrs.__fromListWrapper && !attrs.ooxmlNumId) {
    ctx.needNumbering = true;
    const defaultNumId = attrs.__listKind === "ordered" ? "2" : "1";
    effectiveNode = {
      ...node,
      attrs: {
        ...attrs,
        ooxmlNumId: defaultNumId,
        ooxmlIlvl: typeof attrs.__listLevel === "number" ? attrs.__listLevel : 0,
      },
    };
  }
  const ppr = buildParagraphPPr(effectiveNode);
  const children = Array.isArray(effectiveNode.content) ? effectiveNode.content : [];
  const inner = await buildInlineChildrenWithCommentsXml(ctx, children);
  return `<w:p>${ppr}${inner}</w:p>`;
}

const CHART_OOXML_PALETTES: Record<string, readonly string[]> = {
  office: ["156082", "E97132", "196B24", "0F9ED5", "A02B93", "4EA72E"],
  academic: ["1E3A8A", "2563EB", "0284C7", "0D9488", "64748B", "475569"],
  pastel: ["5B8C85", "D48C70", "7D9D9C", "E4B363", "8E7C93", "A5B592"],
  forest: ["14532D", "15803D", "22C55E", "84CC16", "0D9488", "047857"],
  vivid: ["E11D48", "F97316", "EAB308", "10B981", "3B82F6", "8B5CF6"],
  mono: ["1E293B", "475569", "64748B", "94A3B8", "CBD5E1", "334155"],
};

interface ChartXmlSpec {
  chartType: string;
  title: string;
  barColorHex: string;
  paletteId: string;
  categories: string[];
  series: Array<{ name: string; color?: string; values: number[] }>;
  legendPos: string;
  showDataLabels: boolean;
  smooth: boolean;
  stacked: boolean;
}

function buildColumnChartPartXml(spec: ChartXmlSpec): string {
  const safeCats = spec.categories.length ? spec.categories : ["分类1"];
  const safeSeries = spec.series.length ? spec.series : [{ name: "系列 1", values: [10] }];
  const pal = CHART_OOXML_PALETTES[spec.paletteId] ?? CHART_OOXML_PALETTES.office;
  const catsXml = safeCats
    .map((label, i) => `<c:pt idx="${i}"><c:v>${escapeXml(label)}</c:v></c:pt>`)
    .join("");
  const titleXml = spec.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(spec.title)}</a:t></a:r></a:p></c:rich></c:tx></c:title>`
    : "";
  const dLblsXml = `<c:dLbls><c:showVal val="${spec.showDataLabels ? 1 : 0}"/></c:dLbls>`;
  const legendMap: Record<string, string> = { top: "t", bottom: "b", right: "r" };
  const legendXml =
    spec.legendPos !== "none" && legendMap[spec.legendPos]
      ? `<c:legend><c:legendPos val="${legendMap[spec.legendPos]}"/></c:legend>`
      : "";

  const isScatter = spec.chartType === "scatter";
  const isBubble = spec.chartType === "bubble";
  const isPieLike = spec.chartType === "pie" || spec.chartType === "donut";
  const seriesXml = (isPieLike ? safeSeries.slice(0, 1) : safeSeries)
    .map((s, sIdx) => {
      const serHex = parseHex6(s.color) ?? (sIdx === 0 && safeSeries.length === 1 && spec.barColorHex !== "4679A8" ? spec.barColorHex : pal[sIdx % pal.length]);
      const valsXml = safeCats
        .map((_, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(s.values[i]) ? s.values[i] : 0}</c:v></c:pt>`)
        .join("");
      if (isScatter || isBubble) {
        const xPts = safeCats
          .map((label, i) => {
            const parsedNum = Number(label);
            return `<c:pt idx="${i}"><c:v>${Number.isFinite(parsedNum) && label.trim() !== "" ? parsedNum : i + 1}</c:v></c:pt>`;
          })
          .join("");
        const bubbleXml = isBubble
          ? `<c:bubbleSize><c:numRef><c:numCache><c:ptCount val="${safeCats.length}"/>${safeCats
              .map((_, i) => `<c:pt idx="${i}"><c:v>${Math.max(1, Math.abs(Number.isFinite(s.values[i]) ? s.values[i] : 10))}</c:v></c:pt>`)
              .join("")}</c:numCache></c:numRef></c:bubbleSize>`
          : "";
        return (
          `<c:ser><c:idx val="${sIdx}"/><c:order val="${sIdx}"/>`
          + `<c:tx><c:v>${escapeXml(s.name)}</c:v></c:tx>`
          + `<c:spPr><a:solidFill><a:srgbClr val="${serHex}"/></a:solidFill></c:spPr>`
          + `<c:xVal><c:numRef><c:numCache><c:ptCount val="${safeCats.length}"/>${xPts}</c:numCache></c:numRef></c:xVal>`
          + `<c:yVal><c:numRef><c:numCache><c:ptCount val="${safeCats.length}"/>${valsXml}</c:numCache></c:numRef></c:yVal>`
          + `${bubbleXml}</c:ser>`
        );
      }
      const smoothXml = spec.chartType === "line" ? `<c:smooth val="${spec.smooth ? 1 : 0}"/>` : "";
      return (
        `<c:ser><c:idx val="${sIdx}"/><c:order val="${sIdx}"/>`
        + `<c:tx><c:v>${escapeXml(s.name)}</c:v></c:tx>`
        + `<c:spPr><a:solidFill><a:srgbClr val="${serHex}"/></a:solidFill></c:spPr>`
        + `<c:cat><c:strRef><c:strCache><c:ptCount val="${safeCats.length}"/>${catsXml}</c:strCache></c:strRef></c:cat>`
        + `<c:val><c:numRef><c:numCache><c:ptCount val="${safeCats.length}"/>${valsXml}</c:numCache></c:numRef></c:val>`
        + `${smoothXml}</c:ser>`
      );
    })
    .join("");

  const cartesianAxes =
    `<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>`
    + `<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;

  let plotXml = "";
  if (spec.chartType === "pie") {
    plotXml = `<c:pieChart>${seriesXml}${dLblsXml}</c:pieChart>`;
  } else if (spec.chartType === "donut") {
    plotXml = `<c:doughnutChart>${seriesXml}${dLblsXml}<c:holeSize val="55"/></c:doughnutChart>`;
  } else if (spec.chartType === "line") {
    plotXml = `<c:lineChart><c:grouping val="standard"/>${seriesXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:lineChart>${cartesianAxes}`;
  } else if (spec.chartType === "area") {
    plotXml = `<c:areaChart><c:grouping val="${spec.stacked ? "stacked" : "standard"}"/>${seriesXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:areaChart>${cartesianAxes}`;
  } else if (spec.chartType === "scatter") {
    plotXml =
      `<c:scatterChart><c:scatterStyle val="marker"/>${seriesXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:scatterChart>`
      + `<c:valAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:valAx>`
      + `<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
  } else if (spec.chartType === "bubble") {
    plotXml =
      `<c:bubbleChart><c:varyColors val="0"/>${seriesXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:bubbleChart>`
      + `<c:valAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:valAx>`
      + `<c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
  } else if (spec.chartType === "radar") {
    plotXml = `<c:radarChart><c:radarStyle val="filled"/>${seriesXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:radarChart>${cartesianAxes}`;
  } else {
    const dir = spec.chartType === "bar" ? "bar" : "col";
    const grouping = spec.stacked ? "stacked" : "clustered";
    plotXml = `<c:barChart><c:barDir val="${dir}"/><c:grouping val="${grouping}"/>${seriesXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:barChart>${cartesianAxes}`;
  }

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
    + `<c:chart>${titleXml}<c:plotArea><c:layout/>${plotXml}</c:plotArea>${legendXml}</c:chart></c:chartSpace>`
  );
}

function buildColumnChartBlockXml(ctx: PackagePatchContext, node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const rawCols = Array.isArray(attrs.columns) ? attrs.columns : [];
  const rows = rawCols
    .filter((c): c is { label?: unknown; value?: unknown } => Boolean(c && typeof c === "object"))
    .map((c) => ({
      label: typeof c.label === "string" ? c.label : String(c.label ?? ""),
      value: Number(c.value ?? 0),
    }));
  const categories: string[] =
    Array.isArray(attrs.categories) && attrs.categories.length > 0
      ? attrs.categories.map((c: unknown, i: number) => (typeof c === "string" && c.trim() ? c : `分类 ${i + 1}`))
      : rows.map((r) => r.label);
  const series: Array<{ name: string; color?: string; values: number[] }> =
    Array.isArray(attrs.series) && attrs.series.length > 0
      ? attrs.series.map((s: { name?: unknown; color?: unknown; values?: unknown[] }, idx: number) => ({
          name: typeof s?.name === "string" && s.name.trim() ? s.name : `系列 ${idx + 1}`,
          color: typeof s?.color === "string" && s.color ? s.color : undefined,
          values: Array.isArray(s?.values) ? s.values.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)) : [],
        }))
      : [{ name: "系列 1", values: rows.map((r) => (Number.isFinite(r.value) ? r.value : 0)) }];

  const title = typeof attrs.title === "string" ? attrs.title : "";
  const barHex = parseHex6(attrs.barColor) ?? "4679A8";
  const chartType = typeof attrs.chartType === "string" ? attrs.chartType : "column";
  const paletteId = typeof attrs.paletteId === "string" ? attrs.paletteId : "office";
  const stylePreset = typeof attrs.stylePreset === "string" ? attrs.stylePreset : "classic";
  const legendPos = typeof attrs.legendPos === "string" ? attrs.legendPos : "bottom";
  const showDataLabels = attrs.showDataLabels !== false;
  const showGridlines = attrs.showGridlines !== false;
  const smooth = Boolean(attrs.smooth);
  const stacked = Boolean(attrs.stacked);
  const rounded = Boolean(attrs.rounded);
  const shadow = Boolean(attrs.shadow);
  const xAxisTitle = typeof attrs.xAxisTitle === "string" ? attrs.xAxisTitle : "";
  const yAxisTitle = typeof attrs.yAxisTitle === "string" ? attrs.yAxisTitle : "";
  const widthPx = Math.max(320, Math.min(760, Number(attrs.width) || 540));
  const heightPx = Math.max(200, Math.min(560, Number(attrs.height) || 290));
  const align = attrs.align === "left" || attrs.align === "right" ? attrs.align : "center";

  const chartName = `chart_v2_${ctx.chartSeq++}.xml`;
  const chartPath = `word/charts/${chartName}`;
  ctx.zip.file(
    chartPath,
    buildColumnChartPartXml({
      chartType,
      title,
      barColorHex: barHex,
      paletteId,
      categories,
      series,
      legendPos,
      showDataLabels,
      smooth,
      stacked,
    }),
  );
  ctx.contentTypesXml = ensureContentTypeOverride(ctx.contentTypesXml, `/${chartPath}`, CHART_CONTENT_TYPE);
  ctx.ctDirty = true;
  const relId = allocateRel(ctx, CHART_REL_TYPE, `charts/${chartName}`);
  const docPrId = ctx.nextDocPrId++;
  const descrJson = escapeXml(JSON.stringify(rows));
  const metaJson = escapeXml(
    JSON.stringify({
      title,
      barColor: `#${barHex}`,
      chartType,
      categories,
      series,
      paletteId,
      stylePreset,
      legendPos,
      showDataLabels,
      showGridlines,
      smooth,
      stacked,
      rounded,
      shadow,
      xAxisTitle,
      yAxisTitle,
      width: widthPx,
      height: heightPx,
      align,
    }),
  );
  ctx.neededNamespaces.add("wp");
  ctx.neededNamespaces.add("a");
  ctx.neededNamespaces.add("c");
  ctx.neededNamespaces.add("r");
  const cx = Math.round(widthPx * 9525);
  const cy = Math.round(heightPx * 9525);
  const wrapMode = normalizeOoxmlWrap(attrs.ooxmlWrap);
  const afterExtentXml =
    `<wp:docPr id="${docPrId}" name="Binder Column Chart" descr="${descrJson}" title="${metaJson}"/>`
    + `<wp:cNvGraphicFramePr/>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">`
    + `<c:chart r:id="${relId}"/>`
    + `</a:graphicData></a:graphic>`;
  return `<w:p><w:r><w:drawing>${wrapDrawingXml(wrapMode, docPrId, cx, cy, afterExtentXml, attrs.layoutOffsetX, attrs.layoutOffsetY, attrs.layoutZOrder)}</w:drawing></w:r></w:p>`;
}

function buildStarVmlPath(spikes: number): string {
  const cx = 10800;
  const cy = 10800;
  const outerR = 10800;
  const innerR = Math.round(outerR * 0.4);
  const pts: string[] = [];
  for (let i = 0; i < spikes * 2; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI * i) / spikes - Math.PI / 2;
    const x = Math.round(cx + r * Math.cos(angle));
    const y = Math.round(cy + r * Math.sin(angle));
    pts.push(`${x},${y}`);
  }
  return `m ${pts[0]} l ${pts.slice(1).join(",")} x e`;
}

function buildRegularPolygonVmlPath(sides: number): string {
  const cx = 10800;
  const cy = 10800;
  const r = 10800;
  const pts: string[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (2 * Math.PI * i) / sides - Math.PI / 2;
    const x = Math.round(cx + r * Math.cos(angle));
    const y = Math.round(cy + r * Math.sin(angle));
    pts.push(`${x},${y}`);
  }
  return `m ${pts[0]} l ${pts.slice(1).join(",")} x e`;
}

/** 为各形状预设生成 21600×21600 坐标系下的标准 VML path，确保 Word/WPS 精准渲染几何轮廓而非退化为矩形。 */
function vmlPathForShapePreset(preset: string): { path: string; isLine?: boolean; startArrow?: boolean; endArrow?: boolean } {
  switch (preset) {
    case "roundRect":
      return {
        path: "m 2400,0 l 19200,0 c 20525,0,21600,1075,21600,2400 l 21600,19200 c 21600,20525,20525,21600,19200,21600 l 2400,21600 c 1075,21600,0,20525,0,19200 l 0,2400 c 0,1075,1075,0,2400,0 x e",
      };
    case "ellipse":
      return {
        path: "m 10800,0 c 16765,0,21600,4835,21600,10800 c 21600,16765,16765,21600,10800,21600 c 4835,21600,0,16765,0,10800 c 0,4835,4835,0,10800,0 x e",
      };
    case "diamond":
    case "flowDecision":
      return { path: "m 10800,0 l 21600,10800,10800,21600,0,10800 x e" };
    case "triangle":
      return { path: "m 10800,0 l 21600,21600,0,21600 x e" };
    case "rightTriangle":
      return { path: "m 0,0 l 21600,21600,0,21600 x e" };
    case "parallelogram":
      return { path: "m 4320,0 l 21600,0,17280,21600,0,21600 x e" };
    case "trapezoid":
      return { path: "m 4320,0 l 17280,0,21600,21600,0,21600 x e" };
    case "pentagon":
      return { path: buildRegularPolygonVmlPath(5) };
    case "hexagon":
      return { path: "m 5400,0 l 16200,0,21600,10800,16200,21600,5400,21600,0,10800 x e" };
    case "star5":
      return { path: buildStarVmlPath(5) };
    case "star6":
      return { path: buildStarVmlPath(6) };
    case "rightBlockArrow":
      return { path: "m 0,5400 l 12960,5400,12960,0,21600,10800,12960,21600,12960,16200,0,16200 x e" };
    case "leftArrow":
      return { path: "m 21600,5400 l 8640,5400,8640,0,0,10800,8640,21600,8640,16200,21600,16200 x e" };
    case "upArrow":
      return { path: "m 5400,21600 l 5400,8640,0,8640,10800,0,21600,8640,16200,8640,16200,21600 x e" };
    case "downArrow":
      return { path: "m 5400,0 l 16200,0,16200,12960,21600,12960,10800,21600,0,12960,5400,12960 x e" };
    case "callout":
      return { path: "m 0,0 l 21600,0,21600,16200,8640,16200,4320,21600,4320,16200,0,16200 x e" };
    case "cloudCallout":
      return {
        path: "m 4800,15600 c 1600,15600,0,13600,0,10800 c 0,8000,2000,6000,4600,6000 c 5600,2400,9000,400,12400,1200 c 15400,1800,17400,4200,17800,6800 c 20200,7200,21600,9200,21600,11400 c 21600,14000,19600,15600,16800,15600 l 9600,15600,5600,21200,6200,15600 x e",
      };
    case "flowTerminator":
      return {
        path: "m 6480,0 l 15120,0 c 18700,0,21600,4835,21600,10800 c 21600,16765,18700,21600,15120,21600 l 6480,21600 c 2900,21600,0,16765,0,10800 c 0,4835,2900,0,6480,0 x e",
      };
    case "flowDocument":
      return { path: "m 0,0 l 21600,0,21600,18000 c 16200,14400,10800,21600,5400,19800 c 2700,19200,1200,18400,0,17600 x e" };
    case "cylinder":
      return {
        path: "m 0,3200 c 0,1430,4835,0,10800,0 c 16765,0,21600,1430,21600,3200 l 21600,18400 c 21600,20170,16765,21600,10800,21600 c 4835,21600,0,20170,0,18400 x e",
      };
    case "line":
    case "dashedLine":
      return { path: "m 0,10800 l 21600,10800 e", isLine: true };
    case "arrow":
      return { path: "m 0,10800 l 21600,10800 e", isLine: true, endArrow: true };
    case "doubleArrow":
      return { path: "m 0,10800 l 21600,10800 e", isLine: true, startArrow: true, endArrow: true };
    default:
      return { path: "m 0,0 l 21600,0,21600,21600,0,21600 x e" };
  }
}

function cssDimensionToVmlPt(raw: string | undefined, fallbackPt: number): string {
  if (!raw) return `${fallbackPt}pt`;
  const trimmed = raw.trim();
  const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(trimmed);
  if (pxMatch) {
    const pt = Math.max(1, Math.round((Number(pxMatch[1]) * 72 / 96) * 10) / 10);
    return `${pt}pt`;
  }
  if (/^\d+(?:\.\d+)?(?:pt|in|cm|mm)$/i.test(trimmed)) {
    return trimmed;
  }
  const numOnly = /^(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (numOnly) {
    const pt = Math.max(1, Math.round((Number(numOnly[1]) * 72 / 96) * 10) / 10);
    return `${pt}pt`;
  }
  return `${fallbackPt}pt`;
}

function buildShapeBlockXml(ctx: PackagePatchContext, node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const widthPt = Math.round(((Number(attrs.width) || 160) * 72) / 96);
  const heightPt = Math.round(((Number(attrs.height) || 90) * 72) / 96);
  const preset = typeof attrs.preset === "string" ? attrs.preset : "rect";
  const vmlGeom = vmlPathForShapePreset(preset);
  const noFill = attrs.fillColor === "none" || Boolean(vmlGeom.isLine);
  const fillAttr = noFill ? 'filled="f"' : `fillcolor="#${parseHex6(attrs.fillColor) ?? "E0F2FE"}"`;
  const rawStrokeW = attrs.strokeWidthPx;
  const noStroke = rawStrokeW !== null && rawStrokeW !== undefined && Number(rawStrokeW) === 0;
  const stroke = `#${parseHex6(attrs.strokeColor) ?? "0369A1"}`;
  const strokePt = Math.max(0.5, Number(rawStrokeW ?? 1) * 0.75);
  const strokeAttr = noStroke ? 'stroked="f"' : `strokecolor="${stroke}" strokeweight="${strokePt}pt"`;
  const dashStyle =
    attrs.strokeDash === "dashed" || preset === "dashedLine"
      ? "dash"
      : attrs.strokeDash === "dotted"
        ? "dot"
        : null;
  const strokeParts: string[] = [];
  if (dashStyle) strokeParts.push(`dashstyle="${dashStyle}"`);
  if (vmlGeom.startArrow) strokeParts.push('startarrow="classic"');
  if (vmlGeom.endArrow) strokeParts.push('endarrow="classic"');
  const strokeEl = strokeParts.length && !noStroke ? `<v:stroke ${strokeParts.join(" ")}/>` : "";
  const rotStyle = typeof attrs.rotation === "number" && Number.isFinite(attrs.rotation) && attrs.rotation !== 0
    ? `;rotation:${attrs.rotation}deg`
    : "";
  const text = typeof attrs.text === "string" ? attrs.text : "";
  const shapeId = `binder_shape_${ctx.nextDocPrId++}`;
  ctx.neededNamespaces.add("v");
  const rPrParts: string[] = [];
  if (attrs.textBold) rPrParts.push("<w:b/>");
  const textColorHex = parseHex6(attrs.textColor);
  if (textColorHex) rPrParts.push(`<w:color w:val="${textColorHex}"/>`);
  const textSizePx = Number(attrs.textSizePx ?? 12);
  if (Number.isFinite(textSizePx) && textSizePx > 0 && textSizePx !== 12) {
    const halfPts = Math.max(12, Math.round(textSizePx * 1.5));
    rPrParts.push(`<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`);
  }
  const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
  const innerPara = text
    ? `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
    : "<w:p/>";
  const outerAlign = attrs.align === "center" || attrs.align === "right" ? `<w:pPr><w:jc w:val="${attrs.align}"/></w:pPr>` : "";
  const { styleSuffix, wrapXml } = buildVmlWrapFragments(
    ctx,
    normalizeOoxmlWrap(attrs.ooxmlWrap),
    attrs.layoutOffsetX,
    attrs.layoutOffsetY,
    attrs.layoutZOrder,
  );
  const textboxXml = vmlGeom.isLine && !text
    ? ""
    : `<v:textbox><w:txbxContent>${innerPara}</w:txbxContent></v:textbox>`;
  return (
    `<w:p>${outerAlign}<w:r><w:pict>`
    + `<v:shape id="${shapeId}" alt="${escapeXml(preset)}" coordsize="21600,21600" path="${vmlGeom.path}" style="width:${widthPt}pt;height:${heightPt}pt${rotStyle}${styleSuffix}" ${fillAttr} ${strokeAttr}>`
    + `${strokeEl}${textboxXml}${wrapXml}`
    + `</v:shape>`
    + `</w:pict></w:r></w:p>`
  );
}

async function buildCalloutBlockXml(ctx: PackagePatchContext, node: JSONContent): Promise<string> {
  const attrs = node.attrs ?? {};
  const borderHex = parseHex6(attrs.borderColor) ?? "2563EB";
  const bgHex = parseHex6(attrs.bgColor) ?? "EFF6FF";
  const rawInner = Array.isArray(node.content) && node.content.length ? node.content : [{ type: "paragraph" }];
  const innerBlocks: JSONContent[] = [];
  for (const child of rawInner) {
    flattenListNodes(child, innerBlocks);
  }
  const pBdr = `<w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="${borderHex}"/><w:left w:val="single" w:sz="18" w:space="8" w:color="${borderHex}"/><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${borderHex}"/><w:right w:val="single" w:sz="4" w:space="4" w:color="${borderHex}"/></w:pBdr>`;
  const shd = `<w:shd w:val="clear" w:color="auto" w:fill="${bgHex}"/>`;
  const ind = `<w:ind w:left="240" w:right="240"/>`;
  const paras: string[] = [];
  for (const child of innerBlocks) {
    const cAttrs = child.attrs ?? {};
    let numPr = "";
    if (cAttrs.__fromListWrapper && !cAttrs.ooxmlNumId) {
      ctx.needNumbering = true;
      const numId = cAttrs.__listKind === "ordered" ? "2" : "1";
      const ilvl = Math.max(0, Math.min(8, Number(cAttrs.__listLevel ?? 0)));
      numPr = `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`;
    }
    const inner = await buildInlineChildrenWithCommentsXml(ctx, child.content ?? []);
    paras.push(`<w:p><w:pPr>${numPr}${pBdr}${shd}${ind}</w:pPr>${inner}</w:p>`);
  }
  return paras.join("");
}

function buildCoverPageBlockXml(node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const rawStyle = typeof attrs.coverStyle === "string" ? attrs.coverStyle : "classic";
  const coverStyle = ["classic", "accent", "academic", "minimal", "darkblock"].includes(rawStyle)
    ? rawStyle
    : "classic";
  const accentHex = parseHex6(attrs.accentColor) ?? "156082";
  const rawAlign = typeof attrs.coverAlign === "string" ? attrs.coverAlign : "auto";
  const coverAlign = ["left", "center", "right"].includes(rawAlign) ? rawAlign : "auto";
  const effectiveJc =
    coverAlign !== "auto"
      ? coverAlign
      : (coverStyle === "accent" || coverStyle === "minimal" || coverStyle === "darkblock" ? "left" : "center");

  const lines = Array.isArray(node.content) ? node.content : [];
  const lastIdx = Math.max(0, lines.length - 1);
  const paras = lines.map((line, idx) => {
    const field = typeof line.attrs?.field === "string" ? line.attrs.field : "";
    const sz = field === "title" ? 56 : field === "subtitle" ? 28 : field === "author" ? 24 : 22;
    const isTitle = field === "title";
    const isSubtitle = field === "subtitle";
    const isDarkBanner = coverStyle === "darkblock" && (isTitle || isSubtitle);

    const pPrParts: string[] = [`<w:jc w:val="${effectiveJc}"/>`];
    if (isTitle) {
      pPrParts.push(`<w:spacing w:before="${coverStyle === "darkblock" ? 360 : 960}" w:after="240"/>`);
    } else if (isSubtitle) {
      pPrParts.push(`<w:spacing w:after="${coverStyle === "darkblock" ? 360 : 480}"/>`);
    } else if (field === "author") {
      pPrParts.push('<w:spacing w:before="800" w:after="120"/>');
    } else if (field === "date") {
      pPrParts.push('<w:spacing w:after="240"/>');
    }

    if (coverStyle === "accent") {
      pPrParts.push(`<w:pBdr><w:left w:val="single" w:sz="48" w:space="12" w:color="${accentHex}"/></w:pBdr>`);
      pPrParts.push('<w:ind w:left="240"/>');
    } else if (coverStyle === "academic") {
      if (idx === 0) {
        pPrParts.push(`<w:pBdr><w:top w:val="double" w:sz="18" w:space="12" w:color="${accentHex}"/></w:pBdr>`);
      } else if (idx === lastIdx) {
        pPrParts.push(`<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="12" w:color="${accentHex}"/></w:pBdr>`);
      }
    } else if (coverStyle === "minimal" && idx === 0) {
      pPrParts.push(`<w:pBdr><w:top w:val="single" w:sz="18" w:space="12" w:color="${accentHex}"/></w:pBdr>`);
    } else if (isDarkBanner) {
      pPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${accentHex}"/>`);
      pPrParts.push('<w:ind w:left="360" w:right="360"/>');
    }

    const defaultColor = isDarkBanner
      ? "FFFFFF"
      : (coverStyle === "classic" && isTitle) || (coverStyle === "accent" && isSubtitle) || (coverStyle === "academic" && field === "author")
        ? accentHex
        : isTitle
          ? "0F172A"
          : isSubtitle
            ? "475569"
            : "334155";
    const defaultBold = isTitle ? "<w:b/>" : "";
    const defaultRpr = `<w:rPr>${defaultBold}<w:color w:val="${defaultColor}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;

    const inlineNodes = Array.isArray(line.content) ? line.content : [];
    const hasCustomMarks = inlineNodes.some((child) => Array.isArray(child.marks) && child.marks.length > 0);
    let runsXml = "";
    if (hasCustomMarks) {
      runsXml = inlineNodes.map((child) => {
        const xml = buildRunXml(child);
        if (!xml) return "";
        if (!xml.includes("<w:rPr>")) return xml.replace("<w:r>", `<w:r>${defaultRpr}`);
        const extras: string[] = [];
        if (defaultBold && !xml.includes("<w:b")) extras.push("<w:b/>");
        if (!xml.includes("<w:color ")) extras.push(`<w:color w:val="${defaultColor}"/>`);
        if (!xml.includes("<w:sz ")) extras.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
        return extras.length ? xml.replace("<w:rPr>", `<w:rPr>${extras.join("")}`) : xml;
      }).join("");
    } else {
      const text = extractPlainTextFromPmNode(line);
      runsXml = text ? `<w:r>${defaultRpr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>` : "";
    }

    return `<w:p><w:pPr>${pPrParts.join("")}</w:pPr>${runsXml}</w:p>`;
  });
  if (node.attrs?.breakAfter !== false) {
    paras.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  }
  const coverTag = `binder:cover:style=${coverStyle};accent=#${accentHex};align=${coverAlign}`;
  return (
    `<w:sdt><w:sdtPr><w:tag w:val="${coverTag}"/><w:docPartObj><w:docPartGallery w:val="Cover Pages"/><w:docPartUnique/></w:docPartObj></w:sdtPr>`
    + `<w:sdtContent>${paras.join("") || "<w:p/>"}</w:sdtContent></w:sdt>`
  );
}

function buildTocBlockXml(node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const title = typeof attrs.tocTitle === "string" && attrs.tocTitle.trim() ? attrs.tocTitle.trim() : "目录";
  const maxLevel = Math.max(1, Math.min(6, Number(attrs.maxLevel ?? 3) || 3));
  const rawStyle = typeof attrs.tocStyle === "string" ? attrs.tocStyle : "classic";
  const tocStyle = rawStyle === "modern" || rawStyle === "compact" ? rawStyle : "classic";
  const showPageNumbers = attrs.showPageNumbers !== false;
  const rawLeader = typeof attrs.leader === "string" ? attrs.leader : "dot";
  const leader = rawLeader === "dash" || rawLeader === "none" ? rawLeader : "dot";
  const breakAfter = Boolean(attrs.breakAfter);
  const ooxmlLeader = leader === "dash" ? "hyphen" : leader === "none" ? "none" : "dot";

  let entries: Array<{ text?: string; level?: number; page?: string | number }> = [];
  if (typeof attrs.entriesJson === "string") {
    try {
      const parsed = JSON.parse(attrs.entriesJson);
      if (Array.isArray(parsed)) entries = parsed;
    } catch {
      // 忽略畸形 JSON
    }
  }
  const titlePara = `<w:p><w:pPr><w:pStyle w:val="TOCHeading"/>${tocStyle === "modern" ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="156082"/></w:pBdr>' : ""}</w:pPr><w:r><w:rPr><w:b/><w:color w:val="0F4761"/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>`;
  const instrFlags = showPageNumbers ? `\\o "1-${maxLevel}" \\h \\z \\u` : `\\o "1-${maxLevel}" \\n \\h \\z \\u`;
  const instr = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC ${instrFlags} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r></w:p>`;
  const entryParas = entries.map((e) => {
    const lvl = Math.max(1, Math.min(9, Number(e.level ?? 1) || 1));
    const label = typeof e.text === "string" ? e.text : "";
    const pageStr = showPageNumbers && e.page !== undefined && e.page !== null && String(e.page).trim() ? String(e.page).trim() : "";
    const indentTwips = lvl > 1 ? (lvl - 1) * 240 : 0;
    const pPrParts: string[] = [`<w:pStyle w:val="TOC${lvl}"/>`];
    if (indentTwips > 0) pPrParts.push(`<w:ind w:left="${indentTwips}"/>`);
    if (showPageNumbers) {
      pPrParts.push(`<w:tabs><w:tab w:val="right" w:leader="${ooxmlLeader}" w:pos="9026"/></w:tabs>`);
    }
    if (tocStyle === "compact") {
      pPrParts.push('<w:spacing w:after="40"/>');
    }
    const runs = pageStr
      ? `<w:r><w:t xml:space="preserve">${escapeXml(label)}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">${escapeXml(pageStr)}</w:t></w:r>`
      : `<w:r><w:t xml:space="preserve">${escapeXml(label)}</w:t></w:r>`;
    return `<w:p><w:pPr>${pPrParts.join("")}</w:pPr>${runs}</w:p>`;
  });
  const endField = `<w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  const pageBreakPara = breakAfter ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : "";
  const tocTag = `binder:toc:style=${tocStyle};pages=${showPageNumbers ? "1" : "0"};leader=${leader};break=${breakAfter ? "1" : "0"}`;
  return (
    `<w:sdt><w:sdtPr><w:tag w:val="${tocTag}"/><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr>`
    + `<w:sdtContent>${titlePara}${instr}${entryParas.join("")}${endField}${pageBreakPara}</w:sdtContent></w:sdt>`
  );
}

type TextBoxDirection = "lrTb" | "tbRl" | "tbRlV" | "btLr";

function normalizeTextBoxDirection(raw: unknown): TextBoxDirection {
  if (raw === "tbRl" || raw === "vertical-rl" || raw === "eaVert") return "tbRl";
  if (raw === "tbRlV" || raw === "vert") return "tbRlV";
  if (raw === "btLr" || raw === "vertical-lr" || raw === "vert270") return "btLr";
  return "lrTb";
}

function extractTextBoxDirectionFromXml(xml: string): TextBoxDirection {
  const wpsBodyPrOpen = /<wps:bodyPr\b([^>]*)>/i.exec(xml)?.[1] ?? "";
  const wpsVert = /\bvert="([^"]+)"/i.exec(wpsBodyPrOpen)?.[1] ?? "";
  if (wpsVert === "eaVert" || wpsVert === "wordArtVert") return "tbRl";
  if (wpsVert === "vert") return "tbRlV";
  if (wpsVert === "vert270" || wpsVert === "mongolianVert") return "btLr";
  const vTextboxOpen = /<v:textbox\b([^>]*)>/i.exec(xml)?.[1] ?? "";
  const vStyle = /\bstyle="([^"]+)"/i.exec(vTextboxOpen)?.[1] ?? "";
  if (vStyle) {
    if (/mso-layout-flow-alt\s*:\s*bottom-to-top/i.test(vStyle)) return "btLr";
    if (/layout-flow\s*:\s*vertical-ideographic/i.test(vStyle)) return "tbRl";
    if (/layout-flow\s*:\s*vertical\b/i.test(vStyle)) return "tbRlV";
  }
  return "lrTb";
}

function vmlTextboxOpenTag(dir: TextBoxDirection): string {
  if (dir === "tbRl") {
    return '<v:textbox style="layout-flow:vertical-ideographic;mso-layout-flow-alt:top-to-bottom">';
  }
  if (dir === "tbRlV") {
    return '<v:textbox style="layout-flow:vertical;mso-layout-flow-alt:top-to-bottom">';
  }
  if (dir === "btLr") {
    return '<v:textbox style="layout-flow:vertical;mso-layout-flow-alt:bottom-to-top">';
  }
  return "<v:textbox>";
}

function patchWpsBodyPrVert(xml: string, dir: TextBoxDirection): string {
  const vertVal =
    dir === "tbRl" ? "eaVert" : dir === "tbRlV" ? "vert" : dir === "btLr" ? "vert270" : null;
  return xml.replace(/<wps:bodyPr\b([^>]*?)(\/?)>/i, (_match, rawAttrs: string, selfClose: string) => {
    const cleaned = rawAttrs.replace(/\s+\bvert="[^"]*"/gi, "");
    const vertAttr = vertVal ? ` vert="${vertVal}"` : "";
    return `<wps:bodyPr${cleaned}${vertAttr}${selfClose}>`;
  });
}

function buildProtectedObjectBlockXml(ctx: PackagePatchContext, node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const paperStyle = typeof attrs.paperStyle === "string" ? attrs.paperStyle : "";
  const textDir = normalizeTextBoxDirection(attrs.textDirection);
  const isVertical = textDir !== "lrTb";
  const widthStr = cssDimensionToVmlPt(/\bwidth:\s*([^;]+)/i.exec(paperStyle)?.[1], isVertical ? 96 : 240);
  const heightStr = cssDimensionToVmlPt(/\b(?:min-)?height:\s*([^;]+)/i.exec(paperStyle)?.[1], isVertical ? 240 : 96);
  const fill = /\bbackground(?:-color)?:\s*(#[0-9a-f]{6})/i.exec(paperStyle)?.[1]?.toUpperCase() ?? "#FFFFFF";
  const strokeOff = /\bborder\s*:\s*none\b/i.test(paperStyle);
  const stroke = /\bborder-color:\s*(#[0-9a-f]{6})/i.exec(paperStyle)?.[1]?.toUpperCase() ?? "#94A3B8";
  const strokeWeight = /\bborder-width:\s*([^;]+)/i.exec(paperStyle)?.[1]?.trim() ?? "0.75pt";
  const lineNodes = Array.isArray(node.content) && node.content.length ? node.content : null;
  const paras = lineNodes
    ? lineNodes.map((line) => {
        const lineText = extractPlainTextFromPmNode(line);
        return lineText
          ? `<w:p><w:r><w:t xml:space="preserve">${escapeXml(lineText)}</w:t></w:r></w:p>`
          : "<w:p/>";
      })
    : [`<w:p><w:r><w:t xml:space="preserve">${escapeXml(extractPlainTextFromPmNode(node))}</w:t></w:r></w:p>`];
  const shapeId = `binder_textbox_${ctx.nextDocPrId++}`;
  ctx.neededNamespaces.add("v");
  const { styleSuffix, wrapXml } = buildVmlWrapFragments(
    ctx,
    normalizeOoxmlWrap(attrs.ooxmlWrap),
    attrs.layoutOffsetX,
    attrs.layoutOffsetY,
    attrs.layoutZOrder,
  );
  const strokeAttrs = strokeOff
    ? ' stroked="f"'
    : ` stroked="t" strokecolor="${stroke}" strokeweight="${escapeXml(strokeWeight)}"`;
  const strokeEl = strokeOff ? "" : `<v:stroke weight="${escapeXml(strokeWeight)}" color="${stroke}"/>`;
  return (
    `<w:p><w:r><w:pict>`
    + `<v:shape id="${shapeId}" style="width:${escapeXml(widthStr)};height:${escapeXml(heightStr)}${styleSuffix}" fillcolor="${fill}"${strokeAttrs}>`
    + `${strokeEl}${vmlTextboxOpenTag(textDir)}<w:txbxContent>${paras.join("")}</w:txbxContent></v:textbox>${wrapXml}`
    + `</v:shape>`
    + `</w:pict></w:r></w:p>`
  );
}

function imageNodeChangedFromOoxml(imgOrig: string, imgNode: JSONContent): boolean {
  const attrs = imgNode.attrs ?? {};
  if (attrs.ooxmlOriginalXml === null) return true;
  const fnPlotSpec = typeof attrs.fnPlotSpec === "string" && attrs.fnPlotSpec.trim() ? attrs.fnPlotSpec.trim() : null;
  const visualKind = attrs.visualKind === "mermaid" || attrs.visualKind === "svg" || attrs.visualKind === "abc" || attrs.visualKind === "chart"
    ? (attrs.visualKind as VisualAssetKind)
    : null;
  const visualSpec = typeof attrs.visualSpec === "string" && attrs.visualSpec.trim() ? attrs.visualSpec : null;
  if (fnPlotSpec) {
    const expectedDescr = escapeXml(encodeFnPlotAlt(typeof attrs.alt === "string" ? attrs.alt : "", fnPlotSpec));
    if (!imgOrig.includes(`descr="${expectedDescr}"`)) return true;
  } else if (visualKind && visualSpec) {
    const expectedDescr = escapeXml(
      encodeVisualAssetAlt(typeof attrs.alt === "string" ? attrs.alt : "", { kind: visualKind, spec: visualSpec }),
    );
    if (!imgOrig.includes(`descr="${expectedDescr}"`)) return true;
  } else if (typeof attrs.alt === "string" && attrs.alt.trim()) {
    const escapedAlt = escapeXml(attrs.alt.trim());
    if (imgOrig.includes("descr=") && !imgOrig.includes(`descr="${escapedAlt}"`)) return true;
  }
  if (attrs.width !== undefined && attrs.width !== null && attrs.width !== "") {
    const targetCx = Math.max(95250, Math.round(parseImagePxDimension(attrs.width, 480) * 9525));
    const origCxMatch = /<wp:extent\b[^>]*\bcx="(\d+)"/.exec(imgOrig);
    if (origCxMatch && Math.abs(Number(origCxMatch[1]) - targetCx) > 9525) return true;
  }
  if (
    Number(attrs.rotation ?? 0) !== 0
    || Boolean(attrs.flipH)
    || Boolean(attrs.flipV)
    || Boolean(normalizeOoxmlWrap(attrs.ooxmlWrap))
    || (attrs.stylePreset && attrs.stylePreset !== "none")
    || Number(attrs.borderWidth ?? 0) > 0
    || Number(attrs.borderRadius ?? 0) > 0
    || (attrs.shadow && attrs.shadow !== "none")
    || Number(attrs.opacity ?? 100) < 100
    || (attrs.filterPreset && attrs.filterPreset !== "none")
    || Number(attrs.brightness ?? 100) !== 100
    || Number(attrs.contrast ?? 100) !== 100
  ) {
    return true;
  }
  const hasCrop = ["cropLeft", "cropTop", "cropRight", "cropBottom"].some((k) => Number(attrs[k] ?? 0) > 0);
  if (hasCrop) {
    const l = Math.max(0, Math.min(45, Number(attrs.cropLeft ?? 0) || 0)) * 1000;
    const t = Math.max(0, Math.min(45, Number(attrs.cropTop ?? 0) || 0)) * 1000;
    const r = Math.max(0, Math.min(45, Number(attrs.cropRight ?? 0) || 0)) * 1000;
    const b = Math.max(0, Math.min(45, Number(attrs.cropBottom ?? 0) || 0)) * 1000;
    if (!imgOrig.includes(`<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"`)) return true;
  }
  return false;
}

export interface PatchDocxStats {
  totalBlocks: number;
  preservedByteIdentical: number;
  patchedBlocks: number;
  insertedBlocks: number;
}

export interface PatchDocxResult {
  bytes: Uint8Array;
  stats: PatchDocxStats;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function extractPlainTextFromOoxml(xml: string): string {
  const parts: string[] = [];
  const re = /<w:(?:t|delText)(\s[^>]*)?>([\s\S]*?)<\/w:(?:t|delText)>|<w:br(?:\s[^>]*)?\/>|<w:tab(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[0].startsWith("<w:br")) parts.push("\n");
    else if (m[0].startsWith("<w:tab")) parts.push("\t");
    else if (m[2] !== undefined) {
      const preserve = Boolean(m[1] && /xml:space="preserve"/.test(m[1]));
      const decoded = m[2]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&");
      parts.push(preserve ? decoded : decoded.replace(/^[ \t]+|[ \t]+$/g, ""));
    }
  }
  return parts.join("");
}

function extractPlainTextFromPmNode(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (!Array.isArray(node.content)) return "";
  return node.content.map(extractPlainTextFromPmNode).join("");
}

function parseHex6(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(cleaned) ? cleaned.toUpperCase() : null;
}

function parsePtToTwips(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim().toLowerCase();
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(pt|px|em)?$/);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = m[2] ?? "px";
  if (unit === "pt") return Math.round(n * 20);
  if (unit === "em") return Math.round(n * 12 * 20);
  return Math.round(n * 15);
}

function parseFontSizeHalfPt(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim().toLowerCase();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(pt|px)?$/);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const pt = m[2] === "px" ? (n * 72) / 96 : n;
  return Math.round(pt * 2);
}

function borderSideXml(tag: string, spec: BorderSideSpec): string {
  if (!spec || !spec.style || spec.style === "none" || spec.style === "nil") {
    return `<w:${tag} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`;
  }
  const sz = Math.max(2, Math.round(spec.szEighths ?? 4));
  const color = parseHex6(spec.color) ?? "334155";
  const raw = spec.style.trim();
  const val =
    raw === "double" || raw === "dashed" || raw === "dotted" || raw === "thick" || raw === "dashSmallGap"
      ? raw
      : "single";
  return `<w:${tag} w:val="${val}" w:sz="${sz}" w:space="0" w:color="${color}"/>`;
}

function mapUnderlineDecorationToOoxml(raw: unknown): string {
  if (typeof raw !== "string") return "single";
  const s = raw.trim().toLowerCase();
  if (s === "wavy" || s === "wave") return "wave";
  if (s === "dash" || s === "dashed") return "dash";
  if (s === "double" || s === "dotted" || s === "thick") return s;
  return "single";
}

function buildRunXml(node: JSONContent): string {
  if (node.type === "hardBreak") {
    return node.attrs?.docxPageBreak ? '<w:r><w:br w:type="page"/></w:r>' : "<w:r><w:br/></w:r>";
  }
  if (node.type === "ruby") {
    const base = String(node.attrs?.base ?? "");
    const reading = String(node.attrs?.reading ?? "");
    if (!base) return "";
    const rprParts: string[] = [];
    for (const mark of Array.isArray(node.marks) ? node.marks : []) {
      if (mark.type === "bold") rprParts.push("<w:b/>");
      else if (mark.type === "italic") rprParts.push("<w:i/>");
      else if (mark.type === "underline") rprParts.push(`<w:u w:val="${mapUnderlineDecorationToOoxml(mark.attrs?.decorationStyle)}"/>`);
      else if (mark.type === "emphasisMark") {
        const emVal = mark.attrs?.style === "circle" ? "circle" : "dot";
        rprParts.push(`<w:em w:val="${emVal}"/>`);
      } else if (mark.type === "textStyle" && mark.attrs) {
        const hex = parseHex6(mark.attrs.color);
        if (hex) rprParts.push(`<w:color w:val="${hex}"/>`);
        const sz = parseFontSizeHalfPt(mark.attrs.fontSize);
        if (sz) rprParts.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
      }
    }
    const baseRpr = rprParts.length ? `<w:rPr>${rprParts.join("")}</w:rPr>` : "";
    return (
      `<w:r><w:ruby>`
      + `<w:rubyPr><w:rubyAlign w:val="distributeSpace"/><w:hps w:val="12"/><w:hpsRaise w:val="20"/><w:hpsBaseText w:val="21"/><w:lid w:val="zh-CN"/></w:rubyPr>`
      + `<w:rt><w:r><w:rPr><w:sz w:val="12"/><w:szCs w:val="12"/></w:rPr><w:t xml:space="preserve">${escapeXml(reading)}</w:t></w:r></w:rt>`
      + `<w:rubyBase><w:r>${baseRpr}<w:t xml:space="preserve">${escapeXml(base)}</w:t></w:r></w:rubyBase>`
      + `</w:ruby></w:r>`
    );
  }
  if (node.type !== "text" || !node.text) return "";

  const rprParts: string[] = [];
  const marks = Array.isArray(node.marks) ? node.marks : [];
  for (const mark of marks) {
    if (mark.type === "bold") rprParts.push("<w:b/>");
    else if (mark.type === "italic") rprParts.push("<w:i/>");
    else if (mark.type === "underline") {
      rprParts.push(`<w:u w:val="${mapUnderlineDecorationToOoxml(mark.attrs?.decorationStyle)}"/>`);
    } else if (mark.type === "strike") rprParts.push("<w:strike/>");
    else if (mark.type === "superscript") rprParts.push('<w:vertAlign w:val="superscript"/>');
    else if (mark.type === "subscript") rprParts.push('<w:vertAlign w:val="subscript"/>');
    else if (mark.type === "code") {
      rprParts.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
    } else if (mark.type === "textStyle" && mark.attrs) {
      const ff = typeof mark.attrs.fontFamily === "string" ? mark.attrs.fontFamily.replace(/^['"]|['"]$/g, "").trim() : "";
      if (ff) {
        const esc = escapeXml(ff);
        rprParts.push(`<w:rFonts w:ascii="${esc}" w:hAnsi="${esc}" w:eastAsia="${esc}" w:cs="${esc}"/>`);
      }
      const hex = parseHex6(mark.attrs.color);
      if (hex) rprParts.push(`<w:color w:val="${hex}"/>`);
      const lsTwips = parsePtToTwips(mark.attrs.letterSpacing);
      if (lsTwips !== null && lsTwips !== 0) {
        rprParts.push(`<w:spacing w:val="${lsTwips}"/>`);
      }
      const sz = parseFontSizeHalfPt(mark.attrs.fontSize);
      if (sz) rprParts.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
    } else if (mark.type === "highlight" && mark.attrs) {
      const hex = parseHex6(mark.attrs.color);
      const isSyntheticCommentHighlight = hex === "FEF3C7" && Boolean(mark.attrs.commentIds);
      if (hex && !isSyntheticCommentHighlight) {
        rprParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`);
      }
    } else if (mark.type === "emphasisMark") {
      const emVal = mark.attrs?.style === "circle" ? "circle" : "dot";
      rprParts.push(`<w:em w:val="${emVal}"/>`);
    }
  }
  const rpr = rprParts.length ? `<w:rPr>${rprParts.join("")}</w:rPr>` : "";
  if (!node.text.includes("\t")) {
    return `<w:r>${rpr}<w:t xml:space="preserve">${escapeXml(node.text)}</w:t></w:r>`;
  }
  const runBody = node.text
    .split("\t")
    .map((segment) => (segment ? `<w:t xml:space="preserve">${escapeXml(segment)}</w:t>` : ""))
    .join("<w:tab/>");
  return `<w:r>${rpr}${runBody}</w:r>`;
}

function serializeTabsXml(rawTabs: unknown): string {
  if (!Array.isArray(rawTabs) || rawTabs.length === 0) return "";
  const items: string[] = [];
  for (const raw of rawTabs) {
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Partial<TabStop>;
    if (t.rel) continue;
    if (typeof t.pos !== "number" || !Number.isFinite(t.pos)) continue;
    const val = typeof t.val === "string" && VALID_TAB_VALS.has(t.val) ? t.val : "left";
    const leaderAttr =
      typeof t.leader === "string" && VALID_TAB_LEADERS.has(t.leader)
        ? ` w:leader="${t.leader}"`
        : "";
    items.push(`<w:tab w:val="${val}"${leaderAttr} w:pos="${Math.max(0, Math.round(t.pos))}"/>`);
  }
  return items.length ? `<w:tabs>${items.join("")}</w:tabs>` : "";
}

function parseEmCharsHundredths(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().toLowerCase().match(/^(-?\d+(?:\.\d+)?)\s*em$/);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  return Number.isFinite(n) && n !== 0 ? Math.round(n * 100) : null;
}

function buildIndXml(attrs: Record<string, unknown>): string {
  const indL = parsePtToTwips(attrs.marginLeft);
  const indR = parsePtToTwips(attrs.marginRight);
  const indF = parsePtToTwips(attrs.textIndent);
  if (indL === null && indR === null && indF === null) return "";
  const l = indL !== null && indL !== 0 ? ` w:left="${Math.max(0, indL)}"` : "";
  const r = indR !== null && indR !== 0 ? ` w:right="${Math.max(0, indR)}"` : "";
  let f = "";
  if (indF !== null && indF !== 0) {
    const emChars = parseEmCharsHundredths(attrs.textIndent);
    if (indF > 0) {
      f = ` w:firstLine="${indF}"${emChars && emChars > 0 ? ` w:firstLineChars="${emChars}"` : ""}`;
    } else {
      f = ` w:hanging="${-indF}"${emChars && emChars < 0 ? ` w:hangingChars="${-emChars}"` : ""}`;
    }
  }
  if (!l && !r && !f) return "";
  return `<w:ind${l}${r}${f}/>`;
}

function insertInPPr(pPrXml: string, tag: string): string {
  // ECMA-376 CT_PPr: <w:rPr> 和 <w:sectPr> 必须位于 <w:pPr> 末尾，新增段落属性须插入其前
  const tailMatch = /<w:(?:rPr|sectPr|pPrChange)\b/.exec(pPrXml);
  if (tailMatch && tailMatch.index !== undefined) {
    return `${pPrXml.slice(0, tailMatch.index)}${tag}${pPrXml.slice(tailMatch.index)}`;
  }
  return pPrXml.replace(/<\/w:pPr>$/, `${tag}</w:pPr>`);
}

function buildSpacingXml(attrs: Record<string, unknown>): string {
  const spBefore = parsePtToTwips(attrs.marginTop);
  const spAfter = parsePtToTwips(attrs.marginBottom);
  let lineAttr = "";
  if (typeof attrs.lineHeight === "string" && attrs.lineHeight.trim()) {
    const lh = attrs.lineHeight.trim();
    if (lh.endsWith("pt")) {
      const tw = parsePtToTwips(lh);
      if (tw && tw > 0) lineAttr = ` w:line="${tw}" w:lineRule="exact"`;
    } else {
      const mult = Number.parseFloat(lh);
      if (Number.isFinite(mult) && mult > 0) lineAttr = ` w:line="${Math.round(mult * 240)}" w:lineRule="auto"`;
    }
  }
  if (spBefore === null && spAfter === null && !lineAttr) return "";
  const b = spBefore !== null ? ` w:before="${Math.max(0, spBefore)}"` : "";
  const a = spAfter !== null ? ` w:after="${Math.max(0, spAfter)}"` : "";
  return `<w:spacing${b}${a}${lineAttr}/>`;
}

function buildParagraphPPr(node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const tabsXml = serializeTabsXml(attrs.ooxmlTabs);
  const nextIndXml = buildIndXml(attrs);
  const nextSpacingXml = buildSpacingXml(attrs);
  if (typeof attrs.ooxmlRawPPr === "string" && attrs.ooxmlRawPPr.startsWith("<w:pPr") && !tabsXml) {
    // 保留原 <w:pPr> 中未知 OOXML 子节点（如 w:sectPr/w:pBdr/w:rPr），同时同步样式/间距/对齐/底纹/缩进/分页控制的增删改
    let patched = attrs.ooxmlRawPPr;
    if (typeof attrs.ooxmlStyleId === "string" && attrs.ooxmlStyleId) {
      const origStyle = /<w:pStyle\b[^>]*\bw:val="([^"]+)"/.exec(patched)?.[1] ?? "";
      if (origStyle !== attrs.ooxmlStyleId) {
        patched = patched.replace(/<w:pStyle\b[^>]*\/?>/g, "");
        patched = patched.replace(/<w:pPr\b([^>]*)>/, `<w:pPr$1><w:pStyle w:val="${escapeXml(attrs.ooxmlStyleId)}"/>`);
      }
    }
    const pmAlign = typeof attrs.textAlign === "string" && attrs.textAlign ? attrs.textAlign : "left";
    const origJc = /<w:jc\b[^>]*\bw:val="([^"]+)"/.exec(patched)?.[1];
    const origAlign = origJc === "both" ? "justify" : (origJc === "center" || origJc === "right" ? origJc : "left");
    if (pmAlign !== origAlign) {
      patched = patched.replace(/<w:jc\b[^>]*\/?>/g, "");
      if (pmAlign !== "left") {
        const jc = pmAlign === "justify" ? "both" : pmAlign;
        patched = insertInPPr(patched, `<w:jc w:val="${escapeXml(jc)}"/>`);
      }
    }
    const bg = parseHex6(attrs.backgroundColor);
    const origShd = /<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/.exec(patched)?.[1]?.toUpperCase() ?? null;
    if ((bg && origShd !== bg) || (!bg && origShd && origShd !== "FFFFFF")) {
      patched = patched.replace(/<w:shd\b[^>]*\/?>/g, "");
      if (bg) {
        patched = insertInPPr(patched, `<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);
      }
    }
    const origSpacingMatch = /<w:spacing\b[^>]*\/?>/.exec(patched)?.[0] ?? "";
    if (nextSpacingXml && nextSpacingXml !== origSpacingMatch) {
      patched = origSpacingMatch
        ? patched.replace(/<w:spacing\b[^>]*\/?>/, nextSpacingXml)
        : insertInPPr(patched, nextSpacingXml);
    }
    const origIndMatch = /<w:ind\b[^>]*\/?>/.exec(patched)?.[0] ?? "";
    if (nextIndXml !== origIndMatch) {
      const hasAnyIndentAttr =
        attrs.marginLeft !== undefined || attrs.marginRight !== undefined || attrs.textIndent !== undefined;
      if (nextIndXml) {
        patched = origIndMatch
          ? patched.replace(/<w:ind\b[^>]*\/?>/, nextIndXml)
          : insertInPPr(patched, nextIndXml);
      } else if (hasAnyIndentAttr && origIndMatch) {
        patched = patched.replace(/<w:ind\b[^>]*\/?>/g, "");
      }
    }
    if (attrs.keepNext === true && !patched.includes("<w:keepNext")) {
      patched = insertInPPr(patched, "<w:keepNext/>");
    } else if (attrs.keepNext === false && patched.includes("<w:keepNext")) {
      patched = patched.replace(/<w:keepNext\b[^>]*\/?>/g, "");
    }
    if (attrs.keepLines === true && !patched.includes("<w:keepLines")) {
      patched = insertInPPr(patched, "<w:keepLines/>");
    } else if (attrs.keepLines === false && patched.includes("<w:keepLines")) {
      patched = patched.replace(/<w:keepLines\b[^>]*\/?>/g, "");
    }
    if (attrs.pageBreakBefore === "before" && !patched.includes("<w:pageBreakBefore")) {
      patched = insertInPPr(patched, "<w:pageBreakBefore/>");
    } else if (attrs.pageBreakBefore !== "before" && attrs.pageBreakBefore !== undefined && patched.includes("<w:pageBreakBefore")) {
      patched = patched.replace(/<w:pageBreakBefore\b[^>]*\/?>/g, "");
    }
    return patched === "<w:pPr></w:pPr>" ? "" : patched;
  }
  const parts: string[] = [];
  if (typeof attrs.ooxmlStyleId === "string" && attrs.ooxmlStyleId) {
    parts.push(`<w:pStyle w:val="${escapeXml(attrs.ooxmlStyleId)}"/>`);
  } else if (node.type === "heading") {
    const lvl = Math.max(1, Math.min(6, Number(attrs.level ?? 1)));
    parts.push(`<w:pStyle w:val="Heading${lvl}"/>`);
  }
  if (attrs.ooxmlNumId) {
    const ilvl = Number.isFinite(Number(attrs.ooxmlIlvl)) ? Number(attrs.ooxmlIlvl) : 0;
    parts.push(`<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${escapeXml(String(attrs.ooxmlNumId))}"/></w:numPr>`);
  }
  if (attrs.keepNext === true) parts.push("<w:keepNext/>");
  if (attrs.keepLines === true) parts.push("<w:keepLines/>");
  if (attrs.pageBreakBefore === "before") parts.push("<w:pageBreakBefore/>");

  const bg = parseHex6(attrs.backgroundColor);
  if (bg) parts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);
  if (tabsXml) parts.push(tabsXml);

  if (nextSpacingXml) {
    parts.push(nextSpacingXml);
  }

  if (nextIndXml) {
    parts.push(nextIndXml);
  }

  if (typeof attrs.textAlign === "string" && attrs.textAlign !== "left") {
    const jc = attrs.textAlign === "justify" ? "both" : attrs.textAlign;
    parts.push(`<w:jc w:val="${escapeXml(jc)}"/>`);
  }

  return parts.length ? `<w:pPr>${parts.join("")}</w:pPr>` : "";
}

function buildParagraphXml(node: JSONContent): string {
  const ppr = buildParagraphPPr(node);
  const runs = Array.isArray(node.content) ? node.content.map(buildRunXml).join("") : "";
  return `<w:p>${ppr}${runs}</w:p>`;
}

function buildTableBordersXml(node: JSONContent): string {
  const attrs = node.attrs ?? {};
  if (attrs.ooxmlBorders && typeof attrs.ooxmlBorders === "object") {
    const tb = attrs.ooxmlBorders as TableBorders;
    return `<w:tblBorders>${borderSideXml("top", tb.top)}${borderSideXml("left", tb.left)}${borderSideXml("bottom", tb.bottom)}${borderSideXml("right", tb.right)}${borderSideXml("insideH", tb.insideH)}${borderSideXml("insideV", tb.insideV)}</w:tblBorders>`;
  }
  if (attrs.borderStyle === "horizontal") {
    return '<w:tblBorders><w:top w:val="single" w:sz="12" w:space="0" w:color="334155"/><w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="12" w:space="0" w:color="334155"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders>';
  }
  if (attrs.borderStyle === "none") {
    return '<w:tblBorders><w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders>';
  }
  return '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/></w:tblBorders>';
}

async function serializeCellContentAsync(ctx: PackagePatchContext, cell: JSONContent): Promise<string> {
  const rawChildren = Array.isArray(cell.content) ? cell.content : [];
  if (!rawChildren.length) return "<w:p/>";
  const flat: JSONContent[] = [];
  for (const child of rawChildren) {
    flattenListNodes(child, flat);
  }
  const parts: string[] = [];
  for (const child of flat) {
    if (child.type === "table") {
      parts.push(await buildTableXmlAsync(ctx, child));
    } else if (child.type === "callout") {
      parts.push(await buildCalloutBlockXml(ctx, child));
    } else if (child.type === "blockquote") {
      for (const bqChild of child.content ?? []) {
        const inner = await buildInlineChildrenWithCommentsXml(ctx, bqChild.content ?? []);
        parts.push(`<w:p><w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="94A3B8"/></w:pBdr><w:ind w:left="360"/></w:pPr>${inner}</w:p>`);
      }
    } else {
      parts.push(await buildParagraphXmlAsync(ctx, child));
    }
  }
  // ECMA-376 CT_Tc 规定单元格末尾最后一个子元素必须是 <w:p>
  if (!parts.length || !parts[parts.length - 1].trimEnd().endsWith("</w:p>") && !parts[parts.length - 1].trimEnd().endsWith("<w:p/>")) {
    parts.push("<w:p/>");
  }
  return parts.join("");
}

function buildCellMarginsXml(tag: "w:tblCellMar" | "w:tcMar", raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const m = raw as { top?: unknown; left?: unknown; bottom?: unknown; right?: unknown };
  const parts: string[] = [];
  if (typeof m.top === "number" && Number.isFinite(m.top) && m.top >= 0) {
    parts.push(`<w:top w:w="${Math.round(m.top)}" w:type="dxa"/>`);
  }
  if (typeof m.left === "number" && Number.isFinite(m.left) && m.left >= 0) {
    parts.push(`<w:left w:w="${Math.round(m.left)}" w:type="dxa"/>`);
  }
  if (typeof m.bottom === "number" && Number.isFinite(m.bottom) && m.bottom >= 0) {
    parts.push(`<w:bottom w:w="${Math.round(m.bottom)}" w:type="dxa"/>`);
  }
  if (typeof m.right === "number" && Number.isFinite(m.right) && m.right >= 0) {
    parts.push(`<w:right w:w="${Math.round(m.right)}" w:type="dxa"/>`);
  }
  return parts.length ? `<${tag}>${parts.join("")}</${tag}>` : "";
}

async function buildTableXmlAsync(ctx: PackagePatchContext, node: JSONContent): Promise<string> {
  const rows = Array.isArray(node.content) ? node.content : [];
  const tblAttrs = node.attrs ?? {};
  const tblPrParts: string[] = [];
  if (typeof tblAttrs.ooxmlTblStyleId === "string" && tblAttrs.ooxmlTblStyleId) {
    tblPrParts.push(`<w:tblStyle w:val="${escapeXml(tblAttrs.ooxmlTblStyleId)}"/>`);
  }
  if (tblAttrs.ooxmlBidiVisual === true) {
    tblPrParts.push("<w:bidiVisual/>");
  }
  if (typeof tblAttrs.ooxmlWidthPct === "number" && Number.isFinite(tblAttrs.ooxmlWidthPct) && tblAttrs.ooxmlWidthPct > 0) {
    tblPrParts.push(`<w:tblW w:w="${Math.round(tblAttrs.ooxmlWidthPct * 50)}" w:type="pct"/>`);
  } else {
    tblPrParts.push('<w:tblW w:w="0" w:type="auto"/>');
  }
  if (tblAttrs.ooxmlAlign === "center" || tblAttrs.ooxmlAlign === "right" || tblAttrs.ooxmlAlign === "left") {
    tblPrParts.push(`<w:jc w:val="${tblAttrs.ooxmlAlign}"/>`);
  }
  if (typeof tblAttrs.ooxmlCellSpacing === "number" && Number.isFinite(tblAttrs.ooxmlCellSpacing) && tblAttrs.ooxmlCellSpacing > 0) {
    tblPrParts.push(`<w:tblCellSpacing w:w="${Math.round(tblAttrs.ooxmlCellSpacing)}" w:type="dxa"/>`);
  }
  tblPrParts.push(buildTableBordersXml(node));
  const tblMarXml = buildCellMarginsXml("w:tblCellMar", tblAttrs.ooxmlCellMar);
  if (tblMarXml) tblPrParts.push(tblMarXml);
  const tblPr = `<w:tblPr>${tblPrParts.join("")}</w:tblPr>`;

  const origColTwips: number[] = Array.isArray(node.attrs?.ooxmlColWidthsTwips)
    ? (node.attrs.ooxmlColWidthsTwips as number[])
    : [];

  // Pre-pass: reconstruct logical column count and per-column twips from PM colwidth + rowspan occupancy
  const measuredColTwips: number[] = [];
  const preOccupied: number[] = [];
  let gridColCount = 0;
  for (const row of rows) {
    const cells = Array.isArray(row.content) ? row.content : [];
    let col = 0;
    const advanceOccupied = () => {
      while ((preOccupied[col] ?? 0) > 0) {
        preOccupied[col] -= 1;
        col += 1;
      }
    };
    for (const cell of cells) {
      advanceOccupied();
      const ca = cell.attrs ?? {};
      const colspan = Math.max(1, Number(ca.colspan ?? 1));
      const rowspan = Math.max(1, Number(ca.rowspan ?? 1));
      if (Array.isArray(ca.colwidth)) {
        for (let k = 0; k < colspan; k += 1) {
          const wPx = ca.colwidth[k];
          if (typeof wPx === "number" && wPx > 0 && !measuredColTwips[col + k]) {
            measuredColTwips[col + k] = Math.round(wPx * 15);
          }
        }
      }
      if (rowspan > 1) {
        for (let k = 0; k < colspan; k += 1) {
          preOccupied[col + k] = rowspan - 1;
        }
      }
      col += colspan;
    }
    while (col < preOccupied.length && (preOccupied[col] ?? 0) > 0) {
      preOccupied[col] -= 1;
      col += 1;
    }
    gridColCount = Math.max(gridColCount, col);
  }

  const effectiveColTwips: number[] = [];
  const finalColCount = Math.max(gridColCount, origColTwips.length);
  for (let i = 0; i < finalColCount; i += 1) {
    const w = measuredColTwips[i] || origColTwips[i];
    if (w && w > 0) effectiveColTwips.push(w);
  }
  const gridCols = effectiveColTwips.length
    ? `<w:tblGrid>${effectiveColTwips.map((w) => `<w:gridCol w:w="${Math.max(360, Math.round(w))}"/>`).join("")}</w:tblGrid>`
    : "";

  type ActiveVMerge = {
    remaining: number;
    colspan: number;
    widthTwips: number;
    bg: string | null;
    borders?: CellBorders;
  };
  const activeMerges: Array<ActiveVMerge | "covered" | null> = [];

  const buildCellBordersXml = (cb: CellBorders): string => {
    const bParts: string[] = [];
    if (cb.top) bParts.push(borderSideXml("top", cb.top));
    if (cb.left) bParts.push(borderSideXml("left", cb.left));
    if (cb.bottom) bParts.push(borderSideXml("bottom", cb.bottom));
    if (cb.right) bParts.push(borderSideXml("right", cb.right));
    return bParts.length ? `<w:tcBorders>${bParts.join("")}</w:tcBorders>` : "";
  };

  const emitContinueCell = (col: number): { xml: string; span: number } => {
    const entry = activeMerges[col] as ActiveVMerge;
    const tcPrParts: string[] = [];
    if (entry.widthTwips > 0) {
      tcPrParts.push(`<w:tcW w:w="${entry.widthTwips}" w:type="dxa"/>`);
    }
    if (entry.colspan > 1) {
      tcPrParts.push(`<w:gridSpan w:val="${entry.colspan}"/>`);
    }
    tcPrParts.push("<w:vMerge/>");
    if (entry.borders) {
      const bXml = buildCellBordersXml(entry.borders);
      if (bXml) tcPrParts.push(bXml);
    }
    if (entry.bg) {
      tcPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${entry.bg}"/>`);
    }
    entry.remaining -= 1;
    if (entry.remaining <= 0) {
      for (let k = 0; k < entry.colspan; k += 1) activeMerges[col + k] = null;
    }
    return {
      xml: `<w:tc><w:tcPr>${tcPrParts.join("")}</w:tcPr><w:p/></w:tc>`,
      span: entry.colspan,
    };
  };

  const rowXmlParts: string[] = [];
  for (const row of rows) {
    const cells = Array.isArray(row.content) ? row.content : [];
    const cellXmlParts: string[] = [];
    let col = 0;

    const flushActiveMergesAtCol = () => {
      while (col < activeMerges.length && activeMerges[col] && activeMerges[col] !== "covered") {
        const cont = emitContinueCell(col);
        cellXmlParts.push(cont.xml);
        col += cont.span;
      }
    };

    for (const cell of cells) {
      flushActiveMergesAtCol();
      const ca = cell.attrs ?? {};
      const colspan = Math.max(1, Number(ca.colspan ?? 1));
      const rowspan = Math.max(1, Number(ca.rowspan ?? 1));
      const tcPrParts: string[] = [];

      // Sum colwidth across all spanned columns (not just colwidth[0])
      let widthTwips = 0;
      if (Array.isArray(ca.colwidth)) {
        for (let k = 0; k < colspan; k += 1) {
          const wPx = ca.colwidth[k];
          if (typeof wPx === "number" && wPx > 0) {
            widthTwips += Math.round(wPx * 15);
          } else if (effectiveColTwips[col + k]) {
            widthTwips += Math.round(effectiveColTwips[col + k]);
          }
        }
      } else if (effectiveColTwips.length) {
        for (let k = 0; k < colspan; k += 1) {
          if (effectiveColTwips[col + k]) widthTwips += Math.round(effectiveColTwips[col + k]);
        }
      }
      if (widthTwips > 0) {
        tcPrParts.push(`<w:tcW w:w="${widthTwips}" w:type="dxa"/>`);
      }
      if (colspan > 1) {
        tcPrParts.push(`<w:gridSpan w:val="${colspan}"/>`);
      }
      if (rowspan > 1) {
        tcPrParts.push('<w:vMerge w:val="restart"/>');
      }
      const borders = ca.ooxmlBorders && typeof ca.ooxmlBorders === "object"
        ? (ca.ooxmlBorders as CellBorders)
        : undefined;
      if (borders) {
        const bXml = buildCellBordersXml(borders);
        if (bXml) tcPrParts.push(bXml);
      }
      const bg = parseHex6(ca.backgroundColor);
      if (bg) tcPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);
      const tcMarXml = buildCellMarginsXml("w:tcMar", ca.ooxmlCellMar);
      if (tcMarXml) tcPrParts.push(tcMarXml);
      if (ca.ooxmlTextDirection === "tbRl" || ca.ooxmlTextDirection === "btLr") {
        tcPrParts.push(`<w:textDirection w:val="${ca.ooxmlTextDirection}"/>`);
      }
      if (ca.ooxmlVAlign === "top" || ca.ooxmlVAlign === "center" || ca.ooxmlVAlign === "bottom") {
        tcPrParts.push(`<w:vAlign w:val="${ca.ooxmlVAlign}"/>`);
      }
      const tcPr = tcPrParts.length ? `<w:tcPr>${tcPrParts.join("")}</w:tcPr>` : "";
      const paras = await serializeCellContentAsync(ctx, cell);
      cellXmlParts.push(`<w:tc>${tcPr}${paras}</w:tc>`);

      if (rowspan > 1) {
        activeMerges[col] = { remaining: rowspan - 1, colspan, widthTwips, bg, borders };
        for (let k = 1; k < colspan; k += 1) activeMerges[col + k] = "covered";
      }
      col += colspan;
    }

    // Flush any trailing vertical merge continuation cells at the right edge of the row
    flushActiveMergesAtCol();

    const trPr = row.attrs?.repeatHeader === true ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
    rowXmlParts.push(`<w:tr>${trPr}${cellXmlParts.join("")}</w:tr>`);
  }

  return `<w:tbl>${tblPr}${gridCols}${rowXmlParts.join("")}</w:tbl>`;
}

function flattenListNodes(
  node: JSONContent,
  out: JSONContent[],
  listKind?: "bullet" | "ordered" | "task",
  listLevel = 0,
): void {
  if (node.type === "bulletList" || node.type === "orderedList" || node.type === "taskList") {
    const kind = node.type === "orderedList" ? "ordered" : node.type === "taskList" ? "task" : "bullet";
    const nextLevel = listKind ? listLevel + 1 : 0;
    for (const item of node.content ?? []) {
      flattenListNodes(item, out, kind, nextLevel);
    }
    return;
  }
  if (node.type === "taskItem") {
    const checked = Boolean(node.attrs?.checked);
    const prefix = checked ? "☑ " : "☐ ";
    let prefixed = false;
    for (const child of node.content ?? []) {
      if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
        flattenListNodes(child, out, listKind ?? "task", listLevel);
      } else {
        const existingContent = Array.isArray(child.content) ? child.content : [];
        const firstText = existingContent[0]?.type === "text" ? (existingContent[0].text ?? "") : "";
        const alreadyPrefixed = firstText.startsWith("☑") || firstText.startsWith("☐");
        const nextContent = !prefixed && !alreadyPrefixed
          ? (
              existingContent[0]?.type === "text" && (!existingContent[0].marks || existingContent[0].marks.length === 0)
                ? [{ ...existingContent[0], text: `${prefix}${firstText}` }, ...existingContent.slice(1)]
                : [{ type: "text", text: prefix }, ...existingContent]
            )
          : existingContent;
        prefixed = true;
        const cAttrs = child.attrs ?? {};
        const indentPt = cAttrs.marginLeft ? cAttrs.marginLeft : `${(listLevel + 1) * 18}pt`;
        out.push({
          ...child,
          attrs: {
            ...cAttrs,
            marginLeft: indentPt,
            ooxmlOriginalXml: null,
            ooxmlRawPPr: null,
          },
          content: nextContent,
        });
      }
    }
    return;
  }
  if (node.type === "listItem") {
    for (const child of node.content ?? []) {
      if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
        flattenListNodes(child, out, listKind, listLevel);
      } else {
        out.push({
          ...child,
          attrs: {
            ...(child.attrs ?? {}),
            __fromListWrapper: true,
            __listKind: listKind === "ordered" ? "ordered" : "bullet",
            __listLevel: listLevel,
          },
        });
      }
    }
    return;
  }
  out.push(node);
}

function countOoxmlInlineImages(xml: string): number {
  const drawingImages = xml.match(/<a:blip\b/g)?.length ?? 0;
  const vmlImages = xml.match(/<v:imagedata\b/g)?.length ?? 0;
  return drawingImages + vmlImages;
}

function extractOmmlLatexList(xml: string): string[] {
  const frags = xml.match(/<m:oMath\b[\s\S]*?<\/m:oMath>/g) ?? [];
  return frags.map((f) => (ommlToLatex(f) ?? "").trim());
}

function extractNoteRefKeysFromOoxml(xml: string): string[] {
  const out: string[] = [];
  const re = /<w:(footnote|endnote)Reference\b[^>]*\bw:id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(`${m[1]}:${m[2]}`);
  }
  return out;
}

function extractOoxmlHyperlinkTargets(xml: string, relsXml?: string): string[] {
  const out: string[] = [];
  const re = /<w:hyperlink\b([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1] ?? "";
    const anchor = /\bw:anchor="([^"]+)"/.exec(attrs)?.[1];
    if (anchor) {
      out.push(`#${anchor}`);
      continue;
    }
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1];
    if (rid && relsXml) {
      const escRid = rid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const target =
        new RegExp(`<Relationship\\b[^>]*\\bId=["']${escRid}["'][^>]*\\bTarget=["']([^"']+)["']`).exec(relsXml)?.[1]
        ?? new RegExp(`<Relationship\\b[^>]*\\bTarget=["']([^"']+)["'][^>]*\\bId=["']${escRid}["']`).exec(relsXml)?.[1];
      if (target) {
        out.push(target.replace(/&amp;/g, "&"));
        continue;
      }
    }
    out.push(rid ?? "");
  }
  return out;
}

function paragraphHasDynamicInlineOrNewList(
  node: JSONContent,
  origXml: string | null,
  relsXml?: string,
): boolean {
  const children = Array.isArray(node.content) ? node.content : [];
  let pmImageCount = 0;
  const pmLinkHrefs: string[] = [];
  const pmMathLatexes: string[] = [];
  const pmNoteRefs: string[] = [];
  let lastLinkHref: string | null = null;
  for (const child of children) {
    if (child.type === "math") {
      pmMathLatexes.push(String(child.attrs?.latex ?? "").trim());
      lastLinkHref = null;
      continue;
    }
    if (child.type === "noteRef") {
      const kind = child.attrs?.kind === "endnote" ? "endnote" : "footnote";
      pmNoteRefs.push(`${kind}:${String(child.attrs?.id ?? "")}`);
      lastLinkHref = null;
      continue;
    }
    if (child.type === "image") {
      pmImageCount += 1;
      lastLinkHref = null;
      const imgOrig = child.attrs?.ooxmlOriginalXml;
      if (typeof imgOrig !== "string" || imageNodeChangedFromOoxml(imgOrig, child)) return true;
      continue;
    }
    let childLinkHref: string | null = null;
    if (Array.isArray(child.marks)) {
      for (const m of child.marks) {
        if (m.type === "link" && typeof m.attrs?.href === "string" && m.attrs.href.trim()) {
          childLinkHref = m.attrs.href.trim();
          break;
        }
      }
    }
    if (childLinkHref) {
      if (childLinkHref !== lastLinkHref) {
        pmLinkHrefs.push(childLinkHref);
        lastLinkHref = childLinkHref;
      }
    } else {
      lastLinkHref = null;
    }
  }
  const pmHasLink = pmLinkHrefs.length > 0;
  if (origXml) {
    // 反向（删除）与数量/目标变更校验：origXml 曾含行内图片/公式/脚注/超链接，但 PM 已增删改时，严禁字节级复用旧 origXml
    const origImageCount = countOoxmlInlineImages(origXml);
    if (origImageCount !== pmImageCount) return true;
    const origMathLatexes = extractOmmlLatexList(origXml);
    if (origMathLatexes.length !== pmMathLatexes.length) return true;
    for (let i = 0; i < pmMathLatexes.length; i += 1) {
      if (pmMathLatexes[i] !== origMathLatexes[i]) return true;
    }
    const origNoteRefs = extractNoteRefKeysFromOoxml(origXml);
    if (origNoteRefs.length !== pmNoteRefs.length) return true;
    for (let i = 0; i < pmNoteRefs.length; i += 1) {
      if (pmNoteRefs[i] !== origNoteRefs[i]) return true;
    }
    const origHasFieldLink = /\bHYPERLINK\b/i.test(origXml);
    const origTargets = extractOoxmlHyperlinkTargets(origXml, relsXml);
    const origHasLink = origTargets.length > 0 || origHasFieldLink;
    if (pmHasLink && !origHasLink) return true;
    if (origHasLink && !pmHasLink) return true;
    if (pmHasLink && origTargets.length > 0 && !origHasFieldLink) {
      const origUnique = new Set(origTargets);
      for (const href of pmLinkHrefs) {
        if (!origUnique.has(href)) return true;
      }
      if (new Set(pmLinkHrefs).size !== origUnique.size) return true;
    }
  } else if (pmMathLatexes.length > 0 || pmNoteRefs.length > 0 || pmHasLink) {
    return true;
  }
  if (node.attrs?.__fromListWrapper && !node.attrs?.ooxmlNumId && (!origXml || !origXml.includes("<w:numPr"))) {
    return true;
  }
  return false;
}

const SYNTHETIC_REV_TEXT_COLORS = new Set(["15803D", "B91C1C"]);
const SYNTHETIC_REV_HIGHLIGHTS = new Set(["DCFCE7", "FEE2E2", "FEF3C7"]);

const RUN_BOLD_RE = /<w:b(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/;
const RUN_ITALIC_RE = /<w:i(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/;
const RUN_UNDERLINE_RE = /<w:u\b(?![^>]*w:val="none")/;
const RUN_STRIKE_RE = /<w:strike(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/;

function paragraphFormattingDiffers(
  origXml: string,
  node: JSONContent,
  commentIdMap?: ReadonlyMap<string, string>,
): boolean {
  const attrs = node.attrs ?? {};
  const origHasRevOrComment = /<w:(?:ins|del|commentRangeStart)\b/.test(origXml);
  const origPPrXml = /<w:pPr\b[\s\S]*?<\/w:pPr>/.exec(origXml)?.[0] ?? "";
  // F-B01: 剥离 <w:pPr> 后仅在正文 run 区域检查 <w:b>/<w:i>/<w:u>，防止 <w:ind>/<w:pBdr> 误匹配
  const runsXml = origXml.replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/g, "");
  const runsHasCharStyle = runsXml.includes("<w:rStyle");

  // F-25: 若正文挂接了新建/变更的批注锚点（highlight.commentIds），强制重建段落以输出 <w:commentRangeStart>/<w:commentRangeEnd>/<w:commentReference>
  const pmCommentIds = new Set<string>();
  for (const child of node.content ?? []) {
    for (const cid of extractRunCommentIds(child, commentIdMap)) {
      pmCommentIds.add(cid);
    }
  }
  const origCommentIds = new Set<string>();
  for (const m of origXml.matchAll(/<w:commentRangeStart\b[^>]*\bw:id="([^"]+)"/g)) {
    if (m[1]) origCommentIds.add(m[1]);
  }
  if (pmCommentIds.size !== origCommentIds.size) return true;
  for (const cid of pmCommentIds) {
    if (!origCommentIds.has(cid)) return true;
  }

  // 段落级属性正向与反向校验（keepNext / keepLines / pageBreakBefore / pStyle / align / shading / spacing / ind）
  const origHasKeepNext = /<w:keepNext(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(origPPrXml);
  const origHasKeepLines = /<w:keepLines(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(origPPrXml);
  const origHasPageBreak = /<w:pageBreakBefore(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(origPPrXml);
  if (attrs.keepNext === true && !origHasKeepNext) return true;
  if (attrs.keepNext === false && origHasKeepNext) return true;
  if (attrs.keepLines === true && !origHasKeepLines) return true;
  if (attrs.keepLines === false && origHasKeepLines) return true;
  if (attrs.pageBreakBefore === "before" && !origHasPageBreak) return true;
  if (attrs.pageBreakBefore !== "before" && attrs.pageBreakBefore !== undefined && origHasPageBreak) return true;

  if (typeof attrs.ooxmlStyleId === "string" && attrs.ooxmlStyleId) {
    const origStyle = /<w:pStyle\b[^>]*\bw:val="([^"]+)"/.exec(origPPrXml)?.[1] ?? "";
    if (origStyle && origStyle !== attrs.ooxmlStyleId) return true;
    if (!origStyle && attrs.ooxmlStyleId !== "Normal") return true;
  }

  const pmAlign = typeof attrs.textAlign === "string" && attrs.textAlign ? attrs.textAlign : "left";
  const origJc = /<w:jc\b[^>]*\bw:val="([^"]+)"/.exec(origPPrXml)?.[1];
  const origAlign = origJc === "both" ? "justify" : (origJc === "center" || origJc === "right" ? origJc : "left");
  if (pmAlign !== origAlign) return true;

  const bg = parseHex6(attrs.backgroundColor);
  const origParaShd = /<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/.exec(origPPrXml)?.[1]?.toUpperCase() ?? null;
  if (bg && origParaShd !== bg) return true;
  if (!bg && origParaShd && origParaShd !== "FFFFFF") return true;

  const origSpacingTag = /<w:spacing\b[^>]*\/?>/.exec(origPPrXml)?.[0] ?? "";
  if (origSpacingTag) {
    const origBefore = /\bw:before="(\d+)"/.exec(origSpacingTag)?.[1];
    const pmBefore = parsePtToTwips(attrs.marginTop);
    if (origBefore && pmBefore !== null && Math.abs(Number(origBefore) - pmBefore) > 25) return true;
    const origAfter = /\bw:after="(\d+)"/.exec(origSpacingTag)?.[1];
    const pmAfter = parsePtToTwips(attrs.marginBottom);
    if (origAfter && pmAfter !== null && Math.abs(Number(origAfter) - pmAfter) > 25) return true;
    const origLine = /\bw:line="(\d+)"/.exec(origSpacingTag)?.[1];
    if (origLine && typeof attrs.lineHeight === "string" && attrs.lineHeight.trim()) {
      const lh = attrs.lineHeight.trim();
      const pmLine = lh.endsWith("pt")
        ? parsePtToTwips(lh)
        : (Number.isFinite(Number.parseFloat(lh)) ? Math.round(Number.parseFloat(lh) * 240) : null);
      if (pmLine !== null && Math.abs(Number(origLine) - pmLine) > 25) return true;
    }
  }

  const origIndTag = /<w:ind\b[^>]*\/?>/.exec(origPPrXml)?.[0] ?? "";
  if (origIndTag) {
    const origLeft = /\bw:left="(-?\d+)"/.exec(origIndTag)?.[1];
    const pmLeft = parsePtToTwips(attrs.marginLeft);
    if (origLeft && pmLeft !== null && Math.abs(Number(origLeft) - pmLeft) > 25) return true;
    const origRight = /\bw:right="(-?\d+)"/.exec(origIndTag)?.[1];
    const pmRight = parsePtToTwips(attrs.marginRight);
    if (origRight && pmRight !== null && Math.abs(Number(origRight) - pmRight) > 25) return true;
    const origFirst = /\bw:firstLine="(\d+)"/.exec(origIndTag)?.[1];
    const pmIndent = parsePtToTwips(attrs.textIndent);
    if (origFirst && pmIndent !== null && Math.abs(Number(origFirst) - pmIndent) > 25) return true;
  }

  let pmHasBold = false;
  let pmHasItalic = false;
  let pmHasUnderline = false;
  let pmHasStrike = false;
  let pmHasSuper = false;
  let pmHasSub = false;
  let pmHasEmphasis = false;
  let pmHasColor = false;
  let pmHasHighlight = false;
  for (const child of node.content ?? []) {
    for (const m of child.marks ?? []) {
      if (m.type === "bold") {
        pmHasBold = true;
        if (!RUN_BOLD_RE.test(runsXml) && !runsHasCharStyle) return true;
      }
      if (m.type === "italic") {
        pmHasItalic = true;
        if (!RUN_ITALIC_RE.test(runsXml) && !runsHasCharStyle) return true;
      }
      if (m.type === "underline") {
        pmHasUnderline = true;
        const uVal = mapUnderlineDecorationToOoxml(m.attrs?.decorationStyle);
        if (!RUN_UNDERLINE_RE.test(runsXml) && !origHasRevOrComment && !runsHasCharStyle) return true;
        if (uVal !== "single" && !runsXml.includes(`w:val="${uVal}"`)) return true;
      }
      if (m.type === "strike") {
        pmHasStrike = true;
        if (!RUN_STRIKE_RE.test(runsXml) && !origHasRevOrComment && !runsHasCharStyle) return true;
      }
      if (m.type === "superscript") {
        pmHasSuper = true;
        if (!runsXml.includes('w:val="superscript"')) return true;
      }
      if (m.type === "subscript") {
        pmHasSub = true;
        if (!runsXml.includes('w:val="subscript"')) return true;
      }
      if (m.type === "emphasisMark") {
        pmHasEmphasis = true;
        if (!runsXml.includes("<w:em")) return true;
      }
      if (m.type === "code") {
        if (!runsXml.includes("Consolas")) return true;
      }
      if (m.type === "textStyle" && m.attrs) {
        const hex = parseHex6(m.attrs.color);
        if (hex) {
          pmHasColor = true;
          if (
            !runsXml.toUpperCase().includes(`W:VAL="${hex}"`)
            && !runsHasCharStyle
            && !(origHasRevOrComment && SYNTHETIC_REV_TEXT_COLORS.has(hex))
          ) {
            return true;
          }
        }
        const halfPt = parseFontSizeHalfPt(m.attrs.fontSize);
        if (halfPt) {
          if (
            !runsXml.includes(`w:sz w:val="${halfPt}"`)
            && !runsXml.includes(`w:szCs w:val="${halfPt}"`)
            && !runsHasCharStyle
          ) {
            return true;
          }
        }
        const ff = typeof m.attrs.fontFamily === "string"
          ? m.attrs.fontFamily.replace(/^['"]|['"]$/g, "").trim()
          : "";
        if (ff && !runsHasCharStyle && !runsXml.includes(ff)) {
          return true;
        }
        const lsTwips = parsePtToTwips(m.attrs.letterSpacing);
        if (lsTwips !== null && lsTwips !== 0) {
          if (!runsXml.includes(`<w:spacing w:val="${lsTwips}"`)) return true;
        }
      }
      if (m.type === "highlight" && m.attrs) {
        const hex = parseHex6(m.attrs.color);
        const isSyntheticComment = hex === "FEF3C7" && Boolean(m.attrs.commentIds);
        if (hex && !isSyntheticComment) {
          pmHasHighlight = true;
          if (
            !runsXml.toUpperCase().includes(hex)
            && !runsHasCharStyle
            && !(origHasRevOrComment && SYNTHETIC_REV_HIGHLIGHTS.has(hex))
          ) {
            return true;
          }
        }
      }
    }
  }
  // 反向（移除）校验：原 XML 含显式加粗/斜体/下划线/删除线/上下标/着重号/字色/高亮，但 PM 已全部取消时必须重建
  if (!origHasRevOrComment) {
    if (!pmHasBold && RUN_BOLD_RE.test(runsXml)) return true;
    if (!pmHasItalic && RUN_ITALIC_RE.test(runsXml)) return true;
    if (!pmHasUnderline && RUN_UNDERLINE_RE.test(runsXml)) return true;
    if (!pmHasStrike && RUN_STRIKE_RE.test(runsXml)) return true;
    if (!pmHasSuper && runsXml.includes('w:val="superscript"')) return true;
    if (!pmHasSub && runsXml.includes('w:val="subscript"')) return true;
    if (!pmHasEmphasis && /<w:em\b(?![^>]*w:val="none")/.test(runsXml)) return true;
    if (!pmHasColor && /<w:color\b[^>]*\bw:val="[0-9A-Fa-f]{6}"/.test(runsXml)) return true;
    if (
      !pmHasHighlight
      && (
        /<w:highlight\b(?![^>]*w:val="none")/.test(runsXml)
        || (/<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/.test(runsXml)
          && !/<w:shd\b[^>]*\bw:fill="(?:FFFFFF|ffffff)"/.test(runsXml))
      )
    ) {
      return true;
    }
  }
  return false;
}

function extractTopLevelTableCellXmls(tblXml: string): string[] {
  const cells: string[] = [];
  let cursor = 0;
  const len = tblXml.length;
  while (cursor < len) {
    const start = tblXml.indexOf("<w:tc", cursor);
    if (start < 0) break;
    const nextCh = tblXml[start + 5];
    if (nextCh !== ">" && nextCh !== " " && nextCh !== "\t" && nextCh !== "\n" && nextCh !== "/") {
      cursor = start + 5;
      continue;
    }
    let depth = 1;
    let pos = tblXml.indexOf(">", start) + 1;
    if (pos <= 0) break;
    if (tblXml[pos - 2] === "/") {
      cells.push(tblXml.slice(start, pos));
      cursor = pos;
      continue;
    }
    while (pos < len && depth > 0) {
      const nextOpen = tblXml.indexOf("<w:tc", pos);
      const nextClose = tblXml.indexOf("</w:tc>", pos);
      if (nextClose < 0) break;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        const ch = tblXml[nextOpen + 5];
        if (ch === ">" || ch === " " || ch === "\t" || ch === "\n") {
          const openEnd = tblXml.indexOf(">", nextOpen);
          if (openEnd >= 0 && tblXml[openEnd - 1] !== "/") {
            depth += 1;
          }
          pos = openEnd >= 0 ? openEnd + 1 : nextOpen + 5;
          continue;
        }
        pos = nextOpen + 5;
        continue;
      }
      depth -= 1;
      pos = nextClose + 7;
    }
    cells.push(tblXml.slice(start, pos));
    cursor = pos;
  }
  return cells;
}

function isVMergeContinueCellXml(tcXml: string): boolean {
  const tcPr = /<w:tcPr\b[\s\S]*?<\/w:tcPr>/.exec(tcXml)?.[0] ?? "";
  if (!tcPr.includes("<w:vMerge")) return false;
  return /<w:vMerge(?:\s*\/>|\s+w:val="continue"\s*\/>)/.test(tcPr);
}

function tableFormattingDiffers(
  origXml: string,
  node: JSONContent,
  commentIdMap?: ReadonlyMap<string, string>,
  relsXml?: string,
): boolean {
  const attrs = node.attrs ?? {};
  if (attrs.borderStyle === "horizontal" || attrs.borderStyle === "none") return true;

  // F-A03: 排除纵向合并续格（<w:vMerge/> / continue），避免 rowspan > 1 表格被误判列数不匹配
  const origNonContinueCells = extractTopLevelTableCellXmls(origXml).filter((tc) => !isVMergeContinueCellXml(tc));
  const origCellCount = origNonContinueCells.length;
  let pmCellCount = 0;
  let pmShadedCells = 0;
  let pmHasRepeatHeader = false;
  const origColTwips: number[] = Array.isArray(attrs.ooxmlColWidthsTwips)
    ? (attrs.ooxmlColWidthsTwips as number[])
    : [];

  for (const row of node.content ?? []) {
    if (row.attrs?.repeatHeader === true) {
      pmHasRepeatHeader = true;
      if (!origXml.includes("<w:tblHeader")) return true;
    }
    let colIdx = 0;
    for (const cell of row.content ?? []) {
      const cellIdx = pmCellCount;
      pmCellCount += 1;
      const ca = cell.attrs ?? {};
      const colspan = Math.max(1, Number(ca.colspan ?? 1));
      const bg = parseHex6(ca.backgroundColor);
      if (bg) {
        pmShadedCells += 1;
        if (!origXml.toUpperCase().includes(`W:FILL="${bg}"`)) return true;
      }
      if (ca.ooxmlVAlign && !origXml.includes(`<w:vAlign w:val="${ca.ooxmlVAlign}"`)) return true;

      // 检测列宽拖拽修改
      if (Array.isArray(ca.colwidth) && origColTwips.length > 0) {
        for (let k = 0; k < colspan; k += 1) {
          const wPx = ca.colwidth[k];
          const origW = origColTwips[colIdx + k];
          if (typeof wPx === "number" && wPx > 0 && origW && Math.abs(Math.round(wPx * 15) - origW) > 30) {
            return true;
          }
        }
      }
      colIdx += colspan;

      // F-B04: 校验单元格内部段落格式与行内动态对象（粗体/字色/批注/超链接/公式/列表等）
      const origTcXml = origNonContinueCells[cellIdx];
      if (origTcXml) {
        const cellChildren = Array.isArray(cell.content) ? cell.content : [];
        if (cellChildren.some((c) => c.type === "bulletList" || c.type === "orderedList" || c.type === "taskList" || c.type === "table" || c.type === "callout" || c.type === "blockquote")) {
          if (!origTcXml.includes("<w:numPr") && !origTcXml.includes("<w:tbl")) return true;
        }
        const origParas = origTcXml.match(/<w:p(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:p>)/g) ?? [];
        const pmParas = cellChildren.filter((c) => c.type === "paragraph" || c.type === "heading");
        if (pmParas.length !== origParas.length) return true;
        for (let pi = 0; pi < pmParas.length; pi += 1) {
          const pmP = pmParas[pi];
          const origP = origParas[pi];
          if (
            pmP.attrs?.ooxmlOriginalXml === null
            || paragraphHasDynamicInlineOrNewList(pmP, origP, relsXml)
            || paragraphFormattingDiffers(origP, pmP, commentIdMap)
          ) {
            return true;
          }
        }
      }
    }
  }
  if (!pmHasRepeatHeader && origXml.includes("<w:tblHeader")) return true;
  if (origCellCount > 0 && pmCellCount !== origCellCount) return true;
  const origShadedCells = origNonContinueCells.filter((tc) => {
    const tcPr = /<w:tcPr\b[\s\S]*?<\/w:tcPr>/.exec(tc)?.[0] ?? "";
    const fill = /<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/.exec(tcPr)?.[1]?.toUpperCase();
    return Boolean(fill && fill !== "FFFFFF");
  }).length;
  if (origShadedCells !== pmShadedCells) return true;
  return false;
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-105, BR-ED-DATA-003-RB-ED-ED-EDIT-105
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=baseDocxArchiveBytesAndProseMirrorJsonDoc | out=surgicallyPatchedDocxBytesAndStats | does_not=serialize_html_or_write_disk
 */
export async function patchDocxFromPmJson(
  baseDocxBytes: Uint8Array,
  pmDoc: JSONContent,
  options?: PatchDocxOptions,
): Promise<PatchDocxResult> {
  const zip = await loadDocxZip(baseDocxBytes);
  const mainPath = (await resolveMainDocumentPath(zip)) ?? "word/document.xml";

  const docEntry = zip.file(mainPath);
  if (!docEntry) {
    throw new Error(`DOCX_MAIN_PART_MISSING: ${mainPath}`);
  }
  const originalDocXml = await docEntry.async("string");
  const bodyScan = scanBody(originalDocXml);

  const relsPath = "word/_rels/document.xml.rels";
  const relsEntry = zip.file(relsPath);
  const initialRelsXml = relsEntry
    ? await relsEntry.async("string")
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const ctEntry = zip.file("[Content_Types].xml");
  const initialCtXml = ctEntry
    ? await ctEntry.async("string")
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>';

  const commentIdSource = options?.comments?.length
    ? options.comments
    : options?.commentIdLookup?.length
      ? options.commentIdLookup
      : undefined;
  const commentIdMap = commentIdSource
    ? assignOoxmlCommentIds(commentIdSource)
    : undefined;

  const ctx: PackagePatchContext = {
    zip,
    relsXml: initialRelsXml,
    relsDirty: false,
    contentTypesXml: initialCtXml,
    ctDirty: false,
    nextRelId: maxNumericId(initialRelsXml, /\bId=["']rId(\d+)["']/g, 10) + 1,
    nextDocPrId: maxNumericId(originalDocXml, /<wp:docPr\b[^>]*\bid=["'](\d+)["']/g, 100) + 1,
    mediaSeq: 1,
    chartSeq: 1,
    needNumbering: false,
    neededNamespaces: new Set<string>(),
    resolveMediaBytes: options?.resolveMediaBytes,
    commentIdMap,
  };

  // 按原 document.xml 顶层元素索引建立原始 XML 切片查找表，末尾 <w:sectPr> 原位保留；
  // 顶层不可见范围标记（w:bookmarkStart/End 等）在编辑层被跳过，这里按原相邻可视块位置挂载，写回时原位保真。
  const INVISIBLE_BODY_MARKERS = new Set([
    "w:bookmarkStart",
    "w:bookmarkEnd",
    "w:commentRangeStart",
    "w:commentRangeEnd",
    "w:proofErr",
    "w:permStart",
    "w:permEnd",
    "w:moveFromRangeStart",
    "w:moveFromRangeEnd",
    "w:moveToRangeStart",
    "w:moveToRangeEnd",
    "w:customXmlInsRangeStart",
    "w:customXmlInsRangeEnd",
    "w:customXmlDelRangeStart",
    "w:customXmlDelRangeEnd",
  ]);
  const origElementsByIndex = new Map<number, string>();
  const leadingMarkersByIndex = new Map<number, string[]>();
  let pendingLeadingMarkers: string[] = [];
  let trailingSectPr = "";
  bodyScan.elements.forEach((el, idx) => {
    const slice = originalDocXml.slice(el.start, el.end);
    if (el.name === "w:sectPr" && idx === bodyScan.elements.length - 1) {
      trailingSectPr = slice;
    } else if (INVISIBLE_BODY_MARKERS.has(el.name)) {
      origElementsByIndex.set(idx, slice);
      pendingLeadingMarkers.push(slice);
    } else {
      origElementsByIndex.set(idx, slice);
      if (pendingLeadingMarkers.length > 0) {
        leadingMarkersByIndex.set(idx, pendingLeadingMarkers);
        pendingLeadingMarkers = [];
      }
    }
  });
  const trailingMarkers = pendingLeadingMarkers;
  const emittedMarkerIndices = new Set<number>();

  const flatNodes: JSONContent[] = [];
  for (const child of pmDoc.content ?? []) {
    flattenListNodes(child, flatNodes);
  }

  let preservedByteIdentical = 0;
  let patchedBlocks = 0;
  let insertedBlocks = 0;

  const outFragments: string[] = [];
  const usedParaIds = new Set<string>();
  const binderAnchors: BinderAnchorEntry[] = [];

  const collectImageAnchors = (node: JSONContent, ownerDocxIndex: number) => {
    if (node.type === "image") {
      const imgId = typeof node.attrs?.binderImageId === "string" && node.attrs.binderImageId.trim()
        ? node.attrs.binderImageId.trim()
        : null;
      if (imgId) {
        binderAnchors.push({
          docxIndex: ownerDocxIndex,
          kind: "image",
          blockId: imgId,
          fingerprint: computeImageAnchorFingerprint(node.attrs as Record<string, unknown> | undefined),
        });
      }
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        collectImageAnchors(child, ownerDocxIndex);
      }
    }
  };

  const pushFragmentWithAnchor = (node: JSONContent, fragment: string) => {
    const attrs = node.attrs ?? {};
    const blockId = typeof attrs.blockId === "string" && attrs.blockId.trim() ? attrs.blockId.trim() : null;
    const tableId = typeof attrs.tableId === "string" && attrs.tableId.trim() ? attrs.tableId.trim() : undefined;
    const nodeType = node.type ?? "paragraph";
    const docxIndex = outFragments.length;
    const isParagraphXml = /^\s*<w:p(?:\s|>|\/)/.test(fragment);
    if (isParagraphXml && (nodeType === "paragraph" || nodeType === "heading")) {
      const paraIdHex = blockIdToParaIdHex(blockId, usedParaIds);
      ctx.neededNamespaces.add("w14");
      outFragments.push(ensureParaIdOnParagraphXml(fragment, paraIdHex));
      collectImageAnchors(node, docxIndex);
      return;
    }
    outFragments.push(fragment);
    if (blockId) {
      binderAnchors.push({
        docxIndex,
        kind: nodeType,
        blockId,
        fingerprint: computeBlockAnchorFingerprint(nodeType, extractPlainTextFromPmNode(node)),
        ...(nodeType === "table" && tableId ? { tableId } : {}),
      });
    }
    collectImageAnchors(node, docxIndex);
  };

  for (const node of flatNodes) {
    const attrs = node.attrs ?? {};
    const origXmlFromAttr = typeof attrs.ooxmlOriginalXml === "string" ? attrs.ooxmlOriginalXml : null;
    const docxIdx =
      attrs.docxIndex !== null && attrs.docxIndex !== undefined && attrs.docxIndex !== ""
        ? Number.parseInt(String(attrs.docxIndex), 10)
        : Number.NaN;
    if (Number.isFinite(docxIdx) && !emittedMarkerIndices.has(docxIdx)) {
      const leading = leadingMarkersByIndex.get(docxIdx);
      if (leading?.length) {
        outFragments.push(...leading);
        emittedMarkerIndices.add(docxIdx);
      }
    }
    const origXml = origXmlFromAttr ?? (Number.isFinite(docxIdx) ? (origElementsByIndex.get(docxIdx) ?? null) : null);

    // 1. 受保护复杂对象：可编辑文本框（textbox/binderAuthored）检测内容变更并原生写回；其余受保护对象字节级透传
    if (node.type === "protectedDocxObject" || attrs.docxProtected === "1") {
      if (attrs.docxProtectedKind === "Section properties") {
        continue;
      }
      const isEditableTextBox = attrs.docxProtectedKind === "textbox" || attrs.binderAuthored === "1";
      const hasExplicitWrap = Boolean(normalizeOoxmlWrap(attrs.ooxmlWrap));
      const pmTextDir = normalizeTextBoxDirection(attrs.textDirection);
      const origTextDir = origXml ? extractTextBoxDirectionFromXml(origXml) : "lrTb";
      const textDirChanged = isEditableTextBox && pmTextDir !== origTextDir;
      const hasLegacyPxVmlSize =
        Boolean(origXml && origXml.includes("binder_textbox_") && /style="[^"]*\b(?:width|height):\s*\d+(?:\.\d+)?px\b/i.test(origXml));
      if (
        origXml
        && !hasLegacyPxVmlSize
        && (
          !isEditableTextBox
          || (!hasExplicitWrap && !textDirChanged && extractPlainTextFromOoxml(origXml) === extractPlainTextFromPmNode(node))
        )
      ) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      if (
        origXml
        && isEditableTextBox
        && !hasExplicitWrap
        && origXml.includes("<wps:wsp")
        && origXml.includes("<w:txbxContent>")
      ) {
        const lineNodes = Array.isArray(node.content) && node.content.length ? node.content : null;
        const nextParas = lineNodes
          ? lineNodes.map((line) => {
              const lineText = extractPlainTextFromPmNode(line);
              return lineText
                ? `<w:p><w:r><w:t xml:space="preserve">${escapeXml(lineText)}</w:t></w:r></w:p>`
                : "<w:p/>";
            })
          : [`<w:p><w:r><w:t xml:space="preserve">${escapeXml(extractPlainTextFromPmNode(node))}</w:t></w:r></w:p>`];
        let patchedDml = origXml.replace(
          /<w:txbxContent>[\s\S]*?<\/w:txbxContent>/,
          `<w:txbxContent>${nextParas.join("")}</w:txbxContent>`,
        );
        if (textDirChanged) {
          patchedDml = patchWpsBodyPrVert(patchedDml, pmTextDir);
        }
        pushFragmentWithAnchor(node, patchedDml);
        patchedBlocks += 1;
        continue;
      }
      pushFragmentWithAnchor(node, buildProtectedObjectBlockXml(ctx, node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
      continue;
    }

    // 2. 独立图片段落：未改动时字节保留；新增或改宽/裁剪/改 Alt/二次编辑函数图像时原生重建
    if (node.type === "paragraph" && Array.isArray(node.content) && node.content.length === 1 && node.content[0]?.type === "image") {
      const imgNode = node.content[0];
      const imgOrig = imgNode.attrs?.ooxmlOriginalXml === null
        ? null
        : (typeof imgNode.attrs?.ooxmlOriginalXml === "string"
          ? imgNode.attrs.ooxmlOriginalXml
          : origXml);
      if (imgOrig && !imageNodeChangedFromOoxml(imgOrig, imgNode)) {
        pushFragmentWithAnchor(node, imgOrig);
        preservedByteIdentical += 1;
        continue;
      }
      const ppr = buildParagraphPPr(node);
      const drawingRun = await buildImageRunXml(ctx, imgNode);
      pushFragmentWithAnchor(node, `<w:p>${ppr}${drawingRun}</w:p>`);
      if (imgOrig || origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
      continue;
    }

    // 3. 分页符 / 水平分隔线原生序列化
    if (node.type === "horizontalRule") {
      if (attrs.dataPageBreak === "1") {
        pushFragmentWithAnchor(node, '<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      } else {
        pushFragmentWithAnchor(node, '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>');
      }
      insertedBlocks += 1;
      continue;
    }

    // 4. 引用块 / 代码块原生序列化（blockquote 未改动时字节级保留原 Quote 段落 XML，改动时保留 ooxmlStyleId、批注锚点与行内链接/公式）
    if (node.type === "blockquote") {
      const inner = Array.isArray(node.content) ? node.content : [];
      const bqStyleId = typeof attrs.ooxmlStyleId === "string" && attrs.ooxmlStyleId ? attrs.ooxmlStyleId : null;
      for (const child of inner) {
        const cAttrs = child.attrs ?? {};
        const cForceRebuild = cAttrs.ooxmlOriginalXml === null;
        const cOrigAttr = typeof cAttrs.ooxmlOriginalXml === "string" && cAttrs.ooxmlOriginalXml.trim()
          ? cAttrs.ooxmlOriginalXml
          : null;
        const cIdx =
          cAttrs.docxIndex !== null && cAttrs.docxIndex !== undefined && cAttrs.docxIndex !== ""
            ? Number.parseInt(String(cAttrs.docxIndex), 10)
            : Number.NaN;
        const cOrigXml = cOrigAttr ?? (Number.isFinite(cIdx) ? (origElementsByIndex.get(cIdx) ?? null) : null);
        if (
          cOrigXml
          && !cForceRebuild
          && !paragraphHasDynamicInlineOrNewList(child, cOrigXml, ctx.relsXml)
          && extractPlainTextFromOoxml(cOrigXml) === extractPlainTextFromPmNode(child)
          && !paragraphFormattingDiffers(cOrigXml, child, ctx.commentIdMap)
        ) {
          pushFragmentWithAnchor(child, cOrigXml);
          preservedByteIdentical += 1;
          continue;
        }
        const innerXml = await buildInlineChildrenWithCommentsXml(ctx, child.content ?? []);
        const styleId = (typeof cAttrs.ooxmlStyleId === "string" && cAttrs.ooxmlStyleId) ? cAttrs.ooxmlStyleId : bqStyleId;
        const pPr = styleId
          ? `<w:pPr><w:pStyle w:val="${escapeXml(styleId)}"/></w:pPr>`
          : `<w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="94A3B8"/></w:pBdr><w:ind w:left="360"/></w:pPr>`;
        pushFragmentWithAnchor(child, `<w:p>${pPr}${innerXml}</w:p>`);
        if (cOrigXml) patchedBlocks += 1;
        else insertedBlocks += 1;
      }
      continue;
    }
    if (node.type === "codeBlock") {
      const rawText = extractPlainTextFromPmNode(node);
      const lines = rawText.split("\n");
      const codePPr =
        `<w:pPr>`
        + `<w:pStyle w:val="CodeBlock"/>`
        + `<w:pBdr><w:left w:val="single" w:sz="12" w:space="6" w:color="CBD5E1"/></w:pBdr>`
        + `<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>`
        + `<w:spacing w:before="40" w:after="40" w:line="260" w:lineRule="auto"/>`
        + `<w:ind w:left="180" w:right="180"/>`
        + `</w:pPr>`;
      const codeRPr = `<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr>`;
      for (const line of lines) {
        const lineBody = line.includes("\t")
          ? line
            .split("\t")
            .map((segment) => (segment ? `<w:t xml:space="preserve">${escapeXml(segment)}</w:t>` : ""))
            .join("<w:tab/>")
          : `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`;
        outFragments.push(`<w:p>${codePPr}<w:r>${codeRPr}${lineBody}</w:r></w:p>`);
      }
      insertedBlocks += 1;
      continue;
    }

    // 5. 段落/标题：未改块字节保留（缺失 w14:paraId 时仅在开标签补写持久化锚点）；含公式/新图/新超链接/新列表或内容/格式变更均原生 OOXML 写回（零回退）
    if (node.type === "paragraph" || node.type === "heading") {
      const forceRebuildFromNullOrig = attrs.ooxmlOriginalXml === null && Number.isFinite(docxIdx);
      const hasDynamic = paragraphHasDynamicInlineOrNewList(node, origXml, ctx.relsXml);
      const pmText = extractPlainTextFromPmNode(node);
      const tabsXml = serializeTabsXml(attrs.ooxmlTabs);
      const tabsChanged = Boolean(tabsXml && (!origXml || !origXml.includes(tabsXml)));
      if (
        origXml
        && !forceRebuildFromNullOrig
        && !hasDynamic
        && !tabsChanged
        && extractPlainTextFromOoxml(origXml) === pmText
        && !paragraphFormattingDiffers(origXml, node, ctx.commentIdMap)
      ) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, await buildParagraphXmlAsync(ctx, node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
      continue;
    }

    // 6. 表格：优先比对 ooxmlNativeSnapshot（未编辑表格 100% 字节级透传，保护 SDT/gridBefore/bidiVisual/hMerge/嵌套表/OMML），
    //    再检测纯文本、边框/底纹/垂直对齐/列宽/跨页表头与单元格内富格式变更，绝不静默丢弃样式修改
    if (node.type === "table") {
      const forceRebuildFromNullOrig = attrs.ooxmlOriginalXml === null && Number.isFinite(docxIdx);
      const snap = typeof attrs.ooxmlNativeSnapshot === "string" ? attrs.ooxmlNativeSnapshot : null;
      if (origXml && !forceRebuildFromNullOrig && snap && computeBlockNodeFingerprint(node) === snap) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      const pmTableText = extractPlainTextFromPmNode(node);
      if (
        origXml
        && !forceRebuildFromNullOrig
        && extractPlainTextFromOoxml(origXml) === pmTableText
        && !tableFormattingDiffers(origXml, node, ctx.commentIdMap, ctx.relsXml)
      ) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, await buildTableXmlAsync(ctx, node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
      continue;
    }

    // 7. 可编辑高级块节点（columnChart / shape / callout / coverPage / tocBlock）：
    //    外部原生 <c:chart> 解码而来的 columnChart 携带 nativeChartSnapshot：未修改时字节级保留原 chart XML，修改后重写。
    if (node.type === "columnChart") {
      const nativeSnap = typeof node.attrs?.nativeChartSnapshot === "string"
        ? node.attrs.nativeChartSnapshot
        : null;
      if (
        origXml
        && nativeSnap
        && computeColumnChartFingerprint((node.attrs ?? {}) as Record<string, unknown>) === nativeSnap
      ) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, buildColumnChartBlockXml(ctx, node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
    } else if (node.type === "shape") {
      const snap = typeof attrs.ooxmlNativeSnapshot === "string" ? attrs.ooxmlNativeSnapshot : null;
      if (origXml && snap && computeBlockNodeFingerprint(node) === snap) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, buildShapeBlockXml(ctx, node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
    } else if (node.type === "callout") {
      const snap = typeof attrs.ooxmlNativeSnapshot === "string" ? attrs.ooxmlNativeSnapshot : null;
      if (origXml && snap && computeBlockNodeFingerprint(node) === snap) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, await buildCalloutBlockXml(ctx, node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
    } else if (node.type === "coverPage") {
      const snap = typeof attrs.ooxmlNativeSnapshot === "string" ? attrs.ooxmlNativeSnapshot : null;
      if (origXml && snap && computeBlockNodeFingerprint(node) === snap) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, buildCoverPageBlockXml(node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
    } else if (node.type === "tocBlock") {
      const snap = typeof attrs.ooxmlNativeSnapshot === "string" ? attrs.ooxmlNativeSnapshot : null;
      if (origXml && snap && computeBlockNodeFingerprint(node) === snap) {
        pushFragmentWithAnchor(node, origXml);
        preservedByteIdentical += 1;
        continue;
      }
      pushFragmentWithAnchor(node, buildTocBlockXml(node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
    } else if (origXml) {
      pushFragmentWithAnchor(node, origXml);
      preservedByteIdentical += 1;
    } else {
      pushFragmentWithAnchor(node, buildParagraphXml(node));
      insertedBlocks += 1;
    }
  }

  if (binderAnchors.length > 0) {
    zip.file(BINDER_ANCHORS_PART_PATH, buildBinderAnchorsXml(binderAnchors));
    ctx.contentTypesXml = ensureContentTypeOverride(
      ctx.contentTypesXml,
      `/${BINDER_ANCHORS_PART_PATH}`,
      BINDER_ANCHORS_CONTENT_TYPE,
    );
    ctx.ctDirty = true;
    ctx.relsXml = ensureRelationship(
      ctx.relsXml,
      BINDER_ANCHORS_REL_TYPE,
      `../${BINDER_ANCHORS_PART_PATH}`,
    );
    ctx.relsDirty = true;
  }

  if (ctx.needNumbering && !zip.file("word/numbering.xml")) {
    zip.file("word/numbering.xml", DEFAULT_NUMBERING_XML);
    ctx.contentTypesXml = ensureContentTypeOverride(ctx.contentTypesXml, "/word/numbering.xml", NUMBERING_CONTENT_TYPE);
    ctx.ctDirty = true;
    ctx.relsXml = ensureRelationship(ctx.relsXml, NUMBERING_REL_TYPE, "numbering.xml");
    ctx.relsDirty = true;
  }

  // F2 协同（Wave 2 / W-1 收敛）：复用 documentLayout/semantics 单一真值判定；
  // 未显式指定 titlePage 时独立封面页默认开启 <w:titlePg/>，显式传入 false 时严格尊重不覆写。
  const effectiveTitlePage = resolveEffectiveFirstPageTitlePg(pmDoc, options?.pageSetup?.titlePage);
  const effectivePageSetup =
    effectiveTitlePage && options?.pageSetup?.titlePage === undefined
      ? { ...(options?.pageSetup ?? {}), titlePage: true }
      : options?.pageSetup;
  let finalSectPr = patchSectPrPageSetup(trailingSectPr, effectivePageSetup);

  if (options?.pageSetup && (options.pageSetup.watermark !== undefined || options.pageSetup.watermarkStyle !== undefined)) {
    const reqWm = options.pageSetup.watermark;
    const reqStyle = options.pageSetup.watermarkStyle;
    const headerRefMatch =
      /<w:headerReference\b[^>]*\bw:type=["']default["'][^>]*\br:id=["']([^"']+)["'][^>]*\/?>/.exec(finalSectPr)
      ?? /<w:headerReference\b[^>]*\br:id=["']([^"']+)["'][^>]*\bw:type=["']default["'][^>]*\/?>/.exec(finalSectPr)
      ?? /<w:headerReference\b(?![^>]*\bw:type=)[^>]*\br:id=["']([^"']+)["'][^>]*\/?>/.exec(finalSectPr);

    let headerPartPath: string | null = null;
    if (headerRefMatch) {
      const rid = headerRefMatch[1];
      const relTarget = new RegExp(
        `<Relationship\\b[^>]*\\bId=["']${rid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*\\bTarget=["']([^"']+)["']`,
      ).exec(ctx.relsXml)?.[1];
      if (relTarget) {
        headerPartPath = relTarget.startsWith("/")
          ? relTarget.slice(1)
          : relTarget.startsWith("word/")
            ? relTarget
            : `word/${relTarget.replace(/^\.\//, "")}`;
      }
    }

    if (headerPartPath) {
      const existingHdr = zip.file(headerPartPath);
      const baseHdrXml = existingHdr ? await existingHdr.async("string") : null;
      const curText = baseHdrXml ? readWatermarkText(baseHdrXml) : null;
      const curStyle = baseHdrXml ? readWatermarkStyle(baseHdrXml) : null;
      const nextText = reqWm !== undefined ? reqWm : curText;
      const nextStyle = reqStyle !== undefined ? reqStyle : curStyle;
      if (nextText !== curText || JSON.stringify(nextStyle ?? null) !== JSON.stringify(curStyle ?? null)) {
        const nextHdrXml = patchWatermarkInHeaderXml(baseHdrXml, nextText ?? null, nextStyle);
        zip.file(headerPartPath, nextHdrXml);
      }
    } else if (reqWm?.trim()) {
      const candidateName = zip.file("word/header1.xml") ? "header_watermark.xml" : "header1.xml";
      const newPartPath = `word/${candidateName}`;
      const HEADER_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header";
      const HEADER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
      const relRes = ensureRelationship(ctx.relsXml, HEADER_REL_TYPE, candidateName);
      ctx.relsXml = relRes;
      ctx.relsDirty = true;
      ctx.contentTypesXml = ensureContentTypeOverride(ctx.contentTypesXml, `/${newPartPath}`, HEADER_CONTENT_TYPE);
      ctx.ctDirty = true;
      const ridMatch = new RegExp(
        `<Relationship\\b[^>]*\\bId=["']([^"']+)["'][^>]*\\bTarget=["']${candidateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`,
      ).exec(ctx.relsXml);
      const rid = ridMatch?.[1];
      if (rid) {
        finalSectPr = finalSectPr.replace(
          /<w:sectPr\b([^>]*)>/,
          `<w:sectPr$1><w:headerReference w:type="default" r:id="${rid}"/>`,
        );
      }
      zip.file(newPartPath, patchWatermarkInHeaderXml(null, reqWm, reqStyle));
    }
  }

  // 若调用方开启/关闭奇偶页不同（如奇偶页外侧/内侧自动页码），按 ECMA-376 CT_Settings 法定顺序写入 word/settings.xml（S-1）
  if (options?.pageSetup?.evenAndOddHeaders !== undefined) {
    const settingsFile = zip.file("word/settings.xml");
    let settingsXml = settingsFile
      ? await settingsFile.async("string")
      : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:settings>`;
    settingsXml = settingsXml.replace(/<w:evenAndOddHeaders(?:\s[^>]*)?\/>|<w:evenAndOddHeaders(?:\s[^>]*)?>[\s\S]*?<\/w:evenAndOddHeaders>/g, "");
    if (options.pageSetup.evenAndOddHeaders) {
      // ECMA-376 CT_Settings: evenAndOddHeaders 必须位于 bookFoldRevPrinting / compat / rsids / clrSchemeMapping 等后续元素之前
      const afterEvenOddRe =
        /<w:(?:bookFoldRevPrinting|bookFoldPrinting|bookFoldPrintingSheets|drawingGridHorizontalSpacing|drawingGridVerticalSpacing|displayHorizontalDrawingGridEvery|displayVerticalDrawingGridEvery|doNotUseMarginsForDrawingGridOrigin|drawingGridHorizontalOrigin|drawingGridVerticalOrigin|doNotShadeFormData|noPunctuationKerning|characterSpacingControl|printTwoOnOne|strictFirstAndLastChars|noLineBreaksAfter|noLineBreaksBefore|savePreviewPicture|doNotValidateAgainstSchema|saveInvalidXml|ignoreMixedContent|alwaysShowPlaceholderText|doNotDemarcateInvalidXml|saveXmlDataOnly|useXSLTWhenSaving|saveThroughXslt|showXMLTags|alwaysMergeEmptyNamespace|updateFields|hdrShapeDefaults|footnotePr|endnotePr|compat|docVars|rsids|mathPr|attachedSchema|themeFontLang|clrSchemeMapping|doNotIncludeSubdocsInStats|doNotAutoCompressPictures|forceUpgrade|captions|readModeInkLockDown|smartTagType|schemaLibrary|shapeDefaults|doNotEmbedSmartTags|decimalSymbol|listSeparator)\b/;
      const m = afterEvenOddRe.exec(settingsXml);
      if (m && m.index !== undefined) {
        settingsXml = `${settingsXml.slice(0, m.index)}<w:evenAndOddHeaders/>${settingsXml.slice(m.index)}`;
      } else {
        settingsXml = settingsXml.replace(/<\/w:settings>/, "<w:evenAndOddHeaders/></w:settings>");
      }
    }
    zip.file("word/settings.xml", settingsXml);
    if (!settingsFile) {
      ctx.relsXml = ensureRelationship(
        ctx.relsXml,
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings",
        "settings.xml",
      );
      ctx.relsDirty = true;
      ctx.contentTypesXml = ensureContentTypeOverride(
        ctx.contentTypesXml,
        "/word/settings.xml",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
      );
      ctx.ctDirty = true;
    }
  }

  // 若调用方传入页眉/页脚富内容变更，写回 word/header*.xml / word/footer*.xml，并自动补齐包关系、Content_Types 与 <w:sectPr> 引用
  if (options?.headerFooterOverrides) {
    const HEADER_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header";
    const FOOTER_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer";
    const HEADER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
    const FOOTER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml";
    if (!finalSectPr || !finalSectPr.includes("<w:sectPr")) {
      finalSectPr = "<w:sectPr></w:sectPr>";
    }
    for (const [partPath, spec] of Object.entries(options.headerFooterOverrides)) {
      const existing = zip.file(partPath);
      // M-1: 快照兜底条目绝不覆盖基准包里已落盘的富样式页眉/页脚 XML
      if (spec.fallbackOnlyIfPartMissing && existing) {
        continue;
      }
      const baseXml = existing ? await existing.async("string") : null;
      let nextXml = spec.richParagraphs
        ? patchHeaderFooterXmlFromRichParagraphs(baseXml, spec.kind, spec.richParagraphs, spec.borderRule)
        : patchHeaderFooterXml(baseXml, spec.kind, spec.paragraphs);
      // F-18: 若同批同时配置了页眉与水印，写回页眉文本后重新注入水印 VML，避免覆盖丢失水印
      if (spec.kind === "header" && options?.pageSetup?.watermark?.trim()) {
        nextXml = patchWatermarkInHeaderXml(nextXml, options.pageSetup.watermark, options.pageSetup.watermarkStyle);
      }
      zip.file(partPath, nextXml);

      const relTarget = partPath.replace(/^word\//, "");
      const relType = spec.kind === "header" ? HEADER_REL_TYPE : FOOTER_REL_TYPE;
      const contentType = spec.kind === "header" ? HEADER_CONTENT_TYPE : FOOTER_CONTENT_TYPE;
      const escapedTarget = relTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const targetRelRe = new RegExp(`<Relationship\\b[^>]*\\bTarget=["']${escapedTarget}["'][^>]*>`);
      if (!targetRelRe.test(ctx.relsXml)) {
        let maxId = 0;
        const idRe = /\bId=["']rId(\d+)["']/g;
        let m: RegExpExecArray | null;
        while ((m = idRe.exec(ctx.relsXml)) !== null) {
          const n = Number.parseInt(m[1], 10);
          if (n > maxId) maxId = n;
        }
        const nextRid = `rId${maxId + 1}`;
        const relTag = `<Relationship Id="${nextRid}" Type="${relType}" Target="${relTarget}"/>`;
        ctx.relsXml = ctx.relsXml.includes("</Relationships>")
          ? ctx.relsXml.replace(/<\/Relationships>/, `${relTag}</Relationships>`)
          : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTag}</Relationships>`;
      }
      ctx.relsDirty = true;
      ctx.contentTypesXml = ensureContentTypeOverride(ctx.contentTypesXml, `/${partPath}`, contentType);
      ctx.ctDirty = true;

      const ridMatch = new RegExp(
        `<Relationship\\b[^>]*\\bId=["']([^"']+)["'][^>]*\\bTarget=["']${escapedTarget}["']`,
      ).exec(ctx.relsXml)
        ?? new RegExp(
          `<Relationship\\b[^>]*\\bTarget=["']${escapedTarget}["'][^>]*\\bId=["']([^"']+)["']`,
        ).exec(ctx.relsXml);
      const rid = ridMatch?.[1];
      if (rid) {
        const refTag = spec.kind === "header" ? "w:headerReference" : "w:footerReference";
        const refType = /First\.xml$/i.test(partPath)
          ? "first"
          : /Even\.xml$/i.test(partPath)
            ? "even"
            : "default";
        const hasRef = new RegExp(`<${refTag}\\b[^>]*\\bw:type=["']${refType}["']`).test(finalSectPr);
        if (!hasRef) {
          finalSectPr = finalSectPr.replace(
            /<w:sectPr\b([^>]*)>/,
            `<w:sectPr$1><${refTag} w:type="${refType}" r:id="${rid}"/>`,
          );
          finalSectPr = normalizeSectPrChildOrder(finalSectPr);
        }
      }
    }
  }

  if (ctx.relsDirty) {
    zip.file(relsPath, ctx.relsXml);
  }
  if (ctx.ctDirty) {
    zip.file("[Content_Types].xml", ctx.contentTypesXml);
  }

  if (trailingMarkers.length > 0) {
    outFragments.push(...trailingMarkers);
  }

  const nextBodyInner = normalizeAllSectPrsInXml(outFragments.join("") + finalSectPr);
  const rawNextDocXml =
    originalDocXml.slice(0, bodyScan.innerStart)
    + nextBodyInner
    + originalDocXml.slice(bodyScan.innerEnd);
  let nextDocXml = ensureDocumentNamespaces(rawNextDocXml, ctx.neededNamespaces);

  // F-D05: 页面背景色持久化（<w:background w:color="HEX"/> + word/settings.xml <w:displayBackgroundShape/>）
  if (options?.pageSetup?.pageColor !== undefined) {
    const pageBgHex = options.pageSetup.pageColor ? parseHex6(options.pageSetup.pageColor) : null;
    const hadBgTag = /<w:background\b/.test(nextDocXml);
    nextDocXml = nextDocXml.replace(/<w:background\b[^>]*\/>|<w:background\b[^>]*>[\s\S]*?<\/w:background>/g, "");
    if (pageBgHex && pageBgHex !== "FFFFFF") {
      nextDocXml = nextDocXml.replace(/<w:body\b/, `<w:background w:color="${pageBgHex}"/><w:body`);
      const settingsFile = zip.file("word/settings.xml");
      let settingsXml = settingsFile
        ? await settingsFile.async("string")
        : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:settings>`;
      if (!/<w:displayBackgroundShape\b/.test(settingsXml)) {
        // ECMA-376 CT_Settings: displayBackgroundShape 位于 printPostScriptOverText / mirrorMargins / evenAndOddHeaders / defaultTabStop / compat / rsids 之前
        const afterDisplayBgRe =
          /<w:(?:printPostScriptOverText|printFractionalCharacterWidth|printFormsData|embedTrueTypeFonts|embedSystemFonts|saveSubsetFonts|saveFormsData|mirrorMargins|alignBordersAndEdges|bordersDoNotSurroundHeader|bordersDoNotSurroundFooter|gutterAtTop|hideSpellingErrors|hideGrammaticalErrors|activeWritingStyle|proofState|formsDesign|attachedTemplate|linkStyles|stylePaneFormatFilter|stylePaneSortMethod|documentType|mailMerge|revisionView|trackRevisions|doNotTrackMoves|doNotTrackFormatting|documentProtection|autoFormatOverride|styleLockTheme|styleLockQFSet|defaultTabStop|autoHyphenation|consecutiveHyphenLimit|hyphenationZone|doNotHyphenateCaps|showEnvelope|summaryLength|clickAndTypeStyle|defaultTableStyle|evenAndOddHeaders|bookFoldRevPrinting|bookFoldPrinting|compat|rsids|mathPr|themeFontLang|clrSchemeMapping)\b/;
        const m = afterDisplayBgRe.exec(settingsXml);
        if (m && m.index !== undefined) {
          settingsXml = `${settingsXml.slice(0, m.index)}<w:displayBackgroundShape/>${settingsXml.slice(m.index)}`;
        } else {
          settingsXml = settingsXml.replace(/<\/w:settings>/, "<w:displayBackgroundShape/></w:settings>");
        }
        zip.file("word/settings.xml", settingsXml);
        if (!settingsFile) {
          ctx.relsXml = ensureRelationship(
            ctx.relsXml,
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings",
            "settings.xml",
          );
          ctx.contentTypesXml = ensureContentTypeOverride(
            ctx.contentTypesXml,
            "/word/settings.xml",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
          );
          zip.file(relsPath, ctx.relsXml);
          zip.file("[Content_Types].xml", ctx.contentTypesXml);
        }
      }
    } else if (hadBgTag) {
      const settingsFile = zip.file("word/settings.xml");
      if (settingsFile) {
        const settingsXml = await settingsFile.async("string");
        if (/<w:displayBackgroundShape\b/.test(settingsXml)) {
          zip.file(
            "word/settings.xml",
            settingsXml.replace(/<w:displayBackgroundShape(?:\s[^>]*)?\/>|<w:displayBackgroundShape(?:\s[^>]*)?>[\s\S]*?<\/w:displayBackgroundShape>/g, ""),
          );
        }
      }
    }
  }

  zip.file(mainPath, nextDocXml);

  // 若调用方传入样式表变更，将各样式补丁同步回写至 word/styles.xml（缺失时自动创建并补全包关系）
  if (options?.styleOverrides) {
    const entries = Object.entries(options.styleOverrides);
    if (entries.length > 0) {
      const stylesEntry = zip.file("word/styles.xml");
      let stylesXml = stylesEntry
        ? await stylesEntry.async("string")
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:styles>';
      for (const [styleId, patch] of entries) {
        stylesXml = patchStylesXml(stylesXml, styleId, patch);
      }
      zip.file("word/styles.xml", stylesXml);
      if (!stylesEntry) {
        const ctEntry = zip.file("[Content_Types].xml");
        if (ctEntry) {
          zip.file(
            "[Content_Types].xml",
            ensureContentTypeOverride(
              await ctEntry.async("string"),
              "/word/styles.xml",
              "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
            ),
          );
        }
        const relsPath = "word/_rels/document.xml.rels";
        const relsEntry = zip.file(relsPath);
        const baseRels = relsEntry
          ? await relsEntry.async("string")
          : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
        zip.file(
          relsPath,
          ensureRelationship(
            baseRels,
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
            "styles.xml",
          ),
        );
      }
    }
  }

  // FULL-STRESS-07: 若调用方传入文档核心元数据（D8 meta.update），同步回写至 docProps/core.xml
  if (options?.metaOverrides) {
    const meta = options.metaOverrides;
    const rawFields: Array<[string, string | undefined]> = [
      ["dc:title", meta.title],
      ["dc:creator", meta.author],
      ["dc:subject", meta.subject],
      ["dc:description", meta.description],
      ["cp:keywords", Array.isArray(meta.keywords) ? meta.keywords.join(", ") : undefined],
    ];
    const fields: Array<[string, string]> = rawFields.filter(
      (pair): pair is [string, string] => typeof pair[1] === "string",
    );
    if (fields.length > 0) {
      const corePath = "docProps/core.xml";
      const coreEntry = zip.file(corePath);
      let coreXml = coreEntry
        ? await coreEntry.async("string")
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';
      for (const [tag, value] of fields) {
        const escapedVal = escapeXml(value);
        const tagRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*\\/>`);
        if (tagRe.test(coreXml)) {
          coreXml = coreXml.replace(tagRe, `<${tag}>${escapedVal}</${tag}>`);
        } else {
          const closeIdx = coreXml.lastIndexOf("</cp:coreProperties>");
          if (closeIdx >= 0) {
            coreXml = `${coreXml.slice(0, closeIdx)}<${tag}>${escapedVal}</${tag}>${coreXml.slice(closeIdx)}`;
          }
        }
      }
      zip.file(corePath, coreXml);
      if (!coreEntry) {
        const ctEntry = zip.file("[Content_Types].xml");
        if (ctEntry) {
          zip.file(
            "[Content_Types].xml",
            ensureContentTypeOverride(
              await ctEntry.async("string"),
              "/docProps/core.xml",
              "application/vnd.openxmlformats-package.core-properties+xml",
            ),
          );
        }
        const rootRelsEntry = zip.file("_rels/.rels");
        if (rootRelsEntry) {
          zip.file(
            "_rels/.rels",
            ensureRelationship(
              await rootRelsEntry.async("string"),
              "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
              "docProps/core.xml",
            ),
          );
        }
      }
    }
  }

  // 若调用方传入脚注/尾注增删改，同步更新 word/footnotes.xml / word/endnotes.xml 与包关系
  if (options?.noteOverrides) {
    for (const kind of ["footnote", "endnote"] as const) {
      const ov = options.noteOverrides[kind];
      if (!ov || (!ov.upsert?.length && !ov.deleteIds?.length)) continue;
      const partPath = NOTE_PART_PATH[kind];
      const existing = zip.file(partPath);
      let notesXml = existing ? await existing.async("string") : buildEmptyNotesXml(kind);
      // N-2：先 upsert 后 delete，删除始终胜出；同 id 的「插后删」由此自然抵消，无需在会话侧互相剔除。
      for (const entry of ov.upsert ?? []) {
        notesXml = upsertNoteInXml(notesXml, kind, entry).xml;
      }
      for (const delId of ov.deleteIds ?? []) {
        notesXml = deleteNoteInXml(notesXml, kind, delId);
      }
      zip.file(partPath, notesXml);

      const ctEntry = zip.file("[Content_Types].xml");
      if (ctEntry) {
        const ctXml = await ctEntry.async("string");
        zip.file(
          "[Content_Types].xml",
          ensureContentTypeOverride(ctXml, `/${partPath}`, NOTE_CONTENT_TYPE[kind]),
        );
      }
      const relsPath = "word/_rels/document.xml.rels";
      const relsEntry = zip.file(relsPath);
      const baseRels = relsEntry
        ? await relsEntry.async("string")
        : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      const relTarget = partPath.replace(/^word\//, "");
      zip.file(relsPath, ensureRelationship(baseRels, NOTE_REL_TYPE[kind], relTarget));
    }
  }

  // 若调用方传入批注列表，同步写入 word/comments.xml 与包关系（VULN-P1-04 / F-25 / H-2：空数组同样落盘以清空被删光的最后一条批注）
  if (options?.comments !== undefined && (options.comments.length > 0 || Boolean(zip.file(COMMENTS_PART_PATH)))) {
    zip.file(COMMENTS_PART_PATH, buildCommentsXml(options.comments, commentIdMap));
    const ctEntry = zip.file("[Content_Types].xml");
    const relsPath = "word/_rels/document.xml.rels";
    const relsEntry = zip.file(relsPath);
    const baseCt = ctEntry ? await ctEntry.async("string") : "";
    const baseRels = relsEntry
      ? await relsEntry.async("string")
      : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const updated = ensureCommentsPackageEntries(baseCt, baseRels);
    if (ctEntry) zip.file("[Content_Types].xml", updated.contentTypesXml);
    zip.file(relsPath, updated.relsXml);
  }

  // 大文件写回优化：已压缩二进制媒体（PNG/JPEG/WebP/字体/内嵌包）采用 STORE 透传，避免重复 DEFLATE 耗尽主线程 CPU
  const PRECOMPRESSED_ENTRY_RE = /\.(?:png|jpe?g|gif|webp|avif|mp4|zip|xlsx|pptx|docx|woff2?)$/i;
  zip.forEach((relativePath, entry) => {
    if (!entry.dir && PRECOMPRESSED_ENTRY_RE.test(relativePath)) {
      const mutable = entry as unknown as { options?: { compression?: string } };
      if (mutable.options) mutable.options.compression = "STORE";
    }
  });

  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 3 },
  });

  return {
    bytes,
    stats: {
      totalBlocks: outFragments.length,
      preservedByteIdentical,
      patchedBlocks,
      insertedBlocks,
    },
  };
}
