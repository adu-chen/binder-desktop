import type { Editor } from "@tiptap/core";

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
