import {
  resolvePageNumberSlot,
  type PageNumberRule,
  type PageObjectParagraph,
  type PageObjectRun,
} from "../documentLayout/semantics";

/**
 * 富内容页眉/页脚多段落与内置域 OOXML 补丁引擎（DOCX 2.0 Phase 4b）。
 * 支持多段文本、对齐方式、基础字体样式以及 {PAGE} / {NUMPAGES} / {DATE} 简单域，
 * 以及独立富文本子编辑器产出的逐 Run 字体/字号/颜色/下划线与制表位分栏（左/中/右）。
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
  /** 可选分隔线（页眉下边框 / 页脚上边框），写回 OOXML `<w:pBdr>`。 */
  borderRule?: "bottom" | "top";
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
  const pPrParts: string[] = [];
  if (spec.align && spec.align !== "left") {
    pPrParts.push(`<w:jc w:val="${spec.align}"/>`);
  }
  if (spec.borderRule === "bottom" || spec.borderRule === "top") {
    pPrParts.push(`<w:pBdr><w:${spec.borderRule} w:val="single" w:sz="6" w:space="4" w:color="94A3B8"/></w:pBdr>`);
  }
  const pPr = pPrParts.length ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : "";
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

/** 将多行文本拆分为页眉/页脚多段落规格（可选透传粗斜体、颜色与分隔线）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-506
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=HeaderFooterPlainText | out=HeaderFooterSpecList | does_not=own_decision
 */
export function parseHeaderFooterTextToSpecs(
  text: string,
  align: HeaderFooterAlign = "left",
  style?: { bold?: boolean; italic?: boolean; colorHex?: string | null; borderRule?: "bottom" | "top" },
): HeaderFooterParagraphSpec[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return lines.map((line, index) => ({
    text: line,
    align,
    ...(style?.bold ? { bold: true } : {}),
    ...(style?.italic ? { italic: true } : {}),
    ...(style?.colorHex ? { colorHex: style.colorHex } : {}),
    ...(style?.borderRule && index === (style.borderRule === "top" ? 0 : lines.length - 1)
      ? { borderRule: style.borderRule }
      : {}),
  }));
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

function buildRichRunPropsXml(run: PageObjectRun): string {
  const parts: string[] = [];
  if (run.fontFamily) {
    const fam = escapeXml(run.fontFamily.replace(/['"]/g, "").split(",")[0].trim());
    if (fam) {
      parts.push(`<w:rFonts w:ascii="${fam}" w:hAnsi="${fam}" w:eastAsia="${fam}"/>`);
    }
  }
  if (run.bold) parts.push("<w:b/>");
  if (run.italic) parts.push("<w:i/>");
  if (run.underline) parts.push('<w:u w:val="single"/>');
  const hex = normalizeHex6(run.colorHex ?? undefined);
  if (hex) parts.push(`<w:color w:val="${hex}"/>`);
  if (run.fontSizePt && Number.isFinite(run.fontSizePt) && run.fontSizePt > 0) {
    const halfPt = Math.round(run.fontSizePt * 2);
    parts.push(`<w:sz w:val="${halfPt}"/><w:szCs w:val="${halfPt}"/>`);
  }
  return parts.length ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
}

function buildRichParagraphXml(
  para: PageObjectParagraph,
  borderRule?: "bottom" | "top",
): string {
  const pPrParts: string[] = [];
  const hasTabs = para.runs.some((r) => r.tab);
  if (hasTabs) {
    const tabCount = para.runs.filter((r) => r.tab).length;
    if (tabCount === 1) {
      pPrParts.push('<w:tabs><w:tab w:val="right" w:pos="9072"/></w:tabs>');
    } else {
      pPrParts.push('<w:tabs><w:tab w:val="center" w:pos="4536"/><w:tab w:val="right" w:pos="9072"/></w:tabs>');
    }
  } else if (para.align && para.align !== "left") {
    const jc = para.align === "justify" ? "both" : para.align;
    pPrParts.push(`<w:jc w:val="${escapeXml(jc)}"/>`);
  }
  if (borderRule === "bottom" || borderRule === "top") {
    pPrParts.push(`<w:pBdr><w:${borderRule} w:val="single" w:sz="6" w:space="4" w:color="94A3B8"/></w:pBdr>`);
  }
  const pPr = pPrParts.length ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : "";
  const runsXml = para.runs
    .map((run) => {
      if (run.tab) return "<w:r><w:tab/></w:r>";
      const rPr = buildRichRunPropsXml(run);
      if (run.field === "page" || run.field === "totalPages" || run.field === "date") {
        const instr = run.field === "page" ? "PAGE" : run.field === "totalPages" ? "NUMPAGES" : "DATE";
        const placeholder = run.field === "date" ? "2026-01-01" : "1";
        return `<w:fldSimple w:instr=" ${instr} "><w:r>${rPr}<w:t>${placeholder}</w:t></w:r></w:fldSimple>`;
      }
      if (!run.text) return "";
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
    })
    .join("");
  return `<w:p>${pPr}${runsXml}</w:p>`;
}

/** 将独立富文本子编辑器产出的 PageObjectParagraph[] 写回 OOXML 页眉/页脚 XML（支持逐 Run 字体/字号/颜色与 Tab 分栏）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-505
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=BaseHeaderXmlAndRichParagraphs | out=PatchedHeaderFooterXml | does_not=own_decision
 */
export function patchHeaderFooterXmlFromRichParagraphs(
  baseXml: string | null,
  kind: HeaderFooterPartKind,
  paragraphs: readonly PageObjectParagraph[],
  borderRule?: "bottom" | "top",
): string {
  const rootTag = kind === "header" ? "w:hdr" : "w:ftr";
  const bodyXml = paragraphs.length
    ? paragraphs
        .map((p, idx) =>
          buildRichParagraphXml(
            p,
            borderRule && idx === (borderRule === "top" ? 0 : paragraphs.length - 1) ? borderRule : undefined,
          ),
        )
        .join("")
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

/**
 * 将「页眉/页脚富文本正文」与「独立页码规则层」编译合成对应变体（default / even / first）的标准段落数组，
 * 供写入 word/footer1.xml、word/footerEven.xml、word/footerFirst.xml（及 header 对应部件）。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-504
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=BaseParagraphsAndPageNumberRule | out=PageObjectParagraphList | does_not=own_decision
 */
export function composeHeaderFooterParagraphsWithPageNumberRule(
  baseParagraphs: readonly PageObjectParagraph[],
  rule: PageNumberRule | null | undefined,
  variant: "default" | "even" | "first",
  zone: "header" | "footer",
): PageObjectParagraph[] {
  const cloned: PageObjectParagraph[] = baseParagraphs.map((p) => ({
    align: p.align,
    runs: p.runs.map((r) => ({ ...r })),
  }));
  const slot = resolvePageNumberSlot(rule, {
    pageNumber: variant === "even" ? 2 : 1,
    isFirstPage: variant === "first",
  });
  if (!slot || slot.zone !== zone || !rule) {
    return cloned;
  }

  const st = rule.style;
  const numRuns: PageObjectRun[] = (rule.template || "{PAGE}")
    .split(FIELD_TOKEN_RE)
    .filter((seg) => seg.length > 0)
    .map((seg) => {
      const baseStyle: Pick<PageObjectRun, "bold" | "italic" | "fontFamily" | "fontSizePt" | "colorHex"> = {
        bold: Boolean(st?.bold),
        italic: Boolean(st?.italic),
        ...(st?.fontFamily ? { fontFamily: st.fontFamily } : {}),
        ...(st?.fontSizePt && Number.isFinite(st.fontSizePt) ? { fontSizePt: st.fontSizePt } : {}),
        ...(st?.colorHex ? { colorHex: st.colorHex } : {}),
      };
      if (seg === "{PAGE}") return { text: "", field: "page" as const, ...baseStyle };
      if (seg === "{NUMPAGES}") return { text: "", field: "totalPages" as const, ...baseStyle };
      if (seg === "{DATE}") return { text: "", field: "date" as const, ...baseStyle };
      return { text: seg, ...baseStyle };
    });

  const hasContent = cloned.some((p) => p.runs.some((r) => Boolean(r.field || r.text.trim())));
  if (!hasContent) {
    return [{ align: slot.align, runs: numRuns }];
  }

  if (slot.separateLine) {
    return [...cloned, { align: slot.align, runs: numRuns }];
  }

  const first = cloned[0];
  const rest = cloned.slice(1);
  if (slot.align === "left") {
    return [{ align: "left", runs: [...numRuns, { text: "\t", bold: false, italic: false, tab: true }, ...first.runs] }, ...rest];
  }
  if (slot.align === "right") {
    return [{ align: "left", runs: [...first.runs, { text: "\t", bold: false, italic: false, tab: true }, ...numRuns] }, ...rest];
  }
  return [
    {
      align: "left",
      runs: [
        ...first.runs,
        { text: "\t", bold: false, italic: false, tab: true },
        ...numRuns,
        { text: "\t", bold: false, italic: false, tab: true },
      ],
    },
    ...rest,
  ];
}
