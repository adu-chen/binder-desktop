import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { parseDocx } from "./parse";
import { readSections } from "./section";
import { docxModelToPmJson } from "./docxToPmJson";
import { patchDocxFromPmJson } from "./pmToDocxPatch";
import {
  composeHeaderFooterParagraphsWithPageNumberRule,
  parseHeaderFooterTextToSpecs,
  patchHeaderFooterXmlFromRichParagraphs,
} from "./headerFooterPatch";
import {
  resolvePageNumberSlot,
  sectionSettings,
  updateSectionSettings,
  type PageNumberRule,
  type PageObjectParagraph,
} from "../documentLayout/semantics";
import {
  headerFooterPartToTipTapDoc,
  tipTapDocToHeaderFooterResult,
} from "../components/ed/HeaderFooterRichEditor";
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
    expect(EXTRA_SYMBOL_CATEGORIES).toHaveLength(4);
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

  it("round-trips rich header/footer sub-editor paragraphs with independent run fonts/colors, tabs, and multi-line OOXML", async () => {
    const richParagraphs: PageObjectParagraph[] = [
      {
        align: "left",
        runs: [
          { text: "房屋租赁合同", bold: false, italic: false, fontFamily: "SimSun", fontSizePt: 9, colorHex: "#64748B" },
          { text: "\t", bold: false, italic: false, tab: true },
          { text: "", field: "page", bold: true, italic: false, fontFamily: "Arial", fontSizePt: 11, colorHex: "#1D4ED8" },
          { text: " / ", bold: false, italic: false, fontFamily: "Arial", fontSizePt: 10, colorHex: "#475569" },
          { text: "", field: "totalPages", bold: false, italic: false, fontFamily: "Arial", fontSizePt: 10, colorHex: "#475569" },
        ],
      },
      {
        align: "center",
        runs: [
          { text: "保密文件 · 禁止外传", bold: false, italic: true, underline: true, fontSizePt: 8.5, colorHex: "#94A3B8" },
        ],
      },
    ];

    const tipTapDoc = headerFooterPartToTipTapDoc({
      part: "word/footer1.xml",
      text: "",
      pageNumber: true,
      watermark: null,
      paragraphs: richParagraphs,
    });
    const roundTripped = tipTapDocToHeaderFooterResult(tipTapDoc);
    expect(roundTripped.hasPageNumber).toBe(true);
    expect(roundTripped.paragraphs).toHaveLength(2);
    expect(roundTripped.paragraphs[0].runs[0].fontFamily).toBe("SimSun");
    expect(roundTripped.paragraphs[0].runs[0].fontSizePt).toBe(9);
    expect(roundTripped.paragraphs[0].runs[1].tab).toBe(true);
    expect(roundTripped.paragraphs[0].runs[2].field).toBe("page");
    expect(roundTripped.paragraphs[0].runs[2].bold).toBe(true);
    expect(roundTripped.paragraphs[0].runs[2].fontFamily).toBe("Arial");
    expect(roundTripped.paragraphs[0].runs[2].fontSizePt).toBe(11);
    expect(roundTripped.paragraphs[0].runs[2].colorHex).toBe("#1D4ED8");
    expect(roundTripped.paragraphs[1].align).toBe("center");
    expect(roundTripped.paragraphs[1].runs[0].underline).toBe(true);

    const ftrXml = patchHeaderFooterXmlFromRichParagraphs(null, "footer", roundTripped.paragraphs, "top");
    expect(ftrXml).toContain('<w:tab w:val="right" w:pos="9072"/>');
    expect(ftrXml).toContain("<w:r><w:tab/></w:r>");
    expect(ftrXml).toContain('w:ascii="SimSun"');
    expect(ftrXml).toContain('w:ascii="Arial"');
    expect(ftrXml).toContain('<w:sz w:val="22"/>');
    expect(ftrXml).toContain('<w:color w:val="1D4ED8"/>');
    expect(ftrXml).toContain('<w:fldSimple w:instr=" PAGE ">');
    expect(ftrXml).toContain('<w:jc w:val="center"/>');
    expect(ftrXml).toContain('<w:u w:val="single"/>');

    const baseBytes = await buildPlainDocx();
    const parsed = await parseDocx(baseBytes);
    const pmDoc = docxModelToPmJson(parsed);
    const patched = await patchDocxFromPmJson(baseBytes, pmDoc, {
      headerFooterOverrides: {
        "word/footer1.xml": {
          kind: "footer",
          paragraphs: [],
          richParagraphs: roundTripped.paragraphs,
          borderRule: "top",
        },
      },
    });
    const outZip = await JSZip.loadAsync(patched.bytes);
    const savedFooter = await outZip.file("word/footer1.xml")?.async("string");
    expect(savedFooter).toContain('w:ascii="Arial"');
    expect(savedFooter).toContain("<w:r><w:tab/></w:r>");
  });

  it("decouples declarative PageNumberRule (odd/even mirroring, skipFirstPage, independent font) from footer text and compiles multi-variant OOXML", async () => {
    const rule: PageNumberRule = {
      enabled: true,
      placement: "footer-outside",
      template: "第 {PAGE} 页 / 共 {NUMPAGES} 页",
      skipFirstPage: true,
      style: { fontFamily: "Arial", fontSizePt: 10, bold: true, colorHex: "#1D4ED8" },
    };

    // 第 1 页（首页跳过）→ null；第 2 页（偶数页外侧）→ left；第 3 页（奇数页外侧）→ right
    expect(resolvePageNumberSlot(rule, { pageNumber: 1, isFirstPage: true })).toBeNull();
    expect(resolvePageNumberSlot(rule, { pageNumber: 2, isFirstPage: false })).toEqual({
      zone: "footer",
      align: "left",
      separateLine: false,
    });
    expect(resolvePageNumberSlot(rule, { pageNumber: 3, isFirstPage: false })).toEqual({
      zone: "footer",
      align: "right",
      separateLine: false,
    });

    const baseFooter: PageObjectParagraph[] = [
      { align: "left", runs: [{ text: "房屋租赁合同", bold: false, italic: false, fontFamily: "SimSun", fontSizePt: 9 }] },
    ];
    const oddCompiled = composeHeaderFooterParagraphsWithPageNumberRule(baseFooter, rule, "default", "footer");
    const evenCompiled = composeHeaderFooterParagraphsWithPageNumberRule(baseFooter, rule, "even", "footer");
    const firstCompiled = composeHeaderFooterParagraphsWithPageNumberRule(baseFooter, rule, "first", "footer");

    // 奇数页：左文 + Tab + 右页码
    expect(oddCompiled[0].runs[0].text).toBe("房屋租赁合同");
    expect(oddCompiled[0].runs[1].tab).toBe(true);
    expect(oddCompiled[0].runs.some((r) => r.field === "page" && r.fontFamily === "Arial" && r.bold)).toBe(true);
    // 偶数页：左页码 + Tab + 右文（自动镜像！）
    expect(evenCompiled[0].runs[0].text).toBe("第 ");
    expect(evenCompiled[0].runs.some((r) => r.tab)).toBe(true);
    expect(evenCompiled[0].runs[evenCompiled[0].runs.length - 1].text).toBe("房屋租赁合同");
    // 首页：仅保留页脚正文，无页码
    expect(firstCompiled[0].runs).toHaveLength(1);
    expect(firstCompiled[0].runs[0].text).toBe("房屋租赁合同");

    // 写回 DOCX：同时落盘 footer1.xml + footerEven.xml + footerFirst.xml + settings.xml(<w:evenAndOddHeaders/>)
    const baseBytes = await buildPlainDocx();
    const parsed = await parseDocx(baseBytes);
    const pmDoc = docxModelToPmJson(parsed);
    const patched = await patchDocxFromPmJson(baseBytes, pmDoc, {
      pageSetup: { titlePage: true, evenAndOddHeaders: true, pageNumberFormat: "decimal", pageNumberStart: 1 },
      headerFooterOverrides: {
        "word/footer1.xml": { kind: "footer", paragraphs: [], richParagraphs: oddCompiled },
        "word/footerEven.xml": { kind: "footer", paragraphs: [], richParagraphs: evenCompiled },
        "word/footerFirst.xml": { kind: "footer", paragraphs: [], richParagraphs: firstCompiled },
      },
    });
    const outZip = await JSZip.loadAsync(patched.bytes);
    const settingsXml = await outZip.file("word/settings.xml")?.async("string");
    const docXml = await outZip.file("word/document.xml")?.async("string");
    expect(settingsXml).toContain("<w:evenAndOddHeaders/>");
    expect(docXml).toContain('<w:footerReference w:type="even"');
    expect(docXml).toContain('<w:footerReference w:type="first"');
    expect(await outZip.file("word/footerEven.xml")?.async("string")).toContain("<w:r><w:tab/></w:r>");
  });

  it("persists first-line indent (2em -> firstLineChars=200) and hanging indent (-2em) into existing ooxmlRawPPr paragraphs", async () => {
    const baseBytes = await buildPlainDocx();
    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: {
            ooxmlRawPPr: '<w:pPr><w:pStyle w:val="Normal"/></w:pPr>',
            textIndent: "2em",
          },
          content: [{ type: "text", text: "首行缩进两字符段落" }],
        },
        {
          type: "paragraph",
          attrs: {
            ooxmlRawPPr: '<w:pPr><w:pStyle w:val="Normal"/></w:pPr>',
            marginLeft: "2em",
            textIndent: "-2em",
          },
          content: [{ type: "text", text: "悬挂缩进两字符段落" }],
        },
      ],
    };
    const patched = await patchDocxFromPmJson(baseBytes, pmDoc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const docXml = await outZip.file("word/document.xml")?.async("string");
    expect(docXml).toContain('<w:ind w:firstLine="480" w:firstLineChars="200"/>');
    expect(docXml).toContain('<w:ind w:left="480" w:hanging="480" w:hangingChars="200"/>');
  });
});
