//! PI-ACCT-* · 会话段承接/令牌Keychain安全持有 · BR-ACCT-* / X-FORBID-001
//!
//! G4 已落（全 2 规则）：PI-ACCT-01 session（承接 SM-SYS-01 会话段不重定义 + reauth 可靠触发 + 离线
//! 不打扰，BR-ACCT-STATE-001）、PI-ACCT-02 token（SessionToken 安全持有零残留/续期失败清旧令牌/与
//! provider 密钥严格区分，BR-ACCT-DATA-001 / X-FORBID-001）。承接 L2 见 A-ACCT-M-T-01 / A-ACCT-X-L-01。

/// PI-ACCT-01 · 会话生命周期承接（BR-ACCT-STATE-001）。
pub mod session;

/// PI-ACCT-02 · 会话令牌安全持有（BR-ACCT-DATA-001）。
pub mod token;

/// ACCT-2-1 · 端点/dev-prod 环境边界（BR-ACCT-DATA-002，零 ENT 依赖）。
pub mod endpoint;

/// ACCT-2-1 · SessionPort + 进程级 AuthService 单真值（BR-ACCT-STATE-001/DATA-001）。
pub mod auth_service;

/// ACCT-1-1 · OS Keychain / 内存安全存储抽象（BR-ACCT-DATA-001）。
pub mod secret_store;

/// ACCT-1-1 · 脱敏会话摘要与 A1 凭证种类预留（BR-ACCT-DATA-001/002）。
pub mod model;

/// ACCT-1-1 · 续期/登出生命周期协调器（BR-ACCT-DATA-001 / BR-ACCT-STATE-001）。
pub mod lifecycle;

/// PI-ACCT-03 · 脱敏账号命令面（PROD-AUTH-CUTOVER-01）。
pub mod commands;
