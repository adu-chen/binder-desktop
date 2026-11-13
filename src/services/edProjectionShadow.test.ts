/** @vitest-environment jsdom */
import { describe, expect, it, beforeEach } from "vitest";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "../components/ed/extensions";
import {
  PROJECTION_SHADOW_STORAGE_KEY,
  compareProjectionLoad,
  isProjectionShadowEnabled,
} from "./edProjectionShadow";
import fixture from "./__fixtures__/bdocx-projection-v1.json";
import type { DocProjection } from "./docService";

const projection = fixture.projection as unknown as DocProjection;

function liveEditor(html: string): Editor {
  return new Editor({ extensions: buildEditorExtensions(), content: html });
}

describe("BDocx 投影影子装载比较", () => {
  beforeEach(() => {
    globalThis.localStorage?.removeItem(PROJECTION_SHADOW_STORAGE_KEY);
  });

  it("同一文档的投影装载与 HTML 装载无差异", () => {
    const editor = liveEditor(fixture.html);
    const diffs = compareProjectionLoad(editor.schema, editor.getJSON(), projection);
    editor.destroy();
    expect(diffs).toEqual([]);
  });

  it("比较器能抓到真实差异，不是恒等比较", () => {
    const editor = liveEditor(fixture.html);
    const mutated = JSON.parse(JSON.stringify(editor.getJSON()));
    mutated.content[0].content[0].text = "被改坏的标题";
    const diffs = compareProjectionLoad(editor.schema, mutated, projection);
    editor.destroy();
    expect(diffs.length).toBeGreaterThan(0);
    expect(diffs[0]).toContain("text");
  });

  it("图片 src 按稳定相对引用比较，忽略 asset URL 改写", () => {
    const rewritten = fixture.html.replace(
      'src="media/a.png"',
      'src="asset://localhost/media/a.png" data-binder-media-src="media/a.png"',
    );
    const editor = liveEditor(rewritten);
    const diffs = compareProjectionLoad(editor.schema, editor.getJSON(), projection);
    editor.destroy();
    expect(diffs).toEqual([]);
  });

  it("忽略会话级 blockId 与版面分节属性", () => {
    const decorated = fixture.html.replace(
      '<h1 data-docx-index="0"',
      '<h1 data-block-id="b_session" data-layout-section="section-0" data-docx-index="0"',
    );
    const editor = liveEditor(decorated);
    const diffs = compareProjectionLoad(editor.schema, editor.getJSON(), projection);
    editor.destroy();
    expect(diffs).toEqual([]);
  });

  it("十六进制与 rgb() 视为同一颜色", () => {
    const html = fixture.html.replace(
      '<p data-docx-index="1" style="margin-left: 24pt; text-indent: 12pt">',
      '<p data-docx-index="1" style="margin-left: 24pt; text-indent: 12pt; border-bottom: 1px solid #CBD5E1">',
    );
    const editor = liveEditor(html);
    const json = editor.getJSON() as Record<string, unknown>;
    // 模拟 HTML 侧被 CSSOM 归一成 rgb()。
    const content = json.content as Array<Record<string, unknown>>;
    const attrs = content[1].attrs as Record<string, unknown>;
    attrs.borderBottom = "1px solid rgb(203, 213, 225)";
    const diffs = compareProjectionLoad(editor.schema, json, {
      ...projection,
      blocks: projection.blocks.map((block, index) =>
        index === 1
          ? { ...block, style: { ...block.style, borderBottom: "1px solid #CBD5E1" } }
          : block,
      ),
    } as unknown as DocProjection);
    editor.destroy();
    expect(diffs).toEqual([]);
  });

  it("影子开关默认关闭，只在显式置位时开启", () => {
    expect(isProjectionShadowEnabled()).toBe(false);
    globalThis.localStorage.setItem(PROJECTION_SHADOW_STORAGE_KEY, "1");
    expect(isProjectionShadowEnabled()).toBe(true);
  });
});

describe("影子报告汇总", () => {
  it("按文档去重并给出通过/失败统计", async () => {
    const { clearProjectionShadowReports, summarizeProjectionShadowReports } = await import(
      "./edProjectionShadow"
    );
    clearProjectionShadowReports();
    expect(summarizeProjectionShadowReports()).toEqual({
      documents: 0, equal: 0, different: 0, totalDiffs: 0, entries: [],
    });
    // 采集入口必须在模块加载时就可探测，不能等到第一次比对之后。
    const scope = globalThis as unknown as Record<string, unknown>;
    expect(typeof scope.__bdocxProjectionShadowSummary).toBe("function");
    expect(Array.isArray(scope.__bdocxProjectionShadow)).toBe(true);
  });
});
