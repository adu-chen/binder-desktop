//! PI-WS-06 · WorkspaceOperation 持久化与状态机内核 · WS-OPERATION / SM-WS-04
//!
//! 本模块持有不可变计划、生命周期转移、逐项回执、恢复载荷与 CreateDocumentBundle 绑定。
//! 文件系统执行必须经后续 execute_operation 受控入口；低层 fileops 不构成 Agent 授权。

use crate::ipc::IpcError;
use crate::types::{
    CreateDocumentBundle, CreateDocumentRejectionGuard, DocRef, WorkspaceOperationConsequences,
    WorkspaceOperationEntry, WorkspaceOperationItem, WorkspaceOperationItemReceipt,
    WorkspaceOperationItemStatus, WorkspaceOperationKind, WorkspaceOperationPlan,
    WorkspaceOperationReceipt, WorkspaceOperationStatus, WorkspaceRef, WorkspaceResourceBaseline,
    WorkspaceResourceKind,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

static OPERATION_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct WorkspaceOperationProgress {
    item_receipts: Vec<WorkspaceOperationItemReceipt>,
    compensation_receipts: Vec<WorkspaceOperationItemReceipt>,
}

fn upsert_progress_receipt(
    receipts: &mut Vec<WorkspaceOperationItemReceipt>,
    receipt: WorkspaceOperationItemReceipt,
) {
    if let Some(existing) = receipts
        .iter_mut()
        .find(|existing| existing.item_id == receipt.item_id)
    {
        *existing = receipt;
    } else {
        receipts.push(receipt);
        receipts.sort_by_key(|value| value.seq);
    }
}

fn trace_operation(
    event: &str,
    plan_id: &str,
    operation_id: Option<&str>,
    item_seq: Option<u32>,
    status_or_code: Option<&str>,
) {
    eprintln!(
        "[workspace-operation] {}",
        serde_json::json!({
            "event": event,
            "plan_id": plan_id,
            "operation_id": operation_id,
            "item_seq": item_seq,
            "status_or_code": status_or_code,
        })
    );
}

fn generated_id(prefix: &str) -> String {
    format!(
        "{prefix}-{}-{}",
        now_millis(),
        OPERATION_SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

fn encode<T: serde::Serialize>(value: &T) -> rusqlite::Result<String> {
    serde_json::to_string(value).map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))
}

fn decode<T: serde::de::DeserializeOwned>(value: &str) -> rusqlite::Result<T> {
    serde_json::from_str(value).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn status_text(status: WorkspaceOperationStatus) -> &'static str {
    match status {
        WorkspaceOperationStatus::Planning => "planning",
        WorkspaceOperationStatus::WaitingConfirm => "waiting_confirm",
        WorkspaceOperationStatus::Revalidating => "revalidating",
        WorkspaceOperationStatus::Executing => "executing",
        WorkspaceOperationStatus::AwaitingContent => "awaiting_content",
        WorkspaceOperationStatus::Compensating => "compensating",
        WorkspaceOperationStatus::Completed => "completed",
        WorkspaceOperationStatus::Rejected => "rejected",
        WorkspaceOperationStatus::Expired => "expired",
        WorkspaceOperationStatus::FailedCompensated => "failed_compensated",
        WorkspaceOperationStatus::PartialFailed => "partial_failed",
        WorkspaceOperationStatus::Interrupted => "interrupted",
    }
}

fn parse_status(status: &str) -> rusqlite::Result<WorkspaceOperationStatus> {
    match status {
        "planning" => Ok(WorkspaceOperationStatus::Planning),
        "waiting_confirm" => Ok(WorkspaceOperationStatus::WaitingConfirm),
        "revalidating" => Ok(WorkspaceOperationStatus::Revalidating),
        "executing" => Ok(WorkspaceOperationStatus::Executing),
        "awaiting_content" => Ok(WorkspaceOperationStatus::AwaitingContent),
        "compensating" => Ok(WorkspaceOperationStatus::Compensating),
        "completed" => Ok(WorkspaceOperationStatus::Completed),
        "rejected" => Ok(WorkspaceOperationStatus::Rejected),
        "expired" => Ok(WorkspaceOperationStatus::Expired),
        "failed_compensated" => Ok(WorkspaceOperationStatus::FailedCompensated),
        "partial_failed" => Ok(WorkspaceOperationStatus::PartialFailed),
        "interrupted" => Ok(WorkspaceOperationStatus::Interrupted),
        other => Err(rusqlite::Error::InvalidParameterName(format!(
            "unknown WorkspaceOperation status: {other}"
        ))),
    }
}

/// SM-WS-04 转移事件。Interrupted 的显式恢复不会复用旧计划，因此没有指向 Planning 的原地转移。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkspaceOperationEvent {
    PlanReady,
    UserConfirm,
    UserReject,
    BaselineValid,
    BaselineDrift,
    ItemFail,
    AllItemsOk,
    ContentRequired,
    ContentSaved,
    CompensationOk,
    CompensationFail,
    Interrupt,
}

/**
 * @GOV
 * codes:    BR-WS-STATE-003-RB-WS-WS-OPERATION-001, BR-WS-PERSIST-003-RB-WS-WS-OPERATION-001
 * type:     RB
 * chain:    WS-OPERATION
 * rules:    BR-WS-STATE-003, BR-WS-PERSIST-003
 * term_ref: TERM-WS-003, TERM-WS-004
 * boundary: in=WorkspaceOperationStatusAndEvent | out=WorkspaceOperationStatus(rejectedWhenTransitionForbidden)
 */
pub fn transition(
    state: WorkspaceOperationStatus,
    event: WorkspaceOperationEvent,
) -> Option<WorkspaceOperationStatus> {
    use WorkspaceOperationEvent::*;
    use WorkspaceOperationStatus::*;
    match (state, event) {
        (Planning, PlanReady) => Some(WaitingConfirm),
        (WaitingConfirm, UserConfirm) => Some(Revalidating),
        (WaitingConfirm, UserReject) => Some(Rejected),
        (Revalidating, BaselineValid) => Some(Executing),
        (Revalidating, BaselineDrift) => Some(Expired),
        (Executing, ItemFail) => Some(Compensating),
        (Executing, AllItemsOk) => Some(Completed),
        (Executing, ContentRequired) => Some(AwaitingContent),
        (AwaitingContent, ContentSaved) => Some(Executing),
        (AwaitingContent, ItemFail) => Some(Compensating),
        (Compensating, CompensationOk) => Some(FailedCompensated),
        (Compensating, CompensationFail) => Some(PartialFailed),
        (Revalidating | Executing | AwaitingContent | Compensating, Interrupt) => Some(Interrupted),
        _ => None,
    }
}

/**
 * @GOV
 * codes:    BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-001
 * type:     EFFECT
 * chain:    WS-OPERATION
 * rules:    BR-WS-DATA-003
 * term_ref: TERM-WS-004
 * boundary: in=ImmutableWorkspaceOperationPlan | out=persistedWorkspaceOperationPlan(rejectedWhenIdentityReused)
 */
pub fn insert_plan(conn: &Connection, plan: &WorkspaceOperationPlan) -> rusqlite::Result<()> {
    let plan_json = encode(plan)?;
    conn.execute(
        "INSERT INTO workspace_operation_plans \
         (plan_id, workspace_id, task_run_id, source_turn_id, plan_json, decision_request_id, \
          idempotency_key, status, operation_id, created_at, updated_at) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
        params![
            plan.plan_id,
            plan.workspace_id,
            plan.task_run_id,
            plan.source_turn_id,
            plan_json,
            plan.decision_request_id,
            plan.idempotency_key,
            status_text(plan.status),
            plan.operation_id,
            plan.created_at,
            plan.updated_at,
        ],
    )?;
    Ok(())
}

pub fn load_plan(
    conn: &Connection,
    plan_id: &str,
) -> rusqlite::Result<Option<WorkspaceOperationPlan>> {
    conn.query_row(
        "SELECT plan_json, status, decision_request_id, operation_id, updated_at \
         FROM workspace_operation_plans WHERE plan_id=?1",
        [plan_id],
        |row| {
            let mut plan: WorkspaceOperationPlan = decode(&row.get::<_, String>(0)?)?;
            plan.status = parse_status(&row.get::<_, String>(1)?)?;
            plan.decision_request_id = row.get(2)?;
            plan.operation_id = row.get(3)?;
            plan.updated_at = row.get(4)?;
            Ok(plan)
        },
    )
    .optional()
}

pub fn list_plans(
    conn: &Connection,
    workspace_id: &str,
    status: Option<WorkspaceOperationStatus>,
) -> rusqlite::Result<Vec<WorkspaceOperationPlan>> {
    let mut stmt = conn.prepare(
        "SELECT plan_id FROM workspace_operation_plans \
         WHERE workspace_id=?1 AND (?2 IS NULL OR status=?2) ORDER BY updated_at DESC",
    )?;
    let status = status.map(status_text);
    let ids = stmt
        .query_map(params![workspace_id, status], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    ids.into_iter()
        .filter_map(|plan_id| load_plan(conn, &plan_id).transpose())
        .collect()
}

/// 只推进生命周期与执行身份；冻结的 operation_items/baseline/manifest 永不重写。
pub fn advance_plan(
    conn: &Connection,
    plan_id: &str,
    event: WorkspaceOperationEvent,
    operation_id: Option<&str>,
) -> rusqlite::Result<WorkspaceOperationPlan> {
    let mut plan = load_plan(conn, plan_id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    let next = transition(plan.status, event).ok_or_else(|| {
        rusqlite::Error::InvalidParameterName(format!(
            "forbidden WorkspaceOperation transition: {:?} + {:?}",
            plan.status, event
        ))
    })?;
    if plan.operation_id.is_none() {
        plan.operation_id = operation_id.map(str::to_owned);
    } else if operation_id.is_some() && plan.operation_id.as_deref() != operation_id {
        return Err(rusqlite::Error::InvalidParameterName(
            "operation identity mismatch".into(),
        ));
    }
    plan.status = next;
    plan.updated_at = now_millis();
    conn.execute(
        "UPDATE workspace_operation_plans SET status=?2, operation_id=?3, updated_at=?4 \
         WHERE plan_id=?1",
        params![
            plan_id,
            status_text(next),
            plan.operation_id,
            plan.updated_at
        ],
    )?;
    if crate::ag::dev_log::track_a_enabled() {
        let phase = status_text(next);
        crate::ag::dev_log::emit(
            "AG_DE_WS",
            if matches!(
                next,
                WorkspaceOperationStatus::PartialFailed
                    | WorkspaceOperationStatus::Compensating
                    | WorkspaceOperationStatus::FailedCompensated
                    | WorkspaceOperationStatus::Expired
                    | WorkspaceOperationStatus::Interrupted
            ) {
                "WARN"
            } else {
                "INFO"
            },
            plan.source_turn_id.as_deref(),
            None,
            None,
            "ws.operation_lifecycle",
            &format!("plan={plan_id} phase={phase} items={}", plan.operation_items.len()),
            None,
            Some(serde_json::json!({
                "planId": plan_id,
                "decisionRequestId": plan.decision_request_id,
                "phase": phase,
                "itemCount": plan.operation_items.len(),
            })),
        );
    }
    Ok(plan)
}

pub fn bind_decision_request(
    conn: &Connection,
    plan_id: &str,
    request_id: &str,
) -> rusqlite::Result<WorkspaceOperationPlan> {
    let mut plan = load_plan(conn, plan_id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    if plan.status != WorkspaceOperationStatus::WaitingConfirm {
        return Err(rusqlite::Error::InvalidParameterName(
            "decision request requires waiting_confirm plan".into(),
        ));
    }
    if let Some(existing) = &plan.decision_request_id {
        if existing != request_id {
            return Err(rusqlite::Error::InvalidParameterName(
                "plan already bound to another decision request".into(),
            ));
        }
        return Ok(plan);
    }
    plan.decision_request_id = Some(request_id.to_string());
    plan.updated_at = now_millis();
    conn.execute(
        "UPDATE workspace_operation_plans SET decision_request_id=?2, updated_at=?3 WHERE plan_id=?1",
        params![plan_id, request_id, plan.updated_at],
    )?;
    Ok(plan)
}

pub fn store_payload<T: serde::Serialize>(
    conn: &Connection,
    payload_ref: &str,
    workspace_id: &str,
    payload_kind: &str,
    payload: &T,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO workspace_operation_payloads \
         (payload_ref, workspace_id, payload_kind, payload_json, created_at) VALUES (?1,?2,?3,?4,?5)",
        params![payload_ref, workspace_id, payload_kind, encode(payload)?, now_millis()],
    )?;
    Ok(())
}

pub fn load_payload<T: serde::de::DeserializeOwned>(
    conn: &Connection,
    payload_ref: &str,
) -> rusqlite::Result<Option<T>> {
    conn.query_row(
        "SELECT payload_json FROM workspace_operation_payloads WHERE payload_ref=?1",
        [payload_ref],
        |row| decode(&row.get::<_, String>(0)?),
    )
    .optional()
}

pub fn replace_payload<T: serde::Serialize>(
    conn: &Connection,
    payload_ref: &str,
    payload: &T,
) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE workspace_operation_payloads SET payload_json=?2 WHERE payload_ref=?1",
        params![payload_ref, encode(payload)?],
    )
}

/**
 * @GOV
 * codes:    BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-003, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-003
 * type:     EFFECT
 * chain:    WS-TIMELINE
 * rules:    BR-WS-DATA-003, BR-WS-PERSIST-003
 * term_ref: TERM-WS-005, TERM-WS-006
 * boundary: in=WorkspaceOperationEntryAndTypedRecoveryPayloads | out=appendOnlyWorkspaceTimelineResourceEntry
 */
pub fn append_operation_entry(
    conn: &Connection,
    entry: &WorkspaceOperationEntry,
) -> rusqlite::Result<()> {
    let before_ref = format!("wop_before_{}", entry.operation_id);
    let after_ref = format!("wop_after_{}", entry.operation_id);
    let receipts_ref = format!("wop_receipts_{}", entry.operation_id);
    store_payload(
        conn,
        &before_ref,
        &entry.workspace_id,
        "before_manifest",
        &entry.before_manifest,
    )?;
    store_payload(
        conn,
        &after_ref,
        &entry.workspace_id,
        "after_manifest",
        &entry.after_manifest,
    )?;
    store_payload(
        conn,
        &receipts_ref,
        &entry.workspace_id,
        "operation_receipts",
        &(
            entry.item_receipts.clone(),
            entry.compensation_receipts.clone(),
        ),
    )?;
    conn.execute(
        "INSERT INTO workspace_operation_entries \
         (operation_id,entry_id,plan_id,workspace_id,before_ref,after_ref,receipts_ref,restore_kind,restore_payload_ref,final_status,created_at) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
        params![
            entry.operation_id,
            entry.entry_id,
            entry.plan_id,
            entry.workspace_id,
            before_ref,
            after_ref,
            receipts_ref,
            entry.restore_kind,
            entry.restore_payload_ref,
            status_text(entry.final_status),
            entry.created_at,
        ],
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-WS-STATE-009-EFFECT-WS-WS-FS-009
 * type:     EFFECT
 * chain:    WS-FS, WS-TIMELINE
 * rules:    BR-WS-STATE-009
 * term_ref: TERM-WS-003, TERM-WS-006
 * boundary: in=ManualDeleteTargetAndWorkspaceIdentity | out=RecoverableWorkspaceOperationEntry(rejectedWhenDirtySession)
 *           | does_not=enter_decision_request
 */
/// WS-RESOURCE-WRITE-GUARD-01（F2，BR-WS-STATE-009）：人工文件树删除的安全记录器。
/// 命中 dirty 会话 → 阻断（WS_DELETE_DIRTY_TARGET）；否则采集快照与基线 → 删除 → 写
/// WorkspaceTimeline 条目（restore_kind=manual_delete，可恢复）→ 失效受影响内容 Diff。
pub fn record_manual_delete(
    conn: &Connection,
    root: &Path,
    workspace_id: &str,
    rel_path: &str,
    kind: WorkspaceResourceKind,
    recursive: bool,
) -> Result<WorkspaceOperationEntry, IpcError> {
    let targets = vec![rel_path.to_string()];
    if let Some(dirty) = has_dirty_affected_session(conn, workspace_id, &targets)? {
        return Err(operation_error(
            "WS_DELETE_DIRTY_TARGET",
            &format!("目标存在未保存编辑的打开会话: {dirty}；请先保存或放弃后再删除"),
            true,
        ));
    }
    let operation_id = generated_id("wop-manual");
    let snapshot_ref = format!("wop-snapshot-{operation_id}");
    snapshot_resource(conn, root, rel_path, &snapshot_ref)?;
    let before_manifest = capture_baseline(root, rel_path).ok();
    let abs = super::resolve_in_workspace(root, rel_path)?;
    if kind == WorkspaceResourceKind::Folder {
        super::fileops::delete_folder(&abs, recursive)?;
    } else {
        super::fileops::delete_doc(&abs)?;
    }
    super::listing::cleanup_bdocx_under(root, rel_path)?;
    super::listing::cleanup_xlsx_under(root, rel_path)?;
    super::listing::cleanup_pptx_under(root, rel_path)?;
    let now = now_millis();
    let entry = WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id: operation_id.clone(),
        plan_id: String::new(),
        workspace_id: workspace_id.to_string(),
        before_manifest: before_manifest.into_iter().collect(),
        after_manifest: Vec::new(),
        item_receipts: vec![WorkspaceOperationItemReceipt {
            item_id: format!("manual-del-{operation_id}"),
            seq: 0,
            status: WorkspaceOperationItemStatus::Completed,
            error_code: None,
            error_message: None,
            snapshot_ref: Some(snapshot_ref.clone()),
            completed_at: now,
        }],
        compensation_receipts: Vec::new(),
        restore_kind: "manual_delete".into(),
        restore_payload_ref: Some(snapshot_ref),
        final_status: WorkspaceOperationStatus::Completed,
        created_at: now,
    };
    append_operation_entry(conn, &entry)
        .map_err(|error| db_error("记录人工删除时间轴条目失败", error))?;
    invalidate_affected_diffs(conn, workspace_id, &targets, &entry.operation_id)?;
    Ok(entry)
}

/**
 * @GOV
 * codes:    BR-WS-STATE-009-EFFECT-WS-WS-FS-010
 * type:     EFFECT
 * chain:    WS-FS, WS-TIMELINE
 * rules:    BR-WS-STATE-009
 * term_ref: TERM-WS-003, TERM-WS-006
 * boundary: in=ManualRenameTargetAndWorkspaceIdentity | out=ReversableWorkspaceOperationEntry(rejectedWhenDirtySource)
 *           | does_not=enter_decision_request
 */
/// WS-RESOURCE-WRITE-GUARD-01（F2，BR-WS-STATE-009）：人工文件树重命名/移动的安全记录器。
/// 源路径命中 dirty 会话 → 阻断（WS_RENAME_DIRTY_TARGET）；否则执行重命名 → 写
/// WorkspaceTimeline 条目（restore_kind=manual_rename）→ 失效源路径受影响内容 Diff。
pub fn record_manual_rename(
    conn: &Connection,
    root: &Path,
    workspace_id: &str,
    from: &str,
    to: &str,
) -> Result<WorkspaceOperationEntry, IpcError> {
    let targets = vec![from.to_string()];
    if let Some(dirty) = has_dirty_affected_session(conn, workspace_id, &targets)? {
        return Err(operation_error(
            "WS_RENAME_DIRTY_TARGET",
            &format!("源目标存在未保存编辑的打开会话: {dirty}；请先保存或放弃后再重命名"),
            true,
        ));
    }
    let before_manifest = capture_baseline(root, from).ok();
    super::fileops::rename_doc(
        &super::resolve_in_workspace(root, from)?,
        &super::resolve_in_workspace(root, to)?,
    )?;
    super::listing::update_bdocx_for_rename(root, from, to)?;
    super::listing::update_xlsx_for_rename(root, from, to)?;
    super::listing::update_pptx_for_rename(root, from, to)?;
    let after_manifest = capture_baseline(root, to).ok();
    let operation_id = generated_id("wop-manual");
    let now = now_millis();
    let entry = WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id: operation_id.clone(),
        plan_id: String::new(),
        workspace_id: workspace_id.to_string(),
        before_manifest: before_manifest.into_iter().collect(),
        after_manifest: after_manifest.into_iter().collect(),
        item_receipts: vec![WorkspaceOperationItemReceipt {
            item_id: format!("manual-ren-{operation_id}"),
            seq: 0,
            status: WorkspaceOperationItemStatus::Completed,
            error_code: None,
            error_message: None,
            snapshot_ref: None,
            completed_at: now,
        }],
        compensation_receipts: Vec::new(),
        restore_kind: "manual_rename".into(),
        restore_payload_ref: None,
        final_status: WorkspaceOperationStatus::Completed,
        created_at: now,
    };
    append_operation_entry(conn, &entry)
        .map_err(|error| db_error("记录人工重命名时间轴条目失败", error))?;
    invalidate_affected_diffs(conn, workspace_id, &targets, &entry.operation_id)?;
    Ok(entry)
}

/**
 * @GOV
 * codes:    BR-WS-STATE-009-EFFECT-WS-WS-TIMELINE-004, BR-WS-DATA-003-EFFECT-WS-WS-TIMELINE-004, BR-WS-PERSIST-003-EFFECT-WS-WS-TIMELINE-004
 * type:     EFFECT
 * chain:    WS-TIMELINE
 * rules:    BR-WS-STATE-009, BR-WS-DATA-003, BR-WS-PERSIST-003
 * term_ref: TERM-WS-005, TERM-WS-006
 * boundary: in=WorkspaceOperationEntryIdAndActiveWorkspace | out=RestoredDiskStateAndManualRestoreTimelineEntry(rejectedOnConflictOrDirtySession)
 *           | does_not=enter_decision_request_or_agent_turn
 */
/// 人工时间轴资源恢复（BR-WS-STATE-009，2026-11-28 人类裁决）：
/// 由 WS 自主受控执行，不进入 Agent DecisionRequest / TaskRun / AgentTurn。
/// 完整保留安全底线：路径守界（X-FORBID-004）、目标已存在拒绝覆盖（WS_RESTORE_CONFLICT）、
/// dirty 会话阻断（WS_RESTORE_DIRTY_TARGET）、BDocx 身份同步、fail-fast 逆序补偿与前进式
/// 追加 `restore_kind="manual_restore"` 时间轴条目。
pub fn execute_manual_restore(
    conn: &Connection,
    root: &Path,
    workspace_id: &str,
    entry_id: &str,
) -> Result<WorkspaceOperationEntry, IpcError> {
    let source_entry = load_operation_entry_by_entry_id(conn, entry_id)
        .map_err(|error| db_error("读取资源历史条目失败", error))?
        .ok_or_else(|| operation_error("WS_NODE_NOT_FOUND", "时间轴资源条目不存在", false))?;
    if source_entry.workspace_id != workspace_id {
        return Err(operation_error(
            "WS_OPERATION_WORKSPACE_MISMATCH",
            "资源历史条目不属于当前 workspace",
            false,
        ));
    }
    let intents = restore_intents_from_entry(conn, &source_entry)?;

    // ① 前置核验：在任何磁盘写入之前，全量检查守界、目标冲突、快照完整性与 dirty 会话。
    // 使用虚拟存在集模拟前序意图对路径的影响，避免链式多步反向恢复（如先 rename b→a 再 delete a）误报缺失。
    let mut dirty_check_targets = Vec::new();
    let mut virtual_created: BTreeSet<String> = BTreeSet::new();
    let mut virtual_removed: BTreeSet<String> = BTreeSet::new();
    let virtually_exists =
        |rel: &str, abs: &Path, created: &BTreeSet<String>, removed: &BTreeSet<String>| -> bool {
            if created.contains(rel) {
                true
            } else if removed.contains(rel) {
                false
            } else {
                abs.exists()
            }
        };
    for intent in &intents {
        match intent.kind {
            WorkspaceOperationKind::RestoreResource => {
                let target = intent.target_path.as_deref().ok_or_else(|| {
                    operation_error("WS_RESTORE_INVALID_TARGET", "恢复意图缺少目标路径", false)
                })?;
                let target_abs = super::resolve_in_workspace(root, target)?;
                if virtually_exists(target, &target_abs, &virtual_created, &virtual_removed) {
                    return Err(operation_error(
                        "WS_RESTORE_CONFLICT",
                        format!("恢复目标已存在: {target}（为防止覆盖现有文件，已拒绝恢复）"),
                        false,
                    ));
                }
                let snapshot_ref = intent.restore_payload_ref.as_deref().ok_or_else(|| {
                    operation_error(
                        "WS_OPERATION_SNAPSHOT_MISSING",
                        "资源快照引用缺失，无法恢复",
                        false,
                    )
                })?;
                let members = load_snapshot_members(conn, snapshot_ref)
                    .map_err(|error| db_error("读取资源快照失败", error))?;
                let original_root = members
                    .first()
                    .map(|m| m.0.as_str())
                    .ok_or_else(|| {
                        operation_error(
                            "WS_OPERATION_SNAPSHOT_MISSING",
                            "资源快照为空或不可取回",
                            false,
                        )
                    })?;
                let mut rebased_paths = Vec::with_capacity(members.len());
                for (member, _, _) in &members {
                    let rebased = rebase_snapshot_path(original_root, target, member);
                    let member_abs = super::resolve_in_workspace(root, &rebased)?;
                    if virtually_exists(&rebased, &member_abs, &virtual_created, &virtual_removed) {
                        return Err(operation_error(
                            "WS_RESTORE_CONFLICT",
                            format!("恢复路径已存在: {rebased}（为防止覆盖现有文件，已拒绝恢复）"),
                            false,
                        ));
                    }
                    rebased_paths.push(rebased);
                }
                virtual_removed.remove(target);
                virtual_created.insert(target.to_string());
                for rebased in rebased_paths {
                    virtual_removed.remove(&rebased);
                    virtual_created.insert(rebased);
                }
            }
            WorkspaceOperationKind::RenameResource | WorkspaceOperationKind::MoveResource => {
                let source = intent.source_path.as_deref().ok_or_else(|| {
                    operation_error("WS_RESTORE_INVALID_TARGET", "反向重命名缺少源路径", false)
                })?;
                let target = intent.target_path.as_deref().ok_or_else(|| {
                    operation_error("WS_RESTORE_INVALID_TARGET", "反向重命名缺少目标路径", false)
                })?;
                let source_abs = super::resolve_in_workspace(root, source)?;
                let target_abs = super::resolve_in_workspace(root, target)?;
                if !virtually_exists(source, &source_abs, &virtual_created, &virtual_removed) {
                    return Err(operation_error(
                        "WS_RESTORE_SOURCE_MISSING",
                        format!("无法撤销重命名：当前路径不存在 {source}"),
                        false,
                    ));
                }
                if virtually_exists(target, &target_abs, &virtual_created, &virtual_removed) {
                    return Err(operation_error(
                        "WS_RESTORE_CONFLICT",
                        format!("无法撤销重命名：原路径已存在 {target}（已拒绝覆盖）"),
                        false,
                    ));
                }
                dirty_check_targets.push(source.to_string());
                virtual_created.remove(source);
                virtual_removed.insert(source.to_string());
                virtual_removed.remove(target);
                virtual_created.insert(target.to_string());
            }
            WorkspaceOperationKind::DeleteResource
            | WorkspaceOperationKind::DiscardCreatedResource => {
                let source = intent.source_path.as_deref().ok_or_else(|| {
                    operation_error("WS_RESTORE_INVALID_TARGET", "撤销创建缺少目标路径", false)
                })?;
                let source_abs = super::resolve_in_workspace(root, source)?;
                if !virtually_exists(source, &source_abs, &virtual_created, &virtual_removed) {
                    return Err(operation_error(
                        "WS_RESTORE_SOURCE_MISSING",
                        format!("无法撤销创建：目标已不存在 {source}"),
                        false,
                    ));
                }
                dirty_check_targets.push(source.to_string());
                virtual_created.remove(source);
                virtual_removed.insert(source.to_string());
            }
            WorkspaceOperationKind::CreateDocument
            | WorkspaceOperationKind::CreateFolder
            | WorkspaceOperationKind::ImportAttachment => {
                let target = intent.target_path.as_deref().ok_or_else(|| {
                    operation_error("WS_RESTORE_INVALID_TARGET", "恢复创建缺少目标路径", false)
                })?;
                let target_abs = super::resolve_in_workspace(root, target)?;
                if virtually_exists(target, &target_abs, &virtual_created, &virtual_removed) {
                    return Err(operation_error(
                        "WS_RESTORE_CONFLICT",
                        format!("恢复目标已存在: {target}（已拒绝覆盖）"),
                        false,
                    ));
                }
                virtual_removed.remove(target);
                virtual_created.insert(target.to_string());
            }
        }
    }
    if !dirty_check_targets.is_empty() {
        if let Some(dirty) = has_dirty_affected_session(conn, workspace_id, &dirty_check_targets)? {
            return Err(operation_error(
                "WS_RESTORE_DIRTY_TARGET",
                format!("目标存在未保存编辑的打开会话: {dirty}；请先保存或放弃后再恢复"),
                true,
            ));
        }
    }

    // ② 按 fail_fast_compensate 执行恢复并收集回执。
    let operation_id = generated_id("wop-restore");
    let mut before_manifest = Vec::new();
    let mut after_manifest = Vec::new();
    let mut item_receipts = Vec::new();
    let mut compensation_receipts = Vec::new();
    let mut completed_steps: Vec<(WorkspaceOperationItem, Option<String>)> = Vec::new();
    let mut affected_paths = Vec::new();
    let mut failure: Option<IpcError> = None;

    for (idx, intent) in intents.iter().enumerate() {
        let item_id = format!("manual-restore-{operation_id}-{idx}");
        let item = WorkspaceOperationItem {
            item_id: item_id.clone(),
            seq: idx as u32,
            kind: intent.kind,
            source_rel_path: intent.source_path.clone(),
            target_rel_path: intent.target_path.clone(),
            resource_kind: intent.resource_kind.unwrap_or(WorkspaceResourceKind::File),
            recursive: intent.recursive,
            restore_payload_ref: intent.restore_payload_ref.clone(),
            attachment_id: None,
            session_id: None,
        };
        if let Some(src) = item.source_rel_path.as_deref() {
            if let Ok(b) = capture_baseline(root, src) {
                before_manifest.push(b);
            }
            affected_paths.push(src.to_string());
        }
        if let Some(dst) = item.target_rel_path.as_deref() {
            affected_paths.push(dst.to_string());
        }

        let exec_res: Result<Option<String>, IpcError> = match item.kind {
            WorkspaceOperationKind::RestoreResource => (|| {
                let target = item.target_rel_path.as_deref().expect("validated target");
                let snapshot_ref = item
                    .restore_payload_ref
                    .as_deref()
                    .expect("validated snapshot_ref");
                let members = load_snapshot_members(conn, snapshot_ref)
                    .map_err(|error| db_error("读取资源快照失败", error))?;
                let original_root = members
                    .first()
                    .map(|m| m.0.clone())
                    .ok_or_else(|| {
                        operation_error("WS_OPERATION_SNAPSHOT_MISSING", "资源快照为空", false)
                    })?;
                for (member, kind, content) in &members {
                    let rebased = rebase_snapshot_path(&original_root, target, member);
                    let abs = super::resolve_in_workspace(root, &rebased)?;
                    if kind == "folder" {
                        std::fs::create_dir_all(&abs).map_err(|error| {
                            operation_error(
                                "WS_OPERATION_RESTORE_FAILED",
                                format!("恢复目录失败: {error}"),
                                true,
                            )
                        })?;
                    } else {
                        if let Some(parent) = abs.parent() {
                            std::fs::create_dir_all(parent).map_err(|error| {
                                operation_error(
                                    "WS_OPERATION_RESTORE_FAILED",
                                    format!("恢复父目录失败: {error}"),
                                    true,
                                )
                            })?;
                        }
                        std::fs::write(&abs, content.as_deref().unwrap_or_default()).map_err(
                            |error| {
                                operation_error(
                                    "WS_OPERATION_RESTORE_FAILED",
                                    format!("恢复文件失败: {error}"),
                                    true,
                                )
                            },
                        )?;
                        if kind == "bdocx_file"
                            || rebased.to_ascii_lowercase().ends_with(".draft.docx")
                        {
                            super::listing::mark_bdocx(root, &rebased)?;
                        }
                    }
                }
                if let Ok(a) = capture_baseline(root, target) {
                    after_manifest.push(a);
                }
                Ok(Some(snapshot_ref.to_string()))
            })(),
            WorkspaceOperationKind::RenameResource | WorkspaceOperationKind::MoveResource => (|| {
                let source = item.source_rel_path.as_deref().expect("validated source");
                let target = item.target_rel_path.as_deref().expect("validated target");
                super::fileops::rename_doc(
                    &super::resolve_in_workspace(root, source)?,
                    &super::resolve_in_workspace(root, target)?,
                )?;
                super::listing::update_bdocx_for_rename(root, source, target)?;
                let _ = super::timeline::migrate_rel_path(conn, workspace_id, source, target);
                if let Ok(a) = capture_baseline(root, target) {
                    after_manifest.push(a);
                }
                Ok(None)
            })(),
            WorkspaceOperationKind::DeleteResource
            | WorkspaceOperationKind::DiscardCreatedResource => (|| {
                let source = item.source_rel_path.as_deref().expect("validated source");
                let snap = format!("wop-snapshot-{operation_id}-{idx}");
                snapshot_resource(conn, root, source, &snap)?;
                let abs = super::resolve_in_workspace(root, source)?;
                if item.resource_kind == WorkspaceResourceKind::Folder {
                    super::fileops::delete_folder(&abs, item.recursive)?;
                } else {
                    super::fileops::delete_doc(&abs)?;
                }
                super::listing::cleanup_bdocx_under(root, source)?;
                Ok(Some(snap))
            })(),
            WorkspaceOperationKind::CreateFolder => (|| {
                let target = item.target_rel_path.as_deref().expect("validated target");
                super::fileops::create_folder(&super::resolve_in_workspace(root, target)?)?;
                if let Ok(a) = capture_baseline(root, target) {
                    after_manifest.push(a);
                }
                Ok(None)
            })(),
            WorkspaceOperationKind::CreateDocument => (|| {
                let target = item.target_rel_path.as_deref().expect("validated target");
                let bytes = empty_document_bytes(target, false)?;
                super::fileops::create_doc(&super::resolve_in_workspace(root, target)?, &bytes)?;
                if target.to_ascii_lowercase().ends_with(".docx") {
                    super::listing::mark_bdocx(root, target)?;
                }
                if let Ok(a) = capture_baseline(root, target) {
                    after_manifest.push(a);
                }
                Ok(None)
            })(),
            WorkspaceOperationKind::ImportAttachment => (|| {
                let target = item.target_rel_path.as_deref().expect("validated target");
                let att_id = item.attachment_id.as_deref().ok_or_else(|| {
                    operation_error("WS_OPERATION_ATTACHMENT_REQUIRED", "保存附件缺少 attachmentId", false)
                })?;
                let sess_id = item.session_id.as_deref().ok_or_else(|| {
                    operation_error("WS_OPERATION_SESSION_REQUIRED", "保存附件缺少 sessionId", false)
                })?;
                let staged = crate::ag::attachments::resolve_staged_attachment_file(
                    workspace_id,
                    sess_id,
                    att_id,
                )?;
                let bytes = std::fs::read(&staged).map_err(|e| {
                    operation_error("WS_OPERATION_ATTACHMENT_READ_FAILED", format!("读取暂存附件失败: {e}"), true)
                })?;
                super::fileops::create_doc(&super::resolve_in_workspace(root, target)?, &bytes)?;
                if let Ok(a) = capture_baseline(root, target) {
                    after_manifest.push(a);
                }
                Ok(None)
            })(),
        };

        match exec_res {
            Ok(snap_ref) => {
                item_receipts.push(WorkspaceOperationItemReceipt {
                    item_id: item_id.clone(),
                    seq: idx as u32,
                    status: WorkspaceOperationItemStatus::Completed,
                    error_code: None,
                    error_message: None,
                    snapshot_ref: snap_ref.clone(),
                    completed_at: now_millis(),
                });
                completed_steps.push((item, snap_ref));
            }
            Err(err) => {
                item_receipts.push(WorkspaceOperationItemReceipt {
                    item_id: item_id.clone(),
                    seq: idx as u32,
                    status: WorkspaceOperationItemStatus::Failed,
                    error_code: Some(err.code.clone()),
                    error_message: Some(err.message.clone()),
                    snapshot_ref: None,
                    completed_at: now_millis(),
                });
                failure = Some(err);
                break;
            }
        }
    }

    // ③ 若中途失败，逆序补偿已完成项并记实失败条目。
    if let Some(err) = failure {
        let mut all_compensated = true;
        let db = OperationDb::Borrowed(conn);
        for (completed_item, snap_ref) in completed_steps.into_iter().rev() {
            match compensate_item_with_db(&db, root, &completed_item, snap_ref.as_deref()) {
                Ok(()) => compensation_receipts.push(WorkspaceOperationItemReceipt {
                    item_id: completed_item.item_id,
                    seq: completed_item.seq,
                    status: WorkspaceOperationItemStatus::Compensated,
                    error_code: None,
                    error_message: None,
                    snapshot_ref: snap_ref,
                    completed_at: now_millis(),
                }),
                Err(comp_err) => {
                    all_compensated = false;
                    compensation_receipts.push(WorkspaceOperationItemReceipt {
                        item_id: completed_item.item_id,
                        seq: completed_item.seq,
                        status: WorkspaceOperationItemStatus::Failed,
                        error_code: Some(comp_err.code),
                        error_message: Some(comp_err.message),
                        snapshot_ref: snap_ref,
                        completed_at: now_millis(),
                    });
                }
            }
        }
        let failed_entry = WorkspaceOperationEntry {
            entry_id: generated_id("wop-entry"),
            operation_id,
            plan_id: String::new(),
            workspace_id: workspace_id.to_string(),
            before_manifest,
            after_manifest,
            item_receipts,
            compensation_receipts,
            restore_kind: "manual_restore".into(),
            restore_payload_ref: None,
            final_status: if all_compensated {
                WorkspaceOperationStatus::FailedCompensated
            } else {
                WorkspaceOperationStatus::PartialFailed
            },
            created_at: now_millis(),
        };
        let _ = append_operation_entry(conn, &failed_entry);
        return Err(err);
    }

    // ④ 全部成功：失效受影响内容 Diff，前进式追加 manual_restore 时间轴条目。
    let restored_entry = WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id,
        plan_id: String::new(),
        workspace_id: workspace_id.to_string(),
        before_manifest,
        after_manifest,
        item_receipts,
        compensation_receipts,
        restore_kind: "manual_restore".into(),
        restore_payload_ref: None,
        final_status: WorkspaceOperationStatus::Completed,
        created_at: now_millis(),
    };
    append_operation_entry(conn, &restored_entry)
        .map_err(|error| db_error("记录人工资源恢复时间轴条目失败", error))?;
    invalidate_affected_diffs(conn, workspace_id, &affected_paths, &restored_entry.operation_id)?;
    Ok(restored_entry)
}

pub fn load_operation_entry(
    conn: &Connection,
    operation_id: &str,
) -> rusqlite::Result<Option<WorkspaceOperationEntry>> {
    conn.query_row(
        "SELECT entry_id,plan_id,workspace_id,before_ref,after_ref,receipts_ref,restore_kind,restore_payload_ref,final_status,created_at \
         FROM workspace_operation_entries WHERE operation_id=?1",
        [operation_id],
        |row| {
            let before_ref: String = row.get(3)?;
            let after_ref: String = row.get(4)?;
            let receipts_ref: String = row.get(5)?;
            let (item_receipts, compensation_receipts) = load_payload(conn, &receipts_ref)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
            Ok(WorkspaceOperationEntry {
                entry_id: row.get(0)?,
                operation_id: operation_id.to_string(),
                plan_id: row.get(1)?,
                workspace_id: row.get(2)?,
                before_manifest: load_payload(conn, &before_ref)?
                    .ok_or(rusqlite::Error::QueryReturnedNoRows)?,
                after_manifest: load_payload(conn, &after_ref)?
                    .ok_or(rusqlite::Error::QueryReturnedNoRows)?,
                item_receipts,
                compensation_receipts,
                restore_kind: row.get(6)?,
                restore_payload_ref: row.get(7)?,
                final_status: parse_status(&row.get::<_, String>(8)?)?,
                created_at: row.get(9)?,
            })
        },
    )
    .optional()
}

pub fn load_operation_entry_by_entry_id(
    conn: &Connection,
    entry_id: &str,
) -> rusqlite::Result<Option<WorkspaceOperationEntry>> {
    let operation_id: Option<String> = conn
        .query_row(
            "SELECT operation_id FROM workspace_operation_entries WHERE entry_id=?1",
            [entry_id],
            |row| row.get(0),
        )
        .optional()?;
    operation_id
        .map(|value| load_operation_entry(conn, &value))
        .transpose()
        .map(Option::flatten)
}

pub fn list_operation_entries(
    conn: &Connection,
    workspace_id: &str,
) -> rusqlite::Result<Vec<WorkspaceOperationEntry>> {
    let mut stmt = conn.prepare(
        "SELECT operation_id FROM workspace_operation_entries \
         WHERE workspace_id=?1 ORDER BY created_at ASC",
    )?;
    let ids = stmt
        .query_map([workspace_id], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    ids.into_iter()
        .filter_map(
            |operation_id| match load_operation_entry(conn, &operation_id) {
                Ok(Some(entry)) => Some(Ok(entry)),
                Ok(None) => None,
                Err(error) => Some(Err(error)),
            },
        )
        .collect()
}

pub fn entry_affects_path(entry: &WorkspaceOperationEntry, rel_path: &str) -> bool {
    entry
        .before_manifest
        .iter()
        .chain(entry.after_manifest.iter())
        .any(|baseline| {
            baseline.rel_path == rel_path
                || baseline.rel_path.starts_with(&format!("{rel_path}/"))
                || rel_path.starts_with(&format!("{}/", baseline.rel_path))
        })
}

pub fn restore_intents_from_entry(
    conn: &Connection,
    entry: &WorkspaceOperationEntry,
) -> Result<Vec<WorkspaceOperationIntent>, IpcError> {
    if entry.restore_kind == "discard_created_resource" {
        return Err(operation_error(
            "WS_OPERATION_NOT_RECOVERABLE",
            "被拒绝且从未保存的新建内容不提供资源恢复",
            false,
        ));
    }
    // WS-RESOURCE-WRITE-GUARD-01（F2）：人工文件树条目（plan_id 为空）不依赖计划，
    // 仅凭 before/after_manifest 与 restore_payload_ref 构造反向意图。
    let plan = match load_plan(conn, &entry.plan_id) {
        Ok(Some(plan)) => plan,
        Ok(None) | Err(_) => return manual_restore_intents(entry),
    };
    let compensated = entry
        .compensation_receipts
        .iter()
        .filter(|receipt| receipt.status == WorkspaceOperationItemStatus::Compensated)
        .map(|receipt| receipt.item_id.as_str())
        .collect::<BTreeSet<_>>();
    let mut completed = entry
        .item_receipts
        .iter()
        .filter(|receipt| {
            receipt.status == WorkspaceOperationItemStatus::Completed
                && !compensated.contains(receipt.item_id.as_str())
        })
        .map(|receipt| receipt.item_id.as_str())
        .collect::<BTreeSet<_>>();
    if entry.final_status == WorkspaceOperationStatus::Interrupted {
        let root_path: String = conn
            .query_row(
                "SELECT root_path FROM workspaces WHERE workspace_id=?1",
                [&entry.workspace_id],
                |row| row.get(0),
            )
            .map_err(|error| db_error("读取中断操作 workspace 失败", error))?;
        let root = Path::new(&root_path);
        for receipt in entry
            .item_receipts
            .iter()
            .filter(|receipt| receipt.status == WorkspaceOperationItemStatus::Attempted)
        {
            if let Some(item) = plan
                .operation_items
                .iter()
                .find(|item| item.item_id == receipt.item_id)
            {
                let effect_applied = match item.kind {
                    WorkspaceOperationKind::CreateDocument
                    | WorkspaceOperationKind::CreateFolder
                    | WorkspaceOperationKind::ImportAttachment
                    | WorkspaceOperationKind::RestoreResource => item
                        .target_rel_path
                        .as_deref()
                        .map(|path| root.join(path).exists())
                        .unwrap_or(false),
                    WorkspaceOperationKind::RenameResource
                    | WorkspaceOperationKind::MoveResource => {
                        let source_exists = item
                            .source_rel_path
                            .as_deref()
                            .map(|path| root.join(path).exists())
                            .unwrap_or(false);
                        let target_exists = item
                            .target_rel_path
                            .as_deref()
                            .map(|path| root.join(path).exists())
                            .unwrap_or(false);
                        !source_exists && target_exists
                    }
                    WorkspaceOperationKind::DeleteResource
                    | WorkspaceOperationKind::DiscardCreatedResource => item
                        .source_rel_path
                        .as_deref()
                        .map(|path| !root.join(path).exists())
                        .unwrap_or(false),
                };
                if effect_applied && !compensated.contains(receipt.item_id.as_str()) {
                    completed.insert(receipt.item_id.as_str());
                }
            }
        }
    }
    let mut snapshot_by_item = entry
        .item_receipts
        .iter()
        .filter_map(|receipt| {
            receipt
                .snapshot_ref
                .as_ref()
                .map(|snapshot| (receipt.item_id.as_str(), snapshot.clone()))
        })
        .collect::<BTreeMap<_, _>>();
    if entry.final_status == WorkspaceOperationStatus::Interrupted {
        for item in &plan.operation_items {
            if !matches!(
                item.kind,
                WorkspaceOperationKind::DeleteResource
                    | WorkspaceOperationKind::DiscardCreatedResource
            ) || snapshot_by_item.contains_key(item.item_id.as_str())
            {
                continue;
            }
            let inferred = format!("wop-snapshot-{}-{}", entry.operation_id, item.seq);
            let exists = conn
                .query_row(
                    "SELECT COUNT(*) FROM workspace_operation_snapshots WHERE snapshot_ref=?1",
                    [&inferred],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(|error| db_error("核验中断删除快照失败", error))?
                > 0;
            if exists {
                snapshot_by_item.insert(item.item_id.as_str(), inferred);
            }
        }
    }
    let mut intents = Vec::new();
    for item in plan.operation_items.iter().rev() {
        if !completed.contains(item.item_id.as_str()) {
            continue;
        }
        let intent = match item.kind {
            WorkspaceOperationKind::CreateDocument
            | WorkspaceOperationKind::CreateFolder
            | WorkspaceOperationKind::ImportAttachment => {
                WorkspaceOperationIntent {
                    kind: WorkspaceOperationKind::DeleteResource,
                    source_path: item.target_rel_path.clone(),
                    target_path: None,
                    resource_kind: Some(item.resource_kind),
                    recursive: item.resource_kind == WorkspaceResourceKind::Folder,
                    restore_payload_ref: None,
                    attachment_id: None,
                    session_id: None,
                }
            }
            WorkspaceOperationKind::RenameResource | WorkspaceOperationKind::MoveResource => {
                WorkspaceOperationIntent {
                    kind: WorkspaceOperationKind::RenameResource,
                    source_path: item.target_rel_path.clone(),
                    target_path: item.source_rel_path.clone(),
                    resource_kind: Some(item.resource_kind),
                    recursive: false,
                    restore_payload_ref: None,
                    attachment_id: None,
                    session_id: None,
                }
            }
            WorkspaceOperationKind::DeleteResource => WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::RestoreResource,
                source_path: None,
                target_path: item.source_rel_path.clone(),
                resource_kind: Some(item.resource_kind),
                recursive: item.recursive,
                restore_payload_ref: snapshot_by_item.get(item.item_id.as_str()).cloned(),
                attachment_id: None,
                session_id: None,
            },
            WorkspaceOperationKind::RestoreResource => WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: item.target_rel_path.clone(),
                target_path: None,
                resource_kind: Some(item.resource_kind),
                recursive: item.resource_kind == WorkspaceResourceKind::Folder,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            },
            WorkspaceOperationKind::DiscardCreatedResource => continue,
        };
        intents.push(intent);
    }
    if intents.is_empty() {
        return Err(operation_error(
            "WS_OPERATION_NOT_RECOVERABLE",
            "该资源操作没有可生成的新恢复计划",
            false,
        ));
    }
    Ok(intents)
}

/// WS-RESOURCE-WRITE-GUARD-01（F2）：人工文件树条目的反向恢复意图构造。
/// manual_delete → RestoreResource（按 before_manifest + 快照）；manual_rename → 反向 RenameResource。
fn manual_restore_intents(
    entry: &WorkspaceOperationEntry,
) -> Result<Vec<WorkspaceOperationIntent>, IpcError> {
    let mut intents = Vec::new();
    match entry.restore_kind.as_str() {
        "manual_delete" => {
            let snapshot_ref = entry.restore_payload_ref.clone().ok_or_else(|| {
                operation_error(
                    "WS_OPERATION_NOT_RECOVERABLE",
                    "人工删除条目缺少恢复快照",
                    false,
                )
            })?;
            for baseline in &entry.before_manifest {
                intents.push(WorkspaceOperationIntent {
                    kind: WorkspaceOperationKind::RestoreResource,
                    source_path: None,
                    target_path: Some(baseline.rel_path.clone()),
                    resource_kind: baseline.resource_kind,
                    recursive: baseline.resource_kind == Some(WorkspaceResourceKind::Folder),
                    restore_payload_ref: Some(snapshot_ref.clone()),
                    attachment_id: None,
                    session_id: None,
                });
            }
        }
        "manual_rename" => {
            for (before, after) in entry
                .before_manifest
                .iter()
                .zip(entry.after_manifest.iter())
            {
                intents.push(WorkspaceOperationIntent {
                    kind: WorkspaceOperationKind::RenameResource,
                    source_path: Some(after.rel_path.clone()),
                    target_path: Some(before.rel_path.clone()),
                    resource_kind: after.resource_kind,
                    recursive: false,
                    restore_payload_ref: None,
                    attachment_id: None,
                    session_id: None,
                });
            }
        }
        "manual_restore" => {
            return Err(operation_error(
                "WS_OPERATION_NOT_RECOVERABLE",
                "恢复记录本身不提供二次恢复",
                false,
            ));
        }
        _ => {
            return Err(operation_error(
                "WS_OPERATION_NOT_RECOVERABLE",
                "该历史条目不提供资源恢复",
                false,
            ))
        }
    }
    if intents.is_empty() {
        return Err(operation_error(
            "WS_OPERATION_NOT_RECOVERABLE",
            "该资源操作没有可生成的新恢复计划",
            false,
        ));
    }
    Ok(intents)
}

pub fn store_snapshot_member(
    conn: &Connection,
    snapshot_ref: &str,
    rel_path: &str,
    resource_kind: &str,
    content: Option<&[u8]>,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO workspace_operation_snapshots \
         (snapshot_ref,rel_path,resource_kind,content,created_at) VALUES (?1,?2,?3,?4,?5)",
        params![snapshot_ref, rel_path, resource_kind, content, now_millis()],
    )?;
    Ok(())
}

pub fn load_snapshot_members(
    conn: &Connection,
    snapshot_ref: &str,
) -> rusqlite::Result<Vec<(String, String, Option<Vec<u8>>)>> {
    let mut stmt = conn.prepare(
        "SELECT rel_path,resource_kind,content FROM workspace_operation_snapshots \
         WHERE snapshot_ref=?1 ORDER BY LENGTH(rel_path), rel_path",
    )?;
    let rows = stmt.query_map([snapshot_ref], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })?;
    rows.collect()
}

pub fn upsert_create_document_bundle(
    conn: &Connection,
    bundle: &CreateDocumentBundle,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO create_document_bundles \
         (plan_id,workspace_id,target_rel_path,initial_content_ref,operation_id,initial_diff_id,guard_ref,status,created_at,updated_at) \
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?9) \
         ON CONFLICT(plan_id) DO UPDATE SET operation_id=excluded.operation_id, initial_diff_id=excluded.initial_diff_id, \
         guard_ref=excluded.guard_ref, status=excluded.status, updated_at=excluded.updated_at",
        params![
            bundle.plan_id,
            bundle.workspace_id,
            bundle.target.rel_path,
            bundle.initial_content_ref,
            bundle.operation_id,
            bundle.initial_diff_id,
            bundle.rejection_guard_ref,
            bundle.status,
            now_millis(),
        ],
    )?;
    Ok(())
}

pub fn load_create_document_bundle(
    conn: &Connection,
    plan_id: &str,
) -> rusqlite::Result<Option<CreateDocumentBundle>> {
    conn.query_row(
        "SELECT workspace_id,target_rel_path,initial_content_ref,operation_id,initial_diff_id,guard_ref,status \
         FROM create_document_bundles WHERE plan_id=?1",
        [plan_id],
        |row| {
            let rel_path: String = row.get(1)?;
            let doc_type = rel_path.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("").to_string();
            Ok(CreateDocumentBundle {
                plan_id: plan_id.to_string(),
                workspace_id: row.get(0)?,
                target: DocRef {
                    workspace_id: row.get(0)?,
                    rel_path,
                    doc_type,
                },
                initial_content_ref: row.get(2)?,
                operation_id: row.get(3)?,
                initial_diff_id: row.get(4)?,
                rejection_guard_ref: row.get(5)?,
                status: row.get(6)?,
            })
        },
    )
    .optional()
}

pub fn load_create_document_bundle_by_diff(
    conn: &Connection,
    diff_id: &str,
) -> rusqlite::Result<Option<CreateDocumentBundle>> {
    let plan_id: Option<String> = conn
        .query_row(
            "SELECT plan_id FROM create_document_bundles WHERE initial_diff_id=?1",
            [diff_id],
            |row| row.get(0),
        )
        .optional()?;
    plan_id
        .map(|value| load_create_document_bundle(conn, &value))
        .transpose()
        .map(Option::flatten)
}

pub fn set_create_document_bundle_status_by_diff(
    conn: &Connection,
    diff_id: &str,
    status: &str,
) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE create_document_bundles SET status=?2, updated_at=?3 WHERE initial_diff_id=?1",
        params![diff_id, status, now_millis()],
    )
}

pub fn mark_create_document_bundles_saved_for_path(
    conn: &Connection,
    workspace_id: &str,
    rel_path: &str,
) -> rusqlite::Result<usize> {
    let mut stmt=conn.prepare("SELECT plan_id FROM create_document_bundles WHERE workspace_id=?1 AND target_rel_path=?2 AND status='initial_diff_accepted'")?;
    let plans = stmt
        .query_map(params![workspace_id, rel_path], |row| {
            row.get::<_, String>(0)
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    if plans.is_empty() {
        return Ok(0);
    }
    let root: String = conn.query_row(
        "SELECT root_path FROM workspaces WHERE workspace_id=?1",
        [workspace_id],
        |row| row.get(0),
    )?;
    let baseline = capture_baseline(Path::new(&root), rel_path)
        .map_err(|e| rusqlite::Error::InvalidParameterName(e.code))?;
    let tx = conn.unchecked_transaction()?;
    for plan in plans {
        store_payload(
            &tx,
            &format!("wop-saved-{plan}"),
            workspace_id,
            "saved_content_baseline",
            &baseline,
        )?;
    }
    let changed = tx.execute(
        "UPDATE create_document_bundles SET status='saved', updated_at=?3 \
         WHERE workspace_id=?1 AND target_rel_path=?2 AND status='initial_diff_accepted'",
        params![workspace_id, rel_path, now_millis()],
    )?;
    tx.commit()?;
    Ok(changed)
}

pub fn acknowledge_create_document_preview(
    conn: &Connection,
    diff_id: &str,
    session_version: u64,
    content_hash: &str,
) -> Result<bool, IpcError> {
    let Some(mut bundle) = load_create_document_bundle_by_diff(conn, diff_id)
        .map_err(|error| db_error("读取新建文档组合失败", error))?
    else {
        return Ok(false);
    };
    let guard_ref = bundle.rejection_guard_ref.as_deref().ok_or_else(|| {
        operation_error(
            "WS_CREATE_BUNDLE_GUARD_MISSING",
            "新建文档拒绝保护基线缺失",
            false,
        )
    })?;
    let mut guard: CreateDocumentRejectionGuard = load_payload(conn, guard_ref)
        .map_err(|error| db_error("读取新建文档拒绝保护基线失败", error))?
        .ok_or_else(|| {
            operation_error(
                "WS_CREATE_BUNDLE_GUARD_MISSING",
                "新建文档拒绝保护基线不存在",
                false,
            )
        })?;
    guard.logical_session_version = session_version;
    guard.logical_content_hash = content_hash.to_string();
    if replace_payload(conn, guard_ref, &guard)
        .map_err(|error| db_error("更新新建文档拒绝保护基线失败", error))?
        != 1
    {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_GUARD_MISSING",
            "新建文档拒绝保护基线更新失败",
            false,
        ));
    }
    bundle.status = "initial_diff_applied".into();
    upsert_create_document_bundle(conn, &bundle)
        .map_err(|error| db_error("更新新建文档组合状态失败", error))?;
    Ok(true)
}

pub fn validate_create_document_diff_guard(
    conn: &Connection,
    workspace: &WorkspaceRef,
    diff_id: &str,
    logical_session_version: u64,
    logical_content_hash: &str,
) -> Result<bool, IpcError> {
    let Some(bundle) = load_create_document_bundle_by_diff(conn, diff_id)
        .map_err(|error| db_error("读取新建文档组合失败", error))?
    else {
        return Ok(false);
    };
    if bundle.workspace_id != workspace.workspace_id {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_WORKSPACE_MISMATCH",
            "新建文档组合不属于当前 workspace",
            false,
        ));
    }
    let guard_ref = bundle.rejection_guard_ref.as_deref().ok_or_else(|| {
        operation_error(
            "WS_CREATE_BUNDLE_GUARD_MISSING",
            "新建文档拒绝保护基线缺失",
            false,
        )
    })?;
    let guard: CreateDocumentRejectionGuard = load_payload(conn, guard_ref)
        .map_err(|error| db_error("读取新建文档拒绝保护基线失败", error))?
        .ok_or_else(|| {
            operation_error(
                "WS_CREATE_BUNDLE_GUARD_MISSING",
                "新建文档拒绝保护基线不存在",
                false,
            )
        })?;
    let current_disk = capture_baseline(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    if guard.plan_id != bundle.plan_id
        || bundle.operation_id.as_deref() != Some(guard.operation_id.as_str())
        || current_disk != guard.disk_baseline
        || logical_session_version != guard.logical_session_version
        || logical_content_hash != guard.logical_content_hash
    {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
            "新建文档已被继续编辑或外部修改；旧初始建议已失效，文件会保留",
            false,
        ));
    }
    Ok(true)
}

pub fn compensate_create_document_open_failure(
    conn: &Connection,
    workspace: &WorkspaceRef,
    plan_id: &str,
) -> Result<WorkspaceOperationEntry, IpcError> {
    compensate_create_document_preprojection_failure(
        conn,
        workspace,
        plan_id,
        "open-failed",
        "open_failed_compensated",
        "discard_created_resource",
        "打开失败",
    )
}

pub fn compensate_create_document_projection_preflight_failure(
    conn: &Connection,
    workspace: &WorkspaceRef,
    plan_id: &str,
) -> Result<WorkspaceOperationEntry, IpcError> {
    compensate_create_document_preprojection_failure(
        conn,
        workspace,
        plan_id,
        "projection-preflight-failed",
        "projection_failed_compensated",
        "create_document_projection_failure",
        "投影前置失败",
    )
}

fn compensate_create_document_preprojection_failure(
    conn: &Connection,
    workspace: &WorkspaceRef,
    plan_id: &str,
    failure_suffix: &str,
    terminal_bundle_status: &str,
    restore_kind: &str,
    failure_label: &str,
) -> Result<WorkspaceOperationEntry, IpcError> {
    let mut bundle = load_create_document_bundle(conn, plan_id)
        .map_err(|error| db_error("读取新建文档组合失败", error))?
        .ok_or_else(|| {
            operation_error("WS_CREATE_BUNDLE_NOT_FOUND", "新建文档组合不存在", false)
        })?;
    if bundle.workspace_id != workspace.workspace_id
        || !matches!(
            bundle.status.as_str(),
            "resource_created" | "projecting_initial_diff"
        )
    {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_IDENTITY_MISMATCH",
            format!("新建文档{failure_label}补偿只允许处理本 workspace 刚创建的资源"),
            false,
        ));
    }
    let operation_id = bundle.operation_id.clone().ok_or_else(|| {
        operation_error(
            "WS_CREATE_BUNDLE_OPERATION_MISSING",
            "新建文档组合缺少资源操作身份",
            false,
        )
    })?;
    let create_entry = load_operation_entry(conn, &operation_id)
        .map_err(|error| db_error("读取新建文档资源历史失败", error))?
        .ok_or_else(|| {
            operation_error("WS_OPERATION_NOT_FOUND", "新建文档资源历史不存在", false)
        })?;
    let expected = create_entry
        .after_manifest
        .iter()
        .find(|baseline| baseline.rel_path == bundle.target.rel_path)
        .ok_or_else(|| {
            operation_error(
                "WS_CREATE_BUNDLE_BASELINE_MISSING",
                "新建文档资源历史缺少创建后基线",
                false,
            )
        })?;
    let current = capture_baseline(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    if &current != expected {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
            format!("新建文档{failure_label}后磁盘基线已变化，不能自动删除"),
            false,
        ));
    }
    restore_bundle_siblings(conn, workspace, &bundle, &create_entry)?;
    let abs =
        super::resolve_in_workspace(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    let rollback_bytes = std::fs::read(&abs).map_err(|error| {
        operation_error(
            "WS_OPERATION_READ_FAILED",
            format!("读取新建文档补偿内容失败: {error}"),
            true,
        )
    })?;
    let was_bdocx =
        super::listing::is_bdocx(Path::new(&workspace.root_path), &bundle.target.rel_path);
    super::fileops::delete_doc(&abs)?;
    if let Err(error) = super::listing::cleanup_bdocx_under(
        Path::new(&workspace.root_path),
        &bundle.target.rel_path,
    ) {
        restore_compensated_document(
            &abs,
            &rollback_bytes,
            Path::new(&workspace.root_path),
            &bundle.target.rel_path,
            was_bdocx,
            &error,
        )?;
        return Err(error);
    }
    journal_bundle_target_compensation(conn, &bundle, &create_entry)?;
    finish_bundle_directories(conn, workspace, &bundle, &create_entry)?;
    let compensation_operation_id = format!("{operation_id}-{failure_suffix}");
    let entry = WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id: compensation_operation_id,
        plan_id: bundle.plan_id.clone(),
        workspace_id: bundle.workspace_id.clone(),
        before_manifest: vec![current],
        after_manifest: vec![capture_baseline(
            Path::new(&workspace.root_path),
            &bundle.target.rel_path,
        )?],
        item_receipts: vec![WorkspaceOperationItemReceipt {
            item_id: format!("{}-{failure_suffix}", bundle.plan_id),
            seq: 0,
            status: WorkspaceOperationItemStatus::Compensated,
            error_code: None,
            error_message: None,
            snapshot_ref: None,
            completed_at: now_millis(),
        }],
        compensation_receipts: Vec::new(),
        restore_kind: restore_kind.into(),
        restore_payload_ref: None,
        final_status: WorkspaceOperationStatus::FailedCompensated,
        created_at: now_millis(),
    };
    bundle.status = terminal_bundle_status.into();
    if let Err(error) =
        persist_bundle_compensation(conn, &entry, &bundle, bundle.initial_diff_id.as_deref())
    {
        std::fs::write(&abs, rollback_bytes).map_err(|restore_error| {
            operation_error(
                "WS_CREATE_BUNDLE_PARTIAL_FAILED",
                format!("记录{failure_label}补偿历史失败且恢复文件失败: {error}; {restore_error}"),
                false,
            )
        })?;
        if was_bdocx {
            super::listing::mark_bdocx(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
        }
        return Err(db_error(
            &format!("记录{failure_label}补偿历史失败，文件已恢复"),
            error,
        ));
    }
    Ok(entry)
}

fn persist_bundle_compensation(
    conn: &Connection,
    entry: &WorkspaceOperationEntry,
    bundle: &CreateDocumentBundle,
    expired_diff_id: Option<&str>,
) -> rusqlite::Result<()> {
    let transaction = conn.unchecked_transaction()?;
    append_operation_entry(&transaction, entry)?;
    upsert_create_document_bundle(&transaction, bundle)?;
    // Original resource history is immutable; the current group receipt must reflect rollback.
    if let Some(mut outcome) = load_outcome(&transaction, &bundle.plan_id)
        .map_err(|error| rusqlite::Error::InvalidParameterName(error.code))?
    {
        outcome.final_status = WorkspaceOperationStatus::FailedCompensated;
        outcome.entry_id = Some(entry.entry_id.clone());
        outcome.compensation_receipts = outcome
            .item_receipts
            .iter()
            .filter(|receipt| receipt.status == WorkspaceOperationItemStatus::Completed)
            .cloned()
            .map(|mut receipt| {
                receipt.status = WorkspaceOperationItemStatus::Compensated;
                receipt.completed_at = now_millis();
                receipt
            })
            .collect();
        persist_outcome(&transaction, &bundle.plan_id, &outcome)
            .map_err(|error| rusqlite::Error::InvalidParameterName(error.code))?;
        settle_bundle_compensation_state(&transaction, &bundle.plan_id, true)?;
    }
    if let Some(diff_id) = expired_diff_id {
        transaction.execute(
            "UPDATE pending_diffs SET status='expired', terminal_reason='create_resource_compensated' \
             WHERE diff_id=?1 AND status='pending'",
            [diff_id],
        )?;
        transaction.execute(
            "UPDATE task_preview_checkpoints SET status='cancelled', consumed_at=?2 \
             WHERE diff_id=?1 AND status IN ('awaiting_ack','acknowledged')",
            params![diff_id, now_millis()],
        )?;
    }
    transaction.commit()
}

fn settle_bundle_compensation_state(
    conn: &Connection,
    plan_id: &str,
    complete: bool,
) -> rusqlite::Result<()> {
    let Some(plan) = load_plan(conn, plan_id)? else {
        return Ok(());
    };
    // Legacy Completed describes the original resource commit. Never rewrite that
    // terminal; append compensation history and expose the latest group receipt.
    if plan.status.is_terminal() || plan.status == WorkspaceOperationStatus::Interrupted {
        return Ok(());
    }
    if plan.status != WorkspaceOperationStatus::Compensating {
        advance_plan(
            conn,
            plan_id,
            WorkspaceOperationEvent::ItemFail,
            plan.operation_id.as_deref(),
        )?;
    }
    advance_plan(
        conn,
        plan_id,
        if complete {
            WorkspaceOperationEvent::CompensationOk
        } else {
            WorkspaceOperationEvent::CompensationFail
        },
        plan.operation_id.as_deref(),
    )?;
    Ok(())
}

// Legacy groups may already have deleted/renamed siblings before projection. Restore them
// before deleting the new empty file, and never overwrite an externally advanced baseline.
fn restore_bundle_siblings(
    conn: &Connection,
    workspace: &WorkspaceRef,
    bundle: &CreateDocumentBundle,
    original: &WorkspaceOperationEntry,
) -> Result<(), IpcError> {
    if original.item_receipts.is_empty() {
        return Ok(());
    }
    let plan = load_plan(conn, &bundle.plan_id)
        .map_err(|error| db_error("读取组合补偿计划失败", error))?
        .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "组合补偿计划不存在", false))?;
    let root = Path::new(&workspace.root_path);
    let siblings = plan
        .operation_items
        .iter()
        .rev()
        .filter(|item| item.target_rel_path.as_deref() != Some(bundle.target.rel_path.as_str()))
        .filter_map(|item| {
            original
                .item_receipts
                .iter()
                .find(|receipt| {
                    receipt.item_id == item.item_id
                        && receipt.status == WorkspaceOperationItemStatus::Completed
                })
                .map(|receipt| (item, receipt))
        })
        .collect::<Vec<_>>();
    // Validate the whole group before undoing any sibling; no partial restore on a
    // known pre-existing collision. Each real undo is then journaled separately.
    for (item, _) in &siblings {
        let paths = affected_paths(std::slice::from_ref(item));
        for path in paths {
            let expected = original
                .after_manifest
                .iter()
                .find(|baseline| baseline.rel_path == path)
                .ok_or_else(|| {
                    operation_error(
                        "WS_CREATE_BUNDLE_BASELINE_MISSING",
                        "组合补偿缺少执行后基线",
                        false,
                    )
                })?;
            if capture_baseline(root, &path)? != *expected {
                record_bundle_partial_failure(conn, workspace, bundle)?;
                return Err(operation_error(
                    "WS_CREATE_BUNDLE_PARTIAL_FAILED",
                    "同组资源已变化，未覆盖新内容；创建与删除尚未全部撤销，请核对逐项效果",
                    false,
                ));
            }
        }
    }
    for (item, receipt) in siblings {
        if item.kind == WorkspaceOperationKind::CreateFolder {
            continue;
        }
        if let Err(error) = compensate_item_with_db(
            &OperationDb::Borrowed(conn),
            root,
            item,
            receipt.snapshot_ref.as_deref(),
        ) {
            record_bundle_partial_failure(conn, workspace, bundle)?;
            return Err(error);
        }
        journal_bundle_compensation(conn, bundle, receipt)?;
    }
    Ok(())
}

fn journal_bundle_compensation(
    conn: &Connection,
    bundle: &CreateDocumentBundle,
    receipt: &WorkspaceOperationItemReceipt,
) -> Result<(), IpcError> {
    let mut progress = load_progress(conn, &bundle.plan_id)?;
    let mut compensated = receipt.clone();
    compensated.status = WorkspaceOperationItemStatus::Compensated;
    compensated.completed_at = now_millis();
    upsert_progress_receipt(&mut progress.compensation_receipts, compensated);
    persist_progress(conn, &bundle.plan_id, &progress)
}

fn journal_bundle_target_compensation(
    conn: &Connection,
    bundle: &CreateDocumentBundle,
    original: &WorkspaceOperationEntry,
) -> Result<(), IpcError> {
    if original.item_receipts.is_empty() {
        return Ok(());
    }
    let plan = load_plan(conn, &bundle.plan_id)
        .map_err(|error| db_error("读取创建补偿计划失败", error))?
        .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "创建补偿计划不存在", false))?;
    if let Some(receipt) = original.item_receipts.iter().find(|receipt| {
        receipt.status == WorkspaceOperationItemStatus::Completed
            && plan.operation_items.iter().any(|item| {
                item.item_id == receipt.item_id
                    && item.target_rel_path.as_deref() == Some(bundle.target.rel_path.as_str())
            })
    }) {
        journal_bundle_compensation(conn, bundle, receipt)?;
    }
    Ok(())
}

fn record_bundle_partial_failure(
    conn: &Connection,
    workspace: &WorkspaceRef,
    bundle: &CreateDocumentBundle,
) -> Result<(), IpcError> {
    let progress = load_progress(conn, &bundle.plan_id)?;
    let plan = load_plan(conn, &bundle.plan_id)
        .map_err(|error| db_error("读取补偿计划失败", error))?
        .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "组合补偿计划不存在", false))?;
    let operation_id = bundle.operation_id.as_deref().unwrap_or(&bundle.plan_id);
    let mut entry = entry_from_receipts(
        &plan,
        &generated_id("wop-partial"),
        progress.item_receipts.clone(),
        progress.compensation_receipts.clone(),
        after_manifest(Path::new(&workspace.root_path), &plan.operation_items),
        WorkspaceOperationStatus::PartialFailed,
    );
    entry.restore_kind = "create_document_partial_compensation".into();
    let receipt = WorkspaceOperationReceipt {
        operation_id: operation_id.into(),
        plan_id: bundle.plan_id.clone(),
        final_status: WorkspaceOperationStatus::PartialFailed,
        item_receipts: progress.item_receipts,
        compensation_receipts: progress.compensation_receipts,
        entry_id: Some(entry.entry_id.clone()),
        invalidated_diff_ids: Vec::new(),
    };
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| db_error("开始部分补偿记录失败", error))?;
    append_operation_entry(&tx, &entry).map_err(|error| db_error("记录部分补偿历史失败", error))?;
    tx.execute(
        "UPDATE create_document_bundles SET status='partial_failed' WHERE plan_id=?1",
        [&bundle.plan_id],
    )
    .map_err(|error| db_error("记录组合补偿失败", error))?;
    settle_bundle_compensation_state(&tx, &bundle.plan_id, false)
        .map_err(|error| db_error("记录组合计划失败", error))?;
    persist_outcome(&tx, &bundle.plan_id, &receipt)?;
    tx.commit()
        .map_err(|error| db_error("提交部分补偿记录失败", error))
}

fn finish_bundle_directories(
    conn: &Connection,
    workspace: &WorkspaceRef,
    bundle: &CreateDocumentBundle,
    original: &WorkspaceOperationEntry,
) -> Result<(), IpcError> {
    if original.item_receipts.is_empty() {
        return Ok(());
    }
    let plan = load_plan(conn, &bundle.plan_id)
        .map_err(|error| db_error("读取目录补偿计划失败", error))?
        .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "目录补偿计划不存在", false))?;
    for item in plan
        .operation_items
        .iter()
        .rev()
        .filter(|item| item.kind == WorkspaceOperationKind::CreateFolder)
    {
        let Some(receipt) = original.item_receipts.iter().find(|receipt| {
            receipt.item_id == item.item_id
                && receipt.status == WorkspaceOperationItemStatus::Completed
        }) else {
            continue;
        };
        let path = super::resolve_in_workspace(
            Path::new(&workspace.root_path),
            item.target_rel_path.as_deref().expect("validated folder"),
        )?;
        if let Err(error) = std::fs::remove_dir(path) {
            record_bundle_partial_failure(conn, workspace, bundle)?;
            return Err(operation_error(
                "WS_CREATE_BUNDLE_PARTIAL_FAILED",
                format!("只允许补偿空目录，目录未删除：{error}；请核对逐项回执"),
                false,
            ));
        }
        journal_bundle_compensation(conn, bundle, receipt)?;
    }
    Ok(())
}

fn restore_compensated_document(
    abs: &Path,
    rollback_bytes: &[u8],
    root: &Path,
    rel_path: &str,
    was_bdocx: bool,
    cause: &IpcError,
) -> Result<(), IpcError> {
    std::fs::write(abs, rollback_bytes).map_err(|restore_error| {
        operation_error(
            "WS_CREATE_BUNDLE_PARTIAL_FAILED",
            format!(
                "补偿元数据失败且恢复文件失败: {}; {restore_error}",
                cause.message
            ),
            false,
        )
    })?;
    if was_bdocx {
        super::listing::mark_bdocx(root, rel_path).map_err(|restore_error| {
            operation_error(
                "WS_CREATE_BUNDLE_PARTIAL_FAILED",
                format!(
                    "补偿元数据失败，文件已恢复但 BDocx 身份恢复失败: {}; {}",
                    cause.message, restore_error.message
                ),
                false,
            )
        })?;
    }
    Ok(())
}

pub fn discard_created_resource_if_guard_matches(
    conn: &Connection,
    workspace: &WorkspaceRef,
    diff_id: &str,
    logical_session_version: u64,
    logical_content_hash: &str,
) -> Result<Option<WorkspaceOperationEntry>, IpcError> {
    let Some(mut bundle) = load_create_document_bundle_by_diff(conn, diff_id)
        .map_err(|error| db_error("读取新建文档组合失败", error))?
    else {
        return Ok(None);
    };
    if bundle.workspace_id != workspace.workspace_id {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_WORKSPACE_MISMATCH",
            "新建文档组合不属于当前 workspace",
            false,
        ));
    }
    let guard_ref = bundle.rejection_guard_ref.as_deref().ok_or_else(|| {
        operation_error(
            "WS_CREATE_BUNDLE_GUARD_MISSING",
            "新建文档拒绝保护基线缺失",
            false,
        )
    })?;
    let guard: CreateDocumentRejectionGuard = load_payload(conn, guard_ref)
        .map_err(|error| db_error("读取新建文档拒绝保护基线失败", error))?
        .ok_or_else(|| {
            operation_error(
                "WS_CREATE_BUNDLE_GUARD_MISSING",
                "新建文档拒绝保护基线不存在",
                false,
            )
        })?;
    let current_disk = capture_baseline(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    if guard.plan_id != bundle.plan_id
        || bundle.operation_id.as_deref() != Some(guard.operation_id.as_str())
        || current_disk != guard.disk_baseline
        || logical_session_version != guard.logical_session_version
        || logical_content_hash != guard.logical_content_hash
    {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
            "新建文档已被继续编辑或外部修改；旧初始建议已失效，文件会保留",
            false,
        ));
    }
    let original = load_operation_entry(conn, &guard.operation_id)
        .map_err(|error| db_error("读取拒绝补偿原资源历史失败", error))?;
    if let Some(original) = &original {
        restore_bundle_siblings(conn, workspace, &bundle, original)?;
    }
    let abs =
        super::resolve_in_workspace(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    let rollback_bytes = std::fs::read(&abs).map_err(|error| {
        operation_error(
            "WS_OPERATION_READ_FAILED",
            format!("读取新建文档补偿回滚内容失败: {error}"),
            true,
        )
    })?;
    let was_bdocx =
        super::listing::is_bdocx(Path::new(&workspace.root_path), &bundle.target.rel_path);
    super::fileops::delete_doc(&abs)?;
    if let Err(error) = super::listing::cleanup_bdocx_under(
        Path::new(&workspace.root_path),
        &bundle.target.rel_path,
    ) {
        restore_compensated_document(
            &abs,
            &rollback_bytes,
            Path::new(&workspace.root_path),
            &bundle.target.rel_path,
            was_bdocx,
            &error,
        )?;
        return Err(error);
    }
    if let Some(original) = &original {
        journal_bundle_target_compensation(conn, &bundle, original)?;
        finish_bundle_directories(conn, workspace, &bundle, original)?;
    }
    let operation_id = format!("{}-discard", guard.operation_id);
    let receipt = WorkspaceOperationItemReceipt {
        item_id: format!("{}-discard-created", bundle.plan_id),
        seq: 0,
        status: WorkspaceOperationItemStatus::Completed,
        error_code: None,
        error_message: None,
        snapshot_ref: None,
        completed_at: now_millis(),
    };
    let entry = WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id,
        plan_id: bundle.plan_id.clone(),
        workspace_id: bundle.workspace_id.clone(),
        before_manifest: vec![guard.disk_baseline],
        after_manifest: vec![capture_baseline(
            Path::new(&workspace.root_path),
            &bundle.target.rel_path,
        )?],
        item_receipts: vec![receipt],
        compensation_receipts: Vec::new(),
        restore_kind: "discard_created_resource".into(),
        restore_payload_ref: None,
        final_status: WorkspaceOperationStatus::Completed,
        created_at: now_millis(),
    };
    bundle.status = "discarded".into();
    if let Err(error) = persist_bundle_compensation(conn, &entry, &bundle, None) {
        std::fs::write(&abs, rollback_bytes).map_err(|restore_error| {
            operation_error(
                "WS_CREATE_BUNDLE_COMPENSATION_PARTIAL_FAILED",
                format!("删除后历史记录失败，且文件恢复失败: {error}; {restore_error}"),
                true,
            )
        })?;
        if was_bdocx {
            super::listing::mark_bdocx(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
        }
        return Err(db_error("记录新建文档拒绝补偿历史失败，文件已恢复", error));
    }
    Ok(Some(entry))
}

pub fn compensate_create_document_projection_failure(
    conn: &Connection,
    workspace: &WorkspaceRef,
    plan_id: &str,
    logical_session_version: u64,
    logical_content_hash: &str,
) -> Result<WorkspaceOperationEntry, IpcError> {
    let mut bundle = load_create_document_bundle(conn, plan_id)
        .map_err(|error| db_error("读取新建文档组合失败", error))?
        .ok_or_else(|| {
            operation_error("WS_CREATE_BUNDLE_NOT_FOUND", "新建文档组合不存在", false)
        })?;
    let guard_ref = bundle.rejection_guard_ref.as_deref().ok_or_else(|| {
        operation_error(
            "WS_CREATE_BUNDLE_GUARD_MISSING",
            "新建文档投影补偿基线缺失",
            false,
        )
    })?;
    let guard: CreateDocumentRejectionGuard = load_payload(conn, guard_ref)
        .map_err(|error| db_error("读取新建文档投影补偿基线失败", error))?
        .ok_or_else(|| {
            operation_error(
                "WS_CREATE_BUNDLE_GUARD_MISSING",
                "新建文档投影补偿基线不存在",
                false,
            )
        })?;
    let current_disk = capture_baseline(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    if bundle.workspace_id != workspace.workspace_id
        || bundle.operation_id.as_deref() != Some(guard.operation_id.as_str())
        || current_disk != guard.disk_baseline
        || logical_session_version != guard.logical_session_version
        || logical_content_hash != guard.logical_content_hash
    {
        bundle.status = "partial_failed".into();
        upsert_create_document_bundle(conn, &bundle)
            .map_err(|error| db_error("更新新建文档组合失败态失败", error))?;
        return Err(operation_error(
            "WS_CREATE_BUNDLE_PROJECTION_PARTIAL_FAILED",
            "初始内容投影失败，且空文件基线已变化，无法安全补偿删除",
            false,
        ));
    }
    let original = load_operation_entry(conn, &guard.operation_id)
        .map_err(|error| db_error("读取组合补偿历史失败", error))?
        .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "组合补偿历史不存在", false))?;
    restore_bundle_siblings(conn, workspace, &bundle, &original)?;
    let abs =
        super::resolve_in_workspace(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
    let rollback_bytes = std::fs::read(&abs).map_err(|error| {
        operation_error(
            "WS_OPERATION_READ_FAILED",
            format!("读取投影失败补偿回滚内容失败: {error}"),
            true,
        )
    })?;
    let was_bdocx =
        super::listing::is_bdocx(Path::new(&workspace.root_path), &bundle.target.rel_path);
    super::fileops::delete_doc(&abs)?;
    if let Err(error) = super::listing::cleanup_bdocx_under(
        Path::new(&workspace.root_path),
        &bundle.target.rel_path,
    ) {
        restore_compensated_document(
            &abs,
            &rollback_bytes,
            Path::new(&workspace.root_path),
            &bundle.target.rel_path,
            was_bdocx,
            &error,
        )?;
        return Err(error);
    }
    let entry = WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id: format!("{}-projection-failed", guard.operation_id),
        plan_id: bundle.plan_id.clone(),
        workspace_id: bundle.workspace_id.clone(),
        before_manifest: vec![guard.disk_baseline],
        after_manifest: vec![capture_baseline(
            Path::new(&workspace.root_path),
            &bundle.target.rel_path,
        )?],
        item_receipts: vec![WorkspaceOperationItemReceipt {
            item_id: format!("{}-projection-failed", bundle.plan_id),
            seq: 0,
            status: WorkspaceOperationItemStatus::Compensated,
            error_code: None,
            error_message: None,
            snapshot_ref: None,
            completed_at: now_millis(),
        }],
        compensation_receipts: Vec::new(),
        restore_kind: "create_document_projection_failure".into(),
        restore_payload_ref: None,
        final_status: WorkspaceOperationStatus::FailedCompensated,
        created_at: now_millis(),
    };
    journal_bundle_target_compensation(conn, &bundle, &original)?;
    finish_bundle_directories(conn, workspace, &bundle, &original)?;
    bundle.status = "projection_failed_compensated".into();
    if let Err(error) =
        persist_bundle_compensation(conn, &entry, &bundle, bundle.initial_diff_id.as_deref())
    {
        std::fs::write(&abs, rollback_bytes).map_err(|restore_error| {
            operation_error(
                "WS_CREATE_BUNDLE_PROJECTION_PARTIAL_FAILED",
                format!("投影补偿删除后历史记录失败，且文件恢复失败: {error}; {restore_error}"),
                true,
            )
        })?;
        if was_bdocx {
            super::listing::mark_bdocx(Path::new(&workspace.root_path), &bundle.target.rel_path)?;
        }
        return Err(db_error("记录新建文档投影补偿历史失败，文件已恢复", error));
    }
    Ok(entry)
}

/**
 * @GOV
 * codes:    BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-002
 * type:     EFFECT
 * chain:    WS-OPERATION
 * rules:    BR-WS-PERSIST-003
 * term_ref: TERM-WS-003
 * boundary: in=persistedNonTerminalWorkspaceOperationPlansAtStartup | out=interruptedWorkspaceOperationPlans(noAutomaticExecution)
 */
pub fn interrupt_nonterminal_plans(conn: &Connection) -> rusqlite::Result<usize> {
    let mut stmt = conn.prepare(
        "SELECT plan_id FROM workspace_operation_plans \
         WHERE status IN ('planning','waiting_confirm','revalidating','executing','awaiting_content','compensating')",
    )?;
    let plan_ids = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    for plan_id in &plan_ids {
        let plan = load_plan(conn, plan_id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
        let progress_json: Option<String> = conn
            .query_row(
                "SELECT progress_json FROM workspace_operation_plans WHERE plan_id=?1",
                [plan_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let progress: WorkspaceOperationProgress = progress_json
            .as_deref()
            .map(decode)
            .transpose()?
            .unwrap_or_default();
        conn.execute(
            "UPDATE workspace_operation_plans SET status='interrupted', updated_at=?2 WHERE plan_id=?1",
            params![plan_id, now_millis()],
        )?;
        let Some(operation_id) = plan.operation_id.as_deref() else {
            continue;
        };
        if progress.item_receipts.is_empty() && progress.compensation_receipts.is_empty() {
            continue;
        }
        let previous_entry = load_operation_entry(conn, operation_id)?;
        let root_path: Option<String> = conn
            .query_row(
                "SELECT root_path FROM workspaces WHERE workspace_id=?1",
                [&plan.workspace_id],
                |row| row.get(0),
            )
            .optional()?;
        let after = root_path
            .as_deref()
            .map(|root| after_manifest(Path::new(root), &plan.operation_items))
            .unwrap_or_default();
        let mut entry = entry_from_receipts(
            &plan,
            operation_id,
            progress.item_receipts.clone(),
            progress.compensation_receipts.clone(),
            after,
            WorkspaceOperationStatus::Interrupted,
        );
        if previous_entry.is_some() {
            entry.operation_id = format!("{operation_id}-interrupted");
        }
        append_operation_entry(conn, &entry)?;
        let receipt = WorkspaceOperationReceipt {
            operation_id: operation_id.to_string(),
            plan_id: plan.plan_id.clone(),
            final_status: WorkspaceOperationStatus::Interrupted,
            item_receipts: progress.item_receipts,
            compensation_receipts: progress.compensation_receipts,
            entry_id: Some(entry.entry_id),
            invalidated_diff_ids: Vec::new(),
        };
        conn.execute(
            "UPDATE workspace_operation_plans SET outcome_json=?2 WHERE plan_id=?1",
            params![plan_id, encode(&receipt)?],
        )?;
    }
    Ok(plan_ids.len())
}

/// `ws.plan_operation` 的受限输入。调用方只声明意图；item_id、顺序、清单、基线和影响由 WS 生成。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceOperationIntent {
    pub kind: WorkspaceOperationKind,
    #[serde(default)]
    pub source_path: Option<String>,
    #[serde(default)]
    pub target_path: Option<String>,
    #[serde(default)]
    pub resource_kind: Option<WorkspaceResourceKind>,
    #[serde(default)]
    pub recursive: bool,
    #[serde(default)]
    pub restore_payload_ref: Option<String>,
    #[serde(default)]
    pub attachment_id: Option<String>,
    #[serde(default)]
    pub session_id: Option<String>,
}

fn operation_error(code: &str, message: impl AsRef<str>, retriable: bool) -> IpcError {
    IpcError::new(code, message.as_ref(), retriable, false)
}

fn db_error(context: &str, error: rusqlite::Error) -> IpcError {
    operation_error("WS_OPERATION_DB_ERROR", format!("{context}: {error}"), true)
}

fn normalize_rel_path(value: &str) -> Result<String, IpcError> {
    let normalized = value.trim().trim_matches('/').replace('\\', "/");
    if normalized.is_empty() {
        return Err(operation_error(
            "WS_OPERATION_ROOT_DENIED",
            "WorkspaceOperation 不允许以 workspace 根目录作为资源目标",
            false,
        ));
    }
    Ok(normalized)
}

fn modified_at_millis(metadata: &std::fs::Metadata) -> Option<i64> {
    metadata
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|value| value.as_millis() as i64)
}

fn collect_directory_members(root: &Path, directory: &Path) -> Result<Vec<PathBuf>, IpcError> {
    let mut members = vec![directory.to_path_buf()];
    let mut pending = vec![directory.to_path_buf()];
    while let Some(current) = pending.pop() {
        let entries = std::fs::read_dir(&current).map_err(|error| {
            operation_error(
                "WS_OPERATION_READ_FAILED",
                format!("读取目录清单失败: {error}"),
                true,
            )
        })?;
        for entry in entries {
            let path = entry
                .map_err(|error| {
                    operation_error(
                        "WS_OPERATION_READ_FAILED",
                        format!("读取目录成员失败: {error}"),
                        true,
                    )
                })?
                .path();
            let metadata = std::fs::symlink_metadata(&path).map_err(|error| {
                operation_error(
                    "WS_OPERATION_READ_FAILED",
                    format!("读取资源元数据失败: {error}"),
                    true,
                )
            })?;
            if metadata.file_type().is_symlink() {
                return Err(operation_error(
                    "WS_OPERATION_SYMLINK_DENIED",
                    format!(
                        "资源清单包含符号链接，拒绝执行: {}",
                        path.strip_prefix(root).unwrap_or(&path).display()
                    ),
                    false,
                ));
            }
            if metadata.is_dir() {
                pending.push(path.clone());
            }
            members.push(path);
        }
    }
    members.sort();
    Ok(members)
}

fn file_content_hash(path: &Path) -> Result<String, IpcError> {
    let bytes = std::fs::read(path).map_err(|error| {
        operation_error(
            "WS_OPERATION_READ_FAILED",
            format!("读取资源内容失败: {error}"),
            true,
        )
    })?;
    Ok(super::save::content_hash(&bytes).to_string())
}

fn baseline_for_abs(
    root: &Path,
    rel_path: &str,
    abs: &Path,
) -> Result<WorkspaceResourceBaseline, IpcError> {
    if !abs.exists() {
        return Ok(WorkspaceResourceBaseline {
            rel_path: rel_path.to_string(),
            exists: false,
            resource_kind: None,
            size: None,
            modified_at: None,
            content_hash: None,
            manifest_hash: None,
        });
    }
    let metadata = std::fs::symlink_metadata(abs).map_err(|error| {
        operation_error(
            "WS_OPERATION_READ_FAILED",
            format!("读取资源元数据失败: {error}"),
            true,
        )
    })?;
    if metadata.file_type().is_symlink() {
        return Err(operation_error(
            "WS_OPERATION_SYMLINK_DENIED",
            format!("拒绝操作符号链接资源: {rel_path}"),
            false,
        ));
    }
    if metadata.is_file() {
        return Ok(WorkspaceResourceBaseline {
            rel_path: rel_path.to_string(),
            exists: true,
            resource_kind: Some(WorkspaceResourceKind::File),
            size: Some(metadata.len()),
            modified_at: modified_at_millis(&metadata),
            content_hash: Some(file_content_hash(abs)?),
            manifest_hash: None,
        });
    }
    if !metadata.is_dir() {
        return Err(operation_error(
            "WS_OPERATION_RESOURCE_UNSUPPORTED",
            format!("不支持的资源类型: {rel_path}"),
            false,
        ));
    }
    let members = collect_directory_members(root, abs)?;
    let mut manifest = String::new();
    for member in members {
        let member_rel = member
            .strip_prefix(root)
            .unwrap_or(&member)
            .to_string_lossy()
            .replace('\\', "/");
        let member_meta = std::fs::symlink_metadata(&member).map_err(|error| {
            operation_error(
                "WS_OPERATION_READ_FAILED",
                format!("读取资源清单失败: {error}"),
                true,
            )
        })?;
        manifest.push_str(&member_rel);
        manifest.push('|');
        if member_meta.is_dir() {
            manifest.push_str("dir");
        } else {
            manifest.push_str("file|");
            manifest.push_str(&member_meta.len().to_string());
            manifest.push('|');
            manifest.push_str(&file_content_hash(&member)?);
        }
        manifest.push('\n');
    }
    Ok(WorkspaceResourceBaseline {
        rel_path: rel_path.to_string(),
        exists: true,
        resource_kind: Some(WorkspaceResourceKind::Folder),
        size: None,
        modified_at: modified_at_millis(&metadata),
        content_hash: None,
        manifest_hash: Some(super::save::content_hash(manifest.as_bytes()).to_string()),
    })
}

pub fn capture_baseline(
    root: &Path,
    rel_path: &str,
) -> Result<WorkspaceResourceBaseline, IpcError> {
    let rel_path = normalize_rel_path(rel_path)?;
    let abs = super::resolve_in_workspace(root, &rel_path)?;
    baseline_for_abs(root, &rel_path, &abs)
}

fn path_is_same_or_child(candidate: &str, target: &str) -> bool {
    candidate == target || candidate.starts_with(&format!("{target}/"))
}

fn affected_paths(items: &[WorkspaceOperationItem]) -> Vec<String> {
    let mut paths = Vec::new();
    for item in items {
        if let Some(path) = &item.source_rel_path {
            paths.push(path.clone());
        }
        if let Some(path) = &item.target_rel_path {
            paths.push(path.clone());
        }
    }
    paths.sort();
    paths.dedup();
    paths
}

fn query_affected_rows(
    conn: &Connection,
    sql: &str,
    workspace_id: &str,
    targets: &[String],
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(sql)?;
    let candidates = stmt
        .query_map([workspace_id], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(candidates
        .into_iter()
        .filter(|candidate| {
            targets
                .iter()
                .any(|target| path_is_same_or_child(candidate, target))
        })
        .collect())
}

fn validate_intent(
    root: &Path,
    intent: &WorkspaceOperationIntent,
    seq: usize,
) -> Result<WorkspaceOperationItem, IpcError> {
    let source_rel_path = intent
        .source_path
        .as_deref()
        .map(normalize_rel_path)
        .transpose()?;
    let target_rel_path = intent
        .target_path
        .as_deref()
        .map(normalize_rel_path)
        .transpose()?;
    let (requires_source, requires_target, expected_kind) = match intent.kind {
        WorkspaceOperationKind::CreateDocument => (false, true, WorkspaceResourceKind::File),
        WorkspaceOperationKind::ImportAttachment => (false, true, WorkspaceResourceKind::File),
        WorkspaceOperationKind::CreateFolder => (false, true, WorkspaceResourceKind::Folder),
        WorkspaceOperationKind::RenameResource | WorkspaceOperationKind::MoveResource => (
            true,
            true,
            intent.resource_kind.unwrap_or(WorkspaceResourceKind::File),
        ),
        WorkspaceOperationKind::DeleteResource => (
            true,
            false,
            intent.resource_kind.unwrap_or(WorkspaceResourceKind::File),
        ),
        WorkspaceOperationKind::RestoreResource => (
            false,
            true,
            intent.resource_kind.unwrap_or(WorkspaceResourceKind::File),
        ),
        WorkspaceOperationKind::DiscardCreatedResource => {
            (true, false, WorkspaceResourceKind::File)
        }
    };
    if !requires_source && source_rel_path.is_some() {
        return Err(operation_error(
            "WS_OPERATION_UNEXPECTED_SOURCE",
            "该资源操作不接受 sourcePath",
            false,
        ));
    }
    if !requires_target && target_rel_path.is_some() {
        return Err(operation_error(
            "WS_OPERATION_UNEXPECTED_TARGET",
            "该资源操作不接受 targetPath",
            false,
        ));
    }
    if requires_source && source_rel_path.is_none() {
        return Err(operation_error(
            "WS_OPERATION_SOURCE_REQUIRED",
            "该资源操作缺少 sourcePath",
            false,
        ));
    }
    if requires_target && target_rel_path.is_none() {
        return Err(operation_error(
            "WS_OPERATION_TARGET_REQUIRED",
            "该资源操作缺少 targetPath",
            false,
        ));
    }
    if intent.kind == WorkspaceOperationKind::MoveResource
        && expected_kind == WorkspaceResourceKind::Folder
    {
        return Err(operation_error(
            "WS_OPERATION_FOLDER_MOVE_UNSUPPORTED",
            "Agent 1.0 不支持目录移动",
            false,
        ));
    }
    if intent.kind == WorkspaceOperationKind::CreateDocument {
        let target = target_rel_path.as_deref().expect("validated target");
        let extension = Path::new(target)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            extension.as_str(),
            "md" | "markdown" | "html" | "htm" | "txt" | "docx"
        ) {
            return Err(operation_error(
                "WS_OPERATION_DOCUMENT_FORMAT_UNSUPPORTED",
                format!("Agent 1.0 不支持新建该文档格式: {target}"),
                false,
            ));
        }
    }
    if intent.kind == WorkspaceOperationKind::RestoreResource
        && intent
            .restore_payload_ref
            .as_deref()
            .unwrap_or("")
            .is_empty()
    {
        return Err(operation_error(
            "WS_OPERATION_RESTORE_PAYLOAD_REQUIRED",
            "恢复操作缺少 restorePayloadRef",
            false,
        ));
    }
    if intent.kind == WorkspaceOperationKind::ImportAttachment {
        let att_id = intent
            .attachment_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let sess_id = intent
            .session_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if att_id.is_none() || sess_id.is_none() {
            return Err(operation_error(
                "WS_OPERATION_ATTACHMENT_REQUIRED",
                "import_attachment 缺少 attachmentId 或 sessionId",
                false,
            ));
        }
    }
    for path in source_rel_path.iter().chain(target_rel_path.iter()) {
        super::resolve_in_workspace(root, path)?;
    }
    Ok(WorkspaceOperationItem {
        item_id: format!("item-{seq}"),
        seq: seq as u32,
        kind: intent.kind,
        source_rel_path,
        target_rel_path,
        resource_kind: expected_kind,
        recursive: intent.recursive,
        restore_payload_ref: intent.restore_payload_ref.clone(),
        attachment_id: intent.attachment_id.clone(),
        session_id: intent.session_id.clone(),
    })
}

/**
 * @GOV
 * codes:    BR-WS-STATE-003-API-WS-WS-OPERATION-001, BR-WS-DATA-003-API-WS-WS-OPERATION-001, BR-WS-OBS-002-API-WS-WS-OPERATION-001
 * type:     API
 * chain:    WS-OPERATION
 * rules:    BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002
 * term_ref: TERM-WS-003, TERM-WS-004
 * boundary: in=WorkspaceOperationIntentsAndCurrentWorkspaceFacts | out=ImmutableWorkspaceOperationPlan(waitingConfirmWithVisibleConsequencesNoDiskMutation)
 */
pub fn plan_operation(
    conn: &Connection,
    workspace: &WorkspaceRef,
    intents: &[WorkspaceOperationIntent],
    task_run_id: Option<&str>,
    source_turn_id: Option<&str>,
    initial_content_ref: Option<&str>,
) -> Result<WorkspaceOperationPlan, IpcError> {
    let prepared = prepare_operation(
        workspace,
        intents,
        task_run_id,
        source_turn_id,
        initial_content_ref,
    )?;
    commit_prepared_operation(conn, prepared)
}

// Opaque, internal preparation token: callers cannot inject a plan or DB consequences.
pub(crate) struct PreparedOperationPlan(WorkspaceOperationPlan);

/**
 * @GOV
 * codes: BR-WS-STATE-003-QUERY-WS-WS-OPERATION-006, BR-WS-DATA-003-QUERY-WS-WS-OPERATION-006
 * type: QUERY
 * chain: WS-OPERATION
 * rules: BR-WS-STATE-003, BR-WS-DATA-003
 * term_ref: TERM-WS-003, TERM-WS-004
 * boundary: in=WorkspaceRefAndResourceIntentsAndSourceTaskIdentity | out=FrozenPreparedWorkspaceOperationPlan | does_not=HoldDatabaseLockOrPersistPlanOrMutateDisk
 */
pub(crate) fn prepare_operation(
    workspace: &WorkspaceRef,
    intents: &[WorkspaceOperationIntent],
    task_run_id: Option<&str>,
    source_turn_id: Option<&str>,
    initial_content_ref: Option<&str>,
) -> Result<PreparedOperationPlan, IpcError> {
    if intents.is_empty() {
        return Err(operation_error(
            "WS_OPERATION_EMPTY",
            "WorkspaceOperationPlan 至少需要一项操作",
            false,
        ));
    }
    let root = Path::new(&workspace.root_path);
    let items = intents
        .iter()
        .enumerate()
        .map(|(seq, intent)| validate_intent(root, intent, seq))
        .collect::<Result<Vec<_>, _>>()?;
    if initial_content_ref.is_some()
        && items
            .iter()
            .filter(|item| item.kind == WorkspaceOperationKind::CreateDocument)
            .count()
            != 1
    {
        return Err(operation_error(
            "WS_CREATE_BUNDLE_INVALID",
            "一份初始内容只允许绑定一个新文件；多个新文件须分别审阅",
            false,
        ));
    }
    let targets = affected_paths(&items);
    let mut baseline_set = Vec::new();
    for path in &targets {
        baseline_set.push(capture_baseline(root, path)?);
    }
    let mut frozen_manifest = Vec::new();
    let mut recursive_count = 0_u64;
    for item in &items {
        if let Some(path) = &item.source_rel_path {
            let baseline = capture_baseline(root, path)?;
            if !baseline.exists {
                return Err(operation_error(
                    "WS_OPERATION_SOURCE_NOT_FOUND",
                    format!("源资源不存在: {path}"),
                    false,
                ));
            }
            if baseline.resource_kind != Some(item.resource_kind) {
                return Err(operation_error(
                    "WS_OPERATION_RESOURCE_KIND_MISMATCH",
                    format!("源资源类型与计划不一致: {path}"),
                    false,
                ));
            }
            recursive_count += if item.resource_kind == WorkspaceResourceKind::Folder {
                collect_directory_members(root, &super::resolve_in_workspace(root, path)?)?.len()
                    as u64
            } else {
                1
            };
            frozen_manifest.push(baseline);
        }
        if item.source_rel_path.is_none() {
            recursive_count += 1;
        }
        if matches!(
            item.kind,
            WorkspaceOperationKind::CreateDocument
                | WorkspaceOperationKind::CreateFolder
                | WorkspaceOperationKind::ImportAttachment
                | WorkspaceOperationKind::RenameResource
                | WorkspaceOperationKind::MoveResource
                | WorkspaceOperationKind::RestoreResource
        ) {
            let target = item.target_rel_path.as_deref().expect("validated target");
            if capture_baseline(root, target)?.exists {
                return Err(operation_error(
                    "WS_OPERATION_TARGET_EXISTS",
                    format!("目标资源已存在: {target}"),
                    false,
                ));
            }
        }
    }
    let now = now_millis();
    let mut plan = WorkspaceOperationPlan {
        plan_id: generated_id("wop-plan"),
        operation_id: None,
        idempotency_key: generated_id("wop-idem"),
        workspace_id: workspace.workspace_id.clone(),
        task_run_id: task_run_id.map(str::to_owned),
        source_turn_id: source_turn_id.map(str::to_owned),
        operation_items: items,
        frozen_manifest,
        baseline_set,
        consequences: WorkspaceOperationConsequences {
            affected_sessions: Vec::new(),
            affected_diffs: Vec::new(),
            affected_references: Vec::new(),
            recursive_count: 0,
            recoverable: intents.iter().all(|intent| {
                !matches!(intent.kind, WorkspaceOperationKind::DiscardCreatedResource)
            }),
        },
        compensation_policy: "fail_fast_compensate".into(),
        initial_content_ref: initial_content_ref.map(str::to_owned),
        decision_request_id: None,
        status: WorkspaceOperationStatus::Planning,
        created_at: now,
        updated_at: now,
    };
    plan.consequences.recursive_count = recursive_count;
    Ok(PreparedOperationPlan(plan))
}

/**
 * @GOV
 * codes: BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-007, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-007, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-007
 * type: EFFECT
 * chain: WS-OPERATION
 * rules: BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002
 * term_ref: TERM-WS-003, TERM-WS-004
 * boundary: in=PreparedWorkspaceOperationPlanAndCurrentDatabaseFacts | out=PersistedWaitingWorkspaceOperationPlan | effect=workspaceDb | does_not=ScanFilesystemOrExecuteResourceOperation
 */
pub(crate) fn commit_prepared_operation(
    conn: &Connection,
    prepared: PreparedOperationPlan,
) -> Result<WorkspaceOperationPlan, IpcError> {
    let mut plan = prepared.0;
    let targets = affected_paths(&plan.operation_items);
    let affected_sessions = query_affected_rows(
        conn,
        "SELECT rel_path FROM ed_session_snapshots WHERE workspace_id=?1",
        &plan.workspace_id,
        &targets,
    )
    .map_err(|error| db_error("读取受影响编辑会话失败", error))?;
    let affected_diffs = query_affected_rows(
        conn,
        "SELECT rel_path FROM pending_diffs WHERE workspace_id=?1 AND status='pending'",
        &plan.workspace_id,
        &targets,
    )
    .map_err(|error| db_error("读取受影响内容 Diff 失败", error))?;
    plan.consequences.affected_sessions = affected_sessions;
    plan.consequences.affected_diffs = affected_diffs;
    insert_plan(conn, &plan).map_err(|error| db_error("持久化资源操作计划失败", error))?;
    plan = advance_plan(
        conn,
        &plan.plan_id,
        WorkspaceOperationEvent::PlanReady,
        None,
    )
    .map_err(|error| db_error("推进资源操作计划失败", error))?;
    trace_operation(
        "plan_created",
        &plan.plan_id,
        None,
        None,
        Some("waiting_confirm"),
    );
    Ok(plan)
}

fn decision_identity(
    conn: &Connection,
    plan: &WorkspaceOperationPlan,
    request_id: &str,
    expected_outcome: &str,
) -> Result<(), IpcError> {
    if plan.decision_request_id.as_deref() != Some(request_id) {
        return Err(operation_error(
            "WS_OPERATION_DECISION_MISMATCH",
            "DecisionRequest 与 WorkspaceOperationPlan 不匹配",
            false,
        ));
    }
    let (task_run_id, status, outcome): (String, String, Option<String>) = conn
        .query_row(
            "SELECT task_run_id,status,outcome FROM decision_requests WHERE request_id=?1",
            [request_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|error| db_error("读取 DecisionRequest 失败", error))?;
    if plan.task_run_id.as_deref() != Some(task_run_id.as_str())
        || status != "resolved"
        || outcome.as_deref() != Some(expected_outcome)
    {
        return Err(operation_error(
            "WS_OPERATION_NOT_AUTHORIZED",
            "WorkspaceOperation 只能由绑定且已裁决的 DecisionRequest 执行",
            false,
        ));
    }
    Ok(())
}

/// WS-RESOURCE-WRITE-GUARD-01（F2，BR-WS-STATE-009）：人工文件树资源操作复用的脏会话核验。
/// 返回命中的第一个 dirty 会话 rel_path（None 表示无 dirty 会话）。
pub fn has_dirty_affected_session(
    conn: &Connection,
    workspace_id: &str,
    targets: &[String],
) -> Result<Option<String>, IpcError> {
    let rows = query_affected_rows(
        conn,
        "SELECT rel_path FROM ed_session_snapshots WHERE workspace_id=?1 AND dirty=1",
        workspace_id,
        targets,
    )
    .map_err(|error| db_error("核验脏编辑会话失败", error))?;
    Ok(rows.into_iter().next())
}

fn current_baselines(
    root: &Path,
    frozen: &[WorkspaceResourceBaseline],
) -> Result<Vec<WorkspaceResourceBaseline>, IpcError> {
    frozen
        .iter()
        .map(|baseline| capture_baseline(root, &baseline.rel_path))
        .collect()
}

/// WS-RESOURCE-WRITE-GUARD-01（F2，BR-WS-STATE-009）：采集单个资源的可恢复快照到 snapshot_ref。
// This private access strategy preserves one execution algorithm for production and tests.
// Shared access never lends a Connection across filesystem work.
enum OperationDb<'a> {
    Borrowed(&'a Connection),
    Shared(&'a std::sync::Mutex<Connection>),
}
impl OperationDb<'_> {
    fn with<T>(
        &self,
        action: impl FnOnce(&Connection) -> Result<T, IpcError>,
    ) -> Result<T, IpcError> {
        match self {
            Self::Borrowed(conn) => action(conn),
            Self::Shared(mutex) => {
                let conn = mutex
                    .lock()
                    .map_err(|_| operation_error("WS_OPERATION_DB_ERROR", "数据库锁异常", true))?;
                action(&conn)
            }
        }
    }
}

pub fn snapshot_resource(
    conn: &Connection,
    root: &Path,
    rel_path: &str,
    snapshot_ref: &str,
) -> Result<(), IpcError> {
    snapshot_resource_with_db(&OperationDb::Borrowed(conn), root, rel_path, snapshot_ref)
}

fn snapshot_resource_with_db(
    db: &OperationDb<'_>,
    root: &Path,
    rel_path: &str,
    snapshot_ref: &str,
) -> Result<(), IpcError> {
    let abs = super::resolve_in_workspace(root, rel_path)?;
    let members = if abs.is_dir() {
        collect_directory_members(root, &abs)?
    } else {
        vec![abs]
    };
    for member in members {
        let relative = member
            .strip_prefix(root)
            .map_err(|_| {
                operation_error(
                    "WS_OPERATION_PATH_ESCAPE",
                    "资源快照路径越出 workspace",
                    false,
                )
            })?
            .to_string_lossy()
            .replace('\\', "/");
        let metadata = std::fs::symlink_metadata(&member).map_err(|error| {
            operation_error(
                "WS_OPERATION_SNAPSHOT_FAILED",
                format!("读取快照资源失败: {error}"),
                true,
            )
        })?;
        let (kind, content) = if metadata.is_dir() {
            ("folder", None)
        } else {
            let kind = if super::listing::is_bdocx(root, &relative) {
                "bdocx_file"
            } else {
                "file"
            };
            let bytes = std::fs::read(&member).map_err(|error| {
                operation_error(
                    "WS_OPERATION_SNAPSHOT_FAILED",
                    format!("读取文件快照失败: {error}"),
                    true,
                )
            })?;
            (kind, Some(bytes))
        };
        db.with(|conn| {
            store_snapshot_member(conn, snapshot_ref, &relative, kind, content.as_deref())
                .map_err(|error| db_error("保存资源快照失败", error))
        })?;
    }
    Ok(())
}

fn rebase_snapshot_path(original_root: &str, target_root: &str, member: &str) -> String {
    if member == original_root {
        return target_root.to_string();
    }
    let suffix = member
        .strip_prefix(&format!("{original_root}/"))
        .unwrap_or(member);
    format!("{target_root}/{suffix}")
}

fn restore_snapshot_with_db(
    db: &OperationDb<'_>,
    root: &Path,
    snapshot_ref: &str,
    target_root: Option<&str>,
) -> Result<(), IpcError> {
    let members = db.with(|conn| {
        load_snapshot_members(conn, snapshot_ref)
            .map_err(|error| db_error("读取资源快照失败", error))
    })?;
    let original_root = members
        .first()
        .map(|member| member.0.clone())
        .ok_or_else(|| {
            operation_error(
                "WS_OPERATION_SNAPSHOT_MISSING",
                "资源快照为空或不可取回",
                false,
            )
        })?;
    let target_root = target_root.unwrap_or(&original_root);
    let target_abs = super::resolve_in_workspace(root, target_root)?;
    if target_abs.exists() {
        return Err(operation_error(
            "WS_OPERATION_TARGET_EXISTS",
            format!("恢复目标已存在: {target_root}"),
            false,
        ));
    }
    for (member, kind, content) in &members {
        let rebased = rebase_snapshot_path(&original_root, target_root, member);
        let abs = super::resolve_in_workspace(root, &rebased)?;
        if kind == "folder" {
            std::fs::create_dir_all(&abs).map_err(|error| {
                operation_error(
                    "WS_OPERATION_RESTORE_FAILED",
                    format!("恢复目录失败: {error}"),
                    true,
                )
            })?;
        } else {
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent).map_err(|error| {
                    operation_error(
                        "WS_OPERATION_RESTORE_FAILED",
                        format!("恢复父目录失败: {error}"),
                        true,
                    )
                })?;
            }
            std::fs::write(&abs, content.as_deref().unwrap_or_default()).map_err(|error| {
                operation_error(
                    "WS_OPERATION_RESTORE_FAILED",
                    format!("恢复文件失败: {error}"),
                    true,
                )
            })?;
            if kind == "bdocx_file" {
                super::listing::mark_bdocx(root, &rebased)?;
            }
        }
    }
    Ok(())
}

const EMPTY_HTML_SHELL: &[u8] =
    b"<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body></body></html>";

fn empty_document_bytes(rel_path: &str, direct_empty_create: bool) -> Result<Vec<u8>, IpcError> {
    let lower = rel_path.to_ascii_lowercase();
    if lower.ends_with(".docx") {
        // DOCX 2.0 原生构造：空白包直接由 OOXML 部件生成，不再经 HTML→DOCX 转换。
        crate::doc::native_docx::create_blank_docx_bytes(None)
    } else if direct_empty_create && (lower.ends_with(".html") || lower.ends_with(".htm")) {
        Ok(EMPTY_HTML_SHELL.to_vec())
    } else {
        Ok(Vec::new())
    }
}

fn execute_item(
    db: &OperationDb<'_>,
    workspace_id: &str,
    root: &Path,
    operation_id: &str,
    item: &WorkspaceOperationItem,
    direct_empty_create: bool,
) -> Result<Option<String>, IpcError> {
    match item.kind {
        WorkspaceOperationKind::CreateDocument => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            let abs = super::resolve_in_workspace(root, target)?;
            let content = empty_document_bytes(target, direct_empty_create)?;
            super::fileops::create_doc(&abs, &content)?;
            if target.to_ascii_lowercase().ends_with(".docx") {
                super::listing::mark_bdocx(root, target)?;
            }
            Ok(None)
        }
        WorkspaceOperationKind::ImportAttachment => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            let att_id = item.attachment_id.as_deref().ok_or_else(|| {
                operation_error("WS_OPERATION_ATTACHMENT_REQUIRED", "保存附件缺少 attachmentId", false)
            })?;
            let sess_id = item.session_id.as_deref().ok_or_else(|| {
                operation_error("WS_OPERATION_SESSION_REQUIRED", "保存附件缺少 sessionId", false)
            })?;
            let staged = crate::ag::attachments::resolve_staged_attachment_file(
                workspace_id,
                sess_id,
                att_id,
            )?;
            let bytes = std::fs::read(&staged).map_err(|e| {
                operation_error("WS_OPERATION_ATTACHMENT_READ_FAILED", format!("读取暂存附件失败: {e}"), true)
            })?;
            let abs = super::resolve_in_workspace(root, target)?;
            super::fileops::create_doc(&abs, &bytes)?;
            Ok(None)
        }
        WorkspaceOperationKind::CreateFolder => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            super::fileops::create_folder(&super::resolve_in_workspace(root, target)?)?;
            Ok(None)
        }
        WorkspaceOperationKind::RenameResource | WorkspaceOperationKind::MoveResource => {
            let source = item.source_rel_path.as_deref().expect("validated source");
            let target = item.target_rel_path.as_deref().expect("validated target");
            super::fileops::rename_doc(
                &super::resolve_in_workspace(root, source)?,
                &super::resolve_in_workspace(root, target)?,
            )?;
            super::listing::update_bdocx_for_rename(root, source, target)?;
            super::listing::update_xlsx_for_rename(root, source, target)?;
            super::listing::update_pptx_for_rename(root, source, target)?;
            Ok(None)
        }
        WorkspaceOperationKind::DeleteResource | WorkspaceOperationKind::DiscardCreatedResource => {
            let source = item.source_rel_path.as_deref().expect("validated source");
            let snapshot_ref = format!("wop-snapshot-{operation_id}-{}", item.seq);
            snapshot_resource_with_db(db, root, source, &snapshot_ref)?;
            let abs = super::resolve_in_workspace(root, source)?;
            if item.resource_kind == WorkspaceResourceKind::Folder {
                super::fileops::delete_folder(&abs, item.recursive)?;
            } else {
                super::fileops::delete_doc(&abs)?;
            }
            super::listing::cleanup_bdocx_under(root, source)?;
            super::listing::cleanup_xlsx_under(root, source)?;
            super::listing::cleanup_pptx_under(root, source)?;
            Ok(Some(snapshot_ref))
        }
        WorkspaceOperationKind::RestoreResource => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            let snapshot_ref = item
                .restore_payload_ref
                .as_deref()
                .expect("validated restore payload");
            restore_snapshot_with_db(db, root, snapshot_ref, Some(target))?;
            Ok(Some(snapshot_ref.to_string()))
        }
    }
}

fn compensate_item_with_db(
    db: &OperationDb<'_>,
    root: &Path,
    item: &WorkspaceOperationItem,
    snapshot_ref: Option<&str>,
) -> Result<(), IpcError> {
    match item.kind {
        WorkspaceOperationKind::CreateDocument | WorkspaceOperationKind::ImportAttachment => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            super::fileops::delete_doc(&super::resolve_in_workspace(root, target)?)?;
            super::listing::cleanup_bdocx_under(root, target)?;
            super::listing::cleanup_xlsx_under(root, target)?;
            super::listing::cleanup_pptx_under(root, target)
        }
        WorkspaceOperationKind::CreateFolder => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            // Rollback of our directory creation is not permission to recursively
            // remove files created by another actor after that creation.
            super::fileops::delete_folder(&super::resolve_in_workspace(root, target)?, false)
        }
        WorkspaceOperationKind::RenameResource | WorkspaceOperationKind::MoveResource => {
            let source = item.source_rel_path.as_deref().expect("validated source");
            let target = item.target_rel_path.as_deref().expect("validated target");
            super::fileops::rename_doc(
                &super::resolve_in_workspace(root, target)?,
                &super::resolve_in_workspace(root, source)?,
            )?;
            super::listing::update_bdocx_for_rename(root, target, source)?;
            super::listing::update_xlsx_for_rename(root, target, source)?;
            super::listing::update_pptx_for_rename(root, target, source)
        }
        WorkspaceOperationKind::DeleteResource | WorkspaceOperationKind::DiscardCreatedResource => {
            let snapshot_ref = snapshot_ref.ok_or_else(|| {
                operation_error(
                    "WS_OPERATION_SNAPSHOT_MISSING",
                    "删除补偿缺少资源快照",
                    false,
                )
            })?;
            restore_snapshot_with_db(db, root, snapshot_ref, None)
        }
        WorkspaceOperationKind::RestoreResource => {
            let target = item.target_rel_path.as_deref().expect("validated target");
            let abs = super::resolve_in_workspace(root, target)?;
            if item.resource_kind == WorkspaceResourceKind::Folder {
                super::fileops::delete_folder(&abs, true)
            } else {
                super::fileops::delete_doc(&abs)
            }
        }
    }
}

fn persist_outcome(
    conn: &Connection,
    plan_id: &str,
    receipt: &WorkspaceOperationReceipt,
) -> Result<(), IpcError> {
    conn.execute(
        "UPDATE workspace_operation_plans SET outcome_json=?2, updated_at=?3 WHERE plan_id=?1",
        params![
            plan_id,
            encode(receipt).map_err(|e| db_error("序列化执行回执失败", e))?,
            now_millis()
        ],
    )
    .map_err(|error| db_error("保存执行回执失败", error))?;
    Ok(())
}

fn persist_progress(
    conn: &Connection,
    plan_id: &str,
    progress: &WorkspaceOperationProgress,
) -> Result<(), IpcError> {
    conn.execute(
        "UPDATE workspace_operation_plans SET progress_json=?2, updated_at=?3 WHERE plan_id=?1",
        params![
            plan_id,
            encode(progress).map_err(|error| db_error("编码执行进度失败", error))?,
            now_millis(),
        ],
    )
    .map_err(|error| db_error("保存逐项执行进度失败", error))?;
    Ok(())
}

fn load_progress(conn: &Connection, plan_id: &str) -> Result<WorkspaceOperationProgress, IpcError> {
    let json: Option<String> = conn
        .query_row(
            "SELECT progress_json FROM workspace_operation_plans WHERE plan_id=?1",
            [plan_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| db_error("读取逐项执行进度失败", error))?
        .flatten();
    json.map(|value| decode(&value).map_err(|error| db_error("解析逐项执行进度失败", error)))
        .transpose()
        .map(Option::unwrap_or_default)
}

pub(crate) fn load_outcome(
    conn: &Connection,
    plan_id: &str,
) -> Result<Option<WorkspaceOperationReceipt>, IpcError> {
    let json: Option<String> = conn
        .query_row(
            "SELECT outcome_json FROM workspace_operation_plans WHERE plan_id=?1",
            [plan_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| db_error("读取执行回执失败", error))?
        .flatten();
    json.map(|value| decode(&value).map_err(|error| db_error("解析执行回执失败", error)))
        .transpose()
}

/// WS-RESOURCE-WRITE-GUARD-01（F2，BR-WS-STATE-009）：使目标路径下有效内容 Diff 失效，
/// 返回失效 diff_id 列表。
pub fn invalidate_affected_diffs(
    conn: &Connection,
    workspace_id: &str,
    targets: &[String],
    _operation_id: &str,
) -> Result<Vec<String>, IpcError> {
    let mut stmt = conn
        .prepare(
            "SELECT diff_id,rel_path FROM pending_diffs WHERE workspace_id=?1 AND status='pending'",
        )
        .map_err(|error| db_error("准备待失效内容 Diff 查询失败", error))?;
    let candidates = stmt
        .query_map([workspace_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| db_error("读取待失效内容 Diff 失败", error))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| db_error("汇总待失效内容 Diff 失败", error))?;
    let affected = candidates
        .into_iter()
        .filter(|(_, rel_path)| {
            targets
                .iter()
                .any(|target| path_is_same_or_child(rel_path, target))
        })
        .collect::<Vec<_>>();
    for (diff_id, _) in &affected {
        conn.execute(
            "UPDATE pending_diffs SET status='expired', terminal_reason='resource_baseline_changed' \
             WHERE workspace_id=?1 AND diff_id=?2 AND status='pending'",
            params![workspace_id, diff_id],
        )
        .map_err(|error| db_error("失效受影响内容 Diff 失败", error))?;
    }
    Ok(affected.into_iter().map(|(diff_id, _)| diff_id).collect())
}

fn after_manifest(root: &Path, items: &[WorkspaceOperationItem]) -> Vec<WorkspaceResourceBaseline> {
    affected_paths(items)
        .into_iter()
        .filter_map(|path| capture_baseline(root, &path).ok())
        .collect()
}

fn entry_from_receipts(
    plan: &WorkspaceOperationPlan,
    operation_id: &str,
    item_receipts: Vec<WorkspaceOperationItemReceipt>,
    compensation_receipts: Vec<WorkspaceOperationItemReceipt>,
    after_manifest: Vec<WorkspaceResourceBaseline>,
    final_status: WorkspaceOperationStatus,
) -> WorkspaceOperationEntry {
    let restore_payload_ref = item_receipts
        .iter()
        .find_map(|receipt| receipt.snapshot_ref.clone());
    WorkspaceOperationEntry {
        entry_id: generated_id("wop-entry"),
        operation_id: operation_id.to_string(),
        plan_id: plan.plan_id.clone(),
        workspace_id: plan.workspace_id.clone(),
        before_manifest: plan.baseline_set.clone(),
        after_manifest,
        item_receipts,
        compensation_receipts,
        restore_kind: "workspace_operation".into(),
        restore_payload_ref,
        final_status,
        created_at: now_millis(),
    }
}

/**
 * @GOV
 * codes:    BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-003, BR-WS-DATA-003-EFFECT-WS-WS-OPERATION-003, BR-WS-OBS-002-EFFECT-WS-WS-OPERATION-003, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-003
 * type:     EFFECT
 * chain:    WS-OPERATION
 * rules:    BR-WS-STATE-003, BR-WS-DATA-003, BR-WS-OBS-002, BR-WS-PERSIST-003
 * term_ref: TERM-WS-003, TERM-WS-004, TERM-WS-006
 * boundary: in=ResolvedDecisionIdentityAndFrozenWorkspaceOperationPlan | out=DiskStateMutationWithItemReceiptsAndTypedTimelineEntry(idempotentFailFastReverseCompensated)
 */
pub fn execute_operation_plan(
    conn: &Connection,
    workspace: &WorkspaceRef,
    plan_id: &str,
    request_id: &str,
) -> Result<WorkspaceOperationReceipt, IpcError> {
    execute_operation_plan_with_db(
        &OperationDb::Borrowed(conn),
        workspace,
        plan_id,
        request_id,
        || {},
    )
}

/** @GOV
 * codes: BR-WS-STATE-003-EFFECT-WS-WS-OPERATION-008, BR-WS-PERSIST-003-EFFECT-WS-WS-OPERATION-008
 * type: EFFECT
 * chain: WS-OPERATION, AG-TURN
 * rules: BR-WS-STATE-003, BR-WS-PERSIST-003
 * term_ref: TERM-WS-003, TERM-WS-004
 * boundary: in=ConfirmedWorkspaceOperationPlanAndSharedDatabaseHandle | out=PersistedWorkspaceOperationReceiptAndProgress | effect=workspaceDb,workspaceFiles | does_not=HoldSharedDatabaseDuringFilesystemWorkOrReplayClaimedPlan
 */
pub(crate) fn execute_operation_plan_shared(
    db: &std::sync::Mutex<Connection>,
    workspace: &WorkspaceRef,
    plan_id: &str,
    request_id: &str,
) -> Result<WorkspaceOperationReceipt, IpcError> {
    execute_operation_plan_with_db(
        &OperationDb::Shared(db),
        workspace,
        plan_id,
        request_id,
        || {},
    )
}

fn fail_saved_group_guard(
    db: &OperationDb<'_>,
    plan: &WorkspaceOperationPlan,
    root: &Path,
    error: IpcError,
) -> Result<WorkspaceOperationReceipt, IpcError> {
    let after = after_manifest(root, &plan.operation_items);
    db.with(|conn| {
        let progress = load_progress(conn, &plan.plan_id)?;
        let operation_id = plan
            .operation_id
            .as_deref()
            .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "缺少原操作身份", false))?;
        let entry = entry_from_receipts(
            plan,
            &format!("{operation_id}-saved-guard"),
            progress.item_receipts.clone(),
            progress.compensation_receipts.clone(),
            after.clone(),
            WorkspaceOperationStatus::PartialFailed,
        );
        let receipt = WorkspaceOperationReceipt {
            operation_id: operation_id.into(),
            plan_id: plan.plan_id.clone(),
            final_status: WorkspaceOperationStatus::PartialFailed,
            item_receipts: progress.item_receipts,
            compensation_receipts: progress.compensation_receipts,
            entry_id: Some(entry.entry_id.clone()),
            invalidated_diff_ids: Vec::new(),
        };
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| db_error("启动保存屏障失败结算失败", e))?;
        advance_plan(
            &tx,
            &plan.plan_id,
            WorkspaceOperationEvent::ItemFail,
            Some(operation_id),
        )
        .map_err(|e| db_error("记录保存后重验失败", e))?;
        advance_plan(
            &tx,
            &plan.plan_id,
            WorkspaceOperationEvent::CompensationFail,
            Some(operation_id),
        )
        .map_err(|e| db_error("记录部分效果失败", e))?;
        append_operation_entry(&tx, &entry).map_err(|e| db_error("记录部分效果历史失败", e))?;
        store_payload(
            &tx,
            &format!("wop-failure-{}", plan.plan_id),
            &plan.workspace_id,
            "operation_failure",
            &serde_json::json!({"code":error.code,"phase":"saved_content_revalidation"}),
        )
        .map_err(|e| db_error("记录重验失败原因", e))?;
        persist_outcome(&tx, &plan.plan_id, &receipt)?;
        tx.commit().map_err(|e| db_error("提交部分效果失败", e))?;
        trace_operation(
            "saved_content_revalidation_failed",
            &plan.plan_id,
            Some(operation_id),
            None,
            Some(&error.code),
        );
        Ok(receipt)
    })
}

fn execute_operation_plan_with_db(
    db: &OperationDb<'_>,
    workspace: &WorkspaceRef,
    plan_id: &str,
    request_id: &str,
    before_filesystem: impl FnOnce(),
) -> Result<WorkspaceOperationReceipt, IpcError> {
    let (mut plan, cached, operation_id, resuming_content) = db.with(|conn| {
        let mut plan = load_plan(conn, plan_id)
            .map_err(|error| db_error("读取资源操作计划失败", error))?
            .ok_or_else(|| {
                operation_error("WS_OPERATION_NOT_FOUND", "资源操作计划不存在", false)
            })?;
        if plan.workspace_id != workspace.workspace_id {
            return Err(operation_error(
                "WS_OPERATION_WORKSPACE_MISMATCH",
                "资源操作计划不属于当前 workspace",
                false,
            ));
        }
        decision_identity(conn, &plan, request_id, "confirm")?;
        if let Some(receipt) = load_outcome(conn, plan_id)? {
            let saved = plan.status == WorkspaceOperationStatus::AwaitingContent
                && load_create_document_bundle(conn, plan_id)
                    .map_err(|error| db_error("读取保存依赖失败", error))?
                    .is_some_and(|bundle| bundle.status == "saved");
            if !saved {
                return Ok((plan, Some(receipt), String::new(), false));
            }
            let operation_id = receipt.operation_id.clone();
            let transaction = conn
                .unchecked_transaction()
                .map_err(|error| db_error("领取保存后阶段事务失败", error))?;
            plan = advance_plan(
                &transaction,
                plan_id,
                WorkspaceOperationEvent::ContentSaved,
                Some(&operation_id),
            )
            .map_err(|error| db_error("解除保存屏障失败", error))?;
            // Claim once before filesystem work. A concurrent replay cannot re-enter this phase.
            transaction
                .execute(
                    "UPDATE workspace_operation_plans SET outcome_json=NULL WHERE plan_id=?1",
                    [plan_id],
                )
                .map_err(|error| db_error("领取保存后执行阶段失败", error))?;
            transaction
                .commit()
                .map_err(|error| db_error("提交保存后执行阶段失败", error))?;
            return Ok((plan, None, operation_id, true));
        }
        if plan.status.is_terminal() || plan.status == WorkspaceOperationStatus::Interrupted {
            if let Some(operation_id) = plan.operation_id.as_deref() {
                if let Some(entry) = load_operation_entry(conn, operation_id)
                    .map_err(|error| db_error("读取资源操作历史失败", error))?
                {
                    let receipt = WorkspaceOperationReceipt {
                        operation_id: operation_id.to_string(),
                        plan_id: plan.plan_id.clone(),
                        final_status: entry.final_status,
                        item_receipts: entry.item_receipts,
                        compensation_receipts: entry.compensation_receipts,
                        entry_id: Some(entry.entry_id),
                        invalidated_diff_ids: Vec::new(),
                    };
                    persist_outcome(conn, plan_id, &receipt)?;
                    return Ok((plan, Some(receipt), String::new(), false));
                }
            }
            return Err(operation_error(
                "WS_OPERATION_TERMINAL",
                "资源操作已经终止，不能再次执行；恢复必须生成新计划",
                false,
            ));
        }
        let operation_id = generated_id("wop");
        plan = advance_plan(
            conn,
            plan_id,
            WorkspaceOperationEvent::UserConfirm,
            Some(&operation_id),
        )
        .map_err(|error| db_error("进入资源操作重验阶段失败", error))?;
        Ok((plan, None, operation_id, false))
    })?;
    if let Some(receipt) = cached {
        return Ok(receipt);
    }
    before_filesystem();
    trace_operation(
        "revalidation_started",
        plan_id,
        Some(&operation_id),
        None,
        Some("revalidating"),
    );
    let root = Path::new(&workspace.root_path);
    if resuming_content {
        let saved: Option<WorkspaceResourceBaseline> = db.with(|conn| {
            load_payload(conn, &format!("wop-saved-{}", plan.plan_id))
                .map_err(|e| db_error("读取保存基线失败", e))
        })?;
        let saved_matches = if let Some(saved) = saved {
            capture_baseline(root, &saved.rel_path)? == saved
        } else {
            false
        };
        if !saved_matches {
            return fail_saved_group_guard(
                db,
                &plan,
                root,
                operation_error(
                    "WS_OPERATION_BASELINE_DRIFT",
                    "新文件在保存后发生变化，未执行依赖操作",
                    false,
                ),
            );
        }
    }
    let remaining_items: Vec<_> = plan
        .operation_items
        .iter()
        .filter(|item| {
            !resuming_content
                || !matches!(
                    item.kind,
                    WorkspaceOperationKind::CreateDocument | WorkspaceOperationKind::CreateFolder
                )
        })
        .cloned()
        .collect();
    let targets = affected_paths(&remaining_items);
    if let Some(dirty_path) =
        db.with(|conn| has_dirty_affected_session(conn, &plan.workspace_id, &targets))?
    {
        if resuming_content {
            return fail_saved_group_guard(
                db,
                &plan,
                root,
                operation_error(
                    "WS_OPERATION_DIRTY_TARGET",
                    "保存后旧资源存在未保存修改，未执行后续操作；新文件已保存",
                    false,
                ),
            );
        }
        let _ = db.with(|conn| {
            advance_plan(
                conn,
                plan_id,
                if resuming_content {
                    WorkspaceOperationEvent::ItemFail
                } else {
                    WorkspaceOperationEvent::BaselineDrift
                },
                Some(&operation_id),
            )
            .map_err(|error| db_error("资源操作状态转移失败", error))
        });
        trace_operation(
            "revalidation_failed",
            plan_id,
            Some(&operation_id),
            None,
            Some("WS_OPERATION_DIRTY_TARGET"),
        );
        return Err(operation_error(
            "WS_OPERATION_DIRTY_TARGET",
            format!("目标存在未保存的编辑会话，操作已过期: {dirty_path}"),
            false,
        ));
    }
    let frozen: Vec<_> = plan
        .baseline_set
        .iter()
        .filter(|baseline| !resuming_content || targets.contains(&baseline.rel_path))
        .cloned()
        .collect();
    let current = current_baselines(root, &frozen)?;
    if current != frozen {
        if resuming_content {
            return fail_saved_group_guard(
                db,
                &plan,
                root,
                operation_error(
                    "WS_OPERATION_BASELINE_DRIFT",
                    "保存后旧资源基线变化，未执行后续操作；新文件已保存",
                    false,
                ),
            );
        }
        let _ = db.with(|conn| {
            advance_plan(
                conn,
                plan_id,
                if resuming_content {
                    WorkspaceOperationEvent::ItemFail
                } else {
                    WorkspaceOperationEvent::BaselineDrift
                },
                Some(&operation_id),
            )
            .map_err(|error| db_error("资源操作状态转移失败", error))
        });
        trace_operation(
            "revalidation_failed",
            plan_id,
            Some(&operation_id),
            None,
            Some("WS_OPERATION_BASELINE_DRIFT"),
        );
        return Err(operation_error(
            "WS_OPERATION_BASELINE_DRIFT",
            "资源在确认前已变化，旧计划已过期；请重新生成计划和确认卡",
            false,
        ));
    }
    if !resuming_content {
        plan = db.with(|conn| {
            advance_plan(
                conn,
                plan_id,
                WorkspaceOperationEvent::BaselineValid,
                Some(&operation_id),
            )
            .map_err(|error| db_error("资源操作状态转移失败", error))
        })?;
    }

    let mut progress = db.with(|conn| load_progress(conn, plan_id))?;
    let mut item_receipts = progress.item_receipts.clone();
    let mut completed: Vec<(&WorkspaceOperationItem, Option<String>)> = Vec::new();
    let mut failure: Option<IpcError> = None;
    // 资源创建与初始 Diff 提案已与工作区接受/保存生命周期解耦：
    // Agent 侧仅负责创建空文件并生成 initial_diff 供人类独立裁决与保存，不再以保存作为阻塞屏障。
    let content_barrier = false;
    for item in &plan.operation_items {
        if resuming_content
            && item_receipts.iter().any(|receipt| {
                receipt.item_id == item.item_id
                    && receipt.status == WorkspaceOperationItemStatus::Completed
            })
        {
            continue;
        }
        if content_barrier
            && !matches!(
                item.kind,
                WorkspaceOperationKind::CreateDocument | WorkspaceOperationKind::CreateFolder
            )
        {
            continue;
        }
        let attempted = WorkspaceOperationItemReceipt {
            item_id: item.item_id.clone(),
            seq: item.seq,
            status: WorkspaceOperationItemStatus::Attempted,
            error_code: None,
            error_message: None,
            snapshot_ref: None,
            completed_at: now_millis(),
        };
        upsert_progress_receipt(&mut item_receipts, attempted);
        progress.item_receipts = item_receipts.clone();
        db.with(|conn| persist_progress(conn, plan_id, &progress))?;
        match execute_item(
            db,
            &plan.workspace_id,
            root,
            &operation_id,
            item,
            plan.initial_content_ref.is_none(),
        ) {
            Ok(snapshot_ref) => {
                upsert_progress_receipt(
                    &mut item_receipts,
                    WorkspaceOperationItemReceipt {
                        item_id: item.item_id.clone(),
                        seq: item.seq,
                        status: WorkspaceOperationItemStatus::Completed,
                        error_code: None,
                        error_message: None,
                        snapshot_ref: snapshot_ref.clone(),
                        completed_at: now_millis(),
                    },
                );
                progress.item_receipts = item_receipts.clone();
                db.with(|conn| persist_progress(conn, plan_id, &progress))?;
                completed.push((item, snapshot_ref));
                trace_operation(
                    "item_receipt",
                    plan_id,
                    Some(&operation_id),
                    Some(item.seq),
                    Some("completed"),
                );
            }
            Err(error) => {
                upsert_progress_receipt(
                    &mut item_receipts,
                    WorkspaceOperationItemReceipt {
                        item_id: item.item_id.clone(),
                        seq: item.seq,
                        status: WorkspaceOperationItemStatus::Failed,
                        error_code: Some(error.code.clone()),
                        error_message: Some(error.message.clone()),
                        snapshot_ref: None,
                        completed_at: now_millis(),
                    },
                );
                progress.item_receipts = item_receipts.clone();
                db.with(|conn| persist_progress(conn, plan_id, &progress))?;
                failure = Some(error);
                trace_operation(
                    "item_receipt",
                    plan_id,
                    Some(&operation_id),
                    Some(item.seq),
                    failure.as_ref().map(|value| value.code.as_str()),
                );
                break;
            }
        }
    }

    let mut compensation_receipts = progress.compensation_receipts.clone();
    let (final_status, terminal_event) = if failure.is_none() && content_barrier {
        (
            WorkspaceOperationStatus::AwaitingContent,
            WorkspaceOperationEvent::ContentRequired,
        )
    } else if failure.is_none() {
        (
            WorkspaceOperationStatus::Completed,
            WorkspaceOperationEvent::AllItemsOk,
        )
    } else {
        db.with(|conn| {
            advance_plan(
                conn,
                plan_id,
                WorkspaceOperationEvent::ItemFail,
                Some(&operation_id),
            )
            .map_err(|error| db_error("资源操作状态转移失败", error))
        })?;
        let mut compensation_failed = false;
        for (item, snapshot_ref) in completed.into_iter().rev() {
            upsert_progress_receipt(
                &mut compensation_receipts,
                WorkspaceOperationItemReceipt {
                    item_id: item.item_id.clone(),
                    seq: item.seq,
                    status: WorkspaceOperationItemStatus::Attempted,
                    error_code: None,
                    error_message: None,
                    snapshot_ref: snapshot_ref.clone(),
                    completed_at: now_millis(),
                },
            );
            progress.compensation_receipts = compensation_receipts.clone();
            db.with(|conn| persist_progress(conn, plan_id, &progress))?;
            match compensate_item_with_db(db, root, item, snapshot_ref.as_deref()) {
                Ok(()) => upsert_progress_receipt(
                    &mut compensation_receipts,
                    WorkspaceOperationItemReceipt {
                        item_id: item.item_id.clone(),
                        seq: item.seq,
                        status: WorkspaceOperationItemStatus::Compensated,
                        error_code: None,
                        error_message: None,
                        snapshot_ref,
                        completed_at: now_millis(),
                    },
                ),
                Err(error) => {
                    compensation_failed = true;
                    upsert_progress_receipt(
                        &mut compensation_receipts,
                        WorkspaceOperationItemReceipt {
                            item_id: item.item_id.clone(),
                            seq: item.seq,
                            status: WorkspaceOperationItemStatus::Failed,
                            error_code: Some(error.code),
                            error_message: Some(error.message),
                            snapshot_ref,
                            completed_at: now_millis(),
                        },
                    );
                }
            }
            progress.compensation_receipts = compensation_receipts.clone();
            db.with(|conn| persist_progress(conn, plan_id, &progress))?;
        }
        if compensation_failed || resuming_content {
            (
                WorkspaceOperationStatus::PartialFailed,
                WorkspaceOperationEvent::CompensationFail,
            )
        } else {
            (
                WorkspaceOperationStatus::FailedCompensated,
                WorkspaceOperationEvent::CompensationOk,
            )
        }
    };

    let current_after = after_manifest(root, &plan.operation_items);
    let entry_operation_id = if resuming_content {
        format!("{operation_id}-content-saved")
    } else {
        operation_id.clone()
    };
    let entry = entry_from_receipts(
        &plan,
        &entry_operation_id,
        item_receipts.clone(),
        compensation_receipts.clone(),
        current_after,
        final_status,
    );
    // 文件系统动作先完成，随后在同一数据库事务内原子写入失效 Diff、历史条目、
    // 执行回执和终态。任一步失败时计划仍停留在 Executing/Compensating，启动恢复
    // 可依据 progress_json 将真实磁盘结果收束为 Interrupted，而不会出现“终态已写入、
    // 回执或时间轴缺失”的不可恢复窗口。
    let receipt = db.with(|conn| {
    let transaction = conn
        .unchecked_transaction()
        .map_err(|error| db_error("启动资源操作收束事务失败", error))?;
    let invalidated_diff_ids = if final_status == WorkspaceOperationStatus::Completed {
        invalidate_affected_diffs(&transaction, &plan.workspace_id, &targets, &operation_id)?
    } else {
        Vec::new()
    };
    let receipt = WorkspaceOperationReceipt {
        operation_id,
        plan_id: plan.plan_id,
        final_status,
        item_receipts,
        compensation_receipts,
        entry_id: Some(entry.entry_id.clone()),
        invalidated_diff_ids,
    };
    append_operation_entry(&transaction, &entry)
        .map_err(|error| db_error("记录 WorkspaceTimeline 资源条目失败", error))?;
    if matches!(final_status, WorkspaceOperationStatus::Completed | WorkspaceOperationStatus::AwaitingContent) && !resuming_content {
        transaction
            .execute(
                "UPDATE create_document_bundles SET operation_id=?2, status='resource_created', updated_at=?3 \
                 WHERE plan_id=?1 AND workspace_id=?4",
                params![plan_id, receipt.operation_id, now_millis(), plan.workspace_id],
            )
            .map_err(|error| db_error("绑定新建文档组合资源结果失败", error))?;
    }
    persist_outcome(&transaction, plan_id, &receipt)?;
    advance_plan(
        &transaction,
        plan_id,
        terminal_event,
        Some(&receipt.operation_id),
    )
    .map_err(|error| db_error("收束资源操作计划失败", error))?;
    transaction
        .commit()
        .map_err(|error| db_error("提交资源操作收束事务失败", error))?;
    Ok(receipt)
    })?;
    trace_operation(
        "terminal",
        plan_id,
        Some(&receipt.operation_id),
        None,
        Some(status_text(receipt.final_status)),
    );
    Ok(receipt)
}

pub fn cancel_operation_plan(
    conn: &Connection,
    workspace_id: &str,
    plan_id: &str,
    request_id: &str,
) -> Result<WorkspaceOperationPlan, IpcError> {
    let plan = load_plan(conn, plan_id)
        .map_err(|error| db_error("读取资源操作计划失败", error))?
        .ok_or_else(|| operation_error("WS_OPERATION_NOT_FOUND", "资源操作计划不存在", false))?;
    if plan.workspace_id != workspace_id {
        return Err(operation_error(
            "WS_OPERATION_WORKSPACE_MISMATCH",
            "资源操作计划不属于当前 workspace",
            false,
        ));
    }
    decision_identity(conn, &plan, request_id, "cancel")?;
    if plan.status == WorkspaceOperationStatus::Rejected {
        return Ok(plan);
    }
    advance_plan(conn, plan_id, WorkspaceOperationEvent::UserReject, None)
        .map_err(|error| db_error("拒绝资源操作计划失败", error))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::types::{
        WorkspaceOperationConsequences, WorkspaceOperationItem, WorkspaceOperationKind,
        WorkspaceResourceKind,
    };

    fn fresh_db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    fn plan() -> WorkspaceOperationPlan {
        WorkspaceOperationPlan {
            plan_id: "plan-1".into(),
            operation_id: None,
            idempotency_key: "idem-1".into(),
            workspace_id: "ws-1".into(),
            task_run_id: Some("run-1".into()),
            source_turn_id: Some("turn-1".into()),
            operation_items: vec![WorkspaceOperationItem {
                item_id: "item-1".into(),
                seq: 0,
                kind: WorkspaceOperationKind::DeleteResource,
                source_rel_path: Some("a.md".into()),
                target_rel_path: None,
                resource_kind: WorkspaceResourceKind::File,
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            }],
            frozen_manifest: vec![],
            baseline_set: vec![],
            consequences: WorkspaceOperationConsequences::default(),
            compensation_policy: "fail_fast_compensate".into(),
            initial_content_ref: None,
            decision_request_id: None,
            status: WorkspaceOperationStatus::Planning,
            created_at: 1,
            updated_at: 1,
        }
    }

    fn temp_workspace(tag: &str) -> (Connection, WorkspaceRef, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "binder-wop-{tag}-{}-{}",
            std::process::id(),
            generated_id("test")
        ));
        std::fs::create_dir_all(&root).unwrap();
        let conn = fresh_db();
        conn.execute(
            "INSERT INTO workspaces (workspace_id,root_path,is_active,opened_at) VALUES ('ws-1',?1,1,0)",
            [root.to_string_lossy().as_ref()],
        )
        .unwrap();
        let workspace = WorkspaceRef {
            workspace_id: "ws-1".into(),
            root_path: root.to_string_lossy().into_owned(),
            is_active: true,
        };
        (conn, workspace, root)
    }

    // covers: BR-WS-STATE-003
    // covers: BR-WS-PERSIST-003
    #[test]
    fn sm_ws04_forbids_skipping_confirmation_and_revalidation() {
        use WorkspaceOperationEvent::*;
        use WorkspaceOperationStatus::*;
        assert_eq!(transition(Planning, PlanReady), Some(WaitingConfirm));
        assert_eq!(transition(WaitingConfirm, UserConfirm), Some(Revalidating));
        assert_eq!(transition(Revalidating, BaselineValid), Some(Executing));
        assert_eq!(transition(Executing, AllItemsOk), Some(Completed));
        assert_eq!(transition(WaitingConfirm, AllItemsOk), None);
        assert_eq!(transition(Rejected, UserConfirm), None);
        assert_eq!(
            transition(Compensating, CompensationFail),
            Some(PartialFailed)
        );
    }

    // covers: BR-WS-DATA-003
    #[test]
    fn persisted_plan_keeps_frozen_items_and_binds_one_decision() {
        let conn = fresh_db();
        let p = plan();
        insert_plan(&conn, &p).unwrap();
        let waiting =
            advance_plan(&conn, &p.plan_id, WorkspaceOperationEvent::PlanReady, None).unwrap();
        assert_eq!(waiting.operation_items, p.operation_items);
        let bound = bind_decision_request(&conn, &p.plan_id, "decision-1").unwrap();
        assert_eq!(bound.decision_request_id.as_deref(), Some("decision-1"));
        assert!(bind_decision_request(&conn, &p.plan_id, "decision-2").is_err());
        assert!(
            insert_plan(&conn, &p).is_err(),
            "plan identity and idempotency key are unique"
        );
    }

    // covers: BR-WS-PERSIST-003
    #[test]
    fn restart_interrupts_nonterminal_plans_without_resuming_execution() {
        let conn = fresh_db();
        let p = plan();
        insert_plan(&conn, &p).unwrap();
        advance_plan(&conn, &p.plan_id, WorkspaceOperationEvent::PlanReady, None).unwrap();
        assert_eq!(interrupt_nonterminal_plans(&conn).unwrap(), 1);
        assert_eq!(
            load_plan(&conn, &p.plan_id).unwrap().unwrap().status,
            WorkspaceOperationStatus::Interrupted
        );
        assert_eq!(
            transition(
                WorkspaceOperationStatus::Interrupted,
                WorkspaceOperationEvent::UserConfirm
            ),
            None
        );
    }

    // covers: BR-WS-PERSIST-003
    // 异常退出时逐项 journal 必须投影为可审计 Interrupted 条目；恢复仍生成新计划输入，绝不续跑旧计划。
    #[test]
    fn restart_materializes_persisted_item_progress_as_interrupted_recovery_input() {
        let (conn, workspace, root) = temp_workspace("interrupted-progress");
        let mut p = plan();
        p.operation_items[0] = WorkspaceOperationItem {
            item_id: "item-create".into(),
            seq: 0,
            kind: WorkspaceOperationKind::CreateDocument,
            source_rel_path: None,
            target_rel_path: Some("created.md".into()),
            resource_kind: WorkspaceResourceKind::File,
            recursive: false,
            restore_payload_ref: None,
            attachment_id: None,
            session_id: None,
        };
        insert_plan(&conn, &p).unwrap();
        advance_plan(&conn, &p.plan_id, WorkspaceOperationEvent::PlanReady, None).unwrap();
        advance_plan(
            &conn,
            &p.plan_id,
            WorkspaceOperationEvent::UserConfirm,
            Some("operation-interrupted"),
        )
        .unwrap();
        advance_plan(
            &conn,
            &p.plan_id,
            WorkspaceOperationEvent::BaselineValid,
            Some("operation-interrupted"),
        )
        .unwrap();
        std::fs::write(root.join("created.md"), b"created before crash").unwrap();
        persist_progress(
            &conn,
            &p.plan_id,
            &WorkspaceOperationProgress {
                item_receipts: vec![WorkspaceOperationItemReceipt {
                    item_id: "item-create".into(),
                    seq: 0,
                    status: WorkspaceOperationItemStatus::Completed,
                    error_code: None,
                    error_message: None,
                    snapshot_ref: None,
                    completed_at: now_millis(),
                }],
                compensation_receipts: Vec::new(),
            },
        )
        .unwrap();

        assert_eq!(interrupt_nonterminal_plans(&conn).unwrap(), 1);
        let entry = load_operation_entry(&conn, "operation-interrupted")
            .unwrap()
            .expect("journal must become an interrupted timeline entry");
        assert_eq!(entry.final_status, WorkspaceOperationStatus::Interrupted);
        let reverse = restore_intents_from_entry(&conn, &entry).unwrap();
        assert_eq!(reverse.len(), 1);
        assert_eq!(reverse[0].kind, WorkspaceOperationKind::DeleteResource);
        assert_eq!(reverse[0].source_path.as_deref(), Some("created.md"));
        assert!(root.join("created.md").exists(), "启动恢复不得自动补偿磁盘");
        let _ = std::fs::remove_dir_all(root);
        let _ = workspace;
    }

    // covers: BR-WS-STATE-003
    // covers: BR-WS-DATA-003
    // covers: BR-WS-OBS-002
    #[test]
    fn plan_freezes_real_baseline_and_execute_requires_bound_resolved_decision() {
        let (conn, workspace, root) = temp_workspace("delete");
        std::fs::write(root.join("a.md"), b"body").unwrap();
        let task_run_id = crate::ag::task::begin_turn(
            &conn,
            &workspace.workspace_id,
            "session-1",
            Some("delete a"),
        )
        .unwrap();
        let plan = plan_operation(
            &conn,
            &workspace,
            &[WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: Some("a.md".into()),
                target_path: None,
                resource_kind: Some(WorkspaceResourceKind::File),
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            }],
            Some(&task_run_id),
            Some("turn-1"),
            None,
        )
        .unwrap();
        assert_eq!(plan.status, WorkspaceOperationStatus::WaitingConfirm);
        assert_eq!(
            plan.baseline_set[0].content_hash.as_deref(),
            Some(
                super::super::save::content_hash(b"body")
                    .to_string()
                    .as_str()
            )
        );
        assert_eq!(
            execute_operation_plan(&conn, &workspace, &plan.plan_id, "not-a-decision")
                .unwrap_err()
                .code,
            "WS_OPERATION_DECISION_MISMATCH"
        );
        assert!(root.join("a.md").exists(), "未授权不得产生磁盘副作用");

        let decision = crate::ag::task::propose_decision(
            &conn,
            &task_run_id,
            "permission",
            serde_json::json!({"workspaceOperationPlanId": plan.plan_id}),
        )
        .unwrap();
        bind_decision_request(&conn, &plan.plan_id, &decision.request_id).unwrap();
        crate::ag::task::resolve_decision(&conn, &decision.request_id, "confirm").unwrap();
        let receipt =
            execute_operation_plan(&conn, &workspace, &plan.plan_id, &decision.request_id).unwrap();
        assert_eq!(receipt.final_status, WorkspaceOperationStatus::Completed);
        assert!(!root.join("a.md").exists());
        assert!(receipt.item_receipts[0].snapshot_ref.is_some());
        let repeated =
            execute_operation_plan(&conn, &workspace, &plan.plan_id, &decision.request_id).unwrap();
        assert_eq!(repeated.operation_id, receipt.operation_id);
        assert_eq!(
            conn.query_row::<i64, _, _>(
                "SELECT COUNT(*) FROM workspace_operation_entries",
                [],
                |row| row.get(0)
            )
            .unwrap(),
            1,
            "重复确认/执行不能重复写盘或历史"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-STATE-003
    // covers: BR-WS-PERSIST-003
    #[test]
    fn shared_execution_releases_database_during_io_and_claims_once() {
        let (conn, workspace, root) = temp_workspace("shared-execution");
        std::fs::write(root.join("a.md"), b"original").unwrap();
        let task =
            crate::ag::task::begin_turn(&conn, &workspace.workspace_id, "session", None).unwrap();
        let plan = plan_operation(
            &conn,
            &workspace,
            &[WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: Some("a.md".into()),
                target_path: None,
                resource_kind: Some(WorkspaceResourceKind::File),
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            }],
            Some(&task),
            Some("turn"),
            None,
        )
        .unwrap();
        let decision = crate::ag::task::propose_decision(
            &conn,
            &task,
            "permission",
            serde_json::json!({"workspaceOperationPlanId":plan.plan_id}),
        )
        .unwrap();
        bind_decision_request(&conn, &plan.plan_id, &decision.request_id).unwrap();
        crate::ag::task::resolve_decision(&conn, &decision.request_id, "confirm").unwrap();
        let db = std::sync::Mutex::new(conn);
        std::thread::scope(|scope| {
            let (started_tx, started_rx) = std::sync::mpsc::channel();
            let (release_tx, release_rx) = std::sync::mpsc::channel();
            let worker = scope.spawn(|| {
                execute_operation_plan_with_db(
                    &OperationDb::Shared(&db),
                    &workspace,
                    &plan.plan_id,
                    &decision.request_id,
                    move || {
                        started_tx.send(()).unwrap();
                        release_rx
                            .recv_timeout(std::time::Duration::from_secs(3))
                            .unwrap();
                    },
                )
            });
            started_rx
                .recv_timeout(std::time::Duration::from_secs(3))
                .unwrap();
            {
                let conn = db
                    .try_lock()
                    .expect("slow resource work must not hold the core database");
                crate::ag::task::settle_turn(&conn, &task, crate::ag::task::TurnOutcome::Cancelled)
                    .unwrap();
            }
            assert!(
                execute_operation_plan_shared(&db, &workspace, &plan.plan_id, &decision.request_id)
                    .is_err(),
                "an in-flight claim must not execute again"
            );
            release_tx.send(()).unwrap();
            let receipt = worker.join().unwrap().unwrap();
            assert_eq!(receipt.final_status, WorkspaceOperationStatus::Completed);
            assert!(
                !root.join("a.md").exists(),
                "already-started execution is not a promised rollback"
            );
            let conn = db.lock().unwrap();
            assert_eq!(
                crate::ag::task::load_task_run(&conn, &task)
                    .unwrap()
                    .unwrap()
                    .status,
                crate::ag::task::TaskRunStatus::Cancelled
            );
            assert_eq!(
                load_outcome(&conn, &plan.plan_id)
                    .unwrap()
                    .unwrap()
                    .operation_id,
                receipt.operation_id
            );
            assert_eq!(
                conn.query_row::<i64, _, _>(
                    "SELECT COUNT(*) FROM workspace_operation_entries",
                    [],
                    |row| row.get(0)
                )
                .unwrap(),
                1
            );
        });
        std::fs::remove_dir_all(root).unwrap();
    }

    // covers: BR-WS-STATE-003
    // covers: BR-WS-PERSIST-003
    #[test]
    fn baseline_drift_expires_plan_with_zero_disk_mutation() {
        let (conn, workspace, root) = temp_workspace("drift");
        std::fs::write(root.join("a.md"), b"v1").unwrap();
        let task_run_id = crate::ag::task::begin_turn(&conn, "ws-1", "session-1", None).unwrap();
        let plan = plan_operation(
            &conn,
            &workspace,
            &[WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: Some("a.md".into()),
                target_path: None,
                resource_kind: Some(WorkspaceResourceKind::File),
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            }],
            Some(&task_run_id),
            None,
            None,
        )
        .unwrap();
        let decision = crate::ag::task::propose_decision(
            &conn,
            &task_run_id,
            "permission",
            serde_json::json!({}),
        )
        .unwrap();
        bind_decision_request(&conn, &plan.plan_id, &decision.request_id).unwrap();
        crate::ag::task::resolve_decision(&conn, &decision.request_id, "confirm").unwrap();
        std::fs::write(root.join("a.md"), b"external change").unwrap();
        assert_eq!(
            execute_operation_plan(&conn, &workspace, &plan.plan_id, &decision.request_id)
                .unwrap_err()
                .code,
            "WS_OPERATION_BASELINE_DRIFT"
        );
        assert_eq!(
            std::fs::read(root.join("a.md")).unwrap(),
            b"external change"
        );
        assert_eq!(
            load_plan(&conn, &plan.plan_id).unwrap().unwrap().status,
            WorkspaceOperationStatus::Expired
        );
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-PERSIST-003
    // covers: BR-WS-DATA-003
    #[test]
    fn batch_failure_stops_and_reverse_compensates_completed_items() {
        let (conn, workspace, root) = temp_workspace("compensate");
        let task_run_id = crate::ag::task::begin_turn(&conn, "ws-1", "session-1", None).unwrap();
        let duplicate_create = WorkspaceOperationIntent {
            kind: WorkspaceOperationKind::CreateDocument,
            source_path: None,
            target_path: Some("same.md".into()),
            resource_kind: Some(WorkspaceResourceKind::File),
            recursive: false,
            restore_payload_ref: None,
            attachment_id: None,
            session_id: None,
        };
        let plan = plan_operation(
            &conn,
            &workspace,
            &[duplicate_create.clone(), duplicate_create],
            Some(&task_run_id),
            None,
            None,
        )
        .unwrap();
        let decision = crate::ag::task::propose_decision(
            &conn,
            &task_run_id,
            "permission",
            serde_json::json!({}),
        )
        .unwrap();
        bind_decision_request(&conn, &plan.plan_id, &decision.request_id).unwrap();
        crate::ag::task::resolve_decision(&conn, &decision.request_id, "confirm").unwrap();
        let receipt =
            execute_operation_plan(&conn, &workspace, &plan.plan_id, &decision.request_id).unwrap();
        assert_eq!(
            receipt.final_status,
            WorkspaceOperationStatus::FailedCompensated
        );
        assert!(!root.join("same.md").exists(), "已完成的第一项必须反向补偿");
        assert_eq!(receipt.item_receipts.len(), 2);
        assert_eq!(receipt.compensation_receipts.len(), 1);
        let entry = load_operation_entry(&conn, &receipt.operation_id)
            .unwrap()
            .unwrap();
        assert_eq!(
            restore_intents_from_entry(&conn, &entry).unwrap_err().code,
            "WS_OPERATION_NOT_RECOVERABLE",
            "已经补偿的完成项不得再次出现在恢复计划里"
        );
        std::fs::create_dir(root.join("created-folder")).unwrap();
        std::fs::write(root.join("created-folder/external.txt"), b"EXTERNAL").unwrap();
        let folder = WorkspaceOperationItem {
            item_id: "created-folder".into(),
            seq: 0,
            kind: WorkspaceOperationKind::CreateFolder,
            source_rel_path: None,
            target_rel_path: Some("created-folder".into()),
            resource_kind: WorkspaceResourceKind::Folder,
            recursive: false,
            restore_payload_ref: None,
            attachment_id: None,
            session_id: None,
        };
        assert!(
            compensate_item_with_db(&OperationDb::Borrowed(&conn), &root, &folder, None).is_err()
        );
        assert_eq!(
            std::fs::read(root.join("created-folder/external.txt")).unwrap(),
            b"EXTERNAL"
        );
        std::fs::remove_file(root.join("created-folder/external.txt")).unwrap();
        compensate_item_with_db(&OperationDb::Borrowed(&conn), &root, &folder, None).unwrap();
        assert!(!root.join("created-folder").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-DATA-003
    #[test]
    fn folder_plan_reports_real_recursive_impact_count() {
        let (conn, workspace, root) = temp_workspace("recursive-count");
        std::fs::create_dir_all(root.join("folder/nested")).unwrap();
        std::fs::write(root.join("folder/a.md"), b"a").unwrap();
        std::fs::write(root.join("folder/nested/b.md"), b"b").unwrap();
        let plan = plan_operation(
            &conn,
            &workspace,
            &[WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: Some("folder".into()),
                target_path: None,
                resource_kind: Some(WorkspaceResourceKind::Folder),
                recursive: true,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            }],
            None,
            None,
            None,
        )
        .unwrap();
        assert_eq!(
            plan.consequences.recursive_count, 4,
            "目标目录本身与三个子资源均计入影响"
        );
        assert!(root.join("folder").exists(), "生成确认卡不得改变磁盘");
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-STATE-003
    // covers: BR-WS-DATA-003
    // covers: BR-WS-PERSIST-003
    #[test]
    fn create_document_rejection_requires_resource_disk_and_logical_guard() {
        let (conn, workspace, root) = temp_workspace("create-bundle-guard");
        std::fs::write(root.join("created.md"), b"").unwrap();
        let baseline = capture_baseline(&root, "created.md").unwrap();
        let guard_ref = "guard-create-1";
        let guard = CreateDocumentRejectionGuard {
            plan_id: "plan-create-1".into(),
            operation_id: "operation-create-1".into(),
            target: DocRef {
                workspace_id: workspace.workspace_id.clone(),
                rel_path: "created.md".into(),
                doc_type: "md".into(),
            },
            disk_baseline: baseline,
            logical_session_version: 1,
            logical_content_hash: "empty-hash".into(),
            created_at: now_millis(),
        };
        store_payload(
            &conn,
            guard_ref,
            &workspace.workspace_id,
            "create_document_rejection_guard",
            &guard,
        )
        .unwrap();
        upsert_create_document_bundle(
            &conn,
            &CreateDocumentBundle {
                plan_id: guard.plan_id.clone(),
                workspace_id: workspace.workspace_id.clone(),
                target: guard.target.clone(),
                initial_content_ref: "initial-content-1".into(),
                operation_id: Some(guard.operation_id.clone()),
                initial_diff_id: Some("diff-create-1".into()),
                rejection_guard_ref: Some(guard_ref.into()),
                status: "initial_diff_pending".into(),
            },
        )
        .unwrap();

        acknowledge_create_document_preview(&conn, "diff-create-1", 2, "after-hash").unwrap();
        assert!(validate_create_document_diff_guard(
            &conn,
            &workspace,
            "diff-create-1",
            2,
            "after-hash",
        )
        .unwrap());
        assert_eq!(
            validate_create_document_diff_guard(
                &conn,
                &workspace,
                "diff-create-1",
                3,
                "manual-edit-hash",
            )
            .unwrap_err()
            .code,
            "WS_CREATE_BUNDLE_BASELINE_ADVANCED",
            "手动编辑推进基线后，旧初始 Diff 的显式接受也必须失效"
        );
        let advanced = discard_created_resource_if_guard_matches(
            &conn,
            &workspace,
            "diff-create-1",
            3,
            "manual-edit-hash",
        )
        .unwrap_err();
        assert_eq!(advanced.code, "WS_CREATE_BUNDLE_BASELINE_ADVANCED");
        assert!(root.join("created.md").exists(), "guard 失配绝不能删除文件");

        let entry = discard_created_resource_if_guard_matches(
            &conn,
            &workspace,
            "diff-create-1",
            2,
            "after-hash",
        )
        .unwrap()
        .expect("绑定初始 Diff 拒绝应记录资源补偿条目");
        assert!(!root.join("created.md").exists());
        assert_eq!(entry.restore_kind, "discard_created_resource");
        assert_eq!(
            list_operation_entries(&conn, &workspace.workspace_id)
                .unwrap()
                .len(),
            1
        );
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-PERSIST-003
    #[test]
    fn create_document_open_failure_compensates_disk_and_bundle_atomically() {
        let (conn, workspace, root) = temp_workspace("create-open-failure");
        std::fs::write(root.join("created.md"), b"").unwrap();
        let created_baseline = capture_baseline(&root, "created.md").unwrap();
        let create_entry = WorkspaceOperationEntry {
            entry_id: "entry-create-open".into(),
            operation_id: "operation-create-open".into(),
            plan_id: "plan-create-open".into(),
            workspace_id: workspace.workspace_id.clone(),
            before_manifest: vec![WorkspaceResourceBaseline {
                rel_path: "created.md".into(),
                exists: false,
                resource_kind: None,
                size: None,
                modified_at: None,
                content_hash: None,
                manifest_hash: None,
            }],
            after_manifest: vec![created_baseline],
            item_receipts: Vec::new(),
            compensation_receipts: Vec::new(),
            restore_kind: "workspace_operation".into(),
            restore_payload_ref: None,
            final_status: WorkspaceOperationStatus::Completed,
            created_at: now_millis(),
        };
        append_operation_entry(&conn, &create_entry).unwrap();
        upsert_create_document_bundle(
            &conn,
            &CreateDocumentBundle {
                plan_id: "plan-create-open".into(),
                workspace_id: workspace.workspace_id.clone(),
                target: DocRef {
                    workspace_id: workspace.workspace_id.clone(),
                    rel_path: "created.md".into(),
                    doc_type: "md".into(),
                },
                initial_content_ref: "initial-content".into(),
                operation_id: Some("operation-create-open".into()),
                initial_diff_id: None,
                rejection_guard_ref: None,
                status: "resource_created".into(),
            },
        )
        .unwrap();

        let compensation =
            compensate_create_document_open_failure(&conn, &workspace, "plan-create-open").unwrap();
        assert_eq!(
            compensation.final_status,
            WorkspaceOperationStatus::FailedCompensated
        );
        assert!(!root.join("created.md").exists());
        assert_eq!(
            load_create_document_bundle(&conn, "plan-create-open")
                .unwrap()
                .unwrap()
                .status,
            "open_failed_compensated"
        );
        assert!(load_operation_entry(&conn, &compensation.operation_id)
            .unwrap()
            .is_some());

        std::fs::write(root.join("project.md"), b"").unwrap();
        let projection_baseline = capture_baseline(&root, "project.md").unwrap();
        let projection_entry = WorkspaceOperationEntry {
            entry_id: "entry-create-projection".into(),
            operation_id: "operation-create-projection".into(),
            plan_id: "plan-create-projection".into(),
            workspace_id: workspace.workspace_id.clone(),
            before_manifest: vec![WorkspaceResourceBaseline {
                rel_path: "project.md".into(),
                exists: false,
                resource_kind: None,
                size: None,
                modified_at: None,
                content_hash: None,
                manifest_hash: None,
            }],
            after_manifest: vec![projection_baseline],
            item_receipts: Vec::new(),
            compensation_receipts: Vec::new(),
            restore_kind: "workspace_operation".into(),
            restore_payload_ref: None,
            final_status: WorkspaceOperationStatus::Completed,
            created_at: now_millis(),
        };
        append_operation_entry(&conn, &projection_entry).unwrap();
        upsert_create_document_bundle(
            &conn,
            &CreateDocumentBundle {
                plan_id: "plan-create-projection".into(),
                workspace_id: workspace.workspace_id.clone(),
                target: DocRef {
                    workspace_id: workspace.workspace_id.clone(),
                    rel_path: "project.md".into(),
                    doc_type: "md".into(),
                },
                initial_content_ref: "initial-content".into(),
                operation_id: Some("operation-create-projection".into()),
                initial_diff_id: None,
                rejection_guard_ref: None,
                status: "resource_created".into(),
            },
        )
        .unwrap();
        let projection_compensation = compensate_create_document_projection_preflight_failure(
            &conn,
            &workspace,
            "plan-create-projection",
        )
        .unwrap();
        assert!(!root.join("project.md").exists());
        assert_eq!(
            projection_compensation.restore_kind,
            "create_document_projection_failure"
        );
        assert_eq!(
            load_create_document_bundle(&conn, "plan-create-projection")
                .unwrap()
                .unwrap()
                .status,
            "projection_failed_compensated"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-PERSIST-003, BR-WS-STATE-003, BR-WS-OBS-002
    #[test]
    fn legacy_bundle_compensation_restores_all_siblings_without_overwriting_external_changes() {
        for scenario in ["restore", "external", "directory"] {
            let (conn, workspace, root) = temp_workspace(&format!("legacy-bundle-{scenario}"));
            std::fs::write(root.join("old.txt"), "OLD-SNAPSHOT").unwrap();
            let run =
                crate::ag::task::begin_turn(&conn, &workspace.workspace_id, "legacy-session", None)
                    .unwrap();
            let target = if scenario == "directory" {
                "newdir/new.txt"
            } else {
                "new.txt"
            };
            let mut intents = Vec::new();
            if scenario == "directory" {
                intents.push(WorkspaceOperationIntent {
                    kind: WorkspaceOperationKind::CreateFolder,
                    source_path: None,
                    target_path: Some("newdir".into()),
                    resource_kind: Some(WorkspaceResourceKind::Folder),
                    recursive: false,
                    restore_payload_ref: None,
                    attachment_id: None,
                    session_id: None,
                });
            }
            intents.push(WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::CreateDocument,
                source_path: None,
                target_path: Some(target.into()),
                resource_kind: Some(WorkspaceResourceKind::File),
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            });
            intents.push(WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: Some("old.txt".into()),
                target_path: None,
                resource_kind: Some(WorkspaceResourceKind::File),
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            });
            // A real resource execution without the new content dependency reproduces
            // the old persisted resource-first group; compensation is production code.
            let plan = plan_operation(
                &conn,
                &workspace,
                &intents,
                Some(&run),
                Some("legacy-turn"),
                None,
            )
            .unwrap();
            let decision = crate::ag::task::propose_decision(
                &conn,
                &run,
                "permission",
                serde_json::json!({"workspaceOperationPlanId":plan.plan_id}),
            )
            .unwrap();
            bind_decision_request(&conn, &plan.plan_id, &decision.request_id).unwrap();
            crate::ag::task::resolve_decision(&conn, &decision.request_id, "confirm").unwrap();
            let executed =
                execute_operation_plan(&conn, &workspace, &plan.plan_id, &decision.request_id)
                    .unwrap();
            assert_eq!(executed.final_status, WorkspaceOperationStatus::Completed);
            assert!(!root.join("old.txt").exists());
            upsert_create_document_bundle(
                &conn,
                &CreateDocumentBundle {
                    plan_id: plan.plan_id.clone(),
                    workspace_id: workspace.workspace_id.clone(),
                    target: DocRef {
                        workspace_id: workspace.workspace_id.clone(),
                        rel_path: target.into(),
                        doc_type: "txt".into(),
                    },
                    initial_content_ref: "legacy-content".into(),
                    operation_id: Some(executed.operation_id.clone()),
                    initial_diff_id: None,
                    rejection_guard_ref: None,
                    status: "resource_created".into(),
                },
            )
            .unwrap();
            if scenario == "external" {
                std::fs::write(root.join("old.txt"), "EXTERNAL").unwrap();
            }
            let compensation =
                compensate_create_document_open_failure(&conn, &workspace, &plan.plan_id);
            if scenario == "external" {
                assert_eq!(
                    compensation.unwrap_err().code,
                    "WS_CREATE_BUNDLE_PARTIAL_FAILED"
                );
                assert_eq!(
                    std::fs::read_to_string(root.join("old.txt")).unwrap(),
                    "EXTERNAL"
                );
                assert!(root.join(target).exists());
                assert_eq!(
                    load_outcome(&conn, &plan.plan_id)
                        .unwrap()
                        .unwrap()
                        .final_status,
                    WorkspaceOperationStatus::PartialFailed
                );
            } else {
                assert_eq!(
                    compensation.unwrap().final_status,
                    WorkspaceOperationStatus::FailedCompensated
                );
                assert_eq!(
                    std::fs::read_to_string(root.join("old.txt")).unwrap(),
                    "OLD-SNAPSHOT"
                );
                assert!(!root.join(target).exists());
                assert!(!root.join("newdir").exists());
                assert_eq!(
                    load_outcome(&conn, &plan.plan_id)
                        .unwrap()
                        .unwrap()
                        .compensation_receipts
                        .len(),
                    intents.len()
                );
                assert_eq!(
                    load_operation_entry(&conn, &executed.operation_id)
                        .unwrap()
                        .unwrap()
                        .final_status,
                    WorkspaceOperationStatus::Completed,
                    "original history is immutable"
                );
            }
            assert_eq!(
                load_plan(&conn, &plan.plan_id).unwrap().unwrap().status,
                WorkspaceOperationStatus::Completed,
                "legacy plan terminal cannot be rewritten by later compensation"
            );
            std::fs::remove_dir_all(root).unwrap();
        }
    }

    // covers: BR-WS-DATA-003
    // covers: BR-WS-PERSIST-003
    #[test]
    fn workspace_timeline_restore_builds_a_new_reverse_plan_intent() {
        let (conn, workspace, root) = temp_workspace("restore-intent");
        std::fs::write(root.join("a.md"), b"body").unwrap();
        let task_run_id = crate::ag::task::begin_turn(&conn, "ws-1", "session-1", None).unwrap();
        let plan = plan_operation(
            &conn,
            &workspace,
            &[WorkspaceOperationIntent {
                kind: WorkspaceOperationKind::DeleteResource,
                source_path: Some("a.md".into()),
                target_path: None,
                resource_kind: Some(WorkspaceResourceKind::File),
                recursive: false,
                restore_payload_ref: None,
                attachment_id: None,
                session_id: None,
            }],
            Some(&task_run_id),
            Some("turn-delete"),
            None,
        )
        .unwrap();
        let decision = crate::ag::task::propose_decision(
            &conn,
            &task_run_id,
            "permission",
            serde_json::json!({}),
        )
        .unwrap();
        bind_decision_request(&conn, &plan.plan_id, &decision.request_id).unwrap();
        crate::ag::task::resolve_decision(&conn, &decision.request_id, "confirm").unwrap();
        let receipt =
            execute_operation_plan(&conn, &workspace, &plan.plan_id, &decision.request_id).unwrap();
        let entry = load_operation_entry(&conn, &receipt.operation_id)
            .unwrap()
            .unwrap();
        let reverse = restore_intents_from_entry(&conn, &entry).unwrap();
        assert_eq!(reverse.len(), 1);
        assert_eq!(reverse[0].kind, WorkspaceOperationKind::RestoreResource);
        assert_eq!(reverse[0].target_path.as_deref(), Some("a.md"));
        assert!(reverse[0].restore_payload_ref.is_some());
        assert!(
            !root.join("a.md").exists(),
            "读取历史只生成新计划输入，不得直接恢复磁盘"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-STATE-009
    // WS-RESOURCE-WRITE-GUARD-01（F2）：人工删除 dirty 会话阻断；非 dirty 时写可恢复快照 +
    // WorkspaceTimeline 条目（manual_delete，plan_id 空），恢复生成 RestoreResource 意图。
    #[test]
    fn manual_delete_blocks_dirty_and_writes_recoverable_entry() {
        let (conn, ws, root) = temp_workspace("manual-delete");
        std::fs::write(root.join("a.md"), "内容").unwrap();
        conn.execute(
            "INSERT INTO ed_session_snapshots \
             (workspace_id,rel_path,content,edit_format,dirty,session_version,content_hash,updated_at) \
             VALUES ('ws-1','a.md','内容','markdown',1,1,'h1',0)",
            [],
        )
        .unwrap();
        let err = record_manual_delete(
            &conn,
            &root,
            &ws.workspace_id,
            "a.md",
            WorkspaceResourceKind::File,
            false,
        )
        .unwrap_err();
        assert_eq!(err.code, "WS_DELETE_DIRTY_TARGET");
        assert!(root.join("a.md").exists(), "dirty 阻断不得删除文件");

        conn.execute("DELETE FROM ed_session_snapshots", [])
            .unwrap();
        let entry = record_manual_delete(
            &conn,
            &root,
            &ws.workspace_id,
            "a.md",
            WorkspaceResourceKind::File,
            false,
        )
        .unwrap();
        assert!(!root.join("a.md").exists(), "非 dirty 删除成功");
        assert_eq!(entry.restore_kind, "manual_delete");
        assert!(entry.plan_id.is_empty(), "人工条目不绑定 plan");
        assert!(
            entry.restore_payload_ref.is_some(),
            "删除必须保存可恢复快照"
        );
        let loaded = load_operation_entry(&conn, &entry.operation_id)
            .unwrap()
            .unwrap();
        assert_eq!(loaded.entry_id, entry.entry_id);
        let intents = restore_intents_from_entry(&conn, &entry).unwrap();
        assert_eq!(intents.len(), 1);
        assert_eq!(intents[0].kind, WorkspaceOperationKind::RestoreResource);
        assert_eq!(intents[0].target_path.as_deref(), Some("a.md"));
        assert!(intents[0].restore_payload_ref.is_some());
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-STATE-009
    // WS-RESOURCE-WRITE-GUARD-01（F2）：人工重命名源 dirty 阻断；成功写 manual_rename 条目、
    // 失效受影响内容 Diff，恢复生成反向重命名意图。
    #[test]
    fn manual_rename_blocks_dirty_and_invalidates_affected_diffs() {
        let (conn, ws, root) = temp_workspace("manual-rename");
        std::fs::write(root.join("a.md"), "内容").unwrap();
        conn.execute(
            "INSERT INTO ed_session_snapshots \
             (workspace_id,rel_path,content,edit_format,dirty,session_version,content_hash,updated_at) \
             VALUES ('ws-1','a.md','内容','markdown',1,1,'h1',0)",
            [],
        )
        .unwrap();
        let err = record_manual_rename(&conn, &root, &ws.workspace_id, "a.md", "b.md").unwrap_err();
        assert_eq!(err.code, "WS_RENAME_DIRTY_TARGET");
        assert!(root.join("a.md").exists(), "dirty 阻断不得重命名");

        conn.execute("DELETE FROM ed_session_snapshots", [])
            .unwrap();
        conn.execute(
            "INSERT INTO pending_diffs \
             (diff_id,workspace_id,rel_path,origin_module,status,payload_ref,created_at) \
             VALUES ('d1','ws-1','a.md','AG','pending','pl1',0)",
            [],
        )
        .unwrap();
        let entry = record_manual_rename(&conn, &root, &ws.workspace_id, "a.md", "b.md").unwrap();
        assert!(!root.join("a.md").exists());
        assert!(root.join("b.md").exists());
        assert_eq!(entry.restore_kind, "manual_rename");
        let status: String = conn
            .query_row(
                "SELECT status FROM pending_diffs WHERE diff_id='d1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(status, "expired", "重命名后受影响 Diff 必须失效");
        let intents = restore_intents_from_entry(&conn, &entry).unwrap();
        assert_eq!(intents.len(), 1);
        assert_eq!(intents[0].kind, WorkspaceOperationKind::RenameResource);
        assert_eq!(intents[0].source_path.as_deref(), Some("b.md"));
        assert_eq!(intents[0].target_path.as_deref(), Some("a.md"));
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-STATE-009
    // covers: BR-WS-DATA-003
    // covers: BR-WS-PERSIST-003
    // 人工时间轴资源恢复（2026-11-28 裁决）：WS 自主恢复已删除 .draft.docx 并同步 BDocx 身份、
    // 冲突拒覆盖（WS_RESTORE_CONFLICT）、反向恢复重命名，全程零 TaskRun / DecisionRequest 写入。
    #[test]
    fn manual_restore_recovers_deleted_draft_rejects_conflict_and_touches_zero_ag_tables() {
        let (conn, ws, root) = temp_workspace("manual-restore-autonomous");
        let draft_path = "sample.draft.docx";
        std::fs::write(root.join(draft_path), b"PK\x03\x04draft-bytes").unwrap();
        super::super::listing::mark_bdocx(&root, draft_path).unwrap();

        let deleted = record_manual_delete(
            &conn,
            &root,
            &ws.workspace_id,
            draft_path,
            WorkspaceResourceKind::File,
            false,
        )
        .unwrap();
        assert_eq!(deleted.item_receipts.len(), 1, "人工删除应记录真实回执");
        assert!(!root.join(draft_path).exists());

        // 1) WS 自主恢复：文件与 BDocx 身份恢复、前进式记 manual_restore 条目、零 AG 表写入
        let restored =
            execute_manual_restore(&conn, &root, &ws.workspace_id, &deleted.entry_id).unwrap();
        assert_eq!(restored.restore_kind, "manual_restore");
        assert_eq!(restored.final_status, WorkspaceOperationStatus::Completed);
        assert_eq!(restored.item_receipts.len(), 1);
        assert_eq!(
            std::fs::read(root.join(draft_path)).unwrap(),
            b"PK\x03\x04draft-bytes"
        );
        assert!(
            super::super::listing::is_bdocx(&root, draft_path),
            "恢复 .draft.docx 后必须保留 BDocx 身份"
        );
        let task_runs_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM task_runs", [], |r| r.get(0))
            .unwrap();
        let decisions_cnt: i64 = conn
            .query_row("SELECT COUNT(*) FROM decision_requests", [], |r| r.get(0))
            .unwrap();
        assert_eq!(task_runs_cnt, 0, "人工时间轴恢复不得创建 TaskRun");
        assert_eq!(decisions_cnt, 0, "人工时间轴恢复不得创建 DecisionRequest");

        // 2) 目标已存在时再次恢复：拒绝覆盖并报 WS_RESTORE_CONFLICT，不覆写当前内容
        std::fs::write(root.join(draft_path), b"newer-content").unwrap();
        let conflict =
            execute_manual_restore(&conn, &root, &ws.workspace_id, &deleted.entry_id).unwrap_err();
        assert_eq!(conflict.code, "WS_RESTORE_CONFLICT");
        assert_eq!(
            std::fs::read(root.join(draft_path)).unwrap(),
            b"newer-content",
            "冲突拒绝不得覆盖现有文件"
        );

        // 3) 恢复记录本身不可二次恢复
        let not_rec = restore_intents_from_entry(&conn, &restored).unwrap_err();
        assert_eq!(not_rec.code, "WS_OPERATION_NOT_RECOVERABLE");

        // 4) 重命名恢复：反向还原到原路径
        std::fs::write(root.join("orig.md"), "hello").unwrap();
        let renamed =
            record_manual_rename(&conn, &root, &ws.workspace_id, "orig.md", "moved.md").unwrap();
        assert_eq!(renamed.item_receipts.len(), 1);
        let undone =
            execute_manual_restore(&conn, &root, &ws.workspace_id, &renamed.entry_id).unwrap();
        assert_eq!(undone.restore_kind, "manual_restore");
        assert!(root.join("orig.md").exists());
        assert!(!root.join("moved.md").exists());

        // 5) 链式多步 Agent 批量条目反向恢复（create a.md + rename a.md→b.md；反向先 rename b→a 再 delete a）：
        // 虚拟存在集应允许第 2 步 delete a.md 通过预检并完整清理 b.md/a.md。
        let plan_id = "plan-chained-restore";
        let op_id = "op-chained-restore";
        let entry_id = "entry-chained-restore";
        std::fs::write(root.join("b.md"), "chained").unwrap();
        let chained_plan = WorkspaceOperationPlan {
            plan_id: plan_id.into(),
            operation_id: Some(op_id.into()),
            idempotency_key: "idem-chained-restore".into(),
            workspace_id: ws.workspace_id.clone(),
            task_run_id: None,
            source_turn_id: None,
            decision_request_id: None,
            operation_items: vec![
                WorkspaceOperationItem {
                    item_id: "i1".into(),
                    seq: 0,
                    kind: WorkspaceOperationKind::CreateDocument,
                    source_rel_path: None,
                    target_rel_path: Some("a.md".into()),
                    resource_kind: WorkspaceResourceKind::File,
                    recursive: false,
                    restore_payload_ref: None,
                    attachment_id: None,
                    session_id: None,
                },
                WorkspaceOperationItem {
                    item_id: "i2".into(),
                    seq: 1,
                    kind: WorkspaceOperationKind::RenameResource,
                    source_rel_path: Some("a.md".into()),
                    target_rel_path: Some("b.md".into()),
                    resource_kind: WorkspaceResourceKind::File,
                    recursive: false,
                    restore_payload_ref: None,
                    attachment_id: None,
                    session_id: None,
                },
            ],
            frozen_manifest: Vec::new(),
            baseline_set: Vec::new(),
            consequences: WorkspaceOperationConsequences {
                affected_sessions: Vec::new(),
                affected_diffs: Vec::new(),
                affected_references: Vec::new(),
                recursive_count: 1,
                recoverable: true,
            },
            compensation_policy: "fail_fast_compensate".into(),
            initial_content_ref: None,
            status: WorkspaceOperationStatus::Completed,
            created_at: 1,
            updated_at: 1,
        };
        insert_plan(&conn, &chained_plan).unwrap();
        let chained_entry = WorkspaceOperationEntry {
            entry_id: entry_id.into(),
            operation_id: op_id.into(),
            plan_id: plan_id.into(),
            workspace_id: ws.workspace_id.clone(),
            before_manifest: Vec::new(),
            after_manifest: capture_baseline(&root, "b.md").ok().into_iter().collect(),
            item_receipts: vec![
                WorkspaceOperationItemReceipt {
                    item_id: "i1".into(),
                    seq: 0,
                    status: WorkspaceOperationItemStatus::Completed,
                    error_code: None,
                    error_message: None,
                    snapshot_ref: None,
                    completed_at: 1,
                },
                WorkspaceOperationItemReceipt {
                    item_id: "i2".into(),
                    seq: 1,
                    status: WorkspaceOperationItemStatus::Completed,
                    error_code: None,
                    error_message: None,
                    snapshot_ref: None,
                    completed_at: 2,
                },
            ],
            compensation_receipts: Vec::new(),
            restore_kind: "workspace_operation".into(),
            restore_payload_ref: None,
            final_status: WorkspaceOperationStatus::Completed,
            created_at: 2,
        };
        append_operation_entry(&conn, &chained_entry).unwrap();
        let chained_undone =
            execute_manual_restore(&conn, &root, &ws.workspace_id, entry_id).unwrap();
        assert_eq!(chained_undone.final_status, WorkspaceOperationStatus::Completed);
        assert!(!root.join("b.md").exists());
        assert!(!root.join("a.md").exists());

        let _ = std::fs::remove_dir_all(root);
    }
}
