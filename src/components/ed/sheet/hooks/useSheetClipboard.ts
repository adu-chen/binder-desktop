import { useCallback, useRef, type ClipboardEvent } from "react";
import type { XlsxCellPatch, XlsxSheetMeta, XlsxStyleDef } from "../../../../services/xlsxService";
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
  /** 工作簿样式表：`text/html` 复制时打内联 CSS，粘到 DOCX 保真。 */
  styles?: readonly XlsxStyleDef[];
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
  styles,
  selections,
  activeRow,
  activeCol,
  editing,
  commitPatches,
  setClipboardRange,
  setLastPaste,
  setNoticeMsg,
}: UseSheetClipboardOptions) {
  // WP-2.4a：应用内复制来源（源选区 + 源 TSV），粘贴时据此做公式相对引用位移；
  // 仅当粘贴的纯文本与源 TSV 完全一致才视为应用内来源，避免误位移外部剪贴板内容。
  const copyOriginRef = useRef<{
    sheetId: string;
    startRow: number;
    startCol: number;
    tsv: string;
  } | null>(null);

  const handleCopy = useCallback(
    (cut = false) => {
      if (!activeData || !activeSheet || !selections[0]) return;
      const range = selections[0];
      const tsv = serializeSelectionToTsv(activeData, range);
      const html = serializeSelectionToHtml(activeData, range, styles);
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
      // 剪切是「移动」语义，公式不位移；仅普通复制登记来源。
      copyOriginRef.current = cut
        ? null
        : {
            sheetId: activeSheet.sheetId,
            startRow: range.startRow,
            startCol: range.startCol,
            tsv,
          };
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
    [activeData, activeSheet, styles, selections, commitPatches, setClipboardRange],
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
        const source = copyOriginRef.current;
        const origin =
          source && source.sheetId === activeSheet.sheetId && source.tsv === text
            ? { row: source.startRow, col: source.startCol }
            : undefined;
        const patches = buildMatrixPastePatches(activeSheet.sheetId, activeRow, activeCol, matrix, {
          valuesOnly,
          origin,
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
      const source = copyOriginRef.current;
      const origin =
        source && source.sheetId === activeSheet.sheetId && source.tsv === text
          ? { row: source.startRow, col: source.startCol }
          : undefined;
      if (htmlMatrix) {
        const patches = buildMatrixPastePatches(
          activeSheet.sheetId,
          activeRow,
          activeCol,
          htmlMatrix,
          { origin },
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
      const tsvPatches = parseTsvToPatches(activeSheet.sheetId, activeRow, activeCol, text);
      // TSV 路径需要公式位移时改走矩阵补丁构造（parseTsvToPatches 不做相对引用偏移）。
      const patches =
        origin && (origin.row !== activeRow || origin.col !== activeCol)
          ? buildMatrixPastePatches(activeSheet.sheetId, activeRow, activeCol, matrix, { origin })
          : tsvPatches;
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
