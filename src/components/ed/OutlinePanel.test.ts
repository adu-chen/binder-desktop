// @vitest-environment jsdom
import { Editor as CoreEditor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { buildEditorExtensions } from "./extensions";
import { paginationKey } from "./extensions/Pagination";
import {
  extractPageThumbnails,
  findActiveHeadingId,
  findActivePageNumber,
  jumpToBlock,
  samePageThumbnails,
  type PageThumbnailItem,
} from "./OutlinePanel";
import { extractOutline } from "../../store/outlineStore";

describe("OutlinePanel: pages & outline helpers", () => {
  it("extracts real page dimensions, landscape flag, displayNumber, heading, snippet, and table/image badges", () => {
    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content:
        "<h1>封面标题</h1><p>罗马页码摘要</p>"
        + "<h2>横向宽表章</h2><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>",
    });
    try {
      // Trigger BlockIdExtension appendTransaction first so blockIds are settled before pagination plan
      ed.view.dispatch(ed.state.tr);
      // Find start position of the second heading to simulate a page break there
      let secondBreakPos = 1;
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading" && node.attrs.level === 2 && secondBreakPos === 1) {
          secondBreakPos = pos;
        }
      });

      ed.view.dispatch(
        ed.state.tr.setMeta(paginationKey, {
          enabled: true,
          settled: true,
          plan: {
            breaks: [{ id: "brk-1", pos: secondBreakPos, kind: "block", fill: 0 }],
            lastFill: 0,
            pages: [
              {
                index: 0,
                section: 0,
                number: 1,
                displayNumber: "i",
                width: 794,
                height: 1123,
                left: 96,
                right: 96,
                top: 96,
                bottom: 96,
                headerDistance: 36,
                footerDistance: 36,
                header: null,
                footer: null,
                slice: { from: 0, to: 0 },
              },
              {
                index: 1,
                section: 1,
                number: 1,
                displayNumber: "1",
                width: 1123,
                height: 794,
                left: 72,
                right: 72,
                top: 72,
                bottom: 72,
                headerDistance: 36,
                footerDistance: 36,
                header: null,
                footer: null,
                slice: { from: 0, to: 0 },
              },
            ],
          },
        }),
      );

      const thumbs = extractPageThumbnails(ed);
      expect(thumbs).toHaveLength(2);

      expect(thumbs[0].pageNumber).toBe(1);
      expect(thumbs[0].displayNumber).toBe("i");
      expect(thumbs[0].width).toBe(794);
      expect(thumbs[0].height).toBe(1123);
      expect(thumbs[0].isLandscape).toBe(false);
      expect(thumbs[0].heading).toBe("封面标题");
      expect(thumbs[0].snippet).toContain("罗马页码摘要");
      expect(thumbs[0].hasTable).toBe(false);

      expect(thumbs[1].pageNumber).toBe(2);
      expect(thumbs[1].displayNumber).toBe("1");
      expect(thumbs[1].width).toBe(1123);
      expect(thumbs[1].height).toBe(794);
      expect(thumbs[1].isLandscape).toBe(true);
      expect(thumbs[1].heading).toBe("横向宽表章");
      expect(thumbs[1].hasTable).toBe(true);

      // Equality check deduplicates identical snapshots
      expect(samePageThumbnails(thumbs, extractPageThumbnails(ed))).toBe(true);
      const mutated: PageThumbnailItem[] = thumbs.map((t, i) => (i === 1 ? { ...t, snippet: "changed" } : t));
      expect(samePageThumbnails(thumbs, mutated)).toBe(false);

      // Active page lookup by selection position
      expect(findActivePageNumber(thumbs, 2)).toBe(1);
      expect(findActivePageNumber(thumbs, secondBreakPos + 1)).toBe(2);
    } finally {
      ed.destroy();
    }
  });

  it("locates active heading and jumps to nested headings inside blockquotes", () => {
    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content:
        "<h1>第一章</h1><p>正文一</p>"
        + "<blockquote><h2>嵌套标题</h2><p>引用正文</p></blockquote>"
        + "<h1>第二章</h1><p>正文二</p>",
    });
    try {
      ed.view.dispatch(ed.state.tr);
      const outline = extractOutline(ed.state.doc);
      expect(outline.map((o) => o.text)).toEqual(["第一章", "嵌套标题", "第二章"]);

      const nested = outline[1];
      const jumped = jumpToBlock(nested.blockId, ed);
      expect(jumped).toBe(true);
      expect(findActiveHeadingId(ed, outline)).toBe(nested.blockId);

      const secondChapter = outline[2];
      expect(jumpToBlock(secondChapter.blockId, ed)).toBe(true);
      expect(findActiveHeadingId(ed, outline)).toBe(secondChapter.blockId);
    } finally {
      ed.destroy();
    }
  });
});
