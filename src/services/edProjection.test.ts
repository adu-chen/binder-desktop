/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "../components/ed/extensions";
import { annotateLayoutSections } from "./edLayoutSections";
import { buildFunctionPlotSvg, plotStats } from "./edFunctionPlot";
import { createShape, defaultShapeStyle, emuToPx, pxToEmu, validateShape } from "./edShapeModel";
import { actionsForObject, isEditorObject, objectActionMatrix, objectKindOf } from "./edObjectActions";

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
      "shape", "columnChart", "callout", "table", "image", "math", "coverPage", "tocBlock", "protectedDocxObject",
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

