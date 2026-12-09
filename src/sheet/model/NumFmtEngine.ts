import type { XlsxCell, XlsxStyleDef } from "../../services/xlsxService";

/**
 * M5 · Excel 兼容数字与日期格式引擎（NumFmtEngine，WP-2.3 保真升维）
 *
 * 覆盖 ECMA-376 `numFmt/@formatCode` 的展示语义：
 * - 四段式 `pos;neg;zero;text` 与条件段 `[>=10000]0.00,,"万"`；
 * - 颜色段 `[Red]` / `[Color N]`（命中时回传 `overrideColor`）；
 * - 括号负数 `(#,##0.00)`、Excel 会计格式 `_-* #,##0.00_-`（`_` 补空格、`*` 补填充）；
 * - 缩放逗号（每个尾随 `,` 除以 1000，配合 `"万"`/`"亿"` 字面量实现中文万亿显示）；
 * - `?` 空格占位与 `!` 小数点移位、`0.00E+00` 科学计数；
 * - 纯时间 `h:mm:ss`、时长 `[h]:mm:ss`（累计小时不折返）、1900/1904 日期序列号；
 * - 文本段 `@` 占位。
 *
 * 纯函数、无副作用：渲染器与打印预览共用同一格式化结果，保证屏幕与打印一致。
 */

export interface FormattedCellText {
  text: string;
  overrideColor?: string;
  isError?: boolean;
  isNumeric?: boolean;
}

/** Excel 1900/1904 序列号转 UTC Date（准确处理 Excel 1900 闰年历史兼容偏移）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-272
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ExcelSerialAndDateSystem | out=DateValueOrNull | does_not=own_decision
 */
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

/** 颜色段：沿用 Core VI 的语义红（与既有负红一致），其余按 Excel 标准色。 */
const SECTION_COLORS: Record<string, string> = {
  black: "#000000",
  blue: "#0000FF",
  cyan: "#00FFFF",
  green: "#008000",
  magenta: "#FF00FF",
  red: "#B91C1C",
  white: "#FFFFFF",
  yellow: "#FFFF00",
};

/** 旧式 `[Color N]` 索引前 8 位（其余索引回退主题黑，不逐格渲染错误颜色）。 */
const INDEXED_SECTION_COLORS: Record<number, string> = {
  1: "#000000",
  2: "#FFFFFF",
  3: "#B91C1C",
  4: "#008000",
  5: "#0000FF",
  6: "#FFFF00",
  7: "#FF00FF",
  8: "#00FFFF",
};

const BUILTIN_DATE_FORMATS: Record<number, string> = {
  14: "yyyy-mm-dd",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "yyyy-mm-dd h:mm",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
};

const BUILTIN_NUMBER_FORMATS: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: "¥#,##0",
  6: "¥#,##0.00",
  7: "¥#,##0.00",
  8: "¥#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  37: "#,##0;(#,##0)",
  38: "#,##0;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  41: '_-* #,##0_-;-* #,##0_-;_-* "-"??_-;_-@_-',
  42: '_-* #,##0_-;-* #,##0_-;_-* "-"??_-;_-@_-',
  43: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-',
  44: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-',
};

type Comparator = ">=" | "<=" | ">" | "<" | "=" | "<>";

interface SectionCondition {
  op: Comparator;
  value: number;
}

interface FormatSection {
  /** 颜色段解析出的覆盖色。 */
  color?: string;
  condition?: SectionCondition;
  /** 是否为日期/时间（含时长）段。 */
  isDate: boolean;
  /** 是否为 `[h]`/`[m]`/`[s]` 累计时长段。 */
  isDuration: boolean;
  /** 归一化后的日期/时长模式（已剥离颜色/条件段、展开引号与转义）。 */
  datePattern: string;
  /** 数值模式（`#,##0.00` 等已剥离前后缀）。 */
  numberPattern: string;
  prefix: string;
  suffix: string;
  percent: boolean;
  scientific: boolean;
  /** 尾随逗号数量：每个逗号除以 1000。 */
  scaleCommas: number;
  /** `!` 小数点移位次数（`0!.0` = 十分之一）。 */
  decimalShift: number;
  grouping: boolean;
  minIntDigits: number;
  minFracDigits: number;
  maxFracDigits: number;
  intSpacePlaceholders: number;
  fracSpacePlaceholders: number;
  /** 文本段 `@` 占位或其前后字面量。 */
  textPrefix: string;
  textSuffix: string;
  hasTextPlaceholder: boolean;
}

/** 按顶层 `;` 切分格式段（引号、方括号与反斜杠转义内部的 `;` 不切分）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-273
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NumberFormatText | out=FormatSectionList | does_not=own_decision
 */
export function splitFormatSections(format: string): string[] {
  if (!format) return [];
  const out: string[] = [];
  let current = "";
  let inQuote = false;
  let inBracket = false;
  for (let i = 0; i < format.length; i += 1) {
    const ch = format[i]!;
    if (ch === "\\" && i + 1 < format.length) {
      current += ch + format[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (!inQuote && ch === "[") inBracket = true;
    if (!inQuote && ch === "]") inBracket = false;
    if (ch === ";" && !inQuote && !inBracket) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out;
}

function parseCondition(token: string): SectionCondition | undefined {
  const m = /^(>=|<=|<>|>|<|=)(-?[\d.]+)$/.exec(token.trim());
  if (!m) return undefined;
  const value = Number(m[2]);
  if (!Number.isFinite(value)) return undefined;
  return { op: m[1] as Comparator, value };
}

function condMatches(cond: SectionCondition, value: number): boolean {
  switch (cond.op) {
    case ">=":
      return value >= cond.value;
    case "<=":
      return value <= cond.value;
    case ">":
      return value > cond.value;
    case "<":
      return value < cond.value;
    case "=":
      return value === cond.value;
    case "<>":
      return value !== cond.value;
    default:
      return false;
  }
}

const DATE_TOKEN_RE = /(\[[hH]+\]|\[[mM]+\]|\[[sS]+\]|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|AM\/PM|A\/P)/;

/**
 * 解析单个格式段。`_x` 落为 1 个空格、`*x` 落为 2 个空格（会计对齐的屏幕近似），
 * 引号与反斜杠转义展开为纯字面量。
 */
function parseSection(raw: string): FormatSection {
  let color: string | undefined;
  let condition: SectionCondition | undefined;
  let isDuration = false;

  // 1. 取出方括号语义段（颜色 / 条件 / 时长 / 货币 / 区域）
  let body = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch !== "[") {
      body += ch;
      continue;
    }
    const end = raw.indexOf("]", i + 1);
    if (end < 0) {
      body += ch;
      continue;
    }
    const token = raw.slice(i + 1, end);
    i = end;
    const lower = token.toLowerCase();
    if (lower in SECTION_COLORS) {
      color = SECTION_COLORS[lower];
      continue;
    }
    const colorMatch = /^color\s*(\d+)$/i.exec(token);
    if (colorMatch) {
      color = INDEXED_SECTION_COLORS[Number(colorMatch[1])] ?? color;
      continue;
    }
    const cond = parseCondition(token);
    if (cond) {
      condition = cond;
      continue;
    }
    if (/^[hH]+$/.test(token) || /^[mM]+$/.test(token) || /^[sS]+$/.test(token)) {
      // 累计时长段：原样保留到模式串，由时长渲染分支替换。
      isDuration = true;
      body += `[${token}]`;
      continue;
    }
    const currency = /^\$([^-\]]*)(?:-[0-9A-Fa-f]+)?$/.exec(token);
    if (currency) {
      body += currency[1] ?? "";
      continue;
    }
    // `[$-409]`、`[DBNum2]` 等区域/数字系统标记不影响屏幕文本。
  }

  // 2. 展开字面量：引号、反斜杠、`_x`、`*x`
  let expanded = "";
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === '"') {
      const end = body.indexOf('"', i + 1);
      if (end < 0) break;
      expanded += body.slice(i + 1, end);
      i = end;
      continue;
    }
    if (ch === "\\" && i + 1 < body.length) {
      expanded += body[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === "_" && i + 1 < body.length) {
      expanded += " ";
      i += 1;
      continue;
    }
    if (ch === "*" && i + 1 < body.length) {
      expanded += "  ";
      i += 1;
      continue;
    }
    expanded += ch;
  }

  // 3. 判定日期/时长/数值
  const stripped = expanded.replace(/\[[^\]]*\]/g, (m) => m);
  const numericProbe = stripped.replace(/\[[^\]]*\]/g, "");
  const hasDateTokens = DATE_TOKEN_RE.test(numericProbe);
  const hasDigitPlaceholders = /[#0?]/.test(numericProbe.replace(/"[^"]*"/g, ""));
  const isTimeOnly = /^[^ymd]*[hHsS]/.test(numericProbe) && !/[yYdD]/.test(numericProbe);
  const isDate = isDuration || (hasDateTokens && (!hasDigitPlaceholders || isTimeOnly));
  if (isDate || isDuration) {
    return {
      color,
      condition,
      isDate: true,
      isDuration,
      datePattern: stripped,
      numberPattern: "",
      prefix: "",
      suffix: "",
      percent: false,
      scientific: false,
      scaleCommas: 0,
      decimalShift: 0,
      grouping: false,
      minIntDigits: 0,
      minFracDigits: 0,
      maxFracDigits: 0,
      intSpacePlaceholders: 0,
      fracSpacePlaceholders: 0,
      textPrefix: "",
      textSuffix: "",
      hasTextPlaceholder: false,
    };
  }

  // 4. 数值段：定位核心 `[#0?.!,E+%]` 区间，两侧即前缀/后缀
  const coreStart = expanded.search(/[#0?]/);
  let coreEnd = -1;
  for (let i = expanded.length - 1; i >= 0; i -= 1) {
    if (/[#0?]/.test(expanded[i]!)) {
      coreEnd = i;
      break;
    }
  }
  let prefix = "";
  let suffix = "";
  let core = "";
  if (coreStart < 0 || coreEnd < coreStart) {
    // 纯字面量段（如仅 `"-"`），整段当字面量处理。
    return {
      color,
      condition,
      isDate: false,
      isDuration: false,
      datePattern: "",
      numberPattern: "General",
      prefix: expanded,
      suffix: "",
      percent: false,
      scientific: false,
      scaleCommas: 0,
      decimalShift: 0,
      grouping: false,
      minIntDigits: 0,
      minFracDigits: 0,
      maxFracDigits: 0,
      intSpacePlaceholders: 0,
      fracSpacePlaceholders: 0,
      textPrefix: "",
      textSuffix: "",
      hasTextPlaceholder: false,
    };
  }
  // 核心区间允许包含 `.`、`,`、`E+00`、`%` 与 `!`
  let start = coreStart;
  while (start > 0 && /[.,]/.test(expanded[start - 1]!)) start -= 1;
  let end = coreEnd;
  while (end + 1 < expanded.length && /[.,]/.test(expanded[end + 1]!)) end += 1;
  // 科学计数尾部 `E+00`
  const expTail = /^E[+-][0#]+/.exec(expanded.slice(end + 1));
  if (expTail) end += expTail[0].length;
  prefix = expanded.slice(0, start);
  suffix = expanded.slice(end + 1);
  core = expanded.slice(start, end + 1);

  // `%` 保留在原位作为字面量（`0.0%` 的尾缀即为百分号），同时置位倍数标志。
  const percent = /%/.test(prefix) || /%/.test(suffix) || /%/.test(core);
  if (/%/.test(core)) core = core.replace(/%/g, "");
  const scientific = /E[+-][0#]+/i.test(core);
  const decimalShift = (core.match(/!/g) ?? []).length;
  core = core.replace(/!/g, "");

  // 尾随逗号 = 缩放（每个逗号 /1000），需在切分整数/小数前剥离。
  let scaleCommas = 0;
  while (core.endsWith(",")) {
    scaleCommas += 1;
    core = core.slice(0, -1);
  }

  const dotIdx = core.indexOf(".");
  const intPattern = dotIdx >= 0 ? core.slice(0, dotIdx) : core;
  const fracPattern = dotIdx >= 0 ? core.slice(dotIdx + 1).replace(/E[+-].*$/i, "") : "";

  return {
    color,
    condition,
    isDate: false,
    isDuration: false,
    datePattern: "",
    numberPattern: core,
    prefix,
    suffix,
    percent,
    scientific,
    scaleCommas,
    decimalShift,
    grouping: intPattern.includes(","),
    minIntDigits: (intPattern.match(/0/g) ?? []).length,
    minFracDigits: (fracPattern.match(/0/g) ?? []).length,
    maxFracDigits: (fracPattern.match(/[0#?]/g) ?? []).length,
    intSpacePlaceholders: (intPattern.match(/\?/g) ?? []).length,
    fracSpacePlaceholders: (fracPattern.match(/\?/g) ?? []).length,
    textPrefix: "",
    textSuffix: "",
    hasTextPlaceholder: false,
  };
}

function parseTextSection(raw: string): { prefix: string; suffix: string; hasPlaceholder: boolean } {
  let expanded = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === '"') {
      const end = raw.indexOf('"', i + 1);
      if (end < 0) break;
      expanded += raw.slice(i + 1, end);
      i = end;
      continue;
    }
    if (ch === "\\" && i + 1 < raw.length) {
      expanded += raw[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === "_" && i + 1 < raw.length) {
      expanded += " ";
      i += 1;
      continue;
    }
    if (ch === "*" && i + 1 < raw.length) {
      expanded += "  ";
      i += 1;
      continue;
    }
    if (ch === "[") {
      const end = raw.indexOf("]", i + 1);
      if (end > 0) {
        i = end;
        continue;
      }
    }
    expanded += ch;
  }
  const at = expanded.indexOf("@");
  if (at < 0) return { prefix: "", suffix: expanded, hasPlaceholder: false };
  return {
    prefix: expanded.slice(0, at),
    suffix: expanded.slice(at + 1),
    hasPlaceholder: true,
  };
}

function formatGrouped(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 数值段渲染：正负号、缩放、分组、小数位与 `?` 空格占位。 */
function formatNumberSection(
  section: FormatSection,
  value: number,
  stripSign: boolean,
): string {
  let num = Math.abs(value);
  if (section.percent) num *= 100;
  // `!` 把显示小数点左移一位（`0!.00,"万"` = /10^4 的中文万显示），故为除法。
  if (section.decimalShift > 0) num /= 10 ** section.decimalShift;
  if (section.scaleCommas > 0) num /= 1000 ** section.scaleCommas;

  const negative = value < 0 && !stripSign;
  const maxFrac = Math.min(20, Math.max(0, section.maxFracDigits));

  let body: string;
  if (section.scientific) {
    const fixed = num.toExponential(maxFrac).toUpperCase();
    const [mantissa, exponent] = fixed.split("E");
    const expDigits = Math.max(2, (exponent ?? "").replace(/^[+-]/, "").length);
    const expSign = (exponent ?? "").startsWith("-") ? "-" : "+";
    body = `${mantissa}E${expSign}${(exponent ?? "").replace(/^[+-]/, "").padStart(expDigits, "0")}`;
  } else {
    const fixed = num.toFixed(maxFrac);
    const dot = fixed.indexOf(".");
    let intPart = dot >= 0 ? fixed.slice(0, dot) : fixed;
    let fracPart = dot >= 0 ? fixed.slice(dot + 1) : "";

    // 去掉超出必需位数的尾零（`#` 语义），`?` 位保留为空格占位。
    while (fracPart.length > section.minFracDigits && fracPart.endsWith("0")) {
      fracPart = fracPart.slice(0, -1);
    }
    if (fracPart.length < section.minFracDigits) {
      fracPart = fracPart.padEnd(section.minFracDigits, "0");
    }
    if (section.fracSpacePlaceholders > 0 && fracPart.length < maxFrac) {
      fracPart = fracPart.padEnd(
        Math.min(maxFrac, fracPart.length + section.fracSpacePlaceholders),
        " ",
      );
    }
    if (section.minIntDigits > 0) {
      intPart = intPart.padStart(section.minIntDigits, "0");
    }
    if (section.intSpacePlaceholders > 0) {
      intPart = intPart.padStart(intPart.length + section.intSpacePlaceholders, " ");
    }
    if (section.grouping) {
      intPart = formatGrouped(intPart.trim()).padStart(
        intPart.length - intPart.trim().length + formatGrouped(intPart.trim()).length,
        " ",
      );
    }
    body = fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
  }

  const text = `${section.prefix}${body}${section.suffix}`;
  if (!negative) return text;
  // Excel 的负号置于整个格式化输出最前（含货币符号之前）。
  const signed = `${negative ? "-" : ""}${text}`;
  return signed;
}

/** 日期/时间/时长段渲染（`[h]`/`[m]`/`[s]` 先替换为累计数，其余走时间分量）。 */
function formatDateSection(section: FormatSection, serial: number, date1904: boolean): string {
  const d = excelSerialToDate(serial, date1904);
  if (!d) return String(serial);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hh = d.getUTCHours();
  const mi = d.getUTCMinutes();
  const ss = d.getUTCSeconds();
  const weekday = d.getUTCDay();

  const totalSeconds = Math.floor(Math.abs(serial) * 86400 + 1e-6);
  let pattern = section.datePattern;
  if (section.isDuration) {
    pattern = pattern
      .replace(/\[[hH]+\]/g, String(Math.floor(totalSeconds / 3600)))
      .replace(/\[[mM]+\]/g, String(Math.floor(totalSeconds / 60)))
      .replace(/\[[sS]+\]/g, String(totalSeconds));
  }

  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const rest = pattern.slice(i);
    const isMinuteContext =
      /[hH]/.test(pattern.slice(0, i)) || /[sS]/.test(pattern.slice(i + 1));

    const mm = /^(AM\/PM)/i.exec(rest) ?? /^(A\/P)/i.exec(rest);
    if (mm) {
      out += hh < 12 ? "AM" : "PM";
      i += mm[0].length;
      continue;
    }
    const run = (re: RegExp) => re.exec(rest)?.[0] ?? null;
    const yearToken = run(/^y{1,4}/i);
    if (yearToken) {
      out += yearToken.length >= 4 ? String(y) : pad2(y % 100);
      i += yearToken.length;
      continue;
    }
    const monthToken = run(/^m{1,5}/i);
    if (monthToken && monthToken.length <= 5) {
      if (isMinuteContext) {
        out += monthToken.length >= 2 ? pad2(mi) : String(mi);
      } else if (monthToken.length >= 5) {
        out += monthNames[mo - 1]![0];
      } else if (monthToken.length === 4) {
        out += monthNames[mo - 1]!;
      } else if (monthToken.length === 3) {
        out += monthNames[mo - 1]!.slice(0, 3);
      } else {
        out += monthToken.length === 2 ? pad2(mo) : String(mo);
      }
      i += monthToken.length;
      continue;
    }
    const dayToken = run(/^d{1,4}/i);
    if (dayToken) {
      if (dayToken.length >= 4) out += weekdayNames[weekday];
      else if (dayToken.length === 3) out += weekdayNames[weekday]!.slice(0, 3);
      else out += dayToken.length === 2 ? pad2(day) : String(day);
      i += dayToken.length;
      continue;
    }
    const hourToken = run(/^h{1,2}/i);
    if (hourToken) {
      out += hourToken.length === 2 ? pad2(hh) : String(hh);
      i += hourToken.length;
      continue;
    }
    const secondToken = run(/^s{1,2}/i);
    if (secondToken) {
      out += secondToken.length === 2 ? pad2(ss) : String(ss);
      i += secondToken.length;
      continue;
    }
    const literal = pattern[i]!;
    if (literal === "\\" && i + 1 < pattern.length) {
      out += pattern[i + 1]!;
      i += 2;
      continue;
    }
    out += literal;
    i += 1;
  }
  return out;
}

function defaultFormatForStyle(style: XlsxStyleDef | undefined): string {
  if (!style) return "";
  if (style.numFmt) return style.numFmt;
  const id = style.numFmtId;
  if (id === undefined) return "";
  return BUILTIN_DATE_FORMATS[id] ?? BUILTIN_NUMBER_FORMATS[id] ?? "";
}

/**
 * 把单元格值格式化为 Canvas/打印预览文本。
 *
 * - 文本值命中第 4 段（`text`）时按 `@` 占位套用前后字面量；
 * - 数值按条件段优先、其次符号分段选择格式段，负数段自动取绝对值；
 * - 日期/时长与数值共用同一条件段选择逻辑。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-274
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CellAndStyleAndColumnWidth | out=CanvasCellText | does_not=own_decision
 */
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

  const fmt = defaultFormatForStyle(style);
  const rawSections = splitFormatSections(fmt);

  if (cell.value.kind === "text") {
    const text = cell.value.value;
    if (rawSections.length >= 4) {
      const textSection = parseTextSection(rawSections[3]!);
      if (textSection.hasPlaceholder) {
        return { text: `${textSection.prefix}${text}${textSection.suffix}` };
      }
    }
    return { text };
  }
  if (cell.value.kind === "bool") {
    return { text: cell.value.value ? "TRUE" : "FALSE" };
  }

  const num = cell.value.value;
  if (!Number.isFinite(num)) return { text: String(num), isNumeric: true };

  // 无格式 = General
  if (rawSections.length === 0 || (/^\s*general\s*$/i.test(fmt) && rawSections.length === 1)) {
    return { text: formatGeneral(num), isNumeric: true };
  }

  const sections = rawSections.map(parseSection);
  const hasConditions = sections.some((section) => section.condition !== undefined);

  // 段选择：条件段优先（按书写顺序首个命中者胜出，未命中回退首个无条件段）；
  // 无条件段按 Excel 语义 `正;[负];[零];[文本]` 依符号选择。
  let chosenIndex = 0;
  if (hasConditions) {
    const hit = sections.findIndex(
      (section) => section.condition !== undefined && condMatches(section.condition, num),
    );
    if (hit >= 0) {
      chosenIndex = hit;
    } else {
      const fallback = sections.findIndex((section) => section.condition === undefined);
      chosenIndex = fallback >= 0 ? fallback : sections.length - 1;
    }
  } else if (num < 0 && sections.length >= 2) {
    chosenIndex = 1;
  } else if (num === 0 && sections.length >= 3) {
    chosenIndex = 2;
  }
  const chosen: FormatSection = sections[chosenIndex] ?? sections[0]!;

  // 负数段自带符号表达（`-` 或括号），数值取绝对值；单段格式则由渲染层补 `-`。
  const stripSign = hasConditions || chosenIndex === 1;

  let text: string;
  if (chosen.isDate) {
    text = formatDateSection(chosen, num, date1904);
  } else if (chosen.numberPattern === "General") {
    text = `${chosen.prefix}${formatGeneral(num)}${chosen.suffix}`;
  } else {
    text = formatNumberSection(chosen, num, stripSign);
  }

  return {
    text,
    overrideColor: chosen.color,
    isNumeric: true,
  };
}

/** General 数字：整数原样，小数按 12 位有效数字消除 IEEE-754 尾差。 */
function formatGeneral(num: number): string {
  if (Number.isInteger(num)) return String(num);
  const rounded = Number(num.toPrecision(12));
  if (Math.abs(rounded) >= 1e11 || (Math.abs(rounded) > 0 && Math.abs(rounded) < 1e-9)) {
    return rounded.toExponential().replace("e", "E").replace(/E([+-])(\d)$/, "E$10$2");
  }
  return String(rounded);
}
