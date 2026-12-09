/**
 * 分节归属补全：把版面元数据里的 sections 映射到打开侧没带 `layoutSection` 的节点上。
 *
 * 打开链有两条：投影装载（Rust 已按 docxIndex 写 layoutSection）与 HTML 装载
 * （恢复已保存会话时用）。旧会话 HTML 可能不含 `data-layout-section`，分页就会把整篇当成
 * 一节，表现为错页与大片空白。这里按 docxIndex 兜底补齐，两条路径结果一致。
 */
import type { Editor } from "@tiptap/core";

export interface LayoutSectionLike {
  id: string;
  startIndex: number;
  endIndex?: number | null;
}

/** 返回补齐的节点数；没有需要补的就完全不碰文档。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-403
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxLayoutMetrics | out=AnnotatedLayoutSections | does_not=own_decision
 */
export function annotateLayoutSections(
  editor: Editor,
  sections: LayoutSectionLike[] | undefined | null,
): number {
  if (!sections?.length) return 0;
  const pending: Array<{ pos: number; attrs: Record<string, unknown> }> = [];
  editor.state.doc.descendants((node, pos) => {
    // 只有真实带来源锚点的节点才补：合成节点（列表容器、表格外层）docxIndex 为 null，
    // 而 Number(null) === 0 会把它们错当成第 0 块，导致分页多出分节边界。
    const anchor = node.attrs.docxIndex;
    if (anchor === null || anchor === undefined || anchor === "") return;
    const index = Number(anchor);
    if (!Number.isInteger(index) || node.attrs.layoutSection) return;
    const section = sections.find(
      (item) => index >= item.startIndex && index <= (item.endIndex ?? Number.MAX_SAFE_INTEGER),
    );
    if (!section) return;
    pending.push({
      pos,
      attrs: {
        ...node.attrs,
        layoutSection: section.id,
        ...(section.endIndex === index ? { layoutSectionEnd: "1" } : {}),
      },
    });
  });
  if (!pending.length) return 0;
  // 位置从后往前改，避免前面的节点变更导致后面的 pos 失效。
  let tr = editor.state.tr;
  for (const item of pending.reverse()) {
    tr = tr.setNodeMarkup(item.pos, undefined, item.attrs);
  }
  if (!tr.docChanged) return 0;
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta("edSystemAnnotation", true));
  return pending.length;
}

export interface LayoutDiagnostic {
  totalBlocks: number;
  sections: Array<{ id: string; startIndex: number; endIndex: number | null }>;
  /** 每个分节实际落到多少个节点上（含嵌套节点）。 */
  blockCounts: Record<string, number>;
  /** 没有任何分节归属的顶层块数。 */
  missing: number;
}

/** 分页诊断：把版面分节与实际节点归属放在一起看，确认索引是否对得上。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-404
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxLayoutMetrics | out=LayoutDiagnostic | does_not=own_decision
 */
export function layoutDiagnostic(
  editor: Editor,
  sections: LayoutSectionLike[] | undefined | null,
): LayoutDiagnostic {
  const blockCounts: Record<string, number> = {};
  let missing = 0;
  editor.state.doc.descendants((node) => {
    const id = node.attrs.layoutSection;
    if (typeof id === "string" && id) blockCounts[id] = (blockCounts[id] ?? 0) + 1;
  });
  editor.state.doc.forEach((node) => {
    if (!node.attrs.layoutSection) missing += 1;
  });
  return {
    totalBlocks: editor.state.doc.childCount,
    sections: (sections ?? []).map((section) => ({
      id: section.id,
      startIndex: section.startIndex,
      endIndex: section.endIndex ?? null,
    })),
    blockCounts,
    missing,
  };
}
