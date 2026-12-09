import { useRef, useSyncExternalStore } from "react";
import type { JSONContent } from "@tiptap/core";
import type {
  MessageContentPart,
  ReferencePayload,
  ReferenceTokenAttrs,
  StagedAttachmentRef,
} from "../services/referencePayload";

/**
 * AG 会话状态投影层（AG-TURN · SM-AG-01 · X-FORBID-007）。
 * messages 是 AgentTurn（TERM-AG-001）会话视图；toolCalls 是 ToolCall（TERM-AG-002）状态投影。
 * 回合权威事实归后端 append-only TurnEvent；前端只按 seq 归约呈现与输入门控，不消费并列状态广播。
 *
 * 多标签会话（PI-AG-UI-01）：会话分组是**呈现层组织**（运行期内存态，非后端业务态）；
 * 关闭标签=归档（本次运行内经「历史会话」可重开），跨重启持久化随 BR-AG-PERSIST-001
 * （agent_turns 接线批）落地，本结构按可持久化形状设计。
 */

/** 会话持久化兼容字段：Agent 1.0 运行时只开放 edit；build 仅保留后续 Profile 的加法式数据形状，不授予入口。 */
export type AgMode = "edit" | "build";

/** SYS I-P-01 P01: metadata only; identity is owned by the enclosing turn/event. */
export interface AgentFailureDiagnostic {
  version: 1;
  observedAt: "context_assembly" | "runtime" | "gate" | "finalizing" | "tool_validation" | "tool_execution" | "operation_post_processing" | "frontend_start" | "frontend_invoke" | "event_recovery";
  category: "core_context" | "model_protocol" | "authorization" | "professional_capability" | "ui_projection" | "unknown";
  rootCauseStatus: "unknown";
}

/** 回合级真实用量合计（输入/输出 token）；仅展示，不参与授权或预算门禁。 */
export interface MessageUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts?: MessageContentPart[];
  /** 通用多模态暂存附件轻量句柄列表（BR-REF-DATA-005 / TERM-REF-006）。 */
  attachments?: StagedAttachmentRef[];
  toolCalls?: ToolCallView[];
  streaming?: boolean;
  error?: boolean;
  /** 后端终态错误显式携带的重认证信号（如 AG_GATE_DENIED + reauthRequired: true）。 */
  reauthRequired?: boolean;
  turnId?: string;
  relPath?: string | null;
  turnStatus?: AgentTurnStatus;
  /** 后端 done 的阶段原因；completed 只表示回合结束。 */
  completionReason?: string;
  /** 关联任务实例 ID（来自 AgentTurnRecord.task_run_id 恢复投影）。 */
  taskRunId?: string;
  /** 应用启动中断清算标记：该 draft 属于已退出旧进程，可结合事实核验重试。 */
  restartInterrupted?: boolean;
  /** 已被用户显式「重新生成」替代的新回合 turnId（不篡改原 turnStatus 事实，仅用于前端收敛旧失败提示与去重）。 */
  retriedByTurnId?: string;
  /** 本进程真实活动回合的保存依赖入口；不持久恢复授权。 */
  awaitingResourceSave?: { requestId: string; path: string };
  /** 本地未完成诊断，不代表后端终态；持久化由 AgentTurn payload.failure 承载。 */
  turnFailure?: { code: string; message: string; retriable: boolean; diagnostic?: AgentFailureDiagnostic };
  /** 回合内消息片段（TERM-AG-011 · BR-AG-UI-001）：assistant 消息按事件到达顺序交错排列
   *  text/tool/diff 片段；缺省（legacy 历史/降级）时渲染层沉底布局，不丢失数据。 */
  segments?: TurnSegment[];
  /** 内部自动续行回合（decision_resolved / resource_saved 触发），UI 渲染轻量分隔线而非独立对话起手。 */
  internalContinuation?: boolean;
  /** 消息开始生成时间戳（ms，用于计算用时时长）。 */
  startedAt?: number;
  /** 消息完成时间戳（ms，用于展示结束时间与用时时长）。 */
  completedAt?: number;
  /** 回合终态的真实用量合计（本回合所有模型调用之和）。 */
  usage?: MessageUsage;
}

/** 回合内消息片段（TERM-AG-011）：text=流式累积正文 / tool=引用 ToolCall 卡 / diff=引用 DiffCard /
 * decision=用户决策回执（确认/取消与用户实际选择，只作展示缓存）。 */
export type TurnSegment =
  | { kind: "text"; text: string }
  | { kind: "tool"; toolCallId: string }
  | { kind: "diff"; diffId: string }
  | {
      kind: "decision";
      requestId: string;
      outcome: "confirm" | "cancel";
      question?: string;
      selectedLabel?: string;
      freeformText?: string;
      summary?: string;
      decisionKind?: string;
    };

export type AgentTurnStatus = "completed" | "error" | "cancelled" | "gate_rejected" | "draft" | "clarifying";

export interface AgentComposerDraft {
  doc: JSONContent;
  tokens: ReferenceTokenAttrs[];
  prompt: string;
  attachments?: StagedAttachmentRef[];
}

/** 运行期待发队列项（仅前端视图层待发队列，不代表已创建的后端 AgentTurn）。 */
export interface QueuedPromptItem {
  id: string;
  prompt: string;
  references: ReferencePayload[];
  displayParts: MessageContentPart[];
  attachments?: StagedAttachmentRef[];
  createdAt: number;
}

export const MAX_QUEUED_PROMPTS = 3;

const DRAFT_STORAGE_PREFIX = "binder.ag.draft.v1.";

function draftStorageKey(workspaceId: string, sessionId: string): string {
  return `${DRAFT_STORAGE_PREFIX}${encodeURIComponent(workspaceId)}.${encodeURIComponent(sessionId)}`;
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-002-QUERY-AG-AG-TURN-083
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-002
 * boundary: in=WorkspaceAndSessionId | out=PersistedComposerDraft | does_not=own_db_truth | consumer=BR-AG-PERSIST-002
 */
export function loadPersistedComposerDraft(workspaceId: string | undefined, sessionId: string): AgentComposerDraft | null {
  if (!workspaceId || typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(draftStorageKey(workspaceId, sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AgentComposerDraft>;
    if (!parsed || typeof parsed !== "object" || !parsed.doc || typeof parsed.prompt !== "string" || !Array.isArray(parsed.tokens)) {
      return null;
    }
    return {
      doc: parsed.doc,
      tokens: parsed.tokens,
      prompt: parsed.prompt,
      ...(Array.isArray(parsed.attachments) ? { attachments: parsed.attachments } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-002-EFFECT-AG-AG-TURN-129
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-002
 * boundary: in=WorkspaceSessionAndDraft | out=ComposerDraftSaved | effect=memory | does_not=own_db_truth | consumer=BR-AG-PERSIST-002
 */
export function savePersistedComposerDraft(workspaceId: string | undefined, sessionId: string, draft: AgentComposerDraft): void {
  if (!workspaceId || typeof window === "undefined" || !window.localStorage) return;
  try {
    const key = draftStorageKey(workspaceId, sessionId);
    if (!draft.prompt.trim() && draft.tokens.length === 0 && !(draft.attachments?.length)) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // 隐私模式或存储配额不足时静默降级
  }
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-002-EFFECT-AG-AG-TURN-130
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-002
 * boundary: in=WorkspaceAndSessionId | out=ComposerDraftCleared | effect=memory | does_not=own_db_truth | consumer=BR-AG-PERSIST-002
 */
export function clearPersistedComposerDraft(workspaceId: string | undefined, sessionId: string): void {
  if (!workspaceId || typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(draftStorageKey(workspaceId, sessionId));
  } catch {
    // 静默忽略
  }
}

export interface WorkspaceReferenceMutation {
  kind: "rename_resource" | "move_resource" | "delete_resource" | "discard_created_resource" | string;
  source_rel_path?: string | null;
  target_rel_path?: string | null;
  resource_kind: "file" | "folder";
}

function resourcePathMatches(candidate: string, source: string, resourceKind: string): boolean {
  return candidate === source || (resourceKind === "folder" && candidate.startsWith(`${source}/`));
}

function rewriteReferenceToken(
  token: ReferenceTokenAttrs,
  mutations: WorkspaceReferenceMutation[],
): ReferenceTokenAttrs | null {
  if (token.payload.kind !== "doc" && token.payload.kind !== "selection") return token;
  let next = token;
  for (const mutation of mutations) {
    const source = mutation.source_rel_path ?? "";
    const payload = next.payload;
    if (payload.kind !== "doc" && payload.kind !== "selection") return next;
    if (!source || !resourcePathMatches(payload.relPath, source, mutation.resource_kind)) continue;
    if (mutation.kind === "delete_resource" || mutation.kind === "discard_created_resource") return null;
    if ((mutation.kind === "rename_resource" || mutation.kind === "move_resource") && mutation.target_rel_path) {
      const relPath = mutation.resource_kind === "folder"
        ? `${mutation.target_rel_path}${payload.relPath.slice(source.length)}`
        : mutation.target_rel_path;
      const label = relPath.split("/").filter(Boolean).pop() ?? relPath;
      next = {
        ...next,
        label,
        payload: { ...payload, relPath, label },
      } as ReferenceTokenAttrs;
    }
  }
  return next;
}

function rewriteReferenceDocument(
  node: JSONContent,
  tokenById: Map<string, ReferenceTokenAttrs>,
): JSONContent | null {
  if (node.type === "referenceToken") {
    const refId = typeof node.attrs?.refId === "string" ? node.attrs.refId : "";
    const token = tokenById.get(refId);
    return token ? { ...node, attrs: token } : null;
  }
  if (!node.content) return node;
  return {
    ...node,
    content: node.content
      .map((child) => rewriteReferenceDocument(child, tokenById))
      .filter((child): child is JSONContent => Boolean(child)),
  };
}

/** ToolCall 6 状态（参考稿 §6.2，视觉互斥）。 */
export type ToolState =
  | "pending"
  | "executing"
  | "done"
  | "awaiting_confirmation"
  | "failed"
  | "skipped";

/** Immutable execution receipt; never an authorization or saved-document state. */
export interface ToolCallReceiptV1 {
  version: "tool-call-receipt-v1";
  workspaceId: string; sessionId: string; turnId: string;
  toolCallId: string; toolName: string; capabilityId: string; grantId: string; attempt: 1;
  executionStatus: "succeeded" | "rejected" | "failed";
  completionStatus: "completed" | "waiting" | "blocked";
  effectStatus: "not_applicable" | "not_started" | "proposal_created" | "resource_prepared" | "resource_executed" | "unknown";
  references: { kind: "decision_request" | "pending_diff" | "workspace_operation_plan"; id: string }[];
  failure: { code: string; retriable: boolean; reauthRequired: boolean } | null;
  evidenceIds: string[];
  nextAction: "none" | "await_user" | "respond_blocked" | "retry_explicitly" | "inspect_effect";
}

export interface DeliverableItemView {
  relPath: string;
  kind: string;
  description?: string;
  declaredStatus: string;
  exists: boolean;
  source: "active_editor" | "disk" | "missing";
  sizeBytes?: number;
}

export interface DeliverablesManifestView {
  title: string;
  summary: string;
  totalDeclared: number;
  verifiedCount: number;
  missingCount: number;
  allVerified: boolean;
  deliverables: DeliverableItemView[];
}

export interface InteractiveCardView {
  kind: "byok_setup";
  defaultProvider: string;
  defaultModel: string;
  userPastedKeyInChat?: boolean;
  note: string;
}

export interface ToolCallView {
  id: string;
  name: string;
  state: ToolState;
  detail?: string;
  readonly?: boolean;
  turnId?: string;
  anchorMessageId?: string;
  executionReceipt?: ToolCallReceiptV1;
  deliverables?: DeliverablesManifestView;
  interactiveCard?: InteractiveCardView;
}

/** 任务步骤态（TERM-AG-016 · SM-AG-04 steps）。 */
export type TaskStepViewStatus =
  | "candidate"
  | "active"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled";

/** 受限任务实例步骤（TERM-AG-016）。 */
export interface TaskStepView {
  stepId: string;
  kind: string; // tool / propose / read / confirm
  label: string;
  status: TaskStepViewStatus;
  dependsOn: string[];
  sourceEventId: string;
  sourceEventSeq: number;
  result?: string;
}

/** 受限任务实例状态（TERM-AG-015 · SM-AG-04）。 */
export type TaskRunViewStatus =
  | "projected"
  | "active"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

/** 受限任务实例（TERM-AG-015 · SM-AG-04）：会话内任务进度/步骤/确认点（只读呈现）。 */
export interface TaskRunView {
  taskRunId: string;
  sourceTurnIds: string[];
  throughSeq: number;
  goal: string;
  status: TaskRunViewStatus;
  observedSteps: TaskStepView[];
  waitingOn: string[];
  currentRouteRevision?: number;
  candidateSteps: TaskStepView[];
  createdAt: number;
  updatedAt: number;
}


/** AG-SESSION-UX-FORK-01 · 会话上下文占用快照（仅冷静展示，无上限红警、不阻断发送）。 */
export interface SessionContextBudget {
  sessionId: string;
  usedTokens: number;
  contextWindow: number;
  compactedCount: number;
  hasCheckpoint: boolean;
}
/** 回合实时当前动作（AG-1.0-TASKRUN-REWORK-IMP-UI-01 · step_progress，BR-SYS-STATE-008）。 */
export interface TurnCurrentAction {
  sessionId: string;
  turnId: string;
  action: "reading" | "tool" | "generating" | "proposing" | "deciding" | "previewing";
  label: string;
  detail?: string;
}

/** 任务级裁决请求（TERM-AG-017）：待用户裁决（confirm/cancel → ag.resolve_decision）。 */
export interface PendingDecisionView {
  sessionId?: string;
  turnId?: string;
  requestId: string;
  kind: string;
  payload?: unknown;
}

/** 任务计划步骤（TERM-AG-018 · TaskPlan）。 */
export interface TaskPlanStepView {
  stepId: string;
  kind: string;
  label: string;
  status: TaskStepViewStatus;
  dependsOn: string[];
  sourceEventId: string;
  sourceEventSeq: number;
  result?: string;
}

/** TaskPlan：当前 route revision 的可展示候选路线，不是执行清单。 */
export interface TaskPlanView {
  planId: string;
  taskRunId: string;
  throughSeq: number;
  routeRevision: number;
  summary: string;
  candidateSteps: TaskPlanStepView[];
}

/** 代理会话级三档权限级别（TERM-AG-032）：用户显式选择按会话记忆，新会话固定 standard。 */
export type AgentPermissionLevel = "readonly" | "standard" | "autonomous";

/** 一个标签会话（呈现层组织；持久化形状预留）。 */
export interface AgSession {
  id: string;
  /** 标签标题：新会话为「新对话」，首条用户消息后取其前缀。 */
  title: string;
  mode: AgMode;
  /** 会话级权限级别：用户显式选择按会话写入本机偏好并随重启恢复；新会话不继承，固定按 standard 呈现。 */
  permissionLevel?: AgentPermissionLevel;
  messages: ChatMessage[];
  toolCalls: ToolCallView[];
  createdAt: number;
  /** 标签已关闭（归档）：不显示为标签，可从历史会话重开。 */
  archived: boolean;
  /** 回合内容是否已经加载；历史恢复时仅活动会话 eager-load，其余点击懒加载。 */
  turnsLoaded: boolean;
  /** 仅为占位会话：应用尚未创建/恢复任何对话，不显示标签、不持久化。 */
  placeholder?: boolean;
  /** Session Fork 谱系：来源会话 id（AG-SESSION-UX-FORK-01）。 */
  parentSessionId?: string;
  /** Session Fork 谱系：分支锚定的来源回合 id。 */
  forkedFromTurnId?: string;
  /** 输入框草稿是标签级运行时状态，不随历史元数据持久化。 */
  composerDraft?: AgentComposerDraft;
  /** 会话 TaskRun 事件投影：仅复杂目标存在。 */
  taskRuns?: TaskRunView[];
  /** 最近复杂目标的当前候选路线投影。 */
  taskPlans?: TaskPlanView[];
  /** 运行期待发队列（上限 3 条；当前回合正常完成后按 FIFO 自动派发）。 */
  queuedPrompts?: QueuedPromptItem[];
}

export interface AgFloatMirrorSnapshot {
  sessions: AgSession[];
  activeSessionId: string;
  dockedSessionId: string | null;
  floatingSessionIds: string[];
  activeTurns: Record<string, string>;
  currentActions: Record<string, TurnCurrentAction>;
  pendingDecisions: Record<string, PendingDecisionView>;
  contextBudgets: Record<string, SessionContextBudget>;
}

export interface AgState {
  sessions: AgSession[];
  activeSessionId: string;
  /** 右侧停靠面板当前打开的唯一会话 ID；拖出悬浮或收起后为 null。 */
  dockedSessionId: string | null;
  /** 当前独立悬浮打开的会话 ID 列表（可多窗并行）。 */
  floatingSessionIds: string[];
  /**
   * 会话级活动回合（sessionId → turnId）。
   * 不同会话可并行生成；同一会话仍最多一个活动回合（后端 AG_TURN_ACTIVE 是权威守卫）。
   */
  activeTurns: Record<string, string>;
  /** append-only TurnEvent 的前端归约游标；只接受更大 seq，首终态后永久冻结。 */
  turnEventProjection: Record<string, { lastSeq: number; terminal: boolean }>;
  /** 会话级实时当前动作（sessionId → step_progress 动作）。 */
  currentActions: Record<string, TurnCurrentAction>;
  /** 会话级待用户裁决请求（sessionId → DecisionRequest）。 */
  pendingDecisions: Record<string, PendingDecisionView>;
  /** 会话级上下文占用快照（sessionId → session_context_budget，按会话隔离不串线）。 */
  contextBudgets: Record<string, SessionContextBudget>;
  /**
   * 活动会话派生投影（只读，由 deriveState 统一重算）。
   * UI 旧选择器与既有测试仍按「当前会话」读取；跨会话门控必须读 activeTurns/pendingDecisions/currentActions。
   */
  sending: boolean;
  activeTurn: { sessionId: string; turnId: string } | null;
  currentAction: TurnCurrentAction | null;
  /** 当前活动会话的上下文占用（无数据时为 null，UI 不得据此阻断发送）。 */
  contextBudget: SessionContextBudget | null;
  pendingDecision: PendingDecisionView | null;
}

const sid = () => `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** 把流式分片追加到消息片段序列的最后一个 text 段；最后一个段非 text 或无序列时新建 text 段。 */
function appendTextSegment(segments: TurnSegment[] | undefined, chunk: string): TurnSegment[] {
  const list = segments ?? [];
  const last = list[list.length - 1];
  if (last?.kind === "text") {
    return [...list.slice(0, -1), { ...last, text: last.text + chunk }];
  }
  return [...list, { kind: "text", text: chunk }];
}

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-019
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=NoInput | out=EmptyComposerDraft | does_not=own_decision
 */
export function emptyComposerDraft(): AgentComposerDraft {
  return {
    doc: { type: "doc", content: [{ type: "paragraph" }] },
    tokens: [],
    prompt: "",
  };
}

function withComposerDraft(s: AgSession): AgSession {
  return { ...s, composerDraft: s.composerDraft ?? emptyComposerDraft() };
}

/** 代理权限偏好的本机存储键（与模型选择、输入草稿同属客户端偏好，不含密钥/内容）。 */
const PERMISSION_PREF_STORAGE_KEY = "binder.ag.permission.v1";
const AGENT_PERMISSION_LEVELS: readonly AgentPermissionLevel[] = ["readonly", "standard", "autonomous"];

interface AgentPermissionPreference {
  /** 各会话的显式选择，用于重启恢复；新会话不继承此项。 */
  bySession: Record<string, AgentPermissionLevel>;
}

function isAgentPermissionLevel(value: unknown): value is AgentPermissionLevel {
  return typeof value === "string" && (AGENT_PERMISSION_LEVELS as readonly string[]).includes(value);
}

function permissionStorageAvailable(): boolean {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

/** 读取本机权限偏好；任何损坏/非法形状都回落“无偏好”（standard），不抛错阻断启动。 */
function loadAgentPermissionPreference(): AgentPermissionPreference {
  if (!permissionStorageAvailable()) return { bySession: {} };
  try {
    const raw = window.localStorage.getItem(PERMISSION_PREF_STORAGE_KEY);
    if (!raw) return { bySession: {} };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { bySession: {} };
    const record = parsed as { bySession?: unknown };
    const bySession: Record<string, AgentPermissionLevel> = {};
    if (record.bySession && typeof record.bySession === "object" && !Array.isArray(record.bySession)) {
      for (const [sessionId, level] of Object.entries(record.bySession as Record<string, unknown>)) {
        if (sessionId && isAgentPermissionLevel(level)) bySession[sessionId] = level;
      }
    }
    // 旧版本写入的 last 只在历史偏好里出现；新会话语义已改为固定 standard，读取时忽略。
    return { bySession };
  } catch {
    return { bySession: {} };
  }
}

function storeAgentPermissionPreference(preference: AgentPermissionPreference): void {
  if (!permissionStorageAvailable()) return;
  try {
    window.localStorage.setItem(PERMISSION_PREF_STORAGE_KEY, JSON.stringify(preference));
  } catch {
    // 存储不可写时只保留本次运行的会话态；不阻断回合，也不改变后端授权事实。
  }
}

/** 记录用户显式选择：只按会话保存；新会话不继承此偏好。 */
function rememberAgentPermission(sessionId: string, level: AgentPermissionLevel): void {
  const preference = loadAgentPermissionPreference();
  storeAgentPermissionPreference({
    bySession: { ...preference.bySession, [sessionId]: level },
  });
}

/** 删除会话时清理其偏好。 */
function forgetAgentPermission(sessionId: string): void {
  const preference = loadAgentPermissionPreference();
  if (!(sessionId in preference.bySession)) return;
  const bySession = { ...preference.bySession };
  delete bySession[sessionId];
  storeAgentPermissionPreference({ bySession });
}

function blankSession(placeholder = false): AgSession {
  return {
    id: sid(),
    title: "新对话",
    mode: "edit",
    messages: [],
    toolCalls: [],
    createdAt: Date.now(),
    archived: false,
    turnsLoaded: true,
    ...(placeholder ? { placeholder: true } : {}),
    composerDraft: emptyComposerDraft(),
  };
}

const initial = blankSession(true);
let state: AgState = {
  sessions: [initial],
  activeSessionId: initial.id,
  dockedSessionId: null,
  floatingSessionIds: [],
  activeTurns: {},
  turnEventProjection: {},
  currentActions: {},
  contextBudgets: {},
  pendingDecisions: {},
  sending: false,
  activeTurn: null,
  currentAction: null,
  contextBudget: null,
  pendingDecision: null,
};
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/**
 * 重算活动会话派生投影。会话级映射是唯一事实源，避免 sending/activeTurn 多源漂移。
 * 回落顺序：活动会话 → 任一已知会话（兼容旧的单槽读取与历史测试）。
 */
function deriveState(next: AgState): AgState {
  const activeTurnId = next.activeTurns[next.activeSessionId];
  const fallbackTurn = activeTurnId
    ? null
    : Object.entries(next.activeTurns)[0];
  const activeDecision = next.pendingDecisions[next.activeSessionId];
  const activeAction = next.currentActions[next.activeSessionId];
  return {
    ...next,
    sending: Object.keys(next.activeTurns).length > 0,
    activeTurn: activeTurnId
      ? { sessionId: next.activeSessionId, turnId: activeTurnId }
      : fallbackTurn
        ? { sessionId: fallbackTurn[0], turnId: fallbackTurn[1] }
        : null,
    pendingDecision: activeDecision ?? Object.values(next.pendingDecisions)[0] ?? null,
    currentAction: activeAction ?? Object.values(next.currentActions)[0] ?? null,
  contextBudget: next.contextBudgets?.[next.activeSessionId] ?? null,
  };
}

function setState(patch: Partial<AgState>) {
  state = deriveState({ ...state, ...patch });
  emit();
}
function mapSession(id: string, fn: (s: AgSession) => AgSession) {
  setState({ sessions: state.sessions.map((s) => (s.id === id ? fn(s) : s)) });
}

/** 取活动会话（恒存在：关闭最后一个标签会自动新建）。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-QUERY-AG-AG-TURN-075
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=AgState | out=ActiveAgSession | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function activeSession(s: AgState): AgSession {
  return s.sessions.find((x) => x.id === s.activeSessionId) ?? s.sessions[0];
}

/** 窗口打开态唯一真源：右侧停靠槽（最多 1 个）或独立悬浮窗集合。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-QUERY-AG-AG-TURN-076
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=AgStateAndSessionId | out=WindowOpenBoolean | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function isSessionWindowOpen(s: AgState, sessionId: string): boolean {
  return s.dockedSessionId === sessionId || s.floatingSessionIds.includes(sessionId);
}

export const agStore = {
  subscribe(cb: () => void) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  getSnapshot(): AgState {
    return state;
  },

  /** 无对话空态：保留一个不显示/不持久化的占位会话，等待用户新建或从历史打开。 */
  resetEmpty() {
    const fresh = blankSession(true);
    setState({
      sessions: [fresh],
      activeSessionId: fresh.id,
      dockedSessionId: null,
      floatingSessionIds: [],
      activeTurns: {},
      turnEventProjection: {},
      currentActions: {},
      pendingDecisions: {},
    });
  },

  reset() {
    const fresh = blankSession();
    setState({
      sessions: [fresh],
      activeSessionId: fresh.id,
      dockedSessionId: fresh.id,
      floatingSessionIds: [],
      activeTurns: {},
      turnEventProjection: {},
      currentActions: {},
      pendingDecisions: {},
    });
  },

  hydrateSessions(sessions: AgSession[], activeSessionId?: string) {
    const preference = loadAgentPermissionPreference();
    const loaded = sessions
      .filter((s) => !s.placeholder)
      .map((s) => {
        const stored = preference.bySession[s.id];
        return withComposerDraft(stored ? { ...s, permissionLevel: stored } : s);
      });
    const next = loaded.length ? loaded : [blankSession(true)];
    const hasRealSession = loaded.length > 0;
    const active =
      (activeSessionId && next.some((s) => s.id === activeSessionId) && activeSessionId) ||
      next.find((s) => !s.archived)?.id ||
      next[0].id;
    const keptFloating = state.floatingSessionIds.filter((fid) => next.some((s) => s.id === fid));
    const docked = hasRealSession && !keptFloating.includes(active) ? active : null;
    setState({
      sessions: next,
      activeSessionId: active,
      dockedSessionId: docked,
      floatingSessionIds: keptFloating,
      activeTurns: {},
      turnEventProjection: {},
      currentActions: {},
      pendingDecisions: {},
    });
  },

  hydrateSessionTurns(sessionId: string, messages: ChatMessage[], toolCalls: ToolCallView[]) {
    mapSession(sessionId, (s) => ({ ...s, messages, toolCalls, turnsLoaded: true }));
  },

  /** 独立悬浮窗口镜像水合：仅用于 `mode=agent-float` 窗口接收主窗口实时投影。 */
  hydrateFloatMirror(snapshot: AgFloatMirrorSnapshot) {
    const localDraftById = new Map<string, AgentComposerDraft>();
    for (const session of state.sessions) {
      const draft = session.composerDraft;
      if (
        draft
        && (draft.prompt.trim() || draft.tokens.length > 0 || (draft.attachments?.length ?? 0) > 0)
      ) {
        localDraftById.set(session.id, draft);
      }
    }
    const mergedSessions = snapshot.sessions.map((session) => {
      const localDraft = localDraftById.get(session.id);
      return localDraft ? { ...session, composerDraft: localDraft } : session;
    });
    setState({
      sessions: mergedSessions,
      activeSessionId: snapshot.activeSessionId,
      dockedSessionId: snapshot.dockedSessionId,
      floatingSessionIds: snapshot.floatingSessionIds,
      activeTurns: snapshot.activeTurns,
      currentActions: snapshot.currentActions,
      pendingDecisions: snapshot.pendingDecisions,
      contextBudgets: snapshot.contextBudgets,
    });
  },

  // ── 会话与窗口宿主状态操作 ────────────────────────────────────────
  /** 新建会话并在右侧停靠槽打开；新会话权限固定按 standard 呈现，不继承其他会话的显式选择。 */
  newSession(): string {
    const s = blankSession();
    setState({
      sessions: [...state.sessions.filter((session) => !session.placeholder), s],
      activeSessionId: s.id,
      dockedSessionId: s.id,
    });
    return s.id;
  },
  /** 切换/在右侧停靠槽打开会话（已悬浮的会话不重复占右侧槽，由调用方聚焦对应悬浮窗）。 */
  switchSession(id: string) {
    if (!state.sessions.some((s) => s.id === id)) return;
    if (state.floatingSessionIds.includes(id)) {
      setState({ activeSessionId: id });
      return;
    }
    setState({
      sessions: state.sessions
        .filter((s) => !s.placeholder || s.id === id)
        .map((s) => (s.id === id ? { ...s, archived: false, placeholder: undefined } : s)),
      activeSessionId: id,
      dockedSessionId: id,
    });
  },
  /** 将指定会话从右侧停靠槽脱离为独立悬浮窗口；若为当前停靠会话则清空右侧槽。 */
  detachSessionToFloat(id: string) {
    if (!state.sessions.some((s) => s.id === id && !s.placeholder)) return;
    const floatingSessionIds = state.floatingSessionIds.includes(id)
      ? state.floatingSessionIds
      : [...state.floatingSessionIds, id];
    const dockedSessionId = state.dockedSessionId === id ? null : state.dockedSessionId;
    setState({
      dockedSessionId,
      floatingSessionIds,
      activeSessionId: dockedSessionId ?? id,
    });
  },
  /** 将悬浮窗口重新粘合回右侧停靠槽（替换原停靠会话，原停靠会话退回未打开状态）。 */
  redockSessionFromFloat(id: string) {
    if (!state.sessions.some((s) => s.id === id)) return;
    const floatingSessionIds = state.floatingSessionIds.filter((fid) => fid !== id);
    setState({
      sessions: state.sessions
        .filter((s) => !s.placeholder || s.id === id)
        .map((s) => (s.id === id ? { ...s, archived: false, placeholder: undefined } : s)),
      dockedSessionId: id,
      floatingSessionIds,
      activeSessionId: id,
    });
  },
  /** 关闭独立悬浮窗口并同步清除其打开状态（不删除历史记录）。 */
  closeFloatingSession(id: string) {
    if (!state.floatingSessionIds.includes(id)) return;
    const floatingSessionIds = state.floatingSessionIds.filter((fid) => fid !== id);
    const activeSessionId = state.dockedSessionId ?? floatingSessionIds[0] ?? state.activeSessionId;
    setState({ floatingSessionIds, activeSessionId });
  },
  /** 关闭右侧停靠槽（清空停靠打开态）。 */
  closeDockedSession() {
    if (state.dockedSessionId === null) return;
    setState({ dockedSessionId: null });
  },
  /** 关闭标签=归档（历史可重开）；若为右侧停靠会话则同步切换或清空停靠态。 */
  closeSession(id: string) {
    const sessions = state.sessions
      .filter((s) => !s.placeholder)
      .map((s) => (s.id === id ? { ...s, archived: true } : s));
    const floatingSessionIds = state.floatingSessionIds.filter((fid) => fid !== id);
    let activeSessionId = state.activeSessionId;
    let dockedSessionId = state.dockedSessionId === id ? null : state.dockedSessionId;
    if (activeSessionId === id) {
      const open = sessions.filter((s) => !s.archived && !floatingSessionIds.includes(s.id));
      if (open.length > 0) {
        activeSessionId = open[open.length - 1].id;
        dockedSessionId = activeSessionId;
        setState({ sessions, activeSessionId, dockedSessionId, floatingSessionIds });
      } else {
        const fresh = blankSession(true);
        setState({ sessions: [...sessions, fresh], activeSessionId: fresh.id, dockedSessionId: null, floatingSessionIds });
      }
      return;
    }
    setState({ sessions, activeSessionId, dockedSessionId, floatingSessionIds });
  },
  /** 删除会话=移除会话及其历史投影；用于用户确认删除已持久化会话记录。 */
  deleteSession(id: string) {
    const removed = state.sessions.find((s) => s.id === id);
    if (removed) forgetAgentPermission(id);
    const removedTurnIds = new Set<string>();
    if (removed) {
      for (const m of removed.messages) {
        if (m.turnId) removedTurnIds.add(m.turnId);
      }
      for (const tc of removed.toolCalls) {
        if (tc.turnId) removedTurnIds.add(tc.turnId);
      }
    }
    const nextTurnEventProjection = removedTurnIds.size > 0
      ? Object.fromEntries(
          Object.entries(state.turnEventProjection).filter(([turnId]) => !removedTurnIds.has(turnId)),
        )
      : state.turnEventProjection;
    const sessions = state.sessions.filter((s) => s.id !== id);
    const floatingSessionIds = state.floatingSessionIds.filter((fid) => fid !== id);
    const nextActiveTurns = { ...state.activeTurns };
    delete nextActiveTurns[id];
    const nextPendingDecisions = { ...state.pendingDecisions };
    delete nextPendingDecisions[id];
    const nextCurrentActions = { ...state.currentActions };
    delete nextCurrentActions[id];
    if (!sessions.length) {
      const fresh = blankSession(true);
      setState({
        sessions: [fresh],
        activeSessionId: fresh.id,
        dockedSessionId: null,
        floatingSessionIds: [],
        activeTurns: {},
        turnEventProjection: nextTurnEventProjection,
        currentActions: {},
        pendingDecisions: {},
      });
      return;
    }
    const nextDocked =
      state.dockedSessionId === id
        ? (sessions.find((s) => !s.archived && !s.placeholder && !floatingSessionIds.includes(s.id))?.id ?? null)
        : state.dockedSessionId;
    const activeSessionId =
      state.activeSessionId === id
        ? nextDocked ?? floatingSessionIds[0] ?? sessions[0].id
        : state.activeSessionId;
    setState({
      sessions,
      activeSessionId,
      dockedSessionId: nextDocked,
      floatingSessionIds,
      activeTurns: nextActiveTurns,
      turnEventProjection: nextTurnEventProjection,
      currentActions: nextCurrentActions,
      pendingDecisions: nextPendingDecisions,
    });
  },
  /** AG-1.0-IMP-TASKRUN-UI-01：投影会话受限任务实例（只读，不伪造进度，BR-SYS-STATE-008）。 */
  hydrateSessionTaskRuns(sessionId: string, taskRuns: TaskRunView[]) {
    mapSession(sessionId, (s) => ({ ...s, taskRuns }));
  },
  /** AG-1.0-TASKRUN-REWORK-CONTINUE-01：投影会话任务计划（TERM-AG-018，可展示操作计划）。 */
  hydrateSessionPlans(sessionId: string, taskPlans: TaskPlanView[]) {
    mapSession(sessionId, (s) => ({ ...s, taskPlans }));
  },
  /** AG-1.0-TASKRUN-REWORK-IMP-UI-01：回合实时当前动作（step_progress 驱动，按会话隔离）。 */
  setCurrentAction(action: TurnCurrentAction | null) {
    if (!action) {
      setState({ currentActions: {} });
      return;
    }
    setState({ currentActions: { ...state.currentActions, [action.sessionId]: action } });
  },
  /** AG-SESSION-UX-FORK-01：更新指定会话的上下文占用快照（冷静展示，不做任何上限阻断）。 */
  setContextBudget(budget: SessionContextBudget) {
    setState({
      contextBudgets: { ...state.contextBudgets, [budget.sessionId]: budget },
    });
  },
  /** AG-1.0-TASKRUN-REWORK-IMP-UI-01：待裁决任务级请求（DecisionRequest proposed，按会话隔离）。 */
  setPendingDecision(decision: PendingDecisionView | null) {
    // Legacy workspace-timeline requests may omit sessionId; bind once at admission, never at render/receipt time.
    if (!decision) {
      setState({ pendingDecisions: {} });
      return;
    }
    const boundSessionId = decision.sessionId ?? state.activeSessionId;
    const bound: PendingDecisionView = { ...decision, sessionId: boundSessionId };
    setState({ pendingDecisions: { ...state.pendingDecisions, [boundSessionId]: bound } });
  },
  /**
   * @GOV
   * codes: BR-SYS-STATE-007-EFFECT-AG-AG-TURN-059, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-059
   * type: EFFECT
   * chain: AG-TURN
   * rules: BR-SYS-STATE-007, BR-SYS-STATE-008
   * term_ref: TERM-AG-017
   * boundary: in=ExpectedDecisionRequestIdentity | out=MatchingPendingDecisionAndOwnedWaitingActionCleared | does_not=clearNewerDecisionRequestOrOtherTurnAction | consumer=BR-SYS-STATE-007,BR-SYS-STATE-008
   */
  clearPendingDecision(expected: Pick<PendingDecisionView, "requestId" | "sessionId" | "turnId">): boolean {
    const sessionId = expected.sessionId;
    if (!sessionId) return false;
    const pending = state.pendingDecisions[sessionId];
    if (!pending || pending.requestId !== expected.requestId || pending.sessionId !== sessionId) return false;
    if (pending.turnId && expected.turnId && pending.turnId !== expected.turnId) return false;
    const nextPendingDecisions = { ...state.pendingDecisions };
    delete nextPendingDecisions[sessionId];
    const action = state.currentActions[sessionId];
    const clearsAction = action?.action === "deciding"
      && action.sessionId === sessionId
      && (!expected.turnId || action.turnId === expected.turnId);
    const nextCurrentActions = clearsAction ? { ...state.currentActions } : state.currentActions;
    if (clearsAction) delete nextCurrentActions[sessionId];
    setState({ pendingDecisions: nextPendingDecisions, currentActions: nextCurrentActions });
    return true;
  },
  /** F4：回合进入终态（done / error）时清除归属该回合的残留待裁决项，防止异步 DiffCard 场景误锁 Composer。 */
  clearTurnPendingDecision(sessionId: string, turnId: string): boolean {
    const pending = state.pendingDecisions[sessionId];
    if (!pending || pending.turnId !== turnId) return false;
    return agStore.clearPendingDecision({
      requestId: pending.requestId,
      sessionId,
      turnId,
    });
  },
  /** Clear only the exact action object installed by this asynchronous caller. */
  clearCurrentAction(expected: TurnCurrentAction) {
    if (state.currentActions[expected.sessionId] !== expected) return;
    const next = { ...state.currentActions };
    delete next[expected.sessionId];
    setState({ currentActions: next });
  },
  /** Terminal/interrupt events may only clear the action owned by their AgentTurn. */
  clearTurnAction(sessionId: string, turnId: string) {
    const current = state.currentActions[sessionId];
    if (!current || current.turnId !== turnId) return;
    const next = { ...state.currentActions };
    delete next[sessionId];
    setState({ currentActions: next });
  },
  /** 设定指定或活动会话模式（编辑/代理构建，TERM-AG-006/007）。 */
  setMode(mode: AgMode, sessionId?: string) {
    mapSession(sessionId ?? state.activeSessionId, (s) => ({ ...s, mode }));
  },
  /** 设定指定会话的权限级别（TERM-AG-032；显式选择按会话记入本机偏好，运行中切换仅作用于下一回合）。 */
  setSessionPermissionLevel(sessionId: string, permissionLevel: AgentPermissionLevel) {
    if (!state.sessions.some((s) => s.id === sessionId)) return;
    mapSession(sessionId, (s) => ({ ...s, permissionLevel }));
    rememberAgentPermission(sessionId, permissionLevel);
  },
  /** 保存指定会话的输入框草稿；仅运行时使用，不触发历史持久化。 */
  setComposerDraft(sessionId: string, draft: AgentComposerDraft) {
    mapSession(sessionId, (s) => ({ ...s, composerDraft: draft }));
  },
  clearComposerDraft(sessionId: string) {
    mapSession(sessionId, (s) => ({ ...s, composerDraft: emptyComposerDraft() }));
  },
  /** WorkspaceOperation 成功回执驱动引用同步：重命名/移动重绑路径，删除移除失效引用。 */
  reconcileResourceReferences(mutations: WorkspaceReferenceMutation[]) {
    if (!mutations.length) return;
    setState({
      sessions: state.sessions.map((session) => {
        const draft = session.composerDraft;
        if (!draft?.tokens.length) return session;
        const tokens = draft.tokens
          .map((token) => rewriteReferenceToken(token, mutations))
          .filter((token): token is ReferenceTokenAttrs => Boolean(token));
        const tokenById = new Map(tokens.map((token) => [token.refId, token]));
        const doc = rewriteReferenceDocument(draft.doc, tokenById) ?? emptyComposerDraft().doc;
        return { ...session, composerDraft: { ...draft, doc, tokens } };
      }),
    });
  },

  // ── 回合门控（TurnEvent 投影，按会话隔离） ────────────────────────
  setActiveTurn(sessionId: string, turnId: string) {
    if (state.turnEventProjection[turnId]?.terminal) return;
    setState({ activeTurns: { ...state.activeTurns, [sessionId]: turnId } });
  },
  clearActiveTurn(turnId?: string) {
    if (!turnId) {
      if (!Object.keys(state.activeTurns).length) return;
      setState({ activeTurns: {} });
      return;
    }
    const next = Object.fromEntries(
      Object.entries(state.activeTurns).filter(([, id]) => id !== turnId),
    );
    if (Object.keys(next).length === Object.keys(state.activeTurns).length) return;
    setState({ activeTurns: next });
  },
  /**
   * @GOV
   * codes:    BR-AG-OBS-001-EFFECT-AG-AG-TURN-042, BR-AG-STATE-001-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-042, BR-SYS-STATE-008-EFFECT-AG-AG-TURN-042
   * type:     EFFECT
   * chain:    AG-TURN
   * rules:    BR-AG-OBS-001, BR-AG-STATE-001, BR-SYS-STATE-007, BR-SYS-STATE-008
   * term_ref: TERM-AG-022
   * boundary: in=OrderedSafeTurnEventIdentityAndKind | out=MonotonicFrontendTurnProjectionCursorAndInputGate | consumer=BR-AG-STATE-001,BR-AG-OBS-001,BR-SYS-STATE-007,BR-SYS-STATE-008| does_not=acceptDuplicateOutOfOrderWrongTurnOrPostTerminalEventOrDeriveExecutionFromCardState
   */
  acceptTurnEvent(turnId: string, eventSeq: number, eventType: string): boolean {
    const current = state.turnEventProjection[turnId] ?? { lastSeq: 0, terminal: false };
    if (!Number.isSafeInteger(eventSeq) || eventSeq <= current.lastSeq || current.terminal) {
      return false;
    }
    const terminal = eventType === "done" || eventType === "error";
    const waiting = eventType === "clarification_required" || eventType === "decision_request_proposed";
    const owner = Object.entries(state.activeTurns).find(([, id]) => id === turnId);
    const nextProjection = {
      ...state.turnEventProjection,
      [turnId]: { lastSeq: eventSeq, terminal },
    };
    // 终态/等待只释放拥有该 turn 的会话，绝不跨会话清理。
    if (!owner || !(terminal || waiting)) {
      // P2 性能优化：流式 chunk 等高频事件若未改变会话活动态，仅推进内部游标，
      // 不触发无意义的全局 React 重渲（由随后的 appendToMessage 统一通知）。
      state = { ...state, turnEventProjection: nextProjection };
      return true;
    }
    const nextActiveTurns = { ...state.activeTurns };
    delete nextActiveTurns[owner[0]];
    setState({ turnEventProjection: nextProjection, activeTurns: nextActiveTurns });
    return true;
  },
  seedTurnEventProjection(turnId: string, lastSeq: number, terminal: boolean) {
    const current = state.turnEventProjection[turnId];
    if (current && current.lastSeq >= lastSeq && (current.terminal || !terminal)) return;
    setState({
      turnEventProjection: {
        ...state.turnEventProjection,
        [turnId]: {
          lastSeq: Math.max(current?.lastSeq ?? 0, lastSeq),
          terminal: Boolean(current?.terminal || terminal),
        },
      },
    });
  },
  lastTurnEventSeq(turnId: string): number {
    return state.turnEventProjection[turnId]?.lastSeq ?? 0;
  },
  // ── 消息 / 工具卡（按会话定位：流式期间切标签不串会话） ───────────
  pushMessage(sessionId: string, msg: ChatMessage) {
    const normalized: ChatMessage = msg.role === "assistant" && msg.streaming && msg.startedAt === undefined
      ? { ...msg, startedAt: Date.now() }
      : msg;
    mapSession(sessionId, (s) => ({
      ...s,
      messages: [...s.messages, normalized],
      // 首条用户消息作为标签标题（截前 12 字）。
      title:
        s.title === "新对话" && normalized.role === "user" && normalized.content.trim()
          ? normalized.content.trim().slice(0, 12)
          : s.title,
    }));
  },
  /**
   * 将用户补充说明并入原 AgentTurn 的 user message，并恢复原 assistant message 的流式投影。
   * 只更新同 turnId 现有消息，不创建第二个 AgentTurn 或伪造新的 assistant 身份。
   */
  resumeClarifyingTurn(
    sessionId: string,
    turnId: string,
    clarification: string,
    clarificationParts?: MessageContentPart[],
  ) {
    const prefix = "\n\n补充说明：";
    mapSession(sessionId, (session) => ({
      ...session,
      messages: session.messages.map((message) => {
        if (message.turnId !== turnId) return message;
        if (message.role === "assistant") {
          return { ...message, streaming: true, completedAt: undefined, turnStatus: "draft" };
        }
        const content = `${message.content}${prefix}${clarification}`;
        let parts = message.parts;
        if (clarificationParts?.length) {
          parts = message.parts?.length
            ? [...message.parts, { type: "text", text: prefix }, ...clarificationParts]
            : [{ type: "text", text: `${message.content}${prefix}` }, ...clarificationParts];
        } else if (message.parts?.length) {
          parts = [...message.parts, { type: "text", text: `${prefix}${clarification}` }];
        }
        return { ...message, content, parts, turnStatus: "draft" };
      }),
    }));
  },
  /** 追加流式分片到指定会话的指定消息；同步追加到消息片段序列的最后一个 text 段（无则创建）。 */
  appendToMessage(sessionId: string, id: string, chunk: string) {
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.id === id
          ? {
              ...m,
              content: m.content + chunk,
              segments: appendTextSegment(m.segments, chunk),
            }
          : m,
      ),
    }));
  },
  /** 保存等待仅是原活动回合的可见操作入口，不恢复执行授权。 */
  setResourceSaveWait(sessionId: string, id: string, wait?: ChatMessage["awaitingResourceSave"]) {
    mapSession(sessionId,s=>({...s,messages:s.messages.map(m=>m.id===id?{...m,awaitingResourceSave:wait}:m)}));
  },
  /** 关闭当前 text 段并追加 tool 段（TERM-AG-011）：工具调用在正文时序位置内嵌。 */
  addToolSegment(sessionId: string, id: string, toolCallId: string) {
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.id === id ? { ...m, segments: [...(m.segments ?? []), { kind: "tool", toolCallId }] } : m,
      ),
    }));
  },
  /** 追加 diff 段（TERM-AG-011）：DiffCard 紧跟其产出的工具调用/正文时序位置。 */
  addDiffSegment(sessionId: string, id: string, diffId: string) {
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.id === id ? { ...m, segments: [...(m.segments ?? []), { kind: "diff", diffId }] } : m,
      ),
    }));
  },
  /**
   * 追加用户决策回执段（TERM-AG-011 · AG-DECISION-RECEIPT-01）：记录用户实际确认/取消的内容，
   * 随 assistantMessage.segments 持久化；同一 requestId 幂等，不新增 role=user 消息。
   */
  addDecisionSegment(
    sessionId: string,
    id: string,
    receipt: {
      requestId: string;
      outcome: "confirm" | "cancel";
      question?: string;
      selectedLabel?: string;
      freeformText?: string;
      summary?: string;
      decisionKind?: string;
    },
  ) {
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => {
        if (m.id !== id) return m;
        const segments = m.segments ?? (m.content ? [{ kind: "text" as const, text: m.content }] : []);
        if (segments.some((segment) => segment.kind === "decision" && segment.requestId === receipt.requestId)) {
          return m;
        }
        return { ...m, segments: [...segments, { kind: "decision" as const, ...receipt }] };
      }),
    }));
  },
  /** F4：多段决策恢复复用原助手消息时重新进入流式态，清除首段挂起时的 completedAt 并保留原 startedAt。 */
  resumeMessage(sessionId: string, id: string) {
    const now = Date.now();
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (
        m.id === id
          ? { ...m, streaming: true, startedAt: m.startedAt ?? now, completedAt: undefined }
          : m
      )),
    }));
  },
  /** 标记消息流式结束（每次段结束刷新真实 completedAt，避免多段决策恢复被首段挂起时刻冻结耗时）。 */
  finishMessage(sessionId: string, id: string) {
    const now = Date.now();
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === id ? { ...m, streaming: false, completedAt: now } : m)),
    }));
  },
  /** 回合终态的真实用量合计（仅展示；随 done 事件到达）。 */
  setMessageUsage(sessionId: string, id: string, usage: MessageUsage | undefined) {
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.id === id ? { ...m, usage } : m)),
    }));
  },
  /** 按 turnId 将 done 事件中的真实用量写入该回合最新非错误 assistant 消息（用于历史恢复与兜底）。 */
  setTurnUsage(sessionId: string, turnId: string, usage: MessageUsage | undefined) {
    if (!usage) return;
    mapSession(sessionId, (s) => {
      let targetIndex = -1;
      for (let i = s.messages.length - 1; i >= 0; i -= 1) {
        const msg = s.messages[i];
        if (msg.turnId === turnId && msg.role === "assistant" && !msg.error) {
          targetIndex = i;
          break;
        }
      }
      if (targetIndex < 0) return s;
      return {
        ...s,
        messages: s.messages.map((m, idx) => (idx === targetIndex ? { ...m, usage } : m)),
      };
    });
  },
  /** 标记某个代理回合在当前会话内的持久化状态投影。 */
  setTurnStatus(sessionId: string, turnId: string, status: AgentTurnStatus, failure?: ChatMessage["turnFailure"]) {
    mapSession(sessionId, (s) => ({
      ...s,
      messages: s.messages.map((m) => (m.turnId === turnId ? {
        ...m, turnStatus: status, turnFailure: status === "draft" ? failure : undefined,
        awaitingResourceSave: ["draft","clarifying"].includes(status) ? m.awaitingResourceSave : undefined,
      } : m)),
    }));
  },
  /** 新增一条工具调用卡（executing）；返回卡 id（PI-AG-08D，投影 ToolRequest）。 */
  setTurnCompletionReason(sessionId: string, turnId: string, reason: string) {
    mapSession(sessionId, (s) => ({ ...s, messages: s.messages.map((m) =>
      m.turnId === turnId ? { ...m, completionReason: reason } : m) }));
  },
  addToolCall(
    sessionId: string,
    name: string,
    detail?: string,
    meta: Pick<ToolCallView, "turnId" | "anchorMessageId"> & { id?: string } = {},
  ): string {
    const { id = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ...viewMeta } = meta;
    mapSession(sessionId, (s) => ({
      ...s,
      toolCalls: [...s.toolCalls, { id, name, state: "executing", detail, ...viewMeta }],
    }));
    return id;
  },
  /** 将该 name 最早的 executing 卡置 done/failed（事件无 call id，按 name+executing 先到先配）。 */
  resolveToolCall(sessionId: string, name: string, ok: boolean, detail?: string, turnId?: string) {
    let matched = false;
    mapSession(sessionId, (s) => ({
      ...s,
      toolCalls: s.toolCalls.map((t) => {
        if (!matched && t.name === name && t.state === "executing" && (!turnId || t.turnId === turnId)) {
          matched = true;
          return { ...t, state: ok ? "done" : "failed", detail: detail ?? t.detail };
        }
        return t;
      }),
    }));
  },
  /** 按 toolCallId 精确置终态（AG-MSG-RENDER-01 · BR-AG-UI-001）：修复同轮多个同名工具的配对错乱。 */
  resolveToolCallById(
    sessionId: string,
    toolCallId: string,
    ok: boolean,
    detail?: string,
    executionReceipt?: ToolCallReceiptV1,
    deliverables?: DeliverablesManifestView,
    interactiveCard?: InteractiveCardView,
  ) {
    mapSession(sessionId, (s) => ({
      ...s,
      toolCalls: s.toolCalls.map((t) =>
        t.id === toolCallId
          ? {
              ...t,
              state: ok ? "done" : "failed",
              detail: detail ?? t.detail,
              executionReceipt,
              deliverables: deliverables ?? t.deliverables,
              interactiveCard: interactiveCard ?? t.interactiveCard,
            }
          : t,
      ),
    }));
  },
  /** 将指定回合内仍停在 executing/pending 的僵尸工具卡收敛为 failed，避免已结束/中断回合继续转圈。 */
  settleStaleTurnTools(sessionId: string, turnId: string) {
    const settle = (t: ToolCallView): ToolCallView =>
      t.turnId === turnId && (t.state === "executing" || t.state === "pending")
        ? { ...t, state: "failed", detail: t.detail || "已中断" }
        : t;
    mapSession(sessionId, (s) => ({
      ...s,
      toolCalls: s.toolCalls.map(settle),
      messages: s.messages.map((m) =>
        m.toolCalls?.length ? { ...m, toolCalls: m.toolCalls.map(settle) } : m,
      ),
    }));
  },
  /** 标记原失败 draft 回合已被新回合重试接管，并收敛其残留未完成工具卡。 */
  markTurnRetried(sessionId: string, originTurnId: string, retryTurnId: string) {
    const settle = (t: ToolCallView): ToolCallView =>
      t.turnId === originTurnId && (t.state === "executing" || t.state === "pending")
        ? { ...t, state: "failed", detail: t.detail || "已中断" }
        : t;
    mapSession(sessionId, (s) => ({
      ...s,
      toolCalls: s.toolCalls.map(settle),
      messages: s.messages.map((m) =>
        m.turnId === originTurnId
          ? {
              ...m,
              retriedByTurnId: retryTurnId,
              streaming: false,
              toolCalls: m.toolCalls?.map(settle),
            }
          : m,
      ),
    }));
  },
  /** 清空该会话工具卡（新回合起）。 */
  clearToolCalls(sessionId: string) {
    mapSession(sessionId, (s) => ({ ...s, toolCalls: [] }));
  },
  /** 仅清理指定回合的工具卡（避免跨回合与恢复续轮误清历史工具卡）。 */
  clearTurnToolCalls(sessionId: string, turnId: string) {
    mapSession(sessionId, (s) => ({
      ...s,
      toolCalls: s.toolCalls.filter((t) => t.turnId !== turnId),
    }));
  },

  // ── 运行期待发队列（next-turn Followup，上限 MAX_QUEUED_PROMPTS） ──
  enqueuePrompt(
    sessionId: string,
    item: Omit<QueuedPromptItem, "id" | "createdAt">,
  ): QueuedPromptItem | null {
    const session = state.sessions.find((s) => s.id === sessionId);
    if (!session) return null;
    const existing = session.queuedPrompts ?? [];
    if (existing.length >= MAX_QUEUED_PROMPTS) return null;
    const created: QueuedPromptItem = {
      ...item,
      id: `qp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
    };
    mapSession(sessionId, (s) => ({
      ...s,
      queuedPrompts: [...(s.queuedPrompts ?? []), created],
    }));
    return created;
  },
  updateQueuedPrompt(sessionId: string, itemId: string, prompt: string) {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    mapSession(sessionId, (s) => ({
      ...s,
      queuedPrompts: (s.queuedPrompts ?? []).map((q) => {
        if (q.id !== itemId) return q;
        const refParts = (q.displayParts ?? []).filter((p) => p.type === "reference");
        const nextDisplayParts = refParts.length > 0
          ? [...refParts, { type: "text" as const, text: ` ${trimmed}` }]
          : [{ type: "text" as const, text: trimmed }];
        return {
          ...q,
          prompt: trimmed,
          displayParts: nextDisplayParts,
        };
      }),
    }));
  },
  removeQueuedPrompt(sessionId: string, itemId: string) {
    mapSession(sessionId, (s) => ({
      ...s,
      queuedPrompts: (s.queuedPrompts ?? []).filter((q) => q.id !== itemId),
    }));
  },
  prependQueuedPrompt(sessionId: string, item: QueuedPromptItem) {
    mapSession(sessionId, (s) => {
      const existing = s.queuedPrompts ?? [];
      if (existing.some((q) => q.id === item.id) || existing.length >= MAX_QUEUED_PROMPTS) {
        return s;
      }
      return { ...s, queuedPrompts: [item, ...existing] };
    });
  },
  shiftQueuedPrompt(sessionId: string): QueuedPromptItem | null {
    const session = state.sessions.find((s) => s.id === sessionId);
    const list = session?.queuedPrompts;
    if (!list?.length) return null;
    const [first, ...rest] = list;
    mapSession(sessionId, (s) => ({ ...s, queuedPrompts: rest }));
    return first;
  },
  clearQueuedPrompts(sessionId: string) {
    mapSession(sessionId, (s) => (s.queuedPrompts?.length ? { ...s, queuedPrompts: [] } : s));
  },
};

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-020
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=LeftAndRightValues | out=ShallowEqualBoolean | does_not=own_decision
 */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key)
      || !Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    ) {
      return false;
    }
  }
  return true;
}

export interface SessionTurnState {
  sessionId: string;
  sendingInThisSession: boolean;
  sendingOtherSession: boolean;
  blockedByDecision: boolean;
  turnBusy: boolean;
}

/** 唯一会话级回合状态选择器（结构不变量）：统一 Composer / QueueDock / EditQueueBar / DiffCard 的运行态判断。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-QUERY-AG-AG-TURN-077
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=AgStateAndSessionId | out=SessionTurnState | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function selectSessionTurnState(state: AgState, targetSessionId?: string): SessionTurnState {
  const session = targetSessionId
    ? (state.sessions.find((s) => s.id === targetSessionId) ?? activeSession(state))
    : activeSession(state);
  const sendingInThisSession = Boolean(state.activeTurns[session.id]);
  const sendingOtherSession = Object.entries(state.activeTurns)
    .some(([sessionId]) => sessionId !== session.id && state.sessions.some((s) => s.id === sessionId));
  const pendingDecision = state.pendingDecisions[session.id];
  const pendingTurnTerminated = Boolean(
    pendingDecision?.turnId
    && session.messages.some(
      (m) =>
        m.role === "assistant"
        && !m.streaming
        && m.turnId === pendingDecision.turnId
        && (m.turnStatus === "completed" || m.turnStatus === "cancelled" || m.turnStatus === "error" || m.turnStatus === "gate_rejected"),
    ),
  );
  const blockedByDecision = Boolean(pendingDecision) && !pendingTurnTerminated;
  return {
    sessionId: session.id,
    sendingInThisSession,
    sendingOtherSession,
    blockedByDecision,
    turnBusy: sendingInThisSession || blockedByDecision,
  };
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-015
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=AgStateProjection | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function useAgStore(): AgState {
  return useSyncExternalStore(agStore.subscribe, agStore.getSnapshot);
}

/** 细粒度选择器订阅：支持自定义 isEqual（默认 Object.is，可传 shallowEqual），仅在投影值真正变化时触发重渲。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-016
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=SelectorAndEquality | out=SelectedAgStateValue | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function useAgStoreSelector<T>(
  selector: (state: AgState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cacheRef = useRef<{ hasValue: boolean; value: T }>({
    hasValue: false,
    value: undefined as T,
  });
  return useSyncExternalStore(agStore.subscribe, () => {
    const next = selector(agStore.getSnapshot());
    if (cacheRef.current.hasValue && isEqual(cacheRef.current.value, next)) {
      return cacheRef.current.value;
    }
    cacheRef.current = { hasValue: true, value: next };
    return next;
  });
}
