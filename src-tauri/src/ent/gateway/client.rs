//! 超时预算、HTTP 连接池、网关错误归一、Retry-After。
use super::*;
use crate::ipc::IpcError;

pub(crate) const GATE_REQUEST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(15);
pub(crate) const ASSIST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(45);
pub(crate) const ASSIST_IDLE_DEADLINE: std::time::Duration = std::time::Duration::from_secs(20);
// A long but active reasoning stream must not be confused with a stalled connection. The
// idle deadline is refreshed by content-free progress frames; the whole round remains bounded.
pub(crate) fn model_deadlines(provider: &str, model: &str) -> (std::time::Duration, std::time::Duration) {
    let capacity = crate::ag::prompt_runtime::model_capacity(provider, model);
    // One frozen model policy drives both output allowance and bounded deadlines.
    (
        std::time::Duration::from_secs(capacity.round_deadline_secs),
        std::time::Duration::from_secs(capacity.stream_idle_deadline_secs),
    )
}

#[cfg(any(test, debug_assertions))]
thread_local! {
    static TEST_GATEWAY_DEADLINE: std::cell::Cell<Option<std::time::Duration>> = const { std::cell::Cell::new(None) };
    static TEST_GATEWAY_IDLE_DEADLINE: std::cell::Cell<Option<std::time::Duration>> = const { std::cell::Cell::new(None) };
}

pub(crate) fn gateway_deadline(default: std::time::Duration) -> std::time::Duration {
    #[cfg(any(test, debug_assertions))]
    if let Some(deadline) = TEST_GATEWAY_DEADLINE.with(std::cell::Cell::get) {
        return deadline;
    }
    default
}

pub(crate) fn gateway_idle_deadline(default: std::time::Duration) -> std::time::Duration {
    #[cfg(any(test, debug_assertions))]
    if let Some(deadline) = TEST_GATEWAY_IDLE_DEADLINE.with(std::cell::Cell::get) {
        return deadline;
    }
    gateway_deadline(default)
}

#[cfg(test)]
pub(crate) async fn with_test_gateway_deadline<F: std::future::Future>(
    deadline: std::time::Duration,
    future: F,
) -> F::Output {
    struct Restore(Option<std::time::Duration>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_GATEWAY_DEADLINE.with(|slot| slot.set(self.0));
        }
    }
    futures_util::pin_mut!(future);
    futures_util::future::poll_fn(|cx| {
        let previous = TEST_GATEWAY_DEADLINE.with(|slot| slot.replace(Some(deadline)));
        let _restore = Restore(previous);
        future.as_mut().poll(cx)
    })
    .await
}

#[cfg(test)]
pub(crate) async fn with_test_gateway_idle_deadline<F: std::future::Future>(
    deadline: std::time::Duration,
    future: F,
) -> F::Output {
    struct Restore(Option<std::time::Duration>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_GATEWAY_IDLE_DEADLINE.with(|slot| slot.set(self.0));
        }
    }
    futures_util::pin_mut!(future);
    futures_util::future::poll_fn(|cx| {
        let previous = TEST_GATEWAY_IDLE_DEADLINE.with(|slot| slot.replace(Some(deadline)));
        let _restore = Restore(previous);
        future.as_mut().poll(cx)
    })
    .await
}


pub(crate) static HTTP_CLIENT_POOL: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<(bool, Option<u64>), reqwest::Client>>,
> = std::sync::OnceLock::new();

pub(crate) const HTTP_POOL_IDLE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(90);
pub(crate) const HTTP_TCP_KEEPALIVE: std::time::Duration = std::time::Duration::from_secs(30);
pub(crate) const HTTP_CLIENT_POOL_MAX_ENTRIES: usize = 16;

pub(crate) fn invocation_client_with_read_timeout(
    read_timeout: Option<std::time::Duration>,
) -> Result<reqwest::Client, IpcError> {
    // scoped test gateway disables the shared session cache; use it as the no-proxy signal.
    let no_proxy = !shared_session_cache_enabled();

    let key = (no_proxy, read_timeout.map(|d| d.as_millis() as u64));
    let pool = HTTP_CLIENT_POOL.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(guard) = pool.lock() {
        if let Some(existing) = guard.get(&key) {
            return Ok(existing.clone());
        }
    }

    // Task/model requests are never replayed implicitly by the transport. Credential renewal
    // is the separate, explicitly bounded check_gate branch below.
    let mut builder = reqwest::Client::builder()
        .retry(reqwest::retry::never())
        .pool_idle_timeout(HTTP_POOL_IDLE_TIMEOUT)
        .tcp_keepalive(HTTP_TCP_KEEPALIVE);
    if let Some(timeout) = read_timeout {
        builder = builder.read_timeout(timeout);
    }
    if no_proxy {
        // An isolated local fixture must receive the bytes, not a system proxy's response.
        builder = builder.no_proxy();
    }
    let client = builder.build().map_err(|_| {
        cloud_error(
            CloudFailure::Gateway,
            "ENT_CLIENT_SETUP",
            "调用通道初始化失败",
            false,
            false,
        )
    })?;
    if let Ok(mut guard) = pool.lock() {
        if guard.len() >= HTTP_CLIENT_POOL_MAX_ENTRIES {
            guard.clear();
        }
        guard.insert(key, client.clone());
    }
    Ok(client)
}

pub(crate) fn pooled_gateway_client() -> Result<reqwest::Client, IpcError> {
    invocation_client_with_read_timeout(None)
}

pub(crate) fn invocation_client() -> Result<reqwest::Client, IpcError> {
    pooled_gateway_client()
}


pub(crate) fn request_failure(kind: CloudFailure, error: &reqwest::Error) -> IpcError {
    let code = match (kind, error.is_timeout()) {
        (CloudFailure::Auth, true) => "ENT_AUTH_TIMEOUT",
        (CloudFailure::Auth, false) => "ENT_AUTH_UNREACHABLE",
        (_, true) => "ENT_GATE_TIMEOUT",
        (_, false) => "ENT_GATE_UNREACHABLE",
    };
    cloud_error(
        kind,
        code,
        "认证或门禁通道请求失败，未发送模型调用；请显式重试",
        true,
        false,
    )
}

/// 解析 HTTP `Retry-After` 头（同时支持数字秒数与 RFC 7231 IMF-fixdate，如 `Wed, 21 Oct 2015 07:28:00 GMT`），
/// 结果封顶于 30_000ms，与 `providers.mjs` 与 `ag::core::resilience` 保持一致。

pub(crate) fn parse_retry_after_header_ms(raw: &str, now_unix_ms: u64) -> Option<u64> {
    const MAX_RETRY_AFTER_MS: u64 = 30_000;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(secs) = trimmed.parse::<f64>() {
        if secs.is_finite() && secs >= 0.0 {
            return Some(((secs * 1000.0).round() as u64).min(MAX_RETRY_AFTER_MS));
        }
        return None;
    }
    let target_unix_secs = parse_imf_fixdate_unix_secs(trimmed)?;
    let target_unix_ms = target_unix_secs.checked_mul(1000)?;
    Some(target_unix_ms.saturating_sub(now_unix_ms).min(MAX_RETRY_AFTER_MS))
}

/// 零依赖解析 RFC 7231 IMF-fixdate：`Day, DD Mon YYYY HH:MM:SS GMT`。
pub(crate) fn parse_imf_fixdate_unix_secs(s: &str) -> Option<u64> {
    let (_, rest) = s.split_once(',')?;
    let parts: Vec<&str> = rest.split_whitespace().collect();
    if parts.len() != 5 || !parts[4].eq_ignore_ascii_case("GMT") {
        return None;
    }
    let day: u32 = parts[0].parse().ok()?;
    let month: u32 = match parts[1] {
        "Jan" => 1,
        "Feb" => 2,
        "Mar" => 3,
        "Apr" => 4,
        "May" => 5,
        "Jun" => 6,
        "Jul" => 7,
        "Aug" => 8,
        "Sep" => 9,
        "Oct" => 10,
        "Nov" => 11,
        "Dec" => 12,
        _ => return None,
    };
    let year: i64 = parts[2].parse().ok()?;
    let hms: Vec<&str> = parts[3].split(':').collect();
    if hms.len() != 3 {
        return None;
    }
    let hour: u64 = hms[0].parse().ok()?;
    let min: u64 = hms[1].parse().ok()?;
    let sec: u64 = hms[2].parse().ok()?;
    if !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 60 {
        return None;
    }
    // Howard Hinnant days_from_civil (UTC days since 1970-01-01)
    let y = year - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + (day as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + (doe as i64) - 719_468;
    if days < 0 {
        return None;
    }
    Some((days as u64) * 86_400 + hour * 3_600 + min * 60 + sec)
}

