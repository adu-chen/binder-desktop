//! ENT 网关子模块（Phase 2 拆分）。依赖方向：`crate::acct ← crate::ent ← crate::ag`。
//! 本文件只保留公共导出、ACCT 薄转发与 `default_model`；具体职责见各子模块。

mod assist;
mod catalog;
mod client;
mod gate;
mod sse;
mod stream;
mod trace;
mod web;

// 内部符号供 crate 内其他 ENT/AG 模块与 gateway 测试使用。
#[allow(unused_imports)]
pub(crate) use assist::*;
#[allow(unused_imports)]
pub(crate) use catalog::*;
#[allow(unused_imports)]
pub(crate) use client::*;
#[allow(unused_imports)]
pub(crate) use gate::*;
#[allow(unused_imports)]
pub(crate) use sse::*;
#[allow(unused_imports)]
pub(crate) use stream::*;
#[allow(unused_imports)]
pub(crate) use trace::*;
#[allow(unused_imports)]
pub(crate) use web::*;

// 公开 API 100% 向后兼容（原 ent::gateway::* 符号/签名不变）。
pub use assist::*;
pub use catalog::*;
pub use gate::*;
pub use sse::*;
pub use stream::*;
pub use web::*;

// ACCT 薄转发：保持既有调用方零修改；ENT 不再持有令牌/会话状态。
#[allow(unused_imports)]
pub(crate) use crate::acct::auth_service::{
    auth_status, clear_session_token, login_with_credentials, logout_session, token_required_error,
};
#[allow(unused_imports)]
pub(crate) use crate::acct::endpoint::{
    dev_auth_enabled, resolve_gateway_base_url, shared_session_cache_enabled,
    validate_prod_gateway_url,
};
#[allow(unused_imports)]
pub(crate) use crate::acct::endpoint::dev_auth_allowed;

// 测试隔离：scoped fixture 下 ACCT 共享缓存会跨测试串令牌；沿用原 ENT "scoped=no shared cache" 语义，
// 先清进程级会话再走 ACCT dev 登录。生产构建直接转发 ACCT。
#[cfg(not(test))]
#[allow(unused_imports)]
pub(crate) use crate::acct::auth_service::ensure_session_token;
#[cfg(test)]
pub(crate) async fn ensure_session_token() -> Result<String, crate::ipc::IpcError> {
    if !shared_session_cache_enabled() {
        crate::acct::auth_service::clear_session_token();
    }
    crate::acct::auth_service::ensure_session_token().await
}
#[cfg(any(test, debug_assertions))]
pub(crate) use crate::acct::endpoint::with_test_gateway;
#[cfg(test)]
pub(crate) use crate::acct::endpoint::gw_base_url;
#[cfg(test)]
pub(crate) use crate::acct::auth_service::hold_token_for_test as hold_token;

/// Provider 默认模型。显式模型参数始终优先；该表只服务未指定模型的运行时请求。
pub(crate) fn default_model(provider: &str) -> String {
    match provider {
        "openai" => "gpt-4o-mini",
        "anthropic" => "claude-sonnet-4-6",
        "gemini" => "gemini-2.5-pro",
        _ => "deepseek-flash",
    }
    .to_string()
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod prod_auth_tests;
