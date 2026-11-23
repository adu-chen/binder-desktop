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
    CoreError, CoreLlmOutcome, CoreLlmRequest, CoreTurnEvent, LlmPort, ToolHostPort, TurnSinkPort,
    TurnStorePort,
};
use super::resilience::{
    await_cancellable_backoff, compute_effective_retry_delay_ms, compute_retry_backoff_ms,
    is_context_window_exceeded_code_msg, is_retryable_failure, is_stream_length_truncation,
};
use super::scheduler::execute_tool_batch;
use super::steer::SteerInbox;
use crate::ag::compaction::{
    apply_compaction_summary, build_compaction_plan, COMPACTION_TRIGGER_PCT,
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
            max_rounds: 24,
            max_compactions: 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreTurnTerminal {
    Completed { stop_reason: String, rounds: usize },
    Cancelled,
    Failed(CoreError),
}

/// 纯内核 L1 工具结果裁剪（JSON 感知，保护最后 4 条消息）。
pub fn prune_old_tool_results_json_aware(
    messages: &mut [serde_json::Value],
    tools: &serde_json::Value,
    meter: &TokenMeter,
    input_limit_tokens: usize,
) -> usize {
    let est = meter.estimate_tokens(messages, tools);
    if est <= input_limit_tokens.saturating_mul(70) / 100 {
        return 0;
    }
    const PRUNE_THRESHOLD: usize = 8_192;
    const PRUNE_HEAD: usize = 4_096;
    const PRUNE_TAIL: usize = 1_024;
    let prune_end = messages.len().saturating_sub(4);
    let mut pruned_count = 0usize;
    let truncate_str = |raw: &str| -> String {
        let len = raw.chars().count();
        let head: String = raw.chars().take(PRUNE_HEAD).collect();
        let tail: String = raw.chars().skip(len.saturating_sub(PRUNE_TAIL)).collect();
        let omitted = len.saturating_sub(PRUNE_HEAD + PRUNE_TAIL);
        format!("{head}\n\n[... 较早工具输出中间已裁剪 {omitted} 字符以释放上下文窗口 ...]\n\n{tail}")
    };
    for msg in &mut messages[..prune_end] {
        if msg["role"].as_str() != Some("tool") {
            continue;
        }
        if let Some(text) = msg["content"].as_str() {
            if text.chars().count() > PRUNE_THRESHOLD {
                if let Ok(mut parsed) = serde_json::from_str::<serde_json::Value>(text) {
                    if let Some(content) = parsed
                        .pointer("/toolResult/content")
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                    {
                        if content.chars().count() > PRUNE_HEAD + PRUNE_TAIL {
                            parsed["toolResult"]["content"] =
                                serde_json::json!(truncate_str(&content));
                            msg["content"] = serde_json::json!(parsed.to_string());
                            pruned_count += 1;
                            continue;
                        }
                    }
                }
                msg["content"] = serde_json::json!(truncate_str(text));
                pruned_count += 1;
            }
        }
    }
    pruned_count
}

pub struct CoreTurnEngine<'a, L: LlmPort, T: ToolHostPort, S: TurnStorePort, K: TurnSinkPort> {
    llm: &'a L,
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

    pub fn token_meter(&self) -> &TokenMeter {
        &self.token_meter
    }

    fn assemble_messages(&self) -> Vec<serde_json::Value> {
        let mut out = self.frozen_base_messages.clone();
        out.extend(self.continuation_messages.iter().cloned());
        out
    }

    async fn run_compaction(&mut self, trigger: &str, round_index: usize) -> bool {
        let Some(plan) = build_compaction_plan(
            &self.frozen_base_messages,
            &self.continuation_messages,
            self.config.input_limit_tokens,
        ) else {
            return false;
        };
        let req = CoreLlmRequest {
            turn_id: self.config.turn_id.clone(),
            round_index,
            messages: plan.compaction_messages,
            tools: serde_json::json!([]),
            internal_compaction: true,
        };
        let mut summary = String::new();
        let mut collect = |chunk: String| summary.push_str(&chunk);
        match self
            .llm
            .invoke_round(req, self.cancelled.clone(), &mut collect)
            .await
        {
            Ok(CoreLlmOutcome::Done { text, .. }) => {
                let final_summary = if summary.trim().is_empty() {
                    text
                } else {
                    summary
                };
                if final_summary.trim().is_empty() {
                    return false;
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
                true
            }
            _ => false,
        }
    }

    pub async fn run(&mut self) -> CoreTurnTerminal {
        let tools = self.host.tool_definitions();
        for round_index in 0..self.config.max_rounds {
            if self.cancelled.load(Ordering::Acquire) {
                self.sink.emit(CoreTurnEvent::Cancelled);
                return CoreTurnTerminal::Cancelled;
            }

            let mut active_messages = self.assemble_messages();
            let mut attempt = 0u32;

            let outcome = loop {
                if self.cancelled.load(Ordering::Acquire) {
                    break CoreLlmOutcome::Cancelled;
                }
                attempt += 1;
                let sent_chars = serialized_chars_len(&active_messages, &tools);
                let req = CoreLlmRequest {
                    turn_id: self.config.turn_id.clone(),
                    round_index,
                    messages: active_messages.clone(),
                    tools: tools.clone(),
                    internal_compaction: false,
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
                            }
                        }
                        break CoreLlmOutcome::Done {
                            stop_reason,
                            text,
                            usage: None,
                        };
                    }
                    CoreLlmOutcome::ToolCalls { calls, usage } => {
                        if let Some(u) = usage {
                            if let Some(pt) = u.prompt_tokens {
                                self.token_meter.record_provider_usage(
                                    pt,
                                    u.cache_read_tokens,
                                    u.cache_write_tokens,
                                    sent_chars,
                                );
                            }
                        }
                        break CoreLlmOutcome::ToolCalls { calls, usage: None };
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
                            if self.run_compaction("overflow_rescue", round_index).await {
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
                                    "role": "system",
                                    "content": "[LENGTH RETRY — DATA ONLY] 上一轮工具参数被截断，请拆小批次重试。"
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
                CoreLlmOutcome::Done { stop_reason, .. } => {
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
                CoreLlmOutcome::ToolCalls { calls, .. } => {
                    // 1. 记录 assistant(tool_calls) 到 continuation_messages（Append-Only）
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
                    self.continuation_messages.push(serde_json::json!({
                        "role": "assistant",
                        "tool_calls": tc_json,
                    }));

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
                    let pruned = prune_old_tool_results_json_aware(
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
                    let est = self.token_meter.estimate_tokens(&assembled, &tools);
                    if est
                        > self
                            .config
                            .input_limit_tokens
                            .saturating_mul(COMPACTION_TRIGGER_PCT)
                            / 100
                        && self.compaction_count < self.config.max_compactions
                        && self.continuation_messages.len() >= 4
                    {
                        let _ = self.run_compaction("budget_threshold", round_index).await;
                    }
                }
            }
        }

        let err = CoreError::new("AG_CORE_MAX_ROUNDS", "达到最大工具循环轮次上限", false);
        self.sink.emit(CoreTurnEvent::Error(err.clone()));
        CoreTurnTerminal::Failed(err)
    }
}
