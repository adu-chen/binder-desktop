/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { REFERENCE_MIME } from "../../services/referencePayload";
import { workspaceShell } from "../../store/workspaceShell";
import { wsStore, type DocRefView } from "../../store/wsStore";
import { edStore } from "../../store/edStore";
import { tabsStore } from "../../store/tabsStore";
import { buildTree, computePendingFileCounts } from "./FileTree";
import { FileTreeNode, type TreeNode, type FileNodeState } from "./FileTreeNode";

// FileTree 容器测试依赖 wsService/edService（WS-NEW-BUTTON-01）：mock 服务层，仅验证 UI 交互与命令组装。
vi.mock("../../services/wsService", () => ({
  loadDocs: vi.fn().mockResolvedValue(undefined),
  createDoc: vi.fn().mockResolvedValue("a.md"),
  createFolder: vi.fn().mockResolvedValue("notes"),
  renameDoc: vi.fn().mockResolvedValue("x.md"),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  deleteFolder: vi.fn().mockResolvedValue(undefined),
  searchDocs: vi.fn().mockResolvedValue([]),
  listTimeline: vi.fn().mockResolvedValue([]),
  previewNode: vi.fn().mockResolvedValue(""),
  previewNodeDetail: vi.fn().mockResolvedValue({ content: "" }),
  restoreNode: vi.fn().mockResolvedValue({}),
}));
vi.mock("../../services/edService", () => ({
  openDocument: vi.fn().mockResolvedValue(undefined),
  discardDocumentSession: vi.fn().mockResolvedValue(undefined),
  discardDocumentSessionsUnder: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../services/wsServiceBook", () => ({
  readBookManifest: vi.fn(),
  saveBookManifest: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../services/prvService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/prvService")>();
  return { ...actual, exportBook: vi.fn() };
});
vi.mock("../../services/workspaceService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/workspaceService")>();
  return { ...actual, removeWorkspace: vi.fn().mockResolvedValue(undefined) };
});
vi.mock("../../services/agService", () => ({
  resolveDecision: vi.fn().mockResolvedValue({ taskRunId: "task", status: "cancelled" }),
  resolveDecisionAndContinue: vi.fn(),
}));
vi.mock("../../services/docService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/docService")>();
  return {
    ...actual,
    createDocxDraft: vi.fn().mockResolvedValue({ relPath: "native.draft.docx", alreadyExisted: false }),
  };
});

import {
  createDoc,
  createFolder,
  deleteDoc,
  deleteFolder,
  listTimeline,
  loadDocs,
  previewNodeDetail,
  restoreNode,
} from "../../services/wsService";
import { discardDocumentSession, discardDocumentSessionsUnder, openDocument } from "../../services/edService";
import { createDocxDraft } from "../../services/docService";
import { resolveDecision, resolveDecisionAndContinue } from "../../services/agService";
import { agStore } from "../../store/agStore";
import { DecisionBar } from "../ag/DecisionBar";
import { FileTree } from "./FileTree";
import { TimelinePanel } from "./TimelinePanel";
import { executeUiCommand } from "../../services/uiCommandRegistry";
import { readBookManifest, saveBookManifest } from "../../services/wsServiceBook";
import { exportBook } from "../../services/prvService";
import { BookExportDialog } from "./BookExportDialog";
import { WorkspaceRemoveDialog } from "./WorkspaceRemoveDialog";
import { removeWorkspace } from "../../services/workspaceService";

function assertUnsavedTabCloseGuard() {
  tabsStore.reset();
  edStore.reset();
  tabsStore.openDoc("draft.md");
  edStore.loadDoc("draft.md", "尚未保存", "new-file");
  edStore.setTabState("draft.md", "dirty");
  const tab = tabsStore.getSnapshot().tabs[0];

  // 常规文档关闭标签不弹窗打断：静默降级为后台无头 LogicalState，保留未保存修改
  expect(tabsStore.close(tab.id)).toBe(true);
  expect(tabsStore.getPendingCloseTabId()).toBeNull();
  expect(tabsStore.getSnapshot().tabs).toHaveLength(0);
  expect(edStore.getSnapshot().sessions["draft.md"]).toMatchObject({
    content: "尚未保存",
    tabState: "dirty",
    isHeadless: true,
  });

  // 显式 force 关闭（如删除/重命名）仍彻底销毁会话
  tabsStore.openDoc("draft.md");
  const reopened = tabsStore.getSnapshot().tabs[0];
  expect(tabsStore.close(reopened.id, { force: true })).toBe(true);
  expect(edStore.getSnapshot().sessions["draft.md"]).toBeUndefined();
}

async function assertWorkspaceOperationDecisionProjection() {
  agStore.reset();
  agStore.setPendingDecision({
      requestId: "decision-partial",
      kind: "permission",
      payload: {
        workspaceOperationPlanId: "plan-partial",
        summary: "删除资料目录",
        operations: [{ itemId: "item-1", kind: "delete_resource", sourcePath: "资料", resourceKind: "folder" }],
        consequences: {
          recursive_count: 6,
          affected_sessions: ["资料/a.md"],
          affected_diffs: ["diff-1"],
          affected_references: ["资料引用"],
          recoverable: true,
        },
        recoverable: true,
        failurePolicy: "fail_fast_compensate",
      },
  });
  vi.mocked(resolveDecisionAndContinue).mockResolvedValue({
      taskRunId: "task-partial",
      status: "failed",
      workspaceOperationReceipt: {
        operation_id: "operation-partial",
        plan_id: "plan-partial",
        final_status: "partial_failed",
        item_receipts: [{
          item_id: "item-2",
          seq: 1,
          status: "failed",
          error_message: "目标被外部占用",
        }],
        compensation_receipts: [{ item_id: "item-1", seq: 0, status: "compensated" }],
      },
  });

  const view = render(<DecisionBar />);
  expect(view.getByText("递归影响：6 个资源")).toBeTruthy();
  expect(view.getByText(/受影响标签：资料\/a\.md/)).toBeTruthy();
  expect(view.getByText(/受影响引用：资料引用/)).toBeTruthy();
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "确认并执行" }));
  });

  const messages = agStore.getSnapshot().sessions.flatMap((session) => session.messages);
  const lastMessage = messages[messages.length - 1];
  expect(lastMessage).toMatchObject({
      role: "assistant",
      error: true,
      content: expect.stringContaining("partial_failed"),
  });
  expect(lastMessage?.content).toContain("目标被外部占用");
  expect(agStore.getSnapshot().pendingDecision).toBeNull();
  view.unmount();
  agStore.reset();
  vi.mocked(resolveDecisionAndContinue).mockReset();

  // 后端裁决成功、后处理失败时 DecisionRequest 已是终态：卡片必须清除，不能再次点击。
  agStore.setPendingDecision({
    requestId: "decision-projection-failed",
    kind: "permission",
    payload: {
      workspaceOperationPlanId: "plan-projection-failed",
      summary: "新建 draft.md",
      operations: [{ itemId: "item-create", kind: "create_document", targetPath: "draft.md", resourceKind: "file" }],
    },
  });
  vi.mocked(resolveDecisionAndContinue).mockRejectedValue({
    code: "WS_CREATE_BUNDLE_PROJECTION_FAILED_COMPENSATED",
    message: "初始内容投影失败，已安全撤销创建",
    decisionResolved: true,
  });

  const failedView = render(<DecisionBar />);
  await act(async () => {
    fireEvent.click(failedView.getByRole("button", { name: "确认并执行" }));
  });

  expect(resolveDecisionAndContinue).toHaveBeenCalledTimes(1);
  expect(agStore.getSnapshot().pendingDecision).toBeNull();
  expect(failedView.queryByRole("button", { name: "确认并执行" })).toBeNull();
  const failureMessages = agStore.getSnapshot().sessions.flatMap((session) => session.messages);
  expect(failureMessages[failureMessages.length - 1]).toMatchObject({
    role: "assistant",
    error: true,
    content: expect.stringContaining("WS_CREATE_BUNDLE_PROJECTION_FAILED_COMPENSATED"),
  });
  failedView.unmount();
  agStore.reset();
  vi.mocked(resolveDecisionAndContinue).mockReset();
}

// Migrated intact from src/components/ws/buildTree.test.ts.
{
const doc = (relPath: string, docType = "md"): DocRefView => ({ relPath, docType, isDir: false });
const dir = (relPath: string): DocRefView => ({ relPath, docType: "", isDir: true });

describe("buildTree 扁平 FsEntry → 嵌套树", () => {
  it("按 / 构建目录层级，叶子为文件", () => {
    const tree = buildTree([doc("a.md"), dir("notes"), doc("notes/b.txt", "txt")]);
    expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual(["dir:notes", "file:a.md"]);
    const notes = tree.find((n) => n.name === "notes")!;
    expect(notes.children?.map((c) => c.name)).toEqual(["b.txt"]);
    expect(notes.children?.[0]).toMatchObject({ kind: "file", path: "notes/b.txt", docType: "txt" });
  });

  it("空目录可见（isDir 条目，无文件子节点）", () => {
    const tree = buildTree([dir("empty"), doc("a.md")]);
    const empty = tree.find((n) => n.name === "empty")!;
    expect(empty).toMatchObject({ kind: "dir", path: "empty" });
    expect(empty.children).toEqual([]);
  });

  it("目录条目与文件父路径合并到同一节点（去重）", () => {
    const tree = buildTree([dir("d"), doc("d/a.md")]);
    expect(tree.filter((n) => n.name === "d")).toHaveLength(1);
    expect(tree.find((n) => n.name === "d")!.children).toHaveLength(1);
  });

  it("目录在前、同级按名排序", () => {
    const tree = buildTree([doc("z.md"), doc("a.md"), doc("dir2/x.md"), doc("dir1/y.md")]);
    expect(tree.map((n) => n.name)).toEqual(["dir1", "dir2", "a.md", "z.md"]);
  });

  it("同一目录下多文件合并到同一 dir 节点", () => {
    const tree = buildTree([doc("d/a.md"), doc("d/b.md")]);
    const dirs = tree.filter((n) => n.kind === "dir");
    expect(dirs).toHaveLength(1);
    expect(dirs[0].children).toHaveLength(2);
  });

  it("空列表 → 空树", () => {
    expect(buildTree([])).toEqual([]);
  });

  it("保留文件节点的 BDocx 身份标记", () => {
    const tree = buildTree([{ relPath: "generated.docx", docType: "docx", isDir: false, isBDocx: true }]);
    expect(tree[0]).toMatchObject({ kind: "file", path: "generated.docx", isBDocx: true });
  });
});
}

// Migrated intact from src/components/ws/FileTreeNode.test.tsx.
{
afterEach(cleanup);

const fileNode = (docType = "md", patch: Partial<TreeNode> = {}): TreeNode => ({
  name: "a.md",
  path: "a.md",
  kind: "file",
  docType,
  ...patch,
});

function renderNode(opts: {
  docType?: string;
  node?: TreeNode;
  openPath?: string | null;
  override?: FileNodeState;
  pending?: number;
  onOpenFile?: (path: string) => void;
  onPreviewFile?: (path: string) => void;
}) {
  return render(
    <FileTreeNode
      node={opts.node ?? fileNode(opts.docType)}
      depth={0}
      openPath={opts.openPath ?? null}
      onOpenFile={opts.onOpenFile ?? (() => {})}
      stateOverride={opts.override ? { "a.md": opts.override } : undefined}
      pendingCount={opts.pending != null ? { "a.md": opts.pending } : undefined}
      onPreviewFile={opts.onPreviewFile}
    />,
  );
}

function dragData() {
  const values = new Map<string, string>();
  return {
    values,
    dataTransfer: {
      getData: vi.fn((type: string) => values.get(type) ?? ""),
      setData: vi.fn((type: string, value: string) => values.set(type, value)),
    },
  };
}

describe("FileTreeNode 状态与只读预览模式标记", () => {
  it("normal：默认态，无标记", () => {
    const { container } = renderNode({});
    const btn = container.querySelector(".ftn-file")!;
    expect(btn.className).toContain("ftn-normal");
    expect(container.querySelector(".ftn-dot")).toBeNull();
    expect(container.querySelector(".ftn-mode")).toBeNull();
    expect(container.querySelector(".ftn-badge")).toBeNull();
  });

  it("open：openPath 命中 → ftn-open（锈红左条）", () => {
    const { container } = renderNode({ openPath: "a.md" });
    expect(container.querySelector(".ftn-file")!.className).toContain("ftn-open");
  });

  it("preview_only（预览类型）：xlsx 保持可点击行，并叠加只读预览眼睛标记", () => {
    // docType 由后端按扩展名派生（workspace/listing.rs），文件名必须与之一致；
    // 旧夹具用 a.md 路径 + xlsx docType，与生产不变量冲突（BR-SYS-DATA-012 以扩展名为键）。
    const node: TreeNode = { name: "预算.xlsx", path: "预算.xlsx", kind: "file", docType: "xlsx" };
    const { container } = renderNode({ node, openPath: "预算.xlsx" });
    const btn = container.querySelector(".ftn-file") as HTMLButtonElement;
    expect(btn.className).toContain("ftn-open");
    expect(btn.className).toContain("ftn-preview_only");
    // 只读预览标记 = .ftn-mode 徽章内含眼睛 SVG 图标（2026-08-04 VIEW 文本改为图标）。
    expect(container.querySelector(".ftn-mode svg")).toBeTruthy();
    expect(btn.disabled).toBe(false); // 预览类型可点击触发只读预览（PI-FE-22）
  });

  it("pdf（原生 PDF）走只读预览，不误当文本打开（2026-08-22：修复 WS_NOT_UTF8 误开二进制）", () => {
    const open = vi.fn();
    const preview = vi.fn();
    const { container } = renderNode({
      node: fileNode("pdf", { name: "a.pdf", path: "a.pdf" }),
      onOpenFile: open,
      onPreviewFile: preview,
    });
    const btn = container.querySelector(".ftn-file") as HTMLButtonElement;
    expect(btn.className).toContain("ftn-preview_only");
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(preview).toHaveBeenCalledWith("a.pdf");
    expect(open).not.toHaveBeenCalled();
  });

  it("原生 docx 走只读预览，BDocx 走编辑打开；区分 .draft.docx 与复合后缀 .draft.md.docx", () => {
    const open = vi.fn();
    const preview = vi.fn();
    const native = renderNode({
      node: fileNode("docx", { name: "native.docx", path: "native.docx" }),
      onOpenFile: open,
      onPreviewFile: preview,
    });
    fireEvent.click(native.container.querySelector(".ftn-file") as HTMLButtonElement);
    expect(preview).toHaveBeenCalledWith("native.docx");
    expect(open).not.toHaveBeenCalled();
    expect(native.container.querySelector(".ftn-mode svg")).toBeTruthy();
    native.unmount();

    // 形如 foo.draft.md.docx 不是 BDocx EditDraft，仍走原生只读预览，但不再有行内编辑按钮
    preview.mockClear();
    const deceptive = renderNode({
      node: fileNode("docx", { name: "foo.draft.md.docx", path: "foo.draft.md.docx", isBDocx: false }),
      onOpenFile: open,
      onPreviewFile: preview,
    });
    expect(deceptive.container.querySelector(".ftn-mode-edit")).toBeNull();
    fireEvent.click(deceptive.container.querySelector(".ftn-file") as HTMLButtonElement);
    expect(preview).toHaveBeenCalledWith("foo.draft.md.docx");
    expect(open).not.toHaveBeenCalled();
    deceptive.unmount();

    const bdocx = renderNode({
      node: fileNode("docx", { name: "generated.docx", path: "generated.docx", isBDocx: true }),
      onOpenFile: open,
      onPreviewFile: preview,
    });
    fireEvent.click(bdocx.container.querySelector(".ftn-file") as HTMLButtonElement);
    expect(open).toHaveBeenCalledWith("generated.docx");
    expect(bdocx.container.querySelector(".ftn-mode")).toBeNull();
  });

  it("原生 docx 行只保留只读预览标记，不再显示行内编辑按钮", () => {
    const preview = vi.fn();
    const { container } = renderNode({
      node: fileNode("docx", { name: "native.docx", path: "native.docx" }),
      onPreviewFile: preview,
    });
    expect(container.querySelector(".ftn-mode-edit")).toBeNull();
    expect(container.querySelector(".ftn-mode")).toBeTruthy();
    fireEvent.click(container.querySelector(".ftn-file") as HTMLButtonElement);
    expect(preview).toHaveBeenCalledWith("native.docx");
  });

  it("xlsx / BDocx 不显示行内编辑按钮", () => {
    const xlsx = renderNode({ docType: "xlsx" });
    expect(xlsx.container.querySelector(".ftn-mode-edit")).toBeNull();
    xlsx.unmount();
    const bdocx = renderNode({
      node: fileNode("docx", { name: "generated.docx", path: "generated.docx", isBDocx: true }),
    });
    expect(bdocx.container.querySelector(".ftn-mode-edit")).toBeNull();
  });

  it("dirty_open：红点标记", () => {
    const { container } = renderNode({ override: "dirty_open" });
    expect(container.querySelector(".ftn-file")!.className).toContain("ftn-dirty_open");
    expect(container.querySelector(".ftn-dot")).not.toBeNull();
  });

  it("pending_diff：数字 badge", () => {
    const { container } = renderNode({ override: "pending_diff", pending: 3 });
    expect(container.querySelector(".ftn-badge")?.textContent).toBe("3");
  });

  it("文件节点拖出时经统一 drag session 通道写入 ReferencePayload（REF-REFERENCE-REPAIR-01 F1）", () => {
    const { container } = renderNode({});
    const btn = container.querySelector(".ftn-file") as HTMLButtonElement;
    const { values, dataTransfer } = dragData();

    fireEvent.dragStart(btn, { dataTransfer });

    expect(JSON.parse(values.get(REFERENCE_MIME) ?? "{}")).toEqual({ kind: "doc", relPath: "a.md" });
    expect(values.get("text/plain")).toMatch(/^binder-ref:/);
  });
});

describe("FileTreeNode 右键（CTX-MENU-01）", () => {
  function renderCtx(
    node: TreeNode,
    onContextMenu: (
      path: string,
      x: number,
      y: number,
      kind: "dir" | "file",
      meta?: { expanded?: boolean; previewable?: boolean },
    ) => void,
  ) {
    return render(
      <FileTreeNode
        node={node}
        depth={0}
        openPath={null}
        onOpenFile={() => {}}
        onContextMenu={onContextMenu}
      />,
    );
  }

  it("文件节点右键回调携带 kind=file 与只读预览标记", () => {
    const onContextMenu = vi.fn();
    const { container } = renderCtx(fileNode(), onContextMenu);
    fireEvent.contextMenu(container.querySelector(".ftn-file") as HTMLElement, { clientX: 11, clientY: 22 });
    expect(onContextMenu).toHaveBeenCalledWith("a.md", 11, 22, "file", { previewable: false });
  });

  it("目录节点右键回调携带 kind=dir 与展开态", () => {
    const onContextMenu = vi.fn();
    const { container } = renderCtx({ name: "notes", path: "notes", kind: "dir", children: [] }, onContextMenu);
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row") as HTMLElement, { clientX: 33, clientY: 44 });
    expect(onContextMenu).toHaveBeenCalledWith("notes", 33, 44, "dir", { expanded: true });
  });
});
}

// Migrated intact from src/store/workspaceShell.test.ts.
{
beforeEach(() => {
  workspaceShell._projectActive(null);
  workspaceShell._projectRecent([]);
  workspaceShell.setNotice(null);
});

describe("workspaceShell 外壳态投影（X-FORBID-007）", () => {
  it("投影活动 workspace；置 null 回欢迎态", () => {
    workspaceShell._projectActive({ workspaceId: "w1", rootPath: "/p" });
    expect(workspaceShell.getSnapshot().activeWorkspace).toEqual({ workspaceId: "w1", rootPath: "/p" });
    workspaceShell._projectActive(null);
    expect(workspaceShell.getSnapshot().activeWorkspace).toBeNull();
  });

  it("最近列表 loading → ready / error", () => {
    workspaceShell._projectRecentLoading();
    expect(workspaceShell.getSnapshot().recentStatus).toBe("loading");
    workspaceShell._projectRecent([{ workspaceId: "w1", rootPath: "/p" }]);
    expect(workspaceShell.getSnapshot()).toMatchObject({ recentStatus: "ready", recent: [{ workspaceId: "w1", rootPath: "/p" }] });
    workspaceShell._projectRecentError("e");
    expect(workspaceShell.getSnapshot()).toMatchObject({ recentStatus: "error", recentError: "e" });
  });

  it("死项目提示 notice 可设可清", () => {
    workspaceShell.setNotice("项目不可用");
    expect(workspaceShell.getSnapshot().notice).toBe("项目不可用");
    workspaceShell.setNotice(null);
    expect(workspaceShell.getSnapshot().notice).toBeNull();
  });
});
}

// Migrated intact from src/store/wsStore.test.ts.
{
beforeEach(() => wsStore.reset());

describe("wsStore 文件树状态投影", () => {
  it("初始 idle；reset 回 idle 空集", () => {
    expect(wsStore.getSnapshot()).toEqual({ docs: [], status: "idle", error: null });
  });

  it("loading → ready（投影 docs）", () => {
    wsStore._projectLoading();
    expect(wsStore.getSnapshot().status).toBe("loading");
    wsStore._projectDocs([{ relPath: "a.md", docType: "md", isDir: false }]);
    const s = wsStore.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.docs).toHaveLength(1);
    expect(s.error).toBeNull();
  });

  it("error 投影错误信息", () => {
    wsStore._projectError("boom");
    expect(wsStore.getSnapshot()).toMatchObject({ status: "error", error: "boom" });
  });

  it("subscribe 收到变更通知", () => {
    let calls = 0;
    const unsub = wsStore.subscribe(() => (calls += 1));
    wsStore._projectLoading();
    wsStore._projectError("x");
    unsub();
    wsStore._projectLoading();
    expect(calls).toBe(2); // 退订后不再收到
  });
});
}

// FileTree「＋」新建下拉 + 激活区域（WS-NEW-BUTTON-01）：wsService/edService 已 mock，仅验 UI 交互与命令组装。
{
afterEach(cleanup);

const dir = (relPath: string): DocRefView => ({ relPath, docType: "", isDir: true });
const doc = (relPath: string, docType = "md"): DocRefView => ({ relPath, docType, isDir: false });

const mockedCreateDoc = vi.mocked(createDoc);
const mockedCreateFolder = vi.mocked(createFolder);
const mockedDeleteFolder = vi.mocked(deleteFolder);
const mockedOpenDocument = vi.mocked(openDocument);

/** ContextMenu 菜单项用 onMouseDown 触发选择（ui/ContextMenu.tsx）；shell 兼容壳与 SurfaceContextMenu 类名并存。 */
function menuItemLabel(item: Element): string {
  return (item.querySelector(".ui-menu__label")?.textContent ?? item.textContent ?? "").trim();
}

function clickMenuItem(container: HTMLElement, label: string) {
  const item = [...container.querySelectorAll(".ctx-menu-item, .ui-menu__item")].find(
    (b) => menuItemLabel(b) === label,
  );
  if (!item) throw new Error(`菜单项不存在: ${label}`);
  fireEvent.mouseDown(item);
}

function renderFileTree(docs: DocRefView[], props: Record<string, unknown> = {}) {
  wsStore._projectDocs(docs);
  return render(<FileTree {...props} />);
}

beforeEach(() => {
  wsStore.reset();
  vi.clearAllMocks();
});

describe("FileTree「＋」新建下拉（WS-NEW-BUTTON-01）", () => {
  it("点击＋弹出格式下拉，选文件夹后提交触发 ws.create_folder（根目录）", () => {
    const { container } = renderFileTree([dir("notes"), doc("a.md")]);
    fireEvent.click(container.querySelector('button[title="新建文件"]')!);
    const labels = [...container.querySelectorAll(".ui-menu__item")].map((b) => b.textContent);
    expect(labels).toEqual([
      "文件夹",
      "Markdown (.md)",
      "纯文本 (.txt)",
      "JSON (.json)",
      "YAML (.yaml)",
      "Python (.py)",
      "HTML (.html)",
      "Word 文档 (.docx)",
      "演示文稿 (.draft.pptx)",
      "电子表格 (.xlsx)",
      "CSV (.csv)",
      "自定义格式…",
    ]);
    clickMenuItem(container, "文件夹");
    const input = container.querySelector(".ftn-input") as HTMLInputElement;
    expect(input.placeholder).toBe("文件夹名");
    fireEvent.change(input, { target: { value: "docs" } });
    fireEvent.submit(input.closest("form")!);
    expect(mockedCreateFolder).toHaveBeenCalledWith("docs");
    expect(mockedCreateDoc).not.toHaveBeenCalled();

    // WP-1.5a：同一 XLSX 提案同时存在于 deStore 与 xlsxProposalCounts 时不得重复计数为 2
    expect(
      computePendingFileCounts(
        [
          { state: "pending", relPath: "q3.xlsx", hostKind: "sheet", patchKind: "xlsx_ops" },
          { state: "pending", relPath: "doc.docx", hostKind: "rich_text" },
          { state: "accepted", relPath: "q3.xlsx", hostKind: "sheet", patchKind: "xlsx_ops" },
        ],
        { "q3.xlsx": 1, "headless.xlsx": 2 },
      ),
    ).toEqual({
      "q3.xlsx": 1,
      "doc.docx": 1,
      "headless.xlsx": 2,
    });
  });

  it("目录行点击激活区域（高亮；头部不再显示路径），Markdown 新建自动补扩展名并落在激活目录", () => {
    const { container } = renderFileTree([dir("notes"), doc("notes/b.md"), doc("a.md")]);
    const dirRow = container.querySelector(".ftn-dir-row") as HTMLButtonElement;
    fireEvent.click(dirRow);
    expect(dirRow.className).toContain("ftn-dir-active");
    expect(container.querySelector(".ftn-active-dir")).toBeNull();
    // 搜索框默认隐藏，点击搜索按钮才出现
    expect(container.querySelector(".ftn-search")).toBeNull();
    fireEvent.click(container.querySelector('button[title="搜索文件"]')!);
    expect(container.querySelector(".ftn-search")).toBeTruthy();
    // ＋ → Markdown：命名输入预填激活目录前缀，提交落点在激活目录
    fireEvent.click(container.querySelector('button[title="新建文件"]')!);
    clickMenuItem(container, "Markdown (.md)");
    const input = container.querySelector(".ftn-input") as HTMLInputElement;
    expect(input.value).toBe("notes/");
    fireEvent.change(input, { target: { value: "笔记" } });
    fireEvent.submit(input.closest("form")!);
    expect(mockedCreateDoc).toHaveBeenCalledWith("notes/笔记.md");

    // 标签激活是文件树选中态来源：中央标签切换后文件行同步高亮
    tabsStore.reset();
    tabsStore.openDoc("notes/b.md");
    const synced = renderFileTree([dir("notes"), doc("notes/b.md"), doc("a.md")]);
    const activeRow = synced.container.querySelector('[data-ftn-path="notes/b.md"]');
    expect(activeRow?.className).toContain("ftn-open");
  });

  it("固定格式已有扩展名不重复追加；自定义格式保留任意扩展名", async () => {
    const { container } = renderFileTree([]);
    // Markdown 输入 a.md → 不重复追加
    fireEvent.click(container.querySelector('button[title="新建文件"]')!);
    clickMenuItem(container, "Markdown (.md)");
    const mdInput = container.querySelector(".ftn-input") as HTMLInputElement;
    fireEvent.change(mdInput, { target: { value: "a.md" } });
    fireEvent.submit(mdInput.closest("form")!);
    expect(mockedCreateDoc).toHaveBeenLastCalledWith("a.md");
    // 冲刷提交 async 链（createDoc→loadDocs→openDocument→closeOverlays），避免其延迟关闭下一次下拉
    await act(async () => {});
    // 自定义 data.json → 原样传递（不补扩展名）
    fireEvent.click(container.querySelector('button[title="新建文件"]')!);
    clickMenuItem(container, "自定义格式…");
    const customInput = container.querySelector(".ftn-input") as HTMLInputElement;
    expect(customInput.placeholder).toContain("data.json");
    fireEvent.change(customInput, { target: { value: "data.json" } });
    fireEvent.submit(customInput.closest("form")!);
    expect(mockedCreateDoc).toHaveBeenLastCalledWith("data.json");
  });

  it("目录右键「删除」：空目录直接删（mode=empty，无确认）", () => {
    const { container } = renderFileTree([dir("empty"), doc("a.md")]);
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row")!, { clientX: 1, clientY: 2 });
    clickMenuItem(container, "删除");
    expect(container.querySelector(".ftn-confirm")).toBeNull();
    expect(mockedDeleteFolder).toHaveBeenCalledWith("empty", "empty");
  });

  it("目录右键「删除」：非空目录确认后递归删（mode=recursive）", async () => {
    const { container } = renderFileTree([dir("notes"), doc("notes/b.md"), doc("a.md")]);
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row")!, { clientX: 1, clientY: 2 });
    clickMenuItem(container, "删除");
    expect(mockedDeleteFolder).not.toHaveBeenCalled();
    const confirmDialog = container.querySelector(".ftn-confirm")!;
    expect(confirmDialog).toBeTruthy();
    fireEvent.click(confirmDialog.querySelector(".ftn-confirm-danger")!);
    expect(mockedDeleteFolder).toHaveBeenCalledWith("notes", "recursive");
    assertUnsavedTabCloseGuard();
    cleanup();
    await assertWorkspaceOperationDecisionProjection();
  });

  it("WS-RESOURCE-WRITE-GUARD-01：目录下存在 dirty 会话时空目录删除也须确认提示", async () => {
    tabsStore.reset();
    edStore.reset();
    tabsStore.openDoc("notes/x.md");
    edStore.loadDoc("notes/x.md", "未保存", "new-file");
    edStore.setTabState("notes/x.md", "dirty");
    // notes 在磁盘投影中为空目录（无前缀条目）→ 旧逻辑不确认；dirty 会话存在 → 新逻辑必须内联确认提示。
    const { container } = renderFileTree([dir("notes")]);
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row")!, { clientX: 1, clientY: 2 });
    clickMenuItem(container, "删除");
    expect(mockedDeleteFolder).not.toHaveBeenCalled();
    const confirmDialog = container.querySelector(".ftn-confirm")!;
    expect(confirmDialog).toBeTruthy();
    expect(confirmDialog.textContent).toContain("未保存");
    await act(async () => {
      fireEvent.click(confirmDialog.querySelector(".ftn-confirm-danger")!);
    });
    expect(vi.mocked(discardDocumentSessionsUnder)).toHaveBeenCalledWith("notes");
    expect(mockedDeleteFolder).toHaveBeenCalledWith("notes", "empty");
    tabsStore.reset();
    edStore.reset();
  });

  it("出错/脏文档右键提供「放弃未保存修改」逃生入口，确认删除脏文件先清脏快照再删除", async () => {
    tabsStore.reset();
    edStore.reset();
    vi.mocked(discardDocumentSession).mockClear();
    vi.mocked(deleteDoc).mockClear();
    edStore.loadHeadlessDoc("broken.draft.docx", "{}", null, "html", "html");
    edStore.setTabState("broken.draft.docx", "dirty");
    const { container } = renderFileTree([
      { relPath: "broken.draft.docx", docType: "docx", isDir: false, isBDocx: true },
    ]);

    // 1. 右键直接出现「放弃未保存修改」入口
    fireEvent.contextMenu(container.querySelector(".ftn-row")!, { clientX: 1, clientY: 2 });
    await act(async () => {
      clickMenuItem(container, "放弃未保存修改");
    });
    expect(vi.mocked(discardDocumentSession)).toHaveBeenCalledWith("broken.draft.docx");

    // 2. 脏文件右键「删除」→ 点击「放弃修改并删除」先放弃脏会话再调 deleteDoc
    vi.mocked(discardDocumentSession).mockClear();
    fireEvent.contextMenu(container.querySelector(".ftn-row")!, { clientX: 1, clientY: 2 });
    clickMenuItem(container, "删除");
    const confirmDialog = container.querySelector(".ftn-confirm")!;
    expect(confirmDialog.textContent).toContain("放弃修改并删除");
    await act(async () => {
      fireEvent.click(confirmDialog.querySelector(".ftn-confirm-danger")!);
    });
    expect(vi.mocked(discardDocumentSession)).toHaveBeenCalledWith("broken.draft.docx");
    expect(vi.mocked(deleteDoc)).toHaveBeenCalledWith("broken.draft.docx");
    edStore.reset();
  });
});

// covers: BR-WS-DATA-001
describe("FileTree 三面右键菜单（WS-IC-04）", () => {
  const menuLabels = (container: HTMLElement) =>
    [...container.querySelectorAll(".ui-menu__item")].map(menuItemLabel);

  it("空白区右键汇聚 fileTree.empty：新建文件/新建文件夹/刷新，刷新复用 loadDocs", () => {
    const mockedLoadDocs = vi.mocked(loadDocs);
    const { container } = renderFileTree([dir("notes"), doc("a.md")]);
    fireEvent.contextMenu(container.querySelector(".ftn-body")!, { clientX: 12, clientY: 34 });
    expect(menuLabels(container)).toEqual(["新建文件", "新建文件夹", "刷新文件树"]);
    mockedLoadDocs.mockClear();
    clickMenuItem(container, "刷新文件树");
    expect(mockedLoadDocs).toHaveBeenCalledTimes(1);
  });

  it("目录节点右键补齐新建/重命名/折叠/删除，新建文件夹落在该目录", () => {
    const { container } = renderFileTree([dir("notes"), doc("notes/b.md")]);
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row")!, { clientX: 5, clientY: 6 });
    expect(menuLabels(container)).toEqual(["新建文件", "新建文件夹", "重命名", "折叠", "删除"]);
    clickMenuItem(container, "新建文件夹");
    const input = container.querySelector(".ftn-input") as HTMLInputElement;
    expect(input.value).toBe("notes/");
    fireEvent.change(input, { target: { value: "notes/子目录" } });
    fireEvent.submit(input.closest("form")!);
    expect(mockedCreateFolder).toHaveBeenCalledWith("notes/子目录");
    expect(mockedCreateDoc).not.toHaveBeenCalled();
  });

  it("目录节点右键折叠/展开切换子树可见性", () => {
    const { container } = renderFileTree([dir("notes"), doc("notes/b.md")]);
    const child = () => container.querySelector('[data-ftn-path="notes/b.md"]');
    expect(child()).toBeTruthy();
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row")!, { clientX: 1, clientY: 2 });
    clickMenuItem(container, "折叠");
    expect(child()).toBeNull();
    fireEvent.contextMenu(container.querySelector(".ftn-dir-row")!, { clientX: 1, clientY: 2 });
    clickMenuItem(container, "展开");
    expect(child()).toBeTruthy();
  });

  it("文件节点右键保留打开/重命名/导出/删除，并复用既有打开与删除确认", () => {
    tabsStore.reset();
    edStore.reset();
    const { container } = renderFileTree([doc("a.md")]);
    fireEvent.contextMenu(container.querySelector('[data-ftn-path="a.md"]')!, { clientX: 7, clientY: 8 });
    expect(menuLabels(container)).toEqual(["打开", "重命名", "复制路径", "导出", "删除"]);
    clickMenuItem(container, "打开");
    expect(mockedOpenDocument).toHaveBeenCalledWith("a.md");

    fireEvent.contextMenu(container.querySelector('[data-ftn-path="a.md"]')!, { clientX: 7, clientY: 8 });
    clickMenuItem(container, "删除");
    const confirmDialog = container.querySelector(".ftn-confirm");
    expect(confirmDialog?.textContent).toContain("删除「a.md」");
    expect(vi.mocked(deleteDoc)).not.toHaveBeenCalled();
  });
});

describe("FileTree 文档打开失败日志", () => {
  it("文件树打开失败时捕获 Promise，并记录可诊断的错误字段", async () => {
    edStore.reset();
    tabsStore.reset();
    mockedOpenDocument.mockRejectedValueOnce({ code: "WS_NOT_FOUND", message: "文件不存在" });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { container } = renderFileTree([doc("gone.md")]);

    fireEvent.click(container.querySelector(".ftn-file") as HTMLButtonElement);
    await act(async () => {});

    expect(errorSpy).toHaveBeenCalledWith("[ws-file-tree]", expect.objectContaining({
      event: "document_open_failed",
      source: "file_tree",
      rel_path: "gone.md",
      error_code: "WS_NOT_FOUND",
      error_message: "文件不存在",
    }));
    errorSpy.mockRestore();
  });
});

// covers: BR-WS-DATA-001
// covers: BR-DOC-DATA-001
describe("FileTree 原生 DOCX 右键 EditDraft 编辑入口", () => {
  it("首次创建 EditDraft 时刷新工作区列表并打开编辑器；已存在 EditDraft 与会话时直接激活标签不重复打开", async () => {
    edStore.reset();
    tabsStore.reset();
    const mockedCreateDraft = vi.mocked(createDocxDraft);
    const mockedLoadDocs = vi.mocked(loadDocs);

    // 场景 1：首次创建 EditDraft；行内编辑按钮已移除，右键菜单是文件树入口
    mockedCreateDraft.mockResolvedValueOnce({ relPath: "native.draft.docx", alreadyExisted: false });
    const firstView = renderFileTree([{ relPath: "native.docx", docType: "docx", isDir: false, isBDocx: false }]);
    expect(firstView.container.querySelector(".ftn-mode-edit")).toBeNull();
    fireEvent.contextMenu(firstView.container.querySelector(".ftn-file") as HTMLElement);
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "创建编辑草稿" }));
    await act(async () => {});

    expect(mockedCreateDraft).toHaveBeenCalledWith("native.docx");
    expect(mockedLoadDocs).toHaveBeenCalledTimes(1);
    expect(mockedOpenDocument).toHaveBeenCalledWith("native.draft.docx");
    expect(tabsStore.getSnapshot().tabs.some((t) => t.kind === "doc" && t.path === "native.draft.docx")).toBe(true);
    firstView.unmount();

    // 场景 2：EditDraft 已存在于工作区且 edStore 已有会话；右键文案切换为“打开编辑草稿”
    vi.clearAllMocks();
    edStore.loadDoc("native.draft.docx", "<p>已有未保存内容</p>", "1", null, "html", "html");
    mockedCreateDraft.mockResolvedValueOnce({ relPath: "native.draft.docx", alreadyExisted: true });
    const secondView = renderFileTree([
      { relPath: "native.docx", docType: "docx", isDir: false, isBDocx: false },
      { relPath: "native.draft.docx", docType: "docx", isDir: false, isBDocx: true },
    ]);
    fireEvent.contextMenu(secondView.container.querySelector('[data-ftn-path="native.docx"]') as HTMLElement);
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "打开编辑草稿" }));
    await act(async () => {});

    expect(mockedCreateDraft).toHaveBeenCalledWith("native.docx");
    expect(mockedLoadDocs).not.toHaveBeenCalled();
    expect(mockedOpenDocument).not.toHaveBeenCalled();
  });

  it("底部状态栏显示刷新状态与未保存/可编辑/文件/文件夹数字，不显示名称", () => {
    edStore.reset();
    tabsStore.reset();
    edStore.loadDoc("notes/a.md", "未保存", "new-file");
    edStore.markDirty();

    const { container } = renderFileTree([
      doc("a.md"),
      doc("notes/a.md"),
      doc("notes/b.txt", "txt"),
      doc("notes/c.docx", "docx"),
      doc("notes/cover.png", "png"),
      dir("notes"),
    ]);

    const bar = container.querySelector(".ftn-statusbar") as HTMLElement;
    expect(bar).toBeTruthy();
    expect(bar.textContent?.replace(/\s/g, "")).toContain("1/3/5/1");
    expect(bar.textContent).not.toContain("未保存");
    const refresh = bar.querySelector(".ftn-status-refresh") as HTMLElement;
    expect(refresh.classList.contains("is-ready")).toBe(true);
    expect(refresh.title).toBe("文件树已刷新");

    act(() => wsStore._projectLoading());
    const refreshing = container.querySelector(".ftn-status-refresh") as HTMLElement;
    expect(refreshing.classList.contains("is-loading")).toBe(true);
    expect(refreshing.title).toBe("文件树刷新中");
  });

  it("删除当前活动文件只销毁该单文件会话，绝不误清空其他已打开脏文档会话", async () => {
    edStore.reset();
    tabsStore.reset();
    tabsStore.openDoc("a.md");
    edStore.loadDoc("a.md", "doc-a", "b1");
    tabsStore.openDoc("b.md");
    edStore.loadDoc("b.md", "doc-b-dirty", "b2");
    edStore.setTabState("b.md", "dirty");
    // 切回 a.md 为当前活动文档
    const tabA = tabsStore.getSnapshot().tabs.find((t) => t.path === "a.md")!;
    tabsStore.activate(tabA.id);
    expect(edStore.getSnapshot().openPath).toBe("a.md");

    const { container } = renderFileTree([doc("a.md"), doc("b.md")]);
    const fileButtons = Array.from(container.querySelectorAll(".ftn-file")) as HTMLButtonElement[];
    const btnA = fileButtons.find((b) => b.textContent?.includes("a.md"))!;
    fireEvent.contextMenu(btnA, { clientX: 10, clientY: 10 });
    clickMenuItem(container, "删除");
    const dangerBtn = container.querySelector(".ftn-confirm-danger") as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(dangerBtn);
    });

    expect(edStore.getSnapshot().sessions["a.md"]).toBeUndefined();
    expect(edStore.getSnapshot().sessions["b.md"]?.content).toBe("doc-b-dirty");
    expect(edStore.getSnapshot().sessions["b.md"]?.tabState).toBe("dirty");
  });

  it("点击已存在无头 LogicalState 的文件时，仍调用 openDocument 完成 UI Tab 升级", () => {
    edStore.reset();
    tabsStore.reset();
    mockedOpenDocument.mockClear();
    edStore.loadHeadlessDoc("headless.md", "# Title", "b1", "markdown", "text");
    expect(edStore.getSnapshot().sessions["headless.md"]?.isHeadless).toBe(true);

    const { container } = renderFileTree([doc("headless.md")]);
    fireEvent.click(container.querySelector(".ftn-file") as HTMLButtonElement);
    expect(mockedOpenDocument).toHaveBeenCalledWith("headless.md");
  });

  it("无 edStore 会话的纯后台 pending diff 也在文件树节点显示待裁决徽标", async () => {
    const { deStore } = await import("../../store/deStore");
    edStore.reset();
    tabsStore.reset();
    deStore.reset();
    deStore.addDiff({
      diffId: "bg-pptx-1",
      blockId: "",
      relPath: "deck.pptx",
      title: "后台演示文稿修改",
      before: "old",
      after: "new",
      state: "pending",
      draftMode: "background",
    });

    const { container } = renderFileTree([doc("deck.pptx", "pptx")]);
    expect(container.querySelector(".ftn-badge")?.textContent).toBe("1");
    deStore.reset();
  });
});
}

describe("FileTree 活动标签 reveal 稳定性", () => {
  const revealDoc = (relPath: string, docType = "md"): DocRefView => ({ relPath, docType, isDir: false });
  const renderRevealTree = (docs: DocRefView[]) => {
    wsStore._projectDocs(docs);
    return render(<FileTree />);
  };
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  let scrollSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    tabsStore.reset();
    edStore.reset();
    scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy as unknown as typeof Element.prototype.scrollIntoView;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
    vi.unstubAllGlobals();
  });

  it("直接点击文件行只切换活动标签，不把该行滚到视口中间", async () => {
    const { container } = renderRevealTree([revealDoc("a.md"), revealDoc("b.md")]);
    const target = [...container.querySelectorAll(".ftn-file")].find((row) =>
      row.textContent?.includes("b.md"),
    ) as HTMLButtonElement;

    await act(async () => {
      fireEvent.click(target);
    });

    const snapshot = tabsStore.getSnapshot();
    const activePath = snapshot.tabs.find((tab) => tab.id === snapshot.activeTabId)?.path;
    expect(activePath).toBe("b.md");
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("外部切换活动标签仍会 reveal 对应文件行", async () => {
    renderRevealTree([revealDoc("a.md"), revealDoc("b.md")]);

    await act(async () => {
      tabsStore.openDoc("b.md");
    });

    expect(scrollSpy).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
  });

  it("Agent revealFile 仍可定位文件，且使用居中滚动", async () => {
    renderRevealTree([revealDoc("a.md"), revealDoc("b.md")]);

    await act(async () => {
      const result = await executeUiCommand("ui.fileTree.revealFile", { path: "b.md" });
      expect(result.ok).toBe(true);
    });

    expect(scrollSpy).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
  });

  it("Agent reveal 消费后不会回落到活动标签造成二次滚动", async () => {
    renderRevealTree([revealDoc("a.md"), revealDoc("b.md")]);

    await act(async () => {
      tabsStore.openDoc("b.md");
    });
    scrollSpy.mockClear();

    await act(async () => {
      const result = await executeUiCommand("ui.fileTree.revealFile", { path: "b.md" });
      expect(result.ok).toBe(true);
    });

    expect(scrollSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 30));
    });
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });
});

// covers: BR-WS-DATA-002
// covers: BR-WS-DATA-003
// covers: BR-WS-STATE-002
describe("TimelinePanel 时间轴交互与安全闭环", () => {
  beforeEach(() => {
    tabsStore.reset();
    edStore.reset();
    agStore.reset();
    vi.mocked(listTimeline).mockReset().mockResolvedValue([]);
    vi.mocked(previewNodeDetail).mockReset().mockResolvedValue({ content: "" });
    vi.mocked(restoreNode).mockReset().mockResolvedValue({});
    vi.mocked(openDocument).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it("按日期分组展示可读标签、当前徽标，并支持当前文档/工作区视角切换", async () => {
    const now = Date.now();
    const yesterday = now - 86_400_000;
    tabsStore.openDoc("notes/report.md");
    edStore.loadDoc("notes/report.md", "当前正文", "b1");

    vi.mocked(listTimeline).mockResolvedValue([
      {
        entry_id: "e1",
        entry_kind: "document",
        source_kind: "save",
        target: { rel_path: "notes/report.md", doc_type: "md" },
        version_seq: 1,
        label: "保存",
        created_at: yesterday,
        recoverable: true,
      },
      {
        entry_id: "e2",
        entry_kind: "document",
        source_kind: "apply",
        target: { rel_path: "notes/report.md", doc_type: "md" },
        version_seq: 2,
        label: "AI 修改落盘",
        created_at: now,
        recoverable: true,
      },
    ]);

    render(<TimelinePanel />);
    expect(await screen.findByText("今天")).toBeTruthy();
    expect(screen.getByText("昨天")).toBeTruthy();
    expect(screen.getByText("AI 修改落盘")).toBeTruthy();
    expect(screen.getByText("保存")).toBeTruthy();
    expect(screen.getByText("当前")).toBeTruthy();
    expect(listTimeline).toHaveBeenCalledWith("notes/report.md", { entryKind: "all" });

    // 切到「工作区」视角：可浏览全工作区资源操作（含已删除文件）
    vi.mocked(listTimeline).mockResolvedValueOnce([
      {
        entry_id: "op1",
        entry_kind: "workspace_operation",
        action_label: "删除",
        status_label: "已完成",
        target: { rel_path: "notes/deleted.md", doc_type: "md" },
        version_seq: 0,
        label: "删除 · deleted.md",
        created_at: now,
        recoverable: true,
      },
    ]);
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "工作区" }));
    });
    expect(await screen.findByText("删除 · deleted.md")).toBeTruthy();
    expect(listTimeline).toHaveBeenLastCalledWith(null, { entryKind: "all" });
  });

  it("资源操作节点预览以结构化中文卡片呈现而非原始 JSON", async () => {
    const now = Date.now();
    vi.mocked(listTimeline).mockResolvedValue([
      {
        entry_id: "op_del_1",
        entry_kind: "workspace_operation",
        action_label: "删除",
        status_label: "已完成",
        target: { rel_path: "notes/old.md", doc_type: "md" },
        version_seq: 0,
        label: "删除 · old.md",
        created_at: now,
        recoverable: true,
      },
    ]);
    vi.mocked(previewNodeDetail).mockResolvedValue({
      content: "{\"raw\":\"json\"}",
      entry_kind: "workspace_operation",
      operation_detail: {
        action_label: "删除",
        status_label: "已完成",
        summary: "删除 · old.md",
        restore_kind: "manual_delete",
        before_paths: ["notes/old.md"],
        after_paths: [],
        affected_count: 1,
        receipt_count: 1,
        compensation_count: 0,
        recoverable: true,
      },
    });

    render(<TimelinePanel />);
    const row = await screen.findByText("删除 · old.md");
    await act(async () => {
      fireEvent.click(row);
    });

    expect(await screen.findByText("资源操作详情")).toBeTruthy();
    expect(screen.getByText("已完成 · 可恢复")).toBeTruthy();
    expect(screen.getByText("执行 1 项")).toBeTruthy();
    expect(screen.queryByText(/\"raw\"/)).toBeNull();
  });

  it("未保存脏态文档还原时显式提示覆盖风险，确认后重载目标路径", async () => {
    const now = Date.now();
    tabsStore.openDoc("notes/draft.md");
    edStore.loadDoc("notes/draft.md", "未保存的新改动", "b1");
    edStore.setTabState("notes/draft.md", "dirty");

    vi.mocked(listTimeline).mockResolvedValue([
      {
        entry_id: "e_doc_1",
        entry_kind: "document",
        source_kind: "save",
        target: { rel_path: "notes/draft.md", doc_type: "md" },
        version_seq: 1,
        label: "保存",
        created_at: now,
        recoverable: true,
      },
    ]);
    vi.mocked(previewNodeDetail).mockResolvedValue({
      content: "旧版本正文内容",
      entry_kind: "document",
      byte_len: 21,
      version_seq: 1,
    });

    render(<TimelinePanel />);
    const row = await screen.findByText("保存");
    await act(async () => {
      fireEvent.click(row);
    });
    expect(await screen.findByText("旧版本正文内容")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "还原此版本" }));
    });
    expect(screen.getByText(/当前文档有未保存修改/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "覆盖未保存并还原" }));
    });
    expect(restoreNode).toHaveBeenCalledWith("e_doc_1");
    expect(openDocument).toHaveBeenCalledWith("notes/draft.md");
  });

  it("资源操作恢复由 WS 自主确认并直接执行，不触碰 Agent 裁决与 agStore", async () => {
    const now = Date.now();
    vi.mocked(listTimeline).mockResolvedValue([
      {
        entry_id: "op_del_inline",
        entry_kind: "workspace_operation",
        action_label: "删除",
        status_label: "已完成",
        target: { rel_path: "notes/deleted.md", doc_type: "md" },
        version_seq: 0,
        label: "删除 · deleted.md",
        created_at: now,
        recoverable: true,
      },
    ]);
    vi.mocked(previewNodeDetail).mockResolvedValue({
      content: "{}",
      entry_kind: "workspace_operation",
      operation_detail: {
        action_label: "删除",
        status_label: "已完成",
        summary: "删除 · deleted.md",
        restore_kind: "manual_delete",
        before_paths: ["notes/deleted.md"],
        after_paths: [],
        affected_count: 1,
        receipt_count: 1,
        compensation_count: 0,
        recoverable: true,
      },
    });
    vi.mocked(restoreNode).mockResolvedValue({
      restored: true,
      entry_kind: "workspace_operation",
      entry_id: "wop-entry-restored",
      restored_paths: ["notes/deleted.md"],
    });
    vi.mocked(resolveDecision).mockClear();
    vi.mocked(loadDocs).mockClear();

    render(<TimelinePanel />);
    const row = await screen.findByText("删除 · deleted.md");
    await act(async () => {
      fireEvent.click(row);
    });
    const restoreBtn = await screen.findByRole("button", { name: "恢复此操作" });
    await act(async () => {
      fireEvent.click(restoreBtn);
    });
    expect(await screen.findByRole("alertdialog", { name: "确认恢复工作区资源" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认恢复" }));
    });

    expect(restoreNode).toHaveBeenCalledWith("op_del_inline");
    expect(loadDocs).toHaveBeenCalled();
    expect(resolveDecision).not.toHaveBeenCalled();
    expect(agStore.getSnapshot().pendingDecision).toBeNull();
    expect(await screen.findByText("资源已恢复并记录新的时间轴条目")).toBeTruthy();
  });

  it("撤销重命名后自动关闭旧路径干净标签并切换到恢复后的原路径标签", async () => {
    const now = Date.now();
    tabsStore.openDoc("notes/moved.md");
    edStore.loadDoc("notes/moved.md", "正文", "b1");

    vi.mocked(listTimeline).mockResolvedValue([
      {
        entry_id: "op_ren_1",
        entry_kind: "workspace_operation",
        action_label: "重命名",
        status_label: "已完成",
        target: { rel_path: "notes/moved.md", doc_type: "md" },
        version_seq: 0,
        label: "重命名 · orig.md → moved.md",
        created_at: now,
        recoverable: true,
      },
    ]);
    vi.mocked(previewNodeDetail).mockResolvedValue({
      content: "{}",
      entry_kind: "workspace_operation",
      operation_detail: {
        action_label: "重命名",
        status_label: "已完成",
        summary: "重命名 · orig.md → moved.md",
        restore_kind: "manual_rename",
        before_paths: ["notes/orig.md"],
        after_paths: ["notes/moved.md"],
        affected_count: 1,
        receipt_count: 1,
        compensation_count: 0,
        recoverable: true,
      },
    });
    vi.mocked(restoreNode).mockResolvedValue({
      restored: true,
      entry_kind: "workspace_operation",
      entry_id: "wop-entry-undo-ren",
      before_paths: ["notes/moved.md"],
      restored_paths: ["notes/orig.md"],
    });

    render(<TimelinePanel />);
    const row = await screen.findByText("重命名 · orig.md → moved.md");
    await act(async () => {
      fireEvent.click(row);
    });
    const restoreBtn = await screen.findByRole("button", { name: "恢复此操作" });
    await act(async () => {
      fireEvent.click(restoreBtn);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认恢复" }));
    });

    const paths = tabsStore.getSnapshot().tabs.map((t) => t.path);
    expect(paths).not.toContain("notes/moved.md");
    expect(paths).toContain("notes/orig.md");
    expect(openDocument).toHaveBeenCalledWith("notes/orig.md");
  });
});

describe("书籍 EPUB 导出编排（WS-BOOK-MANIFEST-01 / PRV-EPUB-BOOK-01）", () => {
  beforeEach(() => {
    wsStore.reset();
    vi.mocked(readBookManifest).mockReset();
    vi.mocked(saveBookManifest).mockReset();
    vi.mocked(saveBookManifest).mockResolvedValue(undefined);
    vi.mocked(exportBook).mockReset();
  });

  it("载入既有清单，下移章节后按新顺序自动保存", async () => {
    vi.mocked(readBookManifest).mockResolvedValue({
      schemaVersion: 1, title: "书", author: "作者", language: "zh", cover: null, chapters: ["a.md", "b.md"],
    });
    wsStore._projectDocs([
      { relPath: "a.md", docType: "md", isDir: false },
      { relPath: "b.md", docType: "md", isDir: false },
      { relPath: "c.md", docType: "md", isDir: false },
    ]);
    render(<BookExportDialog onClose={vi.fn()} onExported={vi.fn()} />);
    await screen.findByText("章节顺序（2）");
    fireEvent.click(screen.getByLabelText("下移 a.md"));
    await waitFor(() => expect(vi.mocked(saveBookManifest)).toHaveBeenCalled(), { timeout: 2000 });
    const last = vi.mocked(saveBookManifest).mock.calls.at(-1)?.[0];
    expect(last?.chapters).toEqual(["b.md", "a.md"]);
  });

  it("导出把章节顺序与元数据交给 prv.export_book，并回调落盘路径", async () => {
    vi.mocked(readBookManifest).mockResolvedValue(null);
    vi.mocked(exportBook).mockResolvedValue({ rel_path: "我的书.epub", chapters: 2, images: 1, bytes: 1234 });
    wsStore._projectDocs([
      { relPath: "a.md", docType: "md", isDir: false },
      { relPath: "b.md", docType: "md", isDir: false },
    ]);
    const onExported = vi.fn();
    render(<BookExportDialog onClose={vi.fn()} onExported={onExported} />);
    await screen.findByText("工作区文档");
    const addButtons = screen.getAllByText("加入");
    fireEvent.click(addButtons[0]);
    fireEvent.click(addButtons[1]);
    fireEvent.change(screen.getByPlaceholderText("可选"), { target: { value: "作者" } });
    fireEvent.click(screen.getByText("导出 EPUB"));
    await waitFor(() => expect(vi.mocked(exportBook)).toHaveBeenCalled(), { timeout: 2000 });
    expect(vi.mocked(exportBook).mock.calls[0][0]).toMatchObject({
      title: "我的书",
      author: "作者",
      chapters: ["a.md", "b.md"],
      overwrite: false,
    });
    expect(onExported).toHaveBeenCalledWith("我的书.epub", 2);
  });
});


// covers: BR-WS-PERSIST-002
describe("WorkspaceRemoveDialog 真实移除（WS-CLEAN-01）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(removeWorkspace).mockResolvedValue(undefined);
  });

  it("默认从最近列表软移除（hide）并关闭弹窗", async () => {
    const onClose = vi.fn();
    render(<WorkspaceRemoveDialog workspace={{ workspaceId: "ws-b", rootPath: "/tmp/b" }} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "从列表移除" }));
    await waitFor(() => expect(vi.mocked(removeWorkspace)).toHaveBeenCalledWith("ws-b", "hide"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("删除本地数据需二次勾选，确认后按 purge 调用", async () => {
    const onClose = vi.fn();
    render(<WorkspaceRemoveDialog workspace={{ workspaceId: "ws-b", rootPath: "/tmp/b" }} onClose={onClose} />);
    fireEvent.click(screen.getByRole("radio", { name: /删除本地工作区数据/ }));
    const confirm = screen.getByRole("button", { name: "删除本地数据" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /我已知晓此操作不可恢复/ }));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(vi.mocked(removeWorkspace)).toHaveBeenCalledWith("ws-b", "purge"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("后端失败时保留弹窗并展示错误，不关闭", async () => {
    const onClose = vi.fn();
    vi.mocked(removeWorkspace).mockRejectedValueOnce(new Error("WS_REMOVE_FAILED: 数据库繁忙"));
    render(<WorkspaceRemoveDialog workspace={{ workspaceId: "ws-b", rootPath: "/tmp/b" }} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "从列表移除" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("移除失败");
    expect(alert.textContent).toContain("数据库繁忙");
    expect(onClose).not.toHaveBeenCalled();
  });
});
