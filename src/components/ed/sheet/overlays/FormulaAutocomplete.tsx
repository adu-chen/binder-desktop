import { useEffect, useState } from "react";

export interface FormulaFuncCatalogItem {
  name: string;
  signature: string;
  desc: string;
}

export const FORMULA_CATALOG: readonly FormulaFuncCatalogItem[] = [
  { name: "SUM", signature: "SUM(区域1, [区域2], ...)", desc: "计算所有数值之和" },
  { name: "AVERAGE", signature: "AVERAGE(区域1, ...)", desc: "计算数值的算术平均值" },
  { name: "IF", signature: "IF(条件, 真值, [假值])", desc: "按条件返回不同结果" },
  { name: "IFS", signature: "IFS(条件1, 值1, 条件2, 值2, ...)", desc: "多条件分支判断" },
  { name: "IFERROR", signature: "IFERROR(表达式, 兜底值)", desc: "公式出错时返回指定兜底值" },
  { name: "VLOOKUP", signature: "VLOOKUP(查找值, 区域, 列序数, [模糊匹配])", desc: "按首列垂直查找并返回指定列值" },
  { name: "HLOOKUP", signature: "HLOOKUP(查找值, 区域, 行序数, [模糊匹配])", desc: "按首行水平查找并返回指定行值" },
  { name: "XLOOKUP", signature: "XLOOKUP(查找值, 查找列, 返回列, [未找到值])", desc: "现代双向查找函数" },
  { name: "INDEX", signature: "INDEX(区域, 行号, [列号])", desc: "返回区域中指定行列的值" },
  { name: "MATCH", signature: "MATCH(查找值, 区域, [匹配类型])", desc: "返回匹配项在区域中的 1-based 位置" },
  { name: "SUMIF", signature: "SUMIF(条件区域, 条件, [求和区域])", desc: "按单条件对指定区域求和" },
  { name: "SUMIFS", signature: "SUMIFS(求和区域, 条件区域1, 条件1, ...)", desc: "按多条件求和" },
  { name: "SUMPRODUCT", signature: "SUMPRODUCT(数组1, 数组2, ...)", desc: "对应元素相乘后求和" },
  { name: "COUNT", signature: "COUNT(区域1, ...)", desc: "统计数值单元格个数" },
  { name: "COUNTA", signature: "COUNTA(区域1, ...)", desc: "统计非空单元格个数" },
  { name: "COUNTIF", signature: "COUNTIF(区域, 条件)", desc: "按单条件统计单元格个数" },
  { name: "COUNTIFS", signature: "COUNTIFS(区域1, 条件1, ...)", desc: "按多条件统计单元格个数" },
  { name: "MIN", signature: "MIN(区域1, ...)", desc: "返回最小值" },
  { name: "MAX", signature: "MAX(区域1, ...)", desc: "返回最大值" },
  { name: "MEDIAN", signature: "MEDIAN(区域1, ...)", desc: "返回中位数" },
  { name: "ROUND", signature: "ROUND(数值, 小数位数)", desc: "按指定位数四舍五入" },
  { name: "ROUNDUP", signature: "ROUNDUP(数值, 小数位数)", desc: "向上舍入到指定小数位" },
  { name: "ROUNDDOWN", signature: "ROUNDDOWN(数值, 小数位数)", desc: "向下截断到指定小数位" },
  { name: "ABS", signature: "ABS(数值)", desc: "返回绝对值" },
  { name: "AND", signature: "AND(条件1, 条件2, ...)", desc: "全部条件为真时返回 TRUE" },
  { name: "OR", signature: "OR(条件1, 条件2, ...)", desc: "任一条件为真时返回 TRUE" },
  { name: "NOT", signature: "NOT(条件)", desc: "对逻辑值取反" },
  { name: "LEFT", signature: "LEFT(文本, [字符数])", desc: "从左侧截取指定长度文本" },
  { name: "RIGHT", signature: "RIGHT(文本, [字符数])", desc: "从右侧截取指定长度文本" },
  { name: "MID", signature: "MID(文本, 起始位, 长度)", desc: "从指定位置截取子串" },
  { name: "LEN", signature: "LEN(文本)", desc: "返回文本字符长度" },
  { name: "TRIM", signature: "TRIM(文本)", desc: "去除首尾及多余空格" },
  { name: "CONCAT", signature: "CONCAT(文本1, 文本2, ...)", desc: "拼接多个文本或区域" },
  { name: "TEXTJOIN", signature: "TEXTJOIN(分隔符, 忽略空值, 区域...)", desc: "按分隔符拼接文本" },
  { name: "SUBSTITUTE", signature: "SUBSTITUTE(文本, 旧文本, 新文本)", desc: "替换文本中的指定子串" },
  { name: "DATE", signature: "DATE(年, 月, 日)", desc: "构造 Excel 日期序列号" },
  { name: "YEAR", signature: "YEAR(日期)", desc: "提取年份" },
  { name: "MONTH", signature: "MONTH(日期)", desc: "提取月份 (1-12)" },
  { name: "DAY", signature: "DAY(日期)", desc: "提取日期 (1-31)" },
  { name: "EDATE", signature: "EDATE(日期, 月数偏移)", desc: "返回前后偏移指定月数的日期" },
  { name: "EOMONTH", signature: "EOMONTH(日期, 月数偏移)", desc: "返回偏移月数的月末日期" },
  { name: "TODAY", signature: "TODAY()", desc: "返回当前日期序列号" },
  { name: "NOW", signature: "NOW()", desc: "返回当前日期与时间序列号" },
  { name: "DATEDIF", signature: "DATEDIF(开始日期, 结束日期, 单位)", desc: "计算两日期之间的年/月/日差 (Y/M/D)" },
  { name: "NETWORKDAYS", signature: "NETWORKDAYS(开始日期, 结束日期)", desc: "计算两日期之间的工作日天数" },
  { name: "RANK", signature: "RANK(数值, 区域, [升序])", desc: "返回数值在区域中的排名" },
  { name: "TEXT", signature: "TEXT(数值, 格式串)", desc: "按指定数字/日期格式转换为文本" },
];

/** 从正在输入的公式末尾提取当前函数前缀（如 `=SUM(A1)+VL` -> `VL`）。 */
export function extractFormulaTokenPrefix(input: string): string | null {
  if (!input.startsWith("=")) return null;
  const m = input.match(/([A-Za-z]+)$/);
  if (!m) return null;
  return m[1]!.toUpperCase();
}

export interface FormulaAutocompleteProps {
  input: string;
  anchorLeft: number;
  anchorTop: number;
  onSelect: (nextFormula: string) => void;
}

/**
 * M4 · 公式函数自动补全与中文参数签名提示浮层。
 */
export function FormulaAutocomplete({
  input,
  anchorLeft,
  anchorTop,
  onSelect,
}: FormulaAutocompleteProps) {
  const prefix = extractFormulaTokenPrefix(input);
  const matches = prefix
    ? FORMULA_CATALOG.filter((f) => f.name.startsWith(prefix)).slice(0, 7)
    : [];
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    setSelectedIdx(0);
  }, [prefix]);

  useEffect(() => {
    if (!prefix || matches.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIdx((i) => (i + 1) % matches.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIdx((i) => (i - 1 + matches.length) % matches.length);
      } else if (e.key === "Tab") {
        const picked = matches[selectedIdx];
        if (picked) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(`${input.slice(0, input.length - prefix.length)}${picked.name}(`);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [prefix, matches, selectedIdx, input, onSelect]);

  if (!prefix || matches.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="公式函数补全建议"
      style={{
        position: "absolute",
        left: `${Math.max(8, anchorLeft)}px`,
        top: `${Math.max(8, anchorTop)}px`,
        zIndex: 45,
        width: "340px",
        maxHeight: "220px",
        overflowY: "auto",
        background: "var(--bg-card, #FFFFFF)",
        border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
        borderRadius: "3px",
        boxShadow: "0 8px 24px rgba(14, 12, 10, 0.14)",
        padding: "4px 0",
      }}
    >
      {matches.map((item, idx) => (
        <button
          key={item.name}
          type="button"
          role="option"
          aria-selected={idx === selectedIdx}
          onMouseDown={(e) => {
            e.preventDefault();
            const replaced = `${input.slice(0, input.length - prefix.length)}${item.name}(`;
            onSelect(replaced);
          }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: "2px",
            width: "100%",
            padding: "5px 10px",
            border: "none",
            background: idx === selectedIdx ? "var(--bg-elevated, #F8F5EC)" : "transparent",
            textAlign: "left",
            cursor: "pointer",
          }}
          onMouseEnter={() => setSelectedIdx(idx)}
        >
          <span
            style={{
              fontSize: "12px",
              fontWeight: 600,
              fontFamily: "var(--font-mono)",
              color: "var(--rust, #C24A2A)",
            }}
          >
            {item.signature}
          </span>
          <span style={{ fontSize: "11px", color: "var(--ink-3)" }}>{item.desc}</span>
        </button>
      ))}
    </div>
  );
}
