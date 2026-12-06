//! W5 · 标准 XLSX 工作簿 Diff Edit 独立预览层与裁决生命周期（DE-DIFF / BR-DE-DATA-004）
//!
//! 承接 `docs/01_modules/SYS/A-SYS-I-P-05_标准XLSX工作簿协议.md`：
//! - 工作簿 pending 提案与手工 `journal` 严格分层持有；
//! - 提案生成前先在 `ed::xlsx_session::dry_run_patches` 隔离试算（含 W4 公式结果校验），失败零副作用；
//! - 手工编辑推进会话 `revision` 后，旧基线提案保守转入 `expired`（提示“工作簿已变化，请重新生成”）；
//! - 拒绝仅移除该提案层，100% 保留后置手工修改；
//! - 接受将提案作为单一 `agent_accepted` 事务纳入 `ed::xlsx_session`（待用户显式保存落盘），并使同基线其余提案失效；
//! - 重复接受/拒绝按 `plan_id` 幂等返回终态，不重复应用。

use crate::doc::native_xlsx::XlsxCellPatch;
use crate::ed::xlsx_session::{
    commit_transaction, dry_run_patches, get_session_snapshot, XlsxDryRunSample,
    XlsxSessionSnapshot,
};
use crate::ipc::IpcError;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_millis_xlsx() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn format_sample_value(val: &crate::doc::native_xlsx::XlsxCellValue, formula: Option<&str>) -> String {
    if let Some(f) = formula {
        return if f.starts_with('=') {
            f.to_string()
        } else {
            format!("={f}")
        };
    }
    match val {
        crate::doc::native_xlsx::XlsxCellValue::Empty => "（空）".to_string(),
        crate::doc::native_xlsx::XlsxCellValue::Text(s) => s.clone(),
        crate::doc::native_xlsx::XlsxCellValue::Number(n) => {
            if n.fract() == 0.0 && n.abs() < 1e15 {
                format!("{}", *n as i64)
            } else {
                format!("{n}")
            }
        }
        crate::doc::native_xlsx::XlsxCellValue::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        crate::doc::native_xlsx::XlsxCellValue::Error(e) => e.clone(),
    }
}

fn build_xlsx_before_after_summary(proposal: &XlsxProposal) -> (String, String) {
    if proposal.samples.is_empty() {
        return (
            format!("{}!{}", proposal.sheet_name, proposal.target_range_a1),
            proposal.summary.clone(),
        );
    }
    let before = proposal
        .samples
        .iter()
        .take(4)
        .map(|s| format!("{}: {}", s.address, format_sample_value(&s.before_value, s.before_formula.as_deref())))
        .collect::<Vec<_>>()
        .join("；");
    let after = proposal
        .samples
        .iter()
        .take(4)
        .map(|s| format!("{}: {}", s.address, format_sample_value(&s.after_value, s.after_formula.as_deref())))
        .collect::<Vec<_>>()
        .join("；");
    (before, after)
}

/// D2（A-SYS-I-P-05 / DIFF-P1-04）：将 BXlsx 提案原子持久化到 SQLite `diff_payloads` + `pending_diffs`，
/// 使其纳入统一 SM-DE-01、启动异常清算与 `de.list_diffs` 审计视图。
pub fn persist_xlsx_proposal_to_db(conn: &Connection, proposal: &XlsxProposal) -> Result<(), IpcError> {
    let payload_ref = format!("pl_{}", proposal.plan_id);
    let (before_text, after_text) = build_xlsx_before_after_summary(proposal);
    let location_label = format!("{}!{}", proposal.sheet_name, proposal.target_range_a1);
    let style_ops_envelope = serde_json::json!({
        "kind": "xlsx_ops",
        "payloadVersion": 2,
        "xlsxProposal": {
            "planId": proposal.plan_id,
            "sheetId": proposal.sheet_id,
            "sheetName": proposal.sheet_name,
            "targetRangeA1": proposal.target_range_a1,
            "affectedCount": proposal.affected_count,
            "baseRevision": proposal.base_revision,
            "generation": proposal.generation,
        },
        "_projection": {
            "patchKind": "xlsx_ops",
            "hostKind": "sheet",
            "locationLabel": location_label,
            "beforeText": before_text,
            "afterText": after_text,
            "draftMode": "current_editor",
            "snapshotSource": "active_editor_session",
            "anchor": {
                "kind": "sheet_range",
                "sheetId": proposal.sheet_id,
                "sheetName": proposal.sheet_name,
                "rangeA1": proposal.target_range_a1,
            }
        }
    })
    .to_string();
    let status_str = match proposal.state {
        XlsxProposalState::Pending => "pending",
        XlsxProposalState::Accepted => "accepted",
        XlsxProposalState::Rejected => "rejected",
        XlsxProposalState::Expired => "expired",
    };
    let effect_status = if proposal.state == XlsxProposalState::Accepted {
        "awaiting_save"
    } else {
        "not_applicable"
    };
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT OR IGNORE INTO diff_payloads (payload_ref, rel_path, after_content, before_snapshot, is_new_doc, style_ops) \
         VALUES (?1, ?2, ?3, ?4, 0, ?5)",
        rusqlite::params![
            payload_ref,
            proposal.rel_path,
            after_text.as_bytes(),
            before_text,
            style_ops_envelope,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT OR IGNORE INTO pending_diffs \
         (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at, proposal_batch_id, group_index, group_count, effect_status, terminal_reason) \
         VALUES (?1, ?2, ?3, 'AG', ?4, ?5, ?6, ?1, 1, 1, ?7, ?8)",
        rusqlite::params![
            proposal.plan_id,
            proposal.workspace_id,
            proposal.rel_path,
            status_str,
            payload_ref,
            now_millis_xlsx(),
            effect_status,
            proposal.expired_reason,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.commit()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    Ok(())
}

/// D2：将 BXlsx 提案当前裁决状态同步写入 SQLite `pending_diffs`（不覆盖已 `saved` 效果态）。
pub fn sync_xlsx_proposal_status_to_db(conn: &Connection, proposal: &XlsxProposal) -> Result<(), IpcError> {
    persist_xlsx_proposal_to_db(conn, proposal)?;
    let status_str = match proposal.state {
        XlsxProposalState::Pending => "pending",
        XlsxProposalState::Accepted => "accepted",
        XlsxProposalState::Rejected => "rejected",
        XlsxProposalState::Expired => "expired",
    };
    let effect_status = if proposal.state == XlsxProposalState::Accepted {
        "awaiting_save"
    } else {
        "not_applicable"
    };
    conn.execute(
        "UPDATE pending_diffs \
         SET status = ?2, \
             effect_status = CASE WHEN effect_status = 'saved' THEN 'saved' ELSE ?3 END, \
             terminal_reason = COALESCE(?4, terminal_reason) \
         WHERE diff_id = ?1",
        rusqlite::params![
            proposal.plan_id,
            status_str,
            effect_status,
            proposal.expired_reason,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    Ok(())
}

/// D2：批量同步工作簿提案到 SQLite。
pub fn sync_xlsx_proposals_to_db(conn: &Connection, proposals: &[XlsxProposal]) {
    for p in proposals {
        let _ = sync_xlsx_proposal_status_to_db(conn, p);
    }
}

/// 按 planId 查找内存工作簿提案副本（供工具返回后落库同步）。
pub fn get_xlsx_proposal(workspace_id: &str, plan_id: &str) -> Option<XlsxProposal> {
    let guard = proposal_registry().lock().ok()?;
    guard
        .get(plan_id)
        .filter(|p| p.workspace_id == workspace_id)
        .cloned()
}

fn patches_overlap(a: &[XlsxCellPatch], b: &[XlsxCellPatch]) -> bool {
    let set: HashSet<(&str, u32, u32)> = a
        .iter()
        .map(|p| (p.sheet_id.as_str(), p.row, p.col))
        .collect();
    b.iter()
        .any(|p| set.contains(&(p.sheet_id.as_str(), p.row, p.col)))
}

/// 工作簿提案裁决状态（与磁盘提交状态分离）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum XlsxProposalState {
    Pending,
    Accepted,
    Rejected,
    Expired,
}

/// 单条工作簿范围提案卡片。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxProposal {
    pub plan_id: String,
    pub workspace_id: String,
    pub rel_path: String,
    pub session_id: String,
    pub generation: u64,
    pub base_revision: u64,
    pub summary: String,
    pub sheet_id: String,
    pub sheet_name: String,
    pub target_range_a1: String,
    pub affected_count: usize,
    pub patches: Vec<XlsxCellPatch>,
    pub samples: Vec<XlsxDryRunSample>,
    pub state: XlsxProposalState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expired_reason: Option<String>,
    /// 区分裁决阶段与落盘阶段："pending_proposal" | "accepted_awaiting_save" | "rejected" | "expired"
    pub stage: String,
}

/// 裁决结果（接受时返回更新后的会话快照；不直接写盘）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxAdjudicationResult {
    pub proposal: XlsxProposal,
    pub idempotent_hit: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<XlsxSessionSnapshot>,
}

fn proposal_registry() -> &'static Mutex<HashMap<String, XlsxProposal>> {
    static REG: OnceLock<Mutex<HashMap<String, XlsxProposal>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

fn normalize_rel(rel_path: &str) -> String {
    rel_path.replace('\\', "/")
}

/**
 * @GOV
 * codes:    BR-DE-DATA-004-EFFECT-DE-DE-DIFF-301
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=WorkspaceRootIdRelPathSummaryAndPatches | out=PendingXlsxProposalWithIsolatedDryRunSamples | effect=memory | does_not=mutateSessionOrWriteDisk
 */
/// 隔离试算并创建工作簿 pending 提案（BR-DE-DATA-004）。试算失败零副作用。
pub fn create_xlsx_proposal(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    summary: &str,
    patches: Vec<XlsxCellPatch>,
) -> Result<XlsxProposal, IpcError> {
    let rel = normalize_rel(rel_path);
    let dry = dry_run_patches(ws_root, workspace_id, &rel, &patches)?;
    let plan_id = format!("xplan-{}", uuid::Uuid::new_v4());
    let proposal = XlsxProposal {
        plan_id: plan_id.clone(),
        workspace_id: workspace_id.to_string(),
        rel_path: rel,
        session_id: dry.session_id,
        generation: dry.generation,
        base_revision: dry.base_revision,
        summary: summary.trim().to_string(),
        sheet_id: dry.sheet_id,
        sheet_name: dry.sheet_name,
        target_range_a1: dry.target_range_a1,
        affected_count: dry.affected_count,
        patches,
        samples: dry.samples,
        state: XlsxProposalState::Pending,
        expired_reason: None,
        stage: "pending_proposal".to_string(),
    };
    let mut guard = proposal_registry()
        .lock()
        .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
    // D5=B / D2：若同工作簿新提案与既有 pending 提案命中重叠单元格，显式标记前序提案为 superseded_by_diff:<plan_id>。
    for existing in guard.values_mut() {
        if existing.workspace_id == workspace_id
            && existing.rel_path == proposal.rel_path
            && existing.state == XlsxProposalState::Pending
            && patches_overlap(&existing.patches, &proposal.patches)
        {
            existing.state = XlsxProposalState::Expired;
            existing.stage = "expired".to_string();
            existing.expired_reason = Some(format!("superseded_by_diff:{plan_id}"));
        }
    }
    guard.insert(plan_id, proposal.clone());
    Ok(proposal)
}

/// D2（A-SYS-I-P-05 保存即接受）：显式保存工作簿前，自动将同路径下仍有效（未漂移）的 pending 提案
/// 依次提交到 `ed::xlsx_session` 并转入 `accepted_awaiting_save`，供随后的原子写盘一并落盘。
pub fn accept_pending_xlsx_for_save(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
) -> Result<Vec<XlsxAdjudicationResult>, IpcError> {
    let pending_ids: Vec<String> = list_xlsx_proposals(workspace_id, rel_path)?
        .into_iter()
        .filter(|p| p.state == XlsxProposalState::Pending)
        .map(|p| p.plan_id)
        .collect();
    let mut accepted = Vec::new();
    for plan_id in pending_ids {
        match accept_xlsx_proposal(ws_root, workspace_id, &plan_id) {
            Ok(res) => accepted.push(res),
            Err(e) if e.code == "DE_XLSX_PROPOSAL_EXPIRED" => {
                // 已被前序同批保存接受推进版本导致过期的并发提案不再阻断保存
            }
            Err(e) => return Err(e),
        }
    }
    Ok(accepted)
}

/// 统计指定工作区全部工作簿的待裁决提案数量（`rel_path -> count`），供侧边栏徽标投影。
/// DIFF-P1-04：严格按 `workspace_id` 隔离，防止切工作区后跨区泄露待审徽标。
pub fn pending_xlsx_proposal_counts(workspace_id: &str) -> HashMap<String, usize> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    let Ok(guard) = proposal_registry().lock() else {
        return counts;
    };
    for proposal in guard.values() {
        if proposal.workspace_id == workspace_id && proposal.state == XlsxProposalState::Pending {
            *counts.entry(proposal.rel_path.clone()).or_insert(0) += 1;
        }
    }
    counts
}

/// 列出指定工作簿的提案卡片，并实时复验会话世代与 `revision` 过期态（BR-DE-DATA-004）。
pub fn list_xlsx_proposals(
    workspace_id: &str,
    rel_path: &str,
) -> Result<Vec<XlsxProposal>, IpcError> {
    let rel = normalize_rel(rel_path);
    let current_snap = get_session_snapshot(workspace_id, &rel)?;
    let mut guard = proposal_registry()
        .lock()
        .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;

    let mut out = Vec::new();
    for prop in guard.values_mut() {
        if prop.workspace_id != workspace_id || prop.rel_path != rel {
            continue;
        }
        if prop.state == XlsxProposalState::Pending {
            let drifted = match &current_snap {
                None => true,
                Some(s) => s.generation != prop.generation || s.revision != prop.base_revision,
            };
            if drifted {
                prop.state = XlsxProposalState::Expired;
                prop.stage = "expired".to_string();
                prop.expired_reason = Some("工作簿已变化，请重新生成".to_string());
            }
        }
        out.push(prop.clone());
    }
    out.sort_by(|a, b| a.plan_id.cmp(&b.plan_id));
    Ok(out)
}

/**
 * @GOV
 * codes:    BR-DE-DATA-004-EFFECT-DE-DE-DIFF-302
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=WorkspaceRootIdAndPlanId | out=AcceptedXlsxAdjudicationResultInSessionAwaitingSave | effect=memory | does_not=writeDiskDirectlyOrApplyStaleProposal
 */
/// 显式接受工作簿提案（BR-DE-DATA-004）：
/// - 复验世代与基线版本；若基线已漂移则转入 `expired` 并拒绝应用；
/// - 接受后仅写入 `ed::xlsx_session`（`source = "agent_accepted"`，状态 `accepted_awaiting_save`），不直接写盘；
/// - 重复接受幂等返回已接受终态，不重复应用。
pub fn accept_xlsx_proposal(
    ws_root: &Path,
    workspace_id: &str,
    plan_id: &str,
) -> Result<XlsxAdjudicationResult, IpcError> {
    let (prop_clone, rel_path, base_rev, generation, patches) = {
        let mut guard = proposal_registry()
            .lock()
            .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
        let prop = guard.get_mut(plan_id).ok_or_else(|| {
            IpcError::new("DE_XLSX_PLAN_NOT_FOUND", "未找到对应工作簿提案", false, false)
        })?;
        if prop.workspace_id != workspace_id {
            return Err(IpcError::new(
                "DE_XLSX_WORKSPACE_MISMATCH",
                "工作簿提案不属于当前活动工作区",
                false,
                false,
            ));
        }
        match prop.state {
            XlsxProposalState::Accepted => {
                return Ok(XlsxAdjudicationResult {
                    proposal: prop.clone(),
                    idempotent_hit: true,
                    session: get_session_snapshot(workspace_id, &prop.rel_path)?,
                });
            }
            XlsxProposalState::Rejected => {
                return Err(IpcError::new(
                    "DE_XLSX_ALREADY_REJECTED",
                    "该工作簿提案已被拒绝，无法再次接受",
                    false,
                    false,
                ));
            }
            XlsxProposalState::Expired => {
                return Err(IpcError::new(
                    "DE_XLSX_PROPOSAL_EXPIRED",
                    prop.expired_reason
                        .as_deref()
                        .unwrap_or("工作簿已变化，请重新生成"),
                    false,
                    false,
                ));
            }
            XlsxProposalState::Pending => (
                prop.clone(),
                prop.rel_path.clone(),
                prop.base_revision,
                prop.generation,
                prop.patches.clone(),
            ),
        }
    };

    // 复验当前会话世代与基线版本
    let current = get_session_snapshot(workspace_id, &rel_path)?;
    let drifted = match &current {
        None => true,
        Some(s) => s.generation != generation || s.revision != base_rev,
    };
    if drifted {
        let mut guard = proposal_registry()
            .lock()
            .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
        if let Some(prop) = guard.get_mut(plan_id) {
            prop.state = XlsxProposalState::Expired;
            prop.stage = "expired".to_string();
            prop.expired_reason = Some("工作簿已变化，请重新生成".to_string());
        }
        return Err(IpcError::new(
            "DE_XLSX_PROPOSAL_EXPIRED",
            "工作簿已变化，请重新生成",
            false,
            false,
        ));
    }

    // 作为单一 agent_accepted 事务提交进 ED 会话（仍等待显式保存落盘）
    let commit = commit_transaction(
        ws_root,
        workspace_id,
        &rel_path,
        &format!("accept-{}", prop_clone.plan_id),
        base_rev,
        "agent_accepted",
        patches,
    )?;

    let updated = {
        let mut guard = proposal_registry()
            .lock()
            .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
        // 使同文件同基线的其他 pending 提案转入 expired
        for other in guard.values_mut() {
            if other.plan_id != plan_id
                && other.workspace_id == workspace_id
                && other.rel_path == rel_path
                && other.state == XlsxProposalState::Pending
            {
                other.state = XlsxProposalState::Expired;
                other.stage = "expired".to_string();
                other.expired_reason = Some("工作簿已变化，请重新生成".to_string());
            }
        }
        let prop = guard.get_mut(plan_id).expect("proposal exists");
        prop.state = XlsxProposalState::Accepted;
        prop.stage = "accepted_awaiting_save".to_string();
        prop.clone()
    };

    Ok(XlsxAdjudicationResult {
        proposal: updated,
        idempotent_hit: false,
        session: Some(commit.session),
    })
}

/**
 * @GOV
 * codes:    BR-DE-DATA-004-EFFECT-DE-DE-DIFF-303
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=WorkspaceIdAndPlanId | out=RejectedXlsxAdjudicationResultPreservingManualJournal | effect=memory | does_not=revertSubsequentManualEdits
 */
/// 拒绝工作簿提案（BR-DE-DATA-004）：仅移除提案层，完整保留手工编辑记录；重复拒绝幂等。
pub fn reject_xlsx_proposal(
    workspace_id: &str,
    plan_id: &str,
) -> Result<XlsxAdjudicationResult, IpcError> {
    let mut guard = proposal_registry()
        .lock()
        .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
    let prop = guard.get_mut(plan_id).ok_or_else(|| {
        IpcError::new("DE_XLSX_PLAN_NOT_FOUND", "未找到对应工作簿提案", false, false)
    })?;
    if prop.workspace_id != workspace_id {
        return Err(IpcError::new(
            "DE_XLSX_WORKSPACE_MISMATCH",
            "工作簿提案不属于当前活动工作区",
            false,
            false,
        ));
    }
    match prop.state {
        XlsxProposalState::Rejected => Ok(XlsxAdjudicationResult {
            proposal: prop.clone(),
            idempotent_hit: true,
            session: None,
        }),
        XlsxProposalState::Accepted => Err(IpcError::new(
            "DE_XLSX_ALREADY_ACCEPTED",
            "该工作簿提案已被接受，请使用撤销而非拒绝",
            false,
            false,
        )),
        XlsxProposalState::Expired | XlsxProposalState::Pending => {
            prop.state = XlsxProposalState::Rejected;
            prop.stage = "rejected".to_string();
            Ok(XlsxAdjudicationResult {
                proposal: prop.clone(),
                idempotent_hit: false,
                session: None,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::native_xlsx::{create_blank_xlsx_bytes, sha256_hex, XlsxCellPatchOp, XlsxCellValue};

    // covers: BR-DE-DATA-004
    #[test]
    fn xlsx_diff_proposal_lifecycle_idempotent_accept_reject_and_sibling_expiry() {
        let root = std::env::temp_dir().join(format!("binder-de-xlsx-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(root.join("p.xlsx"), &blank).unwrap();
        let ws_id = "ws-de-xlsx-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "p.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();
        let _ = crate::ed::xlsx_session::open_or_get_session(&root, ws_id, "p.xlsx", true, false).unwrap();

        let p1 = create_xlsx_proposal(
            &root,
            ws_id,
            "p.xlsx",
            "提案 1",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            }],
        )
        .unwrap();
        let p2 = create_xlsx_proposal(
            &root,
            ws_id,
            "p.xlsx",
            "提案 2",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(20.0),
                },
            }],
        )
        .unwrap();

        // DIFF-P1-04：待审计数严格按 workspace_id 隔离，不得跨工作区泄露
        assert_eq!(pending_xlsx_proposal_counts(ws_id).get("p.xlsx"), Some(&2));
        assert!(pending_xlsx_proposal_counts("ws-other-isolated").is_empty());

        // 接受 p1 后：二次接受幂等，且同文件并发提案 p2 自动过期
        let a1 = accept_xlsx_proposal(&root, ws_id, &p1.plan_id).unwrap();
        assert!(!a1.idempotent_hit);
        assert_eq!(a1.proposal.state, XlsxProposalState::Accepted);
        let a1_dup = accept_xlsx_proposal(&root, ws_id, &p1.plan_id).unwrap();
        assert!(a1_dup.idempotent_hit);

        let listed = list_xlsx_proposals(ws_id, "p.xlsx").unwrap();
        let p2_after = listed.iter().find(|p| p.plan_id == p2.plan_id).unwrap();
        assert_eq!(p2_after.state, XlsxProposalState::Expired);

        // 拒绝已过期提案后二次拒绝幂等
        let r2 = reject_xlsx_proposal(ws_id, &p2.plan_id).unwrap();
        assert!(!r2.idempotent_hit);
        assert_eq!(r2.proposal.state, XlsxProposalState::Rejected);
        let r2_dup = reject_xlsx_proposal(ws_id, &p2.plan_id).unwrap();
        assert!(r2_dup.idempotent_hit);

        let _ = crate::ed::xlsx_session::close_session(ws_id, "p.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-DE-DATA-004, BR-DE-STATE-001
    #[test]
    fn xlsx_diff_persists_to_sqlite_supersedes_overlapping_cells_and_accepts_on_save() {
        let root = std::env::temp_dir().join(format!("binder-de-xlsx-d2-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(root.join("d2.xlsx"), &blank).unwrap();
        let ws_id = "ws-de-xlsx-d2";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "d2.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();
        let _ = crate::ed::xlsx_session::open_or_get_session(&root, ws_id, "d2.xlsx", true, false).unwrap();

        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES (?1, ?2, 1, 1)",
            (ws_id, root.to_string_lossy().as_ref()),
        )
        .unwrap();

        let p1 = create_xlsx_proposal(
            &root,
            ws_id,
            "d2.xlsx",
            "首次写 A1",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            }],
        )
        .unwrap();
        persist_xlsx_proposal_to_db(&conn, &p1).unwrap();

        // 同格 A1 新提案 → p1 标记为 superseded_by_diff:<p2.plan_id>
        let p2 = create_xlsx_proposal(
            &root,
            ws_id,
            "d2.xlsx",
            "二次改写 A1",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(99.0),
                },
            }],
        )
        .unwrap();
        let list_before_save = list_xlsx_proposals(ws_id, "d2.xlsx").unwrap();
        sync_xlsx_proposals_to_db(&conn, &list_before_save);
        let p1_after = list_before_save.iter().find(|p| p.plan_id == p1.plan_id).unwrap();
        assert_eq!(p1_after.state, XlsxProposalState::Expired);
        assert_eq!(
            p1_after.expired_reason.as_deref(),
            Some(format!("superseded_by_diff:{}", p2.plan_id).as_str())
        );

        // 保存即接受（A-SYS-I-P-05）
        let accepted = accept_pending_xlsx_for_save(&root, ws_id, "d2.xlsx").unwrap();
        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0].proposal.plan_id, p2.plan_id);
        sync_xlsx_proposal_status_to_db(&conn, &accepted[0].proposal).unwrap();
        assert_eq!(
            crate::workspace::diff_apply::current_status(&conn, &p2.plan_id).unwrap(),
            crate::types::DiffStatus::Accepted
        );
        let flipped = crate::de::lifecycle::flip_awaiting_save_to_saved(&conn, ws_id, "d2.xlsx").unwrap();
        assert_eq!(flipped, 1);

        let _ = crate::ed::xlsx_session::close_session(ws_id, "d2.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }
}
