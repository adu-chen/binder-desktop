import { callCommand as callIpcCommand, type IpcError } from "./ipcClient";
import { open } from "@tauri-apps/plugin-dialog";
import { workspaceShell, type WorkspaceRefView } from "../store/workspaceShell";
import { wsStore } from "../store/wsStore";
import { edStore } from "../store/edStore";
import { deStore } from "../store/deStore";
import { agStore } from "../store/agStore";
import { assistStore } from "../store/assistStore";
import { tabsStore } from "../store/tabsStore";
import { fetchDocs } from "./wsService";
import { clearAllDocxV2Sessions } from "../docxEngine/v2SessionStore";
import { clearAllPptxV2Sessions } from "../pptxEngine/v2SessionStore";
import { clearAllXlsxV2Sessions } from "../xlsxEngine/v2SessionStore";
import { clearAllHtmlUdeSessions } from "../htmlUde";
import { hydrateAgentHistory, resetAgServiceState } from "./agService";
import { deleteSessionSnapshot, persistOpenTabs, persistSessionSnapshot, restoreOpenTabs, restoreSessionSnapshots } from "./edService";
import { findExternalAdapterForPath } from "./edSessionAdapter";

/**
 * 切换/打开/关闭 workspace 时重置下游 store——文件树 / 编辑会话 / diff 均清空，
 * 杜绝切到新项目仍显示旧项目内容或按旧基线误存盘（PI-FE-10）。
 */
function resetDownstreamStores() {
  clearAllDocxV2Sessions();
  clearAllPptxV2Sessions();
  clearAllXlsxV2Sessions();
  // DEF-R3-P1-02：HTML 静态预览/会话缓存按 relPath 存放，跨工作区同名文件会串脏，切换时必须清空。
  clearAllHtmlUdeSessions();
  resetAgServiceState();
  assistStore.close();
  wsStore.reset();
  edStore.reset();
  tabsStore.reset();
  deStore.reset();
  agStore.reset();
}

let editorOpenTabsPersistenceBound = false;
let editorOpenTabsPersistenceSuspended = false;
let editorOpenTabsPersistTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
const pendingSessionSnapshotDeletes = new Set<Promise<void>>();
/** React StrictMode 会重放启动 effect；恢复过程必须单飞，不能并发重复水合编辑器会话。 */
let activeWorkspaceRestore: Promise<void> | null = null;

async function persistCurrentEditorOpenTabs(): Promise<void> {
  if (!workspaceShell.getSnapshot().activeWorkspace) return;
  await persistOpenTabs(tabsStore.getPersistedOpenDocTabs());
}

async function persistCurrentEditorSessionSnapshots(): Promise<void> {
  if (!workspaceShell.getSnapshot().activeWorkspace) return;
  for (const snapshot of edStore.getOpenSnapshots("active_editor_session")) {
    await persistSessionSnapshot(snapshot);
  }
}

async function flushEditorOpenTabs(throwOnFailure = false): Promise<void> {
  if (editorOpenTabsPersistTimer) {
    globalThis.clearTimeout(editorOpenTabsPersistTimer);
    editorOpenTabsPersistTimer = null;
  }
  try {
    if (pendingSessionSnapshotDeletes.size > 0) {
      await Promise.allSettled(Array.from(pendingSessionSnapshotDeletes));
    }
    await persistCurrentEditorSessionSnapshots();
    await persistCurrentEditorOpenTabs();
  } catch (e) {
    console.error(`ed open tabs persist failed ${ipcMessage(e)}`);
    if (throwOnFailure) throw e;
  }
}

/**
 * @GOV
 * codes:    BR-WS-DATA-004-EFFECT-WS-WS-SAVE-306
 * type:     EFFECT
 * chain:    WS-SAVE
 * rules:    BR-WS-DATA-004
 * boundary: in=EditorSessionState | out=FlushedEditorState | effect=memory | does_not=own_db_truth
 */
export async function flushEditorStateBeforeExit(): Promise<void> {
  bindEditorOpenTabsPersistence();
  // 关闭检查以数据库快照为真值；此处不能吞掉持久化失败，否则刚刚编辑的内容可能不在检查范围内。
  await flushEditorOpenTabs(true);
}

function bindEditorOpenTabsPersistence() {
  if (editorOpenTabsPersistenceBound) return;
  editorOpenTabsPersistenceBound = true;
  edStore.onSessionDiscarded((relPath) => {
    if (editorOpenTabsPersistenceSuspended) return;
    if (!workspaceShell.getSnapshot().activeWorkspace) return;
    const task = deleteSessionSnapshot(relPath)
      .catch((e) => {
        console.error(`ed session snapshot delete failed ${relPath} ${ipcMessage(e)}`);
      })
      .finally(() => {
        pendingSessionSnapshotDeletes.delete(task);
      });
    pendingSessionSnapshotDeletes.add(task);
  });
  tabsStore.subscribe(() => {
    if (editorOpenTabsPersistenceSuspended) return;
    if (!workspaceShell.getSnapshot().activeWorkspace) return;
    if (editorOpenTabsPersistTimer) globalThis.clearTimeout(editorOpenTabsPersistTimer);
    editorOpenTabsPersistTimer = globalThis.setTimeout(() => {
      editorOpenTabsPersistTimer = null;
      void persistCurrentEditorOpenTabs().catch((e) => {
        console.error(`ed open tabs persist failed ${ipcMessage(e)}`);
      });
    }, 80);
  });
}

async function withEditorOpenTabsPersistenceSuspended(work: () => Promise<void>): Promise<void> {
  editorOpenTabsPersistenceSuspended = true;
  try {
    await work();
  } finally {
    editorOpenTabsPersistenceSuspended = false;
  }
}

async function hydrateEditorState(): Promise<void> {
  try {
    const openTabs = await restoreOpenTabs();
    if (!openTabs.length) {
      edStore.restoreSnapshots([], null);
      tabsStore.restoreDocTabs([]);
      return;
    }
    const snapshots = await restoreSessionSnapshots();
    const byPath = new Map(snapshots.map((snapshot) => [snapshot.relPath, snapshot]));
    // 外部独立宿主（BPptx / BXlsx）不写 edStore 快照，打开标签后由各自宿主从磁盘自加载，不得在重启恢复时误判丢弃。
    const restorableTabs = openTabs.filter(
      (tab) => byPath.has(tab.relPath) || Boolean(findExternalAdapterForPath(tab.relPath)),
    );
    const restorableSnapshots = restorableTabs.flatMap((tab) => {
      const snapshot = byPath.get(tab.relPath);
      return snapshot ? [snapshot] : [];
    });
    if (restorableTabs.length !== openTabs.length) {
      const missing = openTabs
        .filter((tab) => !byPath.has(tab.relPath) && !findExternalAdapterForPath(tab.relPath))
        .map((tab) => tab.relPath)
        .join(", ");
      console.error(`ed open tabs skipped without session snapshot: ${missing}`);
    }
    const activePath =
      restorableTabs.find((tab) => tab.isActive)?.relPath ??
      restorableTabs[0]?.relPath ??
      null;
    const normalizedTabs = restorableTabs.map((tab) => ({
      ...tab,
      isActive: tab.relPath === activePath,
    }));
    edStore.restoreSnapshots(restorableSnapshots, activePath);
    tabsStore.restoreDocTabs(normalizedTabs);
  } catch (e) {
    console.error(`ed workspace editor state restore failed ${ipcMessage(e)}`);
  }
}

/**
 * Service 层（X-SEQ-002）：封装跨进程 command 调用，前端 UI 经此触达后端，不跨层直连。
 * 命名承接 A-SYS-I-P-02（`模块前缀.动作` 逻辑命名 + CommandRequest 信封）+ A-WS-I-P-01（ws.* 签名）。
 * PI-FE-00：经统一 dispatch 入口投递信封，后端 CommandRegistry 校验后路由（BR-SYS-DATA-003）。
 */

interface WorkspaceRefDto {
  workspace_id: string;
  root_path: string;
  is_active: boolean;
}

/**
 * 经统一 ipcClient → dispatch 入口调用一个逻辑 command；result/error 互斥，error 抛出统一错误形状。
 * 这是前端触达后端的唯一通道（X-SEQ-002），各 ws.* / ag.* 调用复用本函数。
 */
function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  return callIpcCommand<T>(command, params, "fe");
}

/**
 * 打开/新建 workspace：弹目录选择器（plugin-dialog）→ ws.open_workspace → 投影后端活动态。
 * 用户取消选择则静默返回（不视为错误）。workspace 活动态以后端为准，前端只投影（X-FORBID-007）。
 */
function toView(ref: WorkspaceRefDto): WorkspaceRefView {
  return { workspaceId: ref.workspace_id, rootPath: ref.root_path };
}

function ipcMessage(e: unknown): string {
  const err = e as Partial<IpcError>;
  return err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e);
}

async function pickWorkspaceDirectory(): Promise<string | string[] | null> {
  if (import.meta.env.VITE_E2E_HARNESS === "1") {
    const queue = (globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: unknown }).__BINDER_E2E_DIALOG_QUEUE__;
    if (Array.isArray(queue) && queue.length > 0) {
      const next = queue.shift();
      return typeof next === "string" || next === null ? next : null;
    }
  }
  return open({ directory: true, multiple: false, title: "选择 workspace 目录" });
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-005
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=WorkspaceDirectorySelection | out=ActiveWorkspaceProjectionWithHydratedWorkspaceSessions | effect=IPC-ws.open_workspace | delegate=flushEditorOpenTabs,resetDownstreamStores,hydrateEditorState,hydrateAgentHistory | does_not=write_workspace_database_directly_or_keep_previous_workspace_sessions
 */
export async function openWorkspace(): Promise<void> {
  bindEditorOpenTabsPersistence();
  const selected = await pickWorkspaceDirectory();
  if (selected === null || Array.isArray(selected)) return; // 用户取消
  try {
    await flushEditorOpenTabs();
    const ref = await callCommand<WorkspaceRefDto>("ws.open_workspace", { rootPath: selected });
    await withEditorOpenTabsPersistenceSuspended(async () => {
      resetDownstreamStores(); // 打开新项目前清旧（从 Workbench 内打开亦适用）
      workspaceShell._projectActive(toView(ref));
      await hydrateEditorState();
      await hydrateAgentHistory();
    });
  } catch (e) {
    const msg = ipcMessage(e);
    console.error(`ws.open_workspace failed ${msg}`);
    workspaceShell.setNotice(`打开工作区失败：${msg}`);
  }
}

/** 拉取最近 workspace 列表（投影 loading → ready/error；BR-SYS-OBS-002 错误形状）。 */
/**
 * @GOV
 * codes:    BR-SYS-OBS-002-EFFECT-WS-IPC-CALL-304
 * type:     EFFECT
 * chain:    IPC-CALL
 * rules:    BR-SYS-OBS-002
 * boundary: in=WorkspaceCommandChannel | out=RecentWorkspaceListProjection | effect=store | does_not=own_workspace_lifecycle
 */
export async function loadRecentWorkspaces(): Promise<void> {
  workspaceShell._projectRecentLoading();
  try {
    const list = await callCommand<WorkspaceRefDto[]>("ws.list_workspaces", {});
    workspaceShell._projectRecent(list.map(toView));
  } catch (e) {
    workspaceShell._projectRecentError(ipcMessage(e));
  }
}

/** 切换到已注册 workspace（最近列表点击入口）；活动态以后端为准。 */
/**
 * @GOV
 * codes:    BR-WS-STATE-010-EFFECT-WS-WS-FS-305
 * type:     EFFECT
 * chain:    WS-FS
 * rules:    BR-WS-STATE-010
 * boundary: in=TargetWorkspaceId | out=SwitchedActiveWorkspace | effect=store | does_not=discard_dirty_without_conflict
 */
export async function switchWorkspace(workspaceId: string): Promise<void> {
  bindEditorOpenTabsPersistence();
  try {
    await flushEditorOpenTabs();
    const ref = await callCommand<WorkspaceRefDto>("ws.switch_workspace", { workspaceId });
    await withEditorOpenTabsPersistenceSuspended(async () => {
      resetDownstreamStores(); // 切换后清旧项目文件树/编辑/diff
      workspaceShell._projectActive(toView(ref));
      await hydrateEditorState();
      await hydrateAgentHistory();
    });
  } catch (e) {
    const msg = ipcMessage(e);
    console.error(`ws.switch_workspace failed ${msg}`);
    workspaceShell.setNotice(`切换工作区失败：${msg}`);
  }
}

/**
 * 返回欢迎页/关闭当前 workspace：ws.close_workspace（置非活动，控制态可恢复）→ 投影 null → App 回 Welcome。
 * 活动态以后端为准（X-FORBID-007）；关闭即使后端失败也回欢迎页（避免卡在坏 workspace）。
 */
/**
 * @GOV
 * codes:    BR-WS-STATE-010-API-WS-WS-FS-313
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-STATE-010
 * boundary: in=WorkspaceRef | out=ClosedWorkspaceResult | does_not=own_db_truth
 */
export async function closeWorkspace(): Promise<void> {
  bindEditorOpenTabsPersistence();
  const active = workspaceShell.getSnapshot().activeWorkspace;
  try {
    await flushEditorOpenTabs();
    if (active) await callCommand("ws.close_workspace", { workspaceId: active.workspaceId });
  } catch (e) {
    console.error(`ws.close_workspace failed ${ipcMessage(e)}`);
  }
  await withEditorOpenTabsPersistenceSuspended(async () => {
    resetDownstreamStores();
    workspaceShell._projectActive(null);
  });
}

/**
 * 从最近列表移除（hide，保留历史）或物理删除本地工作区数据（purge，保留磁盘文档）。
 * 若被移除的是当前活动 workspace，安全复位下游 store 并回到欢迎页。
 * @GOV
 * codes:    BR-WS-PERSIST-002-EFFECT-WS-DATA-MIGRATE-006
 * type:     EFFECT
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=WorkspaceIdAndRemoveMode | out=RecentWorkspaceListProjectionAndOptionalWelcomeReturn | effect=store | does_not=own_db_truth
 */
export async function removeWorkspace(
  workspaceId: string,
  mode: "hide" | "purge",
): Promise<void> {
  const active = workspaceShell.getSnapshot().activeWorkspace;
  await callCommand("ws.remove_workspace", { workspaceId, purge: mode === "purge" });
  if (active?.workspaceId === workspaceId) {
    await withEditorOpenTabsPersistenceSuspended(async () => {
      resetDownstreamStores();
      workspaceShell._projectActive(null);
    });
  }
  await loadRecentWorkspaces();
}

/**
 * 启动恢复：投影后端当前活动 workspace（无则保持欢迎页）。
 * 死项目探测：恢复前以 ws.list_docs 探 root 可达——读目录失败（目录被删/移）→ ws.close_workspace +
 * 停欢迎页 + 提示，避免进入坏掉的工作台。可达则用探测结果预置文件树（FileTree 仅 idle 时再加载）。
 */
async function restoreActiveWorkspaceOnce(): Promise<void> {
  bindEditorOpenTabsPersistence();
  let ref: WorkspaceRefDto | null;
  try {
    ref = await callCommand<WorkspaceRefDto | null>("ws.active_workspace", {});
  } catch (e) {
    console.error(`ws.active_workspace failed ${ipcMessage(e)}`);
    return;
  }
  if (!ref) return;
  try {
    const docs = await fetchDocs(); // 探测 root 可达 + 预置文件树
    await withEditorOpenTabsPersistenceSuspended(async () => {
      wsStore._projectDocs(docs);
      workspaceShell._projectActive(toView(ref));
      await hydrateEditorState();
      await hydrateAgentHistory();
    });
  } catch (e) {
    // 死项目（root 不可读）：置非活动、回退欢迎页、提示。
    console.error(`restore probe failed ${ipcMessage(e)}`);
    try {
      await callCommand("ws.close_workspace", { workspaceId: ref.workspace_id });
    } catch {
      /* 关闭失败也回退 */
    }
    workspaceShell.setNotice(`上次的 workspace「${ref.root_path}」已不可用（可能被移动或删除）`);
  }
}

/**
 * 启动恢复单飞入口：开发态 StrictMode 的重复 effect 与正常调用共用同一 Promise。
 * 这样同一轮恢复只会投影一次打开标签/编辑会话，避免重复 loadSeq → setContent。
 */
/**
 * @GOV
 * codes:    BR-WS-STATE-010-API-WS-WS-FS-314
 * type:     API
 * chain:    WS-FS
 * rules:    BR-WS-STATE-010
 * boundary: in=NoInput | out=RestoredWorkspace | does_not=own_db_truth
 */
export function restoreActiveWorkspace(): Promise<void> {
  if (activeWorkspaceRestore) return activeWorkspaceRestore;
  const task = restoreActiveWorkspaceOnce();
  activeWorkspaceRestore = task;
  void task.then(
    () => {
      if (activeWorkspaceRestore === task) activeWorkspaceRestore = null;
    },
    () => {
      if (activeWorkspaceRestore === task) activeWorkspaceRestore = null;
    },
  );
  return task;
}
