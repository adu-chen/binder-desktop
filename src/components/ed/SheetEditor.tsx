import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import {
  getExternalSessionVersion,
  isExternalSessionSaving,
  saveExternalSession,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import { requestReferenceInsert } from "../../services/referencePayload";
import { printCurrentWindow } from "../../services/prvService";
import {
  acceptXlsxProposal,
  addXlsxSheet,
  applyXlsxStyle,
  applyXlsxStyleBatch,
  cellToEditText,
  colIndexToLetters0,
  commitXlsxTransaction,
  createXlsxCopy,
  deleteXlsxSheet,
  duplicateXlsxSheet,
  formatA1Address,
  formatXlsxDryRunSide,
  listXlsxProposals,
  mutateXlsxGrid,
  normalizeRawInputToPatch,
  openXlsxSession,
  readXlsxSessionRange,
  recalculateXlsxSession,
  redoXlsxSession,
  rejectXlsxProposal,
  renameXlsxSheet,
  setXlsxLayout,
  setXlsxMerge,
  undoXlsxSession,
  type XlsxAffectedCell,
  type XlsxCellPatch,
  type XlsxChartDef,
  type XlsxPageSetup,
  type XlsxConditionalFormatDef,
  type XlsxProposal,
  type XlsxSessionSnapshot,
  type XlsxSheetMeta,
  type XlsxStyleDef,
  type XlsxStylePatch,
} from "../../services/xlsxService";
import { loadDocs } from "../../services/wsService";
import { tabsStore } from "../../store/tabsStore";
import {
  clearSheetViewState,
  consumeSheetViewHandoff,
  recordSheetViewState,
  type SheetViewHandoff,
} from "../../store/sheetNavStore";
import { getXlsxV2Session, syncXlsxRustSession } from "../../xlsxEngine";
import { LayoutIndex, ROW_HEADER_WIDTH, COL_HEADER_HEIGHT, type GridRange } from "../../sheet/model/LayoutIndex";
import { applyAffectedAcrossModels, cellKey, SheetDataModel } from "../../sheet/model/TileCache";
import {
  evaluateConditionalFormats,
  rangeContainsCell,
  type ConditionalFormatRule,
  type DataValidationRule,
} from "../../sheet/model/ConditionalFormatting";
import { formatCellForCanvas } from "../../sheet/model/NumFmtEngine";
import {
  renderSpreadsheetCanvas,
  type ProposalCellBadge,
} from "../../sheet/renderer/GridCanvasRenderer";
import {
  findDataValidationViolation,
  buildAutoSumPatches,
  buildFillHandlePatches,
  buildMatrixPastePatches,
  extractFormulaRefHighlights,
  formatSelectionLabel,
  parseA1Address,
  serializeSelectionToTsv,
} from "../../sheet/interaction/SheetInteractionUtils";
import {
  buildTotalRowPatches,
  collectColumnFilterValues,
  resolveSortTarget,
  rowMatchesFilters,
  serializeMatrixToCsv,
  serializeMatrixToMarkdown,
} from "../../sheet/interaction/SheetDataOps";
import { requestAssist } from "../../services/agAssistService";
import { modelStore } from "../../store/modelStore";
import { parseAssistTableText } from "../../sheet/interaction/AssistTableParse";
import {
  buildRangeSvg,
  downloadVisual,
  serializeSvgElement,
  svgDataUrl,
} from "../../sheet/export/SheetVisualExport";
import { renderVisualAssetToDataUrl } from "../../services/edVisualRender";
import { SheetInlineAssistPopover, type SheetInlineAssistAnchor } from "./sheet/overlays/SheetInlineAssistPopover";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";
import { UnsavedChangesDock } from "./UnsavedChangesDock";
import { SheetRibbon } from "./sheet/SheetRibbon";
import { FormulaBar } from "./sheet/FormulaBar";
import { SheetTabBar } from "./sheet/SheetTabBar";
import { SheetCanvasViewport } from "./sheet/SheetCanvasViewport";
import { CellInlineEditor } from "./sheet/overlays/CellInlineEditor";
import {
  useSheetClipboard,
  type SheetLastPaste,
} from "./sheet/hooks/useSheetClipboard";
import { useSheetKeyboard } from "./sheet/hooks/useSheetKeyboard";
import { useSheetDataActions } from "./sheet/hooks/useSheetDataActions";
import { useSheetViewport } from "./sheet/hooks/useSheetViewport";
import { SheetPromptDialog, type SheetPromptSpec } from "./sheet/SheetPromptDialog";
import { SortDialog, type SortKeySpec } from "./sheet/overlays/SortDialog";
import {
  ConditionalFormatManager,
  type ConditionalFormatPreset,
} from "./sheet/overlays/ConditionalFormatManager";
import { useSheetPointerMachine } from "./sheet/hooks/useSheetPointerMachine";
import { FilterPopover } from "./sheet/overlays/FilterPopover";
import {
  FloatingChartLayer,
  chartViewportToWorld,
  type ChartViewportMetrics,
  type FloatingChartLayerHandle,
  type FloatingChartSpec,
  type SheetChartKind,
} from "./sheet/overlays/FloatingChartLayer";
import { FormulaAutocomplete } from "./sheet/overlays/FormulaAutocomplete";
import { GridContextMenu, type GridContextMenuKind } from "./sheet/overlays/GridContextMenu";
import { deStore } from "../../store/deStore";
import { syncXlsxProposalsToDeStore } from "../../services/deService";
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

/** 打印标题行：`_xlnm.Print_Titles` 归一化串（如 `1:2` / `A:B`）→ 0-based 行区间。 */
function parsePrintTitleRows(spec: string | undefined): { start: number; end: number } | null {
  if (!spec) return null;
  const m = /^\$?(\d+):\$?(\d+)$/.exec(spec.trim());
  if (!m) return null;
  const a = Number(m[1]) - 1;
  const b = Number(m[2]) - 1;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { start: Math.max(0, Math.min(a, b)), end: Math.max(a, b) };
}

const PRINT_BORDER_WIDTH: Record<string, string> = {
  hair: "1px",
  dotted: "1px",
  thin: "1px",
  dashed: "1px",
  slantDashDot: "1px",
  medium: "2px",
  mediumDashed: "2px",
  mediumDashDot: "2px",
  mediumDashDotDot: "2px",
  double: "3px",
  thick: "3px",
};

const PRINT_BORDER_CSS_STYLE: Record<string, string> = {
  hair: "dotted",
  dotted: "dotted",
  thin: "solid",
  dashed: "dashed",
  slantDashDot: "dashed",
  medium: "solid",
  mediumDashed: "dashed",
  mediumDashDot: "dashed",
  mediumDashDotDot: "dashed",
  double: "double",
  thick: "solid",
};

/** 单个边（top/right/bottom/left）的打印边框 CSS；无显式边框时回退浅色网格引导线。 */
function printBorderCss(
  style: XlsxStyleDef | undefined,
  side: "top" | "right" | "bottom" | "left",
): string {
  if (!style) return "1px solid #D8D2C4";
  const declared =
    side === "top"
      ? style.borderTopStyle
      : side === "right"
        ? style.borderRightStyle
        : side === "bottom"
          ? style.borderBottomStyle
          : style.borderLeftStyle;
  const flagged =
    side === "top"
      ? style.borderTop
      : side === "right"
        ? style.borderRight
        : side === "bottom"
          ? style.borderBottom
          : style.borderLeft;
  const kind: string | undefined = declared ?? (flagged ? "thin" : undefined);
  if (!kind || kind === "none") return "1px solid #D8D2C4";
  const width = PRINT_BORDER_WIDTH[kind] ?? "1px";
  const cssStyle = PRINT_BORDER_CSS_STYLE[kind] ?? "solid";
  return `${width} ${cssStyle} ${style.borderColor ?? "#5B5446"}`;
}

/** 打印单元格内联样式：真实字体/字色/填充/对齐/换行/边框 + 数字格式文本。 */
function printCellCss(style: XlsxStyleDef | undefined): CSSProperties {
  if (!style) {
    return {
      padding: "2px 5px",
      whiteSpace: "pre-wrap",
      verticalAlign: "middle",
      fontSize: "10px",
    };
  }
  const css: CSSProperties = {
    padding: "2px 5px",
    whiteSpace: style.wrapText ? "pre-wrap" : "pre",
    verticalAlign:
      style.vAlign === "top" ? "top" : style.vAlign === "bottom" ? "bottom" : "middle",
    textAlign:
      style.hAlign === "center" ? "center" : style.hAlign === "right" ? "right" : "left",
    fontSize: `${Math.max(8, Math.min(20, style.fontSize ?? 11)) * 1.08}px`,
    fontWeight: style.bold ? 600 : 400,
    fontStyle: style.italic ? "italic" : "normal",
    color: style.textColor ?? "#0E0C0A",
    background: style.bgColor ?? "transparent",
    textDecoration:
      [style.underline ? "underline" : "", style.strike ? "line-through" : ""]
        .filter(Boolean)
        .join(" ") || "none",
    borderTop: printBorderCss(style, "top"),
    borderRight: printBorderCss(style, "right"),
    borderBottom: printBorderCss(style, "bottom"),
    borderLeft: printBorderCss(style, "left"),
  };
  return css;
}

/** 打印列宽：OOXML 字符宽 → 像素（与屏幕 LayoutIndex 同一换算：7.5px/字符 + 8px 内边距）。 */
function printColWidthPx(charWidth: number | undefined, zoom = 1): number {
  const base = typeof charWidth === "number" && charWidth > 0 ? Math.round(charWidth * 7.5 + 8) : 72;
  return Math.max(28, Math.round(base * 0.86 * zoom));
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-ED-ED-EDIT-301, BR-ED-DATA-011-RB-ED-ED-EDIT-301, BR-DE-DATA-004-RB-ED-ED-EDIT-301
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-DOC-DATA-004, BR-ED-DATA-011, BR-DE-DATA-004
 * term_ref: TERM-DOC-007
 * boundary: in=EditableXlsxRelPath | out=HighDpiCanvasSpreadsheetHostWithBinderRibbonAndRustSession | does_not=modifyReadOnlyOriginalOrBypassBackendSession
 */
export interface SheetEditorProps {
  path: string;
  /** WP-2.1：只读预览模式（PrvPanel 统一复用 Canvas 引擎，禁止一切写入/脏态/草稿叠加）。 */
  readOnly?: boolean;
  /** WP-2.1：Workbench 切 Tab 保活时标识当前是否可见（隐藏态不抢占全局快捷键与侧栏缩略图）。 */
  visible?: boolean;
  /** 外部强制重载序号（供 PrvPanel 刷新按钮联动）。 */
  reloadKey?: number;
  /** 外部受控缩放（供 PrvPanel 工具栏双向同步）。 */
  externalZoom?: number;
  onZoomChange?: (nextZoom: number) => void;
  /** 向宿主同步加载状态，修复 PrvPanel 表格态常驻加载中缺陷。 */
  onStatusChange?: (status: "loading" | "ready" | "error", errorMsg?: string) => void;
}

/**
 * BXlsx 像素级电子表格编辑器宿主（M0–M2：High-DPI Canvas 2D + Binder 6 标签 Ribbon + Rust 唯一权威会话）。
 */
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-ED-ED-EDIT-354, BR-ED-DATA-011-RB-ED-ED-EDIT-354, BR-DE-DATA-004-RB-ED-ED-EDIT-354
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-DOC-DATA-004, BR-ED-DATA-011, BR-DE-DATA-004
 * boundary: in=WorkbookRelPath | out=SheetEditingSurface | does_not=own_workbook_session_truth
 */
export function SheetEditor({
  path,
  readOnly = false,
  visible = true,
  reloadKey = 0,
  externalZoom,
  onZoomChange,
  onStatusChange,
}: SheetEditorProps) {
  const sessionVersion = useSyncExternalStore(
    subscribeExternalSessions,
    getExternalSessionVersion,
  );
  const storeEntry = useMemo(() => {
    void sessionVersion;
    return readOnly ? null : getXlsxV2Session(path);
  }, [path, readOnly, sessionVersion]);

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
  const [inlineAssist, setInlineAssist] = useState<{
    anchor: SheetInlineAssistAnchor;
    range: GridRange;
    selectionPreview: string;
    selectionText: string;
  } | null>(null);
  const [assistMode, setAssistMode] = useState<"edit" | "explain">("edit");
  const [assistPreview, setAssistPreview] = useState<string | null>(null);
  const [assistGenerating, setAssistGenerating] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  const assistSeqRef = useRef(0);
  const assistRequestRef = useRef<string | null>(null);
  const [clipboardRange, setClipboardRange] = useState<GridRange | null>(null);
  const [resizeGuideX, setResizeGuideX] = useState<number | null>(null);
  const [resizeGuideY, setResizeGuideY] = useState<number | null>(null);
  const [cursorStyle, setCursorStyle] = useState<string>("cell");
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; kind: GridContextMenuKind } | null>(null);
  const [lastPaste, setLastPaste] = useState<SheetLastPaste | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  // WP-2.5C：多列排序弹窗与条件格式管理弹窗。
  const [sortDialog, setSortDialog] = useState<{
    keys: SortKeySpec[];
    hasHeader: boolean;
    columns: Array<{ col: number; label: string }>;
    rangeLabel: string;
  } | null>(null);
  const [cfManagerOpen, setCfManagerOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findMatchIdx, setFindMatchIdx] = useState(0);
  const [formatPainterStyle, setFormatPainterStyle] = useState<XlsxStyleDef | null>(null);
  // WP-2.5B：双击锁定后连续刷格式，Esc 取消（单击仍为一次性）。
  const [formatPainterLocked, setFormatPainterLocked] = useState(false);
  const painterActivateTimerRef = useRef<number | null>(null);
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
  const [batchAdjudicating, setBatchAdjudicating] = useState(false);
  const [renderTick, setRenderTick] = useState(0);

  // 每张表的内存数据模型与布局引擎（Ref 持有，避免整树 React 重复重建）
  const dataModelsRef = useRef<Map<string, SheetDataModel>>(new Map());
  const layoutsRef = useRef<Map<string, LayoutIndex>>(new Map());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gridInputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollPosRef = useRef({ left: 0, top: 0 });
  const pendingScrollRestoreRef = useRef<{ left: number; top: number } | null>(null);
  const viewportSizeRef = useRef({ width: 960, height: 540 });
  const txSeqRef = useRef(0);
  const antsOffsetRef = useRef(0);
  const paintCanvasRef = useRef<(() => void) | null>(null);
  // WP-2.2：滚动重绘合并到一帧一次（同一帧内多次 scroll 不再各自触发绘制/重渲染）。
  const pendingPaintFrameRef = useRef<number | null>(null);
  // 滚动期视图态节流写：滚动事件只更新 ref，尾随 100ms 才写一次 sheetNavStore。
  const viewStateTimerRef = useRef<number | null>(null);
  const viewStateRef = useRef({ zoom: 1, activeRow: 0, activeCol: 0 });
  const savedCellOriginalsRef = useRef<
    Map<string, { sheetId: string; sheetName: string; row: number; col: number; beforeText: string }>
  >(new Map());
  const discardUnsavedRef = useRef(false);
  const [confirmReloadOpen, setConfirmReloadOpen] = useState(false);
  const [unsavedHighlightOn, setUnsavedHighlightOn] = useState(false);
  const [focusedUnsavedId, setFocusedUnsavedId] = useState<string | null>(null);

  /**
   * 从磁盘强制重载的统一入口（P0-2）：
   * 脏态下必须先经用户确认；只有冲突横幅「放弃本地修改并重载」这类显式操作才直接 discard。
   */
  const requestReload = useCallback(
    (options?: { discard?: boolean }) => {
      const discard = Boolean(options?.discard);
      const dirty = Boolean(snapshot?.dirty) || Boolean(getXlsxV2Session(path)?.dirty);
      if (!discard && dirty) {
        setConfirmReloadOpen(true);
        return;
      }
      setConfirmReloadOpen(false);
      discardUnsavedRef.current = discard;
      setReloadToken((n) => n + 1);
    },
    [path, snapshot?.dirty],
  );

  const saving = isExternalSessionSaving(path);

  // 打印预览（P1-11）：全表按权威会话分块取数，导出临时打印视图后走 prv.print。
  const [printOpen, setPrintOpen] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [printMatrix, setPrintMatrix] = useState<string[][]>([]);
  // WP-2.3：打印预览每格样式索引（与 printMatrix 同形），用于还原字体/颜色/填充/边框/合并格。
  const [printStyles, setPrintStyles] = useState<Array<Array<number | undefined>>>([]);
  // WP-2.4a：内联输入弹窗（替代 window.prompt），支持多字段与就地校验。
  const [promptSpec, setPromptSpec] = useState<SheetPromptSpec | null>(null);

  const sheets: XlsxSheetMeta[] = snapshot?.overview.sheets ?? [];
  const activeSheet = useMemo(
    () => sheets.find((s) => s.sheetId === activeSheetId) ?? sheets[0] ?? null,
    [sheets, activeSheetId],
  );
  // 供滚动节流回调读取（避免把 activeSheet 放进 handleScroll 依赖导致滚动闭包重建/丢最新值）。
  const activeSheetRef = useRef<XlsxSheetMeta | null>(activeSheet);
  activeSheetRef.current = activeSheet;
  // 供缩放/滚动等事件回调读取最新布局（缩放锚点换算需要当前几何）。
  const activeLayoutRef = useRef<LayoutIndex | null>(null);
  const styles = snapshot?.overview.styles ?? [];

  // 页面设置随会话持久化：切换工作表/标签后从会话快照恢复，避免丢失。
  const pageSetupSheetId = activeSheet?.sheetId ?? "";
  useEffect(() => {
    const setup = activeSheet?.pageSetup;
    if (!setup) return;
    setPageOrientation(setup.orientation === "landscape" ? "landscape" : "portrait");
    setPageMargin(
      setup.margin === "narrow" ? "narrow" : setup.margin === "wide" ? "wide" : "normal",
    );
    setPageSize(
      setup.paperSize === "A3" || setup.paperSize === "A5" || setup.paperSize === "B5" || setup.paperSize === "Letter"
        ? setup.paperSize
        : "A4",
    );
    setFitToPage(
      setup.fitToPage === "fit_width" ||
        setup.fitToPage === "fit_height" ||
        setup.fitToPage === "fit_one"
        ? setup.fitToPage
        : "auto",
    );
    setPrintAreaLabel(setup.printArea ?? null);
  }, [pageSetupSheetId]);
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

  const pivotRanges = useMemo<GridRange[]>(() => {
    const ranges: GridRange[] = [];
    for (const table of activeSheet?.pivotTables ?? []) {
      const parts = table.locationRef.split(":");
      const first = parseA1Address(parts[0] ?? "");
      const last = parseA1Address(parts[1] ?? parts[0] ?? "");
      if (!first || !last) continue;
      ranges.push({
        startRow: Math.min(first.row, last.row),
        endRow: Math.max(first.row, last.row),
        startCol: Math.min(first.col, last.col),
        endCol: Math.max(first.col, last.col),
      });
    }
    return ranges;
  }, [activeSheet?.pivotTables]);
  const activeInPivotArea = pivotRanges.some(
    (range) =>
      activeRow >= range.startRow &&
      activeRow <= range.endRow &&
      activeCol >= range.startCol &&
      activeCol <= range.endCol,
  );

  // WP-2.4B-3：选中浮动图表时把其数据源区域交给渲染器画金色彩框。
  const selectedChartSource = useMemo<GridRange | null>(() => {
    if (!selectedChartId || !activeSheet) return null;
    const chart = charts.find(
      (item) => item.id === selectedChartId && item.sheetId === activeSheet.sheetId,
    );
    return chart ? chart.range : null;
  }, [selectedChartId, charts, activeSheet]);

  // WP-2.4B-4：浮动图表「世界坐标 ↔ 视口像素」换算基准；滚动期由 chartLayerRef 命令式同步，
  // 不推进 renderTick（守住 WP-2.2 的「滚动不整树重渲染」红线）。
  const chartLayerRef = useRef<FloatingChartLayerHandle | null>(null);
  // 旧工作簿 chart.x/y 为视口像素：首次加载按当前滚动位换算为世界坐标一次（同一会话内幂等）。
  const migratedChartIdsRef = useRef<Set<string>>(new Set());

  // WP-2.4B-5：公式编辑目标（跨表 Point Mode 下切表不丢，提交仍回原表原格）与公式光标位。
  const [editTarget, setEditTarget] = useState<{ sheetId: string; row: number; col: number } | null>(
    null,
  );
  const [formulaCaret, setFormulaCaret] = useState(0);
  const editingPrevRef = useRef(false);
  const pendingFormulaCaretRef = useRef<number | null>(null);
  const formulaBarInputRef = useRef<HTMLTextAreaElement | null>(null);
  // 切表瞬间隐藏内联编辑器会触发 blur 提交：用标记短路一次，避免把草稿提前落盘。
  const suppressInlineCommitRef = useRef(false);
  // 跨表 Point Mode 的切表序号：丢弃过期的 rAF 焦点/滚动回调，避免来回切表互相抢占焦点。
  const sheetSwitchSeqRef = useRef(0);
  useEffect(() => {
    if (editing && !editingPrevRef.current) {
      setEditTarget(
        activeSheet ? { sheetId: activeSheet.sheetId, row: activeRow, col: activeCol } : null,
      );
      setFormulaCaret(draftText.length);
    } else if (!editing && editingPrevRef.current) {
      setEditTarget(null);
    }
    editingPrevRef.current = editing;
  }, [editing, activeSheet, activeRow, activeCol, draftText]);
  // 引用插入后把 DOM 光标同步到新位置（只在下一次 draftText 变化时生效，不干扰正常输入）。
  useEffect(() => {
    const caret = pendingFormulaCaretRef.current;
    if (caret == null) return;
    pendingFormulaCaretRef.current = null;
    const el = document.activeElement;
    if (
      el instanceof HTMLTextAreaElement &&
      (el === gridInputRef.current || el === formulaBarInputRef.current)
    ) {
      el.setSelectionRange(caret, caret);
    }
  }, [draftText]);
  const applyFormulaCaret = useCallback((caret: number) => {
    pendingFormulaCaretRef.current = caret;
    setFormulaCaret(caret);
  }, []);
  const pointModeEditing = editing && draftText.startsWith("=") && Boolean(editTarget);
  const editingOnOtherSheet =
    pointModeEditing && Boolean(activeSheet) && editTarget!.sheetId !== activeSheet!.sheetId;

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
  activeLayoutRef.current = activeLayout;

  // 切换工作表时同步冻结窗格状态并关闭跨表筛选浮层
  useEffect(() => {
    if (!activeLayout) return;
    setFreezeRows(activeLayout.freezeRows);
    setFreezeCols(activeLayout.freezeCols);
    setFilterPopover(null);
  }, [activeSheet?.sheetId, activeLayout]);

  const bumpRender = useCallback(() => setRenderTick((t) => t + 1), []);
  // 后端快照增长（如另一客户端写入更多行）时，布局容量跟随扩容，无需关闭重开。
  useEffect(() => {
    if (!activeLayout || !activeSheet) return;
    if (activeLayout.ensureCapacity(activeSheet.rowCount, activeSheet.colCount)) bumpRender();
  }, [activeSheet?.rowCount, activeSheet?.colCount, activeLayout, bumpRender]);

  // WP-2.4B-4：图表视口换算基准（表头偏移 / 冻结边界 / 渲染时滚动位），与 Canvas 同口径。
  const chartViewportMetrics = useMemo<ChartViewportMetrics>(
    () => ({
      headerWidth: activeLayout?.headerWidth ?? (showHeaders ? Math.round(ROW_HEADER_WIDTH * zoom) : 0),
      headerHeight:
        activeLayout?.headerHeight ?? (showHeaders ? Math.round(COL_HEADER_HEIGHT * zoom) : 0),
      freezeWidth: activeLayout?.freezeWidth ?? 0,
      freezeHeight: activeLayout?.freezeHeight ?? 0,
      scrollLeft: scrollPosRef.current.left,
      scrollTop: scrollPosRef.current.top,
    }),
    [activeLayout, showHeaders, zoom, renderTick],
  );
  // 缩放变化时世界坐标整体缩放：图表锚定的行列不漂移（与 LayoutIndex 前缀和缩放同步）。
  const prevChartZoomRef = useRef(zoom);
  useEffect(() => {
    const prev = prevChartZoomRef.current;
    if (Math.abs(prev - zoom) < 1e-6) return;
    prevChartZoomRef.current = zoom;
    const ratio = zoom / prev;
    setCharts((current) =>
      current.map((chart) => ({ ...chart, x: chart.x * ratio, y: chart.y * ratio })),
    );
  }, [zoom]);

  // WP-2.2：Canvas 纯绘制调度器。滚动路径只调用本函数（rAF 合并），不再推进 renderTick。
  const requestPaint = useCallback(() => {
    if (pendingPaintFrameRef.current !== null) return;
    pendingPaintFrameRef.current = window.requestAnimationFrame(() => {
      pendingPaintFrameRef.current = null;
      paintCanvasRef.current?.();
      // WP-2.4B-4：浮动图表与数据源彩框在同一帧内跟随滚动，避免 1 帧漂移。
      chartLayerRef.current?.syncScroll();
    });
  }, []);

  useEffect(
    () => () => {
      if (pendingPaintFrameRef.current !== null) {
        window.cancelAnimationFrame(pendingPaintFrameRef.current);
        pendingPaintFrameRef.current = null;
      }
    },
    [],
  );

  // WP-2.3：Retina / 外接屏之间拖动窗口会改变 devicePixelRatio，但既不触发 scroll 也不一定触发
  // resize；用 `(resolution: Ndppx)` 媒体查询监听并按新像素比重建订阅，确保画布不糊。
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    let disposed = false;
    let media: MediaQueryList | null = null;
    const relisten = () => {
      if (disposed) return;
      media?.removeEventListener("change", onChange);
      media = window.matchMedia(`(resolution: ${Math.min(window.devicePixelRatio || 1, 3)}dppx)`);
      media.addEventListener("change", onChange);
    };
    function onChange() {
      relisten();
      requestPaint();
    }
    relisten();
    return () => {
      disposed = true;
      media?.removeEventListener("change", onChange);
      media = null;
    };
  }, [requestPaint]);

  // 跨表公式联动：affectedCells 按 sheetId 分发到各表模型，切换工作表立即可见最新值。
  const applyAffectedCells = useCallback((affected: readonly XlsxAffectedCell[]) => {
    applyAffectedAcrossModels(dataModelsRef.current, affected);
  }, []);

  const { ensureTilesLoaded, handleScroll: baseHandleScroll } = useSheetViewport({
    path,
    visible,
    sheets,
    activeSheet,
    activeLayout,
    loading,
    snapshot,
    renderTick,
    reloadToken: reloadToken + reloadKey,
    tileRows: TILE_ROWS,
    tileCols: TILE_COLS,
    dataModelsRef,
    scrollContainerRef,
    scrollPosRef,
    viewportSizeRef,
    getOrCreateDataModel,
    bumpRender,
    requestPaint,
    setActiveSheetId,
  });

  // WP-2.2：滚动不再触发整树重渲染，因此滚动期的视图态改为「ref 直写 + 尾随节流」，
  // 既避免高频 sheetNavStore 写入抖动，又保证升格交接（handoffSheetViewState）读到最新滚动位。
  useEffect(() => {
    viewStateRef.current = { zoom, activeRow, activeCol };
  }, [zoom, activeRow, activeCol]);

  const flushViewStateThrottled = useCallback(() => {
    if (viewStateTimerRef.current !== null) return;
    viewStateTimerRef.current = window.setTimeout(() => {
      viewStateTimerRef.current = null;
      const currentSheet = activeSheetRef.current;
      if (!currentSheet) return;
      const { zoom: currentZoom, activeRow: row, activeCol: col } = viewStateRef.current;
      recordSheetViewState(path, {
        sheetId: currentSheet.sheetId,
        scrollLeft: scrollPosRef.current.left,
        scrollTop: scrollPosRef.current.top,
        zoom: currentZoom,
        activeRow: row,
        activeCol: col,
      });
    }, 100);
  }, [path]);

  useEffect(
    () => () => {
      if (viewStateTimerRef.current !== null) {
        window.clearTimeout(viewStateTimerRef.current);
        viewStateTimerRef.current = null;
      }
    },
    [],
  );

  const handleScroll = useCallback(() => {
    baseHandleScroll();
    // 编辑态下内联编辑框/公式联想浮层按像素锚定在单元格上，滚动必须重算其坐标；
    // 非编辑态（绝大多数滚动）只走 rAF 绘制，零 React 重渲染。
    if (editing) bumpRender();
    if (activeSheet) flushViewStateThrottled();
  }, [baseHandleScroll, editing, bumpRender, activeSheet, flushViewStateThrottled]);

  // 实时记录当前工作表/滚动位/缩放/焦点格，供只读预览升格为编辑草稿时无缝交接
  useEffect(() => {
    if (!activeSheet || loading) return;
    recordSheetViewState(path, {
      sheetId: activeSheet.sheetId,
      scrollLeft: scrollPosRef.current.left,
      scrollTop: scrollPosRef.current.top,
      zoom,
      activeRow,
      activeCol,
    });
  }, [path, activeSheet, loading, zoom, activeRow, activeCol]);

  useEffect(
    () => () => {
      clearSheetViewState(path);
    },
    [path],
  );

  // 升格视图态交接后的滚动位还原
  useLayoutEffect(() => {
    if (loading) return;
    const pending = pendingScrollRestoreRef.current;
    const sc = scrollContainerRef.current;
    if (!pending || !sc) return;
    pendingScrollRestoreRef.current = null;
    sc.scrollLeft = pending.left;
    sc.scrollTop = pending.top;
    scrollPosRef.current = { left: pending.left, top: pending.top };
    bumpRender();
  }, [loading, activeSheet?.sheetId, bumpRender]);

  // 外部受控缩放同步（PrvPanel 工具栏缩放 → Canvas 内部缩放），同样保持左上角锚点不跳动。
  useEffect(() => {
    if (typeof externalZoom !== "number" || !Number.isFinite(externalZoom)) return;
    const clamped = Math.max(0.5, Math.min(2, Math.round(externalZoom * 100) / 100));
    setZoom((prev) => {
      if (Math.abs(prev - clamped) < 0.001) return prev;
      const sc = scrollContainerRef.current;
      const layout = activeLayoutRef.current;
      const anchorRow = layout ? layout.rowAtY(scrollPosRef.current.top) : 0;
      const anchorCol = layout ? layout.colAtX(scrollPosRef.current.left) : 0;
      for (const l of layoutsRef.current.values()) l.setZoom(clamped);
      if (sc && layout) {
        sc.scrollTop = layout.rowTop(anchorRow);
        sc.scrollLeft = layout.colLeft(anchorCol);
        scrollPosRef.current = { left: sc.scrollLeft, top: sc.scrollTop };
      }
      return clamped;
    });
    bumpRender();
  }, [externalZoom, bumpRender]);

  // 切回可见保活 Tab 时立即刷新画布尺寸并重绘
  useEffect(() => {
    if (!visible || loading) return;
    const el = scrollContainerRef.current;
    if (el && el.clientWidth > 0 && el.clientHeight > 0) {
      viewportSizeRef.current = { width: el.clientWidth, height: el.clientHeight };
    }
    bumpRender();
  }, [visible, loading, bumpRender]);

  const refreshProposals = useCallback(async () => {
    try {
      const list = await listXlsxProposals(path);
      setProposals(list);
      syncXlsxProposalsToDeStore(path, list);
    } catch {
      // 不阻断手工编辑
    }
  }, [path]);

  // 监听恢复、提案变更与会话草稿实时变更事件（同时订阅 Tauri 后端 IPC 事件与前端 DOM 事件）
  useEffect(() => {
    interface SessionChangedPayload {
      relPath?: string;
      path?: string;
      revision?: number;
      dirty?: boolean;
      affectedCells?: XlsxAffectedCell[];
      fullReloadNeeded?: boolean;
    }
    const handleSessionChanged = (payload?: SessionChangedPayload) => {
      const evPath = payload?.relPath ?? payload?.path;
      if (evPath && evPath !== path) return;
      if (payload?.fullReloadNeeded) {
        requestReload();
        return;
      }
      if (Array.isArray(payload?.affectedCells) && payload.affectedCells.length > 0) {
        applyAffectedCells(payload.affectedCells);
        if (typeof payload.revision === "number") {
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  revision: Math.max(prev.revision, payload.revision!),
                  dirty: payload.dirty ?? true,
                }
              : prev,
          );
        }
        bumpRender();
        return;
      }
      requestReload();
    };
    const onDocRestored = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (detail?.path === path) requestReload();
    };
    const onProposalsChangedDom = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (!detail?.path || detail.path === path) void refreshProposals();
    };
    const onSessionChangedDom = (e: Event) => {
      handleSessionChanged((e as CustomEvent<SessionChangedPayload>).detail);
    };
    window.addEventListener("binder:doc-restored", onDocRestored);
    window.addEventListener("binder:xlsx-proposals-changed", onProposalsChangedDom);
    window.addEventListener("binder:xlsx-session-changed", onSessionChangedDom);

    let unlistenProposalsTauri: (() => void) | null = null;
    let unlistenSessionTauri: (() => void) | null = null;
    let disposed = false;
    void listen<{ path?: string }>("binder:xlsx-proposals-changed", (event) => {
      const evPath = event.payload?.path;
      if (!evPath || evPath === path) void refreshProposals();
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenProposalsTauri = fn;
      })
      .catch(() => {
        // 非 Tauri 测试环境静默跳过
      });
    void listen<SessionChangedPayload>("binder:xlsx-session-changed", (event) => {
      handleSessionChanged(event.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenSessionTauri = fn;
      })
      .catch(() => {
        // 非 Tauri 测试环境静默跳过
      });

    return () => {
      disposed = true;
      window.removeEventListener("binder:doc-restored", onDocRestored);
      window.removeEventListener("binder:xlsx-proposals-changed", onProposalsChangedDom);
      window.removeEventListener("binder:xlsx-session-changed", onSessionChangedDom);
      unlistenProposalsTauri?.();
      unlistenSessionTauri?.();
    };
  }, [path, refreshProposals, requestReload, applyAffectedCells, bumpRender]);

  // 初始化或强制重载 Rust 权威会话（readOnly=true 时走只读视口模式，不污染可编辑会话表）
  useEffect(() => {
    let alive = true;
    const forceReload = reloadToken > 0 || reloadKey > 0;
    const discardUnsaved = !readOnly && forceReload && discardUnsavedRef.current;
    discardUnsavedRef.current = false;
    setLoading(true);
    setErrorMsg(null);
    onStatusChange?.("loading");
    const openSessionPromise = readOnly
      ? openXlsxSession(path, forceReload, discardUnsaved, true)
      : openXlsxSession(path, forceReload, discardUnsaved);
    openSessionPromise
      .then(async (snap) => {
        if (!alive) return;
        if (!readOnly) {
          syncXlsxRustSession(path, snap);
        }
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
                readOnly: Boolean(ch.readOnly),
                external: Boolean(ch.external),
                seriesNames: ch.seriesNames,
              });
            });
          }
        }
        setAutoFilterSpecsBySheet(restoredAf);
        setDvRules(restoredDv);
        setCfRules(restoredCf);
        // WP-2.4B-4：已保存工作簿的 chart.x/y 是视口像素（旧口径）。首次加载按当前滚动位
        // 换算为工作表世界坐标一次，此后渲染/拖拽/落盘全部走世界坐标，保证旧文件视觉位置不跳变。
        const migrateViewport = {
          headerWidth: showHeaders ? Math.round(ROW_HEADER_WIDTH * zoom) : 0,
          headerHeight: showHeaders ? Math.round(COL_HEADER_HEIGHT * zoom) : 0,
          freezeWidth: 0,
          freezeHeight: 0,
          scrollLeft: scrollPosRef.current.left,
          scrollTop: scrollPosRef.current.top,
        };
        const worldCharts = restoredCharts.map((chart) => {
          const key = `${path}::${chart.id}`;
          if (migratedChartIdsRef.current.has(key)) return chart;
          migratedChartIdsRef.current.add(key);
          const world = chartViewportToWorld({ x: chart.x, y: chart.y }, migrateViewport);
          return { ...chart, x: world.x, y: world.y };
        });
        setCharts(worldCharts);
        const first = snap.overview.sheets[0];
        if (first) {
          const handoff: SheetViewHandoff | null =
            !readOnly && !forceReload ? consumeSheetViewHandoff(path) : null;
          let resolvedSheet =
            (handoff ? snap.overview.sheets.find((s) => s.sheetId === handoff.sheetId) : undefined) ??
            first;
          if (handoff) {
            setActiveSheetId(resolvedSheet.sheetId);
            const nextZoom = Math.max(0.5, Math.min(2, Math.round(handoff.zoom * 100) / 100));
            setZoom(nextZoom);
            const targetExpanded = getOrCreateDataModel(resolvedSheet).expandRangeForMerges({
              startRow: Math.max(0, handoff.activeRow),
              startCol: Math.max(0, handoff.activeCol),
              endRow: Math.max(0, handoff.activeRow),
              endCol: Math.max(0, handoff.activeCol),
            });
            setActiveRow(targetExpanded.startRow);
            setActiveCol(targetExpanded.startCol);
            setSelections([targetExpanded]);
            pendingScrollRestoreRef.current = {
              left: Math.max(0, handoff.scrollLeft),
              top: Math.max(0, handoff.scrollTop),
            };
          } else {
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
          }
          const tileStartRow = handoff ? Math.max(0, handoff.activeRow - 40) : 0;
          const tileEndRow = Math.max(
            tileStartRow + TILE_ROWS - 1,
            Math.min(resolvedSheet.rowCount + 40, TILE_ROWS - 1),
          );
          const tileStartCol = handoff ? Math.max(0, handoff.activeCol - 10) : 0;
          const tileEndCol = tileStartCol + TILE_COLS - 1;
          await ensureTilesLoaded(resolvedSheet, tileStartRow, tileEndRow, tileStartCol, tileEndCol);
        }
        if (!readOnly) {
          await refreshProposals();
        }
        if (alive) {
          setLoading(false);
          onStatusChange?.("ready");
          bumpRender();
        }
      })
      .catch((e) => {
        if (!alive) return;
        const err = e as { code?: string; message?: string };
        const msg = err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e);
        setErrorMsg(msg);
        setLoading(false);
        onStatusChange?.("error", msg);
      });
    return () => {
      alive = false;
    };
  }, [path, readOnly, reloadToken, reloadKey, ensureTilesLoaded, refreshProposals, bumpRender, onStatusChange]);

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
        if (s.sheetId && s.sheetId !== activeSheet.sheetId) continue;
        map.set(cellKey(s.row, s.col), {
          planId: p.planId,
          before: formatXlsxDryRunSide(s, "before"),
          after: formatXlsxDryRunSide(s, "after"),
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
      isEditingCell: editing && editSource === "cell" && !editingOnOtherSheet,
      unsavedCellKeys: activeUnsavedCellKeys,
      focusedUnsavedCellKey: activeFocusedUnsavedCellKey,
      pivotRanges,
      chartSourceRange: selectedChartSource,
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
    pivotRanges,
    selectedChartSource,
    editingOnOtherSheet,
  ]);

  useEffect(() => {
    paintCanvasRef.current = paintCanvas;
    paintCanvas();
  }, [paintCanvas, renderTick]);

  // 工作簿路径或重载变化时清空未保存改动基线
  useEffect(() => {
    savedCellOriginalsRef.current.clear();
    setUnsavedHighlightOn(false);
    setFocusedUnsavedId(null);
  }, [path, reloadToken]);

  // 覆盖式 Ribbon 展开时，占位块已把公式栏/列头/冻结区整体推下，网格视口随之缩短。
  // 这里只刷新视口尺寸并重绘；不能额外调整 scrollTop，否则在顶部会主动滚掉表格第 1–3 行。
  useLayoutEffect(() => {
    const prev = prevRibbonOverlayHeightRef.current;
    const next = ribbonOverlayHeight;
    if (Math.abs(prev - next) < 0.5) return;
    const sc = scrollContainerRef.current;
    if (sc) {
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
      // 编辑/粘贴/填充越界：提交前按补丁最大坐标扩容，避免写入布局外坐标时被裁剪。
      if (activeLayout) {
        let maxRow = 0;
        let maxCol = 0;
        for (const patch of patches) {
          maxRow = Math.max(maxRow, patch.row);
          maxCol = Math.max(maxCol, patch.col);
        }
        if (activeLayout.ensureCapacity(maxRow + 1, maxCol + 1)) bumpRender();
      }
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
        applyAffectedCells(res.affectedCells);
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
    [path, snapshot, activeData, activeLayout, bumpRender, refreshProposals],
  );

  const selectSingleCell = useCallback(
    (row: number, col: number) => {
      if (!activeData || !activeLayout) return;
      // 键盘/名称框越界时先扩容，避免被旧 200×30 边界钳制。
      if (activeLayout.ensureCapacity(row + 1, col + 1)) bumpRender();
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
      // WP-2.4B-5：跨表 Point Mode 提交必须落回进入编辑态时捕获的原表原格，
      // 否则会写到「当前视图工作表」的同名坐标。
      const targetSheetId = editTarget?.sheetId ?? activeSheet.sheetId;
      const targetRow = editTarget?.row ?? activeRow;
      const targetCol = editTarget?.col ?? activeCol;
      const sameSheet = targetSheetId === activeSheet.sheetId;
      const targetData = sameSheet
        ? activeData
        : dataModelsRef.current.get(targetSheetId) ?? null;
      const targetLayout = sameSheet
        ? activeLayout
        : layoutsRef.current.get(targetSheetId) ?? null;
      if (!targetData) return;
      const val = overrideVal ?? draftText;
      // WP-2.4b · 数据验证输入拦截：非下拉选项值拒绝写入，保持编辑态并提示可选项。
      const dvViolation = findDataValidationViolation(
        dvRules,
        targetSheetId,
        targetRow,
        targetCol,
        val,
      );
      if (dvViolation) {
        setNoticeMsg(
          `「${val.trim()}」不在下拉选项内，可选：${dvViolation.options.join(" / ")}`,
        );
        return;
      }
      const prevText = cellToEditText(targetData.getCell(targetRow, targetCol));
      setEditing(false);
      setEditSource("cell");
      if (val !== prevText) {
        const patch = normalizeRawInputToPatch(targetSheetId, targetRow, targetCol, val);
        void commitPatches([patch], prevText);
        // 自动换行或显式多行文本时自动撑开行高，防止内容被裁切
        const cellStyleIdx = targetData.getCell(targetRow, targetCol)?.styleIndex;
        const cellStyle = cellStyleIdx !== undefined && cellStyleIdx >= 0 ? styles[cellStyleIdx] : undefined;
        if (targetLayout && (val.includes("\n") || cellStyle?.wrapText)) {
          const colPx = Math.max(48, targetLayout.getColWidth(targetCol));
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
          if (neededPx > targetLayout.getRowHeight(targetRow) + 2) {
            targetLayout.setRowHeight(targetRow, neededPx);
            bumpRender();
            const ptHeight = Number(((neededPx * 3) / 4).toFixed(1));
            void setXlsxLayout({
              relPath: path,
              sheetId: targetSheetId,
              rowHeights: { [String(targetRow)]: ptHeight },
            })
              .then((snap) => {
                syncXlsxRustSession(path, snap);
                setSnapshot(snap);
              })
              .catch((error) => {
                console.warn("[SheetEditor] 自动行高持久化失败", error);
                setNoticeMsg("自动行高未能写入工作簿，保存后可能恢复为原行高");
              });
          }
        }
      }
      if (!sameSheet) return;
      if (move === "down") selectSingleCell(targetRow + 1, targetCol);
      else if (move === "right") selectSingleCell(targetRow, targetCol + 1);
      else if (move === "left") selectSingleCell(targetRow, targetCol - 1);
    },
    [
      path,
      activeSheet,
      activeData,
      activeLayout,
      activeRow,
      activeCol,
      draftText,
      styles,
      dvRules,
      editTarget,
      setNoticeMsg,
      commitPatches,
      selectSingleCell,
      bumpRender,
    ],
  );

  const cancelInlineEdit = useCallback(() => {
    const targetSheetId = editTarget?.sheetId ?? activeSheet?.sheetId;
    const targetRow = editTarget?.row ?? activeRow;
    const targetCol = editTarget?.col ?? activeCol;
    const targetData = targetSheetId
      ? dataModelsRef.current.get(targetSheetId) ?? activeData
      : activeData;
    if (targetData) {
      setDraftText(cellToEditText(targetData.getCell(targetRow, targetCol)));
    }
    setEditing(false);
    setEditSource("cell");
  }, [activeData, activeSheet?.sheetId, activeRow, activeCol, editTarget]);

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
        applyAffectedCells(res.affectedCells);
        bumpRender();
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "STYLE_FAILED"}] ${err.message}` : String(e));
      }
    },
    [path, snapshot, activeSheet, activeData, selections, activeRow, activeCol, bumpRender],
  );

  /** WP-2.5B · 多区段样式（斑马纹 / 仅外圈粗框线 / 格式刷平铺）单事务提交。 */
  const handleApplyStyleBatch = useCallback(
    async (targets: Array<{ range: GridRange; patch: XlsxStylePatch }>) => {
      if (!snapshot || !activeSheet) return;
      const ranges = targets.filter(
        (t) => t.range.endRow >= t.range.startRow && t.range.endCol >= t.range.startCol,
      );
      if (ranges.length === 0) return;
      setErrorMsg(null);
      try {
        const requestId = `style-batch-${Date.now()}-${(txSeqRef.current += 1)}`;
        const res = await applyXlsxStyleBatch({
          relPath: path,
          requestId,
          baseRevision: snapshot.revision,
          sheetId: activeSheet.sheetId,
          ranges: ranges.map((t) => ({
            startRow: t.range.startRow,
            endRow: t.range.endRow,
            startCol: t.range.startCol,
            endCol: t.range.endCol,
            patch: t.patch,
          })),
        });
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
        applyAffectedCells(res.affectedCells);
        bumpRender();
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "STYLE_FAILED"}] ${err.message}` : String(e));
      }
    },
    [path, snapshot, activeSheet, applyAffectedCells, bumpRender],
  );

  /** WP-2.5B · 粗外侧框线：仅四个外边段（单事务），内部格线不受影响。 */
  const handleApplyOuterBorder = useCallback(
    (color: string) => {
      const sel = selections[0];
      if (!sel) return;
      const { startRow, endRow, startCol, endCol } = sel;
      const side = (
        range: GridRange,
        patch: XlsxStylePatch,
      ): { range: GridRange; patch: XlsxStylePatch } => ({ range, patch });
      void handleApplyStyleBatch([
        side(
          { startRow, endRow: startRow, startCol, endCol },
          { borderTop: true, borderTopStyle: "medium", borderColor: color },
        ),
        side(
          { startRow: endRow, endRow, startCol, endCol },
          { borderBottom: true, borderBottomStyle: "medium", borderColor: color },
        ),
        side(
          { startRow, endRow, startCol, endCol: startCol },
          { borderLeft: true, borderLeftStyle: "medium", borderColor: color },
        ),
        side(
          { startRow, endRow, startCol: endCol, endCol },
          { borderRight: true, borderRightStyle: "medium", borderColor: color },
        ),
      ]);
      setNoticeMsg("已对选区外圈应用粗框线（内部格线保持原样）");
    },
    [selections, handleApplyStyleBatch, setNoticeMsg],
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
        applyAffectedCells(styleRes.affectedCells);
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
      applyAffectedCells(res.affectedCells);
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
      applyAffectedCells(res.affectedCells);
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
      pageSetup?: XlsxPageSetup;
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
      } catch (error) {
        // 布局同步失败不阻断当前视图渲染，但必须留下可诊断痕迹并提示用户。
        console.warn("[SheetEditor] 工作表布局持久化失败", error);
        setNoticeMsg("布局设置（列宽/行高/冻结/筛选/标签色）未能写入工作簿，保存后可能丢失");
      }
    },
    [path, activeSheet],
  );

  const rangesOverlap = (a: GridRange, b: GridRange): boolean =>
    !(a.endRow < b.startRow || a.startRow > b.endRow || a.endCol < b.startCol || a.startCol > b.endCol);

  /** WP-2.5C · 条件格式持久化：只替换当前工作表规则，其他表规则原样保留。 */
  const persistConditionalFormats = useCallback(
    (nextRules: ConditionalFormatRule[]) => {
      if (!activeSheet) return;
      setCfRules(nextRules);
      const sheetCfs: XlsxConditionalFormatDef[] = nextRules
        .filter((rule) => rule.sheetId === activeSheet.sheetId)
        .map((rule) => ({
          sqref: `${formatA1Address(rule.range.startRow, rule.range.startCol)}:${formatA1Address(rule.range.endRow, rule.range.endCol)}`,
          kind: rule.kind,
          color: rule.kind === "data_bar" ? rule.color : undefined,
          lowColor: rule.kind === "color_scale" ? rule.lowColor : undefined,
          midColor: rule.kind === "color_scale" ? rule.midColor : undefined,
          highColor: rule.kind === "color_scale" ? rule.highColor : undefined,
          threshold: rule.kind === "highlight_gt" || rule.kind === "highlight_lt" ? rule.threshold : undefined,
          bgColor: rule.kind === "highlight_gt" || rule.kind === "highlight_lt" ? rule.bgColor : undefined,
          textColor: rule.kind === "highlight_gt" || rule.kind === "highlight_lt" ? rule.textColor : undefined,
        }));
      void persistSheetLayout({ conditionalFormats: sheetCfs });
    },
    [activeSheet, persistSheetLayout],
  );

  const sheetConditionalFormats = useMemo(
    () => cfRules.filter((rule) => rule.sheetId === activeSheet?.sheetId),
    [cfRules, activeSheet?.sheetId],
  );

  const addConditionalFormat = useCallback(
    (preset: ConditionalFormatPreset) => {
      if (!activeSheet) return;
      const range = selections[0] ?? {
        startRow: activeRow,
        endRow: activeRow,
        startCol: activeCol,
        endCol: activeCol,
      };
      const id = `cf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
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
      persistConditionalFormats([...cfRules, rule]);
      setNoticeMsg(
        `已对 ${formatSelectionLabel(activeRow, activeCol, range)} 应用条件格式（⌘S 持久化到 OOXML）`,
      );
    },
    [activeSheet, activeRow, activeCol, selections, cfRules, persistConditionalFormats, setNoticeMsg],
  );

  const deleteConditionalFormat = useCallback(
    (id: string) => {
      persistConditionalFormats(cfRules.filter((rule) => rule.id !== id));
      setNoticeMsg("已删除该条件格式规则");
    },
    [cfRules, persistConditionalFormats, setNoticeMsg],
  );

  const saveConditionalFormats = useCallback(
    (nextSheetRules: ConditionalFormatRule[]) => {
      if (!activeSheet) return;
      const others = cfRules.filter((rule) => rule.sheetId !== activeSheet.sheetId);
      persistConditionalFormats([
        ...others,
        ...nextSheetRules.map((rule) => ({ ...rule, sheetId: activeSheet.sheetId })),
      ]);
      setNoticeMsg(`已保存 ${nextSheetRules.length} 条条件格式规则`);
    },
    [activeSheet, cfRules, persistConditionalFormats, setNoticeMsg],
  );

  const clearConditionalFormats = useCallback(
    (range?: GridRange) => {
      if (!activeSheet) return;
      const next = range
        ? cfRules.filter(
            (rule) => rule.sheetId !== activeSheet.sheetId || !rangesOverlap(rule.range, range),
          )
        : cfRules.filter((rule) => rule.sheetId !== activeSheet.sheetId);
      persistConditionalFormats(next);
      setNoticeMsg(range ? "已清除与选区重叠的条件格式规则" : "已清除本表全部条件格式规则");
    },
    [activeSheet, cfRules, persistConditionalFormats, setNoticeMsg],
  );

  /**
   * WP-2.5 · 图表属性更新 + 落盘（Ribbon 图表工具与「改标题」内联弹层共用同一路径）。
   * 拖拽中由 FloatingChartLayer 直接改本地状态，本函数只服务「一次性命令」。
   */
  const handleUpdateSelectedChart = useCallback(
    (patch: Partial<Omit<FloatingChartSpec, "id" | "sheetId">>) => {
      if (!selectedChartId || !activeSheet) return;
      const target = charts.find((c) => c.id === selectedChartId);
      if (target?.external || target?.readOnly) return;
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
    },
    [selectedChartId, activeSheet, charts, persistSheetLayout],
  );

  /** WP-2.5 · 图表标题内联弹层（替代 WKWebView 失效的 window.prompt）。 */
  const handlePromptSelectedChartTitle = useCallback(() => {
    const target = charts.find((c) => c.id === selectedChartId);
    if (!target || target.external || target.readOnly) return;
    setPromptSpec({
      title: "修改图表标题",
      hint: "标题显示在图表顶栏，并随图表保存到工作簿。",
      fields: [
        {
          key: "title",
          label: "图表标题",
          value: target.title,
          placeholder: "例如：2026 年预算执行",
        },
      ],
      submitLabel: "应用",
      onSubmit: (values) => {
        const next = (values.title ?? "").trim();
        if (!next) return "标题不能为空";
        handleUpdateSelectedChart({ title: next });
        return null;
      },
    });
  }, [charts, selectedChartId, handleUpdateSelectedChart]);

  /** 组装当前页面设置并存回会话（仅打印相关，不触发脏态/不写 OOXML）。 */
  const persistPageSetup = useCallback(
    (overrides: Partial<XlsxPageSetup> = {}) => {
      if (!activeSheet) return;
      const setup: XlsxPageSetup = {
        orientation: pageOrientation,
        paperSize: pageSize,
        margin: pageMargin,
        fitToPage,
        ...(printAreaLabel ? { printArea: printAreaLabel } : {}),
        ...overrides,
      };
      void persistSheetLayout({ pageSetup: setup });
    },
    [
      activeSheet,
      pageOrientation,
      pageSize,
      pageMargin,
      fitToPage,
      printAreaLabel,
      persistSheetLayout,
    ],
  );

  const openPrintPreview = useCallback(() => {
    if (!activeSheet) return;
    setErrorMsg(null);
    setPrintBusy(true);
    setNoticeMsg("正在准备打印预览…");
    void (async () => {
      try {
        const rows = Math.min(Math.max(activeSheet.rowCount, 1), 1000);
        const cols = Math.min(Math.max(activeSheet.colCount, 1), 64);
        const matrix: string[][] = Array.from({ length: rows }, () =>
          Array.from({ length: cols }, () => ""),
        );
        const styleMatrix: Array<Array<number | undefined>> = Array.from({ length: rows }, () =>
          Array.from({ length: cols }, () => undefined),
        );
        const chunk = 400;
        for (let start = 0; start < rows; start += chunk) {
          const end = Math.min(rows - 1, start + chunk - 1);
          const { range } = await readXlsxSessionRange({
            relPath: path,
            sheetId: activeSheet.sheetId,
            startRow: start,
            endRow: end,
            startCol: 0,
            endCol: cols - 1,
            maxCells: (end - start + 1) * cols + 64,
          });
          for (const cell of range.cells) {
            if (cell.row >= rows || cell.col >= cols) continue;
            matrix[cell.row]![cell.col] = formatCellForCanvas(
              cell,
              cell.styleIndex === undefined ? undefined : styles[cell.styleIndex],
            ).text;
            styleMatrix[cell.row]![cell.col] = cell.styleIndex;
          }
        }
        setPrintMatrix(matrix);
        setPrintStyles(styleMatrix);
        setPrintOpen(true);
        setNoticeMsg(null);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "PRINT_PREVIEW_FAILED"}] ${err.message}` : String(e),
        );
      } finally {
        setPrintBusy(false);
      }
    })();
  }, [activeSheet, path, styles]);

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
      void refreshProposals();
      bumpRender();
    } else {
      if (outcome.conflict) setConflictActive(true);
      setErrorMsg(outcome.message);
    }
  }, [path, snapshot, refreshProposals]);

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
  const {
    handleCopy,
    handlePaste,
    handlePasteFromClipboard,
    handleClearSelection,
    handleClearFormats,
  } = useSheetClipboard({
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
  });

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

  // WP-2.4b · 双击行号缝按内容自动适配行高（显式换行与自动换行都计入，上限 360px）。
  const handleAutoFitRow = useCallback(
    (row: number) => {
      if (!activeLayout || !activeData) return;
      const scanLimit = Math.min(activeLayout.colCount, 120);
      let neededPx = 24;
      for (let c = 0; c < scanLimit; c += 1) {
        const cell = activeData.getCell(row, c);
        const txt = cellToEditText(cell);
        if (!txt) continue;
        const styleIdx = cell?.styleIndex;
        const style = styleIdx !== undefined && styleIdx >= 0 ? styles[styleIdx] : undefined;
        const colPx = Math.max(32, activeLayout.getColWidth(c));
        const lines = txt.split("\n");
        const perLine = Math.max(4, Math.floor((colPx - 12) / 7.5));
        const wrappedLines = style?.wrapText
          ? lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0)
          : lines.length;
        const linePx = Math.round((style?.fontSize ?? 11) * 1.35 + 4);
        neededPx = Math.max(neededPx, Math.min(360, wrappedLines * linePx + 6));
      }
      activeLayout.setRowHeight(row, Math.ceil(neededPx));
      bumpRender();
      const ptHeight = Number(((neededPx * 3) / 4).toFixed(1));
      void persistSheetLayout({ rowHeights: { [String(row)]: ptHeight } });
    },
    [activeLayout, activeData, styles, bumpRender, persistSheetLayout],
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

  // WP-2.4a-2：指针状态机已抽离为 useSheetPointerMachine（拖选/填充柄/行高列宽拖拽/右键），
  // 组件只消费四个入口回调；dragRef 不再泄漏到组件作用域。
  const { handlePointerDown, handlePointerMove, handlePointerUp, handleGridContextMenu } =
    useSheetPointerMachine({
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
      setFormulaCaret: applyFormulaCaret,
      autoFilterSpec,
      scrollPosRef,
      viewportSizeRef,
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
    });

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!activeLayout || !activeData) return;
    const { sx, sy } = getLocalCoords(e);
    // 1. 双击填充柄（+）：自动向下填充至相邻非空列末尾（Excel 高频手势）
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
    // 2. 双击行号缝：自适应行高（WP-2.4b）
    if (showHeaders) {
      const rowHandle = activeLayout.hitRowResizeHandle(sx, sy, scrollPosRef.current.top);
      if (rowHandle !== null) {
        handleAutoFitRow(rowHandle);
        return;
      }
    }
    // 2b. 双击列头边线：自适应列宽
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

  /** WP-2.5B · 格式刷激活/取消（单击一次性；双击由 onLockFormatPainter 锁定连刷）。 */
  const handleToggleFormatPainter = useCallback(() => {
    if (formatPainterStyle) {
      if (painterActivateTimerRef.current !== null) {
        window.clearTimeout(painterActivateTimerRef.current);
        painterActivateTimerRef.current = null;
      }
      setFormatPainterStyle(null);
      setFormatPainterLocked(false);
      return;
    }
    if (painterActivateTimerRef.current !== null) {
      window.clearTimeout(painterActivateTimerRef.current);
      painterActivateTimerRef.current = null;
      setFormatPainterStyle(activeCellStyle ?? {});
      setFormatPainterLocked(true);
      setNoticeMsg("格式刷已锁定：可连续刷多个区域，Esc 取消");
      return;
    }
    painterActivateTimerRef.current = window.setTimeout(() => {
      painterActivateTimerRef.current = null;
      setFormatPainterStyle(activeCellStyle ?? {});
      setFormatPainterLocked(false);
      setNoticeMsg("格式刷已激活：请点击或框选目标单元格区域");
    }, 240);
  }, [formatPainterStyle, activeCellStyle, setNoticeMsg]);

  const handleLockFormatPainter = useCallback(() => {
    if (painterActivateTimerRef.current !== null) {
      window.clearTimeout(painterActivateTimerRef.current);
      painterActivateTimerRef.current = null;
    }
    setFormatPainterStyle(activeCellStyle ?? {});
    setFormatPainterLocked(true);
    setNoticeMsg("格式刷已锁定：可连续刷多个区域，Esc 取消");
  }, [activeCellStyle, setNoticeMsg]);

  const cancelFormatPainter = useCallback(() => {
    if (painterActivateTimerRef.current !== null) {
      window.clearTimeout(painterActivateTimerRef.current);
      painterActivateTimerRef.current = null;
    }
    setFormatPainterStyle(null);
    setFormatPainterLocked(false);
  }, []);

  // WP-2.5B：Esc 取消格式刷不依赖焦点在哪（Ribbon 按钮/网格/公式栏均可）。
  useEffect(() => {
    if (!formatPainterStyle) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelFormatPainter();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [formatPainterStyle, cancelFormatPainter]);

  /** WP-2.5B · 插入汇总行：探测数据末行 → 必要时下插一行 → 写「合计」+ SUBTOTAL(9,…) → 跳转选中。 */
  const handleInsertTotalRow = useCallback(() => {
    if (!activeSheet) return;
    const base = autoFilterSpec
      ? {
          startCol: autoFilterSpec.startCol,
          endCol: autoFilterSpec.endCol,
          headerRow: autoFilterSpec.row,
        }
      : selections[0]
        ? {
            startCol: selections[0].startCol,
            endCol: selections[0].endCol,
            headerRow: selections[0].startRow,
          }
        : null;
    if (!base) return;
    setErrorMsg(null);
    void (async () => {
      try {
        const scanEnd = Math.min(activeSheet.rowCount - 1, base.headerRow + 1 + 2000);
        const { range } = await readXlsxSessionRange({
          relPath: path,
          sheetId: activeSheet.sheetId,
          startRow: base.headerRow + 1,
          endRow: scanEnd,
          startCol: base.startCol,
          endCol: base.endCol,
          maxCells: 40_000,
        });
        let lastDataRow = -1;
        const numericCols = new Set<number>();
        for (const cell of range.cells) {
          const hasValue = cell.value.kind !== "empty" || Boolean(cell.formula);
          if (hasValue && cell.row > lastDataRow) lastDataRow = cell.row;
          if (cell.value.kind === "number") numericCols.add(cell.col);
        }
        if (lastDataRow < 0) {
          setNoticeMsg("当前区域没有可汇总的数据行");
          return;
        }
        if (numericCols.size === 0) {
          setNoticeMsg("当前区域没有可求和的数值列");
          return;
        }
        const targetRow = lastDataRow + 1;
        let baseRevision = snapshot?.revision ?? 0;
        if (targetRow >= activeSheet.rowCount) {
          const snap = await mutateXlsxGrid({
            relPath: path,
            sheetId: activeSheet.sheetId,
            axis: "row",
            atIndex: Math.max(0, activeSheet.rowCount - 1),
            delta: 1,
          });
          syncXlsxRustSession(path, snap);
          setSnapshot(snap);
          baseRevision = snap.revision;
          // 插行会整体下移行号：清空 Tile 缓存并按当前视口重载，避免显示旧行。
          activeData?.clear();
          const updatedSheet = snap.overview.sheets.find((s) => s.sheetId === activeSheet.sheetId);
          if (updatedSheet) {
            const r0 = activeLayout?.rowAtY(scrollPosRef.current.top) ?? 0;
            const c0 = activeLayout?.colAtX(scrollPosRef.current.left) ?? 0;
            await ensureTilesLoaded(
              updatedSheet,
              Math.max(0, r0),
              Math.max(0, r0) + TILE_ROWS - 1,
              Math.max(0, c0),
              Math.max(0, c0) + TILE_COLS - 1,
            );
          }
        }
        const patches = buildTotalRowPatches({
          sheetId: activeSheet.sheetId,
          targetRow,
          startCol: base.startCol,
          endCol: base.endCol,
          dataStartRow: base.headerRow + 1,
          lastDataRow,
          numericCols: Array.from(numericCols),
          colLetter: (col) => colIndexToLetters0(col),
        });
        const res = await commitXlsxTransaction({
          relPath: path,
          requestId: `total-${Date.now()}-${(txSeqRef.current += 1)}`,
          baseRevision,
          patches,
        });
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
        applyAffectedCells(res.affectedCells);
        selectSingleCell(targetRow, base.startCol);
        bumpRender();
        setNoticeMsg(
          `已在第 ${targetRow + 1} 行写入汇总行（=SUBTOTAL(9,…) 只汇总筛选后可见行）`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "TOTAL_ROW_FAILED"}] ${err.message}` : String(e),
        );
      }
    })();
  }, [
    activeSheet,
    activeData,
    activeLayout,
    autoFilterSpec,
    selections,
    path,
    snapshot?.revision,
    ensureTilesLoaded,
    readXlsxSessionRange,
    applyAffectedCells,
    selectSingleCell,
    bumpRender,
    setNoticeMsg,
  ]);

  /** WP-2.5B · 导出筛选结果：按 400 行分块读权威会话 + 排除筛选隐藏行 + 输出格式化计算值。 */
  const handleExportFilteredCsv = useCallback(() => {
    if (!activeSheet) return;
    setErrorMsg(null);
    void (async () => {
      try {
        const rows = Math.min(Math.max(activeSheet.rowCount, 1), 10_000);
        const cols = Math.min(Math.max(activeSheet.colCount, 1), 128);
        const matrix: string[][] = Array.from({ length: rows }, () =>
          Array.from({ length: cols }, () => ""),
        );
        const filterCols = Array.from(activeFilters.keys());
        const rawByRow = new Map<number, string[]>();
        const chunk = 400;
        for (let start = 0; start < rows; start += chunk) {
          const end = Math.min(rows - 1, start + chunk - 1);
          const { range } = await readXlsxSessionRange({
            relPath: path,
            sheetId: activeSheet.sheetId,
            startRow: start,
            endRow: end,
            startCol: 0,
            endCol: cols - 1,
            maxCells: (end - start + 1) * cols + 64,
          });
          for (const cell of range.cells) {
            if (cell.row >= rows || cell.col >= cols) continue;
            matrix[cell.row]![cell.col] = formatCellForCanvas(
              cell,
              cell.styleIndex === undefined ? undefined : styles[cell.styleIndex],
            ).text;
            const filterIdx = filterCols.indexOf(cell.col);
            if (filterIdx >= 0) {
              let raw = rawByRow.get(cell.row);
              if (!raw) {
                raw = Array.from({ length: filterCols.length }, () => "");
                rawByRow.set(cell.row, raw);
              }
              raw[filterIdx] = cellToEditText(cell);
            }
          }
        }
        const hiddenRows = new Set<number>();
        if (autoFilterRow !== null && activeFilters.size > 0) {
          for (let r = autoFilterRow + 1; r < rows; r += 1) {
            const raw = rawByRow.get(r) ?? [];
            const matches = rowMatchesFilters(
              (col) => raw[filterCols.indexOf(col)] ?? "",
              activeFilters,
            );
            if (!matches) hiddenRows.add(r);
          }
        }
        const csv = serializeMatrixToCsv(matrix, hiddenRows);
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${activeSheet.name || "sheet"}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        setNoticeMsg(
          `已导出「${activeSheet.name}」${rows - hiddenRows.size} 行${
            hiddenRows.size > 0 ? `（按当前筛选排除隐藏 ${hiddenRows.size} 行）` : ""
          }`,
        );
      } catch (e) {
        const err = e as { code?: string; message?: string };
        setErrorMsg(
          err?.message ? `[${err.code ?? "EXPORT_FAILED"}] ${err.message}` : String(e),
        );
      }
    })();
  }, [
    activeSheet,
    path,
    styles,
    autoFilterRow,
    activeFilters,
    setNoticeMsg,
  ]);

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

  // DiffCore P2 / D2（A-SYS-I-P-05）：注册 sheet 宿主适配器（仅可写会话注册，只读预览不接管 Diff 裁决）
  useEffect(() => {
    if (readOnly) return;
    return registerDiffHostAdapter({
      hostKind: "sheet",
      previewMode: "in_place_draft",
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

  const pageRowDelta = (() => {
    if (!activeLayout) return 20;
    const [first, last] = activeLayout.visibleRowRange(
      scrollPosRef.current.top,
      viewportSizeRef.current.height,
    );
    return Math.max(1, last - first);
  })();

  const { handleGridKeyDown } = useSheetKeyboard({
    readOnly,
    visible,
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
    handlePaste: () => void handlePasteFromClipboard(false),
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
    onPrintSheet: () => openPrintPreview(),
    onPasteValuesOnly: () => void handlePasteFromClipboard(true),
    onInlineAssist: () => openInlineAssist("edit"),
    onCiteToAgent: () => handleCiteToAgent(),
    onCancelFormatPainter: cancelFormatPainter,
  });

  // 查找与替换（⌘F / ⌘H）
  const {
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
  } = useSheetDataActions({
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
    tileRows: TILE_ROWS,
    tileCols: TILE_COLS,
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
  });

  /** WP-2.5C · 打开多列排序弹窗：解析排序目标并生成可选列标签。 */
  const openSortDialog = useCallback(() => {
    if (!activeData || !activeLayout) return;
    const sel = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const target = resolveSortTarget(activeData, activeLayout, sel, activeCol);
    const { range, hasHeader } = target;
    const columns: Array<{ col: number; label: string }> = [];
    for (let c = range.startCol; c <= range.endCol; c += 1) {
      const header = hasHeader
        ? cellToEditText(activeData.getCell(range.startRow, c)).trim()
        : "";
      columns.push({
        col: c,
        label: header
          ? `${colIndexToLetters0(c)} · ${header.slice(0, 14)}`
          : `列 ${colIndexToLetters0(c)}`,
      });
    }
    const initialCol =
      activeCol >= range.startCol && activeCol <= range.endCol ? activeCol : range.startCol;
    setSortDialog({
      keys: [{ col: initialCol, ascending: true }],
      hasHeader,
      columns,
      rangeLabel: `${formatA1Address(range.startRow, range.startCol)}:${formatA1Address(range.endRow, range.endCol)}`,
    });
  }, [activeData, activeLayout, selections, activeRow, activeCol]);

  const handleApplySort = useCallback(
    (keys: SortKeySpec[], hasHeader: boolean) => {
      setSortDialog(null);
      handleSortKeys(keys, hasHeader);
    },
    [handleSortKeys],
  );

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
      deStore.applyBackendState(planId, "Accepted", true);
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
      window.dispatchEvent(
        new CustomEvent("binder:xlsx-proposals-changed", { detail: { path } }),
      );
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
      const res = await rejectXlsxProposal(planId);
      deStore.applyBackendState(planId, "Rejected", true);
      if (res?.session) {
        syncXlsxRustSession(path, res.session);
        setSnapshot(res.session);
      }
      if (res?.fullReloadNeeded) {
        requestReload();
      } else if (Array.isArray(res?.affectedCells) && res.affectedCells.length > 0) {
        applyAffectedCells(res.affectedCells);
        bumpRender();
      }
      await refreshProposals();
      window.dispatchEvent(
        new CustomEvent("binder:xlsx-proposals-changed", { detail: { path } }),
      );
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
    readonlyHint: activeInPivotArea ? "数据透视表（只读保护区）" : undefined,
  };

  const SHEET_ZOOM_MIN = 0.25;
  const SHEET_ZOOM_MAX = 4.0;
  const SHEET_ZOOM_STEP = 0.1;
  const clampSheetZoom = (next: number) =>
    Math.max(SHEET_ZOOM_MIN, Math.min(SHEET_ZOOM_MAX, Number(next.toFixed(2))));

  /**
   * WP-2.4a-2 · 缩放锚定：缩放会重建行/列前缀（世界坐标整体缩放），若滚动偏移不变，
   * 视口左上角会跳到别的行列（典型「缩放后表格乱跳」）。这里在缩放前记录左上角锚点行列，
   * 缩放后按新几何回写滚动偏移，并同步 scrollPosRef（命中测试与覆盖层换算都读它）。
   */
  const applyZoom = (next: number) => {
    const clamped = clampSheetZoom(next);
    const sc = scrollContainerRef.current;
    const layout = activeLayout;
    const anchorRow = layout ? layout.rowAtY(scrollPosRef.current.top) : 0;
    const anchorCol = layout ? layout.colAtX(scrollPosRef.current.left) : 0;
    setZoom(clamped);
    for (const l of layoutsRef.current.values()) l.setZoom(clamped);
    if (sc && layout) {
      sc.scrollTop = layout.rowTop(anchorRow);
      sc.scrollLeft = layout.colLeft(anchorCol);
      scrollPosRef.current = { left: sc.scrollLeft, top: sc.scrollTop };
    }
    bumpRender();
  };

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const applyZoomRef = useRef(applyZoom);
  applyZoomRef.current = applyZoom;

  // 滚轮/触摸板缩放：Ctrl/Cmd+滚轮（含触控板捏合合成 ctrlKey）与 macOS WebKit gesturestart/gesturechange
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (event.deltaY === 0) return;
      const step = event.deltaY < 0 ? SHEET_ZOOM_STEP : -SHEET_ZOOM_STEP;
      applyZoomRef.current(clampSheetZoom(zoomRef.current + step));
    };
    let gestureBase = zoomRef.current;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gestureBase = zoomRef.current;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const scale = (event as unknown as { scale?: number }).scale;
      if (typeof scale !== "number" || !Number.isFinite(scale)) return;
      applyZoomRef.current(clampSheetZoom(gestureBase * scale));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [loading]);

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

  /** WP-2.5C · 复制为 Markdown：排除筛选隐藏行，输出格式化展示值。 */
  const handleCopyMarkdown = () => {
    if (!activeData || !activeSheet) return;
    const sel = selections[0] ?? {
      startRow: activeRow,
      endRow: activeRow,
      startCol: activeCol,
      endCol: activeCol,
    };
    const filtered = autoFilterRow !== null && activeFilters.size > 0;
    const matrix: string[][] = [];
    for (let r = sel.startRow; r <= sel.endRow; r += 1) {
      if (filtered && r > autoFilterRow!) {
        const matches = rowMatchesFilters(
          (col) => cellToEditText(activeData.getCell(r, col)),
          activeFilters,
        );
        if (!matches) continue;
      }
      const cells: string[] = [];
      for (let c = sel.startCol; c <= sel.endCol; c += 1) {
        const cell = activeData.getCell(r, c);
        const style =
          cell?.styleIndex !== undefined && cell.styleIndex >= 0
            ? styles[cell.styleIndex]
            : undefined;
        cells.push(cell ? formatCellForCanvas(cell, style).text : "");
      }
      matrix.push(cells);
    }
    const md = serializeMatrixToMarkdown(matrix);
    void navigator.clipboard?.writeText(md).catch(() => {});
    setNoticeMsg(
      `已将选区 ${addressLabel} 复制为 Markdown 表格${
        filtered ? "（已排除筛选隐藏行，输出计算值）" : ""
      }`,
    );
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
    if (pendingProposals.length === 0) return;
    setBatchAdjudicating(true);
    try {
      // 顺序提交：任一失败由 handleAcceptProposal 捕获并保留其余待审，避免并发草稿冲突。
      for (const p of pendingProposals) {
        await handleAcceptProposal(p.planId);
      }
    } finally {
      setBatchAdjudicating(false);
    }
  };

  const handleRejectAllProposals = async () => {
    if (pendingProposals.length === 0) return;
    setBatchAdjudicating(true);
    try {
      for (const p of pendingProposals) {
        await handleRejectProposal(p.planId);
      }
    } finally {
      setBatchAdjudicating(false);
    }
  };

  const openInlineAssist = useCallback(
    (mode: "edit" | "explain" = "edit") => {
      if (readOnly || editing || !activeSheet || !activeData || !activeLayout) return;
      const range: GridRange =
        selections[0] ?? {
          startRow: activeRow,
          startCol: activeCol,
          endRow: activeRow,
          endCol: activeCol,
        };
      const selectionText = serializeSelectionToTsv(activeData, range);
      const rect = activeLayout.rangeScreenRect(
        range,
        scrollPosRef.current.left,
        scrollPosRef.current.top,
      );
      const host = canvasRef.current?.getBoundingClientRect();
      const width = Math.max(340, Math.min(460, rect.width + 96));
      const x = Math.max(
        8,
        Math.min((host?.left ?? 0) + rect.x, window.innerWidth - width - 8),
      );
      const y = (host?.top ?? 0) + rect.y + Math.min(rect.height, 180) + 6;
      setInlineAssist({
        anchor: { x, y, width, placement: "bottom" },
        range,
        selectionPreview: formatSelectionLabel(activeRow, activeCol, range),
        selectionText,
      });
      setAssistMode(mode);
      setAssistPreview(null);
      setAssistError(null);
      assistRequestRef.current = null;
    },
    [
      readOnly,
      editing,
      activeSheet,
      activeData,
      activeLayout,
      selections,
      activeRow,
      activeCol,
    ],
  );

  const generateInlineAssist = (instruction: string, mode: "edit" | "explain") => {
    if (!inlineAssist || !activeSheet) return;
    const requestId = `xlsx-assist-${Date.now()}-${(assistSeqRef.current += 1)}`;
    assistRequestRef.current = requestId;
    setAssistGenerating(true);
    setAssistError(null);
    setAssistPreview("");
    let provider: string | undefined;
    let model: string | undefined;
    try {
      const resolved = modelStore.resolveFor("inlineAssist");
      provider = resolved.provider;
      model = resolved.model;
    } catch (e) {
      setAssistError(e instanceof Error ? e.message : String(e));
      setAssistGenerating(false);
      return;
    }
    const instructionText =
      mode === "explain"
        ? `${instruction}。请用中文解释选区内公式的含义、引用关系与潜在错误，只返回解释文字。`
        : `${instruction}。这是电子表格选区，请按原行列数返回制表符分隔的纯文本，只返回结果，不要解释，不要 markdown 围栏。`;
    void requestAssist({
      requestId,
      kind: "inline",
      docPath: path,
      loadSeq: snapshot?.revision ?? 0,
      blockId: activeSheet.sheetId,
      start: 0,
      end: 0,
      instruction: instructionText,
      selection: inlineAssist.selectionText,
      provider,
      model,
      onChunk: (chunk) => {
        if (assistRequestRef.current !== requestId) return;
        setAssistPreview((prev) => `${prev ?? ""}${chunk}`);
      },
    })
      .then((res) => {
        if (assistRequestRef.current !== requestId) return;
        const candidate = res.candidate ?? res.candidates[0] ?? "";
        setAssistPreview(candidate);
        if (!candidate.trim()) {
          setAssistError(
            res.failureReason ? `生成失败：${res.failureReason}` : "AI 未返回内容",
          );
        }
      })
      .catch((e: unknown) => {
        if (assistRequestRef.current !== requestId) return;
        const err = e as { message?: string };
        setAssistError(err?.message ? String(err.message) : String(e));
      })
      .finally(() => {
        if (assistRequestRef.current === requestId) setAssistGenerating(false);
      });
  };

  const applyInlineAssist = (text: string) => {
    if (!inlineAssist || !activeSheet) return;
    const parsed = parseAssistTableText(text);
    if (parsed.rows.length === 0) {
      setAssistError("AI 返回为空，无法应用");
      return;
    }
    const patches = buildMatrixPastePatches(
      activeSheet.sheetId,
      inlineAssist.range.startRow,
      inlineAssist.range.startCol,
      parsed.rows,
    );
    assistRequestRef.current = null;
    setInlineAssist(null);
    setAssistPreview(null);
    void commitPatches(patches);
  };

  const exportSvgVisual = async (
    svg: string,
    width: number,
    baseName: string,
    format: "png" | "svg",
  ) => {
    if (format === "svg") {
      downloadVisual(svgDataUrl(svg), `${baseName}.svg`);
      setNoticeMsg(`已导出 ${baseName}.svg`);
      return;
    }
    const rendered = await renderVisualAssetToDataUrl("svg", svg, { width });
    if (!rendered.ok) {
      setErrorMsg(`[EXPORT_VISUAL_FAILED] ${rendered.reason}`);
      return;
    }
    if (rendered.dataUrl.startsWith("data:image/png")) {
      downloadVisual(rendered.dataUrl, `${baseName}.png`);
      setNoticeMsg(`已导出 ${baseName}.png（@2x）`);
      return;
    }
    setErrorMsg("当前环境无法栅格化 PNG，已改为下载 SVG");
    downloadVisual(svgDataUrl(rendered.svgMarkup), `${baseName}.svg`);
  };

  const handleExportChartVisual = (chartId: string, format: "png" | "svg") => {
    const chart = charts.find((c) => c.id === chartId);
    if (chart?.readOnly || chart?.external) {
      setErrorMsg("只读/原生图表不支持导出，请先转换为可编辑图表");
      return;
    }
    const node = document.querySelector(`[data-testid="sheet-chart-${chartId}"] svg`);
    if (!(node instanceof SVGElement)) {
      setErrorMsg("图表尚未渲染完成，无法导出");
      return;
    }
    const svg = serializeSvgElement(node);
    const width = Math.max(320, Math.round(chart?.width ?? 480));
    void exportSvgVisual(
      svg,
      width,
      `${activeSheet?.name ?? "sheet"}-${chart?.title || chartId}`,
      format,
    );
  };

  const handleExportSelectionVisual = () => {
    if (!activeData || !activeSheet || !activeLayout) return;
    const range: GridRange =
      selections[0] ?? {
        startRow: activeRow,
        startCol: activeCol,
        endRow: activeRow,
        endCol: activeCol,
      };
    const visual = buildRangeSvg(activeData, range, {
      colWidths: (col) => activeLayout.getRawColWidth(col),
      rowHeights: (row) => activeLayout.getRawRowHeight(row),
      merges: activeSheet.merges,
      styles: snapshot?.overview.styles ?? [],
    });
    if (!visual.ok) {
      setErrorMsg(`[EXPORT_VISUAL_FAILED] ${visual.reason}`);
      return;
    }
    void exportSvgVisual(
      visual.svg,
      visual.width,
      `${activeSheet.name}-${formatSelectionLabel(activeRow, activeCol, range)}`,
      "png",
    );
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
      data-testid={readOnly ? "sheet-readonly-preview" : "sheet-editor"}
      data-readonly={readOnly ? "true" : "false"}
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
      {/* ED-X-R-16 · Binder 方案 C 卡片分组精工 Ribbon（仅可写编辑态展示） */}
      {!readOnly && <SheetRibbon
        protectedSheet={Boolean(activeSheet?.protected)}
        dirty={Boolean(snapshot?.dirty)}
        saving={saving}
        canUndo={Boolean(snapshot?.canUndo)}
        canRedo={Boolean(snapshot?.canRedo)}
        activeStyle={activeCellStyle}
        isSelectionMerged={isSelectionMerged}
        formatPainterActive={Boolean(formatPainterStyle)}
        showGridlines={showGridlines}
        showHeaders={showHeaders}
        showFormulas={showFormulas}
        showFormulaBar={showFormulaBar}
        autoFilterActive={autoFilterRow !== null}
        hasActiveFilters={activeFilters.size > 0}
        inAutoFilterRange={inAutoFilterRange}
        showPageBreaks={showPageBreaks}
        pageOrientation={pageOrientation}
        freezeRows={freezeRows}
        freezeCols={freezeCols}
        zoom={zoom}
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
        onToggleFormatPainter={handleToggleFormatPainter}
        formatPainterLocked={formatPainterLocked}
        onLockFormatPainter={handleLockFormatPainter}
        onApplyOuterBorder={handleApplyOuterBorder}
        onApplyStyle={(patch) => void handleApplyStyle(patch)}
        onToggleMerge={() => void handleToggleMerge()}
        onMutateGrid={(axis, delta) => void handleMutateGrid(axis, delta)}
        onSetRowHeightPrompt={() => {
          if (!activeLayout) return;
          const cur = Math.round(activeLayout.getRowHeight(activeRow));
          setPromptSpec({
            title: `设置第 ${activeRow + 1} 行高度`,
            hint: "输入像素值（14–400），Enter 确认，Esc 取消。",
            fields: [{ key: "height", label: "行高（像素）", value: String(cur), type: "number" }],
            onSubmit: (values) => {
              const px = Number(values.height);
              if (!Number.isFinite(px) || px < 14 || px > 400) return "请输入 14–400 之间的像素值";
              activeLayout.setRowHeight(activeRow, px);
              bumpRender();
              void persistSheetLayout({
                rowHeights: { [String(activeRow)]: Number(((px * 3) / 4).toFixed(1)) },
              });
              return null;
            },
          });
        }}
        onSetColWidthPrompt={() => {
          if (!activeLayout) return;
          const cur = Math.round(activeLayout.getColWidth(activeCol));
          setPromptSpec({
            title: `设置第 ${colIndexToLetters0(activeCol)} 列宽度`,
            hint: "输入像素值（28–600），Enter 确认，Esc 取消。",
            fields: [{ key: "width", label: "列宽（像素）", value: String(cur), type: "number" }],
            onSubmit: (values) => {
              const px = Number(values.width);
              if (!Number.isFinite(px) || px < 28 || px > 600) return "请输入 28–600 之间的像素值";
              activeLayout.setColWidth(activeCol, px);
              bumpRender();
              void persistSheetLayout({
                colWidths: { [String(activeCol)]: Number(((px - 8) / 7.5).toFixed(2)) },
              });
              return null;
            },
          });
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
          setPromptSpec({
            title: "插入超链接",
            hint: "地址缺省补 https://；显示文字留空时显示地址。",
            fields: [
              { key: "url", label: "链接地址", value: "https://", type: "url" },
              { key: "label", label: "显示文字", value: draftText || "" },
            ],
            onSubmit: (values) => {
              const rawUrl = (values.url ?? "").trim();
              if (!rawUrl) return "请输入链接地址";
              const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
              const label = (values.label ?? "").trim() || url;
              const safeUrl = url.replace(/"/g, '""');
              const safeLabel = label.replace(/"/g, '""');
              const formula = `=HYPERLINK("${safeUrl}","${safeLabel}")`;
              void commitPatches([
                normalizeRawInputToPatch(activeSheet.sheetId, activeRow, activeCol, formula),
              ]);
              setNoticeMsg(`已在 ${formatA1Address(activeRow, activeCol)} 插入超链接`);
              return null;
            },
          });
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
          setErrorMsg(null);
          void (async () => {
            try {
              // P0-2：内存级重算，保留 overlay/journal/revision/dirty，不再强制重载会话。
              const res = await recalculateXlsxSession(path);
              setSnapshot(res.session);
              syncXlsxRustSession(path, res.session);
              for (const model of dataModelsRef.current.values()) model.clear();
              if (activeSheet && activeLayout) {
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
                  Math.max(r1, r0 + TILE_ROWS - 1),
                  Math.max(0, c0),
                  Math.max(c1, c0 + TILE_COLS - 1),
                );
              }
              bumpRender();
              const unsupportedNote =
                res.unsupportedFormulas > 0
                  ? `，${res.unsupportedFormulas} 个公式超出内置求值范围`
                  : "";
              const truncatedNote = res.truncated ? "；部分工作表超出扫描预算未覆盖" : "";
              setNoticeMsg(
                `公式已重新计算（已验证 ${res.verifiedFormulas} 个${unsupportedNote}${truncatedNote}），未保存修改与撤销栈保持不变`,
              );
            } catch (e) {
              const err = e as { code?: string; message?: string };
              setErrorMsg(
                err?.message ? `[${err.code ?? "RECALC_FAILED"}] ${err.message}` : String(e),
              );
            }
          })();
        }}
        onInsertChart={(kind: SheetChartKind) => {
          if (!activeSheet) return;
          const range = selections[0] ?? { startRow: 0, endRow: 5, startCol: 0, endCol: 1 };
          const label = formatSelectionLabel(activeRow, activeCol, range);
          const id = `chart-${Date.now()}`;
          // WP-2.4B-4：新建图表按视口默认位换算成世界坐标（滚动/缩放后仍锚定在网格上）。
          const placement = chartViewportToWorld(
            { x: 120 + (charts.length % 4) * 28, y: 64 + (charts.length % 4) * 28 },
            chartViewportMetrics,
          );
          const created: FloatingChartSpec = {
            id,
            sheetId: activeSheet.sheetId,
            kind,
            title: `${activeSheet.name}!${label}`,
            range,
            x: placement.x,
            y: placement.y,
            width: 380,
            height: 240,
            showLegend: true,
            showDataLabels: false,
            showGridlines: true,
            transpose: false,
            paletteIdx: 0,
          };
          const nextAll = [...charts, created];
          // 新建图表本身已是世界坐标，标记为已迁移，避免后续重启会话时被二次换算。
          migratedChartIdsRef.current.add(`${path}::${id}`);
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
        onUpdateSelectedChart={handleUpdateSelectedChart}
        onPromptSelectedChartTitle={handlePromptSelectedChartTitle}
        onDeleteSelectedChart={() => {
          if (!selectedChartId || !activeSheet) return;
          const target = charts.find((c) => c.id === selectedChartId);
          if (target?.external || target?.readOnly) return;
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
        onTogglePageOrientation={() => {
          const next = pageOrientation === "portrait" ? "landscape" : "portrait";
          setPageOrientation(next);
          persistPageSetup({ orientation: next });
        }}
        pageMargin={pageMargin}
        onPageMarginChange={(m) => {
          setPageMargin(m);
          persistPageSetup({ margin: m });
          setNoticeMsg(`打印页边距已设为：${m === "narrow" ? "窄" : m === "wide" ? "宽" : "常规"}`);
        }}
        pageSize={pageSize}
        onPageSizeChange={(sz) => {
          setPageSize(sz);
          persistPageSetup({ paperSize: sz });
          setNoticeMsg(`打印纸张已设为：${sz}`);
        }}
        printAreaLabel={printAreaLabel}
        onSetPrintArea={() => {
          setPrintAreaLabel(addressLabel);
          persistPageSetup({ printArea: addressLabel });
          setShowPageBreaks(true);
          setNoticeMsg(`已将 ${addressLabel} 设为打印区域并开启分页预览`);
        }}
        onClearPrintArea={() => {
          setPrintAreaLabel(null);
          persistPageSetup({ printArea: undefined });
          setNoticeMsg("已清除自定义打印区域");
        }}
        fitToPage={fitToPage}
        onFitToPageChange={(mode) => {
          setFitToPage(mode);
          persistPageSetup({ fitToPage: mode });
          setNoticeMsg(
            `打印缩放已设为：${
              mode === "fit_width" ? "所有列一页" : mode === "fit_height" ? "所有行一页" : mode === "fit_one" ? "整表一页" : "自动"
            }`,
          );
        }}
        onPrintSheet={openPrintPreview}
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
          const maxR = Math.min(activeSheet.rowCount - 1, autoFilterSpec.row + 1 + 2000);
          const targets: Array<{ range: GridRange; patch: XlsxStylePatch }> = [];
          for (let r = autoFilterSpec.row + 1; r <= maxR; r += 2) {
            targets.push({
              range: {
                startRow: r,
                endRow: r,
                startCol: autoFilterSpec.startCol,
                endCol: autoFilterSpec.endCol,
              },
              patch: { bgColor: "#F1F2EC" },
            });
          }
          void handleApplyStyleBatch(targets);
          setNoticeMsg(
            `已对筛选数据区应用暖纸隔行斑马纹（单事务，共 ${targets.length} 行${
              maxR < activeSheet.rowCount - 1 ? "，超出 2000 行部分未覆盖" : ""
            }）`,
          );
        }}
        onInsertTotalRow={() => handleInsertTotalRow()}
        onAddConditionalFormat={addConditionalFormat}
        onClearConditionalFormats={() => clearConditionalFormats()}
        onOpenConditionalFormatManager={() => setCfManagerOpen(true)}
        onOpenSortDialog={openSortDialog}
        onSetDataValidation={() => {
          if (!activeSheet) return;
          const range = selections[0] ?? {
            startRow: activeRow,
            endRow: activeRow,
            startCol: activeCol,
            endCol: activeCol,
          };
          setPromptSpec({
            title: "设置下拉列表验证",
            hint: "用英文逗号或中文逗号分隔选项，例如：进行中,已完成,待确认",
            fields: [
              {
                key: "options",
                label: "下拉选项",
                value: "进行中,已完成,待确认",
              },
            ],
            onSubmit: (values) => {
              const options = (values.options ?? "")
                .split(/[,，]/)
                .map((item) => item.trim())
                .filter(Boolean);
              if (options.length === 0) return "至少需要填写一个选项";
              const nextRule: DataValidationRule = {
                id: `dv-${Date.now()}`,
                sheetId: activeSheet.sheetId,
                range,
                options,
              };
              const nextAll = [
                ...dvRules.filter(
                  (r) =>
                    r.sheetId !== activeSheet.sheetId ||
                    !rangeContainsCell(r.range, activeRow, activeCol),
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
              setNoticeMsg(
                `已为 ${formatSelectionLabel(activeRow, activeCol, range)} 设置下拉列表验证（${options.length} 项）`,
              );
              return null;
            },
          });
        }}
        onClearDataValidations={() => {
          if (!activeSheet) return;
          setDvRules((prev) => prev.filter((r) => r.sheetId !== activeSheet.sheetId));
          void persistSheetLayout({ dataValidations: [] });
          setNoticeMsg("已清除当前工作表全部数据验证规则");
        }}
        onRemoveDuplicates={handleRemoveDuplicates}
        onExportCsv={() => {
          if (autoFilterRow !== null && activeFilters.size > 0) {
            handleExportFilteredCsv();
            return;
          }
          handleExportCsv();
        }}
        onCopyMarkdown={handleCopyMarkdown}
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
          const next = clampSheetZoom(availW / Math.max(80, selW));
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
        onRibbonOverlayHeightChange={setRibbonOverlayHeight}
      />}

      {/* 覆盖式 Ribbon 固定模块联动占位：将公式栏、列头与冻结行整体紧贴工具栏底边下移，配合 scrollTop 补偿共同覆盖可滚动区 */}
      {!readOnly && ribbonOverlayHeight > 0 && (
        <div style={{ height: ribbonOverlayHeight, flexShrink: 0 }} aria-hidden="true" />
      )}

      {/* M1 · 名称框 + fx 公式编辑栏（只读预览隐藏） */}
      {!readOnly && showFormulaBar && (
        <FormulaBar
          addressLabel={addressLabel}
          value={draftText}
          editing={editing}
          textareaRef={formulaBarInputRef}
          onCaretChange={(caret) => setFormulaCaret(caret)}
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
          onAfterJump={() => {
            scrollContainerRef.current?.focus({ preventScroll: true });
          }}
        />
      )}

      {/* 内联查找与替换条（⌘F / ⌘H，只读预览隐藏） */}
      {!readOnly && findOpen && (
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
                // 用户显式点击「放弃本地修改并重载」即视为明确确认。
                requestReload({ discard: true });
              }}
            >
              放弃本地修改并重载
            </button>
          </div>
        </div>
      )}

      {/* 强制重载脏态确认（P0-2） */}
      {confirmReloadOpen && (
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
            gap: "12px",
          }}
        >
          <span>工作簿存在未保存修改，从磁盘重载将丢弃这些修改。确认继续？</span>
          <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
            <button
              type="button"
              className="ed-tb-btn"
              style={{ color: "var(--rust)" }}
              onClick={() => requestReload({ discard: true })}
            >
              确认放弃并重载
            </button>
            <button type="button" className="ed-tb-btn" onClick={() => setConfirmReloadOpen(false)}>
              取消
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

      {/* M3 · 画布原生 AI Diff 裁决条（只读预览隐藏） */}
      {!readOnly && (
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
          onAcceptAll={() => void handleAcceptAllProposals()}
          onRejectAll={() => void handleRejectAllProposals()}
          batchBusy={batchAdjudicating}
        />
      )}

      {inlineAssist && (
        <SheetInlineAssistPopover
          anchor={inlineAssist.anchor}
          rangeLabel={`${activeSheet?.name ?? ""}!${inlineAssist.selectionPreview}`}
          selectionPreview={inlineAssist.selectionPreview}
          mode={assistMode}
          preview={assistPreview}
          generating={assistGenerating}
          error={assistError}
          onGenerate={generateInlineAssist}
          onApply={applyInlineAssist}
          onSwitchMode={setAssistMode}
          onDismiss={() => {
            assistRequestRef.current = null;
            setInlineAssist(null);
            setAssistPreview(null);
          }}
        />
      )}

      {/* M2 / WP-2.1 · 共享 High-DPI Canvas 2D 主网格视口 + DOM 轻量覆盖层 */}
      <SheetCanvasViewport
        loading={loading}
        readOnly={readOnly}
        sheetName={activeSheet?.name ?? "电子表格"}
        canvasRef={canvasRef}
        scrollContainerRef={scrollContainerRef}
        totalWidth={(activeLayout?.totalWidth ?? 1600) + (activeLayout?.headerWidth ?? 46)}
        totalHeight={(activeLayout?.totalHeight ?? 2400) + (activeLayout?.headerHeight ?? 24)}
        cursorStyle={cursorStyle}
        onScroll={handleScroll}
        onMouseDown={handlePointerDown}
        onMouseMove={handlePointerMove}
        onMouseUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleGridContextMenu}
        onKeyDown={handleGridKeyDown}
        onPaste={handlePaste}
      >
            {/* M6 · 与数据实时联动的浮动图表覆盖层（只读态禁用拖拽/删除，仅保留选中高亮 + 数据源彩框） */}
            {activeData && activeSheet && (
              <FloatingChartLayer
                ref={chartLayerRef}
                charts={charts
                  .filter((c) => c.sheetId === activeSheet.sheetId)
                  .map((c) => (readOnly ? { ...c, readOnly: true } : c))}
                data={activeData}
                viewport={chartViewportMetrics}
                scrollRef={scrollPosRef}
                selectedChartId={selectedChartId}
                onSelectChart={(id) => setSelectedChartId(id)}
                onExportChart={handleExportChartVisual}
                onUpdateChart={(id, patch, commit = true) => {
                  if (readOnly) return;
                  const target = charts.find((c) => c.id === id);
                  if (target?.external || target?.readOnly) return;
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
                  if (readOnly) return;
                  const target = charts.find((c) => c.id === id);
                  if (target?.external || target?.readOnly) return;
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

            {/* M3 · 常驻同节点 IME 安全格内编辑器（只读预览不挂载） */}
            {!readOnly && (
              <CellInlineEditor
                inputRef={gridInputRef}
                rect={editorRect}
                visible={
                  editing && editSource === "cell" && !editingOnOtherSheet && Boolean(editorRect)
                }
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
                onCaretChange={(caret) => setFormulaCaret(caret)}
                onCommit={(move) => {
                  // 跨表 Point Mode 切换视图会隐藏内联编辑器并触发 blur：
                  // 该次 blur 不得把草稿提前落盘（编辑目标/草稿必须保留）。
                  if (suppressInlineCommitRef.current) return;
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
            )}
            {!readOnly && editing && editorRect && (
              <FormulaAutocomplete
                input={draftText}
                anchorLeft={editorRect.x}
                anchorTop={editorRect.y + editorRect.height + 2}
                onSelect={(nextFormula) => setDraftText(nextFormula)}
              />
            )}
            {/* S3 · 画布原生 AI Diff 单元格悬停前后对比气泡 */}
            {!readOnly && hoveredDiff && (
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
            {!readOnly && activeDvOptions && activeLayout && !editing && activeSheet && (() => {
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
            {!readOnly && lastPaste && (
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
      </SheetCanvasViewport>

      {/* M3 / S2 · 多场景右键菜单（单元格 / 行头 / 列头，只读预览隐藏） */}
      {!readOnly && contextMenu && (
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
          onCiteToAgent={handleCiteToAgent}
          onExportVisual={handleExportSelectionVisual}
        />
      )}

      {/* M5 · 列头自动筛选浮层（只读预览隐藏） */}
      {!readOnly && filterPopover && activeData && autoFilterRow !== null && (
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
      <div
        style={{ display: "contents" }}
        onMouseDownCapture={() => {
          // 公式 Point Mode 下点击工作表标签会让内联编辑器 blur：
          // 先在捕获阶段短路 blur 提交，草稿与编辑目标留待跨表点选后继续使用。
          // 0ms 后复位，保证只吞掉这一次真实的 blur，不影响之后的正常提交。
          if (!pointModeEditing) return;
          suppressInlineCommitRef.current = true;
          window.setTimeout(() => {
            suppressInlineCommitRef.current = false;
          }, 0);
        }}
      >
      <SheetTabBar
        sheets={sheets}
        activeSheetId={activeSheet?.sheetId ?? ""}
        stats={selectionStats}
        zoom={zoom}
        readOnly={readOnly}
        onSelectSheet={(sid) => {
          // WP-2.4B-5 · 跨表 Point Mode：编辑公式时切表保留 editing/draftText/光标位与编辑目标，
          // 切回原表恢复草稿继续编辑；非公式编辑沿用既有「切表取消编辑」语义。
          if (pointModeEditing && editTarget) {
            const seq = (sheetSwitchSeqRef.current += 1);
            setActiveSheetId(sid);
            if (sid === editTarget.sheetId) {
              // 切回被编辑的工作表：恢复内联编辑器与草稿，光标回到离开时的位置。
              setEditSource("cell");
              setActiveRow(editTarget.row);
              setActiveCol(editTarget.col);
              setSelections([
                {
                  startRow: editTarget.row,
                  startCol: editTarget.col,
                  endRow: editTarget.row,
                  endCol: editTarget.col,
                },
              ]);
              requestAnimationFrame(() => {
                if (seq !== sheetSwitchSeqRef.current) return;
                const sc = scrollContainerRef.current;
                const layout = activeLayoutRef.current;
                if (sc && layout) {
                  sc.scrollTop = layout.rowTop(editTarget.row);
                  sc.scrollLeft = layout.colLeft(editTarget.col);
                  scrollPosRef.current = { left: sc.scrollLeft, top: sc.scrollTop };
                }
                const input = gridInputRef.current;
                input?.focus({ preventScroll: true });
                input?.setSelectionRange(formulaCaret, formulaCaret);
                bumpRender();
              });
              return;
            }
            // 切到其他工作表点选：视图归零，焦点交给公式栏继续输入（内联编辑器保持隐藏）。
            setActiveRow(0);
            setActiveCol(0);
            setSelections([{ startRow: 0, startCol: 0, endRow: 0, endCol: 0 }]);
            if (scrollContainerRef.current) {
              scrollContainerRef.current.scrollTop = 0;
              scrollContainerRef.current.scrollLeft = 0;
            }
            scrollPosRef.current = { left: 0, top: 0 };
            requestAnimationFrame(() => {
              if (seq !== sheetSwitchSeqRef.current) return;
              setEditSource("formula_bar");
              formulaBarInputRef.current?.focus({ preventScroll: true });
            });
            return;
          }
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
        onZoomChange={(next) => {
          applyZoom(next);
          onZoomChange?.(next);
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
      </div>

      {/* WP-2.5 · 未保存改动导航：从已删除的「审阅」页签迁出为状态栏上方轻量悬浮条 */}
      {!readOnly && sheetUnsavedController.hasChanges && (
        <div
          className="sheet-unsaved-dock"
          title={`${fileName} · 未保存改动`}
          style={{
            display: "flex",
            alignItems: "stretch",
            gap: "6px",
            padding: "4px 10px",
            background: "var(--bg-elevated, #F8F5EC)",
            borderTop: "1px solid var(--rule, rgba(14,12,10,0.10))",
            flexShrink: 0,
            overflowX: "auto",
          }}
        >
          <UnsavedChangesDock controller={sheetUnsavedController} />
        </div>
      )}

      {!readOnly && (
        <EditorStatusBar
          editor={null}
          metrics={statusMetrics}
          tabState={tabState}
          converting={loading}
          onSave={() => void handleSave()}
        />
      )}

      {/* WP-2.4a · 内联输入弹窗（行高/列宽/超链接/下拉选项），取代系统 window.prompt */}
      <SheetPromptDialog spec={promptSpec} onClose={() => setPromptSpec(null)} />

      {sortDialog && (
        <SortDialog
          rangeLabel={sortDialog.rangeLabel}
          columns={sortDialog.columns}
          initialKeys={sortDialog.keys}
          initialHasHeader={sortDialog.hasHeader}
          onClose={() => setSortDialog(null)}
          onApply={handleApplySort}
        />
      )}

      {!readOnly && cfManagerOpen && (
        <ConditionalFormatManager
          rules={sheetConditionalFormats}
          selectionLabel={addressLabel}
          onClose={() => setCfManagerOpen(false)}
          onSave={saveConditionalFormats}
          onDelete={deleteConditionalFormat}
          onAddPreset={addConditionalFormat}
          onClearSelection={() => clearConditionalFormats(selections[0])}
          onClearAll={() => clearConditionalFormats()}
        />
      )}

      {/* P1-11 · 临时打印视图：全表数据渲染为 HTML 表格，经 prv.print 调起系统打印（支持存为 PDF）。 */}
      {printOpen &&
        createPortal(
          <div
            className="sheet-print-overlay"
            role="dialog"
            aria-label="表格打印预览"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 3000,
              display: "flex",
              flexDirection: "column",
              background: "#fff",
            }}
          >
            <div
              className="sheet-print-toolbar"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                padding: "8px 16px",
                borderBottom: "1px solid var(--rule, #ddd)",
                background: "var(--bg-elevated, #F8F5EC)",
                fontSize: 12,
              }}
            >
              <strong>打印预览 · {activeSheet?.name ?? ""}</strong>
              <span style={{ color: "var(--ink-3, #666)" }}>
                {pageSize} · {pageOrientation === "portrait" ? "纵向" : "横向"} · 边距{" "}
                {pageMargin === "narrow" ? "窄" : pageMargin === "wide" ? "宽" : "常规"}
                {printAreaLabel ? ` · 打印区域 ${printAreaLabel}` : ""}
              </span>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="ed-tb-btn"
                disabled={printBusy}
                onClick={() => {
                  void printCurrentWindow();
                }}
              >
                打印
              </button>
              <button type="button" className="ed-tb-btn" onClick={() => setPrintOpen(false)}>
                关闭
              </button>
            </div>
            <div style={{ flex: 1, overflow: "auto", padding: "16px", background: "#E9E5DA" }}>
              <div
                style={{
                  background: "#fff",
                  margin: "0 auto",
                  padding: "12mm",
                  maxWidth: pageOrientation === "landscape" ? "1100px" : "820px",
                  boxShadow: "0 2px 12px rgba(0,0,0,0.15)",
                }}
              >
                <table
                  style={{
                    borderCollapse: "collapse",
                    width: "100%",
                    fontSize: 10,
                    tableLayout: "fixed",
                  }}
                >
                  {(() => {
                    const parts = printAreaLabel?.split(":") ?? [];
                    const start = parts[0] ? parseA1Address(parts[0]) : null;
                    const finish = parts[1] ? parseA1Address(parts[1]) : start;
                    const rowStart = start && finish ? Math.min(start.row, finish.row) : 0;
                    const rowEnd =
                      start && finish ? Math.max(start.row, finish.row) : printMatrix.length - 1;
                    const colStart = start && finish ? Math.min(start.col, finish.col) : 0;
                    const colEnd =
                      start && finish
                        ? Math.max(start.col, finish.col)
                        : (printMatrix[0]?.length ?? 1) - 1;

                    // 合并格：锚点携带 rowspan/colspan，其余格从渲染序列中剔除。
                    const mergeAnchor = new Map<string, { rowSpan: number; colSpan: number }>();
                    const mergeCovered = new Set<string>();
                    for (const merge of activeSheet?.merges ?? []) {
                      if (
                        merge.startRow < rowStart ||
                        merge.startCol < colStart ||
                        merge.endRow > rowEnd ||
                        merge.endCol > colEnd
                      ) {
                        continue;
                      }
                      mergeAnchor.set(`${merge.startRow}:${merge.startCol}`, {
                        rowSpan: merge.endRow - merge.startRow + 1,
                        colSpan: merge.endCol - merge.startCol + 1,
                      });
                      for (let r = merge.startRow; r <= merge.endRow; r += 1) {
                        for (let c = merge.startCol; c <= merge.endCol; c += 1) {
                          if (r !== merge.startRow || c !== merge.startCol) {
                            mergeCovered.add(`${r}:${c}`);
                          }
                        }
                      }
                    }

                    // `_xlnm.Print_Titles`：重复表头行进 <thead>，浏览器逐页重复。
                    const printTitles = parsePrintTitleRows(activeSheet?.pageSetup?.printTitles);
                    const titleRows = printTitles
                      ? Array.from(
                          { length: printTitles.end - printTitles.start + 1 },
                          (_, i) => printTitles.start + i,
                        ).filter((r) => r >= rowStart && r <= rowEnd)
                      : [];

                    const renderRow = (rowIdx: number) => (
                      <tr key={rowIdx}>
                        <th
                          style={{
                            border: "1px solid #B9B3A6",
                            background: "#F3EFE5",
                            color: "#6B6255",
                            fontWeight: 400,
                            padding: "2px 5px",
                            textAlign: "right",
                          }}
                        >
                          {rowIdx + 1}
                        </th>
                        {Array.from({ length: colEnd - colStart + 1 }, (_, ci) => colStart + ci).map(
                          (colIdx) => {
                            if (mergeCovered.has(`${rowIdx}:${colIdx}`)) return null;
                            const merge = mergeAnchor.get(`${rowIdx}:${colIdx}`);
                            const styleIndex = printStyles[rowIdx]?.[colIdx];
                            const cellStyle =
                              styleIndex !== undefined && styleIndex >= 0
                                ? styles[styleIndex]
                                : undefined;
                            return (
                              <td
                                key={colIdx}
                                rowSpan={merge?.rowSpan}
                                colSpan={merge?.colSpan}
                                style={printCellCss(cellStyle)}
                              >
                                {printMatrix[rowIdx]?.[colIdx] ?? ""}
                              </td>
                            );
                          },
                        )}
                      </tr>
                    );

                    const bodyRows = Array.from(
                      { length: Math.max(0, rowEnd - rowStart + 1) },
                      (_, i) => rowStart + i,
                    ).filter((r) => !titleRows.includes(r));

                    return (
                      <>
                        <colgroup>
                          <col style={{ width: "44px" }} />
                          {Array.from(
                            { length: colEnd - colStart + 1 },
                            (_, ci) => colStart + ci,
                          ).map((colIdx) => (
                            <col
                              key={colIdx}
                              style={{
                                width: `${printColWidthPx(
                                  activeSheet?.colWidths?.[String(colIdx)],
                                )}px`,
                              }}
                            />
                          ))}
                        </colgroup>
                        {titleRows.length > 0 ? <thead>{titleRows.map(renderRow)}</thead> : null}
                        <tbody>{bodyRows.map(renderRow)}</tbody>
                      </>
                    );
                  })()}
                </table>
              </div>
            </div>
            <style>{`@media print {
  body * { visibility: hidden !important; }
  .sheet-print-overlay, .sheet-print-overlay * { visibility: visible !important; }
  .sheet-print-overlay { position: absolute !important; inset: 0 !important; height: auto !important; }
  .sheet-print-toolbar { display: none !important; }
  @page { size: ${pageSize} ${pageOrientation}; margin: ${
    pageMargin === "narrow" ? "6mm" : pageMargin === "wide" ? "20mm" : "12mm"
  }; }
}`}</style>
          </div>,
          document.body,
        )}
    </div>
  );
}
