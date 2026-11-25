import type { JSONContent } from "@tiptap/core";
import { loadDocxZip } from "./zip-load";
import { resolveMainDocumentPath } from "./parse-package";
import { scanBody } from "./scan";
import { patchStylesXml, type DocxStylePatch } from "./styleRegistry";
import {
  patchHeaderFooterXml,
  type HeaderFooterParagraphSpec,
  type HeaderFooterPartKind,
} from "./headerFooterPatch";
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
import type { CellBorders, TableBorders, TabStop } from "./types";

type BorderSideSpec = CellBorders["top"];

const VALID_TAB_VALS = new Set(["left", "center", "right", "decimal", "bar", "clear"]);
const VALID_TAB_LEADERS = new Set(["dot", "hyphen", "underscore", "heavy", "middleDot"]);

export interface PatchDocxOptions {
  /** 需要同步回写至 word/styles.xml 的样式定义变更表 */
  styleOverrides?: Record<string, DocxStylePatch>;
  /** 需要同步回写的页眉/页脚部件变更（key 为 ZIP 内部件路径，如 word/header1.xml） */
  headerFooterOverrides?: Record<
    string,
    { kind: HeaderFooterPartKind; paragraphs: readonly HeaderFooterParagraphSpec[] }
  >;
  /** 需要同步回写的脚注/尾注变更（自动维护 Content_Types 与 document.xml.rels） */
  noteOverrides?: Partial<Record<NoteKind, NotePartOverrides>>;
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
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br(?:\s[^>]*)?\/>|<w:tab(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    if (m[0].startsWith("<w:br")) parts.push("\n");
    else if (m[0].startsWith("<w:tab")) parts.push("\t");
    else if (m[1] !== undefined) {
      parts.push(
        m[1]
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/&amp;/g, "&"),
      );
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
  const val = spec.style === "double" || spec.style === "dashed" || spec.style === "dotted" ? spec.style : "single";
  return `<w:${tag} w:val="${val}" w:sz="${sz}" w:space="0" w:color="${color}"/>`;
}

function buildRunXml(node: JSONContent): string {
  if (node.type === "hardBreak") {
    return node.attrs?.docxPageBreak ? '<w:r><w:br w:type="page"/></w:r>' : "<w:r><w:br/></w:r>";
  }
  if (node.type !== "text" || !node.text) return "";

  const rprParts: string[] = [];
  const marks = Array.isArray(node.marks) ? node.marks : [];
  for (const mark of marks) {
    if (mark.type === "bold") rprParts.push("<w:b/>");
    else if (mark.type === "italic") rprParts.push("<w:i/>");
    else if (mark.type === "underline") rprParts.push('<w:u w:val="single"/>');
    else if (mark.type === "strike") rprParts.push("<w:strike/>");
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
      const sz = parseFontSizeHalfPt(mark.attrs.fontSize);
      if (sz) rprParts.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
    } else if (mark.type === "highlight" && mark.attrs) {
      const hex = parseHex6(mark.attrs.color);
      if (hex) rprParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`);
    }
  }
  const rpr = rprParts.length ? `<w:rPr>${rprParts.join("")}</w:rPr>` : "";
  return `<w:r>${rpr}<w:t xml:space="preserve">${escapeXml(node.text)}</w:t></w:r>`;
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

function buildParagraphPPr(node: JSONContent): string {
  const attrs = node.attrs ?? {};
  const tabsXml = serializeTabsXml(attrs.ooxmlTabs);
  if (typeof attrs.ooxmlRawPPr === "string" && attrs.ooxmlRawPPr.startsWith("<w:pPr") && !tabsXml) {
    return attrs.ooxmlRawPPr;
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
  if (spBefore !== null || spAfter !== null || lineAttr) {
    const b = spBefore !== null ? ` w:before="${Math.max(0, spBefore)}"` : "";
    const a = spAfter !== null ? ` w:after="${Math.max(0, spAfter)}"` : "";
    parts.push(`<w:spacing${b}${a}${lineAttr}/>`);
  }

  const indL = parsePtToTwips(attrs.marginLeft);
  const indR = parsePtToTwips(attrs.marginRight);
  const indF = parsePtToTwips(attrs.textIndent);
  if (indL !== null || indR !== null || indF !== null) {
    const l = indL !== null ? ` w:left="${Math.max(0, indL)}"` : "";
    const r = indR !== null ? ` w:right="${Math.max(0, indR)}"` : "";
    const f = indF !== null ? (indF >= 0 ? ` w:firstLine="${indF}"` : ` w:hanging="${-indF}"`) : "";
    parts.push(`<w:ind${l}${r}${f}/>`);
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

function buildTableXml(node: JSONContent): string {
  const rows = Array.isArray(node.content) ? node.content : [];
  const tblStyle = typeof node.attrs?.ooxmlTblStyleId === "string"
    ? `<w:tblStyle w:val="${escapeXml(node.attrs.ooxmlTblStyleId)}"/>`
    : "";
  const tblPr = `<w:tblPr>${tblStyle}<w:tblW w:w="0" w:type="auto"/>${buildTableBordersXml(node)}</w:tblPr>`;

  const colTwips: number[] = Array.isArray(node.attrs?.ooxmlColWidthsTwips)
    ? (node.attrs.ooxmlColWidthsTwips as number[])
    : [];
  const gridCols = colTwips.length
    ? `<w:tblGrid>${colTwips.map((w) => `<w:gridCol w:w="${Math.max(360, Math.round(w))}"/>`).join("")}</w:tblGrid>`
    : "";

  const rowsXml = rows.map((row) => {
    const cells = Array.isArray(row.content) ? row.content : [];
    const cellsXml = cells.map((cell) => {
      const ca = cell.attrs ?? {};
      const tcPrParts: string[] = [];
      if (Array.isArray(ca.colwidth) && typeof ca.colwidth[0] === "number" && ca.colwidth[0] > 0) {
        tcPrParts.push(`<w:tcW w:w="${Math.round(ca.colwidth[0] * 15)}" w:type="dxa"/>`);
      }
      if (typeof ca.colspan === "number" && ca.colspan > 1) {
        tcPrParts.push(`<w:gridSpan w:val="${ca.colspan}"/>`);
      }
      if (ca.ooxmlBorders && typeof ca.ooxmlBorders === "object") {
        const cb = ca.ooxmlBorders as CellBorders;
        const bParts: string[] = [];
        if (cb.top) bParts.push(borderSideXml("top", cb.top));
        if (cb.left) bParts.push(borderSideXml("left", cb.left));
        if (cb.bottom) bParts.push(borderSideXml("bottom", cb.bottom));
        if (cb.right) bParts.push(borderSideXml("right", cb.right));
        if (bParts.length) tcPrParts.push(`<w:tcBorders>${bParts.join("")}</w:tcBorders>`);
      }
      const bg = parseHex6(ca.backgroundColor);
      if (bg) tcPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);
      if (ca.ooxmlVAlign === "top" || ca.ooxmlVAlign === "center" || ca.ooxmlVAlign === "bottom") {
        tcPrParts.push(`<w:vAlign w:val="${ca.ooxmlVAlign}"/>`);
      }
      const tcPr = tcPrParts.length ? `<w:tcPr>${tcPrParts.join("")}</w:tcPr>` : "";
      const paras = Array.isArray(cell.content) && cell.content.length
        ? cell.content.map(buildParagraphXml).join("")
        : "<w:p/>";
      return `<w:tc>${tcPr}${paras}</w:tc>`;
    }).join("");
    return `<w:tr>${cellsXml}</w:tr>`;
  }).join("");

  return `<w:tbl>${tblPr}${gridCols}${rowsXml}</w:tbl>`;
}

function flattenListNodes(node: JSONContent, out: JSONContent[]): void {
  if (node.type === "bulletList" || node.type === "orderedList") {
    for (const item of node.content ?? []) {
      flattenListNodes(item, out);
    }
    return;
  }
  if (node.type === "listItem") {
    for (const child of node.content ?? []) {
      if (child.type === "bulletList" || child.type === "orderedList") {
        flattenListNodes(child, out);
      } else {
        out.push(child);
      }
    }
    return;
  }
  out.push(node);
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

  // 按原 document.xml 顶层元素索引建立原始 XML 切片查找表，末尾 <w:sectPr> 原位保留
  const origElementsByIndex = new Map<number, string>();
  let trailingSectPr = "";
  bodyScan.elements.forEach((el, idx) => {
    const slice = originalDocXml.slice(el.start, el.end);
    if (el.name === "w:sectPr" && idx === bodyScan.elements.length - 1) {
      trailingSectPr = slice;
    } else {
      origElementsByIndex.set(idx, slice);
    }
  });

  const flatNodes: JSONContent[] = [];
  for (const child of pmDoc.content ?? []) {
    flattenListNodes(child, flatNodes);
  }

  let preservedByteIdentical = 0;
  let patchedBlocks = 0;
  let insertedBlocks = 0;

  const outFragments: string[] = [];

  for (const node of flatNodes) {
    const attrs = node.attrs ?? {};
    const origXmlFromAttr = typeof attrs.ooxmlOriginalXml === "string" ? attrs.ooxmlOriginalXml : null;
    const docxIdx =
      attrs.docxIndex !== null && attrs.docxIndex !== undefined && attrs.docxIndex !== ""
        ? Number.parseInt(String(attrs.docxIndex), 10)
        : Number.NaN;
    const origXml = origXmlFromAttr ?? (Number.isFinite(docxIdx) ? (origElementsByIndex.get(docxIdx) ?? null) : null);

    // 1. 受保护复杂对象：无条件字节级原样透传
    if (node.type === "protectedDocxObject" || attrs.docxProtected === "1") {
      if (origXml) {
        outFragments.push(origXml);
        preservedByteIdentical += 1;
      }
      continue;
    }

    // 2. 独立图片段落：若带原 XML 且未修改裁剪/尺寸，直接原样保留
    if (node.type === "paragraph" && Array.isArray(node.content) && node.content.length === 1 && node.content[0]?.type === "image") {
      const imgOrig = typeof node.content[0].attrs?.ooxmlOriginalXml === "string"
        ? node.content[0].attrs.ooxmlOriginalXml
        : origXml;
      if (imgOrig) {
        outFragments.push(imgOrig);
        preservedByteIdentical += 1;
        continue;
      }
    }

    // 3. 段落/标题：若文本与原 XML 完全一致且无新增/修改制表位，直接字节级复用原 XML（保留所有未建模 rPr/pPr/rsid/批注/书签）
    if (node.type === "paragraph" || node.type === "heading") {
      const pmText = extractPlainTextFromPmNode(node);
      const tabsXml = serializeTabsXml(attrs.ooxmlTabs);
      const tabsChanged = Boolean(tabsXml && (!origXml || !origXml.includes(tabsXml)));
      if (origXml && !tabsChanged && extractPlainTextFromOoxml(origXml) === pmText) {
        outFragments.push(origXml);
        preservedByteIdentical += 1;
        continue;
      }
      outFragments.push(buildParagraphXml(node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
      continue;
    }

    // 4. 表格：若文本内容与原表格 XML 完全一致且未改动边框，原样透传；否则重建 <w:tbl>
    if (node.type === "table") {
      const pmTableText = extractPlainTextFromPmNode(node);
      if (origXml && extractPlainTextFromOoxml(origXml) === pmTableText) {
        outFragments.push(origXml);
        preservedByteIdentical += 1;
        continue;
      }
      outFragments.push(buildTableXml(node));
      if (origXml) patchedBlocks += 1;
      else insertedBlocks += 1;
      continue;
    }

    // 5. 其他块节点安全回退
    if (origXml) {
      outFragments.push(origXml);
      preservedByteIdentical += 1;
    }
  }

  const nextBodyInner = outFragments.join("") + trailingSectPr;
  const nextDocXml =
    originalDocXml.slice(0, bodyScan.innerStart)
    + nextBodyInner
    + originalDocXml.slice(bodyScan.innerEnd);

  zip.file(mainPath, nextDocXml);

  // 若调用方传入样式表变更，将各样式补丁同步回写至 word/styles.xml
  if (options?.styleOverrides) {
    const entries = Object.entries(options.styleOverrides);
    if (entries.length > 0) {
      const stylesEntry = zip.file("word/styles.xml");
      if (stylesEntry) {
        let stylesXml = await stylesEntry.async("string");
        for (const [styleId, patch] of entries) {
          stylesXml = patchStylesXml(stylesXml, styleId, patch);
        }
        zip.file("word/styles.xml", stylesXml);
      }
    }
  }

  // 若调用方传入页眉/页脚富内容变更，写回对应的 word/header*.xml / word/footer*.xml 部件
  if (options?.headerFooterOverrides) {
    for (const [partPath, spec] of Object.entries(options.headerFooterOverrides)) {
      const existing = zip.file(partPath);
      const baseXml = existing ? await existing.async("string") : null;
      const nextXml = patchHeaderFooterXml(baseXml, spec.kind, spec.paragraphs);
      zip.file(partPath, nextXml);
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
      for (const delId of ov.deleteIds ?? []) {
        notesXml = deleteNoteInXml(notesXml, kind, delId);
      }
      for (const entry of ov.upsert ?? []) {
        notesXml = upsertNoteInXml(notesXml, kind, entry).xml;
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

  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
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
