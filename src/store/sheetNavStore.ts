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

/** WP-2.1 · 只读预览升格至可编辑副本时的视图态交接快照（保活当前工作表、滚动位、缩放与焦点格）。 */
export interface SheetViewHandoff {
  sheetId: string;
  scrollLeft: number;
  scrollTop: number;
  zoom: number;
  activeRow: number;
  activeCol: number;
}

let currentSheetNav: SheetNavProjection | null = null;
const listeners = new Set<() => void>();
const liveViewStateByPath = new Map<string, SheetViewHandoff>();
const pendingViewHandoffByPath = new Map<string, SheetViewHandoff>();

function notify() {
  for (const listener of listeners) listener();
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-513
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=SheetIdAndViewState | out=SheetViewStateRecorded | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function recordSheetViewState(path: string, state: SheetViewHandoff): void {
  liveViewStateByPath.set(path, { ...state });
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-514
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=SheetId | out=SheetViewStateCleared | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function clearSheetViewState(path: string): void {
  liveViewStateByPath.delete(path);
}

/** 将源路径（只读原件）的实时视图态交接给目标路径（编辑草稿），实现升格零闪跳。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-515
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=SheetIdAndTarget | out=SheetViewHandoff | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function handoffSheetViewState(sourcePath: string, targetPath: string): boolean {
  const snapshot = liveViewStateByPath.get(sourcePath);
  if (!snapshot) return false;
  pendingViewHandoffByPath.set(targetPath, { ...snapshot });
  return true;
}

/** 消费一次性视图态交接快照（供目标 `SheetEditor` 首次挂载恢复工作表/滚动位/缩放）。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-459
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=NoInput | out=SheetViewHandoffOrNull | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function consumeSheetViewHandoff(targetPath: string): SheetViewHandoff | null {
  const found = pendingViewHandoffByPath.get(targetPath) ?? null;
  if (found) {
    pendingViewHandoffByPath.delete(targetPath);
  }
  return found;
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

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-RB-ED-ED-EDIT-373
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=NoInput | out=SheetNavProjection | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function useSheetNav(): SheetNavProjection | null {
  return useSyncExternalStore(sheetNavStore.subscribe, sheetNavStore.getSnapshot);
}
