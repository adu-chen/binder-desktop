/**
 * 渲染面契约 · DOM 基元
 *
 * 纯工具函数与选择器常量，无业务语义、无副作用。
 * 供各宿主契约共享，消除 pageGeometry / visualCapture 各自维护
 * 「页面容器选择器」所造成的双源漂移。
 */

/** 独立页面容器选择器（PPTX 幻灯片 / 只读分页预览 / 分页编辑器）。全仓唯一真源。 */
export const PAGE_NODE_SELECTOR =
  "[data-page-index], [data-pptx-stage='true'], .doc-page, .docx-page, .pptx-slide-canvas";

/** 连续流编辑面候选选择器（按优先级）。 */
export const EDITOR_SURFACE_SELECTORS = [
  ".editor-paper .ProseMirror",
  ".ProseMirror",
  ".editor-paper",
  ".ed-canvas",
] as const;

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-001
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=RawPathValue | out=NormalizedPath | does_not=own_decision
 */
export function normalizePath(path: string | null | undefined): string {
  if (!path) return "";
  return path.trim().replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-002
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=DomElement | out=HiddenElementBoolean | does_not=own_decision
 */
export function isHiddenElement(el: Element): boolean {
  if (el.closest?.('[aria-hidden="true"]')) return true;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
  }
  return false;
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-003
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=DomElement | out=ExplicitPageBreakBoolean | does_not=own_decision
 */
export function isExplicitPageBreakBefore(el: Element): boolean {
  const pb = el.getAttribute("data-page-break");
  if (pb === "before" || pb === "1") return true;
  const pbb = el.getAttribute("data-page-break-before");
  if (pbb === "1" || pbb === "before" || pbb === "true") return true;
  if (el.getAttribute("data-docx-page-break") === "1") return true;
  if (el.classList.contains("ed-page-break") || el.classList.contains("rm-page-break")) return true;
  const htmlEl = el as HTMLElement;
  if (htmlEl.style) {
    if (htmlEl.style.breakBefore === "page" || htmlEl.style.pageBreakBefore === "always") {
      return true;
    }
  }
  return false;
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-004
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=DomElement | out=CoverPageElementBoolean | does_not=own_decision
 */
export function isCoverPageElement(el: Element): boolean {
  if (el.classList.contains("ed-cover-page")) return true;
  if (el.getAttribute("data-node-type") === "coverPage") return true;
  if (el.hasAttribute("data-cover-page")) return true;
  return false;
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-005
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=DomElement | out=BlockIdOrNull | does_not=own_decision
 */
export function resolveBlockId(el: Element): string | null {
  const id = el.getAttribute("data-block-id");
  return id && id.trim() ? id.trim() : null;
}
