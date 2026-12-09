import type { Editor } from "@tiptap/core";
import type { SectionInfo, StyleInfo } from "./types";
import {
  DOCX_STYLE_RENDER_POLICY,
  resolveStyleDisplayCssDecls,
} from "./styleCascadeResolver";

export type BuiltinStyleId =
  | "Normal"
  | "Heading1"
  | "Heading2"
  | "Heading3"
  | "Heading4"
  | "Title"
  | "Subtitle"
  | "Quote";

export interface DocxStylePatch {
  fontFamily?: string;
  fontSizePt?: number;
  colorHex?: string;
  bold?: boolean;
  italic?: boolean;
  lineHeight?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  align?: "left" | "center" | "right" | "justify";
}

export interface StyleDefinition extends DocxStylePatch {
  styleId: string;
  label: string;
}

export const BUILTIN_DOCX_STYLES: Readonly<Record<BuiltinStyleId, StyleDefinition>> = {
  Normal: {
    styleId: "Normal",
    label: "正文",
    fontFamily: "DengXian",
    fontSizePt: 10.5,
    colorHex: "#111827",
    lineHeight: 1.5,
    spaceAfterPt: 6,
  },
  Heading1: {
    styleId: "Heading1",
    label: "标题 1",
    fontFamily: "DengXian",
    fontSizePt: 20,
    colorHex: "#0F4761",
    bold: true,
    lineHeight: 1.35,
    spaceBeforePt: 16,
    spaceAfterPt: 8,
  },
  Heading2: {
    styleId: "Heading2",
    label: "标题 2",
    fontFamily: "DengXian",
    fontSizePt: 15,
    colorHex: "#156082",
    bold: true,
    lineHeight: 1.35,
    spaceBeforePt: 12,
    spaceAfterPt: 6,
  },
  Heading3: {
    styleId: "Heading3",
    label: "标题 3",
    fontFamily: "DengXian",
    fontSizePt: 13,
    colorHex: "#1E293B",
    bold: true,
    lineHeight: 1.4,
    spaceBeforePt: 10,
    spaceAfterPt: 4,
  },
  Heading4: {
    styleId: "Heading4",
    label: "标题 4",
    fontFamily: "DengXian",
    fontSizePt: 11.5,
    colorHex: "#334155",
    bold: true,
    lineHeight: 1.4,
    spaceBeforePt: 8,
    spaceAfterPt: 4,
  },
  Title: {
    styleId: "Title",
    label: "文档标题",
    fontFamily: "DengXian",
    fontSizePt: 24,
    colorHex: "#0F4761",
    bold: true,
    align: "center",
    spaceAfterPt: 12,
  },
  Subtitle: {
    styleId: "Subtitle",
    label: "副标题",
    fontFamily: "DengXian",
    fontSizePt: 14,
    colorHex: "#475569",
    align: "center",
    spaceAfterPt: 10,
  },
  Quote: {
    styleId: "Quote",
    label: "引用",
    fontFamily: "DengXian",
    fontSizePt: 10.5,
    colorHex: "#475569",
    italic: true,
    lineHeight: 1.5,
  },
};

function normalizeHex6(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(cleaned) ? cleaned.toUpperCase() : null;
}

function escapeXmlAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function nodeMatchesStyle(node: { type: { name: string }; attrs: Record<string, unknown> }, styleId: string): boolean {
  if (typeof node.attrs.ooxmlStyleId === "string" && node.attrs.ooxmlStyleId === styleId) {
    return true;
  }
  const headingMatch = styleId.match(/^Heading([1-6])$/i);
  if (headingMatch && node.type.name === "heading" && Number(node.attrs.level) === Number(headingMatch[1])) {
    return true;
  }
  if (styleId === "Normal" && node.type.name === "paragraph" && !node.attrs.ooxmlStyleId) {
    return true;
  }
  return false;
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-106, BR-ED-DATA-003-RB-ED-ED-EDIT-106
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=tiptapEditorStyleIdAndDocxStylePatch | out=updatedMatchingBlockCountInSingleTransaction | does_not=write_disk_or_mutate_unrelated_styles
 */
export function applyStyleUpdateToEditor(
  editor: Editor,
  styleId: string,
  patch: DocxStylePatch,
): number {
  const { state, view } = editor;
  const tr = state.tr;
  const schema = state.schema;
  let updatedBlocks = 0;

  const tsAttrs: Record<string, string> = {};
  if (patch.fontFamily) tsAttrs.fontFamily = patch.fontFamily;
  if (typeof patch.fontSizePt === "number" && patch.fontSizePt > 0) tsAttrs.fontSize = `${patch.fontSizePt}pt`;
  const hex = normalizeHex6(patch.colorHex);
  if (hex) tsAttrs.color = `#${hex}`;

  state.doc.descendants((node, pos) => {
    if (!nodeMatchesStyle(node, styleId)) return true;
    updatedBlocks += 1;

    const nextAttrs: Record<string, unknown> = { ...node.attrs, ooxmlStyleId: styleId };
    if (patch.align) nextAttrs.textAlign = patch.align;
    if (typeof patch.lineHeight === "number" && patch.lineHeight > 0) {
      nextAttrs.lineHeight = String(Math.round(patch.lineHeight * 100) / 100);
    }
    if (typeof patch.spaceBeforePt === "number" && patch.spaceBeforePt >= 0) {
      nextAttrs.marginTop = patch.spaceBeforePt === 0 ? null : `${patch.spaceBeforePt}pt`;
    }
    if (typeof patch.spaceAfterPt === "number" && patch.spaceAfterPt >= 0) {
      nextAttrs.marginBottom = patch.spaceAfterPt === 0 ? null : `${patch.spaceAfterPt}pt`;
    }
    // 样式已变更，清空旧 rawPPr 以触发写回时按新属性生成
    if (nextAttrs.ooxmlRawPPr) nextAttrs.ooxmlRawPPr = null;
    tr.setNodeMarkup(pos, undefined, nextAttrs);

    const from = pos + 1;
    const to = pos + node.nodeSize - 1;
    if (from < to) {
      if (Object.keys(tsAttrs).length > 0 && schema.marks.textStyle) {
        tr.addMark(from, to, schema.marks.textStyle.create(tsAttrs));
      }
      if (patch.bold === true && schema.marks.bold) {
        tr.addMark(from, to, schema.marks.bold.create());
      } else if (patch.bold === false && schema.marks.bold) {
        tr.removeMark(from, to, schema.marks.bold);
      }
      if (patch.italic === true && schema.marks.italic) {
        tr.addMark(from, to, schema.marks.italic.create());
      } else if (patch.italic === false && schema.marks.italic) {
        tr.removeMark(from, to, schema.marks.italic);
      }
    }
    return false;
  });

  if (updatedBlocks > 0 && tr.docChanged) {
    view.dispatch(tr);
  }
  return updatedBlocks;
}

function buildStylePPrXml(patch: DocxStylePatch): string {
  const parts: string[] = [];
  const before = typeof patch.spaceBeforePt === "number" ? Math.max(0, Math.round(patch.spaceBeforePt * 20)) : null;
  const after = typeof patch.spaceAfterPt === "number" ? Math.max(0, Math.round(patch.spaceAfterPt * 20)) : null;
  const line = typeof patch.lineHeight === "number" && patch.lineHeight > 0 ? Math.round(patch.lineHeight * 240) : null;
  if (before !== null || after !== null || line !== null) {
    const b = before !== null ? ` w:before="${before}"` : "";
    const a = after !== null ? ` w:after="${after}"` : "";
    const l = line !== null ? ` w:line="${line}" w:lineRule="auto"` : "";
    parts.push(`<w:spacing${b}${a}${l}/>`);
  }
  if (patch.align && patch.align !== "left") {
    const jc = patch.align === "justify" ? "both" : patch.align;
    parts.push(`<w:jc w:val="${jc}"/>`);
  }
  return parts.length ? `<w:pPr>${parts.join("")}</w:pPr>` : "";
}

function buildStyleRPrXml(patch: DocxStylePatch): string {
  const parts: string[] = [];
  if (patch.fontFamily) {
    const ff = escapeXmlAttr(patch.fontFamily);
    parts.push(`<w:rFonts w:ascii="${ff}" w:hAnsi="${ff}" w:eastAsia="${ff}" w:cs="${ff}"/>`);
  }
  if (patch.bold === true) parts.push("<w:b/>");
  else if (patch.bold === false) parts.push('<w:b w:val="0"/>');
  if (patch.italic === true) parts.push("<w:i/>");
  else if (patch.italic === false) parts.push('<w:i w:val="0"/>');
  const hex = normalizeHex6(patch.colorHex);
  if (hex) parts.push(`<w:color w:val="${hex}"/>`);
  if (typeof patch.fontSizePt === "number" && patch.fontSizePt > 0) {
    const halfPt = Math.round(patch.fontSizePt * 2);
    parts.push(`<w:sz w:val="${halfPt}"/><w:szCs w:val="${halfPt}"/>`);
  }
  return parts.length ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
}

/**
 * 精确修补 `word/styles.xml` 中指定 `styleId` 的 `<w:pPr>` 与 `<w:rPr>`；
 * 若原 `styles.xml` 中不存在该样式，则安全追加在 `</w:styles>` 之前，其余未改样式原样保留。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-520
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=StylesXmlAndStylePatch | out=PatchedStylesXml | does_not=own_decision
 */
export function patchStylesXml(
  stylesXml: string,
  styleId: string,
  patch: DocxStylePatch,
): string {
  const pprXml = buildStylePPrXml(patch);
  const rprXml = buildStyleRPrXml(patch);
  if (!pprXml && !rprXml) return stylesXml;

  const escapedId = styleId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const styleRe = new RegExp(
    `(<w:style\\b[^>]*\\bw:styleId="${escapedId}"[^>]*>)([\\s\\S]*?)(</w:style>)`,
  );
  const match = styleRe.exec(stylesXml);
  if (match) {
    let body = match[2];
    if (pprXml) {
      if (/<w:pPr\b[\s\S]*?<\/w:pPr>/.test(body)) {
        body = body.replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/, pprXml);
      } else {
        body += pprXml;
      }
    }
    if (rprXml) {
      if (/<w:rPr\b[\s\S]*?<\/w:rPr>/.test(body)) {
        body = body.replace(/<w:rPr\b[\s\S]*?<\/w:rPr>/, rprXml);
      } else {
        body += rprXml;
      }
    }
    return stylesXml.slice(0, match.index) + match[1] + body + match[3] + stylesXml.slice(match.index + match[0].length);
  }

  const nameEsc = escapeXmlAttr(styleId);
  const newStyle = `<w:style w:type="paragraph" w:styleId="${nameEsc}"><w:name w:val="${nameEsc}"/>${pprXml}${rprXml}</w:style>`;
  const closeIdx = stylesXml.lastIndexOf("</w:styles>");
  if (closeIdx >= 0) {
    return stylesXml.slice(0, closeIdx) + newStyle + stylesXml.slice(closeIdx);
  }
  return stylesXml;
}

function escapeCssAttrVal(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function ooxmlBorderValToCss(val: string | undefined): string {
  const v = (val ?? "single").toLowerCase();
  if (v === "double" || v.includes("thinthick") || v.includes("thickthin")) return "double";
  if (v.includes("dash")) return "dashed";
  if (v.includes("dot")) return "dotted";
  return "solid";
}

/**
 * 根据 `word/styles.xml` 解析出的 `StyleInfo` 表（及可选节属性 `sections`）生成编辑器作用域 CSS：
 * - 按 `[data-ooxml-style-id="<id>"]` 还原样式表继承的字体颜色、斜体、粗体、标题字号、装饰线、大小写；
 * - 对 DOCX 引用块（`blockquote[data-ooxml-style-id]`）按真实 `w:pBdr`/`w:shd`/`w:ind` 覆盖默认 Markdown 金色引用样式；
 * - 按 `[data-ooxml-tbl-style-id="<id>"]` 还原表格样式表级首行/斑马纹/边框；
 * - 若文档首节含 `w:pgBorders`（`pageBorderProps`），为编辑纸张注入对应页面边框；
 * - 颜色规则限定在 `.editor-paper:not(.ed-dark-page)` 下以保证深色护眼模式可读性。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-519
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=StyleInfoMapAndSections | out=DocxStylesCss | does_not=own_decision
 */
export function buildDocxStylesCss(
  styles: ReadonlyMap<string, StyleInfo> | undefined,
  sections?: readonly SectionInfo[],
): string {
  const rules: string[] = [];
  const firstSec = sections?.[0]?.settings;
  if (firstSec?.pageBorder && firstSec.pageBorderProps) {
    const bp = firstSec.pageBorderProps;
    const defaultHex = (bp.color && bp.color !== "auto" ? normalizeHex6(bp.color) : null) ?? "334155";
    const sideCss = (sideKey: "top" | "right" | "bottom" | "left"): string | null => {
      const s = bp.sides?.[sideKey];
      if (bp.sides && !s) return null;
      const wPt = Math.max(0.75, s?.widthPt ?? bp.widthPt ?? 1);
      const hex = (s?.color && s.color !== "auto" ? normalizeHex6(s.color) : null) ?? defaultHex;
      return `${wPt.toFixed(2)}pt ${ooxmlBorderValToCss(s?.val)} #${hex}`;
    };
    const insetPt = Math.max(8, Math.min(36, bp.spacePt ?? 24));
    const bDecls: string[] = [
      'content:""',
      "position:absolute",
      `inset:${insetPt}pt`,
      "pointer-events:none",
    ];
    for (const sideKey of ["top", "right", "bottom", "left"] as const) {
      const cssVal = sideCss(sideKey);
      if (cssVal) bDecls.push(`border-${sideKey}:${cssVal}`);
    }
    if (bDecls.length > 4) {
      rules.push(`.editor-paper:not(.ed-dark-page) .rm-page-backdrop::after{${bDecls.join(";")};}`);
    }
  }
  if (!styles || styles.size === 0) return rules.join("\n");
  for (const style of styles.values()) {
    if (style.type === "table" && style.tableDisplay) {
      const td = style.tableDisplay;
      const esc = escapeCssAttrVal(style.styleId);
      const tblLight = `.editor-paper:not(.ed-dark-page) .ProseMirror [data-ooxml-tbl-style-id="${esc}"]`;
      const tblAny = `.editor-paper .ProseMirror [data-ooxml-tbl-style-id="${esc}"]`;

      const wholeLight: string[] = [];
      const wholeShared: string[] = [];
      const fillHex = td.fill ? normalizeHex6(td.fill) : null;
      if (fillHex) wholeLight.push(`background-color:#${fillHex}`);
      const wtColor = td.wholeTable?.color ? normalizeHex6(td.wholeTable.color) : null;
      if (wtColor) wholeLight.push(`color:#${wtColor}`);
      if (td.wholeTable?.bold === true) wholeShared.push("font-weight:700");
      if (td.wholeTable?.italic === true) wholeShared.push("font-style:italic");
      const anyBdr = td.borders?.insideH ?? td.borders?.insideV ?? td.borders?.top ?? td.borders?.bottom;
      if (anyBdr && anyBdr.style && anyBdr.style !== "none" && anyBdr.style !== "nil") {
        const bColor = anyBdr.color && anyBdr.color !== "auto" ? normalizeHex6(anyBdr.color) : null;
        const bPx = Math.max(0.75, ((anyBdr.szEighths ?? 4) / 8) * (96 / 72));
        if (bColor) wholeLight.push(`border:${bPx.toFixed(2)}px solid #${bColor}`);
      }
      if (wholeLight.length) {
        rules.push(`${tblLight} td,${tblLight} th{${wholeLight.join(";")};}`);
      }
      if (wholeShared.length) {
        rules.push(`${tblAny} td,${tblAny} th{${wholeShared.join(";")};}`);
      }
      const b1 = td.band1Fill ? normalizeHex6(td.band1Fill) : null;
      const b2 = td.band2Fill ? normalizeHex6(td.band2Fill) : null;
      if (b1) {
        rules.push(`${tblLight} tr:nth-child(even of :not(.ed-table-page-seam)) > td{background-color:#${b1};}`);
      }
      if (b2) {
        rules.push(`${tblLight} tr:nth-child(odd of :not(.ed-table-page-seam)):not(:first-child) > td{background-color:#${b2};}`);
      }
      if (td.firstRow) {
        const frLight: string[] = [];
        const frShared: string[] = [];
        const frFill = td.firstRow.fill ? normalizeHex6(td.firstRow.fill) : null;
        const frColor = td.firstRow.color ? normalizeHex6(td.firstRow.color) : null;
        if (frFill) frLight.push(`background-color:#${frFill}`);
        if (frColor) frLight.push(`color:#${frColor}`);
        if (td.firstRow.bold === true) frShared.push("font-weight:700");
        if (frLight.length) {
          rules.push(`${tblLight} tr:first-child > th,${tblLight} tr:first-child > td{${frLight.join(";")};}`);
        }
        if (frShared.length) {
          rules.push(`${tblAny} tr:first-child > th,${tblAny} tr:first-child > td{${frShared.join(";")};}`);
        }
      }
      if (td.lastRow) {
        const lrLight: string[] = [];
        const lrShared: string[] = [];
        const lrFill = td.lastRow.fill ? normalizeHex6(td.lastRow.fill) : null;
        const lrColor = td.lastRow.color ? normalizeHex6(td.lastRow.color) : null;
        if (lrFill) lrLight.push(`background-color:#${lrFill}`);
        if (lrColor) lrLight.push(`color:#${lrColor}`);
        if (td.lastRow.bold === true) lrShared.push("font-weight:700");
        if (lrLight.length) rules.push(`${tblLight} tr:last-child > td{${lrLight.join(";")};}`);
        if (lrShared.length) rules.push(`${tblAny} tr:last-child > td{${lrShared.join(";")};}`);
      }
      if (td.firstCol) {
        const fcLight: string[] = [];
        const fcShared: string[] = [];
        const fcFill = td.firstCol.fill ? normalizeHex6(td.firstCol.fill) : null;
        const fcColor = td.firstCol.color ? normalizeHex6(td.firstCol.color) : null;
        if (fcFill) fcLight.push(`background-color:#${fcFill}`);
        if (fcColor) fcLight.push(`color:#${fcColor}`);
        if (td.firstCol.bold === true) fcShared.push("font-weight:700");
        if (fcLight.length) rules.push(`${tblLight} tr > td:first-child{${fcLight.join(";")};}`);
        if (fcShared.length) rules.push(`${tblAny} tr > td:first-child{${fcShared.join(";")};}`);
      }
      if (td.lastCol) {
        const lcLight: string[] = [];
        const lcShared: string[] = [];
        const lcFill = td.lastCol.fill ? normalizeHex6(td.lastCol.fill) : null;
        const lcColor = td.lastCol.color ? normalizeHex6(td.lastCol.color) : null;
        if (lcFill) lcLight.push(`background-color:#${lcFill}`);
        if (lcColor) lcLight.push(`color:#${lcColor}`);
        if (td.lastCol.bold === true) lcShared.push("font-weight:700");
        if (lcLight.length) rules.push(`${tblLight} tr > td:last-child{${lcLight.join(";")};}`);
        if (lcShared.length) rules.push(`${tblAny} tr > td:last-child{${lcShared.join(";")};}`);
      }
      if (td.paraJc && td.paraJc !== "left") {
        const mappedJc = td.paraJc === "both" ? "justify" : td.paraJc;
        rules.push(`${tblAny} td p,${tblAny} th p{text-align:${mappedJc};}`);
      }
      continue;
    }
    if (style.type !== "paragraph" || !style.display) continue;
    const d = style.display;
    const esc = escapeCssAttrVal(style.styleId);
    // 统一经 styleCascadeResolver 投影段落样式表规则（含四边 pBdr、底纹、字号、字体、段距、缩进与深浅模式边界）
    const { lightDecls, sharedDecls, isQuoteStyle } = resolveStyleDisplayCssDecls(style);

    if (lightDecls.length) {
      rules.push(`${DOCX_STYLE_RENDER_POLICY.lightPageScopeSelector} .ProseMirror [data-ooxml-style-id="${esc}"]{${lightDecls.join(";")};}`);
    }
    if (sharedDecls.length) {
      rules.push(`.editor-paper .ProseMirror [data-ooxml-style-id="${esc}"]{${sharedDecls.join(";")};}`);
    }

    const leftBdr = d.borderSides?.l;
    const shadingHex = d.shadingFill ? normalizeHex6(d.shadingFill) : null;
    if (isQuoteStyle) {
      const bqShared: string[] = [];
      const bqLight: string[] = [];
      if (leftBdr) {
        const wPt = Math.max(1, leftBdr.szPt ?? 2.25);
        const bdrHex = leftBdr.color && leftBdr.color !== "auto" ? normalizeHex6(leftBdr.color) : null;
        bqShared.push(`border-left:${wPt.toFixed(2)}pt solid #${bdrHex ?? "94A3B8"}`);
        bqShared.push("padding:2px 0 2px 12pt");
      }
      if (typeof d.indentLeftTwips === "number" && d.indentLeftTwips > 0) {
        bqShared.push(`margin-left:${(d.indentLeftTwips / 20).toFixed(1)}pt`);
      }
      bqLight.push(`background:${shadingHex ? `#${shadingHex}` : "transparent"}`);
      const bqSel = `blockquote[data-ooxml-style-id="${esc}"], .editor-paper .ProseMirror blockquote:has(> [data-ooxml-style-id="${esc}"])`;
      const bqLightSel = `blockquote[data-ooxml-style-id="${esc}"], .editor-paper:not(.ed-dark-page) .ProseMirror blockquote:has(> [data-ooxml-style-id="${esc}"])`;
      if (bqShared.length) {
        rules.push(`.editor-paper .ProseMirror ${bqSel}{${bqShared.join(";")};}`);
      }
      if (bqLight.length) {
        rules.push(`.editor-paper:not(.ed-dark-page) .ProseMirror ${bqLightSel}{${bqLight.join(";")};}`);
      }
      rules.push(`.editor-paper .ProseMirror blockquote[data-ooxml-style-id="${esc}"]>p, .editor-paper .ProseMirror blockquote:has(> [data-ooxml-style-id="${esc}"])>p{margin:0;}`);
    } else if (shadingHex) {
      const preDecls = [`background-color:#${shadingHex}`];
      if (d.font) preDecls.push(`font-family:"${escapeCssAttrVal(d.font)}",monospace`);
      rules.push(`.editor-paper:not(.ed-dark-page) .ProseMirror pre[data-ooxml-style-id="${esc}"]{${preDecls.join(";")};}`);
    }
  }
  return rules.join("\n");
}
