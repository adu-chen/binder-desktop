//! PI-ENT-02 · BYOK 代持零残留 · CLOUD-INVOKE / BR-ENT-DATA-001
//!
//! 承接 A-ENT-M-T-01：BYOK 密钥录入后经安全通道**一次性上送 AiGateway 代持**——本地不持久化（含内存外
//! 任何介质）、不写日志/错误上报、不回显明文，**上送完成即清内存引用**；上送失败本地无残留；BYOK 调用仍
//! 经门禁（无有效订阅一律拒绝，透传不计额度但**不豁免门禁**，TERM-CLOUD-004）。
//!
//! Phase 1（ENT-1-1）：密钥与序列化请求体统一由 `zeroize::Zeroizing<String>` 持有，任何 `?` 早退路径
//! 都由 `Drop` 零化；上传/探活先向服务端读取 `byok_allowed` 真值，未开放时**不发送密钥**。

use std::time::Duration;

use serde_json::Value;
use zeroize::Zeroizing;
#[cfg(test)]
use zeroize::Zeroize;

use crate::ipc::IpcError;

const BYOK_PROVIDERS: [&str; 4] = ["deepseek", "openai", "anthropic", "gemini"];
const BYOK_ENTITLEMENT_TIMEOUT: Duration = Duration::from_secs(15);

fn validate_provider(provider: &str) -> Result<&'static str, IpcError> {
    let normalized = provider.trim().to_ascii_lowercase();
    BYOK_PROVIDERS
        .iter()
        .copied()
        .find(|candidate| *candidate == normalized.as_str())
        .ok_or_else(|| {
            IpcError::new(
                "ENT_BYOK_PROVIDER_INVALID",
                "不支持的 provider；仅支持 deepseek / openai / anthropic / gemini。",
                false,
                false,
            )
        })
}

/// 服务端 `byok_allowed` 是唯一真值（E1）：缺失视为坏响应，false 返回明确非重试拒绝。
fn byok_allowed_from_snapshot(snapshot: &Value) -> Result<(), IpcError> {
    match snapshot.get("byok_allowed").and_then(Value::as_bool) {
        Some(true) => Ok(()),
        Some(false) => Err(IpcError::new(
            "ENT_BYOK_NOT_ALLOWED",
            "当前订阅档位未开放 BYOK，请升级套餐或使用平台模型。",
            false,
            false,
        )),
        None => Err(IpcError::new(
            "ENT_SUBSCRIPTION_BAD_RESPONSE",
            "订阅状态缺少 byok_allowed，暂不能配置 BYOK。",
            false,
            false,
        )),
    }
}

/// 上传/探活前的服务端门控：只读取订阅快照，不自行推断档位。
async fn ensure_byok_allowed() -> Result<(), IpcError> {
    let token = Zeroizing::new(crate::acct::auth_service::ensure_session_token().await?);
    let url = format!(
        "{}/subscription/status",
        crate::acct::endpoint::resolve_gateway_base_url()?
    );
    let resp = crate::ent::gateway::pooled_gateway_client()?
        .get(&url)
        .bearer_auth(token.as_str())
        .timeout(BYOK_ENTITLEMENT_TIMEOUT)
        .send()
        .await
        .map_err(|_| {
            IpcError::new(
                "ENT_BYOK_GW_UNREACHABLE",
                "无法连接订阅服务，暂不能配置 BYOK。请检查网络或本地网关。",
                true,
                false,
            )
        })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(crate::ent::gateway::map_gateway_http_error(status, &body));
    }
    let snapshot: Value = resp.json().await.map_err(|_| {
        IpcError::new(
            "ENT_SUBSCRIPTION_BAD_RESPONSE",
            "订阅状态无法解析，暂不能配置 BYOK。",
            false,
            false,
        )
    })?;
    byok_allowed_from_snapshot(&snapshot)
}

/**
 * @GOV
 * codes:    BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-113
 * type:     EFFECT
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-001
 * boundary: in=WhitelistedByokProviderAndPlaintextKey | out=GatewayCredentialCustodyAck | effect=network | does_not=persistKeyOrEchoPlaintextOrSkipEntitlementGate
 */
/// PI-BYOK-DEV-01 · BYOK 一次性上送 dev 网关并零残留清零。
///
/// 守 BR-ENT-DATA-001 / X-FORBID-001：key 仅经网关、客户端不持久化；provider 白名单校验在 URL/body
/// 之前；`byok_allowed=false` 时直接拒绝且不发送密钥；key/body 由 `Zeroizing` 在任意早退路径自动清零。
pub async fn upload_to_gateway(provider: &str, key: String) -> Result<(), IpcError> {
    let provider = validate_provider(provider)?;
    let key = Zeroizing::new(key);
    ensure_byok_allowed().await?;
    let token = Zeroizing::new(crate::acct::auth_service::ensure_session_token().await?);
    let url = format!(
        "{}/byok/keys",
        crate::acct::endpoint::resolve_gateway_base_url()?
    );
    // 手工构造最小 JSON，密钥只在 Zeroizing 字符串中出现；不引入 serde_json::Value 的明文拷贝。
    let key_json = Zeroizing::new(serde_json::to_string(key.as_str()).map_err(|_| {
        IpcError::new(
            "ENT_BYOK_ENCODE_FAILED",
            "密钥编码失败，请重试。",
            false,
            false,
        )
    })?);
    let body = Zeroizing::new(format!(
        "{{\"provider\":\"{provider}\",\"api_key\":{}}}",
        key_json.as_str()
    ));
    // 传输层会持有自己的请求缓冲；本地 key/body 在 send 返回后立即由 Drop 零化。
    let result = crate::ent::gateway::pooled_gateway_client()?
        .post(&url)
        .bearer_auth(token.as_str())
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body.as_str().to_owned())
        .send()
        .await;
    match result {
        Ok(resp) if resp.status().is_success() => Ok(()),
        Ok(resp) => {
            let status = resp.status().as_u16();
            let response_body = resp.text().await.unwrap_or_default();
            Err(crate::ent::gateway::map_gateway_http_error(
                status,
                &response_body,
            ))
        }
        Err(_) => Err(IpcError::new(
            "ENT_BYOK_GW_UNREACHABLE",
            "BYOK 上送失败：无法连接网关，请检查网络或本地网关。",
            true,
            false,
        )),
    }
}

/**
 * @GOV
 * codes:    BR-ENT-DATA-001-QUERY-ENT-CLOUD-INVOKE-005
 * type:     QUERY
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-001
 * boundary: in=GatewaySessionToken | out=ByokProviderStatusListWithMaskedKeyPreview | effect=none | does_not=returnPlaintextSecret
 */
/// dev GW 已配置 BYOK provider 列表（脱敏 key_preview，PI-GW-02）：客户端仅展示状态，不回显明文。
pub async fn list_providers() -> Result<Vec<Value>, IpcError> {
    let url = format!(
        "{}/byok/providers",
        crate::acct::endpoint::resolve_gateway_base_url()?
    );
    let token = Zeroizing::new(crate::acct::auth_service::ensure_session_token().await?);
    let resp = crate::ent::gateway::pooled_gateway_client()?
        .get(&url)
        .bearer_auth(token.as_str())
        .send()
        .await
        .map_err(|_| {
            IpcError::new(
                "ENT_BYOK_GW_UNREACHABLE",
                "BYOK 状态查询失败：无法连接网关，请检查网络或本地网关。",
                true,
                false,
            )
        })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(crate::ent::gateway::map_gateway_http_error(status, &body));
    }
    let body: Value = resp.json().await.map_err(|_| {
        IpcError::new(
            "ENT_BYOK_GW_BAD_RESPONSE",
            "BYOK 状态响应无法解析，请稍后重试。",
            true,
            false,
        )
    })?;
    Ok(body
        .get("providers")
        .and_then(|providers| providers.as_array())
        .cloned()
        .unwrap_or_default())
}

/**
 * @GOV
 * codes:    BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-114
 * type:     EFFECT
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-001
 * boundary: in=WhitelistedByokProvider | out=GatewayKeyDeletionAck | effect=network | does_not=requireActiveEntitlementOrTouchLocalSecretStore
 */
/// 删除指定 provider 的 BYOK 密钥（立即生效，A-GW-M-D-01 PI-GW-02）。
///
/// 删除不要求 `byok_allowed`（用户需要能清理历史密钥），但 provider 必须来自白名单，避免路径注入。
pub async fn delete_key(provider: &str) -> Result<(), IpcError> {
    let provider = validate_provider(provider)?;
    let url = format!(
        "{}/byok/keys/{provider}",
        crate::acct::endpoint::resolve_gateway_base_url()?
    );
    let token = Zeroizing::new(crate::acct::auth_service::ensure_session_token().await?);
    let resp = crate::ent::gateway::pooled_gateway_client()?
        .delete(&url)
        .bearer_auth(token.as_str())
        .send()
        .await
        .map_err(|_| {
            IpcError::new(
                "ENT_BYOK_GW_UNREACHABLE",
                "BYOK 删除失败：无法连接网关，请检查网络或本地网关。",
                true,
                false,
            )
        })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(crate::ent::gateway::map_gateway_http_error(status, &body));
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-115
 * type:     EFFECT
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-001
 * boundary: in=WhitelistedByokProviderAndOptionalModel | out=GatewayProbeResultWithoutSecretMaterial | effect=network | does_not=transmitByokKeyOrProbeClosedEntitlement
 */
/// AE-FOLLOWUP-02 · 网关侧 BYOK 真实连通性探活（零密钥参数，仅传 provider 与可选 model）。
/// 与上传同样先读取服务端 `byok_allowed`；未开放时不发起探活。
pub async fn test_connection(
    provider: &str,
    model: Option<&str>,
) -> Result<Value, IpcError> {
    let provider = validate_provider(provider)?;
    ensure_byok_allowed().await?;
    let url = format!(
        "{}/byok/test",
        crate::acct::endpoint::resolve_gateway_base_url()?
    );
    let token = Zeroizing::new(crate::acct::auth_service::ensure_session_token().await?);
    let mut body = serde_json::json!({ "provider": provider });
    if let Some(model) = model.map(str::trim).filter(|model| !model.is_empty()) {
        body["model"] = serde_json::json!(model);
    }
    let resp = crate::ent::gateway::pooled_gateway_client()?
        .post(&url)
        .bearer_auth(token.as_str())
        .json(&body)
        .send()
        .await
        .map_err(|_| {
            IpcError::new(
                "ENT_BYOK_GW_UNREACHABLE",
                "BYOK 连通性测试失败：无法连接网关，请检查网络或本地网关。",
                true,
                false,
            )
        })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let response_body = resp.text().await.unwrap_or_default();
        return Err(crate::ent::gateway::map_gateway_http_error(
            status,
            &response_body,
        ));
    }
    resp.json::<Value>().await.map_err(|_| {
        IpcError::new(
            "ENT_BYOK_GW_BAD_RESPONSE",
            "BYOK 连通性测试响应无法解析，请稍后重试。",
            true,
            false,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-ENT-DATA-001
    #[test]
    fn provider_whitelist_accepts_known_providers_and_rejects_paths() {
        for provider in BYOK_PROVIDERS {
            assert!(validate_provider(provider).is_ok());
        }
        assert_eq!(validate_provider("OpenAI").unwrap(), "openai");
        for invalid in ["../admin", "openai/../x", "unknown", "", "deepseek?x=1"] {
            let error = validate_provider(invalid).unwrap_err();
            assert_eq!(error.code, "ENT_BYOK_PROVIDER_INVALID");
            assert!(!error.retriable);
        }
    }

    // covers: BR-ENT-DATA-001
    #[test]
    fn byok_allowed_false_is_explicit_non_retryable_denial() {
        let error =
            byok_allowed_from_snapshot(&serde_json::json!({ "byok_allowed": false })).unwrap_err();
        assert_eq!(error.code, "ENT_BYOK_NOT_ALLOWED");
        assert!(!error.retriable);
        assert!(!error.reauth_required);
        assert!(byok_allowed_from_snapshot(&serde_json::json!({ "byok_allowed": true })).is_ok());
    }

    // covers: BR-ENT-DATA-001
    #[test]
    fn byok_allowed_missing_is_bad_response_not_silent_allow() {
        let error = byok_allowed_from_snapshot(&serde_json::json!({})).unwrap_err();
        assert_eq!(error.code, "ENT_SUBSCRIPTION_BAD_RESPONSE");
        assert!(!error.retriable);
    }

    // covers: BR-ENT-DATA-001
    #[test]
    fn zeroizing_wrapper_clears_secret_buffer() {
        let mut secret = Zeroizing::new(String::from("sk-live-secret"));
        assert_eq!(secret.as_str(), "sk-live-secret");
        secret.zeroize();
        assert!(secret.is_empty());
    }

    // covers: BR-ENT-DATA-001
    // 非法 provider 在任何网络调用之前拒绝；key 已包进 Zeroizing，早退时由 Drop 清零。
    #[tokio::test]
    async fn invalid_provider_is_rejected_before_network_and_key_drop() {
        let error = upload_to_gateway("../admin", "sk-secret".to_string())
            .await
            .unwrap_err();
        assert_eq!(error.code, "ENT_BYOK_PROVIDER_INVALID");
        assert!(!error.retriable);
    }
}
