import { useState } from "react";
import type { ChatMessage, ProjectReportView, ToolCallView } from "../../store/agStore";
import type { DiffView } from "../../store/deStore";
import { MessageMarkdown } from "./MessageMarkdown";
import { ToolCallCard } from "./ToolCallCard";
import { DiffList } from "../de/DiffList";
import { ProjectReportCard } from "./ProjectReportCard";

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-013
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * term_ref: TERM-AG-011
 * boundary: in=AssistantMessageWithSegments(toolCallRefsDiffRefs) | out=orderedTextToolDiffFlow | effect=memory | caller_context=messageFlowRender | does_not=render_user_message_as_markdown_or_alter_turn_tool_diff_state
 */
export function MessageFlow({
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

  const coveredToolIds = new Set<string>();
  const coveredDiffIds = new Set<string>();
  const lastTextIndex = segments.length - 1;

  type FlowItem =
    | { kind: "text"; key: number; text: string; isLast: boolean }
    | { kind: "tool_group"; key: number; tools: ToolCallView[] }
    | { kind: "diff_group"; key: number; diffs: DiffView[] };

  const flowItems: FlowItem[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment.kind === "text") {
      flowItems.push({ kind: "text", key: index, text: segment.text, isLast: index === lastTextIndex });
    } else if (segment.kind === "tool") {
      const tool = toolCalls.find((t) => t.id === segment.toolCallId);
      if (!tool) continue;
      coveredToolIds.add(tool.id);
      const prev = flowItems[flowItems.length - 1];
      if (prev?.kind === "tool_group") {
        prev.tools.push(tool);
      } else {
        flowItems.push({ kind: "tool_group", key: index, tools: [tool] });
      }
    } else if (segment.kind === "diff") {
      const diff = diffs.find((d) => d.diffId === segment.diffId);
      if (!diff) continue;
      coveredDiffIds.add(diff.diffId);
      const prev = flowItems[flowItems.length - 1];
      if (prev?.kind === "diff_group") {
        prev.diffs.push(diff);
      } else {
        flowItems.push({ kind: "diff_group", key: index, diffs: [diff] });
      }
    }
  }

  return (
    <>
      {flowItems.map((item) => {
        switch (item.kind) {
          case "text":
            return (
              <div className="msg-body" key={item.key}>
                <MessageMarkdown content={item.text} streaming={message.streaming && item.isLast} />
                {message.streaming && item.isLast && <span className="msg-caret" aria-hidden />}
              </div>
            );
          case "tool_group":
            return item.tools.length === 1
              ? <ToolCallCard key={item.key} tool={item.tools[0]} />
              : <ToolCallGroup key={item.key} tools={item.tools} />;
          case "diff_group":
            return <DiffList key={item.key} diffs={item.diffs} />;
        }
      })}
      {/* 未被任何段引用的卡沉底兜底（恢复期中间态 / 段引用尚未就绪），避免丢失。 */}
      <CardBlock
        toolCalls={toolCalls.filter((t) => !coveredToolIds.has(t.id))}
        diffs={diffs.filter((d) => !coveredDiffIds.has(d.diffId))}
      />
      {report && <ProjectReportCard report={report} />}
    </>
  );
}

function ToolCallGroup({ tools }: { tools: ToolCallView[] }) {
  const [expanded, setExpanded] = useState(false);
  const executing = tools.filter((t) => t.state === "executing").length;
  const failed = tools.filter((t) => t.state === "failed" || t.executionReceipt?.executionStatus === "rejected").length;
  const firstNames = Array.from(new Set(tools.map((t) => t.name))).slice(0, 2).join("、");
  const statusHint = executing > 0
    ? `执行中 ${executing}/${tools.length}`
    : failed > 0
      ? `含 ${failed} 项异常`
      : "已完成";

  return (
    <div className="toolgroup">
      <button
        type="button"
        className="toolgroup-summary"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="toolgroup-label">工具调用 ×{tools.length}（{firstNames}{tools.length > 2 ? " 等" : ""}）</span>
        <span className="toolgroup-status">{statusHint}</span>
      </button>
      {expanded && (
        <div className="toolgroup-list">
          {tools.map((t) => <ToolCallCard key={t.id} tool={t} />)}
        </div>
      )}
    </div>
  );
}

function CardBlock({ toolCalls, diffs }: { toolCalls: ToolCallView[]; diffs: DiffView[] }) {
  return (
    <>
      {toolCalls.length > 0 && (
        <div className="toolcalls">
          <span className="label">工具调用</span>
          {toolCalls.length === 1
            ? <ToolCallCard tool={toolCalls[0]} />
            : <ToolCallGroup tools={toolCalls} />}
        </div>
      )}
      {diffs.length > 0 && <DiffList diffs={diffs} />}
    </>
  );
}
