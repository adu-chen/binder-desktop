//! Phase 3 · 无密钥确定性回放适配器（`JsonlReplayLlmAdapter`）与 6 类混沌故障注入测试网。
//!
//! 零 `tauri::`、零 SQLite、零网络端口绑定——纯内存毫秒级执行完整多轮 Agent 回归！

use super::ports::{
    BoxFuture, CoreError, CoreLlmOutcome, CoreLlmRequest, CoreToolCall, CoreToolOutcome,
    CoreTurnEvent, CoreUsage, LlmPort, ToolHostPort, TurnSinkPort, TurnStorePort,
};
use std::collections::VecDeque;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

/// 录制回放 / 混沌测试用 `LlmPort` 实现：
/// - 支持从 Binder 调试日志 `model-io.jsonl` 直接解析响应帧回放；
/// - 也支持直接脚本化注入 429 + `Retry-After`、上下文溢出、坏 JSON、长文本等故障。
/**
 * @GOV
 * codes:    BR-AG-VERIFY-001-RB-AG-AG-TURN-099
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-VERIFY-001
 * term_ref: TERM-AG-001
 * boundary: in=RecordedModelIoJsonlOrScriptedFaults | out=DeterministicInMemoryLlmReplayAdapter | effect=memory | does_not=performNetworkIoOrTouchUserWorkspace | consumer=BR-AG-VERIFY-001
 */
pub struct JsonlReplayLlmAdapter {
    scripted: Mutex<VecDeque<CoreLlmOutcome>>,
    recorded_requests: Mutex<Vec<CoreLlmRequest>>,
}

impl JsonlReplayLlmAdapter {
    pub fn from_outcomes(outcomes: Vec<CoreLlmOutcome>) -> Self {
        Self {
            scripted: Mutex::new(outcomes.into()),
            recorded_requests: Mutex::new(Vec::new()),
        }
    }

    /// 直接从 Binder `model-io.jsonl` 文本解析 `response_event` 行构造回放队列。
    pub fn from_model_io_jsonl(jsonl: &str) -> Self {
        let mut outcomes = Vec::new();
        let mut pending_text = String::new();
        for line in jsonl.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(entry) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };
            if entry["phase"].as_str() != Some("response_event") {
                continue;
            }
            let event = entry.pointer("/details/event").and_then(|v| v.as_str());
            let resp = entry.pointer("/details/response");
            match event {
                Some("chunk") => {
                    if let Some(t) = resp.and_then(|r| r["text"].as_str()) {
                        pending_text.push_str(t);
                    }
                }
                Some("tool_calls") => {
                    pending_text.clear();
                    if let Some(arr) = resp.and_then(|r| r["tool_calls"].as_array()) {
                        let calls = arr
                            .iter()
                            .filter_map(|c| {
                                Some(CoreToolCall {
                                    id: c["id"].as_str()?.to_string(),
                                    name: c["name"].as_str()?.to_string(),
                                    arguments: c["arguments"].as_str()?.to_string(),
                                })
                            })
                            .collect();
                        outcomes.push(CoreLlmOutcome::ToolCalls {
                            calls,
                            usage: None,
                            reasoning_state: None,
                        });
                    }
                }
                Some("done") => {
                    let stop_reason = resp
                        .and_then(|r| r["stop_reason"].as_str())
                        .unwrap_or("stop")
                        .to_string();
                    let usage = resp
                        .and_then(|r| r.pointer("/completion_observation/usage"))
                        .and_then(|u| {
                            Some(CoreUsage {
                                prompt_tokens: u["promptTokens"].as_u64().map(|v| v as usize),
                                completion_tokens: u["completionTokens"]
                                    .as_u64()
                                    .map(|v| v as usize),
                                cache_read_tokens: u["cacheReadTokens"]
                                    .as_u64()
                                    .map(|v| v as usize),
                                cache_write_tokens: u["cacheWriteTokens"]
                                    .as_u64()
                                    .map(|v| v as usize),
                            })
                        });
                    outcomes.push(CoreLlmOutcome::Done {
                        stop_reason,
                        text: std::mem::take(&mut pending_text),
                        usage,
                    });
                }
                Some("error") => {
                    pending_text.clear();
                    let code = resp
                        .and_then(|r| r["code"].as_str())
                        .unwrap_or("AG_GW_ERROR")
                        .to_string();
                    let retriable = resp
                        .and_then(|r| r["retriable"].as_bool())
                        .unwrap_or(false);
                    outcomes.push(CoreLlmOutcome::Failed {
                        error: CoreError::new(code, "replayed error", retriable),
                        visible_output_chars: 0,
                    });
                }
                _ => {}
            }
        }
        Self::from_outcomes(outcomes)
    }

    pub fn recorded_requests(&self) -> Vec<CoreLlmRequest> {
        self.recorded_requests
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }
}

impl LlmPort for JsonlReplayLlmAdapter {
    fn invoke_round<'a>(
        &'a self,
        request: CoreLlmRequest,
        cancelled: Arc<AtomicBool>,
        on_chunk: &'a mut (dyn FnMut(String) + Send),
    ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
        Box::pin(async move {
            if cancelled.load(Ordering::Acquire) {
                return Ok(CoreLlmOutcome::Cancelled);
            }
            if let Ok(mut guard) = self.recorded_requests.lock() {
                guard.push(request);
            }
            let next = self
                .scripted
                .lock()
                .ok()
                .and_then(|mut q| q.pop_front())
                .unwrap_or_else(|| CoreLlmOutcome::Failed {
                    error: CoreError::new("REPLAY_EXHAUSTED", "replay queue exhausted", false),
                    visible_output_chars: 0,
                });
            if let CoreLlmOutcome::Done { ref text, .. } = next {
                if !text.is_empty() {
                    on_chunk(text.clone());
                }
            }
            Ok(next)
        })
    }
}

#[derive(Default)]
pub struct InMemoryTurnStore {
    pub events: Mutex<Vec<(String, serde_json::Value)>>,
}

impl TurnStorePort for InMemoryTurnStore {
    fn record_internal_event(&self, kind: &str, payload: serde_json::Value) {
        if let Ok(mut g) = self.events.lock() {
            g.push((kind.to_string(), payload));
        }
    }
}

#[derive(Default)]
pub struct VecEventSink {
    pub events: Mutex<Vec<CoreTurnEvent>>,
}

impl TurnSinkPort for VecEventSink {
    fn emit(&self, event: CoreTurnEvent) {
        if let Ok(mut g) = self.events.lock() {
            g.push(event);
        }
    }
}

pub struct InMemoryToolHost {
    pub read_only_tools: Vec<String>,
    pub executed_order: Mutex<Vec<String>>,
    pub tool_delay_ms: u64,
    pub tool_payload_size: usize,
}

impl Default for InMemoryToolHost {
    fn default() -> Self {
        Self {
            read_only_tools: vec![
                "read_doc".into(),
                "search_text".into(),
                "list_docs".into(),
                "workspace_glob".into(),
            ],
            executed_order: Mutex::new(Vec::new()),
            tool_delay_ms: 0,
            tool_payload_size: 64,
        }
    }
}

impl ToolHostPort for InMemoryToolHost {
    fn tool_definitions(&self) -> serde_json::Value {
        serde_json::json!([
            {"type": "function", "function": {"name": "read_doc"}},
            {"type": "function", "function": {"name": "search_text"}},
            {"type": "function", "function": {"name": "propose_edit"}}
        ])
    }

    fn is_concurrency_safe(&self, tool_name: &str) -> bool {
        self.read_only_tools.iter().any(|t| t == tool_name)
    }

    fn execute_tool<'a>(
        &'a self,
        call: &'a CoreToolCall,
        _parsed_args: &'a serde_json::Value,
        _cancelled: Arc<AtomicBool>,
    ) -> BoxFuture<'a, CoreToolOutcome> {
        Box::pin(async move {
            if self.tool_delay_ms > 0 {
                let cancelled = Arc::new(AtomicBool::new(false));
                let _ = crate::ag::core::resilience::await_cancellable_backoff(
                    self.tool_delay_ms,
                    &cancelled,
                )
                .await;
            }
            if let Ok(mut g) = self.executed_order.lock() {
                g.push(call.id.clone());
            }
            let body = "X".repeat(self.tool_payload_size);
            CoreToolOutcome {
                tool_call_id: call.id.clone(),
                tool_name: call.name.clone(),
                success: true,
                content: serde_json::json!({
                    "toolResult": { "content": format!("OK:{}:{body}", call.id) }
                })
                .to_string(),
            }
        })
    }
}

#[cfg(test)]
mod chaos_tests {
    use super::*;
    use crate::ag::core::engine::{CoreTurnConfig, CoreTurnEngine, CoreTurnTerminal};
    use crate::ag::core::steer::SteerInbox;

    /// 零依赖纯 `std` Future 执行器（用于 Headless 混沌测试，完全不碰 Tauri/Tokio）。
    fn block_on<F: std::future::Future>(mut fut: F) -> F::Output {
        struct ThreadWake(std::thread::Thread);
        impl std::task::Wake for ThreadWake {
            fn wake(self: Arc<Self>) {
                self.0.unpark();
            }
            fn wake_by_ref(self: &Arc<Self>) {
                self.0.unpark();
            }
        }
        let waker = std::task::Waker::from(Arc::new(ThreadWake(std::thread::current())));
        let mut cx = std::task::Context::from_waker(&waker);
        let mut fut = unsafe { std::pin::Pin::new_unchecked(&mut fut) };
        loop {
            match fut.as_mut().poll(&mut cx) {
                std::task::Poll::Ready(val) => return val,
                std::task::Poll::Pending => std::thread::park(),
            }
        }
    }

    fn base_messages() -> Vec<serde_json::Value> {
        vec![
            serde_json::json!({"role": "system", "content": "STATIC_SYSTEM_PROMPT"}),
            serde_json::json!({"role": "user", "content": "请分析并润色工作区文档"}),
        ]
    }

    #[test]
    fn chaos_1_transient_429_with_retry_after_recovers_on_attempt_3() {
        let llm = JsonlReplayLlmAdapter::from_outcomes(vec![
            CoreLlmOutcome::Failed {
                error: CoreError::new("AG_GW_HTTP_429", "rate limit", true)
                    .with_retry_after(Some(20)),
                visible_output_chars: 0,
            },
            CoreLlmOutcome::Failed {
                error: CoreError::new("HTTP_503", "upstream busy", true),
                visible_output_chars: 0,
            },
            CoreLlmOutcome::Done {
                stop_reason: "stop".into(),
                text: "第 3 次重试成功完成".into(),
                usage: Some(CoreUsage {
                    prompt_tokens: Some(1_200),
                    completion_tokens: Some(30),
                    cache_read_tokens: Some(1_000),
                    cache_write_tokens: Some(200),
                }),
            },
        ]);
        let host = InMemoryToolHost::default();
        let store = InMemoryTurnStore::default();
        let sink = VecEventSink::default();
        let mut engine = CoreTurnEngine::new(
            &llm,
            &host,
            &store,
            &sink,
            CoreTurnConfig::default(),
            base_messages(),
            SteerInbox::default(),
            Arc::new(AtomicBool::new(false)),
        );
        let terminal = block_on(engine.run());
        assert_eq!(
            terminal,
            CoreTurnTerminal::Completed {
                stop_reason: "stop".into(),
                rounds: 1,
            }
        );
        assert_eq!(engine.token_meter().last_prompt_tokens(), Some(1_200));
        assert_eq!(engine.token_meter().last_cache_read_tokens(), Some(1_000));
        let retries = store
            .events
            .lock()
            .unwrap()
            .iter()
            .filter(|(k, _)| k == "attempt_retry")
            .count();
        assert_eq!(retries, 2);
    }

    #[test]
    fn chaos_2_cancel_during_retry_backoff_exits_immediately() {
        let llm = JsonlReplayLlmAdapter::from_outcomes(vec![CoreLlmOutcome::Failed {
            error: CoreError::new("AG_GW_HTTP_429", "rate limit", true)
                .with_retry_after(Some(8_000)),
            visible_output_chars: 0,
        }]);
        let host = InMemoryToolHost::default();
        let store = InMemoryTurnStore::default();
        let sink = VecEventSink::default();
        let cancelled = Arc::new(AtomicBool::new(false));
        let trigger = cancelled.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(60));
            trigger.store(true, Ordering::Release);
        });
        let started = std::time::Instant::now();
        let mut engine = CoreTurnEngine::new(
            &llm,
            &host,
            &store,
            &sink,
            CoreTurnConfig::default(),
            base_messages(),
            SteerInbox::default(),
            cancelled,
        );
        let terminal = block_on(engine.run());
        assert_eq!(terminal, CoreTurnTerminal::Cancelled);
        assert!(
            started.elapsed() < std::time::Duration::from_millis(500),
            "退避期取消必须在 <500ms 内退出"
        );
    }

    #[test]
    fn chaos_3_mixed_read_write_batch_parallel_reads_and_write_barrier_order() {
        let llm = JsonlReplayLlmAdapter::from_outcomes(vec![
            CoreLlmOutcome::ToolCalls {
                calls: vec![
                    CoreToolCall {
                        id: "r1".into(),
                        name: "read_doc".into(),
                        arguments: r#"{"path":"a.md"}"#.into(),
                    },
                    CoreToolCall {
                        id: "r2".into(),
                        name: "search_text".into(),
                        arguments: r#"{"query":"关键"}"#.into(),
                    },
                    CoreToolCall {
                        id: "w1".into(),
                        name: "propose_edit".into(),
                        arguments: r#"{"path":"a.md"}"#.into(),
                    },
                    CoreToolCall {
                        id: "r3".into(),
                        name: "read_doc".into(),
                        arguments: r#"{"path":"b.md"}"#.into(),
                    },
                ],
                usage: None,
                reasoning_state: None,
            },
            CoreLlmOutcome::Done {
                stop_reason: "stop".into(),
                text: "混合读写批次已按屏障顺序完成".into(),
                usage: None,
            },
        ]);
        let host = InMemoryToolHost {
            tool_delay_ms: 15,
            ..Default::default()
        };
        let store = InMemoryTurnStore::default();
        let sink = VecEventSink::default();
        let mut engine = CoreTurnEngine::new(
            &llm,
            &host,
            &store,
            &sink,
            CoreTurnConfig::default(),
            base_messages(),
            SteerInbox::default(),
            Arc::new(AtomicBool::new(false)),
        );
        let terminal = block_on(engine.run());
        assert_eq!(
            terminal,
            CoreTurnTerminal::Completed {
                stop_reason: "stop".into(),
                rounds: 2,
            }
        );
        // 结算事件必须严格按模型原序 r1 -> r2 -> w1 -> r3
        let finished_ids: Vec<String> = sink
            .events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|ev| match ev {
                CoreTurnEvent::ToolFinished { tool_call_id, .. } => Some(tool_call_id.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(finished_ids, vec!["r1", "r2", "w1", "r3"]);
        // 实际执行顺序：w1 必须在 r1/r2 之后且在 r3 之前（写屏障）
        let exec = host.executed_order.lock().unwrap().clone();
        let w1_pos = exec.iter().position(|id| id == "w1").unwrap();
        let r3_pos = exec.iter().position(|id| id == "r3").unwrap();
        assert_eq!(w1_pos, 2);
        assert_eq!(r3_pos, 3);
    }

    #[test]
    fn chaos_4_bad_json_tool_args_self_heals_without_freezing_tools() {
        let llm = JsonlReplayLlmAdapter::from_outcomes(vec![
            CoreLlmOutcome::ToolCalls {
                calls: vec![CoreToolCall {
                    id: "bad-1".into(),
                    name: "propose_edit".into(),
                    arguments: "{\"path\":\"a.md\",\"text\":\"未闭合引号".into(),
                }],
                usage: None,
                reasoning_state: None,
            },
            CoreLlmOutcome::ToolCalls {
                calls: vec![CoreToolCall {
                    id: "good-2".into(),
                    name: "propose_edit".into(),
                    arguments: r#"{"path":"a.md","text":"拆批后合法 JSON"}"#.into(),
                }],
                usage: None,
                reasoning_state: None,
            },
            CoreLlmOutcome::Done {
                stop_reason: "stop".into(),
                text: "已分块自愈完成".into(),
                usage: None,
            },
        ]);
        let host = InMemoryToolHost::default();
        let store = InMemoryTurnStore::default();
        let sink = VecEventSink::default();
        let mut engine = CoreTurnEngine::new(
            &llm,
            &host,
            &store,
            &sink,
            CoreTurnConfig::default(),
            base_messages(),
            SteerInbox::default(),
            Arc::new(AtomicBool::new(false)),
        );
        let terminal = block_on(engine.run());
        assert_eq!(
            terminal,
            CoreTurnTerminal::Completed {
                stop_reason: "stop".into(),
                rounds: 3,
            }
        );
        let reqs = llm.recorded_requests();
        assert_eq!(reqs.len(), 3);
        // 第 2 轮工具清单绝不能被冻结为 0
        assert!(!reqs[1].tools.as_array().unwrap().is_empty());
        assert!(reqs[1].messages.last().unwrap()["content"]
            .as_str()
            .unwrap()
            .contains("AG_TOOL_ARGUMENTS_INVALID"));
    }

    #[test]
    fn chaos_5_70pct_prune_and_82pct_llm_compaction_and_overflow_rescue() {
        let llm = JsonlReplayLlmAdapter::from_outcomes(vec![
            // r1: 工具调用
            CoreLlmOutcome::ToolCalls {
                calls: vec![CoreToolCall {
                    id: "c1".into(),
                    name: "read_doc".into(),
                    arguments: r#"{"path":"a.md"}"#.into(),
                }],
                usage: Some(CoreUsage {
                    prompt_tokens: Some(2_000),
                    ..Default::default()
                }),
                reasoning_state: None,
            },
            // r2: 工具调用（10K 返回值将锚定水位推过 82%，自动触发 budget_threshold 压缩）
            CoreLlmOutcome::ToolCalls {
                calls: vec![CoreToolCall {
                    id: "c2".into(),
                    name: "read_doc".into(),
                    arguments: r#"{"path":"b.md"}"#.into(),
                }],
                usage: Some(CoreUsage {
                    prompt_tokens: Some(4_500),
                    ..Default::default()
                }),
                reasoning_state: None,
            },
            // 自动压缩（budget_threshold）内部无工具 LLM 摘要回复
            CoreLlmOutcome::Done {
                stop_reason: "stop".into(),
                text: "1. 【写作目标】：润色工作区文档\n2. 【涉及文档】：a.md, b.md".into(),
                usage: None,
            },
            // r3: 再做一轮工具调用，使 continuation 积累到 >=4 条
            CoreLlmOutcome::ToolCalls {
                calls: vec![CoreToolCall {
                    id: "c3".into(),
                    name: "read_doc".into(),
                    arguments: r#"{"path":"c.md"}"#.into(),
                }],
                usage: Some(CoreUsage {
                    prompt_tokens: Some(3_000),
                    ..Default::default()
                }),
                reasoning_state: None,
            },
            // r4: 模拟上游返回上下文窗口溢出错误，触发 overflow_rescue 自动救场
            CoreLlmOutcome::Failed {
                error: CoreError::new(
                    "HTTP_400",
                    "maximum context length exceeded (context_length_exceeded)",
                    false,
                ),
                visible_output_chars: 0,
            },
            // 溢出救场（overflow_rescue）内部无工具 LLM 摘要回复
            CoreLlmOutcome::Done {
                stop_reason: "stop".into(),
                text: "1. 【写作目标】：润色工作区文档\n2. 【涉及文档】：a.md, b.md, c.md".into(),
                usage: None,
            },
            // 溢出救场后重试成功
            CoreLlmOutcome::Done {
                stop_reason: "stop".into(),
                text: "阈值压缩 + 溢出救场全部顺利完成".into(),
                usage: None,
            },
        ]);
        let host = InMemoryToolHost {
            tool_payload_size: 10_000,
            ..Default::default()
        };
        let store = InMemoryTurnStore::default();
        let sink = VecEventSink::default();
        let mut engine = CoreTurnEngine::new(
            &llm,
            &host,
            &store,
            &sink,
            CoreTurnConfig {
                turn_id: "chaos-5".into(),
                input_limit_tokens: 10_000,
                max_rounds: 8,
                max_compactions: 3,
            },
            base_messages(),
            SteerInbox::default(),
            Arc::new(AtomicBool::new(false)),
        );
        let terminal = block_on(engine.run());
        assert_eq!(
            terminal,
            CoreTurnTerminal::Completed {
                stop_reason: "stop".into(),
                rounds: 4,
            }
        );
        let events = store.events.lock().unwrap();
        assert!(events
            .iter()
            .any(|(k, v)| k == "context_compacted" && v["trigger"] == "budget_threshold"));
        assert!(events
            .iter()
            .any(|(k, v)| k == "context_compacted" && v["trigger"] == "overflow_rescue"));
        assert!(events.iter().any(|(k, _)| k == "context_overflow_rescued"));
    }

    #[test]
    fn chaos_6_mid_turn_steer_inbox_injects_without_breaking_prefix_and_jsonl_replay() {
        // 验证 1: model-io.jsonl 原生解析回放
        let sample_jsonl = concat!(
            r#"{"phase":"response_event","details":{"event":"tool_calls","response":{"tool_calls":[{"id":"j1","name":"read_doc","arguments":"{\"path\":\"a.md\"}"}]}}}"#,
            "\n",
            r#"{"phase":"response_event","details":{"event":"chunk","response":{"text":"已按你的纠偏保留第三段表格。"}}}"#,
            "\n",
            r#"{"phase":"response_event","details":{"event":"done","response":{"stop_reason":"stop","completion_observation":{"usage":{"promptTokens":3200,"cacheReadTokens":2900}}}}}"#,
            "\n"
        );
        let llm = JsonlReplayLlmAdapter::from_model_io_jsonl(sample_jsonl);
        let host = InMemoryToolHost::default();
        let store = InMemoryTurnStore::default();
        let sink = VecEventSink::default();
        let steer = SteerInbox::default();
        // 模拟用户在工具执行期间推入运行中纠偏
        steer.push("第三段数据表格请保持原样不要改动");
        let mut engine = CoreTurnEngine::new(
            &llm,
            &host,
            &store,
            &sink,
            CoreTurnConfig::default(),
            base_messages(),
            steer,
            Arc::new(AtomicBool::new(false)),
        );
        let terminal = block_on(engine.run());
        assert_eq!(
            terminal,
            CoreTurnTerminal::Completed {
                stop_reason: "stop".into(),
                rounds: 2,
            }
        );
        let reqs = llm.recorded_requests();
        assert_eq!(reqs.len(), 2);
        // 前缀 msgs[0..2] 字节级完全不变（保护 KV-Cache）
        assert_eq!(reqs[0].messages[0], reqs[1].messages[0]);
        assert_eq!(reqs[0].messages[1], reqs[1].messages[1]);
        // 尾部追加了 USER STEER UPDATE
        assert!(reqs[1].messages.last().unwrap()["content"]
            .as_str()
            .unwrap()
            .contains("第三段数据表格请保持原样不要改动"));
        assert_eq!(engine.token_meter().last_cache_read_tokens(), Some(2_900));
    }
}
