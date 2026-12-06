//! Phase 2 · 六边形纯内核 4 大 Trait 端口定义（Ports）。
//!
//! 硬性约束：本目录（`ag/core/`）严禁出现任何 `tauri::`、`crate::de`、`crate::ed`、
//! `crate::ws`、`crate::doc`、`rusqlite`、`reqwest` 依赖。

use std::future::Future;
use std::pin::Pin;
use std::sync::{atomic::AtomicBool, Arc};

/**
 * @GOV
 * codes:    BR-AG-STATE-001-API-AG-AG-TURN-094
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=CoreLlmToolStoreSinkPolicyPortContracts | out=HostAdapterTraitInterfaces | effect=none | does_not=bindConcreteGatewayDatabaseOrUiChannel | consumer=BR-AG-STATE-001
 */
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// 内核标准工具调用结构（解耦 `GwToolCall`）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoreToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

/// 内核标准模型用量回报（用于 `TokenMeter` 真实锚定）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CoreUsage {
    pub prompt_tokens: Option<usize>,
    pub completion_tokens: Option<usize>,
    pub cache_read_tokens: Option<usize>,
    pub cache_write_tokens: Option<usize>,
}

/// 内核标准错误结构（携带可选 `retry_after_ms` 与 `reauth_required`）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoreError {
    pub code: String,
    pub message: String,
    pub retriable: bool,
    pub retry_after_ms: Option<u64>,
    pub reauth_required: bool,
}

impl CoreError {
    pub fn new(code: impl Into<String>, message: impl Into<String>, retriable: bool) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            retriable,
            retry_after_ms: None,
            reauth_required: false,
        }
    }

    pub fn with_retry_after(mut self, ms: Option<u64>) -> Self {
        self.retry_after_ms = ms;
        self
    }

    pub fn with_reauth_required(mut self, reauth_required: bool) -> Self {
        self.reauth_required = reauth_required;
        self
    }
}

/// 发给 `LlmPort` 的单轮标准请求。
#[derive(Debug, Clone, Default)]
pub struct CoreLlmRequest {
    pub turn_id: String,
    pub round_index: usize,
    pub messages: Vec<serde_json::Value>,
    pub tools: serde_json::Value,
    pub internal_compaction: bool,
    /// 单轮 `max_tokens` 覆盖；`None` 表示按模型容量策略取默认值。
    /// 仅用于长度截断后的有界重试预算，不改变 Gate、grant 或副作用语义。
    pub max_tokens: Option<usize>,
}

/// `LlmPort` 单轮返回结果。
#[derive(Debug, Clone)]
pub enum CoreLlmOutcome {
    Done {
        stop_reason: String,
        text: String,
        usage: Option<CoreUsage>,
    },
    ToolCalls {
        calls: Vec<CoreToolCall>,
        usage: Option<CoreUsage>,
        reasoning_state: Option<serde_json::Value>,
    },
    Failed {
        error: CoreError,
        visible_output_chars: usize,
    },
    Cancelled,
}

/// 单个工具在宿主侧执行后的标准结果。
#[derive(Debug, Clone)]
pub struct CoreToolOutcome {
    pub tool_call_id: String,
    pub tool_name: String,
    pub success: bool,
    pub content: String,
}

/// 内核向 UI / 观察者输出的纯事件（不绑定任何 Tauri Channel）。
#[derive(Debug, Clone, PartialEq)]
pub enum CoreTurnEvent {
    Chunk(String),
    Thinking(String),
    ToolStarted {
        tool_call_id: String,
        tool_name: String,
    },
    ToolFinished {
        tool_call_id: String,
        tool_name: String,
        success: bool,
    },
    RetryScheduled {
        round_index: usize,
        attempt: u32,
        code: String,
        delay_ms: u64,
    },
    Compacted {
        trigger: String,
        summarized_count: usize,
    },
    Done {
        stop_reason: String,
    },
    Cancelled,
    Error(CoreError),
}

/// 端口 1：模型传输端口（生产实现：`AiGatewayLlmAdapter`；测试实现：`JsonlReplayLlmAdapter`）。
pub trait LlmPort: Send + Sync {
    fn invoke_round<'a>(
        &'a self,
        request: CoreLlmRequest,
        cancelled: Arc<AtomicBool>,
        on_chunk: &'a mut (dyn FnMut(String) + Send),
    ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>>;

    /// 带可中止流回调与观测事件回调的完整传输入口（供生产主对话流与压缩共享同一 `LlmPort` 通道）。
    fn invoke_round_with_observer<'a>(
        &'a self,
        request: CoreLlmRequest,
        cancelled: Arc<AtomicBool>,
        on_chunk: &'a mut (dyn FnMut(String) -> Result<(), CoreError> + Send),
        _on_observe: &'a mut (dyn FnMut(&str, serde_json::Value) -> Result<(), CoreError> + Send),
    ) -> BoxFuture<'a, Result<CoreLlmOutcome, CoreError>> {
        Box::pin(async move {
            let mut chunk_err: Option<CoreError> = None;
            let mut fwd = |chunk: String| {
                if chunk_err.is_none() {
                    if let Err(err) = on_chunk(chunk) {
                        chunk_err = Some(err);
                    }
                }
            };
            let res = self.invoke_round(request, cancelled, &mut fwd).await;
            if let Some(err) = chunk_err {
                return Err(err);
            }
            res
        })
    }
}

/// 门禁裁决结果（解耦 `ent::gateway::GateDecision`）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreGateOutcome {
    Passed,
    Denied(CoreError),
    Cancelled,
}

/// 端口 1b：服务端门禁端口（生产实现：`BinderGateAdapter`；测试可注入恒过/拒绝桩）。
pub trait GatePort: Send + Sync {
    fn check_gate<'a>(&'a self, attempt: usize) -> BoxFuture<'a, Result<CoreGateOutcome, CoreError>>;
}

/// 端口 2：宿主工具与运行态上下文端口（生产实现：`BinderWorkspaceToolHost`；测试实现：`InMemoryToolHost`）。
pub trait ToolHostPort: Send + Sync {
    fn tool_definitions(&self) -> serde_json::Value;

    /// Fail-Closed：仅确定无副作用的只读工具返回 true。
    fn is_concurrency_safe(&self, tool_name: &str) -> bool;

    fn execute_tool<'a>(
        &'a self,
        call: &'a CoreToolCall,
        parsed_args: &'a serde_json::Value,
        cancelled: Arc<AtomicBool>,
    ) -> BoxFuture<'a, CoreToolOutcome>;

    /// 工具批次结算后的宿主钩子（如刷新编辑态快照、返回变化后的运行态指纹与摘要）。
    fn after_tool_batch(&self) -> Option<(String, serde_json::Value)> {
        None
    }
}

/// 端口 3：回合事件与检查点存储端口（生产实现：`SqliteTurnStore`；测试实现：`InMemoryTurnStore`）。
pub trait TurnStorePort: Send + Sync {
    fn record_internal_event(&self, kind: &str, payload: serde_json::Value);
}

/// 端口 4：UI 事件输出端口（生产实现：`BinderTurnSinkAdapter`；测试实现：`VecEventSink`）。
pub trait TurnSinkPort: Send + Sync {
    fn emit(&self, event: CoreTurnEvent);
}

/// 单轮宿主策略执行结果（由 `CoreTurnEngine::run_hosted_turn` 驱动循环）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreRoundFlow {
    Continue,
    Ended,
}

/// 端口 5：宿主回合策略端口（生产实现：`BinderTurnPolicyAdapter`）。
/// 将宿主特有的状态机广播、权限重算、澄清/裁决停靠与协议纠偏封装在端口后，
/// 由 `ag::core::engine::run_hosted_turn` 统一掌控轮次上限、取消屏障与循环推进。
pub trait TurnPolicyPort {
    fn max_rounds(&self) -> usize;
    fn on_round_start(&mut self, round_index: usize);
    fn on_max_rounds_reached<'a>(
        &'a mut self,
        round_index: usize,
        max_rounds: usize,
    ) -> BoxFuture<'a, Result<(), CoreError>>;
    fn on_cancelled_between_rounds<'a>(&'a mut self) -> BoxFuture<'a, Result<(), CoreError>>;
    fn execute_round<'a>(
        &'a mut self,
        round_index: usize,
    ) -> BoxFuture<'a, Result<CoreRoundFlow, CoreError>>;
}
