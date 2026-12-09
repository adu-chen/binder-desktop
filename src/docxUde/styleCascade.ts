import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import type { ParagraphStylePatch } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-DATA-ED-ED-EDIT-137, BR-ED-DATA-007-DATA-ED-ED-EDIT-137
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003, BR-ED-DATA-007
 * boundary: in=SourcePmBlockNodeAndOptionalStyleRegistry | out=InheritedAttrsTriStatePatchedAttrsAndOwnVsEffectiveView | does_not=mutate_state_or_access_dom
 */

/** 段落替换时自动继承的 22 项排版与 OOXML 属性。 */
export const INHERITED_PARAGRAPH_ATTR_KEYS = [
  "ooxmlStyleId",
  "docxStyleId",
  "docxStyleRole",
  "ooxmlRawPPr",
  "docxIndex",
  "textAlign",
  "textAlignLast",
  "lineHeight",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "textIndent",
  "backgroundColor",
  "borderBottom",
  "keepNext",
  "keepLines",
  "widowControl",
  "pageBreakBefore",
  "ooxmlNumId",
  "ooxmlIlvl",
  "ooxmlTabs",
  "layoutSection",
  "layoutSectionEnd",
] as const;

/** 仅用于视觉排版、插入相邻段落时可安全继承的属性（不复制 docxIndex / layoutSectionEnd / ooxmlOriginalXml）。 */
const SIBLING_SAFE_PARAGRAPH_ATTR_KEYS = new Set<string>([
  "ooxmlStyleId",
  "docxStyleId",
  "docxStyleRole",
  "textAlign",
  "textAlignLast",
  "lineHeight",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "textIndent",
  "backgroundColor",
  "borderBottom",
  "keepNext",
  "keepLines",
  "widowControl",
  "ooxmlTabs",
  "layoutSection",
]);

/** 从来源块抽取自动继承属性（区分 `replace` 原位继承 与 `insert_sibling` 相邻块继承）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-358
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=StyleCascadeInput | out=InheritedParagraphAttrs | does_not=own_decision
 */
export function extractInheritedParagraphAttrs(
  sourceNode: PMNode,
  mode: "replace" | "insert_sibling",
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const attrs = sourceNode.attrs ?? {};
  for (const key of INHERITED_PARAGRAPH_ATTR_KEYS) {
    if (mode === "insert_sibling" && !SIBLING_SAFE_PARAGRAPH_ATTR_KEYS.has(key)) continue;
    const val = attrs[key];
    if (val !== undefined && val !== null) {
      out[key] = Array.isArray(val) ? [...val] : val;
    }
  }
  if (mode === "replace" && typeof attrs.blockId === "string" && attrs.blockId) {
    out.blockId = attrs.blockId;
  }
  return out;
}

/**
 * 提取块内主导字符样式（仅当块内所有非空文本 Run 共享同一组 Mark 时返回，避免把局部高亮误扩展到整段）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-359
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=StyleCascadeInput | out=DominantRunMarks | does_not=own_decision
 */
export function extractDominantRunMarks(sourceNode: PMNode): readonly Mark[] {
  let shared: readonly Mark[] | null = null;
  let allSame = true;
  sourceNode.forEach((child) => {
    if (!child.isText || !child.text) return;
    if (shared === null) {
      shared = child.marks;
    } else if (
      shared.length !== child.marks.length
      || shared.some((m, idx) => !m.eq(child.marks[idx]))
    ) {
      allSame = false;
    }
  });
  return allSame && shared ? shared : [];
}

const PARAGRAPH_PATCH_KEYS: ReadonlyArray<keyof ParagraphStylePatch> = [
  "ooxmlStyleId",
  "docxStyleId",
  "textAlign",
  "textAlignLast",
  "lineHeight",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "textIndent",
  "backgroundColor",
  "borderBottom",
  "keepNext",
  "keepLines",
  "widowControl",
  "pageBreakBefore",
  "ooxmlNumId",
  "ooxmlIlvl",
  "ooxmlTabs",
];

/** 将三态 `ParagraphStylePatch` 合并到块属性（`null` 清除自有覆盖恢复样式继承，`undefined` 保持不动）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-360
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ParagraphAttrsAndPatch | out=PatchedParagraphAttrs | does_not=own_decision
 */
export function applyParagraphStylePatch(
  currentAttrs: Record<string, unknown>,
  patch: ParagraphStylePatch,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...currentAttrs };
  let mutated = false;
  for (const key of PARAGRAPH_PATCH_KEYS) {
    if (!(key in patch) || patch[key] === undefined) continue;
    next[key] = patch[key];
    mutated = true;
  }
  // F-B03: 样式发生变化时同时清除字节透传快照与旧 ooxmlRawPPr，确保 pmToDocxPatch 写出新样式而非回放旧 pPr
  if (mutated) {
    if ("ooxmlOriginalXml" in next) next.ooxmlOriginalXml = null;
    if ("ooxmlRawPPr" in next) next.ooxmlRawPPr = null;
  }
  return next;
}

export interface StyleRegistryCascadeEntry {
  styleId: string;
  basedOn?: string;
  paragraph?: Record<string, unknown>;
  run?: Record<string, unknown>;
}

export interface ResolvedBlockStyleView {
  styleId: string | null;
  /** 仅该节点自身显式覆写的自有属性（可安全落盘，绝不混入继承值）。 */
  own: Record<string, unknown>;
  /** 来自 `styles.xml` 继承链的级联属性（仅作只读展示参考）。 */
  inherited: Record<string, unknown>;
  /** 最终视觉生效属性（`inherited` 被 `own` 覆盖后的结果）。 */
  effective: Record<string, unknown>;
}

const OWN_VISUAL_STYLE_KEYS = [
  "textAlign",
  "textAlignLast",
  "lineHeight",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "textIndent",
  "backgroundColor",
  "borderBottom",
  "keepNext",
  "keepLines",
  "widowControl",
  "pageBreakBefore",
] as const;

/**
 * 严格分离块的 `own`（自有覆写）与 `effective`（级联生效）样式，
 * 防止代理把继承样式误写回内联属性导致文档样式体系扁平化。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-361
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BlockAndCascade | out=EffectiveBlockStyle | does_not=own_decision
 */
export function resolveEffectiveBlockStyle(
  node: PMNode,
  styleRegistry?: ReadonlyMap<string, StyleRegistryCascadeEntry>,
): ResolvedBlockStyleView {
  const attrs = node.attrs ?? {};
  const styleId =
    (typeof attrs.ooxmlStyleId === "string" && attrs.ooxmlStyleId)
    || (typeof attrs.docxStyleId === "string" && attrs.docxStyleId)
    || null;

  const own: Record<string, unknown> = {};
  for (const key of OWN_VISUAL_STYLE_KEYS) {
    const val = attrs[key];
    if (val !== undefined && val !== null) {
      own[key] = val;
    }
  }

  const inherited: Record<string, unknown> = {};
  if (styleId && styleRegistry) {
    const chain: StyleRegistryCascadeEntry[] = [];
    const visited = new Set<string>();
    let curId: string | undefined = styleId;
    while (curId && !visited.has(curId)) {
      visited.add(curId);
      const entry = styleRegistry.get(curId);
      if (!entry) break;
      chain.push(entry);
      curId = entry.basedOn;
    }
    // 从根父样式到当前样式逐层叠加
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const p = chain[i].paragraph;
      if (p) Object.assign(inherited, p);
    }
  }

  return {
    styleId,
    own,
    inherited,
    effective: { ...inherited, ...own },
  };
}
