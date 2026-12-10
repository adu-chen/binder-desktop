// @vitest-environment jsdom
// covers: BR-SYS-DATA-017

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type EventHandler<T = unknown> = (event: { payload: T }) => void;

const listeners = new Map<string, EventHandler>();
const unlistenFns = new Map<string, ReturnType<typeof vi.fn>>();
const mockStopFloatClient = vi.fn();
const mockStopDragBridge = vi.fn();
const mockStartAgentFloatClient = vi.fn(() => mockStopFloatClient);
const mockInitReferenceDragBridge = vi.fn(() => mockStopDragBridge);
const mockGetFloatingSessionId = vi.fn(() => "sess-float-01");
const mockSetThemePreference = vi.fn();
const mockAgentPanelProps = vi.fn();
const mockWindowClose = vi.fn(() => Promise.resolve());

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    close: mockWindowClose,
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((eventName: string, handler: EventHandler) => {
    listeners.set(eventName, handler);
    const unlisten = vi.fn();
    unlistenFns.set(eventName, unlisten);
    return Promise.resolve(unlisten);
  }),
}));

vi.mock("../store/themeStore", () => ({
  setThemePreference: (pref: string) => mockSetThemePreference(pref),
}));

vi.mock("../services/agentFloatBridge", () => ({
  getFloatingSessionId: () => mockGetFloatingSessionId(),
  startAgentFloatClient: (sessionId: string) => mockStartAgentFloatClient(sessionId),
}));

vi.mock("../services/referenceDrag", () => ({
  initReferenceDragBridge: () => mockInitReferenceDragBridge(),
}));

vi.mock("../components/ag/AgentPanel", () => ({
  AgentPanel: (props: { sessionId: string; windowMode?: string }) => {
    mockAgentPanelProps(props);
    return (
      <div
        data-testid="mock-agent-panel"
        data-session-id={props.sessionId}
        data-window-mode={props.windowMode}
      />
    );
  },
}));

import { FloatingAgentApp } from "./FloatingAgentApp";

describe("FloatingAgentApp", () => {
  beforeEach(() => {
    listeners.clear();
    unlistenFns.clear();
    vi.clearAllMocks();
    mockGetFloatingSessionId.mockReturnValue("sess-float-01");
  });

  afterEach(() => {
    cleanup();
  });

  it("挂载时启动浮窗桥接与拖拽桥接，并以 floating 模式渲染 AgentPanel", () => {
    render(<FloatingAgentApp />);

    expect(mockStartAgentFloatClient).toHaveBeenCalledTimes(1);
    expect(mockStartAgentFloatClient).toHaveBeenCalledWith("sess-float-01");
    expect(mockInitReferenceDragBridge).toHaveBeenCalledTimes(1);

    const panel = screen.getByTestId("mock-agent-panel");
    expect(panel.getAttribute("data-session-id")).toBe("sess-float-01");
    expect(panel.getAttribute("data-window-mode")).toBe("floating");
    expect(mockAgentPanelProps).toHaveBeenCalledWith({
      sessionId: "sess-float-01",
      windowMode: "floating",
    });
  });

  it("监听 sys:theme-preference：合法值更新主题，非法值静默忽略", async () => {
    render(<FloatingAgentApp />);
    await waitFor(() => expect(listeners.has("sys:theme-preference")).toBe(true));

    const handler = listeners.get("sys:theme-preference")!;
    handler({ payload: "dark" });
    handler({ payload: "light" });
    handler({ payload: "system" });
    handler({ payload: "invalid-theme" });
    handler({ payload: "" });

    expect(mockSetThemePreference).toHaveBeenCalledTimes(3);
    expect(mockSetThemePreference).toHaveBeenNthCalledWith(1, "dark");
    expect(mockSetThemePreference).toHaveBeenNthCalledWith(2, "light");
    expect(mockSetThemePreference).toHaveBeenNthCalledWith(3, "system");
  });

  it("监听 sys:menu-select-all：选中聚焦的文本输入框/多行文本框，跳过不可选输入框", async () => {
    render(<FloatingAgentApp />);
    await waitFor(() => expect(listeners.has("sys:menu-select-all")).toBe(true));

    const handler = listeners.get("sys:menu-select-all")!;

    const input = document.createElement("input");
    input.type = "text";
    input.value = "hello floating";
    document.body.appendChild(input);
    const inputSelectSpy = vi.spyOn(input, "select");
    input.focus();
    handler({ payload: null });
    expect(inputSelectSpy).toHaveBeenCalledTimes(1);

    const textarea = document.createElement("textarea");
    textarea.value = "multi\nline";
    document.body.appendChild(textarea);
    const textareaSelectSpy = vi.spyOn(textarea, "select");
    textarea.focus();
    handler({ payload: null });
    expect(textareaSelectSpy).toHaveBeenCalledTimes(1);

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    document.body.appendChild(checkbox);
    const checkboxSelectSpy = vi.spyOn(checkbox, "select");
    checkbox.focus();
    handler({ payload: null });
    expect(checkboxSelectSpy).not.toHaveBeenCalled();

    input.remove();
    textarea.remove();
    checkbox.remove();
  });

  it("监听 sys:menu-select-all：选中聚焦的 contenteditable 节点全部内容", async () => {
    render(<FloatingAgentApp />);
    await waitFor(() => expect(listeners.has("sys:menu-select-all")).toBe(true));

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.tabIndex = 0;
    editable.textContent = "浮窗可编辑区域全文";
    document.body.appendChild(editable);
    editable.focus();

    const handler = listeners.get("sys:menu-select-all")!;
    handler({ payload: null });

    const selection = window.getSelection();
    expect(selection?.toString()).toBe("浮窗可编辑区域全文");

    editable.remove();
  });

  it("监听 sys:menu-command：window.close 关闭当前独立悬浮窗", async () => {
    render(<FloatingAgentApp />);
    await waitFor(() => expect(listeners.has("sys:menu-command")).toBe(true));

    const handler = listeners.get("sys:menu-command")!;
    handler({ payload: { commandId: "window.close" } });
    await waitFor(() => expect(mockWindowClose).toHaveBeenCalledTimes(1));
  });

  it("SYS-IC-05: 监听 sys:menu-command 的 tab.close（⌘W）直接关闭当前独立悬浮窗", async () => {
    render(<FloatingAgentApp />);
    await waitFor(() => expect(listeners.has("sys:menu-command")).toBe(true));

    const handler = listeners.get("sys:menu-command")!;
    handler({ payload: { commandId: "tab.close" } });
    await waitFor(() => expect(mockWindowClose).toHaveBeenCalledTimes(1));
  });

  it("卸载时完整清理全部订阅与桥接句柄", async () => {
    const { unmount } = render(<FloatingAgentApp />);
    await waitFor(() => {
      expect(unlistenFns.has("sys:menu-select-all")).toBe(true);
      expect(unlistenFns.has("sys:menu-command")).toBe(true);
      expect(unlistenFns.has("sys:theme-preference")).toBe(true);
    });

    const unlistenSelectAll = unlistenFns.get("sys:menu-select-all")!;
    const unlistenMenuCommand = unlistenFns.get("sys:menu-command")!;
    const unlistenTheme = unlistenFns.get("sys:theme-preference")!;

    unmount();

    expect(mockStopFloatClient).toHaveBeenCalledTimes(1);
    expect(mockStopDragBridge).toHaveBeenCalledTimes(1);
    expect(unlistenSelectAll).toHaveBeenCalledTimes(1);
    expect(unlistenMenuCommand).toHaveBeenCalledTimes(1);
    expect(unlistenTheme).toHaveBeenCalledTimes(1);
  });
});
