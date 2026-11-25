/**
 * 富内容页眉/页脚多段落与内置域 OOXML 补丁引擎（DOCX 2.0 Phase 4b）。
 * 支持多段文本、对齐方式、基础字体样式以及 {PAGE} / {NUMPAGES} / {DATE} 简单域。
 */

export type HeaderFooterPartKind = "header" | "footer";
export type HeaderFooterAlign = "left" | "center" | "right";
export type HeaderFooterFieldKind = "PAGE" | "NUMPAGES" | "DATE";

export interface HeaderFooterParagraphSpec {
  text: string;
  align?: HeaderFooterAlign;
  bold?: boolean;
  italic?: boolean;
  colorHex?: string;
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const FIELD_TOKEN_RE = /(\{(?:PAGE|NUMPAGES|DATE)\})/g;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeHex6(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(cleaned) ? cleaned.toUpperCase() : null;
}

function buildRunPropsXml(spec: HeaderFooterParagraphSpec): string {
  const parts: string[] = [];
  if (spec.bold) parts.push("<w:b/>");
  if (spec.italic) parts.push("<w:i/>");
  const hex = normalizeHex6(spec.colorHex);
  if (hex) parts.push(`<w:color w:val="${hex}"/>`);
  return parts.length ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
}

function buildHeaderFooterParagraphXml(spec: HeaderFooterParagraphSpec): string {
  const pPr = spec.align && spec.align !== "left"
    ? `<w:pPr><w:jc w:val="${spec.align}"/></w:pPr>`
    : "";
  const rPr = buildRunPropsXml(spec);
  const segments = (spec.text ?? "").split(FIELD_TOKEN_RE).filter((seg) => seg.length > 0);
  if (segments.length === 0) {
    return `<w:p>${pPr}</w:p>`;
  }

  const runsXml = segments
    .map((seg) => {
      if (seg === "{PAGE}" || seg === "{NUMPAGES}" || seg === "{DATE}") {
        const instr = seg.slice(1, -1);
        const placeholder = instr === "DATE" ? "2026-01-01" : "1";
        return `<w:fldSimple w:instr=" ${instr} "><w:r>${rPr}<w:t>${placeholder}</w:t></w:r></w:fldSimple>`;
      }
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(seg)}</w:t></w:r>`;
    })
    .join("");

  return `<w:p>${pPr}${runsXml}</w:p>`;
}

/** 将多行文本拆分为页眉/页脚多段落规格。 */
export function parseHeaderFooterTextToSpecs(
  text: string,
  align: HeaderFooterAlign = "left",
): HeaderFooterParagraphSpec[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return lines.map((line) => ({ text: line, align }));
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-108, BR-ED-DATA-003-RB-ED-ED-EDIT-108
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=baseHeaderFooterXmlKindAndParagraphSpecs | out=updatedOoxmlHeaderFooterXml | does_not=write_disk_or_modify_body_xml
 */
export function patchHeaderFooterXml(
  baseXml: string | null,
  kind: HeaderFooterPartKind,
  paragraphs: readonly HeaderFooterParagraphSpec[],
): string {
  const rootTag = kind === "header" ? "w:hdr" : "w:ftr";
  const bodyXml = paragraphs.length
    ? paragraphs.map(buildHeaderFooterParagraphXml).join("")
    : "<w:p/>";

  if (baseXml) {
    const openMatch = new RegExp(`<${rootTag}\\b[^>]*>`).exec(baseXml);
    const closeIdx = baseXml.lastIndexOf(`</${rootTag}>`);
    if (openMatch && closeIdx > openMatch.index) {
      const prefix = baseXml.slice(0, openMatch.index + openMatch[0].length);
      const suffix = baseXml.slice(closeIdx);
      return `${prefix}${bodyXml}${suffix}`;
    }
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${rootTag} xmlns:w="${W_NS}">${bodyXml}</${rootTag}>`;
}
