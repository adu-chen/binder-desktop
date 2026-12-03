import { memo, useState } from "react";
import type { ToolCallView } from "../../store/agStore";
import { DeliverablesCard } from "./DeliverablesCard";
import { ByokSetupCard } from "./ByokSetupCard";
import { humanizeToolName, sanitizeToolDetail } from "./toolLabels";

/**
 * ToolCallCard（ToolCall / TERM-AG-002 · P1 静默化单行过程时间轴）。
 * 6 状态视觉互斥：pending / executing / done / awaiting_confirmation / failed / skipped。
 * 默认呈现为无边框单行自然语言摘要，技术执行回执默认折叠，仅在用户主动点击后展开。
 */

const STATE_LABEL: Record<ToolCallView["state"], string> = {
  pending: "排队中",
  executing: "进行中",
  done: "",
  awaiting_confirmation: "待确认",
  failed: "未完成",
  skipped: "已跳过",
};

const PREVIEWABLE_TOOLS = new Set([
  "web_search",
  "read_spreadsheet_overview",
  "read_spreadsheet_range",
  "compare_docs",
]);

export const ToolCallCard = memo(function ToolCallCard({ tool }: { tool: ToolCallView }) {
  const { name, state, detail, executionReceipt, deliverables, interactiveCard } = tool;
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const rejected = executionReceipt?.executionStatus === "rejected";
  const stateLabel = rejected ? "受阻，未执行" : STATE_LABEL[state];
  const displayName = humanizeToolName(name);
  const cleanDetail = sanitizeToolDetail(detail);
  const isRunning = state === "executing";
  const hasRichPreview = !isRunning && PREVIEWABLE_TOOLS.has(name) && Boolean(detail && detail.trim().length > 24);

  return (
    <div className={`toolcard toolcard-${state}${rejected ? " toolcard-rejected" : ""}`}>
      <div className="toolcard-head">
        {isRunning ? (
          <span className="toolcard-spinner" aria-hidden />
        ) : (
          <span className="toolcard-dot" aria-hidden />
        )}
        <span className={`toolcard-name${isRunning ? " ag-shimmer" : ""}`} title={name}>
          {displayName}
        </span>
        {cleanDetail && <span className="toolcard-detail">{cleanDetail}</span>}
        {stateLabel && <span className="toolcard-state">{stateLabel}</span>}
        {hasRichPreview && (
          <button
            type="button"
            className="toolcard-receipt-toggle"
            aria-expanded={detailOpen}
            onClick={() => setDetailOpen((prev) => !prev)}
          >
            {detailOpen ? "收起摘要" : "摘要"}
          </button>
        )}
        {executionReceipt && (
          <button
            type="button"
            className="toolcard-receipt-toggle"
            aria-expanded={receiptOpen}
            onClick={() => setReceiptOpen((prev) => !prev)}
          >
            {receiptOpen ? "收起回执" : "回执"}
          </button>
        )}
      </div>
      {isRunning && (
        <div className="toolcard-bar">
          <span className="toolcard-bar-indeterminate" />
        </div>
      )}
      {deliverables && <DeliverablesCard manifest={deliverables} />}
      {interactiveCard?.kind === "byok_setup" && <ByokSetupCard card={interactiveCard} />}
      {hasRichPreview && detailOpen && detail && (
        <div className="toolcard-preview" role="region" aria-label="工具结果摘要">
          {detail}
        </div>
      )}
      {executionReceipt && receiptOpen && (
        <div className="toolcard-receipt" role="region" aria-label="工具执行回执">
          <span>工具：{name}</span>
          <span>能力：{executionReceipt.capabilityId}</span>
          <span>执行：{executionReceipt.executionStatus}</span>
          <span>效果：{executionReceipt.effectStatus}</span>
          <span>后续：{executionReceipt.nextAction}</span>
        </div>
      )}
    </div>
  );
});
