//! 受控 Web 研究 / 生图代理。
use super::*;
use crate::ipc::IpcError;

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
