//! PI-ACCT-02 · 会话令牌安全持有 · CLOUD-AUTH / BR-ACCT-DATA-001 / X-FORBID-001
//!
//! 承接 A-ACCT-M-T-01：SessionToken 经**系统级安全存储**持有（macOS 优先 Keychain）——不明文落盘（配置/
//! workspace.db/缓存）、不写日志/错误上报、不经 IPC 以外通道暴露；续期按云契约，**续期失败转未认证并清除
//! 旧令牌**；登出/过期后**本地无令牌残留**。令牌与 provider 密钥严格区分：前者可持有，后者受 X-FORBID-001
//! 客户端**永不持有**（本模块无任何 provider 密钥类型/API）。
//!
//! 存储后端由 `SecretStore` 注入：生产 macOS 使用 Keychain，单元测试/显式 memory 模式使用内存实现，
//! 结构上不直接触 db/fs/log。

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

use super::secret_store::{
    default_token_store, SecretStore, SecretStoreError, SecretStoreErrorKind,
};

/// 会话令牌（newtype，与 provider 密钥类型层面严格区分；本模块不存在 provider 密钥类型）。
pub struct SessionToken(Zeroizing<String>);

impl SessionToken {
    pub fn new(raw: impl Into<String>) -> Self {
        SessionToken(Zeroizing::new(raw.into()))
    }
    /// 仅供经 IPC 提交服务端裁决使用（不回显、不落日志）。
    pub fn expose(&self) -> &str {
        self.0.as_str()
    }
}

impl PartialEq for SessionToken {
    fn eq(&self, other: &Self) -> bool {
        self.expose() == other.expose()
    }
}

impl Eq for SessionToken {}

// 不回显明文：Debug 脱敏（不写日志/错误上报泄漏令牌）。
impl std::fmt::Debug for SessionToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "SessionToken(***)")
    }
}

/// 安全存储持有：内存缓存 + 可注入 SecretStore（Keychain/内存）。
pub struct TokenVault {
    store: Arc<dyn SecretStore>,
    held: Option<SessionToken>,
    expires_at: Option<i64>,
    last_store_error: Option<SecretStoreError>,
}

impl std::fmt::Debug for TokenVault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TokenVault")
            .field("held", &self.held.is_some())
            .field("expires_at", &self.expires_at)
            .field("has_store_error", &self.last_store_error.is_some())
            .finish()
    }
}

impl Default for TokenVault {
    fn default() -> Self {
        Self::new()
    }
}

impl TokenVault {
    /// 生产默认入口：macOS 从 Keychain 恢复；测试/显式 memory 使用内存存储。
    pub fn new() -> Self {
        let mut vault = Self::with_store(default_token_store());
        let _ = vault.restore_from_store();
        vault
    }

    /// 注入存储后端；不自动 load，便于调用方控制恢复时机。
    pub fn with_store(store: Arc<dyn SecretStore>) -> Self {
        Self {
            store,
            held: None,
            expires_at: None,
            last_store_error: None,
        }
    }

    pub fn is_held(&self) -> bool {
        self.held.is_some()
    }

    /// 只读窥视（供 ACCT 内部取凭据上送服务端；不复制明文到 IPC/日志）。
    pub fn peek(&self) -> Option<&SessionToken> {
        self.held.as_ref()
    }

    pub fn expires_at(&self) -> Option<i64> {
        self.expires_at
    }

    /// 是否在 `leeway_secs` 秒内到期；无过期时间时返回 false。
    pub fn is_expiring_soon(&self, leeway_secs: i64) -> bool {
        let Some(expires_at) = self.expires_at else {
            return false;
        };
        expires_at <= now_unix().saturating_add(leeway_secs.max(0))
    }

    pub fn last_store_error(&self) -> Option<&SecretStoreError> {
        self.last_store_error.as_ref()
    }

    /// 启动恢复：损坏条目安全删除并回落未认证；Keychain 不可用只记录错误，不 panic。
    pub fn restore_from_store(&mut self) -> Result<bool, SecretStoreError> {
        let value = match self.store.load() {
            Ok(value) => value,
            Err(error) => {
                self.last_store_error = Some(error.clone());
                self.held = None;
                self.expires_at = None;
                return Err(error);
            }
        };
        let Some(raw) = value else {
            self.held = None;
            self.expires_at = None;
            return Ok(false);
        };
        match parse_payload(raw.as_str()) {
            Some((token, expires_at)) => {
                self.held = Some(token);
                self.expires_at = expires_at;
                self.last_store_error = None;
                Ok(true)
            }
            None => {
                // 损坏/不可解析条目：删除后按未认证处理，避免每次启动都失败。
                self.held = None;
                self.expires_at = None;
                let _ = self.store.delete();
                self.last_store_error = Some(SecretStoreError::new(
                    SecretStoreErrorKind::Corrupt,
                    "stored session payload is invalid",
                ));
                Ok(false)
            }
        }
    }

    /**
     * @GOV
     * codes:    BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-001
     * type:     EFFECT
     * chain:    CLOUD-AUTH
     * rules:    BR-ACCT-DATA-001
     * boundary: in=SessionToken | out=securelyHeldToken(keychainNoPlaintextDiskNoLog)
     */
    /// 持有令牌（BR-ACCT-DATA-001）：存入系统级安全存储（Keychain）。结构上不写 db/fs/log（不明文落盘
    /// /不写日志），不经 IPC 外通道暴露。覆盖旧值（登录/续期）。
    pub fn store(&mut self, token: SessionToken) {
        self.store_with_expiry(token, None);
    }

    /// 带过期时间写入（Unix 秒）；供续期客户端使用。
    pub fn store_with_expiry(&mut self, token: SessionToken, expires_at: Option<i64>) {
        self.held = Some(token);
        self.expires_at = expires_at;
        self.persist();
    }

    /**
     * @GOV
     * codes:    BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-002
     * type:     EFFECT
     * chain:    CLOUD-AUTH
     * rules:    BR-ACCT-DATA-001
     * boundary: in=logoutOrExpire | out=clearedVault(noTokenResidue)
     */
    /// 清除令牌（BR-ACCT-DATA-001）：登出/过期后**本地无令牌残留**——从安全存储移除并 drop 旧令牌。
    pub fn clear(&mut self) {
        self.held = None;
        self.expires_at = None;
        if let Err(error) = self.store.delete() {
            self.last_store_error = Some(error);
        }
    }

    /// 语义别名：显式表达“同时清内存与持久化存储”。
    pub fn clear_with_store(&mut self) {
        self.clear();
    }

    /**
     * @GOV
     * codes:    BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-003
     * type:     EFFECT
     * chain:    CLOUD-AUTH
     * rules:    BR-ACCT-DATA-001
     * boundary: in=renewResult | out=renewedOrClearedToUnauth(failureClearsOldToken)
     */
    /// 续期（BR-ACCT-DATA-001）：成功→替换令牌；**失败→清除旧令牌并回报需转未认证**（不保留失效令牌）。
    /// 返回 `true` = 续期成功仍认证；`false` = 失败已清旧令牌，调用方须转未认证（承 STATE-001）。
    pub fn renew(&mut self, result: Result<SessionToken, ()>) -> bool {
        self.renew_with_expiry(result, None)
    }

    /// 带过期时间的续期；失败同样清旧令牌。
    pub fn renew_with_expiry(
        &mut self,
        result: Result<SessionToken, ()>,
        expires_at: Option<i64>,
    ) -> bool {
        match result {
            Ok(fresh) => {
                self.store_with_expiry(fresh, expires_at);
                true
            }
            Err(()) => {
                self.clear();
                false
            }
        }
    }

    fn persist(&mut self) {
        let Some(token) = self.held.as_ref() else {
            return;
        };
        let payload = Zeroizing::new(
            serde_json::json!({
                "version": 1,
                "token": token.expose(),
                "expiresAt": self.expires_at,
            })
            .to_string(),
        );
        if let Err(error) = self.store.save(payload.as_str()) {
            self.last_store_error = Some(error);
        } else {
            self.last_store_error = None;
        }
    }
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn parse_payload(raw: &str) -> Option<(SessionToken, Option<i64>)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with('{') {
        let value: serde_json::Value = serde_json::from_str(trimmed).ok()?;
        let token = value
            .get("token")
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|token| !token.is_empty())?;
        let expires_at = value.get("expiresAt").and_then(|value| value.as_i64());
        Some((SessionToken::new(token.to_string()), expires_at))
    } else {
        // 兼容早期只存裸令牌的条目。
        Some((SessionToken::new(trimmed.to_string()), None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acct::secret_store::MemorySecretStore;
    use std::sync::Arc;

    fn now() -> i64 {
        now_unix()
    }

    // covers: BR-ACCT-DATA-001
    // 持有/清除：store 后 is_held；clear 后无残留；Debug 脱敏不回显明文。
    #[test]
    fn store_and_clear_leaves_no_residue() {
        let store = Arc::new(MemorySecretStore::new());
        let mut v = TokenVault::with_store(store.clone());
        assert!(!v.is_held());
        v.store(SessionToken::new("session-abc"));
        assert!(v.is_held());
        assert!(store.load().unwrap().is_some());
        v.clear();
        assert!(!v.is_held(), "登出/过期后无令牌残留");
        assert!(store.load().unwrap().is_none(), "Keychain/存储也无残留");
        // 不回显明文（脱敏 Debug）
        assert_eq!(
            format!("{:?}", SessionToken::new("secret")),
            "SessionToken(***)"
        );
        assert!(!format!("{:?}", v).contains("secret"));
    }

    // covers: BR-ACCT-DATA-001
    // 续期：成功替换仍认证；失败清旧令牌并回报转未认证（不保留失效令牌）。
    #[test]
    fn renew_success_replaces_failure_clears() {
        let store = Arc::new(MemorySecretStore::new());
        let mut v = TokenVault::with_store(store.clone());
        v.store(SessionToken::new("old"));
        assert!(v.renew(Ok(SessionToken::new("new"))));
        assert!(v.is_held());
        // 续期失败：清旧令牌、转未认证
        assert!(!v.renew(Err(())));
        assert!(!v.is_held(), "续期失败须清旧令牌（无残留）");
        assert!(store.load().unwrap().is_none());
    }

    // covers: BR-ACCT-DATA-001
    #[test]
    fn expiry_and_restore_roundtrip() {
        let store = Arc::new(MemorySecretStore::new());
        let exp = now() + 60;
        let mut v = TokenVault::with_store(store.clone());
        v.store_with_expiry(SessionToken::new("persisted"), Some(exp));
        assert_eq!(v.expires_at(), Some(exp));
        assert!(v.is_expiring_soon(120));
        assert!(!v.is_expiring_soon(10));

        let mut restored = TokenVault::with_store(store);
        assert!(restored.restore_from_store().unwrap());
        assert_eq!(restored.peek().unwrap().expose(), "persisted");
        assert_eq!(restored.expires_at(), Some(exp));
    }

    // covers: BR-ACCT-DATA-001
    #[test]
    fn corrupt_payload_is_deleted_not_crashing() {
        let store = Arc::new(MemorySecretStore::new());
        store.save("{not-valid-json").unwrap();
        let mut v = TokenVault::with_store(store.clone());
        assert!(!v.restore_from_store().unwrap());
        assert!(!v.is_held());
        assert!(store.load().unwrap().is_none(), "损坏条目必须安全清理");
    }

    // covers: BR-ACCT-DATA-001
    #[test]
    fn missing_store_entry_is_unauthenticated() {
        let store = Arc::new(MemorySecretStore::new());
        let mut v = TokenVault::with_store(store);
        assert!(!v.restore_from_store().unwrap());
        assert!(!v.is_held());
        assert!(!v.is_expiring_soon(300));
    }
}
