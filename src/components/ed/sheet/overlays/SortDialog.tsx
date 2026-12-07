import { useState } from "react";
import { createPortal } from "react-dom";

/** WP-2.5C · 一个排序键（0-based 工作表列号 + 是否升序）。 */
export interface SortKeySpec {
  col: number;
  ascending: boolean;
}

export interface SortDialogProps {
  /** 当前排序范围的可读标签（如「A1:D200」）。 */
  rangeLabel: string;
  /** 可排序的列（列号 + 表头文字或列字母）。 */
  columns: ReadonlyArray<{ col: number; label: string }>;
  initialKeys: readonly SortKeySpec[];
  initialHasHeader: boolean;
  onClose: () => void;
  onApply: (keys: SortKeySpec[], hasHeader: boolean) => void;
}

/**
 * WP-2.5C · 多列自定义排序弹窗（Excel「自定义排序」对齐）：
 * 多排序键（列 + 升/降序 + 增删）与「数据包含标题行」勾选；排序由 Rust 权威会话执行。
 */
export function SortDialog({
  rangeLabel,
  columns,
  initialKeys,
  initialHasHeader,
  onClose,
  onApply,
}: SortDialogProps) {
  const [keys, setKeys] = useState<SortKeySpec[]>(() =>
    initialKeys.length > 0 ? initialKeys.map((key) => ({ ...key })) : [{ col: columns[0]?.col ?? 0, ascending: true }],
  );
  const [hasHeader, setHasHeader] = useState(initialHasHeader);

  const updateKey = (index: number, patch: Partial<SortKeySpec>) => {
    setKeys((current) =>
      current.map((key, i) => (i === index ? { ...key, ...patch } : key)),
    );
  };
  const addKey = () => {
    const used = new Set(keys.map((key) => key.col));
    const next = columns.find((column) => !used.has(column.col)) ?? columns[0];
    if (!next) return;
    setKeys((current) => [...current, { col: next.col, ascending: true }]);
  };
  const removeKey = (index: number) => {
    setKeys((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index)));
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
        aria-label="自定义排序"
        style={{
          width: "min(480px, calc(100vw - 48px))",
          background: "var(--bg-elevated, #FFFFFF)",
          border: "1px solid var(--rule, #D9D2C3)",
          borderRadius: 10,
          boxShadow: "0 18px 48px rgba(14, 12, 10, 0.22)",
          padding: "16px 18px",
          fontSize: 12,
          color: "var(--ink, #0E0C0A)",
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>自定义排序</div>
        <div style={{ color: "var(--ink-3)", marginBottom: 12 }}>排序范围：{rangeLabel}</div>

        <label style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
          <input
            type="checkbox"
            checked={hasHeader}
            onChange={(e) => setHasHeader(e.target.checked)}
            aria-label="数据包含标题行"
          />
          <span>数据包含标题行（首行不参与排序）</span>
        </label>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {keys.map((key, index) => (
            <div key={`${index}-${key.col}`} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 46, color: "var(--ink-3)" }}>{index === 0 ? "主要键" : `第 ${index + 1} 键`}</span>
              <select
                aria-label={`排序键 ${index + 1} 列`}
                value={key.col}
                onChange={(e) => updateKey(index, { col: Number(e.target.value) })}
                style={{ flex: 1, height: 26, fontSize: 12 }}
              >
                {columns.map((column) => (
                  <option key={column.col} value={column.col}>
                    {column.label}
                  </option>
                ))}
              </select>
              <select
                aria-label={`排序键 ${index + 1} 方向`}
                value={key.ascending ? "asc" : "desc"}
                onChange={(e) => updateKey(index, { ascending: e.target.value === "asc" })}
                style={{ width: 96, height: 26, fontSize: 12 }}
              >
                <option value="asc">升序</option>
                <option value="desc">降序</option>
              </select>
              <button
                type="button"
                aria-label={`删除排序键 ${index + 1}`}
                disabled={keys.length <= 1}
                onClick={() => removeKey(index)}
                style={{
                  width: 26,
                  height: 26,
                  border: "1px solid var(--rule, #CFC7B6)",
                  borderRadius: 4,
                  background: "transparent",
                  cursor: keys.length <= 1 ? "default" : "pointer",
                  color: "inherit",
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={addKey}
          style={{
            marginTop: 10,
            padding: "4px 10px",
            fontSize: 12,
            border: "1px dashed var(--rule-strong, #CFC7B6)",
            borderRadius: 6,
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          + 添加排序条件
        </button>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "6px 14px",
              borderRadius: 6,
              border: "1px solid var(--rule, #CFC7B6)",
              background: "transparent",
              color: "inherit",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onApply(keys, hasHeader)}
            style={{
              padding: "6px 14px",
              borderRadius: 6,
              border: "1px solid #C24A2A",
              background: "#C24A2A",
              color: "#FFFFFF",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            应用排序
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
