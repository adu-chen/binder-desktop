import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as T } from "parse5";
import type { HtmlElementEntry, HtmlParseMap } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-162
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndPreviousParseMap | out=DeterministicHtmlParseMapWithStableSids | does_not=mutate_source_or_strip_scripts
 */

function isElement(node: T.Node): node is T.Element {
  return defaultTreeAdapter.isElementNode(node);
}

function getAttr(node: T.Element, name: string): string | null {
  const hit = node.attrs.find((a) => a.name.toLowerCase() === name.toLowerCase());
  return hit ? hit.value : null;
}

function nthOfType(node: T.Element): number {
  const parent = node.parentNode;
  if (!parent || !("childNodes" in parent)) return 1;
  let n = 0;
  for (const sibling of parent.childNodes) {
    if (isElement(sibling) && sibling.tagName === node.tagName) {
      n += 1;
      if (sibling === node) return n;
    }
  }
  return n || 1;
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-362
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceAndOffset | out=LineNumber | does_not=own_decision
 */
export function lineNumberAtOffset(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, lo);
}

function collectElements(
  root: T.Node,
  out: Array<{ node: T.Element; parent: T.Element | null; depth: number }>,
) {
  const seenOffsets = new Set<number>();
  const walk = (node: T.Node, parent: T.Element | null, depth: number) => {
    if (isElement(node)) {
      const loc = node.sourceCodeLocation;
      if (loc?.startTag && !seenOffsets.has(loc.startTag.startOffset)) {
        seenOffsets.add(loc.startTag.startOffset);
        out.push({ node, parent, depth });
        parent = node;
        depth += 1;
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) walk(child, parent, depth);
    }
    if (isElement(node) && node.tagName === "template") {
      const content = (node as T.Template).content;
      if (content) {
        for (const child of content.childNodes) walk(child, node, depth);
      }
    }
  };
  walk(root, null, 0);
}

function bucketKey(tag: string, path: string): string {
  return `${tag}\u0000${path}`;
}

function indexPrevious(previous: HtmlParseMap | null): {
  byBlockId: Map<string, HtmlElementEntry>;
  buckets: Map<string, HtmlElementEntry[]>;
  nextSid: number;
} {
  const byBlockId = new Map<string, HtmlElementEntry>();
  const buckets = new Map<string, HtmlElementEntry[]>();
  let maxSid = 0;
  if (previous) {
    for (const entry of previous.elements) {
      if (entry.sid > maxSid) maxSid = entry.sid;
      if (entry.blockId && !byBlockId.has(entry.blockId)) {
        byBlockId.set(entry.blockId, entry);
      }
      const key = bucketKey(entry.tag, entry.path);
      const list = buckets.get(key);
      if (list) list.push(entry);
      else buckets.set(key, [entry]);
    }
    for (const list of buckets.values()) {
      list.sort((a, b) => a.startTag[0] - b.startTag[0]);
    }
  }
  return { byBlockId, buckets, nextSid: maxSid + 1 };
}

function matchPreviousSid(
  candidate: Omit<HtmlElementEntry, "sid">,
  prevIndex: ReturnType<typeof indexPrevious>,
  usedSids: Set<number>,
): number | null {
  if (candidate.blockId) {
    const byId = prevIndex.byBlockId.get(candidate.blockId);
    if (byId && !usedSids.has(byId.sid)) {
      usedSids.add(byId.sid);
      return byId.sid;
    }
  }
  const bucket = prevIndex.buckets.get(bucketKey(candidate.tag, candidate.path));
  if (!bucket || bucket.length === 0) return null;
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < bucket.length; i++) {
    const item = bucket[i]!;
    if (usedSids.has(item.sid)) continue;
    const dist = Math.abs(item.startTag[0] - candidate.startTag[0]);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return null;
  const picked = bucket[bestIdx]!;
  usedSids.add(picked.sid);
  return picked.sid;
}

/**
 * 构建 `parse5` 源码定位映射（`HtmlParseMap`），跨编辑重建时保持未删改节点的 `sid` 稳定。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-363
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSource | out=HtmlParseMap | does_not=own_decision
 */
export function buildHtmlParseMap(
  source: string,
  version: number,
  previous: HtmlParseMap | null = null,
): HtmlParseMap {
  let errorCount = 0;
  const doc = parse(source, {
    sourceCodeLocationInfo: true,
    onParseError: () => {
      errorCount += 1;
    },
  });

  const collected: Array<{ node: T.Element; parent: T.Element | null; depth: number }> = [];
  collectElements(doc, collected);

  const lineStarts = buildLineStarts(source);
  const prevIndex = indexPrevious(previous);
  const usedSids = new Set<number>();
  let nextSid = prevIndex.nextSid;

  const nodeToSid = new Map<T.Element, number>();
  const nodeToPath = new Map<T.Element, string>();
  const elements: HtmlElementEntry[] = [];
  const bySid = new Map<number, HtmlElementEntry>();

  for (const { node, parent, depth } of collected) {
    const loc = node.sourceCodeLocation!;
    const startTag: [number, number] = [loc.startTag!.startOffset, loc.startTag!.endOffset];
    const endTag: [number, number] | null = loc.endTag
      ? [loc.endTag.startOffset, loc.endTag.endOffset]
      : null;
    const rangeEnd = endTag ? endTag[1] : Math.max(loc.endOffset, startTag[1]);
    const range: [number, number] = [startTag[0], rangeEnd];
    const inner: [number, number] = [startTag[1], endTag ? endTag[0] : rangeEnd];

    const seg =
      node.tagName === "html" || node.tagName === "head" || node.tagName === "body"
        ? node.tagName
        : `${node.tagName}:nth-of-type(${nthOfType(node)})`;
    const parentPath = parent ? nodeToPath.get(parent) ?? "" : "";
    const path = parentPath ? `${parentPath} > ${seg}` : seg;
    nodeToPath.set(node, path);

    const textNodes: Array<[number, number]> = [];
    for (const child of node.childNodes) {
      if (defaultTreeAdapter.isTextNode(child) && child.sourceCodeLocation) {
        textNodes.push([
          child.sourceCodeLocation.startOffset,
          child.sourceCodeLocation.endOffset,
        ]);
      }
    }

    const partial: Omit<HtmlElementEntry, "sid"> = {
      blockId: getAttr(node, "data-block-id"),
      tag: node.tagName,
      idAttr: getAttr(node, "id"),
      className: getAttr(node, "class") ?? "",
      bindTarget: getAttr(node, "data-binder-bind") ?? getAttr(node, "data-binder-data"),
      parentSid: parent ? (nodeToSid.get(parent) ?? null) : null,
      depth,
      path,
      range,
      startTag,
      endTag,
      inner,
      textNodes,
      line: lineNumberAtOffset(lineStarts, startTag[0]),
    };

    const matchedSid = matchPreviousSid(partial, prevIndex, usedSids);
    const sid = matchedSid ?? nextSid++;
    usedSids.add(sid);
    nodeToSid.set(node, sid);

    const full: HtmlElementEntry = { sid, ...partial };
    elements.push(full);
    bySid.set(sid, full);
  }

  return {
    version,
    elements,
    bySid,
    errorCount,
  };
}

/** 根据源码字符偏移查找覆盖它的最深层 HTML 元素。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-364
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ParseMapAndOffset | out=CoveringElementOrNull | does_not=own_decision
 */
export function findElementCoveringOffset(
  map: HtmlParseMap,
  offset: number,
): HtmlElementEntry | null {
  let best: HtmlElementEntry | null = null;
  for (const entry of map.elements) {
    if (entry.range[0] <= offset && offset <= entry.range[1]) {
      if (!best || entry.depth >= best.depth) {
        best = entry;
      }
    }
  }
  return best;
}

const ENTITY_RE = /&(?:#(\d+)|#x([0-9a-fA-F]+)|[a-zA-Z][a-zA-Z0-9]*);/y;

function entityUnits(entity: RegExpExecArray): number {
  const code = entity[1] ? parseInt(entity[1], 10) : entity[2] ? parseInt(entity[2], 16) : 0;
  return code > 0xffff ? 2 : 1;
}

/** 将 DOM 解码后的字符偏移转换为原始 HTML 文本节点内的源码偏移（处理 `&amp;` 等实体宽度）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-365
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ParseMapAndDecodedOffset | out=RawOffset | does_not=own_decision
 */
export function decodedOffsetToRaw(raw: string, decodedOffset: number): number {
  const target = Math.max(0, Math.floor(Number.isFinite(decodedOffset) ? decodedOffset : 0));
  let i = 0;
  let seen = 0;
  while (i < raw.length && seen < target) {
    ENTITY_RE.lastIndex = i;
    const entity = ENTITY_RE.exec(raw);
    if (entity) {
      i += entity[0].length;
      seen += entityUnits(entity);
      continue;
    }
    const astral = (raw.codePointAt(i) ?? 0) > 0xffff;
    i += astral ? 2 : 1;
    seen += astral ? 2 : 1;
  }
  return Math.min(i, raw.length);
}
