//! PI-ACCT-03 · 账号命令面（PROD-AUTH-CUTOVER-01 / BR-ACCT-STATE-001 / BR-ACCT-DATA-001/002）
//!
//! 只返回脱敏认证态；SessionToken 明文不经 IPC。命令实现名采用 Tauri 标识符
//! `acct_status` / `acct_login` / `acct_logout`（前端按同名 invoke）。
//!
//! ACCT-2-1：命令面只依赖 `crate::acct::{auth_service,endpoint}`，彻底移除 ENT 引用；
//! 登录/登出/状态查询由进程级 `AuthService` 单真值承接。

use std::time::Duration;

use crate::acct::auth_service;
use crate::acct::endpoint;
use crate::acct::lifecycle::{AuthClient, SessionLifecycle, DEFAULT_AUTH_TIMEOUT};
use crate::acct::model::mask_account;
use crate::acct::token::TokenVault;
use crate::ipc::IpcError;

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-004
 * type:     QUERY
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=None | out=DesensitizedAuthStatus(accountModeNoTokenPlaintext) | delegate=auth_service::auth_status
 */
#[tauri::command]
pub(crate) async fn acct_status() -> Result<serde_json::Value, IpcError> {
    Ok(auth_service::auth_status())
}

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005, BR-ACCT-DATA-002-RB-ACCT-CLOUD-AUTH-005
 * type:     RB
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001, BR-ACCT-DATA-002
 * boundary: in=EmailAndPassword | out=AuthenticatedStatus(tokenHeldInVaultNotReturned) | delegate=auth_service::login_with_credentials
 */
#[tauri::command]
pub(crate) async fn acct_login(
    email: String,
    password: String,
) -> Result<serde_json::Value, IpcError> {
    if email.trim().is_empty() || password.is_empty() {
        return Err(IpcError::new(
            "ACCT_CREDENTIALS_REQUIRED",
            "邮箱与密码不能为空",
            false,
            false,
        ));
    }
    // A3：切号前尽力撤销旧服务端会话；同账号重新认证不触发。
    let status = auth_service::auth_status();
    if status
        .get("authenticated")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        let new_account = mask_account(email.trim());
        let current = status
            .get("account")
            .and_then(serde_json::Value::as_str)
            .map(ToString::to_string);
        if current.as_deref() != Some(new_account.as_str()) {
            revoke_server_session_best_effort().await;
            auth_service::clear_session_token();
        }
    }
    auth_service::login_with_credentials(email.trim(), Some(&password)).await?;
    Ok(auth_service::auth_status())
}

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007, BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-007
 * type:     EFFECT
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001, BR-ACCT-DATA-001
 * boundary: in=None | out=UnauthenticatedStatus(vaultClearedNoResidue) | effect=memory+keychain | does_not=retainTokenOrAccount
 */
#[tauri::command]
pub(crate) async fn acct_logout() -> Result<serde_json::Value, IpcError> {
    // 先尽力撤销服务端会话；网络失败不阻断本地清态（A3）。
    revoke_server_session_best_effort().await;
    auth_service::logout_session();
    Ok(auth_service::auth_status())
}

/// 只经 ACCT endpoint/AuthClient 撤销；失败不影响本地清态。
async fn revoke_server_session_best_effort() {
    if let Ok(base_url) = endpoint::resolve_gateway_base_url() {
        if let Ok(http) = auth_service::build_auth_http_client(&base_url) {
            if let Ok(client) = AuthClient::new(
                base_url,
                http,
                Duration::from_secs(2).min(DEFAULT_AUTH_TIMEOUT),
            ) {
                let mut lifecycle = SessionLifecycle::new(client, TokenVault::new());
                let _ = lifecycle.logout().await;
            }
        }
    }
}
