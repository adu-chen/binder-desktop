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

    let conn = lock_db(state)?;
    crate::de::store::persist_payload(&conn, &payload_ref, &payload)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    workspace::diff_apply::persist_diff(&conn, &pending)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    if crate::ag::dev_log::track_a_enabled() {
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            None,
            None,
            None,
            "de.proposal_created",
            &format!("diff={diff_id} format={}", proposal.target.doc_type),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "format": proposal.target.doc_type,
                "targetPathHash": crate::ag::dev_log::workspace_hash(std::path::Path::new(&proposal.target.rel_path)),
                "status": "pending",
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
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            None,
            None,
            None,
            "de.adjudicated",
            &format!("diff={diff_id} outcome=accepted draft_mode=active_logical disk_written=false"),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "outcome": "accepted",
                "draftMode": "active_logical",
                "diskWritten": false,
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
    if should_mark_bdocx {
        workspace::listing::mark_bdocx(std::path::Path::new(&ws.root_path), &rel_path)?;
    }
    // 经 SM-WS-02 落盘机驱动 apply（广播 Applying→Applied/ApplyError），与 SM-DE-01 同 diff 实例。
    let baseline = background_review_baseline(&conn, &diff_id, &doc, &abs)?;
    let entry = match apply_diff_sm(app, &conn, &diff_id, &doc, &abs, &apply_content, baseline) {
        Ok(entry) => {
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
    if crate::ag::dev_log::track_a_enabled() {
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            None,
            None,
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
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            "INFO",
            None,
            None,
            None,
            "de.adjudicated",
            &format!("diff={diff_id} outcome=rejected disk_written=false"),
            None,
            Some(serde_json::json!({
                "diffId": diff_id,
                "outcome": "rejected",
                "diskWritten": false,
            })),
        );
    }
    Ok(serde_json::json!({ "diff_id": diff_id, "status": "rejected" }))
}

/// 路由 `de.expire_diff`：自动应用失败、锚失效或会话基线推进时结束 PendingDiff。
/// 该路径不写用户文档、不记时间轴节点，只经 SM-DE-01 / SM-WS-02 落 Expired。
pub(crate) fn route_expire_diff(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle,
) -> Result<serde_json::Value, IpcError> {
    let diff_id = str_param(request, "diffId", "WS_DIFF_ID_REQUIRED")?;
    let reason = request
        .params
        .get("reason")
        .and_then(|v| v.as_str())
        .unwrap_or("expired")
        .to_string();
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
    discard_diff_sm(app, &conn, &diff_id, "expired", Some(&reason))?;
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new(
            "SM-DE-01",
            &diff_id,
            &format!("{next:?}"),
            crate::de::is_terminal(next),
        ),
    );
    Ok(serde_json::json!({ "diff_id": diff_id, "status": "expired", "reason": reason }))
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
    let list = workspace::diff_apply::list_pending_diffs(&conn, &ws.workspace_id, status)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    ws_json(&list)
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
    let placeholders = (0..diff_ids.len())
        .map(|_| "?")
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT d.diff_id, d.workspace_id, d.rel_path, d.status, d.effect_status, d.terminal_reason, d.created_at, \
                d.proposal_batch_id, d.group_index, d.group_count, \
                p.before_snapshot, CASE WHEN lower(d.rel_path) NOT LIKE '%.pptx' THEN p.after_content END, p.style_ops, \
                EXISTS(SELECT 1 FROM task_preview_checkpoints c WHERE c.diff_id=d.diff_id AND c.status IN ('awaiting_ack','acknowledged')) AS preview_checkpoint_required, o.operation_json, o.source_diff_id, \
                (SELECT n.diff_id FROM pptx_review_operations n WHERE n.source_diff_id=d.diff_id) \
         FROM pending_diffs d LEFT JOIN diff_payloads p ON p.payload_ref = d.payload_ref \
         LEFT JOIN pptx_review_operations o ON o.diff_id=d.diff_id WHERE d.workspace_id = ? AND d.diff_id IN ({placeholders}) \
         ORDER BY d.created_at ASC"
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let mut bind_values: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(diff_ids.len() + 1);
    bind_values.push(&ws.workspace_id);
    for id in &diff_ids {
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
            let default_pptx_anchor = pptx_operation.as_ref().map(|op| {
                let slide_index = op
                    .get("slide_index")
                    .or_else(|| op.get("slideIndex"))
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(0);
                let slide_id = op
                    .get("slide_id")
                    .or_else(|| op.get("slideId"))
                    .and_then(serde_json::Value::as_str);
                let shape_id = op
                    .get("shape_id")
                    .or_else(|| op.get("shapeId"))
                    .or_else(|| op.get("target_shape_id"))
                    .and_then(serde_json::Value::as_str);
                serde_json::json!({
                    "kind": "pptx_shape",
                    "slideIndex": slide_index,
                    "slideId": slide_id,
                    "shapeId": shape_id,
                })
            });
            let default_host_kind = if pptx_operation.is_some() {
                serde_json::json!("pptx")
            } else {
                serde_json::Value::Null
            };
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
                "source_diff_id": source_diff_id,
                "successor_diff_id": successor_diff_id,
                "pptx_operation": pptx_operation,
                "created_at": created_at,
                "projection": {
                    "preview_checkpoint_required": preview_checkpoint_required,
                    "proposal_batch_id": proposal_batch_id,
                    "group_index": group_index,
                    "group_count": group_count,
                    "patch_kind": projection_meta.as_ref().and_then(|meta| meta.get("patchKind")).cloned().unwrap_or_else(|| serde_json::json!(if pptx_operation.is_some() {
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
                    })),
                    "block_id": projection_meta.as_ref().and_then(|meta| meta.get("blockId")).cloned().unwrap_or_else(|| serde_json::json!(block_id)),
                    "host_kind": projection_meta.as_ref().and_then(|meta| meta.get("hostKind")).cloned().unwrap_or(default_host_kind),
                    "anchor": projection_meta.as_ref().and_then(|meta| meta.get("anchor")).cloned().unwrap_or_else(|| default_pptx_anchor.unwrap_or(serde_json::Value::Null)),
                    "block_index": projection_meta.as_ref().and_then(|meta| meta.get("blockIndex")).cloned(),
                    "before_text": projection_meta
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
                        }),
                    "after_text": projection_meta
                        .as_ref()
                        .and_then(|meta| meta.get("afterText"))
                        .and_then(|v| v.as_str())
                        .map(crate::de::normalize_diff_summary_text)
                        .unwrap_or_else(|| {
                            crate::de::normalize_diff_summary_text(
                                &summary("new").or(block_after_text).unwrap_or(after_text),
                            )
                        }),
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
    Ok(serde_json::json!({ "proposals": list }))
}

/// 路由 `de.xlsx_pending_proposal_counts`：全工作区待裁决工作簿提案计数（侧边栏徽标）。
pub(crate) fn route_xlsx_pending_proposal_counts(
    _request: &CommandRequest,
    _state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let counts = crate::de::xlsx_diff::pending_xlsx_proposal_counts();
    Ok(serde_json::json!({ "counts": counts }))
}

/// 路由 `de.xlsx_accept_proposal`：显式接受工作簿提案进入会话（仍等待保存落盘，BR-DE-DATA-004）。
pub(crate) fn route_xlsx_accept_proposal(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let plan_id = str_param(request, "planId", "DE_XLSX_PLAN_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::de::xlsx_diff::accept_xlsx_proposal(
        std::path::Path::new(&ws.root_path),
        &ws.workspace_id,
        &plan_id,
    )?;
    serde_json::to_value(res).map_err(|e| {
        IpcError::new("DE_XLSX_SERIALIZE_FAILED", &format!("序列化接受结果失败: {e}"), false, false)
    })
}

/// 路由 `de.xlsx_reject_proposal`：拒绝工作簿提案，仅移除提案层并保留手工输入（BR-DE-DATA-004）。
pub(crate) fn route_xlsx_reject_proposal(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let plan_id = str_param(request, "planId", "DE_XLSX_PLAN_ID_REQUIRED")?;
    let ws = active_ws(state)?;
    let res = crate::de::xlsx_diff::reject_xlsx_proposal(&ws.workspace_id, &plan_id)?;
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
}
