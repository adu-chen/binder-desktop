import { useEffect, useRef, useState, type PointerEvent } from "react";
import { getActiveEditor } from "../../services/edLocate";
import { sanitizeThumbnailClone } from "./PageThumbnailCard";

const MINIMAP_WIDTH_PX = 156;
const MAX_MINIMAP_HEIGHT_PX = 2200;

/**
 * 流式文档（Markdown / HTML）连续微缩长卷导航（Minimap）：
 * - 克隆主画布真实渲染 DOM 并等比缩放到侧栏宽度，还原标题、段落、表格与代码块的真实版面节奏；
 * - 实时叠加半透明可视区高亮框，支持点击任意位置或拖动滑框平滑定位主画布。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-386
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=FlowMinimapProps | out=FlowMinimapSurface | does_not=own_db_truth
 */
export function FlowMinimap({ docKey }: { docKey: string | null }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [mapHeight, setMapHeight] = useState(240);
  const [viewportBox, setViewportBox] = useState<{ top: number; height: number }>({ top: 0, height: 48 });
  const [hasContent, setHasContent] = useState(false);

  useEffect(() => {
    const ed = getActiveEditor();
    const root = ed?.view?.dom as HTMLElement | undefined;
    const paper = root?.closest(".editor-paper") as HTMLElement | null;
    if (!ed || !root || !paper) {
      hostRef.current?.replaceChildren();
      setHasContent(false);
      return;
    }

    let cloneTimer: ReturnType<typeof setTimeout> | null = null;
    let rafId = 0;

    const syncViewportBox = (currentMapH: number) => {
      const sh = Math.max(1, paper.scrollHeight);
      const ch = Math.max(1, paper.clientHeight);
      const st = Math.max(0, paper.scrollTop);
      const top = Math.max(0, Math.min(currentMapH - 16, (st / sh) * currentMapH));
      const height = Math.max(20, Math.min(currentMapH, (ch / sh) * currentMapH));
      setViewportBox((prev) =>
        Math.abs(prev.top - top) < 0.5 && Math.abs(prev.height - height) < 0.5
          ? prev
          : { top, height },
      );
    };

    let latestMapH = 240;

    const rebuildClone = () => {
      const host = hostRef.current;
      if (!host) return;
      const srcW = Math.max(320, root.clientWidth || root.scrollWidth || 720);
      const srcH = Math.max(200, root.scrollHeight || paper.scrollHeight || 600);
      const scale = MINIMAP_WIDTH_PX / srcW;
      const scaledH = Math.min(MAX_MINIMAP_HEIGHT_PX, Math.max(120, Math.round(srcH * scale)));
      latestMapH = scaledH;
      setMapHeight(scaledH);

      const clone = sanitizeThumbnailClone(root.cloneNode(true) as HTMLElement);
      clone.style.width = `${srcW}px`;
      clone.style.minHeight = `${srcH}px`;
      clone.style.margin = "0";
      clone.style.padding = "12px 16px";
      clone.style.boxSizing = "border-box";
      clone.style.pointerEvents = "none";
      clone.style.transform = `scale(${scale})`;
      clone.style.transformOrigin = "top left";
      clone.style.background = "var(--page-paper, #FFFDF8)";
      clone.classList.add("paper-clone");

      host.replaceChildren(clone);
      setHasContent(true);
      syncViewportBox(scaledH);
    };

    const scheduleClone = () => {
      if (cloneTimer !== null) clearTimeout(cloneTimer);
      cloneTimer = setTimeout(() => {
        cloneTimer = null;
        rebuildClone();
      }, 220);
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        syncViewportBox(latestMapH);
      });
    };

    const onTx = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) scheduleClone();
    };

    rebuildClone();
    paper.addEventListener("scroll", onScroll, { passive: true });
    ed.on("transaction", onTx);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleClone) : null;
    ro?.observe(paper);
    ro?.observe(root);

    return () => {
      if (cloneTimer !== null) clearTimeout(cloneTimer);
      if (rafId) cancelAnimationFrame(rafId);
      paper.removeEventListener("scroll", onScroll);
      ed.off("transaction", onTx);
      ro?.disconnect();
    };
  }, [docKey]);

  const scrollToClientY = (clientY: number, behavior: ScrollBehavior) => {
    const track = trackRef.current;
    const ed = getActiveEditor();
    const root = ed?.view?.dom as HTMLElement | undefined;
    const paper = root?.closest(".editor-paper") as HTMLElement | null;
    if (!track || !paper) return;
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const maxScroll = Math.max(0, paper.scrollHeight - paper.clientHeight);
    const targetTop = Math.max(0, Math.min(maxScroll, ratio * paper.scrollHeight - paper.clientHeight / 2));
    paper.scrollTo({ top: targetTop, behavior });
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    scrollToClientY(e.clientY, "smooth");
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    scrollToClientY(e.clientY, "auto");
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  return (
    <div className="flow-minimap-wrap" aria-label="文档缩览小地图">
      <div
        ref={trackRef}
        className="flow-minimap-track"
        role="slider"
        aria-label="点击或拖动跳转文档位置"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((viewportBox.top / Math.max(1, mapHeight)) * 100)}
        style={{ width: MINIMAP_WIDTH_PX, height: mapHeight }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div ref={hostRef} className="flow-minimap-mirror" aria-hidden="true" />
        {hasContent && (
          <div
            className="flow-minimap-viewport"
            style={{ top: viewportBox.top, height: viewportBox.height }}
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );
}
