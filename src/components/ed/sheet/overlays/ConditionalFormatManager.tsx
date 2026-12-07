import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ConditionalFormatRule } from "../../../../sheet/model/ConditionalFormatting";

export type ConditionalFormatPreset =
  | "data_bar"
  | "color_scale"
  | "highlight_gt_zero"
  | "highlight_lt_zero";

export interface ConditionalFormatManagerProps {
  /** 当前工作表的规则（父层用 useMemo 稳定引用，避免覆盖未保存编辑）。 */
  rules: readonly ConditionalFormatRule[];
  selectionLabel: string;
  onClose: () => void;
  onSave: (next: ConditionalFormatRule[]) => void;
  onDelete: (id: string) => void;
  onAddPreset: (preset: ConditionalFormatPreset) => void;
  onClearSelection: () => void;
  onClearAll: () => void;
}

const KIND_LABEL: Record<ConditionalFormatRule["kind"], string> = {
  data_bar: "数据条",
  color_scale: "三色阶",
  highlight_gt: "大于阈值高亮",
  highlight_lt: "小于阈值高亮",
};

const toRangeLabel = (rule: ConditionalFormatRule): string => {
  const col = (index: number) => String.fromCharCode(65 + index);
  const { startRow, startCol, endRow, endCol } = rule.range;
  return `${col(startCol)}${startRow + 1}:${col(endCol)}${endRow + 1}`;
};

/**
 * WP-2.5C · 条件格式规则管理：查看当前表规则、编辑阈值/配色、单条删除、
 * 只清选区规则或清全表；保存时一次性写回会话布局（`conditionalFormats`）。
 */
export function ConditionalFormatManager({
  rules,
  selectionLabel,
  onClose,
  onSave,
  onDelete,
  onAddPreset,
  onClearSelection,
  onClearAll,
}: ConditionalFormatManagerProps) {
  const [draft, setDraft] = useState<ConditionalFormatRule[]>(() =>
    rules.map((rule) => ({ ...rule })),
  );

  // 规则集合变化（新增/删除/切表）时按 id 同步草稿：保留既有规则的未保存编辑，
  // 移除已删除规则，追加新规则。
  useEffect(() => {
    setDraft((current) => {
      const byId = new Map(current.map((rule) => [rule.id, rule]));
      return rules.map((rule) => byId.get(rule.id) ?? ({ ...rule } as ConditionalFormatRule));
    });
  }, [rules]);

  const updateDraft = (id: string, patch: Partial<ConditionalFormatRule>) => {
    setDraft((current) =>
      current.map((rule) => (rule.id === id ? ({ ...rule, ...patch } as ConditionalFormatRule) : rule)),
    );
  };
  const removeLocal = (id: string) => {
    setDraft((current) => current.filter((rule) => rule.id !== id));
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 3300,
        background: "rgba(14, 12, 10, 0.28)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="条件格式管理"
        style={{
          width: "min(560px, calc(100vw - 48px))",
          maxHeight: "min(72vh, 560px)",
          display: "flex",
          flexDirection: "column",
          background: "var(--bg-elevated, #FFFFFF)",
          border: "1px solid var(--rule, #D9D2C3)",
          borderRadius: 10,
          boxShadow: "0 18px 48px rgba(14, 12, 10, 0.22)",
          padding: "16px 18px",
          fontSize: 12,
          color: "var(--ink, #0E0C0A)",
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>条件格式管理</div>
        <div style={{ color: "var(--ink-3)", marginBottom: 12 }}>
          当前选区：{selectionLabel} · 共 {draft.length} 条规则
        </div>

        <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
          {draft.length === 0 && (
            <div style={{ padding: "12px 0", color: "var(--ink-3)" }}>
              当前工作表还没有条件格式规则，可从下方预设添加。
            </div>
          )}
          {draft.map((rule) => (
            <div
              key={rule.id}
              data-testid={`cf-rule-${rule.id}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 8px",
                border: "1px solid var(--rule)",
                borderRadius: 6,
              }}
            >
              <span style={{ width: 96, fontWeight: 600 }}>{KIND_LABEL[rule.kind]}</span>
              <span style={{ width: 92, color: "var(--ink-3)", fontFamily: "var(--font-mono)" }}>
                {toRangeLabel(rule)}
              </span>

              {rule.kind === "data_bar" && (
                <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "var(--ink-3)" }}>颜色</span>
                  <input
                    type="color"
                    aria-label={`数据条颜色 ${rule.id}`}
                    value={rule.color}
                    onChange={(e) => updateDraft(rule.id, { color: e.target.value })}
                  />
                </label>
              )}

              {rule.kind === "color_scale" && (
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <input
                    type="color"
                    aria-label={`低值颜色 ${rule.id}`}
                    value={rule.lowColor}
                    onChange={(e) => updateDraft(rule.id, { lowColor: e.target.value })}
                  />
                  <input
                    type="color"
                    aria-label={`中值颜色 ${rule.id}`}
                    value={rule.midColor}
                    onChange={(e) => updateDraft(rule.id, { midColor: e.target.value })}
                  />
                  <input
                    type="color"
                    aria-label={`高值颜色 ${rule.id}`}
                    value={rule.highColor}
                    onChange={(e) => updateDraft(rule.id, { highColor: e.target.value })}
                  />
                </div>
              )}

              {(rule.kind === "highlight_gt" || rule.kind === "highlight_lt") && (
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "var(--ink-3)" }}>阈值</span>
                  <input
                    type="number"
                    aria-label={`阈值 ${rule.id}`}
                    value={rule.threshold}
                    onChange={(e) => updateDraft(rule.id, { threshold: Number(e.target.value) })}
                    style={{ width: 70, height: 24, fontSize: 12 }}
                  />
                  <input
                    type="color"
                    aria-label={`高亮底色 ${rule.id}`}
                    value={rule.bgColor}
                    onChange={(e) => updateDraft(rule.id, { bgColor: e.target.value })}
                  />
                  <input
                    type="color"
                    aria-label={`高亮字色 ${rule.id}`}
                    value={rule.textColor}
                    onChange={(e) => updateDraft(rule.id, { textColor: e.target.value })}
                  />
                </div>
              )}

              <button
                type="button"
                aria-label={`删除规则 ${rule.id}`}
                onClick={() => {
                  removeLocal(rule.id);
                  onDelete(rule.id);
                }}
                style={{
                  marginLeft: "auto",
                  width: 26,
                  height: 24,
                  border: "1px solid var(--rule, #CFC7B6)",
                  borderRadius: 4,
                  background: "transparent",
                  color: "var(--rust, #C24A2A)",
                  cursor: "pointer",
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
          <button type="button" className="ed-tb-btn" onClick={() => onAddPreset("data_bar")}>
            + 数据条
          </button>
          <button type="button" className="ed-tb-btn" onClick={() => onAddPreset("color_scale")}>
            + 三色阶
          </button>
          <button type="button" className="ed-tb-btn" onClick={() => onAddPreset("highlight_gt_zero")}>
            + 大于 0
          </button>
          <button type="button" className="ed-tb-btn" onClick={() => onAddPreset("highlight_lt_zero")}>
            + 小于 0
          </button>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 16 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="ed-tb-btn" onClick={onClearSelection}>
              清除选区规则
            </button>
            <button type="button" className="ed-tb-btn" onClick={onClearAll}>
              清除本表全部
            </button>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="ed-tb-btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="ed-tb-btn" onClick={() => onSave(draft)}>
              保存
            </button>
          </div>
        </div>

        <div style={{ marginTop: 10, color: "var(--ink-4)", fontSize: 11, lineHeight: 1.5 }}>
          提示：阈值随工作簿保存；「大于/小于」高亮的配色目前仅在本次会话内生效，
          写入 OOXML &lt;dxfs&gt; 属 DOC 层后续批次。
        </div>
      </div>
    </div>,
    document.body,
  );
}
