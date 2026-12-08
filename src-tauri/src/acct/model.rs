//! ACCT 领域模型（A1 认证演进预留）· BR-ACCT-DATA-001/002
//!
//! 这里只放脱敏的会话摘要与凭证种类枚举；不持有令牌明文，不实现 provider 密钥类型。

use serde::{Deserialize, Serialize};

/// 认证环境模式（与后端 auth_status.mode 对齐）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AcctMode {
    Dev,
    Prod,
}

impl AcctMode {
    pub fn as_str(self) -> &'static str {
        match self {
            AcctMode::Dev => "dev",
            AcctMode::Prod => "prod",
        }
    }

    pub fn from_status_str(value: &str) -> Self {
        if value.eq_ignore_ascii_case("dev") {
            AcctMode::Dev
        } else {
            AcctMode::Prod
        }
    }
}

/// 认证提供方占位；当前只使用 Binder，OAuth 回调时可扩展。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "name")]
pub enum AuthProvider {
    Binder,
    Google,
    GitHub,
    Microsoft,
    Oidc,
    Custom(String),
}

impl Default for AuthProvider {
    fn default() -> Self {
        AuthProvider::Binder
    }
}

/// 通用凭证种类（A1）：当前只有邮箱密码端到端可用，OAuth 回调为结构占位。
#[derive(Clone)]
pub enum AuthCredentialKind {
    EmailPassword {
        email: String,
        password: String,
    },
    OAuthCallback {
        provider: AuthProvider,
        code: String,
        state: Option<String>,
    },
}

impl AuthCredentialKind {
    pub fn kind_name(&self) -> &'static str {
        match self {
            AuthCredentialKind::EmailPassword { .. } => "email_password",
            AuthCredentialKind::OAuthCallback { .. } => "oauth_callback",
        }
    }
}

// 凭证可能包含密码/授权码，Debug 必须脱敏。
impl std::fmt::Debug for AuthCredentialKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuthCredentialKind::EmailPassword { email, .. } => f
                .debug_struct("AuthCredentialKind::EmailPassword")
                .field("email", email)
                .field("password", &"***")
                .finish(),
            AuthCredentialKind::OAuthCallback { provider, .. } => f
                .debug_struct("AuthCredentialKind::OAuthCallback")
                .field("provider", provider)
                .field("code", &"***")
                .finish(),
        }
    }
}

/// 可持久化的脱敏会话摘要（不含令牌、不含明文密码）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountSessionSummary {
    pub account: String,
    pub mode: AcctMode,
    #[serde(default)]
    pub provider: AuthProvider,
    #[serde(default)]
    pub expires_at: Option<i64>,
}

impl AccountSessionSummary {
    pub fn from_email(
        email: &str,
        mode: AcctMode,
        provider: AuthProvider,
        expires_at: Option<i64>,
    ) -> Self {
        Self {
            account: mask_account(email),
            mode,
            provider,
            expires_at,
        }
    }

    pub fn from_masked(
        account: &str,
        mode: AcctMode,
        provider: AuthProvider,
        expires_at: Option<i64>,
    ) -> Self {
        Self {
            account: account.to_string(),
            mode,
            provider,
            expires_at,
        }
    }
}

/// 账号脱敏：只保留本地部分首字符与域名。
pub fn mask_account(raw: &str) -> String {
    match raw.split_once('@') {
        Some((local, domain)) => {
            let head = local
                .chars()
                .next()
                .map(|c| c.to_string())
                .unwrap_or_default();
            format!("{head}***@{domain}")
        }
        None => {
            let head = raw
                .chars()
                .next()
                .map(|c| c.to_string())
                .unwrap_or_default();
            format!("{head}***")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_masking_and_summary_roundtrip() {
        assert_eq!(mask_account("alice@example.com"), "a***@example.com");
        assert_eq!(mask_account("nodomain"), "n***");
        let summary = AccountSessionSummary::from_email(
            "alice@example.com",
            AcctMode::Prod,
            AuthProvider::Binder,
            Some(1_800_000_000),
        );
        let json = serde_json::to_string(&summary).unwrap();
        assert!(!json.contains("alice"));
        let restored: AccountSessionSummary = serde_json::from_str(&json).unwrap();
        assert_eq!(restored, summary);
    }

    #[test]
    fn credential_debug_never_prints_secret() {
        let debug = format!(
            "{:?}",
            AuthCredentialKind::EmailPassword {
                email: "a@b.c".into(),
                password: "super-secret".into(),
            }
        );
        assert!(!debug.contains("super-secret"));
        let debug = format!(
            "{:?}",
            AuthCredentialKind::OAuthCallback {
                provider: AuthProvider::Google,
                code: "oauth-code".into(),
                state: None,
            }
        );
        assert!(!debug.contains("oauth-code"));
    }
}
