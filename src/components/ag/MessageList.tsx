import { Fragment, useEffect, useRef, useState } from "react";
import { activeSession, useAgStore, type ChatMessage } from "../../store/agStore";
import { useDeStore } from "../../store/deStore";
import type { MessageContentPart, ReferencePayload } from "../../services/referencePayload";
import { DiffList } from "../de/DiffList";
import { ToolCallCard } from "./ToolCallCard";
import { PlanCard } from "./PlanCard";
import { MessageFlow } from "./MessageFlow";
import { startTurn, continueSavedResourceGroup, inspectTurnEffects } from "../../services/agService";
import { currentActionLabel, isWaitingAction, selectTaskRunForSession } from "./taskRunView";

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-014
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * term_ref: TERM-AG-011
 * boundary: in=ActiveSessionMessagesToolCallsAndAnchoredDiffs | out=orderedMessageStreamRender | effect=memory | caller_context=agentPanelMessageListRender | does_not=render_user_message_as_markdown_or_move_diffs_off_turn | consumer=BR-AG-UI-001
 *
 * 消息流（A-SYS-C-T-02 §3 · PI-FE-06 / PI-AG-UI-01 · AG-MSG-RENDER-01）。
 * 渲染活动会话的 AgentTurn 消息（含流式回显光标）+ ToolCall 状态卡。
 * assistant 消息经 MessageFlow 按回合内时序（text/tool/diff 消息片段）交错渲染；
 * 人类消息靠右、AI 消息靠左（需求2，CSS .msg-user 对齐控制）。
 */
export function MessageList() {
  const state = useAgStore();
  const { diffs } = useDeStore();
  const session = activeSession(state);
  const { messages, toolCalls } = session;
  // 编排坞存在时由坞承担任务级状态，避免底部重复一条当前动作条。
  const taskRun = selectTaskRunForSession(session);
  const endRef = useRef<HTMLDivElement>(null);
  const [retryFeedback, setRetryFeedback] = useState<Record<string, string>>({});
  const [unverifiedRecovery, setUnverifiedRecovery] = useState<Record<string, {
    effectSummary?: string;
    pendingDiffCount: number;
    totalDiffCount: number;
    resumableTaskRunId?: string;
  }>>({});
  const [retrying, setRetrying] = useState<string | null>(null);
  const retryingRef = useRef(false);
  const [effectFeedback, setEffectFeedback] = useState<Record<string, string>>({});
  const [resumingSavedGroup,setResumingSavedGroup]=useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmRegenId, setConfirmRegenId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const regenerateMessage = async (assistantMsg: ChatMessage, userMsg: ChatMessage) => {
    const key = `${session.id}:${assistantMsg.id}`;
    if (retryingRef.current || state.sending) return;
    retryingRef.current = true;
    setRetrying(key);
    setConfirmRegenId(null);
    try {
      await startTurn(userMsg.content, {
        displayParts: userMsg.parts,
        references: referencesFromParts(userMsg.parts),
      });
    } catch (error) {
      setRetryFeedback((previous) => ({
        ...previous,
        [key]: error instanceof Error ? error.message : "重新生成失败。",
      }));
    } finally {
      retryingRef.current = false;
      setRetrying(null);
    }
  };

  const copyMessagesText = async (targetId: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(targetId);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  };
  const continueSaved = async (message: typeof messages[number]) => {
    if (!message.awaitingResourceSave || resumingSavedGroup) return;
    const key=`${session.id}:${message.id}`;
    setResumingSavedGroup(true);
    try {
      const feedback=await continueSavedResourceGroup(message.awaitingResourceSave.requestId);
      setEffectFeedback(previous=>({...previous,[key]:feedback}));
    } catch(error) {
      const failure=error as {message?:string};
      setEffectFeedback(previous=>({...previous,[key]:failure?.message??String(error)}));
    } finally { setResumingSavedGroup(false); }
  };
  const retryMessage = async (message: typeof messages[number], effectVerified = false) => {
    const key = `${session.id}:${message.id}`;
    if (retryingRef.current) return;
    if (!message.turnId) {
      setRetryFeedback((previous) => ({ ...previous, [key]: "原回合身份缺失，无法核对已有操作，未重新执行。" }));
      return;
    }
    retryingRef.current = true;
    setRetrying(key);
    setRetryFeedback((previous) => ({ ...previous, [key]: "" }));
    try {
      await startTurn(message.content, {
        displayParts: message.parts,
        references: referencesFromParts(message.parts),
        retryOf: effectVerified
          ? { sessionId: session.id, turnId: message.turnId, effectVerified: true }
          : { sessionId: session.id, turnId: message.turnId },
      });
      setUnverifiedRecovery((previous) => {
        if (!previous[key]) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "重试核验失败，未重新执行。";
      setRetryFeedback((previous) => ({ ...previous, [key]: errorMessage }));
      if (errorMessage.includes("AG_RETRY_EFFECT_UNVERIFIED") && message.turnId) {
        let effectSummary: string | undefined;
        try {
          const inspected = await inspectTurnEffects(session.id, message.turnId);
          if (typeof inspected === "string" && inspected.trim()) {
            effectSummary = inspected;
          }
        } catch {
          effectSummary = undefined;
        }
        const turnDiffs = sessionDiffs.filter((d) => d.turnId === message.turnId);
        const pendingDiffCount = turnDiffs.filter((d) => d.state === "pending").length;
        const runs = session.taskRuns ?? [];
        const matchedRun = runs.find((run) => (
          message.taskRunId ? run.taskRunId === message.taskRunId : run.sourceTurnIds.includes(message.turnId!)
        )) ?? (taskRun && taskRun.sourceTurnIds.includes(message.turnId) ? taskRun : undefined);
        const resumableTaskRunId = matchedRun
          && matchedRun.status === "interrupted"
          && (matchedRun.observedSteps.length > 0 || matchedRun.candidateSteps.length > 0)
          ? matchedRun.taskRunId
          : undefined;
        setUnverifiedRecovery((previous) => ({
          ...previous,
          [key]: {
            effectSummary,
            pendingDiffCount,
            totalDiffCount: turnDiffs.length,
            resumableTaskRunId,
          },
        }));
      }
    } finally {
      retryingRef.current = false;
      setRetrying(null);
    }
  };
  const continueInterruptedTask = async (message: typeof messages[number], taskRunId: string) => {
    const key = `${session.id}:${message.id}`;
    if (retryingRef.current || state.sending) return;
    retryingRef.current = true;
    setRetrying(key);
    setRetryFeedback((previous) => ({ ...previous, [key]: "" }));
    try {
      await startTurn("继续上次未完成的任务，从最后一个已完成块之后继续。", {
        autoContinue: true,
        internalContinuation: true,
        targetSessionId: session.id,
        continuation: { taskRunId },
        mentions: message.relPath ? [message.relPath] : [],
      });
      setUnverifiedRecovery((previous) => {
        if (!previous[key]) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
    } catch (error) {
      setRetryFeedback((previous) => ({
        ...previous,
        [key]: error instanceof Error ? error.message : "继续任务失败，未重新执行。",
      }));
    } finally {
      retryingRef.current = false;
      setRetrying(null);
    }
  };
  /** 贴底跟随标记（修复流式会话流跳动）：用户向上滚动离开底部阈值后暂停自动拉底，回到底部后恢复。
   *  流式 chunk 高频到达时若每次都 smooth 滚动，动画互相打断会造成上下抖动，故贴底时用非动画直接置底。 */
  const stickToBottomRef = useRef(true);
  const sessionDiffs = diffs
    .filter((d) => d.sessionId === session.id)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const fallbackDiffs = sessionDiffs.filter((d) => !d.anchorMessageId);
  const diffsForMessage = (messageId: string) => sessionDiffs.filter((d) => d.anchorMessageId === messageId);
  const fallbackToolCalls = toolCalls.filter((t) => !t.anchorMessageId);
  const toolCallsForMessage = (messageId: string) => [
    ...toolCalls.filter((t) => t.anchorMessageId === messageId),
    ...(messages.find((m) => m.id === messageId)?.toolCalls ?? []),
  ];

  // 滚动容器（.chatpanel-scroll）贴底状态跟踪：用户向上滚动查看历史/卡片 → 暂停自动跟随；
  // 回到底部阈值内 → 恢复跟随。避免流式/卡片更新把用户强制拉回底部造成会话流跳动。
  useEffect(() => {
    const el = endRef.current?.closest(".chatpanel-scroll") as HTMLElement | null;
    if (!el) return;
    const update = () => {
      stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    };
    el.addEventListener("scroll", update, { passive: true });
    update();
    return () => el.removeEventListener("scroll", update);
  }, []);

  // 内容变化（切换会话 / 流式 chunk / 工具卡 / diff 卡）时：切换会话重置贴底状态，贴底状态直接置底。
  useEffect(() => {
    stickToBottomRef.current = true;
  }, [session.id]);

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = endRef.current?.closest(".chatpanel-scroll") as HTMLElement | null;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [session.id, messages, diffs]);

  return (
    <div className="msglist">
      {messages.length === 0 && (
        <p className="muted msglist-empty">向 AI 描述你想要的修改，生成的改动将以 Diff 卡呈现，确认后才落盘。</p>
      )}
      {messages.map((m, index) => {
        const detailKey = `${session.id}:${m.id}`;
        const turnInProgressByTaskRun = Boolean(
          taskRun
          && (taskRun.status === "active" || taskRun.status === "waiting")
          && m.turnId
          && taskRun.sourceTurnIds.includes(m.turnId),
        );
        const turnHasActiveRuntime = Boolean(
          (state.activeTurn?.sessionId === session.id && state.activeTurn.turnId === m.turnId)
          || (state.pendingDecision?.sessionId === session.id && state.pendingDecision.turnId === m.turnId)
          || messages.some((message) => message.turnId === m.turnId && (message.streaming || message.awaitingResourceSave))
          || turnInProgressByTaskRun,
        );
        const turnHasPendingTool = Boolean(
          turnHasActiveRuntime
          && m.turnId
          && messages.some((message) => (
            message.turnId === m.turnId
            && toolCallsForMessage(message.id).some((tc) => (
              !tc.readonly && (tc.state === "pending" || tc.state === "executing" || tc.state === "awaiting_confirmation")
            ))
          )),
        );
        const isDraftFailure = m.role === "user"
          && m.turnStatus === "draft"
          && (!state.activeTurn || state.activeTurn.turnId !== m.turnId)
          && !(state.pendingDecision?.sessionId === session.id && state.pendingDecision.turnId === m.turnId)
          && !messages.some((message) => message.turnId === m.turnId && message.awaitingResourceSave)
          && !turnInProgressByTaskRun
          && !turnHasPendingTool;
        const showFooter = m.role === "assistant" && !m.error && isInteractionTailAssistant(messages, index);
        const interaction = showFooter ? collectInteractionGroup(messages, index) : null;
        const turnStillRunning = interaction
          ? interaction.assistantMessages.some((item) => Boolean(
              item.streaming
              || (state.activeTurn?.sessionId === session.id && state.activeTurn.turnId === item.turnId)
              || (state.pendingDecision?.sessionId === session.id && state.pendingDecision.turnId === item.turnId)
              || item.turnStatus === "draft"
              || item.turnStatus === "clarifying"
              || item.awaitingResourceSave
              || (taskRun
                && (taskRun.status === "active" || taskRun.status === "waiting")
                && item.turnId
                && taskRun.sourceTurnIds.includes(item.turnId)),
            ))
          : false;

        return (
        <Fragment key={m.id}>
          {m.role === "assistant" && m.internalContinuation && (
            <div className="msg-continuation-divider" role="separator" aria-label="自动继续">
              <span>自动继续</span>
            </div>
          )}
          <div className={`msg msg-${m.role}${m.error ? " msg-error" : ""}`}>
            <span className="label msg-role">{m.role === "user" ? "你" : "AI"}</span>
            {m.role === "assistant" ? (
              <>
                <MessageFlow
                  message={m}
                  toolCalls={toolCallsForMessage(m.id)}
                  diffs={diffsForMessage(m.id)}
                  report={m.turnId ? state.projectReports[m.turnId] : undefined}
                />
                {showFooter && interaction && !turnStillRunning && (
                  <AssistantMessageFooter
                    startedAt={interaction.startedAt}
                    completedAt={interaction.completedAt}
                    copied={copiedId === m.id}
                    confirmingRegenerate={confirmRegenId === m.id}
                    errorFeedback={retryFeedback[`${session.id}:${m.id}`]}
                    retryDisabled={retrying !== null || state.sending || !interaction.userMessage}
                    onCopy={() => void copyMessagesText(m.id, interaction.combinedText)}
                    onRegenerate={() => {
                      const userMsg = interaction.userMessage;
                      if (!userMsg) return;
                      const groupTurnIds = new Set(interaction.turnIds);
                      const groupMsgIds = new Set(interaction.assistantMessages.map((item) => item.id));
                      const hasTurnDiffs = sessionDiffs.some(
                        (d) => (d.turnId && groupTurnIds.has(d.turnId)) || (d.anchorMessageId && groupMsgIds.has(d.anchorMessageId)),
                      );
                      if (hasTurnDiffs) {
                        setConfirmRegenId(m.id);
                        return;
                      }
                      void regenerateMessage(m, userMsg);
                    }}
                    onConfirmRegenerate={() => {
                      if (interaction.userMessage) void regenerateMessage(m, interaction.userMessage);
                    }}
                    onCancelRegenerate={() => setConfirmRegenId(null)}
                  />
                )}
              </>
            ) : (
              <div className="msg-body">
                {m.parts?.length ? <MessageParts parts={m.parts} /> : m.content}
                {m.streaming && <span className="msg-caret" aria-hidden />}
              </div>
            )}
          </div>
          {isDraftFailure && (
            <div className="msg msg-assistant msg-error">
              <span className="label msg-role">AI</span>
              <div className="msg-body">
                本回合未完成。
                {m.turnFailure && <span> {m.turnFailure.message}（{m.turnFailure.code}） </span>}
                <button className="ghost" disabled={retrying !== null || state.sending} onClick={() => void retryMessage(m)}>
                  重新生成
                </button>
                {retryFeedback[detailKey] && <span role="status"> {retryFeedback[detailKey]} </span>}
                {unverifiedRecovery[detailKey] && (
                  <div className="msg-retry-recovery">
                    {(unverifiedRecovery[detailKey].effectSummary || unverifiedRecovery[detailKey].totalDiffCount > 0) && (
                      <div className="msg-retry-effect-summary">
                        {unverifiedRecovery[detailKey].totalDiffCount > 0 && (
                          <span>
                            本回合关联 {unverifiedRecovery[detailKey].totalDiffCount} 项修改建议（其中{" "}
                            {unverifiedRecovery[detailKey].pendingDiffCount} 项待裁决）。{" "}
                          </span>
                        )}
                        {unverifiedRecovery[detailKey].effectSummary && (
                          <span>{unverifiedRecovery[detailKey].effectSummary}</span>
                        )}
                      </div>
                    )}
                    <div className="msg-retry-actions">
                      {unverifiedRecovery[detailKey].resumableTaskRunId && (
                        <button
                          className="ghost"
                          disabled={retrying !== null || state.sending}
                          onClick={() => void continueInterruptedTask(m, unverifiedRecovery[detailKey].resumableTaskRunId!)}
                        >
                          继续未完成任务
                        </button>
                      )}
                      <button
                        className="ghost"
                        disabled={retrying !== null || state.sending}
                        onClick={() => void retryMessage(m, true)}
                      >
                        确认已核对，仍重新生成
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          {m.role === "assistant" && m.awaitingResourceSave && (
            <div className="msg-resource-save" role="status">
              等待审阅并保存 {m.awaitingResourceSave.path}；原任务尚未完成，后续操作未执行。
              <button className="ghost" disabled={resumingSavedGroup || state.sending} onClick={()=>void continueSaved(m)}>核对已保存内容并继续</button>
              {effectFeedback[`${session.id}:${m.id}`] && <span>{effectFeedback[`${session.id}:${m.id}`]}</span>}
            </div>
          )}
          {m.role === "user" && m.completionReason === "answer_incomplete" && (
            <div className="msg-stage-summary" role="status">
              响应流已结束，但回答可能未完整（存在未闭合的表格或代码结构）。已保留正文；可在输入框明确要求继续回答。不会自动重试工具或重复执行操作。
            </div>
          )}
        </Fragment>
        );
      })}

      <DiffList diffs={fallbackDiffs} label="未归属修改建议" />

      {fallbackToolCalls.length > 0 && (
        <div className="toolcalls">
          <span className="label">未归属工具调用</span>
          {fallbackToolCalls.map((t) => (
            <ToolCallCard key={t.id} tool={t} />
          ))}
        </div>
      )}

      {/* 仅在无 TaskRun 且仍有未执行候选步骤的极端降级场景才兜底展示最新 PlanCard，避免与顶部 TaskRunDock 重复。 */}
      {!taskRun && (() => {
        const latestPlan = session.taskPlans?.[session.taskPlans.length - 1];
        return latestPlan && latestPlan.candidateSteps.length > 0
          ? <PlanCard key={latestPlan.planId} plan={latestPlan} />
          : null;
      })()}

      {/* AG-1.0-DECISION-CARD-01：任务级裁决已迁移至 Composer 上方的 DecisionBar（独立固定区），
          信息流内不再渲染裁决卡；此处仅保留实时当前动作状态条。 */}
      {!taskRun && state.currentAction?.sessionId === session.id && !state.pendingDecision && (
        <div className={`turn-statusbar${isWaitingAction(state.currentAction) ? " turn-statusbar-waiting" : ""}`}>
          {!isWaitingAction(state.currentAction) && <span className="turn-statusbar-spinner" aria-hidden />}
          <span className="turn-statusbar-label">{currentActionLabel(state.currentAction)}</span>
        </div>
      )}

      <div ref={endRef} />
    </div>
  );
}

function referencesFromParts(parts?: MessageContentPart[]): ReferencePayload[] {
  return (parts ?? []).flatMap((part) => (part.type === "reference" ? [part.payload] : []));
}

function isInteractionTailAssistant(messages: ChatMessage[], index: number): boolean {
  const current = messages[index];
  if (!current || current.role !== "assistant" || current.error) return false;
  for (let i = index + 1; i < messages.length; i += 1) {
    const next = messages[i];
    if (next.role === "user") return true;
    if (next.role === "assistant" && !next.error) return false;
  }
  return true;
}

function messageTextContent(message: ChatMessage): string {
  return message.content
    || message.segments?.filter((seg) => seg.kind === "text").map((seg) => seg.text).join("\n\n")
    || "";
}

function collectInteractionGroup(messages: ChatMessage[], tailIndex: number): {
  userMessage?: ChatMessage;
  assistantMessages: ChatMessage[];
  turnIds: string[];
  startedAt?: number;
  completedAt?: number;
  combinedText: string;
} {
  let userMessage: ChatMessage | undefined;
  const assistantMessages: ChatMessage[] = [];
  for (let i = tailIndex; i >= 0; i -= 1) {
    const item = messages[i];
    if (item.role === "user") {
      userMessage = item;
      break;
    }
    if (item.role === "assistant" && !item.error) {
      assistantMessages.unshift(item);
    }
  }
  const first = assistantMessages[0];
  const last = assistantMessages[assistantMessages.length - 1];
  const turnIds = Array.from(
    new Set(
      [userMessage?.turnId, ...assistantMessages.map((item) => item.turnId)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  );
  const combinedText = assistantMessages.map(messageTextContent).filter(Boolean).join("\n\n");
  return {
    userMessage,
    assistantMessages,
    turnIds,
    startedAt: first?.startedAt,
    completedAt: last?.completedAt,
    combinedText,
  };
}

function formatMessageEndTime(completedAt?: number, startedAt?: number): string | null {
  if (!completedAt || !Number.isFinite(completedAt)) return null;
  const dt = new Date(completedAt);
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  const timeText = `${hh}:${mm}`;
  if (!startedAt || !Number.isFinite(startedAt) || completedAt < startedAt) {
    return timeText;
  }
  const totalSeconds = (completedAt - startedAt) / 1000;
  let durationText: string;
  if (totalSeconds < 60) {
    durationText = `${Math.max(0.1, totalSeconds).toFixed(1)}s`;
  } else {
    const mins = Math.floor(totalSeconds / 60);
    const secs = Math.round(totalSeconds % 60);
    durationText = secs === 60 ? `${mins + 1}m 0s` : `${mins}m ${secs}s`;
  }
  return `${timeText} · ${durationText}`;
}

function AssistantMessageFooter({
  startedAt,
  completedAt,
  copied,
  confirmingRegenerate,
  errorFeedback,
  retryDisabled,
  onCopy,
  onRegenerate,
  onConfirmRegenerate,
  onCancelRegenerate,
}: {
  startedAt?: number;
  completedAt?: number;
  copied: boolean;
  confirmingRegenerate: boolean;
  errorFeedback?: string;
  retryDisabled: boolean;
  onCopy: () => void;
  onRegenerate: () => void;
  onConfirmRegenerate: () => void;
  onCancelRegenerate: () => void;
}) {
  const timeLabel = formatMessageEndTime(completedAt, startedAt);
  return (
    <div className="msg-footer">
      {timeLabel && <span className="msg-footer-time">{timeLabel}</span>}
      <button
        type="button"
        className={`msg-footer-btn${copied ? " is-copied" : ""}`}
        aria-label="复制回复"
        title="复制"
        onClick={onCopy}
      >
        {copied ? (
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        ) : (
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
            <path d="M10.5 5.5V3.7a1.2 1.2 0 0 0-1.2-1.2H3.7a1.2 1.2 0 0 0-1.2 1.2v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="msg-footer-btn"
        aria-label="重新生成"
        title="重新生成"
        disabled={retryDisabled}
        onClick={onRegenerate}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.67" />
          <path d="M13.5 2.5v2.7h-2.7" />
        </svg>
      </button>
      {confirmingRegenerate && (
        <span className="msg-footer-confirm" role="alertdialog" aria-label="确认重新生成">
          <span className="msg-footer-confirm-text">含修改建议，重跑将发起新回合</span>
          <button type="button" className="msg-footer-confirm-btn is-primary" onClick={onConfirmRegenerate}>
            确认
          </button>
          <button type="button" className="msg-footer-confirm-btn" onClick={onCancelRegenerate}>
            取消
          </button>
        </span>
      )}
      {errorFeedback && (
        <span className="msg-footer-error" role="alert">
          {errorFeedback}
        </span>
      )}
    </div>
  );
}

function MessageParts({ parts }: { parts: MessageContentPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.type === "text" ? (
          <span key={index}>{part.text}</span>
        ) : (
          <span
            key={`${part.refId}-${index}`}
            className={`ref-token ref-token-${part.kind}`}
            data-reference-token="true"
            title={part.label}
          >
            {part.label}
          </span>
        ),
      )}
    </>
  );
}
