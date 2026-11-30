import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseDocx } from "./parse";
import { docxModelToPmJson } from "./docxToPmJson";
import { patchDocxFromPmJson } from "./pmToDocxPatch";

async function buildDocxWithTextboxAndShape(): Promise<Uint8Array> {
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
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
      + ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
      + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
      + ' xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
      + "<w:body>"
      + '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="4800000" cy="1200000"/><wp:docPr id="1" name="TB1"/>'
      + '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
      + '<wps:wsp><wps:cNvSpPr txBox="1"/>'
      + '<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4800000" cy="1200000"/></a:xfrm>'
      + '<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>'
      + '<a:solidFill><a:srgbClr val="EFF6FF"/></a:solidFill>'
      + '<a:ln w="12700"><a:solidFill><a:srgbClr val="3B82F6"/></a:solidFill></a:ln></wps:spPr>'
      + '<wps:txbx><w:txbxContent>'
      + '<w:p><w:r><w:rPr><w:b/><w:color w:val="1D4ED8"/></w:rPr><w:t>【可编辑原生文本框】</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>第二行说明文字</w:t></w:r></w:p>'
      + "</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp>"
      + "</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
      + '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1800000" cy="900000"/><wp:docPr id="2" name="Diamond1"/>'
      + '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
      + '<wps:wsp><wps:cNvSpPr/>'
      + '<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm>'
      + '<a:prstGeom prst="diamond"><a:avLst/></a:prstGeom>'
      + '<a:solidFill><a:srgbClr val="FEF3C7"/></a:solidFill></wps:spPr>'
      + '<wps:txbx><w:txbxContent><w:p><w:r><w:t>审批节点</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp>'
      + "</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
      + "<w:sectPr/>"
      + "</w:body></w:document>",
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("DrawingML textbox vs shape decoding", () => {
  it("decodes txBox=1 wps:wsp as editable multi-line textbox with DrawingML styles while keeping non-txBox wps:wsp as shape", async () => {
    const bytes = await buildDocxWithTextboxAndShape();
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const nodes = doc.content ?? [];

    expect(nodes.map((n) => n.type)).toEqual(["protectedDocxObject", "shape"]);

    const tb = nodes[0];
    expect(tb.attrs?.docxProtectedKind).toBe("textbox");
    expect(tb.attrs?.editLayout).toBe("1");
    const paperStyle = String(tb.attrs?.paperStyle ?? "");
    expect(paperStyle).toContain("width:378pt");
    expect(paperStyle).toContain("min-height:94.5pt");
    expect(paperStyle).toContain("background:#EFF6FF");
    expect(paperStyle).toContain("border-color:#3B82F6");
    expect(paperStyle).toContain("border-width:1pt");
    expect(paperStyle).toContain("border-radius:8px");

    // Two editable lines, first line preserves color and bold
    expect(tb.content).toHaveLength(2);
    expect(tb.content![0].content![0].attrs?.paperStyle).toContain("color:#1D4ED8");
    expect(tb.content![0].content![0].attrs?.paperStyle).toContain("font-weight:700");

    // Second object (diamond without txBox=1) remains shape
    expect(nodes[1].attrs?.preset).toBe("diamond");
    expect(nodes[1].attrs?.text).toBe("审批节点");

    // Edit textbox content and patch back: preserves <wps:wsp> DrawingML structure
    const edited = structuredClone(doc);
    edited.content![0].content![1].content![0].content = [{ type: "text", text: "已修改的第二行" }];
    const patched = await patchDocxFromPmJson(bytes, edited);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain('<wps:cNvSpPr txBox="1"/>');
    expect(outXml).toContain('prst="roundRect"');
    expect(outXml).toContain("已修改的第二行");
  });
});
