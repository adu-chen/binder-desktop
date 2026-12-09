/**
 * ED-XLSX-WP2-5 · SheetRibbon 对外类型（从 3029 行巨石抽出，页签组件与 shell 共用）。
 * 死 props（fileName / relPath / revision / onNotice / selectionAddress / onCiteToAgent /
 * unsavedChanges）已删除；撤销/重做恢复为顶栏 QAT 可见按钮。
 */
import type { XlsxStyleDef, XlsxStylePatch } from "../../../../services/xlsxService";
import type { SheetChartKind } from "../overlays/FloatingChartLayer";

export type SheetRegularTab = "home" | "insert" | "layout" | "formulas" | "data" | "view";
export type SheetContextTab = "chartFormat" | "tableDesign" | "aiDiff";
export type SheetRibbonTab = SheetRegularTab | SheetContextTab;

/**
 * 页签共享常量（字体 / 数字格式 / 框线 / 图表配色）。
 * 从原 3029 行 SheetRibbon 巨石抽出，供 shell 与各页签组件共用，避免跨组件复制漂移。
 */
export const FONT_FAMILIES = [
  "PingFang SC",
  "Microsoft YaHei",
  "SimSun",
  "SimHei",
  "KaiTi",
  "IBM Plex Sans",
  "Calibri",
  "Arial",
] as const;

export const FONT_SIZES: ReadonlyArray<{ label: string; pt: number }> = [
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

export const NUM_FMT_PRESETS: ReadonlyArray<{ label: string; numFmt: string | null; numFmtId?: number | null }> = [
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

export const BORDER_LINE_STYLES: ReadonlyArray<{ id: string; label: string }> = [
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

export const CHART_PALETTE_NAMES = ["Binder 暖锈红", "商务深蓝", "出版森绿", "暖金典雅"] as const;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-424
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DecimalFormatAndDelta | out=AdjustedDecimalFormat | does_not=own_decision
 */
export function adjustDecimalFormat(curFmt: string | undefined, delta: 1 | -1): string {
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
  protectedSheet: boolean;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  activeStyle?: XlsxStyleDef;
  isSelectionMerged: boolean;
  formatPainterActive: boolean;
  /** WP-2.5B：双击锁定的连续格式刷。 */
  formatPainterLocked?: boolean;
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
  /** WP-2.5B：双击格式刷锁定连刷。 */
  onLockFormatPainter?: () => void;
  /** WP-2.5B：仅外圈粗框线（内部格线不变），color 为当前线色。 */
  onApplyOuterBorder?: (color: string) => void;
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
  /** WP-2.5C：打开多列自定义排序弹窗。 */
  onOpenSortDialog?: () => void;
  /** WP-2.5C：打开条件格式规则管理弹窗。 */
  onOpenConditionalFormatManager?: () => void;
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
  onRibbonOverlayHeightChange?: (height: number) => void;
  /** WP-2.5：图表标题改用内联弹层（替代 WKWebView 失效的 window.prompt）。 */
  onPromptSelectedChartTitle?: () => void;
}
