/**
 * 契约二 · 统一文档分页几何真源（PageGeometryProvider）
 *
 * 解决 ED（PaginationExtension）与具身 L2/L3 探针（layoutAuditProbe / visualCapture / OffscreenRendererApp）
 * 之间的分页真源双轨割裂：
 * 1. 存在独立页面容器节点（`.doc-page` / `.docx-page` / `.pptx-slide-canvas` / `[data-page-index]`）→ `dom_page_nodes`
 * 2. 活跃编辑器已启用 `PaginationExtension` 且目标一致 → `pagination_plugin`（与 `edUdeBridge.ts` 共享同一真源 `paginationKey`）
 * 3. 离屏宿主 / Markdown / HTML / 未启用分页插件 → `virtual_page_slice`（识别 `coverPage`、`[data-page-break="before"]` 与 A4 单页比例切片）
 */

import { paginationKey } from "../components/ed/extensions/Pagination";
import { getActiveEditor, getActiveEditorBinding } from "./edLocate";

export type PaginationSource =
  | "dom_page_nodes"
  | "pagination_plugin"
  | "virtual_page_slice";

export interface PageSlice {
  /** 1-based 页码 */
  pageIndex: number;
  /** 相对于文档容器顶部的 Y 偏移（px） */
  topOffsetPx: number;
  /** 本页真实或切片高度（px） */
  heightPx: number;
  /** 本页宽度（px） */
  widthPx: number;
  /** 若为独立 DOM 页面容器，指向该节点 */
  element: Element | null;
}

export interface DocumentPageGeometry {
  pageCount: number;
  paginationSource: PaginationSource;
  slices: PageSlice[];
  /** 顶层块 blockId -> 1-based 页码映射（供 L2 精确归属问题页码与孤行检测） */
  blockPageMap: Map<string, number>;
  /** 基准单页宽度（px，A4 默认 794） */
  paperWidthPx: number;
  /** 基准单页高度（px，A4 默认 1123） */
  paperHeightPx: number;
  /** 降级/局限性说明（供 SM-AG-05 识别非完整分页态） */
  degradedReasons: string[];
}

export const A4_ASPECT_RATIO = 1123 / 794; // ~1.41436
export const DEFAULT_A4_WIDTH_PX = 794;
export const DEFAULT_A4_HEIGHT_PX = 1123;

function normalizePath(path: string | null | undefined): string {
  if (!path) return "";
  return path.trim().replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");
}

function isHiddenElement(el: Element): boolean {
  if (el.closest?.('[aria-hidden="true"]')) return true;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
  }
  return false;
}

function isExplicitPageBreakBefore(el: Element): boolean {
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

function isCoverPageElement(el: Element): boolean {
  if (el.classList.contains("ed-cover-page")) return true;
  if (el.getAttribute("data-node-type") === "coverPage") return true;
  if (el.hasAttribute("data-cover-page")) return true;
  return false;
}

function resolveBlockId(el: Element): string | null {
  const id = el.getAttribute("data-block-id");
  return id && id.trim() ? id.trim() : null;
}

/**
 * 计算单页目标裁剪高度：严格遵循单页纸张宽高比（A4 ~1:1.414），绝不把多页连续流当作单页截出长图。
 */
export function computeSinglePageHeightPx(widthPx: number, preferredHeightPx?: number): number {
  const safeWidth = Math.max(200, Math.round(widthPx || DEFAULT_A4_WIDTH_PX));
  const proportionalA4 = Math.round(safeWidth * A4_ASPECT_RATIO);
  if (preferredHeightPx && preferredHeightPx > 0) {
    // 若编辑器分页方案给出了真实页高，按实际容器宽与标准纸宽比例缩放
    return Math.max(300, Math.min(Math.round(proportionalA4 * 1.15), Math.round(preferredHeightPx)));
  }
  return Math.max(300, Math.min(1300, proportionalA4));
}

/**
 * 解析文档的统一分页几何真源。
 */
export function resolveDocumentPageGeometry(options?: {
  relPath?: string | null;
  root?: ParentNode | null;
  /** 仅当显式传入独立离屏根时跳过活跃编辑器状态查询 */
  preferDomOnly?: boolean;
}): DocumentPageGeometry {
  const root: ParentNode | null =
    options?.root ?? (typeof document !== "undefined" ? document : null);
  const blockPageMap = new Map<string, number>();
  const degradedReasons: string[] = [];

  if (!root) {
    return {
      pageCount: 0,
      paginationSource: "virtual_page_slice",
      slices: [],
      blockPageMap,
      paperWidthPx: DEFAULT_A4_WIDTH_PX,
      paperHeightPx: DEFAULT_A4_HEIGHT_PX,
      degradedReasons: ["NO_RENDER_ROOT"],
    };
  }

  // 1) 优先识别独立分页容器（PPTX 幻灯片 / 只读分页预览 .docx-page / .doc-page / [data-page-index]）
  const dedicatedPages = Array.from(
    root.querySelectorAll("[data-page-index], .doc-page, .docx-page, .pptx-slide-canvas"),
  ).filter((el) => !isHiddenElement(el));

  if (dedicatedPages.length > 0) {
    const slices: PageSlice[] = dedicatedPages.map((el, idx) => {
      const rect = el.getBoundingClientRect();
      const pageIndex = idx + 1;
      el.querySelectorAll("[data-block-id]").forEach((b) => {
        const bid = resolveBlockId(b);
        if (bid) blockPageMap.set(bid, pageIndex);
      });
      return {
        pageIndex,
        topOffsetPx: 0,
        widthPx: Math.max(1, Math.round(rect.width || DEFAULT_A4_WIDTH_PX)),
        heightPx: Math.max(1, Math.round(rect.height || DEFAULT_A4_HEIGHT_PX)),
        element: el,
      };
    });
    return {
      pageCount: slices.length,
      paginationSource: "dom_page_nodes",
      slices,
      blockPageMap,
      paperWidthPx: slices[0]?.widthPx ?? DEFAULT_A4_WIDTH_PX,
      paperHeightPx: slices[0]?.heightPx ?? DEFAULT_A4_HEIGHT_PX,
      degradedReasons,
    };
  }

  // 2) 活跃编辑器开启了 PaginationExtension 时，直读权威 paginationKey 状态（与 edUdeBridge 100% 同源）
  const activeEditor =
    options?.preferDomOnly || typeof getActiveEditor !== "function"
      ? null
      : getActiveEditor();
  const binding =
    options?.preferDomOnly || typeof getActiveEditorBinding !== "function"
      ? null
      : getActiveEditorBinding();
  const requestedNorm = normalizePath(options?.relPath);
  const bindingNorm = normalizePath(binding?.relPath);
  let editorDom: HTMLElement | null = null;
  if (activeEditor) {
    try {
      editorDom = activeEditor.view?.dom ?? null;
    } catch {
      editorDom = null;
    }
  }
  const rootMatchesEditor =
    Boolean(activeEditor && editorDom) &&
    (!requestedNorm || !bindingNorm || requestedNorm === bindingNorm) &&
    (root === document ||
      root === editorDom ||
      (root instanceof Node && (root.contains(editorDom!) || editorDom!.contains(root))));

  if (rootMatchesEditor && activeEditor && editorDom) {
    const pag = paginationKey.getState(activeEditor.state);
    if (pag?.enabled && !pag.error) {
      const breaks = pag.plan?.breaks ?? [];
      const planPages = pag.plan?.pages ?? [];
      const pageCount = Math.max(1, planPages.length || breaks.length + 1);
      const editorRect = editorDom.getBoundingClientRect();
      const widthPx = Math.max(1, Math.round(editorRect.width || DEFAULT_A4_WIDTH_PX));
      const basePaperW = planPages[0]?.width ?? DEFAULT_A4_WIDTH_PX;
      const basePaperH = planPages[0]?.height ?? DEFAULT_A4_HEIGHT_PX;
      const scale = basePaperW > 0 && editorRect.width > 0 ? editorRect.width / basePaperW : 1;
      const scaledPageHeight = computeSinglePageHeightPx(widthPx, basePaperH * scale);

      // 与 edUdeBridge.extractActiveEditorLayoutMetrics 完全一致的块页码映射
      const pageForPos = (pmPos: number): number => {
        let page = 1;
        for (const br of breaks) {
          if (pmPos >= br.pos) page += 1;
          else break;
        }
        return page;
      };
      let offset = 0;
      for (let i = 0; i < activeEditor.state.doc.childCount; i += 1) {
        const child = activeEditor.state.doc.child(i);
        const pos = offset;
        offset += child.nodeSize;
        const bid = typeof child.attrs?.blockId === "string" ? child.attrs.blockId.trim() : "";
        if (bid) blockPageMap.set(bid, pageForPos(pos));
      }

      // 优先利用编辑器真实插入的 `.rm-page-gap` DOM 装饰器测量每页精确 Y 区间：
      // `.rm-page-gap` 内含 `.rm-page-gap-fill`（当前页尾留白补足）与 `.rm-page-gap-gutter`（页间物理缝隙），
      // 必须锚定 `.rm-page-gap-gutter` 物理边界（与 Pagination.ts syncPageBackdropsToRealGaps 同源），
      // 避免短内容页（如独立 coverPage）被切掉页尾留白退化为扁条图。
      const gaps = Array.from(
        editorDom.querySelectorAll<HTMLElement>(".rm-page-gap[data-rm-page-break-id]"),
      );
      const slices: PageSlice[] = [];
      const totalHeight = Math.max(scaledPageHeight, Math.round(editorRect.height || scaledPageHeight));
      if (gaps.length === pageCount - 1 && editorRect.height > 0) {
        let cursorTop = 0;
        for (let i = 0; i < pageCount; i += 1) {
          if (i < gaps.length) {
            const gapEl = gaps[i];
            const gapRect = gapEl.getBoundingClientRect();
            const gutterEl = gapEl.querySelector<HTMLElement>(".rm-page-gap-gutter");
            const gutterRect = gutterEl ? gutterEl.getBoundingClientRect() : null;
            const useGutter = Boolean(
              gutterRect && (gutterRect.height > 0 || gutterRect.top > 0 || gutterRect.bottom > 0),
            );
            const boundaryRect = useGutter && gutterRect ? gutterRect : gapRect;
            const pageBottom = Math.max(cursorTop + 100, Math.round(boundaryRect.top - editorRect.top));
            const rawHeight = pageBottom - cursorTop;
            slices.push({
              pageIndex: i + 1,
              topOffsetPx: cursorTop,
              heightPx: Math.min(scaledPageHeight, Math.max(100, rawHeight)),
              widthPx,
              element: null,
            });
            const nextTop = Math.round(
              (useGutter && gutterRect ? gutterRect.bottom : gapRect.bottom) - editorRect.top,
            );
            cursorTop = Math.max(pageBottom, nextTop);
          } else {
            const remaining = Math.max(100, totalHeight - cursorTop);
            slices.push({
              pageIndex: i + 1,
              topOffsetPx: cursorTop,
              heightPx: Math.min(scaledPageHeight, remaining),
              widthPx,
              element: null,
            });
          }
        }
      } else {
        for (let i = 0; i < pageCount; i += 1) {
          const topOffsetPx = Math.round(i * scaledPageHeight);
          const remaining = Math.max(100, totalHeight - topOffsetPx);
          slices.push({
            pageIndex: i + 1,
            topOffsetPx,
            heightPx: Math.min(scaledPageHeight, remaining),
            widthPx,
            element: null,
          });
        }
      }

      return {
        pageCount,
        paginationSource: "pagination_plugin",
        slices,
        blockPageMap,
        paperWidthPx: widthPx,
        paperHeightPx: scaledPageHeight,
        degradedReasons,
      };
    }
  }

  // 3) 虚拟分页切片（OffscreenRendererApp / Markdown / HTML / 未启用分页插件的连续流）
  const containerEl: Element | null =
    root instanceof Element
      ? root
      : root.querySelector(".editor-paper .ProseMirror") ??
        root.querySelector(".ProseMirror") ??
        root.querySelector(".editor-paper") ??
        root.querySelector(".ed-canvas");

  if (!containerEl) {
    return {
      pageCount: 0,
      paginationSource: "virtual_page_slice",
      slices: [],
      blockPageMap,
      paperWidthPx: DEFAULT_A4_WIDTH_PX,
      paperHeightPx: DEFAULT_A4_HEIGHT_PX,
      degradedReasons: ["NO_CONTENT_CONTAINER"],
    };
  }

  const containerRect = containerEl.getBoundingClientRect();
  const widthPx = Math.max(1, Math.round(containerRect.width || DEFAULT_A4_WIDTH_PX));
  const singlePageHeight = computeSinglePageHeightPx(widthPx);
  const totalHeight = Math.max(1, Math.round(containerRect.height || singlePageHeight));

  // 查找顶层直系内容块（识别 coverPage 与显式 pageBreakBefore 分页点）
  const pmContainer =
    containerEl.classList.contains("ProseMirror")
      ? containerEl
      : containerEl.querySelector(".ProseMirror") ?? containerEl;
  const topBlocks = Array.from(pmContainer.children).filter(
    (child) => child.tagName !== "STYLE" && child.tagName !== "SCRIPT",
  );

  // 计算每页起点 Y 偏移与块归属页码
  const pageStartOffsets: number[] = [0];
  let currentPage = 1;
  let currentPageStartY = 0;
  let prevWasCover = false;

  topBlocks.forEach((child, idx) => {
    const childRect = child.getBoundingClientRect();
    const relTop = containerRect.height > 0 ? Math.max(0, Math.round(childRect.top - containerRect.top)) : 0;
    const relBottom = containerRect.height > 0 ? Math.max(relTop, Math.round(childRect.bottom - containerRect.top)) : 0;
    const startsNewPage =
      idx > 0 &&
      (prevWasCover ||
        isExplicitPageBreakBefore(child) ||
        (relBottom > currentPageStartY + singlePageHeight && relTop > currentPageStartY + 80));

    if (startsNewPage) {
      currentPage += 1;
      currentPageStartY = relTop > currentPageStartY ? relTop : currentPageStartY + singlePageHeight;
      pageStartOffsets.push(currentPageStartY);
    }

    const bid = resolveBlockId(child);
    if (bid) blockPageMap.set(bid, currentPage);
    child.querySelectorAll("[data-block-id]").forEach((nested) => {
      const nbid = resolveBlockId(nested);
      if (nbid) blockPageMap.set(nbid, currentPage);
    });

    prevWasCover = isCoverPageElement(child);
  });

  // 若容器物理高度超出已计算页数（如单一大块或无子块纯文本），按 singlePageHeight 补齐页切片
  while (
    containerRect.height > 0 &&
    pageStartOffsets[pageStartOffsets.length - 1] + singlePageHeight < totalHeight - 40
  ) {
    pageStartOffsets.push(pageStartOffsets[pageStartOffsets.length - 1] + singlePageHeight);
  }

  const slices: PageSlice[] = pageStartOffsets.map((startY, idx) => {
    const nextStartY = pageStartOffsets[idx + 1] ?? totalHeight;
    const rawSliceH = Math.max(100, nextStartY - startY);
    return {
      pageIndex: idx + 1,
      topOffsetPx: startY,
      heightPx: Math.min(singlePageHeight, rawSliceH),
      widthPx,
      element: null,
    };
  });

  if (slices.length > 0 && !options?.preferDomOnly) {
    degradedReasons.push("VIRTUAL_PAGE_SLICE_FALLBACK");
  }

  return {
    pageCount: slices.length,
    paginationSource: "virtual_page_slice",
    slices,
    blockPageMap,
    paperWidthPx: widthPx,
    paperHeightPx: singlePageHeight,
    degradedReasons,
  };
}
