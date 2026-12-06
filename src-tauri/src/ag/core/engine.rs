//! Phase 2 · 六边形纯内核主循环引擎（`CoreTurnEngine`）。
//!
//! 零 `tauri::`、零宿主业务依赖（DE/ED/WS/DOC）、零 SQLite、零 HTTP。
//! 完整封装 Layer B 全部通用 Agent 能力：
//! - Append-Only Prefix（固定 `frozen_base_messages` + 尾增量 `continuation_messages`）
//! - `TokenMeter` 真实 `promptTokens` 锚定
//! - L1 JSON 感知旧工具输出裁剪（>70%）+ L2 写作特化 6 段式 LLM 摘要压缩（>82% & 溢出自动救场）
//! - 429/5xx + `Retry-After` 指数退避（可取消）+ 长度截断重试
//! - 6 路只读并发预取 + 写工具独占屏障 + 模型原序结算 + 坏 JSON 自愈
//! - `SteerInbox` 运行中轻量追问/纠偏（不破 KV-Cache）

use super::ports::{
    CoreError, CoreGateOutcome, CoreLlmOutcome, CoreLlmRequest, CoreRoundFlow, CoreTurnEvent,
    GatePort, LlmPort, ToolHostPort, TurnPolicyPort, TurnSinkPort, TurnStorePort,
};
use super::resilience::{
    await_cancellable_backoff, compute_effective_retry_delay_ms, compute_retry_backoff_ms,
    is_context_window_exceeded_code_msg, is_retryable_failure, is_stream_length_truncation,
};
use super::scheduler::execute_tool_batch;
use super::steer::SteerInbox;
use crate::ag::compaction::{
    apply_compaction_summary, build_compaction_plan, prune_old_tool_results_json_aware,
    COMPACTION_TRIGGER_PCT,
};
use crate::ag::token_meter::{serialized_chars_len, TokenMeter};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

#[derive(Debug, Clone)]
pub struct CoreTurnConfig {
    pub turn_id: String,
    pub input_limit_tokens: usize,
    pub max_rounds: usize,
    pub max_compactions: u32,
}

impl Default for CoreTurnConfig {
    fn default() -> Self {
        Self {
            turn_id: "core-turn".to_string(),
            input_limit_tokens: 39_808,
            max_rounds: 150,
            max_compactions: 3,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CoreCompactionOutcome {
    Applied,
    Skipped,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreTurnTerminal {
    Completed { stop_reason: String, rounds: usize },
    Cancelled,
    Failed(CoreError),
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-098, BR-AG-STATE-002-RB-AG-AG-TURN-098
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001, BR-AG-STATE-002
 * term_ref: TERM-AG-001, TERM-AG-002
 * boundary: in=HexagonalPortsInitialMessagesAndSteerInbox | out=CoreTurnTerminalWithCompactionRetryAndToolLoop | effect=memory | does_not=bypassHostToolPoliciesOrTouchDiskDirectly | consumer=BR-AG-STATE-001,BR-AG-STATE-002
 */
pub struct CoreTurnEngine<'a, L: LlmPort, T: ToolHostPort, S: TurnStorePort, K: TurnSinkPort> {
    llm: &'a L,
    gate: Option<&'a dyn GatePort>,
    host: &'a T,
    store: &'a S,
    sink: &'a K,
    config: CoreTurnConfig,
    frozen_base_messages: Vec<serde_json::Value>,
    continuation_messages: Vec<serde_json::Value>,
    last_runtime_context_hash: Option<String>,
    token_meter: TokenMeter,
    steer_inbox: SteerInbox,
    cancelled: Arc<AtomicBool>,
    overflow_compaction_used: bool,
    compaction_count: u32,
}

impl<'a, L: LlmPort, T: ToolHostPort, S: TurnStorePort, K: TurnSinkPort>
    CoreTurnEngine<'a, L, T, S, K>
{
    pub fn new(
        llm: &'a L,
        host: &'a T,
        store: &'a S,
        sink: &'a K,
        config: CoreTurnConfig,
        initial_messages: Vec<serde_json::Value>,
        steer_inbox: SteerInbox,
        cancelled: Arc<AtomicBool>,
    ) -> Self {
        Self {
            llm,
            gate: None,
            host,
            store,
            sink,
            config,
            frozen_base_messages: initial_messages,
            continuation_messages: Vec::new(),
            last_runtime_context_hash: None,
            token_meter: TokenMeter::default(),
            steer_inbox,
            cancelled,
            overflow_compaction_used: false,
            compaction_count: 0,
        }
    }

    /// 绑定每轮前置门禁端口（生产路径对齐 BR-ENT-VERIFY-001，每次模型调用前先经服务端门禁）。
    pub fn with_gate(mut self, gate: &'a dyn GatePort) -> Self {
        self.gate = Some(gate);
        self
    }

    pub fn token_meter(&self) -> &TokenMeter {
        &self.token_meter
    }

    fn assemble_messages(&self) -> Vec<serde_json::Value> {
        let mut out = self.frozen_base_messages.clone();
        out.extend(self.continuation_messages.iter().cloned());
        out
    }

    async fn run_compaction(
        &mut self,
        trigger: &str,
        round_index: usize,
    ) -> CoreCompactionOutcome {
        if self.cancelled.load(Ordering::Acquire) {
            return CoreCompactionOutcome::Cancelled;
        }
        let Some(plan) = build_compaction_plan(
            &self.frozen_base_messages,
            &self.continuation_messages,
            self.config.input_limit_tokens,
        ) else {
            return CoreCompactionOutcome::Skipped;
        };
        if let Some(gate) = self.gate {
            match gate.check_gate(round_index + 1).await {
                Ok(CoreGateOutcome::Passed) => {}
                Ok(CoreGateOutcome::Cancelled) => return CoreCompactionOutcome::Cancelled,
                _ => return CoreCompactionOutcome::Skipped,
            }
        }
        let req = CoreLlmRequest {
            turn_id: self.config.turn_id.clone(),
            round_index,
            messages: plan.compaction_messages,
            tools: serde_json::json!([]),
            internal_compaction: true,
            max_tokens: None,
        };
        let mut summary = String::new();
        let mut collect = |chunk: String| summary.push_str(&chunk);
        match self
            .llm
            .invoke_round(req, self.cancelled.clone(), &mut collect)
            .await
        {
            Ok(CoreLlmOutcome::Cancelled) => CoreCompactionOutcome::Cancelled,
            Ok(CoreLlmOutcome::Done { text, .. }) => {
                if self.cancelled.load(Ordering::Acquire) {
                    return CoreCompactionOutcome::Cancelled;
                }
                let final_summary = if summary.trim().is_empty() {
                    text
                } else {
                    summary
                };
                if !crate::ag::compaction::is_compaction_summary_effective(
                    &final_summary,
                    plan.shadowed_estimated_tokens,
                ) {
                    return CoreCompactionOutcome::Skipped;
                }
                apply_compaction_summary(
                    &mut self.frozen_base_messages,
                    &mut self.continuation_messages,
                    plan.preserved_tail,
                    &final_summary,
                );
                self.token_meter.reset_anchor();
                self.compaction_count += 1;
                self.store.record_internal_event(
                    "context_compacted",
                    serde_json::json!({
                        "trigger": trigger,
                        "roundIndex": round_index,
                        "summarizedMessageCount": plan.summarized_message_count,
                        "compactionCount": self.compaction_count,
                    }),
                );
                self.sink.emit(CoreTurnEvent::Compacted {
                    trigger: trigger.to_string(),
                    summarized_count: plan.summarized_message_count,
                });
                CoreCompactionOutcome::Applied
            }
            _ => {
                if self.cancelled.load(Ordering::Acquire) {
                    CoreCompactionOutcome::Cancelled
                } else {
                    CoreCompactionOutcome::Skipped
                }
            }
        }
    }

    pub async fn run(&mut self) -> CoreTurnTerminal {
        let tools = self.host.tool_definitions();
        for round_index in 0..self.config.max_rounds {
            if self.cancelled.load(Ordering::Acquire) {
                self.sink.emit(CoreTurnEvent::Cancelled);
                return CoreTurnTerminal::Cancelled;
            }
            if let Some(gate) = self.gate {
                match gate.check_gate(round_index + 1).await {
                    Ok(CoreGateOutcome::Passed) => {}
                    Ok(CoreGateOutcome::Cancelled) => {
                        self.sink.emit(CoreTurnEvent::Cancelled);
                        return CoreTurnTerminal::Cancelled;
                    }
                    Ok(CoreGateOutcome::Denied(err)) | Err(err) => {
                        self.sink.emit(CoreTurnEvent::Error(err.clone()));
                        return CoreTurnTerminal::Failed(err);
                    }
                }
            }

            let mut active_messages = self.assemble_messages();
            let mut attempt = 0u32;

            let outcome = loop {
                if self.cancelled.load(Ordering::Acquire) {
                    break CoreLlmOutcome::Cancelled;
                }
                attempt += 1;
                let sent_chars = serialized_chars_len(&active_messages, &tools);
                let sent_images: usize = active_messages
                    .iter()
                    .filter_map(|m| m.get("content").and_then(|v| v.as_array()))
                    .flatten()
                    .filter(|p| p.get("type").and_then(|v| v.as_str()) == Some("image_url"))
                    .count();
                let req = CoreLlmRequest {
                    turn_id: self.config.turn_id.clone(),
                    round_index,
                    messages: active_messages.clone(),
                    tools: tools.clone(),
                    internal_compaction: false,
                    max_tokens: None,
                };
                let mut visible_chars = 0usize;
                let sink = self.sink;
                let mut on_chunk = |chunk: String| {
                    visible_chars += chunk.chars().count();
                    sink.emit(CoreTurnEvent::Chunk(chunk));
                };
                let raw = self
                    .llm
                    .invoke_round(req, self.cancelled.clone(), &mut on_chunk)
                    .await;
                let step = match raw {
                    Ok(o) => o,
                    Err(error) => CoreLlmOutcome::Failed {
                        error,
                        visible_output_chars: visible_chars,
                    },
                };
                match step {
                    CoreLlmOutcome::Done {
                        stop_reason,
                        text,
                        usage,
                    } => {
                        if let Some(u) = usage {
                            if let Some(pt) = u.prompt_tokens {
                                self.token_meter.record_provider_usage(
                                    pt,
                                    u.cache_read_tokens,
                                    u.cache_write_tokens,
                                    sent_chars,
                                );
                                self.token_meter.record_anchored_images(sent_images);
                            }
                        }
                        break CoreLlmOutcome::Done {
                            stop_reason,
                            text,
                            usage: None,
                        };
                    }
                    CoreLlmOutcome::ToolCalls {
                        calls,
                        usage,
                        reasoning_state,
                    } => {
                        if let Some(u) = usage {
                            if let Some(pt) = u.prompt_tokens {
                                self.token_meter.record_provider_usage(
                                    pt,
                                    u.cache_read_tokens,
                                    u.cache_write_tokens,
                                    sent_chars,
                                );
                                self.token_meter.record_anchored_images(sent_images);
                            }
                        }
                        break CoreLlmOutcome::ToolCalls {
                            calls,
                            usage: None,
                            reasoning_state,
                        };
                    }
                    CoreLlmOutcome::Cancelled => break CoreLlmOutcome::Cancelled,
                    CoreLlmOutcome::Failed {
                        error,
                        visible_output_chars,
                    } => {
                        // 1. 上游上下文窗口溢出自动救场（每回合最多 1 次）
                        if is_context_window_exceeded_code_msg(&error.code, &error.message)
                            && visible_output_chars == 0
                            && !self.overflow_compaction_used
                        {
                            self.overflow_compaction_used = true;
                            match self.run_compaction("overflow_rescue", round_index).await {
                                CoreCompactionOutcome::Applied => {
                                    active_messages = self.assemble_messages();
                                    self.store.record_internal_event(
                                        "context_overflow_rescued",
                                        serde_json::json!({
                                            "roundIndex": round_index,
                                            "attempt": attempt,
                                            "code": error.code,
                                        }),
                                    );
                                    continue;
                                }
                                CoreCompactionOutcome::Cancelled => {
                                    break CoreLlmOutcome::Cancelled;
                                }
                                CoreCompactionOutcome::Skipped => {}
                            }
                        }
                        // 2. 瞬态错误 / 长度截断重试（含 Retry-After 与可取消退避）
                        if is_retryable_failure(
                            &error.code,
                            &error.message,
                            error.retriable,
                            visible_output_chars,
                            attempt,
                        ) {
                            let is_len_trunc =
                                is_stream_length_truncation(&error.code, &error.message);
                            let delay_ms = if is_len_trunc {
                                active_messages.push(serde_json::json!({
                                    "role": "user",
                                    "content": "[RUNTIME DIRECTIVE] 上一轮工具参数被截断，请拆小批次重试。"
                                }));
                                0
                            } else {
                                compute_effective_retry_delay_ms(
                                    compute_retry_backoff_ms(attempt, &self.config.turn_id),
                                    error.retry_after_ms,
                                )
                            };
                            self.store.record_internal_event(
                                "attempt_retry",
                                serde_json::json!({
                                    "roundIndex": round_index,
                                    "attempt": attempt,
                                    "code": error.code,
                                    "delayMs": delay_ms,
                                }),
                            );
                            self.sink.emit(CoreTurnEvent::RetryScheduled {
                                round_index,
                                attempt,
                                code: error.code.clone(),
                                delay_ms,
                            });
                            if delay_ms > 0
                                && !await_cancellable_backoff(delay_ms, &self.cancelled).await
                            {
                                break CoreLlmOutcome::Cancelled;
                            }
                            continue;
                        }
                        break CoreLlmOutcome::Failed {
                            error,
                            visible_output_chars,
                        };
                    }
                }
            };

            match outcome {
                CoreLlmOutcome::Done {
                    stop_reason, text, ..
                } => {
                    // 与生产终答轮对齐：若流式期间用户提交了 Steer，将其注入 continuation 并续跑，不静默丢弃。
                    if round_index + 1 < self.config.max_rounds {
                        let steers = self.steer_inbox.drain_all();
                        if !steers.is_empty() {
                            if !text.trim().is_empty() {
                                self.continuation_messages.push(serde_json::json!({
                                    "role": "assistant",
                                    "content": text,
                                }));
                            }
                            for note in steers {
                                self.continuation_messages.push(serde_json::json!({
                                    "role": "user",
                                    "layer": "mid_turn_steer",
                                    "content": format!("[USER STEER — FOLLOW-UP INSTRUCTION]\n{note}"),
                                }));
                            }
                            continue;
                        }
                    }
                    self.sink.emit(CoreTurnEvent::Done {
                        stop_reason: stop_reason.clone(),
                    });
                    return CoreTurnTerminal::Completed {
                        stop_reason,
                        rounds: round_index + 1,
                    };
                }
                CoreLlmOutcome::Cancelled => {
                    self.sink.emit(CoreTurnEvent::Cancelled);
                    return CoreTurnTerminal::Cancelled;
                }
                CoreLlmOutcome::Failed { error, .. } => {
                    self.sink.emit(CoreTurnEvent::Error(error.clone()));
                    return CoreTurnTerminal::Failed(error);
                }
                CoreLlmOutcome::ToolCalls {
                    calls,
                    reasoning_state,
                    ..
                } => {
                    // 1. 记录 assistant(tool_calls) 到 continuation_messages（Append-Only，含可选不透明思考签名）
                    let tc_json: Vec<serde_json::Value> = calls
                        .iter()
                        .map(|c| {
                            serde_json::json!({
                                "id": c.id,
                                "type": "function",
                                "function": { "name": c.name, "arguments": c.arguments }
                            })
                        })
                        .collect();
                    let mut assistant_msg = serde_json::json!({
                        "role": "assistant",
                        "tool_calls": tc_json,
                    });
                    if let Some(rs) = reasoning_state {
                        assistant_msg["_reasoning_state"] = rs;
                    }
                    self.continuation_messages.push(assistant_msg);

                    // 2. 6 路只读并发 + 写工具独占屏障 + 原序结算
                    let tool_outcomes =
                        execute_tool_batch(self.host, self.sink, &calls, &self.cancelled).await;
                    if self.cancelled.load(Ordering::Acquire) {
                        self.sink.emit(CoreTurnEvent::Cancelled);
                        return CoreTurnTerminal::Cancelled;
                    }
                    for out in tool_outcomes {
                        self.continuation_messages.push(serde_json::json!({
                            "role": "tool",
                            "tool_call_id": out.tool_call_id,
                            "content": out.content,
                        }));
                    }

                    // 3. 宿主后置钩子（仅运行态指纹变化时在尾部追加轻量 delta，保 KV-Cache）
                    if let Some((ctx_hash, ctx_payload)) = self.host.after_tool_batch() {
                        if self.last_runtime_context_hash.as_deref() != Some(ctx_hash.as_str()) {
                            self.continuation_messages.push(serde_json::json!({
                                "role": "user",
                                "layer": "runtime_context_delta",
                                "content": format!(
                                    "[RUNTIME CONTEXT UPDATE — DATA ONLY] {}",
                                    ctx_payload
                                ),
                            }));
                            self.last_runtime_context_hash = Some(ctx_hash);
                        }
                    }

                    // 4. 运行中 SteerInbox 纠偏消息尾追加（不强杀回合、不破前缀缓存）
                    for steer in self.steer_inbox.drain_all() {
                        self.continuation_messages.push(serde_json::json!({
                            "role": "user",
                            "layer": "user_steer",
                            "content": format!("[USER STEER UPDATE] {steer}"),
                        }));
                        self.store.record_internal_event(
                            "user_steer_applied",
                            serde_json::json!({ "roundIndex": round_index }),
                        );
                    }

                    // 5. L1 旧工具输出裁剪（>70%）+ L2 LLM 摘要压缩（>82%）
                    let mut assembled = self.assemble_messages();
                    let (est, pruned) = prune_old_tool_results_json_aware(
                        &mut assembled,
                        &tools,
                        &self.token_meter,
                        self.config.input_limit_tokens,
                    );
                    if pruned > 0 {
                        let base_len = self.frozen_base_messages.len();
                        self.continuation_messages = assembled[base_len..].to_vec();
                        self.store.record_internal_event(
                            "tool_results_pruned",
                            serde_json::json!({ "roundIndex": round_index, "prunedCount": pruned }),
                        );
                    }
                    if est
                        > self
                            .config
                            .input_limit_tokens
                            .saturating_mul(COMPACTION_TRIGGER_PCT)
                            / 100
                        && self.compaction_count < self.config.max_compactions
                        && (self.continuation_messages.len() >= 4
                            || self.frozen_base_messages.len() > 2)
                    {
                        if self.run_compaction("budget_threshold", round_index).await
                            == CoreCompactionOutcome::Cancelled
                        {
                            self.sink.emit(CoreTurnEvent::Cancelled);
                            return CoreTurnTerminal::Cancelled;
                        }
                    }
                }
            }
        }

        let err = CoreError::new("AG_CORE_MAX_ROUNDS", "达到最大工具循环轮次上限", false);
        self.sink.emit(CoreTurnEvent::Error(err.clone()));
        CoreTurnTerminal::Failed(err)
    }
}

/// 生产与无头模式共享的核心轮次驱动器：由 `ag::core::engine` 统一掌控轮次上限、
/// 轮间取消屏障与回合推进，经 `TurnPolicyPort` 委托宿主策略执行单轮。
pub async fn run_hosted_turn<P: TurnPolicyPort>(
    policy: &mut P,
    cancelled: &Arc<AtomicBool>,
) -> Result<CoreTurnTerminal, CoreError> {
    let max_rounds = policy.max_rounds();
    let mut round_index = 0usize;
    loop {
        policy.on_round_start(round_index);
        if round_index >= max_rounds {
            policy.on_max_rounds_reached(round_index, max_rounds).await?;
            return Ok(CoreTurnTerminal::Failed(CoreError::new(
                "AG_TOOL_LOOP_LIMIT",
                format!("本轮代理回合已达最大轮次上限（{max_rounds}），已安全中止"),
                false,
            )));
        }
        if cancelled.load(Ordering::Acquire) {
            policy.on_cancelled_between_rounds().await?;
            return Ok(CoreTurnTerminal::Cancelled);
        }
        match policy.execute_round(round_index).await? {
            CoreRoundFlow::Ended => {
                return Ok(CoreTurnTerminal::Completed {
                    stop_reason: "host_settled".to_string(),
                    rounds: round_index + 1,
                });
            }
            CoreRoundFlow::Continue => {
                round_index += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::core::ports::BoxFuture;

    struct ScriptedPolicy {
        max: usize,
        rounds_before_end: usize,
        executed: usize,
        hit_max: bool,
        hit_cancel: bool,
    }

    impl TurnPolicyPort for ScriptedPolicy {
        fn max_rounds(&self) -> usize {
            self.max
        }
        fn on_round_start(&mut self, _round_index: usize) {}
        fn on_max_rounds_reached<'a>(
            &'a mut self,
            _round_index: usize,
            _max_rounds: usize,
        ) -> BoxFuture<'a, Result<(), CoreError>> {
            self.hit_max = true;
            Box::pin(async { Ok(()) })
        }
        fn on_cancelled_between_rounds<'a>(&'a mut self) -> BoxFuture<'a, Result<(), CoreError>> {
            self.hit_cancel = true;
            Box::pin(async { Ok(()) })
        }
        fn execute_round<'a>(
            &'a mut self,
            _round_index: usize,
        ) -> BoxFuture<'a, Result<CoreRoundFlow, CoreError>> {
            self.executed += 1;
            let done = self.executed >= self.rounds_before_end;
            Box::pin(async move {
                Ok(if done {
                    CoreRoundFlow::Ended
                } else {
                    CoreRoundFlow::Continue
                })
            })
        }
    }

    #[test]
    fn run_hosted_turn_drives_rounds_max_limit_and_cancellation() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("current_thread runtime");
        rt.block_on(async {
        let cancelled = Arc::new(AtomicBool::new(false));
        let mut p1 = ScriptedPolicy {
            max: 5,
            rounds_before_end: 2,
            executed: 0,
            hit_max: false,
            hit_cancel: false,
        };
        let t1 = run_hosted_turn(&mut p1, &cancelled).await.unwrap();
        assert_eq!(
            t1,
            CoreTurnTerminal::Completed {
                stop_reason: "host_settled".to_string(),
                rounds: 2,
            }
        );
        assert_eq!(p1.executed, 2);

        let mut p2 = ScriptedPolicy {
            max: 2,
            rounds_before_end: 10,
            executed: 0,
            hit_max: false,
            hit_cancel: false,
        };
        let t2 = run_hosted_turn(&mut p2, &cancelled).await.unwrap();
        assert!(matches!(t2, CoreTurnTerminal::Failed(ref e) if e.code == "AG_TOOL_LOOP_LIMIT"));
        assert!(p2.hit_max);

        let cancelled_true = Arc::new(AtomicBool::new(true));
        let mut p3 = ScriptedPolicy {
            max: 5,
            rounds_before_end: 2,
            executed: 0,
            hit_max: false,
            hit_cancel: false,
        };
        let t3 = run_hosted_turn(&mut p3, &cancelled_true).await.unwrap();
        assert_eq!(t3, CoreTurnTerminal::Cancelled);
        assert!(p3.hit_cancel);
        assert_eq!(p3.executed, 0);
        });
    }

    struct DenyGate;
    impl GatePort for DenyGate {
        fn check_gate<'a>(
            &'a self,
            _attempt: usize,
        ) -> BoxFuture<'a, Result<CoreGateOutcome, CoreError>> {
            Box::pin(async {
                Ok(CoreGateOutcome::Denied(CoreError::new(
                    "AG_QUOTA_EXCEEDED",
                    "quota exhausted",
                    false,
                )))
            })
        }
    }

    struct PanicLlm;
    impl LlmPort for PanicLlm {
        fn invoke_round<'a>(
            &'a self,
            _request: CoreLlmRequest,
            _cancelled: Arc<AtomicBool>,
            _on_chunk: &'a mut (dyn FnMut(String) + Send),
        ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
            panic!("LLM must never be called when GatePort denies the round")
        }
    }

    struct NoopHost;
    impl ToolHostPort for NoopHost {
        fn tool_definitions(&self) -> serde_json::Value {
            serde_json::json!([])
        }
        fn is_concurrency_safe(&self, _tool_name: &str) -> bool {
            false
        }
        fn execute_tool<'a>(
            &'a self,
            call: &'a super::super::ports::CoreToolCall,
            _parsed_args: &'a serde_json::Value,
            _cancelled: Arc<AtomicBool>,
        ) -> BoxFuture<'a, super::super::ports::CoreToolOutcome> {
            let id = call.id.clone();
            let name = call.name.clone();
            Box::pin(async move {
                super::super::ports::CoreToolOutcome {
                    tool_call_id: id,
                    tool_name: name,
                    success: true,
                    content: "ok".to_string(),
                }
            })
        }
    }

    struct NoopStore;
    impl TurnStorePort for NoopStore {
        fn record_internal_event(&self, _kind: &str, _payload: serde_json::Value) {}
    }

    struct NoopSink;
    impl TurnSinkPort for NoopSink {
        fn emit(&self, _event: CoreTurnEvent) {}
    }

    #[test]
    fn core_engine_with_gate_denial_stops_before_calling_llm() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("current_thread runtime");
        rt.block_on(async {
            let llm = PanicLlm;
            let host = NoopHost;
            let store = NoopStore;
            let sink = NoopSink;
            let gate = DenyGate;
            let mut engine = CoreTurnEngine::new(
                &llm,
                &host,
                &store,
                &sink,
                CoreTurnConfig::default(),
                vec![serde_json::json!({"role": "user", "content": "hi"})],
                SteerInbox::default(),
                Arc::new(AtomicBool::new(false)),
            )
            .with_gate(&gate);
            let terminal = engine.run().await;
            assert!(
                matches!(terminal, CoreTurnTerminal::Failed(ref e) if e.code == "AG_QUOTA_EXCEEDED"),
                "expected AG_QUOTA_EXCEEDED, got {terminal:?}"
            );
        });
    }

    struct OverflowThenCancelLlm;
    impl LlmPort for OverflowThenCancelLlm {
        fn invoke_round<'a>(
            &'a self,
            request: CoreLlmRequest,
            _cancelled: Arc<AtomicBool>,
            _on_chunk: &'a mut (dyn FnMut(String) + Send),
        ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
            Box::pin(async move {
                if request.internal_compaction {
                    Ok(CoreLlmOutcome::Cancelled)
                } else {
                    Ok(CoreLlmOutcome::Failed {
                        error: CoreError::new("GW_CONTEXT_OVERFLOW", "context window exceeded", false),
                        visible_output_chars: 0,
                    })
                }
            })
        }
    }

    #[test]
    fn core_engine_compaction_cancellation_returns_cancelled_not_failed() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("current_thread runtime");
        rt.block_on(async {
            let llm = OverflowThenCancelLlm;
            let host = NoopHost;
            let store = NoopStore;
            let sink = NoopSink;
            let mut initial = vec![serde_json::json!({"role": "system", "content": "sys"})];
            for i in 0..8 {
                initial.push(serde_json::json!({
                    "role": if i % 2 == 0 { "user" } else { "assistant" },
                    "content": "x".repeat(900),
                }));
            }
            let mut engine = CoreTurnEngine::new(
                &llm,
                &host,
                &store,
                &sink,
                CoreTurnConfig::default(),
                initial,
                SteerInbox::default(),
                Arc::new(AtomicBool::new(false)),
            );
            let terminal = engine.run().await;
            assert_eq!(
                terminal,
                CoreTurnTerminal::Cancelled,
                "cancelled overflow compaction must settle as Cancelled, not Failed"
            );
        });
    }
}
