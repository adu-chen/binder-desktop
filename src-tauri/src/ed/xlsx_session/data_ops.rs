use super::*;
use crate::doc::native_xlsx::{
    format_a1, inspect_workbook_bytes, read_range_from_bytes, FormulaCacheState, XlsxCell,
    XlsxCellPatch, XlsxCellPatchOp, XlsxCellValue, XlsxRangeReadResult, MAX_XLSX_COLS,
    MAX_XLSX_ROWS,
};
use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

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
    let _ = ws_root;
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());
    let (
        revision,
        sheet_bounds,
        full_overlay_snapshot,
        full_style_snapshot,
        all_overlays,
        all_styles,
        cache,
        active_base_ref,
        evaluated_epoch,
        cached_evaluation,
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
        let bounds = ses
            .overview
            .sheets
            .iter()
            .find(|s| s.sheet_id == sheet_id)
            .map(|s| (s.row_count, s.col_count))
            .unwrap_or((end_row + 1, end_col + 1));
        let mut all_overlays: HashMap<String, HashMap<(u32, u32), CellOverlay>> = HashMap::new();
        for ((sid, r, c), ov) in &ses.overlay {
            all_overlays
                .entry(sid.clone())
                .or_default()
                .insert((*r, *c), ov.clone());
        }
        let mut all_styles: HashMap<String, HashMap<(u32, u32), u32>> = HashMap::new();
        for ((sid, r, c), si) in &ses.style_overrides {
            all_styles
                .entry(sid.clone())
                .or_default()
                .insert((*r, *c), *si);
        }
        let sub = all_overlays.get(sheet_id).cloned().unwrap_or_default();
        let ssub = all_styles.get(sheet_id).cloned().unwrap_or_default();
        // WP-2.2：带上求值世代与当前表的整表求值缓存候选（覆盖范围在算出 full_end 后再校验）。
        let cached_evaluation = ses.evaluated_cache.get(sheet_id).map(|entry| {
            (
                entry.epoch,
                entry.end_row,
                entry.end_col,
                Arc::clone(&entry.cells),
            )
        });
        (
            ses.revision,
            bounds,
            sub,
            ssub,
            all_overlays,
            all_styles,
            ses.archive_cache.clone(),
            ses.active_base_bytes_ref(),
            ses.evaluated_epoch,
            cached_evaluation,
        )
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

    // 优先走会话归档缓存（定点切片 + Early Exit）；无缓存时回退到当前活跃基线字节（SessionOrigin 或最新 StructureCheckpoint）。
    let disk_bytes: Option<Arc<Vec<u8>>> = if cache.is_none() {
        Some(active_base_ref.load_bytes()?)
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
        let bytes = disk_bytes.as_deref().map(Vec::as_slice).ok_or_else(|| {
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

    // W4 / S1：当视口内存在公式时，在整表上下文（磁盘基线 + 全表会话增量）上求值，避免视口外依赖格被截断为 0。
    // WP-2.2：整表求值结果按「(工作表, 求值世代)」缓存——滚动读 Tile 时只要会话没变就直接按矩形切片复用，
    // 不再每个 Tile 都重读整表（最高 20 万格）并重跑一次整表求值。
    let mut pending_cache_store: Option<(u32, u32, Arc<HashMap<(u32, u32), XlsxCell>>)> = None;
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

        // 缓存命中条件：世代一致（无任何变更/撤销/重做/草稿/结构变更）且覆盖范围包住整表求值范围。
        let cached_full: Option<Arc<HashMap<(u32, u32), XlsxCell>>> =
            cached_evaluation.as_ref().and_then(
                |(entry_epoch, entry_end_row, entry_end_col, cells)| {
                    let epoch_matches = *entry_epoch == evaluated_epoch;
                    let covers = *entry_end_row >= full_end_row && *entry_end_col >= full_end_col;
                    if epoch_matches && covers {
                        Some(Arc::clone(cells))
                    } else {
                        None
                    }
                },
            );

        let evaluated_map: Arc<HashMap<(u32, u32), XlsxCell>> = if let Some(map) = cached_full {
            map
        } else {
            let mut eval_truncated = base.truncated;
            let mut eval_map: HashMap<(u32, u32), XlsxCell> =
                if start_row == 0 && start_col == 0 && end_row >= full_end_row && end_col >= full_end_col {
                    base.cells.into_iter().map(|c| ((c.row, c.col), c)).collect()
                } else {
                    let full_disk =
                        read_sheet_range(sheet_id, 0, full_end_row, 0, full_end_col, 200_000)?;
                    eval_truncated = full_disk.truncated;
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
                                .map(|sheet| (sheet.sheet_id, sheet.name, sheet.row_count, sheet.col_count))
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
                    // 其他表同样必须合并未提交 overlay/style；只读磁盘基线会把已编辑的跨表依赖算成旧值。
                    let mut rows = rows;
                    let mut cols = cols;
                    if let Some(overlay) = all_overlays.get(&other_sheet_id) {
                        for (r, c) in overlay.keys() {
                            rows = rows.max(r + 1);
                            cols = cols.max(c + 1);
                        }
                    }
                    if let Some(styles) = all_styles.get(&other_sheet_id) {
                        for (r, c) in styles.keys() {
                            rows = rows.max(r + 1);
                            cols = cols.max(c + 1);
                        }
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
                        if let Some(overlay) = all_overlays.get(&other_sheet_id) {
                            for ((row, col), ov) in overlay {
                                let prev_style = all_styles
                                    .get(&other_sheet_id)
                                    .and_then(|styles| styles.get(&(*row, *col)))
                                    .copied()
                                    .or(ov.style_index)
                                    .or_else(|| smap.get(&(*row, *col)).and_then(|cell| cell.style_index));
                                let affected = action_to_affected(
                                    &other_sheet_id,
                                    *row,
                                    *col,
                                    prev_style,
                                    &ov.action,
                                );
                                if matches!(affected.value, XlsxCellValue::Empty)
                                    && affected.formula.is_none()
                                    && affected.style_index.is_none()
                                {
                                    smap.remove(&(*row, *col));
                                } else {
                                    smap.insert(
                                        (*row, *col),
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
                        }
                        if let Some(styles) = all_styles.get(&other_sheet_id) {
                            for ((row, col), style_index) in styles {
                                if let Some(cell) = smap.get_mut(&(*row, *col)) {
                                    cell.style_index = Some(*style_index);
                                } else {
                                    smap.insert(
                                        (*row, *col),
                                        XlsxCell {
                                            row: *row,
                                            col: *col,
                                            address: format_a1(*row, *col),
                                            value: XlsxCellValue::Empty,
                                            formula: None,
                                            cache_state: None,
                                            style_index: Some(*style_index),
                                        },
                                    );
                                }
                            }
                        }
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

            let evaluated = Arc::new(eval_map);
            // 截断读（超出单元格预算）的求值结果不完整，绝不写入缓存，避免后续切片读到缺格。
            if !eval_truncated {
                pending_cache_store =
                    Some((full_end_row, full_end_col, Arc::clone(&evaluated)));
            }
            evaluated
        };

        let mut evaluated: Vec<XlsxCell> = evaluated_map
            .values()
            .filter(|c| c.row >= start_row && c.row <= end_row && c.col >= start_col && c.col <= end_col)
            .cloned()
            .collect();
        evaluated.sort_by_key(|c| (c.row, c.col));
        base.cells = evaluated;
    }

    if let Some((cache_end_row, cache_end_col, cells)) = pending_cache_store {
        store_evaluated_sheet_snapshot(
            &key,
            sheet_id,
            evaluated_epoch,
            cache_end_row,
            cache_end_col,
            cells,
        );
    }

    Ok((base, revision))
}

/// 把整表求值结果写回会话级缓存（锁内乐观校验：世代已被推进则丢弃，绝不写入过期求值）。
fn store_evaluated_sheet_snapshot(
    key: &(String, String),
    sheet_id: &str,
    epoch: u64,
    end_row: u32,
    end_col: u32,
    cells: Arc<HashMap<(u32, u32), XlsxCell>>,
) {
    let Ok(mut guard) = registry().lock() else {
        return;
    };
    let Some(ses) = guard.get_mut(key) else {
        return;
    };
    ses.store_evaluated_sheet(sheet_id, epoch, end_row, end_col, cells);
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
pub(super) fn pivot_area_hit_tables(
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

pub(super) fn pivot_area_hit(
    sheet: &crate::doc::native_xlsx::XlsxSheetMeta,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
) -> Option<(String, String)> {
    pivot_area_hit_tables(&sheet.pivot_tables, start_row, end_row, start_col, end_col)
}

pub(super) fn pivot_area_protected(name: &str, location: &str) -> IpcError {
    IpcError::new(
        "XLSX_PIVOT_AREA_PROTECTED",
        &format!(
            "目标区域与数据透视表「{name}」输出区（{location}）重叠；透视表区域为只读保护区，请先移动或删除透视表，或选择其他区域"
        ),
        false,
        false,
    )
}

/// WP-3.1e · 纯排序次序计算：返回参与排序的数据行与排序后的行序列（无数据时两者相等）。
fn compute_sort_order(
    cells: &HashMap<(u32, u32), XlsxCell>,
    range: XlsxSortRange,
    keys: &[XlsxSortKey],
    has_header: bool,
) -> (Vec<u32>, Vec<u32>) {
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
        return (sort_rows.clone(), sort_rows);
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
    (sort_rows, sorted_rows)
}

/// WP-3.1e · 纯排序补丁构建：正/逆补丁、内容/样式随行移动、公式引用按行位移。
fn build_sort_patches(
    cells: &HashMap<(u32, u32), XlsxCell>,
    sheet_id: &str,
    range: XlsxSortRange,
    sort_rows: &[u32],
    sorted_rows: &[u32],
    should_cancel: &dyn Fn() -> bool,
) -> Result<(Vec<XlsxCellPatch>, Vec<XlsxCellPatch>, Vec<XlsxAffectedCell>), IpcError> {
    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    let mut inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut affected_cells: Vec<XlsxAffectedCell> = Vec::new();
    for (idx, &dst_row) in sort_rows.iter().enumerate() {
        // WP-2.2：逐行做无锁取消检查，被更新的请求取代时立即放弃（补丁尚未提交，零副作用）。
        if idx % LONG_OP_CANCEL_CHECK_INTERVAL == 0 && !should_cancel() {
            return Err(long_operation_cancelled_error());
        }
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

    Ok((patches, inverse_patches, affected_cells))
}

/// WP-3.1e · 供 `xlsx_edit` 的 `data.sort` 算子：只读规划排序补丁（不提交、不推进 revision），
/// 校验口径与手工排序一致（保护/枢轴/合并区/单次上限/版本一致性）。
pub fn plan_sort_for_agent(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    range: XlsxSortRange,
    keys: &[XlsxSortKey],
    has_header: bool,
) -> Result<(Vec<XlsxCellPatch>, Vec<XlsxCellPatch>, Vec<XlsxAffectedCell>), IpcError> {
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
    let snapshot = inspect_open_session_snapshot(ws_root, rel_path)?.ok_or_else(|| {
        IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
    })?;
    let sheet = snapshot
        .overview
        .sheets
        .iter()
        .find(|sheet| sheet.sheet_id == sheet_id)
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
    let cell_count = (range.end_row - range.start_row + 1) as u64
        * (range.end_col - range.start_col + 1) as u64;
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
    let collected = collect_session_range_cells(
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
    if collected.truncated {
        return Err(IpcError::new(
            "ED_XLSX_SORT_RANGE_TOO_LARGE",
            "排序范围读取被截断，已中止以避免只排序部分数据",
            false,
            false,
        ));
    }
    if collected.revision != snapshot.revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }
    let mut cells = collected.cells;
    crate::doc::xlsx_formula::evaluate_sheet_cells(&mut cells);
    let (sort_rows, sorted_rows) = compute_sort_order(&cells, range, keys, has_header);
    if sort_rows.len() <= 1 || sorted_rows == sort_rows {
        return Ok((Vec::new(), Vec::new(), Vec::new()));
    }
    build_sort_patches(&cells, sheet_id, range, &sort_rows, &sorted_rows, &|| true)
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

    let (session_revision, long_op) = {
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
        // WP-2.2：登记长操作票据——后续任何新长操作或会话变更会让本次排序立即失效。
        (ses.revision, ses.start_long_operation())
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

    if !long_op.is_active() {
        return Err(long_operation_cancelled_error());
    }

    let mut cells = snapshot.cells;
    crate::doc::xlsx_formula::evaluate_sheet_cells(&mut cells);

    let (sort_rows, sorted_rows) = compute_sort_order(&cells, range, keys, has_header);
    if sort_rows.len() <= 1 || sorted_rows == sort_rows {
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
    let (patches, inverse_patches, mut affected_cells) = build_sort_patches(
        &cells,
        sheet_id,
        range,
        &sort_rows,
        &sorted_rows,
        &|| long_op.is_active(),
    )?;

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
        origin: XlsxTxOrigin::Manual,
        proposal_id: None,
        tombstoned: false,
        base_revision: ses.revision,
        resulting_revision: next_revision,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
        ops: Vec::new(),
    };
    ses.journal.push(transaction.clone());
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_revision;
    // WP-2.2：事务落地改变了单元格最终值/公式，整表求值缓存与在飞长操作同步失效。
    ses.invalidate_derived_state();
    ses.append_wal(&[wal::XlsxWalRecord::TxAppended {
        tx: transaction,
        undo_cursor: ses.undo_cursor,
        revision: next_revision,
    }]);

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
    let active_base = ses.active_base_bytes_ref();
    let snapshot = ses.snapshot();
    drop(guard);

    recalculate_and_record(
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected_cells,
        &recalc_sheets,
        cache,
        &active_base,
    );

    Ok(XlsxMutationResult {
        session: snapshot,
        idempotent_hit: false,
        affected_cells,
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
    let (end_row, end_col, revision, pivot_tables, long_op) = {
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
        (
            end_row,
            end_col,
            ses.revision,
            pivot_tables,
            ses.start_long_operation(),
        )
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

    // WP-2.2：全表替换是长操作，逐格做无锁取消检查（补丁未提交前中止零副作用）。
    if !long_op.is_active() {
        return Err(long_operation_cancelled_error());
    }
    let (patches, inverse_patches, mut affected_cells, changed) = build_replace_patches(
        &snapshot.cells,
        sheet_id,
        needle,
        replacement,
        &|| long_op.is_active(),
    )?;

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
    let tx = XlsxTransaction {
        tx_id: format!("xtx-replace-{}", uuid::Uuid::new_v4()),
        request_id: format!("replace-{}", uuid::Uuid::new_v4()),
        source: "manual".to_string(),
        origin: XlsxTxOrigin::Manual,
        proposal_id: None,
        tombstoned: false,
        base_revision: ses.revision,
        resulting_revision: next_revision,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
        ops: Vec::new(),
    };
    ses.journal.push(tx.clone());
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_revision;
    // WP-2.2：事务落地改变了单元格最终值/公式，整表求值缓存与在飞长操作同步失效。
    ses.invalidate_derived_state();
    ses.append_wal(&[wal::XlsxWalRecord::TxAppended {
        tx,
        undo_cursor: ses.undo_cursor,
        revision: next_revision,
    }]);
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
    let active_base = ses.active_base_bytes_ref();
    let out_snapshot = ses.snapshot();
    drop(guard);

    recalculate_and_record(
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected_cells,
        &recalc_sheets,
        cache,
        &active_base,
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

/// WP-3.1d · 全表替换的纯补丁构建：给定范围单元格快照产出正/逆补丁、受影响格与变更坐标。
/// `should_cancel` 供长操作逐格取消检查（代理路径传恒真）。
pub fn build_replace_patches(
    cells: &HashMap<(u32, u32), crate::doc::native_xlsx::XlsxCell>,
    sheet_id: &str,
    query: &str,
    replacement: &str,
    should_cancel: &dyn Fn() -> bool,
) -> Result<
    (
        Vec<XlsxCellPatch>,
        Vec<XlsxCellPatch>,
        Vec<XlsxAffectedCell>,
        Vec<(u32, u32)>,
    ),
    IpcError,
> {
    let needle = query.trim();
    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    let mut inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut affected_cells: Vec<XlsxAffectedCell> = Vec::new();
    let mut changed: Vec<(u32, u32)> = Vec::new();
    for (scan_index, (&(row, col), cell)) in cells.iter().enumerate() {
        if scan_index % LONG_OP_CANCEL_CHECK_INTERVAL == 0 && !should_cancel() {
            return Err(long_operation_cancelled_error());
        }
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
    Ok((patches, inverse_patches, affected_cells, changed))
}

/// WP-3.1d · 供 `xlsx_edit` 的 `data.replace` 算子：只读规划全表替换补丁（不提交、不推进 revision），
/// 由调用方并入同一草稿事务。枢轴表保护区内命中直接拒绝，与手工 `replace_all` 同语义。
pub fn plan_replace_all_for_agent(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    query: &str,
    replacement: &str,
) -> Result<(Vec<XlsxCellPatch>, Vec<XlsxCellPatch>, Vec<XlsxAffectedCell>), IpcError> {
    if query.trim().is_empty() {
        return Err(IpcError::new(
            "ED_XLSX_REPLACE_QUERY_REQUIRED",
            "替换内容不能为空",
            false,
            false,
        ));
    }
    let snapshot = inspect_open_session_snapshot(ws_root, rel_path)?
        .ok_or_else(|| IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false))?;
    let sheet = snapshot
        .overview
        .sheets
        .iter()
        .find(|sheet| sheet.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    if sheet.protected {
        return Err(IpcError::new(
            "DOC_XLSX_SHEET_PROTECTED",
            &format!("工作表「{}」处于保护状态，拒绝全表替换", sheet.name),
            false,
            false,
        ));
    }
    let end_row = sheet.row_count.saturating_sub(1);
    let end_col = sheet.col_count.saturating_sub(1);
    let budget = (((end_row as u64) + 1).saturating_mul((end_col as u64) + 1))
        .min(1_000_000)
        .max(1) as usize;
    let range = collect_session_range_cells(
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
    if range.revision != snapshot.revision {
        return Err(IpcError::new(
            "ED_XLSX_REVISION_CONFLICT",
            "并发修改导致会话版本推进，请重试",
            false,
            false,
        ));
    }
    let (patches, inverse_patches, affected_cells, _changed) =
        build_replace_patches(&range.cells, sheet_id, query, replacement, &|| true)?;
    for patch in &patches {
        if let Some((name, location)) =
            pivot_area_hit_tables(&sheet.pivot_tables, patch.row, patch.row, patch.col, patch.col)
        {
            return Err(pivot_area_protected(&name, &location));
        }
    }
    Ok((patches, inverse_patches, affected_cells))
}

/// WP-3.1e · 纯去重行判定：按选中列文本签名找出重复行，返回保留行与删除行数。
fn plan_dedupe_rows(
    cells: &HashMap<(u32, u32), XlsxCell>,
    start_col: u32,
    end_col: u32,
    first_data_row: u32,
    end_row: u32,
    should_cancel: &dyn Fn() -> bool,
) -> Result<(Vec<u32>, usize), IpcError> {
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut kept_rows: Vec<u32> = Vec::new();
    let mut removed = 0usize;
    for row in first_data_row..=end_row {
        // WP-2.2：逐行做无锁取消检查，被更新的请求取代时立即放弃（尚未提交任何补丁）。
        if (row - first_data_row) as usize % LONG_OP_CANCEL_CHECK_INTERVAL == 0 && !should_cancel()
        {
            return Err(long_operation_cancelled_error());
        }
        let mut parts: Vec<String> = Vec::new();
        let mut all_empty = true;
        for col in start_col..=end_col {
            let text = cells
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

    Ok((kept_rows, removed))
}

/// WP-3.1e · 纯去重补丁构建：重复行删除后把保留行上移（内容/样式/公式引用随行移动），并清空尾部残留。
#[allow(clippy::too_many_arguments)]
fn build_dedupe_patches(
    cells: &HashMap<(u32, u32), XlsxCell>,
    sheet_id: &str,
    start_col: u32,
    end_col: u32,
    first_data_row: u32,
    end_row: u32,
    kept_rows: &[u32],
    should_cancel: &dyn Fn() -> bool,
) -> Result<
    (
        Vec<XlsxCellPatch>,
        Vec<XlsxCellPatch>,
        Vec<XlsxAffectedCell>,
        std::collections::HashSet<(u32, u32)>,
    ),
    IpcError,
> {
    let mut patches: Vec<XlsxCellPatch> = Vec::new();
    let mut inverse_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut affected_cells: Vec<XlsxAffectedCell> = Vec::new();
    let mut touched: std::collections::HashSet<(u32, u32)> = std::collections::HashSet::new();
    for (offset, &src_row) in kept_rows.iter().enumerate() {
        if offset % LONG_OP_CANCEL_CHECK_INTERVAL == 0 && !should_cancel() {
            return Err(long_operation_cancelled_error());
        }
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
            &cells,
        );
        patches.extend(forward);
        inverse_patches.extend(inverse);
        affected_cells.extend(affected);
        touched.extend(coords);
    }
    let tail_start = first_data_row + kept_rows.len() as u32;
    for tail_row in tail_start..=end_row {
        for col in start_col..=end_col {
            let Some(cell) = cells.get(&(tail_row, col)) else {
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

    Ok((patches, inverse_patches, affected_cells, touched))
}

/// WP-3.1e · 供 `xlsx_edit` 的 `data.dedupe` 算子：只读规划去重补丁（不提交、不推进 revision），
/// 枢轴保护区/工作表边界/版本一致性与手工去重同口径；`removed == 0` 时返回空补丁。
#[allow(clippy::too_many_arguments)]
pub fn plan_dedupe_for_agent(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    has_header: bool,
) -> Result<(Vec<XlsxCellPatch>, Vec<XlsxCellPatch>, Vec<XlsxAffectedCell>, usize), IpcError> {
    if start_row > end_row || start_col > end_col {
        return Err(IpcError::new(
            "ED_XLSX_DEDUPE_RANGE_INVALID",
            "去重范围起点不能大于终点",
            false,
            false,
        ));
    }
    let snapshot = inspect_open_session_snapshot(ws_root, rel_path)?.ok_or_else(|| {
        IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
    })?;
    let sheet = snapshot
        .overview
        .sheets
        .iter()
        .find(|sheet| sheet.sheet_id == sheet_id)
        .ok_or_else(|| IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false))?;
    if let Some((name, location)) = pivot_area_hit(sheet, start_row, end_row, start_col, end_col) {
        return Err(pivot_area_protected(&name, &location));
    }
    let end_row = end_row.min(sheet.row_count.saturating_sub(1));
    let end_col = end_col.min(sheet.col_count.saturating_sub(1));
    if start_row > end_row || start_col > end_col {
        return Ok((Vec::new(), Vec::new(), Vec::new(), 0));
    }
    let budget = (((end_row - start_row) as u64 + 1)
        .saturating_mul((end_col - start_col) as u64 + 1))
    .min(1_000_000)
    .max(1) as usize;
    let collected = collect_session_range_cells(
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
    if collected.revision != snapshot.revision {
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
    let (kept_rows, removed) = plan_dedupe_rows(
        &collected.cells,
        start_col,
        end_col,
        first_data_row,
        end_row,
        &|| true,
    )?;
    if removed == 0 {
        return Ok((Vec::new(), Vec::new(), Vec::new(), 0));
    }
    let (patches, inverse_patches, affected_cells, _touched) = build_dedupe_patches(
        &collected.cells,
        sheet_id,
        start_col,
        end_col,
        first_data_row,
        end_row,
        &kept_rows,
        &|| true,
    )?;
    Ok((patches, inverse_patches, affected_cells, removed))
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
    let (revision, bounds, pivot_hit, long_op) = {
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
        (ses.revision, bounds, hit, ses.start_long_operation())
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
    let (kept_rows, removed) = plan_dedupe_rows(
        &snapshot.cells,
        start_col,
        end_col,
        first_data_row,
        end_row,
        &|| long_op.is_active(),
    )?;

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

    let (patches, inverse_patches, mut affected_cells, touched) = build_dedupe_patches(
        &snapshot.cells,
        sheet_id,
        start_col,
        end_col,
        first_data_row,
        end_row,
        &kept_rows,
        &|| long_op.is_active(),
    )?;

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
    let tx = XlsxTransaction {
        tx_id: format!("xtx-dedupe-{}", uuid::Uuid::new_v4()),
        request_id: format!("dedupe-{}", uuid::Uuid::new_v4()),
        source: "manual".to_string(),
        origin: XlsxTxOrigin::Manual,
        proposal_id: None,
        tombstoned: false,
        base_revision: ses.revision,
        resulting_revision: next_revision,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
        ops: Vec::new(),
    };
    ses.journal.push(tx.clone());
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_revision;
    // WP-2.2：事务落地改变了单元格最终值/公式，整表求值缓存与在飞长操作同步失效。
    ses.invalidate_derived_state();
    ses.append_wal(&[wal::XlsxWalRecord::TxAppended {
        tx,
        undo_cursor: ses.undo_cursor,
        revision: next_revision,
    }]);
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
    let active_base = ses.active_base_bytes_ref();
    let out_snapshot = ses.snapshot();
    drop(guard);

    recalculate_and_record(
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected_cells,
        &recalc_sheets,
        cache,
        &active_base,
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
        let before_value = before
            .map(|c| c.value.clone())
            .unwrap_or(XlsxCellValue::Empty);
        let before_formula = before.and_then(|c| c.formula.clone());
        let after_value = after
            .map(|c| c.value.clone())
            .unwrap_or(XlsxCellValue::Empty);
        let after_formula = after.and_then(|c| c.formula.clone());
        let before_display = format_cell_display(&before_value, before_formula.as_deref());
        let after_display = format_cell_display(&after_value, after_formula.as_deref());
        samples.push(XlsxDryRunSample {
            sheet_id: p.sheet_id.clone(),
            sheet_name: sheet_meta.name.clone(),
            row: p.row,
            col: p.col,
            address: format_a1(p.row, p.col),
            before_value,
            before_formula,
            after_value,
            after_formula,
            after_cache_state: after.and_then(|c| c.cache_state),
            before_display,
            after_display,
        });
    }

    // 全批扫描公式错误诊断（不再局限于前 20 格 samples）
    let mut diagnostics = XlsxLinterReport::default();
    let mut seen_diag_coords: std::collections::HashSet<(u32, u32)> =
        std::collections::HashSet::new();
    for p in patches {
        if !seen_diag_coords.insert((p.row, p.col)) {
            continue;
        }
        if let Some(after) = after_map.get(&(p.row, p.col)) {
            let loc = format!("{}!{}", sheet_meta.name, format_a1(p.row, p.col));
            if let XlsxCellValue::Error(ref err) = after.value {
                diagnostics.error_count += 1;
                diagnostics.diagnostics.push(XlsxLinterDiagnostic {
                    code: "XLSX_FORMULA_ERROR".to_string(),
                    severity: "error".to_string(),
                    location: loc,
                    message: format!("公式求值错误: {err}"),
                });
            } else if after.cache_state == Some(FormulaCacheState::Error) {
                diagnostics.error_count += 1;
                diagnostics.diagnostics.push(XlsxLinterDiagnostic {
                    code: "XLSX_FORMULA_ERROR".to_string(),
                    severity: "error".to_string(),
                    location: loc,
                    message: "公式求值处于错误态".to_string(),
                });
            }
        }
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
        touched_sheets: vec![sheet_meta.name.clone()],
        affected_count: patches.len(),
        samples,
        diagnostics,
    })
}


/**
 * WP-3.1a · 供 AG `xlsx_inspect` 在存在可编辑会话时读取权威草稿（0-based）。
 * 以 `ws_root + rel_path` 定位最近打开的会话（不强制打开新会话），返回范围结果与会话快照；
 * 无会话时返回 `Ok(None)`，由调用方回退到磁盘只读读取。本函数只读，不推进 revision。
 */
pub fn inspect_session_for_agent(
    ws_root: &Path,
    rel_path: &str,
    sheet_id: &str,
    start_row: u32,
    end_row: u32,
    start_col: u32,
    end_col: u32,
    max_cells: usize,
) -> Result<Option<(XlsxRangeReadResult, super::types::XlsxSessionSnapshot)>, IpcError> {
    let rel = normalize_rel(rel_path);
    let workspace_id = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        guard
            .iter()
            .find(|((_, key_rel), session)| key_rel == &rel && session.ws_root == ws_root)
            .map(|(_, session)| session.workspace_id.clone())
    };
    let Some(workspace_id) = workspace_id else {
        return Ok(None);
    };
    let (range, _revision) = read_range_with_session(
        ws_root,
        &workspace_id,
        &rel,
        sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        max_cells,
    )?;
    let snapshot = {
        let guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        guard
            .get(&(workspace_id, rel))
            .map(super::types::XlsxSession::snapshot)
    };
    Ok(snapshot.map(|snapshot| (range, snapshot)))
}

/** WP-3.1a · 返回指定工作簿当前已打开会话的快照（只读，不打开新会话）。 */
pub fn inspect_open_session_snapshot(
    ws_root: &Path,
    rel_path: &str,
) -> Result<Option<super::types::XlsxSessionSnapshot>, IpcError> {
    let rel = normalize_rel(rel_path);
    let guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    Ok(guard
        .iter()
        .find(|((_, key_rel), session)| key_rel == &rel && session.ws_root == ws_root)
        .map(|(_, session)| session.snapshot()))
}
