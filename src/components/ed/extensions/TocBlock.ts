import { Node, mergeAttributes } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

export interface TocEntry {
  level: number;
  text: string;
}

export interface TocBlockOptions {
  HTMLAttributes: Record<string, unknown>;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    tocBlock: {
      insertTocBlock: (attrs?: { tocTitle?: string; maxLevel?: number }) => ReturnType;
      refreshTocBlocks: () => ReturnType;
    };
  }
}

export function clampTocLevel(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 3;
  return Math.max(1, Math.min(6, Math.round(num)));
}

export function parseTocEntriesJson(raw: string | null | undefined): TocEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { level?: unknown; text?: unknown } => Boolean(item && typeof item === "object"))
      .map((item) => ({
        level: clampTocLevel(item.level ?? 1),
        text: typeof item.text === "string" ? item.text.trim() : "",
      }))
      .filter((item) => Boolean(item.text));
  } catch {
    return [];
  }
}

/** 从 ProseMirror 文档提取不超过 maxLevel 的标题列表，供手动插入或“刷新目录”复用。 */
export function extractTocEntries(doc: PMNode, maxLevel = 3): TocEntry[] {
  const max = clampTocLevel(maxLevel);
  const entries: TocEntry[] = [];
  doc.descendants((node) => {
    if (node.type.name === "heading") {
      const level = clampTocLevel(node.attrs?.level ?? 1);
      const text = node.textContent.trim();
      if (text && level <= max) {
        entries.push({ level, text });
      }
      return false;
    }
    return true;
  });
  return entries;
}

function parseEntriesFallback(el: HTMLElement, tocTitle: string): TocEntry[] {
  const list: TocEntry[] = [];
  for (const child of Array.from(el.children)) {
    const text = child.textContent?.trim() ?? "";
    if (!text || text === tocTitle || text === "暂无标题") continue;
    const levelAttr = child.getAttribute("data-level");
    list.push({
      level: levelAttr ? clampTocLevel(levelAttr) : 1,
      text,
    });
  }
  return list;
}

/**
 * 原生 OOXML 目录节点（`<w:sdt>` TOC 字段 · BR-DOC-DATA-002）。
 * 打开文档时仅静态还原既有条目，绝不自动改写文档造成假脏态；仅在用户显式点击“刷新目录”时更新。
 */
export const TocBlock = Node.create<TocBlockOptions>({
  name: "tocBlock",
  group: "block",
  atom: true,
  selectable: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      tocTitle: {
        default: "目录",
        parseHTML: (el) => el.getAttribute("data-toc-title")?.trim() || "目录",
      },
      maxLevel: {
        default: 3,
        parseHTML: (el) =>
          clampTocLevel(el.getAttribute("data-max-level") ?? el.getAttribute("data-toc-max-level") ?? 3),
      },
      entriesJson: {
        default: "[]",
        parseHTML: (el) => {
          const raw = el.getAttribute("data-entries-json") ?? el.getAttribute("data-toc-entries");
          if (raw) return JSON.stringify(parseTocEntriesJson(raw));
          const title = el.getAttribute("data-toc-title")?.trim() || "目录";
          return JSON.stringify(parseEntriesFallback(el as HTMLElement, title));
        },
      },
      docxIndex: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-docx-index"),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toc"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const tocTitle = String(node.attrs.tocTitle ?? "目录") || "目录";
    const maxLevel = clampTocLevel(node.attrs.maxLevel ?? 3);
    const entries = parseTocEntriesJson(node.attrs.entriesJson as string | undefined);
    const entriesJson = JSON.stringify(entries);
    const docxIndex = node.attrs.docxIndex;

    const children = entries.length
      ? entries.map((e) => [
          "p",
          { "data-level": String(e.level), class: `ed-toc-entry ed-toc-level-${e.level}` },
          e.text,
        ])
      : [["p", { class: "ed-toc-empty" }, "暂无标题"]];

    return [
      "div",
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        "data-type": "toc",
        class: "ed-toc",
        "data-toc-title": tocTitle,
        "data-max-level": String(maxLevel),
        "data-entries-json": entriesJson,
        ...(docxIndex !== null && docxIndex !== undefined && docxIndex !== ""
          ? { "data-docx-index": String(docxIndex) }
          : {}),
      }),
      ["p", { class: "ed-toc-title" }, tocTitle],
      ...children,
    ];
  },

  addCommands() {
    return {
      insertTocBlock:
        (attrs) =>
        ({ editor, commands }) => {
          const maxLevel = clampTocLevel(attrs?.maxLevel ?? 3);
          const entries = extractTocEntries(editor.state.doc, maxLevel);
          return commands.insertContent({
            type: this.name,
            attrs: {
              tocTitle: attrs?.tocTitle?.trim() || "目录",
              maxLevel,
              entriesJson: JSON.stringify(entries),
            },
          });
        },
      refreshTocBlocks:
        () =>
        ({ state, tr, dispatch }) => {
          let updated = false;
          state.doc.descendants((node, pos) => {
            if (node.type.name === this.name) {
              const maxLevel = clampTocLevel(node.attrs.maxLevel ?? 3);
              const nextJson = JSON.stringify(extractTocEntries(state.doc, maxLevel));
              if (nextJson !== node.attrs.entriesJson) {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, entriesJson: nextJson });
                updated = true;
              }
              return false;
            }
            return true;
          });
          if (updated && dispatch) dispatch(tr);
          return updated;
        },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let currentNode = node;
      const dom = document.createElement("div");
      dom.className = "ed-toc";
      dom.setAttribute("data-type", "toc");
      dom.setAttribute("contenteditable", "false");

      const header = document.createElement("div");
      header.className = "ed-toc-bar";

      const titleEl = document.createElement("p");
      titleEl.className = "ed-toc-title";

      const actions = document.createElement("div");
      actions.className = "ed-toc-actions";

      const levelSelect = document.createElement("select");
      levelSelect.className = "ed-toc-level-select";
      levelSelect.setAttribute("aria-label", "目录最大级别");
      for (const lvl of [1, 2, 3, 4, 5, 6]) {
        const opt = document.createElement("option");
        opt.value = String(lvl);
        opt.textContent = `1–${lvl} 级`;
        levelSelect.append(opt);
      }
      levelSelect.addEventListener("change", () => {
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        const maxLevel = clampTocLevel(levelSelect.value);
        const entries = extractTocEntries(editor.state.doc, maxLevel);
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            maxLevel,
            entriesJson: JSON.stringify(entries),
          }),
        );
      });

      const refreshBtn = document.createElement("button");
      refreshBtn.type = "button";
      refreshBtn.className = "ed-toc-refresh";
      refreshBtn.textContent = "刷新目录";
      refreshBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        const maxLevel = clampTocLevel(currentNode.attrs.maxLevel ?? 3);
        const entries = extractTocEntries(editor.state.doc, maxLevel);
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            entriesJson: JSON.stringify(entries),
          }),
        );
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "ed-toc-remove";
      removeBtn.textContent = "移除";
      removeBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        editor.view.dispatch(editor.state.tr.delete(pos, pos + currentNode.nodeSize));
      });

      actions.append(levelSelect, refreshBtn, removeBtn);
      header.append(titleEl, actions);

      const list = document.createElement("div");
      list.className = "ed-toc-list";

      const sync = (n: typeof node) => {
        currentNode = n;
        const tocTitle = String(n.attrs.tocTitle ?? "目录") || "目录";
        const maxLevel = clampTocLevel(n.attrs.maxLevel ?? 3);
        const entries = parseTocEntriesJson(n.attrs.entriesJson as string | undefined);
        const entriesJson = JSON.stringify(entries);

        dom.setAttribute("data-toc-title", tocTitle);
        dom.setAttribute("data-max-level", String(maxLevel));
        dom.setAttribute("data-entries-json", entriesJson);
        if (n.attrs.docxIndex) dom.setAttribute("data-docx-index", String(n.attrs.docxIndex));
        else dom.removeAttribute("data-docx-index");

        titleEl.textContent = tocTitle;
        levelSelect.value = String(maxLevel);
        const editable = editor.isEditable;
        actions.hidden = !editable;
        levelSelect.disabled = !editable;
        refreshBtn.hidden = !editable;
        removeBtn.hidden = !editable;

        list.replaceChildren();
        if (entries.length === 0) {
          const empty = document.createElement("p");
          empty.className = "ed-toc-empty";
          empty.textContent = "暂无标题，添加标题后点击“刷新目录”";
          list.append(empty);
          return;
        }
        for (const entry of entries) {
          const p = document.createElement("p");
          p.className = `ed-toc-entry ed-toc-level-${entry.level}`;
          p.setAttribute("data-level", String(entry.level));
          p.textContent = entry.text;
          list.append(p);
        }
      };

      dom.append(header, list);
      sync(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== node.type.name) return false;
          sync(updatedNode);
          return true;
        },
        stopEvent(event) {
          const target = event.target;
          return target instanceof HTMLButtonElement || target instanceof HTMLSelectElement;
        },
        ignoreMutation() {
          return true;
        },
      };
    };
  },
});
