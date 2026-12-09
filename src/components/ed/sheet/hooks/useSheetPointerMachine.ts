import {
  useCallback,
  useRef,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { formatA1Address } from "../../../../services/xlsxService";
import type {
  XlsxCellPatch,
  XlsxChartDef,
  XlsxConditionalFormatDef,
  XlsxPageSetup,
  XlsxSheetMeta,
  XlsxStyleDef,
  XlsxStylePatch,
} from "../../../../services/xlsxService";
import type { GridRange, LayoutIndex } from "../../../../sheet/model/LayoutIndex";
import type { SheetDataModel } from "../../../../sheet/model/TileCache";
import type { GridContextMenuKind } from "../overlays/GridContextMenu";
import {
  computeAutoScrollDelta,
  formatSheetQualifier,
  insertFormulaReference,
} from "../../../../sheet/interaction/SheetInteractionUtils";

/**
 * WP-2.4a-2 · 表格指针状态机（从 SheetEditor 抽离的拖选 / 填充柄 / 行高列宽拖拽 / 右键）。
 *
 * 状态机语义与抽离前逐行一致：`dragRef` 仅在 Hook 内部持有，组件只消费四个入口回调；
 * 命中测试全部基于 `LayoutIndex` 的缩放后几何（`hitCell` / `rangeScreenRect`），
 * 因此缩放态与 1:1 像素态共用同一套坐标换算。
 */

export type DragMode =
  | null
  | { kind: "select"; anchorRow: number; anchorCol: number }
  | {
      kind: "point_ref";
      anchorRow: number;
      anchorCol: number;
      baseText: string;
      caret: number;
      qualifier: string;
    }
  | { kind: "fill"; source: GridRange }
  | { kind: "col_resize"; col: number; startX: number; origWidth: number }
  | { kind: "row_resize"; row: number; startY: number; origHeight: number };

/** 自动筛选表头规格（与工作表元数据同源）。 */
export interface PointerAutoFilterSpec {
  row: number;
  startCol: number;
  endCol: number;
}

/** AI Diff 悬停气泡锚点（与 `ProposalCellBadge` 结构一致，避免反向依赖组件）。 */
export interface PointerHoveredDiff {
  x: number;
  y: number;
  address: string;
  badge: { planId: string; before: string; after: string; summary: string };
}

export interface UseSheetPointerMachineOptions {
  activeLayout: LayoutIndex | null;
  activeData: SheetDataModel | null;
  activeSheet: XlsxSheetMeta | null;
  readOnly: boolean;
  /** 滚动容器（命中测试/滚动条轨道忽略）。 */
  scrollContainerRef: MutableRefObject<HTMLDivElement | null>;
  /** 常驻可编辑 textarea 代理（单击后移交焦点）。 */
  gridInputRef: MutableRefObject<HTMLTextAreaElement | null>;
  /** AI 待裁决徽标映射（`cellKey(row, col)` 为键）。 */
  proposalBadges: ReadonlyMap<string, { planId: string; before: string; after: string; summary: string }>;
  hoveredDiff: PointerHoveredDiff | null;
  fillPreview: GridRange | null;
  formatPainterStyle: XlsxStyleDef | null;
  /** WP-2.5B：双击锁定后连续刷格式，应用后不自动退出格式刷。 */
  formatPainterLocked: boolean;
  cellKey: (row: number, col: number) => string;
  buildFillHandlePatches: (
    sheetId: string,
    data: SheetDataModel,
    source: GridRange,
    target: GridRange,
  ) => XlsxCellPatch[];
  /** WP-2.5B：多选区格式刷在同一次批量样式事务内平铺。 */
  handleApplyStyleBatch: (
    targets: Array<{ range: GridRange; patch: XlsxStylePatch }>,
  ) => Promise<void> | void;
  showHeaders: boolean;
  selections: GridRange[];
  activeRow: number;
  activeCol: number;
  editing: boolean;
  draftText: string;
  /** 进入编辑态时捕获的编辑目标（跨表 Point Mode 下仍指向原表原格）。 */
  editTarget: { sheetId: string; row: number; col: number } | null;
  /** 公式编辑框光标位（引用插入位置）。 */
  formulaCaret: number;
  setFormulaCaret: (caret: number) => void;
  autoFilterSpec: PointerAutoFilterSpec | null;
  scrollPosRef: MutableRefObject<{ left: number; top: number }>;
  viewportSizeRef: MutableRefObject<{ width: number; height: number }>;
  getLocalCoords: (event: ReactMouseEvent<HTMLDivElement>) => { sx: number; sy: number };
  isHitFillHandle: (sx: number, sy: number) => boolean;
  selectSingleCell: (row: number, col: number) => void;
  setSelections: (ranges: GridRange[]) => void;
  setActiveRow: (row: number) => void;
  setActiveCol: (col: number) => void;
  setContextMenu: (menu: { x: number; y: number; kind: GridContextMenuKind } | null) => void;
  setCursorStyle: (style: string) => void;
  setFillPreview: (range: GridRange | null) => void;
  setResizeGuideX: (value: number | null) => void;
  setResizeGuideY: (value: number | null) => void;
  setHoveredDiff: (value: PointerHoveredDiff | null) => void;
  setFilterPopover: (value: { col: number; x: number; y: number } | null) => void;
  setSelectedChartId: (id: string | null) => void;
  setDraftText: Dispatch<SetStateAction<string>>;
  setFormatPainterStyle: (style: XlsxStyleDef | null) => void;
  persistSheetLayout: (opts: {
    colWidths?: Record<string, number>;
    rowHeights?: Record<string, number>;
    freezeRow?: number;
    freezeCol?: number;
    hiddenRows?: number[];
    hiddenCols?: number[];
    tabColor?: string | null;
    autoFilterRef?: string | null;
    dataValidations?: Array<{ sqref: string; options: string[] }>;
    conditionalFormats?: XlsxConditionalFormatDef[];
    charts?: XlsxChartDef[];
    pageSetup?: XlsxPageSetup;
  }) => Promise<void>;
  commitPatches: (patches: XlsxCellPatch[], rollbackText?: string) => Promise<void>;
  commitInlineEdit: (move?: "down" | "right" | "left" | "none", overrideVal?: string) => void;
  bumpRender: () => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-007-RB-ED-ED-EDIT-404
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=NoInput | out=SheetPointerMachine | does_not=own_db_truth
 */
export function useSheetPointerMachine({
  activeLayout,
  activeData,
  activeSheet,
  readOnly,
  scrollContainerRef,
  gridInputRef,
  proposalBadges,
  hoveredDiff,
  fillPreview,
  formatPainterStyle,
  formatPainterLocked,
  cellKey,
  buildFillHandlePatches,
  handleApplyStyleBatch,
  showHeaders,
  selections,
  activeRow,
  activeCol,
  editing,
  draftText,
  editTarget,
  formulaCaret,
  setFormulaCaret,
  autoFilterSpec,
  scrollPosRef,
  getLocalCoords,
  isHitFillHandle,
  selectSingleCell,
  setSelections,
  setActiveRow,
  setActiveCol,
  setContextMenu,
  setCursorStyle,
  setFillPreview,
  setResizeGuideX,
  setResizeGuideY,
  setHoveredDiff,
  setFilterPopover,
  setSelectedChartId,
  setDraftText,
  setFormatPainterStyle,
  persistSheetLayout,
  commitPatches,
  commitInlineEdit,
  bumpRender,
}: UseSheetPointerMachineOptions) {
  const dragRef = useRef<DragMode>(null);
  // WP-2.4b · 拖拽边缘自动滚动：rAF 循环按边缘增量滚动并对同一指针事件续算选区。
  const autoScrollRef = useRef<{ raf: number; last: ReactMouseEvent<HTMLDivElement> | null }>({
    raf: 0,
    last: null,
  });

  const stopAutoScroll = () => {
    if (autoScrollRef.current.raf) {
      cancelAnimationFrame(autoScrollRef.current.raf);
      autoScrollRef.current.raf = 0;
    }
    autoScrollRef.current.last = null;
  };

  const startAutoScroll = (event: ReactMouseEvent<HTMLDivElement>) => {
    autoScrollRef.current.last = event;
    if (autoScrollRef.current.raf) return;
    const tick = () => {
      const last = autoScrollRef.current.last;
      const container = scrollContainerRef.current;
      if (!last || !container) {
        autoScrollRef.current.raf = 0;
        return;
      }
      const rect = container.getBoundingClientRect();
      const width = rect.width || container.clientWidth;
      const height = rect.height || container.clientHeight;
      const { dx, dy } = computeAutoScrollDelta(
        { x: last.clientX - rect.left, y: last.clientY - rect.top },
        { width, height },
      );
      if (dx === 0 && dy === 0) {
        autoScrollRef.current.raf = 0;
        return;
      }
      container.scrollLeft += dx;
      container.scrollTop += dy;
      scrollPosRef.current = { left: container.scrollLeft, top: container.scrollTop };
      handlePointerMove(last);
      autoScrollRef.current.raf = requestAnimationFrame(tick);
    };
    autoScrollRef.current.raf = requestAnimationFrame(tick);
  };

  const handlePointerDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !activeLayout || !activeData) return;
    setContextMenu(null);
    const { sx, sy } = getLocalCoords(e);
    // 忽略原生滚动条轨道上的点击，防止拖动滚动条误触发单元格框选
    const sc = scrollContainerRef.current;
    if (sc && (sx >= sc.clientWidth || sy >= sc.clientHeight)) return;
    // S4 + WP-2.4b-5 · 编辑公式时的 Point Mode：按下先插单格引用，继续拖拽升级为 A1:B3 矩形引用
    // （Excel 语义：引用插在光标位；跨表点选自动补「表名!」前缀）。
    if (editing && draftText.startsWith("=")) {
      const hitRef = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
      if (hitRef) {
        const editCell =
          editTarget ??
          (activeSheet ? { sheetId: activeSheet.sheetId, row: activeRow, col: activeCol } : null);
        const sameEditCell =
          editCell !== null &&
          editCell.sheetId === activeSheet?.sheetId &&
          hitRef.row === editCell.row &&
          hitRef.col === editCell.col;
        if (!sameEditCell) {
          e.preventDefault();
          const anchor = activeData.resolveAnchor(hitRef.row, hitRef.col);
          const qualifier =
            activeSheet && editCell && editCell.sheetId !== activeSheet.sheetId
              ? formatSheetQualifier(activeSheet.name)
              : "";
          const inserted = insertFormulaReference(
            draftText,
            `${qualifier}${formatA1Address(anchor.row, anchor.col)}`,
            formulaCaret,
          );
          setDraftText(inserted.text);
          setFormulaCaret(inserted.caret);
          setSelections([
            { startRow: anchor.row, startCol: anchor.col, endRow: anchor.row, endCol: anchor.col },
          ]);
          dragRef.current = {
            kind: "point_ref",
            anchorRow: anchor.row,
            anchorCol: anchor.col,
            baseText: draftText,
            caret: formulaCaret,
            qualifier,
          };
          return;
        }
      }
    }
    if (editing) commitInlineEdit("none");

    const headerW = showHeaders ? activeLayout.headerWidth : 0;
    const headerH = showHeaders ? activeLayout.headerHeight : 0;

    // 1. 列宽缩放手柄（只读态禁用）
    if (showHeaders) {
      if (!readOnly) {
        const colHandle = activeLayout.hitColResizeHandle(sx, sy, scrollPosRef.current.left);
        if (colHandle !== null) {
          e.preventDefault();
          dragRef.current = {
            kind: "col_resize",
            col: colHandle,
            startX: e.clientX,
            origWidth: activeLayout.getRawColWidth(colHandle),
          };
          setResizeGuideX(sx);
          return;
        }
        // 2. 行高缩放手柄
        const rowHandle = activeLayout.hitRowResizeHandle(sx, sy, scrollPosRef.current.top);
        if (rowHandle !== null) {
          e.preventDefault();
          dragRef.current = {
            kind: "row_resize",
            row: rowHandle,
            startY: e.clientY,
            origHeight: activeLayout.getRawRowHeight(rowHandle),
          };
          setResizeGuideY(sy);
          return;
        }
      }
      // 3. 左上角全选
      if (sx < headerW && sy < headerH) {
        setSelections([
          {
            startRow: 0,
            startCol: 0,
            endRow: activeLayout.rowCount - 1,
            endCol: activeLayout.colCount - 1,
          },
        ]);
        return;
      }
      // 4. 点击列标选整列
      if (sy < headerH && sx >= headerW) {
        const hit = activeLayout.hitCell(sx, headerH + 2, scrollPosRef.current.left, scrollPosRef.current.top);
        if (hit) {
          setActiveRow(0);
          setActiveCol(hit.col);
          setSelections([
            { startRow: 0, startCol: hit.col, endRow: activeLayout.rowCount - 1, endCol: hit.col },
          ]);
        }
        return;
      }
      // 5. 点击行号选整行
      if (sx < headerW && sy >= headerH) {
        const hit = activeLayout.hitCell(headerW + 2, sy, scrollPosRef.current.left, scrollPosRef.current.top);
        if (hit) {
          setActiveRow(hit.row);
          setActiveCol(0);
          setSelections([
            { startRow: hit.row, startCol: 0, endRow: hit.row, endCol: activeLayout.colCount - 1 },
          ]);
        }
        return;
      }
    }

    // 6. 填充柄（+）拖拽（只读态禁用）
    if (!readOnly && selections[0] && isHitFillHandle(sx, sy)) {
      e.preventDefault();
      dragRef.current = { kind: "fill", source: selections[0] };
      setFillPreview(selections[0]);
      return;
    }

    // 7. 普通单元格点击 / 拖选（点击网格取消图表选中；若命中自动筛选下拉按钮则弹出筛选浮层）
    setSelectedChartId(null);
    const hit = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
    if (!hit) return;
    if (
      !readOnly &&
      autoFilterSpec !== null &&
      hit.row === autoFilterSpec.row &&
      hit.col >= autoFilterSpec.startCol &&
      hit.col <= autoFilterSpec.endCol
    ) {
      const cellRect = activeLayout.cellScreenRect(
        hit.row,
        hit.col,
        scrollPosRef.current.left,
        scrollPosRef.current.top,
      );
      if (sx >= cellRect.x + cellRect.width - 20) {
        e.preventDefault();
        const containerRect = scrollContainerRef.current?.getBoundingClientRect();
        setFilterPopover({
          col: hit.col,
          x: (containerRect?.left ?? 0) + cellRect.x,
          y: (containerRect?.top ?? 0) + cellRect.y + cellRect.height + 2,
        });
        return;
      }
    }
    const anchor = activeData.resolveAnchor(hit.row, hit.col);
    // 可写态立即将焦点交给常驻可编辑 <textarea> 代理；只读态聚焦滚动网格以便键盘导航与 ⌘C 复制
    e.preventDefault();
    if (readOnly) {
      scrollContainerRef.current?.focus({ preventScroll: true });
    } else {
      gridInputRef.current?.focus({ preventScroll: true });
    }

    if (e.shiftKey && selections[0]) {
      const range = activeData.expandRangeForMerges({
        startRow: Math.min(activeRow, anchor.row),
        startCol: Math.min(activeCol, anchor.col),
        endRow: Math.max(activeRow, anchor.row),
        endCol: Math.max(activeCol, anchor.col),
      });
      setSelections([range, ...selections.slice(1)]);
    } else if (e.metaKey || e.ctrlKey) {
      const range = activeData.expandRangeForMerges({
        startRow: anchor.row,
        startCol: anchor.col,
        endRow: anchor.row,
        endCol: anchor.col,
      });
      setActiveRow(anchor.row);
      setActiveCol(anchor.col);
      setSelections([range, ...selections]);
    } else {
      const range = activeData.expandRangeForMerges({
        startRow: anchor.row,
        startCol: anchor.col,
        endRow: anchor.row,
        endCol: anchor.col,
      });
      setActiveRow(anchor.row);
      setActiveCol(anchor.col);
      setSelections([range]);
      dragRef.current = { kind: "select", anchorRow: anchor.row, anchorCol: anchor.col };
    }
  };

  const handlePointerMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!activeLayout || !activeData) return;
    const { sx, sy } = getLocalCoords(e);
    const drag = dragRef.current;

    if (!drag) {
      if (showHeaders && activeLayout.hitColResizeHandle(sx, sy, scrollPosRef.current.left) !== null) {
        setCursorStyle("col-resize");
      } else if (showHeaders && activeLayout.hitRowResizeHandle(sx, sy, scrollPosRef.current.top) !== null) {
        setCursorStyle("row-resize");
      } else if (isHitFillHandle(sx, sy)) {
        setCursorStyle("crosshair");
      } else {
        setCursorStyle("cell");
      }
      if (proposalBadges.size > 0) {
        const hit = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
        const badge = hit ? proposalBadges.get(cellKey(hit.row, hit.col)) : undefined;
        if (hit && badge) {
          setHoveredDiff({ x: sx + 14, y: Math.max(8, sy - 58), address: formatA1Address(hit.row, hit.col), badge });
        } else if (hoveredDiff) {
          setHoveredDiff(null);
        }
      } else if (hoveredDiff) {
        setHoveredDiff(null);
      }
      return;
    }

    if (drag.kind === "col_resize") {
      setResizeGuideX(sx);
      return;
    }
    if (drag.kind === "row_resize") {
      setResizeGuideY(sy);
      return;
    }

    const hit = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
    if (!hit) return;

    if (drag.kind === "point_ref") {
      const range = activeData.expandRangeForMerges({
        startRow: Math.min(drag.anchorRow, hit.row),
        startCol: Math.min(drag.anchorCol, hit.col),
        endRow: Math.max(drag.anchorRow, hit.row),
        endCol: Math.max(drag.anchorCol, hit.col),
      });
      const startRef = `${drag.qualifier}${formatA1Address(range.startRow, range.startCol)}`;
      const endRef = `${drag.qualifier}${formatA1Address(range.endRow, range.endCol)}`;
      const refText =
        range.startRow === range.endRow && range.startCol === range.endCol
          ? startRef
          : `${startRef}:${endRef}`;
      const inserted = insertFormulaReference(drag.baseText, refText, drag.caret);
      setDraftText(inserted.text);
      setFormulaCaret(inserted.caret);
      setSelections([range]);
    } else if (drag.kind === "select") {
      const range = activeData.expandRangeForMerges({
        startRow: Math.min(drag.anchorRow, hit.row),
        startCol: Math.min(drag.anchorCol, hit.col),
        endRow: Math.max(drag.anchorRow, hit.row),
        endCol: Math.max(drag.anchorCol, hit.col),
      });
      setSelections([range]);
    } else if (drag.kind === "fill") {
      const src = drag.source;
      const dVert = Math.max(hit.row - src.endRow, src.startRow - hit.row, 0);
      const dHorz = Math.max(hit.col - src.endCol, src.startCol - hit.col, 0);
      if (dVert >= dHorz) {
        setFillPreview({
          startRow: Math.min(src.startRow, hit.row),
          endRow: Math.max(src.endRow, hit.row),
          startCol: src.startCol,
          endCol: src.endCol,
        });
      } else {
        setFillPreview({
          startRow: src.startRow,
          endRow: src.endRow,
          startCol: Math.min(src.startCol, hit.col),
          endCol: Math.max(src.endCol, hit.col),
        });
      }
    }

    // 拖拽中靠近/离开视口边缘时启停自动滚动。
    if (dragRef.current) {
      const container = scrollContainerRef.current;
      const rect = container?.getBoundingClientRect();
      const width = rect?.width || container?.clientWidth || 0;
      const height = rect?.height || container?.clientHeight || 0;
      const { dx, dy } = computeAutoScrollDelta(
        { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) },
        { width, height },
      );
      if (dx !== 0 || dy !== 0) startAutoScroll(e);
      else stopAutoScroll();
    }
  };

  const handlePointerUp = (e: ReactMouseEvent<HTMLDivElement>) => {
    stopAutoScroll();
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || !activeLayout || !activeData || !activeSheet) return;

    if (drag.kind === "col_resize") {
      const delta = (e.clientX - drag.startX) / activeLayout.zoom;
      activeLayout.setColWidth(drag.col, drag.origWidth + delta);
      const nextPx = activeLayout.getColWidth(drag.col);
      setResizeGuideX(null);
      bumpRender();
      const excelWidth = Number(Math.max(4, (nextPx - 8) / 7.5).toFixed(2));
      void persistSheetLayout({ colWidths: { [String(drag.col)]: excelWidth } });
    } else if (drag.kind === "row_resize") {
      const delta = (e.clientY - drag.startY) / activeLayout.zoom;
      activeLayout.setRowHeight(drag.row, drag.origHeight + delta);
      const nextPx = activeLayout.getRowHeight(drag.row);
      setResizeGuideY(null);
      bumpRender();
      const ptHeight = Number(Math.max(12, nextPx * 0.75).toFixed(2));
      void persistSheetLayout({ rowHeights: { [String(drag.row)]: ptHeight } });
    } else if (drag.kind === "fill" && fillPreview) {
      const target = fillPreview;
      setFillPreview(null);
      const patches = buildFillHandlePatches(activeSheet.sheetId, activeData, drag.source, target);
      setSelections([target]);
      if (patches.length > 0) void commitPatches(patches);
    } else if (drag.kind === "select" && formatPainterStyle && selections.length > 0) {
      // WP-2.5B：格式刷补全 7 个字段（四边线型 / 线色 / 缩进 / 文字旋转），
      // 多选区在同一批量样式事务内平铺；双击锁定后连续生效，Esc 取消。
      const src = formatPainterStyle;
      if (!formatPainterLocked) setFormatPainterStyle(null);
      const patch: XlsxStylePatch = {
        fontFamily: src.fontFamily ?? null,
        fontSize: src.fontSize ?? null,
        bold: Boolean(src.bold),
        italic: Boolean(src.italic),
        underline: Boolean(src.underline),
        strike: Boolean(src.strike),
        textColor: src.textColor ?? null,
        bgColor: src.bgColor ?? null,
        borderTop: Boolean(src.borderTop),
        borderRight: Boolean(src.borderRight),
        borderBottom: Boolean(src.borderBottom),
        borderLeft: Boolean(src.borderLeft),
        borderTopStyle: src.borderTopStyle ?? null,
        borderRightStyle: src.borderRightStyle ?? null,
        borderBottomStyle: src.borderBottomStyle ?? null,
        borderLeftStyle: src.borderLeftStyle ?? null,
        borderColor: src.borderColor ?? null,
        hAlign: src.hAlign ?? null,
        vAlign: src.vAlign ?? null,
        wrapText: Boolean(src.wrapText),
        indent: src.indent ?? null,
        textRotation: src.textRotation ?? null,
        numFmt: src.numFmt ?? null,
        numFmtId: src.numFmtId ?? null,
      };
      void handleApplyStyleBatch(selections.map((range) => ({ range, patch })));
    }
  };

  // WP-2.4a：右键必须先选中目标（行号→整行、列标→整列、单元格→该格；已在选区内则保留原选区），
  // 再弹出上下文菜单，避免菜单命令作用于旧选区。
  const handleGridContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (!activeLayout) {
        setContextMenu({ x: e.clientX, y: e.clientY, kind: "cell" });
        return;
      }
      const { sx, sy } = getLocalCoords(e);
      const headerW = showHeaders ? activeLayout.headerWidth : 0;
      const headerH = showHeaders ? activeLayout.headerHeight : 0;
      const scrollLeft = scrollPosRef.current.left;
      const scrollTop = scrollPosRef.current.top;
      if (showHeaders && sy < headerH && sx >= headerW) {
        const hit = activeLayout.hitCell(sx, headerH + 2, scrollLeft, scrollTop);
        if (hit) {
          setActiveRow(0);
          setActiveCol(hit.col);
          setSelections([
            { startRow: 0, startCol: hit.col, endRow: activeLayout.rowCount - 1, endCol: hit.col },
          ]);
          bumpRender();
        }
        setContextMenu({ x: e.clientX, y: e.clientY, kind: "col_header" });
        return;
      }
      if (showHeaders && sx < headerW && sy >= headerH) {
        const hit = activeLayout.hitCell(headerW + 2, sy, scrollLeft, scrollTop);
        if (hit) {
          setActiveRow(hit.row);
          setActiveCol(0);
          setSelections([
            { startRow: hit.row, startCol: 0, endRow: hit.row, endCol: activeLayout.colCount - 1 },
          ]);
          bumpRender();
        }
        setContextMenu({ x: e.clientX, y: e.clientY, kind: "row_header" });
        return;
      }
      const hit = activeLayout.hitCell(sx, sy, scrollLeft, scrollTop);
      if (hit) {
        const insideSelection = selections.some(
          (sel) =>
            hit.row >= sel.startRow &&
            hit.row <= sel.endRow &&
            hit.col >= sel.startCol &&
            hit.col <= sel.endCol,
        );
        if (!insideSelection) selectSingleCell(hit.row, hit.col);
      }
      setContextMenu({ x: e.clientX, y: e.clientY, kind: "cell" });
    },
    [activeLayout, showHeaders, selections, selectSingleCell, bumpRender],
  );

  return { handlePointerDown, handlePointerMove, handlePointerUp, handleGridContextMenu };
}
