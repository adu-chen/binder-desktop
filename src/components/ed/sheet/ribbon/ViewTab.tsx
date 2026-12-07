/**
 * ED-XLSX-WP2-5 · Ribbon「视图」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function ViewTab() {
  const {
    hasFreeze,
    onFreezeAtActive,
    onFreezeFirstCol,
    onFreezeTopRow,
    onToggleFormulaBar,
    onToggleGridlines,
    onToggleHeaders,
    onTogglePageBreaks,
    onUnfreeze,
    onZoomChange,
    onZoomToSelection,
    pinned,
    setActiveTab,
    setRibbonOpen,
    showFormulaBar,
    showGridlines,
    showHeaders,
    showPageBreaks,
    toggleRibbonPin,
    zoom,
  } = useSheetRibbonContext();

  return (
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
  );
}
