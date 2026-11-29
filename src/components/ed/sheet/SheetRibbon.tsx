import { useEffect, useState } from "react";
import { listLocalFonts } from "../../../services/fontService";
import type { XlsxStyleDef, XlsxStylePatch } from "../../../services/xlsxService";
import { Sep, TbBtn, ToolbarMenu } from "../edToolbarParts";

export type SheetRibbonTab = "home" | "insert" | "layout" | "formulas" | "data" | "view";

const RIBBON_TABS: ReadonlyArray<{ id: SheetRibbonTab; label: string }> = [
  { id: "home", label: "开始" },
  { id: "insert", label: "插入" },
  { id: "layout", label: "页面布局" },
  { id: "formulas", label: "公式" },
  { id: "data", label: "数据" },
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
];

const SWATCH_COLORS = [
  "#0E0C0A",
  "#374151",
  "#6B7280",
  "#C24A2A",
  "#B91C1C",
  "#D97706",
  "#2E6F4A",
  "#1D4ED8",
  "#4338CA",
  "#6D28D9",
  "#BE185D",
  "#0F766E",
  "#FFFFFF",
  "#F8F5EC",
  "#F3F4F6",
  "#FEE2E2",
  "#FFEDD5",
  "#FEF3C7",
  "#DCFCE7",
  "#DBEAFE",
  "#E0E7FF",
  "#F3E8FF",
  "#FCE7F3",
  "#CCFBF1",
] as const;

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

const NUM_FMT_PRESETS: ReadonlyArray<{ label: string; numFmt: string | null; numFmtId?: number | null }> = [
  { label: "常规", numFmt: null, numFmtId: 0 },
  { label: "千分位 (#,##0)", numFmt: "#,##0" },
  { label: "两位小数 (#,##0.00)", numFmt: "#,##0.00" },
  { label: "人民币 (¥#,##0.00)", numFmt: "¥#,##0.00" },
  { label: "美元 ($#,##0.00)", numFmt: "$#,##0.00" },
  { label: "百分比 (0.00%)", numFmt: "0.00%" },
  { label: "日期 (yyyy-mm-dd)", numFmt: "yyyy-mm-dd" },
  { label: "文本 (@)", numFmt: "@" },
];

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
  autoFilterActive: boolean;
  hasActiveFilters: boolean;
  showPageBreaks: boolean;
  pageOrientation: "portrait" | "landscape";
  freezeRows: number;
  freezeCols: number;
  zoom: number;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste?: () => void;
  onClearSelection: () => void;
  onToggleFormatPainter: () => void;
  onApplyStyle: (patch: XlsxStylePatch) => void;
  onToggleMerge: () => void;
  onMutateGrid?: (axis: "row" | "col", delta: number) => void;
  onInsertAutoSum: () => void;
  onInsertFormulaPrefix: (fnName: string) => void;
  onInsertChart: (kind: "bar" | "line" | "pie") => void;
  onTogglePageBreaks: () => void;
  onTogglePageOrientation: () => void;
  onPrintSheet: () => void;
  onSortAsc: () => void;
  onSortDesc: () => void;
  onToggleAutoFilter: () => void;
  onClearFilters: () => void;
  onAddConditionalFormat?: (preset: "data_bar" | "color_scale" | "highlight_gt_zero" | "highlight_lt_zero") => void;
  onClearConditionalFormats?: () => void;
  onSetDataValidation?: () => void;
  onExportCsv: () => void;
  onCiteToAgent: () => void;
  onToggleGridlines: () => void;
  onToggleHeaders: () => void;
  onToggleFormulas: () => void;
  onFreezeTopRow: () => void;
  onFreezeFirstCol: () => void;
  onFreezeAtActive: () => void;
  onUnfreeze: () => void;
  onZoomChange: (nextZoom: number) => void;
  onOpenFind: () => void;
  onNotice: (msg: string) => void;
}

/**
 * M1+M3 · Binder 原生电子表格 6 标签 Ribbon 工具栏（对标 WPS / Excel，延续 Binder 暖纸+锈红设计语言）。
 * 「开始」标签全部样式控件与合并居中均已直连 Rust `ed.xlsx_apply_style` / `ed.xlsx_set_merge` 并写回 `xl/styles.xml`。
 */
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
  autoFilterActive,
  hasActiveFilters,
  showPageBreaks,
  pageOrientation,
  freezeRows,
  freezeCols,
  zoom,
  onUndo,
  onRedo,
  onSave,
  onCopy,
  onCut,
  onPaste,
  onClearSelection,
  onToggleFormatPainter,
  onApplyStyle,
  onToggleMerge,
  onMutateGrid,
  onInsertAutoSum,
  onInsertFormulaPrefix,
  onInsertChart,
  onTogglePageBreaks,
  onTogglePageOrientation,
  onPrintSheet,
  onSortAsc,
  onSortDesc,
  onToggleAutoFilter,
  onClearFilters,
  onAddConditionalFormat,
  onClearConditionalFormats,
  onSetDataValidation,
  onExportCsv,
  onCiteToAgent,
  onToggleGridlines,
  onToggleHeaders,
  onToggleFormulas,
  onFreezeTopRow,
  onFreezeFirstCol,
  onFreezeAtActive,
  onUnfreeze,
  onZoomChange,
  onOpenFind,
  onNotice,
}: SheetRibbonProps) {
  const [activeTab, setActiveTab] = useState<SheetRibbonTab>("home");
  const [fontList, setFontList] = useState<string[]>([...FONT_FAMILIES]);
  void onNotice;

  useEffect(() => {
    let alive = true;
    void listLocalFonts()
      .then((res) => {
        if (!alive || !res?.length) return;
        const merged = Array.from(new Set([...FONT_FAMILIES, ...res]));
        setFontList(merged);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const hasFreeze = freezeRows > 0 || freezeCols > 0;
  const curFont = activeStyle?.fontFamily ?? "PingFang SC";
  const curSize = activeStyle?.fontSize ?? 11;
  const displayFonts = fontList.includes(curFont) ? fontList : [curFont, ...fontList];

  return (
    <div
      className="sheet-ribbon"
      role="region"
      aria-label="电子表格功能区"
      style={{
        background: "var(--bg-elevated, #F8F5EC)",
        borderBottom: "1px solid var(--rule, rgba(14,12,10,0.10))",
        flexShrink: 0,
        userSelect: "none",
      }}
    >
      {/* 顶部快速访问 + 6 标签页栏 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "4px",
          padding: "4px 10px 0 10px",
          borderBottom: "1px solid var(--rule-faint, rgba(14,12,10,0.06))",
        }}
      >
        <span
          className="prv-readonly-badge"
          title="BXlsx 可编辑标准工作簿（Rust 权威会话 · 原件只读护栏）"
          style={{
            background: "var(--rust-bg, rgba(194,74,42,0.10))",
            color: "var(--rust, #C24A2A)",
            borderColor: "var(--rust-tint, rgba(194,74,42,0.32))",
            fontWeight: 600,
            letterSpacing: "0.04em",
          }}
        >
          BXLSX
        </span>

        <TbBtn title="保存 (⌘S)" disabled={saving} onClick={onSave}>
          {saving ? "保存中…" : dirty ? "保存 *" : "保存"}
        </TbBtn>
        <TbBtn title="撤销 (⌘Z)" disabled={!canUndo || saving} onClick={onUndo}>
          撤销
        </TbBtn>
        <TbBtn title="重做 (⌘⇧Z)" disabled={!canRedo || saving} onClick={onRedo}>
          重做
        </TbBtn>

        <Sep />

        <div role="tablist" aria-label="表格 Ribbon 标签" style={{ display: "flex", gap: "2px" }}>
          {RIBBON_TABS.map((t) => {
            const isActive = t.id === activeTab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setActiveTab(t.id)}
                style={{
                  fontSize: "12px",
                  padding: "4px 10px 5px 10px",
                  border: "none",
                  borderBottom: isActive
                    ? "2px solid var(--rust, #C24A2A)"
                    : "2px solid transparent",
                  background: isActive ? "var(--bg-card, #FFFFFF)" : "transparent",
                  color: isActive ? "var(--ink, #0E0C0A)" : "var(--ink-3, rgba(14,12,10,0.70))",
                  fontWeight: isActive ? 600 : 400,
                  cursor: "pointer",
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div style={{ flex: 1 }} />

        {protectedSheet && (
          <span
            style={{
              fontSize: "11px",
              padding: "1px 6px",
              background: "var(--rust-bg, rgba(194,74,42,0.10))",
              color: "var(--rust, #C24A2A)",
              borderRadius: "2px",
            }}
            title="当前工作表已开启原生工作表保护，后端将拒绝覆写"
          >
            受保护表
          </span>
        )}
        <span
          title={relPath}
          style={{
            fontSize: "11px",
            color: "var(--ink-4, rgba(14,12,10,0.50))",
            maxWidth: "200px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontFamily: "var(--font-mono)",
          }}
        >
          {fileName} · v{revision}
        </span>
      </div>

      {/* 命令条（随 Ribbon 标签切换） */}
      <div
        className="ed-tb-row"
        role="toolbar"
        aria-label="当前功能区命令"
        style={{
          padding: "5px 10px",
          gap: "4px",
          minHeight: "34px",
          background: "var(--bg-card, #FFFFFF)",
          display: "flex",
          alignItems: "center",
          flexWrap: "nowrap",
          overflowX: "auto",
        }}
      >
        {activeTab === "home" && (
          <>
            {onPaste && <TbBtn title="粘贴剪贴板内容 (⌘V)" onClick={onPaste}>粘贴</TbBtn>}
            <TbBtn title="复制选区 (⌘C)" onClick={onCopy}>复制</TbBtn>
            <TbBtn title="剪切选区 (⌘X)" onClick={onCut}>剪切</TbBtn>
            <TbBtn
              title="格式刷：复制当前格样式并刷至下一次选区"
              active={formatPainterActive}
              onClick={onToggleFormatPainter}
            >
              格式刷
            </TbBtn>
            <TbBtn title="清空选区内容 (Delete)" onClick={onClearSelection}>清空</TbBtn>

            <Sep />

            {/* 字体 & 字号（接入本机字体库） */}
            <select
              aria-label="字体"
              className="ed-tb-select"
              value={curFont}
              onChange={(e) => onApplyStyle({ fontFamily: e.target.value })}
              style={{ height: "24px", fontSize: "12px", maxWidth: "118px" }}
            >
              {displayFonts.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
            <select
              aria-label="字号"
              className="ed-tb-select"
              value={String(curSize)}
              onChange={(e) => onApplyStyle({ fontSize: Number(e.target.value) })}
              style={{ height: "24px", fontSize: "12px", width: "80px" }}
            >
              {FONT_SIZES.map((s) => (
                <option key={s.pt} value={String(s.pt)}>{s.label}</option>
              ))}
            </select>

            <TbBtn
              title="加粗 (⌘B)"
              active={Boolean(activeStyle?.bold)}
              onClick={() => onApplyStyle({ bold: !activeStyle?.bold })}
            >
              <strong>B</strong>
            </TbBtn>
            <TbBtn
              title="斜体 (⌘I)"
              active={Boolean(activeStyle?.italic)}
              onClick={() => onApplyStyle({ italic: !activeStyle?.italic })}
            >
              <em>I</em>
            </TbBtn>
            <TbBtn
              title="下划线 (⌘U)"
              active={Boolean(activeStyle?.underline)}
              onClick={() => onApplyStyle({ underline: !activeStyle?.underline })}
            >
              <u>U</u>
            </TbBtn>
            <TbBtn
              title="删除线"
              active={Boolean(activeStyle?.strike)}
              onClick={() => onApplyStyle({ strike: !activeStyle?.strike })}
            >
              <s>S</s>
            </TbBtn>

            {/* 边框预设（支持 OOXML 线型与颜色） */}
            <ToolbarMenu label="边框" title="单元格边框线型与颜色">
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: "thin",
                    borderRightStyle: "thin",
                    borderBottomStyle: "thin",
                    borderLeftStyle: "thin",
                  })
                }
              >
                所有框线（细线）
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: "thick",
                    borderRightStyle: "thick",
                    borderBottomStyle: "thick",
                    borderLeftStyle: "thick",
                  })
                }
              >
                粗外框线（thick）
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: "thin",
                    borderRightStyle: null,
                    borderBottomStyle: "double",
                    borderLeftStyle: null,
                  })
                }
              >
                上细下双底框（财务合计）
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: "dashed",
                    borderRightStyle: "dashed",
                    borderBottomStyle: "dashed",
                    borderLeftStyle: "dashed",
                  })
                }
              >
                虚线框（dashed）
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: "dotted",
                    borderRightStyle: "dotted",
                    borderBottomStyle: "dotted",
                    borderLeftStyle: "dotted",
                  })
                }
              >
                点线框（dotted）
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: null,
                    borderRightStyle: null,
                    borderBottomStyle: "thin",
                    borderLeftStyle: null,
                  })
                }
              >
                底部细框线
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onApplyStyle({
                    borderTopStyle: null,
                    borderRightStyle: null,
                    borderBottomStyle: null,
                    borderLeftStyle: null,
                  })
                }
              >
                无框线
              </button>
              <div style={{ padding: "4px", borderTop: "1px solid var(--rule)", marginTop: "4px" }}>
                <div style={{ fontSize: "10px", color: "var(--ink-muted)", marginBottom: "4px" }}>边框颜色</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 18px)", gap: "4px" }}>
                  {SWATCH_COLORS.slice(0, 12).map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      title={hex}
                      onClick={() => onApplyStyle({ borderColor: hex })}
                      style={{
                        width: "18px",
                        height: "18px",
                        border: "1px solid var(--rule-strong)",
                        background: hex,
                        cursor: "pointer",
                        borderRadius: "2px",
                      }}
                    />
                  ))}
                </div>
              </div>
            </ToolbarMenu>

            {/* 填充色 */}
            <ToolbarMenu label="填充" title="单元格填充颜色">
              <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 18px)", gap: "4px", padding: "4px" }}>
                {SWATCH_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    onClick={() => onApplyStyle({ bgColor: hex })}
                    style={{
                      width: "18px",
                      height: "18px",
                      border: "1px solid var(--rule-strong)",
                      background: hex,
                      cursor: "pointer",
                      borderRadius: "2px",
                    }}
                  />
                ))}
              </div>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() => onApplyStyle({ bgColor: null })}
              >
                无填充色
              </button>
            </ToolbarMenu>

            {/* 字体颜色 */}
            <ToolbarMenu label="字色" title="文字颜色">
              <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 18px)", gap: "4px", padding: "4px" }}>
                {SWATCH_COLORS.slice(0, 12).map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    onClick={() => onApplyStyle({ textColor: hex })}
                    style={{
                      width: "18px",
                      height: "18px",
                      border: "1px solid var(--rule-strong)",
                      background: hex,
                      cursor: "pointer",
                      borderRadius: "2px",
                    }}
                  />
                ))}
              </div>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() => onApplyStyle({ textColor: null })}
              >
                默认黑色
              </button>
            </ToolbarMenu>

            <Sep />

            {/* 水平 + 垂直对齐 + 换行 + 合并居中 */}
            <TbBtn
              title="左对齐"
              active={activeStyle?.hAlign === "left"}
              onClick={() => onApplyStyle({ hAlign: "left" })}
            >
              左
            </TbBtn>
            <TbBtn
              title="水平居中"
              active={activeStyle?.hAlign === "center"}
              onClick={() => onApplyStyle({ hAlign: "center" })}
            >
              中
            </TbBtn>
            <TbBtn
              title="右对齐"
              active={activeStyle?.hAlign === "right"}
              onClick={() => onApplyStyle({ hAlign: "right" })}
            >
              右
            </TbBtn>
            <TbBtn
              title="顶端对齐"
              active={activeStyle?.vAlign === "top"}
              onClick={() => onApplyStyle({ vAlign: "top" })}
            >
              顶
            </TbBtn>
            <TbBtn
              title="垂直居中"
              active={!activeStyle?.vAlign || activeStyle?.vAlign === "center"}
              onClick={() => onApplyStyle({ vAlign: "center" })}
            >
              垂中
            </TbBtn>
            <TbBtn
              title="底端对齐"
              active={activeStyle?.vAlign === "bottom"}
              onClick={() => onApplyStyle({ vAlign: "bottom" })}
            >
              底
            </TbBtn>
            <TbBtn
              title="自动换行"
              active={Boolean(activeStyle?.wrapText)}
              onClick={() => onApplyStyle({ wrapText: !activeStyle?.wrapText })}
            >
              换行
            </TbBtn>
            <TbBtn
              title={isSelectionMerged ? "取消合并单元格" : "合并选区并居中"}
              active={isSelectionMerged}
              onClick={onToggleMerge}
            >
              {isSelectionMerged ? "取消合并" : "合并居中"}
            </TbBtn>

            <Sep />

            {/* 数字格式 + 增减小数位 */}
            <ToolbarMenu label="数字格式" title="设置数字与日期显示格式">
              {NUM_FMT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="ed-tb-btn"
                  onClick={() =>
                    onApplyStyle({
                      numFmt: p.numFmt,
                      ...(p.numFmtId !== undefined ? { numFmtId: p.numFmtId } : {}),
                    })
                  }
                >
                  {p.label}
                </button>
              ))}
            </ToolbarMenu>
            <TbBtn title="人民币格式 (¥#,##0.00)" onClick={() => onApplyStyle({ numFmt: "¥#,##0.00" })}>
              ¥
            </TbBtn>
            <TbBtn title="百分比格式 (0.00%)" onClick={() => onApplyStyle({ numFmt: "0.00%" })}>
              %
            </TbBtn>
            <TbBtn title="千分位格式 (#,##0.00)" onClick={() => onApplyStyle({ numFmt: "#,##0.00" })}>
              ,
            </TbBtn>
            <TbBtn
              title="增加小数位数"
              onClick={() => onApplyStyle({ numFmt: adjustDecimalFormat(activeStyle?.numFmt, 1) })}
            >
              .0+
            </TbBtn>
            <TbBtn
              title="减少小数位数"
              onClick={() => onApplyStyle({ numFmt: adjustDecimalFormat(activeStyle?.numFmt, -1) })}
            >
              .0-
            </TbBtn>

            {onMutateGrid && (
              <>
                <Sep />
                <ToolbarMenu label="行列" title="插入或删除行/列（自动移位公式引用）">
                  <button type="button" className="ed-tb-btn" onClick={() => onMutateGrid("row", 1)}>
                    在上方插入行
                  </button>
                  <button type="button" className="ed-tb-btn" onClick={() => onMutateGrid("row", -1)}>
                    删除当前行
                  </button>
                  <button type="button" className="ed-tb-btn" onClick={() => onMutateGrid("col", 1)}>
                    在左侧插入列
                  </button>
                  <button type="button" className="ed-tb-btn" onClick={() => onMutateGrid("col", -1)}>
                    删除当前列
                  </button>
                </ToolbarMenu>
              </>
            )}

            <Sep />
            <TbBtn title="对当前选区下方/右侧插入自动求和 =SUM(...)" onClick={onInsertAutoSum}>
              Σ 求和
            </TbBtn>
            <TbBtn title="在当前工作表中查找 (⌘F)" onClick={onOpenFind}>查找</TbBtn>
          </>
        )}

        {activeTab === "insert" && (
          <>
            <TbBtn title="根据当前选区插入联动柱状图" onClick={() => onInsertChart("bar")}>柱状图</TbBtn>
            <TbBtn title="根据当前选区插入联动折线图" onClick={() => onInsertChart("line")}>折线图</TbBtn>
            <TbBtn title="根据当前选区插入联动饼图" onClick={() => onInsertChart("pie")}>饼图</TbBtn>
            <Sep />
            <TbBtn title="导出当前工作表为 CSV" onClick={onExportCsv}>导出 CSV</TbBtn>
            <TbBtn title="引用当前选区到 AI 对话" onClick={onCiteToAgent}>引用到 AI</TbBtn>
          </>
        )}

        {activeTab === "layout" && (
          <>
            <TbBtn
              title="切换打印纸张方向（纵向 / 横向）"
              active={pageOrientation === "landscape"}
              onClick={onTogglePageOrientation}
            >
              {pageOrientation === "landscape" ? "A4 横向" : "A4 纵向"}
            </TbBtn>
            <TbBtn
              title="在画布上显示/隐藏 A4 打印分页虚线"
              active={showPageBreaks}
              onClick={onTogglePageBreaks}
            >
              分页预览虚线
            </TbBtn>
            <TbBtn title="调用系统打印 / 导出 PDF" onClick={onPrintSheet}>
              打印 / PDF
            </TbBtn>
            <Sep />
            <TbBtn title="切换显示/隐藏网格线" active={showGridlines} onClick={onToggleGridlines}>
              显示网格线
            </TbBtn>
            <TbBtn title="切换显示/隐藏行列标题" active={showHeaders} onClick={onToggleHeaders}>
              显示标题
            </TbBtn>
          </>
        )}

        {activeTab === "formulas" && (
          <>
            <TbBtn title="插入自动求和 =SUM(...)" onClick={onInsertAutoSum}>Σ 自动求和</TbBtn>
            <Sep />
            <TbBtn title="插入 SUM 函数" onClick={() => onInsertFormulaPrefix("SUM")}>SUM</TbBtn>
            <TbBtn title="插入 AVERAGE 函数（M4 扩展求值）" onClick={() => onInsertFormulaPrefix("AVERAGE")}>AVERAGE</TbBtn>
            <TbBtn title="插入 IF 函数（M4 扩展求值）" onClick={() => onInsertFormulaPrefix("IF")}>IF</TbBtn>
            <TbBtn title="插入 VLOOKUP 函数（M4 扩展求值）" onClick={() => onInsertFormulaPrefix("VLOOKUP")}>VLOOKUP</TbBtn>
            <Sep />
            <TbBtn
              title="切换在单元格中显示原始公式文本或计算结果"
              active={showFormulas}
              onClick={onToggleFormulas}
            >
              显示公式
            </TbBtn>
          </>
        )}

        {activeTab === "data" && (
          <>
            <TbBtn title="按当前列升序排列 (A→Z)" onClick={onSortAsc}>升序 A→Z</TbBtn>
            <TbBtn title="按当前列降序排列 (Z→A)" onClick={onSortDesc}>降序 Z→A</TbBtn>
            <Sep />
            <TbBtn
              title="在首行/当前表头行开启或关闭自动筛选下拉"
              active={autoFilterActive}
              onClick={onToggleAutoFilter}
            >
              自动筛选
            </TbBtn>
            {hasActiveFilters && (
              <TbBtn title="清除全部列筛选条件" onClick={onClearFilters}>
                清除筛选
              </TbBtn>
            )}
            {onAddConditionalFormat && (
              <>
                <Sep />
                <ToolbarMenu label="条件格式" title="对当前选区应用数据条、三色阶或突出显示规则">
                  <button
                    type="button"
                    className="ed-tb-btn"
                    onClick={() => onAddConditionalFormat("data_bar")}
                  >
                    数据条（锈红比例条）
                  </button>
                  <button
                    type="button"
                    className="ed-tb-btn"
                    onClick={() => onAddConditionalFormat("color_scale")}
                  >
                    三色阶（红 → 琥珀 → 绿）
                  </button>
                  <button
                    type="button"
                    className="ed-tb-btn"
                    onClick={() => onAddConditionalFormat("highlight_gt_zero")}
                  >
                    突出显示 &gt; 0（绿色）
                  </button>
                  <button
                    type="button"
                    className="ed-tb-btn"
                    onClick={() => onAddConditionalFormat("highlight_lt_zero")}
                  >
                    突出显示 &lt; 0（红色警示）
                  </button>
                  {onClearConditionalFormats && (
                    <button
                      type="button"
                      className="ed-tb-btn"
                      onClick={onClearConditionalFormats}
                    >
                      清除当前表条件格式
                    </button>
                  )}
                </ToolbarMenu>
              </>
            )}
            {onSetDataValidation && (
              <TbBtn title="为当前选区设置下拉列表数据验证" onClick={onSetDataValidation}>
                数据验证
              </TbBtn>
            )}
            <Sep />
            <TbBtn title="查找与替换 (⌘F / ⌘H)" onClick={onOpenFind}>查找替换</TbBtn>
            <TbBtn title="导出当前工作表为 UTF-8 CSV" onClick={onExportCsv}>导出 CSV</TbBtn>
            <Sep />
            <TbBtn title="将当前选中区域与数据引用到右侧 AI 对话框" onClick={onCiteToAgent}>
              引用到 AI 对话
            </TbBtn>
          </>
        )}

        {activeTab === "view" && (
          <>
            <ToolbarMenu label={hasFreeze ? `已冻结 (${freezeRows}行,${freezeCols}列)` : "冻结窗格"} title="冻结行列窗格">
              <button type="button" className="ed-tb-btn" onClick={onFreezeTopRow}>
                冻结首行
              </button>
              <button type="button" className="ed-tb-btn" onClick={onFreezeFirstCol}>
                冻结首列
              </button>
              <button type="button" className="ed-tb-btn" onClick={onFreezeAtActive}>
                冻结至当前选中单元格
              </button>
              {hasFreeze && (
                <button type="button" className="ed-tb-btn" onClick={onUnfreeze}>
                  取消冻结窗格
                </button>
              )}
            </ToolbarMenu>
            <Sep />
            <TbBtn title="切换网格线" active={showGridlines} onClick={onToggleGridlines}>
              网格线
            </TbBtn>
            <TbBtn title="切换行列标题" active={showHeaders} onClick={onToggleHeaders}>
              行列标题
            </TbBtn>
            <TbBtn title="显示公式" active={showFormulas} onClick={onToggleFormulas}>
              显示公式
            </TbBtn>
            <Sep />
            <TbBtn title="缩小视图" disabled={zoom <= 0.5} onClick={() => onZoomChange(zoom - 0.1)}>
              −
            </TbBtn>
            <TbBtn title="重置为 100%" onClick={() => onZoomChange(1)}>
              {Math.round(zoom * 100)}%
            </TbBtn>
            <TbBtn title="放大视图" disabled={zoom >= 2.0} onClick={() => onZoomChange(zoom + 0.1)}>
              +
            </TbBtn>
          </>
        )}
      </div>
    </div>
  );
}
