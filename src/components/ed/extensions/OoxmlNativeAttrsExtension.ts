import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { CellBorders } from "../../../docxEngine/types";

type BorderSideSpec = CellBorders["top"];

function borderSpecToCss(spec: BorderSideSpec): string | null {
  if (!spec || !spec.style) return null;
  if (spec.style === "none" || spec.style === "nil") return "none";
  const widthPx = Math.max(0.75, ((spec.szEighths ?? 4) / 8) * (96 / 72));
  const color =
    spec.color && spec.color !== "auto"
      ? (spec.color.startsWith("#") ? spec.color : `#${spec.color}`)
      : "#334155";
  const style =
    spec.style === "dashed"
      ? "dashed"
      : spec.style === "dotted"
        ? "dotted"
        : spec.style === "double"
          ? "double"
          : "solid";
  return `${widthPx.toFixed(2)}px ${style} ${color}`;
}

function cellBordersToStyle(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const borders = raw as CellBorders;
  const parts: string[] = [];
  const top = borderSpecToCss(borders.top);
  const right = borderSpecToCss(borders.right);
  const bottom = borderSpecToCss(borders.bottom);
  const left = borderSpecToCss(borders.left);
  if (top) parts.push(`border-top:${top}`);
  if (right) parts.push(`border-right:${right}`);
  if (bottom) parts.push(`border-bottom:${bottom}`);
  if (left) parts.push(`border-left:${left}`);
  return parts.join(";");
}

function parseJsonAttr<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-DATA-ED-ED-EDIT-103, BR-ED-DATA-007-DATA-ED-ED-EDIT-103
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003, BR-ED-DATA-007
 * boundary: in=tiptapParagraphTableCellAndImageNodes | out=ooxmlNativePassthroughAndCellStyleAttrs | does_not=mutate_disk_or_break_starterkit_nodes
 */
export const OoxmlNativeAttrsExtension = Extension.create({
  name: "ooxmlNativeAttrs",

  addProseMirrorPlugins() {
    const key = new PluginKey("ooxmlTableStyleAttr");
    return [
      new Plugin({
        key,
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name === "table") {
                const decoAttrs: Record<string, string> = {};
                if (typeof node.attrs.ooxmlTblStyleId === "string" && node.attrs.ooxmlTblStyleId) {
                  decoAttrs["data-ooxml-tbl-style-id"] = node.attrs.ooxmlTblStyleId;
                }
                if (typeof node.attrs.borderStyle === "string" && node.attrs.borderStyle && node.attrs.borderStyle !== "full") {
                  decoAttrs["data-binder-table-border"] = node.attrs.borderStyle;
                }
                if (Object.keys(decoAttrs).length > 0) {
                  decos.push(Decoration.node(pos, pos + node.nodeSize, decoAttrs));
                }
              }
            });
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
        },
      }),
    ];
  },

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading", "listItem", "blockquote", "codeBlock"],
        attributes: {
          ooxmlStyleId: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-ooxml-style-id"),
            renderHTML: (attrs) =>
              attrs.ooxmlStyleId ? { "data-ooxml-style-id": String(attrs.ooxmlStyleId) } : {},
          },
          ooxmlRawPPr: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-ooxml-raw-ppr"),
            renderHTML: () => ({}),
          },
          ooxmlOriginalXml: {
            default: null,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
          ooxmlNumId: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-ooxml-num-id"),
            renderHTML: (attrs) =>
              attrs.ooxmlNumId ? { "data-ooxml-num-id": String(attrs.ooxmlNumId) } : {},
          },
          ooxmlIlvl: {
            default: null,
            parseHTML: (el) => {
              const v = el.getAttribute("data-ooxml-ilvl");
              if (v === null) return null;
              const n = Number.parseInt(v, 10);
              return Number.isFinite(n) ? n : null;
            },
            renderHTML: (attrs) =>
              attrs.ooxmlIlvl !== null && attrs.ooxmlIlvl !== undefined
                ? { "data-ooxml-ilvl": String(attrs.ooxmlIlvl) }
                : {},
          },
          ooxmlTabs: {
            default: null,
            parseHTML: (el) => parseJsonAttr(el.getAttribute("data-ooxml-tabs")),
            renderHTML: () => ({}),
          },
        },
      },
      {
        types: ["table"],
        attributes: {
          ooxmlTblStyleId: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-ooxml-tbl-style-id"),
            renderHTML: (attrs) =>
              attrs.ooxmlTblStyleId ? { "data-ooxml-tbl-style-id": String(attrs.ooxmlTblStyleId) } : {},
          },
          ooxmlOriginalXml: {
            default: null,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
          ooxmlBorders: {
            default: null,
            parseHTML: (el) => parseJsonAttr(el.getAttribute("data-ooxml-tbl-borders")),
            renderHTML: () => ({}),
          },
          ooxmlColWidthsTwips: {
            default: null,
            parseHTML: (el) => parseJsonAttr(el.getAttribute("data-ooxml-col-twips")),
            renderHTML: () => ({}),
          },
        },
      },
      {
        types: ["tableCell", "tableHeader"],
        attributes: {
          ooxmlRawTcPr: {
            default: null,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
          ooxmlBorders: {
            default: null,
            parseHTML: (el) => parseJsonAttr<CellBorders>(el.getAttribute("data-ooxml-cell-borders")),
            renderHTML: (attrs) => {
              const style = cellBordersToStyle(attrs.ooxmlBorders);
              return style ? { style } : {};
            },
          },
          ooxmlVAlign: {
            default: null,
            parseHTML: (el) => {
              const v = el.getAttribute("data-ooxml-valign");
              return v === "top" || v === "center" || v === "bottom" ? v : null;
            },
            renderHTML: (attrs) => {
              if (!attrs.ooxmlVAlign) return {};
              const cssVal = attrs.ooxmlVAlign === "center" ? "middle" : String(attrs.ooxmlVAlign);
              return {
                "data-ooxml-valign": String(attrs.ooxmlVAlign),
                style: `vertical-align:${cssVal}`,
              };
            },
          },
        },
      },
      {
        types: ["image"],
        attributes: {
          ooxmlOriginalXml: {
            default: null,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
        },
      },
      {
        types: ["coverPage", "tocBlock", "shape", "callout"],
        attributes: {
          ooxmlOriginalXml: {
            default: null,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
          ooxmlNativeSnapshot: {
            default: null,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
        },
      },
      {
        types: ["image", "shape", "columnChart", "protectedDocxObject"],
        attributes: {
          ooxmlWrap: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-ooxml-wrap"),
            renderHTML: (attrs) =>
              attrs.ooxmlWrap ? { "data-ooxml-wrap": String(attrs.ooxmlWrap) } : {},
          },
          layoutOffsetX: {
            default: null,
            parseHTML: (el) => {
              const raw = el.getAttribute("data-layout-offset-x");
              if (raw === null || raw === "") return null;
              const n = Number(raw);
              return Number.isFinite(n) ? Math.round(n) : null;
            },
            renderHTML: (attrs) =>
              typeof attrs.layoutOffsetX === "number" && Number.isFinite(attrs.layoutOffsetX)
                ? { "data-layout-offset-x": String(Math.round(attrs.layoutOffsetX)) }
                : {},
          },
          layoutOffsetY: {
            default: null,
            parseHTML: (el) => {
              const raw = el.getAttribute("data-layout-offset-y");
              if (raw === null || raw === "") return null;
              const n = Number(raw);
              return Number.isFinite(n) ? Math.round(n) : null;
            },
            renderHTML: (attrs) =>
              typeof attrs.layoutOffsetY === "number" && Number.isFinite(attrs.layoutOffsetY)
                ? { "data-layout-offset-y": String(Math.round(attrs.layoutOffsetY)) }
                : {},
          },
          layoutZOrder: {
            default: null,
            parseHTML: (el) => {
              const raw = el.getAttribute("data-layout-z-order");
              if (raw === null || raw === "") return null;
              const n = Number(raw);
              return Number.isFinite(n) ? Math.round(n) : null;
            },
            renderHTML: (attrs) =>
              typeof attrs.layoutZOrder === "number" && Number.isFinite(attrs.layoutZOrder)
                ? { "data-layout-z-order": String(Math.round(attrs.layoutZOrder)) }
                : {},
          },
        },
      },
    ];
  },
});
