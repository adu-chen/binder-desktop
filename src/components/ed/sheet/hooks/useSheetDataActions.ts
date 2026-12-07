import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  XlsxAffectedCell,
  XlsxCellPatch,
  XlsxSessionSnapshot,
  XlsxSheetMeta,
} from "../../../../services/xlsxService";
import {
  cellToEditText,
  colIndexToLetters0,
  exportXlsxCsv,
  formatA1Address,
  normalizeRawInputToPatch,
  readXlsxSessionRange,
  removeDuplicatesXlsxSession,
  replaceAllXlsxSession,
  sortXlsxRange,
} from "../../../../services/xlsxService";
import { syncXlsxRustSession } from "../../../../xlsxEngine";
import type { GridRange, LayoutIndex } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";
import {
  computeHiddenRowsForFilters,
  findMatchingCellsAuthoritative,
  resolveSortTarget,
} from "../../../../sheet/interaction/SheetDataOps";

export interface SheetAutoFilterSpec {
  row: number;
  startCol: number;
  endCol: number;
}

export interface UseSheetDataActionsOptions {
  path: string;
  activeSheet: XlsxSheetMeta | null;
  activeData: SheetDataModel | null;
  activeLayout: LayoutIndex | null;
  selections: GridRange[];
  activeRow: number;
  activeCol: number;
  currentSheetKey: string;
  findQuery: string;
  replaceText: string;
  findMatchIdx: number;
  autoFilterSpec: SheetAutoFilterSpec | null;
  tileRows: number;
  tileCols: number;
  dataModelsRef: MutableRefObject<Map<string, SheetDataModel>>;
  scrollPosRef: MutableRefObject<{ left: number; top: number }>;
  viewportSizeRef: MutableRefObject<{ width: number; height: number }>;
  setFindMatchIdx: (updater: (previous: number) => number) => void;
  setAutoFilterSpecsBySheet: Dispatch<
    SetStateAction<Record<string, SheetAutoFilterSpec | null>>
  >;
  setActiveFiltersBySheet: Dispatch<SetStateAction<Record<string, Map<number, Set<string>>>>>;
  setFilterPopover: (value: { col: number; x: number; y: number } | null) => void;
  applyAffectedCells: (cells: readonly XlsxAffectedCell[]) => void;
  setSnapshot: (snapshot: XlsxSessionSnapshot) => void;
  setErrorMsg: (message: string | null) => void;
  setNoticeMsg: (message: string | null) => void;
  commitPatches: (patches: XlsxCellPatch[], rollbackText?: string) => Promise<void>;
  ensureTilesLoaded: (
    sheet: XlsxSheetMeta,
    startRow: number,
    endRow: number,
    startCol: number,
    endCol: number,
  ) => Promise<void>;
  persistSheetLayout: (options: { autoFilterRef?: string | null }) => void | Promise<void>;
  selectSingleCell: (row: number, col: number) => void;
  bumpRender: () => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-342
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetSelectionQueryAndFilterState | out=SortReplaceDedupeCsvCommandsAndFeedback | does_not=limitToLoadedViewportOrBypassBackendSession
 */
/** 表格数据操作：查找/替换、排序、自动筛选、去重、CSV 导出与公式错误检查（命令调用与提示反馈）。 */
export function useSheetDataActions({
  path,
  activeSheet,
  activeData,
  activeLayout,
  selections,
  activeRow,
  activeCol,
  currentSheetKey,
  findQuery,
  replaceText,
  findMatchIdx,
  autoFilterSpec,
  tileRows,
  tileCols,
  dataModelsRef,
  scrollPosRef,
  viewportSizeRef,
  applyAffectedCells,
  setFindMatchIdx,
  setAutoFilterSpecsBySheet,
  setActiveFiltersBySheet,
  setFilterPopover,
  setSnapshot,
  setErrorMsg,
  setNoticeMsg,
  commitPatches,
  ensureTilesLoaded,
  persistSheetLayout,
  selectSingleCell,
  bumpRender,
}: UseSheetDataActionsOptions) {
  /**
   * WP-2.4b-5 · 全表查找（防跳项）：按工作表范围分块读取权威会话再匹配，
   * 命中集合与 Tile 是否加载无关，因此「上一个/下一个」不会因滚动加载而跳项。
   */
  const handleRunFind = () => {
    if (!activeSheet || !activeLayout) return;
    const sheet = activeSheet;
    void (async () => {
      try {
        const hits = await findMatchingCellsAuthoritative({
          query: findQuery,
          maxRow: Math.max(sheet.rowCount, 1),
          maxCol: Math.max(sheet.colCount, 1),
          readRange: async (startRow, endRow, startCol, endCol) => {
            const { range } = await readXlsxSessionRange({
              relPath: path,
              sheetId: sheet.sheetId,
              startRow,
              endRow,
              startCol,
              endCol,
            });
            return range.cells.map((cell) => ({
              row: cell.row,
              col: cell.col,
              text: cellToEditText(cell),
            }));
          },
        });
        if (hits.length === 0) {
          setNoticeMsg(`当前工作表未找到包含「${findQuery}」的单元格`);
          return;
        }
        const idx = findMatchIdx % hits.length;
        const hit = hits[idx]!;
        selectSingleCell(hit.row, hit.col);
        setFindMatchIdx(() => (idx + 1) % hits.length);
        setNoticeMsg(
          `已定位第 ${idx + 1} / ${hits.length} 个匹配项（${formatA1Address(hit.row, hit.col)}）`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "FIND_FAILED"}] ${err.message}` : String(e),
        );
      }
    })();
  };

  const handleReplaceCurrent = () => {
    if (!activeSheet || !activeData || !findQuery.trim()) return;
    const oldTxt = cellToEditText(activeData.getCell(activeRow, activeCol));
    const escaped = findQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const nextTxt = oldTxt.replace(new RegExp(escaped, "gi"), replaceText);
    if (nextTxt !== oldTxt) {
      void commitPatches(
        [normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, nextTxt)],
        oldTxt,
      );
    }
    handleRunFind();
  };

  const handleReplaceAll = () => {
    if (!activeSheet || !activeData || !activeLayout || !findQuery.trim()) return;
    setErrorMsg(null);
    void (async () => {
      try {
        const res = await replaceAllXlsxSession({
          relPath: path,
          sheetId: activeSheet.sheetId,
          query: findQuery,
          replacement: replaceText,
        });
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
        if (res.idempotentHit) {
          setNoticeMsg(`未找到可替换的「${findQuery}」`);
          return;
        }
        for (const model of dataModelsRef.current.values()) model.clear();
        const r0 = activeLayout.rowAtY(scrollPosRef.current.top);
        const r1 = activeLayout.rowAtY(scrollPosRef.current.top + viewportSizeRef.current.height);
        const c0 = activeLayout.colAtX(scrollPosRef.current.left);
        const c1 = activeLayout.colAtX(scrollPosRef.current.left + viewportSizeRef.current.width);
        await ensureTilesLoaded(
          activeSheet,
          Math.max(0, r0),
          Math.max(r1, r0 + tileRows - 1),
          Math.max(0, c0),
          Math.max(c1, c0 + tileCols - 1),
        );
        bumpRender();
        setNoticeMsg(
          `已完成全表替换（受影响 ${res.affectedCells.length} 格，可按 ⌘Z 一步撤销）`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "REPLACE_FAILED"}] ${err.message}` : String(e),
        );
      }
    })();
  };

  /**
   * WP-2.5C · 多键排序：`keys` 为工作表列号 + 方向（第一项为主键），
   * `hasHeaderOverride` 由「自定义排序」弹窗的表头勾选提供；排序范围仍由
   * `resolveSortTarget` 从当前选区推断（与单键按钮同一语义）。
   */
  const handleSortKeys = (
    sortKeys: Array<{ col: number; ascending: boolean }>,
    hasHeaderOverride?: boolean,
  ) => {
    if (!activeSheet || !activeData || !activeLayout || sortKeys.length === 0) return;
    const sel = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const keyCol = sortKeys[0]!.col;
    const target = resolveSortTarget(activeData, activeLayout, sel, keyCol);
    const { range } = target;
    const hasHeader = hasHeaderOverride ?? target.hasHeader;
    const dataRowCount = range.endRow - range.startRow + (hasHeader ? 0 : 1);
    if (dataRowCount <= 1) {
      setNoticeMsg("当前选区没有可排序的数据行");
      return;
    }
    // 主键越界时回退到范围首列（与单键按钮历史语义一致）；次键越界直接丢弃。
    const keys: Array<{ colOffset: number; ascending: boolean }> = [];
    sortKeys.forEach((key, index) => {
      const col =
        key.col >= range.startCol && key.col <= range.endCol
          ? key.col
          : index === 0
            ? range.startCol
            : null;
      if (col === null) return;
      keys.push({ colOffset: col - range.startCol, ascending: key.ascending });
    });
    if (keys.length === 0) {
      setNoticeMsg("所选排序键不在排序范围内");
      return;
    }
    const primaryCol = range.startCol + keys[0]!.colOffset;
    const summary =
      keys.length === 1
        ? `已按列 ${colIndexToLetters0(primaryCol)} ${keys[0]!.ascending ? "升序" : "降序"}排列`
        : `已按 ${keys.length} 个排序键排列（主键 ${colIndexToLetters0(primaryCol)}）`;
    setErrorMsg(null);
    void (async () => {
      try {
        const res = await sortXlsxRange({
          relPath: path,
          sheetId: activeSheet.sheetId,
          range,
          keys,
          hasHeader,
        });
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
        if (res.idempotentHit || res.affectedCells.length === 0) {
          setNoticeMsg("当前选区或数据表已有序，无需重排");
          return;
        }
        applyAffectedCells(res.affectedCells);
        activeData.invalidateRange(range, tileRows, tileCols);
        const r0 = activeLayout.rowAtY(scrollPosRef.current.top);
        const r1 = activeLayout.rowAtY(scrollPosRef.current.top + viewportSizeRef.current.height);
        const c0 = activeLayout.colAtX(scrollPosRef.current.left);
        const c1 = activeLayout.colAtX(scrollPosRef.current.left + viewportSizeRef.current.width);
        await ensureTilesLoaded(
          activeSheet,
          Math.max(0, r0),
          Math.max(r1, r0 + tileRows - 1),
          Math.max(0, c0),
          Math.max(c1, c0 + tileCols - 1),
        );
        bumpRender();
        setNoticeMsg(`${summary}（公式引用已随行平移，可按 ⌘Z 一步撤销）`);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "SORT_FAILED"}] ${err.message}` : String(e));
      }
    })();
  };

  const handleSort = (ascending: boolean, colOverride?: number) => {
    const keyCol = colOverride ?? activeCol;
    handleSortKeys([{ col: keyCol, ascending }]);
  };

  const applyFiltersToLayout = (nextMap: Map<number, Set<string>>, headerRow: number | null) => {
    if (currentSheetKey) {
      setActiveFiltersBySheet((previous) => ({ ...previous, [currentSheetKey]: nextMap }));
    }
    if (!activeLayout || !activeData) return;
    if (headerRow === null || nextMap.size === 0) {
      activeLayout.setHiddenRows([]);
    } else {
      const hidden = computeHiddenRowsForFilters(
        activeData,
        Math.max(activeSheet?.rowCount ?? 0, 200),
        headerRow,
        nextMap,
      );
      activeLayout.setHiddenRows(hidden);
    }
    bumpRender();
  };

  const handleToggleAutoFilter = () => {
    if (!currentSheetKey || !activeSheet) return;
    if (autoFilterSpec !== null) {
      setAutoFilterSpecsBySheet((previous) => ({ ...previous, [currentSheetKey]: null }));
      setFilterPopover(null);
      applyFiltersToLayout(new Map(), null);
      void persistSheetLayout({ autoFilterRef: null });
      setNoticeMsg("已关闭自动筛选并恢复全部行显示");
    } else {
      const scanMaxRow = Math.min(Math.max(activeSheet.rowCount - 1, 0), 10);
      const scanMaxCol = Math.max(activeSheet.colCount - 1, 0);
      let headerRow = 0;
      let startCol = 0;
      let endCol = scanMaxCol;
      if (activeData) {
        let fallbackRow: number | null = null;
        let fallbackRange: { startCol: number; endCol: number } | null = null;
        for (let r = 0; r <= scanMaxRow; r += 1) {
          const mergeAt0 = activeData.getMergeContaining(r, 0);
          const nonEmptyCols: number[] = [];
          for (let c = 0; c <= scanMaxCol; c += 1) {
            const cell = activeData.getCell(r, c);
            if (cell && cell.value.kind !== "empty") {
              nonEmptyCols.push(c);
            }
          }
          if (nonEmptyCols.length === 0) continue;
          const isMergedTitleBanner =
            Boolean(mergeAt0) &&
            mergeAt0!.endCol > mergeAt0!.startCol &&
            nonEmptyCols.every((c) => c >= mergeAt0!.startCol && c <= mergeAt0!.endCol);
          if (isMergedTitleBanner) continue;
          if (nonEmptyCols.length >= 2) {
            headerRow = r;
            startCol = nonEmptyCols[0]!;
            endCol = nonEmptyCols[nonEmptyCols.length - 1]!;
            fallbackRow = null;
            break;
          }
          if (fallbackRow === null) {
            fallbackRow = r;
            fallbackRange = {
              startCol: nonEmptyCols[0]!,
              endCol: nonEmptyCols[nonEmptyCols.length - 1]!,
            };
          }
        }
        if (fallbackRow !== null && fallbackRange) {
          headerRow = fallbackRow;
          startCol = fallbackRange.startCol;
          endCol = fallbackRange.endCol;
        }
      }
      setAutoFilterSpecsBySheet((previous) => ({
        ...previous,
        [currentSheetKey]: { row: headerRow, startCol, endCol },
      }));
      const maxRow = Math.max(activeSheet.rowCount - 1, headerRow);
      const refA1 = `${formatA1Address(headerRow, startCol)}:${formatA1Address(maxRow, endCol)}`;
      void persistSheetLayout({ autoFilterRef: refA1 });
      setNoticeMsg(
        `已在第 ${headerRow + 1} 行（${colIndexToLetters0(startCol)}:${colIndexToLetters0(endCol)}）开启自动筛选，点击表头右侧 ▾ 按钮筛选数据`,
      );
      bumpRender();
    }
  };

  const handleExportCsv = () => {
    if (!activeSheet) return;
    setErrorMsg(null);
    void (async () => {
      try {
        const res = await exportXlsxCsv(path, activeSheet.sheetId);
        const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${activeSheet.name || "sheet"}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        setNoticeMsg(
          `已导出全表「${activeSheet.name}」共 ${res.rows} 行${
            res.truncated ? "（超过 10000 行 / 128 列，已截断）" : ""
          }`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "EXPORT_FAILED"}] ${err.message}` : String(e),
        );
      }
    })();
  };

  const handleRemoveDuplicates = () => {
    if (!activeSheet || !activeData) return;
    const sel = selections[0] ?? {
      startRow: 0,
      endRow: Math.max(activeSheet.rowCount - 1, 0),
      startCol: 0,
      endCol: Math.max(activeSheet.colCount - 1, 0),
    };
    let textCells = 0;
    let numericCells = 0;
    for (let col = sel.startCol; col <= Math.min(sel.endCol, sel.startCol + 20); col += 1) {
      const kind = activeData.getCell(sel.startRow, col)?.value.kind;
      if (kind === "text") textCells += 1;
      else if (kind === "number") numericCells += 1;
    }
    const hasHeader = sel.endRow > sel.startRow && textCells >= 2 && numericCells === 0;
    setErrorMsg(null);
    void (async () => {
      try {
        const res = await removeDuplicatesXlsxSession({
          relPath: path,
          sheetId: activeSheet.sheetId,
          range: sel,
          hasHeader,
        });
        syncXlsxRustSession(path, res.mutation.session);
        setSnapshot(res.mutation.session);
        if (res.mutation.idempotentHit || res.removed === 0) {
          setNoticeMsg("所选区域未发现重复行");
          return;
        }
        for (const model of dataModelsRef.current.values()) model.clear();
        if (activeLayout) {
          const r0 = activeLayout.rowAtY(scrollPosRef.current.top);
          const r1 = activeLayout.rowAtY(
            scrollPosRef.current.top + viewportSizeRef.current.height,
          );
          const c0 = activeLayout.colAtX(scrollPosRef.current.left);
          const c1 = activeLayout.colAtX(
            scrollPosRef.current.left + viewportSizeRef.current.width,
          );
          await ensureTilesLoaded(
            activeSheet,
            Math.max(0, r0),
            Math.max(r1, r0 + tileRows - 1),
            Math.max(0, c0),
            Math.max(c1, c0 + tileCols - 1),
          );
        }
        bumpRender();
        setNoticeMsg(
          `已删除 ${res.removed} 行重复数据并上移后续行（${
            hasHeader ? "已保留首行表头" : "首行按数据参与比较"
          }，可按 ⌘Z 一步撤销）`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "DEDUPE_FAILED"}] ${err.message}` : String(e),
        );
      }
    })();
  };

  const handleCheckFormulaErrors = () => {
    if (!activeData || !activeSheet) return;
    const maxR = Math.max(activeSheet.rowCount, 50);
    const maxC = Math.max(activeSheet.colCount, 20);
    const errors: Array<{ row: number; col: number; addr: string; err: string }> = [];
    for (let r = 0; r < maxR; r += 1) {
      for (let c = 0; c < maxC; c += 1) {
        const cell = activeData.getCell(r, c);
        if (cell?.value.kind === "error") {
          errors.push({ row: r, col: c, addr: formatA1Address(r, c), err: cell.value.value });
        }
      }
    }
    if (errors.length === 0) {
      setNoticeMsg("公式错误检查通过：当前工作表未发现 #REF! / #DIV/0! / #NAME? 等错误");
    } else {
      selectSingleCell(errors[0]!.row, errors[0]!.col);
      setNoticeMsg(
        `发现 ${errors.length} 处公式错误（已定位首个 ${errors[0]!.addr}: ${errors[0]!.err}）`,
      );
    }
  };

  return {
    handleRunFind,
    handleReplaceCurrent,
    handleReplaceAll,
    handleSort,
    handleSortKeys,
    applyFiltersToLayout,
    handleToggleAutoFilter,
    handleExportCsv,
    handleRemoveDuplicates,
    handleCheckFormulaErrors,
  };
}
