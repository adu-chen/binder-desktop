import {
  agStore,
  type AgentFailureDiagnostic,
  type AgentTurnStatus,
  type AgMode,
  type AgSession,
  type ChatMessage,
  type DeliverablesManifestView,
  type InteractiveCardView,
  type ToolCallView,
  type TurnSegment,
} from "../store/agStore";
import { deStore, type DiffCardState, type DiffView, type UdeBatchDiffPayload } from "../store/deStore";
import { loadDiffDetails, type DiffDetailDto } from "./deService";
import { parseStyleOps, type StyleOp } from "./edStyleOps";
import { parseStructuredBlockEditPayload } from "./edBlockOps";
import { parseTableEditPayload, summarizeTableOperation, type TableEditPayload } from "./edTableOps";
import { parseImageDiffSnapshotProjection, parseImageEditPayload, type ImageEditPayload, type ImageOperation } from "./edImageOps";
import { projectDocumentMediaDisplaySrc } from "./docService";
import type { MessageContentPart, StagedAttachmentRef } from "./referencePayload";
import type { DiffProjectionDto } from "../types/diffProjection";

// Accept only the safe versioned projection; never spread opaque error objects into history.
/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-014
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=UnknownFailureValue | out=AgentFailureDiagnosticOrUndefined | does_not=own_decision
 */
export function failureDiagnostic(value: unknown): AgentFailureDiagnostic | undefined {
  if (!value || typeof value !== "object") return undefined;
  const d = value as Record<string, unknown>;
  const stages = ["context_assembly", "runtime", "gate", "finalizing", "tool_validation", "tool_execution", "operation_post_processing", "frontend_start", "frontend_invoke", "event_recovery"];
  const categories = ["core_context", "model_protocol", "authorization", "professional_capability", "ui_projection", "unknown"];
  if (d.version !== 1 || d.rootCauseStatus !== "unknown" || typeof d.observedAt !== "string" || typeof d.category !== "string" || !stages.includes(d.observedAt) || !categories.includes(d.category)) return undefined;
  return { version: 1, observedAt: d.observedAt as AgentFailureDiagnostic["observedAt"], category: d.category as AgentFailureDiagnostic["category"], rootCauseStatus: "unknown" };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-015
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=AgentFailureDiagnostic | out=DiagnosticSummaryText | does_not=own_decision
 */
export function diagnosticSummary(d: AgentFailureDiagnostic | undefined): string {
  return d ? `（诊断阶段：${d.observedAt}；分类：${d.category}；根因未确认）` : "";
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-016
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=DiffIdAndDetail | out=DiffProjection | does_not=own_decision
 */
export function projectionFromDetail(
  diffId: string,
  relPath: string,
  detail: DiffDetailDto | undefined,
  expectedBatch?: { id: string; groupIndex: number; groupCount: number },
): DiffProjectionDto | null {
  const p = detail?.projection as Partial<DiffProjectionDto> | undefined;
  if (
    !p ||
    (p.patch_kind !== "replace_block" &&
      p.patch_kind !== "block_ops" &&
      p.patch_kind !== "replace_document" &&
      p.patch_kind !== "style_ops" &&
      p.patch_kind !== "table_ops" &&
      p.patch_kind !== "image_ops" &&
      p.patch_kind !== "ude_batch" &&
      p.patch_kind !== "pptx_operation")
  ) {
    return null;
  }
  const proposalBatch = proposalBatchFromProjection(p, expectedBatch);
  if (!proposalBatch) return null;
  return {
    ...p,
    diff_id: diffId,
    proposal_batch_id: proposalBatch.id,
    group_index: proposalBatch.groupIndex,
    group_count: proposalBatch.groupCount,
    rel_path: detail?.target.rel_path ?? relPath,
    patch_kind: p.patch_kind,
    before_text: p.before_text ?? "",
    after_text: p.after_text ?? "",
    location_label: p.location_label ?? "未知位置",
    draft_mode: p.draft_mode ?? "current_editor",
    snapshot_source: p.snapshot_source ?? "active_editor",
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-017
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=DiffProjection | out=ProposalBatch | does_not=own_decision
 */
export function proposalBatchFromProjection(
  projection: Pick<Partial<DiffProjectionDto>, "proposal_batch_id" | "group_index" | "group_count">,
  expected?: { id: string; groupIndex: number; groupCount: number },
): { id: string; groupIndex: number; groupCount: number } | null {
  const id = projection.proposal_batch_id;
  const groupIndex = projection.group_index;
  const groupCount = projection.group_count;
  if (
    typeof id !== "string"
    || !id.trim()
    || !Number.isSafeInteger(groupIndex)
    || !Number.isSafeInteger(groupCount)
    || (groupIndex ?? 0) < 1
    || (groupCount ?? 0) < 1
    || (groupIndex ?? 0) > (groupCount ?? 0)
  ) return null;
  if (
    expected
    && (id !== expected.id || groupIndex !== expected.groupIndex || groupCount !== expected.groupCount)
  ) return null;
  return { id, groupIndex: groupIndex!, groupCount: groupCount! };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-018
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=StyleOp | out=StyleOpSummaryText | does_not=own_decision
 */
export function summarizeStyleOp(op: StyleOp): string {
  if (op.op === "set_block_attr") return `${op.blockId} 设置块样式`;
  if (op.op === "unset_mark") return `${op.blockId} 移除 ${op.markType} [${op.start},${op.end}]`;
  return `${op.blockId} 设置 ${op.mark.type} [${op.start},${op.end}]`;
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-019
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=UnknownTablePayload | out=TableEditPayloadOrUndefined | does_not=own_decision
 */
export function parseTableOps(value: unknown): TableEditPayload | undefined {
  return parseTableEditPayload(value);
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-020
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=UnknownUdePayload | out=UdeBatchDiffPayloadOrUndefined | does_not=own_decision
 */
export function parseUdeBatchPayload(value: unknown): UdeBatchDiffPayload | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.operations) || raw.operations.length === 0) return undefined;
  return {
    operations: raw.operations as UdeBatchDiffPayload["operations"],
    expectedRevision: typeof raw.expectedRevision === "number" ? raw.expectedRevision : undefined,
    expectedContentHash: typeof raw.expectedContentHash === "string" ? raw.expectedContentHash : undefined,
    affectedBlockIds: Array.isArray(raw.affectedBlockIds) ? raw.affectedBlockIds.filter((v): v is string => typeof v === "string") : undefined,
    affectedDomains: Array.isArray(raw.affectedDomains) ? raw.affectedDomains.filter((v): v is string => typeof v === "string") : undefined,
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-021
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=UnknownImagePayload | out=ImageEditPayloadOrUndefined | does_not=own_decision
 */
export function parseImageOps(value: unknown, relPath?: string | null): ImageEditPayload | undefined {
  const payload = parseImageEditPayload(value);
  if (!payload) return undefined;
  if (!relPath) return payload;
  const operations: ImageOperation[] = [];
  for (const operation of payload.operations) {
    if (operation.op !== "insert_image") {
      operations.push(operation);
      continue;
    }
    const displaySrc = projectDocumentMediaDisplaySrc(relPath, operation.mediaRef);
    if (!displaySrc) return undefined;
    operations.push({ ...operation, displaySrc });
  }
  return { ...payload, operations };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-022
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=ImageOperation | out=ImageOperationSummaryText | does_not=own_decision
 */
export function summarizeImageOperation(operation: ImageOperation): string {
  if (operation.op === "insert_image") {
    return `插入 ${operation.sourcePath} · ${operation.position === "before" ? "锚点前" : "锚点后"}`;
  }
  if (operation.op === "insert_visual") {
    return `插入视觉图示（${operation.visualKind}）· ${operation.alt || (operation.position === "before" ? "锚点前" : "锚点后")}`;
  }
  if (operation.op === "delete_image") return `删除图片 ${operation.imageId}`;
  if (operation.op === "resize_image") return `缩放图片 ${operation.imageId} · ${operation.width}px`;
  if (operation.op === "move_image") {
    return `移动图片 ${operation.imageId} · ${operation.direction === "up" ? "向上" : "向下"}`;
  }
  return `图片对齐 ${operation.imageId} · ${operation.alignment}`;
}

export interface AgentSessionDto {
  session_id: string;
  title: string;
  mode: AgMode;
  archived: boolean;
  open_index: number;
  is_active: boolean;
  created_at: number;
  updated_at: number;
  last_active_at?: number | null;
  parent_session_id?: string | null;
  forked_from_turn_id?: string | null;
}

export interface AgentSessionsResponse {
  sessions: AgentSessionDto[];
  active_session_id?: string | null;
}

export interface PersistedChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts?: MessageContentPart[];
  /** 多模态暂存附件轻量句柄列表（BR-REF-DATA-005 / TERM-REF-006）：重启恢复已发送消息附件。 */
  attachments?: StagedAttachmentRef[];
  streaming?: boolean;
  error?: boolean;
  /** 回合内消息片段（TERM-AG-011 · BR-AG-UI-001）：additive，恢复时重建时序交错。 */
  segments?: TurnSegment[];
  startedAt?: number;
  completedAt?: number;
  internalContinuation?: boolean;
  /** 回合级输入/输出 token 合计（仅展示，恢复时保留）。 */
  usage?: { inputTokens: number; outputTokens: number };
}

export interface AgentTurnPayloadV1 {
  version: 1;
  lastEventSeq?: number;
  userMessage: PersistedChatMessage;
  assistantMessage?: PersistedChatMessage;
  toolSummaries: { id: string; name: string; inputSummary?: string; resultSummary?: string; state: string; anchorMessageId?: string; deliverables?: DeliverablesManifestView; interactiveCard?: InteractiveCardView }[];
  diffRefs: { diffId: string; relPath: string; anchorMessageId?: string }[];
  failure?: ChatMessage["turnFailure"];
  incompleteReason?: "stream_interrupted" | "app_closed";
}

export interface AgentTurnPayloadV2 {
  version: 2;
  lastEventSeq: number;
  userMessage: PersistedChatMessage;
  assistantMessage?: PersistedChatMessage;
  toolSummaries: { id: string; name: string; inputSummary?: string; resultSummary?: string; state: string; anchorMessageId?: string; deliverables?: DeliverablesManifestView; interactiveCard?: InteractiveCardView }[];
  diffRefs: { diffId: string; relPath: string; anchorMessageId?: string }[];
  failure?: ChatMessage["turnFailure"];
  incompleteReason?: "stream_interrupted" | "app_closed";
}

export interface AgentTurnDto {
  /** Backend runtime provenance; display only, never continuation permission. */
  internal_continuation?: boolean;
  task_run_id?: string | null;
  restart_interrupted?: boolean;
  turn_id: string;
  session_id: string;
  workspace_id?: string;
  execution_facts?: unknown[];
  rel_path?: string | null;
  status: AgentTurnStatus;
  payload: AgentTurnPayloadV1 | AgentTurnPayloadV2;
  created_at: number;
  updated_at: number;
}

/** V1 仅在读取边界转换为当前 V2 展示投影；转换结果只存在内存，不回写或延续旧字段。 */
/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-023
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=AgentTurnDto | out=ProjectedCurrentTurn | does_not=own_decision
 */
export function toCurrentTurnProjection(turn: AgentTurnDto): AgentTurnDto & { payload: AgentTurnPayloadV2 } {
  const payload = turn.payload;
  return {
    ...turn,
    payload: {
      version: 2,
      lastEventSeq: Number.isSafeInteger(payload.lastEventSeq) && (payload.lastEventSeq ?? 0) >= 0
        ? payload.lastEventSeq ?? 0
        : 0,
      userMessage: payload.userMessage,
      assistantMessage: payload.assistantMessage,
      toolSummaries: payload.toolSummaries ?? [],
      diffRefs: payload.diffRefs ?? [],
      failure: payload.failure,
      incompleteReason: payload.incompleteReason,
    },
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-024
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=AgentSessionDto | out=AgSession | does_not=own_decision
 */
export function toSession(dto: AgentSessionDto): AgSession {
  return {
    id: dto.session_id,
    title: dto.title || "新对话",
    mode: dto.mode === "build" ? "build" : "edit",
    messages: [],
    toolCalls: [],
    createdAt: dto.created_at,
    archived: dto.archived,
    turnsLoaded: false,
    ...(dto.parent_session_id ? { parentSessionId: dto.parent_session_id } : {}),
    ...(dto.forked_from_turn_id ? { forkedFromTurnId: dto.forked_from_turn_id } : {}),
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-025
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=OptionalTimestamp | out=NormalizedEpochMs | does_not=own_decision
 */
export function normalizeEpochMs(ts?: number): number | undefined {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return undefined;
  return ts < 1e12 ? ts * 1000 : ts;
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-026
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=ChatMessageOrPersisted | out=PersistedChatMessage | does_not=own_decision
 */
export function serializeMessage(message: ChatMessage | PersistedChatMessage): PersistedChatMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    parts: message.parts,
    ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    streaming: false,
    error: message.error,
    segments: message.segments,
    startedAt: message.startedAt,
    completedAt: message.completedAt,
    ...(message.internalContinuation ? { internalContinuation: true } : {}),
    ...(message.usage ? { usage: message.usage } : {}),
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-027
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=PersistedChatMessageAndTurn | out=ChatMessage | does_not=own_decision
 */
export function messageFromPersisted(message: PersistedChatMessage, turn: AgentTurnDto): ChatMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    parts: message.parts,
    ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    streaming: false,
    error: message.error,
    turnId: turn.turn_id,
    relPath: turn.rel_path ?? null,
    turnStatus: turn.status,
    turnFailure: turn.status === "draft" && turn.payload.failure ? { ...turn.payload.failure, diagnostic: failureDiagnostic(turn.payload.failure.diagnostic) } : undefined,
    segments: message.segments,
    startedAt: normalizeEpochMs(message.startedAt ?? turn.created_at),
    completedAt: normalizeEpochMs(message.completedAt ?? turn.updated_at),
    ...(turn.task_run_id ? { taskRunId: turn.task_run_id } : {}),
    ...(turn.restart_interrupted ? { restartInterrupted: true } : {}),
    ...(message.internalContinuation || turn.internal_continuation ? { internalContinuation: true } : {}),
    ...(message.usage ? { usage: message.usage } : {}),
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-028
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=AgentTurnDto | out=FailureChatMessageOrNull | does_not=own_decision
 */
export function turnFailureMessage(turn: AgentTurnDto): ChatMessage | null {
  const failure = turn.payload.failure;
  if (!failure && turn.status === "draft") return null;
  const content =
    failure?.message ??
    (turn.status === "gate_rejected"
      ? "门禁拒绝：本次调用未执行。"
      : turn.status === "cancelled"
        ? "本回合已取消。"
        : "本回合未正常完成。");
  return {
    id: `hist-${turn.turn_id}-${turn.status}`,
    role: "assistant",
    content: content + diagnosticSummary(failureDiagnostic(failure?.diagnostic)),
    error: turn.status === "error" || turn.status === "gate_rejected",
    turnId: turn.turn_id,
    relPath: turn.rel_path ?? null,
    turnStatus: turn.status,
    ...(turn.task_run_id ? { taskRunId: turn.task_run_id } : {}),
    ...(turn.restart_interrupted ? { restartInterrupted: true } : {}),
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-029
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=ToolStateText | out=ToolCallViewState | does_not=own_decision
 */
export function normalizeToolState(state: string, settleInFlight = false): ToolCallView["state"] {
  if (settleInFlight && (state === "pending" || state === "executing")) {
    return "failed";
  }
  if (
    state === "pending" ||
    state === "executing" ||
    state === "done" ||
    state === "awaiting_confirmation" ||
    state === "failed" ||
    state === "skipped"
  ) {
    return state;
  }
  return "skipped";
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-030
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=ChatMessagesAndToolCall | out=ChatMessagesWithTool | does_not=own_decision
 */
export function appendToolToMessage(messages: ChatMessage[], anchorMessageId: string, tool: ToolCallView): boolean {
  const index = messages.findIndex((m) => m.id === anchorMessageId);
  if (index < 0) return false;
  const message = messages[index];
  messages[index] = { ...message, toolCalls: [...(message.toolCalls ?? []), tool] };
  return true;
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-031
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=AgentTurnDtoList | out=ProjectedTurnsAndToolCalls | does_not=own_decision
 */
export function projectTurns(turns: AgentTurnDto[]): { messages: ChatMessage[]; toolCalls: ToolCallView[] } {
  const messages: ChatMessage[] = [];
  const toolCalls: ToolCallView[] = [];
  for (const turn of turns) {
    const isInternalContinuation = Boolean(
      turn.internal_continuation || turn.payload.assistantMessage?.internalContinuation,
    );
    if (!isInternalContinuation) messages.push(messageFromPersisted(turn.payload.userMessage, turn));
    let assistantAnchor: string | undefined;
    let assistant: ChatMessage | null = null;
    if (turn.payload.assistantMessage) {
      assistant = messageFromPersisted(turn.payload.assistantMessage, turn);
      assistantAnchor = assistant.id;
      messages.push(assistant);
      // A diagnostic must not replace the independently persisted visible answer.
      if (turn.payload.failure && !assistant.error && (turn.status === "error" || turn.status === "gate_rejected")) {
        const diagnostic = turnFailureMessage(turn);
        if (diagnostic) messages.push(diagnostic);
      }
    } else {
      const fallback = turnFailureMessage(turn);
      if (fallback) {
        assistantAnchor = fallback.id;
        messages.push(fallback);
      }
    }
    // 工具摘要 id → 恢复后 ToolCallView id 映射（AG-MSG-RENDER-01 · TERM-AG-011）：
    // payload 的 tool 段引用 ToolSummary.id，恢复后卡 id 带 turn 前缀，需重写段引用以匹配。
    const toolIdMap = new Map<string, string>();
    for (const t of turn.payload.toolSummaries ?? []) {
      const anchorMessageId = t.anchorMessageId ?? assistantAnchor;
      const tool: ToolCallView = {
        id: `${turn.turn_id}-${t.id}`,
        name: t.name,
        // 历史恢复的回合均已脱离活动执行流，残留的 executing/pending 工具卡统一收敛为 failed，避免僵尸转圈。
        state: normalizeToolState(t.state, true),
        detail: t.resultSummary ?? t.inputSummary,
        readonly: true,
        turnId: turn.turn_id,
        anchorMessageId,
        deliverables: t.deliverables,
        interactiveCard: t.interactiveCard,
      };
      toolIdMap.set(t.id, tool.id);
      if (!anchorMessageId || !appendToolToMessage(messages, anchorMessageId, tool)) {
        toolCalls.push(tool);
      }
    }
    if (assistant?.segments?.length) {
      const index = messages.findIndex((m) => m.id === assistant!.id);
      if (index >= 0) {
        messages[index] = {
          ...messages[index],
          segments: assistant.segments.map((segment) =>
            segment.kind === "tool"
              ? { ...segment, toolCallId: toolIdMap.get(segment.toolCallId) ?? segment.toolCallId }
              : segment,
          ),
        };
      }
    }
  }
  return { messages, toolCalls };
}

export interface TurnDiffRef {
  diffId: string;
  relPath: string;
  sessionId: string;
  turnId: string;
  anchorMessageId?: string;
  createdAt: number;
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-032
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=AgentTurnDtoList | out=TurnDiffRefList | does_not=own_decision
 */
export function collectTurnDiffRefs(turns: AgentTurnDto[]): TurnDiffRef[] {
  const refs: TurnDiffRef[] = [];
  for (const turn of turns) {
    const fallbackAnchor = turn.payload.assistantMessage?.id;
    for (const d of turn.payload.diffRefs ?? []) {
      refs.push({
        diffId: d.diffId,
        relPath: d.relPath,
        sessionId: turn.session_id,
        turnId: turn.turn_id,
        anchorMessageId: d.anchorMessageId ?? fallbackAnchor,
        createdAt: turn.created_at,
      });
    }
  }
  return refs;
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-033
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=DiffStatusValue | out=DiffCardState | does_not=own_decision
 */
export function diffStateFromStatus(status: DiffDetailDto["status"]): DiffCardState {
  switch (status) {
    case "accepted":
      return "accepted";
    case "rejected":
      return "rejected";
    case "expired":
      return "expired";
    case "pending":
      return "pending";
  }
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-034
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=TurnDiffRefAndDetail | out=HydratedDiffPatch | does_not=own_decision
 */
export function hydratedDiffPatch(ref: TurnDiffRef, detail: DiffDetailDto): Partial<DiffView> {
  const projection = detail.projection;
  const proposalBatch = projection ? proposalBatchFromProjection(projection) : null;
  const styleOpsPayload = parseStyleOps(projection?.style_ops);
  const blockOpsPayload = parseStructuredBlockEditPayload(projection?.block_ops);
  const tableOpsPayload = parseTableOps(projection?.table_ops);
  const imageOpsPayload = parseImageOps(projection?.image_ops);
  const udeBatchPayload = parseUdeBatchPayload(projection?.ude_batch);
  const imageSnapshots = parseImageDiffSnapshotProjection(
    projection?.image_before,
    projection?.image_after,
    projection?.image_affected_block_ids,
  );
  return {
    sessionId: ref.sessionId,
    turnId: ref.turnId,
    anchorMessageId: ref.anchorMessageId,
    createdAt: detail.created_at ?? ref.createdAt,
    blockId: projection?.block_id ?? "",
    hostKind: projection?.host_kind ?? undefined,
    anchor: projection?.anchor ?? undefined,
    blockIndex: projection?.block_index ?? null,
    relPath: detail.target?.rel_path ?? ref.relPath,
    locationLabel: projection?.location_label ?? undefined,
    patchKind: projection?.patch_kind,
    draftMode: projection?.draft_mode,
    snapshotSource: projection?.snapshot_source,
    baseSessionVersion: projection?.base_session_version ?? undefined,
    baseContentHash: projection?.base_content_hash ?? undefined,
    title: proposalBatch
      ? (detail.target?.rel_path ?? ref.relPath)
      : `批次信息不可用 ${detail.target?.rel_path ?? ref.relPath}`,
    before: projection?.before_text ?? "",
    after: projection?.after_text ?? "",
    state: proposalBatch ? diffStateFromStatus(detail.status) : "error",
    errorCode: proposalBatch ? undefined : "DE_PROPOSAL_BATCH_INVALID",
    effectStatus: detail.effect_status,
    terminalReason: detail.terminal_reason,
    ...(detail.terminal_reason?.startsWith("superseded_by_diff:")
      ? {
          expiredReason: "superseded_by_diff" as const,
          supersededByDiffId: detail.terminal_reason.slice("superseded_by_diff:".length).trim() || undefined,
        }
      : {}),
    // 历史回合恢复的 diff 一律只读（BR-SYS-STATE-004/005，APP-CLOSE-DIFF-LIFECYCLE-01）：正常关闭
    // 保证退出前 pending=0，异常退出后启动清算把残留 pending 转 expired；本路径只服务于持久化历史
    // 回合恢复（ensureAgentSessionTurns），不服务于本次会话内实时生成的 diff（走 deStore.addDiff
    // 直接投影），因此不依赖 detail.status 判断——即使后端因故仍返回 pending 也不得当作可裁决态复活。
    readonly: true,
    styleOps: styleOpsPayload.length ? styleOpsPayload.map(summarizeStyleOp) : undefined,
    styleOpsPayload: styleOpsPayload.length ? styleOpsPayload : undefined,
    blockOpsPayload,
    blockOps: blockOpsPayload?.operations.map((operation) => (
      `${operation.blockId} · ${operation.expectedNodeType}`
    )),
    proposalBatch: proposalBatch ?? undefined,
    tableOpsPayload,
    tableOps: tableOpsPayload?.operations.map(summarizeTableOperation),
    imageOpsPayload,
    imageOps: imageOpsPayload?.operations.map(summarizeImageOperation),
    imageBefore: imageSnapshots?.before,
    imageAfter: imageSnapshots?.after,
    imageAffectedBlockIds: imageSnapshots?.affectedBlockIds,
    udeBatchPayload,
  };
}

/**
 * @GOV
 * codes:    UTIL-REF-REF-INJECT-035
 * type:     UTIL
 * chain:    REF-INJECT
 * rules:    []
 * boundary: in=TurnDiffRef | out=UnavailableDiffView | does_not=own_decision
 */
export function unavailableDiff(ref: TurnDiffRef): DiffView {
  return {
    diffId: ref.diffId,
    sessionId: ref.sessionId,
    turnId: ref.turnId,
    anchorMessageId: ref.anchorMessageId,
    createdAt: ref.createdAt,
    blockId: "",
    relPath: ref.relPath,
    title: `修改不可用 ${ref.relPath}`,
    before: "",
    after: "",
    state: "error",
    errorCode: "DE_DIFF_UNAVAILABLE",
    readonly: true,
  };
}

/**
 * @GOV
 * codes:    BR-AG-DATA-001-EFFECT-REF-REF-INJECT-013
 * type:     EFFECT
 * chain:    REF-INJECT
 * rules:    BR-AG-DATA-001
 * boundary: in=AgentTurnDtoList | out=HydratedTurns | effect=memory | does_not=own_db_truth | consumer=BR-AG-DATA-001
 */
export async function hydrateDiffRefsForTurns(
  turns: AgentTurnDto[],
  isCurrent?: () => boolean,
): Promise<void> {
  const refs = collectTurnDiffRefs(turns);
  if (!refs.length) return;
  const details = await loadDiffDetails(refs.map((r) => r.diffId)).catch((e) => {
    console.error(`de.list_diffs by ids failed ${JSON.stringify(e)}`);
    return [] as DiffDetailDto[];
  });
  if (isCurrent && !isCurrent()) return;
  const detailById = new Map(details.map((d) => [d.diff_id, d]));
  const existing = new Set(deStore.getSnapshot().diffs.map((d) => d.diffId));
  for (const ref of refs) {
    const detail = detailById.get(ref.diffId);
    if (!detail) {
      if (existing.has(ref.diffId)) {
        deStore.attachMeta(ref.diffId, {
          sessionId: ref.sessionId,
          turnId: ref.turnId,
          anchorMessageId: ref.anchorMessageId,
          createdAt: ref.createdAt,
        });
      } else {
        existing.add(ref.diffId);
        deStore.addDiff(unavailableDiff(ref));
      }
      continue;
    }
    const patch = hydratedDiffPatch(ref, detail);
    // 当前活跃会话里仍为 pending 的 diff 属于用户尚未裁决的实时建议：恢复为可裁决。
    // 编辑器若已包含这批新块，预览 effect 会识别并只补记“已预览”，不会重复插入。
    // 其他会话与终态仍只读回看。
    if (patch.state === "pending" && ref.sessionId === agStore.getSnapshot().activeSessionId) {
      patch.readonly = false;
      patch.title = `AI 建议修改 ${patch.relPath}`;
    }
    if (existing.has(ref.diffId)) {
      deStore.attachMeta(ref.diffId, patch);
    } else {
      existing.add(ref.diffId);
      deStore.addDiff({ diffId: ref.diffId, ...patch } as DiffView);
    }
  }
}
