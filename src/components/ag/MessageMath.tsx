import { createElement, Fragment, memo, useMemo, type ReactNode } from "react";
import katex from "katex";

export type DisplayMathSegment =
  | { kind: "markdown"; text: string }
  | { kind: "math_display"; tex: string };

const ALLOWED_TAGS = new Set([
  "span", "math", "semantics", "mrow", "mi", "mo", "mn", "msup", "msub", "msubsup",
  "mfrac", "msqrt", "mroot", "mtable", "mtr", "mtd", "mtext", "mspace", "mover",
  "munder", "munderover", "mstyle", "mpadded", "menclose", "annotation", "svg",
  "path", "line", "rect", "g", "use", "defs", "clippath",
]);

function parseInlineStyle(raw: string): Record<string, string> {
  const style: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const idx = part.indexOf(":");
    if (idx <= 0) continue;
    const prop = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!prop || !val || /url\s*\(|expression\s*\(/i.test(val)) continue;
    const camel = prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    style[camel] = val;
  }
  return style;
}

const ATTR_MAP: Record<string, string> = {
  class: "className",
  "aria-hidden": "aria-hidden",
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  strokewidth: "strokeWidth",
  fillrule: "fillRule",
  cliprule: "clipRule",
};

function domNodeToReact(node: ChildNode, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) return el.textContent;

  const props: Record<string, unknown> = { key };
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("on") || name === "href" || name === "src") continue;
    if (name === "style") {
      props.style = parseInlineStyle(attr.value);
      continue;
    }
    const mapped = ATTR_MAP[name] ?? attr.name;
    props[mapped] = attr.value;
  }
  const children: ReactNode[] = [];
  let idx = 0;
  for (const child of Array.from(el.childNodes)) {
    const rendered = domNodeToReact(child, `${key}-${idx}`);
    if (rendered !== null && rendered !== undefined) children.push(rendered);
    idx += 1;
  }
  return createElement(tag, props, children.length > 0 ? children : undefined);
}

/** 安全渲染 KaTeX：DOMParser 转 React 元素，零 dangerouslySetInnerHTML。 */
export const MathFormula = memo(function MathFormula({
  tex,
  display,
}: {
  tex: string;
  display: boolean;
}) {
  const rendered = useMemo(() => {
    const trimmed = tex.trim();
    if (!trimmed) return null;
    try {
      const html = katex.renderToString(trimmed, {
        displayMode: display,
        throwOnError: false,
        strict: "ignore",
        trust: false,
        maxSize: 50,
        maxExpand: 500,
      });
      if (typeof DOMParser === "undefined") return null;
      const doc = new DOMParser().parseFromString(html, "text/html");
      const nodes: ReactNode[] = [];
      let idx = 0;
      for (const child of Array.from(doc.body.childNodes)) {
        const reactNode = domNodeToReact(child, `k-${idx}`);
        if (reactNode !== null) nodes.push(reactNode);
        idx += 1;
      }
      return nodes;
    } catch {
      return null;
    }
  }, [tex, display]);

  if (!rendered) {
    return (
      <span className={display ? "msg-math-fallback msg-math-block" : "msg-math-fallback"}>
        {display ? `$$${tex}$$` : `$${tex}$`}
      </span>
    );
  }

  return display ? (
    <div className="msg-math-block" data-tex={tex} data-tex-display="true">
      {rendered}
    </div>
  ) : (
    <span className="msg-math-inline" data-tex={tex} data-tex-display="false">
      {rendered}
    </span>
  );
});

/**
 * 将不含围栏代码块的 Markdown 片段按块级数学公式（$$...$$ / \[...\]）切分；
 * 仅在流式落定（streaming === false）时调用，避免流式半截公式闪红报错。
 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-013
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=SourceText | out=DisplayMathSegmentList | does_not=own_decision
 */
export function splitDisplayMathSegments(source: string): DisplayMathSegment[] {
  if (!source.includes("$$") && !source.includes("\\[")) {
    return [{ kind: "markdown", text: source }];
  }
  const segments: DisplayMathSegment[] = [];
  const lines = source.split("\n");
  let mdBuffer: string[] = [];
  let inFence: { ch: "`" | "~"; len: number } | null = null;

  const flushMd = () => {
    if (mdBuffer.length > 0) {
      segments.push({ kind: "markdown", text: mdBuffer.join("\n") });
      mdBuffer = [];
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as "`" | "~";
      if (!inFence) {
        inFence = { ch, len: marker.length };
      } else if (inFence.ch === ch && marker.length >= inFence.len && line.trim().length === marker.length) {
        inFence = null;
      }
      mdBuffer.push(line);
      i += 1;
      continue;
    }

    if (!inFence) {
      const singleLineDollar = line.match(/^\s*\$\$(.+?)\$\$\s*$/);
      if (singleLineDollar) {
        flushMd();
        segments.push({ kind: "math_display", tex: singleLineDollar[1].trim() });
        i += 1;
        continue;
      }
      const singleLineBracket = line.match(/^\s*\\\[(.+?)\\\]\s*$/);
      if (singleLineBracket) {
        flushMd();
        segments.push({ kind: "math_display", tex: singleLineBracket[1].trim() });
        i += 1;
        continue;
      }
      if (/^\s*\$\$\s*$/.test(line) || /^\s*\\\[\s*$/.test(line)) {
        const closingRe = line.includes("$$") ? /^\s*\$\$\s*$/ : /^\s*\\\]\s*$/;
        let end = i + 1;
        while (end < lines.length && !closingRe.test(lines[end])) {
          end += 1;
        }
        if (end < lines.length) {
          flushMd();
          segments.push({
            kind: "math_display",
            tex: lines.slice(i + 1, end).join("\n").trim(),
          });
          i = end + 1;
          continue;
        }
      }
    }

    mdBuffer.push(line);
    i += 1;
  }
  flushMd();
  return segments.length > 0 ? segments : [{ kind: "markdown", text: source }];
}

/** 渲染文本节点中的行内公式（$...$ 与 \(...\)）；跳过纯货币数字如 $100。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-014
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=InlineMathText | out=RenderedInlineMathNode | does_not=own_decision
 */
export function renderInlineMathText(text: string): ReactNode {
  if (!text.includes("$") && !text.includes("\\(")) return text;
  const re = /(?:\\\((\S(?:.*?)\S|\S)\\\)|\$(?!\s)([^$\n]+?)(?<!\s)\$)/g;
  const parts: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = re.exec(text)) !== null) {
    const tex = match[1] ?? match[2];
    // 排除纯数字货币如 $100 与 $200 误拼成公式
    if (!tex || /^\d[\d,.\s]*$/.test(tex)) continue;
    if (match.index > cursor) {
      parts.push(<Fragment key={`t-${index}`}>{text.slice(cursor, match.index)}</Fragment>);
    }
    parts.push(<MathFormula key={`m-${index}`} tex={tex} display={false} />);
    cursor = match.index + match[0].length;
    index += 1;
  }

  if (index === 0) return text;
  if (cursor < text.length) {
    parts.push(<Fragment key="tail">{text.slice(cursor)}</Fragment>);
  }
  return <>{parts}</>;
}

/** 复制拦截器：选区包含 KaTeX 公式时自动还原为 $...$ / $$...$$ TeX 源码。 */
/**
 * @GOV
 * codes:    BR-AG-UI-001-EFFECT-AG-AG-TURN-111
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=ClipboardEvent | out=CopiedKatexTex | effect=memory | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function handleCopyKatexAsTex(event: React.ClipboardEvent<HTMLElement>): void {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
  const container = event.currentTarget;
  if (!container.querySelector("[data-tex]")) return;

  const range = selection.getRangeAt(0);
  const fragment = range.cloneContents();
  const wrapper = document.createElement("div");
  wrapper.appendChild(fragment);

  const mathEls = wrapper.querySelectorAll<HTMLElement>("[data-tex]");
  if (mathEls.length === 0) {
    // 选区完全落在单个公式内部
    const ancestor = range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer.closest<HTMLElement>("[data-tex]")
      : range.commonAncestorContainer.parentElement?.closest<HTMLElement>("[data-tex]");
    if (!ancestor) return;
    const tex = ancestor.getAttribute("data-tex") ?? "";
    const isDisplay = ancestor.getAttribute("data-tex-display") === "true";
    if (!tex) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", isDisplay ? `$$${tex}$$` : `$${tex}$`);
    return;
  }

  for (const el of Array.from(mathEls)) {
    const tex = el.getAttribute("data-tex") ?? "";
    const isDisplay = el.getAttribute("data-tex-display") === "true";
    el.replaceWith(document.createTextNode(isDisplay ? `$$${tex}$$` : `$${tex}$`));
  }
  event.preventDefault();
  event.clipboardData.setData("text/plain", wrapper.textContent ?? "");
}
