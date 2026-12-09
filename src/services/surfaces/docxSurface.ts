/**
 * 宿主契约 · DOCX / BDocx 分页编辑器
 *
 * 这是本组最核心的一处依赖倒置：分页真源原由具身层 `pageGeometry.ts` 主动
 * `import { getActiveEditor, getActiveEditorBinding }` 与 `paginationKey`，
 * 现改为由 DOCX 宿主在此契约内自行承担，具身层不再感知编辑器实例。
 *
 * 算法与 `pageGeometry.ts` 原实现**逐字等价**（含 `rm-page-gap` /
 * `rm-page-gap-gutter` 物理边界锚定、独立封面页保留整页高度、zoom 宽度归一化），
 * 本次仅改变数据来源的组织方式，不改变任何分页判定。
 */

import { paginationKey } from "../../components/ed/extensions/Pagination";
import { getActiveEditor, getActiveEditorBinding } from "../edLocate";
import { devTrace } from "../feDevLog";
import {
  DEFAULT_A4_HEIGHT_PX,
  DEFAULT_A4_WIDTH_PX,
  computeSinglePageHeightPx,
  waitForNextPaint,
  type DocumentPageGeometry,
  type PageSlice,
  type SurfaceCaptureTarget,
  type SurfaceRenderContract,
  type SurfaceResolveInput,
} from "../surfaceRenderContract";
import { normalizePath } from "./domPrimitives";

type PaginationState = NonNullable<ReturnType<typeof paginationKey.getState>>;

interface PaginationContext {
  editor: NonNullable<ReturnType<typeof getActiveEditor>>;
  editorDom: HTMLElement;
  pag: PaginationState;
}

function resolvePaginationContext(input: SurfaceResolveInput): PaginationContext | null {
  // 离屏宿主显式传入独立渲染根时，绝不反向读取主窗口活跃编辑器状态。
  if (input.preferDomOnly) return null;
  if (typeof getActiveEditor !== "function") return null;

  const activeEditor = getActiveEditor();
  if (!activeEditor) return null;

  let editorDom: HTMLElement | null = null;
  try {
    editorDom = activeEditor.view?.dom ?? null;
  } catch (err) {
    devTrace("SYS-UI-BRIDGE", "WARN", "docx_surface_editor_dom_unavailable", String(err));
    editorDom = null;
  }
  if (!editorDom) return null;

  const root = input.root;
  if (!root) return null;

  const binding = typeof getActiveEditorBinding === "function" ? getActiveEditorBinding() : null;
  const requestedNorm = normalizePath(input.relPath);
  const bindingNorm = normalizePath(binding?.relPath);
  const rootMatchesEditor =
    (!requestedNorm || !bindingNorm || requestedNorm === bindingNorm) &&
    (root === document ||
      root === editorDom ||
      (root instanceof Node && (root.contains(editorDom!) || editorDom!.contains(root))));
  if (!rootMatchesEditor) return null;

  const pag = paginationKey.getState(activeEditor.state);
  if (!pag?.enabled || pag.error) return null;

  return { editor: activeEditor, editorDom, pag };
}

function buildPaginationGeometry(ctx: PaginationContext): DocumentPageGeometry {
  const { editor, editorDom, pag } = ctx;
  const blockPageMap = new Map<string, number>();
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
  for (let i = 0; i < editor.state.doc.childCount; i += 1) {
    const child = editor.state.doc.child(i);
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
    degradedReasons: [],
  };
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-014
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=NoInput | out=DocxSurfaceContract | does_not=own_decision
 */
export function createDocxSurfaceContract(): SurfaceRenderContract {
  return {
    surfaceKind: "docx",
    // 低于独立页容器、高于连续流切片：与既有裁决顺序一致。
    priority: 200,

    claims(input: SurfaceResolveInput): boolean {
      return resolvePaginationContext(input) !== null;
    },

    getPageSlices(input: SurfaceResolveInput): DocumentPageGeometry | null {
      const ctx = resolvePaginationContext(input);
      if (!ctx) return null;
      return buildPaginationGeometry(ctx);
    },

    getCaptureTarget(input: SurfaceResolveInput): SurfaceCaptureTarget | null {
      const ctx = resolvePaginationContext(input);
      if (!ctx) return null;
      // 分页编辑器的页面由事务装饰器在单一 DOM 上绘制，没有独立页节点；
      // 返回承载容器并置 dedicatedPage=false，由 L3 按分页几何自行切片。
      return { element: ctx.editorDom, dedicatedPage: false };
    },

    async waitRenderSettled(input: SurfaceResolveInput, options?: { timeoutMs?: number }): Promise<boolean> {
      void input;
      await waitForNextPaint(options?.timeoutMs);
      return true;
    },
  };
}
