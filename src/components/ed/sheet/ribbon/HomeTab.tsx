/**
 * ED-XLSX-WP2-5 · Ribbon「开始」页签（自 SheetRibbon 巨石抽出，仅消费 Ribbon Context）。
 */
import { useSheetRibbonContext } from "./SheetRibbonContext";
import { BORDER_LINE_STYLES, FONT_SIZES, NUM_FMT_PRESETS, adjustDecimalFormat } from "./types";
import { SHEET_CELL_STYLE_PRESETS, SheetColorPalette, SheetGlassMenu, SheetIcon, SheetRibbonGroup } from "../sheetToolbarParts";

export function HomeTab() {
  const {
    activeStyle,
    borderColor,
    borderStyle,
    curFont,
    curNumFmtLabel,
    curSize,
    displayFonts,
    formatPainterActive,
    formatPainterLocked,
    onApplyOuterBorder,
    onLockFormatPainter,
    isSelectionMerged,
    onAddConditionalFormat,
    onAddSheet,
    onApplyStyle,
    onClearAll,
    onClearConditionalFormats,
    onOpenConditionalFormatManager,
    onClearFormats,
    onClearSelection,
    onCopy,
    onCut,
    onInsertAutoSum,
    onInsertFormulaPrefix,
    onMutateGrid,
    onOpenFind,
    onPaste,
    onPasteTranspose,
    onPasteValuesOnly,
    onSetColWidthPrompt,
    onSetRowHeightPrompt,
    onToggleFormatPainter,
    onToggleHideCol,
    onToggleHideRow,
    onToggleMerge,
    onUnhideAll,
    setBorderColor,
    setBorderStyle,
    stepFontSize,
  } = useSheetRibbonContext();

  return (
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
            className={
              "ed-rb-med" +
              (formatPainterActive ? " active" : "") +
              (formatPainterLocked ? " active" : "")
            }
            title={
              formatPainterLocked
                ? "格式刷已锁定：连续刷多个区域，Esc 取消"
                : "格式刷：单击刷一次；双击锁定连续刷（Esc 取消）"
            }
            aria-label="格式刷"
            aria-pressed={Boolean(formatPainterActive)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleFormatPainter}
            onDoubleClick={() => onLockFormatPainter?.()}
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
                      // WP-2.5B：仅外圈四边 medium，内部格线保持原样（单事务四段）。
                      if (onApplyOuterBorder) {
                        onApplyOuterBorder(borderColor);
                      } else {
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
                      }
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
                {onOpenConditionalFormatManager && (
                  <>
                    <div className="sheet-menu-sep" />
                    <button
                      type="button"
                      className="sheet-menu-item"
                      onClick={() => {
                        onOpenConditionalFormatManager();
                        close();
                      }}
                    >
                      <span>管理条件格式…</span>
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
  );
}
