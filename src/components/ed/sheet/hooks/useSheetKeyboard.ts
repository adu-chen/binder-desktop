import {
  useCallback,
  useEffect,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from "react";
import type { XlsxCell, XlsxSheetMeta, XlsxStyleDef, XlsxStylePatch } from "../../../../services/xlsxService";
import type { GridRange, LayoutIndex } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";
import {
  findDataBoundary,
  toggleFormulaRefAbsolute,
} from "../../../../sheet/interaction/SheetInteractionUtils";
import type { SheetLastPaste } from "./useSheetClipboard";
import { executeCommand, isEditableElement, isImeComposing, registerCommands } from "../../../../services/commandRegistry";

export interface UseSheetKeyboardOptions {
  readOnly?: boolean;
  visible?: boolean;
  editing: boolean;
  activeSheet: XlsxSheetMeta | null;
  activeLayout: LayoutIndex | null;
  activeData: SheetDataModel | null;
  selections: GridRange[];
  activeRow: number;
  activeCol: number;
  pageRowDelta: number;
  activeCellStyle: XlsxStyleDef | undefined;
  handleSave: () => Promise<void> | void;
  handleUndo: () => Promise<void> | void;
  handleRedo: () => Promise<void> | void;
  handleCopy: (cut?: boolean) => void;
  handlePaste?: () => void;
  handleApplyStyle: (patch: XlsxStylePatch) => Promise<void> | void;
  selectSingleCell: (row: number, col: number) => void;
  setSelections: (ranges: GridRange[]) => void;
  bumpRender: () => void;
  setEditing: (editing: boolean) => void;
  setEditSource: (source: "cell" | "formula_bar") => void;
  setDraftText: Dispatch<SetStateAction<string>>;
  cellToEditText: (cell: XlsxCell | undefined) => string;
  handleClearSelection: () => void;
  setClipboardRange: (range: GridRange | null) => void;
  setFindOpen: (open: boolean) => void;
  setLastPaste: (paste: SheetLastPaste | null) => void;
  /** WP-2.5：⌘P 打印预览。 */
  onPrintSheet?: () => void;
  /** WP-2.5：⌘⇧V 仅粘贴值。 */
  onPasteValuesOnly?: () => void;
  /** WP-3.4：⌘K 打开表格局部 AI 修改弹窗；⌘⇧K 引用选区至 AI（与网格右键同源）。 */
  onInlineAssist?: () => void;
  onCiteToAgent?: () => void;
  /** WP-2.5B：Esc 取消已激活/锁定的格式刷。 */
  onCancelFormatPainter?: () => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-341
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=KeyboardEventAndSheetSelection | out=SelectionNavigationOrEditCommitIntent | does_not=bypassBackendSessionOrChangeShortcutSemantics
 */
/** 表格键盘分发：全局快捷键 + 网格导航（方向/Tab/Enter/F2/扩选/⌘A）并补齐 Home/End/PageUp/PageDown/⌘Home。 */
export function useSheetKeyboard({
  readOnly = false,
  visible = true,
  editing,
  activeSheet,
  activeLayout,
  activeData,
  selections,
  activeRow,
  activeCol,
  pageRowDelta,
  activeCellStyle,
  handleSave,
  handleUndo,
  handleRedo,
  handleCopy,
  handlePaste,
  handleApplyStyle,
  selectSingleCell,
  setSelections,
  bumpRender,
  setEditing,
  setEditSource,
  setDraftText,
  cellToEditText,
  handleClearSelection,
  setClipboardRange,
  setFindOpen,
  setLastPaste,
  onPrintSheet,
  onPasteValuesOnly,
  onCiteToAgent,
  onInlineAssist,
  onCancelFormatPainter,
}: UseSheetKeyboardOptions) {
  const ensureNavCapacity = useCallback(
    (row: number, col: number) => {
      if (activeLayout?.ensureCapacity(row + 1, col + 1)) bumpRender();
    },
    [activeLayout, bumpRender],
  );

  const handleSelectAll = useCallback(() => {
    setSelections([
      {
        startRow: 0,
        startCol: 0,
        endRow: Math.max(0, (activeSheet?.rowCount ?? 1) - 1),
        endCol: Math.max(0, (activeSheet?.colCount ?? 1) - 1),
      },
    ]);
    bumpRender();
  }, [activeSheet?.colCount, activeSheet?.rowCount, bumpRender, setSelections]);

  // SYS-IC-01：表格宿主激活时注册 scope=sheet 命令；卸载 disposer 还原全局兜底。
  useEffect(() => {
    if (!visible || readOnly) return;
    const canEdit = () => !editing;
    return registerCommands([
      {
        id: "doc.save",
        label: "保存",
        category: "file",
        shortcut: "Mod+S",
        scope: "sheet",
        allowInInput: true,
        nativeMenu: true,
        disabled: () => readOnly,
        run: () => { void handleSave(); },
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "sheet",
        nativeMenu: true,
        when: canEdit,
        run: () => { void handleUndo(); },
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "sheet",
        nativeMenu: true,
        when: canEdit,
        run: () => { void handleRedo(); },
      },
      {
        id: "edit.cut",
        label: "剪切",
        category: "edit",
        shortcut: "Mod+X",
        scope: "sheet",
        when: canEdit,
        run: () => handleCopy(true),
      },
      {
        id: "edit.copy",
        label: "复制",
        category: "edit",
        shortcut: "Mod+C",
        scope: "sheet",
        when: () => visible,
        disabled: () => !activeData || !selections[0],
        run: () => handleCopy(false),
      },
      {
        id: "edit.paste",
        label: "粘贴",
        category: "edit",
        shortcut: "Mod+V",
        scope: "sheet",
        when: canEdit,
        disabled: () => !handlePaste,
        run: () => handlePaste?.(),
      },
      {
        id: "edit.select_all",
        label: "全选",
        category: "edit",
        shortcut: "Mod+A",
        scope: "sheet",
        when: () => visible,
        disabled: () => !activeData,
        run: handleSelectAll,
      },
    ]);
  }, [
    activeData,
    editing,
    handleCopy,
    handlePaste,
    handleRedo,
    handleSave,
    handleSelectAll,
    handleUndo,
    readOnly,
    selections,
    visible,
  ]);

  // P0-2：SaveAll capture 仍在；表格可见时先拦截单文档 ⌘S，⇧⌘S 继续走全部保存。
  useEffect(() => {
    if (!visible || readOnly) return;
    const onCaptureSave = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void executeCommand("doc.save");
    };
    window.addEventListener("keydown", onCaptureSave, true);
    return () => window.removeEventListener("keydown", onCaptureSave, true);
  }, [readOnly, visible]);

  // 全局快捷键（隐藏保活 Tab 不抢占快捷键；只读预览态仅允许复制）
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      if (
        typeof document !== "undefined" &&
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }
      // P0-9：非编辑态下，重命名/搜索/设置等输入框聚焦时不触发画布快捷键。
      if (!editing && isEditableElement(document.activeElement)) return;
      // WP-2.4b · 公式编辑 Point Mode：F4 循环切换最后一个引用的绝对/相对（A1→$A$1→A$1→$A1）。
      if (editing && e.key === "F4") {
        e.preventDefault();
        setDraftText((prev) => toggleFormulaRefAbsolute(prev));
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (!editing && key === "c") {
        e.preventDefault();
        handleCopy(false);
        return;
      }
      if (readOnly) return;
      // WP-2.5：Excel 高频快捷键（不抢占编辑态输入）。
      if (!editing && key === "p") {
        e.preventDefault();
        onPrintSheet?.();
        return;
      }
      if (!editing && key === "v" && e.shiftKey) {
        e.preventDefault();
        onPasteValuesOnly?.();
        return;
      }
      if (!editing && key === "k") {
        e.preventDefault();
        if (e.shiftKey) onCiteToAgent?.();
        else onInlineAssist?.();
        return;
      }
      if (!e.shiftKey && key === "s") {
        e.preventDefault();
        void handleSave();
      } else if (!editing && key === "z" && !e.shiftKey) {
        e.preventDefault();
        void handleUndo();
      } else if (!editing && ((key === "z" && e.shiftKey) || key === "y")) {
        e.preventDefault();
        void handleRedo();
      } else if (!editing && (key === "f" || key === "h")) {
        e.preventDefault();
        setFindOpen(true);
      } else if (!editing && key === "x") {
        e.preventDefault();
        handleCopy(true);
      } else if (!editing && key === "b") {
        e.preventDefault();
        void handleApplyStyle({ bold: !activeCellStyle?.bold });
      } else if (!editing && key === "i") {
        e.preventDefault();
        void handleApplyStyle({ italic: !activeCellStyle?.italic });
      } else if (!editing && key === "u") {
        e.preventDefault();
        void handleApplyStyle({ underline: !activeCellStyle?.underline });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    visible,
    readOnly,
    handleSave,
    handleUndo,
    handleRedo,
    handleCopy,
    handleApplyStyle,
    activeCellStyle,
    editing,
    setDraftText,
    setFindOpen,
    onPrintSheet,
    onPasteValuesOnly,
    onCiteToAgent,
  ]);

  // WP-2.4a · 合并格导航：活动格位于合并区内时，方向键/Tab 必须先跳到合并区在该方向的外沿，
  // 否则目标坐标仍落在合并区内、锚点解析回原位，形成「光标卡死」。
  const mergeEscapeTarget = useCallback(
    (dr: number, dc: number): { row: number; col: number } | null => {
      if (!activeData) return null;
      const merge = activeData.getMergeContaining(activeRow, activeCol);
      if (!merge) return null;
      return {
        row: dr > 0 ? merge.endRow + 1 : dr < 0 ? merge.startRow - 1 : activeRow,
        col: dc > 0 ? merge.endCol + 1 : dc < 0 ? merge.startCol - 1 : activeCol,
      };
    },
    [activeData, activeRow, activeCol],
  );

  // 网格键盘导航（方向/Tab/Enter/F2/扩选/⌘A；字符输入与中文 IME 由常驻 CellInlineEditor 原生承接）。
  const handleGridKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>) => {
      if (editing || !activeLayout || !activeData) return;
      if (e.nativeEvent.isComposing || e.keyCode === 229 || e.key === "Process") {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (e.altKey) return;

      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        handleSelectAll();
        return;
      }

      // Home / End / PageUp / PageDown：Excel 语义导航；⌘Home / ⌘End 跳首/末个已用单元格。
      if (e.key === "Home") {
        e.preventDefault();
        if (mod) selectSingleCell(0, 0);
        else selectSingleCell(activeRow, 0);
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        if (mod) {
          const lastRow = Math.max(0, (activeSheet?.rowCount ?? 1) - 1);
          const lastCol = Math.max(0, (activeSheet?.colCount ?? 1) - 1);
          selectSingleCell(lastRow, lastCol);
          return;
        }
        let lastUsedCol = Math.max(0, (activeLayout.colCount ?? 1) - 1);
        for (; lastUsedCol > 0; lastUsedCol -= 1) {
          const cell = activeData.getCell(activeRow, lastUsedCol);
          if (cell && (cell.formula || cell.value.kind !== "empty")) break;
        }
        selectSingleCell(activeRow, lastUsedCol);
        return;
      }
      if (e.key === "PageUp" || e.key === "PageDown") {
        e.preventDefault();
        const delta = e.key === "PageUp" ? -pageRowDelta : pageRowDelta;
        if (e.shiftKey) {
          const cur = selections[0] ?? {
            startRow: activeRow,
            endRow: activeRow,
            startCol: activeCol,
            endCol: activeCol,
          };
          const focusR = cur.endRow === activeRow ? cur.startRow : cur.endRow;
          const focusC = cur.endCol === activeCol ? cur.startCol : cur.endCol;
          const targetRow = Math.max(
            0,
            Math.min(activeLayout.rowCount - 1, focusR + delta),
          );
          const expanded = activeData.expandRangeForMerges({
            startRow: Math.min(activeRow, targetRow),
            endRow: Math.max(activeRow, targetRow),
            startCol: Math.min(activeCol, focusC),
            endCol: Math.max(activeCol, focusC),
          });
          setSelections([expanded]);
          bumpRender();
          return;
        }
        ensureNavCapacity(activeRow + delta, activeCol);
        selectSingleCell(activeRow + delta, activeCol);
        return;
      }

      const dirMap: Record<string, [number, number]> = {
        ArrowDown: [1, 0],
        ArrowUp: [-1, 0],
        ArrowRight: [0, 1],
        ArrowLeft: [0, -1],
      };
      const dir = dirMap[e.key];
      if (dir) {
        e.preventDefault();
        const [dr, dc] = dir;
        if (e.shiftKey) {
          const cur = selections[0] ?? {
            startRow: activeRow,
            endRow: activeRow,
            startCol: activeCol,
            endCol: activeCol,
          };
          const focusR = cur.endRow === activeRow ? cur.startRow : cur.endRow;
          const focusC = cur.endCol === activeCol ? cur.startCol : cur.endCol;
          const mergeEscape = mergeEscapeTarget(dr, dc);
          const target = mod
            ? findDataBoundary(
                activeData,
                activeLayout.rowCount,
                activeLayout.colCount,
                focusR,
                focusC,
                dr,
                dc,
              )
            : mergeEscape
              ? mergeEscape
              : {
                  row: Math.max(0, Math.min(activeLayout.rowCount - 1, focusR + dr)),
                  col: Math.max(0, Math.min(activeLayout.colCount - 1, focusC + dc)),
                };
          const expanded = activeData.expandRangeForMerges({
            startRow: Math.min(activeRow, target.row),
            endRow: Math.max(activeRow, target.row),
            startCol: Math.min(activeCol, target.col),
            endCol: Math.max(activeCol, target.col),
          });
          setSelections([expanded]);
          bumpRender();
          return;
        }
        if (mod) {
          const target = findDataBoundary(
            activeData,
            activeLayout.rowCount,
            activeLayout.colCount,
            activeRow,
            activeCol,
            dr,
            dc,
          );
          selectSingleCell(target.row, target.col);
          return;
        }
        const mergeEscape = mergeEscapeTarget(dr, dc);
        if (mergeEscape) {
          ensureNavCapacity(mergeEscape.row, mergeEscape.col);
          selectSingleCell(mergeEscape.row, mergeEscape.col);
        } else {
          ensureNavCapacity(activeRow + dr, activeCol + dc);
          selectSingleCell(activeRow + dr, activeCol + dc);
        }
        return;
      }

      if (mod) return;

      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        const escape = mergeEscapeTarget(0, 1);
        selectSingleCell(escape ? escape.row : activeRow, escape ? escape.col : activeCol + 1);
      } else if (e.key === "Tab" && e.shiftKey) {
        e.preventDefault();
        const escape = mergeEscapeTarget(0, -1);
        selectSingleCell(escape ? escape.row : activeRow, escape ? escape.col : activeCol - 1);
      } else if (!readOnly && (e.key === "Enter" || e.key === "F2")) {
        e.preventDefault();
        setEditSource("cell");
        setDraftText(cellToEditText(activeData.getCell(activeRow, activeCol)));
        setEditing(true);
      } else if (!readOnly && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        handleClearSelection();
      } else if (e.key === "Escape") {
        setClipboardRange(null);
        setFindOpen(false);
        setLastPaste(null);
        onCancelFormatPainter?.();
      }
    },
    [
      readOnly,
      editing,
      activeLayout,
      activeData,
      activeSheet?.rowCount,
      activeSheet?.colCount,
      ensureNavCapacity,
      selections,
      activeRow,
      activeCol,
      pageRowDelta,
      mergeEscapeTarget,
      selectSingleCell,
      setSelections,
      bumpRender,
      setEditing,
      setEditSource,
      setDraftText,
      cellToEditText,
      handleClearSelection,
      setClipboardRange,
      setFindOpen,
      setLastPaste,
      handleSelectAll,
      onCancelFormatPainter,
    ],
  );

  return { handleGridKeyDown };
}
