// covers: BR-ED-DATA-016
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { buildEditorExtensions } from "./extensions";
import {
  insertCaptionCrossRef,
  insertSmartCaption,
  jumpToCaptionRefKey,
  renumberCaptions,
  scanDocumentCaptions,
} from "./captionHelper";

describe("captionHelper — smart insert, auto-renumber, and cross-reference", () => {
  it("inserts figure caption BELOW a selected image without deleting the image", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: '<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="demo" /></p><p>后续正文</p>',
    });
    try {
      // Find image node and select it via NodeSelection
      let imgPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "image") {
          imgPos = pos;
          return false;
        }
        return true;
      });
      expect(imgPos).toBeGreaterThanOrEqual(0);
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imgPos)),
      );

      const inserted = insertSmartCaption(editor, "figure");
      expect(inserted?.refKey).toBe("图 1");

      // Image MUST still exist in the document
      let hasImage = false;
      editor.state.doc.descendants((node) => {
        if (node.type.name === "image") hasImage = true;
        return true;
      });
      expect(hasImage).toBe(true);

      // Caption paragraph sits right after image paragraph and before 后续正文
      const texts: string[] = [];
      editor.state.doc.forEach((child) => texts.push(child.textContent));
      expect(texts[1]).toContain("图 1：在此输入图片说明");
      expect(texts[2]).toBe("后续正文");
    } finally {
      editor.destroy();
    }
  });

  it("inserts table caption ABOVE the table when cursor is inside a table cell", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tr><th>列A</th><th>列B</th></tr><tr><td>1</td><td>2</td></tr></table>",
    });
    try {
      // Place cursor inside first cell
      let cellTextPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "列A") {
          cellTextPos = pos;
          return false;
        }
        return true;
      });
      expect(cellTextPos).toBeGreaterThan(0);
      editor.commands.setTextSelection(cellTextPos);

      const inserted = insertSmartCaption(editor, "table");
      expect(inserted?.refKey).toBe("表 1");

      // First child of doc must be the caption paragraph, second child must be the table
      expect(editor.state.doc.child(0).type.name).toBe("paragraph");
      expect(editor.state.doc.child(0).textContent).toContain("表 1：在此输入表格说明");
      expect(editor.state.doc.child(1).type.name).toBe("table");
    } finally {
      editor.destroy();
    }
  });

  it("auto-renumbers existing captions in document order when inserting before an earlier caption", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>第一段</p><p>图 1：已有架构图</p>",
    });
    try {
      // Put cursor in 第一段 (before existing 图 1) and insert a new figure caption
      editor.commands.setTextSelection(2);
      insertSmartCaption(editor, "figure");

      const entries = scanDocumentCaptions(editor);
      expect(entries.map((e) => e.fullText)).toEqual([
        "图 1：在此输入图片说明",
        "图 2：已有架构图",
      ]);
    } finally {
      editor.destroy();
    }
  });

  it("supports chapter-based numbering (图 1-1, 图 2-1) and cross-reference jump", () => {
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<h1>第一章</h1><p>图 1：方法概览</p><h1>第二章</h1><p>图 2：实验对比</p><p>详见</p>",
    });
    try {
      const { entries } = renumberCaptions(editor, true);
      expect(entries.map((e) => e.refKey)).toEqual(["图 1-1", "图 2-1"]);

      // Move cursor to end of "详见" and insert cross-ref to 图 2-1
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      insertCaptionCrossRef(editor, entries[1], "labelOnly");
      expect(editor.getHTML()).toContain('href="#caption:%E5%9B%BE%202-1"');

      // Jump back to 图 1-1
      expect(jumpToCaptionRefKey(editor, "图 1-1")).toBe(true);
      expect(editor.state.selection.from).toBe(entries[0].pos + 1);
    } finally {
      editor.destroy();
    }
  });
});
