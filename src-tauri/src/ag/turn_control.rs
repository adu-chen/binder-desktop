//! AgentTurn 单活注册、取消控制和预览回执 command。

use crate::ipc::IpcError;
use crate::types::ReferencePayload;
use crate::{ag, workspace, AppState};
use ag::target_set::ExplicitEditTargetSet;
#[cfg(test)]
use rusqlite::Connection;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
};

pub(crate) struct ActiveAgentTurn {
    turn_id: String,
    workspace_id: String,
    cancelled: Arc<AtomicBool>,
    abort_handle: Option<futures_util::future::AbortHandle>,
    phase: ActiveAgentTurnPhase,
    task_run_id: Option<String>,
    decision_request_id: Option<String>,
    edit_target_set: ExplicitEditTargetSet,
    runtime_checkpoint: Option<AgentTurnRuntimeCheckpoint>,
    model_binding: Option<(String, String)>,
    effects_in_flight: Arc<AtomicUsize>,
    runtime_returned: bool,
    steer_inbox: ag::core::steer::SteerInbox,
}

#[derive(Debug, Clone)]
pub(super) struct AgentTurnRuntimeCheckpoint {
    pub(super) intent: ag::context::IntentResultV2,
    pub(super) initial_prompt: String,
    pub(super) continuation_messages: Vec<serde_json::Value>,
    /// M5-A1 · 跨 Decision/Clarification 段保留工作计划、已加载 Skill、压缩锚点与已完成编辑账本。
    pub(super) working_plan: Option<ag::plan_tools::WorkingPlanV1>,
    pub(super) loaded_skill_ids: Vec<String>,
    pub(super) loaded_skill_tokens: usize,
    pub(super) pinned_anchors: Vec<ag::compaction::PinnedAnchorRef>,
    pub(super) completed_edits: Vec<String>,
    /// M5-A4 · 保存上一段冻结前缀与工具表哈希，支持 `decision_resume` 字节级前缀保活（避免建档后 KV Cache 腰斩）。
    pub(super) frozen_base_messages: Option<Vec<serde_json::Value>>,
    pub(super) tool_manifest_hash: Option<String>,
    /// M5-A5 · 跨段继承实测 token 密度（tokens / 1000 chars）。
    pub(super) observed_tokens_per_kchars: Option<usize>,
    /// M5-A2 · 跨段保留 SM-AG-05 排版视觉自检状态。
    pub(super) visual_self_check: Option<ag::visual_self_check::VisualSelfCheckContext>,
    /// Wave 3 F4 · 跨 Decision/Clarification 段累计并保留首段模型真实用量，避免页脚 Token 统计丢失首段消耗。
    pub(super) usage_input_tokens: u64,
    pub(super) usage_output_tokens: u64,
    pub(super) usage_observed: bool,
}

#[cfg(test)]
impl AgentTurnRuntimeCheckpoint {
    pub(super) fn minimal(
        intent: ag::context::IntentResultV2,
        initial_prompt: String,
        continuation_messages: Vec<serde_json::Value>,
    ) -> Self {
        Self {
            intent,
            initial_prompt,
            continuation_messages,
            working_plan: None,
            loaded_skill_ids: Vec::new(),
            loaded_skill_tokens: 0,
            pinned_anchors: Vec::new(),
            completed_edits: Vec::new(),
            frozen_base_messages: None,
            tool_manifest_hash: None,
            observed_tokens_per_kchars: None,
            visual_self_check: None,
            usage_input_tokens: 0,
            usage_output_tokens: 0,
            usage_observed: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ActiveAgentTurnPhase {
    Running,
    AwaitingClarification,
    AwaitingDecision,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum AgentTurnResumeKind {
    New,
    Clarification,
    Decision,
}

pub(super) struct ActiveAgentTurnLease {
    active_turns: Arc<Mutex<HashMap<String, ActiveAgentTurn>>>,
    session_id: String,
    turn_id: String,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct CancelActiveTurnOutcome {
    parked_source: Option<ag::turn::TurnState>,
    task_run_id: Option<String>,
}

impl Drop for ActiveAgentTurnLease {
    fn drop(&mut self) {
        if let Ok(mut turns) = self.active_turns.lock() {
            if let Some(turn) = turns.get_mut(&self.session_id).filter(|turn| {
                turn.turn_id == self.turn_id && turn.phase == ActiveAgentTurnPhase::Running
            }) {
                turn.runtime_returned = true;
            }
            let should_remove = turns.get(&self.session_id).is_some_and(|turn| {
                turn.turn_id == self.turn_id
                    && turn.phase == ActiveAgentTurnPhase::Running
                    && turn.effects_in_flight.load(Ordering::Acquire) == 0
            });
            if should_remove {
                turns.remove(&self.session_id);
            }
        }
    }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-007-GUARD-AG-AG-TURN-034, BR-AG-STATE-001-GUARD-AG-AG-TURN-034
 * type:     GUARD
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-007, BR-AG-STATE-001
 * term_ref: TERM-AG-001, TERM-AG-015, TERM-AG-019
 * boundary: in=AgentTurnStartIdentity(sessionId,workspaceId,turnId,resumeKind) | out=ExclusiveActiveAgentTurnLeaseOptionalOriginalTaskRunAndExplicitEditTargetSet(rejectsWrongSessionWorkspaceTurnRepeatedOrTerminalResume) | consumer=BR-AG-STATE-001,BR-SYS-STATE-007
 */
pub(super) fn register_active_agent_turn(
    state: &AppState,
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
    resume_kind: AgentTurnResumeKind,
) -> Result<
    (
        ActiveAgentTurnLease,
        Arc<AtomicBool>,
        Option<String>,
        ExplicitEditTargetSet,
        Option<AgentTurnRuntimeCheckpoint>,
    ),
    IpcError,
> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    if resume_kind != AgentTurnResumeKind::New {
        let active = turns.get_mut(session_id).ok_or_else(|| {
            IpcError::new(
                "AG_TURN_NOT_AWAITING",
                "当前会话没有可恢复的等待回合",
                false,
                false,
            )
        })?;
        if active.turn_id != turn_id {
            return Err(IpcError::new(
                "AG_TURN_MISMATCH",
                "恢复请求不属于当前等待回合",
                false,
                false,
            ));
        }
        if active.workspace_id != workspace_id {
            return Err(IpcError::new(
                "AG_TURN_RESUME_WORKSPACE_MISMATCH",
                "等待回合不属于当前 workspace",
                false,
                false,
            ));
        }
        let expected_phase = match resume_kind {
            AgentTurnResumeKind::Clarification => ActiveAgentTurnPhase::AwaitingClarification,
            AgentTurnResumeKind::Decision => ActiveAgentTurnPhase::AwaitingDecision,
            AgentTurnResumeKind::New => unreachable!(),
        };
        if active.phase != expected_phase {
            return Err(IpcError::new(
                "AG_TURN_RESUME_NOT_AWAITING",
                "AgentTurn 当前不处于对应等待态，禁止错类、重复或终态重入",
                false,
                false,
            ));
        }
        if active.cancelled.load(Ordering::Acquire) {
            return Err(IpcError::new(
                "AG_TURN_CANCELLED",
                "等待回合已取消",
                false,
                false,
            ));
        }
        let task_run_id = active.task_run_id.clone();
        let edit_target_set = active.edit_target_set.clone();
        let runtime_checkpoint = active.runtime_checkpoint.take();
        active.decision_request_id = None;
        active.phase = ActiveAgentTurnPhase::Running;
        active.runtime_returned = false;
        active.abort_handle = None;
        let cancelled = Arc::clone(&active.cancelled);
        drop(turns);
        return Ok((
            ActiveAgentTurnLease {
                active_turns: Arc::clone(&state.active_agent_turns),
                session_id: session_id.to_string(),
                turn_id: turn_id.to_string(),
            },
            cancelled,
            task_run_id,
            edit_target_set,
            runtime_checkpoint,
        ));
    }

    if let Some(active) = turns.get(session_id) {
        if active.effects_in_flight.load(Ordering::Acquire) != 0 {
            return Err(IpcError::new(
                "AG_EFFECT_PENDING",
                "原回合能力仍在结算；请查询执行事实，禁止重放或接管写操作",
                true,
                false,
            ));
        }
        // 已发送取消信号但旧 command 尚未释放 lease 时，允许新 turn_id 接管；未取消活动态与等待态
        // 均须显式失败，不能把普通发送误当恢复。
        if !active.cancelled.load(Ordering::Acquire) {
            return Err(IpcError::new(
                "AG_TURN_ACTIVE",
                &format!("会话已有进行中的回合: {}", active.turn_id),
                true,
                false,
            ));
        }
        turns.remove(session_id);
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    turns.insert(
        session_id.to_string(),
        ActiveAgentTurn {
            turn_id: turn_id.to_string(),
            workspace_id: workspace_id.to_string(),
            cancelled: Arc::clone(&cancelled),
            abort_handle: None,
            phase: ActiveAgentTurnPhase::Running,
            task_run_id: None,
            decision_request_id: None,
            edit_target_set: ExplicitEditTargetSet::default(),
            runtime_checkpoint: None,
            model_binding: None,
            effects_in_flight: Arc::new(AtomicUsize::new(0)),
            runtime_returned: false,
            steer_inbox: ag::core::steer::SteerInbox::default(),
        },
    );
    drop(turns);
    Ok((
        ActiveAgentTurnLease {
            active_turns: Arc::clone(&state.active_agent_turns),
            session_id: session_id.to_string(),
            turn_id: turn_id.to_string(),
        },
        cancelled,
        None,
        ExplicitEditTargetSet::default(),
        None,
    ))
}

/// The model is chosen once for a new turn. A resumed turn always uses its recorded choice,
/// irrespective of omitted or changed UI preferences.
pub(super) fn model_binding_for_resume(
    state: &AppState,
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
    requested_provider: Option<&str>,
    requested_model: Option<&str>,
) -> Result<(String, String), IpcError> {
    let turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get(session_id)
        .filter(|active| active.workspace_id == workspace_id && active.turn_id == turn_id)
        .ok_or_else(|| IpcError::new("AG_TURN_MISMATCH", "恢复请求不属于原回合", false, false))?;
    let bound = active.model_binding.clone().ok_or_else(|| {
        IpcError::new(
            "AG_MODEL_BINDING_MISSING",
            "原回合缺少固定模型，禁止默认回退",
            false,
            false,
        )
    })?;
    match (requested_provider, requested_model) {
        (None, None) => Ok(bound),
        (Some(provider), Some(model)) if provider == bound.0 && model == bound.1 => Ok(bound),
        _ => Err(IpcError::new(
            "AG_MODEL_BINDING_MISMATCH",
            "续行模型与原回合不一致，禁止切换；请核对原回合状态",
            false,
            false,
        )),
    }
}

pub(super) fn bind_new_agent_turn_model(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    provider: &str,
    model: &str,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get_mut(session_id)
        .filter(|active| active.turn_id == turn_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.model_binding.is_some() {
        return Err(IpcError::new(
            "AG_MODEL_BINDING_CONFLICT",
            "原回合模型不可重新绑定",
            false,
            false,
        ));
    }
    active.model_binding = Some((provider.to_string(), model.to_string()));
    Ok(())
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-007-EFFECT-AG-AG-TURN-034, BR-AG-STATE-001-EFFECT-AG-AG-TURN-034
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-007, BR-AG-STATE-001
 * term_ref: TERM-AG-001, TERM-AG-015
 * boundary: in=RunningAgentTurnWithBlockingIntentAndOptionalTaskRunIdentity | out=AwaitingClarificationAgentTurnIdentity(retainedAfterCommandReturnAndClaimableExactlyOnce) | does_not=callProviderOrToolOrWriteEditorOrCancelTurn | consumer=BR-AG-STATE-001,BR-SYS-STATE-007
 */
pub(super) fn park_agent_turn_for_clarification(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    task_run_id: Option<&str>,
    checkpoint: AgentTurnRuntimeCheckpoint,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get_mut(session_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.turn_id != turn_id {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "澄清等待身份与当前活动回合不匹配",
            false,
            false,
        ));
    }
    if active.phase != ActiveAgentTurnPhase::Running || active.cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "Agent 回合已取消或不能进入澄清等待",
            false,
            false,
        ));
    }
    active.phase = ActiveAgentTurnPhase::AwaitingClarification;
    active.abort_handle = None;
    active.task_run_id = task_run_id.map(str::to_string);
    active.decision_request_id = None;
    active.runtime_checkpoint = Some(checkpoint);
    Ok(())
}

pub(super) fn park_agent_turn_for_decision(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    task_run_id: &str,
    decision_request_id: &str,
    checkpoint: AgentTurnRuntimeCheckpoint,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get_mut(session_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.turn_id != turn_id || active.phase != ActiveAgentTurnPhase::Running {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "裁决等待身份与当前活动回合不匹配",
            false,
            false,
        ));
    }
    if active.cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "已取消回合不能进入裁决等待",
            false,
            false,
        ));
    }
    active.phase = ActiveAgentTurnPhase::AwaitingDecision;
    active.abort_handle = None;
    active.task_run_id = Some(task_run_id.to_string());
    active.decision_request_id = Some(decision_request_id.to_string());
    active.runtime_checkpoint = Some(checkpoint);
    Ok(())
}

/// DecisionRequest 的具体身份必须在认领等待态之前校验。失败不改变 phase/checkpoint，避免错误重放
/// 消耗合法的同回合恢复权。
pub(crate) fn validate_agent_turn_decision_resume(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    decision_request_id: &str,
) -> Result<(), IpcError> {
    let turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns.get(session_id).ok_or_else(|| {
        IpcError::new(
            "AG_TURN_NOT_AWAITING",
            "当前会话没有可恢复的裁决等待回合",
            false,
            false,
        )
    })?;
    if active.turn_id != turn_id
        || active.phase != ActiveAgentTurnPhase::AwaitingDecision
        || active.decision_request_id.as_deref() != Some(decision_request_id)
    {
        return Err(IpcError::new(
            "AG_TURN_DECISION_MISMATCH",
            "裁决恢复请求与当前 AgentTurn 正在等待的 DecisionRequest 不匹配",
            false,
            false,
        ));
    }
    if active.cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "裁决等待回合已取消",
            false,
            false,
        ));
    }
    Ok(())
}

/// 在任务级产物首次出现时，把按需创建的 TaskRun 绑定到仍活动的原 AgentTurn。
/// 重复绑定同一身份幂等；不同身份失败关闭，避免动态工具把任务挂到其他回合。
pub(super) fn bind_agent_turn_task_run(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    task_run_id: &str,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get_mut(session_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.turn_id != turn_id {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "TaskRun 绑定身份与当前活动回合不匹配",
            false,
            false,
        ));
    }
    if active.cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "已取消的 AgentTurn 不能绑定 TaskRun",
            false,
            false,
        ));
    }
    if active
        .task_run_id
        .as_deref()
        .is_some_and(|current| current != task_run_id)
    {
        return Err(IpcError::new(
            "AG_TASK_IDENTITY_MISMATCH",
            "AgentTurn 已绑定其他 TaskRun",
            false,
            false,
        ));
    }
    active.task_run_id = Some(task_run_id.to_string());
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-EFFECT-AG-AG-TURN-036, BR-SYS-STATE-007-EFFECT-AG-AG-TURN-036
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-003, BR-SYS-STATE-007
 * term_ref: TERM-AG-001, TERM-AG-019
 * boundary: in=ActiveAgentTurnAndMonotonicExplicitEditTargetSet | out=SameAgentTurnWithExpandedTargets(rejectsRemovalOrIdentityDrift) | effect=memory | does_not=removeTargetsOrRewriteTurnIdentityOrExecuteEdit | consumer=BR-AG-DATA-003,BR-SYS-STATE-007
 */
pub(super) fn bind_agent_turn_edit_target_set(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    targets: &ExplicitEditTargetSet,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get_mut(session_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.turn_id != turn_id {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "ExplicitEditTargetSet 与当前活动 AgentTurn 不匹配",
            false,
            false,
        ));
    }
    if active.cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "已取消的 AgentTurn 不能更新 ExplicitEditTargetSet",
            false,
            false,
        ));
    }
    if !targets.is_superset_of(&active.edit_target_set) {
        return Err(IpcError::new(
            "AG_EDIT_TARGET_SET_SHRINK",
            "同一 AgentTurn 的 ExplicitEditTargetSet 只能单调追加",
            false,
            false,
        ));
    }
    active.edit_target_set = targets.clone();
    Ok(())
}

pub(super) fn install_agent_turn_abort_handle(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    handle: futures_util::future::AbortHandle,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get_mut(session_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.turn_id != turn_id {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "取消控制器与当前活动回合不匹配",
            false,
            false,
        ));
    }
    if active.cancelled.load(Ordering::Acquire) {
        handle.abort();
    }
    active.abort_handle = Some(handle);
    Ok(())
}

/// Read-only asynchronous boundaries share the active turn's cancellation handle.
/// Dropping this future stops waiting; it never grants permission or retries effects.
pub(super) async fn await_turn_operation<T>(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
    operation: impl std::future::Future<Output = Result<T, IpcError>>,
) -> Result<T, IpcError> {
    let (handle, registration) = futures_util::future::AbortHandle::new_pair();
    install_agent_turn_abort_handle(state, session_id, turn_id, handle)?;
    futures_util::future::Abortable::new(operation, registration)
        .await
        .map_err(|_| IpcError::new("AG_TURN_CANCELLED", "当前回合已取消。", false, false))?
}

fn cancel_notify() -> &'static tokio::sync::Notify {
    static NOTIFY: std::sync::OnceLock<tokio::sync::Notify> = std::sync::OnceLock::new();
    NOTIFY.get_or_init(tokio::sync::Notify::new)
}

pub(super) fn notify_turn_cancelled() {
    cancel_notify().notify_waiters();
}

/// 异步限时等待结果（替代 `spawn_blocking` + 20ms `recv_timeout` 轮询线程）。
pub(super) enum BoundedWaitOutcome<T> {
    Ready(T),
    Cancelled,
    TimedOut,
    Disconnected,
}

/// 纯异步等待取消标记置位：生产取消经 `Notify` 零延迟唤醒，同时以 Tokio 时间轮兜底直接写 `AtomicBool` 的测试场景（零阻塞线程）。
pub(super) async fn await_cancelled(cancelled: &Arc<AtomicBool>) {
    if cancelled.load(Ordering::Acquire) {
        return;
    }
    let mut interval = tokio::time::interval(std::time::Duration::from_millis(20));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    interval.tick().await;
    loop {
        let notified = cancel_notify().notified();
        futures_util::pin_mut!(notified);
        notified.as_mut().enable();
        if cancelled.load(Ordering::Acquire) {
            return;
        }
        let tick = interval.tick();
        futures_util::pin_mut!(tick);
        let _ = futures_util::future::select(notified, tick).await;
        if cancelled.load(Ordering::Acquire) {
            return;
        }
    }
}

/// 在单次异步上下文中并行等待 `oneshot` 通道、截止时间与取消信号，不占用 OS 阻塞线程。
pub(super) async fn await_oneshot_with_deadline<T>(
    receiver: tokio::sync::oneshot::Receiver<T>,
    cancelled: &Arc<AtomicBool>,
    deadline: std::time::Instant,
) -> BoundedWaitOutcome<T> {
    if cancelled.load(Ordering::Acquire) {
        return BoundedWaitOutcome::Cancelled;
    }
    let remaining = deadline.saturating_duration_since(std::time::Instant::now());
    if remaining.is_zero() {
        return BoundedWaitOutcome::TimedOut;
    }
    let cancel_fut = await_cancelled(cancelled);
    let sleep_fut = tokio::time::sleep(remaining);
    futures_util::pin_mut!(cancel_fut, sleep_fut, receiver);
    let timed_or_ready = futures_util::future::select(sleep_fut, receiver);
    match futures_util::future::select(cancel_fut, timed_or_ready).await {
        futures_util::future::Either::Left(_) => BoundedWaitOutcome::Cancelled,
        futures_util::future::Either::Right((inner, _)) => match inner {
            futures_util::future::Either::Left(_) => BoundedWaitOutcome::TimedOut,
            futures_util::future::Either::Right((Ok(value), _)) => {
                BoundedWaitOutcome::Ready(value)
            }
            futures_util::future::Either::Right((Err(_), _)) => BoundedWaitOutcome::Disconnected,
        },
    }
}

/// 可取消异步延迟等待（生产重试退避用，替代 `std::thread::spawn` + 25ms sleep 轮询线程）。
#[cfg(test)]
pub(super) async fn await_cancellable_delay(delay_ms: u64, cancelled: &Arc<AtomicBool>) -> bool {
    if cancelled.load(Ordering::Acquire) {
        return false;
    }
    if delay_ms == 0 {
        return true;
    }
    let cancel_fut = await_cancelled(cancelled);
    let sleep_fut = tokio::time::sleep(std::time::Duration::from_millis(delay_ms));
    futures_util::pin_mut!(cancel_fut, sleep_fut);
    match futures_util::future::select(cancel_fut, sleep_fut).await {
        futures_util::future::Either::Left(_) => false,
        futures_util::future::Either::Right(_) => !cancelled.load(Ordering::Acquire),
    }
}

pub(super) struct AgentTurnEffectLease {
    turns: Arc<Mutex<HashMap<String, ActiveAgentTurn>>>,
    session_id: String,
    turn_id: String,
    count: Arc<AtomicUsize>,
}

impl Drop for AgentTurnEffectLease {
    fn drop(&mut self) {
        self.count.fetch_sub(1, Ordering::AcqRel);
        if let Ok(mut turns) = self.turns.lock() {
            let remove = turns.get(&self.session_id).is_some_and(|turn| {
                turn.turn_id == self.turn_id
                    && (turn.cancelled.load(Ordering::Acquire) || turn.runtime_returned)
                    && turn.effects_in_flight.load(Ordering::Acquire) == 0
            });
            if remove {
                turns.remove(&self.session_id);
            }
        }
    }
}

pub(super) fn turn_has_effect_in_flight(state: &AppState, session_id: &str, turn_id: &str) -> bool {
    state
        .active_agent_turns
        .lock()
        .map(|turns| {
            turns.get(session_id).is_some_and(|a| {
                a.turn_id == turn_id && a.effects_in_flight.load(Ordering::Acquire) > 0
            })
        })
        .unwrap_or(true)
}

pub(super) fn lock_agent_turn_effect(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
) -> Result<AgentTurnEffectLease, IpcError> {
    let turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns
        .get(session_id)
        .ok_or_else(|| IpcError::new("AG_TURN_NOT_ACTIVE", "Agent 回合已不再活动", false, false))?;
    if active.turn_id != turn_id || active.cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "Agent 回合已取消，禁止产生新的提案或任务级控制事实",
            false,
            false,
        ));
    }
    active.effects_in_flight.fetch_add(1, Ordering::AcqRel);
    Ok(AgentTurnEffectLease {
        turns: Arc::clone(&state.active_agent_turns),
        session_id: session_id.to_string(),
        turn_id: turn_id.to_string(),
        count: Arc::clone(&active.effects_in_flight),
    })
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-019, BR-AG-PERSIST-001-API-AG-AG-TURN-019, BR-SYS-STATE-007-API-AG-AG-TURN-019
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001, BR-AG-PERSIST-001, BR-SYS-STATE-007
 * term_ref: TERM-AG-001, TERM-AG-022
 * boundary: in=AgentTurnCancellationIdentity(sessionId,turnId) | out=CancelledAgentTurnWithPersistedTerminalEvent(abortedGatewayStreamOrClosedClarificationWaitAndNoFurtherToolStart) | consumer=BR-AG-STATE-001,BR-AG-PERSIST-001,BR-SYS-STATE-007
 */
#[tauri::command]
pub(crate) fn ag_cancel_turn(
    session_id: String,
    turn_id: String,
    state: tauri::State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<(), IpcError> {
    crate::ipc::ui_bridge::cancel_turn_bridge_calls(&app, &turn_id);
    let outcome = cancel_active_agent_turn(&state, &session_id, &turn_id)?;
    if let Some(source) = outcome.parked_source {
        let emitter = super::turn_events::TurnEventEmitter::without_channel(&state, &turn_id);
        let latch = ag::turn::TerminalLatch::default();
        super::cancel_settlement::settle_cancelled_turn(
            &state,
            &app,
            &emitter,
            &latch,
            &turn_id,
            outcome.task_run_id.as_deref(),
            source,
        )?
        .ok_or_else(super::turn_events::sm_error)?;
        finish_cancelled_parked_turn(&state, &session_id, &turn_id)?;
    }
    Ok(())
}

/// Phase 4 · 运行中轻量纠偏入队：不强杀当前回合，将在当前工具批次结算后尾追加至模型上下文（保 KV-Cache）。
pub(super) fn drain_active_turn_steer(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
) -> Vec<String> {
    let Ok(turns) = state.active_agent_turns.lock() else {
        return Vec::new();
    };
    turns
        .get(session_id)
        .filter(|active| active.turn_id == turn_id)
        .map(|active| active.steer_inbox.drain_all())
        .unwrap_or_default()
}

/// 将本轮补充的引用载荷随纠偏文本一并尾追加；引用作为 data-only JSON 块，不改变回合前缀。
fn steer_note_with_references(text: &str, references: &[ReferencePayload]) -> String {
    if references.is_empty() {
        return text.to_string();
    }
    match serde_json::to_string(references) {
        Ok(json) => format!("{text}\n\n[USER STEER REFERENCES]\n{json}"),
        Err(_) => text.to_string(),
    }
}

#[tauri::command]
pub(crate) fn ag_steer_turn(
    session_id: String,
    text: String,
    references: Option<Vec<ReferencePayload>>,
    state: tauri::State<'_, AppState>,
) -> Result<bool, IpcError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(false);
    }
    let note = steer_note_with_references(trimmed, references.as_deref().unwrap_or(&[]));
    let turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_STATE_LOCKED", "回合状态锁不可用", true, false))?;
    if let Some(active) = turns.get(&session_id) {
        if active.phase == ActiveAgentTurnPhase::Running
            && !active.cancelled.load(Ordering::Acquire)
        {
            active.steer_inbox.push(note);
            return Ok(true);
        }
    }
    Ok(false)
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-API-AG-AG-TURN-003, BR-AG-DATA-001-API-AG-AG-TURN-003
 * type:     API
 * chain:    AG-TURN, DE-DIFF, ED-EDIT
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-001
 * term_ref: TERM-AG-015, TERM-ED-008
 * boundary: in=EditorAppliedLogicalStatePreviewIdentity | out=PreviewContinuationCheckpointAcknowledged(noModelCallNoDiffDecisionNoDiskWrite) | consumer=BR-AG-DATA-001,BR-SYS-STATE-008
 */
/// 编辑器只在受控预览已真实写入 LogicalState 后回报基线。该命令不接受 DiffCard、不写盘，也不
/// 自行调用模型；下一 AgentTurn 必须由前端显式发起。
#[tauri::command]
pub(crate) fn ag_ack_preview(
    task_run_id: String,
    session_id: String,
    turn_id: String,
    diff_id: String,
    rel_path: String,
    session_version: u64,
    content_hash: String,
    state: tauri::State<'_, AppState>,
) -> Result<serde_json::Value, IpcError> {
    if task_run_id.is_empty()
        || session_id.is_empty()
        || turn_id.is_empty()
        || diff_id.is_empty()
        || rel_path.is_empty()
        || content_hash.is_empty()
    {
        return Err(IpcError::new(
            "AG_PREVIEW_ACK_INVALID",
            "预览回执缺少任务、回合、Diff、路径或内容基线标识",
            false,
            false,
        ));
    }
    let conn = state
        .db
        .lock()
        .map_err(|_| IpcError::new("WS_DB_BUSY", "数据库连接繁忙", true, false))?;
    let workspace = workspace::lifecycle::active_workspace(&conn)
        .map_err(|error| IpcError::new("WS_ACTIVE_FAILED", &error.to_string(), true, false))?
        .ok_or_else(|| IpcError::new("WS_NO_ACTIVE", "无活动 workspace", false, false))?;
    let checkpoint = ag::task::PreviewCheckpoint {
        diff_id,
        task_run_id: task_run_id.clone(),
        workspace_id: workspace.workspace_id,
        session_id,
        turn_id,
        rel_path,
        session_version,
        content_hash,
    };
    commit_preview_ack(&conn, &checkpoint)?;
    let awaiting_save: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM create_document_bundles b JOIN workspace_operation_plans p ON p.plan_id=b.plan_id WHERE b.initial_diff_id=?1 AND p.status='awaiting_content')", [&checkpoint.diff_id], |row|row.get(0))
        .map_err(|error| IpcError::new("AG_PREVIEW_ACK_DB_ERROR", &error.to_string(), true, false))?;
    Ok(
        serde_json::json!({ "task_run_id": task_run_id, "ready": true, "awaiting_save":awaiting_save }),
    )
}

// 同一数据库事务提交检查点和新建文档拒绝保护；后者失败不得留下不可重提的半份 ack。
pub(super) fn commit_preview_ack(
    conn: &rusqlite::Connection,
    checkpoint: &ag::task::PreviewCheckpoint,
) -> Result<(), IpcError> {
    let tx = conn.unchecked_transaction().map_err(|error| {
        IpcError::new("AG_PREVIEW_ACK_DB_ERROR", &error.to_string(), true, false)
    })?;
    ag::task::acknowledge_preview_checkpoint(&tx, checkpoint).map_err(|error| {
        IpcError::new(
            "AG_PREVIEW_ACK_REJECTED",
            &format!("预览回执未通过身份或状态校验：{error}"),
            false,
            false,
        )
    })?;
    workspace::operation::acknowledge_create_document_preview(
        &tx,
        &checkpoint.diff_id,
        checkpoint.session_version,
        &checkpoint.content_hash,
    )?;
    tx.commit()
        .map_err(|error| IpcError::new("AG_PREVIEW_ACK_DB_ERROR", &error.to_string(), true, false))
}

pub(super) fn cancel_active_agent_turn(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
) -> Result<CancelActiveTurnOutcome, IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let active = turns.get_mut(session_id).ok_or_else(|| {
        IpcError::new(
            "AG_TURN_NOT_ACTIVE",
            "Agent 回合已结束或不存在",
            false,
            false,
        )
    })?;
    if active.turn_id != turn_id {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "取消请求不属于当前活动回合",
            false,
            false,
        ));
    }
    let already_cancelled = active.cancelled.swap(true, Ordering::AcqRel);
    notify_turn_cancelled();
    // 并发取消挂起回合时仅首个取消者接管 parked 终态结算，防止发出重复 cancelled 终态事件。
    let parked_source = if already_cancelled {
        None
    } else {
        match active.phase {
            ActiveAgentTurnPhase::AwaitingClarification => {
                Some(ag::turn::TurnState::AwaitingClarification)
            }
            ActiveAgentTurnPhase::AwaitingDecision => Some(ag::turn::TurnState::AwaitingDecision),
            ActiveAgentTurnPhase::Running => None,
        }
    };
    let task_run_id = parked_source
        .is_some()
        .then(|| active.task_run_id.clone())
        .flatten();
    if let Some(handle) = active.abort_handle.take() {
        handle.abort();
    }
    Ok(CancelActiveTurnOutcome {
        parked_source,
        task_run_id,
    })
}

pub(super) fn release_failed_parked_turn(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent回合注册表繁忙", true, false))?;
    if let Some(turn) = turns
        .get_mut(session_id)
        .filter(|turn| turn.turn_id == turn_id)
    {
        turn.cancelled.store(true, Ordering::Release);
        notify_turn_cancelled();
        turn.runtime_returned = true;
        // Keep an in-flight lease registered until its real effect settles.
        turn.phase = ActiveAgentTurnPhase::Running;
        if let Some(abort) = turn.abort_handle.take() {
            abort.abort();
        }
    }
    if turns.get(session_id).is_some_and(|turn| {
        turn.turn_id == turn_id && turn.effects_in_flight.load(Ordering::Acquire) == 0
    }) {
        if let Some(turn) = turns.remove(session_id) {
            turn.cancelled.store(true, Ordering::Release);
            notify_turn_cancelled();
            if let Some(abort) = turn.abort_handle {
                abort.abort();
            }
        }
    }
    Ok(())
}

fn finish_cancelled_parked_turn(
    state: &AppState,
    session_id: &str,
    turn_id: &str,
) -> Result<(), IpcError> {
    let mut turns = state
        .active_agent_turns
        .lock()
        .map_err(|_| IpcError::new("AG_TURN_REGISTRY_BUSY", "Agent 回合注册表繁忙", true, false))?;
    let matches_cancelled_parked = turns.get(session_id).is_some_and(|active| {
        active.turn_id == turn_id
            && active.phase != ActiveAgentTurnPhase::Running
            && active.cancelled.load(Ordering::Acquire)
    });
    if !matches_cancelled_parked {
        return Err(IpcError::new(
            "AG_TURN_MISMATCH",
            "已持久化取消终态，但等待身份已改变",
            false,
            false,
        ));
    }
    let has_in_flight_effect = turns
        .get(session_id)
        .is_some_and(|active| active.effects_in_flight.load(Ordering::Acquire) > 0);
    if has_in_flight_effect {
        if let Some(active) = turns.get_mut(session_id) {
            // Retain slot until AgentTurnEffectLease settles so single-active invariant holds.
            active.phase = ActiveAgentTurnPhase::Running;
            active.runtime_returned = true;
        }
    } else {
        turns.remove(session_id);
    }
    Ok(())
}

#[cfg(test)]
mod ag_execution_kernel_tests {
    use super::*;
    use crate::build_registry;

    // covers: BR-SYS-STATE-008, BR-AG-DATA-001
    #[test]
    fn preview_ack_rolls_back_checkpoint_when_bundle_storage_fails() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute("INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1','/w',1,0)", []).unwrap();
        let task_run_id = ag::task::begin_turn(&conn, "ws1", "s1", None).unwrap();
        conn.execute("INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at) VALUES ('d1','ws1','a.txt','AG','pending','p1',1)", []).unwrap();
        ag::task::create_preview_checkpoint(&conn, &task_run_id, "ws1", "s1", "t1", "d1", "a.txt")
            .unwrap();
        let checkpoint = ag::task::PreviewCheckpoint {
            diff_id: "d1".into(),
            task_run_id: task_run_id.clone(),
            workspace_id: "ws1".into(),
            session_id: "s1".into(),
            turn_id: "t1".into(),
            rel_path: "a.txt".into(),
            session_version: 1,
            content_hash: "hash".into(),
        };
        // 隔离内存库注入存储故障；执行真实生产事务/检查点/组合查询，不替换被测逻辑。
        conn.execute(
            "ALTER TABLE create_document_bundles RENAME TO unavailable_bundles",
            [],
        )
        .unwrap();
        assert!(commit_preview_ack(&conn, &checkpoint).is_err());
        let status: String = conn
            .query_row(
                "SELECT status FROM task_preview_checkpoints WHERE diff_id='d1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(status, "awaiting_ack");
        assert!(
            ag::task::acknowledged_preview_checkpoint(&conn, &task_run_id, "ws1", "s1", "d1")
                .unwrap()
                .is_none()
        );
        conn.execute(
            "ALTER TABLE unavailable_bundles RENAME TO create_document_bundles",
            [],
        )
        .unwrap();
        commit_preview_ack(&conn, &checkpoint).unwrap();
        assert!(
            ag::task::acknowledged_preview_checkpoint(&conn, &task_run_id, "ws1", "s1", "d1")
                .unwrap()
                .is_some()
        );
        assert!(commit_preview_ack(&conn, &checkpoint).is_err());
    }

    fn state() -> AppState {
        AppState {
            db: std::sync::Arc::new(Mutex::new(Connection::open_in_memory().unwrap())),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn error_code<T>(result: Result<T, IpcError>) -> String {
        match result {
            Err(error) => error.code,
            Ok(_) => panic!("预期身份校验失败"),
        }
    }

    fn checkpoint() -> AgentTurnRuntimeCheckpoint {
        AgentTurnRuntimeCheckpoint::minimal(
            ag::context::IntentResultV2::unresolved(),
            "initial request".to_string(),
            Vec::new(),
        )
    }

    // covers: BR-AG-DATA-007
    #[test]
    fn resumed_turn_keeps_initial_model_even_when_client_selection_changes() {
        let state = state();
        let (_lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        bind_new_agent_turn_model(&state, "s1", "t1", "deepseek", "deepseek-v4-flash").unwrap();
        assert_eq!(
            model_binding_for_resume(&state, "ws1", "s1", "t1", None, None).unwrap(),
            ("deepseek".to_string(), "deepseek-v4-flash".to_string())
        );
        assert_eq!(
            error_code(bind_new_agent_turn_model(
                &state,
                "s1",
                "t1",
                "deepseek",
                "deepseek-chat"
            )),
            "AG_MODEL_BINDING_CONFLICT"
        );
        assert_eq!(
            error_code(model_binding_for_resume(
                &state, "ws2", "s1", "t1", None, None
            )),
            "AG_TURN_MISMATCH"
        );
        assert_eq!(
            error_code(model_binding_for_resume(
                &state,
                "ws1",
                "s1",
                "t1",
                Some("deepseek"),
                Some("deepseek-chat")
            )),
            "AG_MODEL_BINDING_MISMATCH"
        );
    }

    // covers: BR-AG-STATE-001
    #[test]
    fn session_has_one_active_turn_and_cancel_reaches_backend_control() {
        let state = state();
        let (lease, cancelled, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        let second_error =
            match register_active_agent_turn(&state, "ws1", "s1", "t2", AgentTurnResumeKind::New) {
                Ok(_) => panic!("同 session 不得双活"),
                Err(error) => error,
            };
        assert_eq!(second_error.code, "AG_TURN_ACTIVE");
        let (abort_handle, _abort_registration) = futures_util::future::AbortHandle::new_pair();
        install_agent_turn_abort_handle(&state, "s1", "t1", abort_handle).unwrap();
        assert_eq!(
            cancel_active_agent_turn(&state, "s1", "t1").unwrap(),
            CancelActiveTurnOutcome {
                parked_source: None,
                task_run_id: None,
            }
        );
        assert!(cancelled.load(Ordering::Acquire));

        drop(lease);
        let (_next, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t2", AgentTurnResumeKind::New)
                .unwrap();
    }

    // covers: BR-AG-STATE-001
    #[test]
    fn different_sessions_may_hold_active_turns_concurrently() {
        let state = state();
        let (lease_a, cancelled_a, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s-a", "t-a", AgentTurnResumeKind::New)
                .unwrap();
        let (lease_b, cancelled_b, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s-b", "t-b", AgentTurnResumeKind::New)
                .unwrap();
        {
            let turns = state.active_agent_turns.lock().unwrap();
            assert_eq!(turns.len(), 2, "different sessions must coexist");
            assert_eq!(
                turns.get("s-a").map(|turn| turn.turn_id.as_str()),
                Some("t-a")
            );
            assert_eq!(
                turns.get("s-b").map(|turn| turn.turn_id.as_str()),
                Some("t-b")
            );
        }
        // 取消只作用于目标会话，另一会话的活动回合与取消位保持原样。
        cancel_active_agent_turn(&state, "s-a", "t-a").unwrap();
        assert!(cancelled_a.load(Ordering::Acquire));
        assert!(!cancelled_b.load(Ordering::Acquire));
        drop(lease_a);
        {
            let turns = state.active_agent_turns.lock().unwrap();
            assert_eq!(turns.len(), 1, "only the cancelled session lease is released");
            assert_eq!(
                turns.get("s-b").map(|turn| turn.turn_id.as_str()),
                Some("t-b")
            );
        }
        drop(lease_b);
    }

    // covers: BR-AG-STATE-001, BR-SYS-STATE-007
    #[test]
    fn pending_turn_operation_cancels_before_or_during_wait_without_replay() {
        use std::future::Future;
        use std::task::{Context, Poll};
        for cancel_before_poll in [false, true] {
            let state = state();
            let (lease, _, _, _, _) =
                register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                    .unwrap();
            let waker = futures_util::task::noop_waker();
            let mut context = Context::from_waker(&waker);
            let mut operation = Box::pin(await_turn_operation(
                &state,
                "s1",
                "t1",
                futures_util::future::pending::<Result<(), IpcError>>(),
            ));
            if !cancel_before_poll {
                assert!(operation.as_mut().poll(&mut context).is_pending());
            }
            cancel_active_agent_turn(&state, "s1", "t1").unwrap();
            match operation.as_mut().poll(&mut context) {
                Poll::Ready(Err(error)) => assert_eq!(error.code, "AG_TURN_CANCELLED"),
                _ => panic!("cancelled operation must stop waiting immediately"),
            }
            drop(operation);
            drop(lease);
            let (_next, _, _, _, _) =
                register_active_agent_turn(&state, "ws1", "s1", "t2", AgentTurnResumeKind::New)
                    .unwrap();
        }
    }

    // covers: BR-AG-STATE-001
    #[test]
    fn cancel_rejects_wrong_or_missing_turn() {
        let state = state();
        let (_lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        assert_eq!(
            cancel_active_agent_turn(&state, "s1", "wrong")
                .unwrap_err()
                .code,
            "AG_TURN_MISMATCH"
        );
        assert_eq!(
            cancel_active_agent_turn(&state, "missing", "t1")
                .unwrap_err()
                .code,
            "AG_TURN_NOT_ACTIVE"
        );
    }

    // covers: BR-AG-STATE-001
    // covers: BR-SYS-STATE-007
    #[test]
    fn clarification_resume_claims_same_turn_once_and_rejects_identity_drift() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        park_agent_turn_for_clarification(&state, "s1", "t1", Some("task-1"), checkpoint())
            .unwrap();
        drop(lease);

        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s2",
                "t1",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_NOT_AWAITING"
        );
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "wrong",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_MISMATCH"
        );
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws2",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_RESUME_WORKSPACE_MISMATCH"
        );

        let (resumed_lease, _, task_run_id, _, resumed_checkpoint) = register_active_agent_turn(
            &state,
            "ws1",
            "s1",
            "t1",
            AgentTurnResumeKind::Clarification,
        )
        .unwrap();
        assert_eq!(task_run_id.as_deref(), Some("task-1"));
        assert!(resumed_checkpoint.is_some());
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_RESUME_NOT_AWAITING"
        );
        drop(resumed_lease);
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_NOT_AWAITING"
        );
    }

    // covers: BR-AG-STATE-001
    // covers: BR-SYS-STATE-007
    // covers: BR-SYS-STATE-008
    #[test]
    fn simple_clarification_resumes_same_turn_without_task_run() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        park_agent_turn_for_clarification(&state, "s1", "t1", None, checkpoint()).unwrap();
        drop(lease);

        let (resumed_lease, _, task_run_id, _, resumed_checkpoint) = register_active_agent_turn(
            &state,
            "ws1",
            "s1",
            "t1",
            AgentTurnResumeKind::Clarification,
        )
        .unwrap();
        assert_eq!(task_run_id, None);
        assert!(resumed_checkpoint.is_some());
        drop(resumed_lease);
    }

    // covers: BR-AG-DATA-003
    // covers: BR-SYS-STATE-007
    #[test]
    fn clarification_keeps_a_monotonic_edit_target_set_without_creating_task_run() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        let mut initial = ExplicitEditTargetSet::default();
        initial.insert_authorized(
            "a.md".to_string(),
            "current_document",
            Some("t1".to_string()),
        );
        bind_agent_turn_edit_target_set(&state, "s1", "t1", &initial).unwrap();
        park_agent_turn_for_clarification(&state, "s1", "t1", None, checkpoint()).unwrap();
        drop(lease);

        let (resumed_lease, _, task_run_id, resumed_targets, resumed_checkpoint) =
            register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification,
            )
            .unwrap();
        assert_eq!(task_run_id, None);
        assert_eq!(resumed_targets.paths(), vec!["a.md"]);
        assert!(resumed_checkpoint.is_some());

        let empty = ExplicitEditTargetSet::default();
        let error = bind_agent_turn_edit_target_set(&state, "s1", "t1", &empty).unwrap_err();
        assert_eq!(error.code, "AG_EDIT_TARGET_SET_SHRINK");
        drop(resumed_lease);
    }

    // covers: BR-AG-STATE-001
    // covers: BR-SYS-STATE-007
    #[test]
    fn cancelling_parked_clarification_removes_resume_identity_and_returns_task_run() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        park_agent_turn_for_clarification(&state, "s1", "t1", Some("task-1"), checkpoint())
            .unwrap();
        drop(lease);

        assert_eq!(
            cancel_active_agent_turn(&state, "s1", "t1").unwrap(),
            CancelActiveTurnOutcome {
                parked_source: Some(ag::turn::TurnState::AwaitingClarification),
                task_run_id: Some("task-1".to_string()),
            }
        );
        finish_cancelled_parked_turn(&state, "s1", "t1").unwrap();
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_NOT_AWAITING"
        );
    }

    // covers: BR-AG-STATE-001, BR-SYS-STATE-007
    #[test]
    fn cancelling_simple_parked_clarification_also_removes_resume_identity() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        park_agent_turn_for_clarification(&state, "s1", "t1", None, checkpoint()).unwrap();
        drop(lease);

        assert_eq!(
            cancel_active_agent_turn(&state, "s1", "t1").unwrap(),
            CancelActiveTurnOutcome {
                parked_source: Some(ag::turn::TurnState::AwaitingClarification),
                task_run_id: None,
            }
        );
        finish_cancelled_parked_turn(&state, "s1", "t1").unwrap();
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification
            )),
            "AG_TURN_NOT_AWAITING"
        );
    }

    // covers: BR-AG-STATE-001, BR-SYS-STATE-007, BR-SYS-STATE-008
    #[test]
    fn decision_resume_claims_the_same_turn_and_checkpoint_exactly_once() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        let expected = checkpoint();
        park_agent_turn_for_decision(&state, "s1", "t1", "task-1", "decision-1", expected.clone())
            .unwrap();
        drop(lease);

        assert_eq!(
            validate_agent_turn_decision_resume(&state, "s1", "t1", "decision-old")
                .unwrap_err()
                .code,
            "AG_TURN_DECISION_MISMATCH"
        );
        validate_agent_turn_decision_resume(&state, "s1", "t1", "decision-1").unwrap();

        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Clarification,
            )),
            "AG_TURN_RESUME_NOT_AWAITING"
        );
        let (resumed_lease, _, task_run_id, _, resumed_checkpoint) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::Decision)
                .unwrap();
        assert_eq!(task_run_id.as_deref(), Some("task-1"));
        assert_eq!(resumed_checkpoint.unwrap().intent, expected.intent);
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Decision,
            )),
            "AG_TURN_RESUME_NOT_AWAITING"
        );
        drop(resumed_lease);
    }

    // covers: BR-AG-STATE-001, BR-SYS-STATE-007
    #[test]
    fn cancelling_a_parked_decision_freezes_its_resume_identity() {
        let state = state();
        let (lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        park_agent_turn_for_decision(&state, "s1", "t1", "task-1", "decision-1", checkpoint())
            .unwrap();
        drop(lease);

        assert_eq!(
            cancel_active_agent_turn(&state, "s1", "t1").unwrap(),
            CancelActiveTurnOutcome {
                parked_source: Some(ag::turn::TurnState::AwaitingDecision),
                task_run_id: Some("task-1".to_string()),
            }
        );
        finish_cancelled_parked_turn(&state, "s1", "t1").unwrap();
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t1",
                AgentTurnResumeKind::Decision,
            )),
            "AG_TURN_NOT_AWAITING"
        );
    }

    // covers: BR-AG-STATE-001, BR-SYS-STATE-007
    #[test]
    fn cancellation_signals_without_waiting_for_effect_but_blocks_takeover_until_settled() {
        let state = state();
        let (_lease, cancelled, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        let effect_guard = lock_agent_turn_effect(&state, "s1", "t1").unwrap();

        std::thread::scope(|scope| {
            let (started_tx, started_rx) = std::sync::mpsc::channel();
            let (done_tx, done_rx) = std::sync::mpsc::channel();
            let state_ref = &state;
            scope.spawn(move || {
                started_tx.send(()).unwrap();
                let result = cancel_active_agent_turn(state_ref, "s1", "t1");
                done_tx.send(result).unwrap();
            });
            started_rx.recv().unwrap();
            assert_eq!(
                done_rx
                    .recv_timeout(std::time::Duration::from_millis(100))
                    .unwrap()
                    .unwrap(),
                CancelActiveTurnOutcome {
                    parked_source: None,
                    task_run_id: None,
                }
            );
            assert!(cancelled.load(Ordering::Acquire));
            assert_eq!(
                error_code(register_active_agent_turn(
                    &state,
                    "ws1",
                    "s1",
                    "t2",
                    AgentTurnResumeKind::New
                )),
                "AG_EFFECT_PENDING"
            );
            drop(effect_guard);
            let (new_lease, new_cancelled, _, _, _) =
                register_active_agent_turn(&state, "ws1", "s1", "t2", AgentTurnResumeKind::New)
                    .unwrap();
            assert!(!new_cancelled.load(Ordering::Acquire));
            drop(new_lease);
        });
        assert!(cancelled.load(Ordering::Acquire));
    }

    // covers: BR-AG-STATE-001, BR-SYS-STATE-007
    #[test]
    fn finish_cancelled_parked_turn_retains_slot_until_in_flight_effect_drops() {
        let state = state();
        let (lease, cancelled, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t1", AgentTurnResumeKind::New)
                .unwrap();
        let effect_guard = lock_agent_turn_effect(&state, "s1", "t1").unwrap();
        park_agent_turn_for_decision(
            &state,
            "s1",
            "t1",
            "task-1",
            "req-1",
            AgentTurnRuntimeCheckpoint::minimal(
                crate::ag::context::IntentResultV2::unresolved(),
                "test".to_string(),
                Vec::new(),
            ),
        )
        .unwrap();
        drop(lease);
        cancel_active_agent_turn(&state, "s1", "t1").unwrap();
        assert!(cancelled.load(Ordering::Acquire));

        finish_cancelled_parked_turn(&state, "s1", "t1").unwrap();
        assert_eq!(
            error_code(register_active_agent_turn(
                &state,
                "ws1",
                "s1",
                "t2",
                AgentTurnResumeKind::New,
            )),
            "AG_EFFECT_PENDING"
        );
        drop(effect_guard);
        let (next_lease, _, _, _, _) =
            register_active_agent_turn(&state, "ws1", "s1", "t2", AgentTurnResumeKind::New)
                .unwrap();
        drop(next_lease);
    }

    #[test]
    fn steer_note_carries_references_as_data_only_json() {
        let references = vec![ReferencePayload::Doc {
            rel_path: "notes/a.md".to_string(),
            label: None,
        }];
        let note = steer_note_with_references("补充这一段", &references);
        assert!(note.starts_with("补充这一段"));
        assert!(note.contains("[USER STEER REFERENCES]"));
        assert!(note.contains("\"relPath\":\"notes/a.md\""));
        assert_eq!(steer_note_with_references("只有文字", &[]), "只有文字");
    }

    // covers: BR-SYS-STATE-007
    // covers: BR-AG-STATE-001
    #[test]
    fn bounded_async_wait_handles_ready_timeout_disconnect_and_notify_cancel() {
        use std::time::{Duration, Instant};

        tauri::async_runtime::block_on(async {
            let cancelled = Arc::new(AtomicBool::new(false));

            // 1. Ready via oneshot
            let (tx, rx) = tokio::sync::oneshot::channel();
            tx.send(42u32).unwrap();
            assert!(matches!(
                await_oneshot_with_deadline(rx, &cancelled, Instant::now() + Duration::from_secs(1))
                    .await,
                BoundedWaitOutcome::Ready(42)
            ));

            // 2. Disconnected when sender drops
            let (tx, rx) = tokio::sync::oneshot::channel::<u32>();
            drop(tx);
            assert!(matches!(
                await_oneshot_with_deadline(rx, &cancelled, Instant::now() + Duration::from_secs(1))
                    .await,
                BoundedWaitOutcome::Disconnected
            ));

            // 3. TimedOut at deadline
            let (_tx, rx) = tokio::sync::oneshot::channel::<u32>();
            assert!(matches!(
                await_oneshot_with_deadline(
                    rx,
                    &cancelled,
                    Instant::now() + Duration::from_millis(15)
                )
                .await,
                BoundedWaitOutcome::TimedOut
            ));

            // 4. Cancelled immediately via notify_turn_cancelled()
            let (_tx, rx) = tokio::sync::oneshot::channel::<u32>();
            let cancel_flag = Arc::clone(&cancelled);
            let waiter = tauri::async_runtime::spawn(async move {
                await_oneshot_with_deadline(
                    rx,
                    &cancel_flag,
                    Instant::now() + Duration::from_secs(5),
                )
                .await
            });
            tokio::time::sleep(Duration::from_millis(5)).await;
            let started = Instant::now();
            cancelled.store(true, Ordering::Release);
            notify_turn_cancelled();
            assert!(matches!(
                waiter.await.unwrap(),
                BoundedWaitOutcome::Cancelled
            ));
            assert!(
                started.elapsed() < Duration::from_millis(200),
                "notify_turn_cancelled should wake waiter promptly"
            );

            // 5. await_cancellable_delay completes normally and cancels promptly
            let fresh = Arc::new(AtomicBool::new(false));
            assert!(await_cancellable_delay(10, &fresh).await);
            let flag2 = Arc::clone(&fresh);
            let delay_task =
                tauri::async_runtime::spawn(async move { await_cancellable_delay(5_000, &flag2).await });
            tokio::time::sleep(Duration::from_millis(5)).await;
            fresh.store(true, Ordering::Release);
            notify_turn_cancelled();
            assert!(!delay_task.await.unwrap());
        });
    }
}
