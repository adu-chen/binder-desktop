import { Node, mergeAttributes } from "@tiptap/core";
import katex from "katex";

export interface MathNodeOptions {
  HTMLAttributes: Record<string, unknown>;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    math: {
      insertMathNode: (attrs: { latex: string; display?: "inline" | "block" }) => ReturnType;
    };
  }
}

/**
 * 原生 OOXML 数学公式节点（`<m:oMath>` / `<m:oMathPara>` ↔ LaTeX · BR-DOC-DATA-002）。
 * 使用离线打包的 KaTeX 渲染（零外网请求），并在节点内提供不依赖 window.prompt 的轻量内联编辑框（适配 WKWebView）。
 */
export const MathNode = Node.create<MathNodeOptions>({
  name: "math",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-latex") ?? el.textContent?.trim() ?? "",
      },
      display: {
        default: "inline",
        parseHTML: (el) => {
          if (el.tagName.toLowerCase() === "div") return "block";
          return el.getAttribute("data-display") === "block" ? "block" : "inline";
        },
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'span[data-type="math"]' },
      { tag: 'div[data-type="math"]' },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const latex = String(node.attrs.latex ?? "");
    const display = node.attrs.display === "block" ? "block" : "inline";
    return [
      "span",
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        "data-type": "math",
        "data-latex": latex,
        "data-display": display,
        class: display === "block" ? "ed-math ed-math-block" : "ed-math ed-math-inline",
      }),
      latex,
    ];
  },

  addCommands() {
    return {
      insertMathNode:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              latex: attrs.latex.trim() || "E = mc^2",
              display: attrs.display === "block" ? "block" : "inline",
            },
          }),
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let currentNode = node;
      let editing = false;

      const dom = document.createElement("span");
      dom.setAttribute("data-type", "math");
      dom.setAttribute("contenteditable", "false");

      const preview = document.createElement("span");
      preview.className = "ed-math-render";
      preview.title = "点击编辑 LaTeX 公式";

      const editorPopover = document.createElement("span");
      editorPopover.className = "ed-math-editor";
      editorPopover.hidden = true;

      const input = document.createElement("input");
      input.type = "text";
      input.className = "ed-math-input";
      input.setAttribute("aria-label", "公式 LaTeX 源码");

      const modeSelect = document.createElement("select");
      modeSelect.className = "ed-math-mode";
      modeSelect.setAttribute("aria-label", "公式显示模式");
      const optInline = document.createElement("option");
      optInline.value = "inline";
      optInline.textContent = "行内";
      const optBlock = document.createElement("option");
      optBlock.value = "block";
      optBlock.textContent = "独立块";
      modeSelect.append(optInline, optBlock);

      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "ed-math-apply";
      applyBtn.textContent = "应用";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "ed-math-cancel";
      cancelBtn.textContent = "取消";

      const commitEdit = () => {
        editing = false;
        editorPopover.hidden = true;
        preview.hidden = false;
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        const nextLatex = input.value.trim();
        if (!nextLatex) {
          editor.view.dispatch(editor.state.tr.delete(pos, pos + currentNode.nodeSize));
          return;
        }
        const nextDisplay = modeSelect.value === "block" ? "block" : "inline";
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            latex: nextLatex,
            display: nextDisplay,
          }),
        );
      };

      const cancelEdit = () => {
        editing = false;
        editorPopover.hidden = true;
        preview.hidden = false;
      };

      const openEdit = () => {
        if (!editor.isEditable || editing) return;
        editing = true;
        input.value = String(currentNode.attrs.latex ?? "");
        modeSelect.value = currentNode.attrs.display === "block" ? "block" : "inline";
        preview.hidden = true;
        editorPopover.hidden = false;
        input.focus();
        input.select();
      };

      preview.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openEdit();
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitEdit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancelEdit();
        }
      });

      applyBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        commitEdit();
      });

      cancelBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        cancelEdit();
      });

      editorPopover.append(input, modeSelect, applyBtn, cancelBtn);
      dom.append(preview, editorPopover);

      const renderFormula = (n: typeof node) => {
        currentNode = n;
        const latex = String(n.attrs.latex ?? "");
        const display = n.attrs.display === "block" ? "block" : "inline";
        dom.className = display === "block" ? "ed-math ed-math-block" : "ed-math ed-math-inline";
        dom.setAttribute("data-latex", latex);
        dom.setAttribute("data-display", display);
        try {
          katex.render(latex || "\\square", preview, {
            displayMode: display === "block",
            throwOnError: false,
            strict: "ignore",
            output: "htmlAndMathml",
          });
        } catch {
          preview.textContent = latex;
        }
      };

      renderFormula(node);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type.name !== node.type.name) return false;
          renderFormula(updatedNode);
          return true;
        },
        stopEvent(event) {
          if (!editing) return false;
          const target = event.target;
          return (
            target instanceof HTMLInputElement
            || target instanceof HTMLSelectElement
            || target instanceof HTMLButtonElement
          );
        },
        ignoreMutation() {
          return true;
        },
      };
    };
  },
});
