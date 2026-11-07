import { useSyncExternalStore } from "react";

/**
 * ED 视图偏好 store（PI-ED-06/07 · 视图层，非 X-FORBID-007 限制的权威业务态）。
 * 按文档路径保存呈现偏好：纸张（分页几何）与方向；zoom 迁移入本仓（PI-ED-07）。
 * 偏好持久化 localStorage（跨会话保留），**不进文档模型、不落盘文档**（BR-ED-DATA-003 呈现层纯化）。
 * 几何计算为纯函数（横排=交换宽高），与 DOM/store 解耦可单测。
 */

export type PaperKind = "A4" | "A3" | "A5" | "Letter";
export type PaperOrientation = "portrait" | "landscape";
export type MarginPreset = "normal" | "narrow" | "moderate" | "wide";

/** 分页几何（px @96dpi）。 */
export interface PageGeometry {
  width: number;
  height: number;
  marginX: number;
  marginY: number;
  gap: number;
}

/** 纸张预设（竖排基准尺寸，px @96dpi；ISO 216 / US Letter）。 */
export const PAPERS: Record<PaperKind, { width: number; height: number }> = {
  A4: { width: 794, height: 1123 },
  A3: { width: 1123, height: 1587 },
  A5: { width: 559, height: 794 },
  Letter: { width: 816, height: 1056 },
};

export const MARGIN_PRESETS: Record<MarginPreset, { label: string; marginX: number; marginY: number }> = {
  normal: { label: "常规", marginX: 76, marginY: 60 },
  narrow: { label: "窄", marginX: 48, marginY: 44 },
  moderate: { label: "适中", marginX: 62, marginY: 54 },
  wide: { label: "宽", marginX: 112, marginY: 72 },
};

const MARGIN_X = 76;
const MARGIN_Y = 60;
const GAP = 28;

/** 纸张 + 方向 → 分页几何（纯函数）：横排交换宽高；页边距支持预设。 */
export function getPageGeometry(
  paper: PaperKind,
  orientation: PaperOrientation,
  marginPreset: MarginPreset = "normal",
): PageGeometry {
  const base = PAPERS[paper];
  const [width, height] = orientation === "landscape" ? [base.height, base.width] : [base.width, base.height];
  const preset = MARGIN_PRESETS[marginPreset] ?? { marginX: MARGIN_X, marginY: MARGIN_Y };
  return { width, height, marginX: preset.marginX, marginY: preset.marginY, gap: GAP };
}

/** 每页可用内容高度（切页预算，纯函数）。 */
export function pageContentHeight(geo: PageGeometry): number {
  return geo.height - geo.marginY * 2;
}

export interface EdViewPrefs {
  paper: PaperKind;
  orientation: PaperOrientation;
  /** 编辑预览区缩放（1 = 100%）；PI-ED-07 迁移（#10 per-doc 持久）。 */
  zoom: number;
  marginPreset?: MarginPreset;
  columns?: 1 | 2 | 3;
  pageColor?: string;
  watermarkText?: string;
  headerText?: string;
  footerText?: string;
  showPageNumbers?: boolean;
  showRuler?: boolean;
  showGridlines?: boolean;
  showFormattingMarks?: boolean;
  darkPage?: boolean;
}

const DEFAULT_PREFS: EdViewPrefs = { paper: "A4", orientation: "portrait", zoom: 1 };
const LS_PREFIX = "binder.ed.viewprefs.";

function isPaperKind(v: unknown): v is PaperKind {
  return v === "A4" || v === "A3" || v === "A5" || v === "Letter";
}

function isMarginPreset(v: unknown): v is MarginPreset {
  return v === "normal" || v === "narrow" || v === "moderate" || v === "wide";
}

/** 读取某文档的持久偏好（无/损坏回默认；字段级校验防脏数据）。 */
function loadPrefs(path: string): EdViewPrefs {
  try {
    const raw = localStorage.getItem(LS_PREFIX + path);
    if (!raw) return { ...DEFAULT_PREFS };
    const p = JSON.parse(raw) as Partial<EdViewPrefs>;
    const base: EdViewPrefs = {
      paper: isPaperKind(p.paper) ? p.paper : DEFAULT_PREFS.paper,
      orientation: p.orientation === "landscape" ? "landscape" : "portrait",
      zoom: typeof p.zoom === "number" && Number.isFinite(p.zoom) ? p.zoom : DEFAULT_PREFS.zoom,
    };
    if (isMarginPreset(p.marginPreset)) base.marginPreset = p.marginPreset;
    if (p.columns === 1 || p.columns === 2 || p.columns === 3) base.columns = p.columns;
    if (typeof p.pageColor === "string") base.pageColor = p.pageColor;
    if (typeof p.watermarkText === "string") base.watermarkText = p.watermarkText;
    if (typeof p.headerText === "string") base.headerText = p.headerText;
    if (typeof p.footerText === "string") base.footerText = p.footerText;
    if (typeof p.showPageNumbers === "boolean") base.showPageNumbers = p.showPageNumbers;
    if (typeof p.showRuler === "boolean") base.showRuler = p.showRuler;
    if (typeof p.showGridlines === "boolean") base.showGridlines = p.showGridlines;
    if (typeof p.showFormattingMarks === "boolean") base.showFormattingMarks = p.showFormattingMarks;
    if (typeof p.darkPage === "boolean") base.darkPage = p.darkPage;
    return base;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

// 内存缓存（按路径）；写穿 localStorage。
let cache: Record<string, EdViewPrefs> = {};
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}
function persist(path: string, prefs: EdViewPrefs) {
  try {
    localStorage.setItem(LS_PREFIX + path, JSON.stringify(prefs));
  } catch {
    /* 配额/隐私模式不可写 → 仅内存态 */
  }
}
function update(path: string, patch: Partial<EdViewPrefs>) {
  const next = { ...edViewPrefsStore.getPrefs(path), ...patch };
  cache = { ...cache, [path]: next };
  persist(path, next);
  emit();
}

export const edViewPrefsStore = {
  subscribe(cb: () => void) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  getSnapshot(): Record<string, EdViewPrefs> {
    return cache;
  },
  /** 取某文档偏好（缓存未命中时从 localStorage 载入并入缓存）。 */
  getPrefs(path: string): EdViewPrefs {
    const hit = cache[path];
    if (hit) return hit;
    const loaded = loadPrefs(path);
    cache = { ...cache, [path]: loaded };
    return loaded;
  },
  setPaper(path: string, paper: PaperKind) {
    update(path, { paper });
  },
  setOrientation(path: string, orientation: PaperOrientation) {
    update(path, { orientation });
  },
  setZoom(path: string, zoom: number) {
    update(path, { zoom });
  },
  setMarginPreset(path: string, marginPreset: MarginPreset) {
    update(path, { marginPreset });
  },
  setColumns(path: string, columns: 1 | 2 | 3) {
    update(path, { columns });
  },
  setPageColor(path: string, pageColor: string) {
    update(path, { pageColor });
  },
  setWatermarkText(path: string, watermarkText: string) {
    update(path, { watermarkText });
  },
  setHeaderText(path: string, headerText: string) {
    update(path, { headerText });
  },
  setFooterText(path: string, footerText: string) {
    update(path, { footerText });
  },
  setShowPageNumbers(path: string, showPageNumbers: boolean) {
    update(path, { showPageNumbers });
  },
  setShowRuler(path: string, showRuler: boolean) {
    update(path, { showRuler });
  },
  setShowGridlines(path: string, showGridlines: boolean) {
    update(path, { showGridlines });
  },
  setShowFormattingMarks(path: string, showFormattingMarks: boolean) {
    update(path, { showFormattingMarks });
  },
  setDarkPage(path: string, darkPage: boolean) {
    update(path, { darkPage });
  },
  patchPrefs(path: string, patch: Partial<EdViewPrefs>) {
    update(path, patch);
  },
};

/** React hook：订阅偏好表（组件内以 getPrefs(path) 取具体文档）。 */
export function useEdViewPrefs(): Record<string, EdViewPrefs> {
  return useSyncExternalStore(edViewPrefsStore.subscribe, edViewPrefsStore.getSnapshot);
}
