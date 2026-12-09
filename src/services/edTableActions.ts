import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import type { CellBorder, CellBorders, TableBorders } from "../docxEngine/types";

export type TableBorderStyleValue = "grid" | "horizontal" | "none";
export type TableBorderLineStyle = "single" | "dashed" | "dotted" | "double" | "thick" | "none";
export type TableBorderScope = "cell" | "table";
export type TableBorderEdges = "all" | "outer" | "inner" | "horizontal" | "top" | "bottom" | "left" | "right" | "none";

export interface TableCustomBorderSpec {
  scope: TableBorderScope;
  edges: TableBorderEdges;
  style: TableBorderLineStyle;
  widthPt: number;
  color: string;
}

export const TABLE_BORDER_LINE_OPTIONS: ReadonlyArray<{
  value: TableBorderLineStyle;
  label: string;
  cssStyle: "solid" | "dashed" | "dotted" | "double" | "none";
  previewWidthPx: number;
}> = [
  { value: "single", label: "实线", cssStyle: "solid", previewWidthPx: 1.5 },
  { value: "dashed", label: "虚线", cssStyle: "dashed", previewWidthPx: 1.5 },
  { value: "dotted", label: "点线", cssStyle: "dotted", previewWidthPx: 2 },
  { value: "double", label: "双线", cssStyle: "double", previewWidthPx: 4 },
  { value: "thick", label: "粗线", cssStyle: "solid", previewWidthPx: 3 },
  { value: "none", label: "无", cssStyle: "none", previewWidthPx: 0 },
];

export const TABLE_BORDER_WIDTH_PT_OPTIONS = [0.5, 0.75, 1, 1.5, 2.25, 3, 4.5] as const;

export const TABLE_BORDER_COLOR_PRESETS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: "深海蓝", hex: "#1F4E79" },
  { label: "深岩灰", hex: "#334155" },
  { label: "纯黑", hex: "#000000" },
  { label: "浅灰", hex: "#CBD5E1" },
  { label: "朱砂红", hex: "#C00000" },
  { label: "商务蓝", hex: "#2563EB" },
  { label: "森林绿", hex: "#15803D" },
  { label: "丁香紫", hex: "#7030A0" },
  { label: "琥珀橙", hex: "#D97706" },
];

export interface ActiveTableLocation {
  tablePos: number;
  tableNode: PMNode;
  map: TableMap;
  row: number;
  col: number;
  cellPos: number | null;
}

/** 定位当前选区所在的表格、逻辑行列与活动单元格位置。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-QUERY-ED-ED-EDIT-407
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorOrNull | out=ActiveTableLocationOrNull | does_not=own_decision
 */
export function findActiveTableLocation(editor: Editor | null): ActiveTableLocation | null {
  if (!editor || editor.isDestroyed || !editor.state?.selection) return null;
  const { doc, selection } = editor.state;
  let tablePos: number | null = null;
  let cellPos: number | null = null;

  if (selection instanceof NodeSelection && selection.node.type.name === "table") {
    tablePos = selection.from;
  } else {
    const $from = selection.$from;
    for (let d = $from.depth; d > 0; d -= 1) {
      const node = $from.node(d);
      if (cellPos === null && (node.type.name === "tableCell" || node.type.name === "tableHeader")) {
        cellPos = $from.before(d);
      }
      if (node.type.name === "table") {
        tablePos = $from.before(d);
        break;
      }
    }
  }

  if (tablePos === null) return null;
  const tableNode = doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== "table") return null;

  const map = TableMap.get(tableNode);
  if (map.width === 0 || map.height === 0) return null;

  let row = 0;
  let col = 0;
  if (cellPos !== null) {
    try {
      const rect = map.findCell(cellPos - (tablePos + 1));
      row = rect.top;
      col = rect.left;
    } catch {
      row = 0;
      col = 0;
    }
  }

  return { tablePos, tableNode, map, row, col, cellPos };
}

/** 选中整张表格。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-415
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=WholeTableSelected | effect=memory | does_not=own_conflict_policy
 */
export function selectWholeTable(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || loc.map.map.length === 0) return false;
  const firstCell = loc.tablePos + 1 + loc.map.map[0];
  const lastCell = loc.tablePos + 1 + loc.map.map[loc.map.map.length - 1];
  const sel = CellSelection.create(editor.state.doc, firstCell, lastCell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
  return true;
}

/** 选中光标所在的整行。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-416
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=TableRowSelected | effect=memory | does_not=own_conflict_policy
 */
export function selectTableRow(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, map, row } = loc;
  const rowStart = row * map.width;
  const firstCell = tablePos + 1 + map.map[rowStart];
  const lastCell = tablePos + 1 + map.map[rowStart + map.width - 1];
  const sel = CellSelection.create(editor.state.doc, firstCell, lastCell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
  return true;
}

/** 选中光标所在的整列。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-417
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=TableColumnSelected | effect=memory | does_not=own_conflict_policy
 */
export function selectTableColumn(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, map, col } = loc;
  const topCell = tablePos + 1 + map.map[col];
  const bottomCell = tablePos + 1 + map.map[(map.height - 1) * map.width + col];
  const sel = CellSelection.create(editor.state.doc, topCell, bottomCell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
  return true;
}

/** 在当前行下方复制整行（若当前为表头行，复制出的新行自动转为普通数据单元格）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-418
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=DuplicatedTableRow | effect=memory | does_not=own_conflict_policy
 */
export function duplicateCurrentTableRow(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode, row } = loc;
  if (row < 0 || row >= tableNode.childCount) return false;

  const { schema } = editor.state;
  const tableCellType = schema.nodes.tableCell;
  const tableRowType = schema.nodes.tableRow;
  if (!tableCellType || !tableRowType) return false;

  let rowOffset = 0;
  for (let i = 0; i < row; i += 1) {
    rowOffset += tableNode.child(i).nodeSize;
  }
  const sourceRow = tableNode.child(row);
  const insertPos = tablePos + 1 + rowOffset + sourceRow.nodeSize;

  const clonedCells: PMNode[] = [];
  sourceRow.forEach((cell) => {
    const nextType = cell.type.name === "tableHeader" ? tableCellType : cell.type;
    clonedCells.push(nextType.create({ ...cell.attrs, rowspan: 1 }, cell.content, cell.marks));
  });
  const clonedRow = tableRowType.create(
    { ...sourceRow.attrs, repeatHeader: null },
    clonedCells,
    sourceRow.marks,
  );

  const tr = editor.state.tr.insert(insertPos, clonedRow);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 2)));
  } catch {
    // 保留默认选区
  }
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

/** 读取当前逻辑列的显式列宽（px），未设置返回 null。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-QUERY-ED-ED-EDIT-408
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=ColumnWidthPxOrNull | does_not=own_decision
 */
export function readActiveColumnWidth(editor: Editor): number | null {
  const loc = findActiveTableLocation(editor);
  if (!loc) return null;
  const { tableNode, map, row, col } = loc;
  const offset = map.map[row * map.width + col];
  const cell = tableNode.nodeAt(offset);
  if (!cell || !Array.isArray(cell.attrs.colwidth)) return null;
  const startCol = map.colCount(offset);
  const w = cell.attrs.colwidth[col - startCol];
  return typeof w === "number" && w > 0 ? Math.round(w) : null;
}

/** 精确设置当前逻辑列宽度（40–1000 px），同步更新该列所有单元格的 colwidth。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-419
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndWidthPx | out=ColumnWidthApplied | effect=memory | does_not=own_conflict_policy
 */
export function setActiveColumnWidth(editor: Editor, widthPx: number): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || !Number.isFinite(widthPx)) return false;
  const clamped = Math.max(40, Math.min(1000, Math.round(widthPx)));
  const { tablePos, tableNode, map, col } = loc;
  const tr = editor.state.tr;
  const seen = new Set<number>();

  for (let r = 0; r < map.height; r += 1) {
    const offset = map.map[r * map.width + col];
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell) continue;
    const colspan = Math.max(1, Number(cell.attrs.colspan ?? 1));
    const startCol = map.colCount(offset);
    const rel = col - startCol;
    if (rel < 0 || rel >= colspan) continue;
    const widths = Array.isArray(cell.attrs.colwidth)
      ? [...cell.attrs.colwidth]
      : Array(colspan).fill(0);
    widths[rel] = clamped;
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, { ...cell.attrs, colwidth: widths });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 清空整表固定列宽，恢复自动适应内容宽度。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-420
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=ColumnWidthsReset | effect=memory | does_not=own_conflict_policy
 */
export function resetTableColumnWidths(editor: Editor): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode, map } = loc;
  const tr = editor.state.tr;
  const seen = new Set<number>();

  for (const offset of map.map) {
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell || cell.attrs.colwidth == null) continue;
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, { ...cell.attrs, colwidth: null });
  }

  if (tableNode.attrs.ooxmlColWidthsTwips != null) {
    tr.setNodeMarkup(tablePos, undefined, { ...tableNode.attrs, ooxmlColWidthsTwips: null });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 均分表格各列宽度。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-421
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndTotalWidth | out=ColumnsDistributed | effect=memory | does_not=own_conflict_policy
 */
export function distributeTableColumns(editor: Editor, totalWidth = 600): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || loc.map.width <= 0) return false;
  const { tablePos, tableNode, map } = loc;
  const equalWidth = Math.max(48, Math.round(totalWidth / map.width));
  const tr = editor.state.tr;
  const seen = new Set<number>();

  for (const offset of map.map) {
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell) continue;
    const colspan = Math.max(1, Number(cell.attrs.colspan ?? 1));
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, {
      ...cell.attrs,
      colwidth: Array.from({ length: colspan }, () => equalWidth),
    });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

function normalizeBorderHex6(raw: string): string {
  const clean = raw.trim().replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean)) return clean;
  if (/^[0-9A-F]{3}$/.test(clean)) {
    return `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  return "334155";
}

function defaultTableBordersForPreset(borderStyle: unknown): TableBorders {
  const noneSide: CellBorder = { style: "none", szEighths: 0 };
  if (borderStyle === "none") {
    return { top: noneSide, right: noneSide, bottom: noneSide, left: noneSide, insideH: noneSide, insideV: noneSide };
  }
  if (borderStyle === "horizontal") {
    const outer: CellBorder = { style: "single", szEighths: 12, color: "334155" };
    const innerH: CellBorder = { style: "single", szEighths: 4, color: "CBD5E1" };
    return { top: outer, bottom: outer, left: noneSide, right: noneSide, insideH: innerH, insideV: noneSide };
  }
  const side: CellBorder = { style: "single", szEighths: 4, color: "D9D9D9" };
  return { top: side, right: side, bottom: side, left: side, insideH: side, insideV: side };
}

function inferBorderPresetFromTableBorders(tb: TableBorders): TableBorderStyleValue {
  const isNone = (s: CellBorder | undefined) => !s || !s.style || s.style === "none" || s.style === "nil";
  if (isNone(tb.top) && isNone(tb.bottom) && isNone(tb.left) && isNone(tb.right) && isNone(tb.insideH) && isNone(tb.insideV)) {
    return "none";
  }
  if (isNone(tb.left) && isNone(tb.right) && isNone(tb.insideV) && (!isNone(tb.top) || !isNone(tb.bottom))) {
    return "horizontal";
  }
  return "grid";
}

/** 读取当前单元格或表格的主导边框样式，供工具栏「边框样式」面板初始化。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-QUERY-ED-ED-EDIT-409
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=BorderSummaryOrNull | does_not=own_decision
 */
export function readActiveBorderSummary(editor: Editor | null): {
  style: TableBorderLineStyle;
  widthPt: number;
  color: string;
} {
  const fallback = { style: "single" as TableBorderLineStyle, widthPt: 1, color: "#1F4E79" };
  const loc = findActiveTableLocation(editor);
  if (!loc) return fallback;
  const cellNode = loc.cellPos !== null ? editor?.state.doc.nodeAt(loc.cellPos) : null;
  const cb = cellNode?.attrs?.ooxmlBorders as CellBorders | undefined;
  const tb = loc.tableNode.attrs?.ooxmlBorders as TableBorders | undefined;
  const sample: CellBorder | undefined =
    cb?.top ?? cb?.bottom ?? cb?.left ?? cb?.right
    ?? tb?.top ?? tb?.bottom ?? tb?.insideH ?? tb?.left ?? tb?.right ?? tb?.insideV;
  if (!sample || !sample.style) return fallback;
  const raw = sample.style.toLowerCase();
  const style: TableBorderLineStyle =
    raw === "none" || raw === "nil"
      ? "none"
      : raw === "double"
        ? "double"
        : raw.includes("dash")
          ? "dashed"
          : raw.includes("dot")
            ? "dotted"
            : raw === "thick"
              ? "thick"
              : "single";
  const widthPt = sample.szEighths && sample.szEighths > 0
    ? Math.max(0.5, Math.round((sample.szEighths / 8) * 100) / 100)
    : 1;
  const color = sample.color && sample.color !== "auto"
    ? `#${normalizeBorderHex6(sample.color)}`
    : "#334155";
  return { style, widthPt, color };
}

/** 应用精细表格/单元格边框样式（线型、线宽、颜色、作用边线），实时渲染并原生写回 DOCX <w:tblBorders>/<w:tcBorders>。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-422
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndBorderSpec | out=CustomBordersApplied | effect=memory | does_not=own_conflict_policy
 */
export function applyTableCustomBorders(editor: Editor, spec: TableCustomBorderSpec): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode, map } = loc;
  const tr = editor.state.tr;
  const noneSide: CellBorder = { style: "none", szEighths: 0 };
  const sideSpec: CellBorder =
    spec.edges === "none" || spec.style === "none"
      ? noneSide
      : {
          style: spec.style,
          szEighths: Math.max(2, Math.round(spec.widthPt * 8)),
          color: normalizeBorderHex6(spec.color),
        };

  const existingTblBorders: TableBorders =
    tableNode.attrs?.ooxmlBorders && typeof tableNode.attrs.ooxmlBorders === "object"
      ? { ...(tableNode.attrs.ooxmlBorders as TableBorders) }
      : defaultTableBordersForPreset(tableNode.attrs?.borderStyle);

  if (spec.scope === "table") {
    const nextTbl: TableBorders = { ...existingTblBorders };
    switch (spec.edges) {
      case "all":
        nextTbl.top = sideSpec;
        nextTbl.bottom = sideSpec;
        nextTbl.left = sideSpec;
        nextTbl.right = sideSpec;
        nextTbl.insideH = sideSpec;
        nextTbl.insideV = sideSpec;
        break;
      case "none":
        nextTbl.top = noneSide;
        nextTbl.bottom = noneSide;
        nextTbl.left = noneSide;
        nextTbl.right = noneSide;
        nextTbl.insideH = noneSide;
        nextTbl.insideV = noneSide;
        break;
      case "outer":
        nextTbl.top = sideSpec;
        nextTbl.bottom = sideSpec;
        nextTbl.left = sideSpec;
        nextTbl.right = sideSpec;
        break;
      case "inner":
        nextTbl.insideH = sideSpec;
        nextTbl.insideV = sideSpec;
        break;
      case "horizontal":
        nextTbl.top = sideSpec;
        nextTbl.bottom = sideSpec;
        nextTbl.insideH = sideSpec;
        nextTbl.left = noneSide;
        nextTbl.right = noneSide;
        nextTbl.insideV = noneSide;
        break;
      case "top":
        nextTbl.top = sideSpec;
        break;
      case "bottom":
        nextTbl.bottom = sideSpec;
        break;
      case "left":
        nextTbl.left = sideSpec;
        break;
      case "right":
        nextTbl.right = sideSpec;
        break;
    }

    tr.setNodeMarkup(tablePos, undefined, {
      ...tableNode.attrs,
      borderStyle: inferBorderPresetFromTableBorders(nextTbl),
      ooxmlBorders: nextTbl,
      ooxmlOriginalXml: null,
    });

    // Clear conflicting per-cell borders when user resets whole table to uniform all/none/horizontal
    if (spec.edges === "all" || spec.edges === "none" || spec.edges === "horizontal") {
      const seen = new Set<number>();
      for (const offset of map.map) {
        if (seen.has(offset)) continue;
        seen.add(offset);
        const cell = tableNode.nodeAt(offset);
        if (cell?.attrs?.ooxmlBorders) {
          tr.setNodeMarkup(tablePos + 1 + offset, undefined, {
            ...cell.attrs,
            ooxmlBorders: null,
          });
        }
      }
    }

    editor.view.dispatch(tr);
    return true;
  }

  // scope === "cell": collect active CellSelection cells or single active cell
  const targetOffsets = new Set<number>();
  const sel = editor.state.selection;
  if (sel instanceof CellSelection) {
    sel.forEachCell((_node, pos) => {
      const rel = pos - (tablePos + 1);
      if (rel >= 0 && rel < tableNode.content.size) targetOffsets.add(rel);
    });
  } else if (loc.cellPos !== null) {
    targetOffsets.add(loc.cellPos - (tablePos + 1));
  }
  if (targetOffsets.size === 0) return false;

  // Materialize table-level ooxmlBorders so CSS presets never override custom per-cell borders
  tr.setNodeMarkup(tablePos, undefined, {
    ...tableNode.attrs,
    ooxmlBorders: existingTblBorders,
    ooxmlOriginalXml: null,
  });

  let minTop = Number.POSITIVE_INFINITY;
  let maxBottom = -1;
  let minLeft = Number.POSITIVE_INFINITY;
  let maxRight = -1;
  const rects = new Map<number, { top: number; bottom: number; left: number; right: number }>();
  for (const offset of targetOffsets) {
    const r = map.findCell(offset);
    rects.set(offset, r);
    minTop = Math.min(minTop, r.top);
    maxBottom = Math.max(maxBottom, r.bottom);
    minLeft = Math.min(minLeft, r.left);
    maxRight = Math.max(maxRight, r.right);
  }

  for (const offset of targetOffsets) {
    const cell = tableNode.nodeAt(offset);
    const rect = rects.get(offset);
    if (!cell || !rect) continue;
    const prev: CellBorders =
      cell.attrs?.ooxmlBorders && typeof cell.attrs.ooxmlBorders === "object"
        ? { ...(cell.attrs.ooxmlBorders as CellBorders) }
        : {};
    switch (spec.edges) {
      case "all":
        prev.top = sideSpec;
        prev.bottom = sideSpec;
        prev.left = sideSpec;
        prev.right = sideSpec;
        break;
      case "none":
        prev.top = noneSide;
        prev.bottom = noneSide;
        prev.left = noneSide;
        prev.right = noneSide;
        break;
      case "outer":
        if (rect.top === minTop) prev.top = sideSpec;
        if (rect.bottom === maxBottom) prev.bottom = sideSpec;
        if (rect.left === minLeft) prev.left = sideSpec;
        if (rect.right === maxRight) prev.right = sideSpec;
        break;
      case "inner":
        if (rect.top > minTop) prev.top = sideSpec;
        if (rect.bottom < maxBottom) prev.bottom = sideSpec;
        if (rect.left > minLeft) prev.left = sideSpec;
        if (rect.right < maxRight) prev.right = sideSpec;
        break;
      case "horizontal":
        prev.top = sideSpec;
        prev.bottom = sideSpec;
        break;
      case "top":
        prev.top = sideSpec;
        break;
      case "bottom":
        prev.bottom = sideSpec;
        break;
      case "left":
        prev.left = sideSpec;
        break;
      case "right":
        prev.right = sideSpec;
        break;
    }
    tr.setNodeMarkup(tablePos + 1 + offset, undefined, {
      ...cell.attrs,
      ooxmlBorders: prev,
    });
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 应用表格边框预设（写入真实 borderStyle 并清除冲突的 ooxmlBorders，保证所见即所得与 DOCX 往返）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-423
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndBorderStyle | out=BorderStyleApplied | effect=memory | does_not=own_conflict_policy
 */
export function applyTableBorderStyle(editor: Editor, borderStyle: TableBorderStyleValue): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;
  const { tablePos, tableNode } = loc;
  editor.view.dispatch(
    editor.state.tr.setNodeMarkup(tablePos, undefined, {
      ...tableNode.attrs,
      borderStyle,
      ooxmlBorders: null,
      ooxmlOriginalXml: null,
    }),
  );
  return true;
}

/** 判断表格数据行当前是否启用隔行斑马纹。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-QUERY-ED-ED-EDIT-410
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=TableNodeOrNull | out=BandedRowsBoolean | does_not=own_decision
 */
export function hasTableBandedRows(tableNode: PMNode | null): boolean {
  if (!tableNode || tableNode.type.name !== "table" || tableNode.childCount < 2) return false;
  let oddHasBg = false;
  let evenNoBg = true;
  for (let r = 1; r < tableNode.childCount; r += 1) {
    const firstCell = tableNode.child(r).firstChild;
    const bg = typeof firstCell?.attrs?.backgroundColor === "string" && firstCell.attrs.backgroundColor.trim() !== "";
    if (r % 2 === 1 && bg) oddHasBg = true;
    if (r % 2 === 0 && bg) evenNoBg = false;
  }
  return oddHasBg && evenNoBg;
}

/** 切换表格数据行隔行斑马纹（保留首行表头底纹不变）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-424
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndBandColor | out=BandedRowsToggled | effect=memory | does_not=own_conflict_policy
 */
export function toggleTableBandedRows(editor: Editor, bandColor = "#F8FAFC"): boolean {
  const loc = findActiveTableLocation(editor);
  if (!loc || loc.tableNode.childCount < 2) return false;
  const { tablePos, tableNode } = loc;
  const currentlyBanded = hasTableBandedRows(tableNode);
  const tr = editor.state.tr;

  let rowOffset = 0;
  for (let r = 0; r < tableNode.childCount; r += 1) {
    const rowNode = tableNode.child(r);
    if (r >= 1) {
      const targetBg = currentlyBanded ? null : r % 2 === 1 ? bandColor : null;
      let cellOffset = 0;
      rowNode.forEach((cell) => {
        if (cell.type.name === "tableCell" || cell.type.name === "tableHeader") {
          tr.setNodeMarkup(tablePos + 1 + rowOffset + 1 + cellOffset, undefined, {
            ...cell.attrs,
            backgroundColor: targetBg,
          });
        }
        cellOffset += cell.nodeSize;
      });
    }
    rowOffset += rowNode.nodeSize;
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

function isHeaderRowNode(rowNode: PMNode): boolean {
  if (rowNode.attrs?.repeatHeader === true) return true;
  let hasHeaderCell = false;
  rowNode.forEach((cell) => {
    if (cell.type.name === "tableHeader") hasHeaderCell = true;
  });
  return hasHeaderCell;
}

/** 检查当前表格是否支持按列排序（存在跨行合并 rowspan > 1 或数据行不足 2 行时拒绝）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-QUERY-ED-ED-EDIT-411
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorOrNull | out=SortPermissionResult | does_not=own_decision
 */
export function canSortActiveTable(editor: Editor | null): { ok: boolean; reason?: string } {
  const loc = findActiveTableLocation(editor);
  if (!loc) return { ok: false, reason: "未选中表格" };
  const { tableNode } = loc;
  const headerCount = tableNode.childCount > 0 && isHeaderRowNode(tableNode.child(0)) ? 1 : 0;
  const dataRowCount = tableNode.childCount - headerCount;
  if (dataRowCount < 2) return { ok: false, reason: "数据行不足 2 行" };

  for (let r = headerCount; r < tableNode.childCount; r += 1) {
    let hasRowspan = false;
    tableNode.child(r).forEach((cell) => {
      if (Number(cell.attrs?.rowspan ?? 1) > 1) hasRowspan = true;
    });
    if (hasRowspan) return { ok: false, reason: "含跨行合并单元格，暂不支持排序" };
  }
  return { ok: true };
}

function parseSortableNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/[,，\s¥$€%]/g, "");
  if (!cleaned || !/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function rowCellTextAtColumn(rowNode: PMNode, targetCol: number): string {
  let cursor = 0;
  for (let i = 0; i < rowNode.childCount; i += 1) {
    const cell = rowNode.child(i);
    const span = Math.max(1, Number(cell.attrs?.colspan ?? 1));
    if (targetCol >= cursor && targetCol < cursor + span) {
      return cell.textContent.trim();
    }
    cursor += span;
  }
  return "";
}

/** 按当前光标所在列对数据行进行升序/降序排序（自动跳过首行表头，支持数字与中文自然序）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-425
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndDirection | out=SortedTable | effect=memory | does_not=own_conflict_policy
 */
export function sortTableByActiveColumn(editor: Editor, direction: "asc" | "desc"): boolean {
  const check = canSortActiveTable(editor);
  if (!check.ok) return false;
  const loc = findActiveTableLocation(editor);
  if (!loc) return false;

  const { tablePos, tableNode, col } = loc;
  const headerCount = tableNode.childCount > 0 && isHeaderRowNode(tableNode.child(0)) ? 1 : 0;
  const fixedRows: PMNode[] = [];
  const dataRows: Array<{ node: PMNode; key: string; index: number }> = [];

  for (let r = 0; r < tableNode.childCount; r += 1) {
    const rowNode = tableNode.child(r);
    if (r < headerCount) {
      fixedRows.push(rowNode);
    } else {
      dataRows.push({ node: rowNode, key: rowCellTextAtColumn(rowNode, col), index: r });
    }
  }

  const mult = direction === "asc" ? 1 : -1;
  dataRows.sort((a, b) => {
    const na = parseSortableNumber(a.key);
    const nb = parseSortableNumber(b.key);
    if (na !== null && nb !== null && na !== nb) return (na - nb) * mult;
    const cmp = a.key.localeCompare(b.key, "zh-CN", { numeric: true, sensitivity: "base" });
    return cmp !== 0 ? cmp * mult : a.index - b.index;
  });

  const nextTable = tableNode.type.create(
    tableNode.attrs,
    [...fixedRows, ...dataRows.map((entry) => entry.node)],
    tableNode.marks,
  );
  const tr = editor.state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(tablePos + 2)));
  } catch {
    // 保留默认选区
  }
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}
