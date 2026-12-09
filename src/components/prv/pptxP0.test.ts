// covers: BR-ED-DATA-017
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  openPptxForPreview,
  patchPptxPreviewSlideParts,
  refreshPptxPreviewIncremental,
} from "./pptxEngineBridge";
import {
  buildSlideshowPlaylist,
  isHiddenSlideshowSlide,
} from "../ed/pptx/SlideshowOverlay";
import {
  MAX_EXPORT_SLIDES,
  buildPdfFromJpegPages,
  dataUrlToBytes,
  planSlideExport,
} from "../ed/pptx/pptxExport";
import {
  OOXML_PRESET_SHAPES,
  buildPresetShapePath,
  coveredPresetShapeCount,
  coveredPresetShapeNames,
} from "./pptxPresetShapes";
import {
  barWidthFactor,
  formatDataLabelValue,
  resolveDataLabelState,
  resolveSecondaryAxisRange,
} from "./pptxChartRenderer";
import {
  isTableBandedRow,
  patternPresetCount,
  resolveTableBandingFlags,
} from "./pptxSlideRenderer";
import type { ChartModel } from "./pptx-parser/chart";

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

    // P0-9：放映隐藏页过滤（纯函数，无 DOM）。隐藏标记来自与幻灯片索引对齐的 Rust 投影；
    // 过滤后仍保留原始索引，键盘翻页 / 演讲者“下一页”只会在可见页面上移动。
    const playlist = buildSlideshowPlaylist(
      [
        { path: "ppt/slides/slide1.xml" },
        { path: "ppt/slides/slide2.xml" },
        { path: "ppt/slides/slide3.xml" },
      ],
      [{ hidden: false }, { hidden: true }, { hidden: false }],
    );
    expect(playlist.map((entry) => entry.slide.path)).toEqual([
      "ppt/slides/slide1.xml",
      "ppt/slides/slide3.xml",
    ]);
    expect(playlist.map((entry) => entry.sourceIndex)).toEqual([0, 2]);
    expect(playlist[1]?.projection?.hidden).toBe(false);
    // 全部隐藏时播放列表为空，由放映层渲染显式空态而不是空白舞台。
    const allHidden = buildSlideshowPlaylist(
      [{ path: "ppt/slides/slide1.xml" }, { path: "ppt/slides/slide2.xml" }],
      [{ hidden: true }, { hidden: true }],
    );
    expect(allHidden).toHaveLength(0);
    // 前端解析模型若自带 hidden 标记（预留字段），与投影隐藏标记同样生效。
    expect(isHiddenSlideshowSlide({ hidden: true }, undefined)).toBe(true);
    expect(isHiddenSlideshowSlide({}, { hidden: true })).toBe(true);
    expect(isHiddenSlideshowSlide({}, { hidden: false })).toBe(false);
    expect(isHiddenSlideshowSlide(undefined, undefined)).toBe(false);

    // PPT-2.4 真导出：隐藏页过滤与放映同一语义，并保留原始索引供逐页 PDF 排序。
    const exportPlan = planSlideExport(
      [
        { path: "ppt/slides/slide1.xml" },
        { path: "ppt/slides/slide2.xml" },
        { path: "ppt/slides/slide3.xml" },
      ],
      [{ hidden: false }, { hidden: true }, { hidden: false }],
    );
    expect(exportPlan.indexes).toEqual([0, 2]);
    expect(exportPlan.skippedHidden).toBe(1);
    expect(exportPlan.error).toBeUndefined();
    // 全部隐藏 / 空演示文稿：整批导出直接给出错误，不下载空文件。
    expect(
      planSlideExport([{ path: "ppt/slides/slide1.xml" }], [{ hidden: true }]).indexes,
    ).toHaveLength(0);
    expect(planSlideExport([]).error).toBeTruthy();

    // 页数上限守卫：61 页整批拒绝（不静默截断），60 页放行。
    expect(MAX_EXPORT_SLIDES).toBe(60);
    const tooManySlides = Array.from({ length: MAX_EXPORT_SLIDES + 1 }, (_, i) => ({
      path: `ppt/slides/slide${i + 1}.xml`,
    }));
    const overLimitPlan = planSlideExport(tooManySlides, []);
    expect(overLimitPlan.indexes).toHaveLength(0);
    expect(overLimitPlan.error).toContain(String(MAX_EXPORT_SLIDES));
    expect(
      planSlideExport(tooManySlides.slice(0, MAX_EXPORT_SLIDES), []).error,
    ).toBeUndefined();

    // 最小 PDF 写入器（纯函数）：data URL 解码 + PDF 1.4 头 / 页数 / xref / DCTDecode 流。
    const onePixelJpeg = dataUrlToBytes(
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==",
    );
    expect(Array.from(onePixelJpeg.slice(0, 2))).toEqual([0xff, 0xd8]);
    expect(() => dataUrlToBytes("not-a-data-url")).toThrow();
    const pdfBytes = buildPdfFromJpegPages(
      [{ jpegBytes: onePixelJpeg, widthPx: 1, heightPx: 1 }],
      { width: 960, height: 540 },
    );
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("/Type /Catalog");
    expect(pdfText).toContain("/Type /Pages /Count 1");
    expect(pdfText).toContain("/Subtype /Image");
    expect(pdfText).toContain("/Filter /DCTDecode");
    expect(pdfText).toContain("/MediaBox [0 0 960 540]");
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);
    // startxref 必须指回 xref 表本身；一页 = 5 个对象 + 空闲条目 1 条。
    const xrefAt = pdfText.lastIndexOf("\nxref\n") + 1;
    expect(Number(/startxref\n(\d+)/.exec(pdfText)?.[1])).toBe(xrefAt);
    expect(pdfText.slice(xrefAt)).toMatch(/^xref\n0 6\n0000000000 65535 f \n/);
    // 两页 → /Count 2 且恰好两个 /Type /Page 对象。
    const twoPagePdf = new TextDecoder("latin1").decode(
      buildPdfFromJpegPages(
        [
          { jpegBytes: onePixelJpeg, widthPx: 1, heightPx: 1 },
          { jpegBytes: onePixelJpeg, widthPx: 1, heightPx: 1 },
        ],
        { width: 960, height: 540 },
      ),
    );
    expect(twoPagePdf).toContain("/Count 2");
    expect((twoPagePdf.match(/\/Type \/Page\b/g) ?? []).length).toBe(2);

    // PPT-2.2 渲染保真：预设几何覆盖 ≥120/187，cloud 不再退化为矩形兜底。
    expect(coveredPresetShapeCount()).toBeGreaterThanOrEqual(120);
    expect(coveredPresetShapeCount()).toBeLessThanOrEqual(OOXML_PRESET_SHAPES.length);
    expect(coveredPresetShapeNames()).toContain("cloud");
    const cloudPath = buildPresetShapePath("cloud", undefined, 240, 160).d;
    const unknownPath = buildPresetShapePath("__unknownPreset__", undefined, 240, 160).d;
    expect(unknownPath).toBe("M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z");
    expect(cloudPath).not.toBe(unknownPath);
    expect(cloudPath.length).toBeGreaterThan(60);
    // 箭头 marker 只在开放路径（直线/连接线/弧线）上生效。
    expect(buildPresetShapePath("straightConnector1").open).toBe(true);
    expect(buildPresetShapePath("rect").open).toBeUndefined();

    // 图表数据标签与 gapWidth：showPercent 走百分比文本，gapWidth 150% → 柱宽占比 0.4。
    const labelChart: ChartModel = {
      kind: "bar",
      categories: ["A", "B"],
      series: [{ values: [10, 30] }],
      dataLabels: true,
    };
    expect(resolveDataLabelState(labelChart, labelChart.series[0]!).show).toBe(true);
    expect(resolveDataLabelState(labelChart, { values: [1], dataLabels: false }).show).toBe(false);
    expect(formatDataLabelValue(30, { percentOf: 40 })).toBe("75%");
    expect(formatDataLabelValue(0.25, { fmt: "0%" })).toBe("25%");
    expect(barWidthFactor()).toBeCloseTo(0.4);
    expect(barWidthFactor(100)).toBeCloseTo(0.5);

    // 图表次值轴：组合图右侧轴按次轴系列独立取范围，无双轴图表返回 null。
    const comboChart: ChartModel = {
      kind: "bar",
      categories: ["A", "B"],
      series: [
        { values: [10, 20] },
        { values: [1000, 3000], secondaryAxis: true },
      ],
    };
    const secondaryRange = resolveSecondaryAxisRange(comboChart);
    expect(secondaryRange).not.toBeNull();
    expect(secondaryRange!.min).toBe(0);
    expect(secondaryRange!.max).toBeGreaterThanOrEqual(3000);
    expect(resolveSecondaryAxisRange(labelChart)).toBeNull();

    // 图案填充：OOXML 预设映射数量 ≥24（原实现仅 8 类）。
    expect(patternPresetCount()).toBeGreaterThanOrEqual(24);

    // 表格 banding：styleFlags 只投影 firstRow/bandRow，其余三条从 tblPr 属性补读后重算条纹。
    const bandFlags = resolveTableBandingFlags(
      { firstRow: true, bandRow: true },
      '<a:tblPr firstRow="1" bandRow="1" lastRow="1" firstCol="0" lastCol="1"/>',
    );
    expect(bandFlags.lastRow).toBe(true);
    expect(bandFlags.lastCol).toBe(true);
    expect(bandFlags.firstCol).toBe(false);
    expect(isTableBandedRow(bandFlags, 0, 5)).toBe(false);
    expect(isTableBandedRow(bandFlags, 1, 5)).toBe(false);
    expect(isTableBandedRow(bandFlags, 2, 5)).toBe(true);
    expect(isTableBandedRow(bandFlags, 4, 5)).toBe(false);
  });

  it("isolates a malformed shape fragment instead of failing the whole deck", async () => {
    const parsed = await openPptxForPreview(await buildDeck(MALFORMED_SLIDE_XML));
    expect(parsed.deck.slides.length).toBe(1);
    // The good shape survives; the broken one degrades to a silent placeholder or is skipped.
    expect(parsed.deck.slides[0]!.elements.length).toBeGreaterThanOrEqual(1);
  });
});
