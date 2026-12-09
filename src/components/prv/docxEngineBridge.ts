import { scanBody } from "../../docxEngine/scan";
import { loadDocxZip } from "../../docxEngine/zip-load";
import { parseRels, resolveMainDocumentPath } from "../../docxEngine/parse-package";
import { loadEmbeddedFonts } from "../../documentLayout/embeddedFonts";
export { resolveDocxFontStack } from "../../documentLayout/fonts";
import { previewMetadata } from "../../documentLayout/previewAdapter";
import type { DocumentLayoutMetadata } from "../../documentLayout/semantics";
import { mediaSrc } from "../../services/prvService";
import { isNativeDocxPreview } from "../../services/docService";
import { parseDocxOffThread } from "./docxParseOffThread";
import {
  type parseDocx,
  readSections,
  readPageColor,
  readWatermarkText,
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
} from "../../docxEngine/index";

/**
 * PRV-VIEW · BR-PRV-DATA-001, BR-PRV-DATA-002
 * 原生 DOCX 预览桥接层：前端直接通过 `prv.media_src` 读取 `.docx` 字节流并交由
 * `prv/docx-parser` 在浏览器内完成 OOXML 完整解析（段落/标题/多级列表/表格/图片/文本框/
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
  metadata: DocumentLayoutMetadata;
  sections: SectionInfo[];
  listMarkers: Map<number, DocxListMarkerInfo>;
  pageColor: string | null;
  fontSubstitutions: Map<string, string>;
  embeddedFontAliases: Map<string,string>;
  embeddedFontFaces: FontFace[];
  defaults: DocxDefaultTypography;
  visibleBlocks: Block[];
  editorSourceBlocks: ReadonlyMap<number, number>;
}

/** 是否应走 PRV 原生 DOCX 只读预览（仅限非 BDocx 的原生 .docx 文件；BDocx 点击直接进 ED 编辑）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-081
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=DocumentPath | out=DocxPreviewFileBoolean | does_not=own_decision
 */
export function isDocxPreviewFile(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ext === "docx" && isNativeDocxPreview(path);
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

// The Rust editor groups range markers with their adjacent source blocks. The
// preview parser instead expands SDT children, so its indexes cannot be reused.
const bodyRangeMarkers = new Set([
  "bookmarkStart", "bookmarkEnd", "proofErr", "permStart", "permEnd",
  "commentRangeStart", "commentRangeEnd", "commentReference",
  "moveFromRangeStart", "moveFromRangeEnd", "moveToRangeStart", "moveToRangeEnd",
  "customXmlInsRangeStart", "customXmlInsRangeEnd", "customXmlDelRangeStart", "customXmlDelRangeEnd",
  "customXmlMoveFromRangeStart", "customXmlMoveFromRangeEnd", "customXmlMoveToRangeStart", "customXmlMoveToRangeEnd",
]);

async function readPreviewParts(bytes: Uint8Array, parsed: Awaited<ReturnType<typeof parseDocx>>) {
  const watermarks = new Map<string, string>();
  const editorSourceBlocks = new Map<number, number>();
  const zip = await loadDocxZip(bytes);
  const main = await resolveMainDocumentPath(zip);
  if (!main) return { watermarks, editorSourceBlocks };
  const xml = await zip.file(main)?.async("string");
  if (xml) {
    const previewRanges = new Map(parsed.extras.elements.map((part, index) => [`${part.start}:${part.end}`, index]));
    let editorIndex = 0;
    const { elements } = scanBody(xml);
    elements.forEach((part, index) => {
      const name = part.name.split(":").pop()!;
      if (bodyRangeMarkers.has(name) || (name === "sectPr" && index === elements.length - 1)) return;
      const block = previewRanges.get(`${part.start}:${part.end}`);
      if (block !== undefined) editorSourceBlocks.set(editorIndex, block);
      editorIndex++;
    });
  }
  if (!Object.keys(parsed.hfParts ?? {}).length) return { watermarks, editorSourceBlocks };
  const rels = await parseRels(zip, main.replace(/([^/]+)$/, "_rels/$1.rels"));
  const folder = main.slice(0, main.lastIndexOf("/") + 1);
  await Promise.all(Object.keys(parsed.hfParts ?? {}).map(async (id) => {
    const rel = rels.get(id);
    if (!rel || rel.targetMode?.toLowerCase() === "external" || !/\/(header|footer)$/.test(rel.type)) return;
    const path = rel.target.startsWith("/") ? rel.target.slice(1) : folder + rel.target;
    const part = zip.file(path);
    if (!part) return;
    const watermark = readWatermarkText(await part.async("string"));
    if (watermark) watermarks.set(id, watermark);
  }));
  return { watermarks, editorSourceBlocks };
}

/**
 * @GOV
 * codes: BR-PRV-DATA-001-RB-PRV-PRV-VIEW-040, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-040
 * type: RB
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=rawDocxArchiveBytes | out=readOnlyDocxPreviewDocument | delegate=parseDocx | does_not=mutate_source_docx_file
 */
export async function parseDocxBytesForPreview(bytes: Uint8Array): Promise<DocxPreviewDocument> {
  if (
    bytes &&
    bytes.byteLength >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    throw new Error(
      "PRV_DOCX_ENCRYPTED_OR_LEGACY: 该 DOCX 文件已加密或为旧版二进制格式，请先在 Word 中解除密码或点击「本地打开」查看",
    );
  }
  if (!bytes || bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("PRV_DOCX_INVALID_ZIP: 文件不是有效的 DOCX (OOXML ZIP) 归档");
  }
  if (bytes.byteLength > MAX_DOCX_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(1);
    throw new Error(`PRV_DOCX_TOO_LARGE: DOCX 文件体积过大（${mb} MB，只读预览上限 32 MB），请点击「本地打开」查看`);
  }
  const parsed = await parseDocxOffThread(bytes);
  const pageColor = readPageColor(parsed);
  const sections = readSections(parsed);
  const [embedded, { watermarks, editorSourceBlocks }] = await Promise.all([
    loadEmbeddedFonts(parsed.embeddedFonts),
    readPreviewParts(bytes, parsed),
  ]);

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
    metadata: {...previewMetadata(parsed, sections, watermarks),typography:{fontFamily:defaults.eastAsiaFont,fontSizePt:defaults.sizePt,color:defaults.color,lineSpacing:defaults.lineSpacing,lineRule:defaults.lineRule??"auto",lineRawTwips:defaults.lineRawTwips,spaceBeforeTwips:defaults.spaceBeforeTwips,spaceAfterTwips:defaults.spaceAfterTwips}},
    sections,
    listMarkers,
    pageColor,
    fontSubstitutions,
    embeddedFontAliases:embedded.aliases,
    embeddedFontFaces:embedded.faces,
    defaults,
    visibleBlocks,
    editorSourceBlocks,
  };
}

interface CachedDocxEntry {
  doc: DocxPreviewDocument;
  signature: string;
  path: string;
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

  put(key: string, doc: DocxPreviewDocument, signature = "", path = key): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, { doc, signature, path });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(path: string): void {
    for (const key of Array.from(this.entries.keys())) {
      if (this.entries.get(key)?.path === path || key === path || key.startsWith(`${path}#`)) {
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
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-004
 * type:     EFFECT
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=OptionalDocumentPath | out=DocxPreviewCacheInvalidated | effect=memory | does_not=own_db_truth
 */
export function invalidateDocxPreviewCache(path?: string): void {
  if (path) docxPreviewCache.delete(path);
  else docxPreviewCache.clear();
}

/**
 * 通过 `prv.media_src` 读取工作区内的 `.docx` 文件并在前端完成原生解析。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-API-PRV-PRV-VIEW-022
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=DocumentPathAndAbortSignal | out=DocxPreviewData | does_not=own_decision
 */
export async function loadDocxForPreview(
  path: string,
  signal?: AbortSignal,
  reloadKey = 0,
  expectedBaseline?: number | string,
): Promise<DocxPreviewDocument> {
  const assetUrl = await mediaSrc(path);
  // Absolute asset identity separates workspaces. Always verify current bytes before reusing a parse.
  const cacheKey = reloadKey ? `${assetUrl}#${reloadKey}` : assetUrl;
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
  const bytes=new Uint8Array(buffer);
  if (expectedBaseline !== undefined) {
    // Match the DOC route's source identity before projecting objects into the edit session.
    let high = 0xcbf29ce4;
    let low = 0x84222325;
    for (const byte of bytes) {
      low = (low ^ byte) >>> 0;
      const product = low * 435;
      high = (high * 435 + Math.floor(product / 0x100000000) + (low << 8)) >>> 0;
      low = product >>> 0;
    }
    const baseline = ((BigInt(high) << 32n) | BigInt(low)).toString();
    if (baseline !== String(expectedBaseline)) throw new Error("DOCX_PROTECTED_SOURCE_DRIFT: 文档来源已变化");
  }
  const digest=globalThis.crypto?.subtle ? Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",bytes))).map(b=>b.toString(16).padStart(2,"0")).join("") : null;
  const signature=`${buffer.byteLength}:${lastMod}:${digest}`;
  if(digest && docxPreviewCache.getSignature(cacheKey)===signature) {
    const cached=docxPreviewCache.get(cacheKey); if(cached)return cached;
  }
  const doc = await parseDocxBytesForPreview(bytes);
  if(digest)docxPreviewCache.put(cacheKey, doc, signature, path);
  return doc;
}
