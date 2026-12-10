// covers: BR-SYS-DATA-017
// covers: BR-SYS-DATA-013
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import defaultCapability from "../../../src-tauri/capabilities/default.json";
import { App } from "../../shell/App";
import { CloseConfirmDialog } from "./CloseConfirmDialog";
import { TabStrip } from "./TabStrip";
import { ContextMenu } from "./ContextMenu";
import { REFERENCE_MIME } from "../../services/referencePayload";
import { closeStore } from "../../store/closeStore";
import { deStore } from "../../store/deStore";
import { edStore } from "../../store/edStore";
import { tabsStore } from "../../store/tabsStore";
import { clampLayoutToViewport, MIN_CENTER_W } from "../../store/layoutStore";
import { WorkspaceSaveAll } from "./WorkspaceSaveAll";
import { LeftRail } from "./LeftRail";
import * as feDevLog from "../../services/feDevLog";
import { triggerUiSpotlight } from "../../services/uiCommandRegistry";
import { UiSpotlightOverlay, isRectOccludedByModal } from "./UiSpotlightOverlay";
import {
  Button,
  ContextMenu as UiContextMenu,
  Dialog,
  Input,
  Popover,
  SurfaceContextMenu,
  Toast,
  computeMenuPosition,
} from "../ui";
import { CommandPalette } from "./CommandPalette";
import { ShortcutHelpDialog } from "./ShortcutHelpDialog";
import {
  executeCommand,
  formatShortcut,
  installGlobalKeybindingDispatcher,
  registerCommand,
  resetCommandRegistryForTest,
} from "../../services/commandRegistry";
import { workspaceShell } from "../../store/workspaceShell";
import { WorkspaceRemoveDialog } from "../ws/WorkspaceRemoveDialog";

const saveAllMock = vi.hoisted(() => ({ saveAllOpenDocuments: vi.fn() }));
vi.mock("../../services/edService", () => saveAllMock);

// Migrated intact from src/shell/App.test.tsx.
{
const windowMock = vi.hoisted(() => {
  const state: {
    handler: ((event: { preventDefault: () => void }) => void | Promise<void>) | null;
    unlisten: ReturnType<typeof vi.fn>;
    onCloseRequested: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  } = {
    handler: null,
    unlisten: vi.fn(),
    onCloseRequested: vi.fn(),
    close: vi.fn(),
    destroy: vi.fn(),
  };
  state.onCloseRequested.mockImplementation(async (handler: typeof state.handler) => {
    state.handler = handler;
    return state.unlisten;
  });
  state.close.mockResolvedValue(undefined);
  state.destroy.mockResolvedValue(undefined);
  return state;
});

const tauriMock = vi.hoisted(() => ({ invoke: vi.fn() }));

const eventMock = vi.hoisted(() => {
  const state: {
    handler: (() => void) | null;
    handlers: Record<string, () => void>;
    unlisten: ReturnType<typeof vi.fn>;
    listen: ReturnType<typeof vi.fn>;
  } = {
    handler: null,
    handlers: {},
    unlisten: vi.fn(),
    listen: vi.fn(),
  };
  state.listen.mockImplementation(async (eventName: string, handler: () => void) => {
    state.handlers[eventName] = handler;
    if (eventName === "sys:exit-requested") {
      state.handler = handler;
    }
    return state.unlisten;
  });
  return state;
});

const workspaceServiceMock = vi.hoisted(() => ({
  restoreActiveWorkspace: vi.fn(),
  flushEditorStateBeforeExit: vi.fn(),
  loadRecentWorkspaces: vi.fn(),
  openWorkspace: vi.fn(),
  switchWorkspace: vi.fn(),
  closeWorkspace: vi.fn(),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: windowMock.onCloseRequested,
    close: windowMock.close,
    destroy: windowMock.destroy,
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMock.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventMock.listen }));

vi.mock("../../services/workspaceService", () => workspaceServiceMock);
vi.mock("../../shell/Welcome", () => ({ Welcome: () => null }));
vi.mock("../../shell/Workbench", () => ({ Workbench: () => null }));


const ok = <T,>(result: T) => ({ correlation_id: "app-test", result });

function mockInspectClose(pendingDiffCount: number, dirtyDocuments: { relPath: string; hasAcceptedAwaitingSave: boolean }[]) {
  tauriMock.invoke.mockImplementation(async (command: string, arg: unknown) => {
    if (command !== "dispatch") return undefined;
    const request = (arg as { request: { command: string } }).request;
    if (request.command === "sys.inspect_close") {
      return ok({ pendingDiffCount, dirtyDocuments });
    }
    return ok({});
  });
}

beforeEach(() => {
  windowMock.handler = null;
  windowMock.unlisten.mockClear();
  windowMock.onCloseRequested.mockClear();
  windowMock.close.mockClear();
  windowMock.destroy.mockClear();
  eventMock.handler = null;
  eventMock.handlers = {};
  eventMock.unlisten.mockClear();
  eventMock.listen.mockClear();
  tauriMock.invoke.mockReset();
  workspaceServiceMock.restoreActiveWorkspace.mockReset();
  workspaceServiceMock.flushEditorStateBeforeExit.mockReset();
  workspaceServiceMock.restoreActiveWorkspace.mockResolvedValue(undefined);
  workspaceServiceMock.flushEditorStateBeforeExit.mockResolvedValue(undefined);
  workspaceServiceMock.loadRecentWorkspaces.mockResolvedValue(undefined);
  closeStore.reset();
  mockInspectClose(0, []);
});

describe("App 关闭编排入口（APP-CLOSE-DIFF-LIFECYCLE-01）", () => {
  // covers: BR-SYS-STATE-004
  // 无残留 pending/dirty 时：先 flush 编辑器状态再清点，清点后再次 flush 并关闭窗口；窗口再次触发的
  // CloseRequested（closeService 内部调用 appWindow.close() 所致）不得再次拦截，否则应用永远关不掉。
  it("clean close: inspects via sys.inspect_close, flushes, and lets the internal re-close proceed unblocked", async () => {
    const { unmount } = render(<App />);
    await waitFor(() => expect(windowMock.onCloseRequested).toHaveBeenCalled());

    // EMB-2-1（P2-1/P2-2）：Spotlight 工业化回归——步骤序号、目标缺失、Esc 清理、模态遮挡判定。
    const overlayView = render(<UiSpotlightOverlay />);
    const anchorBtn = document.createElement("button");
    anchorBtn.setAttribute("data-ui-target", "toolbar-export");
    document.body.appendChild(anchorBtn);

    triggerUiSpotlight("toolbar-export", "点这里导出", undefined, { stepIndex: 2, stepTotal: 3 });
    await waitFor(() => expect(screen.getByTestId("ui-agent-spotlight")).toBeTruthy());
    expect(screen.getByTestId("ui-agent-spotlight-step").textContent).toContain("第 2/3 步");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("ui-agent-spotlight")).toBeNull());

    triggerUiSpotlight("missing-anchor", "目标缺失");
    await waitFor(() => expect(screen.queryByTestId("ui-agent-spotlight")).toBeNull());

    expect(
      isRectOccludedByModal({ left: 0, top: 0, right: 10, bottom: 10 }, [
        { left: -5, top: -5, right: 20, bottom: 20 },
      ]),
    ).toBe(true);
    expect(
      isRectOccludedByModal({ left: 0, top: 0, right: 10, bottom: 10 }, [
        { left: 50, top: 50, right: 60, bottom: 60 },
      ]),
    ).toBe(false);
    anchorBtn.remove();
    overlayView.unmount();

    const event = { preventDefault: vi.fn() };
    await windowMock.handler?.(event);
    await waitFor(() => expect(windowMock.close).toHaveBeenCalled());

    expect(event.preventDefault).toHaveBeenCalled();
    expect(workspaceServiceMock.flushEditorStateBeforeExit).toHaveBeenCalled();
    expect(windowMock.close).toHaveBeenCalledTimes(1);
    expect(closeStore.getSnapshot().phase).toBe("closing");

    // closeService 内部调用 appWindow.close() 会再次触发 CloseRequested；此时 phase 已是
    // "closing"，App 的处理器必须直接放行（不 preventDefault），否则窗口永远无法真正关闭。
    const secondEvent = { preventDefault: vi.fn() };
    await windowMock.handler?.(secondEvent);
    expect(secondEvent.preventDefault).not.toHaveBeenCalled();
    // 首次用于让 inspect_close 看到最新数据库快照，第二次是实际关窗前的最终 flush。
    expect(workspaceServiceMock.flushEditorStateBeforeExit).toHaveBeenCalledTimes(2);
    expect(windowMock.close).toHaveBeenCalledTimes(1); // 未重复触发关闭编排

    unmount();
  });

  // covers: BR-SYS-STATE-004
  // 存在残留 pending diff 时：不得直接关闭，必须停在 awaitingDecision 呈现决策入口。
  it("residual pending diff: does not close the window, enters awaitingDecision instead", async () => {
    mockInspectClose(2, []);
    const { unmount } = render(<App />);
    await waitFor(() => expect(windowMock.onCloseRequested).toHaveBeenCalled());

    const event = { preventDefault: vi.fn() };
    await windowMock.handler?.(event);
    await waitFor(() => expect(closeStore.getSnapshot().phase).toBe("awaitingDecision"));

    expect(event.preventDefault).toHaveBeenCalled();
    expect(windowMock.close).not.toHaveBeenCalled();
    expect(closeStore.getSnapshot().pendingDiffCount).toBe(2);

    unmount();
  });

  // covers: BR-SYS-STATE-004
  it("Cmd+Q/Dock 的后端退出事件也进入同一决策入口，不直接关闭窗口", async () => {
    mockInspectClose(1, []);
    const { unmount } = render(<App />);
    await waitFor(() => expect(eventMock.listen).toHaveBeenCalledWith("sys:exit-requested", expect.any(Function)));

    eventMock.handler?.();
    await waitFor(() => expect(closeStore.getSnapshot().phase).toBe("awaitingDecision"));

    expect(windowMock.close).not.toHaveBeenCalled();
    expect(closeStore.getSnapshot().pendingDiffCount).toBe(1);
    unmount();
  });

  // covers: BR-ED-STATE-001
  // Tauri v2 capability 必须授权 close/destroy，否则真实窗口关闭会被拦截后卡住。
  it("declares Tauri permissions required by the close persistence hook", () => {
    const capability = defaultCapability as { permissions: string[] };

    expect(capability.permissions).toContain("core:window:allow-close");
    expect(capability.permissions).toContain("core:window:allow-destroy");
  });

  it("sys:menu-select-all 在输入框获焦时原生全选，否则派发可取消的 binder:select-all 事件", async () => {
    const { unmount } = render(<App />);
    await waitFor(() =>
      expect(eventMock.listen).toHaveBeenCalledWith("sys:menu-select-all", expect.any(Function)),
    );

    const onSelectAll = vi.fn((e: Event) => e.preventDefault());
    window.addEventListener("binder:select-all", onSelectAll);
    try {
      // 1. 普通文档焦点：派发 binder:select-all 交由当前活跃视图接管
      eventMock.handlers["sys:menu-select-all"]?.();
      expect(onSelectAll).toHaveBeenCalledTimes(1);

      // 2. 输入控件获焦：直接原生 select()，不抢占输入控件
      const input = document.createElement("input");
      input.value = "hello binder";
      document.body.appendChild(input);
      input.focus();
      const selectSpy = vi.spyOn(input, "select");
      try {
        eventMock.handlers["sys:menu-select-all"]?.();
        expect(selectSpy).toHaveBeenCalledTimes(1);
        expect(onSelectAll).toHaveBeenCalledTimes(1);
      } finally {
        input.remove();
      }
    } finally {
      window.removeEventListener("binder:select-all", onSelectAll);
      unmount();
    }
  });
});
}

// Migrated intact from src/components/shell/CloseConfirmDialog.test.tsx.
{
const closeServiceMock = vi.hoisted(() => ({
  cancelClose: vi.fn(),
  submitDecision: vi.fn(),
  forceQuit: vi.fn(),
}));
vi.mock("../../services/closeService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/closeService")>();
  return {
    ...actual,
    cancelClose: closeServiceMock.cancelClose,
    submitDecision: closeServiceMock.submitDecision,
    forceQuit: closeServiceMock.forceQuit,
  };
});

beforeEach(() => {
  closeStore.reset();
  closeServiceMock.cancelClose.mockReset();
  closeServiceMock.submitDecision.mockReset();
  closeServiceMock.forceQuit.mockReset();
});

afterEach(() => {
  cleanup();
  closeStore.reset();
});

describe("CloseConfirmDialog（BR-SYS-STATE-004 关闭前处理弹窗）", () => {
  // covers: BR-SYS-STATE-004
  it("idle 态不渲染", () => {
    const { container } = render(<CloseConfirmDialog />);
    expect(container.firstChild).toBeNull();
  });

  // covers: BR-SYS-STATE-004
  it("closing 态不渲染（已进入实际关闭流程，不应再打断）", () => {
    closeStore.setClosing();
    const { container } = render(<CloseConfirmDialog />);
    expect(container.firstChild).toBeNull();
  });

  // covers: BR-SYS-STATE-004
  it("awaitingDecision：未选择前确认按钮禁用", () => {
    closeStore.setAwaitingDecision(2, [{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);
    const closeView = render(<CloseConfirmDialog />);

    expect((screen.getByRole("button", { name: "关闭应用" }) as HTMLButtonElement).disabled).toBe(true);

    // Phase 1A · aria-labelledby + 初始焦点 + Esc 关闭（不改 closeService 协议）
    const dialog = screen.getByRole("dialog");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy as string)?.textContent).toBe("关闭前处理");
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(closeServiceMock.cancelClose).toHaveBeenCalledTimes(1);
    closeView.unmount();

    // UI Phase 2 · Dialog 原语：焦点环 / Tab 循环 / Esc / busy 阻断 / 关闭归还
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.textContent = "打开测试对话框";
    document.body.appendChild(trigger);
    trigger.focus();
    const onDialogClose = vi.fn();
    const dialogView = render(
      <Dialog open onClose={onDialogClose} title="测试对话框" description="统一壳层">
        <Button variant="primary">第一</Button>
        <Input label="名称" error="必填" />
        <Button>最后</Button>
      </Dialog>,
    );
    const rawDialog = screen.getByRole("dialog", { name: "测试对话框" });
    expect(rawDialog.contains(document.activeElement)).toBe(true);
    const first = screen.getByRole("button", { name: "第一" });
    const last = screen.getByRole("button", { name: "最后" });
    expect(first.className).toContain("ui-btn--primary");
    const input = screen.getByLabelText("名称") as HTMLInputElement;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("必填")).toBeTruthy();
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDialogClose).toHaveBeenCalledTimes(1);
    dialogView.unmount();
    expect(document.activeElement).toBe(trigger);

    const toastView = render(<Toast open tone="error" message="保存失败" />);
    expect(screen.getByText("保存失败").closest('[role="alert"]')).toBeTruthy();
    toastView.unmount();

    const busyClose = vi.fn();
    const busyView = render(
      <Dialog open busy onClose={busyClose} title="忙碌对话框">
        <Button>确定</Button>
      </Dialog>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(busyClose).not.toHaveBeenCalled();
    busyView.unmount();

    // UI Phase 3 · Popover：打开落焦 / Esc / 外部点击 / 关闭归还
    const popAnchor = document.createElement("button");
    popAnchor.type = "button";
    popAnchor.textContent = "打开浮层";
    document.body.appendChild(popAnchor);
    popAnchor.focus();
    const onPopoverClose = vi.fn();
    const popView = render(
      <Popover
        open
        onClose={onPopoverClose}
        anchorRef={{ current: popAnchor }}
        ariaLabel="测试浮层"
      >
        <Button>内部操作</Button>
      </Popover>,
    );
    const popover = screen.getByRole("dialog", { name: "测试浮层" });
    expect(popover.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onPopoverClose).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    expect(onPopoverClose).toHaveBeenCalledTimes(2);
    popView.unmount();
    expect(document.activeElement).toBe(popAnchor);
    popAnchor.remove();
    trigger.remove();
  });

  // covers: BR-SYS-STATE-004（2026-07-20 人类决策 2：接受全部强制耦合保存）
  it("选择接受全部后，未保存文件的放弃选项被禁用且保存被强制选中", () => {
    closeStore.setAwaitingDecision(2, [{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);
    render(<CloseConfirmDialog />);

    fireEvent.click(screen.getByRole("button", { name: /接受全部/ }));

    const saveRadio = screen.getByLabelText(/保存修改/) as HTMLInputElement;
    const discardRadio = screen.getByLabelText(/放弃修改/) as HTMLInputElement;
    expect(saveRadio.checked).toBe(true);
    expect(discardRadio.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "关闭应用" }) as HTMLButtonElement).disabled).toBe(false);
  });

  // covers: BR-SYS-STATE-004
  it("拒绝全部 + 放弃修改 → 提交 rejectAllAndDiscard", () => {
    closeStore.setAwaitingDecision(1, [{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);
    render(<CloseConfirmDialog />);

    fireEvent.click(screen.getByRole("button", { name: /拒绝全部/ }));
    fireEvent.click(screen.getByLabelText(/放弃修改/));
    fireEvent.click(screen.getByRole("button", { name: "关闭应用" }));

    expect(closeServiceMock.submitDecision).toHaveBeenCalledWith("rejectAllAndDiscard");
  });

  // covers: BR-SYS-STATE-004
  it("只有未保存文件、无 diff 时不展示 AI 修改分区", () => {
    closeStore.setAwaitingDecision(0, [{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);
    render(<CloseConfirmDialog />);

    expect(screen.queryByText("AI 修改")).toBeNull();
    expect(screen.getByText("未保存文件")).toBeTruthy();
  });

  // covers: BR-SYS-STATE-006（2026-07-20 人类决策 3：强制退出仅在失败后作为显式兜底出现）
  it("无失败时不展示强制退出；失败后展示且可触发", () => {
    closeStore.setAwaitingDecision(1, []);
    const { rerender } = render(<CloseConfirmDialog />);
    expect(screen.queryByText(/强制退出/)).toBeNull();

    closeStore.setFailed("保存失败：磁盘冲突");
    rerender(<CloseConfirmDialog />);
    const forceBtn = screen.getByRole("button", { name: /强制退出/ });
    fireEvent.click(forceBtn);
    expect(closeServiceMock.forceQuit).toHaveBeenCalled();
  });

  // covers: BR-SYS-STATE-004
  it("取消按钮调用 cancelClose", () => {
    closeStore.setAwaitingDecision(1, []);
    render(<CloseConfirmDialog />);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(closeServiceMock.cancelClose).toHaveBeenCalled();
  });
});
}

// Migrated intact from src/components/shell/TabStrip.test.tsx.
{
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

beforeEach(() => {
  Object.defineProperty(globalThis, "CSS", {
    value: { escape: (value: string) => value },
    configurable: true,
  });
  Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", {
    value: vi.fn(),
    configurable: true,
  });
  tabsStore.reset();
  edStore.reset();
  deStore.reset();
});

afterEach(cleanup);

describe("TabStrip · 文档引用拖出", () => {
  it("标签拖出时经统一 drag session 通道写入 ReferencePayload（REF-REFERENCE-REPAIR-01 F1）", () => {
    tabsStore.openDoc("notes/a.md");
    tabsStore.openDoc("notes/b.md");
    const { container } = render(<TabStrip />);
    const tab = container.querySelector("[data-tab-id]") as HTMLElement;
    const mains = Array.from(container.querySelectorAll<HTMLElement>(".tab-main"));
    const firstId = tabsStore.getSnapshot().tabs[0].id;
    const { values, dataTransfer } = dragData();

    // Phase 1A · roving tabIndex / 方向键焦点 / Enter 激活 / 关闭按钮为 tab 的兄弟节点
    expect(mains).toHaveLength(2);
    expect(mains[0].getAttribute("role")).toBe("tab");
    expect(mains[0].getAttribute("tabindex")).toBe("-1");
    expect(mains[1].getAttribute("tabindex")).toBe("0");
    const closeButton = container.querySelector<HTMLElement>(".tab-close");
    expect(closeButton).toBeTruthy();
    expect(closeButton?.closest('[role="tab"]')).toBeNull();
    expect(closeButton?.parentElement).toBe(mains[0].parentElement);
    mains[1].focus();
    fireEvent.keyDown(mains[1], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(mains[0]);
    expect(mains[0].getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(mains[0], { key: "Enter" });
    expect(tabsStore.getSnapshot().activeTabId).toBe(firstId);

    // Phase 1A · 1080px 三栏联合钳制：center 不得为负，且保留 MIN_CENTER_W
    const clamped = clampLayoutToViewport(520, 620, 1080);
    expect(clamped.sideW).toBe(384);
    expect(clamped.chatW).toBe(280);
    expect(1080 - 44 - 6 * 2 - clamped.sideW - clamped.chatW).toBe(MIN_CENTER_W);

    fireEvent.dragStart(tab, { dataTransfer });

    expect(JSON.parse(values.get(REFERENCE_MIME) ?? "{}")).toEqual({ kind: "doc", relPath: "notes/a.md" });
    expect(values.get("text/plain")).toMatch(/^binder-ref:/);
  });
});

describe("TabStrip · 标签右键（CTX-MENU-01）", () => {
  afterEach(() => {
    tabsStore.reset();
  });

  it("右键标签弹出「关闭标签」菜单项，触发后关闭标签", () => {
    tabsStore.openDoc("notes/a.md");
    const { container, unmount } = render(<TabStrip />);
    const tab = container.querySelector("[data-tab-id]") as HTMLElement;

    fireEvent.contextMenu(tab);
    const item = screen.getByRole("menuitem", { name: "关闭标签" });
    expect(item).toBeTruthy();

    fireEvent.mouseDown(item);
    // 唯一标签关闭后保留空标签栏：顶部 34px 灰色条继续承担三栏对齐与窗口拖拽区。
    expect(screen.queryByRole("tablist")).not.toBeNull();
    expect(container.querySelectorAll("[data-tab-id]")).toHaveLength(0);
    unmount();

    // 常规文档未保存（dirty）标签关闭不弹窗打断：静默降级为后台无头 LogicalState 保留未保存内容
    tabsStore.openDoc("notes/dirty.md");
    edStore.loadDoc("notes/dirty.md", "草稿内容", "new");
    edStore.setTabState("notes/dirty.md", "dirty");
    const dirtyRender = render(<TabStrip />);
    fireEvent.click(dirtyRender.container.querySelector(".tab-close") as HTMLElement);
    expect(screen.queryByRole("alertdialog", { name: "关闭未保存标签确认" })).toBeNull();
    expect(tabsStore.getSnapshot().tabs).toHaveLength(0);
    expect(edStore.getSnapshot().sessions["notes/dirty.md"]).toMatchObject({
      content: "草稿内容",
      tabState: "dirty",
      isHeadless: true,
    });
  });

  it("右键不触发标签激活/拖动", () => {
    tabsStore.openDoc("a.md");
    tabsStore.openDoc("b.md");
    const { container } = render(<TabStrip />);
    const tabs = Array.from(container.querySelectorAll("[data-tab-id]")) as HTMLElement[];
    const activeBefore = tabsStore.getSnapshot().activeTabId;

    fireEvent.contextMenu(tabs[0]);
    // 菜单打开但激活标签未变
    expect(tabsStore.getSnapshot().activeTabId).toBe(activeBefore);
    expect(screen.getByRole("menuitem", { name: "关闭标签" })).toBeTruthy();

    // 原生 DOCX 预览标签额外提供编辑草稿入口（ED-X-D-01 §13）
    tabsStore.reset();
    tabsStore.openPreview("docs/native.docx");
    const previewView = render(<TabStrip />);
    const previewTab = previewView.container.querySelector("[data-tab-id]") as HTMLElement;
    fireEvent.contextMenu(previewTab);
    expect(screen.getByRole("menuitem", { name: "创建编辑草稿" })).toBeTruthy();
    previewView.unmount();
  });

  it("SYS-IC-03: 标签右键补齐关闭其他/关闭右侧/关闭全部已保存标签并显示快捷键列", () => {
    tabsStore.openDoc("a.md");
    tabsStore.openDoc("b.md");
    tabsStore.openDoc("c.md");
    edStore.loadDoc("b.md", "未保存内容", "new");
    edStore.setTabState("b.md", "dirty");
    const { container, unmount } = render(<TabStrip />);

    // 右键第一个标签：触发「关闭全部已保存标签」只关闭干净标签 a.md / c.md，保留 dirty 的 b.md
    const firstTab = container.querySelectorAll<HTMLElement>("[data-tab-id]")[0];
    fireEvent.contextMenu(firstTab);
    expect(screen.getByRole("menuitem", { name: "关闭标签" }).textContent).toContain(formatShortcut("Mod+W") ?? "W");
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "关闭全部已保存标签" }));
    expect(tabsStore.getSnapshot().tabs.map((t) => t.path)).toEqual(["b.md"]);

    // 再打开两个标签，验证「关闭右侧标签」与「关闭其他标签」
    act(() => {
      tabsStore.openDoc("d.md");
      tabsStore.openDoc("e.md");
    });
    const tabsNow = container.querySelectorAll<HTMLElement>("[data-tab-id]");
    fireEvent.contextMenu(tabsNow[1]); // d.md
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "关闭右侧标签" }));
    expect(tabsStore.getSnapshot().tabs.map((t) => t.path)).toEqual(["b.md", "d.md"]);

    const tabsAfterRight = container.querySelectorAll<HTMLElement>("[data-tab-id]");
    fireEvent.contextMenu(tabsAfterRight[1]); // d.md
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "关闭其他标签" }));
    expect(tabsStore.getSnapshot().tabs.map((t) => t.path)).toEqual(["d.md"]);
    unmount();
  });

  it("SYS-IC-03: Mod+1..9 快捷键按序号切换标签，Mod+9 切至最后一个标签", () => {
    resetCommandRegistryForTest();
    tabsStore.openDoc("t1.md");
    tabsStore.openDoc("t2.md");
    tabsStore.openDoc("t3.md");
    const stopDispatcher = installGlobalKeybindingDispatcher({ platform: "mac" });
    const { unmount } = render(<TabStrip />);
    try {
      const [t1, t2, t3] = tabsStore.getSnapshot().tabs;
      fireEvent.keyDown(window, { key: "1", metaKey: true });
      expect(tabsStore.getSnapshot().activeTabId).toBe(t1.id);
      fireEvent.keyDown(window, { key: "2", metaKey: true });
      expect(tabsStore.getSnapshot().activeTabId).toBe(t2.id);
      fireEvent.keyDown(window, { key: "9", metaKey: true });
      expect(tabsStore.getSnapshot().activeTabId).toBe(t3.id);
    } finally {
      unmount();
      stopDispatcher();
      resetCommandRegistryForTest();
    }
  });

});

describe("ContextMenu 统一右键菜单（CTX-MENU-01）", () => {
  it("渲染菜单项，点击触发 onSelect 并关闭", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <ContextMenu
        items={[{ type: "item", id: "accept", label: "接受", onSelect }]}
        x={10}
        y={10}
        onClose={onClose}
      />,
    );
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "接受" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc 关闭菜单", () => {
    const onClose = vi.fn();
    const { container } = render(
      <ContextMenu
        items={[{ type: "item", id: "a", label: "项", onSelect: vi.fn() }]}
        x={10}
        y={10}
        onClose={onClose}
      />,
    );
    fireEvent.keyDown(container.querySelector(".ctx-menu") as HTMLElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("方向键导航跳过禁用项与分隔线，Enter 触发可选项", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <ContextMenu
        items={[
          { type: "item", id: "a", label: "A", onSelect },
          { type: "item", id: "b", label: "禁用B", disabled: true, onSelect: vi.fn() },
          { type: "separator", id: "s" },
          { type: "item", id: "c", label: "C", onSelect },
        ]}
        x={10}
        y={10}
        onClose={vi.fn()}
      />,
    );
    const menu = container.querySelector(".ctx-menu") as HTMLElement;
    fireEvent.keyDown(menu, { key: "ArrowDown" }); // A → C（跳过禁用与分隔线）
    fireEvent.keyDown(menu, { key: "ArrowDown" }); // C → A（循环）
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);

    // UI Phase 2 · 原语 ContextMenu：Home/End + ArrowDown + Enter + 关闭
    const uiOnSelect = vi.fn();
    const uiOnClose = vi.fn();
    const uiView = render(
      <UiContextMenu
        ariaLabel="UI 菜单"
        items={[
          { type: "item", id: "a", label: "甲", onSelect: vi.fn() },
          { type: "separator", id: "s" },
          { type: "item", id: "b", label: "乙", onSelect: uiOnSelect },
        ]}
        x={10}
        y={10}
        onClose={uiOnClose}
      />,
    );
    const uiMenu = screen.getByRole("menu", { name: "UI 菜单" });
    fireEvent.keyDown(uiMenu, { key: "End" });
    expect(document.activeElement?.textContent).toBe("乙");
    fireEvent.keyDown(uiMenu, { key: "Home" });
    expect(document.activeElement?.textContent).toBe("甲");
    fireEvent.keyDown(uiMenu, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("乙");
    fireEvent.keyDown(uiMenu, { key: "Enter" });
    expect(uiOnSelect).toHaveBeenCalledTimes(1);
    expect(uiOnClose).toHaveBeenCalledTimes(1);
    uiView.unmount();
  });

  it("backdrop 点击关闭", () => {
    const onClose = vi.fn();
    const { container } = render(
      <ContextMenu
        items={[{ type: "item", id: "a", label: "项", onSelect: vi.fn() }]}
        x={10}
        y={10}
        onClose={onClose}
      />,
    );
    fireEvent.click(container.querySelector(".ctx-menu-backdrop") as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disabled 菜单项不可触发；separator 渲染分隔线", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <ContextMenu
        items={[
          { type: "item", id: "del", label: "删除", danger: true, disabled: true, onSelect },
          { type: "separator", id: "s" },
        ]}
        x={10}
        y={10}
        onClose={vi.fn()}
      />,
    );
    const item = screen.getByRole("menuitem", { name: "删除" }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(container.querySelector(".ctx-menu-sep")).toBeTruthy();
    fireEvent.mouseDown(item);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("SYS-IC-01: 统一 ContextMenu 支持四边翻转、快捷键列、勾选态、一级子菜单键盘导航与 SurfaceContextMenu 自动汇聚", () => {
    expect(computeMenuPosition(980, 760, 200, 150, 1000, 800)).toEqual({ left: 780, top: 610 });

    const onSubSelect = vi.fn();
    const onClose = vi.fn();
    const view = render(
      <UiContextMenu
        ariaLabel="增强菜单"
        items={[
          { type: "item", id: "chk", label: "显示侧栏", checked: true, shortcut: "⌘B", onSelect: vi.fn() },
          {
            type: "item",
            id: "new",
            label: "新建",
            submenu: [
              { type: "item", id: "new-doc", label: "新建文档", shortcut: "⌘N", onSelect: onSubSelect },
            ],
          },
        ]}
        x={20}
        y={20}
        onClose={onClose}
      />,
    );
    const checkedItem = screen.getByRole("menuitemcheckbox", { name: "显示侧栏" });
    expect(checkedItem.getAttribute("aria-checked")).toBe("true");
    expect(view.container.textContent).toContain("⌘B");

    const menu = screen.getByRole("menu", { name: "增强菜单" });
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.keyDown(menu, { key: "ArrowRight" });
    expect(screen.getByRole("menu", { name: "新建" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "新建文档" }));
    expect(onSubSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();

    resetCommandRegistryForTest();
    const onSurfaceAction = vi.fn();
    const dispose = registerCommand({
      id: "test.surface_copy",
      label: "复制块",
      category: "edit",
      shortcut: "Mod+Shift+C",
      contextMenus: [{ surface: "preview.content", group: "copy", order: 1 }],
      run: onSurfaceAction,
    });
    try {
      const surfaceView = render(
        <SurfaceContextMenu surface="preview.content" x={10} y={10} onClose={vi.fn()} />,
      );
      fireEvent.mouseDown(screen.getByRole("menuitem", { name: "复制块" }));
      expect(onSurfaceAction).toHaveBeenCalledTimes(1);
      surfaceView.unmount();

      const helpView = render(<ShortcutHelpDialog open onClose={vi.fn()} />);
      expect(screen.getByRole("dialog", { name: "快捷键速查" })).toBeTruthy();
      expect(screen.getByText("复制块")).toBeTruthy();
      helpView.unmount();
    } finally {
      dispose();
      resetCommandRegistryForTest();
    }
  });
});
describe("WorkspaceSaveAll（REQ-ED-019 / SYS-IC-03 工作区级保存全部）", () => {
  beforeEach(() => {
    resetCommandRegistryForTest();
    saveAllMock.saveAllOpenDocuments.mockReset();
    saveAllMock.saveAllOpenDocuments.mockResolvedValue({ saved: ["a.md"], failed: [], skipped: [] });
  });

  afterEach(() => {
    resetCommandRegistryForTest();
  });

  it("⌘⇧S 与 doc.save_all 触发保存全部并显示结果，且不再捕获独占普通 ⌘S", async () => {
    render(<WorkspaceSaveAll />);
    // 普通 ⌘S 不再被 WorkspaceSaveAll 劫持（归还活动编辑器单文档保存）
    fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true });
    expect(saveAllMock.saveAllOpenDocuments).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, shiftKey: true });
    await waitFor(() => expect(saveAllMock.saveAllOpenDocuments).toHaveBeenCalledOnce());
    expect(await screen.findByText("已保存 1 个文档")).toBeTruthy();

    saveAllMock.saveAllOpenDocuments.mockClear();
    await executeCommand("doc.save_all");
    expect(saveAllMock.saveAllOpenDocuments).toHaveBeenCalledOnce();
  });

  it("Ctrl+Shift+S 兼容非 macOS，Alt/重复/IME 组合态不触发", async () => {
    render(<WorkspaceSaveAll />);
    fireEvent.keyDown(window, { key: "s", code: "KeyS", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(saveAllMock.saveAllOpenDocuments).toHaveBeenCalledOnce());

    saveAllMock.saveAllOpenDocuments.mockClear();
    fireEvent.keyDown(window, { key: "s", code: "KeyS", ctrlKey: true });
    fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, shiftKey: true, altKey: true });
    fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, shiftKey: true, repeat: true });
    fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, shiftKey: true, isComposing: true });
    expect(saveAllMock.saveAllOpenDocuments).not.toHaveBeenCalled();
  });

  // covers: BR-SYS-STATE-004
  it("冲突失败保留在提示中并可展开查看，不伪装成功且向 devTrace 上报 save_all.failed", async () => {
    const devTraceSpy = vi.spyOn(feDevLog, "devTrace");
    saveAllMock.saveAllOpenDocuments.mockResolvedValue({
      saved: ["a.md"],
      failed: [{ relPath: "b.md", message: "磁盘内容已变化", conflict: true }],
      skipped: [],
    });
    try {
      render(<WorkspaceSaveAll />);
      fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, shiftKey: true });
      expect(await screen.findByText("已保存 1 个，1 个失败")).toBeTruthy();
      fireEvent.click(screen.getByText("查看失败文档"));
      expect(screen.getByText("b.md")).toBeTruthy();
      expect(screen.getByText("磁盘内容已变化")).toBeTruthy();
      expect(devTraceSpy).toHaveBeenCalledWith(
        "ED_SAVE",
        "WARN",
        "save_all.failed",
        "saved=1 failed=1",
        expect.objectContaining({
          status: "partial_failure",
          meta: expect.objectContaining({
            savedCount: 1,
            failedCount: 1,
            failedPaths: ["b.md"],
            failedReasons: ["磁盘内容已变化"],
          }),
        }),
      );
    } finally {
      devTraceSpy.mockRestore();
    }
  });

  it("卸载后不再监听窗口快捷键并注销 doc.save_all", async () => {
    const { unmount } = render(<WorkspaceSaveAll />);
    unmount();
    fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, shiftKey: true });
    expect(await executeCommand("doc.save_all")).toBe(false);
    expect(saveAllMock.saveAllOpenDocuments).not.toHaveBeenCalled();
  });
});

describe("LeftRail · 侧栏顺序与工作区精简", () => {
  afterEach(() => {
    cleanup();
  });

  it("按 工作区→Agent→记忆库→知识库→效率库→拓展 顺序渲染，且不再展示编辑/构建子模式", () => {
    const onChange = vi.fn();
    const { container, unmount } = render(<LeftRail active="files" onChange={onChange} />);

    const primaryTargets = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button.rail-btn:not(.rail-settings)[data-ui-target^='nav-']"),
    ).map((btn) => ({
      target: btn.getAttribute("data-ui-target"),
      label: btn.getAttribute("title"),
    }));
    expect(primaryTargets).toEqual([
      { target: "nav-files-btn", label: "工作区" },
      { target: "nav-agent-btn", label: "Agent" },
      { target: "nav-memory-btn", label: "记忆库" },
      { target: "nav-knowledge-btn", label: "知识库" },
      { target: "nav-efficiency-btn", label: "效率库" },
      { target: "nav-extensions-btn", label: "拓展" },
    ]);

    expect(screen.queryByRole("group", { name: "工作台模式" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull();
    expect(screen.queryByRole("button", { name: "构建" })).toBeNull();

    fireEvent.click(screen.getByTitle("Agent"));
    expect(onChange).toHaveBeenLastCalledWith("agent");
    fireEvent.click(screen.getByTitle("效率库"));
    expect(onChange).toHaveBeenLastCalledWith("efficiency");
    fireEvent.click(screen.getByTitle("拓展"));
    expect(onChange).toHaveBeenLastCalledWith("extensions");

    unmount();
    // UI Phase 2 · WorkspaceRemoveDialog 双入口复用：WorkspaceMenu（LeftRail logo）打开共享 Dialog
    workspaceShell._projectActive({ workspaceId: "ws-a", rootPath: "/tmp/a" });
    workspaceShell._projectRecent([{ workspaceId: "ws-b", rootPath: "/tmp/b" }]);
    const menuView = render(<LeftRail active="files" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "workspace 菜单" }));
    fireEvent.click(screen.getByRole("button", { name: "从最近列表移除 /tmp/b" }));
    expect(screen.getByRole("dialog", { name: "移除工作区" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /从最近列表移除/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "从列表移除" })).toBeTruthy();
    menuView.unmount();

    // Welcome 入口复用同一组件（直接以第二个 workspace 渲染，验证组件与数据解耦）
    const welcomeEntry = render(
      <WorkspaceRemoveDialog
        workspace={{ workspaceId: "ws-c", rootPath: "/tmp/c" }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog", { name: "移除工作区" })).toBeTruthy();
    expect(screen.getByText("/tmp/c")).toBeTruthy();
    welcomeEntry.unmount();
    workspaceShell._projectActive(null);
    workspaceShell._projectRecent([]);
  });
});

describe("SYS-IC-04 · IME 守卫、右键焦点保护与命令面板", () => {
  afterEach(() => {
    cleanup();
    resetCommandRegistryForTest();
  });

  it("P0-8: Dialog 与 Popover 在 IME 组合态按 Esc 不误关，非组合态正常关闭", () => {
    const onDialogClose = vi.fn();
    const dialogView = render(
      <Dialog open onClose={onDialogClose} title="IME 测试弹窗">
        <Button>按钮</Button>
      </Dialog>,
    );
    fireEvent.keyDown(document, { key: "Escape", isComposing: true });
    fireEvent.keyDown(document, { key: "Escape", keyCode: 229 });
    expect(onDialogClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDialogClose).toHaveBeenCalledTimes(1);
    dialogView.unmount();

    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    const onPopoverClose = vi.fn();
    const popView = render(
      <Popover open onClose={onPopoverClose} anchorRef={{ current: anchor }} ariaLabel="IME 浮层">
        <Button>内容</Button>
      </Popover>,
    );
    try {
      fireEvent.keyDown(document, { key: "Escape", isComposing: true });
      expect(onPopoverClose).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onPopoverClose).toHaveBeenCalledTimes(1);
    } finally {
      popView.unmount();
      anchor.remove();
    }
  });

  it("ContextMenu 选择菜单项后不抢回焦点，Esc 关闭时仍归还焦点", () => {
    const trigger = document.createElement("button");
    const inlineInput = document.createElement("input");
    document.body.appendChild(trigger);
    document.body.appendChild(inlineInput);
    try {
      // 1. 选择菜单项打开内联输入框并聚焦：卸载时不得把焦点抢回 trigger
      trigger.focus();
      let open = true;
      const view = render(
        <UiContextMenu
          ariaLabel="焦点测试菜单"
          items={[
            {
              type: "item",
              id: "rename",
              label: "重命名",
              onSelect: () => {
                inlineInput.focus();
              },
            },
          ]}
          x={10}
          y={10}
          onClose={() => {
            open = false;
          }}
        />,
      );
      fireEvent.click(screen.getByRole("menuitem", { name: "重命名" }));
      expect(open).toBe(false);
      view.unmount();
      expect(document.activeElement).toBe(inlineInput);

      // 2. 按 Esc 取消菜单：卸载时归还焦点给 trigger
      trigger.focus();
      const escClose = vi.fn();
      const escView = render(
        <UiContextMenu
          ariaLabel="Esc 归还菜单"
          items={[{ type: "item", id: "a", label: "项", onSelect: vi.fn() }]}
          x={10}
          y={10}
          onClose={escClose}
        />,
      );
      fireEvent.keyDown(screen.getByRole("menu", { name: "Esc 归还菜单" }), { key: "Escape" });
      expect(escClose).toHaveBeenCalledTimes(1);
      escView.unmount();
      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
      inlineInput.remove();
    }
  });

  it("CommandPalette 自动从 CommandRegistry 派生可执行命令，支持搜索、键盘导航与执行", () => {
    resetCommandRegistryForTest();
    const runSave = vi.fn();
    const runTheme = vi.fn();
    const d1 = registerCommand({
      id: "doc.save",
      label: "保存文档",
      category: "file",
      shortcut: "Mod+S",
      nativeMenu: true,
      run: runSave,
    });
    const d2 = registerCommand({
      id: "view.theme.dark",
      label: "深色外观",
      category: "view",
      nativeMenu: true,
      run: runTheme,
    });
    const d3 = registerCommand({
      id: "fileTree.only_ctx",
      label: "仅右键项",
      contextMenus: [{ surface: "fileTree.file", group: "ops", order: 1 }],
      run: vi.fn(),
    });
    const d4 = registerCommand({
      id: "doc.disabled",
      label: "已禁用项",
      nativeMenu: true,
      disabled: () => true,
      run: vi.fn(),
    });
    const onClose = vi.fn();
    try {
      render(<CommandPalette open onClose={onClose} />);
      expect(screen.getByRole("option", { name: /保存文档/ })).toBeTruthy();
      expect(screen.getByRole("option", { name: /深色外观/ })).toBeTruthy();
      // 仅右键 target 项与禁用项不得出现在命令面板
      expect(screen.queryByRole("option", { name: /仅右键项/ })).toBeNull();
      expect(screen.queryByRole("option", { name: /已禁用项/ })).toBeNull();

      const searchInput = screen.getByLabelText("搜索命令");
      fireEvent.change(searchInput, { target: { value: "深色" } });
      expect(screen.queryByRole("option", { name: /保存文档/ })).toBeNull();
      expect(screen.getByRole("option", { name: /深色外观/ })).toBeTruthy();

      // IME 组合态按 Enter 不触发执行
      fireEvent.keyDown(searchInput, { key: "Enter", isComposing: true });
      expect(runTheme).not.toHaveBeenCalled();

      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(runTheme).toHaveBeenCalledTimes(1);
    } finally {
      d4();
      d3();
      d2();
      d1();
    }
  });

  it("SYS-IC-05: ContextMenu 外层滚动与缩放自动收起（菜单内滚动不误关），backdrop 右键一步穿透重定位", async () => {
    const onClose = vi.fn();
    const target = document.createElement("div");
    document.body.appendChild(target);
    const onUnderlyingCtx = vi.fn();
    target.addEventListener("contextmenu", onUnderlyingCtx);
    const origElemFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      value: vi.fn(() => target),
      configurable: true,
    });
    const { container, unmount } = render(
      <UiContextMenu
        ariaLabel="滚动与穿透测试菜单"
        items={[{ type: "item", id: "copy", label: "复制", onSelect: vi.fn() }]}
        x={20}
        y={20}
        onClose={onClose}
      />,
    );
    try {
      const menuEl = screen.getByRole("menu", { name: "滚动与穿透测试菜单" });
      // 菜单内部滚动不触发关闭
      fireEvent.scroll(menuEl);
      expect(onClose).not.toHaveBeenCalled();

      // 外层容器滚动自动收起
      fireEvent.scroll(target);
      expect(onClose).toHaveBeenCalledTimes(1);

      // 窗口缩放自动收起
      fireEvent(window, new Event("resize"));
      expect(onClose).toHaveBeenCalledTimes(2);

      // backdrop 右键：关闭旧菜单并在微任务中穿透重派给底层目标
      const backdrop = container.querySelector(".ui-menu-backdrop") as HTMLElement;
      fireEvent.contextMenu(backdrop, { clientX: 88, clientY: 99 });
      expect(onClose).toHaveBeenCalledTimes(3);
      await waitFor(() => expect(onUnderlyingCtx).toHaveBeenCalledTimes(1));
    } finally {
      unmount();
      target.remove();
      Object.defineProperty(document, "elementFromPoint", {
        value: origElemFromPoint,
        configurable: true,
      });
    }
  });

  it("SYS-IC-05: CommandPalette 支持搜索并切换已打开标签页", () => {
    resetCommandRegistryForTest();
    tabsStore.reset();
    tabsStore.openDoc("notes/alpha.md");
    tabsStore.openDoc("notes/beta.md");
    const [alphaTab] = tabsStore.getSnapshot().tabs;
    const onClose = vi.fn();
    try {
      render(<CommandPalette open onClose={onClose} />);
      const searchInput = screen.getByLabelText("搜索命令");
      fireEvent.change(searchInput, { target: { value: "alpha" } });
      expect(screen.getByRole("option", { name: /alpha\.md/ })).toBeTruthy();
      expect(screen.queryByRole("option", { name: /beta\.md/ })).toBeNull();

      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(tabsStore.getSnapshot().activeTabId).toBe(alphaTab.id);
    } finally {
      tabsStore.reset();
    }
  });
});

}
