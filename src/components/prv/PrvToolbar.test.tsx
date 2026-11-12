const { webcrypto } = await import("node:" + "crypto");
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import { buildBlankDocx } from "../../../packages/genoffice/docx-engine/src/index";
import { PrvToolbar, exportTargetsForPreview } from "./PrvToolbar";
import { PrvPanel } from "./PrvPanel";
import * as prvService from "../../services/prvService";
import * as docService from "../../services/docService";
import * as edService from "../../services/edService";
import * as wsService from "../../services/wsService";
import { edStore } from "../../store/edStore";
import { tabsStore } from "../../store/tabsStore";
import { wsStore } from "../../store/wsStore";
import { PptxPreview } from "./PptxPreview";
import { createBlankPptx, isPptxFile, openPptxForPreview } from "./pptxEngineBridge";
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
    status: "ready" as const,
    zoom: 1,
    onZoomChange: vi.fn(),
    onEnterEdit: vi.fn(),
    onExport: vi.fn(async () => ({ ok: true as const, message: "已导出：out.pdf" })),
    onPrint: vi.fn(),
  };

  it("导出能力矩阵：docx→MD（PDF收敛至打印）；xlsx/pptx/csv/图片/音视频→无独立文件导出", () => {
    expect(exportTargetsForPreview("a.docx")).toEqual(["md"]);
    expect(exportTargetsForPreview("a.doc")).toEqual([]);
    expect(exportTargetsForPreview("a.xlsx")).toEqual([]);
    expect(exportTargetsForPreview("a.pptx")).toEqual([]);
    expect(exportTargetsForPreview("a.csv")).toEqual([]);
    expect(exportTargetsForPreview("a.png")).toEqual([]);
    expect(exportTargetsForPreview("a.mp4")).toEqual([]);
  });

  it("pdf / docx（原生 docx）：创建编辑草稿 + 导出(MD) + 打印；docx 模式同时支持缩放控件", () => {
    const { unmount } = render(<PrvToolbar mode="pdf" path="note.docx" {...base} />);
    expect(screen.getByTitle("创建编辑草稿")).toBeTruthy();
    expect(screen.getByTitle("导出文档")).toBeTruthy();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("放大")).toBeNull();
    unmount();

    render(<PrvToolbar mode="docx" path="note.docx" {...base} />);
    expect(screen.getByTitle("创建编辑草稿")).toBeTruthy();
    expect(screen.getByTitle("导出文档")).toBeTruthy();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    const readonlyBadge = screen.getByTitle("原生 DOCX 只读预览，绝不改写源文件");
    expect(readonlyBadge.className).toContain("prv-readonly-badge");
    expect(readonlyBadge.textContent).toBe("只读预览");
  });

  it("pdf（xlsx/pptx）：打印可用；无创建编辑草稿与导出（PDF收敛至打印）", () => {
    render(<PrvToolbar mode="pdf" path="sheet.xlsx" {...base} />);
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.getByTitle("打印")).toBeTruthy();
  });

  it("pdf / docx / pptx 未就绪时打印禁用（BR-PRV-DATA-002 失败态不静默）", () => {
    const { unmount } = render(<PrvToolbar mode="pdf" path="note.docx" {...base} status="loading" />);
    expect((screen.getByTitle("打印") as HTMLButtonElement).disabled).toBe(true);
    unmount();
    const docxView = render(<PrvToolbar mode="docx" path="note.docx" {...base} status="loading" />);
    expect((screen.getByTitle("打印") as HTMLButtonElement).disabled).toBe(true);
    docxView.unmount();
    render(<PrvToolbar mode="pptx" path="slides.pptx" {...base} status="loading" />);
    expect((screen.getByTitle("打印") as HTMLButtonElement).disabled).toBe(true);
  });

  it("table（xlsx/csv）与 pptx：打印与缩放；无创建草稿与导出（BR-PRV-DATA-001 只读边界）", () => {
    const { unmount } = render(<PrvToolbar mode="table" path="data.xlsx" {...base} />);
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    unmount();

    const csvView = render(<PrvToolbar mode="table" path="data.csv" {...base} />);
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    csvView.unmount();

    render(<PrvToolbar mode="pptx" path="slides.pptx" {...base} />);
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
  });

  it("image：仅缩放，无导出/打印/创建编辑草稿", () => {
    render(<PrvToolbar mode="image" path="photo.png" {...base} />);
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.queryByTitle("打印")).toBeNull();
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
  });

  it("video/audio：无额外工具，且工具栏不提供关闭工具（关闭由 TabStrip 标签 × 承担）", () => {
    const { unmount } = render(<PrvToolbar mode="video" path="clip.mp4" {...base} />);
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.queryByTitle("打印")).toBeNull();
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("创建编辑草稿")).toBeNull();
    expect(screen.queryByTitle("关闭")).toBeNull();
    expect(screen.queryByText("关闭")).toBeNull();
    unmount();
    render(<PrvToolbar mode="audio" path="song.mp3" {...base} />);
    expect(screen.queryByTitle("打印")).toBeNull();
  });

  it("缩放按钮步进并钳制（复用 zoom.ts 语义，纯视图态）", () => {
    render(<PrvToolbar mode="image" path="photo.png" {...base} />);
    fireEvent.click(screen.getByTitle("放大"));
    expect(base.onZoomChange).toHaveBeenCalledWith(1.1);
    fireEvent.click(screen.getByTitle("缩小"));
    expect(base.onZoomChange).toHaveBeenCalledWith(0.9);
  });

  it("导出菜单项按能力显示，导出回调带格式", async () => {
    render(<PrvToolbar mode="docx" path="note.docx" {...base} />);
    fireEvent.click(screen.getByTitle("导出文档"));
    fireEvent.click(screen.getByTitle("导出为 MD"));
    expect(base.onExport).toHaveBeenCalledWith("md");
  });

  it("pdf 本地打开：传 onOpenExternal 时显示按钮并回调", () => {
    const onOpenExternal = vi.fn();
    render(<PrvToolbar mode="pdf" path="note.docx" {...base} onOpenExternal={onOpenExternal} />);
    expect(screen.getByTitle("在本地应用中打开")).toBeTruthy();
    fireEvent.click(screen.getByTitle("在本地应用中打开"));
    expect(onOpenExternal).toHaveBeenCalledOnce();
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

  it("图片格式（png/jpg/webp/svg等）走 mediaSrc 授权并挂载 img.prv-image", async () => {
    const mediaSpy = vi.spyOn(prvService, "mediaSrc").mockResolvedValue("asset://localhost/ws/photo.png");
    const previewSpy = vi.spyOn(prvService, "previewDoc");

    const { container } = render(<PrvPanel path="images/photo.png" />);
    await waitFor(() => {
      const img = container.querySelector("img.prv-image") as HTMLImageElement;
      expect(img).toBeTruthy();
      expect(img.getAttribute("src")).toBe("asset://localhost/ws/photo.png");
    });
    expect(mediaSpy).toHaveBeenCalledWith("images/photo.png");
    expect(previewSpy).not.toHaveBeenCalled();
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

  it("PDF 格式走 previewDoc 预览入口并挂载 iframe.prv-frame", async () => {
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
    expect(container.querySelector(".docx-preview-substitutions")!.textContent).toContain(
      "customserif → Songti SC",
    );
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

    render(<PrvPanel path="note.docx" />);
    await waitFor(() => {
      expect(screen.getByTestId("docx-preview")).toBeTruthy();
    });
    expect(loadSpy).toHaveBeenCalledWith("note.docx", expect.any(Object), 0);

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
});
