//! PI-ACCT-03 · 账号命令面（PROD-AUTH-CUTOVER-01 / BR-ACCT-STATE-001 / BR-ACCT-DATA-001/002）
//!
//! 只返回脱敏登录态；SessionToken 明文不经 IPC。命令实现名采用 Tauri 标识符
//! `acct_status` / `acct_login` / `acct_logout`（前端按同名 invoke）。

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
    Ok(gateway::auth_status())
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
    gateway::login_with_credentials(email.trim(), Some(&password)).await?;
    Ok(gateway::auth_status())
}

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007, BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-007
 * type:     EFFECT
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001, BR-ACCT-DATA-001
 * boundary: in=None | out=UnauthenticatedStatus(vaultClearedNoResidue) | effect=memory | does_not=retainTokenOrAccount
 */
#[tauri::command]
pub(crate) async fn acct_logout() -> Result<serde_json::Value, IpcError> {
    gateway::logout_session();
    Ok(gateway::auth_status())
}
