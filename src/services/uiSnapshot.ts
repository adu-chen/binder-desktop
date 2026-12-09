/**
 * PI-AVW-02 · L1 工作台结构化状态快照采集器（UiSnapshotV2）
 *
 * 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-AG-M-T-01（TERM-AG-024）：
 * 纯只读聚合前端布局、标签、编辑器视图辅助态（edViewPrefsStore）与工作台面板状态，
 * 不另立权威业务态（X-FORBID-007），零 UI 与磁盘副作用。
 *
 * EMB-1-1（P0-3 / P1-7）升级：
 * 1. 修复 V1 中 `viewMode` 错误复用 `tab.kind` 的语义 bug（现由真实宿主状态推导 `editorViewMode`）。
 * 2. `tabs[]` 补齐 `format` / `isDirty` / `pendingDiffCount`，消除「Agent 无法一次建立态势」的贫瘠。
 * 3. 新增受控有界的 `activeEditorContext`：全局脏态/Diff 摘要 + 按格式的最小上下文
 *    （docx/xlsx/pptx/html），全部为纯内存只读快照，不发 IPC、零阻塞。
 *
 * 向后兼容：V1 全部顶层字段名与语义保留（`viewPrefs.viewMode` 仍存在，仅修正取值来源）。
 */

import { deStore, type DiffView } from "../store/deStore";
import {
  edStore,
  isDirtyTabState,
  type ContentFormat,
  type EditFormat,
  type TabState,
} from "../store/edStore";
import { edViewPrefsStore } from "../store/edViewPrefsStore";
import { layoutStore } from "../store/layoutStore";
import { pptxNavStore } from "../store/pptxNavStore";
import { sheetNavStore } from "../store/sheetNavStore";
import { tabsStore } from "../store/tabsStore";
import { getHtmlUdeSession } from "../htmlUde/sessionStore";
import type { HtmlCanvasInteractionMode, HtmlTrustState } from "../htmlUde/types";
import { getXlsxV2Session } from "../xlsxEngine/v2SessionStore";
import { extensionOf } from "../types/fileFormats";
import { isExternalSessionDirty } from "./edSessionAdapter";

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
  /** EMB-1-1 / P1-7：修正 V1 错误复用 tab.kind 的语义，改为真实编辑器视图模式。 */
  viewMode: UiEditorViewMode;
}

/** 标签承载的文档格式（由扩展名单源推导，`editFormat` 兜底）。 */
export type UiTabFormat =
  | "docx"
  | "xlsx"
  | "pptx"
  | "html"
  | "markdown"
  | "text"
  | "pdf"
  | "epub"
  | "other";

/** 真实编辑器视图模式（非 tab.kind 复用）。 */
export type UiEditorViewMode =
  | "wysiwyg"
  | "source"
  | "split"
  | "canvas"
  | "preview"
  | "empty";

export interface UiSnapshotTabItem {
  id: string;
  path: string;
  kind: "doc" | "preview";
  active: boolean;
  /** 由扩展名 / editFormat 推导的格式。 */
  format: UiTabFormat;
  /** 编辑器脏态（edStore.tabState）与外部宿主脏态（XLSX/PPTX/HTML 适配器）的并集。 */
  isDirty: boolean;
  /** 该文件当前待裁决 DiffCard 数量。 */
  pendingDiffCount: number;
}

export interface UiDocxEditorContext {
  editFormat: EditFormat;
  contentFormat: ContentFormat;
  tabState: TabState;
  isHeadless: boolean;
}

export interface UiXlsxEditorContext {
  activeSheetId?: string;
  activeSheetName?: string;
  /** 只读原件态（Rust 会话快照声明）；缺失表示不可判定。 */
  readOnly?: boolean;
}

export interface UiPptxEditorContext {
  /** 0 起当前页序号。 */
  slideIndex: number;
  slideCount: number;
}

export interface UiHtmlEditorContext {
  trustState: HtmlTrustState;
  inspectMode: HtmlCanvasInteractionMode;
  probeStatus: "clean" | "issues" | "unavailable";
}

/**
 * 活跃编辑器上下文（按当前格式按需填充，无则省略该键）。
 * 全部为纯内存只读投影，不触发任何 IPC。
 */
export interface UiActiveEditorContext {
  totalDirtyTabs: number;
  totalPendingDiffs: number;
  /** 待裁决 Diff 涉及的文件路径，最多 10 条。 */
  pendingDiffPaths: string[];
  /** 是否存在错误/冲突态的 Diff 卡（需要用户处置）。 */
  hasErrorNotice: boolean;
  docx?: UiDocxEditorContext;
  xlsx?: UiXlsxEditorContext;
  pptx?: UiPptxEditorContext;
  html?: UiHtmlEditorContext;
}

export interface UiSnapshotV2 {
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
  /** 真实编辑器视图模式（EMB-1-1 / P1-7 修复）。 */
  editorViewMode: UiEditorViewMode;
  activeEditorContext: UiActiveEditorContext;
}

const MAX_EXPANDED_FOLDERS = 120;
const MAX_PENDING_DIFF_PATHS = 10;

let shellProjectionProvider: (() => WorkbenchShellViewProjection) | null = null;
let expandedFoldersProvider: (() => string[]) | null = null;

/** 由 Workbench 挂载时登记纯视图投影读取回调（卸载时传 null 清理）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-023
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=SnapshotProvider | out=ProviderDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function registerWorkbenchSnapshotProvider(
  provider: (() => WorkbenchShellViewProjection) | null,
): void {
  shellProjectionProvider = provider;
}

/** 由 FileTree 登记已展开目录读取回调（卸载时传 null 清理）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-024
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=FoldersProvider | out=FoldersProviderDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function registerExpandedFoldersProvider(
  provider: (() => string[]) | null,
): void {
  expandedFoldersProvider = provider;
}

function resolveTabFormat(relPath: string, editFormat?: EditFormat): UiTabFormat {
  switch (extensionOf(relPath)) {
    case "docx":
      return "docx";
    case "xlsx":
    case "xlsm":
    case "xlsb":
      return "xlsx";
    case "pptx":
      return "pptx";
    case "html":
    case "htm":
      return "html";
    case "md":
    case "markdown":
      return "markdown";
    case "txt":
      return "text";
    case "pdf":
      return "pdf";
    case "epub":
      return "epub";
    default:
      if (editFormat === "html" || editFormat === "html_file") return "html";
      if (editFormat === "markdown") return "markdown";
      if (editFormat === "text") return "text";
      return "other";
  }
}

function resolveEditorViewMode(
  activeTab: { kind: "doc" | "preview"; path: string } | null,
  format: UiTabFormat,
  activePath: string | null,
): UiEditorViewMode {
  if (!activeTab) return "empty";
  if (activeTab.kind === "preview") return "preview";
  if (format === "html") {
    const htmlSession = getHtmlUdeSession(activePath);
    return htmlSession?.splitSourceOpen ? "split" : "canvas";
  }
  if (format === "xlsx" || format === "pptx") return "canvas";
  if (format === "text") return "source";
  if (format === "docx" || format === "markdown") return "wysiwyg";
  return "wysiwyg";
}

function buildActiveEditorContext(
  activePath: string | null,
  activeFormat: UiTabFormat,
  tabs: UiSnapshotTabItem[],
  diffs: DiffView[],
): UiActiveEditorContext {
  const totalDirtyTabs = tabs.filter((t) => t.isDirty).length;
  const pending = diffs.filter((d) => d.state === "pending");
  const pendingPaths: string[] = [];
  for (const d of pending) {
    const p = d.relPath?.trim();
    if (!p || pendingPaths.includes(p)) continue;
    if (pendingPaths.length >= MAX_PENDING_DIFF_PATHS) break;
    pendingPaths.push(p);
  }
  const hasErrorNotice = diffs.some((d) => d.state === "error" || d.state === "conflict");

  const ctx: UiActiveEditorContext = {
    totalDirtyTabs,
    totalPendingDiffs: pending.length,
    pendingDiffPaths: pendingPaths,
    hasErrorNotice,
  };
  if (!activePath) return ctx;

  const session = edStore.getSnapshot().sessions[activePath];
  switch (activeFormat) {
    case "docx":
    case "markdown":
    case "text": {
      if (session) {
        ctx.docx = {
          editFormat: session.editFormat,
          contentFormat: session.contentFormat,
          tabState: session.tabState,
          isHeadless: Boolean(session.isHeadless),
        };
      }
      return ctx;
    }
    case "xlsx": {
      const xlsxSession = getXlsxV2Session(activePath);
      const nav = sheetNavStore.getSnapshot();
      const navMatches = nav && nav.path === activePath ? nav : null;
      const activeSheetId = navMatches?.activeSheetId;
      const activeSheetName =
        navMatches?.sheets.find((s) => s.id === activeSheetId)?.name ?? undefined;
      const readOnly = xlsxSession?.rustSnapshot?.readOnly;
      if (!activeSheetId && typeof readOnly !== "boolean") return ctx;
      ctx.xlsx = {
        ...(activeSheetId ? { activeSheetId } : {}),
        ...(activeSheetName ? { activeSheetName } : {}),
        ...(typeof readOnly === "boolean" ? { readOnly } : {}),
      };
      return ctx;
    }
    case "pptx": {
      const nav = pptxNavStore.getSnapshot();
      if (!nav || nav.path !== activePath) return ctx;
      ctx.pptx = {
        slideIndex: Math.max(0, nav.activeIndex),
        slideCount: nav.slides.length,
      };
      return ctx;
    }
    case "html": {
      const htmlSession = getHtmlUdeSession(activePath);
      if (!htmlSession) return ctx;
      const report = htmlSession.lastProbeReport;
      const probeStatus = !report
        ? "unavailable"
        : report.ok && report.errors.length === 0 && report.overflowSids.length === 0
          ? "clean"
          : "issues";
      ctx.html = {
        trustState: htmlSession.trustState,
        inspectMode: htmlSession.interactionMode,
        probeStatus,
      };
      return ctx;
    }
    default:
      return ctx;
  }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-005
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * term_ref: TERM-AG-024
 * boundary: in=UiSnapshotOptions(includeExpandedFolders) | out=UiSnapshotV2(pureViewProjectionOfWorkbenchTabsFormatsDirtyAndActiveEditorContext) | does_not=mutate_store_or_persist_business_state
 */
export function collectUiSnapshot(options?: {
  includeExpandedFolders?: boolean;
}): UiSnapshotV2 {
  const includeExpanded = options?.includeExpandedFolders !== false;
  const layout = layoutStore.getSnapshot();
  const tabsSnap = tabsStore.getSnapshot();
  const edSnap = edStore.getSnapshot();
  const diffs = deStore.getSnapshot().diffs;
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

  const pendingByPath = new Map<string, number>();
  for (const d of diffs) {
    if (d.state !== "pending") continue;
    const p = d.relPath?.trim();
    if (!p) continue;
    pendingByPath.set(p, (pendingByPath.get(p) ?? 0) + 1);
  }

  const tabs: UiSnapshotTabItem[] = tabsSnap.tabs.map((tab) => {
    const session = edSnap.sessions[tab.path];
    const dirtyByEditor = session ? isDirtyTabState(session.tabState) : false;
    const dirtyByExternalHost = isExternalSessionDirty(tab.path);
    return {
      id: tab.id,
      path: tab.path,
      kind: tab.kind,
      active: tab.id === tabsSnap.activeTabId,
      format: resolveTabFormat(tab.path, session?.editFormat),
      isDirty: dirtyByEditor || dirtyByExternalHost,
      pendingDiffCount: pendingByPath.get(tab.path) ?? 0,
    };
  });

  const activeFormat = activeDocPath
    ? resolveTabFormat(activeDocPath, edSnap.sessions[activeDocPath]?.editFormat)
    : "other";
  const resolvedViewMode = resolveEditorViewMode(activeTab, activeFormat, activeDocPath);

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
    tabs,
    activeTabId: tabsSnap.activeTabId,
    activeDocPath,
    viewPrefs: {
      zoom: prefs?.zoom ?? 100,
      showRuler: prefs?.showRuler ?? false,
      showGridlines: prefs?.showGridlines ?? false,
      showFormattingMarks: prefs?.showFormattingMarks ?? false,
      darkPage: prefs?.darkPage ?? false,
      viewMode: resolvedViewMode,
    },
    activeModal: shell.activeModal,
    editorViewMode: resolvedViewMode,
    activeEditorContext: buildActiveEditorContext(activeDocPath, activeFormat, tabs, diffs),
  };
}
