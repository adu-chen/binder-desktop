import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { XlsxStylePatch } from "../../../services/xlsxService";
import { ToolIcon, type ToolIconName } from "../editorToolbarIcons";

/**
 * BXlsx 专属线性图标集（对齐 ED-X-R-08 / ED-X-R-16：24×24 viewBox、1.65px 线性圆角描边）。
 */
export type SheetIconName =
  | ToolIconName
  | "filter"
  | "filterClear"
  | "freeze"
  | "wrapCell"
  | "currency"
  | "percent"
  | "comma"
  | "decInc"
  | "decDec"
  | "condFormat"
  | "cellStyles"
  | "dataValidation"
  | "dedupe"
  | "markdown"
  | "autoSum"
  | "fxPicker"
  | "errorCheck"
  | "recalc"
  | "chartLine"
  | "chartPie"
  | "chartMore"
  | "citeAi"
  | "chevronLeft"
  | "chevronRight";

const SHEET_EXTRA_PATHS: Record<Exclude<SheetIconName, ToolIconName>, string> = {
  filter: '<path d="M4 5h16l-6.2 7.2V19l-3.6-1.8v-5L4 5z"/>',
  filterClear: '<path d="M4 5h15l-5.5 6.4V18l-3-1.5v-5.1L4 5z"/><path d="m15.5 14.5 5 5m0-5-5 5"/>',
  freeze: '<rect x="3.5" y="4" width="17" height="16" rx="1.5"/><path d="M3.5 9.5h17M9.5 4v16"/><path d="M4.5 4.8h15v4h-15z" fill="currentColor" opacity=".16" stroke="none"/>',
  wrapCell: '<path d="M4 6h16M4 12h12.5a3 3 0 0 1 0 6H12"/><path d="m14.5 15.5-2.5 2.5 2.5 2.5M4 18h5"/>',
  currency: '<path d="m7 5 5 6 5-6M12 11v9M8 13h8M8 16.5h8"/>',
  percent: '<circle cx="7.5" cy="7.5" r="2.2"/><circle cx="16.5" cy="16.5" r="2.2"/><path d="M18 6 6 18"/>',
  comma: '<path d="M12.5 9.5a2 2 0 1 1 0 4c0 2.4-1.2 4.2-3 5.2" fill="none"/>',
  decInc: '<path d="M5 12h2M9 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15.5 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0"/><path d="M7 18h10m-2.5-2.5L17 18l-2.5 2.5"/>',
  decDec: '<path d="M6 12h2M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0"/><path d="M17 18H7m2.5-2.5L7 18l2.5 2.5"/>',
  condFormat: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><rect x="6" y="7.5" width="11" height="2.4" rx=".5" fill="currentColor" stroke="none"/><rect x="6" y="11.2" width="7" height="2.4" rx=".5" fill="currentColor" opacity=".6" stroke="none"/><rect x="6" y="14.9" width="4" height="2.4" rx=".5" fill="currentColor" opacity=".35" stroke="none"/>',
  cellStyles: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 9.5h17"/><path d="M4.2 5.2h15.6v3.6H4.2z" fill="currentColor" opacity=".2" stroke="none"/><path d="M7 14h10M7 17h6"/>',
  dataValidation: '<rect x="4" y="4.5" width="16" height="15" rx="1.5"/><path d="m8 12.2 2.5 2.5 5.5-5.5"/>',
  dedupe: '<path d="M5 7h14M5 12h9M5 17h14"/><path d="m16.5 10 3.5 3.5m0-3.5-3.5 3.5"/>',
  markdown: '<rect x="3" y="5" width="18" height="14" rx="1.8"/><path d="M6.5 15V9l2.5 3 2.5-3v6M15.5 9v6m-2-2.2 2 2.2 2-2.2"/>',
  autoSum: '<path d="M17.5 6H7l5.8 6L7 18h10.5"/>',
  fxPicker: '<path d="M7.5 18V9.5a3.5 3.5 0 0 1 3.5-3.5h1M5.5 12h5.5M14 11l5 7M19 11l-5 7"/>',
  errorCheck: '<path d="M12 4 3.5 19h17L12 4z"/><path d="M12 10v4.2"/><circle cx="12" cy="16.8" r=".8" fill="currentColor" stroke="none"/>',
  recalc: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4.8h-4.8"/>',
  chartLine: '<path d="M4 19.5h16M4.5 4.5v15"/><path d="m6.5 15 4-4.5 3.5 2.5 5-6"/>',
  chartPie: '<path d="M12 4a8 8 0 1 0 8 8h-8V4z"/><path d="M14.5 3.5A8 8 0 0 1 20.5 9.5h-6v-6z"/>',
  chartMore: '<circle cx="8" cy="15" r="1.7" fill="currentColor" stroke="none"/><circle cx="12.5" cy="9" r="1.7" fill="currentColor" stroke="none"/><circle cx="17" cy="13" r="1.7" fill="currentColor" stroke="none"/><path d="M4 19.5h16M4.5 4.5v15"/>',
  citeAi: '<path d="M12 3.5 14 9l5.5 2-5.5 2-2 5.5-2-5.5L4.5 11 10 9l2-5.5z"/><path d="M18.5 16.5v4M16.5 18.5h4"/>',
  chevronLeft: '<path d="m14.5 6.5-5.5 5.5 5.5 5.5"/>',
  chevronRight: '<path d="m9.5 6.5 5.5 5.5-5.5 5.5"/>',
};

/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-374
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=SheetIconProps | out=SheetIconSurface | does_not=own_db_truth
 */
export function SheetIcon({
  name,
  size = 15,
  className,
}: {
  name: SheetIconName;
  size?: number;
  className?: string;
}) {
  if (name in SHEET_EXTRA_PATHS) {
    const html = SHEET_EXTRA_PATHS[name as Exclude<SheetIconName, ToolIconName>];
    return (
      <svg
        className={className ?? "ed-rb-icon"}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.65}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return <ToolIcon name={name as ToolIconName} size={size} className={className} />;
}

/** 方案 C 卡片分组容器（复刻 BDocx .ed-rb-group + .ed-rb-group-body + .ed-rb-group-label）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-375
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=SheetRibbonGroupProps | out=SheetRibbonGroupSurface | does_not=own_db_truth
 */
export function SheetRibbonGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="ed-rb-group" aria-label={label}>
      <div className="ed-rb-group-body">{children}</div>
      <div className="ed-rb-group-label">{label}</div>
    </section>
  );
}

/** macOS 毛玻璃下拉触发器（点击外部 / Esc 自动收起，支持自定义触发器样式）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-376
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=SheetGlassMenuProps | out=SheetGlassMenuSurface | does_not=own_db_truth
 */
export function SheetGlassMenu({
  label,
  title,
  trigger,
  triggerClassName,
  triggerStyle,
  panelWidth,
  align = "left",
  disabled,
  children,
}: {
  label: string;
  title?: string;
  trigger: ReactNode;
  triggerClassName?: string;
  triggerStyle?: CSSProperties;
  panelWidth?: number;
  align?: "left" | "right";
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = () => {
    if (disabled) return;
    if (!open && wrapRef.current) {
      const rect = wrapRef.current.getBoundingClientRect();
      const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
      const w = panelWidth ?? 220;
      const rawLeft = align === "right" ? rect.right - w : rect.left;
      const left = Math.max(8, Math.min(vw - w - 8, rawLeft));
      setPos({ top: rect.bottom + 4, left });
    }
    setOpen((v) => !v);
  };

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        className={triggerClassName ?? "ed-rb-med"}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title ?? label}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        style={triggerStyle}
      >
        {trigger}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="sheet-glass-pop"
          onMouseDown={(e) => {
            e.stopPropagation();
            if ((e.target as HTMLElement)?.tagName !== "INPUT") {
              e.preventDefault();
            }
          }}
          style={{
            position: "fixed",
            top: `${pos.top}px`,
            left: `${pos.left}px`,
            minWidth: panelWidth ? `${panelWidth}px` : "180px",
            maxHeight: "360px",
            overflowY: "auto",
            zIndex: 1200,
            padding: "6px",
            borderRadius: "8px",
            background: "rgba(251, 250, 245, 0.94)",
            backdropFilter: "blur(16px)",
            WebkitBackdropFilter: "blur(16px)",
            border: "0.5px solid var(--rule-strong, rgba(43, 48, 43, 0.18))",
            boxShadow: "0 12px 32px rgba(43, 48, 43, 0.16), 0 1px 2px rgba(43, 48, 43, 0.06)",
          }}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** 10×6 Office 主题色板 + 10 标准色 + 自定义 HEX（对齐 BDocx RibbonColorPalette）。 */
const THEME_COLORS_10X6: readonly (readonly string[])[] = [
  ["#FFFFFF", "#0E0C0A", "#F4F1EA", "#374151", "#C24A2A", "#2E6F4A", "#B58A2E", "#1D4ED8", "#6D28D9", "#0F766E"],
  ["#F3F4F6", "#4B5563", "#E8E2D4", "#6B7280", "#FDECE7", "#E6F4EC", "#FAF3E1", "#DBEAFE", "#EDE9FE", "#CCFBF1"],
  ["#E5E7EB", "#6B7280", "#D6CEBC", "#9CA3AF", "#F8CEC1", "#BDE2CD", "#F1DFAF", "#BFDBFE", "#DDD6FE", "#99F6E4"],
  ["#D1D5DB", "#9CA3AF", "#BFB59E", "#D1D5DB", "#E88B6F", "#7AC29A", "#DFB962", "#93C5FD", "#C4B5FD", "#5EEAD4"],
  ["#9CA3AF", "#1F2937", "#8C826C", "#1F2937", "#9E371C", "#215337", "#8A671D", "#1E40AF", "#5B21B6", "#115E59"],
  ["#6B7280", "#000000", "#5E5645", "#111827", "#732612", "#163825", "#614712", "#1E3A8A", "#4C1D95", "#134E4A"],
];

const STANDARD_COLORS_10 = [
  "#991B1B",
  "#DC2626",
  "#EA580C",
  "#D97706",
  "#EAB308",
  "#16A34A",
  "#0D9488",
  "#2563EB",
  "#4F46E5",
  "#9333EA",
] as const;

/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-377
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=SheetColorPaletteProps | out=SheetColorPaletteSurface | does_not=own_db_truth
 */
export function SheetColorPalette({
  clearLabel,
  currentColor,
  onSelect,
}: {
  clearLabel: string;
  currentColor?: string | null;
  onSelect: (hex: string | null) => void;
}) {
  const [hexInput, setHexInput] = useState(currentColor ?? "#C24A2A");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px", width: "212px" }}>
      <button
        type="button"
        className="sheet-menu-item"
        onClick={() => onSelect(null)}
        style={{ justifyContent: "center", fontWeight: 500 }}
      >
        {clearLabel}
      </button>

      <div style={{ fontSize: "10px", color: "var(--ink-4)", padding: "0 2px" }}>主题颜色</div>
      <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
        {THEME_COLORS_10X6.map((row, ri) => (
          <div key={ri} style={{ display: "grid", gridTemplateColumns: "repeat(10, 18px)", gap: "3px" }}>
            {row.map((hex) => (
              <button
                key={`${ri}-${hex}`}
                type="button"
                title={hex}
                aria-label={`选择颜色 ${hex}`}
                className="ed-rb-swatch"
                onClick={() => onSelect(hex)}
                style={{
                  background: hex,
                  outline: currentColor?.toUpperCase() === hex.toUpperCase() ? "1.5px solid var(--rust)" : undefined,
                }}
              />
            ))}
          </div>
        ))}
      </div>

      <div style={{ fontSize: "10px", color: "var(--ink-4)", padding: "2px 2px 0" }}>标准色</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(10, 18px)", gap: "3px" }}>
        {STANDARD_COLORS_10.map((hex) => (
          <button
            key={hex}
            type="button"
            title={hex}
            aria-label={`选择标准色 ${hex}`}
            className="ed-rb-swatch"
            onClick={() => onSelect(hex)}
            style={{ background: hex }}
          />
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "4px", paddingTop: "2px", borderTop: "0.5px solid var(--rule)" }}>
        <input
          type="color"
          aria-label="自定义取色器"
          value={/^#[0-9a-fA-F]{6}$/.test(hexInput) ? hexInput : "#C24A2A"}
          onChange={(e) => {
            setHexInput(e.target.value.toUpperCase());
            onSelect(e.target.value.toUpperCase());
          }}
          style={{ width: "24px", height: "22px", padding: 0, border: "0.5px solid var(--rule-strong)", borderRadius: "3px", cursor: "pointer" }}
        />
        <input
          type="text"
          aria-label="HEX 颜色值"
          value={hexInput}
          onChange={(e) => setHexInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && /^#[0-9a-fA-F]{6}$/.test(hexInput.trim())) {
              onSelect(hexInput.trim().toUpperCase());
            }
          }}
          style={{
            flex: 1,
            height: "22px",
            fontSize: "11px",
            fontFamily: "var(--font-mono)",
            padding: "0 6px",
            border: "0.5px solid var(--rule-strong)",
            borderRadius: "3px",
            background: "var(--bg-card)",
            color: "var(--ink)",
          }}
        />
      </div>
    </div>
  );
}

/** 12 套 Binder 出版级单元格样式预设（ED-X-R-16 §3.1）。 */
export const SHEET_CELL_STYLE_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  previewBg: string;
  previewColor: string;
  previewBorder?: string;
  patch: XlsxStylePatch;
}> = [
  {
    id: "title",
    label: "大标题",
    previewBg: "#F8F5EC",
    previewColor: "#0E0C0A",
    previewBorder: "2px solid #C24A2A",
    patch: { bold: true, fontSize: 15, bgColor: "#F8F5EC", textColor: "#0E0C0A", hAlign: "center", vAlign: "center" },
  },
  {
    id: "header",
    label: "暖纸表头",
    previewBg: "#EBE5D8",
    previewColor: "#0E0C0A",
    previewBorder: "1.5px solid #374151",
    patch: { bold: true, fontSize: 11, bgColor: "#EBE5D8", textColor: "#0E0C0A", hAlign: "center", vAlign: "center", borderBottom: true, borderBottomStyle: "medium" },
  },
  {
    id: "total",
    label: "合计行",
    previewBg: "#FEF3C7",
    previewColor: "#C24A2A",
    previewBorder: "2px double #C24A2A",
    patch: { bold: true, bgColor: "#FEF3C7", textColor: "#C24A2A", borderTop: true, borderTopStyle: "thin", borderBottom: true, borderBottomStyle: "double" },
  },
  {
    id: "accent_rust",
    label: "强调锈红",
    previewBg: "#FDECE7",
    previewColor: "#9E371C",
    patch: { bold: true, bgColor: "#FDECE7", textColor: "#9E371C" },
  },
  {
    id: "good",
    label: "正向森绿",
    previewBg: "#DCFCE7",
    previewColor: "#166534",
    patch: { bgColor: "#DCFCE7", textColor: "#166534" },
  },
  {
    id: "warn",
    label: "警示琥珀",
    previewBg: "#FEF3C7",
    previewColor: "#92400E",
    patch: { bgColor: "#FEF3C7", textColor: "#92400E" },
  },
  {
    id: "bad",
    label: "风险红",
    previewBg: "#FEE2E2",
    previewColor: "#991B1B",
    patch: { bgColor: "#FEE2E2", textColor: "#991B1B" },
  },
  {
    id: "info",
    label: "商务蓝",
    previewBg: "#DBEAFE",
    previewColor: "#1E40AF",
    patch: { bgColor: "#DBEAFE", textColor: "#1E40AF" },
  },
  {
    id: "input",
    label: "输入格",
    previewBg: "#FFEDD5",
    previewColor: "#1D4ED8",
    previewBorder: "1px solid #D97706",
    patch: {
      bgColor: "#FFEDD5",
      textColor: "#1D4ED8",
      borderTop: true,
      borderBottom: true,
      borderLeft: true,
      borderRight: true,
      borderTopStyle: "thin",
      borderBottomStyle: "thin",
      borderLeftStyle: "thin",
      borderRightStyle: "thin",
    },
  },
  {
    id: "calc",
    label: "计算格",
    previewBg: "#F3F4F6",
    previewColor: "#C24A2A",
    patch: { bold: true, bgColor: "#F3F4F6", textColor: "#C24A2A" },
  },
  {
    id: "note",
    label: "备注灰字",
    previewBg: "#F8F5EC",
    previewColor: "#6B7280",
    patch: { italic: true, bgColor: "#F8F5EC", textColor: "#6B7280" },
  },
  {
    id: "normal",
    label: "常规还原",
    previewBg: "#FFFFFF",
    previewColor: "#0E0C0A",
    previewBorder: "1px solid rgba(43, 48, 43, 0.16)",
    patch: {
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      bgColor: null,
      textColor: null,
      borderTop: false,
      borderBottom: false,
      borderLeft: false,
      borderRight: false,
      borderTopStyle: null,
      borderBottomStyle: null,
      borderLeftStyle: null,
      borderRightStyle: null,
    },
  },
];

/** 7 大类 140+ 内置公式库索引（ED-X-R-16 §3.4）。 */
export const SHEET_FORMULA_CATEGORIES: ReadonlyArray<{
  id: string;
  label: string;
  items: ReadonlyArray<{ fn: string; desc: string }>;
}> = [
  {
    id: "common",
    label: "常用",
    items: [
      { fn: "SUM", desc: "求和" },
      { fn: "AVERAGE", desc: "算术平均" },
      { fn: "COUNT", desc: "数值计数" },
      { fn: "COUNTA", desc: "非空计数" },
      { fn: "MAX", desc: "最大值" },
      { fn: "MIN", desc: "最小值" },
      { fn: "IF", desc: "条件判断" },
      { fn: "ROUND", desc: "四舍五入" },
    ],
  },
  {
    id: "financial",
    label: "财务",
    items: [
      { fn: "PMT", desc: "等额本息每期还款" },
      { fn: "FV", desc: "复利终值" },
      { fn: "PV", desc: "复利现值" },
      { fn: "NPV", desc: "净现值" },
      { fn: "IRR", desc: "内部收益率" },
      { fn: "NPER", desc: "总期数" },
      { fn: "SLN", desc: "直线折旧额" },
      { fn: "EFFECT", desc: "实际年利率" },
      { fn: "NOMINAL", desc: "名义年利率" },
    ],
  },
  {
    id: "logic",
    label: "逻辑",
    items: [
      { fn: "IF", desc: "条件分支" },
      { fn: "IFS", desc: "多条件分支" },
      { fn: "IFERROR", desc: "错误兜底" },
      { fn: "IFNA", desc: "#N/A 兜底" },
      { fn: "AND", desc: "逻辑与" },
      { fn: "OR", desc: "逻辑或" },
      { fn: "NOT", desc: "逻辑非" },
      { fn: "SWITCH", desc: "值匹配分支" },
    ],
  },
  {
    id: "text",
    label: "文本",
    items: [
      { fn: "CONCAT", desc: "拼接文本" },
      { fn: "TEXTJOIN", desc: "带分隔符拼接" },
      { fn: "LEFT", desc: "左截取" },
      { fn: "RIGHT", desc: "右截取" },
      { fn: "MID", desc: "中间截取" },
      { fn: "LEN", desc: "字符长度" },
      { fn: "TRIM", desc: "去除首尾空格" },
      { fn: "UPPER", desc: "转大写" },
      { fn: "LOWER", desc: "转小写" },
      { fn: "SUBSTITUTE", desc: "替换子串" },
      { fn: "FIND", desc: "区分大小写查找" },
      { fn: "TEXT", desc: "数值格式化为文本" },
    ],
  },
  {
    id: "datetime",
    label: "日期时间",
    items: [
      { fn: "TODAY", desc: "当前日期" },
      { fn: "NOW", desc: "当前日期时间" },
      { fn: "DATE", desc: "构造日期" },
      { fn: "YEAR", desc: "提取年份" },
      { fn: "MONTH", desc: "提取月份" },
      { fn: "DAY", desc: "提取日" },
      { fn: "DATEDIF", desc: "日期差" },
      { fn: "EDATE", desc: "月数偏移" },
      { fn: "EOMONTH", desc: "月末日期" },
      { fn: "WEEKDAY", desc: "星期序号" },
      { fn: "NETWORKDAYS", desc: "工作日数" },
    ],
  },
  {
    id: "lookup",
    label: "查找引用",
    items: [
      { fn: "VLOOKUP", desc: "垂直查找" },
      { fn: "HLOOKUP", desc: "水平查找" },
      { fn: "XLOOKUP", desc: "现代双向查找" },
      { fn: "INDEX", desc: "按行列索引取值" },
      { fn: "MATCH", desc: "查找位置序号" },
      { fn: "CHOOSE", desc: "按序号选择" },
      { fn: "ROW", desc: "返回行号" },
      { fn: "COLUMN", desc: "返回列号" },
    ],
  },
  {
    id: "math",
    label: "数学统计",
    items: [
      { fn: "SUMIF", desc: "单条件求和" },
      { fn: "SUMIFS", desc: "多条件求和" },
      { fn: "COUNTIF", desc: "单条件计数" },
      { fn: "COUNTIFS", desc: "多条件计数" },
      { fn: "AVERAGEIF", desc: "条件平均" },
      { fn: "SUMPRODUCT", desc: "乘积之和" },
      { fn: "ABS", desc: "绝对值" },
      { fn: "INT", desc: "向下取整" },
      { fn: "MOD", desc: "取余数" },
      { fn: "POWER", desc: "幂运算" },
      { fn: "SQRT", desc: "平方根" },
      { fn: "RANK", desc: "排位" },
      { fn: "MEDIAN", desc: "中位数" },
      { fn: "STDEV", desc: "标准差" },
      { fn: "LARGE", desc: "第 K 大值" },
      { fn: "SMALL", desc: "第 K 小值" },
    ],
  },
];
