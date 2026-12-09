import { isHistoryTransaction } from "@tiptap/pm/history";
import { permitsProtectedTextChange, protectedRevisionDecision } from "./ProtectedDocxObject";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { mark as markTiming } from "../../../services/edTiming";

/**
 * BlockIdExtension（ED-EDIT · PI-FE-05）。
 * 为内容块（ContentBlock, TERM-ED-001）与容器块（ContainerBlock）赋稳定 blockId，
 * 是 diff 定位（DE）、@mention 引用锚（REF）与分页切分的统一定位基准（A-ED-M-T-01 §4）。
 * 生成算法：block_ + crypto.randomUUID()（§11.1 选型）。
 *
 * 审计修复（2026-07-25 · A+D 方案）：
 * - 引入"容器块"（orderedList/bulletList）与"内容块"两级分类
 * - 容器块获得 blockId 用于寻址，但在分页/投影中透明（其 listItem 子节点作为实际单元）
 * - 导出 isContentBlock / isContainerBlock / iterContentBlocks 供其他模块使用
 */

/** 内容块：直接包含内联内容，是分页/样式/光标定位的基本单元。 */
const CONTENT_BLOCK_TYPES = ["paragraph", "heading", "blockquote", "codeBlock", "listItem", "taskItem", "tableCell", "tableHeader", "protectedDocxObject"];

/** 容器块：包含其他块，对分页/投影透明但可寻址。 */
const CONTAINER_BLOCK_TYPES = ["orderedList", "bulletList", "taskList"];

/** 所有应获得 blockId 的块类型（内容块 + 容器块 + 富对象/分割块）。 */
const BINDER_BLOCK_TYPES = [
  ...CONTENT_BLOCK_TYPES,
  ...CONTAINER_BLOCK_TYPES,
  "table",
  "coverPage",
  "tocBlock",
  "shape",
  "columnChart",
  "callout",
  "math",
  "embeddedComponent",
  "horizontalRule",
];

/** 内容块类型集合（导出供其他模块使用）。 */
export const CONTENT_BLOCK_SET = new Set(CONTENT_BLOCK_TYPES);

/** 容器块类型集合（导出供其他模块使用）。 */
export const CONTAINER_BLOCK_SET = new Set(CONTAINER_BLOCK_TYPES);

/** 判断节点是否为内容块（内联内容承载者）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-347
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorNode | out=ContentBlockBoolean | does_not=own_decision
 */
export function isContentBlock(node: { type: { name: string } }): boolean {
  return CONTENT_BLOCK_SET.has(node.type.name);
}

/** 判断节点是否为容器块（块容器，分页透明）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-348
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorNode | out=ContainerBlockBoolean | does_not=own_decision
 */
export function isContainerBlock(node: { type: { name: string } }): boolean {
  return CONTAINER_BLOCK_SET.has(node.type.name);
}

/**
 * 展平遍历所有内容块。容器块（orderedList/bulletList）透明，
 * 其子 listItem 直接参与遍历序列。跳过非 binderBlock 节点。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-349
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDoc | out=ContentBlockIterable | does_not=own_decision
 */
export function iterContentBlocks(
  doc: { descendants: (cb: (node: { type: { name: string }; attrs: Record<string, unknown> }, pos: number) => boolean | void) => void },
  callback: (node: { type: { name: string }; attrs: Record<string, unknown> }, pos: number, flatIndex: number) => void,
): void {
  let flatIndex = 0;
  doc.descendants((node, pos) => {
    if (isContentBlock(node)) {
      callback(node, pos, flatIndex++);
      return false; // 内容块的子节点不重复遍历
    }
    if (isContainerBlock(node)) {
      return true; // 容器块自身不回调，但继续遍历其子节点
    }
    return true;
  });
}

/** 不透明 blockId 生成：`block_` + crypto.randomUUID()（A-ED-M-T-01 §11.1 选型记录，G-4 定档）。
 *  既有文档中的旧格式 id 依然有效——reconcile 只补缺/去重，不改既有唯一 id。 */
function genBlockId(): string {
  return `block_${crypto.randomUUID()}`;
}

/**
 * blockId 去重/补齐纯逻辑（BR-ED-DATA-001 核心，供 appendTransaction 与单测共用）。
 * 入参为文档顺序的当前 blockId 序列；返回等长修复序列：`null` = 既有且唯一，保持稳定不变；
 * `string` = 该位置 id 缺失或与前序重复，须改取的新唯一 id（不复用已出现 id、全序列唯一）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-509
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=EditorDoc | out=ReconciledBlockIds | effect=memory | does_not=own_db_truth
 */
export function reconcileBlockIds(
  ids: (string | null)[],
  gen: () => string = genBlockId,
): (string | null)[] {
  const seen = new Set<string>();
  const fixes: (string | null)[] = [];
  for (const id of ids) {
    if (id !== null && !seen.has(id)) {
      seen.add(id);
      fixes.push(null); // 既有且唯一 → 稳定保持
    } else {
      let nid = gen();
      while (seen.has(nid)) nid = gen(); // 不复用/不冲突
      seen.add(nid);
      fixes.push(nid); // 缺失或重复 → 新 id
    }
  }
  return fixes;
}

const blockIdPluginKey = new PluginKey("blockId");

const PARAGRAPH_STYLE_BLOCK_TYPES = ["paragraph", "heading", "blockquote"];

function extractRawStyleProp(el: Element, propName: string): string | null {
  const rawStyle = el.getAttribute("style");
  if (rawStyle) {
    const target = propName.toLowerCase();
    for (const part of rawStyle.split(";")) {
      const idx = part.indexOf(":");
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim().toLowerCase();
      if (key === target) {
        const val = part.slice(idx + 1).trim();
        if (val) return val;
      }
    }
  }
  const htmlEl = el as HTMLElement;
  const computed = htmlEl.style?.getPropertyValue?.(propName)?.trim();
  return computed || null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-001
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * term_ref: TERM-ED-001
 * boundary: in=editorBlockNode | out=stableBlockIdAndDocxIndexAttrs(unchangedOnEdit,invalidatedOnDeleteNoReuse,docxSurgicalPreserved)
 */
/// 内容块稳定 blockId 守则（BR-ED-DATA-001）：每个块创建即赋不透明 blockId；不删除该块的普通编辑
/// 不改变 blockId；块删除则其 id 失效不复用；分裂/复制产生的重复 id 由新块改取新 id（原块保持稳定）。
export const BlockIdExtension = Extension.create({
  name: "blockId",

  addGlobalAttributes() {
    return [
      { types: ["heading"], attributes: {
        tocBookmarks: {
          default: null,
          parseHTML: (el) => {
            try { return JSON.parse(el.getAttribute("data-docx-toc-bookmarks") ?? "null"); } catch { return null; }
          },
          renderHTML: (attrs) => attrs.tocBookmarks?.length ? { "data-docx-toc-bookmarks": JSON.stringify(attrs.tocBookmarks) } : {},
        },
      } },
      { types: ["hardBreak"], attributes: {
        docxPageBreak: { default: false, parseHTML: el => el.getAttribute("data-docx-page-break")==="1", renderHTML: a => a.docxPageBreak ? {"data-docx-page-break":"1"} : {} },
      } },
      {
        types: BINDER_BLOCK_TYPES,
        attributes: {
          keepNext: {default:null,parseHTML:el=>el.hasAttribute("data-layout-keep-next") ? el.getAttribute("data-layout-keep-next")==="1" : null,renderHTML:a=>a.keepNext===null?{}:{"data-layout-keep-next":a.keepNext?"1":"0"}},
          keepLines: {default:null,parseHTML:el=>el.hasAttribute("data-layout-keep-lines") ? el.getAttribute("data-layout-keep-lines")==="1" : null,renderHTML:a=>a.keepLines===null?{}:{"data-layout-keep-lines":a.keepLines?"1":"0"}},
          widowControl: {default:null,parseHTML:el=>el.hasAttribute("data-layout-widow-control") ? el.getAttribute("data-layout-widow-control")==="1" : null,renderHTML:a=>a.widowControl===null?{}:{"data-layout-widow-control":a.widowControl?"1":"0"}},
          layoutSection: { default: null, parseHTML: el => el.getAttribute("data-layout-section"), renderHTML: a => a.layoutSection ? {"data-layout-section": a.layoutSection} : {} },
          layoutSectionEnd: { default: null, parseHTML: el => el.getAttribute("data-layout-section-end"), renderHTML: a => a.layoutSectionEnd ? {"data-layout-section-end": a.layoutSectionEnd} : {} },
          pageBreakBefore: { default: null, parseHTML: el => (el.getAttribute("data-page-break-before") === "1" || el.getAttribute("data-page-break") === "before" || (el as HTMLElement).style.breakBefore === "page") ? "before" : null, renderHTML: a => a.pageBreakBefore ? {"data-page-break":"before"} : {} },
          blockId: {
            default: null,
            // 持久化到 DOM/序列化，使普通编辑期间 id 随节点稳定保留。
            parseHTML: (el) => el.getAttribute("data-block-id"),
            renderHTML: (attrs) =>
              attrs.blockId ? { "data-block-id": attrs.blockId } : {},
          },
          docxIndex: {
            default: null,
            // 原生 OOXML 块级手术式 Patch 锚点（DOCX-NATIVE-ENGINE-01）：记录来源 word/document.xml 顶层块序号。
            parseHTML: (el) => el.getAttribute("data-docx-index"),
            renderHTML: (attrs) =>
              attrs.docxIndex !== null && attrs.docxIndex !== undefined && attrs.docxIndex !== ""
                ? { "data-docx-index": String(attrs.docxIndex) }
                : {},
          },
          docxProtected: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-docx-protected"),
            renderHTML: (attrs) =>
              attrs.docxProtected ? { "data-docx-protected": String(attrs.docxProtected) } : {},
          },
          docxProtectedKind: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-docx-protected-kind"),
            renderHTML: (attrs) =>
              attrs.docxProtectedKind ? { "data-docx-protected-kind": String(attrs.docxProtectedKind) } : {},
          },
          binderAuthored: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-binder-authored"),
            renderHTML: (attrs) =>
              attrs.binderAuthored ? { "data-binder-authored": String(attrs.binderAuthored) } : {},
          },
        },
      },
      {
        types: ["horizontalRule"],
        attributes: {
          dataPageBreak: {
            default: null,
            parseHTML: (el) =>
              el.getAttribute("data-page-break")
              ?? (el.classList?.contains("ed-page-break") ? "1" : null),
            renderHTML: (attrs) =>
              attrs.dataPageBreak
                ? { "data-page-break": String(attrs.dataPageBreak), class: "ed-page-break" }
                : {},
          },
          borderBottom: {
            default: null,
            parseHTML: (el) =>
              extractRawStyleProp(el, "border-top") ?? extractRawStyleProp(el, "border-bottom"),
            renderHTML: (attrs) =>
              attrs.borderBottom
                ? { style: `border: none; border-top: ${String(attrs.borderBottom)}` }
                : {},
          },
        },
      },
      {
        types: PARAGRAPH_STYLE_BLOCK_TYPES,
        attributes: {
          docxStyleId: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-docx-style-id"),
            renderHTML: (attrs) =>
              attrs.docxStyleId ? { "data-docx-style-id": String(attrs.docxStyleId) } : {},
          },
          docxStyleRole: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-docx-style-role"),
            renderHTML: (attrs) =>
              attrs.docxStyleRole ? { "data-docx-style-role": String(attrs.docxStyleRole) } : {},
          },
          styleColor: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "color"),
            renderHTML: (attrs) =>
              attrs.styleColor ? { style: `color: ${attrs.styleColor}` } : {},
          },
          styleFontSize: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "font-size"),
            renderHTML: (attrs) =>
              attrs.styleFontSize ? { style: `font-size: ${attrs.styleFontSize}` } : {},
          },
          styleFontFamily: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "font-family"),
            renderHTML: (attrs) =>
              attrs.styleFontFamily ? { style: `font-family: ${attrs.styleFontFamily}` } : {},
          },
          lineHeight: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "line-height"),
            renderHTML: (attrs) =>
              attrs.lineHeight ? {
                style: `line-height: ${attrs.lineHeight}`,
                ...(String(attrs.lineHeight).endsWith("pt") ? { "data-docx-line-rule": "exact" } : {}),
              } : {},
          },
          marginTop: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "margin-top"),
            renderHTML: (attrs) =>
              attrs.marginTop ? { style: `margin-top: ${attrs.marginTop}` } : {},
          },
          marginBottom: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "margin-bottom"),
            renderHTML: (attrs) =>
              attrs.marginBottom ? { style: `margin-bottom: ${attrs.marginBottom}` } : {},
          },
          marginLeft: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "margin-left"),
            renderHTML: (attrs) =>
              attrs.marginLeft ? { style: `margin-left: ${attrs.marginLeft}` } : {},
          },
          marginRight: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "margin-right"),
            renderHTML: (attrs) =>
              attrs.marginRight ? { style: `margin-right: ${attrs.marginRight}` } : {},
          },
          textIndent: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "text-indent"),
            renderHTML: (attrs) =>
              attrs.textIndent ? { style: `text-indent: ${attrs.textIndent}` } : {},
          },
          backgroundColor: {
            default: null,
            parseHTML: (el) => extractRawStyleProp(el, "background-color"),
            renderHTML: (attrs) =>
              attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
          },
          borderBottom: {
            default: null,
            parseHTML: (el) => {
              const all = extractRawStyleProp(el, "border");
              if (all) return `all:${all}`;
              const top = extractRawStyleProp(el, "border-top");
              if (top) return `top:${top}`;
              const left = extractRawStyleProp(el, "border-left");
              if (left) return `left:${left}`;
              const right = extractRawStyleProp(el, "border-right");
              if (right) return `right:${right}`;
              return extractRawStyleProp(el, "border-bottom");
            },
            renderHTML: (attrs) => {
              const raw = attrs.borderBottom ? String(attrs.borderBottom) : "";
              if (!raw) return {};
              if (raw.startsWith("all:")) return { style: `border: ${raw.slice(4)}; padding: 4px 8px` };
              if (raw.startsWith("top:")) return { style: `border-top: ${raw.slice(4)}` };
              if (raw.startsWith("left:")) return { style: `border-left: ${raw.slice(5)}; padding-left: 8px` };
              if (raw.startsWith("right:")) return { style: `border-right: ${raw.slice(6)}; padding-right: 8px` };
              return { style: `border-bottom: ${raw}` };
            },
          },
          textAlignLast: {
            default: null,
            parseHTML: (el) =>
              el.getAttribute("data-align-distributed") === "1"
                ? "justify"
                : extractRawStyleProp(el, "text-align-last"),
            renderHTML: (attrs) =>
              attrs.textAlignLast
                ? {
                    "data-align-distributed": "1",
                    style: `text-align: justify; text-align-last: ${attrs.textAlignLast}; text-justify: inter-character`,
                  }
                : {},
          },

        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockIdPluginKey,
        // 普通编辑事务只允许修改原生对象中已识别的文字，保留原生结构及来源锚点。
        filterTransaction: (tr: Transaction, state) => {
          if (!tr.docChanged || tr.getMeta("allowProtectedMutation")) return true;
          const revisionTransaction = tr.getMeta(protectedRevisionDecision) === true || isHistoryTransaction(tr);
          const savingRevisions = this.editor.storage.protectedDocxObject?.savingRevisions;
          let runningDoc: PMNode = state.doc;
          for (const step of tr.steps) {
            const applied = step.apply(runningDoc);
            const nextDoc = applied.doc;
            if (!nextDoc) return false;
            const positions = step as unknown as { from?: number; to?: number; pos?: number };
            let protectedContentIntact = true;
            runningDoc.descendants((node, pos) => {
              if (!protectedContentIntact) return false;
              // Binder 自己插入的文本框不属于来源保护对象，允许整块删除/移动。
              if (node.attrs?.docxProtected !== "1" || node.attrs?.binderAuthored === "1") return true;
              const end = pos + node.nodeSize;
              const { from, to } = positions;
              if (typeof from === "number" && typeof to === "number") {
                if (from === to ? from > pos && from < end : from < end && to > pos) {
                  protectedContentIntact = !savingRevisions?.has(node.attrs.blockId) && from > pos && to < end
                    && permitsProtectedTextChange(node, nextDoc.nodeAt(step.getMap().map(pos)), revisionTransaction);
                }
              } else if (typeof positions.pos === "number" && positions.pos >= pos && positions.pos < end) {
                protectedContentIntact = false;
              }
              return false;
            });
            if (!protectedContentIntact) return false;
            runningDoc = nextDoc;
          }
          return true;
        },
        // 文档变更后补齐缺失 / 去重 blockId：缺失即赋新；重复（复制/分裂）令后出现者改取新 id，
        // 同时清除分裂/复制产生的副本上的 docxIndex / docxProtected，保证既有块唯一稳定。
        appendTransaction: (_transactions, _oldState, newState) => {
          markTiming("plugin:blockid:begin");
          // 收集文档顺序的块位置与当前 id，交纯逻辑 reconcileBlockIds 判定修复。
          const slots: { pos: number; id: string | null; isDuplicateId: boolean }[] = [];
          const seenIds = new Set<string>();
          newState.doc.descendants((node, pos) => {
            if (!BINDER_BLOCK_TYPES.includes(node.type.name)) return;
            const id: string | null = node.attrs.blockId ?? null;
            const isDuplicateId = id !== null && seenIds.has(id);
            if (id !== null) seenIds.add(id);
            slots.push({ pos, id, isDuplicateId });
          });
          const fixes = reconcileBlockIds(slots.map((s) => s.id));
          if (fixes.every((f) => f === null)) { markTiming("plugin:blockid:end"); return null; }
          const tr = newState.tr;
          fixes.forEach((newId, i) => {
            if (newId === null) return;
            const { pos, isDuplicateId } = slots[i];
            const node = tr.doc.nodeAt(pos);
            if (!node) return;
            const nextAttrs = isDuplicateId
              ? {
                  ...node.attrs,
                  blockId: newId,
                  docxIndex: null,
                  ...(node.type.name === "heading" ? { tocBookmarks: null } : {}),
                  layoutSectionEnd: null,
                  layoutSection: null,
                  docxProtected: null,
                  docxProtectedKind: null,
                }
              : { ...node.attrs, blockId: newId };
            tr.setNodeMarkup(pos, undefined, nextAttrs);
          });
          tr.setMeta("allowProtectedMutation", true);
          tr.setMeta("addToHistory", false); // id 维护不进撤销栈
          // 系统回填标记：onUpdate 的纵深守卫可据此忽略「仅由系统补齐触发」的更新。
          tr.setMeta("edSystemAnnotation", true);
          markTiming("plugin:blockid:end");
          return tr;
        },
      }),
    ];
  },
});
