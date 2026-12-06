//! Phase 2 · 纯内核传输与协议韧性策略（重试、退避、Retry-After、长度截断与溢出识别）。
//!
//! 零 `tauri::`、零宿主耦合，同时被 `ag::core::engine` 与主仓 `ag::turn_tool_loop` 复用（单一真相源）。

use sha2::{Digest, Sha256};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

pub const MAX_TRANSIENT_RETRIES: u32 = 3;
pub const RETRY_INITIAL_DELAY_MS: u64 = 500;
pub const RETRY_MAX_DELAY_MS: u64 = 10_000;
pub const RETRY_AFTER_MAX_DELAY_MS: u64 = 30_000;

/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-095
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=TransientProviderFailureCodeAndRetryAfterMs | out=BoundedCancellableBackoffAndOverflowDecision | effect=memory | does_not=retryAfterVisibleOutputOrBypassCancellation | consumer=BR-AG-STATE-001
 */
pub fn is_transient_http_retryable(code: &str) -> bool {
    matches!(
        code,
        "AG_GW_HTTP_429"
            | "HTTP_429"
            | "AG_GW_HTTP_502"
            | "AG_GW_HTTP_503"
            | "AG_GW_HTTP_504"
            | "AG_GW_HTTP_529"
            | "HTTP_500"
            | "HTTP_502"
            | "HTTP_503"
            | "HTTP_504"
            | "HTTP_529"
    )
}

/// 上游以 400/422 拒绝本次 `max_tokens`（超过模型实际上限）时返回 true。
/// 这类拒绝可安全地用更小的预算重试：请求本身未被接受，没有副作用。
pub fn is_output_budget_rejection(code: &str, message: &str) -> bool {
    if !matches!(code, "HTTP_400" | "AG_GW_HTTP_400" | "HTTP_422" | "AG_GW_HTTP_422") {
        return false;
    }
    let lower = message.to_ascii_lowercase();
    if !(lower.contains("max_tokens")
        || lower.contains("max_output_tokens")
        || lower.contains("max_completion_tokens"))
    {
        return false;
    }
    [
        "too large",
        "maximum",
        "must be",
        "invalid",
        "exceed",
        "less than",
        "out of range",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

pub fn is_stream_length_truncation(code: &str, message: &str) -> bool {
    code == "AG_GW_STREAM_INCOMPLETE"
        && (message.contains("长度限制")
            || message.contains("length")
            || message.contains("max_tokens"))
}

pub fn is_context_window_exceeded_code_msg(code: &str, message: &str) -> bool {
    if matches!(code, "AG_PROMPT_BUDGET_EXCEEDED" | "GW_CONTEXT_OVERFLOW") {
        return true;
    }
    if !matches!(code, "HTTP_400" | "AG_GW_HTTP_400" | "HTTP_413" | "AG_GW_HTTP_413") {
        return false;
    }
    let lower = message.to_ascii_lowercase();
    lower.contains("context_length_exceeded")
        || lower.contains("maximum context length")
        || lower.contains("context window")
        || lower.contains("prompt is too long")
        || lower.contains("too many tokens")
        || lower.contains("exceeds the maximum number of tokens")
        || lower.contains("token count exceeds")
        || lower.contains("input is too long")
}

/// 判断单轮失败是否允许自动重试：仅在 `visible_output_chars == 0` 时允许，避免重复出字。
pub fn is_retryable_failure(
    code: &str,
    message: &str,
    retriable: bool,
    visible_output_chars: usize,
    attempt: u32,
) -> bool {
    if visible_output_chars != 0 {
        return false;
    }
    if is_stream_length_truncation(code, message) {
        return attempt < 2 && retriable;
    }
    // 预算被上游拒绝 → 允许两次回退（32k→16k→8k 之类），与长度截断的重试额度独立。
    if is_output_budget_rejection(code, message) {
        return attempt < 3;
    }
    if attempt > MAX_TRANSIENT_RETRIES {
        return false;
    }
    if is_transient_http_retryable(code) {
        return true;
    }
    matches!(
        code,
        "AG_GW_TIMEOUT" | "AG_GW_STREAM_TIMEOUT" | "AG_GW_STREAM_ERR" | "GW_STREAM_ERR"
    ) && retriable
}

/// 确定性 ±10% 抖动指数退避（500ms -> 1s -> 2s -> ... -> 上限 10s）。
pub fn compute_retry_backoff_ms(attempt: u32, turn_id: &str) -> u64 {
    let exp = attempt.saturating_sub(1).min(8);
    let base = RETRY_INITIAL_DELAY_MS
        .saturating_mul(1u64 << exp)
        .min(RETRY_MAX_DELAY_MS);
    let mut hasher = Sha256::new();
    hasher.update(format!("{turn_id}:{attempt}").as_bytes());
    let digest = format!("{:x}", hasher.finalize());
    let bucket = u16::from_str_radix(&digest[..4], 16).unwrap_or(32768) as f64 / 65535.0;
    let jitter = 0.9 + 0.2 * bucket;
    ((base as f64) * jitter)
        .round()
        .clamp(100.0, RETRY_MAX_DELAY_MS as f64) as u64
}

/// 合并本地退避与服务端 `Retry-After`，上限 30s。
pub fn compute_effective_retry_delay_ms(base_backoff_ms: u64, retry_after_ms: Option<u64>) -> u64 {
    base_backoff_ms
        .max(retry_after_ms.unwrap_or(0))
        .min(RETRY_AFTER_MAX_DELAY_MS)
}

/// 可取消退避等待：Tokio 运行时内走零线程开销的异步 `tokio::time::sleep`；
/// 仅在无 Tokio 运行时的纯内存回放测试中退回独立线程轮询。
pub async fn await_cancellable_backoff(delay_ms: u64, cancelled: &Arc<AtomicBool>) -> bool {
    if delay_ms == 0 {
        return !cancelled.load(Ordering::Acquire);
    }
    if tokio::runtime::Handle::try_current().is_ok() {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(delay_ms);
        loop {
            if cancelled.load(Ordering::Acquire) {
                return false;
            }
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                return true;
            }
            tokio::time::sleep(remaining.min(std::time::Duration::from_millis(25))).await;
        }
    }
    struct BackoffFuture {
        state: Arc<std::sync::Mutex<(Option<bool>, Option<std::task::Waker>)>>,
    }
    impl std::future::Future for BackoffFuture {
        type Output = bool;
        fn poll(
            self: std::pin::Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<bool> {
            let mut guard = self.state.lock().unwrap();
            if let Some(done) = guard.0 {
                return std::task::Poll::Ready(done);
            }
            guard.1 = Some(cx.waker().clone());
            std::task::Poll::Pending
        }
    }
    let state: Arc<std::sync::Mutex<(Option<bool>, Option<std::task::Waker>)>> =
        Arc::new(std::sync::Mutex::new((None, None)));
    let worker_state = state.clone();
    let cancelled = cancelled.clone();
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(delay_ms);
    std::thread::spawn(move || {
        let ok = loop {
            if cancelled.load(Ordering::Acquire) {
                break false;
            }
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() {
                break true;
            }
            std::thread::sleep(remaining.min(std::time::Duration::from_millis(25)));
        };
        let waker = {
            let mut guard = worker_state.lock().unwrap();
            guard.0 = Some(ok);
            guard.1.take()
        };
        if let Some(w) = waker {
            w.wake();
        }
    });
    BackoffFuture { state }.await
}
