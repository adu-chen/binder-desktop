import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type { Editor } from "@tiptap/core";
import type { TabStop } from "../../docxEngine/types";

export interface RulerIndents {
  marginLeft: number;
  marginRight: number;
  textIndent: number;
}

export const RULER_SNAP_PX = 4;
export const RULER_MIN_BODY_PX = 72;
export const PX_PER_CM = 96 / 2.54; // ~37.795px = 1cm at 96dpi
export const PX_PER_MM = PX_PER_CM / 10;
const DEFAULT_TAB_STEP_PX = 48; // 0.5 inch = 48px @96dpi

const INDENTABLE_BLOCKS = new Set(["paragraph", "heading", "blockquote"]);
export const TAB_STOP_CYCLE: ReadonlyArray<TabStop["val"]> = ["left", "center", "right", "decimal"];
const TAB_LEADER_CYCLE: ReadonlyArray<NonNullable<TabStop["leader"]>> = ["none", "dot", "hyphen", "underscore"];
const TAB_LEADER_LABELS: Record<string, string> = {
  none: "无前导符",
  dot: "点线引导",
  hyphen: "短划线引导",
  underscore: "下划线引导",
};
export const TAB_STOP_LABELS: Record<string, string> = {
  left: "左对齐",
  center: "居中",
  right: "右对齐",
  decimal: "小数点对齐",
};
export const TAB_STOP_GLYPHS: Record<string, string> = {
  left: "┗",
  center: "┻",
  right: "┛",
  decimal: "┻.",
};

/** 拖拽参考虚线 + 实时厘米读数浮标（Word 风格）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-EFFECT-ED-ED-EDIT-531
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=EditorAndGuideAxis | out=DragGuideCreated | effect=memory | does_not=own_db_truth
 */
export function createDragGuide(axis: "v" | "h", anchorRect: DOMRect) {
  const line = document.createElement("div");
  line.className = axis === "v" ? "ed-ruler-drag-guide ed-ruler-drag-guide-v" : "ed-ruler-drag-guide ed-ruler-drag-guide-h";
  if (axis === "v") {
    line.style.top = `${anchorRect.bottom}px`;
    line.style.height = `${Math.max(0, window.innerHeight - anchorRect.bottom)}px`;
  } else {
    line.style.left = `${anchorRect.right}px`;
    line.style.width = `${Math.max(0, window.innerWidth - anchorRect.right)}px`;
  }
  const tip = document.createElement("div");
  tip.className = "ed-ruler-drag-tip";
  document.body.append(line, tip);
  return {
    moveTo(clientPos: number, label: string) {
      if (axis === "v") {
        line.style.left = `${clientPos}px`;
        tip.style.left = `${Math.min(window.innerWidth - 96, Math.max(8, clientPos + 8))}px`;
        tip.style.top = `${anchorRect.bottom + 4}px`;
      } else {
        line.style.top = `${clientPos}px`;
        tip.style.left = `${anchorRect.right + 6}px`;
        tip.style.top = `${Math.min(window.innerHeight - 28, Math.max(8, clientPos - 10))}px`;
      }
      tip.textContent = label;
    },
    remove() {
      line.remove();
      tip.remove();
    },
  };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-255
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PixelsValue | out=CentimeterLabel | does_not=own_decision
 */
export function formatCm(px: number): string {
  const cm = px / PX_PER_CM;
  return `${(Math.round(cm * 100) / 100).toFixed(2)} cm`;
}

/** 按 left → center → right → decimal 顺序循环切换制表位对齐方式。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-256
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TabStopAlignment | out=NextTabStopAlignment | does_not=own_decision
 */
export function cycleTabStopAlign(val: TabStop["val"]): TabStop["val"] {
  const idx = TAB_STOP_CYCLE.indexOf(val);
  return TAB_STOP_CYCLE[(idx + 1) % TAB_STOP_CYCLE.length];
}

/** 按 none → dot → hyphen → underscore 顺序循环切换制表位前导符。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-257
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TabStopLeader | out=NextTabStopLeader | does_not=own_decision
 */
export function cycleTabStopLeader(leader?: TabStop["leader"]): NonNullable<TabStop["leader"]> {
  const current = leader ?? "none";
  const idx = TAB_LEADER_CYCLE.indexOf(current);
  return TAB_LEADER_CYCLE[(idx + 1) % TAB_LEADER_CYCLE.length];
}

/** 将 CSS 长度字符串（px / pt / em / cm）解析为近似像素值，无法解析返回 0。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-258
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CssLengthValue | out=PixelsValue | does_not=own_decision
 */
export function parseCssLengthPx(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return 0;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return 0;
  const m = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*(px|pt|em|rem|cm|mm)?$/);
  if (!m) return 0;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = m[2] ?? "px";
  switch (unit) {
    case "pt":
      return (n * 96) / 72;
    case "em":
    case "rem":
      return n * 16;
    case "cm":
      return (n * 96) / 2.54;
    case "mm":
      return (n * 96) / 25.4;
    default:
      return n;
  }
}

/** 标尺拖拽吸附到网格（默认 4px；Alt 键禁用吸附）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-259
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PixelsAndSnapFlag | out=SnappedPixels | does_not=own_decision
 */
export function snapRulerPx(px: number, snap = true): number {
  if (!Number.isFinite(px)) return 0;
  return snap ? Math.round(px / RULER_SNAP_PX) * RULER_SNAP_PX : Math.round(px);
}

/** 限幅左缩进、右缩进与首行缩进，确保正文区至少保留 RULER_MIN_BODY_PX 宽度。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-260
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RulerIndentsAndBodyWidth | out=ClampedRulerIndents | does_not=own_decision
 */
export function clampRulerIndents(
  raw: RulerIndents,
  bodyWidth: number,
): RulerIndents {
  const usable = Math.max(RULER_MIN_BODY_PX, bodyWidth);
  const maxLeft = Math.max(0, usable - RULER_MIN_BODY_PX - Math.max(0, raw.marginRight));
  const marginLeft = Math.max(0, Math.min(maxLeft, raw.marginLeft));
  const maxRight = Math.max(0, usable - RULER_MIN_BODY_PX - marginLeft);
  const marginRight = Math.max(0, Math.min(maxRight, raw.marginRight));
  const minFirst = -marginLeft;
  const maxFirst = Math.max(0, usable - marginLeft - marginRight - 36);
  const textIndent = Math.max(minFirst, Math.min(maxFirst, raw.textIndent));
  return {
    marginLeft: Math.round(marginLeft),
    marginRight: Math.round(marginRight),
    textIndent: Math.round(textIndent),
  };
}

function readActiveBlockIndents(editor: Editor | null): RulerIndents {
  if (!editor?.state) return { marginLeft: 0, marginRight: 0, textIndent: 0 };
  const $from = editor.state.selection.$from;
  for (let depth = $from.depth; depth >= 1; depth -= 1) {
    const node = $from.node(depth);
    if (INDENTABLE_BLOCKS.has(node.type.name)) {
      return {
        marginLeft: Math.round(parseCssLengthPx(node.attrs.marginLeft)),
        marginRight: Math.round(parseCssLengthPx(node.attrs.marginRight)),
        textIndent: Math.round(parseCssLengthPx(node.attrs.textIndent)),
      };
    }
  }
  return { marginLeft: 0, marginRight: 0, textIndent: 0 };
}

function writeActiveBlockIndents(editor: Editor, patch: Partial<RulerIndents>): void {
  const { state, view } = editor;
  const { from, to } = state.selection;
  const tr = state.tr;
  let touched = false;

  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!INDENTABLE_BLOCKS.has(node.type.name)) return true;
    const nextAttrs = { ...node.attrs };
    if (patch.marginLeft !== undefined) {
      nextAttrs.marginLeft = patch.marginLeft === 0 ? null : `${patch.marginLeft}px`;
    }
    if (patch.marginRight !== undefined) {
      nextAttrs.marginRight = patch.marginRight === 0 ? null : `${patch.marginRight}px`;
    }
    if (patch.textIndent !== undefined) {
      nextAttrs.textIndent = patch.textIndent === 0 ? null : `${patch.textIndent}px`;
    }
    tr.setNodeMarkup(pos, undefined, nextAttrs);
    touched = true;
    return false;
  });

  if (touched && tr.docChanged) {
    view.dispatch(tr);
  }
}

function readActiveBlockTabs(editor: Editor | null): TabStop[] {
  if (!editor?.state) return [];
  const $from = editor.state.selection.$from;
  for (let depth = $from.depth; depth >= 1; depth -= 1) {
    const node = $from.node(depth);
    if (INDENTABLE_BLOCKS.has(node.type.name)) {
      const raw = node.attrs.ooxmlTabs;
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((t): t is TabStop => Boolean(t && typeof t === "object" && typeof t.pos === "number" && !t.rel))
        .map((t) => ({ pos: Math.round(t.pos), val: t.val ?? "left", leader: t.leader }))
        .sort((a, b) => a.pos - b.pos);
    }
  }
  return [];
}

function writeActiveBlockTabs(editor: Editor, tabs: TabStop[]): void {
  const { state, view } = editor;
  const { from, to } = state.selection;
  const tr = state.tr;
  let touched = false;

  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!INDENTABLE_BLOCKS.has(node.type.name)) return true;
    const nextAttrs = {
      ...node.attrs,
      ooxmlTabs: tabs.length ? tabs : null,
      ooxmlRawPPr: null,
    };
    tr.setNodeMarkup(pos, undefined, nextAttrs);
    touched = true;
    return false;
  });

  if (touched && tr.docChanged) {
    view.dispatch(tr);
  }
}

type HandleKind = "firstLine" | "hanging" | "left" | "right";
type MarginSide = "left" | "right";

/**
 * @GOV
 * codes: BR-ED-DATA-003-EFFECT-ED-ED-EDIT-099
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=tiptapEditorAndPageGeometry | out=interactiveRulerIndentTabAndMarginUpdate | does_not=write_disk_directly
 */
export function HorizontalRuler({
  editor,
  width,
  marginX,
  marginLeft: marginLeftProp,
  marginRight: marginRightProp,
  nextTabType = "left",
  onMarginsChange,
}: {
  editor: Editor | null;
  width: number;
  marginX: number;
  marginLeft?: number;
  marginRight?: number;
  nextTabType?: TabStop["val"];
  onMarginsChange?: (patch: { marginLeftMm?: number; marginRightMm?: number }) => void;
}) {
  const rulerRef = useRef<HTMLDivElement>(null);
  const [indents, setIndents] = useState<RulerIndents>(() => readActiveBlockIndents(editor));
  const [tabs, setTabs] = useState<TabStop[]>(() => readActiveBlockTabs(editor));
  const [dragging, setDragging] = useState<string | null>(null);
  const [marginPreview, setMarginPreview] = useState<{ left?: number; right?: number } | null>(null);
  const tabDraggedRef = useRef(false);

  const marginLeft = marginPreview?.left ?? (marginLeftProp ?? marginX);
  const marginRight = marginPreview?.right ?? (marginRightProp ?? marginX);

  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      setIndents(readActiveBlockIndents(editor));
      setTabs(readActiveBlockTabs(editor));
    };
    sync();
    editor.on("selectionUpdate", sync);
    editor.on("transaction", sync);
    return () => {
      editor.off("selectionUpdate", sync);
      editor.off("transaction", sync);
    };
  }, [editor]);

  const bodyWidth = Math.max(RULER_MIN_BODY_PX, width - marginLeft - marginRight);

  const getScale = () => {
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || width <= 0) return 1;
    const ratio = rect.width / width;
    return Number.isFinite(ratio) && ratio > 0.1 ? ratio : 1;
  };

  const commit = (next: RulerIndents) => {
    const clamped = clampRulerIndents(next, bodyWidth);
    setIndents(clamped);
    if (editor) writeActiveBlockIndents(editor, clamped);
  };

  const commitTabs = (nextTabs: TabStop[]) => {
    const sorted = [...nextTabs].sort((a, b) => a.pos - b.pos);
    setTabs(sorted);
    if (editor) writeActiveBlockTabs(editor, sorted);
  };

  const onTrackClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    if ((event.target as HTMLElement | null)?.closest(".ed-ruler-tab-stop, .ed-ruler-handle, .ed-ruler-margin-handle")) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = getScale();
    const clickX = (event.clientX - rect.left) / scale;
    const relPx = snapRulerPx(clickX - marginLeft, !event.altKey);
    if (relPx < RULER_SNAP_PX || relPx > bodyWidth - RULER_SNAP_PX) return;
    const posTwips = Math.round(relPx * 15);
    if (tabs.some((t) => Math.abs(t.pos - posTwips) < 60)) return;
    commitTabs([...tabs, { pos: posTwips, val: nextTabType }]);
  };

  const onTabStopClick = (idx: number, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (tabDraggedRef.current) {
      tabDraggedRef.current = false;
      return;
    }
    const next = tabs.map((t, i) => {
      if (i !== idx) return t;
      if (event.shiftKey) {
        const nextLeader = cycleTabStopLeader(t.leader);
        return { ...t, leader: nextLeader === "none" ? undefined : nextLeader };
      }
      return { ...t, val: cycleTabStopAlign(t.val) };
    });
    commitTabs(next);
  };

  const onTabStopDoubleClick = (idx: number, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    commitTabs(tabs.filter((_, i) => i !== idx));
  };

  const startTabDrag = (idx: number, event: PointerEvent<HTMLButtonElement>) => {
    if (!editor || event.button !== 0) return;
    event.stopPropagation();
    const rulerEl = rulerRef.current;
    if (!rulerEl) return;
    const rect = rulerEl.getBoundingClientRect();
    const scale = getScale();
    const startX = event.clientX;
    const startY = event.clientY;
    const origStop = tabs[idx];
    if (!origStop) return;
    const origPx = origStop.pos / 15;
    let moved = false;
    let guide: ReturnType<typeof createDragGuide> | null = null;
    let latestRelPx = origPx;
    let draggedOff = false;

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      const dxPx = (moveEvent.clientX - startX) / scale;
      const dyPx = moveEvent.clientY - startY;
      if (!moved && Math.abs(dxPx) < 3 && Math.abs(dyPx) < 3) return;
      if (!moved) {
        moved = true;
        tabDraggedRef.current = true;
        setDragging(`tab-${idx}`);
        guide = createDragGuide("v", rect);
      }
      draggedOff = dyPx > 24 || dyPx < -24;
      const snap = !moveEvent.altKey;
      latestRelPx = Math.max(
        RULER_SNAP_PX,
        Math.min(bodyWidth - RULER_SNAP_PX, snapRulerPx(origPx + dxPx, snap)),
      );
      const clientLineX = rect.left + (marginLeft + latestRelPx) * scale;
      guide?.moveTo(clientLineX, draggedOff ? "松开删除制表位" : `制表位 ${formatCm(latestRelPx)}`);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      guide?.remove();
      setDragging(null);
      if (!moved) return;
      if (draggedOff) {
        commitTabs(tabs.filter((_, i) => i !== idx));
      } else {
        const nextPos = Math.round(latestRelPx * 15);
        commitTabs(tabs.map((t, i) => (i === idx ? { ...t, pos: nextPos } : t)));
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onTabStopKeyDown = (idx: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!editor) return;
    const stop = tabs[idx];
    if (!stop) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      commitTabs(tabs.filter((_, i) => i !== idx));
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const stepTwips = (event.shiftKey ? 240 : 60) * (event.key === "ArrowRight" ? 1 : -1);
    const nextPos = Math.max(60, Math.min(Math.round((bodyWidth - RULER_SNAP_PX) * 15), stop.pos + stepTwips));
    commitTabs(tabs.map((t, i) => (i === idx ? { ...t, pos: nextPos } : t)));
  };

  const startDrag = (kind: HandleKind, event: PointerEvent<HTMLButtonElement>) => {
    if (!editor) return;
    event.preventDefault();
    event.stopPropagation();
    const rulerEl = rulerRef.current;
    const rect = rulerEl?.getBoundingClientRect();
    const startX = event.clientX;
    const scale = getScale();
    const start = { ...indents };
    setDragging(kind);
    const guide = rect ? createDragGuide("v", rect) : null;

    const kindLabel: Record<HandleKind, string> = {
      firstLine: "首行缩进",
      hanging: "悬挂缩进",
      left: "左缩进",
      right: "右缩进",
    };

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / scale;
      const snap = !moveEvent.altKey;
      let next: RulerIndents;
      if (kind === "left") {
        next = { ...start, marginLeft: snapRulerPx(start.marginLeft + dx, snap) };
      } else if (kind === "hanging") {
        // 悬挂缩进：移动其余行（marginLeft），但首行视觉位置保持不变
        const nextLeft = Math.max(0, snapRulerPx(start.marginLeft + dx, snap));
        const deltaLeft = nextLeft - start.marginLeft;
        next = { ...start, marginLeft: nextLeft, textIndent: start.textIndent - deltaLeft };
      } else if (kind === "right") {
        next = { ...start, marginRight: snapRulerPx(start.marginRight - dx, snap) };
      } else {
        next = { ...start, textIndent: snapRulerPx(start.textIndent + dx, snap) };
      }
      const clamped = clampRulerIndents(next, bodyWidth);
      commit(clamped);
      if (guide && rect) {
        const markerX =
          kind === "firstLine"
            ? marginLeft + clamped.marginLeft + clamped.textIndent
            : kind === "right"
              ? width - marginRight - clamped.marginRight
              : marginLeft + clamped.marginLeft;
        const valPx =
          kind === "firstLine"
            ? clamped.textIndent
            : kind === "right"
              ? clamped.marginRight
              : clamped.marginLeft;
        guide.moveTo(rect.left + markerX * scale, `${kindLabel[kind]} ${formatCm(valPx)}`);
      }
    };

    const onUp = () => {
      setDragging(null);
      guide?.remove();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startMarginDrag = (side: MarginSide, event: PointerEvent<HTMLButtonElement>) => {
    if (!onMarginsChange) return;
    event.preventDefault();
    event.stopPropagation();
    const rulerEl = rulerRef.current;
    const rect = rulerEl?.getBoundingClientRect();
    const startX = event.clientX;
    const scale = getScale();
    const origLeft = marginLeftProp ?? marginX;
    const origRight = marginRightProp ?? marginX;
    setDragging(`margin-${side}`);
    const guide = rect ? createDragGuide("v", rect) : null;
    let latestPx = side === "left" ? origLeft : origRight;

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / scale;
      const snap = !moveEvent.altKey;
      const minMarginPx = Math.round(8 * PX_PER_MM);
      if (side === "left") {
        const maxLeft = Math.max(minMarginPx, width - origRight - RULER_MIN_BODY_PX);
        latestPx = Math.max(minMarginPx, Math.min(maxLeft, snapRulerPx(origLeft + dx, snap)));
        setMarginPreview({ left: latestPx, right: origRight });
        if (guide && rect) {
          guide.moveTo(rect.left + latestPx * scale, `左边距 ${formatCm(latestPx)}`);
        }
      } else {
        const maxRight = Math.max(minMarginPx, width - origLeft - RULER_MIN_BODY_PX);
        latestPx = Math.max(minMarginPx, Math.min(maxRight, snapRulerPx(origRight - dx, snap)));
        setMarginPreview({ left: origLeft, right: latestPx });
        if (guide && rect) {
          guide.moveTo(rect.left + (width - latestPx) * scale, `右边距 ${formatCm(latestPx)}`);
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
      if (side === "left") {
        onMarginsChange({ marginLeftMm: nextMm });
      } else {
        onMarginsChange({ marginRightMm: nextMm });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onHandleKeyDown = (kind: HandleKind, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!editor) return;
    if (event.key === "Home") {
      event.preventDefault();
      if (kind === "left" || kind === "hanging") commit({ ...indents, marginLeft: 0 });
      else if (kind === "right") commit({ ...indents, marginRight: 0 });
      else commit({ ...indents, textIndent: 0 });
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = (event.shiftKey ? 16 : RULER_SNAP_PX) * (event.key === "ArrowRight" ? 1 : -1);
    if (kind === "left") commit({ ...indents, marginLeft: indents.marginLeft + step });
    else if (kind === "hanging") {
      const nextLeft = Math.max(0, indents.marginLeft + step);
      const deltaLeft = nextLeft - indents.marginLeft;
      commit({ ...indents, marginLeft: nextLeft, textIndent: indents.textIndent - deltaLeft });
    } else if (kind === "right") commit({ ...indents, marginRight: indents.marginRight - step });
    else commit({ ...indents, textIndent: indents.textIndent + step });
  };

  const leftPos = marginLeft + indents.marginLeft;
  const firstLinePos = marginLeft + indents.marginLeft + indents.textIndent;
  const rightPos = width - marginRight - indents.marginRight;

  // 构建以左页边距为 0cm 原点的标准 Word 刻度（1cm 主刻度数字 + 0.5cm 中刻度 + 0.25cm 细刻度）
  const ticks: Array<{ key: string; left: number; label?: string; kind: "major" | "mid" | "quarter"; inMargin?: boolean }> = [];
  for (let q = 1; q <= Math.floor((marginLeft / PX_PER_CM) * 4); q += 1) {
    const x = marginLeft - (q * PX_PER_CM) / 4;
    if (x < 3) break;
    if (q % 4 === 0) ticks.push({ key: `lm-${q}`, left: x, label: String(q / 4), kind: "major", inMargin: true });
    else if (q % 2 === 0) ticks.push({ key: `lmh-${q}`, left: x, kind: "mid", inMargin: true });
    else ticks.push({ key: `lmq-${q}`, left: x, kind: "quarter", inMargin: true });
  }
  ticks.push({ key: "zero", left: marginLeft, label: "0", kind: "major" });
  const bodyQuarters = Math.floor((bodyWidth / PX_PER_CM) * 4);
  for (let q = 1; q <= bodyQuarters; q += 1) {
    const x = marginLeft + (q * PX_PER_CM) / 4;
    if (x > width - marginRight - 2) break;
    if (q % 4 === 0) ticks.push({ key: `b-${q}`, left: x, label: String(q / 4), kind: "major" });
    else if (q % 2 === 0) ticks.push({ key: `bh-${q}`, left: x, kind: "mid" });
    else ticks.push({ key: `bq-${q}`, left: x, kind: "quarter" });
  }
  for (let q = 1; q <= Math.floor((marginRight / PX_PER_CM) * 4); q += 1) {
    const x = width - marginRight + (q * PX_PER_CM) / 4;
    if (x > width - 3) break;
    if (q % 4 === 0) ticks.push({ key: `rm-${q}`, left: x, label: String(q / 4), kind: "major", inMargin: true });
    else if (q % 2 === 0) ticks.push({ key: `rmh-${q}`, left: x, kind: "mid", inMargin: true });
    else ticks.push({ key: `rmq-${q}`, left: x, kind: "quarter", inMargin: true });
  }

  // 无自定义制表位时展示默认 0.5in 浅灰制表位短线（Word 标准）
  const defaultStops: number[] = [];
  if (tabs.length === 0) {
    for (let px = DEFAULT_TAB_STEP_PX; px < bodyWidth - 4; px += DEFAULT_TAB_STEP_PX) {
      defaultStops.push(marginLeft + px);
    }
  }

  return (
    <div
      ref={rulerRef}
      className={`ed-paper-ruler${dragging ? " is-dragging" : ""}`}
      aria-label="水平标尺"
      data-testid="ed-horizontal-ruler"
      style={{ width, "--ed-ruler-margin-x": `${marginLeft}px` } as CSSProperties}
    >
      <div className="ed-paper-ruler-track" onClick={onTrackClick}>
        <div className="ed-paper-ruler-margin-left" style={{ width: marginLeft }} />
        <div className="ed-paper-ruler-margin-right" style={{ width: marginRight }} />
        {ticks.map((t) => (
          <span
            key={t.key}
            className={
              "ed-paper-ruler-tick" +
              (t.kind === "mid" ? " minor" : t.kind === "quarter" ? " quarter" : "") +
              (t.inMargin ? " in-margin" : "")
            }
            style={{ left: t.left }}
          >
            {t.label ?? ""}
          </span>
        ))}
        {defaultStops.map((posPx) => (
          <span key={`dt-${posPx}`} className="ed-ruler-default-tab" style={{ left: posPx }} />
        ))}
      </div>

      {onMarginsChange && (
        <>
          <button
            type="button"
            role="slider"
            className="ed-ruler-margin-handle ed-ruler-margin-handle-left"
            aria-label="左边距"
            aria-valuemin={8}
            aria-valuemax={Math.round((width - marginRight - RULER_MIN_BODY_PX) / PX_PER_MM)}
            aria-valuenow={Math.round(marginLeft / PX_PER_MM)}
            title={`左边距 ${formatCm(marginLeft)}（左右拖拽调整页边距）`}
            style={{ left: marginLeft }}
            onPointerDown={(e) => startMarginDrag("left", e)}
            onClick={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            role="slider"
            className="ed-ruler-margin-handle ed-ruler-margin-handle-right"
            aria-label="右边距"
            aria-valuemin={8}
            aria-valuemax={Math.round((width - marginLeft - RULER_MIN_BODY_PX) / PX_PER_MM)}
            aria-valuenow={Math.round(marginRight / PX_PER_MM)}
            title={`右边距 ${formatCm(marginRight)}（左右拖拽调整页边距）`}
            style={{ left: width - marginRight }}
            onPointerDown={(e) => startMarginDrag("right", e)}
            onClick={(e) => e.stopPropagation()}
          />
        </>
      )}

      {tabs.map((stop, idx) => {
        const stopPx = marginLeft + Math.round(stop.pos / 15);
        const label = TAB_STOP_LABELS[stop.val] ?? stop.val;
        const glyph = TAB_STOP_GLYPHS[stop.val] ?? "┗";
        return (
          <button
            key={`${stop.pos}-${idx}`}
            type="button"
            className="ed-ruler-tab-stop"
            data-testid="ed-ruler-tab-stop"
            data-tab-val={stop.val}
            data-tab-leader={stop.leader ?? "none"}
            data-tab-pos={stop.pos}
            aria-label={`制表位 ${label} ${Math.round(stop.pos / 20)}pt`}
            title={`制表位（${label}，${TAB_LEADER_LABELS[stop.leader ?? "none"] ?? "无前导符"}，${formatCm(stop.pos / 15)}；拖拽移动，向下拖离或双击删除，单击切换对齐，Shift+单击切换前导符）`}
            style={{ left: stopPx }}
            onPointerDown={(e) => startTabDrag(idx, e)}
            onClick={(e) => onTabStopClick(idx, e)}
            onDoubleClick={(e) => onTabStopDoubleClick(idx, e)}
            onKeyDown={(e) => onTabStopKeyDown(idx, e)}
          >
            {glyph}
          </button>
        );
      })}

      <button
        type="button"
        role="slider"
        className="ed-ruler-handle ed-ruler-handle-first"
        aria-label="首行缩进"
        aria-valuemin={-indents.marginLeft}
        aria-valuemax={Math.max(0, bodyWidth - 36)}
        aria-valuenow={indents.textIndent}
        title={`首行缩进 ${formatCm(indents.textIndent)}（拖拽调整，双击清零）`}
        style={{ left: firstLinePos }}
        onPointerDown={(e) => startDrag("firstLine", e)}
        onDoubleClick={() => commit({ ...indents, textIndent: 0 })}
        onKeyDown={(e) => onHandleKeyDown("firstLine", e)}
      />
      <button
        type="button"
        role="slider"
        className="ed-ruler-handle ed-ruler-handle-hanging"
        aria-label="悬挂缩进"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, bodyWidth - RULER_MIN_BODY_PX)}
        aria-valuenow={indents.marginLeft}
        title={`悬挂缩进 ${formatCm(indents.marginLeft)}（仅移动其余行，首行保持不动；双击清零）`}
        style={{ left: leftPos }}
        onPointerDown={(e) => startDrag("hanging", e)}
        onDoubleClick={() => commit({ ...indents, marginLeft: 0 })}
        onKeyDown={(e) => onHandleKeyDown("hanging", e)}
      />
      <button
        type="button"
        role="slider"
        className="ed-ruler-handle ed-ruler-handle-left"
        aria-label="左缩进"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, bodyWidth - RULER_MIN_BODY_PX)}
        aria-valuenow={indents.marginLeft}
        title={`左缩进 ${formatCm(indents.marginLeft)}（首行与悬挂联动拖拽；双击清零）`}
        style={{ left: leftPos }}
        onPointerDown={(e) => startDrag("left", e)}
        onDoubleClick={() => commit({ ...indents, marginLeft: 0 })}
        onKeyDown={(e) => onHandleKeyDown("left", e)}
      />
      <button
        type="button"
        role="slider"
        className="ed-ruler-handle ed-ruler-handle-right"
        aria-label="右缩进"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, bodyWidth - RULER_MIN_BODY_PX)}
        aria-valuenow={indents.marginRight}
        title={`右缩进 ${formatCm(indents.marginRight)}（拖拽调整，双击清零）`}
        style={{ left: rightPos }}
        onPointerDown={(e) => startDrag("right", e)}
        onDoubleClick={() => commit({ ...indents, marginRight: 0 })}
        onKeyDown={(e) => onHandleKeyDown("right", e)}
      />
    </div>
  );
}
