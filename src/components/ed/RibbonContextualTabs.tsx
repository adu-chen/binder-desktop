import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import {
  encodeFnPlotAlt,
  encodeVisualAssetAlt,
  clampImageCropPercent,
  IMAGE_STYLE_PRESETS,
  IMAGE_FILTER_PRESETS,
  IMAGE_CROP_MODE_EVENT,
  type ImageBorderStyle,
  type ImageShadowPreset,
  type ImageStylePreset,
} from "./extensions/ResizableImage";
import {
  detectMermaidDirection,
  detectMermaidTheme,
  MERMAID_TEMPLATES,
  MERMAID_THEMES,
  renderVisualAssetToDataUrl,
  setMermaidDirection,
  setMermaidTheme,
  type MermaidTheme,
} from "../../services/edVisualRender";
import {
  parseVisualDiagramSpec,
  type VisualDiagramSpec,
} from "./VisualDiagramDialog";
import { mathClipboardText } from "./extensions/MathNode";
import { extractTocEntries, isTocStale, type TocLeaderId, type TocStyleId } from "./extensions/TocBlock";
import { normalizeTableCellShading } from "./extensions/TableCellShading";
import { activeTableSnapshot } from "../../services/edTableOps";
import {
  applyTableBorderStyle,
  applyTableCustomBorders,
  canSortActiveTable,
  distributeTableColumns,
  duplicateCurrentTableRow,
  findActiveTableLocation,
  hasTableBandedRows,
  readActiveBorderSummary,
  readActiveColumnWidth,
  resetTableColumnWidths,
  selectTableColumn,
  selectTableRow,
  selectWholeTable,
  setActiveColumnWidth,
  sortTableByActiveColumn,
  TABLE_BORDER_COLOR_PRESETS,
  TABLE_BORDER_LINE_OPTIONS,
  TABLE_BORDER_WIDTH_PT_OPTIONS,
  toggleTableBandedRows,
  type TableBorderEdges,
  type TableBorderLineStyle,
  type TableBorderScope,
} from "../../services/edTableActions";
import {
  applyTableStylePresetToEditor,
  TABLE_STYLE_PRESETS,
} from "./ObjectPropertiesPanel";
import { runEdCommand } from "./edCommands";
import { setObjectWrapMode, type ObjectWrapMode } from "../../services/edObjectCommands";
import { ToolIcon, type ToolIconName } from "./editorToolbarIcons";
import {
  buildSvgFromFunctionPlotSpec,
  DEFAULT_FUNCTION_PLOT_SPEC,
  parseFunctionPlotSpec,
  rasterizeSvgToPngDataUrl,
  type FunctionPlotSpec,
} from "./FunctionPlotDialog";
import { RibbonDropdown, RibbonMenu } from "./EditorToolbar";
import {
  DEFAULT_NOTE_SETTINGS,
  NOTE_NUMBER_FORMAT_OPTIONS,
  filterNoteDropdownItems,
  type EndnotePosition,
  type FootnotePosition,
  type NoteConvertAction,
  type NoteDropdownItem,
  type NoteNumberFormat,
  type NoteSettings,
  type NoteSpacingPreset,
} from "./noteSettings";
import {
  insertCaptionCrossRef,
  renumberCaptions,
  scanDocumentCaptions,
  type CaptionKind,
} from "./captionHelper";
import {
  SHAPE_PRESET_OPTIONS,
  SHAPE_STYLE_PRESETS,
  type ShapeAlign,
  type ShapeStrokeDash,
} from "./extensions/Shape";
import {
  CHART_PALETTES,
  CHART_STYLE_PRESETS,
  CHART_TYPE_LABELS,
  normalizeChartData,
  normalizeChartType,
  syncColumnsFromMatrix,
  transposeChartData,
  type ChartAlign,
  type ChartAttrs,
  type ChartLegendPos,
  type ChartType,
} from "./extensions/ColumnChart";
import { HF_FONT_OPTIONS, HF_FONT_SIZE_OPTIONS } from "./HeaderFooterRichEditor";
import {
  PAGE_NUMBER_FONT_OPTIONS,
  PAGE_NUMBER_FORMAT_OPTIONS,
  PAGE_NUMBER_PLACEMENT_OPTIONS,
  PAGE_NUMBER_SIZE_OPTIONS,
  PAGE_NUMBER_TEMPLATE_OPTIONS,
} from "./insertGalleryPresets";
import type { PageNumberRule } from "../../documentLayout/semantics";

export type ContextualRibbonTab =
  | "table"
  | "pictureFormat"
  | "functionPlot"
  | "visualDiagram"
  | "mathFormat"
  | "calloutFormat"
  | "tocFormat"
  | "coverFormat"
  | "codeBlockFormat"
  | "shapeFormat"
  | "chartFormat"
  | "headerFooter"
  | "pageNumberFormat";

export interface RibbonContextState {
  inTable: boolean;
  imagePos: number | null;
  fnPlotPos: number | null;
  visualPos: number | null;
  mathPos: number | null;
  calloutPos: number | null;
  tocPos: number | null;
  coverPos: number | null;
  codeBlockPos: number | null;
  shapePos: number | null;
  textboxPos: number | null;
  chartPos: number | null;
}

export const IMAGE_WRAP_OPTIONS = [
  { value: "", label: "嵌入型" },
  { value: "square-left", label: "四周靠左" },
  { value: "square-right", label: "四周靠右" },
  { value: "topBottom", label: "上下型" },
  { value: "behind", label: "衬于文字下方" },
  { value: "front", label: "浮于文字上方" },
] as const;

const SHAPE_OUTLINE_WEIGHTS = [0, 0.5, 1, 1.5, 2.25, 3, 4.5, 6] as const;
const SHAPE_TEXT_SIZES = [10, 12, 14, 16, 18, 20, 24] as const;

const CELL_SHADING_PRESETS = [
  { label: "无颜色", hex: "" },
  { label: "极简灰", hex: "#F1F5F9" },
  { label: "浅云蓝", hex: "#EFF6FF" },
  { label: "商务蓝", hex: "#156082" },
  { label: "暖米黄", hex: "#FEFCE8" },
  { label: "浅竹绿", hex: "#ECFDF5" },
  { label: "浅珊红", hex: "#FEF2F2" },
] as const;

const FNPLOT_STROKE_WIDTHS = [1, 1.5, 2, 2.5, 3, 4, 5] as const;

/** 从当前选区计算激活的动态上下文对象状态（纯函数）。
 *  非 DOCX 格式仅开放安全子集（如代码块），屏蔽 DOCX 专属对象样式面板，避免向 Markdown/HTML/TXT 写入非法属性。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-427
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorSelectionContext | out=RibbonContextKind | does_not=own_decision
 */
export function detectRibbonContext(
  editor: Editor | null,
  editFormat: "html" | "markdown" | "html_file" | "text" = "html",
): RibbonContextState {
  if (!editor || editor.isDestroyed || !editor.state?.selection || editFormat === "text") {
    return {
      inTable: false,
      imagePos: null,
      fnPlotPos: null,
      visualPos: null,
      mathPos: null,
      calloutPos: null,
      tocPos: null,
      coverPos: null,
      codeBlockPos: null,
      shapePos: null,
      textboxPos: null,
      chartPos: null,
    };
  }
  const isDocx = editFormat === "html";
  const sel = editor.state.selection;
  let inTable = false;
  let imagePos: number | null = null;
  let fnPlotPos: number | null = null;
  let visualPos: number | null = null;
  let mathPos: number | null = null;
  let calloutPos: number | null = null;
  let tocPos: number | null = null;
  let coverPos: number | null = null;
  let codeBlockPos: number | null = null;
  let shapePos: number | null = null;
  let textboxPos: number | null = null;
  let chartPos: number | null = null;

  if (sel instanceof NodeSelection) {
    const name = sel.node.type.name;
    if (name === "image") {
      if (parseFunctionPlotSpec(sel.node.attrs.fnPlotSpec, sel.node.attrs.alt)) {
        fnPlotPos = sel.from;
      } else if (parseVisualDiagramSpec(sel.node.attrs.visualKind, sel.node.attrs.visualSpec, sel.node.attrs.alt)) {
        visualPos = sel.from;
      } else {
        imagePos = sel.from;
      }
    } else if (name === "math") mathPos = sel.from;
    else if (name === "callout") calloutPos = sel.from;
    else if (name === "tocBlock") tocPos = sel.from;
    else if (name === "coverPage") coverPos = sel.from;
    else if (name === "codeBlock") codeBlockPos = sel.from;
    else if (name === "shape") shapePos = sel.from;
    else if (name === "columnChart") chartPos = sel.from;
    else if (name === "protectedDocxObject" && sel.node.attrs.docxProtectedKind === "textbox") {
      textboxPos = sel.from;
    } else if (name === "table") {
      inTable = true;
    }
  }

  const $from = sel.$from;
  if ($from && typeof $from.depth === "number") {
    for (let d = $from.depth; d > 0; d -= 1) {
      const ancestor = $from.node(d);
      if (ancestor.type.name === "table") inTable = true;
      if (calloutPos === null && ancestor.type.name === "callout") {
        calloutPos = $from.before(d);
      }
      if (coverPos === null && ancestor.type.name === "coverPage") {
        coverPos = $from.before(d);
      }
      if (codeBlockPos === null && ancestor.type.name === "codeBlock") {
        codeBlockPos = $from.before(d);
      }
      if (
        textboxPos === null &&
        ancestor.type.name === "protectedDocxObject" &&
        ancestor.attrs.docxProtectedKind === "textbox"
      ) {
        textboxPos = $from.before(d);
      }
    }
  }

  if (!isDocx) {
    return {
      inTable: false,
      imagePos: null,
      fnPlotPos: null,
      visualPos: null,
      mathPos: null,
      calloutPos: null,
      tocPos: null,
      coverPos: null,
      codeBlockPos,
      shapePos: null,
      textboxPos: null,
      chartPos: null,
    };
  }
  return { inTable, imagePos, fnPlotPos, visualPos, mathPos, calloutPos, tocPos, coverPos, codeBlockPos, shapePos, textboxPos, chartPos };
}

function parseStylePx(paperStyle: string, prop: "width" | "min-height"): number | "" {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)(px|pt)?`, "i");
  const m = re.exec(paperStyle);
  if (!m) return "";
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return "";
  const unit = (m[2] ?? "px").toLowerCase();
  return Math.round(unit === "pt" ? (val * 96) / 72 : val);
}

function patchPaperStyleProp(paperStyle: string, prop: string, value: string | null): string {
  const entries = paperStyle
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((decl) => decl.split(":")[0]?.trim().toLowerCase() !== prop.toLowerCase());
  if (value !== null && value !== "") {
    entries.push(`${prop}:${value}`);
  }
  return entries.join("; ");
}

function applyRibbonObjectWrap(editor: Editor, pos: number, wrapVal: string, keepNodeSelection = true): void {
  const tr = editor.state.tr;
  const res = setObjectWrapMode(tr, pos, wrapVal as ObjectWrapMode);
  if (!res.ok) return;
  if (keepNodeSelection) {
    try {
      tr.setSelection(NodeSelection.create(tr.doc, res.nextPos));
    } catch {
      // ignore
    }
  }
  editor.view.dispatch(tr);
}

/** 统一分组容器：与常驻 RibbonGroup 共享同一套 ed-rb-group + 底部极细组名样式。 */
function CtxGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ed-rb-group" role="group" aria-label={label}>
      <div className="ed-rb-group-body">{children}</div>
      <div className="ed-rb-group-label">{label}</div>
    </div>
  );
}

/** 上下文纯图标按钮（26×24，悬停提示 + 无障碍标签）。 */
function CtxIconBtn({
  icon,
  title,
  ariaLabel,
  onClick,
  active,
  disabled,
  danger,
  size = 15,
}: {
  icon: ToolIconName;
  title: string;
  ariaLabel?: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      className={
        "ed-rb-icon-btn" +
        (active ? " active" : "") +
        (danger ? " danger" : "")
      }
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <ToolIcon name={icon} size={size} />
    </button>
  );
}

/** 上下文紧凑图文按钮（图标 + 短名称）。 */
function CtxMedBtn({
  icon,
  label,
  title,
  onClick,
  active,
  disabled,
}: {
  icon: ToolIconName;
  label: string;
  title?: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"ed-rb-med" + (active ? " active" : "")}
      title={title ?? label}
      aria-label={title ?? label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <ToolIcon name={icon} size={14} />
      <span>{label}</span>
    </button>
  );
}

/** 上下文大按钮（44×50，主入口）。 */
function CtxBigBtn({
  icon,
  label,
  title,
  onClick,
  active,
  disabled,
}: {
  icon: ToolIconName;
  label: string;
  title?: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"ed-rb-big" + (active ? " active" : "")}
      title={title ?? label}
      aria-label={title ?? label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <ToolIcon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
}

const TABLE_BORDER_EDGE_ACTIONS: ReadonlyArray<{ edges: TableBorderEdges; label: string; danger?: boolean }> = [
  { edges: "all", label: "全部框线" },
  { edges: "outer", label: "外侧框线" },
  { edges: "inner", label: "内部框线" },
  { edges: "horizontal", label: "仅横线" },
  { edges: "top", label: "上边框" },
  { edges: "bottom", label: "下边框" },
  { edges: "left", label: "左边框" },
  { edges: "right", label: "右边框" },
  { edges: "none", label: "清除框线", danger: true },
];

/** 升级后的表格动态上下文面板（6 分组：表格样式库 / 行与列 / 合并与列宽 / 对齐与底纹 / 边框与选项 / 数据与选择）。 */
function TableContextualPanel({
  editor,
  onApplyTablePreset,
  onInsertCaption,
}: {
  editor: Editor;
  onApplyTablePreset: (preset: "grid" | "three-line" | "none") => void;
  onInsertCaption: (kind: "figure" | "table") => void;
}) {
  const loc = findActiveTableLocation(editor);
  const activeColW = readActiveColumnWidth(editor);
  const activeBorder = readActiveBorderSummary(editor);
  const [colWidthDraft, setColWidthDraft] = useState(activeColW !== null ? String(activeColW) : "");
  const [borderScope, setBorderScope] = useState<TableBorderScope>("cell");
  const [borderLineStyle, setBorderLineStyle] = useState<TableBorderLineStyle>(activeBorder.style);
  const [borderWidthPt, setBorderWidthPt] = useState<number>(activeBorder.widthPt);
  const [borderColor, setBorderColor] = useState<string>(activeBorder.color);

  useEffect(() => {
    setColWidthDraft(activeColW !== null ? String(activeColW) : "");
  }, [loc?.tablePos, loc?.col, activeColW]);

  useEffect(() => {
    setBorderLineStyle(activeBorder.style);
    setBorderWidthPt(activeBorder.widthPt);
    setBorderColor(activeBorder.color);
  }, [loc?.tablePos, loc?.cellPos]);

  if (!loc) return null;

  const { tablePos, tableNode } = loc;
  const snap = activeTableSnapshot(editor);
  const activeCellShading = normalizeTableCellShading(
    editor.getAttributes(editor.isActive("tableHeader") ? "tableHeader" : "tableCell").backgroundColor,
  );
  const canMerge = editor.can().mergeCells();
  const canSplit = editor.can().splitCell();

  const firstRowPos = tableNode.childCount > 0 ? tablePos + 1 : null;
  const firstRowNode = firstRowPos !== null ? editor.state.doc.nodeAt(firstRowPos) : null;
  const repeatHeader = firstRowNode?.type.name === "tableRow" && firstRowNode.attrs?.repeatHeader === true;
  const toggleRepeatHeader = () => {
    if (firstRowPos === null || !firstRowNode || firstRowNode.type.name !== "tableRow") return;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(firstRowPos, undefined, {
        ...firstRowNode.attrs,
        repeatHeader: !repeatHeader,
      }),
    );
  };

  let hasHeaderCol = false;
  if (tableNode.childCount > 1) {
    let allFirstColHeaders = true;
    for (let r = 0; r < tableNode.childCount; r += 1) {
      const firstCell = tableNode.child(r).firstChild;
      if (!firstCell || firstCell.type.name !== "tableHeader") {
        allFirstColHeaders = false;
        break;
      }
    }
    hasHeaderCol = allFirstColHeaders;
  }

  const bandedRows = hasTableBandedRows(tableNode);
  const sortCheck = canSortActiveTable(editor);

  const setCellVAlign = (vAlign: "top" | "center" | "bottom") => {
    editor.chain().focus().setCellAttribute("ooxmlVAlign", vAlign).run();
  };
  const activeCellVAlign = String(
    editor.getAttributes(editor.isActive("tableHeader") ? "tableHeader" : "tableCell").ooxmlVAlign ?? "top",
  );
  const rawBorderStyle = String(tableNode.attrs?.borderStyle ?? "grid");
  const activeBorderUi: "grid" | "three-line" | "none" =
    rawBorderStyle === "horizontal"
      ? "three-line"
      : rawBorderStyle === "none"
        ? "none"
        : "grid";
  const firstHeaderBg = normalizeTableCellShading(firstRowNode?.firstChild?.attrs?.backgroundColor);

  const cellAlignCenter = editor.isActive({ textAlign: "center" });
  const cellAlignRight = editor.isActive({ textAlign: "right" });
  const cellAlignLeft = !cellAlignCenter && !cellAlignRight;

  const commitColWidth = () => {
    const trimmed = colWidthDraft.trim();
    if (!trimmed) return;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 40) {
      setColWidthDraft(activeColW !== null ? String(activeColW) : "");
      return;
    }
    setActiveColumnWidth(editor, n);
  };

  const applyBorder = (preset: "grid" | "three-line" | "none") => {
    applyTableBorderStyle(editor, preset === "three-line" ? "horizontal" : preset);
    onApplyTablePreset(preset);
  };

  return (
    <>
      <CtxGroup label="表格样式">
        <div className="ed-table-style-gallery" role="listbox" aria-label="表格样式库">
          {TABLE_STYLE_PRESETS.map((preset) => {
            const isActive =
              (preset.borderStyle === "horizontal" ? activeBorderUi === "three-line" : activeBorderUi === "grid") &&
              (preset.headerBg ?? null) === (firstHeaderBg ?? null) &&
              Boolean(preset.oddRowBg) === bandedRows;
            return (
              <button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`ed-table-style-card${isActive ? " is-active" : ""}`}
                title={`套用「${preset.label}」`}
                aria-label={`套用 ${preset.label}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTableStylePresetToEditor(editor, tablePos, preset.id)}
              >
                <span
                  className={`ed-table-style-mini${preset.borderStyle === "horizontal" ? " is-three-line" : ""}`}
                  aria-hidden="true"
                >
                  <i style={{ background: preset.headerBg ?? "transparent" }} />
                  <i style={{ background: preset.oddRowBg ?? "transparent" }} />
                  <i style={{ background: "transparent" }} />
                </span>
                <span className="ed-table-style-name">{preset.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </CtxGroup>

      <CtxGroup label="行与列">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxIconBtn icon="rowAbove" title="上方插入行" ariaLabel="+上行" onClick={() => editor.chain().focus().addRowBefore().run()} />
            <CtxIconBtn icon="rowBelow" title="下方插入行" ariaLabel="+下行" onClick={() => editor.chain().focus().addRowAfter().run()} />
            <CtxIconBtn icon="colLeft" title="左侧插入列" ariaLabel="+左列" onClick={() => editor.chain().focus().addColumnBefore().run()} />
            <CtxIconBtn icon="colRight" title="右侧插入列" ariaLabel="+右列" onClick={() => editor.chain().focus().addColumnAfter().run()} />
          </div>
          <div className="ed-rb-row">
            <CtxIconBtn icon="delRow" title="删除当前行" ariaLabel="删行" danger onClick={() => editor.chain().focus().deleteRow().run()} />
            <CtxIconBtn icon="delCol" title="删除当前列" ariaLabel="删列" danger onClick={() => editor.chain().focus().deleteColumn().run()} />
            <CtxIconBtn icon="copy" title="在下方复制当前行" ariaLabel="复制行" onClick={() => duplicateCurrentTableRow(editor)} />
            <CtxIconBtn icon="trash" title="删除整张表格" ariaLabel="删表" danger onClick={() => editor.chain().focus().deleteTable().run()} />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="合并与列宽">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxIconBtn icon="mergeCells" title="合并单元格" ariaLabel="合并" disabled={!canMerge} onClick={() => editor.chain().focus().mergeCells().run()} />
            <CtxIconBtn icon="splitCell" title="拆分单元格" ariaLabel="拆分" disabled={!canSplit} onClick={() => editor.chain().focus().splitCell().run()} />
            <CtxIconBtn icon="distributeCols" title="均分列宽" ariaLabel="均分列宽" onClick={() => distributeTableColumns(editor)} />
            <CtxIconBtn icon="resetSize" title="重置所有列宽为自动适应" ariaLabel="重置列宽" onClick={() => resetTableColumnWidths(editor)} />
          </div>
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="当前列宽（回车或失焦应用）">
              <span>列宽</span>
              <input
                type="number"
                aria-label="当前列宽"
                min={40}
                max={1000}
                step={10}
                style={{ width: 56 }}
                value={colWidthDraft}
                placeholder="自动"
                onChange={(e) => setColWidthDraft(e.target.value)}
                onBlur={commitColWidth}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitColWidth();
                  }
                }}
              />
              <span>px</span>
            </label>
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="对齐与底纹">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="单元格水平对齐">
              <CtxIconBtn icon="alignLeft" title="左对齐" ariaLabel="单元格左对齐" size={14} active={cellAlignLeft} onClick={() => runEdCommand(editor, "alignLeft")} />
              <CtxIconBtn icon="alignCenter" title="居中" ariaLabel="单元格居中" size={14} active={cellAlignCenter} onClick={() => runEdCommand(editor, "alignCenter")} />
              <CtxIconBtn icon="alignRight" title="右对齐" ariaLabel="单元格右对齐" size={14} active={cellAlignRight} onClick={() => runEdCommand(editor, "alignRight")} />
            </div>
            <div className="ed-rb-seg" role="group" aria-label="单元格垂直对齐">
              <CtxIconBtn icon="vAlignTop" title="垂直靠上对齐" ariaLabel="靠上" size={14} active={activeCellVAlign === "top"} onClick={() => setCellVAlign("top")} />
              <CtxIconBtn icon="vAlignMiddle" title="垂直居中对齐" ariaLabel="垂直中" size={14} active={activeCellVAlign === "center"} onClick={() => setCellVAlign("center")} />
              <CtxIconBtn icon="vAlignBottom" title="垂直靠下对齐" ariaLabel="靠下" size={14} active={activeCellVAlign === "bottom"} onClick={() => setCellVAlign("bottom")} />
            </div>
          </div>
          <div className="ed-rb-row">
            {CELL_SHADING_PRESETS.map((swatch) => (
              <button
                key={swatch.label}
                type="button"
                className="ed-rb-swatch"
                title={swatch.label}
                aria-label={`底纹 ${swatch.label}`}
                style={{ backgroundColor: swatch.hex || "#FFFFFF" }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  editor.chain().focus().setCellAttribute("backgroundColor", swatch.hex || null).run()
                }
              >
                {!swatch.hex ? "×" : ""}
              </button>
            ))}
            <label className="ed-rb-field" title="自定义底纹色">
              <input
                type="color"
                aria-label="自定义单元格底纹"
                value={activeCellShading ?? "#FFF2CC"}
                onChange={(e) =>
                  editor.chain().focus().setCellAttribute("backgroundColor", e.target.value.toUpperCase()).run()
                }
              />
            </label>
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="边框与选项">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="边框预设">
              <CtxIconBtn icon="borderGrid" title="网格框" size={14} active={activeBorderUi === "grid"} onClick={() => applyBorder("grid")} />
              <CtxIconBtn icon="borderThreeLine" title="学术三线表" ariaLabel="三线表" size={14} active={activeBorderUi === "three-line"} onClick={() => applyBorder("three-line")} />
              <CtxIconBtn icon="borderNone" title="无边框" size={14} active={activeBorderUi === "none"} onClick={() => applyBorder("none")} />
            </div>
            <RibbonMenu
              icon="borderGrid"
              label="边框样式"
              title="自定义表格与单元格边框线型、粗细、颜色及作用边线"
            >
              <div
                className="ed-rb-menu-list"
                role="dialog"
                aria-label="表格边框样式设置"
                style={{ width: 276, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}
                onMouseDown={(e) => {
                  if ((e.target as HTMLElement)?.tagName !== "INPUT") e.preventDefault();
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <span className="ed-rb-menu-section-title" style={{ margin: 0, padding: 0 }}>作用范围</span>
                  <div className="ed-rb-seg" role="group" aria-label="边框作用范围">
                    <button
                      type="button"
                      className={`ed-rb-med${borderScope === "cell" ? " is-active" : ""}`}
                      aria-pressed={borderScope === "cell"}
                      style={{ padding: "2px 8px", fontSize: 11 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setBorderScope("cell")}
                    >
                      当前单元格
                    </button>
                    <button
                      type="button"
                      className={`ed-rb-med${borderScope === "table" ? " is-active" : ""}`}
                      aria-pressed={borderScope === "table"}
                      style={{ padding: "2px 8px", fontSize: 11 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setBorderScope("table")}
                    >
                      整个表格
                    </button>
                  </div>
                </div>

                <div>
                  <div className="ed-rb-menu-section-title" style={{ padding: "0 0 4px" }}>边框线型</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
                    {TABLE_BORDER_LINE_OPTIONS.map((opt) => {
                      const active = borderLineStyle === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-label={`边框线型 ${opt.label}`}
                          aria-pressed={active}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setBorderLineStyle(opt.value)}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 3,
                            padding: "5px 4px",
                            borderRadius: 5,
                            border: active ? "1.5px solid var(--accent, #2563eb)" : "1px solid var(--rule)",
                            background: active ? "color-mix(in srgb, var(--accent, #2563eb) 10%, transparent)" : "transparent",
                            color: "var(--ink, #1e293b)",
                            fontSize: 11,
                            cursor: "pointer",
                          }}
                        >
                          <span
                            aria-hidden="true"
                            style={{
                              width: 34,
                              height: 0,
                              borderTop:
                                opt.cssStyle === "none"
                                  ? "1px dashed var(--rule)"
                                  : `${opt.previewWidthPx}px ${opt.cssStyle} ${borderColor}`,
                              opacity: opt.cssStyle === "none" ? 0.55 : 1,
                            }}
                          />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="ed-rb-menu-section-title" style={{ padding: "0 0 4px" }}>边框粗细</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {TABLE_BORDER_WIDTH_PT_OPTIONS.map((pt) => {
                      const active = Math.abs(borderWidthPt - pt) < 0.01;
                      return (
                        <button
                          key={pt}
                          type="button"
                          aria-label={`边框粗细 ${pt}pt`}
                          aria-pressed={active}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setBorderWidthPt(pt)}
                          style={{
                            padding: "2px 6px",
                            borderRadius: 4,
                            border: active ? "1.5px solid var(--accent, #2563eb)" : "1px solid var(--rule)",
                            background: active ? "color-mix(in srgb, var(--accent, #2563eb) 10%, transparent)" : "transparent",
                            color: "var(--ink, #1e293b)",
                            fontSize: 11,
                            cursor: "pointer",
                          }}
                        >
                          {pt}pt
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="ed-rb-menu-section-title" style={{ padding: "0 0 4px" }}>边框颜色</div>
                  <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 5 }}>
                    {TABLE_BORDER_COLOR_PRESETS.map((sw) => {
                      const active = borderColor.toUpperCase() === sw.hex.toUpperCase();
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          title={sw.label}
                          aria-label={`边框颜色 ${sw.label}`}
                          aria-pressed={active}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setBorderColor(sw.hex)}
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: 4,
                            backgroundColor: sw.hex,
                            border: active ? "2px solid var(--accent, #2563eb)" : "1px solid rgba(15,23,42,0.22)",
                            boxShadow: active ? "0 0 0 1px var(--bg-card) inset" : "none",
                            cursor: "pointer",
                            padding: 0,
                          }}
                        />
                      );
                    })}
                    <input
                      type="color"
                      aria-label="自定义边框颜色"
                      title="自定义边框颜色"
                      value={borderColor}
                      onChange={(e) => setBorderColor(e.target.value.toUpperCase())}
                      style={{ width: 22, height: 18, padding: 0, border: "1px solid var(--rule)", borderRadius: 4, cursor: "pointer" }}
                    />
                  </div>
                </div>

                <div className="ed-rb-menu-divider" style={{ margin: "2px 0" }} />

                <div>
                  <div className="ed-rb-menu-section-title" style={{ padding: "0 0 4px" }}>
                    应用到{borderScope === "cell" ? "选中单元格" : "整张表格"}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
                    {TABLE_BORDER_EDGE_ACTIONS.map((act) => (
                      <button
                        key={act.edges}
                        type="button"
                        aria-label={`应用边框 ${act.label}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          applyTableCustomBorders(editor, {
                            scope: borderScope,
                            edges: act.edges,
                            style: borderLineStyle,
                            widthPt: borderWidthPt,
                            color: borderColor,
                          })
                        }
                        style={{
                          padding: "5px 4px",
                          borderRadius: 5,
                          border: "1px solid var(--rule)",
                          background: act.danger ? "rgba(220,38,38,0.05)" : "var(--bg-subtle, rgba(15,23,42,0.03))",
                          color: act.danger ? "var(--accent-text)" : "var(--ink)",
                          fontSize: 11,
                          fontWeight: 500,
                          cursor: "pointer",
                        }}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </RibbonMenu>
            <CtxMedBtn
              icon="tableBandedRows"
              label="斑马纹"
              title="切换数据行隔行斑马纹底纹"
              active={bandedRows}
              onClick={() => toggleTableBandedRows(editor)}
            />
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="tableHeaderRow"
              label="标题行"
              title="切换首行为标题行"
              active={Boolean(snap?.headerRow)}
              onClick={() => editor.chain().focus().toggleHeaderRow().run()}
            />
            <CtxMedBtn
              icon="tableRepeatHeader"
              label="重复表头"
              title="跨页时自动重复表格标题行"
              active={repeatHeader}
              onClick={toggleRepeatHeader}
            />
            <CtxMedBtn
              icon="tableHeaderCol"
              label="首列"
              title="切换首列强调（标题列）"
              active={hasHeaderCol}
              onClick={() => editor.chain().focus().toggleHeaderColumn().run()}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="数据与选择">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="sortAsc"
              label="升序"
              title={sortCheck.ok ? "按当前列升序排列数据行" : (sortCheck.reason ?? "暂不支持排序")}
              disabled={!sortCheck.ok}
              onClick={() => sortTableByActiveColumn(editor, "asc")}
            />
            <CtxMedBtn
              icon="sortDesc"
              label="降序"
              title={sortCheck.ok ? "按当前列降序排列数据行" : (sortCheck.reason ?? "暂不支持排序")}
              disabled={!sortCheck.ok}
              onClick={() => sortTableByActiveColumn(editor, "desc")}
            />
            <CtxMedBtn
              icon="caption"
              label="表题注"
              title="插入表题注"
              onClick={() => onInsertCaption("table")}
            />
          </div>
          <div className="ed-rb-row">
            <CtxIconBtn icon="selectRow" title="选中当前整行" ariaLabel="选整行" onClick={() => selectTableRow(editor)} />
            <CtxIconBtn icon="selectCol" title="选中当前整列" ariaLabel="选整列" onClick={() => selectTableColumn(editor)} />
            <CtxMedBtn icon="tableSelectAll" label="选整表" title="选中整张表格" onClick={() => selectWholeTable(editor)} />
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

/** 独立函数图像动态上下文面板：函数与导出 / 坐标范围 / 曲线与网格 / 排版与尺寸。 */
function FunctionPlotContextualPanel({
  editor,
  pos,
  spec,
  attrs,
  onEditFnPlot,
  onUpdateFnPlot,
  onInsertCaption,
}: {
  editor: Editor;
  pos: number;
  spec: FunctionPlotSpec;
  attrs: Record<string, unknown>;
  onEditFnPlot: (pos: number, spec: FunctionPlotSpec) => void;
  onUpdateFnPlot?: (pos: number, spec: FunctionPlotSpec) => void | Promise<void>;
  onInsertCaption: (kind: "figure" | "table") => void;
}) {
  const [titleDraft, setTitleDraft] = useState(spec.title);
  const [xMinDraft, setXMinDraft] = useState(spec.xMin);
  const [xMaxDraft, setXMaxDraft] = useState(spec.xMax);
  const [yMinDraft, setYMinDraft] = useState(spec.yMin);
  const [yMaxDraft, setYMaxDraft] = useState(spec.yMax);

  useEffect(() => {
    setTitleDraft(spec.title);
    setXMinDraft(spec.xMin);
    setXMaxDraft(spec.xMax);
    setYMinDraft(spec.yMin);
    setYMaxDraft(spec.yMax);
  }, [pos, spec.title, spec.xMin, spec.xMax, spec.yMin, spec.yMax]);

  const commitSpec = (patch: Partial<FunctionPlotSpec>) => {
    const nextSpec: FunctionPlotSpec = { ...spec, ...patch };
    let svg: string;
    try {
      svg = buildSvgFromFunctionPlotSpec(nextSpec);
    } catch {
      // 参数非法（如 xMax <= xMin）时回退草稿，不覆盖有效图像
      setTitleDraft(spec.title);
      setXMinDraft(spec.xMin);
      setXMaxDraft(spec.xMax);
      setYMinDraft(spec.yMin);
      setYMaxDraft(spec.yMax);
      return;
    }
    if (onUpdateFnPlot) {
      void onUpdateFnPlot(pos, nextSpec);
      return;
    }
    // 独立挂载兜底路径（如测试环境直接渲染 EditorToolbar 时原地更新节点）
    const specJson = JSON.stringify(nextSpec);
    const applyMarkup = (nextSrc: string) => {
      const fresh = editor.state.doc.nodeAt(pos);
      if (!fresh || fresh.type.name !== "image") return;
      const alt = encodeFnPlotAlt(nextSpec.title || String(fresh.attrs.alt ?? ""), specJson);
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
        ...fresh.attrs,
        src: nextSrc,
        alt,
        fnPlotSpec: specJson,
        ooxmlOriginalXml: null,
      });
      try {
        tr.setSelection(NodeSelection.create(tr.doc, pos));
      } catch {
        // 忽略选区恢复异常
      }
      editor.view.dispatch(tr);
    };
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    applyMarkup(svgDataUrl);
    void rasterizeSvgToPngDataUrl(svg, 480, 360).then((png) => {
      if (png) applyMarkup(png);
    });
  };

  const commitRangeDrafts = () => {
    const nextXMin = xMinDraft.trim();
    const nextXMax = xMaxDraft.trim();
    const nextYMin = yMinDraft.trim();
    const nextYMax = yMaxDraft.trim();
    if (
      nextXMin === spec.xMin &&
      nextXMax === spec.xMax &&
      nextYMin === spec.yMin &&
      nextYMax === spec.yMax
    ) {
      return;
    }
    commitSpec({ xMin: nextXMin, xMax: nextXMax, yMin: nextYMin, yMax: nextYMax });
  };

  const commitTitleDraft = () => {
    const nextTitle = titleDraft.trim();
    if (nextTitle === spec.title) return;
    commitSpec({ title: nextTitle });
  };

  const updateImgAttrs = (patch: Record<string, unknown>) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "image") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, ...patch });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const setPlotAlign = (align: "left" | "center" | "right") => {
    const $pos = editor.state.doc.resolve(pos);
    const paraPos = $pos.depth > 0 ? $pos.before($pos.depth) : null;
    if (paraPos === null) return;
    const para = editor.state.doc.nodeAt(paraPos);
    if (!para || para.type.name !== "paragraph") return;
    const tr = editor.state.tr.setNodeMarkup(paraPos, undefined, {
      ...para.attrs,
      textAlign: align === "left" ? null : align,
    });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const exportSvg = () => {
    try {
      const svg = buildSvgFromFunctionPlotSpec(spec);
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeName = (spec.title || "function-plot").replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "function-plot";
      a.href = url;
      a.download = `${safeName}.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      // 忽略导出异常
    }
  };

  const currentWrap = String(attrs.ooxmlWrap ?? "");
  const currentWidth = attrs.width ? String(attrs.width) : "";
  const $resolved = editor.state.doc.resolve(pos);
  const parentPara = $resolved.depth > 0 ? editor.state.doc.nodeAt($resolved.before($resolved.depth)) : null;
  const plotAlign = String(parentPara?.attrs?.textAlign ?? "left");
  const isManualY = Boolean(spec.yMin.trim() || spec.yMax.trim());

  return (
    <>
      <CtxGroup label="函数">
        <div className="ed-rb-row">
          <CtxBigBtn
            icon="fnPlot"
            label="编辑函数"
            title="打开函数编辑器，修改表达式与完整参数"
            active
            onClick={() => onEditFnPlot(pos, spec)}
          />
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <label className="ed-rb-field" title="函数图像标题（回车或失焦应用）">
                <span>标题</span>
                <input
                  type="text"
                  aria-label="函数图像标题"
                  style={{ width: 108 }}
                  value={titleDraft}
                  placeholder="可选标题…"
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitleDraft}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitTitleDraft();
                    }
                  }}
                />
              </label>
            </div>
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="caption"
                label="图题注"
                title="在函数图像下方插入图题注"
                onClick={() => onInsertCaption("figure")}
              />
              <CtxMedBtn
                icon="export"
                label="导出 SVG"
                title="导出当前函数图像为矢量 SVG 文件"
                onClick={exportSvg}
              />
            </div>
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="坐标范围">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="X 轴最小值">
              <span>X</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="X 最小值"
                style={{ width: 44 }}
                value={xMinDraft}
                onChange={(e) => setXMinDraft(e.target.value)}
                onBlur={commitRangeDrafts}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitRangeDrafts(); } }}
              />
            </label>
            <label className="ed-rb-field" title="X 轴最大值">
              <span>~</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="X 最大值"
                style={{ width: 44 }}
                value={xMaxDraft}
                onChange={(e) => setXMaxDraft(e.target.value)}
                onBlur={commitRangeDrafts}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitRangeDrafts(); } }}
              />
            </label>
            <CtxIconBtn
              icon="resetSize"
              title="重置坐标范围（X: -6~6，Y: 自动）"
              ariaLabel="重置坐标范围"
              onClick={() =>
                commitSpec({
                  xMin: DEFAULT_FUNCTION_PLOT_SPEC.xMin,
                  xMax: DEFAULT_FUNCTION_PLOT_SPEC.xMax,
                  yMin: "",
                  yMax: "",
                })
              }
            />
          </div>
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="Y 轴最小值（留空自动）">
              <span>Y</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Y 最小值"
                style={{ width: 44 }}
                value={yMinDraft}
                placeholder="自动"
                onChange={(e) => setYMinDraft(e.target.value)}
                onBlur={commitRangeDrafts}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitRangeDrafts(); } }}
              />
            </label>
            <label className="ed-rb-field" title="Y 轴最大值（留空自动）">
              <span>~</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Y 最大值"
                style={{ width: 44 }}
                value={yMaxDraft}
                placeholder="自动"
                onChange={(e) => setYMaxDraft(e.target.value)}
                onBlur={commitRangeDrafts}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitRangeDrafts(); } }}
              />
            </label>
            <CtxMedBtn
              icon="fit"
              label="自动Y"
              title="清空手动 Y 范围，恢复自动缩放"
              disabled={!isManualY}
              onClick={() => commitSpec({ yMin: "", yMax: "" })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="曲线与网格">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="主曲线颜色">
              <ToolIcon name="strokeColor" size={14} />
              <input
                type="color"
                aria-label="曲线颜色"
                value={spec.strokeColor || "#1D4ED8"}
                onChange={(e) => commitSpec({ strokeColor: e.target.value.toUpperCase() })}
              />
            </label>
            <RibbonDropdown
              icon="strokeWeight"
              title="曲线线宽"
              ariaLabel="曲线线宽"
              value={String(spec.strokeWidth || 2)}
              width={82}
              options={FNPLOT_STROKE_WIDTHS.map((w) => ({ value: String(w), label: `${w} px` }))}
              onChange={(val) => commitSpec({ strokeWidth: Number(val) || 2 })}
            />
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="grid"
              label="网格线"
              title="显示或隐藏坐标网格线"
              active={spec.showGrid}
              onClick={() => commitSpec({ showGrid: !spec.showGrid })}
            />
            <CtxMedBtn
              icon="toc"
              label="图例"
              title="显示或隐藏函数曲线图例"
              active={Boolean(spec.showLegend)}
              onClick={() => commitSpec({ showLegend: !spec.showLegend })}
            />
            <CtxMedBtn
              icon="zoomActual"
              label="等比轴"
              title="启用 1:1 等比例坐标轴（Y 范围自动时生效）"
              active={Boolean(spec.equalAspect)}
              disabled={isManualY}
              onClick={() => commitSpec({ equalAspect: !spec.equalAspect })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="排版与尺寸">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="函数图像对齐">
              <CtxIconBtn icon="alignLeft" title="左对齐" ariaLabel="函数图像左对齐" size={14} active={plotAlign !== "center" && plotAlign !== "right"} onClick={() => setPlotAlign("left")} />
              <CtxIconBtn icon="alignCenter" title="居中" ariaLabel="函数图像居中" size={14} active={plotAlign === "center"} onClick={() => setPlotAlign("center")} />
              <CtxIconBtn icon="alignRight" title="右对齐" ariaLabel="函数图像右对齐" size={14} active={plotAlign === "right"} onClick={() => setPlotAlign("right")} />
            </div>
            <RibbonDropdown
              icon="wrapText"
              title="环绕文字"
              ariaLabel="函数图像环绕文字"
              value={currentWrap}
              width={106}
              options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
              onChange={(val) => applyRibbonObjectWrap(editor, pos, val)}
            />
          </div>
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="函数图像宽度">
              <span>宽度</span>
              <input
                type="number"
                aria-label="函数图像宽度"
                min={160}
                max={1200}
                step={10}
                style={{ width: 62 }}
                value={currentWidth}
                placeholder="480"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  updateImgAttrs({ width: Number.isFinite(n) && n >= 160 ? String(Math.round(n)) : null, height: null });
                }}
              />
              <span>px</span>
            </label>
            <CtxIconBtn
              icon="resetSize"
              title="重置函数图像宽度为默认 480px"
              ariaLabel="重置函数图像尺寸"
              onClick={() => updateImgAttrs({ width: "480", height: null })}
            />
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

const MATH_STRUCTURES: ReadonlyArray<{ label: string; title: string; snippet: string }> = [
  { label: "a/b", title: "插入分式 \\frac{a}{b}", snippet: "\\frac{a}{b}" },
  { label: "√x", title: "插入根式 \\sqrt{x}", snippet: "\\sqrt{x}" },
  { label: "xⁿ", title: "插入上下标 x^{n}_{i}", snippet: "x^{n}_{i}" },
  { label: "∫", title: "插入定积分 \\int_{a}^{b} f(x)\\,dx", snippet: "\\int_{a}^{b} f(x)\\,dx" },
  { label: "∑", title: "插入求和 \\sum_{i=1}^{n} x_i", snippet: "\\sum_{i=1}^{n} x_i" },
  { label: "lim", title: "插入极限 \\lim_{x \\to 0}", snippet: "\\lim_{x \\to 0}" },
  { label: "[M]", title: "插入 2×2 矩阵", snippet: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
  { label: "{f", title: "插入分段函数/方程组", snippet: "\\begin{cases} x + y = 1 \\\\ x - y = 0 \\end{cases}" },
];

const MATH_SYMBOLS: ReadonlyArray<{ label: string; snippet: string }> = [
  { label: "α", snippet: "\\alpha" },
  { label: "β", snippet: "\\beta" },
  { label: "π", snippet: "\\pi" },
  { label: "θ", snippet: "\\theta" },
  { label: "±", snippet: "\\pm" },
  { label: "≠", snippet: "\\neq" },
  { label: "≤", snippet: "\\leq" },
  { label: "≥", snippet: "\\geq" },
  { label: "∞", snippet: "\\infty" },
  { label: "→", snippet: "\\to" },
];

/** 公式动态上下文面板（4 分组：LaTeX 源码 / 显示方式 / 数学结构 / 常用符号）。 */
function MathContextualPanel({ editor, pos }: { editor: Editor; pos: number }) {
  const mathNode = editor.state.doc.nodeAt(pos);
  const currentLatex = mathNode?.type.name === "math" ? String(mathNode.attrs.latex ?? "") : "";
  const [latexDraft, setLatexDraft] = useState(currentLatex);

  useEffect(() => {
    setLatexDraft(currentLatex);
  }, [pos, currentLatex]);

  if (!mathNode || mathNode.type.name !== "math") return null;
  const display: "inline" | "block" = mathNode.attrs.display === "block" ? "block" : "inline";
  const readOnly = Boolean(mathNode.attrs.sourceReadOnly);

  const updateMath = (patch: Record<string, unknown>) => {
    if (readOnly) return;
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "math") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, ...patch });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const commitLatex = () => {
    const trimmed = latexDraft.trim();
    if (!trimmed || trimmed === currentLatex) return;
    updateMath({ latex: trimmed });
  };

  const appendSnippet = (snippet: string) => {
    if (readOnly) return;
    const next = currentLatex ? `${currentLatex} ${snippet}` : snippet;
    setLatexDraft(next);
    updateMath({ latex: next });
  };

  const deleteMath = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "math") return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + fresh.nodeSize));
    editor.view.focus();
  };

  return (
    <>
      <CtxGroup label="LaTeX 源码">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="编辑 LaTeX 公式（回车或失焦更新）">
              <ToolIcon name="formula" size={14} />
              <input
                type="text"
                aria-label="公式 LaTeX 源码"
                disabled={readOnly}
                style={{ width: 176, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
                value={latexDraft}
                onChange={(e) => setLatexDraft(e.target.value)}
                onBlur={commitLatex}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitLatex();
                  }
                }}
              />
            </label>
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="copy"
              label="复制 LaTeX"
              title="复制当前公式 LaTeX 文本"
              onClick={() => {
                void navigator.clipboard?.writeText?.(mathClipboardText(currentLatex, display)).catch(() => {});
              }}
            />
            <CtxIconBtn icon="trash" title="删除当前公式" ariaLabel="删除公式" danger onClick={deleteMath} />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="显示方式">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="formula"
              label="行内公式"
              title="嵌入正文行内显示"
              active={display === "inline"}
              disabled={readOnly}
              onClick={() => updateMath({ display: "inline" })}
            />
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="alignCenter"
              label="独立块级"
              title="单独成行居中显示"
              active={display === "block"}
              disabled={readOnly}
              onClick={() => updateMath({ display: "block" })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="数学结构">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            {MATH_STRUCTURES.slice(0, 4).map((item) => (
              <button
                key={item.label}
                type="button"
                className="ed-rb-med"
                title={item.title}
                aria-label={item.title}
                disabled={readOnly}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => appendSnippet(item.snippet)}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <div className="ed-rb-row">
            {MATH_STRUCTURES.slice(4).map((item) => (
              <button
                key={item.label}
                type="button"
                className="ed-rb-med"
                title={item.title}
                aria-label={item.title}
                disabled={readOnly}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => appendSnippet(item.snippet)}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="常用符号">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            {MATH_SYMBOLS.slice(0, 5).map((sym) => (
              <button
                key={sym.label}
                type="button"
                className="ed-rb-icon-btn"
                title={`插入 ${sym.label} (${sym.snippet})`}
                aria-label={`插入符号 ${sym.label}`}
                disabled={readOnly}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => appendSnippet(sym.snippet)}
              >
                <span>{sym.label}</span>
              </button>
            ))}
          </div>
          <div className="ed-rb-row">
            {MATH_SYMBOLS.slice(5).map((sym) => (
              <button
                key={sym.label}
                type="button"
                className="ed-rb-icon-btn"
                title={`插入 ${sym.label} (${sym.snippet})`}
                aria-label={`插入符号 ${sym.label}`}
                disabled={readOnly}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => appendSnippet(sym.snippet)}
              >
                <span>{sym.label}</span>
              </button>
            ))}
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

const CALLOUT_STYLE_PRESETS = [
  { id: "info", label: "信息蓝", shortLabel: "信息", borderColor: "#2563EB", bgColor: "#EFF6FF" },
  { id: "success", label: "成功绿", shortLabel: "成功", borderColor: "#16A34A", bgColor: "#F0FDF4" },
  { id: "warning", label: "警告橙", shortLabel: "警告", borderColor: "#D97706", bgColor: "#FFFBEB" },
  { id: "danger", label: "危险红", shortLabel: "危险", borderColor: "#DC2626", bgColor: "#FEF2F2" },
  { id: "neutral", label: "极简灰", shortLabel: "极简", borderColor: "#475569", bgColor: "#F8FAFC" },
  { id: "academic", label: "学术紫", shortLabel: "学术", borderColor: "#7C3AED", bgColor: "#F5F3FF" },
] as const;

/** 提示框动态上下文面板（3 分组：语义样式库 / 自定义配色 / 操作）。 */
function CalloutContextualPanel({ editor, pos }: { editor: Editor; pos: number }) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== "callout") return null;
  const borderColor = String(node.attrs.borderColor || "#2563EB").toUpperCase();
  const bgColor = String(node.attrs.bgColor || "#EFF6FF").toUpperCase();

  const updateCallout = (patch: Record<string, unknown>) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "callout") return;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(pos, undefined, {
        ...fresh.attrs,
        paperStyle: null,
        ...patch,
      }),
    );
  };

  const unwrapCallout = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "callout") return;
    editor.view.dispatch(editor.state.tr.replaceWith(pos, pos + fresh.nodeSize, fresh.content));
    editor.view.focus();
  };

  const deleteCallout = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "callout") return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + fresh.nodeSize));
    editor.view.focus();
  };

  return (
    <>
      <CtxGroup label="语义样式">
        <div className="ed-shape-style-gallery" role="listbox" aria-label="提示框样式库">
          {CALLOUT_STYLE_PRESETS.map((preset) => {
            const isActive =
              borderColor === preset.borderColor.toUpperCase() &&
              bgColor === preset.bgColor.toUpperCase();
            return (
              <button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`ed-shape-style-card${isActive ? " is-active" : ""}`}
                title={`套用「${preset.label}」提示框`}
                aria-label={`套用 ${preset.label}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => updateCallout({ borderColor: preset.borderColor, bgColor: preset.bgColor })}
              >
                <span
                  className="ed-shape-style-mini"
                  style={{
                    background: preset.bgColor,
                    borderColor: preset.borderColor,
                    borderLeftWidth: 4,
                    color: preset.borderColor,
                  }}
                  aria-hidden="true"
                >
                  ≡
                </span>
                <span className="ed-shape-style-name">{preset.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </CtxGroup>

      <CtxGroup label="自定义配色">
        <div className="ed-rb-row">
          <label className="ed-rb-field" title="提示框边框色">
            <ToolIcon name="strokeColor" size={14} />
            <input
              type="color"
              aria-label="提示框边框色"
              value={borderColor}
              onChange={(e) => updateCallout({ borderColor: e.target.value.toUpperCase() })}
            />
          </label>
          <label className="ed-rb-field" title="提示框背景色">
            <ToolIcon name="fillColor" size={14} />
            <input
              type="color"
              aria-label="提示框背景色"
              value={bgColor}
              onChange={(e) => updateCallout({ bgColor: e.target.value.toUpperCase() })}
            />
          </label>
        </div>
      </CtxGroup>

      <CtxGroup label="操作">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="clear"
              label="转为正文"
              title="移除提示框外壳并保留内部段落"
              onClick={unwrapCallout}
            />
          </div>
          <div className="ed-rb-row">
            <CtxIconBtn icon="trash" title="删除整个提示框" ariaLabel="删除提示框" danger onClick={deleteCallout} />
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

/** 目录动态上下文面板（4 分组：目录更新 / 目录标题 / 显示层级 / 管理）。 */
function TocContextualPanel({ editor, pos }: { editor: Editor; pos: number }) {
  const tocNode = editor.state.doc.nodeAt(pos);
  const currentTitle = tocNode?.type.name === "tocBlock" ? String(tocNode.attrs.tocTitle ?? "目录") : "目录";
  const [titleDraft, setTitleDraft] = useState(currentTitle);

  useEffect(() => {
    setTitleDraft(currentTitle);
  }, [pos, currentTitle]);

  if (!tocNode || tocNode.type.name !== "tocBlock") return null;
  const maxLevel = Number(tocNode.attrs.maxLevel ?? 3) || 3;
  const canRefresh = tocNode.attrs.canRefresh !== false;

  const updateToc = (patch: Record<string, unknown>) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "tocBlock") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, ...patch });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const refreshToc = (targetLevel = maxLevel) => {
    if (!canRefresh) return;
    const entries = extractTocEntries(editor.state.doc, targetLevel);
    updateToc({
      maxLevel: targetLevel,
      entriesJson: JSON.stringify(entries),
      generated: true,
    });
  };

  const commitTitle = () => {
    const next = titleDraft.trim() || "目录";
    if (next === currentTitle) return;
    updateToc({ tocTitle: next });
  };

  const tocStyle = String(tocNode.attrs.tocStyle || "classic") as TocStyleId;
  const showPageNumbers = tocNode.attrs.showPageNumbers !== false;
  const leader = String(tocNode.attrs.leader || "dot") as TocLeaderId;
  const breakAfter = Boolean(tocNode.attrs.breakAfter);
  const stale = isTocStale(editor.state.doc, tocNode);

  const deleteToc = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "tocBlock") return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + fresh.nodeSize));
    editor.view.focus();
  };

  return (
    <>
      <CtxGroup label="目录更新">
        <div className="ed-rb-row">
          <CtxBigBtn
            icon="resetSize"
            label={stale ? "更新目录 •" : "更新目录"}
            title={
              !canRefresh
                ? "当前目录为外部受保护目录，暂不可自动刷新"
                : stale
                  ? "正文标题已变动，点击同步最新目录条目"
                  : "按当前文档标题重新生成目录条目"
            }
            active={canRefresh && stale}
            disabled={!canRefresh}
            onClick={() => refreshToc(maxLevel)}
          />
        </div>
      </CtxGroup>

      <CtxGroup label="标题与版式">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="目录区块标题（回车或失焦应用）">
              <ToolIcon name="toc" size={14} />
              <input
                type="text"
                aria-label="目录区块标题"
                style={{ width: 112 }}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitTitle();
                  }
                }}
              />
            </label>
          </div>
          <div className="ed-rb-row">
            {([
              { id: "classic", label: "经典" },
              { id: "modern", label: "商务" },
              { id: "compact", label: "紧凑" },
            ] as const).map((item) => (
              <CtxMedBtn
                key={item.id}
                icon="toc"
                label={item.label}
                title={`切换为「${item.label}」目录版式`}
                active={tocStyle === item.id}
                onClick={() => updateToc({ tocStyle: item.id })}
              />
            ))}
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="层级与选项">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            {([2, 3, 4, 6] as const).map((lvl) => (
              <CtxMedBtn
                key={lvl}
                icon="toc"
                label={`1–${lvl} 级`}
                title={`目录包含 1 至 ${lvl} 级标题`}
                active={maxLevel === lvl}
                onClick={() => (canRefresh ? refreshToc(lvl) : updateToc({ maxLevel: lvl }))}
              />
            ))}
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="pageNumber"
              label="显示页码"
              title="在目录条目右侧显示对应页码"
              active={showPageNumbers}
              onClick={() => updateToc({ showPageNumbers: !showPageNumbers })}
            />
            <label className="ed-rb-field" title="制表符前导符样式">
              <select
                aria-label="目录前导符"
                value={leader}
                disabled={!showPageNumbers}
                onChange={(e) => updateToc({ leader: e.target.value as TocLeaderId })}
              >
                <option value="dot">点线前导符</option>
                <option value="dash">虚线前导符</option>
                <option value="none">无前导符</option>
              </select>
            </label>
            <CtxMedBtn
              icon="pageBreak"
              label="目录后分页"
              title="目录区块结束后自动另起新页"
              active={breakAfter}
              onClick={() => updateToc({ breakAfter: !breakAfter })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="管理">
        <div className="ed-rb-row">
          <CtxMedBtn
            icon="copy"
            label="转为手动"
            title="转为普通可编辑段落（后续由手动维护）"
            onClick={() => editor.commands.convertTocToManual(pos)}
          />
          <CtxIconBtn icon="trash" title="删除目录块" ariaLabel="删除目录" danger onClick={deleteToc} />
        </div>
      </CtxGroup>
    </>
  );
}

const COVER_STYLE_PRESETS = [
  { id: "classic", label: "经典居中", shortLabel: "经典" },
  { id: "accent", label: "商务色条", shortLabel: "商务" },
  { id: "academic", label: "学术论文", shortLabel: "学术" },
  { id: "minimal", label: "极简留白", shortLabel: "极简" },
  { id: "darkblock", label: "深色横幅", shortLabel: "深色块" },
] as const;

const COVER_ACCENT_SWATCHES = [
  { color: "#156082", label: "商务深蓝" },
  { color: "#1E3A5F", label: "学术藏青" },
  { color: "#0F766E", label: "青黛绿" },
  { color: "#B45309", label: "琥珀棕" },
  { color: "#991B1B", label: "深砖红" },
  { color: "#1E293B", label: "石墨黑" },
] as const;

/** 封面页动态上下文面板（4 分组：封面版式 / 主题色 / 对齐与选项 / 管理）。 */
function CoverContextualPanel({ editor, pos }: { editor: Editor; pos: number }) {
  const coverNode = editor.state.doc.nodeAt(pos);
  if (!coverNode || coverNode.type.name !== "coverPage") return null;
  const coverStyle = String(coverNode.attrs.coverStyle || "classic");
  const accentColor = String(coverNode.attrs.accentColor || "#156082").toUpperCase();
  const coverAlign = String(coverNode.attrs.coverAlign || "auto");
  const breakAfter = coverNode.attrs.breakAfter !== false;

  const updateCover = (patch: Record<string, unknown>) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "coverPage") return;
    const tr = editor.state.tr;
    const nextAttrs = { ...fresh.attrs, ...patch };
    // 切换封面主题色或封面版式时，同步清理封面字段行上残余的整行行内 color 覆盖（保留字号/加粗等其他格式），
    // 确保工具栏改主题色 100% 所见即所得，不被导入或历史内联色锁死。
    if ("accentColor" in patch || "coverStyle" in patch) {
      const tsType = editor.state.schema.marks.textStyle;
      const nextLines: import("@tiptap/pm/model").Node[] = [];
      let strippedAny = false;
      fresh.forEach((line) => {
        const nextInlines: import("@tiptap/pm/model").Node[] = [];
        line.forEach((child) => {
          if (child.isText && tsType) {
            const existingTs = tsType.isInSet(child.marks);
            if (existingTs && existingTs.attrs?.color) {
              strippedAny = true;
              const restAttrs = { ...existingTs.attrs, color: null };
              const hasOther = Object.values(restAttrs).some((v) => v !== null && v !== undefined && v !== "");
              const nextMarks = hasOther
                ? tsType.create(restAttrs).addToSet(tsType.removeFromSet(child.marks))
                : tsType.removeFromSet(child.marks);
              nextInlines.push(editor.state.schema.text(child.text ?? "", nextMarks));
              return;
            }
          }
          nextInlines.push(child);
        });
        nextLines.push(line.type.create({ ...line.attrs }, nextInlines));
      });
      if (strippedAny) {
        tr.replaceWith(pos, pos + fresh.nodeSize, fresh.type.create(nextAttrs, nextLines));
      } else {
        tr.setNodeMarkup(pos, undefined, nextAttrs);
      }
    } else {
      tr.setNodeMarkup(pos, undefined, nextAttrs);
    }
    editor.view.dispatch(tr.setMeta("allowProtectedMutation", true));
  };

  const setTodayDate = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "coverPage") return;
    const today = new Date().toISOString().slice(0, 10);
    let offset = pos + 1;
    for (let i = 0; i < fresh.childCount; i += 1) {
      const line = fresh.child(i);
      if (line.attrs.field === "date") {
        const from = offset + 1;
        const to = offset + line.nodeSize - 1;
        editor.view.dispatch(editor.state.tr.replaceWith(from, to, editor.state.schema.text(today)));
        return;
      }
      offset += line.nodeSize;
    }
  };

  const deleteCover = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "coverPage") return;
    editor.view.dispatch(
      editor.state.tr
        .delete(pos, pos + fresh.nodeSize)
        .setMeta("allowProtectedMutation", true),
    );
    editor.view.focus();
  };

  return (
    <>
      <CtxGroup label="封面版式">
        <div className="ed-hf-template-gallery" role="listbox" aria-label="封面版式模板">
          {COVER_STYLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="option"
              aria-selected={coverStyle === preset.id}
              className={`ed-hf-template-card${coverStyle === preset.id ? " is-active" : ""}`}
              title={`应用「${preset.label}」封面版式`}
              aria-label={`套用 ${preset.label}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => updateCover({ coverStyle: preset.id, coverAlign: "auto" })}
            >
              <span
                className="ed-hf-template-mini"
                aria-hidden="true"
                style={
                  preset.id === "accent"
                    ? { borderLeft: `3px solid ${accentColor}` }
                    : preset.id === "academic"
                      ? { borderTop: `2px solid ${accentColor}`, borderBottom: `1.5px solid ${accentColor}` }
                      : undefined
                }
              >
                <i
                  className="ed-hf-mini-top is-on"
                  style={
                    preset.id === "darkblock"
                      ? { height: 9, background: accentColor }
                      : preset.id === "minimal"
                        ? { width: "45%", background: accentColor }
                        : preset.id === "classic"
                          ? { width: "70%", margin: "0 auto", background: accentColor }
                          : { background: "#334155" }
                  }
                />
                <i className="ed-hf-mini-body" />
                <i className="ed-hf-mini-bot is-on" style={preset.id === "minimal" || preset.id === "accent" ? { margin: 0, width: "50%" } : undefined} />
              </span>
              <span className="ed-hf-template-name">{preset.shortLabel}</span>
            </button>
          ))}
        </div>
      </CtxGroup>

      <CtxGroup label="主题色">
        <div className="ed-rb-stack">
          <div className="ed-cover-swatches" role="group" aria-label="封面快捷主题色">
            {COVER_ACCENT_SWATCHES.map((sw) => (
              <button
                key={sw.color}
                type="button"
                className={`ed-cover-swatch${accentColor === sw.color ? " is-active" : ""}`}
                style={{ background: sw.color }}
                title={`主题色：${sw.label} (${sw.color})`}
                aria-label={`主题色 ${sw.label}`}
                aria-pressed={accentColor === sw.color}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => updateCover({ accentColor: sw.color })}
              />
            ))}
          </div>
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="自定义封面主题色">
              <ToolIcon name="pageColor" size={14} />
              <input
                type="color"
                aria-label="封面主题色"
                value={accentColor}
                onChange={(e) => updateCover({ accentColor: e.target.value.toUpperCase() })}
              />
            </label>
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="对齐与选项">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxIconBtn
              icon="alignLeft"
              title="封面左对齐"
              ariaLabel="封面左对齐"
              active={coverAlign === "left"}
              onClick={() => updateCover({ coverAlign: coverAlign === "left" ? "auto" : "left" })}
            />
            <CtxIconBtn
              icon="alignCenter"
              title="封面居中对齐"
              ariaLabel="封面居中对齐"
              active={coverAlign === "center"}
              onClick={() => updateCover({ coverAlign: coverAlign === "center" ? "auto" : "center" })}
            />
            <CtxIconBtn
              icon="alignRight"
              title="封面右对齐"
              ariaLabel="封面右对齐"
              active={coverAlign === "right"}
              onClick={() => updateCover({ coverAlign: coverAlign === "right" ? "auto" : "right" })}
            />
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="pageBreak"
              label="封面后分页"
              title="封面页结束后自动另起新页"
              active={breakAfter}
              onClick={() => updateCover({ breakAfter: !breakAfter })}
            />
            <CtxMedBtn
              icon="date"
              label="设为今日"
              title="将封面日期更新为今天"
              onClick={setTodayDate}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="管理">
        <div className="ed-rb-row">
          <CtxIconBtn icon="trash" title="删除封面页" ariaLabel="删除封面" danger onClick={deleteCover} />
        </div>
      </CtxGroup>
    </>
  );
}

const CODE_BLOCK_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "纯文本" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "python", label: "Python" },
  { value: "rust", label: "Rust" },
  { value: "go", label: "Go" },
  { value: "java", label: "Java" },
  { value: "cpp", label: "C / C++" },
  { value: "sql", label: "SQL" },
  { value: "bash", label: "Bash / Shell" },
  { value: "json", label: "JSON" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "yaml", label: "YAML" },
  { value: "markdown", label: "Markdown" },
];

/** 代码块动态上下文面板（3 分组：编程语言 / 代码操作 / 结构）。 */
function CodeBlockContextualPanel({ editor, pos }: { editor: Editor; pos: number }) {
  const codeNode = editor.state.doc.nodeAt(pos);
  if (!codeNode || codeNode.type.name !== "codeBlock") return null;
  const language = String(codeNode.attrs.language ?? "");

  const updateLanguage = (nextLang: string) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "codeBlock") return;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, language: nextLang || null }),
    );
  };

  const copyCode = () => {
    void navigator.clipboard?.writeText?.(codeNode.textContent).catch(() => {});
  };

  const deleteCodeBlock = () => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "codeBlock") return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + fresh.nodeSize));
    editor.view.focus();
  };

  return (
    <>
      <CtxGroup label="编程语言">
        <div className="ed-rb-row">
          <RibbonDropdown
            icon="codeBlock"
            title="选择代码块语言"
            ariaLabel="代码块语言"
            value={language}
            width={118}
            options={CODE_BLOCK_LANGUAGES.map((l) => ({ value: l.value, label: l.label }))}
            onChange={updateLanguage}
          />
        </div>
      </CtxGroup>

      <CtxGroup label="代码操作">
        <div className="ed-rb-row">
          <CtxMedBtn
            icon="copy"
            label="复制代码"
            title="复制当前代码块全部内容"
            onClick={copyCode}
          />
          <CtxMedBtn
            icon="clear"
            label="转为正文"
            title="取消代码块格式，转为普通段落"
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          />
        </div>
      </CtxGroup>

      <CtxGroup label="管理">
        <div className="ed-rb-row">
          <CtxIconBtn icon="trash" title="删除整个代码块" ariaLabel="删除代码块" danger onClick={deleteCodeBlock} />
        </div>
      </CtxGroup>
    </>
  );
}

/** 独立视觉图示（Mermaid / SVG）动态上下文面板：与「图片格式」「函数图像」三者互斥。 */
function VisualDiagramContextualPanel({
  editor,
  pos,
  visual,
  attrs,
  onEditVisualDiagram,
  onUpdateVisualDiagram,
  onInsertCaption,
}: {
  editor: Editor;
  pos: number;
  visual: VisualDiagramSpec;
  attrs: Record<string, unknown>;
  onEditVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void;
  onUpdateVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void | Promise<void>;
  onInsertCaption: (kind: "figure" | "table") => void;
}) {
  const isMermaid = visual.kind === "mermaid";
  const currentTheme: MermaidTheme = isMermaid ? detectMermaidTheme(visual.spec) : "default";
  const currentDir = isMermaid ? detectMermaidDirection(visual.spec) : null;

  const commitVisual = (next: VisualDiagramSpec) => {
    if (onUpdateVisualDiagram) {
      void onUpdateVisualDiagram(pos, next);
      return;
    }
    // 独立挂载兜底路径（如测试环境直接渲染 EditorToolbar 时原地更新节点）
    const applyDirect = (nextSrc?: string) => {
      const fresh = editor.state.doc.nodeAt(pos);
      if (!fresh || fresh.type.name !== "image") return;
      const encodedAlt = encodeVisualAssetAlt(next.alt, { kind: next.kind, spec: next.spec });
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
        ...fresh.attrs,
        ...(nextSrc ? { src: nextSrc } : {}),
        alt: encodedAlt,
        visualKind: next.kind,
        visualSpec: next.spec,
        ooxmlOriginalXml: null,
      });
      try {
        tr.setSelection(NodeSelection.create(tr.doc, pos));
      } catch {
        // 忽略选区恢复异常
      }
      editor.view.dispatch(tr);
    };
    applyDirect();
    void renderVisualAssetToDataUrl(next.kind, next.spec, {
      width: Number(attrs.width) || 520,
    }).then((res) => {
      if (res.ok) applyDirect(res.dataUrl);
    });
  };

  const updateImgAttrs = (patch: Record<string, unknown>) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "image") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, ...patch });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const setDiagramAlign = (align: "left" | "center" | "right") => {
    const $pos = editor.state.doc.resolve(pos);
    const paraPos = $pos.depth > 0 ? $pos.before($pos.depth) : null;
    if (paraPos === null) return;
    const para = editor.state.doc.nodeAt(paraPos);
    if (!para || para.type.name !== "paragraph") return;
    const tr = editor.state.tr.setNodeMarkup(paraPos, undefined, {
      ...para.attrs,
      textAlign: align === "left" ? null : align,
    });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const copySource = () => {
    void navigator.clipboard?.writeText?.(visual.spec).catch(() => {});
  };

  const exportSvg = () => {
    void renderVisualAssetToDataUrl(visual.kind, visual.spec, {
      width: Number(attrs.width) || 520,
    }).then((res) => {
      if (!res.ok) return;
      const blob = new Blob([res.svgMarkup], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeName = (visual.alt || "diagram").replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "diagram";
      a.href = url;
      a.download = `${safeName}.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
  };

  const currentWrap = String(attrs.ooxmlWrap ?? "");
  const currentWidth = attrs.width ? String(attrs.width) : "";
  const $resolved = editor.state.doc.resolve(pos);
  const parentPara = $resolved.depth > 0 ? editor.state.doc.nodeAt($resolved.before($resolved.depth)) : null;
  const diagramAlign = String(parentPara?.attrs?.textAlign ?? "left");

  return (
    <>
      <CtxGroup label="图示源码">
        <div className="ed-rb-row">
          <CtxBigBtn
            icon="codeBlock"
            label="编辑源码"
            title="打开图示编辑器，修改 Mermaid 或 SVG 源码"
            active
            onClick={() => onEditVisualDiagram?.(pos, visual)}
          />
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="copy"
                label="复制源码"
                title="复制当前图示源码到剪贴板"
                onClick={copySource}
              />
              <CtxMedBtn
                icon="export"
                label="导出 SVG"
                title="导出当前图示为矢量 SVG 文件"
                onClick={exportSvg}
              />
            </div>
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="caption"
                label="图题注"
                title="在图示下方插入自动编号图题注"
                onClick={() => onInsertCaption("figure")}
              />
            </div>
          </div>
        </div>
      </CtxGroup>

      {isMermaid && (
        <CtxGroup label="Mermaid 样式">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <RibbonDropdown
                icon="theme"
                title="切换 Mermaid 配色主题"
                ariaLabel="Mermaid 配色主题"
                value={currentTheme}
                width={98}
                options={MERMAID_THEMES.map((t) => ({ value: t.value, label: t.label }))}
                onChange={(val) =>
                  commitVisual({ ...visual, spec: setMermaidTheme(visual.spec, val as MermaidTheme) })
                }
              />
            </div>
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="rowBelow"
                label="纵向 TD"
                title="切换为自上而下（TD）流程方向"
                active={currentDir === "TD"}
                disabled={!currentDir}
                onClick={() => commitVisual({ ...visual, spec: setMermaidDirection(visual.spec, "TD") })}
              />
              <CtxMedBtn
                icon="colRight"
                label="横向 LR"
                title="切换为从左到右（LR）流程方向"
                active={currentDir === "LR"}
                disabled={!currentDir}
                onClick={() => commitVisual({ ...visual, spec: setMermaidDirection(visual.spec, "LR") })}
              />
            </div>
          </div>
        </CtxGroup>
      )}

      {isMermaid && (
        <CtxGroup label="快捷模板">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              {MERMAID_TEMPLATES.slice(0, 2).map((tpl) => (
                <CtxMedBtn
                  key={tpl.id}
                  icon="shapes"
                  label={tpl.label}
                  title={`替换为「${tpl.label}」模板`}
                  onClick={() => commitVisual({ kind: "mermaid", spec: tpl.spec, alt: tpl.alt })}
                />
              ))}
            </div>
            <div className="ed-rb-row">
              {MERMAID_TEMPLATES.slice(2, 4).map((tpl) => (
                <CtxMedBtn
                  key={tpl.id}
                  icon="shapes"
                  label={tpl.label}
                  title={`替换为「${tpl.label}」模板`}
                  onClick={() => commitVisual({ kind: "mermaid", spec: tpl.spec, alt: tpl.alt })}
                />
              ))}
            </div>
          </div>
        </CtxGroup>
      )}

      <CtxGroup label="排版与尺寸">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="图示对齐">
              <CtxIconBtn icon="alignLeft" title="左对齐" ariaLabel="图示左对齐" size={14} active={diagramAlign !== "center" && diagramAlign !== "right"} onClick={() => setDiagramAlign("left")} />
              <CtxIconBtn icon="alignCenter" title="居中" ariaLabel="图示居中" size={14} active={diagramAlign === "center"} onClick={() => setDiagramAlign("center")} />
              <CtxIconBtn icon="alignRight" title="右对齐" ariaLabel="图示右对齐" size={14} active={diagramAlign === "right"} onClick={() => setDiagramAlign("right")} />
            </div>
            <RibbonDropdown
              icon="wrapText"
              title="环绕文字"
              ariaLabel="图示环绕文字"
              value={currentWrap}
              width={106}
              options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
              onChange={(val) => applyRibbonObjectWrap(editor, pos, val)}
            />
          </div>
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="图示宽度">
              <span>宽度</span>
              <input
                type="number"
                aria-label="图示宽度"
                min={160}
                max={1200}
                step={10}
                style={{ width: 62 }}
                value={currentWidth}
                placeholder="520"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  updateImgAttrs({ width: Number.isFinite(n) && n >= 160 ? String(Math.round(n)) : null, height: null });
                }}
              />
              <span>px</span>
            </label>
            <CtxIconBtn
              icon="resetSize"
              title="重置图示宽度为默认 520px"
              ariaLabel="重置图示尺寸"
              onClick={() => updateImgAttrs({ width: "520", height: null })}
            />
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

/** 升级后的形状格式动态上下文面板（6 分组：形状样式库 / 类型与效果 / 填充与轮廓 / 形状文字 / 排列与翻转 / 尺寸）。 */
function ShapeContextualPanel({
  editor,
  pos,
}: {
  editor: Editor;
  pos: number;
}) {
  const shapeNode = editor.state.doc.nodeAt(pos);
  const sa = (shapeNode && shapeNode.type.name === "shape" ? shapeNode.attrs : null) as Record<string, unknown> | null;
  const currentText = String(sa?.text ?? "");
  const [textDraft, setTextDraft] = useState(currentText);

  useEffect(() => {
    setTextDraft(currentText);
  }, [pos, currentText]);

  if (!sa) return null;

  const updateShape = (patch: Record<string, unknown>) => {
    const fresh = editor.state.doc.nodeAt(pos);
    if (!fresh || fresh.type.name !== "shape") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, ...patch });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const commitTextDraft = () => {
    if (textDraft === currentText) return;
    updateShape({ text: textDraft });
  };

  const preset = String(sa.preset ?? "rect");
  const isNoFill = sa.fillColor === "none";
  const fillColor = isNoFill ? "#E0F2FE" : String(sa.fillColor || "#E0F2FE");
  const strokeColor = String(sa.strokeColor || "#0369A1");
  const strokeWidthPx = sa.strokeWidthPx === null || sa.strokeWidthPx === undefined ? 1 : Number(sa.strokeWidthPx);
  const strokeDash: ShapeStrokeDash =
    sa.strokeDash === "dashed" || sa.strokeDash === "dotted" ? sa.strokeDash : "solid";
  const shadow = Boolean(sa.shadow);
  const align: ShapeAlign = sa.align === "center" || sa.align === "right" ? sa.align : "left";
  const textColor = String(sa.textColor || "#0F172A");
  const textSizePx = Number(sa.textSizePx ?? 12) || 12;
  const textBold = Boolean(sa.textBold);
  const rotation = Math.round(Number(sa.rotation ?? 0));
  const flipH = Boolean(sa.flipH);
  const flipV = Boolean(sa.flipV);

  return (
    <>
      <CtxGroup label="形状样式">
        <div className="ed-shape-style-gallery" role="listbox" aria-label="形状样式库">
          {SHAPE_STYLE_PRESETS.map((style) => {
            const isActive =
              (style.fillColor === "none" ? isNoFill : fillColor.toUpperCase() === style.fillColor.toUpperCase()) &&
              strokeColor.toUpperCase() === style.strokeColor.toUpperCase() &&
              shadow === style.shadow;
            return (
              <button
                key={style.id}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`ed-shape-style-card${isActive ? " is-active" : ""}`}
                title={`套用「${style.label}」`}
                aria-label={`套用 ${style.label}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  updateShape({
                    fillColor: style.fillColor,
                    strokeColor: style.strokeColor,
                    strokeWidthPx: style.strokeWidthPx,
                    textColor: style.textColor,
                    shadow: style.shadow,
                  })
                }
              >
                <span
                  className="ed-shape-style-mini"
                  style={{
                    background: style.fillColor === "none" ? "transparent" : style.fillColor,
                    borderColor: style.strokeColor,
                    color: style.textColor,
                    boxShadow: style.shadow ? "0 2px 4px rgba(15,23,42,0.22)" : "none",
                  }}
                  aria-hidden="true"
                >
                  Aa
                </span>
                <span className="ed-shape-style-name">{style.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </CtxGroup>

      <CtxGroup label="类型与效果">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <RibbonDropdown
              icon="shapes"
              title="更换形状类型"
              ariaLabel="更换形状"
              value={preset}
              width={96}
              options={SHAPE_PRESET_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
              onChange={(val) => updateShape({ preset: val })}
            />
            <CtxMedBtn
              icon="borderNone"
              label="无填充"
              title="切换透明背景（无填充）"
              active={isNoFill}
              onClick={() => updateShape({ fillColor: isNoFill ? "#E0F2FE" : "none" })}
            />
          </div>
          <div className="ed-rb-row">
            <RibbonDropdown
              icon="hrLine"
              title="轮廓线型"
              ariaLabel="轮廓线型"
              value={strokeDash}
              width={86}
              options={[
                { value: "solid", label: "实线" },
                { value: "dashed", label: "虚线" },
                { value: "dotted", label: "点线" },
              ]}
              onChange={(val) => updateShape({ strokeDash: val })}
            />
            <CtxMedBtn
              icon="shading"
              label="阴影"
              title="启用或关闭形状柔和阴影"
              active={shadow}
              onClick={() => updateShape({ shadow: !shadow })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="填充与轮廓">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="形状填充色">
              <ToolIcon name="fillColor" size={14} />
              <input
                type="color"
                aria-label="形状填充色"
                value={fillColor}
                onChange={(e) => updateShape({ fillColor: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="ed-rb-field" title="形状轮廓色">
              <ToolIcon name="strokeColor" size={14} />
              <input
                type="color"
                aria-label="形状轮廓色"
                value={strokeColor}
                onChange={(e) => updateShape({ strokeColor: e.target.value.toUpperCase() })}
              />
            </label>
          </div>
          <div className="ed-rb-row">
            <RibbonDropdown
              icon="strokeWeight"
              title="轮廓粗细"
              ariaLabel="轮廓粗细"
              value={String(strokeWidthPx)}
              width={92}
              options={SHAPE_OUTLINE_WEIGHTS.map((w) => ({
                value: String(w),
                label: w === 0 ? "无轮廓" : `${w} pt`,
              }))}
              onChange={(val) => updateShape({ strokeWidthPx: Number(val) })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="形状文字">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="形状内文字（回车或失焦应用，也可双击形状直接编辑）">
              <span>文字</span>
              <input
                type="text"
                aria-label="形状内文字"
                style={{ width: 112 }}
                value={textDraft}
                placeholder="双击或输入…"
                onChange={(e) => setTextDraft(e.target.value)}
                onBlur={commitTextDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitTextDraft();
                  }
                }}
              />
            </label>
          </div>
          <div className="ed-rb-row">
            <CtxIconBtn
              icon="bold"
              title="形状文字粗体"
              ariaLabel="形状文字粗体"
              size={14}
              active={textBold}
              onClick={() => updateShape({ textBold: !textBold })}
            />
            <RibbonDropdown
              icon="fontUp"
              title="形状文字字号"
              ariaLabel="形状文字字号"
              value={String(textSizePx)}
              width={72}
              options={SHAPE_TEXT_SIZES.map((sz) => ({ value: String(sz), label: `${sz} px` }))}
              onChange={(val) => updateShape({ textSizePx: Number(val) || 12 })}
            />
            <label className="ed-rb-field" title="形状文字颜色">
              <input
                type="color"
                aria-label="形状文字颜色"
                value={textColor}
                onChange={(e) => updateShape({ textColor: e.target.value.toUpperCase() })}
              />
            </label>
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="排列与翻转">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="形状水平对齐">
              <CtxIconBtn icon="alignLeft" title="左对齐" ariaLabel="形状左对齐" size={14} active={align === "left"} onClick={() => updateShape({ align: "left" })} />
              <CtxIconBtn icon="alignCenter" title="居中对齐" ariaLabel="形状居中" size={14} active={align === "center"} onClick={() => updateShape({ align: "center" })} />
              <CtxIconBtn icon="alignRight" title="右对齐" ariaLabel="形状右对齐" size={14} active={align === "right"} onClick={() => updateShape({ align: "right" })} />
            </div>
          </div>
          <div className="ed-rb-row">
            <CtxIconBtn
              icon="rotateLeft"
              title="向左旋转 90°"
              ariaLabel="左转 90°"
              onClick={() => updateShape({ rotation: ((rotation - 90) % 360 + 360) % 360 })}
            />
            <CtxIconBtn
              icon="rotateRight"
              title="向右旋转 90°"
              ariaLabel="右转 90°"
              onClick={() => updateShape({ rotation: (rotation + 90) % 360 })}
            />
            <CtxIconBtn
              icon="flipH"
              title="水平翻转"
              ariaLabel="形状水平翻转"
              active={flipH}
              onClick={() => updateShape({ flipH: !flipH })}
            />
            <CtxIconBtn
              icon="flipV"
              title="垂直翻转"
              ariaLabel="形状垂直翻转"
              active={flipV}
              onClick={() => updateShape({ flipV: !flipV })}
            />
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="尺寸">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <label className="ed-rb-field">
              <span>宽</span>
              <input
                type="number"
                aria-label="形状宽度"
                min={20}
                max={1000}
                style={{ width: 54 }}
                value={Number(sa.width ?? 160)}
                onChange={(e) => updateShape({ width: Math.max(20, Math.min(1000, Number(e.target.value) || 160)) })}
              />
            </label>
            <label className="ed-rb-field">
              <span>高</span>
              <input
                type="number"
                aria-label="形状高度"
                min={20}
                max={1000}
                style={{ width: 54 }}
                value={Number(sa.height ?? 90)}
                onChange={(e) => updateShape({ height: Math.max(20, Math.min(1000, Number(e.target.value) || 90)) })}
              />
            </label>
          </div>
          <div className="ed-rb-row">
            <RibbonDropdown
              icon="wrapText"
              title="形状文字环绕方式"
              ariaLabel="形状文字环绕方式"
              value={String(sa.ooxmlWrap ?? "")}
              width={92}
              options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
              onChange={(val) => applyRibbonObjectWrap(editor, pos, val)}
            />
          </div>
          <div className="ed-rb-row">
            <label className="ed-rb-field" title="精确旋转角度（0–359°）">
              <span>角度</span>
              <input
                type="number"
                aria-label="形状旋转角度"
                min={0}
                max={359}
                step={15}
                style={{ width: 52 }}
                value={rotation}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) updateShape({ rotation: ((Math.round(n) % 360) + 360) % 360 });
                }}
              />
              <span>°</span>
            </label>
            <CtxIconBtn
              icon="resetSize"
              title="重置旋转角度与翻转状态"
              ariaLabel="重置形状变换"
              onClick={() => updateShape({ rotation: 0, flipH: false, flipV: false })}
            />
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

/** 升级后的页眉和页脚动态上下文面板（6 分组：版式模板 / 编辑与导航 / 页码与域 / 样式与位置 / 选项与节 / 关闭）。 */
function HeaderFooterContextualPanel({
  activeHfTarget,
  onChangeHfTarget,
  headerText,
  footerText,
  onChangeHeaderText,
  onChangeFooterText,
  onApplyHeaderFooterTemplate,
  headerFooterTemplates,
  headerAlign,
  footerAlign,
  onChangeHeaderAlign,
  onChangeFooterAlign,
  headerBold,
  footerBold,
  onToggleHeaderBold,
  onToggleFooterBold,
  headerItalic,
  footerItalic,
  onToggleHeaderItalic,
  onToggleFooterItalic,
  headerColorHex,
  footerColorHex,
  onChangeHeaderColorHex,
  onChangeFooterColorHex,
  headerBorderRule,
  footerBorderRule,
  onToggleHeaderBorderRule,
  onToggleFooterBorderRule,
  headerDistanceMm,
  footerDistanceMm,
  onChangeHeaderDistanceMm,
  onChangeFooterDistanceMm,
  pageObjectVariant,
  onChangePageObjectVariant,
  pageObjectScope,
  onChangePageObjectScope,
  titlePage,
  evenAndOddHeaders,
  onToggleTitlePage,
  onToggleEvenAndOddHeaders,
  showHeaderPageNumber: _showHeaderPageNumber,
  showFooterPageNumber,
  onToggleHeaderPageNumber: _onToggleHeaderPageNumber,
  onToggleFooterPageNumber: _onToggleFooterPageNumber,
  pageNumberFormat: _pageNumberFormat,
  onChangePageNumberFormat: _onChangePageNumberFormat,
  pageNumberStart: _pageNumberStart,
  onChangePageNumberStart: _onChangePageNumberStart,
  onCloseHeaderFooter: _onCloseHeaderFooter,
  hfEditor,
  hfSelectionTick: _hfSelectionTick,
}: {
  activeHfTarget?: "header" | "footer";
  onChangeHfTarget?: (target: "header" | "footer") => void;
  hfEditor?: Editor | null;
  hfSelectionTick?: number;
  headerText: string;
  footerText: string;
  onChangeHeaderText?: (v: string) => void;
  onChangeFooterText?: (v: string) => void;
  onApplyHeaderFooterTemplate?: (templateId: string) => void;
  headerFooterTemplates: ReadonlyArray<{ id: string; label: string; shortLabel?: string; hasHeader?: boolean; hasFooter?: boolean; hasRule?: boolean }>;
  headerAlign: "left" | "center" | "right";
  footerAlign: "left" | "center" | "right";
  onChangeHeaderAlign?: (align: "left" | "center" | "right") => void;
  onChangeFooterAlign?: (align: "left" | "center" | "right") => void;
  headerBold: boolean;
  footerBold: boolean;
  onToggleHeaderBold?: () => void;
  onToggleFooterBold?: () => void;
  headerItalic: boolean;
  footerItalic: boolean;
  onToggleHeaderItalic?: () => void;
  onToggleFooterItalic?: () => void;
  headerColorHex: string | null;
  footerColorHex: string | null;
  onChangeHeaderColorHex?: (hex: string | null) => void;
  onChangeFooterColorHex?: (hex: string | null) => void;
  headerBorderRule: boolean;
  footerBorderRule: boolean;
  onToggleHeaderBorderRule?: () => void;
  onToggleFooterBorderRule?: () => void;
  headerDistanceMm: number;
  footerDistanceMm: number;
  onChangeHeaderDistanceMm?: (mm: number) => void;
  onChangeFooterDistanceMm?: (mm: number) => void;
  pageObjectVariant: "default" | "first" | "even";
  onChangePageObjectVariant?: (variant: "default" | "first" | "even") => void;
  pageObjectScope: "section" | "shared";
  onChangePageObjectScope?: (scope: "section" | "shared") => void;
  titlePage: boolean;
  evenAndOddHeaders: boolean;
  onToggleTitlePage?: () => void;
  onToggleEvenAndOddHeaders?: () => void;
  showHeaderPageNumber: boolean;
  showFooterPageNumber: boolean;
  onToggleHeaderPageNumber?: () => void;
  onToggleFooterPageNumber?: () => void;
  pageNumberFormat: string;
  onChangePageNumberFormat?: (fmt: string) => void;
  pageNumberStart: number | null;
  onChangePageNumberStart?: (start: number | null) => void;
  onCloseHeaderFooter?: () => void;
}) {
  const [localTarget, setLocalTarget] = useState<"header" | "footer">(activeHfTarget ?? "header");
  useEffect(() => {
    if (activeHfTarget) setLocalTarget(activeHfTarget);
  }, [activeHfTarget]);

  const target = activeHfTarget ?? localTarget;
  const setTarget = (next: "header" | "footer") => {
    setLocalTarget(next);
    onChangeHfTarget?.(next);
  };

  const isHeader = target === "header";
  const currentText = isHeader ? headerText : footerText;
  const setCurrentText = (val: string) => {
    if (isHeader) onChangeHeaderText?.(val);
    else onChangeFooterText?.(val);
  };
  const appendFieldToActive = (token: string) => {
    if (hfEditor && !hfEditor.isDestroyed) {
      if (token === "{PAGE}") {
        hfEditor.chain().focus().insertContent({ type: "hfField", attrs: { field: "page" } }).run();
      } else if (token === "{NUMPAGES}") {
        hfEditor.chain().focus().insertContent({ type: "hfField", attrs: { field: "totalPages" } }).run();
      } else if (token === "{DATE}") {
        hfEditor.chain().focus().insertContent({ type: "hfField", attrs: { field: "date" } }).run();
      } else {
        hfEditor
          .chain()
          .focus()
          .insertContent([
            { type: "text", text: "第 " },
            { type: "hfField", attrs: { field: "page" } },
            { type: "text", text: " 页 / 共 " },
            { type: "hfField", attrs: { field: "totalPages" } },
            { type: "text", text: " 页" },
          ])
          .run();
      }
      return;
    }
    const next = currentText ? `${currentText} ${token}` : token;
    setCurrentText(next);
  };

  const hasLiveHfEditor = Boolean(hfEditor && !hfEditor.isDestroyed);
  const hfTextStyle = hasLiveHfEditor
    ? (hfEditor!.getAttributes("textStyle") as { fontFamily?: string; fontSize?: string; color?: string })
    : {};
  const hfFontFamily = hfTextStyle.fontFamily ?? "";
  const hfFontSize = hfTextStyle.fontSize ?? "9pt";

  const currentAlign = hasLiveHfEditor
    ? (hfEditor!.isActive({ textAlign: "center" })
      ? "center"
      : hfEditor!.isActive({ textAlign: "right" })
        ? "right"
        : "left")
    : (isHeader ? headerAlign : footerAlign);
  const setCurrentAlign = (align: "left" | "center" | "right") => {
    if (hasLiveHfEditor) {
      hfEditor!.chain().focus().setTextAlign(align).run();
      return;
    }
    if (isHeader) onChangeHeaderAlign?.(align);
    else onChangeFooterAlign?.(align);
  };
  const currentBold = hasLiveHfEditor ? hfEditor!.isActive("bold") : (isHeader ? headerBold : footerBold);
  const toggleCurrentBold = () => {
    if (hasLiveHfEditor) {
      hfEditor!.chain().focus().toggleBold().run();
      return;
    }
    if (isHeader) onToggleHeaderBold?.();
    else onToggleFooterBold?.();
  };
  const currentItalic = hasLiveHfEditor ? hfEditor!.isActive("italic") : (isHeader ? headerItalic : footerItalic);
  const toggleCurrentItalic = () => {
    if (hasLiveHfEditor) {
      hfEditor!.chain().focus().toggleItalic().run();
      return;
    }
    if (isHeader) onToggleHeaderItalic?.();
    else onToggleFooterItalic?.();
  };
  const currentUnderline = hasLiveHfEditor ? hfEditor!.isActive("underline") : false;
  const currentColor = hasLiveHfEditor
    ? (hfTextStyle.color && /^#[0-9a-f]{6}$/i.test(hfTextStyle.color) ? hfTextStyle.color : "#334155")
    : ((isHeader ? headerColorHex : footerColorHex) ?? "#475569");
  const setCurrentColor = (hex: string) => {
    if (hasLiveHfEditor) {
      hfEditor!.chain().focus().setColor(hex).run();
      return;
    }
    if (isHeader) onChangeHeaderColorHex?.(hex);
    else onChangeFooterColorHex?.(hex);
  };
  const currentBorderRule = isHeader ? headerBorderRule : footerBorderRule;
  const toggleCurrentBorderRule = () => (isHeader ? onToggleHeaderBorderRule?.() : onToggleFooterBorderRule?.());

  return (
    <>
      {onApplyHeaderFooterTemplate && headerFooterTemplates.length > 0 && (
        <CtxGroup label="版式模板">
          <div className="ed-hf-template-gallery" role="listbox" aria-label="页眉页脚版式模板">
            {headerFooterTemplates.map((tpl) => {
              const isMatched =
                (tpl.id === "clear" && !headerText && !footerText && !showFooterPageNumber)
                || (tpl.id === "official" && !headerText && footerText === "- {PAGE} -")
                || (tpl.id === "academic" && headerText === "学术论文草稿" && footerText === "第 {PAGE} 页")
                || (tpl.id === "business" && headerText === "内部资料 · 商务报告" && footerText === "第 {PAGE} 页 / 共 {NUMPAGES} 页")
                || (tpl.id === "minimal" && !headerText && footerText === "{PAGE}");
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="option"
                  aria-selected={isMatched}
                  className={`ed-hf-template-card${isMatched ? " is-active" : ""}`}
                  title={tpl.label}
                  aria-label={`套用 ${tpl.label}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onApplyHeaderFooterTemplate(tpl.id)}
                >
                  <span className="ed-hf-template-mini" aria-hidden="true">
                    <i className={`ed-hf-mini-top${tpl.hasHeader ? " is-on" : ""}${tpl.hasRule ? " has-rule" : ""}`} />
                    <i className="ed-hf-mini-body" />
                    <i className={`ed-hf-mini-bot${tpl.hasFooter ? " is-on" : ""}`} />
                  </span>
                  <span className="ed-hf-template-name">{tpl.shortLabel ?? tpl.label.slice(0, 2)}</span>
                </button>
              );
            })}
          </div>
        </CtxGroup>
      )}

      <CtxGroup label="编辑与导航">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="页眉页脚编辑目标">
              <CtxMedBtn
                icon="header"
                label="页眉"
                title="切换到页眉编辑"
                active={isHeader}
                onClick={() => setTarget("header")}
              />
              <CtxMedBtn
                icon="footer"
                label="页脚"
                title="切换到页脚编辑"
                active={!isHeader}
                onClick={() => setTarget("footer")}
              />
            </div>
            <CtxMedBtn
              icon="date"
              label="日期"
              title={`在当前${isHeader ? "页眉" : "页脚"}追加日期域 {DATE}`}
              onClick={() => appendFieldToActive("{DATE}")}
            />
            <CtxIconBtn
              icon="clear"
              title={`清空当前${isHeader ? "页眉" : "页脚"}`}
              ariaLabel={`清空${isHeader ? "页眉" : "页脚"}`}
              onClick={() => {
                if (hasLiveHfEditor) hfEditor!.chain().focus().clearContent().run();
                setCurrentText("");
              }}
            />
          </div>
          {hasLiveHfEditor ? (
            <div className="ed-rb-row">
              <select
                className="ed-hf-rich-select"
                aria-label="页眉页脚选区字体"
                title="为页眉/页脚当前选中文字设置字体"
                value={hfFontFamily}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) hfEditor!.chain().focus().setFontFamily(val).run();
                  else hfEditor!.chain().focus().unsetFontFamily().run();
                }}
              >
                {HF_FONT_OPTIONS.map((opt) => (
                  <option key={opt.value || "default"} value={opt.value}>{opt.label}</option>
                ))}
              </select>
              <select
                className="ed-hf-rich-select ed-hf-rich-select-sm"
                aria-label="页眉页脚选区字号"
                title="为页眉/页脚当前选中文字设置字号"
                value={HF_FONT_SIZE_OPTIONS.includes(hfFontSize as (typeof HF_FONT_SIZE_OPTIONS)[number]) ? hfFontSize : "9pt"}
                onChange={(e) => hfEditor!.chain().focus().setFontSize(e.target.value).run()}
              >
                {HF_FONT_SIZE_OPTIONS.map((sz) => (
                  <option key={sz} value={sz}>{sz}</option>
                ))}
              </select>
              <CtxMedBtn
                icon="columns"
                label="Tab分栏"
                title="在光标处插入制表位分栏（同一行左/右或左/中/右分栏）"
                onClick={() => hfEditor!.chain().focus().insertContent({ type: "hfTab" }).run()}
              />
            </div>
          ) : (
            <div className="ed-rb-row">
              <label className="ed-rb-field" title={isHeader ? "页眉文本" : "页脚文本"}>
                <ToolIcon name={isHeader ? "header" : "footer"} size={14} />
                <input
                  type="text"
                  aria-label={isHeader ? "页眉文本" : "页脚文本"}
                  className="ed-rb-input"
                  style={{ width: 152 }}
                  value={currentText}
                  placeholder={isHeader ? "输入页眉文本…" : "输入页脚文本…"}
                  onChange={(e) => setCurrentText(e.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      </CtxGroup>

      <CtxGroup label="样式与位置">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <div className="ed-rb-seg" role="group" aria-label="页眉页脚对齐">
              <CtxIconBtn icon="alignLeft" title="左对齐" ariaLabel="页眉页脚左对齐" size={14} active={currentAlign === "left"} onClick={() => setCurrentAlign("left")} />
              <CtxIconBtn icon="alignCenter" title="居中对齐" ariaLabel="页眉页脚居中" size={14} active={currentAlign === "center"} onClick={() => setCurrentAlign("center")} />
              <CtxIconBtn icon="alignRight" title="右对齐" ariaLabel="页眉页脚右对齐" size={14} active={currentAlign === "right"} onClick={() => setCurrentAlign("right")} />
            </div>
            <CtxIconBtn icon="bold" title="粗体" ariaLabel="页眉页脚粗体" size={14} active={currentBold} onClick={toggleCurrentBold} />
            <CtxIconBtn icon="italic" title="斜体" ariaLabel="页眉页脚斜体" size={14} active={currentItalic} onClick={toggleCurrentItalic} />
            {hasLiveHfEditor && (
              <CtxIconBtn
                icon="underline"
                title="下划线"
                ariaLabel="页眉页脚下划线"
                size={14}
                active={currentUnderline}
                onClick={() => hfEditor!.chain().focus().toggleUnderline().run()}
              />
            )}
            <input
              type="color"
              className="ed-rb-color-pick-mini"
              title="页眉页脚文字颜色"
              aria-label="页眉页脚文字颜色"
              value={currentColor}
              onChange={(e) => setCurrentColor(e.target.value.toUpperCase())}
            />
            <CtxMedBtn
              icon="hrLine"
              label="分隔线"
              title={isHeader ? "显示或隐藏页眉下分隔线" : "显示或隐藏页脚上分隔线"}
              active={currentBorderRule}
              onClick={toggleCurrentBorderRule}
            />
          </div>
          <div className="ed-rb-row ed-hf-dist-row">
            <label className="ed-rb-field" title="页眉距顶端距离（mm）">
              <span>上距</span>
              <input
                type="number"
                aria-label="页眉距顶端距离"
                className="ed-rb-input ed-rb-input-xs"
                min={5}
                max={40}
                step={0.5}
                style={{ width: 48 }}
                value={headerDistanceMm}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 5 && n <= 40) onChangeHeaderDistanceMm?.(n);
                }}
              />
              <span className="ed-hf-unit">mm</span>
            </label>
            <label className="ed-rb-field" title="页脚距底端距离（mm）">
              <span>下距</span>
              <input
                type="number"
                aria-label="页脚距底端距离"
                className="ed-rb-input ed-rb-input-xs"
                min={5}
                max={40}
                step={0.5}
                style={{ width: 48 }}
                value={footerDistanceMm}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 5 && n <= 40) onChangeFooterDistanceMm?.(n);
                }}
              />
              <span className="ed-hf-unit">mm</span>
            </label>
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="选项与节">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            {onToggleTitlePage && (
              <CtxMedBtn
                icon="firstPage"
                label="首页不同"
                active={titlePage}
                onClick={onToggleTitlePage}
              />
            )}
            {onToggleEvenAndOddHeaders && (
              <CtxMedBtn
                icon="evenPages"
                label="奇偶页"
                title="奇偶页不同"
                active={evenAndOddHeaders}
                onClick={onToggleEvenAndOddHeaders}
              />
            )}
          </div>
          <div className="ed-rb-row">
            {onChangePageObjectVariant && (
              <RibbonDropdown
                icon="pageView"
                title="当前编辑页面变体"
                ariaLabel="页眉页脚变体"
                value={pageObjectVariant}
                width={78}
                options={[
                  { value: "default", label: "默认页" },
                  { value: "first", label: "首页", disabled: !titlePage },
                  { value: "even", label: "偶数页", disabled: !evenAndOddHeaders },
                ]}
                onChange={(val) => onChangePageObjectVariant(val as "default" | "first" | "even")}
              />
            )}
            {onChangePageObjectScope && (
              <RibbonDropdown
                icon="columns"
                title="页眉页脚应用范围"
                ariaLabel="页眉页脚应用范围"
                value={pageObjectScope}
                width={78}
                options={[
                  { value: "shared", label: "整篇" },
                  { value: "section", label: "当前节" },
                ]}
                onChange={(val) => onChangePageObjectScope(val as "section" | "shared")}
              />
            )}
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

/** 独立「页码格式」动态上下文工具栏：紧凑工具坞风格，将位置/奇偶镜像、显示样式、编号起始与独立字形收口至下拉菜单，零冗余平铺。 */
function PageNumberFormatTab({
  rule,
  pageNumberFormat,
  pageNumberStart,
  onUpdateRule,
  onChangeFormat,
  onChangeStart,
  onRemove,
  onClose: _onClose,
}: {
  rule: PageNumberRule;
  pageNumberFormat: string;
  pageNumberStart: number | null;
  onUpdateRule?: (patch: Partial<PageNumberRule>) => void;
  onChangeFormat?: (fmt: string) => void;
  onChangeStart?: (start: number | null) => void;
  onRemove?: () => void;
  onClose?: () => void;
}) {
  const footerPlacements = PAGE_NUMBER_PLACEMENT_OPTIONS.filter((o) => o.group === "footer");
  const headerPlacements = PAGE_NUMBER_PLACEMENT_OPTIONS.filter((o) => o.group === "header");
  const activePlacement = PAGE_NUMBER_PLACEMENT_OPTIONS.find((o) => o.value === rule.placement);
  const activeTemplate =
    PAGE_NUMBER_TEMPLATE_OPTIONS.find((t) => t.value === (rule.template || "{PAGE}"))
    ?? PAGE_NUMBER_TEMPLATE_OPTIONS[0];
  const fontSizeLabel = `${rule.style?.fontSizePt ?? 9}pt${rule.style?.bold ? " · 粗" : ""}${rule.style?.italic ? " · 斜" : ""}`;

  return (
    <>
      <CtxGroup label="位置与样式">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <RibbonMenu
              icon={activePlacement?.group === "header" ? "header" : "footer"}
              label={rule.enabled && activePlacement ? activePlacement.label : "页码位置"}
              title="选择页码所在位置（支持页眉/页脚与奇偶页外侧镜像）"
            >
              <div className="ed-rb-menu-list ed-pgnum-dock-menu">
                <div className="ed-rb-menu-section-title">页脚位置</div>
                {footerPlacements.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`ed-rb-menu-item${rule.enabled && rule.placement === opt.value ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onUpdateRule?.({ enabled: true, placement: opt.value })}
                  >
                    <span>{opt.label}</span>
                    <span className="ed-pgnum-menu-hint">{opt.hint}</span>
                  </button>
                ))}
                <div className="ed-rb-menu-divider" />
                <div className="ed-rb-menu-section-title">页眉位置</div>
                {headerPlacements.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`ed-rb-menu-item${rule.enabled && rule.placement === opt.value ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onUpdateRule?.({ enabled: true, placement: opt.value })}
                  >
                    <span>{opt.label}</span>
                    <span className="ed-pgnum-menu-hint">{opt.hint}</span>
                  </button>
                ))}
              </div>
            </RibbonMenu>
            <RibbonMenu
              icon="pageNumber"
              label={activeTemplate.label}
              title="选择页码显示模板样式"
            >
              <div className="ed-rb-menu-list ed-pgnum-dock-menu">
                <div className="ed-rb-menu-section-title">显示模板</div>
                {PAGE_NUMBER_TEMPLATE_OPTIONS.map((tpl) => (
                  <button
                    key={tpl.value}
                    type="button"
                    className={`ed-rb-menu-item${(rule.template || "{PAGE}") === tpl.value ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      onUpdateRule?.({
                        enabled: true,
                        placement: rule.placement === "none" ? "footer-center" : rule.placement,
                        template: tpl.value,
                      })
                    }
                  >
                    <span>{tpl.label}</span>
                  </button>
                ))}
              </div>
            </RibbonMenu>
          </div>
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="firstPage"
              label="跳过首页"
              title="首页不显示页码（自动跳过封面/扉页）"
              active={Boolean(rule.skipFirstPage)}
              onClick={() => onUpdateRule?.({ skipFirstPage: !rule.skipFirstPage })}
            />
            {onChangeStart && (
              <CtxMedBtn
                icon="pageNumber"
                label="从1起算"
                title="当前节页码从 1 重新起算"
                active={pageNumberStart === 1}
                onClick={() => onChangeStart(1)}
              />
            )}
          </div>
        </div>
      </CtxGroup>

      <CtxGroup label="编号与字形">
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            {onChangeFormat && (
              <RibbonDropdown
                icon="pageNumber"
                title="页码编号格式"
                ariaLabel="页码编号格式"
                value={pageNumberFormat}
                width={86}
                options={PAGE_NUMBER_FORMAT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                onChange={onChangeFormat}
              />
            )}
            {onChangeStart && (
              <label className="ed-rb-field" title="起始页码（留空续前节）">
                <span>起始</span>
                <input
                  type="number"
                  aria-label="独立页码起始页"
                  className="ed-rb-input ed-rb-input-xs"
                  style={{ width: 48 }}
                  min={0}
                  max={4294967295}
                  placeholder="续前"
                  value={pageNumberStart ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    const n = Number(v);
                    if (!v || (Number.isInteger(n) && n >= 0)) {
                      onChangeStart(v ? n : null);
                    }
                  }}
                />
              </label>
            )}
          </div>
          <div className="ed-rb-row">
            <RibbonMenu
              icon="more"
              label={`字形 ${fontSizeLabel}`}
              title="独立设置页码字体、字号、粗斜与颜色（不影响页眉/页脚正文）"
            >
              <div className="ed-note-dock-menu ed-note-settings-menu" onClick={(e) => e.stopPropagation()}>
                <div className="ed-note-dock-sec-title">页码独立字形</div>
                <label className="ed-note-dock-row">
                  <span>字体</span>
                  <select
                    aria-label="页码专属字体"
                    value={rule.style?.fontFamily ?? ""}
                    onChange={(e) => onUpdateRule?.({ style: { fontFamily: e.target.value || null } })}
                  >
                    {PAGE_NUMBER_FONT_OPTIONS.map((f) => (
                      <option key={f.value || "default"} value={f.value}>{f.label}</option>
                    ))}
                  </select>
                </label>
                <label className="ed-note-dock-row">
                  <span>字号</span>
                  <select
                    aria-label="页码专属字号"
                    value={rule.style?.fontSizePt ?? 9}
                    onChange={(e) => onUpdateRule?.({ style: { fontSizePt: Number(e.target.value) || 9 } })}
                  >
                    {PAGE_NUMBER_SIZE_OPTIONS.map((sz) => (
                      <option key={sz} value={sz}>{sz}pt</option>
                    ))}
                  </select>
                </label>
                <div className="ed-note-dock-row">
                  <span>修饰与颜色</span>
                  <div className="ed-note-dock-inline">
                    <CtxIconBtn
                      icon="bold"
                      title="页码加粗"
                      ariaLabel="页码加粗"
                      size={14}
                      active={Boolean(rule.style?.bold)}
                      onClick={() => onUpdateRule?.({ style: { bold: !rule.style?.bold } })}
                    />
                    <CtxIconBtn
                      icon="italic"
                      title="页码斜体"
                      ariaLabel="页码斜体"
                      size={14}
                      active={Boolean(rule.style?.italic)}
                      onClick={() => onUpdateRule?.({ style: { italic: !rule.style?.italic } })}
                    />
                    <input
                      type="color"
                      className="ed-rb-color-pick-mini"
                      title="页码专属颜色"
                      aria-label="页码专属颜色"
                      value={rule.style?.colorHex ?? "#475569"}
                      onChange={(e) => onUpdateRule?.({ style: { colorHex: e.target.value.toUpperCase() } })}
                    />
                  </div>
                </div>
              </div>
            </RibbonMenu>
            <CtxMedBtn
              icon="clear"
              label="移除页码"
              title="关闭独立页码（保留页眉/页脚正文）"
              onClick={() => onRemove?.()}
            />
          </div>
        </div>
      </CtxGroup>
    </>
  );
}

function ReferencesNotesDock({
  onInsertNote,
  onNavigateNote,
  onShowNotesArea,
  noteSettings = DEFAULT_NOTE_SETTINGS,
  onUpdateNoteSettings,
  onConvertNotes,
  noteItems = [],
  onJumpToNoteAnchor,
}: {
  onInsertNote: (kind: "footnote" | "endnote") => void;
  onNavigateNote?: (kind: "footnote" | "endnote", dir: "next" | "prev") => void;
  onShowNotesArea?: () => void;
  noteSettings?: NoteSettings;
  onUpdateNoteSettings?: (next: NoteSettings) => void;
  onConvertNotes?: (action: NoteConvertAction) => void;
  noteItems?: NoteDropdownItem[];
  onJumpToNoteAnchor?: (kind: "footnote" | "endnote", id: string) => void;
}) {
  const [kindFilter, setKindFilter] = useState<"all" | "footnote" | "endnote">("all");
  const [query, setQuery] = useState("");
  const fnCount = noteItems.filter((n) => n.kind === "footnote").length;
  const enCount = noteItems.filter((n) => n.kind === "endnote").length;
  const filteredItems = filterNoteDropdownItems(noteItems, kindFilter, query);

  void onShowNotesArea;
  const patchSettings = (patch: Partial<NoteSettings>) => {
    onUpdateNoteSettings?.({ ...noteSettings, ...patch });
  };

  return (
    <CtxGroup label="脚注与尾注">
      <div className="ed-rb-row">
        <CtxBigBtn
          icon="footnote"
          label="插入脚注"
          title="在光标处插入脚注并跳至页底编辑"
          onClick={() => onInsertNote("footnote")}
        />
        <CtxBigBtn
          icon="endnote"
          label="插入尾注"
          title="在光标处插入尾注并跳至文末编辑"
          onClick={() => onInsertNote("endnote")}
        />
        <div className="ed-rb-stack">
          {onNavigateNote && (
            <RibbonMenu icon="jump" label="下一条" title="在文档中的脚注或尾注之间顺序跳转">
              <div className="ed-rb-menu-list">
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onNavigateNote("footnote", "next")}
                >
                  下一条脚注
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onNavigateNote("footnote", "prev")}
                >
                  上一条脚注
                </button>
                <div className="ed-rb-menu-divider" />
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onNavigateNote("endnote", "next")}
                >
                  下一条尾注
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onNavigateNote("endnote", "prev")}
                >
                  上一条尾注
                </button>
              </div>
            </RibbonMenu>
          )}
          {onUpdateNoteSettings && (
            <RibbonMenu icon="more" label="样式与线" title="设置脚注/尾注位置、分隔线、间距与编号格式">
                <div className="ed-note-dock-menu ed-note-settings-menu" onClick={(e) => e.stopPropagation()}>
                  <div className="ed-note-dock-sec-title">位置与分隔线</div>
                  <label className="ed-note-dock-row">
                    <span>脚注位置</span>
                    <select
                      aria-label="脚注位置"
                      value={noteSettings.footnotePosition}
                      onChange={(e) => patchSettings({ footnotePosition: e.target.value as FootnotePosition })}
                    >
                      <option value="pageBottom">页面底端</option>
                      <option value="beneathText">文字下方</option>
                    </select>
                  </label>
                  <label className="ed-note-dock-row">
                    <span>尾注位置</span>
                    <select
                      aria-label="尾注位置"
                      value={noteSettings.endnotePosition}
                      onChange={(e) => patchSettings({ endnotePosition: e.target.value as EndnotePosition })}
                    >
                      <option value="documentEnd">文档结尾（内容末尾）</option>
                      <option value="pageBottom">末页底端</option>
                      <option value="sectionEnd">节的结尾</option>
                    </select>
                  </label>
                  <label className="ed-note-dock-row">
                    <span>与正文间距</span>
                    <select
                      aria-label="与正文间距"
                      value={noteSettings.spacingPreset}
                      onChange={(e) => patchSettings({ spacingPreset: e.target.value as NoteSpacingPreset })}
                    >
                      <option value="compact">紧凑</option>
                      <option value="normal">标准</option>
                      <option value="relaxed">宽松</option>
                    </select>
                  </label>
                  <div className="ed-note-dock-checks">
                    <label className="ed-note-dock-check">
                      <input
                        type="checkbox"
                        checked={noteSettings.showFootnoteSeparator}
                        onChange={(e) => patchSettings({ showFootnoteSeparator: e.target.checked })}
                      />
                      <span>显示脚注分隔线</span>
                    </label>
                    <label className="ed-note-dock-check">
                      <input
                        type="checkbox"
                        checked={noteSettings.showEndnoteSeparator}
                        onChange={(e) => patchSettings({ showEndnoteSeparator: e.target.checked })}
                      />
                      <span>显示尾注分隔线</span>
                    </label>
                  </div>

                  <div className="ed-rb-menu-divider" />
                  <div className="ed-note-dock-sec-title">编号格式</div>
                  <div className="ed-note-dock-row">
                    <span>脚注</span>
                    <div className="ed-note-dock-inline">
                      <select
                        aria-label="脚注编号格式"
                        value={noteSettings.footnoteFormat}
                        onChange={(e) => patchSettings({ footnoteFormat: e.target.value as NoteNumberFormat })}
                      >
                        {NOTE_NUMBER_FORMAT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        aria-label="脚注起始编号"
                        title="脚注起始编号"
                        value={noteSettings.footnoteStartAt}
                        onChange={(e) => {
                          const v = Number.parseInt(e.target.value, 10);
                          patchSettings({ footnoteStartAt: Number.isFinite(v) && v >= 1 ? v : 1 });
                        }}
                      />
                    </div>
                  </div>
                  <div className="ed-note-dock-row">
                    <span>尾注</span>
                    <div className="ed-note-dock-inline">
                      <select
                        aria-label="尾注编号格式"
                        value={noteSettings.endnoteFormat}
                        onChange={(e) => patchSettings({ endnoteFormat: e.target.value as NoteNumberFormat })}
                      >
                        {NOTE_NUMBER_FORMAT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        aria-label="尾注起始编号"
                        title="尾注起始编号"
                        value={noteSettings.endnoteStartAt}
                        onChange={(e) => {
                          const v = Number.parseInt(e.target.value, 10);
                          patchSettings({ endnoteStartAt: Number.isFinite(v) && v >= 1 ? v : 1 });
                        }}
                      />
                    </div>
                  </div>
                </div>
              </RibbonMenu>
            )}
        </div>
        <div className="ed-rb-stack">
          <RibbonMenu
            icon="field"
            label={noteItems.length > 0 ? `全部注释(${noteItems.length})` : "全部注释"}
            title="按条件筛选文档中的脚注与尾注，点击跳转到正文引用位置"
          >
            <div className="ed-note-dock-menu ed-note-list-menu" onClick={(e) => e.stopPropagation()}>
              <div className="ed-note-filter-tabs" role="tablist" aria-label="注释类型筛选">
                <button
                  type="button"
                  className={`ed-note-filter-tab${kindFilter === "all" ? " is-active" : ""}`}
                  onClick={() => setKindFilter("all")}
                >
                  全部 ({noteItems.length})
                </button>
                <button
                  type="button"
                  className={`ed-note-filter-tab${kindFilter === "footnote" ? " is-active" : ""}`}
                  onClick={() => setKindFilter("footnote")}
                >
                  脚注 ({fnCount})
                </button>
                <button
                  type="button"
                  className={`ed-note-filter-tab${kindFilter === "endnote" ? " is-active" : ""}`}
                  onClick={() => setKindFilter("endnote")}
                >
                  尾注 ({enCount})
                </button>
              </div>
              <input
                type="text"
                className="ed-note-filter-input"
                aria-label="筛选注释内容"
                placeholder="输入编号或关键词筛选…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="ed-note-dropdown-list">
                {filteredItems.length === 0 ? (
                  <div className="ed-note-dropdown-empty">
                    {noteItems.length === 0 ? "当前文档暂无脚注或尾注" : "无匹配注释"}
                  </div>
                ) : (
                  filteredItems.map((item) => (
                    <button
                      key={`${item.kind}-${item.id}`}
                      type="button"
                      className="ed-note-dropdown-item"
                      title="点击跳转到正文中的引用位置"
                      onClick={() => onJumpToNoteAnchor?.(item.kind, item.id)}
                    >
                      <span className={`ed-note-dropdown-badge is-${item.kind}`}>
                        {item.kind === "footnote" ? "脚" : "尾"} {item.label}
                      </span>
                      <span className="ed-note-dropdown-text">{item.text || "(空内容)"}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </RibbonMenu>
          {onConvertNotes && (
            <RibbonMenu icon="resetSize" label="转换" title="脚注与尾注批量互转">
              <div className="ed-rb-menu-list">
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  disabled={fnCount === 0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onConvertNotes("footnotesToEndnotes")}
                >
                  脚注全部转为尾注 ({fnCount})
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  disabled={enCount === 0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onConvertNotes("endnotesToFootnotes")}
                >
                  尾注全部转为脚注 ({enCount})
                </button>
                <div className="ed-rb-menu-divider" />
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  disabled={fnCount === 0 && enCount === 0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onConvertNotes("swapAll")}
                >
                  脚注与尾注互换
                </button>
              </div>
            </RibbonMenu>
          )}
        </div>
      </div>
    </CtxGroup>
  );
}

function ReferencesCaptionDock({
  editor,
  onInsertCaption,
  onInsertListOfFigures,
  onInsertLink,
}: {
  editor: Editor;
  onInsertCaption: (kind: CaptionKind, includeChapter?: boolean) => void;
  onInsertListOfFigures: () => void;
  onInsertLink: () => void;
}) {
  const [includeChapter, setIncludeChapter] = useState(false);
  const [xrefFilter, setXrefFilter] = useState<"all" | "figure" | "table" | "equation">("all");
  const [xrefMode, setXrefMode] = useState<"labelOnly" | "full">("labelOnly");

  const captions = scanDocumentCaptions(editor);
  const filteredCaptions = captions.filter((c) => {
    if (xrefFilter === "all") return true;
    if (xrefFilter === "figure") return c.kind === "figure" || c.kind === "figureEn";
    if (xrefFilter === "table") return c.kind === "table" || c.kind === "tableEn";
    return c.kind === "equation";
  });

  return (
    <CtxGroup label="题注与交叉引用">
      <div className="ed-rb-row">
        <CtxBigBtn
          icon="caption"
          label="图题注"
          title="在选中图片/图表下方插入自动编号图题注"
          onClick={() => onInsertCaption("figure", includeChapter)}
        />
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <CtxMedBtn
              icon="table"
              label="表题注"
              title="在所在表格上方插入自动编号表题注"
              onClick={() => onInsertCaption("table", includeChapter)}
            />
            <RibbonMenu icon="more" label="更多题注" title="公式/英文题注与章节编号设置">
              <div className="ed-rb-menu-list ed-pgnum-dock-menu">
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertCaption("equation", includeChapter)}
                >
                  <span>公式题注 (公式 N)</span>
                  <span className="ed-pgnum-menu-hint">公式下方</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertCaption("figureEn", includeChapter)}
                >
                  <span>Figure N</span>
                  <span className="ed-pgnum-menu-hint">英文图题注</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertCaption("tableEn", includeChapter)}
                >
                  <span>Table N</span>
                  <span className="ed-pgnum-menu-hint">英文表题注</span>
                </button>
                <div className="ed-rb-menu-divider" />
                <label
                  className="ed-note-dock-check"
                  style={{ padding: "4px 8px" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={includeChapter}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setIncludeChapter(next);
                      renumberCaptions(editor, next);
                    }}
                  />
                  <span>包含章号（图 1-1）</span>
                </label>
              </div>
            </RibbonMenu>
            <CtxMedBtn
              icon="resetSize"
              label="更新编号"
              title="按文档先后顺序一键重排全部题注编号"
              onClick={() => renumberCaptions(editor, includeChapter)}
            />
          </div>
          <div className="ed-rb-row">
            <RibbonMenu
              icon="jump"
              label={captions.length > 0 ? `交叉引用(${captions.length})` : "交叉引用"}
              title="在光标处插入指向指定题注的可跳转引用（如 图 1）"
            >
              <div className="ed-note-dock-menu ed-note-list-menu" onClick={(e) => e.stopPropagation()}>
                <div className="ed-note-filter-tabs" role="tablist" aria-label="题注引用筛选">
                  {(
                    [
                      ["all", "全部"],
                      ["figure", "图"],
                      ["table", "表"],
                      ["equation", "公式"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ed-note-filter-tab${xrefFilter === val ? " is-active" : ""}`}
                      onClick={() => setXrefFilter(val)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <label className="ed-note-dock-row">
                  <span>引用内容</span>
                  <select
                    aria-label="交叉引用格式"
                    value={xrefMode}
                    onChange={(e) => setXrefMode(e.target.value as "labelOnly" | "full")}
                  >
                    <option value="labelOnly">仅标签和编号（如 图 1）</option>
                    <option value="full">整项题注</option>
                  </select>
                </label>
                <div className="ed-note-dropdown-list">
                  {filteredCaptions.length === 0 ? (
                    <div className="ed-note-dropdown-empty">
                      {captions.length === 0 ? "当前文档暂无题注，请先插入图/表题注" : "该分类下暂无题注"}
                    </div>
                  ) : (
                    filteredCaptions.map((c) => (
                      <button
                        key={`${c.pos}-${c.refKey}`}
                        type="button"
                        className="ed-note-dropdown-item"
                        title={`插入指向「${c.fullText}」的交叉引用`}
                        onClick={() => insertCaptionCrossRef(editor, c, xrefMode)}
                      >
                        <span className="ed-note-dropdown-badge is-footnote">{c.refKey}</span>
                        <span className="ed-note-dropdown-text">{c.description || c.fullText}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </RibbonMenu>
            <CtxMedBtn icon="toc" label="图表目录" title="扫描文档内图/表题注并生成目录" onClick={onInsertListOfFigures} />
            <CtxMedBtn icon="link" label="超链接" title="插入超链接" onClick={onInsertLink} />
          </div>
        </div>
      </div>
    </CtxGroup>
  );
}

export interface RibbonContextualPanelsProps {
  activeRibbon: string;
  editor: Editor;
  context: RibbonContextState;
  onInsertToc: () => void;
  onInsertCaption: (kind: CaptionKind, includeChapter?: boolean) => void;
  onInsertNote: (kind: "footnote" | "endnote") => void;
  onNavigateNote?: (kind: "footnote" | "endnote", dir: "next" | "prev") => void;
  onShowNotesArea?: () => void;
  noteSettings?: NoteSettings;
  onUpdateNoteSettings?: (next: NoteSettings) => void;
  onConvertNotes?: (action: NoteConvertAction) => void;
  noteItems?: NoteDropdownItem[];
  onJumpToNoteAnchor?: (kind: "footnote" | "endnote", id: string) => void;
  onInsertLink: () => void;
  onReplaceImage: () => void;
  onEditFnPlot: (pos: number, spec: FunctionPlotSpec) => void;
  onUpdateFnPlot?: (pos: number, spec: FunctionPlotSpec) => void | Promise<void>;
  onEditVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void;
  onUpdateVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void | Promise<void>;
  onEditChartData?: (pos: number) => void;
  onApplyTablePreset: (preset: "grid" | "three-line" | "none") => void;
  onCloseHeaderFooter?: () => void;
  activeHfTarget?: "header" | "footer";
  onChangeHfTarget?: (target: "header" | "footer") => void;
  headerText?: string;
  footerText?: string;
  onChangeHeaderText?: (v: string) => void;
  onChangeFooterText?: (v: string) => void;
  onApplyHeaderFooterTemplate?: (templateId: string) => void;
  headerFooterTemplates?: ReadonlyArray<{ id: string; label: string; shortLabel?: string; hasHeader?: boolean; hasFooter?: boolean; hasRule?: boolean }>;
  headerAlign?: "left" | "center" | "right";
  footerAlign?: "left" | "center" | "right";
  onChangeHeaderAlign?: (align: "left" | "center" | "right") => void;
  onChangeFooterAlign?: (align: "left" | "center" | "right") => void;
  headerBold?: boolean;
  footerBold?: boolean;
  onToggleHeaderBold?: () => void;
  onToggleFooterBold?: () => void;
  headerItalic?: boolean;
  footerItalic?: boolean;
  onToggleHeaderItalic?: () => void;
  onToggleFooterItalic?: () => void;
  headerColorHex?: string | null;
  footerColorHex?: string | null;
  onChangeHeaderColorHex?: (hex: string | null) => void;
  onChangeFooterColorHex?: (hex: string | null) => void;
  headerBorderRule?: boolean;
  footerBorderRule?: boolean;
  onToggleHeaderBorderRule?: () => void;
  onToggleFooterBorderRule?: () => void;
  headerDistanceMm?: number;
  footerDistanceMm?: number;
  onChangeHeaderDistanceMm?: (mm: number) => void;
  onChangeFooterDistanceMm?: (mm: number) => void;
  pageObjectVariant?: "default" | "first" | "even";
  onChangePageObjectVariant?: (variant: "default" | "first" | "even") => void;
  pageObjectScope?: "section" | "shared";
  onChangePageObjectScope?: (scope: "section" | "shared") => void;
  titlePage?: boolean;
  evenAndOddHeaders?: boolean;
  onToggleTitlePage?: () => void;
  onToggleEvenAndOddHeaders?: () => void;
  showHeaderPageNumber?: boolean;
  showFooterPageNumber?: boolean;
  onToggleHeaderPageNumber?: () => void;
  onToggleFooterPageNumber?: () => void;
  pageNumberFormat?: string;
  onChangePageNumberFormat?: (fmt: string) => void;
  pageNumberStart?: number | null;
  onChangePageNumberStart?: (start: number | null) => void;
  hfEditor?: Editor | null;
  hfSelectionTick?: number;
  pageNumberRule?: PageNumberRule;
  onUpdatePageNumberRule?: (patch: Partial<PageNumberRule>) => void;
  onRemovePageNumberRule?: () => void;
  onClosePageNumberFormat?: () => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-397
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RibbonContextualPanelsProps | out=RibbonContextualPanelsSurface | does_not=own_db_truth
 */
export function RibbonContextualPanels({
  activeRibbon,
  editor,
  context,
  onInsertToc,
  onInsertCaption,
  onInsertNote,
  onNavigateNote,
  onShowNotesArea,
  noteSettings,
  onUpdateNoteSettings,
  onConvertNotes,
  noteItems,
  onJumpToNoteAnchor,
  onInsertLink,
  onReplaceImage,
  onEditFnPlot,
  onUpdateFnPlot,
  onEditVisualDiagram,
  onUpdateVisualDiagram,
  onEditChartData,
  onApplyTablePreset,
  onCloseHeaderFooter: _onCloseHeaderFooter,
  activeHfTarget,
  onChangeHfTarget,
  headerText = "",
  footerText = "",
  onChangeHeaderText,
  onChangeFooterText,
  onApplyHeaderFooterTemplate,
  headerFooterTemplates = [],
  headerAlign = "left",
  footerAlign = "center",
  onChangeHeaderAlign,
  onChangeFooterAlign,
  headerBold = false,
  footerBold = false,
  onToggleHeaderBold,
  onToggleFooterBold,
  headerItalic = false,
  footerItalic = false,
  onToggleHeaderItalic,
  onToggleFooterItalic,
  headerColorHex = null,
  footerColorHex = null,
  onChangeHeaderColorHex,
  onChangeFooterColorHex,
  headerBorderRule = false,
  footerBorderRule = false,
  onToggleHeaderBorderRule,
  onToggleFooterBorderRule,
  headerDistanceMm = 12.7,
  footerDistanceMm = 12.7,
  onChangeHeaderDistanceMm,
  onChangeFooterDistanceMm,
  pageObjectVariant = "default",
  onChangePageObjectVariant,
  pageObjectScope = "shared",
  onChangePageObjectScope,
  titlePage = false,
  evenAndOddHeaders = false,
  onToggleTitlePage,
  onToggleEvenAndOddHeaders,
  showHeaderPageNumber = false,
  showFooterPageNumber = false,
  onToggleHeaderPageNumber,
  onToggleFooterPageNumber,
  pageNumberFormat = "decimal",
  onChangePageNumberFormat,
  pageNumberStart = null,
  onChangePageNumberStart,
  hfEditor = null,
  hfSelectionTick = 0,
  pageNumberRule,
  onUpdatePageNumberRule,
  onRemovePageNumberRule,
  onClosePageNumberFormat,
}: RibbonContextualPanelsProps) {
  // 1. 常驻第 4 标签：引用 (references)
  if (activeRibbon === "references") {
    const insertListOfFigures = () => {
      const captions = scanDocumentCaptions(editor);
      const content = [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "图表目录" }] },
        ...(captions.length > 0
          ? captions.map((c) => ({
              type: "paragraph",
              content: [{ type: "text", text: c.fullText }],
            }))
          : [{ type: "paragraph", content: [{ type: "text", text: "（文档中暂未检测到「图 N：」或「表 N：」题注）" }] }]),
      ];
      editor.chain().focus().insertContent(content).run();
    };
    const insertCitation = () => {
      editor.chain().focus().insertContent(" [作者, 2026]").run();
    };
    const insertBibliography = () => {
      editor.chain().focus().insertContent([
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "参考文献" }] },
        { type: "paragraph", content: [{ type: "text", text: "[1] 作者. 文献标题[J]. 期刊名称, 2026." }] },
      ]).run();
    };
    return (
      <>
        <CtxGroup label="目录">
          <div className="ed-rb-row">
            <CtxBigBtn icon="toc" label="插入目录" title="插入目录" onClick={onInsertToc} />
            <CtxBigBtn icon="resetSize" label="更新目录" title="按最新标题结构重新生成目录" onClick={onInsertToc} />
          </div>
        </CtxGroup>
        <ReferencesNotesDock
          onInsertNote={onInsertNote}
          onNavigateNote={onNavigateNote}
          onShowNotesArea={onShowNotesArea}
          noteSettings={noteSettings}
          onUpdateNoteSettings={onUpdateNoteSettings}
          onConvertNotes={onConvertNotes}
          noteItems={noteItems}
          onJumpToNoteAnchor={onJumpToNoteAnchor}
        />
        <ReferencesCaptionDock
          editor={editor}
          onInsertCaption={onInsertCaption}
          onInsertListOfFigures={insertListOfFigures}
          onInsertLink={onInsertLink}
        />
        <CtxGroup label="引文与书目">
          <div className="ed-rb-row">
            <CtxBigBtn icon="citation" label="插入引文" title="插入学术引文标记" onClick={insertCitation} />
            <CtxBigBtn icon="bibliography" label="插入书目" title="插入参考文献书目区块" onClick={insertBibliography} />
          </div>
        </CtxGroup>
      </>
    );
  }

  // 2. 动态上下文：表格工具 (table)
  if (activeRibbon === "table" && context.inTable) {
    return (
      <TableContextualPanel
        editor={editor}
        onApplyTablePreset={onApplyTablePreset}
        onInsertCaption={onInsertCaption}
      />
    );
  }

  // 4. 动态上下文：图片格式 (pictureFormat — 仅普通图片，函数图像由独立 functionPlot 面板承接)
  if (activeRibbon === "pictureFormat" && context.imagePos !== null) {
    const imgPos = context.imagePos;
    const imgNode = editor.state.doc.nodeAt(imgPos);
    if (!imgNode || imgNode.type.name !== "image") return null;
    const attrs = imgNode.attrs;
    const updateImg = (patch: Record<string, unknown>) => {
      const fresh = editor.state.doc.nodeAt(imgPos);
      if (!fresh || fresh.type.name !== "image") return;
      const tr = editor.state.tr.setNodeMarkup(imgPos, undefined, { ...fresh.attrs, ...patch });
      try {
        tr.setSelection(NodeSelection.create(tr.doc, imgPos));
      } catch {
        // ignore selection fallback
      }
      editor.view.dispatch(tr);
    };
    const setImageAlign = (align: "left" | "center" | "right") => {
      const $pos = editor.state.doc.resolve(imgPos);
      const paraPos = $pos.depth > 0 ? $pos.before($pos.depth) : null;
      if (paraPos === null) return;
      const para = editor.state.doc.nodeAt(paraPos);
      if (!para || para.type.name !== "paragraph") return;
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(paraPos, undefined, {
          ...para.attrs,
          textAlign: align === "left" ? null : align,
        }),
      );
    };
    const applyAspectCrop = (targetRatio: number) => {
      const domNode = editor.view.nodeDOM(imgPos) as HTMLElement | null;
      const imgEl = domNode?.querySelector("img");
      const natW = imgEl?.naturalWidth || imgEl?.clientWidth || 400;
      const natH = imgEl?.naturalHeight || imgEl?.clientHeight || 300;
      const curRatio = natW / Math.max(1, natH);
      if (Math.abs(curRatio - targetRatio) < 0.02) {
        updateImg({ cropTop: 0, cropRight: 0, cropBottom: 0, cropLeft: 0 });
        return;
      }
      if (curRatio > targetRatio) {
        // 太宽 → 裁左右
        const keepW = targetRatio / curRatio;
        const side = clampImageCropPercent(((1 - keepW) / 2) * 100);
        updateImg({ cropTop: 0, cropBottom: 0, cropLeft: side, cropRight: side });
      } else {
        // 太高 → 裁上下
        const keepH = curRatio / targetRatio;
        const vert = clampImageCropPercent(((1 - keepH) / 2) * 100);
        updateImg({ cropTop: vert, cropBottom: vert, cropLeft: 0, cropRight: 0 });
      }
    };

    const currentWrap = String(attrs.ooxmlWrap ?? "");
    const currentWidth = attrs.width ? String(attrs.width) : "";
    const currentHeight = attrs.height ? String(attrs.height) : "";
    const stylePreset = (attrs.stylePreset as ImageStylePreset) || "none";
    const borderColor = String(attrs.borderColor ?? "");
    const borderWidth = Number(attrs.borderWidth ?? 0);
    const borderStyle = (attrs.borderStyle as ImageBorderStyle) || "solid";
    const borderRadius = Number(attrs.borderRadius ?? 0);
    const shadow = (attrs.shadow as ImageShadowPreset) || "none";
    const opacity = Number(attrs.opacity ?? 100);
    const filterPreset = String(attrs.filterPreset ?? "none");
    const brightness = Number(attrs.brightness ?? 100);
    const contrast = Number(attrs.contrast ?? 100);
    const lockAspect = attrs.lockAspect !== false;
    const currentAlt = String(attrs.alt ?? "");

    const $imgResolved = editor.state.doc.resolve(imgPos);
    const parentPara = $imgResolved.depth > 0 ? editor.state.doc.nodeAt($imgResolved.before($imgResolved.depth)) : null;
    const imgAlign = String(parentPara?.attrs?.textAlign ?? "left");

    const BORDER_SWATCHES = [
      { label: "无边框", hex: "" },
      { label: "极简灰", hex: "#CBD5E1" },
      { label: "商务蓝", hex: "#156082" },
      { label: "深炭黑", hex: "#1E293B" },
      { label: "主题赤", hex: "#C2410C" },
      { label: "森林绿", hex: "#15803D" },
      { label: "琥珀橙", hex: "#D97706" },
    ] as const;

    return (
      <>
        <CtxGroup label="调整">
          <div className="ed-rb-row">
            <CtxBigBtn icon="replaceImage" label="替换图片" title="替换当前图片" onClick={onReplaceImage} />
            <RibbonMenu icon="theme" label="色彩滤镜" title="调整图片滤镜、亮度、对比度与透明度" big>
              <div className="ed-rb-menu-list ed-img-filter-menu">
                <div className="ed-rb-menu-section-title">一键滤镜</div>
                {IMAGE_FILTER_PRESETS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`ed-rb-menu-item${filterPreset === f.id ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => updateImg({ filterPreset: f.id })}
                  >
                    <span>{filterPreset === f.id ? "✓ " : "　 "}{f.label}</span>
                  </button>
                ))}
                <div className="ed-rb-menu-sep" />
                <label className="ed-img-slider-row">
                  <span>亮度 {brightness}%</span>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    step={5}
                    value={brightness}
                    onChange={(e) => updateImg({ brightness: Number(e.target.value) })}
                  />
                </label>
                <label className="ed-img-slider-row">
                  <span>对比度 {contrast}%</span>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    step={5}
                    value={contrast}
                    onChange={(e) => updateImg({ contrast: Number(e.target.value) })}
                  />
                </label>
                <label className="ed-img-slider-row">
                  <span>不透明度 {opacity}%</span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={opacity}
                    onChange={(e) => updateImg({ opacity: Number(e.target.value) })}
                  />
                </label>
              </div>
            </RibbonMenu>
            <CtxBigBtn
              icon="resetSize"
              label="重置图片"
              title="重置图片大小、裁剪、旋转、样式与滤镜"
              onClick={() =>
                updateImg({
                  width: null,
                  height: null,
                  cropTop: 0,
                  cropRight: 0,
                  cropBottom: 0,
                  cropLeft: 0,
                  rotation: 0,
                  flipH: false,
                  flipV: false,
                  stylePreset: "none",
                  borderColor: "",
                  borderWidth: 0,
                  borderStyle: "solid",
                  borderRadius: 0,
                  shadow: "none",
                  opacity: 100,
                  filterPreset: "none",
                  brightness: 100,
                  contrast: 100,
                })
              }
            />
          </div>
        </CtxGroup>

        <CtxGroup label="图片样式">
          <div className="ed-img-style-gallery" role="listbox" aria-label="图片样式库">
            {IMAGE_STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={stylePreset === preset.id}
                className={`ed-img-style-card${stylePreset === preset.id ? " is-active" : ""}`}
                title={`套用「${preset.label}」图片样式`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  updateImg({
                    stylePreset: preset.id,
                    borderColor: preset.borderColor,
                    borderWidth: preset.borderWidth,
                    borderStyle: preset.borderStyle,
                    borderRadius: preset.borderRadius,
                    shadow: preset.shadow,
                  })
                }
              >
                <span className={`ed-img-style-thumb is-${preset.id}`} aria-hidden="true" />
                <span className="ed-img-style-name">{preset.label}</span>
              </button>
            ))}
          </div>
        </CtxGroup>

        <CtxGroup label="边框与效果">
          <div className="ed-rb-row">
            <RibbonMenu icon="border" label="图片边框" title="设置图片边框颜色、线宽与线型" big>
              <div className="ed-rb-menu-list ed-img-border-menu">
                <div className="ed-rb-menu-section-title">边框颜色</div>
                <div className="ed-img-swatch-row">
                  {BORDER_SWATCHES.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className={`ed-img-swatch-btn${borderColor === s.hex ? " is-active" : ""}`}
                      title={s.label}
                      style={{ background: s.hex || "#ffffff" }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        updateImg({
                          borderColor: s.hex,
                          borderWidth: s.hex ? Math.max(1, borderWidth || 1) : 0,
                        })
                      }
                    >
                      {!s.hex ? "×" : ""}
                    </button>
                  ))}
                  <input
                    type="color"
                    className="ed-rb-color-pick-mini"
                    title="自定义边框颜色"
                    value={borderColor || "#156082"}
                    onChange={(e) =>
                      updateImg({
                        borderColor: e.target.value,
                        borderWidth: Math.max(1, borderWidth || 1),
                      })
                    }
                  />
                </div>
                <div className="ed-rb-menu-sep" />
                <div className="ed-rb-menu-section-title">边框粗细</div>
                <div className="ed-img-chip-row">
                  {[0, 1, 2, 3, 5].map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={borderWidth === w ? "is-active" : ""}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        updateImg({
                          borderWidth: w,
                          borderColor: w > 0 ? borderColor || "#CBD5E1" : "",
                        })
                      }
                    >
                      {w === 0 ? "无" : `${w}px`}
                    </button>
                  ))}
                </div>
                <div className="ed-rb-menu-sep" />
                <div className="ed-rb-menu-section-title">边框线型</div>
                <div className="ed-img-chip-row">
                  {(
                    [
                      { id: "solid", label: "实线" },
                      { id: "dashed", label: "虚线" },
                      { id: "dotted", label: "点线" },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={borderStyle === st.id ? "is-active" : ""}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => updateImg({ borderStyle: st.id })}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </RibbonMenu>
            <RibbonMenu icon="shading" label="图片效果" title="设置图片阴影、圆角与透明度" big>
              <div className="ed-rb-menu-list ed-img-effect-menu">
                <div className="ed-rb-menu-section-title">阴影效果</div>
                {(
                  [
                    { id: "none", label: "无阴影" },
                    { id: "soft", label: "柔和投影" },
                    { id: "elevated", label: "立体悬浮" },
                    { id: "frame", label: "相框阴影" },
                  ] as const
                ).map((sh) => (
                  <button
                    key={sh.id}
                    type="button"
                    className={`ed-rb-menu-item${shadow === sh.id ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => updateImg({ shadow: sh.id })}
                  >
                    <span>{shadow === sh.id ? "✓ " : "　 "}{sh.label}</span>
                  </button>
                ))}
                <div className="ed-rb-menu-sep" />
                <div className="ed-rb-menu-section-title">圆角大小</div>
                <div className="ed-img-chip-row">
                  {[
                    { r: 0, label: "直角" },
                    { r: 6, label: "微圆" },
                    { r: 12, label: "圆角" },
                    { r: 20, label: "大圆" },
                    { r: 50, label: "圆形" },
                  ].map((item) => (
                    <button
                      key={item.r}
                      type="button"
                      className={borderRadius === item.r ? "is-active" : ""}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        updateImg({
                          borderRadius: item.r,
                          stylePreset: item.r >= 50 ? "circle" : stylePreset === "circle" ? "none" : stylePreset,
                        })
                      }
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </RibbonMenu>
          </div>
        </CtxGroup>

        <CtxGroup label="排列与变换">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <div className="ed-rb-seg" role="group" aria-label="图片对齐">
                <CtxIconBtn icon="alignLeft" title="左对齐" ariaLabel="图片左对齐" size={14} active={imgAlign !== "center" && imgAlign !== "right"} onClick={() => setImageAlign("left")} />
                <CtxIconBtn icon="alignCenter" title="居中" ariaLabel="图片居中" size={14} active={imgAlign === "center"} onClick={() => setImageAlign("center")} />
                <CtxIconBtn icon="alignRight" title="右对齐" ariaLabel="图片右对齐" size={14} active={imgAlign === "right"} onClick={() => setImageAlign("right")} />
              </div>
              <RibbonDropdown
                icon="wrapText"
                title="环绕文字"
                ariaLabel="图片环绕文字"
                value={currentWrap}
                width={102}
                options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                onChange={(val) => applyRibbonObjectWrap(editor, context.imagePos!, val)}
              />
            </div>
            <div className="ed-rb-row">
              <CtxIconBtn
                icon="rotateLeft"
                title="向左旋转 90°"
                ariaLabel="左转90°"
                onClick={() => updateImg({ rotation: ((Number(attrs.rotation ?? 0) - 90) % 360 + 360) % 360 })}
              />
              <CtxIconBtn
                icon="rotateRight"
                title="向右旋转 90°"
                ariaLabel="右转90°"
                onClick={() => updateImg({ rotation: (Number(attrs.rotation ?? 0) + 90) % 360 })}
              />
              <CtxIconBtn
                icon="flipH"
                title="水平翻转"
                active={Boolean(attrs.flipH)}
                onClick={() => updateImg({ flipH: !attrs.flipH })}
              />
              <CtxIconBtn
                icon="flipV"
                title="垂直翻转"
                active={Boolean(attrs.flipV)}
                onClick={() => updateImg({ flipV: !attrs.flipV })}
              />
            </div>
          </div>
        </CtxGroup>

        <CtxGroup label="裁剪">
          <div className="ed-rb-row">
            <CtxBigBtn
              icon="crop"
              label="自由裁剪"
              title="在画布上进入自由拖拽裁剪模式（拖动黑角框，Enter 完成）"
              onClick={() => {
                window.dispatchEvent(new CustomEvent(IMAGE_CROP_MODE_EVENT, { detail: { pos: imgPos } }));
              }}
            />
            <RibbonMenu icon="columns" label="比例裁剪" title="按标准纵横比或统一边距快速裁剪" big>
              <div className="ed-rb-menu-list">
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    updateImg({ cropTop: 0, cropRight: 0, cropBottom: 0, cropLeft: 0 });
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  <span>取消裁剪（恢复全图）</span>
                </button>
                <div className="ed-rb-menu-sep" />
                <div className="ed-rb-menu-section-title">纵横比裁剪</div>
                {[
                  { label: "1:1 正方形", ratio: 1 },
                  { label: "4:3 标准", ratio: 4 / 3 },
                  { label: "16:9 宽屏", ratio: 16 / 9 },
                  { label: "3:2 摄影", ratio: 3 / 2 },
                ].map((r) => (
                  <button
                    key={r.label}
                    type="button"
                    className="ed-rb-menu-item"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      applyAspectCrop(r.ratio);
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                  >
                    <span>{r.label}</span>
                  </button>
                ))}
                <div className="ed-rb-menu-sep" />
                <div className="ed-rb-menu-section-title">四周统一裁剪</div>
                {[5, 10, 15].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className="ed-rb-menu-item"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      updateImg({ cropTop: pct, cropRight: pct, cropBottom: pct, cropLeft: pct });
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                  >
                    <span>四周各裁 {pct}%</span>
                  </button>
                ))}
              </div>
            </RibbonMenu>
          </div>
        </CtxGroup>

        <CtxGroup label="大小与信息">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <label className="ed-rb-field" title="图片宽度">
                <span>宽</span>
                <input
                  type="number"
                  aria-label="图片宽度"
                  className="ed-rb-input ed-rb-input-xs"
                  min={40}
                  max={1200}
                  step={10}
                  value={currentWidth}
                  placeholder="自动"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    updateImg({
                      width: Number.isFinite(n) && n >= 40 ? String(Math.round(n)) : null,
                      ...(lockAspect ? { height: null } : {}),
                    });
                  }}
                />
              </label>
              <label className="ed-rb-field" title="图片高度">
                <span>高</span>
                <input
                  type="number"
                  aria-label="图片高度"
                  className="ed-rb-input ed-rb-input-xs"
                  min={30}
                  max={1200}
                  step={10}
                  value={currentHeight}
                  placeholder="自动"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    updateImg({ height: Number.isFinite(n) && n >= 30 ? String(Math.round(n)) : null });
                  }}
                />
              </label>
              <CtxIconBtn
                icon={lockAspect ? "lock" : "unlock"}
                title={lockAspect ? "已锁定纵横比（点击解除）" : "自由比例（点击锁定）"}
                active={lockAspect}
                onClick={() => updateImg({ lockAspect: !lockAspect })}
              />
            </div>
            <div className="ed-rb-row">
              <RibbonMenu icon="fit" label="快捷尺寸" title="一键按页宽比例缩放图片">
                <div className="ed-rb-menu-list">
                  {[
                    { label: "适应页宽 (100%)", w: "600" },
                    { label: "中等宽度 (75%)", w: "450" },
                    { label: "半栏宽度 (50%)", w: "300" },
                    { label: "三分之一 (33%)", w: "200" },
                    { label: "原始尺寸", w: null },
                  ].map((sz) => (
                    <button
                      key={sz.label}
                      type="button"
                      className="ed-rb-menu-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        updateImg({ width: sz.w, height: null });
                        e.currentTarget.closest("details")?.removeAttribute("open");
                      }}
                    >
                      <span>{sz.label}</span>
                    </button>
                  ))}
                </div>
              </RibbonMenu>
              <CtxMedBtn
                icon="caption"
                label="题注"
                title="在图片下方插入自动编号题注（图 N）"
                onClick={() => onInsertCaption("figure")}
              />
              <RibbonMenu icon="comment" label="替代文字" title="编辑图片替代文字（Alt Text）">
                <div className="ed-rb-menu-list ed-img-alt-menu">
                  <div className="ed-rb-menu-section-title">替代文字（Alt Text）</div>
                  <input
                    type="text"
                    className="ed-img-alt-input"
                    placeholder="描述图片内容（用于无障碍与导出）"
                    value={currentAlt}
                    onChange={(e) => updateImg({ alt: e.target.value })}
                  />
                </div>
              </RibbonMenu>
            </div>
          </div>
        </CtxGroup>
      </>
    );
  }

  // 4b. 动态上下文：函数图像 (functionPlot — 独立于图片格式)
  if (activeRibbon === "functionPlot" && context.fnPlotPos !== null) {
    const fnPos = context.fnPlotPos;
    const fnNode = editor.state.doc.nodeAt(fnPos);
    if (!fnNode || fnNode.type.name !== "image") return null;
    const parsedSpec = parseFunctionPlotSpec(fnNode.attrs.fnPlotSpec, fnNode.attrs.alt);
    if (!parsedSpec) return null;
    return (
      <FunctionPlotContextualPanel
        editor={editor}
        pos={fnPos}
        spec={parsedSpec}
        attrs={fnNode.attrs as Record<string, unknown>}
        onEditFnPlot={onEditFnPlot}
        onUpdateFnPlot={onUpdateFnPlot}
        onInsertCaption={onInsertCaption}
      />
    );
  }

  // 4c. 动态上下文：图示工具 (visualDiagram — Mermaid / SVG，与图片格式和函数图像三者互斥)
  if (activeRibbon === "visualDiagram" && context.visualPos !== null) {
    const vPos = context.visualPos;
    const vNode = editor.state.doc.nodeAt(vPos);
    if (!vNode || vNode.type.name !== "image") return null;
    const visual = parseVisualDiagramSpec(vNode.attrs.visualKind, vNode.attrs.visualSpec, vNode.attrs.alt);
    if (!visual) return null;
    return (
      <VisualDiagramContextualPanel
        editor={editor}
        pos={vPos}
        visual={visual}
        attrs={vNode.attrs as Record<string, unknown>}
        onEditVisualDiagram={onEditVisualDiagram}
        onUpdateVisualDiagram={onUpdateVisualDiagram}
        onInsertCaption={onInsertCaption}
      />
    );
  }

  // 4d. 动态上下文：公式工具 (mathFormat)
  if (activeRibbon === "mathFormat" && context.mathPos !== null) {
    return <MathContextualPanel editor={editor} pos={context.mathPos} />;
  }

  // 4e. 动态上下文：提示框 (calloutFormat)
  if (activeRibbon === "calloutFormat" && context.calloutPos !== null) {
    return <CalloutContextualPanel editor={editor} pos={context.calloutPos} />;
  }

  // 4f. 动态上下文：目录工具 (tocFormat)
  if (activeRibbon === "tocFormat" && context.tocPos !== null) {
    return <TocContextualPanel editor={editor} pos={context.tocPos} />;
  }

  // 4g. 动态上下文：封面页 (coverFormat)
  if (activeRibbon === "coverFormat" && context.coverPos !== null) {
    return <CoverContextualPanel editor={editor} pos={context.coverPos} />;
  }

  // 4h. 动态上下文：代码块 (codeBlockFormat)
  if (activeRibbon === "codeBlockFormat" && context.codeBlockPos !== null) {
    return <CodeBlockContextualPanel editor={editor} pos={context.codeBlockPos} />;
  }

  // 5. 动态上下文：形状格式 (shapeFormat) — 统一承接 shape 与 textbox
  if (activeRibbon === "shapeFormat" && (context.shapePos !== null || context.textboxPos !== null)) {
    if (context.shapePos !== null) {
      return <ShapeContextualPanel editor={editor} pos={context.shapePos} />;
    }

    if (context.textboxPos !== null) {
      const pos = context.textboxPos;
      const tbNode = editor.state.doc.nodeAt(pos);
      if (!tbNode || tbNode.type.name !== "protectedDocxObject") return null;
      const paperStyle = String(tbNode.attrs.paperStyle ?? "");
      const updateTextBoxStyle = (prop: string, value: string | null) => {
        const fresh = editor.state.doc.nodeAt(pos);
        if (!fresh) return;
        const nextStyle = patchPaperStyleProp(String(fresh.attrs.paperStyle ?? ""), prop, value);
        editor.view.dispatch(
          editor.state.tr
            .setMeta("allowProtectedMutation", true)
            .setNodeMarkup(pos, undefined, { ...fresh.attrs, paperStyle: nextStyle }),
        );
      };
      const updateTextBoxProps = (patches: Array<[string, string | null]>) => {
        const fresh = editor.state.doc.nodeAt(pos);
        if (!fresh) return;
        let nextStyle = String(fresh.attrs.paperStyle ?? "");
        for (const [prop, value] of patches) {
          nextStyle = patchPaperStyleProp(nextStyle, prop, value);
        }
        editor.view.dispatch(
          editor.state.tr
            .setMeta("allowProtectedMutation", true)
            .setNodeMarkup(pos, undefined, { ...fresh.attrs, paperStyle: nextStyle }),
        );
      };
      const curW = parseStylePx(paperStyle, "width");
      const curH = parseStylePx(paperStyle, "min-height");
      const curBgMatch = /(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-fA-F]{6})/i.exec(paperStyle);
      const curBorderMatch = /(?:^|;)\s*border-color\s*:\s*(#[0-9a-fA-F]{6})/i.exec(paperStyle);
      const curBorderWidthMatch = /(?:^|;)\s*border-width\s*:\s*([0-9.]+)px/i.exec(paperStyle);
      const curBorderStyleMatch = /(?:^|;)\s*border-style\s*:\s*(solid|dashed|dotted|none)/i.exec(paperStyle);
      const curRadiusMatch = /(?:^|;)\s*border-radius\s*:\s*([0-9.]+)px/i.exec(paperStyle);
      const curShadow = /(?:^|;)\s*box-shadow\s*:/i.test(paperStyle);
      const curBg = curBgMatch ? curBgMatch[1].toUpperCase() : "#FFFFFF";
      const curBorder = curBorderMatch ? curBorderMatch[1].toUpperCase() : "#94A3B8";
      const curBorderW = curBorderWidthMatch ? curBorderWidthMatch[1] : "1";
      const curBorderStyle = curBorderStyleMatch ? curBorderStyleMatch[1].toLowerCase() : "solid";
      const curRadius = curRadiusMatch ? curRadiusMatch[1] : "0";
      const curWrap = String(tbNode.attrs.ooxmlWrap ?? "");
      const curTextDir: "lrTb" | "tbRl" | "tbRlV" | "btLr" =
        tbNode.attrs.textDirection === "tbRl" ||
        tbNode.attrs.textDirection === "tbRlV" ||
        tbNode.attrs.textDirection === "btLr"
          ? tbNode.attrs.textDirection
          : "lrTb";
      const updateTextBoxWrap = (wrapVal: string) => {
        applyRibbonObjectWrap(editor, pos, wrapVal, false);
      };
      const updateTextBoxDirection = (nextDir: string) => {
        const fresh = editor.state.doc.nodeAt(pos);
        if (!fresh) return;
        const normalized: "lrTb" | "tbRl" | "tbRlV" | "btLr" =
          nextDir === "tbRl" || nextDir === "tbRlV" || nextDir === "btLr" ? nextDir : "lrTb";
        const prevVertical =
          fresh.attrs.textDirection === "tbRl" ||
          fresh.attrs.textDirection === "tbRlV" ||
          fresh.attrs.textDirection === "btLr";
        const nextVertical = normalized !== "lrTb";
        let nextStyle = String(fresh.attrs.paperStyle ?? "");
        const prevW = parseStylePx(nextStyle, "width");
        const prevH = parseStylePx(nextStyle, "min-height");
        if (prevVertical !== nextVertical) {
          // 横排 ↔ 竖排切换时自动互换宽高，确保折行视觉自然
          const swappedW = prevH !== "" ? `${prevH}px` : nextVertical ? "96pt" : "240pt";
          const swappedH = prevW !== "" ? `${prevW}px` : nextVertical ? "240pt" : "96pt";
          nextStyle = patchPaperStyleProp(nextStyle, "width", swappedW);
          nextStyle = patchPaperStyleProp(nextStyle, "min-height", swappedH);
          nextStyle = patchPaperStyleProp(nextStyle, "height", nextVertical ? swappedH : null);
        } else if (nextVertical) {
          const hVal = prevH !== "" ? `${prevH}px` : "240pt";
          nextStyle = patchPaperStyleProp(nextStyle, "height", hVal);
        }
        editor.view.dispatch(
          editor.state.tr
            .setMeta("allowProtectedMutation", true)
            .setNodeMarkup(pos, undefined, {
              ...fresh.attrs,
              paperStyle: nextStyle,
              textDirection: nextVertical ? normalized : null,
            }),
        );
      };
      return (
        <>
          <CtxGroup label="文本框样式">
            <div className="ed-rb-stack">
              <div className="ed-rb-row">
                <label className="ed-rb-field" title="文本框填充色">
                  <ToolIcon name="fillColor" size={14} />
                  <input
                    type="color"
                    aria-label="文本框填充色"
                    value={curBg}
                    onChange={(e) => updateTextBoxStyle("background", e.target.value.toUpperCase())}
                  />
                </label>
                <label className="ed-rb-field" title="文本框轮廓色">
                  <ToolIcon name="strokeColor" size={14} />
                  <input
                    type="color"
                    aria-label="文本框轮廓色"
                    value={curBorder}
                    onChange={(e) => updateTextBoxStyle("border-color", e.target.value.toUpperCase())}
                  />
                </label>
              </div>
              <div className="ed-rb-row">
                <RibbonDropdown
                  icon="strokeWeight"
                  title="文本框边框粗细"
                  ariaLabel="文本框边框粗细"
                  value={curBorderW}
                  width={76}
                  options={[
                    { value: "0", label: "无框" },
                    { value: "1", label: "1 px" },
                    { value: "1.5", label: "1.5 px" },
                    { value: "2", label: "2 px" },
                    { value: "3", label: "3 px" },
                  ]}
                  onChange={(val) => updateTextBoxStyle("border-width", `${val}px`)}
                />
                <RibbonDropdown
                  icon="hrLine"
                  title="文本框边框线型"
                  ariaLabel="文本框边框线型"
                  value={curBorderStyle}
                  width={76}
                  options={[
                    { value: "solid", label: "实线" },
                    { value: "dashed", label: "虚线" },
                    { value: "dotted", label: "点线" },
                  ]}
                  onChange={(val) => updateTextBoxStyle("border-style", val)}
                />
              </div>
            </div>
          </CtxGroup>
          <CtxGroup label="圆角与效果">
            <div className="ed-rb-stack">
              <div className="ed-rb-row">
                <RibbonDropdown
                  icon="shapes"
                  title="文本框圆角"
                  ariaLabel="文本框圆角"
                  value={curRadius}
                  width={78}
                  options={[
                    { value: "0", label: "直角" },
                    { value: "4", label: "圆角 4" },
                    { value: "8", label: "圆角 8" },
                    { value: "12", label: "圆角 12" },
                  ]}
                  onChange={(val) => updateTextBoxStyle("border-radius", val === "0" ? null : `${val}px`)}
                />
                <CtxMedBtn
                  icon="shading"
                  label="阴影"
                  title="切换文本框柔和阴影"
                  active={curShadow}
                  onClick={() => updateTextBoxStyle("box-shadow", curShadow ? null : "0 2px 8px rgba(15,23,42,0.12)")}
                />
              </div>
              <div className="ed-rb-row">
                <CtxMedBtn
                  icon="resetSize"
                  label="重置样式"
                  title="重置文本框配色、圆角与阴影"
                  onClick={() =>
                    updateTextBoxProps([
                      ["background", "#FFFFFF"],
                      ["border-color", "#94A3B8"],
                      ["border-width", "1px"],
                      ["border-style", "solid"],
                      ["border-radius", null],
                      ["box-shadow", null],
                    ])
                  }
                />
              </div>
            </div>
          </CtxGroup>
          <CtxGroup label="文本框尺寸">
            <div className="ed-rb-stack">
              <div className="ed-rb-row">
                <RibbonDropdown
                  icon="textBox"
                  title="文本框文字方向"
                  ariaLabel="文本框文字方向"
                  value={curTextDir}
                  width={98}
                  options={[
                    { value: "lrTb", label: "横排" },
                    { value: "tbRl", label: "竖排（中文）" },
                    { value: "tbRlV", label: "旋转 90°" },
                    { value: "btLr", label: "旋转 270°" },
                  ]}
                  onChange={updateTextBoxDirection}
                />
                <RibbonDropdown
                  icon="wrapText"
                  title="文本框文字环绕方式"
                  ariaLabel="文本框文字环绕方式"
                  value={curWrap}
                  width={92}
                  options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                  onChange={updateTextBoxWrap}
                />
              </div>
              <div className="ed-rb-row">
                <label className="ed-rb-field">
                  <span>宽</span>
                  <input
                    type="number"
                    aria-label="文本框宽度"
                  min={48}
                  max={800}
                  style={{ width: 64 }}
                  value={curW}
                  placeholder="自动"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    updateTextBoxStyle("width", Number.isFinite(n) && n >= 48 ? `${Math.round(n)}px` : null);
                  }}
                />
                <span>px</span>
              </label>
              <label className="ed-rb-field">
                <span>高</span>
                <input
                  type="number"
                  aria-label="文本框高度"
                  min={40}
                  max={800}
                  style={{ width: 64 }}
                  value={curH}
                  placeholder="自动"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    const nextVal = Number.isFinite(n) && n >= 40 ? `${Math.round(n)}px` : null;
                    if (curTextDir !== "lrTb") {
                      updateTextBoxProps([
                        ["min-height", nextVal],
                        ["height", nextVal],
                      ]);
                    } else {
                      updateTextBoxStyle("min-height", nextVal);
                    }
                  }}
                />
                <span>px</span>
              </label>
            </div>
            </div>
          </CtxGroup>
        </>
      );
    }
  }

  // 6. 动态上下文：页眉和页脚 (headerFooter)
  if (activeRibbon === "headerFooter") {
    return (
      <HeaderFooterContextualPanel
        activeHfTarget={activeHfTarget}
        onChangeHfTarget={onChangeHfTarget}
        hfEditor={hfEditor}
        hfSelectionTick={hfSelectionTick}
        headerText={headerText}
        footerText={footerText}
        onChangeHeaderText={onChangeHeaderText}
        onChangeFooterText={onChangeFooterText}
        onApplyHeaderFooterTemplate={onApplyHeaderFooterTemplate}
        headerFooterTemplates={headerFooterTemplates}
        headerAlign={headerAlign}
        footerAlign={footerAlign}
        onChangeHeaderAlign={onChangeHeaderAlign}
        onChangeFooterAlign={onChangeFooterAlign}
        headerBold={headerBold}
        footerBold={footerBold}
        onToggleHeaderBold={onToggleHeaderBold}
        onToggleFooterBold={onToggleFooterBold}
        headerItalic={headerItalic}
        footerItalic={footerItalic}
        onToggleHeaderItalic={onToggleHeaderItalic}
        onToggleFooterItalic={onToggleFooterItalic}
        headerColorHex={headerColorHex}
        footerColorHex={footerColorHex}
        onChangeHeaderColorHex={onChangeHeaderColorHex}
        onChangeFooterColorHex={onChangeFooterColorHex}
        headerBorderRule={headerBorderRule}
        footerBorderRule={footerBorderRule}
        onToggleHeaderBorderRule={onToggleHeaderBorderRule}
        onToggleFooterBorderRule={onToggleFooterBorderRule}
        headerDistanceMm={headerDistanceMm}
        footerDistanceMm={footerDistanceMm}
        onChangeHeaderDistanceMm={onChangeHeaderDistanceMm}
        onChangeFooterDistanceMm={onChangeFooterDistanceMm}
        pageObjectVariant={pageObjectVariant}
        onChangePageObjectVariant={onChangePageObjectVariant}
        pageObjectScope={pageObjectScope}
        onChangePageObjectScope={onChangePageObjectScope}
        titlePage={titlePage}
        evenAndOddHeaders={evenAndOddHeaders}
        onToggleTitlePage={onToggleTitlePage}
        onToggleEvenAndOddHeaders={onToggleEvenAndOddHeaders}
        showHeaderPageNumber={showHeaderPageNumber}
        showFooterPageNumber={showFooterPageNumber}
        onToggleHeaderPageNumber={onToggleHeaderPageNumber}
        onToggleFooterPageNumber={onToggleFooterPageNumber}
        pageNumberFormat={pageNumberFormat}
        onChangePageNumberFormat={onChangePageNumberFormat}
        pageNumberStart={pageNumberStart}
        onChangePageNumberStart={onChangePageNumberStart}
        onCloseHeaderFooter={_onCloseHeaderFooter}
      />
    );
  }

  // 7. 动态上下文：图表工具 (chartFormat) — 对齐 Word / WPS 图表工具
  if (activeRibbon === "chartFormat" && context.chartPos !== null) {
    const pos = context.chartPos;
    const chartNode = editor.state.doc.nodeAt(pos);
    if (!chartNode || chartNode.type.name !== "columnChart") return null;
    const attrs = chartNode.attrs as ChartAttrs;
    const chartType = normalizeChartType(attrs.chartType);
    const paletteId = attrs.paletteId ?? "office";
    const stylePreset = attrs.stylePreset ?? "classic";
    const legendPos: ChartLegendPos = attrs.legendPos ?? "bottom";
    const showDataLabels = attrs.showDataLabels ?? true;
    const showGridlines = attrs.showGridlines ?? true;
    const smooth = Boolean(attrs.smooth);
    const stacked = Boolean(attrs.stacked);
    const rounded = Boolean(attrs.rounded);
    const shadow = Boolean(attrs.shadow);
    const width = Number(attrs.width) || 540;
    const height = Number(attrs.height) || 290;
    const align: ChartAlign = attrs.align === "left" || attrs.align === "right" ? attrs.align : "center";

    const updateChart = (patch: Partial<ChartAttrs>) => {
      const liveNode = editor.state.doc.nodeAt(pos);
      if (!liveNode || liveNode.type.name !== "columnChart") return;
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
        ...liveNode.attrs,
        ...patch,
      });
      try {
        tr.setSelection(NodeSelection.create(tr.doc, pos));
      } catch {
        // ignore selection fallback
      }
      editor.view.dispatch(tr);
    };

    const handleTranspose = () => {
      const norm = normalizeChartData(attrs);
      const next = transposeChartData(norm.categories, norm.series);
      updateChart({
        categories: next.categories,
        series: next.series,
        columns: syncColumnsFromMatrix(next.categories, next.series),
      });
    };

    const canStack = chartType === "column" || chartType === "bar" || chartType === "area";
    const canSmooth = chartType === "line" || chartType === "area";

    return (
      <>
        <CtxGroup label="图表元素">
          <div className="ed-rb-row">
            <RibbonMenu icon="grid" label="添加元素" title="显示或隐藏图表元素" big>
              <div className="ed-rb-menu-list">
                <button
                  type="button"
                  className={`ed-rb-menu-item${attrs.title ? " is-active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => updateChart({ title: attrs.title ? "" : "图表标题" })}
                >
                  <span>{attrs.title ? "✓ " : "　 "}图表标题</span>
                </button>
                <button
                  type="button"
                  className={`ed-rb-menu-item${showDataLabels ? " is-active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => updateChart({ showDataLabels: !showDataLabels })}
                >
                  <span>{showDataLabels ? "✓ " : "　 "}数据标签</span>
                </button>
                <button
                  type="button"
                  className={`ed-rb-menu-item${showGridlines ? " is-active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => updateChart({ showGridlines: !showGridlines })}
                >
                  <span>{showGridlines ? "✓ " : "　 "}网格线</span>
                </button>
                <div className="ed-rb-menu-sep" />
                <div className="ed-rb-menu-section-title">图例位置</div>
                {(
                  [
                    { id: "top", label: "图例置顶" },
                    { id: "bottom", label: "图例置底" },
                    { id: "right", label: "图例靠右" },
                    { id: "none", label: "隐藏图例" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`ed-rb-menu-item${legendPos === opt.id ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      updateChart({ legendPos: opt.id });
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                  >
                    <span>{legendPos === opt.id ? "✓ " : "　 "}{opt.label}</span>
                  </button>
                ))}
              </div>
            </RibbonMenu>
            <RibbonMenu icon="columns" label="快速布局" title="一键套用常用图表布局" big>
              <div className="ed-rb-menu-list">
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    updateChart({ title: attrs.title || "数据概览", legendPos: "bottom", showDataLabels: true, showGridlines: true });
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  <span>标准完整（标题 + 底部图例 + 数值）</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    updateChart({ title: "", legendPos: "none", showDataLabels: true, showGridlines: false });
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  <span>极简数据（无网格 + 突出数值）</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    updateChart({ title: attrs.title || "数据分析", legendPos: "top", showDataLabels: false, showGridlines: true });
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  <span>清爽商务（顶部图例 + 简洁坐标）</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    updateChart({ stylePreset: "academic", legendPos: "right", showDataLabels: false, showGridlines: true, rounded: false, shadow: false });
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  <span>学术期刊（细线坐标 + 右侧图例）</span>
                </button>
              </div>
            </RibbonMenu>
          </div>
        </CtxGroup>

        <CtxGroup label="样式与配色">
          <div className="ed-rb-row">
            <RibbonMenu icon="pageColor" label="更改颜色" title="切换图表配色方案" big>
              <div className="ed-rb-menu-list ed-chart-palette-menu">
                {CHART_PALETTES.map((pal) => (
                  <button
                    key={pal.id}
                    type="button"
                    className={`ed-rb-menu-item${paletteId === pal.id ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      updateChart({ paletteId: pal.id, barColor: pal.colors[0] });
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                  >
                    <span className="ed-chart-palette-dots">
                      {pal.colors.slice(0, 5).map((c) => (
                        <i key={c} style={{ background: c }} />
                      ))}
                    </span>
                    <span>{pal.label}</span>
                  </button>
                ))}
              </div>
            </RibbonMenu>
            <div className="ed-chart-style-gallery" role="listbox" aria-label="图表样式库">
              {CHART_STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={stylePreset === preset.id}
                  className={`ed-chart-style-card${stylePreset === preset.id ? " is-active" : ""}${preset.dark ? " is-dark" : ""}`}
                  title={`应用「${preset.label}」图表样式`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    updateChart({
                      stylePreset: preset.id,
                      rounded: preset.rounded,
                      shadow: preset.shadow,
                      showGridlines: preset.showGridlines,
                      bgColor: "",
                      borderColor: "",
                    })
                  }
                >
                  <span className="ed-chart-style-mini" aria-hidden="true">
                    <i style={{ height: "45%" }} />
                    <i style={{ height: "85%" }} />
                    <i style={{ height: "65%" }} />
                  </span>
                  <span className="ed-chart-style-name">{preset.label}</span>
                </button>
              ))}
            </div>
          </div>
        </CtxGroup>

        <CtxGroup label="数据">
          <div className="ed-rb-row">
            <CtxBigBtn
              icon="table"
              label="编辑数据"
              title="打开多系列表格数据编辑器（支持 Excel / WPS 粘贴）"
              onClick={() => onEditChartData?.(pos)}
            />
            <div className="ed-rb-stack">
              <CtxMedBtn
                icon="flipH"
                label="切换行/列"
                title="转置图表分类与系列"
                onClick={handleTranspose}
              />
              <CtxMedBtn
                icon="resetSize"
                label="重置样式"
                title="恢复默认经典办公样式与尺寸"
                onClick={() =>
                  updateChart({
                    stylePreset: "classic",
                    paletteId: "office",
                    barColor: "#156082",
                    rounded: false,
                    shadow: false,
                    smooth: false,
                    stacked: false,
                    bgColor: "",
                    borderColor: "",
                    width: 540,
                    height: 290,
                  })
                }
              />
            </div>
          </div>
        </CtxGroup>

        <CtxGroup label="类型">
          <div className="ed-rb-row">
            <RibbonMenu icon="chart" label="更改类型" title="一键切换 8 种图表类型" big>
              <div className="ed-rb-menu-list">
                {(Object.entries(CHART_TYPE_LABELS) as Array<[ChartType, string]>).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className={`ed-rb-menu-item${chartType === k ? " is-active" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      updateChart({ chartType: k });
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                  >
                    <span>{chartType === k ? "✓ " : "　 "}{lbl}</span>
                  </button>
                ))}
              </div>
            </RibbonMenu>
            <div className="ed-rb-stack">
              <CtxMedBtn
                icon="columns"
                label="堆积模式"
                title="切换簇状/堆积显示（柱状图 / 条形图 / 面积图）"
                active={stacked}
                disabled={!canStack}
                onClick={() => updateChart({ stacked: !stacked })}
              />
              <CtxMedBtn
                icon="fnPlot"
                label="平滑曲线"
                title="折线图 / 面积图启用平滑曲线"
                active={smooth}
                disabled={!canSmooth}
                onClick={() => updateChart({ smooth: !smooth })}
              />
            </div>
          </div>
        </CtxGroup>

        <CtxGroup label="效果与尺寸">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="shapes"
                label="圆角"
                title="柱条/卡片启用圆角"
                active={rounded}
                onClick={() => updateChart({ rounded: !rounded })}
              />
              <CtxMedBtn
                icon="shading"
                label="阴影"
                title="启用图表卡片柔和投影"
                active={shadow}
                onClick={() => updateChart({ shadow: !shadow })}
              />
              <CtxMedBtn
                icon="alignLeft"
                label="左"
                title="图表左对齐"
                active={align === "left"}
                onClick={() => updateChart({ align: "left" })}
              />
              <CtxMedBtn
                icon="alignCenter"
                label="中"
                title="图表居中对齐"
                active={align === "center"}
                onClick={() => updateChart({ align: "center" })}
              />
              <CtxMedBtn
                icon="alignRight"
                label="右"
                title="图表右对齐"
                active={align === "right"}
                onClick={() => updateChart({ align: "right" })}
              />
            </div>
            <div className="ed-rb-row">
              <RibbonDropdown
                icon="wrapText"
                title="图表文字环绕方式"
                ariaLabel="图表文字环绕方式"
                value={String(chartNode.attrs.ooxmlWrap ?? "")}
                width={92}
                options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                onChange={(val) => applyRibbonObjectWrap(editor, pos, val)}
              />
            </div>
            <div className="ed-rb-row">
              <label className="ed-rb-field">
                <span>宽</span>
                <input
                  type="number"
                  aria-label="图表宽度"
                  className="ed-rb-input ed-rb-input-xs"
                  min={320}
                  max={760}
                  step={10}
                  value={width}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 320 && n <= 760) updateChart({ width: Math.round(n) });
                  }}
                />
              </label>
              <label className="ed-rb-field">
                <span>高</span>
                <input
                  type="number"
                  aria-label="图表高度"
                  className="ed-rb-input ed-rb-input-xs"
                  min={200}
                  max={560}
                  step={10}
                  value={height}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 200 && n <= 560) updateChart({ height: Math.round(n) });
                  }}
                />
              </label>
            </div>
          </div>
        </CtxGroup>
      </>
    );
  }

  if (activeRibbon === "pageNumberFormat" && pageNumberRule) {
    return (
      <PageNumberFormatTab
        rule={pageNumberRule}
        pageNumberFormat={pageNumberFormat}
        pageNumberStart={pageNumberStart}
        onUpdateRule={onUpdatePageNumberRule}
        onChangeFormat={onChangePageNumberFormat}
        onChangeStart={onChangePageNumberStart}
        onRemove={onRemovePageNumberRule}
        onClose={onClosePageNumberFormat}
      />
    );
  }

  return null;
}
