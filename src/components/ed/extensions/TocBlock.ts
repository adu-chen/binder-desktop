import { Node, mergeAttributes } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { Editor, EditorEvents } from "@tiptap/core";
import { isPaginationSettledTransaction, pageNumberAtPosition, paginationKey } from "./Pagination";

export interface TocEntry {
  level: number;
  text: string;
  anchor?: string;
  targetBlockId?: string;
  page?: string;
}

export interface TocBlockOptions {
  HTMLAttributes: Record<string, unknown>;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    tocBlock: {
      insertTocBlock: (attrs?: { tocTitle?: string; maxLevel?: number }) => ReturnType;
      refreshTocBlocks: (options?: { pos: number; maxLevel?: number }) => ReturnType;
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
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        level: clampTocLevel(item.level ?? 1),
        text: typeof item.text === "string" ? item.text.trim() : "",
        ...(typeof item.anchor === "string" && item.anchor ? { anchor: item.anchor } : {}),
        ...(typeof item.targetBlockId === "string" && item.targetBlockId ? { targetBlockId: item.targetBlockId } : {}),
        ...(typeof item.page === "string" && item.page ? { page: item.page } : {}),
      }))
      .filter((item) => Boolean(item.text));
  } catch {
    return [];
  }
}

function headingTargets(doc: PMNode) {
  const headings: Array<{ entry: TocEntry; pos: number; bookmarks: string[] }> = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "heading" || !node.textContent.trim()) return;
    const { blockId, tocBookmarks } = node.attrs;
    const bookmarks: string[] = Array.isArray(tocBookmarks) ? tocBookmarks : [];
    headings.push({
      entry: {
        level: clampTocLevel(node.attrs.level),
        text: node.textContent.trim(),
        ...(blockId ? { targetBlockId: blockId } : {}),
      },
      pos,
      bookmarks,
    });
  });
  return headings;
}

export function extractTocEntries(doc: PMNode, maxLevel = 3): TocEntry[] {
  return headingTargets(doc).filter(({ entry }) => entry.level <= clampTocLevel(maxLevel)).map(({ entry, bookmarks }) => {
    const existing = bookmarks.find((name) => /^_Toc[a-z0-9_]{0,36}$/i.test(name));
    const id = entry.targetBlockId?.match(/^block_([a-f0-9-]{36})$/i)?.[1].replace(/-/g, "")
      ?? entry.targetBlockId?.match(/^(b_[a-z0-9_]{1,32})$/i)?.[1];
    const anchor = existing ?? (id ? `_TocB${id}` : undefined);
    return anchor ? { ...entry, anchor } : entry;
  });
}

function resolveEntry(entry: TocEntry, headings: ReturnType<typeof headingTargets>) {
  const candidates = headings.filter((heading) => entry.targetBlockId
    ? heading.entry.targetBlockId === entry.targetBlockId
    : entry.anchor ? heading.bookmarks.includes(entry.anchor)
    : heading.entry.level === entry.level && heading.entry.text === entry.text);
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** Wait briefly for generated directory page caches when a save follows an edit immediately. */
export function awaitTocPagination(editor: Editor): Promise<void> | undefined {
  let hasGenerated = false;
  editor.state.doc.forEach((node) => { if (node.type.name === "tocBlock" && node.attrs.generated) hasGenerated = true; });
  const layout = paginationKey.getState(editor.state);
  if (!hasGenerated || !layout?.enabled || layout.error || pageNumberAtPosition(editor.state, 0)) return;
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timeout);
      editor.off("transaction", onTransaction);
      editor.off("destroy", finish);
      resolve();
    };
    const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
      if (isPaginationSettledTransaction(transaction) || paginationKey.getState(editor.state)?.error) finish();
    };
    const timeout = setTimeout(finish, 1600);
    editor.on("transaction", onTransaction);
    editor.on("destroy", finish);
  });
}

export function serializeTocPages(editor: Editor, html: string): string {
  if (!html.includes('data-toc-generated="1"')) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const headings = headingTargets(editor.state.doc);
  for (const toc of template.content.querySelectorAll('[data-type="toc"][data-toc-generated="1"]')) {
    const entries = parseTocEntriesJson(toc.getAttribute("data-entries-json")).map((entry) => {
      const target = resolveEntry(entry, headings);
      const page = target ? pageNumberAtPosition(editor.state, target.pos) : undefined;
      return page ? { ...entry, page } : entry;
    });
    toc.setAttribute("data-entries-json", JSON.stringify(entries));
  }
  return template.innerHTML;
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
      generated: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-toc-generated") === "1",
        renderHTML: (attrs) => attrs.generated ? { "data-toc-generated": "1" } : {},
      },
      canRefresh: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-toc-refreshable") !== "0",
        renderHTML: (attrs) => attrs.canRefresh ? {} : { "data-toc-refreshable": "0" },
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
              generated: true,
            },
          });
        },
      refreshTocBlocks:
        (options) =>
        ({ state, tr, dispatch }) => {
          let updated = false;
          state.doc.descendants((node, pos) => {
            if (node.type.name === this.name) {
              if ((options && options.pos !== pos) || !node.attrs.canRefresh) return false;
              const maxLevel = clampTocLevel(options?.maxLevel ?? node.attrs.maxLevel ?? 3);
              const nextJson = JSON.stringify(extractTocEntries(state.doc, maxLevel));
              if (nextJson !== node.attrs.entriesJson || maxLevel !== node.attrs.maxLevel) {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, maxLevel, entriesJson: nextJson, generated: true });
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
        editor.commands.refreshTocBlocks({ pos, maxLevel: Number(levelSelect.value) });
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
        editor.commands.refreshTocBlocks({ pos });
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

      const titleInput = document.createElement("input");
      titleInput.className = "ed-toc-title-input";
      titleInput.setAttribute("aria-label", "目录标题");
      titleInput.addEventListener("change", () => {
        const pos = getPos();
        const tocTitle = titleInput.value.trim();
        if (!editor.isEditable || typeof pos !== "number" || !tocTitle || tocTitle === currentNode.attrs.tocTitle) return;
        editor.view.dispatch(closeHistory(editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, tocTitle })));
      });

      const manual = document.createElement("button");
      manual.type = "button";
      manual.className = "ed-toc-refresh";
      manual.textContent = "转为手动目录";
      manual.title = "转成可编辑段落，之后由手动维护";
      manual.addEventListener("click", () => {
        const pos = getPos();
        if (!editor.isEditable || typeof pos !== "number") return;
        const headings = headingTargets(editor.state.doc);
        const paragraphs = [{ text: String(currentNode.attrs.tocTitle), level: 1 },
          ...parseTocEntriesJson(currentNode.attrs.entriesJson).map((entry) => {
            const target = resolveEntry(entry, headings);
            const page = (target && pageNumberAtPosition(editor.state, target.pos)) || entry.page;
            return { level: entry.level, text: page ? `${entry.text}  ${page}` : entry.text };
          })];
        const nodes = paragraphs.map(({ text, level }, index) => editor.schema.nodes.paragraph.create({
          ...(level > 1 ? { marginLeft: `${(level - 1) * 12}pt` } : {}),
          layoutSection: currentNode.attrs.layoutSection,
          ...(index === 0 ? { pageBreakBefore: currentNode.attrs.pageBreakBefore } : {}),
          ...(index + 1 === paragraphs.length ? { layoutSectionEnd: currentNode.attrs.layoutSectionEnd } : {}),
        }, editor.schema.text(text)));
        editor.view.dispatch(closeHistory(editor.state.tr.replaceWith(pos, pos + currentNode.nodeSize, Fragment.fromArray(nodes))));
      });

      actions.append(titleInput, levelSelect, refreshBtn, manual, removeBtn);
      header.append(titleEl, actions);

      const list = document.createElement("div");
      list.className = "ed-toc-list";

      let lastPresentation = "";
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
        if (document.activeElement !== titleInput) titleInput.value = tocTitle;
        levelSelect.disabled = !editable || !n.attrs.canRefresh;
        refreshBtn.disabled = !n.attrs.canRefresh;
        refreshBtn.title = n.attrs.canRefresh ? "按正文标题更新目录" : "保留源文档的自定义目录字段";
        refreshBtn.hidden = !editable;
        removeBtn.hidden = !editable;

        const headings = headingTargets(editor.state.doc);
        const presentation = entries.map((entry) => {
          const target = resolveEntry(entry, headings);
          return { entry, target: Boolean(target), page: (target && pageNumberAtPosition(editor.state, target.pos)) || entry.page };
        });
        const currentTitles = headings.filter((heading) => heading.entry.level <= maxLevel).map(({ entry }) => [entry.level, entry.text]);
        const stale = JSON.stringify(entries.map((entry) => [entry.level, entry.text])) !== JSON.stringify(currentTitles);
        refreshBtn.textContent = !n.attrs.canRefresh ? "保留源目录" : stale ? "更新目录 · 标题有变化" : "更新目录";
        const signature = JSON.stringify(presentation);
        if (signature === lastPresentation) return;
        lastPresentation = signature;
        list.replaceChildren();
        if (entries.length === 0) {
          const empty = document.createElement("p");
          empty.className = "ed-toc-empty";
          empty.textContent = "暂无标题，添加标题后点击“刷新目录”";
          list.append(empty);
          return;
        }
        for (const { entry, target, page } of presentation) {
          const row = document.createElement("p");
          row.className = `ed-toc-entry ed-toc-level-${entry.level}`;
          row.setAttribute("data-level", String(entry.level));
          const title = document.createElement(target ? "button" : "span");
          title.className = "ed-toc-link";
          title.textContent = entry.text;
          if (title instanceof HTMLButtonElement) {
            title.type = "button";
            title.title = "跳转到正文标题";
            title.addEventListener("click", () => {
              const heading = resolveEntry(entry, headingTargets(editor.state.doc));
              if (heading) editor.chain().focus().setTextSelection(heading.pos + 1).scrollIntoView().run();
            });
          }
          const leader = document.createElement("span");
          leader.className = "ed-toc-leader";
          const number = document.createElement("span");
          number.className = "ed-toc-page";
          number.textContent = page ?? "";
          row.append(title, leader, number);
          list.append(row);
        }
      };

      dom.append(header, list);
      sync(node);
      const refreshPresentation = ({ transaction }: EditorEvents["transaction"]) => {
        if (transaction?.docChanged || (transaction && isPaginationSettledTransaction(transaction))) sync(currentNode);
      };
      editor.on("transaction", refreshPresentation);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== node.type.name) return false;
          sync(updatedNode);
          return true;
        },
        stopEvent(event) {
          const target = event.target;
          return target instanceof HTMLButtonElement || target instanceof HTMLSelectElement || target instanceof HTMLInputElement;
        },
        ignoreMutation() {
          return true;
        },
        destroy() {
          editor.off("transaction", refreshPresentation);
        },
      };
    };
  },
});
