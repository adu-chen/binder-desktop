//! WP-1.3b：Append-Only NDJSON WAL（轻量崩溃恢复日志）与检查点二进制存储。
//!
//! 路径约定：
//! - WAL 日志：`<ws_root>/.binder/sessions/xlsx/<safe_artifact_id>.wal.ndjson`
//! - 结构检查点：`<ws_root>/.binder/sessions/xlsx/<safe_artifact_id>.walckpt.<ckpt_id>.bin`
//! - 超大文件内存卸载临时文件：`<ws_root>/.binder/sessions/xlsx/<safe_artifact_id>.mem.<label>.bin`
//!
//! 只读会话（`read_only == true`）严禁写入任何 WAL 或检查点文件。

use super::{BaseBytesRef, XlsxJournalOp, XlsxSession, XlsxTransaction, XlsxTxOrigin};
use crate::doc::xlsx_styles::XlsxStyleDef;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum XlsxWalRecord {
    SessionOpened {
        origin_sha256: String,
        rel_path: String,
    },
    TxAppended {
        tx: XlsxTransaction,
        undo_cursor: usize,
        revision: u64,
    },
    StylesSynced {
        base_checkpoint_id: Option<String>,
        styles: Vec<XlsxStyleDef>,
    },
    TxOriginUpdated {
        tx_id: String,
        origin: XlsxTxOrigin,
        source: String,
    },
    TxTombstoned {
        tx_id: String,
        revision: u64,
    },
    CursorMoved {
        undo_cursor: usize,
        revision: u64,
    },
}

pub(super) fn wal_dir(ws_root: &Path) -> PathBuf {
    ws_root.join(".binder").join("sessions").join("xlsx")
}

pub(super) fn sanitize_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        "xlsx".to_string()
    } else {
        out
    }
}

pub(super) fn wal_path(ws_root: &Path, artifact_id: &str) -> PathBuf {
    let stem = sanitize_segment(artifact_id);
    wal_dir(ws_root).join(format!("{stem}.wal.ndjson"))
}

pub(super) fn wal_checkpoint_path(ws_root: &Path, artifact_id: &str, ckpt_id: &str) -> PathBuf {
    let stem = sanitize_segment(artifact_id);
    let safe_ckpt = sanitize_segment(ckpt_id);
    wal_dir(ws_root).join(format!("{stem}.walckpt.{safe_ckpt}.bin"))
}

pub(super) fn temp_base_path(ws_root: &Path, artifact_id: &str, label: &str) -> PathBuf {
    let stem = sanitize_segment(artifact_id);
    let safe_label = sanitize_segment(label);
    wal_dir(ws_root).join(format!("{stem}.mem.{safe_label}.bin"))
}

/// 将 `StructureCheckpoint` 的完整工作簿字节写入 WAL 检查点文件，供崩溃恢复重放使用。
pub(super) fn write_wal_checkpoint(
    ws_root: &Path,
    artifact_id: &str,
    ckpt_id: &str,
    bytes: &[u8],
) {
    let dir = wal_dir(ws_root);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = wal_checkpoint_path(ws_root, artifact_id, ckpt_id);
    let _ = fs::write(path, bytes);
}

/// 追加一条或多条 WAL 记录（仅限可写会话）。若 WAL 尚不存在，自动先写入 `SessionOpened` 头记录。
pub(super) fn append_records(
    ws_root: &Path,
    artifact_id: &str,
    origin_sha256: &str,
    rel_path: &str,
    records: &[XlsxWalRecord],
) {
    if records.is_empty() {
        return;
    }
    let dir = wal_dir(ws_root);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = wal_path(ws_root, artifact_id);
    let needs_header = fs::metadata(&path)
        .map(|m| m.len() == 0)
        .unwrap_or(true);
    let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) else {
        return;
    };
    if needs_header {
        let header = XlsxWalRecord::SessionOpened {
            origin_sha256: origin_sha256.to_string(),
            rel_path: rel_path.to_string(),
        };
        if let Ok(line) = serde_json::to_string(&header) {
            let _ = writeln!(file, "{line}");
        }
    }
    for rec in records {
        if let Ok(line) = serde_json::to_string(rec) {
            let _ = writeln!(file, "{line}");
        }
    }
    let _ = file.flush();
}

/// 清理指定工作簿的 WAL 日志与 WAL 结构检查点文件（在显式保存成功或显式放弃未保存改动时调用）。
pub(super) fn clear_wal_and_checkpoints(ws_root: &Path, artifact_id: &str) {
    let path = wal_path(ws_root, artifact_id);
    let _ = fs::remove_file(&path);
    let dir = wal_dir(ws_root);
    let prefix = format!("{}.walckpt.", sanitize_segment(artifact_id));
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if name_str.starts_with(&prefix) && name_str.ends_with(".bin") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// 打开可写会话时尝试从 WAL 恢复未保存的事务栈：
/// - 校验 `SessionOpened.origin_sha256 == disk_sha256`，外部文件变更时自动丢弃陈旧 WAL；
/// - 容忍末尾因崩溃截断的残行；
/// - 重放所有完整记录（含 `StructureCheckpoint` 二进制检查点、样式池、草稿状态与游标）并重建 overlay。
pub(super) fn try_recover_session(
    ws_root: &Path,
    artifact_id: &str,
    disk_sha256: &str,
    ses: &mut XlsxSession,
) -> bool {
    ses.wal_recovery = None;
    let path = wal_path(ws_root, artifact_id);
    let Ok(raw) = fs::read_to_string(&path) else {
        return false;
    };
    if raw.trim().is_empty() {
        return false;
    }

    let mut records: Vec<XlsxWalRecord> = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        match serde_json::from_str::<XlsxWalRecord>(trimmed) {
            Ok(rec) => records.push(rec),
            Err(_) => {
                // 崩溃时最后一行可能被截断：忽略残尾并停止继续解析
                break;
            }
        }
    }

    let Some(XlsxWalRecord::SessionOpened { origin_sha256, .. }) = records.first() else {
        ses.wal_recovery = Some("discarded_invalid_wal".to_string());
        eprintln!(
            "[xlsx-wal] event=discard reason=invalid_or_truncated_wal artifact={artifact_id}"
        );
        clear_wal_and_checkpoints(ws_root, artifact_id);
        return false;
    };
    if origin_sha256 != disk_sha256 {
        // 磁盘基线已被外部修改或保存覆盖，陈旧 WAL 失效
        ses.wal_recovery = Some("discarded_stale_wal".to_string());
        eprintln!(
            "[xlsx-wal] event=discard reason=stale_wal artifact={artifact_id}"
        );
        clear_wal_and_checkpoints(ws_root, artifact_id);
        return false;
    }
    if records.len() <= 1 {
        return false;
    }

    let mut replay_ok = true;
    for rec in records.into_iter().skip(1) {
        match rec {
            XlsxWalRecord::SessionOpened { .. } => {}
            XlsxWalRecord::StylesSynced {
                base_checkpoint_id,
                styles,
            } => {
                ses.style_pools.insert(base_checkpoint_id, styles);
            }
            XlsxWalRecord::TxAppended {
                tx,
                undo_cursor,
                revision,
            } => {
                for op in &tx.ops {
                    if let XlsxJournalOp::StructureCheckpoint {
                        after_checkpoint_id,
                        after_overview,
                        ..
                    } = op
                    {
                        let ckpt_path = wal_checkpoint_path(ws_root, artifact_id, after_checkpoint_id);
                        let Ok(ckpt_bytes) = fs::read(&ckpt_path) else {
                            replay_ok = false;
                            break;
                        };
                        let Ok(bref) = BaseBytesRef::from_bytes(
                            ws_root,
                            artifact_id,
                            after_checkpoint_id,
                            ckpt_bytes,
                        ) else {
                            replay_ok = false;
                            break;
                        };
                        ses.checkpoints.insert(after_checkpoint_id.clone(), bref);
                        ses.base_style_counts
                            .insert(Some(after_checkpoint_id.clone()), after_overview.styles.len());
                        ses.style_pools
                            .entry(Some(after_checkpoint_id.clone()))
                            .or_insert_with(|| after_overview.styles.clone());
                    }
                }
                if !replay_ok {
                    break;
                }
                if ses.undo_cursor < ses.journal.len() {
                    ses.journal.truncate(ses.undo_cursor);
                }
                ses.journal.push(tx);
                ses.undo_cursor = undo_cursor.min(ses.journal.len());
                ses.revision = ses.revision.max(revision);
            }
            XlsxWalRecord::TxOriginUpdated {
                tx_id,
                origin,
                source,
            } => {
                if let Some(tx) = ses.journal.iter_mut().find(|t| t.tx_id == tx_id) {
                    tx.origin = origin;
                    tx.source = source;
                }
            }
            XlsxWalRecord::TxTombstoned { tx_id, revision } => {
                if let Some(tx) = ses.journal.iter_mut().find(|t| t.tx_id == tx_id) {
                    tx.tombstoned = true;
                }
                ses.revision = ses.revision.max(revision);
            }
            XlsxWalRecord::CursorMoved {
                undo_cursor,
                revision,
            } => {
                ses.undo_cursor = undo_cursor.min(ses.journal.len());
                ses.revision = ses.revision.max(revision);
            }
        }
    }

    if !replay_ok {
        ses.wal_recovery = Some("discarded_incomplete_checkpoint".to_string());
        eprintln!(
            "[xlsx-wal] event=discard reason=incomplete_checkpoint artifact={artifact_id}"
        );
        ses.journal.clear();
        ses.undo_cursor = 0;
        ses.revision = 0;
        ses.checkpoints.clear();
        ses.base_style_counts.clear();
        ses.style_pools.clear();
        ses.style_pools
            .insert(None, ses.origin.overview.styles.clone());
        ses.active_base_checkpoint_id = None;
        ses.rebuild_overlay();
        clear_wal_and_checkpoints(ws_root, artifact_id);
        return false;
    }

    ses.rebuild_overlay();
    if !ses.journal.is_empty() || ses.is_dirty() {
        ses.recovered_from_wal = true;
        ses.wal_recovery = Some("recovered".to_string());
        eprintln!(
            "[xlsx-wal] event=recovered artifact={artifact_id} journal={}",
            ses.journal.len()
        );
        true
    } else {
        false
    }
}
