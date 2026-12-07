use super::*;
use crate::doc::native_xlsx::{
    format_a1, inspect_workbook_bytes, read_range_from_bytes, XlsxCell, XlsxCellPatch,
    XlsxCellPatchOp, XlsxCellValue, XlsxMergeRange, MAX_XLSX_COLS, MAX_XLSX_ROWS,
};
use crate::doc::xlsx_styles::{apply_style_patch, resolve_or_insert_style, XlsxStylePatch};
use crate::ipc::IpcError;
use crate::workspace::listing::update_xlsx_baseline;
use crate::workspace::save::save_atomic_checked;
use std::collections::HashMap;
use std::path::Path;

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
    if ses.read_only {
        return Err(IpcError::new(
            "ED_XLSX_READONLY_SESSION",
            "当前工作簿处于原件只读会话，禁止修改样式",
            false,
            false,
        ));
    }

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
        origin: XlsxTxOrigin::Manual,
        proposal_id: None,
        tombstoned: false,
        base_revision,
        resulting_revision: next_rev,
        patches: forward_patches,
        inverse_patches,
        merge_delta: None,
        ops: Vec::new(),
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
    if ses.read_only {
        return Err(IpcError::new(
            "ED_XLSX_READONLY_SESSION",
            "当前工作簿处于原件只读会话，禁止合并或取消合并",
            false,
            false,
        ));
    }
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
        origin: XlsxTxOrigin::Manual,
        proposal_id: None,
        tombstoned: false,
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
        ops: Vec::new(),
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
    if ses.read_only {
        return Err(IpcError::new(
            "ED_XLSX_READONLY_SESSION",
            "当前工作簿处于原件只读会话，禁止修改行列布局",
            false,
            false,
        ));
    }
    let sheet = ses
        .overview
        .sheets
        .iter_mut()
        .find(|s| s.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;

    let part_path = sheet.part_path.clone();
    let mut changed = false;
    let entry = ses.layout_overrides.entry(part_path.clone()).or_default();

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
        let latest = entry.clone();
        ses.direct_layout_overrides.insert(part_path, latest);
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
        if ses.read_only {
            return Err(IpcError::new(
                "ED_XLSX_READONLY_SESSION",
                "当前工作簿处于原件只读会话，禁止结构修改",
                false,
                false,
            ));
        }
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
    ses.base_layouts = carried
        .sheets
        .iter()
        .map(|s| (s.sheet_id.clone(), extract_sheet_layout_baseline(s)))
        .collect();
    ses.overview = carried;
    ses.archive_cache = next_cache;
    ses.journal.clear();
    ses.undo_cursor = 0;
    ses.overlay.clear();
    ses.style_overrides.clear();
    ses.merge_overrides.clear();
    ses.layout_overrides.clear();
    ses.direct_layout_overrides.clear();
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

