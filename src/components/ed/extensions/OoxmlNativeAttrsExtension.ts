import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { CellBorder, CellBorders, CellMargins, TableBorders } from "../../../docxEngine/types";

type BorderSideSpec = CellBorder | undefined;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-419
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=OoxmlBorderSpec | out=CssBorderValue | does_not=own_decision
 */
export function borderSpecToCss(spec: BorderSideSpec): string | null {
  if (!spec || !spec.style) return null;
  const rawStyle = spec.style.toLowerCase();
  if (rawStyle === "none" || rawStyle === "nil") return "none";
  const widthPt = spec.szEighths ? Math.max(0.5, spec.szEighths / 8) : 0.75;
  const lineStyle =
    rawStyle === "double" || rawStyle.includes("thinthick") || rawStyle.includes("thickthin")
      ? "double"
      : rawStyle.includes("dash")
        ? "dashed"
        : rawStyle.includes("dot")
          ? "dotted"
          : "solid";
  // Match DocxPreview.tsx: CSS `double` requires >= 3pt (or 2x widthPt) to visibly split into twin lines.
  const effPt = lineStyle === "double" ? Math.max(3, widthPt * 2) : widthPt;
  const color =
    spec.color && spec.color !== "auto"
      ? (spec.color.startsWith("#") ? spec.color : `#${spec.color}`)
      : "#334155";
  return `${effPt.toFixed(2)}pt ${lineStyle} ${color}`;
}

function presetToFallbackTableBorders(borderStyle: unknown): TableBorders | undefined {
  if (borderStyle === "none") {
    const noneSide: CellBorder = { style: "none", szEighths: 0 };
    return { top: noneSide, right: noneSide, bottom: noneSide, left: noneSide, insideH: noneSide, insideV: noneSide };
  }
  if (borderStyle === "horizontal") {
    const noneSide: CellBorder = { style: "none", szEighths: 0 };
    const outerSide: CellBorder = { style: "single", szEighths: 12, color: "334155" };
    const innerH: CellBorder = { style: "single", szEighths: 4, color: "CBD5E1" };
    return { top: outerSide, bottom: outerSide, left: noneSide, right: noneSide, insideH: innerH, insideV: noneSide };
  }
  if (borderStyle === "grid") {
    const side: CellBorder = { style: "single", szEighths: 4, color: "D9D9D9" };
    return { top: side, right: side, bottom: side, left: side, insideH: side, insideV: side };
  }
  return undefined;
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

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-357
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TableWrapperElementAndHtmlTableElement | out=SynchronizedDomTableColgroupAndWidthStyles | effect=memory | does_not=mutate_prosemirror_doc_or_write_disk | consumer=BR-ED-DATA-003
 */
/**
 * Wave 3 F2：将表格显式列宽（百分比或像素 colwidth / ooxmlColWidthsTwips）同步到 DOM `<colgroup>` 与 `<table>`，
 * 确保列宽收缩后 `table.style.width` 与 `minWidth` 随之收缩（不再被清空后退回内容撑宽造成横向溢出）。
 */
export function applyTableColumnWidthsToDom(wrapper: HTMLElement, tbl: HTMLTableElement): void {
  const rawPct = wrapper.getAttribute("data-ooxml-width-pct");
  const widthPct = rawPct ? Number(rawPct) : 0;
  if (Number.isFinite(widthPct) && widthPct > 0 && widthPct < 99.5) {
    tbl.style.width = `${widthPct}%`;
    tbl.style.minWidth = "0";
    tbl.style.maxWidth = "100%";
    tbl.style.tableLayout = "";
    return;
  }

  const rawColsAttr = wrapper.getAttribute("data-ooxml-col-widths-px");
  const parsedCols = rawColsAttr
    ? rawColsAttr
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0)
        .map((n) => Math.max(24, Math.round(n)))
    : [];

  const syncColgroupAndTable = (targetTbl: HTMLTableElement, widths: number[], syncColsFromParsed: boolean) => {
    const targetCols = Array.from(targetTbl.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
    if (syncColsFromParsed && targetCols.length === widths.length) {
      for (let i = 0; i < widths.length; i += 1) {
        const targetCss = `${widths[i]}px`;
        if (targetCols[i].style.width !== targetCss) {
          targetCols[i].style.width = targetCss;
        }
        // 清除 prosemirror-tables TableView 遗留的 col.style.minWidth，避免与收缩后的列宽冲突
        if (targetCols[i].style.minWidth) {
          targetCols[i].style.minWidth = "";
        }
      }
    }
    if (widths.length > 0) {
      const totalPx = Math.round(widths.reduce((sum, w) => sum + w, 0));
      targetTbl.style.width = `${totalPx}px`;
      targetTbl.style.minWidth = "0";
      targetTbl.style.maxWidth = "100%";
      targetTbl.style.tableLayout = "fixed";
    } else {
      targetTbl.style.width = "";
      targetTbl.style.minWidth = "";
      targetTbl.style.maxWidth = "";
      targetTbl.style.tableLayout = "";
    }
  };

  const colEls = Array.from(tbl.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
  let effectiveWidths: number[] = [];

  if (parsedCols.length > 0) {
    effectiveWidths = parsedCols;
  } else if (colEls.length > 0) {
    const domWidths = colEls.map((col) => {
      const m = /^(\d+(?:\.\d+)?)px$/i.exec(col.style.width.trim());
      return m ? Math.max(24, Math.round(Number(m[1]))) : 0;
    });
    if (domWidths.every((w) => w > 0)) {
      effectiveWidths = domWidths;
    }
  }

  syncColgroupAndTable(tbl, effectiveWidths, parsedCols.length > 0);

  // ED-TABLE-COLWIDTH-CLIP-FIX-01（B1-b）：同步跨页重复表头（tr.ed-table-page-seam > ... > table.ed-table-page-repeat）
  // 的宽度与 <colgroup>，避免主表收缩至 490px 时重复表头仍锁在 602px 反向放大横向溢出（overflowPx 22→112）。
  const repeatTables = tbl.querySelectorAll<HTMLTableElement>("tr.ed-table-page-seam table.ed-table-page-repeat");
  for (const repeatTbl of repeatTables) {
    syncColgroupAndTable(repeatTbl, effectiveWidths, effectiveWidths.length > 0);
  }
}

function syncTableWrapperStyles(view: EditorView): void {
  const wrappers = view.dom.querySelectorAll<HTMLElement>(".tableWrapper");
  for (const wrapper of wrappers) {
    const tbl = wrapper.querySelector<HTMLTableElement>(":scope > table");
    if (!tbl) continue;

    // TEST-GATE-ED-DOCX-01：三线表 horizontal 语义预设需保留；none/grid 仍按 1:1 逐边样式清理。
    const keepLegacyHorizontalPreset =
      wrapper.getAttribute("data-binder-table-border") === "horizontal"
      || tbl.getAttribute("data-binder-table-border") === "horizontal";
    if (wrapper.getAttribute("data-ooxml-resolved-borders") === "1" && !keepLegacyHorizontalPreset) {
      tbl.removeAttribute("data-binder-table-border");
    }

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

    applyTableColumnWidthsToDom(wrapper, tbl);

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
                const tblBorders =
                  node.attrs.ooxmlBorders && typeof node.attrs.ooxmlBorders === "object"
                    ? (node.attrs.ooxmlBorders as TableBorders)
                    : null;
                let anyCellHasBorders = false;
                if (!tblBorders) {
                  node.forEach((row) => {
                    if (anyCellHasBorders) return;
                    row.forEach((cell) => {
                      if (cell.attrs?.ooxmlBorders && typeof cell.attrs.ooxmlBorders === "object") {
                        anyCellHasBorders = true;
                      }
                    });
                  });
                }
                const useResolvedOoxmlBorders = Boolean(tblBorders || anyCellHasBorders);

                if (typeof node.attrs.ooxmlTblStyleId === "string" && node.attrs.ooxmlTblStyleId) {
                  decoAttrs["data-ooxml-tbl-style-id"] = node.attrs.ooxmlTblStyleId;
                }
                // Only emit legacy coarse CSS preset attribute when table has NO resolved OOXML borders;
                // otherwise styles.css `[data-binder-table-border="none"] td { border-color: transparent !important }`
                // would wipe out per-cell <w:tcBorders> (double/dashed/dotted/thick/3pt red).
                if (useResolvedOoxmlBorders) {
                  decoAttrs["data-ooxml-resolved-borders"] = "1";
                }
                // TEST-GATE-ED-DOCX-01：三线表 horizontal 是语义预设（仅约束左右无框线，上下框线仍由
                // 逐单元格内联样式决定），即使已解析 OOXML 边框也必须保留该标记；none/grid 仍按 1:1 抑制。
                const legacyBorderPreset =
                  typeof node.attrs.borderStyle === "string"
                  && node.attrs.borderStyle
                  && node.attrs.borderStyle !== "full"
                    ? node.attrs.borderStyle
                    : null;
                if (legacyBorderPreset && (!useResolvedOoxmlBorders || legacyBorderPreset === "horizontal")) {
                  decoAttrs["data-binder-table-border"] = legacyBorderPreset;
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
                // Wave 3 F2：提取表格显式像素列宽（优先取单元格 colwidth，缺省回退 ooxmlColWidthsTwips / 15）
                try {
                  const colMap = TableMap.get(node);
                  const colPx: Array<number | null> = Array(colMap.width).fill(null);
                  const seenColCells = new Set<number>();
                  for (const cellOff of colMap.map) {
                    if (seenColCells.has(cellOff)) continue;
                    seenColCells.add(cellOff);
                    const cNode = node.nodeAt(cellOff);
                    const cw = cNode?.attrs?.colwidth;
                    if (!Array.isArray(cw) || cw.length === 0) continue;
                    const rect = colMap.findCell(cellOff);
                    for (let k = 0; k < cw.length && rect.left + k < colMap.width; k += 1) {
                      const val = Number(cw[k]);
                      if (Number.isFinite(val) && val > 0 && colPx[rect.left + k] === null) {
                        colPx[rect.left + k] = Math.max(24, Math.round(val));
                      }
                    }
                  }
                  const rawTwips = node.attrs.ooxmlColWidthsTwips;
                  if (Array.isArray(rawTwips) && rawTwips.length === colMap.width) {
                    for (let i = 0; i < colMap.width; i += 1) {
                      if (colPx[i] === null) {
                        const tw = Number(rawTwips[i]);
                        if (Number.isFinite(tw) && tw > 0) colPx[i] = Math.max(24, Math.round(tw / 15));
                      }
                    }
                  }
                  if (colPx.length > 0 && colPx.every((w): w is number => typeof w === "number" && w > 0)) {
                    decoAttrs["data-ooxml-col-widths-px"] = colPx.join(",");
                  }
                } catch (err) {
                  // 忽略畸形表结构（ADU §5.5 禁止静默 catch）
                  console.debug("[ED-ED-EDIT] OoxmlNativeAttrsExtension colWidth skip:", err instanceof Error ? err.message : String(err));
                }
                if (Object.keys(decoAttrs).length > 0) {
                  decos.push(Decoration.node(pos, pos + node.nodeSize, decoAttrs));
                }

                if (useResolvedOoxmlBorders) {
                  try {
                    const map = TableMap.get(node);
                    const effTbl = tblBorders ?? presetToFallbackTableBorders(node.attrs.borderStyle);
                    const seenOffsets = new Set<number>();
                    for (const cellOffset of map.map) {
                      if (seenOffsets.has(cellOffset)) continue;
                      seenOffsets.add(cellOffset);
                      const cellNode = node.nodeAt(cellOffset);
                      if (!cellNode) continue;
                      const rect = map.findCell(cellOffset);
                      const cb =
                        cellNode.attrs?.ooxmlBorders && typeof cellNode.attrs.ooxmlBorders === "object"
                          ? (cellNode.attrs.ooxmlBorders as CellBorders)
                          : undefined;
                      const bTop = borderSpecToCss(cb?.top ?? (rect.top === 0 ? effTbl?.top : effTbl?.insideH));
                      const bBottom = borderSpecToCss(cb?.bottom ?? (rect.bottom === map.height ? effTbl?.bottom : effTbl?.insideH));
                      const bLeft = borderSpecToCss(cb?.left ?? (rect.left === 0 ? effTbl?.left : effTbl?.insideV));
                      const bRight = borderSpecToCss(cb?.right ?? (rect.right === map.width ? effTbl?.right : effTbl?.insideV));
                      const styleParts: string[] = [];
                      if (bTop) styleParts.push(`border-top:${bTop}`);
                      if (bRight) styleParts.push(`border-right:${bRight}`);
                      if (bBottom) styleParts.push(`border-bottom:${bBottom}`);
                      if (bLeft) styleParts.push(`border-left:${bLeft}`);
                      if (styleParts.length > 0) {
                        const cellPos = pos + 1 + cellOffset;
                        decos.push(
                          Decoration.node(cellPos, cellPos + cellNode.nodeSize, {
                            style: styleParts.join(";"),
                          }),
                        );
                      }
                    }
                  } catch {
                    // Malformed transitional table during edit; skip border decorations for this frame
                  }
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
