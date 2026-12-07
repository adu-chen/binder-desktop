/**
 * ED-XLSX-WP2-5 · Ribbon「页面布局」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function PageLayoutTab() {
  const {
    fitToPage,
    onClearPrintArea,
    onFitToPageChange,
    onPageMarginChange,
    onPageSizeChange,
    onPrintSheet,
    onSetPrintArea,
    onToggleGridlines,
    onToggleHeaders,
    onTogglePageBreaks,
    onTogglePageOrientation,
    pageMargin,
    pageOrientation,
    pageSize,
    printAreaLabel,
    showGridlines,
    showHeaders,
    showPageBreaks,
  } = useSheetRibbonContext();

  return (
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
  );
}
