import { generateHTML, generateJSON, type Extensions, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { buildEditorExtensions } from "../extensions";
import {
  EMBEDDED_COMPONENT_MARKER,
  EMBEDDED_COMPONENT_TYPE,
  isEmbeddedComponentReference,
} from "../extensions/EmbeddedComponent";

export type MarkdownSupportReason =
  | "front_matter"
  | "comment"
  | "footnote"
  | "admonition"
  | "embedded_html";
// 公式不进入源码保护：`$...$` / `$$...$$` 由下方 Math 透传占位规则在解析/序列化两侧逐字保留
// （公式内字符不做 Markdown 转义），不在富文本层渲染 MathNode。

export type MarkdownParseResult =
  | { ok: true; json: JSONContent; html: string; contentFormat: "html"; sourceProtected: false }
  | { ok: false; source: string; contentFormat: "text"; sourceProtected: true; reasons: MarkdownSupportReason[] };

export type MarkdownSerializeResult =
  | { ok: true; markdown: string }
  | { ok: false; code: "ED_MARKDOWN_UNSUPPORTED_MODEL" | "ED_MARKDOWN_ROUNDTRIP_FAILED" | "ED_MARKDOWN_SERIALIZE_FAILED"; message: string };

export interface MarkdownSerializeOptions {
  /** 会话磁盘原文的换行符；编辑器 JSON 不携带该元数据时由调用方显式传入。 */
  lineEnding?: MarkdownLineEnding;
  /** 会话磁盘原文是否以换行结尾；缺省 false（新文档不擅自补尾换行）。 */
  trailingNewline?: boolean;
}

const SUPPORTED_NODES = new Set([
  "doc",
  "paragraph",
  "text",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "blockquote",
  "codeBlock",
  "hardBreak",
  "horizontalRule",
  "image",
  EMBEDDED_COMPONENT_TYPE,
  "table",
  "tableRow",
  "tableHeader",
  "tableCell",
]);

const SUPPORTED_MARKS = new Set(["bold", "italic", "strike", "code", "link"]);

let extensions: Extensions | null = null;
let manager: MarkdownManager | null = null;

function codecExtensions(): Extensions {
  if (!extensions) extensions = buildEditorExtensions("markdown");
  return extensions;
}

function markdownManager(): MarkdownManager {
  if (!manager) {
    manager = new MarkdownManager({
      extensions: codecExtensions(),
      indentation: { style: "space", size: 2 },
      markedOptions: { gfm: true },
    });
  }
  return manager;
}

/**
 * Math 透传占位：解析/序列化两侧对 `$$...$$`（可跨行）与 `$...$`（单行、未转义、首尾非空白）
 * 做同构替换，使 `@tiptap/markdown` 的文本节点路径永远看不到公式内字符，从而既不转义也不吞掉
 * `\,` / `\{` 等 LaTeX 转义；编辑器内显示的仍是公式原文。
 */
const MATH_SPAN_RE = /(?<!\\)\$\$([\s\S]+?)\$\$|(?<![\\$])\$(?!\s)([^\n$]+?)(?<!\s)\$(?!\$)/g;
const MATH_TOKEN_OPEN = "\uE000";
const MATH_TOKEN_CLOSE = "\uE001";
const MATH_TOKEN_RE = /\uE000M(\d+)\uE001/g;

interface ProtectedMath {
  text: string;
  math: string[];
}

function mathToken(index: number): string {
  return `${MATH_TOKEN_OPEN}M${index}${MATH_TOKEN_CLOSE}`;
}

function protectMathInText(text: string, math: string[]): string {
  return text.replace(MATH_SPAN_RE, (raw) => mathToken(math.push(raw) - 1));
}

function protectMathSpans(source: string): ProtectedMath {
  const math: string[] = [];
  return { text: protectMathInText(source, math), math };
}

function restoreMathText(text: string, math: readonly string[]): string {
  if (!math.length || !text.includes(MATH_TOKEN_OPEN)) return text;
  return text.replace(MATH_TOKEN_RE, (whole, index: string) => math[Number(index)] ?? whole);
}

function restoreMathInJson(node: JSONContent, math: readonly string[]): JSONContent {
  if (!math.length) return node;
  const next: JSONContent = { ...node };
  if (typeof next.text === "string") next.text = restoreMathText(next.text, math);
  if (next.content) next.content = next.content.map((child) => restoreMathInJson(child, math));
  return next;
}

function protectMathInJson(node: JSONContent, math: string[]): JSONContent {
  const next: JSONContent = { ...node };
  if (typeof next.text === "string") next.text = protectMathInText(next.text, math);
  if (next.content) next.content = next.content.map((child) => protectMathInJson(child, math));
  return next;
}

function collectMathInText(text: string, out: string[]): void {
  for (const match of text.matchAll(MATH_SPAN_RE)) out.push(match[0]);
}

function collectMathInJson(node: JSONContent, out: string[]): void {
  if (typeof node.text === "string") collectMathInText(node.text, out);
  node.content?.forEach((child) => collectMathInJson(child, out));
}

/** Promote only a standalone, top-level marked link. */
function parseMarkdownModel(markdown: string): JSONContent {
  const { text: protectedMarkdown, math } = protectMathSpans(markdown);
  const doc = restoreMathInJson(markdownManager().parse(protectedMarkdown), math);
  return { ...doc, content: doc.content?.map(node => {
    const text = node.content?.[0];
    const mark = text?.marks?.[0];
    if (node.type !== "paragraph" || node.content?.length !== 1 || text?.type !== "text"
        || !text.text || text.marks?.length !== 1 || mark?.type !== "link"
        || mark.attrs?.title !== EMBEDDED_COMPONENT_MARKER
        || !isEmbeddedComponentReference(mark.attrs.href)) return node;
    return { type: EMBEDDED_COMPONENT_TYPE, attrs: { reference: mark.attrs.href, title: text.text } };
  }) };
}

function lowerEmbeddedComponents(doc: JSONContent): JSONContent {
  return { ...doc, content: doc.content?.map(node => node.type === EMBEDDED_COMPONENT_TYPE ? {
    type: "paragraph",
    content: [{
      type: "text",
      text: node.attrs?.title,
      marks: [{ type: "link", attrs: { href: node.attrs?.reference, title: EMBEDDED_COMPONENT_MARKER } }],
    }],
  } : node) };
}

function markdownProseOnly(markdown: string): string {
  // 代码围栏/行内代码中的 HTML、注释、冒号块是示例文本，不是文档级 Markdown 结构。
  return markdown
    .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "")
    .replace(/^~~~[^\n]*\n[\s\S]*?^~~~[ \t]*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-281
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarkdownSourceText | out=MarkdownSupportReasonList | does_not=own_decision
 */
export function inspectMarkdownSource(markdown: string): MarkdownSupportReason[] {
  const reasons = new Set<MarkdownSupportReason>();
  const prose = markdownProseOnly(markdown);
  // Front matter 已支持：提取后只读保留，不拒绝
  if (/<!--[\s\S]*?-->/.test(prose)) reasons.add("comment");
  if (/^\[\^[^\]]+\]:|\[\^[^\]]+\]/m.test(prose)) reasons.add("footnote");
  // 数学公式已支持：`$$` 块公式与 `$` 行内公式由 Math 透传占位规则逐字保留，不进入源码保护
  if (/^\s*:::/m.test(prose)) reasons.add("admonition");
  if (/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?>/.test(prose)) reasons.add("embedded_html");
  return [...reasons];
}

/** 提取 YAML front matter（`---\n...\n---`），返回 [frontMatter, body]。无则返回 ["", markdown]。 */
function extractFrontMatter(markdown: string): [string, string] {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return ["", markdown];
  return [match[1], markdown.slice(match[0].length)];
}

export type MarkdownLineEnding = "\n" | "\r\n" | "\r";

/** 探测 Markdown 磁盘原文的主换行符（与 PlainTextEditor 同口径：多数决，无换行默认 LF）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-282
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarkdownSourceText | out=MarkdownLineEnding | does_not=own_decision
 */
export function detectMarkdownLineEnding(markdown: string): MarkdownLineEnding {
  const crlf = (markdown.match(/\r\n/g) ?? []).length;
  const cr = (markdown.match(/\r(?!\n)/g) ?? []).length;
  const lf = (markdown.match(/(?<!\r)\n/g) ?? []).length;
  if (crlf >= cr && crlf >= lf && crlf > 0) return "\r\n";
  if (cr > lf) return "\r";
  return "\n";
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-283
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarkdownSourceText | out=TrailingNewlineBoolean | does_not=own_decision
 */
export function hasMarkdownTrailingNewline(markdown: string): boolean {
  return /(?:\r\n|\r|\n)$/.test(markdown);
}

function normalizeMarkdownEol(text: string, eol: MarkdownLineEnding): string {
  const lf = text.replace(/\r\n?/g, "\n");
  return eol === "\n" ? lf : lf.split("\n").join(eol);
}

/**
 * 确定性块间距规范化（不触碰代码围栏）：
 * - 去掉文档首部空行；
 * - 表格 / 分隔线前的连续空行收敛为一个空行（MarkdownManager 会多产出一个空行）；
 * - 尾部空行由调用方按磁盘尾换行口径统一处理。
 * 表格列宽补白与 setext→ATX 属 MarkdownManager 的确定性输出，不在后处理里反推。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-284
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarkdownSourceText | out=NormalizedMarkdownText | does_not=own_decision
 */
export function normalizeMarkdownBlockSpacing(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(```+|~~~+)/);
    if (fence) {
      out.push(line);
      if (fenceMatch && trimmed.startsWith(fence)) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1].slice(0, 3);
      out.push(line);
      continue;
    }
    if (trimmed === "") {
      if (out.length === 0) continue;
      let j = i;
      while (j < lines.length && lines[j].trim() === "") j += 1;
      if (j >= lines.length) break;
      const next = lines[j].trim();
      const collapseToOne = /^\|/.test(next) || /^(-{3,}|\*{3,}|_{3,})$/.test(next);
      const blankCount = collapseToOne ? 1 : j - i;
      for (let k = 0; k < blankCount; k += 1) out.push("");
      i = j - 1;
      continue;
    }
    out.push(line);
  }
  return out.join("\n").replace(/\n+$/, "");
}

/**
 * @GOV
 * codes:    BR-ED-DATA-006-DATA-ED-ED-EDIT-014, BR-ED-DATA-009-DATA-ED-ED-EDIT-014
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-006, BR-ED-DATA-009
 * boundary: in=MarkdownDiskState | out=ProseMirrorLogicalStateOrSourceProtectedText(contentFormatExplicit)
 */
/// Markdown Codec 解析守则：受支持 CommonMark/GFM 进入结构化 LogicalState；非支持结构保留源码，
/// 不生成会在保存时丢内容的部分富文本模型。
export function parseMarkdownForEditing(markdown: string): MarkdownParseResult {
  const reasons = inspectMarkdownSource(markdown);
  if (reasons.length) {
    return { ok: false, source: markdown, contentFormat: "text", sourceProtected: true, reasons };
  }
  try {
    const [frontMatter, body] = extractFrontMatter(markdown);
    const json = parseMarkdownModel(body);
    json.attrs = {
      ...(json.attrs ?? {}),
      ...(frontMatter ? { frontMatter } : {}),
      markdownEol: detectMarkdownLineEnding(markdown),
      markdownTrailingNewline: hasMarkdownTrailingNewline(markdown),
    };
    const html = generateHTML(json, codecExtensions());
    return { ok: true, json, html, contentFormat: "html", sourceProtected: false };
  } catch {
    return { ok: false, source: markdown, contentFormat: "text", sourceProtected: true, reasons: [] };
  }
}

function unsupportedModelReason(node: JSONContent): string | null {
  const type = node.type ?? "";
  if (!SUPPORTED_NODES.has(type)) return `不支持的 Markdown 节点: ${type || "unknown"}`;
  for (const mark of node.marks ?? []) {
    const markType = mark.type ?? "";
    if (!SUPPORTED_MARKS.has(markType)) return `Markdown 无法无损表达样式: ${markType || "unknown"}`;
  }
  if ((type === "paragraph" || type === "heading") && node.attrs?.textAlign && node.attrs.textAlign !== "left") {
    return "Markdown 无法无损表达文本对齐";
  }
  if (type === "image" && (node.attrs?.width || (node.attrs?.display && node.attrs.display !== "inline"))) {
    return "Markdown 无法无损表达图片宽度或块级显示属性";
  }
  for (const child of node.content ?? []) {
    const reason = unsupportedModelReason(child);
    if (reason) return reason;
  }
  return null;
}

function semanticAttrs(node: JSONContent): Record<string, unknown> | undefined {
  switch (node.type) {
    case "heading":
      return { level: node.attrs?.level ?? 1 };
    case "orderedList":
      return { start: node.attrs?.start ?? 1 };
    case "taskItem":
      return { checked: Boolean(node.attrs?.checked) };
    case "codeBlock":
      return node.attrs?.language ? { language: node.attrs.language } : undefined;
    case EMBEDDED_COMPONENT_TYPE:
      return { reference: node.attrs?.reference, title: node.attrs?.title };
    case "image":
      return { src: node.attrs?.src ?? "", alt: node.attrs?.alt ?? null, title: node.attrs?.title ?? null };
    default:
      return undefined;
  }
}

function normalizeMark(mark: JSONContent): { type: string; attrs?: Record<string, unknown> } {
  if (mark.type === "link") {
    return { type: "link", attrs: { href: mark.attrs?.href ?? "", title: mark.attrs?.title ?? null } };
  }
  return { type: mark.type ?? "unknown" };
}

function isEmptyTrailingParagraph(node: JSONContent): boolean {
  if (node.type !== "paragraph") return false;
  if (!node.content || node.content.length === 0) return true;
  return node.content.every(
    (child) =>
      child.type === "text"
      && (!child.text || child.text.trim() === "")
      && !(child.marks && child.marks.length > 0),
  );
}

/**
 * 剥离文档尾部的空占位段落：TipTap StarterKit 的 TrailingNode 会在末尾表格/任务列表/代码块后
 * 自动补一个空 `<p></p>` 供光标落点，空文档也默认带一个空 `<p></p>`；CommonMark/GFM 语法
 * 不表达尾部空段落，重解析时会被自然折叠，序列化前剥离可避免误报 ED_MARKDOWN_ROUNDTRIP_FAILED。
 */
function stripTrailingEmptyParagraphs(doc: JSONContent): JSONContent {
  if (doc.type !== "doc" || !Array.isArray(doc.content) || doc.content.length === 0) return doc;
  let end = doc.content.length;
  while (end > 0 && isEmptyTrailingParagraph(doc.content[end - 1])) {
    end -= 1;
  }
  if (end === doc.content.length) return doc;
  return { ...doc, content: doc.content.slice(0, end) };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-285
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorJsonContent | out=NormalizedJsonContent | does_not=own_decision
 */
export function normalizeMarkdownSemantic(node: JSONContent): JSONContent {
  const source = node.type === "doc" ? stripTrailingEmptyParagraphs(node) : node;
  const normalized: JSONContent = { type: source.type };
  if (source.text !== undefined) normalized.text = source.text;
  const attrs = semanticAttrs(source);
  if (attrs) normalized.attrs = attrs;
  // 保留 frontMatter 但不参与语义等价比较（它是只读保留字段，不随编辑内容变化）
  if (source.type === "doc" && source.attrs?.frontMatter) {
    normalized.attrs = { ...(normalized.attrs ?? {}), frontMatter: source.attrs.frontMatter };
  }
  if (source.marks?.length) {
    normalized.marks = source.marks.map(normalizeMark).sort((a, b) => String(a.type).localeCompare(String(b.type)));
  }
  if (source.content?.length) normalized.content = source.content.map((child) => normalizeMarkdownSemantic(child));
  return normalized;
}

/**
 * @GOV
 * codes:    BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015, BR-ED-DATA-005-GUARD-ED-ED-EDIT-015, BR-ED-DATA-009-GUARD-ED-ED-EDIT-015
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-ED-VERIFY-001, BR-ED-DATA-005, BR-ED-DATA-009
 * boundary: in=ProseMirrorLogicalState | out=MarkdownDiskCandidateOrSerializeFailure(noSilentLoss)
 */
/// 保存前能力与语义守卫：拒绝目标方言不能表达的节点/样式，并用 parse→serialize→parse 语义等价
/// 校验阻断静默丢失；失败不返回可写盘候选。
export function serializeMarkdownDocument(
  json: JSONContent,
  options: MarkdownSerializeOptions = {},
): MarkdownSerializeResult {
  const unsupported = unsupportedModelReason(json);
  if (unsupported) {
    return { ok: false, code: "ED_MARKDOWN_UNSUPPORTED_MODEL", message: unsupported };
  }
  // 序列化前提取 frontMatter 并临时移除，同时剥离编辑器 TrailingNode 注入的尾部空占位段
  const frontMatter = (json.attrs?.frontMatter as string | undefined) ?? "";
  const withoutFrontMatter = frontMatter
    ? { ...json, attrs: { ...(json.attrs as Record<string, unknown> ?? {}), frontMatter: undefined } }
    : json;
  const serializeJson = stripTrailingEmptyParagraphs(withoutFrontMatter);
  const eol = (json.attrs?.markdownEol as MarkdownLineEnding | undefined)
    ?? options.lineEnding
    ?? "\n";
  const keepTrailingNewline = typeof json.attrs?.markdownTrailingNewline === "boolean"
    ? json.attrs.markdownTrailingNewline
    : (options.trailingNewline ?? false);
  try {
    // 序列化前把文本节点里的公式替换为占位符，输出后再逐字还原，避免 `\` / `_` 被 Markdown 转义。
    const math: string[] = [];
    const protectedJson = protectMathInJson(lowerEmbeddedComponents(serializeJson), math);
    const markdown = restoreMathText(markdownManager().serialize(protectedJson), math);
    // 数学公式逐字等价守卫：源 JSON 与最终 Markdown 中的公式数组必须完全一致，杜绝转义换形后静默写盘。
    const sourceMath: string[] = [];
    collectMathInJson(serializeJson, sourceMath);
    const outputMath: string[] = [];
    collectMathInText(markdown, outputMath);
    if (JSON.stringify(sourceMath) !== JSON.stringify(outputMath)) {
      return { ok: false, code: "ED_MARKDOWN_ROUNDTRIP_FAILED", message: "数学公式原文在往返中发生变化，已阻止写盘" };
    }
    const reparsed = parseMarkdownModel(markdown);
    const normalized = normalizeMarkdownSemantic(serializeJson);
    if (JSON.stringify(normalized) !== JSON.stringify(normalizeMarkdownSemantic(reparsed))) {
      return { ok: false, code: "ED_MARKDOWN_ROUNDTRIP_FAILED", message: "Markdown 语义往返校验失败，已阻止写盘" };
    }
    const body = normalizeMarkdownBlockSpacing(markdown);
    const head = frontMatter ? `---\n${frontMatter.replace(/\r\n?/g, "\n")}\n---\n\n` : "";
    const lfOutput = `${head}${body}`.replace(/\n+$/, "");
    const output = normalizeMarkdownEol(keepTrailingNewline ? `${lfOutput}\n` : lfOutput, eol);
    return { ok: true, markdown: output };
  } catch (error) {
    return {
      ok: false,
      code: "ED_MARKDOWN_SERIALIZE_FAILED",
      message: error instanceof Error ? error.message : "Markdown 序列化失败",
    };
  }
}

/**
 * 非活动 Markdown 会话的后台序列化：以会话内 HTML LogicalState 重建 JSON 后复用同一 Codec 守卫。
 * front matter 不随 HTML 往返，必须从磁盘原文显式保留；序列化失败时不返回可写盘候选。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-286
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SavedHtmlAndMarkdownSource | out=MarkdownSerializeResult | does_not=own_decision
 */
export function serializeMarkdownFromHtml(html: string, markdownSource = ""): MarkdownSerializeResult {
  try {
    const json = generateJSON(html, codecExtensions());
    const [frontMatter] = extractFrontMatter(markdownSource);
    json.attrs = {
      ...(json.attrs ?? {}),
      ...(frontMatter ? { frontMatter } : {}),
      markdownEol: detectMarkdownLineEnding(markdownSource),
      markdownTrailingNewline: hasMarkdownTrailingNewline(markdownSource),
    };
    return serializeMarkdownDocument(json);
  } catch (error) {
    return {
      ok: false,
      code: "ED_MARKDOWN_SERIALIZE_FAILED",
      message: error instanceof Error ? error.message : "Markdown 序列化失败",
    };
  }
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-287
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarkdownSourceText | out=ProseMirrorJsonContent | does_not=own_decision
 */
export function parseMarkdownToJSON(markdown: string): JSONContent {
  return parseMarkdownModel(markdown);
}
