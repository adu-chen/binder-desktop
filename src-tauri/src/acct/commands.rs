//! PI-ACCT-03 · 账号命令面（PROD-AUTH-CUTOVER-01 / BR-ACCT-STATE-001 / BR-ACCT-DATA-001/002）
//!
//! 只返回脱敏登录态；SessionToken 明文不经 IPC。命令实现名采用 Tauri 标识符
//! `acct_status` / `acct_login` / `acct_logout`（前端按同名 invoke）。
//!
//! ACCT-1-1：`acct_status` 在启动恢复后补脱敏账号摘要；`acct_logout` 先 best-effort 撤销服务端
//! 会话，再清 TokenVault/Keychain。Phase 1 不抽离 `ent/gateway.rs`，登录仍复用既有 gateway 入口。

use std::time::Duration;

use crate::acct::lifecycle::{AuthClient, SessionLifecycle};
use crate::acct::model::{mask_account, AccountSessionSummary, AcctMode, AuthProvider};
use crate::acct::secret_store::{default_summary_store, SecretStore};
use crate::acct::token::TokenVault;
use crate::ent::gateway;
use crate::ipc::IpcError;

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-004
 * type:     QUERY
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=None | out=DesensitizedAuthStatus(accountModeNoTokenPlaintext)
 */
#[tauri::command]
pub(crate) async fn acct_status() -> Result<serde_json::Value, IpcError> {
    let mut status = gateway::auth_status();
    let authenticated = status
        .get("authenticated")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    if authenticated {
        if status
            .get("account")
            .map(serde_json::Value::is_null)
            .unwrap_or(true)
        {
            if let Some(summary) = load_summary() {
                status["account"] = serde_json::json!(summary.account);
                if let Some(expires_at) = summary.expires_at {
                    status["expiresAt"] = serde_json::json!(expires_at);
                }
            }
        }
    } else {
        // 未认证时清理陈旧摘要，避免下次登录误显示上一账号。
        let _ = summary_store().delete();
    }
    Ok(status)
}

/// 切换账号前尽力撤销旧服务端会话；只在新账号脱敏标识与既有摘要不同时触发。
async fn revoke_previous_account_if_switching(email: &str) {
    let Some(summary) = load_summary() else {
        return;
    };
    if summary.account == mask_account(email) {
        return;
    }
    revoke_server_session_best_effort().await;
    gateway::logout_session();
    let _ = summary_store().delete();
}

async fn revoke_server_session_best_effort() {
    if let Ok(base_url) = gateway::resolve_gateway_base_url() {
        if let Ok(client) =
            AuthClient::new(base_url, reqwest::Client::new(), Duration::from_secs(2))
        {
            let mut lifecycle = SessionLifecycle::new(client, TokenVault::new());
            let _ = lifecycle.logout().await;
        }
    }
}

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005, BR-ACCT-DATA-002-RB-ACCT-CLOUD-AUTH-005
 * type:     RB
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001, BR-ACCT-DATA-002
 * boundary: in=EmailAndPassword | out=AuthenticatedStatus(tokenHeldInVaultNotReturned) | delegate=gateway::login_with_credentials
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
    revoke_previous_account_if_switching(email.trim()).await;
    gateway::login_with_credentials(email.trim(), Some(&password)).await?;
    let status = gateway::auth_status();
    if status
        .get("authenticated")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        let mode = AcctMode::from_status_str(
            status
                .get("mode")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("prod"),
        );
        let account = status
            .get("account")
            .and_then(serde_json::Value::as_str)
            .map(ToString::to_string)
            .unwrap_or_else(|| mask_account(email.trim()));
        save_summary(&AccountSessionSummary::from_masked(
            &account,
            mode,
            AuthProvider::Binder,
            None,
        ));
    }
    Ok(status)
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
    gateway::logout_session();
    let _ = summary_store().delete();
    Ok(gateway::auth_status())
}

fn summary_store() -> std::sync::Arc<dyn SecretStore> {
    default_summary_store()
}

fn load_summary() -> Option<AccountSessionSummary> {
    let store = summary_store();
    let raw = store.load().ok()??;
    match serde_json::from_str::<AccountSessionSummary>(raw.as_str()) {
        Ok(summary) => Some(summary),
        Err(_) => {
            // 损坏摘要不阻断认证态；清理后下次登录重建。
            let _ = store.delete();
            None
        }
    }
}

fn save_summary(summary: &AccountSessionSummary) {
    let store = summary_store();
    if let Ok(payload) = serde_json::to_string(summary) {
        let _ = store.save(&payload);
    }
}
