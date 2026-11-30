import { Mark, mergeAttributes } from "@tiptap/core";

export type EmphasisMarkStyle = "dot" | "circle";
export type EmphasisMarkPosition = "under" | "over";

export interface EmphasisMarkAttrs {
  style: EmphasisMarkStyle;
  position: EmphasisMarkPosition;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    emphasisMark: {
      setEmphasisMark: (attrs: EmphasisMarkAttrs) => ReturnType;
      toggleEmphasisMark: (attrs: EmphasisMarkAttrs) => ReturnType;
      unsetEmphasisMark: () => ReturnType;
    };
  }
}

/**
 * 独立着重号（上下重标）字符修饰标记：
 * - 支持下着重号（中文规范下圆点 / 下空心圈）与上着重号（上圆点 / 上空心圈）；
 * - 与拼音（ruby）完全独立，可同时叠加；
 * - 导出 DOCX 时映射为标准 OOXML `<w:em w:val="dot|circle"/>`。
 */
export const EmphasisMark = Mark.create({
  name: "emphasisMark",

  addAttributes() {
    return {
      style: {
        default: "dot" as EmphasisMarkStyle,
        parseHTML: (el) => {
          const raw = (el as HTMLElement).getAttribute("data-emphasis-style");
          return raw === "circle" ? "circle" : "dot";
        },
        renderHTML: (attrs) => ({
          "data-emphasis-style": attrs.style === "circle" ? "circle" : "dot",
        }),
      },
      position: {
        default: "under" as EmphasisMarkPosition,
        parseHTML: (el) => {
          const raw = (el as HTMLElement).getAttribute("data-emphasis-pos");
          return raw === "over" ? "over" : "under";
        },
        renderHTML: (attrs) => ({
          "data-emphasis-pos": attrs.position === "over" ? "over" : "under",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-emphasis-style]" }];
  },

  renderHTML({ HTMLAttributes }) {
    const style = HTMLAttributes["data-emphasis-style"] === "circle" ? "circle" : "dot";
    const pos = HTMLAttributes["data-emphasis-pos"] === "over" ? "over" : "under";
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: `ed-em-mark ed-em-${style} ed-em-${pos}`,
      }),
      0,
    ];
  },

  addCommands() {
    return {
      setEmphasisMark:
        (attrs: EmphasisMarkAttrs) =>
        ({ commands }) =>
          commands.setMark(this.name, attrs),
      toggleEmphasisMark:
        (attrs: EmphasisMarkAttrs) =>
        ({ commands, editor }) => {
          const current = editor.getAttributes(this.name) as Partial<EmphasisMarkAttrs>;
          if (
            editor.isActive(this.name)
            && current.style === attrs.style
            && current.position === attrs.position
          ) {
            return commands.unsetMark(this.name);
          }
          return commands.setMark(this.name, attrs);
        },
      unsetEmphasisMark:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});
