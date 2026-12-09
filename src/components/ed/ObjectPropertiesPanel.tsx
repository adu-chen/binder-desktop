import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { updateObjectAttrs } from "../../services/edObjectCommands";
import { clampImageCropPercent } from "./extensions/ResizableImage";

interface ObjectPropertiesPanelProps {
  editor: Editor | null;
  pos: number | null;
  onClose: () => void;
}

const KIND_LABEL: Record<string, string> = {
  table: "表格",
  image: "图片",
  shape: "形状",
  columnChart: "柱状图",
  callout: "提示框",
  coverPage: "封面",
  tocBlock: "目录",
  protectedDocxObject: "文本框 / 受保护对象",
};

type TableBorderStyle = "" | "grid" | "horizontal" | "none";
export type TableStylePresetId =
  | ""
  | "classic_grid"
  | "academic_three_line"
  | "official_cn"
  | "zebra_blue"
  | "zebra_gray"
  | "navy_accent";

export const TABLE_STYLE_PRESETS: ReadonlyArray<{
  id: Exclude<TableStylePresetId, "">;
  label: string;
  shortLabel: string;
  borderStyle: TableBorderStyle;
  headerBg: string | null;
  oddRowBg: string | null;
  repeatHeader: boolean;
}> = [
  { id: "classic_grid", label: "经典网格", shortLabel: "网格", borderStyle: "grid", headerBg: null, oddRowBg: null, repeatHeader: false },
  { id: "official_cn", label: "公文标准表", shortLabel: "公文", borderStyle: "grid", headerBg: "#F1F5F9", oddRowBg: null, repeatHeader: true },
  { id: "academic_three_line", label: "学术三线表", shortLabel: "三线", borderStyle: "horizontal", headerBg: null, oddRowBg: null, repeatHeader: true },
  { id: "zebra_blue", label: "商务蓝斑马纹", shortLabel: "蓝纹", borderStyle: "grid", headerBg: "#DBEAFE", oddRowBg: "#F8FAFC", repeatHeader: true },
  { id: "zebra_gray", label: "极简灰斑马纹", shortLabel: "灰纹", borderStyle: "horizontal", headerBg: "#F1F5F9", oddRowBg: "#F8FAFC", repeatHeader: true },
  { id: "navy_accent", label: "深蓝强调表", shortLabel: "深蓝", borderStyle: "grid", headerBg: "#156082", oddRowBg: "#EFF6FF", repeatHeader: true },
];

function hexColorLuminance(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  let hex = "";
  if (trimmed === "white") hex = "ffffff";
  else if (trimmed === "black") hex = "000000";
  else if (/^#?[0-9a-f]{6}$/.test(trimmed)) hex = trimmed.replace(/^#/, "");
  else if (/^#?[0-9a-f]{3}$/.test(trimmed)) {
    const s = trimmed.replace(/^#/, "");
    hex = `${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`;
  } else {
    const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(trimmed);
    if (!rgb) return null;
    const r = Math.min(255, Number(rgb[1])) / 255;
    const g = Math.min(255, Number(rgb[2])) / 255;
    const b = Math.min(255, Number(rgb[3])) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 一键套用表格预设样式（边框、表头底纹、表头文字对比度自适应、隔行斑马纹与表头跨页重复，DOCX2-TOOLBAR-P2-01）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-499
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndPreset | out=TableStyleApplied | effect=memory | does_not=own_db_truth
 */
export function applyTableStylePresetToEditor(
  editor: Editor,
  tablePos: number,
  presetId: TableStylePresetId,
): boolean {
  const preset = TABLE_STYLE_PRESETS.find((p) => p.id === presetId);
  const tableNode = editor.state.doc.nodeAt(tablePos);
  if (!preset || !tableNode || tableNode.type.name !== "table") return false;
  const tr = editor.state.tr;
  const textStyleMark = editor.state.schema.marks.textStyle;
  const headerBgLum = hexColorLuminance(preset.headerBg);
  const headerIsDark = headerBgLum !== null && headerBgLum < 0.45;
  tr.setNodeMarkup(tablePos, undefined, {
    ...tableNode.attrs,
    borderStyle: preset.borderStyle || null,
    ooxmlBorders: null,
  });
  let rowIdx = 0;
  let relOffset = 0;
  tableNode.forEach((row) => {
    const rowPos = tablePos + 1 + relOffset;
    if (row.type.name === "tableRow") {
      if (rowIdx === 0) {
        tr.setNodeMarkup(rowPos, undefined, {
          ...row.attrs,
          repeatHeader: preset.repeatHeader ? true : null,
        });
      }
      let cellOffset = 0;
      row.forEach((cell) => {
        if (cell.type.name === "tableCell" || cell.type.name === "tableHeader") {
          const cellPos = rowPos + 1 + cellOffset;
          const bg = rowIdx === 0 ? preset.headerBg : rowIdx % 2 === 1 ? preset.oddRowBg : null;
          tr.setNodeMarkup(cellPos, undefined, {
            ...cell.attrs,
            backgroundColor: bg,
          });
          // 表头文字对比度自适应（T-P1-01）：深色表头设为白色，浅色/无底纹表头清除既有白字/极浅字色避免不可读
          if (rowIdx === 0 && textStyleMark) {
            cell.descendants((child, childRelPos) => {
              if (!child.isText) return;
              const from = cellPos + 1 + childRelPos;
              const to = from + child.nodeSize;
              const existingTs = child.marks.find((m) => m.type === textStyleMark);
              if (headerIsDark) {
                const nextAttrs = { ...(existingTs?.attrs ?? {}), color: "#FFFFFF" };
                if (existingTs) tr.removeMark(from, to, textStyleMark);
                tr.addMark(from, to, textStyleMark.create(nextAttrs));
              } else if (existingTs && existingTs.attrs?.color) {
                const fgLum = hexColorLuminance(existingTs.attrs.color);
                if (fgLum !== null && fgLum > 0.72) {
                  tr.removeMark(from, to, textStyleMark);
                  const restAttrs: Record<string, unknown> = { ...existingTs.attrs, color: null };
                  const hasOtherAttr = Object.entries(restAttrs).some(([k, v]) => k !== "color" && v !== null && v !== undefined && v !== "");
                  if (hasOtherAttr) {
                    tr.addMark(from, to, textStyleMark.create(restAttrs));
                  }
                }
              }
            });
          }
        }
        cellOffset += cell.nodeSize;
      });
    }
    rowIdx += 1;
    relOffset += row.nodeSize;
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 从表格节点首行读取各逻辑列当前宽度（px，无显式列宽返回空串）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-QUERY-ED-ED-EDIT-453
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditor | out=ColumnWidthList | does_not=own_db_truth
 */
export function readTableColumnWidths(tableNode: PMNode): string[] {
  try {
    const map = TableMap.get(tableNode);
    const out: string[] = Array(map.width).fill("");
    for (let col = 0; col < map.width; col += 1) {
      const cellOffset = map.map[col];
      const cell = tableNode.nodeAt(cellOffset);
      if (!cell) continue;
      const widths = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : null;
      const idx = col - map.colCount(cellOffset);
      const w = widths?.[idx];
      if (typeof w === "number" && w > 0) out[col] = String(Math.round(w));
    }
    return out;
  } catch {
    return [];
  }
}

/** 将各逻辑列数值列宽（25–2000px）与边框样式同构写入表格事务。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-EFFECT-ED-ED-EDIT-500
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ActiveEditorAndTableProps | out=TablePropertiesApplied | effect=memory | does_not=own_db_truth
 */
export function applyTablePropertiesToEditor(
  editor: Editor,
  tablePos: number,
  options: { borderStyle?: TableBorderStyle; columnWidths?: string[] },
): boolean {
  const tableNode = editor.state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== "table") return false;
  const tr = editor.state.tr;

  if (options.borderStyle !== undefined) {
    const nextBorder = options.borderStyle || null;
    if (tableNode.attrs.borderStyle !== nextBorder) {
      tr.setNodeMarkup(tablePos, undefined, { ...tableNode.attrs, borderStyle: nextBorder });
    }
  }

  if (options.columnWidths && options.columnWidths.length > 0) {
    try {
      const map = TableMap.get(tableNode);
      const start = tablePos + 1;
      const parsed = options.columnWidths.map((raw) => {
        const n = Number.parseFloat(raw.trim());
        if (!Number.isFinite(n) || n <= 0) return null;
        return Math.max(25, Math.min(2000, Math.round(n)));
      });
      const visited = new Set<number>();
      for (let row = 0; row < map.height; row += 1) {
        for (let col = 0; col < map.width; col += 1) {
          const offset = map.map[row * map.width + col];
          if (visited.has(offset)) continue;
          visited.add(offset);
          const cell = tableNode.nodeAt(offset);
          if (!cell) continue;
          const colspan = Math.max(1, Number(cell.attrs.colspan ?? 1));
          const startCol = map.colCount(offset);
          const curWidths = Array.isArray(cell.attrs.colwidth)
            ? [...cell.attrs.colwidth]
            : Array(colspan).fill(0);
          let changed = false;
          for (let i = 0; i < colspan; i += 1) {
            const targetWidth = parsed[startCol + i];
            if (targetWidth !== null && targetWidth !== undefined && curWidths[i] !== targetWidth) {
              curWidths[i] = targetWidth;
              changed = true;
            }
          }
          if (changed) {
            tr.setNodeMarkup(start + offset, undefined, { ...cell.attrs, colwidth: curWidths });
          }
        }
      }
    } catch {
      // 忽略异常表格映射，保持安全
    }
  }

  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 对象属性面板（#6d + Wave 4c）：图片支持宽高/替代文本/四边裁剪；表格支持边框预设与每列数值列宽。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-007-RB-ED-ED-EDIT-363
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * boundary: in=ObjectPropertiesPanelProps | out=ObjectPropertiesPanelSurface | does_not=own_db_truth
 */
export function ObjectPropertiesPanel({ editor, pos, onClose }: ObjectPropertiesPanelProps) {
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [paint, setPaint] = useState<Record<string, string>>({});
  const [rotation, setRotation] = useState("");
  const [alt, setAlt] = useState("");
  const [cropTop, setCropTop] = useState("0");
  const [cropRight, setCropRight] = useState("0");
  const [cropBottom, setCropBottom] = useState("0");
  const [cropLeft, setCropLeft] = useState("0");
  const [tableBorder, setTableBorder] = useState<TableBorderStyle>("");
  const [colWidths, setColWidths] = useState<string[]>([]);
  const [cellVAlign, setCellVAlign] = useState<"" | "top" | "center" | "bottom">("");
  const [repeatHeader, setRepeatHeader] = useState(false);
  const [tablePreset, setTablePreset] = useState<TableStylePresetId>("");
  const [strokeWidthPx, setStrokeWidthPx] = useState("1");
  const [shapeText, setShapeText] = useState("");
  const [chartTitle, setChartTitle] = useState("");
  const [chartBarColor, setChartBarColor] = useState("#4679a8");
  const [boxBorderColor, setBoxBorderColor] = useState("#2563EB");
  const [boxBgColor, setBoxBgColor] = useState("#EFF6FF");
  const [tbWidthPt, setTbWidthPt] = useState("240");
  const [tbHeightPt, setTbHeightPt] = useState("96");
  const [tbBorderColor, setTbBorderColor] = useState("#111827");
  const [tbBgColor, setTbBgColor] = useState("#FFFFFF");
  const [tbTextDirection, setTbTextDirection] = useState<"lrTb" | "tbRl" | "tbRlV" | "btLr">("lrTb");

  const node = editor && pos !== null ? editor.state.doc.nodeAt(pos) : null;
  useEffect(() => {
    if (!node) return;
    if (["image", "shape"].includes(node.type.name)) {
      setPaint({});
      setRotation(String(node.attrs.rotation ?? 0));
      setWidth(String(node.attrs.width ?? ""));
      setHeight(String(node.attrs.height ?? ""));
      setStrokeWidthPx(String(node.attrs.strokeWidthPx ?? 1));
      setShapeText(String(node.attrs.text ?? ""));
      setAlt(String(node.attrs.alt ?? ""));
      setCropTop(String(clampImageCropPercent(node.attrs.cropTop)));
      setCropRight(String(clampImageCropPercent(node.attrs.cropRight)));
      setCropBottom(String(clampImageCropPercent(node.attrs.cropBottom)));
      setCropLeft(String(clampImageCropPercent(node.attrs.cropLeft)));
    } else if (node.type.name === "columnChart") {
      setChartTitle(String(node.attrs.title ?? ""));
      setChartBarColor(String(node.attrs.barColor ?? "#4679a8"));
    } else if (node.type.name === "callout") {
      setBoxBorderColor(String(node.attrs.borderColor ?? "#2563EB"));
      setBoxBgColor(String(node.attrs.bgColor ?? "#EFF6FF"));
    } else if (node.type.name === "protectedDocxObject" && node.attrs.docxProtectedKind === "textbox") {
      const style = String(node.attrs.paperStyle ?? "");
      const wMatch = style.match(/width:\s*(\d+)/i);
      const hMatch = style.match(/(?:min-)?height:\s*(\d+)/i);
      const bcMatch = style.match(/border-color:\s*(#[0-9a-f]{6})/i);
      const bgMatch = style.match(/background:\s*(#[0-9a-f]{6})/i);
      const dirRaw = node.attrs.textDirection;
      const dir: "lrTb" | "tbRl" | "tbRlV" | "btLr" =
        dirRaw === "tbRl" || dirRaw === "tbRlV" || dirRaw === "btLr" ? dirRaw : "lrTb";
      setTbTextDirection(dir);
      setTbWidthPt(wMatch?.[1] ?? (dir === "lrTb" ? "240" : "96"));
      setTbHeightPt(hMatch?.[1] ?? (dir === "lrTb" ? "96" : "240"));
      setTbBorderColor(bcMatch?.[1] ?? "#111827");
      setTbBgColor(bgMatch?.[1] ?? "#FFFFFF");
    } else if (node.type.name === "table") {
      const b = node.attrs.borderStyle;
      setTableBorder(b === "grid" || b === "horizontal" || b === "none" ? b : "");
      setColWidths(readTableColumnWidths(node));
      const firstRow = node.firstChild;
      setRepeatHeader(Boolean(firstRow?.attrs?.repeatHeader));
      const firstCell = firstRow?.firstChild;
      const va = firstCell?.attrs?.ooxmlVAlign;
      setCellVAlign(va === "top" || va === "center" || va === "bottom" ? va : "");
    }
  }, [node, pos]);

  if (!editor || pos === null || !node) return null;
  if (!(node.type.name in KIND_LABEL)) return null;
  const kind = KIND_LABEL[node.type.name];
  const rows: Array<[string, string]> = [];
  if (node.type.name === "shape") rows.push(["锚定", node.attrs.anchor === "inline" ? "行内" : "浮动（只读）"]);
  if (node.type.name === "table") {
    let rowCount = 0;
    let colCount = 0;
    node.forEach((row) => {
      rowCount += 1;
      let cells = 0;
      row.forEach((cell) => {
        cells += Number(cell.attrs.colspan ?? 1);
      });
      colCount = Math.max(colCount, cells);
    });
    rows.push(["行数", String(rowCount)], ["列数", String(colCount)]);
  }

  if (node.type.name === "coverPage") {
    rows.push(["归属", node.attrs.owned ? "Binder 生成" : "Office 导入"]);
  }
  if (node.type.name === "tocBlock") {
    rows.push(["条目标题", String(node.attrs.tocTitle ?? "目录")]);
  }

  return (
    <aside className="ed-object-props" role="dialog" aria-label="对象属性">
      <header>
        <strong>{kind}属性</strong>
        <button type="button" onClick={onClose} aria-label="关闭">×</button>
      </header>
      {node.type.name === "shape" && node.attrs.anchor === "inline" && (
        <form onSubmit={event => {
          event.preventDefault();
          if (editor.state.doc.nodeAt(pos) !== node) return;
          const tr = editor.state.tr;
          if (updateObjectAttrs(tr, pos, {
            width: Number(width),
            height: Number(height),
            rotation: Number(rotation),
            strokeWidthPx: Math.max(0.5, Math.min(12, Number(strokeWidthPx) || 1)),
            text: shapeText,
            ...paint,
          })) editor.view.dispatch(tr);
          onClose();
        }}>
          <label>宽度(px)<input required type="number" min="1" max="10000" step="any" value={width} onChange={e => setWidth(e.target.value)} /></label>
          <label>高度(px)<input required type="number" min="1" max="10000" step="any" value={height} onChange={e => setHeight(e.target.value)} /></label>
          <label>旋转角度<input required type="number" min="0" max="359.99" step="any" value={rotation} onChange={e => setRotation(e.target.value)} /></label>
          <label>边框粗细(px)<input aria-label="形状边框粗细" type="number" min="0.5" max="12" step="0.5" value={strokeWidthPx} onChange={e => setStrokeWidthPx(e.target.value)} /></label>
          <label>形状文字<input aria-label="形状文字" type="text" value={shapeText} onChange={e => setShapeText(e.target.value)} placeholder="可选内嵌文字…" /></label>
          {([["fillColor", "填充"], ["strokeColor", "描边"]] as const).map(([key, label]) => (
            <label key={key}>{label}<input type="color" value={`#${String(paint[key] ?? node.attrs[key] ?? (key === "fillColor" ? "E0F2FE" : "0369A1")).replace(/^#/, "")}`}
              onChange={e => setPaint({ ...paint, [key]: e.target.value.slice(1).toUpperCase() })} /></label>
          ))}
          <button type="submit">应用</button>
        </form>
      )}
      {node.type.name === "columnChart" && (
        <div className="ed-object-props-form">
          <label>图表标题<input aria-label="图表标题" value={chartTitle} onChange={e => setChartTitle(e.target.value)} placeholder="输入图表标题…" /></label>
          <label>柱子颜色<input aria-label="柱子颜色" type="color" value={chartBarColor} onChange={e => setChartBarColor(e.target.value)} /></label>
          <button
            type="button"
            onClick={() => {
              const tr = editor.state.tr;
              if (updateObjectAttrs(tr, pos, { title: chartTitle.trim(), barColor: chartBarColor })) {
                editor.view.dispatch(tr);
              }
            }}
          >
            应用图表样式
          </button>
        </div>
      )}
      {node.type.name === "callout" && (
        <div className="ed-object-props-form">
          <label>边框颜色<input aria-label="提示框边框颜色" type="color" value={boxBorderColor} onChange={e => setBoxBorderColor(e.target.value)} /></label>
          <label>背景底色<input aria-label="提示框背景底色" type="color" value={boxBgColor} onChange={e => setBoxBgColor(e.target.value)} /></label>
          <button
            type="button"
            onClick={() => {
              const tr = editor.state.tr;
              if (updateObjectAttrs(tr, pos, { borderColor: boxBorderColor, bgColor: boxBgColor })) {
                editor.view.dispatch(tr);
              }
            }}
          >
            应用提示框样式
          </button>
        </div>
      )}
      {node.type.name === "protectedDocxObject" && node.attrs.docxProtectedKind === "textbox" && (
        <div className="ed-object-props-form">
          <label>
            文字方向
            <select
              aria-label="文本框文字方向"
              value={tbTextDirection}
              onChange={(e) => {
                const nextDir = e.target.value;
                if (nextDir !== "lrTb" && nextDir !== "tbRl" && nextDir !== "tbRlV" && nextDir !== "btLr") return;
                const wasVertical = tbTextDirection !== "lrTb";
                const willBeVertical = nextDir !== "lrTb";
                if (wasVertical !== willBeVertical) {
                  setTbWidthPt(tbHeightPt);
                  setTbHeightPt(tbWidthPt);
                }
                setTbTextDirection(nextDir);
              }}
            >
              <option value="lrTb">横排</option>
              <option value="tbRl">竖排（中文）</option>
              <option value="tbRlV">旋转 90°</option>
              <option value="btLr">旋转 270°</option>
            </select>
          </label>
          <label>宽度(pt)<input aria-label="文本框宽度" type="number" min="48" max="500" value={tbWidthPt} onChange={e => setTbWidthPt(e.target.value)} /></label>
          <label>最小高度(pt)<input aria-label="文本框高度" type="number" min="40" max="600" value={tbHeightPt} onChange={e => setTbHeightPt(e.target.value)} /></label>
          <label>边框颜色<input aria-label="文本框边框颜色" type="color" value={tbBorderColor} onChange={e => setTbBorderColor(e.target.value)} /></label>
          <label>背景底色<input aria-label="文本框背景底色" type="color" value={tbBgColor} onChange={e => setTbBgColor(e.target.value)} /></label>
          <button
            type="button"
            onClick={() => {
              const isVertical = tbTextDirection !== "lrTb";
              const wPt = Math.max(48, Number(tbWidthPt) || (isVertical ? 96 : 240));
              const hPt = Math.max(40, Number(tbHeightPt) || (isVertical ? 240 : 96));
              const paperStyle = isVertical
                ? `width:${wPt}pt; height:${hPt}pt; min-height:${hPt}pt; border-color:${tbBorderColor}; background:${tbBgColor}`
                : `width:${wPt}pt; min-height:${hPt}pt; border-color:${tbBorderColor}; background:${tbBgColor}`;
              const fresh = editor.state.doc.nodeAt(pos);
              if (!fresh || fresh.type.name !== "protectedDocxObject") return;
              editor.view.dispatch(
                editor.state.tr
                  .setMeta("allowProtectedMutation", true)
                  .setNodeMarkup(pos, undefined, {
                    ...fresh.attrs,
                    paperStyle,
                    textDirection: tbTextDirection === "lrTb" ? null : tbTextDirection,
                  }),
              );
            }}
          >
            应用文本框样式
          </button>
        </div>
      )}
      {node.type.name === "image" && (
        <div className="ed-object-props-form">
          <label>宽度(px)<input value={width} onChange={(event) => setWidth(event.target.value)} /></label>
          <label>高度(px)<input value={height} onChange={(event) => setHeight(event.target.value)} /></label>
          <label>替代文本<input value={alt} onChange={(event) => setAlt(event.target.value)} /></label>
          <div className="ed-object-props-grid" aria-label="图片裁剪百分比">
            <label>上裁(%)<input type="number" min="0" max="45" value={cropTop} onChange={(e) => setCropTop(e.target.value)} /></label>
            <label>右裁(%)<input type="number" min="0" max="45" value={cropRight} onChange={(e) => setCropRight(e.target.value)} /></label>
            <label>下裁(%)<input type="number" min="0" max="45" value={cropBottom} onChange={(e) => setCropBottom(e.target.value)} /></label>
            <label>左裁(%)<input type="number" min="0" max="45" value={cropLeft} onChange={(e) => setCropLeft(e.target.value)} /></label>
          </div>
          <div className="ed-object-props-actions">
            <button
              type="button"
              onClick={() => {
                const tr = editor.state.tr;
                const ok = updateObjectAttrs(tr, pos, {
                  width: width.trim() || null,
                  height: height.trim() || null,
                  alt: alt.trim() || null,
                  cropTop: clampImageCropPercent(cropTop),
                  cropRight: clampImageCropPercent(cropRight),
                  cropBottom: clampImageCropPercent(cropBottom),
                  cropLeft: clampImageCropPercent(cropLeft),
                });
                if (ok) editor.view.dispatch(tr);
              }}
            >
              应用
            </button>
            <button
              type="button"
              onClick={() => {
                setCropTop("0");
                setCropRight("0");
                setCropBottom("0");
                setCropLeft("0");
                const tr = editor.state.tr;
                const ok = updateObjectAttrs(tr, pos, {
                  cropTop: 0,
                  cropRight: 0,
                  cropBottom: 0,
                  cropLeft: 0,
                });
                if (ok) editor.view.dispatch(tr);
              }}
            >
              重置裁剪
            </button>
          </div>
        </div>
      )}
      {node.type.name === "table" && (
        <div className="ed-object-props-form">
          <label>
            表格预设样式
            <select
              aria-label="表格预设样式"
              value={tablePreset}
              onChange={(e) => {
                const nextId = e.target.value as TableStylePresetId;
                setTablePreset(nextId);
                if (nextId) {
                  applyTableStylePresetToEditor(editor, pos, nextId);
                  const found = TABLE_STYLE_PRESETS.find((p) => p.id === nextId);
                  if (found) {
                    setTableBorder(found.borderStyle);
                    setRepeatHeader(found.repeatHeader);
                  }
                }
              }}
            >
              <option value="">自定义…</option>
              {TABLE_STYLE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
          <label>
            边框样式
            <select
              aria-label="表格边框样式"
              value={tableBorder}
              onChange={(e) => setTableBorder(e.target.value as TableBorderStyle)}
            >
              <option value="">默认网格</option>
              <option value="grid">标准网格</option>
              <option value="horizontal">学术三线表（仅横线）</option>
              <option value="none">无边框</option>
            </select>
          </label>
          {colWidths.length > 0 && (
            <div className="ed-object-props-grid" aria-label="表格列宽设置">
              {colWidths.map((cw, idx) => (
                <label key={idx}>
                  第 {idx + 1} 列(px)
                  <input
                    type="number"
                    min="25"
                    max="2000"
                    placeholder="自动"
                    value={cw}
                    onChange={(e) => {
                      const next = [...colWidths];
                      next[idx] = e.target.value;
                      setColWidths(next);
                    }}
                  />
                </label>
              ))}
            </div>
          )}
          <label>
            单元格垂直对齐
            <select
              aria-label="单元格垂直对齐"
              value={cellVAlign}
              onChange={(e) => setCellVAlign(e.target.value as "" | "top" | "center" | "bottom")}
            >
              <option value="">默认</option>
              <option value="top">顶部对齐</option>
              <option value="center">垂直居中</option>
              <option value="bottom">底部对齐</option>
            </select>
          </label>
          <label className="ed-hf-inline-toggle">
            <input
              type="checkbox"
              aria-label="表头跨页重复"
              checked={repeatHeader}
              onChange={(e) => setRepeatHeader(e.target.checked)}
            />
            <span>表头跨页重复</span>
          </label>
          <div className="ed-object-props-actions">
            {colWidths.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const even = String(Math.max(40, Math.round(600 / colWidths.length)));
                  setColWidths(colWidths.map(() => even));
                }}
              >
                均分列宽
              </button>
            )}
            <button
              type="button"
              disabled={!editor.can().splitCell()}
              onClick={() => editor.chain().focus().splitCell().run()}
            >
              拆分单元格
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              applyTablePropertiesToEditor(editor, pos, {
                borderStyle: tableBorder,
                columnWidths: colWidths,
              });
              // 同步写入单元格垂直对齐与表头跨页重复（DOCX 2.0 P1-1）
              const latest = editor.state.doc.nodeAt(pos);
              if (latest && latest.type.name === "table") {
                const tr = editor.state.tr;
                const firstRow = latest.firstChild;
                if (firstRow && firstRow.type.name === "tableRow") {
                  tr.setNodeMarkup(pos + 1, undefined, {
                    ...firstRow.attrs,
                    repeatHeader: repeatHeader ? true : null,
                  });
                }
                if (cellVAlign) {
                  latest.descendants((child, relPos) => {
                    if (child.type.name === "tableCell" || child.type.name === "tableHeader") {
                      tr.setNodeMarkup(pos + 1 + relPos, undefined, {
                        ...child.attrs,
                        ooxmlVAlign: cellVAlign,
                      });
                    }
                  });
                }
                if (tr.docChanged) editor.view.dispatch(tr);
              }
            }}
          >
            应用表格设置
          </button>
        </div>
      )}
      <dl>
        {rows.length === 0 && !["shape", "image", "table", "columnChart", "callout", "protectedDocxObject"].includes(node.type.name) && <dt>说明</dt>}
        {rows.length === 0 && !["shape", "image", "table", "columnChart", "callout", "protectedDocxObject"].includes(node.type.name) && <dd>该对象暂无可编辑属性</dd>}
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
