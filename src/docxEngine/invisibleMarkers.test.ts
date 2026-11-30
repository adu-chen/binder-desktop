import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseDocx } from "./parse";
import { docxModelToPmJson } from "./docxToPmJson";
import { patchDocxFromPmJson } from "./pmToDocxPatch";

async function buildDocxWithTopLevelBookmarks(): Promise<Uint8Array> {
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
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
      + "<w:body>"
      + '<w:bookmarkStart w:id="0" w:name="lease_party_a"/>'
      + "<w:p><w:r><w:t>房屋租赁合同</w:t></w:r></w:p>"
      + '<w:bookmarkEnd w:id="0"/>'
      + '<w:bookmarkStart w:id="1" w:name="lease_party_b"/>'
      + "<w:p><w:r><w:t>甲方（出租人）</w:t></w:r></w:p>"
      + '<w:bookmarkEnd w:id="1"/>'
      + "<w:sectPr/>"
      + "</w:body>"
      + "</w:document>",
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("top-level invisible OOXML markers (w:bookmarkStart/End)", () => {
  it("skips invisibleMarker blocks in docxToPmJson and preserves them in place on patchDocxFromPmJson", async () => {
    const originalBytes = await buildDocxWithTopLevelBookmarks();
    const parsed = await parseDocx(originalBytes);
    const { doc: pmDoc, protectedCount } = docxModelToPmJson(parsed);

    expect(protectedCount).toBe(0);
    const nodes = pmDoc.content ?? [];
    expect(nodes.map((n) => n.type)).toEqual(["paragraph", "paragraph"]);
    expect(nodes.some((n) => n.type === "protectedDocxObject")).toBe(false);

    // Edit second paragraph and save back
    const editedDoc = structuredClone(pmDoc);
    editedDoc.content![1].content = [{ type: "text", text: "甲方（出租人）：张三" }];

    const patched = await patchDocxFromPmJson(originalBytes, editedDoc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");

    const idxB0Start = outDocXml.indexOf('<w:bookmarkStart w:id="0" w:name="lease_party_a"/>');
    const idxTitle = outDocXml.indexOf("房屋租赁合同");
    const idxB0End = outDocXml.indexOf('<w:bookmarkEnd w:id="0"/>');
    const idxB1Start = outDocXml.indexOf('<w:bookmarkStart w:id="1" w:name="lease_party_b"/>');
    const idxPartyA = outDocXml.indexOf("甲方（出租人）：张三");
    const idxB1End = outDocXml.indexOf('<w:bookmarkEnd w:id="1"/>');

    expect(idxB0Start).toBeGreaterThan(-1);
    expect(idxTitle).toBeGreaterThan(idxB0Start);
    expect(idxB0End).toBeGreaterThan(idxTitle);
    expect(idxB1Start).toBeGreaterThan(idxB0End);
    expect(idxPartyA).toBeGreaterThan(idxB1Start);
    expect(idxB1End).toBeGreaterThan(idxPartyA);

    // Re-open edited draft: still zero protectedDocxObject
    const reparsed = await parseDocx(patched.bytes);
    const reopened = docxModelToPmJson(reparsed);
    expect(reopened.protectedCount).toBe(0);
    expect((reopened.doc.content ?? []).map((n) => n.type)).toEqual(["paragraph", "paragraph"]);
  });
});
