import { useEffect, useRef, useState } from "react";
import { getActiveEditor } from "../../services/edLocate";
import type { PageThumbnailItem } from "./OutlinePanel";

const PORTRAIT_THUMB_WIDTH = 136;
const LANDSCAPE_THUMB_WIDTH = 172;

const STRIP_SELECTORS = [
  ".ed-img-handle",
  ".ed-shape-handles",
  ".ed-textbox-outline",
  ".ed-image-move-controls",
  ".ed-table-move-controls",
  ".rm-page-gap",
].join(",");

/** 清理克隆节点中的交互手柄、重复 ID 与编辑态属性，防止污染主文档。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-376
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ClonedThumbnailNode | out=SanitizedThumbnailClone | does_not=own_decision
 */
export function sanitizeThumbnailClone(el: HTMLElement): HTMLElement {
  el.removeAttribute("id");
  el.removeAttribute("contenteditable");
  el.classList.remove("ProseMirror-selectednode", "ed-protected-object-selected", "ed-protected-object-editing");
  el.querySelectorAll<HTMLElement>(STRIP_SELECTORS).forEach((n) => n.remove());
  el.querySelectorAll<HTMLElement>("[id]").forEach((n) => n.removeAttribute("id"));
  el.querySelectorAll<HTMLElement>("[contenteditable]").forEach((n) => n.removeAttribute("contenteditable"));
  el.querySelectorAll<HTMLElement>(".ProseMirror-selectednode, .ed-protected-object-selected, .ed-protected-object-editing").forEach((n) => {
    n.classList.remove("ProseMirror-selectednode", "ed-protected-object-selected", "ed-protected-object-editing");
  });
  return el;
}

/** 计算给定页面在真实 .ProseMirror DOM 坐标系中的精确矩形。 */
function resolvePageRect(
  root: HTMLElement,
  pageIndex: number,
  page: PageThumbnailItem,
): { top: number; left: number; width: number; height: number } {
  const backdrop = root.querySelector<HTMLElement>(`.rm-page-backdrop[data-rm-page-index="${pageIndex}"]`);
  if (backdrop && backdrop.offsetHeight > 0 && backdrop.offsetWidth > 0) {
    return {
      top: backdrop.offsetTop,
      left: backdrop.offsetLeft,
      width: backdrop.offsetWidth,
      height: backdrop.offsetHeight,
    };
  }
  const gapRaw = getComputedStyle(root).getPropertyValue("--rm-page-gap").trim();
  const gapPx = Number.parseFloat(gapRaw) || 24;
  return {
    top: pageIndex * (page.height + gapPx),
    left: 0,
    width: page.width,
    height: page.height,
  };
}

/** 复制 .ProseMirror 上所有 --rm-* 排版 CSS 变量到缩略图镜像容器。 */
function copyPaginationCssVars(source: HTMLElement, target: HTMLElement): void {
  const style = source.style;
  for (let i = 0; i < style.length; i += 1) {
    const prop = style[i];
    if (prop.startsWith("--rm-")) {
      target.style.setProperty(prop, style.getPropertyValue(prop));
    }
  }
}

/**
 * 从活动编辑器的真实 .ProseMirror DOM 中，按该页坐标区间抓取本页可见块、页眉、页脚与水印，
 * 构建高保真静态缩略图镜像节点（仅克隆本页范围内节点，不克隆整篇文档）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-377
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorPageState | out=PageThumbnailMirror | does_not=own_decision
 */
export function buildPageThumbnailMirror(
  root: HTMLElement,
  page: PageThumbnailItem,
): HTMLElement | null {
  const pageIndex = page.pageNumber - 1;
  const rect = resolvePageRect(root, pageIndex, page);
  if (rect.width <= 0 || rect.height <= 0) return null;

  const mirror = root.ownerDocument.createElement("div");
  mirror.className = "tiptap ProseMirror rm-paginated outline-thumb-mirror";
  copyPaginationCssVars(root, mirror);
  mirror.style.width = `${rect.width}px`;
  mirror.style.height = `${rect.height}px`;
  mirror.style.minHeight = `${rect.height}px`;
  mirror.style.maxHeight = `${rect.height}px`;
  mirror.style.padding = "0";
  mirror.style.margin = "0";
  mirror.style.position = "relative";
  mirror.style.overflow = "hidden";
  mirror.style.background = "var(--page-paper, #FFFDF8)";

  // 1. 克隆该页水印（若有）
  const backdrop = root.querySelector<HTMLElement>(`.rm-page-backdrop[data-rm-page-index="${pageIndex}"]`);
  const watermark = backdrop?.querySelector<HTMLElement>(".rm-page-watermark");
  if (watermark) {
    const wmClone = sanitizeThumbnailClone(watermark.cloneNode(true) as HTMLElement);
    mirror.appendChild(wmClone);
  }

  // 2. 按主画布真实坐标精确克隆落在本页 [rect.top, rect.top + rect.height] 范围内的块
  // 保留 .ed-table-page-seam 以确保长表跨页拆分与重复表头高度与主画布 1:1 一致。
  const pageBottom = rect.top + rect.height;

  const flow = root.ownerDocument.createElement("div");
  flow.className = "outline-thumb-flow";
  flow.style.position = "relative";
  flow.style.width = `${rect.width}px`;
  flow.style.height = `${rect.height}px`;
  flow.style.overflow = "hidden";
  flow.style.boxSizing = "border-box";

  let clonedCount = 0;

  for (let i = 0; i < root.children.length; i += 1) {
    const child = root.children[i] as HTMLElement;
    if (
      child.classList.contains("rm-page-gap")
      || child.classList.contains("rm-last-footer-anchor")
      || child.querySelector(".rm-page-backdrop")
    ) {
      continue;
    }
    const top = child.offsetTop;
    const height = child.offsetHeight;
    if (height <= 0 && child.textContent?.trim() === "") continue;
    const bottom = top + Math.max(height, 1);
    if (bottom <= rect.top) continue;
    if (top >= pageBottom) break;

    const clone = sanitizeThumbnailClone(child.cloneNode(true) as HTMLElement);
    clone.style.position = "absolute";
    clone.style.top = `${top - rect.top}px`;
    clone.style.left = `${child.offsetLeft - rect.left}px`;
    if (child.offsetWidth > 0) {
      clone.style.width = `${child.offsetWidth}px`;
    }
    clone.style.margin = "0";
    clone.style.boxSizing = "border-box";
    flow.appendChild(clone);
    clonedCount += 1;
  }

  if (clonedCount > 0) {
    mirror.appendChild(flow);
  }

  // 3. 克隆该页页眉与页脚条
  const strips = root.querySelectorAll<HTMLElement>(`.rm-page-strip[data-rm-page-index="${pageIndex}"]`);
  strips.forEach((strip) => {
    const stripClone = sanitizeThumbnailClone(strip.cloneNode(true) as HTMLElement);
    stripClone.style.top = `${strip.offsetTop - rect.top}px`;
    stripClone.style.left = `${strip.offsetLeft - rect.left}px`;
    mirror.appendChild(stripClone);
  });

  return mirror;
}

export interface PageThumbnailCardProps {
  page: PageThumbnailItem;
  isActive: boolean;
  snapshotVersion: number;
  previewPaperEl?: HTMLElement | null;
  cardRef?: (el: HTMLButtonElement | null) => void;
  onSelect: () => void;
}

/**
 * 真实页面缩略图卡片：
 * - 通过 IntersectionObserver 仅对可视区（含上下 240px 缓冲）按需克隆本页 DOM 快照；
 * - 复用 .editor-paper > .ProseMirror CSS 作用域 + transform: scale()，100% 还原真实排版样式。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-379
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=PageThumbnailCardProps | out=PageThumbnailCardSurface | does_not=own_db_truth
 */
export function PageThumbnailCard({
  page,
  isActive,
  snapshotVersion,
  previewPaperEl,
  cardRef,
  onSelect,
}: PageThumbnailCardProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [inView, setInView] = useState(false);
  const [hasMirror, setHasMirror] = useState(false);

  const thumbW = page.isLandscape ? LANDSCAPE_THUMB_WIDTH : PORTRAIT_THUMB_WIDTH;
  const scale = thumbW / Math.max(1, page.width);
  const thumbH = Math.max(48, Math.round(page.height * scale));

  // 懒加载观察：只渲染侧栏可视区及缓冲区内的缩略图，60 页长文档保持低内存与丝滑滚动
  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        setInView(visible);
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 可视且版本更新时，抓取该页真实 DOM 镜像并缩放挂载
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!inView) {
      host.replaceChildren();
      setHasMirror(false);
      return;
    }

    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (cancelled) return;
      let mirror: HTMLElement | null = null;
      if (previewPaperEl) {
        const sheet = previewPaperEl.querySelector<HTMLElement>(
          `section[data-layout-page="${page.pageNumber}"]:not([data-virtual-placeholder="1"])`,
        );
        if (sheet) {
          const clone = sanitizeThumbnailClone(sheet.cloneNode(true) as HTMLElement);
          clone.style.margin = "0";
          clone.style.boxShadow = "none";
          clone.style.pointerEvents = "none";
          mirror = clone;
        }
      } else {
        const ed = getActiveEditor();
        const root = ed?.view?.dom as HTMLElement | undefined;
        if (root) {
          mirror = buildPageThumbnailMirror(root, page);
        }
      }
      if (!mirror) {
        host.replaceChildren();
        setHasMirror(false);
        return;
      }
      const mirrorW = Number.parseFloat(mirror.style.width) || page.width;
      const actualScale = thumbW / Math.max(1, mirrorW);
      mirror.style.transform = `scale(${actualScale})`;
      mirror.style.transformOrigin = "top left";
      host.replaceChildren(mirror);
      setHasMirror(true);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [inView, snapshotVersion, previewPaperEl, page.pageNumber, page.width, page.height, thumbW]);

  const pageLabel =
    page.displayNumber !== String(page.pageNumber)
      ? `第 ${page.displayNumber} 页 · P${page.pageNumber}`
      : `第 ${page.displayNumber} 页`;

  return (
    <button
      ref={(el) => {
        buttonRef.current = el;
        cardRef?.(el);
      }}
      type="button"
      aria-current={isActive ? "page" : undefined}
      className={`outline-page-card${isActive ? " active" : ""}${page.isLandscape ? " is-landscape" : ""}`}
      title={`跳转到${pageLabel}${page.isLandscape ? "（横向）" : ""}`}
      onClick={onSelect}
    >
      <span
        className="outline-page-sheet outline-page-sheet-real"
        style={{ width: `${thumbW}px`, height: `${thumbH}px` }}
      >
        <span ref={hostRef} className="editor-paper outline-thumb-paper" aria-hidden="true" />
        {!hasMirror && (
          <span className="outline-thumb-fallback">
            {page.heading && <span className="outline-page-heading">{page.heading}</span>}
            {page.snippet && <span className="outline-page-snippet">{page.snippet}</span>}
          </span>
        )}
      </span>
      <span className="outline-page-meta">
        <span className="outline-page-num">{pageLabel}</span>
        {page.isLandscape && <span className="outline-page-orient">横向</span>}
      </span>
    </button>
  );
}
