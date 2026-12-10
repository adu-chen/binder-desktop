/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  XlsxCell,
  XlsxMutationResult,
  XlsxProposal,
  XlsxSessionSnapshot,
} from "../../../../services/xlsxService";

/**
 * SheetEditor 交互回归安全网（ED-XLSX-REFACTOR-SPLIT-01 步骤一）。
 *
 * 只 mock IPC 边界（xlsxService / Tauri event / canvas 渲染器），
 * 组件内部状态、键盘分发、选区与命令参数均由真实实现驱动；
 * 后续 Hook 拆分必须保持这些断言不变。
 */

const visualMock = vi.hoisted(() => ({ renderVisualAssetToDataUrl: vi.fn() }));
vi.mock("../../../../services/edVisualRender", () => ({
  renderVisualAssetToDataUrl: visualMock.renderVisualAssetToDataUrl,
}));

const assistMock = vi.hoisted(() => ({ requestAssist: vi.fn() }));
vi.mock("../../../../services/agAssistService", () => ({
  requestAssist: assistMock.requestAssist,
}));

const PATH = "budget.draft.xlsx";
const NAME_BOX = "名称框（输入单元格地址回车跳转）";

const h = vi.hoisted(() => ({
  state: {
    session: null as XlsxSessionSnapshot | null,
    proposals: [] as XlsxProposal[],
    writes: [] as string[],
  },
  openXlsxSession: vi.fn(),
  readXlsxSessionRange: vi.fn(),
  commitXlsxTransaction: vi.fn(),
  applyXlsxStyle: vi.fn(),
  applyXlsxStyleBatch: vi.fn(),
  setXlsxLayout: vi.fn(),
  listXlsxProposals: vi.fn(),
  acceptXlsxProposal: vi.fn(),
  rejectXlsxProposal: vi.fn(),
  sortXlsxRange: vi.fn(),
  undoXlsxSession: vi.fn(),
  redoXlsxSession: vi.fn(),
}));

vi.mock("../../../../services/xlsxService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../services/xlsxService")>();
  return {
    ...actual,
    openXlsxSession: h.openXlsxSession,
    readXlsxSessionRange: h.readXlsxSessionRange,
    commitXlsxTransaction: h.commitXlsxTransaction,
    applyXlsxStyle: h.applyXlsxStyle,
    applyXlsxStyleBatch: h.applyXlsxStyleBatch,
    setXlsxLayout: h.setXlsxLayout,
    listXlsxProposals: h.listXlsxProposals,
    acceptXlsxProposal: h.acceptXlsxProposal,
    rejectXlsxProposal: h.rejectXlsxProposal,
    sortXlsxRange: h.sortXlsxRange,
    undoXlsxSession: h.undoXlsxSession,
    redoXlsxSession: h.redoXlsxSession,
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

vi.mock("../../../../sheet/renderer/GridCanvasRenderer", () => ({
  renderSpreadsheetCanvas: vi.fn(),
}));

import { SheetEditor } from "../../SheetEditor";
import { SheetPromptDialog } from "../SheetPromptDialog";

function makeSnapshot(overrides: Partial<XlsxSessionSnapshot> = {}): XlsxSessionSnapshot {
  return {
    sessionId: "sess-1",
    generation: 1,
    workspaceId: "ws-1",
    artifactId: "artifact-1",
    relPath: PATH,
    revision: 0,
    persistedRevision: 0,
    dirty: false,
    canUndo: true,
    canRedo: true,
    diskBaselineSha256: "sha",
    overview: {
      date1904: false,
      workbookProtected: false,
      sha256: "sha",
      sheets: [
        {
          sheetId: "1",
          name: "预算",
          partPath: "xl/worksheets/sheet1.xml",
          rowCount: 500,
          colCount: 30,
          protected: false,
          merges: [],
        },
        {
          sheetId: "2",
          name: "汇总",
          partPath: "xl/worksheets/sheet2.xml",
          rowCount: 10,
          colCount: 5,
          protected: false,
          merges: [],
        },
      ],
    },
    ...overrides,
  };
}

const SEED: Record<string, XlsxCell> = {
  "0:0": {
    row: 0,
    col: 0,
    address: "A1",
    value: { kind: "text", value: "项目" },
    styleIndex: 0,
  },
  "0:1": {
    row: 0,
    col: 1,
    address: "B1",
    value: { kind: "number", value: 100 },
  },
  "1:0": {
    row: 1,
    col: 0,
    address: "A2",
    value: { kind: "text", value: "收入" },
  },
  "1:1": {
    row: 1,
    col: 1,
    address: "B2",
    value: { kind: "number", value: 200 },
  },
};

function rangeResult(args: {
  relPath: string;
  sheetId: string;
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
}) {
  const cells = Object.values(SEED).filter(
    (cell) =>
      cell.row >= args.startRow &&
      cell.row <= args.endRow &&
      cell.col >= args.startCol &&
      cell.col <= args.endCol,
  );
  return {
    range: {
      sheetId: args.sheetId,
      sheetName: args.sheetId === "1" ? "预算" : "汇总",
      startRow: args.startRow,
      endRow: args.endRow,
      startCol: args.startCol,
      endCol: args.endCol,
      totalRows: 500,
      totalCols: 30,
      truncated: false,
      cells,
    },
  };
}

function nextSession(patch: Partial<XlsxSessionSnapshot> = {}): XlsxSessionSnapshot {
  const base = h.state.session ?? makeSnapshot();
  return { ...base, ...patch };
}

function mutation(affectedCells: XlsxMutationResult["affectedCells"] = []): XlsxMutationResult {
  const session = nextSession({
    revision: (h.state.session?.revision ?? 0) + 1,
    dirty: true,
    canUndo: true,
    canRedo: true,
  });
  h.state.session = session;
  return { session, idempotentHit: false, affectedCells };
}

const PROPOSAL: XlsxProposal = {
  planId: "plan-1",
  workspaceId: "ws-1",
  relPath: PATH,
  sessionId: "sess-1",
  generation: 1,
  baseRevision: 0,
  summary: "把 B2 改为 300",
  sheetId: "1",
  sheetName: "预算",
  targetRangeA1: "B2",
  affectedCount: 1,
  patches: [{ sheetId: "1", row: 1, col: 1, op: "set_value", value: { kind: "number", value: 300 } }],
  samples: [{ address: "B2", row: 1, col: 1, before: 200, after: 300 }],
  state: "pending",
  stage: "de",
};

beforeEach(() => {
  cleanup();
  h.state.session = makeSnapshot();
  h.state.proposals = [];
  h.state.writes = [];
  h.openXlsxSession.mockReset().mockImplementation(async () => h.state.session);
  h.readXlsxSessionRange.mockReset().mockImplementation(async (args) => rangeResult(args));
  h.commitXlsxTransaction.mockReset().mockImplementation(async (args) => {
    const session = nextSession({
      revision: args.baseRevision + 1,
      dirty: true,
      canUndo: true,
      canRedo: true,
    });
    h.state.session = session;
    const actual = await import("../../../../services/xlsxService");
    const affectedCells = (args.patches as Array<Record<string, unknown>>).map((patch) => ({
      sheetId: patch.sheetId as string,
      row: patch.row as number,
      col: patch.col as number,
      address: actual.formatA1Address(patch.row as number, patch.col as number),
      value:
        patch.op === "set_value"
          ? (patch.value as XlsxCell["value"])
          : { kind: "empty" as const, value: null },
      formula: patch.op === "set_formula" ? (patch.formula as string) : undefined,
    }));
    return { session, idempotentHit: false, affectedCells };
  });
  h.applyXlsxStyle.mockReset().mockImplementation(async () => mutation([]));
  h.applyXlsxStyleBatch.mockReset().mockImplementation(async () => mutation([]));
  h.setXlsxLayout.mockReset().mockImplementation(async (args) => {
    if (args.pageSetup) {
      const base = h.state.session ?? makeSnapshot();
      const sheets = base.overview.sheets.map((sheet) =>
        sheet.sheetId === args.sheetId ? { ...sheet, pageSetup: args.pageSetup } : sheet,
      );
      const session = { ...base, overview: { ...base.overview, sheets } };
      h.state.session = session;
      return session;
    }
    return h.state.session;
  });
  h.listXlsxProposals.mockReset().mockImplementation(async () => h.state.proposals);
  assistMock.requestAssist.mockReset();
  visualMock.renderVisualAssetToDataUrl.mockReset();
  h.acceptXlsxProposal.mockReset().mockImplementation(async (planId: string) => {
    const proposal = h.state.proposals.find((item) => item.planId === planId) ?? PROPOSAL;
    h.state.proposals = [];
    return { proposal, idempotentHit: false, session: h.state.session };
  });
  h.rejectXlsxProposal.mockReset().mockImplementation(async (planId: string) => {
    const proposal = h.state.proposals.find((item) => item.planId === planId) ?? PROPOSAL;
    h.state.proposals = [];
    return { proposal, idempotentHit: false, session: h.state.session };
  });
  h.sortXlsxRange.mockReset().mockImplementation(async () => mutation([]));
  h.undoXlsxSession.mockReset().mockImplementation(async () => mutation([]));
  h.redoXlsxSession.mockReset().mockImplementation(async () => mutation([]));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mountEditor() {
  render(<SheetEditor path={PATH} />);
  await screen.findByTestId("sheet-editor");
  await waitFor(() => {
    expect(h.openXlsxSession).toHaveBeenCalledWith(PATH, false, false);
  });
  await waitFor(() => {
    expect(h.readXlsxSessionRange).toHaveBeenCalled();
  });
  return {
    grid: await screen.findByRole("grid"),
    nameBox: () =>
      screen.getByLabelText(NAME_BOX) as HTMLInputElement,
    formulaBar: () =>
      screen.getByLabelText("公式与单元格编辑栏") as HTMLTextAreaElement,
  };
}

describe("SheetEditor 交互回归（ED-XLSX-REFACTOR-SPLIT-01）", () => {
  it("组 1：挂载触发会话打开与首屏读取，滚动后加载新 tile 区间", async () => {
    const { grid } = await mountEditor();
    expect(h.readXlsxSessionRange).toHaveBeenCalledWith(
      expect.objectContaining({
        relPath: PATH,
        sheetId: "1",
        startRow: 0,
        endRow: 199,
        startCol: 0,
        endCol: 39,
      }),
    );

    Object.defineProperty(grid, "scrollTop", { value: 5000, configurable: true });
    fireEvent.scroll(grid);

    await waitFor(() => {
      expect(h.readXlsxSessionRange).toHaveBeenCalledWith(
        expect.objectContaining({ sheetId: "1", startRow: 200 }),
      );
    });

    // SYS-IC-01：表格宿主注册 scope=sheet 命令栈；IME/输入框聚焦时不触发画布快捷键。
    const { detectShortcutConflicts, getCommand } = await import("../../../../services/commandRegistry");
    expect(getCommand("doc.save")?.scope).toBe("sheet");
    expect(detectShortcutConflicts().filter((item) => item.scope === "sheet")).toEqual([]);
    const undoBefore = h.undoXlsxSession.mock.calls.length;
    fireEvent.keyDown(window, { key: "z", metaKey: true, isComposing: true });
    expect(h.undoXlsxSession).toHaveBeenCalledTimes(undoBefore);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "z", metaKey: true });
    expect(h.undoXlsxSession).toHaveBeenCalledTimes(undoBefore);
    input.remove();

    // 工作表标签右键菜单已迁移至统一 ContextMenu（role=menu + 键盘 Esc 关闭）。
    const sheetTab = within(screen.getByRole("tablist", { name: "工作表切换栏" })).getAllByRole("tab")[0];
    fireEvent.contextMenu(sheetTab, { clientX: 24, clientY: 24 });
    const tabMenu = await screen.findByRole("menu", { name: "工作表标签菜单" });
    expect(within(tabMenu).getByText("重命名工作表")).toBeTruthy();
    fireEvent.keyDown(tabMenu, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("menu", { name: "工作表标签菜单" })).toBeNull();
    });

    Object.defineProperty(grid, "scrollTop", { value: 0, writable: true, configurable: true });
    Object.defineProperty(grid, "scrollLeft", { value: 0, writable: true, configurable: true });
    const nb = screen.getByLabelText(NAME_BOX) as HTMLInputElement;
    fireEvent.focus(nb);
    fireEvent.change(nb, { target: { value: "A400" } });
    fireEvent.keyDown(nb, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(nb.value).toBe("A400"));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("role")).toBe("grid"),
    );
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowDown" });
    await waitFor(() => expect(nb.value).toBe("A401"));
  });

  it("组 1b：同帧多次滚动只调度一次 rAF 绘制，且不再触发整树重渲染（WP-2.2）", async () => {
    const { grid } = await mountEditor();
    const { renderSpreadsheetCanvas } = await import(
      "../../../../sheet/renderer/GridCanvasRenderer"
    );
    const paint = vi.mocked(renderSpreadsheetCanvas);

    const frames: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        frames.push(cb);
        return frames.length;
      });
    try {
      const baselineFrames = frames.length;
      const baselinePaints = paint.mock.calls.length;
      for (const top of [1200, 2400, 3600]) {
        Object.defineProperty(grid, "scrollTop", { value: top, configurable: true });
        fireEvent.scroll(grid);
      }
      // 同一帧内 3 次 scroll 必须合并为 1 次绘制调度（scroll 不再 setRenderTick）。
      expect(frames.length - baselineFrames).toBe(1);
      expect(paint.mock.calls.length).toBe(baselinePaints);

      frames[baselineFrames]?.(0);
      expect(paint.mock.calls.length).toBe(baselinePaints + 1);
      const lastOptions = paint.mock.calls[paint.mock.calls.length - 1]?.[1] as unknown as {
        scrollTop: number;
      };
      expect(lastOptions.scrollTop).toBe(3600);
    } finally {
      rafSpy.mockRestore();
    }
  });

  it("组 1c：编辑态滚动仍重算内联编辑框坐标并重绘一次（WP-2.2 回归守卫）", async () => {
    const { grid } = await mountEditor();
    const { renderSpreadsheetCanvas } = await import(
      "../../../../sheet/renderer/GridCanvasRenderer"
    );
    const paint = vi.mocked(renderSpreadsheetCanvas);

    fireEvent.keyDown(grid, { key: "F2" });
    await screen.findByLabelText("编辑单元格 A1");
    const before = paint.mock.calls.length;
    Object.defineProperty(grid, "scrollTop", { value: 900, configurable: true });
    fireEvent.scroll(grid);
    // 编辑态下内联编辑框按像素锚定在单元格上，滚动必须重算坐标并重绘。
    expect(paint.mock.calls.length).toBeGreaterThan(before);
  });

  it("组 1d：合并单元格内方向键/Tab 不再卡死（跳到合并区外沿，WP-2.4a）", async () => {
    const merged = makeSnapshot();
    merged.overview = {
      ...merged.overview,
      sheets: merged.overview.sheets.map((sheet, index) =>
        index === 0
          ? {
              ...sheet,
              merges: [{ startRow: 0, startCol: 0, endRow: 1, endCol: 1, refA1: "A1:B2" }],
            }
          : sheet,
      ),
    };
    h.state.session = merged;
    const { grid, nameBox } = await mountEditor();
    // 合并区选区标签即合并区地址。
    expect(nameBox().value).toBe("A1:B2");

    // Tab：从合并区跳到其右侧第一格（C1），而不是停在合并区内。
    fireEvent.keyDown(grid, { key: "Tab" });
    expect(nameBox().value).toBe("C1");

    // 回到 A1 后按下：跳到合并区下方第一行（A3）。
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    expect(nameBox().value).toBe("A1:B2");
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(nameBox().value).toBe("A3");
  });

  it("组 1e：右键行号先选中整行再弹出上下文菜单（WP-2.4a）", async () => {
    const { grid, nameBox } = await mountEditor();
    fireEvent.contextMenu(grid, { clientX: 10, clientY: 100 });
    const gridMenu = screen.getByRole("menu", { name: "单元格右键菜单" });
    expect(gridMenu).toBeTruthy();
    expect(within(gridMenu).getByText("仅粘贴值")).toBeTruthy();
    // 整行选区：A{row}:AD{row}
    // 整行选区：A{row}:{lastCol}{row}（列数随 LayoutIndex 扩展列，取首末列地址比较即可）
    const match = /^A(\d+):[A-Z]+(\d+)$/.exec(nameBox().value);
    expect(match).not.toBeNull();
    expect(match![1]).toBe(match![2]);
    expect(Number(match![1])).toBeGreaterThan(1);
  });

  it("组 1f：内联输入弹窗就地校验并提交，全程不调用 window.prompt（WP-2.4a）", async () => {
    const onSubmit = vi.fn<(values: Record<string, string>) => string | null | void>();
    const onClose = vi.fn();
    const promptSpy = vi.fn();
    vi.stubGlobal("prompt", promptSpy);
    onSubmit.mockReturnValueOnce("请输入 14–400 之间的像素值");
    onSubmit.mockReturnValueOnce(null);
    render(
      <SheetPromptDialog
        spec={{
          title: "设置行高",
          fields: [{ key: "height", label: "行高（像素）", value: "30", type: "number" }],
          onSubmit,
        }}
        onClose={onClose}
      />,
    );
    const input = screen.getByLabelText("行高（像素）") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.submit(input.closest("form")!);
    expect(onSubmit).toHaveBeenCalledWith({ height: "5" });
    expect(screen.getByRole("alert").textContent).toContain("14–400");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "48" } });
    fireEvent.submit(input.closest("form")!);
    expect(onSubmit).toHaveBeenLastCalledWith({ height: "48" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it("组 2c：公式编辑中 F4 切换最后一个引用的绝对/相对（WP-2.4b）", async () => {
    const { grid } = await mountEditor();
    fireEvent.keyDown(grid, { key: "F2" });
    const editor = (await screen.findByLabelText("编辑单元格 A1")) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "=B2*C1" } });
    expect(editor.value).toBe("=B2*C1");

    fireEvent.keyDown(window, { key: "F4" });
    expect(editor.value).toBe("=B2*$C$1");
    fireEvent.keyDown(window, { key: "F4" });
    expect(editor.value).toBe("=B2*C$1");
    fireEvent.keyDown(window, { key: "F4" });
    expect(editor.value).toBe("=B2*$C1");
    fireEvent.keyDown(window, { key: "F4" });
    expect(editor.value).toBe("=B2*C1");

    fireEvent.keyDown(editor, { key: "Escape" });
  });

  it("组 2：F2 进入内联编辑，回车提交 commitXlsxTx 并应用 affectedCells", async () => {
    const { grid, nameBox, formulaBar } = await mountEditor();
    fireEvent.keyDown(grid, { key: "F2" });

    const editor = await screen.findByLabelText("编辑单元格 A1");
    fireEvent.change(editor, { target: { value: "42" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    await waitFor(() => {
      expect(h.commitXlsxTransaction).toHaveBeenCalledTimes(1);
    });
    const request = h.commitXlsxTransaction.mock.calls[0]![0] as {
      relPath: string;
      baseRevision: number;
      patches: unknown[];
    };
    expect(request.relPath).toBe(PATH);
    expect(request.baseRevision).toBe(0);
    expect(request.patches).toEqual([
      { sheetId: "1", row: 0, col: 0, op: "set_value", value: { kind: "number", value: 42 } },
    ]);
    // 回车后按 Excel 语义下移，且 affectedCells 已回填到数据模型。
    await waitFor(() => expect(nameBox().value).toBe("A2"));
    expect(formulaBar().value).toBe("收入");
  });

  it("组 3：方向键/Tab/Enter/Shift+方向扩选/⌘A 更新选区坐标", async () => {
    const { grid, nameBox } = await mountEditor();

    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(nameBox().value).toBe("A2");

    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    expect(nameBox().value).toBe("A2:A3");

    fireEvent.keyDown(grid, { key: "Tab" });
    expect(nameBox().value).toBe("B2");

    fireEvent.keyDown(grid, { key: "Enter" });
    const editor = await screen.findByLabelText("编辑单元格 B2");
    fireEvent.keyDown(editor, { key: "Escape" });

    fireEvent.keyDown(grid, { key: "a", metaKey: true });
    expect(nameBox().value).toBe("A1:AD500");
  });

  it("组 3b：Home/End/PageUp/PageDown/Ctrl+Home 导航", async () => {
    const { grid, nameBox } = await mountEditor();

    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(nameBox().value).toBe("B2");

    fireEvent.keyDown(grid, { key: "Home" });
    expect(nameBox().value).toBe("A2");

    fireEvent.keyDown(grid, { key: "End" });
    expect(nameBox().value).toBe("B2");

    fireEvent.keyDown(grid, { key: "PageDown" });
    const pageDownRow = Number(nameBox().value.replace(/^[A-Z]+/, ""));
    expect(pageDownRow).toBeGreaterThan(2);

    fireEvent.keyDown(grid, { key: "PageUp" });
    const pageUpRow = Number(nameBox().value.replace(/^[A-Z]+/, ""));
    expect(pageUpRow).toBeLessThan(pageDownRow);

    fireEvent.keyDown(grid, { key: "Home", metaKey: true });
    expect(nameBox().value).toBe("A1");

    fireEvent.keyDown(grid, { key: "End", metaKey: true });
    expect(nameBox().value).toBe("AD500");
  });

  it("组 2b：跨表 affectedCells 按 sheetId 更新已加载的其他工作表缓存", async () => {
    const { grid, formulaBar, nameBox } = await mountEditor();

    // 先访问 Sheet2，使其 TileCache 模型已建立并加载首屏。
    fireEvent.click(screen.getByRole("tab", { name: "汇总" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "汇总" }).getAttribute("aria-selected")).toBe(
        "true",
      ),
    );
    fireEvent.click(screen.getByRole("tab", { name: "预算" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "预算" }).getAttribute("aria-selected")).toBe(
        "true",
      ),
    );

    h.commitXlsxTransaction.mockImplementationOnce(async (args) => {
      const session = nextSession({ revision: args.baseRevision + 1, dirty: true });
      h.state.session = session;
      return {
        session,
        idempotentHit: false,
        affectedCells: [
          {
            sheetId: "1",
            row: 0,
            col: 0,
            address: "A1",
            value: { kind: "number", value: 42 },
          },
          {
            sheetId: "2",
            row: 0,
            col: 1,
            address: "B1",
            value: { kind: "number", value: 99 },
          },
        ],
      };
    });

    fireEvent.keyDown(grid, { key: "F2" });
    const editor = await screen.findByLabelText("编辑单元格 A1");
    fireEvent.change(editor, { target: { value: "42" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(h.commitXlsxTransaction).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("tab", { name: "汇总" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "汇总" }).getAttribute("aria-selected")).toBe(
        "true",
      ),
    );
    fireEvent.keyDown(grid, { key: "Home", metaKey: true });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(nameBox().value).toBe("B1");
    expect(formulaBar().value).toBe("99");
  });

  it("组 5b：外部原生图表渲染但锁定编辑并显示只读保留徽标", async () => {
    h.state.session = makeSnapshot({
      overview: {
        ...makeSnapshot().overview,
        sheets: [
          {
            ...makeSnapshot().overview.sheets[0]!,
            charts: [
              {
                id: "chart-ooxml-sheet1.xml-rIdChart",
                kind: "bar",
                title: "外部图表",
                rangeRef: "A1:B3",
                x: 32,
                y: 24,
                width: 360,
                height: 220,
                external: true,
              },
            ],
          },
          makeSnapshot().overview.sheets[1]!,
        ],
      },
    });

    await mountEditor();
    const card = await screen.findByTestId(
      "sheet-chart-chart-ooxml-sheet1.xml-rIdChart",
    );
    expect(card.textContent).toContain("原生图表（只读保留，不修改原样式）");
    expect(screen.queryByTitle("关闭图表")).toBeNull();
    expect(screen.queryAllByTestId(/^sheet-chart-handle-/)).toHaveLength(0);
  });

  // covers: BR-ED-DATA-011
  it("组 10（WP-2.4B-4）：选中图表显示 8 向手柄，拖动右边手柄仅松手落盘一次", async () => {
    h.state.session = makeSnapshot({
      overview: {
        ...makeSnapshot().overview,
        sheets: [
          {
            ...makeSnapshot().overview.sheets[0]!,
            charts: [
              {
                id: "chart-binder-1",
                kind: "bar",
                title: "预算图表",
                rangeRef: "A1:B2",
                x: 100,
                y: 60,
                width: 380,
                height: 240,
              },
            ],
          },
          makeSnapshot().overview.sheets[1]!,
        ],
      },
    });
    await mountEditor();
    const card = await screen.findByTestId("sheet-chart-chart-binder-1");
    // 未选中时不显示任何手柄
    expect(screen.queryAllByTestId(/^sheet-chart-handle-/)).toHaveLength(0);

    fireEvent.mouseDown(card);
    // 四角 + 四边共 8 个手柄
    expect(screen.getAllByTestId(/^sheet-chart-handle-chart-binder-1-/)).toHaveLength(8);

    const eastHandle = screen.getByTestId("sheet-chart-handle-chart-binder-1-e");
    fireEvent.mouseDown(eastHandle, { clientX: 480, clientY: 300 });
    fireEvent.mouseMove(window, { clientX: 540, clientY: 300 });
    // 拖拽中不落盘
    expect(h.setXlsxLayout).not.toHaveBeenCalled();
    fireEvent.mouseUp(window);
    await waitFor(() => {
      expect(h.setXlsxLayout).toHaveBeenCalled();
    });
    const calls = h.setXlsxLayout.mock.calls;
    const args = calls[calls.length - 1]![0] as {
      charts?: Array<{ x: number; y: number; width: number; height: number }>;
    };
    expect(args.charts?.[0]?.width).toBe(440);
    expect(args.charts?.[0]?.height).toBe(240);
  });

  // covers: BR-ED-DATA-011
  it("组 10b（WP-2.4B-4）：只读预览图表可选中高亮并回传数据源彩框，但无手柄且拖拽不落盘", async () => {
    h.state.session = makeSnapshot({
      overview: {
        ...makeSnapshot().overview,
        sheets: [
          {
            ...makeSnapshot().overview.sheets[0]!,
            charts: [
              {
                id: "chart-binder-2",
                kind: "bar",
                title: "只读图表",
                rangeRef: "A1:B2",
                x: 100,
                y: 60,
                width: 380,
                height: 240,
              },
            ],
          },
          makeSnapshot().overview.sheets[1]!,
        ],
      },
    });
    render(<SheetEditor path="orig.xlsx" readOnly />);
    await screen.findByTestId("sheet-readonly-preview");

    const card = await screen.findByTestId("sheet-chart-chart-binder-2");
    fireEvent.mouseDown(card);
    expect(screen.queryAllByTestId(/^sheet-chart-handle-/)).toHaveLength(0);

    const { renderSpreadsheetCanvas } = await import(
      "../../../../sheet/renderer/GridCanvasRenderer"
    );
    await waitFor(() => {
      const painted = vi
        .mocked(renderSpreadsheetCanvas)
        .mock.calls.some(([, state]) => {
          const range = (state as { chartSourceRange?: { startRow: number; endRow: number } })
            .chartSourceRange;
          return range?.startRow === 0 && range?.endRow === 1;
        });
      expect(painted).toBe(true);
    });

    fireEvent.mouseMove(window, { clientX: 320, clientY: 280 });
    fireEvent.mouseUp(window);
    expect(h.setXlsxLayout).not.toHaveBeenCalled();
    expect(h.commitXlsxTransaction).not.toHaveBeenCalled();
  });

  // covers: BR-ED-DATA-011
  it("组 11（WP-2.4B-5）：公式 Point Mode 框选插入 B2:C3，F4 对区间整体切换", async () => {
    const { grid } = await mountEditor();
    Object.defineProperty(grid, "clientWidth", { value: 960, configurable: true });
    Object.defineProperty(grid, "clientHeight", { value: 540, configurable: true });
    fireEvent.keyDown(grid, { key: "F2" });
    const editor = (await screen.findByLabelText("编辑单元格 A1")) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "=SUM(" } });
    expect(editor.value).toBe("=SUM(");

    // 按下 B2（列 1/行 1：x 138-230、y 48-72）先插入单格引用
    fireEvent.mouseDown(grid, { clientX: 150, clientY: 55, button: 0 });
    expect(editor.value).toBe("=SUM(B2");
    // 拖到 C3（列 2/行 2）升级为矩形区间引用，松手保留
    fireEvent.mouseMove(grid, { clientX: 250, clientY: 80 });
    expect(editor.value).toBe("=SUM(B2:C3");
    fireEvent.mouseUp(grid, { clientX: 250, clientY: 80 });
    expect(editor.value).toBe("=SUM(B2:C3");
    // 拖拽期不提交事务，仍处于编辑态
    expect(h.commitXlsxTransaction).not.toHaveBeenCalled();

    // F4 把 A1:B3 当作整体循环到绝对引用
    fireEvent.keyDown(window, { key: "F4" });
    expect(editor.value).toBe("=SUM($B$2:$C$3");
    fireEvent.keyDown(window, { key: "F4" });
    expect(editor.value).toBe("=SUM(B$2:C$3");
    fireEvent.keyDown(editor, { key: "Escape" });
  });

  // covers: BR-ED-DATA-011
  it("组 11b（WP-2.4B-5）：跨表 Point Mode 补 表名!A1，切回原表保留草稿并提交回原表", async () => {
    const { grid } = await mountEditor();
    Object.defineProperty(grid, "clientWidth", { value: 960, configurable: true });
    Object.defineProperty(grid, "clientHeight", { value: 540, configurable: true });
    fireEvent.keyDown(grid, { key: "F2" });
    const editor = (await screen.findByLabelText("编辑单元格 A1")) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "=SUM(" } });

    // 编辑公式时切到「汇总」：编辑态与草稿必须保留
    const otherTab = screen.getByRole("tab", { name: "汇总" });
    fireEvent.mouseDown(otherTab);
    fireEvent.click(otherTab);
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "汇总" }).getAttribute("aria-selected")).toBe("true");
    });
    const formula = screen.getByLabelText("公式与单元格编辑栏") as HTMLTextAreaElement;
    expect(formula.value).toBe("=SUM(");
    expect(screen.queryByLabelText("编辑单元格 A1")).toBeNull();

    // 在「汇总」点 A1：自动补表名前缀
    fireEvent.mouseDown(screen.getByRole("grid"), { clientX: 60, clientY: 35, button: 0 });
    expect(formula.value).toBe("=SUM(汇总!A1");

    // 切回「预算」：草稿不丢，内联编辑器恢复
    const homeTab = screen.getByRole("tab", { name: "预算" });
    fireEvent.mouseDown(homeTab);
    fireEvent.click(homeTab);
    const restored = (await screen.findByLabelText("编辑单元格 A1")) as HTMLTextAreaElement;
    expect(restored.value).toBe("=SUM(汇总!A1");

    // 回车提交仍落回原表 sheetId=1 的 A1，而不是当前视图表
    fireEvent.keyDown(restored, { key: "Enter" });
    await waitFor(() => {
      expect(h.commitXlsxTransaction).toHaveBeenCalledTimes(1);
    });
    const request = h.commitXlsxTransaction.mock.calls[0]![0] as {
      patches: Array<{ sheetId: string; row: number; col: number; op: string; formula?: string }>;
    };
    expect(request.patches[0]?.sheetId).toBe("1");
    expect(request.patches[0]?.row).toBe(0);
    expect(request.patches[0]?.col).toBe(0);
    expect(request.patches[0]?.op).toBe("set_formula");
    expect(request.patches[0]?.formula).toBe("=SUM(汇总!A1");
  });

  // covers: BR-ED-DATA-011
  it("组 11c（WP-2.4B-5）：1000 行以上工作表查找命中未加载区域，命中数与全表实际一致", async () => {
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [
          { ...base.overview.sheets[0]!, rowCount: 1600 },
          base.overview.sheets[1]!,
        ],
      },
    });
    // 模拟权威会话：只有第 1501 行 A 列命中，且该行远超首屏 200 行 tile。
    h.readXlsxSessionRange.mockImplementation(async (args) => {
      const cells =
        args.startRow <= 1500 && args.endRow >= 1500 && args.startCol <= 0 && args.endCol >= 0
          ? [
              {
                row: 1500,
                col: 0,
                address: "A1501",
                value: { kind: "text" as const, value: "目标科目" },
              },
            ]
          : [];
      return {
        range: {
          sheetId: args.sheetId,
          sheetName: args.sheetId === "1" ? "预算" : "汇总",
          startRow: args.startRow,
          endRow: args.endRow,
          startCol: args.startCol,
          endCol: args.endCol,
          totalRows: 1600,
          totalCols: 30,
          truncated: false,
          cells,
        },
      };
    });
    await mountEditor();

    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const input = screen.getByPlaceholderText("文本或公式片段") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "目标" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByText("已定位第 1 / 1 个匹配项（A1501）")).toBeTruthy();
    // 查找必须按权威会话分块读取（含第 1501 行所在块），而不是只扫已加载 tile。
    expect(h.readXlsxSessionRange).toHaveBeenCalledWith(
      expect.objectContaining({ sheetId: "1", startRow: 1200, endRow: 1599 }),
    );
  });

  it("组 4：⌘C 复制 TSV、⌘V 粘贴矩阵提交事务、⌘Z/⌘⇧Z 触发 undo/redo", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("1\t2\n3\t4");
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText, readText },
      configurable: true,
    });
    vi.stubGlobal("ClipboardItem", undefined);

    const { grid } = await mountEditor();
    fireEvent.keyDown(grid, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "c", metaKey: true });

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("项目\t100");
    });

    fireEvent.keyDown(window, { key: "z", metaKey: true });
    await waitFor(() => expect(h.undoXlsxSession).toHaveBeenCalledWith(PATH));
    fireEvent.keyDown(window, { key: "z", metaKey: true, shiftKey: true });
    await waitFor(() => expect(h.redoXlsxSession).toHaveBeenCalledWith(PATH));

    fireEvent.paste(grid, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "1\t2\n3\t4" : ""),
      },
    });
    await waitFor(() => expect(h.commitXlsxTransaction).toHaveBeenCalledTimes(1));
    const request = h.commitXlsxTransaction.mock.calls[0]![0] as { patches: unknown[] };
    expect(request.patches).toEqual([
      { sheetId: "1", row: 0, col: 0, op: "set_value", value: { kind: "number", value: 1 } },
      { sheetId: "1", row: 0, col: 1, op: "set_value", value: { kind: "number", value: 2 } },
      { sheetId: "1", row: 1, col: 0, op: "set_value", value: { kind: "number", value: 3 } },
      { sheetId: "1", row: 1, col: 1, op: "set_value", value: { kind: "number", value: 4 } },
    ]);
  });

  it("组 5：工具栏加粗调用 applyXlsxStyle；页面设置切换 Sheet 后保持", async () => {
    const { nameBox } = await mountEditor();

    fireEvent.click(screen.getByRole("tab", { name: "开始" }));
    const bold = await screen.findByLabelText("加粗");
    fireEvent.click(bold);

    await waitFor(() => {
      expect(h.applyXlsxStyle).toHaveBeenCalledWith(
        expect.objectContaining({
          relPath: PATH,
          sheetId: "1",
          startRow: 0,
          endRow: 0,
          startCol: 0,
          endCol: 0,
          patch: { bold: true },
        }),
      );
    });
    expect(nameBox().value).toBe("A1");

    fireEvent.click(screen.getByRole("tab", { name: "页面布局" }));
    const orientation = await screen.findByTitle("切换打印纸张方向（纵向 / 横向）");
    fireEvent.click(orientation);

    await waitFor(() => {
      expect(h.setXlsxLayout).toHaveBeenCalledWith(
        expect.objectContaining({
          relPath: PATH,
          sheetId: "1",
          pageSetup: expect.objectContaining({ orientation: "landscape" }),
        }),
      );
    });
    await waitFor(() => expect(orientation.textContent).toContain("横向"));

    fireEvent.click(screen.getByRole("tab", { name: "汇总" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "预算" }).getAttribute("aria-selected")).toBe(
        "false",
      ),
    );
    fireEvent.click(screen.getByRole("tab", { name: "预算" }));
    await waitFor(() => {
      expect(
        screen.getByTitle("切换打印纸张方向（纵向 / 横向）").textContent,
      ).toContain("横向");
    });
  });

  // covers: BR-ED-DATA-011
  it("组 12（WP-2.5）：Ribbon 收敛为 6 常驻 + 3 动态（无审阅），QAT 撤销/重做可见可用", async () => {
    await mountEditor();
    const ribbonTabs = within(screen.getByRole("tablist", { name: "表格 Ribbon 标签" }))
      .getAllByRole("tab")
      .map((tab) => tab.textContent);
    expect(ribbonTabs).toEqual(["开始", "插入", "页面布局", "公式", "数据", "视图"]);
    expect(screen.queryByRole("tab", { name: "审阅" })).toBeNull();
    expect(
      screen.getByRole("region", { name: "电子表格功能区" }).textContent ?? "",
    ).not.toContain("return (");

    const undo = screen.getByLabelText("撤销") as HTMLButtonElement;
    const redo = screen.getByLabelText("重做") as HTMLButtonElement;
    expect(undo.disabled).toBe(false);
    expect(redo.disabled).toBe(false);
    fireEvent.click(undo);
    await waitFor(() => expect(h.undoXlsxSession).toHaveBeenCalledWith(PATH));
    fireEvent.click(redo);
    await waitFor(() => expect(h.redoXlsxSession).toHaveBeenCalledWith(PATH));
  });

  it("组 12b（WP-2.5）：⌘P 触发全表打印预览", async () => {
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [{ ...base.overview.sheets[0]!, rowCount: 60 }, base.overview.sheets[1]!],
      },
    });
    await mountEditor();
    fireEvent.keyDown(window, { key: "p", metaKey: true });
    const dialog = await screen.findByRole("dialog", { name: "表格打印预览" }, { timeout: 8000 });
    expect(dialog).toBeTruthy();
    // 打印预览按 400 行分块读取权威会话（60 行 → 单块 0..59）
    expect(h.readXlsxSessionRange).toHaveBeenCalledWith(
      expect.objectContaining({ sheetId: "1", startRow: 0, endRow: 59 }),
    );
  });

  it("组 12c（WP-2.5）：⌘⇧V 仅粘贴值提交事务", async () => {
    const readText = vi.fn().mockResolvedValue("7");
    Object.defineProperty(navigator, "clipboard", {
      value: { readText, writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    await mountEditor();
    fireEvent.keyDown(window, { key: "v", metaKey: true, shiftKey: true });
    await waitFor(() => expect(h.commitXlsxTransaction).toHaveBeenCalledTimes(1));
    const request = h.commitXlsxTransaction.mock.calls[0]![0] as { patches: unknown[] };
    expect(request.patches).toEqual([
      { sheetId: "1", row: 0, col: 0, op: "set_value", value: { kind: "number", value: 7 } },
    ]);
  });

  it("组 12d（WP-2.5/3.4）：⌘⇧K 与网格右键「引用至 AI」走同一引用入口", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText, readText: vi.fn().mockResolvedValue("") },
      configurable: true,
    });
    const { grid } = await mountEditor();
    fireEvent.keyDown(window, { key: "k", metaKey: true, shiftKey: true });
    expect(await screen.findByText(/注入右侧 AI 对话框/)).toBeTruthy();
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    fireEvent.contextMenu(grid, { clientX: 120, clientY: 110 });
    const menu = await screen.findByRole("menu", { name: "单元格右键菜单" });
    const cite = within(menu).getByText("引用至 AI");
    fireEvent.click(cite);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("menu", { name: "单元格右键菜单" })).toBeNull();
  });

  it("组 12e（WP-2.5）：图表改标题走内联弹层，不再调用 window.prompt", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("不应使用");
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [
          {
            ...base.overview.sheets[0]!,
            charts: [
              {
                id: "chart-title-1",
                kind: "bar",
                title: "预算图表",
                rangeRef: "A1:B2",
                x: 100,
                y: 60,
                width: 380,
                height: 240,
              },
            ],
          },
          base.overview.sheets[1]!,
        ],
      },
    });
    await mountEditor();
    const card = await screen.findByTestId("sheet-chart-chart-title-1");
    fireEvent.mouseDown(card);
    const rename = await screen.findByText("改标题");
    fireEvent.click(rename);

    const dialog = await screen.findByRole("dialog", { name: "修改图表标题" });
    const input = within(dialog).getByLabelText("图表标题") as HTMLInputElement;
    expect(input.value).toBe("预算图表");
    fireEvent.change(input, { target: { value: "新标题" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "应用" }));

    await waitFor(() => {
      expect(h.setXlsxLayout).toHaveBeenCalledWith(
        expect.objectContaining({
          sheetId: "1",
          charts: expect.arrayContaining([expect.objectContaining({ title: "新标题" })]),
        }),
      );
    });
    expect(promptSpy).not.toHaveBeenCalled();
    promptSpy.mockRestore();
  });

  // covers: BR-ED-DATA-011
  it("组 13（WP-2.5B）：斑马纹单事务批量提交，不再逐行并发 applyXlsxStyle", async () => {
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [
          { ...base.overview.sheets[0]!, autoFilterRef: "A1:B5" },
          base.overview.sheets[1]!,
        ],
      },
    });
    await mountEditor();
    fireEvent.click(screen.getByRole("tab", { name: "筛选表" }));
    const stripe = await screen.findByText("应用暖纸斑马纹");
    fireEvent.click(stripe);

    await waitFor(() => expect(h.applyXlsxStyleBatch).toHaveBeenCalledTimes(1));
    expect(h.applyXlsxStyle).not.toHaveBeenCalled();
    const args = h.applyXlsxStyleBatch.mock.calls[0]![0] as {
      ranges: Array<{
        startRow: number;
        endRow: number;
        startCol: number;
        endCol: number;
        patch: { bgColor?: string };
      }>;
    };
    // 奇数数据行各一个区段，全部落在同一次批量调用里
    expect(args.ranges.length).toBeGreaterThan(1);
    expect(args.ranges.every((r) => r.startRow === r.endRow && r.startRow % 2 === 1)).toBe(true);
    expect(args.ranges.every((r) => r.patch.bgColor === "#F1F2EC")).toBe(true);
    expect(args.ranges[0]).toMatchObject({ startRow: 1, startCol: 0, endCol: 1 });
  });

  // covers: BR-ED-DATA-011
  it("组 13b（WP-2.5B）：粗外侧框线只对四个外边段应用 medium，内部格线不受影响", async () => {
    const { grid } = await mountEditor();
    fireEvent.click(screen.getByRole("tab", { name: "开始" }));
    fireEvent.keyDown(grid, { key: "ArrowRight", shiftKey: true });
    fireEvent.click(screen.getByTitle("单元格边框（OOXML 线型与颜色）"));
    fireEvent.click(await screen.findByText("粗外侧框线"));

    await waitFor(() => expect(h.applyXlsxStyleBatch).toHaveBeenCalledTimes(1));
    const args = h.applyXlsxStyleBatch.mock.calls[0]![0] as {
      ranges: Array<{
        startRow: number;
        endRow: number;
        startCol: number;
        endCol: number;
        patch: Record<string, unknown>;
      }>;
    };
    expect(args.ranges).toHaveLength(4);
    const styles = args.ranges.map((r) => ({
      top: r.patch.borderTopStyle,
      bottom: r.patch.borderBottomStyle,
      left: r.patch.borderLeftStyle,
      right: r.patch.borderRightStyle,
    }));
    expect(styles).toEqual([
      { top: "medium", bottom: undefined, left: undefined, right: undefined },
      { top: undefined, bottom: "medium", left: undefined, right: undefined },
      { top: undefined, bottom: undefined, left: "medium", right: undefined },
      { top: undefined, bottom: undefined, left: undefined, right: "medium" },
    ]);
    // 上/下边段横跨整行，左/右边段纵跨整列
    expect(args.ranges[0]).toMatchObject({ startRow: 0, endRow: 0, startCol: 0, endCol: 1 });
    expect(args.ranges[2]).toMatchObject({ startRow: 0, endRow: 0, startCol: 0, endCol: 0 });
  });

  // covers: BR-ED-DATA-011
  it("组 13c（WP-2.5B）：插入汇总行在数据末行下一行写「合计」与 SUBTOTAL(9,…)", async () => {
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [
          { ...base.overview.sheets[0]!, autoFilterRef: "A1:B5" },
          base.overview.sheets[1]!,
        ],
      },
    });
    await mountEditor();
    fireEvent.click(screen.getByRole("tab", { name: "筛选表" }));
    fireEvent.click(await screen.findByText("插入汇总行"));

    await waitFor(() => expect(h.commitXlsxTransaction).toHaveBeenCalledTimes(1));
    const request = h.commitXlsxTransaction.mock.calls[0]![0] as {
      patches: Array<{ row: number; col: number; op: string; formula?: string; value?: { value: unknown } }>;
    };
    // SEED 数据末行为第 2 行（0-based 1），汇总行写在第 3 行（0-based 2）
    expect(request.patches[0]).toMatchObject({ row: 2, col: 0, op: "set_value" });
    expect(request.patches[0]!.value).toEqual({ kind: "text", value: "合计" });
    expect(request.patches[1]).toMatchObject({ row: 2, col: 1, op: "set_formula" });
    expect(request.patches[1]!.formula).toBe("=SUBTOTAL(9,B2:B2)");
  });

  // covers: BR-ED-DATA-011
  it("组 13d（WP-2.5B）：无上下文对象时动态托盘渲染说明而不是 80px 空白", async () => {
    await mountEditor();
    fireEvent.click(screen.getByRole("tab", { name: "视图" }));
    fireEvent.click(await screen.findByText("动态工具栏 ▾"));
    fireEvent.click(await screen.findByText("图表工具"));
    expect(await screen.findByText(/当前没有可用的上下文对象/)).toBeTruthy();
  });

  // covers: BR-ED-DATA-011
  it("组 13e（WP-2.5B）：格式刷双击锁定连刷，Esc 取消", async () => {
    const { grid } = await mountEditor();
    fireEvent.click(screen.getByRole("tab", { name: "开始" }));
    const painter = (await screen.findByLabelText("格式刷")) as HTMLButtonElement;
    expect(painter.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(painter);
    fireEvent.click(painter);
    expect(painter.getAttribute("aria-pressed")).toBe("true");
    expect(await screen.findByText(/格式刷已锁定/)).toBeTruthy();
    fireEvent.keyDown(grid, { key: "Escape" });
    await waitFor(() => expect(painter.getAttribute("aria-pressed")).toBe("false"));
  });

  // covers: BR-ED-DATA-011
  it("组 14（WP-2.5C）：自定义排序弹窗支持多键与表头勾选，一次调用多键排序", async () => {
    const { grid } = await mountEditor();
    // 补第 3 行数据（2 行数据 + 表头才可多键排序），并选中 A1:B3
    h.readXlsxSessionRange.mockImplementation(async (args) => {
      const base = rangeResult(args);
      const extra: Array<{ row: number; col: number; address: string; value: { kind: "text"; value: string } }> = [];
      if (args.startRow <= 2 && args.endRow >= 2 && args.startCol <= 1 && args.endCol >= 0) {
        extra.push({ row: 2, col: 0, address: "A3", value: { kind: "text", value: "成本" } });
      }
      return { range: { ...base.range, cells: [...base.range.cells, ...extra] } };
    });
    fireEvent.keyDown(grid, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    fireEvent.click(screen.getByRole("tab", { name: "数据" }));
    fireEvent.click(await screen.findByText("自定义排序"));
    const dialog = await screen.findByRole("dialog", { name: "自定义排序" });

    const headerBox = within(dialog).getByLabelText("数据包含标题行") as HTMLInputElement;
    if (!headerBox.checked) fireEvent.click(headerBox);

    fireEvent.click(within(dialog).getByText("+ 添加排序条件"));
    const secondCol = within(dialog).getByLabelText("排序键 2 列") as HTMLSelectElement;
    fireEvent.change(secondCol, { target: { value: "1" } });
    const secondDir = within(dialog).getByLabelText("排序键 2 方向") as HTMLSelectElement;
    fireEvent.change(secondDir, { target: { value: "desc" } });

    fireEvent.click(within(dialog).getByText("应用排序"));
    await waitFor(() => expect(h.sortXlsxRange).toHaveBeenCalledTimes(1));
    const args = h.sortXlsxRange.mock.calls[0]![0] as {
      keys: Array<{ colOffset: number; ascending: boolean }>;
      hasHeader: boolean;
    };
    expect(args.keys).toEqual([
      { colOffset: 0, ascending: true },
      { colOffset: 1, ascending: false },
    ]);
    expect(args.hasHeader).toBe(true);
    expect(screen.queryByRole("dialog", { name: "自定义排序" })).toBeNull();
  });

  // covers: BR-ED-DATA-011
  it("组 14b（WP-2.5C）：条件格式管理支持改阈值/单条删除并写回会话布局", async () => {
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [
          {
            ...base.overview.sheets[0]!,
            conditionalFormats: [
              { sqref: "A1:B2", kind: "highlight_gt", threshold: 0 },
              { sqref: "A1:B2", kind: "data_bar", color: "#C24A2A" },
            ],
          },
          base.overview.sheets[1]!,
        ],
      },
    });
    await mountEditor();
    fireEvent.click(screen.getByRole("tab", { name: "开始" }));
    fireEvent.click(screen.getByTitle("对所选区域应用条件格式规则"));
    fireEvent.click(await screen.findByText("管理条件格式…"));

    const dialog = await screen.findByRole("dialog", { name: "条件格式管理" });
    const threshold = within(dialog).getByLabelText("阈值 cf-persisted-1-0") as HTMLInputElement;
    fireEvent.change(threshold, { target: { value: "10" } });
    fireEvent.click(within(dialog).getByLabelText("删除规则 cf-persisted-1-1"));
    await waitFor(() => expect(h.setXlsxLayout).toHaveBeenCalled());
    fireEvent.click(within(dialog).getByText("保存"));

    await waitFor(() => {
      const calls = h.setXlsxLayout.mock.calls;
      const last = calls[calls.length - 1]![0] as {
        conditionalFormats?: Array<{ kind: string; threshold?: number }>;
      };
      expect(last.conditionalFormats).toEqual([
        expect.objectContaining({ kind: "highlight_gt", threshold: 10 }),
      ]);
    });
  });

  // covers: BR-ED-DATA-011
  it("组 14c（WP-2.5C）：复制为 Markdown 输出格式化展示值而不是原始文本", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText, readText: vi.fn().mockResolvedValue("") },
      configurable: true,
    });
    const { grid } = await mountEditor();
    fireEvent.keyDown(grid, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    fireEvent.click(screen.getByRole("tab", { name: "数据" }));
    fireEvent.click(await screen.findByText("复制 MD"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const md = writeText.mock.calls[0]![0] as string;
    expect(md).toContain("| 项目 | 100 |");
    expect(md).toContain("| --- | --- |");
  });

  it("组 6：待审提案渲染裁决条，接受/拒绝调用 IPC 并派发提案变更事件", async () => {
    const typedSampleProposal: XlsxProposal = {
      ...PROPOSAL,
      samples: [
        {
          sheetId: "1",
          sheetName: "预算",
          row: 0,
          col: 0,
          address: "A1",
          beforeValue: { kind: "number", value: 100 },
          afterValue: { kind: "number", value: 250 },
          afterFormula: "=B1*2.5",
          beforeDisplay: "100",
          afterDisplay: "=B1*2.5 (250)",
        },
      ],
    };
    h.state.proposals = [typedSampleProposal];
    const changed = vi.fn();
    window.addEventListener("binder:xlsx-proposals-changed", changed);

    await mountEditor();
    const cards = await screen.findByTestId("xlsx-diff-cards");
    expect(cards.textContent).toContain("A1: 100 → =B1*2.5 (250)");
    expect(cards.textContent).not.toContain("(空) → (空)");

    // WP-1.5b：监听 binder:xlsx-session-changed 增量刷新，实时同步后端草稿落格
    fireEvent(
      window,
      new CustomEvent("binder:xlsx-session-changed", {
        detail: {
          relPath: PATH,
          revision: 2,
          dirty: true,
          affectedCells: [
            {
              sheetId: "1",
              row: 0,
              col: 0,
              address: "A1",
              value: { kind: "number", value: 250 },
              formula: "=B1*2.5",
            },
          ],
          fullReloadNeeded: false,
        },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "接受变更" }));
    await waitFor(() => expect(h.acceptXlsxProposal).toHaveBeenCalledWith("plan-1"));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("xlsx-diff-cards")).toBeNull());

    // 再次回到待审态，验证拒绝路径。
    h.state.proposals = [typedSampleProposal];
    changed.mockClear();
    fireEvent(window, new CustomEvent("binder:xlsx-proposals-changed", { detail: { path: PATH } }));
    await screen.findByTestId("xlsx-diff-cards");
    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    await waitFor(() => expect(h.rejectXlsxProposal).toHaveBeenCalledWith("plan-1"));
    await waitFor(() => expect(changed).toHaveBeenCalled());

    window.removeEventListener("binder:xlsx-proposals-changed", changed);
  });

  it("组 6b：多项提案展示结构标签与批量裁决", async () => {
    const structural: XlsxProposal = {
      ...PROPOSAL,
      planId: "plan-ops",
      summary: "结构批次",
      touchedSheets: ["1", "结构"],
      affectedCount: 3,
      hasStructuralOrLayout: true,
      ops: [
        { opKind: "mergeDelta", sheetId: "1", beforeMerges: [], afterMerges: [{}] },
        { opKind: "layoutDelta", sheetId: "1", after: { charts: [{ id: "c1" }], freezeRow: 1 } },
      ],
    };
    const second: XlsxProposal = {
      ...PROPOSAL,
      planId: "plan-style",
      summary: "样式批次",
      samples: [],
    };
    h.state.proposals = [structural, second];

    await mountEditor();
    const cards = await screen.findByTestId("xlsx-diff-cards");
    expect(cards.textContent).toContain("跨 2 张表");
    expect(cards.textContent).toContain("合并区");
    expect(cards.textContent).toContain("图表");
    expect(cards.textContent).toContain("冻结");
    expect(cards.textContent).toContain("查看 4 项变更");

    fireEvent.click(screen.getByRole("button", { name: "全部接受（2）" }));
    await waitFor(() => expect(h.acceptXlsxProposal).toHaveBeenCalledWith("plan-ops"));
    await waitFor(() => expect(h.acceptXlsxProposal).toHaveBeenCalledWith("plan-style"));

    // 再次回到待审态，验证批量拒绝路径。
    h.state.proposals = [structural, second];
    h.rejectXlsxProposal.mockClear();
    fireEvent(window, new CustomEvent("binder:xlsx-proposals-changed", { detail: { path: PATH } }));
    await screen.findByTestId("xlsx-diff-cards");
    fireEvent.click(screen.getByRole("button", { name: "全部拒绝（2）" }));
    await waitFor(() => expect(h.rejectXlsxProposal).toHaveBeenCalledWith("plan-ops"));
    await waitFor(() => expect(h.rejectXlsxProposal).toHaveBeenCalledWith("plan-style"));
  });

  it("组 6c（WP-3.4）：⌘K 打开表格 AI 弹窗，解释模式只读、编辑模式应用结果", async () => {
    assistMock.requestAssist.mockImplementation(
      async (req: { requestId: string; kind: string; instruction?: string }) => ({
        requestId: req.requestId,
        candidate: "1\t2\n3\t4",
        candidates: ["1\t2\n3\t4"],
        failureReason: null,
      }),
    );
    await mountEditor();
    const grid = screen.getByRole("grid");

    fireEvent.keyDown(grid, { key: "k", metaKey: true });
    const pop = await screen.findByTestId("sheet-inline-assist");
    fireEvent.click(within(pop).getByRole("button", { name: "解释公式" }));
    await waitFor(() => expect(assistMock.requestAssist).toHaveBeenCalledTimes(1));
    const explainReq = assistMock.requestAssist.mock.calls[0][0] as {
      kind: string;
      instruction: string;
      selection: string;
    };
    expect(explainReq.kind).toBe("inline");
    expect(explainReq.instruction).toContain("解释");
    await screen.findByTestId("sheet-inline-assist-preview");
    expect(within(pop).queryByTestId("sheet-inline-assist-apply")).toBeNull();
    fireEvent.click(within(pop).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByTestId("sheet-inline-assist")).toBeNull());

    // 编辑模式：输入指令 → 生成 → 应用结果到选区左上角（走受控事务，不产 DiffCard）。
    fireEvent.keyDown(grid, { key: "k", metaKey: true });
    const pop2 = await screen.findByTestId("sheet-inline-assist");
    fireEvent.change(within(pop2).getByPlaceholderText("如何修改选中内容…"), {
      target: { value: "改成两行两列" },
    });
    fireEvent.click(within(pop2).getByRole("button", { name: "生成" }));
    await waitFor(() => expect(assistMock.requestAssist).toHaveBeenCalledTimes(2));
    const applyBtn = await within(pop2).findByTestId("sheet-inline-assist-apply");
    await waitFor(() => expect((applyBtn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(applyBtn);
    await waitFor(() => expect(h.commitXlsxTransaction).toHaveBeenCalled());
    const commitArgs = h.commitXlsxTransaction.mock.calls.at(-1)?.[0] as {
      patches: Array<{ row: number; col: number }>;
    };
    expect(commitArgs.patches).toHaveLength(4);
    expect(commitArgs.patches[0]).toMatchObject({ row: 0, col: 0 });
  });

  it("组 6d（WP-3.4b）：右键导出选区为 PNG，图表卡提供 PNG/SVG 导出入口", async () => {
    const downloads: string[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });
    visualMock.renderVisualAssetToDataUrl.mockResolvedValue({
      ok: true,
      dataUrl: "data:image/png;base64,AAA",
      svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      width: 360,
      height: 220,
    });
    const base = makeSnapshot();
    h.state.session = makeSnapshot({
      overview: {
        ...base.overview,
        sheets: [
          {
            ...base.overview.sheets[0]!,
            charts: [
              {
                id: "chart-export-1",
                kind: "bar",
                title: "导出图",
                rangeRef: "A1:B2",
                x: 40,
                y: 40,
                width: 360,
                height: 220,
              },
            ],
          },
        ],
      },
    });
    await mountEditor();
    const grid = screen.getByRole("grid");
    fireEvent.contextMenu(grid, { clientX: 100, clientY: 100 });
    const menu = await screen.findByRole("menu", { name: "单元格右键菜单" });
    fireEvent.click(within(menu).getByText("导出选区为图片"));
    await waitFor(() => expect(visualMock.renderVisualAssetToDataUrl).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(downloads.some((name) => name.endsWith(".png"))).toBe(true));

    expect(screen.getByTestId("sheet-chart-export-png-chart-export-1")).toBeTruthy();
    expect(screen.getByTestId("sheet-chart-export-svg-chart-export-1")).toBeTruthy();
    clickSpy.mockRestore();
  });

  it("组 7：表格网格支持 Ctrl/Cmd+滚轮与触摸板捏合缩放，普通滚轮不触发缩放", async () => {
    await mountEditor();
    const grid = screen.getByRole("grid");
    const zoomButton = () => screen.getByTitle("重置缩放到 100%");

    expect(zoomButton().textContent).toBe("100%");

    // 普通滚轮不缩放
    fireEvent.wheel(grid, { deltaY: -120 });
    expect(zoomButton().textContent).toBe("100%");

    // Ctrl+向上滚轮放大至 110%
    fireEvent.wheel(grid, { deltaY: -120, ctrlKey: true });
    await waitFor(() => expect(zoomButton().textContent).toBe("110%"));

    // Meta+向下滚轮缩小回 100%
    fireEvent.wheel(grid, { deltaY: 120, metaKey: true });
    await waitFor(() => expect(zoomButton().textContent).toBe("100%"));

    // macOS 触摸板捏合（gesturestart / gesturechange）缩放至 150%，并受 [25%, 400%] 范围夹紧
    grid.dispatchEvent(new Event("gesturestart", { cancelable: true }));
    const pinch = new Event("gesturechange", { cancelable: true }) as Event & { scale: number };
    pinch.scale = 1.5;
    grid.dispatchEvent(pinch);
    await waitFor(() => expect(zoomButton().textContent).toBe("150%"));

    const pinchMax = new Event("gesturechange", { cancelable: true }) as Event & { scale: number };
    pinchMax.scale = 5.0;
    grid.dispatchEvent(pinchMax);
    await waitFor(() => expect(zoomButton().textContent).toBe("400%"));

    const pinchMin = new Event("gesturechange", { cancelable: true }) as Event & { scale: number };
    pinchMin.scale = 0.1;
    grid.dispatchEvent(pinchMin);
    await waitFor(() => expect(zoomButton().textContent).toBe("25%"));
  });

  // covers: BR-ED-DATA-011, BR-PRV-DATA-001
  it("组 8（WP-2.1）：readOnly 预览态走只读会话、隐藏 Ribbon/公式栏/新增表并阻断写入快捷键，同时回调 ready 状态", async () => {
    const onStatusChange = vi.fn();
    render(<SheetEditor path="orig.xlsx" readOnly onStatusChange={onStatusChange} />);
    await screen.findByTestId("sheet-readonly-preview");
    await waitFor(() => {
      expect(h.openXlsxSession).toHaveBeenCalledWith("orig.xlsx", false, false, true);
    });
    await waitFor(() => {
      expect(onStatusChange).toHaveBeenCalledWith("ready");
    });

    // 只读态不挂载 Ribbon、公式栏、状态栏与「+」新增工作表按钮
    expect(screen.queryByRole("tablist", { name: "表格 Ribbon 标签" })).toBeNull();
    expect(screen.queryByTitle("新增空白工作表")).toBeNull();

    // 网格只读属性到位，且按 Delete / F2 / ⌘B 绝不触发后端写入事务
    const grid = screen.getByRole("grid");
    expect(grid.getAttribute("aria-readonly")).toBe("true");
    fireEvent.keyDown(grid, { key: "Delete" });
    fireEvent.keyDown(grid, { key: "F2" });
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(h.commitXlsxTransaction).not.toHaveBeenCalled();
    expect(h.applyXlsxStyle).not.toHaveBeenCalled();

    // 只读态仍允许切换工作表
    fireEvent.click(screen.getByRole("tab", { name: "汇总" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "汇总" }).getAttribute("aria-selected")).toBe("true");
    });
  });

  // covers: BR-ED-DATA-011, BR-PRV-DATA-001
  it("组 9（WP-2.1）：只读预览升格视图态交接自动还原工作表与缩放；隐藏保活 Tab（visible=false）不拦截全局快捷键", async () => {
    const { handoffSheetViewState, recordSheetViewState } = await import(
      "../../../../store/sheetNavStore"
    );
    recordSheetViewState("orig.xlsx", {
      sheetId: "2",
      scrollLeft: 120,
      scrollTop: 240,
      zoom: 1.25,
      activeRow: 3,
      activeCol: 2,
    });
    expect(handoffSheetViewState("orig.xlsx", PATH)).toBe(true);

    // 以 visible=false 挂载（模拟切 Tab 隐藏保活），验证视图交接仍生效且全局 ⌘B 不被误拦截
    const { rerender } = render(<SheetEditor path={PATH} visible={false} />);
    await screen.findByTestId("sheet-editor");
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "汇总" }).getAttribute("aria-selected")).toBe("true");
    });
    expect(screen.getByTitle("重置缩放到 100%").textContent).toBe("125%");

    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(h.applyXlsxStyle).not.toHaveBeenCalled();

    // 切回可见后，全局 ⌘B 恢复生效
    rerender(<SheetEditor path={PATH} visible />);
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    await waitFor(() => {
      expect(h.applyXlsxStyle).toHaveBeenCalled();
    });
  });
});
