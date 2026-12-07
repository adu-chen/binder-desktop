/**
 * ED-XLSX-WP2-5 · Ribbon「插入」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function InsertTab() {
  const {
    autoFilterActive,
    onAddSheet,
    onInsertChart,
    onInsertHyperlink,
    onMutateGrid,
    onToggleAutoFilter,
  } = useSheetRibbonContext();

  return (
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
  );
}
