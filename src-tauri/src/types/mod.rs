//! PI-SYS-02 · 跨模块共享数据结构 · BR-SYS-DATA-002 / X-SHARED-001
//!
//! 承接 A-SYS-I-P-01：跨模块传递的实体/类型/枚举契约的单一来源（SSOT）。
//! 字段语义对齐 A-SYS-I-P-01 §3；具体序列化与时间标量为实现选型（A 类债务）。

use serde::{Deserialize, Serialize};

/**
 * @GOV
 * codes:    BR-SYS-DATA-002-DATA-SYS-DATA-MIGRATE-001, BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001
 * type:     DATA
 * chain:    DATA-MIGRATE
 * rules:    BR-SYS-DATA-002, BR-SYS-DATA-008
 * term_ref: TERM-AG-020, TERM-AG-021, TERM-AG-023
 * boundary: in=structDefinitions | out=WorkspaceRef,DocRef,PendingDiff,DiffProjection,TimelineEntry,WorkspaceTimelineEntry,WorkspaceOperationPlan,WorkspaceOperationEntry,CreateDocumentBundle,RefInjection,ReferencePayload,MemoryInjection,KnowledgeInjection,AgentContextFacts,AgentContextFactsV1,AgentContextFactsV2,AgentContextCurrentDocumentV2,AgentPendingPreviewV2,EvidenceLedgerV1,ProjectReportV2,ToolCallReceiptV1
 */
// 跨模块共享实体与枚举集合的单一契约来源（BR-SYS-DATA-002）：任何模块不得在本模块之外
// 私自重定义这些结构或枚举集合；状态转移语义不属本块，归各 owner 状态机。

/// workspace 引用（边界标识，A-SYS-I-P-01 §3 / REQ-CORE-001）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceRef {
    pub workspace_id: String,
    /// 用户选定的本地根目录绝对路径——文件 I/O / 搜索 / diff / 上下文的唯一边界。
    pub root_path: String,
    pub is_active: bool,
}

/// workspace 内文档定位（A-SYS-I-P-01 §3）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DocRef {
    pub workspace_id: String,
    /// workspace 内相对路径；不得越出 root_path（X-FORBID-004）。
    pub rel_path: String,
    /// 文档类型（md / docx 等）。
    pub doc_type: String,
}

pub const AGENT_CONTEXT_FACTS_VERSION_V1: &str = "agent-context-facts-v1";
pub const AGENT_CONTEXT_FACTS_VERSION_V2: &str = "agent-context-facts-v2";
pub const PROJECT_REPORT_VERSION_V2: &str = "project-report-v2";

/// Separate effect facts, not TurnEvents; settlement may arrive after a terminal event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityExecutionFactV1 {
    pub identity: ToolCallReceiptIdentityV1,
    pub phase: CapabilityExecutionPhase,
    pub receipt: Option<ToolCallReceiptV1>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CapabilityExecutionPhase {
    Started,
    Settled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ToolCallReceiptVersion {
    #[serde(rename = "tool-call-receipt-v1")]
    V1,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallExecutionStatus {
    Succeeded,
    Rejected,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallCompletionStatus {
    Completed,
    Waiting,
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallEffectStatus {
    NotApplicable,
    NotStarted,
    ProposalCreated,
    ResourcePrepared,
    ResourceExecuted,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallNextAction {
    None,
    AwaitUser,
    RespondBlocked,
    RetryExplicitly,
    InspectEffect,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallReceiptReferenceKind {
    DecisionRequest,
    PendingDiff,
    WorkspaceOperationPlan,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolCallReceiptReferenceV1 {
    pub kind: ToolCallReceiptReferenceKind,
    pub id: String,
}

/// Safe metadata only: raw IpcError.message remains in the model tool response, not the public event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallFailureV1 {
    pub code: String,
    pub retriable: bool,
    pub reauth_required: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallReceiptIdentityV1 {
    pub workspace_id: String,
    pub session_id: String,
    pub turn_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub capability_id: String,
    pub grant_id: String,
    pub attempt: u32,
}

/// SYS §3.1.0: immutable observation, never an authorization or mutable professional effect state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallReceiptV1 {
    pub version: ToolCallReceiptVersion,
    #[serde(flatten)]
    pub identity: ToolCallReceiptIdentityV1,
    pub execution_status: ToolCallExecutionStatus,
    pub completion_status: ToolCallCompletionStatus,
    pub effect_status: ToolCallEffectStatus,
    pub references: Vec<ToolCallReceiptReferenceV1>,
    pub failure: Option<ToolCallFailureV1>,
    pub evidence_ids: Vec<String>,
    pub next_action: ToolCallNextAction,
}

/// TERM-AG-020：ED/DE/WS→AG 的版本化会话事实，不携带文档正文或授权。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextDocumentFactV1 {
    pub rel_path: String,
    pub source: String,
    pub edit_format: String,
    pub content_format: String,
    pub dirty: bool,
    pub baseline: Option<String>,
    pub session_version: u64,
    pub content_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextSelectionFactV1 {
    pub rel_path: String,
    pub block_id: String,
    pub start: Option<usize>,
    pub end: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextProposalFactV1 {
    pub diff_id: String,
    pub session_id: String,
    pub rel_path: String,
    pub state: String,
    pub effect_status: Option<String>,
    pub saved: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentContextFactsV1 {
    pub version: String,
    pub workspace_id: String,
    pub turn_id: String,
    pub active_doc: Option<AgentContextDocumentFactV1>,
    pub open_docs: Vec<AgentContextDocumentFactV1>,
    pub selections: Vec<AgentContextSelectionFactV1>,
    pub proposal_facts: Vec<AgentContextProposalFactV1>,
}

/// V2 separates resource identity from acquired LogicalState. No defaults for required facts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentContextActiveTargetV2 {
    pub rel_path: String,
    pub load_seq: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentResourceAvailabilityV2 {
    NotRequested,
    Loading,
    Ready,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentContextSnapshotFactV2 {
    pub source: String,
    pub edit_format: String,
    pub content_format: String,
    pub dirty: bool,
    pub baseline: Option<String>,
    pub session_version: u64,
    pub content_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentContextResourceV2 {
    pub rel_path: String,
    pub availability: AgentResourceAvailabilityV2,
    pub reason_code: Option<String>,
    pub snapshot: Option<AgentContextSnapshotFactV2>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentSelectionValidationV2 {
    Unverified,
    Valid,
    Stale,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentContextSelectionFactV2 {
    pub rel_path: String,
    pub block_id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub block_ids: Vec<String>,
    pub start: Option<usize>,
    pub end: Option<usize>,
    pub validation: AgentSelectionValidationV2,
    pub context_revision: u64,
}

/// 当前文档唯一版本事实：只由后端从 activeTarget + ready 快照派生；
/// 客户端声明时只能与派生值一致，避免第二版本源。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentContextCurrentDocumentV2 {
    pub rel_path: String,
    pub session_version: u64,
    pub content_hash: String,
    pub dirty: bool,
}

/// 预览三态：previewed 表示已写入当前 LogicalState，仅表示待裁决，不是“未生效”。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentPreviewStateV2 {
    Previewed,
    Accepted,
    Saved,
}

/// 单张待裁决预览的事实投影；仅携短摘要与目标定位，不携正文，不授予编辑或保存权限。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentPendingPreviewV2 {
    pub diff_id: String,
    pub rel_path: String,
    pub base_version: u64,
    pub base_content_hash: String,
    pub created_block_ids: Vec<String>,
    pub state: AgentPreviewStateV2,
    #[serde(default)]
    pub task_run_id: Option<String>,
    /// DiffCore 跨宿主变更感知：受影响目标（blockId / sid:<n> / sheet!A1 / slide:<n>#<shape>）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub affected_targets: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_summary: Option<String>,
}

/// M3-WP3.2 · 本会话最近已裁决 DiffCard 的精简品味回流事实（只读摘要，不含全文，向后兼容加法字段）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentDiffFeedbackFactV2 {
    pub diff_id: String,
    pub rel_path: String,
    pub decision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_summary: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentContextFactsV2 {
    pub version: String,
    pub workspace_id: String,
    pub session_id: String,
    pub turn_id: String,
    pub context_revision: u64,
    pub active_target: Option<AgentContextActiveTargetV2>,
    pub open_resources: Vec<AgentContextResourceV2>,
    pub selections: Vec<AgentContextSelectionFactV2>,
    pub proposal_facts: Vec<AgentContextProposalFactV1>,
    /// 加法事实（v2 向后兼容）：旧载荷缺省为 null，由后端从 ready 快照派生。
    #[serde(default)]
    pub current_document: Option<AgentContextCurrentDocumentV2>,
    /// 加法事实（v2 向后兼容）：旧载荷缺省为空数组。
    #[serde(default)]
    pub pending_previews: Vec<AgentPendingPreviewV2>,
    /// M3-WP3.2 加法事实（v2 向后兼容）：本会话最近 3 条已裁决 DiffCard 品味回流摘要。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub adjudication_feedback: Vec<AgentDiffFeedbackFactV2>,
}

impl AgentContextFactsV2 {
    pub fn ready_documents(&self) -> Vec<AgentContextDocumentFactV1> {
        self.open_resources
            .iter()
            .filter_map(|resource| {
                if resource.availability != AgentResourceAvailabilityV2::Ready {
                    return None;
                }
                resource
                    .snapshot
                    .as_ref()
                    .map(|snapshot| AgentContextDocumentFactV1 {
                        rel_path: resource.rel_path.clone(),
                        source: snapshot.source.clone(),
                        edit_format: snapshot.edit_format.clone(),
                        content_format: snapshot.content_format.clone(),
                        dirty: snapshot.dirty,
                        baseline: snapshot.baseline.clone(),
                        session_version: snapshot.session_version,
                        content_hash: snapshot.content_hash.clone(),
                    })
            })
            .collect()
    }
}

/// Version dispatch is explicit; V2 is never deserialized through the V1 shape.
#[derive(Debug, Clone, Serialize)]
#[serde(untagged)]
pub enum AgentContextFacts {
    V1(AgentContextFactsV1),
    V2(AgentContextFactsV2),
}

impl AgentContextFacts {
    pub fn version(&self) -> &str {
        match self {
            Self::V1(f) => &f.version,
            Self::V2(f) => &f.version,
        }
    }
    pub fn ready_documents(&self) -> Vec<AgentContextDocumentFactV1> {
        match self {
            Self::V1(f) => f.open_docs.clone(),
            Self::V2(f) => f.ready_documents(),
        }
    }
    pub fn revision(&self) -> Option<u64> {
        match self {
            Self::V1(_) => None,
            Self::V2(f) => Some(f.context_revision),
        }
    }
    pub fn selection_count(&self) -> usize {
        match self {
            Self::V1(f) => f.selections.len(),
            Self::V2(f) => f.selections.len(),
        }
    }
    pub fn proposal_count(&self) -> usize {
        match self {
            Self::V1(f) => f.proposal_facts.len(),
            Self::V2(f) => f.proposal_facts.len(),
        }
    }
}

/// TERM-AG-023：运行时从同一 AgentTurn 的持久化读取事件派生的证据项。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceItemV1 {
    pub evidence_id: String,
    pub workspace_id: String,
    pub turn_id: String,
    pub rel_path: String,
    pub source: String,
    pub coverage: String,
    pub version_or_hash: String,
    pub source_event_id: String,
    pub seq: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceLedgerV1 {
    pub turn_id: String,
    pub through_seq: u64,
    pub evidence_items: Vec<EvidenceItemV1>,
}

/// TERM-AG-021：由 EvidenceLedger 派生的 ProjectReport 已读项。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectReportReadItemV2 {
    pub rel_path: String,
    pub source: String,
    pub coverage: String,
    pub evidence_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectReportUnreadItemV2 {
    pub rel_path: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectReportFindingV2 {
    pub statement: String,
    pub evidence_ids: Vec<String>,
    pub uncertainty: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectReportV2 {
    pub version: String,
    pub turn_id: String,
    pub evidence_through_seq: u64,
    pub requested_scope: Vec<String>,
    pub read_items: Vec<ProjectReportReadItemV2>,
    pub unread_items: Vec<ProjectReportUnreadItemV2>,
    pub findings: Vec<ProjectReportFindingV2>,
    pub uncertainties: Vec<String>,
}

/// diff 状态枚举集合（单一来源，BR-SYS-DATA-002）。
/// 转移语义（pending→accepted/rejected/expired）归 DE 状态机，不在此定义。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffStatus {
    Pending,
    Accepted,
    Rejected,
    Expired,
}

/// 待裁决 diff（跨模块持久化共享结构，REQ-CORE-002）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingDiff {
    pub diff_id: String,
    pub proposal_batch_id: String,
    pub group_index: u32,
    pub group_count: u32,
    pub target: DocRef,
    /// 生成来源模块编码（DE / AG / CBT 等）。
    pub origin_module: String,
    pub status: DiffStatus,
    /// 创建时间（epoch 毫秒；标量为实现选型）。
    pub created_at: i64,
    /// diff 内容载荷引用；内容形状归 DE，本结构仅占位。
    pub payload_ref: String,
}

/// 同一次已校验 ChangeProposal 的持久化关联；裁决终态仍只属于各 PendingDiff。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProposalBatch {
    pub proposal_batch_id: String,
    pub workspace_id: String,
    pub turn_id: Option<String>,
    pub tool_call_id: Option<String>,
    pub grouping_version: u32,
    pub created_at: i64,
}

/// AG 生产、DE 持有、WS/ED/前端消费的统一待裁决投影（A-SYS-I-P-01 §3）。
/// 跨模块字段只允许在本共享契约中定义；各模块可持有或转换，不得复制结构体定义。
#[derive(Debug, Clone, Serialize)]
pub(crate) struct DiffProjection {
    pub(crate) diff_id: String,
    pub(crate) rel_path: String,
    pub(crate) patch_kind: String,
    pub(crate) block_id: Option<String>,
    pub(crate) block_index: Option<usize>,
    pub(crate) before_text: String,
    pub(crate) after_text: String,
    pub(crate) location_label: String,
    pub(crate) draft_mode: String,
    pub(crate) snapshot_source: String,
    pub(crate) base_session_version: Option<u64>,
    pub(crate) base_content_hash: Option<String>,
    pub(crate) style_ops: Option<serde_json::Value>,
    pub(crate) block_ops: Option<serde_json::Value>,
    pub(crate) table_ops: Option<serde_json::Value>,
    pub(crate) image_ops: Option<serde_json::Value>,
    pub(crate) proposal_batch_id: String,
    pub(crate) group_index: u32,
    pub(crate) group_count: u32,
    pub(crate) preview_checkpoint_required: bool,
    pub(crate) cross_doc: Option<bool>,
}

/// 文档级时间轴条目基线（REQ-CORE-007，主责 WS）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimelineEntry {
    pub entry_id: String,
    pub target: DocRef,
    /// 文档版本序，单调递增。
    pub version_seq: u64,
    pub label: Option<String>,
    pub created_at: i64,
}

/// 工作区资源操作状态（TERM-WS-003 · SM-WS-04）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceOperationStatus {
    Planning,
    WaitingConfirm,
    Revalidating,
    Executing,
    AwaitingContent,
    Compensating,
    Completed,
    Rejected,
    Expired,
    FailedCompensated,
    PartialFailed,
    Interrupted,
}

impl WorkspaceOperationStatus {
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Completed
                | Self::Rejected
                | Self::Expired
                | Self::FailedCompensated
                | Self::PartialFailed
        )
    }
}

/// WorkspaceOperation 支持的资源副作用集合。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceOperationKind {
    CreateDocument,
    CreateFolder,
    RenameResource,
    MoveResource,
    DeleteResource,
    RestoreResource,
    DiscardCreatedResource,
    /// BR-AG-DATA-020：将用户本会话暂存附件（StagedAttachment）受控保存到工作区指定路径。
    ImportAttachment,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceResourceKind {
    File,
    Folder,
}

/// 冻结在 WorkspaceOperationPlan 内的单项资源操作。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceOperationItem {
    pub item_id: String,
    pub seq: u32,
    pub kind: WorkspaceOperationKind,
    pub source_rel_path: Option<String>,
    pub target_rel_path: Option<String>,
    pub resource_kind: WorkspaceResourceKind,
    pub recursive: bool,
    pub restore_payload_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachment_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
}

/// 计划生成时冻结、确认时重新采集并逐字段比对的资源基线。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceResourceBaseline {
    pub rel_path: String,
    pub exists: bool,
    pub resource_kind: Option<WorkspaceResourceKind>,
    pub size: Option<u64>,
    pub modified_at: Option<i64>,
    pub content_hash: Option<String>,
    pub manifest_hash: Option<String>,
}

/// 前置确认卡与执行消费者需要显示的真实影响清单。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct WorkspaceOperationConsequences {
    pub affected_sessions: Vec<String>,
    pub affected_diffs: Vec<String>,
    pub affected_references: Vec<String>,
    pub recursive_count: u64,
    pub recoverable: bool,
}

/// TERM-WS-004：落库后操作项、清单、基线与影响不可原地替换；仅生命周期字段推进。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceOperationPlan {
    pub plan_id: String,
    pub operation_id: Option<String>,
    pub idempotency_key: String,
    pub workspace_id: String,
    pub task_run_id: Option<String>,
    pub source_turn_id: Option<String>,
    pub operation_items: Vec<WorkspaceOperationItem>,
    pub frozen_manifest: Vec<WorkspaceResourceBaseline>,
    pub baseline_set: Vec<WorkspaceResourceBaseline>,
    pub consequences: WorkspaceOperationConsequences,
    pub compensation_policy: String,
    pub initial_content_ref: Option<String>,
    pub decision_request_id: Option<String>,
    pub status: WorkspaceOperationStatus,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceOperationItemStatus {
    Attempted,
    Completed,
    Compensated,
    Failed,
}

/// WorkspaceOperation 的逐项真实执行/补偿回执。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceOperationItemReceipt {
    pub item_id: String,
    pub seq: u32,
    pub status: WorkspaceOperationItemStatus,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub snapshot_ref: Option<String>,
    pub completed_at: i64,
}

/// TERM-WS-006：资源操作历史载荷；历史条目只追加、不覆盖。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceOperationEntry {
    pub entry_id: String,
    pub operation_id: String,
    pub plan_id: String,
    pub workspace_id: String,
    pub before_manifest: Vec<WorkspaceResourceBaseline>,
    pub after_manifest: Vec<WorkspaceResourceBaseline>,
    pub item_receipts: Vec<WorkspaceOperationItemReceipt>,
    pub compensation_receipts: Vec<WorkspaceOperationItemReceipt>,
    pub restore_kind: String,
    pub restore_payload_ref: Option<String>,
    pub final_status: WorkspaceOperationStatus,
    pub created_at: i64,
}

/// 一次 execute 的幂等结果；重复执行返回同一回执而不重复写 DiskState。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceOperationReceipt {
    pub operation_id: String,
    pub plan_id: String,
    pub final_status: WorkspaceOperationStatus,
    pub item_receipts: Vec<WorkspaceOperationItemReceipt>,
    pub compensation_receipts: Vec<WorkspaceOperationItemReceipt>,
    pub entry_id: Option<String>,
    #[serde(default)]
    pub invalidated_diff_ids: Vec<String>,
}

/// WorkspaceTimeline 的统一跨模块投影；payload_ref 决定类型化预览/恢复器。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceTimelineEntry {
    pub entry_id: String,
    pub workspace_id: String,
    pub entry_kind: String,
    pub target_refs: Vec<DocRef>,
    pub version_seq: u64,
    pub label: Option<String>,
    pub payload_ref: String,
    pub created_at: i64,
}

/// TERM-WS-007：资源创建与后置普通内容 Diff 的持久绑定。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateDocumentBundle {
    pub plan_id: String,
    pub workspace_id: String,
    pub target: DocRef,
    pub initial_content_ref: String,
    pub operation_id: Option<String>,
    pub initial_diff_id: Option<String>,
    pub rejection_guard_ref: Option<String>,
    pub status: String,
}

/// CreateDocumentBundle 初始内容 Diff 的拒绝补偿基线。三层身份必须同时保持不变，
/// 否则只允许把 Diff 置为过期，不得删除已经继续编辑或被外部改动的真实文件。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateDocumentRejectionGuard {
    pub plan_id: String,
    pub operation_id: String,
    pub target: DocRef,
    pub disk_baseline: WorkspaceResourceBaseline,
    pub logical_session_version: u64,
    pub logical_content_hash: String,
    pub created_at: i64,
}

/// 引用注入载荷基线（REQ-CORE-006，主责 REF；REF→AG/CBT 传递）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefInjection {
    pub target: DocRef,
    /// 块级锚集合；路径级引用时为空。
    pub block_ids: Option<Vec<String>>,
    /// 读取时点的目标内容（不缓存陈旧内容跨回合复用）。
    pub content: String,
    /// 来源标识，消费方可溯源到引用目标。
    pub origin_label: String,
}

/// 引用输入载荷基线（REQ-CORE-006，主责 REF；Composer→AG 显式引用主通道）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReferencePayload {
    Doc {
        #[serde(rename = "relPath")]
        rel_path: String,
        label: Option<String>,
    },
    Selection {
        #[serde(rename = "relPath")]
        rel_path: String,
        #[serde(rename = "blockId")]
        block_id: String,
        start: Option<usize>,
        end: Option<usize>,
        #[serde(rename = "blockIds", default, skip_serializing_if = "Option::is_none")]
        block_ids: Option<Vec<String>>,
        #[serde(rename = "endOffset", default, skip_serializing_if = "Option::is_none")]
        end_offset: Option<usize>,
        text: String,
        label: Option<String>,
    },
    Session {
        #[serde(rename = "sessionId")]
        session_id: String,
        title: String,
        messages: Vec<ReferenceSessionMessage>,
        label: Option<String>,
    },
    Memory {
        #[serde(rename = "entryId")]
        entry_id: Option<String>,
        title: Option<String>,
        content: String,
        label: Option<String>,
    },
    Knowledge {
        #[serde(rename = "entryId")]
        entry_id: Option<String>,
        title: Option<String>,
        content: String,
        #[serde(rename = "sourceRef")]
        source_ref: Option<String>,
        label: Option<String>,
    },
    Template {
        #[serde(rename = "templateId")]
        template_id: Option<String>,
        name: String,
        content: String,
        label: Option<String>,
    },
    Url {
        url: String,
        title: Option<String>,
        label: Option<String>,
    },
    LongText {
        text: String,
        #[serde(rename = "charCount")]
        char_count: usize,
        label: Option<String>,
    },
    /// 外部文件引用（F5，纳入 v1）：仅元数据（name/path/size），不读内容，守 X-FORBID-004。
    File {
        name: String,
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        size: Option<u64>,
        label: Option<String>,
        /// ExternalContentRef（TERM-REF-005）：可读扩展名的外部文件内容，仅当前回合 data-only 传递
        /// （mention_block 一次性，不落库/不转存）；None = 仅元数据、未读取内容（不伪称已读）。
        #[serde(default, rename = "readContent")]
        read_content: Option<String>,
    },
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-011-DATA-SYS-REF-INJECT-001
 * type:     DATA
 * chain:    REF-INJECT
 * rules:    BR-SYS-DATA-011
 * term_ref: TERM-REF-006, TERM-AG-031
 * boundary: in=StagedAttachmentAndModalitySchemas | out=StagedAttachmentRefModalitySupportStateAndModelCapabilityResolution
 */
/// 三态模态能力（A-SYS-I-P-01 §3.11 / TERM-AG-031）：替代二值 boolean，消除静态白名单误杀。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModalitySupportState {
    Supported,
    Unsupported,
    Unknown,
}

/// 四层模型模态能力解析结果（A-SYS-I-P-01 §3.11 / BR-AG-DATA-019）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCapabilityResolution {
    pub vision: ModalitySupportState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf: Option<ModalitySupportState>,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verified_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttl_secs: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// 图片附件像素尺寸元数据。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDimensions {
    pub width: u32,
    pub height: u32,
}

/// 通用多模态暂存附件轻量句柄（A-SYS-I-P-01 §3.11 / TERM-REF-006 / BR-SYS-DATA-011）：
/// 前端草稿、IPC 与模型侧仅持轻量句柄，严禁承载原始大体积 Base64 或宿主机绝对缓存路径。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedAttachmentRef {
    pub attachment_id: String,
    pub source: String,     // "staged" | "workspace"
    pub media_kind: String, // "image" | "text_file" | "document" | "binary"
    pub display_name: String,
    pub mime_type: String,
    pub byte_size: u64,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rel_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dimensions: Option<AttachmentDimensions>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

/// 代理会话引用中的消息快照。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReferenceSessionMessage {
    pub role: String,
    pub content: String,
}

/// 记忆注入载荷基线（主责 AST；AST→AG 传递）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MemoryInjection {
    /// 记忆条目标识（项目级 `mem_` / 用户级 `umem_`），供消费方回指撤销。
    pub entry_id: String,
    /// 记忆类型（分级依据，归 A-AST-M-T-01 §3）。
    pub memory_kind: String,
    pub content: String,
    /// 来源回合标识，消费方可溯源（AgentTurn）。
    pub origin_turn: String,
    /// 作用域：workspace / user（用户级本机全局，无 workspace_id）。
    pub scope: String,
    /// 是否参与自动注入（供给过滤，非生命周期状态）。
    pub enabled: bool,
    /// 来源权威分层：manual / explicit / confirmed（人类主导 L2）| auto（Agent 自动记 L3）。
    pub source_tier: String,
}

/// TaskRun 事件投影状态（TERM-AG-015 · SM-AG-04，BR-SYS-STATE-008）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskRunProjectionStatusV2 {
    Projected,
    Active,
    Waiting,
    Completed,
    Failed,
    Cancelled,
    Interrupted,
}

/// TaskStep 只读投影状态；candidate 不承诺执行。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStepProjectionStatusV2 {
    Candidate,
    Active,
    Waiting,
    Completed,
    Failed,
    Cancelled,
}

/// TaskStep 由一个真实 TurnEvent 或当前 route revision 派生，不是执行单元。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskStepProjectionV2 {
    pub step_id: String,
    pub kind: String,
    pub label: String,
    pub status: TaskStepProjectionStatusV2,
    #[serde(default)]
    pub depends_on: Vec<String>,
    pub source_event_id: String,
    pub source_event_seq: u64,
    pub result: Option<String>,
}

/// TaskPlan 是模型当前可见 route revision 的只读投影；不含授权、游标或执行命令。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskPlanProjectionV2 {
    pub plan_id: String,
    pub task_run_id: String,
    pub through_seq: u64,
    pub route_revision: u64,
    pub summary: String,
    pub candidate_steps: Vec<TaskStepProjectionV2>,
}

/// TaskRun 是复杂目标的 TurnEvent 可重建投影，不是调度器或后台队列。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskRunProjectionV2 {
    pub task_run_id: String,
    pub workspace_id: String,
    pub session_id: String,
    pub source_turn_ids: Vec<String>,
    pub through_seq: u64,
    pub goal: String,
    pub status: TaskRunProjectionStatusV2,
    pub observed_steps: Vec<TaskStepProjectionV2>,
    pub waiting_on: Vec<String>,
    pub current_route_revision: Option<u64>,
    pub candidate_steps: Vec<TaskStepProjectionV2>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 任务级裁决请求状态（TERM-AG-017 · DecisionRequest）：proposed → resolved。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionRequestStatus {
    Proposed,
    Resolved,
}

/// 任务级裁决请求（TERM-AG-017 · A-AG-M-D-01 §5b）：与内容裁决分离；
/// confirm/cancel 驱动 TaskRun 的 UserConfirm/UserCancel 事件，Diff 接受/拒绝不驱动 TaskRun。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecisionRequestV1 {
    pub request_id: String,
    pub task_run_id: String,
    /// 裁决类型：permission（权限）/ plan_choice（方案）/ scope（范围）/ manual_confirm（人工确认）。
    pub kind: String,
    pub payload: serde_json::Value,
    pub status: DecisionRequestStatus,
    /// 裁决结果：confirm / cancel（resolved 时有值）。
    pub outcome: Option<String>,
    pub proposed_at: i64,
    pub resolved_at: Option<i64>,
}

/// 知识召回载荷基线（主责 KB；KB→AG 传递）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KnowledgeInjection {
    pub content: String,
    /// 入库来源标识，可溯源到源文档/外部文本。
    pub source_ref: String,
    pub organization: Option<String>,
}

/// 块级锚定位结果（`ed.locate_block` 回执；真实 TipTap 定位归 ED 前端，后端消费此结果）。
/// 被 REF（BR-REF-VERIFY-001）与 DE（BR-DE-DATA-001）共用：`Undetectable`（检测不可得）按失效保守处理。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum LocateResult {
    Located,
    AnchorLost,
    Undetectable,
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-SYS-DATA-002
    // diff 状态枚举集合 pending/accepted/rejected/expired 为单一来源、序列化稳定。
    #[test]
    fn diff_status_enum_set_is_single_source() {
        let cases = [
            (DiffStatus::Pending, "\"pending\""),
            (DiffStatus::Accepted, "\"accepted\""),
            (DiffStatus::Rejected, "\"rejected\""),
            (DiffStatus::Expired, "\"expired\""),
        ];
        for (variant, json) in cases {
            assert_eq!(serde_json::to_string(&variant).unwrap(), json);
            let back: DiffStatus = serde_json::from_str(json).unwrap();
            assert_eq!(back, variant);
        }
    }

    // covers: BR-SYS-DATA-002
    // 共享结构 serde 往返保持字段语义不丢失（单一契约来源可跨进程传递）。
    #[test]
    fn shared_structs_serde_roundtrip() {
        let doc = DocRef {
            workspace_id: "ws1".into(),
            rel_path: "a/b.md".into(),
            doc_type: "md".into(),
        };
        let diff = PendingDiff {
            diff_id: "d1".into(),
            proposal_batch_id: "pb1".into(),
            group_index: 1,
            group_count: 1,
            target: doc.clone(),
            origin_module: "DE".into(),
            status: DiffStatus::Pending,
            created_at: 1_700_000_000_000,
            payload_ref: "p1".into(),
        };
        let json = serde_json::to_string(&diff).unwrap();
        let back: PendingDiff = serde_json::from_str(&json).unwrap();
        assert_eq!(back, diff);
        assert_eq!(back.target, doc);
    }

    // covers: BR-SYS-DATA-002
    // DiffProjection 的跨模块字段由共享类型一次性序列化，避免 AG/DE/WS 各自漂移。
    #[test]
    fn diff_projection_serializes_complete_shared_contract() {
        let projection = DiffProjection {
            diff_id: "diff-1".into(),
            rel_path: "notes/a.md".into(),
            patch_kind: "replace_document".into(),
            block_id: None,
            block_index: None,
            before_text: String::new(),
            after_text: "after".into(),
            location_label: "整篇".into(),
            draft_mode: "current_editor".into(),
            snapshot_source: "active_editor_session".into(),
            base_session_version: Some(2),
            base_content_hash: Some("hash-2".into()),
            style_ops: None,
            block_ops: None,
            table_ops: None,
            image_ops: None,
            proposal_batch_id: "batch-1".into(),
            group_index: 1,
            group_count: 2,
            preview_checkpoint_required: true,
            cross_doc: Some(false),
        };
        let json = serde_json::to_value(projection).unwrap();
        assert_eq!(json["preview_checkpoint_required"], true);
        assert_eq!(json["proposal_batch_id"], "batch-1");
        assert_eq!(json["cross_doc"], false);
    }

    // covers: BR-SYS-DATA-002
    // ReferencePayload 字段集合按 A-SYS-I-P-01 v1.4 使用 camelCase 与 tag=kind 跨端稳定。
    #[test]
    fn reference_payload_serde_roundtrip() {
        let payload = ReferencePayload::Selection {
            rel_path: "notes/a.md".into(),
            block_id: "block_1".into(),
            start: Some(2),
            end: Some(8),
            block_ids: None,
            end_offset: None,
            text: "引用文本".into(),
            label: None,
        };
        let json = serde_json::to_string(&payload).unwrap();
        assert!(json.contains("\"kind\":\"selection\""));
        assert!(json.contains("\"relPath\":\"notes/a.md\""));
        assert!(json.contains("\"blockId\":\"block_1\""));
        let back: ReferencePayload = serde_json::from_str(&json).unwrap();
        assert_eq!(back, payload);
    }

    // covers: BR-SYS-DATA-002
    // file 变体（F5）：tag=kind=file，可选 path/size 缺省可解析（前端 file 拖入只给 name/size）。
    #[test]
    fn reference_payload_file_serde_roundtrip() {
        let payload = ReferencePayload::File {
            name: "report.pdf".into(),
            path: None,
            size: Some(2048),
            label: None,
            read_content: None,
        };
        let json = serde_json::to_string(&payload).unwrap();
        assert!(json.contains("\"kind\":\"file\""));
        let back: ReferencePayload = serde_json::from_str(&json).unwrap();
        assert_eq!(back, payload);
        // 缺省字段（size/path/readContent）兼容前端拖入。
        let minimal: ReferencePayload =
            serde_json::from_str(r#"{"kind":"file","name":"a.pdf"}"#).unwrap();
        assert!(matches!(minimal, ReferencePayload::File { size: None, .. }));
    }
}
