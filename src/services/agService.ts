import { Channel, invoke } from "@tauri-apps/api/core";
import { emitBinderEvent, onBinderEvent } from "./binderEvents";
import {
  currentWorkspaceEpoch,
  isWorkspaceScopeCurrent,
  registerWorkspaceCollection,
  resetWorkspaceRuntime,
} from "./agWorkspaceRuntime";
export {
  uploadByok,
  listPresetModels,
  byokListProviders,
  byokDeleteKey,
  requestAssist,
  finishAssist,
  type PresetModelDto,
  type ByokProviderStatus,
  type AssistReq,
  type AssistResponse,
  type AssistFinishEvent,
} from "./agAssistService";
import {
  AGENT_CONTEXT_FACTS_VERSION,
  buildAgentContextFacts,
  collectAgentContextV2,
  collectOpenDocSnapshots,
  dispatchCall,
  listDocBlocks,
  mergeLegacyBlockRefs,
  validateSelectionFact,
  type ActiveDocTarget,
  type AgentContextDocumentFact,
  type AgentContextFacts,
  type AgentContextFactsV2,
  type AgentContextRequest,
  type AgentOpenDocSnapshot,
  type DocBlock,
  type LegacyBlockRef,
} from "./agContextCollector";
export {
  AGENT_CONTEXT_FACTS_VERSION,
  buildAgentContextFacts,
  collectOpenDocSnapshots,
  listDocBlocks,
  validateSelectionFact,
  type AgentContextDocumentFact,
  type AgentContextFacts,
  type AgentOpenDocSnapshot,
  type DocBlock,
};
import {
  diagnosticSummary,
  failureDiagnostic,
  hydrateDiffRefsForTurns,
  parseImageOps,
  parseTableOps,
  parseUdeBatchPayload,
  projectTurns,
  projectionFromDetail,
  serializeMessage,
  summarizeImageOperation,
  summarizeStyleOp,
  toCurrentTurnProjection,
  toSession,
  type AgentSessionsResponse,
  type AgentTurnDto,
  type AgentTurnPayloadV2,
  type PersistedChatMessage,
} from "./agTurnProjector";
import type { ToolCallReceiptV1 } from "../store/agStore";
import { activeSession, agStore, selectSessionTurnState, type AgentTurnStatus, type ChatMessage, type PendingDecisionView, type TaskPlanView, type TaskRunView, type TaskRunViewStatus, type TaskStepViewStatus } from "../store/agStore";
import { edStore, type OpenDocSnapshot } from "../store/edStore";
import { deStore } from "../store/deStore";
import { summarizeTableOperation } from "./edTableOps";
import { parseImageEditPayload } from "./edImageOps";
import { ensureDocumentMediaDisplayBase } from "./docService";
import { closeStore } from "../store/closeStore";
import { tabsStore } from "../store/tabsStore";
import { flushOpenEditorSessionSnapshots, openDocument } from "./edService";
import { parseMarkdownForEditing } from "../components/ed/markdown/markdownCodec";
import { workspaceShell } from "../store/workspaceShell";
import { acctStore } from "../store/acctStore";
import { modelStore } from "../store/modelStore";
import { humanizeToolParams } from "../components/ag/toolLabels";
import { parseDeliverablesResult } from "../components/ag/DeliverablesCard";
import { parseInteractiveCardResult } from "../components/ag/ByokSetupCard";

/** 审计修复（2026-07-26 · D10 / Wave A 加固）：HTML sanitize — 保留内联安全标签，
 *  完整剥离 script/style/iframe 内容、所有 on*（含无引号）事件属性及危险协议 href/src。 */
const SAFE_INLINE_TAGS = /^<\/?(strong|em|u|s|sub|sup|code|a|span|br)\b[^>]*\/?>$/i;
const DANGEROUS_BLOCK_TAGS = /<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi;
const DANGEROUS_EVENT_ATTR = /\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_PROTO_ATTR = /\s+(?:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*'|(?:javascript|vbscript|data):[^\s>]*)/gi;
function sanitizeInlineHtml(html: string): string {
  const withoutDangerousBlocks = html.replace(DANGEROUS_BLOCK_TAGS, "");
  return withoutDangerousBlocks.replace(/<[^>]*>/g, (match) => {
    if (!SAFE_INLINE_TAGS.test(match)) return "";
    return match
      .replace(DANGEROUS_EVENT_ATTR, "")
      .replace(DANGEROUS_PROTO_ATTR, "");
  });
}
import { devTrace, resetDevLogQueue } from "./feDevLog";
import {
  getActiveBlockSnapshotByIndex,
  getActiveDocumentContent,
  getActiveEditor,
  getActiveEditorBinding,
} from "./edLocate";
import { loadDocs } from "./wsService";
import { applyOpenSessionDiff, loadDiffDetails, loadPersistedDiffs } from "./deService";
import { ensureHeadlessSession, isHeadlessEditablePath } from "./edService";
import type { MessageContentPart, ReferencePayload } from "./referencePayload";
import { parseStyleOps } from "./edStyleOps";
import { parseStructuredBlockEditPayload } from "./edBlockOps";
import type { DiffProjectionDto } from "../types/diffProjection";
import type { AgentFailureDiagnostic } from "../store/agStore";

/**
 * AG 模块 Service 层。
 * PI-AG-WIRE-01：经独立 async 命令 `ag_start_turn` + Tauri `Channel<AgTurnEvent>` 接**真实流式**
 * （替换桩 dispatch 回复 + 前端逐字模拟）。门禁前置（X-SEQ-001）由后端 SM-AG-01 ensure_gate_passed
 * 保证；模型经本地 dev GW（cloud/dev-gateway），客户端不持 provider 密钥（X-FORBID-001）。
 */

/** 与后端 `ipc::AgTurnEvent` envelope + payload 逐字段对齐（A-AG-I-P-01 §2.1）。 */
interface AgTurnEventEnvelope {
  eventId: string;
  turnId: string;
  seq: number;
  occurredAt: number;
  payloadVersion: number;
}

export type AgTurnEvent = AgTurnEventEnvelope & (
  | { type: "chunk"; text: string }
  | { type: "intent_updated"; revision: number; projection: unknown }
  | { type: "route_updated"; revision: number; summary: string; steps: unknown[] }
  | { type: "tool_request"; toolCallId: string; toolName: string; params: unknown }
  | { type: "tool_result"; toolCallId: string; toolName: string; result: string; success: boolean; evidenceIds: string[]; diagnostic?: AgentFailureDiagnostic; executionReceipt?: unknown }
  | { type: "diff_proposed"; diffId: string; proposalBatchId: string; groupIndex: number; groupCount: number; relPath: string; taskRunId?: string }
  | { type: "step_progress"; action: string; label: string; detail?: string }
  | { type: "session_context_budget"; sessionId: string; usedTokens: number; contextWindow: number; compactedCount: number; hasCheckpoint: boolean }
  | { type: "decision_request_proposed"; requestId: string; kind: string; payload: unknown }
  | { type: "decision_request_resolved"; requestId: string; outcome: string }
  | { type: "clarification_required"; text: string }
  | { type: "done"; stopReason: string; usage?: { inputTokens: number; outputTokens: number } }
  | { type: "error"; code: string; message: string; retriable: boolean; reauthRequired?: boolean; diagnostic?: AgentFailureDiagnostic }
);

export const AGENT_EDIT_RUNTIME_PROFILE = "agent-edit-1.0" as const;

/** Fail closed on a present but invalid receipt; absence alone is legacy-compatible. */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-021
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=RawReceiptAndIdentity | out=ValidatedToolCallReceipt | does_not=own_decision
 */
export function validateToolCallReceipt(raw: unknown, identity: {
  workspaceId: string; sessionId: string; turnId: string; toolCallId: string; toolName: string;
}, success: boolean, evidenceIds: string[]): ToolCallReceiptV1 {
  const invalid = () => { throw new Error("AG_TOOL_RECEIPT_INVALID"); };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid();
  const r = raw as Record<string, unknown>;
  if (r.version !== "tool-call-receipt-v1" || r.attempt !== 1) return invalid();
  for (const [key, value] of Object.entries(identity)) if (!value || r[key] !== value) return invalid();
  for (const key of ["capabilityId", "grantId"]) if (typeof r[key] !== "string" || !r[key]) return invalid();
  if (!["succeeded", "rejected", "failed"].includes(String(r.executionStatus))
    || !["completed", "waiting", "blocked"].includes(String(r.completionStatus))
    || !["not_applicable", "not_started", "proposal_created", "resource_prepared", "resource_executed", "unknown"].includes(String(r.effectStatus))
    || !["none", "await_user", "respond_blocked", "retry_explicitly", "inspect_effect"].includes(String(r.nextAction))) return invalid();
  if (success !== (r.executionStatus === "succeeded")) return invalid();
  if (!Array.isArray(r.evidenceIds) || r.evidenceIds.some(id => typeof id !== "string")
    || JSON.stringify(r.evidenceIds) !== JSON.stringify(evidenceIds)) return invalid();
  if (!Array.isArray(r.references) || r.references.some(ref => !ref || typeof ref !== "object"
    || !["decision_request", "pending_diff", "workspace_operation_plan"].includes(ref.kind) || typeof ref.id !== "string" || !ref.id)) return invalid();
  const failure = r.failure as Record<string, unknown> | null;
  if (success ? failure !== null : !failure || typeof failure.code !== "string" || !failure.code
    || typeof failure.retriable !== "boolean" || typeof failure.reauthRequired !== "boolean") return invalid();
  if (r.completionStatus === "waiting" && (r.nextAction !== "await_user"
    || !r.references.length || !["not_started", "proposal_created"].includes(String(r.effectStatus)))) return invalid();
  if (r.completionStatus === "completed" && (r.nextAction !== "none"
    || !["not_applicable", "resource_prepared", "resource_executed"].includes(String(r.effectStatus)) || !success)) return invalid();
  if (r.effectStatus === "resource_executed" && (r.toolName !== "execute_workspace_operation"
    || r.executionStatus !== "succeeded" || r.completionStatus !== "completed"
    || !r.references.some(ref => ref.kind === "workspace_operation_plan"))) return invalid();
  // Project only declared safe fields, not arbitrary document/error payload additions.
  return {
    ...identity, version: "tool-call-receipt-v1", attempt: 1,
    capabilityId: r.capabilityId as string, grantId: r.grantId as string,
    executionStatus: r.executionStatus as ToolCallReceiptV1["executionStatus"],
    completionStatus: r.completionStatus as ToolCallReceiptV1["completionStatus"],
    effectStatus: r.effectStatus as ToolCallReceiptV1["effectStatus"],
    nextAction: r.nextAction as ToolCallReceiptV1["nextAction"],
    references: r.references.map(ref => ({ kind: ref.kind, id: ref.id })),
    evidenceIds: [...evidenceIds],
    failure: failure ? { code: failure.code as string, retriable: failure.retriable as boolean, reauthRequired: failure.reauthRequired as boolean } : null,
  };
}

function receiptSummary(receipt: ToolCallReceiptV1): string {
  if (receipt.effectStatus === "unknown") return "操作效果待核对；不会自动重试。";
  if (receipt.effectStatus === "proposal_created") return "已生成修改建议；不代表预览、接受或保存。";
  if (receipt.completionStatus === "waiting") return "等待用户裁决；专业修改尚未执行。";
  if (receipt.completionStatus === "blocked") return `请求受阻${receipt.failure ? ` [${receipt.failure.code}]` : ""}；不代表业务成功。`;
  if (receipt.effectStatus === "resource_prepared") return "资源已准备；不代表文档已保存。";
  if (receipt.effectStatus === "resource_executed") return "资源操作已执行；不代表文档修改已接受或保存。";
  return "只读调用完成。";
}

let seq = 0;
interface ClarifyingTurnIdentity {
  sessionId: string;
  turnId: string;
  assistantMessageId: string;
  prompt: string;
  references: ReferencePayload[];
  mentions: string[];
  blockRefs: LegacyBlockRef[];
  /** 已并入 UI 但尚未成功越过后端入口的补充说明；只在本地前置失败时累积。 */
  pendingInput?: string;
  activeTarget?: ActiveDocTarget;
  contextRevision?: number;
  modelBinding?: { provider: string; model: string };
  /** Original request cache for an internal fragment; never a new UI user message. */
  requestSnapshot?: PersistedChatMessage;
}
/** 按 session 保留可受控重入的非终态 AgentTurn；不得按“最近回合”跨 session 猜测。 */
const clarifyingTurns = registerWorkspaceCollection(new Map<string, ClarifyingTurnIdentity>());
const autoContinueGeneration = registerWorkspaceCollection(new Map<string, number>());

function bumpAutoContinueGeneration(sessionId: string): void {
  autoContinueGeneration.set(sessionId, (autoContinueGeneration.get(sessionId) ?? 0) + 1);
}
interface DecisionTurnIdentity extends ClarifyingTurnIdentity {
  requestId: string;
  workspaceId: string;
}
/** 按 DecisionRequest 保留 AwaitingDecision 的原回合身份；裁决只恢复该回合，不创建替代回合。 */
const decisionTurns = registerWorkspaceCollection(new Map<string, DecisionTurnIdentity>());
const savedGroupWaits = registerWorkspaceCollection(new Map<string, { path: string; workspaceId: string; sessionId: string; turnId: string }>());
/**
 * @GOV
 * codes:    BR-AG-STATE-004-API-AG-AG-TURN-014
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-004
 * boundary: in=ResourceGroupId | out=RefreshedResourceGroup | does_not=own_db_truth | consumer=BR-AG-STATE-004
 */
export async function refreshSettledResourceGroup(diffId: string | undefined): Promise<void> {
  const diff = deStore.getSnapshot().diffs.find(diff => diff.diffId === diffId);
  for (const [requestId,wait] of savedGroupWaits) {
    const owner = decisionTurns.get(requestId);
    if (owner && wait.turnId === diff?.turnId && wait.path === diff.relPath) {
      await projectParkedCancellation(owner);
    }
  }
}
/**
 * @GOV
 * codes:    BR-AG-STATE-004-API-AG-AG-TURN-015
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-004
 * boundary: in=NoInput | out=ResumedResourceGroups | does_not=own_db_truth | consumer=BR-AG-STATE-004
 */
export async function resumeSavedResourceGroups(path: string | undefined): Promise<void> {
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  for (const [requestId, wait] of savedGroupWaits) {
    if (wait.path !== path || wait.workspaceId !== workspaceId
      || !decisionTurns.has(requestId) || decisionsInFlight.has(requestId)) continue;
    // Saving is an explicit user action. Backend still checks the original decision,
    // saved bundle, turn cancellation, all source baselines and a single effect lease.
    await resolveDecisionAndContinue(requestId, "confirm");
  }
}
/**
 * @GOV
 * codes:    BR-AG-STATE-004-API-AG-AG-TURN-016
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-004
 * boundary: in=ResourceGroupId | out=ContinuedResourceGroup | does_not=own_db_truth | consumer=BR-AG-STATE-004
 */
export async function continueSavedResourceGroup(requestId: string): Promise<string> {
  if (!savedGroupWaits.has(requestId) || !decisionTurns.has(requestId)) {
    throw new Error("原等待已结束或未在本进程恢复，不会重放操作；请先核对执行效果。");
  }
  const resolution=await resolveDecisionAndContinue(requestId,"confirm");
  return resolution.workspaceOperationReceipt?.final_status === "awaiting_content"
    ? "初始内容尚未保存；后续操作未执行。请先接受并保存新文件。"
    : "已核对原操作组；后续状态以原回合及执行回执为准。";
}
onBinderEvent("binder:diff-settled", detail => { void refreshSettledResourceGroup(detail?.diffId).catch(error => console.error("[ag-result] parked result query failed",error)); });
onBinderEvent("binder:doc-saved", detail => { void resumeSavedResourceGroups(detail?.path).catch(error => console.error("[ag-result] saved group continuation failed",error)); });
const decisionsInFlight = registerWorkspaceCollection(new Set<string>());
const decisionEffectUnknown = registerWorkspaceCollection(new Set<string>());
async function boundFailureDelivery<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new Error("原回合结果收束/补流等待超时；后端可能已提交，请核对历史，不会重发操作。")),2000);
    })]);
  } finally { if(timer!==undefined) clearTimeout(timer); }
}
const uid = () => `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function mergeReferencePayloads(...groups: ReferencePayload[][]): ReferencePayload[] {
  const seen = new Set<string>();
  const merged: ReferencePayload[] = [];
  for (const reference of groups.flat()) {
    const key = JSON.stringify(reference);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(reference);
  }
  return merged;
}




/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-API-AG-AG-TURN-001
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=NoInput | out=SessionsMetadataPersisted | does_not=own_db_truth | consumer=BR-AG-PERSIST-001
 */
export async function persistAgentSessionsMetadata(): Promise<void> {
  const { sessions, activeSessionId } = agStore.getSnapshot();
  const persistedSessions = sessions.filter((s) => !s.placeholder);
  if (!persistedSessions.length) return;
  await Promise.all(
    persistedSessions.map((s, index) =>
      dispatchCall("ag.save_session", {
        sessionId: s.id,
        title: s.title,
        mode: s.mode,
        archived: s.archived,
        openIndex: index,
        isActive: s.id === activeSessionId,
      }).catch((e) => console.error(`ag.save_session failed ${JSON.stringify(e)}`)),
    ),
  );
}

/** 后端 TurnEvent 派生 TaskRunProjectionV2 DTO。 */
export interface TaskStepDto {
  step_id: string;
  kind: string;
  label: string;
  status: TaskStepViewStatus;
  depends_on: string[];
  source_event_id: string;
  source_event_seq: number;
  result?: string | null;
}

export interface TaskRunDto {
  task_run_id: string;
  source_turn_ids: string[];
  through_seq: number;
  goal: string;
  status: TaskRunViewStatus;
  observed_steps: TaskStepDto[];
  waiting_on: string[];
  current_route_revision?: number | null;
  candidate_steps: TaskStepDto[];
  created_at: number;
  updated_at: number;
}

function projectTaskStep(step: TaskStepDto) {
  return {
    stepId: step.step_id,
    kind: step.kind,
    label: step.label,
    status: step.status,
    dependsOn: step.depends_on,
    sourceEventId: step.source_event_id,
    sourceEventSeq: step.source_event_seq,
    result: step.result ?? undefined,
  };
}

export interface UnresolvedEffectBlocker {
  workspaceId: string;
  sessionId: string;
  turnId: string;
  toolCallId: string;
  toolName: string;
  phase: string;
  failureCode?: string | null;
}

/** 列出阻塞当前 workspace 写入的未结算/效果未知能力（只读）。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-002-API-AG-AG-TURN-011
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-002
 * boundary: in=NoInput | out=UnresolvedEffectList | does_not=own_db_truth | consumer=BR-AG-STATE-002
 */
export async function listUnresolvedEffects(): Promise<UnresolvedEffectBlocker[]> {
  return dispatchCall<UnresolvedEffectBlocker[]>("ag.list_unresolved_effects", {});
}

/** 人工核对工作区后解除历史未结算阻塞；不重放任何操作。返回已解除数量。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-002-EFFECT-AG-AG-TURN-123
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-002
 * boundary: in=OptionalEffectKeys | out=AcknowledgedEffects | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-002
 */
export async function acknowledgeEffects(
  keys?: Array<{ sessionId: string; turnId: string; toolCallId: string }>,
): Promise<number> {
  const r = await dispatchCall<{ acknowledged: number }>("ag.acknowledge_effects", keys ? { keys } : {});
  return r.acknowledged;
}

/** 查询会话受限任务实例（SM-AG-04 状态/步骤，倒序）；映射为 TaskRunView 投影到 agStore。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-008-API-AG-AG-TURN-008
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-008
 * boundary: in=SessionId | out=TaskRunViewList | does_not=own_db_truth | consumer=BR-SYS-STATE-008
 */
export async function listSessionTaskRuns(sessionId: string): Promise<TaskRunView[]> {
  const runs = await dispatchCall<TaskRunDto[]>("ag.list_task_runs", { sessionId });
  return runs.map((r) => ({
    taskRunId: r.task_run_id,
    sourceTurnIds: r.source_turn_ids,
    throughSeq: r.through_seq,
    goal: r.goal,
    status: r.status,
    observedSteps: r.observed_steps.map(projectTaskStep),
    waitingOn: r.waiting_on,
    currentRouteRevision: r.current_route_revision ?? undefined,
    candidateSteps: r.candidate_steps.map(projectTaskStep),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

const taskRefreshInFlight = registerWorkspaceCollection(new Set<string>());
const taskRefreshPending = registerWorkspaceCollection(new Set<string>());

/**
 * 任务执行中合并刷新 TaskRun 与 TaskPlan（同一会话最多 1 个在途请求 + 1 次尾随补刷），
 * 避免等到 diff 生成或回合终态才显示顶部任务编排栏。
 */
function scheduleTaskProgressRefresh(sessionId: string): void {
  const originEpoch = currentWorkspaceEpoch();
  const originWorkspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  if (taskRefreshInFlight.has(sessionId)) {
    taskRefreshPending.add(sessionId);
    return;
  }
  taskRefreshInFlight.add(sessionId);
  void Promise.all([
    refreshSessionTaskRuns(sessionId),
    refreshSessionPlans(sessionId),
  ]).finally(() => {
    if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
    taskRefreshInFlight.delete(sessionId);
    if (taskRefreshPending.delete(sessionId)) {
      scheduleTaskProgressRefresh(sessionId);
    }
  });
}

/** 刷新会话 TaskRun 摘要（回合 done/error 后 + 历史恢复时；查询失败不阻塞，best-effort）。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TURN-120
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-008
 * boundary: in=SessionId | out=RefreshedTaskRuns | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-008
 */
export async function refreshSessionTaskRuns(sessionId: string): Promise<void> {
  const originEpoch = currentWorkspaceEpoch();
  const originWorkspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  try {
    const runs = await listSessionTaskRuns(sessionId);
    if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
    agStore.hydrateSessionTaskRuns(sessionId, runs);
  } catch {
    // 保持上次状态或空；不伪造进度（BR-SYS-STATE-008）。
  }
}



/** TaskRun 调度器（前端过渡版）：片段以 partial 结束且仍有 active TaskRun 时，
 * 自动以同一 TaskRun 开下一片段。用户对 DiffCard 的接受/保存不是触发条件；
 * 无新 diff/候选步骤时暂停，避免无进展循环。 */
async function maybeAutoContinueTask(
  sessionId: string,
  turnId: string,
  stopReason: string,
  relPath: string | null | undefined,
  originWorkspaceId: string,
): Promise<void> {
  if (stopReason !== "partial") return;
  const originEpoch = currentWorkspaceEpoch();
  if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
  const generation = autoContinueGeneration.get(sessionId) ?? 0;
  const readActive = () => agStore.getSnapshot().sessions
    .find((candidate) => candidate.id === sessionId)
    ?.taskRuns?.find((candidate) => candidate.status === "active");
  let run = readActive();
  if (!run) {
    await refreshSessionTaskRuns(sessionId);
    run = readActive();
  }
  if (
    !run
    || (autoContinueGeneration.get(sessionId) ?? 0) !== generation
    || clarifyingTurns.has(sessionId)
    || Boolean(agStore.getSnapshot().activeTurns[sessionId])
    || selectSessionTurnState(agStore.getSnapshot(), sessionId).blockedByDecision
    || !isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)
  ) {
    return;
  }
  const diffCount = deStore.getSnapshot().diffs.filter((candidate) => candidate.taskRunId === run.taskRunId).length;
  const signature = `${diffCount}:${run.observedSteps.length}:${run.candidateSteps.length}`;
  const previous = autoContinueProgress.get(run.taskRunId);
  if (previous === signature) {
    agStore.setCurrentAction({
      sessionId,
      turnId,
      action: "previewing",
      label: "任务没有新进展，已暂停；请检查结果或发送「继续」",
    });
    return;
  }
  autoContinueProgress.set(run.taskRunId, signature);
  await startTurn("继续完成当前任务中尚未完成的目标，不要重复已生成的批次或已创建的文件。中间批次仅用 1–2 句简述本批改动，无需重复提醒确认或盘点既有卡片。", {
    autoContinue: true,
    internalContinuation: true,
    targetSessionId: sessionId,
    targetWorkspaceId: originWorkspaceId,
    continuation: { taskRunId: run.taskRunId },
    mentions: relPath ? [relPath] : [],
  });
}

function resolvedDecisionPostProcessingError(cause: unknown, taskRunId: string) {
  const value = cause && typeof cause === "object"
    ? cause as { code?: unknown; message?: unknown }
    : null;
  return {
    code: typeof value?.code === "string" ? value.code : "AG_DECISION_POST_PROCESSING_FAILED",
    message: typeof value?.message === "string" ? value.message : String(cause),
    cause,
    decisionResolved: true as const,
    taskRunId,
  };
}

/** 任务级裁决（TERM-AG-017，三层分离）：confirm/cancel 后仍由原 AgentTurn 重新过 Gate，
 * TaskRun 只投影已发生的裁决与后续活动，不因裁决预先进入执行态。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-004-EFFECT-AG-AG-TURN-126
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-004
 * boundary: in=DecisionIdAndInput | out=ResolvedDecision | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-004
 */
export async function resolveDecision(
  requestId: string,
  outcome: "confirm" | "cancel",
  answer?: DecisionResolutionAnswer,
): Promise<{
  taskRunId: string;
  status: string;
  workspaceOperationReceipt?: WorkspaceOperationReceiptDto;
  createDocumentDiffId?: string;
  createdDocumentPath?: string;
}> {
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  const key = `${workspaceId ?? ""}:${requestId}`;
  if (decisionEffectUnknown.has(key)) {
    throw { code: "AG_DECISION_EFFECT_UNKNOWN", message: "原裁决效果待核对，禁止重复提交。请核对原回合执行效果。", retriable: false };
  }
  const deadlineAt = Date.now() + 30_000;
  const ownerSessionId = decisionTurns.get(requestId)?.sessionId
    ?? Object.values(agStore.getSnapshot().pendingDecisions)
      .find((decision) => decision.requestId === requestId)?.sessionId
    ?? activeSession(agStore.getSnapshot()).id;
  const assertDecisionContext = () => {
    if (decisionEffectUnknown.has(key) || Date.now() >= deadlineAt) {
      decisionEffectUnknown.add(key);
      throw {code: "AG_DECISION_TIMEOUT_EFFECT_UNKNOWN", message: "原裁决等待已结束，禁止迟到结果继续后续操作。", retriable: false};
    }
    if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId) {
      throw {code: "AG_DECISION_CONTEXT_CHANGED", message: "工作区已切换，原裁决不得在新工作区继续。"};
    }
  };
  const bounded = async <T>(work: Promise<T>, submitted: boolean): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          if (submitted) decisionEffectUnknown.add(key);
          reject({ code: submitted ? "AG_DECISION_TIMEOUT_EFFECT_UNKNOWN" : "AG_DECISION_PREPARATION_TIMEOUT",
            message: submitted ? "裁决等待超时；服务端可能仍在执行。请核对执行效果，不会自动继续或重发。" : "裁决前置准备超时；尚未提交裁决，请就绪后重新操作。", retriable: !submitted });
        }, Math.max(0, deadlineAt - Date.now()));
      })]);
    } finally { if (timer !== undefined) clearTimeout(timer); }
  };
  const pendingDecision = Object.values(agStore.getSnapshot().pendingDecisions)
    .find((decision) => decision.requestId === requestId) ?? null;
  const pendingPayload = pendingDecision?.requestId === requestId
    && pendingDecision.payload
    && typeof pendingDecision.payload === "object"
    ? pendingDecision.payload as Record<string, unknown>
    : null;
  if (outcome === "confirm" && typeof pendingPayload?.workspaceOperationPlanId === "string") {
    await bounded(flushOpenEditorSessionSnapshots(), false);
  }
  if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId) {
    throw { code: "AG_DECISION_CONTEXT_CHANGED", message: "工作区已切换，未提交原决策。" };
  }
  const result = await bounded(dispatchCall<{
    task_run_id: string;
    status: string;
    workspace_operation_receipt?: WorkspaceOperationReceiptDto | null;
    workspace_operation_items?: WorkspaceOperationItemDto[] | null;
    create_document_bundle?: CreateDocumentBundleDto | null;
    already_resolved?: boolean;
  }>("ag.resolve_decision", {
    requestId,
    outcome,
    ...(outcome === "confirm" && (answer?.selectedLabel?.trim() || answer?.freeformText?.trim())
      ? {
          answer: {
            ...(answer?.selectedLabel?.trim() ? { selectedLabel: answer.selectedLabel.trim() } : {}),
            ...(answer?.freeformText?.trim() ? { freeformText: answer.freeformText.trim() } : {}),
          },
        }
      : {}),
  }), true);
  try {
    if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId) {
      throw { code: "AG_DECISION_CONTEXT_CHANGED", message: "原决策已提交，但工作区已切换；未在新工作区继续或投影回执，请返回原工作区核查。" };
    }
    let createDocumentDiffId: string | undefined;
    let createdDocumentPath: string | undefined;
    if (result.workspace_operation_receipt) await bounded(loadDocs(), true);
    assertDecisionContext();
    for (const diffId of result.workspace_operation_receipt?.invalidated_diff_ids ?? []) {
      deStore.expireLocal(diffId, {
        expiredReason: "document_revision_advanced",
        errorCode: "resource_baseline_changed",
      });
    }
    if (result.workspace_operation_items) {
      const completed = new Set(
        result.workspace_operation_receipt?.item_receipts
          .filter((receipt) => receipt.status === "completed")
          .map((receipt) => receipt.item_id) ?? [],
      );
      for (const receipt of result.workspace_operation_receipt?.compensation_receipts ?? []) {
        if (receipt.status === "compensated") completed.delete(receipt.item_id);
      }
      const effectiveItems = result.workspace_operation_items.filter((item) => completed.has(item.item_id));
      createdDocumentPath = effectiveItems.find(
        (item) => item.kind === "create_document" && item.resource_kind === "file" && Boolean(item.target_rel_path),
      )?.target_rel_path ?? undefined;
      agStore.reconcileResourceReferences(effectiveItems);
      await bounded(reconcileWorkspaceOperationTabs(
        effectiveItems,
        Boolean(result.create_document_bundle),
        assertDecisionContext,
      ), true);
    }
    if (result.create_document_bundle) {
      createDocumentDiffId = await bounded(projectCreateDocumentBundle(result.create_document_bundle, ownerSessionId, assertDecisionContext), true);
    }
    assertDecisionContext();
    return {
      taskRunId: result.task_run_id,
      status: result.status,
      workspaceOperationReceipt: result.workspace_operation_receipt ?? undefined,
      createDocumentDiffId,
      createdDocumentPath,
    };
  } catch (cause) {
    throw resolvedDecisionPostProcessingError(cause, result.task_run_id);
  }
}

interface CreateDocumentBundleDto {
  plan_id: string;
  target: { rel_path: string };
  status: string;
}

interface WorkspaceOperationItemDto {
  item_id: string;
  seq: number;
  kind: "create_document" | "create_folder" | "rename_resource" | "move_resource" | "delete_resource" | "restore_resource" | "discard_created_resource";
  source_rel_path?: string | null;
  target_rel_path?: string | null;
  resource_kind: "file" | "folder";
}

async function reconcileWorkspaceOperationTabs(
  items: WorkspaceOperationItemDto[],
  hasCreateBundle: boolean,
  assertContext: () => void,
): Promise<void> {
  for (const item of [...items].sort((left, right) => left.seq - right.seq)) {
    assertContext();
    const source = item.source_rel_path ?? "";
    const target = item.target_rel_path ?? "";
    const matchingTabs = tabsStore.getSnapshot().tabs.filter((tab) => (
      tab.kind === "doc"
      && source
      && (tab.path === source || (item.resource_kind === "folder" && tab.path.startsWith(`${source}/`)))
    ));
    if (item.kind === "delete_resource" || item.kind === "discard_created_resource") {
      for (const tab of matchingTabs) tabsStore.close(tab.id, { force: true });
      continue;
    }
    if (item.kind === "rename_resource" || item.kind === "move_resource") {
      const reopenTargets = matchingTabs.map((tab) => (
        item.resource_kind === "folder"
          ? `${target}${tab.path.slice(source.length)}`
          : target
      ));
      for (const tab of matchingTabs) tabsStore.close(tab.id, { force: true });
      for (const relPath of reopenTargets) {
        assertContext();
        tabsStore.openDoc(relPath);
        await openDocument(relPath);
      }
      continue;
    }
    if (item.kind === "create_document" && target && !hasCreateBundle) {
      tabsStore.openDoc(target);
      await openDocument(target);
    }
  }
}

interface CreateDocumentProjectionResult {
  diff_id?: string;
  task_run_id?: string;
  source_turn_id?: string;
  already_projected?: boolean;
  projection_failed_compensated?: boolean;
  error?: unknown;
  projection?: DiffProjectionDto;
}

async function projectCreateDocumentBundle(bundle: CreateDocumentBundleDto, ownerSessionId: string, assertContext: () => void): Promise<string | undefined> {
  assertContext();
  const relPath = bundle.target.rel_path;
  tabsStore.openDoc(relPath);
  try {
    await openDocument(relPath);
  } catch (openError) {
    assertContext();
    console.error("[create-document-trace]", {
      phase: "open_document",
      planId: bundle.plan_id,
      relPath,
      error: openError,
    });
    try {
      await dispatchCall("ws.compensate_create_document_open_failure", { planId: bundle.plan_id });
      const tab = tabsStore.getSnapshot().tabs.find((candidate) => candidate.kind === "doc" && candidate.path === relPath);
      if (tab) tabsStore.close(tab.id, { force: true });
      await loadDocs();
    } catch (compensationError) {
      throw {
        code: "WS_CREATE_BUNDLE_PARTIAL_FAILED",
        message: `新文档已创建但编辑器打开失败，自动补偿也失败：${String(compensationError)}`,
        cause: openError,
      };
    }
    throw { code: "ED_CREATE_BUNDLE_OPEN_FAILED_COMPENSATED", message: "新文档打开失败，已安全撤销创建", cause: openError };
  }
  assertContext();
  const session = edStore.getSnapshot().sessions[relPath];
  if (!session || session.content === null) {
    throw { code: "ED_CREATE_BUNDLE_SESSION_MISSING", message: "新文档已创建，但编辑器未建立 LogicalState" };
  }
  let projected: CreateDocumentProjectionResult;
  try {
    projected = await dispatchCall<CreateDocumentProjectionResult>("ws.project_create_document_bundle", {
      planId: bundle.plan_id,
      sessionId: ownerSessionId,
      relPath,
      beforeSnapshot: session.content,
      baseSessionVersion: session.sessionVersion,
      baseContentHash: session.contentHash,
    });
  } catch (projectionError) {
    assertContext();
    console.error("[create-document-trace]", {
      phase: "project_initial_content",
      planId: bundle.plan_id,
      relPath,
      error: projectionError,
    });
    try {
      await dispatchCall("ws.compensate_create_document_projection_preflight_failure", {
        planId: bundle.plan_id,
      });
      const tab = tabsStore.getSnapshot().tabs.find((candidate) => candidate.kind === "doc" && candidate.path === relPath);
      if (tab) tabsStore.close(tab.id, { force: true });
      await loadDocs();
    } catch (compensationError) {
      throw {
        code: "WS_CREATE_BUNDLE_PARTIAL_FAILED",
        message: `初始内容投影失败，自动补偿也失败：${String(compensationError)}`,
        cause: projectionError,
      };
    }
    throw { code: "WS_CREATE_BUNDLE_PROJECTION_FAILED_COMPENSATED", message: "初始内容投影失败，已安全撤销创建", cause: projectionError };
  }
  assertContext();
  if (projected.projection_failed_compensated) {
    const tab = tabsStore.getSnapshot().tabs.find((candidate) => (
      candidate.kind === "doc" && candidate.path === relPath
    ));
    if (tab) tabsStore.close(tab.id, { force: true });
    await loadDocs();
    throw {
      code: "WS_CREATE_BUNDLE_PROJECTION_FAILED_COMPENSATED",
      message: "初始内容投影失败，已安全撤销创建",
      cause: projected.error,
    };
  }
  if (!projected.diff_id) {
    throw { code: "WS_CREATE_BUNDLE_DIFF_MISSING", message: "新文档初始内容未生成可审阅 Diff" };
  }
  if (projected.already_projected || !projected.projection) return projected.diff_id;
  const projection = projected.projection;
  const logicalAfter = session.editFormat === "markdown"
    ? (() => {
        const parsed = parseMarkdownForEditing(projection.after_text);
        if (!parsed.ok) return projection.after_text;
        edStore.setContentFormat(relPath, "html");
        return parsed.html;
      })()
    : projection.after_text;
  deStore.addDiff({
    diffId: projected.diff_id,
    sessionId: ownerSessionId,
    turnId: projected.source_turn_id,
    taskRunId: projected.task_run_id,
    anchorMessageId: agStore.getSnapshot().sessions.find(candidate => candidate.id === ownerSessionId)
      ?.messages.find(message => message.role === "assistant" && message.turnId === projected.source_turn_id)?.id,
    createdAt: Date.now(),
    blockId: "",
    blockIndex: null,
    relPath,
    locationLabel: projection.location_label,
    patchKind: "replace_document",
    draftMode: "current_editor",
    snapshotSource: projection.snapshot_source,
    baseSessionVersion: projection.base_session_version ?? session.sessionVersion,
    baseContentHash: projection.base_content_hash ?? session.contentHash,
    previewContinuationRequired: true,
    title: `AI 建议新建 ${relPath}`,
    before: projection.before_text,
    // 初始内容是完整文档载荷，不能按块内文本清洗，否则标题、段落和列表结构会丢失。
    after: logicalAfter,
    state: "pending",
    draftPreviewState: "queued",
    readonly: false,
  });
  const anchor = deStore.getSnapshot().diffs.find(diff => diff.diffId === projected.diff_id)?.anchorMessageId;
  if (anchor) agStore.addDiffSegment(ownerSessionId, anchor, projected.diff_id);
  return projected.diff_id;
}

/**
 * @GOV
 * codes:    BR-AG-STATE-004-EFFECT-AG-AG-TURN-127
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-004
 * boundary: in=FailedPreviewCreation | out=CompensatedPreviewState | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-004
 */
export async function compensateCreateDocumentPreviewFailure(diffId: string): Promise<boolean> {
  const diff = deStore.getSnapshot().diffs.find((candidate) => candidate.diffId === diffId);
  const session = diff?.relPath ? edStore.getSnapshot().sessions[diff.relPath] : undefined;
  if (!diff || !session) return false;
  try {
    const result = await dispatchCall<{ compensated?: boolean; not_create_bundle?: boolean }>(
      "ws.compensate_create_document_preview_failure",
      {
        diffId,
        logicalSessionVersion: session.sessionVersion,
        logicalContentHash: session.contentHash,
      },
    );
    if (!result.compensated) return false;
    const tab = tabsStore.getSnapshot().tabs.find((candidate) => candidate.kind === "doc" && candidate.path === diff.relPath);
    if (tab) tabsStore.close(tab.id, { force: true });
    await loadDocs();
    deStore.expireLocal(diffId, {
      expiredReason: "apply_replace_failed",
      errorCode: "WS_CREATE_BUNDLE_PREVIEW_FAILED_COMPENSATED",
    });
    emitBinderEvent("binder:diff-settled", { diffId });
    return true;
  } catch (error) {
    console.error("[workspace-operation] create document preview compensation failed", error);
    return false;
  }
}

export interface WorkspaceOperationItemReceiptDto {
  item_id: string;
  seq: number;
  status: "attempted" | "completed" | "compensated" | "failed";
  error_code?: string | null;
  error_message?: string | null;
}

export interface WorkspaceOperationReceiptDto {
  operation_id: string;
  plan_id: string;
  final_status:
    | "completed"
    | "awaiting_content"
    | "failed_compensated"
    | "partial_failed"
    | "expired"
    | "interrupted";
  item_receipts: WorkspaceOperationItemReceiptDto[];
  compensation_receipts: WorkspaceOperationItemReceiptDto[];
  entry_id?: string | null;
  invalidated_diff_ids?: string[];
}

const PREVIEW_ACK_DEADLINE_MS = 15_000;
const previewAckEffectUnknown = registerWorkspaceCollection(new Set<string>());
const previewAckInFlight = registerWorkspaceCollection(new Set<string>());
const resumedTaskRunIds = registerWorkspaceCollection(new Set<string>());
const autoContinueProgress = registerWorkspaceCollection(new Map<string, string>());

function isSupersededBySiblingPreview(
  diff: { diffId: string; sessionId?: string; taskRunId?: string; turnId?: string; relPath?: string },
  currentContent: string | null | undefined,
): boolean {
  if (currentContent === null || currentContent === undefined) return false;
  return deStore.getSnapshot().diffs.some(
    (candidate) =>
      candidate.diffId !== diff.diffId
      && candidate.state === "pending"
      && candidate.draftApplied
      && candidate.sessionId === diff.sessionId
      && candidate.taskRunId === diff.taskRunId
      && candidate.turnId === diff.turnId
      && candidate.relPath === diff.relPath
      && candidate.draftAfterContent === currentContent,
  );
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TURN-006, BR-AG-DATA-001-EFFECT-AG-AG-TURN-006
 * type:     EFFECT
 * chain:    AG-TURN, DE-DIFF, ED-EDIT
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-001
 * term_ref: TERM-AG-015, TERM-ED-008
 * boundary: in=AppliedDiffCardAndCurrentLogicalStateSnapshot | out=PreviewAckTechnicalFact(noTaskStartNoTaskResumeNoDiffAcceptNoDiskWrite) | consumer=BR-AG-DATA-001,BR-SYS-STATE-008
 */
/** 只有 ED/DE 已成功标记 draftApplied 后才回报 PreviewAck。
 * 它只记录“编辑器已把预览写入当前 LogicalState”的技术事实；不启动/恢复 TaskRun，
 * 不改变接受/保存状态。任务是否继续由 TaskRun 调度器按 partial/剩余工作决定。 */
export async function acknowledgePreview(diffId: string): Promise<void> {
  if (previewAckInFlight.has(diffId) || previewAckEffectUnknown.has(diffId)) return;
  const diff = deStore.getSnapshot().diffs.find((candidate) => candidate.diffId === diffId);
  if (
    !diff?.previewContinuationRequired
    || !diff.draftApplied
    || diff.state !== "pending"
    || !diff.taskRunId
    || !diff.turnId
    || !diff.sessionId
    || !diff.relPath
  ) return;
  const session = edStore.getSnapshot().sessions[diff.relPath];
  if (!session || session.content === null) return;
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  if (!workspaceId) return;
  const action = {
    sessionId: diff.sessionId,
    turnId: diff.turnId ?? "pending",
    action: "previewing" as const,
    label: "已应用预览，正在校验最新文档状态",
  };
  previewAckInFlight.add(diffId);
  try {
    agStore.setCurrentAction(action);
    if (diff.draftAfterContent !== undefined && session.content !== diff.draftAfterContent) {
      if (isSupersededBySiblingPreview(diff, session.content)) {
        return;
      }
      await dispatchCall("de.expire_diff", { diffId, reason: "ED_DRAFT_BASE_ADVANCED" });
      if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId === workspaceId) {
        deStore.expireLocal(diffId, { expiredReason: "document_revision_advanced", errorCode: "ED_DRAFT_BASE_ADVANCED" });
      }
      throw new Error("AG_PREVIEW_CONTINUATION_STALE：预览基线已变化，未继续执行。");
    }
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const receipt = await Promise.race([
      invoke<{ task_run_id: string; ready: boolean; awaiting_save?: boolean }>("ag_ack_preview", {
        taskRunId: diff.taskRunId,
        sessionId: diff.sessionId,
        turnId: diff.turnId ?? "pending",
        diffId,
        relPath: diff.relPath,
        sessionVersion: session.sessionVersion,
        contentHash: session.contentHash,
      }),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject({
          code: "AG_PREVIEW_ACK_TIMEOUT_EFFECT_UNKNOWN",
          message: "预览回执在 15 秒内未返回；服务端可能已提交。已停止自动继续及本进程内重复确认，请核对任务状态后再决定下一步。",
        }), PREVIEW_ACK_DEADLINE_MS);
      }),
    ]).finally(() => { if (deadline !== undefined) clearTimeout(deadline); });
    const current = edStore.getSnapshot().sessions[diff.relPath];
    const currentDiff = deStore.getSnapshot().diffs.find((candidate) => candidate.diffId === diffId);
    if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId) {
      throw new Error("AG_PREVIEW_CONTEXT_CHANGED：工作区已切换，未继续执行。");
    }
    if (!receipt?.ready || receipt.task_run_id !== diff.taskRunId) {
      throw new Error("AG_PREVIEW_ACK_INVALID：预览回执不匹配，未继续执行。");
    }
    if (currentDiff?.state !== "pending" || !currentDiff.draftApplied
      || currentDiff.sessionId !== diff.sessionId || currentDiff.taskRunId !== diff.taskRunId
      || currentDiff.turnId !== diff.turnId || currentDiff.relPath !== diff.relPath) {
      throw new Error("AG_PREVIEW_CONTINUATION_STALE：文档或修改状态已变化，未继续执行。");
    }
    if (current?.sessionVersion !== session.sessionVersion || current?.contentHash !== session.contentHash) {
      if (isSupersededBySiblingPreview(diff, current?.content)) {
        return;
      }
      throw new Error("AG_PREVIEW_CONTINUATION_STALE：文档或修改状态已变化，未继续执行。");
    }
    if (closeStore.getSnapshot().phase !== "idle") {
      throw new Error("AG_PREVIEW_CLOSE_PENDING：应用正在关闭，未继续执行。");
    }
    // 预览回执只是技术事实：编辑器已把预览写入当前 LogicalState。
    // 它不启动、不恢复、不停止 TaskRun；任务是否继续由 TaskRun 调度器决定。
    agStore.setCurrentAction({
      ...action,
      action: "previewing",
      label: "预览已应用；任务将继续由任务调度器推进",
    });
  } catch (error) {
    // 不自动重试：传输失败不能证明服务端未提交。错误仅投影到仍存在的原工作区会话。
    if ((error as { code?: string })?.code === "AG_PREVIEW_ACK_TIMEOUT_EFFECT_UNKNOWN") {
      previewAckEffectUnknown.add(diffId);
    }
    console.error("[ag-preview] continuation acknowledgement rejected", error);
    if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId === workspaceId
      && agStore.getSnapshot().sessions.some((candidate) => candidate.id === diff.sessionId)) {
      const failure = error as { code?: string; message?: string };
      agStore.pushMessage(diff.sessionId, {
        id: `preview-error-${diffId}-${Date.now()}`,
        role: "assistant",
        content: `预览继续未完成；不代表修改已接受或文件已保存。${failure?.code ? `[${failure.code}] ` : ""}${failure?.message ?? String(error)}`,
        error: true,
      });
    }
  } finally {
    agStore.clearCurrentAction(action);
    previewAckInFlight.delete(diffId);
  }
}

/**
 * @GOV
 * codes: BR-SYS-STATE-007-EFFECT-AG-AG-TURN-060, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-060
 * type: EFFECT
 * chain: AG-TURN, IPC-CALL
 * rules: BR-SYS-STATE-007, BR-SYS-STATE-008
 * term_ref: TERM-AG-017, TERM-AG-001
 * boundary: in=DecisionRequestIdAndUserOutcome | out=SingleInFlightResolutionAndIdentityBoundAgentTurnContinuation | does_not=grantPermissionOrFabricateHistoricalTurn | consumer=BR-SYS-STATE-007,BR-SYS-STATE-008
 */
export interface DecisionResolutionAnswer {
  selectedLabel?: string;
  freeformText?: string;
}

/**
 * 将已成功的裁决投影为用户决策回执片段（TERM-AG-011 · AG-DECISION-RECEIPT-01）：
 * 只写 assistantMessage.segments 展示缓存，同一 requestId 幂等；不新增 role=user 消息，
 * 不把回执拼进 prompt/history。锚点缺失（原回合未在本进程恢复）时跳过，不伪造记录。
 */
function projectDecisionReceipt(
  requestId: string,
  outcome: "confirm" | "cancel",
  decisionTurn: DecisionTurnIdentity | undefined,
  pending: PendingDecisionView | null,
  answer: DecisionResolutionAnswer | undefined,
): void {
  if (!decisionTurn) return;
  const payload = pending?.payload && typeof pending.payload === "object"
    ? pending.payload as Record<string, unknown>
    : null;
  const questionPayload = payload?.questionPayload && typeof payload.questionPayload === "object"
    ? payload.questionPayload as Record<string, unknown>
    : null;
  const question = typeof questionPayload?.question === "string" && questionPayload.question.trim()
    ? questionPayload.question.trim()
    : undefined;
  const summary = typeof payload?.summary === "string" && payload.summary.trim()
    ? payload.summary.trim()
    : undefined;
  const selectedLabel = outcome === "confirm" && answer?.selectedLabel?.trim()
    ? answer.selectedLabel.trim()
    : undefined;
  const freeformText = outcome === "confirm" && answer?.freeformText?.trim()
    ? answer.freeformText.trim()
    : undefined;
  agStore.addDecisionSegment(decisionTurn.sessionId, decisionTurn.assistantMessageId, {
    requestId,
    outcome,
    ...(question ? { question } : {}),
    ...(selectedLabel ? { selectedLabel } : {}),
    ...(freeformText ? { freeformText } : {}),
    ...(summary ? { summary } : {}),
    ...(pending?.kind ? { decisionKind: pending.kind } : {}),
  });
}

/**
 * @GOV
 * codes:    BR-AG-STATE-004-API-AG-AG-TURN-013
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-004
 * boundary: in=DecisionIdAndInput | out=ContinuedTurn | does_not=own_db_truth | consumer=BR-AG-STATE-004
 */
export async function resolveDecisionAndContinue(
  requestId: string,
  outcome: "confirm" | "cancel",
  answer?: DecisionResolutionAnswer,
): Promise<Awaited<ReturnType<typeof resolveDecision>>> {
  if (decisionsInFlight.has(requestId)) {
    throw { code: "AG_DECISION_IN_FLIGHT", message: "该决策正在提交，请等待结果。" };
  }
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  const pending = Object.values(agStore.getSnapshot().pendingDecisions)
    .find((decision) => decision.requestId === requestId) ?? null;
  const decisionTurn = decisionTurns.get(requestId);
  if (decisionTurn && decisionTurn.workspaceId !== workspaceId) {
    throw { code: "AG_DECISION_CONTEXT_CHANGED", message: "请返回该决策所属工作区后操作。" };
  }
  decisionsInFlight.add(requestId);
  devTrace("FE", "INFO", "fe.decision_submit", `outcome=${outcome}`, {
    traceId: decisionTurn?.turnId,
    sessionId: decisionTurn?.sessionId,
    meta: { requestId, outcome },
  });
  let resolvedTaskRunId: string | undefined;
  try {
    const resolution = await resolveDecision(requestId, outcome, answer);
    resolvedTaskRunId = resolution.taskRunId;
    projectDecisionReceipt(requestId, outcome, decisionTurn, pending, answer);
    if (decisionTurn && outcome === "confirm" && pending?.requestId === requestId && pending.kind === "scope") {
      const payload = pending.payload && typeof pending.payload === "object"
        ? pending.payload as Record<string, unknown>
        : null;
      const rawTargets = payload?.targetPaths ?? payload?.target_paths;
      const scopeDocx = Array.isArray(rawTargets)
        ? rawTargets.find((item): item is string => typeof item === "string" && item.toLowerCase().endsWith(".docx"))
        : undefined;
      if (scopeDocx && edStore.getSnapshot().openPath !== scopeDocx) {
        try {
          const hadSession = Boolean(edStore.getSnapshot().sessions[scopeDocx]);
          tabsStore.openDoc(scopeDocx);
          if (!hadSession) await openDocument(scopeDocx);
          else edStore.setActivePath(scopeDocx);
        } catch (openError) {
          console.warn("[ag-decision] scope target auto-open failed", scopeDocx, openError);
        }
      }
      const edAfterScope = edStore.getSnapshot();
      if (edAfterScope.openPath) {
        decisionTurn.activeTarget = {
          relPath: edAfterScope.openPath,
          loadSeq: edAfterScope.loadSeq,
          editFormat: edAfterScope.editFormat,
          contentFormat: edAfterScope.contentFormat,
        };
      }
    }
    if (decisionTurn && (resolution.createDocumentDiffId || resolution.createdDocumentPath)) {
      const edAfterCreate = edStore.getSnapshot();
      const targetPath = resolution.createdDocumentPath;
      if (targetPath && edAfterCreate.openPath === targetPath) {
        decisionTurn.activeTarget = {
          relPath: edAfterCreate.openPath,
          loadSeq: edAfterCreate.loadSeq,
          editFormat: edAfterCreate.editFormat,
          contentFormat: edAfterCreate.contentFormat,
        };
      } else if (targetPath && edAfterCreate.sessions[targetPath]) {
        const targetSession = edAfterCreate.sessions[targetPath];
        decisionTurn.activeTarget = {
          relPath: targetPath,
          loadSeq: edAfterCreate.loadSeq,
          editFormat: targetSession.editFormat,
          contentFormat: targetSession.contentFormat,
        };
      } else if (edAfterCreate.openPath) {
        decisionTurn.activeTarget = {
          relPath: edAfterCreate.openPath,
          loadSeq: edAfterCreate.loadSeq,
          editFormat: edAfterCreate.editFormat,
          contentFormat: edAfterCreate.contentFormat,
        };
      }
    }
    const livePending = Object.values(agStore.getSnapshot().pendingDecisions)
      .find((candidate) => candidate.requestId === requestId);
    if (livePending) agStore.clearPendingDecision(livePending);
    savedGroupWaits.delete(requestId);
    if (decisionTurn) agStore.setResourceSaveWait(decisionTurn.sessionId, decisionTurn.assistantMessageId);
    if (decisionTurn && resolution.workspaceOperationReceipt && !["completed","awaiting_content"].includes(resolution.workspaceOperationReceipt.final_status)) {
      await projectParkedCancellation(decisionTurn);
      return resolution;
    }
    if (
      decisionTurn
      && decisionTurns.get(requestId) === decisionTurn
      && agStore.getSnapshot().sessions.some((session) => session.id === decisionTurn.sessionId)
      && (resolution.status === "waiting" || resolution.status === "cancelled")
    ) {
      if (closeStore.getSnapshot().phase !== "idle") {
        await invoke("ag_cancel_turn", {
          sessionId: decisionTurn.sessionId,
          turnId: decisionTurn.turnId,
        });
        await projectParkedCancellation(decisionTurn);
        return resolution;
      }
      // 澄清答案随裁决回执（decision-result-v2.answer）回传，不再拼进新回合的 prompt，
      // 避免与原回合恢复路径产生两份互相矛盾的「已选方案」。
      await startTurn(decisionTurn.prompt, {
        autoContinue: true,
        continuation: { taskRunId: resolution.taskRunId, decisionRequestId: requestId },
      });
    }
    return resolution;
  } catch (cause) {
    const error = resolvedTaskRunId ? resolvedDecisionPostProcessingError(cause, resolvedTaskRunId) : cause;
    const failureCode=(error as {code?:string})?.code;
    let originalInteractionSettled=false;
    if (decisionTurn && ((error as {decisionResolved?:boolean})?.decisionResolved || failureCode === "AG_DECISION_TIMEOUT_EFFECT_UNKNOWN")) {
      try {
        const notice=await boundFailureDelivery(dispatchCall<{settled?:boolean;already_terminal?:boolean}>("ag.finish_operation_interaction",{
          workspaceId:decisionTurn.workspaceId,sessionId:decisionTurn.sessionId,turnId:decisionTurn.turnId,requestId,
          code:failureCode === "AG_DECISION_CONTEXT_CHANGED" || failureCode === "AG_DECISION_TIMEOUT_EFFECT_UNKNOWN" ? failureCode : "AG_DECISION_POSTPROCESSING_FAILED",
        }));
        originalInteractionSettled=notice?.settled===true || notice?.already_terminal===true;
      } catch (settlementError) { console.error("[ag-result] original interaction settlement unavailable",settlementError); }
    }
    if (decisionTurn && ((error as { decisionResolved?: boolean })?.decisionResolved || originalInteractionSettled)) {
      await boundFailureDelivery(projectParkedCancellation(decisionTurn)).catch(settlementError => { console.error("[ag-result] original interaction replay unavailable",settlementError); return false; });
      if (resolvedTaskRunId) {
        const session = agStore.getSnapshot().sessions.find((candidate) => candidate.id === decisionTurn.sessionId);
        if (session?.taskRuns?.some((run) => run.taskRunId === resolvedTaskRunId && run.status === "waiting")) {
          agStore.hydrateSessionTaskRuns(
            decisionTurn.sessionId,
            session.taskRuns.map((run) => (
              run.taskRunId === resolvedTaskRunId && run.status === "waiting"
                ? { ...run, status: "interrupted", waitingReason: null }
                : run
            )),
          );
        }
      }
    }
    if ((error as { decisionResolved?: boolean })?.decisionResolved && pending?.requestId === requestId) {
      agStore.clearPendingDecision(pending);
    }
    throw error;
  } finally {
    decisionsInFlight.delete(requestId);
  }
}

interface TaskPlanStepDto {
  step_id: string;
  kind: string;
  label: string;
  status: TaskStepViewStatus;
  depends_on: string[];
  source_event_id: string;
  source_event_seq: number;
  result?: string | null;
}

interface TaskPlanDto {
  plan_id: string;
  task_run_id: string;
  through_seq: number;
  route_revision: number;
  summary: string;
  candidate_steps: TaskPlanStepDto[];
}

/** 按 task_run_id 查询当前 route revision 的 TaskPlan 只读投影。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-008-API-AG-AG-TURN-009
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-008
 * boundary: in=TaskRunId | out=TaskPlanViewList | does_not=own_db_truth | consumer=BR-SYS-STATE-008
 */
export async function listPlansByRun(taskRunId: string): Promise<TaskPlanView[]> {
  const plans = await dispatchCall<TaskPlanDto[]>("ag.list_plans", { taskRunId });
  return plans.map((p) => ({
    planId: p.plan_id,
    taskRunId: p.task_run_id,
    throughSeq: p.through_seq,
    routeRevision: p.route_revision,
    summary: p.summary,
    candidateSteps: p.candidate_steps.map(projectTaskStep),
  }));
}

/** AG-1.0-TASKRUN-REWORK-INTENT-01：刷新会话任务计划（回合 done/error 后；查询失败不阻塞，best-effort）。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TURN-121
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-008
 * boundary: in=SessionId | out=RefreshedSessionPlans | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-008
 */
export async function refreshSessionPlans(sessionId: string): Promise<void> {
  const originEpoch = currentWorkspaceEpoch();
  const originWorkspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  try {
    const runs = await listSessionTaskRuns(sessionId);
    if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
    const latest = runs[0];
    if (latest) {
      const plans = await listPlansByRun(latest.taskRunId);
      if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
      agStore.hydrateSessionPlans(sessionId, plans);
    }
  } catch {
    // 保持上次状态；不伪造计划（BR-SYS-STATE-008）。
  }
}

const hydratingSessions = registerWorkspaceCollection(new Map<string, Promise<void>>());
const TURN_EVENT_HYDRATION_CONCURRENCY = 6;

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-122
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SessionId | out=EnsuredSessionTurns | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function ensureAgentSessionTurns(sessionId: string): Promise<void> {
  const existing = hydratingSessions.get(sessionId);
  if (existing) return existing;
  const originEpoch = currentWorkspaceEpoch();
  const originWorkspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  const isCurrent = () => isWorkspaceScopeCurrent(originWorkspaceId, originEpoch);
  const run = (async () => {
    const session = agStore.getSnapshot().sessions.find((s) => s.id === sessionId);
    if (!session || session.turnsLoaded) return;
    const persistedTurns = await dispatchCall<AgentTurnDto[]>("ag.list_turns", { sessionId });
    if (!isCurrent()) return;
    const turns = persistedTurns.map(toCurrentTurnProjection);
    const recoveredByTurn = new Map<string, AgTurnEvent[]>();
    // 有界并发拉取回合事件，消除长会话历史水合的 N+1 串行 IPC 瀑布。
    for (let i = 0; i < turns.length; i += TURN_EVENT_HYDRATION_CONCURRENCY) {
      const batch = turns.slice(i, i + TURN_EVENT_HYDRATION_CONCURRENCY);
      const batchResults = await Promise.all(
        batch.map((turn) =>
          listTurnEvents(turn.turn_id, 0).catch((error) => {
            console.error("ag.list_turn_events history recovery failed", turn.turn_id, error);
            return [] as AgTurnEvent[];
          }),
        ),
      );
      if (!isCurrent()) return;
      batch.forEach((turn, idx) => {
        const recovered = batchResults[idx];
        const safe: AgTurnEvent[] = [];
        let seq = 0;
        let terminal = false;
        for (const event of [...(Array.isArray(recovered) ? recovered : [])].sort((a, b) => a.seq - b.seq)) {
          if (terminal || event.turnId !== turn.turn_id || !Number.isSafeInteger(event.seq) || event.seq <= seq) continue;
          seq = event.seq;
          safe.push(event);
          terminal = event.type === "done" || event.type === "error";
        }
        recoveredByTurn.set(turn.turn_id, safe);
        const previous = turn.payload.assistantMessage;
        const isTerminalStatus = terminal || turn.status !== "draft";
        const doneUsage = safe.find(
          (event): event is Extract<AgTurnEvent, { type: "done" }> =>
            event.type === "done" && Boolean(event.usage),
        )?.usage;
        if (!previous?.content || previous.error) {
          const body = safe
            .filter((event): event is Extract<AgTurnEvent, { type: "chunk" | "clarification_required" }> =>
              event.type === "chunk" || event.type === "clarification_required")
            .map((event) => event.text)
            .join("");
          if (body) {
            turn.payload.assistantMessage = {
              id: previous?.id ?? `hist-${turn.turn_id}-body`,
              role: "assistant",
              content: body,
              streaming: false,
              error: false,
              ...(turn.internal_continuation ? { internalContinuation: true } : {}),
              ...(doneUsage ? { usage: doneUsage } : {}),
            };
          }
        } else if (doneUsage && !turn.payload.assistantMessage?.usage && turn.payload.assistantMessage) {
          turn.payload.assistantMessage = {
            ...turn.payload.assistantMessage,
            usage: doneUsage,
          };
        }
        if (!turn.payload.toolSummaries.length) {
          const replayedTools: AgentTurnPayloadV2["toolSummaries"] = [];
          const indexById = new Map<string, number>();
          const anchorId = turn.payload.assistantMessage?.id;
          for (const event of safe) {
            if (event.type === "tool_request") {
              const p = typeof event.params === "object" && event.params ? JSON.stringify(event.params) : "";
              const inputSummary = p && p !== "{}" ? p.slice(0, 80) : undefined;
              indexById.set(event.toolCallId, replayedTools.length);
              replayedTools.push({
                id: event.toolCallId,
                name: event.toolName,
                inputSummary,
                state: isTerminalStatus ? "skipped" : "executing",
                anchorMessageId: anchorId,
              });
            } else if (event.type === "tool_result") {
              const idx = indexById.get(event.toolCallId);
              const rawResult = (event.result ?? "").toString();
              const resultText = rawResult.slice(0, 80);
              if (idx !== undefined) {
                const toolName = replayedTools[idx].name;
                const deliverables = toolName === "present_deliverables"
                  ? (parseDeliverablesResult(rawResult) ?? undefined)
                  : undefined;
                const interactiveCard = toolName === "invoke_action"
                  ? (parseInteractiveCardResult(rawResult) ?? undefined)
                  : undefined;
                replayedTools[idx] = {
                  ...replayedTools[idx],
                  state: event.success ? "done" : "failed",
                  resultSummary: resultText || replayedTools[idx].inputSummary,
                  deliverables,
                  interactiveCard,
                };
              }
            }
          }
          if (replayedTools.length) {
            turn.payload.toolSummaries = replayedTools;
          }
        }
      });
    }
    const projected = projectTurns(turns);
    await hydrateDiffRefsForTurns(turns, isCurrent);
    if (!isCurrent()) return;
    agStore.hydrateSessionTurns(sessionId, projected.messages, projected.toolCalls);
    for (const turn of turns) {
      const events = recoveredByTurn.get(turn.turn_id) ?? [];
      let lastSafeSeq = 0;
      let eventTerminal = false;
      for (const event of [...events].sort((left, right) => left.seq - right.seq)) {
        if (
          event.turnId !== turn.turn_id
          || !Number.isSafeInteger(event.seq)
          || event.seq <= lastSafeSeq
          || eventTerminal
        ) continue;
        lastSafeSeq = event.seq;
        if (event.type === "done") {
          agStore.setTurnCompletionReason(sessionId, turn.turn_id, event.stopReason);
          if (event.usage) agStore.setTurnUsage(sessionId, turn.turn_id, event.usage);
        }
        if (event.type === "done" || event.type === "error") eventTerminal = true;
      }
      agStore.seedTurnEventProjection(turn.turn_id, Math.max(turn.payload.lastEventSeq, lastSafeSeq),
        eventTerminal || (turn.status !== "draft" && turn.status !== "clarifying"));
    }
    await refreshSessionTaskRuns(sessionId);
  })();
  hydratingSessions.set(sessionId, run);
  try {
    await run;
  } finally {
    if (hydratingSessions.get(sessionId) === run) {
      hydratingSessions.delete(sessionId);
    }
  }
}

/** Channel 中断后的安全补流入口；事件仍由相同 seq reducer 去重与终态冻结。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-010
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=TurnIdAndAfterSeq | out=AgTurnEventList | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function listTurnEvents(turnId: string, afterSeq = 0): Promise<AgTurnEvent[]> {
  return dispatchCall<AgTurnEvent[]>("ag.list_turn_events", { turnId, afterSeq });
}

/**
 * @GOV
 * codes: BR-AG-PERSIST-001-QUERY-AG-AG-TURN-067, BR-SYS-STATE-007-QUERY-AG-AG-TURN-067
 * type: QUERY
 * chain: AG-TURN
 * rules: BR-AG-PERSIST-001, BR-SYS-STATE-007
 * boundary: in=AgentTurnWorkspaceSessionIdentity | out=ValidatedTurnEventsToolCallReceiptsAndUnresolvedToolCallIds | does_not=RestoreAuthorizationExecuteToolsOrClaimAcceptanceOrSave | consumer=BR-AG-PERSIST-001,BR-SYS-STATE-007
 */
/** 只查询持久执行事实；不复活授权、不恢复执行、不把专业对象引用推导为接受/保存。 */
export async function queryTurnExecutionEvidence(identity: {
  workspaceId: string; sessionId: string; turnId: string;
}): Promise<{ events: AgTurnEvent[]; receipts: ToolCallReceiptV1[]; unresolvedToolCallIds: string[] }> {
  const events = await listTurnEvents(identity.turnId);
  if (!Array.isArray(events)) throw new Error("AG_RETRY_EVIDENCE_UNAVAILABLE");
  let seq = 0;
  let terminal = false;
  const requests = new Map<string, string>();
  const seen = new Set<string>();
  const receipts: ToolCallReceiptV1[] = [];
  for (const event of events) {
    if (event.turnId !== identity.turnId || event.payloadVersion !== 1 || !Number.isSafeInteger(event.seq)
      || event.seq <= seq || terminal) throw new Error("AG_RETRY_EVIDENCE_UNAVAILABLE");
    seq = event.seq;
    if (event.type === "tool_request") {
      if (!event.toolCallId || seen.has(event.toolCallId)) throw new Error("AG_TOOL_RECEIPT_INVALID");
      seen.add(event.toolCallId);
      requests.set(event.toolCallId, event.toolName);
    }
    if (event.type === "tool_result" && event.executionReceipt !== undefined) {
      if (requests.get(event.toolCallId) !== event.toolName) throw new Error("AG_TOOL_RECEIPT_INVALID");
      receipts.push(validateToolCallReceipt(event.executionReceipt, { ...identity, toolCallId: event.toolCallId, toolName: event.toolName }, event.success, event.evidenceIds));
      requests.delete(event.toolCallId);
    }
    terminal = event.type === "done" || event.type === "error";
  }
  return { events, receipts, unresolvedToolCallIds: [...requests.keys()] };
}

/** Queries late effect settlement separately; never resumes or retries a capability. */
/**
 * @GOV
 * codes: BR-AG-PERSIST-001-QUERY-AG-AG-TURN-068, BR-SYS-STATE-007-QUERY-AG-AG-TURN-068
 * type: QUERY
 * chain: AG-TURN, IPC-CALL
 * rules: BR-AG-PERSIST-001, BR-SYS-STATE-007
 * boundary: in=WorkspaceScopedAgentSessionAndAgentTurnIdentity | out=ValidatedLateCapabilityEffectSummaryAndProfessionalObjectReferences | does_not=ExecuteCapabilityRestoreAuthorizationOrInferAcceptanceOrSave | consumer=BR-AG-PERSIST-001,BR-SYS-STATE-007
 */
export async function inspectTurnEffects(sessionId: string, turnId: string): Promise<string> {
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  if (!workspaceId) throw new Error("AG_CONTEXT_FACTS_WORKSPACE_REQUIRED");
  const turns = await dispatchCall<AgentTurnDto[]>("ag.list_turns", { sessionId });
  if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId) throw new Error("AG_RETRY_CONTEXT_CHANGED");
  if (!Array.isArray(turns)) throw new Error("AG_EFFECT_FACT_UNAVAILABLE");
  const turn = turns.find(turn => turn.turn_id === turnId && turn.session_id === sessionId && turn.workspace_id === workspaceId);
  if (!turn) throw new Error("AG_EFFECT_FACT_UNAVAILABLE");
  const rawFacts = turn.execution_facts ?? [];
  if (!Array.isArray(rawFacts)) throw new Error("AG_TOOL_RECEIPT_INVALID");
  const starts = new Map<string, Record<string, unknown>>();
  const settled = new Map<string, ToolCallReceiptV1>();
  for (const raw of rawFacts) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("AG_TOOL_RECEIPT_INVALID");
    const fact = raw as Record<string, unknown>; const id = fact.identity as Record<string, unknown>;
    if (!id || id.workspaceId !== workspaceId || id.sessionId !== sessionId || id.turnId !== turnId
      || typeof id.toolCallId !== "string" || !id.toolCallId || typeof id.toolName !== "string" || !id.toolName
      || typeof id.capabilityId !== "string" || !id.capabilityId || typeof id.grantId !== "string" || !id.grantId || id.attempt !== 1)
      throw new Error("AG_TOOL_RECEIPT_INVALID");
    if (fact.phase === "started" && fact.receipt === null && !starts.has(id.toolCallId)) starts.set(id.toolCallId, id);
    else if (fact.phase === "settled" && !settled.has(id.toolCallId)) {
      const receipt = fact.receipt as Record<string, unknown>;
      const checked = validateToolCallReceipt(receipt, { workspaceId, sessionId, turnId, toolCallId: id.toolCallId, toolName: id.toolName },
        receipt?.executionStatus === "succeeded", []);
      if (checked.capabilityId !== id.capabilityId || checked.grantId !== id.grantId) throw new Error("AG_TOOL_RECEIPT_INVALID");
      settled.set(id.toolCallId, checked);
    } else throw new Error("AG_TOOL_RECEIPT_INVALID");
  }
  for (const [call, receipt] of settled) {
    const start = starts.get(call);
    if (!start || start.toolName !== receipt.toolName || start.grantId !== receipt.grantId || start.capabilityId !== receipt.capabilityId)
      throw new Error("AG_TOOL_RECEIPT_INVALID");
  }
  if (!starts.size) return "没有独立写能力执行记录；这不证明所有旧操作均无效果。不会重新执行。";
  return [...starts.keys()].map(call => {
    const receipt = settled.get(call);
    if (!receipt) return `${call}：未结算或中断，效果待核对；禁止重放。`;
    return `${call}：${receiptSummary(receipt)}${receipt.references.map(ref => ` ${ref.kind}=${ref.id}`).join("")}`;
  }).join("\n");
}


export interface CompactSessionResult {
  beforeTokens: number;
  afterTokens: number;
  compactionCount: number;
  /** llm=模型增量摘要；deterministic_fallback=失败/离线诚实降级；noop=无待压缩回合。 */
  mode?: "llm" | "deterministic_fallback" | "noop";
  /** 尾部保留的原文回合数（默认最近 2 轮）。 */
  preservedTailTurns?: number;
  checkpoint?: unknown;
}

export interface CompactSessionOptions {
  provider?: string;
  model?: string;
}

/**
 * AG-SESSION-COMPACT-LLM-01：用户手动「整理压缩」。
 * 走异步直调命令（LLM 等待不阻塞同步 dispatch）；只改 Model View 检查点，UI 消息流保持完整。
 * 模型失败/离线时后端降级为确定性摘要，返回 mode 供 UI 诚实区分。
 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-002
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SessionIdAndOptions | out=CompactedSession | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function compactSession(
  sessionId: string,
  options?: CompactSessionOptions,
): Promise<CompactSessionResult> {
  const snapshot = agStore.getSnapshot();
  const previous = snapshot.contextBudgets?.[sessionId];
  const res = await invoke<CompactSessionResult>("ag_compact_session", {
    sessionId,
    provider: options?.provider ?? null,
    model: options?.model ?? null,
  });
  agStore.setContextBudget({
    sessionId,
    usedTokens: res.afterTokens ?? previous?.usedTokens ?? 0,
    contextWindow: previous?.contextWindow ?? 0,
    compactedCount: res.compactionCount ?? previous?.compactedCount ?? 0,
    hasCheckpoint: true,
  });
  return res;
}

export interface ForkSessionResult {
  session: {
    sessionId: string;
    title: string;
    parentSessionId?: string | null;
    forkedFromTurnId?: string | null;
    openIndex?: number;
    mode?: string;
  };
  summaryPreview: string;
}

/** AG-SESSION-UX-FORK-01：创建会话分支；原会话不做任何修改，返回新分支供 UI 切换。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-003
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SourceSessionIdAndTitle | out=ForkedSession | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function forkSession(sourceSessionId: string, title?: string): Promise<ForkSessionResult> {
  const res = await dispatchCall<ForkSessionResult>("ag.fork_session", {
    sourceSessionId,
    ...(title ? { title } : {}),
  });
  await hydrateAgentHistory();
  return res;
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-API-AG-AG-TURN-004
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=NoInput | out=HydratedHistory | does_not=own_db_truth | consumer=BR-AG-PERSIST-001
 */
export async function hydrateAgentHistory(): Promise<void> {
  const originEpoch = currentWorkspaceEpoch();
  const originWorkspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  const isCurrent = () => isWorkspaceScopeCurrent(originWorkspaceId, originEpoch);
  try {
    const res = await dispatchCall<AgentSessionsResponse>("ag.list_sessions", {});
    if (!isCurrent()) return;
    if (!res.sessions.length) {
      agStore.resetEmpty();
      return;
    }
    await loadPersistedDiffs(isCurrent);
    if (!isCurrent()) return;
    agStore.hydrateSessions(res.sessions.map(toSession), res.active_session_id ?? undefined);
    await ensureAgentSessionTurns(agStore.getSnapshot().activeSessionId);
  } catch (e) {
    console.error(`ag.list_sessions failed ${JSON.stringify(e)}`);
    if (isCurrent()) {
      agStore.reset();
    }
  }
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-116
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=NewSessionId | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function newAgentSession(): string {
  const id = agStore.newSession();
  void persistAgentSessionsMetadata();
  return id;
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-117
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SessionId | out=ActiveSessionSwitched | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function switchAgentSession(id: string): void {
  agStore.switchSession(id);
  void ensureAgentSessionTurns(id).catch((error) => {
    console.error("ensureAgentSessionTurns failed", id, error);
  });
  void persistAgentSessionsMetadata();
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-118
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SessionId | out=SessionClosed | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function closeAgentSession(id: string): void {
  agStore.closeSession(id);
  void persistAgentSessionsMetadata();
}

const turnSaveChain = registerWorkspaceCollection(new Map<string, Promise<void>>());

/** 切换/关闭工作区时取消在途回合并通过 resetWorkspaceRuntime() 统一推进 epoch、清空全部已注册工作区集合。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-119
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=ServiceStateReset | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function resetAgServiceState(): void {
  for (const [sessionId, turnId] of Object.entries(agStore.getSnapshot().activeTurns)) {
    void invoke("ag_cancel_turn", { sessionId, turnId }).catch(() => undefined);
  }
  resetWorkspaceRuntime();
  resetDevLogQueue();
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-005
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SessionId | out=SessionDeleted | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function deleteAgentSession(sessionId: string): Promise<void> {
  const hasParkedDecision = [...decisionTurns.values()]
    .some((decision) => decision.sessionId === sessionId);
  if (
    agStore.getSnapshot().activeTurns[sessionId]
    || selectSessionTurnState(agStore.getSnapshot(), sessionId).blockedByDecision
    || clarifyingTurns.has(sessionId)
    || hasParkedDecision
  ) {
    throw { code: "AG_TURN_ACTIVE", message: "代理回合进行中，暂不能删除会话" };
  }
  await Promise.allSettled([...turnSaveChain.values()]);
  await dispatchCall("ag.delete_session", { sessionId });
  agStore.deleteSession(sessionId);
  await persistAgentSessionsMetadata();
}

function enqueueTurnSave(
  sessionId: string,
  turnId: string,
  status: AgentTurnStatus,
  relPath?: string | null,
  failure?: ChatMessage["turnFailure"],
  requestSnapshot?: PersistedChatMessage,
): Promise<void> {
  const prev = turnSaveChain.get(turnId) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(async () => {
      const session = agStore.getSnapshot().sessions.find((s) => s.id === sessionId);
      if (!session) return;
      const turnMessages = session.messages.filter((m) => m.turnId === turnId);
      const user = turnMessages.find((m) => m.role === "user") ?? requestSnapshot;
      if (!user) return;
      const assistants = turnMessages.filter((m) => m.role === "assistant");
      const newest = [...assistants].reverse();
      const assistant = newest.find(m => !m.error && m.content.trim())
        ?? newest.find(m => !m.error) ?? assistants[0];
      const diffRefs = deStore
        .getSnapshot()
        .diffs.filter((d) => d.turnId === turnId)
        .map((d) => ({
          diffId: d.diffId,
          relPath: d.relPath ?? "",
          anchorMessageId: d.anchorMessageId ?? assistant?.id,
        }))
        .filter((d) => d.relPath);
      const payload: AgentTurnPayloadV2 = {
        version: 2,
        lastEventSeq: agStore.lastTurnEventSeq(turnId),
        userMessage: serializeMessage(user),
        assistantMessage: assistant ? serializeMessage(assistant) : undefined,
        toolSummaries: session.toolCalls.filter((t) => t.turnId === turnId).map((t) => ({
          id: t.id,
          name: t.name,
          inputSummary: t.detail,
          resultSummary: t.state === "done" || t.state === "failed" ? t.detail : undefined,
          state: t.state,
          anchorMessageId: t.anchorMessageId ?? assistant?.id,
          ...(t.deliverables ? { deliverables: t.deliverables } : {}),
          ...(t.interactiveCard ? { interactiveCard: t.interactiveCard } : {}),
        })),
        diffRefs,
        failure,
        incompleteReason: status === "draft" ? "stream_interrupted" : undefined,
      };
      await dispatchCall("ag.save_turn", { sessionId, turnId, relPath, payload });
    })
    .catch((e) => console.error(`ag.save_turn failed ${JSON.stringify(e)}`))
    .finally(() => {
      if (turnSaveChain.get(turnId) === next) {
        turnSaveChain.delete(turnId);
      }
    });
  turnSaveChain.set(turnId, next);
  return next;
}

const retryRequests = registerWorkspaceCollection(new Set<string>());

/**
 * 发起对话回合：`ag_start_turn`（async + Channel）→ 真实流式 `AgTurnEvent` 投影到 agStore。
 * 多标签会话（PI-AG-UI-01）：回合归属发起时的活动会话（sessionId 闭包定位），流式期间切换标签
 * 不串会话。需先启动 cloud/dev-gateway（localhost:8787）并配置 provider 密钥；否则回
 * AG_GW_UNREACHABLE 错误终态。
 */
/**
 * @GOV
 * codes:    BR-AG-OBS-001-EFFECT-AG-AG-TURN-035, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-035, BR-AG-STATE-001-EFFECT-AG-AG-TURN-035
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-OBS-001, BR-SYS-STATE-007, BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=UserPromptOrClarificationForCurrentSessionAndOrderedSafeTurnEvents | out=NewOrSameIdentityAgentTurnInvocationAndMessageProjection | effect=memory,IPC-ag_start_turn | consumer=BR-AG-STATE-001,BR-AG-OBS-001,BR-SYS-STATE-007| does_not=cancelClarifyingTurnCreateNewTurnIdForClarificationOrCrossSessionResume
 */
export async function startTurn(
  prompt: string,
  opts?: Parameters<typeof startTurnWithOptions>[1],
): Promise<void> {
  const retryKey = opts?.retryOf ? JSON.stringify([opts.retryOf.sessionId, opts.retryOf.turnId]) : undefined;
  if (retryKey && retryRequests.has(retryKey)) {
    throw new Error("AG_RETRY_ALREADY_PENDING：该回合的重试核验或执行仍在进行，未重复提交。");
  }
  if (retryKey) retryRequests.add(retryKey);
  try {
    await startTurnWithOptions(prompt, opts);
  } finally {
    if (retryKey) retryRequests.delete(retryKey);
  }
}

async function startTurnWithOptions(
  prompt: string,
  opts?: {
    provider?: string;
    model?: string;
    mentions?: string[];
    blockRefs?: { relPath: string; blockId: string; text: string; start?: number; end?: number }[];
    references?: ReferencePayload[];
    attachments?: import("./referencePayload").StagedAttachmentRef[];
    displayParts?: MessageContentPart[];
    /** 显式重试必须先核实原回合；不复用其执行身份或裁决。effectVerified 仅在用户查看核对摘要后二次确认。 */
    retryOf?: { sessionId: string; turnId: string; effectVerified?: boolean };
    /** 受控恢复入口；只供已确认的裁决或编辑器预览回执使用。 */
    autoContinue?: boolean;
    /** 内部自动续跑标记：不伪造面向用户的 role=user 消息气泡。 */
    internalContinuation?: boolean;
    /** 自动续跑目标会话/工作区锁，防止发起后切换标签导致跨会话或跨工作区串线。 */
    targetSessionId?: string;
    targetWorkspaceId?: string;
    /** 用户在执行/自动继续过程中主动插话时，先取消当前活动回合再以新输入重启。 */
    interruptActive?: boolean;
    /** 已确认的 DecisionRequest 或预览回执所属任务。 */
    continuation?: { taskRunId: string; decisionRequestId?: string; previewDiffId?: string };
  },
): Promise<void> {
  const trimmed = prompt.trim();
  const submittedReferences = opts?.references ?? [];
  const submittedAttachments = opts?.attachments ?? [];
  if (!trimmed && submittedReferences.length === 0 && submittedAttachments.length === 0) return;
  // 无会话空态直接发送：在执行回合前创建真实会话，避免把占位会话发给后端。
  if (!opts?.retryOf && !opts?.continuation && !opts?.autoContinue) {
    const current = agStore.getSnapshot();
    const active = current.sessions.find((session) => session.id === current.activeSessionId);
    if (active?.placeholder) newAgentSession();
  }
  // 回合归属在入口处一次性冻结：后续 await 期间用户切换标签也不改变本回合的目标会话。
  const requestedSessionId = opts?.targetSessionId ?? agStore.getSnapshot().activeSessionId;
  if (!opts?.autoContinue && !opts?.internalContinuation) {
    if (requestedSessionId) bumpAutoContinueGeneration(requestedSessionId);
  }
  // 用户在自动继续或运行中主动插话：先取消目标会话的活动回合（后端已取消态允许新 turnId 接管，
  // 若能力正在结算则由后端返回 AG_EFFECT_PENDING 阻止强行覆盖）。
  if (opts?.interruptActive && !opts?.autoContinue && !opts?.continuation && !opts?.retryOf) {
    const current = agStore.getSnapshot();
    if (current.activeTurns[requestedSessionId] && !selectSessionTurnState(current, requestedSessionId).blockedByDecision) {
      await cancelActiveTurn(requestedSessionId);
    }
  }
  // 用户以“继续/接着/往下/续写”发起的新消息，自动接回当前 active TaskRun；
  // 若当前会话正处于澄清等待态（clarifyingTurns），必须沿用原 turnId 走 clarificationResume，
  // 严禁改写为新 turnId 的 continuation，否则后端会因原回合仍在等待澄清而拒绝（AG_TURN_ACTIVE）。
  if (!opts?.continuation && !opts?.retryOf) {
    const snap = agStore.getSnapshot();
    const session = snap.sessions.find((candidate) => candidate.id === requestedSessionId)
      ?? activeSession(snap);
    if (!clarifyingTurns.has(session.id)) {
      const continuationIntent = /^(继续|接着|往下|续写|continue|go on)/i.test(trimmed);
      const resumable = (candidate: { status: string; observedSteps: unknown[]; candidateSteps: unknown[] }) =>
        candidate.status === "active"
        || (candidate.status === "interrupted"
          && (candidate.observedSteps.length > 0 || candidate.candidateSteps.length > 0));
      let run = session.taskRuns?.find(resumable);
      // done 后的 TaskRun 刷新是 best-effort 异步；用户可能立刻发“继续”，
      // 此时 store 里仍是旧摘要。按需向后端核验一次，避免新建无任务身份的回合。
      if (!run && continuationIntent) {
        try {
          const runs = await listSessionTaskRuns(session.id);
          agStore.hydrateSessionTaskRuns(session.id, runs);
          run = runs.find(resumable);
        } catch {
          // 核验失败不伪造任务；按普通新回合继续，由后端任务守卫给出明确错误。
        }
      }
      if (run && continuationIntent && !selectSessionTurnState(snap, session.id).blockedByDecision && !clarifyingTurns.has(session.id)) {
        opts = { ...opts, autoContinue: true, continuation: { taskRunId: run.taskRunId } };
      }
    }
  }
  if (opts?.retryOf) {
    const origin = opts.retryOf;
    const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
    const findSource = () => agStore.getSnapshot().sessions.find((s) => s.id === origin.sessionId)?.messages
      .find((m) => m.role === "user" && m.turnId === origin.turnId);
    const assertOrigin = () => {
      const current = agStore.getSnapshot();
      const source = findSource();
      if (!workspaceId || workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId
        || current.activeSessionId !== origin.sessionId
        || current.activeTurns[origin.sessionId] || selectSessionTurnState(current, origin.sessionId).blockedByDecision
        || clarifyingTurns.has(origin.sessionId)
        || opts.autoContinue || opts.continuation || !source
        || source.turnStatus !== "draft"
        || (source.relPath ?? null) !== edStore.getSnapshot().openPath
        || source.content !== prompt) {
        throw new Error("AG_RETRY_CONTEXT_CHANGED：原回合、会话或工作区状态已变化，未重新执行。");
      }
      return source;
    };
    const initialSource = assertOrigin();
    const frontendOnlyStartFailure = initialSource.turnFailure?.diagnostic?.observedAt === "frontend_start"
      && !initialSource.restartInterrupted
      && agStore.lastTurnEventSeq(origin.turnId) === 0
      && !deStore.getSnapshot().diffs.some((d) => d.sessionId === origin.sessionId && d.turnId === origin.turnId);
    if (!frontendOnlyStartFailure) {
      let events: AgTurnEvent[];
      try {
        events = (await queryTurnExecutionEvidence({ workspaceId: workspaceId!, sessionId: origin.sessionId, turnId: origin.turnId })).events;
      } catch (error) {
        if (error instanceof Error && ["AG_RETRY_EVIDENCE_UNAVAILABLE", "AG_TOOL_RECEIPT_INVALID"].includes(error.message)) {
          throw new Error("AG_RETRY_EFFECT_UNVERIFIED：原回合证据不完整或身份不一致，未重新执行。");
        }
        throw new Error("AG_RETRY_EVIDENCE_UNAVAILABLE：无法读取原回合执行证据，未重新执行。");
      }
      if (!Array.isArray(events)) {
        throw new Error("AG_RETRY_EVIDENCE_UNAVAILABLE：原回合证据格式无效，未重新执行。");
      }
      let persistedTurn: AgentTurnDto | undefined;
      try {
        const listed = await dispatchCall<AgentTurnDto[]>("ag.list_turns", { sessionId: origin.sessionId });
        if (Array.isArray(listed)) {
          persistedTurn = listed.find(
            (candidate) => candidate.turn_id === origin.turnId && candidate.session_id === origin.sessionId,
          );
        }
      } catch {
        persistedTurn = undefined;
      }
      const source = assertOrigin();
      const readonlyTools = new Set(["read_doc", "list_docs", "workspace_glob", "search_text", "list_blocks", "list_tables", "list_images"]);
      const restartInterrupted = Boolean(persistedTurn?.restart_interrupted || source.restartInterrupted);
      let previousSeq = 0;
      const valid = (events.length > 0 || restartInterrupted) && events.every((event) => {
        if (event.turnId !== origin.turnId || event.payloadVersion !== 1
          || !Number.isSafeInteger(event.seq) || event.seq <= previousSeq) return false;
        previousSeq = event.seq;
        return true;
      });
      const terminal = events.filter((event) => event.type === "done" || event.type === "error");
      const last = events[events.length - 1];
      const safeTerminal = terminal.length === 1 && last === terminal[0]
        && ((last?.type === "error" && last.retriable)
          || (last?.type === "done" && last.stopReason === "cancelled"));
      const hasExecutionFacts = Array.isArray(persistedTurn?.execution_facts) && persistedTurn.execution_facts.length > 0;
      const hasTurnDiffs = deStore.getSnapshot().diffs.some((d) => d.sessionId === origin.sessionId && d.turnId === origin.turnId);
      const possibleEffect = events.some((event) =>
        ((event.type === "tool_request" || event.type === "tool_result") && !readonlyTools.has(event.toolName))
        || event.type === "diff_proposed" || event.type === "decision_request_proposed"
        || event.type === "decision_request_resolved") || hasExecutionFacts || hasTurnDiffs;
      const safeTerminalRetry = valid && safeTerminal && previousSeq >= agStore.lastTurnEventSeq(origin.turnId) && !possibleEffect;
      const cleanRestartRetry = valid && restartInterrupted && terminal.length === 0 && !possibleEffect;
      const verifiedAckRetry = valid
        && origin.effectVerified === true
        && ((restartInterrupted && terminal.length === 0)
          || (safeTerminal && previousSeq >= agStore.lastTurnEventSeq(origin.turnId)));
      if (!safeTerminalRetry && !cleanRestartRetry && !verifiedAckRetry) {
        throw new Error("AG_RETRY_EFFECT_UNVERIFIED：原回合未确认结束或可能已产生操作；请先核对已有结果，未重新执行。");
      }
    }
  }
  if (opts?.continuation && !opts.autoContinue) {
    throw new Error("任务续片段只能由已确认的任务级裁决自动启动");
  }
  const resumeOnly = Boolean(opts?.continuation?.taskRunId)
    && !opts?.continuation?.decisionRequestId
    && !opts?.continuation?.previewDiffId;
  if (
    opts?.continuation
    && !resumeOnly
    && Boolean(opts.continuation.decisionRequestId) === Boolean(opts.continuation.previewDiffId)
  ) {
    throw new Error("任务续片段必须且只能关联已确认裁决、已确认预览回执或可续跑 TaskRun 之一");
  }
  // AG-1.0-DECISION-CARD-01：仅门控存在待裁决请求的对应会话，不静默锁死其他会话。
  const snap = agStore.getSnapshot();
  const decision = opts?.autoContinue && opts.continuation?.decisionRequestId
    ? decisionTurns.get(opts.continuation.decisionRequestId)
    : undefined;
  const targetSessionId = decision?.sessionId ?? requestedSessionId;
  if (!opts?.autoContinue && selectSessionTurnState(snap, targetSessionId).blockedByDecision) {
    return;
  }

  // 关闭屏障（BR-SYS-STATE-004，APP-CLOSE-DIFF-LIFECYCLE-01）：关闭请求建立后拒绝新回合，
  // 避免清点后又产生新的待裁决 diff。
  if (closeStore.getSnapshot().phase !== "idle") {
    console.error("ag_start_turn blocked: application close in progress");
    return;
  }

  // 回合归属会话：发起时的活动会话（此后用户切标签不影响本回合投影目标）。
  if (opts?.continuation?.previewDiffId) {
    throw new Error("AG_PREVIEW_CONTEXT_CHANGED：预览所属会话已失效，未继续执行。");
  }
  const sessionId = targetSessionId;
  const session = snap.sessions.find((s) => s.id === sessionId);
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  if (!workspaceId) throw new Error("AG_CONTEXT_FACTS_WORKSPACE_REQUIRED");
  if (opts?.targetWorkspaceId && workspaceId !== opts.targetWorkspaceId) return;
  if (!session) return;
  const clarification = !opts?.autoContinue ? clarifyingTurns.get(sessionId) : undefined;
  if (clarification && opts?.continuation) {
    throw new Error("澄清恢复不能与任务裁决或预览续片段混用");
  }
  const turnId = clarification?.turnId ?? decision?.turnId ?? `t-${Date.now()}-${(seq += 1)}`;
  if (opts?.retryOf) {
    agStore.markTurnRetried(opts.retryOf.sessionId, opts.retryOf.turnId, turnId);
  }
  const selectedModel = clarification?.modelBinding ?? decision?.modelBinding
    ?? (clarification || decision ? undefined : (opts?.provider && opts?.model
      ? { provider: opts.provider, model: opts.model }
      : modelStore.resolveFor("agentEdit")));
  if (!clarification && !decision && !selectedModel) throw new Error("AG_MODEL_SELECTION_INVALID：模型未选定，未发起请求。");
  if (!clarification && !decision && Boolean(opts?.provider) !== Boolean(opts?.model)) {
    throw new Error("AG_MODEL_SELECTION_INVALID：provider 与 model 必须同时指定。");
  }
  const effectivePrompt = decision?.prompt ?? (clarification?.pendingInput
    ? `${clarification.pendingInput}${trimmed ? `\n\n${trimmed}` : ""}`
    : trimmed);
  const references = mergeReferencePayloads(
    clarification?.references ?? decision?.references ?? [],
    submittedReferences,
  );
  const mentions = [...new Set([
    ...(clarification?.mentions ?? decision?.mentions ?? []),
    ...(opts?.mentions ?? []),
  ])];
  const blockRefs = mergeLegacyBlockRefs(
    clarification?.blockRefs ?? decision?.blockRefs ?? [],
    opts?.blockRefs ?? [],
  );
  const turnEd = edStore.getSnapshot();
  const turnActiveDocTarget: ActiveDocTarget = decision?.activeTarget ?? clarification?.activeTarget ?? {
    relPath: turnEd.openPath,
    loadSeq: turnEd.loadSeq,
    editFormat: turnEd.editFormat,
    contentFormat: turnEd.contentFormat,
  };
  const turnActiveDocPath = turnActiveDocTarget.relPath ?? undefined;
  let contextRevision = decision?.contextRevision ?? clarification?.contextRevision ?? 0;

  // 本轮之前的对话历史（AG-SESSION-INFINITY-01）：不再前端硬截断（原 `.slice(-30)`），
  // 完整交给后端按检查点 `covered_through_turn_id` 过滤 + 预算保留最近；UI 消息流保持 100% 完整。
  const history = (session?.messages ?? [])
    .filter((m) => m.turnId !== turnId && !m.error && m.turnStatus !== "draft" && m.content.trim()
      && !(m.role === "assistant" && (m.turnStatus === "error" || m.turnStatus === "gate_rejected")))
    .map((m) => ({
      workspaceId,
      sessionId,
      role: m.role,
      content: m.content,
      relPath: m.relPath ?? null,
      turnId: m.turnId ?? null,
    }));

  let assistantId: string;
  if (clarification) {
    // 先合并补充上下文但保留等待身份；只有编辑器快照就绪、即将调用后端时才认领。
    // 这样调用前失败仍能回到同一 AwaitingClarification，不会丢失原 AgentTurn。
    clarifyingTurns.set(sessionId, {
      ...clarification,
      pendingInput: effectivePrompt,
      references,
      mentions,
      blockRefs,
    });
    agStore.resumeClarifyingTurn(sessionId, turnId, trimmed, opts?.displayParts);
    assistantId = clarification.assistantMessageId;
  } else if (decision) {
    assistantId = decision.assistantMessageId;
    // F4：多段决策恢复复用原消息身份，清除首段挂起时的 completedAt 并保留原始 startedAt 以统计全回合耗时。
    agStore.resumeMessage(sessionId, assistantId);
  } else {
    // An internal TaskRun continuation is an internal continuation of the original request,
    // not user input. Keep its new execution identity without fabricating a role=user message.
    const internalTurn = Boolean(opts?.internalContinuation);
    if (!internalTurn) agStore.pushMessage(sessionId, {
      id: uid(),
      role: "user",
      content: trimmed,
      parts: opts?.displayParts,
      ...(submittedAttachments.length > 0 ? { attachments: submittedAttachments } : {}),
      turnId,
      relPath: turnActiveDocPath ?? null,
      turnStatus: "draft",
    });
    assistantId = uid();
    agStore.pushMessage(sessionId, {
      id: assistantId,
      role: "assistant",
      content: "",
      streaming: true,
      turnId,
      relPath: turnActiveDocPath ?? null,
      turnStatus: "draft",
      ...(internalTurn ? { internalContinuation: true } : {}),
    });
  }
  if (!clarification && !decision) {
    agStore.clearTurnToolCalls(sessionId, turnId);
  }
  agStore.setActiveTurn(sessionId, turnId); // 后端同 session 单活仍是权威守卫；前端只做即时交互门控。
  void persistAgentSessionsMetadata();

  const onEvent = new Channel<AgTurnEvent>();
  const requestSnapshot = clarification?.requestSnapshot ?? decision?.requestSnapshot
    ?? (opts?.internalContinuation ? { id: `u-${turnId}`, role: "user" as const, content: effectivePrompt } : undefined);
  const saveCurrentTurn = (status: AgentTurnStatus, relPath?: string | null, failure?: ChatMessage["turnFailure"]) =>
    enqueueTurnSave(sessionId, turnId, status, relPath, failure, requestSnapshot);

  await new Promise<void>((resolve) => {
    let settled = false;
    let terminalSeen = false;
    let pausedForClarification = false;
    let pausedForDecision = false;
    const originEpoch = currentWorkspaceEpoch();
    let lastEditToolBlocked = false;
    const memoryMutatingToolCallIds = new Set<string>();
    let backendInvocationStarted = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const useRafChunkCoalescing =
      typeof window !== "undefined"
      && typeof requestAnimationFrame === "function"
      && !((import.meta as { env?: { MODE?: string } }).env?.MODE ?? "").includes("test");
    let pendingChunkText = "";
    let chunkRafId: number | null = null;
    const flushPendingChunks = () => {
      if (chunkRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(chunkRafId);
        chunkRafId = null;
      }
      if (!pendingChunkText) return;
      if (!isWorkspaceScopeCurrent(workspaceId, originEpoch)) {
        pendingChunkText = "";
        return;
      }
      const batch = pendingChunkText;
      pendingChunkText = "";
      agStore.appendToMessage(sessionId, assistantId, batch);
    };
    const interruptStart = (cause: unknown) => {
      if (terminalSeen || pausedForClarification || pausedForDecision) return;
      if (!isWorkspaceScopeCurrent(workspaceId, originEpoch)) {
        if (chunkRafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(chunkRafId);
          chunkRafId = null;
        }
        pendingChunkText = "";
        terminalSeen = true;
        finish();
        return;
      }
      // 中断前必须同步刷出 RAF 缓冲尾部并取消悬空回调，防止丢失末帧文本或污染已完成消息。
      flushPendingChunks();
      // 安全透传真实原因（可诊断性修复）：后端命令错误不再被伪装成笼统“流被中断”。
      const causeObj = cause && typeof cause === "object"
        ? (cause as Record<string, unknown>)
        : null;
      const causeCode = typeof causeObj?.code === "string" && causeObj.code ? causeObj.code : undefined;
      const causeMessage = typeof causeObj?.message === "string" && causeObj.message ? causeObj.message : undefined;
      const failure = {
            code: causeCode ?? "AG_TURN_INTERRUPTED",
            message: causeMessage ?? "连接中断，本回合未完成，请重试。",
            retriable: causeObj?.retriable === true,
            diagnostic: {
              version: 1,
              observedAt: !backendInvocationStarted ? "frontend_start" : causeCode === "AG_TURN_TERMINAL_MISSING" ? "event_recovery" : "frontend_invoke",
              category: !backendInvocationStarted ? "core_context" : "unknown",
              rootCauseStatus: "unknown",
            } as AgentFailureDiagnostic,
          };
      devTrace("FE", "ERROR", "fe.turn_interrupted", `code=${failure.code}`, {
        traceId: turnId,
        sessionId,
      });
      if (clarification && !backendInvocationStarted) {
        // 快照/装配尚未越过后端入口：保持原回合非终态，允许用户修复编辑器状态后继续补充。
        pausedForClarification = true;
        agStore.setTurnStatus(sessionId, turnId, "clarifying");
        agStore.clearActiveTurn(turnId);
        finish();
        return;
      }
      if (clarification) {
        clarifyingTurns.delete(sessionId);
        // 后端入口一旦开始，调用失败时 best-effort 清除仍可能停放的同一回合，避免孤儿等待身份。
        void invoke("ag_cancel_turn", { sessionId, turnId }).catch(() => undefined);
      }
      if (decision) {
        decisionTurns.delete(decision.requestId);
        void invoke("ag_cancel_turn", { sessionId, turnId }).catch(() => undefined);
      }
      agStore.finishMessage(sessionId, assistantId);
      agStore.settleStaleTurnTools(sessionId, turnId);
      // Promise/Channel 中断不是 AgentTurn 终态事实。保持 draft，允许用户显式以新 turn 重试；
      // 只有安全 TurnEvent 的 Done/Error 才能投影 completed/error/cancelled/gate_rejected。
      agStore.setTurnStatus(sessionId, turnId, "draft", failure);
      if (backendInvocationStarted) {
        // 诊断与模型正文分开；重启从 payload.failure 恢复到同一未完成提示。
        void saveCurrentTurn("draft", turnActiveDocPath, failure);
      }
      agStore.clearTurnAction(sessionId, turnId);
      agStore.clearActiveTurn(turnId);
      finish();
    };

    let eventWork = Promise.resolve();
    let diffProposedInFlight = 0;
    const enqueueChunk = (text: string) => {
      if (!useRafChunkCoalescing) {
        agStore.appendToMessage(sessionId, assistantId, text);
        return;
      }
      pendingChunkText += text;
      if (chunkRafId === null) {
        chunkRafId = requestAnimationFrame(() => {
          chunkRafId = requestAnimationFrame(() => {
            chunkRafId = null;
            flushPendingChunks();
          });
        });
      }
    };
    const consumeEvent = (ev: AgTurnEvent) => {
      if (ev.type === "diff_proposed") diffProposedInFlight += 1;
      eventWork = eventWork.then(async () => {
        try {
        if (terminalSeen || pausedForClarification || pausedForDecision) return;
        // 跨工作区隔离守卫：切换或关闭工作区后，旧工作区在途 Channel 的迟到事件一律丢弃，严禁写入新工作区 store。
        if (!isWorkspaceScopeCurrent(workspaceId, originEpoch)) {
          if (chunkRafId !== null && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(chunkRafId);
            chunkRafId = null;
          }
          pendingChunkText = "";
          terminalSeen = true;
          finish();
          return;
        }
        if (ev.turnId !== turnId || !agStore.acceptTurnEvent(turnId, ev.seq, ev.type)) return;
        if (ev.type !== "chunk") {
          flushPendingChunks();
        }
        // Receipt of a versioned event is not proof that a component rendered or a file was saved.
        // Never spread ev: it can contain prompt text, tool arguments, paths and document content.
        if (ev.type !== "chunk") {
          devTrace("FE", "INFO", "fe.channel_accepted", `seq=${ev.seq} type=${ev.type}`, {
            traceId: turnId,
            sessionId,
            meta: { eventId: ev.eventId, seq: ev.seq, eventType: ev.type },
          });
        }
        switch (ev.type) {
        case "chunk":
          enqueueChunk(ev.text);
          break;
        case "clarification_required":
          // 澄清是等待用户输入的非终态（BR-SYS-STATE-007）：不终结回合、不锁存终态。
          // 保存同 session/turn 的恢复身份；当前 Channel 在事件后关闭，补充输入经新 command 受控重入。
          agStore.appendToMessage(sessionId, assistantId, ev.text);
          agStore.setTurnStatus(sessionId, turnId, "clarifying");
          clarifyingTurns.set(sessionId, {
            sessionId,
            turnId,
            activeTarget: turnActiveDocTarget,
            contextRevision,
            assistantMessageId: assistantId,
            prompt: effectivePrompt,
            references,
            mentions,
            blockRefs,
            modelBinding: selectedModel,
            requestSnapshot,
          });
          void saveCurrentTurn("draft", turnActiveDocPath);
          pausedForClarification = true;
          finish();
          break;
        case "done":
          terminalSeen = true;
          if (clarifyingTurns.get(sessionId)?.turnId === turnId) clarifyingTurns.delete(sessionId);
          if (decision && decisionTurns.get(decision.requestId)?.turnId === turnId) {
            decisionTurns.delete(decision.requestId);
          }
          agStore.clearTurnPendingDecision(sessionId, turnId);
          if (ev.usage) {
            const hasAnchor = agStore
              .getSnapshot()
              .sessions.find((s) => s.id === sessionId)
              ?.messages.some((m) => m.id === assistantId);
            if (hasAnchor) {
              agStore.setMessageUsage(sessionId, assistantId, ev.usage);
            } else {
              agStore.setTurnUsage(sessionId, turnId, ev.usage);
            }
          }
          agStore.finishMessage(sessionId, assistantId);
          agStore.settleStaleTurnTools(sessionId, turnId);
          agStore.setTurnStatus(sessionId, turnId, ev.stopReason === "cancelled" ? "cancelled" : "completed");
          agStore.setTurnCompletionReason(sessionId, turnId, ev.stopReason);
          void saveCurrentTurn(
            ev.stopReason === "cancelled" ? "cancelled" : "completed",
            turnActiveDocPath,
          );
          // AG-1.0-IMP-TASKRUN-UI-01：回合终态后刷新 TaskRun 摘要（SM-AG-04 settle 已落库）。
          void refreshSessionTaskRuns(sessionId);
          // AG-1.0-TASKRUN-REWORK-INTENT-01：回合终态后刷新任务计划（复杂目标已建 plan）。
          void refreshSessionPlans(sessionId);
          agStore.clearTurnAction(sessionId, turnId);
          finish();
          if (!lastEditToolBlocked) {
            void maybeAutoContinueTask(sessionId, turnId, ev.stopReason, turnActiveDocPath, workspaceId)
              .catch((error) => console.error("[ag-task] auto continue failed", error));
          }
          // 轻量 Followup 队列自动派发：仅在完整终态（非取消、非 partial 自动续跑）且无待裁决/澄清时顺序出队。
          if (ev.stopReason !== "cancelled" && ev.stopReason !== "partial") {
            const originWorkspaceId = workspaceId;
            queueMicrotask(() => {
              if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
              const snap = agStore.getSnapshot();
              if (snap.activeTurns[sessionId] || selectSessionTurnState(snap, sessionId).blockedByDecision) return;
              if (clarifyingTurns.has(sessionId)) return;
              const nextQueued = agStore.shiftQueuedPrompt(sessionId);
              if (!nextQueued) return;
              void startTurn(nextQueued.prompt, {
                targetSessionId: sessionId,
                targetWorkspaceId: originWorkspaceId,
                references: nextQueued.references,
                displayParts: nextQueued.displayParts,
                ...(nextQueued.attachments?.length ? { attachments: nextQueued.attachments } : {}),
              }).catch((error) => {
                if (isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) {
                  agStore.prependQueuedPrompt(sessionId, nextQueued);
                }
                console.error("[ag-queue] dispatch failed", error);
              });
            });
          }
          break;
        case "error":
          terminalSeen = true;
          if (clarifyingTurns.get(sessionId)?.turnId === turnId) clarifyingTurns.delete(sessionId);
          if (decision && decisionTurns.get(decision.requestId)?.turnId === turnId) {
            decisionTurns.delete(decision.requestId);
          }
          agStore.clearTurnPendingDecision(sessionId, turnId);
          agStore.finishMessage(sessionId, assistantId);
          agStore.settleStaleTurnTools(sessionId, turnId);
          if (ev.reauthRequired === true) {
            acctStore.markReauthRequired();
          }
          agStore.setTurnStatus(
            sessionId,
            turnId,
            ev.code === "AG_GATE_DENIED" || ev.code === "AG_GATE_OFFLINE" || ev.code === "AG_QUOTA_EXCEEDED"
              ? "gate_rejected"
              : "error",
          );
          agStore.pushMessage(sessionId, {
            id: uid(),
            role: "assistant",
            content: `[${ev.code}] ${ev.message}${diagnosticSummary(failureDiagnostic(ev.diagnostic))}`,
            error: true,
            reauthRequired: ev.reauthRequired === true ? true : undefined,
            turnId,
            relPath: turnActiveDocPath ?? null,
            turnStatus:
              ev.code === "AG_GATE_DENIED" || ev.code === "AG_GATE_OFFLINE" || ev.code === "AG_QUOTA_EXCEEDED"
                ? "gate_rejected"
                : "error",
          });
          void saveCurrentTurn(
            ev.code === "AG_GATE_DENIED" || ev.code === "AG_GATE_OFFLINE" || ev.code === "AG_QUOTA_EXCEEDED"
              ? "gate_rejected"
              : "error",
            turnActiveDocPath,
            { code: ev.code, message: ev.message, retriable: ev.retriable, diagnostic: failureDiagnostic(ev.diagnostic) },
          );
          // BR-AG-DATA-019 · L4 运行时被动自学习：仅当**上游明确拒收**（AG_GW_UNSUPPORTED_MODALITY）时才修正能力缓存。
          // AG-VISION-UNBLOCK-SEND-01：后端已取消 AG_MODALITY_UNSUPPORTED 禁发门禁，该码不再作为能力结论来源；
          // 预设 deepseek/deepseek-flash 的能力以 L3 云端目录为准，禁止被 7 天自学习永久锁死。
          const presetFlashLocked =
            selectedModel?.provider === "deepseek" && selectedModel?.model === "deepseek-flash";
          if (ev.code === "AG_GW_UNSUPPORTED_MODALITY" && selectedModel && !presetFlashLocked) {
            modelStore.recordVisionResolution(`${selectedModel.provider}/${selectedModel.model}`, {
              vision: "unsupported",
              source: "runtime_learned",
              verifiedAt: new Date().toISOString(),
              ttlSecs: 7 * 24 * 3600,
              message: ev.message,
            });
          }
          // AG-1.0-IMP-TASKRUN-UI-01：回合失败后刷新 TaskRun 摘要（Failed 终态已落库）。
          void refreshSessionTaskRuns(sessionId);
          // 首字节前流超时：若仍有 active TaskRun 且未自动续跑过，带 taskRunId 续跑一次。
          if (["AG_GW_STREAM_TIMEOUT", "AG_GW_STREAM_ERR", "GW_STREAM_ERR"].includes(ev.code) && ev.retriable) {
            const originWorkspaceId = workspaceId;
            void (async () => {
              if (!isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)) return;
              await refreshSessionTaskRuns(sessionId);
              if (
                !isWorkspaceScopeCurrent(originWorkspaceId, originEpoch)
                || agStore.getSnapshot().activeTurns[sessionId]
                || selectSessionTurnState(agStore.getSnapshot(), sessionId).blockedByDecision
              ) {
                return;
              }
              const runs = agStore.getSnapshot().sessions.find((candidate) => candidate.id === sessionId)?.taskRuns ?? [];
              const run = runs.find((candidate) => candidate.status === "active");
              if (!run || resumedTaskRunIds.has(run.taskRunId)) return;
              resumedTaskRunIds.add(run.taskRunId);
              await startTurn("继续上次未完成的任务，从最后一个已完成块之后继续。", {
                autoContinue: true,
                internalContinuation: true,
                targetSessionId: sessionId,
                targetWorkspaceId: originWorkspaceId,
                continuation: { taskRunId: run.taskRunId },
                mentions: turnActiveDocPath ? [turnActiveDocPath] : [],
              });
            })().catch((error) => console.error("[ag-resume] task run resume failed", error));
          }
          // AG-1.0-TASKRUN-REWORK-INTENT-01：回合失败后刷新任务计划。
          void refreshSessionPlans(sessionId);
          agStore.clearTurnAction(sessionId, turnId);
          finish();
          break;
        case "route_updated":
          // F4：update_plan 推进计划步骤后即时刷新 TaskRunDock 投影。
          scheduleTaskProgressRefresh(sessionId);
          break;
        case "step_progress":
          // AG-1.0-TASKRUN-REWORK-IMP-UI-01：实时当前动作（信息流底部状态条，BR-SYS-STATE-008 不伪造）。
          agStore.setCurrentAction({
            sessionId,
            turnId,
            action: (["reading", "tool", "generating", "proposing", "deciding"].includes(ev.action)
              ? ev.action
              : "tool") as "reading" | "tool" | "generating" | "proposing" | "deciding",
            label: ev.label,
            detail: ev.detail,
          });
          // 任务开始/推进时同步刷新 TaskRun 与 TaskPlan，确保顶部任务编排栏即时出现并更新进度。
          scheduleTaskProgressRefresh(sessionId);
          break;
        case "session_context_budget":
          // AG-SESSION-UX-FORK-01：每轮装配后的冷静上下文占用；按会话隔离，绝不触发上限红警或阻断发送。
          agStore.setContextBudget({
            sessionId: ev.sessionId,
            usedTokens: ev.usedTokens,
            contextWindow: ev.contextWindow,
            compactedCount: ev.compactedCount,
            hasCheckpoint: ev.hasCheckpoint,
          });
          break;
        case "decision_request_proposed":
          // AwaitingDecision 是原 AgentTurn 的非终态等待；保存稳定身份并释放输入门控。
          agStore.setPendingDecision({
            sessionId,
            turnId,
            requestId: ev.requestId,
            kind: ev.kind,
            payload: ev.payload,
          });
          agStore.setCurrentAction({ sessionId, turnId, action: "deciding", label: "等待你的决策" });
          decisionTurns.set(ev.requestId, {
            requestId: ev.requestId,
            workspaceId,
            sessionId,
            turnId,
            activeTarget: turnActiveDocTarget,
            contextRevision,
            assistantMessageId: assistantId,
            prompt: effectivePrompt,
            references,
            mentions,
            blockRefs,
            modelBinding: selectedModel,
            requestSnapshot,
          });
          void saveCurrentTurn("draft", turnActiveDocPath);
          agStore.finishMessage(sessionId, assistantId);
          pausedForDecision = true;
          finish();
          break;
        case "decision_request_resolved":
          agStore.clearPendingDecision({ requestId: ev.requestId, sessionId, turnId });
          break;
        case "diff_proposed": {
          lastEditToolBlocked = false;
          // AI 经 propose_edit 生成了待裁决修改（PI-AG-08C）：投影为 diff 卡片；
          // 当前编辑器命中的块级 diff 会先进入 ED 草稿，accept 只确认，save 再落盘。
          const detail = (await loadDiffDetails([ev.diffId]).catch(() => []))
            .find((candidate) => candidate.diff_id === ev.diffId);
          if (!isWorkspaceScopeCurrent(workspaceId, originEpoch)) {
            terminalSeen = true;
            finish();
            return;
          }
          const eventBatch = {
            id: ev.proposalBatchId,
            groupIndex: ev.groupIndex,
            groupCount: ev.groupCount,
          };
          const projection = projectionFromDetail(ev.diffId, ev.relPath, detail, eventBatch);
          let title = `AI 建议修改 ${ev.relPath}`;
          let state: "pending" | "error" = "pending";
          let errorCode: string | undefined;
          const mappedBlockId =
            projection?.block_id ??
            (projection &&
            projection.patch_kind === "replace_block" &&
            typeof projection.block_index === "number" &&
            edStore.getSnapshot().openPath === ev.relPath
              ? (getActiveBlockSnapshotByIndex(projection.block_index)?.blockId ?? "")
              : "");
          if (!projection) {
            title = `⚠ 缺少修改载荷，请重试 · ${ev.relPath}`;
            state = "error";
            errorCode = detail?.projection
              ? "DE_PROPOSAL_BATCH_INVALID"
              : "DE_DIFF_PROJECTION_MISSING";
          } else if (
            projection.patch_kind === "replace_block" &&
            !mappedBlockId &&
            typeof projection.block_index !== "number"
          ) {
            title = `⚠ 缺少精准编辑目标，请复核 · ${ev.relPath}`;
            state = "error";
            errorCode = "ED_DRAFT_TARGET_MISSING";
          }
          devTrace("FE", state === "error" ? "WARN" : "INFO", "fe.diff_projected", `diffId=${ev.diffId} state=${state}${errorCode ? ` code=${errorCode}` : ""}`, {
            traceId: turnId,
            sessionId,
            meta: { diffId: ev.diffId, patchKind: projection?.patch_kind, state, errorCode },
          });
          const styleOpsPayload = projection ? parseStyleOps(projection.style_ops) : [];
          const blockOpsPayload = projection
            ? parseStructuredBlockEditPayload(projection.block_ops)
            : undefined;
          const tableOpsPayload = projection ? parseTableOps(projection.table_ops) : undefined;
          const rawImageOpsPayload = projection
            ? parseImageEditPayload(projection.image_ops)
            : null;
          if (
            projection?.patch_kind === "image_ops"
            && rawImageOpsPayload?.operations.some((operation) => operation.op === "insert_image")
          ) {
            const ed = edStore.getSnapshot();
            const activeHtml = projection.rel_path === ed.openPath
              ? getActiveDocumentContent(ed.editFormat, ed.contentFormat)
              : null;
            if (activeHtml !== null) {
              try {
                await ensureDocumentMediaDisplayBase(
                  projection.rel_path,
                  activeHtml,
                  ed.baseline,
                );
              } catch {
                // 下方统一投影为不可裁决图片载荷错误；不把本地绝对媒体路径回注模型。
              }
              if (!isWorkspaceScopeCurrent(workspaceId, originEpoch)) {
                terminalSeen = true;
                finish();
                return;
              }
            }
          }
          const imageOpsPayload = projection
            ? parseImageOps(projection.image_ops, projection.rel_path)
            : undefined;
          const udeBatchPayload = projection
            ? parseUdeBatchPayload(projection.ude_batch)
            : undefined;
          if (projection?.patch_kind === "ude_batch" && !udeBatchPayload) {
            title = `⚠ UDE 复合修改载荷无效，请重试 · ${ev.relPath}`;
            state = "error";
            errorCode = "AG_UDE_BATCH_INVALID";
          }
          if (projection?.patch_kind === "style_ops" && styleOpsPayload.length === 0) {
            title = `⚠ 样式修改载荷无效，请重试 · ${ev.relPath}`;
            state = "error";
            errorCode = "AG_STYLE_OPERATION_INVALID";
          }
          if (projection?.patch_kind === "block_ops" && !blockOpsPayload) {
            title = `⚠ 结构化块修改载荷无效，请重试 · ${ev.relPath}`;
            state = "error";
            errorCode = "AG_BLOCK_OPERATION_INVALID";
          }
          if (projection?.patch_kind === "image_ops" && !imageOpsPayload) {
            title = `⚠ 图片修改载荷无效，请重试 · ${ev.relPath}`;
            state = "error";
            errorCode = "AG_IMAGE_OPERATION_INVALID";
          }
          deStore.addDiff({
            diffId: ev.diffId,
            sessionId,
            turnId,
            taskRunId: ev.taskRunId,
            anchorMessageId: assistantId,
            createdAt: Date.now(),
            blockId: mappedBlockId,
            hostKind: projection?.host_kind ?? undefined,
            anchor: projection?.anchor ?? undefined,
            blockIndex: projection?.block_index ?? null,
            relPath: ev.relPath,
            locationLabel: projection?.location_label ?? "未知位置",
            patchKind: projection?.patch_kind,
            draftMode: projection?.draft_mode,
            snapshotSource: projection?.snapshot_source,
            baseSessionVersion: projection?.base_session_version ?? undefined,
            baseContentHash: projection?.base_content_hash ?? undefined,
            previewContinuationRequired: projection?.preview_checkpoint_required === true,
            title,
            before: projection?.before_text ?? "",
            // 仅对 HTML 富文本 replace_block 执行内联安全清洗；Markdown/纯文本原样保留 <T> 与尖括号链接。
            after: (projection?.patch_kind === "replace_block" && /\.(?:docx|html?)$/i.test(ev.relPath))
              ? sanitizeInlineHtml(projection?.after_text ?? "")
              : (projection?.after_text ?? ""),
            state,
            errorCode,
            // propose_edit 只创建 pending proposal；已有 LogicalState 的预览成功后才会记录已投影。
            draftPreviewState: projection?.draft_mode === "current_editor"
              ? (state === "pending" ? "queued" : "failed")
              : undefined,
            // 已打开非激活会话的预览同样保留用户接受/拒绝，不能以 readonly 代替卡片裁决。
            readonly: false,
            styleOps: styleOpsPayload.length ? styleOpsPayload.map(summarizeStyleOp) : undefined,
            styleOpsPayload: styleOpsPayload.length ? styleOpsPayload : undefined,
            blockOpsPayload,
            blockOps: blockOpsPayload?.operations.map((operation) => (
              `${operation.blockId} · ${operation.expectedNodeType}`
            )),
            proposalBatch: projection ? {
              id: projection.proposal_batch_id,
              groupIndex: projection.group_index,
              groupCount: projection.group_count,
            } : undefined,
            tableOpsPayload,
            tableOps: tableOpsPayload?.operations.map(summarizeTableOperation),
            imageOpsPayload,
            imageOps: imageOpsPayload?.operations.map(summarizeImageOperation),
            udeBatchPayload,
          });
          // 新 Proposal 不再自动让旧 pending 卡失效：分块任务需要多张卡并存并统一裁决。
          // 旧卡是否还能安全裁决由 accept/save 路径按实际基线校验，不在生成时静默改写生命周期。
          // 已打开非激活文档在 diff 返回时即受控预览到其 LogicalState；预览不自动接受。
          if (
            (projection?.draft_mode === "open_session" || projection?.draft_mode === "headless_session")
            && state === "pending"
          ) {
            await applyOpenSessionDiff(ev.diffId, () => isWorkspaceScopeCurrent(workspaceId, originEpoch));
            if (!isWorkspaceScopeCurrent(workspaceId, originEpoch)) {
              terminalSeen = true;
              finish();
              return;
            }
            void acknowledgePreview(ev.diffId);
          }
          // 消息片段（TERM-AG-011）：DiffCard 内嵌于回合内时序位置（紧随其产出工具/正文）。
          agStore.addDiffSegment(sessionId, assistantId, ev.diffId);
          void saveCurrentTurn("draft", turnActiveDocPath);
          break;
        }
        case "tool_request": {
          // 工具卡 executing（PI-AG-08D · P0/P1 降噪）：提取自然语言目标摘要，不暴露原始 JSON。
          const paramObj = typeof ev.params === "object" && ev.params ? (ev.params as Record<string, unknown>) : undefined;
          if (ev.toolName === "invoke_action") {
            const actionId = typeof paramObj?.action_id === "string"
              ? paramObj.action_id
              : (typeof paramObj?.actionId === "string" ? paramObj.actionId : "");
            if (actionId === "ast.save_preference" || actionId === "ast.revoke_memory") {
              memoryMutatingToolCallIds.add(ev.toolCallId);
            }
          }
          const friendlyDetail = humanizeToolParams(ev.toolName, paramObj);
          const toolCallId = agStore.addToolCall(sessionId, ev.toolName, friendlyDetail, {
            id: ev.toolCallId,
            turnId,
            anchorMessageId: assistantId,
          });
          // 消息片段（TERM-AG-011）：工具调用内嵌于正文时序位置。
          agStore.addToolSegment(sessionId, assistantId, toolCallId);
          void saveCurrentTurn("draft", turnActiveDocPath);
          break;
        }
        case "tool_result": {
          // 工具卡 done/failed（PI-AG-08D）。结果摘要作 detail。
          const r = (ev.result ?? "").toString();
          const mutatesMemory = memoryMutatingToolCallIds.delete(ev.toolCallId)
            || ev.toolName === "ast.save_preference"
            || ev.toolName === "ast.revoke_memory";
          if (ev.success && mutatesMemory) {
            // AST 记忆写入/撤销（含经 invoke_action 调用）后即时刷新左侧栏记忆库（BR-AST-DATA-002/003）。
            emitBinderEvent("binder:memory-changed");
          }
          const summary = r.slice(0, 80) + (!ev.success ? diagnosticSummary(failureDiagnostic(ev.diagnostic)) : "");
          let receipt: ToolCallReceiptV1 | undefined;
          try {
            if (ev.executionReceipt !== undefined) {
              const requested = agStore.getSnapshot().sessions.find(s => s.id === sessionId)?.toolCalls.find(t => t.id === ev.toolCallId);
              if (!requested || requested.name !== ev.toolName || requested.turnId !== turnId) throw new Error("AG_TOOL_RECEIPT_INVALID");
              receipt = validateToolCallReceipt(ev.executionReceipt,
                { workspaceId, sessionId, turnId, toolCallId: ev.toolCallId, toolName: requested.name }, ev.success, ev.evidenceIds);
              if (!ev.success && receipt.capabilityId === "document_edit" && receipt.completionStatus === "blocked") {
                lastEditToolBlocked = true;
              }
            }
            const existingDetail = agStore.getSnapshot().sessions
              .find((s) => s.id === sessionId)?.toolCalls
              .find((t) => t.id === ev.toolCallId)?.detail;
            const deliverables = ev.success && ev.toolName === "present_deliverables"
              ? parseDeliverablesResult(r) ?? undefined
              : undefined;
            const interactiveCard = ev.success && ev.toolName === "invoke_action"
              ? parseInteractiveCardResult(r) ?? undefined
              : undefined;
            const nextDetail = deliverables
              ? (deliverables.allVerified
                ? `已核验 ${deliverables.verifiedCount}/${deliverables.totalDeclared} 项交付物`
                : `缺失 ${deliverables.missingCount}/${deliverables.totalDeclared} 项交付物`)
              : interactiveCard
                ? `已展示安全配置卡（默认：${interactiveCard.defaultProvider} / ${interactiveCard.defaultModel}）`
              : ev.success && existingDetail
                ? existingDetail
                : (receipt ? `${summary} · ${receiptSummary(receipt)}` : summary || undefined);
            agStore.resolveToolCallById(sessionId, ev.toolCallId, ev.success, nextDetail, receipt, deliverables, interactiveCard);
          } catch {
            agStore.resolveToolCallById(sessionId, ev.toolCallId, false,
              "[AG_TOOL_RECEIPT_INVALID] 执行回执无法确认；请核对实际操作，不会自动重试。");
          }
          void saveCurrentTurn("draft", turnActiveDocPath);
          break;
        }
          default:
            break;
        }
        } finally {
          if (ev.type === "diff_proposed") {
            diffProposedInFlight = Math.max(0, diffProposedInFlight - 1);
          }
        }
      }).catch(interruptStart);
    };
    onEvent.onmessage = consumeEvent;

    void (async () => {
      let openDocSnapshots: OpenDocSnapshot[];
      let agentContextFacts: AgentContextFactsV2;
      const factBlockRefs = references.length ? [] : blockRefs;
      const selectionPaths = [...new Set([
        ...references.flatMap((r) => r.kind === "selection" ? [r.relPath] : []),
        ...factBlockRefs.map((r) => r.relPath),
      ])];
      try {
        // Preview admission consumes an exact versioned checkpoint before the model
        // can request context. Supply only that fresh snapshot, not a later callback.
        const previewPath = opts?.continuation?.previewDiffId
          ? deStore.getSnapshot().diffs.find(diff => diff.diffId === opts.continuation?.previewDiffId)?.relPath
          : undefined;
        const autoContinueTarget = opts?.autoContinue && opts.continuation?.taskRunId
          && turnActiveDocTarget.relPath ? [turnActiveDocTarget.relPath] : [];
        // 对显式 @引用的未打开可编辑文档（含原生 .docx 派生内存无头草稿）按需建立无头 LogicalState（失败静默回退，不阻断回合）
        const referencedDocPaths = [...new Set(
          references
            .filter((r): r is { kind: "doc"; relPath: string; label?: string } => r.kind === "doc")
            .map((r) => r.relPath)
            .filter((p) => isHeadlessEditablePath(p) && !edStore.getSnapshot().sessions[p]),
        )];
        const resolvedHeadlessPaths: string[] = [];
        if (referencedDocPaths.length > 0) {
          const created = await Promise.all(referencedDocPaths.map((p) => ensureHeadlessSession(p).catch(() => null)));
          for (const snap of created) {
            if (snap?.relPath) resolvedHeadlessPaths.push(snap.relPath);
          }
        }
        const captured = collectAgentContextV2(turnId, sessionId, turnActiveDocTarget, ++contextRevision, references, factBlockRefs, undefined,
          [...new Set([...selectionPaths, ...referencedDocPaths, ...resolvedHeadlessPaths, ...(previewPath ? [previewPath] : []), ...autoContinueTarget])]);
        openDocSnapshots = captured.snapshots;
        agentContextFacts = captured.facts;
      } catch (e) {
        if (decision) {
          let projected = false;
          try {
            await invoke("ag_cancel_turn", { sessionId, turnId });
            projected = await projectParkedCancellation(decision);
          } catch {
            decisionTurns.delete(decision.requestId);
          }
          if (projected) {
            finish();
            return;
          }
        }
        interruptStart(e);
        return;
      }
      const activeSnapshot = turnActiveDocPath
        ? openDocSnapshots.find((s) => s.relPath === turnActiveDocPath)
        : undefined;
      const activeDocContent = activeSnapshot?.content;
      const onContextRequest = new Channel<AgentContextRequest>();
      const admissionRevision = agentContextFacts.contextRevision;
      let contextInventory = agentContextFacts;
      const supplyContextNow = (request: AgentContextRequest) => {
        if (settled || terminalSeen || request.workspaceId !== workspaceId || request.sessionId !== sessionId || request.turnId !== turnId) return;
        if (!Number.isSafeInteger(request.contextRevision) || request.contextRevision <= admissionRevision) return;
        const missingHeadless = request.paths.filter(
          (p) => isHeadlessEditablePath(p) && !edStore.getSnapshot().sessions[p],
        );
        const runSupply = (extraPaths: string[] = []) => {
          if (settled || terminalSeen || request.workspaceId !== workspaceId || request.sessionId !== sessionId || request.turnId !== turnId) return;
          try {
            const captured = collectAgentContextV2(turnId, sessionId, turnActiveDocTarget, request.contextRevision, references, factBlockRefs, contextInventory, [...new Set([...request.paths, ...extraPaths, ...selectionPaths])], request.allDocuments);
            // Keep the admission inventory: backend owns accepted revision and repeated acquisition after a failed response.
            contextRevision = Math.max(contextRevision, request.contextRevision);
            contextInventory = captured.facts;
            void invoke("ag_supply_context", { response: { requestId: request.requestId, facts: captured.facts, snapshots: captured.snapshots } }).catch((error) => {
              console.warn("Agent context response rejected", error);
            });
          } catch (error) {
            // Identity loss cannot be repaired with old facts; cancel the owning turn rather than retarget it.
            console.warn("Agent context collection failed", error);
            void invoke("ag_cancel_turn", { sessionId, turnId }).catch((cancelError) => console.warn("Agent context cancellation failed", cancelError));
          }
        };
        if (missingHeadless.length > 0) {
          void Promise.all(missingHeadless.map((p) => ensureHeadlessSession(p).catch(() => null))).then((snaps) => {
            const extra = snaps.flatMap((s) => (s?.relPath ? [s.relPath] : []));
            runSupply(extra);
          });
        } else {
          runSupply();
        }
      };
      onContextRequest.onmessage = (request) => {
        // DIFF-P2-05：所有活跃宿主（TipTap / HtmlCanvasEditor / PlainTextEditor）均等待 queued 预览落位后再采集上下文
        const hasQueuedCurrentEditorPreview = () =>
          (getActiveEditor() !== null || getActiveEditorBinding() !== null)
          && deStore.getSnapshot().diffs.some((diff) =>
            diff.turnId === turnId
            && diff.state === "pending"
            && diff.draftMode === "current_editor"
            && diff.draftPreviewState === "queued",
          );
        if (diffProposedInFlight > 0 || hasQueuedCurrentEditorPreview()) {
          void (async () => {
            await eventWork.catch(() => undefined);
            const deadline = Date.now() + 300;
            while (hasQueuedCurrentEditorPreview() && Date.now() < deadline) {
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            supplyContextNow(request);
          })();
          return;
        }
        supplyContextNow(request);
      };
      backendInvocationStarted = true;
      if (clarification) clarifyingTurns.delete(sessionId);
      if (decision) decisionTurns.delete(decision.requestId);
      devTrace("FE", "INFO", "fe.turn_start", `kind=${opts?.continuation ? "continuation" : clarification ? "clarification" : "user"}`, {
        traceId: turnId,
        sessionId,
        meta: { activeDocPath: turnActiveDocPath ?? null, hasContinuation: Boolean(opts?.continuation) },
      });
      const sessionPermissionLevel =
        agStore.getSnapshot().sessions.find((s) => s.id === sessionId)?.permissionLevel ?? "standard";
      // Wave 4 F2（BR-AG-DATA-019）：随 ag_start_turn 透传前端已同步的公开 L3 模型描述符（零密钥），
      // 供冷启动且网关 /models 尚未就绪时兜底补全后端 MODEL_CATALOG_CACHE，保证跨会话视觉能力判定稳定一致。
      const selectedModelOption = selectedModel
        ? modelStore.getSnapshot().models.find(
            (entry) =>
              entry.provider.toLowerCase() === selectedModel.provider.toLowerCase()
              && entry.model.toLowerCase() === selectedModel.model.toLowerCase(),
          )
        : undefined;
      const startTurnPayload = {
        turnId,
        sessionId,
        runtimeProfile: AGENT_EDIT_RUNTIME_PROFILE,
        prompt: effectivePrompt,
        provider: selectedModel?.provider,
        model: selectedModel?.model,
        ...(selectedModelOption
          ? {
              modelDescriptor: {
                provider: selectedModelOption.provider,
                model: selectedModelOption.model,
                label: selectedModelOption.label,
                source: selectedModelOption.source,
                ...(selectedModelOption.driver ? { driver: selectedModelOption.driver } : {}),
                ...(selectedModelOption.limits ? { limits: selectedModelOption.limits } : {}),
                ...(selectedModelOption.capabilities ? { capabilities: selectedModelOption.capabilities } : {}),
              },
            }
          : {}),
        activeDocPath: turnActiveDocPath,
        activeDocContent,
        activeDocFormat: activeSnapshot?.editFormat ?? turnActiveDocTarget.editFormat, // text|html（docx 块编辑用，PI-AG-08F）
        openDocSnapshots,
        agentContextFacts,
        history, // 对话历史（PI-AG-09B，后端按预算保留最近）
        mentions: references.length ? [] : mentions, // 兼容旧路径；新路径走 references 防重复注入
        blockRefs: references.length ? [] : blockRefs, // 兼容旧路径；新路径走 references 防重复注入
        references, // 用户显式 ReferencePayload（A-AG-I-P-01 v1.6）
        ...(submittedAttachments.length > 0 ? { attachments: submittedAttachments } : {}),
        ...(sessionPermissionLevel !== "standard" ? { permissionLevel: sessionPermissionLevel } : {}),
        continuationTaskRunId: opts?.continuation?.taskRunId,
        continuationDecisionRequestId: opts?.continuation?.decisionRequestId,
        continuationPreviewDiffId: opts?.continuation?.previewDiffId,
        clarificationResume: Boolean(clarification),
        decisionResume: Boolean(decision),
        onEvent,
        onContextRequest,
      };
      const invokeStartTurn = async (): Promise<void> => {
        try {
          await invoke("ag_start_turn", startTurnPayload);
        } catch (error) {
          const errObj = error && typeof error === "object" ? (error as { code?: unknown; message?: unknown }) : null;
          const isManualUserTurn = !clarification && !decision && !opts?.autoContinue && !opts?.internalContinuation;
          const staleTurnId = typeof errObj?.message === "string"
            ? errObj.message.match(/会话已有进行中的回合:\s*([^\s]+)/)?.[1]
            : undefined;
          // 前后端内存态失步自愈（如前端 HMR/刷新清空 clarifyingTurns，而后端仍挂着旧澄清回合）：
          // 仅对用户显式新发送生效；先取消旧回合释放占坑（若写操作仍在结算，后端会以 AG_EFFECT_PENDING 阻止），
          // 成功后再重试一次当前新回合。
          if (errObj?.code === "AG_TURN_ACTIVE" && isManualUserTurn && staleTurnId && staleTurnId !== turnId) {
            devTrace("FE", "WARN", "fe.turn_stale_active_recovery", `staleTurnId=${staleTurnId}`, {
              traceId: turnId,
              sessionId,
              meta: { staleTurnId },
            });
            try {
              await invoke("ag_cancel_turn", { sessionId, turnId: staleTurnId });
            } catch (cancelErr) {
              const cancelCode = (cancelErr as { code?: unknown })?.code;
              if (cancelCode !== "AG_TURN_NOT_ACTIVE") throw cancelErr;
            }
            agStore.setTurnStatus(sessionId, staleTurnId, "cancelled");
            for (const [reqId, parked] of [...decisionTurns.entries()]) {
              if (parked.turnId === staleTurnId) {
                decisionTurns.delete(reqId);
                savedGroupWaits.delete(reqId);
              }
            }
            for (const [reqId, wait] of [...savedGroupWaits.entries()]) {
              if (wait.turnId === staleTurnId) savedGroupWaits.delete(reqId);
            }
            for (const [sid, parked] of [...clarifyingTurns.entries()]) {
              if (parked.turnId === staleTurnId) clarifyingTurns.delete(sid);
            }
            agStore.clearTurnPendingDecision(sessionId, staleTurnId);
            await invoke("ag_start_turn", startTurnPayload);
            return;
          }
          throw error;
        }
      };
      try {
        await invokeStartTurn();
        await eventWork;
        if (!terminalSeen && !pausedForClarification && !pausedForDecision) {
          const recovered = await listTurnEvents(turnId, agStore.lastTurnEventSeq(turnId));
          for (const event of recovered) consumeEvent(event);
          await eventWork;
        }
        if (!terminalSeen && !pausedForClarification && !pausedForDecision) {
          interruptStart({
            code: "AG_TURN_TERMINAL_MISSING",
            message: "Agent 回合结束但没有可恢复的终态事件",
          });
        }
      } catch (error) {
        interruptStart(error);
      }
    })();
  });
}

/** Phase 4 · 运行中轻量补充纠偏：不强杀当前回合，将用户补充写入后端 SteerInbox，在下一步平滑生效。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-006
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SteerTextAndTarget | out=SteeredTurn | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function steerActiveTurn(
  text: string,
  references: ReferencePayload[] = [],
  targetSessionId?: string,
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const snapshot = agStore.getSnapshot();
  const sessionId = targetSessionId ?? snapshot.activeSessionId;
  // 严格跨会话隔离：仅允许向本会话自己的活跃回合补充，禁止把会话 B 的排队提示注入会话 A。
  if (!sessionId || !snapshot.activeTurns[sessionId]) return false;
  try {
    const accepted = await invoke<boolean>("ag_steer_turn", { sessionId, text: trimmed, references });
    if (accepted) {
      agStore.pushMessage(sessionId, {
        id: `steer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: "user",
        content: `[补充纠偏] ${trimmed}`,
      });
    }
    return accepted;
  } catch {
    return false;
  }
}

/** 取消后端真实活动回合；成功返回只表示取消信号已送达，最终状态以 Channel 终态为准。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-007
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=OptionalSessionId | out=CancelledTurn | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export async function cancelActiveTurn(targetSessionId?: string): Promise<void> {
  const snapshot = agStore.getSnapshot();
  const sessionId = targetSessionId ?? snapshot.activeSessionId;
  const session = snapshot.sessions.find((candidate) => candidate.id === sessionId);
  bumpAutoContinueGeneration(sessionId);
  const clarification = clarifyingTurns.get(sessionId);
  const decision = [...decisionTurns.values()]
    .find((candidate) => candidate.sessionId === sessionId);
  const parked = clarification ?? decision;
  const turnId = snapshot.activeTurns[sessionId];
  const staleClarifyingMsg = !turnId && !parked
    ? [...(session?.messages ?? [])].reverse().find((m) => m.turnStatus === "clarifying" && m.turnId)
    : undefined;
  const active = turnId
    ? { sessionId, turnId }
    : parked ?? (staleClarifyingMsg?.turnId
      ? { sessionId, turnId: staleClarifyingMsg.turnId }
      : undefined);
  if (!active) return;
  try {
    await invoke("ag_cancel_turn", {
      sessionId: active.sessionId,
      turnId: active.turnId,
    });
    if (parked?.turnId === active.turnId) {
      const projected = await projectParkedCancellation(parked);
      if (!projected) {
        throw {
          code: "AG_TURN_TERMINAL_MISSING",
          message: "取消已返回，但没有可恢复的回合终态事件",
        };
      }
    }
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code !== "AG_TURN_NOT_ACTIVE") throw error;
    if (parked?.turnId === active.turnId) {
      const projected = await projectParkedCancellation(parked);
      if (!projected) throw error;
    }
  }
}

async function projectParkedCancellation(parked: ClarifyingTurnIdentity | DecisionTurnIdentity): Promise<boolean> {
  const events = await listTurnEvents(
    parked.turnId,
    agStore.lastTurnEventSeq(parked.turnId),
  );
  for (const event of events) {
    if (
      event.turnId !== parked.turnId ||
      !agStore.acceptTurnEvent(event.turnId, event.seq, event.type)
    ) {
      continue;
    }
    if (event.type === "chunk") agStore.appendToMessage(parked.sessionId, parked.assistantMessageId, event.text);
    if (event.type === "error" || (event.type === "done" && event.stopReason === "cancelled")) {
      devTrace("FE", "INFO", "fe.parked_replay_accepted", `seq=${event.seq} type=${event.type}`, {
        traceId: parked.turnId,
        sessionId: parked.sessionId,
        meta: { eventId: event.eventId, seq: event.seq, eventType: event.type },
      });
      if (clarifyingTurns.get(parked.sessionId)?.turnId === parked.turnId) {
        clarifyingTurns.delete(parked.sessionId);
      }
      if ("requestId" in parked) {
        decisionTurns.delete(parked.requestId);
        savedGroupWaits.delete(parked.requestId);
        agStore.setResourceSaveWait(parked.sessionId, parked.assistantMessageId);
        agStore.clearPendingDecision({ requestId: parked.requestId, sessionId: parked.sessionId, turnId: parked.turnId });
      }
      agStore.finishMessage(parked.sessionId, parked.assistantMessageId);
      const status = event.type === "error" ? "error" : "cancelled";
      agStore.setTurnStatus(parked.sessionId, parked.turnId, status);
      agStore.clearTurnAction(parked.sessionId, parked.turnId);
      void enqueueTurnSave(parked.sessionId, parked.turnId, status, undefined, undefined, parked.requestSnapshot);
      return true;
    }
  }
  return false;
}
