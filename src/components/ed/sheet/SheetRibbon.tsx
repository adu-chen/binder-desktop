import { useCallback, useEffect, useRef, useState } from "react";
import { listLocalFonts } from "../../../services/fontService";
import { SheetIcon, SheetRibbonGroup } from "./sheetToolbarParts";
import { SheetRibbonProvider, type SheetRibbonContextValue } from "./ribbon/SheetRibbonContext";
import { FONT_FAMILIES, FONT_SIZES, NUM_FMT_PRESETS, type SheetRegularTab, type SheetRibbonProps, type SheetRibbonTab } from "./ribbon/types";
import { AiDiffTab } from "./ribbon/AiDiffTab";
import { ChartFormatTab } from "./ribbon/ChartFormatTab";
import { DataTab } from "./ribbon/DataTab";
import { FormulasTab } from "./ribbon/FormulasTab";
import { HomeTab } from "./ribbon/HomeTab";
import { InsertTab } from "./ribbon/InsertTab";
import { PageLayoutTab } from "./ribbon/PageLayoutTab";
import { TableDesignTab } from "./ribbon/TableDesignTab";
import { ViewTab } from "./ribbon/ViewTab";

export type {
  SelectedChartContext,
  SheetContextTab,
  SheetRegularTab,
  SheetRibbonProps,
  SheetRibbonTab,
} from "./ribbon/types";

/** ED-X-R-16 · 6 常驻页签（审阅页签已按 2026-12-07 锁定裁决剔除）。 */
const REGULAR_TABS: ReadonlyArray<{ id: SheetRegularTab; label: string }> = [
  { id: "home", label: "开始" },
  { id: "insert", label: "插入" },
  { id: "layout", label: "页面布局" },
  { id: "formulas", label: "公式" },
  { id: "data", label: "数据" },
  { id: "view", label: "视图" },
];

/** 视图级固定态记忆（跨标签卸载重挂保持 XLSX 工具栏固定及上次常驻标签，与其他格式独立）。 */
let persistedSheetRibbonPinned = false;
let persistedSheetRegularTab: SheetRegularTab = "home";

/**
 * @GOV
 * codes:    BR-ED-DATA-007-RB-ED-ED-EDIT-383
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=SheetRibbonProps | out=SheetRibbonSurface | does_not=own_db_truth
 */
export function SheetRibbon(props: SheetRibbonProps) {
  const {
    protectedSheet,
    dirty,
    saving,
    canUndo,
    canRedo,
    activeStyle,
    isSelectionMerged,
    formatPainterActive,
    formatPainterLocked = false,
    onApplyOuterBorder,
    onLockFormatPainter,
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
    onOpenSortDialog,
    onOpenConditionalFormatManager,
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
    onRibbonOverlayHeightChange,
    onPromptSelectedChartTitle = undefined,
  } = props;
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

  const contextValue: SheetRibbonContextValue = {
    protectedSheet,
    dirty,
    saving,
    canUndo,
    canRedo,
    activeStyle,
    isSelectionMerged,
    formatPainterActive,
    showGridlines,
    showHeaders,
    showFormulas,
    showFormulaBar,
    autoFilterActive,
    hasActiveFilters,
    inAutoFilterRange,
    showPageBreaks,
    pageOrientation,
    freezeRows,
    freezeCols,
    zoom,
    selectedChart,
    pendingProposalsCount,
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
    formatPainterLocked,
    onApplyOuterBorder,
    onLockFormatPainter,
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
    pageMargin,
    onPageMarginChange,
    pageSize,
    onPageSizeChange,
    printAreaLabel,
    onSetPrintArea,
    onClearPrintArea,
    fitToPage,
    onFitToPageChange,
    onPrintSheet,
    onSortAsc,
    onSortDesc,
    onOpenSortDialog,
    onOpenConditionalFormatManager,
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
    onRibbonOverlayHeightChange,
    onPromptSelectedChartTitle,
    fontList,
    borderStyle,
    borderColor,
    setBorderStyle,
    setBorderColor,
    hasFreeze,
    curFont,
    curSize,
    displayFonts,
    curNumFmtLabel,
    stepFontSize,
    pinned,
    setRibbonOpen,
    setActiveTab,
    toggleRibbonPin,
  };

  return (
    <SheetRibbonProvider value={contextValue}>
  return (
    <div ref={ribbonRootRef} className="sheet-ribbon" role="region" aria-label="电子表格功能区">
      {/* 32px 极简顶部 Chrome（左侧保存/导出/打印、右侧 100% 与固定图钉，完全对齐 BDocx .ed-rb-top） */}
      <div className="ed-rb-top">
        <div className="ed-rb-quick" aria-label="编辑器工具">

          <button
            type="button"
            className="ed-rb-icon-btn"
            title="撤销 (⌘Z)"
            aria-label="撤销"
            disabled={!canUndo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onUndo}
          >
            <SheetIcon name="undo" size={15} />
          </button>
          <button
            type="button"
            className="ed-rb-icon-btn"
            title="重做 (⌘⇧Z)"
            aria-label="重做"
            disabled={!canRedo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRedo}
          >
            <SheetIcon name="redo" size={15} />
          </button>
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
            {activeTab === "home" && <HomeTab />}
            {activeTab === "insert" && <InsertTab />}
            {activeTab === "layout" && <PageLayoutTab />}
            {activeTab === "formulas" && <FormulasTab />}
            {activeTab === "data" && <DataTab />}
            {activeTab === "view" && <ViewTab />}
            {activeTab === "chartFormat" && selectedChart && <ChartFormatTab />}
            {activeTab === "tableDesign" && inAutoFilterRange && <TableDesignTab />}
            {activeTab === "aiDiff" && pendingProposalsCount > 0 && <AiDiffTab />}
            {((activeTab === "chartFormat" && !selectedChart) ||
              (activeTab === "tableDesign" && !inAutoFilterRange) ||
              (activeTab === "aiDiff" && pendingProposalsCount === 0)) && (
              <SheetRibbonGroup label="动态工具栏">
                <span
                  style={{
                    fontSize: "12px",
                    color: "var(--ink-3, rgba(14,12,10,0.70))",
                    maxWidth: "430px",
                    lineHeight: 1.5,
                  }}
                >
                  当前没有可用的上下文对象。选中浮动图表、进入筛选区域或出现 AI 提案后，
                  对应工具会在此自动显示。
                </span>
              </SheetRibbonGroup>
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
    </SheetRibbonProvider>
  );
}
