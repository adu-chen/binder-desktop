import { PAGE_MARK, TOTAL_PAGES_MARK } from "../docxEngine/types";
import { formatPageNumber } from "./semantics";
import { resolveDocxFontStack } from "./fonts";
import type {
  DocumentLayoutMetadata,
  HeaderFooterContent,
  HeaderFooterVariants,
  PageNumberRule,
  ResolvedPageNumberSlot,
} from "./semantics";
export interface PartHeights {
  header: number;
  footer: number;
}
export type PageObjectHeights = Record<keyof HeaderFooterVariants, PartHeights>;
function expandHeaderFooterTokens(raw: string, pageNumber: string, totalPages: number): string {
  const today = new Date().toISOString().slice(0, 10);
  return raw
    .split(PAGE_MARK).join(pageNumber)
    .split(TOTAL_PAGES_MARK).join(String(totalPages))
    .replace(/\{PAGE\}/g, pageNumber)
    .replace(/\{NUMPAGES\}/g, String(totalPages))
    .replace(/\{DATE\}/g, today);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-373
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=HeaderFooterContentAndPageNumber | out=PopulatedPageObjectElement | effect=dom | does_not=dirtyDocumentModel
 */
export function populatePageObject(
  target: HTMLElement,
  part: HeaderFooterContent,
  pageNumber: string,
  totalPages: number,
  kind?: "header" | "footer",
): void {
  if (part.align) target.style.textAlign = part.align;
  if (part.bold) target.style.fontWeight = "600";
  if (part.italic) target.style.fontStyle = "italic";
  if (part.colorHex) target.style.color = part.colorHex;
  if (part.borderRule) {
    if (kind === "footer") {
      target.style.borderTop = "1px solid #94A3B8";
      target.style.paddingTop = "4px";
    } else {
      target.style.borderBottom = "1px solid #94A3B8";
      target.style.paddingBottom = "4px";
    }
  }
  if (!part.paragraphs) {
    const hasPageToken = part.text.includes(PAGE_MARK) || part.text.includes("{PAGE}");
    target.textContent =
      expandHeaderFooterTokens(part.text, pageNumber, totalPages) +
      (part.pageNumber && !hasPageToken ? ` ${pageNumber}` : "");
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const renderRunSpan = (run: NonNullable<HeaderFooterContent["paragraphs"]>[number]["runs"][number]): HTMLSpanElement => {
    const span = document.createElement("span");
    if (run.bold || part.bold) span.style.fontWeight = "700";
    if (run.italic || part.italic) span.style.fontStyle = "italic";
    if (run.underline) span.style.textDecoration = "underline";
    if (run.fontFamily) span.style.fontFamily = run.fontFamily;
    if (run.fontSizePt && Number.isFinite(run.fontSizePt)) span.style.fontSize = `${run.fontSizePt}pt`;
    const color = run.colorHex ?? part.colorHex;
    if (color) span.style.color = color.startsWith("#") ? color : `#${color}`;
    span.textContent =
      run.field === "page"
        ? pageNumber
        : run.field === "totalPages"
          ? String(totalPages)
          : run.field === "date"
            ? today
            : expandHeaderFooterTokens(run.text, pageNumber, totalPages);
    return span;
  };

  for (const paragraph of part.paragraphs) {
    const line = document.createElement("div");
    line.style.width = "100%";
    const hasTabs = paragraph.runs.some((r) => r.tab);
    if (hasTabs) {
      // 含制表位分栏符：2 段自动左/右两端对齐，3 段自动左/中/右三栏分布
      const segments: Array<typeof paragraph.runs> = [[]];
      for (const run of paragraph.runs) {
        if (run.tab) {
          segments.push([]);
        } else {
          segments[segments.length - 1].push(run);
        }
      }
      line.style.display = "flex";
      line.style.alignItems = "baseline";
      line.style.justifyContent = "space-between";
      line.style.gap = "8px";
      segments.forEach((segRuns, segIdx) => {
        const segEl = document.createElement("span");
        segEl.style.display = "inline-block";
        if (segments.length === 3 && segIdx === 1) {
          segEl.style.textAlign = "center";
          segEl.style.flex = "1";
        } else if (segIdx === segments.length - 1) {
          segEl.style.textAlign = "right";
        } else {
          segEl.style.textAlign = "left";
        }
        for (const run of segRuns) segEl.append(renderRunSpan(run));
        line.append(segEl);
      });
    } else {
      line.style.display = "block";
      const rawAlign = paragraph.align ?? part.align ?? "center";
      line.style.textAlign =
        rawAlign === "both" || rawAlign === "distribute" ? "justify" : rawAlign;
      if (paragraph.runs.length === 0) {
        line.innerHTML = "&nbsp;";
      } else {
        for (const run of paragraph.runs) {
          line.append(renderRunSpan(run));
        }
      }
    }
    target.append(line);
  }
}

/**
 * 独立页码规则层渲染器：与页眉/页脚富文本正文完全解耦。
 * - 自动按奇偶页镜像（外侧/内侧）或固定位置渲染，不覆盖已有正文；
 * - 若同区域已有正文，自动采用 Flex 两端避让（左文右码 / 左码右文）或独立底行居中；
 * - 页码独立应用自身的字体、字号、粗斜与颜色。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-372
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=PageNumberStripAndRule | out=StripWithAutoPageNumber | effect=dom | does_not=dirtyDocumentModel
 */
export function appendAutoPageNumberToStrip(
  strip: HTMLElement,
  rule: PageNumberRule,
  slot: ResolvedPageNumberSlot,
  pageNumber: string,
  totalPages: number,
): void {
  const numEl = document.createElement("span");
  numEl.className = "ed-auto-pagenum";
  numEl.dataset.autoPageNum = "1";
  numEl.style.whiteSpace = "nowrap";
  numEl.style.flexShrink = "0";
  const st = rule.style;
  if (st?.fontFamily) numEl.style.fontFamily = st.fontFamily;
  if (st?.fontSizePt && Number.isFinite(st.fontSizePt)) numEl.style.fontSize = `${st.fontSizePt}pt`;
  if (st?.bold) numEl.style.fontWeight = "700";
  if (st?.italic) numEl.style.fontStyle = "italic";
  if (st?.colorHex) numEl.style.color = st.colorHex.startsWith("#") ? st.colorHex : `#${st.colorHex}`;
  numEl.textContent = expandHeaderFooterTokens(rule.template || "{PAGE}", pageNumber, totalPages);

  const hasContent = Boolean(strip.textContent?.trim());
  if (!hasContent) {
    strip.textContent = "";
    const wrap = document.createElement("div");
    wrap.style.width = "100%";
    wrap.style.textAlign = slot.align;
    wrap.append(numEl);
    strip.append(wrap);
    return;
  }

  if (slot.separateLine) {
    const line = document.createElement("div");
    line.className = "ed-auto-pagenum-line";
    line.style.width = "100%";
    line.style.textAlign = slot.align;
    line.style.marginTop = "2px";
    line.append(numEl);
    strip.append(line);
    return;
  }

  // 同行已有正文：把现有正文包入弹性容器，与独立页码槽位自动分栏避让（支持左文右码 / 左码右文 / 居中）
  const existingNodes = Array.from(strip.childNodes);
  const contentWrap = document.createElement("div");
  contentWrap.className = "ed-hf-content-slot";
  contentWrap.style.flex = "1 1 auto";
  contentWrap.style.minWidth = "0";
  for (const n of existingNodes) contentWrap.append(n);

  const row = document.createElement("div");
  row.className = "ed-hf-split-row";
  row.style.display = "flex";
  row.style.alignItems = "baseline";
  row.style.justifyContent = "space-between";
  row.style.gap = "12px";
  row.style.width = "100%";

  if (slot.align === "left") {
    contentWrap.style.textAlign = "right";
    row.append(numEl, contentWrap);
  } else if (slot.align === "right") {
    contentWrap.style.textAlign = "left";
    row.append(contentWrap, numEl);
  } else {
    // 居中页码且已有正文时，正文置左，页码居中，右侧占位对称
    contentWrap.style.textAlign = "left";
    const spacer = document.createElement("span");
    spacer.style.flex = "1 1 0";
    numEl.style.textAlign = "center";
    row.append(contentWrap, numEl, spacer);
  }
  strip.append(row);
}

/** Measure actual supported page objects at 100%; never estimate from character count. */
/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-035
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=sectionPageObjectVariants | out=unscaledMeasuredVariantHeights | does_not=write_logical_state
 */
export function measurePageObjects(
  metadata: DocumentLayoutMetadata,
  render?: (part: HeaderFooterContent, kind: "header" | "footer", number: string, total: number) => string,
  previousPages?: Array<{section: number; number: number}>,
): PageObjectHeights[] {
  const total = previousPages?.length ?? 1;
  return metadata.sections.map((section, index) => {
    const values = {} as PageObjectHeights;
    for (const variant of ["default", "first", "even"] as const) {
      values[variant] = { header: 0, footer: 0 };
      for (const kind of ["header", "footer"] as const) {
        const part = (kind === "header" ? section.headers : section.footers)[
          variant
        ];
        if (!part || typeof document === "undefined") continue;
        const el = document.createElement("div");
        const width =
          section.pageWidth / 15 -
          ((section.settings.marginLeftMm + section.settings.marginRightMm) *
            96) /
            25.4;
        Object.assign(el.style, {
          position: "fixed",
          left: "-20000px",
          top: "0",
          visibility: "hidden",
          width: `${width}px`,
          font: `9pt/1.35 ${resolveDocxFontStack(metadata.typography?.fontFamily).fontFamily}`,
          whiteSpace: "pre-wrap",
        });
        const sectionNumbers = previousPages?.filter(page => page.section === index).map(page => page.number) ?? [];
        const start = sectionNumbers[0] ?? section.pageNumberStart ?? 1;
        const last = sectionNumbers[sectionNumbers.length - 1] ?? start;
        // Check both ends of the range and its largest formatted representation.
        const numbers = (variant === "first" ? [start] : [start, last, ...sectionNumbers]).map(n =>
          formatPageNumber(n, section.pageNumberFormat));
        const sample = numbers.reduce((longest, current) => current.length > longest.length ? current : longest, numbers[0]);
        document.body.append(el);
        try {
          for (const number of new Set([numbers[0], sample, numbers[numbers.length - 1]])) {
            el.replaceChildren();
            if (render) el.innerHTML = render(part, kind, number, total);
            else populatePageObject(el, part, number, total);
            values[variant][kind] = Math.max(values[variant][kind], el.getBoundingClientRect().height);
          }
        } finally {
          el.remove();
        }
      }
    }
    return values;
  });
}
