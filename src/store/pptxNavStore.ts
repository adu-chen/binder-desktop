import { useSyncExternalStore } from "react";
import type { Slide, SlideSize } from "../pptxEngine";
import type { SlideProjection } from "../services/docServicePptx";
import type { PptxLeftRailMode } from "../components/ed/pptx/types";

/**
 * PPTX 幻灯片导航投影 store（对标 outlineStore.ts）：
 * PptxEditor 发布当前演示文稿的缩略图 / 大纲数据与切页/拖拽排序回调，
 * 左侧栏 OutlinePanel 订阅渲染，为主画布释放约 184px 横向编辑视口。
 */
export interface PptxNavProjection {
  path: string;
  mode: PptxLeftRailMode;
  slides: Slide[];
  projSlides: SlideProjection[];
  affectedSlideParts: string[];
  activeIndex: number;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  thumbScale: number;
  onSelectSlide: (index: number) => void;
  onReorderSlides?: (fromIdx: number, toIdx: number) => void;
  onModeChange: (mode: PptxLeftRailMode) => void;
  onAddSlide?: () => void;
  /** 只读预览态：禁用拖拽重排与新建页，仅提供缩略图/大纲跳转。 */
  readOnly?: boolean;
}

let currentNav: PptxNavProjection | null = null;
const listeners = new Set<() => void>();
const focusListeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export const pptxNavStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): PptxNavProjection | null {
    return currentNav;
  },
  set(next: PptxNavProjection | null) {
    currentNav = next;
    notify();
  },
  clear(path?: string) {
    if (path && currentNav && currentNav.path !== path) return;
    if (currentNav === null) return;
    currentNav = null;
    notify();
  },
  onFocusSidebar(listener: () => void): () => void {
    focusListeners.add(listener);
    return () => focusListeners.delete(listener);
  },
  requestFocusSidebar() {
    for (const listener of focusListeners) listener();
  },
};

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-409
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=NoInput | out=PptxNavProjection | does_not=own_db_truth
 */
export function usePptxNav(): PptxNavProjection | null {
  return useSyncExternalStore(pptxNavStore.subscribe, pptxNavStore.getSnapshot);
}
