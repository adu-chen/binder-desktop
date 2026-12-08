//! PI-ENT-01 · 门禁前置与网关调用通道 · CLOUD-INVOKE / CLOUD-GATE
//! 规则：BR-ENT-STATE-001（调用通道/流式三终态）/ BR-ENT-VERIFY-001（门禁前置无绕过）
//!
//! 承接 A-ENT-M-T-01：模型调用**仅在 GatePassed 后发起**，全部流量经 AiGateway——客户端不内置 provider
//! SDK、无直连路径（X-FORBID-001）；流式三终态（完成/中断/错误，可取消，承 BR-SYS-STATE-002）；失败统一
//! 错误形状（含 retriable/reauth_required）。ENT 是模型调用**唯一客户端门禁通道**：每次调用提交令牌经服务端
//! 裁决（X-SEQ-001），**客户端不缓存「通过」、不本地假通过**（X-FORBID-002）；GateDenied 终态不可绕过；
//! **断网失败关闭**（返回调用错误而非授权拒绝，不静默排队重试）。计量/BYOK 区分由服务端裁决。

use crate::acct::session as acct_session;
use crate::acct::token::{SessionToken, TokenVault};
use crate::ipc::IpcError;
use crate::session::{SessionEvent, SessionState};

/// Provider 默认模型。显式模型参数始终优先；该表只服务未指定模型的运行时请求。
pub(crate) fn default_model(provider: &str) -> String {
    match provider {
        "openai" => "gpt-4o-mini",
        "anthropic" => "claude-sonnet-4-6",
        "gemini" => "gemini-2.5-pro",
        _ => "deepseek-flash",
    }
    .to_string()
}

/// 调用通道状态。GateDenied/Completed/Interrupted/Errored 为终态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InvokeState {
    Idle,
    GateSubmitting,
    Streaming,
    GateDenied,
    Completed,
    Interrupted,
    Errored,
}

/// 调用通道事件。只有 gatePassed/gateDenied 代表有效服务端裁决。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InvokeEvent {
    Submit,
    GatePassed,
    GateDenied,
    GateFailed,
    Offline,
    StreamDone,
    Cancel,
    StreamError,
}

/// 服务端门禁裁决（客户端无权自行产生 Passed）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerVerdict {
    Passed,
    Denied,
    Unreachable, // 断网/网关不可达
}

/// Adapter V2 类型化网关错误语义分类（避免调用方靠字符串正则猜错误类别）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GatewayErrorKind {
    RateLimited { retry_after_ms: Option<u64> },
    Overloaded { retry_after_ms: Option<u64> },
    ContextOverflow,
    UnsupportedModality,
    QuotaExceeded,
    AuthExpired,
    ContentFilter,
    Timeout,
    Transport { retriable: bool },
    InvalidRequest,
    Unknown,
}

/**
 * @GOV
 * codes:    BR-SYS-OBS-001-RB-ENT-CLOUD-INVOKE-003
 * type:     RB
 * chain:    CLOUD-INVOKE
 * rules:    BR-SYS-OBS-001
 * boundary: in=IpcErrorAndOptionalRetryAfterMs | out=TypedGatewayErrorKind | effect=none | does_not=mutateSessionTokenOrRetry | consumer=BR-SYS-OBS-001
 */
/// 将 `IpcError` 与可选 `retry_after_ms` 归一为强类型 `GatewayErrorKind`。
pub fn classify_gateway_error(error: &IpcError, retry_after_ms: Option<u64>) -> GatewayErrorKind {
    if error.reauth_required || matches!(error.code.as_str(), "HTTP_401" | "AG_GW_HTTP_401") {
        return GatewayErrorKind::AuthExpired;
    }
    if matches!(
        error.code.as_str(),
        "AG_QUOTA_EXCEEDED" | "ENT_QUOTA_EXCEEDED"
    ) {
        return GatewayErrorKind::QuotaExceeded;
    }
    if error.code == "AG_CONTENT_FILTERED" {
        return GatewayErrorKind::ContentFilter;
    }
    if error.code == "AG_GW_UNSUPPORTED_MODALITY" || error.code == "AG_MODALITY_UNSUPPORTED" {
        return GatewayErrorKind::UnsupportedModality;
    }
    if crate::ag::core::resilience::is_context_window_exceeded_code_msg(&error.code, &error.message) {
        return GatewayErrorKind::ContextOverflow;
    }
    match error.code.as_str() {
        "HTTP_429" | "AG_GW_HTTP_429" => GatewayErrorKind::RateLimited { retry_after_ms },
        "HTTP_529" | "AG_GW_HTTP_529" => GatewayErrorKind::Overloaded { retry_after_ms },
        "AG_GW_TIMEOUT" | "AG_GW_STREAM_TIMEOUT" => GatewayErrorKind::Timeout,
        "AG_GW_UNREACHABLE"
        | "AG_GW_STREAM"
        | "AG_GW_STREAM_ERR"
        | "GW_STREAM_ERR"
        | "GW_UPSTREAM_NETWORK_ERR"
        | "HTTP_500"
        | "HTTP_502"
        | "HTTP_503"
        | "HTTP_504"
        | "AG_GW_HTTP_500"
        | "AG_GW_HTTP_502"
        | "AG_GW_HTTP_503"
        | "AG_GW_HTTP_504" => GatewayErrorKind::Transport {
            retriable: error.retriable,
        },
        "HTTP_400" | "AG_GW_HTTP_400" | "HTTP_404" | "AG_GW_HTTP_404" => {
            GatewayErrorKind::InvalidRequest
        }
        _ => GatewayErrorKind::Unknown,
    }
}

/// 门禁结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GateOutcome {
    Pass,
    Deny,
}

/// 门禁裁决详情：保留服务端 reason 与 reauth_required，避免将额度耗尽误判为登录过期。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateDecision {
    pub outcome: GateOutcome,
    pub reason: Option<String>,
    pub reauth_required: bool,
}

/// 云调用失败的三类来源（认证/门禁/网关），用于统一错误形状归类。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloudFailure {
    Auth,
    Gate,
    Gateway,
}

/**
 * @GOV
 * codes:    BR-SYS-OBS-001-DATA-ENT-CLOUD-INVOKE-001
 * type:     DATA
 * chain:    CLOUD-INVOKE
 * rules:    BR-SYS-OBS-001
 * boundary: in=CloudFailureClassAndFields | out=unifiedIpcError(codeMessageRetriableReauth)
 */
/// 云调用统一错误形状（BR-SYS-OBS-001）：认证/门禁/网关三类失败均产出**统一 IpcError 形状**——错误码
/// + 用户可读消息 + 是否可重试 + 是否需重认证，与 IPC 统一错误形状（REQ-SYS-001）对齐，供上层一致处理
/// 与埋点。ENT 是云调用错误的客户端产出点（承接 SYS 契约）。
pub fn cloud_error(
    _kind: CloudFailure,
    code: &str,
    message: &str,
    retriable: bool,
    reauth_required: bool,
) -> IpcError {
    IpcError::new(code, message, retriable, reauth_required)
}

/// 终态判定。
pub fn is_terminal(state: InvokeState) -> bool {
    matches!(
        state,
        InvokeState::GateDenied
            | InvokeState::Completed
            | InvokeState::Interrupted
            | InvokeState::Errored
    )
}

/**
 * @GOV
 * codes:    BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-001
 * type:     RB
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-STATE-001
 * boundary: in=InvokeEvent | out=InvokeState(streamingOnlyAfterGatePassedThreeStreamTerminals)
 */
/// 调用通道转移引擎（BR-ENT-STATE-001）：**Streaming 仅经 GateSubmitting+gatePassed 可达**（门禁前置）；
/// gateDenied→GateDenied，gateFailed/offline→Errored；流式三终态——streamDone→Completed、cancel→
/// Interrupted、streamError→Errored。返回 `None` = 无合法转移（含终态冻结、无门禁不得 Streaming）。
pub fn transition(state: InvokeState, event: InvokeEvent) -> Option<InvokeState> {
    use InvokeEvent as Ev;
    use InvokeState::*;
    let next = match (state, event) {
        (Idle, Ev::Submit) => GateSubmitting,
        // 门禁前置：唯一通往 Streaming 的路径。
        (GateSubmitting, Ev::GatePassed) => Streaming,
        (GateSubmitting, Ev::GateDenied) => GateDenied,
        (GateSubmitting, Ev::Offline | Ev::GateFailed) => Errored,
        // 流式三终态（可取消）。
        (Streaming, Ev::StreamDone) => Completed,
        (Streaming, Ev::Cancel) => Interrupted,
        (Streaming, Ev::StreamError) => Errored,
        // 其余无合法转移（终态冻结；无 gatePassed 不得 Streaming）。
        _ => return None,
    };
    Some(next)
}

/**
 * @GOV
 * codes:    BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-002
 * type:     GUARD
 * chain:    CLOUD-GATE
 * rules:    BR-ENT-VERIFY-001
 * boundary: in=tokenAndServerVerdict | out=GateOutcomeOrIpcError(serverDecidedNeverLocalPass)
 */
/// 门禁裁决守卫（BR-ENT-VERIFY-001 / X-FORBID-002）：每次调用须提交令牌经**服务端**裁决——本函数
/// **无产生 Pass 的本地路径**（Pass 仅源于 ServerVerdict::Passed，不缓存复用、不本地假通过）；无令牌
/// 返回认证错误；Denied 返回 Deny，Unreachable 返回调用错误，均不静默重试或放行。
pub fn submit_for_verdict(
    token: Option<&str>,
    verdict: ServerVerdict,
) -> Result<GateOutcome, IpcError> {
    // 无令牌不得提交（无本地假通过路径）；错误经统一云错误形状（BR-SYS-OBS-001）。
    let token = token.filter(|t| !t.trim().is_empty()).ok_or_else(|| {
        cloud_error(
            CloudFailure::Auth,
            "ENT_NO_TOKEN",
            "缺令牌：模型调用须提交令牌经服务端裁决",
            false,
            true,
        )
    })?;
    let _ = token; // 令牌仅用于上送服务端裁决，本函数不据其本地判断
    match verdict {
        // Pass 仅源于服务端裁决——无任何本地缓存/假通过分支。
        ServerVerdict::Passed => Ok(GateOutcome::Pass),
        ServerVerdict::Denied => Ok(GateOutcome::Deny),
        ServerVerdict::Unreachable => Err(cloud_error(
            CloudFailure::Gate,
            "ENT_GATE_UNREACHABLE",
            "门禁通道不可达，请显式重试",
            true,
            false,
        )),
    }
}

// ── PI-AG-WIRE-01：dev AI 网关 HTTP 流式调用（接 cloud/dev-gateway） ──────────────────
//
// 客户端只连 localhost dev GW（X-FORBID-001：不内置 provider SDK、无直连 provider）。GW 归一化 SSE
// （event: chunk/done/error）→ 解析后回调 AG TurnEvent owner（承 BR-ENT-STATE-001 流式三终态）。
// dev 门禁/密钥沿用 GW（真实服务端裁决 X-FORBID-002、BYOK 加密 GW-02 归正式版）。

const DEFAULT_GW_URL: &str = "http://localhost:8787";
// A request deadline covers response headers and the entire streamed body. The values are
// provisional dev-gateway limits; provider-specific calibration remains a G5 system check.
const GATE_REQUEST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(15);
const ASSIST_DEADLINE: std::time::Duration = std::time::Duration::from_secs(45);
const ASSIST_IDLE_DEADLINE: std::time::Duration = std::time::Duration::from_secs(20);
// A long but active reasoning stream must not be confused with a stalled connection. The
// idle deadline is refreshed by content-free progress frames; the whole round remains bounded.
fn model_deadlines(provider: &str, model: &str) -> (std::time::Duration, std::time::Duration) {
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

fn gateway_deadline(default: std::time::Duration) -> std::time::Duration {
    #[cfg(any(test, debug_assertions))]
    if let Some(deadline) = TEST_GATEWAY_DEADLINE.with(std::cell::Cell::get) {
        return deadline;
    }
    default
}

fn gateway_idle_deadline(default: std::time::Duration) -> std::time::Duration {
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
async fn with_test_gateway_idle_deadline<F: std::future::Future>(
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

/// dev/prod 判定：仅 Debug + 显式 `BINDER_DEV_AUTH=1`（或测试隔离网关）允许本地开发便捷登录。
pub(crate) fn dev_auth_allowed(debug_build: bool, env_flag: bool, scoped_fixture: bool) -> bool {
    scoped_fixture || (debug_build && env_flag)
}

pub(crate) fn dev_auth_enabled() -> bool {
    #[cfg(any(test, debug_assertions))]
    if scoped_test_gateway_url().is_some() {
        return true;
    }
    let env_flag = std::env::var("BINDER_DEV_AUTH")
        .map(|value| value == "1")
        .unwrap_or(false);
    dev_auth_allowed(cfg!(debug_assertions), env_flag, false)
}

fn insecure_gateway(message: &str) -> IpcError {
    IpcError::new("ENT_GW_INSECURE", message, false, false)
}

/// prod 网关地址硬校验：必须显式 HTTPS、非 localhost/回环；不允许静默回退。
pub(crate) fn validate_prod_gateway_url(raw: &str) -> Result<String, IpcError> {
    let url = raw.trim().trim_end_matches('/');
    let Some(rest) = url.strip_prefix("https://") else {
        return Err(insecure_gateway("生产模式必须配置 HTTPS 网关地址（BINDER_GW_URL）"));
    };
    let authority = rest.split('/').next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    let hostname = if let Some(stripped) = host.strip_prefix('[') {
        stripped.split(']').next().unwrap_or("")
    } else {
        host.split(':').next().unwrap_or("")
    }
    .to_ascii_lowercase();
    if hostname.is_empty()
        || matches!(
            hostname.as_str(),
            "localhost" | "127.0.0.1" | "::1" | "0.0.0.0"
        )
    {
        return Err(insecure_gateway(
            "生产网关地址不得指向 localhost/回环地址；请配置真实生产 HTTPS 网关",
        ));
    }
    Ok(url.to_string())
}

/// 请求路径统一入口：prod 必须显式 HTTPS；dev 才允许默认 localhost。
pub(crate) fn resolve_gateway_base_url() -> Result<String, IpcError> {
    #[cfg(any(test, debug_assertions))]
    if let Some(url) = scoped_test_gateway_url() {
        return Ok(url);
    }
    let configured = std::env::var("BINDER_GW_URL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if dev_auth_enabled() {
        return Ok(configured
            .unwrap_or_else(|| DEFAULT_GW_URL.to_string())
            .trim_end_matches('/')
            .to_string());
    }
    let url = configured.ok_or_else(|| {
        insecure_gateway("生产模式必须显式配置 BINDER_GW_URL 生产 HTTPS 网关地址")
    })?;
    validate_prod_gateway_url(&url)
}

#[cfg(test)]
pub(crate) fn gw_base_url() -> String {
    if let Some(url) = scoped_test_gateway_url() {
        return url;
    }
    std::env::var("BINDER_GW_URL").unwrap_or_else(|_| DEFAULT_GW_URL.to_string())
}

// 只在测试 future 的单次 poll 内绑定 HTTP 目标，跨 await/并行测试不修改进程环境。
#[cfg(any(test, debug_assertions))]
thread_local! {
    static TEST_GATEWAY_URL: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

#[cfg(any(test, debug_assertions))]
fn scoped_test_gateway_url() -> Option<String> {
    TEST_GATEWAY_URL.with(|url| url.borrow().clone())
}

#[cfg(any(test, debug_assertions))]
pub(crate) async fn with_test_gateway<F: std::future::Future>(url: String, future: F) -> F::Output {
    struct Restore(Option<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_GATEWAY_URL.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    futures_util::pin_mut!(future);
    futures_util::future::poll_fn(|cx| {
        let previous = TEST_GATEWAY_URL.with(|slot| slot.replace(Some(url.clone())));
        let _restore = Restore(previous);
        future.as_mut().poll(cx)
    })
    .await
}

fn shared_session_cache_enabled() -> bool {
    #[cfg(any(test, debug_assertions))]
    if scoped_test_gateway_url().is_some() {
        return false;
    }
    true
}

// PI-AG-GATE-01 · 会话令牌唯一归口 ACCT TokenVault（auth 凭据，非门禁裁决缓存——每次调用仍经服务端
// checkGate，X-FORBID-002）。裸静态已移除；令牌不落盘、不写日志、不经 IPC 明文。
static TOKEN_VAULT: std::sync::OnceLock<std::sync::Mutex<TokenVault>> = std::sync::OnceLock::new();
static SESSION_ACCOUNT: std::sync::OnceLock<std::sync::Mutex<Option<String>>> = std::sync::OnceLock::new();
static SESSION_STATE: std::sync::OnceLock<std::sync::Mutex<SessionState>> = std::sync::OnceLock::new();

fn token_vault() -> &'static std::sync::Mutex<TokenVault> {
    TOKEN_VAULT.get_or_init(|| std::sync::Mutex::new(TokenVault::new()))
}

fn session_state() -> &'static std::sync::Mutex<SessionState> {
    SESSION_STATE.get_or_init(|| std::sync::Mutex::new(SessionState::Unauthenticated))
}

fn session_account() -> &'static std::sync::Mutex<Option<String>> {
    SESSION_ACCOUNT.get_or_init(|| std::sync::Mutex::new(None))
}

fn transition_session(event: SessionEvent, fallback: SessionState) {
    if let Ok(mut state) = session_state().lock() {
        *state = acct_session::apply(*state, event).unwrap_or(fallback);
    }
}

fn current_token() -> Option<String> {
    if !shared_session_cache_enabled() {
        return None;
    }
    token_vault()
        .lock()
        .ok()
        .and_then(|vault| vault.peek().map(|token| token.expose().to_string()))
}

fn hold_token(raw: &str) {
    if !shared_session_cache_enabled() {
        return;
    }
    if let Ok(mut vault) = token_vault().lock() {
        vault.store(SessionToken::new(raw));
    }
}

fn mask_account(raw: &str) -> String {
    match raw.split_once('@') {
        Some((local, domain)) => {
            let head = local.chars().next().map(|c| c.to_string()).unwrap_or_default();
            format!("{head}***@{domain}")
        }
        None => {
            let head = raw.chars().next().map(|c| c.to_string()).unwrap_or_default();
            format!("{head}***")
        }
    }
}

/// 脱敏登录态投影（不含令牌明文）。
pub(crate) fn auth_status() -> serde_json::Value {
    let token_held = token_vault()
        .lock()
        .map(|vault| vault.is_held())
        .unwrap_or(false);
    let account = session_account()
        .lock()
        .ok()
        .and_then(|value| value.as_ref().map(|raw| mask_account(raw)));
    serde_json::json!({
        "authenticated": token_held,
        "account": account,
        "mode": if dev_auth_enabled() { "dev" } else { "prod" },
    })
}

/// M4 传输层连接池缓存：按 `(no_proxy, read_timeout_ms)` 复用进程级 `reqwest::Client`（内含 `Arc` 连接池），
/// 消除每次 `/auth/login`、`/gate/check`、`/ai/stream`、`/byok/*`、`/models` 重建 TLS 上下文与冷握手的开销。
static HTTP_CLIENT_POOL: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<(bool, Option<u64>), reqwest::Client>>,
> = std::sync::OnceLock::new();

const HTTP_POOL_IDLE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(90);
const HTTP_TCP_KEEPALIVE: std::time::Duration = std::time::Duration::from_secs(30);
const HTTP_CLIENT_POOL_MAX_ENTRIES: usize = 16;

fn invocation_client_with_read_timeout(
    read_timeout: Option<std::time::Duration>,
) -> Result<reqwest::Client, IpcError> {
    #[cfg(any(test, debug_assertions))]
    let no_proxy = scoped_test_gateway_url().is_some();
    #[cfg(not(any(test, debug_assertions)))]
    let no_proxy = false;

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

fn invocation_client() -> Result<reqwest::Client, IpcError> {
    pooled_gateway_client()
}

/// 取认证凭据而非授权结论；失败保留认证边界，不伪装成缺令牌或门禁拒绝。
pub(crate) async fn ensure_session_token() -> Result<String, IpcError> {
    if let Some(token) = current_token() {
        return Ok(token);
    }
    // prod：绝不自动 dev@binder.local；无令牌直接要求前端重认证。
    if !dev_auth_enabled() {
        logout_session();
        return Err(token_required_error());
    }
    login_with_credentials("dev@binder.local", None).await
}

pub(crate) fn token_required_error() -> IpcError {
    cloud_error(
        CloudFailure::Auth,
        "ENT_NO_TOKEN",
        "未登录或会话已过期，请先登录后重试",
        false,
        true,
    )
}

/// 登录并把令牌存入 TokenVault（dev 便捷登录与 acct.login 共用）；返回值不回显到 IPC。
pub(crate) async fn login_with_credentials(
    email: &str,
    password: Option<&str>,
) -> Result<String, IpcError> {
    let url = format!("{}/auth/login", resolve_gateway_base_url()?);
    let mut payload = serde_json::json!({ "email": email });
    if let Some(password) = password {
        payload["password"] = serde_json::Value::String(password.to_string());
    }
    let resp = match invocation_client()?
        .post(&url)
        .json(&payload)
        .timeout(gateway_deadline(GATE_REQUEST_DEADLINE))
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return Err(request_failure(CloudFailure::Auth, &e)),
    };
    if !resp.status().is_success() {
        let status = resp.status();
        let denied = matches!(status.as_u16(), 401 | 403);
        return Err(cloud_error(
            CloudFailure::Auth,
            if denied { "ENT_AUTH_DENIED" } else { "ENT_AUTH_HTTP_ERROR" },
            "认证请求未成功，未发送模型调用",
            status.as_u16() == 429 || status.is_server_error(),
            denied,
        ));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| {
        if e.is_timeout() {
            request_failure(CloudFailure::Auth, &e)
        } else {
            cloud_error(CloudFailure::Auth, "ENT_AUTH_BAD_RESPONSE", "认证响应无法解析", true, false)
        }
    })?;
    let token = v
        .get("token")
        .and_then(|t| t.as_str())
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| {
            cloud_error(CloudFailure::Auth, "ENT_AUTH_BAD_RESPONSE", "认证响应缺少有效令牌", true, false)
        })?
        .to_string();
    hold_token(&token);
    if let Ok(mut account) = session_account().lock() {
        *account = Some(email.trim().to_string());
    }
    transition_session(SessionEvent::Login, SessionState::Authenticated);
    Ok(token)
}

fn request_failure(kind: CloudFailure, error: &reqwest::Error) -> IpcError {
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

/// 401/reauth_required：清 TokenVault + 账号投影，转 Unauthenticated（不自动重试）。
pub(crate) fn clear_session_token() {
    if let Ok(mut vault) = token_vault().lock() {
        vault.clear();
    }
    if let Ok(mut account) = session_account().lock() {
        *account = None;
    }
    transition_session(SessionEvent::SessionExpire, SessionState::Unauthenticated);
}

/// 显式登出：清令牌/账号并转未认证（无残留）。
pub(crate) fn logout_session() {
    clear_session_token();
    transition_session(SessionEvent::Logout, SessionState::Unauthenticated);
}

/// 统一网关非 2xx HTTP 错误归一化（结构不变量）：
/// 任何网关请求遇到 401 必清会话令牌并标记 `reauth_required = true`；429/5xx/401 统一标为 `retriable = true`。
pub(crate) fn normalize_gateway_http_error(
    status_code: u16,
    err_code: &str,
    message: &str,
) -> IpcError {
    if status_code == 401 {
        clear_session_token();
    }
    IpcError::new(
        err_code,
        message,
        status_code >= 500 || status_code == 401 || status_code == 429,
        status_code == 401,
    )
}

#[derive(Debug, Default, serde::Deserialize)]
struct GatewayErrorEnvelope {
    code: Option<String>,
    reason: Option<String>,
    #[allow(dead_code)]
    retriable: Option<bool>,
    reauth_required: Option<bool>,
}

fn parse_gateway_error_envelope(body: &str) -> GatewayErrorEnvelope {
    serde_json::from_str::<GatewayErrorEnvelope>(body).unwrap_or_default()
}

/// 将 dev/正式网关的非 2xx 结构化拒绝映射为明确的商业错误码（BR-ENT-DATA-002 / X-SEQ-001）。
///
/// 硬拒（quota/suspended/no_subscription/byok_not_allowed）一律 `retriable=false`；
/// 只有真正的限流保留 `AG_GW_HTTP_429` 可重试语义；服务端原始响应体不进入用户消息。
pub(crate) fn map_gateway_http_error(status_code: u16, body: &str) -> IpcError {
    let envelope = parse_gateway_error_envelope(body);
    let reason = envelope
        .reason
        .as_deref()
        .or(envelope.code.as_deref())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let reauth_body = envelope.reauth_required == Some(true);

    if status_code == 401
        || reauth_body
        || matches!(
            reason.as_str(),
            "invalid_or_expired_token" | "unauthorized" | "auth_expired" | "reauth_required"
        )
    {
        clear_session_token();
        return IpcError::new(
            "ENT_NO_TOKEN",
            "登录已失效，请重新登录后重试。",
            false,
            true,
        );
    }

    let quota = matches!(
        reason.as_str(),
        "quota_exceeded" | "insufficient_quota" | "quota" | "daily_quota_exceeded"
    );
    let suspended = matches!(
        reason.as_str(),
        "suspended" | "user_suspended" | "user_banned" | "banned" | "account_suspended"
    );
    let no_subscription = matches!(
        reason.as_str(),
        "no_subscription" | "subscription_required" | "subscription_inactive"
    );
    let byok_not_allowed = matches!(reason.as_str(), "byok_not_allowed");
    let rate_limited = matches!(reason.as_str(), "rate_limited" | "rate_limit" | "too_many_requests");

    if quota {
        return IpcError::new(
            "AG_QUOTA_EXCEEDED",
            "当日模型调用额度已用尽，请稍后重试或升级套餐。",
            false,
            false,
        );
    }
    if suspended {
        return IpcError::new(
            "ENT_SUBSCRIPTION_SUSPENDED",
            "当前订阅已被暂停，请前往官网账单中心处理。",
            false,
            false,
        );
    }
    if no_subscription {
        return IpcError::new(
            "ENT_NO_SUBSCRIPTION",
            "当前账号没有有效订阅，请先订阅后使用。",
            false,
            false,
        );
    }
    if byok_not_allowed {
        return IpcError::new(
            "ENT_BYOK_NOT_ALLOWED",
            "当前订阅档位未开放 BYOK，请升级套餐或使用平台模型。",
            false,
            false,
        );
    }
    if rate_limited {
        return IpcError::new(
            "AG_GW_HTTP_429",
            "请求过于频繁，请稍后重试。",
            true,
            false,
        );
    }

    if status_code >= 500 {
        return IpcError::new(
            &format!("AG_GW_HTTP_{status_code}"),
            "模型网关暂时不可用，请稍后重试。",
            true,
            false,
        );
    }
    if status_code == 402 || status_code == 403 {
        return IpcError::new(
            "ENT_GATE_DENIED",
            "当前订阅不允许本次调用，请检查订阅状态后重试。",
            false,
            false,
        );
    }
    if (400..500).contains(&status_code) {
        return IpcError::new(
            &format!("AG_GW_HTTP_{status_code}"),
            "模型网关拒绝了本次请求，请检查模型与参数。",
            false,
            false,
        );
    }
    IpcError::new(
        "ENT_GATE_DENIED",
        "当前订阅不允许本次调用，请检查订阅状态后重试。",
        false,
        false,
    )
}

/// 门禁侧：把结构化 HTTP 拒绝转为 `GateDecision`（Deny）或可重试错误。
fn gate_decision_from_gateway_error(
    error: IpcError,
    token: Option<&str>,
) -> Result<GateDecision, IpcError> {
    let (reason, reauth_required) = match error.code.as_str() {
        "ENT_NO_TOKEN" => ("auth_expired", true),
        "AG_QUOTA_EXCEEDED" | "ENT_QUOTA_EXCEEDED" => ("quota_exceeded", false),
        "ENT_SUBSCRIPTION_SUSPENDED" => ("suspended", false),
        "ENT_NO_SUBSCRIPTION" => ("no_subscription", false),
        "ENT_BYOK_NOT_ALLOWED" => ("byok_not_allowed", false),
        "ENT_GATE_DENIED" => ("gate_denied", false),
        _ if error.retriable => return Err(error),
        _ => ("gate_denied", false),
    };
    let outcome = submit_for_verdict(token, ServerVerdict::Denied)?;
    Ok(GateDecision {
        outcome,
        reason: Some(reason.to_string()),
        reauth_required,
    })
}

#[derive(Debug, serde::Deserialize)]
struct GateCheckBody {
    verdict: String,
    reason: Option<String>,
    reauth_required: Option<bool>,
}

fn verdict_from_gate_body(body: &GateCheckBody) -> Result<ServerVerdict, IpcError> {
    match body.verdict.as_str() {
        "passed" => Ok(ServerVerdict::Passed),
        "denied" => Ok(ServerVerdict::Denied),
        _ => Err(cloud_error(
            CloudFailure::Gate,
            "ENT_GATE_BAD_RESPONSE",
            "门禁响应含未知裁决",
            true,
            false,
        )),
    }
}

/**
 * @GOV
 * codes:    BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-003
 * type:     GUARD
 * chain:    CLOUD-GATE
 * rules:    BR-ENT-VERIFY-001
 * boundary: in=SessionTokenAndGateEndpoint | out=GateDecision(outcomeReasonReauthRequired) | effect=net-gate | does_not=cacheGatePassOrConfuseQuotaWithAuth
 */
/// 单次模型调用前提交令牌到 dev GW `/gate/check` 获取服务端裁决（含 reason 与 reauth_required）。
/// 这是 auth token 复用，不是 gate pass 缓存；每次调用仍由服务端判定。
pub async fn check_gate_detailed() -> Result<GateDecision, IpcError> {
    let url = format!("{}/gate/check", resolve_gateway_base_url()?);
    let client = invocation_client()?;
    loop {
        let token = ensure_session_token().await?;
        let token_ref = Some(token.as_str());
        let resp = match client
            .post(&url)
            .json(&serde_json::json!({ "token": token_ref }))
            .timeout(gateway_deadline(GATE_REQUEST_DEADLINE))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => return Err(request_failure(CloudFailure::Gate, &e)),
        };
        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            let error = map_gateway_http_error(status, &body);
            return gate_decision_from_gateway_error(error, token_ref);
        }
        let body = resp.json::<GateCheckBody>().await.map_err(|e| {
            if e.is_timeout() {
                return request_failure(CloudFailure::Gate, &e);
            }
            cloud_error(
                CloudFailure::Gate,
                "ENT_GATE_BAD_RESPONSE",
                "门禁响应无法解析",
                true,
                false,
            )
        })?;
        let verdict = verdict_from_gate_body(&body)?;
        if body.reauth_required.unwrap_or(false) {
            clear_session_token();
            let outcome = submit_for_verdict(token_ref, ServerVerdict::Denied)?;
            return Ok(GateDecision {
                outcome,
                reason: body.reason,
                reauth_required: true,
            });
        }
        let outcome = submit_for_verdict(token_ref, verdict)?;
        return Ok(GateDecision {
            outcome,
            reason: body.reason,
            reauth_required: false,
        });
    }
}

/// 兼容入口：仅返回 `GateOutcome`（Pass / Deny）。
pub async fn check_gate() -> Result<GateOutcome, IpcError> {
    Ok(check_gate_detailed().await?.outcome)
}

/// GW 回传的一次工具调用（OpenAI function-calling 累积结果）。
#[derive(Debug, Clone, serde::Deserialize)]
pub struct GwToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String, // JSON 字符串（工具参数）
}

/// 一轮 GW 调用的结果：模型给出最终内容（Done）或请求执行工具（ToolCalls，含可选厂商不透明思考签名状态，需客户端执行后再续轮）。
pub enum RoundOutcome {
    Done { stop_reason: String },
    ToolCalls(Vec<GwToolCall>, Option<serde_json::Value>),
    Failed(IpcError),
}

enum GatewaySseEvent {
    Chunk(String),
    Progress(&'static str),
    ToolCalls(
        Vec<GwToolCall>,
        Option<serde_json::Value>,
        Option<serde_json::Value>,
        Option<serde_json::Value>,
    ),
    Done(String, Option<serde_json::Value>, Option<serde_json::Value>),
    Error(IpcError, Option<u64>, Option<String>),
}

impl GatewaySseEvent {
    fn kind(&self) -> &'static str {
        match self {
            Self::Chunk(_) => "chunk",
            Self::Progress(_) => "progress",
            Self::ToolCalls(..) => "tool_calls",
            Self::Done(..) => "done",
            Self::Error(..) => "error",
        }
    }
}

fn invalid_sse_event(message: &str) -> IpcError {
    IpcError::new("AG_GW_STREAM_INVALID_JSON", message, true, false)
}

fn incomplete_sse_event(message: &str) -> IpcError {
    IpcError::new("AG_GW_STREAM_INCOMPLETE", message, true, false)
}

fn parse_gateway_sse_frame(raw: &[u8]) -> Result<(GatewaySseEvent, usize), IpcError> {
    let raw = std::str::from_utf8(raw)
        .map_err(|_| invalid_sse_event("模型流事件包含非法 UTF-8，不能继续使用"))?;
    let normalized = raw.replace("\r\n", "\n");
    let (mut event, mut data) = (None, None);
    for line in normalized.lines() {
        if let Some(value) = line.strip_prefix("event:") {
            if event.replace(value.trim()).is_some() {
                return Err(invalid_sse_event("模型流事件重复声明 event 字段"));
            }
        } else if let Some(value) = line.strip_prefix("data:") {
            if data.replace(value.trim()).is_some() {
                return Err(invalid_sse_event("模型流事件重复声明 data 字段"));
            }
        } else {
            return Err(invalid_sse_event("模型流包含无法识别的 SSE 字段"));
        }
    }
    let event = event
        .filter(|value| !value.is_empty())
        .ok_or_else(|| invalid_sse_event("模型流事件缺少 event 字段"))?;
    let data = data
        .filter(|value| !value.is_empty())
        .ok_or_else(|| invalid_sse_event("模型流事件缺少 data 字段"))?;
    let data_chars = data.chars().count();
    let json: serde_json::Value = serde_json::from_str(data).map_err(|_| {
        invalid_sse_event("模型流事件包含非法 JSON，本次响应不可继续使用，请显式重试。")
    })?;
    let invalid_shape = || invalid_sse_event("模型流事件 JSON 结构非法，本次响应不可继续使用");
    let parsed = match event {
        "chunk" => GatewaySseEvent::Chunk(
            json.get("text")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(invalid_shape)?
                .to_string(),
        ),
        "progress" => {
            let Some(fields) = json.as_object() else {
                return Err(invalid_shape());
            };
            if fields.len() != 1 {
                return Err(invalid_shape());
            }
            let phase = match fields.get("phase").and_then(serde_json::Value::as_str) {
                Some("reasoning") => "reasoning",
                Some("upstream") => "upstream",
                Some("tool_arguments") => "tool_arguments",
                _ => return Err(invalid_shape()),
            };
            GatewaySseEvent::Progress(phase)
        }
        "tool_calls" => {
            let items = json
                .get("tool_calls")
                .and_then(serde_json::Value::as_array)
                .filter(|items| !items.is_empty())
                .ok_or_else(invalid_shape)?;
            let mut calls = Vec::with_capacity(items.len());
            let mut ids = std::collections::HashSet::new();
            for item in items {
                let call: GwToolCall =
                    serde_json::from_value(item.clone()).map_err(|_| invalid_shape())?;
                if call.id.trim().is_empty()
                    || call.name.trim().is_empty()
                    || !ids.insert(call.id.clone())
                {
                    return Err(invalid_shape());
                }
                calls.push(call);
            }
            GatewaySseEvent::ToolCalls(
                calls,
                json.get("argument_proofs").cloned(),
                json.get("usage").filter(|v| v.is_object()).cloned(),
                json.get("reasoning_state").filter(|v| v.is_object()).cloned(),
            )
        }
        "done" => {
            let reason = json
                .get("stop_reason")
                .and_then(serde_json::Value::as_str)
                .filter(|reason| !reason.is_empty())
                .ok_or_else(invalid_shape)?;
            if !matches!(
                reason,
                "stop" | "end_turn" | "stop_sequence" | "length" | "max_tokens" | "content_filter" | "pause_turn"
            ) {
                return Err(invalid_shape());
            }
            GatewaySseEvent::Done(
                reason.to_string(),
                json.get("text_proof").cloned(),
                json.get("completion_observation")
                    .filter(|value| value.is_object())
                    .map(completion_accounting),
            )
        }
        "error" => {
            let raw_code = json
                .get("code")
                .and_then(serde_json::Value::as_str)
                .filter(|code| !code.is_empty())
                .ok_or_else(invalid_shape)?;
            let message = json
                .get("message")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(invalid_shape)?;
            let raw_retriable = json
                .get("retriable")
                .and_then(serde_json::Value::as_bool)
                .ok_or_else(invalid_shape)?;
            let error_kind = json
                .get("error_kind")
                .and_then(serde_json::Value::as_str);
            let (code, retriable) = match error_kind {
                Some("quota_exceeded") => ("AG_QUOTA_EXCEEDED", false),
                Some("context_overflow") => ("GW_CONTEXT_OVERFLOW", false),
                _ => (raw_code, raw_retriable),
            };
            let retry_after_ms = json
                .get("retry_after_ms")
                .and_then(serde_json::Value::as_u64)
                .map(|ms| ms.min(30_000));
            let cause_code = json
                .get("causeCode")
                .or_else(|| json.get("cause_code"))
                .and_then(serde_json::Value::as_str)
                .and_then(sanitize_ascii_trace_header)
                .map(str::to_string);
            GatewaySseEvent::Error(
                IpcError::new(code, message, retriable, false),
                retry_after_ms,
                cause_code,
            )
        }
        _ => return Err(invalid_sse_event("模型流包含未知 SSE 事件")),
    };
    Ok((parsed, data_chars))
}

#[derive(Default)]
struct GatewaySseDecoder {
    pending: Vec<u8>,
    completion_seen: bool,
}

impl GatewaySseDecoder {
    fn push(&mut self, bytes: &[u8]) {
        self.pending.extend_from_slice(bytes);
    }

    fn next_event(&mut self) -> Option<Result<(GatewaySseEvent, usize), IpcError>> {
        let lf = self
            .pending
            .windows(2)
            .position(|bytes| bytes == b"\n\n")
            .map(|at| (at, 2));
        let crlf = self
            .pending
            .windows(4)
            .position(|bytes| bytes == b"\r\n\r\n")
            .map(|at| (at, 4));
        let (at, delimiter_len) = match (lf, crlf) {
            (Some(left), Some(right)) => {
                if left.0 < right.0 {
                    left
                } else {
                    right
                }
            }
            (Some(found), None) | (None, Some(found)) => found,
            (None, None) => return None,
        };
        let raw: Vec<u8> = self.pending.drain(..at).collect();
        self.pending.drain(..delimiter_len);
        if self.completion_seen {
            return Some(Err(incomplete_sse_event(
                "模型流在完成事件之后仍包含事件，本次响应不可继续使用",
            )));
        }
        let parsed = parse_gateway_sse_frame(&raw);
        if let Ok((GatewaySseEvent::Done(..) | GatewaySseEvent::ToolCalls(..), _)) = &parsed {
            self.completion_seen = true;
        }
        Some(parsed)
    }

    fn finish(&self) -> Result<(), IpcError> {
        if !self.pending.is_empty() {
            return Err(incomplete_sse_event(
                "模型响应在完整事件结束前中断，请显式重试。",
            ));
        }
        if !self.completion_seen {
            return Err(incomplete_sse_event(
                "模型响应缺少完成事件，不能确认本次响应完整，请显式重试。",
            ));
        }
        Ok(())
    }
}

/// 调 dev GW `/invoke/stream` **一轮**：content 分片 emit `Chunk`；收到 `tool_calls` → 返回 ToolCalls
/// （**不** emit Done，交客户端执行工具后续轮）。本边界只发送非终态 Chunk；完成或错误作为
/// `RoundOutcome` 返回，由 AG Runtime 的 terminal latch 统一发送唯一终态。密钥不经客户端
/// （GW 用 env/BYOK，X-FORBID-001）。
fn request_trace_enabled() -> bool {
    std::env::var("BINDER_PROMPT_AUDIT")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

// Explicit local-development opt-in: these records contain document/history text.
// Never enable this from a model instruction, IPC request, or a release build.
fn model_io_audit_allowed(development_build: bool, configured: Option<&str>) -> bool {
    development_build
        && configured.is_some_and(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        })
}

// Some terminal/CLI collectors truncate a physical line at 64 KiB. Bound the
// serialized line, not character count: JSON escaping and CJK change byte size.
#[cfg(test)]
fn model_io_audit_lines(record: &serde_json::Value) -> Vec<String> {
    use sha2::{Digest, Sha256};
    const PREFIX: &str = "[MODEL-IO-AUDIT] ";
    const MAX_LINE_BYTES: usize = 8192;
    let serialized = record.to_string();
    if PREFIX.len() + serialized.len() + 1 <= MAX_LINE_BYTES {
        return vec![format!("{PREFIX}{serialized}")];
    }
    let mut fragments = Vec::new();
    let mut start = 0;
    while start < serialized.len() {
        let mut end = (start + 1024).min(serialized.len());
        while !serialized.is_char_boundary(end) {
            end -= 1;
        }
        fragments.push(&serialized[start..end]);
        start = end;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let hash = format!("{:x}", Sha256::digest(serialized.as_bytes()));
    fragments.iter().enumerate().map(|(index, fragment)| {
        let part = serde_json::json!({
            "audit_marker":"[MODEL-IO-AUDIT]", "version":2, "phase":"record_fragment",
            // Full identity remains in the reconstructed record; bound repeated metadata too.
            "turn_id":record["turn_id"].as_str().map(|value| value.chars().take(128).collect::<String>()),
            "model_call_round":record["model_call_round"].as_u64(),
            "record_phase":record["phase"].as_str().map(|value| value.chars().take(64).collect::<String>()), "record_id":id,
            "part_index":index+1, "total_parts":fragments.len(),
            "total_utf8_bytes":serialized.len(), "record_sha256":hash,
            "fragment":fragment, "warning":"LOCAL DEBUG PLAINTEXT; do not publish or commit",
        });
        format!("{PREFIX}{part}")
    }).collect()
}

#[cfg(test)]
fn write_model_io_record(
    writer: &mut impl std::io::Write,
    record: &serde_json::Value,
) -> std::io::Result<()> {
    for line in model_io_audit_lines(record) {
        writeln!(writer, "{line}")?;
    }
    writer.flush()
}

#[cfg(test)]
fn open_model_io_file(
    directory: &std::path::Path,
) -> std::io::Result<(std::path::PathBuf, std::fs::File)> {
    let path = directory.join(format!(
        "binder-model-io-{}-{}.jsonl",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&path)?;
    Ok((path, file))
}

fn emit_model_io_record(record: &serde_json::Value) {
    if let Some(payload_ref) = crate::ag::dev_log::emit_model_io(record) {
        let phase = record["phase"].as_str().unwrap_or("unknown");
        if phase == "response_event" {
            return;
        }
        let turn_id = record["turn_id"].as_str();
        let round_index = record["model_call_round"].as_u64().map(|v| v as usize);
        crate::ag::dev_log::emit(
            "ENT_GW",
            "TRACE",
            turn_id,
            None,
            round_index,
            &format!("gw.model_io.{phase}"),
            &format!("bytes={}", payload_ref.byte_len.unwrap_or(0)),
            Some(payload_ref),
            None,
        );
    }
}

// Rebuild a fixed numeric/hash vocabulary; never persist arbitrary provider objects.
fn completion_accounting(raw: &serde_json::Value) -> serde_json::Value {
    let number = |value: &serde_json::Value| value.as_u64().filter(|n| *n <= 9_007_199_254_740_991);
    let usage = raw.get("usage").filter(|u| u.is_object()).map(|usage| {
        serde_json::json!({"promptTokens":number(&usage["promptTokens"]),
            "completionTokens":number(&usage["completionTokens"]),"totalTokens":number(&usage["totalTokens"]),
            "reasoningTokens":number(&usage["reasoningTokens"]),
            "cacheReadTokens":number(&usage["cacheReadTokens"]),
            "cacheWriteTokens":number(&usage["cacheWriteTokens"])})
    });
    let safe_tool_name = |value: &serde_json::Value| {
        value.as_str()
            .filter(|name| !name.is_empty() && name.len() <= 64)
            .filter(|name| name.bytes().all(|b| b.is_ascii_alphanumeric() || b"_:-.".contains(&b)))
            .map(str::to_owned)
    };
    let pending = raw["pendingToolArguments"].as_array().map(|calls| calls.iter().take(16).map(|call| {
        let hash = call["argumentsSha256"].as_str().filter(|s| s.len()==64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
        serde_json::json!({"toolIndex":number(&call["toolIndex"]),"toolName":safe_tool_name(&call["toolName"]),
            "argumentsUtf8Bytes":number(&call["argumentsUtf8Bytes"]),
            "argumentsSha256":hash,"jsonValid":call["jsonValid"].as_bool()})
    }).collect::<Vec<_>>());
    // 截断时网关可附带有界参数预览；只用于显式 model-io 审计，绝不进入常开 trace。
    let previews = raw["pendingToolArgumentPreviews"].as_array().map(|items| items.iter().take(8).filter_map(|item| {
        let preview = item["preview"].as_str()?;
        Some(serde_json::json!({"toolIndex":number(&item["toolIndex"]),"toolName":safe_tool_name(&item["toolName"]),
            "preview":preview.chars().take(400).collect::<String>()}))
    }).collect::<Vec<_>>());
    serde_json::json!({"requestedMaxTokens":number(&raw["requestedMaxTokens"]),"usage":usage,
        "pendingToolArguments":pending,"pendingToolArgumentPreviews":previews})
}

fn serialized_chars(value: &serde_json::Value) -> usize {
    serde_json::to_string(value)
        .map(|serialized| serialized.chars().count())
        .unwrap_or(0)
}

fn request_shape(messages: &serde_json::Value, tools: &serde_json::Value) -> serde_json::Value {
    let messages_chars = serialized_chars(messages);
    let tools_chars = serialized_chars(tools);
    serde_json::json!({
        "message_count": messages.as_array().map_or(0, Vec::len),
        "tool_count": tools.as_array().map_or(0, Vec::len),
        "serialized_messages_chars": messages_chars,
        "serialized_tools_chars": tools_chars,
        "estimated_input_tokens": (messages_chars + tools_chars + 3) / 4,
    })
}

struct RequestLifecycleTrace {
    enabled: bool,
    model_io_enabled: bool,
    turn_id: String,
    round_index: usize,
    attempt: u32,
    started_at: std::time::Instant,
    terminal_emitted: bool,
}

impl RequestLifecycleTrace {
    fn new(turn_id: &str, round_index: usize) -> Self {
        Self {
            enabled: request_trace_enabled(),
            model_io_enabled: model_io_audit_allowed(
                crate::ag::dev_log::track_b_enabled(),
                std::env::var("BINDER_MODEL_IO_AUDIT").ok().as_deref(),
            ),
            turn_id: turn_id.to_string(),
            round_index,
            attempt: 1,
            started_at: std::time::Instant::now(),
            terminal_emitted: false,
        }
    }

    fn elapsed_ms(&self) -> u64 {
        self.started_at.elapsed().as_millis().min(u64::MAX as u128) as u64
    }

    #[cfg(test)]
    fn record(&self, phase: &str, details: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "trace_marker": "[REQUEST-TRACE]",
            "turn_id": self.turn_id,
            "model_call_round": self.round_index,
            "phase": phase,
            "elapsed_ms": self.elapsed_ms(),
            "details": details,
        })
    }

    fn emit(&self, phase: &str, details: serde_json::Value) {
        if !self.enabled && !crate::ag::dev_log::track_a_enabled() {
            return;
        }
        let level = if phase.contains("error") || phase.contains("failed") || phase.contains("rejected") {
            "ERROR"
        } else {
            "INFO"
        };
        crate::ag::dev_log::emit(
            "ENT_GW",
            level,
            Some(&self.turn_id),
            None,
            Some(self.round_index),
            &format!("gw.{phase}"),
            &format!("elapsed_ms={}", self.elapsed_ms()),
            None,
            Some(details),
        );
    }

    fn model_io_record(
        &self,
        phase: &str,
        details: serde_json::Value,
    ) -> Option<serde_json::Value> {
        self.model_io_enabled.then(|| {
            serde_json::json!({
                "audit_marker": "[MODEL-IO-AUDIT]",
                "version": 1,
                "warning": "LOCAL DEBUG ONLY: contains plaintext prompts, document/history text and model output; do not publish or commit",
                "boundary": "client_gateway_normalized_not_provider_raw_sse",
                "turn_id": self.turn_id,
                "model_call_round": self.round_index,
                "phase": phase,
                "elapsed_ms": self.elapsed_ms(),
                "details": details,
            })
        })
    }

    fn emit_model_io(&self, phase: &str, details: serde_json::Value) {
        if let Some(record) = self.model_io_record(phase, details) {
            emit_model_io_record(&record);
        }
    }

    fn model_io_response(
        &self,
        event: &GatewaySseEvent,
        event_seq: usize,
    ) -> Option<serde_json::Value> {
        if !self.model_io_enabled {
            return None;
        }
        let response = match event {
            GatewaySseEvent::Chunk(text) => serde_json::json!({"text": text}),
            GatewaySseEvent::ToolCalls(calls, _, _, _) => {
                use sha2::{Digest, Sha256};
                serde_json::json!({"tool_calls": calls.iter().map(|call| {
                    let json_error = serde_json::from_str::<serde_json::Value>(&call.arguments)
                        .err().map(|error| serde_json::json!({
                            "category": format!("{:?}", error.classify()),
                            "line": error.line(), "column": error.column(),
                        }));
                    serde_json::json!({
                        "id": call.id, "name": call.name,
                        "arguments": call.arguments,
                        "arguments_utf8_bytes": call.arguments.len(),
                        "arguments_sha256": format!("{:x}", Sha256::digest(call.arguments.as_bytes())),
                        "arguments_json_error": json_error,
                    })
                }).collect::<Vec<_>>()})
            }
            GatewaySseEvent::Done(reason, proof, accounting) => {
                serde_json::json!({"stop_reason": reason,"text_proof":proof,"completion_observation":accounting})
            }
            GatewaySseEvent::Progress(phase) => serde_json::json!({"phase": phase}),
            // Error messages can echo upstream credentials; keep fixed error metadata only.
            GatewaySseEvent::Error(error, _, cause_code) => {
                serde_json::json!({
                    "code": error.code,
                    "retriable": error.retriable,
                    "causeCode": cause_code,
                })
            }
        };
        self.model_io_record(
            "response_event",
            serde_json::json!({
                "event_seq": event_seq, "event": event.kind(), "response": response,
            }),
        )
    }

    fn finish(&mut self, phase: &str, details: serde_json::Value) {
        self.emit(phase, details);
        self.emit_model_io(
            "request_finished",
            serde_json::json!({"terminal_phase": phase}),
        );
        self.terminal_emitted = true;
    }
}

impl Drop for RequestLifecycleTrace {
    fn drop(&mut self) {
        if !self.terminal_emitted {
            self.emit_model_io(
                "request_future_dropped",
                serde_json::json!({
                    "outcome": "not_confirmed_complete",
                }),
            );
        }
        if self.enabled && !self.terminal_emitted {
            self.emit(
                "request_future_dropped",
                serde_json::json!({
                    "outcome": "cancelled_or_aborted",
                }),
            );
        }
    }
}

#[derive(Default)]
struct StreamTraceCounters {
    network_chunk_count: usize,
    received_bytes: usize,
    sse_event_count: usize,
    content_chunk_count: usize,
    content_chars: usize,
    progress_event_count: usize,
    tool_call_event_count: usize,
    malformed_event_count: usize,
    unknown_event_count: usize,
}

pub(crate) struct GatewayStreamFailure {
    message: String,
    timed_out: bool,
}

impl From<reqwest::Error> for GatewayStreamFailure {
    fn from(error: reqwest::Error) -> Self {
        Self {
            message: error.to_string(),
            timed_out: error.is_timeout(),
        }
    }
}

#[cfg(test)]
impl From<String> for GatewayStreamFailure {
    fn from(message: String) -> Self {
        Self {
            message,
            timed_out: false,
        }
    }
}

#[cfg(test)]
impl From<&str> for GatewayStreamFailure {
    fn from(message: &str) -> Self {
        Self::from(message.to_string())
    }
}

fn gateway_stream_error(error: GatewayStreamFailure) -> IpcError {
    if error.timed_out {
        IpcError::new(
            "AG_GW_STREAM_TIMEOUT",
            "模型流在本轮期限内未完整结束；此前操作结果保留，请核对实际效果后显式重试。",
            true,
            false,
        )
    } else {
        IpcError::new(
            "AG_GW_STREAM",
            &format!("流式中断：{}", error.message),
            true,
            false,
        )
    }
}

impl StreamTraceCounters {
    fn to_json(&self) -> serde_json::Value {
        serde_json::json!({
            "network_chunk_count": self.network_chunk_count,
            "received_bytes": self.received_bytes,
            "sse_event_count": self.sse_event_count,
            "content_chunk_count": self.content_chunk_count,
            "content_chars": self.content_chars,
            "progress_event_count": self.progress_event_count,
            "tool_call_event_count": self.tool_call_event_count,
            "malformed_event_count": self.malformed_event_count,
            "unknown_event_count": self.unknown_event_count,
        })
    }
}

pub async fn stream_round<F, O>(
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    on_chunk: F,
    on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    stream_round_with_session(
        None,
        turn_id,
        round_index,
        provider,
        model,
        messages,
        tools,
        on_chunk,
        on_observation,
    )
    .await
}

/// 单轮流式调用；`max_tokens = None` 时按模型容量策略取默认输出预算。
/// 输出预算覆盖只作用于本次请求，不改变 Gate、grant 或任何副作用语义。
pub async fn stream_round_with_session<F, O>(
    session_id: Option<&str>,
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    on_chunk: F,
    on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    stream_round_with_session_and_budget(
        session_id,
        turn_id,
        round_index,
        provider,
        model,
        messages,
        tools,
        None,
        on_chunk,
        on_observation,
    )
    .await
}

fn infer_gateway_purpose(messages: &serde_json::Value, tools: &serde_json::Value) -> &'static str {
    let empty_tools = tools.as_array().is_some_and(Vec::is_empty);
    if empty_tools {
        if let Some(first_sys) = messages
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|msg| msg.get("content"))
            .and_then(serde_json::Value::as_str)
        {
            if first_sys.contains("上下文压缩器") {
                return "compaction";
            }
        }
    }
    "main_turn"
}

fn infer_gateway_max_tokens_tier(output_limit: usize, purpose: &str) -> &'static str {
    // W-3 双层封顶显式契约：与 AG（prompt_runtime.rs 8192/16384）和 GW（compact=8192 / standard=16384）对齐，
    // 绝不因未传 tier 而静默失配，也不自动放行 extended(32768) 绕过思考模式封顶护栏。
    if purpose == "compaction" || output_limit <= 8_192 {
        "compact"
    } else {
        "standard"
    }
}

/// 按 `(turn_id, round_index, purpose)` 追踪同轮重试序号（1, 2, 3, ...），
/// 使 `X-Binder-Attempt` 与网关 `gateway.log` 中的 `attempt` 严格对齐客户端真实重试次数。
fn next_gateway_attempt(turn_id: &str, round_index: usize, purpose: &str) -> u32 {
    use std::collections::VecDeque;
    use std::sync::{Mutex, OnceLock};
    const MAX_TRACKED_ROUNDS: usize = 256;
    static ATTEMPTS: OnceLock<Mutex<VecDeque<(String, usize, String, u32)>>> = OnceLock::new();
    let lock = ATTEMPTS.get_or_init(|| Mutex::new(VecDeque::new()));
    let Ok(mut entries) = lock.lock() else {
        return 1;
    };
    if let Some(pos) = entries
        .iter()
        .position(|(t, r, p, _)| t == turn_id && *r == round_index && p == purpose)
    {
        if let Some(mut item) = entries.remove(pos) {
            item.3 = item.3.saturating_add(1);
            let next = item.3;
            entries.push_back(item);
            return next;
        }
    }
    if entries.len() >= MAX_TRACKED_ROUNDS {
        entries.pop_front();
    }
    entries.push_back((turn_id.to_string(), round_index, purpose.to_string(), 1));
    1
}

fn sanitize_ascii_trace_header(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    if !trimmed.is_empty()
        && trimmed.len() <= 128
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
    {
        Some(trimmed)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct GatewayRoundOptions {
    pub purpose: Option<&'static str>,
    pub disable_thinking: bool,
}

#[allow(clippy::too_many_arguments)]
pub async fn stream_round_with_session_and_budget<F, O>(
    session_id: Option<&str>,
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    max_tokens: Option<usize>,
    on_chunk: F,
    on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    stream_round_with_options(
        session_id,
        turn_id,
        round_index,
        provider,
        model,
        messages,
        tools,
        max_tokens,
        GatewayRoundOptions::default(),
        on_chunk,
        on_observation,
    )
    .await
}

/**
 * @GOV
 * codes:    BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-004
 * type:     RB
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-STATE-001
 * boundary: in=SessionTurnModelMessagesToolsBudgetAndGatewayRoundOptions | out=StreamedRoundOutcomeWithPurposeAndThinkingControl | delegate=stream_round_with_session_and_budget | does_not=bypass_subscription_gate_or_store_provider_key | consumer=BR-ENT-STATE-001
 */
#[allow(clippy::too_many_arguments)]
pub async fn stream_round_with_options<F, O>(
    session_id: Option<&str>,
    turn_id: &str,
    round_index: usize,
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    tools: &serde_json::Value,
    max_tokens: Option<usize>,
    options: GatewayRoundOptions,
    on_chunk: F,
    mut on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    let url = format!("{}/invoke/stream", resolve_gateway_base_url()?);
    let purpose = options
        .purpose
        .unwrap_or_else(|| infer_gateway_purpose(messages, tools));
    let disable_thinking = options.disable_thinking || purpose == "compaction";
    let eval_case_id = crate::ag::dev_log::eval_run_context().1;
    let attempt: u32 = next_gateway_attempt(turn_id, round_index, purpose);
    let mut trace = RequestLifecycleTrace::new(turn_id, round_index);
    trace.attempt = attempt;
    on_observation(
        "runtime_build_observed",
        serde_json::json!({
            "roundIndex": round_index, "clientBuildId": runtime_build_id(),
            "purpose": purpose, "attempt": attempt,
        }),
    )?;
    trace.emit(
        "request_started",
        serde_json::json!({
            "url": &url,
            "provider": provider,
            "model": model,
            "purpose": purpose,
            "attempt": attempt,
            "sessionId": session_id,
            "request": request_shape(messages, tools),
        }),
    );
    // 门禁前置（X-SEQ-001）：随调用上送会话令牌（dev auto-login）；GW 必裁决（PI-AG-GATE-01）。
    let token = ensure_session_token().await?;
    trace.emit(
        "auth_resolved",
        serde_json::json!({
            "token_present": true,
        }),
    );
    let default_output_limit =
        crate::ag::prompt_runtime::model_capacity(provider, model).output_tokens;
    // 不设本端输出硬上限：调用方（长度截断重试/预算回退）给出多少就用多少，
    // 真实天花板由 provider 决定，被拒时由 ag 侧学习并回退。
    let output_limit = max_tokens
        .filter(|limit| *limit > 0)
        .unwrap_or(default_output_limit);
    let (round_deadline, idle_deadline) = model_deadlines(provider, model);
    on_observation(
        "model_request_capacity",
        serde_json::json!({"roundIndex":round_index,"requestedMaxTokens":output_limit,
            "roundDeadlineMs":round_deadline.as_millis(),"streamIdleDeadlineMs":idle_deadline.as_millis()}),
    )?;
    let max_tokens_tier = infer_gateway_max_tokens_tier(output_limit, purpose);
    let mut body = serde_json::json!({
        "provider": provider, "model": model, "messages": messages, "tools": tools, "token": token,
        "max_tokens": output_limit,
        "max_tokens_tier": max_tokens_tier,
        "purpose": purpose,
    });
    if disable_thinking {
        body["disable_thinking"] = serde_json::Value::Bool(true);
    }
    if let Some(sid) = session_id.map(str::trim).filter(|s| !s.is_empty()) {
        body["session_id"] = serde_json::Value::String(sid.to_string());
    }
    // 截断参数预览属于显式开发审计：只有 model-io 开关打开时才允许网关回传正文片段。
    if trace.model_io_enabled {
        body["partial_argument_audit"] = serde_json::Value::Bool(true);
    }

    if trace.model_io_enabled {
        // Whitelist only model-bound fields, never the authenticated HTTP body or headers.
        trace.emit_model_io(
            "request_sending",
            serde_json::json!({
                "provider": provider, "model": model, "messages": messages, "tools": tools,
                "stream": true, "max_tokens": output_limit,
            }),
        );
    }
    let mut req_builder = invocation_client_with_read_timeout(Some(gateway_idle_deadline(idle_deadline)))?
        .post(&url)
        .header("X-Binder-Turn-Id", turn_id)
        .header("X-Binder-Round-Index", round_index.to_string())
        .header("X-Binder-Attempt", attempt.to_string())
        .header("X-Binder-Purpose", purpose)
        .header("X-Binder-Max-Tokens-Tier", max_tokens_tier);
    if let Some(case_id) = eval_case_id.as_deref() {
        req_builder = req_builder.header("X-Binder-Eval-Case", case_id);
    }
    let resp = match req_builder
        .json(&body)
        .timeout(gateway_deadline(round_deadline))
        .send()
        .await
    {
            Ok(r) => r,
            Err(e) => {
                trace.finish(
                    "http_send_failed",
                    serde_json::json!({
                        "error": e.to_string(),
                        "retriable": true,
                    }),
                );
                if !trace.enabled {
                    eprintln!("[ag-gw] ✗ unreachable {url}: {e}");
                }
                return Ok(RoundOutcome::Failed(if e.is_timeout() {
                    IpcError::new(
                    "AG_GW_TIMEOUT",
                    "模型网关在本轮期限内未返回响应；本次调用已停止，请核对实际效果后显式重试。",
                    true,
                    false,
                )
                } else {
                    IpcError::new(
                        "AG_GW_UNREACHABLE",
                        &format!("dev 网关不可达（{url}）：{e}。请先启动 cloud/dev-gateway。"),
                        true,
                        false,
                    )
                }));
            }
        };

    let status = resp.status();
    let response_content_type = resp
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();
    let gateway_build = resp
        .headers()
        .get("x-binder-gateway-build")
        .and_then(|v| v.to_str().ok())
        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()));
    let gw_request_id = resp
        .headers()
        .get("x-binder-request-id")
        .and_then(|v| v.to_str().ok())
        .and_then(sanitize_ascii_trace_header)
        .map(str::to_string);
    on_observation(
        "gateway_build_observed",
        serde_json::json!({
            "roundIndex": round_index,
            "gatewayBuildId": gateway_build,
            "gatewayBuildPresent": gateway_build.is_some(),
            "gwRequestId": gw_request_id,
            "purpose": purpose,
            "attempt": attempt,
        }),
    )?;
    trace.emit(
        "http_response_received",
        serde_json::json!({
            "status": status.as_u16(),
            "content_type": &response_content_type,
            "gwRequestId": gw_request_id,
            "purpose": purpose,
            "attempt": attempt,
            "sessionId": session_id,
        }),
    );

    if !status.is_success() {
        let code = status.as_u16();
        let now_unix_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if let Some(retry_after_ms) = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| parse_retry_after_header_ms(s, now_unix_ms))
        {
            let _ = on_observation(
                "provider_retry_after_observed",
                serde_json::json!({
                    "roundIndex": round_index,
                    "retryAfterMs": retry_after_ms,
                }),
            );
        }
        let body = resp.text().await.unwrap_or_default();
        // 诊断只记状态/内容类型，不把服务端原始响应体写进用户消息或常开日志。
        trace.finish(
            "http_error_response",
            serde_json::json!({
                "status": code,
                "content_type": response_content_type,
                "response_body_chars": body.chars().count(),
            }),
        );
        if !trace.enabled {
            eprintln!(
                "[ag-gw] ✗ HTTP {code} from {url} content-type=\"{response_content_type}\""
            );
        }
        let err = map_gateway_http_error(code, &body);
        let kind = classify_gateway_error(&err, None);
        trace.emit(
            "http_error_classified",
            serde_json::json!({ "kind": format!("{kind:?}"), "code": &err.code }),
        );
        return Ok(RoundOutcome::Failed(err));
    }

    consume_round_stream(resp.bytes_stream(), &mut trace, on_chunk, on_observation).await
}

// Compile-embedded source identity, not the current files on disk or a permission token.
fn runtime_build_id() -> &'static str {
    static ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ID.get_or_init(|| {
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        for source in [
            include_str!("gateway.rs"),
            include_str!("../ag/model_output.rs"),
            include_str!("../ag/turn_tool_loop.rs"),
            include_str!("../ag/turn_loop_batch.rs"),
            include_str!("../ag/turn_loop_budget.rs"),
            include_str!("../ag/turn_loop_provider.rs"),
            include_str!("../ag/turn_core_adapter.rs"),
            include_str!("../ag/turn_runtime.rs"),
            include_str!("../ag/task.rs"),
            include_str!("../ag/prompt_runtime.rs"),
            include_str!("../ag/turn_prompt.rs"),
            include_str!("../ag/edit_projection.rs"),
            include_str!("../ag/edit_types.rs"),
            // 编辑门禁与提案构造也属于运行时契约：纳入构建号，避免"代码变了、构建号没变"
            // 让真实窗口无法证明跑的是哪一版。
            include_str!("../ag/edit_support.rs"),
            include_str!("../ag/block_ops.rs"),
            include_str!("../ag/bdocx_capabilities.rs"),
        ] {
            hash.update(source.as_bytes());
        }
        format!("{:x}", hash.finalize())
    })
}

/**
 * @GOV
 * codes: BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-002
 * type: RB
 * chain: CLOUD-INVOKE
 * rules: BR-ENT-STATE-001
 * boundary: in=GatewayByteStreamChunkAndEvidenceCallbacks | out=RoundOutcomeAndSafeCompletionEvidenceOrCallbackError | does_not=grantCapabilityOrEmitAgentTurnTerminal
 */
// HTTP 与测试字节流共享此解析路径；本函数不产生授权或 AgentTurn 终态。
fn provider_error_diagnostic_category(code: &str) -> Option<&'static str> {
    match code {
        "GW_UPSTREAM_NETWORK_ERR" => Some("network"),
        "AG_GW_STREAM_TIMEOUT" => Some("timeout"),
        "GW_PROVIDER_PROTOCOL" => Some("protocol"),
        "GW_STREAM_ERR" => Some("stream"),
        _ => None,
    }
}

async fn consume_round_stream<S, B, E, F, O>(
    stream: S,
    trace: &mut RequestLifecycleTrace,
    mut on_chunk: F,
    mut on_observation: O,
) -> Result<RoundOutcome, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
    F: FnMut(String) -> Result<(), IpcError>,
    O: FnMut(&str, serde_json::Value) -> Result<(), IpcError>,
{
    use futures_util::StreamExt;
    futures_util::pin_mut!(stream);
    let mut decoder = GatewaySseDecoder::default();
    let mut tool_calls: Vec<GwToolCall> = Vec::new();
    let mut reasoning_state: Option<serde_json::Value> = None;
    let mut final_stop_reason: Option<String> = None;
    let mut counters = StreamTraceCounters::default();
    use sha2::{Digest, Sha256};
    let mut response_text_hash = Sha256::new();
    let mut response_text_bytes = 0usize;

    while let Some(item) = stream.next().await {
        let bytes = match item {
            Ok(b) => b,
            Err(e) => {
                let error = gateway_stream_error(e.into());
                on_observation(
                    "stream_failure_observed",
                    serde_json::json!({
                        "roundIndex":trace.round_index,"code":error.code,"textUtf8Bytes":response_text_bytes,
                        "textSha256":format!("{:x}",response_text_hash.clone().finalize()),
                        "contentChunkCount":counters.content_chunk_count,"providerCompletionSeen":final_stop_reason.is_some(),
                    }),
                )?;
                trace.finish(
                    "stream_transport_failed",
                    serde_json::json!({
                        "code": &error.code,
                        "counters": counters.to_json(),
                    }),
                );
                return Ok(RoundOutcome::Failed(error));
            }
        };
        let bytes = bytes.as_ref();
        counters.network_chunk_count += 1;
        counters.received_bytes += bytes.len();
        if counters.network_chunk_count == 1 {
            trace.emit(
                "first_network_chunk",
                serde_json::json!({
                    "bytes": bytes.len(),
                }),
            );
        }
        decoder.push(bytes);
        while let Some(parsed) = decoder.next_event() {
            let (event, data_chars) = match parsed {
                Ok(parsed) => parsed,
                Err(error) => {
                    counters.malformed_event_count += 1;
                    on_observation(
                        "stream_failure_observed",
                        serde_json::json!({
                            "roundIndex":trace.round_index,"code":error.code,"textUtf8Bytes":response_text_bytes,
                            "textSha256":format!("{:x}",response_text_hash.clone().finalize()),
                            "contentChunkCount":counters.content_chunk_count,"providerCompletionSeen":final_stop_reason.is_some(),
                        }),
                    )?;
                    trace.emit(
                        "malformed_sse_event",
                        serde_json::json!({ "code": &error.code }),
                    );
                    trace.finish("invalid_sse_event", counters.to_json());
                    return Ok(RoundOutcome::Failed(error));
                }
            };
            counters.sse_event_count += 1;
            if let Some(record) = trace.model_io_response(&event, counters.sse_event_count) {
                emit_model_io_record(&record);
            }
            if counters.sse_event_count == 1 {
                trace.emit(
                    "first_sse_event",
                    serde_json::json!({
                        "event": event.kind(),
                        "data_chars": data_chars,
                    }),
                );
            }
            match event {
                GatewaySseEvent::Chunk(text) => {
                    response_text_hash.update(text.as_bytes());
                    response_text_bytes += text.len();
                    counters.content_chunk_count += 1;
                    counters.content_chars += text.chars().count();
                    if counters.content_chunk_count == 1 {
                        trace.emit(
                            "first_content_chunk",
                            serde_json::json!({ "text_chars": text.chars().count() }),
                        );
                    }
                    on_chunk(text)?;
                }
                GatewaySseEvent::Progress(phase) => {
                    counters.progress_event_count += 1;
                    let _ = on_observation(
                        "provider_progress_observed",
                        serde_json::json!({
                            "roundIndex": trace.round_index,
                            "phase": phase,
                        }),
                    );
                    if counters.progress_event_count == 1 {
                        trace.emit(
                            "first_model_progress",
                            serde_json::json!({ "phase": phase }),
                        );
                    }
                }
                GatewaySseEvent::ToolCalls(calls, proofs, usage, rs) => {
                    if let Some(usage_val) = usage {
                        on_observation("provider_usage_observed", usage_val)?;
                    }
                    if rs.is_some() {
                        reasoning_state = rs;
                    }
                    let mut batch_proof_matches = true;
                    for (index, call) in calls.iter().enumerate() {
                        let argument_hash =
                            format!("{:x}", Sha256::digest(call.arguments.as_bytes()));
                        let proof_matches = proofs.as_ref().map(|value| {
                            value.as_array().is_some_and(|items| {
                                items.len() == calls.len()
                                    && items.get(index).is_some_and(|p| {
                                        p["toolIndex"].as_u64() == Some(index as u64)
                                            && p["toolCallId"].as_str() == Some(call.id.as_str())
                                            && p["toolName"].as_str() == Some(call.name.as_str())
                                            && p["argumentsUtf8Bytes"].as_u64()
                                                == Some(call.arguments.len() as u64)
                                            && p["argumentsSha256"].as_str()
                                                == Some(argument_hash.as_str())
                                    })
                            })
                        });
                        batch_proof_matches &= proof_matches != Some(false);
                        let json_error =
                            serde_json::from_str::<serde_json::Value>(&call.arguments).err();
                        on_observation(
                            "tool_arguments_observed",
                            serde_json::json!({
                                "roundIndex":trace.round_index,"toolIndex":index,
                                "toolCallId":call.id,"toolName":call.name,
                                "argumentsUtf8Bytes":call.arguments.len(),
                                "argumentsSha256":argument_hash,
                                "upstreamProofPresent":proofs.is_some(),"upstreamProofMatches":proof_matches,
                                "jsonErrorLine":json_error.as_ref().map(|e|e.line()),
                                "jsonErrorColumn":json_error.as_ref().map(|e|e.column()),
                            }),
                        )?;
                    }
                    if !batch_proof_matches {
                        return Ok(RoundOutcome::Failed(incomplete_sse_event(
                            "上下游工具参数摘要或身份不一致；本批未执行，不能继续使用",
                        )));
                    }
                    counters.tool_call_event_count += 1;
                    trace.emit(
                        "tool_calls_received",
                        serde_json::json!({
                            "event_tool_call_count": calls.len(),
                            "accepted_tool_call_count": calls.len(),
                            "accepted_tool_names": calls.iter().map(|call| call.name.as_str()).collect::<Vec<_>>(),
                        }),
                    );
                    tool_calls = calls;
                }
                GatewaySseEvent::Done(reason, proof, mut accounting) => {
                    // 参数预览属于显式审计内容：先从常开观测中剥离，只有 model-io 开关可写。
                    let partial_argument_previews = accounting
                        .as_mut()
                        .and_then(|value| value.as_object_mut())
                        .and_then(|object| object.remove("pendingToolArgumentPreviews"))
                        .filter(|value| !value.is_null());
                    if let Some(mut accounting) = accounting {
                        if let Some(usage_val) = accounting.get("usage").filter(|v| v.is_object()).cloned() {
                            on_observation("provider_usage_observed", usage_val)?;
                        }
                        accounting["roundIndex"] = trace.round_index.into();
                        on_observation("provider_capacity_observed", accounting)?;
                    }
                    let client_hash = format!("{:x}", response_text_hash.clone().finalize());
                    let proof_matches = proof.as_ref().map(|proof| {
                        proof["textUtf8Bytes"].as_u64() == Some(response_text_bytes as u64)
                            && proof["textSha256"].as_str() == Some(client_hash.as_str())
                            && proof["contentDeltaCount"].as_u64()
                                == Some(counters.content_chunk_count as u64)
                    });
                    on_observation(
                        "provider_completion_observed",
                        serde_json::json!({
                            "roundIndex":trace.round_index,"stopReason":reason,
                            "upstreamProofPresent":proof.is_some(),"upstreamProofMatches":proof_matches,
                            "textUtf8Bytes":response_text_bytes,"textSha256":client_hash,
                            "contentChunkCount":counters.content_chunk_count,
                        }),
                    )?;
                    if proof_matches == Some(false) {
                        return Ok(RoundOutcome::Failed(incomplete_sse_event(
                            "上下游正文摘要不一致；已保留接收片段，不能确认响应完整",
                        )));
                    }
                    if matches!(reason.as_str(), "length" | "max_tokens") {
                        if let Some(previews) = partial_argument_previews {
                            trace.emit_model_io(
                                "partial_tool_arguments",
                                serde_json::json!({
                                    "roundIndex": trace.round_index,
                                    "stopReason": &reason,
                                    "previews": previews,
                                }),
                            );
                        }
                        return Ok(RoundOutcome::Failed(incomplete_sse_event(
                            &format!("模型输出因长度限制提前结束（{reason}）；回答或工具参数不完整，不能标记为完成。已有执行结果保留，请核对后明确继续。"),
                        )));
                    }
                    if reason == "content_filter" {
                        // content_filter 属于确定性策略终止，非瞬时流中断，不可自动重试。
                        return Ok(RoundOutcome::Failed(IpcError::new(
                            "AG_CONTENT_FILTERED",
                            "模型因内容安全策略提前停止，请调整输入后重试。",
                            false,
                            false,
                        )));
                    }
                    // 仅记录 provider stop reason；唯一 wire 终态由上层 Runtime 发射。
                    final_stop_reason = Some(reason.clone());
                    trace.emit(
                        "provider_done",
                        serde_json::json!({
                            "stop_reason": reason,
                            "pending_tool_call_count": 0,
                        }),
                    );
                }
                GatewaySseEvent::Error(error, retry_after_ms, cause_code) => {
                    if let Some(ms) = retry_after_ms {
                        let _ = on_observation(
                            "provider_retry_after_observed",
                            serde_json::json!({
                                "roundIndex": trace.round_index,
                                "retryAfterMs": ms,
                            }),
                        );
                    }
                    let diagnostic_category = provider_error_diagnostic_category(&error.code);
                    trace.finish(
                        "provider_error",
                        serde_json::json!({
                            "code": &error.code,
                            "retriable": error.retriable,
                            "causeCode": cause_code,
                            "category": diagnostic_category,
                            "attempt": trace.attempt,
                            "counters": counters.to_json(),
                        }),
                    );
                    return Ok(RoundOutcome::Failed(error));
                }
            }
        }
    }

    if let Err(error) = decoder.finish() {
        on_observation(
            "stream_failure_observed",
            serde_json::json!({
                "roundIndex":trace.round_index,"code":error.code,"textUtf8Bytes":response_text_bytes,
                "textSha256":format!("{:x}",response_text_hash.clone().finalize()),
                "contentChunkCount":counters.content_chunk_count,"providerCompletionSeen":final_stop_reason.is_some(),
            }),
        )?;
        trace.finish("stream_completion_invalid", counters.to_json());
        return Ok(RoundOutcome::Failed(error));
    }
    let text_hash = format!("{:x}", response_text_hash.finalize());
    on_observation(
        "stream_completion_observed",
        serde_json::json!({
            "roundIndex":trace.round_index,"stopReason":final_stop_reason,
            "textUtf8Bytes":response_text_bytes,"textSha256":text_hash,
            "contentChunkCount":counters.content_chunk_count,
            "providerCompletionSeen":true,"toolCallCount":tool_calls.len(),
            "contentBasis":"normalized_content_including_control",
        }),
    )?;
    trace.emit_model_io(
        "response_text_fingerprint",
        serde_json::json!({
            "text_utf8_bytes":response_text_bytes,
            "text_sha256":text_hash,
            "complete_stream":true,
        }),
    );
    if !tool_calls.is_empty() {
        trace.finish(
            "request_completed",
            serde_json::json!({
                "outcome": "tool_calls",
                "tool_call_count": tool_calls.len(),
                "counters": counters.to_json(),
            }),
        );
        return Ok(RoundOutcome::ToolCalls(tool_calls, reasoning_state));
    }
    let Some(stop_reason) = final_stop_reason else {
        return Ok(RoundOutcome::Failed(incomplete_sse_event(
            "模型响应缺少完成事件",
        )));
    };
    trace.finish(
        "request_completed",
        serde_json::json!({
            "outcome": "done",
            "stop_reason": &stop_reason,
            "counters": counters.to_json(),
        }),
    );
    Ok(RoundOutcome::Done { stop_reason })
}

/// 测试仅替换字节来源，不替换生产 SSE 解析或调用方回调；无发布构建入口。
#[cfg(test)]
pub(crate) async fn fixed_round_stream<S, B, E, F>(
    stream: S,
    on_chunk: F,
) -> Result<RoundOutcome, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
    F: FnMut(String) -> Result<(), IpcError>,
{
    let mut trace = RequestLifecycleTrace {
        enabled: false,
        model_io_enabled: false,
        turn_id: "fixed-stream-test".into(),
        round_index: 1,
        attempt: 1,
        started_at: std::time::Instant::now(),
        terminal_emitted: false,
    };
    consume_round_stream(stream, &mut trace, on_chunk, |_, _| Ok(())).await
}

/// 零外部依赖的异步取消令牌（`Arc<Mutex<(cancelled, waker)>>`），供 AG-ASSIST 在途取消与单飞抢占复用。
#[derive(Clone, Default)]
pub struct AssistCancelSignal {
    inner: std::sync::Arc<std::sync::Mutex<(bool, Option<std::task::Waker>)>>,
}

impl AssistCancelSignal {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        let waker = if let Ok(mut guard) = self.inner.lock() {
            guard.0 = true;
            guard.1.take()
        } else {
            None
        };
        if let Some(waker) = waker {
            waker.wake();
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.inner.lock().map(|guard| guard.0).unwrap_or(true)
    }

    pub fn cancelled(&self) -> AssistCancelledFuture {
        AssistCancelledFuture {
            signal: self.clone(),
        }
    }
}

pub struct AssistCancelledFuture {
    signal: AssistCancelSignal,
}

impl std::future::Future for AssistCancelledFuture {
    type Output = ();

    fn poll(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<()> {
        if let Ok(mut guard) = self.signal.inner.lock() {
            if guard.0 {
                return std::task::Poll::Ready(());
            }
            guard.1 = Some(cx.waker().clone());
            std::task::Poll::Pending
        } else {
            std::task::Poll::Ready(())
        }
    }
}

fn assist_cancelled_error() -> IpcError {
    IpcError::new("AG_ASSIST_CANCELLED", "辅助请求已取消", false, false)
}

async fn consume_assist_stream<S, B, E>(
    stream: S,
    cancel: Option<&AssistCancelSignal>,
    mut on_chunk: Option<&mut (dyn FnMut(&str) + Send)>,
) -> Result<String, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
{
    use futures_util::future::{select, Either};
    use futures_util::StreamExt;
    futures_util::pin_mut!(stream);
    let mut decoder = GatewaySseDecoder::default();
    let mut out = String::new();
    loop {
        if cancel.is_some_and(AssistCancelSignal::is_cancelled) {
            return Err(assist_cancelled_error());
        }
        let next_item = if let Some(sig) = cancel {
            let cancel_fut = sig.cancelled();
            let next_fut = stream.next();
            futures_util::pin_mut!(cancel_fut);
            futures_util::pin_mut!(next_fut);
            match select(cancel_fut, next_fut).await {
                Either::Left(((), _)) => return Err(assist_cancelled_error()),
                Either::Right((item, _)) => item,
            }
        } else {
            stream.next().await
        };
        let Some(item) = next_item else {
            break;
        };
        let bytes = item.map_err(|error| gateway_stream_error(error.into()))?;
        decoder.push(bytes.as_ref());
        while let Some(parsed) = decoder.next_event() {
            match parsed?.0 {
                GatewaySseEvent::Chunk(text) => {
                    if let Some(cb) = on_chunk.as_deref_mut() {
                        cb(&text);
                    }
                    out.push_str(&text);
                }
                GatewaySseEvent::Progress(_) => {}
                GatewaySseEvent::Done(reason, _, _) => {
                    if reason == "content_filter" {
                        return Err(IpcError::new(
                            "AG_CONTENT_FILTERED",
                            "模型因内容安全策略提前停止，请调整输入后重试。",
                            false,
                            false,
                        ));
                    }
                    if matches!(reason.as_str(), "length" | "max_tokens") {
                        return Err(incomplete_sse_event("模型在完整答复前停止，不能标记为完成"));
                    }
                }
                GatewaySseEvent::ToolCalls(..) => {
                    return Err(invalid_sse_event("辅助产出不接受工具请求"));
                }
                GatewaySseEvent::Error(error, _, _) => return Err(error),
            }
        }
    }
    decoder.finish()?;
    Ok(out)
}

#[cfg(test)]
async fn fixed_assist_stream<S, B, E>(stream: S) -> Result<String, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
{
    consume_assist_stream(stream, None, None).await
}

/// 单次辅助产出（SM-AG-03 Requesting · 无工具）：POST dev GW `/invoke/stream`，累积 chunk
/// 文本并可选实时回调 `on_chunk` 流式推送前端；支持 `max_tokens` 封顶、`cancel` 实时中止与流式 idle 看门狗。
pub async fn assist_complete(
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    max_tokens: Option<usize>,
    cancel: Option<&AssistCancelSignal>,
) -> Result<String, IpcError> {
    assist_complete_stream(provider, model, messages, max_tokens, cancel, None).await
}

pub async fn assist_complete_stream(
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    max_tokens: Option<usize>,
    cancel: Option<&AssistCancelSignal>,
    on_chunk: Option<&mut (dyn FnMut(&str) + Send)>,
) -> Result<String, IpcError> {
    use futures_util::future::{select, Either};
    if cancel.is_some_and(AssistCancelSignal::is_cancelled) {
        return Err(assist_cancelled_error());
    }
    let url = format!("{}/invoke/stream", resolve_gateway_base_url()?);
    let token = ensure_session_token().await?;
    let mut body = serde_json::json!({
        "provider": provider, "model": model, "messages": messages, "tools": [], "token": token
    });
    if let Some(limit) = max_tokens.filter(|&n| n > 0) {
        body["max_tokens"] = serde_json::json!(limit);
    }
    let send_fut = invocation_client_with_read_timeout(Some(gateway_idle_deadline(
        ASSIST_IDLE_DEADLINE,
    )))?
    .post(&url)
    .json(&body)
    .timeout(gateway_deadline(ASSIST_DEADLINE))
    .send();
    let resp_result = if let Some(sig) = cancel {
        let cancel_fut = sig.cancelled();
        futures_util::pin_mut!(cancel_fut);
        futures_util::pin_mut!(send_fut);
        match select(cancel_fut, send_fut).await {
            Either::Left(((), _)) => return Err(assist_cancelled_error()),
            Either::Right((res, _)) => res,
        }
    } else {
        send_fut.await
    };
    let resp = resp_result.map_err(|e| {
        IpcError::new(
            "AG_GW_UNREACHABLE",
            &format!("dev 网关不可达（{url}）：{e}"),
            true,
            false,
        )
    })?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(map_gateway_http_error(code, &body));
    }

    consume_assist_stream(resp.bytes_stream(), cancel, on_chunk).await
}

/// dev GW `/models` 返回的预设模型条目（TERM-AG-010，桌面端仅消费；可选携带 V2 声明式能力/容量元数据）。
#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct PresetModel {
    pub provider: String,
    pub model: String,
    pub label: String,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub driver: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<serde_json::Value>,
}

/// 已从 `/models` 同步的运行时模型目录缓存（Adapter V2 SSOT）：供 `prompt_runtime` / `vision_tools` 动态读取
/// `limits` 与 `capabilities`，离线或未拉取时平滑回退内置保守表。
static MODEL_CATALOG_CACHE: std::sync::OnceLock<std::sync::RwLock<Vec<PresetModel>>> =
    std::sync::OnceLock::new();
static MODEL_CATALOG_SNAPSHOT_DIR: std::sync::OnceLock<
    std::sync::Mutex<Option<std::path::PathBuf>>,
> = std::sync::OnceLock::new();
static MODEL_CATALOG_LIVE_SYNCED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

const MODEL_CATALOG_SNAPSHOT_FILENAME: &str = "ent-model-catalog-cache.json";
const MODEL_CATALOG_WARMUP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

#[cfg(test)]
thread_local! {
    static TEST_MODEL_CATALOG_CACHE: std::cell::RefCell<
        Option<std::sync::Arc<std::sync::RwLock<Vec<PresetModel>>>>,
    > = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) fn with_isolated_model_catalog_cache_sync<R>(f: impl FnOnce() -> R) -> R {
    struct Restore(Option<std::sync::Arc<std::sync::RwLock<Vec<PresetModel>>>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_MODEL_CATALOG_CACHE.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    let isolated = std::sync::Arc::new(std::sync::RwLock::new(Vec::new()));
    let previous = TEST_MODEL_CATALOG_CACHE.with(|slot| slot.replace(Some(isolated)));
    let _restore = Restore(previous);
    f()
}

#[cfg(test)]
pub(crate) async fn with_isolated_model_catalog_cache<F: std::future::Future>(
    future: F,
) -> F::Output {
    struct Restore(Option<std::sync::Arc<std::sync::RwLock<Vec<PresetModel>>>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_MODEL_CATALOG_CACHE.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    let isolated = std::sync::Arc::new(std::sync::RwLock::new(Vec::new()));
    futures_util::pin_mut!(future);
    futures_util::future::poll_fn(|cx| {
        let previous = TEST_MODEL_CATALOG_CACHE
            .with(|slot| slot.replace(Some(std::sync::Arc::clone(&isolated))));
        let _restore = Restore(previous);
        future.as_mut().poll(cx)
    })
    .await
}

fn model_catalog_cache() -> &'static std::sync::RwLock<Vec<PresetModel>> {
    MODEL_CATALOG_CACHE.get_or_init(|| std::sync::RwLock::new(Vec::new()))
}

fn with_model_catalog_read<R>(f: impl FnOnce(&[PresetModel]) -> R) -> Option<R> {
    #[cfg(test)]
    if let Some(isolated) = TEST_MODEL_CATALOG_CACHE.with(|slot| slot.borrow().clone()) {
        return isolated.read().ok().map(|guard| f(&guard));
    }
    model_catalog_cache().read().ok().map(|guard| f(&guard))
}

fn with_model_catalog_write<R>(f: impl FnOnce(&mut Vec<PresetModel>) -> R) -> Option<R> {
    #[cfg(test)]
    if let Some(isolated) = TEST_MODEL_CATALOG_CACHE.with(|slot| slot.borrow().clone()) {
        return isolated.write().ok().map(|mut guard| f(&mut guard));
    }
    model_catalog_cache()
        .write()
        .ok()
        .map(|mut guard| f(&mut guard))
}

pub fn set_model_catalog_snapshot_dir(dir: std::path::PathBuf) {
    let lock = MODEL_CATALOG_SNAPSHOT_DIR.get_or_init(|| std::sync::Mutex::new(None));
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(dir);
    }
}

fn configured_model_catalog_snapshot_dir() -> Option<std::path::PathBuf> {
    MODEL_CATALOG_SNAPSHOT_DIR
        .get()
        .and_then(|lock| lock.lock().ok().and_then(|guard| guard.clone()))
}

pub(crate) fn model_catalog_snapshot_path(dir: &std::path::Path) -> std::path::PathBuf {
    dir.join(MODEL_CATALOG_SNAPSHOT_FILENAME)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-008
 * type:     EFFECT
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=SnapshotPathAndPublicPresetModels | out=AtomicPersistedModelCatalogSnapshotFile | effect=fs_write | does_not=storeSecretsOrSubscriptionVerdicts | consumer=BR-AG-DATA-019
 */
/// 持久化 L3 公开模型目录快照（仅含 `/models` 公开元数据，不含任何密钥或门禁裁决；X-FORBID-001/002）。
pub fn persist_model_catalog_snapshot(path: &std::path::Path, models: &[PresetModel]) {
    if models.is_empty() {
        return;
    }
    let Ok(bytes) = serde_json::to_vec(models) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    static SNAPSHOT_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = SNAPSHOT_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_path = path.with_extension(format!("json.tmp.{}.{}", std::process::id(), seq));
    if std::fs::write(&tmp_path, bytes).is_ok() {
        if std::fs::rename(&tmp_path, path).is_err() {
            let _ = std::fs::remove_file(&tmp_path);
        }
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-003
 * type:     QUERY
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=SnapshotPath | out=HydratedMissingModelDescriptorCount | effect=fs_read_only | does_not=overwriteLiveGatewayCatalog | consumer=BR-AG-DATA-019
 */
/// 从本地持久化快照回灌 L3 模型目录缓存（仅补充缓存中缺失的 `(provider, model)`，不覆盖本进程已同步的实时目录）。
pub fn hydrate_model_catalog_from_snapshot(path: &std::path::Path) -> usize {
    let Ok(raw) = std::fs::read(path) else {
        return 0;
    };
    let Ok(models) = serde_json::from_slice::<Vec<PresetModel>>(&raw) else {
        return 0;
    };
    merge_model_catalog_if_absent(models)
}

fn merge_model_catalog_if_absent(models: Vec<PresetModel>) -> usize {
    with_model_catalog_write(|guard| {
        let mut added = 0usize;
        for entry in models {
            let p = entry.provider.trim();
            let m = entry.model.trim();
            if p.is_empty() || m.is_empty() {
                continue;
            }
            let exists = guard.iter().any(|existing| {
                existing.provider.eq_ignore_ascii_case(p) && existing.model.eq_ignore_ascii_case(m)
            });
            if !exists {
                guard.push(entry);
                added += 1;
            }
        }
        added
    })
    .unwrap_or(0)
}

/// 将前端已同步的 L3 `modelDescriptor` 兜底注入后端缓存（仅在 `(provider, model)` 尚未命中时写入，
/// 绝不覆盖已从网关实时同步的目录条目）。
pub fn seed_model_descriptor_if_absent(descriptor: PresetModel) -> bool {
    merge_model_catalog_if_absent(vec![descriptor]) > 0
}

pub(crate) fn should_warm_model_catalog_on_turn_start() -> bool {
    shared_session_cache_enabled()
}

pub fn cached_model_catalog() -> Vec<PresetModel> {
    with_model_catalog_read(|entries| entries.to_vec()).unwrap_or_default()
}

pub fn cached_model_descriptor(provider: &str, model: &str) -> Option<PresetModel> {
    let p = provider.trim().to_ascii_lowercase();
    let m = model.trim().to_ascii_lowercase();
    with_model_catalog_read(|entries| {
        entries
            .iter()
            .find(|entry| {
                entry.provider.eq_ignore_ascii_case(&p) && entry.model.eq_ignore_ascii_case(&m)
            })
            .cloned()
    })
    .flatten()
}

/// 运行时模态能力实测/自学习缓存（BR-AG-DATA-019 / TERM-AG-031）。
static CAPABILITY_RESOLUTION_CACHE: std::sync::OnceLock<
    std::sync::RwLock<std::collections::HashMap<(String, String), crate::types::ModelCapabilityResolution>>,
> = std::sync::OnceLock::new();

fn capability_resolution_cache() -> &'static std::sync::RwLock<
    std::collections::HashMap<(String, String), crate::types::ModelCapabilityResolution>,
> {
    CAPABILITY_RESOLUTION_CACHE.get_or_init(|| std::sync::RwLock::new(std::collections::HashMap::new()))
}

pub fn cached_capability_resolution(
    provider: &str,
    model: &str,
) -> Option<crate::types::ModelCapabilityResolution> {
    let key = (
        provider.trim().to_ascii_lowercase(),
        model.trim().to_ascii_lowercase(),
    );
    capability_resolution_cache()
        .read()
        .ok()
        .and_then(|guard| guard.get(&key).cloned())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-001
 * type:     EFFECT
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=ProviderModelAndModalitySupportState | out=CachedModelCapabilityResolution | effect=memory | does_not=persistSecretOrOverrideUserExplicitSetting
 */
pub fn record_runtime_vision_support(
    provider: &str,
    model: &str,
    vision: crate::types::ModalitySupportState,
    source: &str,
) {
    let key = (
        provider.trim().to_ascii_lowercase(),
        model.trim().to_ascii_lowercase(),
    );
    if key.0.is_empty() || key.1.is_empty() {
        return;
    }
    if let Ok(mut guard) = capability_resolution_cache().write() {
        guard.insert(
            key,
            crate::types::ModelCapabilityResolution {
                vision,
                pdf: None,
                source: source.to_string(),
                verified_at: std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .map(|d| d.as_secs().to_string()),
                ttl_secs: Some(7 * 24 * 3600),
                message: None,
            },
        );
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-002
 * type:     QUERY
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=ProviderModelAndSessionToken | out=ProbedModelCapabilityResolution | effect=network | does_not=leakPlaintextApiKeyOrFalseMarkTransientErrorUnsupported
 */
fn probe_capability_http_error(status_code: u16, body: &str) -> Option<IpcError> {
    if status_code == 401 || status_code == 403 {
        Some(map_gateway_http_error(status_code, body))
    } else {
        None
    }
}

/// L2 1x1 PNG 主动视觉能力探针（POST /models/probe，BR-AG-DATA-019）。
pub async fn probe_model_capabilities(
    provider: &str,
    model: &str,
    token: Option<&str>,
) -> Result<crate::types::ModelCapabilityResolution, IpcError> {
    let url = format!("{}/models/probe", resolve_gateway_base_url()?);
    let mut req = pooled_gateway_client()?
        .post(&url)
        .timeout(gateway_deadline(GATE_REQUEST_DEADLINE))
        .json(&serde_json::json!({
            "provider": provider.trim(),
            "model": model.trim(),
        }));
    if let Some(t) = token.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.bearer_auth(t);
    }
    let resp = req.send().await.map_err(|e| {
        IpcError::new(
            "AG_GW_UNREACHABLE",
            &format!("无法连接网关执行视觉能力探测（{url}）：{e}"),
            true,
            false,
        )
    })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        if let Some(error) = probe_capability_http_error(status, &body) {
            return Err(error);
        }
        return Ok(crate::types::ModelCapabilityResolution {
            vision: crate::types::ModalitySupportState::Unknown,
            pdf: None,
            source: "active_probe".to_string(),
            verified_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|d| d.as_secs().to_string()),
            ttl_secs: Some(300),
            message: Some("探测接口暂不可用，保持 unknown".to_string()),
        });
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| {
        IpcError::new(
            "AG_GW_BAD_RESPONSE",
            &format!("视觉能力探测响应无法解析：{e}"),
            true,
            false,
        )
    })?;
    let vision = match body.get("vision").and_then(|v| v.as_str()) {
        Some("supported") => crate::types::ModalitySupportState::Supported,
        Some("unsupported") => crate::types::ModalitySupportState::Unsupported,
        _ => crate::types::ModalitySupportState::Unknown,
    };
    let resolution = crate::types::ModelCapabilityResolution {
        vision,
        pdf: None,
        source: body
            .get("source")
            .and_then(|v| v.as_str())
            .unwrap_or("active_probe")
            .to_string(),
        verified_at: body
            .get("verifiedAt")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        ttl_secs: body.get("ttlSecs").and_then(|v| v.as_u64()),
        message: body
            .get("message")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
    };
    if vision != crate::types::ModalitySupportState::Unknown {
        record_runtime_vision_support(provider, model, vision, &resolution.source);
    }
    Ok(resolution)
}

/// 拉取预设模型清单（GET /models，TERM-AG-010）：只读清单，不鉴权（dev）；订阅档位映射归正式
/// 云 GW/LIC。供 AG-MODEL-CATALOG 注册表合并（BR-AG-DATA-006）。失败回统一错误，由调用方决定是否缓存。
pub async fn fetch_models() -> Result<Vec<PresetModel>, IpcError> {
    let snapshot_dir = if shared_session_cache_enabled() {
        configured_model_catalog_snapshot_dir()
    } else {
        None
    };
    fetch_models_with_timeout(
        gateway_deadline(GATE_REQUEST_DEADLINE),
        snapshot_dir.as_deref(),
        None,
        false,
    )
    .await
}

/// 手动/显式刷新入口（P1-08）：携带当前有效 Bearer（如有），使 BYOK-only 账号可见其模型；
/// `force_refresh=true` 重置 `LIVE_SYNCED`，空 200 保留内存缓存并允许后续再次刷新。
pub async fn fetch_preset_models(force_refresh: bool) -> Result<Vec<PresetModel>, IpcError> {
    let snapshot_dir = if shared_session_cache_enabled() {
        configured_model_catalog_snapshot_dir()
    } else {
        None
    };
    let token = ensure_session_token().await.ok();
    fetch_models_with_timeout(
        gateway_deadline(GATE_REQUEST_DEADLINE),
        snapshot_dir.as_deref(),
        token.as_deref(),
        force_refresh,
    )
    .await
}

fn mark_model_catalog_not_synced() {
    if shared_session_cache_enabled() {
        MODEL_CATALOG_LIVE_SYNCED.store(false, std::sync::atomic::Ordering::Release);
    }
}

async fn fetch_models_with_timeout(
    timeout: std::time::Duration,
    snapshot_dir: Option<&std::path::Path>,
    bearer: Option<&str>,
    force_refresh: bool,
) -> Result<Vec<PresetModel>, IpcError> {
    let url = format!("{}/models", resolve_gateway_base_url()?);
    if force_refresh {
        mark_model_catalog_not_synced();
    }
    let mut request = pooled_gateway_client()?.get(&url).timeout(timeout);
    if let Some(token) = bearer.map(str::trim).filter(|token| !token.is_empty()) {
        request = request.bearer_auth(token);
    }
    let resp = request.send().await.map_err(|_| {
        mark_model_catalog_not_synced();
        IpcError::new(
            "AG_GW_UNREACHABLE",
            "无法连接模型目录网关，请检查网络或本地网关是否启动。",
            true,
            false,
        )
    })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        mark_model_catalog_not_synced();
        return Err(map_gateway_http_error(status, &body));
    }
    let body: serde_json::Value = resp.json().await.map_err(|_| {
        mark_model_catalog_not_synced();
        IpcError::new(
            "AG_GW_BAD_RESPONSE",
            "预设清单响应无法解析，请稍后重试。",
            true,
            false,
        )
    })?;
    let arr = body
        .get("models")
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    let models: Vec<PresetModel> = arr
        .iter()
        .filter_map(|m| serde_json::from_value::<PresetModel>(m.clone()).ok())
        .collect();
    if !arr.is_empty() && models.is_empty() {
        mark_model_catalog_not_synced();
        return Err(IpcError::new(
            "AG_GW_BAD_RESPONSE",
            "模型目录响应字段不完整，请稍后重试。",
            true,
            false,
        ));
    }
    if models.is_empty() {
        // 空 200 不是权限结论，也不应覆盖已有内存缓存/旧快照；只解除同步锁，允许下次刷新。
        mark_model_catalog_not_synced();
        return Ok(models);
    }
    let _ = with_model_catalog_write(|guard| {
        *guard = models.clone();
    });
    if shared_session_cache_enabled() {
        MODEL_CATALOG_LIVE_SYNCED.store(true, std::sync::atomic::Ordering::Release);
    }
    if let Some(dir) = snapshot_dir {
        persist_model_catalog_snapshot(&model_catalog_snapshot_path(dir), &models);
    }
    Ok(models)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-007
 * type:     EFFECT
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031, TERM-AG-010
 * boundary: in=ProviderModelAndOptionalSnapshotDir | out=ModelCatalogWarmBool | effect=fs,network | does_not=storeSecretOrCacheGateVerdictOrHardcodeDisableVision
 */
/// Wave 4 F2（BR-AG-DATA-019）：回合初始化冷启动 L3 模型目录预热。
/// 顺序：内存缓存命中 → 本地持久化 L3 快照（`<app_data_dir>/ent-model-catalog-cache.json`，并异步刷新一次最新目录）
/// → 网关 `GET /models`（短超时 2s 落盘）；彻底消除首轮 `cached_model_descriptor` 为空导致的 `Unknown → true` 视觉能力抖动。
pub async fn ensure_model_catalog_for(
    provider: &str,
    model: &str,
    snapshot_dir: Option<&std::path::Path>,
) -> bool {
    if cached_model_descriptor(provider, model).is_some() {
        return true;
    }
    let resolved_dir = snapshot_dir
        .map(|p| p.to_path_buf())
        .or_else(|| {
            if shared_session_cache_enabled() {
                configured_model_catalog_snapshot_dir()
            } else {
                None
            }
        });
    if let Some(dir) = resolved_dir.as_deref() {
        let hydrated = hydrate_model_catalog_from_snapshot(&model_catalog_snapshot_path(dir));
        if hydrated > 0 && cached_model_descriptor(provider, model).is_some() {
            #[cfg(not(test))]
            if shared_session_cache_enabled()
                && !MODEL_CATALOG_LIVE_SYNCED.swap(true, std::sync::atomic::Ordering::AcqRel)
            {
                let bg_dir = dir.to_path_buf();
                tokio::spawn(async move {
                    if fetch_models_with_timeout(
                        std::time::Duration::from_secs(3),
                        Some(bg_dir.as_path()),
                        None,
                        false,
                    )
                    .await
                    .is_err()
                    {
                        MODEL_CATALOG_LIVE_SYNCED
                            .store(false, std::sync::atomic::Ordering::Release);
                    }
                });
            }
            return true;
        }
    }
    let _ = fetch_models_with_timeout(
        gateway_deadline(MODEL_CATALOG_WARMUP_TIMEOUT),
        resolved_dir.as_deref(),
        None,
        false,
    )
    .await;
    cached_model_descriptor(provider, model).is_some()
}

/**
 * @GOV
 * codes:    BR-AG-DATA-015-EFFECT-AG-AG-TOOL-099
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-015
 * term_ref: TERM-CLOUD-002, TERM-CLOUD-003
 * boundary: in=AuthorizedWebResearchEndpointAndPayloadAndSessionToken | out=GatewayWebResearchJsonOrUnifiedError | effect=network | does_not=sendLocalWorkspaceContentOrBypassGate | consumer=BR-AG-DATA-015,BR-AG-VERIFY-001
 */
/// 经 AI 网关代理受控网络研究请求（`/v1/web/search` 或 `/v1/web/fetch`）：
/// 复走会话令牌与订阅门禁，仅发送查询词或公开 URL，客户端不持搜索密钥（X-FORBID-001）。
pub async fn invoke_web_research(
    endpoint: &str,
    mut payload: serde_json::Value,
    timeout: std::time::Duration,
    cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<serde_json::Value, IpcError> {
    use std::sync::atomic::Ordering;
    if cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "当前回合已取消",
            false,
            false,
        ));
    }
    let token = ensure_session_token().await?;
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("token".to_string(), serde_json::Value::String(token));
    }
    use futures_util::future::{select, Either};
    let url = format!("{}{}", resolve_gateway_base_url()?, endpoint);
    let client = invocation_client()?;
    let wait_cancel = async {
        while !cancelled.load(Ordering::Acquire) {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    };
    let send_fut = client.post(&url).json(&payload).timeout(timeout).send();
    futures_util::pin_mut!(wait_cancel);
    futures_util::pin_mut!(send_fut);
    let resp = match select(send_fut, wait_cancel).await {
        Either::Right(_) => {
            return Err(IpcError::new(
                "AG_TURN_CANCELLED",
                "当前回合已取消",
                false,
                false,
            ));
        }
        Either::Left((res, _)) => res.map_err(|e| {
            let code = if e.is_timeout() {
                "AG_WEB_TIMEOUT"
            } else {
                "AG_GW_UNREACHABLE"
            };
            IpcError::new(
                code,
                &format!("网络研究网关请求失败（{endpoint}）：{e}"),
                true,
                false,
            )
        })?,
    };
    if cancelled.load(Ordering::Acquire) {
        return Err(IpcError::new(
            "AG_TURN_CANCELLED",
            "当前回合已取消",
            false,
            false,
        ));
    }
    let status = resp.status();
    let wait_cancel_body = async {
        while !cancelled.load(Ordering::Acquire) {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    };
    let body_fut = resp.json::<serde_json::Value>();
    futures_util::pin_mut!(wait_cancel_body);
    futures_util::pin_mut!(body_fut);
    let body: serde_json::Value = match select(body_fut, wait_cancel_body).await {
        Either::Right(_) => {
            return Err(IpcError::new(
                "AG_TURN_CANCELLED",
                "当前回合已取消",
                false,
                false,
            ));
        }
        Either::Left((parsed, _)) => parsed.map_err(|e| {
            IpcError::new(
                "AG_WEB_BAD_RESPONSE",
                &format!("网络研究网关响应解析失败：{e}"),
                true,
                false,
            )
        })?,
    };
    if !status.is_success() {
        if status.as_u16() == 401 {
            clear_session_token();
        }
        let code = body
            .get("code")
            .and_then(|v| v.as_str())
            .unwrap_or(if status.as_u16() == 401 || status.as_u16() == 429 {
                "ENT_GATE_DENIED"
            } else {
                "AG_WEB_GATEWAY_ERROR"
            });
        let msg = body
            .get("error")
            .or_else(|| body.get("reason"))
            .and_then(|v| v.as_str())
            .unwrap_or("网络研究请求被网关拒绝");
        let retriable = body
            .get("retriable")
            .and_then(|v| v.as_bool())
            .unwrap_or(status.is_server_error() || status.as_u16() == 429);
        let reauth = body
            .get("reauth_required")
            .and_then(|v| v.as_bool())
            .unwrap_or(status.as_u16() == 401);
        return Err(IpcError::new(code, msg, retriable, reauth));
    }
    Ok(body)
}

/**
 * @GOV
 * codes:    BR-AG-VERIFY-001-EFFECT-AG-AG-ACTION-ENGINE-002
 * type:     EFFECT
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-VERIFY-001
 * boundary: in=ImageGenPromptPayloadAndSessionToken | out=GatewayGeneratedImageBase64OrUnifiedError | effect=network | does_not=exposeProviderKeyToClientOrBypassGate
 */
/// 经 AI 网关代理受控 AI 生图请求（`/v1/images/generate`）：复走会话令牌与订阅门禁，客户端不持有上游密钥。
pub async fn invoke_image_generation(
    payload: serde_json::Value,
    timeout: std::time::Duration,
    cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<serde_json::Value, IpcError> {
    invoke_web_research("/v1/images/generate", payload, timeout, cancelled).await
}

/// 解析 HTTP `Retry-After` 头（同时支持数字秒数与 RFC 7231 IMF-fixdate，如 `Wed, 21 Oct 2015 07:28:00 GMT`），
/// 结果封顶于 30_000ms，与 `providers.mjs` 与 `ag::core::resilience` 保持一致。
fn parse_retry_after_header_ms(raw: &str, now_unix_ms: u64) -> Option<u64> {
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
fn parse_imf_fixdate_unix_secs(s: &str) -> Option<u64> {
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

#[cfg(test)]
mod tests {
    use super::InvokeEvent::*;
    use super::InvokeState::*;
    use super::*;

    // covers: BR-ENT-STATE-001
    // covers: BR-SYS-OBS-001
    #[test]
    fn truncated_capacity_is_observed_without_promoting_pending_arguments_to_tools() {
        let done = serde_json::json!({"stop_reason":"length","completion_observation":{
            "requestedMaxTokens":8192,"usage":{"promptTokens":12000,"completionTokens":8192,
                "totalTokens":20192,"reasoningTokens":0,"private":"SECRET"},
            "pendingToolArguments":[{"toolIndex":0,"toolName":"docx_edit","argumentsUtf8Bytes":65000,
                "argumentsSha256":"a".repeat(64),"jsonValid":false,"arguments":"SECRET"}],
            "pendingToolArgumentPreviews":[{"toolIndex":0,"toolName":"docx_edit","preview":"SECRET_PREVIEW"}],
            "secret":"SECRET"}});
        let wire = format!("event: done\ndata: {done}\n\n");
        let mut trace = RequestLifecycleTrace {
            enabled: false,
            model_io_enabled: false,
            turn_id: "capacity".into(),
            round_index: 2,
            attempt: 1,
            started_at: std::time::Instant::now(),
            terminal_emitted: false,
        };
        let mut observations = Vec::new();
        let outcome = tauri::async_runtime::block_on(consume_round_stream(
            fixed_bytes(wire.as_bytes()),
            &mut trace,
            |_| panic!("partial arguments are metadata only"),
            |kind, value| {
                observations.push((kind.to_owned(), value));
                Ok(())
            },
        ))
        .unwrap();
        let RoundOutcome::Failed(error) = outcome else {
            panic!("length cannot complete or execute")
        };
        assert_eq!(error.code, "AG_GW_STREAM_INCOMPLETE");
        assert!(error.message.contains("长度限制"));
        let capacity = &observations
            .iter()
            .find(|(kind, _)| kind == "provider_capacity_observed")
            .unwrap()
            .1;
        assert_eq!(capacity["roundIndex"], 2);
        assert_eq!(capacity["requestedMaxTokens"], 8192);
        assert_eq!(capacity["usage"]["completionTokens"], 8192);
        assert_eq!(
            capacity["pendingToolArguments"][0]["argumentsUtf8Bytes"],
            65000
        );
        // 截断时必须可诊断到具体工具，但常开观测不得携带参数正文或预览。
        assert_eq!(capacity["pendingToolArguments"][0]["toolName"], "docx_edit");
        let serialized_observations = serde_json::to_string(&observations).unwrap();
        assert!(!serialized_observations.contains("SECRET"));
        assert!(!serialized_observations.contains("SECRET_PREVIEW"));
        let empty = completion_accounting(
            &serde_json::json!({"requestedMaxTokens":-1,"usage":{"completionTokens":"SECRET"}}),
        );
        assert!(empty["requestedMaxTokens"].is_null());
        assert!(empty["usage"]["completionTokens"].is_null());
    }

    // covers: BR-SYS-OBS-001
    #[test]
    fn plaintext_audit_file_is_private_and_preserves_every_large_record_fragment() {
        use sha2::{Digest, Sha256};
        let (path, mut file) = open_model_io_file(&std::env::temp_dir()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        }
        let record = serde_json::json!({"turn_id":"synthetic","model_call_round":1,"phase":"request_sending",
            "details":{"messages":[{"content":"中文🙂PRIVATE_SYNTHETIC".repeat(10000)}]}});
        write_model_io_record(&mut file, &record).unwrap();
        drop(file);
        let stored = std::fs::read_to_string(&path).unwrap();
        let parts = stored
            .lines()
            .map(|l| {
                serde_json::from_str::<serde_json::Value>(
                    l.strip_prefix("[MODEL-IO-AUDIT] ").unwrap(),
                )
                .unwrap()
            })
            .collect::<Vec<_>>();
        assert!(parts.len() > 100);
        assert_eq!(
            parts.len() as u64,
            parts[0]["total_parts"].as_u64().unwrap()
        );
        for (i, p) in parts.iter().enumerate() {
            assert_eq!(p["part_index"], i + 1);
            assert_eq!(p["record_id"], parts[0]["record_id"]);
        }
        let rebuilt = parts
            .iter()
            .map(|p| p["fragment"].as_str().unwrap())
            .collect::<String>();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&rebuilt).unwrap(),
            record
        );
        assert_eq!(
            rebuilt.len() as u64,
            parts[0]["total_utf8_bytes"].as_u64().unwrap()
        );
        assert_eq!(
            format!("{:x}", Sha256::digest(rebuilt.as_bytes())),
            parts[0]["record_sha256"]
        );
        std::fs::remove_file(path).unwrap();
    }

    // covers: BR-ENT-STATE-001, BR-SYS-OBS-001
    #[test]
    fn completion_evidence_preserves_stop_and_checks_upstream_text_before_accepting_done() {
        use sha2::{Digest, Sha256};
        for (reason, proof_kind, expected_error) in [
            ("stop", "match", None),
            ("stop", "missing", None),
            ("stop", "wrong", Some("AG_GW_STREAM_INCOMPLETE")),
            ("length", "match", Some("AG_GW_STREAM_INCOMPLETE")),
        ] {
            let body = "中文🙂\n\n| A | 未写完";
            let mut done = serde_json::json!({"stop_reason":reason});
            if proof_kind != "missing" {
                done["text_proof"] = serde_json::json!({"textUtf8Bytes":body.len(),
                "textSha256":if proof_kind=="wrong" {"0".repeat(64)} else {format!("{:x}",Sha256::digest(body.as_bytes()))},"contentDeltaCount":1});
            }
            let wire = format!(
                "event: chunk\ndata: {}\n\nevent: done\ndata: {done}\n\n",
                serde_json::json!({"text":body})
            );
            let mut trace = RequestLifecycleTrace {
                enabled: false,
                model_io_enabled: false,
                turn_id: "observed".into(),
                round_index: 1,
                attempt: 1,
                started_at: std::time::Instant::now(),
                terminal_emitted: false,
            };
            let mut observed = Vec::new();
            let mut visible = String::new();
            let outcome = tauri::async_runtime::block_on(consume_round_stream(
                fixed_bytes(wire.as_bytes()),
                &mut trace,
                |text| {
                    visible.push_str(&text);
                    Ok(())
                },
                |kind, value| {
                    observed.push((kind.to_owned(), value));
                    Ok(())
                },
            ))
            .unwrap();
            assert_eq!(visible, body);
            match (outcome, expected_error) {
                (RoundOutcome::Done { stop_reason }, None) => assert_eq!(stop_reason, reason),
                (RoundOutcome::Failed(error), Some(code)) => assert_eq!(error.code, code),
                _ => panic!("completion proof mismatch must not be accepted as success"),
            }
            let completion = &observed
                .iter()
                .find(|(kind, _)| kind == "provider_completion_observed")
                .unwrap()
                .1;
            assert_eq!(completion["stopReason"], reason);
            assert_eq!(completion["upstreamProofPresent"], proof_kind != "missing");
            assert_eq!(
                completion["upstreamProofMatches"],
                if proof_kind == "missing" {
                    serde_json::Value::Null
                } else {
                    serde_json::json!(proof_kind == "match")
                }
            );
        }
    }

    // covers: BR-ENT-STATE-001, BR-SYS-OBS-001
    #[test]
    fn tool_argument_proof_distinguishes_transport_change_from_invalid_original_json() {
        use sha2::{Digest, Sha256};
        for proof_kind in ["match", "missing", "wrong_hash", "wrong_id", "missing_item"] {
            let arguments = "{\"broken\":\"中文🙂";
            let mut data = serde_json::json!({"tool_calls":[{"id":"original-call","name":"binder_tool_batch","arguments":arguments}]});
            if proof_kind != "missing" {
                let mut proof = serde_json::json!({"toolIndex":0,"toolCallId":"original-call","toolName":"binder_tool_batch",
                    "argumentsUtf8Bytes":arguments.len(),"argumentsSha256":format!("{:x}",Sha256::digest(arguments.as_bytes()))});
                if proof_kind == "wrong_hash" {
                    proof["argumentsSha256"] = serde_json::json!("0".repeat(64));
                }
                if proof_kind == "wrong_id" {
                    proof["toolCallId"] = serde_json::json!("another-call");
                }
                data["argument_proofs"] = if proof_kind == "missing_item" {
                    serde_json::json!([])
                } else {
                    serde_json::json!([proof])
                };
            }
            let wire = format!("event: tool_calls\ndata: {data}\n\n");
            let mut trace = RequestLifecycleTrace {
                enabled: false,
                model_io_enabled: false,
                turn_id: "argument-proof".into(),
                round_index: 1,
                attempt: 1,
                started_at: std::time::Instant::now(),
                terminal_emitted: false,
            };
            let mut observed = Vec::new();
            let result = tauri::async_runtime::block_on(consume_round_stream(
                fixed_bytes(wire.as_bytes()),
                &mut trace,
                |_| Ok(()),
                |kind, value| {
                    observed.push((kind.to_owned(), value));
                    Ok(())
                },
            ))
            .unwrap();
            match result {
                RoundOutcome::ToolCalls(calls, _) if matches!(proof_kind, "match" | "missing") => {
                    assert_eq!(calls[0].arguments, arguments, "never repair invalid JSON")
                }
                RoundOutcome::Failed(error) if !matches!(proof_kind, "match" | "missing") => {
                    assert_eq!(error.code, "AG_GW_STREAM_INCOMPLETE")
                }
                _ => panic!("mismatched argument proof cannot reach the tool validator"),
            }
            let fact = &observed
                .iter()
                .find(|(kind, _)| kind == "tool_arguments_observed")
                .unwrap()
                .1;
            assert!(fact["jsonErrorLine"].as_u64().unwrap() > 0);
            assert_eq!(fact["upstreamProofPresent"], proof_kind != "missing");
            assert_eq!(
                fact["upstreamProofMatches"],
                if proof_kind == "missing" {
                    serde_json::Value::Null
                } else {
                    serde_json::json!(proof_kind == "match")
                }
            );
            assert!(
                !fact.to_string().contains("broken"),
                "safe evidence must not include original arguments"
            );
        }
    }

    fn stalled_round(send_headers: bool) -> RoundOutcome {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut request = [0_u8; 4096];
            auth.read(&mut request).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            while !received.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                let bytes_read = invoke.read(&mut request).unwrap();
                assert!(
                    bytes_read > 0,
                    "gateway fixture request headers ended early"
                );
                received.extend_from_slice(&request[..bytes_read]);
            }
            let request_headers = String::from_utf8_lossy(&received).to_ascii_lowercase();
            assert!(request_headers.contains("x-binder-turn-id: deadline-fixture-turn"));
            assert!(request_headers.contains("x-binder-round-index: 1"));
            if send_headers {
                write!(invoke, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
            }
            std::thread::sleep(std::time::Duration::from_millis(180));
        });
        let outcome = tauri::async_runtime::block_on(with_test_gateway(
            url,
            with_test_gateway_deadline(std::time::Duration::from_millis(60), async {
                stream_round(
                    "deadline-fixture-turn",
                    1,
                    "fixed",
                    "fixed",
                    &serde_json::json!([]),
                    &serde_json::json!([]),
                    |_| Ok(()),
                    |_, _| Ok(()),
                )
                .await
                .unwrap()
            }),
        ));
        worker.join().unwrap();
        outcome
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn long_output_deadlines_are_model_scoped_and_still_bounded() {
        assert_eq!(
            model_deadlines("deepseek", "deepseek-flash"),
            (
                std::time::Duration::from_secs(1_200),
                std::time::Duration::from_secs(300)
            )
        );
        // DeepSeek 家族统一长输出档（含历史 deepseek-chat 与 BYOK deepseek-*）。
        assert_eq!(
            model_deadlines("deepseek", "deepseek-v4-pro"),
            (
                std::time::Duration::from_secs(1_200),
                std::time::Duration::from_secs(300)
            )
        );
        // 真正未知的 BYOK 端点仍保持有界短档。
        assert_eq!(
            model_deadlines("custom-byok", "my-local-model"),
            (
                std::time::Duration::from_secs(300),
                std::time::Duration::from_secs(45)
            )
        );
    }

    // covers: BR-AG-DATA-005, BR-ENT-STATE-001
    #[test]
    fn flash_capacity_reaches_the_actual_gateway_request() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut buf = [0_u8; 4096];
            auth.read(&mut buf).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let (header_end, content_length) = loop {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request ended before headers");
                received.extend_from_slice(&buf[..count]);
                if let Some(end) = received.windows(4).position(|part| part == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                    let length = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse::<usize>()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while received.len() - header_end < content_length {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request body ended early");
                received.extend_from_slice(&buf[..count]);
            }
            let request: serde_json::Value =
                serde_json::from_slice(&received[header_end..header_end + content_length]).unwrap();
            write!(invoke, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n").unwrap();
            request
        });
        let mut capacity = None;
        let _outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round(
                "flash-capacity-turn",
                1,
                "deepseek",
                "deepseek-flash",
                &serde_json::json!([]),
                &serde_json::json!([]),
                |_| Ok(()),
                |kind, value| {
                    if kind == "model_request_capacity" {
                        capacity = Some(value);
                    }
                    Ok(())
                },
            )
            .await
            .unwrap()
        }));
        let request = worker.join().unwrap();
        assert_eq!(request["model"], "deepseek-flash");
        assert_eq!(request["max_tokens"], 16_384);
        let observed = capacity.unwrap();
        assert_eq!(observed["requestedMaxTokens"], 16_384);
        assert_eq!(observed["roundDeadlineMs"], 1_200_000);
        assert_eq!(observed["streamIdleDeadlineMs"], 300_000);
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn retry_budget_override_reaches_the_actual_gateway_request_without_local_cap() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut buf = [0_u8; 4096];
            auth.read(&mut buf).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let (header_end, content_length) = loop {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request ended before headers");
                received.extend_from_slice(&buf[..count]);
                if let Some(end) = received.windows(4).position(|part| part == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                    let length = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse::<usize>()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while received.len() - header_end < content_length {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request body ended early");
                received.extend_from_slice(&buf[..count]);
            }
            let request: serde_json::Value =
                serde_json::from_slice(&received[header_end..header_end + content_length]).unwrap();
            write!(invoke, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n").unwrap();
            request
        });
        let mut capacity = None;
        let _outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_session_and_budget(
                None,
                "retry-budget-turn",
                1,
                "deepseek",
                "deepseek-flash",
                &serde_json::json!([]),
                &serde_json::json!([]),
                Some(99_999),
                |_| Ok(()),
                |kind, value| {
                    if kind == "model_request_capacity" {
                        capacity = Some(value);
                    }
                    Ok(())
                },
            )
            .await
            .unwrap()
        }));
        let request = worker.join().unwrap();
        // 本端不再钳制覆盖值：真实上限由 provider 决定，被拒时由 ag 侧学习回退。
        assert_eq!(request["max_tokens"], serde_json::json!(99_999));
        assert_eq!(
            capacity.unwrap()["requestedMaxTokens"],
            serde_json::json!(99_999)
        );
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn model_round_deadline_covers_headers_and_incomplete_stream() {
        assert!(matches!(stalled_round(false), RoundOutcome::Failed(error)
            if error.code == "AG_GW_TIMEOUT" && error.retriable));
        assert!(matches!(stalled_round(true), RoundOutcome::Failed(error)
            if error.code == "AG_GW_STREAM_TIMEOUT" && error.retriable));
    }

    fn streamed_progress_round(stall_after_progress: bool) -> (RoundOutcome, String) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut request = [0_u8; 4096];
            auth.read(&mut request).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            invoke.read(&mut request).unwrap();
            write!(
                invoke,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            for _ in 0..3 {
                write!(
                    invoke,
                    "event: progress\ndata: {{\"phase\":\"reasoning\"}}\n\n"
                )
                .unwrap();
                invoke.flush().unwrap();
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            if stall_after_progress {
                std::thread::sleep(std::time::Duration::from_millis(100));
            } else {
                write!(invoke, "event: chunk\ndata: {{\"text\":\"answer\"}}\n\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n").unwrap();
            }
        });
        let mut visible = String::new();
        let outcome = tauri::async_runtime::block_on(with_test_gateway(
            url,
            with_test_gateway_deadline(
                std::time::Duration::from_millis(250),
                with_test_gateway_idle_deadline(std::time::Duration::from_millis(45), async {
                    stream_round(
                        "progress-fixture-turn",
                        1,
                        "fixed",
                        "fixed",
                        &serde_json::json!([]),
                        &serde_json::json!([]),
                        |text| {
                            visible.push_str(&text);
                            Ok(())
                        },
                        |_, _| Ok(()),
                    )
                    .await
                    .unwrap()
                }),
            ),
        ));
        worker.join().unwrap();
        (outcome, visible)
    }

    // covers: BR-ENT-STATE-001, BR-SYS-OBS-001
    #[test]
    fn active_reasoning_progress_resets_idle_deadline_but_does_not_complete_round() {
        let (complete, visible) = streamed_progress_round(false);
        assert!(matches!(complete, RoundOutcome::Done { .. }));
        assert_eq!(visible, "answer");
        let (stalled, visible) = streamed_progress_round(true);
        assert!(matches!(stalled, RoundOutcome::Failed(error)
            if error.code == "AG_GW_STREAM_TIMEOUT"));
        assert!(visible.is_empty());
    }

    #[test]
    fn fixed_gateway_scope_does_not_leak_between_future_polls() {
        tauri::async_runtime::block_on(async {
            let original = gw_base_url();
            let future = with_test_gateway("http://127.0.0.1:1".into(), async {
                assert_eq!(gw_base_url(), "http://127.0.0.1:1");
                assert!(!shared_session_cache_enabled());
                with_test_gateway("http://127.0.0.1:2".into(), async {
                    assert_eq!(gw_base_url(), "http://127.0.0.1:2");
                })
                .await;
                assert_eq!(gw_base_url(), "http://127.0.0.1:1");
                futures_util::future::pending::<()>().await;
            });
            futures_util::pin_mut!(future);
            assert!(futures_util::poll!(&mut future).is_pending());
            assert_eq!(gw_base_url(), original);
            assert!(shared_session_cache_enabled());
        });
        assert!(scoped_test_gateway_url().is_none());
    }

    fn fixed_bytes(bytes: &[u8]) -> impl futures_util::Stream<Item = Result<Vec<u8>, String>> {
        // 在每个 ASCII 字节边界分片，覆盖 SSE 字段名、JSON 和空行分隔符跨包。
        futures_util::stream::iter(bytes.iter().map(|byte| Ok(vec![*byte])).collect::<Vec<_>>())
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_preserves_text_and_tool_completion_contracts() {
        tauri::async_runtime::block_on(async {
            let mut visible = String::new();
            let outcome = fixed_round_stream(
            fixed_bytes(b"event: chunk\ndata: {\"text\":\"hello\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n"),
            |text| { visible.push_str(&text); Ok(()) },
        ).await.unwrap();
            assert_eq!(visible, "hello");
            assert!(matches!(outcome, RoundOutcome::Done { stop_reason } if stop_reason == "stop"));

            // 真实网关在工具完成时仅发 tool_calls，不要求附加 done。
            let outcome = fixed_round_stream(
            fixed_bytes(b"event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"call-1\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\n"),
            |_| panic!("tool-only response must not emit visible text"),
        ).await.unwrap();
            match outcome {
                RoundOutcome::ToolCalls(calls, _) => {
                    assert_eq!(calls.len(), 1);
                    assert_eq!(calls[0].id, "call-1");
                    assert_eq!(calls[0].name, "workspace_glob");
                    assert_eq!(calls[0].arguments, "{}");
                }
                _ => panic!("expected native tool response"),
            }
        });
    }

    // covers: BR-ENT-STATE-001
    // covers: BR-SYS-OBS-001
    #[test]
    fn fixed_stream_treats_reasoning_progress_as_non_terminal_and_non_visible() {
        tauri::async_runtime::block_on(async {
            let mut visible = String::new();
            let complete = b"event: progress\ndata: {\"phase\":\"reasoning\"}\n\nevent: progress\ndata: {\"phase\":\"upstream\"}\n\nevent: chunk\ndata: {\"text\":\"answer\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(complete), |text| {
                visible.push_str(&text);
                Ok(())
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Done { .. }));
            assert_eq!(visible, "answer");

            let progress_only = b"event: progress\ndata: {\"phase\":\"reasoning\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(progress_only), |_| {
                panic!("progress must not become visible content")
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INCOMPLETE"));

            let invalid =
                b"event: progress\ndata: {\"phase\":\"reasoning\",\"text\":\"hidden\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(invalid), |_| Ok(()))
                .await
                .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INVALID_JSON"));

            let unknown_phase = b"event: progress\ndata: {\"phase\":\"unverified\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(unknown_phase), |_| Ok(()))
                .await
                .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INVALID_JSON"));

            let assist = b"event: progress\ndata: {\"phase\":\"reasoning\"}\n\nevent: chunk\ndata: {\"text\":\"answer\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            assert_eq!(
                fixed_assist_stream(fixed_bytes(assist)).await.unwrap(),
                "answer"
            );
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_accepts_gateway_tool_argument_progress_without_executing_it() {
        tauri::async_runtime::block_on(async {
            let progress = "event: progress\ndata: {\"phase\":\"tool_arguments\"}\n\n";
            assert_eq!(progress.len(), 50);
            let source = format!(
                "{progress}event: tool_calls\ndata: {{\"tool_calls\":[{{\"id\":\"call-1\",\"name\":\"binder_tool_batch\",\"arguments\":\"{{}}\"}}]}}\n\n"
            );
            let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |_| {
                panic!("tool argument progress must not become visible content")
            })
            .await
            .unwrap();
            match outcome {
                RoundOutcome::ToolCalls(calls, _) => {
                    assert_eq!(calls.len(), 1);
                    assert_eq!(calls[0].name, "binder_tool_batch");
                    assert_eq!(calls[0].arguments, "{}");
                }
                _ => panic!("a complete tool_calls event must still be required"),
            }

            let outcome = fixed_round_stream(fixed_bytes(progress.as_bytes()), |_| {
                panic!("tool argument progress must not become visible content")
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INCOMPLETE"));
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_eof_never_manufactures_completion() {
        tauri::async_runtime::block_on(async {
            for source in [
            "",
            "event: chunk\ndata: {\"text\":\"partial\"}\n\n",
            "event: done\ndata: {\"stop_reason\":\"stop\"}",
            "event: done\ndata: {\"stop_reason\":\"stop\"}\n\nevent: chunk\ndata:",
            "event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"c\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\nevent:",
        ] {
            let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |_| Ok(())).await.unwrap();
            match outcome {
                RoundOutcome::Failed(error) => {
                    assert_eq!(error.code, "AG_GW_STREAM_INCOMPLETE", "{source}");
                    assert!(error.retriable);
                    assert!(!error.reauth_required);
                }
                _ => panic!("EOF must not become a completed response: {source}"),
            }
        }
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn malformed_sse_json_fails_before_a_later_completion_can_mask_it() {
        tauri::async_runtime::block_on(async {
            let source = b"event: tool_calls\ndata: {invalid\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(source), |_| Ok(()))
                .await
                .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INVALID_JSON" && error.retriable));
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_preserves_multibyte_text_split_at_every_network_byte() {
        tauri::async_runtime::block_on(async {
            let source = "event: chunk\ndata: {\"text\":\"中文🙂\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let mut visible = String::new();
            let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |text| {
                visible.push_str(&text);
                Ok(())
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Done { .. }));
            assert_eq!(visible, "中文🙂");
            let crlf = b"event: chunk\r\ndata: {\"text\":\"ok\"}\r\n\r\nevent: done\r\ndata: {\"stop_reason\":\"end_turn\"}\r\n\r\n";
            let mut visible = String::new();
            let outcome = fixed_round_stream(fixed_bytes(crlf), |text| {
                visible.push_str(&text);
                Ok(())
            })
            .await
            .unwrap();
            assert_eq!(visible, "ok");
            assert!(
                matches!(outcome, RoundOutcome::Done { stop_reason } if stop_reason == "end_turn")
            );
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_rejects_bad_event_shapes_and_conflicting_completion() {
        tauri::async_runtime::block_on(async {
            for (source, expected_code) in [
                ("event: chunk\ndata: {\"text\":42}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: done\ndata: {}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: unknown\ndata: {}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: tool_calls\ndata: {\"tool_calls\":[]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"valid\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"},{}]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: done\ndata: {\"stop_reason\":\"stop\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"valid\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: done\ndata: {\"stop_reason\":\"stop\"}\n\nevent: chunk\ndata: {\"text\":\"late\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: done\ndata: {\"stop_reason\":\"length\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"same\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"},{\"id\":\"same\",\"name\":\"read_doc\",\"arguments\":\"{}\"}]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
            ] {
                let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |_| Ok(()))
                    .await
                    .unwrap();
                assert!(matches!(outcome, RoundOutcome::Failed(error) if error.code == expected_code), "{source}");
            }
            let invalid_utf8 = b"event: chunk\ndata: {\"text\":\"\xff\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(invalid_utf8), |_| Ok(()))
                .await
                .unwrap();
            assert!(
                matches!(outcome, RoundOutcome::Failed(error) if error.code == "AG_GW_STREAM_INVALID_JSON")
            );
        });
    }

    // covers: BR-ENT-STATE-001
    // covers: BR-AG-STATE-003
    #[test]
    fn fixed_assist_stream_requires_valid_utf8_and_one_complete_text_response() {
        tauri::async_runtime::block_on(async {
            let complete = "event: chunk\ndata: {\"text\":\"你好🙂\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            assert_eq!(
                fixed_assist_stream(fixed_bytes(complete.as_bytes()))
                    .await
                    .unwrap(),
                "你好🙂"
            );
            for (source, expected_code) in [
                ("event: chunk\ndata: {\"text\":\"partial\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: chunk\ndata: {bad}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: chunk\ndata: {\"text\":\"partial\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}", "AG_GW_STREAM_INCOMPLETE"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"c\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
            ] {
                let error = fixed_assist_stream(fixed_bytes(source.as_bytes())).await.unwrap_err();
                assert_eq!(error.code, expected_code, "{source}");
            }
            let invalid_utf8 = b"event: chunk\ndata: {\"text\":\"\xff\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let error = fixed_assist_stream(fixed_bytes(invalid_utf8))
                .await
                .unwrap_err();
            assert_eq!(error.code, "AG_GW_STREAM_INVALID_JSON");
            let provider_error = b"event: chunk\ndata: {\"text\":\"partial\"}\n\nevent: error\ndata: {\"code\":\"PROVIDER_BUSY\",\"message\":\"busy\",\"retriable\":true}\n\n";
            let error = fixed_assist_stream(fixed_bytes(provider_error))
                .await
                .unwrap_err();
            assert_eq!(error.code, "PROVIDER_BUSY");
        });
    }

    // covers: BR-ENT-STATE-001
    // covers: BR-SYS-OBS-001
    #[test]
    fn fixed_stream_preserves_transport_provider_and_callback_failures() {
        tauri::async_runtime::block_on(async {
            let stream = futures_util::stream::iter(vec![Err::<Vec<u8>, _>("connection lost")]);
            let outcome = fixed_round_stream(stream, |_| Ok(())).await.unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error) if error.code == "AG_GW_STREAM"));
            let outcome = fixed_round_stream(
            fixed_bytes(b"event: error\ndata: {\"code\":\"PROVIDER_BUSY\",\"message\":\"busy\",\"retriable\":true}\n\n"),
            |_| Ok(()),
        ).await.unwrap();
            assert!(
                matches!(outcome, RoundOutcome::Failed(error) if error.code == "PROVIDER_BUSY" && error.retriable)
            );
            let error = fixed_round_stream(
                fixed_bytes(b"event: chunk\ndata: {\"text\":\"bad\"}\n\nevent: done\ndata: {}\n\n"),
                |_| {
                    Err(IpcError::new(
                        "AG_MODEL_CONTROL_MISSING",
                        "missing control",
                        true,
                        false,
                    ))
                },
            )
            .await
            .err()
            .expect("callback failure must propagate");
            assert_eq!(error.code, "AG_MODEL_CONTROL_MISSING");
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_can_be_cancelled_while_waiting_for_bytes() {
        tauri::async_runtime::block_on(async {
            use futures_util::future::{AbortHandle, Abortable};
            let (handle, registration) = AbortHandle::new_pair();
            let stream = futures_util::stream::pending::<Result<Vec<u8>, String>>();
            let future = Abortable::new(fixed_round_stream(stream, |_| Ok(())), registration);
            futures_util::pin_mut!(future);
            assert!(futures_util::poll!(&mut future).is_pending());
            handle.abort();
            assert!(future.await.is_err());
            // 此断言仅证明传输 future 可取消；不冒充 AgentTurn DB/UI 的取消闭合证据。
        });
    }

    // covers: BR-ENT-STATE-001
    // 门禁前置：Streaming 仅经 GateSubmitting+gatePassed 可达；流式三终态；断网→GateDenied；终态冻结。
    #[test]
    fn streaming_only_after_gate_and_three_stream_terminals() {
        assert_eq!(transition(Idle, Submit), Some(GateSubmitting));
        assert_eq!(transition(GateSubmitting, GatePassed), Some(Streaming));
        // 流式三终态
        assert_eq!(transition(Streaming, StreamDone), Some(Completed));
        assert_eq!(transition(Streaming, Cancel), Some(Interrupted));
        assert_eq!(transition(Streaming, StreamError), Some(Errored));
        // 门禁拒绝 / 断网 → GateDenied 终态
        assert_eq!(
            transition(GateSubmitting, InvokeEvent::GateDenied),
            Some(InvokeState::GateDenied)
        );
        assert_eq!(
            transition(GateSubmitting, Offline),
            Some(Errored),
            "断网失败关闭但不是授权拒绝"
        );
        assert_eq!(transition(GateSubmitting, GateFailed), Some(Errored));
        // 结构性门禁前置：除 GateSubmitting+gatePassed 外无路径达 Streaming
        for from in [
            Idle,
            Streaming,
            Completed,
            InvokeState::GateDenied,
            Interrupted,
            Errored,
        ] {
            assert_eq!(
                transition(from, GatePassed),
                None,
                "{from:?} 不应可达 Streaming"
            );
        }
        // 终态冻结
        for ev in [Submit, GatePassed, StreamDone, Cancel] {
            assert_eq!(transition(Completed, ev), None);
            assert_eq!(transition(InvokeState::GateDenied, ev), None);
            assert_eq!(transition(Errored, ev), None);
        }
    }

    // covers: BR-ENT-VERIFY-001
    // 裁决唯一源服务端：Pass 仅来自 Passed；Denied/断网→Deny；无令牌拒绝（无本地假通过路径）。
    #[test]
    fn verdict_is_server_decided_never_local_pass() {
        assert_eq!(
            submit_for_verdict(Some("tok"), ServerVerdict::Passed).unwrap(),
            GateOutcome::Pass
        );
        assert_eq!(
            submit_for_verdict(Some("tok"), ServerVerdict::Denied).unwrap(),
            GateOutcome::Deny
        );
        // 不可达不构成服务端裁决，仍失败关闭。
        let offline = submit_for_verdict(Some("tok"), ServerVerdict::Unreachable).unwrap_err();
        assert_eq!(offline.code, "ENT_GATE_UNREACHABLE");
        assert!(offline.retriable && !offline.reauth_required);
        // 无令牌拒绝（须提交令牌经服务端裁决）
        let err = submit_for_verdict(None, ServerVerdict::Passed).unwrap_err();
        assert_eq!(err.code, "ENT_NO_TOKEN");
        assert!(submit_for_verdict(Some("  "), ServerVerdict::Passed).is_err());
    }

    // covers: BR-ENT-VERIFY-001
    // `/gate/check` JSON verdict 只把服务端 passed 映射为 Passed，其余均 Denied。
    #[test]
    fn gate_check_body_maps_only_passed_to_server_passed() {
        assert_eq!(
            verdict_from_gate_body(&GateCheckBody {
                verdict: "passed".into(),
                reason: None,
                reauth_required: None,
            })
            .unwrap(),
            ServerVerdict::Passed
        );
        assert_eq!(
            verdict_from_gate_body(&GateCheckBody {
                verdict: "denied".into(),
                reason: Some("quota".into()),
                reauth_required: None,
            })
            .unwrap(),
            ServerVerdict::Denied
        );
        for verdict in ["", "allow", "PASSED", "unknown"] {
            assert_eq!(
                verdict_from_gate_body(&GateCheckBody {
                    verdict: verdict.into(),
                    reason: None,
                    reauth_required: None
                })
                .unwrap_err()
                .code,
                "ENT_GATE_BAD_RESPONSE"
            );
        }
    }

    // covers: BR-SYS-OBS-001
    // 云调用三类失败统一错误形状：错误码 + 消息 + 可重试 + 需重认证 四字段齐备且一致可读。
    #[test]
    fn cloud_errors_share_unified_shape() {
        for kind in [
            CloudFailure::Auth,
            CloudFailure::Gate,
            CloudFailure::Gateway,
        ] {
            let e = cloud_error(kind, "CLOUD_X", "失败", true, true);
            assert_eq!(e.code, "CLOUD_X");
            assert!(!e.message.is_empty());
            assert!(e.retriable && e.reauth_required); // 四字段齐备
        }
    }

    // covers: BR-SYS-OBS-001
    // 请求过程日志只记录可关联阶段与体量，不重复打印 prompt、工具参数或令牌。
    #[test]
    fn request_trace_records_shape_without_repeating_payload() {
        let messages = serde_json::json!([
            {"role": "system", "content": "SECRET_SYSTEM_PROMPT"},
            {"role": "user", "content": "SECRET_USER_DOCUMENT"}
        ]);
        let tools = serde_json::json!([{
            "type": "function",
            "function": {
                "name": "read_doc",
                "description": "SECRET_TOOL_DESCRIPTION"
            }
        }]);
        let trace = RequestLifecycleTrace {
            enabled: false,
            model_io_enabled: false,
            turn_id: "turn-trace".to_string(),
            round_index: 2,
            attempt: 1,
            started_at: std::time::Instant::now(),
            terminal_emitted: true,
        };
        let record = trace.record(
            "request_started",
            serde_json::json!({
                "request": request_shape(&messages, &tools),
                "token_present": true,
            }),
        );
        let serialized = serde_json::to_string(&record).unwrap();

        assert_eq!(record["trace_marker"], "[REQUEST-TRACE]");
        assert_eq!(record["turn_id"], "turn-trace");
        assert_eq!(record["model_call_round"], 2);
        assert_eq!(record["phase"], "request_started");
        assert_eq!(record["details"]["request"]["message_count"], 2);
        assert_eq!(record["details"]["request"]["tool_count"], 1);
        assert!(!serialized.contains("SECRET_SYSTEM_PROMPT"));
        assert!(!serialized.contains("SECRET_USER_DOCUMENT"));
        assert!(!serialized.contains("SECRET_TOOL_DESCRIPTION"));
        assert_eq!(serialized.lines().count(), 1);

        // Full payloads require a separate, development-only opt-in. The ordinary
        // request trace above remains metadata-only even when audit helpers exist.
        for configured in [None, Some(""), Some("0"), Some("false")] {
            assert!(!model_io_audit_allowed(true, configured));
        }
        for configured in ["1", "true", "YES", " on "] {
            assert!(model_io_audit_allowed(true, Some(configured)));
            assert!(!model_io_audit_allowed(false, Some(configured)));
        }
        assert!(trace
            .model_io_record("request_sending", messages.clone())
            .is_none());
        let invalid_arguments = "{\"control\":,\"calls\":[]}";
        let response = GatewaySseEvent::ToolCalls(
            vec![GwToolCall {
                id: "synthetic-call".into(),
                name: "binder_tool_batch".into(),
                arguments: invalid_arguments.into(),
            }],
            None,
            None,
            None,
        );
        assert!(trace.model_io_response(&response, 1).is_none());
        let full_trace = RequestLifecycleTrace {
            enabled: false,
            model_io_enabled: true,
            turn_id: trace.turn_id.clone(),
            round_index: trace.round_index,
            attempt: trace.attempt,
            started_at: std::time::Instant::now(),
            terminal_emitted: true,
        };
        let full_request = full_trace
            .model_io_record(
                "request_sending",
                serde_json::json!({
                    "provider": "synthetic", "model": "synthetic",
                    "messages": messages, "tools": tools, "stream": true,
                }),
            )
            .unwrap();
        assert_eq!(full_request["turn_id"], "turn-trace");
        assert_eq!(full_request["model_call_round"], 2);
        assert_eq!(
            full_request["details"]["messages"][0]["content"],
            "SECRET_SYSTEM_PROMPT"
        );
        assert!(full_request["details"].get("token").is_none());
        assert!(full_request["details"].get("headers").is_none());
        let full_response = full_trace.model_io_response(&response, 3).unwrap();
        let call = &full_response["details"]["response"]["tool_calls"][0];
        assert_eq!(call["arguments"], invalid_arguments);
        assert_eq!(call["arguments_utf8_bytes"], invalid_arguments.len());
        assert_eq!(call["arguments_sha256"].as_str().unwrap().len(), 64);
        assert_eq!(call["arguments_json_error"]["category"], "Syntax");
        assert_eq!(call["arguments_json_error"]["line"], 1);
        assert!(call["arguments_json_error"]["column"].as_u64().unwrap() > 0);
        assert_eq!(full_response["details"]["event_seq"], 3);

        let valid_arguments =
            serde_json::json!({"html":"<p class=\"test\">中文\n第二行</p>"}).to_string();
        let valid_response = full_trace
            .model_io_response(
                &GatewaySseEvent::ToolCalls(
                    vec![GwToolCall {
                        id: "synthetic-valid".into(),
                        name: "binder_tool_batch".into(),
                        arguments: valid_arguments.clone(),
                    }],
                    None,
                    None,
                    None,
                ),
                4,
            )
            .unwrap();
        let valid_call = &valid_response["details"]["response"]["tool_calls"][0];
        assert_eq!(valid_call["arguments"], valid_arguments);
        assert!(valid_call["arguments_json_error"].is_null());
        assert_ne!(valid_call["arguments_sha256"], call["arguments_sha256"]);

        let raw_text =
            "<binder-turn-control>{\"nextAction\":\"final\"}</binder-turn-control>\n中文";
        let text_response = full_trace
            .model_io_response(&GatewaySseEvent::Chunk(raw_text.into()), 5)
            .unwrap();
        assert_eq!(text_response["details"]["response"]["text"], raw_text);
        assert_eq!(text_response.to_string().lines().count(), 1);
        let error_response = full_trace
            .model_io_response(
                &GatewaySseEvent::Error(
                    IpcError::new(
                        "SYNTHETIC_FAILURE",
                        "SECRET_UPSTREAM_CREDENTIAL",
                        true,
                        false,
                    ),
                    None,
                    None,
                ),
                6,
            )
            .unwrap();
        assert!(!error_response
            .to_string()
            .contains("SECRET_UPSTREAM_CREDENTIAL"));

        use sha2::{Digest, Sha256};
        // Exercise the actual formatter with >64KiB, multibyte text, escapes and
        // worst-case JSON escaping, not a mocked/truncated record.
        for repeated in ["中文🙂\n\"\\", "\u{0001}\t\r"] {
            let record = full_trace
                .model_io_record(
                    "request_sending",
                    serde_json::json!({"synthetic":repeated.repeat(40_000)}),
                )
                .unwrap();
            let original = record.to_string();
            assert!(original.len() > 65_536);
            let lines = model_io_audit_lines(&record);
            let parts = lines
                .iter()
                .map(|line| {
                    assert!(
                        line.len() + 1 <= 8192,
                        "physical log line exceeded collector-safe bound"
                    );
                    assert_eq!(line.lines().count(), 1);
                    serde_json::from_str::<serde_json::Value>(
                        line.strip_prefix("[MODEL-IO-AUDIT] ").unwrap(),
                    )
                    .unwrap()
                })
                .collect::<Vec<_>>();
            assert!(parts.len() > 1);
            for (index, part) in parts.iter().enumerate() {
                assert_eq!(part["phase"], "record_fragment");
                assert_eq!(part["part_index"], index + 1);
                assert_eq!(part["total_parts"], parts.len());
                assert_eq!(part["record_id"], parts[0]["record_id"]);
                assert_eq!(part["record_sha256"], parts[0]["record_sha256"]);
                assert_eq!(part["total_utf8_bytes"], original.len());
            }
            let reconstructed = parts
                .iter()
                .map(|part| part["fragment"].as_str().unwrap())
                .collect::<String>();
            assert_eq!(reconstructed, original);
            assert_eq!(
                format!("{:x}", Sha256::digest(reconstructed.as_bytes())),
                parts[0]["record_sha256"]
            );
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&reconstructed).unwrap(),
                record
            );
            let missing = parts[1..]
                .iter()
                .map(|part| part["fragment"].as_str().unwrap())
                .collect::<String>();
            assert_ne!(
                missing.len(),
                parts[0]["total_utf8_bytes"].as_u64().unwrap() as usize
            );
            assert_ne!(
                format!("{:x}", Sha256::digest(missing.as_bytes())),
                parts[0]["record_sha256"]
            );
            let duplicated = format!(
                "{}{}",
                reconstructed,
                parts[0]["fragment"].as_str().unwrap()
            );
            assert_ne!(
                format!("{:x}", Sha256::digest(duplicated.as_bytes())),
                parts[0]["record_sha256"]
            );
        }
        let small = model_io_audit_lines(&text_response);
        assert_eq!(small, vec![format!("[MODEL-IO-AUDIT] {text_response}")]);
        let oversized_identity =
            serde_json::json!({"turn_id":"中".repeat(10_000),"phase":"p".repeat(10_000)});
        assert!(model_io_audit_lines(&oversized_identity)
            .iter()
            .all(|line| line.len() + 1 <= 8192));
    }

    #[test]
    fn parse_retry_after_header_supports_seconds_and_http_date() {
        // Numeric seconds + 30s cap
        assert_eq!(parse_retry_after_header_ms("2.5", 0), Some(2_500));
        assert_eq!(parse_retry_after_header_ms("120", 0), Some(30_000));
        assert_eq!(parse_retry_after_header_ms("0", 0), Some(0));
        assert_eq!(parse_retry_after_header_ms("-5", 0), None);
        // RFC 7231 IMF-fixdate: Wed, 21 Oct 2015 07:28:00 GMT == 1445412480s
        let target_ms = 1_445_412_480_000u64;
        assert_eq!(
            parse_retry_after_header_ms("Wed, 21 Oct 2015 07:28:00 GMT", target_ms - 4_500),
            Some(4_500)
        );
        // Distant future capped at 30_000ms
        assert_eq!(
            parse_retry_after_header_ms("Wed, 21 Oct 2015 07:28:00 GMT", target_ms - 90_000),
            Some(30_000)
        );
        // Past date clamps to 0
        assert_eq!(
            parse_retry_after_header_ms("Wed, 21 Oct 2015 07:28:00 GMT", target_ms + 5_000),
            Some(0)
        );
        assert_eq!(parse_retry_after_header_ms("not-a-date", target_ms), None);
    }

    #[test]
    fn commercial_gateway_denials_are_non_retryable_and_never_echo_body() {
        for (status, body, expected) in [
            (402, r#"{"code":"quota_exceeded"}"#, "AG_QUOTA_EXCEEDED"),
            (403, r#"{"code":"suspended"}"#, "ENT_SUBSCRIPTION_SUSPENDED"),
            (403, r#"{"code":"no_subscription"}"#, "ENT_NO_SUBSCRIPTION"),
            (403, r#"{"code":"byok_not_allowed"}"#, "ENT_BYOK_NOT_ALLOWED"),
            (403, r#"{"code":"forbidden"}"#, "ENT_GATE_DENIED"),
        ] {
            let error = map_gateway_http_error(status, body);
            assert_eq!(error.code, expected, "status={status} body={body}");
            assert!(!error.retriable, "commercial denial must not retry: {expected}");
            assert!(!error.reauth_required);
            assert!(!error.message.contains('{'), "raw body must not reach user message");
            assert!(!error.message.contains("SECRET"), "raw body must not reach user message");
        }
    }

    #[test]
    fn true_rate_limit_and_server_failure_remain_retryable() {
        let rate = map_gateway_http_error(429, r#"{"code":"rate_limited","retriable":true}"#);
        assert_eq!(rate.code, "AG_GW_HTTP_429");
        assert!(rate.retriable);

        let server = map_gateway_http_error(503, "upstream exploded: SECRET");
        assert_eq!(server.code, "AG_GW_HTTP_503");
        assert!(server.retriable);
        assert!(!server.message.contains("SECRET"));
    }

    #[test]
    fn gate_decision_preserves_commercial_reason_without_retry() {
        let quota = gate_decision_from_gateway_error(
            map_gateway_http_error(402, r#"{"code":"quota_exceeded"}"#),
            Some("session-token"),
        )
        .unwrap();
        assert_eq!(quota.outcome, GateOutcome::Deny);
        assert_eq!(quota.reason.as_deref(), Some("quota_exceeded"));
        assert!(!quota.reauth_required);

        let suspended = gate_decision_from_gateway_error(
            map_gateway_http_error(403, r#"{"code":"suspended"}"#),
            Some("session-token"),
        )
        .unwrap();
        assert_eq!(suspended.reason.as_deref(), Some("suspended"));
        assert!(!suspended.reauth_required);
    }

    #[test]
    fn probe_401_requires_reauth_and_403_maps_to_explicit_code() {
        let unauthorized = probe_capability_http_error(401, "{}").unwrap();
        assert_eq!(unauthorized.code, "ENT_NO_TOKEN");
        assert!(unauthorized.reauth_required);
        assert!(!unauthorized.retriable);

        let byok = probe_capability_http_error(
            403,
            r#"{"code":"byok_not_allowed","reason":"byok_not_allowed"}"#,
        )
        .unwrap();
        assert_eq!(byok.code, "ENT_BYOK_NOT_ALLOWED");
        assert!(!byok.retriable);
    }

    #[tokio::test]
    async fn fetch_models_with_bearer_sends_authorization_header() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut raw = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let read = stream.read(&mut buf).unwrap();
                if read == 0 {
                    break;
                }
                raw.extend_from_slice(&buf[..read]);
                if raw.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            let text = String::from_utf8_lossy(&raw).to_ascii_lowercase();
            let body = r#"{"models":[{"provider":"deepseek","model":"deepseek-flash","label":"Flash","source":"preset"}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
            text
        });
        let url = format!("http://{addr}");
        let models = with_test_gateway(url, async {
            fetch_models_with_timeout(
                std::time::Duration::from_secs(2),
                None,
                Some("session-token"),
                true,
            )
            .await
        })
        .await
        .unwrap();
        assert_eq!(models.len(), 1);
        let request = handle.join().unwrap();
        assert!(request.contains("authorization: bearer session-token"));
    }

    #[test]
    fn http_client_pool_reuses_clients_by_timeout_and_proxy_mode() {
        let _c1 = pooled_gateway_client().expect("default pooled client");
        let _c2 = pooled_gateway_client().expect("cached pooled client");
        let _c3 = invocation_client_with_read_timeout(Some(std::time::Duration::from_secs(15)))
            .expect("read-timeout pooled client");
        let pool = HTTP_CLIENT_POOL.get().expect("pool initialized");
        let guard = pool.lock().unwrap();
        assert!(guard.contains_key(&(false, None)));
        assert!(guard.contains_key(&(false, Some(15_000))));
    }

    #[test]
    fn assist_stream_aborts_immediately_on_cancel_signal() {
        tauri::async_runtime::block_on(async {
            let signal = AssistCancelSignal::new();
            let trigger = signal.clone();
            let pending_stream = futures_util::stream::pending::<Result<Vec<u8>, String>>();
            let handle = std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(20));
                trigger.cancel();
            });
            let err = consume_assist_stream(pending_stream, Some(&signal), None)
                .await
                .expect_err("cancelled assist stream should abort immediately");
            handle.join().unwrap();
            assert_eq!(err.code, "AG_ASSIST_CANCELLED");
        });
    }
}


#[cfg(test)]
mod prod_auth_tests {
    use super::*;

    static AUTH_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    // covers: BR-ACCT-DATA-002
    #[test]
    fn dev_auth_boundary_requires_debug_and_explicit_flag() {
        assert!(!dev_auth_allowed(false, true, false), "Release 即使设置开关也不得 dev 登录");
        assert!(!dev_auth_allowed(true, false, false), "Debug 未显式开启也不得 dev 登录");
        assert!(dev_auth_allowed(true, true, false), "Debug + 显式开关才允许");
        assert!(dev_auth_allowed(true, false, true), "测试隔离网关视为 dev");
    }

    // covers: BR-ACCT-DATA-002
    #[test]
    fn prod_gateway_requires_https_and_rejects_loopback() {
        assert_eq!(
            validate_prod_gateway_url("https://gw.binder.example/").unwrap(),
            "https://gw.binder.example"
        );
        for bad in [
            "http://gw.binder.example",
            "https://localhost:8787",
            "https://127.0.0.1:8787",
            "https://[::1]:8787",
            "https://0.0.0.0",
        ] {
            let err = validate_prod_gateway_url(bad).unwrap_err();
            assert_eq!(err.code, "ENT_GW_INSECURE", "{bad} 应被拒绝");
        }
    }

    // covers: BR-ACCT-STATE-001, BR-ACCT-DATA-001
    #[test]
    fn unauthorized_clears_vault_and_requires_reauth() {
        let _guard = AUTH_TEST_LOCK.lock().unwrap();
        hold_token("secret-token");
        assert!(current_token().is_some());
        let err = normalize_gateway_http_error(401, "ENT_GATE_HTTP_401", "unauthorized");
        assert!(err.reauth_required, "401 必须要求重认证（优先于 retriable）");
        assert!(err.retriable, "既有错误形状保留 retriable；消费方按 reauth_required 优先处置");
        assert!(!token_vault().lock().unwrap().is_held(), "401 后 TokenVault 必须清空");
        let status = auth_status();
        assert_eq!(status["authenticated"], false);
        assert_eq!(status["account"], serde_json::Value::Null);
        let required = token_required_error();
        assert_eq!(required.code, "ENT_NO_TOKEN");
        assert!(required.reauth_required);
    }

    // covers: BR-ACCT-STATE-001, BR-ACCT-DATA-001
    #[test]
    fn logout_leaves_no_token_or_account_residue() {
        let _guard = AUTH_TEST_LOCK.lock().unwrap();
        hold_token("secret-token");
        if let Ok(mut account) = session_account().lock() {
            *account = Some("dev@binder.local".into());
        }
        assert_eq!(auth_status()["account"], "d***@binder.local");
        logout_session();
        let status = auth_status();
        assert_eq!(status["authenticated"], false);
        assert_eq!(status["account"], serde_json::Value::Null);
        assert!(current_token().is_none());
    }

    // covers: BR-ACCT-DATA-002
    #[test]
    fn account_is_masked_for_ipc_projection() {
        assert_eq!(mask_account("alice@example.com"), "a***@example.com");
        assert_eq!(mask_account("nodomain"), "n***");
    }

    // covers: BR-AG-OBS-003
    #[test]
    fn gateway_sends_correlation_headers_and_observes_request_id() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");
        let server = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = auth.read(&mut buf);
            let token = r#"{"token":"obs-m0-test-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let (header_end, content_length) = loop {
                let n = invoke.read(&mut buf).unwrap();
                assert!(n > 0, "gateway request ended before headers");
                received.extend_from_slice(&buf[..n]);
                if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                    let length = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap_or("0")
                        .parse::<usize>()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while received.len() - header_end < content_length {
                let n = invoke.read(&mut buf).unwrap();
                assert!(n > 0, "gateway request body ended early");
                received.extend_from_slice(&buf[..n]);
            }
            let headers = String::from_utf8_lossy(&received[..header_end]).to_ascii_lowercase();
            assert!(headers.contains("x-binder-turn-id: obs-turn-1"));
            assert!(headers.contains("x-binder-round-index: 2"));
            assert!(headers.contains("x-binder-attempt: 1"));
            assert!(headers.contains("x-binder-purpose: compaction"));
            let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            write!(
                invoke,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Binder-Request-Id: gw-req-obs-001\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                sse.len(),
                sse
            )
            .unwrap();
        });

        let mut observed_req_id: Option<String> = None;
        let mut observed_purpose: Option<String> = None;
        let compaction_msgs = serde_json::json!([
            {"role": "system", "content": "你是文档写作 Agent 的上下文压缩器。"}
        ]);
        let outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_session_and_budget(
                Some("sess-obs-1"),
                "obs-turn-1",
                2,
                "deepseek",
                "deepseek-chat",
                &compaction_msgs,
                &serde_json::json!([]),
                None,
                |_| Ok(()),
                |kind, payload| {
                    if kind == "gateway_build_observed" {
                        observed_req_id = payload["gwRequestId"].as_str().map(str::to_string);
                        observed_purpose = payload["purpose"].as_str().map(str::to_string);
                    }
                    Ok(())
                },
            )
            .await
        }));
        if let Err(err) = outcome {
            panic!("gateway round should succeed: {err:?}");
        }
        server.join().unwrap();
        assert_eq!(observed_req_id.as_deref(), Some("gw-req-obs-001"));
        assert_eq!(observed_purpose.as_deref(), Some("compaction"));
    }

    // covers: BR-AG-OBS-003
    #[test]
    fn gateway_http_response_received_records_uuid_gw_request_id_on_sse_and_error() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let _guard = AUTH_TEST_LOCK.lock().unwrap();
        hold_token("obs-gw-reqid-token");

        let expected_ok_req_id = "cbfffc83-c50e-4271-a5ff-0f3f975368c5";
        let expected_err_req_id = "730d503a-cedc-421e-a523-5851b5223583";
        let turn_ok = format!("obs-gw-reqid-ok-{}", uuid::Uuid::new_v4());
        let turn_err = format!("obs-gw-reqid-err-{}", uuid::Uuid::new_v4());

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");
        let server = std::thread::spawn(move || {
            let read_http_path = |stream: &mut std::net::TcpStream| -> String {
                let mut buf = [0u8; 4096];
                let mut received = Vec::new();
                let (header_end, content_length) = loop {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let first_line = String::from_utf8_lossy(&received[..header_end])
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                first_line
            };

            let mut invoke_count = 0usize;
            while invoke_count < 2 {
                let (mut conn, _) = listener.accept().unwrap();
                let req_line = read_http_path(&mut conn);
                if req_line.contains("/auth/login") {
                    let token = r#"{"token":"obs-gw-reqid-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else if invoke_count == 0 {
                    invoke_count += 1;
                    let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Binder-Request-Id: {expected_ok_req_id}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                } else {
                    invoke_count += 1;
                    let err_body = r#"{"code":"GW_PROVIDER_KEY_MISSING","error":"missing key"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nX-Binder-Request-Id: {expected_err_req_id}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{err_body}",
                        err_body.len()
                    )
                    .unwrap();
                }
            }
        });

        let msgs = serde_json::json!([{"role": "user", "content": "hi"}]);
        let (res_ok, res_err) = tauri::async_runtime::block_on(with_test_gateway(url, async {
            let r1 = stream_round_with_session_and_budget(
                Some("sess-reqid-1"),
                &turn_ok,
                1,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                None,
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            let r2 = stream_round_with_session_and_budget(
                Some("sess-reqid-1"),
                &turn_err,
                2,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                None,
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            (r1, r2)
        }));
        server.join().unwrap();
        if let Err(err) = res_ok {
            panic!("200 SSE round should succeed: {err:?}");
        }
        assert!(matches!(res_err, Ok(RoundOutcome::Failed(_))));

        let snap = crate::ag::dev_log::snapshot();
        let ok_ev = snap
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "gw.http_response_received"
                    && e.trace_id.as_deref() == Some(turn_ok.as_str())
            })
            .expect("200 SSE should emit gw.http_response_received into dev_log");
        assert_eq!(
            ok_ev.meta.as_ref().and_then(|m| m["gwRequestId"].as_str()),
            Some(expected_ok_req_id)
        );
        assert_eq!(
            ok_ev.meta.as_ref().and_then(|m| m["status"].as_u64()),
            Some(200)
        );

        let err_ev = snap
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "gw.http_response_received"
                    && e.trace_id.as_deref() == Some(turn_err.as_str())
            })
            .expect("503 error response should emit gw.http_response_received into dev_log");
        assert_eq!(
            err_ev.meta.as_ref().and_then(|m| m["gwRequestId"].as_str()),
            Some(expected_err_req_id)
        );
        assert_eq!(
            err_ev.meta.as_ref().and_then(|m| m["status"].as_u64()),
            Some(503)
        );
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn compaction_options_send_purpose_header_and_disable_thinking_flag() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");

        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let mut captured_purpose: Option<String> = None;
            let mut captured_body: Option<serde_json::Value> = None;
            for _ in 0..2 {
                let (mut conn, _) = listener.accept().unwrap();
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let (header_end, content_length) = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let header_str = String::from_utf8_lossy(&received[..header_end]).to_string();
                let body_str =
                    String::from_utf8_lossy(&received[header_end..header_end + content_length])
                        .to_string();
                if header_str.contains("/auth/login") {
                    let token = r#"{"token":"compaction-opts-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else {
                    captured_purpose = header_str
                        .lines()
                        .find_map(|line| {
                            let lower = line.to_ascii_lowercase();
                            lower
                                .strip_prefix("x-binder-purpose:")
                                .map(|v| v.trim().to_string())
                        });
                    captured_body = serde_json::from_str(&body_str).ok();
                    let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                    break;
                }
            }
            (captured_purpose, captured_body)
        });

        let msgs = serde_json::json!([{"role": "system", "content": "summarize"}, {"role": "user", "content": "hi"}]);
        let res = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_options(
                Some("sess-compaction-opts"),
                "turn-compaction-opts",
                3,
                "deepseek",
                "deepseek-flash",
                &msgs,
                &serde_json::json!([]),
                Some(4_096),
                GatewayRoundOptions {
                    purpose: Some("compaction"),
                    disable_thinking: true,
                },
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await
        }));
        assert!(matches!(res, Ok(RoundOutcome::Done { .. })));
        let (purpose, body) = server.join().unwrap();
        assert_eq!(purpose.as_deref(), Some("compaction"));
        let body = body.expect("captured invoke body");
        assert_eq!(body["purpose"], "compaction");
        assert_eq!(body["disable_thinking"], true);
        assert_eq!(body["max_tokens"], 4_096);
        assert_eq!(body["max_tokens_tier"], "compact");
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn stream_round_sends_max_tokens_tier_in_body_and_header() {
        assert_eq!(infer_gateway_max_tokens_tier(4_096, "compaction"), "compact");
        assert_eq!(infer_gateway_max_tokens_tier(8_192, "main_turn"), "compact");
        assert_eq!(infer_gateway_max_tokens_tier(16_384, "main_turn"), "standard");
        assert_eq!(
            infer_gateway_max_tokens_tier(65_536, "main_turn"),
            "standard",
            "默认主回合不得隐式升级为 extended 绕过 GW 思考模式 16384 封顶护栏"
        );

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");

        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let mut captured_tier: Option<String> = None;
            let mut captured_body: Option<serde_json::Value> = None;
            for _ in 0..2 {
                let (mut conn, _) = listener.accept().unwrap();
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let (header_end, content_length) = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let header_str = String::from_utf8_lossy(&received[..header_end]).to_string();
                let body_str =
                    String::from_utf8_lossy(&received[header_end..header_end + content_length])
                        .to_string();
                if header_str.contains("/auth/login") {
                    let token = r#"{"token":"tier-contract-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else {
                    captured_tier = header_str.lines().find_map(|line| {
                        let lower = line.to_ascii_lowercase();
                        lower
                            .strip_prefix("x-binder-max-tokens-tier:")
                            .map(|v| v.trim().to_string())
                    });
                    captured_body = serde_json::from_str(&body_str).ok();
                    let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                    break;
                }
            }
            (captured_tier, captured_body)
        });

        let msgs = serde_json::json!([{"role": "user", "content": "hi"}]);
        let res = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_options(
                Some("sess-tier-contract"),
                "turn-tier-contract",
                1,
                "deepseek",
                "deepseek-pro",
                &msgs,
                &serde_json::json!([]),
                Some(16_384),
                GatewayRoundOptions::default(),
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await
        }));
        assert!(matches!(res, Ok(RoundOutcome::Done { .. })));
        let (tier_header, body) = server.join().unwrap();
        assert_eq!(tier_header.as_deref(), Some("standard"));
        let body = body.expect("captured invoke body");
        assert_eq!(body["max_tokens"], 16_384);
        assert_eq!(body["max_tokens_tier"], "standard");
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn retry_attempts_increment_per_round_and_network_error_preserves_cause_code() {
        assert_eq!(
            classify_gateway_error(
                &IpcError::new("GW_UPSTREAM_NETWORK_ERR", "DNS ENOTFOUND", true, false),
                None,
            ),
            GatewayErrorKind::Transport { retriable: true }
        );

        let turn_id = format!("turn-retry-attempt-{}", uuid::Uuid::new_v4());
        assert_eq!(next_gateway_attempt(&turn_id, 1, "main_turn"), 1);
        assert_eq!(next_gateway_attempt(&turn_id, 1, "main_turn"), 2);
        assert_eq!(next_gateway_attempt(&turn_id, 1, "compaction"), 1);
        assert_eq!(next_gateway_attempt(&turn_id, 2, "main_turn"), 1);

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");

        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let mut captured_attempts = Vec::new();
            for _ in 0..8 {
                if captured_attempts.len() >= 2 {
                    break;
                }
                let (mut conn, _) = listener.accept().unwrap();
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let (header_end, content_length) = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let header_str = String::from_utf8_lossy(&received[..header_end]).to_string();
                if header_str.contains("/auth/login") {
                    let token = r#"{"token":"retry-diag-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else {
                    if let Some(att) = header_str.lines().find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("x-binder-attempt:")
                            .map(|v| v.trim().to_string())
                    }) {
                        captured_attempts.push(att);
                    }
                    let sse = "event: error\ndata: {\"code\":\"GW_UPSTREAM_NETWORK_ERR\",\"message\":\"上游模型网络连接异常（ENOTFOUND）\",\"retriable\":true,\"causeCode\":\"ENOTFOUND\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                }
            }
            captured_attempts
        });

        let http_turn_id = format!("turn-http-retry-{}", uuid::Uuid::new_v4());
        let msgs = serde_json::json!([{"role": "user", "content": "hi"}]);
        let (r1, r2) = tauri::async_runtime::block_on(with_test_gateway(url, async {
            let first = stream_round_with_options(
                Some("sess-retry-diag"),
                &http_turn_id,
                3,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                Some(16_384),
                GatewayRoundOptions::default(),
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            let second = stream_round_with_options(
                Some("sess-retry-diag"),
                &http_turn_id,
                3,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                Some(16_384),
                GatewayRoundOptions::default(),
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            (first, second)
        }));
        match r1 {
            Ok(RoundOutcome::Failed(err)) => {
                assert_eq!(err.code, "GW_UPSTREAM_NETWORK_ERR");
                assert!(err.retriable);
            }
            _ => panic!("expected RoundOutcome::Failed(GW_UPSTREAM_NETWORK_ERR)"),
        }
        match r2 {
            Ok(RoundOutcome::Failed(err)) => {
                assert_eq!(err.code, "GW_UPSTREAM_NETWORK_ERR");
                assert!(err.retriable);
            }
            _ => panic!("expected second attempt RoundOutcome::Failed(GW_UPSTREAM_NETWORK_ERR)"),
        }
        let attempts = server.join().unwrap();
        assert_eq!(attempts, vec!["1".to_string(), "2".to_string()]);

        let snap = crate::ag::dev_log::snapshot();
        let err_ev = snap.entries.iter().rev().find(|e| {
            e.event == "gw.provider_error" && e.trace_id.as_deref() == Some(http_turn_id.as_str())
        });
        let meta = err_ev
            .and_then(|e| e.meta.as_ref())
            .expect("gw.provider_error should be emitted into dev_log");
        assert_eq!(meta["code"], "GW_UPSTREAM_NETWORK_ERR");
        assert_eq!(meta["causeCode"], "ENOTFOUND");
        assert_eq!(meta["category"], "network");
        assert_eq!(meta["attempt"], 2);

        // Non-network errors carrying causeCode must NOT be misclassified as "network".
        assert_eq!(
            provider_error_diagnostic_category("GW_UPSTREAM_NETWORK_ERR"),
            Some("network")
        );
        assert_eq!(
            provider_error_diagnostic_category("AG_GW_STREAM_TIMEOUT"),
            Some("timeout")
        );
        assert_eq!(
            provider_error_diagnostic_category("GW_PROVIDER_PROTOCOL"),
            Some("protocol")
        );
        assert_eq!(
            provider_error_diagnostic_category("GW_STREAM_ERR"),
            Some("stream")
        );
        assert_eq!(provider_error_diagnostic_category("GW_UPSTREAM_RATE_LIMITED"), None);
    }

    // covers: BR-AG-DATA-019
    #[test]
    fn ensure_model_catalog_for_persists_snapshot_and_hydrates_isolated_cold_cache() {
        use std::io::{Read, Write};

        let tmp_dir = std::env::temp_dir().join(format!(
            "ent-model-catalog-snapshot-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let _ = conn.read(&mut buf);
            let body = serde_json::json!({
                "models": [
                    {
                        "provider": "deepseek",
                        "model": "deepseek-v4-pro",
                        "label": "DeepSeek Pro",
                        "source": "preset",
                        "limits": { "contextWindow": 147000, "maxOutputTokens": 65536 },
                        "capabilities": { "vision": false, "visionSupport": "unsupported" }
                    },
                    {
                        "provider": "deepseek",
                        "model": "deepseek-flash",
                        "label": "DeepSeek Flash",
                        "source": "preset",
                        "limits": { "contextWindow": 147000 },
                        "capabilities": { "vision": false, "visionSupport": "unsupported" }
                    }
                ]
            })
            .to_string();
            write!(
                conn,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });

        tauri::async_runtime::block_on(with_isolated_model_catalog_cache(with_test_gateway(
            url,
            async {
                assert!(cached_model_catalog().is_empty());
                assert!(
                    ensure_model_catalog_for("deepseek", "deepseek-v4-pro", Some(tmp_dir.as_path()))
                        .await
                );
                let desc = cached_model_descriptor("deepseek", "deepseek-v4-pro")
                    .expect("descriptor must be cached after warmup");
                assert_eq!(
                    desc.capabilities.as_ref().and_then(|c| c["visionSupport"].as_str()),
                    Some("unsupported")
                );
            },
        )));
        server.join().unwrap();

        let snap_file = model_catalog_snapshot_path(&tmp_dir);
        assert!(snap_file.exists(), "L3 模型目录快照文件必须落盘");

        // 模拟重启后冷内存缓存：直接从磁盘快照回灌，不依赖外部网关
        with_isolated_model_catalog_cache_sync(|| {
            assert!(cached_model_catalog().is_empty());
            let hydrated = hydrate_model_catalog_from_snapshot(&snap_file);
            assert_eq!(hydrated, 2);
            let desc = cached_model_descriptor("deepseek", "deepseek-v4-pro")
                .expect("descriptor must hydrate from snapshot");
            assert_eq!(
                desc.capabilities.as_ref().and_then(|c| c["vision"].as_bool()),
                Some(false)
            );
        });

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
