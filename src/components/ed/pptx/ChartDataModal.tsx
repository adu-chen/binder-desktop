import { useRef, useState } from "react";
import { useFocusTrap } from "../../ui/focusTrap";
import type { ChartElement } from "../../prv/pptx-parser/types";
import type { PptxOp, SlideObjectProjection } from "../../../services/docServicePptx";

/**
 * 图表数据工作表弹窗：
 * 展示选定图表的所有系列与数据点，修改任意数值后通过 Rust `set_chart_point`
 * 原子同步图表 XML 数值缓存与内嵌 `.xlsx` 工作簿单元格。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-401
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ChartDataModalProps | out=ChartDataModalSurface | does_not=own_db_truth
 */
export function ChartDataModal({
  chartEl,
  selectedObj,
  onClose,
  onCommitOps,
}: {
  chartEl: ChartElement | null;
  selectedObj: SlideObjectProjection;
  onClose: () => void;
  onCommitOps: (ops: PptxOp[]) => void;
}) {
  const seriesList = chartEl?.chart.series ?? [];
  const categories = chartEl?.chart.categories ?? [];
  const maxPoints = Math.max(
    categories.length,
    ...seriesList.map((s) => s.values.length),
    0,
  );
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  const commitPoint = (seriesIdx: number, pointIdx: number, oldVal: number, raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed === oldVal) return;
    onCommitOps([
      {
        kind: "set_chart_point",
        target: selectedObj.refId,
        seriesIndex: seriesIdx,
        pointIndex: pointIdx,
        expectedValue: oldVal,
        newValue: parsed,
      },
    ]);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="编辑图表数据"
      data-testid="pptx-chart-data-modal"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 120,
        background: "rgba(15, 23, 42, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(680px, 92vw)",
          maxHeight: "80vh",
          background: "var(--bg-card, #ffffff)",
          borderRadius: "10px",
          border: "1px solid var(--rule, #cbd5e1)",
          boxShadow: "0 18px 44px rgba(15, 23, 42, 0.25)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 16px",
            borderBottom: "1px solid var(--rule, #e2e8f0)",
          }}
        >
          <div>
            <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--ink, #0f172a)" }}>
              图表数据编辑（XML + 内嵌 Excel 双源同步）
            </div>
            <div style={{ fontSize: "11px", color: "var(--ink-2, #64748b)", marginTop: "2px" }}>
              {selectedObj.name || `图表 #${selectedObj.refId.shapeId}`} · 回车或失焦即刻写入
            </div>
          </div>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-chart-modal-close"
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        <div style={{ padding: "14px 16px", overflow: "auto", flex: 1 }}>
          {seriesList.length === 0 || maxPoints === 0 ? (
            <div className="muted" style={{ fontSize: "12px", padding: "12px 0" }}>
              当前图表无解析出的数值系列，请在右侧属性检查器按索引修改。
            </div>
          ) : (
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "12px",
              }}
            >
              <thead>
                <tr>
                  <th
                    style={{
                      textAlign: "left",
                      padding: "6px 8px",
                      borderBottom: "1px solid var(--rule, #cbd5e1)",
                      background: "var(--bg-subtle, #f8fafc)",
                    }}
                  >
                    分类 / 类别
                  </th>
                  {seriesList.map((ser, sIdx) => (
                    <th
                      key={sIdx}
                      style={{
                        textAlign: "right",
                        padding: "6px 8px",
                        borderBottom: "1px solid var(--rule, #cbd5e1)",
                        background: "var(--bg-subtle, #f8fafc)",
                      }}
                    >
                      {ser.name || `系列 ${sIdx + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: maxPoints }, (_, pIdx) => (
                  <tr key={pIdx}>
                    <td
                      style={{
                        padding: "5px 8px",
                        borderBottom: "1px solid var(--rule-faint, #f1f5f9)",
                        color: "var(--ink-2, #475569)",
                      }}
                    >
                      {categories[pIdx] ?? `点 ${pIdx + 1}`}
                    </td>
                    {seriesList.map((ser, sIdx) => {
                      const val = ser.values[pIdx];
                      const cellKey = `${sIdx}-${pIdx}`;
                      const curStr =
                        draftValues[cellKey] ?? (val != null ? String(val) : "");
                      return (
                        <td
                          key={sIdx}
                          style={{
                            padding: "4px 6px",
                            borderBottom: "1px solid var(--rule-faint, #f1f5f9)",
                            textAlign: "right",
                          }}
                        >
                          <input
                            type="number"
                            step="any"
                            aria-label={`${ser.name || `系列 ${sIdx + 1}`} - ${categories[pIdx] ?? `点 ${pIdx + 1}`}`}
                            data-testid={`pptx-chart-cell-${sIdx}-${pIdx}`}
                            value={curStr}
                            onChange={(e) =>
                              setDraftValues((prev) => ({ ...prev, [cellKey]: e.target.value }))
                            }
                            onBlur={(e) => {
                              if (typeof val === "number") {
                                commitPoint(sIdx, pIdx, val, e.target.value);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && typeof val === "number") {
                                commitPoint(sIdx, pIdx, val, (e.target as HTMLInputElement).value);
                              }
                            }}
                            style={{
                              width: "96px",
                              textAlign: "right",
                              padding: "3px 6px",
                              border: "1px solid var(--rule, #cbd5e1)",
                              borderRadius: "4px",
                              fontSize: "12px",
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
