//! ACCT 进程级认证服务与 ENT 消费端口 · BR-ACCT-STATE-001 / BR-ACCT-DATA-001/002
//!
//! `AuthService` 是 ACCT 会话/令牌的唯一真值；`SessionPort` 是 ENT Wave 2B 的消费契约。
//! 依赖方向固定为 `crate::acct ← ENT ← AG`：本文件不引用 ENT。
//!
//! 主动临期刷新：`ensure_session_token` 在令牌距 `expires_at` 不足 300s 时，通过
//! `SessionLifecycle` 调用 `/auth/refresh` 轮转；网络/协议瞬时失败按 A3 保留旧令牌，
//! 服务端 401 立即清内存 + Keychain 并返回 `ENT_NO_TOKEN` + `reauth_required: true`。

use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use serde_json::json;

use crate::acct::endpoint;
use crate::acct::lifecycle::{AuthClient, SessionLifecycle, DEFAULT_AUTH_TIMEOUT};
use crate::acct::model::{
    mask_account, AccountSessionSummary, AcctMode, AuthCredentialKind, AuthProvider,
};
use crate::acct::secret_store::{default_summary_store, default_token_store, SecretStore};
use crate::acct::session::apply as apply_session_event;
use crate::acct::token::{SessionToken, TokenVault};
use crate::ipc::IpcError;
use crate::session::{SessionEvent, SessionState};

/// 主动刷新提前量（秒）；与后端过期时间（Unix 秒）比较。
pub(crate) const REFRESH_LEEWAY_SECS: i64 = 300;

struct AuthState {
    vault: TokenVault,
    account: Option<String>,
    session_state: SessionState,
}

/// 进程级认证服务；状态由 `std::sync::Mutex` 保护，刷新由 tokio 单飞 gate 串行化。
pub struct AuthService {
    state: Mutex<AuthState>,
    store: Arc<dyn SecretStore>,
    summary_store: Arc<dyn SecretStore>,
    refresh_gate: tokio::sync::Mutex<()>,
}

impl AuthService {
    fn from_store(store: Arc<dyn SecretStore>, summary_store: Arc<dyn SecretStore>) -> Self {
        let mut vault = TokenVault::with_store(store.clone());
        let _ = vault.restore_from_store();
        let authenticated = vault.is_held();
        let account = if authenticated {
            load_summary_from(&summary_store).map(|summary| summary.account)
        } else {
            None
        };
        Self {
            state: Mutex::new(AuthState {
                vault,
                account,
                session_state: if authenticated {
                    SessionState::Authenticated
                } else {
                    SessionState::Unauthenticated
                },
            }),
            store,
            summary_store,
            refresh_gate: tokio::sync::Mutex::new(()),
        }
    }

    pub(crate) fn new() -> Self {
        Self::from_store(default_token_store(), default_summary_store())
    }

    #[cfg(test)]
    pub(crate) fn with_store(store: Arc<dyn SecretStore>) -> Self {
        Self::from_store(store, default_summary_store())
    }

    fn lock_state(&self) -> MutexGuard<'_, AuthState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn auth_status(&self) -> serde_json::Value {
        let state = self.lock_state();
        json!({
            "authenticated": state.vault.is_held(),
            "account": state.account.clone(),
            "mode": if endpoint::dev_auth_enabled() { "dev" } else { "prod" },
            "expiresAt": state.vault.expires_at(),
        })
    }

    pub(crate) fn token_required_error(&self) -> IpcError {
        IpcError::new(
            "ENT_NO_TOKEN",
            "未登录或会话已过期，请先登录后重试",
            false,
            true,
        )
    }

    pub(crate) async fn ensure_session_token(&self) -> Result<String, IpcError> {
        let snapshot = {
            let state = self.lock_state();
            state.vault.peek().map(|token| {
                (
                    token.expose().to_string(),
                    state.vault.is_expiring_soon(REFRESH_LEEWAY_SECS),
                )
            })
        };
        let Some((mut token, mut expiring)) = snapshot else {
            return self.ensure_dev_or_required().await;
        };
        if !expiring {
            return Ok(token);
        }

        // 单飞：并发 ensure 只允许一个 refresh；后到者在 gate 后重新检查。
        let _gate = self.refresh_gate.lock().await;
        let refreshed = {
            let state = self.lock_state();
            match state.vault.peek() {
                Some(current) => Some((
                    current.expose().to_string(),
                    state.vault.expires_at(),
                    state.vault.is_expiring_soon(REFRESH_LEEWAY_SECS),
                )),
                None => None,
            }
        };
        let Some((current_token, current_expiry, still_expiring)) = refreshed else {
            return self.ensure_dev_or_required().await;
        };
        token = current_token;
        expiring = still_expiring;
        if !expiring {
            return Ok(token);
        }

        let base_url = endpoint::resolve_gateway_base_url()?;
        let http = build_auth_http_client(&base_url)?;
        let client = AuthClient::new(base_url, http, DEFAULT_AUTH_TIMEOUT)
            .map_err(|error| error.to_ipc_error())?;

        // SessionLifecycle 使用共享 SecretStore 的临时 Vault 执行刷新；成功后回写单真值。
        let mut temp = TokenVault::with_store(self.store.clone());
        temp.store_with_expiry(SessionToken::new(token.clone()), current_expiry);
        let mut lifecycle = SessionLifecycle::new(client, temp);
        match lifecycle.refresh_if_needed(REFRESH_LEEWAY_SECS).await {
            crate::acct::lifecycle::RefreshOutcome::Refreshed { expires_at } => {
                let new_token = match lifecycle.vault().peek() {
                    Some(token) => token.expose().to_string(),
                    None => return Err(self.token_required_error()),
                };
                let current = {
                    let mut state = self.lock_state();
                    let current = state.vault.peek().map(|token| token.expose().to_string());
                    if current.as_deref() == Some(token.as_str()) {
                        state
                            .vault
                            .store_with_expiry(SessionToken::new(new_token.clone()), expires_at);
                        state.session_state = transition_or(
                            state.session_state,
                            SessionEvent::Login,
                            SessionState::Authenticated,
                        );
                    }
                    current
                };
                if current.as_deref() == Some(token.as_str()) {
                    Ok(new_token)
                } else {
                    current.ok_or_else(|| self.token_required_error())
                }
            }
            crate::acct::lifecycle::RefreshOutcome::ReauthRequired => {
                let current = {
                    let mut state = self.lock_state();
                    let current = state.vault.peek().map(|token| token.expose().to_string());
                    if current.as_deref() == Some(token.as_str()) {
                        state.vault.clear();
                        state.account = None;
                        state.session_state = transition_or(
                            state.session_state,
                            SessionEvent::SessionExpire,
                            SessionState::Unauthenticated,
                        );
                    }
                    current
                };
                if current.as_deref() == Some(token.as_str()) {
                    clear_summary_from(&self.summary_store);
                    Err(self.token_required_error())
                } else {
                    match current {
                        Some(token) => Ok(token),
                        None => Err(self.token_required_error()),
                    }
                }
            }
            // A3：网络/协议瞬时失败保留本地旧令牌，不驱逐 Keychain。
            crate::acct::lifecycle::RefreshOutcome::OfflineRetained
            | crate::acct::lifecycle::RefreshOutcome::DeferredRetained
            | crate::acct::lifecycle::RefreshOutcome::NotNeeded => Ok(token),
            crate::acct::lifecycle::RefreshOutcome::NoSession => {
                // 释放单飞 gate 后再走 dev 登录，避免 login 重入同一 gate。
                drop(_gate);
                self.ensure_dev_or_required().await
            }
        }
    }

    async fn ensure_dev_or_required(&self) -> Result<String, IpcError> {
        if endpoint::dev_auth_enabled() {
            self.login_with_credentials("dev@binder.local", None).await
        } else {
            self.clear_session_token();
            Err(self.token_required_error())
        }
    }

    pub(crate) async fn login_with_credentials(
        &self,
        email: &str,
        password: Option<&str>,
    ) -> Result<String, IpcError> {
        let email = email.trim();
        if email.is_empty() {
            return Err(IpcError::new(
                "ACCT_CREDENTIALS_REQUIRED",
                "邮箱不能为空",
                false,
                false,
            ));
        }
        let _gate = self.refresh_gate.lock().await;
        let base_url = endpoint::resolve_gateway_base_url()?;
        let http = build_auth_http_client(&base_url)?;
        let client = AuthClient::new(base_url, http, DEFAULT_AUTH_TIMEOUT)
            .map_err(|error| error.to_ipc_error())?;
        let credential = AuthCredentialKind::EmailPassword {
            email: email.to_string(),
            password: password.unwrap_or_default().to_string(),
        };
        let session = client
            .login(credential)
            .await
            .map_err(|error| error.to_ipc_error())?;
        let token = session.token.expose().to_string();
        let expires_at = session.expires_at;
        let mode = AcctMode::from_status_str(if endpoint::dev_auth_enabled() {
            "dev"
        } else {
            "prod"
        });
        let account = mask_account(email);
        let summary =
            AccountSessionSummary::from_masked(&account, mode, AuthProvider::Binder, expires_at);
        {
            let mut state = self.lock_state();
            state.vault.store_with_expiry(session.token, expires_at);
            state.account = Some(account);
            state.session_state = transition_or(
                state.session_state,
                SessionEvent::Login,
                SessionState::Authenticated,
            );
        }
        save_summary_to(&self.summary_store, &summary);
        Ok(token)
    }

    pub(crate) fn clear_session_token(&self) {
        {
            let mut state = self.lock_state();
            state.vault.clear();
            state.account = None;
            state.session_state = transition_or(
                state.session_state,
                SessionEvent::SessionExpire,
                SessionState::Unauthenticated,
            );
        }
        clear_summary_from(&self.summary_store);
    }

    pub(crate) fn logout_session(&self) {
        {
            let mut state = self.lock_state();
            state.vault.clear();
            state.account = None;
            state.session_state = transition_or(
                state.session_state,
                SessionEvent::Logout,
                SessionState::Unauthenticated,
            );
        }
        clear_summary_from(&self.summary_store);
    }

    #[cfg(test)]
    #[allow(dead_code)] // ENT Wave 2B 测试注入入口。
    pub(crate) fn hold_token_for_test(&self, raw: &str) {
        let mut state = self.lock_state();
        state.vault.store(SessionToken::new(raw));
        state.session_state = SessionState::Authenticated;
    }
}

pub(crate) fn build_auth_http_client(base_url: &str) -> Result<reqwest::Client, IpcError> {
    let mut builder = reqwest::Client::builder();
    if !endpoint::shared_session_cache_enabled() || is_loopback_base_url(base_url) {
        // scoped test gateway 或本机 loopback 网关直连，禁用系统代理避免被本机代理拦截返回 502。
        builder = builder.no_proxy();
    }
    builder.build().map_err(|_| {
        IpcError::new(
            "ENT_AUTH_UNREACHABLE",
            "认证通道初始化失败",
            true,
            false,
        )
    })
}

fn is_loopback_base_url(base_url: &str) -> bool {
    let host_port = base_url
        .trim()
        .strip_prefix("http://")
        .or_else(|| base_url.trim().strip_prefix("https://"))
        .unwrap_or("")
        .split('/')
        .next()
        .unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port
            .strip_prefix('[')
            .and_then(|rest| rest.split(']').next())
            .unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1" || host == "::1"
}

fn transition_or(
    current: SessionState,
    event: SessionEvent,
    fallback: SessionState,
) -> SessionState {
    apply_session_event(current, event).unwrap_or(fallback)
}

fn load_summary_from(store: &Arc<dyn SecretStore>) -> Option<AccountSessionSummary> {
    let raw = store.load().ok()??;
    match serde_json::from_str::<AccountSessionSummary>(raw.as_str()) {
        Ok(summary) => Some(summary),
        Err(_) => {
            let _ = store.delete();
            None
        }
    }
}

fn save_summary_to(store: &Arc<dyn SecretStore>, summary: &AccountSessionSummary) {
    if let Ok(payload) = serde_json::to_string(summary) {
        let _ = store.save(&payload);
    }
}

fn clear_summary_from(store: &Arc<dyn SecretStore>) {
    let _ = store.delete();
}

/// 进程级单真值。
static AUTH_SERVICE: OnceLock<AuthService> = OnceLock::new();

/// 面向 ENT Wave 2B 的会话端口；实现体为进程级 `AuthService`。
#[allow(async_fn_in_trait, dead_code)] // ENT Wave 2B 接入前保留公开契约。
pub trait SessionPort {
    fn auth_status(&self) -> serde_json::Value;
    async fn ensure_session_token(&self) -> Result<String, IpcError>;
    async fn login_with_credentials(
        &self,
        email: &str,
        password: Option<&str>,
    ) -> Result<String, IpcError>;
    fn clear_session_token(&self);
    fn logout_session(&self);
    fn token_required_error(&self) -> IpcError;
}

impl SessionPort for AuthService {
    fn auth_status(&self) -> serde_json::Value {
        AuthService::auth_status(self)
    }

    async fn ensure_session_token(&self) -> Result<String, IpcError> {
        AuthService::ensure_session_token(self).await
    }

    async fn login_with_credentials(
        &self,
        email: &str,
        password: Option<&str>,
    ) -> Result<String, IpcError> {
        AuthService::login_with_credentials(self, email, password).await
    }

    fn clear_session_token(&self) {
        AuthService::clear_session_token(self);
    }

    fn logout_session(&self) {
        AuthService::logout_session(self);
    }

    fn token_required_error(&self) -> IpcError {
        AuthService::token_required_error(self)
    }
}

pub(crate) fn service() -> &'static AuthService {
    AUTH_SERVICE.get_or_init(AuthService::new)
}

pub(crate) fn auth_status() -> serde_json::Value {
    service().auth_status()
}

#[allow(dead_code)] // ENT Wave 2B 将直接消费。
pub(crate) async fn ensure_session_token() -> Result<String, IpcError> {
    service().ensure_session_token().await
}

pub(crate) async fn login_with_credentials(
    email: &str,
    password: Option<&str>,
) -> Result<String, IpcError> {
    service().login_with_credentials(email, password).await
}

pub(crate) fn clear_session_token() {
    service().clear_session_token();
}

pub(crate) fn logout_session() {
    service().logout_session();
}

#[allow(dead_code)] // ENT Wave 2B 将直接消费。
pub(crate) fn token_required_error() -> IpcError {
    service().token_required_error()
}

#[cfg(test)]
#[allow(dead_code)] // ENT Wave 2B 测试注入入口。
pub(crate) fn hold_token_for_test(raw: &str) {
    service().hold_token_for_test(raw);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acct::lifecycle::AuthClientError;
    use crate::acct::secret_store::MemorySecretStore;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    fn now() -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64
    }

    fn service_with_token(
        token: &str,
        expires_at: Option<i64>,
    ) -> (AuthService, Arc<MemorySecretStore>) {
        let store = Arc::new(MemorySecretStore::new());
        let service = AuthService::with_store(store.clone());
        {
            let mut state = service.lock_state();
            state
                .vault
                .store_with_expiry(SessionToken::new(token), expires_at);
            state.session_state = SessionState::Authenticated;
        }
        (service, store)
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
                // HTTP header 与 JSON body 可能分包到达；循环读到 header 结束且
                // Content-Length 声明的完整 body 收齐后再响应，避免偶发漏读。
                let mut request_bytes = Vec::new();
                let mut header_end = None;
                let mut content_length = 0_usize;
                let mut chunk = [0_u8; 4096];
                loop {
                    let read = match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(read) => read,
                    };
                    request_bytes.extend_from_slice(&chunk[..read]);
                    if header_end.is_none() {
                        if let Some(position) = request_bytes
                            .windows(4)
                            .position(|window| window == b"\r\n\r\n")
                        {
                            let end = position + 4;
                            header_end = Some(end);
                            let headers = String::from_utf8_lossy(&request_bytes[..position]);
                            for line in headers.lines() {
                                if let Some((name, value)) = line.split_once(':') {
                                    if name.eq_ignore_ascii_case("content-length") {
                                        content_length = value.trim().parse().unwrap_or(0);
                                    }
                                }
                            }
                        }
                    }
                    if let Some(end) = header_end {
                        if request_bytes.len() >= end.saturating_add(content_length) {
                            break;
                        }
                    }
                }
                *captured.lock().unwrap() = String::from_utf8_lossy(&request_bytes).to_string();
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

    fn response_with_body(status: &str, body: &str) -> &'static str {
        Box::leak(
            format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}"
            )
            .into_boxed_str(),
        )
    }

    fn refresh_response(token: &str) -> &'static str {
        response_with_body(
            "200 OK",
            &format!(
                r#"{{"token":"{token}","expiresAt":{}}}"#,
                (now() + 3600) * 1000
            ),
        )
    }

    #[test]
    fn ensure_session_token_refreshes_near_expiry_and_persists() {
        let server = TestServer::spawn(refresh_response("fresh-token"));
        let (service, store) = service_with_token("old-token", Some(now() + 10));
        let result = tauri::async_runtime::block_on(endpoint::with_test_gateway(
            server.base_url.clone(),
            async { service.ensure_session_token().await },
        ));
        assert_eq!(result.unwrap(), "fresh-token");
        let state = service.lock_state();
        assert_eq!(state.vault.peek().unwrap().expose(), "fresh-token");
        assert!(state.vault.expires_at().is_some());
        drop(state);
        assert!(store
            .load()
            .unwrap()
            .expect("persisted")
            .contains("fresh-token"));
        let request = server.join();
        assert!(request.contains("POST /auth/refresh"));
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer old-token"));
    }

    #[test]
    fn refresh_401_clears_and_requires_reauth() {
        let server = TestServer::spawn(response_with_body(
            "401 Unauthorized",
            r#"{"error":"unauthorized","reauth_required":true}"#,
        ));
        let (service, store) = service_with_token("expired-token", Some(now() + 10));
        let error = tauri::async_runtime::block_on(endpoint::with_test_gateway(
            server.base_url.clone(),
            async { service.ensure_session_token().await },
        ))
        .unwrap_err();
        assert_eq!(error.code, "ENT_NO_TOKEN");
        assert!(error.reauth_required);
        let state = service.lock_state();
        assert!(!state.vault.is_held());
        assert!(state.account.is_none(), "401 必须清账号投影");
        drop(state);
        assert!(store.load().unwrap().is_none());
        server.join();
    }

    #[test]
    fn refresh_network_failure_retains_local_token() {
        let (service, store) = service_with_token("offline-token", Some(now() + 10));
        let token = tauri::async_runtime::block_on(endpoint::with_test_gateway(
            "http://127.0.0.1:1".to_string(),
            async { service.ensure_session_token().await },
        ))
        .unwrap();
        assert_eq!(token, "offline-token");
        assert!(service.lock_state().vault.is_held());
        assert!(store.load().unwrap().is_some());
    }

    #[test]
    fn dev_without_token_still_logs_in_dev_user() {
        let server = TestServer::spawn(response_with_body(
            "200 OK",
            &format!(
                r#"{{"token":"dev-token","expiresAt":{}}}"#,
                (now() + 3600) * 1000
            ),
        ));
        let store = Arc::new(MemorySecretStore::new());
        let service = AuthService::with_store(store.clone());
        let token = tauri::async_runtime::block_on(endpoint::with_test_gateway(
            server.base_url.clone(),
            async { service.ensure_session_token().await },
        ))
        .unwrap();
        assert_eq!(token, "dev-token");
        let status = service.auth_status();
        assert_eq!(status["authenticated"], true);
        assert_eq!(status["account"], "d***@binder.local");
        assert!(store.load().unwrap().is_some());
        let request = server.join();
        assert!(request.contains("POST /auth/login"));
        assert!(request.contains("dev@binder.local"));
    }

    #[test]
    fn login_parses_expiry_and_updates_single_truth() {
        let server = TestServer::spawn(response_with_body(
            "200 OK",
            &format!(
                r#"{{"token":"login-token","expiresAt":{}}}"#,
                (now() + 3600) * 1000
            ),
        ));
        let store = Arc::new(MemorySecretStore::new());
        let service = AuthService::with_store(store.clone());
        let token = tauri::async_runtime::block_on(endpoint::with_test_gateway(
            server.base_url.clone(),
            async {
                service
                    .login_with_credentials("alice@example.com", Some("pw"))
                    .await
            },
        ))
        .unwrap();
        assert_eq!(token, "login-token");
        let status = service.auth_status();
        assert_eq!(status["authenticated"], true);
        assert_eq!(status["account"], "a***@example.com");
        assert!(status["expiresAt"].as_i64().unwrap() > now());
        assert!(store.load().unwrap().is_some());
        server.join();
    }

    #[test]
    fn logout_clears_memory_and_store_without_residue() {
        let (service, store) = service_with_token("logout-token", Some(now() + 3600));
        service.logout_session();
        let status = service.auth_status();
        assert_eq!(status["authenticated"], false);
        assert!(status["account"].is_null());
        assert!(!service.lock_state().vault.is_held());
        assert!(store.load().unwrap().is_none());
    }

    #[test]
    fn token_required_error_is_reauth_shaped() {
        let (service, _store) = service_with_token("x", None);
        let error = service.token_required_error();
        assert_eq!(error.code, "ENT_NO_TOKEN");
        assert!(error.reauth_required);
        assert!(!error.retriable);
    }

    #[test]
    fn auth_client_error_maps_to_unified_ipc_shape() {
        let error = AuthClientError::ReauthRequired.to_ipc_error();
        assert_eq!(error.code, "ENT_NO_TOKEN");
        assert!(error.reauth_required);
        let transient = AuthClientError::Transient("offline".into()).to_ipc_error();
        assert!(transient.retriable);
        assert!(!transient.reauth_required);
    }
}
