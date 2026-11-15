import type { AgSession, TaskRunView, TurnCurrentAction } from "../../store/agStore";

/** 最近一条用户消息的回合身份；用于判断终态 TaskRun 是否仍属于当前对话上下文。 */
export function lastUserTurnId(session: AgSession): string | undefined {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index];
    if (message.role === "user") return message.turnId;
  }
  return undefined;
}

/**
 * 当前会话应展示的 TaskRun 投影（TERM-AG-015 · SM-AG-04）。
 * - 非终态任务（active/waiting/failed/interrupted/projected）总是展示；
 * - completed/cancelled 只在最近一条用户消息仍属于该任务时展示，避免新对话继续挂着上一个任务；
 * - 从未产生 TaskRun 的简单回合不展示，保持底部实时动作状态条的原行为。
 */
export function selectTaskRunForSession(session: AgSession): TaskRunView | null {
  const runs = session.taskRuns ?? [];
  if (runs.length === 0) return null;
  // 优先展示仍需要用户关注的任务（active/waiting/failed/interrupted/projected），
  // 再回退到最新的完成/取消任务；避免旧的活动任务被更新的终态任务遮住。
  const latest = runs.find((run) => run.status !== "completed" && run.status !== "cancelled") ?? runs[0];
  if (latest.status !== "completed" && latest.status !== "cancelled") return latest;
  const turnId = lastUserTurnId(session);
  return turnId && latest.sourceTurnIds.includes(turnId) ? latest : null;
}

export function isWaitingAction(action: TurnCurrentAction): boolean {
  return action.action === "deciding" || action.action === "previewing";
}

/** 实时当前动作人读文案（step_progress action → 中文）。 */
export function currentActionLabel(action: TurnCurrentAction): string {
  switch (action.action) {
    case "reading":
      return `正在读取 ${action.label}`;
    case "tool":
      return `正在执行工具 ${action.label}`;
    case "generating":
      return "正在生成回复…";
    case "proposing":
      return `正在生成修改建议 ${action.label}`;
    case "deciding":
      return action.label || "等待裁决…";
    case "previewing":
      return action.label || "正在等待编辑器预览…";
  }
}
