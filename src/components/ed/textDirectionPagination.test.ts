// @vitest-environment jsdom
// covers: BR-ED-DATA-003, BR-DOC-DATA-002
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { Editor } from "@tiptap/core";
import { buildEditorExtensions } from "./extensions";
import { getPageGeometry } from "../../store/edViewPrefsStore";
import { patchDocxFromPmJson } from "../../docxEngine/pmToDocxPatch";
import { parseDocx } from "../../docxEngine/parse";
import { extractPageSetupFromParsedDoc, readSections } from "../../docxEngine/section";

async function makeMinimalDocxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    "word/_rels/document.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>',
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>',
  );
  return zip.generateAsync({ type: "uint8array" });
}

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

  it("persists textDirection, pgBorders, lnNumType, footnotePr and endnotePr into OOXML sectPr in ECMA-376 order", async () => {
    const base = await makeMinimalDocxBytes();
    const patched = await patchDocxFromPmJson(
      base,
      { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "竖排测试" }] }] },
      {
        pageSetup: {
          textDirection: "tbRl",
          pageBorder: {
            style: "double",
            color: "#b91c1c",
            widthPx: 3,
            sides: { top: true, bottom: true, left: false, right: false },
          },
          lineNumbers: "perPage",
          noteSettings: {
            footnoteFormat: "circled",
            footnoteStartAt: 1,
            footnotePosition: "pageBottom",
            endnoteFormat: "lowerRoman",
            endnoteStartAt: 1,
            endnotePosition: "sectionEnd",
          },
        },
      },
    );

    const parsed = await parseDocx(patched.bytes);
    const sect = readSections(parsed)[0];
    expect(sect.settings.textDirection).toBe("tbRl");
    expect(sect.settings.pageBorder).toBe(true);
    expect(sect.settings.pageBorderProps?.sides?.top?.val).toBe("double");
    expect(sect.settings.pageBorderProps?.sides?.bottom?.val).toBe("double");
    expect(sect.settings.pageBorderProps?.sides?.left).toBeUndefined();
    expect(sect.sectPrXml).toContain('<w:lnNumType w:countBy="1" w:restart="newPage"/>');
    expect(sect.sectPrXml).toContain("<w:footnotePr>");
    expect(sect.sectPrXml).toContain("<w:endnotePr>");
    // ECMA-376 canonical order check: footnotePr < endnotePr < pgSz < pgMar < pgBorders < lnNumType < textDirection
    const idxFn = sect.sectPrXml.indexOf("<w:footnotePr>");
    const idxEn = sect.sectPrXml.indexOf("<w:endnotePr>");
    const idxPgSz = sect.sectPrXml.indexOf("<w:pgSz");
    const idxBorders = sect.sectPrXml.indexOf("<w:pgBorders");
    const idxLn = sect.sectPrXml.indexOf("<w:lnNumType");
    const idxDir = sect.sectPrXml.indexOf("<w:textDirection");
    expect(idxFn).toBeLessThan(idxEn);
    expect(idxEn).toBeLessThan(idxPgSz);
    expect(idxPgSz).toBeLessThan(idxBorders);
    expect(idxBorders).toBeLessThan(idxLn);
    expect(idxLn).toBeLessThan(idxDir);

    // P2-2: single-source TS extractPageSetupFromParsedDoc
    const derivedSetup = extractPageSetupFromParsedDoc(parsed);
    expect(derivedSetup.paperSize).toBe("A4");
    expect(derivedSetup.orientation).toBe("portrait");
    expect(derivedSetup.marginTopMm).toBe(25.4);
    expect(derivedSetup.columns).toBe(1);
  });
});
