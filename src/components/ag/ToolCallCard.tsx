import { memo, useEffect, useRef, useState } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import { createPortal } from "react-dom";
import { agStore, type ToolCallView } from "../../store/agStore";
import { DeliverablesCard } from "./DeliverablesCard";
import { ByokSetupCard } from "./ByokSetupCard";
import { getVisualCapturePreview } from "../../services/visualCapture";
import { humanizeToolName, sanitizeToolDetail } from "./toolLabels";
import { reclassifyMemory, revokeMemoryEntry, type MemoryScope } from "../../services/astService";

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
  const [memoryScope, setMemoryScope] = useState<MemoryScope | null>(null);
  const [memoryRevoked, setMemoryRevoked] = useState(false);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [visualOpen, setVisualOpen] = useState(false);
  const [visualExpanded, setVisualExpanded] = useState(false);
  const visualLightboxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(visualLightboxRef, visualExpanded);
  const visualPreview =
    name === "ui_capture_visual" && state === "done"
      ? getVisualCapturePreview(tool.id)
      : null;

  useEffect(() => {
    if (!visualExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVisualExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visualExpanded]);
  const rejected = executionReceipt?.executionStatus === "rejected";
  const stateLabel = rejected ? "受阻，未执行" : STATE_LABEL[state];
  const displayName = humanizeToolName(name);
  const cleanDetail = sanitizeToolDetail(detail);
  const isRunning = state === "executing";
  const hasRichPreview = !isRunning && PREVIEWABLE_TOOLS.has(name) && Boolean(detail && detail.trim().length > 24);
  // AG-MEM-TIER3-2B：ast.save_preference 成功回执的单行轻提示（不弹窗、不打断输入）。
  const memoryReceipt = (() => {
    if (name !== "ast.save_preference" || state !== "done" || !detail) return null;
    try {
      const payload = JSON.parse(detail) as Record<string, unknown>;
      if (!payload || typeof payload.entryId !== "string") return null;
      const effective = (memoryScope ?? payload.effectiveScope) as string | undefined;
      if (!effective) return null;
      return {
        entryId: payload.entryId,
        effectiveScope: effective,
        downgraded: payload.downgraded === true,
        downgradeReason: typeof payload.downgradeReason === "string" ? payload.downgradeReason : "",
        suppressed: payload.suppressed === true,
      };
    } catch {
      return null;
    }
  })();
  const changeMemoryScope = async (target: MemoryScope) => {
    if (!memoryReceipt || memoryBusy) return;
    setMemoryBusy(true);
    try {
      const result = await reclassifyMemory(
        memoryReceipt.entryId,
        target,
        agStore.getSnapshot().activeSessionId,
      );
      setMemoryScope(result.toScope);
    } catch (error) {
      console.error("[ast] reclassify memory failed", error);
    } finally {
      setMemoryBusy(false);
    }
  };
  const revokeMemoryReceipt = async () => {
    if (!memoryReceipt || memoryBusy) return;
    setMemoryBusy(true);
    try {
      await revokeMemoryEntry(memoryReceipt.entryId, agStore.getSnapshot().activeSessionId);
      setMemoryRevoked(true);
    } catch (error) {
      console.error("[ast] revoke memory failed", error);
    } finally {
      setMemoryBusy(false);
    }
  };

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
        {visualPreview && (
          <button
            type="button"
            className="toolcard-receipt-toggle"
            aria-expanded={visualOpen}
            onClick={() => setVisualOpen((prev) => !prev)}
          >
            {visualOpen ? "收起截图" : "查看截图"}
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
      {memoryReceipt && !memoryReceipt.suppressed && (
        <div
          className="toolcard-memory-receipt"
          title={memoryReceipt.downgraded ? memoryReceipt.downgradeReason : undefined}
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            margin: "2px 0 4px",
            fontSize: 12,
            color: "var(--text-secondary, #475569)",
          }}
        >
          <span>
            {memoryReceipt.effectiveScope === "session"
              ? "已记住（仅当前会话）"
              : memoryReceipt.effectiveScope === "workspace"
                ? "已写入项目记忆"
                : "已写入全局偏好"}
          </span>
          {memoryRevoked ? (
            <span>已撤销</span>
          ) : (
            <>
              {memoryReceipt.effectiveScope === "session" && (
                <button type="button" disabled={memoryBusy} onClick={() => void changeMemoryScope("workspace")}>
                  升格为项目记忆
                </button>
              )}
              {memoryReceipt.effectiveScope === "workspace" && (
                <button type="button" disabled={memoryBusy} onClick={() => void changeMemoryScope("session")}>
                  改为仅本会话
                </button>
              )}
              {memoryReceipt.effectiveScope === "user" && (
                <button type="button" disabled={memoryBusy} onClick={() => void changeMemoryScope("workspace")}>
                  改为仅本项目
                </button>
              )}
              <button type="button" disabled={memoryBusy} onClick={() => void revokeMemoryReceipt()}>
                撤销
              </button>
            </>
          )}
        </div>
      )}
      {isRunning && (
        <div className="toolcard-bar">
          <span className="toolcard-bar-indeterminate" />
        </div>
      )}
      {deliverables && <DeliverablesCard manifest={deliverables} />}
      {interactiveCard?.kind === "byok_setup" && <ByokSetupCard card={interactiveCard} />}
      {visualPreview && visualOpen && (
        <div
          className="toolcard-visual-preview"
          style={{
            marginTop: 6,
            padding: 6,
            borderRadius: 6,
            border: "1px solid var(--border-subtle, #e2e8f0)",
            background: "var(--surface-elevated, #ffffff)",
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, opacity: 0.78 }}>
            <span>已捕获页面视觉截图（{visualPreview.widthPx}×{visualPreview.heightPx}）</span>
            <button
              type="button"
              className="toolcard-receipt-toggle"
              onClick={() => setVisualExpanded(true)}
            >
              全屏查看
            </button>
          </div>
          <img
            src={visualPreview.dataUri}
            alt="Agent 捕获的编辑器画面"
            onClick={() => setVisualExpanded(true)}
            style={{
              width: "100%",
              maxHeight: 180,
              objectFit: "contain",
              borderRadius: 4,
              border: "1px solid var(--border-subtle, #e2e8f0)",
              cursor: "zoom-in",
              background: "var(--bg-sunken)",
            }}
          />
          {visualExpanded &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                role="dialog"
                aria-modal="true"
                aria-label="页面视觉截图全屏预览"
                onClick={() => setVisualExpanded(false)}
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 9800,
                  background: "rgba(15, 23, 42, 0.76)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 24,
                  backdropFilter: "blur(2px)",
                }}
              >
                <div
                  ref={visualLightboxRef}
                  tabIndex={-1}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    maxWidth: "92vw",
                    maxHeight: "90vh",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                    background: "var(--surface-elevated, #ffffff)",
                    borderRadius: 10,
                    padding: 12,
                    boxShadow: "0 20px 60px rgba(0, 0, 0, 0.45)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 16,
                      fontSize: 12,
                      color: "var(--text-secondary, #475569)",
                    }}
                  >
                    <span>
                      Agent 视觉捕获预览（{visualPreview.widthPx}×{visualPreview.heightPx} · 按 Esc 或点背景关闭）
                    </span>
                    <button
                      type="button"
                      aria-label="关闭全屏预览"
                      onClick={() => setVisualExpanded(false)}
                      style={{
                        border: "none",
                        background: "transparent",
                        cursor: "pointer",
                        fontSize: 15,
                        lineHeight: 1,
                        padding: "2px 6px",
                        color: "inherit",
                      }}
                    >
                      ✕
                    </button>
                  </div>
                  <img
                    src={visualPreview.dataUri}
                    alt="Agent 捕获的编辑器画面（全屏）"
                    style={{
                      maxWidth: "88vw",
                      maxHeight: "80vh",
                      objectFit: "contain",
                      borderRadius: 6,
                      border: "1px solid var(--border-subtle, #e2e8f0)",
                      background: "var(--bg-sunken)",
                    }}
                  />
                </div>
              </div>,
              document.body,
            )}
        </div>
      )}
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
