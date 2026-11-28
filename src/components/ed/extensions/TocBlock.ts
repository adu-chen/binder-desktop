import { Node, mergeAttributes } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { Editor, EditorEvents } from "@tiptap/core";
import { resolveTocHeading, type TocHeading } from "../../../documentLayout/tocNavigation";
import { isPaginationSettledTransaction, pageNumberAtPosition, paginationKey } from "./Pagination";

export interface TocEntry {
  level: number;
  text: string;
  anchor?: string;
  targetBlockId?: string;
  page?: string;
}

export type TocStyleId = "classic" | "modern" | "compact";
export type TocLeaderId = "dot" | "dash" | "none";

export interface TocBlockOptions {
  HTMLAttributes: Record<string, unknown>;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    tocBlock: {
      insertTocBlock: (attrs?: {
        tocTitle?: string;
        maxLevel?: number;
        tocStyle?: TocStyleId;
        showPageNumbers?: boolean;
        leader?: TocLeaderId;
        breakAfter?: boolean;
      }) => ReturnType;
      refreshTocBlocks: (options?: { pos: number; maxLevel?: number }) => ReturnType;
      convertTocToManual: (pos?: number) => ReturnType;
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
  const headings: Array<TocHeading & { pos: number }> = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "heading") return;
    const text = node.textContent.trim();
    if (!text) return;
    const { blockId, tocBookmarks } = node.attrs;
    const bookmarks: string[] = Array.isArray(tocBookmarks) ? tocBookmarks : [];
    headings.push({
      pos,
      blockId: blockId ?? undefined,
      text,
      level: clampTocLevel(node.attrs.level),
      bookmarks,
    });
  });
  return headings;
}

export function extractTocEntries(doc: PMNode, maxLevel = 3): TocEntry[] {
  const limit = clampTocLevel(maxLevel);
  return headingTargets(doc).filter(({ level }) => level <= limit).map(({ level, text, blockId, bookmarks }) => {
    const existing = bookmarks.find((name) => /^_Toc[a-z0-9_]{0,36}$/i.test(name));
    const id = blockId?.match(/^block_([a-f0-9-]{36})$/i)?.[1].replace(/-/g, "")
      ?? blockId?.match(/^(b_[a-z0-9_]{1,32})$/i)?.[1];
    const anchor = existing ?? (id ? `_TocB${id}` : undefined);
    return { level, text, ...(blockId ? { targetBlockId: blockId } : {}), ...(anchor ? { anchor } : {}) };
  });
}

/** 判断当前目录条目是否落后于正文最新标题列表（用于顶栏/浮条过期提示）。 */
export function isTocStale(doc: PMNode, tocNode: PMNode): boolean {
  if (!tocNode || tocNode.type.name !== "tocBlock" || tocNode.attrs.canRefresh === false) return false;
  const maxLevel = clampTocLevel(tocNode.attrs.maxLevel ?? 3);
  const currentEntries = parseTocEntriesJson(tocNode.attrs.entriesJson as string | undefined);
  const liveHeadings = headingTargets(doc)
    .filter(({ level }) => level <= maxLevel)
    .map(({ level, text }) => [level, text]);
  return JSON.stringify(currentEntries.map((e) => [e.level, e.text])) !== JSON.stringify(liveHeadings);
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

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-042, BR-ED-DATA-003-RB-ED-ED-EDIT-042
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=EditableHtmlAndCommittedHeadingPages | out=DocxSaveHtmlWithTocPageCaches | does_not=mutateProseMirrorDocument
 */
export function serializeTocPages(editor: Editor, html: string): string {
  if (!html.includes('data-toc-generated="1"')) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const headings = headingTargets(editor.state.doc);
  for (const toc of template.content.querySelectorAll('[data-type="toc"][data-toc-generated="1"]')) {
    const entries = parseTocEntriesJson(toc.getAttribute("data-entries-json")).map((entry) => {
      const target = resolveTocHeading(entry, headings);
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
      tocStyle: {
        default: "classic",
        parseHTML: (el) => {
          const v = el.getAttribute("data-toc-style");
          return v === "modern" || v === "compact" ? v : "classic";
        },
        renderHTML: (attrs) => (attrs.tocStyle && attrs.tocStyle !== "classic" ? { "data-toc-style": String(attrs.tocStyle) } : {}),
      },
      showPageNumbers: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-toc-pages") !== "0",
        renderHTML: (attrs) => (attrs.showPageNumbers === false ? { "data-toc-pages": "0" } : {}),
      },
      leader: {
        default: "dot",
        parseHTML: (el) => {
          const v = el.getAttribute("data-toc-leader");
          return v === "dash" || v === "none" ? v : "dot";
        },
        renderHTML: (attrs) => (attrs.leader && attrs.leader !== "dot" ? { "data-toc-leader": String(attrs.leader) } : {}),
      },
      breakAfter: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-toc-break") === "1",
        renderHTML: (attrs) => (attrs.breakAfter ? { "data-toc-break": "1" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toc"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const tocTitle = String(node.attrs.tocTitle ?? "目录") || "目录";
    const maxLevel = clampTocLevel(node.attrs.maxLevel ?? 3);
    const tocStyle = String(node.attrs.tocStyle || "classic");
    const leader = String(node.attrs.leader || "dot");
    const showPageNumbers = node.attrs.showPageNumbers !== false;
    const entries = parseTocEntriesJson(node.attrs.entriesJson as string | undefined);
    const entriesJson = JSON.stringify(entries);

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
        class: `ed-toc ed-toc-style-${tocStyle} ed-toc-leader-${leader}${showPageNumbers ? "" : " is-no-pages"}`,
        "data-toc-title": tocTitle,
        "data-max-level": String(maxLevel),
        "data-toc-style": tocStyle,
        "data-toc-leader": leader,
        "data-toc-pages": showPageNumbers ? "1" : "0",
        ...(node.attrs.breakAfter ? { "data-toc-break": "1" } : {}),
        "data-entries-json": entriesJson,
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
              tocStyle: attrs?.tocStyle ?? "classic",
              showPageNumbers: attrs?.showPageNumbers ?? true,
              leader: attrs?.leader ?? "dot",
              breakAfter: attrs?.breakAfter ?? false,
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
      convertTocToManual:
        (targetPos) =>
        ({ state, dispatch }) => {
          let tocPos = typeof targetPos === "number" ? targetPos : -1;
          let tocNode: PMNode | null = tocPos >= 0 ? state.doc.nodeAt(tocPos) : null;
          if (!tocNode || tocNode.type.name !== this.name) {
            state.doc.descendants((node, pos) => {
              if (!tocNode && node.type.name === this.name) {
                tocNode = node;
                tocPos = pos;
                return false;
              }
              return true;
            });
          }
          if (!tocNode || tocNode.type.name !== this.name || tocPos < 0) return false;
          const nodeRef = tocNode as PMNode;
          const showPages = nodeRef.attrs.showPageNumbers !== false;
          const headings = headingTargets(state.doc);
          const paragraphs = [
            { text: String(nodeRef.attrs.tocTitle ?? "目录"), level: 1 },
            ...parseTocEntriesJson(nodeRef.attrs.entriesJson as string | undefined).map((entry) => {
              const target = resolveTocHeading(entry, headings);
              const page = showPages ? ((target && pageNumberAtPosition(state, target.pos)) || entry.page) : undefined;
              return { level: entry.level, text: page ? `${entry.text}\u00a0\u00a0${page}` : entry.text };
            }),
          ];
          const nodes = paragraphs.map(({ text, level }, index) =>
            state.schema.nodes.paragraph.create(
              {
                ...(level > 1 ? { marginLeft: `${(level - 1) * 12}pt` } : {}),
                layoutSection: nodeRef.attrs.layoutSection,
                ...(index === 0 ? { pageBreakBefore: nodeRef.attrs.pageBreakBefore } : {}),
                ...(index + 1 === paragraphs.length ? { layoutSectionEnd: nodeRef.attrs.layoutSectionEnd } : {}),
              },
              text ? state.schema.text(text) : undefined,
            ),
          );
          if (dispatch) {
            dispatch(closeHistory(state.tr.replaceWith(tocPos, tocPos + nodeRef.nodeSize, Fragment.fromArray(nodes))));
          }
          return true;
        },
    };
  },

  addNodeView() {
    return ({ node, editor }) => {
      let currentNode = node;
      const dom = document.createElement("div");
      dom.className = "ed-toc";
      dom.setAttribute("data-type", "toc");
      dom.setAttribute("contenteditable", "false");

      const header = document.createElement("div");
      header.className = "ed-toc-bar";

      const titleEl = document.createElement("p");
      titleEl.className = "ed-toc-title";
      header.append(titleEl);

      const list = document.createElement("div");
      list.className = "ed-toc-list";

      let lastPresentation = "";
      const sync = (n: typeof node) => {
        currentNode = n;
        const tocTitle = String(n.attrs.tocTitle ?? "目录") || "目录";
        const maxLevel = clampTocLevel(n.attrs.maxLevel ?? 3);
        const tocStyle = String(n.attrs.tocStyle || "classic");
        const leader = String(n.attrs.leader || "dot");
        const showPageNumbers = n.attrs.showPageNumbers !== false;
        const breakAfter = Boolean(n.attrs.breakAfter);
        const entries = parseTocEntriesJson(n.attrs.entriesJson as string | undefined);
        const entriesJson = JSON.stringify(entries);

        dom.className = `ed-toc ed-toc-style-${tocStyle} ed-toc-leader-${leader}${showPageNumbers ? "" : " is-no-pages"}${breakAfter ? " has-break-after" : ""}`;
        dom.setAttribute("data-toc-title", tocTitle);
        dom.setAttribute("data-max-level", String(maxLevel));
        dom.setAttribute("data-toc-style", tocStyle);
        dom.setAttribute("data-toc-leader", leader);
        dom.setAttribute("data-toc-pages", showPageNumbers ? "1" : "0");
        if (breakAfter) dom.setAttribute("data-toc-break", "1");
        else dom.removeAttribute("data-toc-break");
        dom.setAttribute("data-entries-json", entriesJson);
        if (n.attrs.docxIndex) dom.setAttribute("data-docx-index", String(n.attrs.docxIndex));
        else dom.removeAttribute("data-docx-index");

        titleEl.textContent = tocTitle;

        const headings = headingTargets(editor.state.doc);
        const presentation = entries.map((entry) => {
          const target = resolveTocHeading(entry, headings);
          return {
            entry,
            target: Boolean(target),
            page: showPageNumbers ? ((target && pageNumberAtPosition(editor.state, target.pos)) || entry.page) : undefined,
          };
        });
        const signature = JSON.stringify({ presentation, showPageNumbers, leader, tocStyle });
        if (signature === lastPresentation) return;
        lastPresentation = signature;
        list.replaceChildren();
        if (entries.length === 0) {
          const empty = document.createElement("p");
          empty.className = "ed-toc-empty";
          empty.textContent = "暂无标题，添加标题后点击「更新目录」";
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
            title.addEventListener("click", (e) => {
              e.stopPropagation();
              const heading = resolveTocHeading(entry, headingTargets(editor.state.doc));
              if (heading) editor.chain().focus().setTextSelection(heading.pos + 1).scrollIntoView().run();
            });
          }
          if (showPageNumbers) {
            const leaderEl = document.createElement("span");
            leaderEl.className = "ed-toc-leader";
            const number = document.createElement("span");
            number.className = "ed-toc-page";
            number.textContent = page ?? "";
            row.append(title, leaderEl, number);
          } else {
            row.append(title);
          }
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
          return target instanceof HTMLButtonElement;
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
