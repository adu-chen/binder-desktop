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
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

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
    guard.insert(plan_id, proposal.clone());
    Ok(proposal)
}

/// 统计全部工作簿的待裁决提案数量（`rel_path -> count`），供侧边栏徽标投影。
pub fn pending_xlsx_proposal_counts() -> HashMap<String, usize> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    let Ok(guard) = proposal_registry().lock() else {
        return counts;
    };
    for proposal in guard.values() {
        if proposal.state == XlsxProposalState::Pending {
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
}
