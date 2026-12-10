use super::*;
use crate::doc::native_xlsx::{
    format_a1, read_range_from_bytes, FormulaCacheState, XlsxCell, XlsxCellPatch, XlsxCellPatchOp,
    XlsxCellValue, XlsxRangeReadResult, XlsxWorkbookOverview,
};
use crate::ipc::IpcError;
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::Arc;

/// 会话内「磁盘基线 + 未保存增量」的完整范围快照（不触发公式求值）。
pub(super) struct SessionRangeSnapshot {
    pub(super) revision: u64,
    pub(super) cells: HashMap<(u32, u32), XlsxCell>,
    pub(super) truncated: bool,
}

/// 读取排序/重算所需的完整范围：磁盘基线 + 会话 overlay + 样式覆写。
/// 与 `read_range_with_session` 同源同语义，但不做 tile 过滤与公式求值，交由调用方决定。
pub(super) fn collect_session_range_cells(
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
    let _ = ws_root;
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (revision, overlay_snapshot, style_snapshot, cache, active_base_ref) = {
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
        (
            ses.revision,
            overlay,
            styles,
            ses.archive_cache.clone(),
            ses.active_base_bytes_ref(),
        )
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
        let bytes = active_base_ref.load_bytes()?;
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
pub(super) fn merge_overlay_cells(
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
pub(super) struct SheetRecalcRequest {
    pub(super) sheet_id: String,
    pub(super) end_row: u32,
    pub(super) end_col: u32,
    pub(super) overlay: HashMap<(u32, u32), CellOverlay>,
    pub(super) styles: HashMap<(u32, u32), u32>,
    pub(super) changed: Vec<(u32, u32)>,
}

pub(super) struct SheetRecalcOutcome {
    pub(super) sheet_id: String,
    pub(super) affected: Vec<XlsxAffectedCell>,
    pub(super) dirty_formula_coords: Vec<(u32, u32)>,
}

pub(super) fn build_recalc_request_from_maps(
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

pub(super) fn build_recalc_request(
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
pub(super) struct SheetRecalcMeta {
    pub(super) sheet_id: String,
    pub(super) name: String,
    pub(super) end_row: u32,
    pub(super) end_col: u32,
    pub(super) overlay: HashMap<(u32, u32), CellOverlay>,
    pub(super) styles: HashMap<(u32, u32), u32>,
}

pub(super) fn build_recalc_sheets(ses: &XlsxSession) -> Vec<SheetRecalcMeta> {
    build_recalc_sheets_from(&ses.overview, &ses.overlay, &ses.style_overrides)
}

pub(super) fn build_recalc_sheets_from(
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

/// 计算保存前需要写回 `<v>` 的脏公式缓存（跨表脏公式）。
///
/// 仅返回 `dirty` 中的公式格；工作簿全部工作表参与求值，跨表引用可拿到最新依赖值。
pub(super) fn compute_dirty_formula_caches(
    _ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    dirty: &HashMap<String, BTreeSet<(u32, u32)>>,
) -> Result<HashMap<(String, u32, u32), XlsxCellValue>, IpcError> {
    if dirty.is_empty() {
        return Ok(HashMap::new());
    }
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel);
    let (sheets, cache, active_base) = {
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
            build_recalc_sheets(ses),
            ses.archive_cache.clone(),
            ses.active_base_bytes_ref(),
        )
    };

    let mut base_bytes_cache: Option<Arc<Vec<u8>>> = None;
    let mut maps: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
    for meta in &sheets {
        if let Some(cells) =
            load_recalc_sheet(meta, cache.as_deref(), &active_base, &mut base_bytes_cache)
        {
            maps.insert(meta.sheet_id.clone(), cells);
        }
    }

    let max_passes = sheets.len().max(1) + 1;
    for _ in 0..max_passes {
        let mut changed_any = false;
        for meta in &sheets {
            let Some(current) = maps.get(&meta.sheet_id) else {
                continue;
            };
            let mut other_sheets: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
            for other in &sheets {
                if other.sheet_id == meta.sheet_id {
                    continue;
                }
                if let Some(cells) = maps.get(&other.sheet_id) {
                    other_sheets.insert(other.name.clone(), cells.clone());
                }
            }
            let mut eval_cells = current.clone();
            crate::doc::xlsx_formula::evaluate_sheet_cells_with_workbook(
                &mut eval_cells,
                &other_sheets,
            );
            let Some(target) = maps.get_mut(&meta.sheet_id) else {
                continue;
            };
            for (coord, evaluated) in eval_cells {
                if let Some(cell) = target.get_mut(&coord) {
                    if cell.value != evaluated.value || cell.cache_state != evaluated.cache_state {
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

    let mut caches = HashMap::new();
    for (sheet_id, coords) in dirty {
        let Some(cells) = maps.get(sheet_id) else {
            continue;
        };
        for (row, col) in coords {
            let Some(cell) = cells.get(&(*row, *col)) else {
                continue;
            };
            if cell.formula.is_none() {
                continue;
            }
            if matches!(
                cell.cache_state,
                Some(FormulaCacheState::Verified) | Some(FormulaCacheState::Error)
            ) {
                caches.insert((sheet_id.clone(), *row, *col), cell.value.clone());
            }
        }
    }
    Ok(caches)
}

fn load_recalc_sheet(
    meta: &SheetRecalcMeta,
    cache: Option<&SessionArchiveCache>,
    active_base: &BaseBytesRef,
    base_bytes_cache: &mut Option<Arc<Vec<u8>>>,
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
        if base_bytes_cache.is_none() {
            *base_bytes_cache = Some(active_base.load_bytes().ok()?);
        }
        let bytes = base_bytes_cache.as_deref().map(Vec::as_slice).unwrap_or(&[]);
        read_range_from_bytes(
            bytes,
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
    requests: &[SheetRecalcRequest],
    recalc_sheets: &[SheetRecalcMeta],
    cache: Option<&SessionArchiveCache>,
    active_base: &BaseBytesRef,
) -> Result<Option<Vec<SheetRecalcOutcome>>, IpcError> {
    if recalc_sheets.is_empty() || requests.is_empty() {
        return Ok(None);
    }
    let mut base_bytes_cache: Option<Arc<Vec<u8>>> = None;
    let mut maps: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
    let mut total_cells = 0usize;
    for meta in recalc_sheets {
        if let Some(cells) = load_recalc_sheet(meta, cache, active_base, &mut base_bytes_cache) {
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
            crate::doc::xlsx_formula::evaluate_sheet_cells_with_workbook(
                &mut eval_cells,
                &other_sheets,
            );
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
pub(super) fn recalculate_requests(
    requests: Vec<SheetRecalcRequest>,
    recalc_sheets: &[SheetRecalcMeta],
    cache: Option<Arc<SessionArchiveCache>>,
    active_base: &BaseBytesRef,
) -> Result<Vec<SheetRecalcOutcome>, IpcError> {
    if requests.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(outcomes) = recalculate_requests_workbook(
        &requests,
        recalc_sheets,
        cache.as_deref(),
        active_base,
    )? {
        return Ok(outcomes);
    }
    recalculate_requests_single_sheet(requests, cache, active_base)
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
pub(super) fn rewrite_cross_sheet_references(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    old_name: &str,
    replacement: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let (snapshot, recalc_sheets, cache, active_base) = {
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
            ses.active_base_bytes_ref(),
        )
    };
    let mut base_bytes_cache: Option<Arc<Vec<u8>>> = None;
    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    for meta in &recalc_sheets {
        let Some(cells) = load_recalc_sheet(
            meta,
            cache.as_deref(),
            &active_base,
            &mut base_bytes_cache,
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
        Err(err) => Err(IpcError::new(
            "ED_XLSX_CROSS_SHEET_REWRITE_FAILED",
            &format!(
                "工作表重命名/删除后重写跨表公式失败（{}）：{}；请重试或手工核对公式",
                err.code, err.message
            ),
            true,
            false,
        )),
    }
}

/// 在锁外对单个工作表做增量下游重算（无跨表公式时的快路径）。
fn recalculate_requests_single_sheet(
    requests: Vec<SheetRecalcRequest>,
    cache: Option<Arc<SessionArchiveCache>>,
    active_base: &BaseBytesRef,
) -> Result<Vec<SheetRecalcOutcome>, IpcError> {
    if requests.is_empty() {
        return Ok(Vec::new());
    }
    let mut base_bytes_cache: Option<Arc<Vec<u8>>> = None;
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
            if base_bytes_cache.is_none() {
                base_bytes_cache = Some(active_base.load_bytes()?);
            }
            let bytes = base_bytes_cache.as_deref().map(Vec::as_slice).unwrap_or(&[]);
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
pub(super) fn carry_over_page_setups(previous: &XlsxWorkbookOverview, next: &mut XlsxWorkbookOverview) {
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

pub(super) fn merge_recalc_outcomes(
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

pub(super) fn record_recalc_outcomes(workspace_id: &str, rel_path: &str, outcomes: &[SheetRecalcOutcome]) {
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
pub(super) fn mark_changed_coords_dirty(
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

#[allow(clippy::too_many_arguments)]
pub(super) fn recalculate_and_record(
    workspace_id: &str,
    rel_path: &str,
    requests: Vec<SheetRecalcRequest>,
    changed_by_sheet: &HashMap<String, Vec<(u32, u32)>>,
    affected: &mut Vec<XlsxAffectedCell>,
    recalc_sheets: &[SheetRecalcMeta],
    cache: Option<Arc<SessionArchiveCache>>,
    active_base: &BaseBytesRef,
) {
    match recalculate_requests(requests, recalc_sheets, cache, active_base) {
        Ok(outcomes) => {
            merge_recalc_outcomes(affected, &outcomes);
            record_recalc_outcomes(workspace_id, rel_path, &outcomes);
        }
        Err(_) => mark_changed_coords_dirty(workspace_id, rel_path, changed_by_sheet),
    }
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

    let (snapshot, sheets, overlay_bounds, long_op) = {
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
        (
            ses.snapshot(),
            ses.overview.sheets.clone(),
            bounds,
            ses.start_long_operation(),
        )
    };

    let mut scanned_cells = 0usize;
    let mut scanned_sheets = 0usize;
    let mut verified_formulas = 0usize;
    let mut unsupported_formulas = 0usize;
    let mut error_formulas = 0usize;
    let mut truncated = sheets.len() > RECALC_SHEET_LIMIT;
    let mut maps: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();

    for sheet in sheets.iter().take(RECALC_SHEET_LIMIT) {
        // WP-2.2：全表重算是长操作，逐表做无锁取消检查——被更新的请求取代时立即止损，
        // 以 `truncated = true` 如实上报本次扫描不完整（本命令只读取，不写任何权威状态）。
        if !long_op.is_active() {
            truncated = true;
            break;
        }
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
            Ok(range) => {
                truncated = truncated || range.truncated;
                scanned_cells += range.cells.len();
                scanned_sheets += 1;
                maps.insert(sheet.sheet_id.clone(), range.cells);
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

    // 跨表公式必须用整工作簿上下文求值；逐表 `evaluate_sheet_cells` 会把其他表引用算成旧值/0。
    let max_passes = sheets.len().max(1) + 1;
    for _ in 0..max_passes {
        let mut changed_any = false;
        for sheet in sheets.iter().take(RECALC_SHEET_LIMIT) {
            let Some(current) = maps.get(&sheet.sheet_id) else {
                continue;
            };
            let mut other_sheets: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
            for other in sheets.iter().take(RECALC_SHEET_LIMIT) {
                if other.sheet_id == sheet.sheet_id {
                    continue;
                }
                if let Some(cells) = maps.get(&other.sheet_id) {
                    other_sheets.insert(other.name.clone(), cells.clone());
                }
            }
            let mut eval_cells = current.clone();
            crate::doc::xlsx_formula::evaluate_sheet_cells_with_workbook(
                &mut eval_cells,
                &other_sheets,
            );
            let Some(target) = maps.get_mut(&sheet.sheet_id) else {
                continue;
            };
            for (coord, evaluated) in eval_cells {
                if let Some(cell) = target.get_mut(&coord) {
                    if cell.value != evaluated.value || cell.cache_state != evaluated.cache_state {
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

    for cells in maps.values() {
        for cell in cells.values() {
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

    Ok(XlsxRecalculateResult {
        session: snapshot,
        scanned_sheets,
        verified_formulas,
        unsupported_formulas,
        error_formulas,
        truncated,
    })
}

