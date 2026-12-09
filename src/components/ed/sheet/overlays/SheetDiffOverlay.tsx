import { formatXlsxDryRunSide, type XlsxProposal } from "../../../../services/xlsxService";
import { summarizeXlsxProposalChanges } from "../../../../sheet/interaction/XlsxProposalSummary";

export interface SheetDiffOverlayProps {
  proposals: readonly XlsxProposal[];
  adjudicatingPlanId: string | null;
  onLocate?: (proposal: XlsxProposal) => void;
  onAccept: (planId: string) => void;
  onReject: (planId: string) => void;
  /** WP-3.3：多项待审时批量裁决（顺序提交，任一失败保留其余待审）。 */
  onAcceptAll?: () => void;
  onRejectAll?: () => void;
  batchBusy?: boolean;
}

/**
 * M3 · Binder 特色画布原生 AI Diff 范围裁决条（DE-DIFF / BR-DE-DATA-004）。
 * 接受进入后端 LogicalState（置脏待显式 ⌘S 落盘），拒绝仅移除提案层并完整保留手工修改。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-406
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetDiffOverlayProps | out=SheetDiffOverlaySurface | does_not=own_db_truth
 */
export function SheetDiffOverlay({
  proposals,
  adjudicatingPlanId,
  onLocate,
  onAccept,
  onReject,
  onAcceptAll,
  onRejectAll,
  batchBusy = false,
}: SheetDiffOverlayProps) {
  if (proposals.length === 0) return null;

  return (
    <div
      data-testid="xlsx-diff-cards"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px 12px",
        background: "var(--gold-bg, rgba(181,138,46,0.14))",
        borderBottom: "1px solid var(--gold, #B58A2E)",
        fontSize: "12px",
        flexShrink: 0,
      }}
    >
      {onAcceptAll && onRejectAll && proposals.length > 1 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: "8px",
            fontSize: "12px",
          }}
        >
          <span style={{ color: "var(--ink-3, rgba(14,12,10,0.70))" }}>
            待审 {proposals.length} 项
          </span>
          <button
            type="button"
            disabled={batchBusy}
            onClick={onAcceptAll}
            style={{
              fontSize: "12px",
              padding: "3px 10px",
              borderRadius: "2px",
              border: "1px solid var(--rust, #C24A2A)",
              background: "var(--rust, #C24A2A)",
              color: "#FFFFFF",
              cursor: batchBusy ? "default" : "pointer",
            }}
          >
            {batchBusy ? "处理中…" : `全部接受（${proposals.length}）`}
          </button>
          <button
            type="button"
            disabled={batchBusy}
            onClick={onRejectAll}
            style={{
              fontSize: "12px",
              padding: "3px 10px",
              borderRadius: "2px",
              border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
              background: "var(--bg-card, #FFFFFF)",
              color: "var(--ink, #0E0C0A)",
              cursor: batchBusy ? "default" : "pointer",
            }}
          >
            全部拒绝（{proposals.length}）
          </button>
        </div>
      )}
      {proposals.map((p) => {
        const busy = adjudicatingPlanId === p.planId;
        const change = summarizeXlsxProposalChanges(p);
        const crossSheet = change.sheetIds.length > 1;
        return (
          <div
            key={p.planId}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
              <strong style={{ color: "var(--ink, #0E0C0A)" }}>
                AI 表格修改提案 · {p.sheetName}!{p.targetRangeA1}（{p.affectedCount} 格）
                {crossSheet ? ` · 跨 ${change.sheetIds.length} 张表` : ""}
              </strong>
              <span style={{ color: "var(--ink-3, rgba(14,12,10,0.70))" }}>
                {p.summary}
                {p.samples.length > 0
                  ? ` · ${p.samples
                      .slice(0, 3)
                      .map((s) => `${s.address}: ${formatXlsxDryRunSide(s, "before")} → ${formatXlsxDryRunSide(s, "after")}`)
                      .join("；")}`
                  : ""}
              </span>
              {change.tags.length > 0 && (
                <span style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                  {change.tags.map((tag) => (
                    <span
                      key={tag}
                      style={{
                        fontSize: "11px",
                        padding: "1px 6px",
                        borderRadius: "2px",
                        border: "1px solid rgba(181,138,46,0.45)",
                        background: "rgba(181,138,46,0.12)",
                        color: "var(--ink, #0E0C0A)",
                      }}
                    >
                      {tag}
                    </span>
                  ))}
                </span>
              )}
              {change.items.length > 1 && (
                <details style={{ color: "var(--ink-3, rgba(14,12,10,0.70))" }}>
                  <summary style={{ cursor: "pointer", fontSize: "11px" }}>
                    查看 {change.items.length} 项变更
                  </summary>
                  <ul style={{ margin: "4px 0 0", paddingLeft: "18px", fontSize: "11px" }}>
                    {change.items.slice(0, 20).map((item, idx) => (
                      <li key={`${item.kind}-${item.sheetId}-${idx}`}>
                        {item.sheetId ? `${item.sheetId} · ` : ""}
                        {item.label}
                      </li>
                    ))}
                    {change.items.length > 20 && <li>… 其余 {change.items.length - 20} 项</li>}
                  </ul>
                </details>
              )}
            </div>
            <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
              {onLocate && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onLocate(p)}
                  style={{
                    fontSize: "12px",
                    padding: "4px 10px",
                    borderRadius: "2px",
                    border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
                    background: "var(--bg-card, #FFFFFF)",
                    color: "var(--ink, #0E0C0A)",
                    cursor: busy ? "default" : "pointer",
                  }}
                >
                  定位
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => onAccept(p.planId)}
                style={{
                  fontSize: "12px",
                  padding: "4px 10px",
                  borderRadius: "2px",
                  border: "none",
                  background: "var(--rust, #C24A2A)",
                  color: "#FFFFFF",
                  fontWeight: 500,
                  cursor: busy ? "default" : "pointer",
                }}
              >
                {busy ? "处理中…" : "接受变更"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onReject(p.planId)}
                style={{
                  fontSize: "12px",
                  padding: "4px 10px",
                  borderRadius: "2px",
                  border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
                  background: "var(--bg-card, #FFFFFF)",
                  color: "var(--ink, #0E0C0A)",
                  cursor: busy ? "default" : "pointer",
                }}
              >
                拒绝
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
