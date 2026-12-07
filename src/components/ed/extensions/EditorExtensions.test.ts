/** @vitest-environment jsdom */
import { DOMSerializer } from "@tiptap/pm/model";
import { describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { NodeSelection } from "@tiptap/pm/state";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { buildEditorExtensions } from "./index";
import { PaginationExtension, paginationKey } from "./Pagination";
import { BlockIdExtension, reconcileBlockIds } from "./BlockIdExtension";
import { findEnclosingObject } from "./ObjectSelection";
import { toolbarActionsFor } from "../../../services/edObjectActions";
import { deleteObject, duplicateObject, moveObject, updateObjectAttrs } from "../../../services/edObjectCommands";
import { moveTableRow, moveTableRowTo } from "../../../services/edTableCommands";
import { Callout } from "./Callout";
import { CoverPage } from "./CoverPage";
import { TocBlock, extractTocEntries } from "./TocBlock";
import { resolveTocHeading } from "../../../documentLayout/tocNavigation";
import { MathNode } from "./MathNode";
import { TableIdExtension } from "./TableIdExtension";
import { runUdeTransactionOnEditor } from "../../../docxUde/adapters";
import {
  selectDecorations,
  selectPreviewWidgets,
  type BlockRef,
  type GreenReviewValue,
} from "./DiffDecorationExtension";
import type { GreenReviewState } from "../../../store/deStore";
import { parseFontSize, renderFontSize } from "./FontSize";
import { reconcileImageIds } from "./ImageIdExtension";
import { imageCssLengthToPx, ResizableImage } from "./ResizableImage";
import {
  TableCellShading,
  normalizeTableCellShading,
  parseTableCellShading,
  renderTableCellShading,
} from "./TableCellShading";
import { MARKDOWN_RICH_FIXTURE } from "../markdown/markdownFixtures";
import {
  inspectMarkdownSource,
  normalizeMarkdownSemantic,
  parseMarkdownForEditing,
  parseMarkdownToJSON,
  serializeMarkdownDocument,
} from "../markdown/markdownCodec";

// Migrated intact from src/components/ed/extensions/BlockIdExtension.test.ts
{
// 确定性 id 生成器（注入，避免时间戳/随机）。
function seqGen() {
  let n = 0;
  return () => `n${++n}`;
}

// covers: BR-ED-DATA-001
// 稳定 blockId 守则：既有唯一 id 稳定不变；缺失补新；复制/分裂的重复 id 令后者改取新 id；新 id 不复用。
describe("BlockIdExtension · reconcileBlockIds (BR-ED-DATA-001)", () => {
  it("既有且唯一的 id 全部保持稳定（返回 null=不改）", () => {
    expect(reconcileBlockIds(["a", "b", "c"], seqGen())).toEqual([null, null, null]);
  });

  it("缺失（null）的块补发新 id", () => {
    expect(reconcileBlockIds(["a", null, "c"], seqGen())).toEqual([null, "n1", null]);
  });

  it("重复 id（复制/分裂）：首个保持稳定，后出现者改取新 id", () => {
    // 第二个 "a" 为重复 → 改新；第一个 "a" 稳定
    expect(reconcileBlockIds(["a", "a"], seqGen())).toEqual([null, "n1"]);
  });

  it("新 id 不复用既有 id、全序列唯一", () => {
    const out = reconcileBlockIds([null, null, "x"], seqGen());
    const finalIds = ["a-placeholder"]; // 占位，下方按规则核验
    void finalIds;
    // 两个新 id 互不相同，且不等于既有 "x"
    expect(out[0]).not.toBe(out[1]);
    expect(out).not.toContain("x");
    expect(out[2]).toBeNull(); // 既有 x 稳定
  });

  it("生成 id 与既有冲突时跳过重取（不复用）", () => {
    // gen 先吐 "x"（与既有冲突）应被跳过，改取下一个
    let i = 0;
    const collidingGen = () => (i++ === 0 ? "x" : "y");
    const out = reconcileBlockIds(["x", null], collidingGen);
    expect(out[0]).toBeNull(); // 既有 x 稳定
    expect(out[1]).toBe("y"); // 跳过冲突的 "x"，取 "y"
  });

  it("真实 TipTap schema 保留 data-docx-index 与 data-docx-protected，并在块分裂复制时清除副本上的 docxIndex", () => {
    const editor = new Editor({
      extensions: [
        StarterKit,
        Table,
        TableRow,
        TableHeader,
        TableCell,
        BlockIdExtension,
        TableIdExtension,
      ],
      content:
        '<p data-block-id="b_0" data-docx-index="0">首段</p>' +
        '<p data-block-id="b_1" data-docx-index="1" data-docx-protected="1">[复杂对象]</p>' +
        '<table data-block-id="b_2" data-table-id="table_1" data-docx-index="2"><tbody><tr><td><p data-block-id="b_3">单元格</p></td></tr></tbody></table>',
    });
    const initialHtml = editor.getHTML();
    expect(initialHtml).toContain('data-docx-index="0"');
    expect(initialHtml).toContain('data-docx-index="1"');
    expect(initialHtml).toContain('data-docx-protected="1"');
    expect(initialHtml).toContain('data-docx-index="2"');

    // 模拟段落分裂/复制：插入一个与 b_0 具有相同 blockId 和 docxIndex 的副本段落
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      attrs: { blockId: "b_0", docxIndex: "0", docxProtected: "1" },
      content: [{ type: "text", text: "分裂出的新段" }],
    });

    const paragraphs: { blockId: string | null; docxIndex: string | null; text: string }[] = [];
    editor.state.doc.forEach((node) => {
      if (node.type.name === "paragraph") {
        paragraphs.push({
          blockId: node.attrs.blockId,
          docxIndex: node.attrs.docxIndex,
          text: node.textContent,
        });
      }
    });
    expect(paragraphs[0]).toMatchObject({ blockId: "b_0", docxIndex: "0", text: "首段" });
    const splitCopy = paragraphs.find((p) => p.text === "分裂出的新段");
    expect(splitCopy).toBeDefined();
    expect(splitCopy?.blockId).not.toBe("b_0");
    expect(splitCopy?.docxIndex).toBeNull();
    editor.destroy();
  });

  it("真实 TipTap schema 保留原生 DOCX 样式元数据与段落富排版属性（Title/Heading/行高/缩进/底纹/分页符）", () => {
    const editor = new Editor({
      extensions: [
        StarterKit,
        BlockIdExtension,
      ],
      content:
        '<p data-block-id="b_0" data-docx-index="0" data-docx-style-id="Title" data-docx-style-role="title" style="font-size: 28pt; font-family: \'等线 Light\'">新文档</p>' +
        '<h1 data-block-id="b_1" data-docx-index="1" data-docx-style-id="1" style="color: #0F4761; font-size: 20pt; line-height: 1.5; margin-top: 12pt; margin-bottom: 6pt">新文档</h1>' +
        '<p data-block-id="b_2" data-docx-index="2" data-page-break="before" style="text-indent: 2em; margin-left: 24pt; background-color: #FEFCE8; border-bottom: 1px solid #cbd5e1">正文段落</p>',
    });
    const fixedSpacing = editor.schema.nodes.paragraph.create({ lineHeight: "12pt" });
    const xmlDoc = editor.schema.nodes.doc.create(null, [fixedSpacing, editor.state.doc.child(1)]);
    const serialized = DOMSerializer.fromSchema(editor.schema).serializeFragment(xmlDoc.content);
    expect(serialized.querySelector("p")?.getAttribute("data-docx-line-rule")).toBe("exact");
    expect(serialized.querySelector("h1")?.hasAttribute("data-docx-line-rule")).toBe(false);
    const h1Attrs = editor.state.doc.child(1).attrs;
    expect(h1Attrs.docxStyleId).toBe("1");
    expect(h1Attrs.styleColor).toBe("#0F4761");
    expect(h1Attrs.styleFontSize).toBe("20pt");
    expect(h1Attrs.lineHeight).toBe("1.5");
    expect(h1Attrs.marginTop).toBe("12pt");
    expect(h1Attrs.marginBottom).toBe("6pt");

    const p2Attrs = editor.state.doc.child(2).attrs;
    expect(p2Attrs.pageBreakBefore).toBe("before");
    expect(p2Attrs.textIndent).toBe("2em");
    expect(p2Attrs.marginLeft).toBe("24pt");
    expect(p2Attrs.backgroundColor).toBe("#FEFCE8");

    const html = editor.getHTML();
    expect(html).toContain('data-docx-style-id="Title"');
    expect(html).toContain('data-docx-style-role="title"');
    expect(html).toContain('font-size: 28pt');
    expect(html).toContain('color: rgb(15, 71, 97)');
    expect(html).toContain('font-size: 20pt');
    expect(html).toContain('line-height: 1.5');
    expect(html).toContain('margin-top: 12pt');
    expect(html).toContain('margin-bottom: 6pt');
    expect(html).toContain('data-page-break="before"');
    expect(html).toContain('text-indent: 2em');
    expect(html).toContain('margin-left: 24pt');
    expect(html).toContain('background-color: rgb(254, 252, 232)');
    expect(html).toContain('border-bottom: 1px solid rgb(203, 213, 225)');
    editor.destroy();
  });

  it("BlockIdExtension filterTransaction 拦截对 docxProtected=1 节点的直改/删改，放行相邻插入/整篇替换/授权事务，去重时清除保护属性", () => {
    const editor = new Editor({
      extensions: [StarterKit, BlockIdExtension],
      content:
        '<p data-block-id="b0">前段</p>' +
        '<p data-block-id="b1" data-docx-index="1" data-docx-protected="1" data-docx-protected-kind="sdt">[复杂对象]</p>' +
        '<p data-block-id="b2">后段</p>',
    });

    let protectedFrom = -1;
    let protectedSize = 0;
    editor.state.doc.forEach((node, pos) => {
      if (node.attrs.blockId === "b1") {
        protectedFrom = pos;
        protectedSize = node.nodeSize;
      }
    });
    expect(protectedFrom).toBeGreaterThan(0);
    const protectedTo = protectedFrom + protectedSize;

    // 1. 严格落在受保护节点内部的插入被拦截
    editor.view.dispatch(editor.state.tr.insertText("擅改", protectedFrom + 2, protectedFrom + 2));
    expect(editor.state.doc.child(1).textContent).toBe("[复杂对象]");

    // 2. 重叠或删除受保护节点的事务被拦截
    editor.view.dispatch(editor.state.tr.delete(protectedFrom, protectedTo));
    expect(editor.state.doc.childCount).toBe(3);

    // 3. 紧邻受保护节点外部（后段内）的插入放行
    const afterPos = protectedTo + 1;
    editor.view.dispatch(editor.state.tr.insertText("新", afterPos, afterPos));
    expect(editor.state.doc.child(2).textContent).toContain("新");

    // 4. 重复 blockId（复制/分裂）在 appendTransaction 去重时清零 docxIndex/docxProtected/docxProtectedKind
    const dupTr = editor.state.tr.insert(
      editor.state.doc.content.size,
      editor.state.schema.nodes.paragraph.create(
        { blockId: "b1", docxIndex: "1", docxProtected: "1", docxProtectedKind: "sdt" },
        [editor.state.schema.text("复制受保护段")],
      ),
    );
    dupTr.setMeta("allowProtectedMutation", true);
    editor.view.dispatch(dupTr);
    const copyNode = editor.state.doc.child(3);
    expect(copyNode.textContent).toBe("复制受保护段");

    // 5. UDE 整文档事务在含 docxProtected=1 的活跃 Editor 上放行写入并支持 runs 别名
    const udeRes = runUdeTransactionOnEditor(editor, {
      commitMode: "apply",
      operations: [
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "paragraph",
            blockId: "b_p_ude_live",
            runs: [{ text: "UDE 追加受保护文档段落" }],
          } as unknown as import("../../../docxUde/types").BlockInsertSpec,
        },
      ],
    });
    expect(udeRes.ok).toBe(true);
    expect(editor.state.doc.lastChild?.attrs?.blockId).toBe("b_p_ude_live");
    expect(editor.state.doc.lastChild?.textContent).toBe("UDE 追加受保护文档段落");
    expect(copyNode.attrs.blockId).not.toBe("b1");
    expect(copyNode.attrs.docxIndex).toBeNull();
    expect(copyNode.attrs.docxProtected).toBeNull();
    expect(copyNode.attrs.docxProtectedKind).toBeNull();
    // 原受保护节点保持完整属性
    expect(editor.state.doc.child(1).attrs).toMatchObject({
      blockId: "b1",
      docxIndex: "1",
      docxProtected: "1",
      docxProtectedKind: "sdt",
    });

    // 5. allowProtectedMutation 元数据放行定向维护；setContent 整篇替换放行
    const authTr = editor.state.tr.insertText("授权", protectedFrom + 1, protectedFrom + 1);
    authTr.setMeta("allowProtectedMutation", true);
    editor.view.dispatch(authTr);
    expect(editor.state.doc.child(1).textContent).toContain("授权");

    editor.commands.selectAll();
    editor.commands.deleteSelection();
    expect(editor.state.doc.child(1).attrs.docxProtected).toBe("1");
    editor.chain().setMeta("allowProtectedMutation", true).setContent('<p data-block-id="b_new">整篇替换后</p>').run();
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.getText()).toContain("整篇替换后");
    editor.destroy();

    const partial = new Editor({
      extensions: buildEditorExtensions(),
      content: '<div data-block-id="hybrid" data-docx-index="0" data-docx-protected="1" data-docx-protected-kind="revision" data-docx-text-layout="1">'
        + '<p data-docx-protected-line="1"><span data-docx-text-slot="0">正文</span><span data-docx-locked-run="insert" data-docx-revision-id="2">修订</span></p></div>'
        + '<p data-block-id="chart" data-docx-index="1" data-docx-protected="1" data-docx-protected-kind="chart">图表</p>'
        + '<div data-block-id="box" data-docx-index="2" data-docx-protected="1" data-docx-protected-kind="textbox" data-docx-text-layout="1" style="width:200pt">'
        + '<p data-docx-protected-line="1"><span data-docx-text-slot="0">框内文字</span></p></div>',
    });
    expect(partial.state.doc.firstChild?.type.name, JSON.stringify(partial.getJSON())).toBe("protectedDocxObject");
    const shell = () => partial.state.doc.firstChild!;
    expect(shell().childCount, JSON.stringify(partial.getJSON())).toBe(1);
    const editAt = 4;
    partial.view.dispatch(partial.state.tr.insertText("新", editAt));
    expect(shell().firstChild!.firstChild!.textContent).toBe("正新文");
    const revisionAt = 2 + shell().firstChild!.firstChild!.nodeSize + 1;
    partial.view.dispatch(partial.state.tr.insertText("禁止", revisionAt));
    expect(shell().firstChild!.lastChild!.textContent).toBe("修订");
    expect(partial.getHTML()).toContain('data-docx-text-slot="0">正新文</span>');
    partial.commands.setTextSelection({ from: editAt, to: editAt + 1 });
    expect(partial.view.serializeForClipboard(partial.state.selection.content()).text).toBe("新");
    partial.commands.undo();
    expect(shell().textContent).toBe("正文修订");
    partial.commands.redo();
    expect(shell().textContent).toBe("正新文修订");
    partial.commands.setNodeSelection(0);
    partial.commands.deleteSelection();
    expect(shell().attrs.blockId).toBe("hybrid");
    const chart = partial.view.nodeDOM(shell().nodeSize) as HTMLElement;
    chart.querySelector<HTMLElement>(".ed-protected-object-body")!.click();
    expect(partial.state.selection).toBeInstanceOf(NodeSelection);
    expect(chart.classList.contains("ed-protected-object-selected")).toBe(true);
    const revision = () => partial.view.dom.querySelector<HTMLElement>('[data-docx-revision-id="2"]')!;
    const choose = (label: string) => {
      revision().click();
      Array.from(partial.view.dom.querySelectorAll<HTMLButtonElement>(".ed-docx-revision-actions button"))
        .find((button) => button.textContent === label)!.click();
    };
    choose("接受修订");
    expect(revision().dataset.docxRevisionDecision).toBe("accept");
    expect(revision().hasAttribute("contenteditable")).toBe(false);
    partial.view.dispatch(partial.state.tr.insertText("改", revisionAt));
    expect(revision().textContent).toBe("改修订");
    partial.commands.undo();
    expect(revision().textContent).toBe("修订");
    partial.commands.undo();
    expect(revision().dataset.docxRevisionDecision).toBeUndefined();
    partial.commands.redo();
    expect(revision().dataset.docxRevisionDecision).toBe("accept");
    partial.commands.undo();
    choose("拒绝修订");
    expect(revision().dataset.docxRevisionDecision).toBe("reject");
    expect(revision().hidden).toBe(true);
    partial.commands.undo();
    expect(revision().textContent).toBe("修订");
    const edge = partial.view.dom.querySelector<HTMLButtonElement>(".ed-textbox-edge-left")!;
    edge.click();
    expect(partial.state.selection).toBeInstanceOf(NodeSelection);
    expect((partial.state.selection as NodeSelection).node.attrs.blockId).toBe("box");
    expect(edge.closest(".ed-protected-object")!.classList.contains("ed-protected-object-selected")).toBe(true);
    partial.destroy();
  });

  it("Callout / CoverPage / TocBlock / MathNode / Pagination HR / Table colgroup 扩展往返与离线 NodeView 交互正常（无原生系统弹窗）", () => {
    const promptSpy = vi.spyOn(window, "prompt");
    const element = document.createElement("div");
    document.body.append(element);

    const editor = new Editor({
      element,
      extensions: buildEditorExtensions(),
      content:
        '<div data-type="toc" data-toc-title="目录" data-max-level="2" data-entries-json=\'[{"level":1,"text":"旧条目"}]\'></div>' +
        '<h1>第一章 实测标题</h1>' +
        '<div data-type="callout" data-border-color="#C00000" data-bg-color="#FEF2F2" data-docx-index="3"><p>警示正文</p></div>' +
        '<hr data-page-break="1" class="ed-page-break">' +
        '<table><colgroup><col style="width: 120px"><col style="width: 240px"><col style="width: 80px"></colgroup><tbody><tr><td colspan="2"><p>跨列格</p></td><td><p>末格</p></td></tr></tbody></table>',
    });

    let openDocChanged = 0;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) openDocChanged += 1;
    });

    // TocBlock 打开文档仅静态呈现，不触发 docChanged 造成假脏态
    expect(openDocChanged).toBe(0);
    expect(element.querySelector(".ed-toc-list")?.textContent).toContain("旧条目");

    // 通过统一命令刷新目录（已收敛至「目录工具」上下文栏与快捷浮条）
    editor.commands.refreshTocBlocks();
    expect(element.querySelector(".ed-toc-list")?.textContent).toContain("第一章 实测标题");
    expect(element.querySelector(".ed-toc-list")?.textContent).not.toContain("旧条目");

    // 切换目录级别并测试 extractTocEntries
    editor.commands.refreshTocBlocks({ pos: 0, maxLevel: 1 });
    expect(extractTocEntries(editor.state.doc, 1)).toMatchObject([{ level: 1, text: "第一章 实测标题" }]);

    // 分页符 HR 与表格 <colgroup><col> 列宽映射
    const htmlAfterOpen = editor.getHTML();
    expect(htmlAfterOpen).toContain('data-page-break="1"');
    expect(htmlAfterOpen).toContain('class="ed-page-break"');
    const tableNode = editor.state.doc.child(4);
    expect(tableNode.type.name).toBe("table");
    const firstRow = tableNode.child(0);
    expect(firstRow.child(0).attrs.colwidth).toEqual([120, 240]);
    expect(firstRow.child(1).attrs.colwidth).toEqual([80]);

    // CoverPage 插入与内联表单更新（无系统弹窗，绝不注入“等线 Light”，且禁止重复插入多个封面页）
    expect(editor.commands.insertCoverPage({
      title: "年度报告",
      subtitle: "原生引擎版",
      author: "研发组",
      date: "2026-11-09",
    })).toBe(true);
    expect(editor.commands.insertCoverPage({ title: "重复封面" })).toBe(false);
    expect(element.querySelectorAll(".ed-cover-page")).toHaveLength(1);
    const coverTitle = element.querySelector<HTMLElement>(".ed-cover-page-paper h1")!;
    expect(coverTitle.textContent).toBe("年度报告");
    expect(coverTitle.closest('[contenteditable="false"]')).toBeNull();
    expect(element.querySelector(".ed-cover-page input")).toBeNull();
    const firstLine = editor.state.doc.firstChild!.firstChild!;
    editor.view.dispatch(editor.state.tr.insertText("年度总结终稿", 2, 2 + firstLine.content.size));
    expect(editor.getHTML()).toContain('data-title="年度总结终稿"');
    expect(element.querySelector(".ed-cover-page-paper h1")?.textContent).toBe("年度总结终稿");
    expect(editor.getHTML()).not.toContain("等线 Light");

    // Callout 命令插入与边框/底纹往返（把光标移至文档末尾，避免覆盖封面页选区）
    editor.commands.focus("end");
    expect(editor.commands.insertCalloutBox({ borderColor: "#2563EB", bgColor: "#EFF6FF", text: "补充说明" })).toBe(true);
    expect(editor.getHTML()).toContain('data-type="callout"');
    expect(editor.getHTML()).toContain("补充说明");

    // 公式离线渲染，编辑提交保留显示模式并进入文档历史。
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "公式：" }],
    });
    editor.commands.focus("end");
    expect(editor.commands.insertMathNode({ latex: "a^2 + b^2 = c^2", display: "block" })).toBe(true);
    const mathPreview = element.querySelector(".ed-math-render") as HTMLElement;
    expect(mathPreview.querySelector(".katex")).toBeTruthy();
    expect(mathPreview.hidden).toBe(false);
    expect(mathPreview.getAttribute("aria-readonly")).toBe("false");
    let formulaPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "math") formulaPos = pos;
    });
    expect(formulaPos).toBeGreaterThan(0);
    const formula = editor.state.doc.nodeAt(formulaPos)!;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(formulaPos, undefined, {
      ...formula.attrs,
      latex: "\\alpha + \\beta",
    }));
    expect(editor.getHTML()).toContain('data-latex="\\alpha + \\beta"');
    expect(editor.getHTML()).toContain('data-display="block"');
    expect(mathPreview.querySelector(".katex")).toBeTruthy();

    // 受保护源公式仍可阅读，点击不进入编辑。
    editor.view.dispatch(editor.state.tr.setNodeMarkup(formulaPos, undefined, {
      ...editor.state.doc.nodeAt(formulaPos)!.attrs,
      sourceReadOnly: true,
    }));
    expect(mathPreview.getAttribute("aria-readonly")).toBe("true");
    mathPreview.click();
    expect(element.querySelector("math-field")).toBeNull();
    expect(editor.getHTML()).toContain('data-math-readonly="1"');

    // TocBlock / CoverPage 移除按钮验证
    editor.commands.setNodeSelection(0);
    editor.commands.deleteSelection();
    expect(element.querySelector(".ed-cover-page")).toBeNull();
    let removeTocPos = -1;
    let removeTocSize = 0;
    editor.state.doc.descendants((n, pos) => {
      if (removeTocPos < 0 && n.type.name === "tocBlock") {
        removeTocPos = pos;
        removeTocSize = n.nodeSize;
        return false;
      }
      return true;
    });
    expect(removeTocPos).toBeGreaterThanOrEqual(0);
    editor.view.dispatch(editor.state.tr.delete(removeTocPos, removeTocPos + removeTocSize));
    expect(element.querySelector(".ed-toc")).toBeNull();

    // Binder 浮动文本框：无 docxIndex 的受保护文本布局进入编辑器，保存时由 DOC 转为 VML textbox。
    editor.commands.focus("end");
    expect(editor.commands.insertContent({
      type: "protectedDocxObject",
      attrs: {
        docxProtected: "1",
        docxProtectedKind: "textbox",
        binderAuthored: "1",
        editLayout: "1",
        fallback: "",
        paperStyle: "width:240pt; min-height:96pt",
      },
      content: [{
        type: "protectedDocxLine",
        content: [{
          type: "protectedDocxRun",
          attrs: { slot: 0 },
          content: [{ type: "text", text: "请输入文本框内容" }],
        }],
      }],
    })).toBe(true);
    const textBoxHtml = editor.getHTML();
    expect(textBoxHtml).toContain('data-docx-protected="1"');
    expect(textBoxHtml).toContain('data-docx-protected-kind="textbox"');
    expect(textBoxHtml).toContain('data-docx-text-layout="1"');
    expect(textBoxHtml).toContain("请输入文本框内容");
    expect(textBoxHtml).toContain("width: 240pt");
    // 首次保存前没有 docx-index，标签切换/内容重载仍必须保持同一可编辑文本框节点。
    editor.chain().setMeta("allowProtectedMutation", true).setContent(textBoxHtml, { emitUpdate: false }).run();
    const docChildren = editor.state.doc.content.content;
    const reloadedTextBox = docChildren[docChildren.length - 1];
    expect(reloadedTextBox?.type.name).toBe("protectedDocxObject");
    expect(reloadedTextBox?.attrs.docxProtectedKind).toBe("textbox");
    expect(reloadedTextBox?.attrs.binderAuthored).toBe("1");
    expect(reloadedTextBox?.textContent).toBe("请输入文本框内容");
    // Binder 新建文本框可整块删除；外来文本框仍受来源保护。
    const textBoxPos = editor.state.doc.content.size - reloadedTextBox!.nodeSize;
    editor.commands.setNodeSelection(textBoxPos);
    editor.commands.deleteSelection();
    const remaining = editor.state.doc.content.content;
    expect(remaining[remaining.length - 1]?.attrs?.docxProtectedKind).not.toBe("textbox");

    // Standalone extensions compile cleanly without throwing
    expect(Callout.name).toBe("callout");
    expect(CoverPage.name).toBe("coverPage");
    expect(TocBlock.name).toBe("tocBlock");
    expect(MathNode.name).toBe("math");
    editor.chain().setMeta("allowProtectedMutation", true).setContent(
      '<h1 data-block-id="b_same_1">同名标题</h1><h1 data-block-id="b_same_2">同名标题</h1><h4>超出目录层级</h4>',
    ).run();
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.insertTocBlock();
    const links = element.querySelectorAll<HTMLButtonElement>(".ed-toc-link");
    expect(links).toHaveLength(2);
    expect(links[0].textContent).toBe(links[1].textContent);
    links[1].click();
    expect(editor.state.selection.$from.parent.attrs.blockId).toBe("b_same_2");
    const first = { text: "同名　标题", level: 1, bookmarks: ["_Toc1"], blockId: "b_same_1" };
    const second = { text: "同名 标题", level: 1, bookmarks: ["_Toc2"], blockId: "b_same_2" };
    const reference = { text: "同名 标题", level: 1 };
    expect(resolveTocHeading(reference, [first])).toBe(first);
    expect(resolveTocHeading(reference, [first, second])).toBeUndefined();
    expect(resolveTocHeading({ ...reference, anchor: "_Toc2" }, [first, second])).toBe(second);
    expect(resolveTocHeading({ ...reference, anchor: "_TocMissing" }, [first])).toBeUndefined();
    expect(resolveTocHeading({ ...reference, targetBlockId: "b_same_2", anchor: "_Toc1" }, [first, second])).toBe(second);
    expect(editor.getHTML()).not.toContain('&quot;text&quot;:&quot;超出目录层级&quot;');
    let tocPos = -1;
    editor.state.doc.descendants((n, pos) => {
      if (tocPos < 0 && n.type.name === "tocBlock") {
        tocPos = pos;
        return false;
      }
      return true;
    });
    expect(tocPos).toBeGreaterThanOrEqual(0);
    const tocNode = editor.state.doc.nodeAt(tocPos)!;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(tocPos, undefined, { ...tocNode.attrs, tocTitle: "手动编辑名称" }));
    expect(element.querySelector(".ed-toc-title")?.textContent).toBe("手动编辑名称");
    expect(editor.commands.convertTocToManual(tocPos)).toBe(true);
    expect(element.querySelector(".ed-toc")).toBeNull();
    expect(Array.from(element.querySelectorAll("p")).some((p) => p.textContent === "手动编辑名称")).toBe(true);
    editor.commands.undo();
    expect(element.querySelector(".ed-toc-title")?.textContent).toBe("手动编辑名称");
    expect(promptSpy).not.toHaveBeenCalled();

    promptSpy.mockRestore();
    editor.destroy();
    element.remove();
  });
});
}

// Migrated intact from src/components/ed/extensions/DiffDecorationExtension.test.ts
{
function blocks(): BlockRef[] {
  return [
    { blockId: "b1", pos: 0, size: 5 },
    { blockId: "b2", pos: 5, size: 7 },
    { blockId: null, pos: 12, size: 3 }, // 无 blockId 块
  ];
}

// covers: BR-ED-STATE-002
// GreenReview 装饰守则：命中 blockId→对应 2 态 class；空映射/未命中/无 blockId→无装饰（复位）；不替换 DOM。
describe("DiffDecorationExtension · selectDecorations (BR-ED-STATE-002)", () => {
  it("空映射 → 无装饰（复位）", () => {
    expect(selectDecorations(blocks(), new Map())).toEqual([]);
  });

  it("命中 blockId → 装饰 class 含对应 GreenReview 态", () => {
    const map = new Map<string, GreenReviewState>([["b1", "pending"]]);
    const decos = selectDecorations(blocks(), map);
    expect(decos).toHaveLength(1);
    expect(decos[0]).toMatchObject({ pos: 0, size: 5, className: "green-review green-review-pending" });
  });

  it("2 态分别映射正确 class", () => {
    const states: GreenReviewState[] = ["pending", "applying"];
    for (const st of states) {
      const decos = selectDecorations([{ blockId: "b1", pos: 0, size: 5 }], new Map([["b1", st]]));
      expect(decos[0].className).toBe(`green-review green-review-${st}`);
    }
  });

  it("未命中映射的块（终态不入映射）→ 无装饰（复位）；无 blockId 块跳过", () => {
    // 仅 b2 在映射；b1 未命中、第三块无 blockId
    const map = new Map<string, GreenReviewState>([["b2", "pending"]]);
    const decos = selectDecorations(blocks(), map);
    expect(decos).toHaveLength(1);
    expect(decos[0].pos).toBe(5); // 仅 b2
  });

  it("对象映射仍按 state 生成块态装饰", () => {
    const map = new Map<string, GreenReviewValue>([
      ["b1", { state: "pending", before: "旧", after: "新" }],
    ]);
    const decos = selectDecorations(blocks(), map);
    expect(decos).toHaveLength(1);
    expect(decos[0]).toMatchObject({ pos: 0, size: 5, className: "green-review green-review-pending" });
  });
});

describe("DiffDecorationExtension · selectPreviewWidgets", () => {
  it("before/after 对象映射 → 在目标块之后生成只读预览 widget 规格", () => {
    const map = new Map<string, GreenReviewValue>([
      ["b1", { state: "pending", before: "旧文本", after: "新文本" }],
    ]);
    const widgets = selectPreviewWidgets(blocks(), map);
    expect(widgets).toHaveLength(1);
    expect(widgets[0]).toMatchObject({
      pos: 5,
      state: "pending",
      before: "旧文本",
      after: "新文本",
    });
    expect(widgets[0].key).toContain("green-review-preview-b1-pending-");
  });

  it("after-only 对象映射 → 只产生绿增预览数据，不强制红删行", () => {
    const map = new Map<string, GreenReviewValue>([
      ["b1", { state: "pending", after: "新文本" }],
    ]);
    const widgets = selectPreviewWidgets(blocks(), map);
    expect(widgets).toHaveLength(1);
    expect(widgets[0]).toMatchObject({
      pos: 5,
      state: "pending",
      after: "新文本",
    });
    expect(widgets[0].before).toBeUndefined();
  });

  it("状态-only 映射不生成预览 widget；对象映射的 applying 态可生成", () => {
    expect(selectPreviewWidgets(blocks(), new Map<string, GreenReviewValue>([["b1", "pending"]]))).toEqual([]);
    const widgets = selectPreviewWidgets(blocks(), new Map<string, GreenReviewValue>([
      ["b1", { state: "applying", before: "旧", after: "新" }],
    ]));
    expect(widgets).toHaveLength(1);
    expect(widgets[0]).toMatchObject({ pos: 5, state: "applying", before: "旧", after: "新" });
  });
});
}

// Migrated intact from src/components/ed/extensions/FontSize.test.ts
{
describe("FontSize", () => {
  it("preserves DOCX-derived pt units instead of rewriting them as px", () => {
    expect(parseFontSize({ style: { fontSize: "12pt" } } as HTMLElement)).toBe("12pt");
    expect(renderFontSize("12pt")).toEqual({ style: "font-size: 12pt" });
  });
});
}

// Migrated intact from src/components/ed/extensions/ImageIdExtension.test.ts
{
// covers: BR-ED-DATA-001
// covers: BR-ED-DATA-003
describe("ImageIdExtension", () => {
  it("保持唯一 ID，修复缺失和重复且不复用", () => {
    const generated = ["image_new_1", "image_kept", "image_new_2"];
    expect(reconcileImageIds(
      ["image_kept", null, "image_kept", "image_other"],
      () => generated.shift() ?? "image_fallback",
    )).toEqual([
      null,
      "image_new_1",
      "image_new_2",
      null,
    ]);
  });
});
}

// Migrated intact from src/components/ed/extensions/ResizableImage.test.ts
{
// covers: BR-ED-DATA-003
// covers: BR-ED-STATE-001
describe("ResizableImage · BDocx 图片属性恢复", () => {
  it("把 OOXML 物理长度按 96dpi 规范为 px", () => {
    expect(imageCssLengthToPx("1.25in")).toBe("120");
    expect(imageCssLengthToPx("72pt")).toBe("96");
    expect(imageCssLengthToPx("2.54cm")).toBe("96");
    expect(imageCssLengthToPx("120px")).toBe("120");
    expect(imageCssLengthToPx("auto")).toBeNull();
  });

  it("真实 TipTap schema 保留稳定媒体引用并恢复 CSS 宽高", () => {
    const editor = new Editor({
      extensions: [
        StarterKit,
        ResizableImage.configure({ inline: true, allowBase64: true }),
      ],
      content:
        '<p><img src="asset://localhost/cache/media/image1.png" data-binder-media-src="media/image1.png" data-binder-project-src="images/cover.png" data-binder-project-hash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" style="width:1.25in;height:0.75in"></p>',
    });
    const image = editor.state.doc.firstChild?.firstChild;
    expect(image?.type.name).toBe("image");
    expect(image?.attrs).toMatchObject({
      width: "120",
      height: "72",
      binderMediaSrc: "media/image1.png",
      binderProjectSrc: "images/cover.png",
      binderProjectHash: "a".repeat(64),
    });
    const html = editor.getHTML();
    expect(html).toContain('width="120"');
    expect(html).toContain('height="72"');
    expect(html).toContain('data-binder-media-src="media/image1.png"');
    expect(html).toContain('data-binder-project-src="images/cover.png"');
    expect(html).toContain(`data-binder-project-hash="${"a".repeat(64)}"`);
    editor.destroy();
  });

  it("document 捕获鼠标事件在缩放下实时预览，并于 mouseup 提交一次 width 事务", () => {
    const element = document.createElement("div");
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [
        StarterKit,
        ResizableImage.configure({ inline: true, allowBase64: true }),
      ],
      content:
        '<p><img src="data:image/png;base64,AA==" width="100" height="50" data-binder-media-src="media/image1.png"></p>',
    });
    editor.view.dom.style.zoom = "1.25";
    let imagePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") imagePos = pos;
    });
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imagePos)));
    const image = element.querySelector(".ed-img-view img") as HTMLImageElement;
    const imageView = element.querySelector(".ed-img-view") as HTMLElement;
    const handle = element.querySelector(".ed-img-handle") as HTMLElement;
    const parent = imageView.parentElement as HTMLElement;
    Object.defineProperty(image, "getBoundingClientRect", {
      value: () => ({ width: 125, height: 62.5, left: 0, right: 125, top: 0, bottom: 62.5, x: 0, y: 0, toJSON() {} }),
    });
    Object.defineProperty(parent, "getBoundingClientRect", {
      value: () => ({ width: 500, height: 100, left: 0, right: 500, top: 0, bottom: 100, x: 0, y: 0, toJSON() {} }),
    });
    let changedTransactions = 0;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changedTransactions += 1;
    });

    handle.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 100,
    }));
    document.dispatchEvent(new MouseEvent("mousemove", {
      bubbles: true,
      cancelable: true,
      clientX: 150,
    }));
    expect(image.style.width).toBe("140px");
    expect(editor.getAttributes("image").width).toBe("100");

    document.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true,
      cancelable: true,
      clientX: 150,
    }));
    expect(editor.state.doc.nodeAt(imagePos)?.attrs).toMatchObject({ width: "140", height: null });
    expect(changedTransactions).toBe(1);
    expect(editor.getHTML()).toContain('width="140"');
    expect(editor.getHTML()).not.toContain('height="50"');
    editor.destroy();
    element.remove();
  });

  it("只按下并松开缩放手柄不会制造空事务或清除来源高度", () => {
    const element = document.createElement("div");
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [
        StarterKit,
        ResizableImage.configure({ inline: true, allowBase64: true }),
      ],
      content: '<p><img src="data:image/png;base64,AA==" width="100" height="50"></p>',
    });
    const image = element.querySelector(".ed-img-view img") as HTMLImageElement;
    const handle = element.querySelector(".ed-img-handle") as HTMLElement;
    Object.defineProperty(image, "getBoundingClientRect", {
      value: () => ({ width: 100, height: 50, left: 0, right: 100, top: 0, bottom: 50, x: 0, y: 0, toJSON() {} }),
    });
    let changedTransactions = 0;
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) changedTransactions += 1;
    });

    handle.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 100,
    }));
    document.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true,
      cancelable: true,
      clientX: 100,
    }));

    expect(changedTransactions).toBe(0);
    expect(editor.getHTML()).toContain('width="100"');
    expect(editor.getHTML()).toContain('height="50"');
    editor.destroy();
    element.remove();
  });
});
}

// Migrated intact from src/components/ed/extensions/TableCellShading.test.ts
{
// covers: BR-ED-DATA-007
describe("TableCellShading", () => {
  it("只接受不透明六位十六进制或等价 rgb，并统一为大写", () => {
    expect(normalizeTableCellShading("#ffe699")).toBe("#FFE699");
    expect(normalizeTableCellShading("rgb(255, 230, 153)")).toBe("#FFE699");
    expect(normalizeTableCellShading("rgba(255, 230, 153, 1)")).toBe("#FFE699");
    expect(normalizeTableCellShading("#abc")).toBeNull();
    expect(normalizeTableCellShading("rgba(255, 230, 153, 0.5)")).toBeNull();
    expect(normalizeTableCellShading("transparent")).toBeNull();
  });

  it("优先读取稳定 data 属性并同时渲染 data 与 CSS", () => {
    const cell = document.createElement("td");
    cell.setAttribute("data-binder-cell-shading", "#ff0000");
    cell.style.backgroundColor = "rgb(0, 0, 255)";
    expect(parseTableCellShading(cell)).toBe("#FF0000");
    expect(renderTableCellShading("#ffe699")).toEqual({
      "data-binder-cell-shading": "#FFE699",
      style: "background-color: #FFE699",
    });
    expect(renderTableCellShading(null)).toEqual({});
  });

  it("在真实 TipTap schema 中往返 td/th 属性", () => {
    const editor = new Editor({
      extensions: [StarterKit, Table, TableRow, TableHeader, TableCell, TableCellShading],
      content: '<table><tbody><tr><td data-binder-cell-shading="#ffe699"><p>内容</p></td></tr></tbody></table>',
    });
    const cell = editor.state.doc.firstChild?.firstChild?.firstChild;
    expect(cell?.type.name).toBe("tableCell");
    expect(cell?.attrs.backgroundColor).toBe("#FFE699");
    expect(editor.getHTML()).toContain('data-binder-cell-shading="#FFE699"');
    expect(editor.getHTML()).toContain("background-color:");
    editor.destroy();
  });
});
}

// Migrated intact from src/components/ed/markdown/markdownCodec.test.ts
{
// covers: BR-ED-DATA-006
// covers: BR-ED-VERIFY-001
describe("Markdown Codec", () => {
  it("把 CommonMark/GFM 结构解析为终态 ProseMirror 节点", () => {
    const parsed = parseMarkdownForEditing(MARKDOWN_RICH_FIXTURE);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.contentFormat).toBe("html");
    expect(parsed.html).toContain("<h1");
    expect(parsed.html).toContain("<h2");
    expect(parsed.html).toContain("<blockquote");
    expect(parsed.html).toContain("<table");
    expect(JSON.stringify(parsed.json)).toContain('"type":"taskList"');
  });

  it("支持子集序列化后语义等价", () => {
    const original = parseMarkdownToJSON(MARKDOWN_RICH_FIXTURE);
    const serialized = serializeMarkdownDocument(original);
    expect(serialized.ok).toBe(true);
    if (!serialized.ok) return;
    const reparsed = parseMarkdownToJSON(serialized.markdown);
    expect(normalizeMarkdownSemantic(reparsed)).toEqual(normalizeMarkdownSemantic(original));
  });

  it("保留 YAML front matter 并支持往返", () => {
    const source = "---\ntitle: x\n---\n\n正文";
    expect(inspectMarkdownSource(source)).toEqual([]);

    const parsed = parseMarkdownForEditing(source);
    expect(parsed).toMatchObject({
      ok: true,
      sourceProtected: false,
      json: { attrs: { frontMatter: "title: x" } },
    });
    if (!parsed.ok) return;

    expect(serializeMarkdownDocument(parsed.json)).toMatchObject({
      ok: true,
      markdown: expect.stringContaining("---\ntitle: x\n---"),
    });
  });

  it("HTML 注释进入源码保护，不构造有损富文本", () => {
    // 代码围栏中的 HTML/注释/冒号块是示例文本，不触发源码保护
    const fenced = "# 示例\n\n```html\n<div class=\"x\">内容</div>\n<!-- 示例注释 -->\n::: note\n```\n\n正文";
    expect(inspectMarkdownSource(fenced)).toEqual([]);
    expect(parseMarkdownForEditing(fenced)).toMatchObject({ ok: true, sourceProtected: false });

    const source = "---\ntitle: x\n---\n\n正文\n\n<!-- keep -->";
    expect(inspectMarkdownSource(source)).toEqual(["comment"]);
    expect(parseMarkdownForEditing(source)).toMatchObject({ ok: false, sourceProtected: true, contentFormat: "text", source });
  });

  it("拒绝 Markdown 不能表达的颜色样式", () => {
    const result = serializeMarkdownDocument({
      type: "doc",
      content: [{
        type: "paragraph",
        content: [{ type: "text", text: "彩色", marks: [{ type: "textStyle", attrs: { color: "#f00" } }] }],
      }],
    });
    expect(result).toMatchObject({ ok: false, code: "ED_MARKDOWN_UNSUPPORTED_MODEL" });
  });
});
}


// covers: BR-ED-DATA-003
it("keeps both page footers fixed to their page coordinates while edits move the body", () => {
  const editor = new Editor({
    extensions: [StarterKit, PaginationExtension],
    content: "<p>First page</p><p>Last page</p>",
  });
  try {
    const footer = { part: "footer", text: "Footer", pageNumber: false, watermark: null };
    const pages = [0, 1].map(index => ({
      index, width: 600, height: 800, left: 50, right: 50, top: 50, bottom: 50,
      headerDistance: 20, footerDistance: 24, displayNumber: String(index + 1),
      header: null, footer,
    }));
    const boundary = editor.state.doc.firstChild!.nodeSize;
    editor.view.dispatch(editor.state.tr.setMeta(paginationKey, {
      enabled: true,
      plan: { pages, breaks: [{ id: "pg-2", pos: boundary, kind: "block", fill: 200 }], lastFill: 300 },
    }));
    const root = editor.view.dom;
    const footers = Array.from(root.querySelectorAll<HTMLElement>(".rm-page-footer"));
    expect(footers.map(node => node.style.top)).toEqual([
      "calc(776px + 0 * var(--rm-page-gap))",
      "calc(1576px + 1 * var(--rm-page-gap))",
    ]);
    for (let i = 0; i < 12; i++) {
      editor.commands.insertContentAt(1, "<p>New line</p>");
      expect(Array.from(root.querySelectorAll(".rm-page-footer"))).toEqual(footers);
    }
    expect(root.querySelector(".rm-page-gap .rm-page-footer, .rm-last-footer-anchor .rm-page-footer")).toBeNull();
  } finally {
    editor.destroy();
  }
});

describe("统一对象选中模型（#6b）", () => {
  it("从表格内部找到包含它的对象节点", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tbody><tr><td><p>格</p></td></tr></tbody></table>",
    });
    let tablePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "table") tablePos = pos;
    });
    const found = findEnclosingObject(editor.state.doc, tablePos + 3);
    expect(found?.node.type.name).toBe("table");
    expect(found?.pos).toBe(tablePos);
    editor.destroy();
  });

  it("普通段落里没有对象可选中", () => {
    const editor = new Editor({ extensions: buildEditorExtensions(), content: "<p>段落</p>" });
    expect(findEnclosingObject(editor.state.doc, 1)).toBeNull();
    editor.destroy();
  });
});

describe("统一对象选中模型 · 命令（#6b）", () => {
  it("selectNearestObject 派发的事务携带整对象选区", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tbody><tr><td><p>格</p></td></tr></tbody></table>",
    });
    let tablePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "table") tablePos = pos;
    });
    editor.commands.setTextSelection(tablePos + 3);
    const dispatch = vi.spyOn(editor.view, "dispatch");
    expect(editor.commands.selectNearestObject()).toBe(true);
    const tr = dispatch.mock.calls[0]?.[0];
    expect(tr?.selection instanceof NodeSelection).toBe(true);
    expect((tr?.selection as NodeSelection).node.type.name).toBe("table");
    editor.destroy();
  });
});

describe("对象动作（#6c 动作层）", () => {
  function makeEditor(html: string) {
    return new Editor({ extensions: buildEditorExtensions(), content: html });
  }

  it("上移/下移对象改变文档顺序", () => {
    const editor = makeEditor("<p>前</p><table><tbody><tr><td><p>格</p></td></tr></tbody></table>");
    let tablePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "table") tablePos = pos;
    });
    const tr = editor.state.tr;
    expect(moveObject(tr, tablePos, -1)).toBe(true);
    const types = tr.doc.children.map((node) => node.type.name);
    expect(types).toEqual(["table", "paragraph"]);

    let firstPos = -1;
    tr.doc.descendants((node, pos) => {
      if (node.type.name === "table" && firstPos < 0) firstPos = pos;
    });
    const back = tr;
    expect(moveObject(back, firstPos, -1)).toBe(false);
    editor.destroy();
  });

  it("删除与复制对象", () => {
    const editor = makeEditor("<p>前</p><table><tbody><tr><td><p>格</p></td></tr></tbody></table>");
    let tablePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "table") tablePos = pos;
    });
    const dup = editor.state.tr;
    expect(duplicateObject(dup, tablePos)).toBe(true);
    expect(dup.doc.children.filter((node) => node.type.name === "table")).toHaveLength(2);

    const del = editor.state.tr;
    expect(deleteObject(del, tablePos)).toBe(true);
    expect(del.doc.children.filter((node) => node.type.name === "table")).toHaveLength(0);
    editor.destroy();
  });
});

describe("对象浮动条动作（#6c）", () => {
  it("表格/图片/图表/形状/提示框给出移动/复制/删除/属性，只读对象不出现改动项", () => {
    expect(toolbarActionsFor("table").map((action) => action.id)).toEqual([
      "selectAll", "moveUp", "moveDown", "duplicate", "delete", "properties",
    ]);
    expect(toolbarActionsFor("protectedDocxObject", { readOnly: true })).toEqual([]);
    expect(toolbarActionsFor("image").map((action) => action.id)).toEqual([
      "moveUp", "moveDown", "duplicate", "delete", "properties",
    ]);
    expect(toolbarActionsFor("columnChart").map((action) => action.id)).toEqual([
      "moveUp", "moveDown", "duplicate", "delete", "properties",
    ]);
    expect(toolbarActionsFor("callout").map((action) => action.id)).toEqual([
      "moveUp", "moveDown", "duplicate", "delete", "properties",
    ]);
    expect(toolbarActionsFor("shape").map((action) => action.id)).toEqual([
      "moveUp", "moveDown", "duplicate", "delete", "properties",
    ]);
    expect(toolbarActionsFor("math").map((action) => action.id)).toEqual(["delete"]);
    expect(toolbarActionsFor("math", { readOnly: true })).toEqual([]);
  });

  it("objectToolbarModel 区分容器选中态（selected）与内部编辑态（editing），并识别公式节点", async () => {
    const { objectToolbarModel } = await import("./ObjectSelection");
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: '<div data-type="callout"><p>提示文字</p></div><p><span data-type="math" data-latex="E=mc^2" data-display="inline">E=mc^2</span></p>',
    });
    try {
      // 光标进入提示框内部段落 → editing 态
      let textPos = -1;
      let calloutPos = -1;
      let mathPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "callout") calloutPos = pos;
        if (node.isText && node.text === "提示文字") textPos = pos + 1;
        if (node.type.name === "math") mathPos = pos;
      });
      editor.commands.setTextSelection(textPos);
      const editingModel = objectToolbarModel(editor.state);
      expect(editingModel?.kind).toBe("callout");
      expect(editingModel?.interactionState).toBe("editing");

      // 提升为整节点选中 → selected 态
      editor.commands.setNodeSelection(calloutPos);
      const selectedModel = objectToolbarModel(editor.state);
      expect(selectedModel?.kind).toBe("callout");
      expect(selectedModel?.interactionState).toBe("selected");

      // 选中公式节点 → math + selected 态
      editor.commands.setNodeSelection(mathPos);
      const mathModel = objectToolbarModel(editor.state);
      expect(mathModel?.kind).toBe("math");
      expect(mathModel?.interactionState).toBe("selected");
      expect(mathModel?.readOnly).toBe(false);
    } finally {
      editor.destroy();
    }
  });
});

describe("对象属性更新（#6d）", () => {
  it("更新图片宽高与替代文本", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: '<p><img src="media/a.png" alt="图"></p>',
    });
    let imagePos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") imagePos = pos;
    });
    const tr = editor.state.tr;
    expect(updateObjectAttrs(tr, imagePos, { width: "240", height: "160", alt: "新图" })).toBe(true);
    const image = tr.doc.nodeAt(imagePos);
    expect(image?.attrs.width).toBe("240");
    expect(image?.attrs.height).toBe("160");
    expect(image?.attrs.alt).toBe("新图");
    editor.destroy();
  });
});

describe("表格结构命令（#6e）", () => {
  function makeTableEditor() {
    return new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tbody><tr><td><p>A</p></td><td><p>B</p></td></tr></tbody></table>",
    });
  }

  it("插入/删除行列与合并单元格命令可用", () => {
    const editor = makeTableEditor();
    let cellPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "tableCell" && cellPos < 0) cellPos = pos;
    });
    editor.commands.setTextSelection(cellPos + 2);

    const rows = () => {
      let count = 0;
      editor.state.doc.descendants((node) => {
        if (node.type.name === "tableRow") count += 1;
      });
      return count;
    };
    const before = rows();
    expect(editor.chain().addRowAfter().run()).toBe(true);
    expect(rows()).toBe(before + 1);
    expect(editor.chain().deleteRow().run()).toBe(true);
    expect(rows()).toBe(before);
    expect(editor.chain().addColumnAfter().run()).toBe(true);
    expect(editor.chain().deleteColumn().run()).toBe(true);
    editor.destroy();
  });
});

describe("表格行移动（#6e）", () => {
  it("上移当前行并与相邻行交换，越界返回 false", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tbody><tr><td><p>A</p></td></tr><tr><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></tbody></table>",
    });
    // 光标放到第二行（B）
    let secondRowStart = -1;
    let rowIndex = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "tableRow") {
        rowIndex += 1;
        if (rowIndex === 2 && secondRowStart < 0) secondRowStart = pos;
      }
    });
    editor.commands.setTextSelection(secondRowStart + 3);
    const tr = editor.state.tr;
    expect(moveTableRow(tr, -1)).toBe(true);
    const order: string[] = [];
    tr.doc.descendants((node) => {
      if (node.type.name === "paragraph") order.push(node.textContent);
    });
    expect(order.slice(0, 3)).toEqual(["B", "A", "C"]);

    // 第一行再上移应越界
    editor.commands.setTextSelection(secondRowStart + 3);
    const tr2 = editor.state.apply(tr).tr;
    expect(moveTableRow(tr2, -1)).toBe(false);
    editor.commands.setTextSelection(4);
    const dragged = editor.state.tr;
    expect(moveTableRowTo(dragged, 2)).toBe(true);
    expect(dragged.doc.firstChild?.textContent).toBe("BCA");
    editor.commands.setContent('<table><tr><td rowspan="2"><p>X</p></td><td><p>A</p></td></tr><tr><td><p>B</p></td></tr><tr><td><p>C</p></td><td><p>D</p></td></tr></table>');
    editor.commands.setTextSelection(4);
    expect(moveTableRowTo(editor.state.tr, 2)).toBe(false);
    editor.destroy();
  });
});

describe("DOCX 2.0 Phase 2: OOXML-Native 属性扩展与 docxModelToPmJson 零 HTML 装载", () => {
  it("零 HTML 直接装载标题/段落/嵌套列表/合并与单元格级边框表格/裁剪图片/受保护块，并保留全部 OOXML 透传属性", async () => {
    const {
      docxModelToPmJson,
      DOCX_ENGINE_VERSION,
    } = await import("../../../docxEngine/index");

    expect(DOCX_ENGINE_VERSION).toBe("2.0.0");

    const parsed = {
      blocks: [
        {
          id: "blk_h1",
          type: "heading" as const,
          docxIndex: 0,
          originalXml: "<w:p><w:r><w:t>总览</w:t></w:r></w:p>",
          level: 1,
          styleId: "Heading1",
          rawPPr: "<w:pPr><w:pStyle w:val=\"Heading1\"/></w:pPr>",
          bookmarks: ["_Toc1001"],
          format: { align: "center" as const, spaceAfter: 240 },
          runs: [{ text: "总览", bold: true, color: "0F4761", sizeHalfPoints: 36 }],
        },
        {
          id: "blk_li1",
          type: "listItem" as const,
          docxIndex: 1,
          originalXml: "<w:p/>",
          list: { kind: "ordered" as const, numId: "7", ilvl: 0 },
          runs: [{ text: "一级条目" }],
        },
        {
          id: "blk_li2",
          type: "listItem" as const,
          docxIndex: 2,
          originalXml: "<w:p/>",
          list: { kind: "bullet" as const, numId: "9", ilvl: 1 },
          runs: [{ text: "二级子项", italic: true }],
        },
        {
          id: "blk_tbl",
          type: "table" as const,
          docxIndex: 3,
          originalXml: "<w:tbl/>",
          table: {
            tblStyleId: "TableGrid",
            repeatHeaderRows: [true, false],
            colWidthsTwips: [2880, 4320],
            borders: {
              top: { style: "single" as const, szEighths: 12, color: "334155" },
              bottom: { style: "single" as const, szEighths: 12, color: "334155" },
              insideH: { style: "single" as const, szEighths: 4, color: "CBD5E1" },
              left: { style: "none" as const },
              right: { style: "none" as const },
              insideV: { style: "none" as const },
            },
            rows: [
              [
                {
                  paras: ["指标"],
                  fill: "F1F5F9",
                  vAlign: "center" as const,
                  borders: { bottom: { style: "double" as const, szEighths: 8, color: "0F4761" } },
                  rawTcPr: "<w:tcPr/>",
                  richParas: [{ runs: [{ text: "指标", bold: true }] }],
                },
                {
                  paras: ["说明"],
                  fill: "F1F5F9",
                  richParas: [{ runs: [{ text: "说明", bold: true }] }],
                },
              ],
              [
                { paras: ["一致性"], richParas: [{ runs: [{ text: "一致性" }] }] },
                { paras: ["零 HTML 往返"], richParas: [{ runs: [{ text: "零 HTML 往返" }] }] },
              ],
            ],
          },
        },
        {
          id: "blk_img",
          type: "image" as const,
          docxIndex: 4,
          originalXml: "<w:p><w:r><w:drawing/></w:r></w:p>",
          imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
          imageWidthPx: 160,
          imageHeightPx: 100,
          imageCrop: { t: 0.15, r: 0.1, b: 0.15, l: 0.1 },
          imageWrap: "square-left" as const,
        },
        {
          id: "blk_pass",
          type: "passthrough" as const,
          docxIndex: 5,
          originalXml: "<w:sdt/>",
          label: "SmartArt",
          previewText: "架构图",
        },
      ],
    };

    const result = docxModelToPmJson(parsed);
    expect(result.tableCount).toBe(1);
    expect(result.protectedCount).toBe(1);
    expect(result.blockCount).toBeGreaterThanOrEqual(6);

    const ed = new Editor({
      extensions: buildEditorExtensions(),
      content: result.doc,
    });
    try {
      // 验证标题的 OOXML 透传属性与书签完整保留
      const h1 = ed.state.doc.firstChild!;
      expect(h1.type.name).toBe("heading");
      expect(h1.attrs.ooxmlStyleId).toBe("Heading1");
      expect(h1.attrs.ooxmlRawPPr).toContain("Heading1");
      expect(h1.attrs.ooxmlOriginalXml).toContain("总览");
      expect(h1.attrs.tocBookmarks).toEqual(["_Toc1001"]);

      // 验证表格三线表预设、单元格级独立边框与垂直居中渲染
      let foundTable = false;
      let foundCellBorders = false;
      let foundCroppedImg = false;
      const seenBlockIds = new Set<string>();
      ed.state.doc.descendants((node) => {
        if (typeof node.attrs?.blockId === "string") {
          expect(seenBlockIds.has(node.attrs.blockId)).toBe(false);
          seenBlockIds.add(node.attrs.blockId);
        }
        if (node.type.name === "table") {
          foundTable = true;
          expect(node.attrs.borderStyle).toBe("horizontal");
          expect(node.attrs.ooxmlTblStyleId).toBe("TableGrid");
          expect(node.attrs.ooxmlOriginalXml).toBe("<w:tbl/>");
        }
        if (node.type.name === "tableHeader" && node.attrs.ooxmlVAlign === "center") {
          foundCellBorders = true;
          expect(node.attrs.ooxmlBorders?.bottom?.style).toBe("double");
          expect(node.attrs.backgroundColor).toBe("#F1F5F9");
        }
        if (node.type.name === "image") {
          foundCroppedImg = true;
          expect(node.attrs.cropTop).toBe(15);
          expect(node.attrs.cropRight).toBe(10);
          expect(node.attrs.ooxmlWrap).toBe("square-left");
        }
      });
      expect(foundTable).toBe(true);
      expect(foundCellBorders).toBe(true);
      expect(foundCroppedImg).toBe(true);
      expect(ed.getHTML()).toContain("vertical-align: middle");
      expect(ed.getHTML()).toContain("border-bottom:");
    } finally {
      ed.destroy();
    }
  });
});

describe("DOCX 2.0 Phase 3: OOXML 原位外科 Patch 零 HTML 端到端往返", () => {
  it("parseDocx → docxModelToPmJson → TipTap 编辑单段 → patchDocxFromPmJson → parseDocx 重开：未改块字节级保留、已改块精确写回", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      docxModelToPmJson,
      parseDocx,
      patchDocxFromPmJson,
    } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
    const untouchedParaXml = '<w:p w:rsidR="00AA11BB"><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>未修改保留段落</w:t></w:r></w:p>';
    const editableParaXml = '<w:p><w:r><w:t>待编辑正文</w:t></w:r></w:p>';
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${untouchedParaXml}
    ${editableParaXml}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`);

    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const { doc } = docxModelToPmJson(parsed);

    const ed = new Editor({
      extensions: buildEditorExtensions(),
      content: doc,
    });
    try {
      // 修改第二段文字，保持第一段完全不动
      const secondNodePos = ed.state.doc.firstChild!.nodeSize + 1;
      ed.chain().setTextSelection({ from: secondNodePos, to: secondNodePos + 5 }).insertContent("已完成零HTML外科写回").run();

      const patched = await patchDocxFromPmJson(baseBytes, ed.getJSON());
      expect(patched.stats.preservedByteIdentical).toBe(1);
      expect(patched.stats.patchedBlocks).toBe(1);

      // 校验未修改段落的 w:rsidR="00AA11BB" 字节级原样保留，且 <w:sectPr> 原位保留
      const outZip = await JSZip.loadAsync(patched.bytes);
      const outDocXml = await outZip.file("word/document.xml")!.async("string");
      expect(outDocXml).toContain('w:rsidR="00AA11BB"');
      expect(outDocXml).toContain("已完成零HTML外科写回");
      expect(outDocXml).toContain('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>');

      // 用 parseDocx 重开验证语义完整
      const reopened = await parseDocx(patched.bytes);
      const texts = reopened.blocks.map((b) => (b.runs ?? []).map((r) => r.text).join("")).filter(Boolean);
      expect(texts).toEqual(["未修改保留段落", "已完成零HTML外科写回"]);
    } finally {
      ed.destroy();
    }
  });
});

// covers: BR-DOC-DATA-002
// covers: BR-ED-DATA-003
describe("DOCX 2.0 Phase 4a: 样式集级联更新、word/styles.xml 写回与 <w:tabs> 往返", () => {
  it("applyStyleUpdateToEditor 单事务级联更新匹配样式的全部块，patchStylesXml 精确更新或追加样式定义", async () => {
    const {
      BUILTIN_DOCX_STYLES,
      applyStyleUpdateToEditor,
      patchStylesXml,
    } = await import("../../../docxEngine/index");

    expect(BUILTIN_DOCX_STYLES.Heading1.fontSizePt).toBe(20);

    const ed = new Editor({
      extensions: buildEditorExtensions(),
      content: "<h1>第一章</h1><p>正文段落</p><h1>第二章</h1>",
    });
    try {
      const count = applyStyleUpdateToEditor(ed, "Heading1", {
        fontFamily: "SimHei",
        fontSizePt: 22,
        colorHex: "#1E40AF",
        align: "center",
        spaceBeforePt: 18,
      });
      expect(count).toBe(2);
      expect(ed.state.doc.child(0).attrs.textAlign).toBe("center");
      expect(ed.state.doc.child(0).attrs.marginTop).toBe("18pt");
      expect(ed.state.doc.child(0).attrs.ooxmlStyleId).toBe("Heading1");
      expect(ed.state.doc.child(1).attrs.textAlign).not.toBe("center");
      expect(ed.state.doc.child(2).attrs.textAlign).toBe("center");
    } finally {
      ed.destroy();
    }

    const baseStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:sz w:val="32"/></w:rPr></w:style>
</w:styles>`;

    const updated = patchStylesXml(baseStyles, "Heading1", {
      fontFamily: "SimHei",
      fontSizePt: 22,
      colorHex: "#1E40AF",
      bold: true,
      align: "center",
    });
    expect(updated).toContain('w:sz w:val="44"');
    expect(updated).toContain('w:color w:val="1E40AF"');
    expect(updated).toContain('w:jc w:val="center"');
    expect(updated).toContain('w:ascii="SimHei"');

    const appended = patchStylesXml(updated, "CustomQuote", {
      fontSizePt: 11,
      italic: true,
    });
    expect(appended).toContain('w:styleId="CustomQuote"');
    expect(appended).toContain("<w:i/>");
  });

  it("patchDocxFromPmJson 同时写出段落 <w:tabs> 并通过 styleOverrides 同步回写 word/styles.xml", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      docxModelToPmJson,
      parseDocx,
      patchDocxFromPmJson,
    } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
    zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>制表位往返段落</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`);

    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const { doc } = docxModelToPmJson(parsed);
    const firstPara = doc.content![0];
    firstPara.attrs = {
      ...(firstPara.attrs ?? {}),
      ooxmlRawPPr: null,
      ooxmlTabs: [
        { pos: 1800, val: "left" },
        { pos: 5400, val: "right", leader: "dot" },
      ],
    };

    const patched = await patchDocxFromPmJson(baseBytes, doc, {
      styleOverrides: {
        Normal: { fontFamily: "DengXian", fontSizePt: 11, lineHeight: 1.5 },
      },
    });
    expect(patched.stats.patchedBlocks).toBe(1);

    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");
    expect(outDocXml).toContain('<w:tabs><w:tab w:val="left" w:pos="1800"/><w:tab w:val="right" w:leader="dot" w:pos="5400"/></w:tabs>');

    const outStylesXml = await outZip.file("word/styles.xml")!.async("string");
    expect(outStylesXml).toContain('w:ascii="DengXian"');
    expect(outStylesXml).toContain('w:sz w:val="22"');

    // parseDocx 重开验证制表位无损还原
    const reopened = await parseDocx(patched.bytes);
    const tabStops = reopened.blocks[0]?.format?.tabStops ?? [];
    expect(tabStops.map((t) => ({ pos: t.pos, val: t.val, leader: t.leader }))).toEqual([
      { pos: 1800, val: "left", leader: undefined },
      { pos: 5400, val: "right", leader: "dot" },
    ]);
  });
});

// covers: BR-DOC-DATA-002
// covers: BR-ED-DATA-003
describe("DOCX 2.0 Phase 4b: 富内容页眉/页脚与脚注/尾注 OOXML 双向回写", () => {
  it("patchHeaderFooterXml 输出多段落、对齐与 PAGE/NUMPAGES/DATE 简单域，并保留原根节点声明", async () => {
    const { patchHeaderFooterXml } = await import("../../../docxEngine/index");
    const baseHdr = '<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:p><w:r><w:t>旧页眉</w:t></w:r></w:p></w:hdr>';
    const nextHdr = patchHeaderFooterXml(baseHdr, "header", [
      { text: "第一行标题", align: "center", bold: true, colorHex: "#0F4761" },
      { text: "第 {PAGE} 页 / 共 {NUMPAGES} 页 · {DATE}", align: "right" },
    ]);

    expect(nextHdr).toContain('xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"');
    expect(nextHdr).toContain('<w:jc w:val="center"/>');
    expect(nextHdr).toContain('<w:color w:val="0F4761"/>');
    expect(nextHdr).toContain('<w:fldSimple w:instr=" PAGE ">');
    expect(nextHdr).toContain('<w:fldSimple w:instr=" NUMPAGES ">');
    expect(nextHdr).toContain('<w:fldSimple w:instr=" DATE ">');
  });

  it("patchDocxFromPmJson 端到端写回 header1.xml 与新建 footnotes.xml（自动补齐 Content_Types 与 rels），再由 parseNotesXml 无损重开", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      docxModelToPmJson,
      parseDocx,
      parseNotesXml,
      patchDocxFromPmJson,
    } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>含脚注正文段落</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`);

    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const { doc } = docxModelToPmJson(parsed);

    // 第一次写回：新增 2 条脚注 + 多段页眉
    const patched1 = await patchDocxFromPmJson(baseBytes, doc, {
      headerFooterOverrides: {
        "word/header1.xml": {
          kind: "header",
          paragraphs: [
            { text: "技术白皮书", align: "center", bold: true },
            { text: "第 {PAGE} 页", align: "right" },
          ],
        },
      },
      noteOverrides: {
        footnote: {
          upsert: [
            { text: "第一条脚注说明\n第二行补充" },
            { text: "第二条待删脚注" },
          ],
        },
      },
    });

    const outZip1 = await JSZip.loadAsync(patched1.bytes);
    const hdrXml = await outZip1.file("word/header1.xml")!.async("string");
    expect(hdrXml).toContain("技术白皮书");
    expect(hdrXml).toContain('<w:fldSimple w:instr=" PAGE ">');

    const ctXml = await outZip1.file("[Content_Types].xml")!.async("string");
    expect(ctXml).toContain('PartName="/word/footnotes.xml"');
    const relsXml = await outZip1.file("word/_rels/document.xml.rels")!.async("string");
    expect(relsXml).toContain('Target="footnotes.xml"');

    const fnXml1 = await outZip1.file("word/footnotes.xml")!.async("string");
    expect(fnXml1).toContain('w:type="separator"');
    const notes1 = parseNotesXml(fnXml1, "footnote");
    expect(notes1.map((n) => ({ id: n.id, text: n.text }))).toEqual([
      { id: "1", text: "第一条脚注说明\n第二行补充" },
      { id: "2", text: "第二条待删脚注" },
    ]);

    // 第二次写回：修改 id=1 并删除 id=2，验证系统 separator 仍完好保留
    const patched2 = await patchDocxFromPmJson(patched1.bytes, doc, {
      noteOverrides: {
        footnote: {
          upsert: [{ id: "1", text: "第一条脚注已修订" }],
          deleteIds: ["2"],
        },
      },
    });
    const outZip2 = await JSZip.loadAsync(patched2.bytes);
    const fnXml2 = await outZip2.file("word/footnotes.xml")!.async("string");
    expect(fnXml2).toContain('w:type="separator"');
    const notes2 = parseNotesXml(fnXml2, "footnote");
    expect(notes2.map((n) => ({ id: n.id, text: n.text }))).toEqual([
      { id: "1", text: "第一条脚注已修订" },
    ]);
  });
});

// covers: BR-DOC-DATA-002
// covers: BR-ED-DATA-003
describe("DOCX 2.0 Phase 5: BDOCX_V2_ENGINE 默认启用与全链路闭环验收", () => {
  it("彻底切轨后导出 2.0.0 版本标识且不再暴露旧 v2FeatureFlag 回滚开关", async () => {
    const engine = await import("../../../docxEngine/index");

    expect(engine.DOCX_ENGINE_VERSION).toBe("2.0.0");
    expect("isDocxV2LoaderEnabled" in engine).toBe(false);
  });

  it("全链路闭环：parseDocx → docxModelToPmJson → 样式集级联/制表位 → patchDocxFromPmJson（样式+页眉+脚注）→ 重开验收", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      applyStyleUpdateToEditor,
      docxModelToPmJson,
      parseDocx,
      parseNotesXml,
      patchDocxFromPmJson,
    } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
    zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
</w:styles>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p w:rsidR="00CC22DD"><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 总览</w:t></w:r></w:p>
    <w:p><w:r><w:t>正文首段</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`);

    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const { doc } = docxModelToPmJson(parsed);

    const ed = new Editor({
      extensions: buildEditorExtensions(),
      content: doc,
    });
    try {
      expect(applyStyleUpdateToEditor(ed, "Heading1", { align: "center", colorHex: "#0F4761" })).toBe(1);
      const pmJson = ed.getJSON();
      pmJson.content![1].attrs = {
        ...(pmJson.content![1].attrs ?? {}),
        ooxmlRawPPr: null,
        ooxmlTabs: [{ pos: 2400, val: "right", leader: "dot" }],
      };

      const patched = await patchDocxFromPmJson(baseBytes, pmJson, {
        styleOverrides: { Heading1: { fontFamily: "DengXian", fontSizePt: 20, bold: true, colorHex: "#0F4761" } },
        headerFooterOverrides: {
          "word/footer1.xml": {
            kind: "footer",
            paragraphs: [{ text: "Binder DOCX 2.0 · 第 {PAGE} 页", align: "center" }],
          },
        },
        noteOverrides: {
          footnote: { upsert: [{ text: "DOCX 2.0 全链路闭环脚注" }] },
        },
      });

      const outZip = await JSZip.loadAsync(patched.bytes);
      expect(await outZip.file("word/styles.xml")!.async("string")).toContain('w:color w:val="0F4761"');
      expect(await outZip.file("word/footer1.xml")!.async("string")).toContain('<w:fldSimple w:instr=" PAGE ">');
      const notes = parseNotesXml(await outZip.file("word/footnotes.xml")!.async("string"), "footnote");
      expect(notes).toHaveLength(1);
      expect(notes[0].text).toBe("DOCX 2.0 全链路闭环脚注");

      const reopened = await parseDocx(patched.bytes);
      expect(reopened.blocks[1]?.format?.tabStops?.[0]).toMatchObject({
        pos: 2400,
        val: "right",
        leader: "dot",
      });
    } finally {
      ed.destroy();
    }
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003
describe("DOCX 2.0 Phase 6: v2SessionStore 生命周期与 resolveDocxFontStack 度量兼容字体栈", () => {
  it("v2SessionStore 管理字节基线、增量覆写聚合并在 commit 后清空待写回项", async () => {
    const {
      clearDocxV2Session,
      commitDocxV2SavedBytes,
      getDocxV2Session,
      peekDocxV2PatchOptions,
      recordDocxV2HeaderFooterOverride,
      recordDocxV2NoteOverride,
      recordDocxV2StyleOverride,
      setDocxV2BaseSession,
    } = await import("../../../docxEngine/index");
    const { resolveDocxFontStack } = await import("../../../documentLayout/fonts");

    const path = "p6-session.draft.docx";
    setDocxV2BaseSession(path, new Uint8Array([1, 2, 3]), null);
    expect(peekDocxV2PatchOptions(path)).toBeUndefined();

    recordDocxV2StyleOverride(path, "Heading1", { colorHex: "#0F4761" });
    recordDocxV2HeaderFooterOverride(path, "word/header1.xml", "header", [{ text: "页眉 {PAGE}", align: "center" }]);
    recordDocxV2NoteOverride(path, "footnote", { upsert: [{ text: "脚注 1" }] });

    const opts = peekDocxV2PatchOptions(path);
    expect(opts?.styleOverrides?.Heading1?.colorHex).toBe("#0F4761");
    expect(opts?.headerFooterOverrides?.["word/header1.xml"]?.kind).toBe("header");
    expect(opts?.noteOverrides?.footnote?.upsert?.[0]?.text).toBe("脚注 1");

    commitDocxV2SavedBytes(path, new Uint8Array([4, 5, 6, 7]));
    expect(getDocxV2Session(path)?.baseBytes.byteLength).toBe(4);
    expect(peekDocxV2PatchOptions(path)).toBeUndefined();
    clearDocxV2Session(path);
    expect(getDocxV2Session(path)).toBeNull();

    // resolveDocxFontStack 接入度量兼容字体栈（Calibri → Carlito）
    expect(resolveDocxFontStack("Calibri").fontFamily).toContain("Carlito");
    expect(resolveDocxFontStack("Cambria").fontFamily).toContain("Caladea");
  });
});

// covers: BR-ED-DATA-002, BR-ED-DATA-010
describe("ED-AUDIT-PHASE1B: buildEditorExtensions 按格式分层装配隔离", () => {
  it("markdown / html_file / text 剥离 DOCX 专属扩展，full/html 保留完整扩展栈", () => {
    const namesOf = (profile?: Parameters<typeof buildEditorExtensions>[0]) =>
      new Set(buildEditorExtensions(profile).map((ext) => ext.name));

    const fullNames = namesOf();
    const mdNames = namesOf("markdown");
    const htmlNames = namesOf("html_file");
    const textNames = namesOf("text");

    for (const docxOnly of [
      "pagination",
      "ooxmlNativeAttrs",
      "protectedDocxObject",
      "coverPage",
      "shape",
      "columnChart",
      "tocBlock",
      "ruby",
    ]) {
      expect(fullNames.has(docxOnly)).toBe(true);
      expect(mdNames.has(docxOnly)).toBe(false);
      expect(htmlNames.has(docxOnly)).toBe(false);
      expect(textNames.has(docxOnly)).toBe(false);
    }

    expect(mdNames.has("underline")).toBe(false);
    expect(mdNames.has("embeddedComponent")).toBe(true);
    expect(mdNames.has("taskList")).toBe(true);
    expect(textNames.has("blockId")).toBe(true);
    expect(textNames.has("diffDecoration")).toBe(true);
    expect(textNames.has("table")).toBe(false);
  });
});

// covers: BR-ED-DATA-003, BR-DOC-DATA-002
describe("ED-WRAP-ROUNDTRIP-01: 图片/图表/形状/文本框统一环绕方式 DOM 同步与 DOCX 往返", () => {
  it("图片/图表/形状/文本框均将 ooxmlWrap 同步至对应 NodeView 的 data-ooxml-wrap 属性", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const editor = new Editor({
      element: host,
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "image", attrs: { src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", ooxmlWrap: "square-right" } }],
          },
          {
            type: "shape",
            attrs: { preset: "rect", width: 160, height: 80, text: "形状", ooxmlWrap: "front" },
          },
          {
            type: "columnChart",
            attrs: { title: "图表", columns: [{ label: "Q1", value: 10 }], ooxmlWrap: "square-left" },
          },
          {
            type: "protectedDocxObject",
            attrs: { docxProtected: "1", docxProtectedKind: "textbox", binderAuthored: "1", editLayout: "1", ooxmlWrap: "behind" },
            content: [{ type: "protectedDocxLine", content: [{ type: "protectedDocxRun", attrs: { slot: 0 }, content: [{ type: "text", text: "文本框" }] }] }],
          },
        ],
      },
    });
    try {
      expect(host.querySelector(".ed-img-view")?.getAttribute("data-ooxml-wrap")).toBe("square-right");
      expect(host.querySelector(".ed-shape-node")?.getAttribute("data-ooxml-wrap")).toBe("front");
      expect(host.querySelector(".ed-column-chart")?.getAttribute("data-ooxml-wrap")).toBe("square-left");
      expect(host.querySelector(".ed-protected-object")?.getAttribute("data-ooxml-wrap")).toBe("behind");
    } finally {
      editor.destroy();
      host.remove();
    }
  });

  it("patchDocxFromPmJson → parseDocx → docxModelToPmJson 无损往返图片/图表/形状/文本框的 ooxmlWrap", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/pmToDocxPatch");

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>init</w:t></w:r></w:p></w:body></w:document>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    );
    const baseBytes = new Uint8Array(await zip.generateAsync({ type: "uint8array" }));

    const png1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "image", attrs: { src: png1x1, alt: "环绕图", width: "120", ooxmlWrap: "square-right" } }],
        },
        {
          type: "columnChart",
          attrs: { title: "环绕图柱状图", columns: [{ label: "A", value: 12 }, { label: "B", value: 24 }], ooxmlWrap: "square-left" },
        },
        {
          type: "shape",
          attrs: { preset: "rect", width: 160, height: 80, text: "浮层形状", ooxmlWrap: "front" },
        },
        {
          type: "protectedDocxObject",
          attrs: { docxProtected: "1", docxProtectedKind: "textbox", binderAuthored: "1", editLayout: "1", paperStyle: "width:200px; min-height:80px", ooxmlWrap: "behind" },
          content: [{ type: "protectedDocxLine", content: [{ type: "protectedDocxRun", attrs: { slot: 0 }, content: [{ type: "text", text: "底层文本框" }] }] }],
        },
      ],
    };

    const patched = await patchDocxFromPmJson(baseBytes, pmDoc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const docXml = await outZip.file("word/document.xml")!.async("string");

    // 验证 OOXML 输出包含标准 <wp:anchor> 与 <w10:wrap>
    expect(docXml).toContain("<wp:anchor ");
    expect(docXml).toContain('<wp:wrapSquare wrapText="bothSides"/>');
    expect(docXml).toContain("<wp:align>right</wp:align>");
    expect(docXml).toContain('<w10:wrap type="none"/>');
    expect(docXml).toContain("z-index:251658240");
    expect(docXml).toContain("z-index:-251658240");

    // 反向解析回 ProseMirror JSON，确认 4 类对象 ooxmlWrap 全部无损还原
    const reparsed = await parseDocx(patched.bytes);
    const rePm = docxModelToPmJson(reparsed);
    const flatNodes: Array<{ type?: string; attrs?: Record<string, unknown> }> = [];
    const walk = (n: { type?: string; attrs?: Record<string, unknown>; content?: Array<{ type?: string; attrs?: Record<string, unknown>; content?: unknown[] }> }) => {
      flatNodes.push(n);
      if (Array.isArray(n.content)) {
        for (const child of n.content) walk(child as never);
      }
    };
    walk(rePm.doc as never);

    const summary = flatNodes
      .filter((n) => n.type && n.type !== "doc" && n.type !== "paragraph" && n.type !== "text" && n.type !== "protectedDocxLine" && n.type !== "protectedDocxRun")
      .map((n) => ({ type: n.type, kind: n.attrs?.docxProtectedKind, ooxmlWrap: n.attrs?.ooxmlWrap }));
    expect(summary).toEqual([
      { type: "image", kind: undefined, ooxmlWrap: "square-right" },
      { type: "columnChart", kind: undefined, ooxmlWrap: "square-left" },
      { type: "shape", kind: undefined, ooxmlWrap: "front" },
      { type: "protectedDocxObject", kind: "textbox", ooxmlWrap: "behind" },
    ]);
  });

  it("ED-X-R-09 Phase 1: 句中图片切换四周环绕或上下型时自动提升为独立锚点段且正文不断裂", async () => {
    const { setObjectWrapMode } = await import("../../../services/edObjectCommands");
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: '<p>受保<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" alt="图">护占位</p>',
    });
    try {
      let imgPos = -1;
      editor.state.doc.descendants((n, pos) => {
        if (n.type.name === "image") imgPos = pos;
      });
      expect(imgPos).toBeGreaterThan(0);

      const tr = editor.state.tr;
      const res = setObjectWrapMode(tr, imgPos, "square-left");
      expect(res.ok).toBe(true);
      editor.view.dispatch(tr);

      // 文档变为 2 个段落：第 1 段为独立图片段（带 square-left），第 2 段为完整正文「受保护占位」
      expect(editor.state.doc.childCount).toBe(2);
      const firstPara = editor.state.doc.child(0);
      const secondPara = editor.state.doc.child(1);
      expect(firstPara.childCount).toBe(1);
      expect(firstPara.firstChild?.type.name).toBe("image");
      expect(firstPara.firstChild?.attrs.ooxmlWrap).toBe("square-left");
      expect(secondPara.textContent).toBe("受保护占位");
    } finally {
      editor.destroy();
    }
  });

  it("ED-X-R-09 Phase 2: front/behind 浮动偏移坐标（layoutOffsetX/Y）经 OOXML posOffset 与 VML margin 双向往返", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/pmToDocxPatch");

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>init</w:t></w:r></w:p></w:body></w:document>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    );
    const baseBytes = new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
    const png1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "image", attrs: { src: png1x1, alt: "浮层图", width: "120", ooxmlWrap: "front", layoutOffsetX: 120, layoutOffsetY: -24 } }],
        },
        {
          type: "protectedDocxObject",
          attrs: { docxProtected: "1", docxProtectedKind: "textbox", binderAuthored: "1", editLayout: "1", paperStyle: "width:200px; min-height:80px", ooxmlWrap: "behind", layoutOffsetX: 80, layoutOffsetY: 36 },
          content: [{ type: "protectedDocxLine", content: [{ type: "protectedDocxRun", attrs: { slot: 0 }, content: [{ type: "text", text: "偏移文本框" }] }] }],
        },
      ],
    };

    const patched = await patchDocxFromPmJson(baseBytes, pmDoc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const docXml = await outZip.file("word/document.xml")!.async("string");
    expect(docXml).toContain("<wp:posOffset>1143000</wp:posOffset>");
    expect(docXml).toContain("<wp:posOffset>-228600</wp:posOffset>");
    expect(docXml).toContain("margin-left:60.00pt;margin-top:27.00pt");

    const reparsed = await parseDocx(patched.bytes);
    const rePm = docxModelToPmJson(reparsed);
    const flat: Array<{ type?: string; attrs?: Record<string, unknown> }> = [];
    const walk = (n: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] }) => {
      flat.push(n);
      if (Array.isArray(n.content)) for (const c of n.content) walk(c as never);
    };
    walk(rePm.doc as never);

    const img = flat.find((n) => n.type === "image");
    const tb = flat.find((n) => n.type === "protectedDocxObject" && n.attrs?.docxProtectedKind === "textbox");
    expect(img?.attrs?.ooxmlWrap).toBe("front");
    expect(img?.attrs?.layoutOffsetX).toBe(120);
    expect(img?.attrs?.layoutOffsetY).toBe(-24);
    expect(tb?.attrs?.ooxmlWrap).toBe("behind");
    expect(tb?.attrs?.layoutOffsetX).toBe(80);
    expect(tb?.attrs?.layoutOffsetY).toBe(36);
  });

  it("CoverPage 版式/主题色/对齐切换、带 allowProtectedMutation 删除及 DOCX 原生双向往返", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/pmToDocxPatch");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>正文段落</p>",
    });
    try {
      expect(
        editor.commands.insertCoverPage({
          coverStyle: "darkblock",
          accentColor: "#0F766E",
          coverAlign: "right",
          title: "年度技术白皮书",
          subtitle: "架构演进",
          author: "研发团队",
          date: "2026-11-28",
        }),
      ).toBe(true);

      const coverNode = editor.state.doc.child(0);
      expect(coverNode.type.name).toBe("coverPage");
      expect(coverNode.attrs.coverStyle).toBe("darkblock");
      expect(coverNode.attrs.accentColor).toBe("#0F766E");
      expect(coverNode.attrs.coverAlign).toBe("right");

      const coverEl = editor.view.dom.querySelector<HTMLElement>(".ed-cover-page");
      expect(coverEl?.classList.contains("ed-cover-style-darkblock")).toBe(true);
      expect(coverEl?.classList.contains("ed-cover-align-right")).toBe(true);
      expect(coverEl?.getAttribute("data-cover-accent")).toBe("#0F766E");

      // 端到端 DOCX 写回与重开还原
      const zip = new JSZip();
      zip.file(
        "[Content_Types].xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      );
      zip.file(
        "_rels/.rels",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      );
      zip.file(
        "word/document.xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>placeholder</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
      );
      const baseBytes = await zip.generateAsync({ type: "uint8array" });
      const patched = await patchDocxFromPmJson(baseBytes, editor.getJSON());
      const outZip = await JSZip.loadAsync(patched.bytes);
      const docXml = await outZip.file("word/document.xml")!.async("string");
      expect(docXml).toContain('binder:cover:style=darkblock;accent=#0F766E;align=right');
      expect(docXml).toContain('w:fill="0F766E"');
      expect(docXml).toContain('w:val="right"');

      const reparsed = await parseDocx(patched.bytes);
      const rePm = docxModelToPmJson(reparsed);
      const restoredCover = rePm.doc.content?.find((n) => n.type === "coverPage");
      expect(restoredCover?.attrs?.coverStyle).toBe("darkblock");
      expect(restoredCover?.attrs?.accentColor).toBe("#0F766E");
      expect(restoredCover?.attrs?.coverAlign).toBe("right");

      // 光标在封面内部时，带 allowProtectedMutation 的删除必须成功
      editor.commands.setTextSelection(3);
      editor.view.dispatch(
        editor.state.tr
          .delete(0, coverNode.nodeSize)
          .setMeta("allowProtectedMutation", true),
      );
      expect(editor.state.doc.child(0).type.name).toBe("paragraph");
    } finally {
      editor.destroy();
    }
  });

  it("TocBlock 版式/页码/前导符/分页配置及 DOCX 原生右对齐制表位双向往返", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/pmToDocxPatch");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<h1>第一章 总览</h1><h2>1.1 背景</h2>",
    });
    try {
      expect(
        editor.commands.insertTocBlock({
          tocTitle: "本文目录",
          maxLevel: 4,
          tocStyle: "modern",
          showPageNumbers: true,
          leader: "dash",
          breakAfter: true,
        }),
      ).toBe(true);

      const tocEl = editor.view.dom.querySelector<HTMLElement>(".ed-toc");
      expect(tocEl?.classList.contains("ed-toc-style-modern")).toBe(true);
      expect(tocEl?.classList.contains("ed-toc-leader-dash")).toBe(true);
      expect(tocEl?.getAttribute("data-toc-break")).toBe("1");
      expect(tocEl?.querySelector(".ed-toc-actions")).toBeNull();

      const zip = new JSZip();
      zip.file(
        "[Content_Types].xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      );
      zip.file(
        "_rels/.rels",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      );
      zip.file(
        "word/document.xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>placeholder</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
      );
      const baseBytes = await zip.generateAsync({ type: "uint8array" });
      const patched = await patchDocxFromPmJson(baseBytes, editor.getJSON());
      const outZip = await JSZip.loadAsync(patched.bytes);
      const docXml = await outZip.file("word/document.xml")!.async("string");
      expect(docXml).toContain("binder:toc:style=modern;pages=1;leader=dash;break=1");
      expect(docXml).toContain('<w:tab w:val="right" w:leader="hyphen" w:pos="9026"/>');

      const reparsed = await parseDocx(patched.bytes);
      const rePm = docxModelToPmJson(reparsed);
      const restoredToc = rePm.doc.content?.find((n) => n.type === "tocBlock");
      expect(restoredToc?.attrs?.tocTitle).toBe("本文目录");
      expect(restoredToc?.attrs?.tocStyle).toBe("modern");
      expect(restoredToc?.attrs?.showPageNumbers).toBe(true);
      expect(restoredToc?.attrs?.leader).toBe("dash");
      expect(restoredToc?.attrs?.breakAfter).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  // covers: BR-DOC-DATA-002
  it("删除段内混排图片/公式/超链接且文字不变时，patchDocxFromPmJson 必须重建段落而非复活旧 origXml", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/pmToDocxPatch");

    const tinyPng = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
      (c) => c.charCodeAt(0),
    );
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/><Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>',
    );
    zip.file("word/media/image1.png", tinyPng);
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">' +
        "<w:body>" +
        '<w:p><w:r><w:t>前缀文字</w:t></w:r><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="952500"/><wp:docPr id="1" name="img1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="img1"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r><w:r><w:t>后缀文字</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>公式前</w:t></w:r><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath><w:r><w:t>公式后</w:t></w:r></w:p>' +
        '<w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>示例链接</w:t></w:r></w:hyperlink></w:p>' +
        "<w:sectPr/>" +
        "</w:body></w:document>",
    );

    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const { doc } = docxModelToPmJson(parsed);

    // 1. 删除第 0 段的混排图片（保留全部文字不变）
    const p0 = doc.content![0]!;
    expect(p0.content?.some((c) => c.type === "image")).toBe(true);
    p0.content = (p0.content ?? []).filter((c) => c.type !== "image");

    // 2. 删除第 1 段的公式节点（保留文字不变）
    const p1 = doc.content![1]!;
    p1.content = (p1.content ?? []).filter((c) => c.type !== "math");

    // 3. 取消第 2 段的超链接 mark（保留文字不变）
    const p2 = doc.content![2]!;
    p2.content = (p2.content ?? []).map((c) => ({
      ...c,
      marks: (c.marks ?? []).filter((m) => m.type !== "link"),
    }));

    const patched = await patchDocxFromPmJson(baseBytes, doc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");

    expect(outDocXml).not.toContain("<w:drawing");
    expect(outDocXml).not.toContain("<a:blip");
    expect(outDocXml).not.toContain("<m:oMath");
    expect(outDocXml).not.toContain("<w:hyperlink");
    expect(outDocXml).toContain("前缀文字");
    expect(outDocXml).toContain("后缀文字");
    expect(outDocXml).toContain("示例链接");
  });

  // covers: BR-DOC-DATA-002
  it("VML 文本框 px→pt 换算防 WPS 宽度溢出，且五角星等非矩形形状输出标准 coordsize + VML path 双向往返", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/pmToDocxPatch");

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:body>' +
        '<w:p><w:r><w:pict><v:shape id="binder_textbox_113" style="width:588px;height:76px" fillcolor="#F0F9FF" strokecolor="#0284C7" strokeweight="0.75pt"><v:textbox><w:txbxContent><w:p><w:r><w:t>文本框内容</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>' +
        "<w:sectPr/></w:body></w:document>",
    );
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "protectedDocxObject",
          attrs: {
            docxIndex: "0",
            label: "文本框",
            kind: "textbox",
            editable: true,
            paperStyle: "width:588px;height:76px;background-color:#F0F9FF;border-color:#0284C7;",
          },
          content: [
            {
              type: "protectedDocxLine",
              content: [{ type: "text", text: "文本框内容" }],
            },
          ],
        },
        {
          type: "shape",
          attrs: {
            preset: "star5",
            width: 264,
            height: 260,
            fillColor: "#E0F2FE",
            strokeColor: "#0369A1",
            strokeWidthPx: 1,
          },
        },
        {
          type: "shape",
          attrs: {
            preset: "ellipse",
            width: 160,
            height: 90,
            fillColor: "#DCFCE7",
            strokeColor: "#15803D",
          },
        },
      ],
    };

    const patched = await patchDocxFromPmJson(baseBytes, pmDoc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");

    // 1. 文本框 588px/76px 必须换算为 441pt/57pt，不再输出 px
    expect(outDocXml).toContain("width:441pt;height:57pt");
    expect(outDocXml).not.toContain("width:588px");

    // 2. 五角星与椭圆必须带有 coordsize 与精确 VML path，不再是裸矩形
    expect(outDocXml).toContain('alt="star5" coordsize="21600,21600" path="m 10800,0 l ');
    expect(outDocXml).toContain('alt="ellipse" coordsize="21600,21600" path="m 10800,0 c ');

    // 3. 重新解析往返，Binder 仍能无损还原 star5 与 ellipse 预设
    const reparsed = await parseDocx(patched.bytes);
    const rePm = docxModelToPmJson(reparsed);
    const shapes = (rePm.doc.content ?? []).filter((n) => n.type === "shape");
    expect(shapes.map((s) => s.attrs?.preset)).toEqual(["star5", "ellipse"]);
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-007
  it("表格 gridSpan + vMerge + tblGrid 双向往返无损，且对缺单元格短行不破坏跨列合并", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson } = await import("../../../docxEngine/index");

    const buildZipWithBody = async (bodyXml: string) => {
      const zip = new JSZip();
      zip.file(
        "[Content_Types].xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          "</Types>",
      );
      zip.file(
        "_rels/.rels",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          "</Relationships>",
      );
      zip.file(
        "word/document.xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
          bodyXml +
          "<w:sectPr/></w:body></w:document>",
      );
      return zip.generateAsync({ type: "uint8array" });
    };

    // Case 1: 标准 4 列合并表（Row 0/3 gridSpan=2，Row 1-2 Col 0 vMerge restart/continue）
    const tblXml =
      '<w:tbl>' +
      '<w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="2200"/><w:gridCol w:w="2200"/><w:gridCol w:w="2400"/><w:gridCol w:w="2200"/></w:tblGrid>' +
      '<w:tr><w:trPr><w:tblHeader/></w:trPr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>模块分层</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="4600" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>原生特性验证项</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>预期结论</w:t></w:r></w:p></w:tc>' +
      "</w:tr>" +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>PRV 原生预览</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>R1C1</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>R1C2</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>R1C3</w:t></w:r></w:p></w:tc>' +
      "</w:tr>" +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/><w:vMerge/></w:tcPr><w:p/></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>R2C1</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>R2C2</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>R2C3</w:t></w:r></w:p></w:tc>' +
      "</w:tr>" +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>DOC 块修补</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="4600" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>textbox</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2200" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>零损耗</w:t></w:r></w:p></w:tc>' +
      "</w:tr></w:tbl>";

    const bytes1 = await buildZipWithBody(tblXml);
    const parsed1 = await parseDocx(bytes1);
    const { doc: pm1 } = docxModelToPmJson(parsed1);
    const tbl1 = pm1.content![0]!;
    expect(tbl1.type).toBe("table");
    // 修改一个单元格触发 patchDocxFromPmJson 重建 <w:tbl>
    tbl1.content![3]!.content![0]!.content![0]!.content = [{ type: "text", text: "DOC 块修补-已改" }];

    const patched = await patchDocxFromPmJson(bytes1, pm1);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain('<w:vMerge w:val="restart"/>');
    expect(outXml).toContain("<w:vMerge/>");
    // 跨列 tcW 应为两列之和（~4605 dxa），绝不是单列 2205 dxa
    expect(outXml).toMatch(/<w:tcW w:w="46\d\d" w:type="dxa"\/><w:gridSpan w:val="2"\/>/);

    // 重开后应仍为精确 4 列且无多余列，gridSpan=2 与 rowspan=2 均保真
    const reparsed = await parseDocx(patched.bytes);
    const { doc: pm2 } = docxModelToPmJson(reparsed);
    const tbl2 = pm2.content![0]!;
    expect(tbl2.content![0]!.content!.map((c) => c.attrs?.colspan)).toEqual([1, 2, 1]);
    expect(tbl2.content![1]!.content![0]!.attrs?.rowspan).toBe(2);
    expect(tbl2.content![2]!.content!.length).toBe(3); // Col 0 被 vMerge 合并省略
    expect(tbl2.content![3]!.content!.map((c) => c.attrs?.colspan)).toEqual([1, 2, 1]);

    // Case 2: 历史残缺短行（Row 2 仅 3 格，且 Row 0/3 gridSpan=2 的 tcW 被误写为单列 2205）
    const legacyShortRowXml =
      '<w:tbl>' +
      '<w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>' +
      '<w:tblGrid><w:gridCol w:w="2200"/><w:gridCol w:w="2200"/><w:gridCol w:w="2400"/><w:gridCol w:w="2200"/></w:tblGrid>' +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>模块分层</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>原生特性验证项</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>预期结论</w:t></w:r></w:p></w:tc>' +
      "</w:tr>" +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>C</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>D</w:t></w:r></w:p></w:tc>' +
      "</w:tr>" +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>E</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>F</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>G</w:t></w:r></w:p></w:tc>' +
      "</w:tr>" +
      '<w:tr>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>H</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>I</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:tcPr><w:tcW w:w="2205" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>J</w:t></w:r></w:p></w:tc>' +
      "</w:tr></w:tbl>";

    const bytes2 = await buildZipWithBody(legacyShortRowXml);
    const parsed2 = await parseDocx(bytes2);
    const { doc: pmLegacy } = docxModelToPmJson(parsed2);
    const tblLegacy = pmLegacy.content![0]!;
    // 仍为 4 列，Row 0/3 保留 gridSpan=2，Row 2 自动在末尾补齐 1 个空格
    expect(tblLegacy.content![0]!.content!.map((c) => c.attrs?.colspan)).toEqual([1, 2, 1]);
    expect(tblLegacy.content![2]!.content!.length).toBe(4);
    expect(tblLegacy.content![3]!.content!.map((c) => c.attrs?.colspan)).toEqual([1, 2, 1]);
  });
  // covers: BR-DOC-DATA-002, BR-ED-DATA-007
  it("WPS 不透明样式 id：封面 SDT(binder-cover-page)、目录条目与 Quote 样式在草稿中不退化为普通段落", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson } = await import("../../../docxEngine/index");
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
    zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="2"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="16"><w:name w:val="Quote"/></w:style><w:style w:type="paragraph" w:styleId="9"><w:name w:val="toc 1"/></w:style></w:styles>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
      '<w:sdt><w:sdtPr><w:tag w:val="binder-cover-page"/><w:docPartObj><w:docPartGallery w:val="AutoText"/></w:docPartObj></w:sdtPr><w:sdtContent><w:p><w:r><w:t>封面标题</w:t></w:r></w:p><w:p><w:r><w:t>封面副标题</w:t></w:r></w:p></w:sdtContent></w:sdt>' +
      '<w:sdt><w:sdtPr><w:tag w:val="binder-toc"/><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent><w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \\o "1-3" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r></w:p><w:p><w:pPr><w:pStyle w:val="9"/></w:pPr><w:r><w:t>第一章 概述</w:t></w:r></w:p><w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:sdtContent></w:sdt>' +
      '<w:p><w:pPr><w:pStyle w:val="2"/></w:pPr><w:r><w:t>第一章 概述</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:pStyle w:val="16"/></w:pPr><w:r><w:t>引用内容</w:t></w:r></w:p>' +
      '<w:sectPr/></w:body></w:document>');
    const parsed = await parseDocx(await zip.generateAsync({ type: "uint8array" }));
    const { doc } = docxModelToPmJson(parsed);
    const types = (doc.content ?? []).map((n) => n.type);
    expect(types[0]).toBe("coverPage");
    expect(types).toContain("tocBlock");
    expect(types).toContain("blockquote");
    const toc = doc.content!.find((n) => n.type === "tocBlock")!;
    const entries = JSON.parse(String(toc.attrs?.entriesJson));
    expect(entries.map((e: { text: string }) => e.text)).toEqual(["第一章 概述"]);
    expect(entries[0].level).toBe(1);
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-007
  it("草稿中的原生 <c:chart> 常规图表直接升格为可编辑 columnChart（含工具栏/Ribbon 语义），未编辑字节级保留原图、编辑后原生写回", async () => {
    const JSZip = (await import("jszip")).default;
    const { Editor } = await import("@tiptap/core");
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson } = await import("../../../docxEngine/index");
    const { buildEditorExtensions } = await import("./index");

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>' +
        "</Types>",
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>",
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rIdChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/>' +
        "</Relationships>",
    );
    zip.file(
      "word/charts/chart1.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
        "<c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>原生链路性能对比</a:t></a:r></a:p></c:rich></c:tx></c:title>" +
        "<c:plotArea><c:barChart><c:barDir val=\"col\"/><c:ser><c:idx val=\"0\"/><c:order val=\"0\"/>" +
        "<c:tx><c:strRef><c:strCache><c:ptCount val=\"1\"/><c:pt idx=\"0\"><c:v>Binder</c:v></c:pt></c:strCache></c:strRef></c:tx>" +
        "<c:spPr><a:solidFill><a:srgbClr val=\"C0504D\"/></a:solidFill></c:spPr>" +
        "<c:cat><c:strRef><c:strCache><c:ptCount val=\"2\"/><c:pt idx=\"0\"><c:v>首开</c:v></c:pt><c:pt idx=\"1\"><c:v>写回</c:v></c:pt></c:strCache></c:strRef></c:cat>" +
        "<c:val><c:numRef><c:numCache><c:ptCount val=\"2\"/><c:pt idx=\"0\"><c:v>18</c:v></c:pt><c:pt idx=\"1\"><c:v>6</c:v></c:pt></c:numCache></c:numRef></c:val>" +
        "</c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>",
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
        'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
        'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        "<w:body>" +
        "<w:p><w:r><w:drawing><wp:inline><wp:extent cx=\"4572000\" cy=\"2590800\"/><wp:docPr id=\"1\" name=\"Chart 1\"/>" +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdChart1"/></a:graphicData></a:graphic>' +
        "</wp:inline></w:drawing></w:r></w:p>" +
        "<w:p><w:r><w:t>后续正文段落</w:t></w:r></w:p>" +
        "<w:sectPr/></w:body></w:document>",
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);

    const chartNode = doc.content!.find((n) => n.type === "columnChart");
    expect(chartNode).toBeTruthy();
    expect(doc.content!.some((n) => n.type === "protectedDocxObject")).toBe(false);
    expect(chartNode?.attrs?.title).toBe("原生链路性能对比");
    expect(chartNode?.attrs?.chartType).toBe("column");
    expect(chartNode?.attrs?.categories).toEqual(["首开", "写回"]);
    expect(chartNode?.attrs?.series).toEqual([{ name: "Binder", color: "#C0504D", values: [18, 6] }]);
    expect(typeof chartNode?.attrs?.nativeChartSnapshot).toBe("string");

    const host = document.createElement("div");
    const editor = new Editor({
      element: host,
      extensions: buildEditorExtensions("html"),
      content: doc,
    });
    let jsonFromEditor: import("@tiptap/core").JSONContent;
    try {
      const domEl = host.querySelector("figure.ed-column-chart");
      expect(domEl).not.toBeNull();
      expect(domEl?.querySelector("svg")).not.toBeNull();
      expect(domEl?.querySelectorAll("svg rect").length).toBeGreaterThanOrEqual(2);
      expect(domEl?.textContent).toContain("原生链路性能对比");
      // 经过 TipTap/PM 补全默认属性后，getJSON() 的快照指纹仍须完全匹配
      jsonFromEditor = editor.getJSON();
    } finally {
      editor.destroy();
    }

    // 1) 未修改图表、仅修改后续段落文本并写回：原 <c:chart r:id="rIdChart1"> 与 chart1.xml 必须字节级零损耗保留
    jsonFromEditor.content![1]!.content = [{ type: "text", text: "后续正文已编辑" }];
    const patchedUnchanged = await patchDocxFromPmJson(bytes, jsonFromEditor);
    const outZip1 = await JSZip.loadAsync(patchedUnchanged.bytes);
    const outDocXml1 = await outZip1.file("word/document.xml")!.async("string");
    expect(outDocXml1).toContain("后续正文已编辑");
    expect(outDocXml1).toContain('r:id="rIdChart1"');
    expect(await outZip1.file("word/charts/chart1.xml")!.async("string")).toContain("原生链路性能对比");

    // 2) 编辑图表标题并写回：触发原生重写，写出最新标题的新 chart XML
    const editedJson = JSON.parse(JSON.stringify(jsonFromEditor));
    editedJson.content[0].attrs.title = "已编辑图表标题";
    const patchedEdited = await patchDocxFromPmJson(bytes, editedJson);
    const outZip2 = await JSZip.loadAsync(patchedEdited.bytes);
    const chartFiles = Object.keys(outZip2.files).filter((p) => p.startsWith("word/charts/") && p.endsWith(".xml"));
    const allChartXml = (await Promise.all(chartFiles.map((p) => outZip2.file(p)!.async("string")))).join("\n");
    expect(allChartXml).toContain("已编辑图表标题");
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-007
  it("WPS/Word 复杂域超链接（含 \\l 内部书签与 fldSimple）折叠为可编辑富文本段落并无损回写 w:anchor，\\m 图像映射仍受保护", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
        // 1) WPS 风格富文本段落：加粗 + 颜色 + 高亮 + 分段 instrText HYPERLINK（含 &quot;、\t "_blank"、\* MERGEFORMAT）
        '<w:p>' +
        '<w:r><w:t xml:space="preserve">富文本行内样式：</w:t></w:r>' +
        '<w:r><w:rPr><w:b/></w:rPr><w:t>加粗</w:t></w:r>' +
        '<w:r><w:t xml:space="preserve"> · </w:t></w:r>' +
        '<w:r><w:rPr><w:color w:val="C00000"/></w:rPr><w:t>红字</w:t></w:r>' +
        '<w:r><w:t xml:space="preserve"> · </w:t></w:r>' +
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
        '<w:r><w:instrText xml:space="preserve"> HYPERLINK </w:instrText></w:r>' +
        '<w:r><w:instrText xml:space="preserve">&quot;https://example.com/docs&quot; \\t &quot;_blank&quot; \\o &quot;官网&quot; \\* MERGEFORMAT </w:instrText></w:r>' +
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
        '<w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr><w:t>外部超链接</w:t></w:r>' +
        '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
        "</w:p>" +
        // 2) fldSimple HYPERLINK 段落
        '<w:p><w:r><w:t>简单域：</w:t></w:r><w:fldSimple w:instr="HYPERLINK &quot;https://binder.dev&quot;"><w:r><w:t>Binder</w:t></w:r></w:fldSimple></w:p>' +
        // 3) 带 \l 内部书签开关的超链接域 → 折叠为 #sec1 行内链接，编辑后写回 <w:hyperlink w:anchor="sec1">
        '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK \\l &quot;sec1&quot; </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>跳转章节</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>' +
        // 4) 带 \m 图像映射等非常规语义开关的超链接域 → 仍受保护
        '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK &quot;https://example.com&quot; \\m </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>图像映射</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>' +
        "<w:sectPr/></w:body></w:document>",
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const nodes = doc.content ?? [];

    // 段落 1 必须为可编辑 paragraph，不得退化为 protectedDocxObject
    expect(nodes[0]?.type).toBe("paragraph");
    const p1Link = (nodes[0]?.content ?? []).find(
      (n) => n.text === "外部超链接" && (n.marks ?? []).some((m) => m.type === "link"),
    );
    expect(p1Link).toBeTruthy();
    expect(p1Link?.marks?.find((m) => m.type === "link")?.attrs?.href).toBe("https://example.com/docs");
    const p1Bold = (nodes[0]?.content ?? []).find(
      (n) => n.text === "加粗" && (n.marks ?? []).some((m) => m.type === "bold"),
    );
    expect(p1Bold).toBeTruthy();

    // 段落 2（fldSimple HYPERLINK）也折叠为可编辑 paragraph 且带 link mark
    expect(nodes[1]?.type).toBe("paragraph");
    const p2Link = (nodes[1]?.content ?? []).find(
      (n) => n.text === "Binder" && (n.marks ?? []).some((m) => m.type === "link"),
    );
    expect(p2Link?.marks?.find((m) => m.type === "link")?.attrs?.href).toBe("https://binder.dev");

    // 段落 3（\l 内部书签超链接域）折叠为可编辑 paragraph 且带 #sec1 锚点链接
    expect(nodes[2]?.type).toBe("paragraph");
    const p3Link = (nodes[2]?.content ?? []).find(
      (n) => n.text === "跳转章节" && (n.marks ?? []).some((m) => m.type === "link"),
    );
    expect(p3Link?.marks?.find((m) => m.type === "link")?.attrs?.href).toBe("#sec1");

    // 段落 4（\m 图像映射）保持受保护透传
    expect(nodes[3]?.type).toBe("protectedDocxObject");

    // 未编辑段落 1 直接写回：字节级保留原始 fldChar XML
    const unchanged = await patchDocxFromPmJson(bytes, doc);
    const unchangedXml = await (await JSZip.loadAsync(unchanged.bytes)).file("word/document.xml")!.async("string");
    expect(unchangedXml).toContain('w:fldCharType="begin"');
    expect(unchangedXml).toContain("https://example.com/docs");

    // 编辑段落 1 与段落 3 后写回：外部链接写 r:id，内部书签写 <w:hyperlink w:anchor="sec1">
    const editedDoc = JSON.parse(JSON.stringify(doc));
    editedDoc.content[0].content[0].text = "已编辑富文本：";
    editedDoc.content[2].content[0].text = "跳转到第一章";
    const edited = await patchDocxFromPmJson(bytes, editedDoc);
    const editedZip = await JSZip.loadAsync(edited.bytes);
    const editedXml = await editedZip.file("word/document.xml")!.async("string");
    const editedRels = await editedZip.file("word/_rels/document.xml.rels")!.async("string");
    expect(editedXml).toContain("已编辑富文本：");
    expect(editedXml).toContain("<w:hyperlink ");
    expect(editedXml).toContain('<w:hyperlink w:anchor="sec1">');
    expect(editedXml).toContain("跳转到第一章");
    expect(editedRels).toContain("https://example.com/docs");
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("buildDocxStylesCss 还原 WPS 样式表中的 Quote 斜体/字色/灰蓝左竖线/透明底纹及标题颜色，并在 blockquote DOM 输出 data-ooxml-style-id", async () => {
    const JSZip = (await import("jszip")).default;
    const { Editor } = await import("@tiptap/core");
    const { parseDocx, docxModelToPmJson, buildDocxStylesCss } = await import("../../../docxEngine/index");
    const { buildEditorExtensions } = await import("./index");

    const zip = new JSZip();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    );
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}>` +
        '<w:style w:type="paragraph" w:styleId="2"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="0F4761"/><w:sz w:val="36"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="16"><w:name w:val="Quote"/><w:pPr><w:pBdr><w:left w:val="single" w:color="94A3B8" w:sz="18" w:space="12"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="475569"/></w:rPr></w:style>' +
        "</w:styles>",
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
        '<w:p><w:pPr><w:pStyle w:val="2"/></w:pPr><w:r><w:t>第一章 样式</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="16"/></w:pPr><w:r><w:t>这是一段引用块</w:t></w:r></w:p>' +
        "<w:sectPr/></w:body></w:document>",
    );

    const parsed = await parseDocx(await zip.generateAsync({ type: "uint8array" }));
    const css = buildDocxStylesCss(parsed.styles);
    expect(css).toContain('[data-ooxml-style-id="2"]{color:#0F4761;}');
    expect(css).toContain('[data-ooxml-style-id="16"]{color:#475569;}');
    expect(css).toContain('[data-ooxml-style-id="16"]{font-style:italic;}');
    expect(css).toContain('blockquote[data-ooxml-style-id="16"]');
    expect(css).toContain('blockquote:has(> [data-ooxml-style-id="16"]){border-left:2.25pt solid #94A3B8;padding:2px 0 2px 12pt;margin-left:18.0pt;}');
    expect(css).toContain('blockquote:has(> [data-ooxml-style-id="16"]){background:transparent;}');

    const { doc } = docxModelToPmJson(parsed);
    const bq = doc.content!.find((n) => n.type === "blockquote");
    expect(bq?.attrs?.ooxmlStyleId).toBe("16");

    const host = document.createElement("div");
    const editor = new Editor({
      element: host,
      extensions: buildEditorExtensions("html"),
      content: doc,
    });
    try {
      const bqEl = host.querySelector('blockquote[data-ooxml-style-id="16"]');
      expect(bqEl).not.toBeNull();
      const h1El = host.querySelector('h1[data-ooxml-style-id="2"]');
      expect(h1El).not.toBeNull();
    } finally {
      editor.destroy();
    }
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("Callout 内部段落不重复继承外框 borderBottom，VML 文本框解析 <v:stroke> 边框色与线宽", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    const NS =
      'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:v="urn:schemas-microsoft-com:vml"';
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>` +
        // 1) 四边边框提示框 → callout 容器 + 内部段落不得带 borderBottom
        '<w:p><w:pPr><w:pBdr><w:top w:val="single" w:color="3B82F6" w:sz="8"/><w:left w:val="single" w:color="3B82F6" w:sz="24"/><w:bottom w:val="single" w:color="3B82F6" w:sz="8"/><w:right w:val="single" w:color="3B82F6" w:sz="8"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/></w:pPr><w:r><w:t>提示框内容</w:t></w:r></w:p>' +
        // 2) VML 文本框通过 <v:stroke> 指定边框色与线宽
        '<w:p><w:r><w:pict><v:shape style="width:420pt;height:54pt" fillcolor="#F0F9FF" filled="t" stroked="t"><v:stroke weight="1.5pt" color="#0284C7"/><v:textbox><w:txbxContent><w:p><w:r><w:t>VML 文本框</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>' +
        // 3) 无边框 VML 文本框（stroked="f"）
        '<w:p><w:r><w:pict><v:shape style="width:200pt;height:40pt" fillcolor="#FFFFFF" stroked="f"><v:textbox><w:txbxContent><w:p><w:r><w:t>无边框文本框</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>' +
        "<w:sectPr/></w:body></w:document>",
    );

    const parsed = await parseDocx(await zip.generateAsync({ type: "uint8array" }));
    const { doc } = docxModelToPmJson(parsed);
    const nodes = doc.content ?? [];

    const callout = nodes.find((n) => n.type === "callout");
    expect(callout).toBeTruthy();
    expect(callout?.content?.[0]?.attrs?.borderBottom).toBeUndefined();

    const textboxes = nodes.filter((n) => n.type === "protectedDocxObject" && n.attrs?.docxProtectedKind === "textbox");
    expect(textboxes).toHaveLength(2);
    expect(String(textboxes[0]?.attrs?.paperStyle)).toContain("border-color:#0284C7");
    expect(String(textboxes[0]?.attrs?.paperStyle)).toContain("border-width:1.5pt");
    expect(String(textboxes[0]?.attrs?.paperStyle)).toContain("background:#F0F9FF");
    expect(String(textboxes[1]?.attrs?.paperStyle)).toContain("border:none");
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003, BR-ED-DATA-007
  it("审计 P0/P1 综合回归：Quote/修订批注/OMML 公式/Callout 未改零损耗保留，反向去格式与编辑后正确写回", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson } = await import("../../../docxEngine/index");

    const zip = new JSZip();
    const NS =
      'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ' +
      'xmlns:v="urn:schemas-microsoft-com:vml"';
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    );
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:styles ${NS}>` +
        '<w:style w:type="paragraph" w:styleId="16"><w:name w:val="Quote"/><w:rPr><w:i/><w:color w:val="475569"/></w:rPr></w:style>' +
        "</w:styles>",
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>` +
        // 0: Quote 样式引用块
        '<w:p><w:pPr><w:pStyle w:val="16"/></w:pPr><w:r><w:t>未改引用块</w:t></w:r></w:p>' +
        // 1: 含原生修订 + 批注锚点的段落
        '<w:p><w:commentRangeStart w:id="1"/><w:r><w:t>正文</w:t></w:r><w:commentRangeEnd w:id="1"/><w:ins w:id="2" w:author="A"><w:r><w:t>新增</w:t></w:r></w:ins><w:del w:id="3" w:author="A"><w:r><w:delText>旧文</w:delText></w:r></w:del></w:p>' +
        // 2: 含原生行内 OMML 公式的段落
        '<w:p><w:r><w:t>能量 </w:t></w:r><m:oMath><m:r><m:t>E=mc</m:t></m:r></m:oMath><w:r><w:t> 守恒</w:t></w:r></w:p>' +
        // 3: Callout 提示框
        '<w:p><w:pPr><w:pBdr><w:top w:val="single" w:color="3B82F6" w:sz="8"/><w:left w:val="single" w:color="3B82F6" w:sz="24"/><w:bottom w:val="single" w:color="3B82F6" w:sz="8"/><w:right w:val="single" w:color="3B82F6" w:sz="8"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="EFF6FF"/></w:pPr><w:r><w:t>未改提示框</w:t></w:r></w:p>' +
        // 4: 居中加粗段落（用于测试反向取消格式）
        '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>居中粗体</w:t></w:r></w:p>' +
        // 5: 尾段（用于触发保存）
        '<w:p><w:r><w:t>尾段原文</w:t></w:r></w:p>' +
        "<w:sectPr/></w:body></w:document>",
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);

    // 1) 仅修改尾段文字，其余 Quote/修订批注/OMML/Callout 必须字节级零损耗保留
    const doc1 = JSON.parse(JSON.stringify(doc));
    doc1.content[5].content[0].text = "尾段已改";
    const res1 = await patchDocxFromPmJson(bytes, doc1);
    const xml1 = await (await JSZip.loadAsync(res1.bytes)).file("word/document.xml")!.async("string");
    expect(xml1).toContain('<w:pStyle w:val="16"/>');
    expect(xml1).toContain("<w:commentRangeStart");
    expect(xml1).toContain("<w:ins ");
    expect(xml1).toContain("<w:del ");
    expect(xml1).toContain("<m:oMath><m:r><m:t>E=mc</m:t></m:r></m:oMath>");
    expect(xml1).toContain('w:sz="24"'); // 原 Callout 左边框粗细未降级
    expect(xml1).toContain("尾段已改");

    // 2) 反向去格式（把居中粗体改成左对齐去粗体）+ 编辑 Quote 加入超链接：必须正确触发重建
    const doc2 = JSON.parse(JSON.stringify(doc));
    doc2.content[0].content[0].content = [
      { type: "text", text: "已改引用", marks: [{ type: "link", attrs: { href: "https://binder.dev" } }] },
    ];
    doc2.content[4].attrs.textAlign = "left";
    doc2.content[4].content = [{ type: "text", text: "居中粗体" }];
    const res2 = await patchDocxFromPmJson(bytes, doc2);
    const xml2 = await (await JSZip.loadAsync(res2.bytes)).file("word/document.xml")!.async("string");
    expect(xml2).toContain('<w:pStyle w:val="16"/>');
    expect(xml2).toContain("<w:hyperlink ");
    expect(xml2).toContain("已改引用");
    // 居中与粗体已移除
    const para4Match = /<w:p\b[^>]*>[^]*?居中粗体[^]*?<\/w:p>/.exec(xml2)?.[0] ?? "";
    expect(para4Match).not.toContain('w:val="center"');
    expect(para4Match).not.toContain("<w:b/>");
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("审计 P2 回归：脚注/尾注 noteRef 原子节点编辑后无损写回，表格样式表 tableDisplay 注入作用域 CSS", async () => {
    const JSZip = (await import("jszip")).default;
    const { Editor } = await import("@tiptap/core");
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson, buildDocxStylesCss } = await import("../../../docxEngine/index");
    const { buildEditorExtensions } = await import("./index");

    const zip = new JSZip();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>',
    );
    zip.file(
      "word/footnotes.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:footnotes ${W}>` +
        '<w:footnote w:id="1"><w:p><w:r><w:t>第一条脚注说明</w:t></w:r></w:p></w:footnote></w:footnotes>',
    );
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}>` +
        '<w:style w:type="table" w:styleId="GridBlue"><w:name w:val="Grid Blue"/>' +
        '<w:tblPr><w:tblBorders><w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/></w:tblBorders></w:tblPr>' +
        '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr><w:tcPr><w:shd w:val="clear" w:fill="156082"/></w:tcPr></w:tblStylePr>' +
        '<w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:fill="F1F5F9"/></w:tcPr></w:tblStylePr>' +
        "</w:style></w:styles>",
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
        '<w:p><w:r><w:t>带脚注正文</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r></w:p>' +
        '<w:tbl><w:tblPr><w:tblStyle w:val="GridBlue"/></w:tblPr><w:tr><w:tc><w:p><w:r><w:t>表头</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>行2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
        "<w:sectPr/></w:body></w:document>",
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(bytes);
    const css = buildDocxStylesCss(parsed.styles);
    expect(css).toContain('[data-ooxml-tbl-style-id="GridBlue"] tr:first-child > th');
    expect(css).toContain("background-color:#156082");
    expect(css).toContain("background-color:#F1F5F9");

    const { doc } = docxModelToPmJson(parsed);
    const noteNode = (doc.content![0]?.content ?? []).find((n) => n.type === "noteRef");
    expect(noteNode?.attrs).toMatchObject({ kind: "footnote", id: "1" });

    const host = document.createElement("div");
    const editor = new Editor({
      element: host,
      extensions: buildEditorExtensions("html"),
      content: doc,
    });
    let editorJson: import("@tiptap/core").JSONContent;
    try {
      const supEl = host.querySelector('sup[data-ooxml-note-ref="footnote"][data-ooxml-note-id="1"]');
      expect(supEl).not.toBeNull();
      const tblEl = host.querySelector('[data-ooxml-tbl-style-id="GridBlue"]');
      expect(tblEl).not.toBeNull();
      editorJson = editor.getJSON();
    } finally {
      editor.destroy();
    }

    // 编辑脚注所在段落正文并写回：<w:footnoteReference w:id="1"/> 必须无损保留不退化为纯数字
    editorJson.content![0]!.content![0]!.text = "已编辑带脚注正文";
    const patched = await patchDocxFromPmJson(bytes, editorJson);
    const outXml = await (await JSZip.loadAsync(patched.bytes)).file("word/document.xml")!.async("string");
    expect(outXml).toContain("已编辑带脚注正文");
    expect(outXml).toContain('<w:footnoteReference w:id="1"/>');
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("预览图表渲染支持折线/饼图/面积/散点/堆叠柱状图 SVG，w:pgBorders 输出编辑器页面边框 CSS", async () => {
    const JSZip = (await import("jszip")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { renderChartDisplay } = await import("../../prv/chartDisplayRender");
    const { parseDocx, buildDocxStylesCss, readSections } = await import("../../../docxEngine/index");

    for (const sample of [
      { kind: "line" as const, expectedKind: "line" },
      { kind: "pie" as const, expectedKind: "pie" },
      { kind: "area" as const, expectedKind: "area" },
      { kind: "scatter" as const, expectedKind: "scatter" },
      { kind: "bar" as const, grouping: "stacked" as const, expectedKind: "column" },
    ]) {
      const html = renderToStaticMarkup(
        renderChartDisplay(
          {
            partPath: "word/charts/chart1.xml",
            kind: sample.kind,
            grouping: sample.grouping,
            title: `测试-${sample.kind}`,
            categories: ["Q1", "Q2", "Q3"],
            series: [{ name: "S1", color: "156082", values: [120, 480, 1480] }],
          },
          "#111827",
        ) as React.ReactElement,
      );
      expect(html).toContain(`data-chart-kind="${sample.expectedKind}"`);
      expect(html).toContain("<svg");
      expect(html).toContain(`测试-${sample.kind}`);
    }

    // w:pgBorders → buildDocxStylesCss 输出纸张边框规则
    const zip = new JSZip();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
        "<w:p><w:r><w:t>带页面边框文档</w:t></w:r></w:p>" +
        '<w:sectPr><w:pgBorders w:offsetFrom="page">' +
        '<w:top w:val="double" w:sz="12" w:space="24" w:color="156082"/>' +
        '<w:bottom w:val="double" w:sz="12" w:space="24" w:color="156082"/>' +
        '<w:left w:val="single" w:sz="8" w:space="24" w:color="156082"/>' +
        '<w:right w:val="single" w:sz="8" w:space="24" w:color="156082"/>' +
        "</w:pgBorders></w:sectPr></w:body></w:document>",
    );
    const parsed = await parseDocx(await zip.generateAsync({ type: "uint8array" }));
    const css = buildDocxStylesCss(parsed.styles, readSections(parsed));
    expect(css).toContain(".rm-page-backdrop::after{");
    expect(css).toContain("inset:24pt");
    expect(css).toContain("border-top:1.50pt double #156082");
    expect(css).toContain("border-left:1.00pt solid #156082");
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("大文件治理优化：预览视口虚拟化窗口、惰性 PM 采样零击键序列化、以及媒体 STORE 快速打包", async () => {
    const JSZip = (await import("jszip")).default;
    const { isPreviewPageMounted } = await import("../../prv/DocxPreview");
    const {
      clearDocxV2Session,
      getDocxV2Session,
      getDocxV2StylesCss,
      setDocxV2BaseSession,
      updateDocxV2PmDoc,
    } = await import("../../../docxEngine/v2SessionStore");
    const { patchDocxFromPmJson } = await import("../../../docxEngine/index");

    // 1) 视口虚拟化：<=8 页全挂，>8 页仅挂载当前页前后 ±2 页
    expect(isPreviewPageMounted(0, 1, 6)).toBe(true);
    expect(isPreviewPageMounted(5, 1, 6)).toBe(true);
    expect(isPreviewPageMounted(0, 10, 50)).toBe(false);
    expect(isPreviewPageMounted(7, 10, 50)).toBe(true); // page 8 (active index 9 - 2)
    expect(isPreviewPageMounted(9, 10, 50)).toBe(true); // page 10
    expect(isPreviewPageMounted(11, 10, 50)).toBe(true); // page 12 (active index 9 + 2)
    expect(isPreviewPageMounted(12, 10, 50)).toBe(false);

    // 2) 惰性 PM 采样：多次击键不触发 getJSON，读 stylesCss 不触发 getJSON，首次 getDocxV2Session 仅触发一次并缓存
    const p = "large-lazy-test.draft.docx";
    let calls = 0;
    try {
      setDocxV2BaseSession(p, new Uint8Array([1, 2, 3]), null, undefined, ".test{}");
      updateDocxV2PmDoc(p, () => {
        calls += 1;
        return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "v1" }] }] };
      });
      updateDocxV2PmDoc(p, () => {
        calls += 1;
        return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "v2" }] }] };
      });
      expect(getDocxV2StylesCss(p)).toBe(".test{}");
      expect(calls).toBe(0);
      const sess1 = getDocxV2Session(p);
      expect(calls).toBe(1);
      expect(JSON.stringify(sess1?.pmDoc)).toContain("v2");
      const sess2 = getDocxV2Session(p);
      expect(calls).toBe(1);
      expect(sess2?.pmDoc).toBe(sess1?.pmDoc);
    } finally {
      clearDocxV2Session(p);
    }

    // 3) 含 PNG 媒体包的快速写回产物仍为完整有效 ZIP
    const zip = new JSZip();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body><w:p><w:r><w:t>原文</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    zip.file("word/media/image1.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const base = await zip.generateAsync({ type: "uint8array" });
    const out = await patchDocxFromPmJson(base, {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "新文" }] }],
    });
    const outZip = await JSZip.loadAsync(out.bytes);
    expect(await outZip.file("word/document.xml")!.async("string")).toContain("新文");
    expect((await outZip.file("word/media/image1.png")!.async("uint8array")).length).toBe(8);
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003, BR-ED-DATA-007
  it("实测回归集：多节 SDT 边界对齐、三线表 Decoration、多级有序列表、CodeChar/CodeBlock、封面与气泡图一等编辑", async () => {
    const JSZip = (await import("jszip")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { renderChartDisplay } = await import("../../prv/chartDisplayRender");
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson, buildDocxStylesCss, readSections } = await import(
      "../../../docxEngine/index"
    );
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./index");
    const { sectionsForBlockMarks } = await import("../../../documentLayout/semantics");

    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"';
    const WP = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
    const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
        '<Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rIdStyle" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '<Relationship Id="rIdNum" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
        '<Relationship Id="rIdChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/></Relationships>',
    );
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}>` +
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="48"/><w:color w:val="0F4761"/></w:rPr></w:style>' +
        '<w:style w:type="character" w:styleId="19"><w:name w:val="CodeChar"/><w:rPr><w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/><w:shd w:val="clear" w:fill="F1F5F9"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="CodeBlock"/><w:pPr><w:shd w:val="clear" w:fill="F8FAFC"/></w:pPr><w:rPr><w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/></w:rPr></w:style>' +
        "</w:styles>",
    );
    zip.file(
      "word/numbering.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:numbering ${W}>` +
        '<w:abstractNum w:abstractNumId="1">' +
        '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>' +
        '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl>' +
        '<w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%3."/></w:lvl>' +
        "</w:abstractNum>" +
        '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
    );
    zip.file(
      "word/charts/chart1.xml",
      `<?xml version="1.0" encoding="UTF-8"?><c:chartSpace ${C} ${A}><c:chart>` +
        "<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>气泡图样本</a:t></a:r></a:p></c:rich></c:tx></c:title>" +
        "<c:plotArea><c:bubbleChart><c:ser><c:idx val=\"0\"/><c:order val=\"0\"/><c:tx><c:v>S1</c:v></c:tx>" +
        '<c:xVal><c:numRef><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt></c:numCache></c:numRef></c:xVal>' +
        '<c:yVal><c:numRef><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>40</c:v></c:pt><c:pt idx="1"><c:v>85</c:v></c:pt></c:numCache></c:numRef></c:yVal>' +
        '<c:bubbleSize><c:numRef><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>12</c:v></c:pt><c:pt idx="1"><c:v>25</c:v></c:pt></c:numCache></c:numRef></c:bubbleSize>' +
        "</c:ser></c:bubbleChart></c:plotArea></c:chart></c:chartSpace>",
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W} ${R} ${WP} ${A} ${C}><w:body>` +
        // 导入封面 SDT（拆成 2 个子块，验证多节边界不受 SDT 偏移影响，且保留 24pt 字号与 owned=false）
        '<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Cover Pages"/></w:docPartObj></w:sdtPr><w:sdtContent>' +
        '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>导入封面标题</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>导入副标题</w:t></w:r></w:p>' +
        "</w:sdtContent></w:sdt>" +
        // 多级有序列表（1 / a / i）
        '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>一级</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>二级</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>三级</w:t></w:r></w:p>' +
        // CodeChar 行内样式 + CodeBlock
        '<w:p><w:r><w:rPr><w:rStyle w:val="19"/></w:rPr><w:t>code_token</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="CodeBlock"/></w:pPr><w:r><w:t>const x = 1;</w:t></w:r></w:p>' +
        // 学术三线表（仅横线边框）
        '<w:tbl><w:tblPr><w:tblBorders>' +
        '<w:top w:val="single" w:sz="12" w:color="334155"/><w:bottom w:val="single" w:sz="12" w:color="334155"/>' +
        '<w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/>' +
        "</w:tblBorders></w:tblPr><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc></w:tr></w:tbl>" +
        // 原生气泡图
        '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="4572000" cy="2743200"/>' +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdChart1"/></a:graphicData></a:graphic>' +
        "</wp:inline></w:drawing></w:r></w:p>" +
        // 分节符 1 → 2
        "<w:p><w:pPr><w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/></w:sectPr></w:pPr></w:p>" +
        "<w:p><w:r><w:t>第二节正文</w:t></w:r></w:p>" +
        '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' +
        '<w:pgBorders w:offsetFrom="page"><w:top w:val="single" w:sz="12" w:space="24" w:color="156082"/>' +
        '<w:right w:val="single" w:sz="12" w:space="24" w:color="156082"/>' +
        '<w:bottom w:val="single" w:sz="12" w:space="24" w:color="156082"/>' +
        '<w:left w:val="single" w:sz="12" w:space="24" w:color="156082"/></w:pgBorders></w:sectPr>' +
        "</w:body></w:document>",
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const top = doc.content ?? [];

    // 1) 多节边界标注（覆盖 SDT 展开后偏移场景），sectionsForBlockMarks 无 DOC_LAYOUT_BOUNDARY_CONFLICT
    const sectionEnds = top.filter((n) => n.attrs?.layoutSectionEnd === "1");
    expect(sectionEnds.length).toBe(1);
    expect(sectionEnds[0]?.attrs?.layoutSection).toBe("section-0");
    expect(top[top.length - 1]?.attrs?.layoutSection).toBe("section-1");
    const layoutStub = {
      schemaVersion: 1 as const,
      sections: [
        { id: "section-0", startIndex: 0, endIndex: 0 },
        { id: "section-1", startIndex: 1, endIndex: null },
      ],
    } as Parameters<typeof sectionsForBlockMarks>[0];
    const resolvedSections = sectionsForBlockMarks(
      layoutStub,
      top.map((n) => ({ sectionEnd: (n.attrs?.layoutSectionEnd === "1" ? (n.attrs.layoutSection as string) : null) })),
    );
    expect(resolvedSections[0]).toBe("section-0");
    expect(resolvedSections[resolvedSections.length - 1]).toBe("section-1");

    // 2) 导入封面 owned=false 且解析 styles.xml 24pt 字号
    const cover = top.find((n) => n.type === "coverPage");
    expect(cover?.attrs?.owned).toBe(false);
    const coverTitlePres = cover?.content?.[0]?.attrs?.presentation as [string, { style?: string }] | undefined;
    expect(coverTitlePres?.[1]?.style).toContain("font-size:24pt");

    // 3) 多级有序列表保留 type="a" 与 type="i"
    const ol1 = top.find((n) => n.type === "orderedList");
    const ol2 = ol1?.content?.[0]?.content?.find((n) => n.type === "orderedList");
    const ol3 = ol2?.content?.[0]?.content?.find((n) => n.type === "orderedList");
    expect(ol2?.attrs?.type).toBe("a");
    expect(ol3?.attrs?.type).toBe("i");

    // 4) CodeChar 级联字体与底纹 + CodeBlock 保留 ooxmlStyleId
    const codeCharPara = top.find((n) => n.type === "paragraph" && n.content?.[0]?.text === "code_token");
    const codeCharMarks = codeCharPara?.content?.[0]?.marks ?? [];
    expect(codeCharMarks.some((m) => m.type === "textStyle" && m.attrs?.fontFamily === "Menlo")).toBe(true);
    expect(codeCharMarks.some((m) => m.type === "highlight" && m.attrs?.color === "#F1F5F9")).toBe(true);
    const codeBlock = top.find((n) => n.type === "codeBlock");
    expect(codeBlock?.attrs?.ooxmlStyleId).toBe("CodeBlock");

    // 5) 三线表 Decoration.node 注入 data-binder-table-border="horizontal"
    const host = document.createElement("div");
    document.body.appendChild(host);
    const editor = new Editor({ element: host, extensions: buildEditorExtensions(), content: doc });
    try {
      expect(host.querySelector('[data-binder-table-border="horizontal"]')).not.toBeNull();
    } finally {
      editor.destroy();
      host.remove();
    }

    // 6) 气泡图晋升为一等可编辑 columnChart（chartType="bubble"），预览也渲染 SVG，且编辑后写回 <c:bubbleChart>
    const bubbleNode = top.find((n) => n.type === "columnChart");
    expect(bubbleNode?.attrs?.chartType).toBe("bubble");
    const prvHtml = renderToStaticMarkup(
      renderChartDisplay(
        {
          partPath: "word/charts/chart1.xml",
          kind: "bubble",
          title: "气泡图样本",
          categories: ["10", "20"],
          series: [{ name: "S1", values: [40, 85] }],
        },
        "#111827",
      ) as React.ReactElement,
    );
    expect(prvHtml).toContain('data-chart-kind="bubble"');
    expect(prvHtml).toContain("<svg");

    // 编辑气泡图标题后写回 → 生成有效 <c:bubbleChart>
    bubbleNode!.attrs!.title = "编辑后气泡图";
    const patched = await patchDocxFromPmJson(bytes, doc);
    const outZip2 = await JSZip.loadAsync(patched.bytes);
    const chartFiles = Object.keys(outZip2.files).filter((k) => k.startsWith("word/charts/chart") && k.endsWith(".xml"));
    const chartXmls = await Promise.all(chartFiles.map((f) => outZip2.file(f)!.async("string")));
    expect(chartXmls.some((x) => x.includes("<c:bubbleChart>") && x.includes("编辑后气泡图"))).toBe(true);

    // 7) 均匀 w:pgBorders 输出内缩 outline + CodeBlock 底纹 CSS
    const css = buildDocxStylesCss(parsed.styles, readSections(parsed));
    expect(css).toContain('pre[data-ooxml-style-id="CodeBlock"]{background-color:#F8FAFC');
  });

  // covers: BR-DOC-DATA-002
  it("pmToDocxPatch 宽进严出：外部乱序 <w:sectPr>（headerReference 在 pgMar 之后）写回时自动按 ECMA-376 CT_SectPr 顺序规范化", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson, patchDocxFromPmJson } = await import("../../../docxEngine/index");
    const { normalizeSectPrChildOrder } = await import("../../../docxEngine/pmToDocxPatch");

    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const disordered =
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440"/><w:cols w:num="2"/>' +
      '<w:pgBorders><w:top w:val="single"/></w:pgBorders>' +
      '<w:headerReference w:type="default" r:id="rIdH1"/><w:footerReference w:type="default" r:id="rIdF1"/></w:sectPr>';
    const normalized = normalizeSectPrChildOrder(disordered);
    expect(normalized).toBe(
      '<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:footerReference w:type="default" r:id="rIdF1"/>' +
        '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440"/><w:pgBorders><w:top w:val="single"/></w:pgBorders><w:cols w:num="2"/></w:sectPr>',
    );

    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W} ${R}><w:body>` +
        "<w:p><w:r><w:t>第一节</w:t></w:r></w:p>" +
        `<w:p><w:pPr>${disordered}</w:pPr></w:p>` +
        "<w:p><w:r><w:t>第二节</w:t></w:r></w:p>" +
        disordered +
        "</w:body></w:document>",
    );
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const patched = await patchDocxFromPmJson(bytes, doc);
    const outXml = await (await JSZip.loadAsync(patched.bytes)).file("word/document.xml")!.async("string");
    const sectMatches = [...outXml.matchAll(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g)];
    expect(sectMatches.length).toBe(2);
    for (const m of sectMatches) {
      expect(m[0].indexOf("<w:headerReference")).toBeLessThan(m[0].indexOf("<w:pgSz"));
      expect(m[0].indexOf("<w:footerReference")).toBeLessThan(m[0].indexOf("<w:pgSz"));
      expect(m[0].indexOf("<w:pgBorders")).toBeLessThan(m[0].indexOf("<w:cols"));
    }
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("样式级居中对齐与非 Heading 标题字号（Title/Subtitle）由 buildDocxStylesCss 还原，且 <w:tblHeader/> 传递 tableRow.attrs.repeatHeader", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx, docxModelToPmJson, buildDocxStylesCss } = await import("../../../docxEngine/index");
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    );
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}>` +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="21"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:color w:val="1B365D"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:pPr><w:jc w:val="right"/></w:pPr><w:rPr><w:sz w:val="28"/></w:rPr></w:style>' +
        "</w:styles>",
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
        '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>居中文档标题</w:t></w:r></w:p>' +
        '<w:tbl>' +
        '<w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>' +
        '<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>编号</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>主表头</w:t></w:r></w:p></w:tc></w:tr>' +
        '<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:p><w:r><w:t>子表头</w:t></w:r></w:p></w:tc></w:tr>' +
        '<w:tr><w:tc><w:p><w:r><w:t>R1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>数据1</w:t></w:r></w:p></w:tc></w:tr>' +
        "</w:tbl>" +
        "<w:sectPr/></w:body></w:document>",
    );

    const parsed = await parseDocx(await zip.generateAsync({ type: "uint8array" }));
    const css = buildDocxStylesCss(parsed.styles);
    expect(css).toContain('[data-ooxml-style-id="Title"]{font-weight:700;font-size:22.0pt;text-align:center;}');
    expect(css).toContain('[data-ooxml-style-id="Subtitle"]{font-size:14.0pt;text-align:right;}');
    // Normal 默认样式不强行覆盖编辑器正文字号
    expect(css).not.toContain('[data-ooxml-style-id="Normal"]{font-size:');

    const { doc } = docxModelToPmJson(parsed);
    const tbl = doc.content!.find((n) => n.type === "table")!;
    expect(tbl.content![0]!.attrs?.repeatHeader).toBe(true);
    expect(tbl.content![1]!.attrs?.repeatHeader).toBe(true);
    expect(tbl.content![2]!.attrs?.repeatHeader).toBeUndefined();
  });

  // covers: BR-ED-DATA-003, BR-DOC-DATA-002
  it("ProtectedDocxObject 竖排文本框正确渲染 data-text-direction 并维持显式 height 与 min-width 布局语义", async () => {
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./index");
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "protectedDocxObject",
            attrs: {
              docxProtected: "1",
              docxProtectedKind: "textbox",
              binderAuthored: "1",
              editLayout: "1",
              textDirection: "tbRl",
              paperStyle: "width:96pt; height:240pt; min-height:240pt",
            },
            content: [
              {
                type: "protectedDocxLine",
                content: [
                  {
                    type: "protectedDocxRun",
                    attrs: { slot: 0 },
                    content: [{ type: "text", text: "竖排测试文字" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const host = editor.view.dom.querySelector<HTMLElement>('[data-docx-protected-kind="textbox"]');
    expect(host).toBeTruthy();
    expect(host?.dataset.textDirection).toBe("tbRl");
    const body = host?.querySelector<HTMLElement>(".ed-protected-object-body");
    expect(body?.style.height).toBe("240pt");
    expect(body?.style.minWidth).toBe("96pt");
    expect(body?.style.width).toBe("auto");

    // 切换为旋转 270°（btLr）再切回横排（null），data-text-direction 同步更新与清除
    editor.view.dispatch(
      editor.state.tr
        .setMeta("allowProtectedMutation", true)
        .setNodeMarkup(0, undefined, { ...editor.state.doc.nodeAt(0)!.attrs, textDirection: "btLr" }),
    );
    expect(host?.dataset.textDirection).toBe("btLr");

    editor.view.dispatch(
      editor.state.tr
        .setMeta("allowProtectedMutation", true)
        .setNodeMarkup(0, undefined, {
          ...editor.state.doc.nodeAt(0)!.attrs,
          textDirection: null,
          paperStyle: "width:240pt; min-height:96pt",
        }),
    );
    expect(host?.dataset.textDirection).toBeUndefined();
    expect(body?.style.width).toBe("240pt");
    editor.destroy();
  });

  // covers: BR-ED-DATA-003
  it("Wave 3 F2：缩小 3 列表格 colwidth 总和至 430px 后，DOM <colgroup> 列宽总和与表格渲染宽度同步收缩至 430px（≤ 容器宽度 602px）", async () => {
    const { applyTableColumnWidthsToDom } = await import("./OoxmlNativeAttrsExtension");
    const wrapper = document.createElement("div");
    wrapper.className = "tableWrapper";
    wrapper.setAttribute("data-ooxml-col-widths-px", "80,215,135");

    const tbl = document.createElement("table");
    // 模拟收缩前残留的宽表格状态（697px 溢出 602px 容器）
    tbl.style.width = "697px";
    tbl.style.minWidth = "697px";
    const colgroup = document.createElement("colgroup");
    for (const oldW of [240, 240, 217]) {
      const col = document.createElement("col");
      col.style.width = `${oldW}px`;
      colgroup.appendChild(col);
    }
    tbl.appendChild(colgroup);
    wrapper.appendChild(tbl);

    applyTableColumnWidthsToDom(wrapper, tbl);

    const cols = Array.from(tbl.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
    expect(cols.map((c) => c.style.width)).toEqual(["80px", "215px", "135px"]);
    const sumColPx = cols.reduce((acc, c) => acc + Number.parseInt(c.style.width, 10), 0);
    expect(sumColPx).toBe(430);
    expect(sumColPx).toBeLessThanOrEqual(602);
    expect(tbl.style.width).toBe("430px");
    expect(tbl.style.minWidth).toMatch(/^0(px)?$/);
    expect(tbl.style.maxWidth).toBe("100%");
    expect(tbl.style.tableLayout).toBe("fixed");
  });

  // covers: BR-ED-DATA-001, BR-DOC-DATA-002
  it("P0 封面副标题回归：活跃 TipTap Editor 插入 coverPage → 复合 ude_batch 执行 object.update(subtitle) + block.insert(columnChart) → editor.state.doc / 渲染 DOM / OOXML 写回再解码三处均为新副标题", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const editor = new Editor({
      element: host,
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          { type: "paragraph", attrs: { blockId: "b_p_COV_BODY" }, content: [{ type: "text", text: "正文首段" }] },
        ],
      },
    });

    try {
      // 1. 经 UDE 在活跃 Editor 插入自建 coverPage，确认所有 coverLine 为 editable=true 且 presentation 合法
      const insertCover = runUdeTransactionOnEditor(editor, {
        commitMode: "apply",
        operations: [
          {
            op: "block.insert",
            position: "prepend",
            spec: {
              nodeType: "coverPage",
              blockId: "b_cov_LIVE1",
              title: "Q3 业务复盘汇报",
              subtitle: "核心业绩与下季度经营规划",
              author: "经营分析部",
              date: "2026-10",
              accentColor: "#0F4761",
              coverStyle: "classic",
            },
          },
        ],
      });
      expect(insertCover.ok).toBe(true);
      const coverNodeBefore = editor.state.doc.child(0);
      expect(coverNodeBefore.type.name).toBe("coverPage");
      expect(coverNodeBefore.child(0).attrs.editable).toBe(true);
      expect(coverNodeBefore.child(0).attrs.presentation?.[0]).toBe("h1");
      expect(coverNodeBefore.child(1).attrs.editable).toBe(true);
      expect(host.querySelector('[data-cover-field="subtitle"]')?.textContent).toBe("核心业绩与下季度经营规划");
      expect(host.querySelector('[data-cover-field="subtitle"]')?.getAttribute("data-cover-editable")).toBe("1");

      // 2. 复合 ude_batch：object.update(coverPage, subtitle) + block.insert(columnChart)
      const newSubtitle = "2026 Q3 经营复盘与 Q4 增长规划";
      const compoundRes = runUdeTransactionOnEditor(editor, {
        commitMode: "apply",
        operations: [
          {
            op: "object.update",
            targetId: "b_cov_LIVE1",
            attrs: { subtitle: newSubtitle },
          },
          {
            op: "block.insert",
            position: "append",
            spec: {
              nodeType: "columnChart",
              blockId: "b_x_CHART_LIVE1",
              title: "季度营收趋势",
              categories: ["Q1", "Q2", "Q3"],
              series: [{ name: "营收", values: [90, 105, 120] }],
            },
          },
        ],
      });
      expect(compoundRes.ok).toBe(true);

      // 校验 1：editor.state.doc 中的副标题与柱状图均已生效
      const coverNodeAfter = editor.state.doc.child(0);
      let docSubtitle = "";
      coverNodeAfter.forEach((line) => {
        if (line.attrs.field === "subtitle") docSubtitle = line.textContent;
      });
      expect(docSubtitle).toBe(newSubtitle);
      let hasInsertedChart = false;
      editor.state.doc.forEach((n) => {
        if (n.type.name === "columnChart" && n.attrs?.blockId === "b_x_CHART_LIVE1") {
          hasInsertedChart = true;
        }
      });
      expect(hasInsertedChart).toBe(true);

      // 校验 2：真实渲染 DOM [data-cover-field="subtitle"] 已同步刷新且保持可编辑
      const subtitleEl = host.querySelector<HTMLElement>('[data-cover-field="subtitle"]');
      expect(subtitleEl?.textContent).toBe(newSubtitle);
      expect(subtitleEl?.getAttribute("data-cover-editable")).toBe("1");
      expect(subtitleEl?.getAttribute("contenteditable")).toBeNull();

      // 校验 3：patchDocxFromPmJson 写回 .docx 再经 parseDocx + docxModelToPmJson 解码后副标题 100% 为新文案
      const JSZip = (await import("jszip")).default;
      const { patchDocxFromPmJson, parseDocx, docxModelToPmJson } = await import("../../../docxEngine");
      const baseZip = new JSZip();
      baseZip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
      baseZip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
      baseZip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
      baseZip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>init</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`);
      const baseBytes = await baseZip.generateAsync({ type: "uint8array" });

      const patched = await patchDocxFromPmJson(baseBytes, editor.getJSON());
      const reparsed = await parseDocx(patched.bytes);
      const { doc: reparsedPm } = docxModelToPmJson(reparsed);
      const reparsedCover = (reparsedPm.content ?? []).find((n) => n.type === "coverPage");
      expect(reparsedCover).toBeDefined();
      const reparsedSubtitleLine = (reparsedCover?.content ?? []).find((l) => l.attrs?.field === "subtitle");
      const reparsedSubtitleText = (reparsedSubtitleLine?.content ?? []).map((t) => t.text ?? "").join("");
      expect(reparsedSubtitleText).toBe(newSubtitle);
    } finally {
      editor.destroy();
      host.remove();
    }
  });

  // covers: BR-ED-DATA-003
  it("Wave 5 F5：ColumnChart 静态 generateHTML 输出保留 data-block-id 与非 0x0 盒尺寸（离屏快照无 NodeView 兼容）", async () => {
    const { generateHTML } = await import("@tiptap/core");
    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "columnChart",
          attrs: {
            blockId: "b_x_CHART_STATIC_1",
            title: "Q3 区域营收",
            chartType: "column",
            categories: ["华东", "华南"],
            series: [{ name: "营收", values: [120, 95], color: "#156082" }],
          },
        },
        {
          type: "columnChart",
          attrs: {
            blockId: "b_x_CHART_STATIC_2",
            title: "自定义尺寸图",
            chartType: "bar",
            width: 480,
            height: 240,
            align: "left",
            categories: ["A", "B"],
            series: [{ name: "S1", values: [10, 20] }],
          },
        },
      ],
    };

    const html = generateHTML(pmDoc, buildEditorExtensions("full"));
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    const charts = wrap.querySelectorAll<HTMLElement>('div[data-type="columnChart"]');
    expect(charts.length).toBe(2);

    expect(charts[0]?.getAttribute("data-block-id")).toBe("b_x_CHART_STATIC_1");
    expect(charts[0]?.style.display).toBe("block");
    expect(charts[0]?.style.width).toBe("540px");
    expect(charts[0]?.style.height).toBe("290px");
    expect(charts[0]?.style.minHeight).toBe("290px");

    expect(charts[1]?.getAttribute("data-block-id")).toBe("b_x_CHART_STATIC_2");
    expect(charts[1]?.style.width).toBe("480px");
    expect(charts[1]?.style.height).toBe("240px");
    expect(charts[1]?.style.minHeight).toBe("240px");
  });

  // covers: BR-ED-DATA-003
  it("ED-TABLE-COLWIDTH-CLIP-FIX-01（B1-b）：缩小多列表格列宽至 490px 时清除遗留 col.minWidth 并同步跨页重复表头宽度，且钳制异常 1px 列宽 >= 24px", async () => {
    const { applyTableColumnWidthsToDom } = await import("./OoxmlNativeAttrsExtension");
    const wrapper = document.createElement("div");
    wrapper.className = "tableWrapper";
    wrapper.setAttribute("data-ooxml-col-widths-px", "120,120,125,125");
    wrapper.innerHTML = `
      <table style="width:602px">
        <colgroup>
          <col style="width:150px;min-width:150px">
          <col style="width:150px;min-width:150px">
          <col style="width:151px;min-width:151px">
          <col style="width:151px;min-width:151px">
        </colgroup>
        <tbody>
          <tr><th>A</th><th>B</th><th>C</th><th>D</th></tr>
          <tr class="ed-table-page-seam">
            <td colspan="4">
              <div class="ed-page-gap">
                <table class="ed-table-page-repeat" style="width:602px">
                  <colgroup>
                    <col style="width:150px;min-width:150px">
                    <col style="width:150px;min-width:150px">
                    <col style="width:151px;min-width:151px">
                    <col style="width:151px;min-width:151px">
                  </colgroup>
                  <tbody><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr></tbody>
                </table>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    `;
    const tbl = wrapper.querySelector<HTMLTableElement>(":scope > table")!;
    const repeatTbl = tbl.querySelector<HTMLTableElement>("table.ed-table-page-repeat")!;

    applyTableColumnWidthsToDom(wrapper, tbl);

    expect(tbl.style.width).toBe("490px");
    expect(tbl.style.tableLayout).toBe("fixed");
    const mainCols = Array.from(tbl.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
    expect(mainCols.map((c) => c.style.width)).toEqual(["120px", "120px", "125px", "125px"]);
    expect(mainCols.every((c) => c.style.minWidth === "")).toBe(true);

    // 跨页重复表头同步收缩至 490px（绝不再锁死在 602px 导致反向溢出 112px）
    expect(repeatTbl.style.width).toBe("490px");
    const repeatCols = Array.from(repeatTbl.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
    expect(repeatCols.map((c) => c.style.width)).toEqual(["120px", "120px", "125px", "125px"]);
    expect(repeatCols.every((c) => c.style.minWidth === "")).toBe(true);

    // 异常 1px 历史列宽自动钳制 >= 24px，杜绝首帧 clientWidth=1 塌陷
    wrapper.setAttribute("data-ooxml-col-widths-px", "1,1,1,1");
    applyTableColumnWidthsToDom(wrapper, tbl);
    expect(tbl.style.width).toBe("96px");
    expect(mainCols.map((c) => c.style.width)).toEqual(["24px", "24px", "24px", "24px"]);
  });
});
