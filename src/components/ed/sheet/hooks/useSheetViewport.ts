import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { XlsxSessionSnapshot, XlsxSheetMeta } from "../../../../services/xlsxService";
import { cellToEditText, readXlsxSessionRange } from "../../../../services/xlsxService";
import { sheetNavStore, type SheetThumbItem } from "../../../../store/sheetNavStore";
import type { LayoutIndex } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";

export interface UseSheetViewportOptions {
  path: string;
  visible?: boolean;
  sheets: XlsxSheetMeta[];
  activeSheet: XlsxSheetMeta | null;
  activeLayout: LayoutIndex | null;
  loading: boolean;
  snapshot: XlsxSessionSnapshot | null;
  renderTick: number;
  reloadToken: number;
  tileRows: number;
  tileCols: number;
  dataModelsRef: MutableRefObject<Map<string, SheetDataModel>>;
  scrollContainerRef: MutableRefObject<HTMLDivElement | null>;
  scrollPosRef: MutableRefObject<{ left: number; top: number }>;
  viewportSizeRef: MutableRefObject<{ width: number; height: number }>;
  getOrCreateDataModel: (sheet: XlsxSheetMeta) => SheetDataModel;
  /** 重数据变更后的整树重渲染信号（仅 Tile 拉回新格、视口尺寸变化等低频时机调用）。 */
  bumpRender: () => void;
  /**
   * 纯绘制信号（WP-2.2）：滚动时直接调度 Canvas 重绘，不再推进 `renderTick`，
   * 避免每一次 `scroll` 事件都让整棵 `SheetEditor` React 树重渲染。
   */
  requestPaint: () => void;
  setActiveSheetId: (sheetId: string) => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-343
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=ActiveSheetAndScrollViewport | out=TileLoadQueueScrollPositionAndSheetThumbnails | does_not=mutateBackendSessionOrReadRangesBeyondRequestedTiles
 */
/** 表格视口：tile 按需加载队列、滚动虚拟视口计算、后台 Sheet 缩略图预取与侧栏缩览发布。 */
export function useSheetViewport({
  path,
  visible = true,
  sheets,
  activeSheet,
  activeLayout,
  loading,
  snapshot,
  renderTick,
  reloadToken,
  tileRows,
  tileCols,
  dataModelsRef,
  scrollContainerRef,
  scrollPosRef,
  viewportSizeRef,
  getOrCreateDataModel,
  bumpRender,
  requestPaint,
  setActiveSheetId,
}: UseSheetViewportOptions) {
  const [thumbPrefetchTick, setThumbPrefetchTick] = useState(0);
  const thumbPreviewRef = useRef<Map<string, string[][]>>(new Map());

  // 工作簿路径或强制重载变化时清空缩略图预取缓存。
  useEffect(() => {
    thumbPreviewRef.current.clear();
  }, [path, reloadToken]);

  const ensureTilesLoaded = useCallback(
    async (
      sheet: XlsxSheetMeta,
      startRow: number,
      endRow: number,
      startCol: number,
      endCol: number,
    ) => {
      const model = getOrCreateDataModel(sheet);
      const tr0 = Math.floor(Math.max(0, startRow) / tileRows);
      const tr1 = Math.floor(Math.max(0, endRow) / tileRows);
      const tc0 = Math.floor(Math.max(0, startCol) / tileCols);
      const tc1 = Math.floor(Math.max(0, endCol) / tileCols);
      const tasks: Promise<void>[] = [];
      for (let tr = tr0; tr <= tr1; tr += 1) {
        for (let tc = tc0; tc <= tc1; tc += 1) {
          if (model.isTileLoaded(tr, tc)) continue;
          model.markTileLoaded(tr, tc);
          tasks.push(
            readXlsxSessionRange({
              relPath: path,
              sheetId: sheet.sheetId,
              startRow: tr * tileRows,
              endRow: (tr + 1) * tileRows - 1,
              startCol: tc * tileCols,
              endCol: (tc + 1) * tileCols - 1,
            }).then(({ range }) => {
              model.mergeRangeResult(range.cells);
            }),
          );
        }
      }
      if (tasks.length > 0) {
        await Promise.all(tasks);
        bumpRender();
      }
    },
    [path, getOrCreateDataModel, bumpRender, tileRows, tileCols],
  );

  // 视口尺寸监听（依赖 loading，避免首次 loading=true 时 ref 为空导致 ResizeObserver 永远未挂上）
  useEffect(() => {
    if (loading) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const syncSize = () => {
      const nextW = el.clientWidth;
      const nextH = el.clientHeight;
      if (nextW > 0 && nextH > 0) {
        viewportSizeRef.current = { width: nextW, height: nextH };
        bumpRender();
      }
    };
    syncSize();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading, bumpRender, scrollContainerRef, viewportSizeRef]);

  // 后台轻量预取未打开 Sheet 的前 7×5 单元格用于侧栏缩略图（不拉全量 Tile，不阻塞主表渲染）
  useEffect(() => {
    if (loading || !snapshot || sheets.length <= 1) return;
    let alive = true;
    const targets = sheets.slice(0, 20).filter((sheet) => {
      const model = dataModelsRef.current.get(sheet.sheetId);
      if (model?.isTileLoaded(0, 0)) return false;
      return !thumbPreviewRef.current.has(sheet.sheetId);
    });
    if (targets.length === 0) return;

    void (async () => {
      let updated = false;
      for (const sheet of targets) {
        if (!alive) return;
        try {
          const maxR = Math.min(6, Math.max(0, (sheet.rowCount || 7) - 1));
          const maxC = Math.min(4, Math.max(0, (sheet.colCount || 5) - 1));
          const { range } = await readXlsxSessionRange({
            relPath: path,
            sheetId: sheet.sheetId,
            startRow: 0,
            endRow: maxR,
            startCol: 0,
            endCol: maxC,
          });
          if (!alive) return;
          const cellMap = new Map<string, string>();
          for (const cell of range.cells) {
            const text = cellToEditText(cell).trim().slice(0, 14);
            if (text) cellMap.set(`${cell.row}:${cell.col}`, text);
          }
          const rows: string[][] = [];
          const rowLimit = Math.min(7, Math.max(1, sheet.rowCount || 7));
          const colLimit = Math.min(5, Math.max(1, sheet.colCount || 5));
          for (let r = 0; r < rowLimit; r += 1) {
            const rowCells: string[] = [];
            let hasAny = false;
            for (let c = 0; c < colLimit; c += 1) {
              const text = cellMap.get(`${r}:${c}`) ?? "";
              if (text) hasAny = true;
              rowCells.push(text);
            }
            if (hasAny || r < 4) rows.push(rowCells);
          }
          thumbPreviewRef.current.set(sheet.sheetId, rows);
          updated = true;
        } catch {
          // 单表预取失败不影响主界面，标记空数组避免重复请求。
          thumbPreviewRef.current.set(sheet.sheetId, []);
        }
      }
      if (alive && updated) setThumbPrefetchTick((n) => n + 1);
    })();

    return () => {
      alive = false;
    };
  }, [loading, snapshot, path, sheets, dataModelsRef, thumbPreviewRef]);

  // 发布各 Sheet 迷你表格缩略图数据到左侧栏「缩览」面板（仅当前可见 Tab 发布，避免隐藏保活 Tab 抢占）
  useEffect(() => {
    if (!visible) return;
    if (loading || !snapshot || sheets.length === 0) {
      sheetNavStore.clear(path);
      return;
    }
    const items: SheetThumbItem[] = sheets.map((sheet) => {
      const model = dataModelsRef.current.get(sheet.sheetId);
      let previewRows: string[][];
      if (model?.isTileLoaded(0, 0)) {
        previewRows = [];
        const maxR = Math.min(7, Math.max(1, sheet.rowCount || 7));
        const maxC = Math.min(5, Math.max(1, sheet.colCount || 5));
        for (let r = 0; r < maxR; r += 1) {
          const rowCells: string[] = [];
          let hasAny = false;
          for (let c = 0; c < maxC; c += 1) {
            const cell = model.getCell(r, c);
            const text = cell ? cellToEditText(cell).trim().slice(0, 14) : "";
            if (text) hasAny = true;
            rowCells.push(text);
          }
          if (hasAny || r < 4) previewRows.push(rowCells);
        }
        thumbPreviewRef.current.set(sheet.sheetId, previewRows);
      } else {
        previewRows = thumbPreviewRef.current.get(sheet.sheetId) ?? [];
      }
      return {
        id: sheet.sheetId,
        name: sheet.name,
        rowCount: sheet.rowCount,
        colCount: sheet.colCount,
        previewRows,
      };
    });
    sheetNavStore.set({
      path,
      sheets: items,
      activeSheetId: activeSheet?.sheetId ?? sheets[0]?.sheetId ?? "",
      onSelectSheet: (sheetId) => {
        setActiveSheetId(sheetId);
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
          scrollContainerRef.current.scrollLeft = 0;
          scrollPosRef.current = { left: 0, top: 0 };
        }
      },
    });
  }, [
    visible,
    loading,
    snapshot,
    path,
    sheets,
    activeSheet?.sheetId,
    renderTick,
    thumbPrefetchTick,
    dataModelsRef,
    thumbPreviewRef,
    setActiveSheetId,
    scrollContainerRef,
    scrollPosRef,
  ]);

  useEffect(
    () => () => {
      sheetNavStore.clear(path);
    },
    [path],
  );

  // WP-2.2：滚动事件只做三件事——同步滚动位 ref、按新视口补拉未加载 Tile、调度一次 rAF 重绘。
  // 严禁在此调用 bumpRender()（setRenderTick）：那会让每个 scroll 事件都触发整树 React 重渲染，
  // 是万行大表滚动掉帧的根因。新 Tile 拉回（数据变化）与视口尺寸变化仍走 bumpRender 各一次。
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || !activeLayout || !activeSheet) return;
    scrollPosRef.current = { left: el.scrollLeft, top: el.scrollTop };
    const [r0, r1] = activeLayout.visibleRowRange(el.scrollTop, viewportSizeRef.current.height);
    const [c0, c1] = activeLayout.visibleColRange(el.scrollLeft, viewportSizeRef.current.width);
    // 触底/触右时按 +100 行 / +20 列平滑扩容；扩容改变 totalHeight/totalWidth，必须触发一次整树重渲染。
    if (
      (r1 >= activeLayout.rowCount - 1 || c1 >= activeLayout.colCount - 1) &&
      activeLayout.ensureCapacity(r1 + 2, c1 + 2)
    ) {
      bumpRender();
    }
    void ensureTilesLoaded(activeSheet, r0, r1, c0, c1);
    requestPaint();
  }, [
    activeLayout,
    activeSheet,
    ensureTilesLoaded,
    requestPaint,
    scrollContainerRef,
    scrollPosRef,
    viewportSizeRef,
    bumpRender,
  ]);

  return { ensureTilesLoaded, handleScroll, thumbPrefetchTick };
}
