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

const INDENTABLE_BLOCKS = new Set(["paragraph", "heading", "blockquote"]);
const TAB_STOP_CYCLE: ReadonlyArray<TabStop["val"]> = ["left", "center", "right", "decimal"];
const TAB_LEADER_CYCLE: ReadonlyArray<NonNullable<TabStop["leader"]>> = ["none", "dot", "hyphen", "underscore"];
const TAB_LEADER_LABELS: Record<string, string> = {
  none: "无前导符",
  dot: "点线引导",
  hyphen: "短划线引导",
  underscore: "下划线引导",
};
const TAB_STOP_LABELS: Record<string, string> = {
  left: "左对齐",
  center: "居中",
  right: "右对齐",
  decimal: "小数点对齐",
};
const TAB_STOP_GLYPHS: Record<string, string> = {
  left: "┗",
  center: "┻",
  right: "┛",
  decimal: "┻.",
};

/** 按 left → center → right → decimal 顺序循环切换制表位对齐方式。 */
export function cycleTabStopAlign(val: TabStop["val"]): TabStop["val"] {
  const idx = TAB_STOP_CYCLE.indexOf(val);
  return TAB_STOP_CYCLE[(idx + 1) % TAB_STOP_CYCLE.length];
}

/** 按 none → dot → hyphen → underscore 顺序循环切换制表位前导符。 */
export function cycleTabStopLeader(leader?: TabStop["leader"]): NonNullable<TabStop["leader"]> {
  const current = leader ?? "none";
  const idx = TAB_LEADER_CYCLE.indexOf(current);
  return TAB_LEADER_CYCLE[(idx + 1) % TAB_LEADER_CYCLE.length];
}

/** 将 CSS 长度字符串（px / pt / em / cm）解析为近似像素值，无法解析返回 0。 */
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
export function snapRulerPx(px: number, snap = true): number {
  if (!Number.isFinite(px)) return 0;
  return snap ? Math.round(px / RULER_SNAP_PX) * RULER_SNAP_PX : Math.round(px);
}

/** 限幅左缩进、右缩进与首行缩进，确保正文区至少保留 RULER_MIN_BODY_PX 宽度。 */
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

type HandleKind = "firstLine" | "left" | "right";

/**
 * @GOV
 * codes: BR-ED-DATA-003-EFFECT-ED-ED-EDIT-099
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=tiptapEditorAndPageGeometry | out=interactiveRulerParagraphIndentUpdate | does_not=modify_page_margins_or_write_disk
 */
export function HorizontalRuler({
  editor,
  width,
  marginX,
}: {
  editor: Editor | null;
  width: number;
  marginX: number;
}) {
  const rulerRef = useRef<HTMLDivElement>(null);
  const [indents, setIndents] = useState<RulerIndents>(() => readActiveBlockIndents(editor));
  const [tabs, setTabs] = useState<TabStop[]>(() => readActiveBlockTabs(editor));
  const [dragging, setDragging] = useState<HandleKind | null>(null);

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

  const bodyWidth = Math.max(RULER_MIN_BODY_PX, width - marginX * 2);
  const PX_PER_CM = 96 / 2.54; // ~37.795px = 1cm at 96dpi
  const bodyCmCount = Math.max(1, Math.floor(bodyWidth / PX_PER_CM));
  const leftMarginCmCount = Math.floor(marginX / PX_PER_CM);
  const rightMarginCmCount = Math.floor(marginX / PX_PER_CM);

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
    if ((event.target as HTMLElement | null)?.closest(".ed-ruler-tab-stop, .ed-ruler-handle")) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = getScale();
    const clickX = (event.clientX - rect.left) / scale;
    const relPx = snapRulerPx(clickX - marginX, !event.altKey);
    if (relPx < RULER_SNAP_PX || relPx > bodyWidth - RULER_SNAP_PX) return;
    const posTwips = Math.round(relPx * 15);
    if (tabs.some((t) => Math.abs(t.pos - posTwips) < 60)) return;
    commitTabs([...tabs, { pos: posTwips, val: "left" }]);
  };

  const onTabStopClick = (idx: number, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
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

  const startDrag = (kind: HandleKind, event: PointerEvent<HTMLButtonElement>) => {
    if (!editor) return;
    event.preventDefault();
    const startX = event.clientX;
    const scale = getScale();
    const start = { ...indents };
    setDragging(kind);

    const onMove = (moveEvent: globalThis.PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / scale;
      const snap = !moveEvent.altKey;
      if (kind === "left") {
        commit({ ...start, marginLeft: snapRulerPx(start.marginLeft + dx, snap) });
      } else if (kind === "right") {
        commit({ ...start, marginRight: snapRulerPx(start.marginRight - dx, snap) });
      } else {
        commit({ ...start, textIndent: snapRulerPx(start.textIndent + dx, snap) });
      }
    };

    const onUp = () => {
      setDragging(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onHandleKeyDown = (kind: HandleKind, event: KeyboardEvent<HTMLButtonElement>) => {
    if (!editor) return;
    if (event.key === "Home") {
      event.preventDefault();
      if (kind === "left") commit({ ...indents, marginLeft: 0 });
      else if (kind === "right") commit({ ...indents, marginRight: 0 });
      else commit({ ...indents, textIndent: 0 });
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = (event.shiftKey ? 16 : RULER_SNAP_PX) * (event.key === "ArrowRight" ? 1 : -1);
    if (kind === "left") commit({ ...indents, marginLeft: indents.marginLeft + step });
    else if (kind === "right") commit({ ...indents, marginRight: indents.marginRight - step });
    else commit({ ...indents, textIndent: indents.textIndent + step });
  };

  const leftPos = marginX + indents.marginLeft;
  const firstLinePos = marginX + indents.marginLeft + indents.textIndent;
  const rightPos = width - marginX - indents.marginRight;

  // 构建以左页边距为 0cm 原点的标准 Word 刻度（厘米主刻度 + 半厘米次刻度）
  const ticks: Array<{ key: string; left: number; label?: string; minor?: boolean; inMargin?: boolean }> = [];
  for (let cm = 1; cm <= leftMarginCmCount; cm += 1) {
    const x = marginX - cm * PX_PER_CM;
    if (x >= 4) ticks.push({ key: `lm-${cm}`, left: x, label: String(cm), inMargin: true });
    const halfX = marginX - (cm - 0.5) * PX_PER_CM;
    if (halfX >= 4) ticks.push({ key: `lmh-${cm}`, left: halfX, minor: true, inMargin: true });
  }
  ticks.push({ key: "zero", left: marginX, label: "0" });
  for (let cm = 1; cm <= bodyCmCount; cm += 1) {
    const halfX = marginX + (cm - 0.5) * PX_PER_CM;
    if (halfX < width - marginX - 2) ticks.push({ key: `bh-${cm}`, left: halfX, minor: true });
    const x = marginX + cm * PX_PER_CM;
    if (x <= width - marginX - 2) ticks.push({ key: `b-${cm}`, left: x, label: String(cm) });
  }
  for (let cm = 1; cm <= rightMarginCmCount; cm += 1) {
    const x = width - marginX + cm * PX_PER_CM;
    if (x <= width - 6) ticks.push({ key: `rm-${cm}`, left: x, label: String(cm), inMargin: true });
  }

  return (
    <div
      ref={rulerRef}
      className={`ed-paper-ruler${dragging ? " is-dragging" : ""}`}
      aria-label="水平标尺"
      data-testid="ed-horizontal-ruler"
      style={{ width, "--ed-ruler-margin-x": `${marginX}px` } as CSSProperties}
    >
      <div className="ed-paper-ruler-track" onClick={onTrackClick}>
        <div className="ed-paper-ruler-margin-left" style={{ width: marginX }} />
        <div className="ed-paper-ruler-margin-right" style={{ width: marginX }} />
        {ticks.map((t) => (
          <span
            key={t.key}
            className={
              "ed-paper-ruler-tick" +
              (t.minor ? " minor" : "") +
              (t.inMargin ? " in-margin" : "")
            }
            style={{ left: t.left }}
          >
            {t.label ?? ""}
          </span>
        ))}
      </div>
      {tabs.map((stop, idx) => {
        const stopPx = marginX + Math.round(stop.pos / 15);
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
            title={`制表位（${label}，${TAB_LEADER_LABELS[stop.leader ?? "none"] ?? "无前导符"}，${Math.round(stop.pos / 20)}pt；单击切换对齐，Shift+单击切换前导符，双击删除）`}
            style={{ left: stopPx }}
            onClick={(e) => onTabStopClick(idx, e)}
            onDoubleClick={(e) => onTabStopDoubleClick(idx, e)}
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
        title={`首行缩进 ${indents.textIndent}px（拖拽调整，双击清零）`}
        style={{ left: firstLinePos }}
        onPointerDown={(e) => startDrag("firstLine", e)}
        onDoubleClick={() => commit({ ...indents, textIndent: 0 })}
        onKeyDown={(e) => onHandleKeyDown("firstLine", e)}
      />
      <button
        type="button"
        role="slider"
        className="ed-ruler-handle ed-ruler-handle-left"
        aria-label="左缩进"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, bodyWidth - RULER_MIN_BODY_PX)}
        aria-valuenow={indents.marginLeft}
        title={`左缩进 ${indents.marginLeft}px（拖拽调整，双击清零）`}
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
        title={`右缩进 ${indents.marginRight}px（拖拽调整，双击清零）`}
        style={{ left: rightPos }}
        onPointerDown={(e) => startDrag("right", e)}
        onDoubleClick={() => commit({ ...indents, marginRight: 0 })}
        onKeyDown={(e) => onHandleKeyDown("right", e)}
      />
    </div>
  );
}
