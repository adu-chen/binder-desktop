/** @vitest-environment jsdom */
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import {
  applyToneToSyllable,
  buildPinyinEntries,
  normalizeNumberedPinyin,
} from "./pinyinHelper";
import { buildEditorExtensions } from "../components/ed/extensions";
import { parseDocx } from "../docxEngine/parse";
import { docxModelToPmJson } from "../docxEngine/docxToPmJson";
import { patchDocxFromPmJson } from "../docxEngine/pmToDocxPatch";

async function buildMinimalDocx(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + "</Types>",
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + "</Relationships>",
  );
  zip.file(
    "word/_rels/document.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<w:body><w:p><w:r><w:t>初始</w:t></w:r></w:p>'
      + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
      + "</w:body></w:document>",
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("Auto-Pinyin (Ruby) & Standalone EmphasisMark (上下重标)", () => {
  it("disambiguates phrase polyphones, exposes candidates, and formats tone modes", () => {
    const bank = buildPinyinEntries("银行", "symbol");
    expect(bank.map((e) => e.reading)).toEqual(["yín", "háng"]);
    expect(bank[1].candidates.length).toBeGreaterThan(1);

    const walk = buildPinyinEntries("行走", "symbol");
    expect(walk.map((e) => e.reading)).toEqual(["xíng", "zǒu"]);

    const noTone = buildPinyinEntries("拼音", "none");
    expect(noTone.map((e) => e.reading)).toEqual(["pin", "yin"]);

    const toneOnly = buildPinyinEntries("银行", "toneOnly");
    expect(toneOnly.map((e) => e.reading)).toEqual(["ˊ", "ˊ"]);
  });

  it("applies standard Chinese tone placement rules and numbered pinyin conversion", () => {
    expect(applyToneToSyllable("pin", 1)).toBe("pīn");
    expect(applyToneToSyllable("lv", 4)).toBe("lǜ");
    expect(applyToneToSyllable("liu", 2)).toBe("liú");
    expect(applyToneToSyllable("gui", 4)).toBe("guì");
    expect(applyToneToSyllable("pīn", 0)).toBe("pin");
    expect(normalizeNumberedPinyin("zhong1 guo2 lv4")).toBe("zhōng guó lǜ");
  });

  it("supports standalone EmphasisMark (under/over dot & circle), coexists with RubyNode, and persists to DOCX OOXML", async () => {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: buildEditorExtensions("full"),
      content: "<p>重点文字</p>",
    });
    try {
      editor.commands.setTextSelection({ from: 1, to: 3 });
      editor.commands.toggleEmphasisMark({ style: "dot", position: "under" });
      expect(editor.isActive("emphasisMark")).toBe(true);
      expect(editor.getHTML()).toContain('data-emphasis-style="dot"');
      expect(editor.getHTML()).toContain('data-emphasis-pos="under"');

      // 切换为上重标（顶部圆点）
      editor.commands.toggleEmphasisMark({ style: "dot", position: "over" });
      expect(editor.getHTML()).toContain('data-emphasis-pos="over"');

      // 插入注音并与着重号共存
      editor.commands.insertContentAt({ from: 3, to: 5 }, [
        { type: "ruby", attrs: { base: "文", reading: "wén" }, marks: [{ type: "emphasisMark", attrs: { style: "circle", position: "under" } }] },
        { type: "ruby", attrs: { base: "字", reading: "zì" } },
      ]);
      const html = editor.getHTML();
      expect(html).toContain("<ruby");
      expect(html).toContain("<rt>wén</rt>");

      // DOCX 写回验证 <w:em> 与 <w:ruby>
      const baseBytes = await buildMinimalDocx();
      const pmJson = editor.getJSON();
      const patched = await patchDocxFromPmJson(baseBytes, pmJson);
      const outZip = await JSZip.loadAsync(patched.bytes);
      const docXml = await outZip.file("word/document.xml")?.async("string");
      expect(docXml).toContain('<w:em w:val="dot"/>');
      expect(docXml).toContain('<w:em w:val="circle"/>');
      expect(docXml).toContain("<w:ruby>");
      expect(docXml).toContain("<w:t xml:space=\"preserve\">wén</w:t>");

      // 重新解析 DOCX，验证 ruby 与 emphasisMark 均完整还原
      const reopened = await parseDocx(patched.bytes);
      const restoredPm = docxModelToPmJson(reopened);
      const serialized = JSON.stringify(restoredPm);
      expect(serialized).toContain('"type":"ruby"');
      expect(serialized).toContain('"reading":"wén"');
      expect(serialized).toContain('"type":"emphasisMark"');
    } finally {
      editor.destroy();
    }
  });

  it("distinguishes footnote (arabic 1,2) and endnote (lowerRoman i,ii) noteRef markers in HTML rendering", () => {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: buildEditorExtensions("full"),
      content: "<p>正文</p>",
    });
    try {
      editor.commands.insertContentAt(3, [
        { type: "noteRef", attrs: { kind: "footnote", id: "1", label: "1" } },
        { type: "text", text: " 尾注示例" },
        { type: "noteRef", attrs: { kind: "endnote", id: "1", label: "1" } },
        { type: "noteRef", attrs: { kind: "endnote", id: "2", label: "2" } },
      ]);
      const html = editor.getHTML();
      expect(html).toContain('class="ed-note-ref ed-note-ref-footnote"');
      expect(html).toContain('data-ooxml-note-ref="footnote" data-ooxml-note-id="1"');
      expect(html).toContain('class="ed-note-ref ed-note-ref-endnote"');
      expect(html).toContain(">i</sup>");
      expect(html).toContain(">ii</sup>");
    } finally {
      editor.destroy();
    }
  });
});
