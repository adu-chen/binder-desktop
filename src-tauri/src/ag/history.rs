//! PI-AG-12 · 代理编辑历史持久化 · AG-TURN / BR-AG-PERSIST-001
//!
//! 会话标签元数据全恢复；回合内容按 session 懒加载；工具卡只存只读摘要；DiffCard 只存引用。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::{SystemTime, UNIX_EPOCH};

pub const HISTORY_SOFT_LIMIT_BYTES: i64 = 200 * 1024 * 1024;

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSessionRecord {
    pub session_id: String,
    pub workspace_id: String,
    pub title: String,
    pub mode: String,
    pub archived: bool,
    pub open_index: i64,
    pub is_active: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_active_at: Option<i64>,
    /// Session Fork 谱系（v31）：来源会话 id；旧记录为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_session_id: Option<String>,
    /// Session Fork 谱系（v31）：分支锚定的来源回合 id；旧记录为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forked_from_turn_id: Option<String>,
}

/// 单会话滚动压缩检查点（`A-SYS-I-P-01 §3/§4` · `agent_session_checkpoints` v31）。
/// 与 AST 长期记忆完全解耦：只承载本会话的 L2 摘要、宿主权威运行态与实测 token 密度。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionCheckpointRecord {
    pub session_id: String,
    pub workspace_id: String,
    pub summary_md: String,
    /// `PinnedRuntimeState` 的 JSON 字符串（`{}` 表示无固定态）。
    pub pinned_state_json: String,
    /// 已被摘要覆盖的最后一个回合 id；None 表示尚无轮次被覆盖。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub covered_through_turn_id: Option<String>,
    /// TokenMeter 实测密度（tokens / 千字符）；None 表示尚未观测到真实用量。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observed_tokens_per_kchars: Option<u32>,
    pub compaction_count: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AgentSessionInput {
    pub session_id: String,
    pub title: String,
    pub mode: String,
    pub archived: bool,
    pub open_index: i64,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedChatMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streaming: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<bool>,
    /// 回合内消息片段（TERM-AG-011 · BR-AG-UI-001）：additive，旧记录缺省 → None（前端降级沉底）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub segments: Option<Vec<TurnSegment>>,
    /// 多模态暂存附件轻量句柄列表（BR-REF-DATA-005 / TERM-REF-006）：additive，重启恢复已发送消息附件展示。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attachments: Option<Vec<crate::types::StagedAttachmentRef>>,
    /// 回合终态真实 Token 用量统计（Wave 3 F4 · BR-AG-PERSIST-001）：additive，重启后页脚稳定恢复 `↑xxxk ↓xxk`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<Value>,
    /// 助手消息开始时间戳（ms，Wave 3 F4 · BR-AG-PERSIST-001）：additive。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    /// 助手消息结束时间戳（ms，Wave 3 F4 · BR-AG-PERSIST-001）：additive。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<i64>,
    /// 是否为内部续跑片段消息（Wave 3 F4 · BR-AG-PERSIST-001）：additive。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub internal_continuation: Option<bool>,
}

/// 回合内消息片段（TERM-AG-011）：text=流式累积正文 / tool=引用 ToolCall 摘要 / diff=引用 DiffRef /
/// decision=用户决策回执（确认/取消与用户实际选择，只作展示缓存）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TurnSegment {
    Text {
        text: String,
    },
    Tool {
        #[serde(rename = "toolCallId")]
        tool_call_id: String,
    },
    Diff {
        #[serde(rename = "diffId")]
        diff_id: String,
    },
    /// 用户决策回执（AG-DECISION-RECEIPT-01）：确认/取消与用户实际选择；只作展示缓存，不进入 prompt。
    Decision {
        #[serde(rename = "requestId")]
        request_id: String,
        outcome: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        question: Option<String>,
        #[serde(default, rename = "selectedLabel", skip_serializing_if = "Option::is_none")]
        selected_label: Option<String>,
        #[serde(default, rename = "freeformText", skip_serializing_if = "Option::is_none")]
        freeform_text: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        summary: Option<String>,
        #[serde(default, rename = "decisionKind", skip_serializing_if = "Option::is_none")]
        decision_kind: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSummary {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result_summary: Option<String>,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor_message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffRef {
    pub diff_id: String,
    pub rel_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor_message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TurnFailure {
    pub code: String,
    pub message: String,
    pub retriable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diagnostic: Option<crate::ipc::AgentFailureDiagnostic>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTurnPayload {
    pub version: i64,
    /// 展示缓存已归约到的最后一个安全 TurnEvent seq；旧 V1 记录缺省为 0。
    #[serde(default)]
    pub last_event_seq: u64,
    pub user_message: PersistedChatMessage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assistant_message: Option<PersistedChatMessage>,
    pub tool_summaries: Vec<ToolSummary>,
    pub diff_refs: Vec<DiffRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<TurnFailure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub incomplete_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentTurnRecord {
    /// Display provenance only, derived from runtime events; never execution authority.
    pub internal_continuation: bool,
    pub task_run_id: Option<String>,
    pub restart_interrupted: bool,
    pub execution_facts: Vec<crate::types::CapabilityExecutionFactV1>,
    pub turn_id: String,
    pub session_id: String,
    pub workspace_id: String,
    pub rel_path: Option<String>,
    pub status: String,
    pub payload: AgentTurnPayload,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentSessionsResponse {
    pub sessions: Vec<AgentSessionRecord>,
    pub active_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentSessionDeleteResult {
    pub deleted_sessions: usize,
    pub deleted_turns: usize,
    pub deleted_payloads: usize,
    pub deleted_events: usize,
}

pub fn is_valid_status(status: &str) -> bool {
    matches!(
        status,
        "completed" | "error" | "cancelled" | "gate_rejected" | "draft"
    )
}

fn normalize_mode(mode: &str) -> &str {
    if mode == "build" {
        "build"
    } else {
        "edit"
    }
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-030
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-009
 * boundary: in=AgentSessionMetadata | out=persistedAgentSession(localWorkspaceScoped) | does_not=deleteTurnsOrDiffsOrTouchOtherWorkspace | consumer=BR-AG-PERSIST-001
 */
/// 持久化代理编辑会话标签元数据：标题、模式、归档、打开顺序与激活态可重启恢复。
pub fn upsert_session(
    conn: &Connection,
    workspace_id: &str,
    input: &AgentSessionInput,
) -> rusqlite::Result<()> {
    let now = now_millis();
    if input.is_active {
        conn.execute(
            "UPDATE agent_sessions SET is_active = 0 WHERE workspace_id = ?1",
            [workspace_id],
        )?;
    }
    conn.execute(
        "INSERT INTO agent_sessions \
         (session_id, workspace_id, title, mode, archived, open_index, is_active, created_at, updated_at, last_active_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9) \
         ON CONFLICT(session_id) DO UPDATE SET \
           title=excluded.title, mode=excluded.mode, archived=excluded.archived, open_index=excluded.open_index, \
           is_active=excluded.is_active, updated_at=excluded.updated_at, last_active_at=excluded.last_active_at",
        params![
            &input.session_id,
            workspace_id,
            &input.title,
            normalize_mode(&input.mode),
            input.archived as i64,
            input.open_index,
            input.is_active as i64,
            now,
            if input.is_active { Some(now) } else { None },
        ],
    )?;
    Ok(())
}

pub fn ensure_session(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    title: &str,
    mode: &str,
    open_index: i64,
    is_active: bool,
) -> rusqlite::Result<()> {
    upsert_session(
        conn,
        workspace_id,
        &AgentSessionInput {
            session_id: session_id.to_string(),
            title: title.to_string(),
            mode: mode.to_string(),
            archived: false,
            open_index,
            is_active,
        },
    )
}

pub fn ensure_session_exists(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<()> {
    let now = now_millis();
    conn.execute(
        "INSERT OR IGNORE INTO agent_sessions \
         (session_id, workspace_id, title, mode, archived, open_index, is_active, created_at, updated_at, last_active_at) \
         VALUES (?1, ?2, '新对话', 'edit', 0, 0, 1, ?3, ?3, ?3)",
        params![session_id, workspace_id, now],
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-002
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-009
 * boundary: in=workspaceId | out=agentSessionsMetadata(allTagsRecoverable) | consumer=BR-AG-PERSIST-001
 */
/// 列出当前 workspace 的全部代理编辑会话标签元数据，不加载回合 payload。
pub fn list_sessions(
    conn: &Connection,
    workspace_id: &str,
) -> rusqlite::Result<AgentSessionsResponse> {
    let mut stmt = conn.prepare(
        "SELECT session_id, workspace_id, title, mode, archived, open_index, is_active, created_at, updated_at, last_active_at, parent_session_id, forked_from_turn_id \
         FROM agent_sessions WHERE workspace_id = ?1 ORDER BY open_index ASC, created_at ASC",
    )?;
    let rows = stmt.query_map([workspace_id], |r| {
        Ok(AgentSessionRecord {
            session_id: r.get(0)?,
            workspace_id: r.get(1)?,
            title: r.get(2)?,
            mode: r.get(3)?,
            archived: r.get::<_, i64>(4)? != 0,
            open_index: r.get(5)?,
            is_active: r.get::<_, i64>(6)? != 0,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
            last_active_at: r.get(9)?,
            parent_session_id: r.get(10)?,
            forked_from_turn_id: r.get(11)?,
        })
    })?;
    let sessions: Vec<AgentSessionRecord> = rows.collect::<rusqlite::Result<_>>()?;
    let active_session_id = sessions
        .iter()
        .find(|s| s.is_active)
        .map(|s| s.session_id.clone())
        .or_else(|| {
            sessions
                .iter()
                .find(|s| !s.archived)
                .map(|s| s.session_id.clone())
        })
        .or_else(|| sessions.first().map(|s| s.session_id.clone()));
    Ok(AgentSessionsResponse {
        sessions,
        active_session_id,
    })
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-003
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001, TERM-AG-009
 * boundary: in=AgentTurnPayloadAndStatus | out=persistedAgentTurn(fullStatusRecoverable) | does_not=mutateSessionMetadataOrDiffsOrOtherTurns
 */
/// 写入或更新代理回合历史。payload 只保存消息、工具摘要与 Diff 引用，不保存 diff 快照。
pub fn save_turn(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
    rel_path: Option<&str>,
    status: &str,
    payload: &AgentTurnPayload,
) -> rusqlite::Result<()> {
    if !is_valid_status(status) {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "invalid agent turn status: {status}"
        )));
    }
    let now = now_millis();
    let payload_ref = format!("agp-{turn_id}");
    let payload_json = serde_json::to_string(payload)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let payload_size = payload_json.len() as i64;
    conn.execute(
        "INSERT INTO agent_turn_payloads (payload_ref, workspace_id, payload_json, payload_size, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5) \
         ON CONFLICT(payload_ref) DO UPDATE SET payload_json=excluded.payload_json, payload_size=excluded.payload_size",
        params![payload_ref, workspace_id, payload_json, payload_size, now],
    )?;
    let existing_created_at = conn
        .query_row(
            "SELECT created_at FROM agent_turns WHERE turn_id = ?1",
            [turn_id],
            |r| r.get::<_, i64>(0),
        )
        .optional()?;
    conn.execute(
        "INSERT INTO agent_turns (turn_id, workspace_id, rel_path, payload_ref, created_at, session_id, status, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
         ON CONFLICT(turn_id) DO UPDATE SET rel_path=excluded.rel_path, payload_ref=excluded.payload_ref, \
           session_id=excluded.session_id, status=excluded.status, updated_at=excluded.updated_at",
        params![
            turn_id,
            workspace_id,
            rel_path,
            payload_ref,
            existing_created_at.unwrap_or(now),
            session_id,
            status,
            now,
        ],
    )?;
    soft_archive_over_limit(conn, workspace_id, HISTORY_SOFT_LIMIT_BYTES)?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-GUARD-AG-AG-TURN-048, BR-SYS-STATE-007-GUARD-AG-AG-TURN-048
 * type:     GUARD
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001, BR-SYS-STATE-007
 * term_ref: TERM-AG-001, TERM-AG-009, TERM-AG-022
 * boundary: in=SameIdentityAgentTurnResumeRequest | out=ExistingDraftAgentTurnOrStableRejection | does_not=overwritePayloadStatusEventCursorOrCreateReplacementTurn | consumer=BR-AG-PERSIST-001,BR-SYS-STATE-007
 */
pub fn ensure_turn_resumable(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
) -> rusqlite::Result<()> {
    let status = conn
        .query_row(
            "SELECT status FROM agent_turns \
             WHERE turn_id=?1 AND workspace_id=?2 AND session_id=?3",
            params![turn_id, workspace_id, session_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    if status != "draft" {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "agent turn is not resumable: {status}"
        )));
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-046
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001, TERM-AG-009, TERM-AG-022
 * boundary: in=ExistingAgentTurnIdentityAndAgentTurnPayloadV2Projection | out=UpdatedRecoverableDisplayCacheAtCommittedEventSeq | does_not=createAgentTurnOverwriteRuntimeStatusEventOrderToolResultDecisionOrDiffFact | consumer=BR-AG-PERSIST-001
 */
pub fn save_turn_projection(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
    rel_path: Option<&str>,
    payload: &AgentTurnPayload,
) -> rusqlite::Result<()> {
    if payload.version != 2 {
        return Err(rusqlite::Error::InvalidParameterName(
            "AgentTurnPayload projection writes require version=2".to_string(),
        ));
    }
    let payload_ref = conn
        .query_row(
            "SELECT payload_ref FROM agent_turns \
             WHERE turn_id = ?1 AND workspace_id = ?2 AND session_id = ?3",
            params![turn_id, workspace_id, session_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    let committed_event_seq = conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM agent_turn_events WHERE turn_id = ?1",
        [turn_id],
        |row| row.get::<_, u64>(0),
    )?;
    if payload.last_event_seq > committed_event_seq {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "lastEventSeq {} exceeds committed seq {committed_event_seq}",
            payload.last_event_seq
        )));
    }
    let now = now_millis();
    let payload_json = serde_json::to_string(payload)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    conn.execute(
        "UPDATE agent_turn_payloads \
         SET payload_json = ?2, payload_size = ?3 \
         WHERE payload_ref = ?1 AND workspace_id = ?4",
        params![
            payload_ref,
            payload_json,
            payload_json.len() as i64,
            workspace_id
        ],
    )?;
    conn.execute(
        "UPDATE agent_turns SET rel_path = ?2, updated_at = ?3 \
         WHERE turn_id = ?1 AND workspace_id = ?4 AND session_id = ?5",
        params![turn_id, rel_path, now, workspace_id, session_id],
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-003
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001, TERM-AG-009
 * boundary: in=sessionId | out=agentTurns(lazyHydratedInOrder) | consumer=BR-AG-PERSIST-001
 */
/// 懒加载指定代理编辑会话的回合历史；只返回当前 workspace + session_id 匹配的记录。
pub fn list_turns(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<AgentTurnRecord>> {
    // M1 消除 N+1：一次查询当前工作区执行事实并按 turn_id 归组，避免每条回合重复扫描全库。
    let mut facts_by_turn: std::collections::HashMap<String, Vec<crate::types::CapabilityExecutionFactV1>> =
        std::collections::HashMap::new();
    for fact in super::capability_runtime::facts(conn, workspace_id, None)? {
        if fact.identity.session_id == session_id {
            facts_by_turn
                .entry(fact.identity.turn_id.clone())
                .or_default()
                .push(fact);
        }
    }
    let mut stmt = conn.prepare(
        "SELECT t.turn_id, t.session_id, t.workspace_id, t.rel_path, t.status, p.payload_json, t.created_at, t.updated_at, \
         EXISTS(SELECT 1 FROM agent_turn_events e WHERE e.workspace_id=t.workspace_id AND e.session_id=t.session_id AND e.turn_id=t.turn_id \
           AND e.kind='turn_started' AND json_type(e.payload_json,'$.previewContinuationDiffId')='text'), \
         t.task_run_id, \
         (t.status = 'draft' AND ( \
           EXISTS(SELECT 1 FROM agent_turn_events e WHERE e.workspace_id=t.workspace_id AND e.session_id=t.session_id AND e.turn_id=t.turn_id \
             AND e.kind='turn_restart_interrupted') \
           OR EXISTS(SELECT 1 FROM task_runs r WHERE r.task_run_id=t.task_run_id AND r.status='interrupted') \
         )) \
         FROM agent_turns t JOIN agent_turn_payloads p ON p.payload_ref = t.payload_ref \
         WHERE t.workspace_id = ?1 AND t.session_id = ?2 ORDER BY t.created_at ASC",
    )?;
    let rows = stmt.query_map(params![workspace_id, session_id], |r| {
        let turn_id: String = r.get(0)?;
        let payload_json: String = r.get(5)?;
        let payload = serde_json::from_str::<AgentTurnPayload>(&payload_json).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
        })?;
        Ok(AgentTurnRecord {
            internal_continuation: r.get(8)?,
            task_run_id: r.get(9)?,
            restart_interrupted: r.get(10)?,
            execution_facts: facts_by_turn.remove(&turn_id).unwrap_or_default(),
            turn_id,
            session_id: r.get(1)?,
            workspace_id: r.get(2)?,
            rel_path: r.get(3)?,
            status: r.get(4)?,
            payload,
            created_at: r.get(6)?,
            updated_at: r.get(7)?,
        })
    })?;
    rows.collect()
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-031
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001, TERM-AG-009
 * boundary: in=agentSessionDeleteRequest | out=agentSessionHistoryDeleted(deDiffsPreserved) | does_not=deleteDiffArtifactsOrFilesOrOtherSessions | consumer=BR-AG-PERSIST-001
 */
/// 删除当前 workspace 内指定代理编辑会话及其回合历史；不删除 DE pending_diffs / diff_payloads。
pub fn delete_session(
    conn: &mut Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<AgentSessionDeleteResult> {
    let tx = conn.transaction()?;
    // AST 会话级临时约定随会话删除级联清理（零泄漏）。
    crate::ast::session::purge_session(&tx, workspace_id, session_id)?;
    let deleted_effect_facts =
        super::capability_runtime::delete_settled_session_facts(&tx, workspace_id, session_id)?;
    let deleted_events = tx.execute(
        "DELETE FROM agent_turn_events WHERE turn_id IN ( \
           SELECT turn_id FROM agent_turns WHERE workspace_id = ?1 AND session_id = ?2 \
         )",
        params![workspace_id, session_id],
    )?;
    let deleted_payloads = tx.execute(
        "DELETE FROM agent_turn_payloads WHERE workspace_id = ?1 AND payload_ref IN ( \
           SELECT payload_ref FROM agent_turns WHERE workspace_id = ?1 AND session_id = ?2 \
         )",
        params![workspace_id, session_id],
    )?;
    let deleted_turns = tx.execute(
        "DELETE FROM agent_turns WHERE workspace_id = ?1 AND session_id = ?2",
        params![workspace_id, session_id],
    )?;
    // 级联清理检查点，避免删除会话后留下孤儿检查点（后续同 id 会话被旧摘要污染）。
    let deleted_checkpoints = tx.execute(
        "DELETE FROM agent_session_checkpoints WHERE workspace_id = ?1 AND session_id = ?2",
        params![workspace_id, session_id],
    )?;
    let deleted_sessions = tx.execute(
        "DELETE FROM agent_sessions WHERE workspace_id = ?1 AND session_id = ?2",
        params![workspace_id, session_id],
    )?;
    tx.commit()?;
    super::attachments::cleanup_session_attachments(workspace_id, session_id);
    let _ = deleted_checkpoints;
    Ok(AgentSessionDeleteResult {
        deleted_sessions,
        deleted_turns,
        deleted_payloads: deleted_payloads + deleted_effect_facts,
        deleted_events,
    })
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-QUERY-AG-AG-TURN-005
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001
 * boundary: in=WorkspaceAndSessionId | out=OptionalSessionCheckpointRecord | effect=fs_read_only | does_not=readAstMemoryTables | consumer=BR-AG-PERSIST-001
 */
/// 读取会话最新滚动压缩检查点（无限会话热重载 / 手动压缩 / Session Fork 共用）。
pub fn load_session_checkpoint(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<AgentSessionCheckpointRecord>> {
    conn.query_row(
        "SELECT session_id, workspace_id, summary_md, pinned_state_json, covered_through_turn_id, \
                observed_tokens_per_kchars, compaction_count, updated_at \
         FROM agent_session_checkpoints WHERE workspace_id = ?1 AND session_id = ?2",
        params![workspace_id, session_id],
        |r| {
            Ok(AgentSessionCheckpointRecord {
                session_id: r.get(0)?,
                workspace_id: r.get(1)?,
                summary_md: r.get(2)?,
                pinned_state_json: r.get(3)?,
                covered_through_turn_id: r.get(4)?,
                observed_tokens_per_kchars: r
                    .get::<_, Option<i64>>(5)?
                    .and_then(|value| u32::try_from(value).ok()),
                compaction_count: r.get(6)?,
                updated_at: r.get(7)?,
            })
        },
    )
    .optional()
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-007
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001
 * boundary: in=AgentSessionCheckpointRecord | out=PersistedCheckpointRow | effect=fs_write | does_not=writeAstMemoryTablesOrArchiveSessions | consumer=BR-AG-PERSIST-001
 */
/// 写入/覆盖会话检查点（`session_id` 主键幂等）；密度缺省时保留旧实测值，避免摘要写入清空密度先验。
pub fn upsert_session_checkpoint(
    conn: &Connection,
    record: &AgentSessionCheckpointRecord,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO agent_session_checkpoints \
           (session_id, workspace_id, summary_md, pinned_state_json, covered_through_turn_id, \
            observed_tokens_per_kchars, compaction_count, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
         ON CONFLICT(session_id) DO UPDATE SET \
           workspace_id = excluded.workspace_id, \
           summary_md = excluded.summary_md, \
           pinned_state_json = excluded.pinned_state_json, \
           covered_through_turn_id = excluded.covered_through_turn_id, \
           observed_tokens_per_kchars = COALESCE( \
             excluded.observed_tokens_per_kchars, agent_session_checkpoints.observed_tokens_per_kchars), \
           compaction_count = excluded.compaction_count, \
           updated_at = excluded.updated_at",
        params![
            record.session_id,
            record.workspace_id,
            record.summary_md,
            record.pinned_state_json,
            record.covered_through_turn_id,
            record.observed_tokens_per_kchars.map(i64::from),
            record.compaction_count,
            record.updated_at,
        ],
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-008
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * term_ref: TERM-AG-001
 * boundary: in=WorkspaceSessionIdAndMeasuredTokenDensity | out=UpdatedCheckpointRowCount | effect=fs_write | does_not=insertCheckpointWithoutSummary | consumer=BR-AG-PERSIST-001
 */
/// 回写 TokenMeter 实测密度（仅更新已存在的检查点行；无检查点时不插空摘要，避免污染）。
pub fn update_session_token_density(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    density: usize,
) -> rusqlite::Result<usize> {
    conn.execute(
        "UPDATE agent_session_checkpoints \
         SET observed_tokens_per_kchars = ?3, updated_at = ?4 \
         WHERE workspace_id = ?1 AND session_id = ?2",
        params![workspace_id, session_id, density as i64, now_millis()],
    )
}

pub fn soft_archive_over_limit(
    conn: &Connection,
    workspace_id: &str,
    limit_bytes: i64,
) -> rusqlite::Result<()> {
    let total: i64 = conn.query_row(
        "SELECT COALESCE(SUM(payload_size), 0) FROM agent_turn_payloads WHERE workspace_id = ?1",
        [workspace_id],
        |r| r.get(0),
    )?;
    if total <= limit_bytes {
        return Ok(());
    }
    conn.execute(
        "UPDATE agent_sessions SET archived = 1, updated_at = ?2 \
         WHERE workspace_id = ?1 AND is_active = 0 AND archived = 0 AND session_id IN ( \
           SELECT session_id FROM agent_sessions WHERE workspace_id = ?1 AND is_active = 0 AND archived = 0 \
           ORDER BY COALESCE(last_active_at, created_at) ASC LIMIT 1 \
         )",
        params![workspace_id, now_millis()],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1','/w',1,0)",
            [],
        )
        .unwrap();
        conn
    }

    fn payload(text: &str) -> AgentTurnPayload {
        AgentTurnPayload {
            version: 1,
            last_event_seq: 0,
            user_message: PersistedChatMessage {
                id: "u1".into(),
                role: "user".into(),
                content: text.into(),
                parts: None,
                streaming: None,
                error: None,
                segments: None,
                attachments: None,
                usage: None,
                started_at: None,
                completed_at: None,
                internal_continuation: None,
            },
            assistant_message: Some(PersistedChatMessage {
                id: "a1".into(),
                role: "assistant".into(),
                content: "ok".into(),
                parts: None,
                streaming: Some(false),
                error: None,
                segments: None,
                attachments: None,
                usage: None,
                started_at: None,
                completed_at: None,
                internal_continuation: None,
            }),
            tool_summaries: vec![ToolSummary {
                id: "tc1".into(),
                name: "read_doc".into(),
                input_summary: Some("a.md".into()),
                result_summary: Some("done".into()),
                state: "done".into(),
                anchor_message_id: Some("a1".into()),
            }],
            diff_refs: vec![DiffRef {
                diff_id: "d1".into(),
                rel_path: "a.md".into(),
                anchor_message_id: Some("a1".into()),
            }],
            failure: None,
            incomplete_reason: None,
        }
    }

    // covers: BR-AG-PERSIST-001
    // covers: BR-SYS-STATE-007, BR-SYS-STATE-008
    #[test]
    fn file_database_reopen_preserves_history_but_never_restores_execution_authority() {
        let path = std::env::temp_dir().join(format!(
            "binder-core-reopen-{}.sqlite",
            uuid::Uuid::new_v4()
        ));
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                if let Err(error) = std::fs::remove_file(&self.0) {
                    eprintln!("temporary recovery database cleanup failed: {error}");
                    if !std::thread::panicking() {
                        panic!("temporary recovery database cleanup failed");
                    }
                }
            }
        }
        let _cleanup = Cleanup(path.clone());
        let task_id;
        {
            let mut conn = Connection::open(&path).unwrap();
            db::migrate(&mut conn).unwrap();
            conn.execute("INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1','/w',1,0)", []).unwrap();
            ensure_session(&conn, "ws1", "s1", "历史", "edit", 0, true).unwrap();
            let mut snapshot = payload("original request");
            snapshot.tool_summaries.clear();
            snapshot.diff_refs.clear();
            save_turn(&conn, "ws1", "s1", "t1", None, "draft", &snapshot).unwrap();
            task_id = crate::ag::task::begin_turn(&conn, "ws1", "s1", None).unwrap();
            crate::ag::task::link_turn(&conn, "t1", &task_id).unwrap();
            crate::ag::task::propose_decision(
                &conn,
                &task_id,
                "manual_confirm",
                serde_json::json!({"summary":"等待"}),
            )
            .unwrap();
        }
        let mut reopened = Connection::open(&path).unwrap();
        db::migrate(&mut reopened).unwrap();
        assert_eq!(
            crate::ag::task::mark_all_stale_as_interrupted(&reopened).unwrap(),
            1
        );
        assert_eq!(
            crate::ag::task::mark_all_stale_as_interrupted(&reopened).unwrap(),
            0
        );
        assert_eq!(
            list_turns(&reopened, "ws1", "s1").unwrap()[0]
                .payload
                .user_message
                .content,
            "original request"
        );
        assert!(list_turns(&reopened, "ws1", "other-session")
            .unwrap()
            .is_empty());
        assert_eq!(
            crate::ag::task::load_task_run(&reopened, &task_id)
                .unwrap()
                .unwrap()
                .status,
            crate::ag::task::TaskRunStatus::Interrupted
        );
        let state = crate::AppState {
            db: std::sync::Arc::new(std::sync::Mutex::new(reopened)),
            registry: crate::build_registry(),
            assist_terminals: std::sync::Arc::new(std::sync::Mutex::new(
                std::collections::HashMap::new(),
            )),
            active_agent_turns: std::sync::Arc::new(std::sync::Mutex::new(
                std::collections::HashMap::new(),
            )),
        };
        assert!(
            matches!(crate::ag::turn_control::register_active_agent_turn(&state, "ws1", "s1", "t1", crate::ag::turn_control::AgentTurnResumeKind::Decision), Err(error) if error.code == "AG_TURN_NOT_AWAITING")
        );
        let (_lease, _, _, _, _) = crate::ag::turn_control::register_active_agent_turn(
            &state,
            "ws1",
            "s1",
            "new-turn",
            crate::ag::turn_control::AgentTurnResumeKind::New,
        )
        .unwrap();
        assert_eq!(
            crate::ag::task::load_task_run(&state.db.lock().unwrap(), &task_id)
                .unwrap()
                .unwrap()
                .status,
            crate::ag::task::TaskRunStatus::Interrupted
        );
    }

    // covers: BR-AG-PERSIST-001, BR-AG-UI-001
    #[test]
    fn legacy_payload_without_segments_deserializes_to_none_and_new_segments_roundtrip() {
        // 新 payload：assistantMessage 携带 segments（text/tool/diff 时序交错）。
        let json = r#"{"version":1,"userMessage":{"id":"u1","role":"user","content":"hi"},"assistantMessage":{"id":"a1","role":"assistant","content":"先看文档","segments":[{"kind":"text","text":"先看文档"},{"kind":"tool","toolCallId":"tc1"},{"kind":"diff","diffId":"d1"}]},"toolSummaries":[{"id":"tc1","name":"read_doc","state":"done","anchorMessageId":"a1"}],"diffRefs":[{"diffId":"d1","relPath":"a.md","anchorMessageId":"a1"}]}"#;
        let p: AgentTurnPayload = serde_json::from_str(json).unwrap();
        let segments = p.assistant_message.unwrap().segments.unwrap();
        assert_eq!(segments.len(), 3);
        match &segments[1] {
            TurnSegment::Tool { tool_call_id } => assert_eq!(tool_call_id, "tc1"),
            other => panic!("expected tool segment, got {other:?}"),
        }
        match &segments[2] {
            TurnSegment::Diff { diff_id } => assert_eq!(diff_id, "d1"),
            other => panic!("expected diff segment, got {other:?}"),
        }

        // 旧记录（无 segments 字段）→ None，前端降级沉底、不丢数据（BR-AG-PERSIST-001）。
        let legacy = r#"{"version":1,"userMessage":{"id":"u1","role":"user","content":"hi"},"assistantMessage":{"id":"a1","role":"assistant","content":"ok"},"toolSummaries":[],"diffRefs":[]}"#;
        let p2: AgentTurnPayload = serde_json::from_str(legacy).unwrap();
        assert_eq!(p2.last_event_seq, 0);
        assert!(p2.assistant_message.unwrap().segments.is_none());
    }

    // covers: BR-AG-PERSIST-001, BR-AG-UI-001
    #[test]
    fn decision_segment_roundtrips_with_user_choice_and_keeps_optional_fields_absent() {
        let json = r#"{"version":2,"lastEventSeq":7,"userMessage":{"id":"u1","role":"user","content":"改风格"},"assistantMessage":{"id":"a1","role":"assistant","content":"请选择","segments":[{"kind":"text","text":"请选择"},{"kind":"decision","requestId":"r1","outcome":"confirm","question":"选择改写风格","selectedLabel":"精简提纲","freeformText":"控制在 500 字内","summary":"确认方案","decisionKind":"plan_choice"},{"kind":"text","text":"已按精简提纲继续"}]},"toolSummaries":[],"diffRefs":[]}"#;
        let p: AgentTurnPayload = serde_json::from_str(json).unwrap();
        let segments = p.assistant_message.as_ref().unwrap().segments.as_ref().unwrap();
        assert_eq!(segments.len(), 3);
        match &segments[1] {
            TurnSegment::Decision {
                request_id,
                outcome,
                question,
                selected_label,
                freeform_text,
                summary,
                decision_kind,
            } => {
                assert_eq!(request_id, "r1");
                assert_eq!(outcome, "confirm");
                assert_eq!(question.as_deref(), Some("选择改写风格"));
                assert_eq!(selected_label.as_deref(), Some("精简提纲"));
                assert_eq!(freeform_text.as_deref(), Some("控制在 500 字内"));
                assert_eq!(summary.as_deref(), Some("确认方案"));
                assert_eq!(decision_kind.as_deref(), Some("plan_choice"));
            }
            other => panic!("expected decision segment, got {other:?}"),
        }
        let round = serde_json::to_string(&p).unwrap();
        assert!(round.contains("\"kind\":\"decision\""));
        assert!(round.contains("\"selectedLabel\":\"精简提纲\""));
        assert!(round.contains("\"freeformText\":\"控制在 500 字内\""));

        // 取消回执可只带必填字段；可选字段不得序列化为 null。
        let cancel = r#"{"version":2,"lastEventSeq":1,"userMessage":{"id":"u2","role":"user","content":"清空"},"assistantMessage":{"id":"a2","role":"assistant","content":"","segments":[{"kind":"decision","requestId":"r2","outcome":"cancel"}]},"toolSummaries":[],"diffRefs":[]}"#;
        let p2: AgentTurnPayload = serde_json::from_str(cancel).unwrap();
        let decision = &p2.assistant_message.as_ref().unwrap().segments.as_ref().unwrap()[0];
        match decision {
            TurnSegment::Decision {
                request_id,
                outcome,
                question,
                selected_label,
                freeform_text,
                summary,
                decision_kind,
            } => {
                assert_eq!(request_id, "r2");
                assert_eq!(outcome, "cancel");
                assert!(question.is_none());
                assert!(selected_label.is_none());
                assert!(freeform_text.is_none());
                assert!(summary.is_none());
                assert!(decision_kind.is_none());
            }
            other => panic!("expected decision segment, got {other:?}"),
        }
        let cancel_round = serde_json::to_string(&p2).unwrap();
        assert!(!cancel_round.contains("question"));
        assert!(!cancel_round.contains("selectedLabel"));
    }

    // covers: BR-AG-PERSIST-001, BR-AG-STATE-001
    #[test]
    fn projection_write_requires_v2_committed_cursor_and_preserves_runtime_status() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s1", "标题", "edit", 0, true).unwrap();
        save_turn(
            &conn,
            "ws1",
            "s1",
            "t1",
            Some("before.md"),
            "completed",
            &payload("hello"),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_turn_events \
             (event_id, workspace_id, session_id, turn_id, seq, kind, payload_version, payload_json, occurred_at) \
             VALUES ('e1', 'ws1', 's1', 't1', 1, 'done', 1, '{}', 1)",
            [],
        )
        .unwrap();

        let mut projection = payload("updated");
        projection.version = 2;
        projection.last_event_seq = 1;
        save_turn_projection(&conn, "ws1", "s1", "t1", Some("after.md"), &projection).unwrap();

        let turn = list_turns(&conn, "ws1", "s1").unwrap().remove(0);
        assert_eq!(turn.status, "completed");
        assert_eq!(turn.rel_path.as_deref(), Some("after.md"));
        assert_eq!(turn.payload.version, 2);
        assert_eq!(turn.payload.last_event_seq, 1);

        projection.last_event_seq = 2;
        assert!(
            save_turn_projection(&conn, "ws1", "s1", "t1", Some("future.md"), &projection,)
                .is_err()
        );
        assert_eq!(
            list_turns(&conn, "ws1", "s1").unwrap()[0]
                .rel_path
                .as_deref(),
            Some("after.md")
        );
    }

    // covers: BR-AG-PERSIST-001, BR-SYS-STATE-007
    #[test]
    fn same_turn_resume_validates_draft_without_overwriting_projection() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s1", "标题", "edit", 0, true).unwrap();
        let mut existing = payload("original");
        existing.version = 2;
        existing.last_event_seq = 3;
        save_turn(&conn, "ws1", "s1", "t1", Some("a.md"), "draft", &existing).unwrap();

        ensure_turn_resumable(&conn, "ws1", "s1", "t1").unwrap();
        let preserved = list_turns(&conn, "ws1", "s1").unwrap().remove(0);
        assert_eq!(preserved.status, "draft");
        assert_eq!(preserved.payload.last_event_seq, 3);
        assert_eq!(preserved.payload.user_message.content, "original");

        conn.execute(
            "UPDATE agent_turns SET status='completed' WHERE turn_id='t1'",
            [],
        )
        .unwrap();
        assert!(ensure_turn_resumable(&conn, "ws1", "s1", "t1").is_err());
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn sessions_and_turns_roundtrip_by_workspace_and_session() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s1", "标题", "edit", 0, true).unwrap();
        save_turn(
            &conn,
            "ws1",
            "s1",
            "t1",
            Some("a.md"),
            "completed",
            &payload("hello"),
        )
        .unwrap();
        save_turn(
            &conn,
            "ws1",
            "s1",
            "t2",
            None,
            "gate_rejected",
            &payload("danger"),
        )
        .unwrap();

        let sessions = list_sessions(&conn, "ws1").unwrap();
        assert_eq!(sessions.active_session_id.as_deref(), Some("s1"));
        assert_eq!(sessions.sessions[0].title, "标题");

        let turns = list_turns(&conn, "ws1", "s1").unwrap();
        assert_eq!(
            turns.iter().map(|t| t.status.as_str()).collect::<Vec<_>>(),
            ["completed", "gate_rejected"]
        );
        assert_eq!(turns[0].payload.tool_summaries[0].name, "read_doc");
        assert_eq!(turns[0].payload.diff_refs[0].diff_id, "d1");
        assert!(list_turns(&conn, "other", "s1").unwrap().is_empty());
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn soft_archive_marks_oldest_inactive_session_when_payloads_exceed_limit() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "old", "旧", "edit", 0, false).unwrap();
        ensure_session(&conn, "ws1", "active", "当前", "edit", 1, true).unwrap();
        save_turn(
            &conn,
            "ws1",
            "old",
            "t-old",
            None,
            "draft",
            &payload(&"x".repeat(100)),
        )
        .unwrap();
        soft_archive_over_limit(&conn, "ws1", 1).unwrap();
        let sessions = list_sessions(&conn, "ws1").unwrap();
        let old = sessions
            .sessions
            .iter()
            .find(|s| s.session_id == "old")
            .unwrap();
        let active = sessions
            .sessions
            .iter()
            .find(|s| s.session_id == "active")
            .unwrap();
        assert!(old.archived);
        assert!(!active.archived);
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn delete_session_removes_only_selected_agent_session_history() {
        let mut conn = fresh();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws2','/w2',0,0)",
            [],
        )
        .unwrap();
        ensure_session(&conn, "ws1", "s1", "当前", "edit", 0, true).unwrap();
        ensure_session(&conn, "ws1", "s1-keep", "同工作区保留", "edit", 1, false).unwrap();
        ensure_session(&conn, "ws2", "s2", "其他", "edit", 0, true).unwrap();
        save_turn(
            &conn,
            "ws1",
            "s1",
            "t1",
            Some("a.md"),
            "completed",
            &payload("hello"),
        )
        .unwrap();
        save_turn(
            &conn,
            "ws1",
            "s1-keep",
            "t1-keep",
            Some("keep.md"),
            "completed",
            &payload("keep"),
        )
        .unwrap();
        save_turn(
            &conn,
            "ws2",
            "s2",
            "t2",
            Some("b.md"),
            "completed",
            &payload("other"),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_turn_events \
             (event_id, workspace_id, session_id, turn_id, seq, kind, payload_version, payload_json, occurred_at) \
             VALUES ('event-delete', 'ws1', 's1', 't1', 1, 'done', 1, '{}', 1), \
                    ('event-keep', 'ws1', 's1-keep', 't1-keep', 1, 'done', 1, '{}', 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at) \
             VALUES ('d1', 'ws1', 'a.md', 'AG', 'pending', 'dp1', 1)",
            [],
        )
        .unwrap();

        let result = delete_session(&mut conn, "ws1", "s1").unwrap();

        assert_eq!(result.deleted_sessions, 1);
        assert_eq!(result.deleted_turns, 1);
        assert_eq!(result.deleted_payloads, 1);
        assert_eq!(result.deleted_events, 1);
        let ws1_sessions = list_sessions(&conn, "ws1").unwrap();
        assert_eq!(ws1_sessions.sessions.len(), 1);
        assert_eq!(ws1_sessions.sessions[0].session_id, "s1-keep");
        assert!(list_turns(&conn, "ws1", "s1").unwrap().is_empty());
        assert_eq!(list_turns(&conn, "ws1", "s1-keep").unwrap().len(), 1);
        let kept_event_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM agent_turn_events WHERE turn_id = 't1-keep'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(kept_event_count, 1);
        assert_eq!(list_sessions(&conn, "ws2").unwrap().sessions.len(), 1);
        assert_eq!(list_turns(&conn, "ws2", "s2").unwrap().len(), 1);
        let pending_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pending_diffs WHERE workspace_id = 'ws1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(pending_count, 1);
    }

    // covers: BR-AG-PERSIST-001, BR-SYS-STATE-008
    #[test]
    fn stale_draft_turns_record_restart_interruption_projection_without_leaving_draft() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s1", "历史", "edit", 0, true).unwrap();
        let mut p = payload("中断问题");
        p.tool_summaries.clear();
        p.diff_refs.clear();
        save_turn(&conn, "ws1", "s1", "t-plain-draft", None, "draft", &p).unwrap();

        let before = list_turns(&conn, "ws1", "s1").unwrap();
        assert_eq!(before.len(), 1);
        assert_eq!(before[0].status, "draft");
        assert!(!before[0].restart_interrupted);

        assert_eq!(
            crate::ag::task::mark_all_stale_as_interrupted(&conn).unwrap(),
            0
        );
        // 幂等再调用一次不得重复写入事件
        assert_eq!(
            crate::ag::task::mark_all_stale_as_interrupted(&conn).unwrap(),
            0
        );
        let after = list_turns(&conn, "ws1", "s1").unwrap();
        assert_eq!(after[0].status, "draft");
        assert!(after[0].restart_interrupted);
        assert_eq!(after[0].task_run_id, None);
        let event_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM agent_turn_events WHERE turn_id='t-plain-draft' AND kind='turn_restart_interrupted'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(event_count, 1);
    }

    // covers: BR-AG-PERSIST-001, BR-REF-DATA-005
    #[test]
    fn persisted_turn_preserves_user_message_attachments_roundtrip() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s1", "带图会话", "edit", 0, true).unwrap();
        let mut p = payload("分析这张图片");
        p.user_message.attachments = Some(vec![crate::types::StagedAttachmentRef {
            attachment_id: "att_img123456789".into(),
            source: "staged".into(),
            media_kind: "image".into(),
            display_name: "screen.png".into(),
            mime_type: "image/png".into(),
            byte_size: 4096,
            sha256: "a".repeat(64),
            rel_path: None,
            dimensions: Some(crate::types::AttachmentDimensions {
                width: 1920,
                height: 1080,
            }),
            preview_url: Some("data:image/jpeg;base64,thumb".into()),
        }]);
        save_turn(&conn, "ws1", "s1", "t-img-1", None, "completed", &p).unwrap();

        let loaded = list_turns(&conn, "ws1", "s1").unwrap();
        assert_eq!(loaded.len(), 1);
        let atts = loaded[0]
            .payload
            .user_message
            .attachments
            .as_ref()
            .expect("attachments should survive persistence roundtrip");
        assert_eq!(atts.len(), 1);
        assert_eq!(atts[0].attachment_id, "att_img123456789");
        assert_eq!(atts[0].display_name, "screen.png");
        assert_eq!(
            atts[0].dimensions.as_ref().map(|d| (d.width, d.height)),
            Some((1920, 1080))
        );
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn persisted_turn_preserves_assistant_usage_timestamps_and_continuation_roundtrip() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s1", "用量持久化会话", "edit", 0, true).unwrap();
        let mut p = payload("统计 token 用量");
        if let Some(ref mut assistant) = p.assistant_message {
            assistant.usage = Some(serde_json::json!({
                "inputTokens": 12450,
                "outputTokens": 1820,
                "cacheReadTokens": 9600
            }));
            assistant.started_at = Some(1_765_000_000_000);
            assistant.completed_at = Some(1_765_000_018_500);
            assistant.internal_continuation = Some(true);
        }
        save_turn(&conn, "ws1", "s1", "t-usage-1", None, "completed", &p).unwrap();

        let loaded = list_turns(&conn, "ws1", "s1").unwrap();
        assert_eq!(loaded.len(), 1);
        let assistant = loaded[0]
            .payload
            .assistant_message
            .as_ref()
            .expect("assistant_message should survive persistence roundtrip");
        assert_eq!(
            assistant.usage.as_ref().and_then(|u| u["inputTokens"].as_u64()),
            Some(12450)
        );
        assert_eq!(
            assistant.usage.as_ref().and_then(|u| u["outputTokens"].as_u64()),
            Some(1820)
        );
        assert_eq!(assistant.started_at, Some(1_765_000_000_000));
        assert_eq!(assistant.completed_at, Some(1_765_000_018_500));
        assert_eq!(assistant.internal_continuation, Some(true));
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn checkpoint_roundtrip_survives_reload_and_density_updates() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s-cp", "检查点", "edit", 0, true).unwrap();
        assert!(load_session_checkpoint(&conn, "ws1", "s-cp")
            .unwrap()
            .is_none());
        let record = AgentSessionCheckpointRecord {
            session_id: "s-cp".to_string(),
            workspace_id: "ws1".to_string(),
            summary_md: "## 目标\n完成无限会话".to_string(),
            pinned_state_json: "{\"plan\":[]}".to_string(),
            covered_through_turn_id: Some("t-12".to_string()),
            observed_tokens_per_kchars: Some(420),
            compaction_count: 1,
            updated_at: 1_000,
        };
        upsert_session_checkpoint(&conn, &record).unwrap();
        // 覆盖写：compaction_count 递增、密度保留。
        let updated = AgentSessionCheckpointRecord {
            compaction_count: 2,
            updated_at: 2_000,
            ..record.clone()
        };
        upsert_session_checkpoint(&conn, &updated).unwrap();
        let loaded = load_session_checkpoint(&conn, "ws1", "s-cp")
            .unwrap()
            .expect("检查点必须可热重载");
        assert_eq!(loaded.compaction_count, 2);
        assert_eq!(loaded.covered_through_turn_id.as_deref(), Some("t-12"));
        assert_eq!(loaded.observed_tokens_per_kchars, Some(420));
        assert_eq!(loaded.updated_at, 2_000);

        // 实测密度回写只更新已有检查点行。
        assert_eq!(
            update_session_token_density(&conn, "ws1", "s-cp", 512).unwrap(),
            1
        );
        assert_eq!(
            load_session_checkpoint(&conn, "ws1", "s-cp")
                .unwrap()
                .unwrap()
                .observed_tokens_per_kchars,
            Some(512)
        );
        // 未发生检查点的会话不插空摘要。
        ensure_session(&conn, "ws1", "s-empty", "空", "edit", 1, false).unwrap();
        assert_eq!(
            update_session_token_density(&conn, "ws1", "s-empty", 300).unwrap(),
            0
        );
        assert!(load_session_checkpoint(&conn, "ws1", "s-empty")
            .unwrap()
            .is_none());
        // 工作区隔离：其他 workspace 读不到。
        assert!(load_session_checkpoint(&conn, "ws2", "s-cp").unwrap().is_none());
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn delete_session_cascades_checkpoint_rows() {
        let mut conn = fresh();
        ensure_session(&conn, "ws1", "s-del", "待删", "edit", 0, true).unwrap();
        upsert_session_checkpoint(
            &conn,
            &AgentSessionCheckpointRecord {
                session_id: "s-del".to_string(),
                workspace_id: "ws1".to_string(),
                summary_md: "摘要".to_string(),
                pinned_state_json: "{}".to_string(),
                covered_through_turn_id: None,
                observed_tokens_per_kchars: Some(300),
                compaction_count: 1,
                updated_at: 1,
            },
        )
        .unwrap();
        delete_session(&mut conn, "ws1", "s-del").unwrap();
        assert!(load_session_checkpoint(&conn, "ws1", "s-del")
            .unwrap()
            .is_none());
        let orphan: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM agent_session_checkpoints WHERE session_id='s-del'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(orphan, 0, "删除会话不得留下孤儿检查点");
    }

    // covers: BR-AG-PERSIST-001
    #[test]
    fn session_fork_lineage_roundtrips_and_defaults_to_none() {
        let conn = fresh();
        ensure_session(&conn, "ws1", "s-root", "主会话", "edit", 0, true).unwrap();
        conn.execute(
            "INSERT INTO agent_sessions \
               (session_id, workspace_id, title, mode, archived, open_index, is_active, created_at, updated_at, last_active_at, parent_session_id, forked_from_turn_id) \
             VALUES ('s-child','ws1','分支','edit',0,1,0,0,0,NULL,'s-root','t-7')",
            [],
        )
        .unwrap();
        let sessions = list_sessions(&conn, "ws1").unwrap();
        let root = sessions
            .sessions
            .iter()
            .find(|s| s.session_id == "s-root")
            .unwrap();
        assert_eq!(root.parent_session_id, None);
        assert_eq!(root.forked_from_turn_id, None);
        let child = sessions
            .sessions
            .iter()
            .find(|s| s.session_id == "s-child")
            .unwrap();
        assert_eq!(child.parent_session_id.as_deref(), Some("s-root"));
        assert_eq!(child.forked_from_turn_id.as_deref(), Some("t-7"));
    }
}
