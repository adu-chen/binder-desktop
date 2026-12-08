/**
 * 文件格式能力单一真源（FORMAT-CATALOG-01 · 承 BR-SYS-DATA-012 / X-SHARED-003）。
 *
 * 本表是「扩展名 → 打开表面 / 编辑器宿主 / 只读预览渲染器 / 派生草稿 / 导出目标 /
 * AI-Diff 锚点 / 不支持提示」的唯一声明处。任何组件、服务与桥接层都不得再各自维护
 * 扩展名集合；新增格式 = 新增一行表项 + `src/services/systemRuntime.test.ts` 的一致性断言。
 *
 * 两侧同源：Rust `src-tauri/src/prv/mod.rs` 的 `PREVIEW_FORMAT_CAPABILITIES` 只承担
 * 后端直出与转换判定（浏览器可打开 / 原生直出 / 导出源与目标），不反向决定前端宿主。
 */

/** 编辑器宿主类型（与 `editorHostRegistry` 的宿主枚举同构，`preview` 除外）。 */
export type FileHostKind = "rich_doc" | "plain_text" | "pptx" | "sheet" | "html_canvas";

/** 默认打开表面：直接进编辑器 / 只读预览 / 明确拒绝。 */
export type FileOpenMode = "edit" | "preview" | "unsupported";

/** 只读预览渲染器（PrvPanel 的分流依据）。 */
export type FilePreviewKind = "docx" | "pptx" | "table" | "image" | "tiff" | "video" | "audio" | "pdf";

/** AI/Diff 锚点类型；`none` 表示该格式不承载 AI 编辑。 */
export type FileDiffAnchor = "rich_block" | "html_dom" | "text_line" | "sheet_range" | "pptx_shape" | "none";

/** 导出/转换目标（不含自身；PDF 经系统打印输出）。 */
export type FileExportTarget = "docx" | "html" | "md" | "txt" | "epub" | "pdf";

/** 格式族（仅用于展示与测试分组，不参与路由）。 */
export type FileFormatKind =
  | "text"
  | "rich-doc"
  | "web"
  | "spreadsheet"
  | "presentation"
  | "pdf"
  | "image"
  | "video"
  | "audio"
  | "book"
  | "legacy";

export interface FileFormatSpec {
  /** 小写扩展名，不含点。 */
  readonly ext: string;
  readonly label: string;
  readonly kind: FileFormatKind;
  /** 默认打开表面；`edit` 必须有 `host`。 */
  readonly open: FileOpenMode;
  /** 进入可编辑态时的编辑器宿主。 */
  readonly host?: FileHostKind;
  /** 仅该后缀可编辑（office 派生草稿）；缺省表示该扩展名整体可编辑。 */
  readonly draftSuffix?: string;
  /** 宿主只在草稿形态生效（pptx 原件不可编辑）；缺省表示该扩展名一律按表项宿主路由。 */
  readonly hostOnlyInDraftForm?: boolean;
  /** 只读预览渲染器；缺省表示无内置预览。 */
  readonly preview?: FilePreviewKind;
  /** 可由工作区清单（BDocx 清单 / 可编辑 XLSX 登记）覆盖为可编辑。 */
  readonly editableByRegistration?: boolean;
  /** 导出目标（不含自身）。 */
  readonly exportTargets: readonly FileExportTarget[];
  /** AI/Diff 锚点；无 AI 编辑能力时为 `none`。 */
  readonly diffAnchor: FileDiffAnchor;
  /** `open === "unsupported"` 时的用户提示。 */
  readonly unsupportedHint?: string;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-DATA-SYS-PRV-VIEW-001
 * type:     DATA
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: in=StaticFormatDeclaration | out=FileFormatSpecTable | does_not=mutate_disk_or_hold_session_state
 */
export const FORMAT_SPECS: readonly FileFormatSpec[] = [
  // ── 可编辑文稿/源码类（直接进编辑器宿主）──────────────────────────────
  {
    ext: "md",
    label: "Markdown",
    kind: "rich-doc",
    open: "edit",
    host: "rich_doc",
    exportTargets: ["docx", "html", "txt", "epub", "pdf"],
    diffAnchor: "rich_block",
  },
  {
    ext: "markdown",
    label: "Markdown",
    kind: "rich-doc",
    open: "edit",
    host: "rich_doc",
    exportTargets: ["docx", "html", "txt", "epub", "pdf"],
    diffAnchor: "rich_block",
  },
  {
    // 由 PlainTextEditor（CodeMirror 6）承载：逐字保存，不做换行/Tab/BOM 归一。
    ext: "txt",
    label: "纯文本",
    kind: "text",
    open: "edit",
    host: "plain_text",
    exportTargets: ["docx", "html", "md", "epub", "pdf"],
    diffAnchor: "text_line",
  },
  // ── 结构化文本 / 代码 / 配置：同一 plain_text 宿主，无排版语义、无导出转换 ──
  { ext: "json", label: "JSON", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "yaml", label: "YAML", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "yml", label: "YAML", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "toml", label: "TOML", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "xml", label: "XML", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "css", label: "CSS", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "js", label: "JavaScript", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "ts", label: "TypeScript", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "py", label: "Python", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  { ext: "sql", label: "SQL", kind: "text", open: "edit", host: "plain_text", exportTargets: [], diffAnchor: "text_line" },
  {
    ext: "html",
    label: "网页",
    kind: "web",
    open: "edit",
    host: "html_canvas",
    exportTargets: ["docx", "md", "txt", "pdf"],
    diffAnchor: "html_dom",
  },
  {
    ext: "htm",
    label: "网页",
    kind: "web",
    open: "edit",
    host: "html_canvas",
    exportTargets: ["docx", "md", "txt", "pdf"],
    diffAnchor: "html_dom",
  },

  // ── 办公格式：原生只读预览，派生草稿或清单登记后才可编辑 ────────────────
  {
    ext: "docx",
    label: "Word 文档",
    kind: "rich-doc",
    open: "preview",
    host: "rich_doc",
    draftSuffix: ".draft.docx",
    preview: "docx",
    editableByRegistration: true,
    exportTargets: ["html", "md", "txt", "epub", "pdf"],
    diffAnchor: "rich_block",
  },
  {
    ext: "pptx",
    label: "演示文稿",
    kind: "presentation",
    open: "preview",
    host: "pptx",
    draftSuffix: ".draft.pptx",
    preview: "pptx",
    editableByRegistration: true,
    exportTargets: ["pdf"],
    diffAnchor: "pptx_shape",
  },
  {
    ext: "pptm",
    label: "含宏演示文稿（只读预览）",
    kind: "presentation",
    open: "preview",
    preview: "pptx",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "ppsx",
    label: "演示文稿放映（只读预览）",
    kind: "presentation",
    open: "preview",
    preview: "pptx",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "potx",
    label: "演示文稿模板（只读预览）",
    kind: "presentation",
    open: "preview",
    preview: "pptx",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "xlsx",
    label: "电子表格",
    kind: "spreadsheet",
    open: "preview",
    host: "sheet",
    draftSuffix: ".draft.xlsx",
    preview: "table",
    editableByRegistration: true,
    exportTargets: ["pdf"],
    diffAnchor: "sheet_range",
  },
  {
    ext: "xls",
    label: "Excel 97-2003",
    kind: "spreadsheet",
    open: "preview",
    preview: "table",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "xlsm",
    label: "含宏工作簿（只读预览）",
    kind: "spreadsheet",
    open: "preview",
    preview: "table",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "xlsb",
    label: "Excel 二进制工作簿",
    kind: "spreadsheet",
    open: "preview",
    preview: "table",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "ods",
    label: "OpenDocument 表格",
    kind: "spreadsheet",
    open: "preview",
    preview: "table",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "csv",
    label: "CSV",
    kind: "spreadsheet",
    open: "preview",
    preview: "table",
    exportTargets: [],
    diffAnchor: "none",
  },
  {
    ext: "tsv",
    label: "TSV",
    kind: "spreadsheet",
    open: "preview",
    preview: "table",
    exportTargets: [],
    diffAnchor: "none",
  },

  // ── 旧版二进制：明确不支持内置预览，引导本地打开 ────────────────────────
  {
    ext: "doc",
    label: "Word 97-2003",
    kind: "legacy",
    open: "unsupported",
    exportTargets: [],
    diffAnchor: "none",
    unsupportedHint: "不支持内置预览旧版二进制格式（.doc），请使用「本地打开」或转换为 .docx",
  },
  {
    ext: "ppt",
    label: "PowerPoint 97-2003",
    kind: "legacy",
    open: "unsupported",
    exportTargets: [],
    diffAnchor: "none",
    unsupportedHint: "不支持内置预览旧版二进制格式（.ppt），请使用「本地打开」或转换为 .pptx",
  },

  // ── 只读文档 ───────────────────────────────────────────────────────────
  {
    ext: "epub",
    label: "EPUB 电子书",
    kind: "book",
    open: "unsupported",
    exportTargets: [],
    diffAnchor: "none",
    unsupportedHint: "暂不支持内置阅读 EPUB；可用「本地打开」交给阅读器，或从 .md / .docx 导出 EPUB",
  },
  {
    ext: "pdf",
    label: "PDF",
    kind: "pdf",
    open: "preview",
    preview: "pdf",
    exportTargets: [],
    diffAnchor: "none",
  },

  // ── 图片 ───────────────────────────────────────────────────────────────
  { ext: "png", label: "PNG 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "jpg", label: "JPEG 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "jpeg", label: "JPEG 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "gif", label: "GIF 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "webp", label: "WebP 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "svg", label: "SVG 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "bmp", label: "BMP 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "avif", label: "AVIF 图片", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  { ext: "ico", label: "ICO 图标", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },
  // TIFF：渲染进程经 utif2 转码为 PNG 再呈现（Chromium 系不解码 image/tiff）。
  { ext: "tif", label: "TIFF 图像", kind: "image", open: "preview", preview: "tiff", exportTargets: [], diffAnchor: "none" },
  { ext: "tiff", label: "TIFF 图像", kind: "image", open: "preview", preview: "tiff", exportTargets: [], diffAnchor: "none" },
  // HEIC：白名单依据 2026-12-05 WKWebView 实机探针（macOS 27）；解码失败回落明确失败态 + 本地打开。
  { ext: "heic", label: "HEIC 图像", kind: "image", open: "preview", preview: "image", exportTargets: [], diffAnchor: "none" },

  // ── 视频 ───────────────────────────────────────────────────────────────
  { ext: "mp4", label: "MP4 视频", kind: "video", open: "preview", preview: "video", exportTargets: [], diffAnchor: "none" },
  { ext: "webm", label: "WebM 视频", kind: "video", open: "preview", preview: "video", exportTargets: [], diffAnchor: "none" },
  { ext: "mov", label: "MOV 视频", kind: "video", open: "preview", preview: "video", exportTargets: [], diffAnchor: "none" },
  { ext: "m4v", label: "M4V 视频", kind: "video", open: "preview", preview: "video", exportTargets: [], diffAnchor: "none" },
  { ext: "ogv", label: "OGV 视频", kind: "video", open: "preview", preview: "video", exportTargets: [], diffAnchor: "none" },

  // ── 音频 ───────────────────────────────────────────────────────────────
  { ext: "mp3", label: "MP3 音频", kind: "audio", open: "preview", preview: "audio", exportTargets: [], diffAnchor: "none" },
  { ext: "wav", label: "WAV 音频", kind: "audio", open: "preview", preview: "audio", exportTargets: [], diffAnchor: "none" },
  { ext: "ogg", label: "OGG 音频", kind: "audio", open: "preview", preview: "audio", exportTargets: [], diffAnchor: "none" },
  { ext: "m4a", label: "M4A 音频", kind: "audio", open: "preview", preview: "audio", exportTargets: [], diffAnchor: "none" },
  { ext: "flac", label: "FLAC 音频", kind: "audio", open: "preview", preview: "audio", exportTargets: [], diffAnchor: "none" },
  { ext: "aac", label: "AAC 音频", kind: "audio", open: "preview", preview: "audio", exportTargets: [], diffAnchor: "none" },
];

const BY_EXT: ReadonlyMap<string, FileFormatSpec> = new Map(
  FORMAT_SPECS.map((spec) => [spec.ext, spec]),
);

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-007
 * type:     QUERY
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: in=RelPathOrExtString | out=LowercaseExtensionWithoutDot(emptyForNoExtension)
 */
/** 取小写扩展名（无扩展名返回空串；入参可为路径或裸扩展名）。 */
export function extensionOf(relPathOrExt: string): string {
  const name = relPathOrExt.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-002
 * type:     QUERY
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: in=RelPathOrExtension | out=FileFormatSpecOrNull(unknownExtNull)
 */
/** 按路径或裸扩展名查格式表项；未知扩展名返回 null（调用方按历史行为回退）。 */
export function getFormatSpec(relPathOrExt: string): FileFormatSpec | null {
  const ext = extensionOf(relPathOrExt) || relPathOrExt.toLowerCase();
  return BY_EXT.get(ext) ?? null;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-QUERY-SYS-PRV-VIEW-003
 * type:     QUERY
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: in=RelPath | out=FilePreviewKindOrNull(onlyWhenRendererDeclared)
 */
/** 该路径的只读预览渲染器；无内置渲染器返回 null（调用方按「不支持」呈现）。 */
export function resolvePreviewKind(relPath: string): FilePreviewKind | null {
  return getFormatSpec(relPath)?.preview ?? null;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-GUARD-SYS-PRV-VIEW-004
 * type:     GUARD
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: out=boolean（true 当该扩展名默认只读预览且无可编辑宿主）
 */
/** 是否「默认只读预览、且没有任何可编辑宿主」的格式（文件树新建分流与计数用）。 */
export function isPreviewOnlyFormat(relPath: string): boolean {
  const spec = getFormatSpec(relPath);
  return Boolean(spec && spec.open === "preview" && !spec.host);
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-RB-SYS-PRV-VIEW-005
 * type:     RB
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: in=RelPathAndRegistrationFlag | out=FileOpenMode(edit|preview|unsupported)
 */
/** 解析默认打开表面：草稿后缀 / 清单登记覆盖只读默认；未知扩展名沿用历史「进编辑器」。 */
export function resolveOpenMode(
  relPath: string,
  options?: { registeredEditable?: boolean },
): FileOpenMode {
  const spec = getFormatSpec(relPath);
  if (!spec) return "edit";
  if (spec.open === "unsupported") return "unsupported";
  const lower = relPath.toLowerCase();
  const inDraftForm = Boolean(spec.draftSuffix && lower.endsWith(spec.draftSuffix));
  if (spec.host && (inDraftForm || (options?.registeredEditable && spec.editableByRegistration))) {
    return "edit";
  }
  return spec.open;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-012-GUARD-SYS-PRV-VIEW-006
 * type:     GUARD
 * chain:    PRV-VIEW, ED-EDIT
 * rules:    BR-SYS-DATA-012
 * boundary: out=boolean（true 当默认打开表面为编辑器）
 */
/** 是否默认进入编辑器（文件树「可直接编辑」计数用；未知扩展名不计入）。 */
export function opensInEditor(relPath: string, options?: { registeredEditable?: boolean }): boolean {
  return getFormatSpec(relPath) !== null && resolveOpenMode(relPath, options) === "edit";
}
