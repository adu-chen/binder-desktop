import { useSyncExternalStore } from "react";

/**
 * 表格工作表（Sheet）缩略图导航投影 store：
 * SheetEditor（XLSX 编辑）与 TablePreview（XLSX/CSV 预览）统一发布各 Sheet 的迷你网格预览数据与切换回调，
 * 左侧栏 OutlinePanel 按 path === activePath 严格匹配渲染，不与其他格式串显。
 */
export interface SheetThumbItem {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  /** 前若干行 × 列的单元格纯文本缩略矩阵（最多 7 行 × 5 列） */
  previewRows: string[][];
}

export interface SheetNavProjection {
  path: string;
  sheets: SheetThumbItem[];
  activeSheetId: string;
  onSelectSheet: (sheetId: string) => void;
}

let currentSheetNav: SheetNavProjection | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export const sheetNavStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): SheetNavProjection | null {
    return currentSheetNav;
  },
  set(next: SheetNavProjection | null) {
    currentSheetNav = next;
    notify();
  },
  clear(path?: string) {
    if (path && currentSheetNav && currentSheetNav.path !== path) return;
    if (currentSheetNav === null) return;
    currentSheetNav = null;
    notify();
  },
};

export function useSheetNav(): SheetNavProjection | null {
  return useSyncExternalStore(sheetNavStore.subscribe, sheetNavStore.getSnapshot);
}
