/**
 * 宿主契约 · 连续流虚拟切片（flow slice）
 *
 * 兜底宿主：Markdown / HTML / 纯文本 / 离屏宿主 / 未启用分页插件的连续流。
 * 该类渲染面没有真实分页，按 A4 单页宽高比做虚拟切片，
 * 并识别 `coverPage` 与显式 `page-break-before` 分页点。
 *
 * 算法与 `pageGeometry.ts` 原第 3 段实现逐字等价，仅改为宿主自注册。
 */

import {
  DEFAULT_A4_WIDTH_PX,
  computeSinglePageHeightPx,
  waitForNextPaint,
  type DocumentPageGeometry,
  type SurfaceCaptureTarget,
  type SurfaceRenderContract,
  type SurfaceResolveInput,
} from "../surfaceRenderContract";
import { isCoverPageElement, isExplicitPageBreakBefore, resolveBlockId } from "./domPrimitives";

function resolveFlowContainer(root: ParentNode): Element | null {
  if (root instanceof Element) return root;
  return (
    root.querySelector(".editor-paper .ProseMirror") ??
    root.querySelector(".ProseMirror") ??
    root.querySelector(".editor-paper") ??
    root.querySelector(".ed-canvas")
  );
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-016
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=NoInput | out=FlowSliceSurfaceContract | does_not=own_decision
 */
export function createFlowSliceSurfaceContract(): SurfaceRenderContract {
  return {
    surfaceKind: "flow",
    // 最低优先级：只有在独立页容器与编辑器分页均未接管时才兜底。
    priority: 100,

    claims(input: SurfaceResolveInput): boolean {
      if (!input.root) return false;
      return resolveFlowContainer(input.root) !== null;
    },

    getPageSlices(input: SurfaceResolveInput): DocumentPageGeometry | null {
      const root = input.root;
      if (!root) return null;
      const containerEl = resolveFlowContainer(root);
      if (!containerEl) return null;

      const blockPageMap = new Map<string, number>();
      const degradedReasons: string[] = [];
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
        const relTop =
          containerRect.height > 0 ? Math.max(0, Math.round(childRect.top - containerRect.top)) : 0;
        const relBottom =
          containerRect.height > 0 ? Math.max(relTop, Math.round(childRect.bottom - containerRect.top)) : 0;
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

      const slices = pageStartOffsets.map((startY, idx) => {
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

      if (slices.length > 0 && !input.preferDomOnly) {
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
    },

    getCaptureTarget(input: SurfaceResolveInput): SurfaceCaptureTarget | null {
      const root = input.root;
      if (!root) return null;
      const containerEl = resolveFlowContainer(root);
      if (!containerEl) return null;
      // 连续流无独立页节点：返回承载容器，由 L3 按分页几何切片。
      return { element: containerEl, dedicatedPage: false };
    },

    async waitRenderSettled(input: SurfaceResolveInput, options?: { timeoutMs?: number }): Promise<boolean> {
      void input;
      await waitForNextPaint(options?.timeoutMs);
      return true;
    },
  };
}
