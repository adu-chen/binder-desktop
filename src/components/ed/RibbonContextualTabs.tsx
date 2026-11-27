import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { encodeFnPlotAlt, clampImageCropPercent } from "./extensions/ResizableImage";
import { normalizeTableCellShading } from "./extensions/TableCellShading";
import { activeTableSnapshot } from "../../services/edTableOps";
import { runEdCommand } from "./edCommands";
import { ToolIcon, type ToolIconName } from "./editorToolbarIcons";
import {
  buildSvgFromFunctionPlotSpec,
  DEFAULT_FUNCTION_PLOT_SPEC,
  parseFunctionPlotSpec,
  rasterizeSvgToPngDataUrl,
  type FunctionPlotSpec,
} from "./FunctionPlotDialog";
import { RibbonDropdown } from "./EditorToolbar";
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

export type ContextualRibbonTab =
  | "table"
  | "pictureFormat"
  | "functionPlot"
  | "shapeFormat"
  | "chartFormat"
  | "headerFooter";

export interface RibbonContextState {
  inTable: boolean;
  imagePos: number | null;
  fnPlotPos: number | null;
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

const SHAPE_OUTLINE_WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6] as const;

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

/** 从当前选区计算激活的动态上下文对象状态（纯函数）。 */
export function detectRibbonContext(editor: Editor | null): RibbonContextState {
  if (!editor || editor.isDestroyed || !editor.state?.selection) {
    return { inTable: false, imagePos: null, fnPlotPos: null, shapePos: null, textboxPos: null, chartPos: null };
  }
  const sel = editor.state.selection;
  let inTable = false;
  let imagePos: number | null = null;
  let fnPlotPos: number | null = null;
  let shapePos: number | null = null;
  let textboxPos: number | null = null;
  let chartPos: number | null = null;

  if (sel instanceof NodeSelection) {
    const name = sel.node.type.name;
    if (name === "image") {
      if (parseFunctionPlotSpec(sel.node.attrs.fnPlotSpec, sel.node.attrs.alt)) {
        fnPlotPos = sel.from;
      } else {
        imagePos = sel.from;
      }
    } else if (name === "shape") shapePos = sel.from;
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
      if (
        textboxPos === null &&
        ancestor.type.name === "protectedDocxObject" &&
        ancestor.attrs.docxProtectedKind === "textbox"
      ) {
        textboxPos = $from.before(d);
      }
    }
  }

  return { inTable, imagePos, fnPlotPos, shapePos, textboxPos, chartPos };
}

function findActiveTablePos(editor: Editor): number | null {
  const sel = editor.state.selection;
  if (sel instanceof NodeSelection && sel.node.type.name === "table") return sel.from;
  const $from = sel.$from;
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type.name === "table") return $from.before(d);
  }
  return null;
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

/** 上下文下拉菜单大按钮（与常驻 RibbonMenu 共享 .ed-rb-menu 样式）。 */
function CtxMenu({
  icon,
  label,
  title,
  big,
  children,
}: {
  icon: ToolIconName;
  label: string;
  title?: string;
  big?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details className="ed-rb-menu">
      <summary
        className={big ? "ed-rb-big" : "ed-rb-med"}
        title={title ?? label}
        aria-label={title ?? label}
        onMouseDown={(e) => e.preventDefault()}
      >
        <ToolIcon name={icon} size={big ? 20 : 14} />
        <span>
          {label}
          <ToolIcon name="chevronDown" size={10} />
        </span>
      </summary>
      <div className="ed-rb-menu-panel">{children}</div>
    </details>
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
              onChange={(val) => updateImgAttrs({ ooxmlWrap: val || null })}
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

export interface RibbonContextualPanelsProps {
  activeRibbon: string;
  editor: Editor;
  context: RibbonContextState;
  onInsertToc: () => void;
  onInsertCaption: (kind: "figure" | "table") => void;
  onInsertNote: (kind: "footnote" | "endnote") => void;
  onOpenNotesPanel?: () => void;
  onInsertLink: () => void;
  onReplaceImage: () => void;
  onEditFnPlot: (pos: number, spec: FunctionPlotSpec) => void;
  onUpdateFnPlot?: (pos: number, spec: FunctionPlotSpec) => void | Promise<void>;
  onEditChartData?: (pos: number) => void;
  onApplyTablePreset: (preset: "grid" | "three-line" | "none") => void;
  onCloseHeaderFooter?: () => void;
  headerText?: string;
  footerText?: string;
  onChangeHeaderText?: (v: string) => void;
  onChangeFooterText?: (v: string) => void;
  onApplyHeaderFooterTemplate?: (templateId: string) => void;
  headerFooterTemplates?: ReadonlyArray<{ id: string; label: string }>;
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
}

export function RibbonContextualPanels({
  activeRibbon,
  editor,
  context,
  onInsertToc,
  onInsertCaption,
  onInsertNote,
  onOpenNotesPanel,
  onInsertLink,
  onReplaceImage,
  onEditFnPlot,
  onUpdateFnPlot,
  onEditChartData,
  onApplyTablePreset,
  onCloseHeaderFooter,
  headerText = "",
  footerText = "",
  onChangeHeaderText,
  onChangeFooterText,
  onApplyHeaderFooterTemplate,
  headerFooterTemplates = [],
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
}: RibbonContextualPanelsProps) {
  // 1. 常驻第 4 标签：引用 (references)
  if (activeRibbon === "references") {
    const insertListOfFigures = () => {
      const entries: string[] = [];
      editor.state.doc.descendants((node) => {
        if (node.isTextblock) {
          const text = node.textContent.trim();
          if (/^(图|表|Figure|Table)\s*\d+[\s:：.-]?/i.test(text)) {
            entries.push(text);
          }
        }
      });
      const content = [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "图表目录" }] },
        ...(entries.length > 0
          ? entries.map((line) => ({
              type: "paragraph",
              content: [{ type: "text", text: line }],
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
            <div className="ed-rb-stack">
              <CtxMedBtn icon="resetSize" label="更新目录" title="按最新标题结构重新生成目录" onClick={onInsertToc} />
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="脚注与尾注">
          <div className="ed-rb-row">
            <CtxBigBtn icon="footnote" label="插入脚注" title="插入脚注" onClick={() => onInsertNote("footnote")} />
            <div className="ed-rb-stack">
              <CtxMedBtn icon="endnote" label="插入尾注" title="插入尾注" onClick={() => onInsertNote("endnote")} />
              {onOpenNotesPanel && (
                <CtxMedBtn icon="field" label="管理注脚" title="打开脚注与尾注编辑面板" onClick={onOpenNotesPanel} />
              )}
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="题注与交叉引用">
          <div className="ed-rb-row">
            <CtxBigBtn icon="caption" label="图题注" title="插入图题注" onClick={() => onInsertCaption("figure")} />
            <div className="ed-rb-stack">
              <div className="ed-rb-row">
                <CtxMedBtn icon="table" label="表题注" title="插入表题注" onClick={() => onInsertCaption("table")} />
                <CtxMedBtn icon="toc" label="图表目录" title="扫描文档内图/表题注并生成目录" onClick={insertListOfFigures} />
              </div>
              <div className="ed-rb-row">
                <CtxMedBtn icon="link" label="超链接" title="插入超链接" onClick={onInsertLink} />
              </div>
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="引文与书目">
          <div className="ed-rb-row">
            <CtxBigBtn icon="citation" label="插入引文" title="插入学术引文标记" onClick={insertCitation} />
            <CtxBigBtn icon="bibliography" label="插入书目" title="插入参考文献书目区块" onClick={insertBibliography} />
          </div>
        </CtxGroup>
      </>
    );
  }

  // 2. 动态上下文：表格 (table — 合并原表格设计与表格布局)
  if (activeRibbon === "table" && context.inTable) {
    const snap = activeTableSnapshot(editor);
    const activeCellShading = normalizeTableCellShading(
      editor.getAttributes(editor.isActive("tableHeader") ? "tableHeader" : "tableCell").backgroundColor,
    );
    const canMerge = editor.can().mergeCells();
    const canSplit = editor.can().splitCell();
    const selectWholeTable = () => {
      const tablePos = findActiveTablePos(editor);
      if (tablePos === null) return;
      const tableNode = editor.state.doc.nodeAt(tablePos);
      if (!tableNode || tableNode.type.name !== "table") return;
      const map = TableMap.get(tableNode);
      if (map.map.length === 0) return;
      const sel = CellSelection.create(
        editor.state.doc,
        tablePos + 1 + map.map[0],
        tablePos + 1 + map.map[map.map.length - 1],
      );
      editor.view.dispatch(editor.state.tr.setSelection(sel));
      editor.view.focus();
    };
    const distributeColumns = () => {
      const tablePos = findActiveTablePos(editor);
      if (tablePos === null) return;
      const tableNode = editor.state.doc.nodeAt(tablePos);
      if (!tableNode || tableNode.type.name !== "table") return;
      const map = TableMap.get(tableNode);
      if (map.width <= 0) return;
      const equalWidth = Math.max(48, Math.round(600 / map.width));
      const tr = editor.state.tr;
      const seen = new Set<number>();
      for (const offset of map.map) {
        if (seen.has(offset)) continue;
        seen.add(offset);
        const cellPos = tablePos + 1 + offset;
        const cell = editor.state.doc.nodeAt(cellPos);
        if (!cell) continue;
        const colspan = Number(cell.attrs.colspan ?? 1);
        tr.setNodeMarkup(cellPos, undefined, {
          ...cell.attrs,
          colwidth: Array.from({ length: colspan }, () => equalWidth),
        });
      }
      if (tr.docChanged) editor.view.dispatch(tr);
    };
    const activeTablePos = findActiveTablePos(editor);
    const activeTableNode = activeTablePos !== null ? editor.state.doc.nodeAt(activeTablePos) : null;
    const firstRowPos = activeTablePos !== null && activeTableNode && activeTableNode.childCount > 0
      ? activeTablePos + 1
      : null;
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
    const setCellVAlign = (vAlign: "top" | "center" | "bottom") => {
      editor.chain().focus().setCellAttribute("ooxmlVAlign", vAlign).run();
    };
    const activeCellVAlign = String(
      editor.getAttributes(editor.isActive("tableHeader") ? "tableHeader" : "tableCell").ooxmlVAlign ?? "top",
    );
    const activeBorderPreset = String(activeTableNode?.attrs?.borderPreset ?? "grid");
    const cellAlignCenter = editor.isActive({ textAlign: "center" });
    const cellAlignRight = editor.isActive({ textAlign: "right" });
    const cellAlignLeft = !cellAlignCenter && !cellAlignRight;
    return (
      <>
        <CtxGroup label="选择与结构">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <CtxMedBtn icon="tableSelectAll" label="选整表" title="选整表" onClick={selectWholeTable} />
              <CtxMedBtn
                icon="tableHeaderRow"
                label="标题行"
                title="标题行"
                active={Boolean(snap?.headerRow)}
                onClick={() => editor.chain().focus().toggleHeaderRow().run()}
              />
            </div>
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="tableRepeatHeader"
                label="重复表头"
                title="跨页时自动重复表格标题行"
                active={repeatHeader}
                onClick={toggleRepeatHeader}
              />
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="行和列">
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
              <CtxIconBtn icon="trash" title="删除整张表格" ariaLabel="删表" danger onClick={() => editor.chain().focus().deleteTable().run()} />
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="合并与对齐">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <CtxIconBtn icon="mergeCells" title="合并单元格" ariaLabel="合并" disabled={!canMerge} onClick={() => editor.chain().focus().mergeCells().run()} />
              <CtxIconBtn icon="splitCell" title="拆分单元格" ariaLabel="拆分" disabled={!canSplit} onClick={() => editor.chain().focus().splitCell().run()} />
              <CtxIconBtn icon="distributeCols" title="均分列宽" onClick={distributeColumns} />
            </div>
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
          </div>
        </CtxGroup>
        <CtxGroup label="边框预设">
          <div className="ed-rb-seg" role="group" aria-label="边框预设">
            <CtxIconBtn icon="borderGrid" title="网格框" size={14} active={activeBorderPreset === "grid"} onClick={() => onApplyTablePreset("grid")} />
            <CtxIconBtn icon="borderThreeLine" title="学术三线表" ariaLabel="三线表" size={14} active={activeBorderPreset === "three-line"} onClick={() => onApplyTablePreset("three-line")} />
            <CtxIconBtn icon="borderNone" title="无边框" size={14} active={activeBorderPreset === "none"} onClick={() => onApplyTablePreset("none")} />
          </div>
        </CtxGroup>
        <CtxGroup label="单元格底纹">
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
        </CtxGroup>
      </>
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
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(imgPos, undefined, { ...fresh.attrs, ...patch }),
      );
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
    const currentWrap = String(attrs.ooxmlWrap ?? "");
    const currentWidth = attrs.width ? String(attrs.width) : "";
    const $imgResolved = editor.state.doc.resolve(imgPos);
    const parentPara = $imgResolved.depth > 0 ? editor.state.doc.nodeAt($imgResolved.before($imgResolved.depth)) : null;
    const imgAlign = String(parentPara?.attrs?.textAlign ?? "left");
    return (
      <>
        <CtxGroup label="调整">
          <div className="ed-rb-row">
            <CtxBigBtn icon="replaceImage" label="替换图片" title="替换图片" onClick={onReplaceImage} />
          </div>
        </CtxGroup>
        <CtxGroup label="对齐与环绕">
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
                width={106}
                options={IMAGE_WRAP_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                onChange={(val) => updateImg({ ooxmlWrap: val || null })}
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
        <CtxGroup label="大小与裁剪">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <label className="ed-rb-field" title="图片宽度">
                <span>宽度</span>
                <input
                  type="number"
                  aria-label="图片宽度"
                  min={40}
                  max={1200}
                  step={10}
                  style={{ width: 62 }}
                  value={currentWidth}
                  placeholder="自动"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    updateImg({ width: Number.isFinite(n) && n >= 40 ? String(Math.round(n)) : null, height: null });
                  }}
                />
                <span>px</span>
              </label>
              <CtxIconBtn
                icon="resetSize"
                title="重置图片大小、裁剪与旋转"
                ariaLabel="重置大小"
                onClick={() => updateImg({ width: null, height: null, cropTop: 0, cropRight: 0, cropBottom: 0, cropLeft: 0, rotation: 0, flipH: false, flipV: false })}
              />
            </div>
            <div className="ed-rb-row">
              <RibbonDropdown
                icon="crop"
                title="四边统一裁剪百分比"
                ariaLabel="图片裁剪预设"
                value={String(clampImageCropPercent(attrs.cropTop))}
                width={98}
                options={[
                  { value: "0", label: "无裁剪" },
                  { value: "5", label: "四周 5%" },
                  { value: "10", label: "四周 10%" },
                  { value: "15", label: "四周 15%" },
                ]}
                onChange={(val) => {
                  const pct = clampImageCropPercent(val);
                  updateImg({ cropTop: pct, cropRight: pct, cropBottom: pct, cropLeft: pct });
                }}
              />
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

  // 5. 动态上下文：形状格式 (shapeFormat) — 统一承接 shape 与 textbox
  if (activeRibbon === "shapeFormat" && (context.shapePos !== null || context.textboxPos !== null)) {
    if (context.shapePos !== null) {
      const pos = context.shapePos;
      const shapeNode = editor.state.doc.nodeAt(pos);
      if (!shapeNode || shapeNode.type.name !== "shape") return null;
      const sa = shapeNode.attrs;
      const updateShape = (patch: Record<string, unknown>) => {
        const fresh = editor.state.doc.nodeAt(pos);
        if (!fresh || fresh.type.name !== "shape") return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, ...patch }));
      };
      return (
        <>
          <CtxGroup label="形状样式">
            <div className="ed-rb-row">
              <label className="ed-rb-field" title="形状填充色">
                <ToolIcon name="fillColor" size={14} />
                <input
                  type="color"
                  aria-label="形状填充色"
                  value={String(sa.fillColor || "#DBEAFE")}
                  onChange={(e) => updateShape({ fillColor: e.target.value.toUpperCase() })}
                />
              </label>
              <label className="ed-rb-field" title="形状轮廓色">
                <ToolIcon name="strokeColor" size={14} />
                <input
                  type="color"
                  aria-label="形状轮廓色"
                  value={String(sa.strokeColor || "#2563EB")}
                  onChange={(e) => updateShape({ strokeColor: e.target.value.toUpperCase() })}
                />
              </label>
              <RibbonDropdown
                icon="strokeWeight"
                title="轮廓粗细"
                ariaLabel="轮廓粗细"
                value={String(sa.strokeWidthPx ?? 1.5)}
                width={84}
                options={SHAPE_OUTLINE_WEIGHTS.map((w) => ({ value: String(w), label: `${w} pt` }))}
                onChange={(val) => updateShape({ strokeWidthPx: Number(val) })}
              />
            </div>
          </CtxGroup>
          <CtxGroup label="尺寸与旋转">
            <div className="ed-rb-row">
              <label className="ed-rb-field">
                <span>宽</span>
                <input
                  type="number"
                  aria-label="形状宽度"
                  min={20}
                  max={1000}
                  style={{ width: 58 }}
                  value={Number(sa.width ?? 160)}
                  onChange={(e) => updateShape({ width: Math.max(20, Number(e.target.value) || 160) })}
                />
              </label>
              <label className="ed-rb-field">
                <span>高</span>
                <input
                  type="number"
                  aria-label="形状高度"
                  min={20}
                  max={1000}
                  style={{ width: 58 }}
                  value={Number(sa.height ?? 90)}
                  onChange={(e) => updateShape({ height: Math.max(20, Number(e.target.value) || 90) })}
                />
              </label>
              <CtxIconBtn
                icon="rotateLeft"
                title="向左旋转 90°"
                ariaLabel="左转 90°"
                onClick={() => updateShape({ rotation: ((Number(sa.rotation ?? 0) - 90) % 360 + 360) % 360 })}
              />
              <CtxIconBtn
                icon="rotateRight"
                title="向右旋转 90°"
                ariaLabel="右转 90°"
                onClick={() => updateShape({ rotation: (Number(sa.rotation ?? 0) + 90) % 360 })}
              />
            </div>
          </CtxGroup>
        </>
      );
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
      const curW = parseStylePx(paperStyle, "width");
      const curH = parseStylePx(paperStyle, "min-height");
      const curBgMatch = /(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-fA-F]{6})/i.exec(paperStyle);
      const curBorderMatch = /(?:^|;)\s*border-color\s*:\s*(#[0-9a-fA-F]{6})/i.exec(paperStyle);
      const curBg = curBgMatch ? curBgMatch[1].toUpperCase() : "#FFFFFF";
      const curBorder = curBorderMatch ? curBorderMatch[1].toUpperCase() : "#94A3B8";
      return (
        <>
          <CtxGroup label="文本框样式">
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
          </CtxGroup>
          <CtxGroup label="文本框尺寸">
            <div className="ed-rb-row">
              <label className="ed-rb-field">
                <span>宽</span>
                <input
                  type="number"
                  aria-label="文本框宽度"
                  min={80}
                  max={800}
                  style={{ width: 64 }}
                  value={curW}
                  placeholder="自动"
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    updateTextBoxStyle("width", Number.isFinite(n) && n >= 80 ? `${Math.round(n)}px` : null);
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
                    updateTextBoxStyle("min-height", Number.isFinite(n) && n >= 40 ? `${Math.round(n)}px` : null);
                  }}
                />
                <span>px</span>
              </label>
            </div>
          </CtxGroup>
        </>
      );
    }
  }

  // 6. 动态上下文：页眉和页脚 (headerFooter)
  if (activeRibbon === "headerFooter") {
    const appendFieldToFooter = (token: string) => {
      const next = footerText ? `${footerText} ${token}` : token;
      onChangeFooterText?.(next);
    };
    return (
      <>
        <CtxGroup label="页眉和页脚">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <label className="ed-rb-field" title="页眉文本">
                <ToolIcon name="header" size={14} />
                <input
                  type="text"
                  aria-label="页眉文本"
                  className="ed-rb-input"
                  value={headerText}
                  placeholder="输入页眉…"
                  onChange={(e) => onChangeHeaderText?.(e.target.value)}
                />
              </label>
              <label className="ed-rb-field" title="页脚文本">
                <ToolIcon name="footer" size={14} />
                <input
                  type="text"
                  aria-label="页脚文本"
                  className="ed-rb-input"
                  value={footerText}
                  placeholder="输入页脚…"
                  onChange={(e) => onChangeFooterText?.(e.target.value)}
                />
              </label>
              {onApplyHeaderFooterTemplate && headerFooterTemplates.length > 0 && (
                <RibbonDropdown
                  icon="headerFooter"
                  title="页眉页脚模板"
                  ariaLabel="页眉页脚模板"
                  value=""
                  displayLabel="模板"
                  width={76}
                  options={[
                    { value: "", label: "模板…", disabled: true },
                    ...headerFooterTemplates.map((tpl) => ({ value: tpl.id, label: tpl.label })),
                  ]}
                  onChange={(val) => {
                    if (val) onApplyHeaderFooterTemplate(val);
                  }}
                />
              )}
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="插入域">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="pageNumber"
                label="页码"
                title="在页脚追加当前页码域 {PAGE}"
                onClick={() => appendFieldToFooter("{PAGE}")}
              />
              <CtxMedBtn
                icon="field"
                label="总页数"
                title="在页脚追加总页数域 {NUMPAGES}"
                onClick={() => appendFieldToFooter("{NUMPAGES}")}
              />
            </div>
            <div className="ed-rb-row">
              <CtxMedBtn
                icon="date"
                label="日期"
                title="在页脚追加当前日期域 {DATE}"
                onClick={() => appendFieldToFooter("{DATE}")}
              />
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="页码与选项">
          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              {onToggleHeaderPageNumber && (
                <CtxMedBtn
                  icon="header"
                  label="页眉页码"
                  active={showHeaderPageNumber}
                  onClick={onToggleHeaderPageNumber}
                />
              )}
              {onToggleFooterPageNumber && (
                <CtxMedBtn
                  icon="footer"
                  label="页脚页码"
                  active={showFooterPageNumber}
                  onClick={onToggleFooterPageNumber}
                />
              )}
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
              {onChangePageNumberFormat && (
                <RibbonDropdown
                  icon="pageNumber"
                  title="页眉页脚页码格式"
                  ariaLabel="页眉页脚页码格式"
                  value={pageNumberFormat}
                  width={92}
                  options={[
                    { value: "decimal", label: "1, 2, 3" },
                    { value: "upperRoman", label: "I, II, III" },
                    { value: "lowerRoman", label: "i, ii, iii" },
                    { value: "upperLetter", label: "A, B, C" },
                    { value: "lowerLetter", label: "a, b, c" },
                  ]}
                  onChange={(val) => onChangePageNumberFormat(val)}
                />
              )}
              {onChangePageNumberStart && (
                <label className="ed-rb-field">
                  <span>起始</span>
                  <input
                    type="number"
                    aria-label="页眉页脚起始页码"
                    className="ed-rb-input ed-rb-input-xs"
                    min={0}
                    max={4294967295}
                    placeholder="续前节"
                    value={pageNumberStart ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      const n = Number(v);
                      if (!v || (Number.isInteger(n) && n >= 0)) {
                        onChangePageNumberStart(v ? n : null);
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </div>
        </CtxGroup>
        <CtxGroup label="关闭">
          <div className="ed-rb-row">
            <CtxBigBtn
              icon="close"
              label="关闭页眉"
              title="关闭页眉和页脚"
              active
              onClick={() => onCloseHeaderFooter?.()}
            />
          </div>
        </CtxGroup>
      </>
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
            <CtxMenu icon="grid" label="添加元素" title="显示或隐藏图表元素" big>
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
            </CtxMenu>
            <CtxMenu icon="columns" label="快速布局" title="一键套用常用图表布局" big>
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
            </CtxMenu>
          </div>
        </CtxGroup>

        <CtxGroup label="样式与配色">
          <div className="ed-rb-row">
            <CtxMenu icon="pageColor" label="更改颜色" title="切换图表配色方案" big>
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
            </CtxMenu>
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
            <CtxMenu icon="chart" label="更改类型" title="一键切换 8 种图表类型" big>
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
            </CtxMenu>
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

  return null;
}
