//! ACCT 端点与环境边界（零 ENT 依赖）· BR-ACCT-DATA-002
//!
//! 本模块承接原 `ent/gateway.rs` 的网关地址/dev 判定逻辑，保持与 ENT Phase 1
//! 生产安全边界 100% 一致，供 ACCT `AuthService` 与 `commands.rs` 使用。
//! 目标依赖方向：`crate::acct ← ENT ← AG`。

use crate::ipc::IpcError;

const DEFAULT_GW_URL: &str = "http://localhost:8787";

/// dev/prod 判定：仅 Debug + 显式 `BINDER_DEV_AUTH=1`（或测试隔离网关）允许本地开发便捷登录。
pub(crate) fn dev_auth_allowed(debug_build: bool, env_flag: bool, scoped_fixture: bool) -> bool {
    scoped_fixture || (debug_build && env_flag)
}

pub(crate) fn dev_auth_enabled() -> bool {
    #[cfg(any(test, debug_assertions))]
    if scoped_test_gateway_url().is_some() {
        return true;
    }
    let env_flag = std::env::var("BINDER_DEV_AUTH")
        .map(|value| value == "1")
        .unwrap_or(false);
    // E2E-04：e2e-harness 构建是本地、未签名的测试产物；只在该编译特性下允许
    // BINDER_GW_URL 指向 127.0.0.1 的 dev gateway。正式 Release 不带该 feature，
    // 仍走下面的 HTTPS/非回环生产校验。
    let e2e_fixture = cfg!(feature = "e2e-harness");
    dev_auth_allowed(cfg!(debug_assertions), env_flag, e2e_fixture)
}

fn insecure_gateway(message: &str) -> IpcError {
    IpcError::new("ENT_GW_INSECURE", message, false, false)
}

/// prod 网关地址硬校验：必须显式 HTTPS、非 localhost/回环；不允许静默回退。
pub(crate) fn validate_prod_gateway_url(raw: &str) -> Result<String, IpcError> {
    let url = raw.trim().trim_end_matches('/');
    let Some(rest) = url.strip_prefix("https://") else {
        return Err(insecure_gateway(
            "生产模式必须配置 HTTPS 网关地址（BINDER_GW_URL）",
        ));
    };
    let authority = rest.split('/').next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    let hostname = if let Some(stripped) = host.strip_prefix('[') {
        stripped.split(']').next().unwrap_or("")
    } else {
        host.split(':').next().unwrap_or("")
    }
    .to_ascii_lowercase();
    if hostname.is_empty()
        || matches!(
            hostname.as_str(),
            "localhost" | "127.0.0.1" | "::1" | "0.0.0.0"
        )
    {
        return Err(insecure_gateway(
            "生产网关地址不得指向 localhost/回环地址；请配置真实生产 HTTPS 网关",
        ));
    }
    Ok(url.to_string())
}

/// 请求路径统一入口：prod 必须显式 HTTPS；dev 才允许默认 localhost。
pub(crate) fn resolve_gateway_base_url() -> Result<String, IpcError> {
    #[cfg(any(test, debug_assertions))]
    if let Some(url) = scoped_test_gateway_url() {
        return Ok(url);
    }
    let configured = std::env::var("BINDER_GW_URL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if dev_auth_enabled() {
        return Ok(configured
            .unwrap_or_else(|| DEFAULT_GW_URL.to_string())
            .trim_end_matches('/')
            .to_string());
    }
    let url = configured.ok_or_else(|| {
        insecure_gateway("生产模式必须显式配置 BINDER_GW_URL 生产 HTTPS 网关地址")
    })?;
    validate_prod_gateway_url(&url)
}

#[cfg(test)]
pub(crate) fn gw_base_url() -> String {
    if let Some(url) = scoped_test_gateway_url() {
        return url;
    }
    std::env::var("BINDER_GW_URL").unwrap_or_else(|_| DEFAULT_GW_URL.to_string())
}

// 只在测试 future 的单次 poll 内绑定 HTTP 目标，跨 await/并行测试不修改进程环境。
#[cfg(any(test, debug_assertions))]
thread_local! {
    static TEST_GATEWAY_URL: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

#[cfg(any(test, debug_assertions))]
fn scoped_test_gateway_url() -> Option<String> {
    TEST_GATEWAY_URL.with(|url| url.borrow().clone())
}

#[cfg(any(test, debug_assertions))]
#[allow(dead_code)] // ENT Wave 2B 仍可复用；ACCT 单测已覆盖。
pub(crate) async fn with_test_gateway<F: std::future::Future>(url: String, future: F) -> F::Output {
    struct Restore(Option<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_GATEWAY_URL.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    futures_util::pin_mut!(future);
    futures_util::future::poll_fn(|cx| {
        let previous = TEST_GATEWAY_URL.with(|slot| slot.replace(Some(url.clone())));
        let _restore = Restore(previous);
        future.as_mut().poll(cx)
    })
    .await
}

#[allow(dead_code)] // ENT Wave 2B 切换后仍保留相同测试能力。
pub(crate) fn shared_session_cache_enabled() -> bool {
    #[cfg(any(test, debug_assertions))]
    if scoped_test_gateway_url().is_some() {
        return false;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prod_gateway_requires_https_and_rejects_loopback() {
        assert_eq!(
            validate_prod_gateway_url("https://gw.binder.example/").unwrap(),
            "https://gw.binder.example"
        );
        for bad in [
            "http://gw.binder.example",
            "https://localhost:8787",
            "https://127.0.0.1:8787",
            "https://[::1]:8787",
            "https://0.0.0.0",
        ] {
            let error = validate_prod_gateway_url(bad).unwrap_err();
            assert_eq!(error.code, "ENT_GW_INSECURE", "{bad} 应被拒绝");
        }
    }

    #[test]
    fn dev_auth_boundary_requires_debug_and_explicit_flag() {
        assert!(
            !dev_auth_allowed(false, true, false),
            "Release 即使设置开关也不得 dev 登录"
        );
        assert!(
            !dev_auth_allowed(true, false, false),
            "Debug 未显式开启也不得 dev 登录"
        );
        assert!(
            dev_auth_allowed(true, true, false),
            "Debug + 显式开关才允许"
        );
        assert!(dev_auth_allowed(true, false, true), "测试隔离网关视为 dev");
    }

    #[cfg(feature = "e2e-harness")]
    #[test]
    fn e2e_harness_feature_treats_gateway_as_dev_fixture() {
        assert_eq!(
            std::env::var("BINDER_DEV_AUTH").ok().as_deref(),
            None,
            "该用例验证特性本身，不应依赖 BINDER_DEV_AUTH"
        );
        assert!(dev_auth_enabled(), "e2e-harness 构建必须允许本地 dev gateway");
    }

    #[test]
    fn scoped_fixture_sets_dev_url_and_disables_shared_cache() {
        tauri::async_runtime::block_on(with_test_gateway(
            "http://127.0.0.1:9876".to_string(),
            async {
                assert!(dev_auth_enabled());
                assert_eq!(resolve_gateway_base_url().unwrap(), "http://127.0.0.1:9876");
                assert_eq!(gw_base_url(), "http://127.0.0.1:9876");
                assert!(!shared_session_cache_enabled());
            },
        ));
        assert!(shared_session_cache_enabled());
    }
}
