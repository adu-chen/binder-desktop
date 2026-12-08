/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MemoryEntryDto } from "../../services/astService";
import * as astService from "../../services/astService";
import { MemoryPanel } from "./MemoryPanel";

vi.mock("../../services/astService", () => ({
  listMemoryEntries: vi.fn(),
  createMemoryEntry: vi.fn(),
  updateMemoryEntry: vi.fn(),
  setMemoryEntryEnabled: vi.fn(),
  revokeMemoryEntry: vi.fn(),
  confirmMemoryEntry: vi.fn(),
}));

vi.mock("../../services/referencePayload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/referencePayload")>();
  return { ...actual, requestReferenceInsert: vi.fn() };
});

const projectEntry: MemoryEntryDto = {
  entryId: "mem_1",
  memoryKind: "preference",
  content: "项目里用短句",
  status: "active",
  enabled: true,
  originTurn: "manual:ui",
  sourceTier: "manual",
  createdAt: 1,
  scope: "workspace",
};

const autoEntry: MemoryEntryDto = {
  entryId: "mem_auto_1",
  memoryKind: "lesson",
  content: "修改报价表时勿动列宽",
  status: "active",
  enabled: true,
  originTurn: "auto-action:t9",
  sourceTier: "auto",
  createdAt: 4,
  scope: "workspace",
};

const userEntry: MemoryEntryDto = {
  entryId: "umem_1",
  memoryKind: "style",
  content: "所有项目禁用感叹号",
  status: "active",
  enabled: true,
  originTurn: "manual:user",
  createdAt: 2,
  scope: "user",
};

const revokedEntry: MemoryEntryDto = {
  entryId: "mem_2",
  memoryKind: "fact",
  content: "已删除的项目事实",
  status: "revoked",
  enabled: true,
  originTurn: "manual:ui",
  createdAt: 3,
  scope: "workspace",
};

function mockList(entries: MemoryEntryDto[]) {
  vi.mocked(astService.listMemoryEntries).mockResolvedValue(entries);
}

describe("MemoryPanel", () => {
  beforeEach(() => {
    vi.mocked(astService.createMemoryEntry).mockResolvedValue({
      entryId: "mem_new",
      scope: "workspace",
      deduped: false,
    });
    vi.mocked(astService.updateMemoryEntry).mockResolvedValue();
    vi.mocked(astService.setMemoryEntryEnabled).mockResolvedValue();
    vi.mocked(astService.revokeMemoryEntry).mockResolvedValue();
    vi.mocked(astService.confirmMemoryEntry).mockResolvedValue();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders user and project sections with entries and source badges", async () => {
    mockList([userEntry, projectEntry, autoEntry]);
    render(<MemoryPanel />);
    expect(await screen.findByText("所有项目禁用感叹号")).toBeTruthy();
    expect(screen.getByText("项目里用短句")).toBeTruthy();
    expect(screen.getByText("修改报价表时勿动列宽")).toBeTruthy();
    expect(screen.getByText("所有项目")).toBeTruthy();
    expect(screen.getByText("本项目")).toBeTruthy();
    expect(screen.getByText("AI 自动记")).toBeTruthy();
    expect(screen.getAllByText("我定的").length).toBeGreaterThanOrEqual(2);
  });

  it("promotes an auto-generated memory to human authority on confirm click", async () => {
    mockList([autoEntry]);
    render(<MemoryPanel />);
    expect(await screen.findByText("AI 自动记")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(astService.confirmMemoryEntry).toHaveBeenCalledWith("mem_auto_1"),
    );
  });

  it("creates a project memory through the editor dialog", async () => {
    mockList([projectEntry]);
    render(<MemoryPanel />);
    await screen.findByText("项目里用短句");
    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    const dialog = await screen.findByTestId("memory-editor-dialog");
    fireEvent.change(within(dialog).getByLabelText("内容"), {
      target: { value: "新项目约定" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(astService.createMemoryEntry).toHaveBeenCalledWith({
        scope: "workspace",
        kind: "preference",
        content: "新项目约定",
      }),
    );
  });

  it("creates a user-level preference with only preference/style kinds", async () => {
    mockList([]);
    render(<MemoryPanel />);
    fireEvent.click(screen.getByRole("button", { name: "新建全局偏好" }));
    const dialog = await screen.findByTestId("memory-editor-dialog");
    const kindSelect = within(dialog).getByLabelText("类型");
    expect(within(kindSelect).queryByText("项目共识（跨文档统一约定）")).toBeNull();
    expect(within(kindSelect).queryByText("协作经验（编辑纠偏与注意事项）")).toBeNull();
    fireEvent.change(kindSelect, { target: { value: "style" } });
    fireEvent.change(within(dialog).getByLabelText("内容"), {
      target: { value: "所有项目都禁用感叹号" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(astService.createMemoryEntry).toHaveBeenCalledWith({
        scope: "user",
        kind: "style",
        content: "所有项目都禁用感叹号",
      }),
    );
  });

  it("toggles a memory off and on", async () => {
    mockList([projectEntry]);
    render(<MemoryPanel />);
    await screen.findByText("项目里用短句");
    fireEvent.click(screen.getByRole("button", { name: "停用" }));
    await waitFor(() =>
      expect(astService.setMemoryEntryEnabled).toHaveBeenCalledWith("mem_1", false),
    );
  });

  it("deletes (revokes) a memory after confirmation", async () => {
    mockList([projectEntry]);
    render(<MemoryPanel />);
    await screen.findByText("项目里用短句");
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    const dialog = await screen.findByTestId("memory-delete-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "删除" }));
    await waitFor(() => expect(astService.revokeMemoryEntry).toHaveBeenCalledWith("mem_1"));
  });

  it("hides revoked entries by default and reveals them on demand", async () => {
    mockList([projectEntry, revokedEntry]);
    render(<MemoryPanel />);
    await screen.findByText("项目里用短句");
    expect(screen.queryByText("已删除的项目事实")).toBeNull();
    fireEvent.click(screen.getByLabelText("显示已删除"));
    expect(await screen.findByText("已删除的项目事实")).toBeTruthy();
    expect(screen.getByText("已撤销")).toBeTruthy();
  });
});
