//! 全栈双轨观测与开发/评测日志落盘基础设施（BR-AG-OBS-002 / BR-AG-OBS-003）。
//!
//! 双轨结构化日志：
//! - Track A (`trace.jsonl`)：前后端与离屏窗口统一时间线、状态迁移、耗时、预算、动作策略、诊断与错误摘要；
//!   单行 JSON（schemaVersion = 2），带全局单调 `seq`、`spanId`/`parentSpanId`、`durationMs` 与强制脱敏过滤。
//!   在 `debug_assertions`、`test` 或显式隔离压测特性 `eval-trace` 下生效；正式签名 DMG 默认关闭。
//! - Track B (`model-io.jsonl`)：仅在 `debug_assertions` / `test` 且显式开启 `BINDER_MODEL_IO_AUDIT` / `BINDER_PROMPT_AUDIT`
//!   时于本地 `0o600` 权限写入完整 Prompt 与归一化模型 I/O，**编译期严格禁止进入任何 Release 构建（含 `eval-trace`）**；
//!   Track A 仅通过 `payloadRef` 引用 Track B，避免重复打印与终端截断。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    cell::RefCell,
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Debug, Clone, Default)]
struct ActiveTraceContext {
    trace_id: Option<String>,
    session_id: Option<String>,
    round_index: Option<usize>,
}

tokio::task_local! {
    static ACTIVE_TRACE_CTX: RefCell<ActiveTraceContext>;
}

/// 绑定当前异步任务的默认 `trace_id` / `session_id` 上下文；
/// 下游纯函数埋点传入 `None` 时由 `emit_v2` / `SpanGuard` 自动回填，避免 `traceId: null` 孤儿事件。
pub async fn with_active_trace<F>(trace_id: String, session_id: String, fut: F) -> F::Output
where
    F: std::future::Future,
{
    let initial = RefCell::new(ActiveTraceContext {
        trace_id: Some(trace_id),
        session_id: Some(session_id),
        round_index: None,
    });
    ACTIVE_TRACE_CTX.scope(initial, fut).await
}

/// 更新当前活跃回合的模型轮次编号（供下游无显式 `round_index` 的埋点回填）。
pub fn set_active_round(round_index: Option<usize>) {
    let _ = ACTIVE_TRACE_CTX.try_with(|ctx| {
        ctx.borrow_mut().round_index = round_index;
    });
}

fn current_active_context() -> ActiveTraceContext {
    ACTIVE_TRACE_CTX
        .try_with(|ctx| ctx.borrow().clone())
        .unwrap_or_default()
}

pub const DEV_LOG_SCHEMA_VERSION: u8 = 2;
pub const RING_BUFFER_CAPACITY: usize = 2_000;
pub const MAX_LOG_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ROTATED_FILES: usize = 2;
const MAX_META_DEPTH: usize = 4;
const MAX_META_OBJECT_KEYS: usize = 32;
const MAX_META_ARRAY_ITEMS: usize = 32;
const MAX_META_STRING_CHARS: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminalLogMode {
    Off,
    Summary,
    Trace,
}

impl TerminalLogMode {
    fn from_env() -> Self {
        if let Ok(raw) = std::env::var("BINDER_DEV_LOG") {
            match raw.trim().to_ascii_lowercase().as_str() {
                "off" | "0" | "false" | "none" => return Self::Off,
                "trace" | "verbose" | "json" | "full" => return Self::Trace,
                "summary" | "1" | "true" | "on" => return Self::Summary,
                _ => {}
            }
        }
        if cfg!(test) {
            Self::Off
        } else if cfg!(debug_assertions) {
            Self::Summary
        } else {
            Self::Off
        }
    }
}

/// Track A（无正文 `trace.jsonl`）编译期门控：允许 `debug_assertions`、`test` 或隔离压测特征 `eval-trace`。
/**
 * @GOV
 * codes:    BR-AG-OBS-002-GUARD-AG-AG-TURN-104
 * type:     GUARD
 * chain:    AG-TURN, AG-ACTION-ENGINE, AG-ASSIST
 * rules:    BR-AG-OBS-002
 * term_ref: TERM-AG-001, TERM-CLOUD-003
 * boundary: in=CompileTimeBuildProfileAndTraceMetaValue | out=boolean（true 当构建模式属于 debug_assertions/test/eval-trace 允许 Track A，Track B 严格排除 Release，且元数据经敏感键与宿主机路径脱敏过滤）
 */
pub const fn track_a_enabled() -> bool {
    cfg!(any(debug_assertions, test, feature = "eval-trace"))
}

/// Track B（本地完整 Prompt/模型 I/O `model-io.jsonl`）编译期硬门控：
/// 仅限 `debug_assertions` / `test`，绝不随 `eval-trace` 或任何 Release 构建编译启用。
pub const fn track_b_enabled() -> bool {
    cfg!(any(debug_assertions, test))
}

fn is_sensitive_meta_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "prompt"
            | "content"
            | "messages"
            | "text"
            | "response"
            | "body"
            | "payload"
            | "preview"
            | "partialargumentpreviews"
            | "token"
            | "sessiontoken"
            | "session_token"
            | "apikey"
            | "api_key"
            | "authorization"
            | "password"
            | "secret"
            | "envelope"
    ) {
        return true;
    }
    if lower.contains("api_key")
        || lower.contains("apikey")
        || lower.contains("authorization")
        || lower.contains("password")
        || lower.contains("secret")
        || lower.contains("session_token")
        || lower.contains("sessiontoken")
        || lower.contains("envelope")
    {
        return true;
    }
    const FORBIDDEN_SUFFIXES: &[&str] = &[
        "_text",
        "_content",
        "_body",
        "_html",
        "_markdown",
        "_prompt",
        "_message",
        "_token",
        "_secret",
        "_key",
    ];
    FORBIDDEN_SUFFIXES.iter().any(|suffix| lower.ends_with(suffix))
}

fn looks_like_host_abs_path(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.starts_with("/Users/")
        || trimmed.starts_with("/home/")
        || trimmed.starts_with("/private/")
        || trimmed.starts_with("/var/")
        || trimmed.starts_with("/etc/")
        || trimmed.starts_with("/Library/")
    {
        return true;
    }
    let bytes = trimmed.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

fn sanitize_string_value(raw: &str) -> String {
    if looks_like_host_abs_path(raw) {
        return "<redacted_host_path>".to_string();
    }
    raw.chars()
        .take(MAX_META_STRING_CHARS)
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect()
}

/// Track A 元数据强制脱敏过滤器（BR-AG-OBS-002）：
/// 递归剔除正文/密钥/令牌敏感键与本机绝对路径，限制深度、键数与字符串长度。
pub fn sanitize_meta_value(value: &serde_json::Value) -> serde_json::Value {
    sanitize_meta_depth(value, 0)
}

fn sanitize_meta_depth(value: &serde_json::Value, depth: usize) -> serde_json::Value {
    match value {
        serde_json::Value::Null | serde_json::Value::Bool(_) | serde_json::Value::Number(_) => {
            value.clone()
        }
        serde_json::Value::String(s) => serde_json::Value::String(sanitize_string_value(s)),
        serde_json::Value::Array(items) => {
            if depth >= MAX_META_DEPTH {
                return serde_json::Value::Array(Vec::new());
            }
            serde_json::Value::Array(
                items
                    .iter()
                    .take(MAX_META_ARRAY_ITEMS)
                    .map(|item| sanitize_meta_depth(item, depth + 1))
                    .collect(),
            )
        }
        serde_json::Value::Object(map) => {
            if depth >= MAX_META_DEPTH {
                return serde_json::Value::Object(serde_json::Map::new());
            }
            let mut out = serde_json::Map::new();
            for (k, v) in map.iter().take(MAX_META_OBJECT_KEYS) {
                if k.is_empty() || k.len() > 64 || is_sensitive_meta_key(k) {
                    continue;
                }
                out.insert(k.clone(), sanitize_meta_depth(v, depth + 1));
            }
            serde_json::Value::Object(out)
        }
    }
}

/// 脱敏工作区标识：取规范路径 SHA-256 前 12 位十六进制，绝不输出本机绝对目录。
pub fn workspace_hash(ws_root: &Path) -> String {
    let normalized = ws_root.to_string_lossy();
    let digest = format!("{:x}", Sha256::digest(normalized.as_bytes()));
    digest.chars().take(12).collect()
}

/// 读取当前评测运行上下文（`BINDER_EVAL_RUN_ID` / `BINDER_EVAL_CASE_ID`），过滤非法字符。
pub fn eval_run_context() -> (Option<String>, Option<String>) {
    let clean = |var: &str| {
        std::env::var(var).ok().and_then(|raw| {
            let trimmed = raw.trim();
            if !trimmed.is_empty()
                && trimmed.len() <= 96
                && trimmed
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
            {
                Some(trimmed.to_string())
            } else {
                None
            }
        })
    };
    (clean("BINDER_EVAL_RUN_ID"), clean("BINDER_EVAL_CASE_ID"))
}

pub fn new_span_id() -> String {
    let raw = uuid::Uuid::new_v4().simple().to_string();
    format!("sp_{}", &raw[..8])
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PayloadRef {
    pub file: String,
    pub record_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub byte_len: Option<usize>,
}

fn default_schema_version() -> u8 {
    DEV_LOG_SCHEMA_VERSION
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevLogEnvelope {
    #[serde(default = "default_schema_version")]
    pub schema_version: u8,
    pub seq: u64,
    pub ts_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fe_ts_ms: Option<u64>,
    pub source: String,
    pub layer: String,
    pub level: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trace_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_span_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round_index: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attempt: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eval_run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eval_case_id: Option<String>,
    pub event: String,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_ref: Option<PayloadRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<serde_json::Value>,
}

/// v2 可选关联与诊断上下文（全字段默认 `None`，供 `emit_v2` 与 `SpanGuard` 使用）。
#[derive(Debug, Clone, Default)]
pub struct EmitExtras {
    pub fe_ts_ms: Option<u64>,
    pub status: Option<String>,
    pub workspace_hash: Option<String>,
    pub span_id: Option<String>,
    pub parent_span_id: Option<String>,
    pub attempt: Option<u32>,
    pub duration_ms: Option<u64>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeDevLogInput {
    #[serde(default)]
    pub source: Option<String>,
    pub layer: String,
    pub level: String,
    #[serde(default)]
    pub fe_ts_ms: Option<u64>,
    #[serde(default)]
    pub status: Option<String>,
    pub trace_id: Option<String>,
    pub session_id: Option<String>,
    #[serde(default)]
    pub workspace_hash: Option<String>,
    #[serde(default)]
    pub span_id: Option<String>,
    #[serde(default)]
    pub parent_span_id: Option<String>,
    pub round_index: Option<usize>,
    #[serde(default)]
    pub attempt: Option<u32>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub error_code: Option<String>,
    pub event: String,
    pub summary: String,
    pub meta: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevLogSnapshot {
    pub run_dir: String,
    pub trace_path: String,
    pub model_io_path: String,
    pub entries: Vec<DevLogEnvelope>,
}

struct SinkState {
    next_seq: u64,
    run_dir: PathBuf,
    trace_path: PathBuf,
    model_io_path: PathBuf,
    trace_writer: Option<BufWriter<File>>,
    model_io_writer: Option<BufWriter<File>>,
    trace_bytes_written: u64,
    model_io_bytes_written: u64,
    max_file_bytes: u64,
    ring_capacity: usize,
    ring: VecDeque<DevLogEnvelope>,
}

struct DevLogSink {
    mode: TerminalLogMode,
    state: Mutex<SinkState>,
}

static SINK: OnceLock<DevLogSink> = OnceLock::new();
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

pub fn attach_app_handle(app: &tauri::AppHandle) {
    let _ = APP_HANDLE.set(app.clone());
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn base_log_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("BINDER_DEV_LOG_DIR") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    std::env::temp_dir().join("binder-dev-logs")
}

fn open_append_file(path: &Path) -> std::io::Result<BufWriter<File>> {
    let mut options = OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    Ok(BufWriter::new(file))
}

fn rotated_path(path: &Path, index: usize) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(format!(".{index}"));
    PathBuf::from(os)
}

fn rotate_file_if_needed(
    path: &Path,
    writer: &mut Option<BufWriter<File>>,
    written_bytes: &mut u64,
    incoming_bytes: u64,
    max_file_bytes: u64,
) {
    if max_file_bytes == 0 || *written_bytes + incoming_bytes <= max_file_bytes {
        return;
    }
    if let Some(mut w) = writer.take() {
        let _ = w.flush();
    }
    // 逆序轮转：path.1 -> path.2，path -> path.1（最多保留 MAX_ROTATED_FILES 份历史文件）
    for idx in (1..=MAX_ROTATED_FILES).rev() {
        let dst = rotated_path(path, idx);
        if idx == MAX_ROTATED_FILES {
            let _ = fs::remove_file(&dst);
        }
        let src = if idx == 1 {
            path.to_path_buf()
        } else {
            rotated_path(path, idx - 1)
        };
        if src.exists() {
            let _ = fs::rename(&src, &dst);
        }
    }
    *written_bytes = 0;
    *writer = open_append_file(path).ok();
}

/// 判断当前进程是否属于测试运行器或显式禁止更新 `latest` 软链。
/// 注意：Cargo 集成测试（`src-tauri/tests/*.rs`）链接 `binder_lib` 时库内 `cfg!(test)` 为 `false`，
/// 必须额外识别测试可执行文件路径（`target/<profile>/deps/...`）与 Cargo 测试环境变量，防止 `cargo test` 污染桌面端 `latest` 软链。
fn should_skip_latest_symlink(eval_run_id: Option<&str>) -> bool {
    if cfg!(test) || eval_run_id.is_some() {
        return true;
    }
    if std::env::var_os("CARGO_TARGET_TMPDIR").is_some()
        || std::env::var_os("RUST_TEST_THREADS").is_some()
    {
        return true;
    }
    if matches!(
        std::env::var("BINDER_DEV_LOG_NO_LATEST")
            .ok()
            .as_deref()
            .map(str::trim),
        Some("1" | "true" | "yes" | "on")
    ) {
        return true;
    }
    if let Ok(exe) = std::env::current_exe() {
        if is_cargo_test_exe_path(&exe) {
            return true;
        }
    }
    false
}

fn is_cargo_test_exe_path(path: &Path) -> bool {
    let normalized = path.to_string_lossy().replace('\\', "/");
    normalized.contains("/target/debug/deps/")
        || normalized.contains("/target/release/deps/")
        || normalized.contains("/target/llvm-cov-target/")
}

#[cfg(unix)]
fn update_latest_symlink(base_dir: &Path, run_dir: &Path) {
    let latest = base_dir.join("latest");
    let _ = fs::remove_file(&latest);
    let _ = std::os::unix::fs::symlink(run_dir, &latest);
}

#[cfg(not(unix))]
fn update_latest_symlink(_base_dir: &Path, _run_dir: &Path) {}

impl DevLogSink {
    fn new(base_dir: &Path, mode: TerminalLogMode) -> Self {
        Self::new_with_limits(base_dir, mode, MAX_LOG_FILE_BYTES, RING_BUFFER_CAPACITY)
    }

    fn new_with_limits(
        base_dir: &Path,
        mode: TerminalLogMode,
        max_file_bytes: u64,
        ring_capacity: usize,
    ) -> Self {
        let (eval_run_id, eval_case_id) = eval_run_context();
        let run_dir = match (eval_run_id.as_deref(), eval_case_id.as_deref()) {
            (Some(run_id), Some(case_id)) => base_dir.join(run_id).join(case_id),
            (Some(run_id), None) => base_dir.join(run_id),
            _ => base_dir.join(format!("{}-{}", std::process::id(), now_ms())),
        };
        let _ = fs::create_dir_all(&run_dir);
        if !should_skip_latest_symlink(eval_run_id.as_deref()) {
            update_latest_symlink(base_dir, &run_dir);
        }
        let trace_path = run_dir.join("trace.jsonl");
        let model_io_path = run_dir.join("model-io.jsonl");
        let trace_bytes_written = fs::metadata(&trace_path).map(|m| m.len()).unwrap_or(0);
        let model_io_bytes_written = fs::metadata(&model_io_path).map(|m| m.len()).unwrap_or(0);
        let trace_writer = open_append_file(&trace_path).ok();
        let model_io_writer = None;
        Self {
            mode,
            state: Mutex::new(SinkState {
                next_seq: 1,
                run_dir,
                trace_path,
                model_io_path,
                trace_writer,
                model_io_writer,
                trace_bytes_written,
                model_io_bytes_written,
                max_file_bytes,
                ring_capacity: ring_capacity.max(1),
                ring: VecDeque::with_capacity(ring_capacity.min(RING_BUFFER_CAPACITY)),
            }),
        }
    }

    /**
     * @GOV
     * codes:    BR-AG-OBS-002-EFFECT-AG-AG-TURN-105, BR-AG-OBS-003-EFFECT-AG-AG-TURN-105
     * type:     EFFECT
     * chain:    AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH
     * rules:    BR-AG-OBS-002, BR-AG-OBS-003
     * term_ref: TERM-AG-001, TERM-AG-002, TERM-AG-022
     * boundary: in=DevLogEnvelopeFieldsAndOptionalSanitizedMeta | out=MonotonicRotatedTraceJsonlRecordAndRingSnapshot | effect=memory | does_not=mutateBusinessStateOrPropagateIoErrorOrWriteUnsanitizedSecrets
     */
    #[allow(clippy::too_many_arguments)]
    fn emit_envelope(
        &self,
        source: &str,
        layer: &str,
        level: &str,
        trace_id: Option<&str>,
        session_id: Option<&str>,
        round_index: Option<usize>,
        event: &str,
        summary: &str,
        payload_ref: Option<PayloadRef>,
        meta: Option<serde_json::Value>,
        extras: EmitExtras,
    ) -> DevLogEnvelope {
        let (eval_run_id, eval_case_id) = eval_run_context();
        let sanitized_meta = meta.as_ref().map(sanitize_meta_value);
        let sanitized_summary = sanitize_string_value(summary);
        let derived_status = extras.status.or_else(|| match level {
            "ERROR" => Some("error".to_string()),
            "WARN" => Some("warn".to_string()),
            _ => Some("ok".to_string()),
        });
        let mut envelope = DevLogEnvelope {
            schema_version: DEV_LOG_SCHEMA_VERSION,
            seq: 0,
            ts_ms: now_ms(),
            fe_ts_ms: extras.fe_ts_ms,
            source: source.to_string(),
            layer: layer.to_string(),
            level: level.to_string(),
            status: derived_status,
            trace_id: trace_id.map(str::to_string),
            session_id: session_id.map(str::to_string),
            workspace_hash: extras.workspace_hash,
            span_id: extras.span_id,
            parent_span_id: extras.parent_span_id,
            round_index,
            attempt: extras.attempt,
            duration_ms: extras.duration_ms,
            error_code: extras.error_code,
            eval_run_id,
            eval_case_id,
            event: event.to_string(),
            summary: sanitized_summary,
            payload_ref,
            meta: sanitized_meta,
        };

        // 零副作用降级：任何文件 I/O 或锁异常全部吞入降级，绝不中断业务回合（BR-AG-OBS-003）。
        // OBS F2：seq 分配与文件落盘同在 Mutex<SinkState> 持锁区间内，保证 trace.jsonl 行序与 seq 严格单调一致。
        if let Ok(mut guard) = self.state.lock() {
            let seq = guard.next_seq;
            guard.next_seq = guard.next_seq.saturating_add(1);
            envelope.seq = seq;
            envelope.ts_ms = now_ms();
            if let Ok(line) = serde_json::to_string(&envelope) {
                let incoming = (line.len() + 1) as u64;
                let trace_path = guard.trace_path.clone();
                let max_bytes = guard.max_file_bytes;
                let mut written = guard.trace_bytes_written;
                let mut writer = guard.trace_writer.take();
                rotate_file_if_needed(&trace_path, &mut writer, &mut written, incoming, max_bytes);
                if let Some(w) = writer.as_mut() {
                    if writeln!(w, "{line}").is_ok() && w.flush().is_ok() {
                        written = written.saturating_add(incoming);
                    }
                }
                guard.trace_writer = writer;
                guard.trace_bytes_written = written;
            }
            let cap = guard.ring_capacity;
            while guard.ring.len() >= cap {
                guard.ring.pop_front();
            }
            guard.ring.push_back(envelope.clone());
        }

        match self.mode {
            TerminalLogMode::Off => {}
            TerminalLogMode::Summary => {
                eprintln!("{}", format_terminal_summary(&envelope));
            }
            TerminalLogMode::Trace => {
                if let Ok(line) = serde_json::to_string(&envelope) {
                    eprintln!("[DEV-TRACE] {line}");
                }
            }
        }

        if track_a_enabled() && !cfg!(test) {
            if let Some(app) = APP_HANDLE.get() {
                use tauri::Emitter;
                let _ = app.emit("ag:dev-log", &envelope);
            }
        }

        envelope
    }

    fn emit_model_io(&self, record: &serde_json::Value) -> Option<PayloadRef> {
        if !track_b_enabled() {
            return None;
        }
        let mut envelope_record = record.clone();
        let record_id = uuid::Uuid::new_v4().to_string();
        if let Some(obj) = envelope_record.as_object_mut() {
            obj.entry("record_id")
                .or_insert_with(|| serde_json::json!(record_id));
            obj.entry("ts_ms").or_insert_with(|| serde_json::json!(now_ms()));
        }
        let serialized = serde_json::to_string(&envelope_record).ok()?;
        let byte_len = serialized.len();
        let incoming = (byte_len + 1) as u64;
        let sha256 = format!("{:x}", Sha256::digest(serialized.as_bytes()));

        let mut guard = self.state.lock().ok()?;
        let model_io_path = guard.model_io_path.clone();
        let max_bytes = guard.max_file_bytes;
        let mut written = guard.model_io_bytes_written;
        let mut writer = guard.model_io_writer.take();
        if writer.is_none() {
            writer = open_append_file(&model_io_path).ok();
        }
        rotate_file_if_needed(&model_io_path, &mut writer, &mut written, incoming, max_bytes);
        let write_ok = if let Some(w) = writer.as_mut() {
            writeln!(w, "{serialized}").is_ok() && w.flush().is_ok()
        } else {
            false
        };
        if write_ok {
            written = written.saturating_add(incoming);
        }
        guard.model_io_writer = writer;
        guard.model_io_bytes_written = written;
        if !write_ok {
            return None;
        }
        Some(PayloadRef {
            file: model_io_path.display().to_string(),
            record_id,
            sha256: Some(sha256),
            byte_len: Some(byte_len),
        })
    }

    fn snapshot(&self) -> DevLogSnapshot {
        match self.state.lock() {
            Ok(guard) => DevLogSnapshot {
                run_dir: guard.run_dir.display().to_string(),
                trace_path: guard.trace_path.display().to_string(),
                model_io_path: guard.model_io_path.display().to_string(),
                entries: guard.ring.iter().cloned().collect(),
            },
            Err(_) => DevLogSnapshot {
                run_dir: String::new(),
                trace_path: String::new(),
                model_io_path: String::new(),
                entries: Vec::new(),
            },
        }
    }
}

fn sink() -> &'static DevLogSink {
    SINK.get_or_init(|| DevLogSink::new(&base_log_dir(), TerminalLogMode::from_env()))
}

/// RAII 作用域耗时计时器：进入记录起始时间与 `span_id`，离开（`Drop` 或显式 `finish`）自动闭合写出 `durationMs`。
pub struct SpanGuard {
    layer: String,
    event: String,
    trace_id: Option<String>,
    session_id: Option<String>,
    workspace_hash: Option<String>,
    round_index: Option<usize>,
    attempt: Option<u32>,
    span_id: String,
    parent_span_id: Option<String>,
    level: String,
    status: String,
    error_code: Option<String>,
    summary: String,
    meta: Option<serde_json::Value>,
    started_at: Instant,
    finished: bool,
}

impl SpanGuard {
    pub fn span_id(&self) -> &str {
        &self.span_id
    }

    pub fn set_status(&mut self, level: &str, status: &str, summary: impl Into<String>) {
        self.level = level.to_string();
        self.status = status.to_string();
        self.summary = summary.into();
    }

    pub fn set_error(&mut self, error_code: impl Into<String>, summary: impl Into<String>) {
        self.level = "ERROR".to_string();
        self.status = "error".to_string();
        self.error_code = Some(error_code.into());
        self.summary = summary.into();
    }

    pub fn set_meta(&mut self, meta: serde_json::Value) {
        self.meta = Some(meta);
    }

    pub fn finish(mut self) {
        self.flush_now();
    }

    fn flush_now(&mut self) {
        if self.finished {
            return;
        }
        self.finished = true;
        if !track_a_enabled() {
            return;
        }
        let duration_ms = self.started_at.elapsed().as_millis().min(u64::MAX as u128) as u64;
        let active_ctx = current_active_context();
        let eff_trace_id = self.trace_id.as_deref().or(active_ctx.trace_id.as_deref());
        let eff_session_id = self
            .session_id
            .as_deref()
            .or(active_ctx.session_id.as_deref());
        let eff_round = self.round_index.or(active_ctx.round_index);
        let _ = sink().emit_envelope(
            "BE",
            &self.layer,
            &self.level,
            eff_trace_id,
            eff_session_id,
            eff_round,
            &self.event,
            &self.summary,
            None,
            self.meta.take(),
            EmitExtras {
                fe_ts_ms: None,
                status: Some(self.status.clone()),
                workspace_hash: self.workspace_hash.clone(),
                span_id: Some(self.span_id.clone()),
                parent_span_id: self.parent_span_id.clone(),
                attempt: self.attempt,
                duration_ms: Some(duration_ms),
                error_code: self.error_code.clone(),
            },
        );
    }
}

impl Drop for SpanGuard {
    fn drop(&mut self) {
        self.flush_now();
    }
}

#[allow(clippy::too_many_arguments)]
pub fn span(
    layer: &str,
    trace_id: Option<&str>,
    session_id: Option<&str>,
    parent_span_id: Option<&str>,
    round_index: Option<usize>,
    attempt: Option<u32>,
    event: &str,
    initial_summary: &str,
) -> SpanGuard {
    SpanGuard {
        layer: layer.to_string(),
        event: event.to_string(),
        trace_id: trace_id.map(str::to_string),
        session_id: session_id.map(str::to_string),
        workspace_hash: None,
        round_index,
        attempt,
        span_id: new_span_id(),
        parent_span_id: parent_span_id.map(str::to_string),
        level: "INFO".to_string(),
        status: "ok".to_string(),
        error_code: None,
        summary: initial_summary.to_string(),
        meta: None,
        started_at: Instant::now(),
        finished: false,
    }
}

pub fn format_terminal_summary(env: &DevLogEnvelope) -> String {
    let total_secs = env.ts_ms / 1000;
    let ms = env.ts_ms % 1000;
    let secs = total_secs % 60;
    let mins = (total_secs / 60) % 60;
    let hours = (total_secs / 3600) % 24;
    let trace_tag = env
        .trace_id
        .as_deref()
        .map(|id| {
            let short: String = id.chars().take(8).collect();
            format!("[t:{short}]")
        })
        .unwrap_or_default();
    let round_tag = env
        .round_index
        .map(|r| format!("[r{r}]"))
        .unwrap_or_default();
    let attempt_tag = env
        .attempt
        .filter(|a| *a > 1)
        .map(|a| format!("[a{a}]"))
        .unwrap_or_default();
    let level_tag = if env.level == "ERROR" || env.level == "WARN" {
        format!("[{}]", env.level)
    } else {
        String::new()
    };
    let duration_tag = env
        .duration_ms
        .map(|d| format!(" ({d}ms)"))
        .unwrap_or_default();
    format!(
        "[{hours:02}:{mins:02}:{secs:02}.{ms:03}][{}][#{}]{trace_tag}{round_tag}{attempt_tag}[{}]{level_tag} {} | {}{duration_tag}",
        env.source, env.seq, env.layer, env.event, env.summary
    )
}

#[allow(clippy::too_many_arguments)]
pub fn emit(
    layer: &str,
    level: &str,
    trace_id: Option<&str>,
    session_id: Option<&str>,
    round_index: Option<usize>,
    event: &str,
    summary: &str,
    payload_ref: Option<PayloadRef>,
    meta: Option<serde_json::Value>,
) {
    emit_v2(
        layer,
        level,
        trace_id,
        session_id,
        round_index,
        event,
        summary,
        payload_ref,
        meta,
        EmitExtras::default(),
    );
}

#[allow(clippy::too_many_arguments)]
pub fn emit_v2(
    layer: &str,
    level: &str,
    trace_id: Option<&str>,
    session_id: Option<&str>,
    round_index: Option<usize>,
    event: &str,
    summary: &str,
    payload_ref: Option<PayloadRef>,
    meta: Option<serde_json::Value>,
    extras: EmitExtras,
) {
    if !track_a_enabled() {
        return;
    }
    let active_ctx = current_active_context();
    let eff_trace_id = trace_id.or(active_ctx.trace_id.as_deref());
    let eff_session_id = session_id.or(active_ctx.session_id.as_deref());
    let eff_round = round_index.or(active_ctx.round_index);
    let _ = sink().emit_envelope(
        "BE",
        layer,
        level,
        eff_trace_id,
        eff_session_id,
        eff_round,
        event,
        summary,
        payload_ref,
        meta,
        extras,
    );
}

pub fn emit_model_io(record: &serde_json::Value) -> Option<PayloadRef> {
    if !track_b_enabled() {
        return None;
    }
    sink().emit_model_io(record)
}

pub fn snapshot() -> DevLogSnapshot {
    sink().snapshot()
}

#[tauri::command]
pub fn ag_dev_log_ingest(entries: Vec<FeDevLogInput>) -> usize {
    if !track_a_enabled() {
        return 0;
    }
    let s = sink();
    let mut count = 0;
    for item in entries {
        let source = match item.source.as_deref() {
            Some("OFFSCREEN") => "OFFSCREEN",
            _ => "FE",
        };
        s.emit_envelope(
            source,
            &item.layer,
            &item.level,
            item.trace_id.as_deref(),
            item.session_id.as_deref(),
            item.round_index,
            &item.event,
            &item.summary,
            None,
            item.meta,
            EmitExtras {
                fe_ts_ms: item.fe_ts_ms,
                status: item.status,
                workspace_hash: item.workspace_hash,
                span_id: item.span_id,
                parent_span_id: item.parent_span_id,
                attempt: item.attempt,
                duration_ms: item.duration_ms,
                error_code: item.error_code,
            },
        );
        count += 1;
    }
    count
}

#[tauri::command]
pub fn ag_dev_log_snapshot() -> DevLogSnapshot {
    snapshot()
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-OBS-002
    // covers: BR-AG-OBS-003
    #[test]
    fn sink_writes_dual_tracks_with_monotonic_seq_and_no_duplicates() {
        let temp_dir =
            std::env::temp_dir().join(format!("binder-dev-log-test-{}", uuid::Uuid::new_v4()));
        let test_sink = DevLogSink::new(&temp_dir, TerminalLogMode::Off);

        let payload_ref = test_sink
            .emit_model_io(&serde_json::json!({
                "turn_id": "turn-1",
                "phase": "outbound_request",
                "messages": [{"role": "user", "content": "hello"}],
            }))
            .expect("model-io write should succeed");

        let first = test_sink.emit_envelope(
            "BE",
            "AG_PROMPT",
            "INFO",
            Some("turn-1"),
            Some("sess-1"),
            Some(1),
            "prompt.assembled",
            "tokens=120",
            Some(payload_ref.clone()),
            None,
            EmitExtras::default(),
        );
        let second = test_sink.emit_envelope(
            "FE",
            "FE",
            "INFO",
            Some("turn-1"),
            Some("sess-1"),
            Some(1),
            "fe.channel_accepted",
            "type=done",
            None,
            None,
            EmitExtras {
                fe_ts_ms: Some(1_700_000_000_001),
                span_id: Some("sp_deadbeef".into()),
                ..EmitExtras::default()
            },
        );

        assert_eq!(first.schema_version, DEV_LOG_SCHEMA_VERSION);
        assert_eq!(first.seq, 1);
        assert_eq!(second.seq, 2);
        assert_eq!(second.fe_ts_ms, Some(1_700_000_000_001));
        assert_eq!(second.span_id.as_deref(), Some("sp_deadbeef"));

        let snap = test_sink.snapshot();
        assert_eq!(snap.entries.len(), 2);
        let trace_content = fs::read_to_string(&snap.trace_path).unwrap();
        let trace_lines: Vec<&str> = trace_content.lines().collect();
        assert_eq!(trace_lines.len(), 2);
        assert!(trace_lines[0].contains(&payload_ref.record_id));

        let io_content = fs::read_to_string(&snap.model_io_path).unwrap();
        assert_eq!(io_content.lines().count(), 1);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    // covers: BR-AG-OBS-002
    #[test]
    fn sanitize_meta_strips_secrets_content_and_host_abs_paths() {
        let raw = serde_json::json!({
            "prompt": "secret user prompt",
            "content": "document body",
            "apiKey": "sk-live-123",
            "authorization": "Bearer abc",
            "sessionToken": "tok-xyz",
            "doc_markdown": "# private",
            "nested": {
                "raw_prompt": "nested secret",
                "filePath": "/Users/alice/private/contract.docx",
                "cacheReadTokens": 17920
            },
            "hostDiagnosticsErrorCount": 2,
            "policyBranch": "direct_exec"
        });
        let cleaned = sanitize_meta_value(&raw);
        let obj = cleaned.as_object().expect("sanitized object");
        assert!(!obj.contains_key("prompt"));
        assert!(!obj.contains_key("content"));
        assert!(!obj.contains_key("apiKey"));
        assert!(!obj.contains_key("authorization"));
        assert!(!obj.contains_key("sessionToken"));
        assert!(!obj.contains_key("doc_markdown"));
        assert_eq!(obj["hostDiagnosticsErrorCount"], 2);
        assert_eq!(obj["policyBranch"], "direct_exec");
        let nested = obj["nested"].as_object().expect("nested object");
        assert!(!nested.contains_key("raw_prompt"));
        assert_eq!(nested["filePath"], "<redacted_host_path>");
        assert_eq!(nested["cacheReadTokens"], 17920);
        assert!(track_a_enabled());
        assert!(track_b_enabled());
    }

    // covers: BR-AG-OBS-003
    #[test]
    fn sink_rotates_trace_file_and_bounds_ring_buffer_without_panicking() {
        let temp_dir =
            std::env::temp_dir().join(format!("binder-dev-log-rot-{}", uuid::Uuid::new_v4()));
        let test_sink = DevLogSink::new_with_limits(&temp_dir, TerminalLogMode::Off, 400, 3);
        for i in 0..8 {
            test_sink.emit_envelope(
                "BE",
                "AG_DIAG",
                "INFO",
                Some("turn-rot"),
                Some("sess-rot"),
                Some(i),
                "diag.emitted",
                "format=docx errors=0 warnings=0",
                None,
                Some(serde_json::json!({"hostDiagnosticsErrorCount": 0})),
                EmitExtras {
                    duration_ms: Some(12),
                    ..EmitExtras::default()
                },
            );
        }
        let snap = test_sink.snapshot();
        assert_eq!(snap.entries.len(), 3);
        assert_eq!(snap.entries.first().unwrap().seq, 6);
        assert_eq!(snap.entries.last().unwrap().seq, 8);
        let trace_path = PathBuf::from(&snap.trace_path);
        assert!(rotated_path(&trace_path, 1).exists());
        let _ = fs::remove_dir_all(&temp_dir);
    }

    // covers: BR-AG-OBS-003
    #[test]
    fn terminal_summary_is_compact_and_single_line() {
        let env = DevLogEnvelope {
            schema_version: DEV_LOG_SCHEMA_VERSION,
            seq: 42,
            ts_ms: 3_661_025,
            fe_ts_ms: None,
            source: "BE".into(),
            layer: "AG_TOOL".into(),
            level: "WARN".into(),
            status: Some("warn".into()),
            trace_id: Some("12345678-abcd".into()),
            session_id: None,
            workspace_hash: None,
            span_id: None,
            parent_span_id: None,
            round_index: Some(2),
            attempt: Some(2),
            duration_ms: Some(35),
            error_code: None,
            eval_run_id: None,
            eval_case_id: None,
            event: "tool.rejected".into(),
            summary: "code=PAGE_CONTRACT".into(),
            payload_ref: None,
            meta: None,
        };
        let line = format_terminal_summary(&env);
        assert!(!line.contains('\n'));
        assert!(line.contains(
            "[BE][#42][t:12345678][r2][a2][AG_TOOL][WARN] tool.rejected | code=PAGE_CONTRACT (35ms)"
        ));
    }

    // covers: BR-AG-OBS-002
    #[test]
    fn workspace_hash_redacts_host_path_to_12_hex_chars() {
        let h = workspace_hash(Path::new("/Users/alice/Documents/secret-project"));
        assert_eq!(h.len(), 12);
        assert!(h.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(!h.contains("alice"));
    }

    // covers: BR-AG-OBS-003
    #[tokio::test]
    async fn active_trace_context_backfills_missing_trace_and_session_ids() {
        let unique_tid = format!("obs-fix-tid-{}", uuid::Uuid::new_v4());
        let unique_sid = format!("obs-fix-sid-{}", uuid::Uuid::new_v4());
        with_active_trace(unique_tid.clone(), unique_sid.clone(), async {
            set_active_round(Some(7));
            emit(
                "AG_CONTEXT",
                "INFO",
                None,
                None,
                None,
                "meter.anchored",
                "backfill test",
                None,
                None,
            );
        })
        .await;
        let snap = snapshot();
        let hit = snap
            .entries
            .iter()
            .rev()
            .find(|e| e.trace_id.as_deref() == Some(unique_tid.as_str()))
            .expect("backfilled entry should carry active trace_id");
        assert_eq!(hit.session_id.as_deref(), Some(unique_sid.as_str()));
        assert_eq!(hit.round_index, Some(7));
    }

    // covers: BR-AG-OBS-003
    #[test]
    fn cargo_test_binaries_never_overwrite_latest_symlink() {
        assert!(is_cargo_test_exe_path(Path::new(
            "/Users/dev/binder/src-tauri/target/debug/deps/sm_broadcast-15ccc49f"
        )));
        assert!(is_cargo_test_exe_path(Path::new(
            "/Users/dev/binder/src-tauri/target/release/deps/core_chain-deadbeef"
        )));
        assert!(!is_cargo_test_exe_path(Path::new(
            "/Applications/Binder.app/Contents/MacOS/Binder"
        )));
        assert!(should_skip_latest_symlink(None));
    }

    // covers: BR-AG-OBS-002, BR-AG-OBS-003
    #[test]
    fn concurrent_emits_keep_trace_jsonl_and_ring_seq_strictly_monotonic() {
        use std::sync::Arc;
        let temp_dir =
            std::env::temp_dir().join(format!("binder-dev-log-conc-{}", uuid::Uuid::new_v4()));
        let sink = Arc::new(DevLogSink::new_with_limits(
            &temp_dir,
            TerminalLogMode::Off,
            MAX_LOG_FILE_BYTES,
            1_000,
        ));
        let threads = 8usize;
        let per_thread = 40usize;
        let handles: Vec<_> = (0..threads)
            .map(|t| {
                let s = Arc::clone(&sink);
                std::thread::spawn(move || {
                    for i in 0..per_thread {
                        s.emit_envelope(
                            "BE",
                            "AG_TOOL",
                            "INFO",
                            Some("turn-conc"),
                            Some("sess-conc"),
                            Some(i),
                            "tool.lifecycle",
                            &format!("thread={t} iter={i}"),
                            None,
                            None,
                            EmitExtras::default(),
                        );
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let expected_total = (threads * per_thread) as u64;
        let snap = sink.snapshot();
        assert_eq!(snap.entries.len() as u64, expected_total);
        for (idx, entry) in snap.entries.iter().enumerate() {
            assert_eq!(entry.seq, (idx as u64) + 1, "ring seq 必须严格单调递增");
        }
        let content = fs::read_to_string(&snap.trace_path).unwrap();
        let file_seqs: Vec<u64> = content
            .lines()
            .map(|line| {
                let v: serde_json::Value = serde_json::from_str(line).unwrap();
                v["seq"].as_u64().unwrap()
            })
            .collect();
        assert_eq!(file_seqs.len() as u64, expected_total);
        for (idx, seq) in file_seqs.iter().enumerate() {
            assert_eq!(
                *seq,
                (idx as u64) + 1,
                "trace.jsonl 行序与 seq 必须严格单调一致（0 乱序、0 缺口）"
            );
        }
        let _ = fs::remove_dir_all(&temp_dir);
    }
}
