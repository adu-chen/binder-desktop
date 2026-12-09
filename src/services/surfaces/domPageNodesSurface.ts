/**
 * 宿主契约 · 独立页面容器（DOM page nodes）
 *
 * 覆盖存在独立分页容器节点的渲染面：
 * `.doc-page` / `.docx-page` / `.pptx-slide-canvas` / `[data-page-index]`。
 * 该类宿主每页都有实体 DOM 节点，因此分页真源直接来自节点本身，无需虚拟切片。
 */

import {
  DEFAULT_A4_HEIGHT_PX,
  DEFAULT_A4_WIDTH_PX,
  waitForNextPaint,
  type DocumentPageGeometry,
  type PageSlice,
  type SurfaceCaptureTarget,
  type SurfaceRenderContract,
  type SurfaceResolveInput,
} from "../surfaceRenderContract";
import { PAGE_NODE_SELECTOR, isHiddenElement, resolveBlockId } from "./domPrimitives";

function collectDedicatedPages(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(PAGE_NODE_SELECTOR)).filter((el) => !isHiddenElement(el));
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-015
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=NoInput | out=DomPageNodesSurfaceContract | does_not=own_decision
 */
export function createDomPageNodesSurfaceContract(): SurfaceRenderContract {
  return {
    surfaceKind: "dom-pages",
    // 优先级最高：与既有裁决顺序一致（独立页容器先于编辑器分页与连续流）。
    priority: 300,

    claims(input: SurfaceResolveInput): boolean {
      if (!input.root) return false;
      return collectDedicatedPages(input.root).length > 0;
    },

    getPageSlices(input: SurfaceResolveInput): DocumentPageGeometry | null {
      if (!input.root) return null;
      const pages = collectDedicatedPages(input.root);
      if (pages.length === 0) return null;

      const blockPageMap = new Map<string, number>();
      const slices: PageSlice[] = pages.map((el, idx) => {
        const rect = el.getBoundingClientRect();
        const declaredSlide = Number(el.getAttribute("data-slide-index") || el.getAttribute("data-page-index"));
        const pageIndex = Number.isInteger(declaredSlide) && declaredSlide > 0 ? declaredSlide : idx + 1;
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
        degradedReasons: [],
      };
    },

    getCaptureTarget(input: SurfaceResolveInput, pageIndex?: number): SurfaceCaptureTarget | null {
      if (!input.root) return null;
      const pages = collectDedicatedPages(input.root);
      if (pages.length === 0) return null;
      const requested = pageIndex ?? 1;
      const matched = pages.find((el) => {
        const declared = Number(el.getAttribute("data-slide-index") || el.getAttribute("data-page-index"));
        return Number.isInteger(declared) && declared === requested;
      });
      if (matched) return { element: matched, dedicatedPage: true };
      const idx = Math.max(0, Math.min(pages.length - 1, requested - 1));
      return { element: pages[idx], dedicatedPage: true };
    },

    async waitRenderSettled(input: SurfaceResolveInput, options?: { timeoutMs?: number }): Promise<boolean> {
      void input;
      await waitForNextPaint(options?.timeoutMs);
      return true;
    },
  };
}
