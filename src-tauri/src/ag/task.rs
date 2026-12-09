//! SM-AG-04 TaskRun/TaskPlan 事件投影与 DecisionRequest 控制事实。
//!
//! `task_runs` 只保留稳定身份和 Decision/续片段所需控制态；用户可见 TaskRun/TaskPlan/TaskStep
//! 一律从 append-only TurnEvent 重建，不含执行游标、计划授权或调度入口。

use crate::types::{
    DecisionRequestStatus, DecisionRequestV1, TaskPlanProjectionV2, TaskRunProjectionStatusV2,
    TaskRunProjectionV2, TaskStepProjectionStatusV2, TaskStepProjectionV2,
};
use rusqlite::{Connection, OptionalExtension};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// task_run_id 生成序号：保证同一毫秒内多次新建不冲突（task_runs.task_run_id 唯一约束）。
static TASK_SEQ: AtomicU64 = AtomicU64::new(0);

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum TaskRunStatus {
    Active,
    Waiting,
    Completed,
    Failed,
    Cancelled,
    Interrupted,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TaskRunControl {
    pub task_run_id: String,
    pub workspace_id: String,
    pub session_id: String,
    pub status: TaskRunStatus,
    pub intent_summary: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 回合终态（lib.rs 回合循环映射）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurnOutcome {
    Completed,
    Partial,
    Failed,
    Cancelled,
}

/// 已验证的块锚点：只保存身份、类型、指纹与基线，不含正文。
/// 仅在同一 TaskRun 内跨回合复用；版本/哈希不匹配时必须丢弃。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedAnchor {
    pub rel_path: String,
    pub block_id: String,
    pub node_type: String,
    pub fingerprint: String,
    pub base_version: u64,
    pub content_hash: String,
    pub label: String,
}

/// 已确认的编辑器预览基线。它只作为 AgentTurn 续片段的控制态，绝不携带正文、Diff payload
/// 或用户裁决结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreviewCheckpoint {
    pub diff_id: String,
    pub task_run_id: String,
    pub workspace_id: String,
    pub session_id: String,
    pub turn_id: String,
    pub rel_path: String,
    pub session_version: u64,
    pub content_hash: String,
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TASK-002
 * type:     EFFECT
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-SYS-STATE-008
 * term_ref: TERM-AG-015, TERM-AG-018
 * boundary: in=TurnEventBackedComplexRouteOrTaskLevelWaitingPointAndAgentSessionIdentity | out=StableTaskRunProjectionIdentity(rejectsUnfinishedRunWithoutExplicitContinuation) | does_not=createTaskRunForSimpleAgentTurnScheduleCandidateWorkOrSilentlyMergeUserGoals
 */

/// 新目标回合开始前收束同会话的非终态 TaskRun：标记 interrupted，不冒充完成，
/// 也不静默合并用户的新目标。旧卡/旧效果仍按各自事实保留。
pub fn interrupt_non_terminal_for_session(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT r.task_run_id, \
         (SELECT t.turn_id FROM agent_turns t WHERE t.task_run_id=r.task_run_id \
          ORDER BY t.updated_at DESC, t.created_at DESC, t.turn_id DESC LIMIT 1) \
         FROM task_runs r \
         WHERE r.workspace_id=?1 AND r.session_id=?2 \
         AND r.status NOT IN ('completed','failed','cancelled','interrupted')",
    )?;
    let rows = stmt
        .query_map(rusqlite::params![workspace_id, session_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    let ids: Vec<String> = rows.iter().map(|(id, _)| id.clone()).collect();
    if !ids.is_empty() {
        let now = now_millis();
        for task_run_id in &ids {
            conn.execute(
                "UPDATE decision_requests SET status='resolved', outcome='cancel', resolved_at=?1 \
                 WHERE task_run_id=?2 AND status='proposed'",
                rusqlite::params![now, task_run_id],
            )?;
        }
        conn.execute(
            "UPDATE task_runs SET status='interrupted', updated_at=?3 \
             WHERE workspace_id=?1 AND session_id=?2 \
             AND status NOT IN ('completed','failed','cancelled','interrupted')",
            rusqlite::params![workspace_id, session_id, now],
        )?;
        for (task_run_id, turn_id) in rows {
            if let Some(turn_id) = turn_id {
                let _ = record_projection_fact(
                    conn,
                    &turn_id,
                    "task_status_observed",
                    serde_json::json!({"taskRunId": task_run_id, "status": "interrupted"}),
                )?;
            }
        }
    }
    Ok(ids)
}

/// 为已有复杂路线或任务级等待事实取得稳定 task_run_id。该行只服务身份关联和裁决控制，
/// 用户可见状态与步骤必须从 TurnEvent 重建。
/// - 会话内存在**非终态** TaskRun → 拒绝；复用只能经携带稳定 task_run_id 的显式 continuation；
/// - 否则新建 active 身份；不创建 TaskPlan 或候选执行项。
/// 调用方不得把普通 AgentTurn 开始本身当成创建依据，也不得凭 session 猜测两个请求属于同一目标。
pub fn begin_turn(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    intent_summary: Option<&str>,
) -> rusqlite::Result<String> {
    if let Some(id) = latest_non_terminal_id(conn, workspace_id, session_id)? {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "unfinished task run requires explicit continuation: {id}"
        )));
    }
    let id = format!(
        "task-{}-{}-{}",
        workspace_id,
        now_millis(),
        TASK_SEQ.fetch_add(1, Ordering::Relaxed)
    );
    let now = now_millis();
    conn.execute(
        "INSERT INTO task_runs (task_run_id, workspace_id, session_id, status, intent_summary, steps_json, created_at, updated_at) \
         VALUES (?1, ?2, ?3, 'active', ?4, '[]', ?5, ?5)",
        rusqlite::params![id, workspace_id, session_id, intent_summary, now],
    )?;
    Ok(id)
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TURN-032, BR-AG-DATA-001-EFFECT-AG-AG-TURN-032
 * type:     EFFECT
 * chain:    AG-TURN, DE-DIFF, ED-EDIT
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-001
 * term_ref: TERM-AG-015, TERM-ED-008
 * boundary: in=LogicalStateDiffProposalIdentity | out=AwaitingEditorPreviewCheckpoint(noModelContinuationOrDiskWrite) | does_not=callModelOrWriteDiskOrCompleteTurnOrResumeExecution | consumer=BR-AG-DATA-001,BR-SYS-STATE-008
 */
/// 为一个会改变已有 LogicalState 的 pending Diff 建立续片段检查点。创建卡片不等于预览成功：
/// checkpoint 只能处于 awaiting_ack，直到编辑器回报实际 sessionVersion/contentHash。
pub fn create_preview_checkpoint(
    conn: &Connection,
    task_run_id: &str,
    workspace_id: &str,
    session_id: &str,
    turn_id: &str,
    diff_id: &str,
    rel_path: &str,
) -> rusqlite::Result<()> {
    let run_matches: Option<String> = conn
        .query_row(
            "SELECT task_run_id FROM task_runs WHERE task_run_id=?1 AND workspace_id=?2 AND session_id=?3 AND status IN ('active','executing')",
            rusqlite::params![task_run_id, workspace_id, session_id],
            |row| row.get(0),
        )
        .optional()?;
    if run_matches.is_none()
        && !confirmed_bundle_checkpoint_owner(
            conn,
            task_run_id,
            workspace_id,
            session_id,
            turn_id,
            rel_path,
            None,
        )?
    {
        return Err(rusqlite::Error::InvalidParameterName(
            "preview checkpoint requires the active task run".to_string(),
        ));
    }
    conn.execute(
        "INSERT INTO task_preview_checkpoints \
         (diff_id, task_run_id, workspace_id, session_id, turn_id, rel_path, status, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'awaiting_ack', ?7)",
        rusqlite::params![
            diff_id,
            task_run_id,
            workspace_id,
            session_id,
            turn_id,
            rel_path,
            now_millis()
        ],
    )?;
    Ok(())
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-GUARD-AG-AG-TURN-005, BR-AG-DATA-001-GUARD-AG-AG-TURN-005
 * type:     GUARD
 * chain:    AG-TURN, DE-DIFF, ED-EDIT
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-001
 * term_ref: TERM-AG-015, TERM-ED-008
 * boundary: in=EditorAppliedLogicalStateVersionHash | out=AcknowledgedPreviewCheckpoint(rejectsWrongSessionTurnDiffPathOrTerminalDiff) | consumer=BR-AG-DATA-001,BR-SYS-STATE-008
 */
/// 接收真实 ED LogicalState 预览回执。只接受对应 pending Diff 的第一份回执；模型文本、卡片显示态
/// 和旧快照均不能伪造此转移。
pub fn acknowledge_preview_checkpoint(
    conn: &Connection,
    checkpoint: &PreviewCheckpoint,
) -> rusqlite::Result<()> {
    let pending_diff: Option<String> = conn
        .query_row(
            "SELECT d.diff_id FROM pending_diffs d \
             JOIN task_runs r ON r.workspace_id=d.workspace_id \
             WHERE d.diff_id=?1 AND d.status='pending' AND r.task_run_id=?2 \
             AND d.workspace_id=?3 AND d.rel_path=?4 AND r.session_id=?5 AND r.status IN ('active','executing')",
            rusqlite::params![checkpoint.diff_id, checkpoint.task_run_id, checkpoint.workspace_id, checkpoint.rel_path, checkpoint.session_id],
            |row| row.get(0),
        )
        .optional()?;
    if pending_diff.is_none()
        && !confirmed_bundle_checkpoint_owner(
            conn,
            &checkpoint.task_run_id,
            &checkpoint.workspace_id,
            &checkpoint.session_id,
            &checkpoint.turn_id,
            &checkpoint.rel_path,
            Some(&checkpoint.diff_id),
        )?
    {
        return Err(rusqlite::Error::InvalidParameterName(
            "preview acknowledgement requires a pending diff".to_string(),
        ));
    }
    let changed = conn.execute(
        "UPDATE task_preview_checkpoints SET status='acknowledged', session_version=?1, content_hash=?2, acknowledged_at=?3 \
         WHERE diff_id=?4 AND task_run_id=?5 AND workspace_id=?6 AND session_id=?7 AND turn_id=?8 AND rel_path=?9 \
         AND status='awaiting_ack'",
        rusqlite::params![
            checkpoint.session_version as i64,
            checkpoint.content_hash,
            now_millis(),
            checkpoint.diff_id,
            checkpoint.task_run_id,
            checkpoint.workspace_id,
            checkpoint.session_id,
            checkpoint.turn_id,
            checkpoint.rel_path,
        ],
    )?;
    if changed != 1 {
        return Err(rusqlite::Error::InvalidParameterName(
            "preview acknowledgement does not match an awaiting checkpoint".to_string(),
        ));
    }
    Ok(())
}

// A confirmed resource operation can be active while its TaskRun projection is still waiting.
// Only the exact live turn/decision/plan/bundle may bridge that projection boundary.
fn confirmed_bundle_checkpoint_owner(
    conn: &Connection,
    run: &str,
    workspace: &str,
    session: &str,
    turn: &str,
    path: &str,
    diff: Option<&str>,
) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM task_runs r \
        JOIN agent_turns t ON t.task_run_id=r.task_run_id \
        JOIN workspace_operation_plans p ON p.task_run_id=r.task_run_id AND p.source_turn_id=t.turn_id \
        JOIN create_document_bundles b ON b.plan_id=p.plan_id AND b.operation_id=p.operation_id \
        JOIN decision_requests d ON d.request_id=p.decision_request_id AND d.task_run_id=r.task_run_id \
        WHERE r.task_run_id=?1 AND r.workspace_id=?2 AND r.session_id=?3 AND r.status IN ('waiting','active','executing') \
        AND t.turn_id=?4 AND t.session_id=?3 AND t.workspace_id=?2 AND t.status='draft' \
        AND p.workspace_id=?2 AND p.status IN ('completed','awaiting_content') \
        AND b.workspace_id=?2 AND b.target_rel_path=?5 AND b.status IN ('projecting_initial_diff','initial_diff_pending') \
        AND d.status='resolved' AND d.outcome='confirm' AND (?6 IS NULL OR (b.initial_diff_id=?6 \
        AND EXISTS(SELECT 1 FROM pending_diffs x WHERE x.diff_id=?6 AND x.workspace_id=?2 AND x.rel_path=?5 AND x.status='pending'))))",
        rusqlite::params![run,workspace,session,turn,path,diff], |row| row.get(0))
}

/// 读取已确认但尚未消费的 checkpoint，供续片段入口先比对新采集的 OpenDocSnapshot。
pub fn acknowledged_preview_checkpoint(
    conn: &Connection,
    task_run_id: &str,
    workspace_id: &str,
    session_id: &str,
    diff_id: &str,
) -> rusqlite::Result<Option<PreviewCheckpoint>> {
    conn.query_row(
        "SELECT diff_id, task_run_id, workspace_id, session_id, turn_id, rel_path, session_version, content_hash \
         FROM task_preview_checkpoints WHERE diff_id=?1 AND task_run_id=?2 AND workspace_id=?3 AND session_id=?4 \
         AND status='acknowledged'",
        rusqlite::params![diff_id, task_run_id, workspace_id, session_id],
        |row| {
            Ok(PreviewCheckpoint {
                diff_id: row.get(0)?,
                task_run_id: row.get(1)?,
                workspace_id: row.get(2)?,
                session_id: row.get(3)?,
                turn_id: row.get(4)?,
                rel_path: row.get(5)?,
                session_version: row.get::<_, i64>(6)? as u64,
                content_hash: row.get(7)?,
            })
        },
    )
    .optional()
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-GUARD-AG-AG-TURN-006, BR-AG-DATA-001-GUARD-AG-AG-TURN-006
 * type:     GUARD
 * chain:    AG-TURN, ED-EDIT
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-001
 * term_ref: TERM-AG-015, TERM-ED-008
 * boundary: in=FreshOpenDocSnapshotMatchingAcknowledgedPreviewCheckpoint | out=SameTaskRunContinuationIdentity(consumedExactlyOnceNoBackgroundQueue) | consumer=BR-AG-DATA-001,BR-SYS-STATE-008
 */
/// 消费一次已确认预览检查点，授权同一 TaskRun 的下一 AgentTurn。必须再次传入和 Ack 完全一致的
/// fresh LogicalState 基线；这切断旧 AgentReadContext 与新 Diff 的联系。
pub fn begin_preview_continuation(
    conn: &Connection,
    checkpoint: &PreviewCheckpoint,
) -> rusqlite::Result<Option<String>> {
    let changed = conn.execute(
        "UPDATE task_preview_checkpoints SET status='consumed', consumed_at=?1 \
         WHERE diff_id=?2 AND task_run_id=?3 AND workspace_id=?4 AND session_id=?5 AND turn_id=?6 AND rel_path=?7 \
         AND session_version=?8 AND content_hash=?9 AND status='acknowledged' \
         AND EXISTS (SELECT 1 FROM task_runs r WHERE r.task_run_id=?3 AND r.workspace_id=?4 AND r.session_id=?5 AND r.status IN ('active','executing')) \
         AND EXISTS (SELECT 1 FROM pending_diffs d WHERE d.diff_id=?2 AND d.workspace_id=?4 AND d.rel_path=?7 AND d.status='pending')",
        rusqlite::params![
            now_millis(),
            checkpoint.diff_id,
            checkpoint.task_run_id,
            checkpoint.workspace_id,
            checkpoint.session_id,
            checkpoint.turn_id,
            checkpoint.rel_path,
            checkpoint.session_version as i64,
            checkpoint.content_hash,
        ],
    )?;
    if changed == 1 {
        let created_ids = preview_created_block_ids(conn, &checkpoint.diff_id).unwrap_or_default();
        let steps_json: String = conn
            .query_row(
                "SELECT steps_json FROM task_runs WHERE task_run_id=?1",
                rusqlite::params![checkpoint.task_run_id],
                |row| row.get(0),
            )
            .unwrap_or_else(|_| "[]".to_string());
        let mut steps: Vec<serde_json::Value> =
            serde_json::from_str(&steps_json).unwrap_or_default();
        steps.push(serde_json::json!({
            "kind": "content_chunk",
            "diffId": checkpoint.diff_id,
            "relPath": checkpoint.rel_path,
            "createdBlockIds": created_ids,
            "sessionVersion": checkpoint.session_version,
            "contentHash": checkpoint.content_hash,
            "status": "previewed",
        }));
        let steps_json = serde_json::to_string(&steps).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "UPDATE task_runs SET updated_at=?1, steps_json=?2 WHERE task_run_id=?3",
            rusqlite::params![now_millis(), steps_json, checkpoint.task_run_id],
        )?;
        Ok(Some(checkpoint.task_run_id.clone()))
    } else {
        Ok(None)
    }
}

/// 仅允许“有可复用进度（预览块/已验证锚点/待回执预览）、无未决裁决、仍 active”的 TaskRun 被显式续跑。
pub fn begin_resume_task_run(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<Option<String>> {
    let status: Option<String> = conn
        .query_row(
            "SELECT status FROM task_runs WHERE task_run_id=?1 AND workspace_id=?2 AND session_id=?3",
            rusqlite::params![task_run_id, workspace_id, session_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(status) = status else {
        return Ok(None);
    };
    if !matches!(status.as_str(), "active" | "executing" | "interrupted") {
        return Ok(None);
    }
    let has_progress = preview_chunk_count(conn, task_run_id) > 0
        || !verified_anchors(conn, task_run_id)?.is_empty()
        || has_preview_checkpoint(conn, task_run_id)?
        || has_unfinished_working_plan(conn, workspace_id, session_id, task_run_id)?
        || completed_tool_step_count(conn, workspace_id, session_id, task_run_id)? > 0;
    if !has_progress {
        return Ok(None);
    }
    let pending_decisions: i64 = conn.query_row(
        "SELECT COUNT(*) FROM decision_requests WHERE task_run_id=?1 AND status='proposed'",
        rusqlite::params![task_run_id],
        |row| row.get(0),
    )?;
    if pending_decisions > 0 {
        return Ok(None);
    }
    conn.execute(
        "UPDATE task_runs SET status=CASE WHEN status='interrupted' THEN 'active' ELSE status END, updated_at=?1 WHERE task_run_id=?2",
        rusqlite::params![now_millis(), task_run_id],
    )?;
    Ok(Some(task_run_id.to_string()))
}

/// 工作计划的只读快照（事件流权威，不依赖 task_plan_steps 空表）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkingPlanSnapshot {
    pub revision: u64,
    pub goal: String,
    pub steps: Vec<String>,
    pub shared_facts: Vec<String>,
}

impl WorkingPlanSnapshot {
    pub fn done_count(&self) -> usize {
        self.steps
            .iter()
            .filter(|step| step.trim_start().to_ascii_lowercase().starts_with("[done]"))
            .count()
    }

    pub fn unfinished_steps(&self) -> Vec<&str> {
        self.steps
            .iter()
            .filter(|step| {
                let lower = step.trim_start().to_ascii_lowercase();
                lower.starts_with("[in_progress]")
                    || lower.starts_with("[pending]")
                    || lower.starts_with("[blocked]")
            })
            .map(String::as_str)
            .collect()
    }

    pub fn render_compact_lines(&self) -> String {
        let mut lines = vec![format!(
            "plan(rev={}): {} ({}/{} done)",
            self.revision,
            self.goal,
            self.done_count(),
            self.steps.len()
        )];
        for step in &self.steps {
            lines.push(format!("  - {step}"));
        }
        if !self.shared_facts.is_empty() {
            lines.push("sharedFacts:".to_string());
            for fact in &self.shared_facts {
                lines.push(format!("  * {fact}"));
            }
        }
        lines.join("\n")
    }

    fn plan_targets(&self) -> Vec<String> {
        let mut targets = Vec::new();
        for step in &self.steps {
            let Some(start) = step.rfind(" (") else { continue };
            let Some(inner) = step[start + 2..].strip_suffix(')') else {
                continue;
            };
            for target in inner.split(',') {
                let target = target.trim();
                if !target.is_empty() && !targets.iter().any(|seen| seen == target) {
                    targets.push(target.to_string());
                }
            }
        }
        targets
    }
}

fn session_route_events(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<ProjectionEvent>> {
    let mut statement = conn.prepare(
        "SELECT e.event_id, e.turn_id, e.seq, e.kind, e.payload_json, e.occurred_at \
         FROM agent_turn_events e JOIN agent_turns t ON t.turn_id=e.turn_id \
         WHERE e.workspace_id=?1 AND e.session_id=?2 AND e.kind='route_updated' \
         ORDER BY e.occurred_at ASC, e.turn_id ASC, e.seq ASC",
    )?;
    let rows = statement.query_map(rusqlite::params![workspace_id, session_id], |row| {
        let payload_json: String = row.get(4)?;
        Ok(ProjectionEvent {
            event_id: row.get(0)?,
            turn_id: row.get(1)?,
            seq: row.get(2)?,
            kind: row.get(3)?,
            payload: serde_json::from_str(&payload_json).unwrap_or(serde_json::Value::Null),
            occurred_at: row.get(5)?,
        })
    })?;
    rows.collect()
}

/// 从事件流提取最新结构化工作计划（`route_updated`），绝不被高 revision 的空 steps 覆盖。
pub fn extract_latest_working_plan(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: Option<&str>,
) -> rusqlite::Result<Option<WorkingPlanSnapshot>> {
    let events = match task_run_id {
        Some(task_run_id) => projection_events(conn, workspace_id, session_id, task_run_id)?,
        None => session_route_events(conn, workspace_id, session_id)?,
    };
    let latest = events
        .iter()
        .rev()
        .find(|event| event.kind == "route_updated" && is_structured_working_plan_route(event));
    Ok(latest.map(|event| {
        let payload = &event.payload;
        let shared_facts = payload
            .get("sharedFacts")
            .and_then(serde_json::Value::as_array)
            .map(|facts| {
                facts
                    .iter()
                    .filter_map(serde_json::Value::as_str)
                    .map(str::trim)
                    .filter(|fact| !fact.is_empty())
                    .map(str::to_string)
                    .take(8)
                    .collect()
            })
            .unwrap_or_default();
        WorkingPlanSnapshot {
            revision: payload
                .get("revision")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0),
            goal: payload
                .get("summary")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
                .to_string(),
            steps: route_step_labels(event)
                .iter()
                .map(|step| step.to_string())
                .collect(),
            shared_facts,
        }
    }))
}

/// 计划是否仍有未完成步骤（[in_progress]/[pending]/[blocked]）。
pub fn has_unfinished_working_plan(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<bool> {
    Ok(extract_latest_working_plan(conn, workspace_id, session_id, Some(task_run_id))?
        .is_some_and(|plan| !plan.unfinished_steps().is_empty()))
}

/// 已完成工具步数（成功 tool_result 事件计数），用于判断“已读取/分析但尚未产出预览”的进度。
pub fn completed_tool_step_count(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<usize> {
    let events = projection_events(conn, workspace_id, session_id, task_run_id)?;
    Ok(events
        .iter()
        .filter(|event| {
            event.kind == "tool_result"
                && event
                    .payload
                    .get("success")
                    .and_then(serde_json::Value::as_bool)
                    == Some(true)
        })
        .count())
}

/// 汇总会话级冻结态：旧检查点底稿 + 事件流计划/共享口径 + 锚点 + 磁盘存在性 + 重启作废提示。
pub fn collect_pinned_runtime_state(
    conn: &Connection,
    ws_root: &std::path::Path,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<crate::ag::compaction::PinnedRuntimeState> {
    let checkpoint = super::history::load_session_checkpoint(conn, workspace_id, session_id)?;
    let mut state: crate::ag::compaction::PinnedRuntimeState = checkpoint
        .as_ref()
        .and_then(|record| {
            serde_json::from_str::<crate::ag::compaction::PinnedRuntimeState>(
                &record.pinned_state_json,
            )
            .ok()
        })
        .unwrap_or_default();

    if let Some(plan) = extract_latest_working_plan(conn, workspace_id, session_id, None)? {
        state.plan_compact_lines = Some(plan.render_compact_lines());
        state.shared_facts = plan.shared_facts.iter().take(8).cloned().collect();
        let mut verified: Vec<String> = Vec::new();
        for target in plan.plan_targets() {
            if verified.len() >= 8 {
                break;
            }
            if let Ok(path) = crate::workspace::resolve_in_workspace(ws_root, &target) {
                if path.exists() && !verified.iter().any(|seen| seen == &target) {
                    verified.push(target);
                }
            }
        }
        state.disk_verified_paths = verified;
    }

    let latest_run: Option<String> = conn
        .query_row(
            "SELECT task_run_id FROM task_runs WHERE workspace_id=?1 AND session_id=?2 \
             ORDER BY updated_at DESC LIMIT 1",
            rusqlite::params![workspace_id, session_id],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(task_run_id) = latest_run.as_deref() {
        state.verified_anchors = verified_anchors(conn, task_run_id)?
            .into_iter()
            .map(|anchor| crate::ag::compaction::PinnedAnchorRef {
                rel_path: anchor.rel_path,
                block_id: anchor.block_id,
                fingerprint: anchor.fingerprint,
                session_version: anchor.base_version,
                label: anchor.label,
            })
            .collect();
    }

    if state.disk_verified_paths.len() < 8 {
        let mut stmt = conn.prepare(
            "SELECT rel_path FROM pending_diffs \
             WHERE workspace_id=?1 AND chat_session_id=?2 AND status IN ('pending','accepted') \
             ORDER BY created_at DESC LIMIT 8",
        )?;
        let rows = stmt.query_map(rusqlite::params![workspace_id, session_id], |row| {
            row.get::<_, String>(0)
        })?;
        for rel_path in rows.flatten() {
            if state.disk_verified_paths.len() >= 8 {
                break;
            }
            if state.disk_verified_paths.iter().any(|seen| seen == &rel_path) {
                continue;
            }
            if let Ok(path) = crate::workspace::resolve_in_workspace(ws_root, &rel_path) {
                if path.exists() {
                    state.disk_verified_paths.push(rel_path);
                }
            }
        }
    }

    let mut expired_stmt = conn.prepare(
        "SELECT rel_path FROM pending_diffs \
         WHERE workspace_id=?1 AND chat_session_id=?2 AND status='expired' \
           AND terminal_reason='abnormal_exit' ORDER BY created_at DESC LIMIT 8",
    )?;
    let expired: Vec<String> = expired_stmt
        .query_map(rusqlite::params![workspace_id, session_id], |row| {
            row.get::<_, String>(0)
        })?
        .flatten()
        .collect();
    if !expired.is_empty() {
        state.discarded_draft_note = Some(format!(
            "以下未保存草稿已在重启时按安全规则作废，请从当前 [in_progress]/[pending] 步骤重新生成：{}",
            expired.join(", ")
        ));
    }
    Ok(state)
}

/// AG-SESSION-INFINITY-01 §2.5 · 组装确定性 `[TASK RESUME — DATA ONLY]` 分段（兼容旧调用，不做磁盘对账）。
pub fn build_resume_sections(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<Vec<String>> {
    build_resume_sections_with_disk_check(conn, None, workspace_id, session_id, task_run_id)
}

/// 续跑包（磁盘对账版）：检查点摘要 + 冻结态 + 事件流计划 + 未决 Diff + 磁盘现实检查。
/// 纯只读查询，绝不改动任务状态（BR-SYS-STATE-008）。
pub fn build_resume_sections_with_disk_check(
    conn: &Connection,
    ws_root: Option<&std::path::Path>,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let mut sections: Vec<String> = Vec::new();
    let checkpoint = super::history::load_session_checkpoint(conn, workspace_id, session_id)?;
    let pinned_state: Option<crate::ag::compaction::PinnedRuntimeState> = checkpoint.as_ref().and_then(
        |record| {
            serde_json::from_str::<crate::ag::compaction::PinnedRuntimeState>(
                &record.pinned_state_json,
            )
            .ok()
        },
    );
    if let Some(checkpoint) = checkpoint.as_ref() {
        let summary: String = checkpoint.summary_md.chars().take(1_200).collect();
        sections.push(format!(
            "[CHECKPOINT — 最近一次 L2 压缩摘要（覆盖至回合 {:?}）]\n{}",
            checkpoint.covered_through_turn_id, summary
        ));
        if let Some(block) = pinned_state.as_ref().and_then(|state| {
            crate::ag::compaction::render_pinned_runtime_state(
                state,
                crate::ag::compaction::PINNED_STATE_DEFAULT_MAX_CHARS,
            )
        }) {
            sections.push(format!("[PINNED RUNTIME STATE]\n{block}"));
        }
    }

    let plan = extract_latest_working_plan(conn, workspace_id, session_id, Some(task_run_id))?;
    if let Some(plan) = plan.as_ref() {
        let mut body = plan.steps.join("\n");
        if !plan.shared_facts.is_empty() {
            body.push_str("\nsharedFacts:\n");
            body.push_str(
                &plan
                    .shared_facts
                    .iter()
                    .map(|fact| format!("  * {fact}"))
                    .collect::<Vec<_>>()
                    .join("\n"),
            );
        }
        if !body.is_empty() {
            sections.push(format!("[PLAN STEPS — 宿主计划进度（事件流权威）]\n{body}"));
        }
    } else {
        let plan_id: Option<String> = conn
            .query_row(
                "SELECT plan_id FROM task_plans WHERE task_run_id=?1 ORDER BY updated_at DESC LIMIT 1",
                rusqlite::params![task_run_id],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(plan_id) = plan_id {
            let mut stmt = conn.prepare(
                "SELECT seq, kind, label, status FROM task_plan_steps WHERE plan_id=?1 ORDER BY seq ASC",
            )?;
            let rows = stmt.query_map(rusqlite::params![plan_id], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })?;
            let steps: Vec<String> = rows
                .flatten()
                .map(|(seq, kind, label, status)| format!("{seq}. [{status}] {label}（{kind}）"))
                .collect();
            if !steps.is_empty() {
                sections.push(format!("[PLAN STEPS — 宿主计划进度]\n{}", steps.join("\n")));
            }
        }
    }

    let mut diff_stmt = conn.prepare(
        "SELECT diff_id, rel_path, status FROM pending_diffs \
         WHERE workspace_id=?1 AND (task_run_id=?2 OR chat_session_id=?3) \
           AND status IN ('pending','accepted') \
         ORDER BY created_at DESC LIMIT 5",
    )?;
    let rows = diff_stmt.query_map(rusqlite::params![workspace_id, task_run_id, session_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;
    let diffs: Vec<String> = rows
        .flatten()
        .map(|(diff_id, rel_path, status)| format!("- {rel_path} [{status}] {diff_id}"))
        .collect();
    if !diffs.is_empty() {
        sections.push(format!(
            "[PENDING DIFFS — 未裁决/已接受未保存卡片]\n{}",
            diffs.join("\n")
        ));
    }

    if let Some(root) = ws_root {
        let mut reality: Vec<String> = Vec::new();
        let mut verified_paths: Vec<String> = Vec::new();
        if let Some(state) = pinned_state.as_ref() {
            verified_paths.extend(state.disk_verified_paths.iter().cloned());
        }
        if let Some(plan) = plan.as_ref() {
            verified_paths.extend(plan.plan_targets());
        }
        for rel_path in verified_paths {
            if reality.len() >= 8 {
                break;
            }
            if let Ok(path) = crate::workspace::resolve_in_workspace(root, &rel_path) {
                if path.exists() && !reality.iter().any(|line| line.starts_with(&format!("- {rel_path}"))) {
                    reality.push(format!("- {rel_path}：已落盘，直接复用勿重复创建"));
                }
            }
        }
        let mut expired_stmt = conn.prepare(
            "SELECT rel_path FROM pending_diffs \
             WHERE workspace_id=?1 AND (task_run_id=?2 OR chat_session_id=?3) \
               AND status='expired' AND terminal_reason='abnormal_exit' \
             ORDER BY created_at DESC LIMIT 8",
        )?;
        let expired: Vec<String> = expired_stmt
            .query_map(
                rusqlite::params![workspace_id, task_run_id, session_id],
                |row| row.get::<_, String>(0),
            )?
            .flatten()
            .collect();
        for rel_path in expired {
            if reality.len() >= 12 {
                break;
            }
            reality.push(format!(
                "- {rel_path}：未保存草稿已在重启时按安全规则作废，请从当前 [in_progress]/[pending] 步骤重新生成"
            ));
        }
        if !reality.is_empty() {
            sections.push(format!(
                "[DISK REALITY CHECK — 磁盘现实对账]\n{}",
                reality.join("\n")
            ));
        }
    }
    Ok(sections)
}

/// 已预览完成的内容块数量（steps_json 中的 content_chunk 条目）。
pub fn preview_chunk_count(conn: &Connection, task_run_id: &str) -> usize {
    let steps_json: String = conn
        .query_row(
            "SELECT steps_json FROM task_runs WHERE task_run_id=?1",
            rusqlite::params![task_run_id],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "[]".to_string());
    serde_json::from_str::<Vec<serde_json::Value>>(&steps_json)
        .map(|steps| {
            steps
                .iter()
                .filter(|step| step.get("kind").and_then(|value| value.as_str()) == Some("content_chunk"))
                .count()
        })
        .unwrap_or(0)
}

/// 读取已确认预览 diff 的 block_ops 新块 id，用于续跑轮告知模型上一块实际创建了什么。
pub fn preview_created_block_ids(
    conn: &Connection,
    diff_id: &str,
) -> rusqlite::Result<Vec<String>> {
    let style_ops: Option<String> = conn
        .query_row(
            "SELECT p.style_ops FROM diff_payloads p              JOIN pending_diffs d ON d.payload_ref=p.payload_ref              WHERE d.diff_id=?1",
            rusqlite::params![diff_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(style_ops) = style_ops else {
        return Ok(Vec::new());
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&style_ops) else {
        return Ok(Vec::new());
    };
    let Some(operations) = parsed
        .get("payload")
        .and_then(|payload| payload.get("operations"))
        .and_then(serde_json::Value::as_array)
    else {
        return Ok(Vec::new());
    };
    let mut ids: Vec<String> = Vec::new();
    for operation in operations {
        let op = operation
            .get("op")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        if !matches!(op, "insert_before" | "insert_after" | "append") {
            continue;
        }
        if let Some(block_id) = operation
            .pointer("/afterNode/attrs/blockId")
            .and_then(serde_json::Value::as_str)
        {
            if !ids.iter().any(|existing| existing == block_id) {
                ids.push(block_id.to_string());
            }
        }
    }
    Ok(ids)
}

fn anchor_from_step(step: &serde_json::Value) -> Option<VerifiedAnchor> {
    if step.get("kind").and_then(serde_json::Value::as_str) != Some("verified_anchor") {
        return None;
    }
    Some(VerifiedAnchor {
        rel_path: step.get("relPath")?.as_str()?.to_string(),
        block_id: step.get("blockId")?.as_str()?.to_string(),
        node_type: step
            .get("nodeType")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
        fingerprint: step
            .get("fingerprint")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
        base_version: step
            .get("baseVersion")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0),
        content_hash: step
            .get("contentHash")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
        label: step
            .get("label")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
    })
}

/// 记录 read_doc(blocks) 已验证的锚点；只服务同一 TaskRun 的后续回合。
/// 同一 (relPath, blockId) 以最新一次为准并移到队尾；最多保留 20 条，不携正文。
pub fn record_verified_anchors(
    conn: &Connection,
    task_run_id: &str,
    workspace_id: &str,
    session_id: &str,
    anchors: &[VerifiedAnchor],
) -> rusqlite::Result<()> {
    if anchors.is_empty() {
        return Ok(());
    }
    let active: Option<String> = conn
        .query_row(
            "SELECT task_run_id FROM task_runs WHERE task_run_id=?1 AND workspace_id=?2 AND session_id=?3 AND status IN ('active','executing')",
            rusqlite::params![task_run_id, workspace_id, session_id],
            |row| row.get(0),
        )
        .optional()?;
    if active.is_none() {
        return Ok(());
    }
    let steps_json: String = conn
        .query_row(
            "SELECT steps_json FROM task_runs WHERE task_run_id=?1",
            rusqlite::params![task_run_id],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "[]".to_string());
    let mut steps: Vec<serde_json::Value> =
        serde_json::from_str(&steps_json).unwrap_or_default();
    for anchor in anchors {
        if anchor.rel_path.is_empty() || anchor.block_id.is_empty() {
            continue;
        }
        steps.retain(|step| {
            anchor_from_step(step).is_none_or(|existing| {
                existing.rel_path != anchor.rel_path || existing.block_id != anchor.block_id
            })
        });
        steps.push(serde_json::json!({
            "kind": "verified_anchor",
            "relPath": anchor.rel_path,
            "blockId": anchor.block_id,
            "nodeType": anchor.node_type,
            "fingerprint": anchor.fingerprint,
            "baseVersion": anchor.base_version,
            "contentHash": anchor.content_hash,
            "label": anchor.label,
            "recordedAt": now_millis(),
        }));
    }
    let anchor_count = steps
        .iter()
        .filter(|step| {
            step.get("kind").and_then(serde_json::Value::as_str) == Some("verified_anchor")
        })
        .count();
    if anchor_count > 20 {
        let mut remove = anchor_count - 20;
        steps.retain(|step| {
            let is_anchor =
                step.get("kind").and_then(serde_json::Value::as_str) == Some("verified_anchor");
            if is_anchor && remove > 0 {
                remove -= 1;
                false
            } else {
                true
            }
        });
    }
    let steps_json = serde_json::to_string(&steps).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "UPDATE task_runs SET updated_at=?1, steps_json=?2 WHERE task_run_id=?3",
        rusqlite::params![now_millis(), steps_json, task_run_id],
    )?;
    Ok(())
}

/// 读取 TaskRun 已验证锚点；调用方必须再与当前文档版本/哈希比对后才可注入。
pub fn verified_anchors(
    conn: &Connection,
    task_run_id: &str,
) -> rusqlite::Result<Vec<VerifiedAnchor>> {
    let steps_json: String = conn
        .query_row(
            "SELECT steps_json FROM task_runs WHERE task_run_id=?1",
            rusqlite::params![task_run_id],
            |row| row.get(0),
        )
        .unwrap_or_else(|_| "[]".to_string());
    Ok(serde_json::from_str::<Vec<serde_json::Value>>(&steps_json)
        .unwrap_or_default()
        .iter()
        .filter_map(anchor_from_step)
        .collect())
}

/// 仅供正常回合收束使用：存在未消耗的预览检查点时，TaskRun 仍在等待本地事实，不能被标为 Completed。
pub fn has_pending_preview_checkpoint(
    conn: &Connection,
    task_run_id: &str,
) -> rusqlite::Result<bool> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM task_preview_checkpoints WHERE task_run_id=?1 AND status='awaiting_ack'",
        rusqlite::params![task_run_id],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

/// 是否已有任何技术预览回执（acknowledged/consumed 也算进度，但不是“待处理”）。
pub fn has_preview_checkpoint(conn: &Connection, task_run_id: &str) -> rusqlite::Result<bool> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM task_preview_checkpoints WHERE task_run_id=?1 AND status IN ('awaiting_ack','acknowledged','consumed')",
        rusqlite::params![task_run_id],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

fn latest_non_terminal_id(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<String>> {
    let mut stmt = conn.prepare(
        // 未完成任务只能经稳定 task_run_id 的显式 continuation 恢复；按 session 猜测复用会混合用户目标。
        "SELECT task_run_id, status FROM task_runs \
         WHERE workspace_id=?1 AND session_id=?2 AND status NOT IN \
         ('completed','failed','cancelled','interrupted') \
         ORDER BY updated_at DESC LIMIT 1",
    )?;
    stmt.query_row(rusqlite::params![workspace_id, session_id], |r| r.get(0))
        .optional()
}

/// 回合终态映射：完成且有未决 DecisionRequest → Waiting（裁决后由原 AgentTurn 恢复）；
/// 完成无未决裁决 → Completed；
/// 失败 → Failed；取消 → Cancelled。TaskRun 终态/Interrupted 不得被后到的 AgentTurn 结算覆写；
/// 提案（Diff）不再驱动 waiting_confirm（三层分离）。
pub(crate) fn settle_turn(
    conn: &Connection,
    task_run_id: &str,
    outcome: TurnOutcome,
) -> rusqlite::Result<TaskRunStatus> {
    let current_status = conn
        .query_row(
            "SELECT status FROM task_runs WHERE task_run_id=?1",
            rusqlite::params![task_run_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .and_then(|status| parse_run_status(&status));
    if let Some(
        status @ (TaskRunStatus::Completed
        | TaskRunStatus::Failed
        | TaskRunStatus::Cancelled
        | TaskRunStatus::Interrupted),
    ) = current_status
    {
        return Ok(status);
    }
    if matches!(outcome, TurnOutcome::Cancelled | TurnOutcome::Failed) {
        conn.execute(
            "UPDATE decision_requests SET status='resolved', outcome='cancel', resolved_at=?1 \
             WHERE task_run_id=?2 AND status='proposed'",
            rusqlite::params![now_millis(), task_run_id],
        )?;
    }
    let status = match outcome {
        TurnOutcome::Completed if has_pending_decision(conn, task_run_id)? => {
            TaskRunStatus::Waiting
        }
        TurnOutcome::Completed => TaskRunStatus::Completed,
        TurnOutcome::Partial if has_pending_decision(conn, task_run_id)? => TaskRunStatus::Waiting,
        TurnOutcome::Partial => TaskRunStatus::Active,
        TurnOutcome::Failed => TaskRunStatus::Failed,
        TurnOutcome::Cancelled => TaskRunStatus::Cancelled,
    };
    conn.execute(
        "UPDATE task_runs SET status=?1, updated_at=?2 WHERE task_run_id=?3",
        rusqlite::params![
            serde_json::to_string(&status).unwrap().trim_matches('"'),
            now_millis(),
            task_run_id
        ],
    )?;
    Ok(status)
}

/// 是否存在未决任务级裁决请求（decision_requests.status='proposed'）。
pub fn has_pending_decision(conn: &Connection, task_run_id: &str) -> rusqlite::Result<bool> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM decision_requests WHERE task_run_id=?1 AND status='proposed'",
        rusqlite::params![task_run_id],
        |r| r.get(0),
    )?;
    Ok(n > 0)
}

/// 最新未决任务级裁决请求（按 proposed_at 倒序）。
pub fn pending_decision(
    conn: &Connection,
    task_run_id: &str,
) -> rusqlite::Result<Option<DecisionRequestV1>> {
    let mut stmt = conn.prepare(
        "SELECT request_id, task_run_id, kind, payload_json, status, outcome, proposed_at, resolved_at \
         FROM decision_requests WHERE task_run_id=?1 AND status='proposed' \
         ORDER BY proposed_at DESC LIMIT 1",
    )?;
    let row = stmt
        .query_row(rusqlite::params![task_run_id], decision_row)
        .optional()?;
    Ok(row)
}

/// AG-1.0-TASKRUN-REWORK-IMP-RUNTIME-01 · 新消息 gate：返回本会话最新 run 上未决 DecisionRequest 的
/// request_id（若有）。存在时新回合入口必须拒绝（不得绕过待确认，A-AG-M-S-01 §2.2.2）。
pub fn latest_pending_decision_for_session(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Option<String>> {
    let mut stmt = conn.prepare(
        "SELECT d.request_id FROM decision_requests d \
         JOIN task_runs r ON r.task_run_id = d.task_run_id \
         WHERE r.workspace_id=?1 AND r.session_id=?2 AND r.status='waiting' AND d.status='proposed' \
         ORDER BY d.proposed_at DESC LIMIT 1",
    )?;
    stmt.query_row(rusqlite::params![workspace_id, session_id], |r| r.get(0))
        .optional()
}

/// 发起任务级裁决请求（TERM-AG-017）：INSERT + 置 task_run 为 waiting。
/// DecisionRequest 是任务等待的真实来源；TaskRun 只同步缓存 Waiting 投影。
pub const DECISION_KINDS: &[&str] = &["permission", "plan_choice", "scope", "manual_confirm"];

pub fn is_supported_decision_kind(kind: &str) -> bool {
    DECISION_KINDS.contains(&kind)
}

fn frozen_scope_targets(
    kind: &str,
    payload: &serde_json::Value,
) -> rusqlite::Result<Option<Vec<String>>> {
    if kind != "scope" {
        if payload
            .get("targetPaths")
            .is_some_and(|value| !value.is_null())
        {
            return Err(rusqlite::Error::InvalidParameterName(
                "targetPaths requires kind=scope".to_string(),
            ));
        }
        return Ok(None);
    }
    let paths = payload
        .get("targetPaths")
        .and_then(|value| value.as_array())
        .filter(|paths| !paths.is_empty())
        .ok_or_else(|| {
            rusqlite::Error::InvalidParameterName(
                "scope decision requires frozen targetPaths".to_string(),
            )
        })?;
    let mut normalized = std::collections::BTreeSet::new();
    for path in paths {
        let path = path
            .as_str()
            .filter(|path| !path.trim().is_empty())
            .ok_or_else(|| {
                rusqlite::Error::InvalidParameterName(
                    "scope decision targetPaths must be non-empty strings".to_string(),
                )
            })?;
        normalized.insert(path.to_string());
    }
    Ok(Some(normalized.into_iter().collect()))
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-001, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-001
 * type:     EFFECT
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-003
 * term_ref: TERM-AG-015, TERM-AG-017, TERM-AG-019
 * boundary: in=ActiveOrActivityObservedTaskRunProjectionIdentityAndValidatedDecisionPayload | out=PersistedProposedDecisionRequestAndWaitingTaskProjectionCache | effect=workspaceDb | does_not=treatDecisionResolutionAloneAsActivityAppendScopeTargetsBeforeConfirmScheduleWorkOrReplaceTurnEventProjection | consumer=BR-AG-DATA-003,BR-SYS-STATE-008
 */
pub fn propose_decision(
    conn: &Connection,
    task_run_id: &str,
    kind: &str,
    payload: serde_json::Value,
) -> rusqlite::Result<DecisionRequestV1> {
    if !is_supported_decision_kind(kind) {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "unsupported decision kind: {kind}"
        )));
    }
    frozen_scope_targets(kind, &payload)?;
    let run = load_task_run(conn, task_run_id)?.ok_or_else(|| {
        rusqlite::Error::InvalidParameterName(format!("unknown task run: {task_run_id}"))
    })?;
    // confirm 只解除等待，控制缓存保持 Waiting；恢复回合的真实 provider/tool 事件
    // 已使 TurnEvent 投影回到 Active。第二次裁决应读取这份事实，而不是要求缓存
    // 在 waitResolved 时提前伪造 Active。
    let activity_observed = if run.status == TaskRunStatus::Waiting {
        rebuild_task_projection(conn, &run.workspace_id, &run.session_id, task_run_id)?
            .is_some_and(|projection| projection.status == TaskRunProjectionStatusV2::Active)
    } else {
        false
    };
    if run.status != TaskRunStatus::Active && !activity_observed {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "task run is not active: {task_run_id}"
        )));
    }
    if has_pending_decision(conn, task_run_id)? {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "task run already has a pending decision: {task_run_id}"
        )));
    }
    let request_id = format!("decision-{}-{}", task_run_id, uuid::Uuid::new_v4());
    let now = now_millis();
    conn.execute(
        "INSERT INTO decision_requests (request_id, task_run_id, kind, payload_json, status, outcome, proposed_at, resolved_at) \
         VALUES (?1, ?2, ?3, ?4, 'proposed', NULL, ?5, NULL)",
        rusqlite::params![request_id, task_run_id, kind, payload.to_string(), now],
    )?;
    conn.execute(
        "UPDATE task_runs SET status='waiting', updated_at=?1 WHERE task_run_id=?2",
        rusqlite::params![now, task_run_id],
    )?;
    Ok(DecisionRequestV1 {
        request_id,
        task_run_id: task_run_id.to_string(),
        kind: kind.to_string(),
        payload,
        status: DecisionRequestStatus::Proposed,
        outcome: None,
        proposed_at: now,
        resolved_at: None,
    })
}

#[cfg(test)]
pub(crate) fn resolve_decision(
    conn: &Connection,
    request_id: &str,
    outcome: &str,
) -> rusqlite::Result<(String, TaskRunStatus, bool)> {
    resolve_decision_with_scope_targets(conn, request_id, outcome, None)
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002, BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002
 * type:     EFFECT
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-SYS-STATE-008, BR-AG-DATA-003
 * term_ref: TERM-AG-015, TERM-AG-017, TERM-AG-019
 * boundary: in=DecisionRequestOutcomeAndRevalidatedFrozenScopeTargets | out=ResolvedDecisionTaskRunStatusAndAtomicExplicitEditTargetSetAppend | effect=workspaceDb | does_not=appendOnCancelMismatchOrReplayWithDifferentOutcome | consumer=BR-AG-DATA-003,BR-SYS-STATE-008
 */
/// 裁决任务级请求：confirm 只解除等待条件并恢复原 AgentTurn，cancel 终结该路线。
/// scope confirm 与 ExplicitEditTargetSet 追加在同一事务内完成；后续活动仍须由真实回合事件证明。
pub(crate) fn resolve_decision_with_scope_targets(
    conn: &Connection,
    request_id: &str,
    outcome: &str,
    confirmed_scope_targets: Option<&[String]>,
) -> rusqlite::Result<(String, TaskRunStatus, bool)> {
    if outcome != "confirm" && outcome != "cancel" {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "unsupported decision outcome: {outcome}"
        )));
    }
    let tx = conn.unchecked_transaction()?;
    let (task_run_id, kind, payload_json, decision_status, resolved_outcome): (
        String,
        String,
        String,
        String,
        Option<String>,
    ) = tx.query_row(
        "SELECT task_run_id, kind, payload_json, status, outcome FROM decision_requests WHERE request_id=?1",
        rusqlite::params![request_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;
    if decision_status == "resolved" {
        if resolved_outcome.as_deref() != Some(outcome) {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let status: String = tx.query_row(
            "SELECT status FROM task_runs WHERE task_run_id=?1",
            rusqlite::params![&task_run_id],
            |r| r.get(0),
        )?;
        let result = parse_run_status(&status)
            .map(|status| (task_run_id, status, true))
            .ok_or(rusqlite::Error::InvalidQuery)?;
        tx.commit()?;
        return Ok(result);
    }
    if decision_status != "proposed" {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let payload: serde_json::Value =
        serde_json::from_str(&payload_json).map_err(|_| rusqlite::Error::InvalidQuery)?;
    let frozen_scope_targets = frozen_scope_targets(&kind, &payload)?;
    if kind == "scope" && outcome == "confirm" {
        let confirmed = confirmed_scope_targets.ok_or(rusqlite::Error::InvalidQuery)?;
        if frozen_scope_targets.as_deref() != Some(confirmed) {
            return Err(rusqlite::Error::InvalidQuery);
        }
    } else if confirmed_scope_targets.is_some() {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let now = now_millis();
    tx.execute(
        "UPDATE decision_requests SET status='resolved', outcome=?1, resolved_at=?2 WHERE request_id=?3",
        rusqlite::params![outcome, now, request_id],
    )?;
    let status = if outcome == "confirm" {
        // waitResolved 本身不能伪造 activityObserved；恢复原回合后的 provider/tool 事件才使投影 Active。
        TaskRunStatus::Waiting
    } else {
        TaskRunStatus::Cancelled
    };
    if outcome == "confirm" {
        if let Some(paths) = frozen_scope_targets.as_deref() {
            super::target_set::append_task_run_targets(
                &tx,
                &task_run_id,
                paths,
                super::target_set::SOURCE_SCOPE_DECISION,
                Some(request_id),
            )?;
        }
    }
    tx.execute(
        "UPDATE task_runs SET status=?1, updated_at=?2 WHERE task_run_id=?3",
        rusqlite::params![
            serde_json::to_string(&status).unwrap().trim_matches('"'),
            now,
            task_run_id
        ],
    )?;
    tx.commit()?;
    Ok((task_run_id, status, false))
}

/// 受控续片段入口：只允许使用刚刚确认的 DecisionRequest 继续其所属 TaskRun。
/// 不依赖“最近活动任务”排序，避免同会话存在其他任务时接错身份。
pub fn begin_confirmed_continuation(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
    decision_request_id: &str,
) -> rusqlite::Result<Option<String>> {
    let matched: Option<String> = conn
        .query_row(
            "SELECT r.task_run_id FROM task_runs r \
             JOIN decision_requests d ON d.task_run_id=r.task_run_id \
             WHERE r.task_run_id=?1 AND r.workspace_id=?2 AND r.session_id=?3 \
             AND r.status IN ('waiting','active','executing') AND d.request_id=?4 \
             AND d.status='resolved' AND d.outcome='confirm'",
            rusqlite::params![task_run_id, workspace_id, session_id, decision_request_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(ref id) = matched {
        conn.execute(
            "UPDATE task_runs SET updated_at=?1 WHERE task_run_id=?2",
            rusqlite::params![now_millis(), id],
        )?;
    }
    Ok(matched)
}

/// 同一 AgentTurn 的裁决恢复入口：confirm/cancel 均必须匹配已解决的 DecisionRequest 和所属任务身份。
/// cancel 只终止该 TaskRun 投影，不把原 AgentTurn 伪装成取消终态；模型仍可基于结果形成最终说明。
pub fn begin_resolved_decision_continuation(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
    decision_request_id: &str,
) -> rusqlite::Result<Option<String>> {
    let matched: Option<String> = conn
        .query_row(
            "SELECT r.task_run_id FROM task_runs r \
             JOIN decision_requests d ON d.task_run_id=r.task_run_id \
             WHERE r.task_run_id=?1 AND r.workspace_id=?2 AND r.session_id=?3 \
             AND d.request_id=?4 AND d.status='resolved' \
             AND ((d.outcome='confirm' AND r.status IN ('waiting','active','executing')) \
               OR (d.outcome='cancel' AND r.status='cancelled'))",
            rusqlite::params![task_run_id, workspace_id, session_id, decision_request_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(ref id) = matched {
        conn.execute(
            "UPDATE task_runs SET updated_at=?1 WHERE task_run_id=?2",
            rusqlite::params![now_millis(), id],
        )?;
    }
    Ok(matched)
}

pub fn resolved_decision_outcome(
    conn: &Connection,
    task_run_id: &str,
    decision_request_id: &str,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT outcome FROM decision_requests \
         WHERE task_run_id=?1 AND request_id=?2 AND status='resolved'",
        rusqlite::params![task_run_id, decision_request_id],
        |row| row.get(0),
    )
    .optional()
}

/**
 * @GOV
 * codes: BR-AG-DATA-004-QUERY-AG-AG-TURN-052, BR-SYS-STATE-008-QUERY-AG-AG-TURN-052
 * type: QUERY
 * chain: AG-TURN, WS-OPERATION
 * rules: BR-AG-DATA-004, BR-SYS-STATE-008
 * term_ref: TERM-AG-017, TERM-AG-015
 * boundary: in=OriginalWorkspaceSessionTurnTaskAndResolvedDecisionIdentity | out=IdentityBoundDecisionAndWorkspaceOperationEffectProjection | does_not=authorizeExecutionReadDocumentBodyInferSaveFromConfirmationOrRewriteTaskOutcome | consumer=BR-AG-DATA-004,BR-SYS-STATE-008
 */
/// 记录用户在决策卡上给出的澄清答案（`selectedLabel` / `freeformText`）。
/// 只写一次：已记录的答案不会被迟到重放覆盖，cancel 不写入。
pub(crate) fn persist_decision_answer(
    conn: &Connection,
    request_id: &str,
    answer: &serde_json::Value,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE decision_requests SET payload_json=json_set(payload_json,'$.resolvedAnswer',json(?1)) \
         WHERE request_id=?2 AND outcome='confirm' AND json_extract(payload_json,'$.resolvedAnswer') IS NULL",
        rusqlite::params![answer.to_string(), request_id],
    )?;
    Ok(())
}

pub(super) fn resolved_decision_receipt(
    conn: &Connection,
    workspace: &str,
    session: &str,
    turn: &str,
    run: &str,
    request: &str,
) -> Result<Option<serde_json::Value>, crate::ipc::IpcError> {
    use crate::ipc::IpcError;
    let db_error =
        |e: rusqlite::Error| IpcError::new("AG_TASK_DB_ERROR", &e.to_string(), true, false);
    let invalid = || {
        IpcError::new(
            "AG_TASK_CONTINUATION_INVALID",
            "裁决效果与原回合身份或执行版本不匹配，未恢复执行",
            false,
            false,
        )
    };
    let decision: Option<(String,Option<String>,Option<String>)> = conn.query_row(
        "SELECT d.outcome,json_extract(d.payload_json,'$.workspaceOperationPlanId'),json_extract(d.payload_json,'$.resolvedAnswer') FROM decision_requests d \
         JOIN task_runs r ON r.task_run_id=d.task_run_id JOIN agent_turns t ON t.task_run_id=r.task_run_id \
         WHERE r.workspace_id=?1 AND r.session_id=?2 AND t.turn_id=?3 AND t.workspace_id=?1 AND t.session_id=?2 \
         AND r.task_run_id=?4 AND d.request_id=?5 AND d.status='resolved'",
        rusqlite::params![workspace,session,turn,run,request], |row|Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
    ).optional().map_err(db_error)?;
    let Some((outcome, plan_id, answer_json)) = decision else {
        return Ok(None);
    };
    let mut fact = serde_json::json!({"version":"decision-result-v2","workspaceId":workspace,"sessionId":session,
        "turnId":turn,"taskRunId":run,"requestId":request,"outcome":outcome,
        "workspaceOperation":null,"readBackVerified":false});
    // 用户澄清答案只作为已发生的事实回传；解析失败时不伪造字段。
    if let Some(raw) = answer_json {
        if let Ok(answer) = serde_json::from_str::<serde_json::Value>(&raw) {
            fact["answer"] = answer;
        }
    }
    if let Some(plan_id) = plan_id {
        let plan = crate::workspace::operation::load_plan(conn, &plan_id)
            .map_err(db_error)?
            .ok_or_else(invalid)?;
        if plan.workspace_id != workspace
            || plan.task_run_id.as_deref() != Some(run)
            || plan.source_turn_id.as_deref() != Some(turn)
            || plan.decision_request_id.as_deref() != Some(request)
        {
            return Err(invalid());
        }
        let receipt = crate::workspace::operation::load_outcome(conn, &plan_id)?;
        if receipt.as_ref().is_some_and(|r| {
            r.plan_id != plan_id || Some(r.operation_id.as_str()) != plan.operation_id.as_deref()
        }) {
            return Err(invalid());
        }
        let mut content = serde_json::Value::Null;
        if let Some(bundle) =
            crate::workspace::operation::load_create_document_bundle(conn, &plan_id)
                .map_err(db_error)?
        {
            if bundle.target.workspace_id != workspace || bundle.operation_id != plan.operation_id {
                return Err(invalid());
            }
            let diff = if let Some(id) = bundle.initial_diff_id.as_deref() {
                conn.query_row("SELECT status,effect_status FROM pending_diffs WHERE diff_id=?1 AND workspace_id=?2 AND rel_path=?3",
                    rusqlite::params![id,workspace,bundle.target.rel_path],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?))).optional().map_err(db_error)?
            } else {
                None
            };
            let saved = bundle.status == "saved"
                && diff
                    .as_ref()
                    .is_some_and(|(s, e)| s == "accepted" && e == "saved");
            content = serde_json::json!({"bundleStatus":bundle.status,"targetPath":bundle.target.rel_path,
                "diffId":bundle.initial_diff_id,"diffStatus":diff.as_ref().map(|d|&d.0),
                "effectStatus":diff.as_ref().map(|d|&d.1),"saveVerified":saved});
        }
        let items:Vec<_>=plan.operation_items.iter().map(|item|serde_json::json!({
            "itemId":item.item_id,"kind":item.kind,"sourcePath":item.source_rel_path,"targetPath":item.target_rel_path,
        })).collect();
        fact["workspaceOperation"] = serde_json::json!({"planId":plan_id,"planStatus":plan.status,
            "operationId":plan.operation_id,"receipt":receipt,"items":items,"content":content});
    }
    Ok(Some(fact))
}

fn decision_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<DecisionRequestV1> {
    let payload_json: String = r.get(3)?;
    let status: String = r.get(4)?;
    let outcome: Option<String> = r.get(5)?;
    Ok(DecisionRequestV1 {
        request_id: r.get(0)?,
        task_run_id: r.get(1)?,
        kind: r.get(2)?,
        payload: serde_json::from_str(&payload_json).unwrap_or(serde_json::Value::Null),
        status: if status == "resolved" {
            DecisionRequestStatus::Resolved
        } else {
            DecisionRequestStatus::Proposed
        },
        outcome,
        proposed_at: r.get(6)?,
        resolved_at: r.get(7)?,
    })
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-007-EFFECT-AG-AG-TURN-047, BR-AG-STATE-001-EFFECT-AG-AG-TURN-047, BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-047
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-007, BR-AG-STATE-001, BR-AG-PERSIST-001
 * term_ref: TERM-AG-015
 * boundary: in=DerivedTaskProjectionFactBoundToExistingAgentTurn | out=AppendOnlyInternalTurnEvent | effect=workspaceDb | does_not=appendLateBusinessSideEffectsOrMutateSourceFacts | consumer=BR-AG-STATE-001,BR-AG-PERSIST-001,BR-SYS-STATE-007
 */
pub fn record_projection_fact(
    conn: &Connection,
    turn_id: &str,
    kind: &str,
    payload: serde_json::Value,
) -> rusqlite::Result<bool> {
    let tx = conn.unchecked_transaction()?;
    let identity = tx
        .query_row(
            "SELECT workspace_id, session_id, status FROM agent_turns WHERE turn_id=?1",
            [turn_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?;
    let Some((workspace_id, session_id, turn_status)) = identity else {
        return Ok(false);
    };
    let is_recovery_observation = kind == "task_status_observed"
        && payload.get("status").and_then(serde_json::Value::as_str) == Some("interrupted");
    if !is_recovery_observation
        && matches!(
            turn_status.as_str(),
            "completed" | "error" | "cancelled" | "gate_rejected"
        )
    {
        return Ok(false);
    }
    let next_seq = tx.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM agent_turn_events WHERE turn_id=?1",
        [turn_id],
        |row| row.get::<_, u64>(0),
    )?;
    let occurred_at = now_millis();
    tx.execute(
        "INSERT INTO agent_turn_events \
         (event_id, workspace_id, session_id, turn_id, seq, kind, payload_version, payload_json, occurred_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8)",
        rusqlite::params![
            format!("turn-event:{turn_id}:{next_seq}"),
            workspace_id,
            session_id,
            turn_id,
            next_seq,
            kind,
            payload.to_string(),
            occurred_at,
        ],
    )?;
    tx.commit()?;
    Ok(true)
}

/// 应用启动清理（不跨重启续跑，BR-SYS-STATE-008）：把所有 workspace 的非终态 TaskRun 置
/// Interrupted（展示"中断可重试"）；新回合 begin_turn 将新建（retry 创建新回合）。
/// 此函数只能由应用启动恢复路径调用，不能在每个 AgentTurn 入口调用，否则会中断同一进程内的续片段。
/**
 * @GOV
 * codes:    BR-SYS-STATE-008-EFFECT-AG-AG-TURN-033, BR-AG-STATE-001-EFFECT-AG-AG-TURN-033
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-008, BR-AG-STATE-001
 * term_ref: TERM-AG-015
 * boundary: in=applicationStartupPersistedNonTerminalTaskRuns | out=InterruptedTaskRuns(noCrossRestartContinuation) | does_not=resumeExecutionOrReplayToolOrTerminalizeNonStaleRun | consumer=BR-AG-STATE-001,BR-SYS-STATE-008
 */
pub fn mark_all_stale_as_interrupted(conn: &Connection) -> rusqlite::Result<usize> {
    let mut statement = conn.prepare(
        "SELECT r.task_run_id, \
         (SELECT t.turn_id FROM agent_turns t WHERE t.task_run_id=r.task_run_id \
          ORDER BY t.updated_at DESC, t.created_at DESC, t.turn_id DESC LIMIT 1) \
         FROM task_runs r \
         WHERE r.status NOT IN ('completed','failed','cancelled','interrupted') \
         AND EXISTS (SELECT 1 FROM agent_turns t WHERE t.task_run_id=r.task_run_id)",
    )?;
    let linked = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(statement);
    let now = now_millis();
    conn.execute(
        "UPDATE decision_requests SET status='resolved', outcome='cancel', resolved_at=?1 \
         WHERE status='proposed' AND task_run_id IN \
         (SELECT task_run_id FROM task_runs WHERE status NOT IN \
         ('completed','failed','cancelled','interrupted'))",
        rusqlite::params![now],
    )?;
    let n = conn.execute(
        "UPDATE task_runs SET status='interrupted', updated_at=?1 \
         WHERE status NOT IN \
         ('completed','failed','cancelled','interrupted')",
        rusqlite::params![now],
    )?;
    for (task_run_id, turn_id) in linked {
        let _ = record_projection_fact(
            conn,
            &turn_id,
            "task_status_observed",
            serde_json::json!({"taskRunId": task_run_id, "status": "interrupted"}),
        )?;
    }
    let mut draft_stmt = conn.prepare(
        "SELECT t.turn_id FROM agent_turns t \
         WHERE t.status = 'draft' \
         AND NOT EXISTS ( \
           SELECT 1 FROM agent_turn_events e \
           WHERE e.turn_id = t.turn_id AND e.kind = 'turn_restart_interrupted' \
         )",
    )?;
    let stale_draft_turns = draft_stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(draft_stmt);
    for turn_id in stale_draft_turns {
        let _ = record_projection_fact(
            conn,
            &turn_id,
            "turn_restart_interrupted",
            serde_json::json!({"reason": "app_restart"}),
        )?;
    }
    Ok(n)
}

/// 读取 TaskRun 身份/裁决控制缓存。展示状态不得直接消费此结构。
pub(crate) fn load_task_run(
    conn: &Connection,
    task_run_id: &str,
) -> rusqlite::Result<Option<TaskRunControl>> {
    conn.query_row(
        "SELECT task_run_id, workspace_id, session_id, status, intent_summary, created_at, updated_at \
         FROM task_runs WHERE task_run_id=?1",
        rusqlite::params![task_run_id],
        |row| {
            Ok(TaskRunControl {
                task_run_id: row.get(0)?,
                workspace_id: row.get(1)?,
                session_id: row.get(2)?,
                status: parse_run_status(&row.get::<_, String>(3)?)
                    .unwrap_or(TaskRunStatus::Active),
                intent_summary: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        },
    )
    .optional()
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-GUARD-AG-AG-TASK-004
 * type:     GUARD
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-SYS-STATE-008
 * term_ref: TERM-AG-015, TERM-AG-018
 * boundary: in=ModelVisibleRouteRevisionTargetCandidatesAndConfirmationPoints | out=boolean（true 当 route证明复杂目标或跨可见片段） | consumer=BR-SYS-STATE-008
 */
pub fn route_requires_task_projection(
    route_steps: &[String],
    confirmation_points: &[String],
    target_paths: &[String],
) -> bool {
    let distinct_targets = target_paths.iter().collect::<BTreeSet<_>>().len();
    !confirmation_points.is_empty() || route_steps.len() >= 3 || distinct_targets >= 2
}

/// 只有会产生任务级持久产物的动态工具才要求在执行前取得 TaskRun。
/// 内容提案（propose_edit）仍属于 AgentTurn 产物；简单局部编辑不能因此升级为任务编排。
pub fn tool_requires_task_run(tool_name: &str) -> bool {
    matches!(tool_name, "propose_decision" | "plan_workspace_operation")
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-GUARD-AG-AG-TASK-003
 * type:     GUARD
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-SYS-STATE-008
 * term_ref: TERM-AG-015, TERM-AG-018
 * boundary: in=ModelVisibleComplexRouteOrTaskLevelWaitingTool | out=OptionalStableTaskRunProjectionIdentity | does_not=classifyPromptKeywordsCreateSimpleTurnProjectionOrExecuteCandidateRoute | consumer=BR-SYS-STATE-008
 */
pub fn begin_for_model_route(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    goal: &str,
    route_steps: &[String],
    confirmation_points: &[String],
    target_paths: &[String],
) -> rusqlite::Result<Option<String>> {
    if !route_requires_task_projection(route_steps, confirmation_points, target_paths) {
        return Ok(None);
    }
    begin_turn(conn, workspace_id, session_id, Some(goal)).map(Some)
}

pub fn begin_for_tool_product(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    tool_name: &str,
) -> rusqlite::Result<Option<String>> {
    if !tool_requires_task_run(tool_name) {
        return Ok(None);
    }
    begin_turn(
        conn,
        workspace_id,
        session_id,
        Some(&format!("任务级工具 {tool_name}")),
    )
    .map(Some)
}

#[derive(Debug)]
struct ProjectionEvent {
    event_id: String,
    turn_id: String,
    seq: u64,
    kind: String,
    payload: serde_json::Value,
    occurred_at: i64,
}

fn projection_events(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<Vec<ProjectionEvent>> {
    let mut statement = conn.prepare(
        "SELECT e.event_id, e.turn_id, e.seq, e.kind, e.payload_json, e.occurred_at \
         FROM agent_turn_events e JOIN agent_turns t ON t.turn_id=e.turn_id \
         WHERE e.workspace_id=?1 AND e.session_id=?2 AND t.task_run_id=?3 \
         ORDER BY e.occurred_at ASC, e.turn_id ASC, e.seq ASC",
    )?;
    let rows = statement.query_map(
        rusqlite::params![workspace_id, session_id, task_run_id],
        |row| {
            let payload_json: String = row.get(4)?;
            Ok(ProjectionEvent {
                event_id: row.get(0)?,
                turn_id: row.get(1)?,
                seq: row.get(2)?,
                kind: row.get(3)?,
                payload: serde_json::from_str(&payload_json).unwrap_or(serde_json::Value::Null),
                occurred_at: row.get(5)?,
            })
        },
    )?;
    rows.collect()
}

fn is_structured_working_plan_step(label: &str) -> bool {
    let trimmed = label.trim_start();
    let Some(rest) = trimmed.strip_prefix('[') else {
        return false;
    };
    let Some((tag, after)) = rest.split_once(']') else {
        return false;
    };
    !after.trim().is_empty()
        && matches!(
            tag.to_ascii_lowercase().as_str(),
            "done" | "in_progress" | "pending" | "blocked" | "skipped" | "failed" | "cancelled"
        )
}

fn route_step_labels(route_event: &ProjectionEvent) -> Vec<&str> {
    route_event
        .payload
        .get("steps")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|value| value.as_str().map(str::trim).filter(|s| !s.is_empty()))
        .collect()
}

fn is_structured_working_plan_route(route_event: &ProjectionEvent) -> bool {
    let steps = route_step_labels(route_event);
    !steps.is_empty() && steps.iter().all(|s| is_structured_working_plan_step(s))
}

fn route_has_steps(route_event: &ProjectionEvent) -> bool {
    !route_step_labels(route_event).is_empty()
}

fn candidate_steps(task_run_id: &str, route_event: &ProjectionEvent) -> Vec<TaskStepProjectionV2> {
    route_event
        .payload
        .get("steps")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, value)| value.as_str().map(|label| (index, label)))
        .map(|(index, label)| TaskStepProjectionV2 {
            step_id: format!("candidate:{task_run_id}:{}:{index}", route_event.event_id),
            kind: "candidate".to_string(),
            label: label.to_string(),
            status: TaskStepProjectionStatusV2::Candidate,
            depends_on: if index == 0 {
                Vec::new()
            } else {
                vec![format!(
                    "candidate:{task_run_id}:{}:{}",
                    route_event.event_id,
                    index - 1
                )]
            },
            source_event_id: route_event.event_id.clone(),
            source_event_seq: route_event.seq,
            result: None,
        })
        .collect()
}

fn event_string<'a>(payload: &'a serde_json::Value, field: &str, legacy: &str) -> Option<&'a str> {
    payload
        .get(field)
        .or_else(|| payload.get(legacy))
        .and_then(serde_json::Value::as_str)
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-QUERY-AG-AG-TASK-004, BR-AG-PERSIST-001-QUERY-AG-AG-TASK-004
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-SYS-STATE-008, BR-AG-PERSIST-001
 * term_ref: TERM-AG-015, TERM-AG-016, TERM-AG-018, TERM-AG-022
 * boundary: in=AppendOnlyTurnEventsLinkedToTaskRunIdentity | out=DeterministicTaskRunProjectionV2WithObservedWaitingAndCurrentRouteFacts | does_not=readLegacyPlanCursorScheduleCandidateWorkOrMutateDecisionProposalToolAndWorkspaceFacts | consumer=BR-AG-PERSIST-001,BR-SYS-STATE-008
 */
pub fn rebuild_task_projection(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<Option<TaskRunProjectionV2>> {
    let control = load_task_run(conn, task_run_id)?;
    let events = projection_events(conn, workspace_id, session_id, task_run_id)?;
    if control.is_none() && events.is_empty() {
        return Ok(None);
    }
    let mut source_turn_ids = Vec::new();
    let mut through_seq = 0;
    let mut goal = control
        .as_ref()
        .and_then(|row| row.intent_summary.clone())
        .unwrap_or_default();
    let mut status = TaskRunProjectionStatusV2::Projected;
    let mut observed_steps = Vec::new();
    let mut tool_steps = BTreeMap::<String, usize>::new();
    let mut decision_steps = BTreeMap::<String, usize>::new();
    let mut waiting_on = BTreeSet::new();
    let mut latest_route: Option<&ProjectionEvent> = None;
    let mut route_revision = None;
    let mut latest_non_empty_route: Option<&ProjectionEvent> = None;
    let mut non_empty_route_revision = None;
    let mut latest_working_plan_route: Option<&ProjectionEvent> = None;
    let mut created_at = control.as_ref().map(|row| row.created_at).unwrap_or(0);
    let mut updated_at = control.as_ref().map(|row| row.updated_at).unwrap_or(0);

    for event in &events {
        if !source_turn_ids.contains(&event.turn_id) {
            source_turn_ids.push(event.turn_id.clone());
        }
        through_seq = through_seq.max(event.seq);
        if created_at == 0 || event.occurred_at < created_at {
            created_at = event.occurred_at;
        }
        updated_at = updated_at.max(event.occurred_at);
        match event.kind.as_str() {
            "task_projected" => {
                if let Some(value) = event.payload.get("goal").and_then(|value| value.as_str()) {
                    goal = value.to_string();
                }
            }
            "intent_updated" => {
                if let Some(value) = event
                    .payload
                    .get("projection")
                    .and_then(|value| value.get("goal"))
                    .and_then(|value| value.as_str())
                {
                    goal = value.to_string();
                }
            }
            "route_updated" => {
                let revision = event
                    .payload
                    .get("revision")
                    .and_then(|value| value.as_u64())
                    .unwrap_or(0);
                if route_revision.is_none_or(|current| revision >= current) {
                    route_revision = Some(revision);
                    latest_route = Some(event);
                }
                if is_structured_working_plan_route(event) {
                    // Wave 3 F4：update_plan 结构化计划步骤使用独立 revision（1, 2...），
                    // 必须按事件顺序保留最新计划，不被每轮 intent.revision 递增但 steps=[] 的空路线覆盖。
                    latest_working_plan_route = Some(event);
                } else if route_has_steps(event)
                    && non_empty_route_revision.is_none_or(|current| revision >= current)
                {
                    non_empty_route_revision = Some(revision);
                    latest_non_empty_route = Some(event);
                }
            }
            "provider_started" | "step_progress" => {
                status = TaskRunProjectionStatusV2::Active;
                waiting_on.clear();
            }
            "tool_request" => {
                status = TaskRunProjectionStatusV2::Active;
                waiting_on.clear();
                let call_id = event_string(&event.payload, "toolCallId", "tool_call_id")
                    .unwrap_or(&event.event_id)
                    .to_string();
                let label = event_string(&event.payload, "toolName", "tool_name")
                    .unwrap_or("tool")
                    .to_string();
                tool_steps.insert(call_id, observed_steps.len());
                observed_steps.push(TaskStepProjectionV2 {
                    step_id: format!("observed:{}", event.event_id),
                    kind: "tool".to_string(),
                    label,
                    status: TaskStepProjectionStatusV2::Active,
                    depends_on: Vec::new(),
                    source_event_id: event.event_id.clone(),
                    source_event_seq: event.seq,
                    result: None,
                });
            }
            "tool_result" => {
                let call_id =
                    event_string(&event.payload, "toolCallId", "tool_call_id").unwrap_or_default();
                if let Some(index) = tool_steps.get(call_id).copied() {
                    let success = event
                        .payload
                        .get("success")
                        .and_then(|value| value.as_bool())
                        .unwrap_or(false);
                    observed_steps[index].status = if success {
                        TaskStepProjectionStatusV2::Completed
                    } else {
                        TaskStepProjectionStatusV2::Failed
                    };
                    observed_steps[index].result =
                        Some(if success { "completed" } else { "failed" }.to_string());
                }
            }
            "diff_proposed" => observed_steps.push(TaskStepProjectionV2 {
                step_id: format!("observed:{}", event.event_id),
                kind: "proposal".to_string(),
                label: event
                    .payload
                    .get("relPath")
                    .or_else(|| event.payload.get("rel_path"))
                    .and_then(|value| value.as_str())
                    .map(|path| format!("Proposal: {path}"))
                    .unwrap_or_else(|| "Proposal".to_string()),
                status: TaskStepProjectionStatusV2::Completed,
                depends_on: Vec::new(),
                source_event_id: event.event_id.clone(),
                source_event_seq: event.seq,
                result: Some("proposed".to_string()),
            }),
            "decision_request_proposed" => {
                status = TaskRunProjectionStatusV2::Waiting;
                let request_id = event_string(&event.payload, "requestId", "request_id")
                    .unwrap_or(&event.event_id)
                    .to_string();
                waiting_on.insert(format!("decision:{request_id}"));
                decision_steps.insert(request_id, observed_steps.len());
                observed_steps.push(TaskStepProjectionV2 {
                    step_id: format!("observed:{}", event.event_id),
                    kind: "decision".to_string(),
                    label: "Waiting for decision".to_string(),
                    status: TaskStepProjectionStatusV2::Waiting,
                    depends_on: Vec::new(),
                    source_event_id: event.event_id.clone(),
                    source_event_seq: event.seq,
                    result: None,
                });
            }
            "decision_request_resolved" => {
                let request_id =
                    event_string(&event.payload, "requestId", "request_id").unwrap_or_default();
                let outcome = event
                    .payload
                    .get("outcome")
                    .and_then(|value| value.as_str())
                    .unwrap_or("cancel");
                waiting_on.remove(&format!("decision:{request_id}"));
                if let Some(index) = decision_steps.get(request_id).copied() {
                    observed_steps[index].status = if outcome == "confirm" {
                        TaskStepProjectionStatusV2::Completed
                    } else {
                        TaskStepProjectionStatusV2::Cancelled
                    };
                    observed_steps[index].result = Some(outcome.to_string());
                }
                status = if outcome == "cancel" {
                    TaskRunProjectionStatusV2::Cancelled
                } else {
                    TaskRunProjectionStatusV2::Waiting
                };
            }
            "clarification_required" => {
                status = TaskRunProjectionStatusV2::Waiting;
                waiting_on.insert("clarification".to_string());
            }
            "task_status_observed" => {
                status = match event
                    .payload
                    .get("status")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                {
                    "active" => TaskRunProjectionStatusV2::Active,
                    "waiting" => TaskRunProjectionStatusV2::Waiting,
                    "completed" => TaskRunProjectionStatusV2::Completed,
                    "failed" => TaskRunProjectionStatusV2::Failed,
                    "cancelled" => TaskRunProjectionStatusV2::Cancelled,
                    "interrupted" => TaskRunProjectionStatusV2::Interrupted,
                    _ => status,
                };
                if matches!(
                    status,
                    TaskRunProjectionStatusV2::Completed
                        | TaskRunProjectionStatusV2::Failed
                        | TaskRunProjectionStatusV2::Cancelled
                        | TaskRunProjectionStatusV2::Interrupted
                ) {
                    waiting_on.clear();
                }
            }
            "error" => {
                status = TaskRunProjectionStatusV2::Failed;
                waiting_on.clear();
            }
            _ => {}
        }
    }
    let effective_route = latest_working_plan_route
        .or(latest_non_empty_route)
        .or(latest_route);
    let candidate_steps = effective_route
        .map(|event| candidate_steps(task_run_id, event))
        .unwrap_or_default();
    let effective_route_revision = effective_route
        .and_then(|event| event.payload.get("revision").and_then(|value| value.as_u64()))
        .or(route_revision);
    Ok(Some(TaskRunProjectionV2 {
        task_run_id: task_run_id.to_string(),
        workspace_id: workspace_id.to_string(),
        session_id: session_id.to_string(),
        source_turn_ids,
        through_seq,
        goal,
        status,
        observed_steps,
        waiting_on: waiting_on.into_iter().collect(),
        current_route_revision: effective_route_revision,
        candidate_steps,
        created_at,
        updated_at,
    }))
}

pub fn list_task_runs_by_session(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<TaskRunProjectionV2>> {
    let mut statement = conn.prepare(
        "SELECT DISTINCT task_run_id FROM agent_turns \
         WHERE workspace_id=?1 AND session_id=?2 AND task_run_id IS NOT NULL",
    )?;
    let ids = statement
        .query_map(rusqlite::params![workspace_id, session_id], |row| {
            row.get::<_, String>(0)
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut projections = Vec::new();
    for task_run_id in ids {
        if let Some(projection) =
            rebuild_task_projection(conn, workspace_id, session_id, &task_run_id)?
        {
            projections.push(projection);
        }
    }
    projections.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    Ok(projections)
}

pub fn list_plans_by_run(
    conn: &Connection,
    workspace_id: &str,
    session_id: &str,
    task_run_id: &str,
) -> rusqlite::Result<Vec<TaskPlanProjectionV2>> {
    let Some(run) = rebuild_task_projection(conn, workspace_id, session_id, task_run_id)? else {
        return Ok(Vec::new());
    };
    let Some(revision) = run.current_route_revision else {
        return Ok(Vec::new());
    };
    let route_events: Vec<ProjectionEvent> =
        projection_events(conn, workspace_id, session_id, task_run_id)?
            .into_iter()
            .filter(|event| event.kind == "route_updated")
            .collect();
    let summary = route_events
        .iter()
        .rev()
        .find(|event| is_structured_working_plan_route(event))
        .or_else(|| {
            route_events.iter().rev().find(|event| {
                event.payload.get("revision").and_then(|v| v.as_u64()) == Some(revision)
                    && route_has_steps(event)
            })
        })
        .or_else(|| {
            route_events.iter().rev().find(|event| {
                event.payload.get("revision").and_then(|v| v.as_u64()) == Some(revision)
            })
        })
        .and_then(|event| event.payload.get("summary")?.as_str().map(str::to_string))
        .unwrap_or_default();
    Ok(vec![TaskPlanProjectionV2 {
        plan_id: format!("plan:{task_run_id}:{revision}"),
        task_run_id: task_run_id.to_string(),
        through_seq: run.through_seq,
        route_revision: revision,
        summary,
        candidate_steps: run.candidate_steps,
    }])
}

fn parse_run_status(s: &str) -> Option<TaskRunStatus> {
    match s {
        "planned" | "active" | "executing" => Some(TaskRunStatus::Active),
        "waiting" | "waiting_confirm" | "waiting_clarification" => Some(TaskRunStatus::Waiting),
        "completed" => Some(TaskRunStatus::Completed),
        "failed" => Some(TaskRunStatus::Failed),
        "cancelled" => Some(TaskRunStatus::Cancelled),
        "interrupted" => Some(TaskRunStatus::Interrupted),
        _ => None,
    }
}

/// 回合→TaskRun 关联（agent_turns.task_run_id，DiffCard 可经此关联，UNC-09）。
pub fn link_turn(conn: &Connection, turn_id: &str, task_run_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE agent_turns SET task_run_id=?1 WHERE turn_id=?2",
        rusqlite::params![task_run_id, turn_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::TaskRunStatus::*;
    use super::*;
    use crate::db;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    fn insert_turn(conn: &Connection, turn_id: &str, session_id: &str, task_run_id: &str) {
        conn.execute(
            "INSERT INTO agent_turns (turn_id, workspace_id, session_id, rel_path, status, payload_ref, created_at, updated_at, task_run_id) \
             VALUES (?1, 'ws1', ?2, 'notes/a.md', 'draft', ?1, 1, 1, ?3)",
            rusqlite::params![turn_id, session_id, task_run_id],
        )
        .unwrap();
    }

    fn insert_event(
        conn: &Connection,
        turn_id: &str,
        session_id: &str,
        seq: u64,
        kind: &str,
        payload: serde_json::Value,
    ) {
        conn.execute(
            "INSERT INTO agent_turn_events (event_id, workspace_id, session_id, turn_id, seq, kind, payload_version, payload_json, occurred_at) \
             VALUES (?1, 'ws1', ?2, ?3, ?4, ?5, 1, ?6, ?4)",
            rusqlite::params![
                format!("turn-event:{turn_id}:{seq}"),
                session_id,
                turn_id,
                seq,
                kind,
                payload.to_string()
            ],
        )
        .unwrap();
    }

    // covers: BR-SYS-STATE-008
    // 只有任务级产物入口才调用 begin_turn：首次新建 active；非终态目标必须显式续接；终态后新建。
    #[test]
    fn task_level_product_rejects_implicit_reuse_and_creates_after_terminal() {
        let conn = fresh();
        let id1 = begin_turn(&conn, "ws1", "s1", Some("分析文档")).unwrap();
        assert!(
            conn.query_row(
                "SELECT COUNT(*) FROM task_runs WHERE task_run_id=?1",
                rusqlite::params![id1],
                |r| r.get::<_, i64>(0),
            )
            .unwrap()
                > 0
        );
        // 不携带 continuation 身份时不得按 session 猜测沿用。
        let error = begin_turn(&conn, "ws1", "s1", Some("继续")).unwrap_err();
        assert!(error.to_string().contains("explicit continuation"));
        // 回合完成（无未决裁决）→ 终态 → 下次新建
        let st = settle_turn(&conn, &id1, TurnOutcome::Completed).unwrap();
        assert_eq!(st, Completed);
        let id3 = begin_turn(&conn, "ws1", "s1", Some("新目标")).unwrap();
        assert_ne!(id1, id3);
    }

    // covers: BR-SYS-STATE-008
    // DecisionRequest 是 Waiting 的唯一任务级来源；任意新消息不绕过，confirm 只解除等待条件。
    #[test]
    fn decision_request_drives_waiting_confirm_and_resolution() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        let run = load_task_run(&conn, &id).unwrap().unwrap();
        assert_eq!(run.status, Active);
        // 任务级裁决请求 → Waiting
        let dr = propose_decision(
            &conn,
            &id,
            "plan_choice",
            serde_json::json!({ "note": "确认方案" }),
        )
        .unwrap();
        assert_eq!(dr.status, DecisionRequestStatus::Proposed);
        assert_eq!(load_task_run(&conn, &id).unwrap().unwrap().status, Waiting);
        assert!(has_pending_decision(&conn, &id).unwrap());
        // settle 保持 Waiting（有未决裁决）
        let st = settle_turn(&conn, &id, TurnOutcome::Completed).unwrap();
        assert_eq!(st, Waiting);
        // 任意新消息不绕回：没有显式 continuation 时拒绝，不创建第二个 TaskRun。
        let error = begin_turn(&conn, "ws1", "s1", Some("继续")).unwrap_err();
        assert!(error.to_string().contains("explicit continuation"));
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM task_runs", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
        // 裁决 confirm 只解除等待条件；没有后续真实 activityObserved 时投影仍是 Waiting。
        let (resolved_run_id, st2, already_resolved) =
            resolve_decision(&conn, &dr.request_id, "confirm").unwrap();
        assert_eq!(st2, Waiting);
        assert_eq!(resolved_run_id, id);
        assert!(!already_resolved);
        assert!(!has_pending_decision(&conn, &id).unwrap());
        let continuation_id =
            begin_confirmed_continuation(&conn, "ws1", "s1", &resolved_run_id, &dr.request_id)
                .unwrap();
        assert_eq!(continuation_id.as_deref(), Some(id.as_str()));
    }

    // covers: BR-SYS-STATE-008, BR-AG-DATA-003
    // 澄清答案只写一次，并作为事实回传到 decision-result-v2；cancel 不携带答案。
    #[test]
    fn decision_answer_is_persisted_once_and_projected_into_receipt() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        insert_turn(&conn, "turn-answer", "s1", &id);
        let dr = propose_decision(
            &conn,
            &id,
            "plan_choice",
            serde_json::json!({ "question": "选哪种载体？" }),
        )
        .unwrap();
        resolve_decision(&conn, &dr.request_id, "confirm").unwrap();
        persist_decision_answer(
            &conn,
            &dr.request_id,
            &serde_json::json!({"selectedLabel":"HTML 幻灯片演示（推荐）"}),
        )
        .unwrap();
        let fact = resolved_decision_receipt(
            &conn,
            "ws1",
            "s1",
            "turn-answer",
            &id,
            &dr.request_id,
        )
        .unwrap()
        .unwrap();
        assert_eq!(fact["answer"]["selectedLabel"], "HTML 幻灯片演示（推荐）");
        assert!(fact["answer"].get("freeformText").is_none());

        // 迟到重放不得覆盖已记录答案。
        persist_decision_answer(
            &conn,
            &dr.request_id,
            &serde_json::json!({"selectedLabel":"Word 文档"}),
        )
        .unwrap();
        let replay = resolved_decision_receipt(
            &conn,
            "ws1",
            "s1",
            "turn-answer",
            &id,
            &dr.request_id,
        )
        .unwrap()
        .unwrap();
        assert_eq!(replay["answer"]["selectedLabel"], "HTML 幻灯片演示（推荐）");

        // cancel 不写答案：即使调用方误传，回执也不得出现该字段。
        let id2 = {
            settle_turn(&conn, &id, TurnOutcome::Completed).unwrap();
            begin_turn(&conn, "ws1", "s2", None).unwrap()
        };
        insert_turn(&conn, "turn-cancel", "s2", &id2);
        let cancelled = propose_decision(&conn, &id2, "permission", serde_json::json!({})).unwrap();
        resolve_decision(&conn, &cancelled.request_id, "cancel").unwrap();
        persist_decision_answer(
            &conn,
            &cancelled.request_id,
            &serde_json::json!({"selectedLabel":"不应出现"}),
        )
        .unwrap();
        let cancelled_fact = resolved_decision_receipt(
            &conn,
            "ws1",
            "s2",
            "turn-cancel",
            &id2,
            &cancelled.request_id,
        )
        .unwrap()
        .unwrap();
        assert!(cancelled_fact.get("answer").is_none());
    }

    // covers: BR-SYS-STATE-008
    // 裁决取消（userCancel）→ Cancelled；相同结果重放幂等，冲突结果拒绝。
    #[test]
    fn decision_cancel_is_idempotent_and_rejects_conflicting_outcome() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        let dr = propose_decision(&conn, &id, "permission", serde_json::json!({})).unwrap();
        let (resolved_id, st, already_resolved) =
            resolve_decision(&conn, &dr.request_id, "cancel").unwrap();
        assert_eq!(resolved_id, id);
        assert_eq!(st, Cancelled);
        assert!(!already_resolved);
        let (replayed_id, replayed_status, replayed) =
            resolve_decision(&conn, &dr.request_id, "cancel").unwrap();
        assert_eq!(replayed_id, id);
        assert_eq!(replayed_status, Cancelled);
        assert!(replayed);
        assert!(resolve_decision(&conn, &dr.request_id, "confirm").is_err());
        // cancel 只恢复原 AgentTurn 生成可见结论；后续回合完成不得覆写 TaskRun 的取消终态。
        assert_eq!(
            settle_turn(&conn, &id, TurnOutcome::Completed).unwrap(),
            Cancelled
        );
    }

    // covers: BR-SYS-STATE-008
    // AgentTurn 从任意取消入口结束时，未决 DecisionRequest 也必须收敛为 cancel，不能遗留幽灵门禁。
    #[test]
    fn turn_cancellation_resolves_pending_decision_request() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "cancel-pending-decision", None).unwrap();
        let dr = propose_decision(&conn, &id, "permission", serde_json::json!({})).unwrap();
        assert!(has_pending_decision(&conn, &id).unwrap());

        assert_eq!(
            settle_turn(&conn, &id, TurnOutcome::Cancelled).unwrap(),
            Cancelled
        );
        assert!(!has_pending_decision(&conn, &id).unwrap());
        assert_eq!(
            resolved_decision_outcome(&conn, &id, &dr.request_id).unwrap(),
            Some("cancel".to_string())
        );
        assert_eq!(
            latest_pending_decision_for_session(&conn, "ws1", "cancel-pending-decision").unwrap(),
            None
        );
    }

    // covers: BR-AG-DATA-003
    // covers: BR-SYS-STATE-008
    #[test]
    fn scope_decision_appends_frozen_targets_only_on_confirm() {
        let conn = fresh();
        let confirmed_id = begin_turn(&conn, "ws1", "scope-confirm", None).unwrap();
        let confirmed = propose_decision(
            &conn,
            &confirmed_id,
            "scope",
            serde_json::json!({ "targetPaths": ["b.md", "b.md"] }),
        )
        .unwrap();
        assert!(resolve_decision(&conn, &confirmed.request_id, "confirm").is_err());
        let (_, status, already_resolved) = resolve_decision_with_scope_targets(
            &conn,
            &confirmed.request_id,
            "confirm",
            Some(&["b.md".to_string()]),
        )
        .unwrap();
        assert_eq!(status, Waiting);
        assert!(!already_resolved);
        assert_eq!(
            crate::ag::target_set::load_for_task_run(&conn, &confirmed_id)
                .unwrap()
                .paths(),
            vec!["b.md"]
        );

        let cancelled_id = begin_turn(&conn, "ws1", "scope-cancel", None).unwrap();
        let cancelled = propose_decision(
            &conn,
            &cancelled_id,
            "scope",
            serde_json::json!({ "targetPaths": ["c.md"] }),
        )
        .unwrap();
        resolve_decision(&conn, &cancelled.request_id, "cancel").unwrap();
        assert!(
            crate::ag::target_set::load_for_task_run(&conn, &cancelled_id)
                .unwrap()
                .is_empty()
        );
    }

    // covers: BR-SYS-STATE-008, BR-AG-DATA-001
    // 连续 Diff 的下一片段只可由真实 LogicalState 回执授权：卡片生成不等于预览，身份/基线不符或
    // 重复消费均失败关闭；等待 Ack 时 TaskRun 不得被 settle 为 completed。
    #[test]
    fn preview_checkpoint_requires_pending_diff_ack_and_consumes_once() {
        let conn = fresh();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1','/w',1,0)",
            [],
        )
        .unwrap();
        let task_run_id = begin_turn(&conn, "ws1", "s-preview", Some("连续编辑")).unwrap();
        conn.execute(
            "INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at) \
             VALUES ('diff-preview','ws1','notes/a.md','AG','pending','payload-preview',1)",
            [],
        )
        .unwrap();
        create_preview_checkpoint(
            &conn,
            &task_run_id,
            "ws1",
            "s-preview",
            "turn-preview",
            "diff-preview",
            "notes/a.md",
        )
        .unwrap();
        assert!(has_pending_preview_checkpoint(&conn, &task_run_id).unwrap());
        assert_eq!(
            settle_turn(&conn, &task_run_id, TurnOutcome::Partial).unwrap(),
            Active,
            "模型明确 partial 时 TaskRun 保持 Active 等待续跑"
        );
        assert_eq!(
            settle_turn(&conn, &task_run_id, TurnOutcome::Completed).unwrap(),
            Completed,
            "Diff 裁决与预览回执不阻断 Agent 任务终态收敛"
        );
        // 恢复为 active 以继续校验 preview_checkpoint 的消费状态机
        conn.execute(
            "UPDATE task_runs SET status='active' WHERE task_run_id=?1",
            [&task_run_id],
        )
        .unwrap();

        let valid = PreviewCheckpoint {
            diff_id: "diff-preview".to_string(),
            task_run_id: task_run_id.clone(),
            workspace_id: "ws1".to_string(),
            session_id: "s-preview".to_string(),
            turn_id: "turn-preview".to_string(),
            rel_path: "notes/a.md".to_string(),
            session_version: 9,
            content_hash: "hash-after-preview".to_string(),
        };
        let mut wrong_session = valid.clone();
        wrong_session.session_id = "s-other".to_string();
        assert!(acknowledge_preview_checkpoint(&conn, &wrong_session).is_err());
        acknowledge_preview_checkpoint(&conn, &valid).unwrap();
        assert!(acknowledge_preview_checkpoint(&conn, &valid).is_err());
        assert!(!has_pending_preview_checkpoint(&conn, &task_run_id).unwrap());
        assert!(has_preview_checkpoint(&conn, &task_run_id).unwrap());

        for terminal in ["accepted", "rejected", "expired"] {
            conn.execute(
                "UPDATE pending_diffs SET status=?1 WHERE diff_id='diff-preview'",
                [terminal],
            )
            .unwrap();
            assert_eq!(begin_preview_continuation(&conn, &valid).unwrap(), None);
            assert!(acknowledged_preview_checkpoint(
                &conn,
                &task_run_id,
                "ws1",
                "s-preview",
                "diff-preview"
            )
            .unwrap()
            .is_some());
        }
        conn.execute(
            "UPDATE pending_diffs SET status='pending' WHERE diff_id='diff-preview'",
            [],
        )
        .unwrap();

        let mut stale = valid.clone();
        stale.content_hash = "old-hash".to_string();
        assert_eq!(begin_preview_continuation(&conn, &stale).unwrap(), None);
        assert_eq!(
            begin_preview_continuation(&conn, &valid).unwrap(),
            Some(task_run_id.clone())
        );
        assert_eq!(begin_preview_continuation(&conn, &valid).unwrap(), None);
        assert!(!has_pending_preview_checkpoint(&conn, &task_run_id).unwrap());
        assert_eq!(
            settle_turn(&conn, &task_run_id, TurnOutcome::Completed).unwrap(),
            Completed,
            "acknowledged/consumed 的技术回执不得把已完成任务拉回 Active"
        );
    }

    // covers: BR-SYS-STATE-008, BR-AG-STATE-002
    // 模型/IPC 都必须经过同一个裁决守卫：仅受支持 kind、仅 active、每个任务当前只可有一个 pending。
    #[test]
    fn decision_request_rejects_invalid_kind_and_duplicate_without_state_change() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "s1", None).unwrap();

        assert!(propose_decision(&conn, &id, "unknown", serde_json::json!({})).is_err());
        assert_eq!(load_task_run(&conn, &id).unwrap().unwrap().status, Active);

        let decision = propose_decision(
            &conn,
            &id,
            "scope",
            serde_json::json!({ "targetPaths": ["notes/a.md"] }),
        )
        .unwrap();
        assert_eq!(decision.kind, "scope");
        assert_eq!(load_task_run(&conn, &id).unwrap().unwrap().status, Waiting);
        assert!(propose_decision(&conn, &id, "permission", serde_json::json!({})).is_err());
        assert_eq!(
            pending_decision(&conn, &id).unwrap().unwrap().request_id,
            decision.request_id
        );
    }

    // covers: BR-SYS-STATE-008
    #[test]
    fn partial_turn_keeps_task_run_active() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "s1", Some("长文分块")).unwrap();
        assert_eq!(
            settle_turn(&conn, &id, TurnOutcome::Partial).unwrap(),
            Active
        );
        assert_eq!(load_task_run(&conn, &id).unwrap().unwrap().status, Active);
    }

    // covers: BR-SYS-STATE-008
    #[test]
    fn new_goal_interrupts_non_terminal_task_run_before_reprojection() {
        let conn = fresh();
        let old = begin_turn(&conn, "ws1", "s1", Some("旧目标")).unwrap();
        assert_eq!(
            interrupt_non_terminal_for_session(&conn, "ws1", "s1").unwrap(),
            vec![old.clone()]
        );
        assert_eq!(
            load_task_run(&conn, &old).unwrap().unwrap().status,
            Interrupted
        );
        assert!(interrupt_non_terminal_for_session(&conn, "ws1", "s1")
            .unwrap()
            .is_empty());
        let next = begin_turn(&conn, "ws1", "s1", Some("新目标")).unwrap();
        assert_ne!(next, old);
        assert_eq!(load_task_run(&conn, &next).unwrap().unwrap().status, Active);
    }

    // covers: BR-SYS-STATE-008, BR-AG-STATE-002
    // waitResolved 不足以提第二张卡；同 TaskRun 的真实续片段 ToolRequest 才可重新裁决。
    #[test]
    fn decision_request_requires_resumed_activity_before_next_decision() {
        let conn = fresh();
        let task_run_id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        insert_turn(&conn, "turn-decision-chain", "s1", &task_run_id);
        let first = propose_decision(
            &conn,
            &task_run_id,
            "manual_confirm",
            serde_json::json!({ "summary": "A" }),
        )
        .unwrap();
        insert_event(
            &conn,
            "turn-decision-chain",
            "s1",
            1,
            "decision_request_proposed",
            serde_json::json!({"requestId": first.request_id}),
        );
        resolve_decision(&conn, &first.request_id, "confirm").unwrap();
        insert_event(
            &conn,
            "turn-decision-chain",
            "s1",
            2,
            "decision_request_resolved",
            serde_json::json!({"requestId": first.request_id, "outcome": "confirm"}),
        );
        assert_eq!(
            load_task_run(&conn, &task_run_id).unwrap().unwrap().status,
            Waiting
        );
        assert!(propose_decision(
            &conn,
            &task_run_id,
            "manual_confirm",
            serde_json::json!({ "summary": "B" }),
        )
        .is_err());
        assert!(!has_pending_decision(&conn, &task_run_id).unwrap());

        insert_event(
            &conn,
            "turn-decision-chain",
            "s1",
            3,
            "tool_request",
            serde_json::json!({"toolCallId": "call-B", "toolName": "propose_decision"}),
        );
        let second = propose_decision(
            &conn,
            &task_run_id,
            "manual_confirm",
            serde_json::json!({ "summary": "B" }),
        )
        .unwrap();
        assert_ne!(second.request_id, first.request_id);
        assert_eq!(second.task_run_id, task_run_id);
        assert!(has_pending_decision(&conn, &task_run_id).unwrap());
        assert_eq!(
            load_task_run(&conn, &task_run_id).unwrap().unwrap().status,
            Waiting
        );
    }

    // covers: BR-SYS-STATE-008
    // 复杂度只来自模型可见路线/目标/等待点，不读取自然语言关键词。
    #[test]
    fn route_projection_boundary_keeps_simple_turns_empty() {
        let one = vec!["a.md".to_string()];
        let two = vec!["a.md".to_string(), "b.md".to_string()];
        assert!(!route_requires_task_projection(
            &["answer".into()],
            &[],
            &one
        ));
        assert!(!route_requires_task_projection(
            &["read".into(), "propose".into()],
            &[],
            &one
        ));
        assert!(route_requires_task_projection(
            &["inspect".into(), "compare".into(), "report".into()],
            &[],
            &one
        ));
        assert!(route_requires_task_projection(
            &["compare".into()],
            &[],
            &two
        ));
        assert!(route_requires_task_projection(
            &["prepare".into()],
            &["scope".into()],
            &one
        ));
        assert!(tool_requires_task_run("propose_decision"));
        assert!(tool_requires_task_run("plan_workspace_operation"));
        assert!(!tool_requires_task_run("read_doc"));
        assert!(!tool_requires_task_run("propose_edit"));
    }

    // covers: BR-SYS-STATE-008
    #[test]
    fn simple_turn_inputs_do_not_persist_task_run() {
        let conn = fresh();
        let one = vec!["a.md".to_string()];
        assert_eq!(
            begin_for_model_route(
                &conn,
                "ws1",
                "s1",
                "总结文档",
                &["answer".into()],
                &[],
                &one,
            )
            .unwrap(),
            None
        );
        assert_eq!(
            begin_for_model_route(
                &conn,
                "ws1",
                "s1",
                "把第一段加粗",
                &["read".into(), "propose".into()],
                &[],
                &one,
            )
            .unwrap(),
            None
        );
        assert_eq!(
            begin_for_tool_product(&conn, "ws1", "s1", "read_doc").unwrap(),
            None
        );
        assert_eq!(
            begin_for_tool_product(&conn, "ws1", "s1", "propose_edit").unwrap(),
            None
        );
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM task_runs", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    // covers: BR-SYS-STATE-008
    // 重启不续跑：应用启动时陈旧活动态置 Interrupted；新回合新建（retry 创建新回合）。
    #[test]
    fn stale_active_runs_become_interrupted_on_startup() {
        let conn = fresh();
        let id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        insert_turn(&conn, "turn-recovery", "s1", &id);
        conn.execute(
            "UPDATE agent_turns SET status='completed' WHERE turn_id='turn-recovery'",
            [],
        )
        .unwrap();
        let other_workspace_id = begin_turn(&conn, "ws2", "s2", None).unwrap();
        assert_eq!(
            mark_all_stale_as_interrupted(&conn).unwrap(),
            2,
            "启动恢复必须清理所有 workspace 的活动态"
        );
        let run = load_task_run(&conn, &id).unwrap().unwrap();
        assert_eq!(run.status, Interrupted);
        assert_eq!(
            rebuild_task_projection(&conn, "ws1", "s1", &id)
                .unwrap()
                .unwrap()
                .status,
            TaskRunProjectionStatusV2::Interrupted,
            "来源回合已终态时仍必须可追加 Interrupted 恢复观察"
        );
        let other_workspace_run = load_task_run(&conn, &other_workspace_id).unwrap().unwrap();
        assert_eq!(other_workspace_run.status, Interrupted);
        // 中断后新回合不沿用（新建）
        let id2 = begin_turn(&conn, "ws1", "s1", None).unwrap();
        assert_ne!(id, id2);
        assert_eq!(mark_all_stale_as_interrupted(&conn).unwrap(), 1);
    }

    // covers: BR-SYS-STATE-008
    // 回合→TaskRun 关联（agent_turns.task_run_id，UNC-09）。
    #[test]
    fn turn_links_to_task_run() {
        let conn = fresh();
        conn.execute(
            "INSERT INTO agent_turns (turn_id, workspace_id, rel_path, payload_ref, created_at) \
             VALUES ('turn-1', 'ws1', 'notes/a.md', 'payload-1', 1)",
            [],
        )
        .unwrap();
        let task_id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        link_turn(&conn, "turn-1", &task_id).unwrap();
        let got: String = conn
            .query_row(
                "SELECT task_run_id FROM agent_turns WHERE turn_id='turn-1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(got, task_id);
    }

    // covers: BR-SYS-STATE-008, BR-AG-PERSIST-001
    // 相同 TurnEvent 序列重建同一投影；route revision 替换候选路线，Decision 解除后无 activity 仍等待。
    #[test]
    fn task_projection_rebuilds_route_activity_and_waiting_from_events() {
        let conn = fresh();
        assert!(list_task_runs_by_session(&conn, "ws1", "s-empty")
            .unwrap()
            .is_empty());
        let task_run_id = begin_turn(&conn, "ws1", "s1", Some("检查两份材料")).unwrap();
        insert_turn(&conn, "turn-1", "s1", &task_run_id);
        insert_event(
            &conn,
            "turn-1",
            "s1",
            1,
            "task_projected",
            serde_json::json!({"taskRunId": task_run_id, "goal": "检查两份材料"}),
        );
        insert_event(
            &conn,
            "turn-1",
            "s1",
            2,
            "route_updated",
            serde_json::json!({"revision": 1, "summary": "旧路线", "steps": ["列出", "读取", "比较"]}),
        );
        insert_event(
            &conn,
            "turn-1",
            "s1",
            3,
            "tool_request",
            serde_json::json!({"toolCallId": "call-1", "toolName": "list_docs"}),
        );
        insert_event(
            &conn,
            "turn-1",
            "s1",
            4,
            "tool_result",
            serde_json::json!({"toolCallId": "call-1", "toolName": "list_docs", "success": true}),
        );
        insert_event(
            &conn,
            "turn-1",
            "s1",
            5,
            "route_updated",
            serde_json::json!({"revision": 2, "summary": "修订路线", "steps": ["搜索", "比较", "说明"]}),
        );
        insert_event(
            &conn,
            "turn-1",
            "s1",
            6,
            "decision_request_proposed",
            serde_json::json!({"requestId": "decision-1", "kind": "scope", "payload": {}}),
        );
        insert_event(
            &conn,
            "turn-1",
            "s1",
            7,
            "decision_request_resolved",
            serde_json::json!({"requestId": "decision-1", "outcome": "confirm"}),
        );

        let first = rebuild_task_projection(&conn, "ws1", "s1", &task_run_id)
            .unwrap()
            .unwrap();
        assert_eq!(first.status, TaskRunProjectionStatusV2::Waiting);
        assert_eq!(first.current_route_revision, Some(2));
        assert_eq!(first.candidate_steps.len(), 3);
        assert_eq!(first.candidate_steps[0].label, "搜索");
        assert_eq!(first.observed_steps.len(), 2);
        assert_eq!(
            first.observed_steps[0].status,
            TaskStepProjectionStatusV2::Completed
        );
        assert!(first.waiting_on.is_empty());

        let rebuilt = rebuild_task_projection(&conn, "ws1", "s1", &task_run_id)
            .unwrap()
            .unwrap();
        assert_eq!(rebuilt, first);
        assert!(list_task_runs_by_session(&conn, "ws1", "s2")
            .unwrap()
            .is_empty());
    }

    // Wave 3 F4：后续 model_semantics 的高 revision 空路线（steps: []）不得覆盖 update_plan 的结构化计划步数。
    #[test]
    fn working_plan_route_is_preserved_against_higher_revision_empty_route_updates() {
        let conn = fresh();
        let task_run_id = begin_turn(&conn, "ws1", "s1", None).unwrap();
        insert_turn(&conn, "turn-plan", "s1", &task_run_id);
        insert_event(
            &conn,
            "turn-plan",
            "s1",
            1,
            "task_projected",
            serde_json::json!({"taskRunId": task_run_id, "goal": "制作 Q3 复盘汇报"}),
        );
        // Round 2: model_semantics 发 revision=2, steps=[]
        insert_event(
            &conn,
            "turn-plan",
            "s1",
            2,
            "route_updated",
            serde_json::json!({"revision": 2, "summary": "", "steps": []}),
        );
        // Round 2: update_plan 发 revision=1（低于 intent.revision=2），带 4 个结构化步骤
        insert_event(
            &conn,
            "turn-plan",
            "s1",
            3,
            "route_updated",
            serde_json::json!({
                "revision": 1,
                "summary": "制作 Q3 复盘汇报",
                "steps": [
                    "[done] 新建文档",
                    "[done] 编写封面与执行摘要",
                    "[in_progress] 插入核心业绩表",
                    "[pending] 版式体检与收尾"
                ]
            }),
        );
        // Round 12..14: 后续多轮 model_semantics 发 revision=12..14, steps=[]
        insert_event(
            &conn,
            "turn-plan",
            "s1",
            4,
            "route_updated",
            serde_json::json!({"revision": 14, "summary": "", "steps": []}),
        );

        let run = rebuild_task_projection(&conn, "ws1", "s1", &task_run_id)
            .unwrap()
            .unwrap();
        assert_eq!(run.current_route_revision, Some(1));
        assert_eq!(run.candidate_steps.len(), 4);
        assert_eq!(run.candidate_steps[0].label, "[done] 新建文档");
        assert_eq!(run.candidate_steps[3].label, "[pending] 版式体检与收尾");

        let plans = list_plans_by_run(&conn, "ws1", "s1", &task_run_id).unwrap();
        assert_eq!(plans.len(), 1);
        assert_eq!(plans[0].summary, "制作 Q3 复盘汇报");
        assert_eq!(plans[0].candidate_steps.len(), 4);
    }

    // covers: BR-SYS-STATE-008, BR-AG-PERSIST-001
    #[test]
    fn resume_accepts_unfinished_working_plan_without_preview_and_keeps_facts() {
        let conn = fresh();
        let task_run_id = begin_turn(&conn, "ws1", "s-resume-plan", None).unwrap();
        insert_turn(&conn, "turn-plan", "s-resume-plan", &task_run_id);
        insert_event(
            &conn,
            "turn-plan",
            "s-resume-plan",
            1,
            "route_updated",
            serde_json::json!({
                "revision": 1,
                "summary": "制作 Q3 复盘汇报",
                "steps": [
                    "[done] 新建文档",
                    "[done] 编写封面与执行摘要",
                    "[in_progress] 插入核心业绩表",
                    "[pending] 版式体检与收尾"
                ],
                "sharedFacts": ["预算口径：含税", "模板：Q3 复盘"]
            }),
        );
        conn.execute(
            "UPDATE task_runs SET status='interrupted' WHERE task_run_id=?1",
            rusqlite::params![task_run_id],
        )
        .unwrap();
        assert_eq!(
            begin_resume_task_run(&conn, "ws1", "s-resume-plan", &task_run_id)
                .unwrap()
                .as_deref(),
            Some(task_run_id.as_str())
        );
        let sections = build_resume_sections(&conn, "ws1", "s-resume-plan", &task_run_id).unwrap();
        let plan = sections
            .iter()
            .find(|section| section.starts_with("[PLAN STEPS"))
            .expect("plan steps section");
        for needle in [
            "[done] 新建文档",
            "[done] 编写封面与执行摘要",
            "[in_progress] 插入核心业绩表",
            "[pending] 版式体检与收尾",
            "预算口径：含税",
        ] {
            assert!(plan.contains(needle), "missing {needle} in {plan}");
        }
    }

    // covers: BR-SYS-STATE-005, BR-AG-PERSIST-001
    #[test]
    fn resume_disk_reality_lists_landed_files_and_expired_restart_drafts() {
        let conn = fresh();
        let root = std::env::temp_dir().join(format!(
            "ag-resume-disk-{}-{}",
            std::process::id(),
            now_millis()
        ));
        std::fs::create_dir_all(root.join("docs")).unwrap();
        std::fs::write(root.join("docs/landed.md"), "landed").unwrap();
        let task_run_id = begin_turn(&conn, "ws1", "s-disk", None).unwrap();
        insert_turn(&conn, "turn-disk", "s-disk", &task_run_id);
        insert_event(
            &conn,
            "turn-disk",
            "s-disk",
            1,
            "route_updated",
            serde_json::json!({
                "revision": 1,
                "summary": "落地校验",
                "steps": ["[in_progress] 产出 docs/landed.md (docs/landed.md)"],
                "sharedFacts": []
            }),
        );
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1', ?1, 1, 1)",
            rusqlite::params![root.to_string_lossy()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at, terminal_reason, chat_session_id, task_run_id) \
             VALUES ('diff-expired','ws1','docs/discarded.md','ag','expired','p-expired',1,'abnormal_exit','s-disk',NULL)",
            [],
        )
        .unwrap();
        let sections = build_resume_sections_with_disk_check(
            &conn,
            Some(&root),
            "ws1",
            "s-disk",
            &task_run_id,
        )
        .unwrap();
        let reality = sections
            .iter()
            .find(|section| section.starts_with("[DISK REALITY CHECK"))
            .expect("disk reality section");
        assert!(reality.contains("docs/landed.md：已落盘"), "{reality}");
        assert!(
            reality.contains("docs/discarded.md：未保存草稿已在重启时按安全规则作废"),
            "{reality}"
        );
        std::fs::remove_dir_all(&root).ok();
    }

    // covers: BR-SYS-STATE-008
    #[test]
    fn resume_allows_verified_anchors_without_preview_chunks() {
        let conn = fresh();
        let task_run_id = begin_turn(&conn, "ws1", "s-resume", Some("长文分块")).unwrap();
        assert!(begin_resume_task_run(&conn, "ws1", "s-resume", &task_run_id)
            .unwrap()
            .is_none());
        record_verified_anchors(
            &conn,
            &task_run_id,
            "ws1",
            "s-resume",
            &[VerifiedAnchor {
                rel_path: "notes/a.md".into(),
                block_id: "b1".into(),
                node_type: "paragraph".into(),
                fingerprint: "fp1".into(),
                base_version: 3,
                content_hash: "h3".into(),
                label: "占位段".into(),
            }],
        )
        .unwrap();
        assert_eq!(
            begin_resume_task_run(&conn, "ws1", "s-resume", &task_run_id).unwrap(),
            Some(task_run_id.clone())
        );
        settle_turn(&conn, &task_run_id, TurnOutcome::Completed).unwrap();
        assert!(begin_resume_task_run(&conn, "ws1", "s-resume", &task_run_id)
            .unwrap()
            .is_none());
    }

    // covers: BR-SYS-STATE-008
    // 已验证锚点只服务同一 active TaskRun：同块去重并移到队尾、最多 20 条、错误 session/终态不写入。
    #[test]
    fn verified_anchors_are_scoped_deduped_and_capped() {
        let conn = fresh();
        let task_run_id = begin_turn(&conn, "ws1", "s-anchor", Some("长文分块")).unwrap();
        let anchor = |index: usize| VerifiedAnchor {
            rel_path: "notes/a.md".to_string(),
            block_id: format!("b{index}"),
            node_type: "paragraph".to_string(),
            fingerprint: format!("fp{index}"),
            base_version: 3,
            content_hash: "h3".to_string(),
            label: format!("段{index}"),
        };
        let anchors = (0..22).map(anchor).collect::<Vec<_>>();
        record_verified_anchors(&conn, &task_run_id, "ws1", "s-anchor", &anchors).unwrap();
        let loaded = verified_anchors(&conn, &task_run_id).unwrap();
        assert_eq!(loaded.len(), 20);
        assert_eq!(loaded[0].block_id, "b2");
        assert_eq!(loaded[19].block_id, "b21");

        record_verified_anchors(&conn, &task_run_id, "ws1", "s-anchor", &[anchor(5)]).unwrap();
        let loaded = verified_anchors(&conn, &task_run_id).unwrap();
        assert_eq!(loaded.len(), 20);
        assert_eq!(loaded.last().unwrap().block_id, "b5");
        assert_eq!(
            loaded.iter().filter(|item| item.block_id == "b5").count(),
            1
        );

        record_verified_anchors(&conn, &task_run_id, "ws1", "s-other", &[anchor(99)]).unwrap();
        assert!(!verified_anchors(&conn, &task_run_id)
            .unwrap()
            .iter()
            .any(|item| item.block_id == "b99"));

        settle_turn(&conn, &task_run_id, TurnOutcome::Completed).unwrap();
        record_verified_anchors(&conn, &task_run_id, "ws1", "s-anchor", &[anchor(100)]).unwrap();
        assert!(!verified_anchors(&conn, &task_run_id)
            .unwrap()
            .iter()
            .any(|item| item.block_id == "b100"));
    }

    // covers: BR-SYS-STATE-008, BR-AG-STATE-001
    #[test]
    fn startup_and_failed_settle_clear_orphan_pending_decisions_and_emit_interrupted_fact() {
        let conn = fresh();
        let run1 = begin_turn(&conn, "ws1", "s-clean", None).unwrap();
        insert_turn(&conn, "turn-clean-1", "s-clean", &run1);
        let dr1 = propose_decision(&conn, &run1, "plan_choice", serde_json::json!({"ok": true})).unwrap();
        assert_eq!(
            latest_pending_decision_for_session(&conn, "ws1", "s-clean").unwrap(),
            Some(dr1.request_id.clone())
        );
        assert_eq!(mark_all_stale_as_interrupted(&conn).unwrap(), 1);
        assert_eq!(
            latest_pending_decision_for_session(&conn, "ws1", "s-clean").unwrap(),
            None
        );
        let status1: String = conn
            .query_row(
                "SELECT status FROM decision_requests WHERE request_id=?1",
                [&dr1.request_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status1, "resolved");

        let run2 = begin_turn(&conn, "ws1", "s-fail", None).unwrap();
        insert_turn(&conn, "turn-fail-1", "s-fail", &run2);
        let dr2 = propose_decision(&conn, &run2, "plan_choice", serde_json::json!({"ok": true})).unwrap();
        assert_eq!(
            settle_turn(&conn, &run2, TurnOutcome::Failed).unwrap(),
            Failed
        );
        assert_eq!(
            latest_pending_decision_for_session(&conn, "ws1", "s-fail").unwrap(),
            None
        );
        let status2: String = conn
            .query_row(
                "SELECT status FROM decision_requests WHERE request_id=?1",
                [&dr2.request_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status2, "resolved");

        let run3 = begin_turn(&conn, "ws1", "s-superseded", None).unwrap();
        insert_turn(&conn, "turn-sup-1", "s-superseded", &run3);
        let interrupted = interrupt_non_terminal_for_session(&conn, "ws1", "s-superseded").unwrap();
        assert_eq!(interrupted, vec![run3.clone()]);
        assert_eq!(
            rebuild_task_projection(&conn, "ws1", "s-superseded", &run3)
                .unwrap()
                .unwrap()
                .status,
            TaskRunProjectionStatusV2::Interrupted
        );
    }

    // covers: BR-AG-PERSIST-001, BR-SYS-STATE-008
    #[test]
    fn resume_bundle_includes_checkpoint_plan_steps_and_pending_diffs_without_auto_execution() {
        let conn = fresh();
        conn.execute(
            "INSERT INTO workspaces (workspace_id, root_path, is_active, opened_at) VALUES ('ws1','.',1,0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO task_runs (task_run_id, workspace_id, session_id, status, intent_summary, steps_json, created_at, updated_at) \
             VALUES ('run-1','ws1','s1','interrupted','x','[{\"kind\":\"content_chunk\"}]',0,0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO task_plans (plan_id, task_run_id, plan_json, created_at, updated_at) VALUES ('plan-1','run-1','{}',0,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO task_plan_steps (step_id, plan_id, seq, kind, label, status, updated_at) \
             VALUES ('st-1','plan-1',1,'write','写第一章','completed',0), \
                    ('st-2','plan-1',2,'write','写第二章','pending',0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at, chat_session_id) \
             VALUES ('d-1','ws1','a.md','ag','pending','payload',5,'s1')",
            [],
        )
        .unwrap();
        // 他会话/分支的 Diff 不得串入本会话续跑包。
        conn.execute(
            "INSERT INTO pending_diffs (diff_id, workspace_id, rel_path, origin_module, status, payload_ref, created_at, chat_session_id) \
             VALUES ('d-other','ws1','b.md','ag','pending','payload',6,'s-other')",
            [],
        )
        .unwrap();
        crate::ag::history::upsert_session_checkpoint(
            &conn,
            &crate::ag::history::AgentSessionCheckpointRecord {
                session_id: "s1".to_string(),
                workspace_id: "ws1".to_string(),
                summary_md: "## 目标\n第一章已完成".to_string(),
                pinned_state_json: "{\"plan\":[]}".to_string(),
                covered_through_turn_id: Some("t-3".to_string()),
                observed_tokens_per_kchars: Some(400),
                compaction_count: 1,
                updated_at: 1,
            },
        )
        .unwrap();

        let sections = build_resume_sections(&conn, "ws1", "s1", "run-1").unwrap();
        let joined = sections.join("\n");
        assert!(joined.contains("[CHECKPOINT"), "续跑包必须带检查点摘要");
        assert!(joined.contains("第一章已完成"));
        assert!(joined.contains("[PLAN STEPS"), "续跑包必须带计划步骤");
        assert!(joined.contains("1. [completed] 写第一章"));
        assert!(joined.contains("[PENDING DIFFS"), "续跑包必须带未决 Diff");
        assert!(joined.contains("d-1"));
        assert!(!joined.contains("d-other"), "他会话/分支的 Diff 不得泄露进本会话续跑包");

        // 只读组装不得改变任务状态（BR-SYS-STATE-008：绝不自动执行）。
        let status: String = conn
            .query_row(
                "SELECT status FROM task_runs WHERE task_run_id='run-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(status, "interrupted");
    }
}
