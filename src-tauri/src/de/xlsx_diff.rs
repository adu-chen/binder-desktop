//! W5 · 标准 XLSX 工作簿 Diff Edit 独立预览层与裁决生命周期（DE-DIFF / BR-DE-DATA-004）
//!
//! 承接 `docs/01_modules/SYS/A-SYS-I-P-05_标准XLSX工作簿协议.md`：
//! - 工作簿 pending 提案与手工 `journal` 严格分层持有；
//! - 提案生成前先在 `ed::xlsx_session::dry_run_patches` 隔离试算（含 W4 公式结果校验），失败零副作用；
//! - 手工编辑推进会话 `revision` 后，旧基线提案保守转入 `expired`（提示“工作簿已变化，请重新生成”）；
//! - 拒绝仅移除该提案层，100% 保留后置手工修改；
//! - 接受将提案作为单一 `agent_accepted` 事务纳入 `ed::xlsx_session`（待用户显式保存落盘），并使同基线其余提案失效；
//! - 重复接受/拒绝按 `plan_id` 幂等返回终态，不重复应用。

use crate::doc::native_xlsx::{XlsxCellPatch, XlsxSheetLayoutOverride};
use crate::ed::xlsx_session::{
    accept_draft_transaction, commit_transaction, dry_run_patches, format_cell_display,
    get_session_snapshot, stage_draft_transaction, tombstone_draft_transaction, ProposalTraceMeta,
    XlsxAffectedCell, XlsxDryRunSample, XlsxJournalOp, XlsxLinterReport, XlsxSessionSnapshot,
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
        .map(|s| {
            let disp = if !s.before_display.is_empty() {
                s.before_display.clone()
            } else {
                format_cell_display(&s.before_value, s.before_formula.as_deref())
            };
            format!("{}: {disp}", s.address)
        })
        .collect::<Vec<_>>()
        .join("；");
    let after = proposal
        .samples
        .iter()
        .take(4)
        .map(|s| {
            let disp = if !s.after_display.is_empty() {
                s.after_display.clone()
            } else {
                format_cell_display(&s.after_value, s.after_formula.as_deref())
            };
            format!("{}: {disp}", s.address)
        })
        .collect::<Vec<_>>()
        .join("；");
    (before, after)
}

/// D2 + WP-1.3a（A-SYS-I-P-05 / DIFF-P1-04）：将 BXlsx 提案完整载荷与归属实体列原子持久化到 SQLite
/// `proposal_batches` + `diff_payloads` + `pending_diffs`（同步写入 `chat_session_id`/`turn_id`/`task_run_id` 实体列）。
pub fn persist_xlsx_proposal_to_db(conn: &Connection, proposal: &XlsxProposal) -> Result<(), IpcError> {
    let payload_ref = format!("pl_{}", proposal.plan_id);
    let (before_text, after_text) = build_xlsx_before_after_summary(proposal);
    let location_label = format!("{}!{}", proposal.sheet_name, proposal.target_range_a1);
    let style_ops_envelope = serde_json::json!({
        "kind": "xlsx_ops",
        "payloadVersion": 3,
        "xlsxProposal": {
            "planId": proposal.plan_id,
            "draftTxId": proposal.draft_tx_id,
            "sheetId": proposal.sheet_id,
            "sheetName": proposal.sheet_name,
            "touchedSheets": proposal.touched_sheets,
            "targetRangeA1": proposal.target_range_a1,
            "affectedCount": proposal.affected_count,
            "baseRevision": proposal.base_revision,
            "resultingRevision": proposal.resulting_revision,
            "generation": proposal.generation,
            "draftApplied": proposal.draft_applied,
            "chatSessionId": proposal.chat_session_id,
            "turnId": proposal.turn_id,
            "taskRunId": proposal.task_run_id,
            "ops": proposal.ops,
            "patches": proposal.patches,
            "samples": proposal.samples,
        },
        "_projection": {
            "patchKind": "xlsx_ops",
            "hostKind": "sheet",
            "locationLabel": location_label,
            "beforeText": before_text,
            "afterText": after_text,
            "draftMode": if proposal.draft_applied { "logical_state_preview" } else { "current_editor" },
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
    let now_ms = now_millis_xlsx();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT OR IGNORE INTO proposal_batches \
         (proposal_batch_id, workspace_id, turn_id, tool_call_id, grouping_version, created_at) \
         VALUES (?1, ?2, ?3, NULL, 1, ?4)",
        rusqlite::params![
            proposal.plan_id,
            proposal.workspace_id,
            proposal.turn_id,
            now_ms,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT OR REPLACE INTO diff_payloads (payload_ref, workspace_id, rel_path, after_content, before_snapshot, is_new_doc, created_at, style_ops) \
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
        rusqlite::params![
            payload_ref,
            proposal.workspace_id,
            proposal.rel_path,
            after_text.as_bytes(),
            before_text,
            now_ms,
            style_ops_envelope,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT OR IGNORE INTO pending_diffs \
         (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at, proposal_batch_id, group_index, group_count, effect_status, terminal_reason, chat_session_id, turn_id, task_run_id) \
         VALUES (?1, ?2, ?3, 'AG', ?4, ?5, ?6, ?1, 1, 1, ?7, ?8, ?9, ?10, ?11)",
        rusqlite::params![
            proposal.plan_id,
            proposal.workspace_id,
            proposal.rel_path,
            status_str,
            payload_ref,
            now_ms,
            effect_status,
            proposal.expired_reason,
            proposal.chat_session_id,
            proposal.turn_id,
            proposal.task_run_id,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "UPDATE pending_diffs \
         SET chat_session_id = COALESCE(?2, chat_session_id), \
             turn_id = COALESCE(?3, turn_id), \
             task_run_id = COALESCE(?4, task_run_id) \
         WHERE diff_id = ?1",
        rusqlite::params![
            proposal.plan_id,
            proposal.chat_session_id,
            proposal.turn_id,
            proposal.task_run_id,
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

fn layout_keys_of(sheet_id: &str, lo: &XlsxSheetLayoutOverride) -> Vec<String> {
    let mut keys = Vec::new();
    for col in lo.col_widths.keys() {
        keys.push(format!("{sheet_id}:col_w:{col}"));
    }
    for row in lo.row_heights.keys() {
        keys.push(format!("{sheet_id}:row_h:{row}"));
    }
    if lo.freeze_row.is_some() || lo.freeze_col.is_some() {
        keys.push(format!("{sheet_id}:freeze"));
    }
    if lo.hidden_rows.is_some() {
        keys.push(format!("{sheet_id}:hidden_rows"));
    }
    if lo.hidden_cols.is_some() {
        keys.push(format!("{sheet_id}:hidden_cols"));
    }
    if lo.tab_color.is_some() {
        keys.push(format!("{sheet_id}:tab_color"));
    }
    if lo.auto_filter_ref.is_some() {
        keys.push(format!("{sheet_id}:auto_filter"));
    }
    if lo.data_validations.is_some() {
        keys.push(format!("{sheet_id}:data_validations"));
    }
    if lo.conditional_formats.is_some() {
        keys.push(format!("{sheet_id}:conditional_formats"));
    }
    if lo.charts.is_some() {
        keys.push(format!("{sheet_id}:charts"));
    }
    if lo.page_setup.is_some() {
        keys.push(format!("{sheet_id}:page_setup"));
    }
    keys
}

struct ConflictFootprint {
    cells: HashSet<(String, u32, u32)>,
    merge_sheets: HashSet<String>,
    layout_keys: HashSet<String>,
}

impl ConflictFootprint {
    fn from_proposal(prop: &XlsxProposal) -> Self {
        let mut fp = Self::from_ops(&prop.ops);
        for p in &prop.patches {
            fp.cells.insert((p.sheet_id.clone(), p.row, p.col));
        }
        fp
    }

    fn from_ops(ops: &[XlsxJournalOp]) -> Self {
        let mut cells = HashSet::new();
        let mut merge_sheets = HashSet::new();
        let mut layout_keys = HashSet::new();
        for op in ops {
            match op {
                XlsxJournalOp::CellPatches { patches, .. } => {
                    for p in patches {
                        cells.insert((p.sheet_id.clone(), p.row, p.col));
                    }
                }
                XlsxJournalOp::MergeDelta(md) => {
                    merge_sheets.insert(md.sheet_id.clone());
                }
                XlsxJournalOp::LayoutDelta {
                    sheet_id, after, ..
                } => {
                    for k in layout_keys_of(sheet_id, after) {
                        layout_keys.insert(k);
                    }
                }
                XlsxJournalOp::StructureCheckpoint { .. } => {
                    layout_keys.insert("__workbook__:structure".to_string());
                }
            }
        }
        Self {
            cells,
            merge_sheets,
            layout_keys,
        }
    }

    fn overlaps(&self, other: &Self) -> bool {
        self.cells.iter().any(|c| other.cells.contains(c))
            || self.merge_sheets.iter().any(|s| other.merge_sheets.contains(s))
            || self.layout_keys.iter().any(|k| other.layout_keys.contains(k))
    }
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

/// 单条工作簿范围提案卡片（WP-1.3a：支持真 `logical_state_preview` 草稿事务 + 归属追踪 + 跨表多算子）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxProposal {
    pub plan_id: String,
    pub workspace_id: String,
    pub rel_path: String,
    pub session_id: String,
    pub generation: u64,
    pub base_revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft_tx_id: Option<String>,
    #[serde(default)]
    pub resulting_revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chat_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_run_id: Option<String>,
    pub summary: String,
    pub sheet_id: String,
    pub sheet_name: String,
    pub target_range_a1: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub touched_sheets: Vec<String>,
    pub affected_count: usize,
    #[serde(default)]
    pub patches: Vec<XlsxCellPatch>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ops: Vec<XlsxJournalOp>,
    pub samples: Vec<XlsxDryRunSample>,
    pub state: XlsxProposalState,
    #[serde(default)]
    pub draft_applied: bool,
    #[serde(default)]
    pub has_structural_or_layout: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expired_reason: Option<String>,
    /// 区分裁决阶段与落盘阶段："draft_pending" | "pending_proposal" | "accepted_awaiting_save" | "rejected" | "expired"
    pub stage: String,
}

/// WP-1.3a：返回给 AG / LLM 层的瘦身回执（纯净 `camelCase`，零 `patches` 膨胀，直接对接 `turn_tool_dispatch.rs`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxProposalReceipt {
    pub proposal_batch_id: String,
    pub diff_id: String,
    pub rel_path: String,
    pub session_id: String,
    pub resulting_revision: u64,
    pub draft_applied: bool,
    pub affected_count: usize,
    pub touched_sheets: Vec<String>,
    pub target_range_a1: String,
    #[serde(default)]
    pub superseded_plan_ids: Vec<String>,
    pub samples: Vec<XlsxDryRunSample>,
    pub host_diagnostics: XlsxLinterReport,
    pub needs_self_heal: bool,
}

/// 裁决结果（接受时返回纯裁决后会话快照；拒绝时返回精确回滚后的会话快照、`affectedCells` 与 `fullReloadNeeded`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxAdjudicationResult {
    pub proposal: XlsxProposal,
    pub idempotent_hit: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<XlsxSessionSnapshot>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub affected_cells: Vec<XlsxAffectedCell>,
    #[serde(default)]
    pub full_reload_needed: bool,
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
/// WP-1.3a 真 `logical_state_preview` 代理统一草稿写入入口：
/// - 提案直接以可屏蔽 `AgentDraft` 事务写入 `ed::xlsx_session` 并置脏（画布立即所见即所得预览）；
/// - 与既有 Pending 提案按冲突足迹判定：非重叠（含跨 Sheet）共存；重叠则先 tombstone 旧草稿并标记 `superseded_by_diff:<plan_id>`；
/// - 返回 `(XlsxProposal, XlsxProposalReceipt, Vec<XlsxAffectedCell>)`，回执为纯净 `camelCase` 且不塞入全量 `patches`。
pub fn stage_agent_proposal_tx(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    explicit_plan_id: Option<&str>,
    ops: Vec<XlsxJournalOp>,
    meta: ProposalTraceMeta,
) -> Result<(XlsxProposal, XlsxProposalReceipt, Vec<XlsxAffectedCell>), IpcError> {
    let rel = normalize_rel(rel_path);
    let plan_id = explicit_plan_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("xplan-{}", uuid::Uuid::new_v4()));

    let new_fp = ConflictFootprint::from_ops(&ops);

    // 1. 找出与新提案冲突足迹重叠的既有 Pending 提案，提取待 tombstone 的草稿 tx_id
    let (superseded_ids, tombstone_tx_ids): (Vec<String>, Vec<String>) = {
        let guard = proposal_registry()
            .lock()
            .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
        let mut sup_ids = Vec::new();
        let mut tomb_txs = Vec::new();
        for existing in guard.values() {
            if existing.workspace_id == workspace_id
                && existing.rel_path == rel
                && existing.state == XlsxProposalState::Pending
            {
                let old_fp = ConflictFootprint::from_proposal(existing);
                if old_fp.overlaps(&new_fp) {
                    sup_ids.push(existing.plan_id.clone());
                    if let Some(ref tx_id) = existing.draft_tx_id {
                        tomb_txs.push(tx_id.clone());
                    }
                }
            }
        }
        (sup_ids, tomb_txs)
    };

    // 2. 原子落入 ed::xlsx_session 草稿层（先 tombstone 被取代的旧草稿，再物化新草稿与增量重算）
    let staged = stage_draft_transaction(
        ws_root,
        workspace_id,
        &rel,
        &plan_id,
        ops.clone(),
        &tombstone_tx_ids,
    )?;

    let flat_patches: Vec<XlsxCellPatch> = ops
        .iter()
        .flat_map(|op| match op {
            XlsxJournalOp::CellPatches { patches, .. } => patches.clone(),
            _ => Vec::new(),
        })
        .collect();

    let proposal = XlsxProposal {
        plan_id: plan_id.clone(),
        workspace_id: workspace_id.to_string(),
        rel_path: rel.clone(),
        session_id: staged.session.session_id.clone(),
        generation: staged.session.generation,
        base_revision: staged.base_revision,
        draft_tx_id: Some(staged.tx_id.clone()),
        resulting_revision: staged.resulting_revision,
        chat_session_id: meta.chat_session_id,
        turn_id: meta.turn_id,
        task_run_id: meta.task_run_id,
        summary: meta.summary.trim().to_string(),
        sheet_id: staged.primary_sheet_id.clone(),
        sheet_name: staged.primary_sheet_name.clone(),
        target_range_a1: staged.target_range_a1.clone(),
        touched_sheets: staged.touched_sheets.clone(),
        affected_count: staged.affected_count,
        patches: flat_patches,
        ops,
        samples: staged.samples.clone(),
        state: XlsxProposalState::Pending,
        draft_applied: true,
        has_structural_or_layout: staged.full_reload_needed,
        expired_reason: None,
        stage: "draft_pending".to_string(),
    };

    // 3. 更新内存注册表：标记重叠旧提案 superseded_by_diff 并登记新提案
    {
        let mut guard = proposal_registry()
            .lock()
            .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
        for sup_id in &superseded_ids {
            if let Some(old) = guard.get_mut(sup_id) {
                if old.state == XlsxProposalState::Pending {
                    old.state = XlsxProposalState::Expired;
                    old.stage = "expired".to_string();
                    old.expired_reason = Some(format!("superseded_by_diff:{plan_id}"));
                }
            }
        }
        guard.insert(plan_id.clone(), proposal.clone());
    }

    let needs_self_heal = staged.diagnostics.error_count > 0;
    let receipt = XlsxProposalReceipt {
        proposal_batch_id: plan_id.clone(),
        diff_id: plan_id,
        rel_path: rel,
        session_id: staged.session.session_id,
        resulting_revision: staged.resulting_revision,
        draft_applied: true,
        affected_count: staged.affected_count,
        touched_sheets: staged.touched_sheets,
        target_range_a1: staged.target_range_a1,
        superseded_plan_ids: superseded_ids,
        samples: staged.samples,
        host_diagnostics: staged.diagnostics,
        needs_self_heal,
    };

    Ok((proposal, receipt, staged.affected_cells))
}

/// 隔离试算并创建工作簿 pending 提案（兼容既有 `ag/xlsx_edit_tools.rs` 5 参入口，WP-1.4 将统一切换至 `stage_agent_proposal_tx`）。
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
        draft_tx_id: None,
        resulting_revision: dry.base_revision,
        chat_session_id: None,
        turn_id: None,
        task_run_id: None,
        summary: summary.trim().to_string(),
        sheet_id: dry.sheet_id,
        sheet_name: dry.sheet_name.clone(),
        target_range_a1: dry.target_range_a1,
        touched_sheets: if dry.touched_sheets.is_empty() {
            vec![dry.sheet_name]
        } else {
            dry.touched_sheets
        },
        affected_count: dry.affected_count,
        patches,
        ops: Vec::new(),
        samples: dry.samples,
        state: XlsxProposalState::Pending,
        draft_applied: false,
        has_structural_or_layout: false,
        expired_reason: None,
        stage: "pending_proposal".to_string(),
    };
    let mut guard = proposal_registry()
        .lock()
        .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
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

/// WP-1.3a 保存即接受全部有效 Pending 提案（不连坐过期同文件其他有效提案、不静默吞错）。
pub fn accept_all_pending_for_save(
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
                // 仅旧版非草稿隔离提案在并发版本冲突时允许跳过，草稿态多提案不互杀、必全量接受
            }
            Err(e) => return Err(e),
        }
    }
    Ok(accepted)
}

/// D2 兼容别名：委托 `accept_all_pending_for_save`。
pub fn accept_pending_xlsx_for_save(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
) -> Result<Vec<XlsxAdjudicationResult>, IpcError> {
    accept_all_pending_for_save(ws_root, workspace_id, rel_path)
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
                Some(s) => {
                    if prop.draft_applied {
                        // 真 logical_state_preview 草稿提案：仅当会话世代变更（放弃重载）时过期，
                        // 非重叠兄弟提案或人工穿插编辑推进 revision 不得误杀当前待审卡片！
                        s.generation != prop.generation
                    } else {
                        s.generation != prop.generation || s.revision != prop.base_revision
                    }
                }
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
    let (prop_clone, rel_path, base_rev, generation, patches, draft_applied, draft_tx_id, has_struct_or_layout) = {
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
                    affected_cells: Vec::new(),
                    full_reload_needed: false,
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
                prop.draft_applied,
                prop.draft_tx_id.clone(),
                prop.has_structural_or_layout,
            ),
        }
    };

    // WP-1.3a 真 logical_state_preview 路径：纯裁决（将草稿事务转 AgentAccepted，不重放、不写盘、不连坐过期其余待审卡片）
    if draft_applied {
        let current = get_session_snapshot(workspace_id, &rel_path)?;
        let drifted = match &current {
            None => true,
            Some(s) => s.generation != generation,
        };
        if drifted {
            let mut guard = proposal_registry().lock().map_err(|_| {
                IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false)
            })?;
            if let Some(prop) = guard.get_mut(plan_id) {
                prop.state = XlsxProposalState::Expired;
                prop.stage = "expired".to_string();
                prop.expired_reason = Some("工作簿已重载，请重新生成".to_string());
            }
            return Err(IpcError::new(
                "DE_XLSX_PROPOSAL_EXPIRED",
                "工作簿已重载，请重新生成",
                false,
                false,
            ));
        }
        let tx_id = draft_tx_id.ok_or_else(|| {
            IpcError::new("DE_XLSX_DRAFT_TX_MISSING", "草稿提案缺少关联事务 ID", false, false)
        })?;
        let snap = accept_draft_transaction(workspace_id, &rel_path, &tx_id)?;
        let updated = {
            let mut guard = proposal_registry().lock().map_err(|_| {
                IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false)
            })?;
            let prop = guard.get_mut(plan_id).expect("proposal exists");
            prop.state = XlsxProposalState::Accepted;
            prop.stage = "accepted_awaiting_save".to_string();
            prop.clone()
        };
        return Ok(XlsxAdjudicationResult {
            proposal: updated,
            idempotent_hit: false,
            session: Some(snap),
            affected_cells: Vec::new(),
            full_reload_needed: has_struct_or_layout,
        });
    }

    // 兼容旧版隔离试算路径（待 WP-1.4 统一切换至 stage_agent_proposal_tx 后退场）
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
        // 仅使旧版非草稿同基线其他 pending 提案转入 expired
        for other in guard.values_mut() {
            if other.plan_id != plan_id
                && other.workspace_id == workspace_id
                && other.rel_path == rel_path
                && !other.draft_applied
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
        affected_cells: commit.affected_cells,
        full_reload_needed: false,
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
/// 拒绝工作簿提案（BR-DE-DATA-004 / WP-1.3a）：
/// - 对真 `logical_state_preview` 草稿提案：精确 tombstone 对应草稿事务并 `rebuild_overlay()`，100% 保留后续人工改动与其余提案；
/// - 重复拒绝幂等返回终态。
pub fn reject_xlsx_proposal(
    workspace_id: &str,
    plan_id: &str,
) -> Result<XlsxAdjudicationResult, IpcError> {
    let (draft_rollback_target, early_return) = {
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
            XlsxProposalState::Rejected => (
                None,
                Some(XlsxAdjudicationResult {
                    proposal: prop.clone(),
                    idempotent_hit: true,
                    session: get_session_snapshot(workspace_id, &prop.rel_path)?,
                    affected_cells: Vec::new(),
                    full_reload_needed: false,
                }),
            ),
            XlsxProposalState::Accepted => {
                return Err(IpcError::new(
                    "DE_XLSX_ALREADY_ACCEPTED",
                    "该工作簿提案已被接受，请使用撤销而非拒绝",
                    false,
                    false,
                ));
            }
            XlsxProposalState::Expired => {
                prop.state = XlsxProposalState::Rejected;
                prop.stage = "rejected".to_string();
                (
                    None,
                    Some(XlsxAdjudicationResult {
                        proposal: prop.clone(),
                        idempotent_hit: false,
                        session: get_session_snapshot(workspace_id, &prop.rel_path)?,
                        affected_cells: Vec::new(),
                        full_reload_needed: false,
                    }),
                )
            }
            XlsxProposalState::Pending => {
                if prop.draft_applied {
                    (
                        prop.draft_tx_id
                            .clone()
                            .map(|tx_id| (prop.rel_path.clone(), tx_id)),
                        None,
                    )
                } else {
                    prop.state = XlsxProposalState::Rejected;
                    prop.stage = "rejected".to_string();
                    (
                        None,
                        Some(XlsxAdjudicationResult {
                            proposal: prop.clone(),
                            idempotent_hit: false,
                            session: None,
                            affected_cells: Vec::new(),
                            full_reload_needed: false,
                        }),
                    )
                }
            }
        }
    };

    if let Some(res) = early_return {
        return Ok(res);
    }

    let (session, affected_cells, full_reload_needed) =
        if let Some((rel_path, tx_id)) = draft_rollback_target {
            let (snap, aff, reload) = tombstone_draft_transaction(workspace_id, &rel_path, &tx_id)?;
            (Some(snap), aff, reload)
        } else {
            (None, Vec::new(), false)
        };

    let updated = {
        let mut guard = proposal_registry()
            .lock()
            .map_err(|_| IpcError::new("DE_XLSX_LOCK_POISONED", "工作簿提案锁异常", true, false))?;
        let prop = guard.get_mut(plan_id).expect("proposal exists");
        prop.state = XlsxProposalState::Rejected;
        prop.stage = "rejected".to_string();
        prop.draft_applied = false;
        prop.clone()
    };

    Ok(XlsxAdjudicationResult {
        proposal: updated,
        idempotent_hit: false,
        session,
        affected_cells,
        full_reload_needed,
    })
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

    // covers: BR-DE-DATA-004, BR-DE-STATE-001, BR-ED-DATA-011
    #[test]
    fn wp1_3a_t_session_01_logical_state_preview_multi_proposal_interleaved_manual_and_db_entity_cols() {
        let root = std::env::temp_dir().join(format!("binder-wp13a-ts01-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let (two_sheets, _s2_meta) =
            crate::doc::native_xlsx::add_sheet_to_bytes(&blank, "Sheet2").unwrap();
        std::fs::write(root.join("multi.draft.xlsx"), &two_sheets).unwrap();
        let ws_id = "ws-wp13a-ts01";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "multi.draft.xlsx",
            "created",
            None,
            &sha256_hex(&two_sheets),
        )
        .unwrap();
        let snap0 = crate::ed::xlsx_session::open_or_get_session(
            &root,
            ws_id,
            "multi.draft.xlsx",
            true,
            false,
        )
        .unwrap();
        assert!(!snap0.read_only);
        let sheet1_id = snap0.overview.sheets[0].sheet_id.clone();
        let sheet1_part = snap0.overview.sheets[0].part_path.clone();
        let sheet2_id = snap0.overview.sheets[1].sheet_id.clone();
        let sheet2_part = snap0.overview.sheets[1].part_path.clone();

        // 1. 提案 P1 落入 Sheet1 (A1=100, B1=200) — 真 logical_state_preview 立即对 read_range 可见
        let trace_p1 = ProposalTraceMeta {
            chat_session_id: Some("chat-wp13a-01".into()),
            turn_id: Some("turn-wp13a-01".into()),
            task_run_id: Some("task-wp13a-01".into()),
            summary: "P1 写入 Sheet1 A1:B1".into(),
        };
        let (p1, receipt1, _aff1) = stage_agent_proposal_tx(
            &root,
            ws_id,
            "multi.draft.xlsx",
            None,
            vec![XlsxJournalOp::CellPatches {
                patches: vec![
                    XlsxCellPatch {
                        sheet_id: sheet1_id.clone(),
                        row: 0,
                        col: 0,
                        action: XlsxCellPatchOp::SetValue {
                            value: XlsxCellValue::Number(100.0),
                        },
                    },
                    XlsxCellPatch {
                        sheet_id: sheet1_id.clone(),
                        row: 0,
                        col: 1,
                        action: XlsxCellPatchOp::SetValue {
                            value: XlsxCellValue::Number(200.0),
                        },
                    },
                ],
                inverse_patches: Vec::new(),
            }],
            trace_p1,
        )
        .unwrap();
        assert!(p1.draft_applied);
        assert!(receipt1.draft_applied);
        assert_eq!(receipt1.affected_count, 2);
        assert_eq!(receipt1.touched_sheets, vec!["Sheet1".to_string()]);
        assert!(!receipt1.needs_self_heal);

        // 断言 XlsxProposalReceipt 纯净 camelCase JSON（无 snake_case 混拼）
        let receipt_json = serde_json::to_value(&receipt1).unwrap();
        let obj = receipt_json.as_object().unwrap();
        for required_camel in [
            "proposalBatchId",
            "diffId",
            "relPath",
            "sessionId",
            "resultingRevision",
            "draftApplied",
            "affectedCount",
            "touchedSheets",
            "targetRangeA1",
            "supersededPlanIds",
            "samples",
            "hostDiagnostics",
            "needsSelfHeal",
        ] {
            assert!(
                obj.contains_key(required_camel),
                "missing camelCase key `{required_camel}` in {receipt_json}"
            );
        }
        assert!(!obj.contains_key("proposal_batch_id"));
        assert!(!obj.contains_key("diff_id"));
        assert!(!obj.contains_key("rel_path"));
        assert!(!obj.contains_key("needs_self_heal"));
        assert_eq!(receipt_json["samples"][0]["beforeDisplay"], "（空）");
        assert_eq!(receipt_json["samples"][0]["afterDisplay"], "100");

        // 断言草稿态已立即可读，且 list_dirty_sessions 能枚举到该脏会话
        let (r1, _) = crate::ed::xlsx_session::read_range_with_session(
            &root,
            ws_id,
            "multi.draft.xlsx",
            &sheet1_id,
            0,
            2,
            0,
            2,
            100,
        )
        .unwrap();
        assert_eq!(
            r1.cells.iter().find(|c| c.row == 0 && c.col == 0).map(|c| &c.value),
            Some(&XlsxCellValue::Number(100.0))
        );
        let dirty = crate::ed::xlsx_session::list_dirty_sessions(ws_id);
        assert_eq!(dirty.len(), 1);
        assert_eq!(dirty[0].rel_path, "multi.draft.xlsx");
        assert!(dirty[0].pending_proposal_ids.contains(&p1.plan_id));

        // 2. 提案 P2 落入 Sheet2 (A1=300) + LayoutDelta — 与 P1 非重叠，共存不互相过期
        let mut col_widths = HashMap::new();
        col_widths.insert(0u32, 180.0);
        let trace_p2 = ProposalTraceMeta {
            chat_session_id: Some("chat-wp13a-01".into()),
            turn_id: Some("turn-wp13a-01".into()),
            task_run_id: Some("task-wp13a-01".into()),
            summary: "P2 写入 Sheet2 A1 并调列宽".into(),
        };
        let (p2, receipt2, _aff2) = stage_agent_proposal_tx(
            &root,
            ws_id,
            "multi.draft.xlsx",
            None,
            vec![
                XlsxJournalOp::CellPatches {
                    patches: vec![XlsxCellPatch {
                        sheet_id: sheet2_id.clone(),
                        row: 0,
                        col: 0,
                        action: XlsxCellPatchOp::SetValue {
                            value: XlsxCellValue::Number(300.0),
                        },
                    }],
                    inverse_patches: Vec::new(),
                },
                XlsxJournalOp::LayoutDelta {
                    sheet_id: sheet2_id.clone(),
                    part_path: sheet2_part.clone(),
                    before: crate::doc::native_xlsx::XlsxSheetLayoutOverride::default(),
                    after: crate::doc::native_xlsx::XlsxSheetLayoutOverride {
                        col_widths,
                        ..Default::default()
                    },
                },
            ],
            trace_p2,
        )
        .unwrap();
        assert!(p2.has_structural_or_layout);
        assert!(receipt2.superseded_plan_ids.is_empty());

        let listed_both = list_xlsx_proposals(ws_id, "multi.draft.xlsx").unwrap();
        assert_eq!(
            listed_both.iter().filter(|p| p.state == XlsxProposalState::Pending).count(),
            2,
            "non-overlapping P1 and P2 must both stay Pending"
        );

        // 3. 人工穿插编辑 Sheet1!A1 = 999 后，拒绝 P1：
        //    必须撤回 P1 独占的 B1，同时 100% 保留人工修改的 A1=999，且 P2 保持 Pending！
        let snap_before_manual =
            crate::ed::xlsx_session::get_session_snapshot(ws_id, "multi.draft.xlsx")
                .unwrap()
                .unwrap();
        let _manual = commit_transaction(
            &root,
            ws_id,
            "multi.draft.xlsx",
            "manual-interleave-a1",
            snap_before_manual.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: sheet1_id.clone(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(999.0),
                },
            }],
        )
        .unwrap();

        let rej1 = reject_xlsx_proposal(ws_id, &p1.plan_id).unwrap();
        assert_eq!(rej1.proposal.state, XlsxProposalState::Rejected);
        assert!(!rej1.full_reload_needed);

        let (after_rej1, _) = crate::ed::xlsx_session::read_range_with_session(
            &root,
            ws_id,
            "multi.draft.xlsx",
            &sheet1_id,
            0,
            2,
            0,
            2,
            100,
        )
        .unwrap();
        assert_eq!(
            after_rej1.cells.iter().find(|c| c.row == 0 && c.col == 0).map(|c| &c.value),
            Some(&XlsxCellValue::Number(999.0)),
            "manual edit on A1 must be 100% preserved after rejecting P1"
        );
        assert!(
            after_rej1.cells.iter().find(|c| c.row == 0 && c.col == 1).is_none(),
            "P1-exclusive B1 must be reverted after rejecting P1"
        );

        // P2 仍然 Pending；再落入同格重叠提案 P3（Sheet2!A1=500）应原子 supersede P2
        let trace_p3 = ProposalTraceMeta {
            chat_session_id: Some("chat-wp13a-01".into()),
            turn_id: Some("turn-wp13a-01".into()),
            task_run_id: Some("task-wp13a-01".into()),
            summary: "P3 覆写 Sheet2 A1".into(),
        };
        let (p3, receipt3, _aff3) = stage_agent_proposal_tx(
            &root,
            ws_id,
            "multi.draft.xlsx",
            None,
            vec![XlsxJournalOp::CellPatches {
                patches: vec![XlsxCellPatch {
                    sheet_id: sheet2_id.clone(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(500.0),
                    },
                }],
                inverse_patches: Vec::new(),
            }],
            trace_p3,
        )
        .unwrap();
        assert_eq!(receipt3.superseded_plan_ids, vec![p2.plan_id.clone()]);

        // 验证 SQLite pending_diffs 实体列（chat_session_id / turn_id / task_run_id）真实落库
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES (?1, ?2, 1, 1)",
            (ws_id, root.to_string_lossy().as_ref()),
        )
        .unwrap();
        persist_xlsx_proposal_to_db(&conn, &p3).unwrap();
        let (db_chat, db_turn, db_task): (Option<String>, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT chat_session_id, turn_id, task_run_id FROM pending_diffs WHERE diff_id = ?1",
                [&p3.plan_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(db_chat.as_deref(), Some("chat-wp13a-01"));
        assert_eq!(db_turn.as_deref(), Some("turn-wp13a-01"));
        assert_eq!(db_task.as_deref(), Some("task-wp13a-01"));

        // accept_all_pending_for_save 接受全部剩余有效提案（P3），且保留人工改动
        let accepted = accept_all_pending_for_save(&root, ws_id, "multi.draft.xlsx").unwrap();
        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0].proposal.plan_id, p3.plan_id);
        assert_eq!(accepted[0].proposal.state, XlsxProposalState::Accepted);

        let (sheet2_after, _) = crate::ed::xlsx_session::read_range_with_session(
            &root,
            ws_id,
            "multi.draft.xlsx",
            &sheet2_id,
            0,
            2,
            0,
            2,
            100,
        )
        .unwrap();
        assert_eq!(
            sheet2_after.cells.iter().find(|c| c.row == 0 && c.col == 0).map(|c| &c.value),
            Some(&XlsxCellValue::Number(500.0))
        );

        // 若再提案一个带 LayoutDelta 的 P4 并拒绝，验证 fullReloadNeeded == true
        let mut col_w2 = HashMap::new();
        col_w2.insert(1u32, 220.0);
        let trace_p4 = ProposalTraceMeta {
            chat_session_id: Some("chat-wp13a-01".into()),
            turn_id: Some("turn-wp13a-01".into()),
            task_run_id: Some("task-wp13a-01".into()),
            summary: "P4 调整列宽".into(),
        };
        let (p4, _, _) = stage_agent_proposal_tx(
            &root,
            ws_id,
            "multi.draft.xlsx",
            None,
            vec![XlsxJournalOp::LayoutDelta {
                sheet_id: sheet1_id.clone(),
                part_path: sheet1_part.clone(),
                before: crate::doc::native_xlsx::XlsxSheetLayoutOverride::default(),
                after: crate::doc::native_xlsx::XlsxSheetLayoutOverride {
                    col_widths: col_w2,
                    ..Default::default()
                },
            }],
            trace_p4,
        )
        .unwrap();
        let rej4 = reject_xlsx_proposal(ws_id, &p4.plan_id).unwrap();
        assert!(
            rej4.full_reload_needed,
            "rejecting LayoutDelta proposal must signal fullReloadNeeded = true"
        );

        let _ = crate::ed::xlsx_session::close_session(ws_id, "multi.draft.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }
}
