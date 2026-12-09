import { useSyncExternalStore } from "react";
import type { OutlineItem } from "./outlineStore";
import type { PageThumbnailItem } from "../components/ed/OutlinePanel";

/**
 * DOCX 只读预览导航投影 store（对标 pptxNavStore.ts）：
 * DocxPreview 发布当前只读文档的分页缩略图、标题大纲、当前页/当前标题高亮与跳转回调，
 * 左侧栏 OutlinePanel 按 activePath 严格匹配消费，与可编辑 DOCX 及其他格式完全隔离。
 */
export interface DocxPreviewNavProjection {
  path: string;
  pages: PageThumbnailItem[];
  outline: OutlineItem[];
  activePageNumber: number;
  activeHeadingId: string | null;
  paperEl: HTMLElement | null;
  snapshotVersion: number;
  onJumpPage: (pageNumber: number) => void;
  onJumpHeading: (blockId: string) => void;
}

let currentDocxPreviewNav: DocxPreviewNavProjection | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export const docxPreviewNavStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): DocxPreviewNavProjection | null {
    return currentDocxPreviewNav;
  },
  set(next: DocxPreviewNavProjection | null) {
    currentDocxPreviewNav = next;
    notify();
  },
  clear(path?: string) {
    if (path && currentDocxPreviewNav && currentDocxPreviewNav.path !== path) return;
    if (currentDocxPreviewNav === null) return;
    currentDocxPreviewNav = null;
    notify();
  },
};

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-RB-PRV-PRV-VIEW-102
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001
 * boundary: in=NoInput | out=DocxPreviewNavProjectionOrNull | does_not=own_decision
 */
export function useDocxPreviewNav(): DocxPreviewNavProjection | null {
  return useSyncExternalStore(docxPreviewNavStore.subscribe, docxPreviewNavStore.getSnapshot);
}
