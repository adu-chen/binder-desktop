import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((p: string) => `asset://localhost/${encodeURIComponent(p)}`),
}));
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { previewDoc, exportDoc, mediaSrc, openEmbeddedComponent, closeEmbeddedComponent, openHtmlPreview, setHtmlTrust, printCurrentWindow } from "./prvService";
import { parseCsv } from "./tableData";
import { computeTableWindow, TABLE_MAX_MOUNTED_CELLS } from "../components/prv/TablePreview";
import { getFormatSpec } from "../types/fileFormats";

const invokeMock = vi.mocked(invoke);
const ok = <T>(result: T) => ({ correlation_id: "c", result });
const cmd = (call: unknown) => (call as [string, { request: { command: string } }])[1].request.command;

// 只读/转换命令白名单：预览=出 PDF 字节、媒体=出 asset URL、导出=落新文件，均不原地改源。
const READONLY_CMDS = new Set(["prv.preview", "prv.media_src", "prv.export", "prv.print"]);

beforeEach(() => {
  invokeMock.mockReset();
  vi.mocked(convertFileSrc).mockClear();
  // jsdom 默认无 URL.createObjectURL（previewDoc 组 blob 用），测试桩。
  Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:stub"), writable: true, configurable: true });
});

describe("prvService 只读预览边界（PRV-VIEW）", () => {
  // covers: BR-PRV-DATA-002
  it("mediaSrc → prv.media_src 守界 + convertFileSrc 得 asset URL（流式只读，不进内存）", async () => {
    invokeMock.mockResolvedValue(ok({ abs_path: "/ws/clip.mp4" }));
    const url = await mediaSrc("clip.mp4");
    expect((invokeMock.mock.calls[0] as [string, { request: { command: string; params: unknown } }])[1].request).toMatchObject({
      command: "prv.media_src",
      params: { relPath: "clip.mp4" },
    });
    expect(convertFileSrc).toHaveBeenCalledWith("/ws/clip.mp4");
    expect(url).toContain("asset://");
  });

  // covers: BR-PRV-DATA-001
  it("只读硬边界：预览/媒体/导出命令面全为只读或转换，无原地写命令；导出落新文件不改源", async () => {
    invokeMock.mockResolvedValueOnce(ok({ format: "pdf", bytes: [37, 80, 68, 70] })); // previewDoc
    invokeMock.mockResolvedValueOnce(ok({ abs_path: "/ws/a.png" })); // mediaSrc
    invokeMock.mockResolvedValueOnce(ok({ rel_path: "out/a.md" })); // exportDoc
    invokeMock.mockResolvedValueOnce(ok({ rel_path: "out/book.epub" })); // exportDoc epub
    await previewDoc("a.docx");
    await mediaSrc("a.png");
    const dest = await exportDoc("a.docx", "md");
    expect(dest).toBe("out/a.md"); // 导出到新路径（不原地改源）
    // EPUB：导出-only，格式表不得暴露预览入口。
    expect(getFormatSpec("book.epub")).toMatchObject({ open: "unsupported", diffAnchor: "none" });
    expect(getFormatSpec("book.epub")?.preview).toBeUndefined();
    const epubDest = await exportDoc("book.md", "epub");
    expect(epubDest).toBe("out/book.epub");
    expect(cmd(invokeMock.mock.calls.at(-1))).toBe("prv.export");
    for (const call of invokeMock.mock.calls) {
      expect(READONLY_CMDS.has(cmd(call))).toBe(true);
    }
  });
});

// Migrated intact from tableData.test.ts.
// covers: BR-PRV-DATA-001
// csv 只读解析纯逻辑（RFC4180 基本子集）：引号字段/内嵌分隔符/"" 转义/\r\n 归一/末尾空行剔除/
// 超限截断明示。预览只解析不回写（只读硬边界）。
describe("tableData · parseCsv", () => {
  it("基本行列 + \\r\\n 归一 + 末尾空行剔除 + 文件头 BOM 剥离", () => {
    const { rows, truncated } = parseCsv("a,b,c\r\n1,2,3\r\n");
    expect(rows).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
    expect(truncated).toBe(false);
    // ED-CORE-1：UTF-8 BOM 不得残留到首格（只剥离文件头一次）。
    const bom = parseCsv("\uFEFFa,b\r\n1,2\r\n");
    expect(bom.rows).toEqual([["a", "b"], ["1", "2"]]);
    expect(bom.rows[0][0].charCodeAt(0)).not.toBe(0xfeff);
    // 列上限与后端 / TablePreview 同口径：超过 256 列截断并标记。
    const wide = parseCsv(Array.from({ length: 300 }, (_, i) => `c${i}`).join(","));
    expect(wide.rows[0]).toHaveLength(256);
    expect(wide.truncated).toBe(true);
  });

  it("引号字段：内嵌逗号/换行/双引号转义", () => {
    const { rows } = parseCsv('"x,y",2\n"多\n行","he said ""hi"""');
    expect(rows).toEqual([
      ["x,y", "2"],
      ["多\n行", 'he said "hi"'],
    ]);
  });

  it("tsv 分隔符", () => {
    expect(parseCsv("a\tb\n1\t2", "\t").rows).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("空文件 → 空行集", () => {
    expect(parseCsv("").rows).toEqual([]);
  });

  it("表格预览判定统一查格式表：csv/tsv/xlsx/xls/ods = table；大表窗口化 ≤5000 单元格", () => {
    expect(getFormatSpec("a/b.csv")?.preview).toBe("table");
    expect(getFormatSpec("x.XLSX")?.preview).toBe("table");
    expect(getFormatSpec("x.tsv")?.preview).toBe("table");
    expect(getFormatSpec("x.ods")?.preview).toBe("table");
    expect(getFormatSpec("x.md")?.preview).toBeUndefined();
    const rowHeight = 24;
    for (const scrollTop of [0, 240, 48000, 1_000_000]) {
      const win = computeTableWindow({
        rowCount: 5000,
        colCount: 256,
        scrollTop,
        viewportHeight: 600,
      });
      expect(win.windowed).toBe(true);
      expect(win.mountedCells).toBeLessThanOrEqual(TABLE_MAX_MOUNTED_CELLS);
      expect(win.end).toBeGreaterThan(win.start);
      expect(win.topPad + (win.end - win.start) * rowHeight + win.bottomPad).toBe(5000 * rowHeight);
    }
    const deep = computeTableWindow({ rowCount: 5000, colCount: 10, scrollTop: 48_000, viewportHeight: 600 });
    expect(deep.start).toBeGreaterThan(0);
    expect(deep.mountedCells).toBeLessThanOrEqual(TABLE_MAX_MOUNTED_CELLS);
    const small = computeTableWindow({ rowCount: 20, colCount: 5, scrollTop: 0, viewportHeight: 600 });
    expect(small.windowed).toBe(false);
    expect(small.end).toBe(20);
  });
});

// covers: BR-PRV-DATA-003
it("组件预览经受控命令传递相对引用、脚本选择及关闭会话", async () => {
  const session = { id: "session", url: "binder-preview://localhost/session/motion.html" };
  invokeMock.mockResolvedValueOnce(ok(session)).mockResolvedValueOnce(ok({ closed: true }));
  expect(await openEmbeddedComponent("notes/a.md", "../components/motion.html", false)).toEqual(session);
  await closeEmbeddedComponent(session.id);
  expect(invokeMock.mock.calls.map(call => call[1])).toMatchObject([
    { request: { command: "prv.open_component", params: {
      documentPath: "notes/a.md", reference: "../components/motion.html", scripts: false,
    } } },
    { request: { command: "prv.close_component", params: { id: session.id } } },
  ]);
});


// covers: BR-PRV-DATA-004
it("独立 HTML 通过受限预览命令发送原文件路径与可选显示投影", async () => {
  const session = { id: "html-session", scriptStatus: "static", url: "binder-preview://localhost/session/index.html" };
  invokeMock.mockResolvedValueOnce(ok(session));
  const previewHtml = '<canvas id="game"></canvas>';
  expect(await openHtmlPreview("site/index.html", previewHtml)).toEqual(session);
  expect(invokeMock.mock.calls[0][1]).toMatchObject({
    request: { command: "prv.open_html_preview", params: { relPath: "site/index.html", previewHtml, inlineHashes: [], hasScript: false } },
  });

  // D1（SYS-HTML-1-1）：显式 probeHash 对应的探针脚本不计入文档 hasScript / inlineHashes，而伪造的文档脚本仍被识别。
  const probeBody = "window.__binderProbe=1;";
  const probeDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(probeBody));
  const probeHash = btoa(String.fromCharCode(...new Uint8Array(probeDigest)));
  const inspectSession = {
    id: "html-inspect",
    scriptStatus: "static",
    inspectMode: "inspect",
    url: "binder-preview://localhost/html-inspect/site/index.html",
  };
  invokeMock.mockResolvedValueOnce(ok(inspectSession));
  const onlyProbeHtml = `<!DOCTYPE html><html><body><h1>Hi</h1><script>${probeBody}</script></body></html>`;
  expect(await openHtmlPreview("site/index.html", onlyProbeHtml, { probeHash })).toEqual(inspectSession);
  expect(invokeMock.mock.calls[1][1]).toMatchObject({
    request: {
      command: "prv.open_html_preview",
      params: {
        relPath: "site/index.html",
        hasScript: false,
        inlineHashes: [],
        probeHash,
      },
    },
  });

  invokeMock.mockResolvedValueOnce(ok(inspectSession));
  const spoofedDocHtml = `<!DOCTYPE html><html><body><script data-binder-html-inspector="1">alert(1)</script><script>${probeBody}</script></body></html>`;
  await openHtmlPreview("site/index.html", spoofedDocHtml, { probeHash });
  const spoofedParams = (invokeMock.mock.calls[2][1] as { request: { params: { hasScript: boolean; inlineHashes: string[]; probeHash?: string } } }).request.params;
  expect(spoofedParams.hasScript).toBe(true);
  expect(spoofedParams.inlineHashes).toHaveLength(1);
  expect(spoofedParams.inlineHashes[0]).not.toBe(probeHash);
  expect(spoofedParams.probeHash).toBe(probeHash);
});


// covers: BR-PRV-DATA-004
it("setHtmlTrust 通过受控命令登记或撤销工作区 HTML 沙箱脚本信任状态", async () => {
  const trustResp = {
    relPath: "reports/dashboard.html",
    trustState: "trusted" as const,
    integrity: { ok: true, truncated: false, digestMismatch: false, diskSha256: "a".repeat(64) },
  };
  invokeMock.mockResolvedValueOnce(ok(trustResp));
  expect(await setHtmlTrust("reports/dashboard.html", true)).toEqual(trustResp);
  expect(invokeMock.mock.calls.at(-1)?.[1]).toMatchObject({
    request: {
      command: "prv.set_html_trust",
      params: { relPath: "reports/dashboard.html", trusted: true },
    },
  });
});
