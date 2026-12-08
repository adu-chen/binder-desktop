//! ACCT 会话生命周期协调器 · BR-ACCT-DATA-001 / BR-ACCT-STATE-001
//!
//! `AuthClient` 只负责 CLOUD-AUTH 的 HTTP 语义（登录/刷新/登出）；
//! `SessionLifecycle` 负责把结果写回 `TokenVault`/`SecretStore`，并执行 A3 的离线宽限：
//! - 网络/协议错误：保留本地会话（不驱逐 Keychain 令牌），由调用方决定是否重试；
//! - 服务端 401：立即清内存 + Keychain，返回 reauth 要求；
//! - 登出：先 best-effort 调服务端撤销，无论网络结果都清本地。

use std::time::Duration;

use serde_json::Value;
use zeroize::Zeroizing;

use super::model::{AccountSessionSummary, AcctMode, AuthCredentialKind, AuthProvider};
#[cfg(test)]
use super::secret_store::SecretStore;
use super::token::{SessionToken, TokenVault};

pub const DEFAULT_AUTH_TIMEOUT: Duration = Duration::from_secs(10);
pub const DEFAULT_LOGOUT_TIMEOUT: Duration = Duration::from_secs(2);

/// CLOUD-AUTH 客户端错误；不包含令牌/密码/授权码明文。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthClientError {
    ReauthRequired,
    Denied,
    Transient(String),
    Protocol(String),
    UnsupportedCredential,
}

impl AuthClientError {
    pub fn is_transient(&self) -> bool {
        matches!(self, AuthClientError::Transient(_))
    }

    pub fn to_ipc_error(&self) -> crate::ipc::IpcError {
        match self {
            AuthClientError::ReauthRequired => crate::ipc::IpcError::new(
                "ENT_NO_TOKEN",
                "登录已过期，请重新认证后重试",
                false,
                true,
            ),
            AuthClientError::Denied => {
                crate::ipc::IpcError::new("ENT_AUTH_DENIED", "认证请求被拒绝", false, false)
            }
            AuthClientError::Transient(message) => {
                crate::ipc::IpcError::new("ENT_AUTH_UNREACHABLE", message, true, false)
            }
            AuthClientError::Protocol(message) => {
                crate::ipc::IpcError::new("ENT_AUTH_BAD_RESPONSE", message, true, false)
            }
            AuthClientError::UnsupportedCredential => crate::ipc::IpcError::new(
                "ACCT_CREDENTIAL_UNSUPPORTED",
                "当前版本仅支持邮箱密码登录",
                false,
                false,
            ),
        }
    }
}

impl std::fmt::Display for AuthClientError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuthClientError::ReauthRequired => write!(f, "reauth required"),
            AuthClientError::Denied => write!(f, "auth denied"),
            AuthClientError::Transient(message) => write!(f, "auth transient: {message}"),
            AuthClientError::Protocol(message) => write!(f, "auth protocol: {message}"),
            AuthClientError::UnsupportedCredential => write!(f, "unsupported credential"),
        }
    }
}

impl std::error::Error for AuthClientError {}

/// 一次成功认证/续期的结果；token 使用 Zeroizing，Debug 脱敏。
pub struct AuthSession {
    pub token: SessionToken,
    pub expires_at: Option<i64>,
    pub user_id: Option<String>,
}

impl std::fmt::Debug for AuthSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AuthSession")
            .field("token", &"***")
            .field("expires_at", &self.expires_at)
            .field("user_id", &self.user_id)
            .finish()
    }
}

/// CLOUD-AUTH HTTP 客户端；base URL / reqwest Client / 超时可注入，便于单测。
#[derive(Clone)]
pub struct AuthClient {
    base_url: String,
    http: reqwest::Client,
    timeout: Duration,
    logout_timeout: Duration,
}

impl AuthClient {
    pub fn new(
        base_url: impl Into<String>,
        http: reqwest::Client,
        timeout: Duration,
    ) -> Result<Self, AuthClientError> {
        let base_url = base_url.into().trim().trim_end_matches('/').to_string();
        if base_url.is_empty() {
            return Err(AuthClientError::Protocol("认证 base URL 为空".into()));
        }
        if !(base_url.starts_with("https://") || base_url.starts_with("http://")) {
            return Err(AuthClientError::Protocol(
                "认证 base URL 必须是 http(s)".into(),
            ));
        }
        Ok(Self {
            base_url,
            http,
            timeout,
            logout_timeout: DEFAULT_LOGOUT_TIMEOUT.min(timeout),
        })
    }

    pub fn with_default_client(base_url: impl Into<String>) -> Result<Self, AuthClientError> {
        Self::new(base_url, reqwest::Client::new(), DEFAULT_AUTH_TIMEOUT)
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub async fn login(
        &self,
        credential: AuthCredentialKind,
    ) -> Result<AuthSession, AuthClientError> {
        let body = match credential {
            AuthCredentialKind::EmailPassword { email, password } => {
                let password = Zeroizing::new(password);
                serde_json::json!({ "email": email, "password": password.as_str() })
            }
            AuthCredentialKind::OAuthCallback { .. } => {
                return Err(AuthClientError::UnsupportedCredential);
            }
        };
        let response = self
            .post("/auth/login", None, Some(body), self.timeout)
            .await?;
        let status = response.status();
        if matches!(status.as_u16(), 401 | 403) {
            return Err(AuthClientError::Denied);
        }
        if !status.is_success() {
            return Err(AuthClientError::Transient(format!(
                "登录请求返回 HTTP {}",
                status.as_u16()
            )));
        }
        parse_session_response(response).await
    }

    pub async fn refresh(&self, token: &str) -> Result<AuthSession, AuthClientError> {
        let response = self
            .post("/auth/refresh", Some(token), None, self.timeout)
            .await?;
        let status = response.status();
        if matches!(status.as_u16(), 401 | 403) {
            return Err(AuthClientError::ReauthRequired);
        }
        if !status.is_success() {
            return Err(AuthClientError::Transient(format!(
                "续期请求返回 HTTP {}",
                status.as_u16()
            )));
        }
        parse_session_response(response).await
    }

    pub async fn logout(&self, token: &str) -> Result<(), AuthClientError> {
        let response = self
            .post("/auth/logout", Some(token), None, self.logout_timeout)
            .await?;
        let status = response.status();
        // 401/403 说明会话已经失效，撤销目标已达成；2xx 为正常撤销。
        if status.is_success() || matches!(status.as_u16(), 401 | 403) {
            return Ok(());
        }
        Err(AuthClientError::Transient(format!(
            "登出请求返回 HTTP {}",
            status.as_u16()
        )))
    }

    async fn post(
        &self,
        path: &str,
        bearer: Option<&str>,
        body: Option<Value>,
        timeout: Duration,
    ) -> Result<reqwest::Response, AuthClientError> {
        let url = format!("{}{}", self.base_url, path);
        let mut request = self.http.post(url).timeout(timeout);
        if let Some(token) = bearer {
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        request
            .send()
            .await
            .map_err(|error| AuthClientError::Transient(format!("认证通道不可达：{error}")))
    }
}

async fn parse_session_response(
    response: reqwest::Response,
) -> Result<AuthSession, AuthClientError> {
    let body: Value = response
        .json()
        .await
        .map_err(|_| AuthClientError::Protocol("认证响应无法解析".into()))?;
    let token = body
        .get("token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .ok_or_else(|| AuthClientError::Protocol("认证响应缺少有效令牌".into()))?;
    let expires_at = body
        .get("expiresAt")
        .and_then(Value::as_i64)
        .map(normalize_expiry);
    let user_id = body
        .get("userId")
        .and_then(Value::as_str)
        .map(ToString::to_string);
    Ok(AuthSession {
        token: SessionToken::new(token.to_string()),
        expires_at,
        user_id,
    })
}

/// dev-gateway 返回 epoch ms；兼容未来返回 Unix 秒的网关。
fn normalize_expiry(raw: i64) -> i64 {
    if raw > 10_000_000_000 {
        raw / 1000
    } else {
        raw
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RefreshOutcome {
    NoSession,
    NotNeeded,
    Refreshed { expires_at: Option<i64> },
    ReauthRequired,
    OfflineRetained,
    DeferredRetained,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LogoutOutcome {
    pub remote_revoked: bool,
    pub local_cleared: bool,
}

/// 把 AuthClient 的结果写回 TokenVault/SecretStore 的协调器。
pub struct SessionLifecycle {
    client: AuthClient,
    vault: TokenVault,
}

impl SessionLifecycle {
    pub fn new(client: AuthClient, vault: TokenVault) -> Self {
        Self { client, vault }
    }

    pub fn client(&self) -> &AuthClient {
        &self.client
    }

    pub fn vault(&self) -> &TokenVault {
        &self.vault
    }

    pub fn vault_mut(&mut self) -> &mut TokenVault {
        &mut self.vault
    }

    pub async fn login(
        &mut self,
        credential: AuthCredentialKind,
    ) -> Result<AccountSessionSummary, AuthClientError> {
        let summary = match &credential {
            AuthCredentialKind::EmailPassword { email, .. } => AccountSessionSummary::from_email(
                email,
                AcctMode::from_status_str(if cfg!(debug_assertions) {
                    "dev"
                } else {
                    "prod"
                }),
                AuthProvider::Binder,
                None,
            ),
            AuthCredentialKind::OAuthCallback { provider, .. } => {
                AccountSessionSummary::from_masked(
                    "已登录账号",
                    AcctMode::from_status_str(if cfg!(debug_assertions) {
                        "dev"
                    } else {
                        "prod"
                    }),
                    provider.clone(),
                    None,
                )
            }
        };
        let session = self.client.login(credential).await?;
        let expiry = session.expires_at;
        self.vault.store_with_expiry(session.token, expiry);
        Ok(AccountSessionSummary {
            expires_at: expiry,
            ..summary
        })
    }

    /// 临近过期才刷新；网络/协议失败保留本地会话，服务端 401 清态。
    pub async fn refresh_if_needed(&mut self, leeway_secs: i64) -> RefreshOutcome {
        let token = match self.vault.peek() {
            Some(token) => Zeroizing::new(token.expose().to_string()),
            None => return RefreshOutcome::NoSession,
        };
        if !self.vault.is_expiring_soon(leeway_secs) {
            return RefreshOutcome::NotNeeded;
        }
        match self.client.refresh(token.as_str()).await {
            Ok(session) => {
                let expires_at = session.expires_at;
                self.vault.store_with_expiry(session.token, expires_at);
                RefreshOutcome::Refreshed { expires_at }
            }
            Err(AuthClientError::ReauthRequired) | Err(AuthClientError::Denied) => {
                self.vault.clear();
                RefreshOutcome::ReauthRequired
            }
            Err(AuthClientError::Transient(_)) => RefreshOutcome::OfflineRetained,
            Err(AuthClientError::Protocol(_)) | Err(AuthClientError::UnsupportedCredential) => {
                RefreshOutcome::DeferredRetained
            }
        }
    }

    /// 先尽力撤销服务端会话；网络失败也必须清本地。
    pub async fn logout(&mut self) -> LogoutOutcome {
        let token = self
            .vault
            .peek()
            .map(|token| Zeroizing::new(token.expose().to_string()));
        let remote_revoked = match token {
            Some(token) => self.client.logout(token.as_str()).await.is_ok(),
            None => false,
        };
        self.vault.clear();
        LogoutOutcome {
            remote_revoked,
            local_cleared: true,
        }
    }
}

/// 构造与默认 TokenVault 共享同一 SecretStore 的测试辅助（仅测试/显式内存）。
#[cfg(test)]
pub fn memory_lifecycle(
    base_url: &str,
    store: std::sync::Arc<dyn SecretStore>,
) -> SessionLifecycle {
    let client = AuthClient::new(
        base_url,
        reqwest::Client::builder().no_proxy().build().unwrap(),
        Duration::from_secs(2),
    )
    .unwrap();
    SessionLifecycle::new(client, TokenVault::with_store(store))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acct::secret_store::MemorySecretStore;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::thread;

    fn now() -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64
    }

    fn vault_with_token(
        token: &str,
        expires_at: Option<i64>,
    ) -> (TokenVault, Arc<MemorySecretStore>) {
        let store = Arc::new(MemorySecretStore::new());
        let mut vault = TokenVault::with_store(store.clone());
        vault.store_with_expiry(SessionToken::new(token), expires_at);
        (vault, store)
    }

    struct TestServer {
        base_url: String,
        request: Arc<Mutex<String>>,
        handle: thread::JoinHandle<()>,
    }

    impl TestServer {
        fn spawn(response: &'static str) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let request = Arc::new(Mutex::new(String::new()));
            let captured = request.clone();
            let handle = thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut buffer = [0_u8; 4096];
                let read = stream.read(&mut buffer).unwrap_or(0);
                *captured.lock().unwrap() = String::from_utf8_lossy(&buffer[..read]).to_string();
                stream.write_all(response.as_bytes()).unwrap();
            });
            Self {
                base_url: format!("http://{addr}"),
                request,
                handle,
            }
        }

        fn join(self) -> String {
            self.handle.join().unwrap();
            self.request.lock().unwrap().clone()
        }
    }

    fn ok_refresh_response(token: &str) -> &'static str {
        // 测试只需固定响应；用泄漏字符串换取简化生命周期。
        let body = format!(
            r#"{{"token":"{token}","expiresAt":{}}}"#,
            (now() + 3600) * 1000
        );
        Box::leak(
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}"
            )
            .into_boxed_str(),
        )
    }

    fn unauthorized_response() -> &'static str {
        "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"error\":\"unauthorized\",\"reauth_required\":true}"
    }

    #[test]
    fn refresh_rotates_and_persists() {
        let server = TestServer::spawn(ok_refresh_response("fresh-token"));
        let (_vault, store) = vault_with_token("old-token", Some(now() + 10));
        let mut lifecycle = memory_lifecycle(&server.base_url, store.clone());
        lifecycle
            .vault_mut()
            .store_with_expiry(SessionToken::new("old-token"), Some(now() + 10));
        let outcome = tauri::async_runtime::block_on(lifecycle.refresh_if_needed(300));
        assert!(matches!(outcome, RefreshOutcome::Refreshed { .. }));
        assert_eq!(lifecycle.vault().peek().unwrap().expose(), "fresh-token");
        let persisted = store.load().unwrap().expect("persisted");
        assert!(persisted.contains("fresh-token"));
        let request = server.join();
        assert!(request.contains("POST /auth/refresh"));
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer old-token"));
    }

    #[test]
    fn refresh_401_clears_memory_and_store() {
        let server = TestServer::spawn(unauthorized_response());
        let (_vault, store) = vault_with_token("expired", Some(now() + 10));
        let mut lifecycle = memory_lifecycle(&server.base_url, store.clone());
        lifecycle
            .vault_mut()
            .store_with_expiry(SessionToken::new("expired"), Some(now() + 10));
        assert_eq!(
            tauri::async_runtime::block_on(lifecycle.refresh_if_needed(300)),
            RefreshOutcome::ReauthRequired
        );
        assert!(!lifecycle.vault().is_held());
        assert!(store.load().unwrap().is_none());
        server.join();
    }

    #[test]
    fn refresh_network_failure_retains_session() {
        let store = Arc::new(MemorySecretStore::new());
        let mut life = memory_lifecycle("http://127.0.0.1:1", store.clone());
        life.vault_mut()
            .store_with_expiry(SessionToken::new("offline-token"), Some(now() + 10));
        assert_eq!(
            tauri::async_runtime::block_on(life.refresh_if_needed(300)),
            RefreshOutcome::OfflineRetained
        );
        assert_eq!(life.vault().peek().unwrap().expose(), "offline-token");
        assert!(store.load().unwrap().is_some());
    }

    #[test]
    fn logout_sends_bearer_and_clears_local() {
        let server = TestServer::spawn("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
        let (_vault, store) = vault_with_token("logout-token", Some(now() + 3600));
        let mut life = memory_lifecycle(&server.base_url, store.clone());
        life.vault_mut()
            .store_with_expiry(SessionToken::new("logout-token"), Some(now() + 3600));
        let outcome = tauri::async_runtime::block_on(life.logout());
        assert!(outcome.remote_revoked);
        assert!(outcome.local_cleared);
        assert!(!life.vault().is_held());
        assert!(store.load().unwrap().is_none());
        let request = server.join();
        assert!(request.contains("POST /auth/logout"));
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer logout-token"));
    }

    #[test]
    fn logout_offline_still_clears_local() {
        let store = Arc::new(MemorySecretStore::new());
        let mut life = memory_lifecycle("http://127.0.0.1:1", store.clone());
        life.vault_mut()
            .store_with_expiry(SessionToken::new("offline-token"), Some(now() + 3600));
        let outcome = tauri::async_runtime::block_on(life.logout());
        assert!(!outcome.remote_revoked);
        assert!(outcome.local_cleared);
        assert!(!life.vault().is_held());
        assert!(store.load().unwrap().is_none());
    }

    #[test]
    fn oauth_placeholder_is_unsupported_without_network() {
        let client = AuthClient::new(
            "http://127.0.0.1:1",
            reqwest::Client::builder().no_proxy().build().unwrap(),
            Duration::from_millis(50),
        )
        .unwrap();
        let error =
            tauri::async_runtime::block_on(client.login(AuthCredentialKind::OAuthCallback {
                provider: AuthProvider::Google,
                code: "code".into(),
                state: None,
            }))
            .unwrap_err();
        assert_eq!(error, AuthClientError::UnsupportedCredential);
    }
}
