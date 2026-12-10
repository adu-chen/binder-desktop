import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { useWsStore, type DocRefView } from "../../store/wsStore";
import { registerUiCommandHandler } from "../../services/uiCommandRegistry";
import { registerExpandedFoldersProvider } from "../../services/uiSnapshot";
import { loadDocs, createDoc, createFolder, renameDoc, deleteDoc, deleteFolder, searchDocs, type SearchHitDto } from "../../services/wsService";
import { discardDocumentSession, discardDocumentSessionsUnder, openDocument } from "../../services/edService";
import { createBlankXlsx, listXlsxProposalCounts } from "../../services/xlsxService";
import { clearDocxV2Session } from "../../docxEngine/v2SessionStore";
import { isNativeDraftablePreview, nativeDraftPath, openNativeDraft } from "../../services/edDraft";
import { createBlankPptx } from "../../services/docServicePptx";
import {
  clearExternalSession,
  clearExternalSessionsUnder,
  findExternalAdapterForPath,
  getExternalSessionVersion,
  listExternalDirtyPaths,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import { edStore, isDirtyTabState, useEdStore } from "../../store/edStore";
import { useDeStore } from "../../store/deStore";
import { tabsStore, useTabsStore } from "../../store/tabsStore";
import { exportDoc } from "../../services/prvService";
import { FileTreeNode, type TreeNode, type FileNodeState } from "./FileTreeNode";
import { isPreviewOnlyFormat, opensInEditor } from "../../types/fileFormats";
import { BookExportDialog } from "./BookExportDialog";
import { ContextMenu } from "../shell/ContextMenu";
import { SurfaceContextMenu } from "../ui/ContextMenu";
import { registerCommands, type CommandContext, type CommandDef } from "../../services/commandRegistry";

/**
 * 文件树容器（A-SYS-C-T-02 §3 Side Panel WS · PI-FE-04）。
 * 从 ws.list_docs 投影的扁平 DocRef 列表建嵌套树；三态：loading / ready（含空态）/ error。
 * 目录在前、文件在后，同级按名排序。
 */

/**
 * 合并 deStore 待审 diff 与 BXlsx 内存提案计数：同一路径上的 sheet / xlsx_ops 提案按单源去重（取两者最大值），
 * 避免同一条 XLSX 提案在 deStore 与 xlsxProposalCounts 中被重复累加为 2（WP-1.5a）。
 */
/**
 * @GOV
 * codes:    UTIL-WS-WS-FS-001
 * type:     UTIL
 * chain:    WS-FS
 * rules:    []
 * boundary: in=FileTreeNodes | out=PendingFileCountMap | does_not=own_decision
 */
export function computePendingFileCounts(
  diffs: readonly { state: string; relPath?: string | null; hostKind?: string; patchKind?: string }[],
  xlsxProposalCounts: Readonly<Record<string, number>>,
): Record<string, number> {
  const deSheetCounts: Record<string, number> = {};
  const deOtherCounts: Record<string, number> = {};
  for (const d of diffs) {
    if (d.state !== "pending" || !d.relPath) continue;
    if (d.hostKind === "sheet" || d.patchKind === "xlsx_ops") {
      deSheetCounts[d.relPath] = (deSheetCounts[d.relPath] ?? 0) + 1;
    } else {
      deOtherCounts[d.relPath] = (deOtherCounts[d.relPath] ?? 0) + 1;
    }
  }
  const allPaths = new Set<string>([
    ...Object.keys(deSheetCounts),
    ...Object.keys(deOtherCounts),
    ...Object.keys(xlsxProposalCounts),
  ]);
  const counts: Record<string, number> = {};
  for (const relPath of allPaths) {
    const sheetCount = Math.max(deSheetCounts[relPath] ?? 0, xlsxProposalCounts[relPath] ?? 0);
    const total = (deOtherCounts[relPath] ?? 0) + sheetCount;
    if (total > 0) {
      counts[relPath] = total;
    }
  }
  return counts;
}

/**
 * 扁平 FsEntry 列表 → 嵌套目录树。导出供单测（纯函数）。
 * 目录条目（isDir，含空目录）的全部路径段均建为目录节点 → 空目录可见；文件条目末段建叶子。
 * 同路径目录去重（目录条目与文件父路径合并到同一节点）。
 */
/**
 * @GOV
 * codes:    UTIL-WS-WS-FS-002
 * type:     UTIL
 * chain:    WS-FS
 * rules:    []
 * boundary: in=FileTreeInput | out=FileTreeModel | does_not=own_decision
 */
export function buildTree(docs: DocRefView[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", kind: "dir", children: [] };
  const ensureDir = (cursor: TreeNode, part: string, path: string): TreeNode => {
    let dir = cursor.children!.find((c) => c.kind === "dir" && c.name === part);
    if (!dir) {
      dir = { name: part, path, kind: "dir", children: [] };
      cursor.children!.push(dir);
    }
    return dir;
  };

  for (const doc of docs) {
    const parts = doc.relPath.split("/").filter(Boolean);
    let cursor = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLeaf = i === parts.length - 1;
      const path = parts.slice(0, i + 1).join("/");
      // 文件条目的末段为叶子；其余段（及目录条目的所有段）均为目录。
      if (isLeaf && !doc.isDir) {
        if (!cursor.children!.some((c) => c.kind === "file" && c.name === part)) {
          cursor.children!.push({
            name: part,
            path,
            kind: "file",
            docType: doc.docType,
            isBDocx: doc.isBDocx,
            isEditableXlsx: doc.isEditableXlsx,
            isEditablePptx: doc.isEditablePptx,
          });
        }
      } else {
        cursor = ensureDir(cursor, part, path);
      }
    }
  }
  sortTree(root);
  return root.children!;
}

/**
 * WS-RESOURCE-WRITE-GUARD-01（F3）：列出 path 前缀（含自身）下存在未保存修改（dirty）的
 * 文档会话（同时覆盖 UI 打开标签与无头逻辑态 isHeadless）。删除/重命名前提示，配合后端硬阻断。
 */
function dirtyDocTabsUnder(pathPrefix: string): string[] {
  const dirtySet = new Set<string>();
  const sessions = edStore.getSnapshot().sessions;
  for (const tab of tabsStore.getSnapshot().tabs) {
    if (tab.kind !== "doc") continue;
    if (tab.path !== pathPrefix && !tab.path.startsWith(`${pathPrefix}/`)) continue;
    const session = sessions[tab.path];
    if (session && isDirtyTabState(session.tabState)) dirtySet.add(tab.path);
  }
  for (const [relPath, session] of Object.entries(sessions)) {
    if (relPath !== pathPrefix && !relPath.startsWith(`${pathPrefix}/`)) continue;
    if (isDirtyTabState(session.tabState)) dirtySet.add(relPath);
  }
  for (const relPath of listExternalDirtyPaths()) {
    if (relPath !== pathPrefix && !relPath.startsWith(`${pathPrefix}/`)) continue;
    dirtySet.add(relPath);
  }
  return [...dirtySet];
}

/** 工作区操作确认的视口锚点：靠近触发菜单/文件行，避免固定弹到侧栏顶部。 */
function confirmAnchor(x: number, y: number): { x: number; y: number } {
  const width = 300;
  const estimatedHeight = 150;
  return {
    x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(y, window.innerHeight - estimatedHeight - 8)),
  };
}

/** 同级排序：目录在前，再按名（mono 列表的稳定视觉）。 */
function sortTree(node: TreeNode) {
  if (!node.children) return;
  node.children.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const c of node.children) sortTree(c);
}

/** 「＋」新建下拉格式清单（WS-NEW-BUTTON-01）。固定格式命名时自动补扩展名；custom 保留任意扩展名能力。 */
const CREATE_FORMATS = [
  { key: "folder", label: "文件夹", ext: null },
  { key: "md", label: "Markdown (.md)", ext: "md" },
  { key: "txt", label: "纯文本 (.txt)", ext: "txt" },
  { key: "json", label: "JSON (.json)", ext: "json" },
  { key: "yaml", label: "YAML (.yaml)", ext: "yaml" },
  { key: "py", label: "Python (.py)", ext: "py" },
  { key: "html", label: "HTML (.html)", ext: "html" },
  { key: "docx", label: "Word 文档 (.docx)", ext: "docx" },
  { key: "pptx", label: "演示文稿 (.draft.pptx)", ext: "draft.pptx" },
  { key: "xlsx", label: "电子表格 (.xlsx)", ext: "xlsx" },
  { key: "csv", label: "CSV (.csv)", ext: "csv" },
  { key: "custom", label: "自定义格式…", ext: "custom" },
] as const;

type CreateFormatKey = (typeof CREATE_FORMATS)[number]["key"];

/** 文件树右键三面：空白区、目录节点、文件节点（MenuSurfaceId 子集，CTX-MENU-01 / WS-IC-04）。 */
type FileTreeExportFormat = "docx" | "html" | "md" | "txt";

interface FileTreeMenuAnchor {
  x: number;
  y: number;
}

type FileTreeMenuState =
  | { surface: "fileTree.empty"; x: number; y: number }
  | { surface: "fileTree.folder"; path: string; x: number; y: number; expanded: boolean }
  | { surface: "fileTree.file"; path: string; x: number; y: number; previewable: boolean };

/** 右键菜单动作桥：命令 run 只解析目标路径/锚点，具体业务动作仍由既有 FileTree 处理器执行（X-FORBID-007）。 */
interface FileTreeMenuActions {
  newFile: (dirPath: string) => void;
  newFolder: (dirPath: string) => void;
  refresh: () => void;
  rename: (path: string) => void;
  expandFolder: (path: string) => void;
  collapseFolder: (path: string) => void;
  openFile: (path: string, previewable: boolean) => void;
  editDraft: (path: string) => void;
  exportFile: (path: string, format: FileTreeExportFormat) => void;
  copyPath: (path: string) => void;
  discardDirty: (path: string) => void;
  deleteFile: (path: string, anchor: FileTreeMenuAnchor) => void;
  deleteFolder: (path: string, anchor: FileTreeMenuAnchor) => void;
}

function menuContextPath(ctx: CommandContext): string {
  return typeof ctx.fileTreePath === "string" ? ctx.fileTreePath : "";
}

function menuContextAnchor(ctx: CommandContext): FileTreeMenuAnchor {
  const raw = ctx.fileTreeAnchor as { x?: unknown; y?: unknown } | null | undefined;
  return {
    x: typeof raw?.x === "number" ? raw.x : 0,
    y: typeof raw?.y === "number" ? raw.y : 0,
  };
}

function menuContextExports(ctx: CommandContext): FileTreeExportFormat[] {
  const raw = ctx.fileTreeExportFormats;
  if (!Array.isArray(raw)) return [];
  return raw.filter((value): value is FileTreeExportFormat =>
    value === "docx" || value === "html" || value === "md" || value === "txt",
  );
}

/**
 * 文件树右键命令声明（CTX-MENU-01 / WS-IC-04）。
 * 菜单项由 CommandDef.contextMenus 汇聚，SurfaceContextMenu 统一渲染并派生 shortcut 文案；
 * 命令本身不持有业务状态，目标路径/展开态/脏态经 CommandContext 注入。
 */
function createFileTreeCommands(getActions: () => FileTreeMenuActions | null): CommandDef[] {
  const withActions =
    (run: (actions: FileTreeMenuActions, ctx: CommandContext) => void) =>
    (ctx: CommandContext): void => {
      const actions = getActions();
      if (actions) run(actions, ctx);
    };

  const exportCommands: CommandDef[] = (["docx", "html", "md", "txt"] as const).map((format, index) => ({
    id: `ws.file_tree.export_${format}`,
    label: `导出 ${format.toUpperCase()}`,
    category: "file",
    scope: "fileTree",
    when: (ctx) => menuContextExports(ctx).includes(format),
    contextMenus: [{ surface: "fileTree.file", group: "export", order: 30 + index, submenu: "导出" }],
    run: withActions((actions, ctx) => actions.exportFile(menuContextPath(ctx), format)),
  }));

  return [
    {
      id: "ws.file_tree.new_doc",
      label: "新建文件",
      category: "file",
      scope: "fileTree",
      contextMenus: [
        { surface: "fileTree.empty", group: "create", order: 10 },
        { surface: "fileTree.folder", group: "create", order: 10 },
      ],
      run: withActions((actions, ctx) => actions.newFile(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.new_folder",
      label: "新建文件夹",
      category: "file",
      scope: "fileTree",
      contextMenus: [
        { surface: "fileTree.empty", group: "create", order: 20 },
        { surface: "fileTree.folder", group: "create", order: 20 },
      ],
      run: withActions((actions, ctx) => actions.newFolder(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.refresh",
      label: "刷新文件树",
      category: "view",
      scope: "fileTree",
      contextMenus: [{ surface: "fileTree.empty", group: "view", order: 30 }],
      run: withActions((actions) => actions.refresh()),
    },
    {
      id: "ws.file_tree.rename",
      label: "重命名",
      category: "file",
      scope: "fileTree",
      contextMenus: [
        { surface: "fileTree.folder", group: "edit", order: 20 },
        { surface: "fileTree.file", group: "edit", order: 20 },
      ],
      run: withActions((actions, ctx) => actions.rename(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.expand",
      label: "展开",
      category: "view",
      scope: "fileTree",
      when: (ctx) => ctx.fileTreeExpanded === false,
      contextMenus: [{ surface: "fileTree.folder", group: "view", order: 10 }],
      run: withActions((actions, ctx) => actions.expandFolder(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.collapse",
      label: "折叠",
      category: "view",
      scope: "fileTree",
      when: (ctx) => ctx.fileTreeExpanded === true,
      contextMenus: [{ surface: "fileTree.folder", group: "view", order: 20 }],
      run: withActions((actions, ctx) => actions.collapseFolder(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.open",
      label: "打开",
      category: "file",
      scope: "fileTree",
      contextMenus: [{ surface: "fileTree.file", group: "open", order: 10 }],
      run: withActions((actions, ctx) =>
        actions.openFile(menuContextPath(ctx), ctx.fileTreePreviewable === true),
      ),
    },
    {
      id: "ws.file_tree.edit_draft_create",
      label: "创建编辑草稿",
      category: "file",
      scope: "fileTree",
      when: (ctx) => ctx.fileTreeDraftable === true && ctx.fileTreeHasDraft === false,
      contextMenus: [{ surface: "fileTree.file", group: "open", order: 20 }],
      run: withActions((actions, ctx) => actions.editDraft(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.edit_draft_open",
      label: "打开编辑草稿",
      category: "file",
      scope: "fileTree",
      when: (ctx) => ctx.fileTreeDraftable === true && ctx.fileTreeHasDraft === true,
      contextMenus: [{ surface: "fileTree.file", group: "open", order: 20 }],
      run: withActions((actions, ctx) => actions.editDraft(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.copy_path",
      label: "复制路径",
      category: "edit",
      scope: "fileTree",
      contextMenus: [{ surface: "fileTree.file", group: "edit", order: 21 }],
      run: withActions((actions, ctx) => actions.copyPath(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.discard_dirty",
      label: "放弃未保存修改",
      category: "file",
      scope: "fileTree",
      danger: true,
      when: (ctx) => ctx.fileTreeDirty === true,
      contextMenus: [{ surface: "fileTree.file", group: "danger", order: 80 }],
      run: withActions((actions, ctx) => actions.discardDirty(menuContextPath(ctx))),
    },
    {
      id: "ws.file_tree.delete_file",
      label: "删除",
      category: "file",
      scope: "fileTree",
      danger: true,
      contextMenus: [{ surface: "fileTree.file", group: "danger", order: 90 }],
      run: withActions((actions, ctx) =>
        actions.deleteFile(menuContextPath(ctx), menuContextAnchor(ctx)),
      ),
    },
    {
      id: "ws.file_tree.delete_folder",
      label: "删除",
      category: "file",
      scope: "fileTree",
      danger: true,
      contextMenus: [{ surface: "fileTree.folder", group: "danger", order: 90 }],
      run: withActions((actions, ctx) =>
        actions.deleteFolder(menuContextPath(ctx), menuContextAnchor(ctx)),
      ),
    },
    ...exportCommands,
  ];
}

/** 文件树底部计数用：可直接进入编辑器链的文件类型；原生 docx/doc 仅预览，不计入（BR-SYS-DATA-012 表项判定）。 */
function isDirectlyEditableDoc(doc: DocRefView): boolean {
  if (doc.isDir) return false;
  if (doc.isBDocx) return true;
  const lower = doc.relPath.toLowerCase();
  if (doc.docType === "docx") return lower.endsWith(".draft.docx");
  if (doc.docType === "pptx") return Boolean(doc.isEditablePptx) || lower.endsWith(".draft.pptx");
  if (doc.docType === "xlsx") return Boolean(doc.isEditableXlsx) || lower.endsWith(".draft.xlsx");
  return opensInEditor(doc.relPath);
}

/**
 * @GOV
 * codes:    BR-WS-DATA-001-RB-WS-WS-FS-029
 * type:     RB
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=FileTreeProps | out=FileTreeSurface | does_not=own_db_truth
 */
export function FileTree({
  headerTabs,
  onSelectPath,
}: {
  headerTabs?: ReactNode;
  /** 文件树中选中文件或文件夹时回调（relPath 相对工作区根目录；无选中时传 null）。 */
  onSelectPath?: (selected: { relPath: string; isDir: boolean } | null) => void;
} = {}) {
  const { docs, status, error } = useWsStore();
  const { sessions } = useEdStore();
  const { tabs, activeTabId } = useTabsStore();
  const externalSessionVersion = useSyncExternalStore(
    subscribeExternalSessions,
    getExternalSessionVersion,
  );
  // 文件树选中态只投影活动标签（单一来源）：全部标签关闭后 activeTabPath 为 null，树内不应保留旧选中。
  // 不再维护本地 last-open 路径，避免关闭全部文档后旧文件行仍显示 ftn-open。
  const activeTabPath = tabs.find((tab) => tab.id === activeTabId)?.path ?? null;
  const activeTabPathRef = useRef<string | null>(activeTabPath);
  activeTabPathRef.current = activeTabPath;
  /** 文件树内直接打开的文件：本次活动标签变化不触发纵向滚动，避免点击后视口跳动。 */
  const treeOpenedPathRef = useRef<string | null>(null);
  /** Agent/外部 reveal 期间暂不回落 reveal 当前活动标签，防止清空 reveal 后二次滚动。 */
  const suppressActiveRevealRef = useRef<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [agentRevealPath, setAgentRevealPath] = useState<string | null>(null);
  const [agentRevealNonce, setAgentRevealNonce] = useState(0);
  const { diffs } = useDeStore();
  const tree = useMemo(() => buildTree(docs), [docs]);
  const allFolderPaths = useMemo(() => {
    const folders = new Set<string>();
    for (const doc of docs) {
      if (doc.isDir) {
        folders.add(doc.relPath);
        continue;
      }
      const parts = doc.relPath.split("/").filter(Boolean);
      for (let i = 1; i < parts.length; i += 1) {
        folders.add(parts.slice(0, i).join("/"));
      }
    }
    return [...folders].sort();
  }, [docs]);
  const handleToggleFolder = useCallback((path: string, nextExpanded: boolean) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (nextExpanded) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);
  const markTreeOpened = useCallback((path: string) => {
    treeOpenedPathRef.current = path;
    // 当前活动标签（若有）不因这次点击产生 reveal；活动标签离开后自动解除。
    suppressActiveRevealRef.current = activeTabPathRef.current;
    setAgentRevealPath(null);
  }, []);
  const handleRevealHandled = useCallback((path: string) => {
    setAgentRevealPath((current) => (current === path ? null : current));
  }, []);
  const expandedFoldersRef = useRef<string[]>([]);
  expandedFoldersRef.current = allFolderPaths.filter((p) => !collapsedFolders.has(p));

  useEffect(() => {
    registerExpandedFoldersProvider(() => expandedFoldersRef.current);
    registerUiCommandHandler("ui.fileTree.expandFolder", (params) => {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      if (!path) throw new Error("ui.fileTree.expandFolder 缺少 path 参数");
      handleToggleFolder(path, true);
      return { path, expanded: true };
    });
    registerUiCommandHandler("ui.fileTree.collapseFolder", (params) => {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      if (!path) throw new Error("ui.fileTree.collapseFolder 缺少 path 参数");
      handleToggleFolder(path, false);
      return { path, expanded: false };
    });
    registerUiCommandHandler("ui.fileTree.revealFile", (params) => {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      if (!path) throw new Error("ui.fileTree.revealFile 缺少 path 参数");
      const parts = path.split("/").filter(Boolean);
      setCollapsedFolders((prev) => {
        const next = new Set(prev);
        for (let i = 1; i < parts.length; i += 1) {
          next.delete(parts.slice(0, i).join("/"));
        }
        return next;
      });
      // Agent/外部 reveal 优先于活动标签 reveal；清空后不立刻回落到当前活动标签。
      suppressActiveRevealRef.current = activeTabPathRef.current;
      setAgentRevealNonce((n) => n + 1);
      setAgentRevealPath(path);
      return { path, revealed: true };
    });
    return () => {
      registerExpandedFoldersProvider(null);
      registerUiCommandHandler("ui.fileTree.expandFolder", null);
      registerUiCommandHandler("ui.fileTree.collapseFolder", null);
      registerUiCommandHandler("ui.fileTree.revealFile", null);
    };
  }, [handleToggleFolder]);
  const draftPaths = useMemo(
    () => new Set(docs.filter((d) => !d.isDir && /\.draft\.docx$/i.test(d.relPath)).map((d) => d.relPath)),
    [docs],
  );

  const counts = useMemo(() => {
    let editable = 0;
    let files = 0;
    const folders = new Set<string>();
    for (const doc of docs) {
      if (doc.isDir) {
        folders.add(doc.relPath);
        continue;
      }
      files += 1;
      if (isDirectlyEditableDoc(doc)) editable += 1;
      const parts = doc.relPath.split("/").filter(Boolean);
      for (let i = 1; i < parts.length; i += 1) {
        folders.add(parts.slice(0, i).join("/"));
      }
    }
    const dirty =
      Object.values(sessions).filter((session) => isDirtyTabState(session.tabState)).length +
      listExternalDirtyPaths().length;
    return { dirty, editable, files, folders: folders.size };
  }, [docs, sessions, externalSessionVersion]);

  // `.xlsx` AI 提案独立于文档级 DE 队列：按路径轮询/事件刷新计数，切走标签也能发现。
  const [xlsxProposalCounts, setXlsxProposalCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void listXlsxProposalCounts()
        .then((counts) => {
          if (alive) setXlsxProposalCounts(counts);
        })
        .catch(() => {
          if (alive) setXlsxProposalCounts({});
        });
    };
    refresh();
    const onChanged = () => refresh();
    window.addEventListener("binder:xlsx-proposals-changed", onChanged);
    let unlistenTauri: (() => void) | null = null;
    let disposed = false;
    void listen("binder:xlsx-proposals-changed", onChanged)
      .then((fn) => {
        if (disposed) fn();
        else unlistenTauri = fn;
      })
      .catch(() => {
        // 非 Tauri 测试环境静默跳过
      });
    return () => {
      alive = false;
      disposed = true;
      window.removeEventListener("binder:xlsx-proposals-changed", onChanged);
      unlistenTauri?.();
    };
  }, []);

  // 投影每个文档会话（含无头逻辑态、外部宿主）与纯后台 pending diff 的真实态到对应节点（优先级 pending > dirty；X-FORBID-007）。
  const { stateOverride, pendingCount } = useMemo(() => {
    const override: Record<string, FileNodeState> = {};
    const counts = computePendingFileCounts(diffs, xlsxProposalCounts);
    for (const relPath of Object.keys(counts)) {
      override[relPath] = "pending_diff";
    }
    for (const [path, sess] of Object.entries(sessions)) {
      if (override[path] === "pending_diff") continue;
      if (isDirtyTabState(sess.tabState)) override[path] = "dirty_open";
    }
    for (const extPath of listExternalDirtyPaths()) {
      if (override[extPath] === "pending_diff") continue;
      override[extPath] = "dirty_open";
    }
    return { stateOverride: override, pendingCount: counts };
  }, [sessions, diffs, externalSessionVersion, xlsxProposalCounts]);

  // 全文搜索（ws.search，防抖）：搜索框默认隐藏，点击顶部搜索按钮展开。
  const [searchOpen, setSearchOpen] = useState(false);
  const [bookExportOpen, setBookExportOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchHitDto[]>([]);
  const [searching, setSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // 文件树直接点击打开的文件只更新选中态，不触发 reveal；
  // Agent/外部活动标签变化仍可 reveal，但 Agent reveal 期间抑制当前活动标签的回落定位。
  const activeRevealPath =
    activeTabPath &&
    activeTabPath !== treeOpenedPathRef.current &&
    activeTabPath !== suppressActiveRevealRef.current
      ? activeTabPath
      : null;
  // 搜索结果显示结果列表时豁免 reveal；退出搜索后自动恢复活动标签的定位。
  const revealPath = agentRevealPath ?? (query.trim() ? null : activeRevealPath);

  // 文件树点击产生的活动标签变化一旦离开该路径，就恢复正常 reveal 能力。
  useEffect(() => {
    if (treeOpenedPathRef.current && activeTabPath !== treeOpenedPathRef.current) {
      treeOpenedPathRef.current = null;
    }
    if (suppressActiveRevealRef.current && activeTabPath !== suppressActiveRevealRef.current) {
      suppressActiveRevealRef.current = null;
    }
  }, [activeTabPath]);

  // Agent reveal 是一次性定位：等首帧滚动完成后清空，避免永久覆盖活动标签 reveal。
  useEffect(() => {
    if (!agentRevealPath) return;
    const timer = window.setTimeout(() => setAgentRevealPath(null), 600);
    return () => window.clearTimeout(timer);
  }, [agentRevealPath]);

  useEffect(() => {
    if (!searchOpen) return;
    searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      return;
    }
    setSearching(true);
    const id = window.setTimeout(async () => {
      try {
        setResults(await searchDocs(q));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => window.clearTimeout(id);
  }, [query]);

  // 右键菜单（空白区：新建/刷新；目录：新建/重命名/展开折叠/删除；文件：打开/重命名/导出/删除等）+ 内联输入 + 非阻塞确认/提示条。
  const [menu, setMenu] = useState<FileTreeMenuState | null>(null);
  const [input, setInput] = useState<{ mode: "create" | "rename"; path?: string; format?: CreateFormatKey } | null>(null);
  const [value, setValue] = useState("");
  const [notice, setNotice] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
    /** 文件树操作的浮动确认锚点（视口坐标）；缺省时回退到侧栏顶部内联条。 */
    anchor?: { x: number; y: number };
  } | null>(null);

  // 「＋」新建：当前激活区域（WS-NEW-BUTTON-01）。"" = 根目录；目录行点击即激活；头部可回根目录。
  const [activeDir, setActiveDir] = useState("");
  // 「＋」格式下拉锚点（复用 ContextMenu）。
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null);
  // 内联命名输入：菜单选择后由 ContextMenu 归还焦点，不能用 onBlur 关闭（会被焦点归还立即触发）；
  // 改为捕获阶段 pointerdown 判定点击是否落在输入行内。
  const inputRowRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!input) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && inputRowRef.current?.contains(target)) return;
      setMenu(null);
      setInput(null);
      setValue("");
      setNewMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [input]);

  // 点击文件：开/激活文档标签 + 经 ws.read_doc 载入编辑器（X-SEQ-002）。
  // 已有会话（文档已打开）→ 仅切活动标签（openDoc 内 setActivePath），不重新读盘，保留未保存编辑。
  const reportDocumentOpenFailure = (source: "file_tree" | "search_result", path: string, error: unknown) => {
    const ipcError = error as { code?: string; message?: string };
    console.error("[ws-file-tree]", {
      event: "document_open_failed",
      source,
      rel_path: path,
      error_code: ipcError?.code ?? "UNKNOWN",
      error_message: ipcError?.message ?? String(error),
      error,
    });
  };

  const handleOpenFile = (path: string) => {
    markTreeOpened(path);
    onSelectPath?.({ relPath: path, isDir: false });
    if (findExternalAdapterForPath(path)) {
      tabsStore.openDoc(path);
      return;
    }
    const already = edStore.getSnapshot().sessions[path];
    tabsStore.openDoc(path);
    // 无会话或仅为无头逻辑态（isHeadless）时，必须调用 openDocument 完成首次加载或无缝升级为 UI Tab
    if (!already || already.isHeadless) {
      void openDocument(path).catch((error: unknown) => {
        reportDocumentOpenFailure("file_tree", path, error);
        if ((error as { code?: string })?.code === "WS_NOT_UTF8") {
          // 编码策略：只支持 UTF-8 编辑，绝不静默转码回写；明确告知用户转换路径。
          setNotice({
            kind: "error",
            text: `「${path}」不是 UTF-8 文本，Binder 不会自动转码写入；请先用其他编辑器另存为 UTF-8 后再打开。`,
          });
        }
        // 打开失败且本次新建标签（already=false）→ 关闭僵尸标签，避免空标签被持久化，
        // 下次启动 hydrateEditorState 因无 session 快照跳过并告警（workspaceService.ts）。
        if (!already) {
          const tab = tabsStore.getSnapshot().tabs.find((t) => t.kind === "doc" && t.path === path);
          if (tab) tabsStore.close(tab.id, { force: true });
        }
      });
    }
  };
  // 点击预览类型文件：开/激活预览标签（office/媒体/图片，多标签共存）。
  const handlePreviewFile = (path: string) => {
    markTreeOpened(path);
    tabsStore.openPreview(path);
  };

  // 原生 docx / pptx / xlsx 右键「创建/打开编辑草稿」：即时创建或复用既有草稿并直接进入对应编辑器宿主。
  // 调用 doc.create_draft(overwrite=false)：若同目录草稿已存在则不静默覆盖，原件永不被改写。
  const handleEditDraft = (path: string) => {
    setNotice(null);
    markTreeOpened(nativeDraftPath(path));
    void (async () => {
      try {
        await openNativeDraft(path);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setNotice({ kind: "error", text: `创建草稿失败：${err?.message ?? String(e)}` });
      }
    })();
  };

  const closeOverlays = () => {
    setMenu(null);
    setInput(null);
    setValue("");
    setNewMenu(null);
  };

  // 新建：内联输入文件名 → 按格式新建（WS-NEW-BUTTON-01：文件夹走 create_folder 不打开；固定格式自动补
  // 扩展名；文档创建后按类型分流——可编辑进编辑器、预览类进预览标签）。dirPath 为目录右键「在此新建文件」
  // 的目录前缀（CTX-MENU-01）或「＋」下拉的激活区域；根目录新建为空串。
  const submitCreate = async (name: string, dirPath = "", format?: CreateFormatKey) => {
    let fileName = name.trim();
    if (!fileName) return;
    // 命名输入预填了激活目录前缀；用户若保留前缀输入则先剥离，避免双重前缀（WS-NEW-BUTTON-01）。
    if (dirPath && fileName.startsWith(`${dirPath}/`)) {
      fileName = fileName.slice(dirPath.length + 1);
    }
    const fmt = CREATE_FORMATS.find((f) => f.key === format);
    // 固定格式：名称无扩展名时自动补（custom 不补，保留任意扩展名能力）。
    if (fmt?.ext && fmt.ext !== "custom" && !/\.[a-z0-9]+$/i.test(fileName)) {
      fileName = `${fileName}.${fmt.ext}`;
    }
    const rel = (dirPath ? `${dirPath}/${fileName}` : fileName).trim();
    if (!rel) return;
    setNotice(null);
    try {
      if (format === "folder") {
        await createFolder(rel);
        await loadDocs();
        closeOverlays();
        return;
      }
      if (format === "pptx" || rel.toLowerCase().endsWith(".draft.pptx")) {
        const pptxRel = rel.toLowerCase().endsWith(".draft.pptx")
          ? rel
          : `${rel.replace(/\.pptx$/i, "")}.draft.pptx`;
        await createBlankPptx(pptxRel);
        await loadDocs();
        closeOverlays();
        tabsStore.openDoc(pptxRel);
        return;
      }
      if (format === "xlsx" || rel.toLowerCase().endsWith(".xlsx")) {
        const res = await createBlankXlsx(rel);
        await loadDocs();
        tabsStore.openDoc(res.relPath);
        closeOverlays();
        return;
      }
      const created = await createDoc(rel);
      await loadDocs();
      // 打开分流：仅「＋」下拉新建按类型分流（预览类进预览）；目录右键（无 format）保持原编辑路径。
      if (format && isPreviewOnlyFormat(created)) tabsStore.openPreview(created);
      else {
        tabsStore.openDoc(created);
        await openDocument(created);
      }
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setNotice({ kind: "error", text: `新建失败：${err?.message ?? String(e)}` });
    }
    closeOverlays();
  };

  // 重命名：ws.rename_doc → 刷新；若重命名的是当前打开文档则重开新路径。
  // WS-RESOURCE-WRITE-GUARD-01（F3）：源路径存在 dirty 会话时走内联确认；后端另有硬阻断。
  const executeRename = async (from: string, to: string, discardDirty = false) => {
    setNotice(null);
    try {
      const wasActive = edStore.getSnapshot().openPath === from;
      const oldTabs = tabsStore.getSnapshot().tabs.filter((t) => t.path === from);
      const hadDocTab = oldTabs.some((t) => t.kind === "doc");
      if (discardDirty) {
        await discardDocumentSession(from);
      }
      const renamed = await renameDoc(from, to);
      for (const t of oldTabs) tabsStore.close(t.id, { force: true });
      edStore.discardSession(from);
      clearDocxV2Session(from);
      clearExternalSession(from);
      await loadDocs();
      if (wasActive || hadDocTab) {
        tabsStore.openDoc(renamed);
        if (!findExternalAdapterForPath(renamed)) {
          await openDocument(renamed);
        }
      }
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setNotice({ kind: "error", text: `重命名失败：${err?.message ?? String(e)}` });
    }
  };

  const submitRename = async (from: string, name: string) => {
    const to = name.trim();
    if (!to || to === from) return closeOverlays();
    const dirtyPaths = dirtyDocTabsUnder(from);
    closeOverlays();
    if (dirtyPaths.length) {
      setPendingConfirm({
        message: `「${from}」有未保存修改的会话：${dirtyPaths.join("、")}。重命名将丢失这些未保存修改，仍继续？`,
        confirmLabel: "放弃修改并重命名",
        onConfirm: () => executeRename(from, to, true),
      });
      return;
    }
    await executeRename(from, to, false);
  };

  // 导出：prv.export → 刷新文件树 + 内联状态告知落点。
  const doExport = async (path: string, format: FileTreeExportFormat) => {
    setMenu(null);
    setNotice(null);
    try {
      const dest = await exportDoc(path, format);
      await loadDocs();
      setNotice({ kind: "info", text: `已导出：${dest}` });
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setNotice({ kind: "error", text: `导出失败：${err?.message ?? String(e)}` });
    }
  };

  // 按源类型给出可导出目标格式（DOCX/HTML/Markdown/TXT 互转；PDF 走工具栏系统打印）。
  const exportTargets = (path: string): FileTreeExportFormat[] => {
    const raw = path.split(".").pop()?.toLowerCase() ?? "";
    const source = raw === "markdown" ? "md" : raw === "htm" ? "html" : raw;
    if (!["docx", "html", "md", "txt"].includes(source)) return [];
    return (["docx", "html", "md", "txt"] as const).filter((format) => format !== source);
  };

  // 删除：内联确认 → ws.delete_doc → 同步关闭该文件的文档/预览标签（含脏会话 force）→ 刷新。
  // WS-RESOURCE-WRITE-GUARD-01（F3）：删除前提示 dirty 会话（未保存修改将丢失）；删除已记录
  // 可恢复快照（后端写 WorkspaceTimeline），不再表述为"不可撤销"；后端另有 WS_DELETE_DIRTY_TARGET 硬阻断。
  const executeDeleteDoc = async (path: string, discardDirty = false) => {
    setNotice(null);
    try {
      if (discardDirty) {
        await discardDocumentSession(path);
      }
      await deleteDoc(path);
      // 文件已删除：标签栏必须与文件树同步，关闭该路径的文档/预览标签；
      // force 表示删除确认已覆盖“丢失未保存修改”的提示，不再二次弹确认。
      for (const t of tabsStore.getSnapshot().tabs) {
        if (t.path === path) tabsStore.close(t.id, { force: true });
      }
      // 仅销毁被删单文件会话与 OOXML 缓存，严禁调用全局 edStore.reset() 误清空其他打开文档的未保存编辑
      edStore.discardSession(path);
      clearDocxV2Session(path);
      clearExternalSession(path);
      await loadDocs();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setNotice({ kind: "error", text: `删除失败：${err?.message ?? String(e)}` });
    }
  };

  const doDelete = (path: string, anchorPoint?: FileTreeMenuAnchor) => {
    const anchor = anchorPoint ? confirmAnchor(anchorPoint.x, anchorPoint.y) : undefined;
    setMenu(null);
    const dirtyPaths = dirtyDocTabsUnder(path);
    const hasDirty = dirtyPaths.length > 0;
    const message = hasDirty
      ? `删除「${path}」？有未保存修改的会话：${dirtyPaths.join("、")}，删除将丢失这些修改（文件快照会保留在时间轴）。`
      : `删除「${path}」？此操作会记录到工作区时间轴，可从时间轴恢复。`;
    setPendingConfirm({
      message,
      confirmLabel: hasDirty ? "放弃修改并删除" : "确认删除",
      onConfirm: () => executeDeleteDoc(path, hasDirty),
      anchor,
    });
  };

  // 删除目录（WS-DIR-DELETE-01，两级）：空目录且无脏会话时直接删（mode=empty，无需确认）；非空或有脏会话走内联确认。
  // 空判断基于 docs 投影（无 dir/ 前缀条目）；删除后精确关闭被删目录下的标签与编辑器会话（不误伤其他目录未保存编辑）。
  const executeDeleteFolder = async (path: string, isEmpty: boolean, discardDirty = false) => {
    setNotice(null);
    try {
      if (discardDirty) {
        await discardDocumentSessionsUnder(path);
      }
      await deleteFolder(path, isEmpty ? "empty" : "recursive");
      const prefix = `${path}/`;
      for (const t of tabsStore.getSnapshot().tabs) {
        if (t.path.startsWith(prefix)) tabsStore.close(t.id, { force: true });
      }
      for (const relPath of Object.keys(edStore.getSnapshot().sessions)) {
        if (relPath === path || relPath.startsWith(prefix)) clearDocxV2Session(relPath);
      }
      clearExternalSessionsUnder(path);
      edStore.closeDocsUnder(path);
      await loadDocs();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setNotice({ kind: "error", text: `删除失败：${err?.message ?? String(e)}` });
    }
  };

  const doDeleteFolder = async (path: string, anchorPoint?: FileTreeMenuAnchor) => {
    const anchor = anchorPoint ? confirmAnchor(anchorPoint.x, anchorPoint.y) : undefined;
    setMenu(null);
    const isEmpty = !docs.some((d) => d.relPath.startsWith(`${path}/`));
    const dirtyPaths = dirtyDocTabsUnder(path);
    const hasDirty = dirtyPaths.length > 0;
    if (isEmpty && !hasDirty) {
      await executeDeleteFolder(path, true, false);
      return;
    }
    const message = hasDirty
      ? `将删除文件夹「${path}」及其中所有内容？有未保存修改的会话：${dirtyPaths.join("、")}，删除将丢失这些修改（快照保留在时间轴）。`
      : `将删除文件夹「${path}」及其中所有内容？此操作会记录到工作区时间轴，可从时间轴恢复。`;
    setPendingConfirm({
      message,
      confirmLabel: hasDirty ? "放弃修改并删除" : "确认删除",
      onConfirm: () => executeDeleteFolder(path, isEmpty, hasDirty),
      anchor,
    });
  };

  // 复制路径（CTX-MENU-01）：写剪贴板在用户手势内可用；失败静默（便利功能不阻断）。
  const copyPath = async (path: string) => {
    setMenu(null);
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      // 静默：写剪贴板失败不打扰用户（可改用 ⌘C 复制标签/路径）。
    }
  };

  // 右键菜单动作桥：命令声明在模块级 createFileTreeCommands，处理器始终取最新投影（X-FORBID-007）。
  const menuActionsRef = useRef<FileTreeMenuActions | null>(null);
  menuActionsRef.current = {
    newFile: (dirPath) => {
      setMenu(null);
      setNewMenu(null);
      setInput({ mode: "create", path: dirPath || undefined });
      setValue(dirPath ? `${dirPath}/` : "");
    },
    newFolder: (dirPath) => {
      setMenu(null);
      setNewMenu(null);
      setInput({ mode: "create", path: dirPath || undefined, format: "folder" });
      setValue(dirPath ? `${dirPath}/` : "");
    },
    refresh: () => {
      void loadDocs();
    },
    rename: (path) => {
      setMenu(null);
      setInput({ mode: "rename", path });
      setValue(path);
    },
    expandFolder: (path) => handleToggleFolder(path, true),
    collapseFolder: (path) => handleToggleFolder(path, false),
    openFile: (path, previewable) => (previewable ? handlePreviewFile(path) : handleOpenFile(path)),
    editDraft: handleEditDraft,
    exportFile: (path, format) => void doExport(path, format),
    copyPath: (path) => void copyPath(path),
    discardDirty: (path) => {
      setMenu(null);
      void discardDocumentSession(path).then(() => {
        setNotice({ kind: "info", text: `已放弃未保存修改：${path}` });
      });
    },
    deleteFile: (path, anchor) => void doDelete(path, anchor),
    deleteFolder: (path, anchor) => void doDeleteFolder(path, anchor),
  };

  useEffect(() => {
    return registerCommands(createFileTreeCommands(() => menuActionsRef.current));
  }, []);

  // 仅 idle 时自动加载（启动恢复预置 / 切换重置会置 idle）；避免覆盖已预置结果。
  useEffect(() => {
    if (status === "idle") void loadDocs();
  }, [status]);

  const header = (
    <div className="filetree-hd">
      {/* 工作区/大纲视图页签由 Workbench 注入；独立使用时回落为静态标题。 */}
      {headerTabs ?? <span className="label">工作区</span>}
      <span className="filetree-hd-actions">
        <button
          className="ghost ftn-refresh"
          aria-label="导出电子书（EPUB）"
          title="导出电子书（EPUB）"
          onClick={() => setBookExportOpen(true)}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
          </svg>
        </button>
        <button
          className={"ghost ftn-refresh ftn-search-toggle" + (searchOpen ? " active" : "")}
          aria-label={searchOpen ? "关闭搜索" : "搜索文件"}
          aria-expanded={searchOpen}
          onClick={() => {
            setSearchOpen((open) => {
              if (!open) return true;
              setQuery("");
              return false;
            });
          }}
          title={searchOpen ? "关闭搜索" : "搜索文件"}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m16.2 16.2 4.2 4.2" />
          </svg>
        </button>
        <button
          className="ghost ftn-refresh"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setNewMenu({ x: rect.left, y: rect.bottom + 4 });
          }}
          title="新建文件"
        >
          ＋
        </button>
        <button className="ghost ftn-refresh" onClick={() => void loadDocs()} title="刷新文件树">
          ↻
        </button>
      </span>
    </div>
  );

  // 「＋」新建格式下拉（WS-NEW-BUTTON-01）：复用统一 ContextMenu；选格式后进入命名输入，落点在激活区域。
  const newMenuEl = newMenu && (
    <ContextMenu
      items={CREATE_FORMATS.map((f) => ({
        type: "item",
        id: f.key,
        label: f.label,
        onSelect: () => {
          setInput({ mode: "create", path: activeDir || undefined, format: f.key });
          setValue(activeDir ? `${activeDir}/` : "");
        },
      }))}
      x={newMenu.x}
      y={newMenu.y}
      onClose={() => setNewMenu(null)}
    />
  );

  // 新建/重命名内联输入行。
  const createPlaceholder = (() => {
    if (!input?.format) return "新文件相对路径，如 notes/a.md";
    if (input.format === "folder") return "文件夹名";
    if (input.format === "custom") return "文件名.扩展名（如 data.json）";
    const ext = CREATE_FORMATS.find((f) => f.key === input.format)?.ext;
    return `文件名（自动追加 .${ext}）`;
  })();

  const inputRow = input && (
    <form
      ref={inputRowRef}
      className="ftn-input-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (input.mode === "create") void submitCreate(value, input.path ?? "", input.format);
        else if (input.path) void submitRename(input.path, value);
      }}
    >
      <input
        autoFocus
        className="ftn-input"
        placeholder={input.mode === "create" ? createPlaceholder : "新路径"}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && closeOverlays()}
      />
    </form>
  );

  // 右键菜单（CTX-MENU-01 / WS-IC-04）：三面均由 CommandRegistry 声明，SurfaceContextMenu 统一渲染。
  const contextMenu = menu && (
    <SurfaceContextMenu
      surface={menu.surface}
      context={{
        fileTreePath: menu.surface === "fileTree.empty" ? "" : menu.path,
        fileTreeAnchor: { x: menu.x, y: menu.y },
        fileTreeExpanded: menu.surface === "fileTree.folder" ? menu.expanded : undefined,
        fileTreePreviewable: menu.surface === "fileTree.file" ? menu.previewable : undefined,
        fileTreeDraftable: menu.surface === "fileTree.file" && isNativeDraftablePreview(menu.path),
        fileTreeHasDraft:
          menu.surface === "fileTree.file" && draftPaths.has(nativeDraftPath(menu.path)),
        fileTreeDirty: menu.surface === "fileTree.file" && dirtyDocTabsUnder(menu.path).length > 0,
        fileTreeExportFormats: menu.surface === "fileTree.file" ? exportTargets(menu.path) : [],
      }}
      x={menu.x}
      y={menu.y}
      onClose={() => setMenu(null)}
    />
  );

  // 空白区右键（P0-7）：节点/搜索结果/输入控件自行接管时不重复开空面菜单。
  const handleBodyContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(".ftn-row, .ftn-result, input, textarea, [contenteditable='true']")) return;
    event.preventDefault();
    setMenu({ surface: "fileTree.empty", x: event.clientX, y: event.clientY });
  };

  const searchBox = searchOpen ? (
    <div className="ftn-search">
      <input
        ref={searchInputRef}
        className="ftn-search-input"
        placeholder="全文搜索…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query && (
        <button className="ftn-search-clear" onClick={() => setQuery("")} title="清空">×</button>
      )}
    </div>
  ) : null;

  // 有查询 → 搜索结果列表替代文件树。
  const searchResults = (
    <div className="ftn-results">
      {searching && <p className="muted ftn-hint">搜索中…</p>}
      {!searching && results.length === 0 && <p className="muted ftn-hint">无匹配</p>}
      {results.map((h, i) => (
        <button
          key={`${h.rel_path}:${h.line}:${i}`}
          className="ftn-result"
          onClick={() => {
            void openDocument(h.rel_path, h.line).catch((error: unknown) => {
              reportDocumentOpenFailure("search_result", h.rel_path, error);
            }); // 打开并跳到命中行
          }}
        >
          <span className="ftn-result-path">{h.rel_path}:{h.line}</span>
          <span className="ftn-result-prev">{h.preview}</span>
        </button>
      ))}
    </div>
  );

  let body: ReactNode;
  if (query.trim()) {
    body = searchResults;
  } else if (status === "loading" || status === "idle") {
    body = <p className="muted ftn-hint">加载文件…</p>;
  } else if (status === "error") {
    body = (
      <p className="ftn-error">
        加载失败：{error}
        <button className="ghost ftn-retry" onClick={() => void loadDocs()}>
          重试
        </button>
      </p>
    );
  } else if (tree.length === 0) {
    body = <p className="muted ftn-hint">workspace 为空（新增文件后点 ↻ 刷新）</p>;
  } else {
    body = (
      <div className="filetree" data-ui-target="file-tree">
        {tree.map((n) => (
          <FileTreeNode
            key={n.path}
            node={n}
            depth={0}
            openPath={activeTabPath}
            revealPath={agentRevealPath ?? revealPath}
            onOpenFile={handleOpenFile}
            onPreviewFile={handlePreviewFile}
            onContextMenu={(path, x, y, kind, meta) =>
              setMenu(
                kind === "dir"
                  ? { surface: "fileTree.folder", path, x, y, expanded: meta?.expanded ?? true }
                  : { surface: "fileTree.file", path, x, y, previewable: meta?.previewable === true },
              )
            }
            stateOverride={stateOverride}
            pendingCount={pendingCount}
            activeDir={activeDir}
            onActivateDir={(dir) => {
              setActiveDir(dir);
              onSelectPath?.(dir ? { relPath: dir, isDir: true } : null);
            }}
            collapsedFolders={collapsedFolders}
            onToggleFolder={handleToggleFolder}
            onRevealHandled={handleRevealHandled}
            revealNonce={agentRevealPath ? agentRevealNonce : 0}
          />
        ))}
      </div>
    );
  }

  const confirmBanner = pendingConfirm && (
    <div
      className={"ftn-confirm" + (pendingConfirm.anchor ? " ftn-confirm-pop" : "")}
      role="alertdialog"
      aria-label="工作区操作确认"
      style={pendingConfirm.anchor ? { left: pendingConfirm.anchor.x, top: pendingConfirm.anchor.y } : undefined}
    >
      <p className="ftn-confirm-msg">{pendingConfirm.message}</p>
      <div className="ftn-confirm-actions">
        <button
          type="button"
          className="ftn-confirm-danger"
          onClick={() => {
            const action = pendingConfirm.onConfirm;
            setPendingConfirm(null);
            void action();
          }}
        >
          {pendingConfirm.confirmLabel}
        </button>
        <button type="button" onClick={() => setPendingConfirm(null)}>
          取消
        </button>
      </div>
    </div>
  );

  const noticeBanner = notice && (
    <div
      className={`ftn-notice${notice.kind === "error" ? " is-error" : ""}`}
      role={notice.kind === "error" ? "alert" : "status"}
    >
      <span>{notice.text}</span>
      <button type="button" className="ghost" aria-label="关闭提示" onClick={() => setNotice(null)}>
        ×
      </button>
    </div>
  );

  const refreshTitle = status === "ready"
    ? "文件树已刷新"
    : status === "loading"
      ? "文件树刷新中"
      : status === "idle"
        ? "等待刷新文件树"
        : `文件树刷新失败${error ? `：${error}` : ""}`;
  const countsTitle = `未保存 ${counts.dirty} · 可编辑 ${counts.editable} · 文件 ${counts.files} · 文件夹 ${counts.folders}`;

  return (
    <div className="ftn-shell">
      <div className="ftn-top">
        {header}
        {searchBox}
        {inputRow}
        {confirmBanner && !pendingConfirm?.anchor ? confirmBanner : null}
        {noticeBanner}
      </div>
      <div className="ftn-body" onContextMenu={handleBodyContextMenu}>{body}</div>
      <div className="ftn-statusbar" aria-label="文件树状态栏">
        <span
          className={`ftn-status-refresh is-${status}`}
          role="status"
          title={refreshTitle}
          aria-label={refreshTitle}
        >
          {status === "ready" ? "✓" : status === "error" ? "!" : status === "idle" ? "·" : "↻"}
        </span>
        <span className="ftn-status-counts" title={countsTitle} aria-label={countsTitle}>
          <span className={counts.dirty > 0 ? "is-dirty" : undefined}>{counts.dirty}</span>
          <span className="ftn-status-sep">/</span>
          <span>{counts.editable}</span>
          <span className="ftn-status-sep">/</span>
          <span>{counts.files}</span>
          <span className="ftn-status-sep">/</span>
          <span>{counts.folders}</span>
        </span>
      </div>
      {confirmBanner && pendingConfirm?.anchor ? confirmBanner : null}
      {contextMenu}
      {newMenuEl}
      {bookExportOpen && (
        <BookExportDialog
          onClose={() => setBookExportOpen(false)}
          onExported={(relPath, chapters) => {
            setBookExportOpen(false);
            setNotice({ kind: "info", text: `已导出 ${chapters} 章：${relPath}` });
            void loadDocs().catch(() => {});
          }}
        />
      )}
    </div>
  );
}
