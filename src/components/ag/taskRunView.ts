import type { AgSession, TaskRunView, TurnCurrentAction } from "../../store/agStore";
import { humanizeToolName } from "./toolLabels";

/** 最近一条用户消息的回合身份；用于判断终态 TaskRun 是否仍属于当前对话上下文。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-009
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=SessionMessages | out=LastUserTurnIdOrUndefined | does_not=own_decision
 */
export function lastUserTurnId(session: Pick<AgSession, "messages">): string | undefined {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index];
    if (message.role === "user") return message.turnId;
  }
  return undefined;
}

/**
 * 当前会话应展示的 TaskRun 投影（TERM-AG-015 · SM-AG-04）。
 * - 非终态任务（active/waiting/projected）优先展示；
 * - 终态任务（completed/cancelled/failed/interrupted）仅在最近一条用户消息仍属于最新任务时展示，
 *   避免历史失败或已完成任务在新对话继续霸占顶部任务栏；
 * - 从未产生 TaskRun 的简单回合不展示，保持底部实时动作状态条的原行为。
 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-010
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=SessionMessagesAndRuns | out=TaskRunViewOrNull | does_not=own_decision
 */
export function selectTaskRunForSession(session: Pick<AgSession, "messages" | "taskRuns">): TaskRunView | null {
  const runs = session.taskRuns ?? [];
  if (runs.length === 0) return null;
  const isNonTerminal = (status: TaskRunView["status"]) =>
    status === "active" || status === "waiting" || status === "projected";
  const latest = runs.find((run) => isNonTerminal(run.status)) ?? runs[0];
  if (isNonTerminal(latest.status)) return latest;
  const turnId = lastUserTurnId(session);
  return turnId && latest.sourceTurnIds.includes(turnId) ? latest : null;
}

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-011
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=TurnCurrentAction | out=WaitingActionBoolean | does_not=own_decision
 */
export function isWaitingAction(action: TurnCurrentAction): boolean {
  return action.action === "deciding" || action.action === "previewing";
}

/** 实时当前动作人读文案（step_progress action → 中文）。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-012
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=TurnCurrentAction | out=CurrentActionLabel | does_not=own_decision
 */
export function currentActionLabel(action: TurnCurrentAction): string {
  switch (action.action) {
    case "reading":
      return `正在查阅 ${action.label}`;
    case "tool":
      return `正在${humanizeToolName(action.label)}…`;
    case "generating":
      return action.label || "正在生成回复…";
    case "proposing":
      return `正在起草修改建议 ${action.label}`;
    case "deciding":
      return action.label || "等待你的确认…";
    case "previewing":
      return action.label || "正在准备编辑器预览…";
  }
}
