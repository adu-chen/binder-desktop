//! PI-AVW-04 · SM-AG-05 排版视觉自检与反向 UI 桥接子状态机（AG-VISUAL-WORKBENCH）
//!
//! 承接 A-AG-M-S-01 §4.1（SM-AG-05 / BR-AG-STATE-006）：
//! 附属于 SM-AG-01/02 的单回合反向 UI 桥接等待态与 Diff Edit 受控预览后的
//! `VisualSelfCheck` 迭代控制；强制执行：
//! - 默认最多 2 轮排版自检修正硬上限（防审美震荡与预算失控）；
//! - 纯文本模型（`VisionMode::None`）严禁进入 `CapturingVisual`；
//! - 无原生视觉但具备显式观察桥的模型（`VisionMode::ObserverBridge`）按独立准入进入 `CapturingVisual`，
//!   并在 `last_capture_admission` 留痕，便于回执与日志区分「原生看图」与「观察转译」；
//! - 超时或回合取消立即进入终态，终态后迟到回执严禁触发二次转移。

use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};

/// 排版视觉自检默认修正轮次硬上限（A-AG-M-S-01 §4.1）。
pub const DEFAULT_MAX_SELF_CHECK_ROUNDS: u8 = 2;

/// SM-AG-05 状态枚举。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VisualSelfCheckState {
    Idle,
    AwaitingUiBridge,
    AuditingLayout,
    CapturingVisual,
    RefiningProposal,
    // 终态
    CheckPassed,
    CheckBudgetExhausted,
    BridgeTimedOut,
    Cancelled,
    BridgeFailed,
}

impl VisualSelfCheckState {
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::CheckPassed
                | Self::CheckBudgetExhausted
                | Self::BridgeTimedOut
                | Self::Cancelled
                | Self::BridgeFailed
        )
    }
}

/// SM-AG-05 驱动事件。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VisualSelfCheckEvent {
    /// 已通过 CapabilityGrant 下发 `ag:ui_tool_request`。
    UiToolDispatched,
    /// 收到 L1 / 命令 / 导览回执（单步完成）。
    UiBridgeSingleStepResponded,
    /// 收到 L2 `LayoutAudit` 回执，进入布局缺陷判定。
    UiBridgeLayoutAuditResponded,
    /// 模型在 L2 之后按需请求 L3 局部 `VisualCapture`。
    VisualRequested,
    /// L2 / L3 自检无阻断级排版缺陷，交用户裁决 DiffCard。
    LayoutClean,
    /// L2 / L3 检出排版缺陷，请求进入修正提案阶段。
    LayoutIssuesFound,
    /// 新 Proposal 受控预览就绪，回到 Idle 准备下一轮受控自检。
    ProposalRefined,
    /// 反向 UI 桥接等待超时。
    UiBridgeTimeout,
    /// 反向 UI 桥接越权/未注册/执行错误。
    UiBridgeError,
    /// 上层 `SM-AG-01` 取消或进入终态。
    TurnCancelled,
}

/// 视觉准入模式（SM-AG-05 准入分流用；不持有观察桥规格，规格按 provider/model 现解析）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VisionMode {
    /// 无任何视觉路径：严禁进入 `CapturingVisual`。
    None,
    /// 主模型原生看图。
    Native,
    /// 主模型纯文本，经同 Key 视觉观察桥转译。
    ObserverBridge,
}

impl VisionMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Native => "native",
            Self::ObserverBridge => "observer_bridge",
        }
    }

    pub fn allows_capture(self) -> bool {
        !matches!(self, Self::None)
    }
}

/// SM-AG-05 运行上下文。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VisualSelfCheckContext {
    pub state: VisualSelfCheckState,
    pub self_check_round: u8,
    pub max_self_check_rounds: u8,
    pub vision_mode: VisionMode,
    /// 最近一次 `VisualRequested` 的实际准入路径（Native / ObserverBridge）。
    pub last_capture_admission: Option<VisionMode>,
    pub visual_captures_used: u8,
    pub max_visual_captures: u8,
    /// 契约二脏态重置标记：自检通过后若文档再次被修改，则置 true，强制复检后方可再宣称通过。
    pub needs_recheck_after_edit: bool,
}

impl VisualSelfCheckContext {
    /// 保留既有布尔构造语义：true → 原生视觉，false → 无视觉路径。
    pub fn new(vision_enabled: bool) -> Self {
        Self::with_mode(if vision_enabled {
            VisionMode::Native
        } else {
            VisionMode::None
        })
    }

    /// 按显式准入模式构造（原生 / 观察桥 / 无）。
    pub fn with_mode(vision_mode: VisionMode) -> Self {
        Self {
            state: VisualSelfCheckState::Idle,
            self_check_round: 0,
            max_self_check_rounds: DEFAULT_MAX_SELF_CHECK_ROUNDS,
            vision_mode,
            last_capture_admission: None,
            visual_captures_used: 0,
            max_visual_captures: 3,
            needs_recheck_after_edit: false,
        }
    }

    /// 主模型是否直接看见像素（观察桥为 false）。
    pub fn vision_enabled(&self) -> bool {
        matches!(self.vision_mode, VisionMode::Native)
    }

    /// 回合内更新准入模式（模型切换/目录刷新后重解析）。
    pub fn set_vision_mode(&mut self, vision_mode: VisionMode) {
        self.vision_mode = vision_mode;
        self.last_capture_admission = None;
    }
}

/// 契约二脏态重置铁律：若在自检后又执行了新的文档编辑（`docx_edit` / `html_edit` / `propose_edit`），
/// 必须将此前 `CheckPassed`（或进行中的自检态）标记为失效并复位至 `Idle`，严禁带着旧绿灯结束回合。
/// `CheckBudgetExhausted` 与 `Cancelled` 永久锁存，不受此函数解锁。
pub fn invalidate_on_document_mutation(ctx: &mut VisualSelfCheckContext) -> bool {
    if !matches!(
        ctx.state,
        VisualSelfCheckState::CheckPassed
            | VisualSelfCheckState::AuditingLayout
            | VisualSelfCheckState::CapturingVisual
    ) {
        return false;
    }
    let from_state = ctx.state;
    ctx.state = VisualSelfCheckState::Idle;
    ctx.needs_recheck_after_edit = true;
    if super::dev_log::track_a_enabled() {
        super::dev_log::emit(
            "AG_VISUAL",
            "INFO",
            None,
            None,
            None,
            "visual.self_check_transition",
            &format!(
                "{from_state:?}->Idle invalidated_by_edit=true round={}/{} vision={}",
                ctx.self_check_round, ctx.max_self_check_rounds, ctx.vision_mode.label()
            ),
            None,
            Some(serde_json::json!({
                "fromState": format!("{from_state:?}"),
                "toState": "Idle",
                "invalidatedByEdit": true,
                "needsRecheckAfterEdit": true,
                "visualSelfCheckRound": ctx.self_check_round,
                "maxRounds": ctx.max_self_check_rounds,
                "visionEnabled": ctx.vision_enabled(),
                "visionMode": ctx.vision_mode.label(),
            })),
        );
    }
    true
}

/**
 * @GOV
 * codes:    BR-AG-STATE-006-RB-AG-AG-VISUAL-WORKBENCH-004
 * type:     RB
 * chain:    AG-VISUAL-WORKBENCH
 * rules:    BR-AG-STATE-006
 * term_ref: TERM-AG-027
 * boundary: in=VisualSelfCheckContextAndVisualSelfCheckEvent | out=NextVisualSelfCheckStateOrForbiddenTransitionError | does_not=bypass_diff_edit_or_mutate_disk_state
 */
/// 执行一次 `SM-AG-05` 状态转移，拒绝所有非法转移与终态后迟到事件。
pub fn transition(
    ctx: &mut VisualSelfCheckContext,
    event: VisualSelfCheckEvent,
) -> Result<VisualSelfCheckState, IpcError> {
    if ctx.state.is_terminal() {
        return Err(IpcError::new(
            "SM_AG_05_TERMINAL_LOCKED",
            &format!("SM-AG-05 已处于终态 {:?}，拒绝事件 {:?}", ctx.state, event),
            false,
            false,
        ));
    }

    if event == VisualSelfCheckEvent::TurnCancelled {
        ctx.state = VisualSelfCheckState::Cancelled;
        return Ok(ctx.state);
    }

    let next = match (ctx.state, event) {
        (VisualSelfCheckState::Idle | VisualSelfCheckState::CapturingVisual, VisualSelfCheckEvent::UiToolDispatched) => {
            VisualSelfCheckState::AwaitingUiBridge
        }
        (VisualSelfCheckState::AwaitingUiBridge, VisualSelfCheckEvent::UiBridgeSingleStepResponded) => {
            VisualSelfCheckState::CheckPassed
        }
        (VisualSelfCheckState::AwaitingUiBridge, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded) => {
            VisualSelfCheckState::AuditingLayout
        }
        (VisualSelfCheckState::AwaitingUiBridge | VisualSelfCheckState::CapturingVisual, VisualSelfCheckEvent::UiBridgeTimeout) => {
            VisualSelfCheckState::BridgeTimedOut
        }
        (VisualSelfCheckState::AwaitingUiBridge | VisualSelfCheckState::CapturingVisual, VisualSelfCheckEvent::UiBridgeError) => {
            VisualSelfCheckState::BridgeFailed
        }
        (
            VisualSelfCheckState::AwaitingUiBridge
            | VisualSelfCheckState::AuditingLayout
            | VisualSelfCheckState::CapturingVisual,
            VisualSelfCheckEvent::VisualRequested,
        ) => {
            if !ctx.vision_mode.allows_capture() {
                return Err(IpcError::new(
                    "SM_AG_05_VISION_DISABLED",
                    "纯文本模型禁止进入 CapturingVisual，请基于 L1/L2 布局体检结果继续",
                    false,
                    false,
                ));
            }
            if ctx.visual_captures_used >= ctx.max_visual_captures {
                return Err(IpcError::new(
                    "SM_AG_05_CAPTURE_QUOTA_EXCEEDED",
                    "单回合局部视觉捕获配额已用尽",
                    false,
                    false,
                ));
            }
            // 显式记录本次准入路径：Native=原生看图，ObserverBridge=经观察桥转译（供回执与日志区分）。
            ctx.last_capture_admission = Some(ctx.vision_mode);
            ctx.visual_captures_used += 1;
            VisualSelfCheckState::CapturingVisual
        }
        (
            VisualSelfCheckState::AuditingLayout | VisualSelfCheckState::CapturingVisual,
            VisualSelfCheckEvent::LayoutClean,
        ) => VisualSelfCheckState::CheckPassed,
        (
            VisualSelfCheckState::AuditingLayout | VisualSelfCheckState::CapturingVisual,
            VisualSelfCheckEvent::LayoutIssuesFound,
        ) => {
            if ctx.self_check_round < ctx.max_self_check_rounds {
                ctx.self_check_round += 1;
                VisualSelfCheckState::RefiningProposal
            } else {
                VisualSelfCheckState::CheckBudgetExhausted
            }
        }
        (VisualSelfCheckState::RefiningProposal, VisualSelfCheckEvent::ProposalRefined) => {
            VisualSelfCheckState::Idle
        }
        (from, ev) => {
            return Err(IpcError::new(
                "SM_AG_05_FORBIDDEN_TRANSITION",
                &format!("SM-AG-05 禁止从 {:?} 经 {:?} 转移", from, ev),
                false,
                false,
            ));
        }
    };

    let from_state = ctx.state;
    ctx.state = next;
    if next == VisualSelfCheckState::CheckPassed {
        ctx.needs_recheck_after_edit = false;
    }
    if super::dev_log::track_a_enabled() {
        super::dev_log::emit(
            "AG_VISUAL",
            if matches!(
                next,
                VisualSelfCheckState::BridgeTimedOut
                    | VisualSelfCheckState::BridgeFailed
                    | VisualSelfCheckState::CheckBudgetExhausted
            ) {
                "WARN"
            } else {
                "INFO"
            },
            None,
            None,
            None,
            "visual.self_check_transition",
            &format!(
                "{from_state:?}->{next:?} round={}/{} vision={}",
                ctx.self_check_round, ctx.max_self_check_rounds, ctx.vision_mode.label()
            ),
            None,
            Some(serde_json::json!({
                "fromState": format!("{from_state:?}"),
                "toState": format!("{next:?}"),
                "visualSelfCheckRound": ctx.self_check_round,
                "maxRounds": ctx.max_self_check_rounds,
                "visionEnabled": ctx.vision_enabled(),
                "visionMode": ctx.vision_mode.label(),
                "degradedTextOnly": !ctx.vision_mode.allows_capture(),
                "visualCapturesUsed": ctx.visual_captures_used,
                "budgetExhausted": next == VisualSelfCheckState::CheckBudgetExhausted,
            })),
        );
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-STATE-006
    #[test]
    fn self_check_refines_within_budget_and_passes_when_clean() {
        let mut ctx = VisualSelfCheckContext::new(true);
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap(),
            VisualSelfCheckState::AwaitingUiBridge
        );
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap(),
            VisualSelfCheckState::AuditingLayout
        );
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::VisualRequested).unwrap(),
            VisualSelfCheckState::CapturingVisual
        );
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::LayoutIssuesFound).unwrap(),
            VisualSelfCheckState::RefiningProposal
        );
        assert_eq!(ctx.self_check_round, 1);
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::ProposalRefined).unwrap(),
            VisualSelfCheckState::Idle
        );

        // Round 2 clean -> CheckPassed
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::LayoutClean).unwrap(),
            VisualSelfCheckState::CheckPassed
        );
        assert!(ctx.state.is_terminal());
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn self_check_exhausts_budget_after_two_refinement_rounds_preventing_loop() {
        let mut ctx = VisualSelfCheckContext::new(false);
        for expected_round in 1..=2 {
            transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
            transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
            assert_eq!(
                transition(&mut ctx, VisualSelfCheckEvent::LayoutIssuesFound).unwrap(),
                VisualSelfCheckState::RefiningProposal
            );
            assert_eq!(ctx.self_check_round, expected_round);
            transition(&mut ctx, VisualSelfCheckEvent::ProposalRefined).unwrap();
        }

        // 3rd time issues found -> CheckBudgetExhausted (terminal)
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::LayoutIssuesFound).unwrap(),
            VisualSelfCheckState::CheckBudgetExhausted
        );
        assert!(ctx.state.is_terminal());
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn text_only_model_is_forbidden_from_entering_capturing_visual() {
        let mut ctx = VisualSelfCheckContext::new(false);
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        let err = transition(&mut ctx, VisualSelfCheckEvent::VisualRequested).unwrap_err();
        assert_eq!(err.code, "SM_AG_05_VISION_DISABLED");
        assert_eq!(ctx.state, VisualSelfCheckState::AuditingLayout);
        assert!(ctx.last_capture_admission.is_none());
        assert!(!ctx.vision_enabled());
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn observer_bridge_and_native_admissions_are_recorded_distinctly() {
        // 观察桥准入：允许进入 CapturingVisual，但必须留痕为 ObserverBridge 且不宣称原生视觉。
        let mut bridged = VisualSelfCheckContext::with_mode(VisionMode::ObserverBridge);
        transition(&mut bridged, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut bridged, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        assert_eq!(
            transition(&mut bridged, VisualSelfCheckEvent::VisualRequested).unwrap(),
            VisualSelfCheckState::CapturingVisual
        );
        assert_eq!(bridged.last_capture_admission, Some(VisionMode::ObserverBridge));
        assert!(!bridged.vision_enabled());
        assert_eq!(bridged.vision_mode.label(), "observer_bridge");

        // 原生准入保持既有语义。
        let mut native = VisualSelfCheckContext::new(true);
        transition(&mut native, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut native, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        assert_eq!(
            transition(&mut native, VisualSelfCheckEvent::VisualRequested).unwrap(),
            VisualSelfCheckState::CapturingVisual
        );
        assert_eq!(native.last_capture_admission, Some(VisionMode::Native));
        assert!(native.vision_enabled());

        // 回合内切换准入模式会清空上一轮准入留痕，避免跨模型误判。
        bridged.set_vision_mode(VisionMode::None);
        assert!(bridged.last_capture_admission.is_none());
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn terminal_state_rejects_late_events_and_cancel_works_from_any_active_state() {
        let mut ctx = VisualSelfCheckContext::new(true);
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::TurnCancelled).unwrap(),
            VisualSelfCheckState::Cancelled
        );
        let late_err = transition(&mut ctx, VisualSelfCheckEvent::UiBridgeSingleStepResponded)
            .unwrap_err();
        assert_eq!(late_err.code, "SM_AG_05_TERMINAL_LOCKED");
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn invalidate_on_document_mutation_clears_check_passed_and_requires_recheck() {
        let mut ctx = VisualSelfCheckContext::new(true);
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::LayoutClean).unwrap();
        assert_eq!(ctx.state, VisualSelfCheckState::CheckPassed);
        assert!(!ctx.needs_recheck_after_edit);

        // 契约二：自检通过后再次编辑文档，必须失效旧 CheckPassed 并复位至 Idle
        assert!(invalidate_on_document_mutation(&mut ctx));
        assert_eq!(ctx.state, VisualSelfCheckState::Idle);
        assert!(ctx.needs_recheck_after_edit);

        // 重新复检通过后清除 needs_recheck_after_edit
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::LayoutClean).unwrap();
        assert_eq!(ctx.state, VisualSelfCheckState::CheckPassed);
        assert!(!ctx.needs_recheck_after_edit);

        // 永久终态 Cancelled 不得被文档变更解锁
        let mut cancelled = VisualSelfCheckContext::new(true);
        transition(&mut cancelled, VisualSelfCheckEvent::TurnCancelled).unwrap();
        assert!(!invalidate_on_document_mutation(&mut cancelled));
        assert_eq!(cancelled.state, VisualSelfCheckState::Cancelled);
    }

    // covers: BR-AG-STATE-006
    #[test]
    fn direct_ui_capture_visual_transitions_through_sm_ag_05_and_invalidates_on_edit() {
        let mut ctx = VisualSelfCheckContext::new(true);
        // Agent 跳过 ui_audit_layout 直接调用 ui_capture_visual：Idle -> AwaitingUiBridge -> CapturingVisual
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap(),
            VisualSelfCheckState::AwaitingUiBridge
        );
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::VisualRequested).unwrap(),
            VisualSelfCheckState::CapturingVisual
        );
        assert_eq!(ctx.visual_captures_used, 1);

        // 连续捕获第 2 页仍在 CapturingVisual 且配额累计
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::VisualRequested).unwrap(),
            VisualSelfCheckState::CapturingVisual
        );
        assert_eq!(ctx.visual_captures_used, 2);

        // 捕获后直接修改文档：必须触发脏态重置回到 Idle 并置 needs_recheck_after_edit=true
        assert!(invalidate_on_document_mutation(&mut ctx));
        assert_eq!(ctx.state, VisualSelfCheckState::Idle);
        assert!(ctx.needs_recheck_after_edit);

        // 再次捕获后补跑 ui_audit_layout 并通过：CapturingVisual -> AwaitingUiBridge -> AuditingLayout -> CheckPassed
        transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap();
        transition(&mut ctx, VisualSelfCheckEvent::VisualRequested).unwrap();
        assert_eq!(ctx.visual_captures_used, 3);
        let quota_err = transition(&mut ctx, VisualSelfCheckEvent::VisualRequested).unwrap_err();
        assert_eq!(quota_err.code, "SM_AG_05_CAPTURE_QUOTA_EXCEEDED");

        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::UiToolDispatched).unwrap(),
            VisualSelfCheckState::AwaitingUiBridge
        );
        transition(&mut ctx, VisualSelfCheckEvent::UiBridgeLayoutAuditResponded).unwrap();
        assert_eq!(
            transition(&mut ctx, VisualSelfCheckEvent::LayoutClean).unwrap(),
            VisualSelfCheckState::CheckPassed
        );
        assert!(!ctx.needs_recheck_after_edit);
    }
}
