import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  openPptxForPreview,
  patchPptxPreviewSlideParts,
  refreshPptxPreviewIncremental,
} from "./pptxEngineBridge";

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_DSP = "http://schemas.microsoft.com/office/drawing/2008/diagram";

/**
 * Minimal in-memory deck that reproduces the SmartArt degradation path:
 * a slide-level diagramDrawing relationship exists, but the diagramData part
 * (`ppt/diagrams/data1.xml`) is deliberately absent — writers such as POI emit this.
 * Keeping the fixture self-contained removes the dependency on deleted
 * `pptx-preview-samples/` artifacts.
 */
function drawingShape(id: number, text: string, x: number) {
  return (
    `<dsp:sp modelId="{0000000${id}-1111-2222-3333-444444444444}">` +
    `<dsp:nvSpPr><dsp:cNvPr id="${id}" name="Node ${id}"/><dsp:cNvSpPr/><dsp:nvPr/></dsp:nvSpPr>` +
    `<dsp:spPr><a:xfrm><a:off x="${x}" y="120"/><a:ext cx="1800" cy="700"/></a:xfrm>` +
    `<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom></dsp:spPr>` +
    `<dsp:style><a:lnRef idx="2"><a:schemeClr val="accent1"/></a:lnRef>` +
    `<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef>` +
    `<a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>` +
    `<a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dsp:style>` +
    `<dsp:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></dsp:txBody>` +
    `</dsp:sp>`
  );
}

async function buildDeck(slideXml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `${XML_DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
      "</Types>",
  );
  zip.file(
    "_rels/.rels",
    `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
      "</Relationships>",
  );
  zip.file(
    "ppt/presentation.xml",
    `${XML_DECL}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
      '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>' +
      '<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/></p:presentation>',
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>' +
      "</Relationships>",
  );
  // graphicFrame → dgm:relIds r:dm=rId2 (diagramData), r:lo=rId3 (layout), r:cs=rId4 (colors)
  zip.file("ppt/slides/slide1.xml", slideXml);
  zip.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `${XML_DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      // data1.xml is intentionally NOT written: only its relationship exists.
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramLayout" Target="../diagrams/layout1.xml"/>' +
      '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramColors" Target="../diagrams/colors1.xml"/>' +
      '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramQuickStyle" Target="../diagrams/quickStyle1.xml"/>' +
      '<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/>' +
      "</Relationships>",
  );
  zip.file(
    "ppt/diagrams/drawing1.xml",
    `${XML_DECL}<dsp:drawing xmlns:dsp="${NS_DSP}" xmlns:a="${NS_A}"><dsp:spTree>` +
      drawingShape(1, "根节点", 120) +
      drawingShape(2, "子节点", 2200) +
      "</dsp:spTree></dsp:drawing>",
  );
  zip.file(
    "ppt/diagrams/layout1.xml",
    `${XML_DECL}<dgm:layoutDef xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" uniqueId="urn:microsoft.com/office/officeart/2005/8/layout/process1"/>`,
  );
  zip.file(
    "ppt/diagrams/colors1.xml",
    `${XML_DECL}<dgm:colorsDef xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="${NS_A}"><dgm:styleLblLst/></dgm:colorsDef>`,
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

const SLIDE_PATH = "ppt/slides/slide1.xml";

const TEXT_SLIDE_XML =
  `${XML_DECL}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
  "<p:cSld><p:spTree>" +
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
  '<p:sp><p:nvSpPr><p:cNvPr id="2" name="正文"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
  '<p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="9144000" cy="1143000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
  "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"2400\"/><a:t>第一版文本</a:t></a:r></a:p></p:txBody></p:sp>" +
  "</p:spTree></p:cSld></p:sld>";

const SMARTART_SLIDE_XML =
  `${XML_DECL}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram">` +
  "<p:cSld><p:spTree>" +
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
  '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="SmartArt 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>' +
  '<p:xfrm><a:off x="900000" y="1200000"/><a:ext cx="6000000" cy="2400000"/></p:xfrm>' +
  '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">' +
  '<dgm:relIds r:dm="rId2" r:lo="rId3" r:qs="rId5" r:cs="rId4"/>' +
  "</a:graphicData></a:graphic></p:graphicFrame>" +
  "</p:spTree></p:cSld></p:sld>";

// Second shape is deliberately malformed (unterminated CDATA) to prove one bad fragment
// cannot take down the whole deck preview (B7).
const MALFORMED_SLIDE_XML =
  `${XML_DECL}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
  "<p:cSld><p:spTree>" +
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
  '<p:sp><p:nvSpPr><p:cNvPr id="2" name="正常标题"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
  '<p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="9144000" cy="1143000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
  '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>正常文本</a:t></a:r></a:p></p:txBody></p:sp>' +
  '<p:sp><p:nvSpPr><p:cNvPr id="3" name="损坏形状"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
  '<p:spPr><a:xfrm><a:off x="457200" y="2000000"/><a:ext cx="9144000" cy="1143000"/></a:xfrm></p:spPr>' +
  '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t><![CDATA[坏文本</a:t></a:r></a:p></p:txBody></p:sp>' +
  "</p:spTree></p:cSld></p:sld>";

describe("PPTX P0: SmartArt drawing fallback & parser regression", () => {
  it("parses SmartArt drawing1.xml into previewShapes when data1.xml is absent", async () => {
    const parsed = await openPptxForPreview(await buildDeck(SMARTART_SLIDE_XML));
    expect(parsed.deck.slides.length).toBeGreaterThanOrEqual(1);
    const slide1 = parsed.deck.slides[0]!;
    const smartArtEl = slide1.elements.find(
      (e) => e.type === "passthrough" && e.kind === "smartart",
    );
    expect(smartArtEl, "SmartArt element should exist on slide 1").toBeTruthy();
    if (smartArtEl && smartArtEl.type === "passthrough") {
      expect(smartArtEl.previewShapes?.length ?? 0).toBeGreaterThanOrEqual(2);
    }
  });

  it("keeps the fast patch path alive across two consecutive incremental refreshes", async () => {
    const bytes = await buildDeck(TEXT_SLIDE_XML);
    const first = await openPptxForPreview(bytes);
    expect(first.archive).toBeTruthy();
    expect(first.mediaCount).toBe(0);

    const refreshed = await refreshPptxPreviewIncremental(first, bytes, [SLIDE_PATH]);
    // S1 回归：增量刷新必须透传 archive/mediaCount，否则下一次编辑永远退回整包。
    expect(refreshed.archive).toBeTruthy();
    expect(refreshed.mediaCount).toBe(0);
    expect(JSON.stringify(refreshed.deck.slides[0])).toContain("第一版文本");

    const patched = patchPptxPreviewSlideParts(
      refreshed,
      { [SLIDE_PATH]: TEXT_SLIDE_XML.replace("第一版文本", "第二版文本") },
      [SLIDE_PATH],
    );
    expect(patched).not.toBeNull();
    expect(JSON.stringify(patched!.deck.slides[0])).toContain("第二版文本");

    const refreshedAgain = await refreshPptxPreviewIncremental(patched!, bytes, [SLIDE_PATH]);
    expect(refreshedAgain.archive).toBeTruthy();
    const patchedAgain = patchPptxPreviewSlideParts(
      refreshedAgain,
      { [SLIDE_PATH]: TEXT_SLIDE_XML.replace("第一版文本", "第三版文本") },
      [SLIDE_PATH],
    );
    expect(patchedAgain).not.toBeNull();
    expect(JSON.stringify(patchedAgain!.deck.slides[0])).toContain("第三版文本");
  });

  it("isolates a malformed shape fragment instead of failing the whole deck", async () => {
    const parsed = await openPptxForPreview(await buildDeck(MALFORMED_SLIDE_XML));
    expect(parsed.deck.slides.length).toBe(1);
    // The good shape survives; the broken one degrades to a silent placeholder or is skipped.
    expect(parsed.deck.slides[0]!.elements.length).toBeGreaterThanOrEqual(1);
  });
});
