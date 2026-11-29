import { useEffect, useRef } from "react";

export interface GridContextMenuProps {
  x: number;
  y: number;
  hasFreeze: boolean;
  onClose: () => void;
  onCopy: () => void;
  onCut: () => void;
  onClear: () => void;
  onAutoSum: () => void;
  onFreezeAtActive: () => void;
  onUnfreeze: () => void;
  onAutoFitCol: () => void;
}

/**
 * M3 · 电子表格右键上下文菜单（复用 Binder 硬朗纸面菜单视觉）。
 */
export function GridContextMenu({
  x,
  y,
  hasFreeze,
  onClose,
  onCopy,
  onCut,
  onClear,
  onAutoSum,
  onFreezeAtActive,
  onUnfreeze,
  onAutoFitCol,
}: GridContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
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

  const item = (label: string, shortcut: string, action: () => void) => (
    <button
      type="button"
      onClick={() => {
        action();
        onClose();
      }}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "18px",
        width: "100%",
        padding: "6px 12px",
        border: "none",
        background: "transparent",
        color: "var(--ink, #0E0C0A)",
        fontSize: "12px",
        textAlign: "left",
        cursor: "pointer",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = "var(--bg-sunken, #E6E2D8)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = "transparent";
      }}
    >
      <span>{label}</span>
      {shortcut && (
        <span style={{ fontSize: "11px", color: "var(--ink-4)", fontFamily: "var(--font-mono)" }}>
          {shortcut}
        </span>
      )}
    </button>
  );

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="单元格右键菜单"
      style={{
        position: "fixed",
        left: `${x}px`,
        top: `${y}px`,
        zIndex: 60,
        minWidth: "186px",
        padding: "4px 0",
        background: "var(--bg-card, #FFFFFF)",
        border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
        borderRadius: "3px",
        boxShadow: "0 8px 24px rgba(14, 12, 10, 0.14)",
      }}
    >
      {item("复制", "⌘C", onCopy)}
      {item("剪切", "⌘X", onCut)}
      {item("清空内容", "Del", onClear)}
      <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
      {item("Σ 自动求和", "", onAutoSum)}
      {item("自适应当前列宽", "", onAutoFitCol)}
      <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
      {item("冻结窗格至此格", "", onFreezeAtActive)}
      {hasFreeze && item("取消冻结窗格", "", onUnfreeze)}
    </div>
  );
}
