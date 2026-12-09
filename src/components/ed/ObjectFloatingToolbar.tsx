import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { objectToolbarModel, type ObjectToolbarModel } from "./extensions/ObjectSelection";
import { deleteObject, duplicateObject, moveObject, setObjectWrapMode, type ObjectWrapMode } from "../../services/edObjectCommands";
import { CHART_QUICK_ACTION_EVENT, type ChartQuickActionDetail } from "./extensions/ColumnChart";
import { mathClipboardText } from "./extensions/MathNode";
import { isTocStale } from "./extensions/TocBlock";

interface ObjectFloatingToolbarProps {
  editor: Editor | null;
  /** 浮动条相对视口的定位；容器使用 position: fixed。 */
  onProperties: (pos: number) => void;
}

const CALLOUT_PRESETS = [
  { id: "info", label: "信息", borderColor: "#2563EB", bgColor: "#EFF6FF" },
  { id: "success", label: "提示", borderColor: "#16A34A", bgColor: "#F0FDF4" },
  { id: "warn", label: "警告", borderColor: "#D97706", bgColor: "#FFFBEB" },
  { id: "danger", label: "注意", borderColor: "#DC2626", bgColor: "#FEF2F2" },
] as const;

const SHAPE_STYLE_QUICK = [
  { id: "blue", label: "商务蓝", fill: "#EFF6FF", stroke: "#2563EB" },
  { id: "teal", label: "清竹绿", fill: "#ECFDF5", stroke: "#0D9488" },
  { id: "amber", label: "暖琥珀", fill: "#FFFBEB", stroke: "#D97706" },
  { id: "slate", label: "极简灰", fill: "#F8FAFC", stroke: "#475569" },
  { id: "none", label: "透明框", fill: "none", stroke: "#1E293B" },
] as const;

const TEXTBOX_STYLE_QUICK = [
  { id: "classic", label: "经典黑框", borderColor: "#1E293B", bgColor: "#FFFFFF", borderWidth: "1px" },
  { id: "accent", label: "强调蓝框", borderColor: "#2563EB", bgColor: "#EFF6FF", borderWidth: "1.5px" },
  { id: "soft", label: "浅灰底纹", borderColor: "#CBD5E1", bgColor: "#F8FAFC", borderWidth: "1px" },
  { id: "borderless", label: "无边框", borderColor: "transparent", bgColor: "transparent", borderWidth: "0px" },
] as const;

const OBJECT_WRAP_OPTIONS = [
  { value: "", label: "嵌入型" },
  { value: "square-left", label: "四周靠左" },
  { value: "square-right", label: "四周靠右" },
  { value: "topBottom", label: "上下型" },
  { value: "behind", label: "衬于文字下方" },
  { value: "front", label: "浮于文字上方" },
] as const;

function patchInlineStyleProp(styleStr: string, prop: string, value: string): string {
  const entries = styleStr
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((decl) => decl.split(":")[0]?.trim().toLowerCase() !== prop.toLowerCase());
  if (value) entries.push(`${prop}:${value}`);
  return entries.join("; ");
}

/**
 * 统一紧凑对象快捷交互条：
 * - 与顶部 Ribbon 上下文标签页职责分层：仅保留 2-4 个高频专属动作，通用操作（上移/下移/复制/属性/删除）收进「⋯」菜单；
 * - 锚定于对象右上角外侧（近顶自动下翻），避免遮挡正文；
 * - 文本框/提示框处于内部打字态（editing）时自动收轻，不干扰文字输入。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-RB-ED-ED-EDIT-387
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=ObjectFloatingToolbarProps | out=ObjectFloatingToolbarSurface | does_not=own_db_truth
 */
export function ObjectFloatingToolbar({ editor, onProperties }: ObjectFloatingToolbarProps) {
  const [model, setModel] = useState<ObjectToolbarModel | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number; flipped: boolean } | null>(null);
  const [openMenu, setOpenMenu] = useState<"more" | "style" | "wrap" | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOpenMenu(null);
  }, [model?.pos, model?.kind, model?.interactionState]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (barRef.current && e.target instanceof Node && barRef.current.contains(e.target)) return;
      setOpenMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!editor) return;
    const update = () => {
      const next = objectToolbarModel(editor.state);
      setModel(next);
      if (!next) {
        setPosition(null);
        return;
      }
      try {
        const dom = editor.view.nodeDOM(next.pos);
        const el = dom instanceof HTMLElement ? dom : null;
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 || rect.height > 0) {
            const flipped = rect.top < 96;
            const top = flipped ? rect.bottom + 8 : rect.top - 36;
            const left = Math.max(120, Math.min(window.innerWidth - 12, rect.right));
            setPosition({ top, left, flipped });
            return;
          }
        }
        const coords = editor.view.coordsAtPos(next.pos);
        const flipped = coords.top < 96;
        setPosition({
          top: flipped ? coords.bottom + 8 : coords.top - 36,
          left: Math.max(120, Math.min(window.innerWidth - 12, coords.right + 160)),
          flipped,
        });
      } catch {
        setPosition(null);
      }
    };
    update();
    editor.on("transaction", update);
    editor.on("selectionUpdate", update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      editor.off("transaction", update);
      editor.off("selectionUpdate", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [editor]);

  // 图片与表格分别由 ImageMoveControls / TableMoveControls 挂载于节点锚点内，避免双浮动条重叠
  if (!editor || !model || !position || model.kind === "image" || model.kind === "table") return null;

  const runOverflowAction = (action: string) => {
    setOpenMenu(null);
    const { state, view } = editor;
    const pos = model.pos;
    if (action === "properties") return onProperties(pos);
    if (action === "selectAll") {
      try {
        view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)).scrollIntoView());
      } catch {
        // 忽略不可整选节点
      }
      return;
    }
    const tr = state.tr;
    const ok =
      action === "moveUp" ? moveObject(tr, pos, -1)
        : action === "moveDown" ? moveObject(tr, pos, 1)
          : action === "duplicate" ? duplicateObject(tr, pos)
            : action === "delete" ? deleteObject(tr, pos)
              : false;
    if (!ok) return;
    view.dispatch(tr);
    if (action === "delete") view.focus();
  };

  const dispatchChartQuick = (action: ChartQuickActionDetail["action"], trigger: HTMLElement) => {
    setOpenMenu(null);
    const rect = trigger.getBoundingClientRect();
    window.dispatchEvent(
      new CustomEvent<ChartQuickActionDetail>(CHART_QUICK_ACTION_EVENT, {
        detail: {
          pos: model.pos,
          action,
          rect: {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
        },
      }),
    );
  };

  const applyCalloutPreset = (borderColor: string, bgColor: string) => {
    const node = editor.state.doc.nodeAt(model.pos);
    if (!node || node.type.name !== "callout") return;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(model.pos, undefined, { ...node.attrs, borderColor, bgColor }),
    );
  };

  const applyShapeStyle = (fill: string, stroke: string) => {
    const node = editor.state.doc.nodeAt(model.pos);
    if (!node || node.type.name !== "shape") return;
    const tr = editor.state.tr.setNodeMarkup(model.pos, undefined, { ...node.attrs, fill, stroke });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, model.pos));
    } catch {
      // ignore
    }
    editor.view.dispatch(tr);
    setOpenMenu(null);
  };

  const applyTextboxStyle = (borderColor: string, bgColor: string, borderWidth: string) => {
    const node = editor.state.doc.nodeAt(model.pos);
    if (!node || node.type.name !== "protectedDocxObject") return;
    let paperStyle = String(node.attrs.paperStyle ?? "");
    paperStyle = patchInlineStyleProp(paperStyle, "border-color", borderColor);
    paperStyle = patchInlineStyleProp(paperStyle, "background-color", bgColor);
    paperStyle = patchInlineStyleProp(paperStyle, "border-width", borderWidth);
    editor.view.dispatch(
      editor.state.tr
        .setMeta("allowProtectedMutation", true)
        .setNodeMarkup(model.pos, undefined, { ...node.attrs, paperStyle }),
    );
    setOpenMenu(null);
  };

  const convertProtectedChartToEditable = () => {
    const node = editor.state.doc.nodeAt(model.pos);
    if (!node || node.type.name !== "protectedDocxObject" || !node.attrs.chartJson) return;
    const chartTypeNode = editor.state.schema.nodes.columnChart;
    if (!chartTypeNode) return;
    try {
      const cd = JSON.parse(String(node.attrs.chartJson)) as {
        title?: string;
        categories?: string[];
        series?: Array<{ name?: string; color?: string; values?: Array<number | null> }>;
        legendPos?: string;
        widthPx?: number;
        heightPx?: number;
      };
      const rawSeries = Array.isArray(cd.series) ? cd.series : [];
      const maxLen = Math.max(
        Array.isArray(cd.categories) ? cd.categories.length : 0,
        ...rawSeries.map((s) => (Array.isArray(s.values) ? s.values.length : 0)),
        0,
      );
      const categories =
        Array.isArray(cd.categories) && cd.categories.length > 0
          ? cd.categories.slice(0, 64).map((c, idx) => (c && c.trim() ? c : `分类 ${idx + 1}`))
          : Array.from({ length: Math.max(1, Math.min(maxLen, 64)) }, (_, idx) => `分类 ${idx + 1}`);
      const series = rawSeries.length > 0
        ? rawSeries.map((s, si) => {
            const hex = s.color ? s.color.replace(/^#/, "").trim() : "";
            return {
              name: s.name && s.name.trim() ? s.name.trim() : `系列 ${si + 1}`,
              ...(/^[0-9A-Fa-f]{6}$/.test(hex) ? { color: `#${hex.toUpperCase()}` } : {}),
              values: categories.map((_, vi) => {
                const v = s.values?.[vi];
                return typeof v === "number" && Number.isFinite(v) ? v : 0;
              }),
            };
          })
        : [{ name: "系列 1", values: categories.map(() => 0) }];
      const columns = categories.map((label, idx) => ({
        label,
        value: String(series[0]?.values[idx] ?? 0),
      }));
      const legendPos =
        cd.legendPos === "t"
          ? "top"
          : cd.legendPos === "b"
            ? "bottom"
            : cd.legendPos === "r" || cd.legendPos === "tr" || cd.legendPos === "l"
              ? "right"
              : "none";
      const nextNode = chartTypeNode.create({
        chartType: "column",
        title: cd.title ?? "",
        categories,
        series,
        columns,
        barColor: series[0]?.color ?? "#156082",
        legendPos,
        width: typeof cd.widthPx === "number" && Number.isFinite(cd.widthPx) ? Math.max(320, Math.min(720, Math.round(cd.widthPx))) : 520,
        height: typeof cd.heightPx === "number" && Number.isFinite(cd.heightPx) ? Math.max(200, Math.min(540, Math.round(cd.heightPx))) : 300,
        ooxmlWrap: node.attrs.ooxmlWrap ?? null,
      });
      const tr = editor.state.tr
        .setMeta("allowProtectedMutation", true)
        .replaceWith(model.pos, model.pos + node.nodeSize, nextNode);
      try {
        tr.setSelection(NodeSelection.create(tr.doc, model.pos));
      } catch {
        // ignore selection fallback
      }
      editor.view.dispatch(tr);
      setOpenMenu(null);
    } catch {
      // invalid chartJson
    }
  };

  const deleteProtectedNode = () => {
    const node = editor.state.doc.nodeAt(model.pos);
    if (!node || node.type.name !== "protectedDocxObject") return;
    editor.view.dispatch(
      editor.state.tr
        .setMeta("allowProtectedMutation", true)
        .delete(model.pos, model.pos + node.nodeSize),
    );
    setOpenMenu(null);
  };

  const applyObjectWrap = (wrapVal: string) => {
    const tr = editor.state.tr;
    const res = setObjectWrapMode(tr, model.pos, wrapVal as ObjectWrapMode);
    if (!res.ok) return;
    try {
      if (model.interactionState === "selected") {
        tr.setSelection(NodeSelection.create(tr.doc, res.nextPos));
      }
    } catch {
      // ignore
    }
    editor.view.dispatch(tr);
    setOpenMenu(null);
  };

  const triggerShapeTextEdit = () => {
    const dom = editor.view.nodeDOM(model.pos);
    if (dom instanceof HTMLElement) {
      dom.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    }
  };

  const selectObjectFrame = () => {
    try {
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, model.pos)).scrollIntoView(),
      );
      editor.view.focus();
    } catch {
      // ignore
    }
  };

  const isEditing = model.interactionState === "editing";
  const currentNode = editor.state.doc.nodeAt(model.pos);

  // 封面页由「封面页」上下文 Ribbon 全权承载，不再弹出只读且无用的孤立「属性」浮条。
  if (model.kind === "coverPage") return null;

  const tocCanRefresh = model.kind === "tocBlock" && currentNode?.attrs.canRefresh !== false;
  const tocStale = model.kind === "tocBlock" && currentNode ? isTocStale(editor.state.doc, currentNode) : false;

  const renderPrimaryActions = () => {
    if (model.kind === "tocBlock") {
      return (
        <button
          type="button"
          className={`ed-obj-btn ed-obj-btn-text${tocStale ? " is-active" : ""}`}
          title={tocCanRefresh ? (tocStale ? "正文标题已变动，点击更新目录" : "按当前文档标题更新目录") : "受保护源目录暂不可自动刷新"}
          aria-label="更新目录"
          disabled={!tocCanRefresh}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            editor.commands.refreshTocBlocks({ pos: model.pos });
            setOpenMenu(null);
          }}
        >
          {tocStale ? "更新目录 •" : "更新目录"}
        </button>
      );
    }

    if (model.kind === "columnChart") {
      return (
        <>
          <button
            type="button"
            className="ed-obj-btn ed-obj-btn-text"
            title="编辑图表数据"
            aria-label="编辑图表数据"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => dispatchChartQuick("data", e.currentTarget)}
          >
            编辑数据
          </button>
          <button
            type="button"
            className="ed-obj-btn"
            title="图表元素（标题 / 图例 / 数据标签 / 网格线）"
            aria-label="图表元素"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => dispatchChartQuick("elements", e.currentTarget)}
          >
            ＋
          </button>
          <button
            type="button"
            className="ed-obj-btn"
            title="图表样式与配色"
            aria-label="图表样式与配色"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => dispatchChartQuick("style", e.currentTarget)}
          >
            ◐
          </button>
          <button
            type="button"
            className={`ed-obj-btn ed-obj-btn-text${openMenu === "wrap" ? " is-active" : ""}`}
            title="切换图表文字环绕方式"
            aria-label="对象环绕方式"
            aria-expanded={openMenu === "wrap"}
            aria-haspopup="menu"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "wrap" ? null : "wrap"))}
          >
            环绕
          </button>
        </>
      );
    }

    if (model.kind === "shape") {
      return (
        <>
          <button
            type="button"
            className="ed-obj-btn ed-obj-btn-text"
            title="双击或点击编辑形状内文字"
            aria-label="编辑形状文字"
            onMouseDown={(e) => e.preventDefault()}
            onClick={triggerShapeTextEdit}
          >
            文字
          </button>
          <button
            type="button"
            className={`ed-obj-btn${openMenu === "style" ? " is-active" : ""}`}
            title="快速切换填充与边框配色"
            aria-label="快速样式"
            aria-expanded={openMenu === "style"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "style" ? null : "style"))}
          >
            ◐
          </button>
          <button
            type="button"
            className={`ed-obj-btn ed-obj-btn-text${openMenu === "wrap" ? " is-active" : ""}`}
            title="切换形状文字环绕方式"
            aria-label="对象环绕方式"
            aria-expanded={openMenu === "wrap"}
            aria-haspopup="menu"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "wrap" ? null : "wrap"))}
          >
            环绕
          </button>
        </>
      );
    }

    if (model.kind === "protectedDocxObject" && model.isTextbox) {
      if (isEditing) {
        return (
          <button
            type="button"
            className="ed-obj-btn ed-obj-btn-subtle"
            title="选中文本框外框以缩放或移动（快捷键 Esc）"
            aria-label="选中文本框外框"
            onMouseDown={(e) => e.preventDefault()}
            onClick={selectObjectFrame}
          >
            框选
          </button>
        );
      }
      return (
        <>
          <button
            type="button"
            className={`ed-obj-btn ed-obj-btn-text${openMenu === "style" ? " is-active" : ""}`}
            title="快速切换文本框边框与背景"
            aria-label="文本框样式"
            aria-expanded={openMenu === "style"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "style" ? null : "style"))}
          >
            样式
          </button>
          <button
            type="button"
            className={`ed-obj-btn ed-obj-btn-text${openMenu === "wrap" ? " is-active" : ""}`}
            title="切换文本框文字环绕方式"
            aria-label="对象环绕方式"
            aria-expanded={openMenu === "wrap"}
            aria-haspopup="menu"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "wrap" ? null : "wrap"))}
          >
            环绕
          </button>
        </>
      );
    }

    if (model.kind === "protectedDocxObject" && !model.isTextbox) {
      const hasChartJson = Boolean(currentNode?.attrs.chartJson);
      return (
        <>
          <span
            className="ed-obj-badge"
            title={hasChartJson ? "该图表为复杂/扩展原生图型，当前只读保真，保存时字节级原样保留" : "该对象为原生受保护对象，保存时原样保留"}
          >
            {hasChartJson ? "只读保真图表" : "只读原样保留"}
          </span>
          {hasChartJson && (
            <button
              type="button"
              className="ed-obj-btn ed-obj-btn-text"
              title="转换为常规 2D 可编辑图表（将转为柱状图以便编辑数据与样式，可撤销）"
              aria-label="转为可编辑图表"
              onMouseDown={(e) => e.preventDefault()}
              onClick={convertProtectedChartToEditable}
            >
              转为可编辑图表
            </button>
          )}
          <button
            type="button"
            className={`ed-obj-btn ed-obj-btn-text${openMenu === "wrap" ? " is-active" : ""}`}
            title="切换对象文字环绕方式"
            aria-label="对象环绕方式"
            aria-expanded={openMenu === "wrap"}
            aria-haspopup="menu"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "wrap" ? null : "wrap"))}
          >
            环绕
          </button>
          <button
            type="button"
            className="ed-obj-btn ed-obj-btn-text"
            title="删除此受保护对象（可撤销）"
            aria-label="删除受保护对象"
            onMouseDown={(e) => e.preventDefault()}
            onClick={deleteProtectedNode}
          >
            删除
          </button>
        </>
      );
    }

    if (model.kind === "callout") {
      const activeBorder = String(currentNode?.attrs.borderColor ?? "#2563EB").toUpperCase();
      return (
        <span className="ed-obj-dots" role="group" aria-label="提示框类型">
          {CALLOUT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`ed-obj-dot${activeBorder === preset.borderColor ? " is-active" : ""}`}
              title={`切换为「${preset.label}」`}
              aria-label={`切换为${preset.label}提示框`}
              style={{ backgroundColor: preset.borderColor }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCalloutPreset(preset.borderColor, preset.bgColor)}
            />
          ))}
        </span>
      );
    }

    if (model.kind === "math") {
      const isBlock = currentNode?.attrs.display === "block";
      const latex = String(currentNode?.attrs.latex ?? "");
      return (
        <>
          {!model.readOnly && (
            <button
              type="button"
              className="ed-obj-btn ed-obj-btn-text"
              title="编辑公式"
              aria-label="编辑公式"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const dom = editor.view.nodeDOM(model.pos);
                const preview = dom instanceof HTMLElement ? dom.querySelector<HTMLElement>(".ed-math-render") : null;
                preview?.click();
              }}
            >
              编辑
            </button>
          )}
          {!model.readOnly && (
            <button
              type="button"
              className="ed-obj-btn ed-obj-btn-text"
              title={isBlock ? "切换为行内公式" : "切换为块级居中公式"}
              aria-label="切换公式显示模式"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (!currentNode || currentNode.type.name !== "math") return;
                const tr = editor.state.tr.setNodeMarkup(model.pos, undefined, {
                  ...currentNode.attrs,
                  display: isBlock ? "inline" : "block",
                });
                try {
                  tr.setSelection(NodeSelection.create(tr.doc, model.pos));
                } catch {
                  // ignore
                }
                editor.view.dispatch(tr);
              }}
            >
              {isBlock ? "行内" : "块级"}
            </button>
          )}
          <button
            type="button"
            className="ed-obj-btn ed-obj-btn-text"
            title="复制 LaTeX 源码"
            aria-label="复制 LaTeX"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              void navigator.clipboard?.writeText(mathClipboardText(latex, isBlock ? "block" : "inline"));
            }}
          >
            LaTeX
          </button>
          {!model.readOnly && (
            <button
              type="button"
              className="ed-obj-btn ed-obj-btn-danger"
              title="删除公式"
              aria-label="删除公式"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runOverflowAction("delete")}
            >
              ×
            </button>
          )}
        </>
      );
    }

    return null;
  };

  const hasOverflow =
    model.kind === "tocBlock"
    || (model.kind !== "math" && model.actions.length > 0);

  return (
    <div
      ref={barRef}
      className={`ed-object-toolbar${isEditing ? " is-editing" : ""}${position.flipped ? " is-flipped" : ""}`}
      style={{ top: position.top, left: position.left }}
      role="toolbar"
      aria-label="对象操作"
      data-object-kind={model.kind}
      data-interaction-state={model.interactionState}
    >
      {renderPrimaryActions()}

      {hasOverflow && (
        <>
          <span className="ed-obj-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ed-obj-btn ed-obj-more-trigger${openMenu === "more" ? " is-active" : ""}`}
            title="更多操作（上移、下移、复制、属性、删除）"
            aria-label="更多对象操作"
            aria-expanded={openMenu === "more"}
            aria-haspopup="menu"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((cur) => (cur === "more" ? null : "more"))}
          >
            ⋯
          </button>
        </>
      )}

      {openMenu === "style" && model.kind === "shape" && (
        <div className="ed-obj-popover" role="menu" aria-label="形状快速样式">
          <div className="ed-obj-swatch-row">
            {SHAPE_STYLE_QUICK.map((item) => (
              <button
                key={item.id}
                type="button"
                className="ed-obj-swatch"
                title={item.label}
                aria-label={item.label}
                style={{
                  backgroundColor: item.fill === "none" ? "#FFFFFF" : item.fill,
                  borderColor: item.stroke,
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyShapeStyle(item.fill, item.stroke)}
              />
            ))}
          </div>
        </div>
      )}

      {openMenu === "style" && model.kind === "protectedDocxObject" && model.isTextbox && (
        <div className="ed-obj-popover" role="menu" aria-label="文本框快速样式">
          {TEXTBOX_STYLE_QUICK.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyTextboxStyle(item.borderColor, item.bgColor, item.borderWidth)}
            >
              <span
                className="ed-obj-swatch-mini"
                style={{
                  backgroundColor: item.bgColor === "transparent" ? "#FFFFFF" : item.bgColor,
                  borderColor: item.borderColor === "transparent" ? "#CBD5E1" : item.borderColor,
                  borderStyle: item.borderWidth === "0px" ? "dashed" : "solid",
                }}
              />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}

      {openMenu === "wrap" && (
        <div className="ed-obj-popover" role="menu" aria-label="环绕方式选择">
          {OBJECT_WRAP_OPTIONS.map((opt) => {
            const curWrap = String(currentNode?.attrs.ooxmlWrap ?? "");
            return (
              <button
                key={opt.value || "inline"}
                type="button"
                role="menuitemradio"
                aria-checked={curWrap === opt.value}
                className={`ed-obj-menu-item${curWrap === opt.value ? " is-selected" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyObjectWrap(opt.value)}
              >
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {openMenu === "more" && hasOverflow && model.kind === "tocBlock" && (
        <div className="ed-obj-popover" role="menu" aria-label="更多目录操作">
          <button
            type="button"
            role="menuitem"
            className="ed-obj-menu-item"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor.commands.convertTocToManual(model.pos);
              setOpenMenu(null);
            }}
          >
            <span>转为手动目录</span>
          </button>
          <span className="ed-obj-menu-divider" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="ed-obj-menu-item is-danger"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const fresh = editor.state.doc.nodeAt(model.pos);
              if (fresh && fresh.type.name === "tocBlock") {
                editor.view.dispatch(editor.state.tr.delete(model.pos, model.pos + fresh.nodeSize));
              }
              setOpenMenu(null);
            }}
          >
            <span>删除目录</span>
          </button>
        </div>
      )}

      {openMenu === "more" && hasOverflow && model.kind !== "tocBlock" && (
        <div className="ed-obj-popover" role="menu" aria-label="更多对象操作">
          {model.actions
            .filter((action) => action.id !== "delete")
            .map((action) => (
              <button
                key={action.id}
                type="button"
                role="menuitem"
                className="ed-obj-menu-item"
                disabled={model.readOnly && Boolean(action.blockedWhenReadOnly)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => runOverflowAction(action.id)}
              >
                <span>{action.label}</span>
              </button>
            ))}
          {model.actions.some((action) => action.id === "delete") && (
            <>
              <span className="ed-obj-menu-divider" aria-hidden="true" />
              {model.actions
                .filter((action) => action.id === "delete")
                .map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    role="menuitem"
                    className="ed-obj-menu-item is-danger"
                    disabled={model.readOnly && Boolean(action.blockedWhenReadOnly)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => runOverflowAction(action.id)}
                  >
                    <span>{action.label}</span>
                  </button>
                ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
