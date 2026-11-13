/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "../components/ed/extensions";
import { ProjectionUnsupportedBlockError, projectionToDocJSON } from "./edProjection";
import fixture from "./__fixtures__/bdocx-projection-v1.json";
import type { DocProjection } from "./docService";

function editorJSON(content: unknown): unknown {
  const editor = new Editor({ extensions: buildEditorExtensions(), content: content as never });
  const json = editor.getJSON();
  editor.destroy();
  return json;
}

describe("BDocx 结构化投影装载", () => {
  it("投影装载与 HTML 装载得到同一个编辑器文档", () => {
    const projection = fixture.projection as unknown as DocProjection;
    expect(editorJSON(projectionToDocJSON(projection))).toEqual(editorJSON(fixture.html));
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
