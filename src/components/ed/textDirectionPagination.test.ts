// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "./extensions";
import { getPageGeometry } from "../../store/edViewPrefsStore";

describe("Pagination <-> GenOffice verticalTextSpecs direction lifecycle", () => {
  it("switches across lrTb / tbRl / tbRlV / btLr / lrTb while keeping Pagination active and geometry intact", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>第一段正文</p><p>第二段正文</p>",
    });
    try {
      const geo = getPageGeometry("A4", "portrait", "normal");
      const dom = editor.view.dom as HTMLElement;

      for (const dir of ["lrTb", "tbRl", "tbRlV", "btLr", "lrTb"] as const) {
        editor.commands.syncPaginationLayout(true, geo, undefined, { reset: true, textDirection: dir });
        expect(dom.classList.contains("rm-paginated")).toBe(true);
        expect(dom.style.getPropertyValue("--rm-page-width")).toBe(`${geo.width}px`);
        expect(dom.style.getPropertyValue("--rm-page-height")).toBe(`${geo.height}px`);
        expect(editor.storage.pagination.textDirection).toBe(dir);
      }
    } finally {
      editor.destroy();
    }
  });
});
