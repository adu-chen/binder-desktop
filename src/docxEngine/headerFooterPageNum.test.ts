import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseDocx } from "./parse";
import { readSections } from "./section";
import { docxModelToPmJson } from "./docxToPmJson";
import { patchDocxFromPmJson } from "./pmToDocxPatch";
import { parseHeaderFooterTextToSpecs } from "./headerFooterPatch";
import { sectionSettings, updateSectionSettings } from "../documentLayout/semantics";
import {
  CHART_GROUPS,
  EXTRA_SYMBOL_CATEGORIES,
  FUNCTION_PLOT_GROUPS,
  PAGE_NUMBER_PRESETS,
  SHAPE_GROUPS,
  VISUAL_DIAGRAM_GROUPS,
  stripPageNumberTokens,
} from "../components/ed/insertGalleryPresets";
import { renderChartSvg } from "../components/ed/extensions/ColumnChart";

async function buildPlainDocx(): Promise<Uint8Array> {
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
      + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + "<w:body>"
      + "<w:p><w:r><w:t>正文第一段</w:t></w:r></w:p>"
      + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
      + "</w:body></w:document>",
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("Header/Footer & Page Number persistence + Insert gallery presets", () => {
  it("persists pgNumType (format/start), titlePg, and newly created footerReference/rels/Content_Types into DOCX", async () => {
    const baseBytes = await buildPlainDocx();
    const parsed = await parseDocx(baseBytes);
    const { doc } = docxModelToPmJson(parsed);

    const patched = await patchDocxFromPmJson(baseBytes, doc, {
      pageSetup: {
        pageNumberFormat: "lowerRoman",
        pageNumberStart: 1,
        titlePage: true,
      },
      headerFooterOverrides: {
        "word/footer1.xml": {
          kind: "footer",
          paragraphs: parseHeaderFooterTextToSpecs("第 {PAGE} 页 / 共 {NUMPAGES} 页", "center"),
        },
      },
    });

    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");
    const outRelsXml = await outZip.file("word/_rels/document.xml.rels")!.async("string");
    const outCtXml = await outZip.file("[Content_Types].xml")!.async("string");
    const outFooterXml = await outZip.file("word/footer1.xml")!.async("string");

    expect(outFooterXml).toContain("PAGE");
    expect(outFooterXml).toContain("NUMPAGES");
    expect(outRelsXml).toContain('Target="footer1.xml"');
    expect(outCtXml).toContain('PartName="/word/footer1.xml"');
    expect(outDocXml).toMatch(/<w:footerReference\b[^>]*w:type="default"/);
    expect(outDocXml).toContain('<w:pgNumType w:fmt="lowerRoman" w:start="1"/>');
    expect(outDocXml).toContain("<w:titlePg/>");

    // Re-open with parseDocx: page number format & start survive roundtrip
    const reopened = await parseDocx(patched.bytes);
    const sections = readSections(reopened);
    expect(sections[0]?.pageNumberFmt).toBe("lowerRoman");
    expect(sections[0]?.pageNumberStart).toBe(1);
    expect(sections[0]?.titlePg).toBe(true);
  });

  it("clears legacy paragraphs when user applies a new page number template or removes page numbers", () => {
    const base = {
      paperSize: "A4",
      orientation: "portrait",
      marginTopMm: 25.4,
      marginBottomMm: 25.4,
      marginLeftMm: 25.4,
      marginRightMm: 25.4,
      columns: 1,
      pageColor: null,
      headerText: null,
      footerText: "旧页脚",
      showPageNumber: true,
      layout: {
        schemaVersion: 1 as const,
        evenAndOddHeaders: false,
        sections: [
          {
            id: "section-0",
            startIndex: 0,
            endIndex: null,
            pageWidth: 11906,
            pageHeight: 16838,
            headerDistance: 851,
            footerDistance: 992,
            titlePage: false,
            startType: "nextPage",
            pageNumberStart: null,
            pageNumberFormat: "decimal",
            settings: sectionSettings({
              paperSize: "A4",
              orientation: "portrait",
              marginTopMm: 25.4,
              marginBottomMm: 25.4,
              marginLeftMm: 25.4,
              marginRightMm: 25.4,
              columns: 1,
            }),
            headers: { default: null, first: null, even: null },
            footers: {
              default: {
                part: "word/footer1.xml",
                text: "旧页脚",
                pageNumber: true,
                watermark: null,
                paragraphs: [{ runs: [{ text: "旧页脚 ", bold: false, italic: false }, { text: "", field: "page" as const, bold: false, italic: false }] }],
              },
              first: null,
              even: null,
            },
          },
        ],
      },
    };
    const sec0 = base.layout.sections[0];

    const withNewStyle = updateSectionSettings(base, sec0.id, {
      footerText: "- {PAGE} -",
      footerAlign: "center",
      showPageNumber: true,
    });
    const nextFooter = withNewStyle.layout!.sections[0].footers.default!;
    expect(nextFooter.text).toBe("- {PAGE} -");
    expect(nextFooter.paragraphs).toBeUndefined();

    const cleared = updateSectionSettings(withNewStyle, sec0.id, {
      footerText: null,
      showPageNumber: false,
    });
    expect(cleared.layout!.sections[0].footers.default?.text).toBe("");
    expect(cleared.layout!.sections[0].footers.default?.pageNumber).toBe(false);
    expect(cleared.layout!.sections[0].footers.default?.paragraphs).toBeUndefined();
  });

  it("exposes ordered insert presets, renders combo/funnel/bar charts, and strips page-number tokens cleanly", () => {
    const shapeTotal = SHAPE_GROUPS.reduce((sum, g) => sum + g.items.length, 0);
    expect(shapeTotal).toBe(54);
    const chartItems = CHART_GROUPS.flatMap((g) => g.items);
    expect(chartItems).toHaveLength(16);
    expect(FUNCTION_PLOT_GROUPS.reduce((sum, g) => sum + g.items.length, 0)).toBe(12);
    expect(VISUAL_DIAGRAM_GROUPS.reduce((sum, g) => sum + g.items.length, 0)).toBe(14);
    expect(EXTRA_SYMBOL_CATEGORIES).toHaveLength(3);
    expect(PAGE_NUMBER_PRESETS.length).toBeGreaterThanOrEqual(8);

    // 验证全部 16 个图表预设（含横向条形、横向堆叠、柱线组合、转化漏斗）均能渲染出合法 SVG
    for (const item of chartItems) {
      const svg = renderChartSvg({ columns: [], ...item.attrs });
      expect(svg).toContain("<svg");
      expect(svg).toContain("</svg>");
    }

    expect(stripPageNumberTokens("第 {PAGE} 页 / 共 {NUMPAGES} 页")).toBe("");
    expect(stripPageNumberTokens("- {PAGE} -")).toBe("");
    expect(stripPageNumberTokens("机密文件 第 {PAGE} 页")).toBe("机密文件");
  });
});
