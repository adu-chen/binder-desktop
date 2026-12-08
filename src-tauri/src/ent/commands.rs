//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。

use crate::*;

/// PI-BYOK-DEV-01 · BYOK 客户端入口：用户 provider 密钥一次性上送 dev 网关代持（零残留，客户端不持久化，
/// X-FORBID-001）。key 经 ent::byok 上送后即清零；不回显明文。
#[tauri::command]
pub(crate) async fn byok_upload(provider: String, key: String) -> Result<(), IpcError> {
    if key.trim().is_empty() {
        return Err(IpcError::new("ENT_BYOK_EMPTY", "密钥为空", false, false));
    }
    ent::byok::upload_to_gateway(&provider, key).await
}

/// MODEL-CONFIG-01 · 预设模型清单（TERM-AG-010 / AG-MODEL-CATALOG）：桌面端仅消费标识符，不承载配置权威源。
#[tauri::command]
pub(crate) async fn list_models(
    app: tauri::AppHandle,
    force_refresh: Option<bool>,
) -> Result<Vec<ent::gateway::PresetModel>, IpcError> {
    use tauri::Manager;
    if let Ok(data_dir) = app.path().app_data_dir() {
        ent::gateway::set_model_catalog_snapshot_dir(data_dir);
    }
    ent::gateway::fetch_preset_models(force_refresh.unwrap_or(false)).await
}

/// MODEL-CONFIG-01 · BYOK 已配置 provider 列表（脱敏 preview，不回显明文）。
#[tauri::command]
pub(crate) async fn byok_list_providers() -> Result<Vec<serde_json::Value>, IpcError> {
    ent::byok::list_providers().await
}

/// MODEL-CONFIG-01 · 删除指定 provider 的 BYOK 密钥（立即生效，A-GW-M-D-01 PI-GW-02）。
#[tauri::command]
pub(crate) async fn byok_delete_key(provider: String) -> Result<(), IpcError> {
    ent::byok::delete_key(&provider).await
}

/// AE-FOLLOWUP-02 · 脱敏测试已配置 BYOK provider 的真实上游连通性（零密钥参数，不回显明文）。
#[tauri::command]
pub(crate) async fn byok_test_connection(
    provider: String,
    model: Option<String>,
) -> Result<serde_json::Value, IpcError> {
    ent::byok::test_connection(&provider, model.as_deref()).await
}

/**
 * @GOV
 * codes:    BR-ENT-DATA-002-QUERY-ENT-CLOUD-GATE-004
 * type:     QUERY
 * chain:    CLOUD-GATE
 * rules:    BR-ENT-DATA-002
 * boundary: in=SessionToken | out=ReadonlySubscriptionSnapshot(planStatusQuotaByokNoCacheNoGateDecision)
 */
/// 订阅/配额只读快照（BR-ENT-DATA-002）：仅展示，不缓存，不参与任何门禁放行。
#[tauri::command]
pub(crate) async fn ent_subscription_status() -> Result<serde_json::Value, IpcError> {
    let token = crate::acct::auth_service::ensure_session_token().await?;
    let url = format!(
        "{}/subscription/status",
        crate::acct::endpoint::resolve_gateway_base_url()?
    );
    let resp = ent::gateway::pooled_gateway_client()?
        .get(&url)
        .bearer_auth(&token)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| {
            IpcError::new(
                "ENT_SUBSCRIPTION_UNREACHABLE",
                &format!("订阅状态查询失败：{e}"),
                true,
                false,
            )
        })?;
    if resp.status().as_u16() == 401 {
        crate::acct::auth_service::clear_session_token();
        return Err(IpcError::new(
            "ENT_NO_TOKEN",
            "登录已过期，请重新登录后查看订阅",
            false,
            true,
        ));
    }
    if !resp.status().is_success() {
        return Err(IpcError::new(
            "ENT_SUBSCRIPTION_HTTP_ERROR",
            &format!("订阅状态查询返回 HTTP {}", resp.status().as_u16()),
            resp.status().is_server_error() || resp.status().as_u16() == 429,
            false,
        ));
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| {
        IpcError::new(
            "ENT_SUBSCRIPTION_BAD_RESPONSE",
            &format!("订阅状态响应无法解析：{e}"),
            false,
            false,
        )
    })?;
    project_subscription_snapshot(&body)
}

fn subscription_bad_response(message: &str) -> IpcError {
    IpcError::new("ENT_SUBSCRIPTION_BAD_RESPONSE", message, false, false)
}

fn quota_pair(value: &serde_json::Value, key: &str) -> Result<serde_json::Value, IpcError> {
    let used = value
        .get("used")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| subscription_bad_response(&format!("{key}.used 缺失或非法")))?;
    let limit = value
        .get("limit")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| subscription_bad_response(&format!("{key}.limit 缺失或非法")))?;
    Ok(serde_json::json!({ "used": used, "limit": limit }))
}

/// 白名单投影：只透出展示字段，拒绝携带令牌或未知敏感字段。
fn project_subscription_snapshot(body: &serde_json::Value) -> Result<serde_json::Value, IpcError> {
    let plan = body
        .get("plan")
        .and_then(|v| v.as_str())
        .ok_or_else(|| subscription_bad_response("plan 缺失"))?;
    let status = body
        .get("subscription_status")
        .and_then(|v| v.as_str())
        .ok_or_else(|| subscription_bad_response("subscription_status 缺失"))?;
    let byok_allowed = body
        .get("byok_allowed")
        .and_then(|v| v.as_bool())
        .ok_or_else(|| subscription_bad_response("byok_allowed 缺失"))?;
    let daily = quota_pair(
        body.get("daily")
            .ok_or_else(|| subscription_bad_response("daily 缺失"))?,
        "daily",
    )?;
    let monthly = quota_pair(
        body.get("monthly")
            .ok_or_else(|| subscription_bad_response("monthly 缺失"))?,
        "monthly",
    )?;
    let generated_at = body
        .get("generated_at")
        .and_then(|v| v.as_str())
        .ok_or_else(|| subscription_bad_response("generated_at 缺失"))?;
    Ok(serde_json::json!({
        "plan": plan,
        "subscription_status": status,
        "byok_allowed": byok_allowed,
        "daily": daily,
        "monthly": monthly,
        "generated_at": generated_at,
    }))
}

/// Track D 生产态遥测：查询 Strict Opt-in 开关（默认关闭）。
#[tauri::command]
pub(crate) fn ent_telemetry_get_opt_in() -> bool {
    ent::telemetry::is_opt_in()
}

/// Track D 生产态遥测：显式设置 Strict Opt-in 开关并持久化。
#[tauri::command]
pub(crate) fn ent_telemetry_set_opt_in(enabled: bool) -> Result<bool, IpcError> {
    ent::telemetry::set_opt_in(enabled)
}

/// Track D 生产态遥测：按需上报单条脱敏事件（未开启 Opt-in 时直接返回 false，零网络调用）。
#[tauri::command]
pub(crate) async fn ent_telemetry_emit(
    event_type: String,
    duration_ms: Option<u64>,
    error_code: Option<String>,
    meta: Option<serde_json::Value>,
) -> bool {
    ent::telemetry::emit_command_event(
        &event_type,
        duration_ms,
        error_code.as_deref(),
        meta.as_ref(),
    )
    .await
}

#[cfg(test)]
mod subscription_tests {
    use super::*;

    // covers: BR-ENT-DATA-002
    #[test]
    fn projects_only_whitelisted_snapshot_fields() {
        let body = serde_json::json!({
            "plan": "free",
            "subscription_status": "active",
            "byok_allowed": true,
            "daily": { "used": 3, "limit": 10 },
            "monthly": { "used": 9, "limit": 500 },
            "generated_at": "2026-12-06T04:00:00.000Z",
            "token": "must-not-leak"
        });
        let projected = project_subscription_snapshot(&body).unwrap();
        assert_eq!(projected["plan"], "free");
        assert_eq!(projected["daily"]["used"], 3);
        assert_eq!(projected["monthly"]["limit"], 500);
        assert!(projected.get("token").is_none(), "未知字段不得透出");
    }

    // covers: BR-ENT-DATA-002
    #[test]
    fn rejects_missing_quota_fields_instead_of_faking_zero() {
        let body = serde_json::json!({
            "plan": "free",
            "subscription_status": "active",
            "byok_allowed": true,
            "daily": { "used": 3 },
            "monthly": { "used": 9, "limit": 500 },
            "generated_at": "2026-12-06T04:00:00.000Z"
        });
        let err = project_subscription_snapshot(&body).unwrap_err();
        assert_eq!(err.code, "ENT_SUBSCRIPTION_BAD_RESPONSE");
    }
}
