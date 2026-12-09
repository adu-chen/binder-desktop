/**
 * 度量兼容字体回落映射与中文全角标点挤压纯逻辑（DOCX 2.0 Phase 4a）。
 * 减少 macOS/Linux 无 Microsoft 商业字体时与 Word 的折行/换页漂移。
 */

const METRIC_COMPATIBLE_MAP: Readonly<Record<string, readonly string[]>> = {
  calibri: ["Carlito", "PingFang SC", "Helvetica Neue", "Arial", "sans-serif"],
  cambria: ["Caladea", "Songti SC", "Georgia", "serif"],
  "times new roman": ["Liberation Serif", "Times", "Songti SC", "serif"],
  arial: ["Liberation Sans", "Helvetica Neue", "PingFang SC", "sans-serif"],
  "courier new": ["Liberation Mono", "Menlo", "Consolas", "monospace"],
  dengxian: ["DengXian", "等线", "PingFang SC", "Noto Sans CJK SC", "sans-serif"],
  "等线": ["DengXian", "等线", "PingFang SC", "Noto Sans CJK SC", "sans-serif"],
  simsun: ["SimSun", "宋体", "Songti SC", "Noto Serif CJK SC", "serif"],
  "宋体": ["SimSun", "宋体", "Songti SC", "Noto Serif CJK SC", "serif"],
  simhei: ["SimHei", "黑体", "Heiti SC", "PingFang SC", "sans-serif"],
  "黑体": ["SimHei", "黑体", "Heiti SC", "PingFang SC", "sans-serif"],
  fangsong: ["FangSong", "仿宋", "STFangsong", "Songti SC", "serif"],
  "仿宋": ["FangSong", "仿宋", "STFangsong", "Songti SC", "serif"],
  kaiti: ["KaiTi", "楷体", "Kaiti SC", "STKaiti", "serif"],
  "楷体": ["KaiTi", "楷体", "Kaiti SC", "STKaiti", "serif"],
  "microsoft yahei": ["Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", "sans-serif"],
  "微软雅黑": ["Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", "sans-serif"],
};

function quoteFont(name: string): string {
  return /^[A-Za-z0-9-]+$/.test(name) ? name : `'${name.replace(/'/g, "\\'")}'`;
}

/**
 * 将 Word 字体名解析为跨平台度量兼容 CSS font-family 回落栈。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-046
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FontName | out=MetricCompatibleFontStack | does_not=own_decision
 */
export function resolveMetricCompatibleFontStack(fontName: string | null | undefined): string {
  const cleaned = (fontName ?? "").replace(/^['"]|['"]$/g, "").trim();
  if (!cleaned) return "'PingFang SC', 'Helvetica Neue', Arial, sans-serif";
  const mapped = METRIC_COMPATIBLE_MAP[cleaned.toLowerCase()];
  if (mapped) {
    const chain = [cleaned, ...mapped.filter((f) => f.toLowerCase() !== cleaned.toLowerCase())];
    return chain.map((f) => (f === "sans-serif" || f === "serif" || f === "monospace" ? f : quoteFont(f))).join(", ");
  }
  return `${quoteFont(cleaned)}, 'PingFang SC', 'Helvetica Neue', sans-serif`;
}

const CJK_OPEN_PUNCT = new Set(["（", "《", "【", "「", "『", "“", "‘", "〈"]);
const CJK_CLOSE_PUNCT = new Set(["）", "》", "】", "」", "』", "”", "’", "〉"]);
const CJK_END_PUNCT = new Set(["，", "。", "、", "；", "：", "！", "？"]);

export interface CjkPunctuationCompression {
  /** 需要收紧右半边空白的字符索引 */
  index: number;
  char: string;
  /** 建议收紧比例（em），默认 0.5 */
  shrinkEm: number;
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-107
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=paragraphPlainTextString | out=cjkAdjacentPunctuationCompressionOffsets | does_not=mutate_document_text_or_dom
 */
export function findCjkPunctuationCompressions(text: string): CjkPunctuationCompression[] {
  if (!text || text.length < 2) return [];
  const out: CjkPunctuationCompression[] = [];
  for (let i = 0; i < text.length - 1; i += 1) {
    const curr = text[i];
    const next = text[i + 1];
    // 1. 闭括号/闭引号 + 顿号/逗号/句号/冒号/分号/闭括号：压缩前一个标点右侧半角空隙
    if (CJK_CLOSE_PUNCT.has(curr) && (CJK_END_PUNCT.has(next) || CJK_CLOSE_PUNCT.has(next))) {
      out.push({ index: i, char: curr, shrinkEm: 0.5 });
      continue;
    }
    // 2. 逗号/句号/冒号 + 开括号/开引号：压缩前一个标点右侧半角空隙
    if (CJK_END_PUNCT.has(curr) && CJK_OPEN_PUNCT.has(next)) {
      out.push({ index: i, char: curr, shrinkEm: 0.5 });
      continue;
    }
    // 3. 连续两个开括号/开引号（如 （“）：压缩前一个开标点左侧/间距
    if (CJK_OPEN_PUNCT.has(curr) && CJK_OPEN_PUNCT.has(next)) {
      out.push({ index: i, char: curr, shrinkEm: 0.5 });
    }
  }
  return out;
}
