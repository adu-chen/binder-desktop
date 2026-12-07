use super::*;
use crate::doc::native_xlsx::{
    format_a1, read_range_from_bytes, sha256_hex, FormulaCacheState, XlsxCell, XlsxCellPatch,
    XlsxCellPatchOp, XlsxCellValue, XlsxWorkbookOverview, MAX_XLSX_COLS, MAX_XLSX_ROWS,
};
use crate::doc::xlsx_styles::{apply_style_patch, resolve_or_insert_style, XlsxStylePatch};
use crate::ipc::IpcError;
use std::collections::HashMap;
use std::path::Path;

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
    let _ = ws_root;
    let (overview_clone, existing_overlay, existing_style_overrides, target_coords, active_base_ref): (
        XlsxWorkbookOverview,
        HashMap<(String, u32, u32), CellOverlay>,
        HashMap<(String, u32, u32), u32>,
        Vec<(String, u32, u32)>,
        BaseBytesRef,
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
        if ses.read_only {
            return Err(IpcError::new(
                "ED_XLSX_READONLY_SESSION",
                "当前工作簿处于原件只读会话，请先创建可编辑副本后再修改",
                false,
                false,
            ));
        }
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
            ses.active_base_bytes_ref(),
        )
    };

    // 读取当前活跃基线对应格以构造精确 inverse_patches（在锁外执行，不依赖过时磁盘字节）
    let disk_bytes = active_base_ref.load_bytes()?;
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
        origin: if source == "agent_accepted" {
            XlsxTxOrigin::AgentAccepted
        } else {
            XlsxTxOrigin::Manual
        },
        proposal_id: None,
        tombstoned: false,
        base_revision,
        resulting_revision: next_rev,
        patches: patches.clone(),
        inverse_patches,
        merge_delta: None,
        ops: Vec::new(),
    };
    ses.journal.push(tx.clone());
    ses.undo_cursor = ses.journal.len();
    ses.revision = next_rev;
    ses.idempotent_receipts
        .insert(request_id.to_string(), (payload_hash, next_rev));
    ses.append_wal(&[wal::XlsxWalRecord::TxAppended {
        tx,
        undo_cursor: ses.undo_cursor,
        revision: next_rev,
    }]);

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
    let post_active_base = ses.active_base_bytes_ref();
    let snapshot = ses.snapshot();
    drop(guard);

    // 锁外增量重算下游公式，并把最新值与「需失效缓存」的公式坐标回填会话。
    recalculate_and_record(
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected,
        &recalc_sheets,
        cache,
        &post_active_base,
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
    let _ = ws_root;
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (snapshot, delta_patches, overlay_post, style_post, overview_post, history_cache, history_active_base) = {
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
                "当前工作簿处于原件只读会话，禁止撤销或重做",
                false,
                false,
            ));
        }

        let delta_patches: Vec<XlsxCellPatch> = if !redo {
            let mut target_idx = ses.undo_cursor;
            while target_idx > 0 && ses.journal[target_idx - 1].tombstoned {
                target_idx -= 1;
            }
            if target_idx == 0 {
                return Ok(XlsxMutationResult {
                    session: ses.snapshot(),
                    idempotent_hit: true,
                    affected_cells: Vec::new(),
                });
            }
            ses.undo_cursor = target_idx - 1;
            let tx = &ses.journal[ses.undo_cursor];
            let mut ps = tx.inverse_patches.clone();
            for op in &tx.ops {
                if let XlsxJournalOp::CellPatches { inverse_patches, .. } = op {
                    ps.extend(inverse_patches.clone());
                }
            }
            ps
        } else {
            let mut target_idx = ses.undo_cursor;
            while target_idx < ses.journal.len() && ses.journal[target_idx].tombstoned {
                target_idx += 1;
            }
            if target_idx >= ses.journal.len() {
                return Ok(XlsxMutationResult {
                    session: ses.snapshot(),
                    idempotent_hit: true,
                    affected_cells: Vec::new(),
                });
            }
            let tx = &ses.journal[target_idx];
            let mut ps = tx.patches.clone();
            for op in &tx.ops {
                if let XlsxJournalOp::CellPatches { patches, .. } = op {
                    ps.extend(patches.clone());
                }
            }
            ses.undo_cursor = target_idx + 1;
            ps
        };

        ses.revision += 1;
        ses.rebuild_overlay();
        ses.append_wal(&[wal::XlsxWalRecord::CursorMoved {
            undo_cursor: ses.undo_cursor,
            revision: ses.revision,
        }]);
        (
            ses.snapshot(),
            delta_patches,
            ses.overlay.clone(),
            ses.style_overrides.clone(),
            ses.overview.clone(),
            ses.archive_cache.clone(),
            ses.active_base_bytes_ref(),
        )
    };

    // 若包含纯样式变更（SetStyle），为避免前端刷新时将原格值覆盖为空，从当前活跃基线按包围盒补齐真实值/公式
    let has_style_patch = delta_patches
        .iter()
        .any(|p| matches!(p.action, XlsxCellPatchOp::SetStyle { .. }));
    let mut disk_cells_by_key: HashMap<(String, u32, u32), XlsxCell> = HashMap::new();
    if has_style_patch {
        if let Ok(bytes) = history_active_base.load_bytes() {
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
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected,
        &recalc_sheets,
        history_cache,
        &history_active_base,
    );

    Ok(XlsxMutationResult {
        session: snapshot,
        idempotent_hit: false,
        affected_cells: affected,
    })
}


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
    let idx = resolve_or_insert_style(&mut ses.overview.styles, merged);
    ses.sync_active_style_pool();
    ses.append_wal(&[wal::XlsxWalRecord::StylesSynced {
        base_checkpoint_id: ses.active_base_checkpoint_id.clone(),
        styles: ses.overview.styles.clone(),
    }]);
    Ok(idx)
}

/// 真 `logical_state_preview` 草稿事务落地结果（供 `de::xlsx_diff::stage_agent_proposal_tx` 构造 `XlsxProposal` 与 `XlsxProposalReceipt`）。
#[derive(Debug, Clone)]
pub struct StagedDraftTxResult {
    pub session: XlsxSessionSnapshot,
    pub tx_id: String,
    pub base_revision: u64,
    pub resulting_revision: u64,
    pub primary_sheet_id: String,
    pub primary_sheet_name: String,
    pub target_range_a1: String,
    pub touched_sheets: Vec<String>,
    pub affected_count: usize,
    pub affected_cells: Vec<XlsxAffectedCell>,
    pub samples: Vec<XlsxDryRunSample>,
    pub diagnostics: XlsxLinterReport,
    pub full_reload_needed: bool,
}

/// WP-1.3a：将代理提案以可屏蔽 `XlsxTxOrigin::AgentDraft` 事务直接写入 `ed::xlsx_session`（真 `logical_state_preview`）：
/// - 支持单事务跨多工作表（`CellPatches` / `MergeDelta` / `LayoutDelta`）；
/// - 原子屏蔽被重叠新提案取代的旧草稿事务（`tombstone_tx_ids`）并重放 `rebuild_overlay`；
/// - 实时物化进 `overlay` / `style_overrides` / `merge_overrides` / `layout_overrides` 并执行增量公式重算；
/// - 全量扫描全部变更格构建 `XlsxLinterReport`（不限于前 20 格样本）。
pub fn stage_draft_transaction(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    plan_id: &str,
    ops: Vec<XlsxJournalOp>,
    tombstone_tx_ids: &[String],
) -> Result<StagedDraftTxResult, IpcError> {
    if ops.is_empty() {
        return Err(IpcError::new(
            "ED_XLSX_EMPTY_TX",
            "草稿事务算子列表不能为空",
            false,
            false,
        ));
    }
    let _ = open_or_get_session(ws_root, workspace_id, rel_path, false, false)?;
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    // 1. 收集所有涉及的单元格补丁、工作表与合并/布局标记
    let mut flat_patches: Vec<XlsxCellPatch> = Vec::new();
    let mut has_merge_or_layout = false;
    let mut touched_sheet_ids: Vec<String> = Vec::new();
    let mut push_sheet = |sid: &str| {
        if !touched_sheet_ids.iter().any(|s| s == sid) {
            touched_sheet_ids.push(sid.to_string());
        }
    };
    for op in &ops {
        match op {
            XlsxJournalOp::CellPatches { patches, .. } => {
                for p in patches {
                    push_sheet(&p.sheet_id);
                    flat_patches.push(p.clone());
                }
            }
            XlsxJournalOp::MergeDelta(md) => {
                has_merge_or_layout = true;
                push_sheet(&md.sheet_id);
            }
            XlsxJournalOp::LayoutDelta { sheet_id, .. } => {
                has_merge_or_layout = true;
                push_sheet(sheet_id);
            }
            XlsxJournalOp::StructureCheckpoint { .. } => {
                has_merge_or_layout = true;
            }
        }
    }

    // 2. 锁内预检（若含被取代的旧提案 tx_id，先校验再获取快照准备读取当前活跃基线）
    let (
        sheet_names_by_id,
        existing_overlay,
        existing_style_overrides,
        pre_tombstone_coords,
        active_base_ref,
    ) = {
        let mut guard = registry()
            .lock()
            .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
        let ses = guard.get_mut(&key).ok_or_else(|| {
            IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
        })?;
        if ses.read_only {
            return Err(IpcError::new(
                "ED_XLSX_READONLY_SESSION",
                "只读预览会话不允许写入草稿提案",
                false,
                false,
            ));
        }

        // 先校验所有算子的坐标、数值有限性、保护态与合并非锚格
        let sheet_map: HashMap<String, crate::doc::native_xlsx::XlsxSheetMeta> = ses
            .overview
            .sheets
            .iter()
            .map(|s| (s.sheet_id.clone(), s.clone()))
            .collect();
        for sid in &touched_sheet_ids {
            let meta = sheet_map.get(sid).ok_or_else(|| {
                IpcError::new(
                    "DOC_XLSX_SHEET_NOT_FOUND",
                    &format!("未找到 sheetId={sid} 的工作表"),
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
        }
        for p in &flat_patches {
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
            if let Some(meta) = sheet_map.get(&p.sheet_id) {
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
        }

        // 若有重叠旧提案被本次新提案取代，先原子 tombstone 旧草稿事务并重放 overlay，确保“先回旧、再落新”无残留
        let mut extra_coords: Vec<(String, u32, u32)> = Vec::new();
        let mut tombstoned_wal: Vec<wal::XlsxWalRecord> = Vec::new();
        if !tombstone_tx_ids.is_empty() {
            let mut any_tombstoned = false;
            for tx in &mut ses.journal {
                if tombstone_tx_ids.iter().any(|id| id == &tx.tx_id) && !tx.tombstoned {
                    tx.tombstoned = true;
                    any_tombstoned = true;
                    tombstoned_wal.push(wal::XlsxWalRecord::TxTombstoned {
                        tx_id: tx.tx_id.clone(),
                        revision: ses.revision,
                    });
                    for p in &tx.patches {
                        extra_coords.push((p.sheet_id.clone(), p.row, p.col));
                    }
                    for op in &tx.ops {
                        if let XlsxJournalOp::CellPatches { patches, .. } = op {
                            for p in patches {
                                extra_coords.push((p.sheet_id.clone(), p.row, p.col));
                            }
                        }
                    }
                }
            }
            if any_tombstoned {
                ses.rebuild_overlay();
                ses.append_wal(&tombstoned_wal);
            }
        }

        let names: HashMap<String, String> = ses
            .overview
            .sheets
            .iter()
            .map(|s| (s.sheet_id.clone(), s.name.clone()))
            .collect();
        (
            names,
            ses.overlay.clone(),
            ses.style_overrides.clone(),
            extra_coords,
            ses.active_base_bytes_ref(),
        )
    };

    // 3. 锁外读取当前活跃基线对应包围盒以构造精准逆操作与 before 样本
    let disk_bytes = active_base_ref.load_bytes()?;
    let mut disk_cells: HashMap<(String, u32, u32), XlsxCell> = HashMap::new();
    let mut bounds_by_sheet: HashMap<String, (u32, u32, u32, u32)> = HashMap::new();
    for p in &flat_patches {
        bounds_by_sheet
            .entry(p.sheet_id.clone())
            .and_modify(|b| {
                b.0 = b.0.min(p.row);
                b.1 = b.1.max(p.row);
                b.2 = b.2.min(p.col);
                b.3 = b.3.max(p.col);
            })
            .or_insert((p.row, p.row, p.col, p.col));
    }
    for (sid, r, c) in &pre_tombstone_coords {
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

    // 构造 before 快照供样本比对，以及每条 CellPatches 算子的精确 inverse_patches
    let value_mutated_coords: std::collections::HashSet<(String, u32, u32)> = flat_patches
        .iter()
        .filter(|p| !matches!(p.action, XlsxCellPatchOp::SetStyle { .. }))
        .map(|p| (p.sheet_id.clone(), p.row, p.col))
        .collect();
    let mut before_by_coord: HashMap<(String, u32, u32), (XlsxCellValue, Option<String>)> =
        HashMap::new();
    for p in &flat_patches {
        let coord = (p.sheet_id.clone(), p.row, p.col);
        if before_by_coord.contains_key(&coord) {
            continue;
        }
        let (bv, bf) = if let Some(ov) = existing_overlay.get(&coord) {
            let aff = action_to_affected(&p.sheet_id, p.row, p.col, ov.style_index, &ov.action);
            (aff.value, aff.formula)
        } else if let Some(dc) = disk_cells.get(&coord) {
            (dc.value.clone(), dc.formula.clone())
        } else {
            (XlsxCellValue::Empty, None)
        };
        before_by_coord.insert(coord, (bv, bf));
    }

    let mut normalized_ops: Vec<XlsxJournalOp> = Vec::with_capacity(ops.len());
    let mut seen_inv: std::collections::HashSet<(String, u32, u32)> =
        std::collections::HashSet::new();
    for op in ops {
        match op {
            XlsxJournalOp::CellPatches { patches, .. } => {
                let mut inv = Vec::new();
                for p in &patches {
                    let coord = (p.sheet_id.clone(), p.row, p.col);
                    if seen_inv.insert(coord.clone()) {
                        let before_op = if !value_mutated_coords.contains(&coord) {
                            let prev_style = existing_style_overrides
                                .get(&coord)
                                .copied()
                                .or_else(|| {
                                    existing_overlay.get(&coord).and_then(|o| o.style_index)
                                })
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
                        inv.push(XlsxCellPatch {
                            sheet_id: p.sheet_id.clone(),
                            row: p.row,
                            col: p.col,
                            action: before_op,
                        });
                    }
                }
                normalized_ops.push(XlsxJournalOp::CellPatches {
                    patches,
                    inverse_patches: inv,
                });
            }
            other => normalized_ops.push(other),
        }
    }

    // 4. 写入统一 journal（origin = AgentDraft），实时物化到会话 overlay/merge/layout
    let tx_id = format!("xdraft-{}", uuid::Uuid::new_v4());
    let (base_revision, resulting_revision, mut affected, changed_by_sheet, requests, recalc_sheets, cache, post_active_base, snapshot) =
        {
            let mut guard = registry().lock().map_err(|_| {
                IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false)
            })?;
            let ses = guard.get_mut(&key).ok_or_else(|| {
                IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话已关闭", false, false)
            })?;
            ses.journal.truncate(ses.undo_cursor);
            let base_rev = ses.revision;
            let next_rev = base_rev + 1;
            let tx = XlsxTransaction {
                tx_id: tx_id.clone(),
                request_id: format!("draft-{plan_id}"),
                source: "agent_draft".to_string(),
                origin: XlsxTxOrigin::AgentDraft,
                proposal_id: Some(plan_id.to_string()),
                tombstoned: false,
                base_revision: base_rev,
                resulting_revision: next_rev,
                patches: Vec::new(),
                inverse_patches: Vec::new(),
                merge_delta: None,
                ops: normalized_ops.clone(),
            };
            ses.journal.push(tx.clone());
            ses.undo_cursor = ses.journal.len();
            ses.revision = next_rev;
            ses.rebuild_overlay();
            ses.append_wal(&[wal::XlsxWalRecord::TxAppended {
                tx,
                undo_cursor: ses.undo_cursor,
                revision: next_rev,
            }]);

            let mut affected_vec: Vec<XlsxAffectedCell> = Vec::with_capacity(flat_patches.len());
            let mut changed_map: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
            let mut emitted: std::collections::HashSet<(String, u32, u32)> =
                std::collections::HashSet::new();

            let all_coords_to_emit = flat_patches
                .iter()
                .map(|p| (p.sheet_id.clone(), p.row, p.col))
                .chain(pre_tombstone_coords.into_iter());
            for coord in all_coords_to_emit {
                if !emitted.insert(coord.clone()) {
                    continue;
                }
                let (ref sid, row, col) = coord;
                let style_idx = ses
                    .style_overrides
                    .get(&coord)
                    .copied()
                    .or_else(|| ses.overlay.get(&coord).and_then(|o| o.style_index))
                    .or_else(|| disk_cells.get(&coord).and_then(|c| c.style_index));
                let aff = if let Some(ov) = ses.overlay.get(&coord) {
                    action_to_affected(sid, row, col, style_idx, &ov.action)
                } else if let Some(dc) = disk_cells.get(&coord) {
                    XlsxAffectedCell {
                        sheet_id: sid.clone(),
                        row,
                        col,
                        address: format_a1(row, col),
                        value: dc.value.clone(),
                        formula: dc.formula.clone(),
                        cache_state: dc.cache_state,
                        style_index: style_idx,
                    }
                } else {
                    XlsxAffectedCell {
                        sheet_id: sid.clone(),
                        row,
                        col,
                        address: format_a1(row, col),
                        value: XlsxCellValue::Empty,
                        formula: None,
                        cache_state: None,
                        style_index: style_idx,
                    }
                };
                affected_vec.push(aff);
                changed_map
                    .entry(sid.clone())
                    .or_default()
                    .push((row, col));
            }

            let reqs: Vec<SheetRecalcRequest> = changed_map
                .iter()
                .filter_map(|(sid, changed)| build_recalc_request(ses, sid, changed))
                .collect();
            let rsheets = build_recalc_sheets(ses);
            let cache_clone = ses.archive_cache.clone();
            let post_base = ses.active_base_bytes_ref();
            let snap = ses.snapshot();
            (
                base_rev,
                next_rev,
                affected_vec,
                changed_map,
                reqs,
                rsheets,
                cache_clone,
                post_base,
                snap,
            )
        };

    // 5. 锁外跨表增量重算，将最新求值结果写回 affected 并记录脏公式坐标
    recalculate_and_record(
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected,
        &recalc_sheets,
        cache,
        &post_active_base,
    );

    // 6. 基于重算后 affected 构建代表样本（≤20 条）与全批诊断（不限前 20 格）
    let aff_by_coord: HashMap<(String, u32, u32), &XlsxAffectedCell> = affected
        .iter()
        .map(|a| ((a.sheet_id.clone(), a.row, a.col), a))
        .collect();

    let mut samples: Vec<XlsxDryRunSample> = Vec::with_capacity(flat_patches.len().min(20));
    let mut seen_sample: std::collections::HashSet<(String, u32, u32)> =
        std::collections::HashSet::new();
    for p in &flat_patches {
        if samples.len() >= 20 {
            break;
        }
        let coord = (p.sheet_id.clone(), p.row, p.col);
        if !seen_sample.insert(coord.clone()) {
            continue;
        }
        let sname = sheet_names_by_id
            .get(&p.sheet_id)
            .cloned()
            .unwrap_or_else(|| p.sheet_id.clone());
        let (before_value, before_formula) = before_by_coord
            .get(&coord)
            .cloned()
            .unwrap_or((XlsxCellValue::Empty, None));
        let (after_value, after_formula, after_cache_state) = aff_by_coord
            .get(&coord)
            .map(|a| (a.value.clone(), a.formula.clone(), a.cache_state))
            .unwrap_or((XlsxCellValue::Empty, None, None));
        let before_display = format_cell_display(&before_value, before_formula.as_deref());
        let after_display = format_cell_display(&after_value, after_formula.as_deref());
        samples.push(XlsxDryRunSample {
            sheet_id: p.sheet_id.clone(),
            sheet_name: sname,
            row: p.row,
            col: p.col,
            address: format_a1(p.row, p.col),
            before_value,
            before_formula,
            after_value,
            after_formula,
            after_cache_state,
            before_display,
            after_display,
        });
    }

    let mut diagnostics = XlsxLinterReport::default();
    for a in &affected {
        let sname = sheet_names_by_id
            .get(&a.sheet_id)
            .map(String::as_str)
            .unwrap_or(a.sheet_id.as_str());
        let loc = format!("{sname}!{}", a.address);
        if let XlsxCellValue::Error(ref err) = a.value {
            diagnostics.error_count += 1;
            diagnostics.diagnostics.push(XlsxLinterDiagnostic {
                code: "XLSX_FORMULA_ERROR".to_string(),
                severity: "error".to_string(),
                location: loc,
                message: format!("公式求值错误: {err}"),
            });
        } else if a.cache_state == Some(FormulaCacheState::Error) {
            diagnostics.error_count += 1;
            diagnostics.diagnostics.push(XlsxLinterDiagnostic {
                code: "XLSX_FORMULA_ERROR".to_string(),
                severity: "error".to_string(),
                location: loc,
                message: "公式求值处于错误态".to_string(),
            });
        }
    }

    let primary_sheet_id = touched_sheet_ids
        .first()
        .cloned()
        .unwrap_or_else(|| "1".to_string());
    let primary_sheet_name = sheet_names_by_id
        .get(&primary_sheet_id)
        .cloned()
        .unwrap_or_else(|| primary_sheet_id.clone());
    let touched_sheets: Vec<String> = touched_sheet_ids
        .iter()
        .map(|sid| {
            sheet_names_by_id
                .get(sid)
                .cloned()
                .unwrap_or_else(|| sid.clone())
        })
        .collect();

    let primary_patches: Vec<&XlsxCellPatch> = flat_patches
        .iter()
        .filter(|p| p.sheet_id == primary_sheet_id)
        .collect();
    let target_range_a1 = if primary_patches.is_empty() {
        "A1".to_string()
    } else {
        let mut min_r = u32::MAX;
        let mut max_r = 0u32;
        let mut min_c = u32::MAX;
        let mut max_c = 0u32;
        for p in &primary_patches {
            min_r = min_r.min(p.row);
            max_r = max_r.max(p.row);
            min_c = min_c.min(p.col);
            max_c = max_c.max(p.col);
        }
        if min_r == max_r && min_c == max_c {
            format_a1(min_r, min_c)
        } else {
            format!("{}:{}", format_a1(min_r, min_c), format_a1(max_r, max_c))
        }
    };

    let affected_count = flat_patches.len().max(normalized_ops.len());
    Ok(StagedDraftTxResult {
        session: snapshot,
        tx_id,
        base_revision,
        resulting_revision,
        primary_sheet_id,
        primary_sheet_name,
        target_range_a1,
        touched_sheets,
        affected_count,
        affected_cells: affected,
        samples,
        diagnostics,
        full_reload_needed: has_merge_or_layout,
    })
}

/// WP-1.3a：纯裁决接受草稿事务（将 `AgentDraft` 转为 `AgentAccepted`，不重放 overlay、不写盘、不连坐过期其他待审提案）。
pub fn accept_draft_transaction(
    workspace_id: &str,
    rel_path: &str,
    tx_id: &str,
) -> Result<XlsxSessionSnapshot, IpcError> {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    let ses = guard.get_mut(&key).ok_or_else(|| {
        IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
    })?;
    let tx = ses
        .journal
        .iter_mut()
        .find(|t| t.tx_id == tx_id)
        .ok_or_else(|| {
            IpcError::new("ED_XLSX_DRAFT_TX_NOT_FOUND", "未找到对应草稿事务", false, false)
        })?;
    if tx.tombstoned {
        return Err(IpcError::new(
            "DE_XLSX_PROPOSAL_EXPIRED",
            "该草稿提案已被取代或撤销，无法接受",
            false,
            false,
        ));
    }
    tx.origin = XlsxTxOrigin::AgentAccepted;
    tx.source = "agent_accepted".to_string();
    ses.append_wal(&[wal::XlsxWalRecord::TxOriginUpdated {
        tx_id: tx_id.to_string(),
        origin: XlsxTxOrigin::AgentAccepted,
        source: "agent_accepted".to_string(),
    }]);
    Ok(ses.snapshot())
}

/// WP-1.3a：精确单卡拒绝回滚（将对应草稿事务置 `tombstoned = true` 并 `rebuild_overlay()`，
/// 100% 保留其余待审提案及后续人工穿插编辑，返回受影响格与 `full_reload_needed`）。
pub fn tombstone_draft_transaction(
    workspace_id: &str,
    rel_path: &str,
    tx_id: &str,
) -> Result<(XlsxSessionSnapshot, Vec<XlsxAffectedCell>, bool), IpcError> {
    let rel = normalize_rel(rel_path);
    let key = (workspace_id.to_string(), rel.clone());

    let (touched_coords, full_reload_needed, overlay_post, style_post, overview_post, recalc_sheets, cache, post_active_base, snapshot) =
        {
            let mut guard = registry().lock().map_err(|_| {
                IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false)
            })?;
            let ses = guard.get_mut(&key).ok_or_else(|| {
                IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
            })?;
            let tx_idx = ses
                .journal
                .iter()
                .position(|t| t.tx_id == tx_id)
                .ok_or_else(|| {
                    IpcError::new("ED_XLSX_DRAFT_TX_NOT_FOUND", "未找到对应草稿事务", false, false)
                })?;

            let mut coords: Vec<(String, u32, u32)> = Vec::new();
            let mut has_struct_or_layout = false;
            {
                let tx = &mut ses.journal[tx_idx];
                if tx.tombstoned {
                    return Ok((ses.snapshot(), Vec::new(), false));
                }
                tx.tombstoned = true;
                for p in &tx.patches {
                    coords.push((p.sheet_id.clone(), p.row, p.col));
                }
                if tx.merge_delta.is_some() {
                    has_struct_or_layout = true;
                }
                for op in &tx.ops {
                    match op {
                        XlsxJournalOp::CellPatches { patches, .. } => {
                            for p in patches {
                                coords.push((p.sheet_id.clone(), p.row, p.col));
                            }
                        }
                        XlsxJournalOp::MergeDelta(_)
                        | XlsxJournalOp::LayoutDelta { .. }
                        | XlsxJournalOp::StructureCheckpoint { .. } => {
                            has_struct_or_layout = true;
                        }
                    }
                }
            }

            ses.revision += 1;
            ses.rebuild_overlay();
            ses.append_wal(&[wal::XlsxWalRecord::TxTombstoned {
                tx_id: tx_id.to_string(),
                revision: ses.revision,
            }]);
            let rsheets = build_recalc_sheets(ses);
            (
                coords,
                has_struct_or_layout,
                ses.overlay.clone(),
                ses.style_overrides.clone(),
                ses.overview.clone(),
                rsheets,
                ses.archive_cache.clone(),
                ses.active_base_bytes_ref(),
                ses.snapshot(),
            )
        };

    // 从当前活跃基线补齐回滚后已不在 overlay 中的单元格真实原值
    let mut disk_cells_by_key: HashMap<(String, u32, u32), XlsxCell> = HashMap::new();
    if !touched_coords.is_empty() {
        if let Ok(bytes) = post_active_base.load_bytes() {
            let mut bounds_by_sheet: HashMap<String, (u32, u32, u32, u32)> = HashMap::new();
            for (sid, r, c) in &touched_coords {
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
                if let Ok(rg) = read_range_from_bytes(&bytes, &sid, r0, r1, c0, c1, 50_000) {
                    for cell in rg.cells {
                        disk_cells_by_key.insert((sid.clone(), cell.row, cell.col), cell);
                    }
                }
            }
        }
    }

    let mut affected: Vec<XlsxAffectedCell> = Vec::new();
    let mut changed_by_sheet: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    let mut seen: std::collections::HashSet<(String, u32, u32)> = std::collections::HashSet::new();
    for coord in touched_coords {
        if !seen.insert(coord.clone()) {
            continue;
        }
        let (ref sid, row, col) = coord;
        let style_idx = style_post
            .get(&coord)
            .copied()
            .or_else(|| overlay_post.get(&coord).and_then(|o| o.style_index))
            .or_else(|| disk_cells_by_key.get(&coord).and_then(|c| c.style_index));
        let aff = if let Some(ov) = overlay_post.get(&coord) {
            action_to_affected(sid, row, col, style_idx, &ov.action)
        } else if let Some(dc) = disk_cells_by_key.get(&coord) {
            XlsxAffectedCell {
                sheet_id: sid.clone(),
                row,
                col,
                address: format_a1(row, col),
                value: dc.value.clone(),
                formula: dc.formula.clone(),
                cache_state: dc.cache_state,
                style_index: style_idx,
            }
        } else {
            XlsxAffectedCell {
                sheet_id: sid.clone(),
                row,
                col,
                address: format_a1(row, col),
                value: XlsxCellValue::Empty,
                formula: None,
                cache_state: None,
                style_index: style_idx,
            }
        };
        affected.push(aff);
        changed_by_sheet
            .entry(sid.clone())
            .or_default()
            .push((row, col));
    }

    let requests: Vec<SheetRecalcRequest> = changed_by_sheet
        .iter()
        .filter_map(|(sid, changed)| {
            build_recalc_request_from_maps(
                &overview_post,
                &overlay_post,
                &style_post,
                sid,
                changed,
            )
        })
        .collect();
    recalculate_and_record(
        workspace_id,
        rel_path,
        requests,
        &changed_by_sheet,
        &mut affected,
        &recalc_sheets,
        cache,
        &post_active_base,
    );

    Ok((snapshot, affected, full_reload_needed))
}
