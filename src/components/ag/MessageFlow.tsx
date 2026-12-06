import { memo, useMemo, useState } from "react";
import type { ChatMessage, ProjectReportView, ToolCallView, TurnSegment } from "../../store/agStore";
import type { DiffView } from "../../store/deStore";
import { MessageMarkdown } from "./MessageMarkdown";
import { ToolCallCard } from "./ToolCallCard";
import { DiffList } from "../de/DiffList";
import { ProjectReportCard } from "./ProjectReportCard";
import { summarizeToolGroup } from "./toolLabels";

type DecisionSegment = Extract<TurnSegment, { kind: "decision" }>;

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-013
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * term_ref: TERM-AG-011
 * boundary: in=AssistantMessageWithSegments(textToolDiffDecisionRefs) | out=orderedTextToolDiffDecisionFlow | effect=memory | caller_context=messageFlowRender | does_not=render_user_message_as_markdown_or_alter_turn_tool_diff_state
 */
export const MessageFlow = memo(function MessageFlow({
  message,
  toolCalls,
  diffs,
  report,
}: {
  message: ChatMessage;
  toolCalls: ToolCallView[];
  diffs: DiffView[];
  report?: ProjectReportView;
}) {
  const segments = message.segments;

  const { flowItems, uncoveredTools, uncoveredDiffs } = useMemo(() => {
    type FlowItem =
      | { kind: "text"; key: number; text: string; isLast: boolean }
      | { kind: "tool_group"; key: number; tools: ToolCallView[] }
      | { kind: "diff_group"; key: number; diffs: DiffView[] }
      | { kind: "decision"; key: number; segment: DecisionSegment };

    if (message.error || !segments?.length) {
      return {
        flowItems: [] as FlowItem[],
        uncoveredTools: toolCalls,
        uncoveredDiffs: diffs,
      };
    }

    const toolById = new Map<string, ToolCallView>();
    for (const t of toolCalls) toolById.set(t.id, t);
    const diffById = new Map<string, DiffView>();
    for (const d of diffs) diffById.set(d.diffId, d);

    const coveredToolIds = new Set<string>();
    const coveredDiffIds = new Set<string>();
    const lastTextIndex = segments.length - 1;
    const items: FlowItem[] = [];

    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      if (segment.kind === "text") {
        items.push({ kind: "text", key: index, text: segment.text, isLast: index === lastTextIndex });
      } else if (segment.kind === "tool") {
        const tool = toolById.get(segment.toolCallId);
        if (!tool) continue;
        coveredToolIds.add(tool.id);
        const prev = items[items.length - 1];
        if (prev?.kind === "tool_group") {
          prev.tools.push(tool);
        } else {
          items.push({ kind: "tool_group", key: index, tools: [tool] });
        }
      } else if (segment.kind === "diff") {
        const diff = diffById.get(segment.diffId);
        if (!diff) continue;
        coveredDiffIds.add(diff.diffId);
        const prev = items[items.length - 1];
        if (prev?.kind === "diff_group") {
          prev.diffs.push(diff);
        } else {
          items.push({ kind: "diff_group", key: index, diffs: [diff] });
        }
      } else if (segment.kind === "decision") {
        items.push({ kind: "decision", key: index, segment });
      }
    }

    return {
      flowItems: items,
      uncoveredTools: toolCalls.filter((t) => !coveredToolIds.has(t.id)),
      uncoveredDiffs: diffs.filter((d) => !coveredDiffIds.has(d.diffId)),
    };
  }, [message.error, segments, toolCalls, diffs]);

  // 错误消息 / 无片段信息（legacy 历史）→ 降级：整段正文 + 全部卡片沉底，不丢数据（BR-AG-PERSIST-001）。
  if (message.error || !segments?.length) {
    return (
      <>
        <div className="msg-body">
          {message.error ? message.content : <MessageMarkdown content={message.content} streaming={message.streaming} />}
          {message.streaming && <span className="msg-caret" aria-hidden />}
        </div>
        <CardBlock toolCalls={toolCalls} diffs={diffs} />
        {report && <ProjectReportCard report={report} />}
      </>
    );
  }

  return (
    <>
      {flowItems.map((item, idx) => {
        switch (item.kind) {
          case "text": {
            const isPreToolNarration = !item.isLast && flowItems[idx + 1]?.kind === "tool_group";
            return (
              <div className={`msg-body${isPreToolNarration ? " msg-body-narration" : ""}`} key={item.key}>
                <MessageMarkdown content={item.text} streaming={message.streaming && item.isLast} />
                {message.streaming && item.isLast && <span className="msg-caret" aria-hidden />}
              </div>
            );
          }
          case "tool_group":
            return item.tools.length === 1
              ? <ToolCallCard key={item.key} tool={item.tools[0]} />
              : <ToolCallGroup key={item.key} tools={item.tools} />;
          case "diff_group":
            return <DiffList key={item.key} diffs={item.diffs} />;
          case "decision":
            return <DecisionReceipt key={item.key} segment={item.segment} />;
        }
      })}
      {/* 未被任何段引用的卡沉底兜底（恢复期中间态 / 段引用尚未就绪），避免丢失。 */}
      <CardBlock toolCalls={uncoveredTools} diffs={uncoveredDiffs} />
      {report && <ProjectReportCard report={report} />}
    </>
  );
});

/**
 * 工具组展开态记忆（OPT-05）：按组首工具 ID 记忆，组内追加工具不改变锚点，
 * 切换会话或重新加载后展开态不丢失。上限 200 条，避免长会话无限增长。
 */
const TOOL_GROUP_EXPANSION_LIMIT = 200;
const toolGroupExpansionMemory = new Map<string, boolean>();

function recallToolGroupExpansion(groupKey: string): boolean {
  return groupKey ? toolGroupExpansionMemory.get(groupKey) === true : false;
}

function rememberToolGroupExpansion(groupKey: string, expanded: boolean): void {
  if (!groupKey) return;
  toolGroupExpansionMemory.delete(groupKey);
  toolGroupExpansionMemory.set(groupKey, expanded);
  while (toolGroupExpansionMemory.size > TOOL_GROUP_EXPANSION_LIMIT) {
    const oldest = toolGroupExpansionMemory.keys().next().value;
    if (oldest === undefined) break;
    toolGroupExpansionMemory.delete(oldest);
  }
}

const ToolCallGroup = memo(function ToolCallGroup({ tools }: { tools: ToolCallView[] }) {
  const summary = summarizeToolGroup(tools);
  const groupKey = tools[0]?.id ?? "";
  const [expanded, setExpanded] = useState(() => recallToolGroupExpansion(groupKey));
  const toggleExpanded = () => {
    setExpanded((previous) => {
      const next = !previous;
      rememberToolGroupExpansion(groupKey, next);
      return next;
    });
  };
  const interactiveTools = tools.filter((t) => Boolean(t.interactiveCard));

  return (
    <div className={`toolgroup${summary.hasFailure ? " toolgroup-has-failure" : ""}`}>
      <button
        type="button"
        className="toolgroup-summary"
        aria-expanded={expanded}
        onClick={toggleExpanded}
      >
        <span className="toolgroup-chevron" aria-hidden>{expanded ? "▾" : "▸"}</span>
        <span className={`toolgroup-label${summary.executing ? " ag-shimmer" : ""}`}>
          {summary.label}
        </span>
      </button>
      {!expanded && interactiveTools.length > 0 && (
        <div className="toolgroup-interactive">
          {interactiveTools.map((t) => <ToolCallCard key={t.id} tool={t} />)}
        </div>
      )}
      {expanded && (
        <div className="toolgroup-list">
          {tools.map((t) => <ToolCallCard key={t.id} tool={t} />)}
        </div>
      )}
    </div>
  );
});

function CardBlock({ toolCalls, diffs }: { toolCalls: ToolCallView[]; diffs: DiffView[] }) {
  return (
    <>
      {toolCalls.length > 0 && (
        <div className="toolcalls">
          {toolCalls.length === 1
            ? <ToolCallCard tool={toolCalls[0]} />
            : <ToolCallGroup tools={toolCalls} />}
        </div>
      )}
      {diffs.length > 0 && <DiffList diffs={diffs} />}
    </>
  );
}

/**
 * 用户决策回执（TERM-AG-011 · AG-DECISION-RECEIPT-01）：只读展示用户确认/取消的内容，
 * 不参与裁决、权限或回合状态；随 assistantMessage.segments 持久化后由恢复路径原样重建。
 */
function DecisionReceipt({ segment }: { segment: DecisionSegment }) {
  const confirmed = segment.outcome === "confirm";
  const label = confirmed
    ? "你的选择"
    : segment.decisionKind === "permission" ? "已拒绝" : "已取消";
  const context = segment.question ?? segment.summary;
  return (
    <div
      className={`decision-receipt${confirmed ? "" : " decision-receipt-cancelled"}`}
      role="note"
      aria-label="用户决策回执"
    >
      <div className="decision-receipt-head">
        <span className="decision-receipt-label">{label}</span>
        {context && <span className="decision-receipt-context" title={context}>关于「{context}」</span>}
      </div>
      {confirmed && (
        <div className="decision-receipt-choice">
          {segment.selectedLabel ?? "已确认"}
        </div>
      )}
      {segment.freeformText && <div className="decision-receipt-note">补充：{segment.freeformText}</div>}
    </div>
  );
}
