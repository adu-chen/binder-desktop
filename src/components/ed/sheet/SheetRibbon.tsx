import { useCallback, useEffect, useRef, useState } from "react";
import { listLocalFonts } from "../../../services/fontService";
import type { XlsxStyleDef, XlsxStylePatch } from "../../../services/xlsxService";
import type { SheetChartKind } from "./overlays/FloatingChartLayer";
import {
  SHEET_CELL_STYLE_PRESETS,
  SHEET_FORMULA_CATEGORIES,
  SheetColorPalette,
  SheetGlassMenu,
  SheetIcon,
  SheetRibbonGroup,
} from "./sheetToolbarParts";
import { UnsavedChangesDock } from "../UnsavedChangesDock";
import type { UnsavedChangesController } from "../unsavedChangesModel";

export type SheetRegularTab = "home" | "insert" | "layout" | "formulas" | "data" | "review" | "view";
export type SheetContextTab = "chartFormat" | "tableDesign" | "aiDiff";
export type SheetRibbonTab = SheetRegularTab | SheetContextTab;

const REGULAR_TABS: ReadonlyArray<{ id: SheetRegularTab; label: string }> = [
  { id: "home", label: "开始" },
  { id: "insert", label: "插入" },
  { id: "layout", label: "页面布局" },
  { id: "formulas", label: "公式" },
  { id: "data", label: "数据" },
  { id: "review", label: "审阅" },
  { id: "view", label: "视图" },
];

const FONT_FAMILIES = [
  "PingFang SC",
  "Microsoft YaHei",
  "SimSun",
  "SimHei",
  "KaiTi",
  "IBM Plex Sans",
  "Calibri",
  "Arial",
] as const;

const FONT_SIZES: ReadonlyArray<{ label: string; pt: number }> = [
  { label: "8", pt: 8 },
  { label: "9 (小五)", pt: 9 },
  { label: "10", pt: 10 },
  { label: "10.5 (五号)", pt: 10.5 },
  { label: "11", pt: 11 },
  { label: "12 (小四)", pt: 12 },
  { label: "14 (四号)", pt: 14 },
  { label: "16 (三号)", pt: 16 },
  { label: "18", pt: 18 },
  { label: "20", pt: 20 },
  { label: "24", pt: 24 },
  { label: "28", pt: 28 },
  { label: "36", pt: 36 },
  { label: "48", pt: 48 },
];

const NUM_FMT_PRESETS: ReadonlyArray<{ label: string; numFmt: string | null; numFmtId?: number | null }> = [
  { label: "常规", numFmt: null, numFmtId: 0 },
  { label: "千分位 (#,##0)", numFmt: "#,##0" },
  { label: "两位小数 (#,##0.00)", numFmt: "#,##0.00" },
  { label: "人民币 (¥#,##0.00)", numFmt: "¥#,##0.00" },
  { label: "美元 ($#,##0.00)", numFmt: "$#,##0.00" },
  { label: "欧元 (€#,##0.00)", numFmt: "€#,##0.00" },
  { label: "会计专用 (¥#,##0.00_);(¥#,##0.00)", numFmt: "¥#,##0.00_);(¥#,##0.00)" },
  { label: "百分比 (0.00%)", numFmt: "0.00%" },
  { label: "短日期 (yyyy-mm-dd)", numFmt: "yyyy-mm-dd" },
  { label: "长日期 (yyyy年m月d日)", numFmt: "yyyy年m月d日" },
  { label: "时间 (hh:mm:ss)", numFmt: "hh:mm:ss" },
  { label: "科学计数 (0.00E+00)", numFmt: "0.00E+00" },
  { label: "文本 (@)", numFmt: "@" },
];

const BORDER_LINE_STYLES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "thin", label: "细实线 (thin)" },
  { id: "medium", label: "中实线 (medium)" },
  { id: "thick", label: "粗实线 (thick)" },
  { id: "double", label: "双线 (double)" },
  { id: "dashed", label: "虚线 (dashed)" },
  { id: "dotted", label: "点线 (dotted)" },
  { id: "hair", label: "极细线 (hair)" },
  { id: "dashDot", label: "点划线 (dashDot)" },
  { id: "dashDotDot", label: "双点划线 (dashDotDot)" },
  { id: "mediumDashed", label: "中虚线 (mediumDashed)" },
  { id: "mediumDashDot", label: "中点划线 (mediumDashDot)" },
  { id: "mediumDashDotDot", label: "中双点划线 (mediumDashDotDot)" },
  { id: "slantDashDot", label: "斜点划线 (slantDashDot)" },
];

const CHART_PALETTE_NAMES = ["Binder 暖锈红", "商务深蓝", "出版森绿", "暖金典雅"] as const;

function adjustDecimalFormat(curFmt: string | undefined, delta: 1 | -1): string {
  const fmt = (curFmt ?? "").trim();
  const isPercent = fmt.endsWith("%");
  const base = isPercent ? fmt.slice(0, -1) : fmt;
  const dotIdx = base.indexOf(".");
  let decimals = 0;
  let prefix = base;
  if (dotIdx >= 0) {
    prefix = base.slice(0, dotIdx);
    const decPart = base.slice(dotIdx + 1);
    decimals = (decPart.match(/0/g) ?? []).length;
  } else if (!base || base === "General" || base === "@") {
    prefix = "#,##0";
    decimals = 0;
  }
  const nextDecimals = Math.max(0, Math.min(6, decimals + delta));
  const decStr = nextDecimals > 0 ? `.${"0".repeat(nextDecimals)}` : "";
  return `${prefix}${decStr}${isPercent ? "%" : ""}`;
}

export interface SelectedChartContext {
  id: string;
  kind: SheetChartKind;
  title: string;
  showLegend?: boolean;
  showDataLabels?: boolean;
  showGridlines?: boolean;
  transpose?: boolean;
  paletteIdx?: number;
  external?: boolean;
  readOnly?: boolean;
}

export interface SheetRibbonProps {
  fileName: string;
  relPath: string;
  protectedSheet: boolean;
  dirty: boolean;
  saving: boolean;
  revision: number;
  canUndo: boolean;
  canRedo: boolean;
  activeStyle?: XlsxStyleDef;
  isSelectionMerged: boolean;
  formatPainterActive: boolean;
  showGridlines: boolean;
  showHeaders: boolean;
  showFormulas: boolean;
  showFormulaBar?: boolean;
  autoFilterActive: boolean;
  hasActiveFilters: boolean;
  inAutoFilterRange?: boolean;
  showPageBreaks: boolean;
  pageOrientation: "portrait" | "landscape";
  freezeRows: number;
  freezeCols: number;
  zoom: number;
  selectionAddress?: string;
  selectedChart?: SelectedChartContext | null;
  pendingProposalsCount?: number;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste?: () => void;
  onPasteValuesOnly?: () => void;
  onPasteTranspose?: () => void;
  onClearSelection: () => void;
  onClearFormats?: () => void;
  onClearAll?: () => void;
  onToggleFormatPainter: () => void;
  onApplyStyle: (patch: XlsxStylePatch) => void;
  onToggleMerge: () => void;
  onMutateGrid?: (axis: "row" | "col", delta: number) => void;
  onSetRowHeightPrompt?: () => void;
  onSetColWidthPrompt?: () => void;
  onToggleHideRow?: () => void;
  onToggleHideCol?: () => void;
  onUnhideAll?: () => void;
  onAddSheet?: () => void;
  onInsertHyperlink?: () => void;
  onInsertAutoSum: () => void;
  onInsertFormulaPrefix: (fnName: string) => void;
  onCheckFormulaErrors?: () => void;
  onRecalculate?: () => void;
  onInsertChart: (kind: SheetChartKind) => void;
  onUpdateSelectedChart?: (patch: Partial<Omit<SelectedChartContext, "id">>) => void;
  onDeleteSelectedChart?: () => void;
  onTogglePageBreaks: () => void;
  onTogglePageOrientation: () => void;
  pageMargin?: "normal" | "narrow" | "wide";
  onPageMarginChange?: (m: "normal" | "narrow" | "wide") => void;
  pageSize?: "A4" | "A3" | "A5" | "B5" | "Letter";
  onPageSizeChange?: (s: "A4" | "A3" | "A5" | "B5" | "Letter") => void;
  printAreaLabel?: string | null;
  onSetPrintArea?: () => void;
  onClearPrintArea?: () => void;
  fitToPage?: "auto" | "fit_width" | "fit_height" | "fit_one";
  onFitToPageChange?: (mode: "auto" | "fit_width" | "fit_height" | "fit_one") => void;
  onPrintSheet: () => void;
  onSortAsc: () => void;
  onSortDesc: () => void;
  onToggleAutoFilter: () => void;
  onClearFilters: () => void;
  onFreezeFilterHeader?: () => void;
  onApplyZebraStripes?: () => void;
  onInsertTotalRow?: () => void;
  onAddConditionalFormat?: (preset: "data_bar" | "color_scale" | "highlight_gt_zero" | "highlight_lt_zero") => void;
  onClearConditionalFormats?: () => void;
  onSetDataValidation?: () => void;
  onClearDataValidations?: () => void;
  onRemoveDuplicates?: () => void;
  onExportCsv: () => void;
  onCopyMarkdown?: () => void;
  onCiteToAgent: () => void;
  onToggleGridlines: () => void;
  onToggleHeaders: () => void;
  onToggleFormulas: () => void;
  onToggleFormulaBar?: () => void;
  onFreezeTopRow: () => void;
  onFreezeFirstCol: () => void;
  onFreezeAtActive: () => void;
  onUnfreeze: () => void;
  onZoomChange: (nextZoom: number) => void;
  onZoomToSelection?: () => void;
  onOpenFind: () => void;
  onFocusProposal?: (dir: "prev" | "next" | "current") => void;
  onAcceptCurrentProposal?: () => void;
  onRejectCurrentProposal?: () => void;
  onAcceptAllProposals?: () => void;
  onRejectAllProposals?: () => void;
  onAskAgentAboutProposal?: () => void;
  onNotice: (msg: string) => void;
  onRibbonOverlayHeightChange?: (height: number) => void;
  unsavedChanges?: UnsavedChangesController;
}

/**
 * ED-X-R-16 · Binder BXlsx 方案 C 卡片分组精工 Ribbon（6 常驻 + 3 动态上下文）。
 * 视觉体系与 BDocx ED-X-R-08 完全同源：32px 极简顶栏 + 80px 暖纸托盘 + 纯白分组卡片 + macOS 毛玻璃下拉 + 24×24 线性图标。
 */
/** 视图级固定态记忆（跨标签卸载重挂保持 XLSX 工具栏固定及上次常驻标签，与其他格式独立）。 */
let persistedSheetRibbonPinned = false;
let persistedSheetRegularTab: SheetRegularTab = "home";

export function SheetRibbon({
  fileName,
  relPath,
  protectedSheet,
  dirty,
  saving,
  revision,
  canUndo,
  canRedo,
  activeStyle,
  isSelectionMerged,
  formatPainterActive,
  showGridlines,
  showHeaders,
  showFormulas,
  showFormulaBar = true,
  autoFilterActive,
  hasActiveFilters,
  inAutoFilterRange = false,
  showPageBreaks,
  pageOrientation,
  freezeRows,
  freezeCols,
  zoom,
  selectionAddress = "A1",
  selectedChart = null,
  pendingProposalsCount = 0,
  onUndo,
  onRedo,
  onSave,
  onCopy,
  onCut,
  onPaste,
  onPasteValuesOnly,
  onPasteTranspose,
  onClearSelection,
  onClearFormats,
  onClearAll,
  onToggleFormatPainter,
  onApplyStyle,
  onToggleMerge,
  onMutateGrid,
  onSetRowHeightPrompt,
  onSetColWidthPrompt,
  onToggleHideRow,
  onToggleHideCol,
  onUnhideAll,
  onAddSheet,
  onInsertHyperlink,
  onInsertAutoSum,
  onInsertFormulaPrefix,
  onCheckFormulaErrors,
  onRecalculate,
  onInsertChart,
  onUpdateSelectedChart,
  onDeleteSelectedChart,
  onTogglePageBreaks,
  onTogglePageOrientation,
  pageMargin = "normal",
  onPageMarginChange,
  pageSize = "A4",
  onPageSizeChange,
  printAreaLabel = null,
  onSetPrintArea,
  onClearPrintArea,
  fitToPage = "auto",
  onFitToPageChange,
  onPrintSheet,
  onSortAsc,
  onSortDesc,
  onToggleAutoFilter,
  onClearFilters,
  onFreezeFilterHeader,
  onApplyZebraStripes,
  onInsertTotalRow,
  onAddConditionalFormat,
  onClearConditionalFormats,
  onSetDataValidation,
  onClearDataValidations,
  onRemoveDuplicates,
  onExportCsv,
  onCopyMarkdown,
  onCiteToAgent,
  onToggleGridlines,
  onToggleHeaders,
  onToggleFormulas,
  onToggleFormulaBar,
  onFreezeTopRow,
  onFreezeFirstCol,
  onFreezeAtActive,
  onUnfreeze,
  onZoomChange,
  onZoomToSelection,
  onOpenFind,
  onFocusProposal,
  onAcceptCurrentProposal,
  onRejectCurrentProposal,
  onAcceptAllProposals,
  onRejectAllProposals,
  onAskAgentAboutProposal,
  onNotice,
  onRibbonOverlayHeightChange,
  unsavedChanges,
}: SheetRibbonProps) {
  const [activeTab, setActiveTab] = useState<SheetRibbonTab>(() => persistedSheetRegularTab);
  const [ribbonOpen, setRibbonOpen] = useState(() => persistedSheetRibbonPinned);
  const [pinned, setPinned] = useState(() => persistedSheetRibbonPinned);
  const ribbonRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = ribbonRootRef.current;
    if (!root || !onRibbonOverlayHeightChange) return;
    const report = () => {
      const tray = root.querySelector<HTMLElement>(".ed-rb-ribbon:not([hidden])");
      onRibbonOverlayHeightChange(tray ? tray.getBoundingClientRect().height : 0);
    };
    report();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(report) : null;
    const tray = root.querySelector<HTMLElement>(".ed-rb-ribbon");
    if (tray && ro) ro.observe(tray);
    window.addEventListener("resize", report);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [ribbonOpen, onRibbonOverlayHeightChange]);
  const [fontList, setFontList] = useState<string[]>([...FONT_FAMILIES]);
  const [borderStyle, setBorderStyle] = useState<string>("thin");
  const [borderColor, setBorderColor] = useState<string>("#374151");
  const lastRegularTabRef = useRef<SheetRegularTab>(persistedSheetRegularTab);
  const prevChartIdRef = useRef<string | null>(null);
  const prevInAutoFilterRef = useRef<boolean>(inAutoFilterRange);
  const prevPendingProposalsRef = useRef<number>(pendingProposalsCount);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  void onNotice;
  void fileName;
  void relPath;
  void revision;
  void canUndo;
  void canRedo;
  void onUndo;
  void onRedo;
  void onCiteToAgent;
  void selectionAddress;

  useEffect(() => {
    let alive = true;
    void listLocalFonts()
      .then((res) => {
        if (!alive || !res?.length) return;
        setFontList(Array.from(new Set([...FONT_FAMILIES, ...res])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 动态上下文标签自动切入 / 退回规则（边沿触发，避免从「视图」手动调出动态工具栏时被误踢回）
  useEffect(() => {
    const nextId = selectedChart?.id ?? null;
    if (nextId && nextId !== prevChartIdRef.current) {
      setActiveTab("chartFormat");
    } else if (!nextId && prevChartIdRef.current && activeTab === "chartFormat") {
      setActiveTab(lastRegularTabRef.current);
    }
    prevChartIdRef.current = nextId;
  }, [selectedChart?.id, activeTab]);

  useEffect(() => {
    if (!inAutoFilterRange && prevInAutoFilterRef.current && activeTab === "tableDesign") {
      setActiveTab(lastRegularTabRef.current);
    }
    prevInAutoFilterRef.current = inAutoFilterRange;
  }, [inAutoFilterRange, activeTab]);

  useEffect(() => {
    if (pendingProposalsCount === 0 && prevPendingProposalsRef.current > 0 && activeTab === "aiDiff") {
      setActiveTab(lastRegularTabRef.current);
    }
    prevPendingProposalsRef.current = pendingProposalsCount;
  }, [pendingProposalsCount, activeTab]);

  const updateScrollArrows = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollArrows();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateScrollArrows);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab, ribbonOpen, updateScrollArrows]);

  useEffect(() => {
    if (!ribbonOpen || pinned) return;
    const onOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && ribbonRootRef.current?.contains(target)) return;
      setRibbonOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRibbonOpen(false);
    };
    document.addEventListener("mousedown", onOutsideMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutsideMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [ribbonOpen, pinned]);

  const selectTab = (tab: SheetRibbonTab) => {
    if (
      tab === "home" ||
      tab === "insert" ||
      tab === "layout" ||
      tab === "formulas" ||
      tab === "data" ||
      tab === "view"
    ) {
      lastRegularTabRef.current = tab;
      persistedSheetRegularTab = tab;
    }
    if (ribbonOpen && activeTab === tab && !pinned) {
      setRibbonOpen(false);
      return;
    }
    setActiveTab(tab);
    setRibbonOpen(true);
  };

  const toggleRibbonPin = () => {
    if (pinned) {
      persistedSheetRibbonPinned = false;
      setPinned(false);
      setRibbonOpen(false);
    } else {
      persistedSheetRibbonPinned = true;
      setPinned(true);
      setRibbonOpen(true);
    }
  };

  const scrollRibbonBy = (dx: number) => {
    scrollRef.current?.scrollBy({ left: dx, behavior: "smooth" });
  };

  const hasFreeze = freezeRows > 0 || freezeCols > 0;
  const curFont = activeStyle?.fontFamily ?? "PingFang SC";
  const curSize = activeStyle?.fontSize ?? 11;
  const displayFonts = fontList.includes(curFont) ? fontList : [curFont, ...fontList];
  const curNumFmtLabel =
    NUM_FMT_PRESETS.find((p) => p.numFmt && p.numFmt === activeStyle?.numFmt)?.label.split(" ")[0] ??
    (activeStyle?.numFmt ? "自定义" : "常规");

  const stepFontSize = (dir: 1 | -1) => {
    const pts = FONT_SIZES.map((s) => s.pt);
    const idx = pts.findIndex((p) => p >= curSize);
    const curIdx = idx === -1 ? pts.length - 1 : idx;
    const nextIdx = Math.max(0, Math.min(pts.length - 1, curIdx + dir));
    onApplyStyle({ fontSize: pts[nextIdx] });
  };

  return (
    <div ref={ribbonRootRef} className="sheet-ribbon" role="region" aria-label="电子表格功能区">
      {/* 32px 极简顶部 Chrome（左侧保存/导出/打印、右侧 100% 与固定图钉，完全对齐 BDocx .ed-rb-top） */}
      <div className="ed-rb-top">
        <div className="ed-rb-quick" aria-label="编辑器工具">
          <button
            type="button"
            className={"ed-rb-icon-btn" + (dirty ? " active" : "")}
            title={saving ? "保存中…" : dirty ? "保存工作簿 * (⌘S)" : "保存工作簿 (⌘S)"}
            aria-label={saving ? "保存中…" : dirty ? "保存 *" : "保存 (⌘S)"}
            disabled={saving}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onSave}
          >
            <SheetIcon name="save" size={15} />
          </button>
          <button
            type="button"
            className="ed-rb-icon-btn"
            title="导出当前工作表为 UTF-8 CSV"
            aria-label="导出 CSV"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onExportCsv}
          >
            <SheetIcon name="export" size={15} />
          </button>
          <button
            type="button"
            className="ed-rb-icon-btn"
            title="打印工作表 (⌘P)"
            aria-label="打印"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onPrintSheet}
          >
            <SheetIcon name="print" size={15} />
          </button>
        </div>

        {/* 中部：6 常驻 + 3 动态上下文标签页 */}
        <div className="ed-rb-tabs" role="tablist" aria-label="表格 Ribbon 标签">
          {REGULAR_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={ribbonOpen && activeTab === t.id}
              className={"ed-rb-tab" + (ribbonOpen && activeTab === t.id ? " active" : "")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectTab(t.id)}
            >
              {t.label}
            </button>
          ))}

          {(selectedChart || (ribbonOpen && activeTab === "chartFormat")) && (
            <button
              type="button"
              role="tab"
              aria-selected={ribbonOpen && activeTab === "chartFormat"}
              className={"ed-rb-tab contextual" + (ribbonOpen && activeTab === "chartFormat" ? " active" : "")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectTab("chartFormat")}
            >
              图表工具
            </button>
          )}

          {(inAutoFilterRange || (ribbonOpen && activeTab === "tableDesign")) && (
            <button
              type="button"
              role="tab"
              aria-selected={ribbonOpen && activeTab === "tableDesign"}
              className={"ed-rb-tab contextual" + (ribbonOpen && activeTab === "tableDesign" ? " active" : "")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectTab("tableDesign")}
            >
              筛选表
            </button>
          )}

          {(pendingProposalsCount > 0 || (ribbonOpen && activeTab === "aiDiff")) && (
            <button
              type="button"
              role="tab"
              aria-selected={ribbonOpen && activeTab === "aiDiff"}
              className={"ed-rb-tab contextual" + (ribbonOpen && activeTab === "aiDiff" ? " active" : "")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectTab("aiDiff")}
            >
              AI 提案{pendingProposalsCount > 0 ? ` (${pendingProposalsCount})` : ""}
            </button>
          )}
        </div>

        {/* 右侧：对齐 BDocx 顶栏右侧（快捷视图 100% + 固定图钉，不放独立 AI 按钮） */}
        <div className="ed-rb-top-right">
          {protectedSheet && (
            <span
              title="当前工作表已开启原生工作表保护，后端将拒绝覆写"
              style={{
                fontSize: "10px",
                padding: "1px 5px",
                marginRight: "4px",
                background: "var(--rust-bg)",
                color: "var(--rust)",
                borderRadius: "3px",
              }}
            >
              受保护
            </span>
          )}
          <div className="ed-rb-top-quick" role="group" aria-label="快捷视图控制">
            <button
              type="button"
              className={"ed-rb-top-qbtn" + (Math.round(zoom * 100) === 100 ? " active" : "")}
              title="一键调整至 100% 比例"
              aria-label="100% 比例"
              aria-pressed={Math.round(zoom * 100) === 100}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onZoomChange(1)}
            >
              <SheetIcon name="zoomActual" size={14} />
            </button>
          </div>
          <button
            type="button"
            className={"ed-rb-pin" + (pinned ? " active" : "")}
            title={pinned ? "取消固定并收起工具栏" : "固定工具栏"}
            aria-label={pinned ? "取消固定工具栏" : "固定工具栏"}
            aria-pressed={pinned}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleRibbonPin}
          >
            <SheetIcon name="pin" size={13} />
          </button>
        </div>
      </div>

      {/* 80px 方案 C 卡片分组精工 Ribbon 主托盘 */}
      <div className="ed-rb-ribbon" hidden={!ribbonOpen} role="toolbar" aria-label="当前功能区命令">
        <div className="sheet-ribbon-scroll-wrap">
          {canScrollLeft && (
            <button
              type="button"
              className="sheet-ribbon-scroll-btn left"
              aria-label="向左滚动工具栏"
              title="向左查看更多工具"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => scrollRibbonBy(-220)}
            >
              <SheetIcon name="chevronLeft" size={15} />
            </button>
          )}

          <div
            ref={scrollRef}
            className="ed-rb-scroll"
            onScroll={updateScrollArrows}
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && scrollRef.current) {
                scrollRef.current.scrollLeft += e.deltaY;
              }
            }}
          >
            {/* ==================== 1. 开始 (Home) ==================== */}
            {activeTab === "home" && (
              <>
                <SheetRibbonGroup label="剪贴板">
                  <SheetGlassMenu
                    label="粘贴选项"
                    title="粘贴剪贴板内容 (⌘V)"
                    triggerClassName="ed-rb-big"
                    panelWidth={164}
                    trigger={
                      <>
                        <SheetIcon name="paste" size={20} />
                        <span>粘贴 ▾</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {onPaste && (
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onPaste();
                              close();
                            }}
                          >
                            <span>保留源格式粘贴</span>
                            <span style={{ color: "var(--ink-4)", fontSize: "10px" }}>⌘V</span>
                          </button>
                        )}
                        {onPasteValuesOnly && (
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onPasteValuesOnly();
                              close();
                            }}
                          >
                            <span>仅粘贴数值</span>
                            <span style={{ color: "var(--ink-4)", fontSize: "10px" }}>⌘⇧V</span>
                          </button>
                        )}
                        {onPasteTranspose && (
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onPasteTranspose();
                              close();
                            }}
                          >
                            <span>转置粘贴（行列互换）</span>
                          </button>
                        )}
                      </div>
                    )}
                  </SheetGlassMenu>

                  <div className="ed-rb-stack" style={{ gap: "4px" }}>
                    <div className="ed-rb-row" style={{ gap: "2px" }}>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="剪切选区 (⌘X)"
                        aria-label="剪切"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onCut}
                      >
                        <SheetIcon name="cut" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="复制选区 (⌘C)"
                        aria-label="复制"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onCopy}
                      >
                        <SheetIcon name="copy" size={14} />
                      </button>
                    </div>
                    <button
                      type="button"
                      className={"ed-rb-med" + (formatPainterActive ? " active" : "")}
                      title="格式刷：复制当前格样式并刷至下一次选区"
                      aria-label="格式刷"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleFormatPainter}
                    >
                      <SheetIcon name="painter" size={14} />
                      <span>格式刷</span>
                    </button>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="字体">
                  <div className="ed-rb-stack" style={{ gap: "4px" }}>
                    <div className="ed-rb-row" style={{ gap: "3px" }}>
                      <SheetGlassMenu
                        label="字体"
                        title={`当前字体：${curFont}`}
                        panelWidth={184}
                        triggerClassName="ed-rb-med"
                        triggerStyle={{
                          border: "0.5px solid var(--rule-strong)",
                          background: "var(--bg-card)",
                          minWidth: "96px",
                          justifyContent: "space-between",
                        }}
                        trigger={
                          <>
                            <span style={{ maxWidth: "74px", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {curFont}
                            </span>
                            <SheetIcon name="chevronDown" size={11} />
                          </>
                        }
                      >
                        {(close) => (
                          <div>
                            <div className="sheet-menu-head">常用与本机字体</div>
                            {displayFonts.map((f) => (
                              <button
                                key={f}
                                type="button"
                                className={"sheet-menu-item" + (f === curFont ? " active" : "")}
                                style={{ fontFamily: f }}
                                onClick={() => {
                                  onApplyStyle({ fontFamily: f });
                                  close();
                                }}
                              >
                                <span>{f}</span>
                                {f === curFont && <span>✓</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </SheetGlassMenu>

                      <SheetGlassMenu
                        label="字号"
                        title={`当前字号：${curSize} pt`}
                        panelWidth={128}
                        triggerClassName="ed-rb-med"
                        triggerStyle={{
                          border: "0.5px solid var(--rule-strong)",
                          background: "var(--bg-card)",
                          minWidth: "48px",
                          justifyContent: "space-between",
                          fontFamily: "var(--font-mono)",
                        }}
                        trigger={
                          <>
                            <span>{curSize}</span>
                            <SheetIcon name="chevronDown" size={11} />
                          </>
                        }
                      >
                        {(close) => (
                          <div>
                            {FONT_SIZES.map((s) => (
                              <button
                                key={s.pt}
                                type="button"
                                className={"sheet-menu-item" + (s.pt === curSize ? " active" : "")}
                                onClick={() => {
                                  onApplyStyle({ fontSize: s.pt });
                                  close();
                                }}
                              >
                                <span>{s.label}</span>
                                {s.pt === curSize && <span>✓</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </SheetGlassMenu>

                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="增大字号"
                        aria-label="增大字号"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => stepFontSize(1)}
                      >
                        <SheetIcon name="fontUp" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="减小字号"
                        aria-label="减小字号"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => stepFontSize(-1)}
                      >
                        <SheetIcon name="fontDown" size={14} />
                      </button>
                    </div>

                    <div className="ed-rb-row" style={{ gap: "4px" }}>
                      <div className="ed-rb-seg" role="group" aria-label="字形样式">
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.bold ? " active" : "")}
                          title="加粗 (⌘B)"
                          aria-label="加粗"
                          aria-pressed={Boolean(activeStyle?.bold)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ bold: !activeStyle?.bold })}
                        >
                          <SheetIcon name="bold" size={14} />
                        </button>
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.italic ? " active" : "")}
                          title="斜体 (⌘I)"
                          aria-label="斜体"
                          aria-pressed={Boolean(activeStyle?.italic)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ italic: !activeStyle?.italic })}
                        >
                          <SheetIcon name="italic" size={14} />
                        </button>
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.underline ? " active" : "")}
                          title="下划线 (⌘U)"
                          aria-label="下划线"
                          aria-pressed={Boolean(activeStyle?.underline)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ underline: !activeStyle?.underline })}
                        >
                          <SheetIcon name="underline" size={14} />
                        </button>
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.strike ? " active" : "")}
                          title="删除线"
                          aria-label="删除线"
                          aria-pressed={Boolean(activeStyle?.strike)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ strike: !activeStyle?.strike })}
                        >
                          <SheetIcon name="strike" size={14} />
                        </button>
                      </div>

                      <SheetGlassMenu
                        label="边框"
                        title="单元格边框（OOXML 线型与颜色）"
                        triggerClassName="ed-rb-icon-btn"
                        panelWidth={210}
                        trigger={<SheetIcon name="borderGrid" size={15} />}
                      >
                        {(close) => (
                          <div>
                            <div className="sheet-menu-head">边框预设</div>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({
                                  borderTop: true,
                                  borderBottom: true,
                                  borderLeft: true,
                                  borderRight: true,
                                  borderTopStyle: borderStyle,
                                  borderBottomStyle: borderStyle,
                                  borderLeftStyle: borderStyle,
                                  borderRightStyle: borderStyle,
                                  borderColor,
                                });
                                close();
                              }}
                            >
                              <span>所有框线</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({ borderBottom: true, borderBottomStyle: borderStyle, borderColor });
                                close();
                              }}
                            >
                              <span>下框线</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({ borderTop: true, borderTopStyle: borderStyle, borderColor });
                                close();
                              }}
                            >
                              <span>上框线</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({ borderLeft: true, borderLeftStyle: borderStyle, borderColor });
                                close();
                              }}
                            >
                              <span>左框线</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({ borderRight: true, borderRightStyle: borderStyle, borderColor });
                                close();
                              }}
                            >
                              <span>右框线</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({
                                  borderTop: true,
                                  borderBottom: true,
                                  borderTopStyle: "thin",
                                  borderBottomStyle: "double",
                                  borderColor,
                                });
                                close();
                              }}
                            >
                              <span>上单下双（会计合计）</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({
                                  borderTop: true,
                                  borderBottom: true,
                                  borderLeft: true,
                                  borderRight: true,
                                  borderTopStyle: "medium",
                                  borderBottomStyle: "medium",
                                  borderLeftStyle: "medium",
                                  borderRightStyle: "medium",
                                  borderColor,
                                });
                                close();
                              }}
                            >
                              <span>粗外侧框线</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onApplyStyle({
                                  borderTop: false,
                                  borderBottom: false,
                                  borderLeft: false,
                                  borderRight: false,
                                  borderTopStyle: null,
                                  borderBottomStyle: null,
                                  borderLeftStyle: null,
                                  borderRightStyle: null,
                                });
                                close();
                              }}
                            >
                              <span>无框线</span>
                            </button>
                            <div className="sheet-menu-sep" />
                            <div className="sheet-menu-head">线型</div>
                            {BORDER_LINE_STYLES.map((st) => (
                              <button
                                key={st.id}
                                type="button"
                                className={"sheet-menu-item" + (borderStyle === st.id ? " active" : "")}
                                onClick={() => setBorderStyle(st.id)}
                              >
                                <span>{st.label}</span>
                                {borderStyle === st.id && <span>✓</span>}
                              </button>
                            ))}
                            <div className="sheet-menu-sep" />
                            <div style={{ display: "flex", alignItems: "center", gap: "4px", padding: "2px 6px" }}>
                              <span style={{ fontSize: "10px", color: "var(--ink-4)" }}>线色</span>
                              {["#0E0C0A", "#374151", "#C24A2A", "#2E6F4A", "#1D4ED8", "#B58A2E"].map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  className="ed-rb-swatch"
                                  style={{
                                    background: c,
                                    width: "16px",
                                    height: "16px",
                                    outline: borderColor === c ? "1.5px solid var(--rust)" : undefined,
                                  }}
                                  onClick={() => setBorderColor(c)}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </SheetGlassMenu>

                      <SheetGlassMenu
                        label="填充颜色"
                        title="单元格背景填充颜色"
                        triggerClassName="ed-rb-icon-btn"
                        panelWidth={226}
                        trigger={
                          <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
                            <SheetIcon name="shading" size={14} />
                            <span
                              style={{
                                width: "14px",
                                height: "2.5px",
                                borderRadius: "1px",
                                background: activeStyle?.bgColor ?? "transparent",
                                border: activeStyle?.bgColor ? "none" : "0.5px solid var(--rule-strong)",
                              }}
                            />
                          </span>
                        }
                      >
                        {(close) => (
                          <SheetColorPalette
                            clearLabel="无填充颜色"
                            currentColor={activeStyle?.bgColor}
                            onSelect={(hex) => {
                              onApplyStyle({ bgColor: hex });
                              close();
                            }}
                          />
                        )}
                      </SheetGlassMenu>

                      <SheetGlassMenu
                        label="字体颜色"
                        title="单元格文字颜色"
                        triggerClassName="ed-rb-icon-btn"
                        panelWidth={226}
                        trigger={
                          <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
                            <SheetIcon name="fontColor" size={14} />
                            <span
                              style={{
                                width: "14px",
                                height: "2.5px",
                                borderRadius: "1px",
                                background: activeStyle?.textColor ?? "var(--rust, #C24A2A)",
                              }}
                            />
                          </span>
                        }
                      >
                        {(close) => (
                          <SheetColorPalette
                            clearLabel="自动（默认墨黑）"
                            currentColor={activeStyle?.textColor}
                            onSelect={(hex) => {
                              onApplyStyle({ textColor: hex });
                              close();
                            }}
                          />
                        )}
                      </SheetGlassMenu>
                    </div>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="对齐方式">
                  <div className="ed-rb-stack" style={{ gap: "4px" }}>
                    <div className="ed-rb-row" style={{ gap: "4px" }}>
                      <div className="ed-rb-seg" role="group" aria-label="垂直对齐">
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.vAlign === "top" ? " active" : "")}
                          title="顶端对齐"
                          aria-label="顶端对齐"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ vAlign: "top" })}
                        >
                          <SheetIcon name="vAlignTop" size={14} />
                        </button>
                        <button
                          type="button"
                          className={
                            "ed-rb-icon-btn" +
                            (!activeStyle?.vAlign || activeStyle?.vAlign === "center" ? " active" : "")
                          }
                          title="垂直居中"
                          aria-label="垂直居中"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ vAlign: "center" })}
                        >
                          <SheetIcon name="vAlignMiddle" size={14} />
                        </button>
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.vAlign === "bottom" ? " active" : "")}
                          title="底端对齐"
                          aria-label="底端对齐"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ vAlign: "bottom" })}
                        >
                          <SheetIcon name="vAlignBottom" size={14} />
                        </button>
                      </div>

                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="减少缩进"
                        aria-label="减少缩进"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ indent: Math.max(0, (activeStyle?.indent ?? 0) - 1) })}
                      >
                        <SheetIcon name="outdent" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="增加缩进"
                        aria-label="增加缩进"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ indent: Math.min(8, (activeStyle?.indent ?? 0) + 1) })}
                      >
                        <SheetIcon name="indent" size={14} />
                      </button>

                      <button
                        type="button"
                        className={"ed-rb-med" + (activeStyle?.wrapText ? " active" : "")}
                        title="单元格内自动换行"
                        aria-label="自动换行"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ wrapText: !activeStyle?.wrapText })}
                      >
                        <SheetIcon name="wrapCell" size={14} />
                        <span>换行</span>
                      </button>
                    </div>

                    <div className="ed-rb-row" style={{ gap: "4px" }}>
                      <div className="ed-rb-seg" role="group" aria-label="水平对齐">
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.hAlign === "left" ? " active" : "")}
                          title="左对齐"
                          aria-label="左对齐"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ hAlign: "left" })}
                        >
                          <SheetIcon name="alignLeft" size={14} />
                        </button>
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.hAlign === "center" ? " active" : "")}
                          title="水平居中"
                          aria-label="水平居中"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ hAlign: "center" })}
                        >
                          <SheetIcon name="alignCenter" size={14} />
                        </button>
                        <button
                          type="button"
                          className={"ed-rb-icon-btn" + (activeStyle?.hAlign === "right" ? " active" : "")}
                          title="右对齐"
                          aria-label="右对齐"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onApplyStyle({ hAlign: "right" })}
                        >
                          <SheetIcon name="alignRight" size={14} />
                        </button>
                      </div>

                      <button
                        type="button"
                        className={"ed-rb-med" + (isSelectionMerged ? " active" : "")}
                        title={isSelectionMerged ? "取消合并单元格" : "合并所选单元格并居中"}
                        aria-label={isSelectionMerged ? "取消合并" : "合并居中"}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onToggleMerge}
                      >
                        <SheetIcon name={isSelectionMerged ? "splitCell" : "mergeCells"} size={14} />
                        <span>{isSelectionMerged ? "取消合并" : "合并居中"}</span>
                      </button>
                    </div>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="数字">
                  <div className="ed-rb-stack" style={{ gap: "4px" }}>
                    <SheetGlassMenu
                      label="数字格式"
                      title="选择单元格数字格式"
                      panelWidth={184}
                      triggerClassName="ed-rb-med"
                      triggerStyle={{
                        border: "0.5px solid var(--rule-strong)",
                        background: "var(--bg-card)",
                        width: "100%",
                        justifyContent: "space-between",
                      }}
                      trigger={
                        <>
                          <span>{curNumFmtLabel}</span>
                          <SheetIcon name="chevronDown" size={11} />
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          {NUM_FMT_PRESETS.map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              className={
                                "sheet-menu-item" + (p.numFmt && p.numFmt === activeStyle?.numFmt ? " active" : "")
                              }
                              onClick={() => {
                                onApplyStyle({ numFmt: p.numFmt, numFmtId: p.numFmtId });
                                close();
                              }}
                            >
                              <span>{p.label}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </SheetGlassMenu>

                    <div className="ed-rb-row" style={{ gap: "2px" }}>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="人民币货币格式 (¥#,##0.00)"
                        aria-label="货币格式"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ numFmt: "¥#,##0.00" })}
                      >
                        <SheetIcon name="currency" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="百分比格式 (0.00%)"
                        aria-label="百分比格式"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ numFmt: "0.00%" })}
                      >
                        <SheetIcon name="percent" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="千分位格式 (#,##0.00)"
                        aria-label="千分位格式"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ numFmt: "#,##0.00" })}
                      >
                        <SheetIcon name="comma" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="增加小数位数"
                        aria-label="增加小数位数"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ numFmt: adjustDecimalFormat(activeStyle?.numFmt, 1) })}
                      >
                        <SheetIcon name="decInc" size={14} />
                      </button>
                      <button
                        type="button"
                        className="ed-rb-icon-btn"
                        title="减少小数位数"
                        aria-label="减少小数位数"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onApplyStyle({ numFmt: adjustDecimalFormat(activeStyle?.numFmt, -1) })}
                      >
                        <SheetIcon name="decDec" size={14} />
                      </button>
                    </div>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="样式">
                  {onAddConditionalFormat && (
                    <SheetGlassMenu
                      label="条件格式"
                      title="对所选区域应用条件格式规则"
                      triggerClassName="ed-rb-big"
                      panelWidth={184}
                      trigger={
                        <>
                          <SheetIcon name="condFormat" size={20} />
                          <span>条件格式 ▾</span>
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          <div className="sheet-menu-head">可视化规则</div>
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onAddConditionalFormat("data_bar");
                              close();
                            }}
                          >
                            <span>数据条（锈红）</span>
                          </button>
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onAddConditionalFormat("color_scale");
                              close();
                            }}
                          >
                            <span>三色阶（红-黄-绿）</span>
                          </button>
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onAddConditionalFormat("highlight_gt_zero");
                              close();
                            }}
                          >
                            <span>大于 0 标绿</span>
                          </button>
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onAddConditionalFormat("highlight_lt_zero");
                              close();
                            }}
                          >
                            <span>小于 0 标红</span>
                          </button>
                          {onClearConditionalFormats && (
                            <>
                              <div className="sheet-menu-sep" />
                              <button
                                type="button"
                                className="sheet-menu-item"
                                onClick={() => {
                                  onClearConditionalFormats();
                                  close();
                                }}
                              >
                                <span>清除本表条件格式</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </SheetGlassMenu>
                  )}

                  <SheetGlassMenu
                    label="单元格样式"
                    title="12 套 Binder 出版级单元格样式预设"
                    triggerClassName="ed-rb-big"
                    panelWidth={264}
                    trigger={
                      <>
                        <SheetIcon name="cellStyles" size={20} />
                        <span>样式 ▾</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        <div className="sheet-menu-head">Binder 出版级表格样式</div>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(3, 1fr)",
                            gap: "5px",
                            padding: "2px",
                          }}
                        >
                          {SHEET_CELL_STYLE_PRESETS.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                onApplyStyle(preset.patch);
                                close();
                              }}
                              style={{
                                padding: "6px 4px",
                                borderRadius: "4px",
                                border: preset.previewBorder ?? "0.5px solid var(--rule)",
                                background: preset.previewBg,
                                color: preset.previewColor,
                                fontSize: "11px",
                                fontWeight: preset.patch.bold ? 600 : 400,
                                fontStyle: preset.patch.italic ? "italic" : "normal",
                                cursor: "pointer",
                                textAlign: "center",
                              }}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </SheetGlassMenu>
                </SheetRibbonGroup>

                {onMutateGrid && (
                  <SheetRibbonGroup label="单元格">
                    <div className="ed-rb-stack">
                      <SheetGlassMenu
                        label="插入行列"
                        title="插入行、列或新工作表（自动移位公式）"
                        triggerClassName="ed-rb-med"
                        panelWidth={160}
                        trigger={
                          <>
                            <SheetIcon name="rowAbove" size={14} />
                            <span>插入 ▾</span>
                          </>
                        }
                      >
                        {(close) => (
                          <div>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onMutateGrid("row", 1);
                                close();
                              }}
                            >
                              <span>上方插入行</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onMutateGrid("col", 1);
                                close();
                              }}
                            >
                              <span>左侧插入列</span>
                            </button>
                            {onAddSheet && (
                              <>
                                <div className="sheet-menu-sep" />
                                <button
                                  type="button"
                                  className="sheet-menu-item"
                                  onClick={() => {
                                    onAddSheet();
                                    close();
                                  }}
                                >
                                  <span>新建工作表</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </SheetGlassMenu>

                      <SheetGlassMenu
                        label="删除行列"
                        title="删除当前行或列（自动移位公式）"
                        triggerClassName="ed-rb-med"
                        panelWidth={150}
                        trigger={
                          <>
                            <SheetIcon name="delRow" size={14} />
                            <span>删除 ▾</span>
                          </>
                        }
                      >
                        {(close) => (
                          <div>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onMutateGrid("row", -1);
                                close();
                              }}
                            >
                              <span>删除当前行</span>
                            </button>
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onMutateGrid("col", -1);
                                close();
                              }}
                            >
                              <span>删除当前列</span>
                            </button>
                          </div>
                        )}
                      </SheetGlassMenu>
                    </div>

                    <SheetGlassMenu
                      label="单元格格式"
                      title="行高、列宽、隐藏与取消隐藏行列"
                      triggerClassName="ed-rb-big"
                      panelWidth={168}
                      trigger={
                        <>
                          <SheetIcon name="table" size={19} />
                          <span>格式 ▾</span>
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          {onSetRowHeightPrompt && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onSetRowHeightPrompt();
                                close();
                              }}
                            >
                              <span>设置行高…</span>
                            </button>
                          )}
                          {onSetColWidthPrompt && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onSetColWidthPrompt();
                                close();
                              }}
                            >
                              <span>设置列宽…</span>
                            </button>
                          )}
                          <div className="sheet-menu-sep" />
                          {onToggleHideRow && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onToggleHideRow();
                                close();
                              }}
                            >
                              <span>隐藏当前行</span>
                            </button>
                          )}
                          {onToggleHideCol && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onToggleHideCol();
                                close();
                              }}
                            >
                              <span>隐藏当前列</span>
                            </button>
                          )}
                          {onUnhideAll && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onUnhideAll();
                                close();
                              }}
                            >
                              <span>取消隐藏全部行列</span>
                            </button>
                          )}
                        </div>
                      )}
                    </SheetGlassMenu>
                  </SheetRibbonGroup>
                )}

                <SheetRibbonGroup label="编辑">
                  <div className="ed-rb-stack">
                    <SheetGlassMenu
                      label="自动求和"
                      title="插入自动求和或常用统计公式"
                      triggerClassName="ed-rb-med"
                      panelWidth={164}
                      trigger={
                        <>
                          <SheetIcon name="autoSum" size={14} />
                          <span>自动求和 ▾</span>
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onInsertAutoSum();
                              close();
                            }}
                          >
                            <span>自动求和 (SUM)</span>
                          </button>
                          <div className="sheet-menu-sep" />
                          {(
                            [
                              { fn: "AVERAGE", label: "平均值 (AVERAGE)" },
                              { fn: "COUNT", label: "计数 (COUNT)" },
                              { fn: "MAX", label: "最大值 (MAX)" },
                              { fn: "MIN", label: "最小值 (MIN)" },
                            ] as const
                          ).map((item) => (
                            <button
                              key={item.fn}
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onInsertFormulaPrefix(item.fn);
                                close();
                              }}
                            >
                              <span>{item.label}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </SheetGlassMenu>
                    <SheetGlassMenu
                      label="清除"
                      title="清除选区内容、格式或全部"
                      triggerClassName="ed-rb-med"
                      panelWidth={152}
                      trigger={
                        <>
                          <SheetIcon name="clear" size={14} />
                          <span>清除 ▾</span>
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          {onClearAll && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onClearAll();
                                close();
                              }}
                            >
                              <span>全部清除</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onClearSelection();
                              close();
                            }}
                          >
                            <span>清除内容 (Del)</span>
                          </button>
                          {onClearFormats && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onClearFormats();
                                close();
                              }}
                            >
                              <span>清除格式</span>
                            </button>
                          )}
                        </div>
                      )}
                    </SheetGlassMenu>
                  </div>

                  <button
                    type="button"
                    className="ed-rb-big"
                    title="在当前工作表中查找与替换 (⌘F)"
                    aria-label="查找"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onOpenFind}
                  >
                    <SheetIcon name="find" size={19} />
                    <span>查找替换</span>
                  </button>
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== 2. 插入 (Insert) ==================== */}
            {activeTab === "insert" && (
              <>
                <SheetRibbonGroup label="表格">
                  <button
                    type="button"
                    className={"ed-rb-big" + (autoFilterActive ? " active" : "")}
                    title="智能识别表头并开启/关闭自动筛选数据表"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onToggleAutoFilter}
                  >
                    <SheetIcon name="table" size={20} />
                    <span>筛选表</span>
                  </button>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="图表">
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="基于当前选区插入柱状图"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertChart("bar")}
                  >
                    <SheetIcon name="chart" size={20} />
                    <span>柱状图</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="基于当前选区插入折线图"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertChart("line")}
                  >
                    <SheetIcon name="chartLine" size={20} />
                    <span>折线图</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="基于当前选区插入饼图"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertChart("pie")}
                  >
                    <SheetIcon name="chartPie" size={20} />
                    <span>饼图</span>
                  </button>
                  <SheetGlassMenu
                    label="更多图表"
                    title="插入条形图、面积图、环形图、散点图"
                    triggerClassName="ed-rb-big"
                    panelWidth={160}
                    trigger={
                      <>
                        <SheetIcon name="chartMore" size={20} />
                        <span>更多图表 ▾</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {(
                          [
                            { kind: "hbar", label: "条形图（横向）" },
                            { kind: "area", label: "面积图" },
                            { kind: "doughnut", label: "环形图" },
                            { kind: "scatter", label: "散点图" },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.kind}
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onInsertChart(item.kind);
                              close();
                            }}
                          >
                            <span>{item.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </SheetGlassMenu>
                </SheetRibbonGroup>

                {onInsertHyperlink && (
                  <SheetRibbonGroup label="链接">
                    <button
                      type="button"
                      className="ed-rb-big"
                      title="为当前单元格插入超链接 (⌘K)"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onInsertHyperlink}
                    >
                      <SheetIcon name="link" size={20} />
                      <span>超链接</span>
                    </button>
                  </SheetRibbonGroup>
                )}

                <SheetRibbonGroup label="行列与工作表">
                  <div className="ed-rb-stack">
                    {onMutateGrid && (
                      <>
                        <button
                          type="button"
                          className="ed-rb-med"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onMutateGrid("row", 1)}
                        >
                          <SheetIcon name="rowAbove" size={14} />
                          <span>插入行</span>
                        </button>
                        <button
                          type="button"
                          className="ed-rb-med"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onMutateGrid("col", 1)}
                        >
                          <SheetIcon name="colLeft" size={14} />
                          <span>插入列</span>
                        </button>
                      </>
                    )}
                  </div>
                  {onAddSheet && (
                    <button
                      type="button"
                      className="ed-rb-big"
                      title="新建空白工作表"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onAddSheet}
                    >
                      <SheetIcon name="blankPage" size={20} />
                      <span>工作表</span>
                    </button>
                  )}
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== 3. 页面布局 (Page Layout) ==================== */}
            {activeTab === "layout" && (
              <>
                <SheetRibbonGroup label="页面设置">
                  <SheetGlassMenu
                    label="页边距"
                    triggerClassName="ed-rb-big"
                    panelWidth={156}
                    trigger={
                      <>
                        <SheetIcon name="margins" size={20} />
                        <span>{pageMargin === "narrow" ? "窄边距 ▾" : pageMargin === "wide" ? "宽边距 ▾" : "页边距 ▾"}</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {(
                          [
                            { id: "normal", label: "常规边距" },
                            { id: "narrow", label: "窄边距" },
                            { id: "wide", label: "宽边距" },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className={"sheet-menu-item" + (pageMargin === m.id ? " active" : "")}
                            onClick={() => {
                              onPageMarginChange?.(m.id);
                              close();
                            }}
                          >
                            <span>{m.label}</span>
                            {pageMargin === m.id && <span>✓</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </SheetGlassMenu>

                  <button
                    type="button"
                    className="ed-rb-big"
                    title="切换打印纸张方向（纵向 / 横向）"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onTogglePageOrientation}
                  >
                    <SheetIcon name={pageOrientation === "portrait" ? "portrait" : "landscape"} size={20} />
                    <span>{pageOrientation === "portrait" ? "纵向" : "横向"}</span>
                  </button>

                  <SheetGlassMenu
                    label="纸张大小"
                    triggerClassName="ed-rb-big"
                    panelWidth={148}
                    trigger={
                      <>
                        <SheetIcon name="paper" size={20} />
                        <span>{pageSize} ▾</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {(["A4", "A3", "A5", "B5", "Letter"] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            className={"sheet-menu-item" + (pageSize === sz ? " active" : "")}
                            onClick={() => {
                              onPageSizeChange?.(sz);
                              close();
                            }}
                          >
                            <span>{sz}</span>
                            {pageSize === sz && <span>✓</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </SheetGlassMenu>

                  <SheetGlassMenu
                    label="打印区域"
                    triggerClassName={"ed-rb-big" + (printAreaLabel ? " active" : "")}
                    panelWidth={172}
                    trigger={
                      <>
                        <SheetIcon name="table" size={20} />
                        <span>{printAreaLabel ? "打印区 ▾" : "打印区域 ▾"}</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        <button
                          type="button"
                          className="sheet-menu-item"
                          onClick={() => {
                            onSetPrintArea?.();
                            close();
                          }}
                        >
                          <span>将选区设为打印区域</span>
                        </button>
                        {printAreaLabel && (
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onClearPrintArea?.();
                              close();
                            }}
                          >
                            <span>清除打印区域 ({printAreaLabel})</span>
                          </button>
                        )}
                      </div>
                    )}
                  </SheetGlassMenu>

                  <button
                    type="button"
                    className={"ed-rb-big" + (showPageBreaks ? " active" : "")}
                    title="在画布上显示 A4 打印分页虚线"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onTogglePageBreaks}
                  >
                    <SheetIcon name="pageBreak" size={20} />
                    <span>分页预览</span>
                  </button>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="调整为合适大小">
                  <SheetGlassMenu
                    label="打印缩放"
                    triggerClassName={"ed-rb-big" + (fitToPage !== "auto" ? " active" : "")}
                    panelWidth={176}
                    trigger={
                      <>
                        <SheetIcon name="fit" size={20} />
                        <span>
                          {fitToPage === "fit_width"
                            ? "一页宽 ▾"
                            : fitToPage === "fit_height"
                              ? "一页高 ▾"
                              : fitToPage === "fit_one"
                                ? "单页 ▾"
                                : "自动缩放 ▾"}
                        </span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {(
                          [
                            { id: "auto", label: "自动（无缩放）" },
                            { id: "fit_width", label: "将所有列调整为一页" },
                            { id: "fit_height", label: "将所有行调整为一页" },
                            { id: "fit_one", label: "将整个工作表调整为一页" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={"sheet-menu-item" + (fitToPage === opt.id ? " active" : "")}
                            onClick={() => {
                              onFitToPageChange?.(opt.id);
                              close();
                            }}
                          >
                            <span>{opt.label}</span>
                            {fitToPage === opt.id && <span>✓</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </SheetGlassMenu>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="工作表选项">
                  <div className="ed-rb-stack">
                    <button
                      type="button"
                      className={"ed-rb-med" + (showGridlines ? " active" : "")}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleGridlines}
                    >
                      <SheetIcon name="grid" size={14} />
                      <span>显示网格线</span>
                    </button>
                    <button
                      type="button"
                      className={"ed-rb-med" + (showHeaders ? " active" : "")}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleHeaders}
                    >
                      <SheetIcon name="tableHeaderRow" size={14} />
                      <span>显示行列标</span>
                    </button>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="输出">
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="调起系统打印预览 (⌘P)"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onPrintSheet}
                  >
                    <SheetIcon name="print" size={20} />
                    <span>打印</span>
                  </button>
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== 4. 公式 (Formulas) ==================== */}
            {activeTab === "formulas" && (
              <>
                <SheetRibbonGroup label="函数库">
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="对当前选区下方/右侧插入自动求和 =SUM(...)"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onInsertAutoSum}
                  >
                    <SheetIcon name="autoSum" size={20} />
                    <span>自动求和</span>
                  </button>

                  {SHEET_FORMULA_CATEGORIES.map((cat) => (
                    <SheetGlassMenu
                      key={cat.id}
                      label={`${cat.label}函数`}
                      title={`浏览并插入${cat.label}类函数`}
                      triggerClassName="ed-rb-big"
                      panelWidth={228}
                      trigger={
                        <>
                          <SheetIcon name="fxPicker" size={19} />
                          <span>{cat.label} ▾</span>
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          <div className="sheet-menu-head">{cat.label}函数（点击插入）</div>
                          {cat.items.map((item) => (
                            <button
                              key={item.fn}
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onInsertFormulaPrefix(item.fn);
                                close();
                              }}
                            >
                              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600 }}>{item.fn}</span>
                              <span style={{ color: "var(--ink-4)", fontSize: "11px" }}>{item.desc}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </SheetGlassMenu>
                  ))}
                </SheetRibbonGroup>

                <SheetRibbonGroup label="公式审核">
                  <div className="ed-rb-stack">
                    <button
                      type="button"
                      className={"ed-rb-med" + (showFormulas ? " active" : "")}
                      title="切换显示公式源码 / 计算结果"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleFormulas}
                    >
                      <SheetIcon name="code" size={14} />
                      <span>显示公式</span>
                    </button>
                    {onCheckFormulaErrors && (
                      <button
                        type="button"
                        className="ed-rb-med"
                        title="扫描当前工作表中的 #REF!/#DIV/0!/#NAME? 等错误"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onCheckFormulaErrors}
                      >
                        <SheetIcon name="errorCheck" size={14} />
                        <span>错误检查</span>
                      </button>
                    )}
                  </div>
                </SheetRibbonGroup>

                {onRecalculate && (
                  <SheetRibbonGroup label="计算">
                    <button
                      type="button"
                      className="ed-rb-big"
                      title="刷新工作簿公式重算"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onRecalculate}
                    >
                      <SheetIcon name="recalc" size={19} />
                      <span>立即重算</span>
                    </button>
                  </SheetRibbonGroup>
                )}
              </>
            )}

            {/* ==================== 5. 数据 (Data) ==================== */}
            {activeTab === "data" && (
              <>
                <SheetRibbonGroup label="排序和筛选">
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="按当前列升序排列（自动保留表头）"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onSortAsc}
                  >
                    <SheetIcon name="sortAsc" size={20} />
                    <span>升序</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="按当前列降序排列（自动保留表头）"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onSortDesc}
                  >
                    <SheetIcon name="sortDesc" size={20} />
                    <span>降序</span>
                  </button>
                  <button
                    type="button"
                    className={"ed-rb-big" + (autoFilterActive ? " active" : "")}
                    title="智能跳过合并标题行开启/关闭自动筛选"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onToggleAutoFilter}
                  >
                    <SheetIcon name="filter" size={20} />
                    <span>自动筛选</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    disabled={!hasActiveFilters}
                    title="清除全部列筛选条件"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onClearFilters}
                  >
                    <SheetIcon name="filterClear" size={14} />
                    <span>清除筛选</span>
                  </button>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="数据工具">
                  {onSetDataValidation && (
                    <SheetGlassMenu
                      label="数据验证"
                      title="设置或清除下拉列表数据验证"
                      triggerClassName="ed-rb-big"
                      panelWidth={168}
                      trigger={
                        <>
                          <SheetIcon name="dataValidation" size={20} />
                          <span>数据验证 ▾</span>
                        </>
                      }
                    >
                      {(close) => (
                        <div>
                          <button
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              onSetDataValidation();
                              close();
                            }}
                          >
                            <span>设置下拉列表…</span>
                          </button>
                          {onClearDataValidations && (
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onClearDataValidations();
                                close();
                              }}
                            >
                              <span>清除本表验证规则</span>
                            </button>
                          )}
                        </div>
                      )}
                    </SheetGlassMenu>
                  )}
                  {onRemoveDuplicates && (
                    <button
                      type="button"
                      className="ed-rb-big"
                      title="删除当前选区中重复的数据行（单次事务可撤销）"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onRemoveDuplicates}
                    >
                      <SheetIcon name="dedupe" size={20} />
                      <span>删除重复</span>
                    </button>
                  )}
                </SheetRibbonGroup>

                <SheetRibbonGroup label="导出与协作">
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="导出当前工作表为 UTF-8 CSV"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onExportCsv}
                  >
                    <SheetIcon name="export" size={20} />
                    <span>导出 CSV</span>
                  </button>
                  {onCopyMarkdown && (
                    <button
                      type="button"
                      className="ed-rb-big"
                      title="将当前选区复制为 Markdown 表格"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onCopyMarkdown}
                    >
                      <SheetIcon name="markdown" size={20} />
                      <span>复制 MD</span>
                    </button>
                  )}
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== 6. 视图 (View) ==================== */}
            {activeTab === "view" && (
              <>
                <SheetRibbonGroup label="工作簿视图">
                  <button
                    type="button"
                    className={"ed-rb-big" + (!showPageBreaks ? " active" : "")}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (showPageBreaks) onTogglePageBreaks();
                    }}
                  >
                    <SheetIcon name="grid" size={20} />
                    <span>普通视图</span>
                  </button>
                  <button
                    type="button"
                    className={"ed-rb-big" + (showPageBreaks ? " active" : "")}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onTogglePageBreaks}
                  >
                    <SheetIcon name="pageBreak" size={20} />
                    <span>分页预览</span>
                  </button>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="显示">
                  <div className="ed-rb-stack">
                    <button
                      type="button"
                      className={"ed-rb-med" + (showGridlines ? " active" : "")}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleGridlines}
                    >
                      <SheetIcon name="grid" size={14} />
                      <span>网格线</span>
                    </button>
                    <button
                      type="button"
                      className={"ed-rb-med" + (showHeaders ? " active" : "")}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleHeaders}
                    >
                      <SheetIcon name="tableHeaderRow" size={14} />
                      <span>行列标</span>
                    </button>
                  </div>
                  {onToggleFormulaBar && (
                    <button
                      type="button"
                      className={"ed-rb-big" + (showFormulaBar ? " active" : "")}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onToggleFormulaBar}
                    >
                      <SheetIcon name="fxPicker" size={19} />
                      <span>编辑栏</span>
                    </button>
                  )}
                </SheetRibbonGroup>

                <SheetRibbonGroup label="窗口冻结">
                  <SheetGlassMenu
                    label="冻结窗格"
                    title="冻结首行、首列或当前单元格上方/左侧"
                    triggerClassName={"ed-rb-big" + (hasFreeze ? " active" : "")}
                    panelWidth={184}
                    trigger={
                      <>
                        <SheetIcon name="freeze" size={20} />
                        <span>{hasFreeze ? `已冻结 ▾` : "冻结窗格 ▾"}</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        <button
                          type="button"
                          className="sheet-menu-item"
                          onClick={() => {
                            onFreezeAtActive();
                            close();
                          }}
                        >
                          <span>冻结至当前单元格</span>
                        </button>
                        <button
                          type="button"
                          className="sheet-menu-item"
                          onClick={() => {
                            onFreezeTopRow();
                            close();
                          }}
                        >
                          <span>冻结首行</span>
                        </button>
                        <button
                          type="button"
                          className="sheet-menu-item"
                          onClick={() => {
                            onFreezeFirstCol();
                            close();
                          }}
                        >
                          <span>冻结首列</span>
                        </button>
                        {hasFreeze && (
                          <>
                            <div className="sheet-menu-sep" />
                            <button
                              type="button"
                              className="sheet-menu-item"
                              onClick={() => {
                                onUnfreeze();
                                close();
                              }}
                            >
                              <span>取消冻结窗格</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </SheetGlassMenu>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="工具栏">
                  <button
                    type="button"
                    className={"ed-rb-big" + (pinned ? " active" : "")}
                    aria-pressed={pinned}
                    title={pinned ? "取消固定并收起工具栏" : "固定展开工具栏"}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={toggleRibbonPin}
                  >
                    <SheetIcon name="pin" size={20} />
                    <span>{pinned ? "取消固定" : "固定工具栏"}</span>
                  </button>
                  <SheetGlassMenu
                    label="动态工具栏"
                    title="调出对象与上下文动态工具栏"
                    triggerClassName="ed-rb-big"
                    trigger={
                      <>
                        <SheetIcon name="grid" size={20} />
                        <span>动态工具栏 ▾</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {([
                          { id: "chartFormat", label: "图表工具" },
                          { id: "tableDesign", label: "筛选表" },
                          { id: "aiDiff", label: "AI 提案" },
                        ] as const).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="sheet-menu-item"
                            onClick={() => {
                              setActiveTab(item.id);
                              setRibbonOpen(true);
                              close();
                            }}
                          >
                            <span>{item.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </SheetGlassMenu>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="缩放">
                  <div className="ed-rb-seg">
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      title="缩小"
                      aria-label="缩小视图"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onZoomChange(Math.max(0.25, zoom - 0.1))}
                    >
                      <SheetIcon name="zoomOut" size={14} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-zoom-readout"
                      title="重置为 100%"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onZoomChange(1)}
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      title="放大"
                      aria-label="放大视图"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onZoomChange(Math.min(4, zoom + 0.1))}
                    >
                      <SheetIcon name="zoomIn" size={14} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onZoomChange(1)}
                  >
                    <SheetIcon name="zoomActual" size={19} />
                    <span>100%</span>
                  </button>
                  {onZoomToSelection && (
                    <button
                      type="button"
                      className="ed-rb-big"
                      title="按当前选区宽度自适应缩放比例"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onZoomToSelection}
                    >
                      <SheetIcon name="fit" size={19} />
                      <span>缩放到选区</span>
                    </button>
                  )}
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== 6. 审阅 (未保存改动高亮 + 协同) ==================== */}
            {activeTab === "review" && (
              <>
                {unsavedChanges && <UnsavedChangesDock controller={unsavedChanges} />}
                <SheetRibbonGroup label="校对与协同">
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onOpenFind}
                  >
                    <SheetIcon name="find" size={19} />
                    <span>查找替换</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onCiteToAgent}
                  >
                    <SheetIcon name="citeAi" size={19} />
                    <span>引用到 Agent</span>
                  </button>
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== C1. 图表工具 (Dynamic Context · 全量真接线) ==================== */}
            {activeTab === "chartFormat" && selectedChart && (
              selectedChart.external || selectedChart.readOnly ? (
                <SheetRibbonGroup label="原生图表">
                  <span
                    style={{
                      fontSize: "12px",
                      color: "var(--gold, #B58A2E)",
                      fontWeight: 600,
                    }}
                  >
                    原生图表（只读保留，不修改原样式）
                  </span>
                </SheetRibbonGroup>
              ) : (
              <>
                <SheetRibbonGroup label="图表类型">
                  <div className="ed-rb-seg">
                    {(
                      [
                        { kind: "bar", label: "柱状图", icon: "chart" },
                        { kind: "line", label: "折线图", icon: "chartLine" },
                        { kind: "pie", label: "饼图", icon: "chartPie" },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.kind}
                        type="button"
                        className={"ed-rb-icon-btn" + (selectedChart.kind === item.kind ? " active" : "")}
                        title={`切换为${item.label}`}
                        aria-label={item.label}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onUpdateSelectedChart?.({ kind: item.kind })}
                      >
                        <SheetIcon name={item.icon} size={15} />
                      </button>
                    ))}
                  </div>
                  <SheetGlassMenu
                    label="更改图表类型"
                    triggerClassName="ed-rb-med"
                    panelWidth={156}
                    trigger={
                      <>
                        <SheetIcon name="chartMore" size={14} />
                        <span>更多类型 ▾</span>
                      </>
                    }
                  >
                    {(close) => (
                      <div>
                        {(
                          [
                            { kind: "bar", label: "柱状图" },
                            { kind: "hbar", label: "条形图（横向）" },
                            { kind: "line", label: "折线图" },
                            { kind: "area", label: "面积图" },
                            { kind: "pie", label: "饼图" },
                            { kind: "doughnut", label: "环形图" },
                            { kind: "scatter", label: "散点图" },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.kind}
                            type="button"
                            className={"sheet-menu-item" + (selectedChart.kind === item.kind ? " active" : "")}
                            onClick={() => {
                              onUpdateSelectedChart?.({ kind: item.kind });
                              close();
                            }}
                          >
                            <span>{item.label}</span>
                            {selectedChart.kind === item.kind && <span>✓</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </SheetGlassMenu>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="图表元素与配色">
                  <div className="ed-rb-stack">
                    <div className="ed-rb-row" style={{ gap: "4px" }}>
                      <button
                        type="button"
                        className={"ed-rb-med" + (selectedChart.showLegend !== false ? " active" : "")}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          onUpdateSelectedChart?.({ showLegend: selectedChart.showLegend === false })
                        }
                      >
                        <SheetIcon name="outline" size={14} />
                        <span>图例</span>
                      </button>
                      <button
                        type="button"
                        className={"ed-rb-med" + (selectedChart.showDataLabels ? " active" : "")}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          onUpdateSelectedChart?.({ showDataLabels: !selectedChart.showDataLabels })
                        }
                      >
                        <SheetIcon name="stats" size={14} />
                        <span>数值标签</span>
                      </button>
                      <button
                        type="button"
                        className={"ed-rb-med" + (selectedChart.showGridlines !== false ? " active" : "")}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          onUpdateSelectedChart?.({ showGridlines: selectedChart.showGridlines === false })
                        }
                      >
                        <SheetIcon name="grid" size={14} />
                        <span>网格线</span>
                      </button>
                    </div>
                    <div className="ed-rb-row" style={{ gap: "4px" }}>
                      <SheetGlassMenu
                        label="图表配色"
                        triggerClassName="ed-rb-med"
                        panelWidth={168}
                        trigger={
                          <>
                            <SheetIcon name="theme" size={14} />
                            <span>{CHART_PALETTE_NAMES[selectedChart.paletteIdx ?? 0]} ▾</span>
                          </>
                        }
                      >
                        {(close) => (
                          <div>
                            {CHART_PALETTE_NAMES.map((name, idx) => (
                              <button
                                key={name}
                                type="button"
                                className={
                                  "sheet-menu-item" + ((selectedChart.paletteIdx ?? 0) === idx ? " active" : "")
                                }
                                onClick={() => {
                                  onUpdateSelectedChart?.({ paletteIdx: idx });
                                  close();
                                }}
                              >
                                <span>{name}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </SheetGlassMenu>
                      <button
                        type="button"
                        className={"ed-rb-med" + (selectedChart.transpose ? " active" : "")}
                        title="切换图表的行与列系列维度"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onUpdateSelectedChart?.({ transpose: !selectedChart.transpose })}
                      >
                        <SheetIcon name="flipH" size={14} />
                        <span>切换行/列</span>
                      </button>
                      <button
                        type="button"
                        className="ed-rb-med"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const nextTitle = window.prompt("请输入新的图表标题：", selectedChart.title);
                          if (nextTitle !== null && nextTitle.trim()) {
                            onUpdateSelectedChart?.({ title: nextTitle.trim() });
                          }
                        }}
                      >
                        <span>改标题</span>
                      </button>
                    </div>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="操作">
                  <button
                    type="button"
                    className="ed-rb-big"
                    style={{ color: "var(--rust)" }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onDeleteSelectedChart?.()}
                  >
                    <SheetIcon name="trash" size={19} />
                    <span>删除图表</span>
                  </button>
                </SheetRibbonGroup>
              </>
              )
            )}

            {/* ==================== C2. 筛选表 (Dynamic Context) ==================== */}
            {activeTab === "tableDesign" && inAutoFilterRange && (
              <>
                <SheetRibbonGroup label="筛选控制">
                  <button
                    type="button"
                    className="ed-rb-big"
                    disabled={!hasActiveFilters}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onClearFilters}
                  >
                    <SheetIcon name="filterClear" size={20} />
                    <span>清除筛选</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onToggleAutoFilter}
                  >
                    <SheetIcon name="close" size={20} />
                    <span>关闭筛选</span>
                  </button>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="表结构">
                  <div className="ed-rb-stack">
                    {onFreezeFilterHeader && (
                      <button
                        type="button"
                        className="ed-rb-med"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onFreezeFilterHeader}
                      >
                        <SheetIcon name="freeze" size={14} />
                        <span>冻结表头行</span>
                      </button>
                    )}
                    {onApplyZebraStripes && (
                      <button
                        type="button"
                        className="ed-rb-med"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onApplyZebraStripes}
                      >
                        <SheetIcon name="tableBandedRows" size={14} />
                        <span>应用暖纸斑马纹</span>
                      </button>
                    )}
                  </div>
                  {onInsertTotalRow && (
                    <button
                      type="button"
                      className="ed-rb-big"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onInsertTotalRow}
                    >
                      <SheetIcon name="autoSum" size={19} />
                      <span>插入汇总行</span>
                    </button>
                  )}
                </SheetRibbonGroup>

                <SheetRibbonGroup label="区域输出">
                  <button
                    type="button"
                    className="ed-rb-big"
                    title="仅导出当前可见筛选行至 UTF-8 CSV"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onExportCsv}
                  >
                    <SheetIcon name="export" size={19} />
                    <span>导出筛选 CSV</span>
                  </button>
                  {onCopyMarkdown && (
                    <button
                      type="button"
                      className="ed-rb-big"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onCopyMarkdown}
                    >
                      <SheetIcon name="markdown" size={19} />
                      <span>复制 MD</span>
                    </button>
                  )}
                </SheetRibbonGroup>
              </>
            )}

            {/* ==================== C3. AI 提案审阅 (Dynamic Context · 隶属代理编辑 DE-DIFF) ==================== */}
            {activeTab === "aiDiff" && pendingProposalsCount > 0 && (
              <>
                <SheetRibbonGroup label="提案定位">
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onFocusProposal?.("current")}
                  >
                    <SheetIcon name="find" size={19} />
                    <span>定位变更区</span>
                  </button>
                  <div className="ed-rb-stack">
                    <button
                      type="button"
                      className="ed-rb-med"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onFocusProposal?.("prev")}
                    >
                      <SheetIcon name="pagePrev" size={14} />
                      <span>上一条</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onFocusProposal?.("next")}
                    >
                      <SheetIcon name="pageNext" size={14} />
                      <span>下一条</span>
                    </button>
                  </div>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="范围裁决">
                  <div className="ed-rb-stack">
                    {onAcceptCurrentProposal && (
                      <button
                        type="button"
                        className="ed-rb-med active"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onAcceptCurrentProposal}
                      >
                        <SheetIcon name="check" size={14} />
                        <span>接受当前</span>
                      </button>
                    )}
                    {onRejectCurrentProposal && (
                      <button
                        type="button"
                        className="ed-rb-med"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={onRejectCurrentProposal}
                      >
                        <SheetIcon name="close" size={14} />
                        <span>拒绝当前</span>
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="ed-rb-big active"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onAcceptAllProposals?.()}
                  >
                    <SheetIcon name="check" size={20} />
                    <span>接受全部 ({pendingProposalsCount})</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onRejectAllProposals?.()}
                  >
                    <SheetIcon name="close" size={20} />
                    <span>拒绝全部</span>
                  </button>
                </SheetRibbonGroup>

                <SheetRibbonGroup label="Agent 协同">
                  <button
                    type="button"
                    className="ed-rb-big"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onAskAgentAboutProposal?.()}
                  >
                    <SheetIcon name="citeAi" size={20} />
                    <span>追问此提案</span>
                  </button>
                </SheetRibbonGroup>
              </>
            )}
          </div>

          {canScrollRight && (
            <button
              type="button"
              className="sheet-ribbon-scroll-btn right"
              aria-label="向右滚动工具栏"
              title="向右查看更多工具"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => scrollRibbonBy(220)}
            >
              <SheetIcon name="chevronRight" size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
