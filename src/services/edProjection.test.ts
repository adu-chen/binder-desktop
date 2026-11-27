/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "../components/ed/extensions";
import { annotateLayoutSections } from "./edLayoutSections";
import { buildFunctionPlotSvg, plotStats } from "./edFunctionPlot";
import { createShape, defaultShapeStyle, emuToPx, pxToEmu, validateShape } from "./edShapeModel";
import { actionsForObject, isEditorObject, objectActionMatrix, objectKindOf } from "./edObjectActions";
import { buildBlockChangeSet, editorDocToBlocks } from "./edBlockModel";
import {
  captureEditorBaseline,
  normalizeEditorBlocks,
  reportBlockChanges,
} from "./edBlockChanges";
import {
  captureStructuredSnapshot,
  recordChangeSetSkipped,
  recordStructuredSave,
  structuredSaveSnapshot,
  clearStructuredSnapshot,
  deserializeStructuredSnapshot,
  getStructuredSnapshot,
  serializeStructuredSnapshot,
  setStructuredSnapshot,
  structuredSnapshotMatches,
} from "./edStructuredSnapshot";
import { ProjectionUnsupportedBlockError, projectionToDocJSON } from "./edProjection";
import fixture from "./__fixtures__/bdocx-projection-v1.json";
import type { DocProjection } from "./docService";

function stripBlockIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripBlockIds);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "blockId") continue;
      out[key] = stripBlockIds(child);
    }
    return out;
  }
  return value;
}

function editorJSON(content: unknown): unknown {
  const editor = new Editor({ extensions: buildEditorExtensions(), content: content as never });
  const json = editor.getJSON();
  editor.destroy();
  return json;
}

describe("BDocx 结构化投影装载", () => {
  it("投影装载与 HTML 装载得到同一个编辑器文档", () => {
    const projection = fixture.projection as unknown as DocProjection;
    // blockId 是会话内生成的身份，不属于装载契约（HTML 侧由回填插件在编辑后补），比较前剔除。
    expect(stripBlockIds(editorJSON(projectionToDocJSON(projection)))).toEqual(
      stripBlockIds(editorJSON(fixture.html)),
    );
  });

  it("柱状图改值通过编辑器事务保存并可重开", async () => {
    const columns = [{ label: "净额", value: "-2" }];
    const content = projectionToDocJSON({schemaVersion: 1, blockCount: 2, blocks: [
      {kind: "columnChart", docxIndex: 0, protected: false, columns},
      {kind: "paragraph", docxIndex: 1, protected: false},
    ]});
    const editor = new Editor({ extensions: buildEditorExtensions(), content });
    const foreign: DocProjection["blocks"][number] = {
      kind: "protected", protected: true, protectedKind: "chart", protectedFallback: "[图表]",
      docxIndex: 1, layoutSection: "section-0",
    };
    const mixed = new Editor({ extensions: buildEditorExtensions(), content: projectionToDocJSON({
      schemaVersion: 1, blockCount: 2, blocks: [{ kind: "columnChart", docxIndex: 0, protected: false, columns }, foreign],
    }) });
    expect(buildBlockChangeSet([foreign], editorDocToBlocks(mixed.state.doc).filter(b => b.docxIndex === 1))).toEqual([]);
    mixed.destroy();
    const baseline = editorDocToBlocks(editor.state.doc);
    document.body.appendChild(editor.view.dom.parentElement ?? editor.view.dom);
    // 升级后画布为纯净 WYSIWYG SVG（无内联 <details> 表单），支持快捷按钮与事务改值
    expect(editor.view.dom.querySelector("details")).toBeNull();
    expect(editor.view.dom.querySelector(".ed-chart-svg")).not.toBeNull();
    expect(editor.view.dom.querySelector('.ed-chart-quick-btn[data-action="data"]')).not.toBeNull();
    const chartPos = 0;
    const chartNode = editor.state.doc.nodeAt(chartPos)!;
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(chartPos, undefined, {
        ...chartNode.attrs,
        columns: [{ label: "净额", value: "3.5" }],
        categories: ["净额"],
        series: [{ name: "系列 1", values: [3.5] }],
      }),
    );
    const blocks = editorDocToBlocks(editor.state.doc);
    expect(buildBlockChangeSet(baseline, blocks)).toMatchObject([{ op: "update", docxIndex: 0, block: { columns: [{label: "净额", value: "3.5"}] } }]);
    editor.commands.setContent(editor.getHTML());
    expect(editorDocToBlocks(editor.state.doc)[0].columns).toEqual(blocks[0].columns);
    editor.commands.clearContent();
    editor.commands.insertContent({ type: "columnChart" });
    const inserted = editorDocToBlocks(editor.state.doc).find(block => block.kind === "columnChart")!;
    const insPos = 0;
    const insNode = editor.state.doc.nodeAt(insPos)!;
    // 先隔离插入历史分组，使 undo() 精确回退到改值前的初始柱状图
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
    const { closeHistory } = await import("@tiptap/pm/history");
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.dispatch(
      closeHistory(
        editor.state.tr.setNodeMarkup(insPos, undefined, {
          ...insNode.attrs,
          columns: [{ label: "一月", value: "-7.5" }],
          categories: ["一月"],
          series: [{ name: "系列 1", values: [-7.5] }],
        }),
      ),
    );
    expect(editor.commands.undo()).toBe(true);
    expect(editorDocToBlocks(editor.state.doc).find(block => block.kind === "columnChart")?.columns).toEqual(inserted.columns);
    expect(editor.commands.redo()).toBe(true);
    expect(editorDocToBlocks(editor.state.doc).find(block => block.kind === "columnChart")?.columns?.[0].value).toBe("-7.5");
    editor.destroy();
  });

  it("装载时按注入的解析把媒体引用投影为显示地址", () => {
    const projection = {
      schemaVersion: 1,
      blockCount: 1,
      blocks: [
        {
          kind: "paragraph",
          protected: false,
          runs: [{ kind: "image", src: "media/a.png", alt: "图", width: "144" }],
        },
      ],
    } as unknown as DocProjection;
    const json = projectionToDocJSON(projection, {
      resolveMediaSrc: (ref) => (ref === "media/a.png" ? "asset://localhost/media/a.png" : null),
    });
    const image = (json.content?.[0]?.content ?? [])[0];
    expect(image?.type).toBe("image");
    expect(image?.attrs?.src).toBe("asset://localhost/media/a.png");
    expect(image?.attrs?.binderMediaSrc).toBe("media/a.png");
  });

  it("导入封面按纯文本装载，Binder 封面才保留行内格式", () => {
    const cover = (owned: boolean) => ({
      schemaVersion: 1,
      blockCount: 1,
      blocks: [
        {
          kind: "coverPage",
          protected: false,
          cover: {
            title: "标题",
            subtitle: "",
            author: "",
            date: "",
            pageBreak: true,
            owned,
            lines: [
              {
                editable: true,
                tag: "p",
                style: "text-align: center",
                text: "纯文本",
                runs: [
                  { kind: "text", text: "纯", marks: { bold: true } },
                  { kind: "text", text: "文本" },
                ],
              },
            ],
          },
        },
      ],
    }) as unknown as DocProjection;

    const importedLine = projectionToDocJSON(cover(false)).content?.[0]?.content?.[0];
    expect(importedLine?.content).toEqual([{ type: "text", text: "纯文本" }]);

    const ownedLine = projectionToDocJSON(cover(true)).content?.[0]?.content?.[0];
    expect(ownedLine?.content).toHaveLength(2);
    expect(ownedLine?.content?.[0]?.marks?.[0]?.type).toBe("bold");
  });

  it("未知块类型显式失败，已知块类型都能装载", () => {
    const unknown = {
      schemaVersion: 1,
      blockCount: 1,
      blocks: [{ kind: "nonsense", protected: false }],
    } as unknown as DocProjection;
    expect(() => projectionToDocJSON(unknown)).toThrow(ProjectionUnsupportedBlockError);

    const known = [
      { kind: "coverPage", protected: false, cover: { title: "", subtitle: "", author: "", date: "", pageBreak: true, owned: false, lines: [] } },
      { kind: "toc", protected: false, toc: { title: "目录", maxLevel: 3, entries: [], refreshable: true } },
      { kind: "protected", protected: true, protectedKind: "chart", protectedFallback: "[图表]" },
      { kind: "protectedText", protected: true, protectedKind: "textbox", protectedLayout: { boxStyle: "width: 320px", lines: [{ runs: [{ kind: "text", slot: 0, text: "内容", style: "" }] }] } },
    ] as unknown as DocProjection["blocks"];
    for (const block of known) {
      const projection = { schemaVersion: 1, blockCount: 1, blocks: [block] } as unknown as DocProjection;
      expect(() => projectionToDocJSON(projection)).not.toThrow();
    }
  });
});

describe("分节归属补全", () => {
  function makeEditor(html: string) {
    return new Editor({ extensions: buildEditorExtensions(), content: html });
  }

  it("按 docxIndex 给缺少 layoutSection 的节点补齐", () => {
    const editor = makeEditor(
      '<p data-docx-index="0">第一段</p><p data-docx-index="1">第二段</p><p data-docx-index="2">第三段</p>',
    );
    const added = annotateLayoutSections(editor, [
      { id: "section-0", startIndex: 0, endIndex: 1 },
      { id: "section-1", startIndex: 2, endIndex: null },
    ]);
    expect(added).toBe(3);
    const sections: Array<[string, string | null]> = [];
    editor.state.doc.forEach((node) => sections.push([node.attrs.layoutSection, node.attrs.layoutSectionEnd]));
    expect(sections).toEqual([
      ["section-0", null],
      ["section-0", "1"],
      ["section-1", null],
    ]);
    editor.destroy();
  });

  it("合成节点（docxIndex 为 null 的列表容器）不被误补", () => {
    const editor = makeEditor(
      '<ul><li data-docx-index="0"><p data-docx-index="0">条目</p></li></ul>',
    );
    annotateLayoutSections(editor, [{ id: "section-0", startIndex: 0, endIndex: null }]);
    const list = (editor.getJSON().content?.[0] ?? {}) as Record<string, unknown>;
    expect((list.attrs as Record<string, unknown> | undefined)?.layoutSection ?? null).toBeNull();
    const item = ((list.content as Array<Record<string, unknown>> | undefined) ?? [])[0];
    expect((item?.attrs as Record<string, unknown> | undefined)?.layoutSection).toBe("section-0");
    editor.destroy();
  });

  it("已有分节或没有元数据时不改文档", () => {
    const editor = makeEditor('<p data-docx-index="0">段落</p>');
    const before = editor.getJSON();
    expect(annotateLayoutSections(editor, null)).toBe(0);
    expect(editor.getJSON()).toEqual(before);
    editor.destroy();
  });
});

describe("结构化会话快照（S10-1）", () => {
  const blocks = (fixture.projection as unknown as DocProjection).blocks;

  it("捕获后可序列化并原样恢复", () => {
    const snapshot = captureStructuredSnapshot(blocks);
    expect(snapshot.blockCount).toBe(blocks.length);
    expect(snapshot.hash).toMatch(/^[0-9a-f]{8}$/);
    const restored = deserializeStructuredSnapshot(serializeStructuredSnapshot(snapshot));
    expect(restored?.hash).toBe(snapshot.hash);
    expect(restored?.blocks).toEqual(blocks);
  });

  it("非法载荷返回 null（调用方可回退，不抛错）", () => {
    expect(deserializeStructuredSnapshot("not json")).toBeNull();
    expect(deserializeStructuredSnapshot(JSON.stringify({ schemaVersion: 9 }))).toBeNull();
    expect(deserializeStructuredSnapshot(null)).toBeNull();
  });

  it("按路径存取，指纹一致时判定为未变化", () => {
    const snapshot = captureStructuredSnapshot(blocks);
    setStructuredSnapshot("a.docx", snapshot);
    expect(getStructuredSnapshot("a.docx")?.hash).toBe(snapshot.hash);
    expect(structuredSnapshotMatches("a.docx", blocks)).toBe(true);
    expect(structuredSnapshotMatches("a.docx", blocks.slice(1))).toBe(false);
    clearStructuredSnapshot("a.docx");
    expect(getStructuredSnapshot("a.docx")).toBeNull();
  });
});

describe("块级变更集（S10-2）", () => {
  const projection = fixture.projection as unknown as DocProjection;

  function makeDoc() {
    const editor = new Editor({ extensions: buildEditorExtensions() });
    editor.commands.setContent(projectionToDocJSON(projection) as never, { emitUpdate: false });
    return editor;
  }

  it("未编辑时变更集为空", () => {
    const editor = makeDoc();
    captureEditorBaseline("t.docx", editor.state.doc);
    const report = reportBlockChanges("t.docx", editor.state.doc);
    expect(report.changes).toEqual([]);
    expect(report.baseline).toBeGreaterThan(0);
    editor.destroy();
  });

  it("编辑一处只产生一条 update", () => {
    const editor = makeDoc();
    captureEditorBaseline("t.docx", editor.state.doc);
    const first = normalizeEditorBlocks(editor.state.doc)
      .find((block) => block.type === "paragraph" && block.text.length > 0);
    expect(first).toBeTruthy();
    let target = -1;
    editor.state.doc.descendants((node, pos) => {
      if (target >= 0) return;
      if (node.attrs.blockId === first!.blockId) target = pos;
    });
    editor.commands.insertContentAt(target + 2, "改", { updateSelection: false });
    const report = reportBlockChanges("t.docx", editor.state.doc);
    expect(report.changes).toHaveLength(1);
    expect(report.changes[0]).toMatchObject({ op: "update", blockId: first!.blockId });
    editor.destroy();
  });

  it("删除块产生 delete，新增块产生 insert", () => {
    const editor = makeDoc();
    captureEditorBaseline("t.docx", editor.state.doc);
    const blocks = normalizeEditorBlocks(editor.state.doc);
    let target = -1;
    editor.state.doc.descendants((node, pos) => {
      if (target >= 0) return;
      if (node.attrs.blockId === blocks[1].blockId) target = pos;
    });
    const node = editor.state.doc.nodeAt(target);
    editor.commands.deleteRange({ from: target, to: target + (node?.nodeSize ?? 0) });
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "新增块" }],
    });
    const report = reportBlockChanges("t.docx", editor.state.doc);
    expect(report.changes.some((change) => change.op === "delete")).toBe(true);
    expect(report.changes.some((change) => change.op === "insert")).toBe(true);
    editor.destroy();
  });
});

describe("编辑器文档回算块模型（S10-3 载荷）", () => {
  const projection = {
    schemaVersion: 1,
    blockCount: 6,
    blocks: [
      { kind: "paragraph", protected: false, style: { marginTop: "12pt" },
        runs: [{ kind: "text", text: "第一段", marks: { bold: true } }, { kind: "text", text: "普通" }] },
      { kind: "heading", protected: false, headingLevel: 2, style: { textAlign: "center" },
        runs: [{ kind: "text", text: "标题" }] },
      { kind: "listItem", protected: false, style: {}, list: { kind: "bullet", level: 0 },
        runs: [{ kind: "text", text: "条目一" }] },
      { kind: "listItem", protected: false, style: {}, list: { kind: "bullet", level: 1 },
        runs: [{ kind: "text", text: "子条目" }] },
      { kind: "blockquote", protected: false, style: { marginLeft: "18pt" },
        runs: [{ kind: "text", text: "引用" }] },
      { kind: "paragraph", protected: false, style: {},
        runs: [{ kind: "text", text: "前" }, { kind: "pageBreak" }, { kind: "text", text: "后" }] },
    ],
  } as unknown as DocProjection;

  it("装载后再回算得到同一份块模型", () => {
    const editor = new Editor({ extensions: buildEditorExtensions() });
    editor.commands.setContent(projectionToDocJSON(projection) as never, { emitUpdate: false });
    expect(editorDocToBlocks(editor.state.doc)).toEqual(projection.blocks);
    editor.destroy();
  });

  it("表格已支持回算；未覆盖块（封面）以不透明块参与比较", () => {
    const editor = new Editor({ extensions: buildEditorExtensions() });
    editor.commands.setContent(
      "<table><tbody><tr><td><p>单元格</p></td></tr></tbody></table>",
      { emitUpdate: false },
    );
    const table = editorDocToBlocks(editor.state.doc).find((block) => block.kind === "table");
    expect(table).toBeTruthy();
    expect(table?.table?.rows?.[0]?.cells?.[0]?.blocks?.[0]?.runs?.[0]?.text).toBe("单元格");
    editor.destroy();

    const cover = new Editor({ extensions: buildEditorExtensions() });
    cover.commands.setContent({
      type: "doc",
      content: [{ type: "coverPage", attrs: { breakAfter: true, owned: false }, content: [] }],
    } as never, { emitUpdate: false });
    const mapped = editorDocToBlocks(cover.state.doc).find((block) => block.kind === "coverPage");
    expect(mapped).toBeTruthy();
    // 封面改为真实载荷：行模型 + 归属；Binder 生成封面在原生侧显式回退。
    expect(mapped?.cover?.owned).toBe(false);
    expect(Array.isArray(mapped?.cover?.lines)).toBe(true);
    cover.destroy();
  });
});

describe("线上变更集生成（S10-4 载荷）", () => {
  const block = (text: string, docxIndex?: number) => ({
    kind: "paragraph" as const,
    protected: false,
    ...(docxIndex === undefined ? {} : { docxIndex }),
    style: {},
    runs: [{ kind: "text" as const, text }],
  });

  it("改动→update、缺失→delete、无索引→insert（锚点为前一块）", () => {
    const baseline = [block("一", 0), block("二", 1)];
    const current = [block("一改", 0), block("新增")];
    expect(buildBlockChangeSet(baseline, current)).toEqual([
      { op: "update", docxIndex: 0, block: block("一改", 0) },
      { op: "insert", afterDocxIndex: 0, block: block("新增") },
      { op: "delete", docxIndex: 1 },
    ]);
  });

  it("未改动时变更集为空", () => {
    const blocks = [block("一", 0), block("二", 1)];
    expect(buildBlockChangeSet(blocks, blocks)).toEqual([]);
  });
});

describe("结构化保存观测（回退计数）", () => {
  it("分别累计成功与回退，并记录最近原因", () => {
    const before = structuredSaveSnapshot();
    recordStructuredSave(true);
    recordStructuredSave(false, "DOC_BLOCK_UNSUPPORTED_RUN: image");
    recordChangeSetSkipped("UnsupportedEditorBlockError: math");
    const after = structuredSaveSnapshot();
    expect(after.attempts).toBe(before.attempts + 2);
    expect(after.succeeded).toBe(before.succeeded + 1);
    expect(after.fallbacks).toBe(before.fallbacks + 2);
    expect(after.lastReason).toBe("UnsupportedEditorBlockError: math");
  });
});

describe("函数图像生成（SVG）", () => {
  it("生成坐标轴、刻度与曲线", () => {
    const svg = buildFunctionPlotSvg({ expressions: ["x^2 - 4"], xMin: -6, xMax: 6, yMin: -6, yMax: 8 });
    const stats = plotStats(svg);
    expect(stats.paths).toBe(1);
    expect(stats.hasAxes).toBe(true);
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("NaN");
  });

  it("多函数与不含 0 的区间也能渲染", () => {
    const svg = buildFunctionPlotSvg({
      expressions: ["sin(x)", "1/x"],
      xMin: -4,
      xMax: 4,
    });
    expect(plotStats(svg).paths).toBe(2);
    expect(svg).not.toContain("NaN");
  });

  it("非法表达式与空区间显式报错", () => {
    expect(() => buildFunctionPlotSvg({ expressions: ["x;process.exit(1)"], xMin: -1, xMax: 1 })).toThrow();
    expect(() => buildFunctionPlotSvg({ expressions: ["x"], xMin: 2, xMax: 2 })).toThrow();
    expect(() => buildFunctionPlotSvg({ expressions: ["sqrt(-1)"], xMin: -1, xMax: 1 })).toThrow();
  });
});

describe("对象能力注册表（#6 前置）", () => {
  it("识别对象节点类型并给出动作", () => {
    expect(isEditorObject("table")).toBe(true);
    expect(isEditorObject("paragraph")).toBe(false);
    expect(objectKindOf("image")).toBe("image");
    expect(actionsForObject("table").map((action) => action.id)).toEqual([
      "selectAll", "moveUp", "moveDown", "duplicate", "delete", "properties",
    ]);
  });

  it("只读对象过滤掉会改动文档的动作", () => {
    const ids = actionsForObject("protectedDocxObject", { readOnly: true }).map((a) => a.id);
    expect(ids).toEqual(["properties"]);
    const imageIds = actionsForObject("image", { readOnly: true }).map((a) => a.id);
    expect(imageIds).toEqual(["properties"]);
  });

  it("覆盖矩阵包含全部对象类型", () => {
    expect(objectActionMatrix().map((item) => item.kind)).toEqual([
      "shape", "columnChart", "callout", "table", "image", "coverPage", "tocBlock", "protectedDocxObject",
    ]);
  });
});

describe("形状模型（#6f 架构第一步）", () => {
  it("px 与 EMU 互转", () => {
    expect(pxToEmu(96)).toBe(914400);
    expect(emuToPx(914400)).toBe(96);
  });

  it("默认形状通过校验；非法尺寸/颜色被拒绝", () => {
    const shape = createShape("rect", "s1");
    expect(validateShape(shape)).toEqual({ ok: true, errors: [] });
    expect(validateShape({ ...shape, geometry: { ...shape.geometry, width: 0 } }).ok).toBe(false);
    expect(validateShape({ ...shape, style: { ...shape.style, fillColor: "red" } }).ok).toBe(false);
    expect(validateShape({ ...shape, geometry: { ...shape.geometry, rotation: 400 } }).ok).toBe(false);
  });

  it("线条只允许行内锚定，默认样式无填充", () => {
    const line = createShape("line", "s2");
    expect(validateShape({ ...line, anchor: "floating" }).ok).toBe(false);
    expect(defaultShapeStyle("line").fillColor).toBeUndefined();
  });
});

describe("形状装载（P1c-3）", () => {
  it("投影形状块装载为 shape 节点并保留几何与样式", () => {
    const projection = {
      schemaVersion: 1,
      blockCount: 1,
      blocks: [{
        kind: "shape",
        protected: false,
        docxIndex: 4,
        shape: {
          preset: "roundRect", anchor: "inline", x: 10, y: 20, width: 192, height: 96,
          rotation: 30, fillColor: "E0F2FE", strokeColor: "0369A1", strokeWidthPx: 1,
          text: "标题框", shapeId: "9",
        },
      }],
    } as unknown as DocProjection;
    const editor = new Editor({ extensions: buildEditorExtensions() });
    editor.commands.setContent(projectionToDocJSON(projection) as never, { emitUpdate: false });
    const node = editor.state.doc.firstChild;
    expect(node?.type.name).toBe("shape");
    expect(node?.attrs.preset).toBe("roundRect");
    expect(node?.attrs.width).toBe(192);
    expect(node?.attrs.text).toBe("标题框");
    expect(node?.attrs.rotation).toBe(30);
    expect(editorDocToBlocks(editor.state.doc)[0].shape).toEqual(projection.blocks[0].shape);
    const html = editor.getHTML();
    expect(html).toContain('data-docx-index="4"');
    expect(html).toContain('data-shape-rotation="1800000"');
    editor.commands.setContent(html, { emitUpdate: false });
    expect(editorDocToBlocks(editor.state.doc)[0].shape).toEqual(projection.blocks[0].shape);
    editor.destroy();
  });
});
