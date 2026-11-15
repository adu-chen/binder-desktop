import { useState } from "react";
import type { ToolCallView } from "../../store/agStore";

/**
 * ToolCallCard（ToolCall / TERM-AG-002 · 参考稿 §6.2）· PI-FE-06。
 * 6 状态视觉互斥：pending / executing / done / awaiting_confirmation / failed / skipped。
 * ToolCallReceipt 区分执行前拒绝与执行失败；实际确认操作由 DecisionBar 承担。
 */

const STATE_LABEL: Record<ToolCallView["state"], string> = {
  pending: "排队",
  executing: "执行中",
  done: "完成",
  awaiting_confirmation: "需授权",
  failed: "未完成",
  skipped: "跳过",
};

export function ToolCallCard({ tool }: { tool: ToolCallView }) {
  const { name, state, detail, executionReceipt } = tool;
  const [receiptOpen, setReceiptOpen] = useState(false);
  const stateLabel = executionReceipt?.executionStatus === "rejected"
    ? "受阻，未执行"
    : STATE_LABEL[state];
  return (
    <div className={`toolcard toolcard-${state}`}>
      <div className="toolcard-head">
        {state === "executing" && <span className="toolcard-spinner" aria-hidden />}
        <span className="toolcard-name">{name}</span>
        <span className="toolcard-state">{stateLabel}</span>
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
      {detail && <div className="toolcard-detail">{detail}</div>}
      {state === "executing" && (
        <div className="toolcard-bar">
          <span className="toolcard-bar-indeterminate" />
        </div>
      )}
      {executionReceipt && receiptOpen && (
        <div className="toolcard-receipt" role="region" aria-label="工具执行回执">
          <span>能力：{executionReceipt.capabilityId}</span>
          <span>执行：{executionReceipt.executionStatus}</span>
          <span>效果：{executionReceipt.effectStatus}</span>
          <span>后续：{executionReceipt.nextAction}</span>
        </div>
      )}
    </div>
  );
}
