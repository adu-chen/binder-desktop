import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { listen } from "@tauri-apps/api/event";
import {
  getExternalSessionVersion,
  isExternalSessionSaving,
  saveExternalSession,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import { requestReferenceInsert } from "../../services/referencePayload";
import { sheetNavStore, type SheetThumbItem } from "../../store/sheetNavStore";
import {
  acceptXlsxProposal,
  addXlsxSheet,
  applyXlsxStyle,
  cellToEditText,
  colIndexToLetters0,
  commitXlsxTransaction,
  createXlsxCopy,
  deleteXlsxSheet,
  duplicateXlsxSheet,
  formatA1Address,
  listXlsxProposals,
  mutateXlsxGrid,
  normalizeRawInputToPatch,
  openXlsxSession,
  readXlsxSessionRange,
  redoXlsxSession,
  rejectXlsxProposal,
  renameXlsxSheet,
  setXlsxLayout,
  setXlsxMerge,
  undoXlsxSession,
  type XlsxCellPatch,
  type XlsxChartDef,
  type XlsxConditionalFormatDef,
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
  evaluateConditionalFormats,
  rangeContainsCell,
  type ConditionalFormatRule,
  type DataValidationRule,
} from "../../sheet/model/ConditionalFormatting";
import {
  renderSpreadsheetCanvas,
  type ProposalCellBadge,
} from "../../sheet/renderer/GridCanvasRenderer";
import {
  buildAutoSumPatches,
  buildFillHandlePatches,
  buildMatrixPastePatches,
  extractFormulaRefHighlights,
  findDataBoundary,
  formatSelectionLabel,
  parseA1Address,
  parseHtmlTableToMatrix,
  parseTsvToPatches,
  serializeSelectionToHtml,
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
import { GridContextMenu, type GridContextMenuKind } from "./sheet/overlays/GridContextMenu";
import { SheetDiffOverlay } from "./sheet/overlays/SheetDiffOverlay";
import {
  notifyDiffHostReady,
  registerDiffHostAdapter,
  subscribeDiffHostReady,
  type DiffAnchor,
  type LocateOutcome,
} from "../../diffCore";
import {
  computeAddedRanges,
  type UnsavedChangeItem,
  type UnsavedChangesController,
} from "./unsavedChangesModel";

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
  const [editSource, setEditSource] = useState<"cell" | "formula_bar">("cell");
  const [draftText, setDraftText] = useState("");
  const [showGridlines, setShowGridlines] = useState(true);
  const [showHeaders, setShowHeaders] = useState(true);
  const [showFormulas, setShowFormulas] = useState(false);
  const [showFormulaBar, setShowFormulaBar] = useState(true);
  const [selectedChartId, setSelectedChartId] = useState<string | null>(null);
  const [proposalCursor, setProposalCursor] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [freezeRows, setFreezeRows] = useState(0);
  const [ribbonOverlayHeight, setRibbonOverlayHeight] = useState(0);
  const prevRibbonOverlayHeightRef = useRef(0);
  const [freezeCols, setFreezeCols] = useState(0);
  const [fillPreview, setFillPreview] = useState<GridRange | null>(null);
  const [clipboardRange, setClipboardRange] = useState<GridRange | null>(null);
  const [resizeGuideX, setResizeGuideX] = useState<number | null>(null);
  const [resizeGuideY, setResizeGuideY] = useState<number | null>(null);
  const [cursorStyle, setCursorStyle] = useState<string>("cell");
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; kind: GridContextMenuKind } | null>(null);
  const [lastPaste, setLastPaste] = useState<{
    sheetId: string;
    startRow: number;
    startCol: number;
    matrix: string[][];
  } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findMatchIdx, setFindMatchIdx] = useState(0);
  const [formatPainterStyle, setFormatPainterStyle] = useState<XlsxStyleDef | null>(null);
  const [autoFilterSpecsBySheet, setAutoFilterSpecsBySheet] = useState<
    Record<string, { row: number; startCol: number; endCol: number } | null>
  >({});
  const [activeFiltersBySheet, setActiveFiltersBySheet] = useState<Record<string, Map<number, Set<string>>>>({});
  const [filterPopover, setFilterPopover] = useState<{ col: number; x: number; y: number } | null>(null);
  const [charts, setCharts] = useState<FloatingChartSpec[]>([]);
  const [cfRules, setCfRules] = useState<ConditionalFormatRule[]>([]);
  const [dvRules, setDvRules] = useState<DataValidationRule[]>([]);
  const [dvDropdownOpen, setDvDropdownOpen] = useState(false);
  const [hoveredDiff, setHoveredDiff] = useState<{
    x: number;
    y: number;
    address: string;
    badge: ProposalCellBadge;
  } | null>(null);
  const [showPageBreaks, setShowPageBreaks] = useState(false);
  const [pageOrientation, setPageOrientation] = useState<"portrait" | "landscape">("portrait");
  const [pageMargin, setPageMargin] = useState<"normal" | "narrow" | "wide">("normal");
  const [pageSize, setPageSize] = useState<"A4" | "A3" | "A5" | "B5" | "Letter">("A4");
  const [printAreaLabel, setPrintAreaLabel] = useState<string | null>(null);
  const [fitToPage, setFitToPage] = useState<"auto" | "fit_width" | "fit_height" | "fit_one">("auto");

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
  const gridInputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollPosRef = useRef({ left: 0, top: 0 });
  const viewportSizeRef = useRef({ width: 960, height: 540 });
  const txSeqRef = useRef(0);
  const antsOffsetRef = useRef(0);
  const paintCanvasRef = useRef<(() => void) | null>(null);
  const sheetThumbPreviewRef = useRef<Map<string, string[][]>>(new Map());
  const [thumbPrefetchTick, setThumbPrefetchTick] = useState(0);
  const savedCellOriginalsRef = useRef<
    Map<string, { sheetId: string; sheetName: string; row: number; col: number; beforeText: string }>
  >(new Map());
  const [unsavedHighlightOn, setUnsavedHighlightOn] = useState(false);
  const [focusedUnsavedId, setFocusedUnsavedId] = useState<string | null>(null);

  const saving = isExternalSessionSaving(path);
  const sheets: XlsxSheetMeta[] = snapshot?.overview.sheets ?? [];
  const activeSheet = useMemo(
    () => sheets.find((s) => s.sheetId === activeSheetId) ?? sheets[0] ?? null,
    [sheets, activeSheetId],
  );
  const styles = snapshot?.overview.styles ?? [];
  const currentSheetKey = activeSheet?.sheetId ?? "";
  const autoFilterSpec = autoFilterSpecsBySheet[currentSheetKey] ?? null;
  const autoFilterRow = autoFilterSpec?.row ?? null;
  const autoFilterColRange = useMemo(
    () => (autoFilterSpec ? { startCol: autoFilterSpec.startCol, endCol: autoFilterSpec.endCol } : null),
    [autoFilterSpec],
  );
  const activeFilters = useMemo(
    () => activeFiltersBySheet[currentSheetKey] ?? new Map<number, Set<string>>(),
    [activeFiltersBySheet, currentSheetKey],
  );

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
        // OOXML <col width> 为 Excel 字符宽（约 7.5px/字符），<row ht> 为 pt（约 4/3 px/pt）
        const pxColWidths: Record<string, number> = {};
        if (sheet.colWidths) {
          for (const [k, w] of Object.entries(sheet.colWidths)) {
            if (typeof w === "number" && Number.isFinite(w) && w > 0) {
              pxColWidths[k] = Math.round(w * 7.5 + 8);
            }
          }
        }
        const pxRowHeights: Record<string, number> = {};
        if (sheet.rowHeights) {
          for (const [k, h] of Object.entries(sheet.rowHeights)) {
            if (typeof h === "number" && Number.isFinite(h) && h > 0) {
              pxRowHeights[k] = Math.round((h * 4) / 3);
            }
          }
        }
        l = new LayoutIndex({
          rowCount: Math.max(MIN_ROWS, sheet.rowCount + 80),
          colCount: Math.max(MIN_COLS, sheet.colCount + 16),
          colWidths: pxColWidths,
          rowHeights: pxRowHeights,
          hiddenRows: sheet.hiddenRows ?? [],
          hiddenCols: sheet.hiddenCols ?? [],
          freezeRows: sheet.freezeRow ?? 0,
          freezeCols: sheet.freezeCol ?? 0,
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

  // 切换工作表时同步冻结窗格状态并关闭跨表筛选浮层
  useEffect(() => {
    if (!activeLayout) return;
    setFreezeRows(activeLayout.freezeRows);
    setFreezeCols(activeLayout.freezeCols);
    setFilterPopover(null);
  }, [activeSheet?.sheetId, activeLayout]);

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

  // 监听恢复与提案变更事件（同时订阅 Tauri 后端 IPC 事件与前端 DOM 事件）
  useEffect(() => {
    const onDocRestored = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (detail?.path === path) setReloadToken((n) => n + 1);
    };
    const onProposalsChangedDom = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (!detail?.path || detail.path === path) void refreshProposals();
    };
    window.addEventListener("binder:doc-restored", onDocRestored);
    window.addEventListener("binder:xlsx-proposals-changed", onProposalsChangedDom);

    let unlistenTauri: (() => void) | null = null;
    let disposed = false;
    void listen<{ path?: string }>("binder:xlsx-proposals-changed", (event) => {
      const evPath = event.payload?.path;
      if (!evPath || evPath === path) void refreshProposals();
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenTauri = fn;
      })
      .catch(() => {
        // 非 Tauri 测试环境静默跳过
      });

    return () => {
      disposed = true;
      window.removeEventListener("binder:doc-restored", onDocRestored);
      window.removeEventListener("binder:xlsx-proposals-changed", onProposalsChangedDom);
      unlistenTauri?.();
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
        // S4+P0 · 从工作簿元数据恢复已持久化的自动筛选、数据验证、条件格式与原生 OOXML 图表
        const restoredAf: Record<string, { row: number; startCol: number; endCol: number } | null> = {};
        const restoredDv: DataValidationRule[] = [];
        const restoredCf: ConditionalFormatRule[] = [];
        const restoredCharts: FloatingChartSpec[] = [];
        for (const sh of snap.overview.sheets) {
          if (sh.autoFilterRef) {
            const parts = sh.autoFilterRef.split(":");
            const p0 = parseA1Address(parts[0] ?? "");
            const p1 = parseA1Address(parts[1] ?? parts[0] ?? "");
            restoredAf[sh.sheetId] = {
              row: p0 ? p0.row : 0,
              startCol: p0 ? Math.min(p0.col, p1?.col ?? p0.col) : 0,
              endCol: p1 ? Math.max(p0?.col ?? p1.col, p1.col) : Math.max(sh.colCount, 1) - 1,
            };
          }
          if (sh.dataValidations?.length) {
            sh.dataValidations.forEach((dv, idx) => {
              const parts = dv.sqref.split(":");
              const p0 = parseA1Address(parts[0] ?? "");
              const p1 = parseA1Address(parts[1] ?? parts[0] ?? "");
              if (p0 && p1) {
                restoredDv.push({
                  id: `dv-persisted-${sh.sheetId}-${idx}`,
                  sheetId: sh.sheetId,
                  range: {
                    startRow: Math.min(p0.row, p1.row),
                    endRow: Math.max(p0.row, p1.row),
                    startCol: Math.min(p0.col, p1.col),
                    endCol: Math.max(p0.col, p1.col),
                  },
                  options: dv.options,
                });
              }
            });
          }
          if (sh.conditionalFormats?.length) {
            sh.conditionalFormats.forEach((cf, idx) => {
              const parts = cf.sqref.split(":");
              const p0 = parseA1Address(parts[0] ?? "");
              const p1 = parseA1Address(parts[1] ?? parts[0] ?? "");
              if (!p0 || !p1) return;
              const range: GridRange = {
                startRow: Math.min(p0.row, p1.row),
                endRow: Math.max(p0.row, p1.row),
                startCol: Math.min(p0.col, p1.col),
                endCol: Math.max(p0.col, p1.col),
              };
              const id = `cf-persisted-${sh.sheetId}-${idx}`;
              if (cf.kind === "data_bar") {
                restoredCf.push({ id, sheetId: sh.sheetId, range, kind: "data_bar", color: cf.color ?? "#C24A2A" });
              } else if (cf.kind === "color_scale") {
                restoredCf.push({
                  id,
                  sheetId: sh.sheetId,
                  range,
                  kind: "color_scale",
                  lowColor: cf.lowColor ?? "#FEE2E2",
                  midColor: cf.midColor ?? "#FEF3C7",
                  highColor: cf.highColor ?? "#DCFCE7",
                });
              } else if (cf.kind === "highlight_gt") {
                restoredCf.push({
                  id,
                  sheetId: sh.sheetId,
                  range,
                  kind: "highlight_gt",
                  threshold: cf.threshold ?? 0,
                  bgColor: cf.bgColor ?? "#DCFCE7",
                  textColor: cf.textColor ?? "#166534",
                });
              } else {
                restoredCf.push({
                  id,
                  sheetId: sh.sheetId,
                  range,
                  kind: "highlight_lt",
                  threshold: cf.threshold ?? 0,
                  bgColor: cf.bgColor ?? "#FEE2E2",
                  textColor: cf.textColor ?? "#991B1B",
                });
              }
            });
          }
          if (sh.charts?.length) {
            sh.charts.forEach((ch) => {
              const parts = ch.rangeRef.split(":");
              const p0 = parseA1Address(parts[0] ?? "A1") ?? { row: 0, col: 0 };
              const p1 = parseA1Address(parts[1] ?? parts[0] ?? "B5") ?? { row: 5, col: 1 };
              restoredCharts.push({
                id: ch.id,
                sheetId: sh.sheetId,
                kind: ch.kind,
                title: ch.title,
                range: {
                  startRow: Math.min(p0.row, p1.row),
                  endRow: Math.max(p0.row, p1.row),
                  startCol: Math.min(p0.col, p1.col),
                  endCol: Math.max(p0.col, p1.col),
                },
                x: ch.x,
                y: ch.y,
                width: ch.width,
                height: ch.height,
                showLegend: ch.showLegend,
                showDataLabels: ch.showDataLabels,
                showGridlines: ch.showGridlines,
                transpose: ch.transpose,
                paletteIdx: ch.paletteIdx,
              });
            });
          }
        }
        setAutoFilterSpecsBySheet(restoredAf);
        setDvRules(restoredDv);
        setCfRules(restoredCf);
        setCharts(restoredCharts);
        const first = snap.overview.sheets[0];
        if (first) {
          let resolvedSheet = first;
          setActiveSheetId((prev) => {
            const existing = snap.overview.sheets.find((s) => s.sheetId === prev);
            if (existing) {
              resolvedSheet = existing;
              return prev;
            }
            return first.sheetId;
          });
          if (!forceReload) {
            const initExpanded = getOrCreateDataModel(resolvedSheet).expandRangeForMerges({
              startRow: 0,
              startCol: 0,
              endRow: 0,
              endCol: 0,
            });
            setActiveRow(initExpanded.startRow);
            setActiveCol(initExpanded.startCol);
            setSelections([initExpanded]);
          }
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
                  : patch.op === "set_style"
                    ? "(样式变更)"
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

  // 视口尺寸监听（必须依赖 loading，避免首次 loading=true 时 ref 为空导致 ResizeObserver 永远未挂上）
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
  }, [loading, bumpRender]);

  // 同步行列标显隐至 LayoutIndex，确保关闭行列标时命中坐标与渲染坐标严格一致
  useEffect(() => {
    for (const l of layoutsRef.current.values()) {
      l.setShowHeaders(showHeaders);
    }
    if (activeLayout) activeLayout.setShowHeaders(showHeaders);
    bumpRender();
  }, [showHeaders, activeLayout, bumpRender]);

  const conditionalVisuals = useMemo(() => {
    void renderTick;
    if (!activeData || !activeSheet) return undefined;
    const sheetRules = cfRules.filter((r) => r.sheetId === activeSheet.sheetId);
    if (sheetRules.length === 0) return undefined;
    return evaluateConditionalFormats(activeData, sheetRules);
  }, [activeData, activeSheet, cfRules, renderTick]);

  const activeDvOptions = useMemo(() => {
    if (!activeSheet) return null;
    const hit = dvRules.find(
      (r) => r.sheetId === activeSheet.sheetId && rangeContainsCell(r.range, activeRow, activeCol),
    );
    return hit ? hit.options : null;
  }, [dvRules, activeSheet, activeRow, activeCol]);

  // 蚂蚁线轻量动画（直接重绘 Canvas，不触发 React setRenderTick 重渲染）
  useEffect(() => {
    if (!clipboardRange) return;
    let raf = 0;
    const step = () => {
      antsOffsetRef.current = (antsOffsetRef.current + 0.5) % 18;
      paintCanvasRef.current?.();
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [clipboardRange]);

  // 未保存改动单元格计算（基于首次编辑前的单元格基线 vs 当前工作簿单元格值）
  const sheetUnsaved = useMemo(() => {
    void renderTick;
    if (!snapshot?.dirty && savedCellOriginalsRef.current.size === 0) {
      return {
        entries: [] as Array<{
          id: string;
          sheetId: string;
          sheetName: string;
          row: number;
          col: number;
          beforeText: string;
          afterText: string;
        }>,
        items: [] as UnsavedChangeItem[],
        sheetCount: 0,
        totalAddedChars: 0,
      };
    }
    const sheetOrder = new Map(sheets.map((s, idx) => [s.sheetId, idx]));
    const entries: Array<{
      id: string;
      sheetId: string;
      sheetName: string;
      row: number;
      col: number;
      beforeText: string;
      afterText: string;
    }> = [];
    for (const [id, rec] of savedCellOriginalsRef.current.entries()) {
      const model = dataModelsRef.current.get(rec.sheetId);
      const cell = model?.getCell(rec.row, rec.col);
      const afterText = cell ? cellToEditText(cell) : "";
      if (afterText === rec.beforeText) continue;
      const latestName = sheets.find((s) => s.sheetId === rec.sheetId)?.name ?? rec.sheetName;
      entries.push({
        id,
        sheetId: rec.sheetId,
        sheetName: latestName,
        row: rec.row,
        col: rec.col,
        beforeText: rec.beforeText,
        afterText,
      });
    }
    entries.sort((a, b) => {
      const sa = sheetOrder.get(a.sheetId) ?? 999;
      const sb = sheetOrder.get(b.sheetId) ?? 999;
      if (sa !== sb) return sa - sb;
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });

    const touchedSheets = new Set<string>();
    let totalAddedChars = 0;
    const items: UnsavedChangeItem[] = entries.map((e) => {
      touchedSheets.add(e.sheetId);
      const ranges = computeAddedRanges(e.beforeText, e.afterText);
      const addedText =
        ranges.length > 0
          ? ranges.map((r) => e.afterText.slice(r.start, r.end)).join(" / ")
          : e.afterText || "（已清空）";
      const addedCharCount = ranges.reduce((acc, r) => acc + (r.end - r.start), 0);
      totalAddedChars += addedCharCount;
      return {
        id: e.id,
        locationLabel: `${e.sheetName}!${formatA1Address(e.row, e.col)}`,
        addedText,
        addedCharCount,
        revertable: true,
      };
    });
    return { entries, items, sheetCount: touchedSheets.size, totalAddedChars };
  }, [renderTick, sheets, snapshot?.dirty]);

  const activeUnsavedCellKeys = useMemo(() => {
    if (!unsavedHighlightOn || !activeSheet) return undefined;
    const set = new Set<string>();
    for (const e of sheetUnsaved.entries) {
      if (e.sheetId === activeSheet.sheetId) {
        set.add(cellKey(e.row, e.col));
      }
    }
    return set;
  }, [unsavedHighlightOn, activeSheet, sheetUnsaved.entries]);

  const activeFocusedUnsavedCellKey = useMemo(() => {
    if (!unsavedHighlightOn || !activeSheet || !focusedUnsavedId) return null;
    const hit = sheetUnsaved.entries.find((e) => e.id === focusedUnsavedId);
    if (!hit || hit.sheetId !== activeSheet.sheetId) return null;
    return cellKey(hit.row, hit.col);
  }, [unsavedHighlightOn, activeSheet, focusedUnsavedId, sheetUnsaved.entries]);

  // 选中已改动单元格时自动同步聚焦项（便于直接点击「还原此项」）
  useEffect(() => {
    if (!activeSheet) return;
    const key = `${activeSheet.sheetId}::${activeRow}:${activeCol}`;
    if (sheetUnsaved.entries.some((e) => e.id === key)) {
      setFocusedUnsavedId(key);
    }
  }, [activeSheet, activeRow, activeCol, sheetUnsaved.entries]);

  // Canvas 2D 主绘制循环（每次绘制前校准真实 clientWidth/clientHeight，确保 1:1 像素无拉伸）
  const paintCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeLayout || !activeData || loading) return;
    const sc = scrollContainerRef.current;
    if (sc && sc.clientWidth > 0 && sc.clientHeight > 0) {
      viewportSizeRef.current = { width: sc.clientWidth, height: sc.clientHeight };
    }
    activeLayout.setShowHeaders(showHeaders);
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
      autoFilterColRange,
      filteredCols: new Set(activeFilters.keys()),
      showPageBreaks,
      pageOrientation,
      formulaRefHighlights:
        editing && draftText.startsWith("=") ? extractFormulaRefHighlights(draftText) : undefined,
      conditionalVisuals,
      isEditingCell: editing && editSource === "cell",
      unsavedCellKeys: activeUnsavedCellKeys,
      focusedUnsavedCellKey: activeFocusedUnsavedCellKey,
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
    autoFilterColRange,
    activeFilters,
    showPageBreaks,
    pageOrientation,
    editing,
    editSource,
    draftText,
    conditionalVisuals,
    activeUnsavedCellKeys,
    activeFocusedUnsavedCellKey,
  ]);

  useEffect(() => {
    paintCanvasRef.current = paintCanvas;
    paintCanvas();
  }, [paintCanvas, renderTick]);

  // 工作簿路径或重载变化时清空缩略图预取缓存与未保存改动基线
  useEffect(() => {
    sheetThumbPreviewRef.current.clear();
    savedCellOriginalsRef.current.clear();
    setUnsavedHighlightOn(false);
    setFocusedUnsavedId(null);
  }, [path, reloadToken]);

  // 后台轻量预取未打开 Sheet 的前 7×5 单元格用于侧栏缩略图（不拉全量 Tile，不阻塞主表渲染）
  useEffect(() => {
    if (loading || !snapshot || sheets.length <= 1) return;
    let alive = true;
    const targets = sheets.slice(0, 20).filter((s) => {
      const model = dataModelsRef.current.get(s.sheetId);
      if (model?.isTileLoaded(0, 0)) return false;
      return !sheetThumbPreviewRef.current.has(s.sheetId);
    });
    if (targets.length === 0) return;

    void (async () => {
      let updated = false;
      for (const s of targets) {
        if (!alive) return;
        try {
          const maxR = Math.min(6, Math.max(0, (s.rowCount || 7) - 1));
          const maxC = Math.min(4, Math.max(0, (s.colCount || 5) - 1));
          const { range } = await readXlsxSessionRange({
            relPath: path,
            sheetId: s.sheetId,
            startRow: 0,
            endRow: maxR,
            startCol: 0,
            endCol: maxC,
          });
          if (!alive) return;
          const cellMap = new Map<string, string>();
          for (const c of range.cells) {
            const txt = cellToEditText(c).trim().slice(0, 14);
            if (txt) cellMap.set(`${c.row}:${c.col}`, txt);
          }
          const rows: string[][] = [];
          const rowLimit = Math.min(7, Math.max(1, s.rowCount || 7));
          const colLimit = Math.min(5, Math.max(1, s.colCount || 5));
          for (let r = 0; r < rowLimit; r += 1) {
            const rowCells: string[] = [];
            let hasAny = false;
            for (let c = 0; c < colLimit; c += 1) {
              const txt = cellMap.get(`${r}:${c}`) ?? "";
              if (txt) hasAny = true;
              rowCells.push(txt);
            }
            if (hasAny || r < 4) rows.push(rowCells);
          }
          sheetThumbPreviewRef.current.set(s.sheetId, rows);
          updated = true;
        } catch {
          // 单表预取失败不影响主界面，标记空数组避免重复请求
          sheetThumbPreviewRef.current.set(s.sheetId, []);
        }
      }
      if (alive && updated) setThumbPrefetchTick((n) => n + 1);
    })();

    return () => {
      alive = false;
    };
  }, [loading, snapshot, path, sheets]);

  // 发布各 Sheet 迷你表格缩略图数据到左侧栏「缩览」面板
  useEffect(() => {
    if (loading || !snapshot || sheets.length === 0) {
      sheetNavStore.clear(path);
      return;
    }
    const items: SheetThumbItem[] = sheets.map((s) => {
      const model = dataModelsRef.current.get(s.sheetId);
      let previewRows: string[][];
      if (model?.isTileLoaded(0, 0)) {
        previewRows = [];
        const maxR = Math.min(7, Math.max(1, s.rowCount || 7));
        const maxC = Math.min(5, Math.max(1, s.colCount || 5));
        for (let r = 0; r < maxR; r += 1) {
          const rowCells: string[] = [];
          let hasAny = false;
          for (let c = 0; c < maxC; c += 1) {
            const cell = model.getCell(r, c);
            const txt = cell ? cellToEditText(cell).trim().slice(0, 14) : "";
            if (txt) hasAny = true;
            rowCells.push(txt);
          }
          if (hasAny || r < 4) previewRows.push(rowCells);
        }
        sheetThumbPreviewRef.current.set(s.sheetId, previewRows);
      } else {
        previewRows = sheetThumbPreviewRef.current.get(s.sheetId) ?? [];
      }
      return {
        id: s.sheetId,
        name: s.name,
        rowCount: s.rowCount,
        colCount: s.colCount,
        previewRows,
      };
    });
    sheetNavStore.set({
      path,
      sheets: items,
      activeSheetId: activeSheet?.sheetId ?? sheets[0]?.sheetId ?? "",
      onSelectSheet: (sid) => {
        setActiveSheetId(sid);
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
          scrollContainerRef.current.scrollLeft = 0;
          scrollPosRef.current = { left: 0, top: 0 };
        }
      },
    });
  }, [loading, snapshot, path, sheets, activeSheet?.sheetId, renderTick, thumbPrefetchTick]);

  useEffect(() => () => {
    sheetNavStore.clear(path);
  }, [path]);

  // 覆盖式 Ribbon 展开时，公式栏 + 列头 + 冻结行作为整体紧随工具栏下移，
  // 同时等量补偿非冻结可滚动区的 scrollTop，确保下方可滚动行不跳动且向上滚动可完整露出首行。
  useLayoutEffect(() => {
    const prev = prevRibbonOverlayHeightRef.current;
    const next = ribbonOverlayHeight;
    if (Math.abs(prev - next) < 0.5) return;
    const sc = scrollContainerRef.current;
    if (sc) {
      const targetTop = Math.max(0, sc.scrollTop + (next - prev));
      sc.scrollTop = targetTop;
      scrollPosRef.current = { left: sc.scrollLeft, top: sc.scrollTop };
      if (sc.clientWidth > 0 && sc.clientHeight > 0) {
        viewportSizeRef.current = { width: sc.clientWidth, height: sc.clientHeight };
      }
      paintCanvasRef.current?.();
    }
    prevRibbonOverlayHeightRef.current = next;
  }, [ribbonOverlayHeight]);

  // 核心事务提交（后端拒绝立即回滚，绝不留幽灵值）
  const commitPatches = useCallback(
    async (patches: XlsxCellPatch[], rollbackText?: string) => {
      if (!snapshot || !activeData || patches.length === 0) return;
      setErrorMsg(null);
      // 记录首次编辑前的已保存单元格基线，用于审阅「未保存改动」高亮与单格还原
      for (const patch of patches) {
        const key = `${patch.sheetId}::${patch.row}:${patch.col}`;
        if (!savedCellOriginalsRef.current.has(key)) {
          const model = dataModelsRef.current.get(patch.sheetId);
          const prevCell = model?.getCell(patch.row, patch.col);
          const beforeText = prevCell ? cellToEditText(prevCell) : "";
          const sheetName =
            snapshot.overview.sheets.find((s) => s.sheetId === patch.sheetId)?.name ?? patch.sheetId;
          savedCellOriginalsRef.current.set(key, {
            sheetId: patch.sheetId,
            sheetName,
            row: patch.row,
            col: patch.col,
            beforeText,
          });
        }
      }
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
        scrollPosRef.current = { left: sc.scrollLeft, top: sc.scrollTop };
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
      setEditSource("cell");
      if (val !== prevText) {
        const patch = normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, val);
        void commitPatches([patch], prevText);
        // 自动换行或显式多行文本时自动撑开行高，防止内容被裁切
        const cellStyleIdx = activeData.getCell(activeRow, activeCol)?.styleIndex;
        const cellStyle = cellStyleIdx !== undefined && cellStyleIdx >= 0 ? styles[cellStyleIdx] : undefined;
        if (activeLayout && (val.includes("\n") || cellStyle?.wrapText)) {
          const colPx = Math.max(48, activeLayout.getColWidth(activeCol));
          const explicitLines = val.split("\n");
          const unitsPerLine = Math.max(4, Math.floor((colPx - 12) / 7.5));
          const wrappedLines = explicitLines.reduce((sum, line) => {
            let units = 0;
            for (let i = 0; i < line.length; i += 1) {
              units += line.charCodeAt(i) > 0x2e7f ? 1.75 : 1.0;
            }
            return sum + Math.max(1, Math.ceil(units / unitsPerLine));
          }, 0);
          const neededPx = Math.min(320, Math.max(24, wrappedLines * 20 + 8));
          if (neededPx > activeLayout.getRowHeight(activeRow) + 2) {
            activeLayout.setRowHeight(activeRow, neededPx);
            bumpRender();
            const ptHeight = Number(((neededPx * 3) / 4).toFixed(1));
            void setXlsxLayout({
              relPath: path,
              sheetId: activeSheet.sheetId,
              rowHeights: { [String(activeRow)]: ptHeight },
            })
              .then((snap) => {
                syncXlsxRustSession(path, snap);
                setSnapshot(snap);
              })
              .catch(() => {});
          }
        }
      }
      if (move === "down") selectSingleCell(activeRow + 1, activeCol);
      else if (move === "right") selectSingleCell(activeRow, activeCol + 1);
      else if (move === "left") selectSingleCell(activeRow, activeCol - 1);
    },
    [path, activeSheet, activeData, activeLayout, activeRow, activeCol, draftText, styles, commitPatches, selectSingleCell, bumpRender],
  );

  const cancelInlineEdit = useCallback(() => {
    if (activeData) {
      setDraftText(cellToEditText(activeData.getCell(activeRow, activeCol)));
    }
    setEditing(false);
    setEditSource("cell");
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
    if (!snapshot?.canUndo || !activeData || !activeSheet) return;
    setErrorMsg(null);
    try {
      const res = await undoXlsxSession(path);
      syncXlsxRustSession(path, res.session);
      setSnapshot(res.session);
      const updatedSheet = res.session.overview.sheets.find((s) => s.sheetId === activeSheet.sheetId);
      if (updatedSheet) activeData.setMerges(updatedSheet.merges);
      activeData.applyAffected(res.affectedCells);
      bumpRender();
      void refreshProposals();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "UNDO_FAILED"}] ${err.message}` : String(e));
    }
  }, [path, snapshot, activeData, activeSheet, bumpRender, refreshProposals]);

  const handleRedo = useCallback(async () => {
    if (!snapshot?.canRedo || !activeData || !activeSheet) return;
    setErrorMsg(null);
    try {
      const res = await redoXlsxSession(path);
      syncXlsxRustSession(path, res.session);
      setSnapshot(res.session);
      const updatedSheet = res.session.overview.sheets.find((s) => s.sheetId === activeSheet.sheetId);
      if (updatedSheet) activeData.setMerges(updatedSheet.merges);
      activeData.applyAffected(res.affectedCells);
      bumpRender();
      void refreshProposals();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrorMsg(err?.message ? `[${err.code ?? "REDO_FAILED"}] ${err.message}` : String(e));
    }
  }, [path, snapshot, activeData, activeSheet, bumpRender, refreshProposals]);

  const persistSheetLayout = useCallback(
    async (opts: {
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
    }) => {
      if (!activeSheet) return;
      try {
        const snap = await setXlsxLayout({
          relPath: path,
          sheetId: activeSheet.sheetId,
          ...opts,
        });
        syncXlsxRustSession(path, snap);
        setSnapshot(snap);
      } catch {
        // 布局同步失败不阻断当前视图渲染
      }
    },
    [path, activeSheet],
  );

  const handleSave = useCallback(async () => {
    if (!snapshot || isExternalSessionSaving(path)) return;
    setErrorMsg(null);
    setConflictActive(false);
    const outcome = await saveExternalSession(path);
    if (outcome.ok) {
      setSavedOnce(true);
      savedCellOriginalsRef.current.clear();
      setUnsavedHighlightOn(false);
      setFocusedUnsavedId(null);
      const updated = getXlsxV2Session(path)?.rustSnapshot;
      if (updated) setSnapshot(updated);
      bumpRender();
    } else {
      if (outcome.conflict) setConflictActive(true);
      setErrorMsg(outcome.message);
    }
  }, [path, snapshot]);

  const handleMutateGrid = useCallback(
    async (axis: "row" | "col", delta: number) => {
      if (!activeSheet || !activeData || !activeLayout) return;
      const atIndex = axis === "row" ? activeRow : activeCol;
      setErrorMsg(null);
      try {
        const snap = await mutateXlsxGrid({
          relPath: path,
          sheetId: activeSheet.sheetId,
          axis,
          atIndex,
          delta,
        });
        syncXlsxRustSession(path, snap);
        setSnapshot(snap);
        const updatedSheet = snap.overview.sheets.find((s) => s.sheetId === activeSheet.sheetId);
        if (updatedSheet) {
          activeData.clear();
          activeData.setMerges(updatedSheet.merges);
          const r0 = activeLayout.rowAtY(scrollPosRef.current.top);
          const r1 = activeLayout.rowAtY(scrollPosRef.current.top + viewportSizeRef.current.height);
          const c0 = activeLayout.colAtX(scrollPosRef.current.left);
          const c1 = activeLayout.colAtX(scrollPosRef.current.left + viewportSizeRef.current.width);
          await ensureTilesLoaded(
            updatedSheet,
            r0,
            Math.max(r1, r0 + TILE_ROWS - 1),
            c0,
            Math.max(c1, c0 + TILE_COLS - 1),
          );
        }
        setNoticeMsg(
          `${delta > 0 ? "已插入" : "已删除"}${axis === "row" ? `第 ${atIndex + 1} 行` : `第 ${colIndexToLetters0(atIndex)} 列`}（相关公式引用与合并区已自动移位）`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "MUTATE_GRID_FAILED"}] ${err.message}` : String(e));
      }
    },
    [path, activeSheet, activeData, activeLayout, activeRow, activeCol, ensureTilesLoaded],
  );

  // 剪贴板 & 选区操作（双向支持 HTML + TSV）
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
    [activeData, activeSheet, selections, commitPatches],
  );

  const handlePasteFromClipboard = useCallback(
    async (valuesOnly = false) => {
      if (!activeSheet) return;
      try {
        const text = await navigator.clipboard?.readText();
        if (!text) return;
        const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
        if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
        const matrix = lines.map((l) => l.split("\t"));
        const patches = buildMatrixPastePatches(activeSheet.sheetId, activeRow, activeCol, matrix, {
          valuesOnly,
        });
        if (patches.length > 0) {
          setLastPaste({ sheetId: activeSheet.sheetId, startRow: activeRow, startCol: activeCol, matrix });
          void commitPatches(patches);
        }
      } catch {
        setNoticeMsg("请直接使用 ⌘V 粘贴剪贴板内容");
      }
    },
    [activeSheet, activeRow, activeCol, commitPatches],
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

  const handleHideAxis = useCallback(
    (axis: "row" | "col") => {
      if (!activeLayout) return;
      if (axis === "row") {
        const next = new Set(activeLayout.getHiddenRows());
        const sel = selections[0] ?? { startRow: activeRow, endRow: activeRow, startCol: activeCol, endCol: activeCol };
        for (let r = sel.startRow; r <= sel.endRow; r += 1) next.add(r);
        const list = Array.from(next).sort((a, b) => a - b);
        activeLayout.setHiddenRows(list);
        bumpRender();
        void persistSheetLayout({ hiddenRows: list });
      } else {
        const next = new Set(activeLayout.getHiddenCols());
        const sel = selections[0] ?? { startRow: activeRow, endRow: activeRow, startCol: activeCol, endCol: activeCol };
        for (let c = sel.startCol; c <= sel.endCol; c += 1) next.add(c);
        const list = Array.from(next).sort((a, b) => a - b);
        activeLayout.setHiddenCols(list);
        bumpRender();
        void persistSheetLayout({ hiddenCols: list });
      }
    },
    [activeLayout, selections, activeRow, activeCol, bumpRender, persistSheetLayout],
  );

  const handleUnhideAll = useCallback(
    (axis: "row" | "col") => {
      if (!activeLayout) return;
      if (axis === "row") {
        activeLayout.setHiddenRows([]);
        bumpRender();
        void persistSheetLayout({ hiddenRows: [] });
      } else {
        activeLayout.setHiddenCols([]);
        bumpRender();
        void persistSheetLayout({ hiddenCols: [] });
      }
    },
    [activeLayout, bumpRender, persistSheetLayout],
  );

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
      const nextPx = Math.min(420, Math.ceil(maxW));
      activeLayout.setColWidth(col, nextPx);
      bumpRender();
      const excelWidth = Number(Math.max(4, (nextPx - 8) / 7.5).toFixed(2));
      void persistSheetLayout({ colWidths: { [String(col)]: excelWidth } });
    },
    [activeLayout, activeData, bumpRender, persistSheetLayout],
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
    const { sx, sy } = getLocalCoords(e);
    // 忽略原生滚动条轨道上的点击，防止拖动滚动条误触发单元格框选
    const sc = scrollContainerRef.current;
    if (sc && (sx >= sc.clientWidth || sy >= sc.clientHeight)) return;
    // S4 · 编辑公式时点击画布单元格自动插入 A1 坐标（Excel 点击引用交互）
    if (editing && draftText.startsWith("=")) {
      const hitRef = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
      if (hitRef && !(hitRef.row === activeRow && hitRef.col === activeCol)) {
        e.preventDefault();
        const anchor = activeData.resolveAnchor(hitRef.row, hitRef.col);
        const refA1 = formatA1Address(anchor.row, anchor.col);
        setDraftText((prev) => `${prev}${refA1}`);
        return;
      }
    }
    if (editing) commitInlineEdit("none");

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

    // 7. 普通单元格点击 / 拖选（点击网格取消图表选中；若命中自动筛选下拉按钮则弹出筛选浮层）
    setSelectedChartId(null);
    const hit = activeLayout.hitCell(sx, sy, scrollPosRef.current.left, scrollPosRef.current.top);
    if (!hit) return;
    if (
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
    // 立即将焦点交给常驻可编辑 <textarea> 代理，确保 macOS WKWebView 中文拼音 IME 首键直达且候选框精准定位
    e.preventDefault();
    gridInputRef.current?.focus({ preventScroll: true });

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
    // 1. 双击填充柄（+）：自动向下填充至相邻非空列末尾（Excel / GenOffice 高频手势）
    if (selections[0] && activeSheet && isHitFillHandle(sx, sy)) {
      e.preventDefault();
      const src = selections[0];
      const maxScanRow = Math.max(activeSheet.rowCount + 50, src.endRow + 200);
      const hasData = (r: number, c: number) => {
        if (c < 0) return false;
        const cell = activeData.getCell(r, c);
        return Boolean(cell && (cell.formula || cell.value.kind !== "empty"));
      };
      const guideCol =
        src.startCol > 0 && hasData(src.endRow + 1, src.startCol - 1)
          ? src.startCol - 1
          : hasData(src.endRow + 1, src.endCol + 1)
            ? src.endCol + 1
            : -1;
      if (guideCol >= 0) {
        let lastRow = src.endRow;
        while (lastRow + 1 < maxScanRow && hasData(lastRow + 1, guideCol)) {
          lastRow += 1;
        }
        if (lastRow > src.endRow) {
          const target: GridRange = {
            startRow: src.startRow,
            endRow: lastRow,
            startCol: src.startCol,
            endCol: src.endCol,
          };
          const patches = buildFillHandlePatches(activeSheet.sheetId, activeData, src, target);
          if (patches.length > 0) {
            setSelections([target]);
            void commitPatches(patches);
            setNoticeMsg(`已自动向下填充至第 ${lastRow + 1} 行（共 ${patches.length} 格）`);
          }
          return;
        }
      }
    }
    // 2. 双击列头边线：自适应列宽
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
    // 立即将焦点交给常驻可编辑 <textarea> 代理，确保 macOS WKWebView 中文拼音 IME 首键直达且候选框精准定位
    e.preventDefault();
    gridInputRef.current?.focus({ preventScroll: true });
    selectSingleCell(anchor.row, anchor.col);
    setEditSource("cell");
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

  // Agent 点击单元格引用（如 `Sheet1!B2:D10`）时跨表跳转定位并高亮选区
  useEffect(() => {
    const onJumpRef = (ev: Event) => {
      const detail = (ev as CustomEvent<{ path?: string; sheetName?: string; rangeA1?: string }>).detail;
      if (!detail?.rangeA1 || !snapshot) return;
      if (detail.path && detail.path !== path) return;
      let targetSheetId = activeSheetId;
      if (detail.sheetName) {
        const matched = snapshot.overview.sheets.find(
          (s) => s.name === detail.sheetName || s.name.toLowerCase() === detail.sheetName!.toLowerCase(),
        );
        if (matched) {
          targetSheetId = matched.sheetId;
          if (matched.sheetId !== activeSheetId) {
            setActiveSheetId(matched.sheetId);
          }
        }
      }
      const parts = detail.rangeA1.toUpperCase().split(":");
      const p0 = parseA1Address(parts[0] ?? "");
      if (!p0) return;
      const p1 = parseA1Address(parts[1] ?? parts[0] ?? "") ?? p0;
      const range: GridRange = {
        startRow: Math.min(p0.row, p1.row),
        endRow: Math.max(p0.row, p1.row),
        startCol: Math.min(p0.col, p1.col),
        endCol: Math.max(p0.col, p1.col),
      };
      setActiveRow(range.startRow);
      setActiveCol(range.startCol);
      setSelections([range]);
      const scrollToTarget = () => {
        const layout = layoutsRef.current.get(targetSheetId) ?? activeLayout;
        const sc = scrollContainerRef.current;
        if (layout && sc) {
          const top = Math.max(0, layout.rowTop(range.startRow) - 48);
          const left = Math.max(0, layout.colLeft(range.startCol) - 48);
          sc.scrollTo({ top, left, behavior: "smooth" });
          scrollPosRef.current = { left, top };
        }
        bumpRender();
      };
      if (targetSheetId !== activeSheetId) {
        requestAnimationFrame(() => requestAnimationFrame(scrollToTarget));
      } else {
        scrollToTarget();
      }
      setNoticeMsg(`已定位至 ${detail.sheetName ? `${detail.sheetName}!` : ""}${detail.rangeA1}`);
    };
    window.addEventListener("binder:xlsx-jump-ref", onJumpRef);
    return () => window.removeEventListener("binder:xlsx-jump-ref", onJumpRef);
  }, [snapshot, path, activeSheetId, activeLayout, bumpRender]);

  // DiffCore P2：注册 sheet 宿主适配器，按 sheetId/sheetName + rangeA1 原生定位并广播就绪信号
  useEffect(() => {
    return registerDiffHostAdapter({
      hostKind: "sheet",
      previewMode: "isolated_overlay",
      isReady: (relPath: string) => relPath === path && Boolean(snapshot),
      onReady: (listener) => subscribeDiffHostReady("sheet", listener),
      locate: async (relPath: string, anchor: DiffAnchor): Promise<LocateOutcome> => {
        if (relPath !== path || !snapshot) {
          return { status: "host_unavailable", reason: "ready_timeout" };
        }
        if (anchor.kind === "document_scope") {
          return { status: "located_document", domain: anchor.domain };
        }
        if (anchor.kind !== "sheet_range") {
          return { status: "located_document" };
        }
        const matchedSheet = snapshot.overview.sheets.find(
          (s) =>
            s.sheetId === anchor.sheetId
            || s.name === anchor.sheetName
            || s.name.toLowerCase() === anchor.sheetName.toLowerCase(),
        );
        if (!matchedSheet) {
          return {
            status: "anchor_lost",
            triedTargets: [`${anchor.sheetName || anchor.sheetId}!${anchor.rangeA1}`],
          };
        }
        const parts = anchor.rangeA1.toUpperCase().split(":");
        const p0 = parseA1Address(parts[0] ?? "");
        if (!p0) {
          return {
            status: "anchor_lost",
            triedTargets: [`${matchedSheet.name}!${anchor.rangeA1}`],
          };
        }
        window.dispatchEvent(
          new CustomEvent("binder:xlsx-jump-ref", {
            detail: { path, sheetName: matchedSheet.name, rangeA1: anchor.rangeA1 },
          }),
        );
        return { status: "located", resolvedTarget: `${matchedSheet.name}!${anchor.rangeA1}` };
      },
    });
  }, [path, snapshot]);

  useEffect(() => {
    if (!snapshot) return;
    notifyDiffHostReady("sheet", path);
  }, [path, snapshot]);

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

  // 承接 macOS 原生菜单广播的 binder:select-all（⌘A），在非单元格编辑态全选当前工作表。
  useEffect(() => {
    const onMenuSelectAll = (event: Event) => {
      if (editing || !activeLayout || !activeData) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement) {
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
        if (active.closest('[role="dialog"], [role="alertdialog"], [contenteditable="true"]')) return;
      }
      event.preventDefault();
      setSelections([
        {
          startRow: 0,
          startCol: 0,
          endRow: Math.max(0, (activeSheet?.rowCount ?? 1) - 1),
          endCol: Math.max(0, (activeSheet?.colCount ?? 1) - 1),
        },
      ]);
      bumpRender();
    };
    window.addEventListener("binder:select-all", onMenuSelectAll);
    return () => window.removeEventListener("binder:select-all", onMenuSelectAll);
  }, [editing, activeLayout, activeData, activeSheet?.rowCount, activeSheet?.colCount, bumpRender]);

  // 网格键盘导航（支持 Shift+方向扩选、⌘/Ctrl+方向跳至数据边界、⌘A 全选；字符输入与中文 IME 由常驻 CellInlineEditor 原生承接）
  const handleGridKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (editing || !activeLayout || !activeData) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.key === "Process") {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (e.altKey) return;

    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelections([
        {
          startRow: 0,
          startCol: 0,
          endRow: Math.max(0, (activeSheet?.rowCount ?? 1) - 1),
          endCol: Math.max(0, (activeSheet?.colCount ?? 1) - 1),
        },
      ]);
      bumpRender();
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
        const target = mod
          ? findDataBoundary(activeData, activeLayout.rowCount, activeLayout.colCount, focusR, focusC, dr, dc)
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
      selectSingleCell(activeRow + dr, activeCol + dc);
      return;
    }

    if (mod) return;

    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      selectSingleCell(activeRow, activeCol + 1);
    } else if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      selectSingleCell(activeRow, activeCol - 1);
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      setEditSource("cell");
      setDraftText(cellToEditText(activeData.getCell(activeRow, activeCol)));
      setEditing(true);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      handleClearSelection();
    } else if (e.key === "Escape") {
      setClipboardRange(null);
      setFindOpen(false);
      setLastPaste(null);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLElement>) => {
    if (editing || !activeSheet) return;
    const html = e.clipboardData?.getData("text/html") ?? "";
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const htmlMatrix = parseHtmlTableToMatrix(html);
    if (!htmlMatrix && !text) return;
    e.preventDefault();
    if (htmlMatrix) {
      const patches = buildMatrixPastePatches(activeSheet.sheetId, activeRow, activeCol, htmlMatrix);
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
    const matrix = lines.map((l) => l.split("\t"));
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
    if (currentSheetKey) {
      setActiveFiltersBySheet((prev) => ({ ...prev, [currentSheetKey]: nextMap }));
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
      setAutoFilterSpecsBySheet((prev) => ({ ...prev, [currentSheetKey]: null }));
      setFilterPopover(null);
      applyFiltersToLayout(new Map(), null);
      void persistSheetLayout({ autoFilterRef: null });
      setNoticeMsg("已关闭自动筛选并恢复全部行显示");
    } else {
      // 智能跳过合并标题行（如 A1:E1 跨列大标题），自动定位首个有效表头行与有效列范围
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
            startCol = nonEmptyCols[0];
            endCol = nonEmptyCols[nonEmptyCols.length - 1];
            fallbackRow = null;
            break;
          }
          if (fallbackRow === null) {
            fallbackRow = r;
            fallbackRange = { startCol: nonEmptyCols[0], endCol: nonEmptyCols[nonEmptyCols.length - 1] };
          }
        }
        if (fallbackRow !== null && fallbackRange) {
          headerRow = fallbackRow;
          startCol = fallbackRange.startCol;
          endCol = fallbackRange.endCol;
        }
      }
      setAutoFilterSpecsBySheet((prev) => ({
        ...prev,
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
    if (!activeData || !activeSheet) return;
    const hiddenRows =
      autoFilterRow !== null && activeFilters.size > 0
        ? computeHiddenRowsForFilters(
            activeData,
            Math.max(activeSheet.rowCount, 200),
            autoFilterRow,
            activeFilters,
          )
        : undefined;
    const csv = serializeSheetToCsv(
      activeData,
      Math.max(activeSheet.rowCount + 20, 200),
      Math.max(activeSheet.colCount + 4, 30),
      hiddenRows,
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeSheet.name || "sheet"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setNoticeMsg(
      hiddenRows && hiddenRows.size > 0
        ? `已导出当前工作表「${activeSheet.name}」的可见筛选行（已跳过 ${hiddenRows.size} 条隐藏行）为 UTF-8 CSV`
        : `已导出当前工作表「${activeSheet.name}」为 UTF-8 CSV`,
    );
  };

  const handleCiteToAgent = () => {
    if (!activeData || !activeSheet) return;
    const sel = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const rangeLabel = formatSelectionLabel(activeRow, activeCol, sel);
    const displayLabel = `${activeSheet.name}!${rangeLabel}`;
    const tsv = serializeSelectionToTsv(activeData, sel);
    requestReferenceInsert({
      kind: "selection",
      relPath: path,
      blockId: displayLabel,
      text: tsv,
      label: displayLabel,
    });
    const snippet = `引用表格选区 [${path}#${displayLabel}]：\n\`\`\`tsv\n${tsv}\n\`\`\``;
    void navigator.clipboard?.writeText(snippet).catch(() => {});
    setNoticeMsg(`已将选区 ${displayLabel} 注入右侧 AI 对话框（同时已复制 TSV 备选）`);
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
      if (activeSheet && activeData && activeLayout) {
        activeData.clear();
        const r0 = activeLayout.rowAtY(scrollPosRef.current.top);
        const r1 = activeLayout.rowAtY(scrollPosRef.current.top + viewportSizeRef.current.height);
        const c0 = activeLayout.colAtX(scrollPosRef.current.left);
        const c1 = activeLayout.colAtX(scrollPosRef.current.left + viewportSizeRef.current.width);
        await ensureTilesLoaded(activeSheet, r0, Math.max(r1, r0 + TILE_ROWS - 1), c0, Math.max(c1, c0 + TILE_COLS - 1));
      } else if (activeSheet && activeData) {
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
    if (!activeLayout || !activeData) return null;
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
    countLabel: "单元格",
    hideZoom: true,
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
    void persistSheetLayout({
      freezeRow: activeLayout.freezeRows,
      freezeCol: activeLayout.freezeCols,
    });
  };

  const selectedChart = useMemo(
    () => (activeSheet ? charts.find((c) => c.sheetId === activeSheet.sheetId && c.id === selectedChartId) ?? null : null),
    [charts, activeSheet, selectedChartId],
  );
  const inAutoFilterRange = Boolean(
    autoFilterSpec !== null &&
      activeRow >= autoFilterSpec.row &&
      activeCol >= autoFilterSpec.startCol &&
      activeCol <= autoFilterSpec.endCol,
  );

  const handleCopyMarkdown = () => {
    if (!activeData || !activeSheet) return;
    const sel = selections[0] ?? { startRow: activeRow, endRow: activeRow, startCol: activeCol, endCol: activeCol };
    const lines: string[] = [];
    const colCount = sel.endCol - sel.startCol + 1;
    for (let r = sel.startRow; r <= sel.endRow; r += 1) {
      const cells: string[] = [];
      for (let c = sel.startCol; c <= sel.endCol; c += 1) {
        const txt = cellToEditText(activeData.getCell(r, c)).replace(/\|/g, "\\|").replace(/\n/g, " ");
        cells.push(txt || " ");
      }
      lines.push(`| ${cells.join(" | ")} |`);
      if (r === sel.startRow) {
        lines.push(`| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`);
      }
    }
    const md = lines.join("\n");
    void navigator.clipboard?.writeText(md).catch(() => {});
    setNoticeMsg(`已将选区 ${addressLabel} 复制为 Markdown 表格`);
  };

  const handleRemoveDuplicates = () => {
    if (!activeData || !activeSheet) return;
    const sel = selections[0] ?? { startRow: 0, endRow: Math.max(activeSheet.rowCount - 1, 0), startCol: 0, endCol: Math.max(activeSheet.colCount - 1, 0) };
    const seen = new Set<string>();
    const patches: XlsxCellPatch[] = [];
    let removed = 0;
    for (let r = sel.startRow; r <= sel.endRow; r += 1) {
      const rowKeyParts: string[] = [];
      let allEmpty = true;
      for (let c = sel.startCol; c <= sel.endCol; c += 1) {
        const t = cellToEditText(activeData.getCell(r, c));
        if (t !== "") allEmpty = false;
        rowKeyParts.push(t);
      }
      if (allEmpty) continue;
      const key = rowKeyParts.join("\u0001");
      if (seen.has(key)) {
        removed += 1;
        for (let c = sel.startCol; c <= sel.endCol; c += 1) {
          patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "clear" });
        }
      } else {
        seen.add(key);
      }
    }
    if (removed === 0) {
      setNoticeMsg("所选区域未发现重复行");
    } else {
      void commitPatches(patches);
      setNoticeMsg(`已清除 ${removed} 行重复数据（⌘Z 可一键撤销）`);
    }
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

  const handleFocusProposal = (dir: "prev" | "next" | "current") => {
    if (pendingProposals.length === 0) return;
    const nextIdx =
      dir === "current"
        ? proposalCursor % pendingProposals.length
        : dir === "next"
          ? (proposalCursor + 1) % pendingProposals.length
          : (proposalCursor - 1 + pendingProposals.length) % pendingProposals.length;
    setProposalCursor(nextIdx);
    const p = pendingProposals[nextIdx]!;
    if (p.sheetId !== activeSheet?.sheetId) {
      setActiveSheetId(p.sheetId);
    }
    const firstPart = p.targetRangeA1.split(":")[0] ?? "A1";
    const parsed = parseA1Address(firstPart);
    if (parsed) selectSingleCell(parsed.row, parsed.col);
    setNoticeMsg(`已定位 AI 提案 ${nextIdx + 1}/${pendingProposals.length}：${p.sheetName}!${p.targetRangeA1}`);
  };

  const handleAcceptAllProposals = async () => {
    for (const p of pendingProposals) {
      await handleAcceptProposal(p.planId);
    }
  };

  const handleRejectAllProposals = async () => {
    for (const p of pendingProposals) {
      await handleRejectProposal(p.planId);
    }
  };

  const focusSheetUnsavedItem = useCallback(
    (id: string) => {
      const entry = sheetUnsaved.entries.find((e) => e.id === id);
      if (!entry) return;
      setUnsavedHighlightOn(true);
      setFocusedUnsavedId(id);
      if (entry.sheetId !== activeSheet?.sheetId) {
        setActiveSheetId(entry.sheetId);
        setActiveRow(entry.row);
        setActiveCol(entry.col);
        setSelections([
          { startRow: entry.row, startCol: entry.col, endRow: entry.row, endCol: entry.col },
        ]);
      } else {
        selectSingleCell(entry.row, entry.col);
      }
    },
    [sheetUnsaved.entries, activeSheet?.sheetId, selectSingleCell],
  );

  const revertSheetUnsavedItem = useCallback(
    (id?: string) => {
      const targetId = id ?? focusedUnsavedId;
      if (!targetId) return;
      const entry = sheetUnsaved.entries.find((e) => e.id === targetId);
      if (!entry) return;
      const patch = normalizeRawInputToPatch(entry.sheetId, entry.row, entry.col, entry.beforeText);
      void commitPatches([patch]);
      if (focusedUnsavedId === targetId) setFocusedUnsavedId(null);
      setNoticeMsg(`已还原 ${entry.sheetName}!${formatA1Address(entry.row, entry.col)}（可 ⌘Z 撤销）`);
    },
    [focusedUnsavedId, sheetUnsaved.entries, commitPatches],
  );

  const sheetUnsavedController = useMemo<UnsavedChangesController>(() => {
    const count = sheetUnsaved.items.length;
    const summaryText =
      count === 0
        ? "暂无未保存改动"
        : `${count} 处单元格改动 · 涉及 ${sheetUnsaved.sheetCount} 个工作表${
            sheetUnsaved.totalAddedChars > 0 ? ` · 新增 +${sheetUnsaved.totalAddedChars} 字` : ""
          }`;
    return {
      hasChanges: Boolean(snapshot?.dirty) && count > 0,
      highlightEnabled: unsavedHighlightOn,
      onToggleHighlight: () => {
        if (count === 0) return;
        setUnsavedHighlightOn((prev) => {
          const next = !prev;
          if (!next) setFocusedUnsavedId(null);
          return next;
        });
      },
      items: sheetUnsaved.items,
      focusedId:
        focusedUnsavedId && sheetUnsaved.items.some((it) => it.id === focusedUnsavedId)
          ? focusedUnsavedId
          : null,
      summaryText,
      onFocusItem: focusSheetUnsavedItem,
      onStep: (delta) => {
        if (sheetUnsaved.items.length === 0) return;
        const idx = sheetUnsaved.items.findIndex((it) => it.id === focusedUnsavedId);
        const nextIdx =
          idx < 0
            ? delta > 0
              ? 0
              : sheetUnsaved.items.length - 1
            : (idx + delta + sheetUnsaved.items.length) % sheetUnsaved.items.length;
        const target = sheetUnsaved.items[nextIdx];
        if (target) focusSheetUnsavedItem(target.id);
      },
      onRevertItem: revertSheetUnsavedItem,
      onSave: () => void handleSave(),
    };
  }, [
    sheetUnsaved,
    snapshot?.dirty,
    unsavedHighlightOn,
    focusedUnsavedId,
    focusSheetUnsavedItem,
    revertSheetUnsavedItem,
    handleSave,
  ]);

  return (
    <div
      className="ed-host sheet-editor"
      data-testid="sheet-editor"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
        background: "var(--bg-page, #F4F1EA)",
      }}
    >
      {/* ED-X-R-16 · Binder 方案 C 卡片分组精工 Ribbon（7 常驻 + 3 动态上下文） */}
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
        unsavedChanges={sheetUnsavedController}
        showFormulaBar={showFormulaBar}
        autoFilterActive={autoFilterRow !== null}
        hasActiveFilters={activeFilters.size > 0}
        inAutoFilterRange={inAutoFilterRange}
        showPageBreaks={showPageBreaks}
        pageOrientation={pageOrientation}
        freezeRows={freezeRows}
        freezeCols={freezeCols}
        zoom={zoom}
        selectionAddress={addressLabel}
        selectedChart={selectedChart}
        pendingProposalsCount={pendingProposals.length}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
        onSave={() => void handleSave()}
        onCopy={() => handleCopy(false)}
        onCut={() => handleCopy(true)}
        onPaste={() => void handlePasteFromClipboard(false)}
        onPasteValuesOnly={() => void handlePasteFromClipboard(true)}
        onPasteTranspose={async () => {
          if (!activeSheet) return;
          try {
            const text = await navigator.clipboard?.readText();
            if (!text) return;
            const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
            if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
            const rawMatrix = lines.map((l) => l.split("\t"));
            const maxCols = Math.max(0, ...rawMatrix.map((r) => r.length));
            const transposed: string[][] = Array.from({ length: maxCols }, (_, c) =>
              rawMatrix.map((r) => r[c] ?? ""),
            );
            const patches = buildMatrixPastePatches(activeSheet.sheetId, activeRow, activeCol, transposed);
            if (patches.length > 0) {
              void commitPatches(patches);
              setNoticeMsg(`已转置粘贴 ${transposed.length} 行 × ${rawMatrix.length} 列`);
            }
          } catch {
            setNoticeMsg("请先复制单元格区域后再执行转置粘贴");
          }
        }}
        onClearSelection={handleClearSelection}
        onClearFormats={handleClearFormats}
        onClearAll={() => {
          if (!activeData || !activeSheet || selections.length === 0) return;
          const patches: XlsxCellPatch[] = [];
          for (const range of selections) {
            for (let r = range.startRow; r <= range.endRow; r += 1) {
              for (let c = range.startCol; c <= range.endCol; c += 1) {
                if (!activeData.isMergeCoveredNonAnchor(r, c)) {
                  patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "clear" });
                }
                patches.push({ sheetId: activeSheet.sheetId, row: r, col: c, op: "set_style", styleIndex: 0 });
              }
            }
          }
          void commitPatches(patches);
        }}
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
        onMutateGrid={(axis, delta) => void handleMutateGrid(axis, delta)}
        onSetRowHeightPrompt={() => {
          if (!activeLayout) return;
          const cur = Math.round(activeLayout.getRowHeight(activeRow));
          const raw = window.prompt(`设置第 ${activeRow + 1} 行高度（像素 14–400）：`, String(cur));
          if (!raw) return;
          const px = Math.max(14, Math.min(400, Number(raw)));
          if (!Number.isFinite(px)) return;
          activeLayout.setRowHeight(activeRow, px);
          bumpRender();
          void persistSheetLayout({ rowHeights: { [String(activeRow)]: Number(((px * 3) / 4).toFixed(1)) } });
        }}
        onSetColWidthPrompt={() => {
          if (!activeLayout) return;
          const cur = Math.round(activeLayout.getColWidth(activeCol));
          const raw = window.prompt(`设置第 ${colIndexToLetters0(activeCol)} 列宽度（像素 28–600）：`, String(cur));
          if (!raw) return;
          const px = Math.max(28, Math.min(600, Number(raw)));
          if (!Number.isFinite(px)) return;
          activeLayout.setColWidth(activeCol, px);
          bumpRender();
          void persistSheetLayout({ colWidths: { [String(activeCol)]: Number(((px - 8) / 7.5).toFixed(2)) } });
        }}
        onToggleHideRow={() => {
          if (!activeLayout || !activeSheet) return;
          const next = Array.from(new Set([...(activeSheet.hiddenRows ?? []), activeRow]));
          activeLayout.setHiddenRows(next);
          bumpRender();
          void persistSheetLayout({ hiddenRows: next });
          setNoticeMsg(`已隐藏第 ${activeRow + 1} 行`);
        }}
        onToggleHideCol={() => {
          if (!activeLayout || !activeSheet) return;
          const next = Array.from(new Set([...(activeSheet.hiddenCols ?? []), activeCol]));
          activeLayout.setHiddenCols(next);
          bumpRender();
          void persistSheetLayout({ hiddenCols: next });
          setNoticeMsg(`已隐藏第 ${colIndexToLetters0(activeCol)} 列`);
        }}
        onUnhideAll={() => {
          if (!activeLayout) return;
          activeLayout.setHiddenRows([]);
          activeLayout.setHiddenCols([]);
          bumpRender();
          void persistSheetLayout({ hiddenRows: [], hiddenCols: [] });
          setNoticeMsg("已取消隐藏全部行和列");
        }}
        onInsertHyperlink={() => {
          if (!activeSheet) return;
          const rawUrl = window.prompt("请输入链接地址（如 https://example.com）：", "https://");
          if (!rawUrl || !rawUrl.trim()) return;
          const url = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
          const label = window.prompt("请输入显示文字（留空则显示链接地址）：", draftText || url) ?? url;
          const safeUrl = url.replace(/"/g, '""');
          const safeLabel = (label.trim() || url).replace(/"/g, '""');
          const formula = `=HYPERLINK("${safeUrl}","${safeLabel}")`;
          void commitPatches([normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, formula)]);
          setNoticeMsg(`已在 ${formatA1Address(activeRow, activeCol)} 插入超链接`);
        }}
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
        onInsertAutoSum={handleAutoSum}
        onInsertFormulaPrefix={(fn) => {
          setDraftText(`=${fn}(`);
          setEditSource("formula_bar");
          setEditing(true);
        }}
        onCheckFormulaErrors={handleCheckFormulaErrors}
        onRecalculate={() => {
          setReloadToken((n) => n + 1);
          setNoticeMsg("已触发工作簿公式重算与刷新");
        }}
        onInsertChart={(kind: SheetChartKind) => {
          if (!activeSheet) return;
          const range = selections[0] ?? { startRow: 0, endRow: 5, startCol: 0, endCol: 1 };
          const label = formatSelectionLabel(activeRow, activeCol, range);
          const id = `chart-${Date.now()}`;
          const created: FloatingChartSpec = {
            id,
            sheetId: activeSheet.sheetId,
            kind,
            title: `${activeSheet.name}!${label}`,
            range,
            x: 120 + (charts.length % 4) * 28,
            y: 64 + (charts.length % 4) * 28,
            width: 380,
            height: 240,
            showLegend: true,
            showDataLabels: false,
            showGridlines: true,
            transpose: false,
            paletteIdx: 0,
          };
          const nextAll = [...charts, created];
          setCharts(nextAll);
          setSelectedChartId(id);
          const sheetCharts: XlsxChartDef[] = nextAll
            .filter((c) => c.sheetId === activeSheet.sheetId)
            .map((c) => ({
              id: c.id,
              kind: c.kind,
              title: c.title,
              rangeRef: `${formatA1Address(c.range.startRow, c.range.startCol)}:${formatA1Address(c.range.endRow, c.range.endCol)}`,
              x: c.x,
              y: c.y,
              width: c.width,
              height: c.height,
              showLegend: c.showLegend !== false,
              showDataLabels: Boolean(c.showDataLabels),
              showGridlines: c.showGridlines !== false,
              transpose: Boolean(c.transpose),
              paletteIdx: c.paletteIdx ?? 0,
            }));
          void persistSheetLayout({ charts: sheetCharts });
        }}
        onUpdateSelectedChart={(patch) => {
          if (!selectedChartId || !activeSheet) return;
          const nextAll = charts.map((c) => (c.id === selectedChartId ? { ...c, ...patch } : c));
          setCharts(nextAll);
          const sheetCharts: XlsxChartDef[] = nextAll
            .filter((c) => c.sheetId === activeSheet.sheetId)
            .map((c) => ({
              id: c.id,
              kind: c.kind,
              title: c.title,
              rangeRef: `${formatA1Address(c.range.startRow, c.range.startCol)}:${formatA1Address(c.range.endRow, c.range.endCol)}`,
              x: c.x,
              y: c.y,
              width: c.width,
              height: c.height,
              showLegend: c.showLegend !== false,
              showDataLabels: Boolean(c.showDataLabels),
              showGridlines: c.showGridlines !== false,
              transpose: Boolean(c.transpose),
              paletteIdx: c.paletteIdx ?? 0,
            }));
          void persistSheetLayout({ charts: sheetCharts });
        }}
        onDeleteSelectedChart={() => {
          if (!selectedChartId || !activeSheet) return;
          const nextAll = charts.filter((c) => c.id !== selectedChartId);
          setCharts(nextAll);
          setSelectedChartId(null);
          const sheetCharts: XlsxChartDef[] = nextAll
            .filter((c) => c.sheetId === activeSheet.sheetId)
            .map((c) => ({
              id: c.id,
              kind: c.kind,
              title: c.title,
              rangeRef: `${formatA1Address(c.range.startRow, c.range.startCol)}:${formatA1Address(c.range.endRow, c.range.endCol)}`,
              x: c.x,
              y: c.y,
              width: c.width,
              height: c.height,
              showLegend: c.showLegend !== false,
              showDataLabels: Boolean(c.showDataLabels),
              showGridlines: c.showGridlines !== false,
              transpose: Boolean(c.transpose),
              paletteIdx: c.paletteIdx ?? 0,
            }));
          void persistSheetLayout({ charts: sheetCharts });
        }}
        onTogglePageBreaks={() => setShowPageBreaks((v) => !v)}
        onTogglePageOrientation={() =>
          setPageOrientation((o) => (o === "portrait" ? "landscape" : "portrait"))
        }
        pageMargin={pageMargin}
        onPageMarginChange={(m) => {
          setPageMargin(m);
          setNoticeMsg(`打印页边距已设为：${m === "narrow" ? "窄" : m === "wide" ? "宽" : "常规"}`);
        }}
        pageSize={pageSize}
        onPageSizeChange={(sz) => {
          setPageSize(sz);
          setNoticeMsg(`打印纸张已设为：${sz}`);
        }}
        printAreaLabel={printAreaLabel}
        onSetPrintArea={() => {
          setPrintAreaLabel(addressLabel);
          setShowPageBreaks(true);
          setNoticeMsg(`已将 ${addressLabel} 设为打印区域并开启分页预览`);
        }}
        onClearPrintArea={() => {
          setPrintAreaLabel(null);
          setNoticeMsg("已清除自定义打印区域");
        }}
        fitToPage={fitToPage}
        onFitToPageChange={(mode) => {
          setFitToPage(mode);
          setNoticeMsg(
            `打印缩放已设为：${
              mode === "fit_width" ? "所有列一页" : mode === "fit_height" ? "所有行一页" : mode === "fit_one" ? "整表一页" : "自动"
            }`,
          );
        }}
        onPrintSheet={() => window.print()}
        onSortAsc={() => handleSort(true)}
        onSortDesc={() => handleSort(false)}
        onToggleAutoFilter={handleToggleAutoFilter}
        onClearFilters={() => {
          applyFiltersToLayout(new Map(), autoFilterRow);
          setNoticeMsg("已清除全部列筛选条件");
        }}
        onFreezeFilterHeader={() => {
          if (autoFilterSpec) applyFreeze(autoFilterSpec.row + 1, 0);
        }}
        onApplyZebraStripes={() => {
          if (!autoFilterSpec || !activeSheet) return;
          const maxR = Math.max(activeSheet.rowCount - 1, autoFilterSpec.row + 1);
          for (let r = autoFilterSpec.row + 1; r <= maxR; r += 2) {
            void handleApplyStyle(
              { bgColor: "#F8F5EC" },
              {
                startRow: r,
                endRow: r,
                startCol: autoFilterSpec.startCol,
                endCol: autoFilterSpec.endCol,
              },
            );
          }
          setNoticeMsg("已对筛选数据区应用暖纸隔行斑马纹");
        }}
        onInsertTotalRow={handleAutoSum}
        onAddConditionalFormat={(preset) => {
          if (!activeSheet) return;
          const range = selections[0] ?? {
            startRow: activeRow,
            endRow: activeRow,
            startCol: activeCol,
            endCol: activeCol,
          };
          const id = `cf-${Date.now()}`;
          const rule: ConditionalFormatRule =
            preset === "data_bar"
              ? { id, sheetId: activeSheet.sheetId, range, kind: "data_bar", color: "#C24A2A" }
              : preset === "color_scale"
                ? {
                    id,
                    sheetId: activeSheet.sheetId,
                    range,
                    kind: "color_scale",
                    lowColor: "#FEE2E2",
                    midColor: "#FEF3C7",
                    highColor: "#DCFCE7",
                  }
                : preset === "highlight_gt_zero"
                  ? {
                      id,
                      sheetId: activeSheet.sheetId,
                      range,
                      kind: "highlight_gt",
                      threshold: 0,
                      bgColor: "#DCFCE7",
                      textColor: "#166534",
                    }
                  : {
                      id,
                      sheetId: activeSheet.sheetId,
                      range,
                      kind: "highlight_lt",
                      threshold: 0,
                      bgColor: "#FEE2E2",
                      textColor: "#991B1B",
                    };
          const nextCfs = [...cfRules, rule];
          setCfRules(nextCfs);
          const sheetCfs: XlsxConditionalFormatDef[] = nextCfs
            .filter((r) => r.sheetId === activeSheet.sheetId)
            .map((r) => ({
              sqref: `${formatA1Address(r.range.startRow, r.range.startCol)}:${formatA1Address(r.range.endRow, r.range.endCol)}`,
              kind: r.kind,
              color: r.kind === "data_bar" ? r.color : undefined,
              lowColor: r.kind === "color_scale" ? r.lowColor : undefined,
              midColor: r.kind === "color_scale" ? r.midColor : undefined,
              highColor: r.kind === "color_scale" ? r.highColor : undefined,
              threshold: r.kind === "highlight_gt" || r.kind === "highlight_lt" ? r.threshold : undefined,
              bgColor: r.kind === "highlight_gt" || r.kind === "highlight_lt" ? r.bgColor : undefined,
              textColor: r.kind === "highlight_gt" || r.kind === "highlight_lt" ? r.textColor : undefined,
            }));
          void persistSheetLayout({ conditionalFormats: sheetCfs });
          setNoticeMsg(`已对 ${formatSelectionLabel(activeRow, activeCol, range)} 应用条件格式（⌘S 持久化到 OOXML）`);
        }}
        onClearConditionalFormats={() => {
          if (!activeSheet) return;
          setCfRules((prev) => prev.filter((r) => r.sheetId !== activeSheet.sheetId));
          void persistSheetLayout({ conditionalFormats: [] });
          setNoticeMsg("已清除当前工作表全部条件格式");
        }}
        onSetDataValidation={() => {
          if (!activeSheet) return;
          const range = selections[0] ?? {
            startRow: activeRow,
            endRow: activeRow,
            startCol: activeCol,
            endCol: activeCol,
          };
          const raw = window.prompt("请输入下拉选项（用英文逗号或中文逗号分隔）：", "进行中,已完成,待确认");
          if (!raw) return;
          const options = raw
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (options.length === 0) return;
          const nextRule: DataValidationRule = {
            id: `dv-${Date.now()}`,
            sheetId: activeSheet.sheetId,
            range,
            options,
          };
          const nextAll = [
            ...dvRules.filter(
              (r) => r.sheetId !== activeSheet.sheetId || !rangeContainsCell(r.range, activeRow, activeCol),
            ),
            nextRule,
          ];
          setDvRules(nextAll);
          const sheetDvs = nextAll
            .filter((r) => r.sheetId === activeSheet.sheetId)
            .map((r) => ({
              sqref: `${formatA1Address(r.range.startRow, r.range.startCol)}:${formatA1Address(r.range.endRow, r.range.endCol)}`,
              options: r.options,
            }));
          void persistSheetLayout({ dataValidations: sheetDvs });
          setNoticeMsg(`已为 ${formatSelectionLabel(activeRow, activeCol, range)} 设置下拉列表验证（${options.length} 项）`);
        }}
        onClearDataValidations={() => {
          if (!activeSheet) return;
          setDvRules((prev) => prev.filter((r) => r.sheetId !== activeSheet.sheetId));
          void persistSheetLayout({ dataValidations: [] });
          setNoticeMsg("已清除当前工作表全部数据验证规则");
        }}
        onRemoveDuplicates={handleRemoveDuplicates}
        onExportCsv={handleExportCsv}
        onCopyMarkdown={handleCopyMarkdown}
        onCiteToAgent={handleCiteToAgent}
        onToggleGridlines={() => setShowGridlines((v) => !v)}
        onToggleHeaders={() => setShowHeaders((v) => !v)}
        onToggleFormulas={() => setShowFormulas((v) => !v)}
        onToggleFormulaBar={() => setShowFormulaBar((v) => !v)}
        onFreezeTopRow={() => applyFreeze(1, 0)}
        onFreezeFirstCol={() => applyFreeze(0, 1)}
        onFreezeAtActive={() => applyFreeze(activeRow, activeCol)}
        onUnfreeze={() => applyFreeze(0, 0)}
        onZoomChange={applyZoom}
        onZoomToSelection={() => {
          if (!activeLayout) return;
          const sel = selections[0] ?? { startRow: activeRow, endRow: activeRow, startCol: activeCol, endCol: activeCol };
          let selW = 0;
          for (let c = sel.startCol; c <= sel.endCol; c += 1) {
            selW += activeLayout.getColWidth(c) / zoom;
          }
          const availW = Math.max(200, viewportSizeRef.current.width - activeLayout.headerWidth - 40);
          const next = Math.max(0.5, Math.min(2.0, availW / Math.max(80, selW)));
          applyZoom(next);
          setNoticeMsg(`已缩放到选区 ${addressLabel}（${Math.round(next * 100)}%）`);
        }}
        onOpenFind={() => setFindOpen(true)}
        onFocusProposal={handleFocusProposal}
        onAcceptCurrentProposal={() => {
          const p = pendingProposals[proposalCursor % Math.max(pendingProposals.length, 1)];
          if (p) void handleAcceptProposal(p.planId);
        }}
        onRejectCurrentProposal={() => {
          const p = pendingProposals[proposalCursor % Math.max(pendingProposals.length, 1)];
          if (p) void handleRejectProposal(p.planId);
        }}
        onAcceptAllProposals={() => void handleAcceptAllProposals()}
        onRejectAllProposals={() => void handleRejectAllProposals()}
        onAskAgentAboutProposal={() => {
          const p = pendingProposals[proposalCursor % Math.max(pendingProposals.length, 1)];
          if (p) {
            requestReferenceInsert({
              kind: "selection",
              relPath: path,
              blockId: `${p.sheetName}!${p.targetRangeA1}`,
              text: `关于 AI 提案（${p.sheetName}!${p.targetRangeA1}）：${p.summary}`,
              label: `提案 ${p.sheetName}!${p.targetRangeA1}`,
            });
            setNoticeMsg(`已将提案 ${p.sheetName}!${p.targetRangeA1} 注入右侧 Agent 对话框`);
          }
        }}
        onNotice={(msg) => setNoticeMsg(msg)}
        onRibbonOverlayHeightChange={setRibbonOverlayHeight}
      />

      {/* 覆盖式 Ribbon 固定模块联动占位：将公式栏、列头与冻结行整体紧贴工具栏底边下移，配合 scrollTop 补偿共同覆盖可滚动区 */}
      {ribbonOverlayHeight > 0 && (
        <div style={{ height: ribbonOverlayHeight, flexShrink: 0 }} aria-hidden="true" />
      )}

      {/* M1 · 名称框 + fx 公式编辑栏 */}
      {showFormulaBar && (
        <FormulaBar
          addressLabel={addressLabel}
          value={draftText}
          editing={editing}
          onValueChange={(next) => setDraftText(next)}
          onCommit={(nextVal) => commitInlineEdit("none", nextVal)}
          onCancel={cancelInlineEdit}
          onFocusEdit={() => {
            setEditSource("formula_bar");
            setEditing(true);
          }}
          onJumpToAddress={(raw) => {
            const parsed = parseA1Address(raw);
            if (!parsed) return false;
            selectSingleCell(parsed.row, parsed.col);
            return true;
          }}
        />
      )}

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
        onLocate={(proposal) => {
          window.dispatchEvent(
            new CustomEvent("binder:xlsx-jump-ref", {
              detail: { path, sheetName: proposal.sheetName, rangeA1: proposal.targetRangeA1 },
            }),
          );
        }}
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
                top: 0,
                left: 0,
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
                let kind: GridContextMenuKind = "cell";
                if (activeLayout && showHeaders) {
                  const { sx, sy } = getLocalCoords(e);
                  if (sy < activeLayout.headerHeight && sx >= activeLayout.headerWidth) {
                    kind = "col_header";
                  } else if (sx < activeLayout.headerWidth && sy >= activeLayout.headerHeight) {
                    kind = "row_header";
                  }
                }
                setContextMenu({ x: e.clientX, y: e.clientY, kind });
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
                selectedChartId={selectedChartId}
                onSelectChart={(id) => setSelectedChartId(id)}
                onUpdateChart={(id, patch, commit = true) => {
                  const nextCharts = charts.map((c) => (c.id === id ? { ...c, ...patch } : c));
                  setCharts(nextCharts);
                  if (!commit) return;
                  const sheetCharts: XlsxChartDef[] = nextCharts
                    .filter((c) => c.sheetId === activeSheet.sheetId)
                    .map((c) => ({
                      id: c.id,
                      kind: c.kind,
                      title: c.title,
                      rangeRef: `${formatA1Address(c.range.startRow, c.range.startCol)}:${formatA1Address(c.range.endRow, c.range.endCol)}`,
                      x: c.x,
                      y: c.y,
                      width: c.width,
                      height: c.height,
                      paletteIdx: c.paletteIdx,
                      showDataLabels: c.showDataLabels,
                      showLegend: c.showLegend,
                      showGridlines: c.showGridlines,
                      transpose: c.transpose,
                    }));
                  void persistSheetLayout({ charts: sheetCharts });
                }}
                onRemoveChart={(id) => {
                  const nextCharts = charts.filter((c) => c.id !== id);
                  setCharts(nextCharts);
                  if (selectedChartId === id) setSelectedChartId(null);
                  const sheetCharts: XlsxChartDef[] = nextCharts
                    .filter((c) => c.sheetId === activeSheet.sheetId)
                    .map((c) => ({
                      id: c.id,
                      kind: c.kind,
                      title: c.title,
                      rangeRef: `${formatA1Address(c.range.startRow, c.range.startCol)}:${formatA1Address(c.range.endRow, c.range.endCol)}`,
                      x: c.x,
                      y: c.y,
                      width: c.width,
                      height: c.height,
                      paletteIdx: c.paletteIdx,
                      showDataLabels: c.showDataLabels,
                      showLegend: c.showLegend,
                      showGridlines: c.showGridlines,
                      transpose: c.transpose,
                    }));
                  void persistSheetLayout({ charts: sheetCharts });
                }}
              />
            )}

            {/* M3 · 常驻同节点 IME 安全格内编辑器（Google Sheets / Univer 范式，零焦点切换/零中文首字母脱落） + M4 公式自动补全 */}
            <CellInlineEditor
              inputRef={gridInputRef}
              rect={editorRect}
              visible={editing && editSource === "cell" && Boolean(editorRect)}
              value={draftText}
              address={formatA1Address(activeRow, activeCol)}
              style={activeCellStyle}
              zoom={zoom}
              onStartEditFromInput={(initialText) => {
                setEditSource("cell");
                setDraftText(initialText);
                setEditing(true);
              }}
              onChange={(next) => setDraftText(next)}
              onCommit={(move) => {
                commitInlineEdit(move);
                if (move !== "none") {
                  gridInputRef.current?.focus({ preventScroll: true });
                }
              }}
              onCancel={() => {
                cancelInlineEdit();
                gridInputRef.current?.focus({ preventScroll: true });
              }}
              onGridKeyDown={handleGridKeyDown}
              onGridPaste={handlePaste}
            />
            {editing && editorRect && (
              <FormulaAutocomplete
                input={draftText}
                anchorLeft={editorRect.x}
                anchorTop={editorRect.y + editorRect.height + 2}
                onSelect={(nextFormula) => setDraftText(nextFormula)}
              />
            )}
            {/* S3 · 画布原生 AI Diff 单元格悬停前后对比气泡 */}
            {hoveredDiff && (
              <div
                role="tooltip"
                style={{
                  position: "absolute",
                  left: `${hoveredDiff.x}px`,
                  top: `${hoveredDiff.y}px`,
                  zIndex: 48,
                  maxWidth: "280px",
                  padding: "6px 9px",
                  background: "var(--bg-card, #FFFFFF)",
                  border: "1px solid #B58A2E",
                  borderRadius: "3px",
                  boxShadow: "0 6px 18px rgba(14, 12, 10, 0.14)",
                  fontSize: "11px",
                  pointerEvents: "none",
                }}
              >
                <div style={{ fontWeight: 600, color: "#8C681B", marginBottom: "3px" }}>
                  AI 提案 · {hoveredDiff.address}
                </div>
                <div style={{ display: "flex", gap: "6px", alignItems: "center", fontFamily: "var(--font-mono)" }}>
                  <span style={{ textDecoration: "line-through", color: "var(--ink-3)" }}>
                    {hoveredDiff.badge.before || "(空)"}
                  </span>
                  <span style={{ color: "#B58A2E" }}>→</span>
                  <span style={{ fontWeight: 600, color: "var(--ink)" }}>
                    {hoveredDiff.badge.after || "(空)"}
                  </span>
                </div>
                {hoveredDiff.badge.summary && (
                  <div style={{ marginTop: "3px", color: "var(--ink-3)" }}>{hoveredDiff.badge.summary}</div>
                )}
              </div>
            )}

            {/* S3 · 数据验证下拉按钮与内联选项列表 */}
            {activeDvOptions && activeLayout && !editing && activeSheet && (() => {
              const rect = activeLayout.cellScreenRect(
                activeRow,
                activeCol,
                scrollPosRef.current.left,
                scrollPosRef.current.top,
              );
              return (
                <div
                  style={{
                    position: "absolute",
                    left: `${rect.x + rect.width - 18}px`,
                    top: `${rect.y + 2}px`,
                    zIndex: 43,
                  }}
                >
                  <button
                    type="button"
                    aria-label="展开数据验证下拉列表"
                    onClick={() => setDvDropdownOpen((o) => !o)}
                    style={{
                      width: "16px",
                      height: `${Math.max(16, rect.height - 4)}px`,
                      border: "1px solid var(--rule-strong)",
                      background: "var(--bg-elevated, #F8F5EC)",
                      color: "var(--ink)",
                      fontSize: "10px",
                      padding: 0,
                      cursor: "pointer",
                      borderRadius: "2px",
                    }}
                  >
                    ▾
                  </button>
                  {dvDropdownOpen && (
                    <div
                      role="listbox"
                      style={{
                        position: "absolute",
                        right: 0,
                        top: `${rect.height}px`,
                        minWidth: `${Math.max(120, rect.width)}px`,
                        background: "var(--bg-card, #FFFFFF)",
                        border: "1px solid var(--rule-strong)",
                        borderRadius: "3px",
                        boxShadow: "0 6px 18px rgba(14, 12, 10, 0.14)",
                        padding: "3px 0",
                      }}
                    >
                      {activeDvOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          role="option"
                          onClick={() => {
                            setDvDropdownOpen(false);
                            void commitPatches([
                              normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, opt),
                            ]);
                          }}
                          style={{
                            display: "block",
                            width: "100%",
                            padding: "5px 10px",
                            border: "none",
                            background: "transparent",
                            textAlign: "left",
                            fontSize: "12px",
                            cursor: "pointer",
                          }}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* S2 · 粘贴后浮动选择性粘贴胶囊（仅粘贴值 / 转置粘贴） */}
            {lastPaste && (
              <div
                role="toolbar"
                aria-label="选择性粘贴选项"
                style={{
                  position: "absolute",
                  right: "16px",
                  bottom: "14px",
                  zIndex: 42,
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "4px 8px",
                  background: "var(--bg-card, #FFFFFF)",
                  border: "1px solid var(--rule-strong, rgba(14,12,10,0.2))",
                  borderRadius: "3px",
                  boxShadow: "0 4px 14px rgba(14, 12, 10, 0.12)",
                  fontSize: "11px",
                }}
              >
                <span style={{ color: "var(--ink-3)" }}>粘贴选项：</span>
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() => {
                    const patches = buildMatrixPastePatches(
                      lastPaste.sheetId,
                      lastPaste.startRow,
                      lastPaste.startCol,
                      lastPaste.matrix,
                      { valuesOnly: true },
                    );
                    setLastPaste(null);
                    if (patches.length > 0) void commitPatches(patches);
                  }}
                >
                  仅粘贴值
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() => {
                    const patches = buildMatrixPastePatches(
                      lastPaste.sheetId,
                      lastPaste.startRow,
                      lastPaste.startCol,
                      lastPaste.matrix,
                      { transpose: true },
                    );
                    setLastPaste(null);
                    if (patches.length > 0) void commitPatches(patches);
                  }}
                >
                  转置粘贴
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() => setLastPaste(null)}
                >
                  ✕
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* M3 / S2 · 多场景右键菜单（单元格 / 行头 / 列头） */}
      {contextMenu && (
        <GridContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          kind={contextMenu.kind}
          hasFreeze={freezeRows > 0 || freezeCols > 0}
          isSelectionMerged={isSelectionMerged}
          onClose={() => setContextMenu(null)}
          onCopy={() => handleCopy(false)}
          onCut={() => handleCopy(true)}
          onPaste={() => void handlePasteFromClipboard(false)}
          onPasteValues={() => void handlePasteFromClipboard(true)}
          onClear={handleClearSelection}
          onClearFormats={handleClearFormats}
          onToggleMerge={() => void handleToggleMerge()}
          onMutateGrid={(axis, delta) => void handleMutateGrid(axis, delta)}
          onHideAxis={handleHideAxis}
          onUnhideAll={handleUnhideAll}
          onSortAsc={() => handleSort(true)}
          onSortDesc={() => handleSort(false)}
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
          setEditSource("cell");
          setActiveSheetId(sid);
          const nextSheet = sheets.find((s) => s.sheetId === sid);
          const initSel = nextSheet
            ? getOrCreateDataModel(nextSheet).expandRangeForMerges({
                startRow: 0,
                startCol: 0,
                endRow: 0,
                endCol: 0,
              })
            : { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
          setActiveRow(initSel.startRow);
          setActiveCol(initSel.startCol);
          setSelections([initSel]);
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
        onDuplicateSheet={async (sheetId, sourceName) => {
          setErrorMsg(null);
          try {
            let n = 2;
            let name = `${sourceName} (2)`;
            while (sheets.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
              n += 1;
              name = `${sourceName} (${n})`;
            }
            const nextSnap = await duplicateXlsxSheet(path, sheetId, name);
            syncXlsxRustSession(path, nextSnap);
            setSnapshot(nextSnap);
            const added = nextSnap.overview.sheets[nextSnap.overview.sheets.length - 1];
            if (added) setActiveSheetId(added.sheetId);
            bumpRender();
          } catch (e) {
            const err = e as { code?: string; message?: string };
            setErrorMsg(err?.message ? `[${err.code ?? "DUP_SHEET_FAILED"}] ${err.message}` : String(e));
          }
        }}
        onSetTabColor={async (sheetId, color) => {
          try {
            const snap = await setXlsxLayout({ relPath: path, sheetId, tabColor: color });
            syncXlsxRustSession(path, snap);
            setSnapshot(snap);
          } catch {
            // 非阻断错误忽略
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
