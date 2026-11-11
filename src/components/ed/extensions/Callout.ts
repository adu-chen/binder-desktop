import { Node, mergeAttributes } from "@tiptap/core";

export interface CalloutOptions {
  HTMLAttributes: Record<string, unknown>;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      insertCalloutBox: (attrs?: { borderColor?: string; bgColor?: string; text?: string }) => ReturnType;
    };
  }
}

function normalizeColor(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  const hexMatch = trimmed.match(/^#?([0-9a-f]{6})$/i);
  if (hexMatch) return `#${hexMatch[1].toUpperCase()}`;
  const shortHex = trimmed.match(/^#([0-9a-f]{3})$/i);
  if (shortHex) {
    const [r, g, b] = shortHex[1].toUpperCase().split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const toHex = (v: string) => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, "0").toUpperCase();
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
  }
  return fallback;
}

/**
 * 边框底纹框（Callout · BR-DOC-DATA-002）。
 * 与原生 OOXML `<w:pBdr>` + `<w:shd>` + `<w:ind w:left w:right>` 双向对应；
 * 支持内部可编辑富文本段落，不再伪装成 `<w:txbxContent>` 文本框。
 */
export const Callout = Node.create<CalloutOptions>({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      borderColor: {
        default: "#2563EB",
        parseHTML: (el) => {
          const explicit = el.getAttribute("data-border-color");
          if (explicit) return normalizeColor(explicit, "#2563EB");
          const htmlEl = el as HTMLElement;
          return normalizeColor(htmlEl.style?.borderLeftColor || htmlEl.style?.borderColor, "#2563EB");
        },
        renderHTML: (attrs) => ({
          "data-border-color": normalizeColor(attrs.borderColor as string | undefined, "#2563EB"),
        }),
      },
      bgColor: {
        default: "#EFF6FF",
        parseHTML: (el) => {
          const explicit = el.getAttribute("data-bg-color");
          if (explicit) return normalizeColor(explicit, "#EFF6FF");
          const htmlEl = el as HTMLElement;
          return normalizeColor(htmlEl.style?.backgroundColor, "#EFF6FF");
        },
        renderHTML: (attrs) => ({
          "data-bg-color": normalizeColor(attrs.bgColor as string | undefined, "#EFF6FF"),
        }),
      },
      paperStyle: {
        default: null,
        rendered: false,
        parseHTML: (el) => {
          const style = (el as HTMLElement).style;
          const properties = ["top", "right", "bottom", "left"].flatMap((side) => [`border-${side}`, `padding-${side}`])
            .concat("margin-left", "margin-right");
          return properties.map((property) => [property, style.getPropertyValue(property)])
            .filter(([, value]) => value && !/[;{}]/.test(value))
            .map(([property, value]) => `${property}: ${value}`).join("; ") || null;
        },
      },
      docxIndex: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-docx-index"),
        renderHTML: (attrs) =>
          attrs.docxIndex !== null && attrs.docxIndex !== undefined && attrs.docxIndex !== ""
            ? { "data-docx-index": String(attrs.docxIndex) }
            : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const borderColor = normalizeColor(node.attrs.borderColor as string | undefined, "#2563EB");
    const bgColor = normalizeColor(node.attrs.bgColor as string | undefined, "#EFF6FF");
    return [
      "div",
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        "data-type": "callout",
        class: "ed-callout",
        style: node.attrs.paperStyle
          ? `${node.attrs.paperStyle}; background-color: ${bgColor}; border-radius: 0`
          : `border: 1px solid ${borderColor}; border-left: 4px solid ${borderColor}; background-color: ${bgColor}; padding: 10px 14px; border-radius: 4px`,
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertCalloutBox:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              borderColor: attrs?.borderColor ?? "#2563EB",
              bgColor: attrs?.bgColor ?? "#EFF6FF",
            },
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: attrs?.text ?? "重点提示：在此输入边框底纹框内容…" }],
              },
            ],
          }),
    };
  },
});
