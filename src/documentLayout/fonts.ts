import { resolveMetricCompatibleFontStack } from "./cjkTypography";

const WEIGHT_SUFFIX_RE =
  /[\s\-_]+(ExtraLight|UltraLight|Thin|Light|DemiLight|Normal|Regular|Book|Roman|Medium|SemiBold|DemiBold|Bold|ExtraBold|UltraBold|Heavy|Black|W[1-9])(?:\s+Italic)?$/i;

function inferWeightFromSuffix(token: string): number | undefined {
  const lower = token.toLowerCase();
  if (
    lower.includes("thin") ||
    lower.includes("extralight") ||
    lower.includes("ultralight") ||
    lower === "w1" ||
    lower === "w2"
  ) {
    return 200;
  }
  if (
    lower.includes("light") ||
    lower.includes("demilight") ||
    lower === "w3"
  ) {
    return 300;
  }
  if (
    lower.includes("regular") ||
    lower.includes("normal") ||
    lower.includes("book") ||
    lower.includes("roman") ||
    lower === "w4"
  ) {
    return 400;
  }
  if (lower.includes("medium") || lower === "w5") {
    return 500;
  }
  if (
    lower.includes("semibold") ||
    lower.includes("demibold") ||
    lower === "w6"
  ) {
    return 600;
  }
  if (
    lower.includes("extrabold") ||
    lower.includes("ultrabold") ||
    lower === "w8"
  ) {
    return 800;
  }
  if (lower.includes("bold") || lower === "w7") {
    return 700;
  }
  if (lower.includes("heavy") || lower.includes("black") || lower === "w9") {
    return 900;
  }
  return undefined;
}

const FONT_ALIAS_MAP: Array<{
  match: (name: string) => boolean;
  stack: string[];
}> = [
  {
    match: (n) => n === "等线" || n === "dengxian" || n.startsWith("等线 "),
    stack: [
      "DengXian",
      "等线",
      "PingFang SC",
      "Hiragino Sans GB",
      "Heiti SC",
      "Microsoft YaHei",
      "sans-serif",
    ],
  },
  {
    match: (n) =>
      n.includes("思源黑体") ||
      n.includes("source han sans") ||
      n.includes("noto sans cjk") ||
      n.includes("noto sans sc"),
    stack: [
      "Source Han Sans SC",
      "Source Han Sans CN",
      "Noto Sans CJK SC",
      "PingFang SC",
      "Hiragino Sans GB",
      "Microsoft YaHei",
      "sans-serif",
    ],
  },
  {
    match: (n) =>
      n.includes("思源宋体") ||
      n.includes("source han serif") ||
      n.includes("noto serif cjk") ||
      n.includes("noto serif sc"),
    stack: [
      "Source Han Serif SC",
      "Source Han Serif CN",
      "Noto Serif CJK SC",
      "Songti SC",
      "STSong",
      "SimSun",
      "serif",
    ],
  },
  {
    match: (n) => n.includes("阿里巴巴普惠体") || n.includes("alibaba puhuiti"),
    stack: [
      "Alibaba PuHuiTi",
      "Alibaba PuHuiTi 2.0",
      "PingFang SC",
      "Hiragino Sans GB",
      "Microsoft YaHei",
      "sans-serif",
    ],
  },
  {
    match: (n) =>
      n === "微软雅黑" || n === "microsoft yahei" || n.startsWith("微软雅黑"),
    stack: [
      "Microsoft YaHei",
      "微软雅黑",
      "PingFang SC",
      "Hiragino Sans GB",
      "Heiti SC",
      "sans-serif",
    ],
  },
  {
    match: (n) =>
      n === "黑体" || n === "simhei" || n === "华文黑体" || n === "stheiti",
    stack: ["Heiti SC", "STHeiti", "SimHei", "PingFang SC", "sans-serif"],
  },
  {
    match: (n) =>
      n.includes("小标宋") || n === "华文中宋" || n === "stzhongsong",
    stack: [
      "FZXiaoBiaoSong-B05S",
      "方正小标宋简体",
      "STZhongsong",
      "华文中宋",
      "Songti SC",
      "STSong",
      "SimSun",
      "serif",
    ],
  },
  {
    match: (n) =>
      n === "华文新魏" ||
      n === "stxinwei" ||
      n.includes("新魏") ||
      n.includes("魏碑"),
    stack: [
      "STXinwei",
      "华文新魏",
      "Weibei SC",
      "魏碑-简",
      "Kaiti SC",
      "STKaiti",
      "Songti SC",
      "serif",
    ],
  },
  {
    match: (n) => n.includes("行楷") || n === "stxingkai",
    stack: [
      "STXingkai",
      "华文行楷",
      "Xingkai SC",
      "行楷-简",
      "Kaiti SC",
      "STKaiti",
      "serif",
    ],
  },
  {
    match: (n) =>
      n === "仿宋" ||
      n === "仿宋_gb2312" ||
      n === "fangsong" ||
      n === "fangsong_gb2312" ||
      n === "华文仿宋" ||
      n === "stfangsong",
    stack: [
      "STFangsong",
      "FangSong",
      "仿宋",
      "仿宋_GB2312",
      "Songti SC",
      "STSong",
      "serif",
    ],
  },
  {
    match: (n) =>
      n.includes("楷体") ||
      n === "kaiti" ||
      n === "kaiti_gb2312" ||
      n === "stkaiti" ||
      n.includes("kaiti"),
    stack: ["STKaiti", "Kaiti SC", "楷体-简", "KaiTi", "楷体", "serif"],
  },
  {
    match: (n) =>
      n === "宋体" ||
      n === "simsun" ||
      n === "nsimsun" ||
      n === "新宋体" ||
      n === "华文宋体" ||
      n === "stsong",
    stack: ["Songti SC", "STSong", "SimSun", "宋体", "serif"],
  },
];

function quoteFontFamily(name: string): string {
  const trimmed = name.trim().replace(/^['"]+|['"]+$/g, "");
  if (!trimmed) return "";
  if (
    trimmed === "serif" ||
    trimmed === "sans-serif" ||
    trimmed === "monospace" ||
    trimmed === "cursive" ||
    trimmed === "fantasy" ||
    trimmed === "system-ui"
  ) {
    return trimmed;
  }
  return `"${trimmed}"`;
}

/**
 * 解析 DOCX 字体名（支持字重后缀剥离、w:fontTable altName 替代及 macOS/Windows 中文字体族映射）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-045
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawFontNameAndFallback | out=FontStackCss | does_not=own_decision
 */
export function resolveDocxFontStack(
  rawFont: string | undefined,
  fallbackEastAsia?: string,
  fontSubstitutions?: Map<string, string>,
  embeddedFontAliases?: Map<string, string>,
): { fontFamily: string; fontWeight?: number } {
  const candidates = [rawFont, fallbackEastAsia]
    .filter((f): f is string => Boolean(f && f.trim()))
    .map((name) => embeddedFontAliases?.get(name.toLowerCase()) ?? name);
  if (candidates.length === 0) {
    return {
      fontFamily: '"Songti SC", "STSong", "SimSun", "PingFang SC", serif',
    };
  }

  let inferredWeight: number | undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (f: string) => {
    const q = quoteFontFamily(f);
    if (!q || seen.has(q.toLowerCase())) return;
    seen.add(q.toLowerCase());
    out.push(q);
  };

  const expandOne = (input: string) => {
    const cleaned = input.trim().replace(/^['"]+|['"]+$/g, "");
    if (!cleaned) return;
    push(cleaned);

    const suffixMatch = WEIGHT_SUFFIX_RE.exec(cleaned);
    let baseName = cleaned;
    if (suffixMatch) {
      if (inferredWeight === undefined) {
        inferredWeight = inferWeightFromSuffix(suffixMatch[1]);
      }
      baseName = cleaned.slice(0, suffixMatch.index).trim();
      if (baseName) push(baseName);
    }

    const alt =
      fontSubstitutions?.get(cleaned.toLowerCase()) ??
      fontSubstitutions?.get(baseName.toLowerCase());
    if (alt && alt.toLowerCase() !== cleaned.toLowerCase()) {
      push(alt);
    }

    const lowerBase = baseName.toLowerCase();
    const lowerFull = cleaned.toLowerCase();
    for (const rule of FONT_ALIAS_MAP) {
      if (rule.match(lowerBase) || rule.match(lowerFull)) {
        for (const candidate of rule.stack) {
          push(candidate);
        }
        return;
      }
    }

    // 兜底接入 DOCX 2.0 跨平台度量兼容字体栈（如 Calibri → Carlito, Cambria → Caladea）
    const metricStack = resolveMetricCompatibleFontStack(baseName);
    for (const token of metricStack.split(",")) {
      const f = token.trim().replace(/^['"]+|['"]+$/g, "");
      if (f) push(f);
    }
  };

  for (const c of candidates) {
    expandOne(c);
  }

  const last = out[out.length - 1];
  if (last !== "serif" && last !== "sans-serif" && last !== "monospace") {
    push("PingFang SC");
    push("Hiragino Sans GB");
    push("Microsoft YaHei");
    push("sans-serif");
  }

  return {
    fontFamily: out.join(", "),
    fontWeight: inferredWeight,
  };
}

/** The same unscaled line-height recipe is used by both adapters. */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-044
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LineRuleAndSpacing | out=LineHeightPx | does_not=own_decision
 */
export function docxLineHeight(
  rule: string | undefined,
  rawTwips: number | null | undefined,
  spacing: number | undefined,
  sizePt: number,
): string | number {
  if (rule === "exact" && rawTwips) return `${rawTwips / 15}px`;
  if (rule === "atLeast" && rawTwips)
    return `${Math.max(rawTwips / 15, ((sizePt * 4) / 3) * (spacing ?? 1.15))}px`;
  return spacing ?? 1.15;
}
