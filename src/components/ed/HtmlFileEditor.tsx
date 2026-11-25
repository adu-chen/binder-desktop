import { createContext, useContext, useEffect, useState } from "react";
import { Node as TiptapNode, type Editor } from "@tiptap/core";
import { DOMParser as PMParser, DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { history } from "@tiptap/pm/history";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { openDocument } from "../../services/edService";
import { closeEmbeddedComponent, openHtmlPreview } from "../../services/prvService";
import { inspectHtmlSource, patchHtmlSource, type ProtectedIsland } from "./htmlSourceCodec";

export const HtmlPreviewSettings = createContext({ running: true, revision: 0 });

type Preview = Awaited<ReturnType<typeof openHtmlPreview>> | { error: string } | null;
type InspectedSource = ReturnType<typeof inspectHtmlSource>;
type Prose = InspectedSource["before"];

function message(error: unknown) {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

function HtmlPreview({ path, source }: {
  path: string;
  source: string;
}) {
  const [preview, setPreview] = useState<Preview>(null);
  useEffect(() => {
    let disposed = false;
    let id: string | undefined;
    const release = (sessionId: string) => {
      void closeEmbeddedComponent(sessionId).catch(error => console.warn("HTML 预览会话关闭失败", error));
    };
    void openHtmlPreview(path, source).then(session => {
      if (disposed) release(session.id);
      else {
        id = session.id;
        setPreview(session);
      }
    }).catch(error => {
      if (!disposed) setPreview({ error: message(error) });
    });
    return () => {
      disposed = true;
      if (id) release(id);
    };
  }, [path, source]);

  if (!preview) return <p role="status">正在加载 HTML 预览…</p>;
  if ("error" in preview) return <p role="alert">{preview.error}</p>;
  return <>
    {preview.scriptStatus === "unsupported" && <p role="status">当前平台仅支持静态 HTML 预览。</p>}
    <iframe title="HTML 交互预览" src={preview.url} sandbox={preview.scriptStatus === "enabled" ? "allow-scripts" : ""}
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'" referrerPolicy="no-referrer" />
  </>;
}

type SourceBlock = Prose[number];
type Original = { block: SourceBlock; canonical: HTMLElement };
type Projection = {
  path: string; source: string; model: InspectedSource; originals: Map<string, Original>;
  proseGroups: Prose[]; islands: ProtectedIsland[];
  marked: boolean; token: string; trailingParagraph?: string;
};
const projections = new WeakMap<Editor, Projection>();
const atomName = "htmlFilePreview";

function PreviewBlock({ editor, node }: NodeViewProps) {
  const projection = projections.get(editor);
  const { running, revision } = useContext(HtmlPreviewSettings);
  const islandIndex = Number(node.attrs.islandIndex ?? 0);
  const previewSource = projection?.islands[islandIndex]?.preview ?? projection?.model.preview ?? null;
  if (!projection || previewSource === null) return <NodeViewWrapper />;
  const sourceOnly = !projection.originals.size && projection.model.protectedStart === undefined;
  return <NodeViewWrapper contentEditable={false} className="ed-html-preview">
    {sourceOnly && <p>此页面整体运行，可在「视图 → 源码」中编辑。</p>}
    {running ? <HtmlPreview key={`${revision}-${islandIndex}`} path={projection.path} source={previewSource} />
      : <p role="status">预览已停止</p>}
  </NodeViewWrapper>;
}

export const HtmlFilePreviewNode = TiptapNode.create({
  name: atomName, group: "block", atom: true, isolating: true, selectable: false,
  addAttributes() {
    return {
      token: { default: null, rendered: false },
      islandIndex: { default: 0, rendered: false },
    };
  },
  renderHTML() { return ["div", { contenteditable: "false" }, "交互预览"]; },
  addNodeView() {
    return ReactNodeViewRenderer(PreviewBlock, {
      // A fresh file or explicit reload gets its own session and script permission.
      update: ({ oldNode, newNode }) =>
        oldNode.attrs.token === newNode.attrs.token && oldNode.attrs.islandIndex === newNode.attrs.islandIndex,
    });
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({ filterTransaction(tr) {
      if (!tr.docChanged || tr.getMeta("allowProtectedMutation")) return true;
      const projection = projections.get(editor);
      if (!projection) return true;
      if (!projection.originals.size && projection.model.protectedStart === undefined) return false;
      const expected = projection.token;
      const expectedCount = projection.islands.length;
      const seenIndices: number[] = [];
      let invalid = false;
      tr.doc.descendants((node, _pos, parent) => {
        if (node.type.name === atomName) {
          seenIndices.push(Number(node.attrs.islandIndex ?? 0));
          invalid ||= parent !== tr.doc || node.attrs.token !== expected;
        }
      });
      if (invalid || seenIndices.length !== expectedCount) return false;
      return seenIndices.every((idx, pos) => idx === pos);
    } })];
  },
});

function renderedBlock(editor: Editor, node: PMNode): HTMLElement {
  const el = DOMSerializer.fromSchema(editor.schema).serializeNode(node) as HTMLElement;
  for (const item of [el, ...el.querySelectorAll("[data-block-id]")]) item.removeAttribute("data-block-id");
  return el;
}

function sourceElement(raw: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = raw;
  return template.content.firstElementChild as HTMLElement;
}

export function loadHtmlProjection(editor: Editor, path: string, source: string) {
  const model = inspectHtmlSource(source);
  const originals = new Map<string, Original>();
  const token = crypto.randomUUID();
  let marked = false;
  const parse = (block: SourceBlock) => {
    const element = sourceElement(source.slice(block.start, block.end));
    marked ||= element.hasAttribute("data-binder-editable");
    const host = element.ownerDocument.createElement("div");
    const outer = element.ownerDocument.createElement(block.tag === "small" ? "p" : block.tag);
    outer.append(...Array.from(element.childNodes));
    // Only prose identified by the source parser enters the host. Keep formatting;
    // file-owned IDs, event handlers and editor metadata never enter its DOM.
    outer.style.textAlign = element.style.textAlign;
    for (const child of outer.querySelectorAll("*")) {
      for (const attr of Array.from(child.attributes)) {
        const keep = attr.name === "style" || (child.tagName === "A" && attr.name === "href")
          || (["TD", "TH"].includes(child.tagName) && ["colspan", "rowspan"].includes(attr.name))
          || (child.tagName === "OL" && attr.name === "start");
        if (!keep) child.removeAttribute(attr.name);
      }
    }
    if (element.tagName === "OL" && element.hasAttribute("start")) outer.setAttribute("start", element.getAttribute("start")!);
    host.append(outer);
    const node = PMParser.fromSchema(editor.schema).parse(host).firstChild!;
    const blockId = crypto.randomUUID();
    const numbered = node.type.create({ ...node.attrs, blockId }, node.content, node.marks);
    originals.set(blockId, { block, canonical: renderedBlock(editor, numbered) });
    return numbered.toJSON();
  };
  const proseGroups: Prose[] = "proseGroups" in model && model.proseGroups
    ? model.proseGroups
    : model.preview !== null
      ? [model.before, model.after]
      : [model.before];
  const islands: ProtectedIsland[] = "islands" in model && model.islands
    ? model.islands
    : model.preview !== null
      ? [{
          start: model.protectedStart ?? source.length,
          end: model.protectedEnd ?? source.length,
          preview: model.preview,
        }]
      : [];
  const content: Record<string, unknown>[] = [];
  for (let i = 0; i < proseGroups.length; i++) {
    content.push(...proseGroups[i].map(parse));
    if (i < islands.length) {
      content.push({ type: atomName, attrs: { token, islandIndex: i } });
    }
  }
  resetEditorHistory(editor);
  const projection: Projection = { path, source, model, originals, proseGroups, islands, marked, token };
  projections.set(editor, projection);
  if (!content.length) content.push({ type: "paragraph" });
  editor.chain().setMeta("allowProtectedMutation", true).setMeta("addToHistory", false)
    .setContent({ type: "doc", content }, { emitUpdate: false }).run();
  const tail = editor.state.doc.lastChild;
  if (tail?.type.name === "paragraph" && !tail.content.size && !originals.has(tail.attrs.blockId)) {
    projection.trailingParagraph = tail.attrs.blockId;
  }
}

// Undo steps refer to positions in one source document. Retain other editor plugin states.
const historyKey = history().spec.key!;
export function resetEditorHistory(editor: Editor) {
  const state = editor.state;
  const plugin = historyKey.get(state);
  if (!plugin) return;
  const withoutHistory = state.reconfigure({ plugins: state.plugins.filter(item => item !== plugin) });
  editor.view.updateState(withoutHistory.reconfigure({ plugins: state.plugins }));
}

export function clearHtmlProjection(editor: Editor) {
  if (projections.delete(editor)) resetEditorHistory(editor);
}

function texts(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

function writeBlock(element: HTMLElement, original: Original, source: string) {
  const { block, canonical } = original;
  const raw = source.slice(block.start, block.end);
  if (canonical.isEqualNode(element)) return raw;
  const comparable = canonical.cloneNode(true) as HTMLElement;
  const previous = texts(comparable), current = texts(element);
  if (previous.length === current.length && previous.length === block.fields.length) {
    const changes = previous.flatMap((text, i) => text.data !== current[i].data ? [i] : []);
    previous.forEach((text, i) => { text.data = current[i].data; });
    if (comparable.isEqualNode(element)) {
      const fields = block.fields.map(field => ({ ...field, start: field.start - block.start, end: field.end - block.start }));
      return patchHtmlSource(raw, fields, Object.fromEntries(changes.map(i => [fields[i].start, current[i].data])));
    }
  }
  // Preserve the source element's class, language and explicit editing boundary.
  // Only a heading/paragraph command changes its tag; <small> uses a paragraph in PM.
  const sameType = canonical.tagName === element.tagName;
  if (sameType && canonical.cloneNode(false).isEqualNode(element.cloneNode(false))) {
    return source.slice(block.start, block.innerStart) + element.innerHTML + source.slice(block.innerEnd, block.end);
  }
  const shell = sourceElement(raw);
  const out = sameType ? shell : document.createElement(element.tagName.toLowerCase());
  if (!sameType) for (const attr of Array.from(shell.attributes)) out.setAttribute(attr.name, attr.value);
  for (const name of new Set([...canonical.getAttributeNames(), ...element.getAttributeNames()])) {
    if (name === "style" || canonical.getAttribute(name) === element.getAttribute(name)) continue;
    if (element.hasAttribute(name)) out.setAttribute(name, element.getAttribute(name)!);
    else out.removeAttribute(name);
  }
  for (const property of Array.from(canonical.style)) {
    if (!element.style.getPropertyValue(property)) out.style.removeProperty(property);
  }
  for (const property of Array.from(element.style)) out.style.setProperty(property, element.style.getPropertyValue(property));
  out.innerHTML = element.innerHTML;
  return out.outerHTML;
}

/** Merge only the editable element slots; all intervening source (including scripts and comments) stays verbatim. */
export function serializeHtmlProjection(editor: Editor, path: string): string {
  const projection = projections.get(editor);
  if (!projection || projection.path !== path) throw new Error("HTML 正文尚未绑定到当前文件");
  const { source, model, originals, proseGroups, islands, marked, trailingParagraph } = projection;
  const groups: PMNode[][] = proseGroups.map(() => []);
  let groupIndex = 0;
  editor.state.doc.forEach(node => {
    if (node.type.name === atomName) {
      groupIndex = Math.min(groupIndex + 1, groups.length - 1);
    } else {
      groups[groupIndex].push(node);
    }
  });
  const patches: { from: number; to: number; html: string }[] = [];
  function merge(slots: Prose, nodes: PMNode[], anchor: number | undefined) {
    const output = slots.map(() => "");
    let cursor = 0, pending = "";
    for (const node of nodes) {
      if (node.attrs.blockId === trailingParagraph && node.type.name === "paragraph" && !node.content.size) continue;
      const original = originals.get(node.attrs.blockId);
      const el = renderedBlock(editor, node);
      if (marked && !original) el.setAttribute("data-binder-editable", "");
      const index = original ? slots.indexOf(original.block) : -1;
      const html = original ? writeBlock(el, original, source) : el.outerHTML;
      if (index >= cursor) {
        output[index] = pending + html;
        pending = "";
        cursor = index + 1;
      } else pending += html;
    }
    if (slots.length) {
      output[Math.max(0, cursor - 1)] += pending;
      slots.forEach((slot, i) => patches.push({ from: slot.start, to: slot.end, html: output[i] }));
    } else if (pending && anchor !== undefined) patches.push({ from: anchor, to: anchor, html: pending });
  }
  for (let i = 0; i < proseGroups.length; i++) {
    const anchor = i < islands.length
      ? islands[i].start
      : (islands[i - 1]?.end ?? model.protectedEnd ?? model.protectedStart);
    merge(proseGroups[i], groups[i] ?? [], anchor);
  }
  let result = source;
  for (const patch of patches.sort((a, b) => b.from - a.from)) result = result.slice(0, patch.from) + patch.html + result.slice(patch.to);
  return result;
}

export function LegacyHtmlDraft({ path, source, dirty }: { path: string; source: string; dirty: boolean }) {
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!dirty) void openDocument(path).catch(error => setNotice(message(error)));
  }, [path, dirty]);
  return <div className="editor-host ed-html-host">
    <p role="alert">旧版富文本草稿已保留。复制所需内容后，可从磁盘重新打开完整 HTML。</p>
    <button onClick={() => {
      if (!dirty || window.confirm("重新打开会放弃此旧版草稿。继续吗？")) void openDocument(path).catch(error => setNotice(message(error)));
    }}>从磁盘重新打开</button>
    <textarea className="editor-source-view" aria-label="旧版 HTML 草稿" readOnly value={source} />
    {notice && <p role="status">{notice}</p>}
  </div>;
}
