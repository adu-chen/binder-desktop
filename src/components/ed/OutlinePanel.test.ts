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
import { buildPageThumbnailMirror, sanitizeThumbnailClone } from "./PageThumbnailCard";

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
  }, 20_000);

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

  it("builds sanitized real-DOM page thumbnail mirrors with only in-page blocks, CSS vars, and page strips", () => {
    const root = document.createElement("div");
    root.className = "tiptap ProseMirror rm-paginated";
    root.style.setProperty("--rm-doc-font", '"Songti SC", serif');
    root.style.setProperty("--rm-doc-font-size", "10.5pt");

    // Backdrop & header strip for page 0
    const decoWrap = document.createElement("span");
    const backdrop = document.createElement("span");
    backdrop.className = "rm-page-backdrop";
    backdrop.dataset.rmPageIndex = "0";
    Object.defineProperty(backdrop, "offsetTop", { value: 0 });
    Object.defineProperty(backdrop, "offsetLeft", { value: 0 });
    Object.defineProperty(backdrop, "offsetWidth", { value: 794 });
    Object.defineProperty(backdrop, "offsetHeight", { value: 1123 });
    decoWrap.appendChild(backdrop);

    const headerStrip = document.createElement("span");
    headerStrip.className = "rm-page-strip";
    headerStrip.dataset.rmPageIndex = "0";
    headerStrip.textContent = "测试页眉";
    Object.defineProperty(headerStrip, "offsetTop", { value: 36 });
    Object.defineProperty(headerStrip, "offsetLeft", { value: 96 });
    decoWrap.appendChild(headerStrip);
    root.appendChild(decoWrap);

    // Block on page 1 (y=100..140) with interactive handles & id that must be stripped
    const p1 = document.createElement("p");
    p1.id = "dup-id";
    p1.setAttribute("contenteditable", "true");
    p1.className = "ProseMirror-selectednode";
    p1.textContent = "第一页正文";
    const handle = document.createElement("span");
    handle.className = "ed-img-handle";
    p1.appendChild(handle);
    Object.defineProperty(p1, "offsetTop", { value: 100 });
    Object.defineProperty(p1, "offsetHeight", { value: 40 });
    root.appendChild(p1);

    // Block on page 2 (y=1250..1290) must NOT be cloned into page 1 mirror
    const p2 = document.createElement("p");
    p2.textContent = "第二页正文";
    Object.defineProperty(p2, "offsetTop", { value: 1250 });
    Object.defineProperty(p2, "offsetHeight", { value: 40 });
    root.appendChild(p2);

    const page1: PageThumbnailItem = {
      pageNumber: 1,
      displayNumber: "1",
      pos: 1,
      endPos: 20,
      width: 794,
      height: 1123,
      isLandscape: false,
      heading: "",
      snippet: "第一页正文",
      hasTable: false,
      hasImage: false,
      hasChart: false,
    };

    const mirror = buildPageThumbnailMirror(root, page1);
    expect(mirror).not.toBeNull();
    expect(mirror!.style.getPropertyValue("--rm-doc-font")).toContain("Songti SC");
    expect(mirror!.textContent).toContain("第一页正文");
    expect(mirror!.textContent).toContain("测试页眉");
    expect(mirror!.textContent).not.toContain("第二页正文");
    expect(mirror!.querySelector("#dup-id")).toBeNull();
    expect(mirror!.querySelector(".ed-img-handle")).toBeNull();
    expect(mirror!.querySelector(".ProseMirror-selectednode")).toBeNull();

    const sanitized = sanitizeThumbnailClone(p1.cloneNode(true) as HTMLElement);
    expect(sanitized.hasAttribute("id")).toBe(false);
    expect(sanitized.hasAttribute("contenteditable")).toBe(false);
  });
});
