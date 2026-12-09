import { useSyncExternalStore } from "react";

/**
 * 布局尺寸投影（视图层导航态，非 X-FORBID-007 限制的权威业务态——同 activePanel）。
 * 三栏（side 文件树 / center 编辑器 / chat AI）宽度可拖动自适应：side/chat 为像素宽（钳制在 min/max），
 * center 取剩余弹性空间（1fr）。宽度持久化到 localStorage，跨会话保留用户偏好。
 *
 * Phase 1A：除单栏 min/max 外，再按当前视口做“三栏总宽”约束，保证 center 至少保留
 * MIN_CENTER_W；偏好值仍持久化，视口恢复后自动恢复用户拖出的宽度。
 * 纯钳制逻辑 clampWidth / clampLayoutToViewport 与 DOM/拖动解耦，可单测。
 */

/** 各栏尺寸约束（px）。center 无单独宽度上限，但由视口联合钳制保证最小可用宽度。 */
export const PANE_LIMITS = {
  side: { default: 272, min: 180, max: 520 },
  chat: { default: 372, min: 280, max: 620 },
} as const;

/** 三栏联合钳制所需的几何常量（与 styles.css 的 --rail-w / --gutter-w 对齐）。 */
export const RAIL_W = 44;
export const GUTTER_W = 6;
/** 编辑器 center 的最小可用宽度：1080 窗口下默认三栏仍 >= 360。 */
export const MIN_CENTER_W = 360;

const LS_SIDE = "binder.layout.sideW";
const LS_CHAT = "binder.layout.chatW";

/** 纯逻辑：把宽度钳制到 [min, max]（拖动结果与恢复持久值共用；NaN → 回落 min）。 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-009
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=WidthAndBounds | out=ClampedWidth | does_not=own_decision
 */
export function clampWidth(w: number, min: number, max: number): number {
  if (!Number.isFinite(w)) return min;
  return Math.max(min, Math.min(max, w));
}

export interface LayoutState {
  sideW: number;
  chatW: number;
}

/**
 * 纯逻辑：按视口宽度联合钳制 side/chat。
 * 先保证两栏各自 min/max，再在“center >= MIN_CENTER_W”的预算内收缩：
 * 优先收窄 chat（Agent 面板），再收窄 side（文件树）；两者都到 min 后仍不足时保留 min，
 * 由 center 自身 min-width:0 兜底（极端窄视口不再出现负宽/三栏互相覆盖）。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-010
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=LayoutAndViewport | out=ClampedLayout | does_not=own_decision
 */
export function clampLayoutToViewport(sideW: number, chatW: number, viewportW: number): LayoutState {
  let side = clampWidth(sideW, PANE_LIMITS.side.min, PANE_LIMITS.side.max);
  let chat = clampWidth(chatW, PANE_LIMITS.chat.min, PANE_LIMITS.chat.max);
  if (!Number.isFinite(viewportW) || viewportW <= 0) return { sideW: side, chatW: chat };

  const budget = viewportW - RAIL_W - 2 * GUTTER_W - MIN_CENTER_W;
  const minimum = PANE_LIMITS.side.min + PANE_LIMITS.chat.min;
  if (budget <= 0) return { sideW: PANE_LIMITS.side.min, chatW: PANE_LIMITS.chat.min };
  if (side + chat <= budget) return { sideW: side, chatW: chat };
  if (budget <= minimum) return { sideW: PANE_LIMITS.side.min, chatW: PANE_LIMITS.chat.min };

  // 先收 chat 到 min，再把剩余缺口交给 side。
  let overflow = side + chat - budget;
  const chatRoom = chat - PANE_LIMITS.chat.min;
  const chatShrink = Math.min(overflow, chatRoom);
  chat -= chatShrink;
  overflow -= chatShrink;
  if (overflow > 0) side = Math.max(PANE_LIMITS.side.min, side - overflow);
  return { sideW: side, chatW: chat };
}

/** 从 localStorage 读取并单栏钳制持久宽度（无值/异常回落默认）。 */
function loadPersisted(): LayoutState {
  const read = (key: string, lim: { default: number; min: number; max: number }) => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return lim.default;
      return clampWidth(Number(raw), lim.min, lim.max);
    } catch {
      return lim.default;
    }
  };
  return {
    sideW: read(LS_SIDE, PANE_LIMITS.side),
    chatW: read(LS_CHAT, PANE_LIMITS.chat),
  };
}

/** 当前可用视口宽；jsdom/SSR 下 clientWidth 常为 0，此时跳过联合钳制，保持单栏语义。 */
function viewportWidth(): number {
  if (typeof document === "undefined") return 0;
  const w = document.documentElement?.clientWidth ?? 0;
  return Number.isFinite(w) && w > 0 ? w : 0;
}

const preferred: LayoutState = loadPersisted();
let state: LayoutState = clampLayoutToViewport(preferred.sideW, preferred.chatW, viewportWidth());
const listeners = new Set<() => void>();

function commit(next: LayoutState) {
  state = next;
  for (const l of listeners) l();
}
function persist(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* 隐私模式/配额不可写 → 仅内存态，不阻断拖动 */
  }
}

function applyViewportClamp() {
  const next = clampLayoutToViewport(preferred.sideW, preferred.chatW, viewportWidth());
  if (next.sideW === state.sideW && next.chatW === state.chatW) return;
  commit(next);
}

let viewportBound = false;
function bindViewportClamp() {
  if (viewportBound || typeof window === "undefined") return;
  viewportBound = true;
  window.addEventListener("resize", applyViewportClamp);
}
bindViewportClamp();

export const layoutStore = {
  subscribe(cb: () => void) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  getSnapshot(): LayoutState {
    return state;
  },
  /** 设 side 宽（单栏钳制 + 持久化 + 视口联合钳制）。 */
  setSideW(w: number) {
    preferred.sideW = clampWidth(w, PANE_LIMITS.side.min, PANE_LIMITS.side.max);
    persist(LS_SIDE, preferred.sideW);
    applyViewportClamp();
  },
  /** 设 chat 宽（单栏钳制 + 持久化 + 视口联合钳制）。 */
  setChatW(w: number) {
    preferred.chatW = clampWidth(w, PANE_LIMITS.chat.min, PANE_LIMITS.chat.max);
    persist(LS_CHAT, preferred.chatW);
    applyViewportClamp();
  },
  /** 恢复默认宽（拖柄双击复位）。 */
  resetSide() {
    this.setSideW(PANE_LIMITS.side.default);
  },
  resetChat() {
    this.setChatW(PANE_LIMITS.chat.default);
  },
};

/**
 * @GOV
 * codes:    BR-SYS-DATA-009-RB-SYS-SYS-UI-BRIDGE-007
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=NoInput | out=LayoutStoreProjection | does_not=own_db_truth
 */
export function useLayoutStore(): LayoutState {
  return useSyncExternalStore(layoutStore.subscribe, layoutStore.getSnapshot);
}
