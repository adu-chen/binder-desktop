import type { XlsxCell, XlsxStyleDef } from "../../services/xlsxService";

/**
 * M5 · Excel 兼容数字与日期格式引擎（NumFmtEngine）
 * 支持：1900/1904 日期序列号、千分位、货币/会计、百分比、科学计数、条件负色 [Red]、文本保前导零。
 */

export interface FormattedCellText {
  text: string;
  overrideColor?: string;
  isError?: boolean;
  isNumeric?: boolean;
}

/** Excel 1900/1904 序列号转 UTC Date（准确处理 Excel 1900 闰年历史兼容偏移）。 */
export function excelSerialToDate(serial: number, date1904 = false): Date | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return null;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const adjusted = !date1904 && serial < 60 ? serial + 1 : serial;
  const ms = Math.round(adjusted * 86400 * 1000);
  return new Date(epoch + ms);
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function isDateNumFmt(numFmtId?: number, numFmt?: string): boolean {
  if (numFmtId !== undefined && ((numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47))) {
    return true;
  }
  if (!numFmt) return false;
  const cleaned = numFmt.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
  return /[yYdDhHsS]|年|月|日/.test(cleaned) && !/[#0?]/.test(cleaned.replace(/00/g, ""));
}

function formatDateValue(serial: number, fmt: string, date1904: boolean): string {
  const d = excelSerialToDate(serial, date1904);
  if (!d) return String(serial);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  const ss = d.getUTCSeconds();

  if (fmt.includes("年") && fmt.includes("月")) {
    return fmt.includes("日") ? `${y}年${m}月${day}日` : `${y}年${m}月`;
  }
  const hasTime = /[hHsS]/.test(fmt);
  const sep = fmt.includes("/") ? "/" : "-";
  const datePart = `${y}${sep}${pad2(m)}${sep}${pad2(day)}`;
  if (!hasTime) return datePart;
  return `${datePart} ${pad2(hh)}:${pad2(mm)}${fmt.toLowerCase().includes("s") ? `:${pad2(ss)}` : ""}`;
}

export function formatCellForCanvas(
  cell: XlsxCell | undefined,
  style: XlsxStyleDef | undefined,
  date1904 = false,
): FormattedCellText {
  if (!cell) return { text: "" };
  if (cell.value.kind === "error") {
    return { text: cell.value.value, overrideColor: "#B91C1C", isError: true };
  }
  if (cell.value.kind === "empty") {
    if (cell.formula) {
      return { text: `=${cell.formula}`, overrideColor: "#6B7280" };
    }
    return { text: "" };
  }
  if (cell.value.kind === "text") {
    return { text: cell.value.value };
  }
  if (cell.value.kind === "bool") {
    return { text: cell.value.value ? "TRUE" : "FALSE" };
  }

  // Number formatting
  const num = cell.value.value;
  if (!Number.isFinite(num)) return { text: String(num), isNumeric: true };

  const fmtRaw = style?.numFmt ?? "";
  const id = style?.numFmtId;

  // 日期格式
  if (isDateNumFmt(id, fmtRaw)) {
    return { text: formatDateValue(num, fmtRaw || "yyyy-mm-dd", date1904), isNumeric: true };
  }

  // 正负数分段格式（如 #,##0.00;[Red]-#,##0.00）
  const sections = fmtRaw.split(";");
  const activeFmt = num < 0 && sections.length > 1 ? sections[1]! : sections[0] ?? "";
  const negRed = num < 0 && /\[Red\]|\[红色\]/i.test(activeFmt);
  const overrideColor = negRed ? "#B91C1C" : undefined;

  // 科学计数（builtin 11 或 E+）
  if (id === 11 || /E\+0/i.test(activeFmt)) {
    const dec = activeFmt.match(/\.([0#]+)/)?.[1]?.length ?? 2;
    return { text: num.toExponential(dec).toUpperCase(), overrideColor, isNumeric: true };
  }

  // 百分比（builtin 9=0%, 10=0.00%）
  if (id === 9 || /^0%$/.test(activeFmt)) {
    return { text: `${Math.round(num * 100)}%`, overrideColor, isNumeric: true };
  }
  if (id === 10 || /%/.test(activeFmt)) {
    const dec = activeFmt.match(/\.([0#]+)%/)?.[1]?.length ?? 2;
    return { text: `${(num * 100).toFixed(dec)}%`, overrideColor, isNumeric: true };
  }

  // 货币符号
  const currencyPrefix =
    activeFmt.includes("¥") || activeFmt.includes("￥")
      ? "¥"
      : activeFmt.includes("$")
        ? "$"
        : activeFmt.includes("€")
          ? "€"
          : "";

  const hasComma = id === 3 || id === 4 || activeFmt.includes("#,##");
  const decMatch = activeFmt.match(/\.([0#]+)/);
  const decimals = decMatch
    ? decMatch[1]!.length
    : id === 2 || id === 4
      ? 2
      : id === 3
        ? 0
        : undefined;

  if (hasComma || currencyPrefix || decimals !== undefined) {
    const absVal = Math.abs(num);
    const formatted = absVal.toLocaleString("zh-CN", {
      useGrouping: hasComma,
      minimumFractionDigits: decimals ?? 0,
      maximumFractionDigits: decimals ?? 4,
    });
    const sign = num < 0 ? "-" : "";
    return { text: `${sign}${currencyPrefix}${formatted}`, overrideColor, isNumeric: true };
  }

  // 默认常规数字（避免 IEEE 754 尾差如 0.30000000000000004）
  const clean = Number.isInteger(num) ? String(num) : String(Number(num.toPrecision(12)));
  return { text: clean, overrideColor, isNumeric: true };
}
