//! Agent 会话与回合历史的 command 路由适配。

use crate::ipc::{CommandRequest, IpcError};
use crate::{active_ws, ag, lock_db, str_param, ws_json, AppState};

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-020
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=ActiveWorkspaceIdentity | out=PersistedAgentSessionSummaries | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_list_agent_sessions(state: &AppState) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let sessions = ag::history::list_sessions(&conn, &ws.workspace_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    ws_json(&sessions)
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-021
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=AgentSessionMetadataCommand | out=PersistedAgentSessionMetadata | does_not=validateBusinessPayloadOrExecuteTurnOrWriteWorkspace | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_save_agent_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let input = ag::history::AgentSessionInput {
        session_id: str_param(request, "sessionId", "AG_SESSION_ID_REQUIRED")?,
        title: request
            .params
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("新对话")
            .to_string(),
        mode: request
            .params
            .get("mode")
            .and_then(|v| v.as_str())
            .unwrap_or("edit")
            .to_string(),
        archived: request
            .params
            .get("archived")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        open_index: request
            .params
            .get("openIndex")
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
        is_active: request
            .params
            .get("isActive")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    };
    let conn = lock_db(state)?;
    ag::history::upsert_session(&conn, &ws.workspace_id, &input)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({ "ok": true }))
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-022
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=ExistingAgentTurnIdentityAndAgentTurnPayloadV2Projection | out=UpdatedAgentTurnDisplayCache | does_not=writeRuntimeStatusOrTurnEvent | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_save_agent_turn(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let session_id = str_param(request, "sessionId", "AG_SESSION_ID_REQUIRED")?;
    let turn_id = str_param(request, "turnId", "AG_TURN_ID_REQUIRED")?;
    let payload_value = request.params.get("payload").cloned().ok_or_else(|| {
        IpcError::new(
            "AG_TURN_PAYLOAD_REQUIRED",
            "缺少 payload 参数",
            false,
            false,
        )
    })?;
    let payload = serde_json::from_value::<ag::history::AgentTurnPayload>(payload_value)
        .map_err(|e| IpcError::new("AG_TURN_PAYLOAD_INVALID", &e.to_string(), false, false))?;
    let rel_path = request.params.get("relPath").and_then(|v| v.as_str());
    let conn = lock_db(state)?;
    ag::history::save_turn_projection(
        &conn,
        &ws.workspace_id,
        &session_id,
        &turn_id,
        rel_path,
        &payload,
    )
    .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({ "ok": true }))
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-023
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=AgentSessionIdentity | out=PersistedAgentTurnHistory | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_list_agent_turns(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let session_id = str_param(request, "sessionId", "AG_SESSION_ID_REQUIRED")?;
    let conn = lock_db(state)?;
    let turns = ag::history::list_turns(&conn, &ws.workspace_id, &session_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    ws_json(&turns)
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-047, BR-SYS-STATE-007-QUERY-AG-AG-TURN-047
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001, BR-SYS-STATE-007
 * term_ref: TERM-AG-001, TERM-AG-022
 * boundary: in=ActiveWorkspaceTurnIdAndOptionalAfterSeq | out=AscendingSafeAgTurnEventProjection | effect=IPC-ag.list_turn_events | does_not=returnInternalEventsOrCrossWorkspaceTurn | consumer=BR-AG-PERSIST-001,BR-SYS-STATE-007
 */
pub(crate) fn route_list_agent_turn_events(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let turn_id = str_param(request, "turnId", "AG_TURN_ID_REQUIRED")?;
    let after_seq = request
        .params
        .get("afterSeq")
        .and_then(|value| value.as_u64())
        .unwrap_or(0);
    let conn = lock_db(state)?;
    let events = ag::turn_events::list_safe_events(&conn, &ws.workspace_id, &turn_id, after_seq)
        .map_err(|error| {
            if matches!(error, rusqlite::Error::QueryReturnedNoRows) {
                IpcError::new(
                    "AG_TURN_NOT_FOUND",
                    "回合不存在或不属于当前 workspace",
                    false,
                    false,
                )
            } else {
                IpcError::new("AG_HISTORY_DB_ERROR", &error.to_string(), true, false)
            }
        })?;
    ws_json(&events)
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-API-AG-AG-TURN-025
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=ActiveWorkspaceId | out=UnresolvedCapabilityEffectBlockerList | effect=IPC-ag.list_unresolved_effects | does_not=writeAnyState | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_list_unresolved_effects(
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let conn = lock_db(state)?;
    let blockers = ag::capability_runtime::list_unresolved_effects(&conn, &ws.workspace_id)
        .map_err(|error| IpcError::new("AG_HISTORY_DB_ERROR", &error.to_string(), true, false))?;
    ws_json(&blockers)
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-026
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=ActiveWorkspaceIdAndHumanVerifiedBlockers | out=AcknowledgedEffectCount | effect=IPC-ag.acknowledge_effects | does_not=replayOrModifyWorkspaceResources | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_acknowledge_effects(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let keys: Option<Vec<(String, String, String)>> = request
        .params
        .get("keys")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|k| {
                    Some((
                        k.get("sessionId")?.as_str()?.to_string(),
                        k.get("turnId")?.as_str()?.to_string(),
                        k.get("toolCallId")?.as_str()?.to_string(),
                    ))
                })
                .collect()
        });
    let count = ag::capability_runtime::acknowledge_unresolved_effects(
        state,
        &ws.workspace_id,
        keys.as_deref(),
    )?;
    Ok(serde_json::json!({ "acknowledged": count }))
}

/// AG-1.0-IMP-TASKRUN-UI-01：`ag.list_task_runs` —— 按会话列受限任务实例
/// （SM-AG-04 状态/步骤，updated_at 倒序；只读，不伪造进度，BR-SYS-STATE-008）。

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-024
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=AgentSessionDeletionIdentity | out=DeletedAgentSessionAndOwnedTurnHistory | does_not=deleteDiffArtifactsOrFilesOrOtherSessions | consumer=BR-AG-PERSIST-001
 */
pub(crate) fn route_delete_agent_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let session_id = str_param(request, "sessionId", "AG_SESSION_ID_REQUIRED")?;
    let mut conn = lock_db(state)?;
    let result = ag::history::delete_session(&mut conn, &ws.workspace_id, &session_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    ws_json(&result)
}

// ── AG-SESSION-UX-FORK-01 · 手动压缩与会话分支（dispatch CommandRegistry 常规 RPC） ──────────────

fn session_has_running_turn(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    session_id: &str,
) -> Result<bool, IpcError> {
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM agent_turns WHERE workspace_id=?1 AND session_id=?2 AND status='draft'",
            rusqlite::params![workspace_id, session_id],
            |row| row.get(0),
        )
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    Ok(count > 0)
}

fn latest_turn_id(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    session_id: &str,
) -> Result<Option<String>, IpcError> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT turn_id FROM agent_turns WHERE workspace_id=?1 AND session_id=?2 ORDER BY created_at DESC, turn_id DESC LIMIT 1",
        rusqlite::params![workspace_id, session_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))
}

/// 确定性 6 段摘要（手动压缩在 dispatch 同步语义内不发起 LLM 调用）：
/// 只从已持久化回合、计划步骤与 Diff 事实派生，绝不编造未读取内容。
fn deterministic_summary(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    session_id: &str,
    turns: &[ag::history::AgentTurnRecord],
) -> Result<String, IpcError> {
    let mut goals: Vec<String> = Vec::new();
    let mut docs: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let mut completed = 0usize;
    for turn in turns {
        if let Some(rel) = turn.rel_path.as_ref() {
            docs.insert(rel.clone());
        }
        if turn.status == "completed" {
            completed += 1;
        }
        let user = turn.payload.user_message.content.as_str();
        if !user.trim().is_empty() && goals.len() < 3 {
            goals.push(user.chars().take(160).collect::<String>());
        }
    }
    let pending_steps: Vec<String> = conn
        .query_row(
            "SELECT plan_id FROM task_plans WHERE task_run_id IN \
             (SELECT task_run_id FROM task_runs WHERE workspace_id=?1 AND session_id=?2) \
             ORDER BY updated_at DESC LIMIT 1",
            rusqlite::params![workspace_id, session_id],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .map(|plan_id| {
            let mut stmt = conn
                .prepare("SELECT seq,label,status FROM task_plan_steps WHERE plan_id=?1 AND status!='completed' ORDER BY seq ASC")
                .ok();
            match stmt.as_mut() {
                Some(stmt) => stmt
                    .query_map(rusqlite::params![plan_id], |row| {
                        Ok(format!(
                            "{}. {} [{}]",
                            row.get::<_, i64>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?
                        ))
                    })
                    .map(|rows| rows.flatten().collect())
                    .unwrap_or_default(),
                None => Vec::new(),
            }
        })
        .unwrap_or_default();
    let accepted_diffs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_diffs WHERE workspace_id=?1 AND chat_session_id=?2 AND status IN ('pending','accepted')",
            rusqlite::params![workspace_id, session_id],
            |row| row.get(0),
        )
        .unwrap_or(0);
    Ok(format!(
        "## 1. 写作目标与风格约束\n{}\n\n## 2. 涉及文档与结构大纲\n{}\n\n## 3. 已完成修改与 DiffCard\n已完成回合 {} 个；待裁决/已接受卡片 {} 张。\n\n## 4. 禁止项与用户否决\n（以用户历史显式指令为准，本摘要不新增禁止项）\n\n## 5. 待办段落与下一步\n{}\n\n## 6. 关键术语与数据口径\n（沿用此前已确认的文档内术语口径）",
        if goals.is_empty() { "（未记录显式目标）".to_string() } else { goals.join("\n---\n") },
        if docs.is_empty() { "（无关联文档）".to_string() } else { docs.into_iter().collect::<Vec<_>>().join("\n") },
        completed,
        accepted_diffs,
        if pending_steps.is_empty() { "（无未完成计划步骤）".to_string() } else { pending_steps.join("\n") },
    ))
}

fn session_row(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    session_id: &str,
) -> Result<Option<(String, String, i64)>, IpcError> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT title, mode, open_index FROM agent_sessions WHERE workspace_id=?1 AND session_id=?2",
        rusqlite::params![workspace_id, session_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()
    .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-041
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=SessionIdAndOptionalModel | out=ManualCheckpointAndTokenDelta | effect=fs_write | does_not=clearUiMessagesOrCallLlmInDispatch | consumer=BR-AG-PERSIST-001
 */
/// `ag.compact_session`：用户手动「整理压缩」。校验无运行中回合后，把检查点之后未压缩回合
/// 折叠为确定性 6 段摘要并落库；UI 消息流完全保留（只影响 Model View）。
pub(crate) fn route_compact_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let session_id = str_param(request, "sessionId", "AG_SESSION_ID_REQUIRED")?;
    let conn = lock_db(state)?;
    if session_has_running_turn(&conn, &ws.workspace_id, &session_id)? {
        return Err(IpcError::new(
            "AG_SESSION_BUSY",
            "会话仍有运行中的回合，请等待其结束后再整理压缩",
            true,
            false,
        ));
    }
    let checkpoint = ag::history::load_session_checkpoint(&conn, &ws.workspace_id, &session_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    let turns = ag::history::list_turns(&conn, &ws.workspace_id, &session_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    let covered = checkpoint
        .as_ref()
        .and_then(|c| c.covered_through_turn_id.as_deref());
    let covered_index = covered.and_then(|covered| {
        turns
            .iter()
            .rposition(|turn| turn.turn_id.as_str() == covered)
    });
    let pending: Vec<&ag::history::AgentTurnRecord> = match covered_index {
        Some(index) => turns.iter().skip(index + 1).collect(),
        None => turns.iter().collect(),
    };
    if pending.is_empty() {
        return Ok(serde_json::json!({
            "checkpoint": checkpoint,
            "beforeTokens": 0,
            "afterTokens": 0,
            "compactionCount": checkpoint.as_ref().map(|c| c.compaction_count).unwrap_or(0),
        }));
    }
    let pending_owned: Vec<ag::history::AgentTurnRecord> =
        pending.into_iter().cloned().collect();
    let summary = deterministic_summary(&conn, &ws.workspace_id, &session_id, &pending_owned)?;
    let before_chars: usize = pending_owned
        .iter()
        .map(|turn| {
            turn.payload.user_message.content.chars().count()
                + turn
                    .payload
                    .assistant_message
                    .as_ref()
                    .map(|m| m.content.chars().count())
                    .unwrap_or(0)
        })
        .sum();
    let compaction_count = checkpoint.as_ref().map(|c| c.compaction_count).unwrap_or(0) + 1;
    let record = ag::history::AgentSessionCheckpointRecord {
        session_id: session_id.clone(),
        workspace_id: ws.workspace_id.clone(),
        summary_md: summary.clone(),
        pinned_state_json: checkpoint
            .as_ref()
            .map(|c| c.pinned_state_json.clone())
            .unwrap_or_else(|| "{}".to_string()),
        covered_through_turn_id: latest_turn_id(&conn, &ws.workspace_id, &session_id)?,
        observed_tokens_per_kchars: checkpoint.as_ref().and_then(|c| c.observed_tokens_per_kchars),
        compaction_count,
        updated_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0),
    };
    ag::history::upsert_session_checkpoint(&conn, &record)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({
        "checkpoint": record,
        "beforeTokens": before_chars / 4,
        "afterTokens": summary.chars().count() / 4,
        "compactionCount": compaction_count,
    }))
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-049
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=SourceSessionIdAndOptionalTitle | out=NewForkedSessionWithCheckpoint | effect=fs_write | does_not=mutateOrArchiveSourceSession | consumer=BR-AG-PERSIST-001
 */
/// `ag.fork_session`：基于来源会话最新检查点创建新分支；**原会话不做任何修改**（不归档、不改标题、不改更新时间）。
pub(crate) fn route_fork_session(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(state)?;
    let source_id = str_param(request, "sourceSessionId", "AG_SESSION_ID_REQUIRED")?;
    let conn = lock_db(state)?;
    let Some((source_title, mode, source_open_index)) =
        session_row(&conn, &ws.workspace_id, &source_id)?
    else {
        return Err(IpcError::new(
            "AG_SESSION_NOT_FOUND",
            "来源会话不存在或不属于当前工作区",
            false,
            false,
        ));
    };
    let forked_from_turn_id = latest_turn_id(&conn, &ws.workspace_id, &source_id)?;
    let checkpoint = ag::history::load_session_checkpoint(&conn, &ws.workspace_id, &source_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    let summary = match checkpoint.as_ref() {
        Some(cp) => cp.summary_md.clone(),
        None => {
            let turns = ag::history::list_turns(&conn, &ws.workspace_id, &source_id)
                .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
            deterministic_summary(&conn, &ws.workspace_id, &source_id, &turns)?
        }
    };
    let title = request
        .params
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| format!("{source_title} · 分支"));
    let new_id = format!("sess-{}", uuid::Uuid::new_v4().simple());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let open_index = source_open_index + 1;
    conn.execute(
        "INSERT INTO agent_sessions \
           (session_id, workspace_id, title, mode, archived, open_index, is_active, created_at, updated_at, last_active_at, parent_session_id, forked_from_turn_id) \
         VALUES (?1, ?2, ?3, ?4, 0, ?5, 0, ?6, ?6, NULL, ?7, ?8)",
        rusqlite::params![
            new_id,
            ws.workspace_id,
            title,
            mode,
            open_index,
            now,
            source_id,
            forked_from_turn_id
        ],
    )
    .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    let record = ag::history::AgentSessionCheckpointRecord {
        session_id: new_id.clone(),
        workspace_id: ws.workspace_id.clone(),
        summary_md: summary.clone(),
        pinned_state_json: checkpoint
            .as_ref()
            .map(|c| c.pinned_state_json.clone())
            .unwrap_or_else(|| "{}".to_string()),
        covered_through_turn_id: forked_from_turn_id.clone(),
        observed_tokens_per_kchars: checkpoint.as_ref().and_then(|c| c.observed_tokens_per_kchars),
        compaction_count: checkpoint.as_ref().map(|c| c.compaction_count).unwrap_or(1),
        updated_at: now,
    };
    ag::history::upsert_session_checkpoint(&conn, &record)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    Ok(serde_json::json!({
        "session": {
            "sessionId": new_id,
            "workspaceId": ws.workspace_id,
            "title": title,
            "mode": mode,
            "archived": false,
            "openIndex": open_index,
            "isActive": false,
            "createdAt": now,
            "updatedAt": now,
            "parentSessionId": source_id,
            "forkedFromTurnId": forked_from_turn_id,
        },
        "summaryPreview": summary.chars().take(280).collect::<String>(),
        "sourceSessionId": source_id,
    }))
}
