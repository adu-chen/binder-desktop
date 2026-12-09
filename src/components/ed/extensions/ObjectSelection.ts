/**
 * 统一对象选中模型（ED-X-R-06 #6b）。
 *
 * 目标：表格/图片/封面/目录/受保护对象共用一套"选中对象"的入口，避免各对象自建快捷键。
 * 本切片只提供两个动作：
 *   - Esc：从对象内部把选区提升为"整对象选中"（NodeSelection）；
 *   - selectObject：命令式选中最近的祖先对象（供浮动条/右键菜单调用）。
 * 删除、复制、上移下移等动作不在此实现，由注册表（edObjectActions）与后续切片接入。
 */
import { Extension } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { isEditorObject, objectKindOf, toolbarActionsFor, type ObjectAction, type ObjectKind } from "../../../services/edObjectActions";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    objectSelection: {
      /** 选中包含当前光标的最近对象节点；没有则返回 false。 */
      selectNearestObject: () => ReturnType;
    };
  }
}

/** 找到包含 pos 的最近对象节点（含 pos 本身）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-438
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDocAndPos | out=EnclosingObjectOrNull | does_not=own_decision
 */
export function findEnclosingObject(
  doc: PMNode,
  pos: number,
): { pos: number; node: PMNode } | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  if ($pos.nodeAfter?.isAtom && isEditorObject($pos.nodeAfter.type.name)) {
    return { pos: $pos.pos, node: $pos.nodeAfter };
  }
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node && isEditorObject(node.type.name)) {
      return { pos: $pos.before(depth), node };
    }
  }
  return null;
}

export const ObjectSelection = Extension.create({
  name: "objectSelection",

  addCommands() {
    return {
      selectNearestObject:
        () =>
        ({ state, view }) => {
          const found = findEnclosingObject(state.doc, state.selection.from);
          if (!found) return false;
          const selection = NodeSelection.create(state.doc, found.pos);
          view.dispatch(state.tr.setSelection(selection).scrollIntoView());
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Escape: () => {
        const { state, view } = this.editor;
        if (state.selection instanceof NodeSelection) return false;
        const found = findEnclosingObject(state.doc, state.selection.from);
        if (!found) return false;
        view.dispatch(
          state.tr
            .setSelection(NodeSelection.create(state.doc, found.pos))
            .scrollIntoView(),
        );
        return true;
      },
    };
  },
});

export type ObjectInteractionState = "selected" | "editing";

export interface ObjectToolbarModel {
  pos: number;
  kind: ObjectKind;
  readOnly: boolean;
  /** 容器选中态（NodeSelection）vs 内部文本编辑态（光标在文本框/提示框内部）。 */
  interactionState: ObjectInteractionState;
  /** 仅用于区分受保护节点中的可编辑文本框。 */
  isTextbox?: boolean;
  actions: ObjectAction[];
}

/** 当前选区的浮动条模型：区分容器选中态与内部编辑态，支持整对象选中（NodeSelection）及光标位于提示框/文本框内部。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-439
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SelectedObjectState | out=ObjectToolbarModel | does_not=own_decision
 */
export function objectToolbarModel(state: EditorState): ObjectToolbarModel | null {
  const selection = state.selection;
  if (selection instanceof NodeSelection) {
    const kind = objectKindOf(selection.node.type.name);
    if (!kind) return null;
    const isUserAuthoredTextbox =
      kind === "protectedDocxObject"
      && (selection.node.attrs?.binderAuthored === "1" || selection.node.attrs?.docxProtectedKind === "textbox");
    const readOnly =
      kind === "coverPage"
      || kind === "tocBlock"
      || (kind === "math" && Boolean(selection.node.attrs?.sourceReadOnly))
      || ((kind === "protectedDocxObject" || Boolean(selection.node.attrs?.docxProtected)) && !isUserAuthoredTextbox);
    return {
      pos: selection.from,
      kind,
      readOnly,
      interactionState: "selected",
      isTextbox: isUserAuthoredTextbox || undefined,
      actions: toolbarActionsFor(kind, { readOnly }),
    };
  }
  const found = findEnclosingObject(state.doc, selection.from);
  if (!found) return null;
  const kind = objectKindOf(found.node.type.name);
  if (kind !== "callout" && kind !== "protectedDocxObject") return null;
  const isUserAuthoredTextbox =
    kind === "protectedDocxObject"
    && (found.node.attrs?.binderAuthored === "1" || found.node.attrs?.docxProtectedKind === "textbox");
  if (kind === "protectedDocxObject" && !isUserAuthoredTextbox) return null;
  return {
    pos: found.pos,
    kind,
    readOnly: false,
    interactionState: "editing",
    isTextbox: isUserAuthoredTextbox || undefined,
    actions: toolbarActionsFor(kind, { readOnly: false }),
  };
}
