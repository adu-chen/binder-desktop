import type { XlsxProposal } from "../../../../services/xlsxService";

export interface SheetDiffOverlayProps {
  proposals: readonly XlsxProposal[];
  adjudicatingPlanId: string | null;
  onLocate?: (proposal: XlsxProposal) => void;
  onAccept: (planId: string) => void;
  onReject: (planId: string) => void;
}

function formatSampleValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(空)";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") {
    const obj = v as { kind?: string; value?: unknown; formula?: string };
    if (obj.formula) return obj.formula;
    if (obj.kind === "empty") return "(空)";
    if (obj.value !== undefined && obj.value !== null) return String(obj.value);
  }
  return String(v);
}

/**
 * M3 · Binder 特色画布原生 AI Diff 范围裁决条（DE-DIFF / BR-DE-DATA-004）。
 * 接受进入后端 LogicalState（置脏待显式 ⌘S 落盘），拒绝仅移除提案层并完整保留手工修改。
 */
export function SheetDiffOverlay({
  proposals,
  adjudicatingPlanId,
  onLocate,
  onAccept,
  onReject,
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
      {proposals.map((p) => {
        const busy = adjudicatingPlanId === p.planId;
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
              </strong>
              <span style={{ color: "var(--ink-3, rgba(14,12,10,0.70))" }}>
                {p.summary}
                {p.samples.length > 0
                  ? ` · ${p.samples
                      .slice(0, 3)
                      .map((s) => `${s.address}: ${formatSampleValue(s.before)} → ${formatSampleValue(s.after)}`)
                      .join("；")}`
                  : ""}
              </span>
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
