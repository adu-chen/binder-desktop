//! 受控网络研究工具（REQ-AG-010 / BR-AG-DATA-015）：
//! `web_search` 与 `web_fetch` 统一经 AI 网关代理，客户端以单调不可逆守卫 `WebResearchUrlGuard`
//! 预先阻断非 http/https、嵌入凭据、localhost/私有网段/回环/链路本地地址。

use crate::ag::tool_platform::{MonotonicGuard, ToolHookContext};
use crate::ipc::IpcError;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::{atomic::AtomicBool, Arc};

fn is_private_or_reserved_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 0 // 0.0.0.0/8 "this network" (RFC 1122)
        || ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || (a == 100 && (64..=127).contains(&b)) // CGNAT 100.64.0.0/10
        || a >= 240
}

fn is_private_or_reserved_ipv6(ip: Ipv6Addr) -> bool {
    let segs = ip.segments();
    let seg0 = segs[0];
    if ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (seg0 & 0xfe00) == 0xfc00 // ULA fc00::/7
        || (seg0 & 0xffc0) == 0xfe80 // link-local fe80::/10
    {
        return true;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_private_or_reserved_ipv4(v4);
    }
    #[allow(deprecated)]
    if let Some(v4) = ip.to_ipv4() {
        return is_private_or_reserved_ipv4(v4);
    }
    // NAT64 well-known prefix 64:ff9b::/96 & local-use 64:ff9b:1::/48
    if segs[0] == 0x0064 && segs[1] == 0xff9b {
        if segs[2] == 1 {
            return true;
        }
        if segs[2] == 0 && segs[3] == 0 && segs[4] == 0 && segs[5] == 0 {
            let v4 = Ipv4Addr::new(
                (segs[6] >> 8) as u8,
                (segs[6] & 0xff) as u8,
                (segs[7] >> 8) as u8,
                (segs[7] & 0xff) as u8,
            );
            return is_private_or_reserved_ipv4(v4);
        }
    }
    false
}

fn is_numeric_host_literal(host: &str) -> bool {
    !host.is_empty()
        && host.split('.').all(|seg| {
            !seg.is_empty()
                && (seg.bytes().all(|b| b.is_ascii_digit())
                    || seg
                        .strip_prefix("0x")
                        .is_some_and(|hex| !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit())))
        })
}

fn is_private_or_reserved_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_or_reserved_ipv4(v4),
        IpAddr::V6(v6) => is_private_or_reserved_ipv6(v6),
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-015-GUARD-AG-AG-TOOL-100
 * type:     GUARD
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-015
 * term_ref: TERM-AG-002
 * boundary: in=RawUrlString | out=ValidatedPublicHttpUrlOrSsrfRejection | effect=memory | does_not=performNetworkIoOrAllowPrivateHosts | consumer=BR-AG-DATA-015
 */
/// 客户端 URL 公开性校验（不依赖外部 URL crate，纯标准库零依赖实现）。
pub fn validate_public_web_url(raw: &str) -> Result<String, (String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "URL 不能为空且长度不得超过 2048 字符".to_string(),
        ));
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "URL 包含非法空白或控制字符".to_string(),
        ));
    }
    let rest = if let Some(r) = trimmed.strip_prefix("https://") {
        r
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        r
    } else {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "仅允许 http:// 或 https:// 公开网页协议".to_string(),
        ));
    };
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "URL 缺少有效主机名".to_string(),
        ));
    }
    if authority.contains('\\') {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "URL 主机段禁止包含反斜杠".to_string(),
        ));
    }
    if authority.contains('@') {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "禁止在 URL 中嵌入认证凭据".to_string(),
        ));
    }
    let host_raw = if authority.starts_with('[') {
        let Some(end_bracket) = authority.find(']') else {
            return Err((
                "AG_WEB_URL_BLOCKED".to_string(),
                "IPv6 主机格式无效".to_string(),
            ));
        };
        &authority[1..end_bracket]
    } else {
        authority.split(':').next().unwrap_or("")
    };
    let host = host_raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".home.arpa")
    {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "禁止访问 localhost 或内网域名".to_string(),
        ));
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_private_or_reserved_ip(ip) {
            return Err((
                "AG_WEB_URL_BLOCKED".to_string(),
                "禁止访问私有/回环/链路本地/保留网段 IP".to_string(),
            ));
        }
    } else if is_numeric_host_literal(&host) {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "禁止使用非标准数值 IP（八进制/十六进制/简写 IPv4）".to_string(),
        ));
    } else if !host.contains('.') {
        return Err((
            "AG_WEB_URL_BLOCKED".to_string(),
            "禁止访问无顶级域名的单标签内网主机名".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

/// 单调不可逆网络研究 URL 守卫（挂入 `ToolPipeline`，永不可将拒绝翻转为放行）。
pub struct WebResearchUrlGuard;

impl MonotonicGuard for WebResearchUrlGuard {
    fn check(
        &self,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
    ) -> Result<(), (String, String)> {
        if ctx.tool_name == "web_fetch" {
            let url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            validate_public_web_url(url)?;
        }
        Ok(())
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-015-RB-AG-AG-TOOL-101
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-015
 * term_ref: TERM-AG-002
 * boundary: in=AuthorizedWebResearchToolNameAndArgsAndCancelFlag | out=JsonSafeDataOnlyWebResearchResultOrError | delegate=validate_public_web_url,ent::gateway::invoke_web_research,tool_exec::truncate_read_result_json_safe | does_not=sendLocalFilesOrBypassSsrfGuard | consumer=BR-AG-DATA-015
 */
pub(super) async fn exec_web_research_tool(
    name: &str,
    args: &serde_json::Value,
    cancelled: Arc<AtomicBool>,
) -> Result<String, IpcError> {
    let timeout_ms = super::tool_registry::timeout_ms_for(name);
    let hook_ctx = ToolHookContext {
        turn_id: String::new(),
        tool_call_id: String::new(),
        tool_name: name.to_string(),
        permission: super::tool_registry::ToolPermission::ReadOnly,
        capability_id: "web_research",
        timeout_ms,
        read_ctx: None,
    };
    super::tool_platform::production_read_platform()
        .1
        .check_guards_only(&hook_ctx, args)?;
    let timeout = std::time::Duration::from_millis(timeout_ms);
    let mut body = match name {
        "web_search" => {
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            if query.is_empty() || query.chars().count() > 400 {
                return Err(IpcError::new(
                    "AG_WEB_SEARCH_INVALID",
                    "web_search.query 必须为 1..400 字符的非空字符串",
                    false,
                    false,
                ));
            }
            let max_results = args
                .get("max_results")
                .and_then(|v| v.as_u64())
                .unwrap_or(5)
                .clamp(1, 8);
            let mut req = serde_json::json!({
                "query": query,
                "max_results": max_results,
            });
            if let Some(days) = args.get("recency_days").and_then(|v| v.as_u64()) {
                req["recency_days"] = serde_json::json!(days.clamp(1, 365));
            }
            crate::ent::gateway::invoke_web_research("/v1/web/search", req, timeout, cancelled)
                .await?
        }
        "web_fetch" => {
            let raw_url = args.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let valid_url = validate_public_web_url(raw_url)
                .map_err(|(code, msg)| IpcError::new(&code, &msg, false, false))?;
            let max_chars = args
                .get("max_chars")
                .and_then(|v| v.as_u64())
                .unwrap_or(6_000)
                .clamp(500, 10_000);
            let req = serde_json::json!({
                "url": valid_url,
                "max_chars": max_chars,
            });
            crate::ent::gateway::invoke_web_research("/v1/web/fetch", req, timeout, cancelled)
                .await?
        }
        _ => {
            return Err(IpcError::new(
                "AG_TOOL_UNKNOWN",
                "未知的网络研究工具",
                false,
                false,
            ));
        }
    };
    if let Some(obj) = body.as_object_mut() {
        obj.insert(
            "source".to_string(),
            serde_json::Value::String("web_research".to_string()),
        );
        obj.insert("data_only".to_string(), serde_json::Value::Bool(true));
    }
    let raw = body.to_string();
    if super::tool_exec::serialized_result_chars(&raw)
        > super::prompt_runtime::TOOL_RESULT_MAX_SERIALIZED_CHARS
    {
        return Ok(super::tool_exec::truncate_read_result_json_safe(
            &raw,
            super::prompt_runtime::TOOL_RESULT_MAX_SERIALIZED_CHARS,
        ));
    }
    Ok(raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::tool_registry::ToolPermission;

    // covers: BR-AG-DATA-015
    #[test]
    fn web_research_url_guard_blocks_ssrf_and_allows_public_https() {
        for blocked in [
            "",
            "file:///etc/passwd",
            "ftp://example.com/a",
            "http://localhost:8787/v1/gate",
            "http://127.0.0.1/admin",
            "http://10.0.0.1/internal",
            "http://169.254.169.254/latest/meta-data/",
            "http://192.168.1.2/router",
            "http://[::1]/loopback",
            "http://[::ffff:127.0.0.1]/mapped",
            "https://user:pass@example.com/secret",
            "https://service.local/api",
            "https://intranet/doc",
            "http://localhost./admin",
            "https://svc.internal./secret",
            "http://127.0.0.1\\evil.com/path",
            "http://127.1/admin",
            "http://0177.0.0.1/admin",
            "http://0x7f.0.0.1/admin",
            "http://[::127.0.0.1]/compat",
            "http://[64:ff9b::127.0.0.1]/nat64",
        ] {
            let err = validate_public_web_url(blocked).expect_err(&format!("应阻断 {blocked}"));
            assert_eq!(err.0, "AG_WEB_URL_BLOCKED");
        }

        assert!(validate_public_web_url("https://v2.tauri.app/start/").is_ok());
        assert!(validate_public_web_url("http://93.184.216.34/index.html").is_ok());

        let guard = WebResearchUrlGuard;
        let ctx = ToolHookContext {
            turn_id: "t1".into(),
            tool_call_id: "c1".into(),
            tool_name: "web_fetch".into(),
            permission: ToolPermission::ReadOnly,
            capability_id: "web_research",
            timeout_ms: 20_000,
            read_ctx: None,
        };
        assert!(guard
            .check(&ctx, &serde_json::json!({"url": "http://127.0.0.1/x"}))
            .is_err());
        assert!(guard
            .check(&ctx, &serde_json::json!({"url": "https://example.com/ok"}))
            .is_ok());
    }
}
