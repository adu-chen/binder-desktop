import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Slide, SlideSize } from "../../../pptxEngine";
import type { SlideProjection } from "../../../services/docServicePptx";
import { PptxSlideView } from "../../prv/pptxSlideRenderer";

export interface SlideshowPlaylistEntry<T, P> {
  slide: T;
  projection: P | undefined;
  /** 原始幻灯片索引（含隐藏页）：备注 / 投影仍按该索引对齐。 */
  sourceIndex: number;
}

function hasHiddenFlag(value: unknown): boolean {
  return Boolean(
    value && typeof value === "object" && (value as { hidden?: unknown }).hidden === true,
  );
}

/**
 * P0-9：放映隐藏页判定。
 * 隐藏标记可能来自前端解析模型（`Slide.hidden`，预留）或 Rust `SlideProjection.hidden`，
 * 任一为 true 即不参与放映。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-221
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideAndProjection | out=HiddenSlideBoolean | does_not=own_decision
 */
export function isHiddenSlideshowSlide(slide: unknown, projection: unknown): boolean {
  return hasHiddenFlag(slide) || hasHiddenFlag(projection);
}

/**
 * P0-9：构建放映播放列表——按索引把幻灯片与其 Rust 投影配对并过滤隐藏页。
 * 返回的 `sourceIndex` 让演讲者备注仍指向原始页；键盘翻页与演讲者“下一页”
 * 只在过滤后的列表上移动，因此不会落到隐藏页。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-222
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlidesAndHiddenFilter | out=SlideshowPlaylist | does_not=own_decision
 */
export function buildSlideshowPlaylist<T, P = { hidden?: boolean }>(
  slides: readonly T[],
  projections: readonly (P | undefined)[] = [],
): SlideshowPlaylistEntry<T, P>[] {
  const playlist: SlideshowPlaylistEntry<T, P>[] = [];
  slides.forEach((slide, sourceIndex) => {
    const projection = projections[sourceIndex];
    if (isHiddenSlideshowSlide(slide, projection)) return;
    playlist.push({ slide, projection, sourceIndex });
  });
  return playlist;
}

/* ------------------------------------------------------------------ */
/* 对象入场动画：解析 <p:timing>                                        */
/* ------------------------------------------------------------------ */

export type SlideAnimationEffect = "fade" | "flyIn" | "zoom" | "appear";

export interface SlideAnimationStep {
  /** 0 基步进序号（按 XML 文档顺序）。 */
  order: number;
  /** `p:spTgt@spid`，对应幻灯片 XML 顶层形状的 `p:cNvPr@id`。 */
  spid: string;
  effect: SlideAnimationEffect;
  /** 目标形状在幻灯片顶层形状中的序号；-1 表示无法定位（不参与逐对象动画）。 */
  shapeIndex: number;
  /** PowerPoint 触发方式：clickEffect / withEffect / afterEffect。 */
  trigger: "click" | "with" | "after";
}

export interface SlideAnimationPlan {
  steps: SlideAnimationStep[];
  /** 是否解析到真实 `<p:timing>` 树；false 时放映只播切页过渡。 */
  hasTiming: boolean;
  /** 解析降级说明（供 UI/日志使用，不打断放映）。 */
  warning?: string;
}

const EMPTY_ANIMATION_PLAN: SlideAnimationPlan = {
  steps: [],
  hasTiming: false,
  warning: "未找到 <p:timing>，仅播放切页过渡。",
};

/** 稳定空数组：避免无动画页在每次渲染时生成新引用、反复重跑显隐 effect。 */
const EMPTY_STEPS: readonly SlideAnimationStep[] = [];

const TOP_LEVEL_SHAPE_TAGS = new Set([
  "p:sp",
  "p:pic",
  "p:graphicFrame",
  "p:grpSp",
  "p:cxnSp",
  "mc:AlternateContent",
]);

// 一个 XML 标签（容忍属性值里的 >）；与 pptx-parser/scan.ts 的扫描口径一致。
const XML_TAG_RE = /<\/?(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
const XML_TAG_NAME_RE = /^<\/?\s*([A-Za-z_][\w:.-]*)/;

interface TagToken {
  name: string;
  isClosing: boolean;
  isSelfClosing: boolean;
  start: number;
  end: number;
  raw: string;
}

function nextTag(xml: string, fromIndex: number): TagToken | null {
  XML_TAG_RE.lastIndex = fromIndex;
  const match = XML_TAG_RE.exec(xml);
  if (!match) return null;
  const raw = match[0];
  if (raw.startsWith("<!--") || raw.startsWith("<![") || raw.startsWith("<?")) {
    return nextTag(xml, match.index + raw.length);
  }
 const name = XML_TAG_NAME_RE.exec(raw)?.[1] ?? "";
  return {
    name,
    isClosing: raw.startsWith("</"),
    isSelfClosing: !raw.startsWith("</") && raw.endsWith("/>"),
    start: match.index,
    end: match.index + raw.length,
    raw,
  };
}

/** 从 `fromIndex` 的起始标签开始，截取同名元素的完整 XML 片段。 */
function extractElementBlock(xml: string, fromIndex: number): string | null {
  const first = nextTag(xml, fromIndex);
  if (!first) return null;
  if (first.isSelfClosing) return xml.slice(first.start, first.end);
  let depth = 1;
  let cursor = first.end;
  while (cursor < xml.length) {
    const tag = nextTag(xml, cursor);
    if (!tag) return null;
    if (tag.isClosing) {
      depth -= 1;
      if (depth === 0) return xml.slice(first.start, tag.end);
    } else if (!tag.isSelfClosing) {
      depth += 1;
    }
    cursor = tag.end;
  }
  return null;
}

/**
 * 扫描 `<p:spTree>` 的直接子形状，按文档顺序返回 `p:cNvPr@id`。
 * 顺序与 `pptx-parser/scan.ts` + `PptxSlideView` 的 `slide.elements` 对齐，
 * 让 `parseSlideAnimations` 的 spid 能映射到渲染 DOM 的 `data-pptx-sp-index`。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-223
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideXmlFragment | out=TopLevelShapeIdList | does_not=own_decision
 */
export function collectTopLevelShapeIds(xml: string): string[] {
  const ids: string[] = [];
  const spTreeOpen = /<p:spTree(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?>/.exec(xml);
  if (!spTreeOpen) return ids;
  let cursor = spTreeOpen.index + spTreeOpen[0].length;
  while (cursor < xml.length) {
    const tag = nextTag(xml, cursor);
    if (!tag) break;
    if (tag.isClosing && tag.name === "p:spTree") break;
    if (!tag.isClosing && TOP_LEVEL_SHAPE_TAGS.has(tag.name)) {
      const block = extractElementBlock(xml, tag.start);
      if (!block) break;
      const idMatch = /<p:cNvPr\b[^>]*\bid="([^"]+)"/.exec(block);
      if (idMatch) ids.push(idMatch[1]!);
      cursor = tag.start + block.length;
      continue;
    }
    cursor = tag.end;
  }
  return ids;
}

function resolveAnimationEffect(presetId: number | null, filter: string): SlideAnimationEffect {
  if (presetId === 1) return "appear";
  if (presetId === 2 || presetId === 7) return "flyIn";
  if (presetId === 23) return "zoom";
  if (presetId === 9 || presetId === 10) return "fade";
  const normalized = filter.toLowerCase();
  if (normalized.includes("fade") || normalized.includes("dissolve")) return "fade";
  if (normalized.includes("circle") || normalized.includes("zoom") || normalized.includes("grow")) {
    return "zoom";
  }
  if (
    normalized.includes("slide") ||
    normalized.includes("fly") ||
    normalized.includes("crawl") ||
    normalized.includes("stretch")
  ) {
    return "flyIn";
  }
  return "fade";
}

function resolveAnimationTrigger(nodeType: string): "click" | "with" | "after" {
  if (nodeType.includes("with")) return "with";
  if (nodeType.includes("after")) return "after";
  return "click";
}

/**
 * 纯函数：解析幻灯片 XML 的 `<p:timing>`，把每个入场效果映射为一步动画。
 *
 * - 只认 `presetClass="entr"`（入场）的 `<p:cTn>`；每个效果按文档顺序成为一步。
 * - 目标来自 `p:spTgt@spid`，并通过 `collectTopLevelShapeIds` 求出形状序号，
 *   供放映层对 `[data-pptx-sp-index]` 做逐对象显隐/入场。
 * - 无 XML / 无 timing / 结构损坏时返回空计划并附 `warning`，绝不抛错；
 *   放映层据此退化为“仅切页过渡”。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-224
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideXmlFragment | out=SlideAnimationPlan | does_not=own_decision
 */
export function parseSlideAnimations(xml: string | null | undefined): SlideAnimationPlan {
  if (typeof xml !== "string" || xml.trim().length === 0) return { ...EMPTY_ANIMATION_PLAN };
  try {
    if (!/<p:timing[\s>]/.test(xml)) return { ...EMPTY_ANIMATION_PLAN };
    const shapeIds = collectTopLevelShapeIds(xml);
    const shapeIndexBySpid = new Map<string, number>();
    shapeIds.forEach((spid, index) => {
      if (!shapeIndexBySpid.has(spid)) shapeIndexBySpid.set(spid, index);
    });

    const steps: SlideAnimationStep[] = [];
    let cursor = 0;
    while (cursor < xml.length) {
      const open = /<p:cTn\b[^>]*\bpresetClass="entr"[^>]*>/g;
      open.lastIndex = cursor;
      const match = open.exec(xml);
      if (!match) break;
      const block = extractElementBlock(xml, match.index);
      if (!block) break;
      const openTag = block.slice(0, block.indexOf(">") + 1);
      const presetIdMatch = /\bpresetID="(-?\d+)"/.exec(openTag);
      const filterMatch = /\bfilter="([^"]*)"/.exec(block);
      const nodeTypeMatch = /\bnodeType="([^"]*)"/.exec(openTag);
      const spidMatch = /<p:spTgt\b[^>]*\bspid="([^"]+)"/.exec(block);
      if (spidMatch) {
        const spid = spidMatch[1]!;
        steps.push({
          order: steps.length,
          spid,
          effect: resolveAnimationEffect(
            presetIdMatch ? Number(presetIdMatch[1]) : null,
            filterMatch?.[1] ?? "",
          ),
          shapeIndex: shapeIndexBySpid.get(spid) ?? -1,
          trigger: resolveAnimationTrigger(nodeTypeMatch?.[1] ?? ""),
        });
      }
      cursor = match.index + block.length;
    }

    if (steps.length === 0) {
      return {
        steps: [],
        hasTiming: true,
        warning: "<p:timing> 中没有可识别的入场效果，仅播放切页过渡。",
      };
    }
    return { steps, hasTiming: true };
  } catch {
    // 损坏的 timing XML 不能阻断放映：退化为仅切页过渡。
    return {
      steps: [],
      hasTiming: false,
      warning: "<p:timing> 解析失败，仅播放切页过渡。",
    };
  }
}

/* ------------------------------------------------------------------ */
/* 放映游标状态机                                                       */
/* ------------------------------------------------------------------ */

export interface SlideshowCursor {
  /** 播放列表索引（已过滤隐藏页）。 */
  slideIndex: number;
  /** 当前页已揭示的动画步数。 */
  revealed: number;
}

export type SlideshowAdvance =
  | { kind: "animation"; cursor: SlideshowCursor }
  | { kind: "slide"; cursor: SlideshowCursor }
  | { kind: "end"; cursor: SlideshowCursor };

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

/**
 * 纯函数：空格/→ 的步进状态机——先逐条播完当前页动画，最后一步才翻页；
 * 末页最后一步返回 `end`（停在原地，不越界、不循环）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-225
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideshowCursorAndStepCounts | out=AdvancedCursor | does_not=own_decision
 */
export function advanceSlideshowCursor(
  cursor: SlideshowCursor,
  stepCount: number,
  slideCount: number,
): SlideshowAdvance {
  const slides = Math.max(0, Math.floor(slideCount));
  if (slides === 0) return { kind: "end", cursor: { slideIndex: 0, revealed: 0 } };
  const slideIndex = clampInt(cursor.slideIndex, 0, slides - 1);
  const steps = Math.max(0, Math.floor(stepCount));
  const revealed = clampInt(cursor.revealed, 0, steps);
  if (revealed < steps) {
    return { kind: "animation", cursor: { slideIndex, revealed: revealed + 1 } };
  }
  if (slideIndex + 1 < slides) {
    return { kind: "slide", cursor: { slideIndex: slideIndex + 1, revealed: 0 } };
  }
  return { kind: "end", cursor: { slideIndex, revealed } };
}

/**
 * 纯函数：← / PageUp——回到上一页并直接展示该页全部动画（避免回退时重新逐条播）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-226
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideshowCursorAndStepCounts | out=RetreatedCursor | does_not=own_decision
 */
export function retreatSlideshowCursor(
  cursor: SlideshowCursor,
  stepCounts: readonly number[],
): SlideshowCursor {
  const target = Math.max(0, Math.floor(cursor.slideIndex) - 1);
  const steps = Math.max(0, Math.floor(stepCounts[target] ?? 0));
  return { slideIndex: target, revealed: steps };
}

/* ------------------------------------------------------------------ */
/* 激光笔 / 画笔批注层                                                   */
/* ------------------------------------------------------------------ */

export interface AnnotationLayerState {
  /** 当前批注所属幻灯片 key；切换页面时用于判断是否需要清空。 */
  slideKey: string | null;
  strokes: number;
}

export type AnnotationLayerEvent =
  | { type: "slideChange"; slideKey: string }
  | { type: "addStroke" }
  | { type: "clear" };

/** 纯函数：批注层 reducer。切页即清空，绝不写入文档/会话。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-227
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AnnotationLayerStateAndEvent | out=ReducedAnnotationLayerState | does_not=own_decision
 */
export function reduceAnnotationLayer(
  state: AnnotationLayerState,
  event: AnnotationLayerEvent,
): AnnotationLayerState {
  switch (event.type) {
    case "slideChange":
      if (state.slideKey === event.slideKey) return state;
      return { slideKey: event.slideKey, strokes: 0 };
    case "addStroke":
      return { ...state, strokes: state.strokes + 1 };
    case "clear":
      return state.strokes === 0 ? state : { ...state, strokes: 0 };
    default:
      return state;
  }
}

/* ------------------------------------------------------------------ */
/* 切页过渡                                                             */
/* ------------------------------------------------------------------ */

export type SlideshowTransitionClass =
  | "pptx-transition-fade"
  | "pptx-transition-push"
  | "pptx-transition-wipe"
  | null;

/**
 * 纯函数：`SlideProjection.transition` → CSS 过渡类。
 * 只实现 fade/push/wipe 三类；cut/none 保持瞬时切换，cover 复用 push 方向感。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-228
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TransitionName | out=TransitionClass | does_not=own_decision
 */
export function resolveTransitionClass(transition: string | null | undefined): SlideshowTransitionClass {
  switch ((transition ?? "").toLowerCase()) {
    case "fade":
      return "pptx-transition-fade";
    case "push":
    case "cover":
      return "pptx-transition-push";
    case "wipe":
      return "pptx-transition-wipe";
    default:
      return null;
  }
}

/** 纯函数：过渡速度 → CSS 时长（ms），默认 300ms。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-229
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TransitionSpeed | out=TransitionDurationMs | does_not=own_decision
 */
export function resolveTransitionDurationMs(speed: string | null | undefined): number {
  if (speed === "fast") return 180;
  if (speed === "slow") return 450;
  return 300;
}

/**
 * 纯函数：从幻灯片 XML 读取切页过渡（预览侧投影由前端解析，不含 Rust `SlideProjection`）。
 * 返回 fade/push/wipe/cut/cover；无 `<p:transition>` 或未知效果返回 null（瞬时切换）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-230
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideXmlFragment | out=SlideTransitionNameOrNull | does_not=own_decision
 */
export function parseSlideTransition(xml: string | null | undefined): string | null {
  if (typeof xml !== "string" || !xml.includes("<p:transition")) return null;
  const match = /<p:transition\b[^>]*?(?:\/>|>([\s\S]*?)<\/p:transition>)/.exec(xml);
  if (!match) return null;
  const body = match[1] ?? "";
  const effect = /<p:(fade|push|wipe|cut|cover)\b/.exec(body)?.[1];
  return effect ?? null;
}

/** 纯函数：`<p:sld show="0">`（放映时隐藏页）判定。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-231
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideXmlFragment | out=SlideHiddenBoolean | does_not=own_decision
 */
export function parseSlideHidden(xml: string | null | undefined): boolean {
  return typeof xml === "string" && /<p:sld\b[^>]*\bshow="(?:0|false)"/.test(xml);
}

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const DARK_BTN_STYLE: React.CSSProperties = {
  background: "rgba(255, 255, 255, 0.14)",
  color: "#f8fafc",
  border: "1px solid rgba(255, 255, 255, 0.28)",
  borderRadius: "6px",
  padding: "4px 10px",
  fontSize: "12px",
  fontWeight: 500,
  cursor: "pointer",
};

const DARK_BTN_ACTIVE_STYLE: React.CSSProperties = {
  ...DARK_BTN_STYLE,
  background: "#2563eb",
  borderColor: "#60a5fa",
  color: "#ffffff",
};

const DARK_BTN_DISABLED_STYLE: React.CSSProperties = {
  ...DARK_BTN_STYLE,
  opacity: 0.4,
  cursor: "not-allowed",
};

const SLIDESHOW_CSS = `
.pptx-anim-hidden > * { visibility: hidden !important; }
.pptx-step-in[data-pptx-anim-effect="fade"] > * { animation: pptx-anim-fade var(--pptx-anim-ms, 280ms) ease-out both; }
.pptx-step-in[data-pptx-anim-effect="flyIn"] > * { animation: pptx-anim-fly var(--pptx-anim-ms, 320ms) cubic-bezier(0.22, 0.61, 0.36, 1) both; }
.pptx-step-in[data-pptx-anim-effect="zoom"] > * { animation: pptx-anim-zoom var(--pptx-anim-ms, 300ms) ease-out both; }
.pptx-transition-fade { animation: pptx-tr-fade var(--pptx-tr-ms, 300ms) ease both; }
.pptx-transition-push { animation: pptx-tr-push var(--pptx-tr-ms, 300ms) cubic-bezier(0.22, 0.61, 0.36, 1) both; }
.pptx-transition-wipe { animation: pptx-tr-wipe var(--pptx-tr-ms, 300ms) ease both; }
@keyframes pptx-anim-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes pptx-anim-fly { from { opacity: 0; translate: 0 32px; } to { opacity: 1; translate: 0 0; } }
@keyframes pptx-anim-zoom { from { opacity: 0; scale: 0.82; } to { opacity: 1; scale: 1; } }
@keyframes pptx-tr-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes pptx-tr-push { from { transform: translateX(48px); opacity: 0.2; } to { transform: translateX(0); opacity: 1; } }
@keyframes pptx-tr-wipe { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
`;

type FullscreenState = "idle" | "fullscreen" | "unsupported" | "denied";

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

/**
 * @GOV
 * codes:    BR-ED-DATA-017-RB-ED-ED-EDIT-360
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=SlideshowProps | out=SlideshowSurface | does_not=own_decision
 */
export function SlideshowOverlay({
  slides,
  projSlides,
  slideSize,
  mediaUrls,
  logicalWidth,
  slideIndex,
  initialPresenterMode = false,
  animationPlans,
  onPrev,
  onNext,
  onExit,
}: {
  slides: readonly Slide[];
  projSlides: ReadonlyArray<SlideProjection | undefined>;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  logicalWidth: number;
  slideIndex: number;
  initialPresenterMode?: boolean;
  /**
   * 与 `slides`（已过滤隐藏页的播放列表）逐项对齐的动画计划。
   * 缺省 / 某页缺计划时只播切页过渡（timing XML 不可用时的降级路径）。
   */
  animationPlans?: ReadonlyArray<SlideAnimationPlan | undefined>;
  onPrev?: () => void;
  onNext?: () => void;
  onExit: () => void;
}) {
  // P0-9：宿主已过滤一次，放映层仍按投影再过滤一次，避免任何调用方绕过隐藏页；
  // 过滤后保持与原始投影索引的对齐，备注和“下一页”不会串页。
  const playlist = buildSlideshowPlaylist(slides, projSlides);
  const overlayRootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const annotationCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cursor, setCursor] = useState<SlideshowCursor>(() => ({
    slideIndex: Math.max(0, Math.min(slideIndex, Math.max(0, playlist.length - 1))),
    revealed: 0,
  }));
  const [presenterMode, setPresenterMode] = useState(initialPresenterMode);
  const [annotationMode, setAnnotationMode] = useState<"off" | "laser" | "pen">("off");
  const [annotation, dispatchAnnotation] = useReducer(reduceAnnotationLayer, {
    slideKey: null,
    strokes: 0,
  });
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerPaused, setTimerPaused] = useState(false);
  const [notesFontSize, setNotesFontSize] = useState(14);
  const [fullscreenState, setFullscreenState] = useState<FullscreenState>("idle");
  const [transitionNonce, setTransitionNonce] = useState(0);
  const paintedStepsRef = useRef<Set<string>>(new Set());
  const strokeRef = useRef<{ x: number; y: number } | null>(null);
  const annotationDirtyRef = useRef(false);

  const clampIndex = useCallback(
    (index: number) => Math.max(0, Math.min(index, Math.max(0, playlist.length - 1))),
    [playlist.length],
  );

  // 外部（宿主）索引变化时才重设游标；放映层内部翻页经 onNext/onPrev 回写同一索引，
  // 不能把刚揭示的动画步数重置掉。
  useEffect(() => {
    setCursor((prev) => {
      const next = clampIndex(slideIndex);
      return prev.slideIndex === next ? prev : { slideIndex: next, revealed: 0 };
    });
  }, [slideIndex, clampIndex]);

  // 播放列表长度变化（例如投影刷新）时夹住游标，避免指向不存在的页。
  useEffect(() => {
    setCursor((prev) => {
      const next = clampIndex(prev.slideIndex);
      if (next === prev.slideIndex) return prev;
      return { slideIndex: next, revealed: 0 };
    });
  }, [clampIndex]);

  const currentEntry = playlist[cursor.slideIndex] ?? playlist[0];
  const slide = currentEntry?.slide;
  const nextSlide = playlist[cursor.slideIndex + 1]?.slide ?? null;
  const currentNotes = currentEntry?.projection?.notesText?.trim() || "本页无演讲者备注";
  const slideKey = slide?.path ?? `slide-${cursor.slideIndex}`;
  const currentPlan = animationPlans?.[cursor.slideIndex];
  const steps = useMemo(() => currentPlan?.steps ?? EMPTY_STEPS, [currentPlan]);
  const revealed = Math.min(cursor.revealed, steps.length);
  const transitionClass = resolveTransitionClass(currentEntry?.projection?.transition);
  const transitionDurationMs = resolveTransitionDurationMs(
    currentEntry?.projection?.transitionSpeed,
  );

  const goPrev = useCallback(() => {
    if (cursor.slideIndex <= 0) return;
    const nextCursor = retreatSlideshowCursor(
      cursor,
      playlist.map((_, index) => animationPlans?.[index]?.steps.length ?? 0),
    );
    setCursor(nextCursor);
    onPrev?.();
  }, [cursor, playlist, animationPlans, onPrev]);

  const goNext = useCallback(() => {
    const result = advanceSlideshowCursor(cursor, steps.length, playlist.length);
    if (result.kind === "end") return;
    setCursor(result.cursor);
    if (result.kind === "slide") onNext?.();
  }, [cursor, steps.length, playlist.length, onNext]);

  const revealAllAnimations = useCallback(() => {
    if (steps.length === 0) return;
    for (const step of steps) paintedStepsRef.current.add(`${slideKey}#${step.order}`);
    setCursor((prev) => ({
      slideIndex: prev.slideIndex,
      revealed: Math.max(prev.revealed, steps.length),
    }));
  }, [steps, slideKey]);

  // 键盘：→/空格逐条播动画再翻页，← 回上一页，Home/End 首末页，Esc 先退全屏再退放映。
  useEffect(() => {
    const onSlideKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        const doc = document as FullscreenDocument;
        const fsElement = document.fullscreenElement ?? doc.webkitFullscreenElement;
        if (fsElement && typeof document !== "undefined") {
          try {
            const exit = document.exitFullscreen?.bind(document) ?? doc.webkitExitFullscreen;
            const pending = exit?.();
            if (pending && typeof (pending as Promise<void>).catch === "function") {
              (pending as Promise<void>).catch(() => undefined);
            }
            setFullscreenState("idle");
          } catch {
            setFullscreenState("denied");
          }
          return;
        }
        onExit();
        return;
      }
      if (ev.key === "ArrowRight" || ev.key === " " || ev.key === "PageDown") {
        ev.preventDefault();
        goNext();
      } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
        ev.preventDefault();
        goPrev();
      } else if (ev.key === "Home") {
        ev.preventDefault();
        setCursor({ slideIndex: 0, revealed: 0 });
      } else if (ev.key === "End") {
        ev.preventDefault();
        const lastIndex = Math.max(0, playlist.length - 1);
        setCursor({
          slideIndex: lastIndex,
          revealed: animationPlans?.[lastIndex]?.steps.length ?? 0,
        });
      }
    };
    window.addEventListener("keydown", onSlideKey);
    return () => window.removeEventListener("keydown", onSlideKey);
  }, [goNext, goPrev, onExit, playlist.length, animationPlans]);

  useEffect(() => {
    if (timerPaused) return;
    const id = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerPaused]);

  // 受控全屏：进入/退出都走 Fullscreen API，任何异常都降级为窗口内放映。
  const enterFullscreen = useCallback(async () => {
    const root = overlayRootRef.current as FullscreenElement | null;
    if (!root) return;
    const request = root.requestFullscreen?.bind(root) ?? root.webkitRequestFullscreen?.bind(root);
    if (typeof request !== "function") {
      setFullscreenState("unsupported");
      return;
    }
    try {
      const pending = request();
      if (pending && typeof (pending as Promise<void>).then === "function") {
        await (pending as Promise<void>);
      }
      setFullscreenState("fullscreen");
    } catch {
      setFullscreenState("denied");
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    const fsElement = document.fullscreenElement ?? doc.webkitFullscreenElement;
    if (!fsElement) {
      setFullscreenState("idle");
      return;
    }
    try {
      const exit = document.exitFullscreen?.bind(document) ?? doc.webkitExitFullscreen;
      const pending = exit?.();
      if (pending && typeof (pending as Promise<void>).then === "function") {
        await (pending as Promise<void>);
      }
      setFullscreenState("idle");
    } catch {
      setFullscreenState("denied");
    }
  }, []);

  useEffect(() => {
    const root = overlayRootRef.current;
    void enterFullscreen();
    const doc = document as FullscreenDocument;
    const onChange = () => {
      const fsElement = document.fullscreenElement ?? doc.webkitFullscreenElement;
      setFullscreenState(fsElement ? "fullscreen" : "idle");
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange as EventListener);
      const fsElement = document.fullscreenElement ?? doc.webkitFullscreenElement;
      if (root && fsElement === root) {
        try {
          const exit = document.exitFullscreen?.bind(document) ?? doc.webkitExitFullscreen;
          const pending = exit?.();
          if (pending && typeof (pending as Promise<void>).catch === "function") {
            (pending as Promise<void>).catch(() => undefined);
          }
        } catch {
          // 卸载阶段的全屏退出失败不能冒泡成未捕获异常。
        }
      }
    };
  }, [enterFullscreen]);

  // 对象入场动画：按 `data-pptx-sp-index` 与解析出的 spid 顺序对齐，逐条揭示。
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const targets = Array.from(stage.querySelectorAll<HTMLElement>("[data-pptx-sp-index]"));
    if (targets.length === 0) return;
    // 同一对象可能挂多条效果（进入后再强调）：按“首次出现”决定是否仍处于未揭示状态，
    // 否则后续 step 会把已经入场的对象重新藏起来。
    const firstOrderByShape = new Map<number, number>();
    for (const step of steps) {
      if (step.shapeIndex >= 0 && !firstOrderByShape.has(step.shapeIndex)) {
        firstOrderByShape.set(step.shapeIndex, step.order);
      }
    }
    const pendingIndexes = new Set<number>();
    for (const [index, order] of firstOrderByShape) {
      if (order >= revealed) pendingIndexes.add(index);
    }
    const animateOrder =
      revealed > 0 && steps[revealed - 1] && !paintedStepsRef.current.has(`${slideKey}#${steps[revealed - 1]!.order}`)
        ? steps[revealed - 1]!.order
        : -1;
    for (const target of targets) {
      const index = Number(target.getAttribute("data-pptx-sp-index"));
      target.classList.toggle("pptx-anim-hidden", pendingIndexes.has(index));
      target.classList.remove("pptx-step-in");
      target.removeAttribute("data-pptx-anim-effect");
      target.style.removeProperty("--pptx-anim-ms");
    }
    if (animateOrder >= 0) {
      const step = steps[animateOrder]!;
      const target = targets.find(
        (el) => Number(el.getAttribute("data-pptx-sp-index")) === step.shapeIndex,
      );
      if (target) {
        paintedStepsRef.current.add(`${slideKey}#${step.order}`);
        if (step.effect !== "appear") {
          target.setAttribute("data-pptx-anim-effect", step.effect);
          target.style.setProperty("--pptx-anim-ms", "300ms");
          // 强制回流后再加类，确保连续两步同效果时动画会重新播放。
          void target.offsetWidth;
          target.classList.add("pptx-step-in");
        }
      }
    }
    // 清理 DOM 上可能残留的“已播”标记，避免同页回退时误判。
    if (revealed === 0) paintedStepsRef.current.clear();
  }, [steps, revealed, slideKey, cursor.slideIndex]);

  // 批注层：切页即清空（reducer 负责状态，canvas 负责像素），永不写回文档/会话。
  const clearAnnotationCanvas = useCallback(() => {
    const canvas = annotationCanvasRef.current;
    // 没画过任何笔画时不触碰 getContext：jsdom / 无 canvas 库环境会打印 not-implemented 噪音。
    if (!canvas || !annotationDirtyRef.current) return;
    const context = canvas.getContext?.("2d");
    if (context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
    }
    annotationDirtyRef.current = false;
  }, []);

  useEffect(() => {
    dispatchAnnotation({ type: "slideChange", slideKey });
    clearAnnotationCanvas();
    strokeRef.current = null;
  }, [slideKey, clearAnnotationCanvas]);

  useEffect(() => {
    if (annotationMode === "off") strokeRef.current = null;
  }, [annotationMode]);

  const annotationPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = annotationCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = annotationMode === "laser" ? "#ef4444" : "#f97316";
    context.lineWidth = annotationMode === "laser" ? 5 : 3;
    context.shadowColor = annotationMode === "laser" ? "rgba(239, 68, 68, 0.9)" : "transparent";
    context.shadowBlur = annotationMode === "laser" ? 10 : 0;
    return {
      context,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };

  const startStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (annotationMode === "off") return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = annotationPoint(event);
    if (!point) return;
    const { context, x, y } = point;
    strokeRef.current = { x, y };
    annotationDirtyRef.current = true;
    dispatchAnnotation({ type: "addStroke" });
    context.beginPath();
    context.arc(x, y, annotationMode === "laser" ? 3 : 1.6, 0, Math.PI * 2);
    context.fillStyle = annotationMode === "laser" ? "#ef4444" : "#f97316";
    context.fill();
  };

  const moveStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (annotationMode === "off" || !strokeRef.current) return;
    event.preventDefault();
    const point = annotationPoint(event);
    if (!point) return;
    const { context, x, y } = point;
    context.beginPath();
    context.moveTo(strokeRef.current.x, strokeRef.current.y);
    context.lineTo(x, y);
    context.stroke();
    strokeRef.current = { x, y };
  };

  const endStroke = () => {
    strokeRef.current = null;
  };

  const clearAnnotations = () => {
    dispatchAnnotation({ type: "clear" });
    clearAnnotationCanvas();
  };

  const revealAll = steps.length > 0 && revealed < steps.length;

  // 全部幻灯片都被隐藏时给出显式空态，而不是渲染一张空白舞台。
  if (playlist.length === 0) {
    return (
      <div
        ref={overlayRootRef}
        role="dialog"
        aria-label="全屏放映模式"
        data-testid="pptx-slideshow-overlay"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 9999,
          background: "#0b1120",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "16px",
          padding: "24px",
          color: "#f8fafc",
        }}
      >
        <div
          data-testid="pptx-slideshow-empty"
          style={{ fontSize: "15px", textAlign: "center", lineHeight: 1.6 }}
        >
          没有可放映的幻灯片：全部 {slides.length} 页均已被标记为隐藏。
        </div>
        <button type="button" data-testid="pptx-slideshow-exit-btn" style={DARK_BTN_STYLE} onClick={onExit}>
          退出放映 (Esc)
        </button>
      </div>
    );
  }

  if (!slide) return null;

  const mainScale = presenterMode
    ? Math.max(0.4, Math.min(1.1, 720 / logicalWidth))
    : Math.max(0.5, Math.min(1.5, 960 / logicalWidth));
  const nextScale = Math.max(0.15, Math.min(0.4, 240 / logicalWidth));
  const fullscreenMessage =
    fullscreenState === "unsupported"
      ? "当前环境不支持全屏 API，已在窗口内放映"
      : fullscreenState === "denied"
        ? "全屏请求被拒绝，已在窗口内放映"
        : null;

  return (
    <div
      ref={overlayRootRef}
      role="dialog"
      aria-label="全屏放映模式"
      data-testid="pptx-slideshow-overlay"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "#0b1120",
        display: "flex",
        flexDirection: "column",
        padding: "16px 24px",
        gap: "12px",
        color: "#f8fafc",
      }}
    >
      <style>{SLIDESHOW_CSS}</style>
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "24px",
          minHeight: 0,
        }}
      >
        {/* 主舞台：切页过渡 + 逐对象入场动画 + 激光笔/画笔批注层 */}
        <div
          key={`${slideKey}:${transitionNonce}`}
          ref={stageRef}
          data-testid="pptx-slideshow-stage"
          className={transitionClass ?? undefined}
          style={{
            position: "relative",
            boxShadow: "0 16px 48px rgba(0, 0, 0, 0.55)",
            ["--pptx-tr-ms" as string]: `${transitionDurationMs}ms`,
          }}
        >
          <PptxSlideView
            slide={slide}
            size={slideSize}
            mediaUrls={mediaUrls}
            scale={mainScale}
            interactive={false}
          />
          <canvas
            ref={annotationCanvasRef}
            data-testid="pptx-annotation-canvas"
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              zIndex: 2,
              pointerEvents: annotationMode === "off" ? "none" : "auto",
              cursor: annotationMode === "off" ? "default" : "crosshair",
              touchAction: "none",
            }}
            onPointerDown={startStroke}
            onPointerMove={moveStroke}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            onPointerLeave={endStroke}
          />
        </div>

        {/* Presenter View Right Sidebar */}
        {presenterMode && (
          <aside
            data-testid="pptx-presenter-panel"
            style={{
              width: "300px",
              height: "100%",
              maxHeight: "560px",
              background: "#1e293b",
              borderRadius: "8px",
              border: "1px solid #334155",
              padding: "14px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: "12px", color: "#94a3b8" }}>演讲计时</span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span
                  data-testid="pptx-presenter-timer"
                  style={{ fontFamily: "monospace", fontSize: "16px", fontWeight: 700 }}
                >
                  {formatElapsed(elapsedSec)}
                </span>
                <button
                  type="button"
                  style={DARK_BTN_STYLE}
                  onClick={() => setTimerPaused((p) => !p)}
                >
                  {timerPaused ? "继续" : "暂停"}
                </button>
                <button type="button" style={DARK_BTN_STYLE} onClick={() => setElapsedSec(0)}>
                  重置
                </button>
              </div>
            </div>

            <div>
              <div style={{ fontSize: "11px", color: "#94a3b8", marginBottom: "6px" }}>
                下一张幻灯片
              </div>
              {nextSlide ? (
                <div style={{ border: "1px solid #475569", display: "inline-block" }}>
                  <PptxSlideView
                    slide={nextSlide}
                    size={slideSize}
                    mediaUrls={mediaUrls}
                    scale={nextScale}
                    interactive={false}
                  />
                </div>
              ) : (
                <div style={{ fontSize: "12px", color: "#64748b", padding: "12px 0" }}>
                  已是最后一页
                </div>
              )}
            </div>

            <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: "6px",
                }}
              >
                <span style={{ fontSize: "11px", color: "#94a3b8" }}>演讲者备注</span>
                <div style={{ display: "flex", gap: "4px" }}>
                  <button
                    type="button"
                    style={DARK_BTN_STYLE}
                    onClick={() => setNotesFontSize((s) => Math.max(12, s - 2))}
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    style={DARK_BTN_STYLE}
                    onClick={() => setNotesFontSize((s) => Math.min(24, s + 2))}
                  >
                    A+
                  </button>
                </div>
              </div>
              <div
                data-testid="pptx-presenter-notes"
                style={{
                  flex: 1,
                  overflowY: "auto",
                  fontSize: `${notesFontSize}px`,
                  lineHeight: 1.55,
                  color: "#e2e8f0",
                  whiteSpace: "pre-wrap",
                  background: "#0f172a",
                  borderRadius: "6px",
                  padding: "10px",
                }}
              >
                {currentNotes}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Presenter Control Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "10px",
          fontSize: "13px",
          flexWrap: "wrap",
        }}
      >
        <button
          type="button"
          disabled={cursor.slideIndex <= 0}
          style={cursor.slideIndex <= 0 ? DARK_BTN_DISABLED_STYLE : DARK_BTN_STYLE}
          onClick={goPrev}
        >
          上一页
        </button>
        <span style={{ color: "#e2e8f0", fontWeight: 500 }} data-testid="pptx-slideshow-counter">
          第 {cursor.slideIndex + 1} / {playlist.length} 页
          {steps.length > 0 ? `（动画 ${Math.min(revealed, steps.length)}/${steps.length}）` : ""}
        </span>
        <button
          type="button"
          disabled={cursor.slideIndex >= playlist.length - 1 && !revealAll}
          style={
            cursor.slideIndex >= playlist.length - 1 && !revealAll
              ? DARK_BTN_DISABLED_STYLE
              : DARK_BTN_STYLE
          }
          onClick={goNext}
        >
          下一步
        </button>
        <button
          type="button"
          data-testid="pptx-anim-reveal-all-btn"
          disabled={!revealAll}
          style={revealAll ? DARK_BTN_STYLE : DARK_BTN_DISABLED_STYLE}
          onClick={revealAllAnimations}
        >
          显示全部
        </button>
        <button
          type="button"
          data-testid="pptx-presenter-toggle"
          aria-pressed={presenterMode}
          style={presenterMode ? DARK_BTN_ACTIVE_STYLE : DARK_BTN_STYLE}
          onClick={() => {
            setPresenterMode((v) => !v);
            setTransitionNonce((n) => n + 1);
          }}
        >
          {presenterMode ? "退出演讲者视图" : "演讲者视图"}
        </button>
        <button
          type="button"
          data-testid="pptx-laser-toggle"
          aria-pressed={annotationMode === "laser"}
          style={annotationMode === "laser" ? DARK_BTN_ACTIVE_STYLE : DARK_BTN_STYLE}
          onClick={() => setAnnotationMode((mode) => (mode === "laser" ? "off" : "laser"))}
        >
          {annotationMode === "laser" ? "关闭激光笔" : "激光笔"}
        </button>
        <button
          type="button"
          data-testid="pptx-pen-toggle"
          aria-pressed={annotationMode === "pen"}
          style={annotationMode === "pen" ? DARK_BTN_ACTIVE_STYLE : DARK_BTN_STYLE}
          onClick={() => setAnnotationMode((mode) => (mode === "pen" ? "off" : "pen"))}
        >
          {annotationMode === "pen" ? "关闭画笔" : "画笔"}
        </button>
        <button
          type="button"
          data-testid="pptx-annotation-clear-btn"
          disabled={annotation.strokes === 0}
          style={annotation.strokes === 0 ? DARK_BTN_DISABLED_STYLE : DARK_BTN_STYLE}
          onClick={clearAnnotations}
        >
          清除批注
        </button>
        <button
          type="button"
          data-testid="pptx-slideshow-fullscreen-btn"
          style={fullscreenState === "fullscreen" ? DARK_BTN_ACTIVE_STYLE : DARK_BTN_STYLE}
          onClick={() => {
            if (fullscreenState === "fullscreen") void exitFullscreen();
            else void enterFullscreen();
          }}
        >
          {fullscreenState === "fullscreen" ? "退出全屏" : "全屏"}
        </button>
        {fullscreenMessage && (
          <span
            data-testid="pptx-slideshow-fullscreen-status"
            role="status"
            style={{ fontSize: "11px", color: "#fbbf24" }}
          >
            {fullscreenMessage}
          </span>
        )}
        <button
          type="button"
          data-testid="pptx-slideshow-exit-btn"
          style={DARK_BTN_STYLE}
          onClick={onExit}
        >
          退出放映 (Esc)
        </button>
      </div>
    </div>
  );
}
