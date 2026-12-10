import { ContextMenu, type ContextMenuEntry } from "../../../ui/ContextMenu";
import { formatShortcut } from "../../../../services/commandRegistry";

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
 * SYS-IC-01 起统一走 ui/ContextMenu：四边翻转、键盘导航、焦点恢复、快捷键单真源。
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
  const item = (
    id: string,
    label: string,
    shortcut: string | undefined,
    onSelect: () => void,
    extra: Pick<Extract<ContextMenuEntry, { type: "item" }>, "danger" | "checked" | "disabled"> = {},
  ): ContextMenuEntry => ({
    type: "item",
    id: `grid:${kind}:${id}`,
    label,
    shortcut,
    onSelect: () => {
      onSelect();
      onClose();
    },
    ...extra,
  });
  const separator = (id: string): ContextMenuEntry => ({ type: "separator", id: `grid:${kind}:sep:${id}` });
  const entries: ContextMenuEntry[] = [
    item("copy", "复制", formatShortcut("Mod+C"), onCopy),
    item("cut", "剪切", formatShortcut("Mod+X"), onCut),
  ];
  if (onPaste) entries.push(item("paste", "粘贴", formatShortcut("Mod+V"), onPaste));
  if (onPasteValues) entries.push(item("paste-values", "仅粘贴值", formatShortcut("Mod+Shift+V"), onPasteValues));
  entries.push(item("clear", "清空内容", formatShortcut("Delete"), onClear));

  if (kind === "row_header") {
    entries.push(separator("row"));
    if (onMutateGrid) {
      entries.push(item("insert-row", "在上方插入行", undefined, () => onMutateGrid("row", 1)));
      entries.push(item("delete-row", "删除当前行", undefined, () => onMutateGrid("row", -1)));
    }
    if (onHideAxis) entries.push(item("hide-row", "隐藏当前行", undefined, () => onHideAxis("row")));
    if (onUnhideAll) entries.push(item("unhide-rows", "取消隐藏全部行", undefined, () => onUnhideAll("row")));
  }

  if (kind === "col_header") {
    entries.push(separator("col"));
    if (onMutateGrid) {
      entries.push(item("insert-col", "在左侧插入列", undefined, () => onMutateGrid("col", 1)));
      entries.push(item("delete-col", "删除当前列", undefined, () => onMutateGrid("col", -1)));
    }
    if (onHideAxis) entries.push(item("hide-col", "隐藏当前列", undefined, () => onHideAxis("col")));
    if (onUnhideAll) entries.push(item("unhide-cols", "取消隐藏全部列", undefined, () => onUnhideAll("col")));
    entries.push(item("autofit-col", "自适应当前列宽", undefined, onAutoFitCol));
    if (onSortAsc) entries.push(item("sort-asc", "按本列升序 (A→Z)", undefined, onSortAsc));
    if (onSortDesc) entries.push(item("sort-desc", "按本列降序 (Z→A)", undefined, onSortDesc));
  }

  if (kind === "cell") {
    entries.push(separator("cell"));
    if (onToggleMerge) {
      entries.push(item(
        "merge",
        isSelectionMerged ? "取消合并单元格" : "合并居中",
        undefined,
        onToggleMerge,
        { checked: Boolean(isSelectionMerged) },
      ));
    }
    if (onClearFormats) entries.push(item("clear-formats", "清除格式", undefined, onClearFormats));
    if (onMutateGrid) {
      entries.push(item("insert-row", "在上方插入行", undefined, () => onMutateGrid("row", 1)));
      entries.push(item("delete-row", "删除当前行", undefined, () => onMutateGrid("row", -1)));
      entries.push(item("insert-col", "在左侧插入列", undefined, () => onMutateGrid("col", 1)));
      entries.push(item("delete-col", "删除当前列", undefined, () => onMutateGrid("col", -1)));
    }
    entries.push(separator("calc"));
    entries.push(item("autosum", "Σ 自动求和", undefined, onAutoSum));
    entries.push(item("autofit-col", "自适应当前列宽", undefined, onAutoFitCol));
    entries.push(separator("freeze"));
    entries.push(item("freeze", "冻结窗格至此格", undefined, onFreezeAtActive));
    if (hasFreeze) entries.push(item("unfreeze", "取消冻结窗格", undefined, onUnfreeze));
    entries.push(separator("ai"));
    if (onExportVisual) entries.push(item("export-visual", "导出选区为图片", undefined, onExportVisual));
    if (onCiteToAgent) entries.push(item("cite-agent", "引用至 AI", formatShortcut("Mod+Shift+K"), onCiteToAgent));
  }

  return (
    <ContextMenu
      items={entries}
      x={x}
      y={y}
      onClose={onClose}
      ariaLabel="单元格右键菜单"
    />
  );
}
