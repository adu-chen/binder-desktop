import { beforeEach, describe, expect, it, vi } from "vitest";

const { callCommand, projectActive, setNotice } = vi.hoisted(() => ({
  callCommand: vi.fn(),
  projectActive: vi.fn(),
  setNotice: vi.fn(),
}));

vi.mock("./ipcClient", () => ({ callCommand }));
vi.mock("../store/workspaceShell", () => ({
  workspaceShell: {
    getSnapshot: () => ({ activeWorkspace: { id: "old" } }),
    _projectActive: (...args: unknown[]) => projectActive(...args),
    setNotice: (...args: unknown[]) => setNotice(...args),
    _projectRecent: vi.fn(),
    _projectRecentError: vi.fn(),
    _projectRecentLoading: vi.fn(),
  },
}));
vi.mock("./edService", () => ({
  persistOpenTabs: vi.fn(async () => {}),
  persistSessionSnapshot: vi.fn(async () => {}),
  deleteSessionSnapshot: vi.fn(async () => {}),
  restoreOpenTabs: vi.fn(async () => []),
  restoreSessionSnapshots: vi.fn(async () => []),
}));
vi.mock("./agService", () => ({ hydrateAgentHistory: vi.fn(async () => {}), resetAgServiceState: vi.fn() }));
vi.mock("../docxEngine/v2SessionStore", () => ({ clearAllDocxV2Sessions: vi.fn() }));
vi.mock("../pptxEngine/v2SessionStore", () => ({ clearAllPptxV2Sessions: vi.fn() }));
vi.mock("../xlsxEngine/v2SessionStore", () => ({ clearAllXlsxV2Sessions: vi.fn() }));
vi.mock("./wsService", () => ({ fetchDocs: vi.fn() }));
vi.mock("./edSessionAdapter", () => ({ findExternalAdapterForPath: () => null }));
vi.mock("../store/wsStore", () => ({ wsStore: { reset: vi.fn() } }));
vi.mock("../store/edStore", () => ({ edStore: { reset: vi.fn(), restoreSnapshots: vi.fn(), onSessionDiscarded: vi.fn() } }));
vi.mock("../store/deStore", () => ({ deStore: { reset: vi.fn() } }));
vi.mock("../store/agStore", () => ({ agStore: { reset: vi.fn() } }));
vi.mock("../store/assistStore", () => ({ assistStore: { close: vi.fn() } }));
vi.mock("../store/tabsStore", () => ({
  tabsStore: { reset: vi.fn(), subscribe: vi.fn(), restoreDocTabs: vi.fn(), getPersistedOpenDocTabs: vi.fn(() => []) },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { open } from "@tauri-apps/plugin-dialog";
import { openWorkspace, switchWorkspace } from "./workspaceService";

// covers: BR-WS-STATE-010
describe("工作区切换事务", () => {
  beforeEach(() => {
    callCommand.mockReset();
    projectActive.mockReset();
    setNotice.mockReset();
    vi.mocked(open).mockReset();
    vi.unstubAllEnvs();
    delete (globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: unknown }).__BINDER_E2E_DIALOG_QUEUE__;
  });

  it("成功后投影新活动工作区", async () => {
    callCommand.mockResolvedValue({ id: "new", name: "New", rootPath: "/n" });
    await switchWorkspace("new");
    expect(callCommand).toHaveBeenCalledWith("ws.switch_workspace", { workspaceId: "new" }, "fe");
    expect(projectActive).toHaveBeenCalled();
  });

  it("失败时保留原活动工作区并提示", async () => {
    callCommand.mockRejectedValue(new Error("WS_SWITCH_FAILED"));
    await switchWorkspace("bad");
    expect(projectActive).not.toHaveBeenCalled();
    expect(setNotice).toHaveBeenCalledWith(expect.stringContaining("切换工作区失败"));
  });

  it("VITE_E2E_HARNESS=1 时优先消费 __BINDER_E2E_DIALOG_QUEUE__ 旁路目录弹窗", async () => {
    vi.stubEnv("VITE_E2E_HARNESS", "1");
    (globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: unknown[] }).__BINDER_E2E_DIALOG_QUEUE__ = [
      "/tmp/binder-e2e-ws",
    ];
    callCommand.mockResolvedValue({
      workspace_id: "ws-e2e",
      root_path: "/tmp/binder-e2e-ws",
      is_active: true,
    });

    await openWorkspace();

    expect(vi.mocked(open)).not.toHaveBeenCalled();
    expect(callCommand).toHaveBeenCalledWith(
      "ws.open_workspace",
      { rootPath: "/tmp/binder-e2e-ws" },
      "fe",
    );
    expect(
      (globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: unknown[] }).__BINDER_E2E_DIALOG_QUEUE__,
    ).toEqual([]);
  });

  it("非 E2E 模式忽略 __BINDER_E2E_DIALOG_QUEUE__ 并正常调用 plugin-dialog", async () => {
    (globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: unknown[] }).__BINDER_E2E_DIALOG_QUEUE__ = [
      "/tmp/should-be-ignored",
    ];
    vi.mocked(open).mockResolvedValue(null);

    await openWorkspace();

    expect(vi.mocked(open)).toHaveBeenCalledTimes(1);
    expect(callCommand).not.toHaveBeenCalled();
  });
});
