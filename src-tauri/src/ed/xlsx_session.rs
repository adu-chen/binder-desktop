//! W3 · 标准 XLSX 工作簿后端共享会话、事务日志与唯一撤销栈（ED-EDIT / BR-ED-DATA-011）
//!
//! 承接 `docs/01_modules/SYS/A-SYS-I-P-05_标准XLSX工作簿协议.md`：
//! - 后端按 `(workspace_id, rel_path)` 持有唯一工作簿编辑会话（`session_id`、世代、`revision`、`persisted_revision`）；
//! - 每次手工事务（单格输入、中文 IME 确认、矩形粘贴、清空）或已接受代理提案作为单一事务写入 `journal` 并推进 `revision`；
//! - `read_range` 合并「磁盘基线 + 未保存内存增量」，确保手工编辑与后续 W5 代理读取看到同一份已提交未保存状态；
//! - 撤销/重做以本后端 `journal` 为唯一真值，返回受影响单元格快照供前端 Univer 带抑制标记同步，避免与网格内部历史分裂；
//! - 切表、滚动与范围读取仅更新视图，不推进 `revision`；前后台保存共享同一会话。

use crate::doc::native_xlsx::{
    apply_workbook_edits_to_bytes, format_a1, inspect_workbook_bytes, read_range_from_bytes,
    sha256_hex, FormulaCacheState, XlsxCell, XlsxCellPatch, XlsxCellPatchOp, XlsxCellValue,
    XlsxMergeRange, XlsxPatchReport, XlsxRangeReadResult, XlsxSheetLayoutOverride,
    XlsxWorkbookOverview, MAX_XLSX_COLS, MAX_XLSX_ROWS,
};
use crate::doc::xlsx_styles::{apply_style_patch, resolve_or_insert_style, XlsxStyleDef, XlsxStylePatch};
use crate::ipc::IpcError;
use crate::workspace::listing::{get_editable_xlsx, update_xlsx_baseline};
use crate::workspace::save::{save_atomic_checked, BinarySaved};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// 合并区变更增量（用于支持合并/取消合并一步原子撤销与重做）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxMergeDelta {
    pub sheet_id: String,
    pub part_path: String,
    pub before_merges: Vec<XlsxMergeRange>,
    pub after_merges: Vec<XlsxMergeRange>,
}

/// 单次已提交事务记录（支持按事务粒度整批撤销/重做）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxTransaction {
    pub tx_id: String,
    pub request_id: String,
    /// "manual" | "agent_accepted"
    pub source: String,
    pub base_revision: u64,
    pub resulting_revision: u64,
    pub patches: Vec<XlsxCellPatch>,
    pub inverse_patches: Vec<XlsxCellPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merge_delta: Option<XlsxMergeDelta>,
}

/// 内存未保存增量中的单格叠加态。
#[derive(Debug, Clone)]
struct CellOverlay {
    action: XlsxCellPatchOp,
    style_index: Option<u32>,
}

/// 后端内存工作簿会话。
#[derive(Debug, Clone)]
pub struct XlsxSession {
    pub session_id: String,
    pub generation: u64,
    pub workspace_id: String,
    pub artifact_id: String,
    pub rel_path: String,
    pub source_rel_path: Option<String>,
    pub revision: u64,
    pub persisted_revision: u64,
    pub disk_baseline_sha256: String,
    pub overview: XlsxWorkbookOverview,
    pub journal: Vec<XlsxTransaction>,
    pub undo_cursor: usize,
    /// `request_id -> (payload_hash, resulting_revision)`，保证同键幂等、异载冲突。
    idempotent_receipts: HashMap<String, (String, u64)>,
    /// 当前 `journal[..undo_cursor]` 物化后的增量覆盖层：`(sheet_id, row, col) -> CellOverlay`。
    overlay: HashMap<(String, u32, u32), CellOverlay>,
    /// 仅样式覆写层：`(sheet_id, row, col) -> style_index`。
    style_overrides: HashMap<(String, u32, u32), u32>,
    /// 磁盘基线中原本存在的 `styles.len()`，保存时仅将 `[base_style_count..]` 增量追加到 `xl/styles.xml`。
    base_style_count: usize,
    /// 磁盘基线中各工作表 `sheet_id -> merges`，用于 `rebuild_overlay()` 按 `journal[..undo_cursor]` 精确回放合并区。
    base_merges: HashMap<String, Vec<XlsxMergeRange>>,
    /// 工作表 `part_path -> Vec<XlsxMergeRange>` 的合并区增量覆盖层。
    merge_overrides: HashMap<String, Vec<XlsxMergeRange>>,
    /// 工作表 `part_path -> XlsxSheetLayoutOverride` 的列宽/行高/冻结窗格增量覆盖层。
    layout_overrides: HashMap<String, XlsxSheetLayoutOverride>,
}

/// 前端/代理可见的会话摘要快照。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSessionSnapshot {
    pub session_id: String,
    pub generation: u64,
    pub workspace_id: String,
    pub artifact_id: String,
    pub rel_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_rel_path: Option<String>,
    pub revision: u64,
    pub persisted_revision: u64,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    pub disk_baseline_sha256: String,
    pub overview: XlsxWorkbookOverview,
}

/// 事务提交或撤销/重做后的增量响应（携带受影响单元格供前端同步）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxMutationResult {
    pub session: XlsxSessionSnapshot,
    pub idempotent_hit: bool,
    pub affected_cells: Vec<XlsxAffectedCell>,
}

/// 单个受影响单元格的最新视图（用于前端定向刷新，不重载整表）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxAffectedCell {
    pub sheet_id: String,
    pub row: u32,
    pub col: u32,
    pub address: String,
    pub value: XlsxCellValue,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_state: Option<FormulaCacheState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style_index: Option<u32>,
}

/// 会话保存响应。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSessionSaveResult {
    pub session: XlsxSessionSnapshot,
    pub saved: BinarySaved,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<XlsxPatchReport>,
}

/// W4/W5 隔离试算前后样本（不修改活动会话或磁盘）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxDryRunSample {
    pub sheet_id: String,
    pub row: u32,
    pub col: u32,
    pub address: String,
    pub before_value: XlsxCellValue,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before_formula: Option<String>,
    pub after_value: XlsxCellValue,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_formula: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_cache_state: Option<FormulaCacheState>,
}

/// W4/W5 隔离试算结果。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxDryRunResult {
    pub session_id: String,
    pub generation: u64,
    pub base_revision: u64,
    pub sheet_id: String,
    pub sheet_name: String,
    pub target_range_a1: String,
    pub affected_count: usize,
    pub samples: Vec<XlsxDryRunSample>,
}

impl XlsxSession {
    pub fn is_dirty(&self) -> bool {
        self.revision != self.persisted_revision
    }

    pub fn snapshot(&self) -> XlsxSessionSnapshot {
        XlsxSessionSnapshot {
            session_id: self.session_id.clone(),
            generation: self.generation,
            workspace_id: self.workspace_id.clone(),
            artifact_id: self.artifact_id.clone(),
            rel_path: self.rel_path.clone(),
            source_rel_path: self.source_rel_path.clone(),
            revision: self.revision,
            persisted_revision: self.persisted_revision,
            dirty: self.is_dirty(),
            can_undo: self.undo_cursor > 0,
            can_redo: self.undo_cursor < self.journal.len(),
            disk_baseline_sha256: self.disk_baseline_sha256.clone(),
            overview: self.overview.clone(),
        }
    }

    fn rebuild_overlay(&mut self) {
        self.overlay.clear();
        self.style_overrides.clear();
        self.merge_overrides.clear();
        for sheet in &mut self.overview.sheets {
            if let Some(bm) = self.base_merges.get(&sheet.sheet_id) {
                sheet.merges = bm.clone();
            }
        }
        for tx in &self.journal[..self.undo_cursor] {
            for p in &tx.patches {
                let key = (p.sheet_id.clone(), p.row, p.col);
                if let XlsxCellPatchOp::SetStyle { style_index } = p.action {
                    self.style_overrides.insert(key.clone(), style_index);
                    if let Some(ov) = self.overlay.get_mut(&key) {
                        ov.style_index = Some(style_index);
                    }
                } else {
                    let prev_style = self
                        .style_overrides
                        .get(&key)
                        .copied()
                        .or_else(|| self.overlay.get(&key).and_then(|o| o.style_index));
                    self.overlay.insert(
                        key,
                        CellOverlay {
                            action: p.action.clone(),
                            style_index: prev_style,
                        },
                    );
                }
            }
            if let Some(md) = &tx.merge_delta {
                if let Some(sheet) = self
                    .overview
                    .sheets
                    .iter_mut()
                    .find(|s| s.sheet_id == md.sheet_id)
                {
                    sheet.merges = md.after_merges.clone();
                }
                self.merge_overrides
                    .insert(md.part_path.clone(), md.after_merges.clone());
            }
        }
    }
}

fn registry() -> &'static Mutex<HashMap<(String, String), XlsxSession>> {
    static REG: OnceLock<Mutex<HashMap<(String, String), XlsxSession>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_generation() -> u64 {
    static GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
}

fn normalize_rel(rel_path: &str) -> String {
    rel_path.replace('\\', "/")
}

fn resolve_abs(ws_root: &Path, rel_path: &str) -> Result<PathBuf, IpcError> {
    crate::workspace::resolve_in_workspace(ws_root, rel_path)
}

fn action_to_affected(
    sheet_id: &str,
    row: u32,
    col: u32,
    style_index: Option<u32>,
    action: &XlsxCellPatchOp,
) -> XlsxAffectedCell {
    let address = format_a1(row, col);
    match action {
        XlsxCellPatchOp::Clear => XlsxAffectedCell {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            address,
            value: XlsxCellValue::Empty,
            formula: None,
            cache_state: None,
            style_index,
        },
        XlsxCellPatchOp::SetValue { value } => XlsxAffectedCell {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            address,
            value: value.clone(),
            formula: None,
            cache_state: None,
            style_index,
        },
        XlsxCellPatchOp::SetFormula { formula } => {
            let norm = formula.trim().strip_prefix('=').unwrap_or(formula.trim());
            XlsxAffectedCell {
                sheet_id: sheet_id.to_string(),
                row,
                col,
                address,
                value: XlsxCellValue::Empty,
                formula: Some(norm.to_string()),
                cache_state: Some(FormulaCacheState::NeedsRecalc),
                style_index,
            }
        }
        XlsxCellPatchOp::SetStyle { style_index: si } => XlsxAffectedCell {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            address,
            value: XlsxCellValue::Empty,
            formula: None,
            cache_state: None,
            style_index: Some(*si),
        },
    }
}

fn cell_to_inverse_op(cell: Option<&XlsxCell>) -> XlsxCellPatchOp {
    match cell {
        None => XlsxCellPatchOp::Clear,
        Some(c) => {
            if let Some(f) = &c.formula {
                XlsxCellPatchOp::SetFormula { formula: f.clone() }
            } else if matches!(c.value, XlsxCellValue::Empty) {
                XlsxCellPatchOp::Clear
            } else {
                XlsxCellPatchOp::SetValue {
                    value: c.value.clone(),
                }
            }
        }
    }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-301
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=WorkspaceRootIdAndEditableXlsxRelPath | out=XlsxSessionSnapshotWithGenerationAndRevision | effect=memory,fs | does_not=openReadOnlyOriginalForWrite
 */
/// 打开或复用可编辑工作簿后端会话（BR-ED-DATA-011）。
/// 未在 `.binder/xlsx_manifest.json` 登记的原件一律拒绝建写会话（`WS_XLSX_READONLY_ORIGINAL`）。
pub fn open_or_get_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    force_reload: bool,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    if !force_reload {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        if let Some(existing) = guard.get(&key) {
            return Ok(existing.snapshot());
        }
    }

    let artifact = get_editable_xlsx(ws_root, &rel).ok_or_else(|| {
        IpcError::new(
            "WS_XLSX_READONLY_ORIGINAL",
            "该工作簿为只读原件（未登记为可编辑产物），请先创建可编辑副本",
            false,
            false,
        )
    })?;
    let abs = resolve_abs(ws_root, &rel)?;
    let bytes = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_READ_FAILED",
            &format!("读取工作簿文件失败: {e}"),
            true,
            false,
        )
    })?;
    let overview = inspect_workbook_bytes(&bytes)?;
    let base_style_count = overview.styles.len();
    let base_merges: HashMap<String, Vec<XlsxMergeRange>> = overview
        .sheets
        .iter()
        .map(|s| (s.sheet_id.clone(), s.merges.clone()))
        .collect();
    let session = XlsxSession {
        session_id: format!("xses-{}", uuid::Uuid::new_v4()),
        generation: next_generation(),
        workspace_id: workspace_id.to_string(),
        artifact_id: artifact.artifact_id,
        rel_path: rel,
        source_rel_path: artifact.source_rel_path,
        revision: 0,
        persisted_revision: 0,
        disk_baseline_sha256: overview.sha256.clone(),
        overview,
        journal: Vec::new(),
        undo_cursor: 0,
        idempotent_receipts: HashMap::new(),
        overlay: HashMap::new(),
        style_overrides: HashMap::new(),
        base_style_count,
        base_merges,
        merge_overrides: HashMap::new(),
        layout_overrides: HashMap::new(),
    };
    let snap = session.snapshot();
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    guard.insert(key, session);
    Ok(snap)
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-302
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetIdAndBoundedRect | out=MergedDiskAndUncommittedOverlayRangeResult | effect=fs | does_not=advanceSessionRevision
 */
/// 读取工作簿范围（合并磁盘基线与会话未保存增量），不推进 `revision`（BR-ED-DATA-011）。
pub fn read_range_with_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    max_cells: usize,
) -> Result<(XlsxRangeReadResult, u64), IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    let (revision, sheet_bounds, full_overlay_snapshot, full_style_snapshot) = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        let ses = guard.get(&key).ok_or_else(|| {
            IpcError::new(
                "ED_XLSX_SESSION_NOT_OPEN",
                "工作簿编辑会话未打开",
                false,
                false,
            )
        })?;
        let bounds = ses
            .overview
            .sheets
            .iter()
            .find(|s| s.sheet_id == sheet_id)
            .map(|s| (s.row_count, s.col_count))
            .unwrap_or((end_row + 1, end_col + 1));
        let mut sub = HashMap::new();
        for ((sid, r, c), ov) in &ses.overlay {
            if sid == sheet_id {
                sub.insert((*r, *c), ov.clone());
            }
        }
        let mut ssub = HashMap::new();
        for ((sid, r, c), si) in &ses.style_overrides {
            if sid == sheet_id {
                ssub.insert((*r, *c), *si);
            }
        }
        (ses.revision, bounds, sub, ssub)
    };

    let overlay_snapshot: HashMap<(u32, u32), CellOverlay> = full_overlay_snapshot
        .iter()
        .filter(|((r, c), _)| *r >= start_row && *r <= end_row && *c >= start_col && *c <= end_col)
        .map(|(k, v)| (*k, v.clone()))
        .collect();
    let style_snapshot: HashMap<(u32, u32), u32> = full_style_snapshot
        .iter()
        .filter(|((r, c), _)| *r >= start_row && *r <= end_row && *c >= start_col && *c <= end_col)
        .map(|(k, v)| (*k, *v))
        .collect();

    let abs = resolve_abs(ws_root, &rel)?;
    let bytes = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_READ_FAILED",
            &format!("读取工作簿文件失败: {e}"),
            true,
            false,
        )
    })?;
    let mut base = read_range_from_bytes(
        &bytes, sheet_id, start_row, end_row, start_col, end_col, max_cells,
    )?;

    if !overlay_snapshot.is_empty() || !style_snapshot.is_empty() {
        let mut by_pos: HashMap<(u32, u32), XlsxCell> =
            base.cells.into_iter().map(|c| ((c.row, c.col), c)).collect();
        for ((r, c), ov) in overlay_snapshot {
            let prev_style = style_snapshot
                .get(&(r, c))
                .copied()
                .or(ov.style_index)
                .or_else(|| by_pos.get(&(r, c)).and_then(|cell| cell.style_index));
            let aff = action_to_affected(sheet_id, r, c, prev_style, &ov.action);
            if matches!(aff.value, XlsxCellValue::Empty)
                && aff.formula.is_none()
                && aff.style_index.is_none()
            {
                by_pos.remove(&(r, c));
            } else {
                by_pos.insert(
                    (r, c),
                    XlsxCell {
                        row: aff.row,
                        col: aff.col,
                        address: aff.address,
                        value: aff.value,
                        formula: aff.formula,
                        cache_state: aff.cache_state,
                        style_index: aff.style_index,
                    },
                );
            }
            base.total_rows = base.total_rows.max(r + 1);
            base.total_cols = base.total_cols.max(c + 1);
        }
        for ((r, c), si) in style_snapshot {
            if let Some(cell) = by_pos.get_mut(&(r, c)) {
                cell.style_index = Some(si);
            } else {
                by_pos.insert(
                    (r, c),
                    XlsxCell {
                        row: r,
                        col: c,
                        address: format_a1(r, c),
                        value: XlsxCellValue::Empty,
                        formula: None,
                        cache_state: None,
                        style_index: Some(si),
                    },
                );
                base.total_rows = base.total_rows.max(r + 1);
                base.total_cols = base.total_cols.max(c + 1);
            }
        }
        let mut merged: Vec<XlsxCell> = by_pos.into_values().collect();
        merged.sort_by_key(|c| (c.row, c.col));
        base.cells = merged;
    }

    // W4 / S1：当视口内存在公式时，在整表上下文（磁盘基线 + 全表会话增量）上求值，避免视口外依赖格被截断为 0
    if base.cells.iter().any(|c| c.formula.is_some()) {
        let max_overlay_row = full_overlay_snapshot
            .keys()
            .map(|(r, _)| *r)
            .max()
            .unwrap_or(0);
        let max_overlay_col = full_overlay_snapshot
            .keys()
            .map(|(_, c)| *c)
            .max()
            .unwrap_or(0);
        let full_end_row = sheet_bounds.0.max(end_row + 1).max(max_overlay_row + 1).saturating_sub(1);
        let full_end_col = sheet_bounds.1.max(end_col + 1).max(max_overlay_col + 1).saturating_sub(1);

        let mut eval_map: HashMap<(u32, u32), XlsxCell> =
            if start_row == 0 && start_col == 0 && end_row >= full_end_row && end_col >= full_end_col {
                base.cells.into_iter().map(|c| ((c.row, c.col), c)).collect()
            } else {
                let full_disk = read_range_from_bytes(
                    &bytes,
                    sheet_id,
                    0,
                    full_end_row,
                    0,
                    full_end_col,
                    200_000,
                )?;
                let mut m: HashMap<(u32, u32), XlsxCell> =
                    full_disk.cells.into_iter().map(|c| ((c.row, c.col), c)).collect();
                for ((r, c), ov) in full_overlay_snapshot {
                    let prev_style = full_style_snapshot
                        .get(&(r, c))
                        .copied()
                        .or(ov.style_index)
                        .or_else(|| m.get(&(r, c)).and_then(|cell| cell.style_index));
                    let aff = action_to_affected(sheet_id, r, c, prev_style, &ov.action);
                    if matches!(aff.value, XlsxCellValue::Empty)
                        && aff.formula.is_none()
                        && aff.style_index.is_none()
                    {
                        m.remove(&(r, c));
                    } else {
                        m.insert(
                            (r, c),
                            XlsxCell {
                                row: aff.row,
                                col: aff.col,
                                address: aff.address,
                                value: aff.value,
                                formula: aff.formula,
                                cache_state: aff.cache_state,
                                style_index: aff.style_index,
                            },
                        );
                    }
                }
                for ((r, c), si) in full_style_snapshot {
                    if let Some(cell) = m.get_mut(&(r, c)) {
                        cell.style_index = Some(si);
                    }
                }
                m
            };

        let has_cross_sheet = eval_map
            .values()
            .any(|c| c.formula.as_deref().map(|f| f.contains('!')).unwrap_or(false));
        if has_cross_sheet {
            let mut other_sheets: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
            if let Ok(ov) = inspect_workbook_bytes(&bytes) {
                for sh in ov.sheets {
                    if sh.sheet_id == sheet_id {
                        continue;
                    }
                    if let Ok(r) = read_range_from_bytes(
                        &bytes,
                        &sh.sheet_id,
                        0,
                        sh.row_count.max(1).saturating_sub(1),
                        0,
                        sh.col_count.max(1).saturating_sub(1),
                        50_000,
                    ) {
                        let mut smap: HashMap<(u32, u32), XlsxCell> =
                            r.cells.into_iter().map(|c| ((c.row, c.col), c)).collect();
                        crate::doc::xlsx_formula::evaluate_sheet_cells(&mut smap);
                        other_sheets.insert(sh.name, smap);
                    }
                }
            }
            crate::doc::xlsx_formula::evaluate_sheet_cells_with_workbook(
                &mut eval_map,
                &other_sheets,
            );
        } else {
            crate::doc::xlsx_formula::evaluate_sheet_cells(&mut eval_map);
        }
        let mut evaluated: Vec<XlsxCell> = eval_map
            .into_values()
            .filter(|c| c.row >= start_row && c.row <= end_row && c.col >= start_col && c.col <= end_col)
            .collect();
        evaluated.sort_by_key(|c| (c.row, c.col));
        base.cells = evaluated;
    }

    Ok((base, revision))
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-303
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyRequestIdBaseRevisionAndPatchBatch | out=XlsxMutationResultAdvancingRevisionOnce | effect=memory | does_not=commitPartialBatchOrDuplicateIdempotentRequest
 */
/// 提交一次手工/代理工作簿事务（BR-ED-DATA-011）：
/// - 校验 `request_id` 幂等性（同键同载直接回执，同键异载报冲突）；
/// - 校验 `base_revision`、边界、工作表保护与合并区非锚格，任一非法整批拒绝；
/// - 记录精确逆操作 `inverse_patches`，一次提交仅追加一条 `journal` 并推进一次 `revision`。
pub fn commit_transaction(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    request_id: &str,
    base_revision: u64,
    source: &str,
    patches: Vec<XlsxCellPatch>,
) -> Result<XlsxMutationResult, IpcError> {
    if patches.is_empty() {
        return Err(IpcError::new(
            "ED_XLSX_EMPTY_TX",
            "事务补丁列表不能为空",
            false,
            false,
        ));
    }
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    let payload_hash = sha256_hex(
        &serde_json::to_vec(&patches).unwrap_or_default(),
    );

    // 预检会话、幂等键、基线版本与能力约束
    let (overview_clone, existing_overlay, target_coords): (
        XlsxWorkbookOverview,
        HashMap<(String, u32, u32), CellOverlay>,
        Vec<(String, u32, u32)>,
    ) = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        let ses = guard.get(&key).ok_or_else(|| {
            IpcError::new(
                "ED_XLSX_SESSION_NOT_OPEN",
                "工作簿编辑会话未打开",
                false,
                false,
            )
        })?;
        if let Some((prev_hash, _prev_rev)) = ses.idempotent_receipts.get(request_id) {
            if prev_hash == &payload_hash {
                return Ok(XlsxMutationResult {
                    session: ses.snapshot(),
                    idempotent_hit: true,
                    affected_cells: Vec::new(),
                });
            }
            return Err(IpcError::new(
                "ED_XLSX_REQUEST_ID_CONFLICT",
                "重复的 requestId 携带了不同的操作载荷",
                false,
                false,
            ));
        }
        if base_revision != ses.revision {
            return Err(IpcError::new(
                "ED_XLSX_REVISION_CONFLICT",
                &format!(
                    "会话版本已推进（预期 {base_revision}，当前 {}），请重新读取后重试",
                    ses.revision
                ),
                false,
                false,
            ));
        }

        let sheet_map: HashMap<&str, &crate::doc::native_xlsx::XlsxSheetMeta> = ses
            .overview
            .sheets
            .iter()
            .map(|s| (s.sheet_id.as_str(), s))
            .collect();
        for p in &patches {
            if p.row >= MAX_XLSX_ROWS || p.col >= MAX_XLSX_COLS {
                return Err(IpcError::new(
                    "DOC_XLSX_COORD_OUT_OF_BOUNDS",
                    &format!("单元格坐标越界: row={}, col={}", p.row, p.col),
                    false,
                    false,
                ));
            }
            if let XlsxCellPatchOp::SetValue {
                value: XlsxCellValue::Number(n),
            } = &p.action
            {
                if !n.is_finite() {
                    return Err(IpcError::new(
                        "DOC_XLSX_NON_FINITE_NUMBER",
                        "单元格数值必须为有限实数",
                        false,
                        false,
                    ));
                }
            }
            let meta = sheet_map.get(p.sheet_id.as_str()).ok_or_else(|| {
                IpcError::new(
                    "DOC_XLSX_SHEET_NOT_FOUND",
                    &format!("未找到 sheetId={} 的工作表", p.sheet_id),
                    false,
                    false,
                )
            })?;
            if meta.protected {
                return Err(IpcError::new(
                    "DOC_XLSX_SHEET_PROTECTED",
                    &format!("工作表「{}」处于保护状态，拒绝写入", meta.name),
                    false,
                    false,
                ));
            }
            if let Some(m) = meta.merges.iter().find(|m| m.contains_non_anchor(p.row, p.col)) {
                return Err(IpcError::new(
                    "DOC_XLSX_MERGE_NON_ANCHOR",
                    &format!(
                        "单元格 {} 位于合并区域 {} 的非锚格，不能直接写入",
                        format_a1(p.row, p.col),
                        m.ref_a1
                    ),
                    false,
                    false,
                ));
            }
        }
        let coords = patches
            .iter()
            .map(|p| (p.sheet_id.clone(), p.row, p.col))
            .collect();
        (ses.overview.clone(), ses.overlay.clone(), coords)
    };

    // 读取磁盘基线对应格以构造精确 inverse_patches（在锁外做文件 IO）
    let abs = resolve_abs(ws_root, &rel)?;
    let disk_bytes = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_READ_FAILED",
            &format!("读取工作簿文件失败: {e}"),
            true,
            false,
        )
    })?;
    let mut disk_cells: HashMap<(String, u32, u32), XlsxCell> = HashMap::new();
    let mut bounds_by_sheet: HashMap<String, (u32, u32, u32, u32)> = HashMap::new();
    for (sid, r, c) in &target_coords {
        bounds_by_sheet
            .entry(sid.clone())
            .and_modify(|b| {
                b.0 = b.0.min(*r);
                b.1 = b.1.max(*r);
                b.2 = b.2.min(*c);
                b.3 = b.3.max(*c);
            })
            .or_insert((*r, *r, *c, *c));
    }
    for (sid, (r0, r1, c0, c1)) in bounds_by_sheet {
        if let Ok(rg) = read_range_from_bytes(&disk_bytes, &sid, r0, r1, c0, c1, 50_000) {
            for cell in rg.cells {
                disk_cells.insert((sid.clone(), cell.row, cell.col), cell);
            }
        }
    }

    // 构造每格逆操作（按批内首次触及前的状态记录，倒序撤销时还原整批）
    let mut seen_before: HashMap<(String, u32, u32), XlsxCellPatchOp> = HashMap::new();
    let mut inverse_patches = Vec::with_capacity(patches.len());
    for p in &patches {
        let coord = (p.sheet_id.clone(), p.row, p.col);
        if !seen_before.contains_key(&coord) {
            let before_op = if let Some(ov) = existing_overlay.get(&coord) {
                ov.action.clone()
            } else {
                cell_to_inverse_op(disk_cells.get(&coord))
            };
            seen_before.insert(coord.clone(), before_op.clone());
            inverse_patches.push(XlsxCellPatch {
                sheet_id: p.sheet_id.clone(),
                row: p.row,
                col: p.col,
                action: before_op,
            });
        }
    }
    let _ = overview_clone;

    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_SESSION_NOT_OPEN",
            "工作簿编辑会话已关闭",
            false,
            false,
        )
    })?;
    if ses.revision != base_revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }

    // 截断 redo 尾部并追加事务
    ses.journal.truncate(ses.undo_cursor);
    let next_rev = ses.revision + 1;
    let tx = XlsxTransaction {
        tx_id: format!("xtx-{}", uuid::Uuid::new_v4()),
        request_id: request_id.to_string(),
        source: source.to_string(),
        base_revision,
        resulting_revision: next_rev,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
    };
    ses.journal.push(tx);
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_rev;
    ses.idempotent_receipts
        .insert(request_id.to_string(), (payload_hash, next_rev));

    let mut affected = Vec::with_capacity(patches.len());
    for p in &patches {
        let coord = (p.sheet_id.clone(), p.row, p.col);
        let style_idx = ses
            .overlay
            .get(&coord)
            .and_then(|o| o.style_index)
            .or_else(|| disk_cells.get(&coord).and_then(|c| c.style_index));
        ses.overlay.insert(
            coord,
            CellOverlay {
                action: p.action.clone(),
                style_index: style_idx,
            },
        );
        affected.push(action_to_affected(
            &p.sheet_id,
            p.row,
            p.col,
            style_idx,
            &p.action,
        ));
    }

    Ok(XlsxMutationResult {
        session: ses.snapshot(),
        idempotent_hit: false,
        affected_cells: affected,
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-304
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyUndoOrRedoDirection | out=XlsxMutationResultWithAffectedCellsFromJournal | effect=memory | does_not=splitHistoryBetweenGridAndBackend
 */
/// 执行后端权威撤销或重做（整批事务原子回退/重放），返回受影响单元格供前端定向刷新（BR-ED-DATA-011）。
pub fn step_history(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    redo: bool,
) -> Result<XlsxMutationResult, IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (snapshot, delta_patches, overlay_post, style_post) = {
        let mut guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        let ses = guard.get_mut(&key).ok_or_else(|| {
            IpcError::new(
                "ED_XLSX_SESSION_NOT_OPEN",
                "工作簿编辑会话未打开",
                false,
                false,
            )
        })?;

        let delta_patches: Vec<XlsxCellPatch> = if !redo {
            if ses.undo_cursor == 0 {
                return Ok(XlsxMutationResult {
                    session: ses.snapshot(),
                    idempotent_hit: true,
                    affected_cells: Vec::new(),
                });
            }
            ses.undo_cursor -= 1;
            ses.journal[ses.undo_cursor].inverse_patches.clone()
        } else {
            if ses.undo_cursor >= ses.journal.len() {
                return Ok(XlsxMutationResult {
                    session: ses.snapshot(),
                    idempotent_hit: true,
                    affected_cells: Vec::new(),
                });
            }
            let p = ses.journal[ses.undo_cursor].patches.clone();
            ses.undo_cursor += 1;
            p
        };

        ses.revision += 1;
        ses.rebuild_overlay();
        (
            ses.snapshot(),
            delta_patches,
            ses.overlay.clone(),
            ses.style_overrides.clone(),
        )
    };

    // 若包含纯样式变更（SetStyle），为避免前端刷新时将原格值覆盖为空，从磁盘基线按包围盒补齐真实值/公式
    let has_style_patch = delta_patches
        .iter()
        .any(|p| matches!(p.action, XlsxCellPatchOp::SetStyle { .. }));
    let mut disk_cells_by_key: HashMap<(String, u32, u32), XlsxCell> = HashMap::new();
    if has_style_patch {
        if let Ok(abs) = resolve_abs(ws_root, &rel) {
            if let Ok(bytes) = std::fs::read(&abs) {
                let mut bounds_by_sheet: HashMap<&str, (u32, u32, u32, u32)> = HashMap::new();
                for p in &delta_patches {
                    if matches!(p.action, XlsxCellPatchOp::SetStyle { .. }) {
                        let e = bounds_by_sheet
                            .entry(p.sheet_id.as_str())
                            .or_insert((p.row, p.row, p.col, p.col));
                        e.0 = e.0.min(p.row);
                        e.1 = e.1.max(p.row);
                        e.2 = e.2.min(p.col);
                        e.3 = e.3.max(p.col);
                    }
                }
                for (sid, (r0, r1, c0, c1)) in bounds_by_sheet {
                    if let Ok(range) = read_range_from_bytes(&bytes, sid, r0, r1, c0, c1, 20_000) {
                        for cell in range.cells {
                            disk_cells_by_key
                                .insert((sid.to_string(), cell.row, cell.col), cell);
                        }
                    }
                }
            }
        }
    }

    let affected = delta_patches
        .iter()
        .map(|p| {
            let cell_key = (p.sheet_id.clone(), p.row, p.col);
            let style = style_post
                .get(&cell_key)
                .copied()
                .or_else(|| overlay_post.get(&cell_key).and_then(|o| o.style_index))
                .or_else(|| disk_cells_by_key.get(&cell_key).and_then(|c| c.style_index));
            if let XlsxCellPatchOp::SetStyle { style_index } = p.action {
                let effective_style = style.or(Some(style_index));
                if let Some(ov) = overlay_post.get(&cell_key) {
                    action_to_affected(&p.sheet_id, p.row, p.col, effective_style, &ov.action)
                } else if let Some(dc) = disk_cells_by_key.get(&cell_key) {
                    XlsxAffectedCell {
                        sheet_id: p.sheet_id.clone(),
                        row: p.row,
                        col: p.col,
                        address: format_a1(p.row, p.col),
                        value: dc.value.clone(),
                        formula: dc.formula.clone(),
                        cache_state: dc.cache_state,
                        style_index: effective_style,
                    }
                } else {
                    XlsxAffectedCell {
                        sheet_id: p.sheet_id.clone(),
                        row: p.row,
                        col: p.col,
                        address: format_a1(p.row, p.col),
                        value: XlsxCellValue::Empty,
                        formula: None,
                        cache_state: None,
                        style_index: effective_style,
                    }
                }
            } else {
                action_to_affected(&p.sheet_id, p.row, p.col, style, &p.action)
            }
        })
        .collect();

    Ok(XlsxMutationResult {
        session: snapshot,
        idempotent_hit: false,
        affected_cells: affected,
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-305
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyWorkspaceRootAndOverrideFlag | out=XlsxSessionSaveResultPersistingFrozenJournal | effect=fs,memory | does_not=overwriteOriginalOrDropUnsavedEditsOnConflict
 */
/// 冻结当前会话版本增量并经 DOC + WS 原子落盘（支持活动标签保存与后台 Save All，BR-ED-DATA-011）。
pub fn save_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    allow_override: bool,
) -> Result<XlsxSessionSaveResult, IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (
        frozen_rev,
        expected_sha,
        source_rel,
        active_patches,
        appended_styles,
        merge_overrides,
        layout_overrides,
    ) = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        let ses = guard.get(&key).ok_or_else(|| {
            IpcError::new(
                "ED_XLSX_SESSION_NOT_OPEN",
                "工作簿编辑会话未打开",
                false,
                false,
            )
        })?;
        if !ses.is_dirty() {
            return Ok(XlsxSessionSaveResult {
                session: ses.snapshot(),
                saved: BinarySaved {
                    sha256: ses.disk_baseline_sha256.clone(),
                    baseline: 0,
                    already_committed: true,
                },
                report: None,
            });
        }
        let mut patches = Vec::new();
        for tx in &ses.journal[..ses.undo_cursor] {
            patches.extend(tx.patches.iter().cloned());
        }
        let extra_styles: Vec<XlsxStyleDef> = if ses.overview.styles.len() > ses.base_style_count {
            ses.overview.styles[ses.base_style_count..].to_vec()
        } else {
            Vec::new()
        };
        (
            ses.revision,
            ses.disk_baseline_sha256.clone(),
            ses.source_rel_path.clone(),
            patches,
            extra_styles,
            ses.merge_overrides.clone(),
            ses.layout_overrides.clone(),
        )
    };

    // 若用户撤销回起点但 revision 推进过，实际净变更为空：只需复核基线并清脏态
    let abs_target = resolve_abs(ws_root, &rel)?;
    let protected_src_abs = source_rel
        .as_deref()
        .and_then(|s| resolve_abs(ws_root, s).ok());
    let current_bytes = std::fs::read(&abs_target).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_READ_FAILED",
            &format!("读取目标工作簿失败: {e}"),
            true,
            false,
        )
    })?;
    let current_sha = sha256_hex(&current_bytes);
    if !allow_override && current_sha != expected_sha {
        return Err(IpcError::new(
            "WS_SAVE_CONFLICT",
            "工作簿已被外部程序修改，已保留本地编辑；请选择另存副本或放弃本地修改并重载",
            false,
            false,
        ));
    }

    let has_layout_override = layout_overrides.values().any(|l| !l.is_empty());
    let (saved, report, new_overview) = if active_patches.is_empty()
        && appended_styles.is_empty()
        && merge_overrides.is_empty()
        && !has_layout_override
    {
        let ov = inspect_workbook_bytes(&current_bytes)?;
        (
            BinarySaved {
                sha256: current_sha,
                baseline: crate::workspace::save::content_hash(&current_bytes),
                already_committed: true,
            },
            None,
            ov,
        )
    } else {
        let (patched_bytes, rep) = apply_workbook_edits_to_bytes(
            &current_bytes,
            &active_patches,
            &appended_styles,
            &merge_overrides,
            &layout_overrides,
        )?;
        let sv = save_atomic_checked(
            &abs_target,
            Some(&expected_sha),
            &patched_bytes,
            allow_override,
            protected_src_abs.as_deref(),
        )?;
        update_xlsx_baseline(ws_root, &rel, &sv.sha256)?;
        let ov = inspect_workbook_bytes(&patched_bytes)?;
        (sv, Some(rep), ov)
    };

    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_SESSION_NOT_OPEN",
            "工作簿编辑会话已关闭",
            false,
            false,
        )
    })?;
    ses.disk_baseline_sha256 = saved.sha256.clone();
    ses.base_style_count = new_overview.styles.len();
    ses.base_merges = new_overview
        .sheets
        .iter()
        .map(|s| (s.sheet_id.clone(), s.merges.clone()))
        .collect();
    ses.overview = new_overview;
    ses.merge_overrides.clear();
    ses.layout_overrides.clear();
    // 若保存期间没有新的并发提交，则标记已持久化；若有并发新提交则保留剩余脏态
    if ses.revision == frozen_rev {
        ses.persisted_revision = frozen_rev;
    }

    Ok(XlsxSessionSaveResult {
        session: ses.snapshot(),
        saved,
        report,
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyRangeAndStylePatch | out=XlsxMutationResultWithUpdatedStylesAndUndoJournal | effect=memory | does_not=writeDiskBeforeExplicitSave
 */
/// 对矩形选区增量应用样式补丁（支持加粗/斜体/下划线/删除线/字体/字号/颜色/填充/边框/对齐/换行/数字格式），
/// 自动去重写入会话样式表并记入撤销栈，一步 `⌘Z` 原子还原。
#[allow(clippy::too_many_arguments)]
pub fn commit_style_patch(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    request_id: &str,
    base_revision: u64,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    patch: XlsxStylePatch,
) -> Result<XlsxMutationResult, IpcError> {
    let r0 = start_row.min(end_row);
    let r1 = start_row.max(end_row);
    let c0 = start_col.min(end_col);
    let c1 = start_col.max(end_col);
    let cell_count = ((r1 - r0 + 1) as usize).saturating_mul((c1 - c0 + 1) as usize);
    if cell_count == 0 || cell_count > 5_000 {
        return Err(IpcError::new(
            "ED_XLSX_STYLE_RANGE_LIMIT",
            "单次样式更新区域需在 1 至 5,000 格范围内",
            false,
            false,
        ));
    }

    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    let abs = resolve_abs(ws_root, &rel)?;
    let bytes = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "DOC_XLSX_READ_FAILED",
            &format!("读取工作簿文件失败: {e}"),
            true,
            false,
        )
    })?;
    let base_range = read_range_from_bytes(&bytes, sheet_id, r0, r1, c0, c1, cell_count.max(5_000))?;
    let disk_cells: HashMap<(u32, u32), XlsxCell> = base_range
        .cells
        .into_iter()
        .map(|c| ((c.row, c.col), c))
        .collect();

    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_SESSION_NOT_OPEN",
            "工作簿编辑会话未打开",
            false,
            false,
        )
    })?;

    if ses.revision != base_revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            &format!("会话版本已推进（当前 {}，请求基线 {}），请刷新后重试", ses.revision, base_revision),
            true,
            false,
        ));
    }

    let meta = ses
        .overview
        .sheets
        .iter()
        .find(|s| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    if meta.protected {
        return Err(IpcError::new(
            "DOC_XLSX_SHEET_PROTECTED",
            &format!("工作表「{}」处于保护状态，拒绝修改样式", meta.name),
            false,
            false,
        ));
    }

    let mut forward_patches = Vec::with_capacity(cell_count);
    let mut inverse_patches = Vec::with_capacity(cell_count);
    let mut affected = Vec::with_capacity(cell_count);

    for r in r0..=r1 {
        for c in c0..=c1 {
            let coord = (sheet_id.to_string(), r, c);
            let prev_si = ses
                .style_overrides
                .get(&coord)
                .copied()
                .or_else(|| ses.overlay.get(&coord).and_then(|o| o.style_index))
                .or_else(|| disk_cells.get(&(r, c)).and_then(|cell| cell.style_index))
                .unwrap_or(0);
            let base_style = ses
                .overview
                .styles
                .get(prev_si as usize)
                .cloned()
                .unwrap_or_default();
            let merged_style = apply_style_patch(&base_style, &patch);
            let next_si = resolve_or_insert_style(&mut ses.overview.styles, merged_style);

            forward_patches.push(XlsxCellPatch {
                sheet_id: sheet_id.to_string(),
                row: r,
                col: c,
                action: XlsxCellPatchOp::SetStyle {
                    style_index: next_si,
                },
            });
            inverse_patches.push(XlsxCellPatch {
                sheet_id: sheet_id.to_string(),
                row: r,
                col: c,
                action: XlsxCellPatchOp::SetStyle {
                    style_index: prev_si,
                },
            });

            ses.style_overrides.insert(coord.clone(), next_si);
            if let Some(ov) = ses.overlay.get_mut(&coord) {
                ov.style_index = Some(next_si);
            }

            let cur_val = if let Some(ov) = ses.overlay.get(&coord) {
                action_to_affected(sheet_id, r, c, Some(next_si), &ov.action)
            } else if let Some(dc) = disk_cells.get(&(r, c)) {
                XlsxAffectedCell {
                    sheet_id: sheet_id.to_string(),
                    row: r,
                    col: c,
                    address: format_a1(r, c),
                    value: dc.value.clone(),
                    formula: dc.formula.clone(),
                    cache_state: dc.cache_state,
                    style_index: Some(next_si),
                }
            } else {
                XlsxAffectedCell {
                    sheet_id: sheet_id.to_string(),
                    row: r,
                    col: c,
                    address: format_a1(r, c),
                    value: XlsxCellValue::Empty,
                    formula: None,
                    cache_state: None,
                    style_index: Some(next_si),
                }
            };
            affected.push(cur_val);
        }
    }

    if ses.undo_cursor < ses.journal.len() {
        ses.journal.truncate(ses.undo_cursor);
    }
    ses.revision += 1;
    let next_rev = ses.revision;
    ses.journal.push(XlsxTransaction {
        tx_id: format!("tx-style-{}", uuid::Uuid::new_v4()),
        request_id: request_id.to_string(),
        source: "manual".to_string(),
        base_revision,
        resulting_revision: next_rev,
        patches: forward_patches,
        inverse_patches,
        merge_delta: None,
    });
    ses.undo_cursor = ses.journal.len();

    Ok(XlsxMutationResult {
        session: ses.snapshot(),
        idempotent_hit: false,
        affected_cells: affected,
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-307
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyRangeAndMergeFlag | out=XlsxSessionSnapshotWithUpdatedMerges | effect=memory | does_not=writeDiskBeforeExplicitSave
 */
/// 将语义 `XlsxStylePatch` 相对于目标单元格当前样式解析为会话样式索引（供 Agent 语义样式提案使用，不推进 revision）。
pub fn resolve_style_index_for_patch(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    row: u32,
    col: u32,
    patch: &XlsxStylePatch,
) -> Result<u32, IpcError> {
    let _ = open_or_get_session(ws_root, workspace_id, rel_path, false)?;
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel);
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
    })?;
    let prev_si = ses
        .style_overrides
        .get(&(sheet_id.to_string(), row, col))
        .copied()
        .or_else(|| {
            ses.overlay
                .get(&(sheet_id.to_string(), row, col))
                .and_then(|o| o.style_index)
        })
        .unwrap_or(0);
    let base = ses
        .overview
        .styles
        .get(prev_si as usize)
        .cloned()
        .unwrap_or_default();
    let merged = apply_style_patch(&base, patch);
    Ok(resolve_or_insert_style(&mut ses.overview.styles, merged))
}

/// 合并或取消合并矩形选区（自动更新工作表 `<mergeCells>` 覆盖层并推进会话 revision，显式保存落盘）。
#[allow(clippy::too_many_arguments)]
pub fn commit_merge_cells(
    workspace_id: &str,
    rel_path: &str,
    base_revision: u64,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    merge: bool,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let r0 = start_row.min(end_row);
    let r1 = start_row.max(end_row);
    let c0 = start_col.min(end_col);
    let c1 = start_col.max(end_col);

    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel);
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_SESSION_NOT_OPEN",
            "工作簿编辑会话未打开",
            false,
            false,
        )
    })?;
    if ses.revision != base_revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "会话版本已推进，请重试合并操作",
            true,
            false,
        ));
    }

    let sheet = ses
        .overview
        .sheets
        .iter_mut()
        .find(|s| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    if sheet.protected {
        return Err(IpcError::new(
            "DOC_XLSX_SHEET_PROTECTED",
            &format!("工作表「{}」处于保护状态，拒绝修改合并区域", sheet.name),
            false,
            false,
        ));
    }

    let before_merges = sheet.merges.clone();
    // 先移除与目标矩形重叠的既有合并区
    sheet.merges.retain(|m| {
        m.end_row < r0 || m.start_row > r1 || m.end_col < c0 || m.start_col > c1
    });
    if merge && (r1 > r0 || c1 > c0) {
        let ref_a1 = format!("{}:{}", format_a1(r0, c0), format_a1(r1, c1));
        sheet.merges.push(XlsxMergeRange {
            start_row: r0,
            start_col: c0,
            end_row: r1,
            end_col: c1,
            ref_a1,
        });
    }
    let part_path = sheet.part_path.clone();
    let updated_merges = sheet.merges.clone();
    if ses.undo_cursor < ses.journal.len() {
        ses.journal.truncate(ses.undo_cursor);
    }
    ses.revision += 1;
    let next_rev = ses.revision;
    ses.journal.push(XlsxTransaction {
        tx_id: format!("tx-merge-{}", uuid::Uuid::new_v4()),
        request_id: format!("merge-{next_rev}"),
        source: "manual".to_string(),
        base_revision,
        resulting_revision: next_rev,
        patches: Vec::new(),
        inverse_patches: Vec::new(),
        merge_delta: Some(XlsxMergeDelta {
            sheet_id: sheet_id.to_string(),
            part_path: part_path.clone(),
            before_merges,
            after_merges: updated_merges.clone(),
        }),
    });
    ses.undo_cursor = ses.journal.len();
    ses.merge_overrides.insert(part_path, updated_merges);

    Ok(ses.snapshot())
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-308
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetLayoutOverrides | out=XlsxSessionSnapshotWithPersistedLayoutState | effect=memory | does_not=writeDiskBeforeExplicitSave
 */
/// 更新工作表列宽、行高、冻结窗格、隐藏行列、标签颜色、自动筛选或数据验证（写入会话内存增量覆盖层并标脏，显式 `⌘S` 时写回 `sheetN.xml`）。
#[allow(clippy::too_many_arguments)]
pub fn commit_layout_update(
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    col_widths: HashMap<u32, f64>,
    row_heights: HashMap<u32, f64>,
    freeze_row: Option<u32>,
    freeze_col: Option<u32>,
    hidden_rows: Option<Vec<u32>>,
    hidden_cols: Option<Vec<u32>>,
    tab_color: Option<Option<String>>,
    auto_filter_ref: Option<Option<String>>,
    data_validations: Option<Vec<crate::doc::xlsx_styles::XlsxDataValidationDef>>,
    conditional_formats: Option<Vec<crate::doc::xlsx_styles::XlsxConditionalFormatDef>>,
    charts: Option<Vec<crate::doc::xlsx_styles::XlsxChartDef>>,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel);
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new(
            "ED_XLSX_SESSION_NOT_OPEN",
            "工作簿编辑会话未打开",
            false,
            false,
        )
    })?;
    let sheet = ses
        .overview
        .sheets
        .iter_mut()
        .find(|s| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;

    let part_path = sheet.part_path.clone();
    let mut changed = false;
    let entry = ses.layout_overrides.entry(part_path).or_default();

    for (col, w) in col_widths {
        if w > 0.0 && w.is_finite() {
            sheet.col_widths.insert(col, w);
            entry.col_widths.insert(col, w);
            changed = true;
        }
    }
    for (row, ht) in row_heights {
        if ht > 0.0 && ht.is_finite() {
            sheet.row_heights.insert(row, ht);
            entry.row_heights.insert(row, ht);
            changed = true;
        }
    }
    if let Some(fr) = freeze_row {
        sheet.freeze_row = fr;
        entry.freeze_row = Some(fr);
        changed = true;
    }
    if let Some(fc) = freeze_col {
        sheet.freeze_col = fc;
        entry.freeze_col = Some(fc);
        changed = true;
    }
    if let Some(hr) = hidden_rows {
        sheet.hidden_rows = hr.clone();
        entry.hidden_rows = Some(hr);
        changed = true;
    }
    if let Some(hc) = hidden_cols {
        sheet.hidden_cols = hc.clone();
        entry.hidden_cols = Some(hc);
        changed = true;
    }
    if let Some(tc) = tab_color {
        sheet.tab_color = tc.clone();
        entry.tab_color = Some(tc);
        changed = true;
    }
    if let Some(af) = auto_filter_ref {
        sheet.auto_filter_ref = af.clone();
        entry.auto_filter_ref = Some(af);
        changed = true;
    }
    if let Some(dvs) = data_validations {
        sheet.data_validations = dvs.clone();
        entry.data_validations = Some(dvs);
        changed = true;
    }
    if let Some(cfs) = conditional_formats {
        sheet.conditional_formats = cfs.clone();
        entry.conditional_formats = Some(cfs);
        changed = true;
    }
    if let Some(chs) = charts {
        sheet.charts = chs.clone();
        entry.charts = Some(chs);
        changed = true;
    }

    if changed {
        ses.revision += 1;
    }
    Ok(ses.snapshot())
}

/// 在工作簿中新增/重命名/删除工作表（先保存当前未落盘增量，再经 DOC 原子结构写回并刷新会话快照）。
fn mutate_sheet_structure<F>(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    op: F,
) -> Result<XlsxSessionSnapshot, IpcError>
where
    F: FnOnce(&[u8]) -> Result<Vec<u8>, IpcError>,
{
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    // 若当前会话存在未保存增量，先安全落盘避免丢失
    let is_dirty = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        guard.get(&key).map(|s| s.is_dirty()).unwrap_or(false)
    };
    if is_dirty {
        let _ = save_session(ws_root, workspace_id, &rel, false)?;
    }
    let (expected_sha, source_rel) = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        let ses = guard.get(&key).ok_or_else(|| {
            IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
        })?;
        (ses.disk_baseline_sha256.clone(), ses.source_rel_path.clone())
    };
    let abs_target = resolve_abs(ws_root, &rel)?;
    let protected_src_abs = source_rel
        .as_deref()
        .and_then(|s| resolve_abs(ws_root, s).ok());
    let current_bytes = std::fs::read(&abs_target).map_err(|e| {
        IpcError::new("DOC_XLSX_READ_FAILED", &format!("读取工作簿失败: {e}"), true, false)
    })?;
    let next_bytes = op(&current_bytes)?;
    let saved = save_atomic_checked(
        &abs_target,
        Some(&expected_sha),
        &next_bytes,
        false,
        protected_src_abs.as_deref(),
    )?;
    update_xlsx_baseline(ws_root, &rel, &saved.sha256)?;
    let new_overview = inspect_workbook_bytes(&next_bytes)?;

    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话已关闭", false, false)
    })?;
    ses.disk_baseline_sha256 = saved.sha256;
    ses.base_style_count = new_overview.styles.len();
    ses.base_merges = new_overview
        .sheets
        .iter()
        .map(|s| (s.sheet_id.clone(), s.merges.clone()))
        .collect();
    ses.overview = new_overview;
    ses.journal.clear();
    ses.undo_cursor = 0;
    ses.overlay.clear();
    ses.style_overrides.clear();
    ses.merge_overrides.clear();
    ses.layout_overrides.clear();
    ses.revision += 1;
    ses.persisted_revision = ses.revision;
    Ok(ses.snapshot())
}

pub fn add_sheet_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_name: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        let (out, _) = crate::doc::native_xlsx::add_sheet_to_bytes(bytes, sheet_name)?;
        Ok(out)
    })
}

pub fn rename_sheet_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    new_name: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        crate::doc::native_xlsx::rename_sheet_in_bytes(bytes, sheet_id, new_name)
    })
}

pub fn delete_sheet_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        crate::doc::native_xlsx::delete_sheet_from_bytes(bytes, sheet_id)
    })
}

pub fn duplicate_sheet_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    source_sheet_id: &str,
    new_name: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        let (out, _) = crate::doc::native_xlsx::duplicate_sheet_in_bytes(
            bytes,
            source_sheet_id,
            new_name,
        )?;
        Ok(out)
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-309
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetIdRowOrColInsertDeleteDelta | out=XlsxSessionSnapshotWithShiftedCellsAndFormulas | effect=fs,memory | does_not=modifyReadOnlyOriginal
 */
/// 在工作表中插入或删除行/列（`delta > 0` 插入，`delta < 0` 删除），自动移位单元格、公式引用与合并区。
pub fn mutate_grid_structure_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    is_row: bool,
    at_index: u32,
    delta: i32,
) -> Result<XlsxSessionSnapshot, IpcError> {
    mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        crate::doc::native_xlsx::mutate_rows_or_cols_in_bytes(bytes, sheet_id, is_row, at_index, delta)
    })
}

/// 关闭并移除工作簿内存会话（重开时将分配新世代）。
pub fn close_session(workspace_id: &str, rel_path: &str) -> Result<bool, IpcError> {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    Ok(guard.remove(&key).is_some())
}

/// 查询当前已打开的工作簿会话快照（若未打开返回 `None`）。
pub fn get_session_snapshot(
    workspace_id: &str,
    rel_path: &str,
) -> Result<Option<XlsxSessionSnapshot>, IpcError> {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    Ok(guard.get(&key).map(XlsxSession::snapshot))
}

/// W4/W5 隔离试算：在独立内存副本上校验并应用 `patches`，执行 W4 公式求值并返回前后样本；
/// 绝不修改活动会话或磁盘文件，任一项非法即整批拒绝。
pub fn dry_run_patches(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    patches: &[XlsxCellPatch],
) -> Result<XlsxDryRunResult, IpcError> {
    if patches.is_empty() {
        return Err(IpcError::new(
            "ED_XLSX_EMPTY_TX",
            "提案补丁列表不能为空",
            false,
            false,
        ));
    }
    let rel = normalize_rel(rel_path);
    // 若尚未打开会话，先以受控方式打开（仍严格核验可编辑产物身份，拒绝只读原件）
    let snap = open_or_get_session(ws_root, workspace_id, &rel, false)?;

    let sheet_map: HashMap<&str, &crate::doc::native_xlsx::XlsxSheetMeta> = snap
        .overview
        .sheets
        .iter()
        .map(|s| (s.sheet_id.as_str(), s))
        .collect();

    let first_sheet_id = patches[0].sheet_id.clone();
    let mut min_r = u32::MAX;
    let mut max_r = 0u32;
    let mut min_c = u32::MAX;
    let mut max_c = 0u32;

    for p in patches {
        if p.sheet_id != first_sheet_id {
            return Err(IpcError::new(
                "ED_XLSX_MULTI_SHEET_BATCH_UNSUPPORTED",
                "首版单次代理提案仅支持限定在单一工作表内",
                false,
                false,
            ));
        }
        if p.row >= MAX_XLSX_ROWS || p.col >= MAX_XLSX_COLS {
            return Err(IpcError::new(
                "DOC_XLSX_COORD_OUT_OF_BOUNDS",
                &format!("单元格坐标越界: row={}, col={}", p.row, p.col),
                false,
                false,
            ));
        }
        if let XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Number(n),
        } = &p.action
        {
            if !n.is_finite() {
                return Err(IpcError::new(
                    "DOC_XLSX_NON_FINITE_NUMBER",
                    "单元格数值必须为有限实数",
                    false,
                    false,
                ));
            }
        }
        let meta = sheet_map.get(p.sheet_id.as_str()).ok_or_else(|| {
            IpcError::new(
                "DOC_XLSX_SHEET_NOT_FOUND",
                &format!("未找到 sheetId={} 的工作表", p.sheet_id),
                false,
                false,
            )
        })?;
        if meta.protected {
            return Err(IpcError::new(
                "DOC_XLSX_SHEET_PROTECTED",
                &format!("工作表「{}」处于保护状态，拒绝写入", meta.name),
                false,
                false,
            ));
        }
        if let Some(m) = meta.merges.iter().find(|m| m.contains_non_anchor(p.row, p.col)) {
            return Err(IpcError::new(
                "DOC_XLSX_MERGE_NON_ANCHOR",
                &format!(
                    "单元格 {} 位于合并区域 {} 的非锚格，不能直接写入",
                    format_a1(p.row, p.col),
                    m.ref_a1
                ),
                false,
                false,
            ));
        }
        min_r = min_r.min(p.row);
        max_r = max_r.max(p.row);
        min_c = min_c.min(p.col);
        max_c = max_c.max(p.col);
    }

    let sheet_meta = sheet_map[first_sheet_id.as_str()];
    let read_max_r = max_r.max(sheet_meta.row_count).min(5000);
    let read_max_c = max_c.max(sheet_meta.col_count).min(256);
    let (current_range, cur_rev) = read_range_with_session(
        ws_root,
        workspace_id,
        &rel,
        &first_sheet_id,
        0,
        read_max_r,
        0,
        read_max_c,
        50_000,
    )?;

    let before_map: HashMap<(u32, u32), XlsxCell> = current_range
        .cells
        .into_iter()
        .map(|c| ((c.row, c.col), c))
        .collect();
    let mut after_map = before_map.clone();

    for p in patches {
        let prev_style = after_map.get(&(p.row, p.col)).and_then(|c| c.style_index);
        let aff = action_to_affected(&p.sheet_id, p.row, p.col, prev_style, &p.action);
        after_map.insert(
            (p.row, p.col),
            XlsxCell {
                row: aff.row,
                col: aff.col,
                address: aff.address,
                value: aff.value,
                formula: aff.formula,
                cache_state: aff.cache_state,
                style_index: aff.style_index,
            },
        );
    }

    // 在隔离副本上执行 W4 确定性公式求值，回读可信结果（如 D7 = B7*C7 -> 30）
    crate::doc::xlsx_formula::evaluate_sheet_cells(&mut after_map);

    let mut samples = Vec::with_capacity(patches.len().min(20));
    for p in patches.iter().take(20) {
        let before = before_map.get(&(p.row, p.col));
        let after = after_map.get(&(p.row, p.col));
        samples.push(XlsxDryRunSample {
            sheet_id: p.sheet_id.clone(),
            row: p.row,
            col: p.col,
            address: format_a1(p.row, p.col),
            before_value: before
                .map(|c| c.value.clone())
                .unwrap_or(XlsxCellValue::Empty),
            before_formula: before.and_then(|c| c.formula.clone()),
            after_value: after
                .map(|c| c.value.clone())
                .unwrap_or(XlsxCellValue::Empty),
            after_formula: after.and_then(|c| c.formula.clone()),
            after_cache_state: after.and_then(|c| c.cache_state),
        });
    }

    let target_range_a1 = if min_r == max_r && min_c == max_c {
        format_a1(min_r, min_c)
    } else {
        format!("{}:{}", format_a1(min_r, min_c), format_a1(max_r, max_c))
    };

    Ok(XlsxDryRunResult {
        session_id: snap.session_id,
        generation: snap.generation,
        base_revision: cur_rev,
        sheet_id: first_sheet_id,
        sheet_name: sheet_meta.name.clone(),
        target_range_a1,
        affected_count: patches.len(),
        samples,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::native_xlsx::create_blank_xlsx_bytes;
    use crate::workspace::listing::register_editable_xlsx;

    // covers: BR-ED-DATA-011
    #[test]
    fn session_journal_supports_rect_paste_single_undo_overlay_read_and_save_conflict() {
        let dir = std::env::temp_dir().join(format!("binder_ed_xlsx_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("报价单")).unwrap();
        let sha0 = sha256_hex(&blank);
        std::fs::write(dir.join("quote.draft.xlsx"), &blank).unwrap();
        register_editable_xlsx(&dir, "quote.draft.xlsx", "copy", None, &sha0).unwrap();

        let snap = open_or_get_session(&dir, &ws_id, "quote.draft.xlsx", false).unwrap();
        assert_eq!(snap.revision, 0);
        assert!(!snap.dirty);

        // 1. 一次提交写入 A1="00123"（模拟 IME 确认）
        let m1 = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("00123".into()),
                },
            }],
        )
        .unwrap();
        assert_eq!(m1.session.revision, 1);
        assert!(m1.session.dirty);

        // 同 requestId + 同载荷幂等命中，不重复推进 revision
        let m1_dup = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("00123".into()),
                },
            }],
        )
        .unwrap();
        assert!(m1_dup.idempotent_hit);
        assert_eq!(m1_dup.session.revision, 1);

        // 2. 一次矩形粘贴（B2:C3 共 4 格）仅记账一次事务
        let m2 = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-paste",
            1,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("甲".into()),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 2,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("乙".into()),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 2,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(3.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 2,
                    col: 2,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
            ],
        )
        .unwrap();
        assert_eq!(m2.session.revision, 2);

        // 3. 范围读取可立即看到未保存手工输入，且不推进 revision
        let (rg, rev_after_read) =
            read_range_with_session(&dir, &ws_id, "quote.draft.xlsx", "1", 0, 3, 0, 3, 100)
                .unwrap();
        assert_eq!(rev_after_read, 2);
        assert_eq!(rg.cells.len(), 5);

        // 4. 一次撤销整块恢复 B2:C3，保留 A1="00123"
        let u1 = step_history(&dir, &ws_id, "quote.draft.xlsx", false).unwrap();
        assert_eq!(u1.affected_cells.len(), 4);
        let (rg_after_undo, _) =
            read_range_with_session(&dir, &ws_id, "quote.draft.xlsx", "1", 0, 3, 0, 3, 100)
                .unwrap();
        assert_eq!(rg_after_undo.cells.len(), 1);
        assert_eq!(rg_after_undo.cells[0].address, "A1");

        // 5. 重做恢复 4 格并原子保存
        let r1 = step_history(&dir, &ws_id, "quote.draft.xlsx", true).unwrap();
        assert_eq!(r1.affected_cells.len(), 4);
        let saved = save_session(&dir, &ws_id, "quote.draft.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        // 6. 外部修改后再提交编辑并保存：必须报 WS_SAVE_CONFLICT 且保留会话 dirty
        std::fs::write(dir.join("quote.draft.xlsx"), &blank).unwrap();
        let m3 = commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "req-3",
            saved.session.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Bool(true),
                },
            }],
        )
        .unwrap();
        assert!(m3.session.dirty);
        let conflict = save_session(&dir, &ws_id, "quote.draft.xlsx", false).unwrap_err();
        assert_eq!(conflict.code, "WS_SAVE_CONFLICT");

        assert!(close_session(&ws_id, "quote.draft.xlsx").unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn style_patch_and_merge_cells_persist_to_styles_xml_and_reload_cleanly() {
        let root = std::env::temp_dir().join(format!("binder_xlsx_m3_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let bytes = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("报价表")).unwrap();
        let sha = sha256_hex(&bytes);
        std::fs::write(root.join("m3.xlsx"), &bytes).unwrap();
        crate::workspace::listing::register_editable_xlsx(&root, "m3.xlsx", "created", None, &sha)
            .unwrap();

        let ws_id = "ws-m3";
        let s0 = open_or_get_session(&root, ws_id, "m3.xlsx", true).unwrap();
        let m1 = commit_transaction(
            &root,
            ws_id,
            "m3.xlsx",
            "req-val",
            s0.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1234.5),
                },
            }],
        )
        .unwrap();

        let m2 = commit_style_patch(
            &root,
            ws_id,
            "m3.xlsx",
            "req-style",
            m1.session.revision,
            "1",
            0,
            0,
            0,
            0,
            XlsxStylePatch {
                bold: Some(true),
                underline: Some(true),
                bg_color: Some(Some("#F8F5EC".into())),
                border_bottom: Some(true),
                num_fmt: Some(Some("¥#,##0.00".into())),
                ..Default::default()
            },
        )
        .unwrap();
        let new_si = m2.affected_cells[0].style_index.unwrap();
        assert!(new_si >= 1);
        assert!(m2.session.overview.styles[new_si as usize].bold);
        assert!(m2.session.overview.styles[new_si as usize].underline);

        let s3 = commit_merge_cells(ws_id, "m3.xlsx", m2.session.revision, "1", 0, 0, 0, 2, true)
            .unwrap();
        assert_eq!(s3.overview.sheets[0].merges.len(), 1);
        assert_eq!(s3.overview.sheets[0].merges[0].ref_a1, "A1:C1");

        let saved = save_session(&root, ws_id, "m3.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        // 强制重载磁盘文件验证 styles.xml 与 mergeCells 完整持久且通过 ECMA-376 校验
        let reloaded = open_or_get_session(&root, ws_id, "m3.xlsx", true).unwrap();
        assert_eq!(reloaded.overview.sheets[0].merges.len(), 1);
        assert_eq!(reloaded.overview.sheets[0].merges[0].ref_a1, "A1:C1");
        let (range, _) =
            read_range_with_session(&root, ws_id, "m3.xlsx", "1", 0, 2, 0, 2, 100).unwrap();
        let a1 = range.cells.iter().find(|c| c.row == 0 && c.col == 0).unwrap();
        let st = &reloaded.overview.styles[a1.style_index.unwrap() as usize];
        assert!(st.bold && st.underline && st.border_bottom);
        assert_eq!(st.bg_color.as_deref(), Some("#F8F5EC"));
        assert_eq!(st.num_fmt.as_deref(), Some("¥#,##0.00"));

        let _ = close_session(ws_id, "m3.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn s1_fixes_cross_viewport_formula_style_undo_merge_undo_and_layout_persistence() {
        let root = std::env::temp_dir().join(format!("binder-xlsx-s1-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let target = root.join("s1.xlsx");
        std::fs::write(&target, &blank).unwrap();
        let ws_id = "ws-s1-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "s1.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();

        let s0 = open_or_get_session(&root, ws_id, "s1.xlsx", true).unwrap();

        // 1. 跨视口公式求值：A1=100，A250==SUM(A1:A1)+50；仅读取第 200..260 行视口必须算得 150.0
        let m1 = commit_transaction(
            &root,
            ws_id,
            "s1.xlsx",
            "s1-req-1",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(100.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 249,
                    col: 0,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=SUM(A1:A1)+50".into(),
                    },
                },
            ],
        )
        .unwrap();
        let (deep_range, _) =
            read_range_with_session(&root, ws_id, "s1.xlsx", "1", 200, 260, 0, 5, 1000).unwrap();
        let a250 = deep_range
            .cells
            .iter()
            .find(|c| c.row == 249 && c.col == 0)
            .expect("A250 should exist in deep viewport");
        assert_eq!(a250.value, XlsxCellValue::Number(150.0));

        // 2. 样式撤销必须保留单元格原值（不再把 A1 覆盖为 Empty）
        let _m2 = commit_style_patch(
            &root,
            ws_id,
            "s1.xlsx",
            "s1-style-1",
            m1.session.revision,
            "1",
            0,
            0,
            0,
            0,
            XlsxStylePatch {
                bold: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let undo_style = step_history(&root, ws_id, "s1.xlsx", false).unwrap();
        assert_eq!(undo_style.affected_cells.len(), 1);
        assert_eq!(
            undo_style.affected_cells[0].value,
            XlsxCellValue::Number(100.0)
        );

        // 3. 合并单元格支持一步撤销与重做
        let s_merge = commit_merge_cells(
            ws_id,
            "s1.xlsx",
            undo_style.session.revision,
            "1",
            0,
            1,
            0,
            1,
            true,
        )
        .unwrap();
        assert_eq!(s_merge.overview.sheets[0].merges.len(), 1);
        let undo_merge = step_history(&root, ws_id, "s1.xlsx", false).unwrap();
        assert!(undo_merge.session.overview.sheets[0].merges.is_empty());
        let redo_merge = step_history(&root, ws_id, "s1.xlsx", true).unwrap();
        assert_eq!(redo_merge.session.overview.sheets[0].merges.len(), 1);

        // 4. 列宽、行高、冻结窗格持久化到 OOXML 并经重载还原
        let mut cw = HashMap::new();
        cw.insert(0u32, 24.5);
        let mut rh = HashMap::new();
        rh.insert(0u32, 32.0);
        let s_layout = commit_layout_update(
            ws_id,
            "s1.xlsx",
            "1",
            cw,
            rh,
            Some(1),
            Some(2),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        assert!(s_layout.dirty);
        assert_eq!(s_layout.overview.sheets[0].freeze_row, 1);
        assert_eq!(s_layout.overview.sheets[0].freeze_col, 2);

        let saved = save_session(&root, ws_id, "s1.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        let reloaded = open_or_get_session(&root, ws_id, "s1.xlsx", true).unwrap();
        let sh = &reloaded.overview.sheets[0];
        assert_eq!(sh.freeze_row, 1);
        assert_eq!(sh.freeze_col, 2);
        assert_eq!(sh.col_widths.get(&0).copied(), Some(24.5));
        assert_eq!(sh.row_heights.get(&0).copied(), Some(32.0));
        assert_eq!(sh.merges.len(), 1);

        let _ = close_session(ws_id, "s1.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn s2_borders_13_styles_and_insert_delete_row_col_with_formula_shift() {
        let root = std::env::temp_dir().join(format!("binder-xlsx-s2-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(root.join("s2.xlsx"), &blank).unwrap();
        let ws_id = "ws-s2-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "s2.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();

        let s0 = open_or_get_session(&root, ws_id, "s2.xlsx", true).unwrap();
        let m1 = commit_transaction(
            &root,
            ws_id,
            "s2.xlsx",
            "s2-req-1",
            s0.revision,
            "manual",
            vec![
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(25.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 2,
                    col: 0,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=SUM(A1:A2)".into(),
                    },
                },
            ],
        )
        .unwrap();

        // 1. 13 种 OOXML 边框线型 + 边框颜色 + 缩进写回 styles.xml
        let _m_style = commit_style_patch(
            &root,
            ws_id,
            "s2.xlsx",
            "s2-style-1",
            m1.session.revision,
            "1",
            2,
            2,
            0,
            0,
            XlsxStylePatch {
                border_top_style: Some(Some("thin".into())),
                border_bottom_style: Some(Some("double".into())),
                border_color: Some(Some("#C24A2A".into())),
                indent: Some(Some(2)),
                ..Default::default()
            },
        )
        .unwrap();
        save_session(&root, ws_id, "s2.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&root, ws_id, "s2.xlsx", true).unwrap();
        let (rg0, _) = read_range_with_session(&root, ws_id, "s2.xlsx", "1", 0, 5, 0, 2, 100).unwrap();
        let a3 = rg0.cells.iter().find(|c| c.row == 2 && c.col == 0).unwrap();
        let st = &reloaded.overview.styles[a3.style_index.unwrap() as usize];
        assert_eq!(st.border_top_style.as_deref(), Some("thin"));
        assert_eq!(st.border_bottom_style.as_deref(), Some("double"));
        assert_eq!(st.border_color.as_deref(), Some("#C24A2A"));
        assert_eq!(st.indent, Some(2));

        // 2. 在第 1 行（row 0）上方插入 1 行：原 A1:A3 下移至 A2:A4，且公式自动移位为 SUM(A2:A3) 并算得 35.0
        let _s_ins = mutate_grid_structure_in_session(&root, ws_id, "s2.xlsx", "1", true, 0, 1).unwrap();
        let (rg1, _) = read_range_with_session(&root, ws_id, "s2.xlsx", "1", 0, 5, 0, 2, 100).unwrap();
        let a4 = rg1.cells.iter().find(|c| c.row == 3 && c.col == 0).unwrap();
        assert_eq!(a4.formula.as_deref(), Some("SUM(A2:A3)"));
        assert_eq!(a4.value, XlsxCellValue::Number(35.0));

        let _ = close_session(ws_id, "s2.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011
    // covers: BR-DOC-DATA-004
    #[test]
    fn s4_hidden_rows_cols_tab_color_autofilter_datavalidation_and_duplicate_sheet() {
        let root = std::env::temp_dir().join(format!("binder-xlsx-s4-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("主表")).unwrap();
        std::fs::write(root.join("s4.xlsx"), &blank).unwrap();
        let ws_id = "ws-s4-test";
        crate::workspace::listing::register_editable_xlsx(
            &root,
            "s4.xlsx",
            "created",
            None,
            &sha256_hex(&blank),
        )
        .unwrap();

        let _ = open_or_get_session(&root, ws_id, "s4.xlsx", true).unwrap();
        let _ = commit_layout_update(
            ws_id,
            "s4.xlsx",
            "1",
            HashMap::new(),
            HashMap::new(),
            Some(1),
            Some(0),
            Some(vec![2, 4]),
            Some(vec![1]),
            Some(Some("#C24A2A".into())),
            Some(Some("A1:D10".into())),
            Some(vec![crate::doc::xlsx_styles::XlsxDataValidationDef {
                sqref: "C2:C10".into(),
                options: vec!["进行中".into(), "已完成".into()],
            }]),
            Some(vec![crate::doc::xlsx_styles::XlsxConditionalFormatDef {
                sqref: "D2:D10".into(),
                kind: "data_bar".into(),
                color: Some("#C24A2A".into()),
                low_color: None,
                mid_color: None,
                high_color: None,
                threshold: None,
                bg_color: None,
                text_color: None,
            }]),
            Some(vec![crate::doc::xlsx_styles::XlsxChartDef {
                id: "chart-rt-1".into(),
                kind: "bar".into(),
                title: "季度营收对比".into(),
                range_ref: "A1:D5".into(),
                x: 120.0,
                y: 64.0,
                width: 380.0,
                height: 240.0,
                show_legend: true,
                show_data_labels: true,
                show_gridlines: true,
                transpose: false,
                palette_idx: 2,
            }]),
        )
        .unwrap();
        save_session(&root, ws_id, "s4.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&root, ws_id, "s4.xlsx", true).unwrap();
        let sh = &reloaded.overview.sheets[0];
        assert_eq!(sh.hidden_rows, vec![2, 4]);
        assert_eq!(sh.hidden_cols, vec![1]);
        assert_eq!(sh.tab_color.as_deref(), Some("#C24A2A"));
        assert_eq!(sh.auto_filter_ref.as_deref(), Some("A1:D10"));
        assert_eq!(sh.data_validations.len(), 1);
        assert_eq!(sh.data_validations[0].options, vec!["进行中", "已完成"]);
        assert_eq!(sh.conditional_formats.len(), 1);
        assert_eq!(sh.conditional_formats[0].kind, "data_bar");
        assert_eq!(sh.conditional_formats[0].color.as_deref(), Some("#C24A2A"));
        assert_eq!(sh.charts.len(), 1);
        assert_eq!(sh.charts[0].title, "季度营收对比");
        assert_eq!(sh.charts[0].kind, "bar");
        assert_eq!(sh.charts[0].palette_idx, 2);
        assert!(sh.charts[0].show_data_labels);

        // 复制工作表保留布局与元数据
        let dup = duplicate_sheet_in_session(&root, ws_id, "s4.xlsx", "1", "主表 (2)").unwrap();
        assert_eq!(dup.overview.sheets.len(), 2);
        assert_eq!(dup.overview.sheets[1].name, "主表 (2)");
        assert_eq!(dup.overview.sheets[1].tab_color.as_deref(), Some("#C24A2A"));
        assert_eq!(dup.overview.sheets[1].auto_filter_ref.as_deref(), Some("A1:D10"));

        let _ = close_session(ws_id, "s4.xlsx");
        let _ = std::fs::remove_dir_all(&root);
    }
}
