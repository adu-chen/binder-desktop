import { useRef, useSyncExternalStore } from "react";
import type { TabState } from "./edStore";
import type { StyleOp } from "../services/edStyleOps";
import type { TableEditPayload, TableSnapshot } from "../services/edTableOps";
import type {
  DocumentImageSnapshot,
  ImageEditPayload,
} from "../services/edImageOps";
import type { StructuredBlockEditPayload } from "./edStore";
import type { UdeInverseSnapshot, UdeOperation } from "../docxUde";
import type { DiffAnchor, DiffHostKind } from "../diffCore/types";

export interface UdeBatchDiffPayload {
  operations: UdeOperation[];
  expectedRevision?: number;
  expectedContentHash?: string;
  affectedBlockIds?: string[];
  affectedDomains?: string[];
}

/**
 * DE diff 裁决状态投影层（DE-DIFF · SM-DE-01 · X-FORBID-007）。
 *
 * 权威态归后端 SM-DE-01：pending / accepted / rejected / expired（status 单一枚举，A-SYS-I-P-01）。
 * DiffCard 的 8 个视觉态 = 后端 status 的投影 + 裁决往返的过渡/呈现态：
 *   validating/applying 是后台 accepted apply 往返（ws.apply_diff）期间的过渡态；
 *   conflict/error 是呈现态（冲突重检 BR-DE-DATA-003 / 落盘失败）。
 * 三者均非前端另立的平行业务态——单源 deStore 同时驱动 DiffCard 与 GreenReview（X-INTER-001）。
 *
 * 真实 diff 来自后端 de.generate_diff 投影；当前编辑器草稿路径经 save 落盘，后台路径可经 ws.apply_diff 落盘。
 *
 * 三态归属（A-CORE-C-T-01 §4 映射表）：deStore 是 LogicalCandidate（逻辑态候选）的前端投影层，
 * 不是 DisplayState。其所持 DiffView[].state 变化通过 ED 受控接口驱动 ProseMirror doc 修改，
 * 这是"逻辑候选态变化 → 经受控接口修改逻辑态"的合法链路，不是"显示态变化触发逻辑态"。
 */

export type DiffCardState =
  | "pending"
  | "validating"
  | "applying"
  | "accepted"
  | "rejected"
  | "expired"
  | "conflict"
  | "error";

/** 裁决状态之外的内容效果态：供历史只读卡区分已保存与已接受但内容已丢失。 */
export type DiffEffectStatus = "not_applicable" | "awaiting_save" | "saved" | "discarded_on_abnormal_exit";

/** 后端 SM-DE-01 运行态（Rust DiffState 的 Debug 名，A-DE-M-S-01 §2）；经广播投影到 8 视觉态。 */
export type RustDiffState =
  | "Generating"
  | "Pending"
  | "Accepted"
  | "Rejected"
  | "Expired"
  | "GenFailed";

/** Rust SM-DE-01 DiffState → DiffCard 视觉态（A-CORE-X-L-04 §6.2）。applying 落盘往返过渡态
 *  由 SM-WS-02 广播补充（Task 2-D），不在本映射。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-010
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=RustDiffState | out=DiffCardState | does_not=own_decision
 */
export function mapRustDiffState(s: RustDiffState): DiffCardState {
  switch (s) {
    case "Generating":
      return "pending"; // 生成中暂显 pending
    case "Pending":
      return "pending";
    case "Accepted":
      return "accepted";
    case "Rejected":
      return "rejected";
    case "Expired":
      return "expired";
    case "GenFailed":
      return "error";
  }
}

/** 后端 SM-WS-02 落盘机运行态（Rust DiffApplyState 的 Debug 名，A-WS-M-S-01 §3）。 */
export type RustDiffApplyState =
  | "AwaitingDecision"
  | "Applying"
  | "Applied"
  | "Discarded"
  | "ApplyError";

/** Rust SM-WS-02 DiffApplyState → DiffCard 视觉态（A-CORE-X-L-04 Task 2-D）。
 *  Applied→accepted（落盘完成）；Discarded/AwaitingDecision 由 SM-DE-01 驱动终态，本机不投影（null）。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-011
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=WsApplyState | out=ApplyState | does_not=own_decision
 */
export function mapWsApplyState(s: RustDiffApplyState): DiffCardState | null {
  switch (s) {
    case "Applying":
      return "applying";
    case "Applied":
      return "accepted";
    case "ApplyError":
      return "error";
    case "Discarded":
    case "AwaitingDecision":
      return null; // 终态归 SM-DE-01（rejected/expired）；待裁决态不投影
  }
}

/** GreenReview 2 态——由 DiffCardState 派生，只覆盖尚未裁决的卡；终态不再保留装饰。 */
export type GreenReviewState = "pending" | "applying";

/** expired 6 种细分原因（含 F4 决策 D5=B 的 superseded_by_diff 合并覆盖语义）。 */
export type ExpiredReason =
  | "document_revision_advanced"
  | "superseded_by_diff"
  | "block_resolve_failed"
  | "overlapping_range"
  | "external_file_changed"
  | "apply_replace_failed";

export type DiffDraftMode = "current_editor" | "open_session" | "headless_session" | "background";
export type DiffSnapshotSource =
  | "active_editor"
  | "active_editor_session"
  | "open_editor_session"
  | "headless_editor_session"
  | "disk_snapshot";
/** 当前编辑器草稿的本地预览状态；与后端 pending/accepted/rejected 裁决态分离。 */
export type DraftPreviewState = "queued" | "applied" | "failed";

export const EXPIRED_REASON_TEXT: Record<ExpiredReason, string> = {
  document_revision_advanced: "原文已被手动编辑，建议重新生成",
  superseded_by_diff: "已被后续修改合并覆盖，无需单独裁决",
  block_resolve_failed: "原始块已不可定位，建议重新生成",
  overlapping_range: "与已接受的修改范围重叠，建议重新生成",
  external_file_changed: "文件在磁盘上被外部修改，建议重新生成",
  apply_replace_failed: "多次重试后写入仍失败，建议重新生成",
};

const SUPERSEDED_REASON_PREFIX = "superseded_by_diff:";

/** 解析后端 `terminal_reason = "superseded_by_diff:<newDiffId>"` 中的后继 Diff ID。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-012
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=SupersededField | out=SupersededDiffIdOrNull | does_not=own_decision
 */
export function parseSupersededByDiffId(terminalReason?: string | null): string | undefined {
  if (!terminalReason || !terminalReason.startsWith(SUPERSEDED_REASON_PREFIX)) return undefined;
  const id = terminalReason.slice(SUPERSEDED_REASON_PREFIX.length).trim();
  return id || undefined;
}

const NON_RETRYABLE_BACKGROUND_ERROR_CODES = new Set([
  "WS_APPLY_REPLACE_FAILED",
  "WS_SAVE_CONFLICT",
  "DE_BDOCX_DRAFT_REQUIRED",
  "DE_IMAGE_OPERATION_REQUIRES_LOGICAL_STATE",
  "DE_OPEN_DOC_REQUIRES_LOGICAL_STATE",
]);

/**
 * 判定 error 态 DiffCard 是否允许执行持久化/落盘重试（DIFF-P2-03）：
 * 1) 已应用到编辑器的草稿（draftApplied）在 de.accept_draft_diff 失败后允许重试；
 * 2) 无 LogicalState 的纯后台 diff（draftMode=background）在 SM-WS-02 ApplyError 后，
 *    后端 pending_diffs 仍为 pending，非语义/冲突类错误允许经 Retry 再次尝试落盘；
 * 3) 编辑器预览未应用失败（draftPreviewState=failed）或非重试错误码禁止伪装为重试。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-013
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffError | out=RetryableBoolean | does_not=own_decision
 */
export function canRetryDiffError(diff: DiffView | null | undefined): boolean {
  if (!diff || diff.state !== "error") return false;
  if (diff.draftApplied) return true;
  if (diff.draftMode === "background" && diff.draftPreviewState !== "failed") {
    return !NON_RETRYABLE_BACKGROUND_ERROR_CODES.has(diff.errorCode ?? "");
  }
  return false;
}

export interface DiffView {
  diffId: string;
  /** 归属的 AG 会话；用于把 DiffCard 插回对应会话的信息流。 */
  sessionId?: string;
  /** 归属的 AgentTurn；用于审计与同回合批量组织。 */
  turnId?: string;
  /** 受限任务实例关联（TERM-AG-015 · UNC-09 数据层）：DiffCard 归属的 TaskRun。 */
  taskRunId?: string;
  /** DiffCard 在消息流中的锚点消息 id，通常为本回合 assistant 消息。 */
  anchorMessageId?: string;
  /** 前端生成顺序；同一消息下多张卡按此稳定排序。 */
  createdAt?: number;
  blockId: string; // GreenReview 装饰锚（与 ED BlockIdExtension 对齐）
  /** 归属编辑器宿主类型（DiffCore 多宿主路由；缺省时按 relPath/editFormat 派生）。 */
  hostKind?: DiffHostKind;
  /** 结构化多宿主锚点（DiffCore 统一契约；缺省时由 blockId/affectedBlockIds 自动派生）。 */
  anchor?: DiffAnchor;
  /** 目标块 0 起序号；text 文档/open session 无 blockId 时使用。 */
  blockIndex?: number | null;
  /** 目标文档相对路径（pending 按文件归属投影到文件树/标签）。 */
  relPath?: string;
  /** 人读位置摘要（如“Block 3”或“整篇”），与 blockId 一起用于 DiffCard 定位呈现。 */
  locationLabel?: string;
  /** AgentEdit 修改类型；Editor 只允许显式 replace_document 执行整篇草稿替换。 */
  patchKind?: "replace_block" | "block_ops" | "replace_document" | "style_ops" | "table_ops" | "image_ops" | "ude_batch" | "pptx_operation" | "xlsx_ops";
  /** DiffProjection 分流路径：active 草稿 / open session 自动应用 / 未打开后台路径。 */
  draftMode?: DiffDraftMode;
  /** DiffProjection 生成基线来源。 */
  snapshotSource?: DiffSnapshotSource;
  /** 生成时 ED session 版本；open session 必填。 */
  baseSessionVersion?: number;
  /** 生成时内容哈希；open session 必填。 */
  baseContentHash?: string;
  /** 此卡对应一个后端一次性 PreviewAck checkpoint；只有真实 LogicalState 预览成功后才可续片段。 */
  previewContinuationRequired?: boolean;
  title: string;
  before: string;
  after: string;
  state: DiffCardState;
  /** 样式变更摘要（PI-ED-11 · D-3 方案A：回合产出样式修改经 DiffCard 裁决）。人读描述行，
   *  由 StyleOp 序列（载荷 style_ops，A-DE-M-T-01 v1.1）投影；空/缺省 = 纯文本 diff。 */
  styleOps?: string[];
  /** 可执行 StyleOp 载荷；由编辑器草稿路径消费，DiffCard 仍显示 styleOps 摘要。 */
  styleOpsPayload?: StyleOp[];
  /** 富文档结构化块操作；beforeNode/afterNode 是接受、展示和精确拒绝的执行真值。 */
  blockOps?: string[];
  blockOpsPayload?: StructuredBlockEditPayload;
  blockAffectedIds?: string[];
  /** ProposalBatch 只表达同一次模型提案的组内关联；各卡仍独立裁决。 */
  proposalBatch?: { id: string; groupIndex: number; groupCount: number };
  /** 表格结构操作与其前后结构快照；table_ops 不得回退为 HTML 块替换。 */
  tableOps?: string[];
  tableOpsPayload?: TableEditPayload;
  tableBefore?: TableSnapshot;
  tableAfter?: TableSnapshot;
  /** 受控项目图片插入/文档图片删除及其当前 LogicalState 前后投影。 */
  imageOps?: string[];
  imageOpsPayload?: ImageEditPayload;
  imageBefore?: DocumentImageSnapshot[];
  imageAfter?: DocumentImageSnapshot[];
  imageAffectedBlockIds?: string[];
  /** UDE 复合事务载荷（高精度字符级 / 全内容模型 / D1–D8 非内容域原子批次）。 */
  udeBatchPayload?: UdeBatchDiffPayload;
  /** UDE 预览前的完整正文 + 非内容域快照，供 Reject 100% 无损回滚。 */
  udeInverseSnapshot?: UdeInverseSnapshot;
  /** 当前编辑器草稿预览的实际结果。queued 仅表示客户端尚待应用，并不代表文档已改变。 */
  draftPreviewState?: DraftPreviewState;
  /** 已将 after 应用到当前编辑器草稿；accept 只确认，save 才落盘。 */
  draftApplied?: boolean;
  /** 草稿应用前的完整编辑器内容，用于 reject 后判断是否可恢复原标签态。 */
  draftBaseContent?: string;
  /** BDocx 预览前的完整 ProseMirror JSON 树（仅前端内存态，不持久化），用于 reject 无损回滚并保留 OOXML 原位属性。 */
  draftBasePmDoc?: Record<string, unknown>;
  /** 草稿应用后（刚应用完那一刻）的编辑器内容快照，用于 D4 后置编辑检测：
   *  reject 时比较当前内容与该字段：相等 = 无后置编辑，不等 = 用户又编辑过。 */
  draftAfterContent?: string;
  /** 草稿应用前的标签态；reject 完全回到 base content 时恢复。 */
  draftBaseTabState?: TabState;
  /** 草稿应用前 edStore 对应路径的 tabState 是否为 dirty（布尔值）；
   *  用于 D4 修复（A-CORE-C-T-01 §5.4）：避免 pending_diff 覆盖后真实脏态丢失。
   *  true = 用户在 diff 到来前已编辑过文档，裁决后（accepted/rejected）应恢复为 dirty。 */
  draftBaseDirty?: boolean;
  /** 草稿已随普通保存链落盘；GreenReview 已在接受时复位，本字段只保留卡片/历史投影的落盘效果。 */
  draftSaved?: boolean;
  expiredReason?: ExpiredReason;
  /** 若该卡因被同文档后序重叠修改覆盖而过期（superseded_by_diff），记录覆盖它的后序 Diff ID。 */
  supersededByDiffId?: string;
  /** F1（非重叠残余保留）：同文档后序修改仅局部覆盖本卡部分目标块时，记录已被覆盖的目标键。 */
  supersededTargetKeys?: string[];
  /** F1（非重叠残余保留）：局部重叠后本卡仍承担裁决与回滚责任的剩余目标键。 */
  residualTargetKeys?: string[];
  /** F1（非重叠残余保留）：对本卡产生局部重叠的后序 Diff ID 列表。 */
  partialOverlapByDiffIds?: string[];
  conflictWith?: string; // conflict 态：重叠的另一条 diff id
  errorCode?: string; // error 态：错误码
  timelineSeq?: number; // accepted 后的时间轴号
  /** 历史恢复卡或不可用卡：只展示，不允许从历史重新触发裁决/重试。 */
  readonly?: boolean;
  /** 后端 pending_diffs.effect_status 的历史投影；实时新卡尚未持久化时可为空。 */
  effectStatus?: DiffEffectStatus;
  /** 后端 terminal_reason 的历史投影，如 abnormal_exit。 */
  terminalReason?: string | null;
}

export type ProposalBatchCohort =
  | { status: "single"; diffs: DiffView[] }
  | { status: "waiting"; diffs: DiffView[] }
  | { status: "invalid"; diffs: DiffView[]; reason: string }
  | { status: "ready"; diffs: DiffView[] };

function blockOperationTarget(operation: StructuredBlockEditPayload["operations"][number]): string {
  if (operation.op === "insert_before" || operation.op === "insert_after" || operation.op === "append") {
    const attrs = operation.afterNode && typeof operation.afterNode === "object"
      ? (operation.afterNode as { attrs?: unknown }).attrs
      : undefined;
    const inserted = attrs && typeof attrs === "object"
      ? (attrs as { blockId?: unknown }).blockId
      : undefined;
    return typeof inserted === "string" ? inserted : "";
  }
  return operation.blockId;
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-DE-DE-DIFF-007, BR-DE-STATE-001-RB-DE-DE-DIFF-007
 * type:     RB
 * chain:    DE-DIFF, ED-EDIT
 * rules:    BR-DE-DATA-001, BR-DE-STATE-001
 * term_ref: TERM-DE-001, TERM-DE-005
 * boundary: in=PendingDiffViewsWithProposalBatchIdentity | out=ValidatedProposalBatchCohort(stableGroupOrderAndSharedBase) | effect=none
 */
/** 收齐并验证同文档 ProposalBatch cohort；失败只返回事实，不改变 DiffCard 或 LogicalState。 */
export function resolveProposalBatchCohort(all: DiffView[], current: DiffView): ProposalBatchCohort {
  const batch = current.proposalBatch;
  if (!batch || batch.groupCount <= 1) return { status: "single", diffs: [current] };
  const diffs = all
    .filter((diff) => diff.proposalBatch?.id === batch.id)
    .sort((left, right) => (
      (left.proposalBatch?.groupIndex ?? 0) - (right.proposalBatch?.groupIndex ?? 0)
    ));
  if (diffs.length < batch.groupCount) return { status: "waiting", diffs };
  if (diffs.length !== batch.groupCount || diffs.some((diff, index) => (
    diff.proposalBatch?.groupCount !== batch.groupCount
    || diff.proposalBatch.groupIndex !== index + 1
    || diff.relPath !== current.relPath
    || diff.patchKind !== "block_ops"
    || diff.draftMode !== "current_editor"
    || !diff.blockOpsPayload
    || diff.baseSessionVersion !== current.baseSessionVersion
    || diff.baseContentHash !== current.baseContentHash
  ))) {
    return { status: "invalid", diffs, reason: "DE_PROPOSAL_BATCH_INVALID" };
  }
  const targets = new Set<string>();
  for (const diff of diffs) {
    for (const operation of diff.blockOpsPayload?.operations ?? []) {
      const target = blockOperationTarget(operation);
      if (!target || targets.has(target)) {
        return { status: "invalid", diffs, reason: "DE_PROPOSAL_BATCH_TARGET_OVERLAP" };
      }
      targets.add(target);
    }
  }
  return { status: "ready", diffs };
}

interface DeState {
  diffs: DiffView[];
  batchState: "idle" | "applying" | "done";
  batchExpiredCount: number;
  /** P2-3: 跨文档全部接受后尚未保存落盘的后台文档路径（供批量条提供一键保存并打开引导）。 */
  acceptedBackgroundPaths: string[];
}

// PI-FE-11：diff 来自真实 de.generate_diff/list_diffs（不再有 demo 占位）。
let state: DeState = { diffs: [], batchState: "idle", batchExpiredCount: 0, acceptedBackgroundPaths: [] };
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}
function setDiffs(diffs: DiffView[], patch: Partial<DeState> = {}) {
  state = { ...state, diffs, ...patch };
  emit();
}
function mapDiff(id: string, fn: (d: DiffView) => DiffView) {
  setDiffs(state.diffs.map((d) => (d.diffId === id ? fn(d) : d)));
}

/**
 * 前端草稿预览的最小审计事件。只记录 proposal 身份和结果，不记录正文，便于从运行日志区分
 * 「已生成建议」与「编辑器实际应用结果」。
 */
function traceDraftPreview(id: string, state: Exclude<DraftPreviewState, "queued">, errorCode?: string) {
  console.info(`[de-draft-preview] ${JSON.stringify({
    event: "draft_preview_result",
    diff_id: id,
    preview_state: state,
    error_code: errorCode ?? null,
  })}`);
}

/** DiffCardState → GreenReview 2 态（仅未裁决卡；accepted/rejected/expired/error → 无装饰）。
 *  终态复位由裁决态派生，保存不再调整装饰。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-014
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffCardStateAndPayload | out=GreenReviewState | does_not=own_decision
 */
export function toGreenReview(s: DiffCardState): GreenReviewState | null {
  switch (s) {
    case "pending":
    case "conflict":
      return "pending";
    case "validating":
    case "applying":
      return "applying";
    case "accepted":
    case "rejected":
    case "expired":
    case "error":
      return null;
  }
}

/**
 * @GOV
 * codes:    BR-DE-STATE-001-RB-DE-DE-DIFF-002
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-STATE-001
 * term_ref: TERM-DE-001, TERM-DE-003
 * boundary: in=diffStateProjection | out=DiffViewState(terminalsIrreversibleProjectsBackendSMDE01)
 */
/// diff 状态投影（BR-DE-STATE-001）：DiffView 8 视觉态投影后端 SM-DE-01（pending/accepted/rejected/
/// expired 权威态 + validating/applying/conflict/error 过渡呈现态）。三终态互斥不可逆——当前编辑器草稿
/// 路径 accepted 只确认并等待 save，后台路径 accepted 可触发 ws.apply_diff（编排在 deService）。
export const deStore = {
  subscribe(cb: () => void) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  getSnapshot(): DeState {
    return state;
  },

  /** 新增一条待裁决修改（de.generate_diff 成功后投影；before/after 为本地预览）。 */
  addDiff(view: DiffView) {
    setDiffs([...state.diffs, view]);
  },

  /**
   * 投影后端 SM-DE-01 转移（A-CORE-X-L-04 Task 2-B/3-A · X-FORBID-007）：由 smListeners 监听
   * `sm:SM-DE-01:state_changed` 调用，是 diff **权威业务态**的唯一写入口。Rust DiffState → 8 视觉态；
   * 三终态互斥——已 accepted/rejected/expired 不被覆盖（与后端 transition 守护一致）。
   */
  applyBackendState(diffId: string, rustState: RustDiffState, _terminal: boolean) {
    mapDiff(diffId, (d) => {
      if (["accepted", "rejected", "expired"].includes(d.state)) return d;
      const nextState = mapRustDiffState(rustState);
      return {
        ...d,
        state: nextState,
        ...(nextState === "accepted" || nextState === "rejected" || nextState === "expired"
          ? { draftBasePmDoc: undefined, udeInverseSnapshot: undefined }
          : {}),
      };
    });
  },

  /**
   * 本地呈现态（非后端权威业务态）：裁决往返期间的 validating/applying 过渡态、及 conflict/error
   * 呈现态，由 deService 在 await 期间设置。已是后端终态者不被覆盖（不与广播相争）。
   * 注：SM-WS-02 集成后（Task 2-D）validating/applying 改由其落盘机广播驱动。
   */
  setLocalView(id: string, next: Extract<DiffCardState, "validating" | "applying" | "conflict" | "error">, patch: Partial<DiffView> = {}) {
    mapDiff(id, (d) => {
      if (["accepted", "rejected", "expired"].includes(d.state)) return d;
      return { ...d, state: next, ...patch };
    });
  },

  expireLocal(id: string, patch: Partial<DiffView> = {}) {
    mapDiff(id, (d) => {
      if (["accepted", "rejected", "expired"].includes(d.state)) return d;
      return { ...d, state: "expired", readonly: true, draftBasePmDoc: undefined, udeInverseSnapshot: undefined, ...patch };
    });
  },

  /**
   * 投影后端 SM-WS-02 落盘机转移（A-CORE-X-L-04 Task 2-D · X-FORBID-007）：由 smListeners 监听
   * `sm:SM-WS-02:state_changed` 调用。Applying→applying 过渡呈现、Applied→accepted、ApplyError→error；
   * Discarded/AwaitingDecision 不投影（终态归 SM-DE-01）。已是终态者不被覆盖。
   */
  applyWsApplyState(diffId: string, wsState: RustDiffApplyState) {
    const visual = mapWsApplyState(wsState);
    if (!visual) return;
    mapDiff(diffId, (d) => {
      if (["accepted", "rejected", "expired"].includes(d.state)) return d;
      return { ...d, state: visual };
    });
  },

  /** 合并展示元数据（如 accepted 后的 timelineSeq），不改变状态——供 deService 回填后端调用结果。 */
  attachMeta(id: string, patch: Partial<DiffView>) {
    mapDiff(id, (d) => ({ ...d, ...patch }));
  },

  setTableSnapshots(id: string, tableBefore: TableSnapshot, tableAfter: TableSnapshot) {
    mapDiff(id, (d) => ({ ...d, tableBefore, tableAfter }));
  },

  setImageSnapshots(
    id: string,
    imageBefore: DocumentImageSnapshot[],
    imageAfter: DocumentImageSnapshot[],
    imageAffectedBlockIds: string[],
  ) {
    mapDiff(id, (d) => ({ ...d, imageBefore, imageAfter, imageAffectedBlockIds }));
  },

  /** 编辑器无法应用 pending 草稿时记录明确的本地预览失败；不把失败误说成已显示或已写入。 */
  markDraftPreviewFailed(id: string, errorCode: string) {
    let transitioned = false;
    mapDiff(id, (d) => {
      if (["accepted", "rejected", "expired"].includes(d.state)) return d;
      transitioned = d.state !== "error" || d.draftPreviewState !== "failed" || d.errorCode !== errorCode;
      return { ...d, state: "error", draftPreviewState: "failed", errorCode };
    });
    if (transitioned) traceDraftPreview(id, "failed", errorCode);
  },

  /** 标记草稿已应用到编辑器。记录 baseContent/baseTabState/baseDirty 及 afterContent（D4 修复，
   *  A-CORE-C-T-01 §5.4），使 reject 后可通过比较当前内容与 afterContent 准确判断是否有后置编辑。
   *  baseContent/baseTabState 从 edStore 活动会话取；baseDirty 取该时的 tabState === "dirty"；
   *  afterContent 为 diff 应用后的编辑器内容快照。 */
  markDraftApplied(
    id: string,
    baseContent?: string,
    baseTabState?: TabState,
    afterContent?: string,
    basePmDoc?: Record<string, unknown>,
  ) {
    const baseDirty = baseTabState === "dirty";
    let transitioned = false;
    mapDiff(id, (d) => {
      transitioned = d.draftPreviewState !== "applied" || !d.draftApplied;
      return {
        ...d,
        draftPreviewState: "applied",
        draftApplied: true,
        draftBaseContent: baseContent,
        draftBasePmDoc: basePmDoc,
        draftBaseTabState: baseTabState,
        draftBaseDirty: baseDirty,
        draftAfterContent: afterContent,
        draftSaved: false,
      };
    });
    if (transitioned) traceDraftPreview(id, "applied");
  },

  /** 标记草稿已随普通保存链落盘；只更新落盘效果与卡片文字，不参与 GreenReview 复位。 */
  markDraftSaved(relPath: string) {
    const remainingBg = state.acceptedBackgroundPaths.filter((p) => p !== relPath);
    setDiffs(
      state.diffs.map((d) => {
        if (d.relPath !== relPath || !d.draftApplied) return d;
        if (d.state === "accepted") return { ...d, draftSaved: true };
        // pending 必须先经保存前的 `de.accept_draft_diff` 持久化接受；前端不能自行伪造 accepted。
        return d;
      }),
      { acceptedBackgroundPaths: remainingBg },
    );
  },

  setAcceptedBackgroundPaths(paths: string[]) {
    const deduped = Array.from(new Set(paths.filter(Boolean)));
    setDiffs(state.diffs, { acceptedBackgroundPaths: deduped });
  },

  dismissBackgroundSaveNotice() {
    if (state.acceptedBackgroundPaths.length > 0) {
      setDiffs(state.diffs, { acceptedBackgroundPaths: [] });
    }
  },

  /** 审计修复（2026-07-26 · D3）：background→open_session 锚点迁移。
   *  当文档从"未打开"变为"已打开"时，将磁盘快照 block_index 映射为编辑器 blockId。 */
  migrateDraftMode(diffId: string, blockId: string, draftMode: DiffDraftMode) {
    mapDiff(diffId, (d) => ({ ...d, blockId, blockIndex: null, draftMode, snapshotSource: "active_editor_session" }));
  },

  setBatch(batchState: DeState["batchState"], expiredCount = 0) {
    setDiffs(state.diffs, { batchState, batchExpiredCount: expiredCount });
  },

  /** 关闭已过期终态卡片（仅移除本地展示项，不违反 BR-DE-STATE-001 终态不可逆、不触达后端）。 */
  dismissExpired(diffId: string) {
    const next = state.diffs.filter((d) => !(d.diffId === diffId && d.state === "expired"));
    if (next.length !== state.diffs.length) setDiffs(next);
  },

  /** 独立悬浮窗口镜像水合：接收主窗口投影的 DiffView 列表与批量状态。 */
  hydrateFloatMirror(
    diffs: DiffView[],
    batchState: DeState["batchState"],
    acceptedBackgroundPaths: string[],
  ) {
    setDiffs(diffs, { batchState, acceptedBackgroundPaths });
  },

  /** 切换/关闭 workspace 时清空 diff（避免残留旧项目的待裁决修改）。 */
  reset() {
    setDiffs([], { batchState: "idle", batchExpiredCount: 0, acceptedBackgroundPaths: [] });
  },
};

/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-DE-DE-DIFF-008
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=NoInput | out=DeStoreProjection | does_not=own_db_truth
 */
export function useDeStore(): DeState {
  return useSyncExternalStore(deStore.subscribe, deStore.getSnapshot);
}

/** 细粒度 Diff 选择器订阅：避免无关文档的 diff 变更触发 AG 组件重渲。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-DE-DE-DIFF-009
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=SelectorAndEquality | out=SelectedDeState | does_not=own_db_truth
 */
export function useDeStoreSelector<T>(
  selector: (state: DeState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cacheRef = useRef<{ hasValue: boolean; value: T }>({
    hasValue: false,
    value: undefined as T,
  });
  return useSyncExternalStore(deStore.subscribe, () => {
    const next = selector(deStore.getSnapshot());
    if (cacheRef.current.hasValue && isEqual(cacheRef.current.value, next)) {
      return cacheRef.current.value;
    }
    cacheRef.current = { hasValue: true, value: next };
    return next;
  });
}
