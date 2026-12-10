// covers: BR-ED-DATA-015
/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor as CoreEditor } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { buildEditorExtensions } from "./extensions";
import { PptxRibbon } from "./pptx/PptxRibbon";

vi.mock("../../services/edTableOps", () => ({
  activeTableSnapshot: vi.fn(() => ({
    tableId: "table_1",
    capabilities: ["set_cell_background", "delete_row", "delete_column"],
    moveDirections: ["up"],
  })),
  moveActiveTable: vi.fn(() => ({ ok: true })),
}));

vi.mock("../../services/edImageOps", () => ({
  activeImageSnapshot: vi.fn(() => ({
    blockId: "image-block",
    imagePos: 12,
    standalone: true,
    moveDirections: ["up"],
  })),
  moveActiveImage: vi.fn(() => true),
  deleteActiveImage: vi.fn(() => true),
}));

vi.mock("../../services/edLocate", () => ({
  triggerActiveSave: vi.fn(() => Promise.resolve({ ok: true })),
}));

vi.mock("../../services/fontService", () => ({
  listLocalFonts: vi.fn(() => Promise.resolve(["PingFang SC", "Menlo", "Songti SC"])),
  resetLocalFontCache: vi.fn(),
}));

import { listLocalFonts } from "../../services/fontService";

import { EditorStatusBar } from "./EditorStatusBar";
import { EditorToolbar } from "./EditorToolbar";
import { exportTargetsForPath } from "./exportTargets";
import {
  activeImageSnapshot,
  deleteActiveImage,
  moveActiveImage,
} from "../../services/edImageOps";
import { ImageMoveControls } from "./ImageMoveControls";
import { activeTableSnapshot, moveActiveTable } from "../../services/edTableOps";
import { TableMoveControls } from "./TableMoveControls";
import { triggerActiveSave } from "../../services/edLocate";

/** 新功能区默认收起；测试按分组名称展开。 */
function openRibbonTab(name: "开始" | "插入" | "页面" | "审阅" | "视图") {
  fireEvent.click(screen.getByRole("tab", { name }));
}

// Migrated intact from src/components/ed/EditorStatusBar.test.tsx
{
const editor = {
  storage: { characterCount: { characters: () => 2, words: () => 1 } },
  state: {
    selection: { from: 1, to: 1, head: 1 },
    doc: {
      textContent: "红字",
      content: { size: 2 },
      textBetween: () => "红字",
    },
  },
  on: () => undefined,
  off: () => undefined,
} as never;

describe("EditorStatusBar · DOCX 样式风险告知", () => {
  afterEach(cleanup);

  it("有转换风险时显示可访问的样式提示", () => {
    render(<EditorStatusBar editor={editor} tabState="saved" converting={false} styleNotices={["颜色片段未能恢复"]} />);
    expect(screen.getByLabelText("样式提示：颜色片段未能恢复").textContent).toContain("样式提示：1");
  });

  it("无风险时不显示样式提示", () => {
    render(<EditorStatusBar editor={editor} tabState="saved" converting={false} />);
    expect(screen.queryByText(/样式提示：/)).toBeNull();
    // DOCX 显示真实分页位；TXT 改用行数，不显示假页码
    expect(screen.getByText("第 1/1 页")).toBeTruthy();
    cleanup();
    render(<EditorStatusBar editor={editor} tabState="saved" converting={false} editFormat="text" />);
    expect(screen.getByText(/行 1/)).toBeTruthy();
    expect(screen.queryByText("第 1/1 页")).toBeNull();
  });
});
}
// Migrated intact from src/components/ed/EditorToolbar.test.tsx
{
afterEach(cleanup);

describe("EditorToolbar · 格式工具集", () => {
  afterEach(cleanup);

  it("字体组：常用子集置顶（仅可用展示）+ 本地字体追加，写入带引号 CSS（ED-FONT-LOCAL-LIBRARY-01）", async () => {
    // document.fonts.check 桩：Arial 可用、Times New Roman 可用、本地 PingFang SC/Menlo 可用、Songti SC 不可用。
    const available = new Set(["Arial", "Times New Roman", "PingFang SC", "Menlo"]);
    Object.defineProperty(document, "fonts", {
      value: { check: vi.fn((spec: string) => [...available].some((name) => spec.includes(name))) },
      configurable: true,
    });
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    const setFontFamily = vi.fn(() => chain);
    const unsetFontFamily = vi.fn(() => chain);
    for (const name of ["focus"]) chain[name] = () => chain;
    chain.setFontFamily = setFontFamily;
    chain.unsetFontFamily = unsetFontFamily;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    render(<EditorToolbar editor={editor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="html" />);
    openRibbonTab("开始");
    await waitFor(() => expect(listLocalFonts).toHaveBeenCalledOnce());
    const select = screen.getByRole("combobox", { name: "字体" }) as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.value);
    // 常用子集：Arial/Times New Roman 可用 → 展示；Helvetica/Georgia/Courier New 不可用 → 隐藏；
    // 本地：PingFang SC/Menlo 可用追加，Songti SC 不可用隐藏；常用置顶。
    expect(options[1]).toBe("Arial");
    expect(options[2]).toBe("Times New Roman");
    expect(options).toContain("PingFang SC");
    expect(options).toContain("Menlo");
    expect(options).not.toContain("Songti SC");
    // 选择多词字体 → setFontFamily 收到带引号 CSS 值。
    fireEvent.change(select, { target: { value: "Times New Roman" } });
    expect(setFontFamily).toHaveBeenCalledWith("'Times New Roman'");

    // 回显带引号/fallback 字体（如 "'Times New Roman', serif"）时下拉框仍正确选中规范名称。
    cleanup();
    const quotedEditor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: (name: string) => (name === "textStyle" ? { fontFamily: "'Times New Roman', serif" } : {}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    render(<EditorToolbar editor={quotedEditor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="html" />);
    openRibbonTab("开始");
    await waitFor(() => expect((screen.getByRole("combobox", { name: "字体" }) as HTMLSelectElement).value).toBe("Times New Roman"));
  });
  // covers: BR-ED-STATE-003
  it("保存失败展示具体原因，重试成功清除错误", async () => {
    const editor = {
      chain: () => ({}), isActive: () => false, getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }), on: vi.fn(), off: vi.fn(),
    } as unknown as Editor;
    vi.mocked(triggerActiveSave).mockResolvedValueOnce({ ok: false, message: "磁盘已有同名文件，请确认覆盖" });
    render(<EditorToolbar editor={editor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()}
      onZoomReset={vi.fn()} editFormat="text" />);
    fireEvent.click(screen.getByRole("button", { name: "保存当前文档" }));
    await screen.findByText("保存失败：磁盘已有同名文件，请确认覆盖");
    fireEvent.click(screen.getByRole("button", { name: "保存当前文档" }));
    await screen.findByText("已保存");
    expect(screen.queryByText(/磁盘已有同名文件/)).toBeNull();
    vi.mocked(triggerActiveSave).mockClear();
  });

  it("纯文本模式保留两行工具栏，保存复用活动编辑器路由且不渲染富文本或对象操作", async () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of ["focus", "undo", "redo"]) chain[name] = () => chain;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    const jumpToLine = vi.fn();
    const exportDocument = vi.fn(() => Promise.resolve({ ok: true, message: "已导出：note.docx" }));
    render(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomReset={vi.fn()}
        editFormat="text"
        contentWidth={720}
        onContentWidthChange={vi.fn()}
        onJumpToLine={jumpToLine}
        exportTargets={["docx"]}
        onExport={exportDocument}
      />,
    );
    expect(exportTargetsForPath("note.docx")).toEqual(["html", "md", "txt", "epub", "pdf"]);
    expect(exportTargetsForPath("note.html")).toEqual(["docx", "md", "txt", "pdf"]);
    expect(exportTargetsForPath("note.md")).toEqual(["docx", "html", "txt", "epub", "pdf"]);
    expect(exportTargetsForPath("note.txt")).toEqual(["docx", "html", "md", "epub", "pdf"]);
    expect(screen.getByLabelText("编辑器工具")).toBeTruthy();
    // 源码/TXT 的稀疏审阅工具默认隐藏，显式展开后才出现第二条功能带
    expect(screen.queryByLabelText("文档工具")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "工具" }));
    expect(screen.getByLabelText("文档工具")).toBeTruthy();
    expect(screen.getByTitle("标准阅读宽度（720px）")).toBeTruthy();
    expect(screen.queryByText(/仅提供段落级结构工具/)).toBeNull();
    // TXT 不再显示无法持久化的段落结构入口（ED-X-D-01 §6/§13）
    expect(screen.queryByTitle("引用")).toBeNull();
    expect(screen.queryByTitle("代码块")).toBeNull();
    expect(screen.queryByTitle("插入分隔线")).toBeNull();
    expect(screen.queryByTitle("无序列表")).toBeNull();
    expect(screen.queryByTitle("加粗 ⌘B")).toBeNull();
    expect(screen.queryByLabelText("插入内容")).toBeNull();
    expect(screen.getAllByLabelText("查找和替换").length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("跳转行号").length).toBeGreaterThan(0);
    expect(screen.getByTitle("导出为 DOCX")).toBeTruthy();
    fireEvent.click(screen.getByTitle("查找下一处"));
    expect(screen.getByText("请输入查找内容")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("跳转行号输入"), { target: { value: "3" } });
    fireEvent.click(screen.getByTitle("跳转到行号"));
    expect(jumpToLine).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: "保存当前文档" }));
    await waitFor(() => expect(triggerActiveSave).toHaveBeenCalledOnce());
    expect(screen.getByText("已保存")).toBeTruthy();
    fireEvent.click(screen.getByTitle("导出为 DOCX"));
    await waitFor(() => expect(exportDocument).toHaveBeenCalledWith("docx"));
    expect(screen.getByText("已导出：note.docx")).toBeTruthy();

    cleanup();
    const transaction = { insertText: vi.fn() };
    transaction.insertText.mockImplementation(() => transaction);
    const richChain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of ["focus", "undo", "redo", "setTextSelection", "scrollIntoView"]) richChain[name] = () => richChain;
    richChain.run = () => true;
    const dispatch = vi.fn();
    const searchableEditor = {
      chain: () => richChain,
      commands: { focus: vi.fn() },
      state: {
        selection: { from: 1, to: 1 },
        tr: transaction,
        doc: { descendants: (visit: (node: { isText: boolean; text: string }, pos: number) => boolean) => visit({ isText: true, text: "alpha alpha" }, 1) },
      },
      view: { dispatch },
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    render(<EditorToolbar editor={searchableEditor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="text" />);
    fireEvent.click(screen.getByRole("button", { name: "工具" }));
    fireEvent.change(screen.getByLabelText("查找内容"), { target: { value: "alpha" } });
    fireEvent.change(screen.getByLabelText("替换内容"), { target: { value: "beta" } });
    fireEvent.click(screen.getByTitle("替换全部匹配"));
    expect(transaction.insertText).toHaveBeenNthCalledWith(1, "beta", 7, 12);
    expect(transaction.insertText).toHaveBeenNthCalledWith(2, "beta", 1, 6);
    expect(dispatch).toHaveBeenCalledWith(transaction);
  });

  it("选中图片时不再显示无法跨 BDocx 持久化的 inline/block 切换入口", () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of [
      "focus", "undo", "redo", "setParagraph", "toggleHeading", "unsetFontSize", "setFontSize",
      "toggleBold", "toggleItalic", "toggleUnderline", "toggleStrike", "toggleSuperscript",
      "toggleSubscript", "setColor", "toggleHighlight", "toggleBulletList", "toggleOrderedList",
      "toggleBlockquote", "toggleCodeBlock", "setTextAlign", "insertTable",
    ]) chain[name] = () => chain;
    const toggleHighlight = vi.fn(() => chain);
    const toggleStrike = vi.fn(() => chain);
    chain.toggleHighlight = toggleHighlight;
    chain.toggleStrike = toggleStrike;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: (name: string) => name === "image",
      getAttributes: (name: string) => name === "image" ? { display: "block" } : {},
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomReset={vi.fn()}
      />,
    );
    openRibbonTab("开始");

    expect(screen.queryByTitle("切换为行内嵌入")).toBeNull();
    expect(screen.queryByTitle("切换为独占块")).toBeNull();
    expect(screen.getByLabelText("文字颜色")).toBeTruthy();
    fireEvent.click(screen.getByTitle("删除线"));
    expect(toggleStrike).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("文字背景")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("文字背景"), { target: { value: "#00ff00" } });
    expect(toggleHighlight).toHaveBeenCalledWith({ color: "#00ff00" });
    expect(screen.queryByTitle("清除高亮")).toBeNull();
    expect(screen.queryByTitle("高亮")).toBeNull();
    expect(screen.queryByLabelText("高亮底色")).toBeNull();
    expect(screen.getByTitle("上标")).toBeTruthy();
    expect(screen.getByTitle("下标")).toBeTruthy();
    expect(screen.getByTitle("插入分隔线")).toBeTruthy();
    expect(screen.getByTitle("降低列表层级")).toBeTruthy();
    expect(screen.getByTitle("提高列表层级")).toBeTruthy();

    // Markdown 只保留可持久化子集：字体/字号/颜色/高亮/上下标/格式刷不出现
    cleanup();
    render(<EditorToolbar editor={editor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="markdown" />);
    openRibbonTab("开始");
    expect(screen.getByTitle("加粗 ⌘B")).toBeTruthy();
    expect(screen.getByTitle("删除线")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "字体" })).toBeNull();
    expect(screen.queryByLabelText("字号")).toBeNull();
    expect(screen.queryByTitle("字体颜色")).toBeNull();
    expect(screen.queryByTitle("突出显示 / 背景色")).toBeNull();
    expect(screen.queryByTitle("上标")).toBeNull();
    expect(screen.queryByTitle("下标")).toBeNull();
    expect(screen.queryByTitle("格式刷")).toBeNull();
  });

  it("BDocx 禁止远程 URL 插图并提示使用受控本地拖入", () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of [
      "focus", "undo", "redo", "setParagraph", "toggleHeading", "unsetFontSize", "setFontSize",
      "toggleBold", "toggleItalic", "toggleUnderline", "toggleStrike", "toggleSuperscript",
      "toggleSubscript", "setColor", "toggleHighlight", "toggleBulletList", "toggleOrderedList",
      "toggleBlockquote", "toggleCodeBlock", "setTextAlign", "insertTable",
    ]) chain[name] = () => chain;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomReset={vi.fn()}
        localImageDropOnly
      />,
    );
    openRibbonTab("插入");

    expect((screen.getByRole("button", {
      name: "请将本地 PNG/JPEG 图片拖入文档",
    }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("弹出组在外部指针或焦点激活时关闭，但保持组内交互", () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of ["focus", "undo", "redo"]) chain[name] = () => chain;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(<EditorToolbar editor={editor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="text" />);
    fireEvent.click(screen.getByRole("button", { name: "工具" }));

    const findMenu = () => {
      const summary = screen.getAllByLabelText("查找和替换").find((element) => element.tagName === "SUMMARY");
      if (!summary) throw new Error("未找到查找菜单开关");
      return summary.closest("details") as HTMLDetailsElement;
    };

    fireEvent.click(screen.getAllByLabelText("查找和替换").find((element) => element.tagName === "SUMMARY")!);
    expect(findMenu().open).toBe(true);

    fireEvent.pointerDown(screen.getByLabelText("查找内容"));
    expect(findMenu().open).toBe(true);

    fireEvent.pointerDown(screen.getByRole("button", { name: "保存当前文档" }));
    expect(findMenu().open).toBe(false);

    fireEvent.click(screen.getAllByLabelText("查找和替换").find((element) => element.tagName === "SUMMARY")!);
    expect(findMenu().open).toBe(true);
    fireEvent.focusIn(document.body);
    expect(findMenu().open).toBe(false);
  });

  it("支持 Office 风格 Ribbon 分类切换、文档标题/副标题快速样式、字号增减、段落行距/缩进与分页视图偏好", () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    const setParagraph = vi.fn(() => chain);
    const updateAttributes = vi.fn(() => chain);
    const setTextAlign = vi.fn(() => chain);
    const setFontSize = vi.fn(() => chain);
    const insertContent = vi.fn(() => chain);
    for (const name of [
      "focus", "undo", "redo", "toggleHeading", "unsetFontSize",
      "toggleBold", "toggleItalic", "toggleUnderline", "toggleStrike", "toggleSuperscript",
      "toggleSubscript", "setColor", "toggleHighlight", "toggleBulletList", "toggleOrderedList",
      "toggleBlockquote", "toggleCodeBlock", "insertTable",
    ]) chain[name] = () => chain;
    chain.setParagraph = setParagraph;
    chain.updateAttributes = updateAttributes;
    chain.setTextAlign = setTextAlign;
    chain.setFontSize = setFontSize;
    chain.insertContent = insertContent;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    const onViewPrefsChange = vi.fn();

    render(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomReset={vi.fn()}
        paper="A4"
        orientation="portrait"
        viewPrefs={{
          zoom: 1,
          paper: "A4",
          orientation: "portrait",
          marginPreset: "normal",
          columns: 1,
          pageColor: "",
          watermarkText: "",
          headerText: "",
          footerText: "",
          showPageNumbers: true,
          showRuler: true,
          showGridlines: false,
          showFormattingMarks: false,
          darkPage: false,
        }}
        onUpdateViewPrefs={onViewPrefsChange}
      />,
    );

    openRibbonTab("开始");

    // 快速样式切换为文档标题 (Title)
    fireEvent.click(screen.getByTitle("样式：文档标题 (28pt 居中)"));
    expect(setParagraph).toHaveBeenCalled();
    expect(updateAttributes).toHaveBeenCalledWith(
      "paragraph",
      expect.objectContaining({
        docxStyleId: "Title",
        docxStyleRole: "title",
        styleFontSize: "28pt",
      }),
    );

    // 字号增大按钮
    fireEvent.click(screen.getByTitle("增大字号"));
    expect(setFontSize).toHaveBeenCalledWith("14pt");

    // 段落行距与首行缩进（升级为下拉图标菜单）
    fireEvent.click(screen.getByTitle("行距 1.5 倍"));
    expect(updateAttributes).toHaveBeenCalledWith("paragraph", { lineHeight: "1.5" });
    fireEvent.click(screen.getByTitle("首行缩进 2字符"));
    expect(updateAttributes).toHaveBeenCalledWith("paragraph", { textIndent: "2em" });

    // 插入分页符（插入分组）
    openRibbonTab("插入");
    fireEvent.click(screen.getByTitle("插入分页符"));
    expect(insertContent).toHaveBeenCalled();

    // 页面设置（页面分组）
    openRibbonTab("页面");
    fireEvent.change(screen.getByLabelText("页边距"), { target: { value: "narrow" } });
    expect(onViewPrefsChange).toHaveBeenCalledWith({ marginPreset: "narrow" });
    fireEvent.change(screen.getByLabelText("分栏"), { target: { value: "2" } });
    expect(onViewPrefsChange).toHaveBeenCalledWith({ columns: 2 });
    fireEvent.change(screen.getByLabelText("分栏"), { target: { value: "4" } });
    expect(onViewPrefsChange).toHaveBeenCalledWith({ columns: 4 });

    // 标题切换清除残留 docxStyleId/docxStyleRole
    openRibbonTab("开始");
    fireEvent.click(screen.getByTitle("样式：标题 2"));
    expect(updateAttributes).toHaveBeenCalledWith(
      "heading",
      expect.objectContaining({ docxStyleId: null, docxStyleRole: null }),
    );

    // Ribbon 分类筛选：切换到“插入”时展示清晰分类的插入组（方案 A），隐藏文字/段落组，且无旧版文字胶囊残留
    fireEvent.click(screen.getByRole("tab", { name: "插入" }));
    expect(screen.getAllByLabelText("表格与插图").length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText("块与链接").length).toBeGreaterThan(0);
    expect(screen.queryAllByLabelText("文字格式")).toHaveLength(0);
    expect(document.querySelectorAll(".ed-rb-group-label").length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".ed-rb-pill")).toHaveLength(0);
    expect(document.querySelectorAll(".ed-rb-ctx-group")).toHaveLength(0);

    // 视图标签页使用分段图标组控制缩放，不再渲染纯文字胶囊
    fireEvent.click(screen.getByRole("tab", { name: "视图" }));
    expect(screen.getByRole("group", { name: "缩放控制" }).classList.contains("ed-rb-seg")).toBe(true);
    expect(screen.getByTitle("缩小视图")).toBeTruthy();
    expect(screen.getByTitle("放大视图")).toBeTruthy();
  });

  it("原生 OOXML 插入控件（封面/目录/边框底纹框/公式）、受控插图选择、字体禁用清单与页面设置/视图辅助边界隔离", async () => {
    Object.defineProperty(document, "fonts", {
      value: { check: vi.fn(() => true), ready: Promise.resolve() },
      configurable: true,
    });
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    const insertContent = vi.fn(() => chain);
    const insertCoverPage = vi.fn(() => chain);
    const insertTocBlock = vi.fn(() => chain);
    const setLink = vi.fn(() => chain);
    for (const name of [
      "focus", "undo", "redo", "setParagraph", "toggleHeading", "unsetFontSize", "setFontSize",
      "toggleBold", "toggleItalic", "toggleUnderline", "toggleStrike", "toggleSuperscript",
      "toggleSubscript", "setColor", "toggleHighlight", "toggleBulletList", "toggleOrderedList",
      "toggleBlockquote", "toggleCodeBlock", "setTextAlign", "insertTable", "setFontFamily", "unsetFontFamily",
      "extendMarkRange", "unsetLink",
    ]) chain[name] = () => chain;
    chain.insertContent = insertContent;
    chain.insertCoverPage = insertCoverPage;
    chain.insertTocBlock = insertTocBlock;
    chain.setLink = setLink;
    chain.run = () => true;
    const editor = {
      chain: () => chain,
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    const onInsertWorkspaceImage = vi.fn();
    const onPickLocalImageFile = vi.fn();
    const onUpdatePageSetup = vi.fn();
    const onUpdateViewPrefs = vi.fn();

    const { container } = render(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomReset={vi.fn()}
        editFormat="html"
        localImageDropOnly
        workspaceImages={["assets/fig.png", "photos/chart.jpg"]}
        onInsertWorkspaceImage={onInsertWorkspaceImage}
        onPickLocalImageFile={onPickLocalImageFile}
        pageSetup={{
          paperSize: "A4",
          orientation: "portrait",
          marginTopMm: 25.4,
          marginRightMm: 31.7,
          marginBottomMm: 25.4,
          marginLeftMm: 31.7,
          columns: 1,
          pageColor: null,
          watermark: null,
          headerText: null,
          footerText: null,
          showPageNumber: false,
        }}
        onUpdatePageSetup={onUpdatePageSetup}
        viewPrefs={{
          zoom: 1,
          paper: "A4",
          orientation: "portrait",
          marginPreset: "normal",
          columns: 1,
          pageColor: "",
          watermarkText: "",
          headerText: "",
          footerText: "",
          showPageNumbers: false,
          showRuler: false,
          showGridlines: false,
          showFormattingMarks: false,
          darkPage: false,
        }}
        onUpdateViewPrefs={onUpdateViewPrefs}
      />,
    );

    openRibbonTab("开始");

    // 常用字体清单移除“等线 Light”，保留“等线”
    const fontSelect = screen.getByRole("combobox", { name: "字体" }) as HTMLSelectElement;
    const fontValues = Array.from(fontSelect.options).map((opt) => opt.value);
    expect(fontValues).toContain("等线");
    expect(fontValues).not.toContain("等线 Light");

    // 插入分组：封面页 / 边框底纹框 / 生成目录 / LaTeX 公式插入
    openRibbonTab("插入");
    fireEvent.click(screen.getByTitle("插入封面"));
    expect(insertCoverPage).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTitle("插入边框底纹框"));
    expect(insertContent).toHaveBeenCalledWith(expect.objectContaining({ type: "callout" }));
    fireEvent.click(screen.getByTitle("插入浮动文本框"));
    expect(insertContent).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "protectedDocxObject",
      attrs: expect.objectContaining({
        docxProtected: "1",
        docxProtectedKind: "textbox",
        editLayout: "1",
      }),
    }));
    fireEvent.click(screen.getByTitle("插入目录"));
    expect(insertTocBlock).toHaveBeenCalledOnce();

    fireEvent.change(screen.getByLabelText("LaTeX 公式输入"), { target: { value: "\\frac{a}{b}" } });
    fireEvent.change(screen.getByLabelText("公式显示方式"), { target: { value: "block" } });
    fireEvent.click(screen.getByTitle("插入数学公式"));
    expect(insertContent).toHaveBeenCalledWith({
      type: "math",
      attrs: { latex: "\\frac{a}{b}", display: "block" },
    });

    // BDocx 受控插图：工作区图片列表选择 + 本地图片导入回调
    fireEvent.click(screen.getByTitle("从工作区选择图片"));
    const picker = screen.getByRole("group", { name: "工作区图片列表" });
    expect(picker.textContent).toContain("assets/fig.png");
    fireEvent.click(screen.getByTitle("插入 assets/fig.png"));
    expect(onInsertWorkspaceImage).toHaveBeenCalledWith("assets/fig.png");

    const fileInput = container.querySelector('input[type="file"][accept="image/png,image/jpeg"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const imgFile = new File([new Uint8Array([137, 80, 78, 71])], "diagram.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imgFile] } });
    expect(onPickLocalImageFile).toHaveBeenCalledWith(imgFile);

    // 页面设置（写入文档）触发 onUpdatePageSetup
    openRibbonTab("页面");
    fireEvent.change(screen.getByLabelText("纸张"), { target: { value: "Letter" } });
    expect(onUpdatePageSetup).toHaveBeenCalledWith({ paperSize: "Letter" });
    fireEvent.change(screen.getByLabelText("页面水印"), { target: { value: "内部资料" } });
    expect(onUpdatePageSetup).toHaveBeenCalledWith({ watermark: "内部资料" });
    // 页面 Tab 仅保留「页眉页脚」与「页码」两个入口按钮，分别进入各自动态工具栏
    fireEvent.click(screen.getByTitle("进入页眉页脚富文本编辑模式"));
    expect(screen.getByRole("tab", { name: "页眉页脚" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("页眉文本"), { target: { value: "机密报告" } });
    expect(onUpdatePageSetup).toHaveBeenCalledWith({ headerText: "机密报告" });
    openRibbonTab("页面");
    fireEvent.click(screen.getByTitle("打开独立「页码格式」动态工具栏（位置、奇偶镜像、样式、编号与独立字体）"));
    expect(onUpdatePageSetup).toHaveBeenCalledWith(expect.objectContaining({
      pageNumberRule: expect.objectContaining({ enabled: true, placement: "footer-center" }),
    }));
    expect(screen.getByRole("tab", { name: "页码格式" })).toBeTruthy();
    expect(onUpdateViewPrefs).not.toHaveBeenCalled();

    // 视图辅助（仅本地）绝不误写 PageSetup
    onUpdatePageSetup.mockClear();
    onUpdateViewPrefs.mockClear();
    openRibbonTab("视图");
    expect(screen.getByRole("group", { name: "视图辅助（仅本地）" })).toBeTruthy();
    fireEvent.click(screen.getByTitle("显示水平标尺"));
    fireEvent.click(screen.getByTitle("显示文档网格线"));
    fireEvent.click(screen.getByTitle("显示段落标记 ¶"));
    fireEvent.click(screen.getByTitle("切换深色纸张护眼模式"));
    expect(onUpdateViewPrefs).toHaveBeenCalledTimes(4);
    expect(onUpdatePageSetup).not.toHaveBeenCalled();

    // 超链接内联输入表单（不调用 window.prompt）
    openRibbonTab("插入");
    const promptSpy = vi.spyOn(window, "prompt");
    fireEvent.click(screen.getByTitle("超链接"));
    const linkInput = screen.getByLabelText("链接 URL 输入") as HTMLInputElement;
    fireEvent.change(linkInput, { target: { value: "https://example.com/spec" } });
    fireEvent.submit(linkInput.closest("form")!);
    expect(setLink).toHaveBeenCalledWith({ href: "https://example.com/spec" });
    expect(promptSpy).not.toHaveBeenCalled();
    promptSpy.mockRestore();

    // 文档已有封面页时，「封面页」按钮禁用（避免重复封面）
    cleanup();
    const editorWithCover = {
      ...editor,
      state: {
        doc: {
          descendants: (fn: (node: { type: { name: string } }) => boolean | void) => {
            fn({ type: { name: "coverPage" } });
          },
        },
      },
    } as unknown as Editor;
    render(<EditorToolbar editor={editorWithCover} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="html" />);
    openRibbonTab("插入");
    expect((screen.getByTitle("文档已含封面页") as HTMLButtonElement).disabled).toBe(true);

    // HTML 文件：没有页面标签，不显示分页符/封面/目录；保留日期
    cleanup();
    const htmlExport = vi.fn(() => Promise.resolve({ ok: true, message: "已导出" }));
    const onContentWidthChange = vi.fn();
    render(<EditorToolbar editor={editor} zoom={1} onZoomIn={vi.fn()} onZoomOut={vi.fn()} onZoomReset={vi.fn()} editFormat="html_file" contentWidth={720} onContentWidthChange={onContentWidthChange} exportTargets={["docx", "md", "txt", "pdf"]} onExport={htmlExport} />);
    expect(screen.queryByRole("tab", { name: "页面" })).toBeNull();
    openRibbonTab("视图");
    expect(screen.getByTitle("标准阅读宽度（720px）")).toBeTruthy();
    fireEvent.click(screen.getByTitle("宽阅读宽度（880px）"));
    expect(onContentWidthChange).toHaveBeenCalledWith(880);
    fireEvent.click(screen.getByTitle("导出文档"));
    expect(screen.getByTitle("导出为 DOCX")).toBeTruthy();
    expect(screen.getByTitle("导出为 MD")).toBeTruthy();
    expect(screen.getByTitle("导出为 TXT")).toBeTruthy();
    expect(screen.getByTitle("输出 PDF（系统打印预览）")).toBeTruthy();
    openRibbonTab("插入");
    expect(screen.queryByTitle("插入分页符")).toBeNull();
    expect(screen.queryByTitle("插入封面")).toBeNull();
    expect(screen.queryByTitle("插入目录")).toBeNull();
    expect(screen.getByTitle("插入当前日期")).toBeTruthy();
  });

  it("格式刷在标题块上捕获并一次性复制 marginLeft / backgroundColor / borderBottom / textAlign", () => {
    Object.defineProperty(document, "fonts", {
      value: { check: vi.fn(() => true), ready: Promise.resolve() },
      configurable: true,
    });
    const core = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<h2>源标题</h2><h2>目标标题</h2>",
    });
    core.commands.setTextSelection({ from: 1, to: 4 });
    core.commands.setBold();
    core.commands.setTextAlign("center");
    core.commands.updateAttributes("heading", {
      marginLeft: "42pt",
      backgroundColor: "#EFF6FF",
      borderBottom: "1px solid #94A3B8",
    });

    const { unmount } = render(
      <EditorToolbar
        editor={core as unknown as Editor}
        zoom={1}
        onZoomIn={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomReset={vi.fn()}
        editFormat="html"
      />,
    );

    try {
      openRibbonTab("开始");
      const brushBtn = screen.getByTitle("格式刷");
      fireEvent.click(brushBtn);
      expect(brushBtn.className).toContain("active");

      const secondFrom = core.state.doc.child(0).nodeSize + 1;
      core.commands.setTextSelection({ from: secondFrom, to: secondFrom + 4 });

      const targetAttrs = core.state.doc.child(1).attrs;
      expect(targetAttrs.textAlign).toBe("center");
      expect(targetAttrs.marginLeft).toBe("42pt");
      expect(targetAttrs.backgroundColor).toBe("#EFF6FF");
      expect(targetAttrs.borderBottom).toBe("1px solid #94A3B8");
      expect(core.isActive("bold")).toBe(true);
    } finally {
      unmount();
      core.destroy();
    }
  });
});
}

// Migrated intact from src/components/ed/ImageMoveControls.test.tsx
{
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

// covers: BR-ED-DATA-001
// covers: BR-ED-DATA-003
describe("ImageMoveControls", () => {
  it("控件直接挂到选中图片 NodeView 上方，主条保留高频裁剪与环绕，通用操作收纳至更多菜单且删除走受控操作", () => {
    const viewDom = document.createElement("div");
    const imageView = document.createElement("span");
    imageView.className = "ed-img-view selected";
    viewDom.append(imageView);
    document.body.append(viewDom);
    const updateAttributes = vi.fn(() => ({ run: () => true }));
    const imageParagraph = { attrs: { blockId: "image-block" }, type: { name: "paragraph" } };
    const editor = {
      state: {
        doc: { resolve: () => ({ parent: imageParagraph, depth: 1, before: () => 0 }) },
      },
      view: {
        dom: viewDom,
        nodeDOM: () => imageView,
      },
      chain: () => ({ focus: () => ({ updateAttributes }) }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(<ImageMoveControls editor={editor} />);

    const group = screen.getByRole("group", { name: "图片操作" });
    expect(group.parentElement).toBe(imageView);
    expect(group.style.top).toBe("");
    expect(group.style.left).toBe("");
    expect(group.getAttribute("data-block-id")).toBe("image-block");
    expect(group.getAttribute("data-standalone")).toBe("true");
    expect(screen.getByRole("button", { name: "裁剪图片" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "图片环绕方式" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "编辑图片替代文本" })).toBeNull();
    expect(screen.queryByRole("button", { name: "图片居中" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "图片环绕方式" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "四周靠左" }));
    expect(updateAttributes).toHaveBeenCalledWith("image", { ooxmlWrap: "square-left" });

    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    group.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "更多图片操作" }));
    expect(screen.getByRole("menuitem", { name: "图片上移一块" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("menuitem", { name: "图片下移一块" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("menuitem", { name: "图片上移一块" }));
    expect(moveActiveImage).toHaveBeenCalledWith(editor, "up");

    fireEvent.click(screen.getByRole("button", { name: "更多图片操作" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "删除图片" }));
    expect(deleteActiveImage).toHaveBeenCalledWith(editor);
    expect(screen.queryByRole("group", { name: "图片操作" })).toBeNull();
  });

  it("混排图片仍提供删除，但两个块移动方向都禁用", () => {
    vi.mocked(activeImageSnapshot).mockReturnValue({
      blockId: "mixed",
      imagePos: 8,
      standalone: false,
      moveDirections: [],
    });
    const viewDom = document.createElement("div");
    const imageView = document.createElement("span");
    imageView.className = "ed-img-view selected";
    viewDom.append(imageView);
    document.body.append(viewDom);
    const editor = {
      view: { dom: viewDom, nodeDOM: () => imageView },
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(<ImageMoveControls editor={editor} />);

    fireEvent.click(screen.getByRole("button", { name: "更多图片操作" }));
    expect(screen.getByRole("menuitem", { name: "图片上移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("menuitem", { name: "图片下移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("menuitem", { name: "删除图片" })).toHaveProperty("disabled", false);
  });
});
}

// Migrated intact from src/components/ed/TableMoveControls.test.tsx
{
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

// covers: BR-ED-DATA-007
describe("TableMoveControls", () => {
  it("控件直接挂到活动 TableView wrapper，主条精简为高频结构动作，通用项收纳至更多菜单且 mousedown 不丢失选区", () => {
    const viewDom = document.createElement("div");
    const wrapper = document.createElement("div");
    wrapper.className = "tableWrapper";
    const table = document.createElement("table");
    const cellText = document.createTextNode("A");
    const paragraph = document.createElement("p");
    const cell = document.createElement("td");
    const row = document.createElement("tr");
    const body = document.createElement("tbody");
    paragraph.append(cellText);
    cell.append(paragraph);
    row.append(cell);
    body.append(row);
    table.append(body);
    wrapper.append(table);
    viewDom.append(wrapper);
    document.body.append(viewDom);
    const run = vi.fn(() => true);
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    chain.focus = () => chain;
    chain.deleteTable = () => chain;
    chain.mergeCells = () => chain;
    chain.splitCell = () => chain;
    chain.run = run;
    const editor = {
      state: {
        selection: {
          from: 12,
          $from: {
            depth: 3,
            node: (depth: number) => ({ type: { name: depth === 2 ? "table" : "paragraph" } }),
            before: () => 10,
          },
        },
      },
      view: {
        dom: viewDom,
        domAtPos: () => ({ node: cellText, offset: 0 }),
        nodeDOM: () => wrapper,
      },
      chain: () => chain,
      can: () => ({ mergeCells: () => true, splitCell: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(
      <TableMoveControls
        editor={editor}
      />,
    );

    const group = screen.getByRole("group", { name: "表格位置移动" });
    expect(group.parentElement).toBe(wrapper);
    expect(group.style.top).toBe("");
    expect(group.style.left).toBe("");
    expect(screen.getByRole("button", { name: "上方插行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "右侧插列" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "合并选中单元格" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "拆分当前单元格" })).toHaveProperty("disabled", true);
    expect(screen.queryByLabelText("单元格底纹颜色")).toBeNull();

    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    group.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "更多表格操作" }));
    const up = screen.getByRole("menuitem", { name: "表格上移一块" }) as HTMLButtonElement;
    const down = screen.getByRole("menuitem", { name: "表格下移一块" }) as HTMLButtonElement;
    expect(up.disabled).toBe(false);
    expect(down.disabled).toBe(true);

    fireEvent.click(up);
    expect(moveActiveTable).toHaveBeenCalledWith("up");

    fireEvent.click(screen.getByRole("button", { name: "更多表格操作" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "删除表格" }));
    expect(run).toHaveBeenCalledOnce();
    expect(screen.queryByRole("group", { name: "表格位置移动" })).toBeNull();
  });

  it("tableId 补发前仍显示删除入口，移动方向暂时禁用", () => {
    vi.mocked(activeTableSnapshot).mockReturnValueOnce(null);
    const viewDom = document.createElement("div");
    const wrapper = document.createElement("div");
    wrapper.className = "tableWrapper";
    const table = document.createElement("table");
    wrapper.append(table);
    viewDom.append(wrapper);
    document.body.append(viewDom);
    const editor = {
      state: { selection: { from: 1, $from: { depth: 0 } } },
      view: {
        dom: viewDom,
        domAtPos: () => ({ node: table, offset: 0 }),
        nodeDOM: () => table,
      },
      chain: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(
      <TableMoveControls
        editor={editor}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "更多表格操作" }));
    expect(screen.getByRole("menuitem", { name: "表格上移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("menuitem", { name: "表格下移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("menuitem", { name: "删除表格" })).toBeTruthy();
  });

  it("相同 ProseMirror 选区未更新时，pointerup 仍可从真实 DOM 唤起控件", async () => {
    const viewDom = document.createElement("div");
    const outside = document.createElement("p");
    const wrapper = document.createElement("div");
    wrapper.className = "tableWrapper";
    const table = document.createElement("table");
    wrapper.append(table);
    viewDom.append(outside, wrapper);
    document.body.append(viewDom);
    let pointerInsideTable = false;
    const editor = {
      state: { selection: { from: 1, $from: { depth: 0 } } },
      view: {
        dom: viewDom,
        domAtPos: () => ({ node: pointerInsideTable ? table : outside, offset: 0 }),
        nodeDOM: () => null,
      },
      chain: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;

    render(
      <TableMoveControls
        editor={editor}
      />,
    );
    expect(screen.queryByRole("group", { name: "表格位置移动" })).toBeNull();

    pointerInsideTable = true;
    fireEvent.pointerUp(viewDom);

    await waitFor(() => {
      expect(screen.getByRole("group", { name: "表格位置移动" }).parentElement).toBe(wrapper);
    });
  });
});
}

describe("函数图像插入对话框（#11）", () => {
  it("输入表达式生成预览，非法表达式给出错误", async () => {
    const { render, screen, fireEvent } = await import("@testing-library/react");
    const { FunctionPlotDialog } = await import("./FunctionPlotDialog");
    const { container } = render(
      <FunctionPlotDialog open onClose={() => undefined} onInsert={() => undefined} />,
    );
    expect(container.querySelector("img")).toBeTruthy();
    const input = container.querySelector("textarea")!;
    fireEvent.change(input, { target: { value: "x;" } });
    expect(container.textContent).toContain("非法字符");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("Wave 4a: 统一编辑器命令总线（edCommands）", () => {
  it("按分类列出命令并在真实 TipTap 编辑器上执行格式/结构/守卫命令", async () => {
    const {
      ED_COMMANDS,
      canRunEdCommand,
      isEdCommandActive,
      listEdCommands,
      runEdCommand,
    } = await import("./edCommands");

    expect(Object.keys(ED_COMMANDS).length).toBeGreaterThanOrEqual(25);
    expect(listEdCommands("format").some((c) => c.id === "bold")).toBe(true);
    expect(listEdCommands("insert").some((c) => c.id === "insertPageBreak")).toBe(true);
    expect(runEdCommand(null, "bold")).toBe(false);
    expect(canRunEdCommand(null, "bold")).toBe(false);
    expect(isEdCommandActive(null, "bold")).toBe(false);

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>Hello Binder</p>",
    });
    try {
      ed.commands.setTextSelection({ from: 1, to: 6 });
      expect(isEdCommandActive(ed, "bold")).toBe(false);
      expect(runEdCommand(ed, "bold")).toBe(true);
      expect(isEdCommandActive(ed, "bold")).toBe(true);

      expect(runEdCommand(ed, "alignCenter")).toBe(true);
      expect(isEdCommandActive(ed, "alignCenter")).toBe(true);

      expect(runEdCommand(ed, "clearFormatting")).toBe(true);
      expect(isEdCommandActive(ed, "bold")).toBe(false);

      expect(canRunEdCommand(ed, "liftListItem")).toBe(false);
      expect(runEdCommand(ed, "bulletList")).toBe(true);
      expect(isEdCommandActive(ed, "bulletList")).toBe(true);
      expect(canRunEdCommand(ed, "liftListItem")).toBe(true);

      expect(runEdCommand(ed, "insertPageBreak")).toBe(true);
      expect(ed.getHTML()).toContain('data-page-break="1"');

      expect(canRunEdCommand(ed, "insertCoverPage")).toBe(true);
      expect(runEdCommand(ed, "insertCoverPage")).toBe(true);
      expect(canRunEdCommand(ed, "insertCoverPage")).toBe(false);
    } finally {
      ed.destroy();
    }
  });
});

describe("Wave 4a: 外部粘贴选项与浮层芯片（pasteOptions + PasteOptionsChip）", () => {
  it("准确区分外源 HTML 与内部剪贴板并完成模式握手", async () => {
    const {
      beginForeignPaste,
      consumeForeignPaste,
      defaultPasteMode,
      forceNextPasteMode,
      isForeignPasteHtml,
      resetPasteOptionsState,
      setDefaultPasteMode,
      takeTextReroute,
    } = await import("./pasteOptions");

    resetPasteOptionsState();
    setDefaultPasteMode("source");
    expect(defaultPasteMode()).toBe("source");

    expect(isForeignPasteHtml("<p><strong>External</strong></p>")).toBe(true);
    expect(isForeignPasteHtml('<p data-pm-slice="1 1 []">Internal</p>')).toBe(false);
    expect(isForeignPasteHtml('<p data-block-id="block_1">Internal</p>')).toBe(false);
    expect(isForeignPasteHtml("plain text without tags")).toBe(false);

    expect(beginForeignPaste('<p data-pm-slice="1 1 []">Internal</p>')).toBeNull();
    expect(beginForeignPaste("<p>External</p>")).toBe("source");
    expect(consumeForeignPaste()).toBe("source");
    expect(takeTextReroute()).toBe(false);

    forceNextPasteMode("text");
    expect(beginForeignPaste("<p>External</p>")).toBe("text");
    expect(consumeForeignPaste()).toBe("text");
    expect(takeTextReroute()).toBe(true);
    expect(takeTextReroute()).toBe(false);

    setDefaultPasteMode("merge");
    expect(defaultPasteMode()).toBe("merge");
    setDefaultPasteMode("source");
    resetPasteOptionsState();
  });

  it("mergeFormattingFragment 剥离外源文字颜色与高亮、继承光标格式白名单且不克隆 blockId", async () => {
    const {
      caretParaFormat,
      caretStyleMark,
      mergeFormattingFragment,
    } = await import("./pasteOptions");

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: '<p style="text-align: right; line-height: 2"><span style="color: #156082">目标段落</span></p>',
    });
    try {
      const schema = ed.state.schema;
      const $pos = ed.state.doc.resolve(2);
      const caretStyle = caretStyleMark($pos.marks(), schema);
      const paraAttrs = caretParaFormat($pos, schema);
      expect(paraAttrs?.textAlign).toBe("right");
      expect(paraAttrs?.lineHeight).toBe("2");
      expect(paraAttrs && "blockId" in paraAttrs).toBe(false);

      const foreignPara = schema.nodes.paragraph.create(
        { blockId: "foreign_block_id", textAlign: "left" },
        [
          schema.text("重要内容", [
            schema.marks.bold.create(),
            schema.marks.textStyle.create({ color: "#ff0000" }),
            schema.marks.highlight.create({ color: "#ffff00" }),
          ]),
        ],
      );
      const merged = mergeFormattingFragment(
        ed.state.doc.content.constructor === Object ? foreignPara.content : (await import("@tiptap/pm/model")).Fragment.from(foreignPara),
        schema,
        caretStyle,
        paraAttrs,
      );
      const outPara = merged.firstChild!;
      expect(outPara.attrs.textAlign).toBe("right");
      expect(outPara.attrs.lineHeight).toBe("2");
      // blockId 不被目标段落覆盖克隆
      expect(outPara.attrs.blockId).toBe("foreign_block_id");

      const outText = outPara.firstChild!;
      expect(outText.marks.some((m) => m.type === schema.marks.bold)).toBe(true);
      expect(outText.marks.some((m) => m.type === schema.marks.highlight)).toBe(false);
      const tsMark = outText.marks.find((m) => m.type === schema.marks.textStyle);
      expect(tsMark?.attrs.color).toBe("#156082");
    } finally {
      ed.destroy();
    }
  });

  it("capturePasteRestore 与 revertPaste 精确回滚粘贴并恢复原选区", async () => {
    const { capturePasteRestore, revertPaste } = await import("./pasteOptions");
    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>原始文本</p>",
    });
    try {
      ed.commands.setTextSelection(5);
      const before = ed.state;
      const tr = before.tr.insertText("粘贴片段", 5);
      ed.view.dispatch(tr);
      expect(ed.getText()).toBe("原始文本粘贴片段");

      const restore = capturePasteRestore(before, [tr]);
      expect(restore).not.toBeNull();
      const revertTr = revertPaste(ed.state, restore!);
      expect(revertTr).not.toBeNull();
      ed.view.dispatch(revertTr!);
      expect(ed.getText()).toBe("原始文本");
      expect(ed.state.selection.from).toBe(5);
    } finally {
      ed.destroy();
    }
  });

  it("PasteOptionsChip 在外源粘贴后出现、支持展开选项与 Esc/后续编辑自动关闭", async () => {
    const { PasteOptionsChip } = await import("./PasteOptionsChip");
    const {
      resetPasteOptionsState,
      setDefaultPasteMode,
      stashPastePayload,
    } = await import("./pasteOptions");

    resetPasteOptionsState();
    setDefaultPasteMode("source");
    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>开头</p>",
    });
    // jsdom 没有真实布局坐标，mock coordsAtPos
    vi.spyOn(ed.view, "coordsAtPos").mockReturnValue({
      left: 120,
      right: 160,
      top: 80,
      bottom: 100,
    });

    try {
      render(<PasteOptionsChip editor={ed} enabled />);
      expect(screen.queryByTestId("paste-options-chip")).toBeNull();

      stashPastePayload({
        html: "<p><strong>外源粘贴</strong></p>",
        text: "外源粘贴",
        mode: "source",
      });
      ed.view.dispatch(ed.state.tr.insertText("外源粘贴", 3));

      const chip = await screen.findByTestId("paste-options-chip");
      expect(chip).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "粘贴选项" }));
      const radios = screen.getAllByRole("menuitemradio");
      expect(radios).toHaveLength(3);
      expect(radios[0].getAttribute("aria-checked")).toBe("true");

      // 按 Esc 先关闭菜单，再按一次 Esc 关闭芯片
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
      expect(screen.getByTestId("paste-options-chip")).toBeTruthy();

      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByTestId("paste-options-chip")).toBeNull();

      // 再次触发外源粘贴后，任意普通编辑自动关闭芯片
      stashPastePayload({
        html: "<p>第二段</p>",
        text: "第二段",
        mode: "source",
      });
      ed.view.dispatch(ed.state.tr.insertText("第二段", 3));
      expect(await screen.findByTestId("paste-options-chip")).toBeTruthy();

      ed.view.dispatch(ed.state.tr.insertText("后续输入"));
      await waitFor(() => {
        expect(screen.queryByTestId("paste-options-chip")).toBeNull();
      });
    } finally {
      ed.destroy();
      resetPasteOptionsState();
    }
  });
});

describe("Wave 4b: 交互式水平标尺、页眉页脚直编与页面缩略图", () => {
  it("HorizontalRuler 纯函数换算/吸附/限幅并在真实编辑器上通过键盘与双击更新段落缩进", async () => {
    const {
      HorizontalRuler,
      clampRulerIndents,
      parseCssLengthPx,
      snapRulerPx,
    } = await import("./HorizontalRuler");

    expect(Math.round(parseCssLengthPx("24pt"))).toBe(32);
    expect(parseCssLengthPx("2em")).toBe(32);
    expect(parseCssLengthPx("16px")).toBe(16);
    expect(parseCssLengthPx(null)).toBe(0);

    expect(snapRulerPx(13, true)).toBe(12);
    expect(snapRulerPx(13, false)).toBe(13);

    const clamped = clampRulerIndents({ marginLeft: 500, marginRight: 200, textIndent: 900 }, 400);
    expect(clamped.marginLeft + clamped.marginRight).toBeLessThanOrEqual(400 - 72);

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>段落缩进测试</p>",
    });
    try {
      render(<HorizontalRuler editor={ed} width={794} marginX={96} />);
      const firstSlider = screen.getByRole("slider", { name: "首行缩进" });
      const leftSlider = screen.getByRole("slider", { name: "左缩进" });

      fireEvent.keyDown(firstSlider, { key: "ArrowRight", shiftKey: true });
      await waitFor(() => {
        expect(ed.state.doc.firstChild?.attrs.textIndent).toBe("16px");
      });

      fireEvent.keyDown(leftSlider, { key: "ArrowRight", shiftKey: true });
      await waitFor(() => {
        expect(ed.state.doc.firstChild?.attrs.marginLeft).toBe("16px");
      });

      fireEvent.doubleClick(firstSlider);
      await waitFor(() => {
        expect(ed.state.doc.firstChild?.attrs.textIndent).toBeNull();
      });
    } finally {
      ed.destroy();
    }
  });

  it("HeaderFooterInlineBar 支持可编辑提交、Esc 取消与复杂结构只读保护", async () => {
    const { HeaderFooterInlineBar } = await import("./HeaderFooterInlineBar");
    const onCommit = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <HeaderFooterInlineBar
        kind="header"
        pageNumber={2}
        initialText="旧页眉"
        editable
        showPageNumber={false}
        onCommit={onCommit}
        onClose={onClose}
      />,
    );

    const input = screen.getByRole("textbox", { name: "页眉内容" });
    fireEvent.change(input, { target: { value: "新页眉标题" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledWith({ text: "新页眉标题", showPageNumber: true });
    expect(onClose).toHaveBeenCalledTimes(1);

    onCommit.mockClear();
    onClose.mockClear();

    rerender(
      <HeaderFooterInlineBar
        kind="footer"
        pageNumber={1}
        initialText="复杂页脚"
        editable={false}
        showPageNumber
        onCommit={onCommit}
        onClose={onClose}
      />,
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("复杂排版结构");
  });

  it("extractPageThumbnails 正确提取活动文档页面摘要", async () => {
    const { extractPageThumbnails } = await import("./OutlinePanel");
    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>第一页核心摘要内容</p><p>第二段补充</p>",
    });
    try {
      const thumbs = extractPageThumbnails(ed);
      expect(thumbs).toHaveLength(1);
      expect(thumbs[0].pageNumber).toBe(1);
      expect(thumbs[0].snippet).toContain("第一页核心摘要内容");
    } finally {
      ed.destroy();
    }
  });
});

describe("Wave 4c: 表格列宽/边框、图片裁剪与 PDF 内部链接导出", () => {
  it("ObjectPropertiesPanel 支持编辑表格边框预设与逐列数值列宽", async () => {
    const {
      ObjectPropertiesPanel,
      readTableColumnWidths,
    } = await import("./ObjectPropertiesPanel");

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>",
    });
    try {
      let tablePos = -1;
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === "table" && tablePos === -1) tablePos = pos;
      });
      expect(tablePos).toBeGreaterThanOrEqual(0);

      render(<ObjectPropertiesPanel editor={ed} pos={tablePos} onClose={() => undefined} />);
      fireEvent.change(screen.getByLabelText("表格边框样式"), { target: { value: "horizontal" } });
      fireEvent.change(screen.getByLabelText("第 1 列(px)"), { target: { value: "180" } });
      fireEvent.change(screen.getByLabelText("第 2 列(px)"), { target: { value: "260" } });
      fireEvent.click(screen.getByRole("button", { name: "应用表格设置" }));

      const updatedTable = ed.state.doc.nodeAt(tablePos)!;
      expect(updatedTable.attrs.borderStyle).toBe("horizontal");
      expect(readTableColumnWidths(updatedTable)).toEqual(["180", "260"]);
      expect(ed.getHTML()).toContain('data-binder-table-border="horizontal"');
    } finally {
      ed.destroy();
    }
  });

  it("ResizableImage 与 ObjectPropertiesPanel 支持非破坏性裁剪百分比与重置", async () => {
    const { ObjectPropertiesPanel } = await import("./ObjectPropertiesPanel");
    const { clampImageCropPercent, imageClipPathFromCrop } = await import("./extensions/ResizableImage");

    expect(clampImageCropPercent(80)).toBe(45);
    expect(clampImageCropPercent(-5)).toBe(0);
    expect(imageClipPathFromCrop({ cropTop: 10, cropRight: 5, cropBottom: 15, cropLeft: 0 })).toBe(
      "inset(10% 5% 15% 0%)",
    );
    expect(imageClipPathFromCrop({ cropTop: 0, cropRight: 0, cropBottom: 0, cropLeft: 0 })).toBeNull();

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: '<p><img src="https://example.com/a.png" width="200" /></p>',
    });
    try {
      let imgPos = -1;
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === "image" && imgPos === -1) imgPos = pos;
      });
      expect(imgPos).toBeGreaterThan(0);

      render(<ObjectPropertiesPanel editor={ed} pos={imgPos} onClose={() => undefined} />);
      fireEvent.change(screen.getByLabelText("上裁(%)"), { target: { value: "12" } });
      fireEvent.change(screen.getByLabelText("左裁(%)"), { target: { value: "8" } });
      fireEvent.click(screen.getByRole("button", { name: "应用" }));

      const cropped = ed.state.doc.nodeAt(imgPos)!;
      expect(cropped.attrs.cropTop).toBe(12);
      expect(cropped.attrs.cropLeft).toBe(8);

      fireEvent.click(screen.getByRole("button", { name: "重置裁剪" }));
      const reset = ed.state.doc.nodeAt(imgPos)!;
      expect(reset.attrs.cropTop).toBe(0);
      expect(reset.attrs.cropLeft).toBe(0);
    } finally {
      ed.destroy();
    }
  });

  it("preparePrintInternalLinks 为标题注入锚点 id 并为目录包裹内部链接，打印后无痕还原", async () => {
    const { preparePrintInternalLinks } = await import("./printLinks");
    const host = document.createElement("div");
    host.innerHTML = `
      <div class="ed-toc-block">
        <div class="ed-toc-entry" data-toc-block-id="blk_1"><span class="ed-toc-text">第一章 引言</span><span>1</span></div>
        <div class="ed-toc-entry"><span class="ed-toc-text">第二章 架构设计</span><span>2</span></div>
      </div>
      <h1 data-block-id="blk_1">第一章 引言</h1>
      <h2 data-block-id="blk_2">第二章 架构设计</h2>
    `;

    const restore = preparePrintInternalLinks(host);
    const h1 = host.querySelector("h1")!;
    const h2 = host.querySelector("h2")!;
    expect(h1.id).toBe("binder-anchor-blk_1");
    expect(h2.id).toBe("binder-anchor-blk_2");

    const links = host.querySelectorAll<HTMLAnchorElement>("a.ed-print-toc-link");
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("#binder-anchor-blk_1");
    expect(links[1].getAttribute("href")).toBe("#binder-anchor-blk_2");

    restore();
    expect(h1.getAttribute("id")).toBeNull();
    expect(h2.getAttribute("id")).toBeNull();
    expect(host.querySelectorAll("a.ed-print-toc-link")).toHaveLength(0);
    expect(host.querySelectorAll(".ed-toc-entry")).toHaveLength(2);
  });
});

// covers: BR-ED-DATA-003
describe("DOCX 2.0 Phase 4a: 标尺制表位交互与 CJK 排版度量工具", () => {
  it("HorizontalRuler 点击标尺轨道新增制表位、单击切换对齐、双击删除并写回 ooxmlTabs", async () => {
    const { HorizontalRuler, cycleTabStopAlign } = await import("./HorizontalRuler");

    expect(cycleTabStopAlign("left")).toBe("center");
    expect(cycleTabStopAlign("center")).toBe("right");
    expect(cycleTabStopAlign("right")).toBe("decimal");
    expect(cycleTabStopAlign("decimal")).toBe("left");

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>制表位测试段落</p>",
    });
    try {
      ed.commands.setTextSelection(2);
      const { container, unmount } = render(<HorizontalRuler editor={ed} width={794} marginX={96} />);
      try {
        const track = container.querySelector(".ed-paper-ruler-track") as HTMLDivElement;
        expect(track).toBeTruthy();
        Object.defineProperty(track, "getBoundingClientRect", {
          value: () => ({ left: 0, right: 794, top: 0, bottom: 22, width: 794, height: 22, x: 0, y: 0, toJSON() {} }),
        });

        // 在 marginX(96) + 120px = 216px 处点击，应新增 120 * 15 = 1800 twips 的左对齐制表位
        fireEvent.click(track, { clientX: 216 });
        let stops = screen.getAllByTestId("ed-ruler-tab-stop");
        expect(stops).toHaveLength(1);
        expect(stops[0].getAttribute("data-tab-val")).toBe("left");
        expect(stops[0].getAttribute("data-tab-pos")).toBe("1800");
        expect(ed.state.doc.firstChild!.attrs.ooxmlTabs).toEqual([{ pos: 1800, val: "left" }]);

        // 单击切换对齐方式 left -> center
        fireEvent.click(stops[0]);
        stops = screen.getAllByTestId("ed-ruler-tab-stop");
        expect(stops[0].getAttribute("data-tab-val")).toBe("center");
        expect(ed.state.doc.firstChild!.attrs.ooxmlTabs).toEqual([{ pos: 1800, val: "center" }]);

        // 双击删除该制表位
        fireEvent.doubleClick(stops[0]);
        expect(screen.queryAllByTestId("ed-ruler-tab-stop")).toHaveLength(0);
        expect(ed.state.doc.firstChild!.attrs.ooxmlTabs).toBeNull();
      } finally {
        unmount();
      }
    } finally {
      ed.destroy();
    }
  });

  it("cjkTypography 解析度量兼容字体栈并精确检测连续中文标点压缩点", async () => {
    const {
      resolveMetricCompatibleFontStack,
      findCjkPunctuationCompressions,
    } = await import("../../documentLayout/cjkTypography");

    expect(resolveMetricCompatibleFontStack("Calibri")).toContain("Carlito");
    expect(resolveMetricCompatibleFontStack("宋体")).toContain("Songti SC");
    expect(resolveMetricCompatibleFontStack("DengXian")).toContain("PingFang SC");

    const compressions = findCjkPunctuationCompressions("测试（《标题》），结束。");
    expect(compressions).toEqual([
      { index: 2, char: "（", shrinkEm: 0.5 },
      { index: 6, char: "》", shrinkEm: 0.5 },
      { index: 7, char: "）", shrinkEm: 0.5 },
    ]);
  });
});

// covers: BR-ED-DATA-003
describe("DOCX 2.0 Phase 4b: 页眉/页脚快捷域插入与对齐切换", () => {
  it("HeaderFooterInlineBar 支持快捷插入 {PAGE}/{NUMPAGES}/{DATE} 域并提交对齐方式", async () => {
    const { HeaderFooterInlineBar } = await import("./HeaderFooterInlineBar");
    const onCommit = vi.fn();
    const onClose = vi.fn();

    render(
      <HeaderFooterInlineBar
        kind="header"
        pageNumber={2}
        initialText="机密文档"
        editable={true}
        showPageNumber={true}
        onCommit={onCommit}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "页眉居中" }));
    fireEvent.click(screen.getByRole("button", { name: "+页码" }));
    fireEvent.click(screen.getByRole("button", { name: "+总页数" }));
    fireEvent.click(screen.getByRole("button", { name: "完成" }));

    expect(onCommit).toHaveBeenCalledWith({
      text: "机密文档 {PAGE} {NUMPAGES}",
      showPageNumber: true,
      align: "center",
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003
describe("DOCX 2.0 Phase 6b: NotesEditorPanel 脚注与尾注交互面板", () => {
  it("支持脚注/尾注切换、新增、行内修改与删除，并同步记录至 v2SessionStore noteOverrides", async () => {
    const { NotesEditorPanel } = await import("./NotesEditorPanel");
    const {
      clearDocxV2Session,
      peekDocxV2PatchOptions,
      setDocxV2BaseSession,
    } = await import("../../docxEngine/index");

    const relPath = "notes-ui.draft.docx";
    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b, 3, 4]), null);
    const onDirty = vi.fn();
    const onClose = vi.fn();

    try {
      render(
        <NotesEditorPanel
          relPath={relPath}
          initialNotes={{
            footnote: [{ id: "1", text: "已有脚注 1" }],
            endnote: [],
          }}
          onDirty={onDirty}
          onClose={onClose}
        />,
      );

      // 修改已有脚注 1
      const editInput = screen.getByLabelText("脚注 1 内容") as HTMLInputElement;
      fireEvent.change(editInput, { target: { value: "修订后脚注 1" } });
      fireEvent.click(screen.getByRole("button", { name: "更新" }));

      // 新增脚注 2
      const addInput = screen.getByLabelText("新增脚注内容") as HTMLInputElement;
      fireEvent.change(addInput, { target: { value: "新增脚注 2" } });
      fireEvent.click(screen.getByRole("button", { name: "添加脚注" }));
      expect(screen.getByTestId("ed-note-item-2")).toBeTruthy();

      // 删除脚注 1
      fireEvent.click(screen.getByRole("button", { name: "删除脚注 1" }));
      expect(screen.queryByTestId("ed-note-item-1")).toBeNull();

      // 切换尾注并新增一条尾注
      fireEvent.click(screen.getByRole("tab", { name: "尾注 (0)" }));
      const addEndInput = screen.getByLabelText("新增尾注内容") as HTMLInputElement;
      fireEvent.change(addEndInput, { target: { value: "首条尾注说明" } });
      fireEvent.click(screen.getByRole("button", { name: "添加尾注" }));

      const opts = peekDocxV2PatchOptions(relPath);
      expect(opts?.noteOverrides?.footnote?.upsert).toEqual([
        { id: "1", text: "修订后脚注 1" },
        { id: "2", text: "新增脚注 2" },
      ]);
      expect(opts?.noteOverrides?.footnote?.deleteIds).toEqual(["1"]);
      expect(opts?.noteOverrides?.endnote?.upsert).toEqual([
        { id: "1", text: "首条尾注说明" },
      ]);
      expect(onDirty).toHaveBeenCalledTimes(4);

      // Esc 快捷关闭
      fireEvent.keyDown(screen.getByTestId("ed-notes-panel"), { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("NotesEditorPanel 收到 focusedNote 时自动切换到对应脚注/尾注标签并高亮目标条目", async () => {
    const { NotesEditorPanel } = await import("./NotesEditorPanel");
    const { clearDocxV2Session } = await import("../../docxEngine/index");
    const relPath = "notes-panel-focus-test.docx";
    clearDocxV2Session(relPath);
    try {
      const { rerender } = render(
        <NotesEditorPanel
          relPath={relPath}
          initialNotes={{
            footnote: [{ id: "1", text: "脚注一" }],
            endnote: [{ id: "2", text: "尾注二" }],
          }}
          focusedNote={{ kind: "endnote", id: "2" }}
          onClose={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "尾注 (1)" }).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByTestId("ed-note-item-2").className).toContain("is-focused");

      rerender(
        <NotesEditorPanel
          relPath={relPath}
          initialNotes={{
            footnote: [{ id: "1", text: "脚注一" }],
            endnote: [{ id: "2", text: "尾注二" }],
          }}
          focusedNote={{ kind: "footnote", id: "1" }}
          onClose={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "脚注 (1)" }).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByTestId("ed-note-item-1").className).toContain("is-focused");
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("EditorToolbar 批注已迁出顶部 Ribbon 且不占用顶栏快捷入口，外部点击不自动关闭独立侧边栏", async () => {
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>测试正文</p>",
    });
    const onOpenCommentsPanel = vi.fn();
    try {
      render(
        <div>
          <EditorToolbar
            editor={editor}
            zoom={1}
            onZoomIn={vi.fn()}
            onZoomOut={vi.fn()}
            onZoomReset={vi.fn()}
            editFormat="html"
            paper="A4"
            onOpenCommentsPanel={onOpenCommentsPanel}
            commentsPanelOpen={true}
          />
          <div data-testid="outside-doc-area">正文区域</div>
        </div>,
      );

      // 不再在顶部 Ribbon 生成「批注」临时标签，也不在顶栏右侧放置快捷入口按钮
      expect(screen.queryByRole("tab", { name: "批注" })).toBeNull();
      expect(screen.queryByRole("button", { name: "批注侧边栏" })).toBeNull();

      // 点击正文区域不会自动触发关闭独立侧边栏
      fireEvent.pointerDown(screen.getByTestId("outside-doc-area"));
      expect(onOpenCommentsPanel).not.toHaveBeenCalled();

      // 通过审阅 Tab 中的「批注侧栏」按钮手动切换
      fireEvent.click(screen.getByRole("tab", { name: "审阅" }));
      fireEvent.click(screen.getByRole("button", { name: /关闭文档批注侧边栏/ }));
      expect(onOpenCommentsPanel).toHaveBeenCalledTimes(1);
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-ED-DATA-003, BR-ED-DATA-007
describe("DOCX2-TOOLBAR-P0-P1-01: P0+P1 工具栏能力补齐", () => {
  it("DOCUMENT_THEMES 与 applyDocumentThemeToEditor 将主题样式同步写入段落/标题并登记 styleOverrides", async () => {
    const {
      DOCUMENT_THEMES,
      applyDocumentThemeToEditor,
      clearDocxV2Session,
      peekDocxV2PatchOptions,
      setDocxV2BaseSession,
    } = await import("../../docxEngine/index");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    expect(Object.values(DOCUMENT_THEMES).map((t) => t.id)).toEqual([
      "official_cn",
      "academic",
      "business",
      "minimal",
    ]);

    const relPath = "theme-apply.docx";
    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b, 3, 4]), null);
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<h1>标题一</h1><p>正文段落</p>",
    });

    try {
      const updated = applyDocumentThemeToEditor(editor, "official_cn", relPath);
      expect(updated).toBeGreaterThanOrEqual(2);
      const opts = peekDocxV2PatchOptions(relPath);
      expect(opts?.styleOverrides?.Normal?.fontFamily).toBe("FangSong");
      expect(opts?.styleOverrides?.Heading1?.fontFamily).toBe("SimHei");
    } finally {
      editor.destroy();
      clearDocxV2Session(relPath);
    }
  });

  it("NotesEditorPanel 新增脚注时触发 onInsertAnchor 回插正文上标锚点", async () => {
    const { NotesEditorPanel } = await import("./NotesEditorPanel");
    const { clearDocxV2Session, setDocxV2BaseSession } = await import("../../docxEngine/index");

    const relPath = "notes-anchor.docx";
    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b, 3, 4]), null);
    const onInsertAnchor = vi.fn();

    try {
      render(
        <NotesEditorPanel
          relPath={relPath}
          initialNotes={{ footnote: [], endnote: [] }}
          onInsertAnchor={onInsertAnchor}
          onClose={vi.fn()}
        />,
      );
      const addInput = screen.getByLabelText("新增脚注内容") as HTMLInputElement;
      fireEvent.change(addInput, { target: { value: "引用出处 A" } });
      fireEvent.click(screen.getByRole("button", { name: "添加脚注" }));
      expect(onInsertAnchor).toHaveBeenCalledWith("1", "footnote");
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("HorizontalRuler Shift+Click 制表位依次切换前导符 none→dot→hyphen→underscore", async () => {
    const { HorizontalRuler } = await import("./HorizontalRuler");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>目录条目</p>",
    });

    try {
      const firstPara = editor.state.doc.firstChild!;
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(0, undefined, {
          ...firstPara.attrs,
          ooxmlTabs: [{ pos: 2880, val: "right", leader: "none" }],
        }),
      );
      editor.commands.setTextSelection(2);

      const { rerender } = render(<HorizontalRuler editor={editor} width={794} marginX={96} />);
      const tabBtn = screen.getByTestId("ed-ruler-tab-stop");
      expect(tabBtn.getAttribute("data-tab-leader")).toBe("none");

      fireEvent.click(tabBtn, { shiftKey: true });
      rerender(<HorizontalRuler editor={editor} width={794} marginX={96} />);
      expect(screen.getByTestId("ed-ruler-tab-stop").getAttribute("data-tab-leader")).toBe("dot");

      fireEvent.click(screen.getByTestId("ed-ruler-tab-stop"), { shiftKey: true });
      rerender(<HorizontalRuler editor={editor} width={794} marginX={96} />);
      expect(screen.getByTestId("ed-ruler-tab-stop").getAttribute("data-tab-leader")).toBe("hyphen");
    } finally {
      editor.destroy();
    }
  });

  it("ObjectPropertiesPanel 表格属性支持均分列宽、垂直对齐与表头跨页重复", async () => {
    const { ObjectPropertiesPanel } = await import("./ObjectPropertiesPanel");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tr><th>列1</th><th>列2</th></tr><tr><td>A</td><td>B</td></tr></table>",
    });

    try {
      let tablePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "table") {
          tablePos = pos;
          return false;
        }
        return true;
      });
      expect(tablePos).toBeGreaterThanOrEqual(0);

      render(<ObjectPropertiesPanel editor={editor} pos={tablePos} onClose={vi.fn()} />);
      const vAlignSelect = screen.getByLabelText("单元格垂直对齐") as HTMLSelectElement;
      fireEvent.change(vAlignSelect, { target: { value: "center" } });
      const repeatToggle = screen.getByLabelText("表头跨页重复") as HTMLInputElement;
      fireEvent.click(repeatToggle);
      fireEvent.click(screen.getByRole("button", { name: "均分列宽" }));
      fireEvent.click(screen.getByRole("button", { name: "应用表格设置" }));

      const updatedTable = editor.state.doc.nodeAt(tablePos);
      expect(updatedTable?.firstChild?.attrs?.repeatHeader).toBe(true);
      const firstCell = updatedTable?.firstChild?.firstChild;
      expect(firstCell?.attrs?.ooxmlVAlign).toBe("center");
      expect(Array.isArray(firstCell?.attrs?.colwidth)).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  it("EditorToolbar 暴露文档主题、段落分页控制、空白页/分隔线、文档质检、专注模式，且不再渲染横滚箭头", async () => {
    const { EditorToolbar } = await import("./EditorToolbar");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>段落正文</p>",
    });
    const onToggleFocusMode = vi.fn();

    try {
      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          paper="A4"
          orientation="portrait"
          editFormat="html"
          focusMode={false}
          onToggleFocusMode={onToggleFocusMode}
        />,
      );

      // 开始 Tab：文档主题 + 段落分页控制；工具栏不再渲染左右横滚箭头
      fireEvent.click(screen.getByRole("tab", { name: "开始" }));
      expect(screen.queryByLabelText("向左滚动工具栏")).toBeNull();
      expect(screen.queryByLabelText("向右滚动工具栏")).toBeNull();
      expect(screen.getAllByLabelText("文档主题")[0]).toBeTruthy();
      const spacingSummary = screen.getAllByLabelText("段落间距 / 边框")[0];
      const detailsEl = spacingSummary.closest("details");
      if (detailsEl) detailsEl.open = true;
      expect(screen.getByTitle(/与下段同页/)).toBeTruthy();
      expect(screen.getByTitle(/段中不分页/)).toBeTruthy();
      expect(screen.getByTitle(/段前分页/)).toBeTruthy();

      // 插入 Tab：空白页 + 分隔线
      fireEvent.click(screen.getByRole("tab", { name: "插入" }));
      expect(screen.getByRole("button", { name: "插入空白页（前后各插分页符）" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "插入水平分隔线" })).toBeTruthy();

      // 审阅 Tab：已移除文档质检入口
      fireEvent.click(screen.getByRole("tab", { name: "审阅" }));
      expect(screen.queryByRole("button", { name: /文档 8 项结构与排版质检/ })).toBeNull();

      // 视图 Tab：专注模式
      fireEvent.click(screen.getByRole("tab", { name: "视图" }));
      fireEvent.click(screen.getByRole("button", { name: /进入专注写作模式/ }));
      expect(onToggleFocusMode).toHaveBeenCalledTimes(1);
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003, BR-ED-DATA-007
describe("DOCX2-TOOLBAR-P2-01: P2 表格预设/题注/编号/中西文混排/页眉模板与批注面板", () => {
  it("ObjectPropertiesPanel 支持表格预设样式（斑马纹+跨页表头）与拆分单元格入口", async () => {
    const { ObjectPropertiesPanel, applyTableStylePresetToEditor } = await import("./ObjectPropertiesPanel");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<table><tr><th>列1</th><th>列2</th></tr><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>",
    });

    try {
      let tablePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "table") {
          tablePos = pos;
          return false;
        }
        return true;
      });
      expect(tablePos).toBeGreaterThanOrEqual(0);

      render(<ObjectPropertiesPanel editor={editor} pos={tablePos} onClose={vi.fn()} />);
      expect(screen.getByLabelText("表格预设样式")).toBeTruthy();
      expect(screen.getByRole("button", { name: "拆分单元格" })).toBeTruthy();

      const applied = applyTableStylePresetToEditor(editor, tablePos, "zebra_blue");
      expect(applied).toBe(true);
      const tbl = editor.state.doc.nodeAt(tablePos);
      expect(tbl?.attrs?.borderStyle).toBe("grid");
      expect(tbl?.firstChild?.attrs?.repeatHeader).toBe(true);
      expect(tbl?.firstChild?.firstChild?.attrs?.backgroundColor).toBe("#DBEAFE");
      expect(tbl?.child(1)?.firstChild?.attrs?.backgroundColor).toBe("#F8FAFC");
    } finally {
      editor.destroy();
    }
  });

  it("EditorToolbar 暴露中西文混排字体、有序编号样式、图/表自动题注、页眉页脚模板与批注入口", async () => {
    const { EditorToolbar } = await import("./EditorToolbar");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>图 1：已有示意</p><p>正文内容</p>",
    });
    const onUpdatePageSetup = vi.fn();
    const onOpenCommentsPanel = vi.fn();
    const onNewComment = vi.fn();

    try {
      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          paper="A4"
          orientation="portrait"
          editFormat="html"
          onUpdatePageSetup={onUpdatePageSetup}
          onOpenCommentsPanel={onOpenCommentsPanel}
          onNewComment={onNewComment}
        />,
      );

      // 顶栏不渲染批注快捷入口
      expect(screen.queryByRole("button", { name: "批注侧边栏" })).toBeNull();

      // 开始 Tab：文档主题大按钮（合并原混排入口）+ 有序列表分裂编号样式
      fireEvent.click(screen.getByRole("tab", { name: "开始" }));
      expect(screen.getAllByLabelText("文档主题")[0]).toBeTruthy();
      fireEvent.click(screen.getByTitle("编号样式 I, II, III"));
      expect(editor.isActive("orderedList")).toBe(true);
      expect(editor.getAttributes("orderedList").type).toBe("I");

      // 插入 Tab：图题注自动递增至 图 2 + 统一用词「插入批注」（非「插入注释」）
      fireEvent.click(screen.getByRole("tab", { name: "插入" }));
      const captionSummary = screen.getAllByLabelText("插入自动编号题注")[0];
      const capDetails = captionSummary.closest("details");
      if (capDetails) capDetails.open = true;
      fireEvent.click(screen.getByTitle(/插入图题注/));
      expect(editor.getText()).toContain("图 2：");
      expect(screen.queryByText("插入注释")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /插入批注/ }));
      expect(onNewComment).toHaveBeenCalledTimes(1);

      // 页面 Tab：通过「页眉页脚」入口按钮进入动态工具栏并应用模板
      fireEvent.click(screen.getByRole("tab", { name: "页面" }));
      fireEvent.click(screen.getByTitle("进入页眉页脚富文本编辑模式"));
      fireEvent.click(screen.getByRole("option", { name: /套用.*公文/ }));
      expect(onUpdatePageSetup).toHaveBeenCalledWith(
        expect.objectContaining({ footerText: "- {PAGE} -", showPageNumber: true }),
      );

      // 审阅 Tab：批注分组（统一为「批注」，非「批注与注释」）与侧边栏开关
      fireEvent.click(screen.getByRole("tab", { name: "审阅" }));
      expect(screen.queryByText("批注与注释")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /打开文档批注侧边栏/ }));
      expect(onOpenCommentsPanel).toHaveBeenCalledTimes(1);
    } finally {
      editor.destroy();
    }
  }, 20_000);

  it("CommentsPanel 侧边栏支持新建/编辑/回复/筛选/搜索/文档顺序排序/解决折叠/删除同步清高亮与 Esc 关闭", async () => {
    const { CommentsPanel } = await import("./CommentsPanel");
    const { clearDocxV2Session, setDocxV2BaseSession } = await import("../../docxEngine/index");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const relPath = "comments-ui.draft.docx";
    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b, 3, 4]), null);
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>第一段待审阅内容。</p><p>第二段补充说明。</p>",
    });
    // 先在第二段添加批注，再在第一段添加批注，验证侧边栏按文档顺序排序
    editor.commands.setTextSelection({ from: 13, to: 18 });
    const onDirty = vi.fn();
    const onClose = vi.fn();

    try {
      render(
        <CommentsPanel
          relPath={relPath}
          editor={editor}
          onDirty={onDirty}
          onClose={onClose}
        />,
      );

      const input = screen.getByLabelText("新增批注内容") as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: "第二段核对口径" } });
      fireEvent.click(screen.getByRole("button", { name: "添加批注" }));
      expect(screen.getByText("第二段核对口径")).toBeTruthy();

      // 原地编辑
      fireEvent.click(screen.getByRole("button", { name: "编辑" }));
      const editBox = screen.getByLabelText("编辑批注内容") as HTMLTextAreaElement;
      fireEvent.change(editBox, { target: { value: "第二段核对数据来源" } });
      fireEvent.click(screen.getByRole("button", { name: "保存" }));
      expect(screen.getByText("第二段核对数据来源")).toBeTruthy();

      // 线程回复
      const replyInput = screen.getByLabelText("回复批注") as HTMLInputElement;
      fireEvent.change(replyInput, { target: { value: "已补充原始报表" } });
      fireEvent.click(screen.getByRole("button", { name: "回复" }));
      expect(screen.getByText("已补充原始报表")).toBeTruthy();

      // 在第一段新建第二条批注，验证按文档出现顺序排在前面
      editor.commands.setTextSelection({ from: 2, to: 6 });
      fireEvent.click(screen.getByRole("button", { name: "+ 新建" }));
      const input2 = screen.getByLabelText("新增批注内容") as HTMLTextAreaElement;
      fireEvent.change(input2, { target: { value: "第一段措辞优化" } });
      fireEvent.click(screen.getByRole("button", { name: "添加批注" }));

      const cards = screen.getAllByTestId(/^ed-comment-cmt_/);
      expect(cards).toHaveLength(2);
      expect(cards[0].textContent).toContain("第一段措辞优化");
      expect(cards[1].textContent).toContain("第二段核对数据来源");

      // 标记第一条已解决 → 自动折叠并出现重开按钮
      fireEvent.click(screen.getAllByRole("button", { name: "解决" })[0]);
      expect(screen.getByRole("button", { name: "重开" })).toBeTruthy();

      // 分段筛选：未解决 / 已解决 / 全部
      fireEvent.click(screen.getByRole("tab", { name: "未解决 (1)" }));
      expect(screen.getByText("第二段核对数据来源")).toBeTruthy();
      expect(screen.queryByText("第一段措辞优化")).toBeNull();

      fireEvent.click(screen.getByRole("tab", { name: "已解决 (1)" }));
      expect(screen.getByText("第一段措辞优化")).toBeTruthy();

      fireEvent.click(screen.getByRole("tab", { name: "全部 (2)" }));

      // 搜索过滤
      fireEvent.click(screen.getByRole("button", { name: "搜索批注" }));
      fireEvent.change(screen.getByLabelText("搜索批注内容"), { target: { value: "原始报表" } });
      expect(screen.getAllByTestId(/^ed-comment-cmt_/)).toHaveLength(1);
      expect(screen.getByText("第二段核对数据来源")).toBeTruthy();
      fireEvent.change(screen.getByLabelText("搜索批注内容"), { target: { value: "" } });

      // 删除全部批注，验证正文中的 commentIds 锚点一并清理
      fireEvent.click(screen.getByRole("button", { name: "重开" }));
      fireEvent.click(screen.getAllByRole("button", { name: "删除" })[0]);
      fireEvent.click(screen.getByRole("button", { name: "删除" }));
      expect(screen.getByText(/暂无批注/)).toBeTruthy();
      let remainingCommentMarks = 0;
      editor.state.doc.descendants((node) => {
        if (node.isText && node.marks.some((m) => m.type.name === "highlight" && m.attrs?.commentIds)) {
          remainingCommentMarks += 1;
        }
        return true;
      });
      expect(remainingCommentMarks).toBe(0);
      expect(onDirty).toHaveBeenCalled();

      fireEvent.keyDown(screen.getByTestId("ed-comments-panel"), { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      editor.destroy();
      clearDocxV2Session(relPath);
    }
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003, BR-ED-DATA-007
describe("DOCX2-DEEP-FIX-01: P0 零数据丢失守卫 / 函数图像样式与二次编辑 / 对象属性与批注落盘", () => {
  it("VULN-P0-01 + P1-04: pmToDocxPatch 对新建高级块抛出安全回退、不丢纯格式改动并落盘 word/comments.xml", async () => {
    const { patchDocxFromPmJson } = await import("../../docxEngine/index");
    const JSZip = (await import("jszip")).default;

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    );
    const origPara = '<w:p><w:r><w:t>Hello</w:t></w:r></w:p>';
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${origPara}<w:sectPr/></w:body></w:document>`,
    );
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    // 1. Phase C 零回退：新建 callout / math / 图片函数图 / 超链接 / 列表 / 图表 / 形状 / 封面 / 目录 / 受保护文本框全部原生写回 OOXML
    const tinyPngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const fnSpec = JSON.stringify({ expressions: "y = cos(x)", xMin: -5, xMax: 5 });
    const fullNative = await patchDocxFromPmJson(baseBytes, {
      type: "doc",
      content: [
        { type: "callout", attrs: { borderColor: "#2563EB", bgColor: "#EFF6FF" }, content: [{ type: "paragraph", content: [{ type: "text", text: "提示框正文" }] }] },
        { type: "paragraph", content: [{ type: "math", attrs: { latex: "E=mc^2", display: false } }] },
        {
          type: "paragraph",
          content: [{ type: "text", text: "官网链接", marks: [{ type: "link", attrs: { href: "https://example.com" } }] }],
        },
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "新列表项" }] }] }],
        },
        {
          type: "paragraph",
          content: [{ type: "image", attrs: { src: tinyPngDataUrl, alt: "函数图像", width: 320, height: 200, fnPlotSpec: fnSpec } }],
        },
        { type: "columnChart", attrs: { title: "季度营收", barColor: "#2563EB", columns: [{ label: "Q1", value: 12 }, { label: "Q2", value: 18 }] } },
        { type: "shape", attrs: { preset: "rect", width: 160, height: 90, fillColor: "#E0F2FE", strokeColor: "#0369A1", text: "图形文字" } },
        { type: "coverPage", attrs: { breakAfter: true }, content: [{ type: "coverLine", attrs: { field: "title" }, content: [{ type: "text", text: "年度报告" }] }] },
        { type: "tocBlock", attrs: { tocTitle: "目录", maxLevel: 3, entriesJson: JSON.stringify([{ text: "第一章", level: 1, page: 1 }]) } },
        { type: "protectedDocxObject", attrs: { docxProtectedKind: "textbox" }, content: [{ type: "paragraph", content: [{ type: "text", text: "新建文本框" }] }] },
      ],
    });
    const nativeZip = await JSZip.loadAsync(fullNative.bytes);
    const outDocXml = await nativeZip.file("word/document.xml")!.async("string");
    const outRelsXml = await nativeZip.file("word/_rels/document.xml.rels")!.async("string");
    const outCtXml = await nativeZip.file("[Content_Types].xml")!.async("string");
    expect(outDocXml).toContain("提示框正文");
    expect(outDocXml).toContain("<m:oMath");
    expect(outDocXml).toContain("<w:hyperlink");
    expect(outDocXml).toContain("<w:numPr>");
    expect(outDocXml).toContain("wp:docPr");
    expect(outDocXml).toContain("[fnplot:");
    expect(outDocXml).toContain("<c:chart");
    expect(outDocXml).toContain("v:shape");
    expect(outDocXml).toContain("Cover Pages");
    expect(outDocXml).toContain("Table of Contents");
    expect(outDocXml).toContain("新建文本框");
    expect(nativeZip.file("word/media/image_v2_1.png")).toBeTruthy();
    expect(nativeZip.file("word/charts/chart_v2_1.xml")).toBeTruthy();
    expect(nativeZip.file("word/numbering.xml")).toBeTruthy();
    expect(outRelsXml).toContain("https://example.com");
    expect(outRelsXml).toContain("media/image_v2_1.png");
    expect(outRelsXml).toContain("charts/chart_v2_1.xml");
    expect(outCtXml).toContain('Extension="png"');
    expect(outCtXml).toContain("/word/charts/chart_v2_1.xml");
    expect(outCtXml).toContain("/word/numbering.xml");

    // 1b. 零 HTML 往返闭环：parseDocx → docxModelToPmJson 自动恢复函数图 fnPlotSpec
    const { parseDocx, docxModelToPmJson } = await import("../../docxEngine/index");
    const reparsed = await parseDocx(fullNative.bytes);
    const { doc: reparsedPm } = docxModelToPmJson(reparsed);
    expect(JSON.stringify(reparsedPm)).toContain("y = cos(x)");

    // 2. 仅改格式（加粗）不改文字 + 新增分隔线 + 批注落盘 word/comments.xml
    const res = await patchDocxFromPmJson(
      baseBytes,
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { docxIndex: "0", ooxmlOriginalXml: origPara },
            content: [{ type: "text", text: "Hello", marks: [{ type: "bold" }] }],
          },
          { type: "horizontalRule", attrs: { dataPageBreak: "1" } },
        ],
      },
      {
        comments: [
          {
            id: "cmt_1",
            author: "审阅者",
            text: "请核实数据",
            quote: "Hello",
            blockId: null,
            resolved: false,
            createdAt: "2026-11-26 02:00",
          },
        ],
      },
    );
    const outZip = await JSZip.loadAsync(res.bytes);
    const outDoc = await outZip.file("word/document.xml")!.async("string");
    expect(outDoc).toContain("<w:b/>");
    expect(outDoc).toContain('w:type="page"');
    const commentsXml = await outZip.file("word/comments.xml")?.async("string");
    expect(commentsXml).toContain("请核实数据");
  });

  it("VULN-P0-02: 函数图像支持颜色/线条粗细/网格线/标题样式及二次编辑模式", async () => {
    const plotModule = await import("../../services/edFunctionPlot");
    const { FunctionPlotDialog } = await import("./FunctionPlotDialog");

    // CSP 回归：关闭态不得提前执行函数图像编译器（两个实例会各产生一条 eval 拦截）。
    const buildSpy = vi.spyOn(plotModule, "buildFunctionPlotSvg");
    const openProbe = render(
      <FunctionPlotDialog open onClose={vi.fn()} onInsert={vi.fn()} />,
    );
    expect(buildSpy).toHaveBeenCalled();
    openProbe.unmount();
    buildSpy.mockClear();
    const closed = render(
      <FunctionPlotDialog open={false} onClose={vi.fn()} onInsert={vi.fn()} />,
    );
    expect(buildSpy).not.toHaveBeenCalled();
    closed.unmount();
    buildSpy.mockRestore();

    const { buildFunctionPlotSvg } = plotModule;
    const svg = buildFunctionPlotSvg({
      expressions: ["sin(x) * 3"],
      xMin: -6,
      xMax: 6,
      strokeColor: "#DC2626",
      strokeWidth: 3.5,
      showGrid: false,
      title: "正弦波测试",
    });
    expect(svg).toContain('stroke="#DC2626"');
    expect(svg).toContain('stroke-width="3.5"');
    expect(svg).toContain("正弦波测试");
    expect(svg).not.toContain('stroke="#E5E7EB"');

    const onInsert = vi.fn();
    render(
      <FunctionPlotDialog
        open={true}
        onClose={vi.fn()}
        onInsert={onInsert}
        initialSpec={{
          expressions: "cos(x)",
          xMin: "-3",
          xMax: "3",
          yMin: "",
          yMax: "",
          strokeColor: "#15803D",
          strokeWidth: 3,
          showGrid: true,
          title: "余弦曲线",
        }}
      />,
    );
    expect(screen.getByText("编辑函数图像")).toBeTruthy();
    expect(screen.getByLabelText("曲线颜色")).toBeTruthy();
    expect(screen.getByLabelText("线条粗细")).toBeTruthy();
    expect(screen.getByRole("button", { name: "更新图像" })).toBeTruthy();
  });

  it("VULN-P1-02/03: ObjectPropertiesPanel 支持柱状图/提示框/文本框/形状线粗与文字属性编辑", async () => {
    const { ObjectPropertiesPanel } = await import("./ObjectPropertiesPanel");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          { type: "columnChart" },
          {
            type: "callout",
            attrs: { borderColor: "#2563EB", bgColor: "#EFF6FF" },
            content: [{ type: "paragraph", content: [{ type: "text", text: "提示" }] }],
          },
        ],
      },
    });

    try {
      let chartPos = -1;
      let calloutPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "columnChart") chartPos = pos;
        if (node.type.name === "callout") calloutPos = pos;
      });
      expect(chartPos).toBeGreaterThanOrEqual(0);
      expect(calloutPos).toBeGreaterThanOrEqual(0);

      const { rerender } = render(<ObjectPropertiesPanel editor={editor} pos={chartPos} onClose={vi.fn()} />);
      fireEvent.change(screen.getByLabelText("图表标题"), { target: { value: "季度营收" } });
      fireEvent.change(screen.getByLabelText("柱子颜色"), { target: { value: "#dc2626" } });
      fireEvent.click(screen.getByRole("button", { name: "应用图表样式" }));
      expect(editor.state.doc.nodeAt(chartPos)?.attrs?.title).toBe("季度营收");
      expect(editor.state.doc.nodeAt(chartPos)?.attrs?.barColor).toBe("#dc2626");

      rerender(<ObjectPropertiesPanel editor={editor} pos={calloutPos} onClose={vi.fn()} />);
      fireEvent.change(screen.getByLabelText("提示框边框颜色"), { target: { value: "#16a34a" } });
      fireEvent.click(screen.getByRole("button", { name: "应用提示框样式" }));
      expect(editor.state.doc.nodeAt(calloutPos)?.attrs?.borderColor).toBe("#16a34a");
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-ED-DATA-003, BR-ED-DATA-007
describe("DOCX2-OBJECT-INTERACTION-FIX-01: 对象选中/浮动栏/函数往返/整表交互回归", () => {
  it("BUG-OBJ-01: encodeFnPlotAlt / decodeFnPlotSpecFromAlt 通过 alt 持久化往返并被 ResizableImage parseHTML 还原", async () => {
    const { encodeFnPlotAlt, decodeFnPlotSpecFromAlt } = await import("./extensions/ResizableImage");
    const specJson = JSON.stringify({
      expressions: "cos(x) * 2",
      xMin: "-5",
      xMax: "5",
      strokeColor: "#dc2626",
      strokeWidth: 3,
    });
    const encoded = encodeFnPlotAlt("余弦曲线", specJson);
    expect(encoded).toContain("[fnplot:");
    expect(decodeFnPlotSpecFromAlt(encoded)).toBe(specJson);
    // 二次编码不叠加重复后缀
    expect(encodeFnPlotAlt(encoded, specJson)).toBe(encoded);

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: `<p><img src="data:image/png;base64,AA==" alt='${encoded.replace(/'/g, "&apos;")}' width="480" /></p>`,
    });
    try {
      let restoredSpec: string | null = null;
      ed.state.doc.descendants((node) => {
        if (node.type.name === "image") restoredSpec = node.attrs.fnPlotSpec as string | null;
      });
      expect(restoredSpec).toBe(specJson);
    } finally {
      ed.destroy();
    }
  });

  it("BUG-OBJ-02/05/06: objectToolbarModel 在柱状图 NodeSelection、提示框与新建文本框光标内均返回可编辑浮动栏模型", async () => {
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { objectToolbarModel } = await import("./extensions/ObjectSelection");

    const ed = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          { type: "columnChart" },
          {
            type: "callout",
            attrs: { borderColor: "#2563EB", bgColor: "#EFF6FF" },
            content: [{ type: "paragraph", content: [{ type: "text", text: "提示正文" }] }],
          },
          {
            type: "protectedDocxObject",
            attrs: {
              docxProtected: "1",
              docxProtectedKind: "textbox",
              binderAuthored: "1",
              editLayout: "1",
              fallback: "",
              paperStyle: "width:240pt; min-height:96pt",
            },
            content: [
              {
                type: "protectedDocxLine",
                content: [
                  {
                    type: "protectedDocxRun",
                    attrs: { slot: 0 },
                    content: [{ type: "text", text: "文本框正文" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    try {
      let chartPos = -1;
      let calloutTextPos = -1;
      let textboxTextPos = -1;
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === "columnChart") chartPos = pos;
        if (node.isText && node.text === "提示正文") calloutTextPos = pos + 1;
        if (node.isText && node.text === "文本框正文") textboxTextPos = pos + 1;
      });

      // 1) 柱状图 NodeSelection
      ed.view.dispatch(ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, chartPos)));
      const chartModel = objectToolbarModel(ed.state);
      expect(chartModel?.kind).toBe("columnChart");
      expect(chartModel?.readOnly).toBe(false);
      expect(chartModel?.actions.map((a) => a.id)).toContain("properties");

      // 2) 光标落入提示框内
      ed.commands.setTextSelection(calloutTextPos);
      const calloutModel = objectToolbarModel(ed.state);
      expect(calloutModel?.kind).toBe("callout");
      expect(calloutModel?.readOnly).toBe(false);
      expect(calloutModel?.actions.map((a) => a.id)).toContain("properties");

      // 3) 光标落入新建文本框内
      ed.commands.setTextSelection(textboxTextPos);
      const textboxModel = objectToolbarModel(ed.state);
      expect(textboxModel?.kind).toBe("protectedDocxObject");
      expect(textboxModel?.readOnly).toBe(false);
      expect(textboxModel?.actions.map((a) => a.id)).toContain("properties");
    } finally {
      ed.destroy();
    }
  });

  it("BUG-OBJ-07: TableMoveControls 渲染整表与拖表控件，点击整表选中全部单元格且保持 activeTableSnapshot 有效", async () => {
    const { CellSelection } = await import("@tiptap/pm/tables");
    const { activeTableSnapshot: realActiveTableSnapshot } = await vi.importActual<
      typeof import("../../services/edTableOps")
    >("../../services/edTableOps");

    const host = document.createElement("div");
    document.body.appendChild(host);
    const ed = new CoreEditor({
      element: host,
      extensions: buildEditorExtensions(),
      content: '<p>前段</p><table data-table-id="t-1"><tbody><tr><td><p>甲</p></td><td><p>乙</p></td></tr></tbody></table><p>后段</p>',
    });
    try {
      let cellTextPos = -1;
      ed.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "甲") cellTextPos = pos + 1;
      });
      ed.commands.setTextSelection(cellTextPos);

      const { unmount } = render(<TableMoveControls editor={ed as never} enabled={true} />);
      try {
        expect(screen.getByRole("button", { name: "全选或拖动表格" })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "更多表格操作" }));
        const selectAllBtn = screen.getByRole("menuitem", { name: "选中整个表格" });
        expect(selectAllBtn).toBeTruthy();

        fireEvent.click(selectAllBtn);
        expect(ed.state.selection instanceof CellSelection).toBe(true);
        const cellSel = ed.state.selection as InstanceType<typeof CellSelection>;
        expect(cellSel.$anchorCell.pos).not.toBe(cellSel.$headCell.pos);
        expect(realActiveTableSnapshot(ed as never)?.rows).toBe(1);
      } finally {
        unmount();
      }
    } finally {
      ed.destroy();
      host.remove();
    }
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003
describe("DOCX2-NATIVE-PARITY-RESTORE-01: HTML 剔除并轨后原生链路全元素双向往返补齐", () => {
  it("柱状图/形状/可编辑文本框/公式/提示框/封面/目录/分页符/分隔线全原生写回并无损解码还原，且跳过 Section properties", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../docxEngine/pmToDocxPatch");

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
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>初始段落</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>',
    );
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "coverPage",
          attrs: { owned: true, breakAfter: true },
          content: [
            { type: "coverLine", attrs: { field: "title", editable: true }, content: [{ type: "text", text: "年度报告" }] },
            { type: "coverLine", attrs: { field: "subtitle", editable: true }, content: [{ type: "text", text: "原生链路验收" }] },
          ],
        },
        {
          type: "tocBlock",
          attrs: { tocTitle: "文章目录", maxLevel: 3, entriesJson: JSON.stringify([{ text: "第一章", level: 1, page: "1" }]) },
        },
        {
          type: "columnChart",
          attrs: {
            title: "季度营收",
            barColor: "#DC2626",
            columns: [{ label: "一月", value: "10" }, { label: "二月", value: "25" }],
          },
        },
        {
          type: "shape",
          attrs: {
            preset: "roundRect",
            anchor: "inline",
            width: 200,
            height: 110,
            rotation: 15,
            fillColor: "#FEF3C7",
            strokeColor: "#D97706",
            strokeWidthPx: 2,
            text: "核心流程",
          },
        },
        {
          type: "protectedDocxObject",
          attrs: {
            docxProtected: "1",
            docxProtectedKind: "textbox",
            binderAuthored: "1",
            editLayout: "1",
            paperStyle: "width:260pt; min-height:80pt",
          },
          content: [
            {
              type: "protectedDocxLine",
              content: [{ type: "protectedDocxRun", attrs: { slot: 0 }, content: [{ type: "text", text: "文本框第一行" }] }],
            },
          ],
        },
        {
          type: "callout",
          attrs: { borderColor: "#16A34A", bgColor: "#F0FDF4" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "绿框重点提示" }] }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "公式：" },
            { type: "math", attrs: { latex: "x^2 + 1", display: false } },
          ],
        },
        { type: "horizontalRule", attrs: { dataPageBreak: "1" } },
        { type: "horizontalRule" },
      ],
    };

    // 1) 原生写回
    const patched = await patchDocxFromPmJson(baseBytes, pmDoc);
    // 2) 原生重开解码
    const reparsed = await parseDocx(patched.bytes);
    const { doc: reopened } = docxModelToPmJson(reparsed);
    const nodes = reopened.content ?? [];

    // 绝不渲染 Section properties 黄色占位框
    expect(nodes.some((n) => n.attrs?.docxProtectedKind === "Section properties")).toBe(false);

    // 封面、目录、柱状图、形状、可编辑文本框、提示框、公式、分页符、分隔线全部还原
    const cover = nodes.find((n) => n.type === "coverPage");
    expect(cover?.content?.[0]?.content?.[0]?.text).toBe("年度报告");

    const toc = nodes.find((n) => n.type === "tocBlock");
    expect(toc?.attrs?.tocTitle).toBe("文章目录");

    const chart = nodes.find((n) => n.type === "columnChart");
    expect(chart?.attrs?.title).toBe("季度营收");
    expect(chart?.attrs?.barColor).toBe("#DC2626");
    expect(chart?.attrs?.columns).toEqual([{ label: "一月", value: "10" }, { label: "二月", value: "25" }]);

    const shape = nodes.find((n) => n.type === "shape");
    expect(shape?.attrs?.preset).toBe("roundRect");
    expect(shape?.attrs?.width).toBe(200);
    expect(shape?.attrs?.rotation).toBe(15);
    expect(shape?.attrs?.text).toBe("核心流程");

    const tb = nodes.find((n) => n.type === "protectedDocxObject" && n.attrs?.docxProtectedKind === "textbox");
    expect(tb?.attrs?.editLayout).toBe("1");
    expect(tb?.attrs?.binderAuthored).toBe("1");
    expect(tb?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe("文本框第一行");

    const callout = nodes.find((n) => n.type === "callout");
    expect(callout?.attrs?.borderColor).toBe("#16A34A");
    expect(callout?.attrs?.bgColor).toBe("#F0FDF4");

    const mathPara = nodes.find((n) => n.type === "paragraph" && n.content?.some((c) => c.type === "math"));
    expect(mathPara?.content?.find((c) => c.type === "math")?.attrs?.latex).toContain("x");

    expect(nodes.some((n) => n.type === "horizontalRule" && n.attrs?.dataPageBreak === "1")).toBe(true);
    expect(nodes.some((n) => n.type === "horizontalRule" && !n.attrs?.dataPageBreak)).toBe(true);

    // 3) 二次编辑重开后的柱状图与文本框再保存，修改绝不被 origXml 吞掉
    const editedDoc = structuredClone(reopened);
    const editedChart = (editedDoc.content ?? []).find((n) => n.type === "columnChart");
    if (editedChart?.attrs) {
      editedChart.attrs.columns = [{ label: "一月", value: "99" }];
    }
    const editedTb = (editedDoc.content ?? []).find((n) => n.type === "protectedDocxObject" && n.attrs?.docxProtectedKind === "textbox");
    if (editedTb?.content?.[0]?.content?.[0]?.content?.[0]) {
      editedTb.content[0].content[0].content[0].text = "文本框已修改";
    }
    const patched2 = await patchDocxFromPmJson(patched.bytes, editedDoc);
    const reopened2 = docxModelToPmJson(await parseDocx(patched2.bytes)).doc;
    const chart2 = (reopened2.content ?? []).find((n) => n.type === "columnChart");
    const tb2 = (reopened2.content ?? []).find((n) => n.type === "protectedDocxObject" && n.attrs?.docxProtectedKind === "textbox");
    expect(chart2?.attrs?.columns).toEqual([{ label: "一月", value: "99" }]);
    expect(tb2?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe("文本框已修改");
  });

  it("DOCX2-AUDIT2-FIX-01: pageSetup（横向/Letter/页边距）原生写回 <w:sectPr>，且 v2SessionStore 冷开批注不误标脏、修改后才标脏", async () => {
    const JSZip = (await import("jszip")).default;
    const { patchDocxFromPmJson } = await import("../../docxEngine/pmToDocxPatch");
    const {
      clearDocxV2Session,
      getDocxV2Comments,
      peekDocxV2PatchOptions,
      setDocxV2BaseSession,
      upsertDocxV2Comment,
    } = await import("../../docxEngine/v2SessionStore");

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
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>页设测试</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>',
    );
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    // 1) pageSetup 写回横向 Letter + 20mm 边距
    const patched = await patchDocxFromPmJson(
      baseBytes,
      { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "页设测试" }] }] },
      {
        pageSetup: {
          paperSize: "Letter",
          orientation: "landscape",
          marginTopMm: 20,
          marginRightMm: 20,
          marginBottomMm: 20,
          marginLeftMm: 20,
        },
      },
    );
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain('<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>');
    expect(outXml).toContain('w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"');

    // 2) v2SessionStore 冷开灌入已有批注不触发 commentsDirty，新增后才触发
    const rel = "audit2-comments.draft.docx";
    clearDocxV2Session(rel);
    setDocxV2BaseSession(rel, baseBytes, null, [
      { id: "c1", author: "A", text: "旧批注", quote: "", blockId: null, resolved: false, createdAt: "2026-11-26" },
    ]);
    expect(getDocxV2Comments(rel)).toHaveLength(1);
    expect(peekDocxV2PatchOptions(rel)).toBeUndefined();
    upsertDocxV2Comment(rel, {
      id: "c2",
      author: "B",
      text: "新批注",
      quote: "",
      blockId: null,
      resolved: false,
      createdAt: "2026-11-26",
    });
    expect(peekDocxV2PatchOptions(rel)?.comments?.map((c) => c.id)).toEqual(["c1", "c2"]);
    clearDocxV2Session(rel);
  });

  // covers: BR-DOC-DATA-002, BR-ED-DATA-003
  it("Phase 1.3 底座往返：visualKind/visualSpec、制表符/软换行与 codeBlock 经 OOXML 写回重开无损保留", async () => {
    const JSZip = (await import("jszip")).default;
    const { parseDocx } = await import("../../docxEngine/parse");
    const { docxModelToPmJson } = await import("../../docxEngine/docxToPmJson");
    const { patchDocxFromPmJson } = await import("../../docxEngine/pmToDocxPatch");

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
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>初始</w:t></w:r></w:p></w:body></w:document>',
    );
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    // 1x1 透明 PNG
    const tinyPngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const mermaidSpec = "flowchart LR\n  A[需求] --> B[设计]";

    const patched = await patchDocxFromPmJson(baseBytes, {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "左列\t右列" },
            { type: "hardBreak" },
            { type: "text", text: "第二行" },
          ],
        },
        {
          type: "codeBlock",
          content: [{ type: "text", text: "function hi() {\n\treturn 42;\n}" }],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "image",
              attrs: {
                src: tinyPngDataUrl,
                alt: "系统架构图",
                width: "320",
                height: "180",
                visualKind: "mermaid",
                visualSpec: mermaidSpec,
              },
            },
          ],
        },
      ],
    });

    const outZip = await JSZip.loadAsync(patched.bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain("<w:tab/>");
    expect(outXml).toContain("<w:br/>");
    expect(outXml).toContain('<w:pStyle w:val="CodeBlock"/>');
    expect(outXml).toContain("[visual:");

    const parsed = await parseDocx(patched.bytes);
    const { doc } = docxModelToPmJson(parsed);
    const nodes = doc.content ?? [];

    // 1) 段落制表符 + 软换行往返
    const tabPara = nodes[0];
    expect(tabPara?.type).toBe("paragraph");
    const tabParaTexts = (tabPara?.content ?? []).map((c) => (c.type === "hardBreak" ? "\n" : c.text ?? "")).join("");
    expect(tabParaTexts).toContain("左列\t右列");
    expect(tabPara?.content?.some((c) => c.type === "hardBreak")).toBe(true);

    // 2) codeBlock 保持为单个 codeBlock 节点而非退化为普通段落
    const codeNode = nodes.find((n) => n.type === "codeBlock");
    expect(codeNode).toBeTruthy();
    expect(codeNode?.content?.[0]?.text).toBe("function hi() {\n\treturn 42;\n}");

    // 3) 图片 visualKind / visualSpec 元数据无损恢复
    const imgNode = nodes
      .flatMap((n) => (n.type === "paragraph" ? (n.content ?? []) : []))
      .find((n) => n.type === "image");
    expect(imgNode?.attrs?.visualKind).toBe("mermaid");
    expect(imgNode?.attrs?.visualSpec).toBe(mermaidSpec);
  });
});

// covers: BR-ED-DATA-003
describe("ED-FNPLOT-RIBBON-01: 函数图像独立动态工具栏（与图片格式互斥解耦）", () => {
  it("buildFunctionPlotSvg 支持图例（showLegend）与等比例坐标轴（equalAspect）", async () => {
    const { buildFunctionPlotSvg } = await import("../../services/edFunctionPlot");
    const svgWithLegend = buildFunctionPlotSvg({
      expressions: ["sin(x)", "cos(x)"],
      xMin: -6,
      xMax: 6,
      showLegend: true,
      equalAspect: true,
    });
    expect(svgWithLegend).toContain('class="ed-fnplot-legend"');
    expect(svgWithLegend).toContain("y = sin(x)");
    expect(svgWithLegend).toContain("y = cos(x)");

    const svgNoLegend = buildFunctionPlotSvg({
      expressions: ["sin(x)"],
      xMin: -6,
      xMax: 6,
      showLegend: false,
    });
    expect(svgNoLegend).not.toContain('class="ed-fnplot-legend"');
  });

  it("detectRibbonContext 与 EditorToolbar 严格互斥区分函数图像与普通图片，选中态持续显示并支持快捷参数原地更新", async () => {
    const { Editor } = await import("@tiptap/core");
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { buildEditorExtensions } = await import("./extensions");
    const { detectRibbonContext } = await import("./RibbonContextualTabs");
    const { EditorToolbar } = await import("./EditorToolbar");
    const { DEFAULT_FUNCTION_PLOT_SPEC } = await import("./FunctionPlotDialog");

    const fnSpecJson = JSON.stringify({
      ...DEFAULT_FUNCTION_PLOT_SPEC,
      expressions: "x^2 - 2",
      xMin: "-4",
      xMax: "4",
      showGrid: true,
      showLegend: false,
      equalAspect: false,
      title: "抛物线",
    });

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: "data:image/png;base64,iVBORw0KGgo=",
                  alt: "普通照片",
                  width: "320",
                  binderImageId: "img_regular_1",
                },
              },
            ],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: "data:image/png;base64,iVBORw0KGgo=",
                  alt: "抛物线",
                  width: "480",
                  fnPlotSpec: fnSpecJson,
                  binderImageId: "img_fnplot_1",
                },
              },
            ],
          },
        ],
      },
    });

    try {
      const imagePositions: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "image") imagePositions.push(pos);
      });
      expect(imagePositions.length).toBe(2);
      const [regularImgPos, fnPlotPos] = imagePositions;

      // 1) 选中普通图片 → 仅 imagePos 命中，fnPlotPos 为 null
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, regularImgPos)));
      expect(editor.state.selection instanceof NodeSelection).toBe(true);
      const imgCtx = detectRibbonContext(editor);
      expect(imgCtx).toEqual({
        inTable: false,
        imagePos: regularImgPos,
        fnPlotPos: null,
        visualPos: null,
        mathPos: null,
        calloutPos: null,
        tocPos: null,
        coverPos: null,
        codeBlockPos: null,
        shapePos: null,
        textboxPos: null,
        chartPos: null,
      });

      // 2) 选中函数图像 → 仅 fnPlotPos 命中，imagePos 为 null
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, fnPlotPos)));
      const fnCtx = detectRibbonContext(editor);
      expect(fnCtx.fnPlotPos).toBe(fnPlotPos);
      expect(fnCtx.imagePos).toBeNull();

      const onEditFnPlot = vi.fn();
      const { rerender } = render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          onEditFnPlot={onEditFnPlot}
        />,
      );

      // 函数图像动态标签自动激活，且不出现「图片格式」
      expect(screen.getByRole("tab", { name: "函数图像" })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "图片格式" })).toBeNull();
      expect(screen.queryByRole("button", { name: "替换图片" })).toBeNull();

      // 元素保持选中时，点击外部 / Esc / 再次点击当前动态标签都不收起工具栏
      fireEvent.pointerDown(document.body);
      expect(screen.getByRole("tab", { name: "函数图像" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "打开函数编辑器，修改表达式与完整参数" })).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.getByRole("tab", { name: "函数图像" })).toBeTruthy();
      fireEvent.click(screen.getByRole("tab", { name: "函数图像" }));
      expect(screen.getByRole("tab", { name: "函数图像" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "打开函数编辑器，修改表达式与完整参数" })).toBeTruthy();

      // 点击「编辑函数」透传 (pos, spec) 到宿主编辑弹窗
      fireEvent.click(screen.getByRole("button", { name: "打开函数编辑器，修改表达式与完整参数" }));
      expect(onEditFnPlot).toHaveBeenCalledTimes(1);
      expect(onEditFnPlot.mock.calls[0][0]).toBe(fnPlotPos);
      expect(onEditFnPlot.mock.calls[0][1].expressions).toBe("x^2 - 2");

      // 直接在动态工具栏切换网格线 / 图例 / 等比轴，节点 fnPlotSpec 原地更新且选区不丢失
      fireEvent.click(screen.getByRole("button", { name: "显示或隐藏坐标网格线" }));
      fireEvent.click(screen.getByRole("button", { name: "显示或隐藏函数曲线图例" }));
      fireEvent.click(screen.getByRole("button", { name: "启用 1:1 等比例坐标轴（Y 范围自动时生效）" }));

      const updatedNode = editor.state.doc.nodeAt(fnPlotPos);
      const updatedSpec = JSON.parse(String(updatedNode?.attrs?.fnPlotSpec ?? "{}"));
      expect(updatedSpec.showGrid).toBe(false);
      expect(updatedSpec.showLegend).toBe(true);
      expect(updatedSpec.equalAspect).toBe(true);
      expect(editor.state.selection instanceof NodeSelection).toBe(true);

      // 修改 X 区间并失焦重绘
      const xMaxInput = screen.getByLabelText("X 最大值") as HTMLInputElement;
      fireEvent.change(xMaxInput, { target: { value: "8" } });
      fireEvent.blur(xMaxInput);
      const afterRangeSpec = JSON.parse(String(editor.state.doc.nodeAt(fnPlotPos)?.attrs?.fnPlotSpec ?? "{}"));
      expect(afterRangeSpec.xMax).toBe("8");

      // 切换回普通图片 → 仅出现「图片格式」，不再显示「函数图像」或「编辑函数」
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, regularImgPos)));
      rerender(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          onEditFnPlot={onEditFnPlot}
        />,
      );
      expect(screen.getByRole("tab", { name: "图片格式" })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "函数图像" })).toBeNull();
      expect(screen.getByRole("button", { name: /替换.*图片/ })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "编辑函数图像" })).toBeNull();

      // 元素失焦/失选后，动态标签与动态工具栏自动隐藏
      editor.commands.setTextSelection(1);
      rerender(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          onEditFnPlot={onEditFnPlot}
        />,
      );
      expect(screen.queryByRole("tab", { name: "图片格式" })).toBeNull();
      expect(screen.queryByRole("button", { name: /替换.*图片/ })).toBeNull();
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-ED-DATA-003, BR-ED-DATA-007
describe("ED-TABLE-RIBBON-01: 表格工具动态标签升级与表格编辑能力增强", () => {
  it("edTableActions 支持按列排序（跳过表头/防跨行合并）、复制当前行、精准列宽与重置、斑马纹切换及行列选择", async () => {
    const { Editor } = await import("@tiptap/core");
    const { CellSelection } = await import("@tiptap/pm/tables");
    const { buildEditorExtensions } = await import("./extensions");
    const {
      applyTableBorderStyle,
      canSortActiveTable,
      duplicateCurrentTableRow,
      hasTableBandedRows,
      readActiveColumnWidth,
      resetTableColumnWidths,
      selectTableColumn,
      selectTableRow,
      setActiveColumnWidth,
      sortTableByActiveColumn,
      toggleTableBandedRows,
    } = await import("../../services/edTableActions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "项目" }] }] },
                  { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "金额" }] }] },
                ],
              },
              {
                type: "tableRow",
                content: [
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "丙项" }] }] },
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "¥300" }] }] },
                ],
              },
              {
                type: "tableRow",
                content: [
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "甲项" }] }] },
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "¥50" }] }] },
                ],
              },
              {
                type: "tableRow",
                content: [
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "乙项" }] }] },
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "¥1200" }] }] },
                ],
              },
            ],
          },
        ],
      },
    });

    try {
      // 光标定位到第 2 列（金额）数据行
      let amountCellPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "¥300") amountCellPos = pos;
      });
      expect(amountCellPos).toBeGreaterThan(0);
      editor.commands.setTextSelection(amountCellPos);

      // 1) 按数值列升序 / 降序排序（跳过首行表头）
      expect(canSortActiveTable(editor).ok).toBe(true);
      expect(sortTableByActiveColumn(editor, "asc")).toBe(true);
      const getColTexts = (colIdx: number) => {
        const tbl = editor.state.doc.firstChild!;
        const out: string[] = [];
        for (let r = 0; r < tbl.childCount; r += 1) {
          out.push(tbl.child(r).child(colIdx).textContent.trim());
        }
        return out;
      };
      expect(getColTexts(1)).toEqual(["金额", "¥50", "¥300", "¥1200"]);

      // 光标切回第 2 列并降序
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "¥50") amountCellPos = pos;
      });
      editor.commands.setTextSelection(amountCellPos);
      expect(sortTableByActiveColumn(editor, "desc")).toBe(true);
      expect(getColTexts(1)).toEqual(["金额", "¥1200", "¥300", "¥50"]);

      // 2) 复制当前行（复制首行表头时自动转为普通 tableCell）
      let headerTextPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "项目") headerTextPos = pos;
      });
      editor.commands.setTextSelection(headerTextPos);
      expect(duplicateCurrentTableRow(editor)).toBe(true);
      const tblAfterDup = editor.state.doc.firstChild!;
      expect(tblAfterDup.childCount).toBe(5);
      expect(tblAfterDup.child(1).firstChild?.type.name).toBe("tableCell");
      expect(tblAfterDup.child(1).firstChild?.textContent.trim()).toBe("项目");

      // 3) 精准列宽设置 & 重置列宽
      expect(setActiveColumnWidth(editor, 180)).toBe(true);
      expect(readActiveColumnWidth(editor)).toBe(180);
      expect(resetTableColumnWidths(editor)).toBe(true);
      expect(readActiveColumnWidth(editor)).toBeNull();

      // 4) 边框预设写入真实 borderStyle 并清除 ooxmlBorders
      expect(applyTableBorderStyle(editor, "horizontal")).toBe(true);
      expect(editor.state.doc.firstChild?.attrs?.borderStyle).toBe("horizontal");
      expect(editor.state.doc.firstChild?.attrs?.ooxmlBorders ?? null).toBeNull();

      // 5) 隔行斑马纹切换（不触碰首行表头）
      expect(hasTableBandedRows(editor.state.doc.firstChild)).toBe(false);
      expect(toggleTableBandedRows(editor)).toBe(true);
      expect(hasTableBandedRows(editor.state.doc.firstChild)).toBe(true);
      expect(editor.state.doc.firstChild?.child(0).firstChild?.attrs?.backgroundColor ?? null).toBeNull();
      expect(editor.state.doc.firstChild?.child(1).firstChild?.attrs?.backgroundColor).toBe("#F8FAFC");
      expect(toggleTableBandedRows(editor)).toBe(true);
      expect(hasTableBandedRows(editor.state.doc.firstChild)).toBe(false);

      // 6) 选整行 / 选整列
      expect(selectTableRow(editor)).toBe(true);
      expect(editor.state.selection instanceof CellSelection).toBe(true);
      expect(selectTableColumn(editor)).toBe(true);
      expect(editor.state.selection instanceof CellSelection).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  it("EditorToolbar 光标进入表格自动切入「表格工具」，可视化样式库/边框预设/列宽/斑马纹/排序即时生效", async () => {
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "名称" }] }] },
                  { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "数值" }] }] },
                ],
              },
              {
                type: "tableRow",
                content: [
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] },
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "20" }] }] },
                ],
              },
              {
                type: "tableRow",
                content: [
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }] },
                  { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "10" }] }] },
                ],
              },
            ],
          },
        ],
      },
    });

    try {
      let cellPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "B") cellPos = pos;
      });
      editor.commands.setTextSelection(cellPos);

      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );

      // 自动切入「表格工具」动态标签
      expect(screen.getByRole("tab", { name: "表格工具" })).toBeTruthy();
      expect(screen.getByRole("listbox", { name: "表格样式库" })).toBeTruthy();

      // 点击样式卡片「套用 学术三线表」
      fireEvent.click(screen.getByRole("option", { name: "套用 学术三线表" }));
      expect(editor.state.doc.firstChild?.attrs?.borderStyle).toBe("horizontal");
      expect(editor.state.doc.firstChild?.firstChild?.attrs?.repeatHeader).toBe(true);

      // 点击「无边框」按钮写入真实 borderStyle
      fireEvent.click(screen.getByRole("button", { name: "无边框" }));
      expect(editor.state.doc.firstChild?.attrs?.borderStyle).toBe("none");

      // 修改当前列宽
      const colWInput = screen.getByLabelText("当前列宽") as HTMLInputElement;
      fireEvent.change(colWInput, { target: { value: "160" } });
      fireEvent.blur(colWInput);
      expect(editor.state.doc.firstChild?.child(1).firstChild?.attrs?.colwidth).toEqual([160]);

      // 点击「升序」排序数据行（B, A → A, B）
      fireEvent.click(screen.getByRole("button", { name: "按当前列升序排列数据行" }));
      expect(editor.state.doc.firstChild?.child(1).firstChild?.textContent.trim()).toBe("A");
      expect(editor.state.doc.firstChild?.child(2).firstChild?.textContent.trim()).toBe("B");
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003
describe("ED-HF-RIBBON-01: 页眉页脚编辑能力与动态工具栏升级", () => {
  it("headerFooterPatch 与 populatePageObject 支持分隔线、对齐/粗斜色样式及 {PAGE}/{NUMPAGES}/{DATE} 域展开", async () => {
    const { parseHeaderFooterTextToSpecs, patchHeaderFooterXml } = await import("../../docxEngine/headerFooterPatch");
    const { populatePageObject } = await import("../../documentLayout/pageObjects");

    const specs = parseHeaderFooterTextToSpecs("机密报告 · 第 {PAGE} 页 / 共 {NUMPAGES} 页", "right", {
      bold: true,
      italic: true,
      colorHex: "#156082",
      borderRule: "bottom",
    });
    const xml = patchHeaderFooterXml(null, "header", specs);
    expect(xml).toContain('<w:jc w:val="right"/>');
    expect(xml).toContain("<w:pBdr><w:bottom");
    expect(xml).toContain("<w:b/>");
    expect(xml).toContain("<w:i/>");
    expect(xml).toContain('<w:color w:val="156082"/>');
    expect(xml).toContain('w:instr=" PAGE "');
    expect(xml).toContain('w:instr=" NUMPAGES "');

    const el = document.createElement("span");
    populatePageObject(
      el,
      {
        part: "word/header1.xml",
        text: "第 {PAGE} 页 / 共 {NUMPAGES} 页",
        pageNumber: false,
        watermark: null,
        align: "right",
        bold: true,
        italic: true,
        colorHex: "#156082",
        borderRule: true,
      },
      "2",
      8,
      "header",
    );
    expect(el.textContent).toBe("第 2 页 / 共 8 页");
    expect(el.style.textAlign).toBe("right");
    expect(el.style.fontWeight).toBe("600");
    expect(el.style.fontStyle).toBe("italic");
    expect(el.style.borderBottom).toContain("1px solid");
  });

  it("HeaderFooterInlineBar 支持页眉↔页脚快捷切换，EditorToolbar 暴露版式卡片、焦点插域、样式与距边距离", async () => {
    const { HeaderFooterInlineBar } = await import("./HeaderFooterInlineBar");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");
    const { defaultPageSetup } = await import("../../store/edViewPrefsStore");

    const onSwitchKind = vi.fn();
    const { unmount } = render(
      <HeaderFooterInlineBar
        kind="header"
        initialText="草稿页眉"
        editable
        showPageNumber={false}
        onCommit={vi.fn()}
        onSwitchKind={onSwitchKind}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "切到页脚" }));
    expect(onSwitchKind).toHaveBeenCalledWith("footer");
    unmount();

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: "<p>正文内容</p>",
    });
    const onUpdatePageSetup = vi.fn();
    const onChangeHeaderFooterTarget = vi.fn();
    try {
      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          paper="A4"
          pageSetup={{
            ...defaultPageSetup(),
            headerText: "初始页眉",
            footerText: "初始页脚",
            headerAlign: "left",
            footerAlign: "center",
            headerDistanceMm: 12.7,
            footerDistanceMm: 12.7,
          }}
          onUpdatePageSetup={onUpdatePageSetup}
          headerFooterActive
          headerFooterTarget="header"
          onChangeHeaderFooterTarget={onChangeHeaderFooterTarget}
        />,
      );

      // 1) 版式模板卡片库渲染并可一键套用学术论文模板（含页眉分隔线）
      expect(screen.getByRole("listbox", { name: "页眉页脚版式模板" })).toBeTruthy();
      fireEvent.click(screen.getByRole("option", { name: "套用 学术论文（页眉标题+分隔线+页码）" }));
      expect(onUpdatePageSetup).toHaveBeenCalledWith(
        expect.objectContaining({
          headerText: "学术论文草稿",
          footerText: "第 {PAGE} 页",
          headerBorderRule: true,
        }),
      );

      // 2) 页眉页脚工具栏不再混入页码功能，仅保留非页码域（如日期）且精准追加到当前 headerText
      onUpdatePageSetup.mockClear();
      expect(screen.queryByRole("button", { name: "页眉自动显示页码" })).toBeNull();
      expect(screen.queryByRole("button", { name: "页脚自动显示页码" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "在当前页眉追加日期域 {DATE}" }));
      expect(onUpdatePageSetup).toHaveBeenCalledWith({
        headerText: "初始页眉 {DATE}",
      });

      // 3) 样式与距边距离控制
      onUpdatePageSetup.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "页眉页脚粗体" }));
      expect(onUpdatePageSetup).toHaveBeenCalledWith({ headerBold: true });

      fireEvent.click(screen.getByRole("button", { name: "显示或隐藏页眉下分隔线" }));
      expect(onUpdatePageSetup).toHaveBeenCalledWith({ headerBorderRule: true });

      fireEvent.change(screen.getByLabelText("页眉距顶端距离"), { target: { value: "18" } });
      expect(onUpdatePageSetup).toHaveBeenCalledWith({ headerDistanceMm: 18 });

      // 4) 切换到页脚目标联动回调
      fireEvent.click(screen.getByRole("button", { name: "切换到页脚编辑" }));
      expect(onChangeHeaderFooterTarget).toHaveBeenCalledWith("footer");
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-ED-DATA-003, BR-DOC-DATA-002
describe("ED-SHAPE-RIBBON-01: 形状编辑能力与「形状格式」动态工具栏升级", () => {
  it("EditorToolbar 形状格式 6 分组支持样式库、无填充、阴影、文字样式、对齐、翻转与精确旋转且保持 NodeSelection", async () => {
    const { Editor } = await import("@tiptap/core");
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "shape",
            attrs: {
              preset: "rect",
              width: 160,
              height: 90,
              fillColor: "#E0F2FE",
              strokeColor: "#0369A1",
              text: "初始图形",
            },
          },
        ],
      },
    });

    try {
      const shapePos = 0;
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, shapePos)));

      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "形状格式" })).toBeTruthy();
      expect(screen.getByRole("listbox", { name: "形状样式库" })).toBeTruthy();

      // 1) 套用「深蓝强调」卡片（自动配白字）
      fireEvent.click(screen.getByRole("option", { name: "套用 深蓝强调" }));
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.fillColor).toBe("#156082");
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.textColor).toBe("#FFFFFF");
      expect(editor.state.selection instanceof NodeSelection).toBe(true);

      // 2) 切换无填充 & 阴影
      fireEvent.click(screen.getByRole("button", { name: "切换透明背景（无填充）" }));
      fireEvent.click(screen.getByRole("button", { name: "启用或关闭形状柔和阴影" }));
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.fillColor).toBe("none");
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.shadow).toBe(true);

      // 3) 编辑形状文字与粗体
      const textInput = screen.getByLabelText("形状内文字") as HTMLInputElement;
      fireEvent.change(textInput, { target: { value: "核心流程" } });
      fireEvent.blur(textInput);
      fireEvent.click(screen.getByRole("button", { name: "形状文字粗体" }));
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.text).toBe("核心流程");
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.textBold).toBe(true);

      // 4) 对齐、翻转、精确旋转与重置变换
      fireEvent.click(screen.getByRole("button", { name: "形状居中" }));
      fireEvent.click(screen.getByRole("button", { name: "形状水平翻转" }));
      fireEvent.click(screen.getByRole("button", { name: "形状垂直翻转" }));
      fireEvent.change(screen.getByLabelText("形状旋转角度"), { target: { value: "45" } });
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.align).toBe("center");
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.flipH).toBe(true);
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.flipV).toBe(true);
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.rotation).toBe(45);

      fireEvent.click(screen.getByRole("button", { name: "重置形状变换" }));
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.rotation).toBe(0);
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.flipH).toBe(false);
      expect(editor.state.doc.nodeAt(shapePos)?.attrs?.flipV).toBe(false);
    } finally {
      editor.destroy();
    }
  });

  it("shapeNodeView 支持双击形状画布内联直编文字，且 pmToDocxPatch 写回无填充/虚线/对齐/文字样式", async () => {
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");
    const { patchDocxFromPmJson } = await import("../../docxEngine/pmToDocxPatch");
    const JSZip = (await import("jszip")).default;

    const host = document.createElement("div");
    document.body.appendChild(host);
    const editor = new Editor({
      element: host,
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "shape",
            attrs: {
              preset: "roundRect",
              width: 180,
              height: 90,
              fillColor: "none",
              strokeColor: "#334155",
              strokeWidthPx: 2,
              strokeDash: "dashed",
              align: "center",
              text: "旧文本",
              textColor: "#156082",
              textSizePx: 16,
              textBold: true,
            },
          },
        ],
      },
    });

    try {
      const shapeEl = host.querySelector(".ed-shape-node") as HTMLElement;
      expect(shapeEl).toBeTruthy();
      fireEvent.doubleClick(shapeEl);
      const inlineInput = host.querySelector(".ed-shape-inline-input") as HTMLInputElement;
      expect(inlineInput).toBeTruthy();
      expect(inlineInput.value).toBe("旧文本");

      fireEvent.change(inlineInput, { target: { value: "双击直编成功" } });
      fireEvent.keyDown(inlineInput, { key: "Enter" });
      expect(editor.state.doc.nodeAt(0)?.attrs?.text).toBe("双击直编成功");

      // 验证 OOXML 写回
      const baseZip = new JSZip();
      baseZip.file(
        "word/document.xml",
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>init</w:t></w:r></w:p></w:body></w:document>',
      );
      baseZip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>');
      baseZip.file("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>');
      const baseBytes = await baseZip.generateAsync({ type: "uint8array" });

      const patched = await patchDocxFromPmJson(baseBytes, editor.getJSON());
      const outZip = await JSZip.loadAsync(patched.bytes);
      const outXml = await outZip.file("word/document.xml")!.async("string");
      expect(outXml).toContain('filled="f"');
      expect(outXml).toContain('<v:stroke dashstyle="dash"/>');
      expect(outXml).toContain('<w:jc w:val="center"/>');
      expect(outXml).toContain("<w:b/>");
      expect(outXml).toContain('<w:color w:val="156082"/>');
      expect(outXml).toContain("双击直编成功");
    } finally {
      editor.destroy();
      host.remove();
    }
  });
});

// covers: BR-ED-DATA-003
describe("ED-VISUAL-RIBBON-01: 视觉图示（Mermaid/SVG）独立动态工具栏（与图片格式/函数图像三者互斥）", () => {
  it("detectMermaidTheme/setMermaidTheme 与 detectMermaidDirection/setMermaidDirection 准确读写 Mermaid 源码指令", async () => {
    const {
      detectMermaidDirection,
      detectMermaidTheme,
      setMermaidDirection,
      setMermaidTheme,
    } = await import("../../services/edVisualRender");

    const raw = "flowchart TD\n  A[开始] --> B[结束]";
    expect(detectMermaidTheme(raw)).toBe("default");
    expect(detectMermaidDirection(raw)).toBe("TD");

    const themed = setMermaidTheme(raw, "forest");
    expect(themed).toContain("'theme': 'forest'");
    expect(detectMermaidTheme(themed)).toBe("forest");
    expect(detectMermaidDirection(themed)).toBe("TD");

    const horiz = setMermaidDirection(themed, "LR");
    expect(detectMermaidDirection(horiz)).toBe("LR");
    expect(horiz).toContain("flowchart LR");

    const resetTheme = setMermaidTheme(horiz, "default");
    expect(detectMermaidTheme(resetTheme)).toBe("default");
    expect(resetTheme).not.toContain("%%{init:");
  });

  it("detectRibbonContext 与 EditorToolbar 三路严格互斥区分图示/函数图像/普通图片，并支持切换方向与编辑源码", async () => {
    const { Editor } = await import("@tiptap/core");
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { buildEditorExtensions } = await import("./extensions");
    const { detectRibbonContext } = await import("./RibbonContextualTabs");
    const { EditorToolbar } = await import("./EditorToolbar");

    const mermaidSpec = "flowchart TD\n  A[用户] --> B[引擎]";
    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: "data:image/png;base64,iVBORw0KGgo=",
                  alt: "系统架构图",
                  width: "520",
                  visualKind: "mermaid",
                  visualSpec: mermaidSpec,
                  binderImageId: "img_visual_1",
                },
              },
            ],
          },
        ],
      },
    });

    try {
      let visualPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "image") visualPos = pos;
      });
      expect(visualPos).toBeGreaterThan(0);

      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, visualPos)));
      const ctx = detectRibbonContext(editor);
      expect(ctx.visualPos).toBe(visualPos);
      expect(ctx.imagePos).toBeNull();
      expect(ctx.fnPlotPos).toBeNull();

      const onEditVisualDiagram = vi.fn();
      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          onEditVisualDiagram={onEditVisualDiagram}
        />,
      );

      // 仅出现「图示工具」，不出现「图片格式」与「函数图像」
      expect(screen.getByRole("tab", { name: "图示工具" })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "图片格式" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "函数图像" })).toBeNull();

      // 点击「编辑源码」透传 (pos, visual)
      fireEvent.click(screen.getByRole("button", { name: "打开图示编辑器，修改 Mermaid 或 SVG 源码" }));
      expect(onEditVisualDiagram).toHaveBeenCalledTimes(1);
      expect(onEditVisualDiagram.mock.calls[0][0]).toBe(visualPos);
      expect(onEditVisualDiagram.mock.calls[0][1].kind).toBe("mermaid");
      expect(onEditVisualDiagram.mock.calls[0][1].spec).toBe(mermaidSpec);

      // 切换流程方向为「横向 LR」，节点 visualSpec 原地更新且保持 NodeSelection
      fireEvent.click(screen.getByRole("button", { name: "切换为从左到右（LR）流程方向" }));
      expect(editor.state.doc.nodeAt(visualPos)?.attrs?.visualSpec).toContain("flowchart LR");
      expect(editor.state.selection instanceof NodeSelection).toBe(true);
    } finally {
      editor.destroy();
    }
  });
});

// covers: BR-ED-DATA-003, BR-DOC-DATA-002
describe("ED-MATH-CALLOUT-TOC-RIBBON-01: 公式工具、提示框、目录工具与文本框增强动态工具栏", () => {
  it("选中公式节点自动切入「公式工具」，支持行内/块级切换、LaTeX 编辑、结构/符号插入并保持 NodeSelection", async () => {
    const { Editor } = await import("@tiptap/core");
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "math", attrs: { latex: "E = mc^2", display: "inline" } }],
          },
        ],
      },
    });

    try {
      let mathPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "math") mathPos = pos;
      });
      expect(mathPos).toBeGreaterThan(0);
      // 首次 dispatch 触发 BlockId 补齐（appendTransaction 改写段落 attrs），其选区映射会把
      // NodeSelection 打回落点；先跑一次空事务让结构修复结算，再设置 NodeSelection。
      editor.view.dispatch(editor.state.tr);
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, mathPos)));

      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "公式工具" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "单独成行居中显示" }));
      expect(editor.state.doc.nodeAt(mathPos)?.attrs?.display).toBe("block");

      fireEvent.click(screen.getByRole("button", { name: "插入符号 α" }));
      expect(editor.state.doc.nodeAt(mathPos)?.attrs?.latex).toContain("\\alpha");
      expect(editor.state.selection instanceof NodeSelection).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  it("光标进入提示框自动切入「提示框」，支持 6 套语义样式卡片与转为正文", async () => {
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "callout",
            attrs: { borderColor: "#2563EB", bgColor: "#EFF6FF" },
            content: [{ type: "paragraph", content: [{ type: "text", text: "重要提示" }] }],
          },
        ],
      },
    });

    try {
      let textPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "重要提示") textPos = pos;
      });
      editor.commands.setTextSelection(textPos);

      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "提示框" })).toBeTruthy();
      expect(screen.getByRole("listbox", { name: "提示框样式库" })).toBeTruthy();
      fireEvent.click(screen.getByRole("option", { name: "套用 警告橙" }));
      expect(editor.state.doc.firstChild?.attrs?.borderColor).toBe("#D97706");
      expect(editor.state.doc.firstChild?.attrs?.bgColor).toBe("#FFFBEB");

      fireEvent.click(screen.getByRole("button", { name: "移除提示框外壳并保留内部段落" }));
      expect(editor.state.doc.firstChild?.type.name).toBe("paragraph");
      expect(editor.state.doc.firstChild?.textContent).toBe("重要提示");
    } finally {
      editor.destroy();
    }
  });

  it("选中目录块自动切入「目录工具」，支持修改标题、切换深度并即时刷新目录条目", async () => {
    const { Editor } = await import("@tiptap/core");
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          { type: "tocBlock", attrs: { tocTitle: "目录", maxLevel: 3, entriesJson: "[]", canRefresh: true } },
          { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "第一章 总论" }] },
          { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "1.1 背景" }] },
          { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "1.1.1 细节" }] },
        ],
      },
    });

    try {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));

      render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "目录工具" })).toBeTruthy();
      const titleInput = screen.getByLabelText("目录区块标题") as HTMLInputElement;
      fireEvent.change(titleInput, { target: { value: "本文目录" } });
      fireEvent.blur(titleInput);
      expect(editor.state.doc.firstChild?.attrs?.tocTitle).toBe("本文目录");

      // 切换为 1–2 级，自动刷新目录条目（仅含 1/2 级标题，共 2 条）
      fireEvent.click(screen.getByRole("button", { name: "目录包含 1 至 2 级标题" }));
      const entries = JSON.parse(String(editor.state.doc.firstChild?.attrs?.entriesJson ?? "[]"));
      expect(editor.state.doc.firstChild?.attrs?.maxLevel).toBe(2);
      expect(entries.length).toBe(2);
      expect(entries[0].text).toBe("第一章 总论");
      expect(entries[1].text).toBe("1.1 背景");
    } finally {
      editor.destroy();
    }
  });

  it("光标进入封面页自动切入「封面页」，支持版式切换、主题色与封面后分页开关；进入代码块切入「代码块」并支持转回正文", async () => {
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("./extensions");
    const { EditorToolbar } = await import("./EditorToolbar");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: {
        type: "doc",
        content: [
          {
            type: "coverPage",
            attrs: { breakAfter: true, owned: true, coverStyle: "classic", accentColor: "#156082" },
            content: [
              { type: "coverLine", attrs: { field: "title", editable: true }, content: [{ type: "text", text: "年度报告" }] },
              { type: "coverLine", attrs: { field: "date", editable: true }, content: [{ type: "text", text: "2025-01-01" }] },
            ],
          },
          {
            type: "codeBlock",
            attrs: { language: "typescript" },
            content: [{ type: "text", text: "const x = 1;" }],
          },
        ],
      },
    });

    try {
      let titlePos = -1;
      let codeTextPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "年度报告") titlePos = pos;
        if (node.isText && node.text === "const x = 1;") codeTextPos = pos;
      });
      editor.commands.setTextSelection(titlePos);

      const { rerender } = render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );

      expect(screen.getByRole("tab", { name: "封面页" })).toBeTruthy();
      fireEvent.click(screen.getByRole("option", { name: "套用 商务色条" }));
      expect(editor.state.doc.firstChild?.attrs?.coverStyle).toBe("accent");
      fireEvent.click(screen.getByRole("button", { name: "封面页结束后自动另起新页" }));
      expect(editor.state.doc.firstChild?.attrs?.breakAfter).toBe(false);

      // 切换光标到代码块 → 自动切入「代码块」并支持转为正文
      editor.commands.setTextSelection(codeTextPos);
      rerender(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
        />,
      );
      expect(screen.getByRole("tab", { name: "代码块" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "取消代码块格式，转为普通段落" }));
      expect(editor.state.doc.lastChild?.type.name).toBe("paragraph");
    } finally {
      editor.destroy();
    }
  });

  it("ED-AUDIT-PHASE0 & PHASE1B: 非 DOCX 工具栏隔离、源码态统计与无 TipTap 状态栏指标", async () => {
    const editor = new CoreEditor({
      extensions: buildEditorExtensions(),
      content: "<p>hello</p>",
    }) as unknown as Editor;
    try {
      const { rerender } = render(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          editFormat="text"
        />,
      );
      expect(screen.getByText("纯文本模式")).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "开始" })).toBeNull();
      expect(screen.queryByTitle("格式刷")).toBeNull();
      expect(screen.queryByText("同步全文样式")).toBeNull();
      expect(screen.queryByTitle("文档主题")).toBeNull();

      rerender(
        <EditorToolbar
          editor={editor}
          zoom={1}
          onZoomIn={vi.fn()}
          onZoomOut={vi.fn()}
          onZoomReset={vi.fn()}
          editFormat="html_file"
        />,
      );
      openRibbonTab("开始");
      expect(screen.queryByTitle("格式刷")).toBeNull();
      expect(screen.queryByText("同步全文样式")).toBeNull();
      expect(screen.queryByTitle("文档主题")).toBeNull();
      expect(screen.getByLabelText("块类型")).toBeTruthy();
      openRibbonTab("插入");
      expect(screen.queryByLabelText("LaTeX 公式输入")).toBeNull();
      expect(screen.getByTitle("插入当前日期")).toBeTruthy();

      cleanup();
      render(
        <EditorStatusBar
          editor={editor}
          tabState="dirty"
          converting={false}
          editFormat="markdown"
          sourceView={true}
          sourceText={"第一行\n第二行\n第三行"}
        />,
      );
      expect(screen.getByTitle("行数").textContent).toBe("行 3");
      expect(screen.getByTitle("字数").textContent).toBe("字数 11");
      expect(screen.getAllByText("未保存").length).toBeGreaterThanOrEqual(2);

      const { resolveEditorHostKind, getEditorHostDescriptor } = await import("./editorHostRegistry");
      expect(resolveEditorHostKind("preview", undefined, "slides.pptx")).toBe("preview");
      expect(resolveEditorHostKind("doc", "html", "a.draft.docx")).toBe("rich_doc");
      expect(resolveEditorHostKind("doc", "bpptx", "deck.draft.pptx")).toBe("pptx");
      expect(resolveEditorHostKind("doc", "bxlsx", "book.draft.xlsx")).toBe("sheet");
      expect(getEditorHostDescriptor("rich_doc").keepAliveOnPreview).toBe(true);

      cleanup();
      render(
        <EditorStatusBar
          editor={null}
          metrics={{
            primaryLabel: "第 2/10 页",
            primaryTitle: "幻灯片",
            charCount: 320,
            cursorLabel: "对象 3",
            formatLabel: "BPPTX",
          }}
          tabState="dirty"
          converting={false}
        />,
      );
      expect(screen.getByTitle("幻灯片").textContent).toBe("第 2/10 页");
      expect(screen.getByTitle("字数").textContent).toBe("字数 320");
      expect(screen.getByTitle("光标位置").textContent).toBe("对象 3");
      expect(screen.getByTitle("文档格式").textContent).toBe("BPPTX");
    } finally {
      editor.destroy();
    }
  });

  it("ED-BPPTX-FOUNDATION-01: pptxEngine 文本外科 Patch 与 PptxEditor 编辑保存闭环", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      clearAllPptxV2Sessions,
      openPptxForPreview,
      patchPptxPreviewSlideParts,
    } = await import("../../pptxEngine");
    const { buildSurgicalTextOps } = await import("./pptx/textEditMath");
    const { PptxEditor } = await import("./PptxEditor");
    const { getEditorHostDescriptor } = await import("./editorHostRegistry");

    expect(getEditorHostDescriptor("pptx").implemented).toBe(true);

    const xmlDecl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const nsA = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const nsR = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const nsP = "http://schemas.openxmlformats.org/presentationml/2006/main";
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      `${xmlDecl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
        '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
        "</Types>",
    );
    zip.file(
      "_rels/.rels",
      `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
        "</Relationships>",
    );
    zip.file(
      "ppt/presentation.xml",
      `${xmlDecl}<p:presentation xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}">` +
        '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>' +
        '<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/></p:presentation>',
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>' +
        "</Relationships>",
    );
    zip.file(
      "ppt/slides/slide1.xml",
      `${xmlDecl}<p:sld xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}"><p:cSld><p:spTree>` +
        '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
        '<p:sp><p:nvSpPr><p:cNvPr id="2" name="标题 1"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
        '<p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="9144000" cy="1143000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
        '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="2400"/><a:t>原始幻灯片标题</a:t></a:r></a:p></p:txBody></p:sp>' +
        "</p:spTree></p:cSld></p:sld>",
    );
    zip.file("ppt/custom/keep.txt", "untouched-entry");
    const baseBytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });

    // 1. 内存 Archive 单页热更新 + 智能 Run 级外科文本差异校验
    const parsed = await openPptxForPreview(baseBytes);
    const slide = parsed.deck.slides[0]!;
    const titleEl = slide.elements[0]!;
    expect(titleEl.transform.offset).toMatchObject({ x: 457200, y: 457200, cx: 9144000, cy: 1143000 });
    const updatedSlideXml = slide.originalXml.replace("原始幻灯片标题", "热更新后的标题");
    const hotPatched = patchPptxPreviewSlideParts(
      parsed,
      { "ppt/slides/slide1.xml": updatedSlideXml },
      ["ppt/slides/slide1.xml"],
    );
    expect(hotPatched).not.toBeNull();
    const patchedEl = hotPatched!.deck.slides[0]!.elements[0] as any;
    expect(patchedEl.text.paragraphs[0].runs[0].text).toBe("热更新后的标题");

    // 多 Run + 字段场景自动生成 replace_text_run，保留相邻 run 格式与 <a:fld> 字段
    const multiRunEl = {
      id: "2",
      type: "text",
      text: {
        paragraphs: [
          {
            runs: [
              { text: "第" },
              { text: "1", field: "slidenum" },
              { text: "页 · " },
              { text: "核心结论", bold: true },
            ],
          },
        ],
      },
    } as any;
    const multiOps = buildSurgicalTextOps(
      {
        refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "2", groupPath: [], kind: "title" },
        name: "标题",
        x: 0,
        y: 0,
        cx: 1000000,
        cy: 500000,
        rot: 0,
        text: "第1页 · 核心结论",
        capabilities: ["edit_text"],
        objectHash: "h",
      },
      multiRunEl,
      "第1页 · 最终结论",
    );
    expect(multiOps).toEqual([
      expect.objectContaining({
        kind: "replace_text_run",
        paragraphIndex: 0,
        runIndex: 2, // skips field run "1", counts XML <a:r> indices: "第"(0), "页 · "(1), "核心结论"(2)
        expectedText: "核心结论",
        newText: "最终结论",
      }),
    ]);

    // 2. PptxEditor（Route A 纯 Rust DOC 会话）：加载 → F1-F5 交互（文本/样式/表格/图表/备注）→ 审阅卡片 → 单飞保存
    await import("../../services/edService");
    const docServicePptx = await import("../../services/docServicePptx");
    clearAllPptxV2Sessions();

    const makeSnap = (revision: number, dirty: boolean, text: string, notesText = "") => ({
      sessionId: "sess-pptx-1",
      workspaceId: "ws-1",
      relPath: "deck.draft.pptx",
      revision,
      savedRevision: 0,
      dirty,
      baseSha256: "sha-base",
      undoDepth: revision,
      redoDepth: 0,
      affectedSlideParts: ["ppt/slides/slide1.xml"],
      projection: {
        slideWidthEmu: 12192000,
        slideHeightEmu: 6858000,
        slides: [
          {
            slideIndex: 0,
            slidePart: "ppt/slides/slide1.xml",
            title: text,
            notesText,
            objects: [
              {
                refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "2", groupPath: [], kind: "text" },
                name: "标题 1",
                x: 457200,
                y: 457200,
                cx: 9144000,
                cy: 1143000,
                rot: 0,
                text,
                capabilities: ["move_resize", "delete", "edit_text"],
                objectHash: "h1",
              },
              {
                refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "10", groupPath: [], kind: "table" },
                name: "数据表",
                x: 457200,
                y: 1800000,
                cx: 4000000,
                cy: 1500000,
                rot: 0,
                text: null,
                capabilities: ["edit_table_cell", "move_resize"],
                objectHash: "h2",
              },
              {
                refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "11", groupPath: [], kind: "chart" },
                name: "销量图",
                x: 5000000,
                y: 1800000,
                cx: 4000000,
                cy: 1500000,
                rot: 0,
                text: null,
                capabilities: ["edit_chart_data", "move_resize"],
                objectHash: "h3",
              },
            ],
          },
        ],
      },
    });

    let rev = 0;
    let curText = "原始幻灯片标题";
    let curNotes = "";
    const openSpy = vi.spyOn(docServicePptx, "openPptxSession").mockResolvedValue(makeSnap(0, false, curText, curNotes));
    const renderSpy = vi.spyOn(docServicePptx, "getPptxRenderBytes").mockResolvedValue({
      revision: 0,
      bytes: baseBytes,
    });
    const promoteSpy = vi.spyOn(docServicePptx, "agentPromotePptxOnOpen").mockResolvedValue({
      promoted: false,
    });
    const listCardsSpy = vi.spyOn(docServicePptx, "agentListPptxCards").mockResolvedValue([
      {
        diffId: "diff-1",
        turnId: "turn-1",
        status: "pending",
        summary: { batchCount: 1, opCount: 2, affectedSlideParts: ["ppt/slides/slide1.xml"] },
      },
    ]);
    const resolveCardSpy = vi.spyOn(docServicePptx, "agentResolvePptxCard").mockResolvedValue({
      diffId: "diff-1",
      state: "accepted",
      mode: "active",
    });
    const applySpy = vi.spyOn(docServicePptx, "applyPptxOps").mockImplementation(async (_sid, _expRev, ops) => {
      rev += 1;
      for (const op of ops) {
        if (op.kind === "set_text") curText = op.newText;
        if (op.kind === "set_slide_notes") curNotes = op.text;
      }
      return makeSnap(rev, true, curText, curNotes);
    });
    const saveSpy = vi.spyOn(docServicePptx, "savePptxSession").mockResolvedValue({
      sessionId: "sess-pptx-1",
      savedRevision: 1,
      newBaseSha256: "sha-saved",
      dirty: false,
    });
    const closeSpy = vi.spyOn(docServicePptx, "closePptxSession").mockResolvedValue(undefined);

    try {
      const { OutlinePanel } = await import("./OutlinePanel");
      render(
        <>
          <OutlinePanel />
          <PptxEditor path="deck.draft.pptx" />
        </>,
      );
      // SYS-IC-01：PptxEditor 挂载即注册 scope=pptx 命令栈，且无同 scope 快捷键冲突。
      const { detectShortcutConflicts, getCommand } = await import("../../services/commandRegistry");
      expect(getCommand("doc.save")?.scope).toBe("pptx");
      expect(detectShortcutConflicts().filter((item) => item.scope === "pptx")).toEqual([]);

      // 面板默认全部关闭：经工具栏右上角开关显式打开属性检查器与演讲者备注
      fireEvent.click(await screen.findByTestId("pptx-toggle-inspector-btn"));
      const textarea = await screen.findByLabelText("编辑 标题 1");
      expect((textarea as HTMLTextAreaElement).value).toBe("原始幻灯片标题");
      expect(promoteSpy).toHaveBeenCalledWith("sess-pptx-1", "deck.draft.pptx");

      // F2 文本编辑 + 选区字号设置
      fireEvent.focus(textarea);
      fireEvent.change(textarea, { target: { value: "编辑后的 BPptx 标题" } });
      fireEvent.blur(textarea);
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          0,
          expect.arrayContaining([expect.objectContaining({ kind: "set_text", newText: "编辑后的 BPptx 标题" })]),
        );
      });

      // 托盘默认折叠：先固定/展开 Ribbon，风格类控件才挂载（与竖排文本用例一致）。
      // 固定态在模块级跨用例保留，因此仅在未固定时点击，避免把已展开的托盘收起。
      const foundationRibbonPin = screen.getByTestId("pptx-ribbon-pin-btn");
      if (foundationRibbonPin.getAttribute("aria-pressed") !== "true") {
        fireEvent.click(foundationRibbonPin);
      }

      const fontSizeSelect = await screen.findByTestId("pptx-style-fontsize-select");
      fireEvent.change(fontSizeSelect, { target: { value: "28" } });
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([expect.objectContaining({ kind: "set_text_style", fontSizePt: 28 })]),
        );
      });

      // F5 表格单元格 & 图表双写数据点编辑
      // 备注默认隐藏（非收起）：打开前抽屉不在 DOM 中
      expect(screen.queryByTestId("pptx-notes-drawer")).toBeNull();
      fireEvent.click(screen.getByTestId("pptx-toggle-notes-btn"));

      fireEvent.change(screen.getByLabelText("单元格文本"), { target: { value: "Q4营收" } });
      fireEvent.click(screen.getByRole("button", { name: "更新单元格" }));
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([expect.objectContaining({ kind: "set_table_cell", row: 0, col: 0, newText: "Q4营收" })]),
        );
      });

      fireEvent.change(screen.getByLabelText("图表原值"), { target: { value: "60" } });
      fireEvent.change(screen.getByLabelText("图表新值"), { target: { value: "85" } });
      fireEvent.click(screen.getByRole("button", { name: "更新图表数据" }));
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([
            expect.objectContaining({ kind: "set_chart_point", seriesIndex: 0, pointIndex: 0, expectedValue: 60, newValue: 85 }),
          ]),
        );
      });

      // F1 演讲者备注
      const notesInput = screen.getByTestId("pptx-notes-input");
      fireEvent.change(notesInput, { target: { value: "重点讲解图表变化" } });
      fireEvent.blur(notesInput);
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([expect.objectContaining({ kind: "set_slide_notes", text: "重点讲解图表变化" })]),
        );
      });

      // M3 像素级渲染引擎校验：fillToRect 径向渐变焦点、校准阴影、SVG 图案填充
      const {
        computeRadialGradientAttrs,
        buildOuterShadowCss,
        buildTextShadowCss,
        resolvePatternTileSpec,
      } = await import("../prv/pptx-renderer/svgFills");
      expect(computeRadialGradientAttrs({ l: 1, t: 1, r: 0, b: 0 })).toEqual({
        cx: "100.0%",
        cy: "100.0%",
        r: "141.4%",
      });
      expect(buildOuterShadowCss({ dist: 38100, dirDeg: 45, blurRad: 76200, color: "rgba(0,0,0,0.4)" })).toBe(
        "drop-shadow(2.83px 2.83px 4.00px rgba(0,0,0,0.4))",
      );
      expect(buildTextShadowCss({ dist: 19050, dirDeg: 90, blurRad: 38100, color: "#000000" })).toBe(
        "0.00px 2.00px 2.00px #000000",
      );
      expect(
        resolvePatternTileSpec({ type: "pattern", preset: "ltDnDiag", fg: "#1e293b", bg: "#ffffff" }),
      ).toMatchObject({ kind: "dnDiag", fg: "#1e293b", bg: "#ffffff" });

      // M2 60fps 画布直接操纵：8向手柄 + 旋转手柄 + 浮动快捷条水平居中 + 双击画布原地 WYSIWYG 富文本编辑 + canvasMath 吸附/缩放
      const { computeResizedRect, computeSmartSnap, computeRotation60000ths } = await import(
        "./pptx/canvasMath"
      );
      expect(
        computeResizedRect({ x: 1000000, y: 1000000, cx: 2000000, cy: 1000000 }, "nw", -200000, -100000),
      ).toEqual({ x: 800000, y: 900000, cx: 2200000, cy: 1100000 });
      const snapRes = computeSmartSnap(
        { x: 5100000, y: 1000000, cx: 2000000, cy: 1000000 },
        [],
        { cx: 12192000, cy: 6858000 },
      );
      expect(snapRes.snappedX).toBe(5096000); // snaps center to slide center (6096000)
      expect(snapRes.guides.some((g) => g.axis === "x")).toBe(true);
      expect(computeRotation60000ths(100, 100, 200, 100, true)).toBe(90 * 60000);

      const canvasObj = screen.getByTestId("pptx-obj-2");
      fireEvent.click(canvasObj);
      expect(await screen.findByTestId("pptx-handle-nw")).toBeTruthy();
      expect(screen.getByTestId("pptx-handle-se")).toBeTruthy();
      expect(screen.getByTestId("pptx-rotate-handle")).toBeTruthy();
      expect(screen.getByTestId("pptx-floating-bar")).toBeTruthy();

      fireEvent.click(screen.getByTestId("pptx-float-center-h"));
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([
            expect.objectContaining({ kind: "set_geometry", x: Math.round((12192000 - 9144000) / 2) }),
          ]),
        );
      });

      fireEvent.doubleClick(canvasObj);
      const inlineEditor = await screen.findByTestId("pptx-inline-text-editor");
      fireEvent.change(inlineEditor, { target: { value: "画布原地直编标题" } });
      fireEvent.blur(inlineEditor);
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([expect.objectContaining({ kind: "set_text", newText: "画布原地直编标题" })]),
        );
      });

      // M1 Binder Ribbon 切换标签页、上下文标签、大纲视图、图层树与全屏放映模式
      expect(await screen.findByTestId("pptx-ribbon-tab-shape_format")).toBeTruthy();
      fireEvent.click(screen.getByTestId("pptx-ribbon-tab-transitions"));
      fireEvent.click(await screen.findByTestId("pptx-transition-card-fade"));
      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledWith(
          "sess-pptx-1",
          expect.any(Number),
          expect.arrayContaining([expect.objectContaining({ kind: "set_slide_transition", effect: "fade" })]),
        );
      });
      // M5 & M6: 画布 AI Diff 光晕 + 缩略图 AI 徽标 + 演讲者视图与激光笔
      expect(await screen.findByTestId("pptx-ai-diff-halo")).toBeTruthy();
      expect(screen.getByTestId("pptx-thumb-ai-0")).toBeTruthy();
      fireEvent.click(screen.getByTestId("pptx-rail-tab-outline"));
      expect(await screen.findByTestId("pptx-outline-item-0")).toBeTruthy();
      fireEvent.click(screen.getByTestId("pptx-drawer-tab-layers"));
      expect(await screen.findByTestId("pptx-layer-item-2")).toBeTruthy();
      fireEvent.click(screen.getByTestId("pptx-slideshow-btn"));
      expect(await screen.findByTestId("pptx-slideshow-overlay")).toBeTruthy();
      fireEvent.click(screen.getByTestId("pptx-presenter-toggle"));
      expect(await screen.findByTestId("pptx-presenter-panel")).toBeTruthy();
      expect(screen.getByTestId("pptx-presenter-timer")).toBeTruthy();
      fireEvent.click(screen.getByTestId("pptx-laser-toggle"));
      fireEvent.click(screen.getByTestId("pptx-slideshow-exit-btn"));
      expect(screen.queryByTestId("pptx-slideshow-overlay")).toBeNull();

      // 画布右键菜单：选中对象后暴露真实能力（复制/删除/层级/新建页），Esc 关闭。
      fireEvent.contextMenu(screen.getByTestId("pptx-obj-2"), { clientX: 120, clientY: 120 });
      const canvasMenu = await screen.findByRole("menu", { name: "幻灯片右键菜单" });
      expect(within(canvasMenu).getByText("置于顶层")).toBeTruthy();
      expect(within(canvasMenu).getByText("在当前页后新建幻灯片")).toBeTruthy();
      fireEvent.keyDown(canvasMenu, { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByRole("menu", { name: "幻灯片右键菜单" })).toBeNull();
      });

      // ⌘K 内联 AI 改写：窗口级快捷键打开浮窗（对象作用域），Esc 关闭且不触发任何写盘
      fireEvent.mouseDown(screen.getByTestId("pptx-obj-2"), { clientX: 120, clientY: 120 });
      fireEvent.mouseUp(window);
      expect(screen.queryByTestId("pptx-floating-bar")).toBeTruthy();
      // IME 组合态 / 输入框聚焦时不得触发画布级 ⌘K。
      fireEvent.keyDown(screen.getByTestId("pptx-canvas-stage"), {
        key: "k",
        metaKey: true,
        isComposing: true,
      });
      expect(screen.queryByTestId("pptx-ai-inline")).toBeNull();
      const titleInput = document.createElement("input");
      document.body.appendChild(titleInput);
      titleInput.focus();
      fireEvent.keyDown(titleInput, { key: "k", metaKey: true });
      expect(screen.queryByTestId("pptx-ai-inline")).toBeNull();
      titleInput.remove();
      fireEvent.keyDown(screen.getByTestId("pptx-canvas-stage"), {
        key: "k",
        metaKey: true,
      });
      const aiPopover = await screen.findByTestId("pptx-ai-inline");
      expect(aiPopover.getAttribute("data-scope-kind")).toBe("object");
      fireEvent.keyDown(screen.getByTestId("pptx-ai-inline-input"), { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByTestId("pptx-ai-inline")).toBeNull();
      });

      // F9 AgentEdit 待裁决卡片接受
      const acceptBtn = await screen.findByTestId("pptx-card-accept-btn");
      fireEvent.click(acceptBtn);
      await waitFor(() => {
        expect(resolveCardSpy).toHaveBeenCalledWith("diff-1", "accept");
      });

      // 经 edSessionAdapter 单飞保存路由至 Rust savePptxSession
      const saveBtn = screen.getByTitle("保存 BPptx 草稿 (⌘S)") as HTMLButtonElement;
      await waitFor(() => {
        expect(saveBtn.disabled).toBe(false);
      });
      fireEvent.click(saveBtn);
      await waitFor(() => {
        expect(saveSpy).toHaveBeenCalledWith("sess-pptx-1", false);
      });
    } finally {
      openSpy.mockRestore();
      renderSpy.mockRestore();
      promoteSpy.mockRestore();
      listCardsSpy.mockRestore();
      resolveCardSpy.mockRestore();
      applySpy.mockRestore();
      saveSpy.mockRestore();
      closeSpy.mockRestore();
      clearAllPptxV2Sessions();
      cleanup();
    }
    // 展开完整 Ribbon 托盘在 jsdom 下渲染成本较高（数百个按钮），给本重交互用例留出余量；
    // 断言本身未做任何放宽。
  }, 15000);

  it("ED-BPPTX-PRO-01: 增量预览复用、图表弹窗、6x6 建表网格、形状样式、内阴影/发光滤镜与对象级 AI 交互", async () => {
    const { mergeIncrementalPreviewDeck } = await import("./pptx/incrementalPreview");
    const { buildElementEffectFilter, computeInnerShadowFilterSpec } = await import(
      "../prv/pptx-renderer/svgFills"
    );
    const { ChartDataModal } = await import("./pptx/ChartDataModal");
    const { PptxRibbon } = await import("./pptx/PptxRibbon");
    const { SlideCanvasStage } = await import("./pptx/SlideCanvasStage");

    // 1. 增量预览复用：仅 slide2.xml 受影响时保留 slide1.xml 与 mediaUrls 引用
    const slide1Ref = { path: "ppt/slides/slide1.xml", originalXml: "", bodyPrefix: "", bodySuffix: "", elements: [] } as any;
    const slide2Old = { path: "ppt/slides/slide2.xml", originalXml: "old", bodyPrefix: "", bodySuffix: "", elements: [] } as any;
    const slide2New = { path: "ppt/slides/slide2.xml", originalXml: "new", bodyPrefix: "", bodySuffix: "", elements: [] } as any;
    const prevDeck = { deck: { size: { cx: 12192000, cy: 6858000 }, slides: [slide1Ref, slide2Old] }, mediaUrls: { "a.png": "blob:1" } } as any;
    const nextDeck = { deck: { size: { cx: 12192000, cy: 6858000 }, slides: [{ ...slide1Ref }, slide2New] }, mediaUrls: { "a.png": "blob:1" } } as any;
    const merged = mergeIncrementalPreviewDeck(prevDeck, nextDeck, ["ppt/slides/slide2.xml"]);
    expect(merged.deck.slides[0]).toBe(slide1Ref);
    expect(merged.deck.slides[1]).toBe(slide2New);
    expect(merged.mediaUrls).toBe(prevDeck.mediaUrls);

    // 2. 内阴影与发光滤镜校准
    expect(
      buildElementEffectFilter(
        { dist: 38100, dirDeg: 45, blurRad: 38100, color: "rgba(0,0,0,0.4)" },
        { color: "#38bdf8", radius: 76200 },
      ),
    ).toContain("drop-shadow(0 0");
    expect(
      buildElementEffectFilter({ dist: 38100, dirDeg: 45, blurRad: 38100, color: "#000", inner: true }),
    ).toBeUndefined();
    expect(
      computeInnerShadowFilterSpec({ dist: 38100, dirDeg: 0, blurRad: 38100, color: "#111", inner: true }),
    ).toMatchObject({ dx: 4, dy: 0, floodColor: "#111" });

    // 3. ChartDataModal 单元格编辑触发 set_chart_point
    const committed: any[] = [];
    const chartTarget = {
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "9", groupPath: [], kind: "chart" },
      name: "营收柱状图",
      x: 0,
      y: 0,
      cx: 1000000,
      cy: 1000000,
      rot: 0,
      text: null,
      capabilities: ["edit_chart_data"],
      objectHash: "h",
    };
    const fakeChartEl = {
      id: "9",
      type: "chart",
      chart: {
        kind: "bar",
        categories: ["Q1", "Q2"],
        series: [{ name: "营收", values: [120, 180] }],
      },
    } as any;
    const { unmount: unmountModal } = render(
      <ChartDataModal
        chartEl={fakeChartEl}
        selectedObj={chartTarget}
        onClose={() => {}}
        onCommitOps={(ops) => committed.push(...ops)}
      />,
    );
    const cell01 = screen.getByTestId("pptx-chart-cell-0-1");
    fireEvent.change(cell01, { target: { value: "215" } });
    fireEvent.blur(cell01);
    expect(committed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "set_chart_point", seriesIndex: 0, pointIndex: 1, expectedValue: 180, newValue: 215 }),
      ]),
    );
    unmountModal();

    // 4. PptxRibbon 6x6 建表网格触发 insert_table & 形状格式触发 set_shape_style
    const ribbonOps: any[] = [];
    const activeProjSlide = {
      slideIndex: 1,
      slidePart: "ppt/slides/slide1.xml",
      title: "测试页",
      notesText: "",
      objects: [
        {
          refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "2", groupPath: [], kind: "shape" },
          name: "卡片",
          x: 500000,
          y: 500000,
          cx: 2000000,
          cy: 1000000,
          rot: 0,
          text: "标题",
          capabilities: ["edit_text", "move_resize"],
          objectHash: "h2",
        },
      ],
    };
    const { rerender: rerenderRibbon, unmount: unmountRibbon } = render(
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab="insert"
        onSelectTab={() => {}}
        contextTab="shape_format"
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={activeProjSlide}
        selectedObj={activeProjSlide.objects[0]!}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="properties"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={() => {}}
        onUndo={() => {}}
        onRedo={() => {}}
        onCommitOps={(ops) => ribbonOps.push(...ops)}
        onMoveSlide={() => {}}
        onClearSelection={() => {}}
        onStartSlideshow={() => {}}
        onZoomChange={() => {}}
        onLeftRailModeChange={() => {}}
        onRightDrawerModeChange={() => {}}
        onToggleNotes={() => {}}
      />,
    );
    // 托盘默认折叠：固定/展开后「插入」栏的建表入口才挂载。
    // 固定态在模块级跨用例保留，因此仅在未固定时点击。
    const proRibbonPin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (proRibbonPin.getAttribute("aria-pressed") !== "true") {
      fireEvent.click(proRibbonPin);
    }
    fireEvent.click(screen.getByTestId("pptx-insert-table-trigger"));
    fireEvent.click(screen.getByTestId("pptx-table-grid-3x4"));
    expect(ribbonOps).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "insert_table", rows: 3, cols: 4 })]),
    );
    rerenderRibbon(
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab="shape_format"
        onSelectTab={() => {}}
        contextTab="shape_format"
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={activeProjSlide}
        selectedObj={activeProjSlide.objects[0]!}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="properties"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={() => {}}
        onUndo={() => {}}
        onRedo={() => {}}
        onCommitOps={(ops) => ribbonOps.push(...ops)}
        onMoveSlide={() => {}}
        onClearSelection={() => {}}
        onStartSlideshow={() => {}}
        onZoomChange={() => {}}
        onLeftRailModeChange={() => {}}
        onRightDrawerModeChange={() => {}}
        onToggleNotes={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId("pptx-shape-nofill-btn"));
    expect(ribbonOps).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "set_shape_style", noFill: true })]),
    );
    unmountRibbon();

    // 5. SlideCanvasStage 对象级 AI Diff 角标（不私造独立 AI 旁路按钮，严格对齐 Binder 三层架构）
    const { objectKey } = await import("./pptx/types");
    const { unmount: unmountStage } = render(
      <SlideCanvasStage
        relPath="deck.draft.pptx"
        displaySlide={slide1Ref}
        activeProjSlide={activeProjSlide}
        slideSize={{ cx: 12192000, cy: 6858000 }}
        mediaUrls={{}}
        mainScale={0.6}
        selectedKey={objectKey(activeProjSlide.objects[0]!)}
        pendingAiCard={{
          diffId: "diff-obj",
          opCount: 1,
          affectedSlideParts: ["ppt/slides/slide1.xml"],
          affectedObjectKeys: ["ppt/slides/slide1.xml::2"],
        }}
        onSelectKey={() => {}}
        onCommitOps={() => {}}
      />,
    );
    expect(screen.getByTestId("pptx-obj-ai-badge-2")).toBeTruthy();
    expect(screen.queryByTestId("pptx-float-ai-trigger")).toBeNull();
    unmountStage();
    cleanup();
  });

  it("ED-BPPTX-CANVAS-ALIGN-01: 多选对齐数学（单选相对幻灯片由容器传入）", async () => {
    const { alignBoxes, boundingBox } = await import("./pptx/canvasMath");
    const boxes = [
      { x: 100, y: 50, cx: 100, cy: 40 },
      { x: 400, y: 300, cx: 50, cy: 100 },
    ];
    const container = boundingBox(boxes);
    expect(container).toEqual({ x: 100, y: 50, cx: 350, cy: 350 });
    expect(alignBoxes(boxes, "left", container).map((b) => b.x)).toEqual([100, 100]);
    expect(alignBoxes(boxes, "right", container).map((b) => b.x)).toEqual([350, 400]);
    expect(alignBoxes(boxes, "center", container).map((b) => b.x)).toEqual([225, 250]);
    expect(alignBoxes(boxes, "top", container).map((b) => b.y)).toEqual([50, 50]);
    expect(alignBoxes(boxes, "bottom", container).map((b) => b.y)).toEqual([360, 300]);
    expect(alignBoxes(boxes, "middle", container).map((b) => b.y)).toEqual([205, 175]);
    // 纯函数不修改入参；宽高保持不变。
    expect(boxes[0]).toEqual({ x: 100, y: 50, cx: 100, cy: 40 });
    expect(alignBoxes(boxes, "left", container)[0]).toMatchObject({ cx: 100, cy: 40 });

    // Ribbon 真实控件：单选对齐 + ≥3 多选分布都经回调下发。
    const alignSpy = vi.fn();
    const distributeSpy = vi.fn();
    const selected = {
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "2", groupPath: [], kind: "shape" },
      name: "卡片",
      x: 100,
      y: 50,
      cx: 100,
      cy: 40,
      rot: 0,
      text: "卡片",
      capabilities: ["edit_text", "move_resize"],
      objectHash: "h2",
    } as any;
    const { unmount } = render(
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab="home"
        onSelectTab={() => {}}
        contextTab={null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={{
          slideIndex: 0,
          slidePart: "ppt/slides/slide1.xml",
          title: "对齐页",
          notesText: "",
          objects: [selected],
        }}
        selectedObj={selected}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="closed"
        notesOpen={false}
        pendingReviewCount={0}
        multiSelectedCount={3}
        onAlignObjects={alignSpy}
        onDistributeObjects={distributeSpy}
        onSave={() => {}}
        onUndo={() => {}}
        onRedo={() => {}}
        onCommitOps={() => {}}
        onMoveSlide={() => {}}
        onClearSelection={() => {}}
        onStartSlideshow={() => {}}
        onZoomChange={() => {}}
        onLeftRailModeChange={() => {}}
        onRightDrawerModeChange={() => {}}
        onToggleNotes={() => {}}
      />,
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);
    fireEvent.click(screen.getByTestId("pptx-align-trigger"));
    fireEvent.click(screen.getByTestId("pptx-align-left"));
    expect(alignSpy).toHaveBeenCalledWith("left");
    fireEvent.click(screen.getByTestId("pptx-align-trigger"));
    fireEvent.click(screen.getByTestId("pptx-distribute-horizontal"));
    expect(distributeSpy).toHaveBeenCalledWith("horizontal");
    unmount();
  });

  it("ED-BPPTX-CANVAS-DISTRIBUTE-01: 横向/纵向等距分布数学（<3 原样返回）", async () => {
    const { distributeBoxes } = await import("./pptx/canvasMath");
    const horizontal = [
      { x: 0, y: 0, cx: 100, cy: 20 },
      { x: 150, y: 0, cx: 40, cy: 20 },
      { x: 500, y: 0, cx: 100, cy: 20 },
    ];
    // span=600, occupied=240 → gap=180；首尾不动，中间落到 280。
    expect(distributeBoxes(horizontal, "horizontal").map((b) => b.x)).toEqual([0, 280, 500]);

    const vertical = [
      { x: 0, y: 0, cx: 40, cy: 50 },
      { x: 0, y: 100, cx: 40, cy: 50 },
      { x: 0, y: 400, cx: 40, cy: 100 },
    ];
    // span=500, occupied=200 → gap=150。
    expect(distributeBoxes(vertical, "vertical").map((b) => b.y)).toEqual([0, 200, 400]);

    const two = [
      { x: 10, y: 10, cx: 20, cy: 20 },
      { x: 100, y: 100, cx: 20, cy: 20 },
    ];
    expect(distributeBoxes(two, "horizontal")).toEqual(two);
  });

  it("ED-BPPTX-CANVAS-RUNMAP-01: 选区偏移映射到段落/Run 索引（字段 run 跳过 XML 计数）", async () => {
    const { buildRichRunSpans, buildRunStyleOps, resolveRunRangeForSelection, resolveWordRange } =
      await import("./pptx/textEditMath");
    const displayEl = {
      id: "2",
      type: "text",
      text: {
        paragraphs: [
          {
            runs: [
              { text: "粗体", bold: true },
              { text: "正文" },
              { text: "字段", field: "slidenum" },
              { text: "尾注", italic: true },
            ],
          },
        ],
      },
    } as any;
    const fullText = "粗体正文字段尾注";
    const spans = buildRichRunSpans(displayEl, fullText);
    // 字段 run 不占 a:r 索引，但占用字符偏移；尾注因此是 runIndex 2、偏移 [6,8)。
    expect(spans.map((s) => [s.paragraphIndex, s.runIndex, s.start, s.end])).toEqual([
      [0, 0, 0, 2],
      [0, 1, 2, 4],
      [0, 2, 6, 8],
    ]);
    expect(resolveRunRangeForSelection(spans, { start: 2, end: 8 }).map((s) => s.runIndex)).toEqual([1, 2]);
    expect(resolveRunRangeForSelection(spans, { start: 3, end: 4 }).map((s) => s.runIndex)).toEqual([1]);
    expect(resolveWordRange("标题：年度报告", 5)).toEqual({ start: 3, end: 7 });

    const obj = {
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "2", groupPath: [], kind: "text" },
      name: "标题",
      x: 0,
      y: 0,
      cx: 100,
      cy: 100,
      rot: 0,
      text: fullText,
      capabilities: ["edit_text"],
      objectHash: "h",
    } as any;
    const ops = buildRunStyleOps(obj, displayEl, { start: 2, end: 7 }, { italic: true });
    expect(ops).toEqual([
      expect.objectContaining({ kind: "set_run_text_style", paragraphIndex: 0, runIndex: 1, italic: true }),
      expect.objectContaining({ kind: "set_run_text_style", paragraphIndex: 0, runIndex: 2, italic: true }),
    ]);
    // 无文本模型时的诚实回退：按“整段视为单 run”发 paragraphIndex 0 / runIndex 0。
    const fallback = buildRunStyleOps({ ...obj, text: "标题" }, null, { start: 0, end: 0 }, { bold: true });
    expect(fallback).toEqual([
      expect.objectContaining({ kind: "set_run_text_style", paragraphIndex: 0, runIndex: 0, bold: true }),
    ]);

    // 画布内选区浮条：textarea 选区 [2,4) 落在第二个 a:r，加粗只发该 run。
    const { SlideCanvasStage } = await import("./pptx/SlideCanvasStage");
    const textEl = {
      id: "2",
      type: "text",
      anchor: { spIndex: 0, originalXml: "", range: [0, 0] },
      transform: { offset: { x: 0, y: 0, cx: 100, cy: 100 }, rot: 0, flipH: false, flipV: false },
      text: displayEl.text,
    } as any;
    const stageOps: any[] = [];
    const { unmount } = render(
      <SlideCanvasStage
        displaySlide={
          {
            path: "ppt/slides/slide1.xml",
            originalXml: "",
            bodyPrefix: "",
            bodySuffix: "",
            elements: [textEl],
          } as any
        }
        activeProjSlide={{
          slideIndex: 0,
          slidePart: "ppt/slides/slide1.xml",
          title: "文字页",
          notesText: "",
          objects: [obj],
        }}
        slideSize={{ cx: 12192000, cy: 6858000 }}
        mediaUrls={{}}
        mainScale={1}
        selectedKey={null}
        onSelectKey={() => {}}
        onCommitOps={(ops) => stageOps.push(...ops)}
      />,
    );
    fireEvent.doubleClick(screen.getByTestId("pptx-obj-2"));
    const inlineEditor = (await screen.findByTestId("pptx-inline-text-editor")) as HTMLTextAreaElement;
    inlineEditor.setSelectionRange(2, 4);
    fireEvent.click(screen.getByTestId("pptx-run-style-bold"));
    expect(stageOps).toEqual([
      expect.objectContaining({
        kind: "set_run_text_style",
        paragraphIndex: 0,
        runIndex: 1,
        bold: true,
      }),
    ]);
    unmount();
  });

  it("ED-BPPTX-CANVAS-TABLECELL-01: 合并单元格 span 矩形命中测试与画布直编提交", async () => {
    const { hitTestTableCell } = await import("./pptx/canvasMath");
    const { SlideCanvasStage } = await import("./pptx/SlideCanvasStage");
    const { emuToPx } = await import("../prv/pptxSlideRenderer");
    const cells = [
      { row: 0, col: 0, rowSpan: 2, colSpan: 2, x: 100, y: 100, cx: 200, cy: 200 },
      { row: 0, col: 2, rowSpan: 1, colSpan: 1, x: 300, y: 100, cx: 100, cy: 100 },
    ];
    // 合并原点携带 span 矩形：右下角仍命中同一个 origin cell。
    expect(hitTestTableCell(cells, 250, 250)).toBe(cells[0]);
    expect(hitTestTableCell(cells, 350, 150)).toBe(cells[1]);
    expect(hitTestTableCell(cells, 99, 150)).toBeNull();
    expect(hitTestTableCell(undefined, 0, 0)).toBeNull();

    // 画布直编：双击表格对象 → 输入框覆盖 span 单元格 → blur 用当前网格文本作 expectedText。
    const tableObj = {
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "10", groupPath: [], kind: "table" },
      name: "数据表",
      x: 100,
      y: 100,
      cx: 300,
      cy: 200,
      rot: 0,
      text: null,
      tableCells: cells,
      capabilities: ["edit_table_cell", "move_resize"],
      objectHash: "h10",
    };
    const tableEl = {
      id: "10",
      type: "table",
      anchor: { spIndex: 0, originalXml: "", range: [0, 0] },
      transform: { offset: { x: 100, y: 100, cx: 300, cy: 200 }, rot: 0, flipH: false, flipV: false },
      colWidths: [150, 150],
      rowHeights: [100, 100],
      rows: [
        [
          { text: { paragraphs: [{ runs: [{ text: "Q1" }] }] }, gridSpan: 2, rowSpan: 2 },
          { merged: true },
        ],
        [{ merged: true }, { merged: true }],
      ],
    } as any;
    const stageOps: any[] = [];
    const { unmount } = render(
      <SlideCanvasStage
        displaySlide={
          {
            path: "ppt/slides/slide1.xml",
            originalXml: "",
            bodyPrefix: "",
            bodySuffix: "",
            elements: [tableEl],
          } as any
        }
        activeProjSlide={{
          slideIndex: 0,
          slidePart: "ppt/slides/slide1.xml",
          title: "表格页",
          notesText: "",
          objects: [tableObj as any],
        }}
        slideSize={{ cx: 12192000, cy: 6858000 }}
        mediaUrls={{}}
        mainScale={1}
        selectedKey={null}
        onSelectKey={() => {}}
        onCommitOps={(ops) => stageOps.push(...ops)}
      />,
    );
    fireEvent.doubleClick(screen.getByTestId("pptx-obj-10"), {
      clientX: emuToPx(150),
      clientY: emuToPx(150),
    });
    const cellInput = await screen.findByTestId("pptx-table-cell-editor");
    expect(screen.getByTestId("pptx-table-cell-active")).toBeTruthy();
    fireEvent.change(cellInput, { target: { value: "Q1 调整" } });
    fireEvent.blur(cellInput);
    expect(stageOps).toEqual([
      expect.objectContaining({
        kind: "set_table_cell",
        row: 0,
        col: 0,
        expectedText: "Q1",
        newText: "Q1 调整",
      }),
    ]);
    unmount();
  });

  it("ED-BPPTX-CANVAS-CLIPBOARD-01: 多条目粘贴计划共享级联偏移并夹在画布内", async () => {
    const { planClipboardPaste } = await import("./pptx/canvasMath");
    const slideSize = { cx: 12_192_000, cy: 6_858_000 };
    const entries = [
      { x: 0, y: 0, cx: 1_000_000, cy: 500_000 },
      { x: 11_000_000, y: 6_000_000, cx: 1_000_000, cy: 500_000 },
    ];
    const plan = planClipboardPaste(entries, slideSize);
    expect(plan).toHaveLength(2);
    expect(plan[0]).toEqual({ x: 254_000, y: 254_000, cx: 1_000_000, cy: 500_000 });
    // 第二条右/下越界：位置夹到画布内，尺寸保持不变。
    expect(plan[1]).toEqual({ x: 11_192_000, y: 6_254_000, cx: 1_000_000, cy: 500_000 });
    expect(entries[0]).toEqual({ x: 0, y: 0, cx: 1_000_000, cy: 500_000 });
    // 连续粘贴按 cascade 递增偏移。
    expect(planClipboardPaste(entries, slideSize, { cascade: 2 })[0].x).toBe(508_000);
  });

  it("ED-BPPTX-CANVAS-PAINTER-01: 格式刷载荷复制填充/描边与文字样式，不覆盖继承值", async () => {
    const { buildFormatPainterOps } = await import("./pptx/textEditMath");
    const base = {
      name: "源",
      x: 0,
      y: 0,
      cx: 100,
      cy: 100,
      rot: 0,
      text: "格式样本",
      capabilities: ["edit_text", "move_resize"],
      objectHash: "h",
    };
    const source = {
      ...base,
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "2", groupPath: [], kind: "shape" },
      fillHex: "#112233",
      strokeHex: "#445566",
      strokeWidthPt: 2,
      fontSizePt: 30,
      fontFamily: "Arial",
      colorHex: "#000000",
      bold: true,
      italic: false,
      underline: true,
      strikethrough: null,
    } as any;
    const target = {
      ...base,
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "5", groupPath: [], kind: "shape" },
      fillHex: null,
      strokeHex: null,
      fontSizePt: null,
      capabilities: ["edit_text", "move_resize"],
    } as any;
    expect(buildFormatPainterOps(source, target)).toEqual([
      {
        kind: "set_shape_style",
        target: target.refId,
        fillHex: "#112233",
        strokeHex: "#445566",
        strokeWidthPt: 2,
      },
      {
        kind: "set_text_style",
        target: target.refId,
        fontSizePt: 30,
        fontFamily: "Arial",
        colorHex: "#000000",
        bold: true,
        italic: false,
        underline: true,
      },
    ]);
    // 表格/图表没有文字样式能力时不发出 set_text_style。
    const tableTarget = {
      ...target,
      refId: { slidePart: "ppt/slides/slide1.xml", shapeId: "9", groupPath: [], kind: "table" },
      capabilities: ["edit_table_cell", "move_resize"],
    };
    expect(buildFormatPainterOps(source, tableTarget)).toEqual([]);

    // 画布消费下一次对象点击：激活提示可见，点击目标对象只触发一次应用回调。
    const { SlideCanvasStage } = await import("./pptx/SlideCanvasStage");
    const applySpy = vi.fn();
    const { unmount } = render(
      <SlideCanvasStage
        displaySlide={
          { path: "ppt/slides/slide1.xml", originalXml: "", bodyPrefix: "", bodySuffix: "", elements: [] } as any
        }
        activeProjSlide={{
          slideIndex: 0,
          slidePart: "ppt/slides/slide1.xml",
          title: "格式刷页",
          notesText: "",
          objects: [source, target],
        }}
        slideSize={{ cx: 12192000, cy: 6858000 }}
        mediaUrls={{}}
        mainScale={1}
        selectedKey={null}
        onSelectKey={() => {}}
        onCommitOps={() => {}}
        formatPainterActive
        onApplyFormatPainter={applySpy}
      />,
    );
    expect(screen.getByTestId("pptx-format-painter-hint")).toBeTruthy();
    fireEvent.click(screen.getByTestId("pptx-obj-5"));
    expect(applySpy).toHaveBeenCalledTimes(1);
    expect(applySpy.mock.calls[0]![0]).toMatchObject({ refId: target.refId });
    unmount();
  });

  it("ED-BPPTX-CANVAS-LAYOUT-01: 版式下拉展示当前版式并为当前页发出 set_slide_layout", async () => {
    const ribbonOps: any[] = [];
    const layouts = [
      { layoutPart: "ppt/slideLayouts/slideLayout1.xml", layoutName: "标题幻灯片", masterPart: "ppt/slideMasters/slideMaster1.xml" },
      { layoutPart: "ppt/slideLayouts/slideLayout2.xml", layoutName: "标题和内容", masterPart: "ppt/slideMasters/slideMaster1.xml" },
    ];
    const { unmount } = render(
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab="home"
        onSelectTab={() => {}}
        contextTab={null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={{
          slideIndex: 0,
          slidePart: "ppt/slides/slide1.xml",
          title: "测试页",
          notesText: "",
          objects: [],
        }}
        selectedObj={null}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="closed"
        notesOpen={false}
        pendingReviewCount={0}
        layouts={layouts}
        currentLayoutPart="ppt/slideLayouts/slideLayout1.xml"
        onSave={() => {}}
        onUndo={() => {}}
        onRedo={() => {}}
        onCommitOps={(ops) => ribbonOps.push(...ops)}
        onMoveSlide={() => {}}
        onClearSelection={() => {}}
        onStartSlideshow={() => {}}
        onZoomChange={() => {}}
        onLeftRailModeChange={() => {}}
        onRightDrawerModeChange={() => {}}
        onToggleNotes={() => {}}
      />,
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);
    expect(screen.getByTestId("pptx-layout-current").textContent).toBe("标题幻灯片");
    fireEvent.click(screen.getByTestId("pptx-layout-trigger"));
    fireEvent.click(screen.getByTestId("pptx-layout-option-1"));
    expect(ribbonOps).toEqual([
      expect.objectContaining({
        kind: "set_slide_layout",
        slidePart: "ppt/slides/slide1.xml",
        layoutPart: "ppt/slideLayouts/slideLayout2.xml",
      }),
    ]);
    unmount();
  });

  it("ED-BPPTX-CANVAS-GEOMETRYBATCH-01: 多选对齐生成单批 set_geometry 且保留旋转", async () => {
    const { buildGeometryBatchOps } = await import("./pptx/canvasMath");
    const refId = (shapeId: string) => ({
      slidePart: "ppt/slides/slide1.xml",
      shapeId,
      groupPath: [],
      kind: "shape",
    });
    const objects = [
      { refId: refId("2"), rot: 0 },
      { refId: refId("5"), rot: 90 * 60_000 },
      { refId: refId("7"), rot: 0 },
    ];
    const boxes = [
      { x: 0, y: 0, cx: 100, cy: 50 },
      { x: 200, y: 100, cx: 100, cy: 50 },
      { x: 500, y: 300, cx: 100, cy: 50 },
    ];
    const ops = buildGeometryBatchOps(objects, boxes);
    expect(ops).toHaveLength(3);
    expect(ops.map((op) => op.kind)).toEqual(["set_geometry", "set_geometry", "set_geometry"]);
    expect(ops.map((op) => [op.x, op.y, op.cx, op.cy, op.rot])).toEqual([
      [0, 0, 100, 50, 0],
      [200, 100, 100, 50, 90 * 60_000],
      [500, 300, 100, 50, 0],
    ]);
    // 批内目标顺序与对象顺序一致，供一次 commitOps 单撤销步提交。
    expect(ops.map((op) => op.target.shapeId)).toEqual(["2", "5", "7"]);
  });

  it("ED-BPPTX-EXPORT-SLIDESHOW-01: parseSlideAnimations 从 p:timing 解析 spid/效果/顺序与形状序号", async () => {
    const { parseSlideAnimations } = await import("./pptx/SlideshowOverlay");
    const timingSlideXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ',
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ',
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
      '<p:cSld><p:spTree>',
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="标题"/></p:nvSpPr></p:sp>',
      '<p:sp><p:nvSpPr><p:cNvPr id="4" name="要点"/></p:nvSpPr></p:sp>',
      '<p:pic><p:nvPicPr><p:cNvPr id="3" name="图片"/></p:nvPicPr></p:pic>',
      '</p:spTree></p:cSld><p:timing><p:tnLst><p:par>',
      '<p:cTn id="1" dur="indefinite" nodeType="tmRoot"><p:childTnLst>',
      '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq">',
      '<p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:childTnLst>',
      '<p:par><p:cTn id="4" fill="hold" nodeType="clickEffect" presetID="10" presetClass="entr">',
      '<p:childTnLst><p:animEffect transition="in" filter="fade"><p:cBhvr>',
      '<p:cTn id="5" dur="500"/><p:tgtEl><p:spTgt spid="2"/></p:tgtEl>',
      '</p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>',
      '<p:par><p:cTn id="6" fill="hold" nodeType="clickEffect" presetID="2" presetClass="entr">',
      '<p:childTnLst><p:animEffect transition="in" filter="slide(fromBottom)"><p:cBhvr>',
      '<p:cTn id="7" dur="500"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl>',
      '</p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>',
      '<p:par><p:cTn id="8" fill="hold" nodeType="withEffect" presetID="23" presetClass="entr">',
      '<p:childTnLst><p:animEffect transition="in" filter="zoom"><p:cBhvr>',
      '<p:cTn id="9" dur="500"/><p:tgtEl><p:spTgt spid="3"/></p:tgtEl>',
      '</p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>',
      '</p:childTnLst></p:cTn></p:par>',
      '</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par>',
      '</p:tnLst></p:timing></p:sld>',
    ].join("");

    const plan = parseSlideAnimations(timingSlideXml);
    expect(plan.hasTiming).toBe(true);
    // spid 按 XML 顶层形状顺序映射为 shapeIndex（sp#2→0、sp#4→1、pic#3→2）。
    expect(plan.steps.map((step) => [step.order, step.spid, step.effect, step.shapeIndex, step.trigger]))
      .toEqual([
        [0, "2", "fade", 0, "click"],
        [1, "4", "flyIn", 1, "click"],
        [2, "3", "zoom", 2, "with"],
      ]);

    // 无 timing / 损坏 XML 一律降级为空计划（仅切页过渡），绝不抛错中断放映。
    const noTiming = parseSlideAnimations("<p:sld><p:cSld/></p:sld>");
    expect(noTiming.hasTiming).toBe(false);
    expect(noTiming.steps).toHaveLength(0);
    expect(noTiming.warning).toBeTruthy();
    expect(() => parseSlideAnimations('<p:sld><p:timing><p:cTn presetClass="entr">')).not.toThrow();
    expect(parseSlideAnimations("").steps).toHaveLength(0);
  });

  it("ED-BPPTX-EXPORT-SLIDESHOW-01: 动画步进状态机先逐条播动画再翻页，末页停在原地", async () => {
    const { advanceSlideshowCursor, retreatSlideshowCursor } = await import(
      "./pptx/SlideshowOverlay"
    );
    const first = advanceSlideshowCursor({ slideIndex: 0, revealed: 0 }, 2, 2);
    expect(first.kind).toBe("animation");
    expect(first.cursor).toEqual({ slideIndex: 0, revealed: 1 });
    const second = advanceSlideshowCursor(first.cursor, 2, 2);
    expect(second.kind).toBe("animation");
    expect(second.cursor).toEqual({ slideIndex: 0, revealed: 2 });
    // 动画播完后的下一步才翻页，并重置新页的动画进度。
    const turn = advanceSlideshowCursor(second.cursor, 2, 2);
    expect(turn.kind).toBe("slide");
    expect(turn.cursor).toEqual({ slideIndex: 1, revealed: 0 });
    // 末页仍有动画时继续播动画；动画播完返回 end，不越界。
    expect(advanceSlideshowCursor({ slideIndex: 1, revealed: 0 }, 1, 2).kind).toBe("animation");
    expect(advanceSlideshowCursor({ slideIndex: 1, revealed: 1 }, 1, 2).kind).toBe("end");
    expect(advanceSlideshowCursor({ slideIndex: 0, revealed: 0 }, 0, 2).kind).toBe("slide");
    expect(advanceSlideshowCursor({ slideIndex: 0, revealed: 0 }, 0, 0).kind).toBe("end");
    // ← 回退到上一页时直接展示该页全部动画。
    expect(retreatSlideshowCursor({ slideIndex: 1, revealed: 0 }, [2, 0])).toEqual({
      slideIndex: 0,
      revealed: 2,
    });
  });

  it("ED-BPPTX-EXPORT-SLIDESHOW-01: 批注层切页清空、同页保留、清除按钮归零", async () => {
    const { reduceAnnotationLayer } = await import("./pptx/SlideshowOverlay");
    let state = reduceAnnotationLayer(
      { slideKey: null, strokes: 0 },
      { type: "slideChange", slideKey: "ppt/slides/slide1.xml" },
    );
    state = reduceAnnotationLayer(state, { type: "addStroke" });
    state = reduceAnnotationLayer(state, { type: "addStroke" });
    expect(state.strokes).toBe(2);
    // 切页 → 批注清空（永不写入文档/会话）。
    const nextSlide = reduceAnnotationLayer(state, {
      type: "slideChange",
      slideKey: "ppt/slides/slide2.xml",
    });
    expect(nextSlide).toEqual({ slideKey: "ppt/slides/slide2.xml", strokes: 0 });
    // 同页重渲染 / 演讲者视图切换不清空已画批注。
    expect(
      reduceAnnotationLayer(nextSlide, {
        type: "slideChange",
        slideKey: "ppt/slides/slide2.xml",
      }),
    ).toBe(nextSlide);
    expect(reduceAnnotationLayer(state, { type: "clear" })).toEqual({
      slideKey: "ppt/slides/slide1.xml",
      strokes: 0,
    });
  });

  it("ED-BPPTX-EXPORT-SLIDESHOW-01: 切页过渡映射为 300ms CSS 类并支持 XML 解析", async () => {
    const {
      parseSlideTransition,
      resolveTransitionClass,
      resolveTransitionDurationMs,
    } = await import("./pptx/SlideshowOverlay");
    expect(resolveTransitionClass("fade")).toBe("pptx-transition-fade");
    expect(resolveTransitionClass("push")).toBe("pptx-transition-push");
    expect(resolveTransitionClass("wipe")).toBe("pptx-transition-wipe");
    expect(resolveTransitionClass("cover")).toBe("pptx-transition-push");
    expect(resolveTransitionClass("cut")).toBeNull();
    expect(resolveTransitionClass(null)).toBeNull();
    expect(resolveTransitionClass(undefined)).toBeNull();
    expect(resolveTransitionDurationMs("med")).toBe(300);
    expect(resolveTransitionDurationMs("fast")).toBe(180);
    expect(resolveTransitionDurationMs("slow")).toBe(450);
    expect(
      parseSlideTransition('<p:sld><p:transition spd="med"><p:fade/></p:transition></p:sld>'),
    ).toBe("fade");
    expect(
      parseSlideTransition('<p:sld><p:transition><p:push dir="u"/></p:transition></p:sld>'),
    ).toBe("push");
    expect(
      parseSlideTransition('<p:sld><p:transition><p:wipe dir="l"/></p:transition></p:sld>'),
    ).toBe("wipe");
    expect(parseSlideTransition("<p:sld/>")).toBeNull();
  });

  it("ED-BXLSX-FOUNDATION-01: SheetEditor Canvas 宿主挂载与公式编辑栏", async () => {
    const { clearAllXlsxV2Sessions } = await import("../../xlsxEngine");
    const { SheetEditor } = await import("./SheetEditor");
    const { getEditorHostDescriptor } = await import("./editorHostRegistry");

    expect(getEditorHostDescriptor("sheet").implemented).toBe(true);

    // P2-2 后旧前端解析/补丁引擎已删除；此处只验证 Canvas 宿主契约。
    render(<SheetEditor path="budget.draft.xlsx" />);
    const host = await screen.findByTestId("sheet-editor");
    expect(host.querySelector("canvas")).toBeTruthy();
    expect(screen.getByLabelText("公式与单元格编辑栏")).toBeTruthy();
    expect(screen.queryByLabelText("单元格 B1")).toBeNull();
    clearAllXlsxV2Sessions();
    cleanup();
  });
});

describe("EditorToolbar · 本地打开", () => {
  afterEach(cleanup);

  it("点击「本地打开」单按钮触发回调并展示状态提示；未传回调时不渲染", async () => {
    const mockEditor = {
      chain: () => ({}),
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    const onOpenExternal = vi.fn(async () => ({ ok: true, message: "未检测到本地办公工具，已打开文件位置" }));
    render(
      <EditorToolbar
        editor={mockEditor}
        zoom={1}
        onZoomIn={() => undefined}
        onZoomOut={() => undefined}
        onZoomReset={() => undefined}
        onOpenExternal={onOpenExternal}
      />,
    );

    const btn = screen.getByRole("button", { name: "本地打开" });
    fireEvent.click(btn);
    await waitFor(() => {
      expect(onOpenExternal).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("未检测到本地办公工具，已打开文件位置")).toBeTruthy();

    cleanup();
    render(
      <EditorToolbar
        editor={mockEditor}
        zoom={1}
        onZoomIn={() => undefined}
        onZoomOut={() => undefined}
        onZoomReset={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "本地打开" })).toBeNull();
  });
});

describe("EditorToolbar & watermark · 水印样式编辑与 VML 双向解析", () => {
  afterEach(cleanup);

  it("工具栏水印面板支持编辑排布/大小/深浅/颜色，并与 VML XML 双向往返", async () => {
    const {
      patchWatermarkInHeaderXml,
      readWatermarkStyle,
      readWatermarkText,
    } = await import("../../docxEngine/watermark");

    const updated = patchWatermarkInHeaderXml(
      '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>页眉</w:t></w:r></w:p></w:hdr>',
      "草稿",
      { color: "#93C5FD", opacity: 0.55, rotation: 0, size: "lg", fontFamily: "PingFang SC" },
    );
    expect(updated).toContain("页眉");
    expect(readWatermarkText(updated)).toBe("草稿");
    expect(readWatermarkStyle(updated)).toEqual({
      color: "#93C5FD",
      opacity: 0.55,
      rotation: 0,
      size: "lg",
      fontFamily: "PingFang SC",
    });

    const mockEditor = {
      chain: () => ({}),
      isActive: () => false,
      getAttributes: () => ({}),
      can: () => ({ undo: () => true, redo: () => true }),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as Editor;
    const onUpdatePageSetup = vi.fn();

    render(
      <EditorToolbar
        editor={mockEditor}
        zoom={1}
        onZoomIn={() => undefined}
        onZoomOut={() => undefined}
        onZoomReset={() => undefined}
        paper="A4"
        orientation="portrait"
        pageSetup={{
          paperSize: "A4",
          orientation: "portrait",
          marginTopMm: 25.4,
          marginRightMm: 25.4,
          marginBottomMm: 25.4,
          marginLeftMm: 25.4,
          columns: 1,
          showPageNumber: false,
          watermark: "草稿",
          watermarkStyle: { color: "#CBD5E1", opacity: 0.38, rotation: -45, size: "md" },
        }}
        onUpdatePageSetup={onUpdatePageSetup}
      />,
    );

    openRibbonTab("页面");
    const wmDetails = screen.getByTitle(/^页面水印（当前：/).closest("details");
    expect(wmDetails).not.toBeNull();
    wmDetails!.setAttribute("open", "");
    fireEvent.click(screen.getByRole("button", { name: "水平水印 (0°)" }));
    expect(onUpdatePageSetup).toHaveBeenCalledWith({
      watermarkStyle: expect.objectContaining({ rotation: 0 }),
    });

    fireEvent.click(screen.getByRole("button", { name: "水印字号：大" }));
    expect(onUpdatePageSetup).toHaveBeenCalledWith({
      watermarkStyle: expect.objectContaining({ size: "lg" }),
    });

    fireEvent.click(screen.getByRole("button", { name: "水印透明度 55%" }));
    expect(onUpdatePageSetup).toHaveBeenCalledWith({
      watermarkStyle: expect.objectContaining({ opacity: 0.55 }),
    });

    fireEvent.click(screen.getByRole("button", { name: "水印颜色 #93C5FD" }));
    expect(onUpdatePageSetup).toHaveBeenCalledWith({
      watermarkStyle: expect.objectContaining({ color: "#93C5FD" }),
    });
  });

  // covers: BR-ED-DATA-003, BR-DOC-DATA-002
  it("DOCX 插入下拉支持竖排/90°/270° 文本框，上下文「形状格式」栏支持多角度方向切换与宽高互换", async () => {
    const { act } = await import("@testing-library/react");
    const { Editor } = await import("@tiptap/core");
    const { NodeSelection } = await import("@tiptap/pm/state");
    const { buildEditorExtensions } = await import("./extensions");

    const editor = new Editor({
      extensions: buildEditorExtensions(),
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "正文" }] }] },
    });

    const { rerender } = render(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={() => undefined}
        onZoomOut={() => undefined}
        onZoomReset={() => undefined}
        paper="A4"
        orientation="portrait"
      />,
    );

    openRibbonTab("插入");
    fireEvent.click(screen.getByTitle("插入竖排文本框"));

    let tbPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "protectedDocxObject" && node.attrs.docxProtectedKind === "textbox") {
        tbPos = pos;
        return false;
      }
    });
    expect(tbPos).toBeGreaterThanOrEqual(0);
    const inserted = editor.state.doc.nodeAt(tbPos)!;
    expect(inserted.attrs.textDirection).toBe("tbRl");
    expect(String(inserted.attrs.paperStyle)).toContain("width:96pt");
    expect(String(inserted.attrs.paperStyle)).toContain("height:240pt");

    // 选中文本框并进入「形状格式」上下文栏，切换为横排（lrTb），验证 textDirection 清除且宽高互换
    await act(async () => {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, tbPos)));
    });
    rerender(
      <EditorToolbar
        editor={editor}
        zoom={1}
        onZoomIn={() => undefined}
        onZoomOut={() => undefined}
        onZoomReset={() => undefined}
        paper="A4"
        orientation="portrait"
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "形状格式" }));
    const dirSelect = screen.getByLabelText("文本框文字方向");
    fireEvent.change(dirSelect, { target: { value: "lrTb" } });
    const afterHorz = editor.state.doc.nodeAt(tbPos)!;
    expect(afterHorz.attrs.textDirection).toBeNull();
    expect(String(afterHorz.attrs.paperStyle)).toContain("width:320px");
    expect(String(afterHorz.attrs.paperStyle)).toContain("min-height:128px");

    // 切为旋转 270°（btLr）
    fireEvent.change(screen.getByLabelText("文本框文字方向"), { target: { value: "btLr" } });
    expect(editor.state.doc.nodeAt(tbPos)!.attrs.textDirection).toBe("btLr");
    editor.destroy();
  });

  // covers: BR-ED-DATA-003, BR-DOC-DATA-002
  it("PPTX 工具栏支持插入竖排/多角度文本框，并可在开始栏切换文字方向与自动互换宽高", async () => {
    const { PptxRibbon } = await import("./pptx/PptxRibbon");
    const onCommitOps = vi.fn();
    const slideObj = {
      refId: {
        slidePart: "ppt/slides/slide1.xml",
        shapeId: "4",
        creationId: undefined,
        groupPath: [],
        kind: "textbox",
      },
      name: "TextBox 4",
      x: 914400,
      y: 914400,
      cx: 3657600,
      cy: 914400,
      rot: 0,
      text: "示例文本",
      textDirection: null,
      capabilities: ["move_resize", "delete", "z_order", "edit_text"],
      objectHash: "abc",
    };
    const activeProjSlide = {
      slideIndex: 0,
      slidePart: "ppt/slides/slide1.xml",
      title: "Slide 1",
      notesText: "",
      objects: [slideObj],
    };

    const { rerender } = render(
      <PptxRibbon
        fileName="demo.draft.pptx"
        activeTab="home"
        onSelectTab={() => undefined}
        contextTab={null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={activeProjSlide}
        selectedObj={slideObj}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="closed"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={() => undefined}
        onUndo={() => undefined}
        onRedo={() => undefined}
        onCommitOps={onCommitOps}
        onMoveSlide={() => undefined}
        onClearSelection={() => undefined}
        onStartSlideshow={() => undefined}
        onZoomChange={() => undefined}
        onLeftRailModeChange={() => undefined}
        onRightDrawerModeChange={() => undefined}
        onToggleNotes={() => undefined}
      />,
    );

    // 展开 PPTX 工具栏托盘，在开始栏切换选中文本框为中文竖排（eaVert），同时互换 cx/cy。
    // 固定态在模块级跨用例保留，未固定时才点击，避免把已展开的托盘收起。
    const textDirRibbonPin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (textDirRibbonPin.getAttribute("aria-pressed") !== "true") {
      fireEvent.click(textDirRibbonPin);
    }
    fireEvent.click(screen.getByTestId("pptx-text-direction-eaVert"));
    expect(onCommitOps).toHaveBeenCalledWith([
      { kind: "set_text_style", target: slideObj.refId, textDirection: "eaVert" },
      {
        kind: "set_geometry",
        target: slideObj.refId,
        x: 914400,
        y: 914400,
        cx: 914400,
        cy: 3657600,
        rot: 0,
      },
    ]);

    // 切换到「插入」栏，插入竖排（旋转 270°）文本框
    rerender(
      <PptxRibbon
        fileName="demo.draft.pptx"
        activeTab="insert"
        onSelectTab={() => undefined}
        contextTab={null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={activeProjSlide}
        selectedObj={slideObj}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="closed"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={() => undefined}
        onUndo={() => undefined}
        onRedo={() => undefined}
        onCommitOps={onCommitOps}
        onMoveSlide={() => undefined}
        onClearSelection={() => undefined}
        onStartSlideshow={() => undefined}
        onZoomChange={() => undefined}
        onLeftRailModeChange={() => undefined}
        onRightDrawerModeChange={() => undefined}
        onToggleNotes={() => undefined}
      />,
    );
    fireEvent.click(screen.getByTestId("pptx-insert-textbox-vert270"));
    expect(onCommitOps).toHaveBeenLastCalledWith([
      expect.objectContaining({
        kind: "insert_textbox",
        slidePart: "ppt/slides/slide1.xml",
        cx: 914400,
        cy: 4114800,
        textDirection: "vert270",
      }),
    ]);
  });
});

describe("PPTX 画布框选交互（B8）", () => {
  it("空白处按下即进入框选并命中相交对象", async () => {
    const { SlideCanvasStage } = await import("./pptx/SlideCanvasStage");
    const { objectKey } = await import("./pptx/types");
    const slidePart = "ppt/slides/slide1.xml";
    const slideSize = { cx: 12192000, cy: 6858000 };
    const displaySlide = {
      path: slidePart,
      originalXml: "",
      bodyPrefix: "",
      bodySuffix: "",
      elements: [],
    };
    const projSlide = {
      slideIndex: 1,
      slidePart,
      title: "第 1 页",
      notesText: "",
      objects: [
        {
          refId: { slidePart, shapeId: "2", creationId: undefined, groupPath: [], kind: "title" },
          name: "标题 1",
          x: 100000,
          y: 100000,
          cx: 2000000,
          cy: 1000000,
          rot: 0,
          text: "标题",
          textDirection: null,
          capabilities: ["move_resize", "delete", "edit_text"],
          objectHash: "h1",
        },
        {
          refId: { slidePart, shapeId: "3", creationId: undefined, groupPath: [], kind: "textbox" },
          name: "TextBox 3",
          x: 4000000,
          y: 4000000,
          cx: 1000000,
          cy: 1000000,
          rot: 0,
          text: null,
          textDirection: null,
          capabilities: ["move_resize", "delete"],
          objectHash: "h2",
        },
      ],
    };
    const onSelectKey = vi.fn();
    const { container } = render(
      <SlideCanvasStage
        displaySlide={displaySlide as never}
        activeProjSlide={projSlide as never}
        slideSize={slideSize}
        mediaUrls={{}}
        mainScale={1}
        selectedKey={null}
        onSelectKey={onSelectKey}
        onCommitOps={() => {}}
      />,
    );
    const stage = container.querySelector<HTMLElement>('[data-testid="pptx-canvas-stage"]');
    expect(stage).toBeTruthy();
    // 交互遮罩层覆盖整个舞台：空白区按下的 target 是该层而非 stage 本身（B8 回归点）
    const overlay = Array.from(stage!.children).find(
      (el) =>
        (el as HTMLElement).style.position === "absolute" &&
        (el as HTMLElement).style.inset === "0",
    ) as HTMLElement | undefined;
    expect(overlay).toBeTruthy();

    fireEvent.mouseDown(overlay!, { clientX: 10, clientY: 10 });
    expect(container.querySelector('[data-testid="pptx-marquee-box"]')).toBeTruthy();
    fireEvent.mouseMove(window, { clientX: 200, clientY: 200 });
    fireEvent.mouseUp(window);
    expect(onSelectKey).toHaveBeenCalledWith(objectKey(projSlide.objects[0] as never));
    cleanup();
  });
});

describe("ED-PPTX-BATCH2-01: 投影回显与同步栅栏", () => {
  it("Ribbon 随选中对象切换同步字号、表格标志与隐藏页（不再保留本地假状态）", async () => {
    const { PptxRibbon } = await import("./pptx/PptxRibbon");
    const slidePart = "ppt/slides/slide1.xml";
    const baseObj = {
      refId: { slidePart, shapeId: "2", creationId: undefined, groupPath: [], kind: "textbox" },
      name: "TextBox 2",
      x: 914400,
      y: 914400,
      cx: 2000000,
      cy: 1000000,
      rot: 0,
      text: "示例",
      textDirection: null as null,
      capabilities: ["move_resize", "delete", "edit_text"],
      objectHash: "h-a",
    };
    const slide = {
      slideIndex: 0,
      slidePart,
      title: "第 1 页",
      notesText: "",
      hidden: false,
      transition: null as string | null,
      objects: [baseObj],
    };
    const noop = () => undefined;
    const renderRibbon = (props: {
      activeTab: "home" | "table_design" | "slideshow";
      selectedObj: typeof baseObj & {
        fontSizePt?: number;
        tableFlags?: { firstRow: boolean; bandRow: boolean };
      };
      activeProjSlide: typeof slide;
    }) => (
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab={props.activeTab}
        onSelectTab={noop}
        contextTab={props.activeTab === "home" ? null : null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={props.activeProjSlide}
        selectedObj={props.selectedObj as never}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="properties"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={noop}
        onUndo={noop}
        onRedo={noop}
        onCommitOps={noop}
        onMoveSlide={noop}
        onClearSelection={noop}
        onStartSlideshow={noop}
        onZoomChange={noop}
        onLeftRailModeChange={noop}
        onRightDrawerModeChange={noop}
        onToggleNotes={noop}
      />
    );

    const { rerender, unmount } = render(
      renderRibbon({
        activeTab: "home",
        selectedObj: { ...baseObj, fontSizePt: 24 },
        activeProjSlide: slide,
      }),
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);

    await waitFor(() => {
      expect((screen.getByTestId("pptx-style-fontsize-select") as HTMLInputElement).value).toBe("24");
    });
    rerender(
      renderRibbon({
        activeTab: "home",
        selectedObj: { ...baseObj, fontSizePt: 32 },
        activeProjSlide: slide,
      }),
    );
    await waitFor(() => {
      expect((screen.getByTestId("pptx-style-fontsize-select") as HTMLInputElement).value).toBe("32");
    });

    const tableObj = {
      ...baseObj,
      tableFlags: { firstRow: false, bandRow: true },
      capabilities: ["move_resize", "delete", "edit_table_cell"],
    };
    rerender(
      renderRibbon({
        activeTab: "table_design",
        selectedObj: tableObj,
        activeProjSlide: { ...slide, objects: [tableObj] },
      }),
    );
    expect(screen.getByTestId("pptx-table-first-row-btn").getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.getByTestId("pptx-table-band-row-btn").getAttribute("aria-pressed")).toBe(
      "true",
    );
    rerender(
      renderRibbon({
        activeTab: "table_design",
        selectedObj: { ...tableObj, tableFlags: { firstRow: true, bandRow: false } },
        activeProjSlide: slide,
      }),
    );
    expect(screen.getByTestId("pptx-table-first-row-btn").getAttribute("aria-pressed")).toBe(
      "true",
    );

    rerender(
      renderRibbon({
        activeTab: "slideshow",
        selectedObj: baseObj,
        activeProjSlide: { ...slide, hidden: true },
      }),
    );
    expect(screen.getByTestId("pptx-hide-slide-btn").getAttribute("aria-pressed")).toBe("true");
    rerender(
      renderRibbon({
        activeTab: "slideshow",
        selectedObj: baseObj,
        activeProjSlide: { ...slide, hidden: false },
      }),
    );
    expect(screen.getByTestId("pptx-hide-slide-btn").getAttribute("aria-pressed")).toBe("false");
    unmount();
  });

  it("页序变化时拒绝增量快路径，顺序一致时命中；失效选区可被识别", async () => {
    const { shouldUseFastPatch, isSelectionStale } = await import("./pptx/syncGuards");
    const { objectKey } = await import("./pptx/types");
    const projection = (parts: string[]) => ({
      slideWidthEmu: 12192000,
      slideHeightEmu: 6858000,
      slides: parts.map((slidePart, idx) => ({
        slideIndex: idx + 1,
        slidePart,
        title: `第 ${idx + 1} 页`,
        notesText: "",
        objects: [],
      })),
    });
    const s1 = "ppt/slides/slide1.xml";
    const s2 = "ppt/slides/slide2.xml";

    expect(
      shouldUseFastPatch({
        hasArchive: true,
        affectedSlideParts: [s1, s2],
        prevSlidePaths: [s1, s2],
        nextProjection: projection([s2, s1]),
      }),
    ).toBe(false);
    expect(
      shouldUseFastPatch({
        hasArchive: true,
        affectedSlideParts: [s1],
        prevSlidePaths: [s1, s2],
        nextProjection: projection([s1, s2]),
      }),
    ).toBe(true);
    expect(
      shouldUseFastPatch({
        hasArchive: true,
        affectedSlideParts: ["ppt/presentation.xml"],
        prevSlidePaths: [s1],
        nextProjection: projection([s1]),
      }),
    ).toBe(false);
    expect(
      shouldUseFastPatch({
        hasArchive: false,
        affectedSlideParts: [s1],
        prevSlidePaths: [s1],
        nextProjection: projection([s1]),
      }),
    ).toBe(false);

    const obj = {
      refId: { slidePart: s1, shapeId: "2", creationId: undefined, groupPath: [], kind: "shape" },
      name: "Shape",
      x: 0,
      y: 0,
      cx: 1,
      cy: 1,
      rot: 0,
      text: null,
      textDirection: null,
      capabilities: [],
      objectHash: "h",
    };
    expect(isSelectionStale([obj as never], objectKey(obj as never))).toBe(false);
    expect(isSelectionStale([], objectKey(obj as never))).toBe(true);
    expect(isSelectionStale([obj as never], null)).toBe(false);
  });
});

describe("ED-PPTX-BATCH3-01: Markdown 大纲解析", () => {
  it("把 # 标题 + - 要点 转成 generate_outline_slides 并过滤空页", async () => {
    const { parseOutlineMarkdown, buildOutlineSlidesOp } = await import("./pptx/outlineMarkdown");
    const markdown = [
      "# 封面",
      "",
      "# 项目背景",
      "- 本地优先",
      "- 改动先成为提案",
      "",
      "#", // 空标题页：过滤
      "- 孤立的要点（无标题页）",
      "",
      "# 路线图",
      "* 第一阶段",
      "+ 第二阶段",
      "补充说明段落",
      "",
    ].join("\n");
    const pages = parseOutlineMarkdown(markdown);
    expect(pages.map((p) => p.title)).toEqual(["封面", "项目背景", "路线图"]);
    expect(pages[1]?.bullets).toEqual(["本地优先", "改动先成为提案"]);
    expect(pages[2]?.bullets).toEqual(["第一阶段", "第二阶段", "补充说明段落"]);

    const op = buildOutlineSlidesOp(pages, "ppt/slides/slide1.xml");
    expect(op).toMatchObject({
      kind: "generate_outline_slides",
      insertAfterSlidePart: "ppt/slides/slide1.xml",
    });
    if (op?.kind === "generate_outline_slides") {
      expect(op.slides).toHaveLength(3);
      expect(op.slides[0]).toEqual({ title: "封面", bullets: [] });
    }
    expect(buildOutlineSlidesOp([])).toBeNull();
    expect(parseOutlineMarkdown("")).toEqual([]);
  });
});

describe("ED-PPTX-BATCH3-01: AI 入口与样式回显", () => {
  it("Ribbon 加粗/斜体/下划线/对齐回显并支持 toggle", async () => {
    const { PptxRibbon } = await import("./pptx/PptxRibbon");
    const slidePart = "ppt/slides/slide1.xml";
    const obj = {
      refId: { slidePart, shapeId: "2", creationId: undefined, groupPath: [], kind: "textbox" },
      name: "TextBox 2",
      x: 0,
      y: 0,
      cx: 1000,
      cy: 1000,
      rot: 0,
      text: "示例",
      textDirection: null,
      bold: true,
      italic: false,
      underline: true,
      align: "ctr",
      capabilities: ["move_resize", "delete", "edit_text"],
      objectHash: "h",
    };
    const slide = {
      slideIndex: 0,
      slidePart,
      title: "第 1 页",
      notesText: "",
      objects: [obj],
    };
    const onCommitOps = vi.fn();
    const noop = () => undefined;
    const { unmount } = render(
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab="home"
        onSelectTab={noop}
        contextTab={null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={slide as never}
        selectedObj={obj as never}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="properties"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={noop}
        onUndo={noop}
        onRedo={noop}
        onCommitOps={onCommitOps}
        onMoveSlide={noop}
        onClearSelection={noop}
        onStartSlideshow={noop}
        onZoomChange={noop}
        onLeftRailModeChange={noop}
        onRightDrawerModeChange={noop}
        onToggleNotes={noop}
      />,
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);

    const bold = screen.getByTestId("pptx-style-bold-btn");
    const italic = screen.getByTestId("pptx-style-italic-btn");
    const underline = screen.getByTestId("pptx-style-underline-btn");
    const alignCtr = screen.getByTestId("pptx-style-align-ctr-btn");
    expect(bold.getAttribute("aria-pressed")).toBe("true");
    expect(bold.className).toContain("active");
    expect(italic.getAttribute("aria-pressed")).toBe("false");
    expect(underline.getAttribute("aria-pressed")).toBe("true");
    expect(alignCtr.getAttribute("aria-pressed")).toBe("true");
    expect(alignCtr.className).toContain("active");

    fireEvent.click(bold);
    expect(onCommitOps).toHaveBeenCalledWith([
      { kind: "set_text_style", target: obj.refId, bold: false },
    ]);
    fireEvent.click(italic);
    expect(onCommitOps).toHaveBeenCalledWith([
      { kind: "set_text_style", target: obj.refId, italic: true },
    ]);
    fireEvent.click(underline);
    expect(onCommitOps).toHaveBeenCalledWith([
      { kind: "set_text_style", target: obj.refId, underline: false },
    ]);
    unmount();
  });

  it("⌘K 浮窗：对象/当前页作用域、Esc 关闭与预设填充", async () => {
    const { PptxInlineAiPopover, resolvePptxAiScope, PPTX_AI_PRESETS } = await import(
      "./pptx/PptxInlineAiPopover"
    );
    const slidePart = "ppt/slides/slide1.xml";
    const obj = {
      refId: { slidePart, shapeId: "2", creationId: undefined, groupPath: [], kind: "textbox" },
      name: "TextBox 2",
      x: 1,
      y: 2,
      cx: 3,
      cy: 4,
      rot: 0,
      text: "示例",
      textDirection: null,
      capabilities: ["edit_text"],
      objectHash: "h",
    };
    const slide = {
      slideIndex: 2,
      slidePart,
      title: "第二页",
      notesText: "",
      objects: [obj],
    };
    const objectScope = resolvePptxAiScope(obj as never, slide as never);
    expect(objectScope?.kind).toBe("object");
    const slideScope = resolvePptxAiScope(null, slide as never);
    expect(slideScope?.kind).toBe("slide");
    expect(resolvePptxAiScope(null, null)).toBeNull();

    const onClose = vi.fn();
    const onSubmit = vi.fn();
    const { unmount } = render(
      <PptxInlineAiPopover
        scope={slideScope!}
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    );
    expect(screen.getByTestId("pptx-ai-inline-scope").textContent).toContain("第 2 页");
    const input = screen.getByTestId("pptx-ai-inline-input") as HTMLInputElement;
    fireEvent.click(screen.getByTestId("pptx-ai-preset-concise"));
    expect(input.value).toBe(PPTX_AI_PRESETS[0]!.instruction);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const { unmount: unmount2 } = render(
      <PptxInlineAiPopover
        scope={objectScope!}
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    );
    expect(screen.getByTestId("pptx-ai-inline-scope").textContent).toContain("TextBox 2");
    const input2 = screen.getByTestId("pptx-ai-inline-input") as HTMLInputElement;
    fireEvent.change(input2, { target: { value: "改成一句话" } });
    fireEvent.keyDown(input2, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("改成一句话");
    unmount2();
  });
});

describe("ED-PPTX-BATCH4-01: 投影回显与高级 UI 入口", () => {
  const noop = () => undefined;
  const slidePart = "ppt/slides/slide1.xml";
  const makeObj = (patch: Record<string, unknown> = {}) => ({
    refId: { slidePart, shapeId: "2", creationId: undefined, groupPath: [], kind: "shape" },
    name: "矩形",
    x: 0,
    y: 0,
    cx: 1000,
    cy: 1000,
    rot: 0,
    text: "示例",
    textDirection: null,
    capabilities: ["move_resize", "delete", "edit_text"],
    objectHash: "h",
    ...patch,
  });
  const makeSlide = (patch: Record<string, unknown> = {}) => ({
    slideIndex: 0,
    slidePart,
    title: "第 1 页",
    notesText: "",
    hidden: false,
    transition: "fade",
    transitionSpeed: "med",
    backgroundHex: "#FFFFFF",
    objects: [makeObj()],
    ...patch,
  });
  const renderRibbon = (props: {
    activeTab: "home" | "insert" | "design" | "transitions" | "table_design" | "shape_format";
    selectedObj?: ReturnType<typeof makeObj> | null;
    activeProjSlide?: ReturnType<typeof makeSlide>;
    multiSelectedCount?: number;
    canUngroup?: boolean;
    onCommitOps?: (ops: unknown[]) => void;
    onGroupObjects?: () => void;
    onUngroupObjects?: () => void;
    onOpenAiOutline?: () => void;
  }) => {
    return (
      <PptxRibbon
        fileName="deck.draft.pptx"
        activeTab={props.activeTab}
        onSelectTab={noop}
        contextTab={null}
        isDirty={false}
        saving={false}
        undoDepth={0}
        redoDepth={0}
        slideIndex={0}
        slideCount={1}
        activeProjSlide={(props.activeProjSlide ?? makeSlide()) as never}
        selectedObj={(props.selectedObj ?? makeObj()) as never}
        zoom={1}
        leftRailMode="thumbnails"
        rightDrawerMode="properties"
        notesOpen={false}
        pendingReviewCount={0}
        onSave={noop}
        onUndo={noop}
        onRedo={noop}
        onCommitOps={props.onCommitOps ?? noop}
        onMoveSlide={noop}
        onClearSelection={noop}
        onStartSlideshow={noop}
        onZoomChange={noop}
        onLeftRailModeChange={noop}
        onRightDrawerModeChange={noop}
        onToggleNotes={noop}
        multiSelectedCount={props.multiSelectedCount}
        canUngroup={props.canUngroup}
        onGroupObjects={props.onGroupObjects}
        onUngroupObjects={props.onUngroupObjects}
        onOpenAiOutline={props.onOpenAiOutline}
      />
    );
  };

  it("回显删除线、页面背景、描边宽度与切换速度", async () => {
    const onCommitOps = vi.fn();
    const obj = makeObj({ strikethrough: true, strokeWidthPt: 3.25 });
    const slide = makeSlide({
      backgroundHex: "#112233",
      transitionSpeed: "fast",
      objects: [obj],
    });
    const { rerender, unmount } = render(
      renderRibbon({ activeTab: "home", selectedObj: obj, activeProjSlide: slide, onCommitOps }),
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);
    await waitFor(() => {
      expect(screen.getByTestId("pptx-style-strike-btn").getAttribute("aria-pressed")).toBe("true");
    });
    fireEvent.click(screen.getByTestId("pptx-style-strike-btn"));
    expect(onCommitOps).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "set_text_style", strikethrough: false }),
    ]);

    rerender(renderRibbon({ activeTab: "design", selectedObj: obj, activeProjSlide: slide }));
    await waitFor(() => {
      expect(screen.getByTestId("pptx-bg-color-input").getAttribute("data-color")).toBe("#112233");
    });

    rerender(renderRibbon({ activeTab: "shape_format", selectedObj: obj, activeProjSlide: slide }));
    expect(screen.getByTestId("pptx-stroke-width-value").textContent).toContain("3.25pt");

    rerender(renderRibbon({ activeTab: "transitions", selectedObj: obj, activeProjSlide: slide }));
    await waitFor(() => {
      expect(screen.getByTestId("pptx-transition-speed-fast").className).toContain("active");
    });
    unmount();
  });

  it("插入图表菜单触发 insert_chart，组合/解组按钮按多选与组状态显隐触发", async () => {
    const onCommitOps = vi.fn();
    const onGroupObjects = vi.fn();
    const onUngroupObjects = vi.fn();
    const { rerender, unmount } = render(
      renderRibbon({
        activeTab: "insert",
        onCommitOps,
        multiSelectedCount: 2,
        canUngroup: false,
        onGroupObjects,
        onUngroupObjects,
      }),
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);
    fireEvent.click(screen.getByTestId("pptx-insert-chart-bar"));
    expect(onCommitOps).toHaveBeenCalledWith([
      expect.objectContaining({
        kind: "insert_chart",
        chartKind: "bar",
        categories: ["Q1", "Q2", "Q3", "Q4"],
      }),
    ]);

    rerender(
      renderRibbon({
        activeTab: "home",
        onCommitOps,
        multiSelectedCount: 2,
        canUngroup: false,
        onGroupObjects,
        onUngroupObjects,
      }),
    );
    expect((screen.getByTestId("pptx-group-objects-btn") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("pptx-group-objects-btn"));
    expect(onGroupObjects).toHaveBeenCalledTimes(1);

    rerender(
      renderRibbon({
        activeTab: "home",
        onCommitOps,
        multiSelectedCount: 1,
        canUngroup: true,
        onGroupObjects,
        onUngroupObjects,
      }),
    );
    expect((screen.getByTestId("pptx-group-objects-btn") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("pptx-ungroup-objects-btn") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("pptx-ungroup-objects-btn"));
    expect(onUngroupObjects).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("表格上下文补齐合并/拆分/底纹/边框入口", async () => {
    const onCommitOps = vi.fn();
    const tableObj = makeObj({
      refId: { slidePart, shapeId: "9", creationId: undefined, groupPath: [], kind: "table" },
      capabilities: ["edit_table_cell", "move_resize", "delete"],
      tableFlags: { firstRow: true, bandRow: true },
    });
    const tableSlide = makeSlide({ objects: [tableObj] });
    const { unmount } = render(
      renderRibbon({ activeTab: "table_design", selectedObj: tableObj, activeProjSlide: tableSlide, onCommitOps }),
    );
    const pin = screen.getByTestId("pptx-ribbon-pin-btn");
    if (pin.getAttribute("aria-pressed") !== "true") fireEvent.click(pin);

    fireEvent.change(screen.getByTestId("pptx-table-cell-fill"), { target: { value: "#AABBCC" } });
    expect(onCommitOps).toHaveBeenCalledWith([
      expect.objectContaining({
        kind: "set_table_cell_style",
        fillHex: "#aabbcc",
        row: 0,
        col: 0,
      }),
    ]);
    fireEvent.change(screen.getByTestId("pptx-table-cell-border"), { target: { value: "#112233" } });
    expect(onCommitOps).toHaveBeenCalledWith([
      expect.objectContaining({
        kind: "set_table_cell_style",
        borderHex: "#112233",
        borderWidthPt: 1,
      }),
    ]);
    fireEvent.change(screen.getByTestId("pptx-table-merge-rows"), { target: { value: "2" } });
    fireEvent.change(screen.getByTestId("pptx-table-merge-cols"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("pptx-table-merge-btn"));
    expect(onCommitOps).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "merge_table_cells", rows: 2, cols: 3 }),
    ]);
    fireEvent.click(screen.getByTestId("pptx-table-split-btn"));
    expect(onCommitOps).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "split_table_cells", row: 0, col: 0 }),
    ]);
    unmount();
  });
});

// covers: BR-SYS-DATA-012
it("FORMAT-CATALOG-01：宿主判定以会话格式优先、扩展名回退，非 rich_doc 会话不归富文本宿主装载", async () => {
  const { resolveEditorHostKind, isRichDocSession } = await import("./editorHostRegistry");

  // 既有输入的返回值必须逐项不变（HOST-ROUTING-01 不变量）。
  expect(resolveEditorHostKind("preview", undefined, "slides.pptx")).toBe("preview");
  expect(resolveEditorHostKind("doc", "html", "a.draft.docx")).toBe("rich_doc");
  expect(resolveEditorHostKind("doc", "bpptx", "deck.draft.pptx")).toBe("pptx");
  expect(resolveEditorHostKind("doc", "bxlsx", "book.draft.xlsx")).toBe("sheet");
  expect(resolveEditorHostKind("doc", undefined, "book.xlsx")).toBe("sheet");
  expect(resolveEditorHostKind("doc", "html_file", "page.htm")).toBe("html_canvas");
  expect(resolveEditorHostKind("doc", undefined, "page.html")).toBe("html_canvas");
  // 批次 1：纯文本族改由 plain_text 宿主承载，不再进入 TipTap。
  expect(resolveEditorHostKind("doc", "text", "notes.txt")).toBe("plain_text");
  expect(resolveEditorHostKind("doc", "text", "config.json")).toBe("plain_text");
  expect(resolveEditorHostKind("doc", undefined, "misc.unknown")).toBe("rich_doc");

  // 会话所有权：html_canvas / pptx / sheet 会话不得进入 Editor 的 rich_doc 装载。
  expect(isRichDocSession("html", "a.draft.docx")).toBe(true);
  expect(isRichDocSession("markdown", "notes.md")).toBe(true);
  expect(isRichDocSession("text", "notes.txt")).toBe(false);
  expect(isRichDocSession("text", "config.json")).toBe(false);
  expect(isRichDocSession("html_file", "page.html")).toBe(false);
  expect(isRichDocSession("bpptx", "deck.draft.pptx")).toBe(false);
  expect(isRichDocSession("bxlsx", "book.draft.xlsx")).toBe(false);
});
