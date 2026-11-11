import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { resolveDocxFontStack } from "./fonts";

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-037
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=editorFontNamesAndDocumentDefaultFont | out=resolvedFontDecorations | does_not=change_saved_font_names_or_block_ids
 */
export function documentFontDecorations(
  doc: PMNode,
  defaultFont?: string,
): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    const paragraphFont = node.attrs.styleFontFamily;
    if (typeof paragraphFont === "string" && paragraphFont) {
      const resolved = resolveDocxFontStack(paragraphFont, defaultFont);
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          style: `font-family:${resolved.fontFamily};${resolved.fontWeight ? `font-weight:${resolved.fontWeight};` : ""}`,
        }),
      );
    }
    if (!node.isText) return;
    const family = node.marks.find((mark) => mark.type.name === "textStyle")
      ?.attrs.fontFamily;
    if (typeof family !== "string" || !family) return;
    const resolved = resolveDocxFontStack(family, defaultFont);
    const weight =
      resolved.fontWeight &&
      !node.marks.some((mark) => mark.type.name === "bold")
        ? `font-weight:${resolved.fontWeight};`
        : "";
    decorations.push(
      Decoration.inline(pos, pos + node.nodeSize, {
        style: `font-family:${resolved.fontFamily};${weight}`,
      }),
    );
  });
  return DecorationSet.create(doc, decorations);
}
