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
/// 手动压缩尾部保留契约：未压缩回合 > 2 时仅折叠更早回合，最近 2 轮保持原文。
const MANUAL_COMPACTION_TAIL_TURNS: usize = 2;
/// 单条消息进入摘要提示词/降级摘要的最大字符数，防止单轮超长吞掉整段预算。
const MANUAL_COMPACTION_MESSAGE_CHARS: usize = 4_000;
/// 手动压缩摘要输出上限，与自动 L2 压缩保持同量级。
const MANUAL_COMPACTION_MAX_OUTPUT_TOKENS: usize = 4_096;

#[derive(Default)]
struct CompactionFacts {
    documents: Vec<String>,
    completed_turns: usize,
    accepted_diffs: i64,
    pending_steps: Vec<String>,
}

fn collect_compaction_facts(
    conn: &rusqlite::Connection,
    workspace_id: &str,
    session_id: &str,
    turns: &[ag::history::AgentTurnRecord],
) -> Result<CompactionFacts, IpcError> {
    let mut documents = std::collections::BTreeSet::new();
    let mut completed_turns = 0usize;
    for turn in turns {
        if let Some(rel) = turn.rel_path.as_deref() {
            documents.insert(rel.to_string());
        }
        if turn.status == "completed" {
            completed_turns += 1;
        }
    }
    let pending_steps: Vec<String> = match ag::task::extract_latest_working_plan(
        conn,
        workspace_id,
        session_id,
        None,
    )
    .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?
    {
        Some(plan) if !plan.unfinished_steps().is_empty() => plan
            .unfinished_steps()
            .iter()
            .map(|step| step.to_string())
            .collect(),
        _ => conn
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
            .unwrap_or_default(),
    };
    let accepted_diffs: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pending_diffs WHERE workspace_id=?1 AND chat_session_id=?2 AND status IN ('pending','accepted')",
            rusqlite::params![workspace_id, session_id],
            |row| row.get(0),
        )
        .unwrap_or(0);
    Ok(CompactionFacts {
        documents: documents.into_iter().collect(),
        completed_turns,
        accepted_diffs,
        pending_steps,
    })
}

fn compaction_excerpt(content: &str, cap: usize) -> String {
    content.trim().chars().take(cap).collect()
}

fn deterministic_summary(
    prior_summary: Option<&str>,
    turns: &[ag::history::AgentTurnRecord],
    facts: &CompactionFacts,
) -> String {
    let mut goals: Vec<String> = Vec::new();
    let mut conclusions: Vec<String> = Vec::new();
    for (index, turn) in turns.iter().enumerate() {
        let user = compaction_excerpt(&turn.payload.user_message.content, 240);
        if !user.is_empty() {
            goals.push(format!("- 回合{} 用户：{}", index + 1, user));
        }
        if let Some(assistant) = turn.payload.assistant_message.as_ref() {
            let text = compaction_excerpt(&assistant.content, 300);
            if !text.is_empty() {
                conclusions.push(format!("- 回合{} 助手结论：{}", index + 1, text));
            }
        }
    }
    let prior = prior_summary.map(str::trim).unwrap_or("");
    format!(
        "## 0. 既有检查点摘要（继承）\n{}\n\n\
         ## 1. 写作目标与风格约束\n{}\n\n\
         ## 2. 涉及文档与结构大纲\n{}\n\n\
         ## 3. 已完成修改与 DiffCard\n已完成回合 {} 个；待裁决/已接受卡片 {} 张。\n{}\n\n\
         ## 4. 禁止项与用户否决\n（以用户历史显式指令为准，本摘要不新增禁止项）\n\n\
         ## 5. 待办段落与下一步\n{}\n\n\
         ## 6. 关键术语与数据口径\n（沿用此前已确认的文档内术语口径）",
        if prior.is_empty() { "（无，首次压缩）" } else { prior },
        if goals.is_empty() { "（未记录显式目标）".to_string() } else { goals.join("\n") },
        if facts.documents.is_empty() { "（无关联文档）".to_string() } else { facts.documents.join("\n") },
        facts.completed_turns,
        facts.accepted_diffs,
        if conclusions.is_empty() { "（本批回合无 Assistant 结论）".to_string() } else { conclusions.join("\n") },
        if facts.pending_steps.is_empty() { "（无未完成计划步骤）".to_string() } else { facts.pending_steps.join("\n") },
    )
}

struct ManualCompactionSelection {
    folded: Vec<ag::history::AgentTurnRecord>,
    covered_through_turn_id: Option<String>,
    preserved_tail_turns: usize,
}

/// 计算本次手动压缩折叠范围：>2 轮保留最近 2 轮原文；≤2 轮全部折叠（契约写死，确保必有产物）。
fn select_manual_compaction_turns(
    turns: &[ag::history::AgentTurnRecord],
    covered_through_turn_id: Option<&str>,
) -> ManualCompactionSelection {
    let covered_index = covered_through_turn_id
        .and_then(|covered| turns.iter().rposition(|turn| turn.turn_id == covered));
    let pending: Vec<ag::history::AgentTurnRecord> = match covered_index {
        Some(index) => turns.iter().skip(index + 1).cloned().collect(),
        None => turns.to_vec(),
    };
    let (folded, preserved_tail_turns) = if pending.len() > MANUAL_COMPACTION_TAIL_TURNS {
        let fold_len = pending.len() - MANUAL_COMPACTION_TAIL_TURNS;
        (pending[..fold_len].to_vec(), MANUAL_COMPACTION_TAIL_TURNS)
    } else {
        (pending, 0)
    };
    let covered_through_turn_id = folded.last().map(|turn| turn.turn_id.clone());
    ManualCompactionSelection {
        folded,
        covered_through_turn_id,
        preserved_tail_turns,
    }
}

fn build_manual_compaction_messages(
    prior_summary: Option<&str>,
    turns: &[ag::history::AgentTurnRecord],
) -> Vec<serde_json::Value> {
    let mut transcript = String::new();
    for (index, turn) in turns.iter().enumerate() {
        let user = compaction_excerpt(&turn.payload.user_message.content, MANUAL_COMPACTION_MESSAGE_CHARS);
        let assistant = turn
            .payload
            .assistant_message
            .as_ref()
            .map(|message| compaction_excerpt(&message.content, MANUAL_COMPACTION_MESSAGE_CHARS))
            .unwrap_or_default();
        transcript.push_str(&format!(
            "### 回合 {}\n涉及文档：{}\n用户：{}\n助手：{}\n\n",
            index + 1,
            turn.rel_path.as_deref().unwrap_or("（无）"),
            if user.is_empty() { "（空）" } else { &user },
            if assistant.is_empty() { "（无）" } else { &assistant },
        ));
    }
    let prior = prior_summary.map(str::trim).unwrap_or("");
    let user = format!(
        "请将【既有检查点摘要】与【待压缩的新回合】增量合并为一份新的 6 段式工作备忘录。\n\
         要求：\n\
         1. 既有摘要中的目标、结论、约定、待办与否决项必须保留，二次压缩不得丢弃；\n\
         2. 新回合中 Assistant 已给出的分析与结论必须进入相应段落；\n\
         3. 只写对话中真实出现的事实，禁止编造；\n\
         4. 严格按 system 指定的 6 个标题输出。\n\n\
         【既有检查点摘要】\n{}\n\n【待压缩的新回合】\n{}",
        if prior.is_empty() { "（无，首次压缩）" } else { prior },
        super::context::fence_data_only("manual_compaction_turns", &transcript),
    );
    vec![
        serde_json::json!({
            "role": "system",
            "content": super::compaction::WRITING_COMPACTION_SYSTEM_PROMPT,
        }),
        serde_json::json!({ "role": "user", "content": user }),
    ]
}

fn resolve_manual_summary(
    llm_result: Result<String, IpcError>,
    prior_summary: Option<&str>,
    turns: &[ag::history::AgentTurnRecord],
    facts: &CompactionFacts,
) -> (String, &'static str) {
    match llm_result {
        Ok(text) if !text.trim().is_empty() => (text, "llm"),
        _ => (deterministic_summary(prior_summary, turns, facts), "deterministic_fallback"),
    }
}

async fn run_manual_compaction_llm(
    state: &AppState,
    session_id: &str,
    provider: String,
    model: String,
    messages: Vec<serde_json::Value>,
) -> Result<String, IpcError> {
    use crate::ag::core::ports::{CoreLlmOutcome, CoreLlmRequest, LlmPort};

    let adapter = crate::ag::turn_tool_loop::core_adapter::AiGatewayLlmAdapter {
        state: Some(state),
        session_id: Some(session_id.to_string()),
        provider,
        model,
    };
    let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let mut sink = |_chunk: String| {};
    match adapter
        .invoke_round(
            CoreLlmRequest {
                turn_id: format!("manual-compaction-{session_id}"),
                round_index: 0,
                messages,
                tools: serde_json::json!([]),
                internal_compaction: true,
                max_tokens: Some(MANUAL_COMPACTION_MAX_OUTPUT_TOKENS),
            },
            cancelled,
            &mut sink,
        )
        .await
    {
        Ok(CoreLlmOutcome::Done { text, .. }) if !text.trim().is_empty() => Ok(text),
        Ok(CoreLlmOutcome::Done { .. }) => Err(IpcError::new(
            "AG_COMPACTION_EMPTY_SUMMARY",
            "模型未返回可用摘要",
            true,
            false,
        )),
        Ok(CoreLlmOutcome::Failed { error, .. }) => Err(IpcError::new(
            "AG_COMPACTION_LLM_FAILED",
            &error.message,
            error.retriable,
            false,
        )),
        Ok(CoreLlmOutcome::ToolCalls { .. }) => Err(IpcError::new(
            "AG_COMPACTION_UNEXPECTED_TOOL_CALLS",
            "摘要请求不应产生工具调用",
            true,
            false,
        )),
        Ok(CoreLlmOutcome::Cancelled) => Err(IpcError::new(
            "AG_COMPACTION_CANCELLED",
            "摘要请求已取消",
            true,
            false,
        )),
        Err(error) => Err(IpcError::new(
            "AG_COMPACTION_LLM_FAILED",
            &format!("{error:?}"),
            true,
            false,
        )),
    }
}

/**
 * @GOV
 * codes:    BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-043
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-PERSIST-001
 * boundary: in=SessionIdSelectedModelAndPersistedTurns | out=IncrementalLlmCheckpointWithPreservedTail | effect=net-gateway,fs_write | does_not=clearUiMessagesOrDropPriorSummaryOrFoldPreservedTail | consumer=BR-AG-PERSIST-001
 */
/// `ag_compact_session`：手动整理压缩的异步入口。
/// LLM 增量 6 段摘要（旧摘要 + 全部待压缩回合的 user/assistant）→ 尾部保留最近 2 轮 → 失败诚实降级。
#[tauri::command]
pub(crate) async fn ag_compact_session(
    session_id: String,
    provider: Option<String>,
    model: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<serde_json::Value, IpcError> {
    let ws = active_ws(&state)?;
    let (checkpoint, turns) = {
        let conn = lock_db(&state)?;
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
        (checkpoint, turns)
    };
    let covered_through = checkpoint
        .as_ref()
        .and_then(|record| record.covered_through_turn_id.as_deref());
    let selection = select_manual_compaction_turns(&turns, covered_through);
    let prior_summary = checkpoint.as_ref().map(|record| record.summary_md.clone());
    if selection.folded.is_empty() {
        let compaction_count = checkpoint
            .as_ref()
            .map(|record| record.compaction_count)
            .unwrap_or(0);
        return Ok(serde_json::json!({
            "checkpoint": checkpoint,
            "beforeTokens": 0,
            "afterTokens": 0,
            "compactionCount": compaction_count,
            "mode": "noop",
            "preservedTailTurns": selection.preserved_tail_turns,
        }));
    }
    let (facts, before_chars) = {
        let conn = lock_db(&state)?;
        let facts = collect_compaction_facts(&conn, &ws.workspace_id, &session_id, &selection.folded)?;
        let before_chars: usize = selection
            .folded
            .iter()
            .map(|turn| {
                turn.payload.user_message.content.chars().count()
                    + turn
                        .payload
                        .assistant_message
                        .as_ref()
                        .map(|message| message.content.chars().count())
                        .unwrap_or(0)
            })
            .sum();
        (facts, before_chars)
    };
    let provider_owned = provider.unwrap_or_default();
    let model_owned = model.unwrap_or_default();
    let messages = build_manual_compaction_messages(prior_summary.as_deref(), &selection.folded);
    let llm_result = if provider_owned.trim().is_empty() || model_owned.trim().is_empty() {
        Err(IpcError::new(
            "AG_MODEL_NOT_SELECTED",
            "未选择可用模型，已使用离线摘要",
            false,
            false,
        ))
    } else {
        run_manual_compaction_llm(
            &state,
            &session_id,
            provider_owned,
            model_owned,
            messages,
        )
        .await
    };
    let (summary, mode) = resolve_manual_summary(
        llm_result,
        prior_summary.as_deref(),
        &selection.folded,
        &facts,
    );
    let compaction_count = checkpoint
        .as_ref()
        .map(|record| record.compaction_count)
        .unwrap_or(0)
        + 1;
    let mut record = ag::history::AgentSessionCheckpointRecord {
        session_id: session_id.clone(),
        workspace_id: ws.workspace_id.clone(),
        summary_md: summary.clone(),
        pinned_state_json: String::new(),
        covered_through_turn_id: selection.covered_through_turn_id.clone(),
        observed_tokens_per_kchars: checkpoint
            .as_ref()
            .and_then(|record| record.observed_tokens_per_kchars),
        compaction_count,
        updated_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0),
    };
    {
        let conn = lock_db(&state)?;
        let pinned = ag::task::collect_pinned_runtime_state(
            &conn,
            std::path::Path::new(&ws.root_path),
            &ws.workspace_id,
            &session_id,
        )
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
        record.pinned_state_json =
            serde_json::to_string(&pinned).unwrap_or_else(|_| "{}".to_string());
        ag::history::upsert_session_checkpoint(&conn, &record)
            .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    }
    Ok(serde_json::json!({
        "checkpoint": record,
        "beforeTokens": before_chars / 4,
        "afterTokens": summary.chars().count() / 4,
        "compactionCount": compaction_count,
        "mode": mode,
        "preservedTailTurns": selection.preserved_tail_turns,
    }))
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
    let selection = select_manual_compaction_turns(&turns, covered);
    if selection.folded.is_empty() {
        return Ok(serde_json::json!({
            "checkpoint": checkpoint,
            "beforeTokens": 0,
            "afterTokens": 0,
            "compactionCount": checkpoint.as_ref().map(|c| c.compaction_count).unwrap_or(0),
            "mode": "noop",
            "preservedTailTurns": selection.preserved_tail_turns,
        }));
    }
    let prior_summary = checkpoint.as_ref().map(|c| c.summary_md.as_str());
    let facts = collect_compaction_facts(&conn, &ws.workspace_id, &session_id, &selection.folded)?;
    let summary = deterministic_summary(prior_summary, &selection.folded, &facts);
    let before_chars: usize = selection
        .folded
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
        pinned_state_json: serde_json::to_string(
            &ag::task::collect_pinned_runtime_state(
                &conn,
                std::path::Path::new(&ws.root_path),
                &ws.workspace_id,
                &session_id,
            )
            .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?,
        )
        .unwrap_or_else(|_| "{}".to_string()),
        covered_through_turn_id: selection.covered_through_turn_id.clone(),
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
        "mode": "deterministic_fallback",
        "preservedTailTurns": selection.preserved_tail_turns,
    }))
}

/// Fork 摘要合成：父检查点旧摘要 + 未压缩尾部回合增量合并；尾部为空时复用旧摘要。
fn compose_fork_summary(
    prior_summary: Option<&str>,
    tail_turns: &[ag::history::AgentTurnRecord],
    facts: &CompactionFacts,
) -> String {
    if tail_turns.is_empty() {
        return prior_summary.unwrap_or("").to_string();
    }
    deterministic_summary(prior_summary, tail_turns, facts)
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
    let turns = ag::history::list_turns(&conn, &ws.workspace_id, &source_id)
        .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?;
    let covered_through = checkpoint
        .as_ref()
        .and_then(|record| record.covered_through_turn_id.as_deref());
    let tail_turns: Vec<ag::history::AgentTurnRecord> = match covered_through
        .and_then(|covered| turns.iter().rposition(|turn| turn.turn_id == covered))
    {
        Some(index) => turns.iter().skip(index + 1).cloned().collect(),
        None => turns.clone(),
    };
    let summary = {
        let facts = collect_compaction_facts(&conn, &ws.workspace_id, &source_id, &tail_turns)?;
        compose_fork_summary(
            checkpoint.as_ref().map(|cp| cp.summary_md.as_str()),
            &tail_turns,
            &facts,
        )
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
    // Fork 继承父会话临时约定；新建会话天然无父会话记忆（零泄漏）。
    crate::ast::session::clone_active_for_fork(&conn, &ws.workspace_id, &source_id, &new_id)
        .map_err(|e| IpcError::new("AST_DB_ERROR", &e.to_string(), true, false))?;
    let record = ag::history::AgentSessionCheckpointRecord {
        session_id: new_id.clone(),
        workspace_id: ws.workspace_id.clone(),
        summary_md: summary.clone(),
        pinned_state_json: serde_json::to_string(
            &ag::task::collect_pinned_runtime_state(
                &conn,
                std::path::Path::new(&ws.root_path),
                &ws.workspace_id,
                &source_id,
            )
            .map_err(|e| IpcError::new("AG_HISTORY_DB_ERROR", &e.to_string(), true, false))?,
        )
        .unwrap_or_else(|_| "{}".to_string()),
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

#[cfg(test)]
mod manual_compaction_tests {
    use super::*;

    fn turn(id: &str, user: &str, assistant: Option<&str>) -> ag::history::AgentTurnRecord {
        let payload: ag::history::AgentTurnPayload = serde_json::from_value(serde_json::json!({
            "version": 2,
            "userMessage": { "id": format!("u-{id}"), "role": "user", "content": user },
            "assistantMessage": assistant.map(|content| serde_json::json!({
                "id": format!("a-{id}"), "role": "assistant", "content": content
            })),
            "toolSummaries": [],
            "diffRefs": []
        }))
        .expect("fixture payload");
        ag::history::AgentTurnRecord {
            internal_continuation: false,
            task_run_id: None,
            restart_interrupted: false,
            execution_facts: Vec::new(),
            turn_id: id.to_string(),
            session_id: "s-compact".to_string(),
            workspace_id: "ws".to_string(),
            rel_path: Some("docs/report.md".to_string()),
            status: "completed".to_string(),
            payload,
            created_at: 0,
            updated_at: 0,
        }
    }

    fn six_round_turns() -> Vec<ag::history::AgentTurnRecord> {
        vec![
            turn("t1", "分析当前文档样式清单", Some("样式清单共 12 条，标题层级为 H1/H2/H3。")),
            turn("t2", "分析 126 文件的工作区架构", Some("工作区分为 docs/apps/assets 三层，入口在 apps/index.ts。")),
            turn("t3", "评审 29_多级复杂列表 压测", Some("第 3 级缩进在 PDF 导出时出现 2px 偏移，需在样式层修正。")),
            turn("t4", "排查文学作品章节", Some("第 4 章缺失脚注 7，跨页引用指向已删除锚点。")),
            turn("t5", "写入记忆：项目代号 Helios", Some("记忆写入成功，项目代号 Helios 已持久化。")),
            turn("t6", "汇总本轮结论", Some("待办：修复脚注 7 与列表缩进；否决项：不改动封面样式。")),
        ]
    }

    fn facts() -> CompactionFacts {
        CompactionFacts {
            documents: vec!["docs/report.md".to_string()],
            completed_turns: 6,
            accepted_diffs: 2,
            pending_steps: vec!["1. 修复脚注 [in_progress]".to_string()],
        }
    }

    #[test]
    fn six_round_compaction_preserves_covered_facts_and_tail_turns() {
        let turns = six_round_turns();
        let selection = select_manual_compaction_turns(&turns, None);
        assert_eq!(selection.folded.len(), 4, "6 轮应折叠前 4 轮");
        assert_eq!(selection.preserved_tail_turns, 2);
        assert_eq!(selection.covered_through_turn_id.as_deref(), Some("t4"));
        assert_eq!(
            turns[4..].iter().map(|turn| turn.turn_id.as_str()).collect::<Vec<_>>(),
            vec!["t5", "t6"],
            "最近 2 轮原文必须保留"
        );

        let summary = deterministic_summary(None, &selection.folded, &facts());
        // 第 4 轮 Assistant 结论（折叠边界）必须进入摘要。
        assert!(summary.contains("第 4 章缺失脚注 7"));
        // 第 1–3 轮关键结论不得丢失。
        assert!(summary.contains("样式清单共 12 条"));
        assert!(summary.contains("126 文件") || summary.contains("apps/index.ts"));
        assert!(summary.contains("29_多级复杂列表") || summary.contains("2px 偏移"));
        // 尾部第 5–6 轮原文不进入折叠摘要。
        assert!(!summary.contains("Helios 已持久化"));
        assert!(!summary.contains("待办：修复脚注 7"));
    }

    #[test]
    fn at_most_two_pending_turns_are_folded_entirely_by_contract() {
        let turns = six_round_turns()[..2].to_vec();
        let selection = select_manual_compaction_turns(&turns, None);
        assert_eq!(selection.folded.len(), 2);
        assert_eq!(selection.preserved_tail_turns, 0);
        assert_eq!(selection.covered_through_turn_id.as_deref(), Some("t2"));
        let summary = deterministic_summary(None, &selection.folded, &facts());
        assert!(summary.contains("样式清单共 12 条"));
        assert!(summary.contains("apps/index.ts"));
    }

    #[test]
    fn second_compaction_incrementally_merges_prior_summary() {
        let turns = six_round_turns();
        let prior = "## 0. 既有检查点摘要（继承）\n- 既有结论：封面配色已锁定为深海蓝，不得更改。";
        let selection = select_manual_compaction_turns(&turns, Some("t2"));
        assert_eq!(selection.folded.len(), 2, "covered=t2 后仅 t3/t4 待折叠，t5/t6 保留");
        assert_eq!(selection.covered_through_turn_id.as_deref(), Some("t4"));

        let summary = deterministic_summary(Some(prior), &selection.folded, &facts());
        assert!(summary.contains("封面配色已锁定为深海蓝"), "旧摘要事实不得丢失");
        assert!(summary.contains("2px 偏移"));
        assert!(summary.contains("脚注 7"));

        let messages = build_manual_compaction_messages(Some(prior), &selection.folded);
        assert_eq!(messages.len(), 2);
        let user = messages[1]["content"].as_str().unwrap();
        assert!(user.contains("封面配色已锁定为深海蓝"));
        assert!(user.contains("29_多级复杂列表") || user.contains("2px 偏移"));
        assert!(user.contains("manual_compaction_turns"));
    }

    #[test]
    fn fork_summary_merges_prior_summary_with_uncompressed_tail() {
        let turns = six_round_turns();
        let tail = turns[4..].to_vec();
        let summary = compose_fork_summary(Some("旧摘要：第 1–4 轮预算口径已锁定"), &tail, &facts());
        assert!(summary.contains("旧摘要：第 1–4 轮预算口径已锁定"));
        assert!(summary.contains("Helios"));
        assert!(summary.contains("待办：修复脚注 7"));
        // 尾部回合本身保持原样（纯函数无副作用）。
        assert_eq!(turns[4].turn_id, "t5");
        assert_eq!(turns[5].turn_id, "t6");
    }

    #[test]
    fn collect_pinned_runtime_state_freezes_latest_plan_and_shared_facts() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        let root = std::env::temp_dir().join(format!(
            "ag-pinned-collect-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&root).unwrap();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1', ?1, 1, 1)",
            rusqlite::params![root.to_string_lossy()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO task_runs (task_run_id, workspace_id, session_id, status, intent_summary, steps_json, created_at, updated_at) \
             VALUES ('task-1','ws1','s-collect','active','冻结态', '[]', 1, 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_turns (turn_id, workspace_id, session_id, rel_path, status, payload_ref, created_at, updated_at, task_run_id) \
             VALUES ('turn-1','ws1','s-collect','docs/a.md','draft','turn-1',1,1,'task-1')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_turn_events (event_id, workspace_id, session_id, turn_id, seq, kind, payload_version, payload_json, occurred_at) \
             VALUES ('turn-event:turn-1:1','ws1','s-collect','turn-1',1,'route_updated',1,?1,1)",
            rusqlite::params![serde_json::json!({
                "revision": 2,
                "summary": "Q3 复盘",
                "steps": [
                    "[done] 新建文档",
                    "[in_progress] 插入核心业绩表",
                    "[pending] 版式体检"
                ],
                "sharedFacts": ["预算口径：含税"]
            })
            .to_string()],
        )
        .unwrap();
        let state = ag::task::collect_pinned_runtime_state(&conn, &root, "ws1", "s-collect").unwrap();
        let lines = state.plan_compact_lines.clone().expect("plan lines");
        assert!(lines.contains("[in_progress] 插入核心业绩表"));
        assert!(lines.contains("[pending] 版式体检"));
        assert_eq!(state.shared_facts, vec!["预算口径：含税".to_string()]);
        let rendered = crate::ag::compaction::render_pinned_runtime_state(
            &state,
            crate::ag::compaction::PINNED_STATE_DEFAULT_MAX_CHARS,
        )
        .expect("pinned render");
        assert!(rendered.contains("shared_facts"));
        assert!(rendered.contains("预算口径：含税"));
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn llm_failure_degrades_honestly_and_covers_every_turn() {
        let turns = six_round_turns();
        let selection = select_manual_compaction_turns(&turns, Some("t2"));
        let failure = Err(IpcError::new(
            "AG_COMPACTION_LLM_FAILED",
            "网关不可用",
            true,
            false,
        ));
        let (summary, mode) =
            resolve_manual_summary(failure, Some("旧摘要：封面已锁定"), &selection.folded, &facts());
        assert_eq!(mode, "deterministic_fallback");
        assert!(summary.contains("旧摘要：封面已锁定"));
        for turn in &selection.folded {
            let user_fact = turn
                .payload
                .user_message
                .content
                .chars()
                .take(12)
                .collect::<String>();
            assert!(summary.contains(&user_fact), "降级摘要遗漏用户回合：{user_fact}");
            if let Some(assistant) = turn.payload.assistant_message.as_ref() {
                let assistant_fact = assistant.content.chars().take(12).collect::<String>();
                assert!(
                    summary.contains(&assistant_fact),
                    "降级摘要遗漏助手结论：{assistant_fact}"
                );
            }
        }

        let (llm_summary, llm_mode) = resolve_manual_summary(
            Ok("## 1. 目标\n模型摘要".to_string()),
            None,
            &selection.folded,
            &facts(),
        );
        assert_eq!(llm_mode, "llm");
        assert_eq!(llm_summary, "## 1. 目标\n模型摘要");
    }
}
