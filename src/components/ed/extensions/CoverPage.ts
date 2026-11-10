import { Node, mergeAttributes } from "@tiptap/core";

export interface CoverPageOptions {
  HTMLAttributes: Record<string, unknown>;
}

export interface CoverPageAttrs {
  title: string;
  subtitle: string;
  author: string;
  date: string;
  docxIndex?: string | null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    coverPage: {
      insertCoverPage: (attrs?: Partial<CoverPageAttrs>) => ReturnType;
    };
  }
}

function readCoverTextFallback(el: HTMLElement, kind: "title" | "subtitle" | "author" | "date"): string {
  if (kind === "title") {
    return el.querySelector("h1")?.textContent?.trim() ?? "";
  }
  const paragraphs = Array.from(el.querySelectorAll("p"));
  const index = kind === "subtitle" ? 0 : kind === "author" ? 1 : 2;
  return paragraphs[index]?.textContent?.trim() ?? "";
}

/**
 * 原生 OOXML 封面页节点（`<w:sdt>` + `<w:titlePg>` · BR-DOC-DATA-002）。
 * 结构化存储 title / subtitle / author / date，避免拼凑零散段落与注入“等线 Light”。
 */
export const CoverPage = Node.create<CoverPageOptions>({
  name: "coverPage",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      title: {
        default: "文档标题",
        parseHTML: (el) => {
          const explicit = el.getAttribute("data-title") ?? el.getAttribute("data-cover-title");
          if (explicit !== null) return explicit;
          return readCoverTextFallback(el as HTMLElement, "title") || "文档标题";
        },
      },
      subtitle: {
        default: "",
        parseHTML: (el) => {
          const explicit = el.getAttribute("data-subtitle") ?? el.getAttribute("data-cover-subtitle");
          if (explicit !== null) return explicit;
          return readCoverTextFallback(el as HTMLElement, "subtitle");
        },
      },
      author: {
        default: "",
        parseHTML: (el) => {
          const explicit = el.getAttribute("data-author") ?? el.getAttribute("data-cover-author");
          if (explicit !== null) return explicit;
          return readCoverTextFallback(el as HTMLElement, "author");
        },
      },
      date: {
        default: "",
        parseHTML: (el) => {
          const explicit = el.getAttribute("data-date") ?? el.getAttribute("data-cover-date");
          if (explicit !== null) return explicit;
          return readCoverTextFallback(el as HTMLElement, "date");
        },
      },
      docxIndex: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-docx-index"),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="cover-page"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const title = String(node.attrs.title ?? "");
    const subtitle = String(node.attrs.subtitle ?? "");
    const author = String(node.attrs.author ?? "");
    const date = String(node.attrs.date ?? "");
    const docxIndex = node.attrs.docxIndex;
    return [
      "div",
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        "data-type": "cover-page",
        class: "ed-cover-page",
        "data-title": title,
        "data-subtitle": subtitle,
        "data-author": author,
        "data-date": date,
        ...(docxIndex !== null && docxIndex !== undefined && docxIndex !== ""
          ? { "data-docx-index": String(docxIndex) }
          : {}),
      }),
      ["h1", {}, title],
      ["p", {}, subtitle],
      ["p", {}, author],
      ["p", {}, date],
    ];
  },

  addCommands() {
    return {
      insertCoverPage:
        (attrs) =>
        ({ state, commands }) => {
          let exists = false;
          state.doc.descendants((node) => {
            if (node.type.name === this.name) {
              exists = true;
              return false;
            }
            return true;
          });
          if (exists) return false;
          const today = new Date().toISOString().slice(0, 10);
          return commands.insertContentAt(0, {
            type: this.name,
            attrs: {
              title: attrs?.title ?? "文档标题",
              subtitle: attrs?.subtitle ?? "副标题",
              author: attrs?.author ?? "作者",
              date: attrs?.date ?? today,
            },
          });
        },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let currentNode = node;
      const dom = document.createElement("div");
      dom.className = "ed-cover-page";
      dom.setAttribute("data-type", "cover-page");
      dom.setAttribute("contenteditable", "false");

      const header = document.createElement("div");
      header.className = "ed-cover-page-bar";
      const badge = document.createElement("span");
      badge.className = "ed-cover-page-badge";
      badge.textContent = "封面页 · Cover Page";
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "ed-cover-page-remove";
      removeBtn.textContent = "移除";
      removeBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        editor.view.dispatch(editor.state.tr.delete(pos, pos + currentNode.nodeSize));
      });
      header.append(badge, removeBtn);

      const fields = document.createElement("div");
      fields.className = "ed-cover-page-fields";

      const makeInput = (
        labelText: string,
        key: "title" | "subtitle" | "author" | "date",
        className: string,
        placeholder: string,
      ) => {
        const label = document.createElement("label");
        label.className = `ed-cover-page-field ${className}`;
        const span = document.createElement("span");
        span.textContent = labelText;
        const input = document.createElement("input");
        input.type = "text";
        input.placeholder = placeholder;
        input.setAttribute("aria-label", `封面${labelText}`);
        input.addEventListener("change", () => {
          if (!editor.isEditable) return;
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos !== "number") return;
          const nextAttrs = { ...currentNode.attrs, [key]: input.value };
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, nextAttrs));
        });
        label.append(span, input);
        fields.append(label);
        return input;
      };

      const titleInput = makeInput("主标题", "title", "ed-cover-title-field", "输入文档标题");
      const subtitleInput = makeInput("副标题", "subtitle", "ed-cover-subtitle-field", "输入副标题");
      const authorInput = makeInput("作者", "author", "ed-cover-author-field", "输入作者或团队");
      const dateInput = makeInput("日期", "date", "ed-cover-date-field", "YYYY-MM-DD");

      const sync = (n: typeof node) => {
        currentNode = n;
        const t = String(n.attrs.title ?? "");
        const s = String(n.attrs.subtitle ?? "");
        const a = String(n.attrs.author ?? "");
        const d = String(n.attrs.date ?? "");
        dom.setAttribute("data-title", t);
        dom.setAttribute("data-subtitle", s);
        dom.setAttribute("data-author", a);
        dom.setAttribute("data-date", d);
        if (n.attrs.docxIndex) dom.setAttribute("data-docx-index", String(n.attrs.docxIndex));
        else dom.removeAttribute("data-docx-index");
        if (titleInput.value !== t) titleInput.value = t;
        if (subtitleInput.value !== s) subtitleInput.value = s;
        if (authorInput.value !== a) authorInput.value = a;
        if (dateInput.value !== d) dateInput.value = d;
        const editable = editor.isEditable;
        titleInput.disabled = !editable;
        subtitleInput.disabled = !editable;
        authorInput.disabled = !editable;
        dateInput.disabled = !editable;
        removeBtn.hidden = !editable;
      };

      dom.append(header, fields);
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
          return target instanceof HTMLInputElement || target instanceof HTMLButtonElement;
        },
        ignoreMutation() {
          return true;
        },
      };
    };
  },
});
