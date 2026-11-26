import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { objectToolbarModel, type ObjectToolbarModel } from "./extensions/ObjectSelection";
import { deleteObject, duplicateObject, moveObject } from "../../services/edObjectCommands";

interface ObjectFloatingToolbarProps {
  editor: Editor | null;
  /** 浮动条相对视口的定位；容器使用 position: fixed。 */
  onProperties: (pos: number) => void;
}

/** 选中对象时出现在对象上方的浮动条（ED-X-R-06 #6c）。动作来自对象能力注册表。 */
export function ObjectFloatingToolbar({ editor, onProperties }: ObjectFloatingToolbarProps) {
  const [model, setModel] = useState<ObjectToolbarModel | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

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
        const coords = editor.view.coordsAtPos(next.pos);
        setPosition({ top: coords.top - 44, left: coords.left });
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

  // 图片与表格已分别由 ImageMoveControls / TableMoveControls 承担专用浮动条，避免双浮动条重叠
  if (!editor || !model || !position || model.kind === "image" || model.kind === "table") return null;

  const run = (action: string) => {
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

  return (
    <div className="ed-object-toolbar" style={{ top: position.top, left: position.left }} role="toolbar" aria-label="对象操作">
      {model.actions.map((action) => (
        <button
          key={action.id}
          type="button"
          title={action.label}
          disabled={model.readOnly && Boolean(action.blockedWhenReadOnly)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run(action.id)}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
