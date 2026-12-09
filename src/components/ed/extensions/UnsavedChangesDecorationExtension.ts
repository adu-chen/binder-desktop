import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { computeAddedRanges, type UnsavedChangeItem } from "../unsavedChangesModel";

/**
 * 未保存改动行内绿增装饰扩展（与 Agent DiffDecorationExtension 完全独立）：
 * - 块级仅作基线比对与定位依据，前端绝不染整块，仅对真正新增/改写的行内片段施加 Decoration.inline 绿增底色；
 * - 不修改文档模型、不阻挡编辑（X-FORBID-005）。
 */
export const unsavedChangesKey = new PluginKey<DecorationSet>("unsavedChangesHighlight");

export interface UnsavedInlineRange {
  id: string;
  from: number;
  to: number;
  focused: boolean;
}

export interface UnsavedHighlightMeta {
  enabled: boolean;
  ranges: UnsavedInlineRange[];
}

export interface DocUnsavedChangeEntry {
  item: UnsavedChangeItem;
  blockKey: string;
  blockPos: number;
  blockEndPos: number;
  beforeText: string;
  isNewBlock: boolean;
  inlineRanges: Array<{ from: number; to: number }>;
}

/**
 * @GOV
 * codes:    BR-ED-STATE-002-EFFECT-ED-ED-DECOR-521
 * type:     EFFECT
 * chain:    ED-DECOR
 * rules:    BR-ED-STATE-002
 * boundary: in=EditorAndUnsavedState | out=UnsavedHighlightsApplied | effect=memory | does_not=own_db_truth
 */
export function applyUnsavedHighlights(view: EditorView, payload: UnsavedHighlightMeta): void {
  if (view.isDestroyed) return;
  view.dispatch(view.state.tr.setMeta(unsavedChangesKey, payload));
}

function blockKeyForNode(node: PMNode, ordinal: number): string {
  const id = typeof node.attrs?.blockId === "string" ? node.attrs.blockId.trim() : "";
  return id || `ord:${ordinal}`;
}

/** 采集已保存文档的块级基线快照（blockKey → 纯文本内容）。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-002-QUERY-ED-ED-DECOR-462
 * type:     QUERY
 * chain:    ED-DECOR
 * rules:    BR-ED-STATE-002
 * boundary: in=EditorDoc | out=SavedBlockBaseline | does_not=own_db_truth
 */
export function collectSavedBlockBaseline(doc: PMNode): Map<string, string> {
  const map = new Map<string, string>();
  let ord = 0;
  doc.descendants((node) => {
    if (!node.isTextblock) return true;
    ord += 1;
    map.set(blockKeyForNode(node, ord), node.textContent);
    return false;
  });
  return map;
}

/**
 * 将 textblock 内部纯文本偏移 [start, end) 精确映射到 ProseMirror 文档坐标区间列表，
 * 自动跳过内联原子节点（如公式/图片/硬换行）避免跨节点偏移漂移。
 */
function mapTextRangeToDocRanges(
  blockNode: PMNode,
  blockStartPos: number,
  start: number,
  end: number,
): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let textOffset = 0;
  blockNode.descendants((child, relPos) => {
    if (!child.isText || !child.text) {
      if (child.isLeaf && !child.isText) {
        const leafText = child.textContent;
        textOffset += leafText.length;
      }
      return true;
    }
    const len = child.text.length;
    const segStart = textOffset;
    const segEnd = textOffset + len;
    const overlapStart = Math.max(start, segStart);
    const overlapEnd = Math.min(end, segEnd);
    if (overlapEnd > overlapStart) {
      const from = blockStartPos + 1 + relPos + (overlapStart - segStart);
      const to = blockStartPos + 1 + relPos + (overlapEnd - segStart);
      out.push({ from, to });
    }
    textOffset = segEnd;
    return false;
  });
  return out;
}

/** 比对当前编辑器文档与已保存基线，生成逐处未保存改动条目与精确行内绿增区间。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-002-QUERY-ED-ED-DECOR-463
 * type:     QUERY
 * chain:    ED-DECOR
 * rules:    BR-ED-STATE-002
 * boundary: in=EditorDocAndBaseline | out=DocUnsavedChanges | does_not=own_db_truth
 */
export function computeDocUnsavedChanges(
  doc: PMNode,
  baseline: Map<string, string>,
): { entries: DocUnsavedChangeEntry[]; totalAddedChars: number } {
  const entries: DocUnsavedChangeEntry[] = [];
  let totalAddedChars = 0;
  let ord = 0;

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    ord += 1;
    const key = blockKeyForNode(node, ord);
    const afterText = node.textContent;
    const hasBaseline = baseline.has(key);
    const beforeText = baseline.get(key) ?? "";

    if (hasBaseline && beforeText === afterText) return false;
    if (!afterText.trim() && !beforeText.trim()) return false;

    const addedTextRanges = computeAddedRanges(beforeText, afterText);
    const inlineRanges: Array<{ from: number; to: number }> = [];
    const addedSnippets: string[] = [];
    let addedCharCount = 0;

    for (const r of addedTextRanges) {
      const slice = afterText.slice(r.start, r.end);
      addedCharCount += slice.replace(/\s+/g, "").length;
      if (slice.trim()) addedSnippets.push(slice.trim());
      inlineRanges.push(...mapTextRangeToDocRanges(node, pos, r.start, r.end));
    }

    // 仅删字无新增的改动不标行内绿增，但仍可列入改动清单支持跳转与还原
    totalAddedChars += addedCharCount;
    const typeLabel =
      node.type.name === "heading"
        ? `标题 H${node.attrs?.level ?? 1}`
        : node.type.name === "codeBlock"
          ? "代码块"
          : `段落 #${ord}`;
    const preview =
      addedSnippets.length > 0
        ? addedSnippets.join(" … ").slice(0, 64)
        : beforeText.trim()
          ? `（已删改原内容：${beforeText.trim().slice(0, 32)}）`
          : "（内容改动）";

    entries.push({
      item: {
        id: key,
        locationLabel: typeLabel,
        addedText: preview,
        addedCharCount,
        revertable: true,
      },
      blockKey: key,
      blockPos: pos,
      blockEndPos: pos + node.nodeSize,
      beforeText,
      isNewBlock: !hasBaseline,
      inlineRanges,
    });
    return false;
  });

  return { entries, totalAddedChars };
}

export const UnsavedChangesDecorationExtension = Extension.create({
  name: "unsavedChangesDecoration",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: unsavedChangesKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(unsavedChangesKey) as UnsavedHighlightMeta | undefined;
            if (!meta) {
              return tr.docChanged ? prev.map(tr.mapping, tr.doc) : prev;
            }
            if (!meta.enabled || meta.ranges.length === 0) {
              return DecorationSet.empty;
            }
            const maxPos = Math.max(1, newState.doc.content.size);
            const decos: Decoration[] = [];
            for (const r of meta.ranges) {
              const from = Math.max(0, Math.min(maxPos, r.from));
              const to = Math.max(from, Math.min(maxPos, r.to));
              if (to <= from) continue;
              decos.push(
                Decoration.inline(from, to, {
                  class: r.focused ? "ed-unsaved-ins is-focused" : "ed-unsaved-ins",
                }),
              );
            }
            return DecorationSet.create(newState.doc, decos);
          },
        },
        props: {
          decorations(state) {
            return unsavedChangesKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
