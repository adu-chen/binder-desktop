import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * TableIdExtension（BDOCX-TABLE-AGENT-EDIT-01）。
 *
 * tableId 是编辑会话内的表格语义锚：代理 TableOperation 与表格 Diff 只可引用此 id，不能以
 * “第 N 个表”或单元格文本猜测目标。native_docx 导出不依赖 data-table-id 写回文档，因此重开会话会重新补发；
 * 旧会话的操作依靠 sessionVersion/contentHash 过期，不会跨会话错放。
 */
const tableIdPluginKey = new PluginKey("binderTableId");

function makeTableId() {
  return `table_${crypto.randomUUID()}`;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-002, BR-ED-DATA-007-DATA-ED-ED-EDIT-002
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-ED-DATA-007
 * term_ref: TERM-ED-001, TERM-ED-007
 * boundary: in=editorTableNode | out=stableTableIdAndDocxProtectedAttrs(sessionScopedAnchor,docxSurgicalPreserved)
 */
export const TableIdExtension = Extension.create({
  name: "tableId",

  addGlobalAttributes() {
    return [{
      types: ["table"],
      attributes: {
        tableId: {
          default: null,
          parseHTML: (element) => element.getAttribute("data-table-id"),
          renderHTML: (attrs) => attrs.tableId ? { "data-table-id": attrs.tableId } : {},
        },
        blockId: {
          default: null,
          parseHTML: (element) => element.getAttribute("data-block-id"),
          renderHTML: (attrs) => attrs.blockId ? { "data-block-id": attrs.blockId } : {},
        },
        docxIndex: {
          default: null,
          parseHTML: (element) => element.getAttribute("data-docx-index"),
          renderHTML: (attrs) =>
            attrs.docxIndex !== null && attrs.docxIndex !== undefined && attrs.docxIndex !== ""
              ? { "data-docx-index": String(attrs.docxIndex) }
              : {},
        },
        borderStyle: {
          default: null,
          parseHTML: (element) => {
            const v = element.getAttribute("data-binder-table-border");
            return v === "grid" || v === "horizontal" || v === "none" ? v : null;
          },
          renderHTML: (attrs) =>
            !attrs.ooxmlBorders && (attrs.borderStyle === "grid" || attrs.borderStyle === "horizontal" || attrs.borderStyle === "none")
              ? { "data-binder-table-border": String(attrs.borderStyle) }
              : {},
        },
      },
    }];
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      key: tableIdPluginKey,
      appendTransaction: (_transactions, _oldState, newState) => {
        const missing: { pos: number; isDuplicate: boolean }[] = [];
        const used = new Set<string>();
        newState.doc.descendants((node, pos) => {
          if (node.type.name !== "table") return;
          const id = typeof node.attrs.tableId === "string" ? node.attrs.tableId : "";
          const isDuplicate = Boolean(id && used.has(id));
          if (!id || isDuplicate) missing.push({ pos, isDuplicate });
          else used.add(id);
        });
        if (!missing.length) return null;
        const tr = newState.tr;
        for (const { pos, isDuplicate } of missing) {
          const node = tr.doc.nodeAt(pos);
          if (!node) continue;
          let id = makeTableId();
          while (used.has(id)) id = makeTableId();
          used.add(id);
          const nextAttrs = isDuplicate
            ? { ...node.attrs, tableId: id, docxIndex: null }
            : { ...node.attrs, tableId: id };
          tr.setNodeMarkup(pos, undefined, nextAttrs);
        }
        tr.setMeta("addToHistory", false);
        return tr;
      },
    })];
  },
});
