import { PAGE_MARK, TOTAL_PAGES_MARK } from "../docxEngine/types";
import { formatPageNumber } from "./semantics";
import { resolveDocxFontStack } from "./fonts";
import type {
  DocumentLayoutMetadata,
  HeaderFooterContent,
  HeaderFooterVariants,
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
  for (const paragraph of part.paragraphs) {
    const line = document.createElement("span");
    line.style.display = "block";
    line.style.textAlign =
      part.align ??
      (paragraph.align === "both" || paragraph.align === "distribute" ? "justify" : paragraph.align ?? "center");
    for (const run of paragraph.runs) {
      const span = document.createElement("span");
      span.style.fontWeight = (part.bold || run.bold) ? "bold" : "";
      span.style.fontStyle = (part.italic || run.italic) ? "italic" : "";
      if (part.colorHex) span.style.color = part.colorHex;
      span.textContent =
        run.field === "page"
          ? pageNumber
          : run.field === "totalPages"
            ? String(totalPages)
            : expandHeaderFooterTokens(run.text, pageNumber, totalPages);
      line.append(span);
    }
    target.append(line);
  }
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
