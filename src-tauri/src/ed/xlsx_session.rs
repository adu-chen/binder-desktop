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
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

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
    /// 本保存周期内值/公式发生变化的公式格（`sheet_id -> 坐标集合`）：
    /// 保存时只剥离这些格的 `<v>` 缓存，未受影响公式的缓存逐字节保留。
    dirty_formula_coords: HashMap<String, BTreeSet<(u32, u32)>>,
    /// 会话级归档缓存：共享字符串 + 各工作表 XML + 稀疏行锚点（仅派生加速层）。
    archive_cache: Option<Arc<SessionArchiveCache>>,
}

/// 单次会话缓存的原始文件大小上限；超过则回退到按需磁盘读取。
const SESSION_CACHE_MAX_FILE_BYTES: usize = 50 * 1024 * 1024;
/// 单次会话缓存的解压后总字节上限（防止高压缩比文件撑爆内存）。
const SESSION_CACHE_MAX_DECOMPRESSED_BYTES: usize = 200 * 1024 * 1024;

#[derive(Debug)]
struct CachedSheetXml {
    sheet_id: String,
    name: String,
    xml: Arc<Vec<u8>>,
    anchors: Vec<(u32, usize)>,
    total_rows: u32,
    total_cols: u32,
}

#[derive(Debug)]
struct SessionArchiveCache {
    shared_strings: Arc<Vec<String>>,
    sheets_by_part: HashMap<String, CachedSheetXml>,
    part_by_sheet_id: HashMap<String, String>,
}

impl SessionArchiveCache {
    fn sheet(&self, sheet_id: &str) -> Option<&CachedSheetXml> {
        let part = self.part_by_sheet_id.get(sheet_id)?;
        self.sheets_by_part.get(part)
    }
}

fn build_session_archive_cache(file_bytes: &[u8]) -> Option<Arc<SessionArchiveCache>> {
    if file_bytes.len() > SESSION_CACHE_MAX_FILE_BYTES {
        return None;
    }
    let parts = crate::doc::native_xlsx::read_archive_parts(file_bytes).ok()?;
    let mut decompressed: usize = parts.shared_strings.iter().map(|value| value.len()).sum();
    let mut sheets_by_part: HashMap<String, CachedSheetXml> = HashMap::new();
    let mut part_by_sheet_id: HashMap<String, String> = HashMap::new();
    for part in parts.sheets {
        decompressed = decompressed.saturating_add(part.xml.len());
        if decompressed > SESSION_CACHE_MAX_DECOMPRESSED_BYTES {
            return None;
        }
        let index = crate::doc::native_xlsx::build_sheet_row_index(&part.xml).ok()?;
        part_by_sheet_id.insert(part.sheet_id.clone(), part.part_path.clone());
        sheets_by_part.insert(
            part.part_path,
            CachedSheetXml {
                sheet_id: part.sheet_id,
                name: part.name,
                xml: Arc::new(part.xml),
                anchors: index.anchors,
                total_rows: index.total_rows,
                total_cols: index.total_cols,
            },
        );
    }
    Some(Arc::new(SessionArchiveCache {
        shared_strings: Arc::new(parts.shared_strings),
        sheets_by_part,
        part_by_sheet_id,
    }))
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

/// 排序键：`col_offset` 相对排序范围起始列的 0-based 偏移。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSortKey {
    pub col_offset: u32,
    pub ascending: bool,
}

/// 排序范围（0-based 闭区间）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSortRange {
    pub start_row: u32,
    pub end_row: u32,
    pub start_col: u32,
    pub end_col: u32,
}

/// 内存级重算结果：不推进 revision、不改变脏态，只报告本次扫描与求值规模。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxRecalculateResult {
    pub session: XlsxSessionSnapshot,
    pub scanned_sheets: usize,
    pub verified_formulas: usize,
    pub unsupported_formulas: usize,
    pub error_formulas: usize,
    pub truncated: bool,
}

/// 单次排序允许的最大单元格数；超出直接拒绝，避免无界内存与超长事务。
const MAX_SORT_CELLS: u64 = 1_000_000;
/// 排序响应回传的受影响格上限：前端收尾会整段重读视口 tile，无需回传全量格。
const MAX_SORT_AFFECTED_CELLS: usize = 20_000;
/// 重算扫描总预算（单元格），超出时明确报告 `truncated` 而不静默跳过。
const RECALC_TOTAL_CELL_BUDGET: usize = 500_000;
const RECALC_PER_SHEET_BUDGET: usize = 200_000;
const RECALC_SHEET_LIMIT: usize = 50;

impl XlsxSession {
    pub fn is_dirty(&self) -> bool {
        self.revision != self.persisted_revision
    }

    pub fn snapshot(&self) -> XlsxSessionSnapshot {
        let mut overview = self.overview.clone();
        for sheet in &mut overview.sheets {
            let mut max_row = sheet.row_count;
            let mut max_col = sheet.col_count;
            for ((sid, row, col), ov) in &self.overlay {
                if sid == &sheet.sheet_id && !matches!(ov.action, XlsxCellPatchOp::Clear) {
                    max_row = max_row.max(row.saturating_add(1));
                    max_col = max_col.max(col.saturating_add(1));
                }
            }
            for (sid, row, col) in self.style_overrides.keys() {
                if sid == &sheet.sheet_id {
                    max_row = max_row.max(row.saturating_add(1));
                    max_col = max_col.max(col.saturating_add(1));
                }
            }
            sheet.row_count = max_row;
            sheet.col_count = max_col;
        }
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
            overview,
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
    discard_unsaved: bool,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    if force_reload {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        if let Some(existing) = guard.get(&key) {
            if existing.is_dirty() && !discard_unsaved {
                return Err(IpcError::new(
                    "XLSX_SESSION_DIRTY_RELOAD_BLOCKED",
                    "工作簿存在未保存修改，已阻止从磁盘强制重载；请先保存，或显式放弃未保存修改后重载",
                    false,
                    false,
                ));
            }
        }
    }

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
        dirty_formula_coords: HashMap::new(),
        archive_cache: build_session_archive_cache(&bytes),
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
    let (revision, sheet_bounds, full_overlay_snapshot, full_style_snapshot, cache) = {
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
        (ses.revision, bounds, sub, ssub, ses.archive_cache.clone())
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

    // 优先走会话归档缓存（定点切片 + Early Exit）；无缓存时回退到磁盘全量读取。
    let disk_bytes: Option<Vec<u8>> = if cache.is_none() {
        let abs = resolve_abs(ws_root, &rel)?;
        Some(std::fs::read(&abs).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_READ_FAILED",
                &format!("读取工作簿文件失败: {e}"),
                true,
                false,
            )
        })?)
    } else {
        None
    };
    let read_sheet_range = |target_sheet_id: &str,
                            range_start_row: u32,
                            range_end_row: u32,
                            range_start_col: u32,
                            range_end_col: u32,
                            budget: usize|
     -> Result<XlsxRangeReadResult, IpcError> {
        if let Some(cache) = cache.as_ref() {
            if let Some(sheet) = cache.sheet(target_sheet_id) {
                return crate::doc::native_xlsx::read_range_from_sheet_cache(
                    &sheet.xml,
                    &sheet.anchors,
                    &cache.shared_strings,
                    &sheet.sheet_id,
                    &sheet.name,
                    sheet.total_rows,
                    sheet.total_cols,
                    range_start_row,
                    range_end_row,
                    range_start_col,
                    range_end_col,
                    budget,
                );
            }
            return Err(IpcError::new(
                "DOC_XLSX_SHEET_NOT_FOUND",
                &format!("刷新缓存时未找到 sheetId={target_sheet_id} 的工作表"),
                false,
                false,
            ));
        }
        let bytes = disk_bytes.as_deref().ok_or_else(|| {
            IpcError::new(
                "DOC_XLSX_READ_FAILED",
                "缺少可用的工作簿字节来源",
                true,
                false,
            )
        })?;
        read_range_from_bytes(
            bytes,
            target_sheet_id,
            range_start_row,
            range_end_row,
            range_start_col,
            range_end_col,
            budget,
        )
    };
    let mut base = read_sheet_range(
        sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        max_cells,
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
                let full_disk =
                    read_sheet_range(sheet_id, 0, full_end_row, 0, full_end_col, 200_000)?;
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
            let sheet_metas: Vec<(String, String, u32, u32)> = if let Some(cache) = cache.as_ref() {
                cache
                    .sheets_by_part
                    .values()
                    .map(|sheet| {
                        (
                            sheet.sheet_id.clone(),
                            sheet.name.clone(),
                            sheet.total_rows,
                            sheet.total_cols,
                        )
                    })
                    .collect()
            } else if let Some(bytes) = disk_bytes.as_deref() {
                inspect_workbook_bytes(bytes)
                    .map(|overview| {
                        overview
                            .sheets
                            .into_iter()
                            .map(|sheet| {
                                (sheet.sheet_id, sheet.name, sheet.row_count, sheet.col_count)
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            for (other_sheet_id, other_name, rows, cols) in sheet_metas {
                if other_sheet_id == sheet_id {
                    continue;
                }
                if let Ok(r) = read_sheet_range(
                    &other_sheet_id,
                    0,
                    rows.max(1).saturating_sub(1),
                    0,
                    cols.max(1).saturating_sub(1),
                    50_000,
                ) {
                    let mut smap: HashMap<(u32, u32), XlsxCell> =
                        r.cells.into_iter().map(|c| ((c.row, c.col), c)).collect();
                    crate::doc::xlsx_formula::evaluate_sheet_cells(&mut smap);
                    other_sheets.insert(other_name, smap);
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
    let (overview_clone, existing_overlay, existing_style_overrides, target_coords): (
        XlsxWorkbookOverview,
        HashMap<(String, u32, u32), CellOverlay>,
        HashMap<(String, u32, u32), u32>,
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
            if !matches!(p.action, XlsxCellPatchOp::SetStyle { .. }) {
                if let Some((name, location)) =
                    pivot_area_hit(meta, p.row, p.row, p.col, p.col)
                {
                    return Err(pivot_area_protected(&name, &location));
                }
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
        (
            ses.overview.clone(),
            ses.overlay.clone(),
            ses.style_overrides.clone(),
            coords,
        )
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

    // 构造每格逆操作（按批内首次触及前的状态记录，倒序撤销时还原整批；纯 SetStyle 仅恢复样式索引，绝不构造 Clear 误清空值）
    let value_mutated_coords: std::collections::HashSet<(String, u32, u32)> = patches
        .iter()
        .filter(|p| !matches!(p.action, XlsxCellPatchOp::SetStyle { .. }))
        .map(|p| (p.sheet_id.clone(), p.row, p.col))
        .collect();
    let mut seen_before: std::collections::HashSet<(String, u32, u32)> =
        std::collections::HashSet::new();
    let mut inverse_patches = Vec::with_capacity(patches.len());
    for p in &patches {
        let coord = (p.sheet_id.clone(), p.row, p.col);
        if seen_before.insert(coord.clone()) {
            let before_op = if !value_mutated_coords.contains(&coord) {
                let prev_style = existing_style_overrides
                    .get(&coord)
                    .copied()
                    .or_else(|| existing_overlay.get(&coord).and_then(|o| o.style_index))
                    .or_else(|| disk_cells.get(&coord).and_then(|c| c.style_index))
                    .unwrap_or(0);
                XlsxCellPatchOp::SetStyle {
                    style_index: prev_style,
                }
            } else if let Some(ov) = existing_overlay.get(&coord) {
                ov.action.clone()
            } else {
                cell_to_inverse_op(disk_cells.get(&coord))
            };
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
    let mut changed_by_sheet: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    for p in &patches {
        let coord = (p.sheet_id.clone(), p.row, p.col);
        if let XlsxCellPatchOp::SetStyle { style_index } = p.action {
            ses.style_overrides.insert(coord.clone(), style_index);
            if let Some(ov) = ses.overlay.get_mut(&coord) {
                ov.style_index = Some(style_index);
            }
            let aff = if let Some(ov) = ses.overlay.get(&coord) {
                action_to_affected(&p.sheet_id, p.row, p.col, Some(style_index), &ov.action)
            } else if let Some(dc) = disk_cells.get(&coord) {
                XlsxAffectedCell {
                    sheet_id: p.sheet_id.clone(),
                    row: p.row,
                    col: p.col,
                    address: format_a1(p.row, p.col),
                    value: dc.value.clone(),
                    formula: dc.formula.clone(),
                    cache_state: dc.cache_state,
                    style_index: Some(style_index),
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
                    style_index: Some(style_index),
                }
            };
            affected.push(aff);
        } else {
            let style_idx = ses
                .style_overrides
                .get(&coord)
                .copied()
                .or_else(|| ses.overlay.get(&coord).and_then(|o| o.style_index))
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
            changed_by_sheet
                .entry(p.sheet_id.clone())
                .or_default()
                .push((p.row, p.col));
        }
    }

    let requests: Vec<SheetRecalcRequest> = changed_by_sheet
        .iter()
        .filter_map(|(sheet_id, changed)| build_recalc_request(ses, sheet_id, changed))
        .collect();
    let recalc_sheets = build_recalc_sheets(ses);
    let cache = ses.archive_cache.clone();
    let snapshot = ses.snapshot();
    drop(guard);

    // 锁外增量重算下游公式，并把最新值与「需失效缓存」的公式坐标回填会话。
    recalculate_and_record(
        ws_root,
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected,
        &recalc_sheets,
        cache,
    );

    Ok(XlsxMutationResult {
        session: snapshot,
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

    let (snapshot, delta_patches, overlay_post, style_post, overview_post, history_cache) = {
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
            ses.overview.clone(),
            ses.archive_cache.clone(),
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

    let mut affected: Vec<XlsxAffectedCell> = delta_patches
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

    let mut changed_by_sheet: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    for patch in &delta_patches {
        if matches!(patch.action, XlsxCellPatchOp::SetStyle { .. }) {
            continue;
        }
        changed_by_sheet
            .entry(patch.sheet_id.clone())
            .or_default()
            .push((patch.row, patch.col));
    }
    let requests: Vec<SheetRecalcRequest> = changed_by_sheet
        .iter()
        .filter_map(|(sheet_id, changed)| {
            build_recalc_request_from_maps(
                &overview_post,
                &overlay_post,
                &style_post,
                sheet_id,
                changed,
            )
        })
        .collect();
    let recalc_sheets = build_recalc_sheets_from(&overview_post, &overlay_post, &style_post);
    recalculate_and_record(
        ws_root,
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected,
        &recalc_sheets,
        history_cache,
    );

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
/// 将撤销栈中已生效的事务折叠为每格净有效补丁：
/// - 每格保留最后一次非 `SetStyle` 动作（覆盖值/公式/清空）；
/// - 每格保留最后一次 `SetStyle` 动作；
/// 避免已被后续 `Clear` 覆盖的历史写入仍被送去落盘校验。
fn fold_journal_patches(
    journal: &[XlsxTransaction],
    undo_cursor: usize,
) -> Vec<XlsxCellPatch> {
    use std::collections::BTreeMap;
    let mut folded: BTreeMap<
        (String, u32, u32),
        (Option<XlsxCellPatchOp>, Option<u32>),
    > = BTreeMap::new();
    for tx in journal.iter().take(undo_cursor.min(journal.len())) {
        for patch in &tx.patches {
            let slot = folded
                .entry((patch.sheet_id.clone(), patch.row, patch.col))
                .or_insert((None, None));
            match &patch.action {
                XlsxCellPatchOp::SetStyle { style_index } => slot.1 = Some(*style_index),
                action => slot.0 = Some(action.clone()),
            }
        }
    }
    let mut out = Vec::with_capacity(folded.len());
    for ((sheet_id, row, col), (content, style)) in folded {
        if let Some(action) = content {
            out.push(XlsxCellPatch {
                sheet_id: sheet_id.clone(),
                row,
                col,
                action,
            });
        }
        if let Some(style_index) = style {
            out.push(XlsxCellPatch {
                sheet_id,
                row,
                col,
                action: XlsxCellPatchOp::SetStyle { style_index },
            });
        }
    }
    out
}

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
        dirty_formula_coords,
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
        let patches = fold_journal_patches(&ses.journal, ses.undo_cursor);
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
            ses.dirty_formula_coords.clone(),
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
    let (saved, report, new_overview, cache_update) = if active_patches.is_empty()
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
            None,
        )
    } else {
        let (patched_bytes, rep) = apply_workbook_edits_to_bytes(
            &current_bytes,
            &active_patches,
            &appended_styles,
            &merge_overrides,
            &layout_overrides,
            &dirty_formula_coords,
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
        let next_cache = build_session_archive_cache(&patched_bytes);
        (sv, Some(rep), ov, Some(next_cache))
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
    let mut carried = new_overview;
    carry_over_page_setups(&ses.overview, &mut carried);
    ses.overview = carried;
    if let Some(next_cache) = cache_update {
        ses.archive_cache = next_cache;
    }
    ses.merge_overrides.clear();
    ses.layout_overrides.clear();
    // 仅剔除本次实际落盘的公式坐标，保留保存期间并发提交新增的脏坐标。
    for (sheet_id, coords) in &dirty_formula_coords {
        if let Some(set) = ses.dirty_formula_coords.get_mut(sheet_id) {
            for coord in coords {
                set.remove(coord);
            }
            if set.is_empty() {
                ses.dirty_formula_coords.remove(sheet_id);
            }
        }
    }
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
    let _ = open_or_get_session(ws_root, workspace_id, rel_path, false, false)?;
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

    // 合并后非锚格内容隐藏：把尚未落盘的 SetValue/SetFormula 覆盖为 Clear，
    // 同时记录逆操作，保证 step_history 撤销合并时能恢复 B1 等非锚格原值。
    let mut merge_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut merge_inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    if merge && (r1 > r0 || c1 > c0) {
        for row in r0..=r1 {
            for col in c0..=c1 {
                if row == r0 && col == c0 {
                    continue;
                }
                let coord = (sheet_id.to_string(), row, col);
                let Some(overlay) = ses.overlay.get(&coord).cloned() else {
                    continue;
                };
                if !matches!(
                    overlay.action,
                    XlsxCellPatchOp::SetValue { .. } | XlsxCellPatchOp::SetFormula { .. }
                ) {
                    continue;
                }
                merge_patches.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row,
                    col,
                    action: XlsxCellPatchOp::Clear,
                });
                merge_inverse_patches.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row,
                    col,
                    action: overlay.action.clone(),
                });
                ses.overlay.insert(
                    coord,
                    CellOverlay {
                        action: XlsxCellPatchOp::Clear,
                        style_index: overlay.style_index,
                    },
                );
            }
        }
    }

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
        patches: merge_patches,
        inverse_patches: merge_inverse_patches,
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
    page_setup: Option<crate::doc::native_xlsx::XlsxPageSetup>,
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
    if let Some(mut setup) = page_setup {
        // 页面设置写回 OOXML `<pageMargins>/<pageSetup>/<sheetPr>`，因此必须推进脏态。
        let previous = sheet.page_setup.clone();
        if setup.margins.is_none() {
            // 前端只提交边距标签时：标签未变则保留原文件精确边距，标签变化才用标准值。
            if previous.as_ref().and_then(|old| old.margin.as_deref())
                == setup.margin.as_deref()
            {
                setup.margins = previous.as_ref().and_then(|old| old.margins.clone());
            }
            if setup.margins.is_none() {
                setup.margins = Some(crate::doc::xlsx_styles::default_page_margins(
                    setup.margin.as_deref(),
                ));
            }
        }
        if setup.paper_size_code.is_none() {
            let same_paper = previous
                .as_ref()
                .map(|old| old.paper_size == setup.paper_size)
                .unwrap_or(false);
            if same_paper {
                setup.paper_size_code = previous.as_ref().and_then(|old| old.paper_size_code);
            }
            if setup.paper_size_code.is_none() {
                if let Some(name) = setup.paper_size.as_deref() {
                    setup.paper_size_code =
                        Some(crate::doc::xlsx_styles::page_setup_paper_code(name));
                }
            }
        }
        if setup.scale.is_none() {
            setup.scale = previous.as_ref().and_then(|old| old.scale);
        }
        if setup.fit_to_width.is_none() {
            setup.fit_to_width = previous.as_ref().and_then(|old| old.fit_to_width);
        }
        if setup.fit_to_height.is_none() {
            setup.fit_to_height = previous.as_ref().and_then(|old| old.fit_to_height);
        }
        sheet.page_setup = Some(setup.clone());
        entry.page_setup = Some(setup);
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
    let next_cache = build_session_archive_cache(&next_bytes);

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
    let mut carried = new_overview;
    carry_over_page_setups(&ses.overview, &mut carried);
    ses.overview = carried;
    ses.archive_cache = next_cache;
    ses.journal.clear();
    ses.undo_cursor = 0;
    ses.overlay.clear();
    ses.style_overrides.clear();
    ses.merge_overrides.clear();
    ses.layout_overrides.clear();
    // 结构性改写已重建目标工作表并丢弃公式缓存，派生脏坐标随之失效。
    ses.dirty_formula_coords.clear();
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
    let old_name = {
        let key = (workspace_id.to_string(), normalize_rel(rel_path));
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        guard
            .get(&key)
            .and_then(|ses| {
                ses.overview
                    .sheets
                    .iter()
                    .find(|sheet| sheet.sheet_id == sheet_id)
                    .map(|sheet| sheet.name.clone())
            })
            .unwrap_or_default()
    };
    let snapshot = mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        crate::doc::native_xlsx::rename_sheet_in_bytes(bytes, sheet_id, new_name)
    })?;
    if old_name.is_empty() || old_name == new_name {
        return Ok(snapshot);
    }
    rewrite_cross_sheet_references(ws_root, workspace_id, rel_path, &old_name, new_name)
}

pub fn delete_sheet_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let deleted_name = {
        let key = (workspace_id.to_string(), normalize_rel(rel_path));
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        guard
            .get(&key)
            .and_then(|ses| {
                ses.overview
                    .sheets
                    .iter()
                    .find(|sheet| sheet.sheet_id == sheet_id)
                    .map(|sheet| sheet.name.clone())
            })
            .unwrap_or_default()
    };
    let snapshot = mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        crate::doc::native_xlsx::delete_sheet_from_bytes(bytes, sheet_id)
    })?;
    if deleted_name.is_empty() {
        return Ok(snapshot);
    }
    rewrite_cross_sheet_references(ws_root, workspace_id, rel_path, &deleted_name, "#REF!")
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
    if delta != 0 {
        let key = (workspace_id.to_string(), normalize_rel(rel_path));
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
        if let Some(sheet) = ses
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == sheet_id)
        {
            let count = delta.unsigned_abs();
            let interval_end = at_index.saturating_add(count).saturating_sub(1);
            let (start_row, end_row, start_col, end_col) = if is_row {
                (at_index, interval_end, 0, MAX_XLSX_COLS - 1)
            } else {
                (0, MAX_XLSX_ROWS - 1, at_index, interval_end)
            };
            if let Some((name, location)) =
                pivot_area_hit(sheet, start_row, end_row, start_col, end_col)
            {
                return Err(pivot_area_protected(&name, &location));
            }
        }
    }
    mutate_sheet_structure(ws_root, workspace_id, rel_path, |bytes| {
        crate::doc::native_xlsx::mutate_rows_or_cols_in_bytes(bytes, sheet_id, is_row, at_index, delta)
    })
}

/// 会话内「磁盘基线 + 未保存增量」的完整范围快照（不触发公式求值）。
struct SessionRangeSnapshot {
    revision: u64,
    cells: HashMap<(u32, u32), XlsxCell>,
    truncated: bool,
}

/// 读取排序/重算所需的完整范围：磁盘基线 + 会话 overlay + 样式覆写。
/// 与 `read_range_with_session` 同源同语义，但不做 tile 过滤与公式求值，交由调用方决定。
fn collect_session_range_cells(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    max_cells: usize,
) -> Result<SessionRangeSnapshot, IpcError> {
    if start_row > end_row || start_col > end_col {
        return Err(IpcError::new(
            "DOC_XLSX_INVALID_RANGE",
            "读取范围起点不能大于终点",
            false,
            false,
        ));
    }
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (revision, overlay_snapshot, style_snapshot, cache) = {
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
        if !ses.overview.sheets.iter().any(|s| s.sheet_id == sheet_id) {
            return Err(IpcError::new(
                "DOC_XLSX_SHEET_NOT_FOUND",
                &format!("未找到 sheetId={sheet_id} 的工作表"),
                false,
                false,
            ));
        }
        let mut overlay = HashMap::new();
        for ((sid, r, c), value) in &ses.overlay {
            if sid == sheet_id && *r >= start_row && *r <= end_row && *c >= start_col && *c <= end_col {
                overlay.insert((*r, *c), value.clone());
            }
        }
        let mut styles = HashMap::new();
        for ((sid, r, c), si) in &ses.style_overrides {
            if sid == sheet_id && *r >= start_row && *r <= end_row && *c >= start_col && *c <= end_col {
                styles.insert((*r, *c), *si);
            }
        }
        (ses.revision, overlay, styles, ses.archive_cache.clone())
    };

    let base = if let Some(cached) = cache.as_ref().and_then(|cache| cache.sheet(sheet_id)) {
        let shared_strings = cache.as_ref().map(|cache| cache.shared_strings.as_ref());
        crate::doc::native_xlsx::read_range_from_sheet_cache(
            &cached.xml,
            &cached.anchors,
            shared_strings.map(Vec::as_slice).unwrap_or(&[]),
            &cached.sheet_id,
            &cached.name,
            cached.total_rows,
            cached.total_cols,
            start_row,
            end_row,
            start_col,
            end_col,
            max_cells,
        )?
    } else {
        let abs = resolve_abs(ws_root, &rel)?;
        let bytes = std::fs::read(&abs).map_err(|e| {
            IpcError::new(
                "DOC_XLSX_READ_FAILED",
                &format!("读取工作簿文件失败: {e}"),
                true,
                false,
            )
        })?;
        read_range_from_bytes(
            &bytes, sheet_id, start_row, end_row, start_col, end_col, max_cells,
        )?
    };
    let truncated = base.truncated;
    let cells = merge_overlay_cells(base, sheet_id, &overlay_snapshot, &style_snapshot);
    Ok(SessionRangeSnapshot {
        revision,
        cells,
        truncated,
    })
}

/// 把磁盘范围结果与「会话 overlay + 样式覆写」合并为单表单元格映射（读取/排序/重算共用同一语义）。
fn merge_overlay_cells(
    base: XlsxRangeReadResult,
    sheet_id: &str,
    overlay_snapshot: &HashMap<(u32, u32), CellOverlay>,
    style_snapshot: &HashMap<(u32, u32), u32>,
) -> HashMap<(u32, u32), XlsxCell> {
    let mut cells: HashMap<(u32, u32), XlsxCell> = base
        .cells
        .into_iter()
        .map(|cell| ((cell.row, cell.col), cell))
        .collect();

    for (&(r, c), overlay) in overlay_snapshot {
        let prev_style = style_snapshot
            .get(&(r, c))
            .copied()
            .or(overlay.style_index)
            .or_else(|| cells.get(&(r, c)).and_then(|cell| cell.style_index));
        let affected = action_to_affected(sheet_id, r, c, prev_style, &overlay.action);
        if matches!(affected.value, XlsxCellValue::Empty)
            && affected.formula.is_none()
            && affected.style_index.is_none()
        {
            cells.remove(&(r, c));
        } else {
            cells.insert(
                (r, c),
                XlsxCell {
                    row: affected.row,
                    col: affected.col,
                    address: affected.address,
                    value: affected.value,
                    formula: affected.formula,
                    cache_state: affected.cache_state,
                    style_index: affected.style_index,
                },
            );
        }
    }
    for (&(r, c), &si) in style_snapshot {
        if let Some(cell) = cells.get_mut(&(r, c)) {
            cell.style_index = Some(si);
        } else {
            cells.insert(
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
        }
    }
    cells
}

/// 增量重算请求：捕获提交时刻的会话真值快照，避免重算期间读到后续并发提交。
struct SheetRecalcRequest {
    sheet_id: String,
    end_row: u32,
    end_col: u32,
    overlay: HashMap<(u32, u32), CellOverlay>,
    styles: HashMap<(u32, u32), u32>,
    changed: Vec<(u32, u32)>,
}

struct SheetRecalcOutcome {
    sheet_id: String,
    affected: Vec<XlsxAffectedCell>,
    dirty_formula_coords: Vec<(u32, u32)>,
}

fn build_recalc_request_from_maps(
    overview: &XlsxWorkbookOverview,
    overlay: &HashMap<(String, u32, u32), CellOverlay>,
    styles: &HashMap<(String, u32, u32), u32>,
    sheet_id: &str,
    changed: &[(u32, u32)],
) -> Option<SheetRecalcRequest> {
    let sheet = overview.sheets.iter().find(|s| s.sheet_id == sheet_id)?;
    let mut end_row = sheet.row_count.saturating_sub(1);
    let mut end_col = sheet.col_count.saturating_sub(1);
    let mut sheet_overlay = HashMap::new();
    for ((sid, r, c), value) in overlay {
        if sid != sheet_id {
            continue;
        }
        end_row = end_row.max(*r);
        end_col = end_col.max(*c);
        sheet_overlay.insert((*r, *c), value.clone());
    }
    let mut sheet_styles = HashMap::new();
    for ((sid, r, c), si) in styles {
        if sid != sheet_id {
            continue;
        }
        end_row = end_row.max(*r);
        end_col = end_col.max(*c);
        sheet_styles.insert((*r, *c), *si);
    }
    for (r, c) in changed {
        end_row = end_row.max(*r);
        end_col = end_col.max(*c);
    }
    let mut dedup = changed.to_vec();
    dedup.sort_unstable();
    dedup.dedup();
    Some(SheetRecalcRequest {
        sheet_id: sheet_id.to_string(),
        end_row,
        end_col,
        overlay: sheet_overlay,
        styles: sheet_styles,
        changed: dedup,
    })
}

fn build_recalc_request(
    ses: &XlsxSession,
    sheet_id: &str,
    changed: &[(u32, u32)],
) -> Option<SheetRecalcRequest> {
    build_recalc_request_from_maps(
        &ses.overview,
        &ses.overlay,
        &ses.style_overrides,
        sheet_id,
        changed,
    )
}

/// 会话内单表重算元数据：用于在锁外加载全工作簿并执行跨表拓扑重算。
#[derive(Debug, Clone)]
struct SheetRecalcMeta {
    sheet_id: String,
    name: String,
    end_row: u32,
    end_col: u32,
    overlay: HashMap<(u32, u32), CellOverlay>,
    styles: HashMap<(u32, u32), u32>,
}

fn build_recalc_sheets(ses: &XlsxSession) -> Vec<SheetRecalcMeta> {
    build_recalc_sheets_from(&ses.overview, &ses.overlay, &ses.style_overrides)
}

fn build_recalc_sheets_from(
    overview: &XlsxWorkbookOverview,
    overlay: &HashMap<(String, u32, u32), CellOverlay>,
    style_overrides: &HashMap<(String, u32, u32), u32>,
) -> Vec<SheetRecalcMeta> {
    overview
        .sheets
        .iter()
        .map(|sheet| {
            let mut end_row = sheet.row_count.saturating_sub(1);
            let mut end_col = sheet.col_count.saturating_sub(1);
            let mut sheet_overlay = HashMap::new();
            for ((sid, r, c), value) in overlay {
                if sid == &sheet.sheet_id {
                    end_row = end_row.max(*r);
                    end_col = end_col.max(*c);
                    sheet_overlay.insert((*r, *c), value.clone());
                }
            }
            let mut sheet_styles = HashMap::new();
            for ((sid, r, c), style_index) in style_overrides {
                if sid == &sheet.sheet_id {
                    end_row = end_row.max(*r);
                    end_col = end_col.max(*c);
                    sheet_styles.insert((*r, *c), *style_index);
                }
            }
            SheetRecalcMeta {
                sheet_id: sheet.sheet_id.clone(),
                name: sheet.name.clone(),
                end_row,
                end_col,
                overlay: sheet_overlay,
                styles: sheet_styles,
            }
        })
        .collect()
}

fn load_recalc_sheet(
    ws_root: &Path,
    rel_path: &str,
    meta: &SheetRecalcMeta,
    cache: Option<&SessionArchiveCache>,
    disk_bytes: &mut Option<Vec<u8>>,
) -> Option<HashMap<(u32, u32), XlsxCell>> {
    let budget = (((meta.end_row as u64) + 1).saturating_mul((meta.end_col as u64) + 1))
        .min(1_000_000)
        .max(1) as usize;
    let base_result = if let Some(cached) = cache.and_then(|cache| cache.sheet(&meta.sheet_id)) {
        let shared_strings = cache.map(|cache| cache.shared_strings.as_ref());
        crate::doc::native_xlsx::read_range_from_sheet_cache(
            &cached.xml,
            &cached.anchors,
            shared_strings.map(Vec::as_slice).unwrap_or(&[]),
            &cached.sheet_id,
            &cached.name,
            cached.total_rows,
            cached.total_cols,
            0,
            meta.end_row,
            0,
            meta.end_col,
            budget,
        )
    } else {
        if disk_bytes.is_none() {
            let rel = normalize_rel(rel_path);
            let abs = resolve_abs(ws_root, &rel).ok()?;
            *disk_bytes = Some(std::fs::read(&abs).ok()?);
        }
        read_range_from_bytes(
            disk_bytes.as_deref().unwrap_or(&[]),
            &meta.sheet_id,
            0,
            meta.end_row,
            0,
            meta.end_col,
            budget,
        )
    };
    let base = base_result.ok()?;
    if base.truncated {
        return None;
    }
    Some(merge_overlay_cells(
        base,
        &meta.sheet_id,
        &meta.overlay,
        &meta.styles,
    ))
}

/// 工作簿级重算：跨表依赖图 + 多轮跨表求值 + 环/失效引用标记。
/// 无跨表公式、工作表为空或规模超过上限时返回 `None`，由单表快路径处理。
fn recalculate_requests_workbook(
    ws_root: &Path,
    rel_path: &str,
    requests: &[SheetRecalcRequest],
    recalc_sheets: &[SheetRecalcMeta],
    cache: Option<&SessionArchiveCache>,
) -> Result<Option<Vec<SheetRecalcOutcome>>, IpcError> {
    if recalc_sheets.is_empty() || requests.is_empty() {
        return Ok(None);
    }
    let mut disk_bytes: Option<Vec<u8>> = None;
    let mut maps: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
    let mut total_cells = 0usize;
    for meta in recalc_sheets {
        if let Some(cells) = load_recalc_sheet(ws_root, rel_path, meta, cache, &mut disk_bytes) {
            total_cells = total_cells.saturating_add(cells.len());
            maps.insert(meta.sheet_id.clone(), cells);
        }
    }
    if maps.is_empty() || total_cells > 200_000 {
        return Ok(None);
    }
    let has_cross_sheet = maps.values().any(|cells| {
        cells.values().any(|cell| {
            cell.formula
                .as_deref()
                .map(|formula| formula.contains('!'))
                .unwrap_or(false)
        })
    });
    if !has_cross_sheet {
        return Ok(None);
    }

    let graph = {
        let graph_sheets: Vec<(String, String, &HashMap<(u32, u32), XlsxCell>)> = recalc_sheets
            .iter()
            .filter_map(|meta| {
                maps.get(&meta.sheet_id)
                    .map(|cells| (meta.sheet_id.clone(), meta.name.clone(), cells))
            })
            .collect();
        crate::doc::xlsx_formula::WorkbookDepGraph::build(&graph_sheets)
    };
    let changed: Vec<crate::doc::xlsx_formula::WorkbookCellCoord> = requests
        .iter()
        .flat_map(|request| {
            request.changed.iter().map(|&(row, col)| {
                crate::doc::xlsx_formula::WorkbookCellCoord {
                    sheet_id: request.sheet_id.clone(),
                    row,
                    col,
                }
            })
        })
        .collect();
    let (ordered, cyclic) = graph.downstream_topo_order(&changed);
    let mut affected_nodes: std::collections::BTreeSet<
        crate::doc::xlsx_formula::WorkbookCellCoord,
    > = std::collections::BTreeSet::new();
    for node in &changed {
        let is_formula = maps
            .get(&node.sheet_id)
            .and_then(|cells| cells.get(&(node.row, node.col)))
            .map(|cell| cell.formula.is_some())
            .unwrap_or(false);
        if is_formula {
            affected_nodes.insert(node.clone());
        }
    }
    for node in ordered.iter().chain(cyclic.iter()) {
        affected_nodes.insert(node.clone());
    }
    if affected_nodes.is_empty() {
        return Ok(Some(Vec::new()));
    }

    // 多轮跨表求值：每轮把其他表的当前值展开进公式后整表求值；链式依赖最多需要「表数 + 1」轮。
    let max_passes = recalc_sheets.len().max(1) + 1;
    for _ in 0..max_passes {
        let mut changed_any = false;
        for meta in recalc_sheets {
            let Some(current) = maps.get(&meta.sheet_id) else {
                continue;
            };
            let mut other_sheets: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
            for other in recalc_sheets {
                if other.sheet_id == meta.sheet_id {
                    continue;
                }
                if let Some(other_cells) = maps.get(&other.sheet_id) {
                    other_sheets.insert(other.name.clone(), other_cells.clone());
                }
            }
            let mut eval_cells = current.clone();
            for cell in eval_cells.values_mut() {
                if let Some(formula) = &cell.formula {
                    cell.formula = Some(crate::doc::xlsx_formula::expand_cross_sheet_refs(
                        formula,
                        &other_sheets,
                    ));
                }
            }
            crate::doc::xlsx_formula::evaluate_sheet_cells(&mut eval_cells);
            let target = maps
                .get_mut(&meta.sheet_id)
                .expect("recalc sheet map must exist");
            for (coord, evaluated) in eval_cells {
                if let Some(cell) = target.get_mut(&coord) {
                    if cell.value != evaluated.value
                        || cell.cache_state != evaluated.cache_state
                    {
                        cell.value = evaluated.value;
                        cell.cache_state = evaluated.cache_state;
                        changed_any = true;
                    }
                }
            }
        }
        if !changed_any {
            break;
        }
    }

    for node in cyclic.iter().chain(graph.broken.iter()) {
        if let Some(cell) = maps
            .get_mut(&node.sheet_id)
            .and_then(|cells| cells.get_mut(&(node.row, node.col)))
        {
            cell.value = XlsxCellValue::Error("#REF!".into());
            cell.cache_state = Some(FormulaCacheState::Error);
        }
        affected_nodes.insert(node.clone());
    }
    // 删除工作表后被改写为 `#REF!A1` 的公式：显式标错并纳入 affected。
    let ref_error_cells: Vec<(String, u32, u32)> = maps
        .iter()
        .flat_map(|(sheet_id, cells)| {
            cells.iter().filter_map(move |(&(row, col), cell)| {
                cell.formula
                    .as_deref()
                    .map(|formula| formula.contains("#REF!"))
                    .unwrap_or(false)
                    .then(|| (sheet_id.clone(), row, col))
            })
        })
        .collect();
    for (sheet_id, row, col) in ref_error_cells {
        if let Some(cell) = maps
            .get_mut(&sheet_id)
            .and_then(|cells| cells.get_mut(&(row, col)))
        {
            cell.value = XlsxCellValue::Error("#REF!".into());
            cell.cache_state = Some(FormulaCacheState::Error);
        }
        affected_nodes.insert(crate::doc::xlsx_formula::WorkbookCellCoord {
            sheet_id,
            row,
            col,
        });
    }

    let mut by_sheet: HashMap<String, std::collections::BTreeSet<(u32, u32)>> = HashMap::new();
    for node in &affected_nodes {
        by_sheet
            .entry(node.sheet_id.clone())
            .or_default()
            .insert((node.row, node.col));
    }
    let mut outcomes = Vec::new();
    for meta in recalc_sheets {
        let Some(coords) = by_sheet.get(&meta.sheet_id) else {
            continue;
        };
        let Some(cells) = maps.get(&meta.sheet_id) else {
            continue;
        };
        let mut affected = Vec::with_capacity(coords.len());
        let mut dirty_formula_coords = Vec::new();
        for &(row, col) in coords {
            if let Some(cell) = cells.get(&(row, col)) {
                if cell.formula.is_some() {
                    dirty_formula_coords.push((row, col));
                }
                affected.push(XlsxAffectedCell {
                    sheet_id: meta.sheet_id.clone(),
                    row,
                    col,
                    address: format_a1(row, col),
                    value: cell.value.clone(),
                    formula: cell.formula.clone(),
                    cache_state: cell.cache_state,
                    style_index: cell.style_index,
                });
            } else {
                affected.push(XlsxAffectedCell {
                    sheet_id: meta.sheet_id.clone(),
                    row,
                    col,
                    address: format_a1(row, col),
                    value: XlsxCellValue::Empty,
                    formula: None,
                    cache_state: None,
                    style_index: None,
                });
            }
        }
        outcomes.push(SheetRecalcOutcome {
            sheet_id: meta.sheet_id.clone(),
            affected,
            dirty_formula_coords,
        });
    }
    Ok(Some(outcomes))
}

/// 在锁外对受影响工作表做增量下游重算：仅重算 `changed` 及其拓扑下游公式，返回受影响格与需失效缓存的公式坐标。
fn recalculate_requests(
    ws_root: &Path,
    rel_path: &str,
    requests: Vec<SheetRecalcRequest>,
    recalc_sheets: &[SheetRecalcMeta],
    cache: Option<Arc<SessionArchiveCache>>,
) -> Result<Vec<SheetRecalcOutcome>, IpcError> {
    if requests.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(outcomes) = recalculate_requests_workbook(
        ws_root,
        rel_path,
        &requests,
        recalc_sheets,
        cache.as_deref(),
    )? {
        return Ok(outcomes);
    }
    recalculate_requests_single_sheet(ws_root, rel_path, requests, cache)
}

/// 结构性改名/删除后，重写所有工作表公式中指向旧表名的跨表引用（新名或 `#REF!`），
/// 以单条事务落地以便撤销，并触发工作簿级重算。
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-344
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyOldSheetNameAndReplacement | out=RewrittenCrossSheetFormulasCommittedAsSingleUndoableTransaction | effect=memory | does_not=writeDiskDirectlyOrDropUnrelatedCellOverlays
 */
fn rewrite_cross_sheet_references(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    old_name: &str,
    replacement: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let (snapshot, recalc_sheets, cache) = {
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
        (
            ses.snapshot(),
            build_recalc_sheets(ses),
            ses.archive_cache.clone(),
        )
    };
    let mut disk_bytes: Option<Vec<u8>> = None;
    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    for meta in &recalc_sheets {
        let Some(cells) = load_recalc_sheet(
            ws_root,
            rel_path,
            meta,
            cache.as_deref(),
            &mut disk_bytes,
        ) else {
            continue;
        };
        for (&(row, col), cell) in &cells {
            let Some(formula) = cell.formula.as_deref() else {
                continue;
            };
            let Some(replaced) = crate::doc::xlsx_formula::replace_cross_sheet_name_in_formula(
                formula,
                old_name,
                replacement,
            ) else {
                continue;
            };
            patches.push(XlsxCellPatch {
                sheet_id: meta.sheet_id.clone(),
                row,
                col,
                action: XlsxCellPatchOp::SetFormula { formula: replaced },
            });
        }
    }
    if patches.is_empty() {
        return Ok(snapshot);
    }
    match commit_transaction(
        ws_root,
        workspace_id,
        rel_path,
        &format!("sheet-ref-{}", uuid::Uuid::new_v4()),
        snapshot.revision,
        "manual",
        patches,
    ) {
        Ok(result) => Ok(result.session),
        Err(_) => Ok(snapshot),
    }
}

/// 在锁外对单个工作表做增量下游重算（无跨表公式时的快路径）。
fn recalculate_requests_single_sheet(
    ws_root: &Path,
    rel_path: &str,
    requests: Vec<SheetRecalcRequest>,
    cache: Option<Arc<SessionArchiveCache>>,
) -> Result<Vec<SheetRecalcOutcome>, IpcError> {
    if requests.is_empty() {
        return Ok(Vec::new());
    }
    let mut disk_bytes: Option<Vec<u8>> = None;
    let mut outcomes = Vec::with_capacity(requests.len());
    for request in requests {
        let budget = (((request.end_row as u64) + 1)
            .saturating_mul((request.end_col as u64) + 1))
        .min(1_000_000)
        .max(1) as usize;
        let base_result = if let Some(cached) = cache.as_ref().and_then(|cache| cache.sheet(&request.sheet_id)) {
            let shared_strings = cache.as_ref().map(|cache| cache.shared_strings.as_ref());
            crate::doc::native_xlsx::read_range_from_sheet_cache(
                &cached.xml,
                &cached.anchors,
                shared_strings.map(Vec::as_slice).unwrap_or(&[]),
                &cached.sheet_id,
                &cached.name,
                cached.total_rows,
                cached.total_cols,
                0,
                request.end_row,
                0,
                request.end_col,
                budget,
            )
        } else {
            if disk_bytes.is_none() {
                let rel = normalize_rel(rel_path);
                let abs = resolve_abs(ws_root, &rel)?;
                disk_bytes = Some(std::fs::read(&abs).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_READ_FAILED",
                        &format!("读取工作簿文件失败: {e}"),
                        true,
                        false,
                    )
                })?);
            }
            let bytes = disk_bytes.as_deref().unwrap_or(&[]);
            read_range_from_bytes(
                bytes,
                &request.sheet_id,
                0,
                request.end_row,
                0,
                request.end_col,
                budget,
            )
        };
        let Ok(base) = base_result else {
            continue;
        };
        if base.truncated {
            continue;
        }
        let mut cells = merge_overlay_cells(base, &request.sheet_id, &request.overlay, &request.styles);
        let downstream =
            crate::doc::xlsx_formula::recalculate_dependents(&mut cells, &request.changed);
        let direct_formulas: Vec<(u32, u32)> = request
            .changed
            .iter()
            .copied()
            .filter(|coord| {
                cells
                    .get(coord)
                    .and_then(|cell| cell.formula.as_deref())
                    .is_some()
            })
            .collect();
        let _ = crate::doc::xlsx_formula::evaluate_cells_at(&mut cells, &direct_formulas);

        let mut coords = request.changed.clone();
        coords.extend(downstream);
        coords.sort_unstable();
        coords.dedup();
        let mut affected = Vec::with_capacity(coords.len());
        let mut dirty_formula_coords = Vec::new();
        for coord in coords {
            let (row, col) = coord;
            if let Some(cell) = cells.get(&coord) {
                if cell.formula.is_some() {
                    dirty_formula_coords.push(coord);
                }
                affected.push(XlsxAffectedCell {
                    sheet_id: request.sheet_id.clone(),
                    row,
                    col,
                    address: format_a1(row, col),
                    value: cell.value.clone(),
                    formula: cell.formula.clone(),
                    cache_state: cell.cache_state,
                    style_index: cell.style_index,
                });
            } else {
                affected.push(XlsxAffectedCell {
                    sheet_id: request.sheet_id.clone(),
                    row,
                    col,
                    address: format_a1(row, col),
                    value: XlsxCellValue::Empty,
                    formula: None,
                    cache_state: None,
                    style_index: None,
                });
            }
        }
        outcomes.push(SheetRecalcOutcome {
            sheet_id: request.sheet_id,
            affected,
            dirty_formula_coords,
        });
    }
    Ok(outcomes)
}

/// 会话级页面设置不是 OOXML 真值：保存/结构改写后按 sheet_id 携带回新概览，避免切换标签或保存后丢失。
fn carry_over_page_setups(previous: &XlsxWorkbookOverview, next: &mut XlsxWorkbookOverview) {
    let setups: HashMap<String, crate::doc::native_xlsx::XlsxPageSetup> = previous
        .sheets
        .iter()
        .filter_map(|sheet| {
            sheet
                .page_setup
                .clone()
                .map(|setup| (sheet.sheet_id.clone(), setup))
        })
        .collect();
    if setups.is_empty() {
        return;
    }
    for sheet in &mut next.sheets {
        if let Some(setup) = setups.get(&sheet.sheet_id) {
            sheet.page_setup = Some(setup.clone());
        }
    }
}

fn merge_recalc_outcomes(
    affected: &mut Vec<XlsxAffectedCell>,
    outcomes: &[SheetRecalcOutcome],
) {
    if outcomes.is_empty() {
        return;
    }
    let mut positions: HashMap<(String, u32, u32), usize> = affected
        .iter()
        .enumerate()
        .map(|(index, cell)| ((cell.sheet_id.clone(), cell.row, cell.col), index))
        .collect();
    for outcome in outcomes {
        for cell in &outcome.affected {
            let key = (cell.sheet_id.clone(), cell.row, cell.col);
            if let Some(&index) = positions.get(&key) {
                affected[index] = cell.clone();
            } else {
                positions.insert(key, affected.len());
                affected.push(cell.clone());
            }
        }
    }
}

fn record_recalc_outcomes(workspace_id: &str, rel_path: &str, outcomes: &[SheetRecalcOutcome]) {
    if outcomes.is_empty() {
        return;
    }
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let Ok(mut guard) = registry().lock() else {
        return;
    };
    let Some(ses) = guard.get_mut(&key) else {
        return;
    };
    for outcome in outcomes {
        if outcome.dirty_formula_coords.is_empty() {
            continue;
        }
        ses.dirty_formula_coords
            .entry(outcome.sheet_id.clone())
            .or_default()
            .extend(outcome.dirty_formula_coords.iter().copied());
    }
}

/// 重算失败时的保守兜底：把本次所有变更坐标记为待失效（保存侧只会命中真正含公式的格）。
fn mark_changed_coords_dirty(
    workspace_id: &str,
    rel_path: &str,
    changed_by_sheet: &HashMap<String, Vec<(u32, u32)>>,
) {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let Ok(mut guard) = registry().lock() else {
        return;
    };
    let Some(ses) = guard.get_mut(&key) else {
        return;
    };
    for (sheet_id, coords) in changed_by_sheet {
        ses.dirty_formula_coords
            .entry(sheet_id.clone())
            .or_default()
            .extend(coords.iter().copied());
    }
}

fn recalculate_and_record(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    requests: Vec<SheetRecalcRequest>,
    changed_by_sheet: &HashMap<String, Vec<(u32, u32)>>,
    affected: &mut Vec<XlsxAffectedCell>,
    recalc_sheets: &[SheetRecalcMeta],
    cache: Option<Arc<SessionArchiveCache>>,
) {
    match recalculate_requests(ws_root, rel_path, requests, recalc_sheets, cache) {
        Ok(outcomes) => {
            merge_recalc_outcomes(affected, &outcomes);
            record_recalc_outcomes(workspace_id, rel_path, &outcomes);
        }
        Err(_) => mark_changed_coords_dirty(workspace_id, rel_path, changed_by_sheet),
    }
}


/// 排序比较用的类型化键值（E 是空、数字、布尔、文本、错误）。
#[derive(Debug, Clone, PartialEq)]
enum SortKeyValue {
    Empty,
    Number(f64),
    Bool(bool),
    Text(String),
    Error(String),
}

fn sort_key_value(cell: Option<&XlsxCell>) -> SortKeyValue {
    match cell {
        None => SortKeyValue::Empty,
        Some(cell) => match &cell.value {
            XlsxCellValue::Empty => SortKeyValue::Empty,
            XlsxCellValue::Number(n) => SortKeyValue::Number(*n),
            XlsxCellValue::Text(t) => SortKeyValue::Text(t.clone()),
            XlsxCellValue::Bool(b) => SortKeyValue::Bool(*b),
            XlsxCellValue::Error(e) => SortKeyValue::Error(e.clone()),
        },
    }
}

fn sort_value_type_order(value: &SortKeyValue) -> u8 {
    match value {
        // 空值在比较前已被单独处理（始终排在末尾），此处仅用于混合类型排序。
        SortKeyValue::Empty => 0,
        SortKeyValue::Number(_) => 1,
        SortKeyValue::Bool(_) => 2,
        SortKeyValue::Text(_) => 3,
        SortKeyValue::Error(_) => 4,
    }
}

/// 升序语义的类型化比较（空值不在此处理）。
/// 文本采用「小写字典序 + 原串兜底」的确定性比较；不引入 ICU 区域排序，
/// 因此中文按 Unicode 码位而非拼音排序（与 Excel 区域设置排序存在已知差异）。
fn compare_sort_values(a: &SortKeyValue, b: &SortKeyValue) -> Ordering {
    match (a, b) {
        (SortKeyValue::Number(x), SortKeyValue::Number(y)) => {
            x.partial_cmp(y).unwrap_or(Ordering::Equal)
        }
        (SortKeyValue::Bool(x), SortKeyValue::Bool(y)) => x.cmp(y),
        (SortKeyValue::Text(x), SortKeyValue::Text(y)) => {
            let lx = x.to_lowercase();
            let ly = y.to_lowercase();
            lx.cmp(&ly).then_with(|| x.cmp(y))
        }
        (SortKeyValue::Error(x), SortKeyValue::Error(y)) => x.cmp(y),
        _ => sort_value_type_order(a).cmp(&sort_value_type_order(b)),
    }
}

/// 多键行比较：空值在升序与降序下都排在末尾（与 Excel 行为一致）。
fn compare_sort_rows(
    a: &[SortKeyValue],
    b: &[SortKeyValue],
    keys: &[XlsxSortKey],
) -> Ordering {
    for (idx, key) in keys.iter().enumerate() {
        let av = a.get(idx).unwrap_or(&SortKeyValue::Empty);
        let bv = b.get(idx).unwrap_or(&SortKeyValue::Empty);
        let ord = match (av, bv) {
            (SortKeyValue::Empty, SortKeyValue::Empty) => Ordering::Equal,
            (SortKeyValue::Empty, _) => Ordering::Greater,
            (_, SortKeyValue::Empty) => Ordering::Less,
            _ => {
                let base = compare_sort_values(av, bv);
                if key.ascending {
                    base
                } else {
                    base.reverse()
                }
            }
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    Ordering::Equal
}

/// 目标格与源格在「值 / 公式 / 样式」上是否完全一致（一致则无需补丁）。
fn sort_cells_equivalent(src: Option<&XlsxCell>, dst: Option<&XlsxCell>) -> bool {
    match (src, dst) {
        (None, None) => true,
        (Some(s), Some(d)) => {
            s.formula.is_none()
                && d.formula.is_none()
                && s.value == d.value
                && s.style_index == d.style_index
        }
        _ => false,
    }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-321
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetIdSortRangeKeysAndHeaderFlag | out=XlsxMutationResultWithSingleSortTransaction | effect=memory | does_not=rely_on_frontend_tile_snapshot_or_write_disk_directly
 */
/// 在权威会话内对矩形范围排序（BR-ED-DATA-011）。
///
/// - 数据源固定为「磁盘基线 + 未保存增量」，与前端 tile 是否加载无关，杜绝把未加载格当空值；
/// - 范围含合并单元格时返回 `XLSX_SORT_MERGED_CONFLICT`（先取消合并，与 Excel 行为对齐）；
/// - 公式随行移动时按相对行引用平移（`$` 锁定行不动，越界转 `#REF!`）；
/// - 样式跟随数据移动；整次排序压入单条 journal 事务，逆补丁由排序前内存快照构造，不受磁盘回读预算限制；
/// - 响应中的 `affected_cells` 最多回传 `MAX_SORT_AFFECTED_CELLS` 格（前端以视口整段重读为准，不依赖全量回传）。
/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-345
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetPivotTableLocationRefsAndTargetRange | out=ProtectionDecisionForDestructiveRangeOperation | effect=none | does_not=blockReadsOrReferencesToPivotCells
 */
fn pivot_area_hit_tables(
    pivot_tables: &[crate::doc::xlsx_styles::XlsxPivotTableMeta],
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
) -> Option<(String, String)> {
    for pivot in pivot_tables {
        let Some(range) = crate::doc::native_xlsx::parse_a1_range(&pivot.location_ref) else {
            continue;
        };
        if range.start_row <= end_row
            && range.end_row >= start_row
            && range.start_col <= end_col
            && range.end_col >= start_col
        {
            return Some((pivot.name.clone(), pivot.location_ref.clone()));
        }
    }
    None
}

fn pivot_area_hit(
    sheet: &crate::doc::native_xlsx::XlsxSheetMeta,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
) -> Option<(String, String)> {
    pivot_area_hit_tables(&sheet.pivot_tables, start_row, end_row, start_col, end_col)
}

fn pivot_area_protected(name: &str, location: &str) -> IpcError {
    IpcError::new(
        "XLSX_PIVOT_AREA_PROTECTED",
        &format!(
            "目标区域与数据透视表「{name}」输出区（{location}）重叠；透视表区域为只读保护区，请先移动或删除透视表，或选择其他区域"
        ),
        false,
        false,
    )
}

pub fn sort_range_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    range: XlsxSortRange,
    keys: &[XlsxSortKey],
    has_header: bool,
) -> Result<XlsxMutationResult, IpcError> {
    if range.start_row > range.end_row || range.start_col > range.end_col {
        return Err(IpcError::new(
            "ED_XLSX_SORT_RANGE_INVALID",
            "排序范围起点不能大于终点",
            false,
            false,
        ));
    }
    if range.end_row >= MAX_XLSX_ROWS || range.end_col >= MAX_XLSX_COLS {
        return Err(IpcError::new(
            "ED_XLSX_SORT_RANGE_INVALID",
            "排序范围超出工作表边界",
            false,
            false,
        ));
    }
    if keys.is_empty() {
        return Err(IpcError::new(
            "ED_XLSX_SORT_KEYS_REQUIRED",
            "排序至少需要一个排序列",
            false,
            false,
        ));
    }
    let range_width = range.end_col - range.start_col + 1;
    for key in keys {
        if key.col_offset >= range_width {
            return Err(IpcError::new(
                "ED_XLSX_SORT_KEYS_INVALID",
                &format!("排序列偏移 {} 超出选区列数 {}", key.col_offset, range_width),
                false,
                false,
            ));
        }
    }

    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let session_revision = {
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
        let sheet = ses
            .overview
            .sheets
            .iter()
            .find(|s| s.sheet_id == sheet_id)
            .ok_or_else(|| {
                IpcError::new(
                    "DOC_XLSX_SHEET_NOT_FOUND",
                    &format!("未找到 sheetId={sheet_id} 的工作表"),
                    false,
                    false,
                )
            })?;
        if sheet.protected {
            return Err(IpcError::new(
                "DOC_XLSX_SHEET_PROTECTED",
                &format!("工作表「{}」处于保护状态，拒绝排序", sheet.name),
                false,
                false,
            ));
        }
        if let Some((name, location)) = pivot_area_hit(
            sheet,
            range.start_row,
            range.end_row,
            range.start_col,
            range.end_col,
        ) {
            return Err(pivot_area_protected(&name, &location));
        }
        if let Some(merged) = sheet.merges.iter().find(|m| {
            m.start_row <= range.end_row
                && m.end_row >= range.start_row
                && m.start_col <= range.end_col
                && m.end_col >= range.start_col
        }) {
            return Err(IpcError::new(
                "XLSX_SORT_MERGED_CONFLICT",
                &format!(
                    "排序范围包含合并单元格 {}，请先取消合并单元格后再排序",
                    merged.ref_a1
                ),
                false,
                false,
            ));
        }
        ses.revision
    };

    let row_count = (range.end_row - range.start_row + 1) as u64;
    let cell_count = row_count
        .saturating_mul((range.end_col - range.start_col + 1) as u64);
    if cell_count > MAX_SORT_CELLS {
        return Err(IpcError::new(
            "ED_XLSX_SORT_RANGE_TOO_LARGE",
            &format!(
                "排序范围包含 {cell_count} 个单元格，超过单次上限 {MAX_SORT_CELLS}；请缩小选区后再排序"
            ),
            false,
            false,
        ));
    }

    let snapshot = collect_session_range_cells(
        ws_root,
        workspace_id,
        rel_path,
        sheet_id,
        range.start_row,
        range.end_row,
        range.start_col,
        range.end_col,
        cell_count as usize,
    )?;
    if snapshot.truncated {
        return Err(IpcError::new(
            "ED_XLSX_SORT_RANGE_TOO_LARGE",
            "排序范围读取被截断，已中止以避免只排序部分数据",
            false,
            false,
        ));
    }
    if snapshot.revision != session_revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }

    let mut cells = snapshot.cells;
    crate::doc::xlsx_formula::evaluate_sheet_cells(&mut cells);

    let first_data_row = if has_header {
        range.start_row.saturating_add(1)
    } else {
        range.start_row
    };
    let sort_rows: Vec<u32> = if first_data_row > range.end_row {
        Vec::new()
    } else {
        (first_data_row..=range.end_row).collect()
    };

    if sort_rows.len() <= 1 {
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
        return Ok(XlsxMutationResult {
            session: ses.snapshot(),
            idempotent_hit: true,
            affected_cells: Vec::new(),
        });
    }

    let keys_by_row: Vec<Vec<SortKeyValue>> = sort_rows
        .iter()
        .map(|&row| {
            keys.iter()
                .map(|key| sort_key_value(cells.get(&(row, range.start_col + key.col_offset))))
                .collect()
        })
        .collect();
    let mut order: Vec<usize> = (0..sort_rows.len()).collect();
    order.sort_by(|&left, &right| {
        compare_sort_rows(&keys_by_row[left], &keys_by_row[right], keys)
            .then_with(|| sort_rows[left].cmp(&sort_rows[right]))
    });
    let sorted_rows: Vec<u32> = order.iter().map(|&idx| sort_rows[idx]).collect();
    if sorted_rows == sort_rows {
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
        return Ok(XlsxMutationResult {
            session: ses.snapshot(),
            idempotent_hit: true,
            affected_cells: Vec::new(),
        });
    }

    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    let mut inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut affected_cells: Vec<XlsxAffectedCell> = Vec::new();

    for (idx, &dst_row) in sort_rows.iter().enumerate() {
        let src_row = sorted_rows[idx];
        if src_row == dst_row {
            continue;
        }
        let delta_row = dst_row as i64 - src_row as i64;
        for col in range.start_col..=range.end_col {
            let src = cells.get(&(src_row, col));
            let dst = cells.get(&(dst_row, col));
            if sort_cells_equivalent(src, dst) {
                continue;
            }
            let src_style = src.and_then(|cell| cell.style_index);
            let dst_style = dst.and_then(|cell| cell.style_index);

            let content_action = match src {
                Some(cell) => {
                    if let Some(formula) = &cell.formula {
                        XlsxCellPatchOp::SetFormula {
                            formula: crate::doc::xlsx_formula::shift_formula_rows_for_move(
                                formula,
                                delta_row as i32,
                            ),
                        }
                    } else if !matches!(cell.value, XlsxCellValue::Empty) {
                        XlsxCellPatchOp::SetValue {
                            value: cell.value.clone(),
                        }
                    } else {
                        XlsxCellPatchOp::Clear
                    }
                }
                None => XlsxCellPatchOp::Clear,
            };
            let has_content = match src {
                Some(cell) => {
                    cell.formula.is_some() || !matches!(cell.value, XlsxCellValue::Empty)
                }
                None => false,
            };
            patches.push(XlsxCellPatch {
                sheet_id: sheet_id.to_string(),
                row: dst_row,
                col,
                action: content_action.clone(),
            });
            if src_style != dst_style {
                if let Some(style_index) = src_style {
                    patches.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: dst_row,
                        col,
                        action: XlsxCellPatchOp::SetStyle { style_index },
                    });
                } else if has_content {
                    // 内容带走了目标格原有样式，需显式归零以让样式跟随源行。
                    patches.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: dst_row,
                        col,
                        action: XlsxCellPatchOp::SetStyle { style_index: 0 },
                    });
                }
            }
            if affected_cells.len() < MAX_SORT_AFFECTED_CELLS {
                affected_cells.push(action_to_affected(
                    sheet_id,
                    dst_row,
                    col,
                    src_style,
                    &content_action,
                ));
            }

            // 逆操作直接使用排序前的内存快照，避免 5 万格磁盘回读预算截断。
            match dst {
                Some(cell) => {
                    let inverse_action = if let Some(formula) = &cell.formula {
                        XlsxCellPatchOp::SetFormula {
                            formula: formula.clone(),
                        }
                    } else if !matches!(cell.value, XlsxCellValue::Empty) {
                        XlsxCellPatchOp::SetValue {
                            value: cell.value.clone(),
                        }
                    } else {
                        XlsxCellPatchOp::Clear
                    };
                    inverse_patches.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: dst_row,
                        col,
                        action: inverse_action,
                    });
                    if src_style != dst_style {
                        inverse_patches.push(XlsxCellPatch {
                            sheet_id: sheet_id.to_string(),
                            row: dst_row,
                            col,
                            action: XlsxCellPatchOp::SetStyle {
                                style_index: dst_style.unwrap_or(0),
                            },
                        });
                    }
                }
                None => {
                    inverse_patches.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: dst_row,
                        col,
                        action: XlsxCellPatchOp::Clear,
                    });
                    if src_style != dst_style {
                        inverse_patches.push(XlsxCellPatch {
                            sheet_id: sheet_id.to_string(),
                            row: dst_row,
                            col,
                            action: XlsxCellPatchOp::SetStyle { style_index: 0 },
                        });
                    }
                }
            }
        }
    }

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
    if ses.revision != session_revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }

    ses.journal.truncate(ses.undo_cursor);
    let next_revision = ses.revision + 1;
    let transaction = XlsxTransaction {
        tx_id: format!("xtx-sort-{}", uuid::Uuid::new_v4()),
        request_id: format!("sort-{}", uuid::Uuid::new_v4()),
        source: "manual".to_string(),
        base_revision: ses.revision,
        resulting_revision: next_revision,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
    };
    ses.journal.push(transaction);
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_revision;

    for patch in &patches {
        let coord = (patch.sheet_id.clone(), patch.row, patch.col);
        if let XlsxCellPatchOp::SetStyle { style_index } = patch.action {
            ses.style_overrides.insert(coord.clone(), style_index);
            if let Some(overlay) = ses.overlay.get_mut(&coord) {
                overlay.style_index = Some(style_index);
            }
        } else {
            let prev_style = ses
                .style_overrides
                .get(&coord)
                .copied()
                .or_else(|| ses.overlay.get(&coord).and_then(|o| o.style_index));
            ses.overlay.insert(
                coord,
                CellOverlay {
                    action: patch.action.clone(),
                    style_index: prev_style,
                },
            );
        }
    }

    let mut changed_by_sheet: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    for patch in &patches {
        if matches!(patch.action, XlsxCellPatchOp::SetStyle { .. }) {
            continue;
        }
        changed_by_sheet
            .entry(patch.sheet_id.clone())
            .or_default()
            .push((patch.row, patch.col));
    }
    let requests: Vec<SheetRecalcRequest> = changed_by_sheet
        .iter()
        .filter_map(|(sheet_id, changed)| build_recalc_request(ses, sheet_id, changed))
        .collect();
    let recalc_sheets = build_recalc_sheets(ses);
    let cache = ses.archive_cache.clone();
    let snapshot = ses.snapshot();
    drop(guard);

    recalculate_and_record(
        ws_root,
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected_cells,
        &recalc_sheets,
        cache,
    );

    Ok(XlsxMutationResult {
        session: snapshot,
        idempotent_hit: false,
        affected_cells,
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-322
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeyEditableXlsxRelPath | out=XlsxRecalculateResultWithPreservedJournalOverlayAndDirtyState | effect=fs,memory | does_not=advance_revision_or_drop_unsaved_edits
 */
/// 内存级重算：保留 `overlay` / `style_overrides` / `journal` / `revision` / `dirty`，
/// 仅按工作表重新扫描「磁盘基线 + 未保存增量」并执行一遍公式求值，用于替代早期的强制重载。
/// 求值结果不被会话缓存（读取路径本身按需求值），因此本命令只推进前端视口重读，不改变权威状态。
pub fn recalculate_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
) -> Result<XlsxRecalculateResult, IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (snapshot, sheets, overlay_bounds) = {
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
        // 未保存增量可能落在磁盘 used range 之外（如空白表新输入），扫描范围需取二者并集。
        let mut bounds: HashMap<String, (u32, u32)> = HashMap::new();
        for ((sid, r, c), _) in ses.overlay.iter() {
            let entry = bounds.entry(sid.clone()).or_insert((0, 0));
            entry.0 = entry.0.max(*r);
            entry.1 = entry.1.max(*c);
        }
        for ((sid, r, c), _) in ses.style_overrides.iter() {
            let entry = bounds.entry(sid.clone()).or_insert((0, 0));
            entry.0 = entry.0.max(*r);
            entry.1 = entry.1.max(*c);
        }
        (ses.snapshot(), ses.overview.sheets.clone(), bounds)
    };

    let mut scanned_cells = 0usize;
    let mut scanned_sheets = 0usize;
    let mut verified_formulas = 0usize;
    let mut unsupported_formulas = 0usize;
    let mut error_formulas = 0usize;
    let mut truncated = sheets.len() > RECALC_SHEET_LIMIT;

    for sheet in sheets.iter().take(RECALC_SHEET_LIMIT) {
        let (overlay_row, overlay_col) = overlay_bounds
            .get(&sheet.sheet_id)
            .copied()
            .unwrap_or((0, 0));
        let end_row = sheet.row_count.max(overlay_row + 1);
        let end_col = sheet.col_count.max(overlay_col + 1);
        if end_row == 0 || end_col == 0 {
            continue;
        }
        let remaining = RECALC_TOTAL_CELL_BUDGET.saturating_sub(scanned_cells);
        if remaining == 0 {
            truncated = true;
            break;
        }
        let budget = remaining.min(RECALC_PER_SHEET_BUDGET);
        match collect_session_range_cells(
            ws_root,
            workspace_id,
            &rel,
            &sheet.sheet_id,
            0,
            end_row.saturating_sub(1),
            0,
            end_col.saturating_sub(1),
            budget,
        ) {
            Ok(mut range) => {
                truncated = truncated || range.truncated;
                scanned_cells += range.cells.len();
                scanned_sheets += 1;
                crate::doc::xlsx_formula::evaluate_sheet_cells(&mut range.cells);
                for cell in range.cells.values() {
                    if cell.formula.is_none() {
                        continue;
                    }
                    match cell.cache_state {
                        Some(FormulaCacheState::Verified) => verified_formulas += 1,
                        Some(FormulaCacheState::Error) => error_formulas += 1,
                        _ => unsupported_formulas += 1,
                    }
                }
            }
            Err(error) => {
                if scanned_sheets == 0 {
                    return Err(error);
                }
                truncated = true;
                break;
            }
        }
    }

    Ok(XlsxRecalculateResult {
        session: snapshot,
        scanned_sheets,
        verified_formulas,
        unsupported_formulas,
        error_formulas,
        truncated,
    })
}

/// CSV 导出结果（全表权威数据，非视口快照）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxCsvExportResult {
    pub csv: String,
    pub rows: usize,
    pub cols: usize,
    pub truncated: bool,
}

fn chars_eq_ignore_case(a: char, b: char) -> bool {
    a == b || a.to_lowercase().eq(b.to_lowercase())
}

/// 大小写不敏感的子串替换（保持其余字符原样）；无命中返回 None。
fn replace_case_insensitive(haystack: &str, needle: &str, replacement: &str) -> Option<String> {
    let hay: Vec<char> = haystack.chars().collect();
    let pat: Vec<char> = needle.chars().collect();
    if pat.is_empty() || hay.len() < pat.len() {
        return None;
    }
    let mut out = String::with_capacity(haystack.len());
    let mut index = 0usize;
    let mut changed = false;
    while index < hay.len() {
        let matched = index + pat.len() <= hay.len()
            && hay[index..index + pat.len()]
                .iter()
                .zip(pat.iter())
                .all(|(left, right)| chars_eq_ignore_case(*left, *right));
        if matched {
            out.push_str(replacement);
            index += pat.len();
            changed = true;
        } else {
            out.push(hay[index]);
            index += 1;
        }
    }
    changed.then_some(out)
}

fn is_plain_decimal(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    let mut index = 0usize;
    if index < bytes.len() && bytes[index] == b'-' {
        index += 1;
    }
    let int_start = index;
    while index < bytes.len() && bytes[index].is_ascii_digit() {
        index += 1;
    }
    if index == int_start {
        return false;
    }
    if index < bytes.len() && bytes[index] == b'.' {
        index += 1;
        let frac_start = index;
        while index < bytes.len() && bytes[index].is_ascii_digit() {
            index += 1;
        }
        if index == frac_start {
            return false;
        }
    }
    index == bytes.len()
}

fn has_leading_zero_integer(raw: &str) -> bool {
    let digits = raw.strip_prefix('-').unwrap_or(raw);
    digits.len() > 1
        && digits.starts_with('0')
        && digits[1..].chars().all(|ch| ch.is_ascii_digit())
}

/// 与前端 `normalizeRawInputToPatch` 对齐的输入归一化（保留前导零文本、公式与布尔）。
fn replace_input_to_action(raw: &str) -> XlsxCellPatchOp {
    if raw.is_empty() {
        return XlsxCellPatchOp::Clear;
    }
    if raw.starts_with('=') && raw.len() > 1 {
        return XlsxCellPatchOp::SetFormula {
            formula: raw.to_string(),
        };
    }
    if let Some(rest) = raw.strip_prefix('\'') {
        return XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Text(rest.to_string()),
        };
    }
    let trimmed = raw.trim();
    let upper = trimmed.to_ascii_uppercase();
    if upper == "TRUE" || upper == "FALSE" {
        return XlsxCellPatchOp::SetValue {
            value: XlsxCellValue::Bool(upper == "TRUE"),
        };
    }
    if !has_leading_zero_integer(trimmed) && is_plain_decimal(trimmed) {
        if let Ok(number) = trimmed.parse::<f64>() {
            if number.is_finite() {
                return XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(number),
                };
            }
        }
    }
    XlsxCellPatchOp::SetValue {
        value: XlsxCellValue::Text(raw.to_string()),
    }
}

/// 单元格的「可编辑文本」：公式带 `=`，数值按最短十进制，布尔 TRUE/FALSE。
fn cell_edit_text(cell: &XlsxCell) -> Option<String> {
    if let Some(formula) = &cell.formula {
        return Some(if formula.starts_with('=') {
            formula.clone()
        } else {
            format!("={formula}")
        });
    }
    match &cell.value {
        XlsxCellValue::Empty => None,
        XlsxCellValue::Text(text) => Some(text.clone()),
        XlsxCellValue::Number(number) => Some(if number.fract() == 0.0 && number.abs() < 1e15 {
            format!("{}", *number as i64)
        } else {
            number.to_string()
        }),
        XlsxCellValue::Bool(value) => Some(if *value { "TRUE" } else { "FALSE" }.to_string()),
        XlsxCellValue::Error(error) => Some(error.clone()),
    }
}

fn sheet_operation_bounds(
    ses: &XlsxSession,
    sheet_id: &str,
) -> Result<(u32, u32), IpcError> {
    let request = build_recalc_request(ses, sheet_id, &[]).ok_or_else(|| {
        IpcError::new(
            "DOC_XLSX_SHEET_NOT_FOUND",
            &format!("未找到 sheetId={sheet_id} 的工作表"),
            false,
            false,
        )
    })?;
    Ok((request.end_row, request.end_col))
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-330
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetIdQueryAndReplacement | out=XlsxMutationResultFromFullSheetReplaceTransaction | effect=memory | does_not=limitToLoadedViewportOrWriteDiskDirectly
 */
/// 全表大小写不敏感替换：以权威会话（磁盘基线 + 未保存增量）为范围，单条事务支持一步撤销。
pub fn replace_all_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    query: &str,
    replacement: &str,
) -> Result<XlsxMutationResult, IpcError> {
    let needle = query.trim();
    if needle.is_empty() {
        return Err(IpcError::new(
            "ED_XLSX_REPLACE_QUERY_REQUIRED",
            "替换内容不能为空",
            false,
            false,
        ));
    }
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    let (end_row, end_col, revision, pivot_tables) = {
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
        let (end_row, end_col) = sheet_operation_bounds(ses, sheet_id)?;
        let pivot_tables = ses
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == sheet_id)
            .map(|sheet| sheet.pivot_tables.clone())
            .unwrap_or_default();
        (end_row, end_col, ses.revision, pivot_tables)
    };
    let budget = (((end_row as u64) + 1).saturating_mul((end_col as u64) + 1))
        .min(1_000_000)
        .max(1) as usize;
    let snapshot = collect_session_range_cells(
        ws_root,
        workspace_id,
        rel_path,
        sheet_id,
        0,
        end_row,
        0,
        end_col,
        budget,
    )?;
    if snapshot.truncated && budget >= 1_000_000 {
        return Err(IpcError::new(
            "ED_XLSX_OPERATION_TOO_LARGE",
            "工作表单元格数量超过单次全表操作上限，请缩小数据范围后再试",
            false,
            false,
        ));
    }
    if snapshot.revision != revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }

    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    let mut inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut affected_cells: Vec<XlsxAffectedCell> = Vec::new();
    let mut changed: Vec<(u32, u32)> = Vec::new();
    for (&(row, col), cell) in &snapshot.cells {
        let Some(text) = cell_edit_text(cell) else {
            continue;
        };
        let Some(replaced) = replace_case_insensitive(&text, needle, replacement) else {
            continue;
        };
        if replaced == text {
            continue;
        }
        let action = replace_input_to_action(&replaced);
        patches.push(XlsxCellPatch {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            action: action.clone(),
        });
        let inverse_action = if let Some(formula) = &cell.formula {
            XlsxCellPatchOp::SetFormula {
                formula: formula.clone(),
            }
        } else if matches!(cell.value, XlsxCellValue::Empty) {
            XlsxCellPatchOp::Clear
        } else {
            XlsxCellPatchOp::SetValue {
                value: cell.value.clone(),
            }
        };
        inverse_patches.push(XlsxCellPatch {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            action: inverse_action,
        });
        affected_cells.push(action_to_affected(sheet_id, row, col, cell.style_index, &action));
        changed.push((row, col));
    }

    for patch in &patches {
        if let Some((name, location)) =
            pivot_area_hit_tables(&pivot_tables, patch.row, patch.row, patch.col, patch.col)
        {
            return Err(pivot_area_protected(&name, &location));
        }
    }

    if patches.is_empty() {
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
        return Ok(XlsxMutationResult {
            session: ses.snapshot(),
            idempotent_hit: true,
            affected_cells: Vec::new(),
        });
    }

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
    if ses.revision != revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }
    ses.journal.truncate(ses.undo_cursor);
    let next_revision = ses.revision + 1;
    ses.journal.push(XlsxTransaction {
        tx_id: format!("xtx-replace-{}", uuid::Uuid::new_v4()),
        request_id: format!("replace-{}", uuid::Uuid::new_v4()),
        source: "manual".to_string(),
        base_revision: ses.revision,
        resulting_revision: next_revision,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
    });
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_revision;
    for patch in &patches {
        let coord = (patch.sheet_id.clone(), patch.row, patch.col);
        let prev_style = ses
            .style_overrides
            .get(&coord)
            .copied()
            .or_else(|| ses.overlay.get(&coord).and_then(|overlay| overlay.style_index))
            .or_else(|| snapshot.cells.get(&(patch.row, patch.col)).and_then(|c| c.style_index));
        ses.overlay.insert(
            coord,
            CellOverlay {
                action: patch.action.clone(),
                style_index: prev_style,
            },
        );
    }
    let mut changed_by_sheet: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    changed_by_sheet.insert(sheet_id.to_string(), changed);
    let requests: Vec<SheetRecalcRequest> = changed_by_sheet
        .iter()
        .filter_map(|(sid, coords)| build_recalc_request(ses, sid, coords))
        .collect();
    let recalc_sheets = build_recalc_sheets(ses);
    let cache = ses.archive_cache.clone();
    let out_snapshot = ses.snapshot();
    drop(guard);

    recalculate_and_record(
        ws_root,
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected_cells,
        &recalc_sheets,
        cache,
    );

    Ok(XlsxMutationResult {
        session: out_snapshot,
        idempotent_hit: false,
        affected_cells,
    })
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-331
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetId | out=FullSheetCsvText | effect=none | does_not=limitToLoadedViewportOrMutateSession
 */
/// 以权威会话数据导出整张工作表为 RFC-4180 CSV（带 UTF-8 BOM；行上限 10000、列上限 128）。
pub fn export_sheet_csv(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
) -> Result<XlsxCsvExportResult, IpcError> {
    const MAX_EXPORT_ROWS: u32 = 10_000;
    const MAX_EXPORT_COLS: u32 = 128;
    let (end_row, end_col) = {
        let key = (workspace_id.to_string(), normalize_rel(rel_path));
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
        sheet_operation_bounds(ses, sheet_id)?
    };
    let truncated = end_row >= MAX_EXPORT_ROWS || end_col >= MAX_EXPORT_COLS;
    let limited_end_row = end_row.min(MAX_EXPORT_ROWS.saturating_sub(1));
    let limited_end_col = end_col.min(MAX_EXPORT_COLS.saturating_sub(1));
    let budget = ((limited_end_row as u64) + 1)
        .saturating_mul((limited_end_col as u64) + 1)
        .min(1_000_000)
        .max(1) as usize;
    let snapshot = collect_session_range_cells(
        ws_root,
        workspace_id,
        rel_path,
        sheet_id,
        0,
        limited_end_row,
        0,
        limited_end_col,
        budget,
    )?;

    let mut lines: Vec<String> = Vec::new();
    for row in 0..=limited_end_row {
        let mut fields: Vec<String> = Vec::new();
        let mut has_value = false;
        for col in 0..=limited_end_col {
            let text = snapshot
                .cells
                .get(&(row, col))
                .and_then(cell_edit_text)
                .unwrap_or_default();
            if !text.is_empty() {
                has_value = true;
            }
            let escaped = if text.contains(',')
                || text.contains('"')
                || text.contains('\n')
                || text.contains('\r')
            {
                format!("\"{}\"", text.replace('"', "\"\""))
            } else {
                text
            };
            fields.push(escaped);
        }
        if !has_value {
            continue;
        }
        while fields.last().map(String::is_empty).unwrap_or(false) {
            fields.pop();
        }
        lines.push(fields.join(","));
    }
    let csv = format!("\u{FEFF}{}", lines.join("\r\n"));
    Ok(XlsxCsvExportResult {
        csv,
        rows: lines.len(),
        cols: (limited_end_col + 1) as usize,
        truncated,
    })
}

/// 去重结果：`mutation` 为单事务结果，另带删除行数与表头判定，供前端提示。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxDuplicateRemovalResult {
    pub mutation: XlsxMutationResult,
    pub removed: usize,
    pub kept: usize,
    pub has_header: bool,
}

/// 为「把 src_row 整行搬到 dst_row」生成正向补丁、逆补丁、受影响格与触及坐标。
fn build_row_move_patches(
    sheet_id: &str,
    dst_row: u32,
    src_row: u32,
    start_col: u32,
    end_col: u32,
    cells: &HashMap<(u32, u32), XlsxCell>,
) -> (
    Vec<XlsxCellPatch>,
    Vec<XlsxCellPatch>,
    Vec<XlsxAffectedCell>,
    Vec<(u32, u32)>,
) {
    let mut patches = Vec::new();
    let mut inverse = Vec::new();
    let mut affected = Vec::new();
    let mut touched = Vec::new();
    let delta_row = dst_row as i64 - src_row as i64;
    for col in start_col..=end_col {
        let src = cells.get(&(src_row, col));
        let dst = cells.get(&(dst_row, col));
        if sort_cells_equivalent(src, dst) {
            continue;
        }
        let src_style = src.and_then(|cell| cell.style_index);
        let dst_style = dst.and_then(|cell| cell.style_index);
        let content_action = match src {
            Some(cell) => {
                if let Some(formula) = &cell.formula {
                    XlsxCellPatchOp::SetFormula {
                        formula: crate::doc::xlsx_formula::shift_formula_rows_for_move(
                            formula,
                            delta_row as i32,
                        ),
                    }
                } else if !matches!(cell.value, XlsxCellValue::Empty) {
                    XlsxCellPatchOp::SetValue {
                        value: cell.value.clone(),
                    }
                } else {
                    XlsxCellPatchOp::Clear
                }
            }
            None => XlsxCellPatchOp::Clear,
        };
        let has_content = match src {
            Some(cell) => cell.formula.is_some() || !matches!(cell.value, XlsxCellValue::Empty),
            None => false,
        };
        patches.push(XlsxCellPatch {
            sheet_id: sheet_id.to_string(),
            row: dst_row,
            col,
            action: content_action.clone(),
        });
        if src_style != dst_style {
            if let Some(style_index) = src_style {
                patches.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row: dst_row,
                    col,
                    action: XlsxCellPatchOp::SetStyle { style_index },
                });
            } else if has_content {
                patches.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row: dst_row,
                    col,
                    action: XlsxCellPatchOp::SetStyle { style_index: 0 },
                });
            }
        }
        affected.push(action_to_affected(sheet_id, dst_row, col, src_style, &content_action));
        touched.push((dst_row, col));
        match dst {
            Some(cell) => {
                inverse.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row: dst_row,
                    col,
                    action: if let Some(formula) = &cell.formula {
                        XlsxCellPatchOp::SetFormula {
                            formula: formula.clone(),
                        }
                    } else if matches!(cell.value, XlsxCellValue::Empty) {
                        XlsxCellPatchOp::Clear
                    } else {
                        XlsxCellPatchOp::SetValue {
                            value: cell.value.clone(),
                        }
                    },
                });
                if src_style != dst_style {
                    inverse.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: dst_row,
                        col,
                        action: XlsxCellPatchOp::SetStyle {
                            style_index: dst_style.unwrap_or(0),
                        },
                    });
                }
            }
            None => {
                inverse.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row: dst_row,
                    col,
                    action: XlsxCellPatchOp::Clear,
                });
                if src_style != dst_style {
                    inverse.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: dst_row,
                        col,
                        action: XlsxCellPatchOp::SetStyle { style_index: 0 },
                    });
                }
            }
        }
    }
    (patches, inverse, affected, touched)
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-332
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionKeySheetIdRangeAndHeaderFlag | out=XlsxDuplicateRemovalResultWithShiftedRowsAndUndoJournal | effect=memory | does_not=limitToLoadedViewportOrClearOnlyWithoutShift
 */
/// 全表去重：按选中列判定重复行，删除重复行并把后续行上移（样式与公式引用随行移动），单事务可撤销。
#[allow(clippy::too_many_arguments)]
pub fn remove_duplicates_in_session(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    has_header: bool,
) -> Result<XlsxDuplicateRemovalResult, IpcError> {
    if start_row > end_row || start_col > end_col {
        return Err(IpcError::new(
            "ED_XLSX_DEDUPE_RANGE_INVALID",
            "去重范围起点不能大于终点",
            false,
            false,
        ));
    }
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    let (revision, bounds, pivot_hit) = {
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
        let bounds = sheet_operation_bounds(ses, sheet_id)?;
        let sheet = ses
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == sheet_id);
        let hit = sheet.and_then(|sheet| {
            pivot_area_hit(sheet, start_row, end_row, start_col, end_col)
        });
        (ses.revision, bounds, hit)
    };
    if let Some((name, location)) = pivot_hit {
        return Err(pivot_area_protected(&name, &location));
    }
    let end_row = end_row.min(bounds.0);
    let end_col = end_col.min(bounds.1);
    if start_row > end_row || start_col > end_col {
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
        return Ok(XlsxDuplicateRemovalResult {
            mutation: XlsxMutationResult {
                session: ses.snapshot(),
                idempotent_hit: true,
                affected_cells: Vec::new(),
            },
            removed: 0,
            kept: 0,
            has_header,
        });
    }
    let budget = (((end_row - start_row) as u64 + 1)
        .saturating_mul((end_col - start_col) as u64 + 1))
    .min(1_000_000)
    .max(1) as usize;
    let snapshot = collect_session_range_cells(
        ws_root,
        workspace_id,
        rel_path,
        sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        budget,
    )?;
    if snapshot.revision != revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }

    let first_data_row = if has_header {
        start_row.saturating_add(1)
    } else {
        start_row
    };
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut kept_rows: Vec<u32> = Vec::new();
    let mut removed = 0usize;
    for row in first_data_row..=end_row {
        let mut parts: Vec<String> = Vec::new();
        let mut all_empty = true;
        for col in start_col..=end_col {
            let text = snapshot
                .cells
                .get(&(row, col))
                .and_then(cell_edit_text)
                .unwrap_or_default();
            if !text.is_empty() {
                all_empty = false;
            }
            parts.push(text);
        }
        if all_empty || seen.insert(parts.join("\u{1}")) {
            kept_rows.push(row);
        } else {
            removed += 1;
        }
    }

    if removed == 0 {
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
        return Ok(XlsxDuplicateRemovalResult {
            mutation: XlsxMutationResult {
                session: ses.snapshot(),
                idempotent_hit: true,
                affected_cells: Vec::new(),
            },
            removed: 0,
            kept: kept_rows.len(),
            has_header,
        });
    }

    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    let mut inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut affected_cells: Vec<XlsxAffectedCell> = Vec::new();
    let mut touched: std::collections::HashSet<(u32, u32)> = std::collections::HashSet::new();
    for (offset, &src_row) in kept_rows.iter().enumerate() {
        let dst_row = first_data_row + offset as u32;
        if src_row == dst_row {
            continue;
        }
        let (forward, inverse, affected, coords) = build_row_move_patches(
            sheet_id,
            dst_row,
            src_row,
            start_col,
            end_col,
            &snapshot.cells,
        );
        patches.extend(forward);
        inverse_patches.extend(inverse);
        affected_cells.extend(affected);
        touched.extend(coords);
    }
    let tail_start = first_data_row + kept_rows.len() as u32;
    for tail_row in tail_start..=end_row {
        for col in start_col..=end_col {
            let Some(cell) = snapshot.cells.get(&(tail_row, col)) else {
                continue;
            };
            if matches!(cell.value, XlsxCellValue::Empty)
                && cell.formula.is_none()
                && cell.style_index.is_none()
            {
                continue;
            }
            patches.push(XlsxCellPatch {
                sheet_id: sheet_id.to_string(),
                row: tail_row,
                col,
                action: XlsxCellPatchOp::Clear,
            });
            if cell.style_index.is_some() {
                patches.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row: tail_row,
                    col,
                    action: XlsxCellPatchOp::SetStyle { style_index: 0 },
                });
            }
            affected_cells.push(action_to_affected(
                sheet_id,
                tail_row,
                col,
                None,
                &XlsxCellPatchOp::Clear,
            ));
            touched.insert((tail_row, col));
            inverse_patches.push(XlsxCellPatch {
                sheet_id: sheet_id.to_string(),
                row: tail_row,
                col,
                action: if let Some(formula) = &cell.formula {
                    XlsxCellPatchOp::SetFormula {
                        formula: formula.clone(),
                    }
                } else if matches!(cell.value, XlsxCellValue::Empty) {
                    XlsxCellPatchOp::Clear
                } else {
                    XlsxCellPatchOp::SetValue {
                        value: cell.value.clone(),
                    }
                },
            });
            if let Some(style_index) = cell.style_index {
                inverse_patches.push(XlsxCellPatch {
                    sheet_id: sheet_id.to_string(),
                    row: tail_row,
                    col,
                    action: XlsxCellPatchOp::SetStyle { style_index },
                });
            }
        }
    }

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
    if ses.revision != revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }
    ses.journal.truncate(ses.undo_cursor);
    let next_revision = ses.revision + 1;
    ses.journal.push(XlsxTransaction {
        tx_id: format!("xtx-dedupe-{}", uuid::Uuid::new_v4()),
        request_id: format!("dedupe-{}", uuid::Uuid::new_v4()),
        source: "manual".to_string(),
        base_revision: ses.revision,
        resulting_revision: next_revision,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
    });
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_revision;
    for patch in &patches {
        let coord = (patch.sheet_id.clone(), patch.row, patch.col);
        if let XlsxCellPatchOp::SetStyle { style_index } = patch.action {
            ses.style_overrides.insert(coord.clone(), style_index);
            if let Some(overlay) = ses.overlay.get_mut(&coord) {
                overlay.style_index = Some(style_index);
            }
        } else {
            let prev_style = ses
                .style_overrides
                .get(&coord)
                .copied()
                .or_else(|| ses.overlay.get(&coord).and_then(|overlay| overlay.style_index))
                .or_else(|| {
                    snapshot
                        .cells
                        .get(&(patch.row, patch.col))
                        .and_then(|cell| cell.style_index)
                });
            ses.overlay.insert(
                coord,
                CellOverlay {
                    action: patch.action.clone(),
                    style_index: prev_style,
                },
            );
        }
    }
    let mut changed_by_sheet: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    changed_by_sheet.insert(sheet_id.to_string(), touched.into_iter().collect());
    let requests: Vec<SheetRecalcRequest> = changed_by_sheet
        .iter()
        .filter_map(|(sid, coords)| build_recalc_request(ses, sid, coords))
        .collect();
    let recalc_sheets = build_recalc_sheets(ses);
    let cache = ses.archive_cache.clone();
    let out_snapshot = ses.snapshot();
    drop(guard);

    recalculate_and_record(
        ws_root,
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected_cells,
        &recalc_sheets,
        cache,
    );

    Ok(XlsxDuplicateRemovalResult {
        mutation: XlsxMutationResult {
            session: out_snapshot,
            idempotent_hit: false,
            affected_cells,
        },
        removed,
        kept: kept_rows.len(),
        has_header,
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
    let snap = open_or_get_session(ws_root, workspace_id, &rel, false, false)?;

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
        if let XlsxCellPatchOp::SetStyle { style_index } = p.action {
            if let Some(existing) = after_map.get_mut(&(p.row, p.col)) {
                existing.style_index = Some(style_index);
            } else {
                after_map.insert(
                    (p.row, p.col),
                    XlsxCell {
                        row: p.row,
                        col: p.col,
                        address: format_a1(p.row, p.col),
                        value: XlsxCellValue::Empty,
                        formula: None,
                        cache_state: None,
                        style_index: Some(style_index),
                    },
                );
            }
        } else {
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

        let snap = open_or_get_session(&dir, &ws_id, "quote.draft.xlsx", false, false).unwrap();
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
        let s0 = open_or_get_session(&root, ws_id, "m3.xlsx", true, false).unwrap();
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
        let reloaded = open_or_get_session(&root, ws_id, "m3.xlsx", true, false).unwrap();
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

        let s0 = open_or_get_session(&root, ws_id, "s1.xlsx", true, false).unwrap();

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
            None,
        )
        .unwrap();
        assert!(s_layout.dirty);
        assert_eq!(s_layout.overview.sheets[0].freeze_row, 1);
        assert_eq!(s_layout.overview.sheets[0].freeze_col, 2);

        let saved = save_session(&root, ws_id, "s1.xlsx", false).unwrap();
        assert!(!saved.session.dirty);

        let reloaded = open_or_get_session(&root, ws_id, "s1.xlsx", true, false).unwrap();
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

        let s0 = open_or_get_session(&root, ws_id, "s2.xlsx", true, false).unwrap();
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

        let reloaded = open_or_get_session(&root, ws_id, "s2.xlsx", true, false).unwrap();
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

        let _ = open_or_get_session(&root, ws_id, "s4.xlsx", true, false).unwrap();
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
                ..Default::default()
            }]),
            None,
        )
        .unwrap();
        save_session(&root, ws_id, "s4.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&root, ws_id, "s4.xlsx", true, false).unwrap();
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

    fn test_cell_number(cells: &[XlsxCell], row: u32, col: u32) -> f64 {
        match cells
            .iter()
            .find(|cell| cell.row == row && cell.col == col)
            .map(|cell| &cell.value)
        {
            Some(XlsxCellValue::Number(value)) => *value,
            other => panic!("expected number at ({row},{col}), got {other:?}"),
        }
    }

    fn test_cell_text(cells: &[XlsxCell], row: u32, col: u32) -> String {
        match cells
            .iter()
            .find(|cell| cell.row == row && cell.col == col)
            .map(|cell| &cell.value)
        {
            Some(XlsxCellValue::Text(value)) => value.clone(),
            other => panic!("expected text at ({row},{col}), got {other:?}"),
        }
    }

    fn test_cell_formula(cells: &[XlsxCell], row: u32, col: u32) -> String {
        cells
            .iter()
            .find(|cell| cell.row == row && cell.col == col)
            .and_then(|cell| cell.formula.clone())
            .unwrap_or_else(|| panic!("expected formula at ({row},{col})"))
    }

    /// 300 行夹具（列 A 序号、列 B 文本），用于验证排序不依赖前端已加载 tile。
    fn seed_300_row_session(
        dir: &std::path::Path,
        name: &str,
        ws_id: &str,
    ) {
        let blank = create_blank_xlsx_bytes(Some("大表")).unwrap();
        let mut seed = Vec::new();
        for row in 0..300u32 {
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((row + 1) as f64),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("R{}", row + 1)),
                },
            });
        }
        let (bytes, _) =
            crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        register_editable_xlsx(dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(dir, ws_id, name, false, false).unwrap();
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn sort_range_covers_rows_outside_loaded_viewport_and_undo_restores_all() {
        let dir = std::env::temp_dir().join(format!("binder-sort-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "large.draft.xlsx";
        let ws_id = format!("ws-sort-{}", uuid::Uuid::new_v4());
        seed_300_row_session(&dir, name, &ws_id);

        // 第 5 行（0-based 4）与第 280 行（0-based 279）先落入未保存增量，模拟真实脏数据。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-5",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 4,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(5000.0),
                },
            }],
        )
        .unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-280",
            1,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 279,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(8000.0),
                },
            }],
        )
        .unwrap();

        let before = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        let before_col_a: Vec<f64> = (0..300).map(|r| test_cell_number(&before.cells, r, 0)).collect();
        assert_eq!(test_cell_number(&before.cells, 4, 0), 5000.0);
        assert_eq!(test_cell_number(&before.cells, 279, 0), 8000.0);

        let sorted = sort_range_in_session(
            &dir,
            &ws_id,
            name,
            "1",
            XlsxSortRange {
                start_row: 0,
                end_row: 299,
                start_col: 0,
                end_col: 1,
            },
            &[XlsxSortKey {
                col_offset: 0,
                ascending: false,
            }],
            false,
        )
        .unwrap();
        assert!(!sorted.idempotent_hit);
        assert_eq!(sorted.session.revision, 3);
        assert!(sorted.session.dirty);
        assert!(sorted.session.can_undo);

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        let non_empty_a = after.cells.iter().filter(|cell| cell.col == 0).count();
        assert_eq!(non_empty_a, 300, "排序不得丢失任何一行的 A 列数据");
        let after_col_a: Vec<f64> = (0..300).map(|r| test_cell_number(&after.cells, r, 0)).collect();
        assert_eq!(after_col_a[0], 8000.0, "第 280 行应被排到顶部");
        assert_eq!(after_col_a[1], 5000.0, "第 5 行应排到第二行");
        assert_eq!(test_cell_text(&after.cells, 0, 1), "R280");
        assert_eq!(test_cell_text(&after.cells, 1, 1), "R5");

        let mut sorted_before = before_col_a.clone();
        sorted_before.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let mut sorted_after = after_col_a.clone();
        sorted_after.sort_by(|a, b| a.partial_cmp(b).unwrap());
        assert_eq!(sorted_before, sorted_after, "排序前后 A 列值集合必须完全一致");

        // 一次 ⌘Z 必须完整恢复排序前顺序（逆补丁来自内存快照，不受磁盘回读预算影响）。
        let undo = step_history(&dir, &ws_id, name, false).unwrap();
        assert_eq!(undo.session.revision, 4);
        let restored = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        let restored_col_a: Vec<f64> =
            (0..300).map(|r| test_cell_number(&restored.cells, r, 0)).collect();
        assert_eq!(restored_col_a, before_col_a, "撤销必须还原排序前的全部 300 行");
        assert_eq!(test_cell_text(&restored.cells, 4, 1), "R5");
        assert_eq!(test_cell_text(&restored.cells, 279, 1), "R280");

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn sort_range_shifts_relative_row_refs_and_keeps_absolute_refs() {
        let dir = std::env::temp_dir().join(format!("binder-sort-ref-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "refs.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("公式")).unwrap();
        let patches = vec![
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 2,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1+B1".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 3,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=$A$1+B1".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(2.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(20.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 2,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A2+B2".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 3,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=$A$1+B2".into(),
                },
            },
        ];
        let (bytes, _) =
            crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        let ws_id = format!("ws-sort-ref-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        sort_range_in_session(
            &dir,
            &ws_id,
            name,
            "1",
            XlsxSortRange {
                start_row: 0,
                end_row: 1,
                start_col: 0,
                end_col: 3,
            },
            &[XlsxSortKey {
                col_offset: 0,
                ascending: false,
            }],
            false,
        )
        .unwrap();

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 1, 0, 3, 100)
            .unwrap()
            .0;
        // 第 2 行（A2=2）上移到第 1 行：相对行引用 -1，绝对 `$A$1` 不变。
        assert_eq!(test_cell_formula(&after.cells, 0, 2), "A1+B1");
        assert_eq!(test_cell_formula(&after.cells, 0, 3), "$A$1+B1");
        assert_eq!(test_cell_formula(&after.cells, 1, 2), "A2+B2");
        assert_eq!(test_cell_formula(&after.cells, 1, 3), "$A$1+B2");
        // 求值结果随新位置重算：C1=A1+B1=2+20=22，C2=A2+B2=1+10=11。
        assert_eq!(test_cell_number(&after.cells, 0, 2), 22.0);
        assert_eq!(test_cell_number(&after.cells, 1, 2), 11.0);

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn recalculate_session_preserves_overlay_journal_and_dirty_state() {
        let dir = std::env::temp_dir().join(format!("binder-recalc-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "calc.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("重算")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-recalc-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-a1",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(5.0),
                },
            }],
        )
        .unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-b1",
            1,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1*2".into(),
                },
            }],
        )
        .unwrap();

        let before = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&before.cells, 0, 1), 10.0);

        let recalculated = recalculate_session(&dir, &ws_id, name).unwrap();
        assert_eq!(recalculated.session.revision, 2, "重算不得推进 revision");
        assert!(recalculated.session.dirty, "重算不得清除脏态");
        assert!(recalculated.session.can_undo, "重算不得清空撤销栈");
        assert!(recalculated.scanned_sheets >= 1);
        assert!(
            recalculated.verified_formulas >= 1,
            "重算应至少验证一个公式: {recalculated:?}"
        );

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after.cells, 0, 0), 5.0, "未保存编辑必须保留");
        assert_eq!(test_cell_number(&after.cells, 0, 1), 10.0, "公式值必须保持最新");

        // 继续编辑后重算仍然不丢增量。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-a1-again",
            2,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(7.0),
                },
            }],
        )
        .unwrap();
        let recalculated2 = recalculate_session(&dir, &ws_id, name).unwrap();
        assert_eq!(recalculated2.session.revision, 3);
        assert!(recalculated2.session.dirty);
        assert!(recalculated2.session.can_undo);
        let after2 = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after2.cells, 0, 0), 7.0);
        assert_eq!(test_cell_number(&after2.cells, 0, 1), 14.0);

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn force_reload_blocks_dirty_session_until_discard_is_explicit() {
        let dir = std::env::temp_dir().join(format!("binder-reload-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "reload.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("重载")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-reload-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-dirty",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(9.0),
                },
            }],
        )
        .unwrap();

        let blocked = open_or_get_session(&dir, &ws_id, name, true, false).unwrap_err();
        assert_eq!(blocked.code, "XLSX_SESSION_DIRTY_RELOAD_BLOCKED");

        let discarded = open_or_get_session(&dir, &ws_id, name, true, true).unwrap();
        assert!(!discarded.dirty);
        assert_eq!(discarded.revision, 0);
        let reloaded = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 0, 100)
            .unwrap()
            .0;
        assert!(
            reloaded.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 0)),
            "显式放弃后应回到磁盘基线（空表）"
        );

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }
    fn replace_sheet_xml_for_test(bytes: &[u8], next: &str) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let entry = archive.by_index(index).unwrap();
                let name = entry.name().to_string();
                if name == "xl/worksheets/sheet1.xml" {
                    writer
                        .start_file(name, zip::write::FileOptions::default())
                        .unwrap();
                    writer.write_all(next.as_bytes()).unwrap();
                } else {
                    writer.raw_copy_file(entry).unwrap();
                }
            }
            writer.finish().unwrap();
        }
        let mut out = out;
        out.set_position(0);
        let mut buffer = Vec::new();
        out.read_to_end(&mut buffer).unwrap();
        buffer
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn commit_recalculates_downstream_formulas_in_affected_cells() {
        let dir = std::env::temp_dir().join(format!("binder-recalc-chain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "chain.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("链式")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-chain-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(&dir, &ws_id, name, "req-a1", 0, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 0,
            action: XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(10.0) },
        }]).unwrap();
        commit_transaction(&dir, &ws_id, name, "req-b1", 1, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 1,
            action: XlsxCellPatchOp::SetFormula { formula: "=SUM(A1,5)".into() },
        }]).unwrap();
        commit_transaction(&dir, &ws_id, name, "req-c1", 2, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 2,
            action: XlsxCellPatchOp::SetFormula { formula: "=B1*2".into() },
        }]).unwrap();

        let mutation = commit_transaction(&dir, &ws_id, name, "req-a1-new", 3, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 0,
            action: XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(20.0) },
        }]).unwrap();

        let find = |row: u32, col: u32| {
            mutation.affected_cells.iter().find(|cell| cell.row == row && cell.col == col)
        };
        let a1 = find(0, 0).expect("A1 must be in affected cells");
        let b1 = find(0, 1).expect("B1 (downstream) must be in affected cells");
        let c1 = find(0, 2).expect("C1 (transitive downstream) must be in affected cells");
        assert_eq!(a1.value, XlsxCellValue::Number(20.0));
        assert_eq!(b1.formula.as_deref(), Some("SUM(A1,5)"));
        assert_eq!(b1.value, XlsxCellValue::Number(25.0));
        assert_eq!(b1.cache_state, Some(FormulaCacheState::Verified));
        assert_eq!(c1.formula.as_deref(), Some("B1*2"));
        assert_eq!(c1.value, XlsxCellValue::Number(50.0));
        assert_eq!(c1.cache_state, Some(FormulaCacheState::Verified));

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-DOC-DATA-004
    // covers: BR-ED-DATA-011
    #[test]
    fn save_strips_only_dirty_formula_cache_and_keeps_unrelated_cached_value() {
        let dir = std::env::temp_dir().join(format!("binder-cache-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "cache.draft.xlsx";
        let blank = create_blank_xlsx_bytes(None).unwrap();
        let sheet_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>10</v></c><c r="B1"><f>A1+1</f><v>11</v></c><c r="Z1"><f>100+200</f><v>300</v></c></row></sheetData></worksheet>"#;
        let fixture = replace_sheet_xml_for_test(&blank, sheet_xml);
        let path = dir.join(name);
        std::fs::write(&path, &fixture).unwrap();
        let ws_id = format!("ws-cache-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&fixture)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        commit_transaction(&dir, &ws_id, name, "req-a1", 0, "manual", vec![XlsxCellPatch {
            sheet_id: "1".into(), row: 0, col: 0,
            action: XlsxCellPatchOp::SetValue { value: XlsxCellValue::Number(20.0) },
        }]).unwrap();

        let saved = save_session(&dir, &ws_id, name, false).unwrap();
        let report = saved.report.expect("save report");
        assert_eq!(
            report.invalidated_formula_caches, 1,
            "只应失效受影响的 B1 公式缓存: {report:?}"
        );

        let saved_bytes = std::fs::read(&path).unwrap();
        let mut archive =
            zip::ZipArchive::new(std::io::Cursor::new(saved_bytes.clone())).unwrap();
        let mut sheet = String::new();
        {
            use std::io::Read;
            archive
                .by_name("xl/worksheets/sheet1.xml")
                .unwrap()
                .read_to_string(&mut sheet)
                .unwrap();
        }
        assert!(
            sheet.contains("<c r=\"Z1\"><f>100+200</f><v>300</v></c>"),
            "无关公式缓存被破坏: {sheet}"
        );
        assert!(
            !sheet.contains("<c r=\"B1\"><f>A1+1</f><v>11</v></c>"),
            "受影响公式缓存未失效: {sheet}"
        );

        // calamine 重新打开：Z1 仍能读到缓存值 300，B1 缓存已被剥离。
        use calamine::Reader as _;
        let mut workbook = calamine::open_workbook_auto(&path).unwrap();
        let range = workbook.worksheet_range("Sheet1").unwrap();
        assert_eq!(
            range.get_value((0, 25)),
            Some(&calamine::Data::Float(300.0)),
            "calamine 读不到无关公式缓存"
        );
        assert!(
            matches!(range.get_value((0, 1)), Some(calamine::Data::Empty) | None),
            "B1 缓存应已失效"
        );

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn replace_all_and_export_cover_rows_outside_viewport_and_undo_restores() {
        let dir = std::env::temp_dir().join(format!("binder-replace-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "replace.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("替换")).unwrap();
        let mut seed = Vec::new();
        for row in 0..300u32 {
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text(format!("标签-{}", row + 1)),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number((row + 1) as f64),
                },
            });
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        let ws_id = format!("ws-replace-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        // 前端只加载前 200 行也不影响：全表替换必须覆盖第 280 行之后的单元格。
        let replaced = replace_all_in_session(&dir, &ws_id, name, "1", "标签-", "TAG-").unwrap();
        assert!(!replaced.idempotent_hit);
        assert_eq!(replaced.affected_cells.len(), 300);
        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        assert_eq!(test_cell_text(&after.cells, 0, 0), "TAG-1");
        assert_eq!(test_cell_text(&after.cells, 299, 0), "TAG-300");

        let exported = export_sheet_csv(&dir, &ws_id, name, "1").unwrap();
        assert!(exported.csv.starts_with('\u{FEFF}'));
        assert_eq!(exported.rows, 300);
        assert!(exported.csv.contains("TAG-300"));
        assert!(exported.csv.contains(",300"));

        // 一步撤销必须完整还原 300 行。
        let undo = step_history(&dir, &ws_id, name, false).unwrap();
        assert_eq!(undo.session.revision, 2);
        let restored = read_range_with_session(&dir, &ws_id, name, "1", 0, 299, 0, 1, 10_000)
            .unwrap()
            .0;
        assert_eq!(test_cell_text(&restored.cells, 0, 0), "标签-1");
        assert_eq!(test_cell_text(&restored.cells, 299, 0), "标签-300");

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn remove_duplicates_shifts_rows_up_and_undo_restores() {
        let dir = std::env::temp_dir().join(format!("binder-dedupe-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "dedupe.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("去重")).unwrap();
        let a_values = [1.0, 1.0, 2.0, 3.0, 3.0, 4.0];
        let b_values = ["x", "x", "y", "z", "z", "w"];
        let mut seed = Vec::new();
        for (row, (a, b)) in a_values.iter().zip(b_values.iter()).enumerate() {
            let row = row as u32;
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(*a),
                },
            });
            seed.push(XlsxCellPatch {
                sheet_id: "1".into(),
                row,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text((*b).to_string()),
                },
            });
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &seed).unwrap();
        std::fs::write(dir.join(name), &bytes).unwrap();
        let ws_id = format!("ws-dedupe-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&bytes)).unwrap();
        open_or_get_session(&dir, &ws_id, name, false, false).unwrap();

        let result = remove_duplicates_in_session(&dir, &ws_id, name, "1", 0, 5, 0, 1, false).unwrap();
        assert_eq!(result.removed, 2);
        assert_eq!(result.kept, 4);
        assert!(!result.mutation.idempotent_hit);

        let after = read_range_with_session(&dir, &ws_id, name, "1", 0, 5, 0, 1, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after.cells, 0, 0), 1.0);
        assert_eq!(test_cell_number(&after.cells, 1, 0), 2.0);
        assert_eq!(test_cell_number(&after.cells, 2, 0), 3.0);
        assert_eq!(test_cell_number(&after.cells, 3, 0), 4.0);
        assert_eq!(test_cell_text(&after.cells, 1, 1), "y");
        assert_eq!(test_cell_text(&after.cells, 3, 1), "w");
        assert!(
            after.cells.iter().all(|cell| cell.row < 4),
            "删除重复行后不应残留第 5/6 行数据"
        );

        step_history(&dir, &ws_id, name, false).unwrap();
        let restored = read_range_with_session(&dir, &ws_id, name, "1", 0, 5, 0, 1, 100)
            .unwrap()
            .0;
        for (row, expected) in a_values.iter().enumerate() {
            assert_eq!(test_cell_number(&restored.cells, row as u32, 0), *expected);
            assert_eq!(
                test_cell_text(&restored.cells, row as u32, 1),
                b_values[row]
            );
        }

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011
    #[test]
    fn page_setup_persists_in_session_snapshot_and_marks_dirty() {
        let dir = std::env::temp_dir().join(format!("binder-pagesetup-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "page.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("页面")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws_id = format!("ws-page-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        let opened = open_or_get_session(&dir, &ws_id, name, false, false).unwrap();
        assert!(!opened.dirty);

        let setup = crate::doc::native_xlsx::XlsxPageSetup {
            orientation: Some("landscape".into()),
            paper_size: Some("A3".into()),
            margin: Some("narrow".into()),
            fit_to_page: Some("fit_width".into()),
            print_area: Some("A1:C10".into()),
            ..Default::default()
        };
        let snapshot = commit_layout_update(
            &ws_id,
            name,
            "1",
            HashMap::new(),
            HashMap::new(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(setup.clone()),
        )
        .unwrap();
        assert!(snapshot.dirty, "页面设置写回 OOXML 必须推进脏态");
        let meta = &snapshot.overview.sheets[0];
        let parsed = meta.page_setup.as_ref().unwrap();
        assert_eq!(parsed.orientation.as_deref(), Some("landscape"));
        assert_eq!(parsed.paper_size.as_deref(), Some("A3"));
        assert_eq!(parsed.paper_size_code, Some(8));
        assert_eq!(parsed.fit_to_page.as_deref(), Some("fit_width"));
        assert_eq!(parsed.print_area.as_deref(), Some("A1:C10"));
        assert!(parsed.margins.is_some());
        // 读取不改变单元格数据
        let range = read_range_with_session(&dir, &ws_id, name, "1", 0, 0, 0, 0, 10).unwrap().0;
        assert!(range.cells.is_empty());

        // 真实保存（写盘路径）后页面设置仍随会话保留。
        commit_transaction(
            &dir,
            &ws_id,
            name,
            "req-page",
            snapshot.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap();
        let saved = save_session(&dir, &ws_id, name, false).unwrap();
        let saved_setup = saved.session.overview.sheets[0]
            .page_setup
            .as_ref()
            .expect("保存后页面设置必须保留");
        assert_eq!(saved_setup.orientation.as_deref(), Some("landscape"));
        assert_eq!(saved_setup.print_area.as_deref(), Some("A1:C10"));

        let _ = close_session(&ws_id, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn cross_sheet_chain_recalculates_downstream_and_strips_stale_cache() {
        let dir = std::env::temp_dir().join(format!("binder-chain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "chain.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws = format!("ws-chain-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();

        let after_s2 = add_sheet_in_session(&dir, &ws, name, "Sheet2").unwrap();
        let after_s3 = add_sheet_in_session(&dir, &ws, name, "Sheet3").unwrap();
        let id2 = after_s3
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Sheet2")
            .unwrap()
            .sheet_id
            .clone();
        let id3 = after_s3
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Sheet3")
            .unwrap()
            .sheet_id
            .clone();
        let id1 = after_s3.overview.sheets[0].sheet_id.clone();
        assert_eq!(after_s2.overview.sheets.len(), 2);

        let mut revision = after_s3.revision;
        let patch = |sheet_id: &str, row: u32, col: u32, action: XlsxCellPatchOp| XlsxCellPatch {
            sheet_id: sheet_id.to_string(),
            row,
            col,
            action,
        };
        let mut commit = |request_id: &str, patches: Vec<XlsxCellPatch>| {
            let result = commit_transaction(
                &dir,
                &ws,
                name,
                request_id,
                revision,
                "manual",
                patches,
            )
            .unwrap();
            revision = result.session.revision;
            result
        };

        let r1 = commit(
            "chain-1",
            vec![patch(
                &id1,
                0,
                0,
                XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(10.0),
                },
            )],
        );
        assert!(r1.session.revision > after_s3.revision);
        let r2 = commit(
            "chain-2",
            vec![patch(
                &id2,
                0,
                1,
                XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet1!A1*2".into(),
                },
            )],
        );
        let s2_cell = r2
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == id2 && cell.row == 0 && cell.col == 1)
            .unwrap();
        assert_eq!(s2_cell.value, XlsxCellValue::Number(20.0));

        let r3 = commit(
            "chain-3",
            vec![patch(
                &id3,
                0,
                2,
                XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet2!B1+5".into(),
                },
            )],
        );
        let s3_cell = r3
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == id3 && cell.row == 0 && cell.col == 2)
            .unwrap();
        assert_eq!(s3_cell.value, XlsxCellValue::Number(25.0));

        // 修改 Sheet1!A1 后，Sheet2 与 Sheet3 必须同批实时联动。
        let r4 = commit(
            "chain-4",
            vec![patch(
                &id1,
                0,
                0,
                XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(20.0),
                },
            )],
        );
        let find = |sheet_id: &str, row: u32, col: u32| {
            r4.affected_cells
                .iter()
                .find(|cell| cell.sheet_id == sheet_id && cell.row == row && cell.col == col)
                .unwrap_or_else(|| panic!("missing affected {sheet_id}!{row},{col}"))
        };
        assert_eq!(find(&id2, 0, 1).value, XlsxCellValue::Number(40.0));
        assert_eq!(find(&id3, 0, 2).value, XlsxCellValue::Number(45.0));

        let undo = step_history(&dir, &ws, name, false).unwrap();
        let undo_find = |sheet_id: &str, row: u32, col: u32| {
            undo.affected_cells
                .iter()
                .find(|cell| cell.sheet_id == sheet_id && cell.row == row && cell.col == col)
                .unwrap_or_else(|| panic!("missing undo affected {sheet_id}!{row},{col}"))
        };
        assert_eq!(undo_find(&id2, 0, 1).value, XlsxCellValue::Number(20.0));
        assert_eq!(undo_find(&id3, 0, 2).value, XlsxCellValue::Number(25.0));
        let redo = step_history(&dir, &ws, name, true).unwrap();
        let redo_find = |sheet_id: &str, row: u32, col: u32| {
            redo.affected_cells
                .iter()
                .find(|cell| cell.sheet_id == sheet_id && cell.row == row && cell.col == col)
                .unwrap_or_else(|| panic!("missing redo affected {sheet_id}!{row},{col}"))
        };
        assert_eq!(redo_find(&id2, 0, 1).value, XlsxCellValue::Number(40.0));
        assert_eq!(redo_find(&id3, 0, 2).value, XlsxCellValue::Number(45.0));

        save_session(&dir, &ws, name, false).unwrap();
        use calamine::Reader as _;
        let mut book = calamine::open_workbook_auto(dir.join(name)).unwrap();
        let s2_range = book.worksheet_range("Sheet2").unwrap();
        let s3_range = book.worksheet_range("Sheet3").unwrap();
        assert!(
            matches!(s2_range.get_value((0, 1)), Some(calamine::Data::Empty) | None),
            "Sheet2!B1 旧缓存必须剥离"
        );
        assert!(
            matches!(s3_range.get_value((0, 2)), Some(calamine::Data::Empty) | None),
            "Sheet3!C1 旧缓存必须剥离"
        );
        let s2_formula = book.worksheet_formula("Sheet2").unwrap();
        assert_eq!(
            s2_formula.get_value((0, 1)).map(String::as_str),
            Some("Sheet1!A1*2")
        );

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn cross_sheet_cycle_is_marked_ref_and_never_hangs() {
        let dir = std::env::temp_dir().join(format!("binder-cycle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "cycle.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws = format!("ws-cycle-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();
        let added = add_sheet_in_session(&dir, &ws, name, "Sheet2").unwrap();
        let id2 = added
            .overview
            .sheets
            .iter()
            .find(|s| s.name == "Sheet2")
            .unwrap()
            .sheet_id
            .clone();

        let mut revision = added.revision;
        let mut commit = |request_id: &str, patches: Vec<XlsxCellPatch>| {
            let result = commit_transaction(
                &dir,
                &ws,
                name,
                request_id,
                revision,
                "manual",
                patches,
            )
            .unwrap();
            revision = result.session.revision;
            result
        };
        let _ = commit(
            "cycle-1",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet2!A1".into(),
                },
            }],
        );
        let cycle = commit(
            "cycle-2",
            vec![XlsxCellPatch {
                sheet_id: id2.clone(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=Sheet1!A1+1".into(),
                },
            }],
        );
        let s1 = cycle
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == "1" && cell.row == 0 && cell.col == 0)
            .expect("cycle must report Sheet1!A1");
        let s2 = cycle
            .affected_cells
            .iter()
            .find(|cell| cell.sheet_id == id2 && cell.row == 0 && cell.col == 0)
            .expect("cycle must report Sheet2!A1");
        assert!(matches!(s1.value, XlsxCellValue::Error(_)));
        assert!(matches!(s2.value, XlsxCellValue::Error(_)));
        assert_eq!(s1.value, XlsxCellValue::Error("#REF!".into()));
        assert_eq!(s2.value, XlsxCellValue::Error("#REF!".into()));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn inject_sheet_pr_and_header_footer(bytes: &[u8]) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let mut entry = archive.by_index(index).unwrap();
                let name = entry.name().to_string();
                let mut data = Vec::new();
                entry.read_to_end(&mut data).unwrap();
                if name == "xl/worksheets/sheet1.xml" {
                    let mut xml = String::from_utf8(data).unwrap();
                    if !xml.contains("<sheetPr") {
                        let open_end = xml.find('>').unwrap();
                        xml.insert_str(
                            open_end + 1,
                            "<sheetPr><tabColor rgb=\"FF112233\"/></sheetPr>",
                        );
                    }
                    let close = xml.rfind("</worksheet>").unwrap();
                    xml.insert_str(
                        close,
                        "<headerFooter><oddFooter>&amp;C&amp;P</oddFooter></headerFooter>",
                    );
                    data = xml.into_bytes();
                }
                let options = zip::write::FileOptions::default()
                    .compression_method(entry.compression())
                    .last_modified_time(entry.last_modified());
                writer.start_file(&name, options).unwrap();
                writer.write_all(&data).unwrap();
            }
            writer.finish().unwrap();
        }
        out.into_inner()
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn page_setup_roundtrips_through_native_ooxml_and_preserves_tab_color_and_header_footer() {
        use std::io::Read;
        let dir = std::env::temp_dir().join(format!("binder-pagesetup-io-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "pagesetup.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let fixture = inject_sheet_pr_and_header_footer(&blank);
        std::fs::write(dir.join(name), &fixture).unwrap();
        let ws = format!("ws-pagesetup-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&fixture)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();

        let setup = crate::doc::native_xlsx::XlsxPageSetup {
            orientation: Some("landscape".into()),
            paper_size: Some("A4".into()),
            margin: Some("narrow".into()),
            fit_to_page: Some("fit_width".into()),
            print_area: Some("A1:C10".into()),
            margins: Some(crate::doc::xlsx_styles::XlsxPageMargins {
                left: 0.25,
                right: 0.25,
                top: 0.75,
                bottom: 0.75,
                header: 0.3,
                footer: 0.3,
            }),
            paper_size_code: None,
            scale: None,
            fit_to_width: None,
            fit_to_height: None,
        };
        let snapshot = commit_layout_update(
            &ws,
            name,
            "1",
            HashMap::new(),
            HashMap::new(),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(setup),
        )
        .unwrap();
        assert!(snapshot.dirty, "页面设置变更必须推进脏态");

        let saved = save_session(&dir, &ws, name, false).unwrap();
        assert!(!saved.session.dirty);

        let bytes = std::fs::read(dir.join(name)).unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut sheet_xml = String::new();
        archive
            .by_name("xl/worksheets/sheet1.xml")
            .unwrap()
            .read_to_string(&mut sheet_xml)
            .unwrap();
        assert!(sheet_xml.contains("<headerFooter>"), "headerFooter 丢失");
        assert!(sheet_xml.contains("&amp;C&amp;P"), "headerFooter 内容被破坏");
        assert!(sheet_xml.contains("<tabColor"), "tabColor 丢失");
        assert!(sheet_xml.contains("pageSetUpPr"), "fitToPage 未写入");
        assert!(sheet_xml.contains("orientation=\"landscape\""));
        assert!(sheet_xml.contains("paperSize=\"9\""));
        let mut workbook_xml = String::new();
        archive
            .by_name("xl/workbook.xml")
            .unwrap()
            .read_to_string(&mut workbook_xml)
            .unwrap();
        assert!(
            workbook_xml.contains("_xlnm.Print_Area"),
            "打印区域未写入: {workbook_xml}"
        );
        assert!(workbook_xml.contains("Sheet1!$A$1:$C$10"));
        drop(archive);

        let reopened = open_or_get_session(&dir, &ws, name, true, false).unwrap();
        let meta = &reopened.overview.sheets[0];
        assert_eq!(meta.tab_color.as_deref(), Some("#112233"));
        let parsed = meta.page_setup.as_ref().expect("页面设置必须从 OOXML 解析");
        assert_eq!(parsed.orientation.as_deref(), Some("landscape"));
        assert_eq!(parsed.paper_size.as_deref(), Some("A4"));
        assert_eq!(parsed.paper_size_code, Some(9));
        assert_eq!(parsed.margin.as_deref(), Some("narrow"));
        assert_eq!(parsed.fit_to_page.as_deref(), Some("fit_width"));
        assert_eq!(parsed.print_area.as_deref(), Some("A1:C10"));
        let margins = parsed.margins.as_ref().unwrap();
        assert!((margins.left - 0.25).abs() < 1e-9);
        assert!((margins.right - 0.25).abs() < 1e-9);

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn rename_and_delete_sheet_rewrite_cross_sheet_refs() {
        let dir = std::env::temp_dir().join(format!("binder-rename-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "rename.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(dir.join(name), &blank).unwrap();
        let ws = format!("ws-rename-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&blank)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();
        let added = add_sheet_in_session(&dir, &ws, name, "Sheet2").unwrap();
        let id2 = added
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.name == "Sheet2")
            .unwrap()
            .sheet_id
            .clone();
        let mut revision = added.revision;
        let mut commit = |request_id: &str, patches: Vec<XlsxCellPatch>| {
            let result = commit_transaction(
                &dir, &ws, name, request_id, revision, "manual", patches,
            )
            .unwrap();
            revision = result.session.revision;
            result
        };
        let _ = commit(
            "rename-seed",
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
                    sheet_id: id2.clone(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=Sheet1!A1".into(),
                    },
                },
            ],
        );

        let renamed = rename_sheet_in_session(&dir, &ws, name, "1", "数据").unwrap();
        assert!(renamed.dirty, "跨表引用改写必须进入未保存脏态");
        let range = read_range_with_session(&dir, &ws, name, &id2, 0, 0, 0, 0, 10).unwrap().0;
        assert_eq!(range.cells[0].formula.as_deref(), Some("数据!A1"));
        assert_eq!(range.cells[0].value, XlsxCellValue::Number(10.0));
        save_session(&dir, &ws, name, false).unwrap();
        let deleted = delete_sheet_in_session(&dir, &ws, name, "1").unwrap();
        assert!(deleted.dirty);
        let after_delete =
            read_range_with_session(&dir, &ws, name, &id2, 0, 0, 0, 0, 10).unwrap().0;
        assert_eq!(after_delete.cells[0].formula.as_deref(), Some("#REF!A1"));
        assert_eq!(after_delete.cells[0].value, XlsxCellValue::Error("#REF!".into()));
        save_session(&dir, &ws, name, false).unwrap();

        use std::io::Read;
        let bytes = std::fs::read(dir.join(name)).unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut sheet2_xml = String::new();
        archive
            .by_name("xl/worksheets/sheet2.xml")
            .unwrap()
            .read_to_string(&mut sheet2_xml)
            .unwrap();
        assert!(sheet2_xml.contains("#REF!A1"), "删除后公式未落盘: {sheet2_xml}");
        assert!(!sheet2_xml.contains("<v>10</v>"), "过期缓存未剥离");

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn build_pivot_fixture() -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        let mut archive = zip::ZipArchive::new(Cursor::new(&blank)).unwrap();
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).unwrap();
            let name = entry.name().to_string();
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            if name == "xl/workbook.xml" {
                let mut xml = String::from_utf8(data).unwrap();
                if !xml.contains("xmlns:r=") {
                    if let Some(pos) = xml.find("<workbook ") {
                        if let Some(end) = xml[pos..].find('>') {
                            xml.insert_str(
                                pos + end,
                                " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"",
                            );
                        }
                    }
                }
                if let Some(pos) = xml.find("</workbook>") {
                    xml.insert_str(
                        pos,
                        "<pivotCaches><pivotCache cacheId=\"1\" r:id=\"rIdPivotCache\"/></pivotCaches>",
                    );
                }
                data = xml.into_bytes();
            } else if name == "xl/_rels/workbook.xml.rels" {
                let mut xml = String::from_utf8(data).unwrap();
                let rel = "<Relationship Id=\"rIdPivotCache\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition\" Target=\"pivotCache/pivotCacheDefinition1.xml\"/>";
                if let Some(pos) = xml.find("</Relationships>") {
                    xml.insert_str(pos, rel);
                }
                data = xml.into_bytes();
            } else if name == "xl/worksheets/_rels/sheet1.xml.rels" {
                let mut xml = String::from_utf8(data).unwrap();
                let rel = "<Relationship Id=\"rIdPivotTable\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable\" Target=\"../pivotTables/pivotTable1.xml\"/>";
                if let Some(pos) = xml.find("</Relationships>") {
                    xml.insert_str(pos, rel);
                }
                data = xml.into_bytes();
            } else if name == "[Content_Types].xml" {
                let mut xml = String::from_utf8(data).unwrap();
                let extra = "<Override PartName=\"/xl/pivotTables/pivotTable1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml\"/><Override PartName=\"/xl/pivotCache/pivotCacheDefinition1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml\"/>";
                if let Some(pos) = xml.find("</Types>") {
                    xml.insert_str(pos, extra);
                }
                data = xml.into_bytes();
            }
            entries.push((name, data));
        }
        if !entries
            .iter()
            .any(|(name, _)| name == "xl/worksheets/_rels/sheet1.xml.rels")
        {
            entries.push((
                "xl/worksheets/_rels/sheet1.xml.rels".into(),
                b"<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rIdPivotTable\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable\" Target=\"../pivotTables/pivotTable1.xml\"/></Relationships>".to_vec(),
            ));
        }
        let pivot_table = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="销售透视" cacheId="1" dataOnRows="1" applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="1"><location ref="E2:G10" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/><pivotFields count="3"><pivotField axis="axisRow" showAll="0"/><pivotField axis="axisCol" showAll="0"/><pivotField dataField="1" showAll="0"/></pivotFields><rowFields count="1"><field x="0"/></rowFields><colFields count="1"><field x="1"/></colFields><dataFields count="1"><dataField name="求和项:金额" fld="2" baseField="0" baseItem="0"/></dataFields></pivotTableDefinition>"#;
        entries.push((
            "xl/pivotTables/pivotTable1.xml".into(),
            pivot_table.as_bytes().to_vec(),
        ));
        let cache = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1" refreshOnLoad="0" recordCount="0"><cacheSource type="worksheet"><worksheetSource ref="A1:B10" sheet="Sheet1"/></cacheSource><cacheFields count="0"/></pivotCacheDefinition>"#;
        entries.push((
            "xl/pivotCache/pivotCacheDefinition1.xml".into(),
            cache.as_bytes().to_vec(),
        ));
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for (name, data) in entries {
                let options = zip::write::FileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated);
                writer.start_file(name, options).unwrap();
                writer.write_all(&data).unwrap();
            }
            writer.finish().unwrap();
        }
        out.into_inner()
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn pivot_table_metadata_is_parsed_and_output_area_is_protected() {
        let dir = std::env::temp_dir().join(format!("binder-pivot-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "pivot.draft.xlsx";
        let fixture = build_pivot_fixture();
        std::fs::write(dir.join(name), &fixture).unwrap();
        let overview = inspect_workbook_bytes(&fixture).unwrap();
        let pivot = &overview.sheets[0].pivot_tables[0];
        assert_eq!(pivot.name, "销售透视");
        assert_eq!(pivot.location_ref, "E2:G10");
        assert_eq!(pivot.row_field_count, 1);
        assert_eq!(pivot.col_field_count, 1);
        assert_eq!(pivot.value_fields, vec!["求和项:金额".to_string()]);

        let ws = format!("ws-pivot-{}", uuid::Uuid::new_v4());
        register_editable_xlsx(&dir, name, "created", None, &sha256_hex(&fixture)).unwrap();
        open_or_get_session(&dir, &ws, name, false, false).unwrap();

        // 读取/引用透视表区域允许
        let read = read_range_with_session(&dir, &ws, name, "1", 1, 9, 4, 6, 100).unwrap().0;
        assert!(read.cells.is_empty(), "只读引用透视区应正常返回空值");

        let sort_err = sort_range_in_session(
            &dir,
            &ws,
            name,
            "1",
            XlsxSortRange {
                start_row: 1,
                end_row: 9,
                start_col: 4,
                end_col: 6,
            },
            &[XlsxSortKey {
                col_offset: 0,
                ascending: true,
            }],
            false,
        )
        .unwrap_err();
        assert_eq!(sort_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        let dedupe_err =
            remove_duplicates_in_session(&dir, &ws, name, "1", 1, 9, 4, 6, false).unwrap_err();
        assert_eq!(dedupe_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        let insert_row_err =
            mutate_grid_structure_in_session(&dir, &ws, name, "1", true, 5, 1).unwrap_err();
        assert_eq!(insert_row_err.code, "XLSX_PIVOT_AREA_PROTECTED");
        let delete_col_err =
            mutate_grid_structure_in_session(&dir, &ws, name, "1", false, 5, -1).unwrap_err();
        assert_eq!(delete_col_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        let write_err = commit_transaction(
            &dir,
            &ws,
            name,
            "pivot-write",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 4,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(1.0),
                },
            }],
        )
        .unwrap_err();
        assert_eq!(write_err.code, "XLSX_PIVOT_AREA_PROTECTED");

        // 源数据修改后保存：透视表/缓存部件保留，缓存标记 refreshOnLoad=1。
        commit_transaction(
            &dir,
            &ws,
            name,
            "pivot-src",
            0,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(42.0),
                },
            }],
        )
        .unwrap();
        save_session(&dir, &ws, name, false).unwrap();
        use std::io::Read;
        let bytes = std::fs::read(dir.join(name)).unwrap();
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let mut pivot_xml = String::new();
        zip.by_name("xl/pivotTables/pivotTable1.xml")
            .unwrap()
            .read_to_string(&mut pivot_xml)
            .unwrap();
        assert!(pivot_xml.contains("ref=\"E2:G10\""));
        let mut cache_xml = String::new();
        zip.by_name("xl/pivotCache/pivotCacheDefinition1.xml")
            .unwrap()
            .read_to_string(&mut cache_xml)
            .unwrap();
        assert!(cache_xml.contains("refreshOnLoad=\"1\""), "缓存未标记刷新: {cache_xml}");

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn merge_cells_clears_non_anchor_overlay_and_survives_save_structure_edits() {
        let root = std::env::temp_dir().join(format!("binder-merge-save-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "merge.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("合并")).unwrap();
        std::fs::write(root.join(name), &blank).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&blank)).unwrap();
        let ws = format!("ws-merge-{}", uuid::Uuid::new_v4());
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();

        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "merge-values",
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
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(20.0),
                    },
                },
            ],
        )
        .unwrap();
        let merged = commit_merge_cells(
            &ws,
            name,
            m1.session.revision,
            "1",
            0,
            0,
            0,
            2,
            true,
        )
        .unwrap();
        assert_eq!(merged.overview.sheets[0].merges[0].ref_a1, "A1:C1");

        let after_merge = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after_merge.cells, 0, 0), 10.0);
        assert!(
            after_merge.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)),
            "合并后 B1 不应再以有值单元格出现"
        );

        // 撤销合并：B1 原值恢复，合并区移除
        let undo = step_history(&root, &ws, name, false).unwrap();
        assert!(undo.session.overview.sheets[0].merges.is_empty());
        let after_undo = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after_undo.cells, 0, 0), 10.0);
        assert_eq!(test_cell_number(&after_undo.cells, 0, 1), 20.0);

        // 重做合并：B1 再次隐藏
        let redo = step_history(&root, &ws, name, true).unwrap();
        assert_eq!(redo.session.overview.sheets[0].merges[0].ref_a1, "A1:C1");
        let after_redo = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&after_redo.cells, 0, 0), 10.0);
        assert!(after_redo.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)));

        // 直接保存：旧实现会因 B1 历史 SetValue 报 DOC_XLSX_MERGE_NON_ANCHOR
        save_session(&root, &ws, name, false).unwrap();

        // 再次制造脏合并，然后直接 add_sheet（内部会先保存待落盘合并）
        step_history(&root, &ws, name, false).unwrap();
        step_history(&root, &ws, name, true).unwrap();
        let added = add_sheet_in_session(&root, &ws, name, "Sheet2").unwrap();
        assert_eq!(added.overview.sheets.len(), 2);

        // 行列插删同样应先保存待落盘合并，不得报非锚格错误
        let inserted =
            mutate_grid_structure_in_session(&root, &ws, name, "1", true, 2, 1).unwrap();
        assert_eq!(inserted.overview.sheets.len(), 2);

        let reloaded = open_or_get_session(&root, &ws, name, true, false).unwrap();
        let sheet = reloaded
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == "1")
            .unwrap();
        assert!(
            sheet.merges.iter().any(|m| m.ref_a1 == "A1:C1"),
            "保存/结构改写后合并区应保留"
        );
        let final_range = read_range_with_session(&root, &ws, name, "1", 0, 1, 0, 2, 100)
            .unwrap()
            .0;
        assert_eq!(test_cell_number(&final_range.cells, 0, 0), 10.0);
        assert!(final_range.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn merge_cells_clears_non_anchor_formula_and_undo_restores_formula() {
        let root = std::env::temp_dir().join(format!("binder-merge-formula-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let name = "merge-formula.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("公式合并")).unwrap();
        std::fs::write(root.join(name), &blank).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&blank)).unwrap();
        let ws = format!("ws-merge-formula-{}", uuid::Uuid::new_v4());
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "merge-formula-values",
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
                    row: 0,
                    col: 1,
                    action: XlsxCellPatchOp::SetFormula {
                        formula: "=A1*2".into(),
                    },
                },
            ],
        )
        .unwrap();
        commit_merge_cells(&ws, name, m1.session.revision, "1", 0, 0, 0, 2, true).unwrap();
        let merged = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        assert!(merged.cells.iter().all(|cell| !(cell.row == 0 && cell.col == 1)));
        save_session(&root, &ws, name, false).unwrap();
        step_history(&root, &ws, name, false).unwrap();
        let undone = read_range_with_session(&root, &ws, name, "1", 0, 0, 0, 2, 100)
            .unwrap()
            .0;
        let b1 = undone
            .cells
            .iter()
            .find(|cell| cell.row == 0 && cell.col == 1)
            .expect("undo must restore B1 formula");
        assert_eq!(b1.formula.as_deref(), Some("A1*2"));
        assert_eq!(b1.value, XlsxCellValue::Number(20.0));
        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-ED-DATA-011, BR-DOC-DATA-004
    #[test]
    fn wave9_mixed_value_formula_and_set_style_preserves_data_overview_dry_run_and_history() {
        let root = std::env::temp_dir().join(format!(
            "binder-wave9-mixed-style-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let name = "wave9-mixed-style.draft.xlsx";
        let blank = create_blank_xlsx_bytes(Some("Sheet1")).unwrap();
        std::fs::write(root.join(name), &blank).unwrap();
        register_editable_xlsx(&root, name, "created", None, &sha256_hex(&blank)).unwrap();

        let ws = format!("ws-wave9-mixed-style-{}", uuid::Uuid::new_v4());
        let s0 = open_or_get_session(&root, &ws, name, false, false).unwrap();
        assert_eq!(s0.overview.sheets[0].row_count, 0);
        assert_eq!(s0.overview.sheets[0].col_count, 0);

        let mixed_patches = vec![
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(12.0),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetStyle { style_index: 2 },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetFormula {
                    formula: "=A1*3".into(),
                },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 1,
                action: XlsxCellPatchOp::SetStyle { style_index: 3 },
            },
            XlsxCellPatch {
                sheet_id: "1".into(),
                row: 1,
                col: 2,
                action: XlsxCellPatchOp::SetStyle { style_index: 4 },
            },
        ];

        // 1. dry_run_patches：同批 SetStyle 不得覆写先写入的 value / formula，公式试算结果非空
        let dry = dry_run_patches(&root, &ws, name, &mixed_patches).unwrap();
        let a1_samples: Vec<_> = dry
            .samples
            .iter()
            .filter(|s| s.row == 0 && s.col == 0)
            .collect();
        assert!(!a1_samples.is_empty());
        for s in a1_samples {
            assert_eq!(s.after_value, XlsxCellValue::Number(12.0));
        }
        let b1_samples: Vec<_> = dry
            .samples
            .iter()
            .filter(|s| s.row == 0 && s.col == 1)
            .collect();
        assert!(!b1_samples.is_empty());
        for s in b1_samples {
            assert_eq!(s.after_value, XlsxCellValue::Number(36.0));
            assert_eq!(s.after_formula.as_deref(), Some("A1*3"));
        }

        // 2. commit_transaction：snapshot overview 行列 > 0，read_range_with_session 值/公式/样式完整保留
        let m1 = commit_transaction(
            &root,
            &ws,
            name,
            "wave9-mixed-tx-1",
            s0.revision,
            "agent",
            mixed_patches,
        )
        .unwrap();
        assert!(
            m1.session.overview.sheets[0].row_count >= 2
                && m1.session.overview.sheets[0].col_count >= 3,
            "snapshot().overview 应反映 overlay 与 style_overrides 的最大行列，实际 {}x{}",
            m1.session.overview.sheets[0].row_count,
            m1.session.overview.sheets[0].col_count
        );

        let range1 = read_range_with_session(&root, &ws, name, "1", 0, 2, 0, 3, 100)
            .unwrap()
            .0;
        let a1 = range1
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("A1 must exist");
        assert_eq!(a1.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1.style_index, Some(2));
        let b1 = range1
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 1)
            .expect("B1 must exist");
        assert_eq!(b1.value, XlsxCellValue::Number(36.0));
        assert_eq!(b1.formula.as_deref(), Some("A1*3"));
        assert_eq!(b1.style_index, Some(3));
        let c2 = range1
            .cells
            .iter()
            .find(|c| c.row == 1 && c.col == 2)
            .expect("C2 styled cell must exist");
        assert_eq!(c2.style_index, Some(4));

        // 3. 追加纯 SetStyle 事务，再验证 undo/redo 不得误清空 A1 的值
        let m2 = commit_transaction(
            &root,
            &ws,
            name,
            "wave9-pure-style-tx-2",
            m1.session.revision,
            "agent",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 0,
                col: 0,
                action: XlsxCellPatchOp::SetStyle { style_index: 5 },
            }],
        )
        .unwrap();
        let a1_after_style = m2
            .affected_cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("affected A1 must exist");
        assert_eq!(a1_after_style.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1_after_style.style_index, Some(5));

        // 撤销纯 SetStyle 事务：A1 仍保留值 12.0 与旧样式 2
        let u1 = step_history(&root, &ws, name, false).unwrap();
        let u1_a1 = u1
            .affected_cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("undo affected A1 must exist");
        assert_eq!(u1_a1.value, XlsxCellValue::Number(12.0));
        assert_eq!(u1_a1.style_index, Some(2));
        let range_u1 = read_range_with_session(&root, &ws, name, "1", 0, 2, 0, 3, 100)
            .unwrap()
            .0;
        let a1_u1 = range_u1
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("A1 must remain after undoing pure SetStyle");
        assert_eq!(a1_u1.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1_u1.style_index, Some(2));

        // 重做纯 SetStyle 事务：A1 保持值 12.0 且样式回到 5
        let r1 = step_history(&root, &ws, name, true).unwrap();
        let r1_a1 = r1
            .affected_cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("redo affected A1 must exist");
        assert_eq!(r1_a1.value, XlsxCellValue::Number(12.0));
        assert_eq!(r1_a1.style_index, Some(5));

        // 连续两次 undo 回到空白基线，再 redo 恢复首笔混合事务
        step_history(&root, &ws, name, false).unwrap();
        let u2 = step_history(&root, &ws, name, false).unwrap();
        assert_eq!(u2.session.overview.sheets[0].row_count, 0);
        assert_eq!(u2.session.overview.sheets[0].col_count, 0);

        let r2 = step_history(&root, &ws, name, true).unwrap();
        assert!(
            r2.session.overview.sheets[0].row_count >= 2
                && r2.session.overview.sheets[0].col_count >= 3
        );
        let range_r2 = read_range_with_session(&root, &ws, name, "1", 0, 2, 0, 3, 100)
            .unwrap()
            .0;
        let a1_r2 = range_r2
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 0)
            .expect("A1 must be restored on redo");
        assert_eq!(a1_r2.value, XlsxCellValue::Number(12.0));
        assert_eq!(a1_r2.style_index, Some(2));
        let b1_r2 = range_r2
            .cells
            .iter()
            .find(|c| c.row == 0 && c.col == 1)
            .expect("B1 must be restored on redo");
        assert_eq!(b1_r2.value, XlsxCellValue::Number(36.0));
        assert_eq!(b1_r2.formula.as_deref(), Some("A1*3"));
        assert_eq!(b1_r2.style_index, Some(3));

        let _ = close_session(&ws, name);
        let _ = std::fs::remove_dir_all(&root);
    }

}
