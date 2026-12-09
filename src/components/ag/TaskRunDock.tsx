import { useEffect, useRef, useState } from "react";
import {
  shallowEqual,
  useAgStoreSelector,
  type TaskRunView,
  type TaskRunViewStatus,
  type TaskStepView,
} from "../../store/agStore";
import { useDeStoreSelector } from "../../store/deStore";
import { refreshSessionTaskRuns, startTurn } from "../../services/agService";
import { currentActionLabel, selectTaskRunForSession } from "./taskRunView";
import { selectBoundSession, useAgentWindowMode, useBoundSessionIdOverride } from "./AgentSessionContext";

type DockTone = "run" | "need" | "fail" | "done" | "end";

const STEP_ICON: Record<string, string> = {
  completed: "✓",
  active: "●",
  waiting: "⏸",
  candidate: "○",
  failed: "✕",
  cancelled: "—",
};

const WORKING_PLAN_STEP_RE = /^\[(done|in_progress|pending|blocked|skipped|failed|cancelled)\]\s+(.+)$/i;

function parseWorkingPlanSteps(steps: TaskStepView[]): TaskStepView[] | null {
  if (steps.length === 0) return null;
  const parsed: TaskStepView[] = [];
  for (const step of steps) {
    const match = step.label.trim().match(WORKING_PLAN_STEP_RE);
    if (!match) return null;
    const rawStatus = match[1].toLowerCase();
    const status: TaskStepView["status"] =
      rawStatus === "done"
        ? "completed"
        : rawStatus === "in_progress"
          ? "active"
          : rawStatus === "blocked"
            ? "waiting"
            : rawStatus === "failed"
              ? "failed"
              : rawStatus === "skipped" || rawStatus === "cancelled"
                ? "cancelled"
                : "candidate";
    parsed.push({
      ...step,
      status,
      label: match[2].trim(),
    });
  }
  return parsed;
}

/**
 * 单 Agent 任务编排坞（TERM-AG-015 · SM-AG-04 · B 原型方案）。
 *
 * 绑定当前会话的最新 TaskRun 只读投影：状态、目标、进度、observed/candidate 与待裁决入口。
 * 默认折叠为一行状态 + 目标 + 步数；展开后才展示步骤明细。
 * 不设自动继续开关与暂停/恢复：续跑是默认行为，停止仍由 Composer 的发送键承担。
 * 终态 TaskRun 仅在最近一条用户消息仍属于该任务时展示，避免新对话继续挂着旧任务。
 */
/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-029
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=TaskRunDockProps | out=TaskRunDockSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function TaskRunDock() {
  const boundSessionId = useBoundSessionIdOverride();
  const isFloating = useAgentWindowMode() === "floating";
  const { sessionId, run, plans, decision, turnActive, currentAction } = useAgStoreSelector((state) => {
    const session = selectBoundSession(state, boundSessionId);
    const sid = session.id;
    return {
      sessionId: sid,
      run: selectTaskRunForSession(session),
      plans: session.taskPlans,
      decision: state.pendingDecisions[sid] ?? null,
      turnActive: Boolean(state.activeTurns[sid]),
      currentAction: state.currentActions[sid] ?? null,
    };
  }, shallowEqual);

  const { totalDiffCount, pendingDiffCount } = useDeStoreSelector((deState) => {
    let pending = 0;
    const runTurnIds = run ? new Set(run.sourceTurnIds) : null;
    if (run && runTurnIds) {
      for (const diff of deState.diffs) {
        if (
          diff.state === "pending"
          && diff.sessionId === sessionId
          && (diff.taskRunId === run.taskRunId || (diff.turnId ? runTurnIds.has(diff.turnId) : false))
        ) {
          pending += 1;
        }
      }
    }
    return { totalDiffCount: deState.diffs.length, pendingDiffCount: pending };
  }, shallowEqual);

  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setExpanded(false);
  }, [sessionId]);

  // 新提案/新裁决出现时补一次投影：TaskRun 在工具执行边界才落库，不能只等回合终态刷新。
  useEffect(() => {
    if (isFloating) return;
    void refreshSessionTaskRuns(sessionId);
  }, [isFloating, sessionId, totalDiffCount, decision?.requestId]);

  if (!run) return null;

  const revision = run.currentRouteRevision ?? 1;
  const planList = plans ?? [];
  const runPlans = planList.filter((candidate) => candidate.taskRunId === run.taskRunId);
  const plan = runPlans.find((candidate) => candidate.routeRevision === revision)
    ?? runPlans[0];
  const revisionNote = revision > 1 ? plan?.summary ?? "" : "";
  const waitingNote = !decision && run.waitingOn.length > 0 ? run.waitingOn.join("；") : "";
  // F4：当任务包含 update_plan 产出的结构化计划步骤时，进度条与步数严格按计划步骤（如 6/6）统计，
  // 不与底层工具调用数（observedSteps，如 24/24）混算冲突；若 run.candidateSteps 尚未同步或为空，
  // 兜底从同 taskRunId 的 taskPlans 中查找最新的结构化计划步骤。
  const planWorkingSteps = [...runPlans]
    .sort((a, b) => (b.throughSeq - a.throughSeq) || (b.routeRevision - a.routeRevision))
    .map((candidate) => parseWorkingPlanSteps(candidate.candidateSteps))
    .find((steps): steps is TaskStepView[] => steps !== null) ?? null;
  const workingPlanSteps = parseWorkingPlanSteps(run.candidateSteps) ?? planWorkingSteps;
  const isCompletedTerminal = run.status === "completed" && !turnActive && !decision;
  // Wave 5 F6：非计划模式进入 completed 终态后，剔除未执行的残留 candidateSteps，
  // 并将已自愈恢复的中间失败工具步计为已收敛步数（避免终态“已完成”仍显示 10/11）；
  // 展开明细仍原样保留各 observedSteps 的真实状态图标（✓/✕）。
  const effectiveCandidateSteps = isCompletedTerminal ? [] : run.candidateSteps;
  const completed = workingPlanSteps
    ? workingPlanSteps.filter((step) => step.status === "completed" || step.status === "cancelled").length
    : isCompletedTerminal
      ? run.observedSteps.length
      : run.observedSteps.filter((step) => step.status === "completed").length;
  const total = workingPlanSteps
    ? workingPlanSteps.length
    : run.observedSteps.length + effectiveCandidateSteps.length;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  const status = dockStatus(run, turnActive, Boolean(decision));
  const action = turnActive ? currentAction : null;
  // AG-TASK-RESUME-FORK-01：仅在中断态且仍有未完成步骤/既有进度时提供显式续跑按钮；
  // 绝不在初始化、切换会话或启动时自动触发（BR-SYS-STATE-008）。
  const hasUnfinishedPlan = (workingPlanSteps ?? []).some(
    (step) => step.status === "active" || step.status === "candidate" || step.status === "waiting",
  );
  const canResumeTask = run.status === "interrupted"
    && !turnActive
    && !decision
    && (hasUnfinishedPlan || run.observedSteps.length > 0);
  const resumeTask = () => {
    if (!canResumeTask) return;
    void startTurn("继续上次未完成的任务，从当前未完成步骤继续；不要重复已完成的操作。", {
      autoContinue: true,
      internalContinuation: true,
      targetSessionId: sessionId,
      continuation: { taskRunId: run.taskRunId },
    }).catch((error) => console.error("[ag-resume] manual task resume failed", error));
  };

  const jumpToPending = () => {
    const scroller = rootRef.current?.closest(".chatpanel")?.querySelector(".chatpanel-scroll");
    const card = scroller?.querySelector<HTMLElement>(".diffcard-pending");
    if (card && typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };

  return (
    <div className="taskdock" role="region" aria-label="任务编排" ref={rootRef}>
      <div className="taskdock-head">
        <span className={`taskdock-badge is-${status.tone}`}>{status.label}</span>
        <span className="taskdock-goal" title={run.goal}>{run.goal}</span>
        <button
          type="button"
          className="taskdock-expand"
          aria-expanded={expanded}
          aria-label={expanded ? "收起任务编排" : "展开任务编排"}
          title={expanded ? "收起任务编排" : "展开任务编排"}
          onClick={() => setExpanded((value) => !value)}
        >
          <svg
            className="taskdock-chevron"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6 3.5L10.5 8L6 12.5" />
          </svg>
        </button>
      </div>
      <div className="taskdock-meta">
        <div
          className="taskdock-track"
          role="progressbar"
          aria-label="任务步骤进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div className={`taskdock-fill is-${status.tone}`} style={{ width: `${percent}%` }} />
        </div>
        <span className="taskdock-count">{completed}/{total}</span>
        {canResumeTask && (
          <button
            type="button"
            className="taskdock-chip taskdock-resume"
            title="显式续跑中断任务，带入检查点、计划进度与磁盘对账"
            onClick={resumeTask}
          >
            继续未完成任务（已完成 {completed}/{total} 步）
          </button>
        )}
        {pendingDiffCount > 0 && (
          <button
            type="button"
            className="taskdock-chip"
            title="跳到第一张待裁决修改卡"
            onClick={jumpToPending}
          >
            待裁决 {pendingDiffCount}
          </button>
        )}
        {revision > 1 && (
          <span className="taskdock-rev" title={revisionNote || `路线修订 v${revision}`}>
            修订 v{revision}
          </span>
        )}
      </div>
      {action && !decision && (
        <div className="taskdock-action" role="status" aria-live="polite" aria-atomic="true">
          <span className="taskdock-spinner" aria-hidden="true" />
          <span>{currentActionLabel(action)}</span>
        </div>
      )}
      {expanded && (
        <div className="taskdock-body">
          {revisionNote && (
            <div className="taskdock-note">当前路线 v{revision}：{revisionNote}</div>
          )}
          {waitingNote && <div className="taskdock-note is-wait">等待：{waitingNote}</div>}
          {workingPlanSteps ? (
            <>
              <div className="taskdock-section">
                <div className="taskdock-section-title">计划步骤 · {completed}/{total}</div>
                {workingPlanSteps.map((step) => <TaskStepRow key={step.stepId} step={step} />)}
              </div>
              <div className="taskdock-section">
                <div className="taskdock-section-title">执行记录 · {run.observedSteps.length}</div>
                {run.observedSteps.length > 0
                  ? run.observedSteps.map((step) => <TaskStepRow key={step.stepId} step={step} />)
                  : <span className="taskdock-empty">暂无</span>}
              </div>
            </>
          ) : (
            <>
              <div className="taskdock-section">
                <div className="taskdock-section-title">已发生 · {run.observedSteps.length}</div>
                {run.observedSteps.length > 0
                  ? run.observedSteps.map((step) => <TaskStepRow key={step.stepId} step={step} />)
                  : <span className="taskdock-empty">暂无</span>}
              </div>
              <div className="taskdock-section">
                <div className="taskdock-section-title">待执行 · {effectiveCandidateSteps.length}</div>
                {effectiveCandidateSteps.length > 0
                  ? effectiveCandidateSteps.map((step) => <TaskStepRow key={step.stepId} step={step} />)
                  : <span className="taskdock-empty">无后续步骤</span>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TaskStepRow({ step }: { step: TaskStepView }) {
  return (
    <div className={`taskdock-step taskdock-step-${step.status}`} title={step.result || undefined}>
      <span className="taskdock-step-icon" aria-hidden="true">{STEP_ICON[step.status] ?? "○"}</span>
      <span className="taskdock-step-label">{step.label}</span>
    </div>
  );
}

function dockStatus(
  run: TaskRunView,
  turnActive: boolean,
  hasPendingDecision: boolean,
): { label: string; tone: DockTone } {
  if (hasPendingDecision) return { label: "等待裁决", tone: "need" };
  if (turnActive && run.status !== "waiting") {
    const round = run.sourceTurnIds.length;
    return { label: round > 1 ? `自动继续中 · 第 ${round} 轮` : "执行中", tone: "run" };
  }
  return dockStatusForProjection(run.status);
}

function dockStatusForProjection(status: TaskRunViewStatus): { label: string; tone: DockTone } {
  switch (status) {
    case "waiting":
      return { label: "等待你的输入", tone: "need" };
    case "failed":
      return { label: "执行失败", tone: "fail" };
    case "interrupted":
      return { label: "已中断 · 点击「继续任务」将带入检查点、计划进度与未决变更", tone: "fail" };
    case "completed":
      return { label: "已结束 · 已完成", tone: "done" };
    case "cancelled":
      return { label: "已结束 · 已停止", tone: "end" };
    case "projected":
      return { label: "已计划", tone: "run" };
    case "active":
      return { label: "执行中", tone: "run" };
  }
}
