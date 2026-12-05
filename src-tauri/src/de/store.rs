//! PI-BE-02 · DiffPayload 持久化 · DE-DIFF / BR-DE-DATA-002
//!
//! 承接 A-DE-M-T-01 §1（DE 拥有 payload 形状、WS db 承载持久化）与 A-DE-I-P-01 §7（本 PI 解除存储
//! 形态延期项）：DiffPayload（TERM-DE-004）落 workspace.db `diff_payloads`，经 PendingDiff.payload_ref
//! 关联；accepted 落盘（de.accept_diff→apply_diff_sm→workspace::diff_apply::apply_diff）经此取回 after_content。
//! 注意：不存在 `ws.apply_diff` IPC 入口——落盘统一由 DE 接受链驱动。

use super::generate::DiffPayload;
use crate::ipc::IpcError;
use crate::types::{PendingDiff, ProposalBatch};
use rusqlite::{Connection, OptionalExtension};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 取回的落盘载荷（accept 落盘所需：目标相对路径 + 提案后内容 + 基线快照/磁盘哈希 + 样式操作序列可空）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredPayload {
    pub rel_path: String,
    pub after_content: Vec<u8>,
    pub before_snapshot: Option<String>,
    pub base_disk_hash: Option<String>,
    pub is_new_doc: bool,
    /// 样式操作序列（StyleOp JSON，可空；PI-ED-11——审阅呈现与未来样式 apply 语义载体）。
    pub style_ops: Option<String>,
}

/**
 * @GOV
 * codes:    BR-DE-DATA-002-IO-DE-DE-DIFF-002
 * type:     IO
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-002
 * term_ref: TERM-DE-004
 * boundary: in=DiffPayload | out=persistedDiffPayload(byPayloadRefRestartRecoverable)
 */
/// 持久化 DiffPayload（BR-DE-DATA-002）：按 payload_ref 入 diff_payloads，重启可恢复；
/// 载荷形状统一（target/after_content/before_snapshot/is_new_doc/style_ops 可空——PI-ED-11
/// 样式操作序列，A-DE-M-T-01 v1.1），供 accepted 落盘取回内容与样式审阅呈现。
pub fn persist_payload(
    conn: &Connection,
    payload_ref: &str,
    payload: &DiffPayload,
) -> rusqlite::Result<()> {
    let base_disk_hash = payload
        .before_snapshot
        .as_deref()
        .map(|before| crate::workspace::save::content_hash(before.as_bytes()).to_string());
    conn.execute(
        "INSERT OR REPLACE INTO diff_payloads \
         (payload_ref, workspace_id, rel_path, after_content, before_snapshot, base_disk_hash, is_new_doc, style_ops, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        rusqlite::params![
            payload_ref,
            payload.target.workspace_id,
            payload.target.rel_path,
            payload.after_content,
            payload.before_snapshot,
            base_disk_hash,
            payload.is_new_doc as i64,
            payload.style_ops,
            now_millis(),
        ],
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-IO-DE-DE-DIFF-006, BR-DE-DATA-002-IO-DE-DE-DIFF-006
 * type:     IO
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001, BR-DE-DATA-002
 * term_ref: TERM-DE-001, TERM-DE-004, TERM-DE-005
 * boundary: in=CompleteProposalBatchPayloadsAndPendingDiffs | out=AtomicallyPersistedProposalBatchRows(allOrNone)
 */
pub fn persist_proposal_batch(
    conn: &Connection,
    batch: &ProposalBatch,
    entries: &[(String, DiffPayload, PendingDiff)],
) -> rusqlite::Result<()> {
    let transaction = conn.unchecked_transaction()?;
    transaction.execute(
        "INSERT INTO proposal_batches \
         (proposal_batch_id, workspace_id, turn_id, tool_call_id, grouping_version, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![
            batch.proposal_batch_id,
            batch.workspace_id,
            batch.turn_id,
            batch.tool_call_id,
            batch.grouping_version,
            batch.created_at,
        ],
    )?;
    for (payload_ref, payload, pending) in entries {
        persist_payload(&transaction, payload_ref, payload)?;
        crate::workspace::diff_apply::persist_diff(&transaction, pending)?;
    }
    transaction.commit()
}

/**
 * @GOV
 * codes:    BR-DE-DATA-002-QUERY-DE-DE-DIFF-002
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-002
 * term_ref: TERM-DE-004
 * boundary: in=diffId | out=StoredPayload(joinedViaPayloadRefForApply)
 */
/// 经 diff_id 取回落盘载荷（BR-DE-DATA-002）：pending_diffs.payload_ref 关联 diff_payloads，
/// 回 rel_path + after_content（accept 落盘消费）；diff 或载荷缺失回统一错误形状（不静默成功）。
pub fn load_payload_for_diff(conn: &Connection, diff_id: &str) -> Result<StoredPayload, IpcError> {
    let row = conn
        .query_row(
            "SELECT p.rel_path, p.after_content, p.before_snapshot, p.base_disk_hash, p.is_new_doc, p.style_ops \
             FROM pending_diffs d JOIN diff_payloads p ON d.payload_ref = p.payload_ref \
             WHERE d.diff_id = ?1",
            [diff_id],
            |r| {
                Ok(StoredPayload {
                    rel_path: r.get(0)?,
                    after_content: r.get(1)?,
                    before_snapshot: r.get(2)?,
                    base_disk_hash: r.get(3)?,
                    is_new_doc: r.get::<_, i64>(4)? != 0,
                    style_ops: r.get(5)?,
                })
            },
        )
        .optional()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &format!("载荷查询失败: {e}"), true, false))?;
    row.ok_or_else(|| {
        IpcError::new(
            "DE_PAYLOAD_MISSING",
            &format!("diff 载荷不存在: {diff_id}"),
            false,
            false,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::de::generate::{build_payload, ChangeProposal};
    use crate::types::DocRef;
    use crate::types::{DiffStatus, PendingDiff};
    use crate::workspace::diff_apply::persist_diff;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1','/w',1,0)",
            [],
        )
        .unwrap();
        conn
    }

    // covers: BR-DE-DATA-002
    // 载荷往返：持久化 DiffPayload 后经 diff_id（关联 payload_ref）取回 rel_path + after_content；
    // 缺失 diff 回 DE_PAYLOAD_MISSING（不静默）。
    #[test]
    fn payload_persist_and_load_roundtrip() {
        let conn = fresh();
        let proposal = ChangeProposal {
            origin_task: "turn1".into(),
            target: DocRef {
                workspace_id: "ws1".into(),
                rel_path: "a.md".into(),
                doc_type: "md".into(),
            },
            after_content: b"new body".to_vec(),
            before_snapshot: Some("h0".into()),
            style_ops: Some(
                r#"[{"op":"set_mark","blockId":"b1","start":0,"end":3,"mark":{"type":"bold"}}]"#
                    .into(),
            ),
        };
        let payload = build_payload(&proposal);
        persist_payload(&conn, "pl1", &payload).unwrap();
        persist_diff(
            &conn,
            &PendingDiff {
                diff_id: "d1".into(),
                proposal_batch_id: "d1".into(),
                group_index: 1,
                group_count: 1,
                target: proposal.target.clone(),
                origin_module: "AG".into(),
                status: DiffStatus::Pending,
                created_at: 0,
                payload_ref: "pl1".into(),
            },
        )
        .unwrap();

        let got = load_payload_for_diff(&conn, "d1").unwrap();
        assert_eq!(got.rel_path, "a.md");
        assert_eq!(got.after_content, b"new body");
        assert!(!got.is_new_doc);
        // PI-ED-11：样式操作序列随载荷持久化并可取回（迁移 v5 style_ops 列，可空字段往返）。
        assert!(got.style_ops.as_deref().unwrap_or("").contains("set_mark"));

        let err = load_payload_for_diff(&conn, "missing").unwrap_err();
        assert_eq!(err.code, "DE_PAYLOAD_MISSING");
    }

    // covers: BR-DE-DATA-001, BR-DE-DATA-002
    #[test]
    fn proposal_batch_persistence_is_all_or_none() {
        let conn = fresh();
        let target = DocRef {
            workspace_id: "ws1".into(),
            rel_path: "a.md".into(),
            doc_type: "md".into(),
        };
        let make = |diff_id: &str, payload_ref: &str| {
            let proposal = ChangeProposal {
                origin_task: "turn1".into(),
                target: target.clone(),
                after_content: diff_id.as_bytes().to_vec(),
                before_snapshot: Some("base".into()),
                style_ops: None,
            };
            (
                payload_ref.to_string(),
                build_payload(&proposal),
                PendingDiff {
                    diff_id: diff_id.into(),
                    proposal_batch_id: "pb".into(),
                    group_index: if payload_ref == "p1" { 1 } else { 2 },
                    group_count: 2,
                    target: target.clone(),
                    origin_module: "AG".into(),
                    status: DiffStatus::Pending,
                    created_at: 1,
                    payload_ref: payload_ref.into(),
                },
            )
        };
        let entries = vec![make("duplicate", "p1"), make("duplicate", "p2")];
        let batch = ProposalBatch {
            proposal_batch_id: "pb".into(),
            workspace_id: "ws1".into(),
            turn_id: Some("turn1".into()),
            tool_call_id: Some("call1".into()),
            grouping_version: 1,
            created_at: 1,
        };
        assert!(persist_proposal_batch(&conn, &batch, &entries).is_err());
        let diff_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM pending_diffs", [], |row| row.get(0))
            .unwrap();
        let payload_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM diff_payloads", [], |row| row.get(0))
            .unwrap();
        assert_eq!((diff_count, payload_count), (0, 0));
        let batch_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM proposal_batches", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(batch_count, 0);
    }
}
