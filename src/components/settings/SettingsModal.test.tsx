// covers: BR-SYS-STATE-011
// covers: BR-ENT-DATA-003
// covers: BR-AG-DATA-011
// covers: BR-SYS-DATA-012
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { modelStore } from "../../store/modelStore";
import { acctStore } from "../../store/acctStore";
import {
  accountPortalUrl,
  DEFAULT_ACCOUNT_PORTAL_BASE_URL,
  normalizePortalBaseUrl,
} from "../../services/acctPortal";
import { SettingsModal } from "./SettingsModal";
import { APP_VERSION } from "./SettingsPlaceholders";
import { registerCommands } from "../../services/commandRegistry";
import { getFocusableElements } from "../ui/focusTrap";

afterEach(cleanup);

vi.mock("../../services/acctService", () => ({
  acctStatus: vi.fn(),
  acctLogin: vi.fn(),
  acctLogout: vi.fn(),
}));
vi.mock("../../services/entService", () => ({
  entSubscriptionStatus: vi.fn(),
  emitTelemetryEvent: vi.fn().mockResolvedValue(undefined),
  entTelemetryGetOptIn: vi.fn().mockResolvedValue(false),
  entTelemetrySetOptIn: vi.fn().mockResolvedValue(false),
}));
vi.mock("../../services/prvService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/prvService")>();
  return { ...actual, openExternalUrl: vi.fn() };
});

import { acctLogin, acctLogout, acctStatus } from "../../services/acctService";
import { entSubscriptionStatus } from "../../services/entService";
import { openExternalUrl } from "../../services/prvService";

const SNAPSHOT = {
  plan: "pro",
  subscription_status: "active",
  byok_allowed: true,
  daily: { used: 3, limit: 10 },
  monthly: { used: 9, limit: 500 },
  generated_at: "2026-12-06T04:00:00.000Z",
};

beforeEach(() => {
  acctStore.resetForTest();
  vi.mocked(acctStatus).mockReset().mockResolvedValue({ authenticated: false, account: null, mode: "dev" });
  vi.mocked(acctLogin).mockReset();
  vi.mocked(acctLogout).mockReset().mockResolvedValue({ authenticated: false, account: null, mode: "dev" });
  vi.mocked(entSubscriptionStatus).mockReset().mockResolvedValue(SNAPSHOT);
  vi.mocked(openExternalUrl).mockReset().mockResolvedValue(undefined);
});

vi.mock("../../services/agService", () => ({
  listPresetModels: vi.fn().mockResolvedValue([]),
  byokListProviders: vi.fn().mockResolvedValue([]),
  uploadByok: vi.fn().mockResolvedValue(undefined),
  byokDeleteKey: vi.fn().mockResolvedValue(undefined),
}));

describe("SettingsModal", () => {
  it("默认进入「模型与密钥」并嵌入真实 ModelConfig 面板", () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "设置" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "模型与密钥" })).toBeTruthy();
    expect(screen.getByText("能力模型偏好（BR-AG-DATA-007）")).toBeTruthy();
  });

  it("支持切换到「账户与用户管理」「订阅与配额」及快捷键搜索", async () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /账户与用户管理/ }));
    expect(screen.getByRole("heading", { name: "账户与用户管理" })).toBeTruthy();
    // ACCT-CLEAN-01：账户页不得保留“后续版本/规划中”前瞻占位卡片。
    expect(screen.queryByText("团队与组织成员管理")).toBeNull();
    expect(screen.queryByText("后续版本")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /订阅与配额/ }));
    expect(await screen.findByText("登录后可查看当前套餐与真实用量。")).toBeTruthy();

    const disposeCmds = registerCommands([
      { id: "test.edit.undo", label: "撤销", category: "edit", shortcut: "Mod+Z", execute: () => {} },
      { id: "test.file.save", label: "保存文档", category: "file", shortcut: "Mod+S", execute: () => {} },
    ]);
    try {
      fireEvent.click(screen.getByRole("button", { name: "快捷键" }));
      const search = screen.getByLabelText("搜索快捷键");
      fireEvent.change(search, { target: { value: "撤销" } });
      expect(screen.getByText("撤销")).toBeTruthy();
      expect(screen.queryByText("保存文档")).toBeNull();
    } finally {
      disposeCmds();
    }

    // SYS-CLEAN-01：设置中心无占位预览/规划中/冲突版本号，版本号统一同步自 package.json。
    expect(screen.queryByText("占位预览")).toBeNull();
    expect(screen.queryByText("规划中")).toBeNull();
    expect(screen.queryByText(/v0\.2\.0/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "隐私与关于" }));
    expect(screen.getAllByText(APP_VERSION).length).toBe(2);

    // A2：Portal Base URL 只允许 https / 本地 http，非法协议回落默认。
    expect(normalizePortalBaseUrl("https://binder.dev/account/")).toBe(DEFAULT_ACCOUNT_PORTAL_BASE_URL);
    expect(normalizePortalBaseUrl("http://localhost:3000/account")).toBe("http://localhost:3000/account");
    expect(normalizePortalBaseUrl("http://127.0.0.1:8787/account")).toBe("http://127.0.0.1:8787/account");
    for (const unsafe of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///tmp/account",
      "http://evil.example/account",
      "https://user:pass@binder.dev/account",
    ]) {
      expect(normalizePortalBaseUrl(unsafe)).toBe(DEFAULT_ACCOUNT_PORTAL_BASE_URL);
    }
    expect(accountPortalUrl("security")).toBe("https://binder.dev/account/security");
    expect(accountPortalUrl("devices")).toBe("https://binder.dev/account/devices");
  });

  it("支持左侧设置项关键词搜索与 Esc 关闭", () => {
    const onClose = vi.fn();
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.textContent = "打开设置";
    document.body.appendChild(trigger);
    trigger.focus();
    const view = render(<SettingsModal onClose={onClose} />);

    const navSearch = screen.getByLabelText("搜索设置项");
    fireEvent.change(navSearch, { target: { value: "登录" } });
    expect(screen.getByRole("button", { name: /账户与用户管理/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "快捷键" })).toBeNull();

    // UI Phase 2 · Dialog focus trap：最后一个可聚焦元素 Tab 后回到第一个
    const dialog = screen.getByRole("dialog", { name: "设置" });
    const focusables = getFocusableElements(dialog);
    expect(focusables.length).toBeGreaterThan(1);
    focusables[focusables.length - 1].focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(focusables[0]);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("预设模型默认仅含 DeepSeek；添加自定义 BYOK 模型后立即同步到模型列表", () => {
    modelStore.resetForTest();
    render(<SettingsModal onClose={vi.fn()} />);

    expect(screen.queryByText("GPT-4o mini")).toBeNull();
    expect(screen.getByText("deepseek/deepseek-flash")).toBeTruthy();
    expect(screen.getByText("deepseek/deepseek-v4-pro")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("自定义模型提供商"), { target: { value: "openai" } });
    fireEvent.change(screen.getByPlaceholderText(/模型 ID/), { target: { value: "gpt-4o" } });
    fireEvent.change(screen.getByPlaceholderText(/显示名/), { target: { value: "GPT-4o（自带）" } });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    expect(screen.getByText("GPT-4o（自带）")).toBeTruthy();
    expect(modelStore.getSnapshot().models.some((m) => m.provider === "openai" && m.model === "gpt-4o" && m.source === "byok")).toBe(true);
    modelStore.removeModel("openai/gpt-4o");
  });
});


describe("S2 账户/订阅投影与设置界面", () => {
  it("acctStore 只投影后端状态；reauth/离线/换号/A1 均不伪造或残留", async () => {
    vi.mocked(acctStatus).mockResolvedValue({ authenticated: true, account: "a***@example.com", mode: "prod" });
    vi.mocked(entSubscriptionStatus).mockResolvedValue(SNAPSHOT);
    await acctStore.refreshAuthStatus();
    await acctStore.refreshSubscription();
    expect(acctStore.getSnapshot().status).toMatchObject({ authenticated: true, mode: "prod" });
    expect(acctStore.getSnapshot().subscription?.plan).toBe("pro");

    vi.mocked(entSubscriptionStatus).mockRejectedValueOnce({ reauth_required: true, message: "expired" });
    await acctStore.refreshSubscription();
    let state = acctStore.getSnapshot();
    expect(state.reauthRequired).toBe(true);
    expect(state.subscription).toBeNull();
    expect(state.status?.authenticated).toBe(false);

    // 未认证的 status 查询不得清掉 reauth 横幅（成功登录才清）。
    vi.mocked(acctStatus).mockResolvedValue({ authenticated: false, account: null, mode: "prod" });
    await acctStore.refreshAuthStatus();
    expect(acctStore.getSnapshot().reauthRequired).toBe(true);

    // A3 离线宽限：保留既有 status，不伪造注销/重认证。
    acctStore.resetForTest();
    vi.mocked(acctStatus).mockReset().mockResolvedValue({ authenticated: true, account: "a***@example.com", mode: "prod" });
    await acctStore.refreshAuthStatus();
    vi.mocked(acctStatus).mockRejectedValueOnce({ code: "ENT_GATE_UNREACHABLE", message: "offline" });
    await acctStore.refreshAuthStatus();
    state = acctStore.getSnapshot();
    expect(state.status?.authenticated).toBe(true);
    expect(state.reauthRequired).toBe(false);
    expect(state.authErrorCode).toBe("ENT_GATE_UNREACHABLE");

    // A3 换号：登录成功后清空旧订阅/错误/节流标记。
    vi.mocked(entSubscriptionStatus).mockReset().mockResolvedValue(SNAPSHOT);
    await acctStore.refreshSubscription();
    acctStore.claimAuthPrompt();
    vi.mocked(acctLogin).mockReset().mockResolvedValue({ authenticated: true, account: "b***@example.com", mode: "prod" });
    await acctStore.login("b@example.com", "pw");
    state = acctStore.getSnapshot();
    expect(state.status?.account).toBe("b***@example.com");
    expect(state.subscription).toBeNull();
    expect(state.authError).toBeNull();
    expect(state.authErrorCode).toBeNull();
    expect(state.reauthRequired).toBe(false);
    expect(state.authPrompted).toBe(false);

    // A1 OAuth 占位：明确 unsupported，不冒调 acct_login。
    vi.mocked(acctLogin).mockClear();
    const oauthOk = await acctStore.loginWithCredential({
      kind: "oauth_callback",
      provider: "google",
      code: "oauth-code",
    });
    expect(oauthOk).toBe(false);
    expect(vi.mocked(acctLogin)).not.toHaveBeenCalled();
    expect(acctStore.getSnapshot().authErrorCode).toBe("ACCT_CREDENTIAL_UNSUPPORTED");

    // 一次性认证提示节流不因 status 刷新而重置。
    acctStore.resetForTest();
    vi.mocked(acctStatus).mockReset().mockResolvedValue({ authenticated: false, account: null, mode: "dev" });
    await acctStore.refreshAuthStatus();
    expect(acctStore.claimAuthPrompt()).toBe(true);
    await acctStore.refreshAuthStatus();
    expect(acctStore.claimAuthPrompt()).toBe(false);
  });

  it("账户页可登录并退出；登录态展示门户入口/有效期，reauth 展示独立横幅", async () => {
    vi.mocked(acctLogin).mockResolvedValue({
      authenticated: true,
      account: "a***@example.com",
      mode: "dev",
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    });
    render(<SettingsModal onClose={vi.fn()} initialTab="account" />);
    await screen.findByLabelText("登录邮箱");
    fireEvent.change(screen.getByLabelText("登录邮箱"), { target: { value: "alice@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(vi.mocked(acctLogin)).toHaveBeenCalledWith("alice@example.com", "dev"));
    expect(await screen.findByText("a***@example.com")).toBeTruthy();
    expect(screen.getByText("dev")).toBeTruthy();
    expect(screen.getByText(/会话有效期至/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "安全设置" }));
    fireEvent.click(screen.getByRole("button", { name: "设备管理" }));
    fireEvent.click(screen.getByRole("button", { name: "账单与订阅" }));
    expect(vi.mocked(openExternalUrl).mock.calls).toEqual([
      ["https://binder.dev/account/security"],
      ["https://binder.dev/account/devices"],
      ["https://binder.dev/account/billing"],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
    await waitFor(() => expect(vi.mocked(acctLogout)).toHaveBeenCalled());
    expect(await screen.findByLabelText("登录邮箱")).toBeTruthy();

    // reauthRequired 独立横幅：重新挂载账户页并让状态查询返回 401。
    cleanup();
    vi.mocked(acctStatus).mockRejectedValueOnce({ code: "ENT_NO_TOKEN", message: "expired", reauth_required: true });
    render(<SettingsModal onClose={vi.fn()} initialTab="account" />);
    expect(await screen.findByText(/会话已过期，请重新认证/)).toBeTruthy();
    expect(screen.getAllByRole("alert").some((el) => el.textContent?.includes("会话已过期"))).toBe(true);
    expect(await screen.findByLabelText("登录邮箱")).toBeTruthy();
  });

  it("订阅页渲染真实套餐与双配额进度，并外链官网门户", async () => {
    vi.mocked(acctStatus).mockResolvedValue({ authenticated: true, account: "a***@example.com", mode: "prod" });
    vi.mocked(entSubscriptionStatus).mockResolvedValue(SNAPSHOT);
    render(<SettingsModal onClose={vi.fn()} initialTab="billing" />);
    expect(await screen.findByText("Binder PRO")).toBeTruthy();
    expect(screen.getByText("3 / 10 次")).toBeTruthy();
    expect(screen.getByText("9 / 500 次")).toBeTruthy();
    expect(screen.getByText(/BYOK：可用/)).toBeTruthy();
    expect(screen.getByLabelText("当日额度使用").getAttribute("aria-valuenow")).toBe("3");

    fireEvent.click(screen.getByRole("button", { name: "前往官网账单中心" }));
    await waitFor(() => expect(vi.mocked(openExternalUrl)).toHaveBeenCalledWith("https://binder.dev/account/billing"));

    // ENT P1-05：支持手动刷新，且快照拉取失败时呈现友好错误并保持官网账单入口常驻。
    vi.mocked(entSubscriptionStatus).mockRejectedValueOnce({ code: "ENT_SUBSCRIPTION_UNREACHABLE", message: "raw internal stack" });
    fireEvent.click(screen.getByRole("button", { name: "刷新订阅状态" }));
    expect(await screen.findByText(/网络不可达：暂时无法连接订阅服务/)).toBeTruthy();
    expect(screen.queryByText(/raw internal stack/)).toBeNull();
    expect(screen.getByRole("button", { name: "前往官网账单中心" })).toBeTruthy();
  });

  it("订阅页未登录时引导登录且不请求订阅快照", async () => {
    render(<SettingsModal onClose={vi.fn()} initialTab="billing" />);
    expect(await screen.findByText("登录后可查看当前套餐与真实用量。")).toBeTruthy();
    expect(vi.mocked(entSubscriptionStatus)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "前往账户登录" }));
    expect(await screen.findByLabelText("登录邮箱")).toBeTruthy();
  });
});


describe("S3 设置中心直达页签", () => {
  it("initialTab 变化时切换到目标页签（account / billing / models）", () => {
    const { rerender } = render(<SettingsModal onClose={vi.fn()} initialTab="models" />);
    expect(screen.getByRole("heading", { name: "模型与密钥" })).toBeTruthy();
    rerender(<SettingsModal onClose={vi.fn()} initialTab="billing" />);
    expect(screen.getByRole("heading", { name: "订阅与配额" })).toBeTruthy();
    rerender(<SettingsModal onClose={vi.fn()} initialTab="account" />);
    expect(screen.getByRole("heading", { name: "账户与用户管理" })).toBeTruthy();
  });
});
