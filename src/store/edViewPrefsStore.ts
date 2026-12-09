import { useSyncExternalStore } from "react";
import type { PageSetupMeta } from "../services/docService";

/**
 * ED 视图偏好 store（PI-ED-06/07 · 视图层，非 X-FORBID-007 限制的权威业务态）。
 * 明确区分两类配置边界：
 * 1) 纯本地阅读/视图辅助态（`zoom` / `showRuler` / `showGridlines` / `showFormattingMarks` / `darkPage`
 *    以及非 BDocx 文档的本地排版预览）：按路径持久化 localStorage，**不写入 OOXML 磁盘文件**；
 * 2) BDocx 文档级页面设置（纸张 / 方向 / 页边距 / 分栏 / 页面背景色 / 页眉页脚 / 页码 / 水印）：
 *    由 `edStore.pageSetup`（`PageSetupMeta`）持有，随 `doc.save_from_edit` 持久化到 `<w:sectPr>` / header / footer。
 */

export type PaperKind = "A4" | "A3" | "A5" | "B5" | "Letter" | "Legal";
export type PaperOrientation = "portrait" | "landscape";
export type MarginPreset = "normal" | "narrow" | "moderate" | "wide";

/** 分页几何（px @96dpi）。 */
export interface PageGeometry {
  width: number;
  height: number;
  marginX: number;
  marginY: number;
  gap: number;
  margins?: {left:number;right:number;top:number;bottom:number};
}

/** 纸张预设（竖排基准尺寸，px @96dpi；ISO 216 / JIS B5 / US Letter & Legal）。 */
export const PAPERS: Record<PaperKind, { width: number; height: number }> = {
  A4: { width: 794, height: 1123 },
  A3: { width: 1123, height: 1587 },
  A5: { width: 559, height: 794 },
  B5: { width: 688, height: 971 },
  Letter: { width: 816, height: 1056 },
  Legal: { width: 816, height: 1344 },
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-146
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PaperKindOrientationMargin | out=PageGeometry | does_not=own_decision
 */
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
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-147
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageGeometry | out=ContentHeightPx | does_not=own_decision
 */
export function pageContentHeight(geo: PageGeometry): number {
  return geo.height - geo.marginY * 2;
}

const MM_TO_PX = 96 / 25.4;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-148
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoInput | out=DefaultPageSetup | does_not=own_decision
 */
export function defaultPageSetup(): PageSetupMeta {
  return {
    paperSize: "A4",
    orientation: "portrait",
    marginTopMm: 25.4,
    marginRightMm: 25.4,
    marginBottomMm: 25.4,
    marginLeftMm: 25.4,
    columns: 1,
    pageColor: null,
    headerText: null,
    footerText: null,
    showPageNumber: false,
    watermark: null,
    watermarkStyle: null,
  };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-149
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PaperSizeSetting | out=PaperKind | does_not=own_decision
 */
export function paperKindFromPageSetup(paperSize?: string | null): PaperKind {
  switch (paperSize) {
    case "A3":
      return "A3";
    case "A5":
      return "A5";
    case "B5":
      return "B5";
    case "Letter":
      return "Letter";
    case "Legal":
      return "Legal";
    default:
      return "A4";
  }
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-150
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarginMillimeters | out=MarginPreset | does_not=own_decision
 */
export function marginPresetFromMm(
  ps: Pick<PageSetupMeta, "marginLeftMm" | "marginRightMm" | "marginTopMm" | "marginBottomMm">,
): MarginPreset {
  const left = ps.marginLeftMm;
  if (left <= 14.5) return "narrow";
  if (left <= 18.0) return "moderate";
  if (left >= 27.5) return "wide";
  return "normal";
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-151
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarginPreset | out=MarginMillimeters | does_not=own_decision
 */
export function marginPresetToMm(preset: MarginPreset): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  switch (preset) {
    case "narrow":
      return { top: 12.7, right: 12.7, bottom: 12.7, left: 12.7 };
    case "moderate":
      return { top: 19.1, right: 16.5, bottom: 19.1, left: 16.5 };
    case "wide":
      return { top: 25.4, right: 31.8, bottom: 25.4, left: 31.8 };
    default:
      return { top: 25.4, right: 25.4, bottom: 25.4, left: 25.4 };
  }
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-152
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageSetupMeta | out=PageGeometry | does_not=own_decision
 */
export function pageSetupToGeometry(ps: PageSetupMeta): PageGeometry {
  if(ps.layout?.sections.length) {
    const section=ps.layout.sections[0], p=section.settings;
    const margins={left:p.marginLeftMm*MM_TO_PX,right:p.marginRightMm*MM_TO_PX,top:p.marginTopMm*MM_TO_PX,bottom:p.marginBottomMm*MM_TO_PX};
    return {width:section.pageWidth/15,height:section.pageHeight/15,marginX:margins.left,marginY:margins.top,gap:GAP,margins};
  }
  const base =
    ps.paperSize === "Legal"
      ? { width: 816, height: 1344 }
      : PAPERS[paperKindFromPageSetup(ps.paperSize)];
  const orientation: PaperOrientation = ps.orientation === "landscape" ? "landscape" : "portrait";
  const [width, height] = orientation === "landscape" ? [base.height, base.width] : [base.width, base.height];
  const avgHorizMm = Math.max(8, (ps.marginLeftMm + ps.marginRightMm) / 2);
  const avgVertMm = Math.max(8, (ps.marginTopMm + ps.marginBottomMm) / 2);
  const marginX = Math.min(Math.round(avgHorizMm * MM_TO_PX), Math.floor(width / 3));
  const marginY = Math.min(Math.round(avgVertMm * MM_TO_PX), Math.floor(height / 3));
  return { width, height, marginX, marginY, gap: GAP };
}

export type ContentWidth = number | "full";

/** 流式格式的阅读列宽（px）；full=适应窗口。默认 720，与现有阅读基线一致。 */
export const CONTENT_WIDTH_OPTIONS: Array<{ value: ContentWidth; label: string; title: string }> = [
  { value: 600, label: "窄", title: "窄阅读宽度（600px）" },
  { value: 720, label: "标准", title: "标准阅读宽度（720px）" },
  { value: 880, label: "宽", title: "宽阅读宽度（880px）" },
  { value: "full", label: "适应", title: "适应窗口宽度" },
];
export const DEFAULT_CONTENT_WIDTH = 720;

export type TextDirectionMode = "lrTb" | "tbRl" | "tbRlV" | "btLr" | "horizontal" | "vertical-rl" | "vertical-lr";
export type PageBorderStyle = "none" | "solid" | "double" | "dashed" | "dotted" | "shadow";
export interface PageBorderSides {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}
export interface PageBorderConfig {
  style: PageBorderStyle;
  color: string;
  widthPx: number;
  sides?: PageBorderSides;
}
export type LineNumberMode = "none" | "continuous" | "perPage";
export type PageLayoutMode = "single" | "multi";

export interface EdViewPrefs {
  paper: PaperKind;
  orientation: PaperOrientation;
  /** 编辑预览区缩放（1 = 100%）；PI-ED-07 迁移（#10 per-doc 持久）。 */
  zoom: number;
  /** 首次适宽已完成，或用户已有明确视图偏好；保存为数值后不随编辑区 resize 改变。 */
  fitInitialized?: boolean;
  /** 本地阅读位置；CSS px 坐标，与文档内容/保存态无关。 */
  scrollTop?: number;
  /** 流式格式（HTML/Markdown/TXT）的内容宽度；DOCX 使用纸张设置，忽略此字段。 */
  contentWidth?: ContentWidth;
  marginPreset?: MarginPreset;
  columns?: 1 | 2 | 3 | 4;
  pageColor?: string;
  watermarkText?: string;
  headerText?: string;
  footerText?: string;
  showPageNumbers?: boolean;
  showRuler?: boolean;
  showGridlines?: boolean;
  showFormattingMarks?: boolean;
  darkPage?: boolean;
  textDirection?: TextDirectionMode;
  pageBorder?: PageBorderConfig;
  lineNumbers?: LineNumberMode;
  pageLayoutMode?: PageLayoutMode;
  /** 文档加密密码哈希（SHA-256 hex，非空表示启用密码保护）。 */
  docPasswordHash?: string | null;
  /** 脚注/尾注编号格式与位置配置（随保存写入 OOXML <w:footnotePr>/<w:endnotePr>）。 */
  noteSettings?: import("../components/ed/noteSettings").NoteSettings;
}

const DEFAULT_PREFS: EdViewPrefs = { paper: "A4", orientation: "portrait", zoom: 1, fitInitialized: false, contentWidth: DEFAULT_CONTENT_WIDTH };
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
      fitInitialized: typeof p.fitInitialized === "boolean"
        ? p.fitInitialized
        : typeof p.zoom === "number" && Number.isFinite(p.zoom),
      contentWidth:
        p.contentWidth === "full" || (typeof p.contentWidth === "number" && Number.isFinite(p.contentWidth) && p.contentWidth >= 480 && p.contentWidth <= 1200)
          ? p.contentWidth
          : DEFAULT_CONTENT_WIDTH,
    };
    if (typeof p.scrollTop === "number" && Number.isFinite(p.scrollTop) && p.scrollTop >= 0) {
      base.scrollTop = p.scrollTop;
    }
    if (isMarginPreset(p.marginPreset)) base.marginPreset = p.marginPreset;
    if (p.columns === 1 || p.columns === 2 || p.columns === 3 || p.columns === 4) base.columns = p.columns;
    if (typeof p.pageColor === "string") base.pageColor = p.pageColor;
    if (typeof p.watermarkText === "string") base.watermarkText = p.watermarkText;
    if (typeof p.headerText === "string") base.headerText = p.headerText;
    if (typeof p.footerText === "string") base.footerText = p.footerText;
    if (typeof p.showPageNumbers === "boolean") base.showPageNumbers = p.showPageNumbers;
    if (typeof p.showRuler === "boolean") base.showRuler = p.showRuler;
    if (typeof p.showGridlines === "boolean") base.showGridlines = p.showGridlines;
    if (typeof p.showFormattingMarks === "boolean") base.showFormattingMarks = p.showFormattingMarks;
    if (typeof p.darkPage === "boolean") base.darkPage = p.darkPage;
    if (
      p.textDirection === "lrTb"
      || p.textDirection === "tbRl"
      || p.textDirection === "tbRlV"
      || p.textDirection === "btLr"
      || p.textDirection === "horizontal"
      || p.textDirection === "vertical-rl"
      || p.textDirection === "vertical-lr"
    ) {
      base.textDirection = p.textDirection;
    }
    if (
      p.pageBorder
      && typeof p.pageBorder === "object"
      && (p.pageBorder.style === "none"
        || p.pageBorder.style === "solid"
        || p.pageBorder.style === "double"
        || p.pageBorder.style === "dashed"
        || p.pageBorder.style === "dotted"
        || p.pageBorder.style === "shadow")
    ) {
      const rawSides = p.pageBorder.sides;
      const sides: PageBorderSides = {
        top: typeof rawSides?.top === "boolean" ? rawSides.top : true,
        bottom: typeof rawSides?.bottom === "boolean" ? rawSides.bottom : true,
        left: typeof rawSides?.left === "boolean" ? rawSides.left : true,
        right: typeof rawSides?.right === "boolean" ? rawSides.right : true,
      };
      base.pageBorder = {
        style: p.pageBorder.style,
        color: typeof p.pageBorder.color === "string" ? p.pageBorder.color : "#334155",
        widthPx: typeof p.pageBorder.widthPx === "number" && p.pageBorder.widthPx >= 1 && p.pageBorder.widthPx <= 6
          ? p.pageBorder.widthPx
          : 1,
        sides,
      };
    }
    if (p.lineNumbers === "none" || p.lineNumbers === "continuous" || p.lineNumbers === "perPage") {
      base.lineNumbers = p.lineNumbers;
    }
    if (p.pageLayoutMode === "single" || p.pageLayoutMode === "multi") {
      base.pageLayoutMode = p.pageLayoutMode;
    }
    if (typeof p.docPasswordHash === "string" || p.docPasswordHash === null) {
      base.docPasswordHash = p.docPasswordHash;
    }
    if (p.noteSettings && typeof p.noteSettings === "object") {
      base.noteSettings = p.noteSettings as import("../components/ed/noteSettings").NoteSettings;
    }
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

/**
 * @GOV
 * codes:    BR-ED-DATA-012-IO-ED-ED-EDIT-120
 * type:     IO
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-012
 * boundary: in=DocumentViewPreference | out=PersistedLocalZoomAndScrollPosition
 */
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
    update(path, { zoom, fitInitialized: true });
  },
  setContentWidth(path: string, contentWidth: ContentWidth) {
    update(path, { contentWidth, fitInitialized: true });
  },
  setScrollTop(path: string, scrollTop: number) {
    if (!Number.isFinite(scrollTop) || scrollTop < 0) return;
    update(path, { scrollTop });
  },
  setMarginPreset(path: string, marginPreset: MarginPreset) {
    update(path, { marginPreset });
  },
  setColumns(path: string, columns: 1 | 2 | 3 | 4) {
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
/**
 * @GOV
 * codes:    BR-SYS-DATA-014-RB-ED-ED-EDIT-371
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=EdViewPrefsProjection | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function useEdViewPrefs(): Record<string, EdViewPrefs> {
  return useSyncExternalStore(edViewPrefsStore.subscribe, edViewPrefsStore.getSnapshot);
}

/**
 * 全局共享画布底色偏好（纯视图态，驱动 :root --canvas-bg，不写入任何文档文件）。
 *
 * 空字符串表示「跟随主题」：不写内联 `--canvas-bg`，由 `:root`（浅色）与
 * `html[data-theme="dark"]`（深色）两套设计令牌决定；只有用户显式选色时才落
 * 内联样式覆盖。文档纸张/幻灯片/HTML 内容区各自独立，不受画布影响。
 */
export const DEFAULT_CANVAS_BG = "";

export const CANVAS_BG_PRESETS = [
  { label: "跟随主题", hex: "" },
  { label: "亮灰", hex: "#EDEEE7" },
  { label: "浅纸", hex: "#F7F5EF" },
  { label: "极简浅灰", hex: "#EAECEF" },
  { label: "护眼柔绿", hex: "#E6EFE8" },
  { label: "暗色画布", hex: "#242529" },
] as const;

const CANVAS_BG_STORAGE_KEY = "binder.ui.canvasBg";

function normalizeCanvasBg(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return DEFAULT_CANVAS_BG;
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  return DEFAULT_CANVAS_BG;
}

function applyCanvasBgToRoot(color: string): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (color) root.style.setProperty("--canvas-bg", color);
  else root.style.removeProperty("--canvas-bg");
}

function loadPersistedCanvasBg(): string {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_CANVAS_BG;
    return normalizeCanvasBg(localStorage.getItem(CANVAS_BG_STORAGE_KEY));
  } catch {
    return DEFAULT_CANVAS_BG;
  }
}

let currentCanvasBg = loadPersistedCanvasBg();
applyCanvasBgToRoot(currentCanvasBg);
const canvasBgListeners = new Set<() => void>();

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-QUERY-ED-ED-EDIT-458
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=CanvasBackground | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function getCanvasBg(): string {
  return currentCanvasBg;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-EFFECT-ED-ED-EDIT-512
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-SYS-DATA-014
 * boundary: in=CanvasBackground | out=CanvasBackgroundSet | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function setCanvasBg(hex: string): void {
  const next = normalizeCanvasBg(hex);
  if (next === currentCanvasBg) return;
  currentCanvasBg = next;
  applyCanvasBgToRoot(next);
  try {
    if (typeof localStorage !== "undefined") {
      if (next) localStorage.setItem(CANVAS_BG_STORAGE_KEY, next);
      else localStorage.removeItem(CANVAS_BG_STORAGE_KEY);
    }
  } catch {
    // 无痕或受限环境忽略写入失败，保持内存态生效
  }
  for (const l of canvasBgListeners) l();
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-RB-ED-ED-EDIT-372
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=CanvasBackground | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function useCanvasBg(): string {
  return useSyncExternalStore(
    (cb) => {
      canvasBgListeners.add(cb);
      return () => canvasBgListeners.delete(cb);
    },
    getCanvasBg,
  );
}
