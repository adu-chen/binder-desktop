import { Node, mergeAttributes } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { DOMSerializer } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { MathfieldElement } from "mathlive";
import { renderKatexHtml } from "../../../documentLayout/formula";

export const MATH_CLIPBOARD_MIME = "application/x-latex";

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-420
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MathNodeAttrs | out=MathClipboardText | does_not=own_decision
 */
export function mathClipboardText(latex: string, display: "inline" | "block"): string {
  return display === "block" ? "\\[ " + latex + " \\]" : "\\( " + latex + " \\)";
}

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

let mathfieldModule: Promise<typeof import("mathlive")> | undefined;

function loadMathfield() {
  mathfieldModule ??= Promise.all([import("mathlive"), import("mathlive/fonts.css")])
    .then(([module]) => {
      module.MathfieldElement.fontsDirectory = null;
      module.MathfieldElement.soundsDirectory = null;
      return module;
    }).catch((error: unknown) => {
      mathfieldModule = undefined;
      throw error;
    });
  return mathfieldModule;
}

/**
 * 原生 OOXML 数学公式节点（`<m:oMath>` / `<m:oMathPara>` ↔ LaTeX · BR-DOC-DATA-002）。
 * 使用离线打包的 KaTeX 渲染（零外网请求），并在原公式位置按需挂载 MathLive 进行结构编辑。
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
      sourceReadOnly: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-math-readonly") === "1",
        renderHTML: (attrs) => attrs.sourceReadOnly ? { "data-math-readonly": "1" } : {},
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
      let field: MathfieldElement | undefined;
      let opening = false;
      let destroyed = false;
      let changed = false;
      let synchronizedValue = "";

      const dom = document.createElement("span");
      dom.setAttribute("data-type", "math");
      dom.contentEditable = "false";

      const preview = document.createElement("span");
      preview.className = "ed-math-render";

      const notice = document.createElement("span");
      notice.className = "ed-math-notice";
      notice.setAttribute("role", "status");
      notice.hidden = true;
      dom.append(preview, notice);

      const canEdit = () => editor.isEditable && !currentNode.attrs.sourceReadOnly
        && !dom.closest('[data-docx-protected="1"]');

      const renderFormula = () => {
        const latex = String(currentNode.attrs.latex ?? "");
        const block = currentNode.attrs.display === "block";
        dom.className = block ? "ed-math ed-math-block" : "ed-math ed-math-inline";
        dom.dataset.latex = latex;
        dom.dataset.display = block ? "block" : "inline";
        preview.setAttribute("aria-readonly", String(Boolean(currentNode.attrs.sourceReadOnly)));
        preview.title = currentNode.attrs.sourceReadOnly ? "源公式结构仅支持查看" : "点击在公式内编辑";
        if (field) return;
        const html = renderKatexHtml(latex || "\\square", block);
        if (html) preview.innerHTML = html;
        else preview.textContent = latex;
      };

      const closeField = (direction?: -1 | 1, recordHistory = true) => {
        // MathLive emits input asynchronously. A paste followed by immediate blur must still commit.
        if (recordHistory && !destroyed && !editor.isDestroyed) onInput();
        if (!field) return;
        const hadChanges = changed;
        const previous = field;
        field = undefined;
        changed = false;
        previous.remove();
        preview.hidden = false;
        renderFormula();
        if (!recordHistory || destroyed || editor.isDestroyed) return;
        const pos = getPos();
        if (direction && typeof pos === "number") {
          const anchor = pos + (direction === 1 ? currentNode.nodeSize : 0);
          const tr = editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(anchor), direction));
          editor.view.dispatch(hadChanges ? closeHistory(tr) : tr);
          editor.view.focus();
        } else if (hadChanges) {
          editor.view.dispatch(closeHistory(editor.state.tr));
        }
      };

      const onInput = () => {
        if (!field || !canEdit()) return;
        const latex = field.value;
        if (latex === synchronizedValue) return;
        synchronizedValue = latex;
        if (latex === currentNode.attrs.latex) return;
        const pos = getPos();
        if (typeof pos !== "number") return;
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, latex });
        editor.view.dispatch(changed ? tr : closeHistory(tr));
        changed = true;
      };

      const openField = async (point?: { x: number; y: number }) => {
        if (opening || field || !canEdit()) return;
        opening = true;
        notice.hidden = true;
        try {
          const { MathfieldElement } = await loadMathfield();
          if (destroyed || editor.isDestroyed || !dom.isConnected || !canEdit()) return;

          const active = new MathfieldElement();
          active.className = "ed-math-field";
          active.setAttribute("aria-label", "编辑数学公式");
          active.defaultMode = currentNode.attrs.display === "block" ? "math" : "inline-math";
          active.mathVirtualKeyboardPolicy = "manual";
          active.value = String(currentNode.attrs.latex ?? "");
          active.addEventListener("input", onInput);
          active.addEventListener("copy", (event) => {
            const clipboard = event.clipboardData;
            const latex = clipboard?.getData(MATH_CLIPBOARD_MIME);
            if (!clipboard || !latex) return;
            // WebKit can transfer standard HTML even when it strips MathLive's custom types.
            const { schema } = editor.state;
            const fragment = schema.nodes.math.create({ latex, display: "inline" });
            const html = DOMSerializer.fromSchema(schema).serializeNode(fragment) as HTMLElement;
            clipboard.setData("text/html", html.outerHTML);
          });
          active.addEventListener("blur", () => closeField());
          active.addEventListener("move-out", (event) => {
            if (event.detail.direction === "forward" || event.detail.direction === "backward") {
              event.preventDefault();
              closeField(event.detail.direction === "forward" ? 1 : -1);
            }
          });
          active.addEventListener("keydown", (event) => {
            if (event.isComposing) return;
            if (event.key === "Escape" || event.key === "Enter") {
              event.preventDefault();
              event.stopImmediatePropagation();
              closeField(1);
            } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
              event.preventDefault();
              event.stopImmediatePropagation();
              if (event.shiftKey) editor.commands.redo();
              else editor.commands.undo();
            }
          }, true);
          const paperBounds = preview.querySelector(".katex-html")?.getBoundingClientRect();
          preview.hidden = true;
          field = active;
          dom.insertBefore(active, notice);
          synchronizedValue = active.value;
          active.onExport = (_field, latex) => mathClipboardText(latex, "inline");
          active.menuItems = [];
          active.focus();
          if (point) {
            const initialPosition = active.position;
            // MathLive's first interactive paint supplies the atom bounds for hit testing.
            requestAnimationFrame(() => {
              if (field !== active || changed || active.position !== initialPosition) return;
              const editBounds = active.shadowRoot?.querySelector('[part="content"]')?.getBoundingClientRect();
              let { x, y } = point;
              // Inline math starts at a text baseline, while display math shares the paper's center.
              if (currentNode.attrs.display !== "block" && editBounds && paperBounds?.width && paperBounds.height) {
                x = editBounds.left + (x - paperBounds.left) * editBounds.width / paperBounds.width;
                y = editBounds.top + (y - paperBounds.top) * editBounds.height / paperBounds.height;
              }
              const offset = active.getOffsetFromPoint(x, y);
              if (offset >= 0) active.position = offset;
            });
          }
        } catch (error) {
          console.warn("无法启动纸面公式编辑器", error);
          if (!destroyed) {
            closeField();
            notice.textContent = "公式编辑器未能加载，请再次点击重试";
            notice.hidden = false;
          }
        } finally {
          opening = false;
        }
      };

      preview.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        void openField({ x: event.clientX, y: event.clientY });
      });

      renderFormula();

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type !== currentNode.type) return false;
          currentNode = updatedNode;
          if (field) {
            if (updatedNode.attrs.sourceReadOnly) closeField(undefined, false);
            else if (field.value !== updatedNode.attrs.latex) {
              field.setValue(updatedNode.attrs.latex, { silenceNotifications: true });
              synchronizedValue = field.value;
            }
          }
          renderFormula();
          return true;
        },
        stopEvent(event) {
          return Boolean(field && event.composedPath().includes(field));
        },
        ignoreMutation() {
          return true;
        },
        destroy() {
          destroyed = true;
          const previous = field;
          field = undefined;
          previous?.remove();
        },
      };
    };
  },
});
