import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { computeAddedRanges } from "./unsavedChangesModel";
import {
  collectSavedBlockBaseline,
  computeDocUnsavedChanges,
} from "./extensions/UnsavedChangesDecorationExtension";

const testSchema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { blockId: { default: null } },
      toDOM: () => ["p", 0],
    },
    text: { group: "inline" },
  },
});

describe("computeAddedRanges", () => {
  it("returns empty when strings are identical or pure deletion", () => {
    expect(computeAddedRanges("hello", "hello")).toEqual([]);
    expect(computeAddedRanges("hello world", "hello")).toEqual([]);
    expect(computeAddedRanges("删除全部", "")).toEqual([]);
  });

  it("highlights only newly inserted suffix or middle text", () => {
    const r1 = computeAddedRanges("项目背景", "项目背景补充说明");
    expect(r1).toEqual([{ start: 4, end: 8 }]);
    expect("项目背景补充说明".slice(r1[0]!.start, r1[0]!.end)).toBe("补充说明");

    const after = "第一季度营收同比增长20%达标";
    const r2 = computeAddedRanges("第一季度营收达标", after);
    expect(r2.map((r) => after.slice(r.start, r.end))).toEqual(["同比增长20%"]);
  });

  it("highlights replaced middle segment without highlighting untouched prefix/suffix", () => {
    const after = "2026年Q3计划完成交付";
    const ranges = computeAddedRanges("2026年Q2计划完成交付", after);
    expect(ranges.map((r) => after.slice(r.start, r.end))).toEqual(["3"]);
  });

  it("handles empty-to-text addition", () => {
    const ranges = computeAddedRanges("", "新增整段内容");
    expect(ranges).toEqual([{ start: 0, end: 6 }]);
  });
});

describe("computeDocUnsavedChanges", () => {
  it("computes inline-only ProseMirror ranges for added text and ignores pure deletion", () => {
    const savedDoc = testSchema.node("doc", null, [
      testSchema.node("paragraph", { blockId: "b1" }, [testSchema.text("原始内容")]),
      testSchema.node("paragraph", { blockId: "b2" }, [testSchema.text("将被删减的句子")]),
      testSchema.node("paragraph", { blockId: "b3" }, [testSchema.text("保持不变")]),
    ]);
    const baseline = collectSavedBlockBaseline(savedDoc);

    const editedDoc = testSchema.node("doc", null, [
      testSchema.node("paragraph", { blockId: "b1" }, [testSchema.text("原始内容与新增尾巴")]),
      testSchema.node("paragraph", { blockId: "b2" }, [testSchema.text("将被删减")]),
      testSchema.node("paragraph", { blockId: "b3" }, [testSchema.text("保持不变")]),
      testSchema.node("paragraph", { blockId: "b4" }, [testSchema.text("全新段落")]),
    ]);

    const { entries, totalAddedChars } = computeDocUnsavedChanges(editedDoc, baseline);
    expect(entries).toHaveLength(3);
    expect(entries[0]!.blockKey).toBe("b1");
    expect(entries[0]!.isNewBlock).toBe(false);
    expect(entries[0]!.item.addedText).toBe("与新增尾巴");
    expect(entries[0]!.inlineRanges).toHaveLength(1);
    const slice0 = editedDoc.textBetween(
      entries[0]!.inlineRanges[0]!.from,
      entries[0]!.inlineRanges[0]!.to,
    );
    expect(slice0).toBe("与新增尾巴");

    // 纯删改段落仍入清单支持还原，但前端不施加任何绿增行内高亮
    expect(entries[1]!.blockKey).toBe("b2");
    expect(entries[1]!.inlineRanges).toEqual([]);
    expect(entries[1]!.item.addedCharCount).toBe(0);

    expect(entries[2]!.blockKey).toBe("b4");
    expect(entries[2]!.isNewBlock).toBe(true);
    const slice2 = editedDoc.textBetween(
      entries[2]!.inlineRanges[0]!.from,
      entries[2]!.inlineRanges[0]!.to,
    );
    expect(slice2).toBe("全新段落");
    expect(totalAddedChars).toBe(9);
  });
});
