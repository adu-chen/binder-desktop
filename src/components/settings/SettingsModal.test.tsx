// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { modelStore } from "../../store/modelStore";
import { SettingsModal } from "./SettingsModal";

afterEach(cleanup);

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

    fireEvent.click(screen.getByRole("button", { name: "账户与用户管理" }));
    expect(screen.getByRole("heading", { name: "账户与用户管理" })).toBeTruthy();
    expect(screen.getByText("团队与组织成员管理")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "订阅与配额" }));
    expect(screen.getByText("Binder Free")).toBeTruthy();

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
    expect(screen.getByRole("button", { name: "账户与用户管理" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "快捷键" })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("预设模型默认仅含 DeepSeek；添加自定义 BYOK 模型后立即同步到模型列表", () => {
    modelStore.resetForTest();
    render(<SettingsModal onClose={vi.fn()} />);

    expect(screen.queryByText("GPT-4o mini")).toBeNull();
    expect(screen.getByText("deepseek/deepseek-chat")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("自定义模型提供商"), { target: { value: "openai" } });
    fireEvent.change(screen.getByPlaceholderText(/模型 ID/), { target: { value: "gpt-4o" } });
    fireEvent.change(screen.getByPlaceholderText(/显示名/), { target: { value: "GPT-4o（自带）" } });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));

    expect(screen.getByText("GPT-4o（自带）")).toBeTruthy();
    expect(modelStore.getSnapshot().models.some((m) => m.provider === "openai" && m.model === "gpt-4o" && m.source === "byok")).toBe(true);
    modelStore.removeModel("openai/gpt-4o");
  });
});
