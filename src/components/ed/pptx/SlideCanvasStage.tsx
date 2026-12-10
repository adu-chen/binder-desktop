import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Slide, SlideElement, SlideSize } from "../../../pptxEngine";
import type {
  PptxOp,
  SlideObjectProjection,
  SlideProjection,
} from "../../../services/docServicePptx";
import { PptxSlideView, emuToPx } from "../../prv/pptxSlideRenderer";
import { objectKey, pxToEmu } from "./types";
import {
  buildRunStyleOps,
  buildSurgicalTextOps,
  readTableCellText,
  type RunTextStylePatch,
} from "./textEditMath";
import { useViewportCenterZoom } from "../useViewportCenterZoom";
import { ZOOM, clampZoom, stepZoom } from "../zoom";
import { findMatchingSlideElement } from "./elementMatch";
import {
  computeResizedRect,
  computeRotation60000ths,
  computeSmartSnap,
  hitTestTableCell,
  rectsIntersect,
  type EmuBox,
  type ResizeHandle,
  type SmartGuide,
} from "./canvasMath";

function isLightColor(cssColor: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(cssColor.trim());
  if (!m) return false;
  const n = parseInt(m[1]!, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 205;
}

function resolveInlineEditorStyle(
  elements: SlideElement[],
  obj: SlideObjectProjection,
  mainScale: number,
): React.CSSProperties {
  const el = findMatchingSlideElement(elements, obj);
  const textBody = el && (el.type === "text" || el.type === "shape") ? el.text : undefined;
  const firstPara = textBody?.paragraphs?.[0];
  const firstRun = firstPara?.runs?.find((r) => r.text.length > 0) ?? firstPara?.runs?.[0];
  const fontScale = textBody?.fontScale && textBody.fontScale > 0 ? textBody.fontScale : 1;
  const fontSizePt = (firstRun?.fontSize ?? firstPara?.defRPr?.fontSize ?? 18) * fontScale;
  const fontSizePx = Math.max(11, Math.round(fontSizePt * (96 / 72) * mainScale));
  const colorHex = firstRun?.color ?? firstPara?.defRPr?.color;
  const color = colorHex || "#0f172a";
  const fontFamily = firstRun?.fontFamily
    ? `"${firstRun.fontFamily}", "PingFang SC", "Microsoft YaHei", sans-serif`
    : "inherit";
  const align = firstPara?.align;
  const textAlign: React.CSSProperties["textAlign"] =
    align === "center"
      ? "center"
      : align === "right"
        ? "right"
        : align === "justify"
          ? "justify"
          : "left";

  const vert = textBody?.vert ?? obj.textDirection ?? undefined;
  const writingMode: React.CSSProperties["writingMode"] =
    vert === "eaVert" || vert === "vert" || vert === "wordArtVert"
      ? "vertical-rl"
      : vert === "vert270"
        ? "sideways-lr"
        : undefined;
  const textOrientation: React.CSSProperties["textOrientation"] =
    vert === "vert"
      ? "sideways"
      : vert === "eaVert" || vert === "wordArtVert"
        ? "mixed"
        : undefined;

  return {
    fontFamily,
    fontSize: `${fontSizePx}px`,
    fontWeight: firstRun?.bold ? 700 : 400,
    fontStyle: firstRun?.italic ? "italic" : "normal",
    color,
    textAlign,
    writingMode,
    textOrientation,
    background: isLightColor(color) ? "#0f172a" : "#ffffff",
  };
}

type InteractionState =
  | {
      mode: "move";
      obj: SlideObjectProjection;
      startClientX: number;
      startClientY: number;
      preview: EmuBox;
      guides: SmartGuide[];
    }
  | {
      mode: "resize";
      handle: ResizeHandle;
      obj: SlideObjectProjection;
      startClientX: number;
      startClientY: number;
      preview: EmuBox;
    }
  | {
      mode: "rotate";
      obj: SlideObjectProjection;
      centerClientX: number;
      centerClientY: number;
      rot60k: number;
    }
  | {
      mode: "marquee";
      startX: number;
      startY: number;
      curX: number;
      curY: number;
    };

const HANDLES: Array<{ id: ResizeHandle; left: string; top: string; cursor: string }> = [
  { id: "nw", left: "-5px", top: "-5px", cursor: "nwse-resize" },
  { id: "n", left: "calc(50% - 5px)", top: "-5px", cursor: "ns-resize" },
  { id: "ne", left: "calc(100% - 5px)", top: "-5px", cursor: "nesw-resize" },
  { id: "e", left: "calc(100% - 5px)", top: "calc(50% - 5px)", cursor: "ew-resize" },
  { id: "se", left: "calc(100% - 5px)", top: "calc(100% - 5px)", cursor: "nwse-resize" },
  { id: "s", left: "calc(50% - 5px)", top: "calc(100% - 5px)", cursor: "ns-resize" },
  { id: "sw", left: "-5px", top: "calc(100% - 5px)", cursor: "nesw-resize" },
  { id: "w", left: "-5px", top: "calc(50% - 5px)", cursor: "ew-resize" },
];

/** In-canvas rich-text quick-bar palette (text colour only, no native colour input). */
const RUN_STYLE_COLORS = ["#1E293B", "#C24A2A", "#2563EB", "#0F766E", "#D97706", "#7C3AED"];

interface CellEditState {
  obj: SlideObjectProjection;
  row: number;
  col: number;
  rect: { x: number; y: number; cx: number; cy: number };
  /** Current grid text used as `expectedText`; null when it cannot be derived (op omits it). */
  expectedText: string | null;
  value: string;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-389
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=SlideCanvasStageProps | out=SlideCanvasStageSurface | does_not=own_db_truth
 */
export function SlideCanvasStage({
  relPath: _relPath,
  displaySlide,
  activeProjSlide,
  slideSize,
  mediaUrls,
  mainScale,
  selectedKey,
  showRulers = false,
  showGrid = false,
  ribbonOverlayHeight = 0,
  zoom = ZOOM.default,
  onZoomChange,
  onViewportSizeChange,
  slideKey,
  slideIndex,
  canGoPrevSlide = false,
  canGoNextSlide = false,
  unsavedHighlightKeys,
  focusedUnsavedKey = null,
  onStepSlide,
  pendingAiCard,
  onSelectKey,
  onAiRewrite,
  onMultiSelectedKeysChange,
  onGroupObjects,
  onUngroupObjects,
  onCommitOps,
  commitEditingRef,
  onAcceptAiCard,
  onRejectAiCard,
  formatPainterActive = false,
  onApplyFormatPainter,
  runStyleApplierRef,
}: {
  relPath?: string;
  displaySlide: Slide;
  activeProjSlide: SlideProjection | null;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  mainScale: number;
  selectedKey: string | null;
  showRulers?: boolean;
  showGrid?: boolean;
  ribbonOverlayHeight?: number;
  zoom?: number;
  onZoomChange?: (nextZoom: number) => void;
  onViewportSizeChange?: (size: { w: number; h: number }) => void;
  slideKey?: string | number;
  /** 当前展示序（0-based）：写入共享渲染根的 data-slide-index，供 SYS 布局探针定位。 */
  slideIndex?: number;
  canGoPrevSlide?: boolean;
  canGoNextSlide?: boolean;
  unsavedHighlightKeys?: ReadonlySet<string>;
  focusedUnsavedKey?: string | null;
  onStepSlide?: (delta: -1 | 1) => void;
  pendingAiCard?: {
    diffId: string;
    opCount: number;
    affectedSlideParts?: string[];
    affectedObjectKeys?: string[];
  } | null;
  onSelectKey: (key: string | null) => void;
  /** 打开 ⌘K 内联 AI 改写浮窗（仅对象作用域）。 */
  onAiRewrite?: () => void;
  /** 多选同步到编辑器（供 Ribbon 显示组合入口）。 */
  onMultiSelectedKeysChange?: (keys: string[]) => void;
  onGroupObjects?: () => void;
  onUngroupObjects?: () => void;
  onCommitOps: (ops: PptxOp[]) => void | Promise<void>;
  /** Host handle: flush the active inline text draft before saving (DEF-R2-P2-02). */
  commitEditingRef?: { current: (() => Promise<void>) | null };
  onAcceptAiCard?: (diffId: string) => void;
  onRejectAiCard?: (diffId: string) => void;
  /** Format painter armed: the next object click receives the captured fill/stroke/text style. */
  formatPainterActive?: boolean;
  onApplyFormatPainter?: (target: SlideObjectProjection) => void;
  /**
   * Imperative bridge for the Ribbon while the in-canvas textarea is being edited: the host
   * registers a run-style applier so Ribbon font controls can target the textarea selection
   * instead of the whole object. Null whenever no text object is being edited.
   */
  runStyleApplierRef?: { current: ((patch: RunTextStylePatch) => void) | null };
}) {
  const scrollSectionRef = useRef<HTMLElement | null>(null);
  const prevOverlayHeightRef = useRef(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const onViewportSizeChangeRef = useRef(onViewportSizeChange);
  onViewportSizeChangeRef.current = onViewportSizeChange;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const navStateRef = useRef({
    canGoPrev: canGoPrevSlide,
    canGoNext: canGoNextSlide,
    onStepSlide,
    ribbonOverlayHeight,
    editing: false,
  });
  navStateRef.current = {
    canGoPrev: canGoPrevSlide,
    canGoNext: canGoNextSlide,
    onStepSlide,
    ribbonOverlayHeight,
    editing: navStateRef.current.editing,
  };
  const pendingSlideEntryRef = useRef<-1 | 1 | null>(null);

  useEffect(() => {
    const sc = scrollSectionRef.current;
    if (!sc) return;
    const report = () => {
      const w = sc.clientWidth;
      const h = sc.clientHeight;
      if (w > 0 && h > 0) onViewportSizeChangeRef.current?.({ w, h });
    };
    report();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(report) : null;
    ro?.observe(sc);
    window.addEventListener("resize", report);

    let lastScrollTop = sc.scrollTop;
    let lastScrollMovedAt = 0;
    let lastWheelAt = 0;
    let lastTurnAt = 0;
    let overscrollAccum = 0;

    const onScroll = () => {
      if (Math.abs(sc.scrollTop - lastScrollTop) > 0.5) {
        lastScrollTop = sc.scrollTop;
        lastScrollMovedAt = performance.now();
        overscrollAccum = 0;
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        if (!onZoomChangeRef.current) return;
        event.preventDefault();
        onZoomChangeRef.current(stepZoom(zoomRef.current, event.deltaY < 0 ? ZOOM.step : -ZOOM.step));
        return;
      }

      const { canGoPrev, canGoNext, onStepSlide: stepSlide, editing } = navStateRef.current;
      if (!stepSlide || editing) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || Math.abs(event.deltaY) < 1) {
        return;
      }

      const maxScrollTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
      const isScrollable = maxScrollTop > 2;
      const atTop = sc.scrollTop <= 1;
      const atBottom = sc.scrollTop >= maxScrollTop - 1;
      const dir: -1 | 1 = event.deltaY > 0 ? 1 : -1;

      // 页面内部尚可滚动时，优先滚动页面本身
      if ((dir === 1 && !atBottom) || (dir === -1 && !atTop)) {
        overscrollAccum = 0;
        return;
      }
      // 已到首/尾页边界则不再拦截
      if ((dir === 1 && !canGoNext) || (dir === -1 && !canGoPrev)) {
        overscrollAccum = 0;
        return;
      }

      const now = performance.now();
      const gap = now - lastWheelAt;
      lastWheelAt = now;

      // 刚翻页后的冷却期内吞掉触控板惯性余波，避免一次滑动连跳多页
      if (now - lastTurnAt < 340) {
        event.preventDefault();
        overscrollAccum = 0;
        return;
      }

      // 可滚动页面刚撞到底/顶时，等滚轮停顿或过 140ms 惯性后再响应继续滚动翻页
      if (isScrollable && now - lastScrollMovedAt < 140 && gap < 120) {
        overscrollAccum = 0;
        return;
      }

      event.preventDefault();
      if (gap > 260 || (overscrollAccum !== 0 && Math.sign(overscrollAccum) !== dir)) {
        overscrollAccum = 0;
      }
      // 兼容鼠标按行滚动（deltaMode === 1）与像素滚动
      const normDelta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      overscrollAccum += normDelta;

      if (Math.abs(overscrollAccum) >= 48) {
        overscrollAccum = 0;
        lastTurnAt = now;
        pendingSlideEntryRef.current = dir;
        stepSlide(dir);
      }
    };
    let gestureBase = zoomRef.current;
    const onGestureStart = () => {
      gestureBase = zoomRef.current;
    };
    const onGestureChange = (event: Event) => {
      const s = (event as unknown as { scale?: number }).scale;
      if (typeof s !== "number" || !Number.isFinite(s) || !onZoomChangeRef.current) return;
      onZoomChangeRef.current(clampZoom(gestureBase * s));
    };
    sc.addEventListener("scroll", onScroll, { passive: true });
    sc.addEventListener("wheel", onWheel, { passive: false });
    sc.addEventListener("gesturestart", onGestureStart);
    sc.addEventListener("gesturechange", onGestureChange);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", report);
      sc.removeEventListener("scroll", onScroll);
      sc.removeEventListener("wheel", onWheel);
      sc.removeEventListener("gesturestart", onGestureStart);
      sc.removeEventListener("gesturechange", onGestureChange);
    };
  }, []);

  // 翻页后同步新页起始滚动位置：向下翻页落到新页顶部（兼容覆盖式工具栏），向上翻页落到上一页底部。
  useLayoutEffect(() => {
    const dir = pendingSlideEntryRef.current;
    if (!dir) return;
    pendingSlideEntryRef.current = null;
    const sc = scrollSectionRef.current;
    if (!sc) return;
    const maxScrollTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
    if (dir === 1) {
      sc.scrollTop = Math.min(maxScrollTop, navStateRef.current.ribbonOverlayHeight);
    } else {
      sc.scrollTop = maxScrollTop;
    }
  }, [slideKey]);

  useViewportCenterZoom({
    scrollRef: scrollSectionRef,
    scale: mainScale,
    policy: "both-recenter",
    topInset: ribbonOverlayHeight,
    resetKey: _relPath ?? null,
  });

  // 覆盖式 Ribbon 开合时同步补偿滚动位置：画布内容视觉位置不跳动，且向上滚动可露出被盖住的页首与标尺。
  useLayoutEffect(() => {
    const prev = prevOverlayHeightRef.current;
    const next = ribbonOverlayHeight;
    if (Math.abs(prev - next) < 0.5) return;
    const sc = scrollSectionRef.current;
    if (sc) {
      sc.scrollTop = Math.max(0, sc.scrollTop + (next - prev));
    }
    prevOverlayHeightRef.current = next;
  }, [ribbonOverlayHeight]);
  const [interaction, setInteraction] = useState<InteractionState | null>(null);
  const [multiSelectedKeys, setMultiSelectedKeys] = useState<string[]>([]);
  useEffect(() => {
    onMultiSelectedKeysChange?.(multiSelectedKeys);
  }, [multiSelectedKeys, onMultiSelectedKeysChange]);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  navStateRef.current.editing = editingKey !== null;
  const [editingDraft, setEditingDraft] = useState("");
  const imeComposingRef = useRef(false);
  const inlineTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  // Table-cell direct editing state. The ref mirrors the state so Enter + blur cannot commit
  // the same cell twice (React state may not have flushed before the blur handler runs).
  const [cellEdit, setCellEdit] = useState<CellEditState | null>(null);
  const cellEditRef = useRef<CellEditState | null>(null);
  const cellComposingRef = useRef(false);
  const setCellEditState = (next: CellEditState | null) => {
    cellEditRef.current = next;
    setCellEdit(next);
  };

  const objects = activeProjSlide?.objects ?? [];

  // Reset inline edit & multi-selection on slide switch
  useEffect(() => {
    setEditingKey(null);
    setMultiSelectedKeys([]);
    setCellEditState(null);
  }, [activeProjSlide?.slidePart]);

  // Global mousemove/mouseup for 60fps move / 8-handle resize / rotate / marquee
  useEffect(() => {
    if (!interaction) return;
    const onMove = (ev: MouseEvent) => {
      if (interaction.mode === "move") {
        const dxEmu = pxToEmu((ev.clientX - interaction.startClientX) / mainScale);
        const dyEmu = pxToEmu((ev.clientY - interaction.startClientY) / mainScale);
        const raw: EmuBox = {
          x: Math.max(0, interaction.obj.x + dxEmu),
          y: Math.max(0, interaction.obj.y + dyEmu),
          cx: interaction.obj.cx,
          cy: interaction.obj.cy,
        };
        const objK = objectKey(interaction.obj);
        const others: EmuBox[] = objects
          .filter((o) => objectKey(o) !== objK)
          .map((o) => ({ x: o.x, y: o.y, cx: o.cx, cy: o.cy }));
        const snap = ev.altKey
          ? { snappedX: raw.x, snappedY: raw.y, guides: [] }
          : computeSmartSnap(raw, others, slideSize);
        setInteraction({
          ...interaction,
          preview: { ...raw, x: snap.snappedX, y: snap.snappedY },
          guides: snap.guides,
        });
      } else if (interaction.mode === "resize") {
        const dxEmu = pxToEmu((ev.clientX - interaction.startClientX) / mainScale);
        const dyEmu = pxToEmu((ev.clientY - interaction.startClientY) / mainScale);
        const nextBox = computeResizedRect(
          {
            x: interaction.obj.x,
            y: interaction.obj.y,
            cx: interaction.obj.cx,
            cy: interaction.obj.cy,
          },
          interaction.handle,
          dxEmu,
          dyEmu,
          ev.shiftKey,
        );
        setInteraction({ ...interaction, preview: nextBox });
      } else if (interaction.mode === "rotate") {
        const rot60k = computeRotation60000ths(
          interaction.centerClientX,
          interaction.centerClientY,
          ev.clientX,
          ev.clientY,
          ev.shiftKey,
        );
        setInteraction({ ...interaction, rot60k });
      } else if (interaction.mode === "marquee") {
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        setInteraction({
          ...interaction,
          curX: ev.clientX - rect.left,
          curY: ev.clientY - rect.top,
        });
      }
    };

    const onUp = () => {
      const cur = interaction;
      setInteraction(null);
      if (cur.mode === "move") {
        if (cur.preview.x === cur.obj.x && cur.preview.y === cur.obj.y) return;
        onCommitOps([
          {
            kind: "set_geometry",
            target: cur.obj.refId,
            x: cur.preview.x,
            y: cur.preview.y,
            cx: cur.preview.cx,
            cy: cur.preview.cy,
            rot: cur.obj.rot,
          },
        ]);
      } else if (cur.mode === "resize") {
        if (
          cur.preview.x === cur.obj.x &&
          cur.preview.y === cur.obj.y &&
          cur.preview.cx === cur.obj.cx &&
          cur.preview.cy === cur.obj.cy
        ) {
          return;
        }
        onCommitOps([
          {
            kind: "set_geometry",
            target: cur.obj.refId,
            x: cur.preview.x,
            y: cur.preview.y,
            cx: cur.preview.cx,
            cy: cur.preview.cy,
            rot: cur.obj.rot,
          },
        ]);
      } else if (cur.mode === "rotate") {
        if (cur.rot60k === cur.obj.rot) return;
        onCommitOps([
          {
            kind: "set_geometry",
            target: cur.obj.refId,
            x: cur.obj.x,
            y: cur.obj.y,
            cx: cur.obj.cx,
            cy: cur.obj.cy,
            rot: cur.rot60k,
          },
        ]);
      } else if (cur.mode === "marquee") {
        const x1 = Math.min(cur.startX, cur.curX);
        const y1 = Math.min(cur.startY, cur.curY);
        const x2 = Math.max(cur.startX, cur.curX);
        const y2 = Math.max(cur.startY, cur.curY);
        if (x2 - x1 < 6 || y2 - y1 < 6) return;
        const boxEmu: EmuBox = {
          x: pxToEmu(x1 / mainScale),
          y: pxToEmu(y1 / mainScale),
          cx: pxToEmu((x2 - x1) / mainScale),
          cy: pxToEmu((y2 - y1) / mainScale),
        };
        const hit = objects
          .filter((o) => rectsIntersect(boxEmu, { x: o.x, y: o.y, cx: o.cx, cy: o.cy }))
          .map(objectKey);
        if (hit.length > 0) {
          setMultiSelectedKeys(hit);
          onSelectKey(hit[0]!);
        }
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [interaction, mainScale, objects, slideSize, onCommitOps, onSelectKey]);

  const startInlineEdit = (obj: SlideObjectProjection) => {
    if (!obj.capabilities.includes("edit_text")) return;
    const k = objectKey(obj);
    onSelectKey(k);
    setEditingKey(k);
    setEditingDraft(obj.text ?? "");
  };

  const commitInlineEdit = async (obj: SlideObjectProjection) => {
    const nextVal = editingDraft;
    setEditingKey(null);
    if (nextVal !== (obj.text ?? "")) {
      const displayEl = findMatchingSlideElement(displaySlide.elements, obj);
      const ops = buildSurgicalTextOps(obj, displayEl, nextVal);
      if (ops.length > 0) {
        await onCommitOps(ops);
      }
    }
  };

  // DEF-R2-P2-02: the host flushes the pending inline draft before ⌘S so the save snapshot
  // always includes the characters currently visible in the textarea.
  useEffect(() => {
    if (!commitEditingRef) return;
    commitEditingRef.current = async () => {
      if (!editingKey) return;
      const target = objects.find((object) => objectKey(object) === editingKey);
      if (target) await commitInlineEdit(target);
    };
    return () => {
      if (commitEditingRef) commitEditingRef.current = null;
    };
  }, [commitEditingRef, editingKey, editingDraft, objects, displaySlide, onCommitOps]);

  // Apply a character-formatting patch to the textarea's current selection (or current word
  // when collapsed) via `set_run_text_style`. The quick-bar intercepts mousedown so the
  // textarea keeps focus and its selection while the patch is emitted.
  const applyRunStylePatch = (obj: SlideObjectProjection, patch: RunTextStylePatch) => {
    if (imeComposingRef.current) return;
    const textarea = inlineTextAreaRef.current;
    if (!textarea) return;
    const selection = {
      start: textarea.selectionStart ?? 0,
      end: textarea.selectionEnd ?? 0,
    };
    const ops = buildRunStyleOps(
      obj,
      findMatchingSlideElement(displaySlide.elements, obj),
      selection,
      patch,
    );
    if (ops.length > 0) onCommitOps(ops);
  };

  const openTableCellAt = (
    obj: SlideObjectProjection,
    clientX: number,
    clientY: number,
  ): boolean => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return false;
    const hit = hitTestTableCell(
      obj.tableCells,
      pxToEmu((clientX - rect.left) / mainScale),
      pxToEmu((clientY - rect.top) / mainScale),
    );
    if (!hit) return false;
    const expectedText = readTableCellText(
      findMatchingSlideElement(displaySlide.elements, obj),
      hit.row,
      hit.col,
    );
    setCellEditState({
      obj,
      row: hit.row,
      col: hit.col,
      rect: { x: hit.x, y: hit.y, cx: hit.cx, cy: hit.cy },
      expectedText,
      value: expectedText ?? "",
    });
    return true;
  };

  const commitTableCellEdit = () => {
    const cur = cellEditRef.current;
    if (!cur) return;
    cellEditRef.current = null;
    setCellEdit(null);
    if (cur.value === (cur.expectedText ?? "")) return;
    const op: Extract<PptxOp, { kind: "set_table_cell" }> = {
      kind: "set_table_cell",
      target: cur.obj.refId,
      row: cur.row,
      col: cur.col,
      newText: cur.value,
    };
    // `expectedText` comes from the current parsed grid when available; older/unknown
    // projections omit the optimistic-concurrency guard instead of inventing a value.
    if (cur.expectedText !== null) op.expectedText = cur.expectedText;
    onCommitOps([op]);
  };

  const cancelTableCellEdit = () => {
    cellEditRef.current = null;
    setCellEdit(null);
  };

  const selectedObj = objects.find((o) => objectKey(o) === selectedKey) ?? null;
  // Publish the active run-style applier for Ribbon controls (null outside text editing).
  if (runStyleApplierRef) {
    const editingObj = editingKey
      ? objects.find((o) => objectKey(o) === editingKey) ?? null
      : null;
    runStyleApplierRef.current = editingObj
      ? (patch) => applyRunStylePatch(editingObj, patch)
      : null;
  }
  const slideHasPendingAi = Boolean(
    pendingAiCard &&
      activeProjSlide &&
      (!pendingAiCard.affectedSlideParts?.length ||
        pendingAiCard.affectedSlideParts.includes(activeProjSlide.slidePart)),
  );

  return (
    <section
      ref={scrollSectionRef}
      aria-label="幻灯片画布"
      onClick={() => {
        onSelectKey(null);
        setMultiSelectedKeys([]);
        setEditingKey(null);
      }}
      style={{
        flex: 1,
        overflow: "auto",
        display: "flex",
        flexDirection: "column",
        padding: 0,
        boxSizing: "border-box",
        background: "var(--canvas-bg, #edeae4)",
      }}
    >
      {ribbonOverlayHeight > 0 && (
        <div style={{ height: ribbonOverlayHeight, flexShrink: 0 }} aria-hidden="true" />
      )}
      <div
        style={{
          flex: "1 0 auto",
          display: "flex",
          minWidth: "fit-content",
          width: "100%",
          minHeight: "100%",
          padding: "28px 24px",
          boxSizing: "border-box",
        }}
      >
      <div
        ref={stageRef}
        data-testid="pptx-canvas-stage"
        data-pptx-stage-hosting="editor"
        onMouseDown={(ev) => {
          if (ev.target !== ev.currentTarget) return;
          const rect = stageRef.current?.getBoundingClientRect();
          if (!rect) return;
          const sx = ev.clientX - rect.left;
          const sy = ev.clientY - rect.top;
          setInteraction({ mode: "marquee", startX: sx, startY: sy, curX: sx, curY: sy });
        }}
        style={{
          position: "relative",
          flexShrink: 0,
          margin: "auto",
          boxShadow: slideHasPendingAi
            ? "0 0 0 2.5px #2563eb, 0 12px 32px rgba(37, 99, 235, 0.22)"
            : "0 8px 28px rgba(15, 23, 42, 0.14)",
          background: "#ffffff",
        }}
      >
        {/* Binder AI Canvas Diff Halo Pill */}
        {slideHasPendingAi && pendingAiCard && (
          <div
            data-testid="pptx-ai-diff-halo"
            onClick={(ev) => ev.stopPropagation()}
            style={{
              position: "absolute",
              top: "-30px",
              right: "0px",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "3px 8px",
              borderRadius: "999px",
              background: "#eff6ff",
              border: "1px solid #93c5fd",
              color: "#1d4ed8",
              fontSize: "11px",
              fontWeight: 600,
              zIndex: 35,
            }}
          >
            <span>✦ AI 候选修改（{pendingAiCard.opCount} 项）</span>
            {onAcceptAiCard && (
              <button
                type="button"
                className="ed-tb-btn pptx-canvas-badge"
                onClick={() => onAcceptAiCard(pendingAiCard.diffId)}
              >
                接受
              </button>
            )}
            {onRejectAiCard && (
              <button
                type="button"
                className="ed-tb-btn pptx-canvas-badge"
                onClick={() => onRejectAiCard(pendingAiCard.diffId)}
              >
                拒绝
              </button>
            )}
          </div>
        )}
        {/* Bottom layer: Pixel-Fidelity OOXML Slide Renderer */}
        <div className="pptx-canvas-passthrough">
          <PptxSlideView
            slide={displaySlide}
            size={slideSize}
            mediaUrls={mediaUrls}
            scale={mainScale}
            interactive={false}
            slideIndex={slideIndex}
          />
        </div>

        {/* Center-Symmetric PowerPoint Rulers (Phase 2) */}
        {showRulers && (
          <>
            <div
              data-testid="pptx-ruler-h"
              aria-hidden="true"
              style={{
                position: "absolute",
                top: "-20px",
                left: 0,
                width: "100%",
                height: "18px",
                background: "var(--bg-elevated, #faf8f4)",
                border: "0.5px solid var(--rule, #d1d5db)",
                borderRadius: "3px 3px 0 0",
                display: "flex",
                alignItems: "flex-end",
                justifyContent: "space-between",
                padding: "0 6px",
                boxSizing: "border-box",
                fontSize: "9px",
                fontFamily: "var(--font-mono)",
                color: "var(--ink-4, #64748b)",
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              {[-16, -12, -8, -4, 0, 4, 8, 12, 16].map((cm) => (
                <span key={cm}>{Math.abs(cm)}</span>
              ))}
            </div>
            <div
              data-testid="pptx-ruler-v"
              aria-hidden="true"
              style={{
                position: "absolute",
                top: 0,
                left: "-22px",
                width: "20px",
                height: "100%",
                background: "var(--bg-elevated, #faf8f4)",
                border: "0.5px solid var(--rule, #d1d5db)",
                borderRadius: "3px 0 0 3px",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 0",
                boxSizing: "border-box",
                fontSize: "9px",
                fontFamily: "var(--font-mono)",
                color: "var(--ink-4, #64748b)",
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              {[-8, -4, 0, 4, 8].map((cm) => (
                <span key={cm}>{Math.abs(cm)}</span>
              ))}
            </div>
          </>
        )}

        {/* Alignment Gridlines Overlay (Phase 2) */}
        {showGrid && (
          <div
            data-testid="pptx-grid-overlay"
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              zIndex: 8,
              backgroundImage:
                "linear-gradient(to right, rgba(148, 163, 184, 0.25) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.25) 1px, transparent 1px)",
              backgroundSize: "24px 24px",
            }}
          />
        )}

        {/* Direct-Manipulation Interaction Overlay */}
        <div
          style={{ position: "absolute", inset: 0 }}
          onMouseDown={(ev) => {
            // The overlay covers the whole stage, so an empty-area press targets this layer
            // rather than the stage itself; without this handler marquee selection never
            // started (B8).
            if (ev.target !== ev.currentTarget) return;
            const rect = stageRef.current?.getBoundingClientRect();
            if (!rect) return;
            const sx = ev.clientX - rect.left;
            const sy = ev.clientY - rect.top;
            setInteraction({ mode: "marquee", startX: sx, startY: sy, curX: sx, curY: sy });
          }}
        >
          {objects.map((obj) => {
            const key = objectKey(obj);
            const isSelected = key === selectedKey || multiSelectedKeys.includes(key);
            const isPrimarySelected = key === selectedKey;
            const isEditing = editingKey === key;

            const activeBox: EmuBox =
              interaction &&
              (interaction.mode === "move" || interaction.mode === "resize") &&
              objectKey(interaction.obj) === key
                ? interaction.preview
                : { x: obj.x, y: obj.y, cx: obj.cx, cy: obj.cy };

            const activeRot =
              interaction && interaction.mode === "rotate" && objectKey(interaction.obj) === key
                ? interaction.rot60k
                : obj.rot;

            const left = emuToPx(activeBox.x) * mainScale;
            const top = emuToPx(activeBox.y) * mainScale;
            const width = Math.max(20, emuToPx(activeBox.cx) * mainScale);
            const height = Math.max(20, emuToPx(activeBox.cy) * mainScale);
            const deg = activeRot ? activeRot / 60000 : 0;
            const compositeObjKey = `${obj.refId.slidePart}::${obj.refId.shapeId}`;
            const isAiModifiedObj = Boolean(
              pendingAiCard?.affectedObjectKeys?.includes(compositeObjKey),
            );
            const isUnsavedObj = Boolean(unsavedHighlightKeys?.has(compositeObjKey));
            const isFocusedUnsavedObj = isUnsavedObj && focusedUnsavedKey === compositeObjKey;

            return (
              <div
                key={key}
                data-testid={`pptx-obj-${obj.refId.shapeId}`}
                data-ai-modified={isAiModifiedObj ? "true" : undefined}
                onClick={(ev) => {
                  ev.stopPropagation();
                  // Armed format painter consumes the next object click (Esc cancels).
                  if (formatPainterActive && onApplyFormatPainter) {
                    onApplyFormatPainter(obj);
                    onSelectKey(key);
                    return;
                  }
                  if (ev.shiftKey) {
                    setMultiSelectedKeys((prev) =>
                      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
                    );
                  } else {
                    setMultiSelectedKeys([]);
                  }
                  onSelectKey(key);
                }}
                onDoubleClick={(ev) => {
                  ev.stopPropagation();
                  if (obj.tableCells?.length) {
                    // Table cells are edited through projected rects (merged cells use the
                    // origin span rect); tables have no inline text body to edit.
                    onSelectKey(key);
                    openTableCellAt(obj, ev.clientX, ev.clientY);
                    return;
                  }
                  startInlineEdit(obj);
                }}
                onMouseDown={(ev) => {
                  if (isEditing || !obj.capabilities.includes("move_resize")) return;
                  ev.stopPropagation();
                  onSelectKey(key);
                  setInteraction({
                    mode: "move",
                    obj,
                    startClientX: ev.clientX,
                    startClientY: ev.clientY,
                    preview: { x: obj.x, y: obj.y, cx: obj.cx, cy: obj.cy },
                    guides: [],
                  });
                }}
                style={{
                  position: "absolute",
                  left,
                  top,
                  width,
                  height,
                  transform: deg ? `rotate(${deg}deg)` : undefined,
                  transformOrigin: "center center",
                  cursor: formatPainterActive
                    ? "copy"
                    : isEditing
                      ? "text"
                      : obj.capabilities.includes("move_resize")
                        ? "move"
                        : "default",
                  border: isSelected
                    ? "1.5px solid var(--rust, #b45309)"
                    : isFocusedUnsavedObj
                      ? "2px solid var(--forest, #15803d)"
                      : isUnsavedObj
                        ? "1.5px solid var(--forest, #15803d)"
                        : isAiModifiedObj
                          ? "1.5px solid #2563eb"
                          : "1px dashed transparent",
                  background: isUnsavedObj && !isEditing
                    ? (isFocusedUnsavedObj ? "rgba(21, 128, 61, 0.14)" : "rgba(21, 128, 61, 0.08)")
                    : undefined,
                  boxShadow:
                    isFocusedUnsavedObj
                      ? "0 0 0 2px rgba(21, 128, 61, 0.28)"
                      : isAiModifiedObj && !isSelected
                        ? "0 0 0 2px rgba(37, 99, 235, 0.22)"
                        : undefined,
                  boxSizing: "border-box",
                }}
              >
                {isAiModifiedObj && !isEditing && (
                  <span
                    data-testid={`pptx-obj-ai-badge-${obj.refId.shapeId}`}
                    style={{
                      position: "absolute",
                      top: "-16px",
                      left: "0px",
                      fontSize: "9px",
                      fontWeight: 700,
                      padding: "1px 5px",
                      borderRadius: "4px",
                      background: "#2563eb",
                      color: "#ffffff",
                      pointerEvents: "none",
                      whiteSpace: "nowrap",
                      zIndex: 25,
                    }}
                  >
                    ✦ AI 已修改
                  </span>
                )}
                {/* WYSIWYG In-Place Canvas Text Editor + run-level character quick-bar */}
                {isEditing && (
                  <>
                    <textarea
                      ref={inlineTextAreaRef}
                      autoFocus
                      aria-label={`画布原地编辑 ${obj.name || obj.refId.shapeId}`}
                      data-testid="pptx-inline-text-editor"
                      value={editingDraft}
                      onClick={(ev) => ev.stopPropagation()}
                      onMouseDown={(ev) => ev.stopPropagation()}
                      onChange={(ev) => setEditingDraft(ev.target.value)}
                      onCompositionStart={() => {
                        imeComposingRef.current = true;
                      }}
                      onCompositionEnd={() => {
                        imeComposingRef.current = false;
                      }}
                      onKeyDown={(ev) => {
                        if (imeComposingRef.current) return;
                        if (ev.key === "Escape") {
                          ev.preventDefault();
                          setEditingKey(null);
                        } else if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
                          ev.preventDefault();
                          void commitInlineEdit(obj);
                        }
                      }}
                      onBlur={() => void commitInlineEdit(obj)}
                      style={{
                        position: "absolute",
                        inset: 0,
                        width: "100%",
                        height: "100%",
                        resize: "none",
                        border: "none",
                        outline: "2px solid var(--accent, #2563eb)",
                        padding: "4px 6px",
                        lineHeight: 1.3,
                        boxSizing: "border-box",
                        ...resolveInlineEditorStyle(displaySlide.elements, obj, mainScale),
                      }}
                    />
                    <div
                      data-testid="pptx-run-style-bar"
                      role="toolbar"
                      aria-label="选区字符格式"
                      onMouseDown={(ev) => {
                        // Keep the textarea focused and its selection alive while applying.
                        ev.preventDefault();
                        ev.stopPropagation();
                      }}
                      onClick={(ev) => ev.stopPropagation()}
                      style={{
                        position: "absolute",
                        left: 0,
                        top:
                          emuToPx(activeBox.y) * mainScale < 48
                            ? "calc(100% + 6px)"
                            : "-34px",
                        display: "flex",
                        alignItems: "center",
                        gap: "2px",
                        padding: "3px 5px",
                        borderRadius: "6px",
                        background: "var(--bg-card, #ffffff)",
                        border: "0.5px solid var(--rule, #d1d5db)",
                        boxShadow: "0 4px 12px rgba(15, 23, 42, 0.16)",
                        zIndex: 45,
                        fontSize: "11px",
                      }}
                    >
                      {(
                        [
                          { id: "bold", label: "加粗所选文字", text: "B", active: Boolean(obj.bold) },
                          { id: "italic", label: "斜体所选文字", text: "I", active: Boolean(obj.italic) },
                          { id: "underline", label: "下划线所选文字", text: "U", active: Boolean(obj.underline) },
                          { id: "strike", label: "删除线所选文字", text: "S", active: Boolean(obj.strikethrough) },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`ed-tb-btn${item.active ? " active" : ""}`}
                          data-testid={`pptx-run-style-${item.id}`}
                          aria-label={item.label}
                          aria-pressed={item.active}
                          onClick={() => {
                            const patch: RunTextStylePatch =
                              item.id === "bold"
                                ? { bold: !item.active }
                                : item.id === "italic"
                                  ? { italic: !item.active }
                                  : item.id === "underline"
                                    ? { underline: !item.active }
                                    : { strikethrough: !item.active };
                            applyRunStylePatch(obj, patch);
                          }}
                          style={{
                            minWidth: "20px",
                            height: "20px",
                            padding: "0 3px",
                            fontWeight: item.id === "bold" ? 700 : 400,
                            fontStyle: item.id === "italic" ? "italic" : "normal",
                            textDecoration:
                              item.id === "underline"
                                ? "underline"
                                : item.id === "strike"
                                  ? "line-through"
                                  : "none",
                          }}
                        >
                          {item.text}
                        </button>
                      ))}
                      <span aria-hidden="true" className="pptx-canvas-divider" />
                      <button
                        type="button"
                        className="ed-tb-btn"
                        data-testid="pptx-run-style-size-dec"
                        aria-label="减小所选文字字号"
                        title="减小字号"
                        onClick={() =>
                          applyRunStylePatch(obj, {
                            fontSizePt: Math.max(8, Math.round((obj.fontSizePt ?? 18) - 2)),
                          })
                        }
                      >
                        A−
                      </button>
                      <span data-testid="pptx-run-style-size-value">{Math.round(obj.fontSizePt ?? 18)}</span>
                      <button
                        type="button"
                        className="ed-tb-btn"
                        data-testid="pptx-run-style-size-inc"
                        aria-label="增大所选文字字号"
                        title="增大字号"
                        onClick={() =>
                          applyRunStylePatch(obj, {
                            fontSizePt: Math.min(144, Math.round((obj.fontSizePt ?? 18) + 2)),
                          })
                        }
                      >
                        A+
                      </button>
                      <span aria-hidden="true" className="pptx-canvas-divider" />
                      {RUN_STYLE_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          className="ed-tb-btn"
                          data-testid={`pptx-run-style-color-${hex.slice(1)}`}
                          aria-label={`所选文字颜色 ${hex}`}
                          title={hex}
                          onClick={() => applyRunStylePatch(obj, { colorHex: hex })}
                          style={{
                            width: "16px",
                            height: "16px",
                            minWidth: "16px",
                            padding: 0,
                            borderRadius: "50%",
                            border: "1px solid rgba(15, 23, 42, 0.18)",
                            background: hex,
                          }}
                        />
                      ))}
                    </div>
                  </>
                )}

                {/* 8-Direction Resize Handles + Top Rotation Handle */}
                {isPrimarySelected && !isEditing && obj.capabilities.includes("move_resize") && (
                  <>
                    {HANDLES.map((h) => (
                      <div
                        key={h.id}
                        data-testid={`pptx-handle-${h.id}`}
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          setInteraction({
                            mode: "resize",
                            handle: h.id,
                            obj,
                            startClientX: ev.clientX,
                            startClientY: ev.clientY,
                            preview: { x: obj.x, y: obj.y, cx: obj.cx, cy: obj.cy },
                          });
                        }}
                        style={{
                          position: "absolute",
                          left: h.left,
                          top: h.top,
                          width: 9,
                          height: 9,
                          borderRadius: "2px",
                          background: "#ffffff",
                          border: "1.5px solid var(--rust, #b45309)",
                          cursor: h.cursor,
                          boxSizing: "border-box",
                        }}
                      />
                    ))}

                    {/* Top Rotation Stem & Handle */}
                    <div
                      data-testid="pptx-rotate-handle"
                      title="拖动旋转（按住 Shift 吸附 15°）"
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        const boxRect = (
                          ev.currentTarget.parentElement as HTMLElement
                        ).getBoundingClientRect();
                        setInteraction({
                          mode: "rotate",
                          obj,
                          centerClientX: boxRect.left + boxRect.width / 2,
                          centerClientY: boxRect.top + boxRect.height / 2,
                          rot60k: obj.rot,
                        });
                      }}
                      style={{
                        position: "absolute",
                        left: "calc(50% - 6px)",
                        top: "-26px",
                        width: 12,
                        height: 12,
                        borderRadius: "50%",
                        background: "#ffffff",
                        border: "1.5px solid var(--rust, #b45309)",
                        cursor: "grab",
                        boxSizing: "border-box",
                      }}
                    />
                  </>
                )}
              </div>
            );
          })}

          {/* Direct table-cell editing: span-rect highlight + in-place input */}
          {cellEdit && (
            <>
              <div
                data-testid="pptx-table-cell-active"
                aria-hidden="true"
                style={{
                  position: "absolute",
                  left: emuToPx(cellEdit.rect.x) * mainScale,
                  top: emuToPx(cellEdit.rect.y) * mainScale,
                  width: Math.max(8, emuToPx(cellEdit.rect.cx) * mainScale),
                  height: Math.max(8, emuToPx(cellEdit.rect.cy) * mainScale),
                  border: "2px solid var(--accent, #2563eb)",
                  background: "rgba(37, 99, 235, 0.08)",
                  boxSizing: "border-box",
                  pointerEvents: "none",
                  zIndex: 40,
                }}
              />
              <input
                autoFocus
                aria-label={`编辑表格单元格 第${cellEdit.row + 1}行 第${cellEdit.col + 1}列`}
                data-testid="pptx-table-cell-editor"
                value={cellEdit.value}
                onChange={(ev) => {
                  const next = { ...cellEdit, value: ev.target.value };
                  cellEditRef.current = next;
                  setCellEdit(next);
                }}
                onCompositionStart={() => {
                  cellComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  cellComposingRef.current = false;
                }}
                onKeyDown={(ev) => {
                  if (cellComposingRef.current) return;
                  if (ev.key === "Enter") {
                    ev.preventDefault();
                    commitTableCellEdit();
                  } else if (ev.key === "Escape") {
                    ev.preventDefault();
                    cancelTableCellEdit();
                  }
                }}
                onBlur={() => commitTableCellEdit()}
                onClick={(ev) => ev.stopPropagation()}
                onMouseDown={(ev) => ev.stopPropagation()}
                onDoubleClick={(ev) => ev.stopPropagation()}
                style={{
                  position: "absolute",
                  left: emuToPx(cellEdit.rect.x) * mainScale + 1,
                  top: emuToPx(cellEdit.rect.y) * mainScale + 1,
                  width: Math.max(8, emuToPx(cellEdit.rect.cx) * mainScale - 2),
                  height: Math.max(8, emuToPx(cellEdit.rect.cy) * mainScale - 2),
                  padding: "0 4px",
                  border: "none",
                  outline: "none",
                  background: "#ffffff",
                  color: "#0f172a",
                  font: "inherit",
                  fontSize: `${Math.max(10, Math.round(11 * Math.max(0.7, mainScale)))}px`,
                  boxSizing: "border-box",
                  zIndex: 41,
                }}
              />
            </>
          )}

          {/* Format painter armed hint */}
          {formatPainterActive && (
            <div
              data-testid="pptx-format-painter-hint"
              style={{
                position: "absolute",
                top: "6px",
                left: "6px",
                padding: "3px 8px",
                borderRadius: "999px",
                background: "#fef3c7",
                border: "1px solid #d97706",
                color: "#92400e",
                fontSize: "11px",
                fontWeight: 600,
                pointerEvents: "none",
                zIndex: 36,
              }}
            >
              格式刷已激活：点击目标对象应用格式 · Esc 取消
            </div>
          )}

          {/* Floating Object Quick Bar (above primary selected object) */}
          {selectedObj && !editingKey && !interaction && (
            <div
              data-testid="pptx-floating-bar"
              onClick={(ev) => ev.stopPropagation()}
              onMouseDown={(ev) => ev.stopPropagation()}
              style={{
                position: "absolute",
                left: Math.max(4, emuToPx(selectedObj.x) * mainScale),
                top:
                  emuToPx(selectedObj.y) * mainScale < 88
                    ? Math.min(
                        Math.max(4, emuToPx(slideSize.cy) * mainScale - 34),
                        emuToPx(selectedObj.y + selectedObj.cy) * mainScale + 8,
                      )
                    : Math.max(4, emuToPx(selectedObj.y) * mainScale - 36),
                display: "flex",
                alignItems: "center",
                gap: "3px",
                padding: "3px 6px",
                borderRadius: "6px",
                background: "var(--bg-card, #ffffff)",
                border: "0.5px solid var(--rule, #d1d5db)",
                boxShadow: "0 4px 12px rgba(15, 23, 42, 0.14)",
                zIndex: 30,
                fontSize: "11px",
              }}
            >
              {selectedObj.capabilities.includes("edit_text") && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-float-edit-text"
                  onClick={() => startInlineEdit(selectedObj)}
                >
                  编辑文字
                </button>
              )}
              {selectedObj.capabilities.includes("move_resize") && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-float-center-h"
                  onClick={() =>
                    onCommitOps([
                      {
                        kind: "set_geometry",
                        target: selectedObj.refId,
                        x: Math.max(0, Math.round((slideSize.cx - selectedObj.cx) / 2)),
                        y: selectedObj.y,
                        cx: selectedObj.cx,
                        cy: selectedObj.cy,
                        rot: selectedObj.rot,
                      },
                    ])
                  }
                >
                  水平居中
                </button>
              )}
              {selectedObj.capabilities.includes("z_order") && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() =>
                    onCommitOps([
                      { kind: "reorder_object", target: selectedObj.refId, action: "front" },
                    ])
                  }
                >
                  置顶
                </button>
              )}
              {onAiRewrite && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-float-ai-rewrite"
                  onClick={() => onAiRewrite()}
                >
                  ✦ AI 改写
                </button>
              )}
              {onGroupObjects && multiSelectedKeys.length >= 2 && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-float-group"
                  onClick={() => onGroupObjects()}
                >
                  组合
                </button>
              )}
              {onUngroupObjects && selectedObj.refId.groupPath.length > 0 && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-float-ungroup"
                  onClick={() => onUngroupObjects()}
                >
                  取消组合
                </button>
              )}
              {selectedObj.capabilities.includes("delete") && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() => {
                    onSelectKey(null);
                    onCommitOps([{ kind: "delete_object", target: selectedObj.refId }]);
                  }}
                >
                  删除
                </button>
              )}
            </div>
          )}

          {/* Smart Alignment Guides (Magenta 60fps snap lines) */}
          {interaction?.mode === "move" &&
            interaction.guides.map((g, i) =>
              g.axis === "x" ? (
                <div
                  key={`gx-${i}`}
                  data-testid="pptx-smart-guide"
                  style={{
                    position: "absolute",
                    left: emuToPx(g.posEmu) * mainScale,
                    top: emuToPx(g.startEmu) * mainScale,
                    width: "1px",
                    height: Math.max(1, emuToPx(g.endEmu - g.startEmu) * mainScale),
                    background: "#ec4899",
                    pointerEvents: "none",
                  }}
                />
              ) : (
                <div
                  key={`gy-${i}`}
                  data-testid="pptx-smart-guide"
                  style={{
                    position: "absolute",
                    left: emuToPx(g.startEmu) * mainScale,
                    top: emuToPx(g.posEmu) * mainScale,
                    width: Math.max(1, emuToPx(g.endEmu - g.startEmu) * mainScale),
                    height: "1px",
                    background: "#ec4899",
                    pointerEvents: "none",
                  }}
                />
              ),
            )}

          {/* Multi-Select Marquee Rectangle */}
          {interaction?.mode === "marquee" && (
            <div
              data-testid="pptx-marquee-box"
              style={{
                position: "absolute",
                left: Math.min(interaction.startX, interaction.curX),
                top: Math.min(interaction.startY, interaction.curY),
                width: Math.abs(interaction.curX - interaction.startX),
                height: Math.abs(interaction.curY - interaction.startY),
                background: "rgba(37, 99, 235, 0.10)",
                border: "1px solid #2563eb",
                pointerEvents: "none",
              }}
            />
          )}
        </div>
      </div>
      </div>
    </section>
  );
}
