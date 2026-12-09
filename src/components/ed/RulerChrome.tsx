import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import type { Editor } from "@tiptap/core";
import type { TabStop } from "../../docxEngine/types";
import {
  HorizontalRuler,
  PX_PER_CM,
  PX_PER_MM,
  RULER_MIN_BODY_PX,
  TAB_STOP_CYCLE,
  TAB_STOP_GLYPHS,
  TAB_STOP_LABELS,
  createDragGuide,
  formatCm,
  snapRulerPx,
} from "./HorizontalRuler";

export const VRULER_WIDTH_PX = 22;

/**
 * 跟随编辑器纸张位置/滚动/缩放的节流测量 Hook。
 * 标尺固定在滚动视口之外，每帧最多重测一次以对齐当前纸张边界。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-RB-ED-ED-EDIT-392
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=NoInput | out=RulerFollowHandle | does_not=own_db_truth
 */
export function useRulerFollow(
  editor: Editor | null,
  paperRef: RefObject<HTMLDivElement | null>,
  measure: () => void,
  deps: ReadonlyArray<unknown>,
): void {
  const measureRef = useRef(measure);
  measureRef.current = measure;
  const rafRef = useRef(0);

  const schedule = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      measureRef.current();
    });
  };

  useLayoutEffect(() => {
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    const run = () => schedule();
    const paper = paperRef.current;
    const pm = editor && !editor.isDestroyed ? (editor.view.dom as HTMLElement) : null;
    editor?.on("transaction", run);
    editor?.on("selectionUpdate", run);
    paper?.addEventListener("scroll", run, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(run);
    if (paper) ro?.observe(paper);
    if (pm) ro?.observe(pm);
    window.addEventListener("resize", run);
    // 初次挂载后再补一帧，确保分页 backdrop 布局完成后立刻对齐
    const t = window.setTimeout(run, 80);
    return () => {
      window.clearTimeout(t);
      editor?.off("transaction", run);
      editor?.off("selectionUpdate", run);
      paper?.removeEventListener("scroll", run);
      ro?.disconnect();
      window.removeEventListener("resize", run);
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [editor, paperRef]);
}

/**
 * 顶部固定水平标尺条（对标 Word 水平标尺）：
 * 位于滚动视口之外（Ribbon 正下方），左侧角落放置制表位对齐切换器，
 * 内部 HorizontalRuler 按文档 zoom 缩放并实时对齐页面左边界与横向滚动位置。
 */
export function HorizontalRulerBar({
  editor,
  paperRef,
  zoom,
  width,
  marginLeft,
  marginRight,
  nextTabType,
  onCycleTabType,
  onMarginsChange,
  overlayOffset = 0,
}: {
  editor: Editor | null;
  paperRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  width: number;
  marginLeft: number;
  marginRight: number;
  nextTabType: TabStop["val"];
  onCycleTabType: () => void;
  onMarginsChange?: (patch: { marginLeftMm?: number; marginRightMm?: number }) => void;
  /** 覆盖式 Ribbon 展开高度（px）；>0 时标尺紧随工具栏底边整体下移，与工具栏一同覆盖内容上方。 */
  overlayOffset?: number;
}) {
  const trackWrapRef = useRef<HTMLDivElement>(null);
  const [pageLeft, setPageLeft] = useState<number | null>(null);

  useRulerFollow(
    editor,
    paperRef,
    () => {
      const wrap = trackWrapRef.current;
      const paper = paperRef.current;
      if (!wrap || !paper) return;
      const stage = paper.querySelector<HTMLElement>(".ProseMirror") ?? paper.querySelector<HTMLElement>(".ed-docx-scaled-stage");
      const wrapRect = wrap.getBoundingClientRect();
      if (stage) {
        const sr = stage.getBoundingClientRect();
        const next = sr.left - wrapRect.left;
        setPageLeft((prev) => (prev !== null && Math.abs(prev - next) < 0.5 ? prev : next));
      } else {
        const next = Math.max(0, (wrapRect.width - width * zoom) / 2);
        setPageLeft((prev) => (prev !== null && Math.abs(prev - next) < 0.5 ? prev : next));
      }
    },
    [zoom, width, marginLeft, marginRight],
  );

  const label = TAB_STOP_LABELS[nextTabType] ?? nextTabType;
  const glyph = TAB_STOP_GLYPHS[nextTabType] ?? "┗";

  return (
    <div
      className={`ed-ruler-top-bar${overlayOffset > 0 ? " is-ribbon-overlay" : ""}`}
      data-testid="ed-ruler-top-bar"
      style={overlayOffset > 0 ? { transform: `translateY(${overlayOffset}px)` } : undefined}
    >
      <button
        type="button"
        className="ed-ruler-corner-btn"
        data-testid="ed-ruler-tab-type-btn"
        aria-label={`当前制表位类型：${label}（点击切换）`}
        title={`新制表位对齐方式：${label}（点击循环切换：${TAB_STOP_CYCLE.map((k) => TAB_STOP_LABELS[k]).join(" → ")}）`}
        onClick={onCycleTabType}
      >
        {glyph}
      </button>
      <div className="ed-ruler-top-track-wrap" ref={trackWrapRef}>
        {pageLeft !== null && (
          <div
            className="ed-ruler-top-host"
            style={{
              left: pageLeft,
              width: width * zoom,
            }}
          >
            <div
              className="ed-ruler-top-scale"
              style={{
                width,
                transform: `scale(${zoom})`,
                transformOrigin: "top left",
              }}
            >
              <HorizontalRuler
                editor={editor}
                width={width}
                marginX={marginLeft}
                marginLeft={marginLeft}
                marginRight={marginRight}
                nextTabType={nextTabType}
                onMarginsChange={onMarginsChange}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 左侧固定垂直标尺条（对标 Word 垂直标尺）：
 * 紧贴画布左侧且不随滚轮消失，自动追踪当前光标所在页（或视口上 1/3 处页面）的纸张顶边，
 * 以顶边距为 0cm 原点向两侧标注厘米刻度，支持上下页边距拖拽与贯穿水平虚线引导线。
 */
export function VerticalRuler({
  editor,
  paperRef,
  zoom,
  height,
  marginTop: marginTopProp,
  marginBottom: marginBottomProp,
  onMarginsChange,
}: {
  editor: Editor | null;
  paperRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  height: number;
  marginTop: number;
  marginBottom: number;
  onMarginsChange?: (patch: { marginTopMm?: number; marginBottomMm?: number }) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const [pageTop, setPageTop] = useState<number | null>(null);
  const [marginPreview, setMarginPreview] = useState<{ top?: number; bottom?: number } | null>(null);
  const [dragging, setDragging] = useState<"top" | "bottom" | null>(null);

  const marginTop = marginPreview?.top ?? marginTopProp;
  const marginBottom = marginPreview?.bottom ?? marginBottomProp;

  useRulerFollow(
    editor,
    paperRef,
    () => {
      const bar = barRef.current;
      const paper = paperRef.current;
      if (!bar || !paper) return;
      const barRect = bar.getBoundingClientRect();
      const backdrops = Array.from(paper.querySelectorAll<HTMLElement>(".rm-page-backdrop"));
      let pageTops: number[] = [];
      if (backdrops.length > 0) {
        pageTops = backdrops
          .map((el) => el.getBoundingClientRect().top)
          .sort((a, b) => a - b);
      } else {
        const pm = paper.querySelector<HTMLElement>(".ProseMirror");
        if (pm) pageTops = [pm.getBoundingClientRect().top];
      }
      if (pageTops.length === 0) return;

      // 定位活动页：优先光标所在页（只要该页任一部分在视口内），否则取视口上 1/3 处的页面
      let activeIdx = 0;
      let caretY = pageTops[0];
      if (editor && !editor.isDestroyed) {
        try {
          caretY = editor.view.coordsAtPos(editor.state.selection.head).top;
        } catch {
          caretY = pageTops[0];
        }
      }
      let caretPage = 0;
      for (let i = 0; i < pageTops.length; i += 1) {
        if (pageTops[i] <= caretY + 1) caretPage = i;
      }
      const nextPageTop = pageTops[caretPage + 1] ?? pageTops[caretPage] + height * zoom;
      if (pageTops[caretPage] < barRect.bottom && nextPageTop > barRect.top) {
        activeIdx = caretPage;
      } else {
        const probeY = barRect.top + barRect.height / 3;
        for (let i = 0; i < pageTops.length; i += 1) {
          if (pageTops[i] <= probeY + 1) activeIdx = i;
        }
      }
      const next = pageTops[activeIdx] - barRect.top;
      setPageTop((prev) => (prev !== null && Math.abs(prev - next) < 0.5 ? prev : next));
    },
    [zoom, height, marginTopProp, marginBottomProp],
  );

  const startMarginDrag = (side: "top" | "bottom", event: PointerEvent<HTMLButtonElement>) => {
    if (!onMarginsChange) return;
    event.preventDefault();
    event.stopPropagation();
    const rulerEl = rulerRef.current;
    const barEl = barRef.current;
    const rect = rulerEl?.getBoundingClientRect();
    const barRect = barEl?.getBoundingClientRect();
    const startY = event.clientY;
    const scale = rect && height > 0 ? rect.height / height : zoom;
    const origTop = marginTopProp;
    const origBottom = marginBottomProp;
    setDragging(side);
    const guide = barRect ? createDragGuide("h", barRect) : null;
    let latestPx = side === "top" ? origTop : origBottom;

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      const dy = (moveEvent.clientY - startY) / (scale || 1);
      const snap = !moveEvent.altKey;
      const minMarginPx = Math.round(8 * PX_PER_MM);
      if (side === "top") {
        const maxTop = Math.max(minMarginPx, height - origBottom - RULER_MIN_BODY_PX);
        latestPx = Math.max(minMarginPx, Math.min(maxTop, snapRulerPx(origTop + dy, snap)));
        setMarginPreview({ top: latestPx, bottom: origBottom });
        if (guide && rect) {
          guide.moveTo(rect.top + latestPx * (scale || 1), `上边距 ${formatCm(latestPx)}`);
        }
      } else {
        const maxBottom = Math.max(minMarginPx, height - origTop - RULER_MIN_BODY_PX);
        latestPx = Math.max(minMarginPx, Math.min(maxBottom, snapRulerPx(origBottom - dy, snap)));
        setMarginPreview({ top: origTop, bottom: latestPx });
        if (guide && rect) {
          guide.moveTo(rect.top + (height - latestPx) * (scale || 1), `下边距 ${formatCm(latestPx)}`);
        }
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      guide?.remove();
      setDragging(null);
      setMarginPreview(null);
      const nextMm = Math.round((latestPx / PX_PER_MM) * 10) / 10;
      if (side === "top") {
        onMarginsChange({ marginTopMm: nextMm });
      } else {
        onMarginsChange({ marginBottomMm: nextMm });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // 以顶边距为 0cm 原点构建垂直刻度
  const bodyHeight = Math.max(RULER_MIN_BODY_PX, height - marginTop - marginBottom);
  const ticks: Array<{ key: string; top: number; label?: string; kind: "major" | "mid"; inMargin?: boolean }> = [];
  for (let h = 1; h <= Math.floor((marginTop / PX_PER_CM) * 2); h += 1) {
    const y = marginTop - (h * PX_PER_CM) / 2;
    if (y < 4) break;
    if (h % 2 === 0) ticks.push({ key: `tm-${h}`, top: y, label: String(h / 2), kind: "major", inMargin: true });
    else ticks.push({ key: `tmh-${h}`, top: y, kind: "mid", inMargin: true });
  }
  ticks.push({ key: "vzero", top: marginTop, label: "0", kind: "major" });
  for (let h = 1; h <= Math.floor((bodyHeight / PX_PER_CM) * 2); h += 1) {
    const y = marginTop + (h * PX_PER_CM) / 2;
    if (y > height - marginBottom - 2) break;
    if (h % 2 === 0) ticks.push({ key: `vb-${h}`, top: y, label: String(h / 2), kind: "major" });
    else ticks.push({ key: `vbh-${h}`, top: y, kind: "mid" });
  }
  for (let h = 1; h <= Math.floor((marginBottom / PX_PER_CM) * 2); h += 1) {
    const y = height - marginBottom + (h * PX_PER_CM) / 2;
    if (y > height - 4) break;
    if (h % 2 === 0) ticks.push({ key: `bm-${h}`, top: y, label: String(h / 2), kind: "major", inMargin: true });
    else ticks.push({ key: `bmh-${h}`, top: y, kind: "mid", inMargin: true });
  }

  return (
    <div
      className={`ed-vruler-bar${dragging ? " is-dragging" : ""}`}
      ref={barRef}
      data-testid="ed-vertical-ruler"
      aria-label="垂直标尺"
      style={{ width: VRULER_WIDTH_PX }}
    >
      {pageTop !== null && (
        <div
          className="ed-vruler-host"
          style={{
            top: pageTop,
            height: height * zoom,
          }}
        >
          <div
            ref={rulerRef}
            className="ed-vruler"
            style={{
              height,
              transform: `scaleY(${zoom})`,
              transformOrigin: "top left",
            }}
          >
            <div className="ed-vruler-margin-top" style={{ height: marginTop }} />
            <div className="ed-vruler-margin-bottom" style={{ height: marginBottom }} />
            {ticks.map((tk) => (
              <span
                key={tk.key}
                className={
                  "ed-vruler-tick" +
                  (tk.kind === "mid" ? " minor" : "") +
                  (tk.inMargin ? " in-margin" : "")
                }
                style={{ top: tk.top }}
              >
                {tk.label ?? ""}
              </span>
            ))}
            {onMarginsChange && (
              <>
                <button
                  type="button"
                  role="slider"
                  aria-orientation="vertical"
                  className="ed-vruler-margin-handle"
                  aria-label="上边距"
                  aria-valuemin={8}
                  aria-valuemax={Math.round((height - marginBottom - RULER_MIN_BODY_PX) / PX_PER_MM)}
                  aria-valuenow={Math.round(marginTop / PX_PER_MM)}
                  title={`上边距 ${formatCm(marginTop)}（上下拖拽调整页边距）`}
                  style={{ top: marginTop }}
                  onPointerDown={(e) => startMarginDrag("top", e)}
                />
                <button
                  type="button"
                  role="slider"
                  aria-orientation="vertical"
                  className="ed-vruler-margin-handle"
                  aria-label="下边距"
                  aria-valuemin={8}
                  aria-valuemax={Math.round((height - marginTop - RULER_MIN_BODY_PX) / PX_PER_MM)}
                  aria-valuenow={Math.round(marginBottom / PX_PER_MM)}
                  title={`下边距 ${formatCm(marginBottom)}（上下拖拽调整页边距）`}
                  style={{ top: height - marginBottom }}
                  onPointerDown={(e) => startMarginDrag("bottom", e)}
                />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
