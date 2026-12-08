use crate::doc::native_xlsx::{
    format_a1, FormulaCacheState, XlsxCell, XlsxCellPatch, XlsxCellPatchOp, XlsxCellValue,
    XlsxMergeRange, XlsxPatchReport, XlsxSheetLayoutOverride, XlsxWorkbookOverview,
};
use crate::ipc::IpcError;
use crate::workspace::save::BinarySaved;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

/// 工作簿事务来源（支持真 `logical_state_preview` 草稿态与人工编辑分层）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum XlsxTxOrigin {
    #[default]
    Manual,
    AgentDraft,
    AgentAccepted,
}

/// 统一工作簿事务算子（WP-1.3a：单元格补丁 / 合并增量 / 布局增量统一入可屏蔽 journal）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "opKind", rename_all = "camelCase")]
pub enum XlsxJournalOp {
    CellPatches {
        patches: Vec<XlsxCellPatch>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        inverse_patches: Vec<XlsxCellPatch>,
    },
    MergeDelta(XlsxMergeDelta),
    LayoutDelta {
        sheet_id: String,
        part_path: String,
        before: XlsxSheetLayoutOverride,
        after: XlsxSheetLayoutOverride,
    },
    StructureCheckpoint {
        summary: String,
        before_checkpoint_id: String,
        after_checkpoint_id: String,
        before_overview: XlsxWorkbookOverview,
        after_overview: XlsxWorkbookOverview,
    },
}

/// 内存直存基线/检查点字节上限（20 MB）；超过则落盘到 `.binder/sessions/xlsx/*.mem.*.bin`。
pub(super) const BASE_BYTES_INLINE_LIMIT: usize = 20 * 1024 * 1024;

/// 基线工作簿或结构检查点的字节引用（≤20 MB 内存直存，>20 MB 临时文件卸载）。
#[derive(Debug, Clone)]
pub(super) enum BaseBytesRef {
    InMemory(Arc<Vec<u8>>),
    TempFile(PathBuf),
}

impl BaseBytesRef {
    pub(super) fn from_bytes(
        ws_root: &Path,
        artifact_id: &str,
        label: &str,
        bytes: Vec<u8>,
    ) -> Result<Self, IpcError> {
        if bytes.len() <= BASE_BYTES_INLINE_LIMIT {
            return Ok(Self::InMemory(Arc::new(bytes)));
        }
        let dir = super::wal::wal_dir(ws_root);
        std::fs::create_dir_all(&dir).map_err(|e| {
            IpcError::new(
                "ED_XLSX_TEMP_DIR_FAILED",
                &format!("创建工作簿临时基线目录失败: {e}"),
                true,
                false,
            )
        })?;
        let path = super::wal::temp_base_path(ws_root, artifact_id, label);
        std::fs::write(&path, &bytes).map_err(|e| {
            IpcError::new(
                "ED_XLSX_TEMP_WRITE_FAILED",
                &format!("写入工作簿临时基线文件失败: {e}"),
                true,
                false,
            )
        })?;
        Ok(Self::TempFile(path))
    }

    pub(super) fn load_bytes(&self) -> Result<Arc<Vec<u8>>, IpcError> {
        match self {
            Self::InMemory(bytes) => Ok(Arc::clone(bytes)),
            Self::TempFile(path) => {
                let data = std::fs::read(path).map_err(|e| {
                    IpcError::new(
                        "DOC_XLSX_READ_FAILED",
                        &format!("读取工作簿基线快照失败: {e}"),
                        true,
                        false,
                    )
                })?;
                Ok(Arc::new(data))
            }
        }
    }

    pub(super) fn cleanup_temp(&self) {
        if let Self::TempFile(path) = self {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// 打开会话时冻结的不可变原始基线快照（跨 `⌘S` 保存永不覆写，确保跨保存按 `⌘Z` 回到起点精确还原）。
#[derive(Debug, Clone)]
pub(super) struct SessionOrigin {
    pub(super) bytes: BaseBytesRef,
    pub(super) sha256: String,
    pub(super) overview: XlsxWorkbookOverview,
    pub(super) style_count: usize,
    pub(super) merges: HashMap<String, Vec<XlsxMergeRange>>,
    pub(super) layouts: HashMap<String, XlsxSheetLayoutOverride>,
}

/// 计算当前生效事务栈（`journal[..undo_cursor]` 中全部 `!tombstoned` 事务）的确定性 64 位 FNV-1a 指纹。
/// 跨 `⌘S` 保存边界按 `⌘Z` 回到 `undo_cursor = 0` 时，指纹回到起点并与 `persisted_fingerprint` 不同，
/// 从而 `is_dirty() == true` 且二次保存可将原始基线精确写回磁盘。
pub(super) fn compute_active_journal_fingerprint(
    journal: &[XlsxTransaction],
    undo_cursor: usize,
) -> u64 {
    const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;
    let mut hash = FNV_OFFSET;
    let mut mix = |bytes: &[u8]| {
        for &b in bytes {
            hash ^= b as u64;
            hash = hash.wrapping_mul(FNV_PRIME);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(FNV_PRIME);
    };
    let cursor = undo_cursor.min(journal.len());
    for tx in &journal[..cursor] {
        if tx.tombstoned {
            continue;
        }
        mix(tx.tx_id.as_bytes());
        let origin_tag: u8 = match tx.origin {
            XlsxTxOrigin::Manual => 1,
            XlsxTxOrigin::AgentDraft => 2,
            XlsxTxOrigin::AgentAccepted => 3,
        };
        mix(&[origin_tag]);
    }
    hash
}

/// 提案追踪元数据（对接 `TaskRunDock` / `MessageList` / SQLite `pending_diffs` 实体列）。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalTraceMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chat_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_run_id: Option<String>,
    #[serde(default)]
    pub summary: String,
}

/// 单条工作簿诊断项（全表 L1 Linter 契约，不限前 20 格）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxLinterDiagnostic {
    pub code: String,
    pub severity: String,
    pub location: String,
    pub message: String,
}

/// 工作簿 L1 诊断汇总报告。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxLinterReport {
    pub error_count: usize,
    pub warning_count: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<XlsxLinterDiagnostic>,
}

/// 合并区变更增量（用于支持合并/取消合并一步原子撤销与重做）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxMergeDelta {
    pub sheet_id: String,
    pub part_path: String,
    pub before_merges: Vec<XlsxMergeRange>,
    pub after_merges: Vec<XlsxMergeRange>,
}

/// 单次已提交事务记录（支持按事务粒度整批撤销/重做及草稿单卡 tombstone 屏蔽回滚）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxTransaction {
    pub tx_id: String,
    pub request_id: String,
    /// "manual" | "agent_draft" | "agent_accepted"
    pub source: String,
    #[serde(default)]
    pub origin: XlsxTxOrigin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal_id: Option<String>,
    /// 单卡拒绝或被重叠新提案取代时置 true，rebuild_overlay 跳过该事务而不伤后续人工改动。
    #[serde(default)]
    pub tombstoned: bool,
    pub base_revision: u64,
    pub resulting_revision: u64,
    pub patches: Vec<XlsxCellPatch>,
    pub inverse_patches: Vec<XlsxCellPatch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merge_delta: Option<XlsxMergeDelta>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ops: Vec<XlsxJournalOp>,
}

/// 将类型化单元格值与可选公式格式化为权威人类可读展示文本（供 DiffCard / SheetDiffOverlay 零解析复用）。
pub fn format_cell_display(val: &XlsxCellValue, formula: Option<&str>) -> String {
    if let Some(f) = formula {
        let trimmed = f.trim();
        let f_disp = if trimmed.starts_with('=') {
            trimmed.to_string()
        } else {
            format!("={trimmed}")
        };
        return match val {
            XlsxCellValue::Empty => f_disp,
            XlsxCellValue::Number(n) => {
                if n.fract() == 0.0 && n.abs() < 1e15 {
                    format!("{f_disp} ({})", *n as i64)
                } else {
                    format!("{f_disp} ({n})")
                }
            }
            XlsxCellValue::Text(s) => format!("{f_disp} ({s})"),
            XlsxCellValue::Bool(b) => format!("{f_disp} ({})", if *b { "TRUE" } else { "FALSE" }),
            XlsxCellValue::Error(e) => format!("{f_disp} ({e})"),
        };
    }
    match val {
        XlsxCellValue::Empty => "（空）".to_string(),
        XlsxCellValue::Text(s) => s.clone(),
        XlsxCellValue::Number(n) => {
            if n.fract() == 0.0 && n.abs() < 1e15 {
                format!("{}", *n as i64)
            } else {
                format!("{n}")
            }
        }
        XlsxCellValue::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        XlsxCellValue::Error(e) => e.clone(),
    }
}

/// 将单步 `XlsxSheetLayoutOverride` 增量合并到目标覆写结构。
pub(super) fn merge_layout_override(dst: &mut XlsxSheetLayoutOverride, delta: &XlsxSheetLayoutOverride) {
    for (col, w) in &delta.col_widths {
        dst.col_widths.insert(*col, *w);
    }
    for (row, h) in &delta.row_heights {
        dst.row_heights.insert(*row, *h);
    }
    if delta.freeze_row.is_some() {
        dst.freeze_row = delta.freeze_row;
    }
    if delta.freeze_col.is_some() {
        dst.freeze_col = delta.freeze_col;
    }
    if delta.hidden_rows.is_some() {
        dst.hidden_rows = delta.hidden_rows.clone();
    }
    if delta.hidden_cols.is_some() {
        dst.hidden_cols = delta.hidden_cols.clone();
    }
    if delta.tab_color.is_some() {
        dst.tab_color = delta.tab_color.clone();
    }
    if delta.auto_filter_ref.is_some() {
        dst.auto_filter_ref = delta.auto_filter_ref.clone();
    }
    if delta.data_validations.is_some() {
        dst.data_validations = delta.data_validations.clone();
    }
    if delta.conditional_formats.is_some() {
        dst.conditional_formats = delta.conditional_formats.clone();
    }
    if delta.charts.is_some() {
        dst.charts = delta.charts.clone();
    }
    if delta.page_setup.is_some() {
        dst.page_setup = delta.page_setup.clone();
    }
}

/// 将工作表当前 `XlsxSheetLayoutOverride` 同步投影到 `XlsxSheetMeta`。
pub(super) fn apply_layout_override_to_sheet_meta(
    sheet: &mut crate::doc::native_xlsx::XlsxSheetMeta,
    lo: &XlsxSheetLayoutOverride,
) {
    for (c, w) in &lo.col_widths {
        sheet.col_widths.insert(*c, *w);
    }
    for (r, h) in &lo.row_heights {
        sheet.row_heights.insert(*r, *h);
    }
    if let Some(fr) = lo.freeze_row {
        sheet.freeze_row = fr;
    }
    if let Some(fc) = lo.freeze_col {
        sheet.freeze_col = fc;
    }
    if let Some(hr) = &lo.hidden_rows {
        sheet.hidden_rows = hr.clone();
    }
    if let Some(hc) = &lo.hidden_cols {
        sheet.hidden_cols = hc.clone();
    }
    if let Some(tc) = &lo.tab_color {
        sheet.tab_color = tc.clone();
    }
    if let Some(af) = &lo.auto_filter_ref {
        sheet.auto_filter_ref = af.clone();
    }
    if let Some(dv) = &lo.data_validations {
        sheet.data_validations = dv.clone();
    }
    if let Some(cf) = &lo.conditional_formats {
        sheet.conditional_formats = cf.clone();
    }
    if let Some(ch) = &lo.charts {
        sheet.charts = ch.clone();
    }
    if let Some(ps) = &lo.page_setup {
        sheet.page_setup = Some(ps.clone());
    }
}

/// 提取 `XlsxSheetMeta` 的布局基线快照，供 `rebuild_overlay` 回放 `LayoutDelta` 前还原。
pub(super) fn extract_sheet_layout_baseline(
    sheet: &crate::doc::native_xlsx::XlsxSheetMeta,
) -> XlsxSheetLayoutOverride {
    XlsxSheetLayoutOverride {
        col_widths: sheet.col_widths.clone(),
        row_heights: sheet.row_heights.clone(),
        freeze_row: Some(sheet.freeze_row),
        freeze_col: Some(sheet.freeze_col),
        hidden_rows: Some(sheet.hidden_rows.clone()),
        hidden_cols: Some(sheet.hidden_cols.clone()),
        tab_color: Some(sheet.tab_color.clone()),
        auto_filter_ref: Some(sheet.auto_filter_ref.clone()),
        data_validations: Some(sheet.data_validations.clone()),
        conditional_formats: Some(sheet.conditional_formats.clone()),
        charts: Some(sheet.charts.clone()),
        page_setup: sheet.page_setup.clone(),
    }
}

/// 内存未保存增量中的单格叠加态。
#[derive(Debug, Clone)]
pub(super) struct CellOverlay {
    pub(super) action: XlsxCellPatchOp,
    pub(super) style_index: Option<u32>,
}

/// 后端内存工作簿会话。
#[derive(Debug, Clone)]
pub struct XlsxSession {
    pub session_id: String,
    pub generation: u64,
    pub workspace_id: String,
    pub ws_root: PathBuf,
    pub artifact_id: String,
    pub rel_path: String,
    pub source_rel_path: Option<String>,
    pub read_only: bool,
    pub revision: u64,
    pub persisted_revision: u64,
    /// 最近一次已落盘状态对应的活跃事务栈确定性指纹（替代仅靠 `revision != persisted_revision` 的粗粒度脏态判定）。
    pub(super) persisted_fingerprint: u64,
    /// 是否由崩溃恢复 WAL 重放了未保存事务。
    pub(super) recovered_from_wal: bool,
    /// WAL 恢复/丢弃的可观测状态（`recovered` / `discarded_*` / None），供 UI/故障注入核对。
    pub(super) wal_recovery: Option<String>,
    pub disk_baseline_sha256: String,
    /// 打开会话时冻结的不可变原始工作簿基线（跨 `⌘S` 永不覆写）。
    pub(super) origin: SessionOrigin,
    /// 当前活跃基线检查点 ID：`None` 表示以 `origin` 为基线，`Some(id)` 表示以 `checkpoints[id]` 为基线。
    pub(super) active_base_checkpoint_id: Option<String>,
    /// 结构检查点字节存储（`ckpt_id -> BaseBytesRef`）。
    pub(super) checkpoints: HashMap<String, BaseBytesRef>,
    /// 按活跃基线隔离维护的样式表（确保跨 `StructureCheckpoint` 撤销/重做时样式索引永不悬空）。
    pub(super) style_pools: HashMap<Option<String>, Vec<crate::doc::xlsx_styles::XlsxStyleDef>>,
    /// 按活跃基线记录其内置样式数（`save_session` 压缩写盘时仅追加 `[base_style_count..]`）。
    pub(super) base_style_counts: HashMap<Option<String>, usize>,
    pub overview: XlsxWorkbookOverview,
    pub journal: Vec<XlsxTransaction>,
    pub undo_cursor: usize,
    /// `request_id -> (payload_hash, resulting_revision)`，保证同键幂等、异载冲突。
    pub(super) idempotent_receipts: HashMap<String, (String, u64)>,
    /// 当前 `journal[replay_start..undo_cursor]` 物化后的增量覆盖层：`(sheet_id, row, col) -> CellOverlay`。
    pub(super) overlay: HashMap<(String, u32, u32), CellOverlay>,
    /// 仅样式覆写层：`(sheet_id, row, col) -> style_index`。
    pub(super) style_overrides: HashMap<(String, u32, u32), u32>,
    /// 当前活跃基线内置的 `styles.len()`，保存时仅将 `[base_style_count..]` 增量追加到 `xl/styles.xml`。
    pub(super) base_style_count: usize,
    /// 当前活跃基线中各工作表 `sheet_id -> merges`。
    pub(super) base_merges: HashMap<String, Vec<XlsxMergeRange>>,
    /// 当前活跃基线中各工作表 `sheet_id -> 初始布局快照`。
    pub(super) base_layouts: HashMap<String, XlsxSheetLayoutOverride>,
    /// 工作表 `part_path -> Vec<XlsxMergeRange>` 的合并区增量覆盖层。
    pub(super) merge_overrides: HashMap<String, Vec<XlsxMergeRange>>,
    /// 工作表 `part_path -> XlsxSheetLayoutOverride` 的列宽/行高/冻结窗格增量覆盖层。
    pub(super) layout_overrides: HashMap<String, XlsxSheetLayoutOverride>,
    /// 当前活跃基线周期内值/公式发生变化的公式格（`sheet_id -> 坐标集合`）：
    /// 保存时只剥离这些格的 `<v>` 缓存，未受影响公式的缓存逐字节保留。
    pub(super) dirty_formula_coords: HashMap<String, BTreeSet<(u32, u32)>>,
    /// 会话级归档缓存：共享字符串 + 各工作表 XML + 稀疏行锚点（仅派生加速层）。
    pub(super) archive_cache: Option<Arc<SessionArchiveCache>>,
    /// 会话级公式求值缓存（WP-2.2）：`sheet_id -> 整表最新求值结果`，仅派生加速层。
    pub(super) evaluated_cache: HashMap<String, EvaluatedSheetCache>,
    /// 求值缓存世代：任何值/公式/样式/布局/结构变更递增，跨锁写入时据此做乐观校验。
    pub(super) evaluated_epoch: u64,
    /// 长操作取消令牌（WP-2.2）：排序/替换/去重/全表重算等逐行循环据此提前退出。
    /// 新长操作开启或会话发生变更时递增，使先行者立即失效（不会产生任何部分写入）。
    pub(super) long_op_epoch: Arc<AtomicU64>,
}

/// 单次会话缓存的原始文件大小上限；超过则回退到按需磁盘读取。
pub(super) const SESSION_CACHE_MAX_FILE_BYTES: usize = 50 * 1024 * 1024;
/// 单次会话缓存的解压后总字节上限（防止高压缩比文件撑爆内存）。
pub(super) const SESSION_CACHE_MAX_DECOMPRESSED_BYTES: usize = 200 * 1024 * 1024;
/// 求值缓存单表最多保留的单元格数（超过则不缓存该表，仅本次读取受益）。
pub(super) const EVALUATED_CACHE_MAX_CELLS: usize = 200_000;
/// 求值缓存最多保留的工作表数（超出时整体清空，避免多表工作簿内存无界增长）。
pub(super) const EVALUATED_CACHE_MAX_SHEETS: usize = 8;
/// 求值缓存跨表总单元格预算（超出时整体清空后重建，把常驻内存钉在 ~单表整表级别）。
pub(super) const EVALUATED_CACHE_TOTAL_MAX_CELLS: usize = 400_000;

/// 会话级整表求值缓存（WP-2.2）。
///
/// `read_range_with_session` 在视口内出现公式时需要「整表读 + 整表求值」，滚动期间每个 Tile
/// 都会重复一次。缓存以 `(sheet_id, epoch)` 为键、以「覆盖到的最大行列」为有效性边界：
/// 请求矩形超出覆盖范围、或会话发生任何值/公式/样式/布局/结构变更（`epoch` 递增）即视为失效。
#[derive(Debug, Clone)]
pub(super) struct EvaluatedSheetCache {
    /// 写入时的会话求值世代，与 `XlsxSession::evaluated_epoch` 不一致即失效。
    pub(super) epoch: u64,
    /// 求值结果覆盖的最大行（含）。
    pub(super) end_row: u32,
    /// 求值结果覆盖的最大列（含）。
    pub(super) end_col: u32,
    pub(super) cells: Arc<HashMap<(u32, u32), XlsxCell>>,
}

#[derive(Debug)]
pub(super) struct CachedSheetXml {
    pub(super) sheet_id: String,
    pub(super) name: String,
    pub(super) xml: Arc<Vec<u8>>,
    pub(super) anchors: Vec<(u32, usize)>,
    pub(super) total_rows: u32,
    pub(super) total_cols: u32,
}

#[derive(Debug)]
pub(super) struct SessionArchiveCache {
    pub(super) shared_strings: Arc<Vec<String>>,
    pub(super) sheets_by_part: HashMap<String, CachedSheetXml>,
    pub(super) part_by_sheet_id: HashMap<String, String>,
}

impl SessionArchiveCache {
    pub(super) fn sheet(&self, sheet_id: &str) -> Option<&CachedSheetXml> {
        let part = self.part_by_sheet_id.get(sheet_id)?;
        self.sheets_by_part.get(part)
    }
}

pub(super) fn build_session_archive_cache(file_bytes: &[u8]) -> Option<Arc<SessionArchiveCache>> {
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
    #[serde(default)]
    pub read_only: bool,
    pub revision: u64,
    pub persisted_revision: u64,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending_proposal_ids: Vec<String>,
    #[serde(default)]
    pub recovered_from_wal: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wal_recovery: Option<String>,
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

/// W4/W5 隔离试算前后样本（统一 `beforeValue`/`afterValue` + 权威展示态文本）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxDryRunSample {
    pub sheet_id: String,
    #[serde(default)]
    pub sheet_name: String,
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
    #[serde(default)]
    pub before_display: String,
    #[serde(default)]
    pub after_display: String,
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub touched_sheets: Vec<String>,
    pub affected_count: usize,
    pub samples: Vec<XlsxDryRunSample>,
    #[serde(default)]
    pub diagnostics: XlsxLinterReport,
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
pub(super) const MAX_SORT_CELLS: u64 = 1_000_000;
/// 排序响应回传的受影响格上限：前端收尾会整段重读视口 tile，无需回传全量格。
pub(super) const MAX_SORT_AFFECTED_CELLS: usize = 20_000;
/// 重算扫描总预算（单元格），超出时明确报告 `truncated` 而不静默跳过。
pub(super) const RECALC_TOTAL_CELL_BUDGET: usize = 500_000;
pub(super) const RECALC_PER_SHEET_BUDGET: usize = 200_000;
pub(super) const RECALC_SHEET_LIMIT: usize = 50;
/// 长操作取消检查间隔（行/条）：每 256 次迭代做一次无锁 `AtomicU64` 读取，开销可忽略。
pub(super) const LONG_OP_CANCEL_CHECK_INTERVAL: usize = 256;

impl XlsxSession {
    pub(super) fn current_fingerprint(&self) -> u64 {
        compute_active_journal_fingerprint(&self.journal, self.undo_cursor)
    }

    pub fn is_dirty(&self) -> bool {
        !self.read_only
            && (self.current_fingerprint() != self.persisted_fingerprint
                || self.has_pending_drafts())
    }

    pub(super) fn find_active_structure_base(
        &self,
    ) -> Option<(usize, String, XlsxWorkbookOverview)> {
        let cursor = self.undo_cursor.min(self.journal.len());
        for (idx, tx) in self.journal[..cursor].iter().enumerate().rev() {
            if tx.tombstoned {
                continue;
            }
            for op in tx.ops.iter().rev() {
                if let XlsxJournalOp::StructureCheckpoint {
                    after_checkpoint_id,
                    after_overview,
                    ..
                } = op
                {
                    return Some((idx, after_checkpoint_id.clone(), after_overview.clone()));
                }
            }
        }
        None
    }

    pub(super) fn active_base_replay_start(&self) -> usize {
        self.find_active_structure_base()
            .map(|(idx, _, _)| idx + 1)
            .unwrap_or(0)
    }

    pub(super) fn active_base_bytes_ref(&self) -> BaseBytesRef {
        if let Some(ckpt_id) = self.active_base_checkpoint_id.as_deref() {
            if let Some(bref) = self.checkpoints.get(ckpt_id) {
                return bref.clone();
            }
        }
        self.origin.bytes.clone()
    }

    /// 失效会话级求值缓存（WP-2.2）：任何使单元格最终值/公式/样式索引可能变化的状态变更后必须调用。
    pub(super) fn invalidate_evaluated_cache(&mut self) {
        self.evaluated_epoch = self.evaluated_epoch.wrapping_add(1);
        self.evaluated_cache.clear();
    }

    /// 开启一次长操作并取得取消票据；后到者（或任何会话变更）会使先行的长操作立即失效。
    pub(super) fn start_long_operation(&self) -> LongOpTicket {
        let epoch = self.long_op_epoch.fetch_add(1, Ordering::SeqCst) + 1;
        LongOpTicket {
            epoch,
            token: Arc::clone(&self.long_op_epoch),
        }
    }

    /// 会话状态变更后的派生层统一失效：整表求值缓存作废 + 在飞长操作立即失效（WP-2.2）。
    pub(super) fn invalidate_derived_state(&mut self) {
        self.invalidate_evaluated_cache();
        self.long_op_epoch.fetch_add(1, Ordering::SeqCst);
    }

    /// 写回整表求值结果（乐观校验：`epoch` 已被推进则丢弃，绝不写入过期求值）。
    pub(super) fn store_evaluated_sheet(
        &mut self,
        sheet_id: &str,
        epoch: u64,
        end_row: u32,
        end_col: u32,
        cells: Arc<HashMap<(u32, u32), XlsxCell>>,
    ) {
        if epoch != self.evaluated_epoch {
            return;
        }
        if cells.len() > EVALUATED_CACHE_MAX_CELLS {
            return;
        }
        if self.evaluated_cache.len() >= EVALUATED_CACHE_MAX_SHEETS
            && !self.evaluated_cache.contains_key(sheet_id)
        {
            self.evaluated_cache.clear();
        }
        let total_cells: usize = self
            .evaluated_cache
            .values()
            .map(|entry| entry.cells.len())
            .fold(0usize, usize::saturating_add);
        if total_cells.saturating_add(cells.len()) > EVALUATED_CACHE_TOTAL_MAX_CELLS {
            self.evaluated_cache.clear();
        }
        self.evaluated_cache.insert(
            sheet_id.to_string(),
            EvaluatedSheetCache {
                epoch,
                end_row,
                end_col,
                cells,
            },
        );
    }

    pub(super) fn sync_active_style_pool(&mut self) {
        self.style_pools.insert(
            self.active_base_checkpoint_id.clone(),
            self.overview.styles.clone(),
        );
    }

    pub(super) fn append_wal(&self, records: &[super::wal::XlsxWalRecord]) {
        if self.read_only || records.is_empty() {
            return;
        }
        super::wal::append_records(
            &self.ws_root,
            &self.artifact_id,
            &self.origin.sha256,
            &self.rel_path,
            records,
        );
    }

    pub(super) fn cleanup_temp_files(&self) {
        self.origin.bytes.cleanup_temp();
        for bref in self.checkpoints.values() {
            bref.cleanup_temp();
        }
    }

    pub fn has_pending_drafts(&self) -> bool {
        self.journal[..self.undo_cursor]
            .iter()
            .any(|tx| !tx.tombstoned && tx.origin == XlsxTxOrigin::AgentDraft)
    }

    pub fn pending_proposal_ids(&self) -> Vec<String> {
        self.journal[..self.undo_cursor]
            .iter()
            .filter(|tx| !tx.tombstoned && tx.origin == XlsxTxOrigin::AgentDraft)
            .filter_map(|tx| tx.proposal_id.clone())
            .collect()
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
        let can_undo = self.journal[..self.undo_cursor]
            .iter()
            .any(|tx| !tx.tombstoned);
        let can_redo = self.journal[self.undo_cursor..]
            .iter()
            .any(|tx| !tx.tombstoned);
        XlsxSessionSnapshot {
            session_id: self.session_id.clone(),
            generation: self.generation,
            workspace_id: self.workspace_id.clone(),
            artifact_id: self.artifact_id.clone(),
            rel_path: self.rel_path.clone(),
            source_rel_path: self.source_rel_path.clone(),
            read_only: self.read_only,
            revision: self.revision,
            persisted_revision: self.persisted_revision,
            dirty: self.is_dirty(),
            can_undo,
            can_redo,
            pending_proposal_ids: self.pending_proposal_ids(),
            recovered_from_wal: self.recovered_from_wal,
            wal_recovery: self.wal_recovery.clone(),
            disk_baseline_sha256: self.disk_baseline_sha256.clone(),
            overview,
        }
    }

    pub(super) fn apply_cell_patches_to_overlay(&mut self, patches: &[XlsxCellPatch]) {
        for p in patches {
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
    }

    pub(super) fn rebuild_overlay(&mut self) {
        self.rebuild_overlay_with_cache(None);
    }

    pub(super) fn rebuild_overlay_with_cache(
        &mut self,
        prebuilt_cache: Option<Option<Arc<SessionArchiveCache>>>,
    ) {
        let prev_base_id = self.active_base_checkpoint_id.clone();
        let (
            replay_start,
            next_base_id,
            mut next_overview,
            next_base_style_count,
            next_base_merges,
            next_base_layouts,
        ) = if let Some((idx, ckpt_id, ckpt_overview)) = self.find_active_structure_base() {
            let base_style_cnt = self
                .base_style_counts
                .get(&Some(ckpt_id.clone()))
                .copied()
                .unwrap_or(ckpt_overview.styles.len());
            let base_merges: HashMap<String, Vec<XlsxMergeRange>> = ckpt_overview
                .sheets
                .iter()
                .map(|s| (s.sheet_id.clone(), s.merges.clone()))
                .collect();
            let base_layouts: HashMap<String, XlsxSheetLayoutOverride> = ckpt_overview
                .sheets
                .iter()
                .map(|s| (s.sheet_id.clone(), extract_sheet_layout_baseline(s)))
                .collect();
            (
                idx + 1,
                Some(ckpt_id),
                ckpt_overview,
                base_style_cnt,
                base_merges,
                base_layouts,
            )
        } else {
            (
                0,
                None,
                self.origin.overview.clone(),
                self.origin.style_count,
                self.origin.merges.clone(),
                self.origin.layouts.clone(),
            )
        };

        if let Some(pool) = self.style_pools.get(&next_base_id) {
            next_overview.styles = pool.clone();
        } else {
            self.style_pools
                .insert(next_base_id.clone(), next_overview.styles.clone());
        }

        self.active_base_checkpoint_id = next_base_id.clone();
        self.base_style_count = next_base_style_count;
        self.base_merges = next_base_merges;
        self.base_layouts = next_base_layouts;
        self.overview = next_overview;

        if let Some(cache_opt) = prebuilt_cache {
            self.archive_cache = cache_opt;
        } else if prev_base_id != next_base_id {
            self.archive_cache = self
                .active_base_bytes_ref()
                .load_bytes()
                .ok()
                .and_then(|bytes| build_session_archive_cache(&bytes));
            self.dirty_formula_coords.clear();
        }

        self.overlay.clear();
        self.style_overrides.clear();
        self.merge_overrides.clear();
        self.layout_overrides.clear();
        // WP-2.2：重放增量层意味着单元格最终值/公式可能整体变化，整表求值缓存立即失效，
        // 并且在飞的排序/替换/全表重算等长操作必须立即中止（其结果已基于过期快照）。
        self.invalidate_derived_state();

        let cursor = self.undo_cursor.min(self.journal.len());
        let active_txs: Vec<XlsxTransaction> = if replay_start <= cursor {
            self.journal[replay_start..cursor]
                .iter()
                .filter(|tx| !tx.tombstoned)
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        for tx in &active_txs {
            self.apply_cell_patches_to_overlay(&tx.patches);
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
            for op in &tx.ops {
                match op {
                    XlsxJournalOp::CellPatches { patches, .. } => {
                        self.apply_cell_patches_to_overlay(patches);
                    }
                    XlsxJournalOp::MergeDelta(md) => {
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
                    XlsxJournalOp::LayoutDelta {
                        sheet_id,
                        part_path,
                        after,
                        ..
                    } => {
                        let entry = self
                            .layout_overrides
                            .entry(part_path.clone())
                            .or_default();
                        merge_layout_override(entry, after);
                        if let Some(sheet) = self
                            .overview
                            .sheets
                            .iter_mut()
                            .find(|s| s.sheet_id == *sheet_id)
                        {
                            apply_layout_override_to_sheet_meta(sheet, after);
                        }
                    }
                    XlsxJournalOp::StructureCheckpoint { .. } => {}
                }
            }
        }
    }
}

pub(super) fn registry() -> &'static Mutex<HashMap<(String, String), XlsxSession>> {
    static REG: OnceLock<Mutex<HashMap<(String, String), XlsxSession>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn next_generation() -> u64 {
    static GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
}

pub(super) fn normalize_rel(rel_path: &str) -> String {
    rel_path.replace('\\', "/")
}

pub(super) fn resolve_abs(ws_root: &Path, rel_path: &str) -> Result<PathBuf, IpcError> {
    crate::workspace::resolve_in_workspace(ws_root, rel_path)
}

pub(super) fn action_to_affected(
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

pub(super) fn cell_to_inverse_op(cell: Option<&XlsxCell>) -> XlsxCellPatchOp {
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

/// 长操作取消票据（WP-2.2）：排序/替换/去重/全表重算在锁外逐行循环里做**无锁**世代检查，
/// 一旦有更新的长操作开启或会话发生任何变更，`is_active()` 立即转 false，循环必须马上退出。
#[derive(Debug, Clone)]
pub(super) struct LongOpTicket {
    epoch: u64,
    token: Arc<AtomicU64>,
}

impl LongOpTicket {
    pub(super) fn is_active(&self) -> bool {
        self.token.load(Ordering::SeqCst) == self.epoch
    }
}

/// 长操作被更新请求取代时的统一中止错误：不产生任何部分写入，前端可安全重试（WP-2.2）。
pub(super) fn long_operation_cancelled_error() -> IpcError {
    IpcError::new(
        "ED_XLSX_OPERATION_CANCELLED",
        "操作已被更新的请求取消（期间会话发生了新的编辑或长操作），未写入任何变更，请重试",
        true,
        false,
    )
}
