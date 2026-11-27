import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { decodeFnPlotSpecFromAlt, clampImageCropPercent } from "./extensions/ResizableImage";
import { normalizeTableCellShading } from "./extensions/TableCellShading";
import { activeTableSnapshot } from "../../services/edTableOps";
import { runEdCommand } from "./edCommands";
import { ToolIcon, type ToolIconName } from "./editorToolbarIcons";
import type { FunctionPlotSpec } from "./FunctionPlotDialog";
import { RibbonDropdown } from "./EditorToolbar";

export type ContextualRibbonTab =
  | "table"
  | "pictureFormat"
  | "shapeFormat"
  | "headerFooter";

export interface RibbonContextState {
  inTable: boolean;
  imagePos: number | null;
  shapePos: number | null;
  textboxPos: number | null;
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

/** 从当前选区计算激活的动态上下文对象状态（纯函数）。 */
export function detectRibbonContext(editor: Editor | null): RibbonContextState {
  if (!editor || editor.isDestroyed || !editor.state?.selection) {
    return { inTable: false, imagePos: null, shapePos: null, textboxPos: null };
  }
  const sel = editor.state.selection;
  let inTable = false;
  let imagePos: number | null = null;
  let shapePos: number | null = null;
  let textboxPos: number | null = null;

  if (sel instanceof NodeSelection) {
    const name = sel.node.type.name;
    if (name === "image") imagePos = sel.from;
    else if (name === "shape") shapePos = sel.from;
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

  return { inTable, imagePos, shapePos, textboxPos };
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

  // 4. 动态上下文：图片格式 (pictureFormat)
  if (activeRibbon === "pictureFormat" && context.imagePos !== null) {
    const imgPos = context.imagePos;
    const imgNode = editor.state.doc.nodeAt(imgPos);
    if (!imgNode || imgNode.type.name !== "image") return null;
    const attrs = imgNode.attrs;
    const rawFnSpec = (typeof attrs.fnPlotSpec === "string" && attrs.fnPlotSpec)
      ? attrs.fnPlotSpec
      : decodeFnPlotSpecFromAlt(typeof attrs.alt === "string" ? attrs.alt : null);
    let parsedFnSpec: FunctionPlotSpec | null = null;
    if (rawFnSpec) {
      try {
        parsedFnSpec = JSON.parse(rawFnSpec) as FunctionPlotSpec;
      } catch {
        parsedFnSpec = null;
      }
    }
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
            {parsedFnSpec && (
              <CtxBigBtn
                icon="fnPlot"
                label="编辑函数"
                title="编辑函数图像"
                active
                onClick={() => onEditFnPlot(imgPos, parsedFnSpec!)}
              />
            )}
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

  return null;
}
