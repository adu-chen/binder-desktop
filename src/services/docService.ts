import { convertFileSrc } from "@tauri-apps/api/core";
import { callCommand as callIpcCommand } from "./ipcClient";
import { wsStore } from "../store/wsStore";

/**
 * DOC 编辑链 Service（X-SEQ-002 / A-DOC-I-P-01 §2）：docx 打开/保存经 DOC 编辑链 command。
 * 与预览链（prvService）完全分离（BR-DOC-DATA-001）：DOCX 2.0 编辑链采用前端统一 OOXML 引擎
 * （`src/docxEngine/` 零 HTML PM JSON 编解码与外科 Patch）+ Rust 后端原子落盘、`WS_SAVE_CONFLICT` 基线守卫与
 * `ooxml_validator` 硬门禁；预览链走前端原生 DocxPreview 只读分页渲染。
 */

function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  return callIpcCommand<T>(command, params, "doc");
}

export interface WatermarkStyle {
  color?: string | null;
  opacity?: number | null;
  rotation?: number | null;
  size?: "sm" | "md" | "lg" | null;
  fontFamily?: string | null;
}

export interface PageSetupMeta {
  layout?: import("../documentLayout/semantics").DocumentLayoutMetadata;
  paperSize: string;
  orientation: string;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  columns: number;
  pageColor?: string | null;
  headerText?: string | null;
  footerText?: string | null;
  showPageNumber: boolean;
  showHeaderPageNumber?: boolean;
  watermark?: string | null;
  watermarkStyle?: WatermarkStyle | null;
  titlePage?: boolean;
  evenAndOddHeaders?: boolean;
  pageNumberStart?: number | null;
  pageNumberFormat?: string;
  headerAlign?: "left" | "center" | "right";
  footerAlign?: "left" | "center" | "right";
  headerBold?: boolean;
  footerBold?: boolean;
  headerItalic?: boolean;
  footerItalic?: boolean;
  headerColorHex?: string | null;
  footerColorHex?: string | null;
  headerBorderRule?: boolean;
  footerBorderRule?: boolean;
  headerDistanceMm?: number;
  footerDistanceMm?: number;
  headerParagraphs?: import("../documentLayout/semantics").PageObjectParagraph[] | null;
  footerParagraphs?: import("../documentLayout/semantics").PageObjectParagraph[] | null;
  /** 独立声明式页码规则层（与页眉/页脚正文内容彻底解耦，支持奇偶页镜像、首页跳过与独立字体样式）。 */
  pageNumberRule?: import("../documentLayout/semantics").PageNumberRule | null;
}

export interface DocxDraftResult {
  relPath: string;
  alreadyExisted: boolean;
}

export interface DocxEditModel {
  /** 可编辑 HTML（含内联样式/data-custom-style，供 TipTap setContent(html)）。 */
  html: string;
  /** 加载基线（docx 字节内容哈希），保存时回传供外部变更冲突保护（SM-WS-01）。 */
  baseline: number | string;
  /** 与当前 HTML 同次转换得出的样式检测/风险报告。 */
  styleReport: DocxStyleReport;
  /** 从 OOXML `<w:sectPr>` / 页眉 / 页脚 / 水印解析出的文档级页面设置。 */
  pageSetup?: PageSetupMeta | null;
  /** 可选结构化投影（BDOCX-STRUCTURED-EDIT-PROTOCOL-01）。仅显式请求时存在，尚不参与装载。 */
  projection?: DocProjection | null;
}

/** 结构化投影的行内片段。`marks` 的键与编辑器 mark 属性同名。 */
export interface DocProjectionRun {
  kind: "text" | "lineBreak" | "pageBreak" | "math" | "image";
  text?: string;
  marks?: Record<string, string | boolean>;
  latex?: string;
  display?: boolean;
  src?: string;
  alt?: string;
  width?: string;
  height?: string;
}

/** 结构化投影的表格单元格：嵌套块沿用同一投影结构。 */
export interface DocProjectionTableCell {
  isHeader: boolean;
  colspan: number;
  rowspan: number;
  shading?: string;
  blocks: DocProjectionBlock[];
}

export interface DocProjectionTableRow {
  repeatHeader?: boolean;
  cells: DocProjectionTableCell[];
}

/** 封面的一行：字段绑定 + 行标签/样式/文本。 */
export interface DocProjectionCoverLine {
  field?: string;
  editable: boolean;
  tag: string;
  style: string;
  text: string;
  /** 行内内容（Binder 生成的封面可带 marks）。 */
  runs?: DocProjectionRun[];
}

/** 受保护对象的版面片段：`kind=text` 为可编辑槽，`kind=locked` 为修订/锁定内容。 */
export interface DocProjectionProtectedRun {
  kind: "text" | "locked";
  slot?: number;
  text: string;
  style: string;
  locked?: string;
  revisionId?: string;
}

export interface DocProjectionProtectedLine {
  align?: string;
  runs: DocProjectionProtectedRun[];
}

export interface DocProjectionProtectedLayout {
  boxStyle: string;
  lines: DocProjectionProtectedLine[];
}

/**
 * BDocx 结构化投影的块（版本 1）。`style` 与 `BlockIdExtension` 全局属性同名，值为 CSS 字符串；
 * `blockId` 是打开链注入的会话内锚，跨打开不稳定；`docxIndex` 是 OOXML 正文来源索引。
 */
export interface DocProjectionBlock {
  blockId?: string;
  docxIndex?: number;
  kind:
    | "paragraph"
    | "heading"
    | "blockquote"
    | "callout"
    | "listItem"
    | "table"
    | "coverPage"
    | "toc"
    | "protected"
    | "protectedText"
    | "columnChart"
    | "shape";
  protected: boolean;
  headingLevel?: number;
  list?: { kind: "bullet" | "ordered"; level: number; type?: string; start?: number; group?: string };
  callout?: { borderColor?: string; bgColor?: string; borderStyles?: string };
  style?: Record<string, string | boolean>;
  runs?: DocProjectionRun[];
  table?: { colWidthsPx: Array<number | null>; rows: DocProjectionTableRow[] };
  cover?: {
    title: string;
    subtitle: string;
    author: string;
    date: string;
    pageBreak?: boolean;
    /** true = Binder 生成；false = Office 导入。 */
    owned?: boolean;
    lines?: DocProjectionCoverLine[];
  };
  toc?: { title: string; maxLevel: number; entries: Array<Record<string, unknown>>; refreshable?: boolean };
  layoutSection?: string;
  layoutSectionEnd?: boolean;
  /** 结构化形状（ED-X-R-07）。 */
  columns?: { label: string; value: string }[];
  shape?: {
    preset: string;
    anchor: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
    fillColor?: string;
    strokeColor?: string;
    strokeWidthPx?: number;
    text: string;
    shapeId?: string;
    flipH?: boolean;
    flipV?: boolean;
  };
  protectedKind?: string;
  /** opaque 受保护对象的只读降级文本。 */
  protectedFallback?: string;
  protectedLayout?: DocProjectionProtectedLayout;
  revisionModel?: boolean;
}

export interface DocProjection {
  schemaVersion: number;
  blockCount: number;
  blocks: DocProjectionBlock[];
}

export interface DocxStyleReport {
  detected_features: string[];
  verified: string[];
  required_pending: string[];
  best_effort: string[];
  template_inherited: string[];
  unsupported: string[];
  notices: string[];
  color_recovery: {
    detected_colored_runs: number;
    restored_runs: number;
    unrecovered_runs: number;
  };
  cell_shading_recovery: {
    detected_shaded_cells: number;
    restored_cells: number;
    unrecovered_cells: number;
  };
  image_recovery: {
    detected_images: number;
    restored_images: number;
    unrecovered_images: number;
    detected_resources: number;
    restored_resources: number;
    detected_sized_images: number;
    restored_sized_images: number;
    unrecovered_sized_images: number;
    missing_resources: string[];
  };
}

const MEDIA_REF_ATTRIBUTE = "data-binder-media-src";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tagAttribute(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\s${escapeRegExp(name)}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return match?.[2] ?? null;
}

function setTagAttribute(tag: string, name: string, value: string): string {
  const pattern = new RegExp(`(\\s${escapeRegExp(name)}\\s*=\\s*)(["'])(.*?)\\2`, "i");
  if (pattern.test(tag)) {
    return tag.replace(pattern, (_match, prefix: string, quote: string) => `${prefix}${quote}${value}${quote}`);
  }
  const close = tag.lastIndexOf(">");
  if (close < 0) return tag;
  const before = tag.slice(0, close);
  const insertAt = before.trimEnd().endsWith("/") ? before.lastIndexOf("/") : close;
  return `${tag.slice(0, insertAt)} ${name}="${value}"${tag.slice(insertAt)}`;
}

function stableRelativeMediaRef(src: string): string | null {
  const normalized = src.trim().replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized.startsWith("//") ||
    /^(https?:|data:|asset:|blob:|file:)/i.test(normalized)
  ) {
    return null;
  }
  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === ".." || part.includes(":"))) return null;
  return parts.filter((part) => part !== ".").join("/");
}

/// 图文呈现守则（BR-ED-DATA-003）：docx 编辑链 extract-media 把图片解到后端工作目录，HTML 内为相对
/// `media/…` 路径，webview 无法直接解析。将相对 <img src> 改写为 asset 协议 URL（convertFileSrc）供只读
/// 呈现——媒体文件由后端逐文件授权入 asset scope（X-FORBID-004 守界后端把关），前端只改呈现地址、
/// 不写入媒体文件、不改文档正文模型。绝对/内联(data:)/已处理(asset:/blob:) 的 src 原样保留。
/** 将编辑链 HTML 的相对媒体路径改写为 asset URL；mediaBase 为后端 extract-media 目录绝对路径。
 *  converter 依赖注入（默认 convertFileSrc），便于单测不依赖 tauri 运行时。
 *  审计修复（2026-07-26 · D12）：同时构建 assetUrl→相对路径映射表，供保存时反向映射。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-054
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SavedHtmlAndMediaBase | out=MediaSrcRewrittenHtml | does_not=own_decision
 */
export function rewriteMediaSrc(
  html: string,
  mediaBase: string,
  converter: (path: string) => string = convertFileSrc,
): string {
  const base = mediaBase.replace(/[/\\]+$/, "");
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tagAttribute(tag, "src");
    if (!src) return tag;
    const declared = tagAttribute(tag, MEDIA_REF_ATTRIBUTE);
    const relative = stableRelativeMediaRef(declared ?? src);
    if (!relative) return tag;
    const abs = `${base}/${relative}`;
    const assetUrl = converter(abs);
    assetUrlToRelative.set(assetUrl, relative);
    return setTagAttribute(
      setTagAttribute(tag, MEDIA_REF_ATTRIBUTE, relative),
      "src",
      assetUrl,
    );
  });
}

/** assetUrl → 相对路径（供保存时反向映射回原始 src）。
 *  保存 DOCX 前将 asset:// 还原为相对路径，纯 Rust 原生 OOXML 保存链据此打包媒体文件。 */
const assetUrlToRelative = new Map<string, string>();
const mediaBaseByRelPath = new Map<string, {
  mediaBase: string;
  baseline: string;
}>();

function baselineKey(baseline: number | string | null): string {
  return baseline === null ? "" : String(baseline);
}

function registerDocumentMediaBase(
  relPath: string,
  mediaBase: string,
  baseline: number | string | null,
): void {
  mediaBaseByRelPath.set(relPath, {
    mediaBase,
    baseline: baselineKey(baseline),
  });
}

/** 把后端已授权的 baseline 媒体引用投影为当前 WebView 显示 URL；稳定相对引用仍由
 * data-binder-media-src 持有，asset URL 不进入持久化真值。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-536
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=MediaBaseAndRef | out=MediaDisplaySrc | does_not=own_decision
 */
export function projectMediaDisplaySrc(
  mediaBase: string,
  mediaRef: string,
  converter: (path: string) => string = convertFileSrc,
): string | null {
  const relative = stableRelativeMediaRef(mediaRef);
  if (!relative) return null;
  const base = mediaBase.replace(/[/\\]+$/, "");
  if (!base) return null;
  const assetUrl = converter(`${base}/${relative}`);
  assetUrlToRelative.set(assetUrl, relative);
  return assetUrl;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-026
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * term_ref: TERM-ED-008
 * boundary: in=DocumentRelativePathAndStableMediaRef | out=AuthorizedWebViewDisplayUrl(localAbsoluteCachePathExcludedFromModelProjection)
 */
/** 当前进程内按已打开 BDocx 记录后端授权的 baseline 媒体目录。模型只看到稳定 mediaRef；
 * 本地绝对缓存路径不进入工具结果或模型上下文。 */
export function projectDocumentMediaDisplaySrc(
  relPath: string,
  mediaRef: string,
): string | null {
  const media = mediaBaseByRelPath.get(relPath);
  return media ? projectMediaDisplaySrc(media.mediaBase, mediaRef) : null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-026
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * term_ref: TERM-ED-008
 * boundary: in=ActiveBDocxLogicalStateAndBaseline | out=DocumentMediaDisplayBaseReady(idempotentBackendAuthorization) | effect=IPC-doc.restore_edit_media | does_not=expose_local_absolute_media_path_to_model_projection
 */
/** 活动 BDocx 从持久会话恢复且尚无图片时，既有恢复流程可能尚未登记媒体目录。首次
 * ImageOperation 插入前以当前 LogicalState/baseline 幂等建立本地显示映射。 */
export async function ensureDocumentMediaDisplayBase(
  relPath: string,
  currentHtml: string,
  baseline: number | string | null,
): Promise<void> {
  const media = mediaBaseByRelPath.get(relPath);
  if (media?.baseline === baselineKey(baseline)) return;
  await restoreDocxEditMedia(relPath, currentHtml, baseline);
}

export interface ImportedProjectImage {
  assetId: string;
  sourcePath: string;
  sourceHash: string;
  mediaType: "image/png" | "image/jpeg";
  byteSize: number;
  mediaRef: string;
  displaySrc: string;
}

interface ImportedProjectImageResponse {
  assetId: string;
  sourcePath: string;
  sourceHash: string;
  mediaType: "image/png" | "image/jpeg";
  byteSize: number;
  mediaRef: string;
  mediaBase: string;
  baseline: number | string;
}

function importedProjectImageFromResponse(
  relPath: string,
  res: ImportedProjectImageResponse,
): ImportedProjectImage {
  registerDocumentMediaBase(relPath, res.mediaBase, res.baseline);
  const displaySrc = projectMediaDisplaySrc(res.mediaBase, res.mediaRef);
  if (!displaySrc) {
    throw {
      code: "DOC_IMAGE_MEDIA_DISPLAY_FAILED",
      message: "导入图片已物化，但无法生成 WebView 显示地址",
      retriable: true,
      reauth_required: false,
    };
  }
  return {
    assetId: res.assetId,
    sourcePath: res.sourcePath,
    sourceHash: res.sourceHash,
    mediaType: res.mediaType,
    byteSize: res.byteSize,
    mediaRef: res.mediaRef,
    displaySrc,
  };
}

/**
 * 将 Binder 项目文件树给出的 workspace 相对 PNG/JPEG 纳入受控图片根，并物化到当前 BDocx
 * baseline。Finder 文件由 DOM File 读取字节后走 importProjectImageData；两者都只把稳定相对身份
 * 写入 LogicalState。
 */
/**
 * @GOV
 * codes:    BR-DOC-DATA-005-API-DOC-DOC-CONVERT-017
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-005
 * boundary: in=RelPathAndSourcePath | out=ImportedMediaRef | does_not=own_db_truth
 */
export async function importProjectImage(
  relPath: string,
  sourcePath: string,
  baseline: number | string | null,
): Promise<ImportedProjectImage> {
  const res = await callCommand<ImportedProjectImageResponse>(
    "doc.import_project_image",
    { relPath, sourcePath, baseline },
  );
  return importedProjectImageFromResponse(relPath, res);
}

/** 将剪贴板提供的 PNG/JPEG data URL 纳入同一受控项目资产链；原始剪贴板数据不进入 LogicalState。 */
/**
 * @GOV
 * codes:    BR-DOC-DATA-005-API-DOC-DOC-CONVERT-018
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-005
 * boundary: in=RelPathAndSourceData | out=ImportedMediaRef | does_not=own_db_truth
 */
export async function importProjectImageData(
  relPath: string,
  sourceName: string,
  sourceDataUrl: string,
  baseline: number | string | null,
): Promise<ImportedProjectImage> {
  const res = await callCommand<ImportedProjectImageResponse>(
    "doc.import_project_image",
    { relPath, sourceName, sourceDataUrl, baseline },
  );
  return importedProjectImageFromResponse(relPath, res);
}

/** 将 HTML 中的 asset:// URL 还原为相对路径（保存前调用）。
 *  未在映射表中的 URL 保持原样（如外部图片、base64 等）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-537
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=HandleSourceHtml | out=RestoredMediaSrcHtml | does_not=own_decision
 */
export function restoreMediaSrc(html: string): string {
  let result = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const declared = tagAttribute(tag, MEDIA_REF_ATTRIBUTE);
    const relative = declared ? stableRelativeMediaRef(declared) : null;
    return relative ? setTagAttribute(tag, "src", relative) : tag;
  });
  for (const [assetUrl, relative] of assetUrlToRelative) {
    // asset URL 可能出现在双引号或单引号中
    result = result.split(`"${assetUrl}"`).join(`"${relative}"`);
    result = result.split(`'${assetUrl}'`).join(`'${relative}'`);
  }
  return result;
}

/** 持久快照不保存进程/授权相关的 asset URL。baseline 作为快照字段传给后端；后端若需兼容现有
 * 数据库 schema，只能在存储层内部编码，IPC/TipTap LogicalState 始终保持纯净 HTML。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-538
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=SnapshotHtmlAndBaseline | out=PreparedSnapshotHtml | does_not=own_decision
 */
export function prepareDocxSnapshotHtml(
  html: string,
  _baseline: number | string | null,
): string {
  return restoreMediaSrc(html);
}

/** 应用重启后按持久快照 baseline 恢复后端媒体授权，再生成本进程的显示 URL。 */
/**
 * @GOV
 * codes:    BR-DOC-DATA-005-EFFECT-DOC-DOC-CONVERT-343
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-005
 * boundary: in=RelPathAndSnapshotHtml | out=RestoredDocxMedia | effect=memory | does_not=own_db_truth
 */
export async function restoreDocxEditMedia(
  relPath: string,
  snapshotHtml: string,
  snapshotBaseline: number | string | null = null,
): Promise<{ html: string; baseline: number | string | null; pageSetup?: PageSetupMeta | null }> {
  const canonical = restoreMediaSrc(snapshotHtml);
  const res = await callCommand<{ baseline: number | string; media_base: string; page_setup?: PageSetupMeta | null }>(
    "doc.restore_edit_media",
    { relPath, html: canonical, baseline: snapshotBaseline },
  );
  registerDocumentMediaBase(relPath, res.media_base, res.baseline);
  return {
    html: rewriteMediaSrc(canonical, res.media_base),
    pageSetup: res.page_setup,
    baseline: res.baseline,
  };
}

/** 把生成的图片字节写入编辑媒体目录，返回可直接插入的相对 src（函数图/视觉图示插入用）。 */
/**
 * @GOV
 * codes:    BR-DOC-DATA-005-EFFECT-DOC-DOC-CONVERT-344
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-005
 * boundary: in=RelPathAndMediaBytes | out=WrittenMediaRef | effect=memory | does_not=own_db_truth
 */
export async function writeEditMedia(
  relPath: string,
  filename: string,
  bytes: Uint8Array,
  baseline?: number | string | null,
): Promise<{ src: string }> {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = btoa(binary);
  const res = await callCommand<{ src: string }>("doc.write_edit_media", {
    relPath,
    filename,
    base64,
    ...(baseline === undefined || baseline === null ? {} : { baseline }),
  });
  return { src: res.src };
}

/**
 * 创建草稿（doc.create_draft）：原生 docx → 同目录 `{stem}.draft.docx` 草稿副本。
 * 默认 overwrite=false：若草稿已存在则不静默覆盖，返回 `{ relPath, alreadyExisted: true }` 供直接打开。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-001
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=DocxRelPath | out=DocxDraftSession | does_not=own_db_truth
 */
export async function createDocxDraft(relPath: string, overwrite = false): Promise<DocxDraftResult> {
  const res = await callCommand<{ rel_path: string; alreadyExisted?: boolean }>("doc.create_draft", {
    relPath,
    overwrite,
  });
  return {
    relPath: res.rel_path,
    alreadyExisted: Boolean(res.alreadyExisted),
  };
}

/** 是否 docx 文件（仅原生 .docx，旧版二进制 .doc 声明不支持）。 */
function isDocxFile(relPath: string): boolean {
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  return ext === "docx";
}

function isKnownBDocx(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  return Boolean(wsStore.getSnapshot().docs.find((doc) => doc.relPath === normalized)?.isBDocx);
}

/** 是否 BDocx（严格 *.draft.docx 草稿或清单内文件树/Agent 创建文档）：直接进 DOC 编辑链；原生 docx 保持预览。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-529
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=DocxEditableBoolean | does_not=own_decision
 */
export function isDocxEditable(relPath: string): boolean {
  return isDocxFile(relPath) && (relPath.toLowerCase().endsWith(".draft.docx") || isKnownBDocx(relPath));
}

/** 是否原生 docx（docx/doc 但非草稿）：点击走只读预览，经"创建草稿"进编辑（旧版成熟流程）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-530
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=NativeDocxPreviewBoolean | does_not=own_decision
 */
export function isNativeDocxPreview(relPath: string): boolean {
  return isDocxFile(relPath) && !isDocxEditable(relPath);
}

/** 是否 pptx 文件（仅原生 .pptx，旧版二进制 .ppt 声明不支持）。 */
function isPptxFile(relPath: string): boolean {
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  return ext === "pptx";
}

/** 查询 wsStore 中后端 `.binder/pptx_manifest.json` 已登记的可编辑 PPTX 身份。 */
function isKnownEditablePptx(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  return Boolean(wsStore.getSnapshot().docs.find((doc) => doc.relPath === normalized)?.isEditablePptx);
}

/** 是否 BPptx（`*.draft.pptx` 编辑草稿或 `.binder/pptx_manifest.json` 已登记的新建演示文稿，PPT-1.2）：直接进 PPTX 编辑器宿主；未登记原生 .pptx 保持只读预览。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-531
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=PptxEditableBoolean | does_not=own_decision
 */
export function isPptxEditable(relPath: string): boolean {
  return isPptxFile(relPath) && (relPath.toLowerCase().endsWith(".draft.pptx") || isKnownEditablePptx(relPath));
}

/** 是否原生 pptx（.pptx 且非 *.draft.pptx）：点击走只读预览，经"创建编辑草稿"派生 BPptx。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-532
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=NativePptxPreviewBoolean | does_not=own_decision
 */
export function isNativePptxPreview(relPath: string): boolean {
  return isPptxFile(relPath) && !isPptxEditable(relPath);
}

/**
 * 创建 BPptx 编辑草稿（doc.create_draft）：原生 `.pptx` → 同目录 `{stem}.draft.pptx`（TERM-DOC-006）。
 * 默认 overwrite=false：若草稿已存在则不静默覆盖，返回 `{ relPath, alreadyExisted: true }` 供直接打开。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-002
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxRelPath | out=PptxDraftSession | does_not=own_db_truth
 */
export async function createPptxDraft(relPath: string, overwrite = false): Promise<DocxDraftResult> {
  const res = await callCommand<{ rel_path: string; alreadyExisted?: boolean }>("doc.create_draft", {
    relPath,
    overwrite,
  });
  return {
    relPath: res.rel_path,
    alreadyExisted: Boolean(res.alreadyExisted),
  };
}

/** 是否 xlsx 文件（仅原生 .xlsx，旧版二进制 .xls 声明不支持编辑草稿）。 */
function isXlsxFile(relPath: string): boolean {
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  return ext === "xlsx";
}

/** 是否 BXlsx（已登记的可编辑标准 XLSX 或 *.draft.xlsx，TERM-DOC-007）：直接进表格编辑器宿主；原生 .xlsx 保持只读预览。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-533
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=XlsxEditableBoolean | does_not=own_decision
 */
export function isXlsxEditable(relPath: string): boolean {
  if (!isXlsxFile(relPath)) return false;
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized.toLowerCase().endsWith(".draft.xlsx")) return true;
  return Boolean(wsStore.getSnapshot().docs.find((doc) => doc.relPath === normalized)?.isEditableXlsx);
}

/** 是否原生 xlsx（.xlsx 且非 *.draft.xlsx）：点击走只读预览，经"创建编辑草稿"派生 BXlsx。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-534
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=NativeXlsxPreviewBoolean | does_not=own_decision
 */
export function isNativeXlsxPreview(relPath: string): boolean {
  return isXlsxFile(relPath) && !isXlsxEditable(relPath);
}

/**
 * 创建 BXlsx 编辑草稿（doc.create_draft）：原生 `.xlsx` → 同目录 `{stem}.draft.xlsx`（TERM-DOC-007）。
 * 默认 overwrite=false：若草稿已存在则不静默覆盖，返回 `{ relPath, alreadyExisted: true }` 供直接打开。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-003
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=XlsxRelPath | out=XlsxDraftSession | does_not=own_db_truth
 */
export async function createXlsxDraft(relPath: string, overwrite = false): Promise<DocxDraftResult> {
  const res = await callCommand<{ rel_path: string; alreadyExisted?: boolean }>("doc.create_draft", {
    relPath,
    overwrite,
  });
  return {
    relPath: res.rel_path,
    alreadyExisted: Boolean(res.alreadyExisted),
  };
}

export interface DocQualityIssue {
  ruleId: string;
  severity: "error" | "warning" | "info";
  blockId?: string;
  docxIndex?: number;
  message: string;
  suggestedAction?: string;
}

export interface DocQualityReport {
  ok: boolean;
  totalIssues: number;
  truncated: boolean;
  checkedRules: string[];
  issues: DocQualityIssue[];
}

export interface CheckDocxQualityResult {
  report: DocQualityReport;
  source: "logical_state" | "disk_state";
}

/** 触发只读 8 项写作级文档自动质检（doc.check_quality · Wave 2a）。 */
/**
 * @GOV
 * codes:    BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-334
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-002
 * boundary: in=DocxRelPath | out=DocxQualityReport | does_not=own_db_truth | consumer=BR-DOC-DATA-002
 */
export async function checkDocxQuality(
  relPath: string,
  html?: string,
): Promise<CheckDocxQualityResult> {
  return callCommand<CheckDocxQualityResult>(
    "doc.check_quality",
    html !== undefined ? { relPath, html } : { relPath },
  );
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface OpenedOoxmlPackage {
  bytes: Uint8Array;
  baseline: number | string | null;
  pageSetup: PageSetupMeta | null;
  draftRelPath?: string | null;
}

/**
 * DOCX 2.0 彻底切轨：读取 BDocx 原包字节、加载基线与页面设置（doc.open_ooxml_package，零 HTML 中转）。
 * 传入 draftFromNative=true 时允许只读读取原生 .docx 字节并在内存中派生未落盘的 *.draft.docx（baseline=null）。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-004
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=OoxmlRelPath | out=OpenedOoxmlPackage | does_not=own_db_truth
 */
export async function openOoxmlPackage(
  relPath: string,
  options?: { draftFromNative?: boolean },
): Promise<OpenedOoxmlPackage> {
  const res = await callCommand<{
    format: string;
    docx_base64: string;
    baseline: number | string | null;
    page_setup?: PageSetupMeta | null;
    draft_rel_path?: string | null;
  }>("doc.open_ooxml_package", {
    relPath,
    ...(options?.draftFromNative ? { draftFromNative: true } : {}),
  });
  return {
    bytes: base64ToUint8(res.docx_base64),
    baseline: res.baseline ?? null,
    pageSetup: res.page_setup ?? null,
    draftRelPath: res.draft_rel_path ?? null,
  };
}

/**
 * DOCX 2.0 Phase 3：保存前端 OOXML 外科 Patch 字节包（doc.save_ooxml_package）。
 * Rust 侧强制执行 BDocx 身份检查、baseline 冲突保护（未落盘 *.draft.docx 传 baseline=null 走首次创建 + WS_EXISTS 防撞）、
 * ooxml_validator 硬门禁与原子落盘。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-005
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=OoxmlPackageAndBytes | out=SavedOoxmlPackage | does_not=own_db_truth
 */
export async function saveOoxmlPackage(
  relPath: string,
  docxBytes: Uint8Array,
  baseline: number | string | null,
  override = false,
): Promise<{ baseline: number | string }> {
  return callCommand<{ baseline: number | string }>("doc.save_ooxml_package", {
    relPath,
    docxBase64: uint8ToBase64(docxBytes),
    baseline,
    override,
  });
}

/**
 * BPptx 打开链：读取 `*.draft.pptx` 原包字节与加载基线（doc.open_ooxml_package，TERM-DOC-006）。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-006
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxRelPath | out=OpenedPptxPackage | does_not=own_db_truth
 */
export async function openPptxPackage(
  relPath: string,
  options?: { draftFromNative?: boolean },
): Promise<{ bytes: Uint8Array; baseline: number | string | null; draftRelPath?: string | null }> {
  const res = await callCommand<{
    format: string;
    package_base64?: string;
    docx_base64?: string;
    baseline: number | string | null;
    draft_rel_path?: string | null;
  }>("doc.open_ooxml_package", {
    relPath,
    ...(options?.draftFromNative ? { draftFromNative: true } : {}),
  });
  const encoded = res.package_base64 ?? res.docx_base64 ?? "";
  return {
    bytes: base64ToUint8(encoded),
    baseline: res.baseline ?? null,
    draftRelPath: res.draft_rel_path ?? null,
  };
}

/**
 * BPptx 保存链：提交前端外科 Patch 后的 `.draft.pptx` 字节包（doc.save_ooxml_package，TERM-DOC-006）。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-007
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxPackageAndBytes | out=SavedPptxPackage | does_not=own_db_truth
 */
export async function savePptxPackage(
  relPath: string,
  pptxBytes: Uint8Array,
  baseline: number | string | null,
  override = false,
): Promise<{ baseline: number | string }> {
  return callCommand<{ baseline: number | string }>("doc.save_ooxml_package", {
    relPath,
    packageBase64: uint8ToBase64(pptxBytes),
    baseline,
    override,
  });
}

/**
 * BXlsx 打开链：读取 `*.draft.xlsx` 原包字节与加载基线（doc.open_ooxml_package，TERM-DOC-007）。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-008
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=XlsxRelPath | out=OpenedXlsxPackage | does_not=own_db_truth
 */
export async function openXlsxPackage(
  relPath: string,
  options?: { draftFromNative?: boolean },
): Promise<{ bytes: Uint8Array; baseline: number | string | null; draftRelPath?: string | null }> {
  const res = await callCommand<{
    format: string;
    package_base64?: string;
    docx_base64?: string;
    baseline: number | string | null;
    draft_rel_path?: string | null;
  }>("doc.open_ooxml_package", {
    relPath,
    ...(options?.draftFromNative ? { draftFromNative: true } : {}),
  });
  const encoded = res.package_base64 ?? res.docx_base64 ?? "";
  return {
    bytes: base64ToUint8(encoded),
    baseline: res.baseline ?? null,
    draftRelPath: res.draft_rel_path ?? null,
  };
}

/**
 * BXlsx 保存链：提交前端外科 Patch 后的 `.draft.xlsx` 字节包（doc.save_ooxml_package，TERM-DOC-007）。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-009
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=XlsxPackageAndBytes | out=SavedXlsxPackage | does_not=own_db_truth
 */
export async function saveXlsxPackage(
  relPath: string,
  xlsxBytes: Uint8Array,
  baseline: number | string | null,
  override = false,
): Promise<{ baseline: number | string }> {
  return callCommand<{ baseline: number | string }>("doc.save_ooxml_package", {
    relPath,
    packageBase64: uint8ToBase64(xlsxBytes),
    baseline,
    override,
  });
}
