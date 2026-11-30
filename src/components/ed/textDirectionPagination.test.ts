// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "./extensions";
import { getPageGeometry } from "../../store/edViewPrefsStore";

describe("Pagination <-> vertical textDirection suspend/restore lifecycle", () => {
  it("cleanly suspends Pagination in vertical mode and restores geometry + .rm-paginated on return to horizontal", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>第一段正文</p><p>第二段正文</p>",
    });
    try {
      const geo = getPageGeometry("A4", "portrait", "normal");

      // 1) 初始水平模式：启用分页
      editor.commands.syncPaginationLayout(true, geo, undefined, { reset: true });
      const dom = editor.view.dom as HTMLElement;
      expect(dom.classList.contains("rm-paginated")).toBe(true);
      expect(dom.style.getPropertyValue("--rm-page-width")).toBe(`${geo.width}px`);
      expect(dom.style.getPropertyValue("--rm-page-height")).toBe(`${geo.height}px`);

      // 2) 切入竖排模式：关闭 Pagination，避免纵向分页器误测竖排坐标
      editor.commands.syncPaginationLayout(false, geo, undefined, { reset: true });
      expect(dom.classList.contains("rm-paginated")).toBe(false);
      expect(dom.style.getPropertyValue("--rm-page-end-fill")).toBe("0px");
      expect(dom.style.getPropertyValue("--rm-page-width")).toBe(`${geo.width}px`);
      expect(dom.style.getPropertyValue("--rm-page-height")).toBe(`${geo.height}px`);

      // 3) 切回水平模式：带 reset:true 重新启用分页并恢复全部几何变量
      editor.commands.syncPaginationLayout(true, geo, undefined, { reset: true });
      expect(dom.classList.contains("rm-paginated")).toBe(true);
      expect(dom.style.getPropertyValue("--rm-page-width")).toBe(`${geo.width}px`);
      expect(dom.style.getPropertyValue("--rm-page-height")).toBe(`${geo.height}px`);
    } finally {
      editor.destroy();
    }
  });
});
