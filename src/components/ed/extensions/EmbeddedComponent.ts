import { Node } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { EmbeddedComponentPreview } from "../../prv/EmbeddedComponentPreview";

export const EMBEDDED_COMPONENT_MARKER = "binder:embed:v1";
export const EMBEDDED_COMPONENT_TYPE = "embeddedComponent";

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-436
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NodeAttributes | out=EmbeddedReferenceBoolean | does_not=own_decision
 */
export function isEmbeddedComponentReference(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    const decoded = decodeURIComponent(value);
    return !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(decoded)
      && !/[\\\u0000-\u001f]/.test(decoded)
      && /\.html?$/i.test(decoded);
  } catch {
    return false;
  }
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-437
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ComponentPaths | out=ComponentReference | does_not=own_decision
 */
export function componentReferenceFromPaths(documentPath: string, componentPath: string): string {
  const base = documentPath.split("/").slice(0, -1);
  const target = componentPath.split("/");
  while (base.length && target.length > 1 && base[0] === target[0]) {
    base.shift();
    target.shift();
  }
  const suffix = target.map(segment => encodeURIComponent(segment)
    .replace(/[!'()*]/g, character => "%" + character.charCodeAt(0).toString(16))).join("/");
  return base.length ? "../".repeat(base.length) + suffix : "./" + suffix;
}

/**
 * @GOV
 * codes: BR-ED-DATA-009-DATA-ED-ED-EDIT-026
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-ED-DATA-009
 * term_ref: TERM-ED-009
 * boundary: in=EmbeddedComponentReference | out=AtomicMarkdownEditorNode
 */
export const EmbeddedComponent = Node.create({
  name: EMBEDDED_COMPONENT_TYPE,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      reference: { default: "", rendered: false },
      title: { default: "", rendered: false },
    };
  },

  parseHTML() {
    return [{
      tag: "div[data-binder-embedded-component]",
      getAttrs(element) {
        const reference = element.getAttribute("data-binder-embedded-component");
        const title = element.getAttribute("data-binder-embed-title");
        return isEmbeddedComponentReference(reference) && title ? { reference, title } : false;
      },
    }];
  },

  renderHTML({ node }) {
    const { reference, title } = node.attrs;
    return ["div", {
      "data-binder-embedded-component": reference,
      "data-binder-embed-title": title,
    }, isEmbeddedComponentReference(reference) ? ["a", { href: reference }, title] : title];
  },

  renderText({ node }) {
    return node.attrs.title;
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      filterTransaction(transaction) {
        if (!transaction.docChanged) return true;
        let nested = false;
        transaction.doc.descendants((node, _pos, parent) => {
          if (node.type.name === EMBEDDED_COMPONENT_TYPE && parent !== transaction.doc) nested = true;
          return !nested;
        });
        return !nested;
      },
    })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EmbeddedComponentPreview);
  },
});
