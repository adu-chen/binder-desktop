/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import JSZip from "../../../.p1-spike/node_modules/jszip";
import { PrvToolbar, exportTargetsForPreview } from "./PrvToolbar";
import { PptxPreview } from "./PptxPreview";
import { createBlankPptx, isPptxFile, openPptxForPreview } from "./pptxEngineBridge";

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

  it("导出能力矩阵：docx→PDF/MD；xlsx/pptx→PDF；csv/图片/音视频→无导出", () => {
    expect(exportTargetsForPreview("a.docx")).toEqual(["pdf", "md"]);
    expect(exportTargetsForPreview("a.xlsx")).toEqual(["pdf"]);
    expect(exportTargetsForPreview("a.pptx")).toEqual(["pdf"]);
    expect(exportTargetsForPreview("a.csv")).toEqual([]);
    expect(exportTargetsForPreview("a.png")).toEqual([]);
    expect(exportTargetsForPreview("a.mp4")).toEqual([]);
  });

  it("pdf（原生 docx）：创建草稿 + 导出(PDF/MD) + 打印；无缩放", () => {
    render(<PrvToolbar mode="pdf" path="note.docx" {...base} />);
    expect(screen.getByTitle("创建草稿进行编辑")).toBeTruthy();
    expect(screen.getByTitle("导出文档")).toBeTruthy();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("放大")).toBeNull();
  });

  it("pdf（xlsx/pptx）：导出(PDF) + 打印；无创建草稿", () => {
    render(<PrvToolbar mode="pdf" path="sheet.xlsx" {...base} />);
    expect(screen.queryByTitle("创建草稿进行编辑")).toBeNull();
    expect(screen.getByTitle("导出文档")).toBeTruthy();
    expect(screen.getByTitle("打印")).toBeTruthy();
  });

  it("pdf 未就绪与 pptx 未就绪时打印禁用（BR-PRV-DATA-002 失败态不静默）", () => {
    const { unmount } = render(<PrvToolbar mode="pdf" path="note.docx" {...base} status="loading" />);
    expect((screen.getByTitle("打印") as HTMLButtonElement).disabled).toBe(true);
    unmount();
    render(<PrvToolbar mode="pptx" path="slides.pptx" {...base} status="loading" />);
    expect((screen.getByTitle("打印") as HTMLButtonElement).disabled).toBe(true);
  });

  it("table（xlsx/csv）与 pptx：导出能力、打印与缩放；无创建草稿（BR-PRV-DATA-001 只读边界）", () => {
    const { unmount } = render(<PrvToolbar mode="table" path="data.xlsx" {...base} />);
    expect(screen.getByTitle("导出文档")).toBeTruthy();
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
    expect(screen.queryByTitle("创建草稿进行编辑")).toBeNull();
    expect(screen.getByTitle("导出文档")).toBeTruthy();
    expect(screen.getByTitle("打印")).toBeTruthy();
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
  });

  it("image：仅缩放，无导出/打印/创建草稿", () => {
    render(<PrvToolbar mode="image" path="photo.png" {...base} />);
    expect(screen.getByTitle("缩小")).toBeTruthy();
    expect(screen.getByTitle("放大")).toBeTruthy();
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.queryByTitle("打印")).toBeNull();
    expect(screen.queryByTitle("创建草稿进行编辑")).toBeNull();
  });

  it("video/audio：无额外工具，且工具栏不提供关闭工具（关闭由 TabStrip 标签 × 承担）", () => {
    const { unmount } = render(<PrvToolbar mode="video" path="clip.mp4" {...base} />);
    expect(screen.queryByTitle("导出文档")).toBeNull();
    expect(screen.queryByTitle("打印")).toBeNull();
    expect(screen.queryByTitle("缩小")).toBeNull();
    expect(screen.queryByTitle("创建草稿进行编辑")).toBeNull();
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
    render(<PrvToolbar mode="pdf" path="note.docx" {...base} />);
    fireEvent.click(screen.getByTitle("导出文档"));
    fireEvent.click(screen.getByTitle("导出为 PDF"));
    expect(base.onExport).toHaveBeenCalledWith("pdf");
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
describe("PptxPreview · 前端原生只读预览（方案A：左侧缩略图 + 右侧主画布）", () => {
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

  it("多页业务 PPTX 前端解析与方案A缩略图+主画布切换、零编辑入口", async () => {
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

    // 左侧缩略图导航栏与页数断言
    const tabs = screen.getAllByRole("tab");
    expect(tabs.length).toBe(2);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain("第 1 / 2 页");
    expect(screen.getAllByText("季度经营汇报封面").length).toBeGreaterThanOrEqual(1);

    // 点击「下一页 ›」切换到第 2 页
    const nextBtn = screen.getByTitle("下一张幻灯片");
    fireEvent.click(nextBtn);
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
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
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");

    // 只读硬边界：无任何可编辑控件（input / textarea / contenteditable）
    expect(container.querySelectorAll("input, textarea, [contenteditable='true']").length).toBe(0);
  });

  it("空白 PPTX 模板解析正常，损坏或非法的 PPTX 数据源呈现明确失败态（BR-PRV-DATA-002）", async () => {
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
    render(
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
  });
});
