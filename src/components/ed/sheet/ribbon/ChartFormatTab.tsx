/**
 * ED-XLSX-WP2-5 · Ribbon「图表工具（动态上下文）」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { CHART_PALETTE_NAMES } from "./types";
import { SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function ChartFormatTab() {
  const {
    onDeleteSelectedChart,
    onPromptSelectedChartTitle,
    onUpdateSelectedChart,
    selectedChart,
  } = useSheetRibbonContext();
  if (!selectedChart) return null;

  return (
    <>
      {selectedChart.external || selectedChart.readOnly ? (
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
                        onClick={() => onPromptSelectedChartTitle?.()}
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
      }
    </>
  );
}
