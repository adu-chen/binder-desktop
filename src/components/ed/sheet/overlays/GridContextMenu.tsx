import { useEffect, useRef } from "react";

export type GridContextMenuKind = "cell" | "row_header" | "col_header";

export interface GridContextMenuProps {
  x: number;
  y: number;
  kind?: GridContextMenuKind;
  hasFreeze: boolean;
  isSelectionMerged?: boolean;
  onClose: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste?: () => void;
  onPasteValues?: () => void;
  onClear: () => void;
  onToggleMerge?: () => void;
  onMutateGrid?: (axis: "row" | "col", delta: number) => void;
  onHideAxis?: (axis: "row" | "col") => void;
  onUnhideAll?: (axis: "row" | "col") => void;
  onClearFormats?: () => void;
  onSortAsc?: () => void;
  onSortDesc?: () => void;
  onAutoSum: () => void;
  onFreezeAtActive: () => void;
  onUnfreeze: () => void;
  onAutoFitCol: () => void;
  /** WP-2.5：「引用至 AI」统一归口网格右键菜单（替代原审阅页签入口）。 */
  onCiteToAgent?: () => void;
  /** WP-3.4b：把当前选区导出为高清图片（PNG），供 DOCX 嵌入。 */
  onExportVisual?: () => void;
}

/**
 * M3 / S2 · 电子表格多场景右键上下文菜单（单元格 / 行头 / 列头专属菜单）。
 */
export function GridContextMenu({
  x,
  y,
  kind = "cell",
  hasFreeze,
  isSelectionMerged,
  onClose,
  onCopy,
  onCut,
  onPaste,
  onPasteValues,
  onClear,
  onToggleMerge,
  onMutateGrid,
  onHideAxis,
  onUnhideAll,
  onClearFormats,
  onSortAsc,
  onSortDesc,
  onAutoSum,
  onFreezeAtActive,
  onUnfreeze,
  onAutoFitCol,
  onCiteToAgent,
  onExportVisual,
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
      {onPaste && item("粘贴", "⌘V", onPaste)}
      {onPasteValues && item("仅粘贴值", "⌘⇧V", onPasteValues)}
      {item("清空内容", "Del", onClear)}

      {kind === "row_header" && (
        <>
          <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
          {onMutateGrid && item("在上方插入行", "", () => onMutateGrid("row", 1))}
          {onMutateGrid && item("删除当前行", "", () => onMutateGrid("row", -1))}
          {onHideAxis && item("隐藏当前行", "", () => onHideAxis("row"))}
          {onUnhideAll && item("取消隐藏全部行", "", () => onUnhideAll("row"))}
        </>
      )}

      {kind === "col_header" && (
        <>
          <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
          {onMutateGrid && item("在左侧插入列", "", () => onMutateGrid("col", 1))}
          {onMutateGrid && item("删除当前列", "", () => onMutateGrid("col", -1))}
          {onHideAxis && item("隐藏当前列", "", () => onHideAxis("col"))}
          {onUnhideAll && item("取消隐藏全部列", "", () => onUnhideAll("col"))}
          {item("自适应当前列宽", "", onAutoFitCol)}
          {onSortAsc && item("按本列升序 (A→Z)", "", onSortAsc)}
          {onSortDesc && item("按本列降序 (Z→A)", "", onSortDesc)}
        </>
      )}

      {kind === "cell" && (
        <>
          <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
          {onToggleMerge && item(isSelectionMerged ? "取消合并单元格" : "合并居中", "", onToggleMerge)}
          {onClearFormats && item("清除格式", "", onClearFormats)}
          {onMutateGrid && item("在上方插入行", "", () => onMutateGrid("row", 1))}
          {onMutateGrid && item("删除当前行", "", () => onMutateGrid("row", -1))}
          {onMutateGrid && item("在左侧插入列", "", () => onMutateGrid("col", 1))}
          {onMutateGrid && item("删除当前列", "", () => onMutateGrid("col", -1))}
          <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
          {item("Σ 自动求和", "", onAutoSum)}
          {item("自适应当前列宽", "", onAutoFitCol)}
          <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
          {item("冻结窗格至此格", "", onFreezeAtActive)}
          {hasFreeze && item("取消冻结窗格", "", onUnfreeze)}
          <div style={{ height: "1px", background: "var(--rule)", margin: "4px 0" }} />
          {onExportVisual && item("导出选区为图片", "", onExportVisual)}
          {onCiteToAgent && item("引用至 AI", "⌘⇧K", onCiteToAgent)}
        </>
      )}
    </div>
  );
}
