import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import { shallowEqual, useAgStoreSelector, type ChatMessage, type ToolCallView } from "../../store/agStore";
import { selectBoundSession, useAgentWindowMode, useBoundSessionIdOverride } from "./AgentSessionContext";
import { dispatchFloatAction } from "../../services/agentFloatBridge";
import { useDeStoreSelector, type DiffView } from "../../store/deStore";
import {
  longTextMeta,
  type MessageContentPart,
  type ReferencePayload,
  type StagedAttachmentRef,
} from "../../services/referencePayload";
import { readAttachmentPreview } from "../../services/referencePayloadAttachments";
import { DiffList } from "../de/DiffList";
import { ToolCallCard } from "./ToolCallCard";
import { PlanCard } from "./PlanCard";
import { MessageFlow } from "./MessageFlow";
import { startTurn, continueSavedResourceGroup, inspectTurnEffects, acknowledgeEffects } from "../../services/agService";
import { currentActionLabel, isWaitingAction, selectTaskRunForSession } from "./taskRunView";
import { parseSteerUserContent, splitFriendlyError } from "./toolLabels";
import { useChatScrollFollow } from "./useChatScrollFollow";
import { registerCommands, type CommandDef } from "../../services/commandRegistry";
import { SurfaceContextMenu } from "../ui/ContextMenu";
import { SecretMaskedText } from "./SecretMask";

const LONG_HISTORY_THRESHOLD = 80;
const INITIAL_VISIBLE_MESSAGES = 60;
const LOAD_MORE_STEP = 40;

/** 单条消息的渲染标志缓存项：仅当消息对象或其工具数组引用变化时重算。 */
type MessageRenderFlags = {
  message: ChatMessage;
  toolCalls: ToolCallView[] | undefined;
  streamingOrSaving: boolean;
  awaitingSave: boolean;
  pendingTool: boolean;
};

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
  const boundSessionId = useBoundSessionIdOverride();
  const isFloating = useAgentWindowMode() === "floating";
  const {
    sessionId,
    messages,
    toolCalls,
    taskRuns,
    taskPlans,
    activeTurnId,
    pendingDecision,
    currentAction,
  } = useAgStoreSelector((s) => {
    const current = selectBoundSession(s, boundSessionId);
    return {
      sessionId: current.id,
      messages: current.messages,
      toolCalls: current.toolCalls,
      taskRuns: current.taskRuns,
      taskPlans: current.taskPlans,
      activeTurnId: s.activeTurns[current.id] ?? null,
      pendingDecision: s.pendingDecisions[current.id] ?? null,
      currentAction: s.currentActions[current.id] ?? null,
    };
  }, shallowEqual);
  const sending = Boolean(activeTurnId);
  const activeTurn = useMemo(
    () => (activeTurnId ? { sessionId, turnId: activeTurnId } : null),
    [activeTurnId, sessionId],
  );
  const session = useMemo(
    () => ({ id: sessionId, messages, toolCalls, taskRuns, taskPlans }),
    [sessionId, messages, toolCalls, taskRuns, taskPlans],
  );
  const diffs = useDeStoreSelector(
    (deState) => deState.diffs.filter((d) => d.sessionId === sessionId),
    shallowEqual,
  );
  // 编排坞存在时由坞承担任务级状态，避免底部重复一条当前动作条。
  const taskRun = selectTaskRunForSession(session);
  const endRef = useRef<HTMLDivElement>(null);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MESSAGES);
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

  const runSessionTurn = async (prompt: string, opts: Parameters<typeof startTurn>[1]) => {
    const merged = { ...(opts ?? {}), targetSessionId: session.id };
    if (isFloating) {
      await dispatchFloatAction({ type: "startTurn", sessionId: session.id, prompt, opts: merged });
    } else {
      await startTurn(prompt, merged);
    }
  };

  const regenerateMessage = async (assistantMsg: ChatMessage, userMsg: ChatMessage) => {
    const key = `${session.id}:${assistantMsg.id}`;
    if (retryingRef.current || sending) return;
    retryingRef.current = true;
    setRetrying(key);
    setConfirmRegenId(null);
    try {
      await runSessionTurn(userMsg.content, {
        displayParts: userMsg.parts,
        references: referencesFromParts(userMsg.parts),
        ...(userMsg.attachments?.length ? { attachments: userMsg.attachments } : {}),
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

  const messageMenuTargetRef = useRef<{ messageId: string; wholeText: string; selectionText: string } | null>(null);
  const [messageMenu, setMessageMenu] = useState<{ x: number; y: number; selectionText: string } | null>(null);

  useEffect(() => {
    const commands: CommandDef[] = [
      {
        id: "ag.message.copy_selection",
        label: "复制所选内容",
        category: "edit",
        scope: "agent",
        shortcut: "Mod+C",
        when: (ctx) => Boolean(ctx.selectionText),
        contextMenus: [{ surface: "agent.message", group: "copy", order: 10 }],
        run: () => {
          const selection = messageMenuTargetRef.current?.selectionText ?? "";
          if (selection) void navigator.clipboard?.writeText(selection);
        },
      },
      {
        id: "ag.message.copy_all",
        label: "复制整条消息",
        category: "edit",
        scope: "agent",
        contextMenus: [{ surface: "agent.message", group: "copy", order: 20 }],
        run: () => {
          const target = messageMenuTargetRef.current;
          if (target?.wholeText) void copyMessagesText(target.messageId, target.wholeText);
        },
      },
    ];
    return registerCommands(commands);
  }, []);

  const openMessageMenu = (event: ReactMouseEvent<HTMLDivElement>, message: ChatMessage) => {
    event.preventDefault();
    const selection = window.getSelection();
    const rawSelection = selection?.toString() ?? "";
    const selectionText = selection
      && selection.anchorNode
      && event.currentTarget.contains(selection.anchorNode)
      ? rawSelection
      : "";
    messageMenuTargetRef.current = {
      messageId: message.id,
      wholeText: messageTextContent(message),
      selectionText,
    };
    setMessageMenu({ x: event.clientX, y: event.clientY, selectionText });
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
      const feedback = isFloating
        ? await dispatchFloatAction<string>({
            type: "continueSavedResourceGroup",
            requestId: message.awaitingResourceSave.requestId,
          })
        : await continueSavedResourceGroup(message.awaitingResourceSave.requestId);
      setEffectFeedback(previous=>({...previous,[key]:feedback}));
    } catch(error) {
      const failure=error as {message?:string};
      setEffectFeedback(previous=>({...previous,[key]:failure?.message??String(error)}));
    } finally { setResumingSavedGroup(false); }
  };
  const acknowledgeAndRetry = async (message: typeof messages[number]) => {
    const key = `${session.id}:${message.id}`;
    try {
      const n = isFloating
        ? await dispatchFloatAction<number>({ type: "acknowledgeEffects" })
        : await acknowledgeEffects();
      setRetryFeedback((previous) => ({ ...previous, [key]: `已解除 ${n} 项历史阻塞（未重放任何操作）。` }));
    } catch (error) {
      const failure = error as { message?: string };
      setRetryFeedback((previous) => ({ ...previous, [key]: failure?.message ?? String(error) }));
      return;
    }
    await retryMessage(message);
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
      await runSessionTurn(message.content, {
        displayParts: message.parts,
        references: referencesFromParts(message.parts),
        ...(message.attachments?.length ? { attachments: message.attachments } : {}),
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
    if (retryingRef.current || sending) return;
    retryingRef.current = true;
    setRetrying(key);
    setRetryFeedback((previous) => ({ ...previous, [key]: "" }));
    try {
      await runSessionTurn("继续上次未完成的任务，从最后一个已完成块之后继续。", {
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
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_MESSAGES);
  }, [session.id]);

  const { sessionDiffs, fallbackDiffs, diffsByAnchor } = useMemo(() => {
    const scoped = [...diffs].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
    const fallback: DiffView[] = [];
    const byAnchor = new Map<string, DiffView[]>();
    for (const d of scoped) {
      if (!d.anchorMessageId) {
        fallback.push(d);
      } else {
        const list = byAnchor.get(d.anchorMessageId);
        if (list) list.push(d);
        else byAnchor.set(d.anchorMessageId, [d]);
      }
    }
    return { sessionDiffs: scoped, fallbackDiffs: fallback, diffsByAnchor: byAnchor };
  }, [diffs]);

  const prevToolCallsByAnchorRef = useRef<Map<string, ToolCallView[]>>(new Map());
  const { fallbackToolCalls, toolCallsByAnchor } = useMemo(() => {
    const fallback: ToolCallView[] = [];
    const byAnchor = new Map<string, ToolCallView[]>();
    for (const t of toolCalls) {
      if (!t.anchorMessageId) {
        fallback.push(t);
      } else {
        const list = byAnchor.get(t.anchorMessageId);
        if (list) list.push(t);
        else byAnchor.set(t.anchorMessageId, [t]);
      }
    }
    for (const m of messages) {
      if (m.toolCalls?.length) {
        const existing = byAnchor.get(m.id);
        byAnchor.set(m.id, existing ? [...existing, ...m.toolCalls] : [...m.toolCalls]);
      }
    }
    // 结构稳定化：若某历史消息的工具数组元素引用未变，复用旧数组引用，避免流式每帧击穿 React.memo(MessageFlow)。
    const prevMap = prevToolCallsByAnchorRef.current;
    for (const [anchorId, nextList] of byAnchor) {
      const prevList = prevMap.get(anchorId);
      if (
        prevList
        && prevList.length === nextList.length
        && prevList.every((item, idx) => item === nextList[idx])
      ) {
        byAnchor.set(anchorId, prevList);
      }
    }
    prevToolCallsByAnchorRef.current = byAnchor;
    return { fallbackToolCalls: fallback, toolCallsByAnchor: byAnchor };
  }, [toolCalls, messages]);

  const EMPTY_DIFFS: DiffView[] = useMemo(() => [], []);
  const EMPTY_TOOLS: ToolCallView[] = useMemo(() => [], []);
  const diffsForMessage = (messageId: string) => diffsByAnchor.get(messageId) ?? EMPTY_DIFFS;
  const toolCallsForMessage = (messageId: string) => toolCallsByAnchor.get(messageId) ?? EMPTY_TOOLS;

  // diffs 相关标志只随 diffs 变化，单独聚合，避免流式每帧重扫。
  const turnsWithDiffs = useMemo(() => {
    const hasDiffs = new Set<string>();
    for (const d of sessionDiffs) {
      if (d.turnId) hasDiffs.add(d.turnId);
    }
    return hasDiffs;
  }, [sessionDiffs]);

  // 预聚合各 turnId 的渲染标志，避免 visibleMessages.map 内出现 O(N²) 的 messages.some / diffs.some 扫描。
  // 标志只依赖消息对象、其工具数组与 diffs 引用：流式期间只有正在生长的消息会重算，其余命中缓存。
  const messageFlagCacheRef = useRef<Map<string, MessageRenderFlags>>(new Map());
  const turnRenderFlags = useMemo(() => {
    const streamingOrSaving = new Set<string>();
    const awaitingSave = new Set<string>();
    const pendingNonReadonlyTool = new Set<string>();
    const previous = messageFlagCacheRef.current;
    const cache = new Map<string, MessageRenderFlags>();
    for (const msg of messages) {
      if (!msg.turnId) continue;
      const toolCallsForMessage = toolCallsByAnchor.get(msg.id);
      const cached = previous.get(msg.id);
      const flags: MessageRenderFlags = cached
        && cached.message === msg
        && cached.toolCalls === toolCallsForMessage
        ? cached
        : {
            message: msg,
            toolCalls: toolCallsForMessage,
            streamingOrSaving: Boolean(msg.streaming || msg.awaitingResourceSave),
            awaitingSave: Boolean(msg.awaitingResourceSave),
            pendingTool: Boolean(toolCallsForMessage?.some(
              (tc) => !tc.readonly
                && (tc.state === "pending" || tc.state === "executing" || tc.state === "awaiting_confirmation"),
            )),
          };
      cache.set(msg.id, flags);
      if (flags.streamingOrSaving) streamingOrSaving.add(msg.turnId);
      if (flags.awaitingSave) awaitingSave.add(msg.turnId);
      if (flags.pendingTool) pendingNonReadonlyTool.add(msg.turnId);
    }
    messageFlagCacheRef.current = cache;
    return { streamingOrSaving, awaitingSave, pendingNonReadonlyTool, hasDiffs: turnsWithDiffs };
  }, [messages, toolCallsByAnchor, turnsWithDiffs]);

  const followSignal = useMemo(
    () => ({ messages, diffs, toolCalls, currentAction }),
    [messages, diffs, toolCalls, currentAction],
  );
  const { showJumpToBottom, scrollToBottom } = useChatScrollFollow(
    listRef,
    endRef,
    session.id,
    followSignal,
  );

  const hiddenMessageCount = messages.length > LONG_HISTORY_THRESHOLD
    ? Math.max(0, messages.length - visibleLimit)
    : 0;
  const visibleMessages = hiddenMessageCount > 0 ? messages.slice(hiddenMessageCount) : messages;

  const loadOlderMessages = () => {
    const scroller = endRef.current?.closest(".chatpanel-scroll") as HTMLElement | null;
    const prevHeight = scroller?.scrollHeight ?? 0;
    const prevTop = scroller?.scrollTop ?? 0;
    setVisibleLimit((prev) => prev + LOAD_MORE_STEP);
    if (scroller) {
      requestAnimationFrame(() => {
        const delta = scroller.scrollHeight - prevHeight;
        if (delta > 0) scroller.scrollTop = prevTop + delta;
      });
    }
  };

  return (
    <div className="msglist" ref={listRef}>
      {hiddenMessageCount > 0 && (
        <button
          type="button"
          className="msglist-load-older"
          onClick={loadOlderMessages}
        >
          加载更早的 {hiddenMessageCount} 条消息
        </button>
      )}
      {messages.length === 0 && (
        <p className="muted msglist-empty">向 AI 描述你想要的修改，生成的改动将以 Diff 卡呈现，确认后才落盘。</p>
      )}
      {visibleMessages.map((m, visibleIndex) => {
        const index = hiddenMessageCount + visibleIndex;
        const detailKey = `${session.id}:${m.id}`;
        const turnInProgressByTaskRun = Boolean(
          taskRun
          && (taskRun.status === "active" || taskRun.status === "waiting")
          && m.turnId
          && taskRun.sourceTurnIds.includes(m.turnId),
        );
        const turnHasActiveRuntime = Boolean(
          (activeTurn?.sessionId === session.id && activeTurn.turnId === m.turnId)
          || (pendingDecision?.sessionId === session.id && pendingDecision.turnId === m.turnId)
          || (m.turnId && turnRenderFlags.streamingOrSaving.has(m.turnId))
          || turnInProgressByTaskRun,
        );
        const turnHasPendingTool = Boolean(
          turnHasActiveRuntime
          && m.turnId
          && turnRenderFlags.pendingNonReadonlyTool.has(m.turnId),
        );
        // 已被显式重试接管且无关联 DiffCard 的旧失败半成品回合：直接从主视口收起，避免出现重复用户气泡与僵尸半成品。
        const turnHasDiffs = Boolean(m.turnId && turnRenderFlags.hasDiffs.has(m.turnId));
        if (m.retriedByTurnId && !turnHasDiffs) {
          return null;
        }
        const isDraftFailure = m.role === "user"
          && m.turnStatus === "draft"
          && !m.retriedByTurnId
          && (!activeTurn || activeTurn.turnId !== m.turnId)
          && !(pendingDecision?.sessionId === session.id && pendingDecision.turnId === m.turnId)
          && !(m.turnId && turnRenderFlags.awaitingSave.has(m.turnId))
          && !turnInProgressByTaskRun
          && !turnHasPendingTool;
        const showFooter = m.role === "assistant" && !m.error && isInteractionTailAssistant(messages, index);
        const interaction = showFooter ? collectInteractionGroup(messages, index) : null;
        const turnStillRunning = interaction
          ? interaction.assistantMessages.some((item) => Boolean(
              item.streaming
              || (activeTurn?.sessionId === session.id && activeTurn.turnId === item.turnId)
              || (pendingDecision?.sessionId === session.id && pendingDecision.turnId === item.turnId)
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
          <div
            className={`msg msg-${m.role}${m.error ? " msg-error" : ""}`}
            onContextMenu={(event) => openMessageMenu(event, m)}
          >
            {m.role === "assistant" ? (
              <>
                {m.error ? (
                  <FriendlyErrorBody raw={m.content} />
                ) : (
                  <MessageFlow
                    message={m}
                    toolCalls={toolCallsForMessage(m.id)}
                    diffs={diffsForMessage(m.id)}
                  />
                )}
                {showFooter && interaction && !turnStillRunning && (
                  <AssistantMessageFooter
                    startedAt={interaction.startedAt}
                    completedAt={interaction.completedAt}
                    usage={interaction.usage}
                    copied={copiedId === m.id}
                    confirmingRegenerate={confirmRegenId === m.id}
                    errorFeedback={retryFeedback[`${session.id}:${m.id}`]}
                    retryDisabled={retrying !== null || sending || !interaction.userMessage}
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
            ) : (() => {
              const steer = !m.parts?.length ? parseSteerUserContent(m.content) : { isSteer: false, body: m.content };
              return (
                <div className={`msg-body${steer.isSteer ? " msg-body-steer" : ""}`}>
                  {m.attachments && m.attachments.length > 0 && (
                    <MessageAttachments attachments={m.attachments} sessionId={session.id} />
                  )}
                  {steer.isSteer && <span className="msg-steer-badge">补充要求</span>}
                  {m.parts?.length ? <MessageParts parts={m.parts} /> : steer.body}
                  {m.streaming && <span className="msg-caret" aria-hidden />}
                </div>
              );
            })()}
          </div>
          {isDraftFailure && (
            <div className="msg-draft-notice">
              <div className="msg-draft-notice-row">
                <span className="msg-draft-notice-dot" aria-hidden />
                <span className="msg-draft-notice-text" title={m.turnFailure?.code}>
                  本回合未完成
                  {m.turnFailure?.message ? ` · ${m.turnFailure.message}` : ""}
                </span>
                <button
                  type="button"
                  className="msg-draft-retry-btn"
                  disabled={retrying !== null || sending}
                  onClick={() => void retryMessage(m)}
                >
                  重新生成
                </button>
                {m.turnFailure?.code === "AG_EFFECT_PENDING" && (
                  <button
                    type="button"
                    className="msg-draft-retry-btn"
                    disabled={retrying !== null || sending}
                    onClick={() => void acknowledgeAndRetry(m)}
                  >
                    已核对工作区，解除阻塞并重试
                  </button>
                )}
              </div>
              {retryFeedback[detailKey] && (
                <div className="msg-draft-notice-feedback" role="status">
                  {retryFeedback[detailKey]}
                </div>
              )}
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
                        type="button"
                        className="msg-draft-retry-btn"
                        disabled={retrying !== null || sending}
                        onClick={() => void continueInterruptedTask(m, unverifiedRecovery[detailKey].resumableTaskRunId!)}
                      >
                        继续未完成任务
                      </button>
                    )}
                    <button
                      type="button"
                      className="msg-draft-retry-btn"
                      disabled={retrying !== null || sending}
                      onClick={() => void retryMessage(m, true)}
                    >
                      确认已核对，仍重新生成
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {m.role === "assistant" && m.awaitingResourceSave && (
            <div className="msg-resource-save" role="status">
              等待审阅并保存 {m.awaitingResourceSave.path}；原任务尚未完成，后续操作未执行。
              <button className="ghost" disabled={resumingSavedGroup || sending} onClick={()=>void continueSaved(m)}>核对已保存内容并继续</button>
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
          信息流内不再渲染裁决卡；此处仅保留单一实时当前动作状态条 + 独立秒级耗时。 */}
      {!taskRun && currentAction?.sessionId === session.id && !pendingDecision && (
        <div className={`turn-statusbar${isWaitingAction(currentAction) ? " turn-statusbar-waiting" : ""}`}>
          {!isWaitingAction(currentAction) && <span className="turn-statusbar-spinner" aria-hidden />}
          <span
            className={`turn-statusbar-label${
              !isWaitingAction(currentAction) ? " ag-shimmer" : ""
            }`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {currentActionLabel(currentAction)}
          </span>
          {!isWaitingAction(currentAction) && (
            <ElapsedSeconds key={currentAction.turnId} />
          )}
        </div>
      )}

      {showJumpToBottom && (
        <button
          type="button"
          className="chat-jump-bottom"
          aria-label="回到底部"
          onClick={scrollToBottom}
        >
          ↓ 回到底部
        </button>
      )}

      <div ref={endRef} />
      {messageMenu && (
        <SurfaceContextMenu
          surface="agent.message"
          context={{ selectionText: messageMenu.selectionText }}
          x={messageMenu.x}
          y={messageMenu.y}
          onClose={() => setMessageMenu(null)}
          ariaLabel="消息操作"
        />
      )}
    </div>
  );
}

/** 面向用户的友好错误展示：默认只呈现人话主文案，错误码与诊断阶段折叠在「查看详情」内。 */
function FriendlyErrorBody({ raw }: { raw: string }) {
  const { headline, technicalDetail } = splitFriendlyError(raw);
  const [open, setOpen] = useState(false);
  return (
    <div className="msg-body">
      <span>{headline}</span>
      {technicalDetail && (
        <div className="msg-error-tech">
          <button
            type="button"
            className="msg-error-tech-toggle"
            aria-expanded={open}
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? "收起详情" : "查看详情"}
          </button>
          {open && (
            <div className="msg-error-tech-detail">
              <SecretMaskedText text={technicalDetail} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 独立 1s 计时器组件，避免每秒跳动触发整条消息流重渲。 */
function ElapsedSeconds() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (seconds < 2) return null;
  return <span className="turn-statusbar-elapsed">{seconds}s</span>;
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
  usage?: { inputTokens: number; outputTokens: number };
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
  const startedCandidates = assistantMessages
    .map((item) => item.startedAt)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const completedCandidates = assistantMessages
    .map((item) => item.completedAt)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const startedAt = startedCandidates.length > 0 ? Math.min(...startedCandidates) : undefined;
  const completedAt = completedCandidates.length > 0 ? Math.max(...completedCandidates) : undefined;
  const turnIds = Array.from(
    new Set(
      [userMessage?.turnId, ...assistantMessages.map((item) => item.turnId)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  );
  const combinedText = assistantMessages.map(messageTextContent).filter(Boolean).join("\n\n");
  const usage = assistantMessages.reduce<{ inputTokens: number; outputTokens: number } | undefined>(
    (acc, message) => (message.usage
      ? {
          inputTokens: (acc?.inputTokens ?? 0) + message.usage.inputTokens,
          outputTokens: (acc?.outputTokens ?? 0) + message.usage.outputTokens,
        }
      : acc),
    undefined,
  );
  return {
    userMessage,
    assistantMessages,
    turnIds,
    startedAt,
    completedAt,
    combinedText,
    usage,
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

/** token 数的紧凑展示（≥1000 用 k/M，保留一位小数并去掉 .0）。 */
function formatCompactTokenCount(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  const compact = (scaled: number, suffix: string) => {
    const rounded = Math.round(scaled * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}${suffix}`;
  };
  if (safe >= 1_000_000) return compact(safe / 1_000_000, "M");
  if (safe >= 1_000) return compact(safe / 1_000, "k");
  return String(Math.round(safe));
}

/** 精确值（千分位），用于页脚 title 提示。 */
function formatExactTokenCount(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-US");
}

function AssistantMessageFooter({
  startedAt,
  completedAt,
  usage,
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
  usage?: { inputTokens: number; outputTokens: number };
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
      {usage && (
        <span
          className="msg-footer-usage"
          title={`本回合输入 ↑${formatExactTokenCount(usage.inputTokens)} / 输出 ↓${formatExactTokenCount(usage.outputTokens)} tokens`}
        >
          ↑{formatCompactTokenCount(usage.inputTokens)} ↓{formatCompactTokenCount(usage.outputTokens)}
        </span>
      )}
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

function MessageAttachments({
  attachments,
  sessionId,
}: {
  attachments: StagedAttachmentRef[];
  sessionId: string;
}) {
  const [lightbox, setLightbox] = useState<StagedAttachmentRef | null>(null);
  const [hdUrls, setHdUrls] = useState<Record<string, string>>({});
  const [loadingHd, setLoadingHd] = useState(false);
  const lightboxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(lightboxRef, Boolean(lightbox));

  // 为缺少内联缩略图的图片附件（如工作区图片或历史记录）按需补全预览图。
  useEffect(() => {
    let cancelled = false;
    const missing = attachments.filter((att) => att.mediaKind === "image" && !att.previewUrl && !hdUrls[att.attachmentId]);
    if (missing.length === 0) return;
    for (const att of missing) {
      void readAttachmentPreview(sessionId, att).then((url) => {
        if (!cancelled && url) {
          setHdUrls((prev) => (prev[att.attachmentId] === url ? prev : { ...prev, [att.attachmentId]: url }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [attachments, sessionId, hdUrls]);

  // 点击放大查看时按需从后端暂存仓/工作区加载原图或 2048px 高清图，避免复用 320px 缩略图。
  useEffect(() => {
    if (!lightbox || lightbox.mediaKind !== "image") {
      setLoadingHd(false);
      return;
    }
    if (hdUrls[lightbox.attachmentId]) {
      setLoadingHd(false);
      return;
    }
    let cancelled = false;
    setLoadingHd(true);
    void readAttachmentPreview(sessionId, lightbox).then((url) => {
      if (cancelled) return;
      if (url) {
        setHdUrls((prev) => ({ ...prev, [lightbox.attachmentId]: url }));
      }
      setLoadingHd(false);
    });
    return () => {
      cancelled = true;
    };
  }, [lightbox, sessionId, hdUrls]);

  const lightboxSrc = lightbox ? (hdUrls[lightbox.attachmentId] ?? lightbox.previewUrl) : undefined;

  return (
    <>
      <div className="msg-attachments" aria-label="消息附件">
        {attachments.map((att) => {
          const thumbSrc = att.previewUrl ?? hdUrls[att.attachmentId];
          return att.mediaKind === "image" ? (
            <button
              key={att.attachmentId}
              type="button"
              className="msg-att-img-btn"
              title={`${att.displayName}${att.dimensions ? ` (${att.dimensions.width}×${att.dimensions.height})` : ""} · 点击查看大图`}
              onClick={() => setLightbox(att)}
            >
              {thumbSrc ? (
                <img src={thumbSrc} alt={att.displayName} className="msg-att-thumb" />
              ) : (
                <span className="msg-att-thumb-fallback">🖼 {att.displayName}</span>
              )}
            </button>
          ) : (
            <span key={att.attachmentId} className="msg-att-file-pill" title={att.displayName}>
              📎 {att.displayName}
            </span>
          );
        })}
      </div>
      {lightbox && (
        <div
          className="att-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`预览图片 ${lightbox.displayName}`}
          onClick={() => setLightbox(null)}
        >
          <div className="att-lightbox-inner" ref={lightboxRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            {lightboxSrc ? (
              <img src={lightboxSrc} alt={lightbox.displayName} className="att-lightbox-img" />
            ) : (
              <div className="att-lightbox-loading">{loadingHd ? "正在加载原图…" : "原图不可用（可能已被清理）"}</div>
            )}
            <div className="att-lightbox-bar">
              <span>
                {lightbox.displayName}
                {lightbox.dimensions ? ` · ${lightbox.dimensions.width}×${lightbox.dimensions.height}` : ""}
                {loadingHd ? " · 加载原图中…" : ""}
              </span>
              <button type="button" className="ghost" onClick={() => setLightbox(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MessageParts({ parts }: { parts: MessageContentPart[] }) {
  const [viewingLongText, setViewingLongText] = useState<{
    label: string;
    text: string;
    charCount: number;
    lineCount: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const longTextRef = useRef<HTMLDivElement>(null);
  useFocusTrap(longTextRef, Boolean(viewingLongText));

  useEffect(() => {
    if (!viewingLongText) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewingLongText(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewingLongText]);

  const copyLongText = async () => {
    if (!viewingLongText) return;
    try {
      await navigator.clipboard?.writeText(viewingLongText.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  };

  return (
    <>
      {parts.map((part, index) => {
        if (part.type === "text") {
          return <span key={index}>{part.text}</span>;
        }
        if (part.kind === "long_text" && part.payload.kind === "long_text") {
          const text = part.payload.text;
          const meta = longTextMeta(text, part.payload.charCount);
          const displayLabel = part.label || (meta.snippet
            ? `长文本「${meta.snippet}」${meta.charCount}字·${meta.lineCount}行`
            : `长文本 ${meta.charCount}字·${meta.lineCount}行`);
          return (
            <button
              key={`${part.refId}-${index}`}
              type="button"
              className="ref-token ref-token-long_text ref-token-clickable"
              data-reference-token="true"
              title="点击查看长文本全文"
              onClick={() => {
                setCopied(false);
                setViewingLongText({
                  label: displayLabel,
                  text,
                  charCount: meta.charCount,
                  lineCount: meta.lineCount,
                });
              }}
            >
              <span className="ref-token-ico" aria-hidden="true">📄</span>
              <span className="ref-token-text">{displayLabel}</span>
            </button>
          );
        }
        return (
          <span
            key={`${part.refId}-${index}`}
            className={`ref-token ref-token-${part.kind}`}
            data-reference-token="true"
            title={part.label}
          >
            {part.label}
          </span>
        );
      })}
      {viewingLongText && (
        <div
          className="att-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="查看长文本附件"
          onClick={() => setViewingLongText(null)}
        >
          <div className="long-text-modal" ref={longTextRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="long-text-modal-hd">
              <span className="long-text-modal-title">{viewingLongText.label}</span>
              <span className="long-text-modal-meta">
                {viewingLongText.charCount} 字 · {viewingLongText.lineCount} 行
              </span>
            </div>
            <pre className="long-text-modal-body">{viewingLongText.text}</pre>
            <div className="long-text-modal-ft">
              <button type="button" className="ghost" onClick={() => void copyLongText()}>
                {copied ? "已复制" : "复制全文"}
              </button>
              <button type="button" className="ghost" onClick={() => setViewingLongText(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
