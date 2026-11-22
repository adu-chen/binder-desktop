/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor as CoreEditor } from "@tiptap/core";
import type { Editor } from "@tiptap/react";
import { buildEditorExtensions } from "./extensions";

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
    const select = screen.getByLabelText("字体") as HTMLSelectElement;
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
    await waitFor(() => expect((screen.getByLabelText("字体") as HTMLSelectElement).value).toBe("Times New Roman"));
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
    expect(exportTargetsForPath("note.docx")).toEqual(["html", "md", "txt", "pdf"]);
    expect(exportTargetsForPath("note.html")).toEqual(["docx", "md", "txt", "pdf"]);
    expect(exportTargetsForPath("note.md")).toEqual(["docx", "html", "txt", "pdf"]);
    expect(exportTargetsForPath("note.txt")).toEqual(["docx", "html", "md", "pdf"]);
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
    expect(screen.queryByLabelText("字体")).toBeNull();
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
    fireEvent.change(screen.getByLabelText("块类型"), { target: { value: "title" } });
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

    // 段落行距与首行缩进
    fireEvent.change(screen.getByLabelText("行距"), { target: { value: "1.5" } });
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
    fireEvent.change(screen.getByLabelText("块类型"), { target: { value: "h2" } });
    expect(updateAttributes).toHaveBeenCalledWith(
      "heading",
      expect.objectContaining({ docxStyleId: null, docxStyleRole: null }),
    );

    // Ribbon 分类筛选：切换到“插入”时仅展示插入组，隐藏文字/段落组
    fireEvent.click(screen.getByRole("tab", { name: "插入" }));
    expect(screen.getAllByLabelText("插入内容").length).toBeGreaterThan(0);
    expect(screen.queryAllByLabelText("文字格式")).toHaveLength(0);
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
    const fontSelect = screen.getByLabelText("字体") as HTMLSelectElement;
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
    fireEvent.change(screen.getByLabelText("页眉文本"), { target: { value: "机密报告" } });
    expect(onUpdatePageSetup).toHaveBeenCalledWith({ headerText: "机密报告" });
    fireEvent.change(screen.getByLabelText("页面水印"), { target: { value: "内部资料" } });
    expect(onUpdatePageSetup).toHaveBeenCalledWith({ watermark: "内部资料" });
    fireEvent.click(screen.getByTitle("显示页码"));
    expect(onUpdatePageSetup).toHaveBeenCalledWith({ showPageNumber: true });
    expect(onUpdateViewPrefs).not.toHaveBeenCalled();

    // 视图辅助（仅本地）绝不误写 PageSetup
    onUpdatePageSetup.mockClear();
    onUpdateViewPrefs.mockClear();
    openRibbonTab("视图");
    expect(screen.getByRole("group", { name: "视图辅助（仅本地）" })).toBeTruthy();
    fireEvent.click(screen.getByTitle("显示水平标尺"));
    fireEvent.click(screen.getByTitle("显示文档网格线"));
    fireEvent.click(screen.getByTitle("显示段落标记 ¶"));
    fireEvent.click(screen.getByTitle("深色纸张模式"));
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
    expect(screen.getByTitle("输出 PDF（系统打印）")).toBeTruthy();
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
  it("控件直接挂到选中图片 NodeView 上方，遵循可移动方向且删除走受控操作", () => {
    const viewDom = document.createElement("div");
    const imageView = document.createElement("span");
    imageView.className = "ed-img-view selected";
    viewDom.append(imageView);
    document.body.append(viewDom);
    const setNodeMarkup = vi.fn();
    const transaction = { setNodeMarkup };
    setNodeMarkup.mockReturnValue(transaction);
    const dispatch = vi.fn();
    const updateAttributes = vi.fn(() => ({ run: () => true }));
    const imageParagraph = { attrs: { blockId: "image-block" }, type: { name: "paragraph" } };
    const editor = {
      state: {
        doc: { resolve: () => ({ parent: imageParagraph, depth: 1, before: () => 0 }) },
        tr: transaction,
      },
      view: {
        dom: viewDom,
        nodeDOM: () => imageView,
        dispatch,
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
    expect(screen.getByRole("button", { name: "编辑图片替代文本" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "恢复图片原始宽度" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "图片左对齐" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "图片居中" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "图片右对齐" })).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByRole("button", { name: "图片居中" }));
    expect(setNodeMarkup).toHaveBeenCalledWith(0, undefined, { blockId: "image-block", textAlign: "center" });
    expect(dispatch).toHaveBeenCalledWith(transaction);
    expect(screen.getByRole("button", { name: "图片上移一块" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "图片下移一块" })).toHaveProperty("disabled", true);

    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    group.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "图片上移一块" }));
    expect(moveActiveImage).toHaveBeenCalledWith(editor, "up");

    // Alt 替代文本内联表单（无 window.prompt）
    const promptSpy = vi.spyOn(window, "prompt");
    fireEvent.click(screen.getByRole("button", { name: "编辑图片替代文本" }));
    const altInput = screen.getByLabelText("图片替代文本输入") as HTMLInputElement;
    fireEvent.change(altInput, { target: { value: "系统结构图" } });
    fireEvent.click(screen.getByRole("button", { name: "确定图片替代文本" }));
    expect(updateAttributes).toHaveBeenCalledWith("image", { alt: "系统结构图" });
    expect(promptSpy).not.toHaveBeenCalled();
    promptSpy.mockRestore();

    fireEvent.click(screen.getByRole("button", { name: "删除图片" }));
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

    expect(screen.getByRole("button", { name: "图片上移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "图片下移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "图片居中" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "删除图片" })).toHaveProperty("disabled", false);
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
  it("控件直接挂到活动 TableView wrapper，遵循可移动方向且 mousedown 不丢失选区", () => {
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
        // 真实 domAtPos 通常返回单元格段落内的 Text；控件须向上识别 TableView 的 table。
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
    const up = screen.getByRole("button", { name: "表格上移一块" }) as HTMLButtonElement;
    const down = screen.getByRole("button", { name: "表格下移一块" }) as HTMLButtonElement;
    expect(screen.getByRole("button", { name: "上方插行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "右侧插列" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "合并选中单元格" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "拆分当前单元格" })).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("单元格底纹颜色")).toBeTruthy();
    expect(up.disabled).toBe(false);
    expect(down.disabled).toBe(true);

    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    group.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    fireEvent.click(up);
    expect(moveActiveTable).toHaveBeenCalledWith("up");

    fireEvent.click(screen.getByRole("button", { name: "删除表格" }));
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

    expect(screen.getByRole("button", { name: "表格上移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "表格下移一块" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "删除表格" })).toBeTruthy();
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
