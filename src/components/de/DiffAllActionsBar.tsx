import { useState } from "react";
import { deStore, resolveProposalBatchCohort, useDeStore } from "../../store/deStore";
import { shallowEqual, useAgStoreSelector } from "../../store/agStore";
import { acceptAllDiffs, rejectAllDiffs } from "../../services/deService";
import { openDocument, saveHeadlessSession } from "../../services/edService";
import {
  selectBoundSession,
  useAgentWindowMode,
  useBoundSessionIdOverride,
} from "../ag/AgentSessionContext";
import { dispatchFloatAction } from "../../services/agentFloatBridge";

/**
 * DiffAllActionsBar 批量条（参考稿 §6.5 · PI-FE-07 / PI-AG-UI-01）。
 * 呈现位置：代理编辑面板输入框上方（AgentPanel 内）；**无待裁决且非应用中时自隐藏**（需求3）。
 * 展示态：有待裁决（红计数 + 全部接受/拒绝）→ 倒序应用中（金进度，文档靠后先应用避免行号偏移）。
 * 若刚通过全部接受修改了后台未打开文档，提供一次性「保存并打开」提示条，避免用户误以为已落盘。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-DE-DE-DIFF-010
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffAllActionsBarProps | out=DiffAllActionsBarSurface | does_not=own_db_truth
 */
export function DiffAllActionsBar() {
  const boundSessionId = useBoundSessionIdOverride();
  const isFloating = useAgentWindowMode() === "floating";
  const { diffs, batchState, acceptedBackgroundPaths } = useDeStore();
  const [savingBg, setSavingBg] = useState(false);
  const { activeSessionId, defaultSessionId } = useAgStoreSelector((s) => ({
    activeSessionId: selectBoundSession(s, boundSessionId).id,
    defaultSessionId: s.sessions[0]?.id ?? "",
  }), shallowEqual);
  // 严格按会话隔离（无 sessionId 的持久化卡仅归属默认会话，不跨会话泄漏），
  // 并过滤预览排队中及未收齐/失效的 ProposalBatch 卡片。
  const pending = diffs.filter((d) => {
    if (d.state !== "pending" || d.readonly || d.draftPreviewState === "queued") return false;
    const ownerSessionId = d.sessionId ?? defaultSessionId;
    if (ownerSessionId !== activeSessionId) return false;
    const cohort = resolveProposalBatchCohort(diffs, d);
    return cohort.status !== "waiting" && cohort.status !== "invalid";
  });
  const pendingCount = pending.length;
  // 同一 TaskRun 的分块卡合并显示，避免长任务被误认为多个互不相关的任务。
  const taskCount = new Set(
    pending.map((diff) => diff.taskRunId).filter((taskRunId): taskRunId is string => Boolean(taskRunId)),
  ).size;

  const handleSaveAndOpenBackground = async () => {
    if (savingBg || acceptedBackgroundPaths.length === 0) return;
    setSavingBg(true);
    try {
      if (isFloating) {
        await dispatchFloatAction({ type: "saveAndOpenBackgroundDiffs" });
        return;
      }
      const targets = [...acceptedBackgroundPaths];
      const failedPaths: string[] = [];
      let firstSavedPath: string | null = null;
      for (const relPath of targets) {
        const outcome = await saveHeadlessSession(relPath);
        if (outcome && outcome.ok === false) {
          failedPaths.push(relPath);
        } else if (!firstSavedPath) {
          firstSavedPath = relPath;
        }
      }
      if (failedPaths.length === 0) {
        deStore.dismissBackgroundSaveNotice();
      } else {
        // DIFF-P2-02：保存失败时保留未保存提示条，仅保留失败路径供用户重试
        deStore.setAcceptedBackgroundPaths(failedPaths);
      }
      const openTarget = firstSavedPath ?? failedPaths[0];
      if (openTarget) {
        await openDocument(openTarget);
      }
    } finally {
      setSavingBg(false);
    }
  };

  if (batchState === "applying") {
    return (
      <div className="diffbar diffbar-applying">
        <span className="label">倒序应用中…（文档靠后的修改先写入）</span>
      </div>
    );
  }
  if (pendingCount === 0 && acceptedBackgroundPaths.length > 0) {
    const firstLabel = acceptedBackgroundPaths[0].split("/").pop() ?? acceptedBackgroundPaths[0];
    const summary = acceptedBackgroundPaths.length === 1
      ? `后台文档「${firstLabel}」已接受修改，尚未保存`
      : `${acceptedBackgroundPaths.length} 个后台文档已接受修改，尚未保存`;
    return (
      <div className="diffbar diffbar-idle">
        <span className="diffbar-count" title={acceptedBackgroundPaths.join("、")}>{summary}</span>
        <div className="diffbar-actions" style={{ flexShrink: 0 }}>
          <button
            className="diffcard-accept"
            style={{ whiteSpace: "nowrap" }}
            disabled={savingBg}
            onClick={() => void handleSaveAndOpenBackground()}
          >
            {savingBg ? "保存中…" : "保存并打开"}
          </button>
          <button
            className="ghost"
            style={{ whiteSpace: "nowrap" }}
            disabled={savingBg}
            onClick={() => {
              if (isFloating) void dispatchFloatAction({ type: "dismissBackgroundSaveNotice" });
              else deStore.dismissBackgroundSaveNotice();
            }}
          >
            忽略
          </button>
        </div>
      </div>
    );
  }
  // 自隐藏：无待裁决、无进行中批次且无后台待保存提示 → 不占位。
  if (pendingCount === 0) return null;

  return (
    <div className="diffbar diffbar-idle">
      <span className="diffbar-count">
        {pendingCount} 条待裁决{taskCount > 1 ? ` · ${taskCount} 个任务` : ""}
      </span>
      <div className="diffbar-actions">
        <button
          className="diffcard-accept"
          onClick={() => {
            if (isFloating) void dispatchFloatAction({ type: "acceptAllDiffs", sessionId: activeSessionId });
            else void acceptAllDiffs(activeSessionId);
          }}
        >
          全部接受
        </button>
        <button
          className="ghost"
          onClick={() => {
            if (isFloating) void dispatchFloatAction({ type: "rejectAllDiffs", sessionId: activeSessionId });
            else void rejectAllDiffs(activeSessionId);
          }}
        >
          全部拒绝
        </button>
      </div>
    </div>
  );
}
