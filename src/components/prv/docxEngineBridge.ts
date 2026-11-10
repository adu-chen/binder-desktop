import { mediaSrc } from "../../services/prvService";
import { isNativeDocxPreview } from "../../services/docService";
import {
  parseDocx,
  readSections,
  readPageColor,
  computeListMarkerInfos,
  decodeSymbolText,
  ommlToLatex,
  PAGE_MARK,
  TOTAL_PAGES_MARK,
  type ParsedDoc,
  type Block,
  type Run,
  type ParaFormat,
  type StyleInfo,
  type StyleDisplay,
  type TableStyleDisplay,
  type SectionInfo,
  type ListMarkerInfo,
  type EmbeddedFont,
} from "../../../packages/genoffice/docx-engine/src/index";

/**
 * PRV-VIEW · BR-PRV-DATA-001, BR-PRV-DATA-002
 * 原生 DOCX 预览桥接层：前端直接通过 `prv.media_src` 读取 `.docx` 字节流并交由
 * `genoffice/docx-engine` 在浏览器内完成 OOXML 完整解析（段落/标题/多级列表/表格/图片/文本框/
 * 图表/公式/分节/页眉页脚/水印/内嵌字体），全程零 LibreOffice 调用、零编辑态副作用。
 */

export {
  decodeSymbolText,
  ommlToLatex,
  PAGE_MARK,
  TOTAL_PAGES_MARK,
  type ParsedDoc,
  type Block,
  type Run,
  type ParaFormat,
  type StyleInfo,
  type StyleDisplay,
  type TableStyleDisplay,
  type SectionInfo,
  type ListMarkerInfo,
};

export interface DocxListMarkerInfo extends ListMarkerInfo {
  indentLeft?: number;
  hanging?: number;
  firstLine?: number;
  font?: string;
}

export interface DocxDefaultTypography {
  eastAsiaFont: string;
  asciiFont: string;
  sizePt: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  lineSpacing: number;
  lineRule?: "auto" | "atLeast" | "exact";
  lineRawTwips?: number;
  spaceBeforeTwips: number;
  spaceAfterTwips: number;
}

export const MAX_DOCX_BYTES = 32 * 1024 * 1024;

export interface DocxPreviewDocument {
  parsed: ParsedDoc;
  sections: SectionInfo[];
  listMarkers: Map<number, DocxListMarkerInfo>;
  pageColor: string | null;
  watermarkText: string | null;
  fontSubstitutions: Map<string, string>;
  defaults: DocxDefaultTypography;
  visibleBlocks: Block[];
}

/** 是否应走 PRV 原生 DOCX 只读预览（仅限非 BDocx 的原生 .docx 文件；BDocx 点击直接进 ED 编辑）。 */
export function isDocxPreviewFile(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ext === "docx" && isNativeDocxPreview(path);
}

const WEIGHT_SUFFIX_RE =
  /[\s\-_]+(ExtraLight|UltraLight|Thin|Light|DemiLight|Normal|Regular|Book|Roman|Medium|SemiBold|DemiBold|Bold|ExtraBold|UltraBold|Heavy|Black|W[1-9])(?:\s+Italic)?$/i;

function inferWeightFromSuffix(token: string): number | undefined {
  const lower = token.toLowerCase();
  if (lower.includes("thin") || lower.includes("extralight") || lower.includes("ultralight") || lower === "w1" || lower === "w2") {
    return 200;
  }
  if (lower.includes("light") || lower.includes("demilight") || lower === "w3") {
    return 300;
  }
  if (lower.includes("regular") || lower.includes("normal") || lower.includes("book") || lower.includes("roman") || lower === "w4") {
    return 400;
  }
  if (lower.includes("medium") || lower === "w5") {
    return 500;
  }
  if (lower.includes("semibold") || lower.includes("demibold") || lower === "w6") {
    return 600;
  }
  if (lower.includes("extrabold") || lower.includes("ultrabold") || lower === "w8") {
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

const FONT_ALIAS_MAP: Array<{ match: (name: string) => boolean; stack: string[] }> = [
  {
    match: (n) => n === "等线" || n === "dengxian" || n.startsWith("等线 "),
    stack: ["DengXian", "等线", "PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", "sans-serif"],
  },
  {
    match: (n) =>
      n.includes("思源黑体") ||
      n.includes("source han sans") ||
      n.includes("noto sans cjk") ||
      n.includes("noto sans sc"),
    stack: ["Source Han Sans SC", "Source Han Sans CN", "Noto Sans CJK SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "sans-serif"],
  },
  {
    match: (n) =>
      n.includes("思源宋体") ||
      n.includes("source han serif") ||
      n.includes("noto serif cjk") ||
      n.includes("noto serif sc"),
    stack: ["Source Han Serif SC", "Source Han Serif CN", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", "serif"],
  },
  {
    match: (n) => n.includes("阿里巴巴普惠体") || n.includes("alibaba puhuiti"),
    stack: ["Alibaba PuHuiTi", "Alibaba PuHuiTi 2.0", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "sans-serif"],
  },
  {
    match: (n) => n === "微软雅黑" || n === "microsoft yahei" || n.startsWith("微软雅黑"),
    stack: ["Microsoft YaHei", "微软雅黑", "PingFang SC", "Hiragino Sans GB", "Heiti SC", "sans-serif"],
  },
  {
    match: (n) => n === "黑体" || n === "simhei" || n === "华文黑体" || n === "stheiti",
    stack: ["Heiti SC", "STHeiti", "SimHei", "PingFang SC", "sans-serif"],
  },
  {
    match: (n) => n.includes("小标宋") || n === "华文中宋" || n === "stzhongsong",
    stack: ["FZXiaoBiaoSong-B05S", "方正小标宋简体", "STZhongsong", "华文中宋", "Songti SC", "STSong", "SimSun", "serif"],
  },
  {
    match: (n) => n === "华文新魏" || n === "stxinwei" || n.includes("新魏") || n.includes("魏碑"),
    stack: ["STXinwei", "华文新魏", "Weibei SC", "魏碑-简", "Kaiti SC", "STKaiti", "Songti SC", "serif"],
  },
  {
    match: (n) => n.includes("行楷") || n === "stxingkai",
    stack: ["STXingkai", "华文行楷", "Xingkai SC", "行楷-简", "Kaiti SC", "STKaiti", "serif"],
  },
  {
    match: (n) => n === "仿宋" || n === "仿宋_gb2312" || n === "fangsong" || n === "fangsong_gb2312" || n === "华文仿宋" || n === "stfangsong",
    stack: ["STFangsong", "FangSong", "仿宋", "仿宋_GB2312", "Songti SC", "STSong", "serif"],
  },
  {
    match: (n) => n.includes("楷体") || n === "kaiti" || n === "kaiti_gb2312" || n === "stkaiti" || n.includes("kaiti"),
    stack: ["STKaiti", "Kaiti SC", "楷体-简", "KaiTi", "楷体", "serif"],
  },
  {
    match: (n) => n === "宋体" || n === "simsun" || n === "nsimsun" || n === "新宋体" || n === "华文宋体" || n === "stsong",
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
export function resolveDocxFontStack(
  rawFont: string | undefined,
  fallbackEastAsia?: string,
  fontSubstitutions?: Map<string, string>,
): { fontFamily: string; fontWeight?: number } {
  const candidates = [rawFont, fallbackEastAsia].filter((f): f is string => Boolean(f && f.trim()));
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

    const alt = fontSubstitutions?.get(cleaned.toLowerCase()) ?? fontSubstitutions?.get(baseName.toLowerCase());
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

const injectedDocxFontKeys = new Set<string>();

function injectDocxEmbeddedFonts(fonts: EmbeddedFont[] | undefined): void {
  if (!fonts || fonts.length === 0 || typeof document === "undefined") return;
  for (const font of fonts) {
    const key = `${font.family}|${font.bold ? "b" : "n"}|${font.italic ? "i" : "n"}|${font.data.byteLength}`;
    if (injectedDocxFontKeys.has(key)) continue;
    injectedDocxFontKeys.add(key);
    try {
      const copy = new Uint8Array(font.data.byteLength);
      copy.set(font.data);
      const blob = new Blob([copy.buffer], { type: "font/sfnt" });
      const url = URL.createObjectURL(blob);
      const style = document.createElement("style");
      style.setAttribute("data-docx-embedded-font", font.family);
      style.textContent = `@font-face { font-family: "${font.family.replace(/"/g, '\\"')}"; src: url("${url}"); font-weight: ${
        font.bold ? "bold" : "normal"
      }; font-style: ${font.italic ? "italic" : "normal"}; font-display: swap; }`;
      document.head.appendChild(style);
    } catch {
      // 忽略异常字体的注入失败，回退至系统字体栈
    }
  }
}

function resolveDefaultTypography(parsed: ParsedDoc): DocxDefaultTypography {
  let defaultParaStyle: StyleDisplay | undefined;
  for (const style of parsed.styles.values()) {
    if (style.type === "paragraph" && (style.isDefault || style.styleId === "Normal" || style.styleId === "a")) {
      defaultParaStyle = style.display;
      if (style.isDefault) break;
    }
  }
  const docDef = parsed.docDefaults;
  const eastAsiaFont =
    defaultParaStyle?.font ??
    docDef?.eastAsiaFont ??
    parsed.themeFonts?.eastAsia ??
    defaultParaStyle?.fontAscii ??
    docDef?.asciiFont ??
    parsed.themeFonts?.minor ??
    "等线";
  const asciiFont =
    defaultParaStyle?.fontAscii ??
    docDef?.asciiFont ??
    parsed.themeFonts?.minor ??
    eastAsiaFont;
  const sizeHalfPoints = defaultParaStyle?.sizeHalfPoints ?? docDef?.sizeHalfPoints ?? 21; // Word 中文默认五号 = 10.5pt (21 half-points)
  const color =
    defaultParaStyle?.color && defaultParaStyle.color !== "auto"
      ? `#${defaultParaStyle.color}`
      : docDef?.color && docDef.color !== "auto"
        ? `#${docDef.color}`
        : "#1f2328";
  const lineRule = defaultParaStyle?.lineRule ?? docDef?.lineRule;
  const lineRawTwips = defaultParaStyle?.lineRawTwips ?? docDef?.lineRawTwips;
  const lineSpacing = defaultParaStyle?.lineSpacing ?? docDef?.lineSpacing ?? 1.15;
  const spaceBeforeTwips = defaultParaStyle?.spaceBeforeTwips ?? docDef?.spaceBeforeTwips ?? 0;
  const spaceAfterTwips = defaultParaStyle?.spaceAfterTwips ?? docDef?.spaceAfterTwips ?? 0;

  return {
    eastAsiaFont,
    asciiFont,
    sizePt: sizeHalfPoints / 2,
    color,
    bold: defaultParaStyle?.bold ?? docDef?.bold,
    italic: defaultParaStyle?.italic ?? docDef?.italic,
    lineSpacing,
    lineRule,
    lineRawTwips,
    spaceBeforeTwips,
    spaceAfterTwips,
  };
}

/**
 * 直接将 `.docx` 字节数组解析为前端只读预览文档模型（可供组件与测试直接调用）。
 */
export async function parseDocxBytesForPreview(bytes: Uint8Array): Promise<DocxPreviewDocument> {
  if (!bytes || bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("PRV_DOCX_INVALID_ZIP: 文件不是有效的 DOCX (OOXML ZIP) 归档");
  }
  if (bytes.byteLength > MAX_DOCX_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    throw new Error(`PRV_DOCX_TOO_LARGE: DOCX 文件体积过大（${mb} MB，只读预览上限 32 MB），请点击「本地打开」查看`);
  }
  const parsed = await parseDocx(bytes);
  const pageColor = readPageColor(parsed);
  const sections = readSections(parsed);
  injectDocxEmbeddedFonts(parsed.embeddedFonts);

  const listItems = parsed.blocks.map((b: Block) => {
    if (b.list) {
      return { numId: b.list.numId, ilvl: b.list.ilvl };
    }
    const styleNumPr = b.styleId ? parsed.styles.get(b.styleId)?.numPr : undefined;
    if (styleNumPr && styleNumPr !== "none") {
      return { numId: styleNumPr.numId, ilvl: styleNumPr.ilvl };
    }
    return { numId: null, ilvl: 0 };
  });
  const rawMarkers = computeListMarkerInfos(listItems, parsed.numbering);
  const listMarkers = new Map<number, DocxListMarkerInfo>();
  rawMarkers.forEach((info, idx) => {
    if (!info) return;
    const item = listItems[idx];
    const lvlDef = item?.numId ? parsed.numbering.get(item.numId)?.levels[Math.max(0, item.ilvl)] : undefined;
    listMarkers.set(idx, {
      ...info,
      indentLeft: lvlDef?.indentLeft,
      hanging: lvlDef?.hanging,
      firstLine: lvlDef?.firstLine,
      font: info.symbolFont ?? lvlDef?.font,
    });
  });

  const fontSubstitutions = new Map<string, string>();
  for (const entry of parsed.fontTable ?? []) {
    if (entry.name && entry.altName) {
      fontSubstitutions.set(entry.name.toLowerCase(), entry.altName);
    }
  }

  const defaults = resolveDefaultTypography(parsed);
  const visibleBlocks = parsed.blocks.filter((b: Block) => !b.hidden && !b.invisibleMarker);

  return {
    parsed,
    sections,
    listMarkers,
    pageColor,
    watermarkText: parsed.watermarkText ?? null,
    fontSubstitutions,
    defaults,
    visibleBlocks,
  };
}

interface CachedDocxEntry {
  doc: DocxPreviewDocument;
  signature: string;
}

/** 内存 LRU 缓存（上限 8），避免同会话反复切换标签时重复解压解析；记录 `(relPath, fileSize, mtime)` 签名。 */
class DocxPreviewCache {
  private readonly entries = new Map<string, CachedDocxEntry>();
  constructor(private readonly maxEntries = 8) {}

  get(key: string): DocxPreviewDocument | undefined {
    const hit = this.entries.get(key);
    if (hit !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit.doc;
    }
    return undefined;
  }

  getSignature(key: string): string | undefined {
    return this.entries.get(key)?.signature;
  }

  put(key: string, doc: DocxPreviewDocument, signature = ""): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { doc, signature });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(path: string): void {
    for (const key of Array.from(this.entries.keys())) {
      if (key === path || key.startsWith(`${path}#`)) {
        this.entries.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

export const docxPreviewCache = new DocxPreviewCache(8);

/** 失效指定路径（或全部）DOCX 预览缓存，供保存后重渲染使用。 */
export function invalidateDocxPreviewCache(path?: string): void {
  if (path) docxPreviewCache.delete(path);
  else docxPreviewCache.clear();
}

/**
 * 通过 `prv.media_src` 读取工作区内的 `.docx` 文件并在前端完成原生解析。
 */
export async function loadDocxForPreview(
  path: string,
  signal?: AbortSignal,
  reloadKey = 0,
): Promise<DocxPreviewDocument> {
  const cacheKey = reloadKey ? `${path}#${reloadKey}` : path;
  const cached = docxPreviewCache.get(cacheKey);
  if (cached) return cached;

  const assetUrl = await mediaSrc(path);
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const response = await fetch(assetUrl, { signal });
  if (!response.ok) {
    throw new Error(`PRV_DOCX_FETCH_FAILED: 无法读取 DOCX 资源 (${response.status})`);
  }
  const declaredLenHeader = response.headers?.get("content-length");
  const declaredLen = declaredLenHeader ? Number(declaredLenHeader) : NaN;
  if (Number.isFinite(declaredLen) && declaredLen > MAX_DOCX_BYTES) {
    const mb = (declaredLen / (1024 * 1024)).toFixed(1);
    throw new Error(`PRV_DOCX_TOO_LARGE: DOCX 文件体积过大（${mb} MB，只读预览上限 32 MB），请点击「本地打开」查看`);
  }
  const buffer = await response.arrayBuffer();
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const lastMod = response.headers?.get("last-modified") ?? "";
  const doc = await parseDocxBytesForPreview(new Uint8Array(buffer));
  docxPreviewCache.put(cacheKey, doc, `${buffer.byteLength}:${lastMod}`);
  return doc;
}
