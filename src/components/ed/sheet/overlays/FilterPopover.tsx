import { useEffect, useMemo, useRef, useState } from "react";
import type { FilterValueOption } from "../../../../sheet/interaction/SheetDataOps";

export interface FilterPopoverProps {
  colLabel: string;
  x: number;
  y: number;
  options: readonly FilterValueOption[];
  selectedValues: ReadonlySet<string> | null;
  onApply: (nextSelected: Set<string> | null) => void;
  onSortAsc: () => void;
  onSortDesc: () => void;
  onClose: () => void;
}

/**
 * M5 · WPS/Excel 风格列头自动筛选浮层（搜索值 + 全选/反选 + 升序/降序 + 确定/清除）。
 */
export function FilterPopover({
  colLabel,
  x,
  y,
  options,
  selectedValues,
  onApply,
  onSortAsc,
  onSortDesc,
  onClose,
}: FilterPopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState<Set<string>>(() =>
    selectedValues ? new Set(selectedValues) : new Set(options.map((o) => o.value)),
  );

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, search]);

  const allChecked = filtered.length > 0 && filtered.every((o) => checked.has(o.value));

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`筛选列 ${colLabel}`}
      style={{
        position: "fixed",
        left: `${Math.max(8, x)}px`,
        top: `${Math.max(8, y)}px`,
        zIndex: 65,
        width: "240px",
        background: "var(--bg-card, #FFFFFF)",
        border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
        borderRadius: "3px",
        boxShadow: "0 10px 28px rgba(14, 12, 10, 0.16)",
        padding: "8px",
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        fontSize: "12px",
      }}
    >
      <div style={{ display: "flex", gap: "4px" }}>
        <button
          type="button"
          className="ed-tb-btn"
          style={{ flex: 1 }}
          onClick={() => {
            onSortAsc();
            onClose();
          }}
        >
          升序 A→Z
        </button>
        <button
          type="button"
          className="ed-tb-btn"
          style={{ flex: 1 }}
          onClick={() => {
            onSortDesc();
            onClose();
          }}
        >
          降序 Z→A
        </button>
      </div>

      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={`在列 ${colLabel} 中搜索…`}
        style={{
          height: "24px",
          padding: "0 6px",
          border: "1px solid var(--rule-strong)",
          borderRadius: "2px",
          fontSize: "12px",
          outline: "none",
        }}
      />

      <div
        style={{
          maxHeight: "180px",
          overflowY: "auto",
          border: "1px solid var(--rule)",
          borderRadius: "2px",
          padding: "4px",
          display: "flex",
          flexDirection: "column",
          gap: "2px",
        }}
      >
        <label style={{ display: "flex", alignItems: "center", gap: "6px", padding: "2px 4px", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={allChecked}
            onChange={(e) => {
              const next = new Set(checked);
              if (e.target.checked) {
                for (const o of filtered) next.add(o.value);
              } else {
                for (const o of filtered) next.delete(o.value);
              }
              setChecked(next);
            }}
          />
          <strong>(全选)</strong>
        </label>
        {filtered.map((opt) => (
          <label
            key={opt.value}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "6px",
              padding: "2px 4px",
              cursor: "pointer",
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
              <input
                type="checkbox"
                checked={checked.has(opt.value)}
                onChange={(e) => {
                  const next = new Set(checked);
                  if (e.target.checked) next.add(opt.value);
                  else next.delete(opt.value);
                  setChecked(next);
                }}
              />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {opt.label}
              </span>
            </span>
            <span style={{ fontSize: "11px", color: "var(--ink-4)", fontFamily: "var(--font-mono)" }}>
              {opt.count}
            </span>
          </label>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: "6px" }}>
        <button
          type="button"
          className="ed-tb-btn"
          onClick={() => {
            onApply(null);
            onClose();
          }}
        >
          清除筛选
        </button>
        <button
          type="button"
          onClick={() => {
            if (checked.size >= options.length) {
              onApply(null);
            } else {
              onApply(checked);
            }
            onClose();
          }}
          style={{
            padding: "4px 12px",
            border: "none",
            borderRadius: "2px",
            background: "var(--rust, #C24A2A)",
            color: "#FFFFFF",
            fontSize: "12px",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          应用筛选
        </button>
      </div>
    </div>
  );
}
