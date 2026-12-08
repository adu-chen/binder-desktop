//! ACCT 会话令牌的安全存储抽象 · BR-ACCT-DATA-001
//!
//! `SecretStore` 是 TokenVault 的唯一持久化边界：
//! - `KeychainSecretStore`：macOS 系统钥匙串（keyring 3.6.3 / apple-native）；
//! - `MemorySecretStore`：单元测试与显式 `BINDER_ACCT_STORE=memory` 模式，不触碰真实钥匙串。
//!
//! 本模块只处理不透明字符串（TokenVault 的 JSON 封装），不感知令牌明文语义，不写日志。

use std::sync::{Arc, Mutex};
use zeroize::Zeroizing;

/// 安全存储错误类别；错误消息不得包含令牌明文。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretStoreErrorKind {
    Unavailable,
    Denied,
    Corrupt,
    Other,
}

/// 脱敏的存储错误。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecretStoreError {
    kind: SecretStoreErrorKind,
    message: String,
}

impl SecretStoreError {
    pub fn new(kind: SecretStoreErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub fn kind(&self) -> SecretStoreErrorKind {
        self.kind
    }

    pub fn message(&self) -> &str {
        &self.message
    }
}

impl std::fmt::Display for SecretStoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.kind, self.message)
    }
}

impl std::error::Error for SecretStoreError {}

/// 会话令牌的持久化边界。
pub trait SecretStore: Send + Sync {
    fn load(&self) -> Result<Option<Zeroizing<String>>, SecretStoreError>;
    fn save(&self, value: &str) -> Result<(), SecretStoreError>;
    fn delete(&self) -> Result<(), SecretStoreError>;
}

/// 内存实现：仅供测试与显式 memory 模式。
pub struct MemorySecretStore {
    value: Mutex<Option<Zeroizing<String>>>,
}

impl MemorySecretStore {
    pub fn new() -> Self {
        Self {
            value: Mutex::new(None),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.value
            .lock()
            .map(|value| value.is_none())
            .unwrap_or(false)
    }
}

impl Default for MemorySecretStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SecretStore for MemorySecretStore {
    fn load(&self) -> Result<Option<Zeroizing<String>>, SecretStoreError> {
        self.value.lock().map(|value| value.clone()).map_err(|_| {
            SecretStoreError::new(SecretStoreErrorKind::Other, "memory store poisoned")
        })
    }

    fn save(&self, value: &str) -> Result<(), SecretStoreError> {
        let mut guard = self.value.lock().map_err(|_| {
            SecretStoreError::new(SecretStoreErrorKind::Other, "memory store poisoned")
        })?;
        *guard = Some(Zeroizing::new(value.to_string()));
        Ok(())
    }

    fn delete(&self) -> Result<(), SecretStoreError> {
        let mut guard = self.value.lock().map_err(|_| {
            SecretStoreError::new(SecretStoreErrorKind::Other, "memory store poisoned")
        })?;
        *guard = None;
        Ok(())
    }
}

/// macOS Keychain 实现。
#[cfg(target_os = "macos")]
pub struct KeychainSecretStore {
    service: String,
    account: String,
}

#[cfg(target_os = "macos")]
impl KeychainSecretStore {
    pub fn new(service: impl Into<String>, account: impl Into<String>) -> Self {
        Self {
            service: service.into(),
            account: account.into(),
        }
    }

    fn entry(&self) -> Result<keyring::Entry, SecretStoreError> {
        keyring::Entry::new(&self.service, &self.account).map_err(map_keyring_error)
    }
}

#[cfg(target_os = "macos")]
impl SecretStore for KeychainSecretStore {
    fn load(&self) -> Result<Option<Zeroizing<String>>, SecretStoreError> {
        match self.entry()?.get_password() {
            Ok(password) => Ok(Some(Zeroizing::new(password))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(map_keyring_error(error)),
        }
    }

    fn save(&self, value: &str) -> Result<(), SecretStoreError> {
        self.entry()?.set_password(value).map_err(map_keyring_error)
    }

    fn delete(&self) -> Result<(), SecretStoreError> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(error)),
        }
    }
}

#[cfg(target_os = "macos")]
fn map_keyring_error(error: keyring::Error) -> SecretStoreError {
    use keyring::Error;
    match error {
        Error::NoEntry => {
            SecretStoreError::new(SecretStoreErrorKind::Corrupt, "keychain entry missing")
        }
        Error::NoStorageAccess(_) => SecretStoreError::new(
            SecretStoreErrorKind::Unavailable,
            "keychain access unavailable",
        ),
        Error::PlatformFailure(_) => SecretStoreError::new(
            SecretStoreErrorKind::Unavailable,
            "keychain platform failure",
        ),
        Error::BadEncoding(_) => {
            SecretStoreError::new(SecretStoreErrorKind::Corrupt, "keychain value is not UTF-8")
        }
        Error::TooLong(_, _) => {
            SecretStoreError::new(SecretStoreErrorKind::Other, "keychain attribute too long")
        }
        Error::Invalid(_, _) => {
            SecretStoreError::new(SecretStoreErrorKind::Denied, "keychain entry rejected")
        }
        Error::Ambiguous(_) => {
            SecretStoreError::new(SecretStoreErrorKind::Other, "keychain entry ambiguous")
        }
        _ => SecretStoreError::new(SecretStoreErrorKind::Other, "keychain error"),
    }
}

/// dev/prod Keychain 服务名隔离；debug 构建用 `.dev`，release 用 `.prod`。
fn keychain_service(suffix: &str) -> String {
    let profile = if cfg!(debug_assertions) {
        "dev"
    } else {
        "prod"
    };
    format!("com.binder.app.acct.{profile}{suffix}")
}

fn memory_mode_requested() -> bool {
    std::env::var("BINDER_ACCT_STORE")
        .map(|value| value.eq_ignore_ascii_case("memory"))
        .unwrap_or(false)
}

/// TokenVault 默认存储：测试/显式 memory 用内存；macOS 非测试用 Keychain。
pub fn default_token_store() -> Arc<dyn SecretStore> {
    if cfg!(test) || memory_mode_requested() {
        return Arc::new(MemorySecretStore::new());
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(KeychainSecretStore::new(
            keychain_service(""),
            "session-token",
        ))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Arc::new(MemorySecretStore::new())
    }
}

/// 账号脱敏摘要的独立存储（不含令牌）；与令牌条目分开，避免互相覆盖。
pub fn default_summary_store() -> Arc<dyn SecretStore> {
    if cfg!(test) || memory_mode_requested() {
        return Arc::new(MemorySecretStore::new());
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(KeychainSecretStore::new(
            keychain_service(".summary"),
            "account-summary",
        ))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Arc::new(MemorySecretStore::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_roundtrip_and_delete() {
        let store = MemorySecretStore::new();
        assert!(store.load().unwrap().is_none());
        store.save("payload").unwrap();
        assert_eq!(
            store.load().unwrap().as_deref().map(String::as_str),
            Some("payload")
        );
        store.delete().unwrap();
        assert!(store.load().unwrap().is_none());
        assert!(store.is_empty());
    }
}
