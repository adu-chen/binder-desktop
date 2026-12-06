//! M2-WP2.2 · `update_plan` 一等工作计划工具与准 CBT 编排记忆。
//!
//! 职责边界：
//! - 为长文分批写作、多源调研与一次性多文件项目构建提供结构化、压缩免疫的工作计划与共享口径板（`sharedFacts`）；
//! - 纯内存状态更新 + 复用既有 `AgTurnEventPayload::RouteUpdated` 向前端实时投影步骤进度（零新前端状态机）；
//! - 严禁阻塞回合（不触发 `AwaitingDecision`）、严禁写盘、严禁授予任何文件权限（`BR-SYS-STATE-008`）。

use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};

pub const MAX_PLAN_GOAL_CHARS: usize = 300;
pub const MAX_PLAN_STEPS: usize = 16;
pub const MAX_STEP_ID_CHARS: usize = 40;
pub const MAX_STEP_TITLE_CHARS: usize = 200;
pub const MAX_STEP_TARGETS: usize = 8;
pub const MAX_SHARED_FACTS: usize = 16;
pub const MAX_SHARED_FACT_CHARS: usize = 240;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanStepStatusV1 {
    Pending,
    InProgress,
    Done,
    Blocked,
    Skipped,
}

impl PlanStepStatusV1 {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "pending" | "todo" => Some(Self::Pending),
            "in_progress" | "in-progress" | "active" | "running" => Some(Self::InProgress),
            "done" | "completed" => Some(Self::Done),
            "blocked" => Some(Self::Blocked),
            "skipped" => Some(Self::Skipped),
            _ => None,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::InProgress => "in_progress",
            Self::Done => "done",
            Self::Blocked => "blocked",
            Self::Skipped => "skipped",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingPlanStepV1 {
    pub id: String,
    pub title: String,
    pub status: PlanStepStatusV1,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub targets: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingPlanV1 {
    pub revision: u64,
    pub goal: String,
    pub steps: Vec<WorkingPlanStepV1>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shared_facts: Vec<String>,
}

impl WorkingPlanV1 {
    pub fn done_count(&self) -> usize {
        self.steps
            .iter()
            .filter(|s| s.status == PlanStepStatusV1::Done)
            .count()
    }

    /// 投影为既有 `AgTurnEventPayload::RouteUpdated` 兼容的字符串步骤列表（零前端破坏）。
    pub fn to_route_updated_steps(&self) -> Vec<serde_json::Value> {
        self.steps
            .iter()
            .map(|step| {
                let target_suffix = if step.targets.is_empty() {
                    String::new()
                } else {
                    format!(" ({})", step.targets.join(", "))
                };
                serde_json::Value::String(format!(
                    "[{}] {}: {}{}",
                    step.status.as_str(),
                    step.id,
                    step.title,
                    target_suffix
                ))
            })
            .collect()
    }

    /// 渲染为紧凑机器锚定摘要（供 L2 Compaction `[PINNED RUNTIME STATE]` 确定性拼接）。
    pub fn to_compact_pinned_lines(&self) -> String {
        let mut lines = Vec::new();
        lines.push(format!(
            "plan(rev={}): {} ({}/{} done)",
            self.revision,
            self.goal,
            self.done_count(),
            self.steps.len()
        ));
        for step in &self.steps {
            let targets = if step.targets.is_empty() {
                String::new()
            } else {
                format!(" [{}]", step.targets.join(", "))
            };
            lines.push(format!(
                "  - [{}] {}: {}{}",
                step.status.as_str(),
                step.id,
                step.title,
                targets
            ));
        }
        if !self.shared_facts.is_empty() {
            lines.push("sharedFacts:".to_string());
            for fact in &self.shared_facts {
                lines.push(format!("  * {fact}"));
            }
        }
        lines.join("\n")
    }
}

/// `update_plan` 工具的 OpenAI function-calling Schema（极简，~140 tok，常驻 L1）。
pub fn update_plan_definition_json() -> serde_json::Value {
    serde_json::json!({
        "type": "function",
        "function": {
            "name": "update_plan",
            "description": "创建或更新执行计划与共享口径 sharedFacts（非阻塞、压缩免疫；阶段完成时可与其他工具并发推进步骤状态）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "goal": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 300,
                        "description": "任务目标"
                    },
                    "steps": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 16,
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string", "minLength": 1, "maxLength": 40 },
                                "title": { "type": "string", "minLength": 1, "maxLength": 200 },
                                "status": {
                                    "type": "string",
                                    "enum": ["pending", "in_progress", "done", "blocked", "skipped"]
                                },
                                "targets": {
                                    "type": "array",
                                    "items": { "type": "string" }
                                }
                            },
                            "required": ["id", "title", "status"]
                        },
                        "description": "全量有序步骤清单"
                    },
                    "sharedFacts": {
                        "type": "array",
                        "maxItems": 16,
                        "items": { "type": "string", "minLength": 1, "maxLength": 240 },
                        "description": "跨文件/章节一致的硬口径（预算/日期/术语/主色）"
                    }
                },
                "required": ["goal", "steps"]
            }
        }
    })
}

/// 静态参数校验与解析（供 `tool_registry` 校验与运行时执行共用）。
pub fn parse_and_validate_update_plan_args(
    params: &serde_json::Value,
    next_revision: u64,
) -> Result<WorkingPlanV1, String> {
    let goal = params
        .get("goal")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if goal.is_empty() || goal.chars().count() > MAX_PLAN_GOAL_CHARS {
        return Err(format!(
            "update_plan.goal 必须为 1..={MAX_PLAN_GOAL_CHARS} 字符的非空字符串"
        ));
    }

    let Some(raw_steps) = params.get("steps").and_then(|v| v.as_array()) else {
        return Err("update_plan.steps 必须是非空数组".to_string());
    };
    if raw_steps.is_empty() || raw_steps.len() > MAX_PLAN_STEPS {
        return Err(format!(
            "update_plan.steps 数量必须在 1..={MAX_PLAN_STEPS} 之间"
        ));
    }

    let mut steps = Vec::with_capacity(raw_steps.len());
    for (idx, item) in raw_steps.iter().enumerate() {
        let id = item
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("s{}", idx + 1));
        if id.chars().count() > MAX_STEP_ID_CHARS {
            return Err(format!(
                "update_plan.steps[{idx}].id 超过 {MAX_STEP_ID_CHARS} 字符上限"
            ));
        }
        let title = item
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if title.is_empty() || title.chars().count() > MAX_STEP_TITLE_CHARS {
            return Err(format!(
                "update_plan.steps[{idx}].title 必须为 1..={MAX_STEP_TITLE_CHARS} 字符的非空字符串"
            ));
        }
        let status_raw = item
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let Some(status) = PlanStepStatusV1::parse(status_raw) else {
            return Err(format!(
                "update_plan.steps[{idx}].status 非法（需为 pending/in_progress/done/blocked/skipped）"
            ));
        };
        let mut targets = Vec::new();
        if let Some(arr) = item.get("targets").and_then(|v| v.as_array()) {
            for t in arr.iter().take(MAX_STEP_TARGETS) {
                if let Some(s) = t.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                    targets.push(s.to_string());
                }
            }
        }
        steps.push(WorkingPlanStepV1 {
            id,
            title: title.to_string(),
            status,
            targets,
        });
    }

    let mut shared_facts = Vec::new();
    let facts_val = params
        .get("sharedFacts")
        .or_else(|| params.get("shared_facts"));
    if let Some(arr) = facts_val.and_then(|v| v.as_array()) {
        if arr.len() > MAX_SHARED_FACTS {
            return Err(format!(
                "update_plan.sharedFacts 最多允许 {MAX_SHARED_FACTS} 条"
            ));
        }
        for (idx, item) in arr.iter().enumerate() {
            let Some(fact) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                return Err(format!("update_plan.sharedFacts[{idx}] 必须是非空字符串"));
            };
            if fact.chars().count() > MAX_SHARED_FACT_CHARS {
                return Err(format!(
                    "update_plan.sharedFacts[{idx}] 超过 {MAX_SHARED_FACT_CHARS} 字符上限"
                ));
            }
            shared_facts.push(fact.to_string());
        }
    }

    Ok(WorkingPlanV1 {
        revision: next_revision.max(1),
        goal: goal.to_string(),
        steps,
        shared_facts,
    })
}

pub fn validate_update_plan_args(params: &serde_json::Value) -> Result<(), String> {
    parse_and_validate_update_plan_args(params, 1).map(|_| ())
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-DATA-AG-AG-TOOL-321
 * type:     DATA
 * chain:    AG-TOOL, AG-TURN
 * rules:    BR-SYS-STATE-008
 * term_ref: TERM-AG-002, TERM-AG-015
 * boundary: in=WorkingPlanUpdateArgsAndCurrentPlanSlot | out=UpdatedWorkingPlanV1AndNonBlockingJsonReceipt | effect=memory | does_not=parkForDecisionWriteDiskOrGrantCapabilities | consumer=BR-SYS-STATE-008
 */
/// 执行 `update_plan`：原地更新内存中的 `WorkingPlanV1` 并返回简洁 JSON 回执（绝不阻塞回合）。
pub fn exec_update_plan(
    params: &serde_json::Value,
    current_plan: &mut Option<WorkingPlanV1>,
) -> Result<(WorkingPlanV1, String), IpcError> {
    let next_rev = current_plan.as_ref().map_or(1, |p| p.revision.saturating_add(1));
    let updated = parse_and_validate_update_plan_args(params, next_rev)
        .map_err(|msg| IpcError::new("AG_TOOL_ARG", &msg, false, false))?;
    let receipt = serde_json::json!({
        "ok": true,
        "revision": updated.revision,
        "goal": updated.goal,
        "planStepTotal": updated.steps.len(),
        "planStepDone": updated.done_count(),
        "sharedFactsCount": updated.shared_facts.len(),
        "summary": format!(
            "工作计划已更新（rev={}，已完成 {}/{} 步，锁定 {} 条共享口径）。请按计划继续执行下一步。",
            updated.revision,
            updated.done_count(),
            updated.steps.len(),
            updated.shared_facts.len()
        ),
    });
    let json_receipt = serde_json::to_string(&receipt)
        .map_err(|e| IpcError::new("AG_PLAN_SERIALIZE_FAILED", &format!("{e}"), false, false))?;
    *current_plan = Some(updated.clone());
    Ok((updated, json_receipt))
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-SYS-STATE-008
    #[test]
    fn update_plan_validates_tracks_revisions_and_projects_route_steps() {
        assert!(validate_update_plan_args(&serde_json::json!({ "goal": "", "steps": [] })).is_err());
        assert!(validate_update_plan_args(&serde_json::json!({
            "goal": "立项包",
            "steps": [{ "id": "s1", "title": "建表", "status": "bogus" }]
        }))
        .is_err());

        let mut slot = None;
        let (plan1, r1) = exec_update_plan(
            &serde_json::json!({
                "goal": "搭建 4 文件项目材料包",
                "steps": [
                    { "id": "s1", "title": "提交目录蓝图", "status": "done" },
                    { "id": "s2", "title": "创建预算明细表", "status": "in_progress", "targets": ["预算明细.xlsx"] }
                ],
                "sharedFacts": ["总预算：78.50 万元", "主色：#0F4761"]
            }),
            &mut slot,
        )
        .expect("plan v1");
        assert_eq!(plan1.revision, 1);
        assert_eq!(plan1.done_count(), 1);
        assert_eq!(plan1.shared_facts.len(), 2);
        let v1: serde_json::Value = serde_json::from_str(&r1).unwrap();
        assert_eq!(v1["ok"], true);
        assert_eq!(v1["planStepTotal"], 2);
        assert_eq!(v1["planStepDone"], 1);
        assert_eq!(v1["sharedFactsCount"], 2);

        let route_steps = plan1.to_route_updated_steps();
        assert_eq!(route_steps.len(), 2);
        assert!(route_steps[1].as_str().unwrap().contains("预算明细.xlsx"));

        let pinned = plan1.to_compact_pinned_lines();
        assert!(pinned.contains("总预算：78.50 万元"));
        assert!(pinned.contains("[in_progress] s2"));

        let (plan2, _) = exec_update_plan(
            &serde_json::json!({
                "goal": "搭建 4 文件项目材料包",
                "steps": [
                    { "id": "s1", "title": "提交目录蓝图", "status": "done" },
                    { "id": "s2", "title": "创建预算明细表", "status": "done", "targets": ["预算明细.xlsx"] }
                ]
            }),
            &mut slot,
        )
        .expect("plan v2");
        assert_eq!(plan2.revision, 2);
        assert_eq!(plan2.done_count(), 2);
    }
}
