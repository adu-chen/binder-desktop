//! 门禁状态/裁决/错误分类。
use super::*;
use crate::ipc::IpcError;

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

#[derive(Debug, Default, serde::Deserialize)]
pub(crate) struct GatewayErrorEnvelope {
    code: Option<String>,
    reason: Option<String>,
    #[allow(dead_code)]
    retriable: Option<bool>,
    reauth_required: Option<bool>,
}

pub(crate) fn parse_gateway_error_envelope(body: &str) -> GatewayErrorEnvelope {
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
pub(crate) fn gate_decision_from_gateway_error(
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
pub(crate) struct GateCheckBody {
    pub(crate) verdict: String,
    pub(crate) reason: Option<String>,
    pub(crate) reauth_required: Option<bool>,
}

pub(crate) fn verdict_from_gate_body(body: &GateCheckBody) -> Result<ServerVerdict, IpcError> {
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
