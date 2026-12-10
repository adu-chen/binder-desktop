/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { agStore, selectSessionTurnState, type AgSession, type TaskRunView, type TaskStepView } from "../../store/agStore";
import { assistStore, type AssistTarget } from "../../store/assistStore";
import { deStore, type DiffView } from "../../store/deStore";
import { wsStore } from "../../store/wsStore";
import { DOC_REF_MIME, SELECTION_REF_MIME, type SelectionRef } from "../../services/edLocate";
import { startReferenceDrag } from "../../services/referenceDrag";
import { LONG_TEXT_REF_THRESHOLD, REFERENCE_MIME, type ReferencePayload } from "../../services/referencePayload";
import { deleteAgentSession, startTurn, switchAgentSession } from "../../services/agService";
import { AgentPanel, resolveAgentFloatSize } from "./AgentPanel";
import { AgentSessionsPanel } from "./AgentSessionsPanel";
import { toSession } from "../../services/agTurnProjector";
import { acctStore } from "../../store/acctStore";
import { onBinderEvent } from "../../services/binderEvents";
import { AutocompleteOverlay } from "./AutocompleteOverlay";
import { InlineAssistPopover } from "./InlineAssistPopover";
import { Composer } from "./Composer";
import { modelKey, modelStore } from "../../store/modelStore";
import { MessageList } from "./MessageList";
import { MessageFlow } from "./MessageFlow";
import { TaskRunDock } from "./TaskRunDock";
import { CodeBlock } from "./CodeBlock";
import { ToolCallCard } from "./ToolCallCard";
import { DeliverablesCard, parseDeliverablesResult } from "./DeliverablesCard";
import { ByokSetupCard, parseInteractiveCardResult } from "./ByokSetupCard";
import { MessageMarkdown } from "./MessageMarkdown";
import { DecisionBar } from "./DecisionBar";
import { QueueDock } from "./QueueDock";
import { AgentVerificationPanel } from "./AgentVerificationPanel";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(),
  invoke: vi.fn(),
  Channel: class { onmessage: ((event: unknown) => void) | null = null; },
}));
import type { ChatMessage, ToolCallView, TurnSegment } from "../../store/agStore";

/** DiffView 测试构造（AG-MSG-RENDER-01：MessageFlow 时序测试复用）。 */
function diff(patch: Partial<DiffView>): DiffView {
  return {
    diffId: patch.diffId ?? "diff",
    blockId: patch.blockId ?? "b1",
    relPath: patch.relPath ?? "notes/a.md",
    title: patch.title ?? "修改建议",
    before: patch.before ?? "旧文本",
    after: patch.after ?? "新文本",
    state: patch.state ?? "pending",
    ...patch,
  };
}

const agServiceMock = vi.hoisted(() => ({
  startTurn: vi.fn(),
  listPresetModels: vi.fn(),
  uploadByok: vi.fn(),
  deleteAgentSession: vi.fn(),
  newAgentSession: vi.fn(() => "s-new"),
  switchAgentSession: vi.fn(),
  closeAgentSession: vi.fn(),
  cancelActiveTurn: vi.fn(),
  steerActiveTurn: vi.fn(),
  resolveDecisionAndContinue: vi.fn(),
  inspectTurnEffects: vi.fn(),
  continueSavedResourceGroup: vi.fn(),
  refreshSessionTaskRuns: vi.fn(),
  compactSession: vi.fn(),
  forkSession: vi.fn(),
}));

vi.mock("../../services/agService", () => ({
  startTurn: agServiceMock.startTurn,
  listPresetModels: agServiceMock.listPresetModels,
  uploadByok: agServiceMock.uploadByok,
  deleteAgentSession: agServiceMock.deleteAgentSession,
  newAgentSession: agServiceMock.newAgentSession,
  switchAgentSession: agServiceMock.switchAgentSession,
  closeAgentSession: agServiceMock.closeAgentSession,
  cancelActiveTurn: agServiceMock.cancelActiveTurn,
  steerActiveTurn: agServiceMock.steerActiveTurn,
  resolveDecisionAndContinue: agServiceMock.resolveDecisionAndContinue,
  inspectTurnEffects: agServiceMock.inspectTurnEffects,
  continueSavedResourceGroup: agServiceMock.continueSavedResourceGroup,
  refreshSessionTaskRuns: agServiceMock.refreshSessionTaskRuns,
  compactSession: agServiceMock.compactSession,
  forkSession: agServiceMock.forkSession,
}));

vi.mock("../../services/deService", () => ({
  acceptDiff: vi.fn(),
  rejectDiff: vi.fn(),
  generateSampleDiff: vi.fn(),
}));

vi.mock("../../services/edLocate", async () => {
  const actual = await vi.importActual<typeof import("../../services/edLocate")>("../../services/edLocate");
  return { ...actual, revealBlock: vi.fn(() => "located") };
});

function dataTransfer(values: Record<string, string>) {
  const types = Object.keys(values);
  return {
    types,
    dropEffect: "none",
    getData(type: string) {
      return values[type] ?? "";
    },
    setData(type: string, value: string) {
      values[type] = value;
      if (!types.includes(type)) types.push(type);
    },
  };
}

function domStringListDataTransfer(values: Record<string, string>) {
  const base = dataTransfer(values);
  const typeNames = Object.keys(values);
  return {
    ...base,
    types: {
      contains: (value: string) => typeNames.includes(value),
      length: typeNames.length,
      item: (index: number) => typeNames[index] ?? null,
    },
  };
}

function dispatchDragEvent(target: HTMLElement, type: "dragover" | "drop", transfer: unknown) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  target.dispatchEvent(event);
  return event;
}

function selectionRef(overrides: Partial<SelectionRef> = {}): SelectionRef {
  return {
    path: "notes/a.md",
    blockId: "abcdef123",
    start: 2,
    end: 5,
    text: "选中的内容",
    ...overrides,
  };
}

function renderComposer() {
  const rendered = render(<Composer />);
  const input = screen.getByRole("textbox") as HTMLElement;
  const dropTarget = rendered.container.querySelector(".composer") as HTMLElement;
  const editor = rendered.container.querySelector(".composer-prosemirror") as HTMLElement;
  return { ...rendered, input, dropTarget, editor };
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  agServiceMock.startTurn.mockReset();
  agServiceMock.listPresetModels.mockReset();
  agServiceMock.listPresetModels.mockResolvedValue([]);
  agServiceMock.uploadByok.mockReset();
  agServiceMock.cancelActiveTurn.mockReset();
  agServiceMock.resolveDecisionAndContinue.mockReset();
  agServiceMock.inspectTurnEffects.mockReset();
  agServiceMock.continueSavedResourceGroup.mockReset();
  agServiceMock.refreshSessionTaskRuns.mockReset();
  agServiceMock.refreshSessionTaskRuns.mockResolvedValue(undefined);
  agServiceMock.compactSession.mockReset();
  agServiceMock.forkSession.mockReset();
  agStore.reset();
  wsStore.reset();
});

afterEach(cleanup);

describe("development verification entry", () => {
  // covers: BR-AG-UI-001
  it("exposes production read recovery paths through the existing isolated selector", () => {
    render(<AgentVerificationPanel />);
    const selector=screen.getByLabelText("验证场景");
    for (const scenario of ["page-contract-recovery","page-contract-exhausted","repeated-oversized-read","repeated-read-tools-blocked","read-failure-same-batch","read-failure-with-evidence","read-failure-gate-denied","read-failure-clarification","tool-description-compatible","protocol-cumulative","native-business-tools"]) {
      fireEvent.change(selector,{target:{value:scenario}});
      expect((selector as HTMLSelectElement).value).toBe(scenario);
    }
    expect(invoke).not.toHaveBeenCalled();
  });
  // covers: BR-AG-UI-001
  it("batch entry preserves real receipts, stops on mismatch and does not manufacture a pass", async () => {
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const scenario = (args as { scenario: string }).scenario;
      return { status: "completed", events: [{ type: "done", stopReason: "stop" }], marker: scenario };
    });
    render(<AgentVerificationPanel />);
    fireEvent.click(screen.getByText("批量运行核心验收"));
    fireEvent.click(screen.getByText("批量运行核心验收"));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("status").textContent).toContain("批量验收失败，已核验 2/30");
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === "ag_verify_run")).toHaveLength(3);
    const evidence = JSON.parse(screen.getByLabelText("批量核心验收证据").textContent!);
    expect(evidence[0]).toMatchObject({ scenario: "chat", matched: true, receipt: { marker: "chat" } });
    expect(evidence[2]).toMatchObject({ scenario: "invalid-json", matched: false, receipt: { status: "completed" } });
    expect((screen.getByText("批量运行核心验收") as HTMLButtonElement).disabled).toBe(false);
  });
  // covers: BR-AG-UI-001
  it("shows actual receipts without declaring business success and blocks double start", async () => {
    let finish!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation(async () => new Promise((resolve) => { finish = resolve; }));
    render(<AgentVerificationPanel />);
    fireEvent.click(screen.getByText("运行验证"));
    fireEvent.click(screen.getByText("运行验证"));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(vi.mocked(invoke).mock.calls[0][0]).toBe("ag_verify_run");
    await act(async () => finish({ status: "error", events: [{ type: "error", code: "AG_MODEL_CONTROL_INVALID" }], modelToolMessages: [{ toolCallId: "observed-call", content: "observed-tool-output" }] }));
    expect(screen.getByRole("status").textContent).toContain("不等于业务成功");
    expect(screen.getByLabelText("运行证据").textContent).toContain("AG_MODEL_CONTROL_INVALID");
    expect(screen.getByLabelText("工具回注证据").textContent).toContain("observed-tool-output");
  });
  // covers: BR-AG-UI-001
  // covers: BR-AG-DATA-005
  it("selects the isolated budget scenario and separates internal counts from safe events", async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: "error",
      events: [{ type: "error", code: "AG_PROMPT_BUDGET_EXCEEDED" }],
      budgetChecks: [{ assemblyReason: "initial", exceeded: true, measurement: { messageLayers: { user: 120000 } } }],
      requestCounts: { gate: 0, model: 0 },
      modelToolMessages: [],
    });
    render(<AgentVerificationPanel />);
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "budget-initial" } });
    fireEvent.click(screen.getByText("运行验证"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Agent 状态：error"));
    expect(vi.mocked(invoke).mock.calls[0][1]).toEqual(expect.objectContaining({ scenario: "budget-initial" }));
    expect(screen.getByLabelText("运行证据").textContent).toContain("AG_PROMPT_BUDGET_EXCEEDED");
    expect(screen.getByLabelText("预算分项证据").textContent).toContain("messageLayers");
    expect(screen.getByText(/隔离网关实际请求：Gate 0 次，模型 0 次/)).toBeTruthy();
    vi.mocked(invoke).mockResolvedValue({
      status: "error",
      followUp: { turnId: "new-turn", sessionId: "session-1", status: "completed" },
      events: [{ type: "error", turnId: "first-turn", code: "AG_PROMPT_BUDGET_EXCEEDED" }, { type: "done", turnId: "new-turn" }],
      budgetChecks: [{ turnId: "first-turn", exceeded: true }, { turnId: "new-turn", exceeded: false }],
      requestCounts: { gate: 1, model: 1 },
      modelToolMessages: [],
    });
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "budget-recovery" } });
    fireEvent.click(screen.getByText("运行验证"));
    await waitFor(() => expect(screen.getByLabelText("后续回合状态").textContent).toContain("new-turn：completed"));
    expect(screen.getByLabelText("后续回合状态").textContent).toContain("session-1");
    expect(vi.mocked(invoke).mock.calls[1][1]).toEqual(expect.objectContaining({ scenario: "budget-recovery" }));
    expect(screen.getByLabelText("运行证据").textContent).toContain("first-turn");
    expect(screen.getByText(/隔离网关实际请求：Gate 1 次，模型 1 次/)).toBeTruthy();
  });
  // covers: BR-AG-UI-001
  // covers: BR-SYS-STATE-008
  it("labels automatic decision continuation as core evidence rather than a user click", async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: "completed",
      events: [{ type: "decision_request_proposed", requestId: "A" }, { type: "decision_request_resolved", requestId: "A" }],
      decisionTrace: [{ requestId: "A", taskRunId: "task-1", outcome: "confirm", alreadyResolved: false, duplicateAlreadyResolved: true }],
      requestCounts: { gate: 3, model: 3 },
      modelToolMessages: [],
    });
    render(<AgentVerificationPanel />);
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "decision-chain" } });
    fireEvent.click(screen.getByText("运行验证"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Agent 状态：completed"));
    expect(vi.mocked(invoke).mock.calls[0][1]).toEqual(expect.objectContaining({ scenario: "decision-chain" }));
    expect(screen.getByLabelText("自动裁决证据").textContent).toContain("task-1");
    expect(screen.getByLabelText("自动裁决证据").textContent).toContain("duplicateAlreadyResolved");
    expect(screen.getByText(/非用户点击、非 DecisionBar 布局验收/)).toBeTruthy();
  });
  // covers: BR-AG-UI-001, BR-SYS-STATE-008
  it("labels isolated preview and session evidence without claiming product success", async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: "preview_guard_checked", events: [], requestCounts: { gate: 0, model: 0 },
      previewTrace: { staleV2ContinuationRejected: true, matchingV1ContinuationOnce: true },
      modelToolMessages: [],
    });
    render(<AgentVerificationPanel />);
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "preview-guard" } });
    fireEvent.click(screen.getByText("运行验证"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("非 Agent 回合、非编辑器验收"));
    expect(vi.mocked(invoke).mock.calls[0][1]).toEqual(expect.objectContaining({ scenario: "preview-guard" }));
    expect(screen.getByLabelText("预览检查点证据").textContent).toContain("staleV2ContinuationRejected");
    expect(screen.getByText(/不验证前端超时、实际编辑器、接受或保存/)).toBeTruthy();
    vi.mocked(invoke).mockResolvedValue({
      status: "session_memory_checked", events: [], requestCounts: { gate: 6, model: 6 },
      promptTrace: [{ selectedMemory: true }, { selectedMemory: false }],
      sessionTrace: { waitingTaskStatus: "waiting", crossSessionHistoryRejectedBeforeGate: true },
      modelToolMessages: [],
    });
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "session-memory" } });
    fireEvent.click(screen.getByText("运行验证"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("非真实模型、非记忆库面板验收"));
    expect(vi.mocked(invoke).mock.calls[1][1]).toEqual(expect.objectContaining({ scenario: "session-memory" }));
    expect(screen.getByLabelText("会话装配证据").textContent).toContain("selectedMemory");
    expect(screen.getByLabelText("会话状态证据").textContent).toContain("crossSessionHistoryRejectedBeforeGate");
    expect(screen.getByText(/非实际标签切换布局验收/)).toBeTruthy();
  });
  // covers: BR-AG-UI-001
  it("sends cancellation only to its verification identity and retains transport failure", async () => {
    let fail!: (reason: unknown) => void;
    let finishCancel!: (value: unknown) => void;
    vi.mocked(invoke).mockImplementation(async (command) => command === "ag_verify_run"
      ? new Promise((_, reject) => { fail = reject; }) : new Promise((resolve) => { finishCancel = resolve; }));
    render(<AgentVerificationPanel />);
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "budget-recovery-delay" } });
    fireEvent.click(screen.getByText("运行验证"));
    const id = (vi.mocked(invoke).mock.calls[0][1] as { runId: string }).runId;
    expect(vi.mocked(invoke).mock.calls[0][1]).toEqual(expect.objectContaining({ scenario: "budget-recovery-delay" }));
    fireEvent.click(screen.getByText("取消验证"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("ag_verify_cancel", { runId: id }));
    await act(async () => fail({ code: "AG_VERIFICATION_ERROR", message: "transport failed" }));
    await act(async () => finishCancel(undefined));
    expect(screen.getByRole("status").textContent).toContain("transport failed");
  });
  // covers: BR-AG-UI-001
  it("releases the verification controls after a cancelled follow-up and permits another run", async () => {
    let finishFirst!: (value: unknown) => void;
    let runCount = 0;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "ag_verify_cancel") return undefined;
      runCount += 1;
      if (runCount === 1) return new Promise((resolve) => { finishFirst = resolve; });
      return { status: "completed", events: [{ type: "done", stopReason: "stop" }], modelToolMessages: [] };
    });
    render(<AgentVerificationPanel />);
    fireEvent.change(screen.getByLabelText("验证场景"), { target: { value: "budget-recovery-delay" } });
    const runButton = screen.getByRole("button", { name: "运行验证" }) as HTMLButtonElement;
    const cancelButton = screen.getByRole("button", { name: "取消验证" }) as HTMLButtonElement;
    fireEvent.click(runButton);
    expect(runButton.disabled).toBe(true);
    fireEvent.click(cancelButton);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已请求取消"));
    await act(async () => finishFirst({
      status: "error",
      followUp: { turnId: "second-turn", sessionId: "same-session", status: "cancelled" },
      events: [{ type: "error", turnId: "first-turn", code: "AG_PROMPT_BUDGET_EXCEEDED" }, { type: "done", turnId: "second-turn", stopReason: "cancelled" }],
      modelToolMessages: [],
    }));
    expect(runButton.disabled).toBe(false);
    expect(cancelButton.disabled).toBe(true);
    expect(screen.getByLabelText("后续回合状态").textContent).toContain("second-turn：cancelled");
    fireEvent.click(runButton);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Agent 状态：completed"));
    expect(runCount).toBe(2);
  });
});

describe("DecisionRequest identity isolation", () => {
  function pending(requestId: string) {
    return { requestId, sessionId: agStore.getSnapshot().activeSessionId, turnId: "turn-deciding", kind: "manual_confirm", payload: {summary: requestId} };
  }

  // covers: BR-SYS-STATE-007
  // covers: BR-AG-UI-001
  it("keeps successor request and action when the old submission finishes", async () => {
    let finish!: (value: unknown) => void;
    agServiceMock.resolveDecisionAndContinue.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    agStore.setPendingDecision(pending("A"));
    render(<DecisionBar />);
    const button = screen.getByRole("button", {name:"确认并继续"});
    act(() => { fireEvent.click(button); fireEvent.click(button); });
    expect(agServiceMock.resolveDecisionAndContinue).toHaveBeenCalledTimes(1);
    const b = pending("B");
    const action = {sessionId:b.sessionId,turnId:b.turnId,action:"deciding" as const,label:"等待 B"};
    act(() => { agStore.setPendingDecision(b); agStore.setCurrentAction(action); });
    expect((screen.getByRole("button", {name:"确认并继续"}) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => finish({status:"waiting"}));
    expect(agStore.getSnapshot().pendingDecision).toEqual(b);
    expect(agStore.getSnapshot().currentAction).toBe(action);
    expect(screen.getByText("B")).not.toBeNull();
  });

  // covers: BR-SYS-STATE-007
  it("does not leak old errors into the new request and permits a failed request retry", async () => {
    let fail!: (cause: unknown) => void;
    agServiceMock.resolveDecisionAndContinue.mockImplementationOnce(() => new Promise((_,reject) => {fail=reject;}));
    agStore.setPendingDecision(pending("old"));
    render(<DecisionBar />);
    fireEvent.click(screen.getByRole("button", {name:"确认并继续"}));
    const next = pending("next");
    act(() => agStore.setPendingDecision(next));
    await act(async () => fail({code:"OLD",message:"old failure",decisionResolved:true}));
    expect(agStore.getSnapshot().pendingDecision).toEqual(next);
    expect(screen.queryByText(/old failure/)).toBeNull();
    expect(agStore.getSnapshot().sessions.find(s=>s.id===next.sessionId)?.messages.some(m=>m.error && m.content.includes("old failure"))).toBe(true);
    agServiceMock.resolveDecisionAndContinue.mockRejectedValueOnce({code:"RETRY",message:"暂时失败"});
    fireEvent.click(screen.getByRole("button", {name:"确认并继续"}));
    await screen.findByText("[RETRY] 暂时失败");
    expect(agStore.getSnapshot().pendingDecision).toEqual(next);
    agServiceMock.resolveDecisionAndContinue.mockResolvedValueOnce({status:"completed"});
    fireEvent.click(screen.getByRole("button", {name:"确认并继续"}));
    await waitFor(() => expect(agStore.getSnapshot().pendingDecision).toBeNull());
  });

  // covers: BR-SYS-STATE-007
  it("writes a delayed resource receipt only to the originating session", async () => {
    let finish!: (value: unknown) => void;
    agServiceMock.resolveDecisionAndContinue.mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
    const origin = pending("resource");
    agStore.setPendingDecision({...origin,payload:{workspaceOperationPlanId:"plan",summary:"资源操作"}});
    render(<DecisionBar />);
    fireEvent.click(screen.getByRole("button",{name:"确认并执行"}));
    let other = "";
    act(() => { other = agStore.newSession(); });
    expect(screen.queryByText("等待你的决策")).toBeNull();
    await act(async () => finish({workspaceOperationReceipt:{final_status:"failed",item_receipts:[],compensation_receipts:[]}}));
    const sessions=agStore.getSnapshot().sessions;
    expect(sessions.find(s=>s.id===origin.sessionId)?.messages.some(m=>m.content.includes("资源操作未完整完成"))).toBe(true);
    expect(sessions.find(s=>s.id===other)?.messages).toHaveLength(0);
  });

  // covers: BR-SYS-STATE-007
  it("长资源操作清单放入独立滚动区，操作按钮保持在卡片底部", () => {
    const decision = pending("long-operations");
    agStore.setPendingDecision({
      ...decision,
      kind: "permission",
      payload: {
        summary: "确认执行 45 项工作区资源操作",
        workspaceOperationPlanId: "plan-long",
        operations: Array.from({ length: 45 }, (_, index) => ({
          itemId: `item-${index}`,
          kind: "delete_resource",
          sourcePath: `测试与草稿/${index}.docx`,
        })),
        consequences: {
          recursive_count: 45,
          affected_sessions: [],
          affected_diffs: [],
          affected_references: [],
          recoverable: true,
        },
        recoverable: true,
        failurePolicy: "fail_fast_compensate",
      },
    });
    const { container } = render(<DecisionBar />);
    const card = container.querySelector(".decisionbar") as HTMLElement;
    const body = card.querySelector(".decisionbar-body") as HTMLElement;
    const actions = card.querySelector(".decisionbar-actions") as HTMLElement;
    expect(card.className).toContain("decisionbar-scrollable");
    expect(body).toBeTruthy();
    expect(body.textContent).toContain("测试与草稿/44.docx");
    expect(actions.textContent).toContain("确认并执行");
    expect(body.contains(actions)).toBe(false);
  });

  // covers: BR-SYS-STATE-007
  it("clears only matching request identity and never a replacement action object", () => {
    const decision=pending("guard");
    agStore.setPendingDecision(decision);
    for (const wrong of [{...decision,sessionId:"other"},{...decision,turnId:"other"},{...decision,requestId:"other"}]) {
      expect(agStore.clearPendingDecision(wrong)).toBe(false);
      expect(agStore.getSnapshot().pendingDecision).toEqual(decision);
    }
    const old = {sessionId:decision.sessionId,turnId:decision.turnId,action:"tool" as const,label:"old"};
    const replacement={...old};
    agStore.setCurrentAction(replacement);
    agStore.clearCurrentAction(old);
    expect(agStore.getSnapshot().currentAction).toBe(replacement);
    expect(agStore.clearPendingDecision(decision)).toBe(true);
    expect(agStore.getSnapshot().currentAction).toBe(replacement);
    agStore.setPendingDecision({requestId:"legacy-timeline",kind:"manual_confirm"});
    const boundSession=agStore.getSnapshot().activeSessionId;
    agStore.newSession();
    expect(agStore.getSnapshot().pendingDecision?.sessionId).toBe(boundSession);
    render(<DecisionBar />);
    expect(screen.queryByText("等待你的决策")).toBeNull();
  });
});

describe("Composer · 引用令牌", () => {
  // covers: BR-AG-DATA-007
  it("聊天菜单同步 Flash 预设，但保留旧选择直到用户手动切换", async () => {
    const models = modelStore.getSnapshot().models;
    const proKey = "deepseek/deepseek-v4-pro";
    const flashKey = "deepseek/deepseek-flash";
    modelStore.select(proKey);
    modelStore.setCapabilityPref("agentEdit", { mode: "explicit", modelKey: proKey });
    agServiceMock.listPresetModels.mockResolvedValueOnce([
      { provider: "deepseek", model: "deepseek-flash", label: "DeepSeek Flash（网关）", source: "preset" },
      ...models.filter((model) => modelKey(model) !== flashKey),
    ]);
    renderComposer();
    const selector = screen.getByTitle("模型选择");
    expect(selector.textContent).toContain("DeepSeek Pro");
    expect(selector.textContent).not.toContain("预设");
    fireEvent.click(selector);
    await waitFor(() => expect(screen.getByText("DeepSeek Flash（网关）")).toBeTruthy());
    expect(screen.getByRole("menu").textContent).not.toContain("预设");
    expect(agServiceMock.listPresetModels).toHaveBeenCalledTimes(1);
    expect(modelStore.getSnapshot().selectedKey).toBe(proKey);
    expect(modelKey(modelStore.resolveFor("agentEdit"))).toBe(proKey);
    fireEvent.click(screen.getByText("DeepSeek Flash（网关）"));
    expect(screen.getByTitle("模型选择").textContent).toContain("DeepSeek Flash（网关）");
    expect(modelStore.getSnapshot().selectedKey).toBe(proKey);
    expect(modelKey(modelStore.resolveFor("agentEdit"))).toBe(flashKey);
    agServiceMock.listPresetModels.mockRejectedValueOnce(new Error("gateway unavailable"));
    fireEvent.click(screen.getByTitle("模型选择"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("预设清单同步失败"));
    expect(modelKey(modelStore.resolveFor("agentEdit"))).toBe(flashKey);
    expect(agServiceMock.startTurn).not.toHaveBeenCalled();
    modelStore.setCapabilityPref("agentEdit", { mode: "followGlobal" });
  });
  // covers: BR-REF-DATA-004
  // SelectionRef 粘贴必须生成输入流内 ReferenceToken，并同步显示草稿引用。
  it("粘贴编辑器 SelectionRef 时在输入流和草稿区同时生成引用", async () => {
    const { input, editor } = renderComposer();
    expect(screen.queryByText("build")).toBeNull();
    const permTrigger = screen.getByRole("button", { name: "代理权限级别：协作" });
    expect(permTrigger.textContent).toContain("协作");
    fireEvent.click(permTrigger);
    expect(screen.getByRole("menuitemradio", { name: /顾问/ })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: /协作/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /托管/ }));
    const activeId = agStore.getSnapshot().activeSessionId;
    expect(agStore.getSnapshot().sessions.find((s) => s.id === activeId)?.permissionLevel).toBe("autonomous");
    expect(screen.getByRole("button", { name: "代理权限级别：托管" })).toBeTruthy();
    act(() => agStore.setSessionPermissionLevel(activeId, "standard"));
    const ref = selectionRef();

    fireEvent.paste(input, {
      clipboardData: dataTransfer({ [SELECTION_REF_MIME]: JSON.stringify(ref) }),
    });

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token").length).toBe(1);
    });
    expect(screen.queryByLabelText("草稿引用")).not.toBeNull();
    expect(screen.getAllByText("选区 a.md#abcdef[2-5]").length).toBeGreaterThanOrEqual(1);

    act(() => agStore.setActiveTurn(activeId, "turn-1"));
    const stopButton = screen.getByTitle("停止当前 Agent 回合");
    expect(stopButton.querySelector("svg")).toBeTruthy();
    expect(stopButton.querySelector("svg rect")).toBeTruthy();
    expect(stopButton.textContent?.trim()).toBe("");
    fireEvent.click(stopButton);
    expect(agServiceMock.cancelActiveTurn).toHaveBeenCalledTimes(1);
  });

  // covers: BR-REF-DATA-004
  // 文档引用拖入输入面必须进入正文流，而不是只停留在输入框上方。
  it("拖入文件树或标签栏文档引用时生成 doc ReferencePayload token", async () => {
    const { dropTarget, editor } = renderComposer();

    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/a.md" }) }),
    });

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-doc").length).toBe(1);
    });
    expect(screen.getAllByText("notes/a.md").length).toBeGreaterThanOrEqual(1);
  });

  // covers: BR-REF-DATA-004
  // drop 落在 TipTap 内容区时，Composer capture 阶段必须识别 DOMStringList 形态 types 并生成引用。
  it("在编辑器内部 drop 时兼容 DOMStringList 形态 DataTransfer.types", async () => {
    const { editor } = renderComposer();
    const transfer = domStringListDataTransfer({
      [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/webview.md" }),
    });

    const dragover = dispatchDragEvent(editor, "dragover", transfer);
    expect(dragover.defaultPrevented).toBe(true);
    dispatchDragEvent(editor, "drop", transfer);

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-doc").length).toBe(1);
    });
    expect(screen.getAllByText("notes/webview.md").length).toBeGreaterThanOrEqual(1);
  });

  // covers: BR-REF-DATA-003
  // session 等新引用类型通过统一 ReferencePayload MIME 进入 Composer。
  it("支持会话等新 ReferencePayload MIME 进入 Composer", async () => {
    const { dropTarget, editor } = renderComposer();
    const payload: ReferencePayload = {
      kind: "session",
      sessionId: "s1",
      title: "需求讨论",
      messages: [{ role: "user", content: "引用需求" }],
    };

    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [REFERENCE_MIME]: JSON.stringify(payload) }),
    });

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-session").length).toBe(1);
    });
    expect(screen.getAllByText("会话 需求讨论").length).toBeGreaterThanOrEqual(1);
  });

  // covers: BR-REF-DATA-003
  // 外部 URL 与长文本粘贴映射为 url/long_text ReferencePayload。
  it("外部 URL 和超过阈值的纯文本粘贴会形成引用令牌", async () => {
    const { input, editor } = renderComposer();

    fireEvent.paste(input, {
      clipboardData: dataTransfer({ "text/plain": "https://example.com/a" }),
    });
    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-url").length).toBe(1);
    });

    const long = "a".repeat(LONG_TEXT_REF_THRESHOLD + 1);
    fireEvent.paste(input, {
      clipboardData: dataTransfer({ "text/plain": long }),
    });
    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-long_text").length).toBe(1);
    });
  });

  // covers: BR-REF-DATA-004
  // 草稿 chip 超过 5 条折叠，输入流内 ReferenceToken 不折叠。
  it("超过 5 条草稿引用时折叠 chip，但输入流令牌不折叠", async () => {
    const { dropTarget, editor } = renderComposer();

    for (let i = 0; i < 6; i += 1) {
      fireEvent.drop(dropTarget, {
        dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: `notes/${i}.md` }) }),
      });
    }

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-doc").length).toBe(6);
    });
    expect(screen.queryByText("+1 引用")).not.toBeNull();
  });

  it("执行中 Enter 进入待发队列而不打断，且不再显示补充/加入队列按钮", async () => {
    const { dropTarget, input } = renderComposer();
    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/a.md" }) }),
    });
    await waitFor(() => expect(screen.getAllByText("notes/a.md").length).toBeGreaterThanOrEqual(1));

    const sessionId = agStore.getSnapshot().activeSessionId;
    act(() => agStore.setActiveTurn(sessionId, "turn-queue"));
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      const queued = agStore.getSnapshot().sessions.find((s) => s.id === sessionId)?.queuedPrompts;
      expect(queued).toHaveLength(1);
      expect(queued?.[0].prompt).toContain("notes/a.md");
      expect(queued?.[0].references).toHaveLength(1);
    });
    expect(agServiceMock.startTurn).not.toHaveBeenCalled();
    expect(screen.queryByText("补充纠偏")).toBeNull();
    expect(screen.queryByText("加入队列")).toBeNull();
  });

  // covers: BR-AG-STATE-001
  // AG-SESSION-TURN-ISOLATION-01：其他会话运行中不再禁用本会话发送。
  it("其他会话运行中，新会话仍可发送且不释放原会话的活动回合", async () => {
    const running = agStore.getSnapshot().activeSessionId;
    act(() => agStore.setActiveTurn(running, "turn-running"));
    const sessionB = agStore.newSession();
    expect(agStore.getSnapshot().activeSessionId).toBe(sessionB);

    const { dropTarget } = renderComposer();
    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/a.md" }) }),
    });
    const sendButton = await waitFor(() => {
      const button = screen.getByTitle("发送（Enter）") as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      return button;
    });
    fireEvent.click(sendButton);

    expect(agServiceMock.startTurn).toHaveBeenCalledWith(
      "[引用:notes/a.md]",
      expect.objectContaining({ references: [{ kind: "doc", relPath: "notes/a.md" }] }),
    );
    expect(agStore.getSnapshot().activeTurns[running]).toBe("turn-running");
  });

  // covers: BR-REF-DATA-004
  // 纯引用消息可发送；发送时带 references，displayParts 保留发送后令牌显示。
  it("纯引用消息可发送，发送时携带 references 与发送后显示 parts", async () => {
    const { dropTarget } = renderComposer();

    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/a.md" }) }),
    });

    const sendButton = await waitFor(() => {
      const button = screen.getByTitle("发送（Enter）") as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      return button;
    });
    expect(sendButton.querySelectorAll("svg path")).toHaveLength(2);
    expect(sendButton.textContent?.trim()).toBe("");
    fireEvent.click(sendButton);

    expect(agServiceMock.startTurn).toHaveBeenCalledWith(
      "[引用:notes/a.md]",
      expect.objectContaining({
        references: [{ kind: "doc", relPath: "notes/a.md" }],
        displayParts: [
          expect.objectContaining({
            type: "reference",
            kind: "doc",
            label: "notes/a.md",
            payload: { kind: "doc", relPath: "notes/a.md" },
          }),
          { type: "text", text: " " },
        ],
      }),
    );
  });

  // covers: BR-REF-DATA-003
  // drag session 快路径（REF-REFERENCE-REPAIR-01 F1）：源端 startReferenceDrag 后 drop 命中。
  it("drop 经 drag session 快路径生成引用令牌", async () => {
    const { dropTarget, editor } = renderComposer();
    const dt = dataTransfer({});
    startReferenceDrag(dt, { kind: "doc", relPath: "notes/fast.md" });

    fireEvent.drop(dropTarget, { dataTransfer: dt });

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-doc").length).toBe(1);
    });
  });

  // covers: BR-REF-DATA-003
  // drag session 保底通道：custom MIME 全部不可见时，仅 text/plain marker 仍可解析生成令牌。
  it("drop 在 custom MIME 不可见时经 text/plain marker 保底生成引用令牌", async () => {
    const { dropTarget, editor } = renderComposer();
    const dt = dataTransfer({});
    startReferenceDrag(dt, { kind: "doc", relPath: "notes/fallback.md" });
    // 构造仅 text/plain（marker）可见的 transfer：模拟 WebKit 清洗 custom MIME。
    const fallback = dataTransfer({ "text/plain": dt.getData("text/plain") });

    fireEvent.drop(dropTarget, { dataTransfer: fallback });

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-doc").length).toBe(1);
    });
  });

  // covers: BR-REF-DATA-003
  // 外部文件拖入（F5）：dataTransfer.files 非空生成 file 引用令牌，仅元数据不读内容。
  it("外部文件拖入生成 file 引用令牌", async () => {
    const { dropTarget, editor } = renderComposer();
    const dt = dataTransfer({ "text/uri-list": "file:///tmp/report.pdf" });
    Object.defineProperty(dt, "files", {
      value: [{ name: "report.pdf", size: 2048 }],
    });

    fireEvent.drop(dropTarget, { dataTransfer: dt });

    await waitFor(() => {
      expect(editor.querySelectorAll(".ref-token-file").length).toBe(1);
    });
    expect(screen.getAllByText("文件 report.pdf").length).toBeGreaterThanOrEqual(1);
  });

  it("切换会话时输入框草稿和引用跟随会话恢复", async () => {
    const first = agStore.getSnapshot().activeSessionId;
    const { dropTarget, editor } = renderComposer();

    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/a.md" }) }),
    });

    await waitFor(() => {
      expect(editor.textContent).toContain("notes/a.md");
    });

    let second = "";
    act(() => {
      second = agStore.newSession();
    });

    await waitFor(() => {
      expect(editor.textContent).not.toContain("notes/a.md");
    });
    expect(screen.queryByLabelText("草稿引用")).toBeNull();

    fireEvent.drop(dropTarget, {
      dataTransfer: dataTransfer({ [DOC_REF_MIME]: JSON.stringify({ relPath: "notes/b.md" }) }),
    });

    await waitFor(() => {
      expect(editor.textContent).toContain("notes/b.md");
    });

    act(() => {
      agStore.switchSession(first);
    });

    await waitFor(() => {
      expect(editor.textContent).toContain("notes/a.md");
      expect(editor.textContent).not.toContain("notes/b.md");
    });

    act(() => {
      agStore.switchSession(second);
    });

    await waitFor(() => {
      expect(editor.textContent).toContain("notes/b.md");
      expect(editor.textContent).not.toContain("notes/a.md");
    });
  });
});

describe("Composer · 代理权限偏好（TERM-AG-032）", () => {
  const permissionPrefKey = "binder.ag.permission.v1";

  afterEach(() => {
    window.localStorage.removeItem(permissionPrefKey);
  });

  // covers: BR-AG-STATE-002
  it("按会话记住显式选择，重启恢复，新会话保持默认协作，损坏偏好回落标准", () => {
    window.localStorage.removeItem(permissionPrefKey);
    agStore.reset();
    const firstId = agStore.newSession();
    renderComposer();
    expect(screen.getByRole("button", { name: "代理权限级别：协作" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "代理权限级别：协作" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /托管/ }));
    expect(agStore.getSnapshot().sessions.find((s) => s.id === firstId)?.permissionLevel).toBe("autonomous");
    const storedPreference = JSON.parse(window.localStorage.getItem(permissionPrefKey) ?? "{}");
    expect(storedPreference).toMatchObject({ bySession: { [firstId]: "autonomous" } });
    expect(storedPreference.last).toBeUndefined();

    const restored: AgSession = {
      id: firstId,
      title: "新对话",
      mode: "edit",
      messages: [],
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: false,
    };
    act(() => agStore.hydrateSessions([restored], firstId));
    expect(agStore.getSnapshot().sessions.find((s) => s.id === firstId)?.permissionLevel).toBe("autonomous");
    expect(screen.getByRole("button", { name: "代理权限级别：托管" })).toBeTruthy();

    let secondId = "";
    act(() => { secondId = agStore.newSession(); });
    expect(agStore.getSnapshot().sessions.find((s) => s.id === secondId)?.permissionLevel).toBeUndefined();
    expect(screen.getByRole("button", { name: "代理权限级别：协作" })).toBeTruthy();
    const storedAfterNewSession = JSON.parse(window.localStorage.getItem(permissionPrefKey) ?? "{}");
    expect(storedAfterNewSession.bySession?.[secondId]).toBeUndefined();

    window.localStorage.setItem(permissionPrefKey, "{not-json");
    act(() => agStore.hydrateSessions([restored], firstId));
    expect(agStore.getSnapshot().sessions.find((s) => s.id === firstId)?.permissionLevel).toBeUndefined();
    expect(screen.getByRole("button", { name: "代理权限级别：协作" })).toBeTruthy();
  });
});

// Migrated intact from AgentPanel.test.tsx (aligned with minimal AgentPanel header + left AgentSessionsPanel).
describe("AgentPanel migrated suite", () => {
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
    vi.clearAllMocks();
    agStore.reset();
    const id = agStore.newSession();
    agStore.pushMessage(id, { id: "u1", role: "user", content: "引用这段会话" });
    agStore.pushMessage(id, { id: "a1", role: "assistant", content: "可以" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  describe("AgentPanel · 极简顶栏与空态", () => {
    it("空态显示历史会话入口并回调左侧栏；普通会话仅显示标题与新建按钮；分支会话展示分支跳回按钮", () => {
      const onOpenSessionsPanel = vi.fn();
      act(() => agStore.resetEmpty());
      const emptyView = render(<AgentPanel onOpenSessionsPanel={onOpenSessionsPanel} />);
      expect(screen.getByText("还没有对话")).toBeTruthy();
      expect(screen.queryByRole("tab")).toBeNull();
      expect(screen.getByRole("textbox", { name: "Agent 输入" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "历史会话" }));
      expect(onOpenSessionsPanel).toHaveBeenCalledTimes(1);
      emptyView.unmount();

      act(() => {
        agStore.reset();
        const id = agStore.newSession();
        agStore.pushMessage(id, { id: "u1", role: "user", content: "普通根会话" });
      });
      const rootView = render(<AgentPanel />);
      expect(screen.queryByText("开发验证（隔离环境）")).toBeNull();
      expect(screen.queryByRole("tab")).toBeNull();
      expect(screen.getByTitle("普通根会话")).toBeTruthy();
      expect(screen.getByRole("button", { name: "新建对话" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "分支来源" })).toBeNull();
      rootView.unmount();

      act(() => {
        agStore.hydrateSessions(
          [
            {
              id: "s-root",
              title: "原始会话",
              mode: "edit",
              messages: [],
              toolCalls: [],
              createdAt: 1,
              archived: false,
              turnsLoaded: true,
            },
            {
              id: "s-fork",
              title: "原始会话 · 分支",
              mode: "edit",
              messages: [],
              toolCalls: [],
              createdAt: 2,
              archived: false,
              turnsLoaded: true,
              parentSessionId: "s-root",
            },
          ],
          "s-fork",
        );
      });
      render(<AgentPanel />);
      const branchBtn = screen.getByRole("button", { name: "分支来源" });
      fireEvent.click(branchBtn);
      expect(switchAgentSession).toHaveBeenCalledWith("s-root");
    });
  });

  describe("AgentSessionsPanel · 左侧会话列表与管理", () => {
    it("拖拽会话行写入 session ReferencePayload，点击切换并触发激活回调", () => {
      const onSessionActivated = vi.fn();
      const { container } = render(<AgentSessionsPanel onSessionActivated={onSessionActivated} />);
      const item = container.querySelector(".agsessions-item.is-docked") as HTMLElement;
      const { values, dataTransfer } = dragData();

      fireEvent.dragStart(item, { dataTransfer });
      const payload = JSON.parse(values.get(REFERENCE_MIME) ?? "{}");
      expect(payload.kind).toBe("session");
      expect(payload.title).toBe("引用这段会话");
      expect(payload.messages).toEqual([
        { role: "user", content: "引用这段会话" },
        { role: "assistant", content: "可以" },
      ]);

      fireEvent.click(item.querySelector(".agsessions-main") as HTMLElement);
      expect(switchAgentSession).toHaveBeenCalledWith(agStore.getSnapshot().activeSessionId);
      expect(onSessionActivated).toHaveBeenCalledTimes(1);
    });

    it("会话行确认后删除对应代理编辑会话，取消确认时不调用删除服务", async () => {
      vi.mocked(deleteAgentSession).mockResolvedValue();

      render(<AgentSessionsPanel />);
      fireEvent.click(screen.getByRole("button", { name: "删除会话 引用这段会话" }));

      const dialog = screen.getByRole("alertdialog", { name: "确认删除会话" });
      expect(dialog.textContent).toContain("确认删除会话");
      expect(dialog.previousElementSibling?.classList.contains("agsessions-item")).toBe(true);
      expect(dialog.previousElementSibling?.textContent).toContain("引用这段会话");
      expect(deleteAgentSession).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      expect(screen.queryByRole("alertdialog", { name: "确认删除会话" })).toBeNull();
      expect(deleteAgentSession).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "删除会话 引用这段会话" }));
      fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
      await waitFor(() => expect(deleteAgentSession).toHaveBeenCalledTimes(1));
      expect(deleteAgentSession).toHaveBeenCalledWith(agStore.getSnapshot().activeSessionId);
    });
  });
});

// Migrated intact from AutocompleteOverlay.test.tsx.
describe("AutocompleteOverlay migrated suite", () => {
  const autocompleteTarget: AssistTarget = {
    docPath: "notes/a.md",
    loadSeq: 1,
    blockId: "b1",
    start: 2,
    end: 2,
    text: "",
    prefix: "前文",
    before: "前",
    after: "后",
    mode: "cursor",
  };

  afterEach(() => {
    cleanup();
    assistStore.resetForTest();
  });

  function isKeyboardScope(event: KeyboardEvent): boolean {
    const host = document.querySelector(".editor-host");
    const targetNode = event.target instanceof Node ? event.target : null;
    const active = document.activeElement;
    return Boolean(host && ((targetNode && host.contains(targetNode)) || (active && host.contains(active))));
  }

  function renderOverlay(onPick = vi.fn()) {
    const requestId = assistStore.openAutocomplete({ x: 1, y: 2 }, autocompleteTarget);
    assistStore.setSuggestions(requestId, ["候选一", "候选二", "候选三"]);
    const onDismiss = vi.fn();
    render(
      <>
        <button data-testid="outside">outside</button>
        <div className="editor-host">
          <button data-testid="inside">inside</button>
          <AutocompleteOverlay onPick={onPick} onDismiss={onDismiss} isKeyboardScope={isKeyboardScope} />
        </div>
      </>,
    );
    return { onPick, onDismiss };
  }

  describe("AutocompleteOverlay keyboard scope", () => {
    // covers: BR-AG-STATE-003
    // window 级监听只能在编辑器/overlay 焦点范围内采纳，避免输入框外误触 Tab/数字键。
    it("ignores numeric picks outside editor keyboard scope", () => {
      const onPick = vi.fn();
      renderOverlay(onPick);

      screen.getByTestId("outside").focus();
      fireEvent.keyDown(window, { key: "1" });
      expect(onPick).not.toHaveBeenCalled();

      screen.getByTestId("inside").focus();
      fireEvent.keyDown(window, { key: "2" });
      expect(onPick).toHaveBeenCalledWith("候选二");
    });

    // covers: BR-AG-STATE-003
    // 输入法 composition 期间不得用数字键/Tab 采纳候选。
    it("does not pick while composing text", () => {
      const onPick = vi.fn();
      renderOverlay(onPick);
      screen.getByTestId("inside").focus();

      const event = new KeyboardEvent("keydown", { key: "1", bubbles: true });
      Object.defineProperty(event, "isComposing", { value: true });
      window.dispatchEvent(event);

      expect(onPick).not.toHaveBeenCalled();
    });

    // covers: BR-AG-STATE-003
    // 候选失败或不足时不应把刚触发的浮层瞬间关闭；保留轻量空态，避免用户体感为快捷键无效。
    it("keeps a visible empty state when generation returns no suggestions", () => {
      const requestId = assistStore.openAutocomplete({ x: 1, y: 2 }, autocompleteTarget);
      assistStore.setAutocompleteFailure(requestId, "parse_underflow");

      render(<AutocompleteOverlay onPick={vi.fn()} onDismiss={vi.fn()} />);

      const empty = screen.getByText("暂无可用续写");
      expect(empty).toBeTruthy();
      expect(empty.closest(".assist-ac")?.getAttribute("data-failure-reason")).toBe("parse_underflow");
    });
  });
});

// Migrated intact from MessageList.test.tsx.
describe("MessageList migrated suite", () => {
  function visibleFlow(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll(".msg-body, .diffcard-title")).map((node) =>
      node.textContent?.trim() ?? "",
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    agStore.reset();
    deStore.reset();
  });

  describe("MessageList · DiffCard 回合归属渲染", () => {
    // covers: BR-DE-STATE-001, BR-AG-DATA-003
    it("DiffCard 插入各自 assistant 消息后，而不是沉底汇总", () => {
      const sessionId = agStore.newSession();
      agStore.pushMessage(sessionId, { id: "u1", role: "user", content: "第一轮" });
      agStore.pushMessage(sessionId, { id: "a1", role: "assistant", content: "第一轮 AI" });
      agStore.pushMessage(sessionId, { id: "u2", role: "user", content: "第二轮" });
      agStore.pushMessage(sessionId, { id: "a2", role: "assistant", content: "第二轮 AI" });
      deStore.addDiff(diff({ diffId: "d2", sessionId, anchorMessageId: "a2", title: "第二轮修改", createdAt: 2 }));
      deStore.addDiff(diff({ diffId: "d1", sessionId, anchorMessageId: "a1", title: "第一轮修改", createdAt: 1 }));

      const { container } = render(<MessageList />);

      expect(visibleFlow(container)).toEqual([
        "第一轮",
        "第一轮 AI",
        "第一轮修改",
        "第二轮",
        "第二轮 AI",
        "第二轮修改",
      ]);
    });

    it("不显示其他会话的 DiffCard，未归属卡进入当前消息流 fallback 区", () => {
      const current = agStore.newSession();
      agStore.pushMessage(current, { id: "u1", role: "user", content: "当前会话" });
      agStore.pushMessage(current, { id: "a1", role: "assistant", content: "当前 AI" });
      const other = agStore.newSession();
      agStore.pushMessage(other, { id: "u2", role: "user", content: "其他会话" });
      agStore.pushMessage(other, { id: "a2", role: "assistant", content: "其他 AI" });
      agStore.switchSession(current);
      deStore.addDiff(diff({ diffId: "current", sessionId: current, title: "未归属当前修改", createdAt: 1 }));
      deStore.addDiff(diff({ diffId: "other", sessionId: other, anchorMessageId: "a2", title: "其他会话修改", createdAt: 2 }));

      render(<MessageList />);

      expect(screen.getByText("未归属修改建议 · 1")).toBeTruthy();
      expect(screen.getByText("未归属当前修改")).toBeTruthy();
      expect(screen.queryByText("其他会话修改")).toBeNull();
    });

    it("不把无会话归属的全局 pending diff 混进当前历史流", () => {
      const current = agStore.newSession();
      agStore.pushMessage(current, { id: "u1", role: "user", content: "当前会话" });
      agStore.pushMessage(current, { id: "a1", role: "assistant", content: "当前 AI" });
      deStore.addDiff(diff({ diffId: "global", sessionId: undefined, title: "全局未归属修改", createdAt: 1 }));

      render(<MessageList />);

      expect(screen.queryByText("全局未归属修改")).toBeNull();
    });

    it("历史工具卡插入对应 assistant 消息后，而不是沉底汇总", () => {
      const sessionId = agStore.newSession();
      agStore.pushMessage(sessionId, { id: "u1", role: "user", content: "读取文档" });
      agStore.pushMessage(sessionId, {
        id: "a1",
        role: "assistant",
        content: "已读取",
        toolCalls: [{ id: "tc1", name: "read_doc", state: "done", detail: "notes/a.md", readonly: true, anchorMessageId: "a1" }],
      });
      agStore.pushMessage(sessionId, { id: "u2", role: "user", content: "第二轮" });

      const { container } = render(<MessageList />);

      expect(visibleFlow(container)).toEqual(["读取文档", "已读取", "第二轮"]);
      expect(screen.getByText("查阅文稿")).toBeTruthy();
      expect(screen.queryByText("未归属工具调用")).toBeNull();
    });

    it("活动回合不显示未完成，停止后仅显示一份诊断并允许重试", () => {
      const sessionId = agStore.newSession();
      agStore.pushMessage(sessionId, { id: "u1", role: "user", content: "你好", turnId: "t1", turnStatus: "draft" });
      agStore.setActiveTurn(sessionId, "t1");
      const { rerender } = render(<MessageList />);
      expect(screen.queryByText("重新生成")).toBeNull();
      agStore.setTurnStatus(sessionId, "t1", "draft", { code: "DB_ERROR", message: "数据库暂不可用", retriable: true, diagnostic: { version: 1, observedAt: "frontend_invoke", category: "unknown", rootCauseStatus: "unknown" } });
      agStore.clearActiveTurn("t1");
      rerender(<MessageList />);
      expect(screen.getAllByText(/数据库暂不可用/)).toHaveLength(1);
      expect(screen.getAllByText("重新生成")).toHaveLength(1);
      expect(screen.queryByText("运行详情")).toBeNull();
    });

    // covers: BR-AG-UI-001, BR-SYS-STATE-008
    it("保存依赖有显式核对入口且终态后消失，不伪称自动保存", async () => {
      const session=agStore.getSnapshot().activeSessionId;
      agStore.pushMessage(session,{id:"save-user",role:"user",turnId:"save-turn",turnStatus:"draft",content:"创建新文件"});
      agStore.pushMessage(session,{id:"save-wait",role:"assistant",turnId:"save-turn",content:"新文件内容待审阅",awaitingResourceSave:{requestId:"save-request",path:"new.txt"}});
      agServiceMock.continueSavedResourceGroup.mockResolvedValue("初始内容尚未保存；后续操作未执行。");
      render(<MessageList/>);
      expect(screen.getByText(/原任务尚未完成，后续操作未执行/)).toBeTruthy();
      expect(screen.queryByText(/本回合未完成/)).toBeNull();
      expect(screen.queryByText("重新生成")).toBeNull();
      fireEvent.click(screen.getByText("核对已保存内容并继续"));
      await waitFor(()=>expect(agServiceMock.continueSavedResourceGroup).toHaveBeenCalledWith("save-request"));
      expect(await screen.findByText("初始内容尚未保存；后续操作未执行。")).toBeTruthy();
      act(()=>agStore.setTurnStatus(session,"save-turn","cancelled"));
      expect(screen.queryByText("核对已保存内容并继续")).toBeNull();
      expect(agServiceMock.startTurn).not.toHaveBeenCalled();
    });

    // covers: BR-AG-UI-001, BR-AG-OBS-001
    it("正常流结束但正文结构疑似残缺时显示风险，不自动重试或改写正文", () => {
      const sessionId=agStore.newSession();
      agStore.pushMessage(sessionId,{id:"cut-user",role:"user",content:"解释相关",turnId:"cut-turn",turnStatus:"completed",completionReason:"answer_incomplete"});
      agStore.pushMessage(sessionId,{id:"cut-answer",role:"assistant",turnId:"cut-turn",content:"| 层级 | 能说什"});
      render(<MessageList/>);
      expect(screen.getByText(/回答可能未完整/)).toBeTruthy();
      expect(screen.getByText(/能说什/)).toBeTruthy();
      expect(screen.queryByText("重新生成")).toBeNull();
      expect(startTurn).not.toHaveBeenCalled();
    });

    it("draft 重试保留身份和引用，并展示被阻断的真实原因", async () => {
      const sessionId = agStore.newSession();
      agStore.pushMessage(sessionId, {
        id: "u1",
        role: "user",
        content: "请参考  修改",
        turnId: "retry-source",
        turnStatus: "draft",
        parts: [
          { type: "text", text: "请参考 " },
          {
            type: "reference",
            refId: "r1",
            kind: "doc",
            label: "notes/a.md",
            payload: { kind: "doc", relPath: "notes/a.md" },
          },
          { type: "text", text: " 修改" },
        ],
      });

      render(<MessageList />);
      vi.mocked(startTurn).mockRejectedValueOnce(new Error("AG_RETRY_EFFECT_UNVERIFIED：请先核对已有结果"));
      fireEvent.click(screen.getByText("重新生成"));

      expect(vi.mocked(startTurn)).toHaveBeenCalledWith(
        "请参考  修改",
        expect.objectContaining({
          references: [{ kind: "doc", relPath: "notes/a.md" }],
          retryOf: { sessionId, turnId: "retry-source" },
        }),
      );
      expect((await screen.findByRole("status")).textContent).toContain("AG_RETRY_EFFECT_UNVERIFIED");
      expect((screen.getByText("重新生成") as HTMLButtonElement).disabled).toBe(false);
    });

    it("AG_RETRY_EFFECT_UNVERIFIED 后展示核对结果并绑定「继续未完成任务」与二次确认重跑", async () => {
      const sessionId = agStore.newSession();
      agStore.hydrateSessionTaskRuns(sessionId, [
        {
          taskRunId: "task-interrupted-1",
          throughSeq: 2,
          goal: "批量修改报告",
          status: "interrupted",
          currentRouteRevision: 1,
          observedSteps: [{ stepId: "s1", kind: "read", label: "读取报告", status: "completed", dependsOn: [], sourceEventId: "e1", sourceEventSeq: 1 }],
          candidateSteps: [{ stepId: "s2", kind: "edit", label: "改写第二章", status: "candidate", dependsOn: [], sourceEventId: "e2", sourceEventSeq: 2 }],
          waitingOn: [],
          sourceTurnIds: ["turn-interrupted"],
          createdAt: 1,
          updatedAt: 2,
        },
      ]);
      agStore.pushMessage(sessionId, {
        id: "u1",
        role: "user",
        content: "完善报告第二章",
        turnId: "turn-interrupted",
        turnStatus: "draft",
        relPath: "report.md",
        taskRunId: "task-interrupted-1",
        restartInterrupted: true,
      });

      agServiceMock.inspectTurnEffects.mockResolvedValue("tc-1：已生成待裁决 Diff pending_diff=d1");
      vi.mocked(startTurn).mockRejectedValueOnce(new Error("AG_RETRY_EFFECT_UNVERIFIED：请先核对已有结果"));

      render(<MessageList />);
      fireEvent.click(screen.getByText("重新生成"));

      expect((await screen.findByRole("status")).textContent).toContain("AG_RETRY_EFFECT_UNVERIFIED");
      expect(await screen.findByText(/pending_diff=d1/)).toBeTruthy();

      const continueBtn = screen.getByText("继续未完成任务");
      const confirmRetryBtn = screen.getByText("确认已核对，仍重新生成");

      fireEvent.click(continueBtn);
      await waitFor(() => {
        expect(vi.mocked(startTurn)).toHaveBeenCalledWith(
          "继续上次未完成的任务，从最后一个已完成块之后继续。",
          expect.objectContaining({
            autoContinue: true,
            internalContinuation: true,
            targetSessionId: sessionId,
            continuation: { taskRunId: "task-interrupted-1" },
            mentions: ["report.md"],
          }),
        );
      });

      vi.mocked(startTurn).mockRejectedValueOnce(new Error("AG_RETRY_EFFECT_UNVERIFIED：请先核对已有结果"));
      fireEvent.click(screen.getByText("重新生成"));
      const confirmAgain = await screen.findByText("确认已核对，仍重新生成");
      fireEvent.click(confirmAgain);
      await waitFor(() => {
        expect(vi.mocked(startTurn)).toHaveBeenCalledWith(
          "完善报告第二章",
          expect.objectContaining({
            retryOf: { sessionId, turnId: "turn-interrupted", effectVerified: true },
          }),
        );
      });
      expect(confirmRetryBtn).toBeTruthy();
    });
  });
});

// AG-MSG-RENDER-01 · BR-AG-UI-001：assistant 消息 GFM Markdown 渲染与安全。
describe("MessageMarkdown · GFM 渲染与安全", () => {
  it("渲染标题、加粗、代码块、表格", () => {
    const content = "# 标题\n\n**加粗**\n\n```js\nconst a = 1;\n```\n\n| 列 | 值 |\n|---|---|\n| x | 1 |";
    const { container } = render(<MessageMarkdown content={content} />);
    expect(container.querySelector("h1")?.textContent).toBe("标题");
    expect(container.querySelector("strong")?.textContent).toBe("加粗");
    expect(container.querySelector("pre code")).toBeTruthy();
    expect(container.querySelector("table")).toBeTruthy();
  });

  it("sanitize：script 与事件属性不落地", () => {
    const content = '<script>alert(1)</script>\n\n<img src="x" onerror="alert(2)">\n\n普通文本';
    const { container } = render(<MessageMarkdown content={content} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("普通文本");
  });

  it("链接阻止 WebView 内导航", () => {
    const { container } = render(<MessageMarkdown content="[链接](https://example.com)" />);
    const anchor = container.querySelector("a");
    expect(anchor?.getAttribute("href")).toBe("https://example.com");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    anchor?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("mermaid 围栏块在流式输出时显示占位，完成后渲染图表卡片并支持源码切换", () => {
    const streamingView = render(<MessageMarkdown content={"```mermaid\nflowchart LR\nA-->B\n```"} streaming />);
    expect(streamingView.container.textContent).toContain("正在生成流程图");
    streamingView.unmount();

    const { container } = render(<MessageMarkdown content={"```mermaid\nflowchart LR\nA-->B\n```"} />);
    expect(container.querySelector(".msg-mermaid-card")).toBeTruthy();
    expect(container.textContent).toContain("flowchart");
  });
});

describe("ToolCallCard · 回执与可操作性一致", () => {
  it("执行前拒绝明确显示未执行，且不提供没有处理逻辑的按钮", () => {
    const tool: ToolCallView = {
      id: "call-1", name: "workspace_glob", state: "failed", detail: "请求受阻，工具未执行",
      executionReceipt: {
        version: "tool-call-receipt-v1", workspaceId: "ws", sessionId: "s", turnId: "t",
        toolCallId: "call-1", toolName: "workspace_glob", capabilityId: "workspace_read",
        grantId: "grant", attempt: 1, executionStatus: "rejected", completionStatus: "blocked",
        effectStatus: "not_started", references: [],
        failure: { code: "AG_MODEL_CONTROL_CONFLICT", retriable: true, reauthRequired: false },
        evidenceIds: [], nextAction: "retry_explicitly",
      },
    };
    render(<ToolCallCard tool={tool} />);
    expect(screen.getByText("受阻，未执行")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(screen.queryByRole("button", { name: "跳过" })).toBeNull();
    cleanup();
    render(<ToolCallCard tool={{ id: "restored", name: "workspace_glob", state: "failed", detail: "请求受阻，工具未执行", readonly: true }} />);
    expect(screen.getByText("未完成")).toBeTruthy();
    expect(screen.getByText("请求受阻，工具未执行")).toBeTruthy();
  });

  it("等待确认卡不伪造授权按钮，实际裁决仍由 DecisionBar 提供", () => {
    render(<ToolCallCard tool={{ id: "call-2", name: "plan_workspace_operation", state: "awaiting_confirmation" }} />);
    expect(screen.getByText("待确认")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "授权" })).toBeNull();
    expect(screen.queryByRole("button", { name: "拒绝" })).toBeNull();
  });
});

// AG-MSG-RENDER-01 · TERM-AG-011：回合内消息片段时序交错渲染与降级。
describe("MessageFlow · 回合内时序交错", () => {
  function assistantMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
    return { id: "a1", role: "assistant", content: "", ...overrides };
  }

  it("按 segments 顺序交错渲染 text/tool/text/diff", () => {
    const msg = assistantMsg({
      content: "先看文档 然后修改",
      segments: [
        { kind: "text", text: "先看文档" },
        { kind: "tool", toolCallId: "tc1" },
        { kind: "text", text: "然后修改" },
        { kind: "diff", diffId: "d1" },
      ],
    });
    const toolCalls: ToolCallView[] = [
      { id: "tc1", name: "read_doc", state: "done", detail: "a.md", readonly: false, anchorMessageId: "a1" },
    ];
    deStore.reset();
    deStore.addDiff(diff({ diffId: "d1", sessionId: "s1", anchorMessageId: "a1", title: "修改" }));
    const { container } = render(<MessageFlow message={msg} toolCalls={toolCalls} diffs={deStore.getSnapshot().diffs} />);
    const flow = Array.from(container.querySelectorAll(".msg-body, .toolcard-name, .diffcard-title")).map((node) =>
      node.textContent?.trim() ?? "",
    );
    expect(flow).toEqual(["先看文档", "查阅文稿", "然后修改", "修改"]);
    const bodies = Array.from(container.querySelectorAll(".msg-body"));
    expect(bodies[0]?.classList.contains("msg-body-narration")).toBe(true);
    expect(bodies[1]?.classList.contains("msg-body-narration")).toBe(false);
  });

  it("无 segments 时降级：整段正文 + 沉底卡片", () => {
    const msg = assistantMsg({ content: "整段正文" });
    const toolCalls: ToolCallView[] = [
      { id: "tc1", name: "read_doc", state: "done", detail: "a.md", readonly: false, anchorMessageId: "a1" },
    ];
    const { container } = render(<MessageFlow message={msg} toolCalls={toolCalls} diffs={[]} />);
    expect(container.querySelector(".msg-body")?.textContent).toContain("整段正文");
    expect(container.querySelector(".toolcard")).toBeTruthy();
  });

  it("错误消息保持纯文本不渲染 Markdown", () => {
    const msg = assistantMsg({ content: "# 标题", error: true });
    const { container } = render(<MessageFlow message={msg} toolCalls={[]} diffs={[]} />);
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector(".msg-body")?.textContent).toBe("# 标题");
  });

  it("未被子段引用的卡沉底兜底，避免丢失", () => {
    const msg = assistantMsg({
      content: "正文",
      segments: [{ kind: "text", text: "正文" }],
    });
    const toolCalls: ToolCallView[] = [
      { id: "tc1", name: "read_doc", state: "done", readonly: false, anchorMessageId: "a1" },
    ];
    const { container } = render(<MessageFlow message={msg} toolCalls={toolCalls} diffs={[]} />);
    expect(container.querySelector(".toolcard")).toBeTruthy();
  });
});

describe("Agent 当前事实呈现", () => {
  it("等待编辑器时显示静态等待，不显示工作中动画", () => {
    const sessionId = agStore.getSnapshot().activeSessionId;
    agStore.setCurrentAction({
      sessionId,
      turnId: "t-wait",
      action: "previewing",
      label: "等待编辑器应用修改建议",
    });

    const { container } = render(<MessageList />);

    expect(screen.getByText("等待编辑器应用修改建议")).toBeTruthy();
    expect(container.querySelector(".turn-statusbar-waiting")).toBeTruthy();
    expect(container.querySelector(".turn-statusbar-spinner")).toBeNull();
    // OPT-04：状态条 label 是可被读屏播报的 live region（计时器不在其中，避免每秒播报）
    const live = screen.getByRole("status");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.getAttribute("aria-atomic")).toBe("true");
    expect(live.textContent).toBe("等待编辑器应用修改建议");
  });

  it("活动读取只在所属会话显示工作动画", () => {
    const origin = agStore.getSnapshot().activeSessionId;
    agStore.setCurrentAction({ sessionId: origin, turnId: "t-read", action: "reading", label: "notes/a.md" });
    const other = agStore.newSession();
    const { container } = render(<MessageList />);
    expect(container.querySelector(".turn-statusbar")).toBeNull();

    act(() => agStore.switchSession(origin));
    expect(screen.getByText("正在查阅 notes/a.md")).toBeTruthy();
    expect(container.querySelector(".turn-statusbar-spinner")).toBeTruthy();
    act(() => agStore.switchSession(other));
  });

  it("页脚展示本回合输入/输出 token 合计（紧凑缩写）", () => {
    const sessionId = agStore.getSnapshot().activeSessionId;
    agStore.pushMessage(sessionId, {
      id: "usage-user",
      role: "user",
      content: "生成本地地图",
      turnId: "t-usage",
      turnStatus: "completed",
    });
    agStore.pushMessage(sessionId, {
      id: "usage-answer",
      role: "assistant",
      content: "已完成",
      turnId: "t-usage",
      turnStatus: "completed",
      startedAt: Date.now() - 12_000,
      completedAt: Date.now(),
      usage: { inputTokens: 12_480, outputTokens: 1_032 },
    });

    render(<MessageList />);

    const usage = screen.getByText("↑12.5k ↓1k");
    expect(usage).toBeTruthy();
    expect(usage.getAttribute("title")).toContain("↑12,480");
    expect(usage.getAttribute("title")).toContain("↓1,032");
    // Wave 3 F4：覆盖核对胶囊（ProjectReportCard）已前后端彻底退场，终态消息不再渲染该胶囊。
    expect(screen.queryByRole("button", { name: /覆盖核对/ })).toBeNull();
    expect(screen.queryByLabelText("项目报告")).toBeNull();
  });

  // covers: BR-AG-UI-001
  it("按 turnId 回填 done 事件的 token 用量后，末条消息页脚稳定展示 ↑xxxk ↓xxk", () => {
    const sessionId = agStore.getSnapshot().activeSessionId;
    agStore.pushMessage(sessionId, {
      id: "usage-turn-user",
      role: "user",
      content: "制作汇报",
      turnId: "t-usage-turn",
      turnStatus: "completed",
    });
    agStore.pushMessage(sessionId, {
      id: "usage-turn-answer",
      role: "assistant",
      content: "汇报已就绪",
      turnId: "t-usage-turn",
      turnStatus: "completed",
      startedAt: Date.now() - 45_000,
      completedAt: Date.now(),
    });
    agStore.setTurnUsage(sessionId, "t-usage-turn", { inputTokens: 486_200, outputTokens: 28_400 });

    render(<MessageList />);

    const usage = screen.getByText("↑486.2k ↓28.4k");
    expect(usage).toBeTruthy();
    expect(usage.getAttribute("title")).toContain("↑486,200");
    expect(usage.getAttribute("title")).toContain("↓28,400");
  });
});

describe("TaskRun 编排坞（B 原型）", () => {
  beforeEach(() => {
    deStore.reset();
  });

  function step(stepId: string, status: TaskStepView["status"], label = stepId): TaskStepView {
    return {
      stepId,
      kind: "step",
      label,
      status,
      dependsOn: [],
      sourceEventId: `e-${stepId}`,
      sourceEventSeq: 1,
    };
  }

  function taskRun(overrides: Partial<TaskRunView> = {}): TaskRunView {
    return {
      taskRunId: "run-1",
      sourceTurnIds: ["turn-1"],
      throughSeq: 4,
      goal: "重构第三章技术方案",
      status: "active",
      observedSteps: [
        step("s1", "completed", "读取 03_architecture.md"),
        step("s2", "active", "生成第 3.1 节 Diff"),
      ],
      waitingOn: [],
      currentRouteRevision: 1,
      candidateSteps: [step("s3", "candidate", "生成第 3.2 节 Diff")],
      createdAt: 1,
      updatedAt: 2,
      ...overrides,
    };
  }

  function seed(run: TaskRunView | null, messages: ChatMessage[] = []): string {
    const session: AgSession = {
      id: "s-dock",
      title: "任务会话",
      mode: "edit",
      messages,
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: true,
      ...(run ? { taskRuns: [run] } : {}),
    };
    act(() => agStore.hydrateSessions([session], session.id));
    return session.id;
  }

  it("折叠显示状态、目标与进度，展开后区分已发生与待执行", () => {
    seed(taskRun(), [{ id: "m1", role: "user", content: "重构第三章", turnId: "turn-1" }]);
    act(() => agStore.setActiveTurn("s-dock", "turn-2"));
    const { container } = render(<TaskRunDock />);

    const badge = container.querySelector(".taskdock-badge");
    expect(badge?.textContent).toBe("执行中");
    expect(badge?.className).toContain("is-run");
    expect(screen.getByText("重构第三章技术方案")).toBeTruthy();
    expect(screen.getByTitle("展开任务编排").getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("33");

    fireEvent.click(screen.getByTitle("展开任务编排"));
    expect(screen.getByText("已发生 · 2")).toBeTruthy();
    expect(screen.getByText("待执行 · 1")).toBeTruthy();
    expect(screen.getByText("生成第 3.1 节 Diff")).toBeTruthy();
    expect(screen.getByText("生成第 3.2 节 Diff")).toBeTruthy();
    expect(container.querySelector(".taskdock-step-active .taskdock-step-icon")?.textContent).toBe("●");
    expect(container.querySelector(".taskdock-step-completed .taskdock-step-icon")?.textContent).toBe("✓");
  });

  it("当前动作行以 live region 播报动作变化（OPT-04）", () => {
    seed(taskRun(), [{ id: "m1", role: "user", content: "重构", turnId: "turn-1" }]);
    act(() => agStore.setActiveTurn("s-dock", "turn-2"));
    act(() => agStore.setCurrentAction({ sessionId: "s-dock", turnId: "turn-2", action: "reading", label: "notes/a.md" }));
    const { container } = render(<TaskRunDock />);
    const live = container.querySelector("[role='status']");
    expect(live?.getAttribute("aria-live")).toBe("polite");
    expect(live?.getAttribute("aria-atomic")).toBe("true");
    expect(live?.textContent).toContain("正在查阅 notes/a.md");
    act(() => agStore.clearTurnAction("s-dock", "turn-2"));
    act(() => agStore.clearActiveTurn("turn-2"));
  });

  it("自动继续轮次来自 TaskRun 的回合身份，不伪造轮次", () => {
    seed(taskRun({ sourceTurnIds: ["turn-1", "turn-2"] }), [
      { id: "m1", role: "user", content: "继续", turnId: "turn-2" },
    ]);
    act(() => agStore.setActiveTurn("s-dock", "turn-2"));
    render(<TaskRunDock />);
    expect(screen.getByText("自动继续中 · 第 2 轮")).toBeTruthy();
  });

  it("优先展示仍需关注的任务，不让更新的终态任务遮住旧活动任务", () => {
    const completed = taskRun({ taskRunId: "run-done", status: "completed", updatedAt: 9 });
    const active = taskRun({ taskRunId: "run-active", updatedAt: 5 });
    const session: AgSession = {
      id: "s-dock",
      title: "任务会话",
      mode: "edit",
      messages: [{ id: "m1", role: "user", content: "重构", turnId: "turn-1" }],
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: true,
      taskRuns: [completed, active],
    };
    act(() => agStore.hydrateSessions([session], session.id));
    render(<TaskRunDock />);
    expect(screen.getByText("执行中")).toBeTruthy();
    expect(screen.queryByText("已结束 · 已完成")).toBeNull();
  });

  it("终态任务只在最近消息仍属于它时展示，避免新对话挂着旧任务", () => {
    seed(taskRun({ status: "completed" }), [
      { id: "m1", role: "user", content: "旧任务", turnId: "turn-1" },
    ]);
    const first = render(<TaskRunDock />);
    expect(screen.getByText("已结束 · 已完成")).toBeTruthy();
    expect(first.container.querySelector(".taskdock-badge")?.className).toContain("is-done");
    first.unmount();

    seed(taskRun({ status: "completed" }), [
      { id: "m2", role: "user", content: "新任务", turnId: "turn-9" },
    ]);
    const second = render(<TaskRunDock />);
    expect(second.container.querySelector(".taskdock")).toBeNull();
    second.unmount();

    // 历史 failed 任务同样属于终态，新回合开始或完成后不再继续霸占顶部任务栏
    const completedNew = taskRun({ taskRunId: "run-new-done", status: "completed", sourceTurnIds: ["turn-9"], updatedAt: 12 });
    const oldFailed = taskRun({ taskRunId: "run-old-fail", status: "failed", sourceTurnIds: ["turn-1"], updatedAt: 5 });
    const session: AgSession = {
      id: "s-dock",
      title: "任务会话",
      mode: "edit",
      messages: [{ id: "m2", role: "user", content: "新任务", turnId: "turn-9" }],
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: true,
      taskRuns: [completedNew, oldFailed],
    };
    act(() => agStore.hydrateSessions([session], session.id));
    render(<TaskRunDock />);
    expect(screen.getByText("已结束 · 已完成")).toBeTruthy();
    expect(screen.queryByText("执行失败")).toBeNull();
  });

  it("等待裁决优先于运行态；无裁决时展开显示 waitingOn", () => {
    seed(taskRun({ status: "waiting", waitingOn: ["等待用户确认移动范围"] }), [
      { id: "m1", role: "user", content: "归档", turnId: "turn-1" },
    ]);
    const { container } = render(<TaskRunDock />);
    expect(container.querySelector(".taskdock-badge")?.textContent).toBe("等待你的输入");
    fireEvent.click(screen.getByTitle("展开任务编排"));
    expect(screen.getByText("等待：等待用户确认移动范围")).toBeTruthy();

    act(() => agStore.setPendingDecision({ requestId: "r1", turnId: "turn-1", kind: "permission" }));
    expect(container.querySelector(".taskdock-badge")?.textContent).toBe("等待裁决");
    expect(container.querySelector(".taskdock-badge")?.className).toContain("is-need");
  });

  it("待裁决 chip 只统计当前 TaskRun 的 pending 修改卡，并可跳到卡片", () => {
    seed(taskRun(), [{ id: "m1", role: "user", content: "重构", turnId: "turn-1" }]);
    act(() => {
      deStore.addDiff(diff({ diffId: "d1", sessionId: "s-dock", taskRunId: "run-1", state: "pending" }));
      deStore.addDiff(diff({ diffId: "d2", sessionId: "s-dock", taskRunId: "run-1", state: "pending" }));
      deStore.addDiff(diff({ diffId: "d3", sessionId: "s-dock", taskRunId: "run-1", state: "accepted" }));
      deStore.addDiff(diff({ diffId: "d4", sessionId: "s-dock", taskRunId: "other-run", state: "pending" }));
    });
    const { container } = render(
      <div className="chatpanel">
        <TaskRunDock />
        <div className="chatpanel-scroll"><div className="diffcard diffcard-pending" /></div>
      </div>,
    );
    expect(screen.getByText("待裁决 2")).toBeTruthy();

    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { value: scrollIntoView, configurable: true });
    try {
      fireEvent.click(screen.getByText("待裁决 2"));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as unknown as Record<string, unknown>).scrollIntoView;
    }
    expect(container.querySelector(".taskdock-chip")).toBeTruthy();
  });

  it("出现新提案时补刷 TaskRun 投影，不只等回合终态", async () => {
    seed(taskRun(), [{ id: "m1", role: "user", content: "重构", turnId: "turn-1" }]);
    render(<TaskRunDock />);
    await waitFor(() => expect(agServiceMock.refreshSessionTaskRuns).toHaveBeenCalledWith("s-dock"));
    act(() => {
      deStore.addDiff(diff({ diffId: "d5", sessionId: "s-dock", taskRunId: "run-1", state: "pending" }));
    });
    await waitFor(() => expect(agServiceMock.refreshSessionTaskRuns).toHaveBeenCalledTimes(2));
  });

  it("有任务坞时不再重复渲染底部当前动作条；无任务时保留", () => {
    seed(taskRun(), [{ id: "m1", role: "user", content: "重构", turnId: "turn-1" }]);
    act(() => agStore.setCurrentAction({ sessionId: "s-dock", turnId: "turn-1", action: "reading", label: "notes/a.md" }));
    const withRun = render(<MessageList />);
    expect(withRun.container.querySelector(".turn-statusbar")).toBeNull();
    withRun.unmount();

    seed(null, [{ id: "m2", role: "user", content: "简单问答", turnId: "turn-5" }]);
    act(() => agStore.setCurrentAction({ sessionId: "s-dock", turnId: "turn-5", action: "reading", label: "notes/b.md" }));
    const withoutRun = render(<MessageList />);
    expect(withoutRun.container.querySelector(".turn-statusbar")).not.toBeNull();
    expect(screen.getByText("正在查阅 notes/b.md")).toBeTruthy();
  });
});

describe("Plan B UI 降噪与状态同步", () => {
  afterEach(() => {
    cleanup();
    agStore.reset();
    deStore.reset();
  });

  it("Composer 在当前会话存在 pendingDecision 时同步 placeholder 并禁用发送", () => {
    const sessionId = agStore.newSession();
    const { container } = render(<Composer />);
    const textbox = container.querySelector(".composer-prosemirror") as HTMLElement | null;
    expect(textbox?.getAttribute("data-placeholder")).toContain("描述你想要的修改");

    act(() => {
      agStore.setPendingDecision({
        sessionId,
        turnId: "turn-decision",
        requestId: "req-1",
        kind: "tool_authorization",
        payload: { prompt: "请确认" },
      });
    });

    expect(textbox?.getAttribute("data-placeholder")).toContain("存在待决策项");
    const sendBtn = container.querySelector(".composer-send") as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);
  });

  it("ToolCallCard 支持不定长进度条与可展开执行回执", () => {
    const { container, rerender } = render(
      <ToolCallCard
        tool={{
          id: "tc-exec",
          turnId: "t1",
          name: "read_doc",
          state: "executing",
        }}
      />,
    );
    expect(container.querySelector(".toolcard-bar-indeterminate")).not.toBeNull();

    rerender(
      <ToolCallCard
        tool={{
          id: "tc-done",
          turnId: "t1",
          name: "read_doc",
          state: "done",
          executionReceipt: {
            version: "tool-call-receipt-v1",
            workspaceId: "ws",
            sessionId: "s1",
            turnId: "t1",
            toolCallId: "tc-done",
            toolName: "read_doc",
            capabilityId: "cap.doc.read",
            grantId: "g1",
            attempt: 1,
            executionStatus: "succeeded",
            completionStatus: "completed",
            effectStatus: "not_applicable",
            references: [],
            failure: null,
            evidenceIds: [],
            nextAction: "none",
          },
        }}
      />,
    );
    expect(screen.queryByRole("region", { name: "工具执行回执" })).toBeNull();
    fireEvent.click(screen.getByText("回执"));
    const receipt = screen.getByRole("region", { name: "工具执行回执" });
    expect(receipt.textContent).toContain("cap.doc.read");
    expect(receipt.textContent).toContain("succeeded");
  });

  it("MessageFlow 折叠连续 2 项及以上工具调用，点击后展开", () => {
    const tools: ToolCallView[] = [
      { id: "t1", turnId: "turn-1", name: "read_doc", state: "done" },
      { id: "t2", turnId: "turn-1", name: "search_ws", state: "done" },
    ];
    const message: ChatMessage = {
      id: "m-ai",
      role: "assistant",
      content: "完成检索",
      turnId: "turn-1",
      segments: [
        { kind: "tool", toolCallId: "t1" },
        { kind: "tool", toolCallId: "t2" },
        { kind: "text", text: "完成检索" },
      ],
    };
    render(<MessageFlow message={message} toolCalls={tools} diffs={[]} />);
    expect(screen.queryByText("search_ws")).toBeNull();
    // 折叠行只用整行点击表达可展开，不再显示「展开 / 收起」提示。
    expect(screen.queryByText("展开")).toBeNull();
    expect(screen.queryByText("收起")).toBeNull();
    // 折叠行不再展示步数与失败量（数量/失败量从工具组摘要中移除）
    expect(screen.queryByText(/^\d+ 步(（含 .* 项未完成）)?$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /已查阅文稿/ }));
    expect(screen.getByRole("button", { name: /已查阅文稿/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("查阅文稿")).toBeTruthy();
    expect(screen.getByText("处理文稿步骤")).toBeTruthy();
  });

  it("工具组展开态按组首工具记忆，重挂载后保持展开（OPT-05）", () => {
    const message: ChatMessage = {
      id: "m-mem",
      role: "assistant",
      content: "",
      turnId: "turn-1",
      segments: [
        { kind: "tool", toolCallId: "mem-1" },
        { kind: "tool", toolCallId: "mem-2" },
      ],
    };
    const tools: ToolCallView[] = [
      { id: "mem-1", name: "read_doc", state: "done" },
      { id: "mem-2", name: "search_ws", state: "done" },
    ];
    const first = render(<MessageFlow message={message} toolCalls={tools} diffs={[]} />);
    const button = screen.getByRole("button", { name: /已查阅文稿/ });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    first.unmount();

    render(<MessageFlow message={message} toolCalls={tools} diffs={[]} />);
    expect(screen.getByRole("button", { name: /已查阅文稿/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("MessageList 对 internalContinuation 渲染分隔线，不渲染运行详情", () => {
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, {
      id: "m-user",
      role: "user",
      content: "改写段落",
      turnId: "turn-1",
      turnStatus: "draft",
      turnFailure: {
        code: "E_TIMEOUT",
        message: "请求超时",
        retriable: true,
        diagnostic: { version: 1, observedAt: "frontend_invoke", category: "unknown", rootCauseStatus: "unknown" },
      },
    });
    agStore.pushMessage(sessionId, {
      id: "m-cont",
      role: "assistant",
      content: "继续执行后续修改。",
      turnId: "turn-2",
      internalContinuation: true,
    });

    render(<MessageList />);
    expect(screen.getByRole("separator", { name: "自动继续" })).toBeTruthy();
    expect(screen.getByText("重新生成")).toBeTruthy();
    expect(screen.queryByText(/诊断阶段：frontend_invoke/)).toBeNull();
    expect(screen.queryByText("运行详情")).toBeNull();
    expect(screen.queryByText("核对执行效果")).toBeNull();
  });

  it("P0/P1/P2 信息流降噪：友好错误折叠、补充纠偏徽标与流式块级 Markdown", () => {
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, {
      id: "m-steer",
      role: "user",
      content: "[补充纠偏] 请保持克制语气",
    });
    agStore.pushMessage(sessionId, {
      id: "m-err",
      role: "assistant",
      content: "[AG_GW_HTTP_500] 模型服务暂时不可用（诊断阶段：provider_stream；分类：upstream；根因未确认）",
      error: true,
    });
    agStore.pushMessage(sessionId, {
      id: "m-stream",
      role: "assistant",
      content: "# 第一章\n\n第一段已完成。\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```",
      streaming: true,
    });

    render(<MessageList />);
    // 补充纠偏剥离方括号前缀并展示轻量徽标
    expect(screen.getByText("补充要求")).toBeTruthy();
    expect(screen.getByText("请保持克制语气")).toBeTruthy();
    expect(screen.queryByText(/\[补充纠偏\]/)).toBeNull();
    // 错误气泡默认隐藏错误码与诊断阶段，点击「查看详情」才展开
    expect(screen.getByText("模型服务暂时不可用")).toBeTruthy();
    expect(screen.queryByText(/AG_GW_HTTP_500/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
    expect(screen.getByText(/错误码：AG_GW_HTTP_500/)).toBeTruthy();
    // 流式块级 Markdown 正确渲染标题、段落与含空行的围栏代码块
    expect(screen.getByText("第一章")).toBeTruthy();
    expect(screen.getByText("第一段已完成。")).toBeTruthy();
    expect(screen.getByText(/const b = 2;/)).toBeTruthy();
  });

  it("失败重试接管后收口旧 draft 提示、收敛僵尸 executing 工具卡并隐藏重复气泡", () => {
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, {
      id: "u-old",
      role: "user",
      content: "完全去掉",
      turnId: "turn-old",
      turnStatus: "draft",
      restartInterrupted: true,
    });
    agStore.pushMessage(sessionId, {
      id: "a-old",
      role: "assistant",
      content: "旧半成品回复",
      turnId: "turn-old",
      turnStatus: "draft",
      toolCalls: [{ id: "tc-zombie", name: "read_doc", state: "executing", turnId: "turn-old", anchorMessageId: "a-old" }],
    });

    const { rerender } = render(<MessageList />);
    expect(screen.getByText(/本回合未完成/)).toBeTruthy();
    expect(screen.getByText("进行中")).toBeTruthy();

    act(() => {
      agStore.markTurnRetried(sessionId, "turn-old", "turn-new");
      agStore.pushMessage(sessionId, {
        id: "u-new",
        role: "user",
        content: "完全去掉",
        turnId: "turn-new",
        turnStatus: "draft",
      });
      agStore.setActiveTurn(sessionId, "turn-new");
    });
    rerender(<MessageList />);

    // 旧提示栏、旧半成品与僵尸转圈全部收口，只保留当前重试的唯一用户气泡
    expect(screen.queryByText(/本回合未完成/)).toBeNull();
    expect(screen.queryByText("旧半成品回复")).toBeNull();
    expect(screen.queryByText("进行中")).toBeNull();
    expect(screen.getAllByText("完全去掉")).toHaveLength(1);
    // 审计事实：原 draft 状态保持不变，僵尸工具状态已收敛为 failed
    const session = agStore.getSnapshot().sessions.find((s) => s.id === sessionId)!;
    expect(session.messages.find((m) => m.id === "u-old")?.turnStatus).toBe("draft");
    expect(session.messages.find((m) => m.id === "a-old")?.toolCalls?.[0].state).toBe("failed");
  });
});

describe("M3 前端 AG 优化：渲染、状态隔离、澄清卡与待发队列", () => {
  beforeEach(() => {
    agStore.reset();
    deStore.reset();
    wsStore.reset();
    agServiceMock.resolveDecisionAndContinue.mockReset();
    agServiceMock.steerActiveTurn.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("W1-B：KaTeX 流式即时渲染（闭合即渲染、半截保字面量、分块树稳定）、10~20 不误伤删除线、代码块高亮与一键复制", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const source = [
      "范围 10~20 天，行内公式 $E = mc^2$。",
      "",
      "$$a^2 + b^2 = c^2$$",
      "",
      "```ts",
      "const count = 42;",
      "```",
    ].join("\n");

    const { container, rerender } = render(<MessageMarkdown content={source} streaming />);
    // OPT-01：闭合公式在流式期即时渲染，结束时不再整树切换；半截公式保持字面量，不闪红
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).not.toContain("$E = mc^2$");
    const partial = render(<MessageMarkdown content={"推导中 $E = mc^"} streaming />);
    expect(partial.container.querySelector(".katex")).toBeNull();
    expect(partial.container.textContent).toContain("$E = mc^");
    partial.unmount();
    // singleTilde: false，10~20 不变成 <del>
    expect(container.querySelector("del")).toBeNull();
    // 分块树在流式与落定之间保持一致，不发生整树重建
    const streamingBlockCount = container.querySelector(".msg-md")!.children.length;

    // 落定后行内与块级 KaTeX 仍在原分块位置
    rerender(<MessageMarkdown content={source} streaming={false} />);
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".msg-md")!.children.length).toBe(streamingBlockCount);
    expect(container.querySelector(".tok-kw")?.textContent).toBe("const");

    // 一键复制代码
    const copyBtn = screen.getByRole("button", { name: "复制代码" });
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("const count = 42;"));
    expect(copyBtn.textContent).toBe("已复制");
  });

  it("W1-C：超长末块按 120ms 节流重解析，流式结束后仍完整落定", async () => {
    const longBody = "长".repeat(2400);
    const { container, rerender } = render(<MessageMarkdown content={longBody} streaming />);
    rerender(<MessageMarkdown content={`${longBody}尾部标记`} streaming />);
    await waitFor(() => expect(container.textContent).toContain("尾部标记"));
    rerender(<MessageMarkdown content={`${longBody}尾部标记`} streaming={false} />);
    expect(container.textContent).toContain("尾部标记");
  });

  it("W3-B：敏感凭证在 Markdown 与错误详情中默认打码，支持单条显隐切换", () => {
    const fakeKey = "sk-test1234567890abcdef1234";
    const { container } = render(<MessageMarkdown content={`配置密钥 ${fakeKey} 已加载`} />);
    expect(container.textContent).not.toContain(fakeKey);
    expect(container.textContent).toContain("••••");

    fireEvent.click(screen.getByRole("button", { name: "显示敏感凭证" }));
    expect(container.textContent).toContain(fakeKey);

    fireEvent.click(screen.getByRole("button", { name: "隐藏敏感凭证" }));
    expect(container.textContent).not.toContain(fakeKey);
  });

  it("W2-A：DecisionBar 消费 questionPayload 渲染结构化单选/推荐预选与自由输入", async () => {
    const sessionId = agStore.newSession();
    agServiceMock.resolveDecisionAndContinue.mockResolvedValue({ status: "waiting", taskRunId: "tr-1" });
    agStore.setPendingDecision({
      sessionId,
      turnId: "turn-q1",
      requestId: "req-q1",
      kind: "plan_choice",
      payload: {
        summary: "请选择改写风格",
        questionPayload: {
          question: "请选择改写风格",
          context: "当前文稿偏技术报告",
          allowFreeform: true,
          options: [
            { label: "正式公文", displayLabel: "正式公文", description: "严谨克制", recommended: false },
            { label: "精简提纲", displayLabel: "精简提纲（推荐）", description: "突出结论", recommended: true },
          ],
        },
      },
    });

    render(<DecisionBar />);
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[1].getAttribute("aria-checked")).toBe("true");

    fireEvent.change(screen.getByLabelText("补充其他要求"), { target: { value: "控制在 500 字内" } });
    fireEvent.click(screen.getByRole("button", { name: "确认选择并继续" }));

    await waitFor(() => {
      expect(agServiceMock.resolveDecisionAndContinue).toHaveBeenCalledWith("req-q1", "confirm", {
        selectedLabel: "精简提纲",
        freeformText: "控制在 500 字内",
      });
    });
  });

  it("W2-C：QueueDock 展开全部队列行，支持任意行补充；停止后行按钮切换为发送", async () => {
    const sessionId = agStore.newSession();
    agStore.setActiveTurn(sessionId, "turn-run");
    const firstRef: ReferencePayload = { kind: "doc", relPath: "notes/a.md" };
    const first = agStore.enqueuePrompt(sessionId, {
      prompt: "下一步润色第二章",
      references: [firstRef],
      displayParts: [{ type: "text", text: "下一步润色第二章" }],
    });
    agStore.enqueuePrompt(sessionId, {
      prompt: "最后统一术语",
      references: [],
      displayParts: [{ type: "text", text: "最后统一术语" }],
    });
    expect(first).toBeTruthy();

    render(<QueueDock />);
    expect(screen.getByText(/待发队列 · 2 条/)).toBeTruthy();
    expect(screen.getByText("下一步润色第二章")).toBeTruthy();
    expect(screen.getByText("最后统一术语")).toBeTruthy();

    agServiceMock.steerActiveTurn.mockResolvedValue(true);
    const editButton = screen.getAllByRole("button", { name: "编辑" })[0];
    expect(editButton.querySelector("svg")).toBeTruthy();
    expect(editButton.textContent?.trim()).toBe("");
    const supplementButtons = screen.getAllByRole("button", { name: "补充" });
    expect(supplementButtons[0].querySelector("svg")).toBeTruthy();
    expect(supplementButtons[0].textContent?.trim()).toBe("");
    // 任意行都能立即补充，不要求在队首。
    fireEvent.click(supplementButtons[1]);
    await waitFor(() => expect(agServiceMock.steerActiveTurn).toHaveBeenCalledWith("最后统一术语", [], sessionId));
    expect(agStore.getSnapshot().sessions.find((s) => s.id === sessionId)?.queuedPrompts).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "补充" }));
    await waitFor(() => expect(agServiceMock.steerActiveTurn).toHaveBeenCalledWith("下一步润色第二章", [firstRef], sessionId));
    expect(agStore.getSnapshot().sessions.find((s) => s.id === sessionId)?.queuedPrompts).toHaveLength(0);

    // 停止/空闲态：队列行改为正常发送，不再走补充。
    agStore.clearActiveTurn();
    agStore.enqueuePrompt(sessionId, {
      prompt: "空闲后再发",
      references: [],
      displayParts: [{ type: "text", text: "空闲后再发" }],
    });
    const idleSendButton = await screen.findByRole("button", { name: "发送" });
    expect(idleSendButton.querySelector("svg")).toBeTruthy();
    expect(idleSendButton.textContent?.trim()).toBe("");
    fireEvent.click(idleSendButton);
    await waitFor(() => expect(agServiceMock.startTurn).toHaveBeenCalledWith("空闲后再发", expect.objectContaining({
      targetSessionId: sessionId,
      references: [],
      displayParts: [{ type: "text", text: "空闲后再发" }],
    })));
    expect(agStore.getSnapshot().sessions.find((s) => s.id === sessionId)?.queuedPrompts).toHaveLength(0);
  });

  it("W3-A & W3-C：高价值工具卡支持展开摘要，超长历史会话默认分页加载", () => {
    const sessionId = agStore.newSession();
    for (let i = 0; i < 85; i += 1) {
      agStore.pushMessage(sessionId, {
        id: `m-${i}`,
        role: i % 2 === 0 ? "user" : "assistant",
        content: `历史消息第 ${i} 条`,
      });
    }

    render(<MessageList />);
    const loadOlderBtn = screen.getByRole("button", { name: "加载更早的 25 条消息" });
    expect(loadOlderBtn).toBeTruthy();
    expect(screen.queryByText("历史消息第 0 条")).toBeNull();

    fireEvent.click(loadOlderBtn);
    expect(screen.getByText("历史消息第 0 条")).toBeTruthy();

    cleanup();
    render(
      <ToolCallCard
        tool={{
          id: "tc-web",
          name: "web_search",
          state: "done",
          detail: "命中 3 条权威来源：example.com/report、docs.example.org/spec、blog.example.net/summary",
        }}
      />,
    );
    const toggle = screen.getByRole("button", { name: "摘要" });
    fireEvent.click(toggle);
    expect(screen.getByRole("region", { name: "工具结果摘要" }).textContent).toContain("example.com/report");
  });

  it("W3-1：present_deliverables 渲染专属交付物卡片并支持点击打开已核验文件", () => {
    const raw = JSON.stringify({
      source: "present_deliverables",
      title: "季度复盘交付物",
      summary: "已完成主报告与附件核验。",
      total_declared: 2,
      verified_count: 1,
      missing_count: 1,
      all_verified: false,
      missing_paths: ["appendix/budget.xlsx"],
      deliverables: [
        {
          rel_path: "reports/q4.docx",
          kind: "document",
          description: "Q4 总结主报告",
          declared_status: "ready",
          exists: true,
          source: "disk",
          size_bytes: 2048,
        },
        {
          rel_path: "appendix/budget.xlsx",
          kind: "spreadsheet",
          description: "预算明细表",
          declared_status: "ready",
          exists: false,
          source: "missing",
          size_bytes: null,
        },
      ],
    });
    const manifest = parseDeliverablesResult(raw);
    expect(manifest).not.toBeNull();
    expect(manifest!.verifiedCount).toBe(1);
    expect(manifest!.missingCount).toBe(1);

    const opened: string[] = [];
    render(<DeliverablesCard manifest={manifest!} onOpenFile={(p) => opened.push(p)} />);
    expect(screen.getByText("季度复盘交付物")).toBeTruthy();
    expect(screen.getByText("缺失 1/2")).toBeTruthy();
    expect(screen.getByText("2.0 KB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "reports/q4.docx" }));
    expect(opened).toEqual(["reports/q4.docx"]);

    cleanup();
    render(
      <ToolCallCard
        tool={{
          id: "tc-deliv",
          name: "present_deliverables",
          state: "done",
          detail: "缺失 1/2 项交付物",
          deliverables: manifest!,
        }}
      />,
    );
    expect(screen.getByLabelText("交付清单：季度复盘交付物")).toBeTruthy();
  });

  it("W6：InlineAssistPopover 支持快捷芯片、流式预览、显式取消与失败提示", () => {
    assistStore.resetForTest();
    const onGenerate = vi.fn();
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const reqId = assistStore.openInline(
      { x: 100, y: 120, width: 320 },
      "这是一段需要润色的草稿正文。",
      {
        docPath: "notes/a.md",
        loadSeq: 1,
        blockId: "b-1",
        start: 0,
        end: 13,
        text: "这是一段需要润色的草稿正文。",
        prefix: "",
        before: "",
        after: "",
        mode: "selection",
      },
    );
    expect(reqId).toBeTruthy();

    render(<InlineAssistPopover onGenerate={onGenerate} onApply={onApply} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "润色" }));
    expect(onGenerate).toHaveBeenCalledWith(expect.stringContaining("润色"));

    const activeReq = assistStore.startRequest("inline")!;
    act(() => {
      assistStore.appendInlinePreviewChunk(activeReq, "第一段流式");
      assistStore.appendInlinePreviewChunk(activeReq, "增量结果");
    });
    expect(screen.getByText("第一段流式增量结果")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    act(() => {
      assistStore.setInlineFailure(activeReq, "gateway_error");
    });
    expect(screen.getByRole("alert").textContent).toContain("服务暂不可达");
    // 中途失败必须清空残缺流式预览，防止用户误点「替换选中」应用半截文本
    expect(screen.queryByText("第一段流式增量结果")).toBeNull();
    expect(screen.queryByRole("button", { name: /替换选中/ })).toBeNull();
  });

  it("ByokSetupCard 极简输入 + 真实连通性探活：探活失败绝不打绿勾并回滚密钥，探活成功才打绿勾", async () => {
    const parsed = parseInteractiveCardResult(
      JSON.stringify({
        ok: true,
        outcomeKind: "interactive_card",
        payload: {
          interactiveCard: {
            kind: "byok_setup",
            defaultProvider: "deepseek",
            defaultModel: "deepseek-chat",
            userPastedKeyInChat: true,
            note: "出于安全保护，已忽略聊天记录中的密钥。",
          },
        },
      }),
    );
    expect(parsed).toBeTruthy();

    const uploaded: Array<{ provider: string; key: string }> = [];
    const deleted: string[] = [];
    const onUpload = vi.fn(async (provider: string, key: string) => {
      uploaded.push({ provider, key });
    });
    const onDelete = vi.fn(async (provider: string) => {
      deleted.push(provider);
    });
    const onTestFail = vi.fn(async () => ({
      reachable: false,
      provider: "deepseek",
      model: "deepseek-chat",
      latencyMs: 120,
      errorCode: "INVALID_API_KEY",
      message: "密钥无效或与当前服务商不匹配",
    }));

    const { unmount } = render(
      <ByokSetupCard card={parsed!} onUpload={onUpload} onTest={onTestFail} onDelete={onDelete} />,
    );
    const input = screen.getByLabelText("API Key") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "sk-invalid-test-key" } });
    fireEvent.click(screen.getByRole("button", { name: "确认并测试连通" }));

    await vi.waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("密钥无效");
    });
    // 绝不打绿勾，且已清空输入框并回滚无效密钥
    expect(screen.queryByText(/模型已连通就绪/)).toBeNull();
    expect(input.value).toBe("");
    expect(deleted).toEqual(["deepseek"]);
    unmount();

    // 探活通过路径：打绿勾并显示延迟
    const onTestOk = vi.fn(async () => ({
      reachable: true,
      provider: "deepseek",
      model: "deepseek-chat",
      latencyMs: 215,
      errorCode: null,
      message: "连通性验证通过",
    }));
    render(<ByokSetupCard card={parsed!} onUpload={onUpload} onTest={onTestOk} onDelete={onDelete} />);
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "sk-valid-test-key" } });
    fireEvent.click(screen.getByRole("button", { name: "确认并测试连通" }));

    await vi.waitFor(() => {
      expect(screen.getByText(/模型已连通就绪/)).toBeTruthy();
      expect(screen.getByRole("status").textContent).toContain("215ms");
    });
    expect(uploaded[1]).toEqual({ provider: "deepseek", key: "sk-valid-test-key" });
  });

  it("MessageFlow 多工具折叠组不隐藏 InteractiveCard：discover_actions + invoke_action(byok_setup) 默认折叠时极简配置卡直接可见", () => {
    const msg: ChatMessage = {
      id: "m-byok-group",
      role: "assistant",
      text: "请在下方安全卡片中粘贴 API Key。",
      segments: [
        { kind: "tool_call", toolId: "tc-discover" },
        { kind: "tool_call", toolId: "tc-byok" },
        { kind: "text", text: "请在下方安全卡片中粘贴 API Key。" },
      ],
      streaming: false,
      createdAt: Date.now(),
    };
    const tools: ToolCallView[] = [
      { id: "tc-discover", name: "discover_actions", state: "done", readonly: true },
      {
        id: "tc-byok",
        name: "invoke_action",
        state: "done",
        readonly: true,
        interactiveCard: {
          kind: "byok_setup",
          defaultProvider: "deepseek",
          defaultModel: "deepseek-chat",
          userPastedKeyInChat: false,
          note: "密钥直通服务端，不进入聊天记录。",
        },
      },
    ];
    render(<MessageFlow message={msg} toolCalls={tools} diffs={[]} />);
    // 默认折叠态下，极简配置卡直接可见且可交互
    expect(screen.getByLabelText("API Key")).toBeTruthy();
    expect(screen.getByRole("button", { name: "确认并测试连通" })).toBeTruthy();
  });

  // covers: BR-REF-DATA-005, BR-AG-DATA-019, BR-AG-DATA-020
  it("Composer 附件托盘支持图片缩略图、非视觉模型前置拦截与一键切换发送，MessageList 渲染附件缩略图", async () => {
    const active = agStore.getSnapshot().sessions[0];
    const stagedImg = {
      attachmentId: "att_abc123def456",
      source: "staged" as const,
      mediaKind: "image" as const,
      displayName: "diagram.png",
      mimeType: "image/png",
      byteSize: 2048,
      sha256: "a".repeat(64),
      dimensions: { width: 800, height: 600 },
      previewUrl: "data:image/jpeg;base64,thumb",
    };
    agStore.setComposerDraft(active.id, {
      doc: { type: "doc", content: [{ type: "paragraph" }] },
      tokens: [],
      prompt: "",
      attachments: [stagedImg],
    });
    // 添加一个显式标记为仅文本的 BYOK 模型并选中
    modelStore.addModel({
      provider: "openai",
      model: "text-only-byok",
      label: "Text Only BYOK",
      source: "byok",
      visionOverride: "unsupported",
    });
    modelStore.setCapabilityPref("agentEdit", { mode: "explicit", modelKey: "openai/text-only-byok" });

    renderComposer();
    expect(screen.getByLabelText("添加附件")).toBeTruthy();
    expect(screen.getByLabelText("草稿附件").textContent).toContain("diagram.png");

    // EMB-SCREEN-CAPTURE-02（人类裁决）：前端不再按模型视觉标注拦截带图消息。
    // 即使所选模型标注为不支持视觉，也必须允许发送，交由后端视觉管线处理。
    expect(screen.queryByText(/不支持图片视觉输入/)).toBeNull();
    expect(document.querySelector(".composer-vision-gate")).toBeNull();

    const sendBtn = screen.getByLabelText("发送") as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("发送"));
    expect(agServiceMock.startTurn).toHaveBeenCalledWith(
      "",
      expect.objectContaining({
        attachments: [expect.objectContaining({ attachmentId: "att_abc123def456" })],
      }),
    );

    // MessageList 正确渲染历史用户消息中的图片缩略图
    agStore.pushMessage(active.id, {
      id: "msg-img-1",
      role: "user",
      content: "帮我总结这张架构图",
      attachments: [stagedImg],
    });
    render(<MessageList />);
    const thumb = screen.getByAltText("diagram.png") as HTMLImageElement;
    expect(thumb.src).toContain("data:image/jpeg;base64,thumb");

    // EMB-SCREEN-CAPTURE-01：+ 菜单四项、Esc 关闭、截屏成功入附件、取消静默、权限缺失中文引导。
    cleanup();
    renderComposer();
    fireEvent.click(screen.getByLabelText("添加附件"));
    expect(screen.getByRole("menu", { name: "添加内容" })).toBeTruthy();
    for (const label of ["导入图片或文件", "框选截屏", "截取窗口", "截取全屏"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "添加内容" })).toBeNull();

    // 截屏成功 → 直接进入附件区（与粘贴/上传完全同构）
    const stagedShot = {
      attachmentId: "att_shot_0001",
      source: "staged",
      mediaKind: "image",
      displayName: "截屏-region.png",
      mimeType: "image/png",
      byteSize: 2048,
      sha256: "sha",
      previewUrl: "data:image/png;base64,thumb",
    };
    vi.mocked(invoke).mockResolvedValueOnce({ correlation_id: "ag-shot-1", result: stagedShot });
    fireEvent.click(screen.getByLabelText("添加附件"));
    fireEvent.click(screen.getByText("框选截屏"));
    await waitFor(() =>
      expect(screen.getByLabelText("草稿附件").textContent).toContain("截屏-region.png"),
    );

    // EMB-SCREEN-CAPTURE-02：截屏成功后自动弹出标注器；跳过则原图直接进入输入框。
    expect(screen.getByTestId("screen-capture-annotator")).toBeTruthy();
    fireEvent.click(screen.getByText("跳过 / 使用原图"));
    expect(screen.queryByTestId("screen-capture-annotator")).toBeNull();
    expect(screen.getByLabelText("草稿附件").textContent).toContain("截屏-region.png");

    // 用户 Esc 取消截屏：静默恢复，绝不弹错误横幅
    vi.mocked(invoke).mockResolvedValueOnce({
      correlation_id: "ag-shot-2",
      error: {
        code: "SYS_SCREEN_CAPTURE_CANCELLED",
        message: "已取消截屏",
        retriable: false,
        reauth_required: false,
      },
    });
    fireEvent.click(screen.getByLabelText("添加附件"));
    fireEvent.click(screen.getByText("截取窗口"));
    await waitFor(() => expect(screen.queryByText("正在截屏…")).toBeNull());
    expect(screen.queryByText(/未获得屏幕录制权限/)).toBeNull();

    // 缺少屏幕录制权限：展示清晰中文引导
    vi.mocked(invoke).mockResolvedValueOnce({
      correlation_id: "ag-shot-3",
      error: {
        code: "SYS_SCREEN_CAPTURE_PERMISSION_DENIED",
        message: "denied",
        retriable: false,
        reauth_required: false,
      },
    });
    fireEvent.click(screen.getByLabelText("添加附件"));
    fireEvent.click(screen.getByText("截取全屏"));
    await waitFor(() =>
      expect(screen.getByText(/系统设置 → 隐私与安全性 → 屏幕录制/)).toBeTruthy(),
    );

    // hideWindow 参数透传：默认 true，可显式关闭以便截取 Binder 自身界面。
    const captureCalls = vi.mocked(invoke).mock.calls.filter(([, args]) => {
      const request = (args as { request?: { command?: string } })?.request;
      return request?.command === "ag.capture_screen";
    });
    expect(captureCalls.length).toBeGreaterThanOrEqual(1);
    const firstCaptureParams = (
      captureCalls[0][1] as { request: { params: Record<string, unknown> } }
    ).request.params;
    expect(firstCaptureParams.mode).toBe("region");
    expect(firstCaptureParams.hideWindow).toBe(true);
    // 截屏确认后同时写系统剪贴板（用户可在任意应用 Cmd+V 直接粘贴）。
    expect(firstCaptureParams.copyToClipboard).toBe(true);

    // 缩略图「标注」入口支持随时二次标注；完成标注后替换附件且不新增卡片。
    const annotateBtn = screen.getByLabelText("标注附件 截屏-region.png");
    expect(annotateBtn).toBeTruthy();
    fireEvent.click(annotateBtn);
    expect(screen.getByTestId("screen-capture-annotator")).toBeTruthy();
    const annotatedRef = { ...stagedShot, attachmentId: "att_shot_annotated", displayName: "截屏-region-标注.png" };
    // jsdom 的 Blob 缺少 arrayBuffer()，临时补齐以满足 stageBrowserFileAttachment 契约。
    const hadArrayBuffer = typeof Blob.prototype.arrayBuffer === "function";
    if (!hadArrayBuffer) {
      Object.defineProperty(Blob.prototype, "arrayBuffer", {
        configurable: true,
        writable: true,
        value: async () => new Uint8Array([1, 2, 3]).buffer,
      });
    }
    // jsdom 不加载图片资源，`img.onload` 永不触发会让暂存链路挂起；用同步触发 onload 的替身。
    class ImmediateImage {
      naturalWidth = 120;
      naturalHeight = 80;
      width = 120;
      height = 80;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", ImmediateImage as unknown as typeof Image);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((callback: BlobCallback) =>
        callback(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" })),
      );
    // ag_stage_attachment / ag_unstage_attachment 为直连命令，返回值为命令结果本身。
    vi.mocked(invoke).mockResolvedValue(annotatedRef);
    try {
      fireEvent.click(screen.getByText("完成标注"));
      await waitFor(() => expect(toBlobSpy).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByTestId("screen-capture-annotator")).toBeNull());
      expect(screen.queryByLabelText("移除附件 截屏-region.png")).toBeNull();
      expect(screen.getByLabelText("移除附件 截屏-region-标注.png")).toBeTruthy();

      // 标注版确认后必须写入系统剪贴板，且携带真实 PNG base64。
      const clipboardCalls = vi.mocked(invoke).mock.calls.filter(([, args]) => {
        const request = (args as { request?: { command?: string } })?.request;
        return request?.command === "ag.copy_image_to_clipboard";
      });
      expect(clipboardCalls.length).toBeGreaterThanOrEqual(1);
      const clipboardParams = (
        clipboardCalls[0][1] as { request: { params: { pngBase64?: string } } }
      ).request.params;
      expect((clipboardParams.pngBase64 ?? "").length).toBeGreaterThan(0);
    } finally {
      toBlobSpy.mockRestore();
      vi.unstubAllGlobals();
      if (!hadArrayBuffer) {
        delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer;
      }
    }

    modelStore.setCapabilityPref("agentEdit", { mode: "followGlobal" });
    modelStore.removeModel("openai/text-only-byok");
  });

  // covers: BR-REF-DATA-003, BR-REF-DATA-004
  // 发送后的长文本引用支持展示首行摘要与字数/行数，且点击可打开弹窗查看完整原文。
  it("已发送消息中的 long_text 引用点击可展开弹窗查看全文", () => {
    const active = agStore.getSnapshot().sessions[0];
    const fullText = `第一行摘要标题\n第二行正文内容\n${"补充说明".repeat(150)}`;
    agStore.pushMessage(active.id, {
      id: "msg-long-1",
      role: "user",
      content: "请帮我总结",
      parts: [
        { type: "text", text: "请帮我总结 " },
        {
          type: "reference",
          refId: "ref-long-1",
          kind: "long_text",
          label: `长文本「第一行摘要标题」${fullText.length}字·3行`,
          payload: { kind: "long_text", text: fullText, charCount: fullText.length },
        },
      ],
    });

    render(<MessageList />);
    const tokenBtn = screen.getByRole("button", { name: /长文本「第一行摘要标题」/ });
    fireEvent.click(tokenBtn);

    const dialog = screen.getByRole("dialog", { name: "查看长文本附件" });
    expect(dialog.textContent).toContain("第一行摘要标题");
    expect(dialog.textContent).toContain(`${fullText.length} 字 · 3 行`);
    expect(dialog.textContent).toContain("第二行正文内容");

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "查看长文本附件" })).toBeNull();
  });
});


describe("AgentPanel 门禁三路分流（S3）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agStore.reset();
    acctStore.resetForTest();
  });
  afterEach(cleanup);

  function seedError(content: string, reauthRequired?: boolean) {
    const id = agStore.newSession();
    agStore.pushMessage(id, { id: `u-${Date.now()}`, role: "user", content: "发起调用" });
    agStore.pushMessage(id, {
      id: `err-${Date.now()}`,
      role: "assistant",
      content,
      error: true,
      reauthRequired,
    });
  }

  it("ENT_NO_TOKEN → 清态并呈现直达账户的重认证入口", () => {
    seedError("[ENT_NO_TOKEN] 未登录或会话已过期");
    const opened: string[] = [];
    const off = onBinderEvent("binder:open-settings", (detail) => opened.push(detail.tab));
    render(<AgentPanel />);
    expect(acctStore.getSnapshot().reauthRequired).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "登录 / 重新认证" }));
    expect(opened).toEqual(["account"]);
    cleanup();

    // SYS-ACCT-0-TLS-REAUTH-01：AG_GATE_DENIED + reauthRequired: true 必须归入 auth 而非 quota
    agStore.reset();
    acctStore.resetForTest();
    seedError("[AG_GATE_DENIED] 会话已过期，请重新登录", true);
    render(<AgentPanel />);
    expect(acctStore.getSnapshot().reauthRequired).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "登录 / 重新认证" }));
    expect(opened).toEqual(["account", "account"]);
    expect(screen.queryByRole("button", { name: "查看订阅与配额" })).toBeNull();
    off();
  });

  it("AG_QUOTA_EXCEEDED → 保持登录态，提供订阅与 BYOK 入口", () => {
    seedError("[AG_QUOTA_EXCEEDED] 本月预设模型额度已耗尽");
    const opened: string[] = [];
    const off = onBinderEvent("binder:open-settings", (detail) => opened.push(detail.tab));
    render(<AgentPanel />);
    expect(acctStore.getSnapshot().reauthRequired).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "查看订阅与配额" }));
    fireEvent.click(screen.getByRole("button", { name: "配置 BYOK" }));
    expect(opened).toEqual(["billing", "models"]);
    cleanup();

    // 未携带 reauthRequired 的 AG_GATE_DENIED 与商业化细分码（如 ENT_SUBSCRIPTION_SUSPENDED）保持配额/订阅分流，并提供直达账单门户入口
    agStore.reset();
    acctStore.resetForTest();
    seedError("[AG_GATE_DENIED] 当前方案不支持此能力", false);
    render(<AgentPanel />);
    expect(acctStore.getSnapshot().reauthRequired).toBe(false);
    expect(screen.getByRole("button", { name: "查看订阅与配额" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "前往官网账单中心" })).toBeTruthy();
    cleanup();

    agStore.reset();
    acctStore.resetForTest();
    seedError("[ENT_SUBSCRIPTION_SUSPENDED] 当前订阅已暂停", false);
    render(<AgentPanel />);
    expect(acctStore.getSnapshot().reauthRequired).toBe(false);
    expect(screen.getByText(/当前订阅已暂停，请前往官网账单中心恢复订阅/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "前往官网账单中心" })).toBeTruthy();
    off();
  });

  it("ENT_GATE_UNREACHABLE → 仅网络提示，不弹认证", () => {
    seedError("[ENT_GATE_UNREACHABLE] 网关不可达");
    render(<AgentPanel />);
    expect(screen.getByText(/网络或网关不可达/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "登录 / 重新认证" })).toBeNull();
    expect(acctStore.getSnapshot().reauthRequired).toBe(false);
  });

  it("should_prompt_auth 节流：本会话首次提示后不重复弹认证", () => {
    expect(acctStore.claimAuthPrompt()).toBe(true);
    expect(acctStore.claimAuthPrompt()).toBe(false);
    seedError("[ENT_NO_TOKEN] 再次失败");
    render(<AgentPanel />);
    expect(screen.queryByText(/登录已失效/)).toBeNull();
    expect(acctStore.getSnapshot().reauthRequired).toBe(true);
  });
});

describe("决策回执（AG-DECISION-RECEIPT-01）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agStore.reset();
  });
  afterEach(cleanup);

  // covers: BR-AG-UI-001
  it("W2-B：decision 片段按回合时序展示问题、选项与自由输入", () => {
    const message: ChatMessage = {
      id: "a-decision",
      role: "assistant",
      content: "",
      streaming: false,
      turnId: "turn-decision",
      segments: [
        { kind: "text", text: "请确认改写风格。" },
        {
          kind: "decision",
          requestId: "req-1",
          outcome: "confirm",
          question: "请选择改写风格",
          selectedLabel: "精简提纲",
          freeformText: "控制在 500 字内",
          decisionKind: "plan_choice",
        },
        { kind: "text", text: "已按精简提纲继续。" },
      ],
    };
    const { container, rerender } = render(<MessageFlow message={message} toolCalls={[]} diffs={[]} />);
    const receipt = screen.getByLabelText("用户决策回执");
    expect(receipt.textContent).toContain("请选择改写风格");
    expect(receipt.textContent).toContain("精简提纲");
    expect(receipt.textContent).toContain("控制在 500 字内");
    const text = container.textContent ?? "";
    expect(text.indexOf("请确认改写风格")).toBeLessThan(text.indexOf("精简提纲"));
    expect(text.indexOf("精简提纲")).toBeLessThan(text.indexOf("已按精简提纲继续"));

    rerender(
      <MessageFlow
        message={{
          ...message,
          segments: [
            { kind: "decision", requestId: "req-2", outcome: "cancel", decisionKind: "permission", summary: "读取敏感文档" },
          ],
        }}
        toolCalls={[]}
        diffs={[]}
      />,
    );
    expect(screen.getByText("已拒绝")).toBeTruthy();
    expect(screen.queryByText("你的选择")).toBeNull();
    expect(screen.getByLabelText("用户决策回执").textContent).toContain("读取敏感文档");
  });

  // covers: BR-AG-UI-001
  it("W2-C：同一 requestId 的决策回执只写一次，取消回执同样保留", () => {
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, { id: "a1", role: "assistant", content: "", turnId: "t1" });
    agStore.addDecisionSegment(sessionId, "a1", { requestId: "r1", outcome: "confirm", selectedLabel: "A" });
    agStore.addDecisionSegment(sessionId, "a1", { requestId: "r1", outcome: "confirm", selectedLabel: "B" });
    agStore.addDecisionSegment(sessionId, "a1", { requestId: "r2", outcome: "cancel" });
    const segments = agStore.getSnapshot().sessions
      .find((session) => session.id === sessionId)
      ?.messages.find((message) => message.id === "a1")
      ?.segments ?? [];
    const decisions = segments.filter((segment): segment is Extract<TurnSegment, { kind: "decision" }> => segment.kind === "decision");
    expect(decisions).toHaveLength(2);
    expect(decisions.find((segment) => segment.requestId === "r1")).toMatchObject({ selectedLabel: "A" });
    expect(decisions.find((segment) => segment.requestId === "r2")).toMatchObject({ outcome: "cancel" });
  });
});

describe("Wave 2 F4：多段恢复耗时、TaskRunDock 计划进度与 Composer 解锁边界", () => {
  // covers: BR-AG-UI-001
  it("多段决策恢复复用原助手消息时，耗时按首段 startedAt 到终段 completedAt 统计（不冻结于首段挂起时刻）", () => {
    vi.useFakeTimers();
    try {
      const t0 = new Date("2026-12-06T12:00:00Z").getTime();
      vi.setSystemTime(t0);
      const sessionId = agStore.newSession();
      agStore.pushMessage(sessionId, {
        id: "u-multi",
        role: "user",
        content: "新建并排版复盘报告",
        turnId: "t-multi",
        turnStatus: "completed",
      });
      agStore.pushMessage(sessionId, {
        id: "a-multi",
        role: "assistant",
        content: "请先确认新建文档。",
        streaming: true,
        turnId: "t-multi",
        turnStatus: "draft",
      });

      // 首段 17.1s 后挂起等待建档决策
      vi.setSystemTime(t0 + 17_100);
      agStore.finishMessage(sessionId, "a-multi");

      // 用户确认后进入第二段恢复，2m 42s 后终态完成
      vi.setSystemTime(t0 + 30_000);
      agStore.resumeMessage(sessionId, "a-multi");
      agStore.appendToMessage(sessionId, "a-multi", "\n已完成全部正文与排版。");
      vi.setSystemTime(t0 + 162_000);
      agStore.finishMessage(sessionId, "a-multi");
      agStore.setTurnStatus(sessionId, "t-multi", "completed");

      const { container } = render(<MessageList />);
      const footerTime = container.querySelector(".msg-footer-time");
      expect(footerTime?.textContent).toContain("2m 42s");
      expect(footerTime?.textContent).not.toContain("17.1s");
    } finally {
      vi.useRealTimers();
    }
  });

  // covers: BR-SYS-STATE-008
  it("TaskRunDock 在存在 update_plan 结构化步骤时按计划步骤（6/6）计进度，不与工具调用数（15）混算", () => {
    const observedSteps = Array.from({ length: 15 }, (_, idx) => ({
      stepId: `obs-${idx + 1}`,
      kind: "tool",
      label: `tool_${idx + 1}`,
      status: "completed" as const,
      dependsOn: [],
      sourceEventId: `e-${idx + 1}`,
      sourceEventSeq: idx + 1,
    }));
    const planSteps = [
      "[done] s1: 建档并读取规范",
      "[done] s2: 写入封面与目录",
      "[done] s3: 写入业绩表",
      "[in_progress] s4: 排版自检",
      "[pending] s5: 页眉页脚",
      "[pending] s6: 终态交付",
    ].map((label, idx) => ({
      stepId: `cand-${idx + 1}`,
      kind: "candidate",
      label,
      status: "candidate" as const,
      dependsOn: [],
      sourceEventId: "e-plan",
      sourceEventSeq: 20,
    }));
    const session: AgSession = {
      id: "s-plan-dock",
      title: "复盘报告",
      mode: "edit",
      messages: [{ id: "m1", role: "user", content: "生成复盘报告", turnId: "t-plan" }],
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: true,
      taskRuns: [{
        taskRunId: "run-plan-1",
        workspaceId: "ws-1",
        sessionId: "s-plan-dock",
        sourceTurnIds: ["t-plan"],
        throughSeq: 20,
        goal: "生成 Q3 复盘报告",
        status: "active",
        observedSteps,
        waitingOn: [],
        currentRouteRevision: 2,
        candidateSteps: planSteps,
        createdAt: 1,
        updatedAt: 20,
      }],
    };
    act(() => agStore.hydrateSessions([session], session.id));
    act(() => agStore.setActiveTurn("s-plan-dock", "t-plan"));

    const { container } = render(<TaskRunDock />);
    expect(container.querySelector(".taskdock-count")?.textContent).toBe("3/6");
    expect(container.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("50");

    fireEvent.click(screen.getByTitle("展开任务编排"));
    expect(screen.getByText("计划步骤 · 3/6")).toBeTruthy();
    expect(screen.getByText("执行记录 · 15")).toBeTruthy();
    expect(screen.getByText("s1: 建档并读取规范")).toBeTruthy();
    expect(screen.getByText("s4: 排版自检")).toBeTruthy();
    act(() => agStore.clearActiveTurn("t-plan"));
  });

  // covers: BR-SYS-STATE-008
  it("Wave 3 F4：当 run.candidateSteps 被空路线清空时，TaskRunDock 从 taskPlans 兜底展示 6/6 而非 24/24", () => {
    const observedSteps = Array.from({ length: 24 }, (_, idx) => ({
      stepId: `obs-${idx}`,
      kind: "tool",
      label: `tool_${idx}`,
      status: "completed" as const,
      dependsOn: [],
      sourceEventId: `ev-obs-${idx}`,
      sourceEventSeq: idx + 1,
    }));
    const planSteps: TaskStepView[] = [
      "[done] s1: 建档",
      "[done] s2: 封面",
      "[done] s3: 执行摘要",
      "[done] s4: 业绩表",
      "[done] s5: 亮点与计划",
      "[done] s6: 体检收尾",
    ].map((label, idx) => ({
      stepId: `p${idx + 1}`,
      kind: "candidate",
      label,
      status: "candidate",
      dependsOn: [],
      sourceEventId: `ev-p${idx + 1}`,
      sourceEventSeq: idx + 1,
    }));
    const session: AgSession = {
      id: "s-plan-fallback",
      title: "Q3 复盘",
      mode: "edit",
      messages: [{ id: "m1", role: "user", content: "生成复盘报告", turnId: "t-plan-fb" }],
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: true,
      taskRuns: [{
        taskRunId: "run-plan-fb",
        workspaceId: "ws-1",
        sessionId: "s-plan-fallback",
        sourceTurnIds: ["t-plan-fb"],
        throughSeq: 40,
        goal: "制作 Q3 复盘汇报",
        status: "completed",
        observedSteps,
        waitingOn: [],
        currentRouteRevision: 14,
        candidateSteps: [],
        createdAt: 1,
        updatedAt: 40,
      }],
      taskPlans: [{
        planId: "plan:run-plan-fb:2",
        taskRunId: "run-plan-fb",
        throughSeq: 30,
        routeRevision: 2,
        summary: "制作 Q3 复盘汇报",
        candidateSteps: planSteps,
      }],
    };
    act(() => agStore.hydrateSessions([session], session.id));

    const { container } = render(<TaskRunDock />);
    expect(container.querySelector(".taskdock-count")?.textContent).toBe("6/6");
    expect(container.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("100");
  });

  // covers: BR-SYS-STATE-008
  it("Wave 5 F6：非计划任务已完成时即使存在自愈恢复的失败工具步或残留候选步，终态进度收敛为 100% 且保留明细状态", () => {
    const observedSteps: TaskStepView[] = Array.from({ length: 11 }, (_, idx) => ({
      stepId: `obs-w5-${idx + 1}`,
      kind: "tool",
      label: idx === 5 ? "docx_edit (UDE_BLOCK_NOT_TEXTBLOCK)" : `tool_${idx + 1}`,
      status: idx === 5 ? "failed" : "completed",
      dependsOn: [],
      sourceEventId: `ev-w5-${idx + 1}`,
      sourceEventSeq: idx + 1,
      result: idx === 5 ? "failed" : "completed",
    }));
    const staleCandidate: TaskStepView[] = [{
      stepId: "cand-stale-1",
      kind: "candidate",
      label: "旧路线候选步",
      status: "candidate",
      dependsOn: [],
      sourceEventId: "ev-cand",
      sourceEventSeq: 12,
    }];
    const session: AgSession = {
      id: "s-w5-completed",
      title: "增量插图",
      mode: "edit",
      messages: [{ id: "m-w5", role: "user", content: "增量插入柱状图", turnId: "t-w5" }],
      toolCalls: [],
      createdAt: 1,
      archived: false,
      turnsLoaded: true,
      taskRuns: [{
        taskRunId: "run-w5-1",
        workspaceId: "ws-1",
        sessionId: "s-w5-completed",
        sourceTurnIds: ["t-w5"],
        throughSeq: 12,
        goal: "增量插入柱状图并体检",
        status: "completed",
        observedSteps,
        waitingOn: [],
        currentRouteRevision: 1,
        candidateSteps: staleCandidate,
        createdAt: 1,
        updatedAt: 12,
      }],
    };
    act(() => agStore.hydrateSessions([session], session.id));

    const { container } = render(<TaskRunDock />);
    expect(container.querySelector(".taskdock-badge")?.textContent).toBe("已结束 · 已完成");
    expect(container.querySelector(".taskdock-count")?.textContent).toBe("11/11");
    expect(container.querySelector("[role='progressbar']")?.getAttribute("aria-valuenow")).toBe("100");

    fireEvent.click(screen.getByTitle("展开任务编排"));
    expect(screen.getByText("已发生 · 11")).toBeTruthy();
    expect(screen.getByText("待执行 · 0")).toBeTruthy();
    expect(container.querySelector(".taskdock-step-failed .taskdock-step-icon")?.textContent).toBe("✕");
  });

  // covers: BR-SYS-STATE-007
  it("确认建档清空 pendingDecision 且仅剩异步 DiffCard 或回合已终态时，不锁死 Composer", () => {
    deStore.reset();
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, {
      id: "a-term",
      role: "assistant",
      content: "已生成修改建议卡。",
      streaming: false,
      turnId: "t-term",
      turnStatus: "completed",
    });
    // 异步 DiffCard 仍处于 pending，绝不应锁死 Composer
    deStore.addDiff({
      diffId: "diff-async-1",
      sessionId,
      turnId: "t-term",
      relPath: "Q3复盘.draft.docx",
      title: "更新正文",
      locationLabel: "全文",
      before: "",
      after: "正文内容",
      state: "pending",
      createdAt: 1,
    });
    // 即使存在归属已终结回合的残留 pendingDecision，也不得误锁输入；且 clearTurnPendingDecision 可彻底清空
    agStore.setPendingDecision({
      sessionId,
      turnId: "t-term",
      requestId: "req-stale-create",
      kind: "manual_confirm",
      payload: { summary: "新建文档" },
    });
    expect(selectSessionTurnState(agStore.getSnapshot(), sessionId).blockedByDecision).toBe(false);
    expect(agStore.clearTurnPendingDecision(sessionId, "t-term")).toBe(true);
    expect(agStore.getSnapshot().pendingDecisions[sessionId]).toBeUndefined();
    deStore.reset();
  });
});

describe("Composer · 上下文占用与会话分支（AG-SESSION-UX-FORK-01）", () => {
  // covers: BR-AG-PERSIST-001
  it("shows a calm context capsule without any ceiling warning", () => {
    const sessionId = agStore.newSession();
    agStore.setContextBudget({
      sessionId,
      usedTokens: 34_200,
      contextWindow: 126_000,
      compactedCount: 1,
      hasCheckpoint: true,
    });
    const { container } = renderComposer();
    expect(screen.getByLabelText("上下文占用")).toBeTruthy();
    expect(container.textContent).toContain("34.2K");
    expect(container.textContent).not.toMatch(/上限|即将满|请换窗|接近上限/);
  });

  // covers: BR-AG-PERSIST-001
  it("compacts the model view without clearing the visible message flow", async () => {
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, { id: "ctx-m1", role: "user", content: "整理前的消息" } as Parameters<typeof agStore.pushMessage>[1]);
    agServiceMock.compactSession.mockResolvedValue({ beforeTokens: 9_000, afterTokens: 1_200, compactionCount: 1 });
    renderComposer();
    fireEvent.click(screen.getByLabelText("上下文占用"));
    fireEvent.click(await screen.findByText("整理压缩"));
    await waitFor(() => expect(agServiceMock.compactSession).toHaveBeenCalled());
    const [calledSessionId, calledOptions] = agServiceMock.compactSession.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(calledSessionId).toBe(sessionId);
    expect(calledOptions).toHaveProperty("provider");
    expect(calledOptions).toHaveProperty("model");
    const session = agStore.getSnapshot().sessions.find((candidate) => candidate.id === sessionId);
    expect(session?.messages.map((message) => message.content)).toContain("整理前的消息");
  });

  // covers: BR-AG-PERSIST-001
  it("labels deterministic fallback honestly instead of pretending an AI summary", async () => {
    agStore.newSession();
    agServiceMock.compactSession.mockResolvedValue({
      beforeTokens: 9_000,
      afterTokens: 2_400,
      compactionCount: 1,
      mode: "deterministic_fallback",
      preservedTailTurns: 2,
    });
    renderComposer();
    fireEvent.click(screen.getByLabelText("上下文占用"));
    fireEvent.click(await screen.findByText("整理压缩"));
    await waitFor(() => expect(screen.getByText(/已整理（离线摘要）/)).toBeTruthy());
    expect(screen.queryByText(/已整理（AI 摘要）/)).toBeNull();
  });

  // covers: BR-AG-PERSIST-001
  it("shows the AI summary label for llm mode and keeps the popover readable", async () => {
    agStore.newSession();
    agServiceMock.compactSession.mockResolvedValue({
      beforeTokens: 9_000,
      afterTokens: 1_200,
      compactionCount: 2,
      mode: "llm",
      preservedTailTurns: 2,
    });
    renderComposer();
    fireEvent.click(screen.getByLabelText("上下文占用"));
    fireEvent.click(await screen.findByText("整理压缩"));
    await waitFor(() => expect(screen.getByText(/已整理（AI 摘要）/)).toBeTruthy());
  });

  // covers: BR-AG-PERSIST-001
  it("keeps the source session and returns a branch carrying lineage", async () => {
    const sourceSessionId = agStore.newSession();
    agServiceMock.forkSession.mockResolvedValue({
      session: { sessionId: "s-branch", title: "来源 · 分支", parentSessionId: sourceSessionId, forkedFromTurnId: "t-9" },
      summaryPreview: "摘要",
    });
    renderComposer();
    fireEvent.click(screen.getByLabelText("上下文占用"));
    fireEvent.click(await screen.findByText("创建分支"));
    await waitFor(() => expect(agServiceMock.forkSession).toHaveBeenCalledWith(sourceSessionId));
    // 原会话不得被归档或删除。
    expect(agStore.getSnapshot().sessions.some((session) => session.id === sourceSessionId && !session.archived)).toBe(true);
    // 新分支经 DTO 映射后携带谱系，供标签栏「分支」标识与一键跳回原会话。
    const branch = toSession({
      session_id: "s-branch",
      title: "来源 · 分支",
      mode: "edit",
      archived: false,
      open_index: 1,
      is_active: false,
      created_at: 1,
      updated_at: 1,
      parent_session_id: sourceSessionId,
      forked_from_turn_id: "t-9",
    });
    expect(branch.parentSessionId).toBe(sourceSessionId);
    expect(branch.forkedFromTurnId).toBe("t-9");
  });
});

describe("Agent 独立悬浮窗口与会话打开态对齐", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agStore.reset();
  });

  afterEach(cleanup);

  it("agStore 维护单右侧停靠槽与多悬浮并行态：脱离、切换停靠、吸附与关闭互不冲突", () => {
    const s1 = agStore.newSession();
    const s2 = agStore.newSession();
    const s3 = agStore.newSession();
    // 初始仅 s3 停靠打开
    expect(agStore.getSnapshot().dockedSessionId).toBe(s3);
    expect(agStore.getSnapshot().floatingSessionIds).toEqual([]);

    // s3 拖出悬浮 → 右侧停靠槽清空，s3 进入悬浮集合
    agStore.detachSessionToFloat(s3);
    expect(agStore.getSnapshot().dockedSessionId).toBeNull();
    expect(agStore.getSnapshot().floatingSessionIds).toEqual([s3]);

    // 点击 s2 在右侧重新打开 → s3 悬浮不受影响，仅 s2 停靠
    agStore.switchSession(s2);
    expect(agStore.getSnapshot().dockedSessionId).toBe(s2);
    expect(agStore.getSnapshot().floatingSessionIds).toEqual([s3]);

    // s2 也拖出悬浮 → s2/s3 并行悬浮
    agStore.detachSessionToFloat(s2);
    expect(agStore.getSnapshot().dockedSessionId).toBeNull();
    expect(agStore.getSnapshot().floatingSessionIds).toEqual([s3, s2]);

    // s3 吸附回右侧停靠 → s3 占停靠槽，s2 保持悬浮
    agStore.redockSessionFromFloat(s3);
    expect(agStore.getSnapshot().dockedSessionId).toBe(s3);
    expect(agStore.getSnapshot().floatingSessionIds).toEqual([s2]);

    // 关闭悬浮窗 s2 → 清除悬浮态，但保留会话历史记录
    agStore.closeFloatingSession(s2);
    expect(agStore.getSnapshot().floatingSessionIds).toEqual([]);
    expect(agStore.getSnapshot().dockedSessionId).toBe(s3);
    expect(agStore.getSnapshot().sessions.some((s) => s.id === s2)).toBe(true);
    expect(agStore.getSnapshot().sessions.some((s) => s.id === s1)).toBe(true);

    // hydrateFloatMirror 合并主窗快照时不得冲掉悬浮窗本地未发送草稿
    agStore.setComposerDraft(s3, {
      doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "未发草稿" }] }] },
      tokens: [],
      prompt: "未发草稿",
    });
    const snap = agStore.getSnapshot();
    agStore.hydrateFloatMirror({
      sessions: snap.sessions.map((s) => ({ ...s, composerDraft: { doc: { type: "doc", content: [{ type: "paragraph" }] }, tokens: [], prompt: "" } })),
      activeSessionId: snap.activeSessionId,
      dockedSessionId: snap.dockedSessionId,
      floatingSessionIds: snap.floatingSessionIds,
      activeTurns: snap.activeTurns,
      currentActions: snap.currentActions,
      pendingDecisions: snap.pendingDecisions,
      contextBudgets: snap.contextBudgets,
    });
    expect(agStore.getSnapshot().sessions.find((s) => s.id === s3)?.composerDraft?.prompt).toBe("未发草稿");
  });

  it("AgentSessionsPanel 严格对齐实际窗口打开态：去掉「当前/已关闭」，仅显示「打开中/悬浮中」，未打开会话无打开徽标", () => {
    act(() => {
      agStore.hydrateSessions(
        [
          {
            id: "s-dock",
            title: "右侧停靠会话",
            mode: "edit",
            messages: [],
            toolCalls: [],
            createdAt: 1,
            archived: false,
            turnsLoaded: true,
          },
          {
            id: "s-float",
            title: "独立悬浮会话",
            mode: "edit",
            messages: [],
            toolCalls: [],
            createdAt: 2,
            archived: false,
            turnsLoaded: true,
          },
          {
            id: "s-idle",
            title: "未打开会话",
            mode: "edit",
            messages: [],
            toolCalls: [],
            createdAt: 3,
            archived: true,
            turnsLoaded: true,
          },
        ],
        "s-dock",
      );
      agStore.detachSessionToFloat("s-float");
    });

    const { container } = render(<AgentSessionsPanel />);
    expect(container.textContent).not.toContain("当前");
    expect(container.textContent).not.toContain("已关闭");

    const dockedRow = screen.getByText("右侧停靠会话").closest(".agsessions-item") as HTMLElement;
    const floatRow = screen.getByText("独立悬浮会话").closest(".agsessions-item") as HTMLElement;
    const idleRow = screen.getByText("未打开会话").closest(".agsessions-item") as HTMLElement;

    expect(dockedRow.classList.contains("is-docked")).toBe(true);
    expect(dockedRow.textContent).toContain("打开中");
    expect(floatRow.classList.contains("is-floating")).toBe(true);
    expect(floatRow.textContent).toContain("悬浮中");
    expect(idleRow.classList.contains("is-docked")).toBe(false);
    expect(idleRow.classList.contains("is-floating")).toBe(false);
    expect(idleRow.textContent).not.toContain("打开中");
    expect(idleRow.textContent).not.toContain("悬浮中");
    // 未打开会话不展示关闭按钮，已打开/悬浮会话展示对应关闭按钮
    expect(idleRow.querySelector("button[aria-label^='关闭']")).toBeNull();
    expect(dockedRow.querySelector("button[aria-label='关闭会话 右侧停靠会话']")).toBeTruthy();
    const floatCloseBtn = floatRow.querySelector("button[aria-label='关闭会话 独立悬浮会话']");
    expect(floatCloseBtn).toBeTruthy();
    expect(floatCloseBtn?.getAttribute("title")).toBe("关闭悬浮窗口");
  });

  it("AgentPanel 悬浮模式绑定显式 sessionId 且不渲染自定义关闭/隐藏按钮（复用原生窗口控件），停靠模式按需渲染隐藏窗口按钮", () => {
    act(() => {
      agStore.hydrateSessions(
        [
          {
            id: "s-dock",
            title: "主窗停靠会话",
            mode: "edit",
            messages: [{ id: "m-dock", role: "user", content: "主窗停靠消息" }],
            toolCalls: [],
            createdAt: 1,
            archived: false,
            turnsLoaded: true,
          },
          {
            id: "s-float",
            title: "悬浮窗独立会话",
            mode: "edit",
            messages: [{ id: "m-float", role: "user", content: "悬浮窗专属消息" }],
            toolCalls: [],
            createdAt: 2,
            archived: false,
            turnsLoaded: true,
          },
        ],
        "s-dock",
      );
      agStore.detachSessionToFloat("s-float");
    });

    const onHide = vi.fn();
    render(
      <AgentPanel
        sessionId="s-float"
        windowMode="floating"
        onHidePane={onHide}
      />,
    );

    expect(screen.getByTitle("悬浮窗独立会话")).toBeTruthy();
    expect(screen.getByText("悬浮窗专属消息")).toBeTruthy();
    expect(screen.queryByText("主窗停靠消息")).toBeNull();
    // 悬浮窗使用原生关闭/最小化控件，不显示自定义关闭按钮，也不显示隐藏窗口按钮
    expect(screen.queryByRole("button", { name: "关闭悬浮窗口" })).toBeNull();
    expect(screen.queryByRole("button", { name: "隐藏 Agent 窗口" })).toBeNull();

    // 停靠模式传入 onHidePane 时展示隐藏窗口按钮；未传入（仅剩最后一个主窗口）时不渲染
    cleanup();
    render(<AgentPanel windowMode="docked" onHidePane={onHide} />);
    const hideBtn = screen.getByRole("button", { name: "隐藏 Agent 窗口" });
    fireEvent.click(hideBtn);
    expect(onHide).toHaveBeenCalledTimes(1);

    cleanup();
    render(<AgentPanel windowMode="docked" />);
    expect(screen.queryByRole("button", { name: "隐藏 Agent 窗口" })).toBeNull();

    // 悬浮窗尚未收到首次镜像快照（会话未水合）时仅显示同步提示，不挂载 Composer 避免绑定占位会话
    cleanup();
    render(<AgentPanel sessionId="s-unhydrated" windowMode="floating" />);
    expect(screen.getByText("正在同步会话…")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Agent 输入" })).toBeNull();
  });

  it("resolveAgentFloatSize 按宽 4 : 高 3 计算悬浮窗尺寸，默认 640×480 且宽度不超过当前编辑器窗口宽度", () => {
    // 无编辑器宽度（如编辑器已隐藏）时回退默认 640×480
    expect(resolveAgentFloatSize(null)).toEqual({ width: 640, height: 480 });
    // 编辑器宽于默认宽度时保持默认 640×480
    expect(resolveAgentFloatSize(920)).toEqual({ width: 640, height: 480 });
    // 编辑器窄于默认宽度时按编辑器宽度封顶并保持 4:3
    expect(resolveAgentFloatSize(520.8)).toEqual({ width: 520, height: 390 });
    // 编辑器极窄时兜底最小宽度 360×270（仍保持 4:3）
    expect(resolveAgentFloatSize(280)).toEqual({ width: 360, height: 270 });
  });
});

describe("AG-TASK-RESUME-FORK-01 · 中断任务显式续跑", () => {
  // covers: BR-SYS-STATE-008
  it("renders an explicit resume button, passes taskRunId, and never auto-resumes on mount", async () => {
    const sessionId = agStore.newSession();
    agStore.hydrateSessionTaskRuns(sessionId, [
      {
        taskRunId: "task-resume-1",
        throughSeq: 2,
        goal: "完善 Q3 报告",
        status: "interrupted",
        currentRouteRevision: 1,
        observedSteps: [
          {
            stepId: "s1",
            kind: "read",
            label: "读取报告",
            status: "completed",
            dependsOn: [],
            sourceEventId: "e1",
            sourceEventSeq: 1,
          },
        ],
        candidateSteps: [
          {
            stepId: "s2",
            kind: "edit",
            label: "改写第二章",
            status: "candidate",
            dependsOn: [],
            sourceEventId: "e2",
            sourceEventSeq: 2,
          },
        ],
        waitingOn: [],
        sourceTurnIds: ["turn-resume"],
        createdAt: 1,
        updatedAt: 2,
      },
    ]);
    agStore.pushMessage(sessionId, {
      id: "u-resume",
      role: "user",
      content: "完善 Q3 报告",
      turnId: "turn-resume",
      turnStatus: "draft",
      taskRunId: "task-resume-1",
      restartInterrupted: true,
    } as Parameters<typeof agStore.pushMessage>[1]);

    agServiceMock.startTurn.mockResolvedValue(undefined);
    render(<TaskRunDock />);
    expect(agServiceMock.startTurn).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: /继续未完成任务（已完成 1\/2 步）/ });
    fireEvent.click(button);
    await waitFor(() => expect(agServiceMock.startTurn).toHaveBeenCalledTimes(1));
    const [, options] = agServiceMock.startTurn.mock.calls[0] as [string, Record<string, unknown>];
    expect(options).toMatchObject({
      autoContinue: true,
      internalContinuation: true,
      targetSessionId: sessionId,
      continuation: { taskRunId: "task-resume-1" },
    });
  });
});

describe("AG-IC-05 · Agent 统一右键菜单", () => {
  it("opens the agent.message surface, copies selection and whole message", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const sessionId = agStore.newSession();
    agStore.pushMessage(sessionId, {
      id: "m-ctx",
      role: "user",
      content: "右键菜单测试文本",
    } as Parameters<typeof agStore.pushMessage>[1]);
    const { container } = render(<MessageList />);
    const row = container.querySelector(".msg-user") as HTMLElement;
    const body = row.querySelector(".msg-body") as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(body);
    const selection = window.getSelection() as Selection;
    selection.removeAllRanges();
    selection.addRange(range);

    fireEvent.contextMenu(row, { clientX: 12, clientY: 18 });
    fireEvent.mouseDown(await screen.findByText("复制所选内容"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("右键菜单测试文本"));

    fireEvent.contextMenu(row, { clientX: 12, clientY: 18 });
    fireEvent.mouseDown(await screen.findByText("复制整条消息"));
    await waitFor(() => expect(writeText.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("opens the agent.codeblock surface, blocks bubbling and copies code", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const parentMenu = vi.fn();
    const { container } = render(
      <div onContextMenu={parentMenu}>
        <CodeBlock code={"const a = 1;"} language="ts" />
      </div>,
    );
    const block = container.querySelector(".msg-codeblock") as HTMLElement;
    fireEvent.contextMenu(block, { clientX: 5, clientY: 6 });
    expect(parentMenu).not.toHaveBeenCalled();
    expect(await screen.findByText("复制全部代码")).toBeTruthy();
    expect(screen.queryByText("复制所选代码")).toBeNull();

    const codeElement = block.querySelector("code") as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(codeElement);
    const selection = window.getSelection() as Selection;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.contextMenu(block, { clientX: 5, clientY: 6 });
    fireEvent.mouseDown(await screen.findByText("复制所选代码"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toContain("const a = 1;");
  });

  it("opens the agent.session surface and disables delete for a running session", async () => {
    act(() => {
      agStore.hydrateSessions(
        [
          {
            id: "s-ic05-session",
            title: "IC05 会话",
            mode: "edit",
            messages: [],
            toolCalls: [],
            createdAt: 1,
            archived: false,
            turnsLoaded: true,
          },
        ],
        "s-ic05-session",
      );
      agStore.setActiveTurn("s-ic05-session", "turn-ic05");
    });
    render(<AgentSessionsPanel />);
    const items = Array.from(document.querySelectorAll(".agsessions-item")) as HTMLElement[];
    const item = items.find((element) => element.textContent?.includes("IC05 会话")) as HTMLElement;
    fireEvent.contextMenu(item, { clientX: 8, clientY: 9 });
    expect(await screen.findByText("切换到此会话")).toBeTruthy();
    expect(screen.getByText("关闭会话")).toBeTruthy();
    const deleteButton = screen.getByText("删除会话").closest("button");
    expect(deleteButton?.getAttribute("aria-disabled")).toBe("true");
  });
});
