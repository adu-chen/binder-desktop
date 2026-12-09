const WEIGHT_SUFFIX_RE =
  /\s+(Thin|ExtraLight|UltraLight|Light|DemiLight|Normal|Regular|Book|Medium|SemiBold|Semibold|DemiBold|Bold|ExtraBold|UltraBold|Heavy|Black)$/i;

const WEIGHT_BY_SUFFIX: Record<string, number> = {
  thin: 200,
  extralight: 200,
  ultralight: 200,
  light: 300,
  demilight: 350,
  normal: 400,
  regular: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  heavy: 800,
  black: 900,
};

/**
 * 跨平台（Windows Office / WPS ↔ macOS CoreText）字体族同义名与同风格降级候选链。
 * 确保：
 * 1. 带字重后缀的 OOXML typeface（如 "思源黑体 CN Regular"、"等线 Light"）能剥离后缀命中系统字体族并还原字重；
 * 2. 新魏/魏碑/楷体/宋体/仿宋等衬线与书法体在 macOS 下优先映射到 Weibei SC / Kaiti SC / STKaiti / Songti SC / STSong，
 *    不再一刀切回退为无衬线黑体（PingFang SC）。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-090
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=RawFontName | out=ExpandedFontAliases | does_not=own_decision
 */
export function expandFontAliases(rawName: string): {
  families: string[];
  inferredWeight?: number;
  isSerifLike: boolean;
} {
  const trimmed = rawName.trim().replace(/^['"]|['"]$/g, "");
  if (!trimmed) return { families: [], isSerifLike: false };

  let inferredWeight: number | undefined;
  let baseName = trimmed;
  const match = WEIGHT_SUFFIX_RE.exec(trimmed);
  if (match && match[1]) {
    const key = match[1].toLowerCase();
    inferredWeight = WEIGHT_BY_SUFFIX[key];
    baseName = trimmed.slice(0, match.index).trim();
  }

  const out: string[] = [trimmed];
  if (baseName && baseName !== trimmed) {
    out.push(baseName);
  }

  const norm = baseName.toLowerCase();
  let isSerifLike = false;

  if (norm.includes("新魏") || norm.includes("stxinwei") || norm.includes("魏碑") || norm.includes("weibei")) {
    isSerifLike = true;
    out.push(
      "华文新魏",
      "STXinwei",
      "Weibei SC",
      "魏碑-简",
      "Kaiti SC",
      "楷体-简",
      "STKaiti",
      "华文楷体",
      "Songti SC",
      "宋体-简",
      "STSong",
    );
  } else if (norm.includes("行楷") || norm.includes("xingkai")) {
    isSerifLike = true;
    out.push("华文行楷", "STXingkai", "Xingkai SC", "行楷-简", "Kaiti SC", "STKaiti", "Songti SC");
  } else if (norm.includes("楷") || norm.includes("kaiti") || norm.includes("stkaiti")) {
    isSerifLike = true;
    out.push("Kaiti SC", "楷体-简", "STKaiti", "华文楷体", "KaiTi", "楷体", "Songti SC", "STSong");
  } else if (norm.includes("仿宋") || norm.includes("fangsong")) {
    isSerifLike = true;
    out.push("Fangsong SC", "仿宋-简", "STFangsong", "华文仿宋", "FangSong", "仿宋", "Songti SC", "STSong");
  } else if (
    norm.includes("宋") ||
    norm.includes("simsun") ||
    norm.includes("nsimsun") ||
    norm.includes("stsong") ||
    norm.includes("stzhongsong") ||
    norm.includes("source han serif") ||
    norm.includes("noto serif")
  ) {
    isSerifLike = true;
    out.push(
      "Songti SC",
      "宋体-简",
      "STSong",
      "华文宋体",
      "STZhongsong",
      "SimSun",
      "宋体",
      "Source Han Serif SC",
      "Source Han Serif CN",
      "思源宋体 CN",
      "Noto Serif CJK SC",
    );
  } else if (norm.includes("等线") || norm.includes("dengxian")) {
    out.push("DengXian", "等线", "PingFang SC", "苹方-简", "Hiragino Sans GB", "STHeiti", "Microsoft YaHei");
  } else if (norm.includes("思源黑体") || norm.includes("source han sans") || norm.includes("noto sans")) {
    out.push(
      "思源黑体 CN",
      "思源黑体",
      "Source Han Sans SC",
      "Source Han Sans CN",
      "Noto Sans CJK SC",
      "Noto Sans SC",
      "PingFang SC",
      "Hiragino Sans GB",
    );
  } else if (norm.includes("普惠") || norm.includes("puhuiti")) {
    out.push(
      "Alibaba PuHuiTi",
      "Alibaba PuHuiTi 2.0",
      "阿里巴巴普惠体",
      "PingFang SC",
      "Source Han Sans SC",
      "Microsoft YaHei",
    );
  } else if (norm.includes("雅黑") || norm.includes("yahei")) {
    out.push("Microsoft YaHei", "微软雅黑", "PingFang SC", "苹方-简", "Hiragino Sans GB", "Heiti SC", "STHeiti");
  } else if (norm.includes("黑体") || norm.includes("simhei") || norm.includes("stxihei") || norm.includes("stheiti")) {
    out.push("Heiti SC", "黑体-简", "STHeiti", "华文黑体", "SimHei", "黑体", "PingFang SC");
  } else if (norm.includes("圆") || norm.includes("youyuan") || norm.includes("yuanti")) {
    out.push("Yuanti SC", "圆体-简", "YouYuan", "幼圆", "PingFang SC");
  } else if (norm.includes("impact")) {
    out.push("Impact", "Arial Black", "Avenir Next Condensed Heavy", "Heiti SC");
  } else if (norm.includes("calibri")) {
    out.push("Calibri", "Carlito", "Helvetica Neue", "Arial");
  } else if (norm.includes("cambria")) {
    isSerifLike = true;
    out.push("Cambria", "Caladea", "Georgia", "Times New Roman", "Songti SC");
  } else if (norm.includes("roboto")) {
    out.push("Roboto", "Helvetica Neue", "Arial");
  } else if (norm.includes("segoe ui")) {
    out.push("Segoe UI", "-apple-system", "SF Pro Text", "Helvetica Neue", "Arial");
  }

  return { families: out, inferredWeight, isSerifLike };
}
