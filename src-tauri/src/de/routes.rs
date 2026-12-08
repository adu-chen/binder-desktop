//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。

use crate::*;

fn now_millis() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn gen_id(prefix: &str) -> String {
    format!("{prefix}_{}", uuid::Uuid::new_v4())
}

fn doc_type_of(rel_path: &str) -> String {
    std::path::Path::new(rel_path)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_string())
}

fn is_docx_rel_path(rel_path: &str) -> bool {
    doc_type_of(rel_path) == "docx"
}

fn can_accept_background_diff(rel_path: &str, is_new_doc: bool) -> bool {
    !is_docx_rel_path(rel_path) || is_new_doc
}

fn review_db_error(err: rusqlite::Error) -> IpcError {
    IpcError::new("DE_DB_ERROR", &err.to_string(), true, false)
}

fn read_review_base(path: &std::path::Path) -> Result<Vec<u8>, IpcError> {
    use std::io::Read;
    const LIMIT: u64 = crate::doc::image_media::MAX_TOTAL_UNCOMPRESSED_BYTES;
    let io_error =
        |err: std::io::Error| IpcError::new("WS_READ_FAILED", &err.to_string(), true, false);
    let file = std::fs::File::open(path).map_err(io_error)?;
    let metadata = file.metadata().map_err(io_error)?;
    let limit_error = || {
        IpcError::new(
            "DE_PPTX_SIZE_LIMIT",
            "文稿不是常规文件或超出读取预算",
            false,
            false,
        )
    };
    if !metadata.is_file() || metadata.len() > LIMIT {
        return Err(limit_error());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() as u64 > LIMIT {
        return Err(limit_error());
    }
    Ok(bytes)
}

fn review_digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

fn check_review_base(expected: &str, actual: &str) -> Result<(), IpcError> {
    if expected == actual {
        Ok(())
    } else {
        Err(IpcError::new(
            "WS_SAVE_CONFLICT",
            "文稿基线已变化，请基于当前文稿重新编辑",
            false,
            false,
        ))
    }
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum PptxOperation {
    Title {
        page: usize,
        id: String,
        old: String,
        new: String,
    },
    ChartValue {
        page: usize,
        id: String,
        old: i32,
        new: i32,
    },
}

fn apply_review_operation(base: Vec<u8>, operation: &PptxOperation) -> Result<Vec<u8>, IpcError> {
    use crate::doc::pptx_session::{Edit, Session};
    let edit = match operation {
        PptxOperation::Title { page, id, old, new } => Edit::Title {
            page: *page,
            id,
            old,
            new,
        },
        PptxOperation::ChartValue { page, id, old, new } => Edit::ChartValue {
            page: *page,
            id,
            old: *old,
            new: *new,
        },
    };
    let err = |e: Box<dyn std::error::Error>| {
        IpcError::new("DE_PPTX_OPERATION_INVALID", &e.to_string(), false, false)
    };
    let mut session = Session::open(base).map_err(err)?;
    session.apply(0, &[edit]).map_err(err)?;
    Ok(session.save_snapshot().map_err(err)?.1)
}

fn require_background_pptx(
    conn: &Connection,
    workspace_id: &str,
    rel: &str,
) -> Result<(), IpcError> {
    let editor_open: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM ed_open_tabs WHERE workspace_id=?1 AND rel_path=?2)
         OR EXISTS(SELECT 1 FROM ed_session_snapshots WHERE workspace_id=?1 AND rel_path=?2 AND dirty=1)",
        (workspace_id,rel), |r| r.get(0)).map_err(review_db_error)?;
    if editor_open {
        return Err(IpcError::new(
            "DE_PPTX_SESSION_OPEN",
            "当前文稿有编辑会话，请在编辑器中处理",
            false,
            false,
        ));
    }
    Ok(())
}

fn review_workspace(
    conn: &Connection,
    workspace_id: &str,
    rel: &str,
    run: &str,
) -> Result<types::WorkspaceRef, IpcError> {
    let ws = workspace::lifecycle::active_workspace(conn)
        .map_err(review_db_error)?
        .filter(|ws| ws.workspace_id == workspace_id)
        .ok_or_else(|| IpcError::new("DE_WORKSPACE_CHANGED", "当前工作区已改变", false, false))?;
    let root = std::path::Path::new(&ws.root_path);
    if doc_type_of(&rel) != "pptx" || ag::target_set::normalize_existing_target(root, &rel)? != rel
    {
        return Err(IpcError::new(
            "DE_EDIT_TARGET_NOT_AUTHORIZED",
            "目标不是当前工作区内的规范 PPTX 路径",
            false,
            false,
        ));
    }
    let active: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE task_run_id=?1 AND workspace_id=?2 AND status IN ('active','waiting'))",
        (run,workspace_id), |r| r.get(0)).map_err(review_db_error)?;
    if !active {
        return Err(IpcError::new(
            "DE_EDIT_TARGET_NOT_AUTHORIZED",
            "任务未获当前工作区授权",
            false,
            false,
        ));
    }
    let targets = ag::target_set::load_for_task_run(conn, run).map_err(review_db_error)?;
    de::generate::ensure_agent_target_authorized(rel, &targets)?;
    require_background_pptx(conn, workspace_id, rel)?;
    Ok(ws)
}
fn review_successor(conn: &Connection, id: &str) -> Result<Option<serde_json::Value>, IpcError> {
    use rusqlite::OptionalExtension;
    let existing: Option<(String,String)> = conn.query_row(
            "SELECT d.diff_id,d.status FROM pptx_review_operations o JOIN pending_diffs d ON d.diff_id=o.diff_id WHERE o.source_diff_id=?1",
            [id], |r| Ok((r.get(0)?,r.get(1)?))).optional().map_err(review_db_error)?;
    if let Some((diff_id, status)) = existing {
        return Ok(Some(
            serde_json::json!({"diff_id":diff_id,"status":status,"source_diff_id":id}),
        ));
    }
    Ok(None)
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-API-DE-DE-DIFF-030, BR-DE-STATE-001-API-DE-DE-DIFF-030
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001, BR-DE-STATE-001
 * term_ref: TERM-DE-001
 * boundary: in=AuthorizedPresentationOperationOrExpiredDiffIdentity | out=NewPendingDiffLinkedToValidatedPresentationBaseline
 */
pub(crate) fn route_pptx_review(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    use rusqlite::OptionalExtension;
    let rel = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let workspace_id = str_param(request, "workspaceId", "WS_WORKSPACE_REQUIRED")?;
    let run = str_param(request, "taskRunId", "AG_TASK_RUN_REQUIRED")?;
    let conn = lock_db(state)?;
    let ws = review_workspace(&conn, &workspace_id, &rel, &run)?;
    let source = if request.command == "de.repropose_pptx" {
        Some(str_param(request, "sourceDiffId", "WS_DIFF_ID_REQUIRED")?)
    } else {
        None
    };
    let (expected, operation): (String, PptxOperation) = if let Some(id) = &source {
        let (base, json): (String, String) = conn.query_row(
            "SELECT o.base_sha256,o.operation_json FROM pending_diffs d JOIN pptx_review_operations o ON d.diff_id=o.diff_id
             WHERE d.workspace_id=?1 AND d.rel_path=?2 AND d.diff_id=?3 AND d.status='expired' AND d.terminal_reason='abnormal_exit'",
            (&workspace_id, &rel, id), |r| Ok((r.get(0)?,r.get(1)?))).optional().map_err(review_db_error)?
            .ok_or_else(|| IpcError::new("DE_PPTX_NOT_REPLAYABLE", "来源不符或缺少可核验操作，请重新编辑", false, false))?;
        if let Some(existing) = review_successor(&conn, id)? {
            return Ok(existing);
        }
        (
            base,
            serde_json::from_str(&json).map_err(|_| {
                IpcError::new("DE_PPTX_NOT_REPLAYABLE", "操作记录不可读取", false, false)
            })?,
        )
    } else {
        let operation =
            serde_json::from_value(request.params["operation"].clone()).map_err(|e| {
                IpcError::new("DE_PPTX_OPERATION_INVALID", &e.to_string(), false, false)
            })?;
        (
            str_param(request, "baseSha256", "DE_PPTX_BASE_REQUIRED")?,
            operation,
        )
    };
    drop(conn);
    let abs = workspace::resolve_in_workspace(std::path::Path::new(&ws.root_path), &rel)?;
    let base = read_review_base(&abs)?;
    check_review_base(&expected, &review_digest(&base))?;
    let candidate = apply_review_operation(base, &operation)?;
    let mut conn = lock_db(state)?;
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(review_db_error)?;
    let live = review_workspace(&tx, &workspace_id, &rel, &run)?;
    if live.root_path != ws.root_path {
        return Err(IpcError::new(
            "DE_WORKSPACE_CHANGED",
            "工作区目录已改变",
            false,
            false,
        ));
    }
    if let Some(id) = source.as_deref() {
        if let Some(existing) = review_successor(&tx, id)? {
            return Ok(existing);
        }
    }
    let diff_id = gen_id("diff");
    let payload_ref = format!("pl_{diff_id}");
    let proposal = de::generate::ChangeProposal {
        origin_task: run.clone(),
        target: types::DocRef {
            workspace_id,
            rel_path: rel,
            doc_type: "pptx".into(),
        },
        after_content: candidate,
        before_snapshot: Some(expected.clone()),
        style_ops: None,
    };
    let pending = de::generate::generate_diff(
        &proposal,
        &diff_id,
        "AG",
        &payload_ref,
        now_millis(),
        types::LocateResult::Located,
    )?;
    de::store::persist_payload(&tx, &payload_ref, &de::generate::build_payload(&proposal))
        .map_err(review_db_error)?;
    workspace::diff_apply::persist_diff(&tx, &pending).map_err(review_db_error)?;
    tx.execute("INSERT INTO pptx_review_operations(diff_id,source_diff_id,base_sha256,operation_json,task_run_id) VALUES (?1,?2,?3,?4,?5)",
        (&diff_id,&source,&expected,serde_json::to_string(&operation).map_err(|e| IpcError::new("DE_PPTX_OPERATION_INVALID",&e.to_string(),false,false))?,&run)).map_err(review_db_error)?;
    tx.commit().map_err(review_db_error)?;
    Ok(serde_json::json!({"diff_id":diff_id,"status":"pending","source_diff_id":source}))
}

/// F7 / Wave 5 F6（契约五 C5）：从 SQLite 关联解析 diff 的源 `turn_id`（即 `trace_id`）与 `session_id`，
/// 供独立 `dispatch("de.*")` 中（脱离 `ActiveTraceContext`）的 `de.adjudicated` / `de.superseded` / `de.expired`
/// 回填 `traceId`，消除回合内事件 `traceId: null`。
/// 优先级：`proposal_batches.turn_id` → `create_document_bundles JOIN workspace_operation_plans.source_turn_id`
/// → `pptx_review_ops.turn_id` → `diff_payloads.style_ops` → `agent_turn_events(diff_proposed)`；
/// 查不到时诚实返回 `(None, None, "none")`。
fn resolve_diff_trace_context(
    conn: &rusqlite::Connection,
    diff_id: &str,
) -> (Option<String>, Option<String>, &'static str) {
    let mut turn_id: Option<String> = None;
    let mut event_session_id: Option<String> = None;
    let mut source: &'static str = "none";

    if let Ok(Some(tid)) = conn
        .query_row(
            "SELECT b.turn_id FROM pending_diffs d \
             JOIN proposal_batches b ON b.proposal_batch_id = d.proposal_batch_id \
             WHERE d.diff_id = ?1 AND b.turn_id IS NOT NULL AND trim(b.turn_id) <> ''",
            [diff_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        turn_id = Some(tid);
        source = "proposal_batches";
    }

    if turn_id.is_none() {
        if let Ok(Some(tid)) = conn
            .query_row(
                "SELECT p.source_turn_id FROM create_document_bundles b \
                 JOIN workspace_operation_plans p ON p.plan_id = b.plan_id \
                 WHERE b.initial_diff_id = ?1 \
                   AND p.source_turn_id IS NOT NULL AND trim(p.source_turn_id) <> ''",
                [diff_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            turn_id = Some(tid);
            source = "create_document_bundles";
        }
    }

    if turn_id.is_none() {
        if let Ok(Some(tid)) = conn
            .query_row(
                "SELECT turn_id FROM pptx_review_ops \
                 WHERE diff_id = ?1 AND turn_id IS NOT NULL AND trim(turn_id) <> ''",
                [diff_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            turn_id = Some(tid);
            source = "pptx_review_ops";
        }
    }

    if turn_id.is_none() {
        if let Ok(Some(raw)) = conn
            .query_row(
                "SELECT p.style_ops FROM pending_diffs d \
                 JOIN diff_payloads p ON p.payload_ref = d.payload_ref \
                 WHERE d.diff_id = ?1 AND p.style_ops IS NOT NULL",
                [diff_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                let found = val
                    .get("turnId")
                    .or_else(|| val.get("turn_id"))
                    .or_else(|| val.get("origin_turn"))
                    .or_else(|| val.get("_projection").and_then(|p| p.get("turnId")))
                    .or_else(|| val.get("_projection").and_then(|p| p.get("turn_id")))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                if let Some(tid) = found {
                    turn_id = Some(tid);
                    source = "diff_payloads";
                }
            }
        }
    }

    if turn_id.is_none() {
        let quoted_diff_id = format!("\"{diff_id}\"");
        if let Ok(Some((tid, sid))) = conn
            .query_row(
                "SELECT turn_id, session_id FROM agent_turn_events \
                 WHERE kind = 'diff_proposed' \
                   AND instr(payload_json, ?1) > 0 \
                   AND trim(turn_id) <> '' \
                 ORDER BY occurred_at DESC LIMIT 1",
                [&quoted_diff_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()
        {
            turn_id = Some(tid);
            if !sid.trim().is_empty() {
                event_session_id = Some(sid);
            }
            source = "agent_turn_events";
        }
    }

    let session_id = turn_id
        .as_deref()
        .and_then(|tid| {
            conn.query_row(
                "SELECT session_id FROM agent_turns WHERE turn_id = ?1 AND session_id IS NOT NULL AND trim(session_id) <> ''",
                [tid],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
        })
        .or(event_session_id);

    (turn_id, session_id, source)
}

/// Wave 5 F6：`de.adjudicated` 统一 traceId/sessionId 解析：
/// 先走 DB 全链路回查（`resolve_diff_trace_context`），缺失时兜底消费调用方显式透传的 `turnId`/`traceId`/`sessionId`。
fn resolve_adjudicate_trace_context(
    conn: &rusqlite::Connection,
    diff_id: &str,
    request: &CommandRequest,
) -> (Option<String>, Option<String>, &'static str) {
    let (mut trace_id, mut session_id, mut source) = resolve_diff_trace_context(conn, diff_id);
    let req_turn = request
        .params
        .get("turnId")
        .or_else(|| request.params.get("traceId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let req_session = request
        .params
        .get("sessionId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if trace_id.is_none() {
        if let Some(tid) = req_turn {
            trace_id = Some(tid.to_string());
            source = "request_param";
        }
    }
    if session_id.is_none() {
        session_id = trace_id
            .as_deref()
            .and_then(|tid| {
                conn.query_row(
                    "SELECT session_id FROM agent_turns WHERE turn_id = ?1 AND session_id IS NOT NULL AND trim(session_id) <> ''",
                    [tid],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .ok()
                .flatten()
            })
            .or_else(|| req_session.map(str::to_string));
    }
    (trace_id, session_id, source)
}

/// F6（Wave 2 · 契约五 C5）：为 `de.expire_diff` 解析 `trace_id` / `session_id`：
/// 1) 优先透传调用方显式传入的 `turnId` / `traceId`（`request_param`）；
/// 2) 其次查被过期 diff 自身在 DB 中的关联 `turn_id`（`proposal_batches` / `pptx_review_ops` / `diff_payloads`）；
/// 3) 若存在 `superseded_by` 后继新 diff，从后继新 diff 回查源 `turn_id`（`superseded_by_diff`）；
/// 4) 只要找到 `trace_id` 且缺少 `session_id`，自动经 `agent_turns` 补齐 `session_id`。
fn resolve_expire_trace_context(
    conn: &rusqlite::Connection,
    diff_id: &str,
    superseded_by: Option<&str>,
    req_turn_id: Option<&str>,
    req_session_id: Option<&str>,
) -> (Option<String>, Option<String>, &'static str) {
    let clean_req_turn = req_turn_id.map(str::trim).filter(|s| !s.is_empty());
    let clean_req_session = req_session_id.map(str::trim).filter(|s| !s.is_empty());

    let (mut trace_id, mut session_id, mut source) = if let Some(tid) = clean_req_turn {
        (Some(tid.to_string()), clean_req_session.map(str::to_string), "request_param")
    } else {
        resolve_diff_trace_context(conn, diff_id)
    };

    if trace_id.is_none() {
        if let Some(next_id) = superseded_by.map(str::trim).filter(|s| !s.is_empty()) {
            let (next_trace, next_session, _next_src) = resolve_diff_trace_context(conn, next_id);
            if next_trace.is_some() {
                trace_id = next_trace;
                if session_id.is_none() {
                    session_id = next_session;
                }
                source = "superseded_by_diff";
            }
        }
    }

    if session_id.is_none() {
        session_id = clean_req_session.map(str::to_string).or_else(|| {
            trace_id.as_deref().and_then(|tid| {
                conn.query_row(
                    "SELECT session_id FROM agent_turns WHERE turn_id = ?1 AND session_id IS NOT NULL AND trim(session_id) <> ''",
                    [tid],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .ok()
                .flatten()
            })
        });
    }

    (trace_id, session_id, source)
}

/// 路由 `de.generate_diff`：组装 ChangeProposal→锚校验生成 PendingDiff（BR-DE-DATA-001）→持久化
/// DiffPayload + pending_diff（重启恢复）；修改既有须锚 Located，否则 DE_ANCHOR_LOST（不产悬空 diff）。
pub(crate) fn route_generate_diff(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    use crate::de::generate::{build_payload, generate_diff, ChangeProposal};
    use crate::types::LocateResult;

    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let after_content = request
        .params
        .get("afterContent")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            IpcError::new(
                "WS_CONTENT_REQUIRED",
                "缺少 afterContent 参数",
                false,
                false,
            )
        })?
        .to_string();
    let before_snapshot = request
        .params
        .get("beforeSnapshot")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let origin_module = request
        .params
        .get("originModule")
        .and_then(|v| v.as_str())
        .unwrap_or("AG")
        .to_string();
    let origin_task = request
        .params
        .get("originTask")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let anchor_locate = match request.params.get("anchorLocate").and_then(|v| v.as_str()) {
        Some("anchor_lost") => LocateResult::AnchorLost,
        Some("undetectable") => LocateResult::Undetectable,
        _ => LocateResult::Located,
    };

    let ws = active_ws(state)?;
    let target = crate::types::DocRef {
        workspace_id: ws.workspace_id,
        doc_type: doc_type_of(&rel_path),
        rel_path,
    };
    // 样式操作序列（PI-ED-11，可选）：StyleOp JSON（形状归 ED A-ED-M-T-01 §5.1），随载荷持久化。
    let style_ops = request
        .params
        .get("styleOps")
        .filter(|v| !v.is_null())
        .map(|v| v.to_string());
    let proposal = ChangeProposal {
        origin_task,
        target,
        after_content: after_content.into_bytes(),
        before_snapshot,
        style_ops,
    };
    let diff_id = gen_id("diff");
    let payload_ref = format!("pl_{diff_id}");
    // 锚校验（修改既有须 Located；新建跳过）——失败即 GenFailed 回报，不持久化。
    let pending = generate_diff(
        &proposal,
        &diff_id,
        &origin_module,
        &payload_ref,
        now_millis(),
        anchor_locate,
    )?;
    let payload = build_payload(&proposal);

    // DIFF-P2-04：DiffPayload 与 pending_diffs 同事务原子落盘，失败自动回滚不留孤立载荷。
    let conn = lock_db(state)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    crate::de::store::persist_payload(&tx, &payload_ref, &payload)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    workspace::diff_apply::persist_diff(&tx, &pending)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.commit()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    if crate::ag::dev_log::track_a_enabled() {
        let param_turn = request
            .params
            .get("turnId")
            .or_else(|| request.params.get("originTurn"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let (db_trace, db_session, db_source) = resolve_diff_trace_context(&conn, &diff_id);
        let trace_id = param_turn.or(db_trace);
        let trace_source = if trace_id.is_some() && db_source == "none" {
            "request_param"
        } else {
            db_source
        };
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            trace_id.as_deref(),
            db_session.as_deref(),
            None,
            "de.proposal_created",
            &format!("diff={diff_id} format={}", proposal.target.doc_type),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "format": proposal.target.doc_type,
                "targetPathHash": crate::ag::dev_log::workspace_hash(std::path::Path::new(&proposal.target.rel_path)),
                "status": "pending",
                "traceSource": trace_source,
            })),
        );
    }
    Ok(serde_json::json!({ "diff_id": diff_id, "status": "pending" }))
}

/// 路由 `de.accept_draft_diff`：用于已在打开编辑器中应用为草稿内容的 diff。经 SM-DE-01 守护
/// Pending→Accepted，但不触发 SM-WS-02 落盘；可由用户显式接受或保存有效 pending 预览触发，
/// 后续由 SM-WS-01 写盘。
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-DE-DE-DIFF-005
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT, WS-SAVE
 * rules:    BR-CORE-STATE-001
 * boundary: in=PendingDiffAlreadyAppliedToLogicalStateAndExplicitUserAcceptOrSave | out=AcceptedDiffCardLifecycleOnly(noLogicalContentMutationOrDiskWrite)
 */
pub(crate) fn route_accept_draft_diff<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "WS_DIFF_ID_REQUIRED")?;
    let apply_context = request
        .params
        .get("applyContext")
        .and_then(|v| v.as_str())
        .unwrap_or("current_editor");
    if apply_context == "open_session" || apply_context == "headless_session" {
        let has_base_version = request
            .params
            .get("baseSessionVersion")
            .and_then(|v| v.as_u64())
            .is_some();
        let has_base_hash = request
            .params
            .get("baseContentHash")
            .and_then(|v| v.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_base_version || !has_base_hash {
            return Err(IpcError::new(
                "DE_OPEN_SESSION_BASE_REQUIRED",
                &format!("{apply_context} diff 确认必须携带 baseSessionVersion/baseContentHash"),
                false,
                false,
            ));
        }
    }
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let background_pptx: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM pptx_review_operations WHERE diff_id=?1)",
            [&diff_id],
            |r| r.get(0),
        )
        .map_err(review_db_error)?;
    if background_pptx {
        return Err(IpcError::new(
            "DE_PPTX_BACKGROUND_REQUIRED",
            "此候选须通过后台文件裁决",
            false,
            false,
        ));
    }
    if workspace::operation::load_create_document_bundle_by_diff(&conn, &diff_id)
        .map_err(|error| IpcError::new("WS_OPERATION_DB_ERROR", &error.to_string(), true, false))?
        .is_some()
    {
        let logical_session_version = request
            .params
            .get("logicalSessionVersion")
            .and_then(|value| value.as_u64())
            .ok_or_else(|| {
                IpcError::new(
                    "WS_CREATE_BUNDLE_LOGICAL_BASE_REQUIRED",
                    "接受新建文档初始内容必须携带当前 LogicalState 版本",
                    false,
                    false,
                )
            })?;
        let logical_content_hash = str_param(
            request,
            "logicalContentHash",
            "WS_CREATE_BUNDLE_LOGICAL_BASE_REQUIRED",
        )?;
        match workspace::operation::validate_create_document_diff_guard(
            &conn,
            &ws,
            &diff_id,
            logical_session_version,
            &logical_content_hash,
        ) {
            Ok(true) => {}
            Ok(false) => {}
            Err(error) if error.code == "WS_CREATE_BUNDLE_BASELINE_ADVANCED" => {
                discard_diff_sm(app, &conn, &diff_id, "expired", Some(&error.code))?;
                sm_events::emit_sm_state(
                    app,
                    sm_events::SmStatePayload::new("SM-DE-01", &diff_id, "Expired", true),
                );
                return Ok(serde_json::json!({
                    "accepted": false,
                    "expired": true,
                    "reason": error.code,
                }));
            }
            Err(error) => return Err(error),
        }
    }
    let cur = crate::de::state_from_status(workspace::diff_apply::current_status(&conn, &diff_id)?);
    let next = crate::de::transition(cur, crate::de::DiffEvent::UserAccept).ok_or_else(|| {
        IpcError::new(
            "DE_ILLEGAL_TRANSITION",
            &format!("diff 当前态 {cur:?} 不可接受（SM-DE-01 三终态不可逆）"),
            false,
            false,
        )
    })?;
    // effect_status=awaiting_save（BR-SYS-DATA-005）：草稿/open_session 路径接受时内容尚未落盘，
    // 待用户实际保存成功后才由保存回调翻转为 saved；异常退出清算据此识别效果是否已丢失。
    conn.execute(
        "UPDATE pending_diffs SET status = 'accepted', effect_status = 'awaiting_save', decided_at = ?2 \
         WHERE diff_id = ?1",
        (&diff_id, now_millis()),
    )
    .map_err(|e| {
        IpcError::new(
            "DE_DB_ERROR",
            &format!("更新 diff 草稿裁决态失败: {e}"),
            true,
            false,
        )
    })?;
    workspace::operation::set_create_document_bundle_status_by_diff(
        &conn,
        &diff_id,
        "initial_diff_accepted",
    )
    .map_err(|error| IpcError::new("WS_OPERATION_DB_ERROR", &error.to_string(), true, false))?;
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new(
            "SM-DE-01",
            &diff_id,
            &format!("{next:?}"),
            crate::de::is_terminal(next),
        ),
    );
    if crate::ag::dev_log::track_a_enabled() {
        let (trace_id, session_id, trace_source) =
            resolve_adjudicate_trace_context(&conn, &diff_id, request);
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            trace_id.as_deref(),
            session_id.as_deref(),
            None,
            "de.adjudicated",
            &format!("diff={diff_id} outcome=accepted draft_mode=active_logical disk_written=false"),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "outcome": "accepted",
                "draftMode": "active_logical",
                "diskWritten": false,
                "traceSource": trace_source,
            })),
        );
    }
    Ok(serde_json::json!({ "accepted": true }))
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-003-EFFECT-DE-DE-DIFF-006
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT, ED-DECOR, WS-SAVE
 * rules:    BR-CORE-STATE-003
 * boundary: in=PendingBackgroundDiffAndOpenedTargetLogicalState | out=PendingLogicalStateReviewRouteAcknowledgement(noTerminalTransitionOrDiskWrite)
 */
/// 目标文档在后台卡片待裁决期间被打开后，ED 已先以同一载荷建立 LogicalState 并展示 GreenReview。
/// 本路由只确认该卡仍为 Pending，供前端把分流从 background 切到 LogicalState 路径；不得接受、
/// 不得写盘，也不得把预览动作伪装成裁决动作。
pub(crate) fn route_promote_pending_diff_on_open(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "WS_DIFF_ID_REQUIRED")?;
    let conn = lock_db(state)?;
    let current =
        crate::de::state_from_status(workspace::diff_apply::current_status(&conn, &diff_id)?);
    if current != crate::de::DiffState::Pending {
        return Err(IpcError::new(
            "DE_ILLEGAL_TRANSITION",
            &format!("diff 当前态 {current:?} 不可迁移到 LogicalState 审阅路径"),
            false,
            false,
        ));
    }
    Ok(serde_json::json!({ "diff_id": diff_id, "pending": true }))
}

fn extract_page_setup_from_style_ops(
    style_ops_json: Option<&str>,
) -> Result<Option<doc::native_docx::PageSetupMeta>, IpcError> {
    let Some(raw) = style_ops_json else {
        return Ok(None);
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Ok(None);
    };
    let ps_val = value
        .get("pageSetup")
        .or_else(|| value.get("payload").and_then(|p| p.get("pageSetup")));
    match ps_val {
        Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map(Some).map_err(|e| {
            IpcError::new(
                "DOC_PAGE_SETUP_INVALID",
                &format!("页面设置参数无效: {e}"),
                false,
                false,
            )
        }),
        _ => Ok(None),
    }
}

fn render_docx_bytes_from_stored_diff(
    after_content: &[u8],
    style_ops_json: Option<&str>,
) -> Result<Vec<u8>, IpcError> {
    let text = std::str::from_utf8(after_content).map_err(|e| {
        IpcError::new(
            "DOC_HTML_INVALID",
            &format!("docx 修改载荷必须是 UTF-8 HTML: {e}"),
            false,
            false,
        )
    })?;
    let page_setup = extract_page_setup_from_style_ops(style_ops_json)?;
    // DOCX 2.0 原生快速路径（零 HTML 解析）：
    // - 空载荷 → 原生空白包；
    // - 不含任何标签的纯文本载荷 → 按行直写原生段落。
    // 仍携带富文本 HTML 的载荷（编辑器产出的既有/新建文档后台 diff）继续走 HTML→DOCX 兼容路径，
    // 该路径的迁移依赖 DE 载荷契约改造，已在审计报告中登记为阻断项。
    if text.trim().is_empty() {
        return doc::native_docx::create_blank_docx_bytes(page_setup.as_ref());
    }
    if !text.contains('<') {
        let paragraphs: Vec<&str> = text.lines().collect();
        return doc::native_docx::create_structured_docx_bytes(&paragraphs, page_setup.as_ref());
    }
    doc::edit_chain::html_to_docx_with_page_setup(text, None, page_setup.as_ref())
}

pub(crate) fn background_review_baseline(
    conn: &Connection,
    diff_id: &str,
    doc: &types::DocRef,
    abs: &std::path::Path,
) -> Result<Option<u64>, IpcError> {
    if doc.doc_type == "pptx" {
        require_background_pptx(conn, &doc.workspace_id, &doc.rel_path)?;
        use rusqlite::OptionalExtension;
        let expected: String = conn.query_row(
            "SELECT o.base_sha256 FROM pptx_review_operations o JOIN pending_diffs d ON d.diff_id=o.diff_id WHERE d.diff_id=?1 AND d.workspace_id=?2 AND d.rel_path=?3",
            (diff_id,&doc.workspace_id,&doc.rel_path), |r| r.get(0)).optional().map_err(review_db_error)?
            .ok_or_else(|| IpcError::new("DE_PPTX_NOT_REPLAYABLE","缺少当前文稿的可核验基线",false,false))?;
        let bytes = read_review_base(&abs)?;
        check_review_base(&expected, &review_digest(&bytes))?;
        Ok(Some(workspace::save::content_hash(&bytes)))
    } else {
        // P0 安全阀（DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01 / BR-CORE-STATE-002）：
        // 所有非新建文档的后台落盘必须携带基线哈希进入 apply_diff 冲突守卫，
        // 彻底杜绝多张后台 Diff 卡接受时后者静默覆盖前者（a+b 被 a+c 覆写）。
        let stored = crate::de::store::load_payload_for_diff(conn, diff_id)?;
        if stored.is_new_doc {
            return Ok(None);
        }
        let expected = stored
            .base_disk_hash
            .as_deref()
            .and_then(|raw| raw.parse::<u64>().ok())
            .or_else(|| {
                stored
                    .before_snapshot
                    .as_deref()
                    .map(|before| workspace::save::content_hash(before.as_bytes()))
            });
        Ok(expected)
    }
}

/// 路由 `de.accept_diff`：后台/整篇 diff 经 SM-DE-01 守护（仅 Pending 可接受，三终态不可逆）
/// → apply_diff_sm 落盘（内部调用 workspace::diff_apply::apply_diff）→ 广播 SM-DE-01 转移；
/// 当前编辑器草稿路径使用 `de.accept_draft_diff`。此前的 `ws.apply_diff` IPC 入口已随孤儿路由清理删除。
/// 既有 BDocx 不允许走后台接受，避免绕过当前编辑器 HTML 草稿与 DOC 保存链。
/**
 * @GOV
 * codes:    BR-CORE-STATE-002-EFFECT-DE-DE-DIFF-007
 * type:     EFFECT
 * chain:    DE-DIFF, WS-DIFF-APPLY
 * rules:    BR-CORE-STATE-002
 * boundary: in=PendingDiffWithoutLogicalStateAndExplicitUserAccept | out=AtomicDiskStateWriteAndAcceptedDiffLifecycle
 */
pub(crate) fn route_accept_diff(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "WS_DIFF_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    // ① 集成：取当前持久态经 SM-DE-01 守护——非 Pending（已终态）不得接受，非法转移回错误不静默落盘。
    let cur = crate::de::state_from_status(workspace::diff_apply::current_status(&conn, &diff_id)?);
    let next = crate::de::transition(cur, crate::de::DiffEvent::UserAccept).ok_or_else(|| {
        IpcError::new(
            "DE_ILLEGAL_TRANSITION",
            &format!("diff 当前态 {cur:?} 不可接受（SM-DE-01 三终态不可逆）"),
            false,
            false,
        )
    })?;
    // ② 落盘：apply_diff 置 status=accepted，与 transition 给出的权威态 next=Accepted 一致。
    let stored = crate::de::store::load_payload_for_diff(&conn, &diff_id)?;
    let semantic_kind = stored
        .style_ops
        .as_deref()
        .and_then(|json| serde_json::from_str::<serde_json::Value>(json).ok())
        .and_then(|value| {
            value
                .get("kind")
                .and_then(|kind| kind.as_str())
                .map(str::to_string)
        });
    if semantic_kind.as_deref() == Some("image_ops") {
        return Err(IpcError::new(
            "DE_IMAGE_OPERATION_REQUIRES_LOGICAL_STATE",
            "ImageOperation 只能在当前活动 BDocx LogicalState 中应用，不能经后台 accept_diff 落盘。",
            false,
            false,
        ));
    }
    let rel_path = stored.rel_path.clone();
    if !can_accept_background_diff(&rel_path, stored.is_new_doc) {
        return Err(IpcError::new(
            "DE_BDOCX_DRAFT_REQUIRED",
            "既有 BDocx 修改必须先应用到当前编辑器草稿后接受，不能经后台 accept_diff 写入 docx。",
            false,
            false,
        ));
    }
    let abs = workspace::resolve_in_workspace(std::path::Path::new(&ws.root_path), &rel_path)?;
    let doc = crate::types::DocRef {
        workspace_id: ws.workspace_id,
        doc_type: doc_type_of(&rel_path),
        rel_path: rel_path.clone(),
    };
    let should_mark_bdocx = is_docx_rel_path(&rel_path)
        && (stored.is_new_doc
            || workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path));
    let mut docx_saving = None;
    let apply_content = if is_docx_rel_path(&rel_path) {
        let saving = doc::convert::transition(
            doc::convert::DocConvertState::Ready,
            doc::convert::DocConvertEvent::SaveDocx,
        )
        .expect("SM-DOC-01: Ready+SaveDocx→SaveConverting");
        emit_doc01(app, &rel_path, saving);
        docx_saving = Some(saving);
        match render_docx_bytes_from_stored_diff(&stored.after_content, stored.style_ops.as_deref())
        {
            Ok(bytes) => bytes,
            Err(e) => {
                let st = doc::convert::transition(
                    saving,
                    doc::convert::DocConvertEvent::SaveConvertFail,
                )
                .expect("SaveConverting+SaveConvertFail→SaveError");
                emit_doc01(app, &rel_path, st);
                return Err(e);
            }
        }
    } else {
        stored.after_content
    };
    let is_retry = request
        .params
        .get("retry")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    // 经 SM-WS-02 落盘机驱动 apply（广播 Applying→Applied/ApplyError），与 SM-DE-01 同 diff 实例。
    let baseline = background_review_baseline(&conn, &diff_id, &doc, &abs)?;
    let entry = match apply_diff_sm(
        app,
        &conn,
        &diff_id,
        &doc,
        &abs,
        &apply_content,
        baseline,
        is_retry,
    ) {
        Ok(entry) => {
            // DIFF-P2-04：原子落盘成功后再登记 BDocx 身份，避免写盘失败留下孤立 manifest 条目。
            if should_mark_bdocx {
                workspace::listing::mark_bdocx(std::path::Path::new(&ws.root_path), &rel_path)?;
            }
            if let Some(saving) = docx_saving {
                let st =
                    doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertOk)
                        .expect("SaveConverting+SaveConvertOk→Ready");
                emit_doc01(app, &rel_path, st);
            }
            entry
        }
        Err(e) => {
            if let Some(saving) = docx_saving {
                let st = doc::convert::transition(
                    saving,
                    doc::convert::DocConvertEvent::SaveConvertFail,
                )
                .expect("SaveConverting+SaveConvertFail→SaveError");
                emit_doc01(app, &rel_path, st);
            }
            return Err(e);
        }
    };
    // ③ 广播 SM-DE-01 转移（前端 deStore 投影，X-FORBID-007）。
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new(
            "SM-DE-01",
            &diff_id,
            &format!("{next:?}"),
            crate::de::is_terminal(next),
        ),
    );
    // D4（事件驱动过期 · BR-DE-STATE-002 / BR-DE-DATA-003）：后台落盘成功后，立即检查同路径下
    // 其余后台 pending diff 的磁盘基线，对已漂移者发出事件驱动过期，无需后台轮询定时器。
    if let Ok(expired_siblings) = sweep_background_expiry_on_event(
        &conn,
        &doc.workspace_id,
        std::path::Path::new(&ws.root_path),
        Some(&rel_path),
        None,
    ) {
        for (expired_id, reason) in expired_siblings {
            sm_events::emit_sm_state(
                app,
                sm_events::SmStatePayload::new("SM-DE-01", &expired_id, "Expired", true),
            );
            sm_events::emit_sm_state(
                app,
                sm_events::SmStatePayload::new("SM-WS-02", &expired_id, "Discarded", true),
            );
            if crate::ag::dev_log::track_a_enabled() {
                let (exp_trace_id, exp_session_id, exp_trace_source) =
                    resolve_diff_trace_context(&conn, &expired_id);
                crate::ag::dev_log::emit(
                    "AG_DE_WS",
                    "INFO",
                    exp_trace_id.as_deref(),
                    exp_session_id.as_deref(),
                    None,
                    "de.expired",
                    &format!("diff={expired_id} reason={reason} trigger=post_accept_event"),
                    None,
                    Some(serde_json::json!({
                        "diffId": expired_id,
                        "reason": reason,
                        "trigger": "post_accept_event",
                        "traceSource": exp_trace_source,
                    })),
                );
            }
        }
    }
    if crate::ag::dev_log::track_a_enabled() {
        let (trace_id, session_id, trace_source) =
            resolve_adjudicate_trace_context(&conn, &diff_id, request);
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            trace_id.as_deref(),
            session_id.as_deref(),
            None,
            "de.adjudicated",
            &format!("diff={diff_id} outcome=accepted draft_mode=background_disk disk_written=true"),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "outcome": "accepted",
                "draftMode": "background_disk",
                "diskWritten": true,
                "timelineNodeCreated": true,
                "traceSource": trace_source,
            })),
        );
    }
    ws_json(&entry)
}

/// 路由 `de.reject_diff`：经 SM-DE-01 守护（仅 Pending 可拒绝）→ ws.discard_diff(rejected) 不写文件、
/// 不记节点 → 广播 SM-DE-01 转移（终态不可逆，A-CORE-X-L-04 §5.4 Task 2-B）。
pub(crate) fn route_reject_diff<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "WS_DIFF_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let create_bundle = workspace::operation::load_create_document_bundle_by_diff(&conn, &diff_id)
        .map_err(|error| IpcError::new("WS_OPERATION_DB_ERROR", &error.to_string(), true, false))?;
    if create_bundle.is_some() {
        let logical_session_version = request
            .params
            .get("logicalSessionVersion")
            .and_then(|value| value.as_u64())
            .ok_or_else(|| {
                IpcError::new(
                    "WS_CREATE_BUNDLE_LOGICAL_BASE_REQUIRED",
                    "拒绝新建文档初始内容必须携带当前 LogicalState 版本",
                    false,
                    false,
                )
            })?;
        let logical_content_hash = str_param(
            request,
            "logicalContentHash",
            "WS_CREATE_BUNDLE_LOGICAL_BASE_REQUIRED",
        )?;
        match workspace::operation::discard_created_resource_if_guard_matches(
            &conn,
            &ws,
            &diff_id,
            logical_session_version,
            &logical_content_hash,
        ) {
            Ok(Some(entry)) => {
                discard_diff_sm(app, &conn, &diff_id, "rejected", None)?;
                sm_events::emit_sm_state(
                    app,
                    sm_events::SmStatePayload::new("SM-DE-01", &diff_id, "Rejected", true),
                );
                let response = serde_json::json!({
                    "diff_id": diff_id,
                    "status": "rejected",
                    "resource_discarded": true,
                    "workspace_timeline_entry_id": entry.entry_id,
                });
                drop(conn);
                if let Some(bundle) = &create_bundle {
                    ag::turn_events::finish_rejected_operation(state, &bundle.plan_id)?;
                }
                return Ok(response);
            }
            Ok(None) => {}
            Err(error) if error.code == "WS_CREATE_BUNDLE_BASELINE_ADVANCED" => {
                discard_diff_sm(app, &conn, &diff_id, "expired", Some(&error.code))?;
                sm_events::emit_sm_state(
                    app,
                    sm_events::SmStatePayload::new("SM-DE-01", &diff_id, "Expired", true),
                );
                let response = serde_json::json!({
                    "diff_id": diff_id,
                    "status": "expired",
                    "resource_discarded": false,
                    "reason": error.code,
                });
                drop(conn);
                if let Some(bundle) = &create_bundle {
                    ag::turn_events::finish_failed_operation(state, &bundle.plan_id, &error)?;
                }
                return Ok(response);
            }
            Err(error) => {
                drop(conn);
                if let Some(bundle) = &create_bundle {
                    ag::turn_events::finish_failed_operation(state, &bundle.plan_id, &error)?;
                }
                return Err(error);
            }
        }
    }
    // ① 集成：经 SM-DE-01 守护当前态——已终态不得重复拒绝。
    let cur = crate::de::state_from_status(workspace::diff_apply::current_status(&conn, &diff_id)?);
    let next = crate::de::transition(cur, crate::de::DiffEvent::UserReject).ok_or_else(|| {
        IpcError::new(
            "DE_ILLEGAL_TRANSITION",
            &format!("diff 当前态 {cur:?} 不可拒绝（SM-DE-01 三终态不可逆）"),
            false,
            false,
        )
    })?;
    // ② 落终态：经 SM-WS-02 驱动 discard（rejected，不写文件、不记节点）+ 广播。
    discard_diff_sm(app, &conn, &diff_id, "rejected", None)?;
    // ③ 广播 SM-DE-01 转移。
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new(
            "SM-DE-01",
            &diff_id,
            &format!("{next:?}"),
            crate::de::is_terminal(next),
        ),
    );
    if crate::ag::dev_log::track_a_enabled() {
        let (trace_id, session_id, trace_source) =
            resolve_adjudicate_trace_context(&conn, &diff_id, request);
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            trace_id.as_deref(),
            session_id.as_deref(),
            None,
            "de.adjudicated",
            &format!("diff={diff_id} outcome=rejected disk_written=false"),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "outcome": "rejected",
                "diskWritten": false,
                "traceSource": trace_source,
            })),
        );
    }
    Ok(serde_json::json!({ "diff_id": diff_id, "status": "rejected" }))
}

/// 路由 `de.expire_diff`：自动应用失败、锚失效、重叠覆盖（superseded_by_diff）或会话基线推进时结束 PendingDiff。
/// 该路径不写用户文档、不记时间轴节点，只经 SM-DE-01 / SM-WS-02 落 Expired，并输出结构化观测留痕（契约三 §1）。
pub(crate) fn route_expire_diff(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "WS_DIFF_ID_REQUIRED")?;
    let superseded_by = request
        .params
        .get("supersededByDiffId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let raw_reason = request
        .params
        .get("reason")
        .and_then(|v| v.as_str())
        .unwrap_or("expired");
    let terminal_reason = match superseded_by.as_deref() {
        Some(next_id) => format!("superseded_by_diff:{next_id}"),
        None => raw_reason.to_string(),
    };
    let conn = lock_db(state)?;
    let cur = crate::de::state_from_status(workspace::diff_apply::current_status(&conn, &diff_id)?);
    let next =
        crate::de::transition(cur, crate::de::DiffEvent::ExternalChange).ok_or_else(|| {
            IpcError::new(
                "DE_ILLEGAL_TRANSITION",
                &format!("diff 当前态 {cur:?} 不可过期（SM-DE-01 三终态不可逆）"),
                false,
                false,
            )
        })?;
    discard_diff_sm(app, &conn, &diff_id, "expired", Some(&terminal_reason))?;
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new(
            "SM-DE-01",
            &diff_id,
            &format!("{next:?}"),
            crate::de::is_terminal(next),
        ),
    );
    if crate::ag::dev_log::track_a_enabled() {
        let is_superseded = superseded_by.is_some();
        let event_name = if is_superseded {
            "de.superseded"
        } else {
            "de.expired"
        };
        let summary = match superseded_by.as_deref() {
            Some(next_id) => format!("diff={diff_id} outcome=superseded superseded_by={next_id}"),
            None => format!("diff={diff_id} outcome=expired reason={terminal_reason}"),
        };
        let req_turn_id = request
            .params
            .get("turnId")
            .or_else(|| request.params.get("traceId"))
            .and_then(|v| v.as_str());
        let req_session_id = request
            .params
            .get("sessionId")
            .and_then(|v| v.as_str());
        let (trace_id, session_id, trace_source) = resolve_expire_trace_context(
            &conn,
            &diff_id,
            superseded_by.as_deref(),
            req_turn_id,
            req_session_id,
        );
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            trace_id.as_deref(),
            session_id.as_deref(),
            None,
            event_name,
            &summary,
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "outcome": if is_superseded { "superseded" } else { "expired" },
                "reason": terminal_reason,
                "supersededByDiffId": superseded_by,
                "diskWritten": false,
                "traceSource": trace_source,
            })),
        );
    }
    Ok(serde_json::json!({
        "diff_id": diff_id,
        "status": "expired",
        "reason": terminal_reason,
        "superseded_by_diff_id": superseded_by,
    }))
}

/// 路由 `de.update_image_diff_snapshots`：把 ED 实际应用得到的图片前后快照补入既有
/// ImageOperation DiffPayload。载荷只能首次写入或同值幂等重试，不改变文档内容或 Diff 终态。
pub(crate) fn route_update_image_diff_snapshots(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "DE_DIFF_ID_REQUIRED")?;
    let before = request.params.get("before").ok_or_else(|| {
        IpcError::new(
            "DE_IMAGE_SNAPSHOT_REQUIRED",
            "缺少 before 图片快照",
            false,
            false,
        )
    })?;
    let after = request.params.get("after").ok_or_else(|| {
        IpcError::new(
            "DE_IMAGE_SNAPSHOT_REQUIRED",
            "缺少 after 图片快照",
            false,
            false,
        )
    })?;
    let affected_block_ids = request.params.get("affectedBlockIds").ok_or_else(|| {
        IpcError::new(
            "DE_IMAGE_SNAPSHOT_REQUIRED",
            "缺少 affectedBlockIds 图片锚列表",
            false,
            false,
        )
    })?;
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    workspace::diff_apply::persist_image_diff_snapshots(
        &conn,
        &ws.workspace_id,
        &diff_id,
        before,
        after,
        affected_block_ids,
    )?;
    Ok(serde_json::json!({ "persisted": true }))
}

/// 路由 `de.list_diffs`：活动 workspace 未裁决 diff 列表（重启恢复，复用 WS 持久化查询）。
/// DIFF-P0-05：无论按 `diffIds` 还是按 `status` 查询，统一经 `query_diff_details_by_ids` 补齐 `projection`
/// （含 `proposal_batch_id/group_index/group_count/before_text/after_text/ude_batch/host_kind/anchor`），
/// 消除前端 `loadPersistedDiffs` 读取不到 `projection` 而全量触发 `DE_PROPOSAL_BATCH_INVALID` 的契约断层。
pub(crate) fn route_list_diffs(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    if request.params.get("diffIds").is_some() {
        return route_list_diff_details(request, state);
    }
    let status = request.params.get("status").and_then(|v| v.as_str());
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    // D4（事件驱动过期 · 读取时校验）：拉取 pending 列表前保守检查纯后台 diff 的磁盘基线漂移。
    if status == Some("pending") {
        let _ = sweep_background_expiry_on_event(
            &conn,
            &ws.workspace_id,
            std::path::Path::new(&ws.root_path),
            None,
            None,
        );
    }
    let list = workspace::diff_apply::list_pending_diffs(&conn, &ws.workspace_id, status)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    if list.is_empty() {
        return Ok(serde_json::Value::Array(Vec::new()));
    }
    let diff_ids: Vec<String> = list.into_iter().map(|d| d.diff_id).collect();
    query_diff_details_by_ids(&conn, &ws.workspace_id, &diff_ids)
}

/// D4（事件驱动过期核心 · BR-DE-STATE-002）：
/// 仅检查无 LogicalState 的纯后台非新建 PendingDiff（避免误杀活跃编辑器草稿）；
/// 磁盘不可读或无基线哈希时经 `check_disk_external_change` 返回 `Undetectable` 保守保持 Pending。
pub(crate) fn sweep_background_expiry_on_event(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    ws_root: &std::path::Path,
    filter_rel_path: Option<&str>,
    timeout_ms: Option<i64>,
) -> Result<Vec<(String, &'static str)>, IpcError> {
    let rows = crate::de::lifecycle::list_pending(conn, workspace_id)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let now = now_millis();
    let effective_timeout = timeout_ms.unwrap_or(i64::MAX);
    let mut expired = Vec::new();

    for row in rows {
        if let Some(target_rel) = filter_rel_path {
            if row.rel_path != target_rel {
                continue;
            }
        }
        let Ok(stored) = crate::de::store::load_payload_for_diff(conn, &row.diff_id) else {
            continue;
        };
        if stored.is_new_doc {
            continue;
        }
        // 只对纯后台（draftMode=background 或缺省）且无活跃编辑会话的 diff 做磁盘基线过期校验；
        // 已有 LogicalState 的 current_editor/open_session/headless_session 走局部目标指纹守卫。
        let draft_mode = stored
            .style_ops
            .as_deref()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
            .and_then(|v| {
                v.get("_projection")
                    .and_then(|p| p.get("draftMode"))
                    .and_then(|m| m.as_str())
                    .map(str::to_string)
            });
        if matches!(
            draft_mode.as_deref(),
            Some("current_editor" | "open_session" | "headless_session")
        ) {
            continue;
        }
        let external = crate::de::lifecycle::check_disk_external_change(
            ws_root,
            &row.rel_path,
            stored.base_disk_hash.as_deref(),
        );
        let elapsed = now.saturating_sub(row.created_at);
        match crate::de::expiry::check_expiry(elapsed, effective_timeout, external) {
            crate::de::expiry::ExpiryDecision::Expire(reason) => {
                let terminal_reason = match reason {
                    crate::de::expiry::ExpiryReason::ExternalChange => "external_file_changed",
                    crate::de::expiry::ExpiryReason::Timeout => "timeout",
                };
                workspace::diff_apply::discard_diff(
                    conn,
                    &row.diff_id,
                    "expired",
                    Some(terminal_reason),
                )
                .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
                expired.push((row.diff_id, terminal_reason));
            }
            crate::de::expiry::ExpiryDecision::KeepPending => {}
        }
    }
    Ok(expired)
}

/// 路由 `de.check_expiry`（D4 事件驱动过期入口 · A-DE-I-P-01 §4 / BR-DE-STATE-002）：
/// 由前端/外部变更事件或文档重载按需触发，无后台轮询定时器；对过期项广播 `SM-DE-01 Expired` 与 `SM-WS-02 Discarded`。
pub(crate) fn route_check_expiry<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = request
        .params
        .get("relPath")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let timeout_ms = request.params.get("timeoutMs").and_then(|v| v.as_i64());
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let pending_before = crate::de::lifecycle::list_pending(&conn, &ws.workspace_id)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?
        .into_iter()
        .filter(|r| rel_path.map_or(true, |p| r.rel_path == p))
        .count();
    let expired = sweep_background_expiry_on_event(
        &conn,
        &ws.workspace_id,
        std::path::Path::new(&ws.root_path),
        rel_path,
        timeout_ms,
    )?;
    for (diff_id, reason) in &expired {
        sm_events::emit_sm_state(
            app,
            sm_events::SmStatePayload::new("SM-DE-01", diff_id, "Expired", true),
        );
        sm_events::emit_sm_state(
            app,
            sm_events::SmStatePayload::new("SM-WS-02", diff_id, "Discarded", true),
        );
        if crate::ag::dev_log::track_a_enabled() {
            let (trace_id, session_id, trace_source) = resolve_diff_trace_context(&conn, diff_id);
            crate::ag::dev_log::emit(
                "AG_DE_WS",
                "INFO",
                trace_id.as_deref(),
                session_id.as_deref(),
                None,
                "de.expired",
                &format!("diff={diff_id} reason={reason} trigger=check_expiry"),
                None,
                Some(serde_json::json!({
                    "diffId": diff_id,
                    "reason": reason,
                    "trigger": "check_expiry",
                    "traceSource": trace_source,
                })),
            );
        }
    }
    let expired_ids: Vec<&str> = expired.iter().map(|(id, _)| id.as_str()).collect();
    let reasons: serde_json::Map<String, serde_json::Value> = expired
        .iter()
        .map(|(id, r)| (id.clone(), serde_json::Value::String((*r).to_string())))
        .collect();
    Ok(serde_json::json!({
        "checked": pending_before,
        "expiredDiffIds": expired_ids,
        "reasons": reasons,
    }))
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-004
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001
 * boundary: in=agentHistoryDiffIds | out=diffDetailsForHistoryRestore(allStatusesNoPendingRevival) | consumer=BR-AG-PERSIST-001
 */
/// 历史 DiffCard 恢复查询：按 diff_id 返回 DE/WS 当前状态与展示投影，覆盖 pending/accepted/rejected/expired；
/// 找不到的 diff 由前端投只读不可用，不得默认复活为 pending。
pub(crate) fn route_list_diff_details(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let diff_ids = request
        .params
        .get("diffIds")
        .and_then(|v| v.as_array())
        .ok_or_else(|| IpcError::new("DE_DIFF_IDS_REQUIRED", "diffIds 必须是数组", false, false))?
        .iter()
        .filter_map(|v| v.as_str().map(str::trim))
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect::<Vec<_>>();
    if diff_ids.is_empty() {
        return Ok(serde_json::Value::Array(Vec::new()));
    }
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    query_diff_details_by_ids(&conn, &ws.workspace_id, &diff_ids)
}

fn query_diff_details_by_ids(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    diff_ids: &[String],
) -> Result<serde_json::Value, IpcError> {
    if diff_ids.is_empty() {
        return Ok(serde_json::Value::Array(Vec::new()));
    }
    let placeholders = (0..diff_ids.len())
        .map(|_| "?")
        .collect::<Vec<_>>()
        .join(",");
    // D3：优先联查现代 `pptx_review_ops`（`doc/pptx_agent.rs` 唯一生产真源），
    // 仅在历史/兼容测试行上回退读取已退役的 `pptx_review_operations`。
    let sql = format!(
        "SELECT d.diff_id, d.workspace_id, d.rel_path, d.status, d.effect_status, d.terminal_reason, d.created_at, \
                d.proposal_batch_id, d.group_index, d.group_count, \
                p.before_snapshot, CASE WHEN lower(d.rel_path) NOT LIKE '%.pptx' THEN p.after_content END, p.style_ops, \
                EXISTS(SELECT 1 FROM task_preview_checkpoints c WHERE c.diff_id=d.diff_id AND c.status IN ('awaiting_ack','acknowledged')) AS preview_checkpoint_required, \
                COALESCE(r.ops_json, o.operation_json), \
                COALESCE(r.source_diff_id, o.source_diff_id), \
                COALESCE((SELECT nr.diff_id FROM pptx_review_ops nr WHERE nr.source_diff_id=d.diff_id LIMIT 1), \
                         (SELECT n.diff_id FROM pptx_review_operations n WHERE n.source_diff_id=d.diff_id LIMIT 1)), \
                d.chat_session_id, d.turn_id, d.task_run_id \
         FROM pending_diffs d LEFT JOIN diff_payloads p ON p.payload_ref = d.payload_ref \
         LEFT JOIN pptx_review_ops r ON r.diff_id=d.diff_id \
         LEFT JOIN pptx_review_operations o ON o.diff_id=d.diff_id WHERE d.workspace_id = ? AND d.diff_id IN ({placeholders}) \
         ORDER BY d.created_at ASC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let mut bind_values: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(diff_ids.len() + 1);
    bind_values.push(&workspace_id);
    for id in diff_ids {
        bind_values.push(id);
    }
    let rows = stmt
        .query_map(rusqlite::params_from_iter(bind_values), |r| {
            let diff_id: String = r.get(0)?;
            let workspace_id: String = r.get(1)?;
            let rel_path: String = r.get(2)?;
            let status: String = r.get(3)?;
            let effect_status: String = r.get(4)?;
            let terminal_reason: Option<String> = r.get(5)?;
            let created_at: i64 = r.get(6)?;
            let proposal_batch_id: String = r.get(7)?;
            let group_index: u32 = r.get(8)?;
            let group_count: u32 = r.get(9)?;
            let before_snapshot: Option<String> = r.get(10)?;
            let after_content: Option<Vec<u8>> = r.get(11)?;
            let style_ops_json: Option<String> = r.get(12)?;
            let preview_checkpoint_required: bool = r.get(13)?;
            let pptx_json: Option<String> = r.get(14)?;
            let pptx_operation = pptx_json.as_deref().map(serde_json::from_str::<serde_json::Value>).transpose()
                .map_err(|error| rusqlite::Error::FromSqlConversionFailure(14,rusqlite::types::Type::Text,Box::new(error)))?;
            let source_diff_id: Option<String> = r.get(15)?;
            let successor_diff_id: Option<String> = r.get(16)?;
            let chat_session_id: Option<String> = r.get(17)?;
            let turn_id: Option<String> = r.get(18)?;
            let task_run_id: Option<String> = r.get(19)?;
            let summary = |field: &str| pptx_operation.as_ref().and_then(|op|op.get(field)).map(|v|
                v.as_str().map(str::to_owned).unwrap_or_else(||v.to_string()));
            let raw_style_ops = style_ops_json
                .as_deref()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
                .unwrap_or(serde_json::Value::Null);
            let table_ops = raw_style_ops
                .get("kind")
                .and_then(|kind| (kind == "table_ops").then_some(()))
                .and_then(|_| raw_style_ops.get("payload").cloned());
            let block_ops = raw_style_ops
                .get("kind")
                .and_then(|kind| (kind == "block_ops").then_some(()))
                .and_then(|_| raw_style_ops.get("payload").cloned());
            let image_ops = raw_style_ops
                .get("kind")
                .and_then(|kind| (kind == "image_ops").then_some(()))
                .and_then(|_| raw_style_ops.get("payload").cloned());
            let ude_batch = raw_style_ops
                .get("kind")
                .and_then(|kind| (kind == "ude_batch").then_some(()))
                .and_then(|_| raw_style_ops.get("payload").cloned());
            let style_ops_payload = if raw_style_ops
                .get("kind")
                .and_then(|kind| kind.as_str())
                == Some("style_ops")
            {
                raw_style_ops.get("payload").cloned()
            } else if raw_style_ops.is_array() {
                Some(raw_style_ops.clone())
            } else {
                None
            };
            let image_before = image_ops
                .as_ref()
                .and_then(|_| raw_style_ops.get("imageBefore").cloned());
            let image_after = image_ops
                .as_ref()
                .and_then(|_| raw_style_ops.get("imageAfter").cloned());
            let image_affected_block_ids = image_ops
                .as_ref()
                .and_then(|_| raw_style_ops.get("imageAffectedBlockIds").cloned());
            let projection_meta = raw_style_ops.get("_projection").cloned();
            let after_text = after_content
                .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                .unwrap_or_default();
            let block_id = block_ops
                .as_ref()
                .and_then(|payload| payload.get("operations"))
                .and_then(serde_json::Value::as_array)
                .and_then(|operations| operations.first())
                .and_then(|operation| operation.get("blockId"))
                .and_then(serde_json::Value::as_str)
                .map(str::to_string);
            let block_before_text = block_ops.as_ref().map(|payload| {
                payload["operations"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|operation| {
                        let id = operation["blockId"].as_str().unwrap_or("");
                        format!("{id}: {}", ag::block_ops::node_text(&operation["beforeNode"]))
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            });
            let block_after_text = block_ops.as_ref().map(|payload| {
                payload["operations"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|operation| {
                        let id = operation["blockId"].as_str().unwrap_or("");
                        format!("{id}: {}", ag::block_ops::node_text(&operation["afterNode"]))
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            });
            let default_pptx_anchor = pptx_operation.as_ref().map(|raw_op| {
                // PPT-1.2d：现代 `pptx_review_ops.ops_json` 为数组，兼容对象形态与嵌套 `refId` / `slidePart`
                let op = raw_op
                    .as_array()
                    .and_then(|arr| arr.first())
                    .unwrap_or(raw_op);
                let ref_id = op.get("refId").or_else(|| op.get("ref_id"));
                let slide_part = op
                    .get("slidePart")
                    .or_else(|| op.get("slide_part"))
                    .or_else(|| ref_id.and_then(|r| r.get("slidePart").or_else(|| r.get("slide_part"))))
                    .and_then(serde_json::Value::as_str);
                let slide_index_from_part = slide_part.and_then(|part| {
                    let digits: String = part
                        .rsplit('/')
                        .next()?
                        .strip_prefix("slide")?
                        .strip_suffix(".xml")?
                        .chars()
                        .take_while(|c| c.is_ascii_digit())
                        .collect();
                    digits.parse::<u64>().ok().map(|n| n.saturating_sub(1))
                });
                let slide_index = op
                    .get("slide_index")
                    .or_else(|| op.get("slideIndex"))
                    .and_then(serde_json::Value::as_u64)
                    .or_else(|| {
                        op.get("page")
                            .and_then(serde_json::Value::as_u64)
                            .map(|p| p.saturating_sub(1))
                    })
                    .or(slide_index_from_part)
                    .unwrap_or(0);
                let slide_id = op
                    .get("slide_id")
                    .or_else(|| op.get("slideId"))
                    .and_then(serde_json::Value::as_str)
                    .or(slide_part);
                let shape_id = op
                    .get("shape_id")
                    .or_else(|| op.get("shapeId"))
                    .or_else(|| op.get("target_shape_id"))
                    .or_else(|| op.get("id"))
                    .or_else(|| ref_id.and_then(|r| r.get("shapeId").or_else(|| r.get("shape_id"))))
                    .and_then(serde_json::Value::as_str);
                serde_json::json!({
                    "kind": "pptx_shape",
                    "slideIndex": slide_index,
                    "slideId": slide_id,
                    "slidePart": slide_part,
                    "shapeId": shape_id,
                })
            });
            let default_host_kind = if pptx_operation.is_some() {
                serde_json::json!("pptx")
            } else {
                serde_json::Value::Null
            };
            let resolved_patch_kind = projection_meta
                .as_ref()
                .and_then(|meta| meta.get("patchKind"))
                .and_then(|v| v.as_str())
                .unwrap_or(if pptx_operation.is_some() {
                    "pptx_operation"
                } else if block_ops.is_some() {
                    "block_ops"
                } else if table_ops.is_some() {
                    "table_ops"
                } else if image_ops.is_some() {
                    "image_ops"
                } else if ude_batch.is_some() {
                    "ude_batch"
                } else if style_ops_payload.is_some() {
                    "style_ops"
                } else {
                    "replace_document"
                });
            let resolved_host_kind = projection_meta
                .as_ref()
                .and_then(|meta| meta.get("hostKind"))
                .cloned()
                .unwrap_or(default_host_kind);
            let is_html_full_doc = resolved_host_kind.as_str() == Some("html_canvas")
                && resolved_patch_kind == "replace_document";
            let resolved_before_text = if is_html_full_doc {
                crate::de::normalize_diff_summary_text(&before_snapshot.clone().unwrap_or_default())
            } else {
                projection_meta
                    .as_ref()
                    .and_then(|meta| meta.get("beforeText"))
                    .and_then(|v| v.as_str())
                    .map(crate::de::normalize_diff_summary_text)
                    .unwrap_or_else(|| {
                        crate::de::normalize_diff_summary_text(
                            &summary("old")
                                .or(block_before_text)
                                .unwrap_or_else(|| before_snapshot.unwrap_or_default()),
                        )
                    })
            };
            let resolved_after_text = if is_html_full_doc && !after_text.is_empty() {
                crate::de::normalize_diff_summary_text(&after_text)
            } else {
                projection_meta
                    .as_ref()
                    .and_then(|meta| meta.get("afterText"))
                    .and_then(|v| v.as_str())
                    .map(crate::de::normalize_diff_summary_text)
                    .unwrap_or_else(|| {
                        crate::de::normalize_diff_summary_text(
                            &summary("new").or(block_after_text).unwrap_or(after_text),
                        )
                    })
            };
            let superseded_by_diff_id = terminal_reason
                .as_deref()
                .and_then(|r| r.strip_prefix("superseded_by_diff:"))
                .map(str::trim)
                .filter(|s| !s.is_empty());
            Ok(serde_json::json!({
                "diff_id": diff_id,
                "target": {
                    "workspace_id": workspace_id,
                    "doc_type": doc_type_of(&rel_path),
                    "rel_path": rel_path,
                },
                "status": status,
                "effect_status": effect_status,
                "terminal_reason": terminal_reason,
                "superseded_by_diff_id": superseded_by_diff_id,
                "source_diff_id": source_diff_id,
                "successor_diff_id": successor_diff_id,
                "pptx_operation": pptx_operation,
                "created_at": created_at,
                "chat_session_id": chat_session_id,
                "turn_id": turn_id,
                "task_run_id": task_run_id,
                "projection": {
                    "preview_checkpoint_required": preview_checkpoint_required,
                    "proposal_batch_id": proposal_batch_id,
                    "group_index": group_index,
                    "group_count": group_count,
                    "patch_kind": resolved_patch_kind,
                    "block_id": projection_meta.as_ref().and_then(|meta| meta.get("blockId")).cloned().unwrap_or_else(|| serde_json::json!(block_id)),
                    "host_kind": resolved_host_kind,
                    "anchor": projection_meta.as_ref().and_then(|meta| meta.get("anchor")).cloned().unwrap_or_else(|| default_pptx_anchor.unwrap_or(serde_json::Value::Null)),
                    "block_index": projection_meta.as_ref().and_then(|meta| meta.get("blockIndex")).cloned(),
                    "before_text": resolved_before_text,
                    "after_text": resolved_after_text,
                    "location_label": projection_meta.as_ref().and_then(|meta| meta.get("locationLabel")).cloned().unwrap_or_else(|| serde_json::json!("历史修改建议")),
                    "draft_mode": projection_meta.as_ref().and_then(|meta| meta.get("draftMode")).cloned().unwrap_or_else(|| serde_json::json!("background")),
                    "snapshot_source": projection_meta.as_ref().and_then(|meta| meta.get("snapshotSource")).cloned().unwrap_or_else(|| serde_json::json!("disk_snapshot")),
                    "base_session_version": projection_meta.as_ref().and_then(|meta| meta.get("baseSessionVersion")).cloned(),
                    "base_content_hash": projection_meta.as_ref().and_then(|meta| meta.get("baseContentHash")).cloned(),
                    "style_ops": style_ops_payload.unwrap_or(serde_json::Value::Null),
                    "block_ops": block_ops,
                    "table_ops": table_ops,
                    "image_ops": image_ops,
                    "ude_batch": ude_batch,
                    "image_before": image_before,
                    "image_after": image_after,
                    "image_affected_block_ids": image_affected_block_ids,
                }
            }))
        })
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let values = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::Value::Array(values))
}

/// 路由 `de.xlsx_list_proposals`：列出工作簿待裁决/已裁决提案并复验基线过期态（BR-DE-DATA-004）。
pub(crate) fn route_xlsx_list_proposals(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let ws = active_ws(state)?;
    let list = crate::de::xlsx_diff::list_xlsx_proposals(&ws.workspace_id, &rel_path)?;
    if let Ok(conn) = lock_db(state) {
        crate::de::xlsx_diff::sync_xlsx_proposals_to_db(&conn, &list);
    }
    Ok(serde_json::json!({ "proposals": list }))
}

/// 路由 `de.xlsx_pending_proposal_counts`：当前活动工作区待裁决工作簿提案计数（侧边栏徽标）。
pub(crate) fn route_xlsx_pending_proposal_counts(
    _request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let counts = crate::de::xlsx_diff::pending_xlsx_proposal_counts(&ws.workspace_id);
    Ok(serde_json::json!({ "counts": counts }))
}

/// 路由 `de.xlsx_accept_proposal`：显式接受工作簿提案进入会话（仍等待保存落盘，BR-DE-DATA-004），
/// 并同步 SQLite `pending_diffs` 与广播 `SM-DE-01 Accepted`（D2 / A-SYS-I-P-05）。
pub(crate) fn route_xlsx_accept_proposal<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let plan_id = str_param(request, "planId", "DE_XLSX_PLAN_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::de::xlsx_diff::accept_xlsx_proposal(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &plan_id,
    )?;
    if let Ok(conn) = lock_db(state) {
        let _ = crate::de::xlsx_diff::sync_xlsx_proposal_status_to_db(&conn, &res.proposal);
        if let Ok(all) = crate::de::xlsx_diff::list_xlsx_proposals(&ws.workspace_id, &res.proposal.rel_path) {
            crate::de::xlsx_diff::sync_xlsx_proposals_to_db(&conn, &all);
            for sibling in &all {
                if sibling.plan_id != plan_id && sibling.state == crate::de::xlsx_diff::XlsxProposalState::Expired {
                    sm_events::emit_sm_state(
                        app,
                        sm_events::SmStatePayload::new("SM-DE-01", &sibling.plan_id, "Expired", true),
                    );
                }
            }
        }
    }
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new("SM-DE-01", &plan_id, "Accepted", true),
    );
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("DE_XLSX_SERIALIZE_FAILED", &format!("序列化接受结果失败: {e}"), false, false)
    })
}

/// 路由 `de.xlsx_reject_proposal`：拒绝工作簿提案，仅移除提案层并保留手工输入（BR-DE-DATA-004），
/// 并同步 SQLite `pending_diffs` 与广播 `SM-DE-01 Rejected`。
pub(crate) fn route_xlsx_reject_proposal<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let plan_id = str_param(request, "planId", "DE_XLSX_PLAN_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::de::xlsx_diff::reject_xlsx_proposal(&ws.workspace_id, &plan_id)?;
    if let Ok(conn) = lock_db(state) {
        let _ = crate::de::xlsx_diff::sync_xlsx_proposal_status_to_db(&conn, &res.proposal);
    }
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new("SM-DE-01", &plan_id, "Rejected", true),
    );
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("DE_XLSX_SERIALIZE_FAILED", &format!("序列化拒绝结果失败: {e}"), false, false)
    })
}

#[cfg(test)]
mod image_diff_history_tests {
    use super::*;

    fn state_with_image_diff() -> AppState {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces \
             (workspace_id, root_path, is_active, opened_at) VALUES ('ws-image','/w',1,0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO diff_payloads \
             (payload_ref, workspace_id, rel_path, after_content, before_snapshot, is_new_doc, style_ops, created_at) \
             VALUES ('p-image','ws-image','notes/a.docx',X'','',0,?1,0)",
            [serde_json::json!({
                "kind": "image_ops",
                "payloadVersion": 1,
                "payload": {
                    "base": { "sessionVersion": 1, "contentHash": "h1" },
                    "operations": [{
                        "op": "delete_image",
                        "imageId": "image_0_abcd",
                        "fingerprint": "abcd"
                    }]
                }
            })
            .to_string()],
        )
        .unwrap();
        let diff = crate::types::PendingDiff {
            diff_id: "d-image".into(),
            proposal_batch_id: "d-image".into(),
            group_index: 1,
            group_count: 1,
            target: crate::types::DocRef {
                workspace_id: "ws-image".into(),
                rel_path: "notes/a.docx".into(),
                doc_type: "docx".into(),
            },
            origin_module: "AG".into(),
            status: crate::types::DiffStatus::Pending,
            payload_ref: "p-image".into(),
            created_at: 1,
        };
        workspace::diff_apply::persist_diff(&conn, &diff).unwrap();
        AppState {
            db: std::sync::Arc::new(Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn request(command: &str, params: serde_json::Value) -> CommandRequest {
        CommandRequest {
            command: command.to_string(),
            correlation_id: "test-image-history".into(),
            params,
        }
    }

    // covers: BR-DE-DATA-002
    #[test]
    fn image_snapshot_update_is_projected_back_into_history_details() {
        let state = state_with_image_diff();
        let before = serde_json::json!([{
            "imageId": "image_0_abcd",
            "fingerprint": "abcd",
            "ordinal": 0,
            "blockId": "b-img",
            "imagePos": 2,
            "standalone": true,
            "alt": "旧图",
            "width": "240",
            "height": null,
            "mediaRef": "media/image.png",
            "projectSourcePath": "images/image.png",
            "projectSourceHash": "a".repeat(64)
        }]);
        route_update_image_diff_snapshots(
            &request(
                "de.update_image_diff_snapshots",
                serde_json::json!({
                    "diffId": "d-image",
                    "before": before,
                    "after": [],
                    "affectedBlockIds": ["b-img"]
                }),
            ),
            &state,
        )
        .unwrap();

        let details = route_list_diff_details(
            &request(
                "de.list_diffs",
                serde_json::json!({ "diffIds": ["d-image"] }),
            ),
            &state,
        )
        .unwrap();
        assert_eq!(details[0]["projection"]["patch_kind"], "image_ops");
        assert_eq!(details[0]["projection"]["image_before"], before);
        assert_eq!(
            details[0]["projection"]["image_after"],
            serde_json::json!([])
        );
        assert_eq!(
            details[0]["projection"]["image_affected_block_ids"],
            serde_json::json!(["b-img"])
        );
    }

    // covers: BR-DE-STATE-001
    // 既有 BDocx 的接受必须确认当前编辑器草稿；新建 docx 和纯文本仍可走后台落盘。
    #[test]
    fn background_accept_disallows_existing_bdocx_but_allows_new_docx_creation() {
        assert!(!can_accept_background_diff("notes/a.docx", false));
        assert!(!can_accept_background_diff("notes/a.draft.docx", false));
        assert!(can_accept_background_diff("notes/new.docx", true));
        assert!(can_accept_background_diff("notes/a.md", false));
    }

    // covers: BR-DOC-DATA-002
    #[test]
    fn background_docx_diff_render_forwards_page_setup_from_style_ops() {
        let style_ops = serde_json::json!({
            "kind": "create_document_initial",
            "pageSetup": {
                "paperSize": "Letter",
                "orientation": "landscape",
                "marginTopMm": 20.0,
                "marginRightMm": 18.0,
                "marginBottomMm": 20.0,
                "marginLeftMm": 18.0,
                "columns": 2,
                "headerText": "后台新建页眉",
                "watermark": "DRAFT"
            }
        })
        .to_string();
        let bytes = render_docx_bytes_from_stored_diff(
            b"<h1>\xe6\x96\xb0\xe5\xbb\xba</h1><p>\xe6\xad\xa3\xe6\x96\x87</p>",
            Some(&style_ops),
        )
        .unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut doc_xml = String::new();
        std::io::Read::read_to_string(
            &mut archive.by_name("word/document.xml").unwrap(),
            &mut doc_xml,
        )
        .unwrap();
        assert!(doc_xml.contains(r#"w:orient="landscape""#));
        assert!(doc_xml.contains(r#"<w:cols w:num="2""#));

        let bad_style_ops = serde_json::json!({ "pageSetup": "invalid" }).to_string();
        let err =
            render_docx_bytes_from_stored_diff(b"<p>x</p>", Some(&bad_style_ops)).unwrap_err();
        assert_eq!(err.code, "DOC_PAGE_SETUP_INVALID");
    }

    // covers: BR-DE-DATA-001, BR-DE-DATA-002
    #[test]
    fn style_ops_and_replace_document_projection_replay_preserve_metadata() {
        let state = state_with_image_diff();
        {
            let conn = state.db.lock().unwrap();
            conn.execute(
                "INSERT INTO diff_payloads \
                 (payload_ref, workspace_id, rel_path, after_content, before_snapshot, is_new_doc, style_ops, created_at) \
                 VALUES ('p-style','ws-image','notes/b.docx',X'','before',0,?1,0)",
                [serde_json::json!({
                    "kind": "style_ops",
                    "payloadVersion": 1,
                    "payload": [{
                        "op": "set_mark",
                        "blockId": "b1",
                        "start": 0,
                        "end": 4,
                        "mark": { "type": "bold" }
                    }],
                    "_projection": {
                        "patchKind": "style_ops",
                        "blockId": "b1",
                        "beforeText": "原文",
                        "afterText": "原文（样式变更）",
                        "locationLabel": "第 1 段",
                        "draftMode": "current_editor",
                        "snapshotSource": "active_editor"
                    }
                })
                .to_string()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO diff_payloads \
                 (payload_ref, workspace_id, rel_path, after_content, before_snapshot, is_new_doc, style_ops, created_at) \
                 VALUES ('p-rdoc','ws-image','notes/c.md',?1,'old',0,?2,0)",
                rusqlite::params![
                    b"new".to_vec(),
                    serde_json::json!({
                        "_projection": {
                            "patchKind": "replace_document",
                            "beforeText": "old",
                            "afterText": "new",
                            "locationLabel": "整篇文档"
                        }
                    })
                    .to_string(),
                ],
            )
            .unwrap();
            for (diff_id, payload_ref, rel_path) in [
                ("d-style", "p-style", "notes/b.docx"),
                ("d-rdoc", "p-rdoc", "notes/c.md"),
            ] {
                let diff = crate::types::PendingDiff {
                    diff_id: diff_id.into(),
                    proposal_batch_id: diff_id.into(),
                    group_index: 1,
                    group_count: 1,
                    target: crate::types::DocRef {
                        workspace_id: "ws-image".into(),
                        rel_path: rel_path.into(),
                        doc_type: "md".into(),
                    },
                    origin_module: "AG".into(),
                    status: crate::types::DiffStatus::Pending,
                    payload_ref: payload_ref.into(),
                    created_at: 2,
                };
                workspace::diff_apply::persist_diff(&conn, &diff).unwrap();
            }
        }
        let result = route_list_diff_details(
            &request(
                "de.list_diffs",
                serde_json::json!({ "diffIds": ["d-style", "d-rdoc"] }),
            ),
            &state,
        )
        .unwrap();
        let arr = result.as_array().unwrap();
        let style_proj = &arr.iter().find(|d| d["diff_id"] == "d-style").unwrap()["projection"];
        assert_eq!(style_proj["patch_kind"], "style_ops");
        assert_eq!(style_proj["before_text"], "原文");
        assert_eq!(style_proj["location_label"], "第 1 段");
        assert_eq!(style_proj["style_ops"][0]["op"], "set_mark");
        assert_eq!(style_proj["style_ops"][0]["blockId"], "b1");

        let rdoc_proj = &arr.iter().find(|d| d["diff_id"] == "d-rdoc").unwrap()["projection"];
        assert_eq!(rdoc_proj["patch_kind"], "replace_document");
        assert!(rdoc_proj["style_ops"].is_null());
    }

    // covers: BR-CORE-STATE-002, BR-WS-STATE-001
    // P0 安全阀回归：未打开文档原内容 a，卡1(a+b)与卡2(a+c)同基于 a 生成；
    // 接受卡1落盘 a+b 后，接受卡2必触发 WS_SAVE_CONFLICT，绝不静默覆写为 a+c。
    #[test]
    fn background_accept_enforces_base_disk_hash_preventing_multi_diff_overwrite() {
        let dir = std::env::temp_dir().join(format!(
            "binder_p0_bg_baseline_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let abs = dir.join("note.md");
        std::fs::write(&abs, b"a").unwrap();

        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1', ?1, 1, 0)",
            [dir.to_string_lossy().as_ref()],
        )
        .unwrap();

        let doc = crate::types::DocRef {
            workspace_id: "ws1".into(),
            rel_path: "note.md".into(),
            doc_type: "md".into(),
        };
        for (diff_id, after) in [("d1", b"a+b".to_vec()), ("d2", b"a+c".to_vec())] {
            let payload_ref = format!("pl_{diff_id}");
            let payload = crate::de::generate::DiffPayload {
                target: doc.clone(),
                after_content: after,
                before_snapshot: Some("a".into()),
                is_new_doc: false,
                style_ops: None,
            };
            crate::de::store::persist_payload(&conn, &payload_ref, &payload).unwrap();
            let pending = crate::types::PendingDiff {
                diff_id: diff_id.into(),
                proposal_batch_id: diff_id.into(),
                group_index: 1,
                group_count: 1,
                target: doc.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref,
                created_at: 1,
            };
            workspace::diff_apply::persist_diff(&conn, &pending).unwrap();
        }

        // 卡 1：基线匹配 a → 成功落盘 a+b
        let b1 = background_review_baseline(&conn, "d1", &doc, &abs).unwrap();
        assert!(b1.is_some());
        workspace::diff_apply::apply_diff(&conn, "d1", &doc, &abs, b"a+b", b1).unwrap();
        assert_eq!(std::fs::read(&abs).unwrap(), b"a+b");

        // 卡 2：仍持有旧基线 a → 必被 WS_SAVE_CONFLICT 拦截，盘面保持 a+b
        let b2 = background_review_baseline(&conn, "d2", &doc, &abs).unwrap();
        assert!(b2.is_some());
        let err = workspace::diff_apply::apply_diff(&conn, "d2", &doc, &abs, b"a+c", b2)
            .unwrap_err();
        assert_eq!(err.code, "WS_SAVE_CONFLICT");
        assert_eq!(std::fs::read(&abs).unwrap(), b"a+b");

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DE-DATA-001, BR-DE-DATA-002, BR-DE-STATE-001
    #[test]
    fn list_diffs_by_status_returns_full_projection_html_truth_and_superseded_link() {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-f4','/tmp/ws-f4',1,0)",
            [],
        )
        .unwrap();
        let state = AppState {
            db: std::sync::Arc::new(Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
        };
        let full_html = format!("<html><body><p>{}</p></body></html>", "A".repeat(3200));
        let truncated_snippet = "<html><body><p>AA<!-- truncated (3200 chars) -->";
        {
            let conn = lock_db(&state).unwrap();
            let html_ops = serde_json::json!({
                "kind": "replace_document",
                "payloadVersion": 2,
                "_projection": {
                    "patchKind": "replace_document",
                    "hostKind": "html_canvas",
                    "beforeSummary": "<html><body><p>old</p></body></html>",
                    "afterSummary": truncated_snippet,
                    "afterText": truncated_snippet,
                    "locationLabel": "HTML-UDE 原子修改（1 项操作）",
                    "draftMode": "current_editor",
                }
            });
            let html_payload = crate::de::generate::DiffPayload {
                target: crate::types::DocRef {
                    workspace_id: "ws-f4".into(),
                    doc_type: "html".into(),
                    rel_path: "deck.html".into(),
                },
                after_content: full_html.as_bytes().to_vec(),
                before_snapshot: Some("<html><body><p>old</p></body></html>".into()),
                is_new_doc: false,
                style_ops: Some(html_ops.to_string()),
            };
            crate::de::store::persist_payload(&conn, "pl_html", &html_payload).unwrap();
            let pending_html = crate::types::PendingDiff {
                diff_id: "d-html-full".into(),
                proposal_batch_id: "batch-html".into(),
                group_index: 1,
                group_count: 1,
                target: html_payload.target.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref: "pl_html".into(),
                created_at: 10,
            };
            workspace::diff_apply::persist_diff(&conn, &pending_html).unwrap();

            // 已被合并覆盖的历史卡
            let old_payload = crate::de::generate::DiffPayload {
                target: crate::types::DocRef {
                    workspace_id: "ws-f4".into(),
                    doc_type: "docx".into(),
                    rel_path: "Q3.draft.docx".into(),
                },
                after_content: b"v1".to_vec(),
                before_snapshot: Some("v0".into()),
                is_new_doc: false,
                style_ops: None,
            };
            crate::de::store::persist_payload(&conn, "pl_old", &old_payload).unwrap();
            let old_diff = crate::types::PendingDiff {
                diff_id: "d-old-sup".into(),
                proposal_batch_id: "batch-old".into(),
                group_index: 1,
                group_count: 1,
                target: old_payload.target.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref: "pl_old".into(),
                created_at: 11,
            };
            workspace::diff_apply::persist_diff(&conn, &old_diff).unwrap();
            workspace::diff_apply::discard_diff(
                &conn,
                "d-old-sup",
                "expired",
                Some("superseded_by_diff:d-new-sup"),
            )
            .unwrap();
        }

        // DIFF-P0-05 + DIFF-P0-01：按 status="pending" 查询必须返回 projection，且 html_canvas 返回完整 after_content
        let pending_list = route_list_diffs(
            &request("de.list_diffs", serde_json::json!({ "status": "pending" })),
            &state,
        )
        .unwrap();
        let arr = pending_list.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["diff_id"], "d-html-full");
        assert_eq!(arr[0]["projection"]["proposal_batch_id"], "batch-html");
        assert_eq!(arr[0]["projection"]["after_text"], full_html);

        // DIFF-P1-13：superseded_by_diff:<id> 还原为 superseded_by_diff_id
        let sup_details = route_list_diff_details(
            &request("de.list_diffs", serde_json::json!({ "diffIds": ["d-old-sup"] })),
            &state,
        )
        .unwrap();
        assert_eq!(sup_details[0]["terminal_reason"], "superseded_by_diff:d-new-sup");
        assert_eq!(sup_details[0]["superseded_by_diff_id"], "d-new-sup");
    }

    #[test]
    fn route_generate_diff_persists_payload_and_pending_row_atomically() {
        let dir = std::env::temp_dir().join(format!("binder_de_gen_tx_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES (?1, ?2, 1, 1)",
            ("ws-gen-tx", dir.to_string_lossy().as_ref()),
        )
        .unwrap();
        let state = AppState {
            db: std::sync::Arc::new(Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
        };

        let created = route_generate_diff(
            &request(
                "de.generate_diff",
                serde_json::json!({
                    "relPath": "notes/tx.txt",
                    "afterContent": "after text",
                    "beforeSnapshot": "before text",
                }),
            ),
            &state,
        )
        .unwrap();
        let diff_id = created["diff_id"].as_str().unwrap().to_string();
        assert_eq!(created["status"], "pending");

        let conn = state.db.lock().unwrap();
        let stored = crate::de::store::load_payload_for_diff(&conn, &diff_id).unwrap();
        assert_eq!(stored.rel_path, "notes/tx.txt");
        assert_eq!(stored.after_content, b"after text");
        assert_eq!(stored.before_snapshot.as_deref(), Some("before text"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DE-STATE-002
    #[test]
    fn event_driven_expiry_expires_drifted_background_diff_conservatively() {
        let dir = std::env::temp_dir().join(format!("binder_de_d4_ev_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file_a = dir.join("bg_drifted.txt");
        let file_b = dir.join("editor_draft.txt");
        std::fs::write(&file_a, b"v1").unwrap();
        std::fs::write(&file_b, b"v1").unwrap();
        let h_v1 = workspace::save::content_hash(b"v1").to_string();

        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES (?1, ?2, 1, 1)",
            ("ws-d4", dir.to_string_lossy().as_ref()),
        )
        .unwrap();

        // 1) 纯后台 diff（随后文件被外部改写为 v2 → 应过期）
        let p_bg = crate::de::generate::DiffPayload {
            target: crate::types::DocRef {
                workspace_id: "ws-d4".into(),
                doc_type: "txt".into(),
                rel_path: "bg_drifted.txt".into(),
            },
            after_content: b"ai".to_vec(),
            before_snapshot: Some("v1".into()),
            is_new_doc: false,
            style_ops: None,
        };
        crate::de::store::persist_payload(&conn, "pl_bg_d4", &p_bg).unwrap();
        conn.execute(
            "UPDATE diff_payloads SET base_disk_hash=?1 WHERE payload_ref='pl_bg_d4'",
            [&h_v1],
        )
        .unwrap();
        workspace::diff_apply::persist_diff(
            &conn,
            &crate::types::PendingDiff {
                diff_id: "d-bg-drifted".into(),
                proposal_batch_id: "b1".into(),
                group_index: 1,
                group_count: 1,
                target: p_bg.target.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref: "pl_bg_d4".into(),
                created_at: 100,
            },
        )
        .unwrap();

        // 2) 缺失文件（检测不可得 → 保守保持 Pending）
        let p_miss = crate::de::generate::DiffPayload {
            target: crate::types::DocRef {
                workspace_id: "ws-d4".into(),
                doc_type: "txt".into(),
                rel_path: "missing.txt".into(),
            },
            after_content: b"ai".to_vec(),
            before_snapshot: Some("v1".into()),
            is_new_doc: false,
            style_ops: None,
        };
        crate::de::store::persist_payload(&conn, "pl_miss_d4", &p_miss).unwrap();
        conn.execute(
            "UPDATE diff_payloads SET base_disk_hash=?1 WHERE payload_ref='pl_miss_d4'",
            [&h_v1],
        )
        .unwrap();
        workspace::diff_apply::persist_diff(
            &conn,
            &crate::types::PendingDiff {
                diff_id: "d-bg-missing".into(),
                proposal_batch_id: "b2".into(),
                group_index: 1,
                group_count: 1,
                target: p_miss.target.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref: "pl_miss_d4".into(),
                created_at: 100,
            },
        )
        .unwrap();

        // 3) 活跃编辑器草稿（draftMode=current_editor → 不受磁盘检查误杀）
        let p_ed = crate::de::generate::DiffPayload {
            target: crate::types::DocRef {
                workspace_id: "ws-d4".into(),
                doc_type: "txt".into(),
                rel_path: "editor_draft.txt".into(),
            },
            after_content: b"ai".to_vec(),
            before_snapshot: Some("v1".into()),
            is_new_doc: false,
            style_ops: Some(
                serde_json::json!({ "_projection": { "draftMode": "current_editor" } }).to_string(),
            ),
        };
        crate::de::store::persist_payload(&conn, "pl_ed_d4", &p_ed).unwrap();
        conn.execute(
            "UPDATE diff_payloads SET base_disk_hash=?1 WHERE payload_ref='pl_ed_d4'",
            [&h_v1],
        )
        .unwrap();
        workspace::diff_apply::persist_diff(
            &conn,
            &crate::types::PendingDiff {
                diff_id: "d-editor-draft".into(),
                proposal_batch_id: "b3".into(),
                group_index: 1,
                group_count: 1,
                target: p_ed.target.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref: "pl_ed_d4".into(),
                created_at: 100,
            },
        )
        .unwrap();

        // 外部改写两个文件为 v2
        std::fs::write(&file_a, b"v2").unwrap();
        std::fs::write(&file_b, b"v2").unwrap();

        let expired = sweep_background_expiry_on_event(&conn, "ws-d4", &dir, None, None).unwrap();
        assert_eq!(expired, vec![("d-bg-drifted".to_string(), "external_file_changed")]);
        assert_eq!(
            workspace::diff_apply::current_status(&conn, "d-bg-drifted").unwrap(),
            crate::types::DiffStatus::Expired
        );
        assert_eq!(
            workspace::diff_apply::current_status(&conn, "d-bg-missing").unwrap(),
            crate::types::DiffStatus::Pending
        );
        assert_eq!(
            workspace::diff_apply::current_status(&conn, "d-editor-draft").unwrap(),
            crate::types::DiffStatus::Pending
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DE-STATE-001
    #[test]
    fn resolve_diff_trace_context_backfills_turn_and_session_from_proposal_batch_and_payload() {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws-f7','/tmp/ws-f7',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_sessions (session_id, workspace_id, title, mode, archived, open_index, is_active, created_at, updated_at) VALUES ('sess-f7','ws-f7','t','edit',0,0,1,1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_turns (turn_id, workspace_id, session_id, status, created_at, updated_at, payload_ref) VALUES ('turn-f7-batch','ws-f7','sess-f7','completed',1,1,'')",
            [],
        )
        .unwrap();

        // 1) 来自 proposal_batches.turn_id + agent_turns.session_id
        let batch = crate::types::ProposalBatch {
            proposal_batch_id: "batch-f7".into(),
            workspace_id: "ws-f7".into(),
            turn_id: Some("turn-f7-batch".into()),
            tool_call_id: Some("call-1".into()),
            grouping_version: 1,
            created_at: 1,
        };
        let payload = crate::de::generate::DiffPayload {
            target: crate::types::DocRef {
                workspace_id: "ws-f7".into(),
                doc_type: "docx".into(),
                rel_path: "a.docx".into(),
            },
            after_content: b"after".to_vec(),
            before_snapshot: Some("before".into()),
            is_new_doc: false,
            style_ops: None,
        };
        let pending = crate::types::PendingDiff {
            diff_id: "d-f7-batch".into(),
            proposal_batch_id: "batch-f7".into(),
            group_index: 1,
            group_count: 1,
            target: payload.target.clone(),
            origin_module: "AG".into(),
            status: crate::types::DiffStatus::Pending,
            payload_ref: "pl_f7_batch".into(),
            created_at: 1,
        };
        crate::de::store::persist_proposal_batch(&conn, &batch, &[("pl_f7_batch".into(), payload, pending)]).unwrap();
        assert_eq!(
            resolve_diff_trace_context(&conn, "d-f7-batch"),
            (Some("turn-f7-batch".into()), Some("sess-f7".into()), "proposal_batches")
        );

        // 2) 回退到 diff_payloads.style_ops._projection.turnId
        let p2 = crate::de::generate::DiffPayload {
            target: crate::types::DocRef {
                workspace_id: "ws-f7".into(),
                doc_type: "txt".into(),
                rel_path: "b.txt".into(),
            },
            after_content: b"after".to_vec(),
            before_snapshot: Some("before".into()),
            is_new_doc: false,
            style_ops: Some(serde_json::json!({ "_projection": { "turnId": "turn-f7-payload" } }).to_string()),
        };
        crate::de::store::persist_payload(&conn, "pl_f7_payload", &p2).unwrap();
        workspace::diff_apply::persist_diff(
            &conn,
            &crate::types::PendingDiff {
                diff_id: "d-f7-payload".into(),
                proposal_batch_id: "no-batch-row".into(),
                group_index: 1,
                group_count: 1,
                target: p2.target.clone(),
                origin_module: "AG".into(),
                status: crate::types::DiffStatus::Pending,
                payload_ref: "pl_f7_payload".into(),
                created_at: 2,
            },
        )
        .unwrap();
        assert_eq!(
            resolve_diff_trace_context(&conn, "d-f7-payload"),
            (Some("turn-f7-payload".into()), None, "diff_payloads")
        );

        // 3) 均无来源时诚实返回 (None, None, "none")
        assert_eq!(
            resolve_diff_trace_context(&conn, "d-f7-nonexistent"),
            (None, None, "none")
        );

        // 4) F6（Wave 2）：旧 diff 未挂 proposal_batches.turn_id 时，优先透传请求 turnId，其次从 superseded_by 新 diff 回查
        assert_eq!(
            resolve_expire_trace_context(
                &conn,
                "d-f7-nonexistent",
                Some("d-f7-batch"),
                Some("turn-f7-batch"),
                None
            ),
            (Some("turn-f7-batch".into()), Some("sess-f7".into()), "request_param")
        );
        assert_eq!(
            resolve_expire_trace_context(&conn, "d-f7-nonexistent", Some("d-f7-batch"), None, None),
            (Some("turn-f7-batch".into()), Some("sess-f7".into()), "superseded_by_diff")
        );

        // 5) Wave 5 F6：无 proposal_batches 关联的 CreateDocumentBundle 初始 Diff 回查 workspace_operation_plans.source_turn_id
        conn.execute(
            "INSERT INTO agent_turns (turn_id, workspace_id, session_id, status, created_at, updated_at, payload_ref) VALUES ('turn-f6-bundle','ws-f7','sess-f7','completed',3,3,'')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO workspace_operation_plans (plan_id, workspace_id, task_run_id, source_turn_id, plan_json, idempotency_key, status, created_at, updated_at) VALUES ('plan-f6','ws-f7','run-f6','turn-f6-bundle','{}','idem-f6','completed',3,3)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO create_document_bundles (plan_id, workspace_id, target_rel_path, initial_content_ref, operation_id, initial_diff_id, guard_ref, status, created_at, updated_at) VALUES ('plan-f6','ws-f7','notes.md','ref-f6','op-f6','d-f6-bundle',NULL,'initial_diff_projected',3,3)",
            [],
        )
        .unwrap();
        assert_eq!(
            resolve_diff_trace_context(&conn, "d-f6-bundle"),
            (Some("turn-f6-bundle".into()), Some("sess-f7".into()), "create_document_bundles")
        );

        // 6) Wave 5 F6：仅落 agent_turn_events(diff_proposed) 的 Diff 兜底回查 turn_id + session_id
        conn.execute(
            "INSERT INTO agent_turn_events (event_id, workspace_id, session_id, turn_id, seq, kind, payload_version, payload_json, occurred_at) VALUES ('ev-f6-diff','ws-f7','sess-f7','turn-f6-event',1,'diff_proposed',2,'{\"diffId\":\"d-f6-event\",\"relPath\":\"c.md\"}',4)",
            [],
        )
        .unwrap();
        assert_eq!(
            resolve_diff_trace_context(&conn, "d-f6-event"),
            (Some("turn-f6-event".into()), Some("sess-f7".into()), "agent_turn_events")
        );

        // 7) Wave 5 F6：resolve_adjudicate_trace_context 支持请求参数 turnId/traceId 兜底
        let req_with_turn = CommandRequest {
            command: "de.accept_diff".into(),
            params: serde_json::json!({ "diffId": "d-f7-nonexistent", "turnId": "turn-f7-batch" }),
            correlation_id: "corr-f6".into(),
        };
        assert_eq!(
            resolve_adjudicate_trace_context(&conn, "d-f7-nonexistent", &req_with_turn),
            (Some("turn-f7-batch".into()), Some("sess-f7".into()), "request_param")
        );
    }
}
