import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import {
  activeImageSnapshot,
  deleteActiveImage,
  moveActiveImage,
} from "../../services/edImageOps";
import { setObjectWrapMode, type ObjectWrapMode } from "../../services/edObjectCommands";
import { ContextMenu, type ContextMenuEntry } from "../ui/ContextMenu";
import { decodeFnPlotSpecFromAlt, IMAGE_CROP_MODE_EVENT } from "./extensions/ResizableImage";
import { parseVisualDiagramSpec, type VisualDiagramSpec } from "./VisualDiagramDialog";

const WRAP_OPTIONS = [
  { value: "", label: "嵌入型" },
  { value: "square-left", label: "四周靠左" },
  { value: "square-right", label: "四周靠右" },
  { value: "topBottom", label: "上下型" },
  { value: "behind", label: "衬于文字下方" },
  { value: "front", label: "浮于文字上方" },
] as const;

function selectedImageElement(editor: Editor): HTMLElement | null {
  const snapshot = activeImageSnapshot(editor);
  if (!snapshot) return null;
  const dom = editor.view.nodeDOM(snapshot.imagePos);
  const element = dom instanceof HTMLElement ? dom : dom?.parentElement;
  const imageView = element?.matches(".ed-img-view")
    ? element
    : element?.closest(".ed-img-view");
  return imageView instanceof HTMLElement ? imageView : null;
}

interface ImageControlView {
  anchor: HTMLElement;
  imagePos: number;
  blockId: string | null;
  standalone: boolean;
  moveDirections: Array<"up" | "down">;
  wrap: string;
  fnPlotSpec: string | null;
  visualSpec: VisualDiagramSpec | null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-001-RB-ED-ED-EDIT-024, BR-ED-DATA-003-RB-ED-ED-EDIT-024
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-ED-DATA-003
 * boundary: in=SelectedImageNodeAndImageNodeView | out=ImageAnchoredTemporaryControls(editAltOrResetWidthOrSetStandaloneParagraphAlignmentOrDocumentFlowMoveOrDelete)
 */
export function ImageMoveControls({
  editor,
  enabled = true,
  onProperties,
  onEditFunctionPlot,
  onEditVisualDiagram,
}: {
  editor: Editor | null;
  enabled?: boolean;
  onProperties?: (pos: number) => void;
  onEditFunctionPlot?: (pos: number, specJson: string) => void;
  onEditVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void;
}) {
  const [view, setView] = useState<ImageControlView | null>(null);
  const [openMenu, setOpenMenu] = useState<"wrap" | "more" | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  // 图片右键（CTX-MENU-01）：删除图片快捷入口（stopPropagation 避免冒泡到编辑器右键）。
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  const update = useCallback(() => {
    if (!enabled || !editor) {
      setView(null);
      return;
    }
    const snapshot = activeImageSnapshot(editor);
    const anchor = selectedImageElement(editor);
    const attributes = (editor as Partial<Editor>).getAttributes?.("image") ?? {};
    const altStr = typeof attributes.alt === "string" ? attributes.alt : null;
    const fnPlotSpec =
      (typeof attributes.fnPlotSpec === "string" && attributes.fnPlotSpec)
      || decodeFnPlotSpecFromAlt(altStr);
    const visualSpec = fnPlotSpec
      ? null
      : parseVisualDiagramSpec(attributes.visualKind, attributes.visualSpec, altStr);
    setView(snapshot && anchor
      ? {
          anchor,
          imagePos: snapshot.imagePos,
          blockId: snapshot.blockId,
          standalone: snapshot.standalone,
          moveDirections: snapshot.moveDirections,
          wrap: typeof attributes.ooxmlWrap === "string" ? attributes.ooxmlWrap : "",
          fnPlotSpec,
          visualSpec,
        }
      : null);
  }, [editor, enabled]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (controlsRef.current && e.target instanceof Node && controlsRef.current.contains(e.target)) return;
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
    if (!editor || !enabled) {
      setView(null);
      return;
    }
    let frame = 0;
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    editor.on("selectionUpdate", schedule);
    editor.on("transaction", schedule);
    editor.view.dom.addEventListener("pointerup", schedule);
    editor.view.dom.addEventListener("keyup", schedule);
    editor.view.dom.addEventListener("focusin", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      editor.off("selectionUpdate", schedule);
      editor.off("transaction", schedule);
      editor.view.dom.removeEventListener("pointerup", schedule);
      editor.view.dom.removeEventListener("keyup", schedule);
      editor.view.dom.removeEventListener("focusin", schedule);
    };
  }, [editor, enabled, update]);

  if (!view) return null;

  const move = (direction: "up" | "down") => {
    setOpenMenu(null);
    moveActiveImage(editor, direction);
    requestAnimationFrame(update);
  };
  const remove = () => {
    setOpenMenu(null);
    if (deleteActiveImage(editor)) setView(null);
    else requestAnimationFrame(update);
  };
  const setWrap = (wrapVal: string) => {
    setOpenMenu(null);
    if (editor?.state?.doc?.nodeAt && editor.state.tr && editor.view?.dispatch) {
      const tr = editor.state.tr;
      const res = setObjectWrapMode(tr, view.imagePos, wrapVal as ObjectWrapMode);
      if (res.ok) {
        try {
          tr.setSelection(NodeSelection.create(tr.doc, res.nextPos));
        } catch {
          // ignore
        }
        editor.view.dispatch(tr);
        requestAnimationFrame(update);
        return;
      }
    }
    editor?.chain().focus().updateAttributes("image", { ooxmlWrap: wrapVal || null }).run();
    requestAnimationFrame(update);
  };
  const enterCrop = () => {
    setOpenMenu(null);
    window.dispatchEvent(
      new CustomEvent(IMAGE_CROP_MODE_EVENT, { detail: { pos: view.imagePos, active: true } }),
    );
  };
  // 图片右键（CTX-MENU-01）：提供「删除图片」。
  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setCtxMenu({ x: event.clientX, y: event.clientY });
  };
  const ctxMenuItems: ContextMenuEntry[] | null = ctxMenu
    ? [{ type: "item", id: "delete", label: "删除图片", danger: true, onSelect: remove }]
    : null;
  const moveHint = view.standalone ? undefined : "混排文字中的行内图片不能按块移动";
  const isFnPlot = Boolean(view.fnPlotSpec);
  const isVisual = Boolean(view.visualSpec);

  return createPortal(
    <div
      ref={controlsRef}
      className="ed-image-move-controls"
      role="group"
      aria-label="图片操作"
      data-block-id={view.blockId ?? undefined}
      data-standalone={view.standalone ? "true" : "false"}
      data-image-subtype={isFnPlot ? "functionPlot" : isVisual ? "visualDiagram" : "image"}
      onContextMenu={onContextMenu}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {isFnPlot && onEditFunctionPlot && view.fnPlotSpec ? (
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="编辑函数图像参数与样式"
          title="重新打开函数图像编辑器修改表达式、范围与线条样式"
          onClick={() => onEditFunctionPlot(view.imagePos, view.fnPlotSpec!)}
        >
          编辑函数
        </button>
      ) : isVisual && onEditVisualDiagram && view.visualSpec ? (
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="编辑图示"
          title="打开图示编辑器修改源码或结构"
          onClick={() => onEditVisualDiagram(view.imagePos, view.visualSpec!)}
        >
          编辑图示
        </button>
      ) : (
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="裁剪图片"
          title="在画布上拖拽裁剪图片四边"
          onClick={enterCrop}
        >
          裁剪
        </button>
      )}

      <button
        type="button"
        className={`ed-obj-btn ed-obj-btn-text${openMenu === "wrap" ? " is-active" : ""}`}
        aria-label="图片环绕方式"
        title="切换文字环绕方式"
        aria-expanded={openMenu === "wrap"}
        aria-haspopup="menu"
        onClick={() => setOpenMenu((cur) => (cur === "wrap" ? null : "wrap"))}
      >
        环绕
      </button>

      <span className="ed-obj-sep" aria-hidden="true" />
      <button
        type="button"
        className={`ed-obj-btn ed-obj-more-trigger${openMenu === "more" ? " is-active" : ""}`}
        aria-label="更多图片操作"
        title="更多操作（上移、下移、属性、删除）"
        aria-expanded={openMenu === "more"}
        aria-haspopup="menu"
        onClick={() => setOpenMenu((cur) => (cur === "more" ? null : "more"))}
      >
        ⋯
      </button>

      {openMenu === "wrap" && (
        <div className="ed-obj-popover" role="menu" aria-label="环绕方式选择">
          {WRAP_OPTIONS.map((opt) => (
            <button
              key={opt.value || "inline"}
              type="button"
              role="menuitemradio"
              aria-checked={view.wrap === opt.value}
              className={`ed-obj-menu-item${view.wrap === opt.value ? " is-selected" : ""}`}
              onClick={() => setWrap(opt.value)}
            >
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}

      {openMenu === "more" && (
        <div className="ed-obj-popover" role="menu" aria-label="更多图片操作">
          <button
            type="button"
            role="menuitem"
            className="ed-obj-menu-item"
            aria-label="图片上移一块"
            title={moveHint ?? "图片上移一块"}
            disabled={!view.moveDirections.includes("up")}
            onClick={() => move("up")}
          >
            <span>上移</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ed-obj-menu-item"
            aria-label="图片下移一块"
            title={moveHint ?? "图片下移一块"}
            disabled={!view.moveDirections.includes("down")}
            onClick={() => move("down")}
          >
            <span>下移</span>
          </button>
          {onProperties && (
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              aria-label="图片属性与裁剪"
              onClick={() => {
                setOpenMenu(null);
                onProperties(view.imagePos);
              }}
            >
              <span>对象属性</span>
            </button>
          )}
          <span className="ed-obj-menu-divider" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="ed-obj-menu-item is-danger"
            aria-label="删除图片"
            onClick={remove}
          >
            <span>删除图片</span>
          </button>
        </div>
      )}

      {ctxMenu && ctxMenuItems && (
        <ContextMenu items={ctxMenuItems} x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)} />
      )}
    </div>,
    view.anchor,
  );
}
