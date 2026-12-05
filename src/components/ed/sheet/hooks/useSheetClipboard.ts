import { useCallback, type ClipboardEvent } from "react";
import type { XlsxCellPatch, XlsxSheetMeta } from "../../../../services/xlsxService";
import type { GridRange } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";
import {
  buildMatrixPastePatches,
  parseHtmlTableToMatrix,
  parseTsvToPatches,
  serializeSelectionToHtml,
  serializeSelectionToTsv,
} from "../../../../sheet/interaction/SheetInteractionUtils";

export interface SheetLastPaste {
  sheetId: string;
  startRow: number;
  startCol: number;
  matrix: string[][];
}

export interface UseSheetClipboardOptions {
  activeSheet: XlsxSheetMeta | null;
  activeData: SheetDataModel | null;
  selections: GridRange[];
  activeRow: number;
  activeCol: number;
  editing: boolean;
  commitPatches: (patches: XlsxCellPatch[], rollbackText?: string) => Promise<void>;
  setClipboardRange: (range: GridRange | null) => void;
  setLastPaste: (paste: SheetLastPaste | null) => void;
  setNoticeMsg: (message: string | null) => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-340
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetSelectionAndClipboardPayload | out=TsvHtmlCopyOrMatrixPatchesForTransaction | does_not=bypassBackendSessionOrChangeSelectionSemantics
 */
/** 表格剪贴板：⌘C/⌘X 生成 TSV+HTML，⌘V 解析 HTML 表格/TSV 矩阵并提交事务，清空选区/格式。 */
export function useSheetClipboard({
  activeSheet,
  activeData,
  selections,
  activeRow,
  activeCol,
  editing,
  commitPatches,
  setClipboardRange,
  setLastPaste,
  setNoticeMsg,
}: UseSheetClipboardOptions) {
  const handleCopy = useCallback(
    (cut = false) => {
      if (!activeData || !activeSheet || !selections[0]) return;
      const range = selections[0];
      const tsv = serializeSelectionToTsv(activeData, range);
      const html = serializeSelectionToHtml(activeData, range);
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const item = new ClipboardItem({
          "text/plain": new Blob([tsv], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        });
        void navigator.clipboard.write([item]).catch(() => {
          void navigator.clipboard?.writeText(tsv).catch(() => {});
        });
      } else {
        void navigator.clipboard?.writeText(tsv).catch(() => {});
      }
      setClipboardRange(range);
      if (cut) {
        const patches: XlsxCellPatch[] = [];
        for (let r = range.startRow; r <= range.endRow; r += 1) {
          for (let c = range.startCol; c <= range.endCol; c += 1) {
            if (!activeData.isMergeCoveredNonAnchor(r, c)) {
              patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "clear" });
            }
          }
        }
        void commitPatches(patches);
      }
    },
    [activeData, activeSheet, selections, commitPatches, setClipboardRange],
  );

  const handlePasteFromClipboard = useCallback(
    async (valuesOnly = false) => {
      if (!activeSheet) return;
      try {
        const text = await navigator.clipboard?.readText();
        if (!text) return;
        const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
        if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
        const matrix = lines.map((line) => line.split("\t"));
        const patches = buildMatrixPastePatches(activeSheet.sheetId, activeRow, activeCol, matrix, {
          valuesOnly,
        });
        if (patches.length > 0) {
          setLastPaste({
            sheetId: activeSheet.sheetId,
            startRow: activeRow,
            startCol: activeCol,
            matrix,
          });
          void commitPatches(patches);
        }
      } catch {
        setNoticeMsg("请直接使用 ⌘V 粘贴剪贴板内容");
      }
    },
    [activeSheet, activeRow, activeCol, commitPatches, setLastPaste, setNoticeMsg],
  );

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLElement>) => {
      if (editing || !activeSheet) return;
      const html = e.clipboardData?.getData("text/html") ?? "";
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const htmlMatrix = parseHtmlTableToMatrix(html);
      if (!htmlMatrix && !text) return;
      e.preventDefault();
      if (htmlMatrix) {
        const patches = buildMatrixPastePatches(
          activeSheet.sheetId,
          activeRow,
          activeCol,
          htmlMatrix,
        );
        if (patches.length > 0) {
          setLastPaste({
            sheetId: activeSheet.sheetId,
            startRow: activeRow,
            startCol: activeCol,
            matrix: htmlMatrix,
          });
          void commitPatches(patches);
        }
        return;
      }
      const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
      if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
      const matrix = lines.map((line) => line.split("\t"));
      const patches = parseTsvToPatches(activeSheet.sheetId, activeRow, activeCol, text);
      if (patches.length > 0) {
        setLastPaste({
          sheetId: activeSheet.sheetId,
          startRow: activeRow,
          startCol: activeCol,
          matrix,
        });
        void commitPatches(patches);
      }
    },
    [editing, activeSheet, activeRow, activeCol, commitPatches, setLastPaste],
  );

  const handleClearSelection = useCallback(() => {
    if (!activeData || !activeSheet || selections.length === 0) return;
    const patches: XlsxCellPatch[] = [];
    for (const range of selections) {
      for (let r = range.startRow; r <= range.endRow; r += 1) {
        for (let c = range.startCol; c <= range.endCol; c += 1) {
          if (!activeData.isMergeCoveredNonAnchor(r, c)) {
            patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "clear" });
          }
        }
      }
    }
    void commitPatches(patches);
  }, [activeData, activeSheet, selections, commitPatches]);

  const handleClearFormats = useCallback(() => {
    if (!activeData || !activeSheet || selections.length === 0) return;
    const patches: XlsxCellPatch[] = [];
    for (const range of selections) {
      for (let r = range.startRow; r <= range.endRow; r += 1) {
        for (let c = range.startCol; c <= range.endCol; c += 1) {
          patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "set_style", styleIndex: 0 });
        }
      }
    }
    if (patches.length > 0) void commitPatches(patches);
  }, [activeData, activeSheet, selections, commitPatches]);

  return {
    handleCopy,
    handlePaste,
    handlePasteFromClipboard,
    handleClearSelection,
    handleClearFormats,
  };
}
