/**
 * 对象能力注册表（ED-X-R-06 #6 的前置）：声明每类"对象节点"支持哪些动作与属性。
 *
 * 目的：工具栏、浮动条、右键菜单、属性面板都从同一处取能力，避免各自硬编码；
 * 后续"统一对象选中模型"在此基础上接入。本模块只做声明与查询，不执行任何编辑。
 */

export type ObjectKind =
  | "table"
  | "shape"
  | "columnChart"
  | "callout"
  | "image"
  | "math"
  | "coverPage"
  | "tocBlock"
  | "protectedDocxObject";

export type ObjectActionId =
  | "moveUp"
  | "moveDown"
  | "delete"
  | "duplicate"
  | "selectAll"
  | "properties";

export interface ObjectAction {
  id: ObjectActionId;
  label: string;
  /** 只读对象（受保护/来源锁定）不可执行的动作用它标记。 */
  blockedWhenReadOnly?: boolean;
}

const ACTIONS: Record<ObjectActionId, ObjectAction> = {
  moveUp: { id: "moveUp", label: "上移", blockedWhenReadOnly: true },
  moveDown: { id: "moveDown", label: "下移", blockedWhenReadOnly: true },
  delete: { id: "delete", label: "删除", blockedWhenReadOnly: true },
  duplicate: { id: "duplicate", label: "复制一份", blockedWhenReadOnly: true },
  selectAll: { id: "selectAll", label: "选中整表" },
  properties: { id: "properties", label: "对象属性" },
};

/** 每种对象可用的动作（顺序即展示顺序）。 */
const KIND_ACTIONS: Record<ObjectKind, ObjectActionId[]> = {
  shape: ["moveUp", "moveDown", "duplicate", "delete", "properties"],
  columnChart: ["moveUp", "moveDown", "duplicate", "delete", "properties"],
  callout: ["moveUp", "moveDown", "duplicate", "delete", "properties"],
  table: ["selectAll", "moveUp", "moveDown", "duplicate", "delete", "properties"],
  image: ["moveUp", "moveDown", "duplicate", "delete", "properties"],
  math: ["delete"],
  coverPage: ["properties"],
  tocBlock: ["properties"],
  protectedDocxObject: ["moveUp", "moveDown", "duplicate", "delete", "properties"],
};

const KIND_BY_NODE: Record<string, ObjectKind> = {
  table: "table",
  shape: "shape",
  columnChart: "columnChart",
  callout: "callout",
  image: "image",
  math: "math",
  coverPage: "coverPage",
  tocBlock: "tocBlock",
  protectedDocxObject: "protectedDocxObject",
};

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-312
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NodeTypeName | out=ObjectKindOrNull | does_not=own_decision
 */
export function objectKindOf(nodeTypeName: string): ObjectKind | null {
  return KIND_BY_NODE[nodeTypeName] ?? null;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-313
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NodeTypeName | out=EditorObjectBoolean | does_not=own_decision
 */
export function isEditorObject(nodeTypeName: string): boolean {
  return objectKindOf(nodeTypeName) !== null;
}

export interface ActionContext {
  /** 只读对象：动作过滤掉会改动文档的项。 */
  readOnly?: boolean;
}

/** 返回该对象当前可执行的动作列表。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-314
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ObjectKindAndContext | out=ObjectActionList | does_not=own_decision
 */
export function actionsForObject(
  kind: ObjectKind,
  context: ActionContext = {},
): ObjectAction[] {
  const ids = KIND_ACTIONS[kind] ?? [];
  return ids
    .map((id) => ACTIONS[id])
    .filter((action) => !(context.readOnly && action.blockedWhenReadOnly));
}

/** 诊断：列出全部对象类型与其动作（供工具栏/面板接入时对照）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-315
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoInput | out=ObjectActionMatrix | does_not=own_decision
 */
export function objectActionMatrix(): Array<{ kind: ObjectKind; actions: ObjectActionId[] }> {
  return (Object.keys(KIND_ACTIONS) as ObjectKind[]).map((kind) => ({
    kind,
    actions: [...KIND_ACTIONS[kind]],
  }));
}

/** 浮动条可执行的动作（含对象属性面板入口，DOCX2-OBJECT-INTERACTION-FIX-01）。 */
const TOOLBAR_ACTIONS: ObjectActionId[] = ["selectAll", "moveUp", "moveDown", "duplicate", "delete", "properties"];

/** 选中对象时浮动条应显示的动作；只读受保护对象不展示浮动条动作。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-316
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ObjectKindAndContext | out=ToolbarActionList | does_not=own_decision
 */
export function toolbarActionsFor(kind: ObjectKind, context: ActionContext = {}): ObjectAction[] {
  if (context.readOnly) return [];
  return actionsForObject(kind, context).filter((action) => TOOLBAR_ACTIONS.includes(action.id));
}

/** 右键菜单动作：不重复"整表选中"（右键时已定位到对象），保留属性入口。 */
const CONTEXT_ACTIONS: ObjectActionId[] = ["moveUp", "moveDown", "duplicate", "delete", "properties"];

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-317
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ObjectKindAndContext | out=ContextActionList | does_not=own_decision
 */
export function contextActionsFor(kind: ObjectKind, context: ActionContext = {}): ObjectAction[] {
  return actionsForObject(kind, context).filter((action) => CONTEXT_ACTIONS.includes(action.id));
}
