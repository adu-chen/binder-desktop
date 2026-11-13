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

  it("未支持的块类型显式失败，不静默降级", () => {
    const projection = {
      schemaVersion: 1,
      blockCount: 1,
      blocks: [{ kind: "coverPage", protected: false }],
    } as unknown as DocProjection;
    expect(() => projectionToDocJSON(projection)).toThrow(ProjectionUnsupportedBlockError);
  });
});
