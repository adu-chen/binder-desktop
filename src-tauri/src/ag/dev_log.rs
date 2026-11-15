//! @GOV-EXEMPT: 开发期只读观测与日志落盘基础设施（仅 debug_assertions 生效），不参与业务状态裁决与生产持久化。
//!
//! 双轨结构化开发日志：
//! - Track A (`trace.jsonl`)：前后端统一时间线、状态迁移、耗时、预算、工具与错误摘要；单行 JSON，带全局单调 `seq`。
//! - Track B (`model-io.jsonl`)：显式开启 `BINDER_MODEL_IO_AUDIT` / `BINDER_PROMPT_AUDIT` 时写入完整 Prompt 与模型原始 I/O；
//!   Track A 仅通过 `payload_ref` 引用 Track B，避免重复打印与终端 64 KiB 截断。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::{SystemTime, UNIX_EPOCH},
};

const RING_BUFFER_CAPACITY: usize = 500;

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevLogEnvelope {
    pub seq: u64,
    pub ts_ms: u64,
    pub source: String,
    pub layer: String,
    pub level: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub round_index: Option<usize>,
    pub event: String,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload_ref: Option<PayloadRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeDevLogInput {
    pub layer: String,
    pub level: String,
    pub trace_id: Option<String>,
    pub session_id: Option<String>,
    pub round_index: Option<usize>,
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
    run_dir: PathBuf,
    trace_path: PathBuf,
    model_io_path: PathBuf,
    trace_writer: Option<BufWriter<File>>,
    model_io_writer: Option<BufWriter<File>>,
    ring: VecDeque<DevLogEnvelope>,
}

struct DevLogSink {
    seq: AtomicU64,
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
        let run_dir = base_dir.join(format!("{}-{}", std::process::id(), now_ms()));
        let _ = fs::create_dir_all(&run_dir);
        if !cfg!(test) {
            update_latest_symlink(base_dir, &run_dir);
        }
        let trace_path = run_dir.join("trace.jsonl");
        let model_io_path = run_dir.join("model-io.jsonl");
        let trace_writer = open_append_file(&trace_path).ok();
        let model_io_writer = None;
        Self {
            seq: AtomicU64::new(1),
            mode,
            state: Mutex::new(SinkState {
                run_dir,
                trace_path,
                model_io_path,
                trace_writer,
                model_io_writer,
                ring: VecDeque::with_capacity(RING_BUFFER_CAPACITY),
            }),
        }
    }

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
    ) -> DevLogEnvelope {
        let seq = self.seq.fetch_add(1, Ordering::Relaxed);
        let envelope = DevLogEnvelope {
            seq,
            ts_ms: now_ms(),
            source: source.to_string(),
            layer: layer.to_string(),
            level: level.to_string(),
            trace_id: trace_id.map(str::to_string),
            session_id: session_id.map(str::to_string),
            round_index,
            event: event.to_string(),
            summary: summary.to_string(),
            payload_ref,
            meta,
        };

        if let Ok(mut guard) = self.state.lock() {
            if let Some(writer) = guard.trace_writer.as_mut() {
                if let Ok(line) = serde_json::to_string(&envelope) {
                    let _ = writeln!(writer, "{line}");
                    let _ = writer.flush();
                }
            }
            if guard.ring.len() >= RING_BUFFER_CAPACITY {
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

        if cfg!(debug_assertions) && !cfg!(test) {
            if let Some(app) = APP_HANDLE.get() {
                use tauri::Emitter;
                let _ = app.emit("ag:dev-log", &envelope);
            }
        }

        envelope
    }

    fn emit_model_io(&self, record: &serde_json::Value) -> Option<PayloadRef> {
        let mut envelope_record = record.clone();
        let record_id = uuid::Uuid::new_v4().to_string();
        if let Some(obj) = envelope_record.as_object_mut() {
            obj.entry("record_id").or_insert_with(|| serde_json::json!(record_id));
            obj.entry("ts_ms").or_insert_with(|| serde_json::json!(now_ms()));
        }
        let serialized = serde_json::to_string(&envelope_record).ok()?;
        let byte_len = serialized.len();
        let sha256 = format!("{:x}", Sha256::digest(serialized.as_bytes()));

        let mut guard = self.state.lock().ok()?;
        if guard.model_io_writer.is_none() {
            guard.model_io_writer = open_append_file(&guard.model_io_path).ok();
        }
        let writer = guard.model_io_writer.as_mut()?;
        writeln!(writer, "{serialized}").ok()?;
        writer.flush().ok()?;
        Some(PayloadRef {
            file: guard.model_io_path.display().to_string(),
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
    let level_tag = if env.level == "ERROR" || env.level == "WARN" {
        format!("[{}]", env.level)
    } else {
        String::new()
    };
    format!(
        "[{hours:02}:{mins:02}:{secs:02}.{ms:03}][{}][#{}]{trace_tag}{round_tag}[{}]{level_tag} {} | {}",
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
    if !cfg!(debug_assertions) && !cfg!(test) {
        return;
    }
    let _ = sink().emit_envelope(
        "BE",
        layer,
        level,
        trace_id,
        session_id,
        round_index,
        event,
        summary,
        payload_ref,
        meta,
    );
}

pub fn emit_model_io(record: &serde_json::Value) -> Option<PayloadRef> {
    if !cfg!(debug_assertions) && !cfg!(test) {
        return None;
    }
    sink().emit_model_io(record)
}

pub fn snapshot() -> DevLogSnapshot {
    sink().snapshot()
}

#[tauri::command]
pub fn ag_dev_log_ingest(entries: Vec<FeDevLogInput>) -> usize {
    if !cfg!(debug_assertions) {
        return 0;
    }
    let s = sink();
    let mut count = 0;
    for item in entries {
        s.emit_envelope(
            "FE",
            &item.layer,
            &item.level,
            item.trace_id.as_deref(),
            item.session_id.as_deref(),
            item.round_index,
            &item.event,
            &item.summary,
            None,
            item.meta,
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

    #[test]
    fn sink_writes_dual_tracks_with_monotonic_seq_and_no_duplicates() {
        let temp_dir = std::env::temp_dir().join(format!("binder-dev-log-test-{}", uuid::Uuid::new_v4()));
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
        );

        assert_eq!(first.seq, 1);
        assert_eq!(second.seq, 2);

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

    #[test]
    fn terminal_summary_is_compact_and_single_line() {
        let env = DevLogEnvelope {
            seq: 42,
            ts_ms: 3_661_025,
            source: "BE".into(),
            layer: "AG_TOOL".into(),
            level: "WARN".into(),
            trace_id: Some("12345678-abcd".into()),
            session_id: None,
            round_index: Some(2),
            event: "tool.rejected".into(),
            summary: "code=PAGE_CONTRACT".into(),
            payload_ref: None,
            meta: None,
        };
        let line = format_terminal_summary(&env);
        assert!(!line.contains('\n'));
        assert!(line.contains("[BE][#42][t:12345678][r2][AG_TOOL][WARN] tool.rejected | code=PAGE_CONTRACT"));
    }
}
