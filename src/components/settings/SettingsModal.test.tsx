// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { modelStore } from "../../store/modelStore";
import { acctStore } from "../../store/acctStore";
import { SettingsModal } from "./SettingsModal";

afterEach(cleanup);

vi.mock("../../services/acctService", () => ({
  acctStatus: vi.fn(),
  acctLogin: vi.fn(),
  acctLogout: vi.fn(),
}));
vi.mock("../../services/entService", () => ({
  entSubscriptionStatus: vi.fn(),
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
  vi.mocked(entSubscriptionStatus).mockReset();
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

  it("支持切换到「账户与用户管理」「订阅与配额」及快捷键搜索", () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /账户与用户管理/ }));
    expect(screen.getByRole("heading", { name: "账户与用户管理" })).toBeTruthy();
    expect(screen.getByText("团队与组织成员管理")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /订阅与配额/ }));
    expect(screen.getByText("登录后可查看当前套餐与真实用量。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "快捷键" }));
    const search = screen.getByLabelText("搜索快捷键");
    fireEvent.change(search, { target: { value: "撤销" } });
    expect(screen.getByText(/撤销上一步/)).toBeTruthy();
  });

  it("支持左侧设置项关键词搜索与 Esc 关闭", () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);

    const navSearch = screen.getByLabelText("搜索设置项");
    fireEvent.change(navSearch, { target: { value: "团队" } });
    expect(screen.getByRole("button", { name: /账户与用户管理/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "快捷键" })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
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
  it("acctStore 只投影后端状态；reauth 立即清空订阅快照", async () => {
    vi.mocked(acctStatus).mockResolvedValue({ authenticated: true, account: "a***@example.com", mode: "prod" });
    vi.mocked(entSubscriptionStatus).mockResolvedValue(SNAPSHOT);
    await acctStore.refreshAuthStatus();
    await acctStore.refreshSubscription();
    expect(acctStore.getSnapshot().status).toMatchObject({ authenticated: true, mode: "prod" });
    expect(acctStore.getSnapshot().subscription?.plan).toBe("pro");

    vi.mocked(entSubscriptionStatus).mockRejectedValueOnce({ reauth_required: true, message: "expired" });
    await acctStore.refreshSubscription();
    const state = acctStore.getSnapshot();
    expect(state.reauthRequired).toBe(true);
    expect(state.subscription).toBeNull();
    expect(state.status?.authenticated).toBe(false);
  });

  it("账户页可登录并退出：调用 acct_login / acct_logout 并更新脱敏投影", async () => {
    vi.mocked(acctLogin).mockResolvedValue({ authenticated: true, account: "a***@example.com", mode: "dev" });
    render(<SettingsModal onClose={vi.fn()} initialTab="account" />);
    await screen.findByLabelText("登录邮箱");
    fireEvent.change(screen.getByLabelText("登录邮箱"), { target: { value: "alice@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(vi.mocked(acctLogin)).toHaveBeenCalledWith("alice@example.com", "dev"));
    expect(await screen.findByText("a***@example.com")).toBeTruthy();
    expect(screen.getByText("dev")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
    await waitFor(() => expect(vi.mocked(acctLogout)).toHaveBeenCalled());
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

    fireEvent.click(screen.getByRole("button", { name: "升级 / 管理订阅" }));
    await waitFor(() => expect(vi.mocked(openExternalUrl)).toHaveBeenCalledWith("https://binder.dev/account"));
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
