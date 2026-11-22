import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as HtmlTree } from "parse5";

type TextStyle = "strong" | "em" | "code";
type TextRange = { start: number; end: number; value: string; styles: TextStyle[] };

type ProseBlock = {
  tag: string;
  innerStart: number;
  innerEnd: number;
  start: number;
  end: number;
  fields: TextRange[];
};

const PROSE = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "small"]);
const INLINE = new Map<string, TextStyle | null>([
  ["strong", "strong"], ["b", "strong"], ["em", "em"], ["i", "em"], ["code", "code"], ["span", null], ["u", null], ["s", null], ["del", null], ["mark", null], ["sub", null], ["sup", null], ["a", null], ["br", null],
]);
const RESOURCES = new Set(["script", "style", "template", "link"]);

function elements(node: HtmlTree.ParentNode): HtmlTree.Element[] {
  return node.childNodes.filter(defaultTreeAdapter.isElementNode);
}

function hasAttr(node: HtmlTree.Element, name: string): boolean {
  return node.attrs.some(attr => attr.name === name);
}

const STRUCTURE = new Set(["ul", "ol", "li", "blockquote", "pre", "table", "thead", "tbody", "tr", "th", "td"]);
const BLOCKS = new Set([...PROSE, "ul", "ol", "blockquote", "pre", "table"]);

function proseFields(node: HtmlTree.Element, styles: TextStyle[] = []): TextRange[] | null {
  const fields: TextRange[] = [];
  for (const child of node.childNodes) {
    if (defaultTreeAdapter.isTextNode(child) && child.sourceCodeLocation) {
      const { startOffset: start, endOffset: end } = child.sourceCodeLocation;
      fields.push({ start, end, value: child.value, styles });
    } else if (defaultTreeAdapter.isElementNode(child) && (INLINE.has(child.tagName) || STRUCTURE.has(child.tagName) || PROSE.has(child.tagName))
        && !child.attrs.some(attr => attr.name === "id" || attr.name.startsWith("on"))) {
      const style = INLINE.get(child.tagName);
      const nested = proseFields(child, style ? [...styles, style] : styles);
      if (!nested && child.tagName !== "br") return null;
      fields.push(...(nested ?? []));
    } else {
      return null;
    }
  }
  const location = node.sourceCodeLocation;
  if (!fields.length && location?.startTag && location.endTag) {
    fields.push({ start: location.startTag.endOffset, end: location.startTag.endOffset, value: "", styles });
  }
  return fields.length ? fields : null;
}

function asProse(node: HtmlTree.Element): ProseBlock | null {
  if (!BLOCKS.has(node.tagName) ||
      node.attrs.some(attr => attr.name === "id" || attr.name.startsWith("on") || attr.name === "hidden")) {
    return null;
  }
  const loc = node.sourceCodeLocation;
  const fields = proseFields(node);
  if (!loc?.startTag || !loc?.endTag || !fields) return null;
  return {
    tag: node.tagName, start: loc.startOffset, end: loc.endOffset,
    innerStart: loc.startTag.endOffset, innerEnd: loc.endTag.startOffset,
    fields,
  };
}

/**
 * @GOV
 * codes: BR-ED-DATA-010-DATA-ED-ED-EDIT-027
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-ED-DATA-010
 * boundary: in=HtmlDiskSource | out=LocatedHtmlProseAndIsolatedPreviewSource
 */
export function inspectHtmlSource(source: string) {
  const html = elements(parse(source, { sourceCodeLocationInfo: true })).find(node => node.tagName === "html");
  const body = html && elements(html).find(node => node.tagName === "body");
  if (!body) return { before: [], after: [], preview: source };
  const children = elements(body).filter(node => !RESOURCES.has(node.tagName));
  const root = children.length === 1 && children[0].tagName === "main" ? children[0] : body;
  const visible = elements(root).filter(node => !RESOURCES.has(node.tagName));
  const marked = visible.filter(node => hasAttr(node, "data-binder-editable"));
  const explicitlyBound = visible.some(node => hasAttr(node, "data-binder-component"));
  const hasCanvas = visible.some(node => node.tagName === "canvas");
  const candidates = visible.map(node => marked.length && !marked.includes(node) ? null : asProse(node));
  const head = html && elements(html).find(node => node.tagName === "head");
  const hasHeadScript = head && elements(head).some(node => node.tagName === "script");
  const hasPageScript = hasHeadScript || [...elements(root), ...elements(body)].some(node => node.tagName === "script");
  if (hasPageScript && !marked.length && !explicitlyBound && !hasCanvas) {
    return { before: [], after: [], preview: source };
  }
  const firstProtected = candidates.indexOf(null);
  const lastProtected = candidates.lastIndexOf(null);
  const hasUnwrappedText = root.childNodes.some(node => defaultTreeAdapter.isTextNode(node) && node.value.trim());
  if (hasUnwrappedText || (!marked.length && !explicitlyBound && !hasCanvas && firstProtected !== -1) ||
      (firstProtected !== -1 && candidates.slice(firstProtected + 1, lastProtected).some(Boolean))) {
    return { before: [], after: [], preview: source };
  }

  const isProse = (block: ProseBlock | null): block is ProseBlock => block !== null;
  const before = candidates.slice(0, firstProtected === -1 ? candidates.length : firstProtected).filter(isProse);
  const after = firstProtected === -1 ? [] : candidates.slice(lastProtected + 1).filter(isProse);
  const allProse = [...before, ...after];
  const protectedStart = visible[firstProtected]?.sourceCodeLocation?.startOffset;
  const protectedEnd = visible[lastProtected]?.sourceCodeLocation?.endOffset;
  if (!allProse.length) {
    if (hasCanvas || explicitlyBound) return { before, after, preview: source, protectedStart, protectedEnd };
    if (!visible.length && !hasPageScript && !elements(root).length) {
      return { before, after, preview: null, protectedStart: root.sourceCodeLocation?.startTag?.endOffset ?? source.length };
    }
    return { before, after, preview: source };
  }
  if (firstProtected === -1 && !elements(root).some(node => RESOURCES.has(node.tagName)) &&
      !elements(body).some(node => RESOURCES.has(node.tagName))) {
    return { before, after, preview: null };
  }

  let preview = source;
  for (const block of [...allProse].reverse()) {
    preview = preview.slice(0, block.start) + "<template data-binder-preview-prose></template>" + preview.slice(block.end);
  }
  return { before, after, preview, protectedStart, protectedEnd: protectedEnd ?? allProse[allProse.length - 1].end };
}

/** Replace only the original values of changed text nodes. */
export function patchHtmlSource(source: string, ranges: TextRange[], values: Record<number, string>) {
  let result = source;
  for (const range of [...ranges].sort((a, b) => b.start - a.start)) {
    const value = values[range.start];
    if (value === undefined || value === range.value) continue;
    const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    result = result.slice(0, range.start) + escaped + result.slice(range.end);
  }
  return result;
}
