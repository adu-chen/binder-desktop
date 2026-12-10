const { webcrypto } = await import("node:" + "crypto");
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import {
  PrvToolbar,
  canCreateDraft,
  draftPathForNativeDocx,
  draftPathForNativePreview,
  formatPreviewBadge,
  getPreviewToolbarCapabilities,
} from "./PrvToolbar";
import { PrvPanel } from "./PrvPanel";
import * as prvService from "../../services/prvService";
import * as docService from "../../services/docService";
import * as edService from "../../services/edService";
import * as wsService from "../../services/wsService";
import { edStore } from "../../store/edStore";
import { tabsStore } from "../../store/tabsStore";
import { wsStore } from "../../store/wsStore";
import { PptxPreview } from "./PptxPreview";
import { isPptxFile, openPptxForPreview } from "./pptxEngineBridge";
import { DocxPreview, MAX_DOCX_BLOCKS } from "./DocxPreview";
import * as docxEngineBridge from "./docxEngineBridge";
import {
  MAX_DOCX_BYTES,
  docxPreviewCache,
  invalidateDocxPreviewCache,
  isDocxPreviewFile,
  loadDocxForPreview,
  parseDocxBytesForPreview,
  resolveDocxFontStack,
} from "./docxEngineBridge";

async function buildBlankDocx(options?: { eastAsiaFont?: string }): Promise<Uint8Array> {
  const xmlDecl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  const docNs =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" ' +
    'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const headingStyle = (level: number, sizeHalfPoints: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>` +
    '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>' +
    `<w:pPr><w:keepNext/><w:spacing w:before="${level <= 2 ? 240 : 160}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:sz w:val="${sizeHalfPoints}"/><w:szCs w:val="${sizeHalfPoints}"/></w:rPr></w:style>`;
  const stylesXml =
    xmlDecl +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    `<w:rFonts w:ascii="Calibri"${options?.eastAsiaFont ? ` w:eastAsia="${options.eastAsiaFont}"` : ""} w:hAnsi="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/>` +
    '</w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    headingStyle(1, 32) +
    headingStyle(2, 28) +
    headingStyle(3, 26) +
    '</w:styles>';
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `${xmlDecl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>',
  );
  zip.file(
    "_rels/.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>',
  );
  zip.file("word/styles.xml", stylesXml);
  const sectPr =
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>' +
    '</w:sectPr>';
  zip.file("word/document.xml", `${xmlDecl}<w:document ${docNs}><w:body><w:p/>${sectPr}</w:body></w:document>`);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

async function createBlankPptx(): Promise<Uint8Array> {
  const xmlDecl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  const nsA = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const nsR = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const nsP = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const emptySpTree =
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>';
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `${xmlDecl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
      '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
      '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
      '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '</Types>',
  );
  zip.file(
    "_rels/.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "ppt/presentation.xml",
    `${xmlDecl}<p:presentation xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}">` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      '<p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>' +
      '<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "ppt/slides/slide1.xml",
    `${xmlDecl}<p:sld xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}"><p:cSld>${emptySpTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
  );
  zip.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    `${xmlDecl}<p:sldLayout xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}" type="blank"><p:cSld name="Blank">${emptySpTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  );
  zip.file(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "ppt/slideMasters/slideMaster1.xml",
    `${xmlDecl}<p:sldMaster xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}"><p:cSld>${emptySpTree}</p:cSld>` +
      '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
      '<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>',
  );
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "ppt/theme/theme1.xml",
    `${xmlDecl}<a:theme xmlns:a="${nsA}" name="Office"><a:themeElements><a:clrScheme name="Office">` +
      '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
      '<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>' +
      '<a:accent1><a:srgbClr val="C43E1C"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2>' +
      '<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>' +
      '<a:accent5><a:srgbClr val="4472C4"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6>' +
      '<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>' +
      '<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont>' +
      '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
      '</a:themeElements></a:theme>',
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

const originalRangeRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
function mockDocxGeometry() {
    // jsdom has no layout engine: supply DOM geometry, not a fake pagination result.
    Object.defineProperty(Range.prototype, "getClientRects", {configurable:true,writable:true,value:function(this: Range) {
      const parent=this.startContainer instanceof Element?this.startContainer:this.startContainer.parentElement;
      const idx=Number(parent?.closest("[data-idx]")?.getAttribute("data-idx")??0);
      return [{x:0,y:idx*24,top:idx*24,left:0,right:600,bottom:idx*24+20,width:600,height:20}] as unknown as DOMRectList;
    }});
    // jsdom has no layout engine: supply block geometry while exercising the production planner.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      const idx=Number(this.getAttribute("data-idx") ?? 0);
      const top=idx*24;
      return {x:0,y:top,top,left:0,right:600,bottom:top+24,width:600,height:24,toJSON:()=>({})} as DOMRect;
    });
 }
afterEach(() => {
  if (originalRangeRects) Object.defineProperty(Range.prototype,"getClientRects",originalRangeRects);
  else Reflect.deleteProperty(Range.prototype,"getClientRects");
});
afterEach(cleanup);

// covers: BR-PRV-DATA-001, BR-PRV-DATA-002
describe("PrvToolbar · 预览模式工具栏自适应（PRV-VIEW）", () => {
  const base = {
    zoom: 1,
    onZoomChange: vi.fn(),
    onEnterEdit: vi.fn(),
  };

  it("所有预览统一只读眼睛图标徽标与悬浮提示；不提供关闭按钮", () => {
    for (const [mode, path] of [
      ["docx", "note.docx"],
      ["pdf", "note.pdf"],
      ["table", "data.xlsx"],
      ["pptx", "slides.pptx"],
      ["image", "photo.png"],
      ["video", "clip.mp4"],
      ["audio", "song.mp3"],
    ] as const) {
      const { unmount } = render(<PrvToolbar mode={mode} path={path} {...base} />);
      const badge = screen.getByTitle("只读预览，绝不改写源文件");
      expect(badge.className).toContain("prv-readonly-badge");
      expect(badge.getAttribute("aria-label")).toBe("只读预览");
      expect(badge.querySelector("svg")).toBeTruthy();
      expect(badge.textContent?.trim()).toBe("");
      expect(screen.queryByText("关闭")).toBeNull();
      unmount();
    }
  });

  it("canCreateDraft 对原生 docx / pptx / xlsx 为真，*.draft.* 与旧版二进制/CSV 不创建草稿", () => {
    expect(canCreateDraft("docs/report.docx")).toBe(true);
    expect(canCreateDraft("docs/REPORT.DOCX")).toBe(true);
    expect(canCreateDraft("docs/report.draft.docx")).toBe(false);
    expect(canCreateDraft("docs/report.doc")).toBe(false);
    expect(canCreateDraft("docs/slides.pptx")).toBe(true);
    expect(canCreateDraft("docs/SLIDES.PPTX")).toBe(true);
    expect(canCreateDraft("docs/slides.draft.pptx")).toBe(false);
    expect(canCreateDraft("docs/slides.ppt")).toBe(false);
    expect(canCreateDraft("docs/budget.xlsx")).toBe(true);
    expect(canCreateDraft("docs/BUDGET.XLSX")).toBe(true);
    expect(canCreateDraft("docs/budget.draft.xlsx")).toBe(false);
    expect(canCreateDraft("docs/budget.xls")).toBe(false);
    expect(canCreateDraft("docs/table.csv")).toBe(false);
  });

  it("draftPathForNativeDocx / draftPathForNativePreview 计算同目录草稿路径", () => {
    expect(draftPathForNativeDocx("docs/report.docx")).toBe("docs/report.draft.docx");
    expect(draftPathForNativeDocx("report.DOCX")).toBe("report.draft.docx");
    expect(draftPathForNativePreview("docs/slides.pptx")).toBe("docs/slides.draft.pptx");
    expect(draftPathForNativePreview("slides.PPTX")).toBe("slides.draft.pptx");
    expect(draftPathForNativePreview("docs/budget.xlsx")).toBe("docs/budget.draft.xlsx");
    expect(draftPathForNativePreview("budget.XLSX")).toBe("budget.draft.xlsx");
  });

  it("已有草稿时编辑按钮 title 为打开编辑草稿并使用图标", () => {
    render(<PrvToolbar mode="docx" path="note.docx" hasDraft {...base} />);
    const button = screen.getByTitle("打开编辑草稿");
    expect(button.querySelector("svg")).toBeTruthy();
    expect(button.textContent?.trim()).toBe("");
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
  });

  it("原生 docx：保留过渡期创建/打开编辑草稿入口，并支持缩放", () => {
    render(<PrvToolbar mode="docx" path="note.docx" {...base} />);
    expect(screen.getByTitle("创建编辑草稿").querySelector("svg")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
  });

  it("PDF/CSV 无编辑草稿入口；原生 PPTX / XLSX 提供 BPptx / BXlsx 编辑草稿入口并支持缩放", () => {
    const pdf = render(<PrvToolbar mode="pdf" path="note.pdf" {...base} />);
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
    expect(screen.queryByTitle("缩小")).toBeNull();
    pdf.unmount();

    const csv = render(<PrvToolbar mode="table" path="data.csv" {...base} />);
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    csv.unmount();

    const xlsx = render(<PrvToolbar mode="table" path="data.xlsx" {...base} />);
    expect(screen.getByTitle("创建编辑草稿").querySelector("svg")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    xlsx.unmount();

    const pptxNew = render(<PrvToolbar mode="pptx" path="slides.pptx" {...base} />);
    expect(screen.getByTitle("创建编辑草稿").querySelector("svg")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    pptxNew.unmount();

    render(<PrvToolbar mode="pptx" path="slides.pptx" hasDraft {...base} />);
    expect(screen.getByTitle("打开编辑草稿").querySelector("svg")).toBeTruthy();
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
  });

  it("image：仅只读徽标与缩放，无编辑草稿/导出/打印", () => {
    render(<PrvToolbar mode="image" path="photo.png" {...base} />);
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
  });

  it("video/audio：只有只读徽标；不提供缩放、编辑、导出、打印、关闭", () => {
    const video = render(<PrvToolbar mode="video" path="clip.mp4" {...base} />);
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
    video.unmount();
    render(<PrvToolbar mode="audio" path="song.mp3" {...base} />);
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
  });

  it("缩放按钮步进并钳制（复用 zoom.ts 语义，纯视图态）", () => {
    render(<PrvToolbar mode="image" path="photo.png" {...base} />);
    fireEvent.click(screen.getByTitle("放大"));
    expect(base.onZoomChange).toHaveBeenCalledWith(1.1);
    fireEvent.click(screen.getByTitle("缩小"));
    expect(base.onZoomChange).toHaveBeenCalledWith(0.9);
  });

  it("本地打开：传 onOpenExternal 时显示按钮并回调", () => {
    const onOpenExternal = vi.fn();
    render(<PrvToolbar mode="pdf" path="note.pdf" {...base} onOpenExternal={onOpenExternal} />);
    expect(screen.getByTitle("在本地应用中打开")).toBeTruthy();
    fireEvent.click(screen.getByTitle("在本地应用中打开"));
    expect(onOpenExternal).toHaveBeenCalledOnce();
  });

  it("三段式工具栏：展示格式徽标/文件名、支持缩放预设菜单、hideZoom、打印/格式转换与刷新/旋转回调", () => {
    const onZoomChange = vi.fn();
    const onFitView = vi.fn();
    const onRotate = vi.fn();
    const onReload = vi.fn();
    const onPrint = vi.fn();
    const onExport = vi.fn();

    expect(formatPreviewBadge("docx", "docs/report.docx")).toBe("DOCX");
    expect(formatPreviewBadge("table", "data/budget.xlsx")).toBe("XLSX");
    expect(getPreviewToolbarCapabilities("image", "img/a.png")).toEqual({
      canZoom: true,
      canRotate: true,
      canPrint: true,
      exportFormats: [],
      canCreateDraft: false,
      fitLabel: "适应窗口",
    });
    expect(getPreviewToolbarCapabilities("pdf", "docs/a.pdf")).toEqual({
      canZoom: false,
      canRotate: false,
      canPrint: true,
      exportFormats: [],
      canCreateDraft: false,
      fitLabel: null,
    });
    expect(getPreviewToolbarCapabilities("docx", "docs/a.docx")).toEqual({
      canZoom: true,
      canRotate: false,
      canPrint: true,
      exportFormats: ["html", "md", "txt", "epub"],
      canCreateDraft: true,
      fitLabel: "适应页宽",
    });
    expect(getPreviewToolbarCapabilities("video", "media/a.mp4").canPrint).toBe(false);
    // 批次 2：TIFF 转码预览沿用图片视图态（缩放/旋转/打印/适配窗口），无导出与草稿。
    expect(getPreviewToolbarCapabilities("tiff", "scan/a.tif")).toEqual({
      canZoom: true,
      canRotate: true,
      canPrint: true,
      exportFormats: [],
      canCreateDraft: false,
      fitLabel: "适应窗口",
    });
    expect(formatPreviewBadge("tiff", "scan/a.TIFF")).toBe("TIFF");

    const { container, unmount } = render(
      <PrvToolbar
        mode="docx"
        path="docs/annual_report.docx"
        zoom={1}
        onZoomChange={onZoomChange}
        onFitView={onFitView}
        onReload={onReload}
        onPrint={onPrint}
        onExport={onExport}
        onEnterEdit={base.onEnterEdit}
      />,
    );
    expect(screen.getByTestId("prv-format-badge").textContent).toBe("DOCX");
    expect(screen.getByTitle("docs/annual_report.docx").textContent).toBe("annual_report.docx");
    expect(screen.queryByTestId("prv-toolbar-page")).toBeNull();

    fireEvent.click(screen.getByText("150%"));
    expect(onZoomChange).toHaveBeenCalledWith(1.5);
    fireEvent.click(screen.getByTitle("适应页宽"));
    expect(onFitView).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTitle("重新加载预览"));
    expect(onReload).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTitle("打印"));
    expect(onPrint).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Markdown"));
    expect(onExport).toHaveBeenCalledWith("md");
    expect(container.querySelectorAll("input, textarea, [contenteditable='true']").length).toBe(0);
    unmount();

    const hiddenZoom = render(
      <PrvToolbar
        mode="docx"
        path="docs/annual_report.docx"
        zoom={1}
        hideZoom
        onZoomChange={onZoomChange}
        onEnterEdit={base.onEnterEdit}
      />,
    );
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("放大")).toBeNull();
    hiddenZoom.unmount();

    render(
      <PrvToolbar
        mode="image"
        path="images/diagram.png"
        zoom={1}
        onZoomChange={onZoomChange}
        onRotate={onRotate}
        onPrint={onPrint}
        onEnterEdit={base.onEnterEdit}
      />,
    );
    fireEvent.click(screen.getByTitle("向左旋转 90°"));
    expect(onRotate).toHaveBeenCalledWith(-90);
    fireEvent.click(screen.getByTitle("向右旋转 90°"));
    expect(onRotate).toHaveBeenCalledWith(90);
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.queryByTitle("格式转换（输出到当前工作区）")).toBeNull();
  });
});

// covers: BR-PRV-DATA-001, BR-PRV-DATA-002
describe("PptxPreview · 前端原生只读预览（无侧边栏平铺滚动模式）", () => {
  async function buildMultiSlideTestPptx(): Promise<Uint8Array> {
    const base = await createBlankPptx();
    const zip = await JSZip.loadAsync(base);

    const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";

    const slide1Xml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
      `<p:cSld><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="914400" y="685800"/><a:ext cx="8229600" cy="1371600"/></a:xfrm>` +
      `<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr>` +
      `<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>` +
      `<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2800" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr>` +
      `<a:t>季度经营汇报封面</a:t></a:r></a:p></p:txBody></p:sp>` +
      `</p:spTree></p:cSld></p:sld>`;

    const slide2Xml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
      `<p:cSld><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="30" name="FlippedGroup"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr><a:xfrm flipH="1"><a:off x="914400" y="914400"/><a:ext cx="9144000" cy="3657600"/><a:chOff x="0" y="0"/><a:chExt cx="9144000" cy="3657600"/></a:xfrm></p:grpSpPr>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body 2"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="1828800"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
      `<p:txBody><a:bodyPr/><a:lstStyle/>` +
      `<a:p><a:pPr algn="dist"><a:buChar char="•"/></a:pPr><a:r><a:rPr sz="2000"><a:latin typeface="华文新魏"/><a:ea typeface="华文新魏"/></a:rPr><a:t>核心指标达成率 108%</a:t></a:r></a:p>` +
      `<a:p><a:r><a:rPr sz="1600"><a:latin typeface="思源黑体 CN Light"/><a:ea typeface="思源黑体 CN Light"/></a:rPr><a:t>轻字重副标题说明</a:t></a:r></a:p>` +
      `</p:txBody></p:sp></p:grpSp>` +
      `</p:spTree></p:cSld></p:sld>`;

    zip.file("ppt/slides/slide1.xml", slide1Xml);
    zip.file("ppt/slides/slide2.xml", slide2Xml);
    zip.file(
      "ppt/slides/_rels/slide2.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
        `</Relationships>`,
    );

    const presXml = await zip.file("ppt/presentation.xml")!.async("string");
    zip.file(
      "ppt/presentation.xml",
      presXml.replace(
        `<p:sldId id="256" r:id="rId2"/>`,
        `<p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/>`,
      ),
    );
    const presRels = await zip.file("ppt/_rels/presentation.xml.rels")!.async("string");
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      presRels.replace(
        `</Relationships>`,
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>`,
      ),
    );

    return zip.generateAsync({ type: "uint8array" });
  }

  it("多页业务 PPTX 前端解析与无侧边栏平铺滚动浏览、零编辑入口", async () => {
    expect(isPptxFile("deck/report.pptx")).toBe(true);
    expect(isPptxFile("deck/REPORT.PPTX")).toBe(true);
    expect(isPptxFile("deck/doc.docx")).toBe(false);
    expect(isPptxFile("deck/sheet.xlsx")).toBe(false);

    const bytes = await buildMultiSlideTestPptx();
    const parsed = await openPptxForPreview(bytes);
    expect(parsed.deck.slides.length).toBe(2);

    const statusSpy = vi.fn();
    const { container } = render(
      <PptxPreview
        path="business_report.pptx"
        zoom={1}
        customBytesLoader={async () => bytes}
        onStatusChange={statusSpy}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("pptx-preview")).toBeTruthy();
    });
    expect(statusSpy).toHaveBeenCalledWith("ready");

    // 验证左侧缩略图导航栏已彻底移除（无侧边栏）
    expect(container.querySelector(".pptxpreview-sidebar")).toBeNull();

    // 验证多张幻灯片卡片自上而下平铺呈现，正文均在视口文档中呈现
    const slideWrappers = container.querySelectorAll(".pptxpreview-slide-wrapper");
    expect(slideWrappers.length).toBe(2);
    expect(screen.getByRole("status").textContent).toContain("第 1 / 2 页");
    expect(screen.getAllByText("季度经营汇报封面").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("核心指标达成率 108%").length).toBeGreaterThanOrEqual(1);

    // 点击「下一页 ›」切换到第 2 页
    const nextBtn = screen.getByTitle("下一张幻灯片");
    fireEvent.click(nextBtn);
    expect(screen.getByRole("status").textContent).toContain("第 2 / 2 页");
    const metricSpans = screen.getAllByText("核心指标达成率 108%");
    expect(metricSpans.length).toBeGreaterThanOrEqual(1);
    // 验证华文新魏映射到了衬线/楷体候选链（含 Kaiti SC / Songti SC）而非仅无衬线黑体
    expect((metricSpans[0] as HTMLElement).style.fontFamily).toContain("Kaiti SC");
    // 验证思源黑体 CN Light 识别出了 300 轻字重
    const lightSpans = screen.getAllByText("轻字重副标题说明");
    expect((lightSpans[0] as HTMLElement).style.fontWeight).toBe("300");
    // 验证水平翻转组合 (flipH="1") 不会在组容器上施加 scaleX(-1) 镜像文字
    const groupNodes = container.querySelectorAll(".pptx-el-group");
    expect(groupNodes.length).toBeGreaterThan(0);
    for (const grp of Array.from(groupNodes)) {
      expect((grp as HTMLElement).style.transform || "").not.toContain("scaleX(-1)");
    }

    // 键盘 ArrowUp 切回第 1 页
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(screen.getByRole("status").textContent).toContain("第 1 / 2 页");

    // 只读硬边界：无任何可编辑控件（input / textarea / contenteditable）
    expect(container.querySelectorAll("input, textarea, [contenteditable='true']").length).toBe(0);
  });

  it("空白 PPTX / DOCX 模板解析正常，损坏或非法的 PPTX / DOCX 数据源呈现明确失败态（BR-PRV-DATA-002）", async () => {
    const blankBytes = await createBlankPptx();
    const { unmount } = render(
      <PptxPreview
        path="blank.pptx"
        customBytesLoader={async () => blankBytes}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("第 1 / 1 页");
    });
    unmount();

    const statusSpy = vi.fn();
    const corruptPptx = render(
      <PptxPreview
        path="corrupt.pptx"
        customBytesLoader={async () => new Uint8Array([1, 2, 3, 4])}
        onStatusChange={statusSpy}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText(/预览失败：/)).toBeTruthy();
    });
    expect(statusSpy).toHaveBeenCalledWith("error", expect.any(String));
    corruptPptx.unmount();

    // 验证原生 DOCX 与 BDocx 的路由判定：仅非草稿原生 .docx 走 PRV 只读预览
    expect(isDocxPreviewFile("docs/report.docx")).toBe(true);
    expect(isDocxPreviewFile("docs/REPORT.DOCX")).toBe(true);
    expect(isDocxPreviewFile("docs/report.draft.docx")).toBe(false);
    expect(isDocxPreviewFile("docs/slides.pptx")).toBe(false);

    // 验证 DOCX 中文字体族与字重后缀解析
    const xinweiStack = resolveDocxFontStack("华文新魏");
    expect(xinweiStack.fontFamily).toContain("Kaiti SC");
    const lightStack = resolveDocxFontStack("思源黑体 CN Light");
    expect(lightStack.fontWeight).toBe(300);

    // 构造多块带显式分页、标题、列表与表格的原生 DOCX 验证 A4 纸张与 4 段分页缝
    const blankDocx = await buildBlankDocx({
      eastAsiaFont: "SimSun",
    });
    const docxZip = await JSZip.loadAsync(blankDocx);
    const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const NS_M = "http://schemas.openxmlformats.org/officeDocument/2006/math";
    const docXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="${NS_W}" xmlns:m="${NS_M}"><w:body>` +
      `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>一、项目背景与核心目标</w:t></w:r></w:p>` +
      `<w:p><w:r><w:rPr><w:rFonts w:ascii="华文新魏" w:eastAsia="华文新魏"/></w:rPr><w:t>正常原生 DOCX 点击直接进入只读预览模式，不调用 LibreOffice。</w:t></w:r></w:p>` +
      `<w:p><m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara></w:p>` +
      `<w:tbl>` +
      `<w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>` +
      `<w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>` +
      `<w:tr><w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>模块名称</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>验收结论</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr><w:tc><w:p><w:r><w:t>PRV 原生预览</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>零 LibreOffice 进程</w:t></w:r></w:p></w:tc></w:tr>` +
      `</w:tbl>` +
      `<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>二、第二页分页缝与页码验证</w:t></w:r></w:p>` +
      `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>` +
      `</w:body></w:document>`;
    docxZip.file("word/document.xml", docXml);
    const richDocxBytes = await docxZip.generateAsync({ type: "uint8array" });

    const parsedDocx = await parseDocxBytesForPreview(richDocxBytes);
    expect(parsedDocx.visibleBlocks.length).toBe(5);

    mockDocxGeometry();
    const docxStatusSpy = vi.fn();
    const docxView = render(
      <DocxPreview
        path="annual_report.docx"
        zoom={1}
        customBytesLoader={async () => richDocxBytes}
        onStatusChange={docxStatusSpy}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("docx-preview")).toBeTruthy();
    });
    expect(docxStatusSpy).toHaveBeenCalledWith("ready");

    const paperSheet = screen.getByTestId("docx-paper-sheet");
    expect(paperSheet.textContent).toContain("一、项目背景与核心目标");
    expect(paperSheet.textContent).toContain("正常原生 DOCX 点击直接进入只读预览模式，不调用 LibreOffice。");
    expect(paperSheet.textContent).toContain("PRV 原生预览");
    expect(paperSheet.textContent).toContain("二、第二页分页缝与页码验证");
    // 验证 OMML 公式通过 KaTeX 渲染出结构化公式节点（非纯空格平铺）
    expect(paperSheet.querySelector(".docx-formula-katex .katex")).toBeTruthy();
    // 验证正文在可见纸张流中仅渲染一次（不重复挂载整篇文档）
    expect(paperSheet.textContent?.split("一、项目背景与核心目标").length).toBe(2);
    // 验证显式分页产生了 4 段式分页缝与 2 页指示
    expect(screen.getAllByTestId("docx-page-seam").length).toBe(1);
    expect(screen.getByTestId("docx-bottom-bar").textContent).toContain("第 1 / 2 页");
    // 只读硬边界：无任何可编辑控件
    expect(docxView.container.querySelectorAll("input, textarea, [contenteditable='true']").length).toBe(0);
    docxView.unmount();

    const corruptDocxStatusSpy = vi.fn();
    render(
      <DocxPreview
        path="corrupt.docx"
        customBytesLoader={async () => new Uint8Array([9, 8, 7, 6])}
        onStatusChange={corruptDocxStatusSpy}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText(/预览失败：/)).toBeTruthy();
    });
    expect(corruptDocxStatusSpy).toHaveBeenCalledWith("error", expect.any(String));
  });
});

// covers: BR-PRV-DATA-001
// covers: BR-PRV-DATA-002
describe("PrvPanel · 图片、音视频与文档预览分流（PRV-VIEW）", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("图片格式（png/jpg/webp/svg等）走 mediaSrc 授权并挂载 img.prv-image，支持视图旋转、适应窗口与快捷键缩放", async () => {
    const mediaSpy = vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/photo.png");
    const previewSpy = vi.spyOn(prvService, "previewDoc");

    const { container } = render(<PrvPanel path="images/photo.png" />);
    const img = await waitFor(() => {
      const el = container.querySelector("img.prv-image") as HTMLImageElement;
      expect(el).toBeTruthy();
      expect(el.getAttribute("src")).toBe("asset://localhost/ws/photo.png");
      return el;
    });
    expect(mediaSpy).toHaveBeenCalledWith("images/photo.png");
    expect(previewSpy).not.toHaveBeenCalled();

    // 视图旋转 90°（纯 CSS 视图态，不改原图）
    fireEvent.click(screen.getByTitle("向右旋转 90°"));
    expect(img.getAttribute("data-rotation")).toBe("90");
    expect(img.style.transform).toContain("rotate(90deg)");

    // 适应窗口切换
    expect(img.className).toContain("is-fit");
    fireEvent.click(screen.getByTitle("适应窗口"));
    expect(img.className).toContain("is-actual");

    // 键盘 Cmd/Ctrl + = 放大与 Cmd/Ctrl + 0 重置
    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    expect(screen.getByTitle("缩放比例（当前 110%）")).toBeTruthy();
    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    expect(screen.getByTitle("缩放比例（当前 100%）")).toBeTruthy();

    // 重新加载预览再次调用 mediaSrc
    fireEvent.click(screen.getByTitle("重新加载预览"));
    await waitFor(() => {
      expect(mediaSpy).toHaveBeenCalledTimes(2);
    });

    // PRV-IC-06：预览区右键按图片能力展示缩放/旋转，不出现导出或草稿入口。
    const body = container.querySelector(".prv-body") as HTMLElement;
    fireEvent.contextMenu(body, { clientX: 12, clientY: 12 });
    expect(screen.getByRole("menuitem", { name: "放大" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "缩小" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "适应窗口" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "向左旋转 90°" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "向右旋转 90°" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "导出" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "创建编辑草稿" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "放映幻灯片" })).toBeNull();
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "向右旋转 90°" }));
    await waitFor(() => {
      expect((container.querySelector("img.prv-image") as HTMLImageElement).getAttribute("data-rotation")).toBe("180");
    });
    fireEvent.contextMenu(body, { clientX: 12, clientY: 12 });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "放大" }));
    await waitFor(() => {
      expect(screen.getByTitle("缩放比例（当前 110%）")).toBeTruthy();
    });
  });

  it("视频格式（mp4/mov/webm等）走 mediaSrc 授权并挂载 video.prv-media", async () => {
    const mediaSpy = vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/clip.mp4");
    const previewSpy = vi.spyOn(prvService, "previewDoc");

    const { container } = render(<PrvPanel path="media/clip.mp4" />);
    await waitFor(() => {
      const video = container.querySelector("video.prv-media") as HTMLVideoElement;
      expect(video).toBeTruthy();
      expect(video.getAttribute("src")).toBe("asset://localhost/ws/clip.mp4");
    });
    expect(mediaSpy).toHaveBeenCalledWith("media/clip.mp4");
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it("音频格式（mp3/wav/flac等）走 mediaSrc 授权并挂载 audio.prv-audio", async () => {
    const mediaSpy = vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/song.mp3");
    const previewSpy = vi.spyOn(prvService, "previewDoc");

    const { container } = render(<PrvPanel path="audio/song.mp3" />);
    await waitFor(() => {
      const audio = container.querySelector("audio.prv-audio") as HTMLAudioElement;
      expect(audio).toBeTruthy();
      expect(audio.getAttribute("src")).toBe("asset://localhost/ws/song.mp3");
    });
    expect(mediaSpy).toHaveBeenCalledWith("audio/song.mp3");
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it("PDF 格式走 previewDoc 预览入口并挂载 iframe.prv-frame，打印统一走 printCurrentWindow", async () => {
    const previewSpy = vi.spyOn(prvService, "previewDoc").mockResolvedValue("asset://localhost/ws/doc.pdf");
    const mediaSpy = vi.spyOn(prvService, "mediaSrc");

    const { container } = render(<PrvPanel path="docs/doc.pdf" />);
    await waitFor(() => {
      const iframe = container.querySelector("iframe.prv-frame") as HTMLIFrameElement;
      expect(iframe).toBeTruthy();
      expect(iframe.getAttribute("src")).toBe("asset://localhost/ws/doc.pdf");
    });
    expect(previewSpy).toHaveBeenCalledWith("docs/doc.pdf");
    expect(mediaSpy).not.toHaveBeenCalled();

    // PRV-IC-06：PDF 不支持缩放/旋转/格式导出，右键仅保留打印、重载与本地打开。
    const pdfBody = container.querySelector(".prv-body") as HTMLElement;
    fireEvent.contextMenu(pdfBody, { clientX: 12, clientY: 12 });
    expect(screen.getByRole("menuitem", { name: "打印" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "重新加载预览" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "放大" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "适应窗口" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "向左旋转 90°" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "导出" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "创建编辑草稿" })).toBeNull();
    const openExternalSpy = vi.spyOn(prvService, "openExternal").mockResolvedValue();
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "在本地应用中打开" }));
    await waitFor(() => {
      expect(openExternalSpy).toHaveBeenCalledWith("docs/doc.pdf");
    });

    // ED-CORE-1：docx / table / image / pdf 四模式打印都必须走统一 printCurrentWindow（prv.print），
    // 不得再直调 WKWebView 下无响应的 window.print()。
    const printSpy = vi.spyOn(prvService, "printCurrentWindow").mockResolvedValue();
    const windowPrint = vi.spyOn(window, "print").mockImplementation(() => {});
    const clickPrint = () => fireEvent.click(screen.getByTitle("打印"));

    clickPrint();
    expect(printSpy).toHaveBeenCalledTimes(1);
    cleanup();

    mediaSpy.mockResolvedValue("asset://localhost/ws/print.png");
    render(<PrvPanel path="images/print.png" />);
    clickPrint();
    expect(printSpy).toHaveBeenCalledTimes(2);
    cleanup();

    const bigCsv = Array.from({ length: 6000 }, (_, r) =>
      Array.from({ length: 10 }, (_, c) => `r${r}c${c}`).join(","),
    ).join("\n");
    vi.spyOn(wsService, "readDoc").mockResolvedValue({ content: bigCsv, baseline: 1 } as never);
    const table = render(<PrvPanel path="data/print.csv" />);
    await waitFor(() => {
      expect(table.container.querySelector(".tablepreview-table")).toBeTruthy();
    });
    const mountedCells = table.container.querySelectorAll(".tablepreview-table td, .tablepreview-table th").length;
    expect(mountedCells).toBeLessThanOrEqual(5000);
    expect(table.container.querySelector('[data-testid="tablepreview-window-hint"]')).toBeTruthy();
    clickPrint();
    expect(printSpy).toHaveBeenCalledTimes(3);
    cleanup();

    vi.spyOn(docxEngineBridge, "loadDocxForPreview").mockReturnValue(new Promise(() => {}));
    render(<PrvPanel path="docs/print.docx" />);
    clickPrint();
    expect(printSpy).toHaveBeenCalledTimes(4);
    expect(windowPrint).not.toHaveBeenCalled();
    cleanup();
  });

  it("旧版二进制 .doc / .ppt 格式直接进入不支持提示态，不发起加载", async () => {
    const previewSpy = vi.spyOn(prvService, "previewDoc");
    const mediaSpy = vi.spyOn(prvService, "mediaSrc");

    const { container } = render(<PrvPanel path="legacy.doc" />);
    expect(container.textContent).toContain("不支持内置预览旧版二进制格式（.doc）");
    expect(previewSpy).not.toHaveBeenCalled();
    expect(mediaSpy).not.toHaveBeenCalled();
  });
});

// covers: BR-PRV-DATA-001
// covers: BR-PRV-DATA-002
describe("docxEngineBridge · 大文件限制与预览 LRU 缓存边界", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    invalidateDocxPreviewCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    invalidateDocxPreviewCache();
  });

  it("体积超过 MAX_DOCX_BYTES 时在字节与响应头两处显式拒绝（PRV_DOCX_TOO_LARGE）", async () => {
    const huge = new Uint8Array(MAX_DOCX_BYTES + 1);
    huge[0] = 0x50;
    huge[1] = 0x4b;
    huge[2] = 0x03;
    huge[3] = 0x04;
    await expect(parseDocxBytesForPreview(huge)).rejects.toThrow("PRV_DOCX_TOO_LARGE");

    vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/huge.docx");
    const arrayBufferSpy = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": String(MAX_DOCX_BYTES + 1024) }),
      arrayBuffer: arrayBufferSpy,
    })));
    await expect(loadDocxForPreview("huge.docx")).rejects.toThrow("PRV_DOCX_TOO_LARGE");
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it("预览缓存验证源字节后复用解析，按绝对来源隔离工作区并支持路径清理", async () => {
    vi.stubGlobal("crypto",webcrypto);
    const blankBytes = await buildBlankDocx();
    const mediaSpy = vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/note.docx");
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "last-modified": "Mon, 09 Nov 2026 00:00:00 GMT" }),
      arrayBuffer: async () => blankBytes.buffer.slice(
        blankBytes.byteOffset,
        blankBytes.byteOffset + blankBytes.byteLength,
      ),
    }));
    vi.stubGlobal("fetch", fetchSpy);

    const first = await loadDocxForPreview("note.docx");
    const second = await loadDocxForPreview("note.docx");
    expect(second).toBe(first);
    expect(mediaSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const digest=Array.from(new Uint8Array(await webcrypto.subtle.digest("SHA-256",blankBytes))).map(b=>b.toString(16).padStart(2,"0")).join("");
    expect(docxPreviewCache.getSignature("asset://localhost/ws/note.docx")).toBe(`${blankBytes.byteLength}:Mon, 09 Nov 2026 00:00:00 GMT:${digest}`);
    mediaSpy.mockResolvedValueOnce("asset://localhost/other-workspace/note.docx");
    const other=await loadDocxForPreview("note.docx");expect(other).not.toBe(first);

    // 传入新 reloadKey 时使用独立 key 触发重载
    await loadDocxForPreview("note.docx", undefined, 1);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(docxPreviewCache.get("asset://localhost/ws/note.docx#1")).toBeDefined();

    // invalidateDocxPreviewCache(path) 清理 path 及全部 path#* 变体
    invalidateDocxPreviewCache("note.docx");
    expect(docxPreviewCache.get("asset://localhost/ws/note.docx")).toBeUndefined();
    expect(docxPreviewCache.get("asset://localhost/ws/note.docx#1")).toBeUndefined();

    let baseline = 0xcbf29ce484222325n;
    for (const byte of blankBytes) baseline = BigInt.asUintN(64, (baseline ^ BigInt(byte)) * 0x100000001b3n);
    const editSource = await loadDocxForPreview("note.docx", undefined, 0, baseline.toString());
    expect(editSource.editorSourceBlocks.get(0)).toBe(0);
    await expect(loadDocxForPreview("note.docx", undefined, 0, "0")).rejects.toThrow("DOCX_PROTECTED_SOURCE_DRIFT");
  });
});

// covers: BR-PRV-DATA-001
// covers: BR-PRV-DATA-002
describe("DocxPreview / PrvPanel · 状态横幅与文档事件联动", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    invalidateDocxPreviewCache();
    edStore.reset();
    wsStore.reset();
    tabsStore.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    invalidateDocxPreviewCache();
    edStore.reset();
    wsStore.reset();
    tabsStore.reset();
  });

  // covers: BR-PRV-DATA-002, BR-ED-DATA-003
  it("不等宽分栏保留来源列宽并报告分页边界", async () => {
    const zip = await JSZip.loadAsync(await buildBlankDocx());
    zip.file("word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:r><w:t>不等宽分栏</w:t></w:r></w:p><w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/><w:cols w:num="2" w:equalWidth="0">
        <w:col w:w="3500" w:space="500"/><w:col w:w="5026"/>
      </w:cols></w:sectPr></w:body></w:document>`);
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const doc = await parseDocxBytesForPreview(bytes);
    expect(doc.metadata.sections[0].columnWidths).toEqual([3500, 5026]);
    mockDocxGeometry();
    render(<DocxPreview path="unequal-columns.docx" zoom={1} customBytesLoader={async () => bytes} />);
    await waitFor(() => expect(screen.getByText(/当前分页不支持不等宽分栏/)).toBeTruthy());
    expect(screen.queryByTestId("docx-paper-sheet")).toBeNull();
  });

  it("存在字体替代（altName）且块数超出上限时分别展示状态告知与截断横幅", async () => {
    expect(MAX_DOCX_BLOCKS).toBe(12000);
    const baseBytes = await buildBlankDocx();
    const zip = await JSZip.loadAsync(baseBytes);
    const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    zip.file(
      "word/fontTable.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<w:fonts xmlns:w="${NS_W}">` +
        `<w:font w:name="CustomSerif"><w:altName w:val="Songti SC"/></w:font>` +
        `</w:fonts>`,
    );
    const bodyParas = Array.from(
      { length: 5 },
      (_, idx) => `<w:p><w:r><w:t>预览段落 ${idx + 1}</w:t></w:r></w:p>`,
    ).join("");
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<w:document xmlns:w="${NS_W}"><w:body>${bodyParas}` +
        `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>` +
        `</w:body></w:document>`,
    );
    const largeBytes = await zip.generateAsync({ type: "uint8array" });

    mockDocxGeometry();
    const { container } = render(
      <DocxPreview
        path="capped_with_font_sub.docx"
        zoom={1}
        maxBlocks={3}
        customBytesLoader={async () => largeBytes}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector(".docx-preview-banner")).toBeTruthy();
      expect(container.querySelector(".docx-preview-substitutions")).toBeTruthy();
    });
    expect(container.querySelector(".docx-preview-banner")!.textContent).toContain(
      "共 5 块",
    );
    expect(container.querySelector(".docx-preview-banner")!.textContent).toContain(
      "仅展示前 3 块",
    );
    const fontSubMenu = container.querySelector(".docx-preview-substitutions") as HTMLDetailsElement;
    expect(fontSubMenu).toBeTruthy();
    expect(fontSubMenu.querySelector(".docx-font-sub-trigger")!.textContent).toContain("Aa");
    expect(fontSubMenu.querySelector(".docx-font-sub-trigger")!.textContent).toContain("1");
    expect(fontSubMenu.textContent).toContain("customserif → Songti SC");
    await waitFor(() => expect(screen.getByTestId("docx-paper-sheet").textContent).toContain("预览段落 3"));
    const sheetText = screen.getByTestId("docx-paper-sheet").textContent ?? "";
    expect(sheetText).toContain("预览段落 1");
    expect(sheetText).toContain("预览段落 3");
    expect(sheetText).not.toContain("预览段落 4");
  });

  it("PrvPanel(docx) 收到 binder:doc-saved 时清缓存并递增 reloadKey 重载；enterEdit 按已有草稿/会话状态去重触发", async () => {
    const blankBytes = await buildBlankDocx();
    vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/note.docx");
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "last-modified": "v1" }),
      arrayBuffer: async () => blankBytes.buffer.slice(
        blankBytes.byteOffset,
        blankBytes.byteOffset + blankBytes.byteLength,
      ),
    })));
    const invalidateSpy = vi.spyOn(docxEngineBridge, "invalidateDocxPreviewCache");
    const loadSpy = vi.spyOn(docxEngineBridge, "loadDocxForPreview");

    const { container } = render(<PrvPanel path="note.docx" />);
    await waitFor(() => {
      expect(screen.getByTestId("docx-preview")).toBeTruthy();
    });
    expect(loadSpy).toHaveBeenCalledWith("note.docx", expect.any(Object), 0);

    // PRV-IC-06：DOCX 右键提供草稿/重载/导出/打印/本地打开；导出走真实 exportDoc。
    const docxBody = container.querySelector(".prv-body") as HTMLElement;
    fireEvent.contextMenu(docxBody, { clientX: 12, clientY: 12 });
    expect(screen.getByRole("menuitem", { name: "创建编辑草稿" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "重新加载预览" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "导出" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "打印" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "在本地应用中打开" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "向左旋转 90°" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "放映幻灯片" })).toBeNull();

    const openExternalSpy = vi.spyOn(prvService, "openExternal").mockResolvedValue();
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "在本地应用中打开" }));
    await waitFor(() => {
      expect(openExternalSpy).toHaveBeenCalledWith("note.docx");
    });

    fireEvent.contextMenu(docxBody, { clientX: 12, clientY: 12 });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "导出" }));
    const exportSpy = vi.spyOn(prvService, "exportDoc").mockResolvedValue("note.export.md");
    vi.spyOn(wsService, "loadDocs").mockResolvedValue();
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "Markdown" }));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith("note.docx", "md");
    });

    // 文本选区存在时提供复制项，并写入选中的可读文本。
    const previewRoot = screen.getByTestId("docx-preview");
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(previewRoot);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.contextMenu(docxBody, { clientX: 12, clientY: 12 });
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "复制所选内容" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    if (clipboardDescriptor) {
      Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    } else {
      // @ts-expect-error 测试清理：jsdom 默认无 clipboard 属性。
      delete navigator.clipboard;
    }
    selection?.removeAllRanges();

    // 保存完成事件触发缓存清理并重新加载新版本
    act(() => {
      window.dispatchEvent(new CustomEvent("binder:doc-saved", { detail: { path: "note.docx" } }));
    });
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith("note.docx");
      expect(loadSpy).toHaveBeenCalledWith("note.docx", expect.any(Object), 1);
    });

    // enterEdit 场景一：已存在 draft + wsStore 已列出 + edStore 已有 session → 工具栏显示「打开编辑草稿」，直接切 tab
    act(() => {
      wsStore._projectDocs([
        { relPath: "note.docx", docType: "docx", isDir: false, isBDocx: false },
        { relPath: "note.draft.docx", docType: "docx", isDir: false, isBDocx: true },
      ]);
      edStore.loadDoc("note.draft.docx", "<p>已编辑草稿</p>", "5", null, "html", "html");
    });
    const createDraftSpy = vi.spyOn(docService, "createDocxDraft").mockResolvedValueOnce({
      relPath: "note.draft.docx",
      alreadyExisted: true,
    });
    const loadDocsSpy = vi.spyOn(wsService, "loadDocs").mockResolvedValue(undefined);
    const openDocSpy = vi.spyOn(edService, "openDocument").mockResolvedValue(undefined);

    fireEvent.contextMenu(docxBody, { clientX: 12, clientY: 12 });
    expect(screen.getByRole("menuitem", { name: "打开编辑草稿" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "创建编辑草稿" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu", { name: "预览操作" }), { key: "Escape" });

    fireEvent.click(screen.getByTitle("打开编辑草稿"));
    await waitFor(() => {
      expect(createDraftSpy).toHaveBeenCalledWith("note.docx");
      expect(tabsStore.getSnapshot().tabs.some((t) => t.kind === "doc" && t.path === "note.draft.docx")).toBe(true);
    });
    expect(loadDocsSpy).not.toHaveBeenCalled();
    expect(openDocSpy).not.toHaveBeenCalled();

    // enterEdit 场景二：尚无 draft → 工具栏显示「创建编辑草稿」，创建后刷新文件树并打开 DOC 编辑会话
    act(() => {
      wsStore._projectDocs([
        { relPath: "note.docx", docType: "docx", isDir: false, isBDocx: false },
      ]);
      edStore.reset();
      tabsStore.reset();
    });
    createDraftSpy.mockResolvedValueOnce({
      relPath: "note.draft.docx",
      alreadyExisted: false,
    });
    fireEvent.click(screen.getByTitle("创建编辑草稿"));
    await waitFor(() => {
      expect(loadDocsSpy).toHaveBeenCalledTimes(1);
      expect(openDocSpy).toHaveBeenCalledWith("note.draft.docx");
    });
  });

  // covers: BR-PRV-DATA-001
  it("parseDocxBytesForPreview 识别 OLE2 加密 DOCX 并返回明确错误码", async () => {
    const ole2Header = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    await expect(parseDocxBytesForPreview(ole2Header)).rejects.toThrow(
      /PRV_DOCX_ENCRYPTED_OR_LEGACY/,
    );
  });

  // covers: BR-PRV-DATA-001, BR-PRV-DATA-002
  it("Wave 3b: parseDocxOffThread 支持无 Worker 回退、Worker 离线程成功及 Worker 崩溃自动恢复", async () => {
    const {
      _setDocxParseWorkerFactoryForTest,
      parseDocxOffThread,
      parseDocxStats,
    } = await import("./docxParseOffThread");
    const { parseDocx, summarizeDocxModel } = await import("../../docxEngine/index");
    const blankBytes = await buildBlankDocx();

    try {
      // 1. 无 Worker 环境透明回退主线程
      _setDocxParseWorkerFactoryForTest(() => null);
      const inlineBefore = parseDocxStats.inline;
      const inlineParsed = await parseDocxOffThread(blankBytes);
      expect(inlineParsed.blocks.length).toBeGreaterThanOrEqual(1);
      expect(parseDocxStats.inline).toBe(inlineBefore + 1);

      // 2. Worker 成功路径：验证 Transferable 传输并累加 worker 计数
      let transferredCount = 0;
      _setDocxParseWorkerFactoryForTest(() => {
        const mockWorker: import("./docxParseOffThread").DocxParseWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(msg, transfer) {
            transferredCount = transfer.length;
            void parseDocx(new Uint8Array(msg.bytes)).then((parsed) => {
              mockWorker.onmessage?.({
                data: { id: msg.id, ok: true, parsed },
              } as MessageEvent);
            });
          },
          terminate: vi.fn(),
        };
        return mockWorker;
      });
      const workerBefore = parseDocxStats.worker;
      const workerParsed = await parseDocxOffThread(blankBytes);
      expect(workerParsed.blocks.length).toBeGreaterThanOrEqual(1);
      expect(transferredCount).toBe(1);
      expect(parseDocxStats.worker).toBe(workerBefore + 1);

      // 3. Worker 运行期崩溃（onerror）：自动 terminate 并用原 bytes 回退主线程解析成功
      const terminateSpy = vi.fn();
      _setDocxParseWorkerFactoryForTest(() => {
        const crashingWorker: import("./docxParseOffThread").DocxParseWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage() {
            queueMicrotask(() => crashingWorker.onerror?.(new Event("error")));
          },
          terminate: terminateSpy,
        };
        return crashingWorker;
      });
      const fallbackBefore = parseDocxStats.inline;
      const recovered = await parseDocxOffThread(blankBytes);
      expect(terminateSpy).toHaveBeenCalledTimes(1);
      expect(recovered.blocks.length).toBeGreaterThanOrEqual(1);
      expect(parseDocxStats.inline).toBe(fallbackBefore + 1);

      // 4. Worker 返回确定性解析错误时直接拒绝，不再阻塞主线程重复解析
      _setDocxParseWorkerFactoryForTest(() => {
        const errorWorker: import("./docxParseOffThread").DocxParseWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(msg) {
            queueMicrotask(() => {
              errorWorker.onmessage?.({
                data: { id: msg.id, ok: false, error: "CORRUPT_DOCX_XML" },
              } as MessageEvent);
            });
          },
          terminate: vi.fn(),
        };
        return errorWorker;
      });
      const inlineBeforeErr = parseDocxStats.inline;
      await expect(parseDocxOffThread(blankBytes)).rejects.toThrow("CORRUPT_DOCX_XML");
      expect(parseDocxStats.inline).toBe(inlineBeforeErr);

      // 5. DOCX 2.0 Phase 1：统一 src/docxEngine 入口与 summarizeDocxModel 摘要验证
      const summary = summarizeDocxModel(recovered);
      expect(summary.totalBlocks).toBe(recovered.blocks.length);
      expect(summary.paragraphs).toBeGreaterThanOrEqual(1);
      expect(summary.sections).toBeGreaterThanOrEqual(1);
    } finally {
      _setDocxParseWorkerFactoryForTest(null);
    }
  });

  // covers: BR-PRV-DATA-001, BR-PRV-DATA-002
  it("DocxPreview 正确呈现表格 colSpan+vMerge 网格对齐、单元格竖排、右对齐/间距、着重号与脚注点击联动", async () => {
    const baseBytes = await buildBlankDocx();
    const zip = await JSZip.loadAsync(baseBytes);
    const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

    zip.file(
      "word/footnotes.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<w:footnotes xmlns:w="${NS_W}">` +
        `<w:footnote w:id="1"><w:p><w:r><w:t>这是第一条脚注说明</w:t></w:r></w:p></w:footnote>` +
        `</w:footnotes>`,
    );
    zip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>` +
        `</Relationships>`,
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<w:document xmlns:w="${NS_W}" xmlns:r="${NS_R}"><w:body>` +
        `<w:p><w:r><w:rPr><w:em w:val="dot"/></w:rPr><w:t>重点强调</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>` +
        `<w:tbl>` +
        `<w:tblPr><w:tblW w:w="4000" w:type="pct"/><w:jc w:val="right"/><w:tblCellSpacing w:w="60" w:type="dxa"/></w:tblPr>` +
        `<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>` +
        `<w:tr>` +
        `<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>跨两列表头</w:t></w:r></w:p></w:tc>` +
        `<w:tc><w:tcPr><w:vMerge w:val="restart"/><w:textDirection w:val="tbRl"/></w:tcPr><w:p><w:r><w:t>竖排合并</w:t></w:r></w:p></w:tc>` +
        `</w:tr>` +
        `<w:tr>` +
        `<w:tc><w:p><w:r><w:t>左一</w:t></w:r></w:p></w:tc>` +
        `<w:tc><w:p><w:r><w:t>左二</w:t></w:r></w:p></w:tc>` +
        `<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>` +
        `</w:tr>` +
        `</w:tbl>` +
        `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>` +
        `</w:body></w:document>`,
    );
    const bytes = await zip.generateAsync({ type: "uint8array" });

    mockDocxGeometry();
    const { container } = render(
      <DocxPreview path="rich_features.docx" zoom={1} customBytesLoader={async () => bytes} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("docx-paper-sheet").textContent).toContain("竖排合并");
    });

    const paper = screen.getByTestId("docx-paper-sheet");
    // 1. 表格右对齐与 cellSpacing (separate)
    const table = paper.querySelector("table.docx-table") as HTMLTableElement;
    expect(table).toBeTruthy();
    expect(table.style.marginLeft).toBe("auto");
    expect(table.style.borderCollapse).toBe("separate");

    // 2. colSpan=2 之后第 3 网格列的 vMerge 正确计算 rowSpan=2 且带有竖排标记
    const verticalCell = paper.querySelector('td[data-text-direction="tbRl"]') as HTMLTableCellElement;
    expect(verticalCell).toBeTruthy();
    expect(verticalCell.rowSpan).toBe(2);
    expect(verticalCell.style.writingMode).toBe("vertical-rl");

    // 3. 着重号样式落地
    const emSpan = Array.from(paper.querySelectorAll("span")).find((el) => el.textContent === "重点强调") as HTMLElement;
    expect(emSpan).toBeTruthy();
    expect(emSpan.style.textEmphasisStyle || emSpan.style.getPropertyValue("-webkit-text-emphasis-style")).toContain("dot");

    // 4. 点击脚注上标展开并高亮对应脚注
    const noteRef = paper.querySelector('[data-docx-note-id="1"]') as HTMLElement;
    expect(noteRef).toBeTruthy();
    fireEvent.click(noteRef);
    const drawer = await waitFor(() => screen.getByTestId("docx-notes-drawer"));
    expect(drawer.textContent).toContain("这是第一条脚注说明");
    const activeNote = drawer.querySelector('[data-note-key="footnote:1"]') as HTMLElement;
    expect(activeNote).toBeTruthy();
    expect(activeNote.style.backgroundColor).toBeTruthy();
    expect(container.querySelectorAll("input, textarea, [contenteditable='true']").length).toBe(0);
  });

  // covers: BR-PRV-DATA-002
  it("ED-AUDIT-PHASE0：图片 onError 触发显式错误态，且不再静默停留在就绪态", async () => {
    const spy = vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/broken.png");
    try {
      const { container } = render(<PrvPanel path="broken.png" />);
      const img = await waitFor(() => {
        const el = container.querySelector("img.prv-image");
        expect(el).toBeTruthy();
        return el as HTMLImageElement;
      });
      fireEvent.error(img);
      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toContain("图片加载失败");
      });
    } finally {
      spy.mockRestore();
    }
  });
});
