import { parseFragment, serialize } from "parse5";
import type { HtmlParseMap } from "../../../htmlUde";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-QUERY-ED-ED-EDIT-173
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=PrevAndNextHtmlSourceWithParseMaps | out=TextNodeHotPatchListOrNullForStructuralReload | does_not=mutate_source_or_parse_map
 */

export interface HtmlTextNodeHotPatch {
  sid: number;
  index: number;
  text: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

/** 把源码文本节点里的 HTML 实体还原为 DOM 文本（仅覆盖文本节点常见实体）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-082
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawHtmlText | out=DecodedHtmlText | does_not=own_decision
 */
export function decodeHtmlText(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g, (whole, dec, hex, named) => {
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    const value = NAMED_ENTITIES[String(named).toLowerCase()];
    return value === undefined ? whole : value;
  });
}

/**
 * 比较两版源码的 ParseMap，判断能否用 `set_text_node` 热补丁代替整页重载：
 * - 元素数量/顺序/sid/标签名/起始标签（含属性）必须完全一致；
 * - 每个元素的直接文本节点数量一致；
 * - `<script>/<style>` 内部内容必须一致（脚本或样式变化必须重载）；
 * - 至少存在一处文本节点差异。
 * 返回 `null` 表示存在结构性变化，调用方应回退全量重载。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-211
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PrevSourceAndNextSource | out=TextNodeHotPatchList | does_not=own_decision
 */
export function computeTextNodeHotPatches(
  prevSource: string,
  prevMap: HtmlParseMap,
  nextSource: string,
  nextMap: HtmlParseMap,
): HtmlTextNodeHotPatch[] | null {
  if (prevSource === nextSource) return [];
  if (prevMap.elements.length !== nextMap.elements.length) return null;
  const patches: HtmlTextNodeHotPatch[] = [];
  for (let i = 0; i < prevMap.elements.length; i += 1) {
    const prev = prevMap.elements[i]!;
    const next = nextMap.elements[i]!;
    if (prev.sid !== next.sid || prev.tag !== next.tag) return null;
    const prevStart = prevSource.slice(prev.startTag[0], prev.startTag[1]);
    const nextStart = nextSource.slice(next.startTag[0], next.startTag[1]);
    if (prevStart !== nextStart) return null;
    if (prev.textNodes.length !== next.textNodes.length) return null;
    if (prev.tag === "script" || prev.tag === "style") {
      const prevInner = prevSource.slice(prev.inner[0], prev.inner[1]);
      const nextInner = nextSource.slice(next.inner[0], next.inner[1]);
      if (prevInner !== nextInner) return null;
      continue;
    }
    for (let index = 0; index < prev.textNodes.length; index += 1) {
      const prevRaw = prevSource.slice(prev.textNodes[index]![0], prev.textNodes[index]![1]);
      const nextRaw = nextSource.slice(next.textNodes[index]![0], next.textNodes[index]![1]);
      if (prevRaw === nextRaw) continue;
      patches.push({ sid: next.sid, index, text: decodeHtmlText(nextRaw) });
    }
  }
  // 源码有变化但没定位到文本节点差异 → 属于未覆盖的结构/属性变化，保守回退重载。
  if (patches.length === 0) return null;
  return patches;
}

export interface HtmlFindMatch {
  offset: number;
  length: number;
  text: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 查找替换的纯函数匹配器（大小写/全词/计数）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-212
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceAndQuery | out=HtmlMatchList | does_not=own_decision
 */
export function findHtmlMatches(
  source: string,
  query: string,
  options?: { caseSensitive?: boolean; wholeWord?: boolean },
): HtmlFindMatch[] {
  if (!query) return [];
  const flags = options?.caseSensitive ? "g" : "gi";
  const pattern = options?.wholeWord
    ? `(?<![\\w\\u4e00-\\u9fa5])${escapeRegExp(query)}(?![\\w\\u4e00-\\u9fa5])`
    : escapeRegExp(query);
  const regex = new RegExp(pattern, flags);
  const matches: HtmlFindMatch[] = [];
  let hit: RegExpExecArray | null;
  while ((hit = regex.exec(source))) {
    matches.push({ offset: hit.index, length: hit[0].length, text: hit[0] });
    if (hit[0].length === 0) regex.lastIndex += 1;
  }
  return matches;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-213
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HaystackAndNeedle | out=OccurrenceCount | does_not=own_decision
 */
export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, cursor);
    if (at < 0) break;
    count += 1;
    cursor = at + needle.length;
  }
  return count;
}

/**
 * 为「替换当前项」构造唯一 oldText/newText：从命中处向两侧扩展上下文，
 * 直到该片段在整篇源码中唯一，避免 `str_replace` 因歧义被拒绝。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-214
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceAndReplacement | out=ReplaceSnippet | does_not=own_decision
 */
export function buildUniqueReplaceSnippet(
  source: string,
  offset: number,
  length: number,
  replacement: string,
): { oldText: string; newText: string } | null {
  for (let pad = 0; pad <= 96; pad += 8) {
    const from = Math.max(0, offset - pad);
    const to = Math.min(source.length, offset + length + pad);
    const snippet = source.slice(from, to);
    if (countOccurrences(source, snippet) !== 1) continue;
    const relative = offset - from;
    return {
      oldText: snippet,
      newText: `${snippet.slice(0, relative)}${replacement}${snippet.slice(relative + length)}`,
    };
  }
  return null;
}

/** 读取起始标签内联 style 中的某个属性值（用于格式按钮的 toggle 判定）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-215
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=StartTagAndProperty | out=StylePropertyValueOrNull | does_not=own_decision
 */
export function readInlineStyleValue(startTagRaw: string, property: string): string | null {
  const match = /\bstyle\s*=\s*("([^"]*)"|'([^']*)')/i.exec(startTagRaw);
  if (!match) return null;
  const styleText = match[2] ?? match[3] ?? "";
  for (const part of styleText.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    if (key === property.toLowerCase()) return part.slice(colon + 1).trim();
  }
  return null;
}

type P5Node = {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  parentNode?: P5Node | null;
  value?: string;
  namespaceURI?: string;
};

const HTML_NS = "http://www.w3.org/1999/xhtml";

function walkP5(node: P5Node, visit: (node: P5Node) => void): void {
  visit(node);
  for (const child of node.childNodes ?? []) walkP5(child, visit);
}

function cloneP5(node: P5Node): P5Node {
  return {
    nodeName: node.nodeName,
    ...(node.tagName ? { tagName: node.tagName } : {}),
    ...(node.attrs ? { attrs: node.attrs.map((attr) => ({ ...attr })) } : {}),
    ...(node.value !== undefined ? { value: node.value } : {}),
    ...(node.namespaceURI ? { namespaceURI: node.namespaceURI } : {}),
    childNodes: (node.childNodes ?? []).map((child) => cloneP5(child)),
  };
}

function collectTableRows(table: P5Node): P5Node[] {
  const rows: P5Node[] = [];
  walkP5(table, (node) => {
    if (node.tagName === "tr") rows.push(node);
  });
  return rows;
}

function makeCell(): P5Node {
  return { nodeName: "td", tagName: "td", attrs: [], childNodes: [], namespaceURI: HTML_NS };
}

/**
 * 画布表格增删行列：在表格 outerHTML 上做最小结构改动后序列化，
 * 由调用方用 `replace_element` 写回（仍走事务日志）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-216
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TableHtmlAndTableAction | out=MutatedTableHtml | does_not=own_decision
 */
export function mutateTableHtml(
  tableHtml: string,
  action: "addRow" | "delRow" | "addCol" | "delCol",
): string | null {
  const fragment = parseFragment(tableHtml) as unknown as P5Node;
  let table: P5Node | null = null;
  walkP5(fragment, (node) => {
    if (!table && node.tagName === "table") table = node;
  });
  if (!table) return null;
  const rows = collectTableRows(table);
  if (rows.length === 0) return null;
  if (action === "addRow") {
    const last = rows[rows.length - 1]!;
    const parent = last.parentNode;
    if (!parent) return null;
    const clone = cloneP5(last);
    walkP5(clone, (node) => {
      if (node.tagName === "td" || node.tagName === "th") node.childNodes = [];
    });
    parent.childNodes = [...(parent.childNodes ?? []), clone];
  } else if (action === "delRow") {
    if (rows.length <= 1) return null;
    const last = rows[rows.length - 1]!;
    const parent = last.parentNode;
    if (!parent?.childNodes) return null;
    parent.childNodes = parent.childNodes.filter((child) => child !== last);
  } else if (action === "addCol") {
    for (const row of rows) {
      row.childNodes = [...(row.childNodes ?? []), makeCell()];
    }
  } else {
    let removed = 0;
    for (const row of rows) {
      const cells = (row.childNodes ?? []).filter(
        (child) => child.tagName === "td" || child.tagName === "th",
      );
      const last = cells[cells.length - 1];
      if (last) {
        row.childNodes = (row.childNodes ?? []).filter((child) => child !== last);
        removed += 1;
      }
    }
    if (removed === 0) return null;
  }
  return serialize(fragment as never);
}

/** ED-HTML-2-3：链接地址校验（空串表示取消链接）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-217
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LinkHrefValue | out=ValidatedHrefOrNull | does_not=own_decision
 */
export function validateLinkHref(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|mailto:|#|\.{0,2}\/)/i.test(trimmed)) return null;
  return "链接仅支持 http(s)://、mailto:、#锚点 或 ./ 相对路径";
}

/** ED-HTML-2-3：工作区相对图片路径校验。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-218
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AssetPathValue | out=ValidatedAssetPathOrNull | does_not=own_decision
 */
export function validateWorkspaceAssetPath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "路径不能为空";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return "只接受工作区相对路径，不接受协议地址";
  if (trimmed.startsWith("/")) return "只接受工作区相对路径，不接受绝对路径";
  if (/["'<>\n\r]/.test(trimmed)) return "路径不能包含引号/尖括号/换行";
  return null;
}

/** 读取起始标签内某个属性的原始值（不解析实体）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-219
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=StartTagAndAttributeName | out=AttributeValueOrNull | does_not=own_decision
 */
export function readAttributeValue(startTagRaw: string, name: string): string | null {
  const regex = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i");
  const match = regex.exec(startTagRaw);
  return match ? (match[2] ?? match[3] ?? "") : null;
}

/** 把文档相对目录与 HTML 内相对引用合成为工作区相对路径（拒绝越界 `..`）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-220
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocRelPathAndReference | out=WorkspaceRelativePathOrNull | does_not=own_decision
 */
export function resolveWorkspaceRelativePath(docRelPath: string, reference: string): string | null {
  const ref = reference.trim();
  if (!ref || /^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("/")) return null;
  const baseParts = docRelPath.split("/").slice(0, -1);
  const parts = [...baseParts];
  for (const segment of ref.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join("/");
}
