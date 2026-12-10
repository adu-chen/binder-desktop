use super::*;
use crate::doc::native_xlsx::{
    apply_workbook_edits_to_bytes, inspect_workbook_bytes, sha256_hex, XlsxCellPatch,
    XlsxCellPatchOp, XlsxMergeRange, XlsxSheetLayoutOverride,
};
use crate::doc::xlsx_styles::XlsxStyleDef;
use crate::ipc::IpcError;
use crate::workspace::listing::{get_editable_xlsx, update_xlsx_baseline};
use crate::workspace::save::{save_atomic_checked, BinarySaved};
use std::collections::HashMap;
use std::path::Path;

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
    open_or_get_session_with_options(
        ws_root,
        workspace_id,
        rel_path,
        false,
        force_reload,
        discard_unsaved,
    )
}

/// 打开或复用工作簿后端会话（支持 `read_only = true` 原件只读视口模式与可编辑草稿模式）。
pub fn open_or_get_session_with_options(
    ws_root: &Path,
    workspace_id: &str,
    rel_path: &str,
    read_only: bool,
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
            // 若原为只读视口会话且本次请求可写升级，则继续往下走可写校验并重开
            if !existing.read_only || read_only {
                return Ok(existing.snapshot());
            }
        }
    }

    let (artifact_id, source_rel_path) = if read_only {
        if let Some(artifact) = get_editable_xlsx(ws_root, &rel) {
            (artifact.artifact_id, artifact.source_rel_path)
        } else {
            (format!("ro-{}", sha256_hex(rel.as_bytes())), None)
        }
    } else {
        let artifact = get_editable_xlsx(ws_root, &rel).ok_or_else(|| {
            IpcError::new(
                "WS_XLSX_READONLY_ORIGINAL",
                "该工作簿为只读原件（未登记为可编辑产物），请先创建可编辑副本",
                false,
                false,
            )
        })?;
        (artifact.artifact_id, artifact.source_rel_path)
    };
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
    let base_layouts: HashMap<String, XlsxSheetLayoutOverride> = overview
        .sheets
        .iter()
        .map(|s| (s.sheet_id.clone(), extract_sheet_layout_baseline(s)))
        .collect();
    if !read_only && discard_unsaved {
        wal::clear_wal_and_checkpoints(ws_root, &artifact_id);
    }
    let origin_bytes_ref = BaseBytesRef::from_bytes(ws_root, &artifact_id, "origin", bytes.clone())?;
    let origin = SessionOrigin {
        bytes: origin_bytes_ref,
        sha256: overview.sha256.clone(),
        overview: overview.clone(),
        style_count: base_style_count,
        merges: base_merges.clone(),
        layouts: base_layouts.clone(),
    };
    let mut style_pools = HashMap::new();
    style_pools.insert(None, overview.styles.clone());
    let mut base_style_counts = HashMap::new();
    base_style_counts.insert(None, base_style_count);
    let initial_fp = compute_active_journal_fingerprint(&[], 0);

    let mut session = XlsxSession {
        session_id: format!("xses-{}", uuid::Uuid::new_v4()),
        generation: next_generation(),
        workspace_id: workspace_id.to_string(),
        ws_root: ws_root.to_path_buf(),
        artifact_id: artifact_id.clone(),
        rel_path: rel,
        source_rel_path,
        read_only,
        revision: 0,
        persisted_revision: 0,
        persisted_fingerprint: initial_fp,
        recovered_from_wal: false,
        wal_recovery: None,
        disk_baseline_sha256: overview.sha256.clone(),
        origin,
        active_base_checkpoint_id: None,
        checkpoints: HashMap::new(),
        style_pools,
        base_style_counts,
        overview,
        journal: Vec::new(),
        undo_cursor: 0,
        idempotent_receipts: HashMap::new(),
        overlay: HashMap::new(),
        style_overrides: HashMap::new(),
        base_style_count,
        base_merges,
        base_layouts,
        merge_overrides: HashMap::new(),
        layout_overrides: HashMap::new(),
        dirty_formula_coords: HashMap::new(),
        archive_cache: build_session_archive_cache(&bytes),
        evaluated_cache: HashMap::new(),
        evaluated_epoch: 0,
        long_op_epoch: std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0)),
    };
    if !read_only && !discard_unsaved {
        let disk_sha = session.origin.sha256.clone();
        let _ = wal::try_recover_session(ws_root, &artifact_id, &disk_sha, &mut session);
    }
    let snap = session.snapshot();
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    if let Some(prev) = guard.insert(key, session) {
        prev.cleanup_temp_files();
    }
    Ok(snap)
}

/// 列出指定工作区全部脏会话或含待审草稿的可写会话（供前端 Save All 与无头后台保存发现）。
pub fn list_dirty_sessions(workspace_id: &str) -> Vec<XlsxSessionSnapshot> {
    let Ok(guard) = registry().lock() else {
        return Vec::new();
    };
    let mut out: Vec<XlsxSessionSnapshot> = guard
        .values()
        .filter(|ses| ses.workspace_id == workspace_id && !ses.read_only && ses.is_dirty())
        .map(XlsxSession::snapshot)
        .collect();
    out.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    out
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
/// 将撤销栈中 `[start_idx..undo_cursor]` 范围内已生效的事务折叠为每格净有效补丁：
/// - 每格保留最后一次非 `SetStyle` 动作（覆盖值/公式/清空）；
/// - 每格保留最后一次 `SetStyle` 动作；
/// 避免已被后续 `Clear` 覆盖的历史写入仍被送去落盘校验，也跳过 `StructureCheckpoint` 之前的历史补丁。
pub(super) fn fold_journal_patches_from(
    journal: &[XlsxTransaction],
    start_idx: usize,
    undo_cursor: usize,
) -> Vec<XlsxCellPatch> {
    use std::collections::BTreeMap;
    let mut folded: BTreeMap<
        (String, u32, u32),
        (Option<XlsxCellPatchOp>, Option<u32>),
    > = BTreeMap::new();
    let mut fold_one = |patch: &XlsxCellPatch| {
        let slot = folded
            .entry((patch.sheet_id.clone(), patch.row, patch.col))
            .or_insert((None, None));
        match &patch.action {
            XlsxCellPatchOp::SetStyle { style_index } => slot.1 = Some(*style_index),
            action => slot.0 = Some(action.clone()),
        }
    };
    let end = undo_cursor.min(journal.len());
    let start = start_idx.min(end);
    for tx in &journal[start..end] {
        if tx.tombstoned {
            continue;
        }
        for patch in &tx.patches {
            fold_one(patch);
        }
        for op in &tx.ops {
            if let XlsxJournalOp::CellPatches { patches, .. } = op {
                for patch in patches {
                    fold_one(patch);
                }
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

/// 回收被拒绝/覆盖提案产生的孤儿样式：仅将活跃补丁实际引用的 `[base_style_count..]` 样式压缩写盘，并重映射 `style_index`。
pub(super) fn compact_appended_styles(
    all_styles: &[XlsxStyleDef],
    base_style_count: usize,
    patches: &mut [XlsxCellPatch],
) -> Vec<XlsxStyleDef> {
    if all_styles.len() <= base_style_count {
        return Vec::new();
    }
    let mut remap: HashMap<u32, u32> = HashMap::new();
    let mut compacted: Vec<XlsxStyleDef> = Vec::new();
    for patch in patches.iter_mut() {
        if let XlsxCellPatchOp::SetStyle { style_index } = &mut patch.action {
            let old = *style_index as usize;
            if old >= base_style_count && old < all_styles.len() {
                let mapped = *remap.entry(*style_index).or_insert_with(|| {
                    let next_idx = (base_style_count + compacted.len()) as u32;
                    compacted.push(all_styles[old].clone());
                    next_idx
                });
                *style_index = mapped;
            }
        }
    }
    compacted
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
        frozen_fp,
        expected_sha,
        source_rel,
        active_base_ref,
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
        if ses.read_only {
            return Err(IpcError::new(
                "ED_XLSX_READONLY_SESSION",
                "只读预览会话不允许写盘保存，请先派生可编辑副本",
                false,
                false,
            ));
        }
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
        let replay_start = ses.active_base_replay_start();
        let mut patches = fold_journal_patches_from(&ses.journal, replay_start, ses.undo_cursor);
        let extra_styles = compact_appended_styles(
            &ses.overview.styles,
            ses.base_style_count,
            &mut patches,
        );
        (
            ses.revision,
            ses.current_fingerprint(),
            ses.disk_baseline_sha256.clone(),
            ses.source_rel_path.clone(),
            ses.active_base_bytes_ref(),
            patches,
            extra_styles,
            ses.merge_overrides.clone(),
            ses.layout_overrides.clone(),
            ses.dirty_formula_coords.clone(),
        )
    };

    // 先校验目标文件外部修改冲突（保留本地未保存编辑不丢失）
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

    // 始终基于不可变 `SessionOrigin` 或最近活跃 `StructureCheckpoint` 应用活跃增量，
    // 保证跨 `⌘S` 保存边界按 `⌘Z` 回到起点或跨结构撤销后二次保存能精确写回目标字节。
    let active_base_bytes = active_base_ref.load_bytes()?;
    let active_base_sha = sha256_hex(&active_base_bytes);
    let has_layout_override = layout_overrides.values().any(|l| !l.is_empty());
    let (saved, report) = if active_patches.is_empty()
        && appended_styles.is_empty()
        && merge_overrides.is_empty()
        && !has_layout_override
    {
        if active_base_sha == current_sha {
            (
                BinarySaved {
                    sha256: current_sha,
                    baseline: crate::workspace::save::content_hash(&current_bytes),
                    already_committed: true,
                },
                None,
            )
        } else {
            let sv = save_atomic_checked(
                &abs_target,
                Some(&expected_sha),
                &active_base_bytes,
                allow_override,
                protected_src_abs.as_deref(),
            )?;
            update_xlsx_baseline(ws_root, &rel, &sv.sha256)?;
            (sv, None)
        }
    } else {
        let (patched_bytes, rep) = apply_workbook_edits_to_bytes(
            &active_base_bytes,
            &active_patches,
            &appended_styles,
            &merge_overrides,
            &layout_overrides,
            &dirty_formula_coords,
        )?;
        // 跨表脏公式：保存前用整工作簿求值补回最新 `<v>`，避免 Excel/第三方读取到空缓存。
        let caches = super::recalc::compute_dirty_formula_caches(
            ws_root,
            workspace_id,
            &rel,
            &dirty_formula_coords,
        )?;
        let patched_bytes = if caches.is_empty() {
            patched_bytes
        } else {
            crate::doc::native_xlsx::write_verified_formula_caches_to_bytes(
                &patched_bytes,
                &caches,
            )?
        };
        let sv = save_atomic_checked(
            &abs_target,
            Some(&expected_sha),
            &patched_bytes,
            allow_override,
            protected_src_abs.as_deref(),
        )?;
        update_xlsx_baseline(ws_root, &rel, &sv.sha256)?;
        (sv, Some(rep))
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
    // 永不覆写不可变 `ses.origin` 与当前活跃基线的增量映射，仅推进磁盘基线哈希与已持久化指纹
    ses.disk_baseline_sha256 = saved.sha256.clone();
    if ses.revision == frozen_rev {
        ses.persisted_revision = frozen_rev;
        ses.persisted_fingerprint = frozen_fp;
        ses.recovered_from_wal = false;
        wal::clear_wal_and_checkpoints(&ses.ws_root, &ses.artifact_id);
    }

    Ok(XlsxSessionSaveResult {
        session: ses.snapshot(),
        saved,
        report,
    })
}


/// 关闭并移除工作簿内存会话（重开时将分配新世代；仅清理临时大文件缓存，不删除未保存 WAL 以便崩溃恢复）。
pub fn close_session(workspace_id: &str, rel_path: &str) -> Result<bool, IpcError> {
    let key = (workspace_id.to_string(), normalize_rel(rel_path));
    let mut guard = registry()
        .lock()
        .map_err(|_| IpcError::new("ED_XLSX_LOCK_POISONED", "工作簿会话锁异常", true, false))?;
    if let Some(prev) = guard.remove(&key) {
        prev.cleanup_temp_files();
        Ok(true)
    } else {
        Ok(false)
    }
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

