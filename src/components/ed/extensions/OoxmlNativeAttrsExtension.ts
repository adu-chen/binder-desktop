import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { CellBorders, CellMargins } from "../../../docxEngine/types";

type BorderSideSpec = CellBorders["top"];

function borderSpecToCss(spec: BorderSideSpec): string | null {
  if (!spec || !spec.style) return null;
  if (spec.style === "none" || spec.style === "nil") return "none";
  const rawWidthPx = ((spec.szEighths ?? 4) / 8) * (96 / 72);
  const style =
    spec.style === "dashed"
      ? "dashed"
      : spec.style === "dotted"
        ? "dotted"
        : spec.style === "double"
          ? "double"
          : "solid";
  // CSS border-collapse conflict resolution: solid beats dashed/dotted of equal width.
  // Bump dashed/dotted/double cells slightly so explicit per-cell accent borders stay visible.
  const minWidthPx = style === "double" ? 2.5 : (style === "dashed" || style === "dotted") && (spec.szEighths ?? 4) >= 6 ? 1.75 : 0.75;
  const widthPx = Math.max(minWidthPx, rawWidthPx);
  const color =
    spec.color && spec.color !== "auto"
      ? (spec.color.startsWith("#") ? spec.color : `#${spec.color}`)
      : "#334155";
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

function cellMarginsToCss(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const mar = raw as CellMargins;
  const parts: string[] = [];
  const toPx = (twips: unknown): string | null => {
    if (typeof twips !== "number" || !Number.isFinite(twips) || twips < 0) return null;
    return `${Math.round((twips / 15) * 10) / 10}px`;
  };
  const t = toPx(mar.top);
  const r = toPx(mar.right);
  const b = toPx(mar.bottom);
  const l = toPx(mar.left);
  if (t) parts.push(`padding-top:${t}`);
  if (r) parts.push(`padding-right:${r}`);
  if (b) parts.push(`padding-bottom:${b}`);
  if (l) parts.push(`padding-left:${l}`);
  return parts.join(";");
}

function syncTableWrapperStyles(view: EditorView): void {
  const wrappers = view.dom.querySelectorAll<HTMLElement>(".tableWrapper");
  for (const wrapper of wrappers) {
    const tbl = wrapper.querySelector<HTMLTableElement>(":scope > table");
    if (!tbl) continue;

    const isBidi = wrapper.getAttribute("data-ooxml-bidi") === "1";
    tbl.style.direction = isBidi ? "rtl" : "";

    const rawSpacing = wrapper.getAttribute("data-ooxml-cell-spacing");
    const spacingTwips = rawSpacing ? Number(rawSpacing) : 0;
    if (Number.isFinite(spacingTwips) && spacingTwips > 0) {
      const spacingPx = Math.max(1, Math.round((spacingTwips / 15) * 10) / 10);
      tbl.style.borderCollapse = "separate";
      tbl.style.borderSpacing = `${spacingPx}px`;
    } else {
      tbl.style.borderCollapse = "";
      tbl.style.borderSpacing = "";
    }

    const rawPct = wrapper.getAttribute("data-ooxml-width-pct");
    const widthPct = rawPct ? Number(rawPct) : 0;
    if (Number.isFinite(widthPct) && widthPct > 0 && widthPct < 99.5) {
      tbl.style.width = `${widthPct}%`;
      tbl.style.minWidth = "0";
    } else {
      tbl.style.width = "";
      tbl.style.minWidth = "";
    }

    const align = wrapper.getAttribute("data-ooxml-tbl-align");
    if (align === "center") {
      tbl.style.marginLeft = "auto";
      tbl.style.marginRight = "auto";
    } else if (align === "right") {
      tbl.style.marginLeft = "auto";
      tbl.style.marginRight = "0";
    } else {
      tbl.style.marginLeft = "";
      tbl.style.marginRight = "";
    }
  }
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
                if (node.attrs.ooxmlBidiVisual === true) {
                  decoAttrs["data-ooxml-bidi"] = "1";
                }
                if (typeof node.attrs.ooxmlCellSpacing === "number" && node.attrs.ooxmlCellSpacing > 0) {
                  decoAttrs["data-ooxml-cell-spacing"] = String(node.attrs.ooxmlCellSpacing);
                }
                if (typeof node.attrs.ooxmlWidthPct === "number" && node.attrs.ooxmlWidthPct > 0) {
                  decoAttrs["data-ooxml-width-pct"] = String(node.attrs.ooxmlWidthPct);
                }
                if (typeof node.attrs.ooxmlAlign === "string" && node.attrs.ooxmlAlign) {
                  decoAttrs["data-ooxml-tbl-align"] = node.attrs.ooxmlAlign;
                }
                if (Object.keys(decoAttrs).length > 0) {
                  decos.push(Decoration.node(pos, pos + node.nodeSize, decoAttrs));
                }
              }
            });
            return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          },
        },
        view(editorView) {
          syncTableWrapperStyles(editorView);
          return {
            update(view) {
              syncTableWrapperStyles(view);
            },
          };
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
          ooxmlNativeSnapshot: {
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
          ooxmlBidiVisual: {
            default: null,
            parseHTML: (el) => (el.getAttribute("data-ooxml-bidi") === "1" ? true : null),
            renderHTML: (attrs) => (attrs.ooxmlBidiVisual ? { "data-ooxml-bidi": "1", dir: "rtl" } : {}),
          },
          ooxmlCellSpacing: {
            default: null,
            parseHTML: (el) => {
              const raw = el.getAttribute("data-ooxml-cell-spacing");
              const n = raw ? Number(raw) : Number.NaN;
              return Number.isFinite(n) && n > 0 ? n : null;
            },
            renderHTML: (attrs) =>
              typeof attrs.ooxmlCellSpacing === "number" && attrs.ooxmlCellSpacing > 0
                ? { "data-ooxml-cell-spacing": String(attrs.ooxmlCellSpacing) }
                : {},
          },
          ooxmlWidthPct: {
            default: null,
            parseHTML: (el) => {
              const raw = el.getAttribute("data-ooxml-width-pct");
              const n = raw ? Number(raw) : Number.NaN;
              return Number.isFinite(n) && n > 0 ? n : null;
            },
            renderHTML: (attrs) =>
              typeof attrs.ooxmlWidthPct === "number" && attrs.ooxmlWidthPct > 0
                ? { "data-ooxml-width-pct": String(attrs.ooxmlWidthPct) }
                : {},
          },
          ooxmlCellMar: {
            default: null,
            parseHTML: (el) => parseJsonAttr<CellMargins>(el.getAttribute("data-ooxml-tbl-cell-mar")),
            renderHTML: () => ({}),
          },
          ooxmlAlign: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-ooxml-tbl-align"),
            renderHTML: (attrs) =>
              typeof attrs.ooxmlAlign === "string" && attrs.ooxmlAlign
                ? { "data-ooxml-tbl-align": attrs.ooxmlAlign }
                : {},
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
          ooxmlTextDirection: {
            default: null,
            parseHTML: (el) => {
              const v = el.getAttribute("data-ooxml-text-dir");
              return v === "tbRl" || v === "btLr" ? v : null;
            },
            renderHTML: (attrs) => {
              if (attrs.ooxmlTextDirection === "tbRl") {
                return {
                  "data-ooxml-text-dir": "tbRl",
                  style: "writing-mode:vertical-rl;text-orientation:mixed",
                };
              }
              if (attrs.ooxmlTextDirection === "btLr") {
                return {
                  "data-ooxml-text-dir": "btLr",
                  style: "writing-mode:vertical-rl;transform:rotate(180deg)",
                };
              }
              return {};
            },
          },
          ooxmlCellMar: {
            default: null,
            parseHTML: (el) => parseJsonAttr<CellMargins>(el.getAttribute("data-ooxml-cell-mar")),
            renderHTML: (attrs) => {
              const style = cellMarginsToCss(attrs.ooxmlCellMar);
              return style ? { style } : {};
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
