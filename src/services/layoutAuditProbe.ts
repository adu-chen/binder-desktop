/**
 * PI-AVW-02 / 契约二 · L2 渲染布局与样式体检探针（LayoutAuditReportV1）
 *
 * 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-AG-M-T-01（TERM-AG-025）：
 * 基于统一分页几何真源（`pageGeometry.ts`）与真实渲染 DOM 计算样式，纯只读采集：
 * - 与编辑器 / `docx_inspect` 一致的真实 `pageCount` 与块级页码归属；
 * - 全篇客观版式缺陷：横向溢出、纵向截断、空封面/空标题、异常紧凑行高（<1.2x）、
 *   字体回退（含默认宋体兜底栈检测）、多页孤行、断链图片、PPTX 越界/重叠；
 * - 按语义角色分层的代表性计算样式采样（穿透行内 `<span>` 真实生效的 `span.format` 颜色/字号/字体）。
 *
 * 严格遵守契约二：本探针只吐客观事实与覆盖元数据，不替上层状态机做通过裁决。
 */

import { edStore } from "../store/edStore";
import { tabsStore } from "../store/tabsStore";
import { resolveDocumentPageGeometry, type PaginationSource } from "./pageGeometry";
import type { HtmlProbeReportV2 } from "../htmlUde";

export type LayoutAuditIssueKind =
  | "horizontal_overflow"
  | "vertical_clip"
  | "orphan_line"
  | "broken_image"
  | "font_fallback"
  | "empty_cover_slot"
  | "empty_heading"
  | "cramped_line_height"
  | "pptx_overlap"
  | "pptx_out_of_bounds"
  | "html_overlap"
  | "html_runtime_error"
  | "html_empty_state";

export interface LayoutAuditIssue {
  kind: LayoutAuditIssueKind;
  pageIndex: number;
  elementId: string;
  severity: "warning" | "error";
  metrics: Record<string, number | string>;
}

export interface ComputedStyleSample {
  selector: string;
  role?: string;
  pageIndex?: number;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  color: string;
  blockColor?: string;
}

export interface LayoutAuditReportV1 {
  targetPath: string | null;
  format: string;
  pageCount: number;
  paginationSource: PaginationSource;
  scannedBlockCount: number;
  degradedReasons: string[];
  totalIssues: number;
  issuesTruncated: boolean;
  issues: LayoutAuditIssue[];
  computedStylesSample: ComputedStyleSample[];
}

const MAX_ISSUES = 40;
const MAX_STYLE_SAMPLES = 24;
const LEGACY_SONGTI_FONT_RE = /^(?:宋体|SimSun|Songti SC|STSong|NSimSun)$/i;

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

/**
 * 通用只读预览外壳（`.prv-panel`）可承载真实内容的格式：这些格式在外壳内仍会被正常审计，
 * 不得短路。其余格式（pdf / epub / 媒体 / 未知二进制）只能看到外壳，必须显式降级。
 */
const PREVIEW_SHELL_AUDITABLE_FORMATS = new Set(["docx", "pptx", "html", "markdown", "txt"]);

/** 仅用于降级标记的可读格式名（不改变 `format` 字段既有取值，避免回归）。 */
function resolveShellFormatLabel(path: string | null): string {
  const fmt = inferFormat(path);
  if (fmt !== "other") return fmt;
  const ext = (path ?? "").toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "epub") return "epub";
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "svg"].includes(ext)) return "image";
  if (["mp4", "webm", "mov", "m4v"].includes(ext)) return "video";
  if (["mp3", "wav", "m4a", "aac", "flac", "ogg"].includes(ext)) return "audio";
  return ext ? `binary_${ext}` : "unknown";
}

function isPreviewShellRoot(root: ParentNode | null): boolean {
  if (!(root instanceof Element)) return false;
  if (root.classList.contains("prv-panel")) return true;
  return Boolean(root.closest?.(".prv-panel"));
}

/** XLSX 为 Canvas 渲染面，L2 无法体检；统一产出带降级标记的诚实报告（供契约与直调共用同一真源）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-018
 * type:     QUERY
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-015
 * boundary: in=XlsxDegradedLayoutInput | out=LayoutAuditReport | does_not=own_db_truth | consumer=BR-SYS-DATA-015
 */
export function buildXlsxDegradedLayoutReport(targetPath: string | null): LayoutAuditReportV1 {
  return {
    targetPath,
    format: "xlsx",
    pageCount: 0,
    paginationSource: "virtual_page_slice",
    scannedBlockCount: 0,
    degradedReasons: ["FORMAT_CANVAS_REQUIRES_XLSX_LINT"],
    totalIssues: 0,
    issuesTruncated: false,
    issues: [],
    computedStylesSample: [],
  };
}

/** 通用预览外壳（PDF/EPUB/媒体/未知二进制）的诚实降级报告。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-019
 * type:     QUERY
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-015
 * boundary: in=PreviewShellLayoutInput | out=LayoutAuditReport | does_not=own_db_truth | consumer=BR-SYS-DATA-015
 */
export function buildPreviewShellLayoutReport(
  targetPath: string | null,
  format: string,
): LayoutAuditReportV1 {
  return {
    targetPath,
    format,
    pageCount: 0,
    paginationSource: "virtual_page_slice",
    scannedBlockCount: 0,
    degradedReasons: [`PREVIEW_SHELL_ONLY:${format}`],
    totalIssues: 0,
    issuesTruncated: false,
    issues: [],
    computedStylesSample: [],
  };
}

function resolveElementId(el: Element, fallbackIdx: number): string {
  return (
    el.getAttribute("data-block-id") ||
    el.getAttribute("data-pptx-object") ||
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

function parsePx(value: string | null | undefined): number {
  if (!value) return 0;
  const match = /^([0-9]+(?:\.[0-9]+)?)px$/i.exec(value.trim());
  return match ? Number(match[1]) : 0;
}

/**
 * 穿透块级容器查找首个携带真实文本的行内元素（`<span>` / `<strong>` / `<em>` / `<a>`），
 * 使 L2 采样与行高/字体检测能真实反映 TipTap `span.format`（`textStyle` Mark）生效样式。
 */
function findEffectiveInlineTextEl(block: Element): Element | null {
  const inlineCandidates = block.querySelectorAll("span, strong, em, a, b, i, u");
  for (const node of Array.from(inlineCandidates)) {
    if ((node.textContent || "").trim().length > 0) {
      return node;
    }
  }
  return null;
}

function classifySampleRole(el: Element): string {
  if (
    el.classList.contains("ed-cover-page") ||
    el.getAttribute("data-node-type") === "coverPage" ||
    el.hasAttribute("data-cover-page")
  ) {
    return "cover";
  }
  const tag = el.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return "heading";
  if (el.classList.contains("ed-callout") || el.getAttribute("data-node-type") === "callout") {
    return "callout";
  }
  if (tag === "table" || el.closest("table")) return "table";
  if (tag === "pre") return "code";
  return "paragraph";
}

const COVER_CONTAINER_SELECTOR =
  ".ed-cover-page, [data-node-type='coverPage'], [data-type='cover-page'], [data-cover-page]";

function isCoverElement(el: Element): boolean {
  return (
    el.classList.contains("ed-cover-page") ||
    el.getAttribute("data-node-type") === "coverPage" ||
    el.getAttribute("data-type") === "cover-page" ||
    el.hasAttribute("data-cover-page")
  );
}

function isInsideCoverPage(el: Element): boolean {
  return isCoverElement(el) || Boolean(el.closest(COVER_CONTAINER_SELECTOR));
}

/**
 * 校验 ui_audit_layout 请求的目标文档是否与当前前台激活标签一致。
 * 防止在目标文档未打开时扫描其他标签页的 DOM 并冠以目标文档名（跨文档误报）。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-015-QUERY-SYS-IPC-CALL-020
 * type:     QUERY
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-015
 * boundary: in=LayoutAuditTarget | out=TargetActiveBoolean | does_not=own_db_truth | consumer=BR-SYS-DATA-015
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
      paginationSource: "virtual_page_slice",
      scannedBlockCount: 0,
      degradedReasons: ["NO_RENDER_ROOT"],
      totalIssues: 0,
      issuesTruncated: false,
      issues: [],
      computedStylesSample: [],
    };
  }

  // EMB-1-1（P0-1）：消灭「无降级标记的空绿报告」。
  // 1) XLSX 为 Canvas 渲染面，通用 DOM 块扫描必然命中 0 节点；此前会返回
  //    `scannedBlockCount:0 / totalIssues:0 / degradedReasons:[]` 的假通过，
  //    主动误导模型。此处显式降级并指向真实诊断工具。
  // 2) 通用预览外壳（PDF / EPUB / 媒体 / 未知二进制）由 `.prv-panel` 承载，
  //    扫外壳无溢出不代表文档排版通过，必须标记 `PREVIEW_SHELL_ONLY:<format>`。
  if (format === "xlsx") return buildXlsxDegradedLayoutReport(targetPath);

  if (isPreviewShellRoot(root) && !PREVIEW_SHELL_AUDITABLE_FORMATS.has(format)) {
    return buildPreviewShellLayoutReport(targetPath, resolveShellFormatLabel(targetPath));
  }

  const geom = resolveDocumentPageGeometry({
    relPath: targetPath,
    root,
    preferDomOnly: Boolean(options?.root),
  });
  const pageCount = Math.max(geom.pageCount, root instanceof Element ? 1 : 0);

  const [startPage, endPage] =
    Array.isArray(options?.pageRange) && options.pageRange.length === 2
      ? [
          Math.max(1, Number(options.pageRange[0]) || 1),
          Math.max(1, Number(options.pageRange[1]) || pageCount),
        ]
      : [1, Math.max(1, pageCount)];

  const allIssues: LayoutAuditIssue[] = [];
  const getStyle =
    typeof window !== "undefined" && typeof window.getComputedStyle === "function"
      ? window.getComputedStyle.bind(window)
      : null;

  const dedicatedContainers = geom.slices
    .map((s) => s.element)
    .filter((el): el is Element => Boolean(el));
  const containers: Element[] =
    dedicatedContainers.length > 0
      ? dedicatedContainers
      : root instanceof Element
        ? [root]
        : [];

  const rootRect = root instanceof Element ? root.getBoundingClientRect() : null;
  const resolvePageForElement = (el: Element, containerPageIndex: number): number => {
    if (dedicatedContainers.length > 0) return containerPageIndex;
    const ownId = el.getAttribute("data-block-id")?.trim();
    if (ownId && geom.blockPageMap.has(ownId)) {
      return geom.blockPageMap.get(ownId)!;
    }
    const ancestorBlock = el.closest("[data-block-id]");
    const ancestorId = ancestorBlock?.getAttribute("data-block-id")?.trim();
    if (ancestorId && geom.blockPageMap.has(ancestorId)) {
      return geom.blockPageMap.get(ancestorId)!;
    }
    if (rootRect && rootRect.height > 0 && geom.slices.length > 1) {
      const r = el.getBoundingClientRect();
      const relTop = Math.max(0, r.top - rootRect.top);
      for (let i = geom.slices.length - 1; i >= 0; i -= 1) {
        if (relTop >= geom.slices[i].topOffsetPx - 4) {
          return geom.slices[i].pageIndex;
        }
      }
    }
    return containerPageIndex;
  };

  let scannedBlockCount = 0;
  const seenFontFallbackKeys = new Set<string>();
  const sampleBuckets: Record<string, ComputedStyleSample[]> = {
    cover: [],
    heading: [],
    callout: [],
    paragraph: [],
    table: [],
    code: [],
  };
  const blocksByPage = new Map<number, Element[]>();

  containers.forEach((container, containerIdx) => {
    const containerPageIndex = containerIdx + 1;
    if (dedicatedContainers.length > 0 && (containerPageIndex < startPage || containerPageIndex > endPage)) {
      return;
    }

    const containerRect = container.getBoundingClientRect();

    // 1. 全量扫描块级候选节点（检测与采样彻底解耦）
    const blockCandidates = container.querySelectorAll(
      "h1, h2, h3, h4, h5, h6, p, table, pre, [data-block-id], .katex-display, .ed-callout, .ed-cover-page, [data-node-type='coverPage']",
    );
    const seenEls = new Set<Element>();
    const overflowingTables = new Set<Element>();

    blockCandidates.forEach((el, idx) => {
      if (seenEls.has(el) || Boolean(el.closest(".ed-table-page-seam, .rm-page-gap"))) return;
      seenEls.add(el);

      const pageIndex = resolvePageForElement(el, containerPageIndex);
      if (pageIndex < startPage || pageIndex > endPage) return;

      scannedBlockCount += 1;
      const htmlEl = el as HTMLElement;
      const elementId = resolveElementId(el, idx);
      const tag = el.tagName.toLowerCase();
      const text = (el.textContent || "").trim();

      if (text.length > 0 && (/^h[1-6]$/.test(tag) || tag === "p" || el.hasAttribute("data-block-id"))) {
        const list = blocksByPage.get(pageIndex) ?? [];
        list.push(el);
        blocksByPage.set(pageIndex, list);
      }

      // 1a. 横向溢出检测
      // - 表格及表元受边框/亚像素舍入影响易出现 4–8px 微小差异，容差放宽至 8px（普通块保持 2px）；
      // - 若父 <table> 已检出横向溢出，则表内子单元格不再重复刷屏同源 horizontal_overflow（单表 1 条）；
      //   若父表未溢出但单个表元真实超宽 (>8px)，仍精确上报该表元。
      const parentTable = tag !== "table" ? el.closest("table") : null;
      const isTableOrCell = tag === "table" || Boolean(parentTable);
      const overflowThreshold = isTableOrCell ? 8 : 2;
      let effectiveScrollWidth = htmlEl.scrollWidth || 0;
      if (tag === "table" && el.querySelector("tr.ed-table-page-seam")) {
        // 跨页表格内由 PaginationExtension 注入的 tr.ed-table-page-seam 携带通栏出血分页条（向右侧出血页边距 96px），
        // 会直接污染 table.scrollWidth 导致恒定 +96px 假溢出；改用非分页缝真实数据行的最大宽度衡量真实表格溢出。
        const realRows = Array.from((el as HTMLTableElement).rows || []).filter(
          (row) => !row.classList.contains("ed-table-page-seam"),
        );
        if (realRows.length > 0) {
          let maxRealRowWidth = 0;
          for (const row of realRows) {
            const rw = row.scrollWidth || row.clientWidth || 0;
            if (rw > maxRealRowWidth) maxRealRowWidth = rw;
          }
          effectiveScrollWidth = maxRealRowWidth;
        }
      } else if (tag !== "table" && el.querySelector(".rm-page-gap")) {
        // 跨页 Callout / blockquote / 列表 / 段落内部由 PaginationExtension 注入的 .rm-page-gap 同样向右侧出血 96px，
        // 导致容器 scrollWidth 恒等于 clientWidth + 96；改用排除 .rm-page-gap 后的真实内容子节点最大宽度衡量溢出。
        let maxRealChildWidth = 0;
        const inspectChildren = (parent: Element) => {
          for (const child of Array.from(parent.children)) {
            if (child.classList.contains("rm-page-gap")) continue;
            if (child.querySelector(".rm-page-gap")) {
              inspectChildren(child);
              continue;
            }
            const childHtml = child as HTMLElement;
            const cw = childHtml.scrollWidth || childHtml.clientWidth || 0;
            if (cw > maxRealChildWidth) maxRealChildWidth = cw;
          }
        };
        inspectChildren(el);
        effectiveScrollWidth = maxRealChildWidth;
      }
      const overflowPx = Math.round(effectiveScrollWidth - (htmlEl.clientWidth || 0));
      if (
        htmlEl.clientWidth > 0 &&
        overflowPx > overflowThreshold &&
        !(parentTable && overflowingTables.has(parentTable))
      ) {
        if (tag === "table") {
          overflowingTables.add(el);
        }
        allIssues.push({
          kind: "horizontal_overflow",
          pageIndex,
          elementId,
          severity: overflowPx > 16 ? "error" : "warning",
          metrics: {
            overflowPx,
            scrollWidth: effectiveScrollWidth,
            clientWidth: htmlEl.clientWidth,
          },
        });
      }

      // 1b. 空封面标题槽位检测
      if (isCoverElement(el)) {
        const titleSlot = el.querySelector("h1, [data-cover-field='title'], .ed-cover-title");
        const titleText = (titleSlot?.textContent || "").trim();
        if (!titleSlot || titleText.length === 0) {
          allIssues.push({
            kind: "empty_cover_slot",
            pageIndex,
            elementId,
            severity: "error",
            metrics: { slot: "title", hasTitleNode: titleSlot ? 1 : 0 },
          });
        }
      }

      // 1c. 空标题检测（排除含图片/SVG 的装饰性标题）
      if (/^h[1-6]$/.test(tag) && text.length === 0 && !el.querySelector("img, svg")) {
        allIssues.push({
          kind: "empty_heading",
          pageIndex,
          elementId,
          severity: "warning",
          metrics: { tag },
        });
      }

      // 1d. 计算样式、行内 <span> 穿透、紧凑行高与全篇字体回退检测
      if (getStyle) {
        const blockCs = getStyle(el);
        const inlineEl = text.length > 0 ? findEffectiveInlineTextEl(el) : null;
        const effectiveCs = inlineEl ? getStyle(inlineEl) : blockCs;

        const effectiveFontFamily = effectiveCs.fontFamily || blockCs.fontFamily || "";
        const effectiveFontSize = effectiveCs.fontSize || blockCs.fontSize || "";
        // CSS 行盒高度由块级 strut 与行内大号 span 共同决定：当外层块使用无单位行高倍率（如 1.4/1.5）
        // 而内层 <span style="font-size: 28pt"> 放大字号时，真实生效行高为内层继承计算出的 lineHeight，
        // 避免将外层小字号推导出的 20.53px/25.5px 误配给内层 37.33px/26.67px 触发假阳性 cramped_line_height。
        const blockLhPx = parsePx(blockCs.lineHeight);
        const inlineLhPx = inlineEl ? parsePx(effectiveCs.lineHeight) : 0;
        const effectiveLineHeight =
          inlineEl && inlineLhPx > 0 && inlineLhPx >= blockLhPx
            ? effectiveCs.lineHeight
            : (blockCs.lineHeight || effectiveCs.lineHeight || "");
        const effectiveColor = effectiveCs.color || blockCs.color || "";
        const blockColor = blockCs.color || "";

        // 紧凑行高检测（如正文/Callout 15.83px / 14.67px = 1.08x）：
        // - 表格单元格（td/th）天然采用紧排单倍行距（1.0–1.15x），仅在 <1.0 重叠压字时报错，避免把 27+ 正常表元误报成 error；
        // - 含子段落的 .ed-callout 容器不与子 <p> 重复双报，由子段落精确汇报。
        const isTableCellText = Boolean(el.closest("td, th"));
        const isCalloutContainerWithChildren =
          el.classList.contains("ed-callout") &&
          tag !== "p" &&
          Boolean(el.querySelector("p, h1, h2, h3, h4, h5, h6"));
        if (
          text.length > 0 &&
          !isCalloutContainerWithChildren &&
          (tag === "p" || /^h[1-6]$/.test(tag) || el.classList.contains("ed-callout"))
        ) {
          const fontSizePx = parsePx(effectiveFontSize);
          const lineHeightPx = parsePx(effectiveLineHeight);
          if (fontSizePx >= 9 && lineHeightPx > 0) {
            const ratio = Number((lineHeightPx / fontSizePx).toFixed(2));
            const threshold = isTableCellText ? 1.0 : 1.2;
            if (ratio < threshold) {
              allIssues.push({
                kind: "cramped_line_height",
                pageIndex,
                elementId,
                severity: isTableCellText || ratio < 1.12 ? "error" : "warning",
                metrics: { fontSizePx, lineHeightPx, ratio },
              });
            }
          }
        }

        // 全篇字体回退检测（不再绑定在前 8 个采样名额内！）
        const primaryFont = effectiveFontFamily
          .split(",")[0]
          ?.trim()
          .replace(/^["']|["']$/g, "");
        if (primaryFont) {
          const isGeneric = /^(sans-serif|serif|monospace|system-ui|-apple-system)$/i.test(primaryFont);
          const fontCheckFailed =
            !isGeneric &&
            typeof document !== "undefined" &&
            document.fonts &&
            typeof document.fonts.check === "function" &&
            !document.fonts.check(`12px "${primaryFont}"`);
          const isCoverContent = isInsideCoverPage(el);
          const isLegacySongtiFallback =
            format === "docx" &&
            text.length > 0 &&
            !isTableCellText &&
            !isCoverContent &&
            LEGACY_SONGTI_FONT_RE.test(primaryFont) &&
            /serif/i.test(effectiveFontFamily);

          if (fontCheckFailed) {
            const key = `missing:${pageIndex}:${primaryFont}`;
            if (!seenFontFallbackKeys.has(key)) {
              seenFontFallbackKeys.add(key);
              allIssues.push({
                kind: "font_fallback",
                pageIndex,
                elementId,
                severity: "warning",
                metrics: { requestedFont: primaryFont, reason: "font_not_loaded" },
              });
            }
          } else if (isLegacySongtiFallback) {
            // 文档级去重：同类默认宋体兜底最多报 1 条摘要 warning，避免跨页/跨角色刷屏。
            const key = "songti:doc";
            if (!seenFontFallbackKeys.has(key)) {
              seenFontFallbackKeys.add(key);
              allIssues.push({
                kind: "font_fallback",
                pageIndex,
                elementId,
                severity: "warning",
                metrics: {
                  requestedFont: primaryFont,
                  fontFamily: effectiveFontFamily,
                  reason: "default_songti_fallback",
                },
              });
            }
          }
        }

        // 分层代表性采样（按语义角色分桶，不因开头封面或表格耗尽名额）
        const role = classifySampleRole(el);
        const bucket = sampleBuckets[role] ?? sampleBuckets.paragraph;
        const roleCap = role === "heading" ? 6 : role === "paragraph" ? 6 : role === "callout" ? 4 : 3;
        if (bucket.length < roleCap) {
          bucket.push({
            selector: elementId,
            role,
            pageIndex,
            fontFamily: effectiveFontFamily,
            fontSize: effectiveFontSize,
            lineHeight: effectiveLineHeight,
            color: effectiveColor,
            ...(blockColor && blockColor !== effectiveColor ? { blockColor } : {}),
          });
        }
      }

      // 1e. 纵向截断检测（overflow hidden/clip 且内容高度超容器）
      const clipPx = Math.round((htmlEl.scrollHeight || 0) - (htmlEl.clientHeight || 0));
      if (htmlEl.clientHeight > 0 && clipPx > 2) {
        const oy = getStyle ? getStyle(el).overflowY : htmlEl.style?.overflowY;
        if (oy === "hidden" || oy === "clip") {
          allIssues.push({
            kind: "vertical_clip",
            pageIndex,
            elementId,
            severity: clipPx > 16 ? "error" : "warning",
            metrics: { clipPx, scrollHeight: htmlEl.scrollHeight, clientHeight: htmlEl.clientHeight },
          });
        }
      }
    });

    // 2. 检查断链图片（跳过 ProseMirror 内核光标占位符 .ProseMirror-separator / .ProseMirror-trailingBreak
    //    以及 aria-hidden / KaTeX / 装饰性 .ProseMirror-widget 内部非内容 <img>，
    //    避免公式与视觉块页面误报 broken_image(src="") 拖死 SM-AG-05 自检状态机）
    container.querySelectorAll("img").forEach((img, idx) => {
      if (
        img.classList.contains("ProseMirror-separator") ||
        img.classList.contains("ProseMirror-trailingBreak") ||
        img.getAttribute("aria-hidden") === "true" ||
        img.hasAttribute("data-pm-slice") ||
        Boolean(img.closest(".katex, .ProseMirror-widget"))
      ) {
        return;
      }
      const htmlImg = img as HTMLImageElement;
      const pageIndex = resolvePageForElement(img, containerPageIndex);
      if (pageIndex < startPage || pageIndex > endPage) return;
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
            pageIndex: containerPageIndex,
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
              pageIndex: containerPageIndex,
              elementId: `${rects[i].id}<->${rects[j].id}`,
              severity: "warning",
              metrics: { pair: `${rects[i].id},${rects[j].id}` },
            });
          }
        }
      }
    }
  });

  // 4. 多页分页孤行检测（兼容独立分页容器与 PaginationExtension 真实分页）
  if (pageCount > 1) {
    for (let p = startPage; p < Math.min(endPage + 1, pageCount); p += 1) {
      const pageBlocks = blocksByPage.get(p);
      if (!pageBlocks || pageBlocks.length === 0) continue;
      const lastBlock = pageBlocks[pageBlocks.length - 1];
      if (!lastBlock || isInsideCoverPage(lastBlock) || Boolean(lastBlock.closest("td, th"))) continue;
      const tag = lastBlock.tagName.toLowerCase();
      const textLen = (lastBlock.textContent || "").trim().length;
      if (/^h[1-4]$/.test(tag) || (tag === "p" && textLen > 0 && textLen <= 18)) {
        allIssues.push({
          kind: "orphan_line",
          pageIndex: p,
          elementId: resolveElementId(lastBlock, pageBlocks.length - 1),
          severity: "warning",
          metrics: { tag, textLen },
        });
      }
    }
  }

  // 合并分层采样结果（按高信息量角色顺序拼装至 MAX_STYLE_SAMPLES）
  const styleSamples: ComputedStyleSample[] = [
    ...sampleBuckets.cover,
    ...sampleBuckets.heading,
    ...sampleBuckets.callout,
    ...sampleBuckets.paragraph,
    ...sampleBuckets.table,
    ...sampleBuckets.code,
  ].slice(0, MAX_STYLE_SAMPLES);

  return {
    targetPath,
    format,
    pageCount,
    paginationSource: geom.paginationSource,
    scannedBlockCount,
    degradedReasons: geom.degradedReasons,
    totalIssues: allIssues.length,
    issuesTruncated: allIssues.length > MAX_ISSUES,
    issues: allIssues.slice(0, MAX_ISSUES),
    computedStylesSample: styleSamples,
  };
}

/**
 * SYS-VISUAL-PROBE-PPTX-HTML-01（HTML-3.1）：将 iframe 内受控探针采集的 `HtmlProbeReportV2`
 * 投影为统一 `LayoutAuditReportV1`，使 `ui_audit_layout` 穿透沙箱真实检出 HTML 内容缺陷而非审外壳。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-026
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=HtmlProbeReportInput | out=LayoutAuditReport | does_not=own_decision
 */
export function buildLayoutAuditReportFromHtmlProbe(
  relPath: string,
  probe: HtmlProbeReportV2,
  stale = false,
): LayoutAuditReportV1 {
  const issues: LayoutAuditIssue[] = [];
  for (const node of probe.overflowNodes ?? []) {
    issues.push({
      kind: "horizontal_overflow",
      pageIndex: 1,
      elementId: `sid:${node.sid}`,
      severity: "error",
      metrics: {
        tag: node.tag,
        right: Math.round(node.right),
        viewportWidth: Math.round(node.viewportWidth),
        overflowPx: Math.max(1, Math.round(node.right - node.viewportWidth)),
      },
    });
  }
  for (const asset of probe.brokenAssets ?? []) {
    issues.push({
      kind: "broken_image",
      pageIndex: 1,
      elementId: asset.sid != null ? `sid:${asset.sid}` : `${asset.tag}#broken`,
      severity: "error",
      metrics: { src: asset.url, reason: asset.reason },
    });
  }
  for (const pair of probe.overlapPairs ?? []) {
    issues.push({
      kind: "html_overlap",
      pageIndex: 1,
      elementId: `sid:${pair.aSid}<->sid:${pair.bSid}`,
      severity: "warning",
      metrics: { overlapRatio: Number(pair.overlapRatio.toFixed(3)) },
    });
  }
  for (const err of probe.runtimeErrors ?? []) {
    issues.push({
      kind: "html_runtime_error",
      pageIndex: 1,
      elementId: `runtime:${err.kind}`,
      severity: "error",
      metrics: {
        kind: err.kind,
        message: err.message,
        ...(typeof err.line === "number" ? { line: err.line } : {}),
      },
    });
  }
  if (probe.emptyStateDetected) {
    issues.push({
      kind: "html_empty_state",
      pageIndex: 1,
      elementId: "body",
      severity: "error",
      metrics: { elementCount: probe.elementCount, scrollHeight: probe.scrollHeight },
    });
  }
  const degradedReasons: string[] = [];
  if (stale) degradedReasons.push("html_probe_cached_same_fingerprint");
  if (probe.mode === "static") degradedReasons.push("html_probe_static_mode");
  return {
    targetPath: relPath,
    format: "html",
    pageCount: 1,
    paginationSource: "dom_page_nodes",
    scannedBlockCount: probe.elementCount,
    degradedReasons,
    totalIssues: issues.length,
    issuesTruncated: issues.length > MAX_ISSUES,
    issues: issues.slice(0, MAX_ISSUES),
    computedStylesSample: [],
  };
}
