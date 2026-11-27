/**
 * PI-AVW-02 · L1 工作台结构化状态快照采集器（UiSnapshotV1）
 *
 * 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-AG-M-T-01（TERM-AG-024）：
 * 纯只读聚合前端布局、标签、编辑器视图辅助态（edViewPrefsStore）与工作台面板状态，
 * 不另立权威业务态（X-FORBID-007），零 UI 与磁盘副作用。
 */

import { edStore } from "../store/edStore";
import { edViewPrefsStore } from "../store/edViewPrefsStore";
import { layoutStore } from "../store/layoutStore";
import { tabsStore } from "../store/tabsStore";

export interface WorkbenchShellViewProjection {
  activePanel: string;
  editorVisible: boolean;
  agentVisible: boolean;
  activeModal: string | null;
}

export interface UiSnapshotViewPrefs {
  zoom: number;
  showRuler: boolean;
  showGridlines: boolean;
  showFormattingMarks: boolean;
  darkPage: boolean;
  viewMode: "doc" | "preview" | "empty";
}

export interface UiSnapshotTabItem {
  id: string;
  path: string;
  kind: "doc" | "preview";
  active: boolean;
}

export interface UiSnapshotV1 {
  activePanel: string;
  sideW: number;
  chatW: number;
  editorVisible: boolean;
  agentVisible: boolean;
  expandedFolders: string[];
  expandedFoldersTruncated: boolean;
  tabs: UiSnapshotTabItem[];
  activeTabId: string | null;
  activeDocPath: string | null;
  viewPrefs: UiSnapshotViewPrefs;
  activeModal: string | null;
}

const MAX_EXPANDED_FOLDERS = 120;

let shellProjectionProvider: (() => WorkbenchShellViewProjection) | null = null;
let expandedFoldersProvider: (() => string[]) | null = null;

/** 由 Workbench 挂载时登记纯视图投影读取回调（卸载时传 null 清理）。 */
export function registerWorkbenchSnapshotProvider(
  provider: (() => WorkbenchShellViewProjection) | null,
): void {
  shellProjectionProvider = provider;
}

/** 由 FileTree 登记已展开目录读取回调（卸载时传 null 清理）。 */
export function registerExpandedFoldersProvider(
  provider: (() => string[]) | null,
): void {
  expandedFoldersProvider = provider;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-005
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * term_ref: TERM-AG-024
 * boundary: in=UiSnapshotOptions(includeExpandedFolders) | out=UiSnapshotV1(pureViewProjectionOfWorkbenchTabsAndViewPrefs) | does_not=mutate_store_or_persist_business_state
 */
export function collectUiSnapshot(options?: {
  includeExpandedFolders?: boolean;
}): UiSnapshotV1 {
  const includeExpanded = options?.includeExpandedFolders !== false;
  const layout = layoutStore.getSnapshot();
  const tabsSnap = tabsStore.getSnapshot();
  const edSnap = edStore.getSnapshot();
  const shell = shellProjectionProvider?.() ?? {
    activePanel: "files",
    editorVisible: tabsSnap.tabs.length > 0,
    agentVisible: true,
    activeModal: null,
  };

  const activeTab = tabsSnap.tabs.find((t) => t.id === tabsSnap.activeTabId) ?? null;
  const activeDocPath =
    activeTab?.kind === "doc" ? activeTab.path : edSnap.activePath ?? edSnap.openPath ?? null;
  const prefs = activeDocPath ? edViewPrefsStore.getPrefs(activeDocPath) : null;

  let expandedFolders: string[] = [];
  let expandedFoldersTruncated = false;
  if (includeExpanded && expandedFoldersProvider) {
    const raw = expandedFoldersProvider();
    if (raw.length > MAX_EXPANDED_FOLDERS) {
      expandedFolders = raw.slice(0, MAX_EXPANDED_FOLDERS);
      expandedFoldersTruncated = true;
    } else {
      expandedFolders = [...raw];
    }
  }

  return {
    activePanel: shell.activePanel,
    sideW: layout.sideW,
    chatW: layout.chatW,
    editorVisible: shell.editorVisible,
    agentVisible: shell.agentVisible,
    expandedFolders,
    expandedFoldersTruncated,
    tabs: tabsSnap.tabs.map((tab) => ({
      id: tab.id,
      path: tab.path,
      kind: tab.kind,
      active: tab.id === tabsSnap.activeTabId,
    })),
    activeTabId: tabsSnap.activeTabId,
    activeDocPath,
    viewPrefs: {
      zoom: prefs?.zoom ?? 100,
      showRuler: prefs?.showRuler ?? false,
      showGridlines: prefs?.showGridlines ?? false,
      showFormattingMarks: prefs?.showFormattingMarks ?? false,
      darkPage: prefs?.darkPage ?? false,
      viewMode: activeTab ? activeTab.kind : "empty",
    },
    activeModal: shell.activeModal,
  };
}
