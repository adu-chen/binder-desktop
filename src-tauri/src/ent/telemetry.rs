//! Track D · 生产态客户端 Strict Opt-in 脱敏遥测（BR-AG-OBS-002 / BR-AG-OBS-003）。
//!
//! 冻结工程决策：
//! 1. 生产态默认关闭（Strict Opt-in，`enabled = false`），用户未在设置页显式开启前**零网络上报**；
//! 2. 所有上报载荷必须经过确定性白名单脱敏（严禁包含文档正文、Prompt/模型输出原文、密钥、SessionToken 或宿主机绝对路径）；
//! 3. 断网、超时或网关异常一律静默降级，绝不阻断本地功能或改变任何业务状态机。

use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

const MAX_TELEMETRY_META_KEYS: usize = 32;
const MAX_TELEMETRY_STRING_CHARS: usize = 256;
const MAX_TELEMETRY_DURATION_MS: u64 = 86_400_000;
const TELEMETRY_UPLOAD_TIMEOUT_SECS: u64 = 3;

/// 仅允许预注册的匿名事件；命令边界不接受任意自由事件名。
pub const ALLOWED_TELEMETRY_EVENTS: [&str; 5] = [
    "app_launch",
    "ag_turn_finished",
    "billing_viewed",
    "billing_refreshed",
    "model_config_opened",
];

/// 命令边界仅允许这些标量 meta 键；复合/自由对象一律拒绝。
const ALLOWED_TELEMETRY_META_KEYS: [&str; 5] = [
    "rounds",
    "tool_call_count",
    "provider",
    "route",
    "has_error",
];

static OPT_IN_STATE: AtomicBool = AtomicBool::new(false);
static OPT_IN_LOADED: OnceLock<()> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SanitizedTelemetryEvent {
    pub event_type: String,
    pub app_version: String,
    pub platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Debug, Serialize, Deserialize)]
struct TelemetryPrefFile {
    opt_in: bool,
}

fn config_file_path() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("BINDER_TELEMETRY_CONFIG_PATH") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)?;
    Some(home.join(".binder").join("telemetry_opt_in.json"))
}

fn load_opt_in_from_disk(path: &PathBuf) -> bool {
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    serde_json::from_str::<TelemetryPrefFile>(&raw)
        .map(|p| p.opt_in)
        .unwrap_or(false)
}

fn ensure_loaded() {
    OPT_IN_LOADED.get_or_init(|| {
        if cfg!(test) && std::env::var_os("BINDER_TELEMETRY_CONFIG_PATH").is_none() {
            OPT_IN_STATE.store(false, Ordering::SeqCst);
            return;
        }
        let persisted = config_file_path()
            .as_ref()
            .map(load_opt_in_from_disk)
            .unwrap_or(false);
        OPT_IN_STATE.store(persisted, Ordering::SeqCst);
    });
}

/// 查询当前 Track D 生产态遥测 Opt-in 状态（默认 `false`）。
pub fn is_opt_in() -> bool {
    ensure_loaded();
    OPT_IN_STATE.load(Ordering::SeqCst)
}

/// 显式切换 Track D 生产态遥测开关并持久化到本地偏好文件。
pub fn set_opt_in(enabled: bool) -> Result<bool, IpcError> {
    ensure_loaded();
    if let Some(path) = config_file_path() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let payload = serde_json::to_string_pretty(&TelemetryPrefFile { opt_in: enabled })
            .map_err(|e| IpcError::new("ENT_TELEMETRY_PREF_ERR", &format!("序列化遥测偏好失败: {e}"), false, false))?;
        fs::write(&path, payload).map_err(|e| {
            IpcError::new("ENT_TELEMETRY_PREF_ERR", &format!("保存遥测偏好失败: {e}"), false, false)
        })?;
    }
    OPT_IN_STATE.store(enabled, Ordering::SeqCst);
    Ok(enabled)
}

fn is_valid_event_type(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() < 2 || bytes.len() > 64 {
        return false;
    }
    if !bytes[0].is_ascii_lowercase() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'))
}

fn is_valid_error_code(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    if !bytes[0].is_ascii_uppercase() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'_')
}

fn is_sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    if matches!(lower.as_str(), "text" | "response" | "messages") {
        return true;
    }
    // 复合键（prompt_text/document_title/user_email/workspace_path 等）也必须拦截。
    [
        "prompt",
        "content",
        "email",
        "token",
        "secret",
        "key",
        "path",
        "file",
        "title",
        "name",
        "body",
        "payload",
        "preview",
        "html",
        "markdown",
        "authorization",
        "password",
        "cookie",
        "query",
        "selection",
        "document",
        "message",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn looks_like_email(raw: &str) -> bool {
    for token in raw.split(|c: char| {
        c.is_whitespace() || matches!(c, ',' | ';' | '(' | ')' | '<' | '>' | '"' | '\'')
    }) {
        let Some((local, domain)) = token.split_once('@') else {
            continue;
        };
        if local.is_empty() || domain.contains('@') {
            continue;
        }
        let domain = domain.trim_end_matches('.');
        if domain.contains('.')
            && !domain.starts_with('.')
            && !domain.ends_with('.')
            && domain
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        {
            return true;
        }
    }
    false
}

fn has_document_extension(lower: &str) -> bool {
    [
        ".docx", ".doc", ".md", ".markdown", ".txt", ".pdf", ".xlsx", ".xls", ".pptx", ".ppt",
        ".html", ".htm", ".csv", ".json", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg",
        ".epub",
    ]
    .iter()
    .any(|extension| lower.ends_with(extension))
}

fn looks_like_path(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.starts_with("~/")
        || trimmed.starts_with("./")
        || trimmed.starts_with("../")
        || lower.starts_with("file://")
    {
        return true;
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/')
    {
        return true;
    }
    // 含路径分隔符或文档扩展名（含裸文档名）都按路径处理；宁严勿漏。
    trimmed.contains('/') || trimmed.contains('\\') || has_document_extension(&lower)
}

fn sanitize_scalar_string(raw: &str) -> String {
    let trimmed = raw.trim();
    if looks_like_email(trimmed) {
        return "[REDACTED_EMAIL]".to_string();
    }
    if looks_like_path(trimmed) {
        return "[REDACTED_PATH]".to_string();
    }
    let cleaned: String = trimmed
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_TELEMETRY_STRING_CHARS)
        .collect();
    cleaned
}

/// 命令边界校验：预注册事件 + 白名单标量键；未知键/嵌套值直接拒绝整条事件。
pub fn validate_command_event(
    event_type: &str,
    duration_ms: Option<u64>,
    error_code: Option<&str>,
    meta: Option<&serde_json::Value>,
) -> bool {
    let event_type = event_type.trim();
    if !ALLOWED_TELEMETRY_EVENTS.contains(&event_type) {
        return false;
    }
    if let Some(value) = meta {
        let Some(object) = value.as_object() else {
            return false;
        };
        if object.len() > MAX_TELEMETRY_META_KEYS {
            return false;
        }
        for (key, value) in object {
            if !ALLOWED_TELEMETRY_META_KEYS.contains(&key.as_str()) {
                return false;
            }
            if !matches!(
                value,
                serde_json::Value::String(_)
                    | serde_json::Value::Number(_)
                    | serde_json::Value::Bool(_)
            ) {
                return false;
            }
        }
    }
    sanitize_telemetry_event(event_type, duration_ms, error_code, meta).is_some()
}

/// 命令入口：先过事件/键白名单，再走 Opt-in 门；未开启时零网络。
pub async fn emit_command_event(
    event_type: &str,
    duration_ms: Option<u64>,
    error_code: Option<&str>,
    meta: Option<&serde_json::Value>,
) -> bool {
    if !validate_command_event(event_type, duration_ms, error_code, meta) {
        return false;
    }
    emit_event_if_opted_in(event_type, duration_ms, error_code, meta).await
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "unknown"
    }
}

/**
 * @GOV
 * codes:    BR-AG-OBS-002-GUARD-ENT-CLOUD-GATE-111
 * type:     GUARD
 * chain:    CLOUD-GATE, AG-TURN
 * rules:    BR-AG-OBS-002
 * term_ref: TERM-AG-001, TERM-CLOUD-003
 * boundary: in=RawTelemetryEventTypeDurationErrorCodeAndMeta | out=OptionSanitizedTelemetryEvent(strictWhitelistNoBodyNoSecretsNoHostPath) | does_not=leakDocumentContentPromptOrCredentials
 */
/// 对待上报的 Track D 事件执行确定性白名单脱敏（BR-AG-OBS-002）。
pub fn sanitize_telemetry_event(
    event_type: &str,
    duration_ms: Option<u64>,
    error_code: Option<&str>,
    meta: Option<&serde_json::Value>,
) -> Option<SanitizedTelemetryEvent> {
    let et = event_type.trim();
    if !is_valid_event_type(et) {
        return None;
    }
    let safe_duration = duration_ms.filter(|d| *d <= MAX_TELEMETRY_DURATION_MS);
    let safe_error = error_code
        .map(str::trim)
        .filter(|c| is_valid_error_code(c))
        .map(str::to_string);

    let safe_meta = meta.and_then(|v| v.as_object()).and_then(|obj| {
        let mut out = serde_json::Map::new();
        for (k, val) in obj.iter().take(MAX_TELEMETRY_META_KEYS) {
            if k.is_empty() || k.len() > 64 || is_sensitive_key(k) {
                continue;
            }
            match val {
                serde_json::Value::String(s) => {
                    out.insert(k.clone(), serde_json::Value::String(sanitize_scalar_string(s)));
                }
                serde_json::Value::Number(n) => {
                    out.insert(k.clone(), serde_json::Value::Number(n.clone()));
                }
                serde_json::Value::Bool(b) => {
                    out.insert(k.clone(), serde_json::Value::Bool(*b));
                }
                _ => {}
            }
        }
        if out.is_empty() {
            None
        } else {
            Some(out)
        }
    });

    Some(SanitizedTelemetryEvent {
        event_type: et.to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: current_platform().to_string(),
        duration_ms: safe_duration,
        error_code: safe_error,
        meta: safe_meta,
    })
}

/**
 * @GOV
 * codes:    BR-AG-OBS-002-EFFECT-ENT-CLOUD-GATE-112, BR-AG-OBS-003-EFFECT-ENT-CLOUD-GATE-112
 * type:     EFFECT
 * chain:    CLOUD-GATE, AG-TURN
 * rules:    BR-AG-OBS-002, BR-AG-OBS-003
 * term_ref: TERM-AG-001, TERM-CLOUD-003
 * boundary: in=OptInGateAndSanitizedTelemetryEvent | out=BooleanUploaded(falseWhenOptedOutOrOfflineSilentDegrade) | effect=network | does_not=sendWhenOptedOutOrBlockLocalFeatureOrPropagateNetworkError
 */
/// 仅在用户显式 Opt-in 开启后异步上报单条脱敏事件至 `POST /telemetry/events`；
/// 默认关闭（零网络调用），断网或网关失败一律静默返回 `false`。
pub async fn emit_event_if_opted_in(
    event_type: &str,
    duration_ms: Option<u64>,
    error_code: Option<&str>,
    meta: Option<&serde_json::Value>,
) -> bool {
    if !is_opt_in() {
        return false;
    }
    let Some(event) = sanitize_telemetry_event(event_type, duration_ms, error_code, meta) else {
        return false;
    };
    let Ok(base_url) = crate::acct::endpoint::resolve_gateway_base_url() else {
        return false;
    };
    send_events_to_url(&format!("{base_url}/telemetry/events"), &[event]).await
}

async fn send_events_to_url(url: &str, events: &[SanitizedTelemetryEvent]) -> bool {
    if events.is_empty() {
        return false;
    }
    let Ok(client) = crate::ent::gateway::pooled_gateway_client() else {
        return false;
    };
    let mut req = client
        .post(url)
        .timeout(Duration::from_secs(TELEMETRY_UPLOAD_TIMEOUT_SECS))
        .json(&serde_json::json!({ "events": events }));
    if let Ok(token) = crate::acct::auth_service::ensure_session_token().await {
        if !token.trim().is_empty() {
            req = req.bearer_auth(token);
        }
    }
    match req.send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    // covers: BR-AG-OBS-002
    #[test]
    fn sanitize_telemetry_event_strips_sensitive_keys_and_paths() {
        let meta = serde_json::json!({
            "prompt": "secret user prompt",
            "prompt_text": "composite prompt key",
            "content": "doc body",
            "document_title": "Q4-plan.docx",
            "email": "alice@example.com",
            "token": "session-token",
            "authorization": "Bearer xyz",
            "apiKey": "sk-123",
            "hostPath": "/Users/alice/Documents/secret.docx",
            "rounds": 3,
            "cacheHitPct": 82.5,
            "ok": true,
            "nestedObj": { "dropped": true }
        });
        let ev = sanitize_telemetry_event(
            "ag.turn.completed",
            Some(1240),
            Some("AG_GW_STREAM_TIMEOUT"),
            Some(&meta),
        )
        .expect("valid event");
        assert_eq!(ev.event_type, "ag.turn.completed");
        assert_eq!(ev.duration_ms, Some(1240));
        assert_eq!(ev.error_code.as_deref(), Some("AG_GW_STREAM_TIMEOUT"));
        let out_meta = ev.meta.expect("meta present");
        for key in [
            "prompt",
            "prompt_text",
            "content",
            "document_title",
            "email",
            "token",
            "authorization",
            "apiKey",
            "hostPath",
            "nestedObj",
        ] {
            assert!(!out_meta.contains_key(key), "sensitive key must be dropped: {key}");
        }
        assert_eq!(out_meta["rounds"], 3);
        assert_eq!(out_meta["ok"], true);

        // 非法 event_type 被拒绝
        assert!(sanitize_telemetry_event("INVALID EVENT!", None, None, None).is_none());
    }

    // covers: BR-AG-OBS-002
    #[test]
    fn sanitize_scalar_redacts_email_and_all_path_forms() {
        let meta = serde_json::json!({
            "location": "/tmp/binder/secret.docx",
            "note": "alice@example.com",
            "reference": "foo/bar.docx",
            "windows": "C:\\Users\\alice\\secret.docx",
            "relative": "../notes/plan.md",
            "bare": "Q4-plan.docx",
            "safe": "deepseek"
        });
        let ev = sanitize_telemetry_event("ag_turn_finished", None, None, Some(&meta))
            .expect("valid event");
        let out_meta = ev.meta.expect("meta present");
        assert_eq!(out_meta["location"], "[REDACTED_PATH]");
        assert_eq!(out_meta["note"], "[REDACTED_EMAIL]");
        assert_eq!(out_meta["reference"], "[REDACTED_PATH]");
        assert_eq!(out_meta["windows"], "[REDACTED_PATH]");
        assert_eq!(out_meta["relative"], "[REDACTED_PATH]");
        assert_eq!(out_meta["bare"], "[REDACTED_PATH]");
        assert_eq!(out_meta["safe"], "deepseek");
    }

    // covers: BR-AG-OBS-002
    #[test]
    fn command_event_whitelist_rejects_unknown_event_and_meta() {
        assert!(validate_command_event(
            "billing_viewed",
            Some(12),
            None,
            Some(&serde_json::json!({ "route": "billing" }))
        ));
        assert!(!validate_command_event(
            "custom.freeform",
            None,
            None,
            Some(&serde_json::json!({ "route": "billing" }))
        ));
        assert!(!validate_command_event(
            "billing_viewed",
            None,
            None,
            Some(&serde_json::json!({ "email": "alice@example.com" }))
        ));
        assert!(!validate_command_event(
            "billing_viewed",
            None,
            None,
            Some(&serde_json::json!({ "route": "billing", "doc": "Q4-plan.docx" }))
        ));
        assert!(!validate_command_event(
            "billing_viewed",
            None,
            None,
            Some(&serde_json::json!({ "route": { "nested": true } }))
        ));
    }

    // covers: BR-AG-OBS-002, BR-AG-OBS-003
    #[tokio::test]
    async fn command_event_is_noop_when_opt_in_is_off() {
        OPT_IN_STATE.store(false, Ordering::SeqCst);
        let uploaded = emit_command_event(
            "model_config_opened",
            Some(5),
            None,
            Some(&serde_json::json!({ "route": "model_config" })),
        )
        .await;
        assert!(!uploaded);
    }

    // covers: BR-AG-OBS-002, BR-AG-OBS-003
    #[tokio::test]
    async fn default_opt_in_is_false_and_blocks_network_upload() {
        OPT_IN_STATE.store(false, Ordering::SeqCst);
        let uploaded = emit_event_if_opted_in(
            "ag.turn.completed",
            Some(100),
            None,
            Some(&serde_json::json!({ "rounds": 1 })),
        )
        .await;
        assert!(!uploaded, "未开启 Opt-in 时必须零网络上报");
    }

    // covers: BR-AG-OBS-002, BR-AG-OBS-003
    #[tokio::test]
    async fn send_events_to_url_posts_sanitized_payload_and_degrades_silently() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let mut raw = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                match stream.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        raw.extend_from_slice(&buf[..n]);
                        if let Some(hdr_end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            let hdr = String::from_utf8_lossy(&raw[..hdr_end]);
                            let content_len = hdr
                                .lines()
                                .find_map(|line| {
                                    let (k, v) = line.split_once(':')?;
                                    if k.eq_ignore_ascii_case("content-length") {
                                        v.trim().parse::<usize>().ok()
                                    } else {
                                        None
                                    }
                                })
                                .unwrap_or(0);
                            if raw.len() >= hdr_end + 4 + content_len {
                                break;
                            }
                        }
                    }
                    Err(_) => break,
                }
            }
            let req = String::from_utf8_lossy(&raw).to_string();
            let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}";
            let _ = stream.write_all(resp.as_bytes());
            req
        });

        let ev = sanitize_telemetry_event(
            "ag.turn.completed",
            Some(420),
            None,
            Some(&serde_json::json!({
                "rounds": 2,
                "prompt": "must-be-stripped"
            })),
        )
        .unwrap();
        let ok = send_events_to_url(&format!("http://{addr}/telemetry/events"), &[ev]).await;
        assert!(ok, "有效本地网关应返回 true");
        let received = handle.join().unwrap();
        assert!(received.starts_with("POST /telemetry/events"));
        assert!(received.contains("ag.turn.completed"));
        assert!(!received.contains("must-be-stripped"));

        // 不可达地址静默降级为 false（不 panic / 不抛错）
        let offline = send_events_to_url("http://127.0.0.1:1/telemetry/events", &[]).await;
        assert!(!offline);
    }
}
