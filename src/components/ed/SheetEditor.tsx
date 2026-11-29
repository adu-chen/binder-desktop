import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  getExternalSessionVersion,
  isExternalSessionSaving,
  saveExternalSession,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import {
  acceptXlsxProposal,
  addXlsxSheet,
  applyXlsxStyle,
  cellToEditText,
  colIndexToLetters0,
  commitXlsxTransaction,
  createXlsxCopy,
  deleteXlsxSheet,
  formatA1Address,
  listXlsxProposals,
  normalizeRawInputToPatch,
  openXlsxSession,
  readXlsxSessionRange,
  redoXlsxSession,
  rejectXlsxProposal,
  renameXlsxSheet,
  setXlsxMerge,
  undoXlsxSession,
  type XlsxCellPatch,
  type XlsxProposal,
  type XlsxSessionSnapshot,
  type XlsxSheetMeta,
  type XlsxStyleDef,
  type XlsxStylePatch,
} from "../../services/xlsxService";
import { loadDocs } from "../../services/wsService";
import { tabsStore } from "../../store/tabsStore";
import { getXlsxV2Session, syncXlsxRustSession } from "../../xlsxEngine";
import { LayoutIndex, type GridRange } from "../../sheet/model/LayoutIndex";
import { cellKey, SheetDataModel } from "../../sheet/model/TileCache";
import {
  renderSpreadsheetCanvas,
  type ProposalCellBadge,
} from "../../sheet/renderer/GridCanvasRenderer";
import {
  buildAutoSumPatches,
  buildFillHandlePatches,
  formatSelectionLabel,
  parseA1Address,
  parseTsvToPatches,
  serializeSelectionToTsv,
} from "../../sheet/interaction/SheetInteractionUtils";
import {
  buildReplaceAllPatches,
  buildSortRangePatches,
  collectColumnFilterValues,
  computeHiddenRowsForFilters,
  findMatchingCells,
  serializeSheetToCsv,
} from "../../sheet/interaction/SheetDataOps";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";
import { SheetRibbon } from "./sheet/SheetRibbon";
import { FormulaBar } from "./sheet/FormulaBar";
import { SheetTabBar } from "./sheet/SheetTabBar";
import { CellInlineEditor } from "./sheet/overlays/CellInlineEditor";
import { FilterPopover } from "./sheet/overlays/FilterPopover";
import {
  FloatingChartLayer,
  type FloatingChartSpec,
  type SheetChartKind,
} from "./sheet/overlays/FloatingChartLayer";
import { FormulaAutocomplete } from "./sheet/overlays/FormulaAutocomplete";
import { GridContextMenu } from "./sheet/overlays/GridContextMenu";
import { SheetDiffOverlay } from "./sheet/overlays/SheetDiffOverlay";

const TILE_ROWS = 200;
const TILE_COLS = 40;
const MIN_ROWS = 200;
const MIN_COLS = 30;

type DragMode =
  | null
  | { kind: "select"; anchorRow: number; anchorCol: number }
  | { kind: "fill"; source: GridRange }
  | { kind: "col_resize"; col: number; startX: number; origWidth: number }
  | { kind: "row_resize"; row: number; startY: number; origHeight: number };

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-ED-ED-EDIT-301, BR-ED-DATA-011-RB-ED-ED-EDIT-301, BR-DE-DATA-004-RB-ED-ED-EDIT-301
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-DOC-DATA-004, BR-ED-DATA-011, BR-DE-DATA-004
 * term_ref: TERM-DOC-007
 * boundary: in=EditableXlsxRelPath | out=HighDpiCanvasSpreadsheetHostWithBinderRibbonAndRustSession | does_not=modifyReadOnlyOriginalOrBypassBackendSession
 */
/**
 * BXlsx 像素级电子表格编辑器宿主（M0–M2：High-DPI Canvas 2D + Binder 6 标签 Ribbon + Rust 唯一权威会话）。
 */
export function SheetEditor({ path }: { path: string }) {
  const sessionVersion = useSyncExternalStore(
    subscribeExternalSessions,
    getExternalSessionVersion,
  );
  const storeEntry = useMemo(() => {
    void sessionVersion;
    return getXlsxV2Session(path);
  }, [path, sessionVersion]);

  const [snapshot, setSnapshot] = useState<XlsxSessionSnapshot | null>(
    () => storeEntry?.rustSnapshot ?? null,
  );
  const [loading, setLoading] = useState<boolean>(!storeEntry?.rustSnapshot);
  const [savedOnce, setSavedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [conflictActive, setConflictActive] = useState(false);
  const [activeSheetId, setActiveSheetId] = useState<string>("");
  const [reloadToken, setReloadToken] = useState(0);

  // 视图与交互态
  const [activeRow, setActiveRow] = useState(0);
  const [activeCol, setActiveCol] = useState(0);
  const [selections, setSelections] = useState<GridRange[]>([
    { startRow: 0, startCol: 0, endRow: 0, endCol: 0 },
  ]);
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [showGridlines, setShowGridlines] = useState(true);
  const [showHeaders, setShowHeaders] = useState(true);
  const [showFormulas, setShowFormulas] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [freezeRows, setFreezeRows] = useState(0);
  const [freezeCols, setFreezeCols] = useState(0);
  const [fillPreview, setFillPreview] = useState<GridRange | null>(null);
  const [clipboardRange, setClipboardRange] = useState<GridRange | null>(null);
  const [resizeGuideX, setResizeGuideX] = useState<number | null>(null);
  const [resizeGuideY, setResizeGuideY] = useState<number | null>(null);
  const [cursorStyle, setCursorStyle] = useState<string>("cell");
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findMatchIdx, setFindMatchIdx] = useState(0);
  const [formatPainterStyle, setFormatPainterStyle] = useState<XlsxStyleDef | null>(null);
  const [autoFilterRow, setAutoFilterRow] = useState<number | null>(null);
  const [activeFilters, setActiveFilters] = useState<Map<number, Set<string>>>(() => new Map());
  const [filterPopover, setFilterPopover] = useState<{ col: number; x: number; y: number } | null>(null);
  const [charts, setCharts] = useState<FloatingChartSpec[]>([]);
  const [showPageBreaks, setShowPageBreaks] = useState(false);
  const [pageOrientation, setPageOrientation] = useState<"portrait" | "landscape">("portrait");

  // 提案与数据版本号（触发 Canvas 重绘与统计更新）
  const [proposals, setProposals] = useState<XlsxProposal[]>([]);
  const [adjudicatingPlanId, setAdjudicatingPlanId] = useState<string | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  // 每张表的内存数据模型与布局引擎（Ref 持有，避免整树 React 重复重建）
  const dataModelsRef = useRef<Map<string, SheetDataModel>>(new Map());
  const layoutsRef = useRef<Map<string, LayoutIndex>>(new Map());
  const dragRef = useRef<DragMode>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollPosRef = useRef({ left: 0, top: 0 });
  const viewportSizeRef = useRef({ width: 960, height: 540 });
  const txSeqRef = useRef(0);
  const antsOffsetRef = useRef(0);

  const saving = isExternalSessionSaving(path);
  const sheets: XlsxSheetMeta[] = snapshot?.overview.sheets ?? [];
  const activeSheet = useMemo(
    () => sheets.find((s) => s.sheetId === activeSheetId) ?? sheets[0] ?? null,
    [sheets, activeSheetId],
  );
  const styles = snapshot?.overview.styles ?? [];

  const getOrCreateDataModel = useCallback((sheet: XlsxSheetMeta): SheetDataModel => {
    let m = dataModelsRef.current.get(sheet.sheetId);
    if (!m) {
      m = new SheetDataModel(sheet.sheetId, sheet.merges);
      dataModelsRef.current.set(sheet.sheetId, m);
    }
    return m;
  }, []);

  const getOrCreateLayout = useCallback(
    (sheet: XlsxSheetMeta): LayoutIndex => {
      let l = layoutsRef.current.get(sheet.sheetId);
      if (!l) {
        l = new LayoutIndex({
          rowCount: Math.max(MIN_ROWS, sheet.rowCount + 80),
          colCount: Math.max(MIN_COLS, sheet.colCount + 16),
          colWidths: sheet.colWidths,
          rowHeights: sheet.rowHeights,
          zoom,
        });
        layoutsRef.current.set(sheet.sheetId, l);
      }
      return l;
    },
    [zoom],
  );

  const activeData = activeSheet ? getOrCreateDataModel(activeSheet) : null;
  const activeLayout = activeSheet ? getOrCreateLayout(activeSheet) : null;

  const bumpRender = useCallback(() => setRenderTick((t) => t + 1), []);

  // 按需加载可见区块
  const ensureTilesLoaded = useCallback(
    async (sheet: XlsxSheetMeta, startRow: number, endRow: number, startCol: number, endCol: number) => {
      const model = getOrCreateDataModel(sheet);
      const tr0 = Math.floor(Math.max(0, startRow) / TILE_ROWS);
      const tr1 = Math.floor(Math.max(0, endRow) / TILE_ROWS);
      const tc0 = Math.floor(Math.max(0, startCol) / TILE_COLS);
      const tc1 = Math.floor(Math.max(0, endCol) / TILE_COLS);
      const tasks: Promise<void>[] = [];
      for (let tr = tr0; tr <= tr1; tr += 1) {
        for (let tc = tc0; tc <= tc1; tc += 1) {
          if (model.isTileLoaded(tr, tc)) continue;
          model.markTileLoaded(tr, tc);
          tasks.push(
            readXlsxSessionRange({
              relPath: path,
              sheetId: sheet.sheetId,
              startRow: tr * TILE_ROWS,
              endRow: (tr + 1) * TILE_ROWS - 1,
              startCol: tc * TILE_COLS,
              endCol: (tc + 1) * TILE_COLS - 1,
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
    [path, getOrCreateDataModel, bumpRender],
  );

  const refreshProposals = useCallback(async () => {
    try {
      const list = await listXlsxProposals(path);
      setProposals(list);
    } catch {
      // 不阻断手工编辑
    }
  }, [path]);

  // 监听恢复与提案变更事件
  useEffect(() => {
    const onDocRestored = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (detail?.path === path) setReloadToken((n) => n + 1);
    };
    const onProposalsChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (!detail?.path || detail.path === path) void refreshProposals();
    };
    window.addEventListener("binder:doc-restored", onDocRestored);
    window.addEventListener("binder:xlsx-proposals-changed", onProposalsChanged);
    return () => {
      window.removeEventListener("binder:doc-restored", onDocRestored);
      window.removeEventListener("binder:xlsx-proposals-changed", onProposalsChanged);
    };
  }, [path, refreshProposals]);

  // 初始化或强制重载 Rust 权威会话
  useEffect(() => {
    let alive = true;
    const forceReload = reloadToken > 0;
    setLoading(true);
    setErrorMsg(null);
    openXlsxSession(path, forceReload)
      .then(async (snap) => {
        if (!alive) return;
        syncXlsxRustSession(path, snap);
        setSnapshot(snap);
        setConflictActive(false);
        dataModelsRef.current.clear();
        layoutsRef.current.clear();
        const first = snap.overview.sheets[0];
        if (first) {
          setActiveSheetId((prev) =>
            snap.overview.sheets.some((s) => s.sheetId === prev) ? prev : first.sheetId,
          );
          await ensureTilesLoaded(first, 0, Math.min(first.rowCount + 40, TILE_ROWS - 1), 0, TILE_COLS - 1);
        }
        await refreshProposals();
        if (alive) {
          setLoading(false);
          bumpRender();
        }
      })
      .catch((e) => {
        if (!alive) return;
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [path, reloadToken, ensureTilesLoaded, refreshProposals, bumpRender]);

  // 切换工作表时加载首个 Tile 并同步冻结状态
  useEffect(() => {
    if (!activeSheet || loading) return;
    const layout = getOrCreateLayout(activeSheet);
    setFreezeRows(layout.freezeRows);
    setFreezeCols(layout.freezeCols);
    void ensureTilesLoaded(activeSheet, 0, TILE_ROWS - 1, 0, TILE_COLS - 1);
    bumpRender();
  }, [activeSheet, loading, getOrCreateLayout, ensureTilesLoaded, bumpRender]);

  // 同步当前选中格的公式栏文本
  useEffect(() => {
    if (!editing && activeData) {
      setDraftText(cellToEditText(activeData.getCell(activeRow, activeCol)));
    }
  }, [activeData, activeRow, activeCol, editing, renderTick]);

  // 提案高亮映射
  const pendingProposals = useMemo(
    () => proposals.filter((p) => p.state === "pending"),
    [proposals],
  );
  const proposalBadges = useMemo(() => {
    const map = new Map<string, ProposalCellBadge>();
    if (!activeSheet) return map;
    for (const p of pendingProposals) {
      if (p.sheetId !== activeSheet.sheetId) continue;
      for (const s of p.samples) {
        map.set(cellKey(s.row, s.col), {
          planId: p.planId,
          before: s.before,
          after: s.after,
          summary: p.summary,
        });
      }
      for (const patch of p.patches) {
        if (patch.sheetId !== activeSheet.sheetId) continue;
        const k = cellKey(patch.row, patch.col);
        if (!map.has(k)) {
          map.set(k, {
            planId: p.planId,
            before: "",
            after:
              patch.op === "set_formula"
                ? patch.formula
                : patch.op === "clear"
                  ? "(清空)"
                  : patch.value.kind === "empty"
                    ? ""
                    : String(patch.value.value),
            summary: p.summary,
          });
        }
      }
    }
    return map;
  }, [activeSheet, pendingProposals]);

  // 视口尺寸监听
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const syncSize = () => {
      viewportSizeRef.current = {
        width: el.clientWidth || 960,
        height: el.clientHeight || 540,
      };
      bumpRender();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bumpRender]);

  // 蚂蚁线轻量动画（仅在存在剪贴板选区时运行）
  useEffect(() => {
    if (!clipboardRange) return;
    let raf = 0;
    const step = () => {
      antsOffsetRef.current = (antsOffsetRef.current + 0.5) % 18;
      bumpRender();
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [clipboardRange, bumpRender]);

  // Canvas 2D 主绘制循环
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeLayout || !activeData || loading) return;
    renderSpreadsheetCanvas(canvas, {
      layout: activeLayout,
      data: activeData,
      styles,
      date1904: Boolean(snapshot?.overview.date1904),
      scrollLeft: scrollPosRef.current.left,
      scrollTop: scrollPosRef.current.top,
      viewportWidth: viewportSizeRef.current.width,
      viewportHeight: viewportSizeRef.current.height,
      activeRow,
      activeCol,
      selections,
      showGridlines,
      showHeaders,
      showFormulas,
      fillPreviewRange: fillPreview,
      clipboardRange,
      resizeGuideX,
      resizeGuideY,
      proposalBadges,
      antsOffset: antsOffsetRef.current,
      autoFilterRow,
      filteredCols: new Set(activeFilters.keys()),
      showPageBreaks,
      pageOrientation,
    });
  }, [
    activeLayout,
    activeData,
    styles,
    snapshot?.overview.date1904,
    loading,
    activeRow,
    activeCol,
    selections,
    showGridlines,
    showHeaders,
    showFormulas,
    fillPreview,
    clipboardRange,
    resizeGuideX,
    resizeGuideY,
    proposalBadges,
    autoFilterRow,
    activeFilters,
    showPageBreaks,
    pageOrientation,
    renderTick,
  ]);

  // 核心事务提交（后端拒绝立即回滚，绝不留幽灵值）
  const commitPatches = useCallback(
    async (patches: XlsxCellPatch[], rollbackText?: string) => {
      if (!snapshot || !activeData || patches.length === 0) return;
      setErrorMsg(null);
      try {
        const requestId = `tx-${Date.now()}-${(txSeqRef.current += 1)}`;
        const res = await commitXlsxTransaction({
          relPath: path,
          requestId,
          baseRevision: snapshot.revision,
          patches,
        });
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
        activeData.applyAffected(res.affectedCells);
        bumpRender();
        void refreshProposals();
      } catch (e) {
        if (rollbackText !== undefined) {
          setDraftText(rollbackText);
        }
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "COMMIT_FAILED"}] ${err.message}` : String(e));
      }
    },
    [path, snapshot, activeData, bumpRender, refreshProposals],
  );

  const selectSingleCell = useCallback(
    (row: number, col: number) => {
      if (!activeData || !activeLayout) return;
      const r = Math.max(0, Math.min(activeLayout.rowCount - 1, row));
      const c = Math.max(0, Math.min(activeLayout.colCount - 1, col));
      const anchor = activeData.resolveAnchor(r, c);
      const expanded = activeData.expandRangeForMerges({
        startRow: anchor.row,
        startCol: anchor.col,
        endRow: anchor.row,
        endCol: anchor.col,
      });
      setActiveRow(anchor.row);
      setActiveCol(anchor.col);
      setSelections([expanded]);
      // 确保目标格滚入可视区
      const sc = scrollContainerRef.current;
      if (sc) {
        const top = activeLayout.rowTop(anchor.row);
        const bottom = top + activeLayout.getRowHeight(anchor.row);
        const left = activeLayout.colLeft(anchor.col);
        const right = left + activeLayout.getColWidth(anchor.col);
        const visH = viewportSizeRef.current.height - activeLayout.headerHeight;
        const visW = viewportSizeRef.current.width - activeLayout.headerWidth;
        if (anchor.row >= activeLayout.freezeRows) {
          if (top < sc.scrollTop + activeLayout.freezeHeight) {
            sc.scrollTop = Math.max(0, top - activeLayout.freezeHeight);
          } else if (bottom > sc.scrollTop + visH) {
            sc.scrollTop = Math.max(0, bottom - visH);
          }
        }
        if (anchor.col >= activeLayout.freezeCols) {
          if (left < sc.scrollLeft + activeLayout.freezeWidth) {
            sc.scrollLeft = Math.max(0, left - activeLayout.freezeWidth);
          } else if (right > sc.scrollLeft + visW) {
            sc.scrollLeft = Math.max(0, right - visW);
          }
        }
      }
    },
    [activeData, activeLayout],
  );

  const commitInlineEdit = useCallback(
    (move: "down" | "right" | "left" | "none" = "none", overrideVal?: string) => {
      if (!activeSheet || !activeData) return;
      const val = overrideVal ?? draftText;
      const prevText = cellToEditText(activeData.getCell(activeRow, activeCol));
      setEditing(false);
      if (val !== prevText) {
        const patch = normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, val);
        void commitPatches([patch], prevText);
      }
      if (move === "down") selectSingleCell(activeRow + 1, activeCol);
      else if (move === "right") selectSingleCell(activeRow, activeCol + 1);
      else if (move === "left") selectSingleCell(activeRow, activeCol - 1);
    },
    [activeSheet, activeData, activeRow, activeCol, draftText, commitPatches, selectSingleCell],
  );

  const cancelInlineEdit = useCallback(() => {
    if (activeData) {
      setDraftText(cellToEditText(activeData.getCell(activeRow, activeCol)));
    }
    setEditing(false);
  }, [activeData, activeRow, activeCol]);

  const handleApplyStyle = useCallback(
    async (patch: XlsxStylePatch, rangeOverride?: GridRange) => {
      if (!snapshot || !activeSheet || !activeData) return;
      const target = rangeOverride ?? selections[0] ?? {
        startRow: activeRow,
        endRow: activeRow,
        startCol: activeCol,
        endCol: activeCol,
      };
      setErrorMsg(null);
      try {
        const requestId = `style-${Date.now()}-${(txSeqRef.current += 1)}`;
        const res = await applyXlsxStyle({
          relPath: path,
          requestId,
          baseRevision: snapshot.revision,
          sheetId: activeSheet.sheetId,
          startRow: target.startRow,
          endRow: target.endRow,
          startCol: target.startCol,
          endCol: target.endCol,
          patch,
        });
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
        activeData.applyAffected(res.affectedCells);
        bumpRender();
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "STYLE_FAILED"}] ${err.message}` : String(e));
      }
    },
    [path, snapshot, activeSheet, activeData, selections, activeRow, activeCol, bumpRender],
  );

  const isSelectionMerged = useMemo(() => {
    void renderTick;
    if (!activeData || !selections[0]) return false;
    const s = selections[0];
    return Boolean(activeData.getMergeContaining(s.startRow, s.startCol));
  }, [activeData, selections, renderTick]);

  const handleToggleMerge = useCallback(async () => {
    if (!snapshot || !activeSheet || !activeData) return;
    const target = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const shouldMerge = !isSelectionMerged;
    if (shouldMerge && target.startRow === target.endRow && target.startCol === target.endCol) {
      setNoticeMsg("请先框选至少两个相邻单元格再点击「合并居中」");
      return;
    }
    setErrorMsg(null);
    try {
      const nextSnap = await setXlsxMerge({
        relPath: path,
        baseRevision: snapshot.revision,
        sheetId: activeSheet.sheetId,
        startRow: target.startRow,
        endRow: target.endRow,
        startCol: target.startCol,
        endCol: target.endCol,
        merge: shouldMerge,
      });
      syncXlsxRustSession(path, nextSnap);
      setSnapshot(nextSnap);
      const updatedSheet = nextSnap.overview.sheets.find((s) => s.sheetId === activeSheet.sheetId);
      if (updatedSheet) {
        activeData.setMerges(updatedSheet.merges);
      }
      if (shouldMerge) {
        // 合并后自动居中（WPS / Excel 标准行为）
        const reqId = `style-merge-${Date.now()}-${(txSeqRef.current += 1)}`;
        const styleRes = await applyXlsxStyle({
          relPath: path,
          requestId: reqId,
          baseRevision: nextSnap.revision,
          sheetId: activeSheet.sheetId,
          startRow: target.startRow,
          endRow: target.startRow,
          startCol: target.startCol,
          endCol: target.startCol,
          patch: { hAlign: "center", vAlign: "center" },
        });
        syncXlsxRustSession(path, styleRes.session);
        setSnapshot(styleRes.session);
        activeData.applyAffected(styleRes.affectedCells);
      }
      bumpRender();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "MERGE_FAILED"}] ${err.message}` : String(e));
    }
  }, [path, snapshot, activeSheet, activeData, selections, activeRow, activeCol, isSelectionMerged, bumpRender]);

  // 撤销 / 重做 / 保存
  const handleUndo = useCallback(async () => {
    if (!snapshot?.canUndo || !activeData) return;
    setErrorMsg(null);
    try {
      const res = await undoXlsxSession(path);
      syncXlsxRustSession(path, res.session);
      setSnapshot(res.session);
      activeData.applyAffected(res.affectedCells);
      bumpRender();
      void refreshProposals();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "UNDO_FAILED"}] ${err.message}` : String(e));
    }
  }, [path, snapshot, activeData, bumpRender, refreshProposals]);

  const handleRedo = useCallback(async () => {
    if (!snapshot?.canRedo || !activeData) return;
    setErrorMsg(null);
    try {
      const res = await redoXlsxSession(path);
      syncXlsxRustSession(path, res.session);
      setSnapshot(res.session);
      activeData.applyAffected(res.affectedCells);
      bumpRender();
      void refreshProposals();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "REDO_FAILED"}] ${err.message}` : String(e));
    }
  }, [path, snapshot, activeData, bumpRender, refreshProposals]);

  const handleSave = useCallback(async () => {
    if (!snapshot || isExternalSessionSaving(path)) return;
    setErrorMsg(null);
    setConflictActive(false);
    const outcome = await saveExternalSession(path);
    if (outcome.ok) {
      setSavedOnce(true);
      const updated = getXlsxV2Session(path)?.rustSnapshot;
      if (updated) setSnapshot(updated);
    } else {
      if (outcome.conflict) setConflictActive(true);
      setErrorMsg(outcome.message);
    }
  }, [path, snapshot]);

  // 剪贴板 & 选区操作
  const handleCopy = useCallback(
    (cut = false) => {
      if (!activeData || !activeSheet || !selections[0]) return;
      const range = selections[0];
      const tsv = serializeSelectionToTsv(activeData, range);
      void navigator.clipboard?.writeText(tsv).catch(() => {});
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
    [activeData, activeSheet, selections, commitPatches],
  );

  const handleClearSelection = useCallback(() => {
    if (!activeData || !activeSheet || !selections[0]) return;
    const range = selections[0];
    const patches: XlsxCellPatch[] = [];
    for (let r = range.startRow; r <= range.endRow; r += 1) {
      for (let c = range.startCol; c <= range.endCol; c += 1) {
        if (!activeData.isMergeCoveredNonAnchor(r, c)) {
          patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "clear" });
        }
      }
    }
    void commitPatches(patches);
  }, [activeData, activeSheet, selections, commitPatches]);

  const handleAutoSum = useCallback(() => {
    if (!activeData || !activeSheet) return;
    const patches = buildAutoSumPatches(
      activeSheet.sheetId,
      activeData,
      activeRow,
      activeCol,
      selections[0],
    );
    if (patches.length === 0) {
      setNoticeMsg("未在当前单元格上方或选区探测到连续数值，已为你进入公式输入模式");
      setDraftText("=SUM(");
      setEditing(true);
      return;
    }
    void commitPatches(patches);
  }, [activeData, activeSheet, activeRow, activeCol, selections, commitPatches]);

  const handleAutoFitCol = useCallback(
    (col: number) => {
      if (!activeLayout || !activeData) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!ctx) return;
      ctx.font = '400 13px "IBM Plex Sans", "PingFang SC", sans-serif';
      let maxW = 64;
      const scanLimit = Math.min(activeLayout.rowCount, 400);
      for (let r = 0; r < scanLimit; r += 1) {
        const txt = cellToEditText(activeData.getCell(r, col));
        if (!txt) continue;
        const w = ctx.measureText(txt).width + 20;
        if (w > maxW) maxW = w;
      }
      activeLayout.setColWidth(col, Math.min(420, Math.ceil(maxW)));
      bumpRender();
    },
    [activeLayout, activeData, bumpRender],
  );

  // 指针交互（选区、填充柄、行列头缩放、全选、右键菜单）
  const getLocalCoords = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = scrollContainerRef.current?.getBoundingClientRect();
    if (!rect) return { sx: 0, sy: 0 };
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  };

  const isHitFillHandle = (sx: number, sy: number): boolean => {
    if (!activeLayout || !selections[0]) return false;
    const rect = activeLayout.rangeScreenRect(
      selections[0],
      scrollPosRef.current.left,
      scrollPosRef.current.top,
    );
    const hx = rect.x + rect.width;
    const hy = rect.y + rect.height;
    return Math.abs(sx - hx) <= 7 && Math.abs(sy - hy) <= 7;
  };

  const handlePointerDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !activeLayout || !activeData) return;
    setContextMenu(null);
    if (editing) commitInlineEdit("none");

    const { sx, sy } = getLocalCoords(e);
    const headerW = showHeaders ? activeLayout.headerWidth : 0;
    const headerH = showHeaders ? activeLayout.headerHeight : 0;

    // 1. 列宽缩放手柄
    if (showHeaders) {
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

    // 6. 填充柄（+）拖拽
    if (selections[0] && isHitFillHandle(sx, sy)) {
      e.preventDefault();
      dragRef.current = { kind: "fill", source: selections[0] };
      setFillPreview(selections[0]);
      return;
    }

    // 7. 普通单元格点击 / 拖选（若命中自动筛选下拉按钮则弹出筛选浮层）
    const hit = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
    if (!hit) return;
    if (autoFilterRow !== null && hit.row === autoFilterRow) {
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

    if (drag.kind === "select") {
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
  };

  const handlePointerUp = (e: ReactMouseEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || !activeLayout || !activeData || !activeSheet) return;

    if (drag.kind === "col_resize") {
      const delta = (e.clientX - drag.startX) / activeLayout.zoom;
      activeLayout.setColWidth(drag.col, drag.origWidth + delta);
      setResizeGuideX(null);
      bumpRender();
    } else if (drag.kind === "row_resize") {
      const delta = (e.clientY - drag.startY) / activeLayout.zoom;
      activeLayout.setRowHeight(drag.row, drag.origHeight + delta);
      setResizeGuideY(null);
      bumpRender();
    } else if (drag.kind === "fill" && fillPreview) {
      const target = fillPreview;
      setFillPreview(null);
      const patches = buildFillHandlePatches(activeSheet.sheetId, activeData, drag.source, target);
      setSelections([target]);
      if (patches.length > 0) void commitPatches(patches);
    } else if (drag.kind === "select" && formatPainterStyle && selections[0]) {
      const src = formatPainterStyle;
      setFormatPainterStyle(null);
      void handleApplyStyle(
        {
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
          hAlign: src.hAlign ?? null,
          vAlign: src.vAlign ?? null,
          wrapText: Boolean(src.wrapText),
          numFmt: src.numFmt ?? null,
          numFmtId: src.numFmtId ?? null,
        },
        selections[0],
      );
    }
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!activeLayout || !activeData) return;
    const { sx, sy } = getLocalCoords(e);
    // 双击列头边线：自适应列宽
    if (showHeaders) {
      const colHandle = activeLayout.hitColResizeHandle(sx, sy, scrollPosRef.current.left);
      if (colHandle !== null) {
        handleAutoFitCol(colHandle);
        return;
      }
    }
    const hit = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
    if (!hit) return;
    const anchor = activeData.resolveAnchor(hit.row, hit.col);
    selectSingleCell(anchor.row, anchor.col);
    setDraftText(cellToEditText(activeData.getCell(anchor.row, anchor.col)));
    setEditing(true);
  };

  const activeCellStyle = useMemo(() => {
    void renderTick;
    const cell = activeData?.getCell(activeRow, activeCol);
    return cell?.styleIndex !== undefined && cell.styleIndex >= 0
      ? styles[cell.styleIndex]
      : undefined;
  }, [activeData, activeRow, activeCol, styles, renderTick]);

  // 全局快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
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
      } else if (!editing && key === "c") {
        e.preventDefault();
        handleCopy(false);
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
  }, [handleSave, handleUndo, handleRedo, handleCopy, handleApplyStyle, activeCellStyle, editing]);

  // 网格键盘导航
  const handleGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editing || !activeLayout || !activeData) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      selectSingleCell(activeRow + 1, activeCol);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      selectSingleCell(activeRow - 1, activeCol);
    } else if (e.key === "ArrowRight" || (e.key === "Tab" && !e.shiftKey)) {
      e.preventDefault();
      selectSingleCell(activeRow, activeCol + 1);
    } else if (e.key === "ArrowLeft" || (e.key === "Tab" && e.shiftKey)) {
      e.preventDefault();
      selectSingleCell(activeRow, activeCol - 1);
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      setDraftText(cellToEditText(activeData.getCell(activeRow, activeCol)));
      setEditing(true);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      handleClearSelection();
    } else if (e.key === "Escape") {
      setClipboardRange(null);
      setFindOpen(false);
    } else if (e.key.length === 1) {
      setDraftText(e.key);
      setEditing(true);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || !activeSheet) return;
    const text = e.clipboardData?.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const patches = parseTsvToPatches(activeSheet.sheetId, activeRow, activeCol, text);
    if (patches.length > 0) void commitPatches(patches);
  };

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el || !activeLayout || !activeSheet) return;
    scrollPosRef.current = { left: el.scrollLeft, top: el.scrollTop };
    const [r0, r1] = activeLayout.visibleRowRange(el.scrollTop, viewportSizeRef.current.height);
    const [c0, c1] = activeLayout.visibleColRange(el.scrollLeft, viewportSizeRef.current.width);
    void ensureTilesLoaded(activeSheet, r0, r1, c0, c1);
    bumpRender();
  };

  // 查找与替换（⌘F / ⌘H）
  const handleRunFind = () => {
    if (!activeData || !activeLayout) return;
    const hits = findMatchingCells(activeData, activeLayout.rowCount, activeLayout.colCount, findQuery);
    if (hits.length === 0) {
      setNoticeMsg(`当前工作表未找到包含「${findQuery}」的单元格`);
      return;
    }
    const idx = findMatchIdx % hits.length;
    const hit = hits[idx]!;
    selectSingleCell(hit.row, hit.col);
    setFindMatchIdx((idx + 1) % hits.length);
    setNoticeMsg(`已定位第 ${idx + 1} / ${hits.length} 个匹配项（${formatA1Address(hit.row, hit.col)}）`);
  };

  const handleReplaceCurrent = () => {
    if (!activeSheet || !activeData || !findQuery.trim()) return;
    const oldTxt = cellToEditText(activeData.getCell(activeRow, activeCol));
    const escaped = findQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const nextTxt = oldTxt.replace(new RegExp(escaped, "gi"), replaceText);
    if (nextTxt !== oldTxt) {
      void commitPatches([normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, nextTxt)], oldTxt);
    }
    handleRunFind();
  };

  const handleReplaceAll = () => {
    if (!activeSheet || !activeData || !activeLayout || !findQuery.trim()) return;
    const patches = buildReplaceAllPatches(
      activeSheet.sheetId,
      activeData,
      activeLayout.rowCount,
      activeLayout.colCount,
      findQuery,
      replaceText,
    );
    if (patches.length === 0) {
      setNoticeMsg(`未找到可替换的「${findQuery}」`);
      return;
    }
    void commitPatches(patches);
    setNoticeMsg(`已完成全部替换（共 ${patches.length} 处，可按 ⌘Z 一步撤销）`);
  };

  // M5 · 排序、自动筛选、CSV 导出与 AI 对话引用
  const handleSort = (ascending: boolean, colOverride?: number) => {
    if (!activeSheet || !activeData || !activeLayout) return;
    const sel = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const keyCol = colOverride ?? activeCol;
    const { patches } = buildSortRangePatches(
      activeSheet.sheetId,
      activeData,
      activeLayout,
      sel,
      keyCol,
      ascending,
    );
    if (patches.length === 0) {
      setNoticeMsg("当前选区或数据表已有序，无需重排");
      return;
    }
    void commitPatches(patches);
    setNoticeMsg(`已按列 ${colIndexToLetters0(keyCol)} ${ascending ? "升序" : "降序"}排列（可按 ⌘Z 一步撤销）`);
  };

  const applyFiltersToLayout = (nextMap: Map<number, Set<string>>, headerRow: number | null) => {
    setActiveFilters(nextMap);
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
    if (autoFilterRow !== null) {
      setAutoFilterRow(null);
      setFilterPopover(null);
      applyFiltersToLayout(new Map(), null);
      setNoticeMsg("已关闭自动筛选并恢复全部行显示");
    } else {
      const headerRow = 0;
      setAutoFilterRow(headerRow);
      setNoticeMsg("已在第 1 行开启自动筛选，点击表头右侧 ▾ 按钮筛选数据");
      bumpRender();
    }
  };

  const handleExportCsv = () => {
    if (!activeData || !activeSheet) return;
    const csv = serializeSheetToCsv(
      activeData,
      Math.max(activeSheet.rowCount + 20, 200),
      Math.max(activeSheet.colCount + 4, 30),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeSheet.name || "sheet"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setNoticeMsg(`已导出当前工作表「${activeSheet.name}」为 UTF-8 CSV`);
  };

  const handleCiteToAgent = () => {
    if (!activeData || !activeSheet) return;
    const sel = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const label = `${path}#${activeSheet.name}!${formatSelectionLabel(activeRow, activeCol, sel)}`;
    const tsv = serializeSelectionToTsv(activeData, sel);
    const snippet = `引用表格选区 [${label}]：\n\`\`\`tsv\n${tsv}\n\`\`\``;
    void navigator.clipboard?.writeText(snippet).catch(() => {});
    window.dispatchEvent(
      new CustomEvent("binder:sheet-cite-range", {
        detail: { path, sheetId: activeSheet.sheetId, sheetName: activeSheet.name, range: sel, label, tsv },
      }),
    );
    setNoticeMsg(`已复制选区引用 ${activeSheet.name}!${formatSelectionLabel(activeRow, activeCol, sel)}（可直接粘贴到右侧 AI 对话框）`);
  };

  const handleAcceptProposal = async (planId: string) => {
    setAdjudicatingPlanId(planId);
    setErrorMsg(null);
    try {
      const res = await acceptXlsxProposal(planId);
      if (res.session) {
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
      }
      if (activeSheet && activeData) {
        activeData.clear();
        await ensureTilesLoaded(activeSheet, 0, TILE_ROWS - 1, 0, TILE_COLS - 1);
      }
      await refreshProposals();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "ACCEPT_FAILED"}] ${err.message}` : String(e));
    } finally {
      setAdjudicatingPlanId(null);
    }
  };

  const handleRejectProposal = async (planId: string) => {
    setAdjudicatingPlanId(planId);
    setErrorMsg(null);
    try {
      await rejectXlsxProposal(planId);
      await refreshProposals();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "REJECT_FAILED"}] ${err.message}` : String(e));
    } finally {
      setAdjudicatingPlanId(null);
    }
  };

  const selectionStats = useMemo(() => {
    void renderTick;
    if (!activeData) {
      return { count: 0, numericCount: 0, sum: 0, average: null, min: null, max: null };
    }
    return activeData.computeSelectionStats(selections);
  }, [activeData, selections, renderTick]);

  const editorRect = useMemo(() => {
    void renderTick;
    if (!editing || !activeLayout || !activeData) return null;
    const merge = activeData.getMergeContaining(activeRow, activeCol);
    const range: GridRange = merge
      ? {
          startRow: merge.startRow,
          startCol: merge.startCol,
          endRow: merge.endRow,
          endCol: merge.endCol,
        }
      : { startRow: activeRow, startCol: activeCol, endRow: activeRow, endCol: activeCol };
    return activeLayout.rangeScreenRect(
      range,
      scrollPosRef.current.left,
      scrollPosRef.current.top,
    );
  }, [editing, activeLayout, activeData, activeRow, activeCol, renderTick]);

  const addressLabel = formatSelectionLabel(activeRow, activeCol, selections[0]);
  const fileName = path.split("/").pop() ?? path;
  const tabState = saving
    ? "saving"
    : snapshot?.dirty
      ? "dirty"
      : savedOnce
        ? "saved"
        : "normal";
  const statusMetrics: StatusMetrics = {
    primaryLabel: activeSheet ? activeSheet.name : "空白工作簿",
    primaryTitle: "当前工作表",
    charCount: activeData?.cellCount ?? 0,
    cursorLabel: addressLabel,
    formatLabel: "BXLSX",
  };

  const applyZoom = (next: number) => {
    const clamped = Math.max(0.5, Math.min(2.0, Number(next.toFixed(2))));
    setZoom(clamped);
    for (const l of layoutsRef.current.values()) l.setZoom(clamped);
    bumpRender();
  };

  const applyFreeze = (r: number, c: number) => {
    if (!activeLayout) return;
    activeLayout.setFreezePanes(r, c);
    setFreezeRows(activeLayout.freezeRows);
    setFreezeCols(activeLayout.freezeCols);
    bumpRender();
  };

  return (
    <div
      className="ed-host sheet-editor"
      data-testid="sheet-editor"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: "var(--bg-page, #F4F1EA)",
      }}
    >
      {/* M1+M3 · Binder 原生 6 标签 Ribbon */}
      <SheetRibbon
        fileName={fileName}
        relPath={path}
        protectedSheet={Boolean(activeSheet?.protected)}
        dirty={Boolean(snapshot?.dirty)}
        saving={saving}
        revision={snapshot?.revision ?? 0}
        canUndo={Boolean(snapshot?.canUndo)}
        canRedo={Boolean(snapshot?.canRedo)}
        activeStyle={activeCellStyle}
        isSelectionMerged={isSelectionMerged}
        formatPainterActive={Boolean(formatPainterStyle)}
        showGridlines={showGridlines}
        showHeaders={showHeaders}
        showFormulas={showFormulas}
        autoFilterActive={autoFilterRow !== null}
        hasActiveFilters={activeFilters.size > 0}
        showPageBreaks={showPageBreaks}
        pageOrientation={pageOrientation}
        freezeRows={freezeRows}
        freezeCols={freezeCols}
        zoom={zoom}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
        onSave={() => void handleSave()}
        onCopy={() => handleCopy(false)}
        onCut={() => handleCopy(true)}
        onClearSelection={handleClearSelection}
        onToggleFormatPainter={() => {
          if (formatPainterStyle) {
            setFormatPainterStyle(null);
          } else {
            setFormatPainterStyle(activeCellStyle ?? {});
            setNoticeMsg("格式刷已激活：请点击或框选目标单元格区域");
          }
        }}
        onApplyStyle={(patch) => void handleApplyStyle(patch)}
        onToggleMerge={() => void handleToggleMerge()}
        onInsertAutoSum={handleAutoSum}
        onInsertFormulaPrefix={(fn) => {
          setDraftText(`=${fn}(`);
          setEditing(true);
        }}
        onInsertChart={(kind: SheetChartKind) => {
          if (!activeSheet) return;
          const range = selections[0] ?? { startRow: 0, endRow: 5, startCol: 0, endCol: 1 };
          const label = formatSelectionLabel(activeRow, activeCol, range);
          setCharts((prev) => [
            ...prev,
            {
              id: `chart-${Date.now()}`,
              sheetId: activeSheet.sheetId,
              kind,
              title: `${activeSheet.name}!${label}`,
              range,
              x: 120 + (prev.length % 4) * 28,
              y: 64 + (prev.length % 4) * 28,
              width: 380,
              height: 240,
            },
          ]);
        }}
        onTogglePageBreaks={() => setShowPageBreaks((v) => !v)}
        onTogglePageOrientation={() =>
          setPageOrientation((o) => (o === "portrait" ? "landscape" : "portrait"))
        }
        onPrintSheet={() => window.print()}
        onSortAsc={() => handleSort(true)}
        onSortDesc={() => handleSort(false)}
        onToggleAutoFilter={handleToggleAutoFilter}
        onClearFilters={() => {
          applyFiltersToLayout(new Map(), autoFilterRow);
          setNoticeMsg("已清除全部列筛选条件");
        }}
        onExportCsv={handleExportCsv}
        onCiteToAgent={handleCiteToAgent}
        onToggleGridlines={() => setShowGridlines((v) => !v)}
        onToggleHeaders={() => setShowHeaders((v) => !v)}
        onToggleFormulas={() => setShowFormulas((v) => !v)}
        onFreezeTopRow={() => applyFreeze(1, 0)}
        onFreezeFirstCol={() => applyFreeze(0, 1)}
        onFreezeAtActive={() => applyFreeze(activeRow, activeCol)}
        onUnfreeze={() => applyFreeze(0, 0)}
        onZoomChange={applyZoom}
        onOpenFind={() => setFindOpen(true)}
        onNotice={(msg) => setNoticeMsg(msg)}
      />

      {/* M1 · 名称框 + fx 公式编辑栏 */}
      <FormulaBar
        addressLabel={addressLabel}
        value={draftText}
        editing={editing}
        onValueChange={(next) => setDraftText(next)}
        onCommit={(nextVal) => commitInlineEdit("none", nextVal)}
        onCancel={cancelInlineEdit}
        onFocusEdit={() => setEditing(true)}
        onJumpToAddress={(raw) => {
          const parsed = parseA1Address(raw);
          if (!parsed) return false;
          selectSingleCell(parsed.row, parsed.col);
          return true;
        }}
      />

      {/* 内联查找与替换条（⌘F / ⌘H） */}
      {findOpen && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            padding: "4px 10px",
            background: "var(--bg-elevated, #F8F5EC)",
            borderBottom: "1px solid var(--rule)",
            fontSize: "12px",
            flexWrap: "wrap",
          }}
        >
          <span>查找：</span>
          <input
            type="text"
            autoFocus
            value={findQuery}
            onChange={(e) => {
              setFindQuery(e.target.value);
              setFindMatchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRunFind();
              else if (e.key === "Escape") setFindOpen(false);
            }}
            placeholder="文本或公式片段"
            style={{
              width: "180px",
              height: "22px",
              padding: "0 6px",
              border: "1px solid var(--rule-strong)",
              borderRadius: "2px",
              background: "var(--bg-card)",
              fontSize: "12px",
            }}
          />
          <span>替换为：</span>
          <input
            type="text"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setFindOpen(false);
            }}
            placeholder="新内容"
            style={{
              width: "160px",
              height: "22px",
              padding: "0 6px",
              border: "1px solid var(--rule-strong)",
              borderRadius: "2px",
              background: "var(--bg-card)",
              fontSize: "12px",
            }}
          />
          <button type="button" className="ed-tb-btn" onClick={handleRunFind}>
            下一个
          </button>
          <button type="button" className="ed-tb-btn" onClick={handleReplaceCurrent}>
            替换
          </button>
          <button type="button" className="ed-tb-btn" onClick={handleReplaceAll}>
            全部替换
          </button>
          <button type="button" className="ed-tb-btn" onClick={() => setFindOpen(false)}>
            关闭
          </button>
        </div>
      )}

      {/* 外部修改冲突横幅 */}
      {conflictActive && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "7px 12px",
            background: "var(--gold-bg, rgba(181,138,46,0.14))",
            borderBottom: "1px solid var(--gold, #B58A2E)",
            fontSize: "12px",
          }}
        >
          <span>工作簿已在外部被修改，当前本地编辑已保留。请选择：</span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="ed-tb-btn"
              onClick={async () => {
                const stem = path.replace(/\.xlsx$/i, "");
                const created = await createXlsxCopy(path, `${stem}.conflict-${Date.now()}.xlsx`);
                await loadDocs();
                tabsStore.openDoc(created.relPath);
                setConflictActive(false);
              }}
            >
              另存副本
            </button>
            <button
              type="button"
              className="ed-tb-btn"
              style={{ color: "var(--rust)" }}
              onClick={() => {
                setConflictActive(false);
                setErrorMsg(null);
                setEditing(false);
                setReloadToken((n) => n + 1);
              }}
            >
              放弃本地修改并重载
            </button>
          </div>
        </div>
      )}

      {/* 提示 / 错误条 */}
      {(errorMsg || noticeMsg) && (
        <div
          role={errorMsg ? "alert" : "status"}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "5px 12px",
            background: errorMsg ? "var(--rust-bg, rgba(194,74,42,0.10))" : "var(--bg-sunken, #E6E2D8)",
            borderBottom: "1px solid var(--rule)",
            color: errorMsg ? "var(--rust-2, #A33C20)" : "var(--ink-2)",
            fontSize: "12px",
          }}
        >
          <span>{errorMsg ?? noticeMsg}</span>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setNoticeMsg(null);
            }}
            style={{
              border: "none",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
              fontSize: "12px",
            }}
          >
            关闭
          </button>
        </div>
      )}

      {/* M3 · 画布原生 AI Diff 裁决条 */}
      <SheetDiffOverlay
        proposals={pendingProposals}
        adjudicatingPlanId={adjudicatingPlanId}
        onAccept={(id) => void handleAcceptProposal(id)}
        onReject={(id) => void handleRejectProposal(id)}
      />

      {/* M2 · High-DPI Canvas 2D 主网格视口 + DOM 轻量覆盖层 */}
      <div
        style={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          overflow: "hidden",
          background: "var(--bg-card, #FFFFFF)",
        }}
      >
        {loading ? (
          <div style={{ padding: "24px", fontSize: "13px", color: "var(--ink-3)" }}>
            正在载入工作簿会话…
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                display: "block",
                pointerEvents: "none",
              }}
            />
            <div
              ref={scrollContainerRef}
              tabIndex={0}
              role="grid"
              aria-label={activeSheet?.name ?? "电子表格"}
              onScroll={handleScroll}
              onMouseDown={handlePointerDown}
              onMouseMove={handlePointerMove}
              onMouseUp={handlePointerUp}
              onDoubleClick={handleDoubleClick}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY });
              }}
              onKeyDown={handleGridKeyDown}
              onPaste={handlePaste}
              style={{
                position: "absolute",
                inset: 0,
                overflow: "auto",
                outline: "none",
                cursor: cursorStyle,
              }}
            >
              {/* 虚拟滚动撑开层：支撑原生丝滑滚轮与滚动条 */}
              <div
                style={{
                  width: `${(activeLayout?.totalWidth ?? 1600) + (activeLayout?.headerWidth ?? 46)}px`,
                  height: `${(activeLayout?.totalHeight ?? 2400) + (activeLayout?.headerHeight ?? 24)}px`,
                  pointerEvents: "none",
                }}
              />
            </div>

            {/* M6 · 与数据实时联动的浮动图表覆盖层 */}
            {activeData && activeSheet && (
              <FloatingChartLayer
                charts={charts.filter((c) => c.sheetId === activeSheet.sheetId)}
                data={activeData}
                onUpdateChart={(id, patch) =>
                  setCharts((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
                }
                onRemoveChart={(id) => setCharts((prev) => prev.filter((c) => c.id !== id))}
              />
            )}

            {/* M3 · 绝对定位 IME 安全格内编辑器 + M4 公式自动补全 */}
            {editing && editorRect && (
              <>
                <CellInlineEditor
                  rect={editorRect}
                  value={draftText}
                  address={formatA1Address(activeRow, activeCol)}
                  style={activeCellStyle}
                  zoom={zoom}
                  onChange={(next) => setDraftText(next)}
                  onCommit={(move) => commitInlineEdit(move)}
                  onCancel={cancelInlineEdit}
                />
                <FormulaAutocomplete
                  input={draftText}
                  anchorLeft={editorRect.x}
                  anchorTop={editorRect.y + editorRect.height + 2}
                  onSelect={(nextFormula) => setDraftText(nextFormula)}
                />
              </>
            )}
          </>
        )}
      </div>

      {/* M3 · 右键菜单 */}
      {contextMenu && (
        <GridContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          hasFreeze={freezeRows > 0 || freezeCols > 0}
          onClose={() => setContextMenu(null)}
          onCopy={() => handleCopy(false)}
          onCut={() => handleCopy(true)}
          onClear={handleClearSelection}
          onAutoSum={handleAutoSum}
          onFreezeAtActive={() => applyFreeze(activeRow, activeCol)}
          onUnfreeze={() => applyFreeze(0, 0)}
          onAutoFitCol={() => handleAutoFitCol(activeCol)}
        />
      )}

      {/* M5 · 列头自动筛选浮层 */}
      {filterPopover && activeData && autoFilterRow !== null && (
        <FilterPopover
          colLabel={colIndexToLetters0(filterPopover.col)}
          x={filterPopover.x}
          y={filterPopover.y}
          options={collectColumnFilterValues(
            activeData,
            Math.max(activeSheet?.rowCount ?? 0, 200),
            autoFilterRow,
            filterPopover.col,
          )}
          selectedValues={activeFilters.get(filterPopover.col) ?? null}
          onApply={(nextSel) => {
            const nextMap = new Map(activeFilters);
            if (!nextSel) nextMap.delete(filterPopover.col);
            else nextMap.set(filterPopover.col, nextSel);
            applyFiltersToLayout(nextMap, autoFilterRow);
          }}
          onSortAsc={() => handleSort(true, filterPopover.col)}
          onSortDesc={() => handleSort(false, filterPopover.col)}
          onClose={() => setFilterPopover(null)}
        />
      )}

      {/* M1 · 底部工作表标签栏 + 选区聚合快显 + 缩放 */}
      <SheetTabBar
        sheets={sheets}
        activeSheetId={activeSheet?.sheetId ?? ""}
        stats={selectionStats}
        zoom={zoom}
        onSelectSheet={(sid) => {
          setEditing(false);
          setActiveSheetId(sid);
          setActiveRow(0);
          setActiveCol(0);
          setSelections([{ startRow: 0, startCol: 0, endRow: 0, endCol: 0 }]);
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = 0;
            scrollContainerRef.current.scrollLeft = 0;
          }
          scrollPosRef.current = { left: 0, top: 0 };
        }}
        onZoomChange={applyZoom}
        onAddSheet={async () => {
          setErrorMsg(null);
          try {
            const idx = sheets.length + 1;
            let name = `Sheet${idx}`;
            let n = idx;
            while (sheets.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
              n += 1;
              name = `Sheet${n}`;
            }
            const nextSnap = await addXlsxSheet(path, name);
            syncXlsxRustSession(path, nextSnap);
            setSnapshot(nextSnap);
            const added = nextSnap.overview.sheets[nextSnap.overview.sheets.length - 1];
            if (added) {
              setActiveSheetId(added.sheetId);
              setActiveRow(0);
              setActiveCol(0);
              setSelections([{ startRow: 0, startCol: 0, endRow: 0, endCol: 0 }]);
            }
            bumpRender();
          } catch (e) {
            const err = e as { code?: string; message?: string };
            setErrorMsg(err?.message ? `[${err.code ?? "ADD_SHEET_FAILED"}] ${err.message}` : String(e));
          }
        }}
        onRenameSheet={async (sheetId, newName) => {
          setErrorMsg(null);
          try {
            const nextSnap = await renameXlsxSheet(path, sheetId, newName);
            syncXlsxRustSession(path, nextSnap);
            setSnapshot(nextSnap);
            bumpRender();
          } catch (e) {
            const err = e as { code?: string; message?: string };
            setErrorMsg(err?.message ? `[${err.code ?? "RENAME_SHEET_FAILED"}] ${err.message}` : String(e));
          }
        }}
        onDeleteSheet={async (sheetId) => {
          setErrorMsg(null);
          try {
            const nextSnap = await deleteXlsxSheet(path, sheetId);
            syncXlsxRustSession(path, nextSnap);
            setSnapshot(nextSnap);
            dataModelsRef.current.delete(sheetId);
            layoutsRef.current.delete(sheetId);
            if (activeSheetId === sheetId && nextSnap.overview.sheets[0]) {
              setActiveSheetId(nextSnap.overview.sheets[0].sheetId);
            }
            bumpRender();
          } catch (e) {
            const err = e as { code?: string; message?: string };
            setErrorMsg(err?.message ? `[${err.code ?? "DELETE_SHEET_FAILED"}] ${err.message}` : String(e));
          }
        }}
      />

      <EditorStatusBar
        editor={null}
        metrics={statusMetrics}
        tabState={tabState}
        converting={loading}
        onSave={() => void handleSave()}
      />
    </div>
  );
}
