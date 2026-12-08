//! W4/W5 · PPTX AgentEdit read/batch/finalize/resolve/repropose runtime (SYS-I-P-06 §5).
//! - Shares the exact same `Session` + `PptxOp` executor as manual ED editing.
//! - Aggregates multiple successful tool-call batches into one card per `(workspace, turn, relPath)`.
//! - Persists replayable `ops_json` + `base_sha256` in Migration 23 (`pptx_review_ops`) for
//!   background accept verification and explicit reproposal after abnormal-exit startup sweep.

use crate::doc::pptx_session::PptxTxOrigin;
use crate::doc::pptx_routes::{
    is_pptx_rel_path, pptx_err, pptx_sessions, read_pptx_disk_bytes, resolve_dto_ops, sha256_hex,
    PptxOpDto,
};
use crate::doc::pptx_session::{inspect_pptx_session_diagnostics, PptxLinterReport, Session};
use crate::*;
use rusqlite::OptionalExtension;
use std::collections::{BTreeSet, HashMap};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone)]
struct RecordedBatch {
    batch_seq: u64,
    request_digest: String,
    revision_after: u64,
    affected_slide_parts: Vec<String>,
}

struct TurnAggregate {
    base_sha256: String,
    /// If the deck is not open in ED, maintain an isolated candidate session across batches.
    background_session: Option<Session>,
    /// Active ED session id if bound to an open editor session.
    active_session_id: Option<String>,
    ops: Vec<PptxOpDto>,
    affected_slide_parts: BTreeSet<String>,
    batches_by_key: HashMap<String, RecordedBatch>,
    next_batch_seq: u64,
    sealed: bool,
    sealed_diff_id: Option<String>,
}

static PPTX_TURNS: OnceLock<Mutex<HashMap<(String, String, String), TurnAggregate>>> =
    OnceLock::new();

const BPPTX_CAPABILITY_MANIFEST_JSON: &str =
    include_str!("../../resources/bpptx-agent-capabilities.json");

/// One projection object → JSON. Shared by `doc.pptx_agent_read` and the `read_doc`
/// tool so the two agent surfaces can never drift again (textDirection + read-only style
/// echoes are part of the contract now).
fn projection_object_json(
    o: &crate::doc::pptx_session::SlideObjectProjection,
) -> serde_json::Value {
    serde_json::json!({
        "refId": {
            "slidePart": o.ref_id.slide_part,
            "shapeId": o.ref_id.shape_id,
            "creationId": o.ref_id.creation_id,
            "groupPath": o.ref_id.group_path,
            "kind": o.ref_id.kind,
        },
        "name": o.name,
        "x": o.x,
        "y": o.y,
        "cx": o.cx,
        "cy": o.cy,
        "rot": o.rot,
        "text": o.text,
        "textDirection": o.text_direction,
        "fontSizePt": o.font_size_pt,
        "fontFamily": o.font_family,
        "colorHex": o.color_hex,
        "bold": o.bold,
        "italic": o.italic,
        "underline": o.underline,
        "strikethrough": o.strikethrough,
        "align": o.align,
        "fillHex": o.fill_hex,
        "strokeHex": o.stroke_hex,
        "strokeWidthPt": o.stroke_width_pt,
        "tableFlags": o.table_flags.as_ref().map(|flags| serde_json::json!({
            "firstRow": flags.first_row,
            "bandRow": flags.band_row,
        })),
        "capabilities": o.capabilities,
        "objectHash": o.object_hash,
    })
}

fn projection_slide_json(
    s: &crate::doc::pptx_session::SlideProjection,
) -> serde_json::Value {
    serde_json::json!({
        "slideIndex": s.slide_index,
        "slidePart": s.slide_part,
        "title": s.title,
        "notesText": s.notes_text,
        "hidden": s.hidden,
        "transition": s.transition,
        "transitionSpeed": s.transition_speed,
        "backgroundHex": s.background_hex,
        "objects": s.objects.iter().map(projection_object_json).collect::<Vec<_>>(),
    })
}

fn pptx_turns() -> &'static Mutex<HashMap<(String, String, String), TurnAggregate>> {
    PPTX_TURNS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn extract_op_targets(ops: &[PptxOpDto]) -> (BTreeSet<(String, String)>, BTreeSet<String>, bool) {
    let mut obj_targets = BTreeSet::new();
    let mut slide_targets = BTreeSet::new();
    let mut mutates_slide_structure = false;
    for op in ops {
        match op {
            PptxOpDto::SetText { target, .. }
            | PptxOpDto::ReplaceTextRun { target, .. }
            | PptxOpDto::SetTextStyle { target, .. }
            | PptxOpDto::SetRunTextStyle { target, .. }
            | PptxOpDto::SetShapeStyle { target, .. }
            | PptxOpDto::SetGeometry { target, .. }
            | PptxOpDto::DeleteObject { target }
            | PptxOpDto::SetTableCell { target, .. }
            | PptxOpDto::SetChartPoint { target, .. }
            | PptxOpDto::SetPictureCrop { target, .. }
            | PptxOpDto::ReorderObject { target, .. }
            | PptxOpDto::AddTableRow { target, .. }
            | PptxOpDto::DeleteTableRow { target, .. }
            | PptxOpDto::AddTableCol { target, .. }
            | PptxOpDto::DeleteTableCol { target, .. }
            | PptxOpDto::SetTableStyleFlags { target, .. }
            | PptxOpDto::ReplacePicture { target, .. }
            | PptxOpDto::SetObjectAnimation { target, .. }
            | PptxOpDto::UngroupObjects { target }
            | PptxOpDto::MergeTableCells { target, .. }
            | PptxOpDto::SplitTableCells { target, .. }
            | PptxOpDto::SetTableCellStyle { target, .. } => {
                obj_targets.insert((target.slide_part.clone(), target.shape_id.clone()));
                slide_targets.insert(target.slide_part.clone());
            }
            PptxOpDto::InsertTextbox { slide_part, .. }
            | PptxOpDto::InsertShape { slide_part, .. }
            | PptxOpDto::InsertTable { slide_part, .. }
            | PptxOpDto::InsertPicture { slide_part, .. }
            | PptxOpDto::SetSlideNotes { slide_part, .. }
            | PptxOpDto::SetSlideBackground { slide_part, .. }
            | PptxOpDto::SetSlideTransition { slide_part, .. }
            | PptxOpDto::SetSlideHidden { slide_part, .. }
            | PptxOpDto::GroupObjects { slide_part, .. }
            | PptxOpDto::InsertChart { slide_part, .. } => {
                slide_targets.insert(slide_part.clone());
            }
            PptxOpDto::SetSlideLayout { slide_part, .. } => {
                slide_targets.insert(slide_part.clone());
            }
            PptxOpDto::AddSlideWithLayout { .. }
            | PptxOpDto::AddSlide { .. }
            | PptxOpDto::DuplicateSlide { .. }
            | PptxOpDto::DeleteSlide { .. }
            | PptxOpDto::ReorderSlides { .. }
            | PptxOpDto::ImportSlide { .. }
            | PptxOpDto::SetThemeAccentColor { .. }
            | PptxOpDto::GenerateOutlineSlides { .. }
            | PptxOpDto::ApplyDeckUniformStyle { .. }
            | PptxOpDto::SetSlideSize { .. } => {
                mutates_slide_structure = true;
            }
        }
    }
    (obj_targets, slide_targets, mutates_slide_structure)
}

/// Check if another pending card on `(workspace_id, rel_path)` conflicts with `incoming_ops`
/// on the same object or slide structure (SYS-I-P-06 §5 Rule 3).
fn check_pending_card_conflicts(
    state: &AppState,
    workspace_id: &str,
    rel_path: &str,
    turn_id: &str,
    incoming_ops: &[PptxOpDto],
) -> Result<(), IpcError> {
    let (inc_objs, inc_slides, inc_struct) = extract_op_targets(incoming_ops);
    let conn = lock_db(state)?;
    let mut stmt = conn
        .prepare(
            "SELECT r.diff_id, r.ops_json FROM pptx_review_ops r \
             JOIN pending_diffs p ON p.diff_id = r.diff_id \
             WHERE r.workspace_id = ?1 AND r.rel_path = ?2 AND r.turn_id != ?3 AND p.status = 'pending'",
        )
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let rows = stmt
        .query_map(rusqlite::params![workspace_id, rel_path, turn_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    for row in rows {
        let (diff_id, ops_json) =
            row.map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
        let prev_ops: Vec<PptxOpDto> = serde_json::from_str(&ops_json).unwrap_or_default();
        let (prev_objs, prev_slides, prev_struct) = extract_op_targets(&prev_ops);
        let obj_overlap = !inc_objs.is_disjoint(&prev_objs);
        let struct_conflict = (prev_struct || inc_struct)
            && (prev_struct && inc_struct || !inc_slides.is_disjoint(&prev_slides) || prev_struct);
        if obj_overlap || struct_conflict {
            return Err(IpcError::new(
                "DE_PPTX_PENDING_CONFLICT",
                &format!("新操作与未裁决提案 {diff_id} 存在对象或页面结构依赖冲突，请先裁决原卡"),
                false,
                false,
            ));
        }
    }
    Ok(())
}

/// Seal any in-flight agent turns for `(workspace_id, rel_path)` when user triggers save
/// (SYS-I-P-06 §5 Rule 2), isolating subsequent late batches and accepting pending cards on save.
pub(crate) fn seal_and_accept_on_save(
    state: &AppState,
    workspace_id: &str,
    rel_path: &str,
    active_turn_ids: &[String],
) -> Result<usize, IpcError> {
    if let Ok(mut turns_guard) = pptx_turns().lock() {
        for ((ws, _, path), agg) in turns_guard.iter_mut() {
            if ws == workspace_id && path == rel_path && !agg.sealed {
                agg.sealed = true;
            }
        }
    }
    let conn = lock_db(state)?;
    // Only cards whose draft bytes are actually inside the written package become accepted;
    // stale/superseded cards are expired explicitly instead of being silently stamped as saved.
    let mut stmt = conn
        .prepare(
            "SELECT d.diff_id, o.turn_id FROM pending_diffs d \
             JOIN pptx_review_ops o ON o.diff_id = d.diff_id \
             WHERE d.workspace_id = ?1 AND d.rel_path = ?2 AND d.status = 'pending'",
        )
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let rows: Vec<(String, String)> = stmt
        .query_map(rusqlite::params![workspace_id, rel_path], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?.unwrap_or_default()))
        })
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    drop(stmt);
    let mut accepted = 0usize;
    for (diff_id, turn_id) in rows {
        let is_active = active_turn_ids.iter().any(|t| t == &turn_id);
        if is_active {
            conn.execute(
                "UPDATE pending_diffs SET status = 'accepted', effect_status = 'saved' WHERE diff_id = ?1",
                rusqlite::params![diff_id],
            )
            .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
            accepted += 1;
        } else {
            conn.execute(
                "UPDATE pending_diffs SET status = 'expired' WHERE diff_id = ?1",
                rusqlite::params![diff_id],
            )
            .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
        }
    }
    Ok(accepted)
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn find_open_session_id(workspace_id: &str, rel_path: &str) -> Option<String> {
    let guard = pptx_sessions().lock().ok()?;
    guard.find_id(workspace_id, rel_path)
}

/// `doc.pptx_agent_read`: read deck outline or specific slide objects from active session (preferred)
/// or disk (read-only), returning persistent `SlideObjectRef` identities for agent targeting.
pub(crate) fn route_pptx_agent_read(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    if !is_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_PPTX_UNSUPPORTED_FORMAT",
            "仅支持读取普通未加密 .pptx 文稿",
            false,
            false,
        ));
    }
    let filter_slide_part = request
        .params
        .get("slidePart")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    let filter_slide_index = request
        .params
        .get("slideIndex")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize);

    let (ws, abs) = resolve_active(state, &rel_path)?;
    let (source, revision, base_sha256, proj) =
        if let Some(sid) = find_open_session_id(&ws.workspace_id, &rel_path) {
            let guard = pptx_sessions()
                .lock()
                .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
            let m = guard.get(&sid).ok_or_else(|| {
                IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "活动会话已关闭", false, false)
            })?;
            (
                "active_session",
                m.session.revision(),
                m.base_sha256.clone(),
                m.session.project().map_err(pptx_err)?,
            )
        } else {
            let bytes = read_pptx_disk_bytes(&abs)?;
            let sha = sha256_hex(&bytes);
            let session = Session::open(bytes).map_err(pptx_err)?;
            ("disk", 0, sha, session.project().map_err(pptx_err)?)
        };

    let slides_json: Vec<serde_json::Value> = proj
        .slides
        .iter()
        .filter(|s| {
            filter_slide_part
                .as_deref()
                .is_none_or(|p| s.slide_part == p)
                && filter_slide_index.is_none_or(|idx| s.slide_index == idx)
        })
        .map(projection_slide_json)
        .collect();

    let manifest: serde_json::Value =
        serde_json::from_str(BPPTX_CAPABILITY_MANIFEST_JSON).unwrap_or(serde_json::Value::Null);
    Ok(serde_json::json!({
        "relPath": rel_path,
        "rel_path": rel_path,
        "format": "pptx",
        "source": source,
        "revision": revision,
        "baseSha256": base_sha256,
        "version_hash": base_sha256,
        "complete": filter_slide_part.is_none() && filter_slide_index.is_none(),
        "capabilitiesManifest": manifest,
        "slideWidthEmu": proj.slide_width_emu,
        "slideHeightEmu": proj.slide_height_emu,
        "slideCount": proj.slides.len(),
        "slides": slides_json,
    }))
}

/// `doc.pptx_agent_submit_batch`: atomically apply one tool-call batch of `PptxOp` within a turn.
/// Supports idempotency by `requestKey`, rejects late calls after turn seal, and immediately
/// updates active editor revision so the canvas renders changes batch-by-batch.
pub(crate) fn route_pptx_agent_submit_batch(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let turn_id = str_param(request, "turnId", "AG_TURN_ID_REQUIRED")?;
    let request_key = str_param(request, "requestKey", "DE_REQUEST_KEY_REQUIRED")?;
    if !is_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_PPTX_UNSUPPORTED_FORMAT",
            "仅支持编辑普通未加密 .pptx 文稿",
            false,
            false,
        ));
    }
    let ops_val = request.params.get("ops").cloned().ok_or_else(|| {
        IpcError::new("DOC_PPTX_OPS_REQUIRED", "缺少 ops 操作列表", false, false)
    })?;
    let dto_ops: Vec<PptxOpDto> = serde_json::from_value(ops_val).map_err(|e| {
        IpcError::new(
            "DOC_PPTX_OPS_INVALID",
            &format!("无效的 PPTX 操作载荷: {e}"),
            false,
            false,
        )
    })?;
    if dto_ops.is_empty() {
        return Err(IpcError::new(
            "DOC_PPTX_OPS_EMPTY",
            "批次操作列表不能为空",
            false,
            false,
        ));
    }
    let request_digest = sha256_hex(
        serde_json::to_string(&dto_ops)
            .unwrap_or_default()
            .as_bytes(),
    );
    let ops = resolve_dto_ops(state, &dto_ops)?;
    let (ws, abs) = resolve_active(state, &rel_path)?;
    check_pending_card_conflicts(state, &ws.workspace_id, &rel_path, &turn_id, &dto_ops)?;
    let key = (ws.workspace_id.clone(), turn_id.clone(), rel_path.clone());

    let mut turns_guard = pptx_turns()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 回合聚合锁不可用", true, false))?;

    if let Some(agg) = turns_guard.get(&key) {
        if let Some(prev) = agg.batches_by_key.get(&request_key) {
            if prev.request_digest == request_digest {
                return Ok(serde_json::json!({
                    "idempotentReplay": true,
                    "turnId": turn_id,
                    "relPath": rel_path,
                    "batchSeq": prev.batch_seq,
                    "revision": prev.revision_after,
                    "affectedSlideParts": prev.affected_slide_parts,
                }));
            }
            return Err(IpcError::new(
                "DE_PPTX_IDEMPOTENCY_CONFLICT",
                "同一 requestKey 提交了不同的操作内容",
                false,
                false,
            ));
        }
        if agg.sealed {
            return Err(IpcError::new(
                "DE_PPTX_TURN_SEALED",
                "该回合文稿已封存待裁决，拒绝迟到的写入请求",
                false,
                false,
            ));
        }
    }

    // Ensure aggregate entry exists, capturing pre-turn snapshot cleanly before first batch.
    if !turns_guard.contains_key(&key) {
        let open_sid = find_open_session_id(&ws.workspace_id, &rel_path);
        let (base_sha256, bg_session) = if let Some(ref sid) = open_sid {
            let s_guard = pptx_sessions()
                .lock()
                .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
            let m = s_guard.get(sid).ok_or_else(|| {
                IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "活动会话已关闭", false, false)
            })?;
            (m.base_sha256.clone(), None)
        } else {
            let bytes = read_pptx_disk_bytes(&abs)?;
            let sha = sha256_hex(&bytes);
            let bg = Session::open(bytes).map_err(pptx_err)?;
            (sha, Some(bg))
        };
        turns_guard.insert(
            key.clone(),
            TurnAggregate {
                base_sha256,
                background_session: bg_session,
                active_session_id: open_sid,
                ops: Vec::new(),
                affected_slide_parts: BTreeSet::new(),
                batches_by_key: HashMap::new(),
                next_batch_seq: 1,
                sealed: false,
                sealed_diff_id: None,
            },
        );
    }

    let agg = turns_guard.get_mut(&key).unwrap();
    let outcome = if let Some(ref sid) = agg.active_session_id {
        let mut s_guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        let m = s_guard.get_mut(sid).ok_or_else(|| {
            IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "活动会话已关闭", false, false)
        })?;
        let cur_rev = m.session.revision();
        m.session
            .apply_ops_with(cur_rev, &ops, PptxTxOrigin::AgentDraft, Some(turn_id.clone()))
            .map_err(pptx_err)?
    } else {
        let bg = agg.background_session.as_mut().ok_or_else(|| {
            IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "后台候选会话不可用", false, false)
        })?;
        let cur_rev = bg.revision();
        bg.apply_ops_with(cur_rev, &ops, PptxTxOrigin::AgentDraft, Some(turn_id.clone()))
            .map_err(pptx_err)?
    };

    let batch_seq = agg.next_batch_seq;
    agg.next_batch_seq += 1;
    agg.ops.extend(dto_ops);
    for p in &outcome.affected_slide_parts {
        agg.affected_slide_parts.insert(p.clone());
    }
    agg.batches_by_key.insert(
        request_key,
        RecordedBatch {
            batch_seq,
            request_digest,
            revision_after: outcome.revision,
            affected_slide_parts: outcome.affected_slide_parts.clone(),
        },
    );

    Ok(serde_json::json!({
        "idempotentReplay": false,
        "turnId": turn_id,
        "relPath": rel_path,
        "batchSeq": batch_seq,
        "revision": outcome.revision,
        "affectedSlideParts": outcome.affected_slide_parts,
        "totalOpsInTurn": agg.ops.len(),
    }))
}

/// `doc.pptx_agent_finalize_turn`: seal turn and persist one aggregated PendingDiff card per
/// `(workspace, turn, relPath)` if at least one batch succeeded. Zero successful batches -> no card.
pub(crate) fn route_pptx_agent_finalize_turn(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let turn_id = str_param(request, "turnId", "AG_TURN_ID_REQUIRED")?;
    let reason = request
        .params
        .get("reason")
        .and_then(|v| v.as_str())
        .unwrap_or("completed")
        .to_owned();
    let chat_session_id = request
        .params
        .get("chatSessionId")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    let task_run_id = request
        .params
        .get("taskRunId")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    let ws = active_ws(state)?;
    let key = (ws.workspace_id.clone(), turn_id.clone(), rel_path.clone());

    let mut turns_guard = pptx_turns()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 回合聚合锁不可用", true, false))?;
    let Some(agg) = turns_guard.get_mut(&key) else {
        return Ok(serde_json::json!({
            "cardCreated": false,
            "turnId": turn_id,
            "relPath": rel_path,
            "reason": reason,
        }));
    };

    if agg.sealed {
        return Ok(serde_json::json!({
            "cardCreated": agg.sealed_diff_id.is_some(),
            "diffId": agg.sealed_diff_id,
            "idempotentReplay": true,
            "turnId": turn_id,
            "relPath": rel_path,
            "reason": reason,
        }));
    }

    agg.sealed = true;
    if agg.ops.is_empty() {
        return Ok(serde_json::json!({
            "cardCreated": false,
            "turnId": turn_id,
            "relPath": rel_path,
            "reason": reason,
        }));
    }

    let candidate_bytes = if let Some(ref sid) = agg.active_session_id {
        let s_guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        let m = s_guard.get(sid).ok_or_else(|| {
            IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "活动会话已关闭", false, false)
        })?;
        m.session.save_snapshot().map_err(pptx_err)?.1
    } else {
        agg.background_session
            .as_ref()
            .ok_or_else(|| {
                IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "后台候选会话不可用", false, false)
            })?
            .save_snapshot()
            .map_err(pptx_err)?
            .1
    };

    let diff_id = format!("diff_{}", uuid::Uuid::new_v4());
    let payload_ref = format!("pl_{}", uuid::Uuid::new_v4());
    let now = now_millis();
    let affected: Vec<String> = agg.affected_slide_parts.iter().cloned().collect();
    let (obj_targets, _, _) = extract_op_targets(&agg.ops);
    let affected_object_keys: Vec<String> = obj_targets
        .into_iter()
        .map(|(sp, sid)| format!("{sp}::{sid}"))
        .collect();
    let summary = serde_json::json!({
        "kind": "pptx_turn_card",
        "turnId": turn_id,
        "reason": reason,
        "batchCount": agg.batches_by_key.len(),
        "opCount": agg.ops.len(),
        "affectedSlideParts": affected,
        "affectedObjectKeys": affected_object_keys,
    });
    let ops_json = serde_json::to_string(&agg.ops).unwrap_or_else(|_| "[]".to_owned());
    let summary_json = summary.to_string();

    let conn = lock_db(state)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let payload = crate::de::generate::DiffPayload {
        target: crate::types::DocRef {
            workspace_id: ws.workspace_id.clone(),
            doc_type: "pptx".to_owned(),
            rel_path: rel_path.clone(),
        },
        after_content: candidate_bytes,
        before_snapshot: Some(summary_json.clone()),
        is_new_doc: false,
        style_ops: None,
    };
    let pending = crate::types::PendingDiff {
        diff_id: diff_id.clone(),
        proposal_batch_id: format!("pb_{}", uuid::Uuid::new_v4()),
        group_index: 1,
        group_count: 1,
        target: crate::types::DocRef {
            workspace_id: ws.workspace_id.clone(),
            doc_type: "pptx".to_owned(),
            rel_path: rel_path.clone(),
        },
        origin_module: "AG".to_owned(),
        status: crate::types::DiffStatus::Pending,
        created_at: now,
        payload_ref: payload_ref.clone(),
    };
    crate::de::store::persist_payload(&tx, &payload_ref, &payload)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    crate::workspace::diff_apply::persist_diff(&tx, &pending)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "UPDATE pending_diffs SET chat_session_id = ?2, turn_id = ?3, task_run_id = ?4 \
         WHERE diff_id = ?1",
        rusqlite::params![diff_id, chat_session_id, turn_id, task_run_id],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT INTO pptx_review_ops \
         (diff_id, source_diff_id, workspace_id, rel_path, turn_id, base_sha256, ops_json, summary_json, created_at) \
         VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![
            diff_id,
            ws.workspace_id,
            rel_path,
            turn_id,
            agg.base_sha256,
            ops_json,
            summary_json,
            now,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.commit()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;

    agg.sealed_diff_id = Some(diff_id.clone());

    Ok(serde_json::json!({
        "cardCreated": true,
        "diffId": diff_id,
        "turnId": turn_id,
        "relPath": rel_path,
        "summary": summary,
    }))
}

/// Called automatically by AG turn settlement (`ag::task_runtime::settle_optional_task_run`)
/// to seal any unsealed PPTX turn aggregates for `turn_id` into single pending review cards.
pub(crate) fn finalize_pending_turns_on_conn(conn: &rusqlite::Connection, turn_id: &str) {
    let mut turns = match pptx_turns().lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    // DIFF-P0-08: PPTX_TURNS 键布局为 (workspace_id, turn_id, rel_path)，须按第 2 项匹配 turn_id 并按正确顺序解构
    let matching_keys: Vec<(String, String, String)> = turns
        .iter()
        .filter(|((_, tid, _), agg)| {
            tid == turn_id && agg.sealed_diff_id.is_none() && !agg.ops.is_empty()
        })
        .map(|(k, _)| k.clone())
        .collect();

    for key in matching_keys {
        let Some(agg) = turns.get_mut(&key) else {
            continue;
        };
        let (workspace_id, tid, rel_path) = key.clone();
        let candidate_bytes = if let Some(sid) = agg.active_session_id.as_deref() {
            let Ok(mut sessions) = pptx_sessions().lock() else {
                continue;
            };
            sessions
                .get_mut(sid)
                .and_then(|s| s.session.save_snapshot().ok())
                .map(|(_, b)| b)
                .unwrap_or_default()
        } else if let Some(ref mut bg) = agg.background_session {
            bg.save_snapshot().ok().map(|(_, b)| b).unwrap_or_default()
        } else {
            continue;
        };
        if candidate_bytes.is_empty() {
            continue;
        }
        let diff_id = format!("diff_{}", uuid::Uuid::new_v4());
        let payload_ref = format!("pl_{}", uuid::Uuid::new_v4());
        let now = now_millis();
        let affected: Vec<String> = agg.affected_slide_parts.iter().cloned().collect();
        let summary_json = serde_json::json!({
            "kind": "pptx_turn_card",
            "turnId": tid,
            "reason": "turn_settled",
            "batchCount": agg.batches_by_key.len(),
            "opCount": agg.ops.len(),
            "affectedSlideParts": affected,
        })
        .to_string();
        let ops_json = serde_json::to_string(&agg.ops).unwrap_or_else(|_| "[]".to_owned());
        let Ok(tx) = conn.unchecked_transaction() else {
            continue;
        };
        let payload = crate::de::generate::DiffPayload {
            target: crate::types::DocRef {
                workspace_id: workspace_id.clone(),
                doc_type: "pptx".to_owned(),
                rel_path: rel_path.clone(),
            },
            after_content: candidate_bytes,
            before_snapshot: Some(summary_json.clone()),
            is_new_doc: false,
            style_ops: None,
        };
        let pending = crate::types::PendingDiff {
            diff_id: diff_id.clone(),
            proposal_batch_id: format!("pb_{}", uuid::Uuid::new_v4()),
            group_index: 1,
            group_count: 1,
            target: crate::types::DocRef {
                workspace_id: workspace_id.clone(),
                doc_type: "pptx".to_owned(),
                rel_path: rel_path.clone(),
            },
            origin_module: "AG".to_owned(),
            status: crate::types::DiffStatus::Pending,
            created_at: now,
            payload_ref: payload_ref.clone(),
        };
        if crate::de::store::persist_payload(&tx, &payload_ref, &payload).is_ok()
            && crate::workspace::diff_apply::persist_diff(&tx, &pending).is_ok()
            && tx
                .execute(
                    "INSERT INTO pptx_review_ops \
                     (diff_id, source_diff_id, workspace_id, rel_path, turn_id, base_sha256, ops_json, summary_json, created_at) \
                     VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    rusqlite::params![
                        diff_id,
                        workspace_id,
                        rel_path,
                        tid,
                        agg.base_sha256,
                        ops_json,
                        summary_json,
                        now,
                    ],
                )
                .is_ok()
            && tx.commit().is_ok()
        {
            agg.sealed_diff_id = Some(diff_id);
        }
    }
}

/// `doc.pptx_agent_resolve_card`: accept or reject a sealed PPTX review card.
/// - Active editor session: accept marks card `accepted` (awaiting user save); reject restores pre-turn snapshot.
/// - Background file: accept verifies disk SHA-256 baseline, validates zip roundtrip, atomically saves,
///   and records a workspace timeline node.
#[cfg(test)]
pub(crate) fn route_pptx_agent_resolve_card(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    route_pptx_agent_resolve_card_with_app::<tauri::Wry>(request, state, None)
}

/// D3（BPptx 统一入 SM-DE-01 + deStore 单源广播）：
/// 经 `crate::de::transition` 强制校验三终态互斥不可逆，并在存在 AppHandle 时同步广播
/// `SM-DE-01` 状态转移与 `pptx-review-updated` 事件，确保 `AgentPanel` `DiffCard` 与 `PptxEditor` 顶部条单源一致。
pub(crate) fn route_pptx_agent_resolve_card_with_app<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: Option<&tauri::AppHandle<R>>,
) -> Result<serde_json::Value, IpcError> {
    use tauri::Emitter;

    let diff_id = str_param(request, "diffId", "DE_DIFF_ID_REQUIRED")?;
    let decision = str_param(request, "decision", "DE_DECISION_REQUIRED")?;
    if !matches!(decision.as_str(), "accept" | "reject") {
        return Err(IpcError::new(
            "DE_DECISION_INVALID",
            "decision 必须为 accept 或 reject",
            false,
            false,
        ));
    }

    let (ws_id, rel_path, turn_id, base_sha256, diff_state, payload_ref): (
        String,
        String,
        String,
        String,
        String,
        String,
    ) = {
        let conn = lock_db(state)?;
        conn.query_row(
            "SELECT r.workspace_id, r.rel_path, r.turn_id, r.base_sha256, p.status, p.payload_ref \
             FROM pptx_review_ops r JOIN pending_diffs p ON p.diff_id = r.diff_id \
             WHERE r.diff_id = ?1",
            [&diff_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .optional()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?
        .ok_or_else(|| IpcError::new("DE_DIFF_NOT_FOUND", "未找到对应的 PPTX 裁决卡", false, false))?
    };

    let parsed_status = match diff_state.as_str() {
        "pending" => crate::types::DiffStatus::Pending,
        "accepted" => crate::types::DiffStatus::Accepted,
        "rejected" => crate::types::DiffStatus::Rejected,
        _ => crate::types::DiffStatus::Expired,
    };
    let cur_sm = crate::de::state_from_status(parsed_status);
    let sm_event = if decision == "accept" {
        crate::de::DiffEvent::UserAccept
    } else {
        crate::de::DiffEvent::UserReject
    };
    let next_sm = crate::de::transition(cur_sm, sm_event).ok_or_else(|| {
        IpcError::new(
            "DE_DIFF_ALREADY_TERMINAL",
            &format!("卡片已处于终态: {diff_state}"),
            false,
            false,
        )
    })?;

    let open_sid = find_open_session_id(&ws_id, &rel_path);
    let emit_resolution = |rel: &str, state_val: crate::de::DiffState| {
        if let Some(handle) = app {
            sm_events::emit_sm_state(
                handle,
                sm_events::SmStatePayload::new(
                    "SM-DE-01",
                    &diff_id,
                    &format!("{state_val:?}"),
                    crate::de::is_terminal(state_val),
                ),
            );
            let _ = handle.emit("pptx-review-updated", serde_json::json!({ "relPath": rel }));
        }
    };

    if decision == "reject" {
        // Reject only this turn's draft transactions; sibling cards and later manual edits are
        // replayed from origin untouched, and the undo stack survives.
        let mut resolution_session: Option<serde_json::Value> = None;
        let mut affected_parts: Vec<String> = Vec::new();
        let mut full_reload_needed = false;
        if let Some(ref sid) = open_sid {
            let mut s_guard = pptx_sessions().lock().map_err(|_| {
                IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false)
            })?;
            if let Some(m) = s_guard.get_mut(sid) {
                let (_, affected, reload) =
                    m.session.reject_proposal(&turn_id).map_err(pptx_err)?;
                affected_parts = affected.into_iter().collect();
                full_reload_needed = reload;
                resolution_session = Some(
                    crate::doc::pptx_routes::build_session_payload(sid, m, None)?,
                );
            }
        }
        {
            let mut turns_guard = pptx_turns().lock().map_err(|_| {
                IpcError::new("DOC_LOCK_ERROR", "PPTX 回合聚合锁不可用", true, false)
            })?;
            turns_guard.remove(&(ws_id.clone(), turn_id.clone(), rel_path.clone()));
        }
        let conn = lock_db(state)?;
        conn.execute(
            "UPDATE pending_diffs SET status = 'rejected' WHERE diff_id = ?1",
            rusqlite::params![diff_id],
        )
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
        emit_resolution(&rel_path, next_sm);
        return Ok(serde_json::json!({
            "diffId": diff_id,
            "state": "rejected",
            "mode": if open_sid.is_some() { "active_session" } else { "background" },
            "session": resolution_session,
            "affectedSlideParts": affected_parts,
            "fullReloadNeeded": full_reload_needed,
        }));
    }

    // Accept path
    if open_sid.is_some() {
        let mut accept_session: Option<serde_json::Value> = None;
        if let Some(ref sid) = open_sid {
            let mut s_guard = pptx_sessions().lock().map_err(|_| {
                IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false)
            })?;
            if let Some(m) = s_guard.get_mut(sid) {
                m.session.accept_proposal(&turn_id);
                accept_session =
                    Some(crate::doc::pptx_routes::build_session_payload(sid, m, None)?);
            }
        }
        let conn = lock_db(state)?;
        conn.execute(
            "UPDATE pending_diffs SET status = 'accepted', effect_status = 'awaiting_save' WHERE diff_id = ?1",
            rusqlite::params![diff_id],
        )
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
        emit_resolution(&rel_path, next_sm);
        return Ok(serde_json::json!({
            "diffId": diff_id,
            "state": "accepted",
            "effectStatus": "awaiting_save",
            "mode": "active_session",
            "session": accept_session,
            "affectedSlideParts": [],
            "fullReloadNeeded": false,
        }));
    }

    // Background accept: verify disk SHA-256 baseline before atomic save.
    let (ws, abs) = resolve_active(state, &rel_path)?;
    let disk_bytes = read_pptx_disk_bytes(&abs)?;
    if sha256_hex(&disk_bytes) != base_sha256 {
        return Err(IpcError::new(
            "WS_SAVE_CONFLICT",
            "待审期间磁盘文稿已变化，拒绝静默覆盖",
            false,
            false,
        ));
    }
    let after_bytes: Vec<u8> = {
        let conn = lock_db(state)?;
        conn.query_row(
            "SELECT after_content FROM diff_payloads WHERE payload_ref = ?1",
            [&payload_ref],
            |row| row.get(0),
        )
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?
    };
    Session::open(after_bytes.clone()).map_err(pptx_err)?;

    // Same gates as the editor save path: identity guard + hard package validation before
    // touching disk, atomic temp-file replace, then manifest baseline refresh.
    if !crate::workspace::listing::is_editable_pptx(
        std::path::Path::new(&ws.root_path),
        &rel_path,
    ) {
        return Err(IpcError::new(
            "WS_PPTX_READONLY_ORIGINAL",
            "该 .pptx 未登记为可编辑演示文稿，后台接受已阻止",
            false,
            false,
        ));
    }
    crate::doc::pptx_validator::validate_pptx_bytes(&after_bytes)
        .into_result()
        .map_err(|e| {
            IpcError::new(
                "DOC_OOXML_VALIDATION_FAILED",
                &format!("PPTX 包硬校验失败，后台接受未写盘: {e}"),
                false,
                false,
            )
        })?;
    workspace::save::save_atomic(&abs, &after_bytes)?;
    crate::workspace::listing::update_pptx_baseline(
        std::path::Path::new(&ws.root_path),
        &rel_path,
        &sha256_hex(&after_bytes),
    )?;

    let conn = lock_db(state)?;
    let doc = crate::types::DocRef {
        workspace_id: ws.workspace_id,
        doc_type: "pptx".to_owned(),
        rel_path: rel_path.clone(),
    };
    workspace::timeline::record_save_node(&conn, &doc, &after_bytes)
        .map_err(|e| IpcError::new("WS_DB_ERROR", &e.to_string(), true, false))?;
    conn.execute(
        "UPDATE pending_diffs SET status = 'accepted', effect_status = 'saved' WHERE diff_id = ?1",
        rusqlite::params![diff_id],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    emit_resolution(&rel_path, next_sm);

    Ok(serde_json::json!({
        "diffId": diff_id,
        "state": "accepted",
        "effectStatus": "saved",
        "mode": "background",
    }))
}

/// `doc.pptx_agent_repropose`: explicit reproposal for a card expired by abnormal-exit startup sweep
/// (BR-SYS-STATE-005). Preserves original expired terminal state, verifies current disk SHA-256,
/// replays persisted `ops_json`, and enforces a single direct successor via DB UNIQUE constraint.
pub(crate) fn route_pptx_agent_repropose(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let source_diff_id = str_param(request, "sourceDiffId", "DE_SOURCE_DIFF_REQUIRED")?;
    let new_turn_id = request
        .params
        .get("turnId")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| format!("repropose_{}", uuid::Uuid::new_v4()));

    let (ws_id, rel_path, base_sha256, ops_json, summary_json, src_state, existing_successor): (
        String,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
    ) = {
        let conn = lock_db(state)?;
        let row = conn
            .query_row(
                "SELECT r.workspace_id, r.rel_path, r.base_sha256, r.ops_json, r.summary_json, p.status \
                 FROM pptx_review_ops r JOIN pending_diffs p ON p.diff_id = r.diff_id \
                 WHERE r.diff_id = ?1",
                [&source_diff_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?
            .ok_or_else(|| {
                IpcError::new(
                    "DE_PPTX_NOT_REPLAYABLE",
                    "未找到可重放的 PPTX 操作记录",
                    false,
                    false,
                )
            })?;
        let succ: Option<String> = conn
            .query_row(
                "SELECT diff_id FROM pptx_review_ops WHERE source_diff_id = ?1",
                [&source_diff_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
        (row.0, row.1, row.2, row.3, row.4, row.5, succ)
    };

    if let Some(succ_id) = existing_successor {
        return Ok(serde_json::json!({
            "idempotentReplay": true,
            "sourceDiffId": source_diff_id,
            "diffId": succ_id,
            "relPath": rel_path,
        }));
    }

    if src_state != "expired" {
        return Err(IpcError::new(
            "DE_PPTX_SOURCE_NOT_EXPIRED",
            "仅支持对已过期原卡发起重新提案",
            false,
            false,
        ));
    }

    let (ws, abs) = resolve_active(state, &rel_path)?;
    if ws.workspace_id != ws_id {
        return Err(IpcError::new(
            "WS_MISMATCH",
            "原卡不属于当前活动工作区",
            false,
            false,
        ));
    }
    let disk_bytes = read_pptx_disk_bytes(&abs)?;
    if sha256_hex(&disk_bytes) != base_sha256 {
        return Err(IpcError::new(
            "WS_SAVE_CONFLICT",
            "磁盘文稿基线已变化，请基于当前文稿重新编辑",
            false,
            false,
        ));
    }

    let dto_ops: Vec<PptxOpDto> = serde_json::from_str(&ops_json).map_err(|e| {
        IpcError::new(
            "DE_PPTX_NOT_REPLAYABLE",
            &format!("操作载荷无法解析: {e}"),
            false,
            false,
        )
    })?;
    let ops = resolve_dto_ops(state, &dto_ops)?;
    let mut replay_session = Session::open(disk_bytes).map_err(pptx_err)?;
    replay_session.apply_ops(0, &ops).map_err(pptx_err)?;
    let (_, candidate_bytes) = replay_session.save_snapshot().map_err(pptx_err)?;

    let new_diff_id = format!("diff_{}", uuid::Uuid::new_v4());
    let payload_ref = format!("pl_{}", uuid::Uuid::new_v4());
    let now = now_millis();

    let conn = lock_db(state)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let payload = crate::de::generate::DiffPayload {
        target: crate::types::DocRef {
            workspace_id: ws.workspace_id.clone(),
            doc_type: "pptx".to_owned(),
            rel_path: rel_path.clone(),
        },
        after_content: candidate_bytes,
        before_snapshot: Some(summary_json.clone()),
        is_new_doc: false,
        style_ops: None,
    };
    let pending = crate::types::PendingDiff {
        diff_id: new_diff_id.clone(),
        proposal_batch_id: format!("pb_{}", uuid::Uuid::new_v4()),
        group_index: 1,
        group_count: 1,
        target: crate::types::DocRef {
            workspace_id: ws.workspace_id.clone(),
            doc_type: "pptx".to_owned(),
            rel_path: rel_path.clone(),
        },
        origin_module: "AG".to_owned(),
        status: crate::types::DiffStatus::Pending,
        created_at: now,
        payload_ref: payload_ref.clone(),
    };
    crate::de::store::persist_payload(&tx, &payload_ref, &payload)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    crate::workspace::diff_apply::persist_diff(&tx, &pending)
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.execute(
        "INSERT INTO pptx_review_ops \
         (diff_id, source_diff_id, workspace_id, rel_path, turn_id, base_sha256, ops_json, summary_json, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        rusqlite::params![
            new_diff_id,
            source_diff_id,
            ws.workspace_id,
            rel_path,
            new_turn_id,
            base_sha256,
            ops_json,
            summary_json,
            now,
        ],
    )
    .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    tx.commit()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;

    Ok(serde_json::json!({
        "idempotentReplay": false,
        "sourceDiffId": source_diff_id,
        "diffId": new_diff_id,
        "relPath": rel_path,
    }))
}

/// `doc.pptx_agent_list_cards`: list active pending cards and reproposable expired cards for a PPTX deck.
pub(crate) fn route_pptx_agent_list_cards(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let mut stmt = conn
        .prepare(
            "SELECT r.diff_id, r.source_diff_id, r.turn_id, r.summary_json, p.status, \
                    (SELECT s.diff_id FROM pptx_review_ops s WHERE s.source_diff_id = r.diff_id LIMIT 1) \
             FROM pptx_review_ops r JOIN pending_diffs p ON p.diff_id = r.diff_id \
             WHERE r.workspace_id = ?1 AND r.rel_path = ?2 AND p.status IN ('pending', 'expired') \
             ORDER BY r.created_at DESC",
        )
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let rows = stmt
        .query_map(rusqlite::params![ws.workspace_id, rel_path], |row| {
            let diff_id: String = row.get(0)?;
            let source_diff_id: Option<String> = row.get(1)?;
            let turn_id: String = row.get(2)?;
            let summary_str: String = row.get(3)?;
            let status: String = row.get(4)?;
            let successor_diff_id: Option<String> = row.get(5)?;
            Ok((
                diff_id,
                source_diff_id,
                turn_id,
                summary_str,
                status,
                successor_diff_id,
            ))
        })
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
    let mut cards = Vec::new();
    for item in rows {
        let (diff_id, source_diff_id, turn_id, summary_str, status, successor_diff_id) =
            item.map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?;
        let summary: serde_json::Value =
            serde_json::from_str(&summary_str).unwrap_or_else(|_| serde_json::json!({}));
        cards.push(serde_json::json!({
            "diffId": diff_id,
            "sourceDiffId": source_diff_id,
            "successorDiffId": successor_diff_id,
            "turnId": turn_id,
            "status": status,
            "summary": summary,
        }));
    }
    Ok(serde_json::json!({ "cards": cards }))
}

/// `doc.pptx_agent_promote_on_open`: promote a pending background PPTX card into a newly opened
/// active editor session exactly once (idempotent), preserving the pre-card snapshot for reject rollback.
pub(crate) fn route_pptx_agent_promote_on_open(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let session_id = str_param(request, "sessionId", "DOC_PPTX_SESSION_REQUIRED")?;
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let ws = active_ws(state)?;

    let pending_row: Option<(String, String, String, String)> = {
        let conn = lock_db(state)?;
        conn.query_row(
            "SELECT r.diff_id, r.turn_id, r.base_sha256, r.ops_json \
             FROM pptx_review_ops r \
             JOIN pending_diffs p ON p.diff_id = r.diff_id \
             WHERE r.workspace_id = ?1 AND r.rel_path = ?2 AND p.status = 'pending' \
             ORDER BY r.created_at DESC LIMIT 1",
            rusqlite::params![ws.workspace_id, rel_path],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()
        .map_err(|e| IpcError::new("DE_DB_ERROR", &e.to_string(), true, false))?
    };

    let Some((diff_id, turn_id, card_base_sha, ops_json)) = pending_row else {
        return Ok(serde_json::json!({ "promoted": false }));
    };

    let key = (ws.workspace_id.clone(), turn_id.clone(), rel_path.clone());
    {
        let turns_guard = pptx_turns()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 回合聚合锁不可用", true, false))?;
        if turns_guard
            .get(&key)
            .is_some_and(|a| a.active_session_id.as_deref() == Some(session_id.as_str()))
        {
            return Ok(serde_json::json!({
                "promoted": false,
                "idempotentReplay": true,
                "diffId": diff_id,
            }));
        }
    }

    let new_rev = {
        let mut s_guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        let managed = s_guard.get_mut(&session_id).ok_or_else(|| {
            IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "未找到对应的 PPTX 编辑会话", false, false)
        })?;
        if managed.base_sha256 != card_base_sha {
            return Err(IpcError::new(
                "WS_SAVE_CONFLICT",
                "后台提案基线与当前打开文稿不一致，无法自动迁入",
                false,
                false,
            ));
        }
        // Replay the card's ops as an AgentDraft transaction so a later reject can tombstone
        // just this card and rebuild the pre-card state from the session origin.
        let dto_ops: Vec<PptxOpDto> = serde_json::from_str(&ops_json).map_err(|e| {
            IpcError::new(
                "DOC_PPTX_OPS_INVALID",
                &format!("待迁入卡片的操作载荷无效: {e}"),
                false,
                false,
            )
        })?;
        let ops = resolve_dto_ops(state, &dto_ops)?;
        let rev = managed.session.revision();
        managed
            .session
            .apply_ops_with(rev, &ops, PptxTxOrigin::AgentDraft, Some(turn_id.clone()))
            .map_err(pptx_err)?
            .revision
    };

    let mut turns_guard = pptx_turns()
        .lock()
        .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 回合聚合锁不可用", true, false))?;
    turns_guard.insert(
        key,
        TurnAggregate {
            base_sha256: card_base_sha,
            background_session: None,
            active_session_id: Some(session_id),
            ops: Vec::new(),
            affected_slide_parts: BTreeSet::new(),
            batches_by_key: HashMap::new(),
            next_batch_seq: 1,
            sealed: true,
            sealed_diff_id: Some(diff_id.clone()),
        },
    );

    Ok(serde_json::json!({
        "promoted": true,
        "diffId": diff_id,
        "revision": new_rev,
    }))
}

/// Bridge for AG `read_doc` tool when targeting a `.pptx` file.
/// Reads active editor session if open, otherwise disk read-only, returning persistent `SlideObjectRef`s.
pub(crate) fn read_pptx_for_ag(
    ws_root: &std::path::Path,
    rel_path: &str,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let filter_slide_index = args
        .get("slide_index")
        .or_else(|| args.get("slideIndex"))
        .and_then(|v| v.as_u64())
        .map(|v| v as usize);

    // Prefer open editor session matching rel_path; fallback to disk.
    let open_match = pptx_sessions().lock().ok().and_then(|guard| {
        guard
            .values()
            .find(|m| m.rel_path == rel_path)
            .and_then(|m| {
                m.session.project().ok().map(|p| {
                    (
                        "active_session".to_owned(),
                        m.session.revision(),
                        m.base_sha256.clone(),
                        p,
                    )
                })
            })
    });

    let (source, revision, version_hash, proj) = if let Some(found) = open_match {
        found
    } else {
        let abs = crate::workspace::resolve_in_workspace(ws_root, rel_path)?;
        let bytes = read_pptx_disk_bytes(&abs)?;
        let sha = sha256_hex(&bytes);
        let session = Session::open(bytes).map_err(pptx_err)?;
        ("disk".to_owned(), 0, sha, session.project().map_err(pptx_err)?)
    };

    let slides: Vec<serde_json::Value> = proj
        .slides
        .iter()
        .filter(|s| filter_slide_index.is_none_or(|idx| s.slide_index == idx))
        .map(projection_slide_json)
        .collect();

    let manifest: serde_json::Value =
        serde_json::from_str(BPPTX_CAPABILITY_MANIFEST_JSON).unwrap_or(serde_json::Value::Null);
    Ok(serde_json::json!({
        "relPath": rel_path,
        "rel_path": rel_path,
        "format": "pptx",
        "source": source,
        "revision": revision,
        "baseSha256": version_hash,
        "version_hash": version_hash,
        "complete": filter_slide_index.is_none(),
        "capabilitiesManifest": manifest,
        "slideWidthEmu": proj.slide_width_emu,
        "slideHeightEmu": proj.slide_height_emu,
        "slideCount": proj.slides.len(),
        "slides": slides,
    })
    .to_string())
}

/// Bridge for AG `propose_edit(operation="slide_ops")`.
/// Submits an atomic batch of `PptxOp`s, emits `pptx-session-updated` for real-time ED canvas
/// refresh, and optionally seals the turn card (default true unless `finalize: false`).
fn slide_ops_needs_self_heal(report: &PptxLinterReport) -> bool {
    report.error_count > 0
}

fn display_clip(text: &str) -> String {
    text.chars().take(160).collect()
}

fn diff_samples(
    before: &std::collections::BTreeMap<String, (String, String)>,
    after: &std::collections::BTreeMap<String, (String, String)>,
    max: usize,
) -> Vec<serde_json::Value> {
    let mut out = Vec::new();
    for (key, (slide_part, text)) in after {
        let previous = before.get(key).map(|(_, t)| t.as_str()).unwrap_or_default();
        if previous == text {
            continue;
        }
        out.push(serde_json::json!({
            "slidePart": slide_part,
            "shapeId": key.rsplit("::").next().unwrap_or_default(),
            "beforeDisplay": display_clip(previous),
            "afterDisplay": display_clip(text),
        }));
        if out.len() >= max {
            break;
        }
    }
    out
}

pub(crate) fn execute_ag_slide_ops<R: tauri::Runtime>(
    state: &AppState,
    app: &tauri::AppHandle<R>,
    turn_id: &str,
    call_id: &str,
    params: &serde_json::Value,
) -> Result<String, IpcError> {
    use tauri::Emitter;
    let rel_path = params
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少目标 path", false, false))?
        .to_owned();
    let ops = params
        .get("ops")
        .cloned()
        .ok_or_else(|| IpcError::new("DOC_PPTX_OPS_REQUIRED", "缺少 ops 操作列表", false, false))?;
    let finalize = params
        .get("finalize")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let chat_session_id = params
        .get("chatSessionId")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);
    let task_run_id = params
        .get("taskRunId")
        .and_then(|v| v.as_str())
        .map(ToOwned::to_owned);

    let before_sample = with_pptx_session(state, &rel_path, sample_snapshot).unwrap_or_default();
    let batch_req = CommandRequest {
        command: "doc.pptx_agent_submit_batch".to_owned(),
        correlation_id: format!("ag-pptx-{call_id}"),
        params: serde_json::json!({
            "relPath": rel_path,
            "turnId": turn_id,
            "requestKey": call_id,
            "ops": ops,
        }),
    };
    let batch_res = route_pptx_agent_submit_batch(&batch_req, state)?;
    let session_event = serde_json::json!({
        "relPath": rel_path,
        "turnId": turn_id,
        "sessionId": session_id_for(state, &rel_path),
        "batchSeq": batch_res["batchSeq"],
        "revision": batch_res["revision"],
        "affectedSlideParts": batch_res["affectedSlideParts"],
    });
    let _ = app.emit("pptx-session-updated", session_event.clone());
    let _ = app.emit("binder:pptx-session-changed", session_event);

    let mut card_res = serde_json::Value::Null;
    if finalize {
        let fin_req = CommandRequest {
            command: "doc.pptx_agent_finalize_turn".to_owned(),
            correlation_id: format!("ag-pptx-fin-{call_id}"),
            params: serde_json::json!({
                "relPath": rel_path,
                "turnId": turn_id,
                "reason": "completed",
                "chatSessionId": chat_session_id,
                "taskRunId": task_run_id,
            }),
        };
        card_res = route_pptx_agent_finalize_turn(&fin_req, state)?;
        let proposal_event = serde_json::json!({
            "relPath": rel_path,
            "turnId": turn_id,
            "diffId": card_res["diffId"],
        });
        let _ = app.emit("pptx-review-updated", proposal_event.clone());
        let _ = app.emit("binder:pptx-proposals-changed", proposal_event);
    }

    let affected: Vec<String> = batch_res["affectedSlideParts"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let after_sample = with_pptx_session(state, &rel_path, sample_snapshot).unwrap_or_default();
    let samples = diff_samples(&before_sample, &after_sample, 10);
    let diagnostics = with_pptx_session(state, &rel_path, |session| {
        inspect_pptx_session_diagnostics(session, &affected)
    })
    .unwrap_or_default();
    let needs_self_heal = slide_ops_needs_self_heal(&diagnostics);
    let receipt = serde_json::json!({
        "proposalBatchId": card_res.get("proposalBatchId").cloned().unwrap_or(serde_json::Value::Null),
        "diffId": card_res.get("diffId").cloned().unwrap_or(serde_json::Value::Null),
        "relPath": rel_path,
        "sessionId": session_id_for(state, &rel_path),
        "resultingRevision": batch_res["revision"].clone(),
        "draftApplied": true,
        "finalized": finalize && card_res.get("cardCreated").and_then(|v| v.as_bool()).unwrap_or(false),
        "batchSeq": batch_res["batchSeq"].clone(),
        "affectedSlideParts": affected.clone(),
        "affectedCount": affected.len(),
        "supersededDiffIds": [],
        "samples": samples,
        "hostDiagnostics": diagnostics,
        "needsSelfHeal": needs_self_heal,
    });
    Ok(receipt.to_string())
}

// ===== PPT-1.3 inspect / op catalog / diagnostics kernel =====

fn inspect_scope_value(
    session: &Session,
    scope: &str,
    args: &serde_json::Value,
) -> Result<serde_json::Value, IpcError> {
    match scope {
        "deck_overview" => {
            let start = args
                .get("startSlide")
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .max(1) as usize;
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(8)
                .clamp(1, 50) as usize;
            let (value, _total) = session.deck_overview(start, limit).map_err(pptx_err)?;
            Ok(value)
        }
        "slide_detail" => {
            let mut indices: Vec<usize> = Vec::new();
            if let Some(list) = args.get("slideIndices").and_then(|v| v.as_array()) {
                for value in list {
                    if let Some(n) = value.as_u64() {
                        indices.push(n as usize);
                    }
                }
            } else if let Some(n) = args.get("slideIndex").and_then(|v| v.as_u64()) {
                indices.push(n as usize);
            }
            if indices.is_empty() {
                indices.push(1);
            }
            indices.sort_unstable();
            indices.dedup();
            if indices.len() > 5 {
                return Err(IpcError::new(
                    "DOC_PPTX_INSPECT_LIMIT",
                    "slide_detail 单次最多请求 5 页",
                    false,
                    false,
                ));
            }
            let mut slides = Vec::new();
            for index in indices {
                slides.push(
                    session
                        .inspect_slide_detail(index.saturating_sub(1))
                        .map_err(pptx_err)?,
                );
            }
            Ok(serde_json::json!({ "slides": slides }))
        }
        "layout_catalog" => session.layout_catalog().map_err(pptx_err),
        other => Err(IpcError::new(
            "DOC_PPTX_INSPECT_SCOPE",
            &format!("未知 inspect scope: {other}（deck_overview|slide_detail|layout_catalog）"),
            false,
            false,
        )),
    }
}

fn truncate_inspect_budget(mut value: serde_json::Value, budget: usize) -> serde_json::Value {
    if budget == 0 {
        return value;
    }
    let mut truncated = false;
    for _ in 0..500 {
        let size = serde_json::to_string(&value).map(|s| s.len()).unwrap_or(0);
        if size <= budget {
            break;
        }
        truncated = true;
        let popped = value
            .get_mut("slides")
            .and_then(|v| v.as_array_mut())
            .and_then(|arr| arr.pop())
            .is_some()
            || value
                .get_mut("masters")
                .and_then(|v| v.as_array_mut())
                .and_then(|arr| arr.pop())
                .is_some();
        if !popped {
            break;
        }
        if let Some(pagination) = value.get_mut("pagination") {
            if let Some(returned) = pagination.get("returned").and_then(|v| v.as_u64()) {
                pagination["returned"] = serde_json::json!(returned.saturating_sub(1));
            }
            pagination["hasMore"] = serde_json::json!(true);
        }
    }
    if let Some(obj) = value.as_object_mut() {
        obj.insert("truncated".to_owned(), serde_json::json!(truncated));
    }
    value
}

/// `pptx_inspect` kernel entry: deck_overview / slide_detail / layout_catalog.
pub(crate) fn exec_pptx_inspect(
    state: &AppState,
    root: &std::path::Path,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let rel_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath", false, false))?;
    let rel_path = crate::doc::pptx_routes::normalize_pptx_rel_path(rel_path);
    if !is_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_PPTX_UNSUPPORTED_FORMAT",
            "仅支持检查普通未加密 .pptx 文稿",
            false,
            false,
        ));
    }
    let abs = crate::workspace::resolve_in_workspace(root, &rel_path)?;
    if !abs.exists() {
        return Err(IpcError::new(
            "DOC_NOT_FOUND",
            "演示文稿不存在",
            false,
            false,
        ));
    }
    let scope = args
        .get("scope")
        .and_then(|v| v.as_str())
        .unwrap_or("deck_overview");
    let budget = args
        .get("budgetChars")
        .and_then(|v| v.as_u64())
        .unwrap_or(24_000) as usize;
    let ws = crate::workspace::routes::active_ws(state)?;
    let session_id = {
        let guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        guard.find_id(&ws.workspace_id, &rel_path)
    };
    let (payload, revision, source) = if let Some(sid) = session_id {
        let guard = pptx_sessions()
            .lock()
            .map_err(|_| IpcError::new("DOC_LOCK_ERROR", "PPTX 会话锁不可用", true, false))?;
        let managed = guard.get(&sid).ok_or_else(|| {
            IpcError::new("DOC_PPTX_SESSION_NOT_FOUND", "活动会话索引失效", false, false)
        })?;
        (
            inspect_scope_value(&managed.session, scope, args)?,
            managed.session.revision(),
            "active_session",
        )
    } else {
        let bytes = read_pptx_disk_bytes(&abs)?;
        let session = Session::open(bytes).map_err(pptx_err)?;
        (inspect_scope_value(&session, scope, args)?, 0u64, "disk")
    };
    let mut out = match payload {
        serde_json::Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };
    out.insert("relPath".to_owned(), serde_json::json!(rel_path));
    out.insert("revision".to_owned(), serde_json::json!(revision));
    out.insert("source".to_owned(), serde_json::json!(source));
    out.insert("scope".to_owned(), serde_json::json!(scope));
    let value = truncate_inspect_budget(serde_json::Value::Object(out), budget);
    Ok(value.to_string())
}

struct OpCatalogEntry {
    kind: &'static str,
    category: &'static str,
    required: &'static str,
    optional: &'static str,
    description: &'static str,
    example: &'static str,
}

const OP_CATALOG: &[OpCatalogEntry] = &[
    OpCatalogEntry { kind: "set_text", category: "text", required: "target,newText", optional: "expectedText", description: "替换对象全部文本（保留首段格式）", example: r##"{"kind":"set_text","target":{...},"newText":"标题"}"## },
    OpCatalogEntry { kind: "replace_text_run", category: "text", required: "target,paragraphIndex,runIndex,newText", optional: "expectedText", description: "精确替换某段某 run（段落/run 索引见 slide_detail.paragraphs）", example: r##"{"kind":"replace_text_run","target":{...},"paragraphIndex":0,"runIndex":0,"newText":"新文本"}"## },
    OpCatalogEntry { kind: "set_run_text_style", category: "text", required: "target,paragraphIndex,runIndex", optional: "fontSizePt,fontFamily,colorHex,bold,italic,underline,strikethrough", description: "单个 run 的字符样式（段落/run 索引见 slide_detail.paragraphs[].runs[]）", example: r##"{"kind":"set_run_text_style","target":{...},"paragraphIndex":0,"runIndex":0,"bold":true,"colorHex":"#1E3A8A"}"## },
    OpCatalogEntry { kind: "set_text_style", category: "text", required: "target", optional: "fontSizePt,fontFamily,colorHex,bold,italic,underline,strikethrough,align,bullet,lineSpacing,verticalAlign,textDirection", description: "对象级文本样式（整对象）", example: r##"{"kind":"set_text_style","target":{...},"fontSizePt":24,"bold":true,"colorHex":"#1E3A8A"}"## },
    OpCatalogEntry { kind: "insert_picture", category: "media", required: "slidePart,x,y,cx,cy + (sourceRelPath|imageBase64)", optional: "mediaExt", description: "插入图片（工作区相对路径或 Base64）", example: r##"{"kind":"insert_picture","slidePart":"ppt/slides/slide1.xml","x":914400,"y":914400,"cx":2000000,"cy":1500000,"sourceRelPath":"images/logo.png"}"## },
    OpCatalogEntry { kind: "set_geometry", category: "shape", required: "target,x,y,cx,cy", optional: "rot", description: "移动/缩放/旋转对象（EMU）", example: r##"{"kind":"set_geometry","target":{...},"x":914400,"y":914400,"cx":3000000,"cy":1200000}"## },
    OpCatalogEntry { kind: "insert_textbox", category: "text", required: "slidePart,x,y,cx,cy,text", optional: "textDirection", description: "插入文本框", example: r##"{"kind":"insert_textbox","slidePart":"ppt/slides/slide1.xml","x":914400,"y":1600000,"cx":4000000,"cy":800000,"text":"要点"}"## },
    OpCatalogEntry { kind: "insert_shape", category: "shape", required: "slidePart,preset,x,y,cx,cy", optional: "text,fillHex,strokeHex", description: "插入预设形状", example: r##"{"kind":"insert_shape","slidePart":"ppt/slides/slide1.xml","preset":"roundRect","x":914400,"y":914400,"cx":1800000,"cy":900000,"fillHex":"#E0F2FE"}"## },
    OpCatalogEntry { kind: "insert_table", category: "table", required: "slidePart,rows,cols,x,y,cx,cy", optional: "", description: "插入空表格（随后用 set_table_cell 填值）", example: r##"{"kind":"insert_table","slidePart":"ppt/slides/slide1.xml","rows":3,"cols":4,"x":914400,"y":1600000,"cx":6000000,"cy":2000000}"## },
    OpCatalogEntry { kind: "set_shape_style", category: "shape", required: "target", optional: "fillHex,noFill,strokeHex,strokeWidthPt", description: "设置填充/描边", example: r##"{"kind":"set_shape_style","target":{...},"fillHex":"#FDE68A","strokeHex":"#92400E","strokeWidthPt":1.5}"## },
    OpCatalogEntry { kind: "delete_object", category: "shape", required: "target", optional: "", description: "删除对象", example: r##"{"kind":"delete_object","target":{...}}"## },
    OpCatalogEntry { kind: "set_table_cell", category: "table", required: "target,row,col,newText", optional: "expectedText", description: "写入单元格（0-based，行列见 slide_detail.table.grid）", example: r##"{"kind":"set_table_cell","target":{...},"row":0,"col":0,"newText":"季度"}"## },
    OpCatalogEntry { kind: "set_chart_point", category: "chart", required: "target,seriesIndex,pointIndex,expectedValue,newValue", optional: "", description: "改图表数据点（类别/数值见 slide_detail.chart）", example: r##"{"kind":"set_chart_point","target":{...},"seriesIndex":0,"pointIndex":0,"expectedValue":120,"newValue":135}"## },
    OpCatalogEntry { kind: "add_slide", category: "slide", required: "", optional: "insertAfterSlidePart", description: "新增空白页", example: r##"{"kind":"add_slide","insertAfterSlidePart":"ppt/slides/slide1.xml"}"## },
    OpCatalogEntry { kind: "add_slide_with_layout", category: "slide", required: "layoutPart", optional: "insertAfterSlidePart", description: "按母版版式新建幻灯片并生成占位符骨架（layoutPart 取自 layout_catalog）", example: r##"{"kind":"add_slide_with_layout","layoutPart":"ppt/slideLayouts/slideLayout2.xml"}"## },
    OpCatalogEntry { kind: "set_slide_layout", category: "slide", required: "slidePart,layoutPart", optional: "", description: "切换已有页的版式关系", example: r##"{"kind":"set_slide_layout","slidePart":"ppt/slides/slide1.xml","layoutPart":"ppt/slideLayouts/slideLayout2.xml"}"## },
    OpCatalogEntry { kind: "duplicate_slide", category: "slide", required: "slidePart", optional: "", description: "复制页", example: r##"{"kind":"duplicate_slide","slidePart":"ppt/slides/slide1.xml"}"## },
    OpCatalogEntry { kind: "delete_slide", category: "slide", required: "slidePart", optional: "", description: "删除页", example: r##"{"kind":"delete_slide","slidePart":"ppt/slides/slide2.xml"}"## },
    OpCatalogEntry { kind: "reorder_slides", category: "slide", required: "orderedSlideParts", optional: "", description: "重排全部页（必须给完整顺序）", example: r##"{"kind":"reorder_slides","orderedSlideParts":["ppt/slides/slide2.xml","ppt/slides/slide1.xml"]}"## },
    OpCatalogEntry { kind: "set_slide_notes", category: "slide", required: "slidePart,text", optional: "", description: "写入备注", example: r##"{"kind":"set_slide_notes","slidePart":"ppt/slides/slide1.xml","text":"讲稿"}"## },
    OpCatalogEntry { kind: "set_picture_crop", category: "media", required: "target,leftPct,topPct,rightPct,bottomPct", optional: "", description: "裁剪图片（0-90%）", example: r##"{"kind":"set_picture_crop","target":{...},"leftPct":5,"topPct":0,"rightPct":5,"bottomPct":0}"## },
    OpCatalogEntry { kind: "reorder_object", category: "shape", required: "target,action", optional: "", description: "层级：front|back|forward|backward", example: r##"{"kind":"reorder_object","target":{...},"action":"front"}"## },
    OpCatalogEntry { kind: "import_slide", category: "slide", required: "sourceRelPath,sourceSlideIndex", optional: "insertAfterSlidePart", description: "从另一演示文稿导入一页", example: r##"{"kind":"import_slide","sourceRelPath":"templates/brand.pptx","sourceSlideIndex":1}"## },
    OpCatalogEntry { kind: "add_table_row", category: "table", required: "target,cells", optional: "insertAfterRow", description: "插入表格行", example: r##"{"kind":"add_table_row","target":{...},"cells":["A","B"]}"## },
    OpCatalogEntry { kind: "delete_table_row", category: "table", required: "target,row", optional: "", description: "删除表格行", example: r##"{"kind":"delete_table_row","target":{...},"row":2}"## },
    OpCatalogEntry { kind: "set_slide_background", category: "slide", required: "slidePart", optional: "colorHex", description: "设置页背景（null 清除）", example: r##"{"kind":"set_slide_background","slidePart":"ppt/slides/slide1.xml","colorHex":"#0F172A"}"## },
    OpCatalogEntry { kind: "set_theme_accent_color", category: "theme", required: "slot,colorHex", optional: "", description: "改主题色槽（accent1..6 等）", example: r##"{"kind":"set_theme_accent_color","slot":"accent1","colorHex":"#1E3A8A"}"## },
    OpCatalogEntry { kind: "set_slide_transition", category: "animation", required: "slidePart,effect", optional: "speed", description: "页切换效果", example: r##"{"kind":"set_slide_transition","slidePart":"ppt/slides/slide1.xml","effect":"fade","speed":"med"}"## },
    OpCatalogEntry { kind: "generate_outline_slides", category: "slide", required: "slides", optional: "insertAfterSlidePart", description: "按大纲批量建页（1-50）", example: r##"{"kind":"generate_outline_slides","slides":[{"title":"封面","bullets":["副标题"],"backgroundHex":"#0F172A"}]}"## },
    OpCatalogEntry { kind: "apply_deck_uniform_style", category: "theme", required: "", optional: "fontFamily,titleSizePt,bodySizePt,accentHex,backgroundHex,titleColorHex", description: "整稿统一风格", example: r##"{"kind":"apply_deck_uniform_style","accentHex":"#1E3A8A","fontFamily":"Inter"}"## },
    OpCatalogEntry { kind: "set_slide_size", category: "slide", required: "widthEmu,heightEmu", optional: "", description: "画布尺寸（16:9=12192000x6858000）", example: r##"{"kind":"set_slide_size","widthEmu":12192000,"heightEmu":6858000}"## },
    OpCatalogEntry { kind: "add_table_col", category: "table", required: "target", optional: "widthEmu", description: "追加表格列", example: r##"{"kind":"add_table_col","target":{...},"widthEmu":1200000}"## },
    OpCatalogEntry { kind: "delete_table_col", category: "table", required: "target,col", optional: "", description: "删除表格列", example: r##"{"kind":"delete_table_col","target":{...},"col":3}"## },
    OpCatalogEntry { kind: "set_table_style_flags", category: "table", required: "target,firstRow,bandRow", optional: "", description: "标题行/镶边行开关", example: r##"{"kind":"set_table_style_flags","target":{...},"firstRow":true,"bandRow":true}"## },
    OpCatalogEntry { kind: "replace_picture", category: "media", required: "target,imageBase64", optional: "mediaExt", description: "原位替换图片（Base64）", example: r##"{"kind":"replace_picture","target":{...},"imageBase64":"...","mediaExt":"png"}"## },
    OpCatalogEntry { kind: "group_objects", category: "shape", required: "slidePart,targets", optional: "", description: "组合对象（同页顶层、≥2、未旋转）", example: r##"{"kind":"group_objects","slidePart":"ppt/slides/slide1.xml","targets":[{...},{...}]}"## },
    OpCatalogEntry { kind: "ungroup_objects", category: "shape", required: "target", optional: "", description: "取消组合", example: r##"{"kind":"ungroup_objects","target":{...}}"## },
    OpCatalogEntry { kind: "insert_chart", category: "chart", required: "slidePart,chartKind,categories,series,x,y,cx,cy", optional: "", description: "插入原生图表（bar|line|pie）", example: r##"{"kind":"insert_chart","slidePart":"ppt/slides/slide1.xml","chartKind":"bar","categories":["Q1","Q2"],"series":[{"name":"营收","values":[120,180]}],"x":914400,"y":1600000,"cx":6000000,"cy":3000000}"## },
    OpCatalogEntry { kind: "merge_table_cells", category: "table", required: "target,row,col,rows,cols", optional: "", description: "合并单元格（0-based）", example: r##"{"kind":"merge_table_cells","target":{...},"row":0,"col":0,"rows":1,"cols":2}"## },
    OpCatalogEntry { kind: "split_table_cells", category: "table", required: "target,row,col", optional: "", description: "拆分单元格", example: r##"{"kind":"split_table_cells","target":{...},"row":0,"col":0}"## },
    OpCatalogEntry { kind: "set_table_cell_style", category: "table", required: "target,row,col", optional: "fillHex,borderHex,borderWidthPt", description: "单元格底纹/边框", example: r##"{"kind":"set_table_cell_style","target":{...},"row":0,"col":0,"fillHex":"#DBEAFE","borderHex":"#1E3A8A"}"## },
    OpCatalogEntry { kind: "set_slide_hidden", category: "slide", required: "slidePart,hidden", optional: "", description: "隐藏/显示页", example: r##"{"kind":"set_slide_hidden","slidePart":"ppt/slides/slide3.xml","hidden":true}"## },
    OpCatalogEntry { kind: "set_object_animation", category: "animation", required: "target,effect", optional: "", description: "对象入场动画", example: r##"{"kind":"set_object_animation","target":{...},"effect":"fade"}"## },
];

/// `pptx_op_catalog` kernel entry: exact schema/example for all 40 op kinds.
pub(crate) fn exec_pptx_op_catalog(args: &serde_json::Value) -> Result<String, IpcError> {
    let category = args.get("category").and_then(|v| v.as_str());
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .map(|q| q.to_ascii_lowercase());
    if let Some(cat) = category {
        if cat != "all"
            && !OP_CATALOG.iter().any(|entry| entry.category == cat)
        {
            return Err(IpcError::new(
                "DOC_PPTX_CATALOG_CATEGORY",
                &format!("未知 category: {cat}（text|shape|media|table|chart|slide|theme|animation|all）"),
                false,
                false,
            ));
        }
    }
    let ops: Vec<serde_json::Value> = OP_CATALOG
        .iter()
        .filter(|entry| category.is_none_or(|cat| cat == "all" || entry.category == cat))
        .filter(|entry| {
            query.as_deref().is_none_or(|q| {
                entry.kind.to_ascii_lowercase().contains(q)
                    || entry.description.to_ascii_lowercase().contains(q)
            })
        })
        .map(|entry| {
            serde_json::json!({
                "kind": entry.kind,
                "category": entry.category,
                "required": entry.required,
                "optional": entry.optional,
                "description": entry.description,
                "example": entry.example,
            })
        })
        .collect();
    Ok(serde_json::json!({ "count": ops.len(), "ops": ops }).to_string())
}

fn sample_snapshot(session: &Session) -> std::collections::BTreeMap<String, (String, String)> {
    let mut out = std::collections::BTreeMap::new();
    if let Ok(projection) = session.project() {
        for slide in projection.slides {
            for object in slide.objects {
                if let Some(text) = object.text {
                    out.insert(
                        format!("{}::{}", slide.slide_part, object.ref_id.shape_id),
                        (slide.slide_part.clone(), text),
                    );
                }
            }
        }
    }
    out
}

fn with_pptx_session<T>(
    state: &AppState,
    rel_path: &str,
    f: impl FnOnce(&Session) -> T,
) -> Option<T> {
    let ws = crate::workspace::routes::active_ws(state).ok()?;
    let guard = pptx_sessions().lock().ok()?;
    let sid = guard.find_id(&ws.workspace_id, rel_path)?;
    let managed = guard.get(&sid)?;
    Some(f(&managed.session))
}

fn session_id_for(state: &AppState, rel_path: &str) -> Option<String> {
    let ws = crate::workspace::routes::active_ws(state).ok()?;
    let guard = pptx_sessions().lock().ok()?;
    guard.find_id(&ws.workspace_id, rel_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::pptx_routes::{route_pptx_close_session, route_pptx_create_blank};

    fn make_test_state(dir: &std::path::Path) -> AppState {
        let mut conn = crate::db::open_and_migrate(&dir.join("ws.db")).unwrap();
        crate::workspace::lifecycle::open_workspace(&mut conn, dir.to_str().unwrap()).unwrap();
        AppState {
            db: std::sync::Arc::new(Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: std::sync::Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn req(cmd: &str, params: serde_json::Value) -> CommandRequest {
        CommandRequest {
            command: cmd.to_owned(),
            correlation_id: "test".to_owned(),
            params,
        }
    }

    #[test]
    fn w4_active_session_multi_batch_realtime_seal_reject_and_accept() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-w4-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = make_test_state(&dir);

        let opened = route_pptx_create_blank(
            &req("doc.pptx_create_blank", serde_json::json!({ "relPath": "deck.pptx" })),
            &state,
        )
        .expect("create blank");
        let sid = opened["sessionId"].as_str().unwrap().to_owned();

        // Agent reads active session projection
        let read = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "deck.pptx", "slideIndex": 1 })),
            &state,
        )
        .expect("agent read");
        assert_eq!(read["source"].as_str(), Some("active_session"));
        let title_ref = read["slides"][0]["objects"][0]["refId"].clone();

        // Batch 1: change title
        let b1 = route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn_w4_1",
                    "requestKey": "rk_1",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "季度回顾"
                    }]
                }),
            ),
            &state,
        )
        .expect("batch 1");
        assert_eq!(b1["batchSeq"].as_u64(), Some(1));
        assert_eq!(b1["revision"].as_u64(), Some(1));

        // Idempotent replay with same requestKey returns same batchSeq without double applying
        let b1_replay = route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn_w4_1",
                    "requestKey": "rk_1",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "季度回顾"
                    }]
                }),
            ),
            &state,
        )
        .expect("idempotent replay");
        assert_eq!(b1_replay["idempotentReplay"].as_bool(), Some(true));
        assert_eq!(b1_replay["batchSeq"].as_u64(), Some(1));

        // Batch 2: move title right by 5mm (180000 EMU)
        let b2 = route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn_w4_1",
                    "requestKey": "rk_2",
                    "ops": [{
                        "kind": "set_geometry",
                        "target": title_ref,
                        "x": 1094400,
                        "y": 1828800,
                        "cx": 10363200,
                        "cy": 1371600,
                        "rot": 0
                    }]
                }),
            ),
            &state,
        )
        .expect("batch 2");
        assert_eq!(b2["batchSeq"].as_u64(), Some(2));
        assert_eq!(b2["revision"].as_u64(), Some(2));

        // Finalize turn -> one aggregated card
        let card = route_pptx_agent_finalize_turn(
            &req(
                "doc.pptx_agent_finalize_turn",
                serde_json::json!({ "relPath": "deck.pptx", "turnId": "turn_w4_1", "reason": "completed" }),
            ),
            &state,
        )
        .expect("finalize");
        assert_eq!(card["cardCreated"].as_bool(), Some(true));
        assert_eq!(card["summary"]["batchCount"].as_u64(), Some(2));
        let diff_id = card["diffId"].as_str().unwrap().to_owned();

        // Late batch after seal must be rejected
        let late = route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn_w4_1",
                    "requestKey": "rk_late",
                    "ops": [{ "kind": "add_slide" }]
                }),
            ),
            &state,
        );
        assert_eq!(late.unwrap_err().code, "DE_PPTX_TURN_SEALED");

        // Reject card -> rolls back active session to pre-turn title
        let rej = route_pptx_agent_resolve_card(
            &req(
                "doc.pptx_agent_resolve_card",
                serde_json::json!({ "diffId": diff_id, "decision": "reject" }),
            ),
            &state,
        )
        .expect("reject card");
        assert_eq!(rej["state"].as_str(), Some("rejected"));

        let after_rej = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "deck.pptx", "slideIndex": 1 })),
            &state,
        )
        .expect("read after reject");
        assert_eq!(
            after_rej["slides"][0]["objects"][0]["text"].as_str(),
            Some("演示文稿标题")
        );

        let _ = route_pptx_close_session(
            &req("doc.pptx_close_session", serde_json::json!({ "sessionId": sid })),
            &state,
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn w5_background_sweep_repropose_and_baseline_conflict() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-w5-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = make_test_state(&dir);

        // Create blank on disk and close editor so it's a background file
        let blank_bytes = crate::doc::pptx_session::create_blank_pptx_bytes().unwrap();
        std::fs::write(dir.join("bg.pptx"), &blank_bytes).unwrap();
        crate::workspace::listing::register_editable_pptx(
            &dir,
            "bg.pptx",
            "test",
            None,
            &sha256_hex(&blank_bytes),
        )
        .unwrap();

        let read = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "bg.pptx", "slideIndex": 1 })),
            &state,
        )
        .expect("bg read");
        assert_eq!(read["source"].as_str(), Some("disk"));
        let title_ref = read["slides"][0]["objects"][0]["refId"].clone();

        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "bg.pptx",
                    "turnId": "turn_w5_1",
                    "requestKey": "bg_rk_1",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "后台更新标题"
                    }]
                }),
            ),
            &state,
        )
        .expect("bg batch");
        let card = route_pptx_agent_finalize_turn(
            &req(
                "doc.pptx_agent_finalize_turn",
                serde_json::json!({ "relPath": "bg.pptx", "turnId": "turn_w5_1" }),
            ),
            &state,
        )
        .expect("bg finalize");
        let orig_diff_id = card["diffId"].as_str().unwrap().to_owned();

        // Simulate abnormal-exit startup sweep (BR-SYS-STATE-005)
        {
            let conn = lock_db(&state).unwrap();
            crate::de::lifecycle::sweep_all_workspaces_on_startup(&conn).unwrap();
        }

        // Explicit repropose creates one direct successor; repeated call is idempotent
        let r1 = route_pptx_agent_repropose(
            &req("doc.pptx_agent_repropose", serde_json::json!({ "sourceDiffId": orig_diff_id })),
            &state,
        )
        .expect("repropose 1");
        assert_eq!(r1["idempotentReplay"].as_bool(), Some(false));
        let new_diff_id = r1["diffId"].as_str().unwrap().to_owned();
        assert_ne!(new_diff_id, orig_diff_id);

        let r2 = route_pptx_agent_repropose(
            &req("doc.pptx_agent_repropose", serde_json::json!({ "sourceDiffId": orig_diff_id })),
            &state,
        )
        .expect("repropose idempotent");
        assert_eq!(r2["idempotentReplay"].as_bool(), Some(true));
        assert_eq!(r2["diffId"].as_str(), Some(new_diff_id.as_str()));

        // Accept new background card -> writes atomically to disk
        let acc = route_pptx_agent_resolve_card(
            &req(
                "doc.pptx_agent_resolve_card",
                serde_json::json!({ "diffId": new_diff_id, "decision": "accept" }),
            ),
            &state,
        )
        .expect("accept bg card");
        assert_eq!(acc["effectStatus"].as_str(), Some("saved"));

        // Verify disk file now contains updated title
        let saved_bytes = std::fs::read(dir.join("bg.pptx")).unwrap();
        let reopened = Session::open(saved_bytes).unwrap();
        assert_eq!(
            reopened.project().unwrap().slides[0].objects[0].text.as_deref(),
            Some("后台更新标题")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ag_read_doc_bridge_returns_structured_pptx_projection() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-ag-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let blank = crate::doc::pptx_session::create_blank_pptx_bytes().unwrap();
        std::fs::write(dir.join("pitch.pptx"), &blank).unwrap();

        let json_str = read_pptx_for_ag(&dir, "pitch.pptx", &serde_json::json!({})).expect("read");
        let parsed: serde_json::Value = serde_json::from_str(&json_str).unwrap();
        assert_eq!(parsed["format"].as_str(), Some("pptx"));
        assert_eq!(parsed["slideCount"].as_u64(), Some(1));
        assert_eq!(
            parsed["slides"][0]["objects"][0]["text"].as_str(),
            Some("演示文稿标题")
        );
        assert_eq!(
            parsed["capabilitiesManifest"]["manifestId"].as_str(),
            Some("binder.bpptx.agent-edit")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase2_pending_conflict_blocks_same_object_and_allows_unrelated_object() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-p2c-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = make_test_state(&dir);

        let opened = route_pptx_create_blank(
            &req("doc.pptx_create_blank", serde_json::json!({ "relPath": "c.draft.pptx" })),
            &state,
        )
        .unwrap();
        let sid = opened["sessionId"].as_str().unwrap().to_owned();
        let title_ref = opened["projection"]["slides"][0]["objects"][0]["refId"].clone();
        let subtitle_ref = opened["projection"]["slides"][0]["objects"][1]["refId"].clone();

        // Turn 1 edits title and leaves pending card unresolved
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "c.draft.pptx",
                    "turnId": "turn_p2_1",
                    "requestKey": "p2_rk_1",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "一轮标题"
                    }]
                }),
            ),
            &state,
        )
        .unwrap();
        route_pptx_agent_finalize_turn(
            &req("doc.pptx_agent_finalize_turn", serde_json::json!({ "relPath": "c.draft.pptx", "turnId": "turn_p2_1" })),
            &state,
        )
        .unwrap();

        // Turn 2 touching SAME title object must be blocked with DE_PPTX_PENDING_CONFLICT
        let conflict = route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "c.draft.pptx",
                    "turnId": "turn_p2_2",
                    "requestKey": "p2_rk_2",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "一轮标题",
                        "newText": "二轮冲突标题"
                    }]
                }),
            ),
            &state,
        );
        assert_eq!(conflict.unwrap_err().code, "DE_PPTX_PENDING_CONFLICT");

        // Turn 2 touching UNRELATED subtitle object is allowed
        let ok = route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "c.draft.pptx",
                    "turnId": "turn_p2_2",
                    "requestKey": "p2_rk_3",
                    "ops": [{
                        "kind": "set_text",
                        "target": subtitle_ref,
                        "expectedText": "双击编辑副标题",
                        "newText": "无冲突副标题"
                    }]
                }),
            ),
            &state,
        );
        assert!(ok.is_ok());

        let _ = route_pptx_close_session(
            &req("doc.pptx_close_session", serde_json::json!({ "sessionId": sid })),
            &state,
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn phase2_background_promote_on_open_idempotent_and_reject_restores_disk_state() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-p2p-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = make_test_state(&dir);

        let blank = crate::doc::pptx_session::create_blank_pptx_bytes().unwrap();
        std::fs::write(dir.join("promo.draft.pptx"), &blank).unwrap();

        // Background turn creates a pending card
        let read = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "promo.draft.pptx" })),
            &state,
        )
        .unwrap();
        let title_ref = read["slides"][0]["objects"][0]["refId"].clone();
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "promo.draft.pptx",
                    "turnId": "turn_promo_1",
                    "requestKey": "promo_rk_1",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "后台迁入标题"
                    }]
                }),
            ),
            &state,
        )
        .unwrap();
        let card = route_pptx_agent_finalize_turn(
            &req("doc.pptx_agent_finalize_turn", serde_json::json!({ "relPath": "promo.draft.pptx", "turnId": "turn_promo_1" })),
            &state,
        )
        .unwrap();
        let diff_id = card["diffId"].as_str().unwrap().to_owned();

        // User opens editor session -> promote_on_open applies pending candidate once
        let opened = crate::doc::pptx_routes::route_pptx_open_session(
            &req("doc.pptx_open_session", serde_json::json!({ "relPath": "promo.draft.pptx" })),
            &state,
        )
        .unwrap();
        let sid = opened["sessionId"].as_str().unwrap().to_owned();

        let p1 = route_pptx_agent_promote_on_open(
            &req("doc.pptx_agent_promote_on_open", serde_json::json!({ "sessionId": sid, "relPath": "promo.draft.pptx" })),
            &state,
        )
        .unwrap();
        assert_eq!(p1["promoted"].as_bool(), Some(true));

        // Second promote is idempotent no-op
        let p2 = route_pptx_agent_promote_on_open(
            &req("doc.pptx_agent_promote_on_open", serde_json::json!({ "sessionId": sid, "relPath": "promo.draft.pptx" })),
            &state,
        )
        .unwrap();
        assert_eq!(p2["promoted"].as_bool(), Some(false));
        assert_eq!(p2["idempotentReplay"].as_bool(), Some(true));

        // Active session now shows promoted title
        let active_read = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "promo.draft.pptx" })),
            &state,
        )
        .unwrap();
        assert_eq!(
            active_read["slides"][0]["objects"][0]["text"].as_str(),
            Some("后台迁入标题")
        );

        // Rejecting the promoted card restores original title
        route_pptx_agent_resolve_card(
            &req("doc.pptx_agent_resolve_card", serde_json::json!({ "diffId": diff_id, "decision": "reject" })),
            &state,
        )
        .unwrap();
        let after_rej = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "promo.draft.pptx" })),
            &state,
        )
        .unwrap();
        assert_eq!(
            after_rej["slides"][0]["objects"][0]["text"].as_str(),
            Some("演示文稿标题")
        );

        let _ = route_pptx_close_session(
            &req("doc.pptx_close_session", serde_json::json!({ "sessionId": sid })),
            &state,
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn w8_agent_propose_outline_and_uniform_style_single_card_lifecycle() {
        let dir = std::env::temp_dir().join(format!("binder-pptx-w8-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = make_test_state(&dir);

        let created = route_pptx_create_blank(
            &req("doc.pptx_create_blank", serde_json::json!({ "relPath": "w8.draft.pptx" })),
            &state,
        )
        .unwrap();
        let sid = created["sessionId"].as_str().unwrap().to_owned();

        // Batch 1: generate 2 outline slides
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "w8.draft.pptx",
                    "turnId": "turn-w8-1",
                    "requestKey": "call-w8-1",
                    "ops": [{
                        "kind": "generate_outline_slides",
                        "slides": [
                            { "title": "背景与目标", "bullets": ["目标 A", "目标 B"] },
                            { "title": "实施方案", "bullets": ["里程碑 1", "里程碑 2"] }
                        ],
                        "insertAfterSlidePart": "ppt/slides/slide1.xml"
                    }]
                }),
            ),
            &state,
        )
        .unwrap();

        // Batch 2 (same turn): apply deck uniform style
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "w8.draft.pptx",
                    "turnId": "turn-w8-1",
                    "requestKey": "call-w8-2",
                    "ops": [{
                        "kind": "apply_deck_uniform_style",
                        "titleFontSizePt": 34.0,
                        "backgroundHex": "#F1F5F9",
                        "transitionEffect": "fade"
                    }]
                }),
            ),
            &state,
        )
        .unwrap();

        let card = route_pptx_agent_finalize_turn(
            &req("doc.pptx_agent_finalize_turn", serde_json::json!({ "relPath": "w8.draft.pptx", "turnId": "turn-w8-1" })),
            &state,
        )
        .unwrap();
        let diff_id = card["diffId"].as_str().unwrap().to_owned();

        let live_read = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "w8.draft.pptx" })),
            &state,
        )
        .unwrap();
        assert_eq!(live_read["slides"].as_array().unwrap().len(), 3);
        let ag_read_str = read_pptx_for_ag(&dir, "w8.draft.pptx", &serde_json::json!({})).unwrap();
        let ag_read: serde_json::Value = serde_json::from_str(&ag_read_str).unwrap();
        assert_eq!(ag_read["capabilitiesManifest"]["version"].as_str(), Some("2.1.0"));

        // Rejecting the single card cleanly rolls back to the original 1-slide deck
        route_pptx_agent_resolve_card(
            &req("doc.pptx_agent_resolve_card", serde_json::json!({ "diffId": diff_id, "decision": "reject" })),
            &state,
        )
        .unwrap();
        let after_reject = route_pptx_agent_read(
            &req("doc.pptx_agent_read", serde_json::json!({ "relPath": "w8.draft.pptx" })),
            &state,
        )
        .unwrap();
        assert_eq!(after_reject["slides"].as_array().unwrap().len(), 1);

        let _ = route_pptx_close_session(
            &req("doc.pptx_close_session", serde_json::json!({ "sessionId": sid })),
            &state,
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn agent_projection_json_serializes_batch4_style_fields() {
        let mut session = crate::doc::pptx_session::Session::create_blank().unwrap();
        let title = session.project().unwrap().slides[0].objects[0]
            .ref_id
            .clone();
        session
            .apply_ops(
                0,
                &[
                    crate::doc::pptx_session::PptxOp::SetTextStyle {
                        target: title.clone(),
                        font_size_pt: None,
                        font_family: None,
                        color_hex: None,
                        bold: None,
                        italic: None,
                        underline: None,
                        strikethrough: Some(true),
                        align: None,
                        bullet: None,
                        line_spacing: None,
                        vertical_align: None,
                        text_direction: Some("eaVert".into()),
                    },
                    crate::doc::pptx_session::PptxOp::SetShapeStyle {
                        target: title,
                        fill_hex: None,
                        no_fill: None,
                        stroke_hex: Some("#112233".into()),
                        stroke_width_pt: Some(2.5),
                    },
                    crate::doc::pptx_session::PptxOp::SetSlideBackground {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        color_hex: Some("#112233".into()),
                    },
                    crate::doc::pptx_session::PptxOp::SetSlideTransition {
                        slide_part: "ppt/slides/slide1.xml".into(),
                        effect: "fade".into(),
                        speed: Some("fast".into()),
                    },
                ],
            )
            .unwrap();
        let proj = session.project().unwrap();
        let obj = projection_object_json(&proj.slides[0].objects[0]);
        let slide = projection_slide_json(&proj.slides[0]);
        assert_eq!(obj["strikethrough"], serde_json::json!(true));
        assert_eq!(obj["strokeWidthPt"], serde_json::json!(2.5));
        assert_eq!(obj["textDirection"], serde_json::json!("eaVert"));
        assert_eq!(slide["backgroundHex"], serde_json::json!("#112233"));
        assert_eq!(slide["transitionSpeed"], serde_json::json!("fast"));
        assert_eq!(slide["hidden"], serde_json::json!(false));
        assert!(slide["objects"][0].get("fillHex").is_some());
    }

    // ---- PPT-1.1 route-level regressions ----

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "binder-pptx-ppt11-{tag}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn textbox_op(slide: &str, text: &str, x: i64) -> serde_json::Value {
        serde_json::json!({
            "kind": "insert_textbox",
            "slidePart": slide,
            "x": x,
            "y": 914_400,
            "cx": 1_500_000,
            "cy": 500_000,
            "text": text,
        })
    }

    #[test]
    fn ppt1_unregistered_native_pptx_open_is_rejected() {
        let dir = temp_dir("ro");
        let state = make_test_state(&dir);
        let bytes = crate::doc::pptx_session::create_blank_pptx_bytes().unwrap();
        std::fs::write(dir.join("native.pptx"), bytes).unwrap();
        let err = crate::doc::pptx_routes::route_pptx_open_session(
            &req(
                "doc.pptx_open_session",
                serde_json::json!({ "relPath": "native.pptx" }),
            ),
            &state,
        )
        .unwrap_err();
        assert_eq!(err.code, "WS_PPTX_READONLY_ORIGINAL");
    }

    #[test]
    fn ppt1_same_turn_three_batches_and_tracking_columns() {
        let dir = temp_dir("batch");
        let state = make_test_state(&dir);
        let snap = crate::doc::pptx_routes::route_pptx_create_blank(
            &req(
                "doc.pptx_create_blank",
                serde_json::json!({ "relPath": "deck.pptx" }),
            ),
            &state,
        )
        .unwrap();
        let slide = snap["projection"]["slides"][0]["slidePart"]
            .as_str()
            .unwrap()
            .to_owned();
        for i in 0..3 {
            let res = route_pptx_agent_submit_batch(
                &req(
                    "doc.pptx_agent_submit_batch",
                    serde_json::json!({
                        "relPath": "deck.pptx",
                        "turnId": "turn-1",
                        "requestKey": format!("call-{i}"),
                        "ops": [textbox_op(&slide, &format!("batch-{i}"), 914_400 + i * 200_000)],
                    }),
                ),
                &state,
            )
            .expect("batch must not be sealed after the first call");
            assert_eq!(res["batchSeq"], serde_json::json!(i + 1));
        }
        let fin = route_pptx_agent_finalize_turn(
            &req(
                "doc.pptx_agent_finalize_turn",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn-1",
                    "chatSessionId": "cs-1",
                    "taskRunId": "tr-1",
                }),
            ),
            &state,
        )
        .unwrap();
        assert_eq!(fin["cardCreated"], serde_json::json!(true));
        let diff_id = fin["diffId"].as_str().unwrap().to_owned();
        let conn = lock_db(&state).unwrap();
        let (chat, turn, task): (Option<String>, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT chat_session_id, turn_id, task_run_id FROM pending_diffs WHERE diff_id = ?1",
                rusqlite::params![diff_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(chat.as_deref(), Some("cs-1"));
        assert_eq!(turn.as_deref(), Some("turn-1"));
        assert_eq!(task.as_deref(), Some("tr-1"));
    }

    #[test]
    fn ppt1_save_accepts_active_card_and_expires_stale_card() {
        let dir = temp_dir("save");
        let state = make_test_state(&dir);
        let snap = crate::doc::pptx_routes::route_pptx_create_blank(
            &req(
                "doc.pptx_create_blank",
                serde_json::json!({ "relPath": "deck.pptx" }),
            ),
            &state,
        )
        .unwrap();
        let session_id = snap["sessionId"].as_str().unwrap().to_owned();
        let slide = snap["projection"]["slides"][0]["slidePart"]
            .as_str()
            .unwrap()
            .to_owned();
        let mut diffs = Vec::new();
        for (turn, text) in [("turn-a", "A"), ("turn-b", "B")] {
            route_pptx_agent_submit_batch(
                &req(
                    "doc.pptx_agent_submit_batch",
                    serde_json::json!({
                        "relPath": "deck.pptx",
                        "turnId": turn,
                        "requestKey": format!("call-{turn}"),
                        "ops": [textbox_op(&slide, text, 1_200_000)],
                    }),
                ),
                &state,
            )
            .unwrap();
            let fin = route_pptx_agent_finalize_turn(
                &req(
                    "doc.pptx_agent_finalize_turn",
                    serde_json::json!({ "relPath": "deck.pptx", "turnId": turn }),
                ),
                &state,
            )
            .unwrap();
            diffs.push(fin["diffId"].as_str().unwrap().to_owned());
        }
        crate::doc::pptx_routes::route_pptx_undo(
            &req(
                "doc.pptx_undo",
                serde_json::json!({ "sessionId": session_id }),
            ),
            &state,
        )
        .unwrap();
        crate::doc::pptx_routes::route_pptx_save_session(
            &req(
                "doc.pptx_save_session",
                serde_json::json!({ "sessionId": session_id }),
            ),
            &state,
        )
        .unwrap();
        let conn = lock_db(&state).unwrap();
        let status_of = |diff: &str| -> (String, Option<String>) {
            conn.query_row(
                "SELECT status, effect_status FROM pending_diffs WHERE diff_id = ?1",
                rusqlite::params![diff],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
        };
        let (active_status, active_effect) = status_of(&diffs[0]);
        assert_eq!(active_status, "accepted");
        assert_eq!(active_effect.as_deref(), Some("saved"));
        let (stale_status, _) = status_of(&diffs[1]);
        assert_eq!(stale_status, "expired");
    }

    #[test]
    fn ppt1_cross_workspace_save_is_rejected() {
        let dir = temp_dir("ws1");
        let other = temp_dir("ws2");
        let state = make_test_state(&dir);
        let snap = crate::doc::pptx_routes::route_pptx_create_blank(
            &req(
                "doc.pptx_create_blank",
                serde_json::json!({ "relPath": "deck.pptx" }),
            ),
            &state,
        )
        .unwrap();
        let session_id = snap["sessionId"].as_str().unwrap().to_owned();
        {
            let mut conn = lock_db(&state).unwrap();
            crate::workspace::lifecycle::open_workspace(&mut conn, other.to_str().unwrap()).unwrap();
        }
        let err = crate::doc::pptx_routes::route_pptx_save_session(
            &req(
                "doc.pptx_save_session",
                serde_json::json!({ "sessionId": session_id }),
            ),
            &state,
        )
        .unwrap_err();
        assert_eq!(err.code, "WS_WORKSPACE_MISMATCH");
    }

    #[test]
    fn ppt1_background_accept_on_unregistered_original_is_rejected() {
        let dir = temp_dir("bg-ro");
        let state = make_test_state(&dir);
        let bytes = crate::doc::pptx_session::create_blank_pptx_bytes().unwrap();
        std::fs::write(dir.join("bg.pptx"), &bytes).unwrap();
        let read = route_pptx_agent_read(
            &req(
                "doc.pptx_agent_read",
                serde_json::json!({ "relPath": "bg.pptx", "slideIndex": 1 }),
            ),
            &state,
        )
        .unwrap();
        let title_ref = read["slides"][0]["objects"][0]["refId"].clone();
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "bg.pptx",
                    "turnId": "turn-ro",
                    "requestKey": "rk-ro",
                    "ops": [{
                        "kind": "set_text",
                        "target": title_ref,
                        "expectedText": "演示文稿标题",
                        "newText": "未登记原件不应落盘"
                    }],
                }),
            ),
            &state,
        )
        .unwrap();
        let fin = route_pptx_agent_finalize_turn(
            &req(
                "doc.pptx_agent_finalize_turn",
                serde_json::json!({ "relPath": "bg.pptx", "turnId": "turn-ro" }),
            ),
            &state,
        )
        .unwrap();
        let diff_id = fin["diffId"].as_str().unwrap().to_owned();
        let err = route_pptx_agent_resolve_card(
            &req(
                "doc.pptx_agent_resolve_card",
                serde_json::json!({ "diffId": diff_id, "decision": "accept" }),
            ),
            &state,
        )
        .unwrap_err();
        assert_eq!(err.code, "WS_PPTX_READONLY_ORIGINAL");
    }


    #[test]
    fn ppt13_inspect_overview_detail_catalog_and_op_catalog() {
        let dir = temp_dir("inspect");
        let state = make_test_state(&dir);
        let snap = crate::doc::pptx_routes::route_pptx_create_blank(
            &req(
                "doc.pptx_create_blank",
                serde_json::json!({ "relPath": "deck.pptx" }),
            ),
            &state,
        )
        .unwrap();
        let slide = snap["projection"]["slides"][0]["slidePart"]
            .as_str()
            .unwrap()
            .to_owned();
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn-inspect",
                    "requestKey": "call-inspect",
                    "ops": [
                        {"kind":"insert_table","slidePart":slide,"rows":2,"cols":2,"x":914400,"y":1600000,"cx":4000000,"cy":1200000},
                        {"kind":"insert_chart","slidePart":slide,"chartKind":"bar","categories":["Q1","Q2"],"series":[{"name":"营收","values":[120,180]}],"x":5000000,"y":1600000,"cx":5000000,"cy":2600000},
                        {"kind":"insert_textbox","slidePart":slide,"x":914400,"y":3200000,"cx":3000000,"cy":600000,"text":"Hello"}
                    ],
                }),
            ),
            &state,
        )
        .unwrap();

        let overview_text = exec_pptx_inspect(
            &state,
            &dir,
            &serde_json::json!({ "relPath": "deck.pptx", "scope": "deck_overview", "limit": 5 }),
        )
        .unwrap();
        let overview: serde_json::Value = serde_json::from_str(&overview_text).unwrap();
        assert_eq!(overview["source"], serde_json::json!("active_session"));
        assert_eq!(overview["slideCount"], serde_json::json!(1));
        assert!(overview["masters"].as_array().is_some_and(|m| !m.is_empty()));
        assert!(overview["theme"]["colorScheme"]["accent1"].is_string());
        assert!(overview["slides"][0]["layoutName"].as_str().is_some_and(|v| !v.is_empty()));
        assert_eq!(overview["pagination"]["total"], serde_json::json!(1));

        let detail_text = exec_pptx_inspect(
            &state,
            &dir,
            &serde_json::json!({ "relPath": "deck.pptx", "scope": "slide_detail", "slideIndex": 1 }),
        )
        .unwrap();
        let detail: serde_json::Value = serde_json::from_str(&detail_text).unwrap();
        let objects = detail["slides"][0]["objects"].as_array().unwrap();
        let table = objects.iter().find(|o| !o["table"].is_null()).expect("table object");
        assert_eq!(table["table"]["rows"], serde_json::json!(2));
        assert_eq!(table["table"]["cols"], serde_json::json!(2));
        let chart = objects.iter().find(|o| !o["chart"].is_null()).expect("chart object");
        assert_eq!(chart["chart"]["chartKind"], serde_json::json!("bar"));
        assert!(chart["chart"]["series"][0]["values"]
            .as_array()
            .is_some_and(|v| v.iter().any(|x| x == "120")));
        let textbox = objects
            .iter()
            .find(|o| o["text"] == serde_json::json!("Hello"))
            .expect("textbox object");
        assert_eq!(textbox["paragraphs"][0]["runs"][0]["text"], serde_json::json!("Hello"));

        // The detail read must make set_table_cell / set_chart_point constructible.
        let table_ref = table["refId"].clone();
        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn-inspect-2",
                    "requestKey": "call-inspect-2",
                    "ops": [{"kind":"set_table_cell","target":table_ref,"row":0,"col":0,"newText":"Q1"}],
                }),
            ),
            &state,
        )
        .unwrap();
        let after_text = exec_pptx_inspect(
            &state,
            &dir,
            &serde_json::json!({ "relPath": "deck.pptx", "scope": "slide_detail", "slideIndex": 1 }),
        )
        .unwrap();
        let after: serde_json::Value = serde_json::from_str(&after_text).unwrap();
        let table_after = after["slides"][0]["objects"]
            .as_array()
            .unwrap()
            .iter()
            .find(|o| !o["table"].is_null())
            .unwrap();
        assert_eq!(
            table_after["table"]["grid"][0]["cells"][0]["text"],
            serde_json::json!("Q1")
        );

        let catalog_text = exec_pptx_inspect(
            &state,
            &dir,
            &serde_json::json!({ "relPath": "deck.pptx", "scope": "layout_catalog" }),
        )
        .unwrap();
        let catalog: serde_json::Value = serde_json::from_str(&catalog_text).unwrap();
        let layouts = catalog["masters"][0]["layouts"].as_array().unwrap();
        assert!(!layouts.is_empty());
        assert!(layouts[0]["layoutPart"].as_str().is_some_and(|v| v.contains("slideLayout")));

        let all = exec_pptx_op_catalog(&serde_json::json!({ "category": "all" })).unwrap();
        let all_json: serde_json::Value = serde_json::from_str(&all).unwrap();
        assert_eq!(all_json["count"], serde_json::json!(43));
        assert!(!all.contains("import_slide_from_bytes"));
        let table_ops = exec_pptx_op_catalog(&serde_json::json!({ "category": "table" })).unwrap();
        let table_json: serde_json::Value = serde_json::from_str(&table_ops).unwrap();
        assert_eq!(table_json["count"], serde_json::json!(10));
        assert!(exec_pptx_op_catalog(&serde_json::json!({ "category": "nope" })).is_err());

        let tiny = exec_pptx_inspect(
            &state,
            &dir,
            &serde_json::json!({ "relPath": "deck.pptx", "scope": "deck_overview", "budgetChars": 60 }),
        )
        .unwrap();
        let tiny_json: serde_json::Value = serde_json::from_str(&tiny).unwrap();
        assert_eq!(tiny_json["truncated"], serde_json::json!(true));

        route_pptx_agent_submit_batch(
            &req(
                "doc.pptx_agent_submit_batch",
                serde_json::json!({
                    "relPath": "deck.pptx",
                    "turnId": "turn-oob",
                    "requestKey": "call-oob",
                    "ops": [{"kind":"insert_textbox","slidePart":slide,"x":-200000,"y":100000,"cx":300000,"cy":200000,"text":"越界"}],
                }),
            ),
            &state,
        )
        .unwrap();
        let report = with_pptx_session(&state, "deck.pptx", |session| {
            inspect_pptx_session_diagnostics(session, &[])
        })
        .unwrap();
        assert!(report.error_count >= 1);
        assert!(slide_ops_needs_self_heal(&report));
    }

}
