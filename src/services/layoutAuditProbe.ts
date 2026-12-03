/**
 * PI-AVW-02 · L2 渲染布局与样式体检探针（LayoutAuditReportV1）
 *
 * 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-AG-M-T-01（TERM-AG-025）：
 * 基于真实渲染 DOM 几何与计算样式采集页数、横向溢出、纵向截断、断链图片、
 * PPTX 元素越界/重叠与计算样式采样，纯只读、零副作用，纯文本模型亦可用。
 */

import { edStore } from "../store/edStore";
import { tabsStore } from "../store/tabsStore";

export type LayoutAuditIssueKind =
  | "horizontal_overflow"
  | "vertical_clip"
  | "orphan_line"
  | "broken_image"
  | "font_fallback"
  | "pptx_overlap"
  | "pptx_out_of_bounds";

export interface LayoutAuditIssue {
  kind: LayoutAuditIssueKind;
  pageIndex: number;
  elementId: string;
  severity: "warning" | "error";
  metrics: Record<string, number | string>;
}

export interface ComputedStyleSample {
  selector: string;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  color: string;
}

export interface LayoutAuditReportV1 {
  targetPath: string | null;
  format: string;
  pageCount: number;
  totalIssues: number;
  issuesTruncated: boolean;
  issues: LayoutAuditIssue[];
  computedStylesSample: ComputedStyleSample[];
}

const MAX_ISSUES = 40;
const MAX_STYLE_SAMPLES = 8;

function inferFormat(path: string | null): string {
  if (!path) return "unknown";
  const lower = path.toLowerCase();
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".pptx")) return "pptx";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".txt")) return "txt";
  return "other";
}

function resolveElementId(el: Element, fallbackIdx: number): string {
  return (
    el.getAttribute("data-block-id") ||
    el.getAttribute("data-object-id") ||
    el.getAttribute("id") ||
    `${el.tagName.toLowerCase()}#${fallbackIdx}`
  );
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlapX > 2 && overlapY > 2;
}

function normalizeAuditPath(path: string | null | undefined): string {
  if (!path) return "";
  return path.trim().replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");
}

/**
 * 校验 ui_audit_layout 请求的目标文档是否与当前前台激活标签一致。
 * 防止在目标文档未打开时扫描其他标签页的 DOM 并冠以目标文档名（跨文档误报）。
 */
export function checkLayoutAuditTargetActive(relPath?: string | null): {
  ok: boolean;
  activePath: string | null;
  requestedPath: string | null;
  reason?: string;
} {
  const tabsSnap = tabsStore.getSnapshot();
  const activeTab = tabsSnap.tabs.find((t) => t.id === tabsSnap.activeTabId) ?? null;
  const activePath = activeTab?.path ?? edStore.getSnapshot().activePath ?? null;
  const requestedNorm = normalizeAuditPath(relPath);
  if (!requestedNorm) {
    return { ok: true, activePath, requestedPath: null };
  }
  const activeNorm = normalizeAuditPath(activePath);
  if (!activeNorm) {
    return {
      ok: false,
      activePath: null,
      requestedPath: relPath?.trim() ?? null,
      reason: `当前工作台没有激活渲染的文档，无法对「${relPath?.trim()}」执行渲染布局体检；请先通过 ui.tabs.open 打开该文档后再体检。`,
    };
  }
  if (requestedNorm !== activeNorm) {
    return {
      ok: false,
      activePath,
      requestedPath: relPath?.trim() ?? null,
      reason: `目标文档「${relPath?.trim()}」当前未处于激活渲染状态（当前激活标签为「${activePath}」），拒绝跨文档误报；请先通过 ui.tabs.open 打开目标文档后再调用 ui_audit_layout，或省略 rel_path 以体检当前激活文档。`,
    };
  }
  return { ok: true, activePath, requestedPath: relPath?.trim() ?? null };
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-006
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * term_ref: TERM-AG-025
 * boundary: in=LayoutAuditOptions(relPath,pageRange,rootElement) | out=LayoutAuditReportV1(pageCount,boundedIssues,computedStylesSample) | does_not=mutate_dom_or_document_state
 */
export function runLayoutAudit(options?: {
  relPath?: string | null;
  pageRange?: [number, number] | null;
  root?: ParentNode | null;
}): LayoutAuditReportV1 {
  const tabsSnap = tabsStore.getSnapshot();
  const activeTab = tabsSnap.tabs.find((t) => t.id === tabsSnap.activeTabId) ?? null;
  const activePath = activeTab?.path ?? edStore.getSnapshot().activePath ?? null;
  const targetPath = options?.root
    ? options?.relPath ?? activePath
    : activePath ?? options?.relPath ?? null;
  const format = inferFormat(targetPath);

  const root: ParentNode | null =
    options?.root ??
    (typeof document !== "undefined"
      ? document.querySelector(".editor-paper .ProseMirror") ??
        document.querySelector(".ed-canvas") ??
        document.querySelector(".ProseMirror") ??
        document.querySelector(".prv-panel") ??
        document.querySelector("main") ??
        document.body
      : null);

  if (!root) {
    return {
      targetPath,
      format,
      pageCount: 0,
      totalIssues: 0,
      issuesTruncated: false,
      issues: [],
      computedStylesSample: [],
    };
  }

  const pageNodes = Array.from(
    root.querySelectorAll("[data-page-index], .doc-page, .pptx-slide-canvas, .docx-page"),
  );
  const containers: Element[] =
    pageNodes.length > 0
      ? pageNodes
      : root instanceof Element
        ? [root]
        : [];
  const pageCount = Math.max(pageNodes.length, containers.length > 0 ? 1 : 0);

  const [startPage, endPage] =
    Array.isArray(options?.pageRange) && options.pageRange.length === 2
      ? [Math.max(1, Number(options.pageRange[0]) || 1), Math.max(1, Number(options.pageRange[1]) || pageCount)]
      : [1, Math.max(1, pageCount)];

  const allIssues: LayoutAuditIssue[] = [];
  const styleSamples: ComputedStyleSample[] = [];
  const getStyle = typeof window !== "undefined" && typeof window.getComputedStyle === "function"
    ? window.getComputedStyle.bind(window)
    : null;

  containers.forEach((container, containerIdx) => {
    const pageIndex = containerIdx + 1;
    if (pageIndex < startPage || pageIndex > endPage) return;

    const containerRect = container.getBoundingClientRect();

    // 1. 检查横向溢出（表格 / 代码块 / 公式 / 块级元素）
    const blockCandidates = container.querySelectorAll(
      "table, pre, [data-block-id], .katex-display, .ed-callout",
    );
    blockCandidates.forEach((el, idx) => {
      const htmlEl = el as HTMLElement;
      const overflowPx = Math.round((htmlEl.scrollWidth || 0) - (htmlEl.clientWidth || 0));
      if (htmlEl.clientWidth > 0 && overflowPx > 2) {
        allIssues.push({
          kind: "horizontal_overflow",
          pageIndex,
          elementId: resolveElementId(el, idx),
          severity: overflowPx > 16 ? "error" : "warning",
          metrics: {
            overflowPx,
            scrollWidth: htmlEl.scrollWidth,
            clientWidth: htmlEl.clientWidth,
          },
        });
      }
      if (styleSamples.length < MAX_STYLE_SAMPLES && getStyle) {
        const cs = getStyle(el);
        styleSamples.push({
          selector: resolveElementId(el, idx),
          fontFamily: cs.fontFamily || "",
          fontSize: cs.fontSize || "",
          lineHeight: cs.lineHeight || "",
          color: cs.color || "",
        });
        // 字体回退检测（document.fonts.check 可用时）
        const primaryFont = (cs.fontFamily || "").split(",")[0]?.trim().replace(/^["']|["']$/g, "");
        if (
          primaryFont &&
          !/^(sans-serif|serif|monospace|system-ui|-apple-system)$/i.test(primaryFont) &&
          typeof document !== "undefined" &&
          document.fonts &&
          typeof document.fonts.check === "function" &&
          !document.fonts.check(`12px "${primaryFont}"`)
        ) {
          allIssues.push({
            kind: "font_fallback",
            pageIndex,
            elementId: resolveElementId(el, idx),
            severity: "warning",
            metrics: { requestedFont: primaryFont },
          });
        }
      }
      // 纵向截断检测（overflow hidden/clip 且内容高度超容器）
      const clipPx = Math.round((htmlEl.scrollHeight || 0) - (htmlEl.clientHeight || 0));
      if (htmlEl.clientHeight > 0 && clipPx > 2) {
        const oy = getStyle ? getStyle(el).overflowY : htmlEl.style?.overflowY;
        if (oy === "hidden" || oy === "clip") {
          allIssues.push({
            kind: "vertical_clip",
            pageIndex,
            elementId: resolveElementId(el, idx),
            severity: clipPx > 16 ? "error" : "warning",
            metrics: { clipPx, scrollHeight: htmlEl.scrollHeight, clientHeight: htmlEl.clientHeight },
          });
        }
      }
    });

    // 多页分页孤行检测（页尾仅剩标题或极短孤行）
    if (pageNodes.length > 1 && pageIndex < pageCount) {
      const blocks = Array.from(container.querySelectorAll("h1, h2, h3, h4, p, [data-block-id]"))
        .filter((b) => (b.textContent || "").trim().length > 0);
      const lastBlock = blocks[blocks.length - 1];
      if (lastBlock) {
        const tag = lastBlock.tagName.toLowerCase();
        const textLen = (lastBlock.textContent || "").trim().length;
        if (/^h[1-4]$/.test(tag) || (tag === "p" && textLen > 0 && textLen <= 18)) {
          allIssues.push({
            kind: "orphan_line",
            pageIndex,
            elementId: resolveElementId(lastBlock, blocks.length - 1),
            severity: "warning",
            metrics: { tag, textLen },
          });
        }
      }
    }

    // 2. 检查断链图片
    container.querySelectorAll("img").forEach((img, idx) => {
      const htmlImg = img as HTMLImageElement;
      if (htmlImg.complete && htmlImg.naturalWidth === 0) {
        allIssues.push({
          kind: "broken_image",
          pageIndex,
          elementId: resolveElementId(img, idx),
          severity: "error",
          metrics: { src: htmlImg.getAttribute("src") ?? "" },
        });
      }
    });

    // 3. 检查 PPTX 幻灯片对象越界与两两重叠
    const slideObjects = Array.from(container.querySelectorAll("[data-pptx-object], [data-object-id]"));
    if (slideObjects.length > 0 && containerRect.width > 0 && containerRect.height > 0) {
      const rects = slideObjects.map((el) => ({
        id: resolveElementId(el, 0),
        rect: el.getBoundingClientRect(),
      }));
      for (const item of rects) {
        const outRight = Math.round(item.rect.right - containerRect.right);
        const outBottom = Math.round(item.rect.bottom - containerRect.bottom);
        const outLeft = Math.round(containerRect.left - item.rect.left);
        const outTop = Math.round(containerRect.top - item.rect.top);
        if (outRight > 2 || outBottom > 2 || outLeft > 2 || outTop > 2) {
          allIssues.push({
            kind: "pptx_out_of_bounds",
            pageIndex,
            elementId: item.id,
            severity: "error",
            metrics: { outLeft, outTop, outRight, outBottom },
          });
        }
      }
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          if (rectsOverlap(rects[i].rect, rects[j].rect)) {
            allIssues.push({
              kind: "pptx_overlap",
              pageIndex,
              elementId: `${rects[i].id}<->${rects[j].id}`,
              severity: "warning",
              metrics: { pair: `${rects[i].id},${rects[j].id}` },
            });
          }
        }
      }
    }
  });

  return {
    targetPath,
    format,
    pageCount,
    totalIssues: allIssues.length,
    issuesTruncated: allIssues.length > MAX_ISSUES,
    issues: allIssues.slice(0, MAX_ISSUES),
    computedStylesSample: styleSamples,
  };
}
