// covers: BR-SYS-STATE-010
// covers: BR-SYS-DATA-015
// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  callCommand,
  formatIpcError,
  isIpcError,
  isReauthRequiredError,
  onIpcReauthRequired,
} from "./ipcClient";
import { listen } from "@tauri-apps/api/event";
import { closeStore } from "../store/closeStore";
import { deStore } from "../store/deStore";
import { edStore } from "../store/edStore";
import { tabsStore } from "../store/tabsStore";
import { clearDocxV2Session, setDocxV2BaseSession } from "../docxEngine/v2SessionStore";
import {
  requestClose,
  cancelClose,
  submitDecision,
  forceQuit,
  hasUnsavedOrPendingWork,
} from "./closeService";
import { startSmListeners, stopSmListeners } from "./smListeners";
import { edViewPrefsStore } from "../store/edViewPrefsStore";
import { collectUiSnapshot, registerWorkbenchSnapshotProvider } from "./uiSnapshot";
import { buildLayoutAuditReportFromHtmlProbe, runLayoutAudit } from "./layoutAuditProbe";
import { resolveDocumentPageGeometry } from "./pageGeometry";

/** Phase 1A：styles.css 已拆为 @import 清单；样式断言需拼接全部分片，保持原文本语义。 */
function readDesktopCss(): string {
  const repoRoot = path.resolve(__dirname, "../..");
  const entry = fs.readFileSync(path.join(repoRoot, "src/styles.css"), "utf8");
  const parts = [...entry.matchAll(/@import\s+"\.\/styles\/([^"]+)";/g)].map((m) => m[1]);
  if (parts.length === 0) return entry;
  return parts
    .map((name) => fs.readFileSync(path.join(repoRoot, "src/styles", name), "utf8"))
    .join("\n");
}
import {
  listSurfaceRenderContracts,
  resolveSurfaceCaptureTarget,
  waitSurfaceRenderSettled,
} from "./surfaceRenderContract";
import { ensureBuiltinSurfaceContracts } from "./surfaces";
import { paginationKey } from "../components/ed/extensions/Pagination";
import { getActiveEditor, getActiveEditorBinding } from "./edLocate";
import {
  captureVisualTarget,
  cacheVisualCapturePreview,
  encodeCanvasWithinBudget,
  getVisualCapturePreview,
} from "./visualCapture";
import {
  ALLOWED_UI_VIEW_COMMANDS,
  collectUiActionAvailability,
  dismissUiAgentToast,
  dismissUiSpotlight,
  executeUiCommand,
  getUiFeedbackSnapshot,
  registerUiCommandHandler,
  syncUiActionAvailabilityNow,
} from "./uiCommandRegistry";
import {
  isUserInteracting,
  markUserInteraction,
  resetUserInteractionLockForTest,
  startUserInteractionLock,
  stopUserInteractionLock,
  touchExternalUserInteraction,
} from "./uiInteractionLock";
import {
  executeUiBridgeRequest,
  startUiAgentBridge,
  stopUiAgentBridge,
} from "./uiAgentBridge";
import {
  executeOffscreenRenderRequest,
  stripScriptsFromHtml,
} from "../offscreen/OffscreenRendererApp";
import { installE2eHarnessProbe } from "./e2eProbe";
import {
  FORMAT_SPECS,
  getFormatSpec,
  isPreviewOnlyFormat,
  opensInEditor,
  resolveOpenMode,
  resolvePreviewKind,
} from "../types/fileFormats";
import {
  detectShortcutConflicts,
  executeCommand,
  formatShortcut,
  getCommand,
  installGlobalContextMenuGuard,
  installGlobalKeybindingDispatcher,
  registerCommand,
  registerCommands,
  resetCommandRegistryForTest,
  resolveSurfaceMenu,
  scheduleNativeMenuSync,
} from "./commandRegistry";

// Migrated intact from src/services/closeService.test.ts.
{
const tauriMock = vi.hoisted(() => ({ invoke: vi.fn() }));
const windowMock = vi.hoisted(() => ({ close: vi.fn(), destroy: vi.fn() }));
const workspaceServiceMock = vi.hoisted(() => ({ flushEditorStateBeforeExit: vi.fn() }));
const edLocateMock = vi.hoisted(() => ({
  triggerActiveSave: vi.fn(),
  getActiveEditorBinding: vi.fn(),
  getActiveEditor: vi.fn(() => null),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMock.invoke }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => windowMock }));
vi.mock("./workspaceService", () => workspaceServiceMock);
vi.mock("./edLocate", () => edLocateMock);


const invokeMock = vi.mocked(invoke);
const ok = <T,>(result: T) => ({ correlation_id: "close-test", result });

function commandOf(call: unknown): string {
  const [, arg] = call as [string, { request: { command: string } }];
  return arg.request.command;
}

beforeEach(() => {
  invokeMock.mockReset();
  windowMock.close.mockReset();
  windowMock.destroy.mockReset();
  windowMock.close.mockResolvedValue(undefined);
  windowMock.destroy.mockResolvedValue(undefined);
  workspaceServiceMock.flushEditorStateBeforeExit.mockReset();
  workspaceServiceMock.flushEditorStateBeforeExit.mockResolvedValue(undefined);
  edLocateMock.triggerActiveSave.mockReset();
  edLocateMock.getActiveEditorBinding.mockReset();
  edLocateMock.getActiveEditor.mockReset();
  edLocateMock.getActiveEditor.mockReturnValue(null);
  closeStore.reset();
  deStore.reset();
  edStore.reset();
  tabsStore.reset();
});

describe("closeService.hasUnsavedOrPendingWork（聚合脏态，修复原仅查激活文档的漏检）", () => {
  it("非激活文档 dirty 也应被判定为有未保存修改", () => {
    edStore.loadDoc("a.md", "内容A", 1);
    tabsStore.openDoc("a.md");
    edStore.loadDoc("b.md", "内容B", 1); // 切换为激活文档
    tabsStore.openDoc("b.md");
    edStore.setTabState("a.md", "dirty"); // 非激活文档变脏
    expect(edStore.getSnapshot().activePath).toBe("b.md");
    expect(hasUnsavedOrPendingWork()).toBe(true);
  });

  it("有 pending diff 时应判定为有未处理工作", () => {
    deStore.addDiff({ diffId: "d1", blockId: "", relPath: "a.md", title: "t", before: "", after: "", state: "pending" });
    expect(hasUnsavedOrPendingWork()).toBe(true);
  });

  it("无脏态无 pending 时为 false", () => {
    expect(hasUnsavedOrPendingWork()).toBe(false);
  });
});

describe("closeService.requestClose（BR-SYS-STATE-004 清点）", () => {
  it("pending=0 且 dirty=0：直接放行，flush 并关窗", async () => {
    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string } }).request;
      if (req.command === "sys.inspect_close") return ok({ pendingDiffCount: 0, dirtyDocuments: [] });
      return ok({});
    });

    await requestClose();

    expect(workspaceServiceMock.flushEditorStateBeforeExit).toHaveBeenCalled();
    expect(windowMock.close).toHaveBeenCalled();
    expect(closeStore.getSnapshot().phase).toBe("closing");
  });

  it("存在残留：进入 awaitingDecision，不关窗", async () => {
    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string } }).request;
      if (req.command === "sys.inspect_close") {
        return ok({ pendingDiffCount: 1, dirtyDocuments: [{ relPath: "a.md", hasAcceptedAwaitingSave: false }] });
      }
      return ok({});
    });

    await requestClose();

    expect(windowMock.close).not.toHaveBeenCalled();
    const snap = closeStore.getSnapshot();
    expect(snap.phase).toBe("awaitingDecision");
    expect(snap.pendingDiffCount).toBe(1);
    expect(snap.dirtyDocuments).toEqual([{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);
  });

  it("仅有 awaiting_save 效果也必须阻断关闭", async () => {
    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string } }).request;
      if (req.command === "sys.inspect_close") {
        return ok({ pendingDiffCount: 0, awaitingSaveCount: 1, dirtyDocuments: [] });
      }
      return ok({});
    });

    await requestClose();

    expect(windowMock.close).not.toHaveBeenCalled();
    expect(closeStore.getSnapshot().phase).toBe("awaitingDecision");
    expect(closeStore.getSnapshot().awaitingSaveCount).toBe(1);
  });

  it("检查前 flush 失败时拒绝关闭，且不使用陈旧数据库快照", async () => {
    workspaceServiceMock.flushEditorStateBeforeExit.mockRejectedValueOnce({ code: "ED_PERSIST", message: "磁盘错误" });

    await requestClose();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(windowMock.close).not.toHaveBeenCalled();
    expect(closeStore.getSnapshot().phase).toBe("awaitingDecision");
    expect(closeStore.getSnapshot().error).toContain("保存编辑状态失败");
  });

  it("查询失败：不放行关闭，进入 awaitingDecision 并展示错误", async () => {
    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string } }).request;
      if (req.command === "sys.inspect_close") return { correlation_id: "x", error: { code: "WS_DB_ERROR", message: "boom" } };
      return ok({});
    });

    await requestClose();

    expect(windowMock.close).not.toHaveBeenCalled();
    expect(closeStore.getSnapshot().phase).toBe("awaitingDecision");
    expect(closeStore.getSnapshot().error).toBeTruthy();
  });
});

describe("closeService.cancelClose", () => {
  it("撤销屏障回到 idle", () => {
    closeStore.setAwaitingDecision(1, []);
    cancelClose();
    expect(closeStore.getSnapshot().phase).toBe("idle");
  });
});

describe("closeService.submitDecision（BR-SYS-STATE-004 决策 + 复核）", () => {
  it("rejectAllAndDiscard：拒绝全部 diff + 显式放弃未保存内容，复核清零后关闭", async () => {
    deStore.addDiff({ diffId: "d1", blockId: "", relPath: "a.md", title: "t", before: "", after: "", state: "pending" });
    closeStore.setAwaitingDecision(1, [{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);

    let inspectCalls = 0;
    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string } }).request;
      if (req.command === "de.reject_diff") return ok({});
      if (req.command === "ws.discard_unsaved_sessions") return ok({ discardedDirtySnapshots: 1, discardedAwaitingSaveDiffs: 0 });
      if (req.command === "sys.inspect_close") {
        inspectCalls += 1;
        return ok({ pendingDiffCount: 0, dirtyDocuments: [] }); // 复核：真实清零
      }
      return ok({});
    });

    await submitDecision("rejectAllAndDiscard");

    const commands = invokeMock.mock.calls.map(commandOf);
    expect(commands).toContain("de.reject_diff");
    expect(commands).toContain("ws.discard_unsaved_sessions");
    expect(inspectCalls).toBe(1); // 复核确实重新查询了一次
    expect(windowMock.close).toHaveBeenCalled();
    expect(closeStore.getSnapshot().phase).toBe("closing");
  });

  it("复核发现仍有残留：回 awaitingDecision 展示失败，不放行关闭（不信任发起决策时刻的计数）", async () => {
    deStore.addDiff({ diffId: "d1", blockId: "", relPath: "a.md", title: "t", before: "", after: "", state: "pending" });
    closeStore.setAwaitingDecision(1, []);

    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string } }).request;
      if (req.command === "de.reject_diff") return ok({});
      if (req.command === "sys.inspect_close") {
        // 复核仍发现残留（例如屏障期间竞态产生了新 diff）。
        return ok({ pendingDiffCount: 1, dirtyDocuments: [] });
      }
      return ok({});
    });

    await submitDecision("rejectAllAndDiscard");

    expect(windowMock.close).not.toHaveBeenCalled();
    const snap = closeStore.getSnapshot();
    expect(snap.phase).toBe("awaitingDecision");
    expect(snap.error).toBeTruthy();
    expect(snap.pendingDiffCount).toBe(1);
  });

  it("保存失败：展示失败原因，不放行关闭", async () => {
    edStore.loadDoc("a.md", "内容", 1);
    tabsStore.openDoc("a.md");
    edStore.setTabState("a.md", "dirty");
    closeStore.setAwaitingDecision(0, [{ relPath: "a.md", hasAcceptedAwaitingSave: false }]);

    edLocateMock.getActiveEditorBinding.mockReturnValue({ relPath: "a.md", loadSeq: 1, editFormat: "text" });
    edLocateMock.triggerActiveSave.mockResolvedValue({ ok: false, message: "磁盘冲突" });

    await submitDecision("rejectAllAndSave");

    expect(windowMock.close).not.toHaveBeenCalled();
    const snap = closeStore.getSnapshot();
    expect(snap.phase).toBe("awaitingDecision");
    expect(snap.error).toContain("磁盘冲突");
  });

  it("忽略非 awaitingDecision 态或忙碌态的重复提交", async () => {
    expect(closeStore.getSnapshot().phase).toBe("idle");
    await submitDecision("rejectAllAndDiscard");
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("acceptAllAndSave：合并 acceptAllDiffs 后新变脏的无头会话并保存 + flush 后复核通过", async () => {
    // 初始弹窗快照里 dirtyDocuments 为空，但无头文档 note.md 在 acceptAllDiffs 后变为 dirty
    edStore.loadHeadlessDoc("note.md", "旧内容", 1, "text", "text");
    const sess = edStore.getSnapshot().sessions["note.md"];
    deStore.addDiff({
      diffId: "d-headless",
      blockId: "",
      relPath: "note.md",
      title: "修改 note.md",
      before: "旧内容",
      after: "新内容",
      state: "pending",
      patchKind: "replace_document",
      draftMode: "headless_session",
      baseSessionVersion: sess.sessionVersion,
      baseContentHash: sess.contentHash,
    });
    closeStore.setAwaitingDecision(1, []);

    const savedPaths: string[] = [];
    invokeMock.mockImplementation(async (command, arg) => {
      if (command !== "dispatch") return undefined;
      const req = (arg as { request: { command: string; params?: Record<string, unknown> } }).request;
      if (req.command === "ed.persist_session_snapshot") return ok({ ok: true });
      if (req.command === "de.accept_draft_diff") return ok({ accepted: true });
      if (req.command === "ws.save_doc") {
        savedPaths.push(String(req.params?.relPath ?? ""));
        return ok({ baseline: "2" });
      }
      if (req.command === "sys.inspect_close") {
        return ok({ pendingDiffCount: 0, awaitingSaveCount: 0, dirtyDocuments: [] });
      }
      return ok({});
    });

    await submitDecision("acceptAllAndSave");

    expect(savedPaths).toEqual(["note.md"]);
    expect(workspaceServiceMock.flushEditorStateBeforeExit).toHaveBeenCalled();
    expect(windowMock.close).toHaveBeenCalled();
    expect(closeStore.getSnapshot().phase).toBe("closing");
  });
});

describe("closeService.forceQuit（2026-07-20 人类决策 3，BR-SYS-STATE-006）", () => {
  // covers: BR-SYS-STATE-006
  it("不查询清点、不等待裁决，直接 flush 并关窗", async () => {
    await forceQuit();

    expect(invokeMock).not.toHaveBeenCalled(); // 未调用 sys.inspect_close
    expect(workspaceServiceMock.flushEditorStateBeforeExit).toHaveBeenCalled();
    expect(windowMock.close).toHaveBeenCalled();
  });
});
}

// Migrated intact from src/services/smListeners.test.ts.
{
const eventMock = vi.hoisted(() => ({ listen: vi.fn() }));

vi.mock("@tauri-apps/api/event", () => ({ listen: eventMock.listen }));


const listenMock = vi.mocked(listen);

beforeEach(() => {
  listenMock.mockReset();
});

afterEach(() => {
  stopSmListeners();
});

describe("smListeners 启动控制", () => {
  it("并发 start 只注册一组状态机监听", async () => {
    listenMock.mockResolvedValue(vi.fn());

    await Promise.all([startSmListeners(), startSmListeners(), startSmListeners()]);

    expect(listenMock).toHaveBeenCalledTimes(4);
    expect(listenMock).not.toHaveBeenCalledWith(
      "sm:SM-AG-01:state_changed",
      expect.any(Function),
    );
  });
});

// covers: BR-SYS-DATA-009
// covers: BR-SYS-STATE-009
// covers: BR-SYS-VERIFY-002
describe("UiAgentBridge + UiSnapshot + LayoutAudit（PI-AVW-01/02）", () => {
  afterEach(() => {
    stopUiAgentBridge();
    stopUserInteractionLock();
    dismissUiAgentToast();
    dismissUiSpotlight();
    registerUiCommandHandler("ui.modal.open", null);
    registerWorkbenchSnapshotProvider(null);
  });

  it("collectUiSnapshot 读取工作台投影、标签与纯本地视图辅助态且不写盘", () => {
    edStore.loadDoc("docs/report.docx", "正文", 1);
    tabsStore.openDoc("docs/report.docx");
    edViewPrefsStore.setShowRuler("docs/report.docx", true);
    edViewPrefsStore.setZoom("docs/report.docx", 125);
    registerWorkbenchSnapshotProvider(() => ({
      activePanel: "outline",
      editorVisible: true,
      agentVisible: true,
      activeModal: null,
    }));

    const snap = collectUiSnapshot();
    expect(snap.activePanel).toBe("outline");
    expect(snap.activeDocPath).toBe("docs/report.docx");
    expect(snap.viewPrefs.showRuler).toBe(true);
    expect(snap.viewPrefs.zoom).toBe(125);
    expect(snap.tabs).toHaveLength(1);

    // EMB-1-1（P0-3 / P1-7）：V2 补齐格式、脏态、待裁决计数与真实视图模式。
    expect(snap.tabs[0].format).toBe("docx");
    expect(snap.tabs[0].isDirty).toBe(false);
    expect(snap.tabs[0].pendingDiffCount).toBe(0);
    expect(snap.viewPrefs.viewMode).toBe("wysiwyg");
    expect(snap.editorViewMode).toBe("wysiwyg");
    expect(snap.activeEditorContext.totalDirtyTabs).toBe(0);
    expect(snap.activeEditorContext.docx?.contentFormat).toBe("text");
    expect(snap.activeEditorContext.docx?.isHeadless).toBe(false);

    edStore.setTabState("docs/report.docx", "dirty");
    deStore.addDiff({
      diffId: "d-sense-1",
      blockId: "b-1",
      relPath: "docs/report.docx",
      state: "pending",
    } as unknown as Parameters<typeof deStore.addDiff>[0]);
    const snap2 = collectUiSnapshot();
    expect(snap2.tabs[0].isDirty).toBe(true);
    expect(snap2.tabs[0].pendingDiffCount).toBe(1);
    expect(snap2.activeEditorContext.totalDirtyTabs).toBe(1);
    expect(snap2.activeEditorContext.totalPendingDiffs).toBe(1);
    expect(snap2.activeEditorContext.pendingDiffPaths).toEqual(["docs/report.docx"]);
  });

  it("runLayoutAudit 检出表格横向溢出、断链图片与 PPTX 越界/重叠", () => {
    const doc = document;
    const root = doc.createElement("div");
    const page = doc.createElement("div");
    page.className = "doc-page";
    page.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    const table = doc.createElement("table");
    table.setAttribute("data-block-id", "tbl-1");
    Object.defineProperty(table, "clientWidth", { value: 300 });
    Object.defineProperty(table, "scrollWidth", { value: 360 });
    page.appendChild(table);

    const img = doc.createElement("img");
    img.setAttribute("id", "img-broken");
    img.setAttribute("src", "missing.png");
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 0 });
    page.appendChild(img);

    const objA = doc.createElement("div");
    objA.setAttribute("data-object-id", "shape-a");
    objA.getBoundingClientRect = () =>
      ({ left: 10, top: 10, right: 120, bottom: 100, width: 110, height: 90, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
    const objB = doc.createElement("div");
    objB.setAttribute("data-object-id", "shape-b");
    objB.getBoundingClientRect = () =>
      ({ left: 80, top: 50, right: 440, bottom: 140, width: 360, height: 90, x: 80, y: 50, toJSON: () => ({}) }) as DOMRect;
    page.appendChild(objA);
    page.appendChild(objB);
    root.appendChild(page);

    const report = runLayoutAudit({ relPath: "deck.pptx", root });
    expect(report.pageCount).toBe(1);
    expect(report.format).toBe("pptx");
    const kinds = report.issues.map((i) => i.kind);
    expect(kinds).toContain("horizontal_overflow");
    expect(kinds).toContain("broken_image");
    expect(kinds).toContain("pptx_out_of_bounds");
    expect(kinds).toContain("pptx_overlap");

    // 多页场景：验证 vertical_clip 与页尾标题孤行 orphan_line 检出
    const page2 = doc.createElement("div");
    page2.className = "doc-page";
    const clipped = doc.createElement("div");
    clipped.setAttribute("data-block-id", "blk-clip");
    clipped.style.overflowY = "hidden";
    Object.defineProperty(clipped, "clientHeight", { value: 40 });
    Object.defineProperty(clipped, "scrollHeight", { value: 90 });
    page.appendChild(clipped);
    const orphanHeading = doc.createElement("h2");
    orphanHeading.setAttribute("data-block-id", "h-orphan");
    orphanHeading.textContent = "孤立标题";
    page.appendChild(orphanHeading);
    const p2Body = doc.createElement("p");
    p2Body.textContent = "第二页正文";
    page2.appendChild(p2Body);
    root.appendChild(page2);

    const multiReport = runLayoutAudit({ relPath: "report.docx", root });
    expect(multiReport.pageCount).toBe(2);
    const multiKinds = multiReport.issues.map((i) => i.kind);
    expect(multiKinds).toContain("vertical_clip");
    expect(multiKinds).toContain("orphan_line");

    // SYS-VISUAL-PROBE-PPTX-HTML-01：PPTX data-pptx-stage + data-slide-index + data-pptx-object 精确归位
    const pptxRoot = doc.createElement("div");
    const slideStage = doc.createElement("div");
    slideStage.setAttribute("data-pptx-stage", "true");
    slideStage.setAttribute("data-slide-index", "2");
    slideStage.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const oobShape = doc.createElement("div");
    oobShape.setAttribute("data-pptx-object", "shape-42");
    oobShape.getBoundingClientRect = () =>
      ({ left: 500, top: 10, right: 700, bottom: 120, width: 200, height: 110, x: 500, y: 10, toJSON: () => ({}) }) as DOMRect;
    slideStage.appendChild(oobShape);
    pptxRoot.appendChild(slideStage);
    const pptxStageReport = runLayoutAudit({ relPath: "pitch.pptx", root: pptxRoot });
    expect(pptxStageReport.paginationSource).toBe("dom_page_nodes");
    expect(pptxStageReport.issues).toContainEqual(
      expect.objectContaining({
        kind: "pptx_out_of_bounds",
        elementId: "shape-42",
      }),
    );

    // SYS-VISUAL-PROBE-PPTX-HTML-01：HTML HtmlProbeReportV2 穿透映射为 LayoutAuditReportV1
    const htmlAudit = buildLayoutAuditReportFromHtmlProbe(
      "report.html",
      {
        ok: false,
        mode: "runtime",
        timestamp: 1,
        errors: [],
        overflowSids: [7],
        assertions: [],
        viewportWidth: 840,
        scrollHeight: 1200,
        elementCount: 18,
        runtimeErrors: [{ kind: "error", message: "boom", line: 12 }],
        brokenAssets: [{ tag: "img", url: "bad.png", sid: 9, reason: "broken_image" }],
        overflowNodes: [{ sid: 7, tag: "table", right: 920, viewportWidth: 840 }],
        overlapPairs: [{ aSid: 3, bSid: 4, overlapRatio: 0.42 }],
        emptyStateDetected: false,
        viewport: { width: 840, height: 600 },
        previewEpoch: 2,
      },
      true,
    );
    expect(htmlAudit.format).toBe("html");
    expect(htmlAudit.degradedReasons).toContain("html_probe_cached_same_fingerprint");
    expect(htmlAudit.issues.map((i) => i.kind)).toEqual(
      expect.arrayContaining(["horizontal_overflow", "broken_image", "html_overlap", "html_runtime_error"]),
    );

    // EMB-1-1（P0-1）：XLSX 与 PRV 外壳不得再返回「无降级标记的空绿报告」。
    const xlsxHost = document.createElement("div");
    xlsxHost.className = "ed-canvas";
    document.body.appendChild(xlsxHost);
    const xlsxAudit = runLayoutAudit({ relPath: "sheets/q3.xlsx", root: xlsxHost });
    expect(xlsxAudit.format).toBe("xlsx");
    expect(xlsxAudit.scannedBlockCount).toBe(0);
    expect(xlsxAudit.issues).toEqual([]);
    expect(xlsxAudit.degradedReasons).toContain("FORMAT_CANVAS_REQUIRES_XLSX_LINT");

    const prvShell = document.createElement("div");
    prvShell.className = "prv-panel";
    const shellChild = document.createElement("div");
    prvShell.appendChild(shellChild);
    document.body.appendChild(prvShell);
    const pdfAudit = runLayoutAudit({ relPath: "docs/annual.pdf", root: prvShell });
    expect(pdfAudit.issues).toEqual([]);
    expect(pdfAudit.degradedReasons).toContain("PREVIEW_SHELL_ONLY:pdf");

    // 回归守卫：DOCX 在 .prv-panel 内仍是可审计内容，不得被外壳降级短路。
    const docxInShell = document.createElement("div");
    docxInShell.className = "prv-panel";
    const docxBody = document.createElement("div");
    docxBody.className = "ProseMirror";
    const docxPara = document.createElement("p");
    docxPara.textContent = "正文";
    docxBody.appendChild(docxPara);
    docxInShell.appendChild(docxBody);
    document.body.appendChild(docxInShell);
    const docxAudit = runLayoutAudit({ relPath: "docs/report.docx", root: docxInShell });
    expect(docxAudit.degradedReasons).not.toContain("PREVIEW_SHELL_ONLY:docx");

    xlsxHost.remove();
    prvShell.remove();
    docxInShell.remove();
  });

  it("executeUiBridgeRequest 放行 L1/L2 并对未开放操作返回统一错误形状，startUiAgentBridge 并发幂等", async () => {
    listenMock.mockResolvedValue(vi.fn());
    await Promise.all([startUiAgentBridge(), startUiAgentBridge()]);
    expect(listenMock).toHaveBeenCalledWith("ag:ui_tool_cancel", expect.any(Function));
    expect(listenMock).toHaveBeenCalledWith("ag:ui_tool_request", expect.any(Function));

    const snapResp = await executeUiBridgeRequest({
      callId: "c-snap",
      turnId: "t-1",
      op: "get_snapshot",
      args: {},
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(snapResp.ok).toBe(true);

    const forbidden = await executeUiBridgeRequest({
      callId: "c-bad",
      turnId: "t-1",
      op: "exec_command",
      args: { commandId: "ws.deleteFile" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(forbidden.ok).toBe(false);
    expect(forbidden.error?.code).toBe("UI_COMMAND_FORBIDDEN");

    // 跨文档布局体检防护：当前激活为 docs/active.docx 时，请求体检未打开的 docs/exported.docx 必须诚实报错
    edStore.loadDoc("docs/active.docx", "当前文档", 1);
    tabsStore.openDoc("docs/active.docx");
    const mismatchAudit = await executeUiBridgeRequest({
      callId: "c-audit-mismatch",
      turnId: "t-1",
      op: "audit_layout",
      args: { relPath: "docs/exported.docx" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(mismatchAudit.ok).toBe(false);
    expect(mismatchAudit.error?.code).toBe("UI_AUDIT_TARGET_NOT_ACTIVE");
    expect(mismatchAudit.error?.message).toContain("docs/exported.docx");
    expect(mismatchAudit.error?.message).toContain("docs/active.docx");

    // 目标与当前激活文档一致时放行
    const matchAudit = await executeUiBridgeRequest({
      callId: "c-audit-match",
      turnId: "t-1",
      op: "audit_layout",
      args: { relPath: "docs/active.docx" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(matchAudit.ok).toBe(true);
    expect((matchAudit.payload as { targetPath?: string }).targetPath).toBe("docs/active.docx");
  });

  it("UiCommandRegistry 执行标尺/缩放/脏态标签保护，遵守用户交互锁与 Spotlight 导览（PI-AVW-05/06）", async () => {
    edStore.loadDoc("docs/guide.docx", "内容", 1);
    tabsStore.openDoc("docs/guide.docx");

    const rulerRes = await executeUiCommand("ui.view.setRuler", { enabled: true });
    expect(rulerRes.ok).toBe(true);
    expect(edViewPrefsStore.getPrefs("docs/guide.docx").showRuler).toBe(true);
    expect(getUiFeedbackSnapshot().toast?.message).toContain("标尺");

    // 缩放同时兼容倍率小数（0.8）与百分比（120），均归一化为倍率小数存入 edViewPrefsStore
    const zoomRatioRes = await executeUiCommand("ui.view.setZoom", { zoom: 0.8 });
    expect(zoomRatioRes.ok).toBe(true);
    expect(edViewPrefsStore.getPrefs("docs/guide.docx").zoom).toBe(0.8);
    expect(getUiFeedbackSnapshot().toast?.message).toContain("80%");

    const zoomPctRes = await executeUiCommand("ui.view.setZoom", { zoom: 120 });
    expect(zoomPctRes.ok).toBe(true);
    expect(edViewPrefsStore.getPrefs("docs/guide.docx").zoom).toBe(1.2);
    expect(getUiFeedbackSnapshot().toast?.message).toContain("120%");

    // ui.model.select 不存在模型诚实报错，存在模型正常切换
    const missingModel = await executeUiCommand("ui.model.select", { provider: "nonexistent", model: "ghost-1" });
    expect(missingModel.ok).toBe(false);
    expect(missingModel.error?.code).toBe("UI_MODEL_NOT_FOUND");

    // 脏态标签禁止被 ui.tabs.closeClean 自动关闭
    edStore.setTabState("docs/guide.docx", "dirty");
    const dirtyClose = await executeUiCommand("ui.tabs.closeClean", { path: "docs/guide.docx" });
    expect(dirtyClose.ok).toBe(false);
    expect(dirtyClose.error?.code).toBe("UI_TAB_DIRTY_PROTECTED");

    // 用户正在输入/拖拽时，UiAgentBridge 避让不抢焦点
    markUserInteraction(Date.now(), true);
    const deferred = await executeUiBridgeRequest({
      callId: "c-locked",
      turnId: "t-1",
      op: "exec_command",
      args: { commandId: "ui.view.setZoom", params: { zoom: 110 } },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(deferred.ok).toBe(false);
    expect(deferred.deferredByUserLock).toBe(true);
    expect(deferred.error?.code).toBe("UI_DEFERRED_BY_USER_LOCK");

    // EMB-1-1（P0-2）：防锁死三兜底 + IME 组合期 + 外部宿主心跳，全部并入本用例。
    startUserInteractionLock();
    markUserInteraction(Date.now(), true);
    expect(isUserInteracting()).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(isUserInteracting()).toBe(false); // 拖拽出窗/Cmd+Tab 后必须立即解锁

    markUserInteraction(Date.now(), true);
    const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(isUserInteracting()).toBe(false); // 文档隐藏必须解锁
    visibilitySpy.mockRestore();

    markUserInteraction(Date.now() - 16_000, true);
    expect(isUserInteracting()).toBe(false); // 丢失 pointerup 时按最大持有时间兜底复位
    expect(isUserInteracting()).toBe(false);

    window.dispatchEvent(new Event("compositionstart"));
    expect(isUserInteracting()).toBe(true); // 中文 IME 组合期持续锁定
    window.dispatchEvent(new Event("compositionend"));
    expect(isUserInteracting()).toBe(true); // 组合结束进入 600ms 宽限
    expect(isUserInteracting(Date.now() + 700)).toBe(false);

    touchExternalUserInteraction("html_iframe");
    expect(isUserInteracting()).toBe(true); // iframe 内事件不冒泡，靠心跳补盲区
    expect(isUserInteracting(Date.now() + 700)).toBe(false);

    stopUserInteractionLock();
    resetUserInteractionLockForTest();

    // Spotlight 导览与受控弹窗白名单：目标锚点存在才成功高亮，不存在时诚实报错
    const exportBtn = document.createElement("button");
    exportBtn.setAttribute("data-ui-target", "toolbar-export");
    document.body.appendChild(exportBtn);

    let openedModal = "";
    registerUiCommandHandler("ui.modal.open", (params) => {
      openedModal = String(params.modal ?? "");
      return { opened: true };
    });
    const hl = await executeUiBridgeRequest({
      callId: "c-hl",
      turnId: "t-1",
      op: "highlight_target",
      args: { targetId: "toolbar-export", label: "点这里导出 PDF", openModal: "model_config" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(hl.ok).toBe(true);
    expect(openedModal).toBe("model_config");
    expect(getUiFeedbackSnapshot().spotlight?.targetId).toBe("toolbar-export");
    exportBtn.remove();

    // EMB-2-1（P2-4）：面板切换后同一回合紧随的 ui.fileTree.* 命令需短暂等待挂载，
    // 不得因 React 尚未完成渲染就立刻判 UI_COMMAND_HANDLER_NOT_MOUNTED。
    const expandCall = executeUiCommand("ui.fileTree.expandFolder", { path: "docs" });
    await new Promise((resolve) => setTimeout(resolve, 60));
    registerUiCommandHandler("ui.fileTree.expandFolder", () => ({ expanded: "docs" }));
    const expandRes = await expandCall;
    expect(expandRes.ok).toBe(true);
    expect(expandRes.result?.expanded).toBe("docs");
    registerUiCommandHandler("ui.fileTree.expandFolder", null);

    const missingTarget = await executeUiBridgeRequest({
      callId: "c-missing-hl",
      turnId: "t-1",
      op: "highlight_target",
      args: { targetId: "non-existent-anchor", label: "不存在的锚点" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(missingTarget.ok).toBe(false);
    expect(missingTarget.error?.code).toBe("UI_TARGET_NOT_FOUND");

    const badModal = await executeUiBridgeRequest({
      callId: "c-bad-modal",
      turnId: "t-1",
      op: "highlight_target",
      args: { openModal: "delete_workspace_confirm" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(badModal.ok).toBe(false);
    expect(badModal.error?.code).toBe("UI_MODAL_FORBIDDEN");
  });

  it("captureVisualTarget 直接导出目标区域内 <canvas> 为 PNG 且不触发系统录屏", async () => {
    const doc = document;
    const root = doc.createElement("div");
    const slide = doc.createElement("div");
    slide.className = "pptx-slide-canvas";
    slide.getBoundingClientRect = () =>
      ({ left: 10, top: 20, right: 650, bottom: 380, width: 640, height: 360, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
    const canvas = doc.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    canvas.toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
    slide.appendChild(canvas);
    root.appendChild(slide);

    const captured = await captureVisualTarget({ targetKind: "slide", pageIndex: 1, root });
    expect(captured.mime).toBe("image/png");
    expect(captured.targetKind).toBe("slide");
    expect(captured.widthPx).toBe(640);
    expect(captured.heightPx).toBe(360);
    expect(captured.dataBase64).toBe("iVBORw0KGgo=");
    expect(captured.byteLen).toBeGreaterThan(0);

    // 精确按 blockId 捕获单图/地图视觉块时直出 <img> 像素（绕过 SVG foreignObject 避免白框）
    const mapBlock = doc.createElement("p");
    mapBlock.setAttribute("data-block-id", "b_x_map_1");
    mapBlock.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const mapImg = doc.createElement("img");
    mapImg.setAttribute("src", "data:image/png;base64,iVBORw0KGgo=");
    Object.defineProperty(mapImg, "naturalWidth", { value: 500 });
    Object.defineProperty(mapImg, "naturalHeight", { value: 300 });
    mapBlock.appendChild(mapImg);
    root.appendChild(mapBlock);

    const blockCap = await captureVisualTarget({ targetKind: "block", blockId: "b_x_map_1", root });
    expect(blockCap.targetKind).toBe("block");
    expect(blockCap.mime).toBe("image/png");
    expect(blockCap.widthPx).toBe(500);
    expect(blockCap.heightPx).toBe(300);
    expect(blockCap.dataBase64).toBe("iVBORw0KGgo=");

    // capture_visual 跨文档防护：未激活文档拒绝截图
    edStore.loadDoc("docs/active.docx", "正文", 1);
    tabsStore.openDoc("docs/active.docx");
    const mismatchCap = await executeUiBridgeRequest({
      callId: "c-cap-mismatch",
      turnId: "t-1",
      op: "capture_visual",
      args: { targetKind: "block", blockId: "b_x_map_1", relPath: "docs/other.docx" },
      timeoutMs: 5000,
      issuedAt: 1,
    });
    expect(mismatchCap.ok).toBe(false);
    expect(mismatchCap.error?.code).toBe("UI_CAPTURE_TARGET_NOT_ACTIVE");

    // 预览缓存支持直接 callId 与投影 turnId-callId 命中，供聊天流 ToolCallCard 展示
    cacheVisualCapturePreview("call-vis-1", blockCap);
    expect(getVisualCapturePreview("call-vis-1")?.dataUri).toContain("data:image/png;base64,");
    expect(getVisualCapturePreview("turn-99-call-vis-1")?.widthPx).toBe(500);

    // 跨源 asset:// 地图块在 canvas 不可用/污染时经 fetch 兜底直出真实 PNG 像素（不再退回白框）
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
      status: 200,
      headers: { "content-type": "image/png" },
    })) as unknown as typeof fetch;
    try {
      const assetBlock = doc.createElement("p");
      assetBlock.setAttribute("data-block-id", "b_x_asset_map");
      assetBlock.getBoundingClientRect = () =>
        ({ left: 0, top: 0, right: 361, bottom: 174, width: 361, height: 174, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      const assetImg = doc.createElement("img");
      assetImg.setAttribute("src", "asset://localhost/cache/media/world_map.png");
      Object.defineProperty(assetImg, "naturalWidth", { value: 361 });
      Object.defineProperty(assetImg, "naturalHeight", { value: 174 });
      assetBlock.appendChild(assetImg);
      root.appendChild(assetBlock);

      const assetCap = await captureVisualTarget({ targetKind: "block", blockId: "b_x_asset_map", root });
      expect(assetCap.mime).toBe("image/png");
      expect(assetCap.widthPx).toBe(361);
      expect(assetCap.heightPx).toBe(174);
      expect(assetCap.dataBase64).toBe("iVBORw0KGgo=");
    } finally {
      globalThis.fetch = origFetch;
    }

    // 方案 A：autoOpen=true 自动切到非当前已打开标签并截图，restoreTab=true 截完自动切回原标签
    edStore.loadDoc("docs/bg.docx", "后台文档", 1);
    tabsStore.openDoc("docs/bg.docx");
    tabsStore.openDoc("docs/active.docx");
    const activeTabBefore = tabsStore.getSnapshot().activeTabId;
    const bgCanvasHost = doc.createElement("div");
    bgCanvasHost.className = "ed-canvas";
    const bgCanvas = doc.createElement("canvas");
    bgCanvas.width = 400;
    bgCanvas.height = 240;
    bgCanvas.toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
    bgCanvasHost.appendChild(bgCanvas);
    doc.body.appendChild(bgCanvasHost);
    try {
      const autoCap = await executeUiBridgeRequest({
        callId: "c-cap-auto-open",
        turnId: "t-1",
        op: "capture_visual",
        args: { targetKind: "page", relPath: "docs/bg.docx", autoOpen: true, restoreTab: true },
        timeoutMs: 5000,
        issuedAt: 1,
      });
      expect(autoCap.ok).toBe(true);
      expect((autoCap.payload as { autoOpened?: boolean }).autoOpened).toBe(true);
      expect((autoCap.payload as { restoredPreviousTab?: boolean }).restoredPreviousTab).toBe(true);
      expect(tabsStore.getSnapshot().activeTabId).toBe(activeTabBefore);
    } finally {
      bgCanvasHost.remove();
    }
  });

  // covers: BR-SYS-VERIFY-003
  it("UiCommandRegistry 采集挂载动作与 DOM 锚点并经 sys_sync_ui_action_availability 同步后端", async () => {
    const anchor = document.createElement("button");
    anchor.setAttribute("data-ui-target", "nav-timeline-btn");
    document.body.appendChild(anchor);

    registerUiCommandHandler("ui.panel.switch", () => ({ switched: true }));
    const payload = await syncUiActionAvailabilityNow();

    expect(ALLOWED_UI_VIEW_COMMANDS).toHaveLength(18);
    expect(payload.mountedActionIds).toContain("ui.panel.switch");
    expect(payload.mountedActionIds).toContain("ui.view.setRuler");
    expect(payload.mountedActionIds).toContain("ui.model.select");
    expect(payload.mountedActionIds).toContain("ui.guide.spotlight");
    expect(payload.mountedAnchors).toContain("nav-timeline-btn");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("sys_sync_ui_action_availability", {
      sync: payload,
    });

    // 卸载自定义处理器后不再出现在 mountedActionIds 中
    registerUiCommandHandler("ui.panel.switch", null);
    const afterUnregister = collectUiActionAvailability();
    expect(afterUnregister.mountedActionIds).not.toContain("ui.panel.switch");
    expect(afterUnregister.revision).toBeGreaterThan(payload.revision);
    anchor.remove();
  });
});

// covers: BR-SYS-DATA-012
describe("文件格式能力单一真源（BR-SYS-DATA-012）", () => {
  // covers: BR-SYS-DATA-012
  it("格式表自身不变量：扩展名唯一、可编辑必有宿主、不支持必有提示、导出目标均已登记", () => {
    const seen = new Set<string>();
    for (const spec of FORMAT_SPECS) {
      expect(seen.has(spec.ext), `重复扩展名 ${spec.ext}`).toBe(false);
      seen.add(spec.ext);
      expect(spec.ext).toBe(spec.ext.toLowerCase());
      expect(spec.ext.startsWith(".")).toBe(false);
      if (spec.open === "edit") expect(spec.host, `${spec.ext} 可编辑必须有宿主`).toBeTruthy();
      if (spec.open === "unsupported") {
        expect(spec.unsupportedHint, `${spec.ext} 不支持必须有提示`).toBeTruthy();
      }
      expect(spec.exportTargets).not.toContain(spec.ext);
      for (const target of spec.exportTargets) {
        expect(
          FORMAT_SPECS.some((candidate) => candidate.ext === target),
          `${spec.ext} 的导出目标 ${target} 未在格式表登记`,
        ).toBe(true);
      }
    }
  });

  // covers: BR-SYS-DATA-012
  it("默认打开表面与既有行为逐项一致（防漂移）", () => {
    for (const path of [
      "notes/a.md",
      "notes/a.markdown",
      "notes/a.txt",
      "page/index.html",
      "page/index.htm",
    ]) {
      expect(resolveOpenMode(path), path).toBe("edit");
    }
    for (const path of [
      "docs/a.docx",
      "slides/a.pptx",
      "slides/macro.pptm",
      "slides/show.ppsx",
      "slides/tpl.potx",
      "book/a.xlsx",
      "legacy/a.xls",
      "book/macro.xlsm",
      "book/binary.xlsb",
      "table/a.csv",
      "table/a.tsv",
      "docs/a.pdf",
      "img/a.png",
      "img/a.svg",
      "media/a.mp4",
      "media/a.mp3",
    ]) {
      expect(resolveOpenMode(path), path).toBe("preview");
    }
    for (const path of ["legacy/a.doc", "legacy/a.ppt"]) {
      expect(resolveOpenMode(path), path).toBe("unsupported");
    }
    // 未知扩展名沿用历史行为：进编辑器按纯文本打开（plain_text 宿主后续统一收口）。
    expect(resolveOpenMode("notes/unknown.yaml")).toBe("edit");
  });

  // covers: BR-SYS-DATA-012
  it("草稿后缀与清单登记覆盖只读默认", () => {
    expect(resolveOpenMode("docs/a.draft.docx")).toBe("edit");
    expect(resolveOpenMode("slides/a.draft.pptx")).toBe("edit");
    expect(resolveOpenMode("book/a.draft.xlsx")).toBe("edit");
    expect(resolveOpenMode("docs/a.docx", { registeredEditable: true })).toBe("edit");
    expect(resolveOpenMode("slides/a.pptx", { registeredEditable: true })).toBe("edit");
    expect(resolveOpenMode("book/a.xlsx", { registeredEditable: true })).toBe("edit");
    // 未登记的原生 office 仍是只读预览；清单登记只对 editableByRegistration 的格式生效。
    expect(resolveOpenMode("docs/a.docx", { registeredEditable: false })).toBe("preview");
    expect(resolveOpenMode("slides/a.pptx", { registeredEditable: false })).toBe("preview");
    expect(resolveOpenMode("slides/macro.pptm", { registeredEditable: true })).toBe("preview");
  });

  // covers: BR-SYS-DATA-012
  it("预览分流与可编辑计数共用同一张表", () => {
    expect(resolvePreviewKind("table/a.csv")).toBe("table");
    expect(resolvePreviewKind("docs/a.docx")).toBe("docx");
    expect(resolvePreviewKind("slides/a.pptx")).toBe("pptx");
    expect(resolvePreviewKind("docs/a.pdf")).toBe("pdf");
    expect(resolvePreviewKind("img/a.webp")).toBe("image");
    expect(resolvePreviewKind("media/a.m4v")).toBe("video");
    expect(resolvePreviewKind("media/a.flac")).toBe("audio");
    expect(resolvePreviewKind("legacy/a.doc")).toBeNull();
    // 批次 2：ods 走 calamine 表格预览；tif/tiff 走 utif2 转码；heic 走 WKWebView 原生解码。
    expect(resolvePreviewKind("book/a.ods")).toBe("table");
    expect(resolvePreviewKind("scan/a.tif")).toBe("tiff");
    expect(resolvePreviewKind("scan/A.TIFF")).toBe("tiff");
    expect(resolvePreviewKind("photo/a.heic")).toBe("image");
    expect(resolvePreviewKind("book/a.xlsx")).toBe("table");
    expect(isPreviewOnlyFormat("book/a.ods")).toBe(true);
    expect(isPreviewOnlyFormat("scan/a.tif")).toBe(true);
    expect(isPreviewOnlyFormat("photo/a.heic")).toBe(true);
    expect(resolveOpenMode("book/a.ods")).toBe("preview");
    // EPUB 是可导出目标，不作为内置阅读格式；导出目标都必须已在格式表登记。
    expect(getFormatSpec("book/a.epub")?.open).toBe("unsupported");
    for (const source of ["notes/a.md", "notes/a.txt", "docs/a.docx"]) {
      expect(getFormatSpec(source)?.exportTargets).toContain("epub");
    }

    expect(isPreviewOnlyFormat("table/a.csv")).toBe(true);
    expect(isPreviewOnlyFormat("docs/a.pdf")).toBe(true);
    // 有可编辑宿主（或可派生草稿）的格式不属于「仅预览」，由 resolveOpenMode 决定是否登记可编辑。
    expect(isPreviewOnlyFormat("docs/a.docx")).toBe(false);
    expect(isPreviewOnlyFormat("slides/a.pptx")).toBe(false);
    expect(isPreviewOnlyFormat("book/a.xlsx")).toBe(false);

    expect(opensInEditor("notes/a.md")).toBe(true);
    expect(opensInEditor("page/a.htm")).toBe(true);
    expect(opensInEditor("table/a.csv")).toBe(false);
    // 批次 1：代码/配置文本已登记 plain_text 宿主，属于可直接编辑；真正未知的扩展名仍不计入。
    expect(opensInEditor("config/app.yaml")).toBe(true);
    expect(opensInEditor("notes/unknown.xyz")).toBe(false);
  });
});

// covers: BR-SYS-DATA-009, BR-AG-DATA-017
describe("OffscreenRendererApp 无窗口自渲染与自审计（AE-FOLLOWUP-03）", () => {
  afterEach(() => {
    edStore.reset();
    tabsStore.reset();
  });

  it("离屏只读渲染 Markdown 并执行 L2 布局体检后自动清空 DOM", async () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    try {
      const resp = await executeOffscreenRenderRequest(
        {
          callId: "off-audit-md-1",
          turnId: "turn-off-1",
          op: "audit_layout",
          args: {
            relPath: "notes/plan.md",
            diskTextContent: "# 标题\n\n这是一段用于离屏自审计的段落。",
          },
          timeoutMs: 6000,
        },
        mount,
        { waitReady: async () => undefined },
      );
      expect(resp.ok).toBe(true);
      const payload = resp.payload as {
        targetPath: string;
        format: string;
        renderMode: string;
        renderSource: string;
      };
      expect(payload.targetPath).toBe("notes/plan.md");
      expect(payload.format).toBe("markdown");
      expect(payload.renderMode).toBe("offscreen");
      expect(payload.renderSource).toBe("disk_text");
      // 渲染完成后必须立即释放临时 DOM，零内存残留
      expect(mount.innerHTML).toBe("");
    } finally {
      mount.remove();
    }
  });

  it("离屏渲染 HTML 自动剥离脚本并保持只读隔离", async () => {
    expect(stripScriptsFromHtml('<p onclick="evil()">Hi</p><script>alert(1)</script>')).not.toContain(
      "<script",
    );
    expect(stripScriptsFromHtml('<p onclick="evil()">Hi</p>')).not.toContain("onclick=");

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    try {
      const resp = await executeOffscreenRenderRequest(
        {
          callId: "off-audit-html-1",
          turnId: "turn-off-2",
          op: "audit_layout",
          args: {
            relPath: "pages/report.html",
            diskTextContent:
              '<html><body><h1>报告</h1><script>window.__xss = 1;</script><p>正文</p></body></html>',
          },
          timeoutMs: 6000,
        },
        mount,
        { waitReady: async () => undefined },
      );
      expect(resp.ok).toBe(true);
      const payload = resp.payload as { format: string; renderMode: string };
      expect(payload.format).toBe("html");
      expect(payload.renderMode).toBe("offscreen");
      expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
      expect(mount.innerHTML).toBe("");
    } finally {
      mount.remove();
    }
  });

  it("离屏 L3 捕获优先消费主窗口内存 LogicalState（pm_json）快照并透传 blockId", async () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    let capturedHasBlock = false;
    try {
      const pmDoc = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { blockId: "b_off_1" },
            content: [{ type: "text", text: "未保存的新增段落内容" }],
          },
        ],
      };
      const resp = await executeOffscreenRenderRequest(
        {
          callId: "off-cap-1",
          turnId: "turn-off-3",
          op: "capture_visual",
          args: {
            relPath: "docs/report.draft.docx",
            targetKind: "block",
            blockId: "b_off_1",
            inMemorySnapshot: {
              hasInMemoryContent: true,
              editFormat: "html",
              contentFormat: "pm_json",
              content: JSON.stringify(pmDoc),
              docRevision: 7,
            },
          },
          timeoutMs: 6000,
        },
        mount,
        {
          waitReady: async () => undefined,
          captureVisual: async ({ root, blockId }) => {
            capturedHasBlock = Boolean(
              root && blockId && root.querySelector(`[data-block-id="${blockId}"]`),
            );
            return {
              mime: "image/png",
              widthPx: 320,
              heightPx: 120,
              byteLen: 16,
              cropRect: { x: 0, y: 0, width: 320, height: 120 },
              targetKind: "block",
              dataBase64: "iVBORw0KGgo=",
            };
          },
        },
      );
      expect(resp.ok).toBe(true);
      expect(capturedHasBlock).toBe(true);
      const payload = resp.payload as { renderMode: string; renderSource: string; widthPx: number };
      expect(payload.renderMode).toBe("offscreen");
      expect(payload.renderSource).toBe("in_memory_snapshot");
      expect(payload.widthPx).toBe(320);
      expect(mount.innerHTML).toBe("");
    } finally {
      mount.remove();
    }
  });

  it("UiAgentBridge.export_headless_render_snapshot 只读导出内存会话快照", async () => {
    edStore.loadDoc("notes/bg.md", "# 后台修改草稿", "base-1", null, "markdown", "text", {
      activate: false,
    });
    const hit = await executeUiBridgeRequest({
      callId: "snap-1",
      turnId: "turn-snap-1",
      op: "export_headless_render_snapshot",
      args: { relPath: "notes/bg.md" },
      timeoutMs: 1500,
      issuedAt: Date.now(),
    });
    expect(hit.ok).toBe(true);
    expect(hit.payload).toMatchObject({
      hasInMemoryContent: true,
      editFormat: "markdown",
      contentFormat: "text",
      content: "# 后台修改草稿",
    });

    const miss = await executeUiBridgeRequest({
      callId: "snap-2",
      turnId: "turn-snap-1",
      op: "export_headless_render_snapshot",
      args: { relPath: "notes/unopened.md" },
      timeoutMs: 1500,
      issuedAt: Date.now(),
    });
    expect(miss.ok).toBe(true);
    expect(miss.payload).toEqual({ hasInMemoryContent: false });
  });
});

// covers: BR-SYS-DATA-009, BR-SYS-VERIFY-002, BR-AG-DATA-017
describe("契约二：具身 L2 客观事实采集与 L3 单页裁剪闭环（F2/F3）", () => {
  it("F2: 正确识别 coverPage + pageBreakBefore 多页分页，检出空封面、紧凑行高与默认宋体回退，并穿透行内 span 主色", () => {
    const root = document.createElement("div");
    root.className = "ProseMirror";
    root.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 1773, width: 619, height: 1773 } as DOMRect);

    // 第 1 页：空标题封面
    const cover = document.createElement("div");
    cover.className = "ed-cover-page";
    cover.setAttribute("data-block-id", "b_x_5C4FE02C");
    cover.innerHTML = `<h1 class="ed-cover-title">   </h1><p>副标题</p>`;
    cover.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 820, width: 619, height: 820 } as DOMRect);
    root.appendChild(cover);

    // 第 2 页：带 pageBreakBefore 的主标题（行内 span 设置主色 #0F4761）
    const h1 = document.createElement("h1");
    h1.setAttribute("data-block-id", "block_dc9c696a");
    h1.setAttribute("data-page-break", "before");
    h1.style.color = "rgb(31, 35, 40)";
    h1.style.fontFamily = '"宋体", "Songti SC", STSong, SimSun, serif';
    h1.style.fontSize = "20px";
    h1.style.lineHeight = "28px";
    const span = document.createElement("span");
    span.style.color = "rgb(15, 71, 97)";
    span.style.fontFamily = '"宋体", "Songti SC", STSong, SimSun, serif';
    span.style.fontSize = "20px";
    span.textContent = "一、核心结论";
    h1.appendChild(span);
    h1.getBoundingClientRect = () =>
      ({ left: 0, top: 900, right: 619, bottom: 940, width: 619, height: 40 } as DOMRect);
    root.appendChild(h1);

    // 紧随其后放 10 个普通段落验证不会被前 8 节点截断，再放 Callout 紧凑行高（1.08x）
    for (let i = 0; i < 10; i += 1) {
      const p = document.createElement("p");
      p.setAttribute("data-block-id", `b_para_${i}`);
      p.style.fontSize = "14px";
      p.style.lineHeight = "21px";
      p.textContent = `正文段落 ${i}`;
      root.appendChild(p);
    }

    const callout = document.createElement("p");
    callout.className = "ed-callout";
    callout.setAttribute("data-block-id", "b_callout_tight");
    callout.style.fontSize = "14.67px";
    callout.style.lineHeight = "15.83px";
    callout.style.fontFamily = '"宋体", "Songti SC", STSong, SimSun, serif';
    callout.textContent = "Callout 紧凑行高测试段落";
    callout.getBoundingClientRect = () =>
      ({ left: 0, top: 1200, right: 619, bottom: 1240, width: 619, height: 40 } as DOMRect);
    root.appendChild(callout);

    document.body.appendChild(root);
    try {
      const report = runLayoutAudit({ relPath: "Q3 业务复盘汇报.docx", root });
      // 1. 页数必须为 2（coverPage 第 1 页 + pageBreakBefore 第 2 页）
      expect(report.pageCount).toBe(2);
      expect(report.totalIssues).toBeGreaterThan(0);

      // 2. 检出空封面标题槽位、Callout 紧凑行高（~1.08x）与默认宋体回退
      const kinds = new Set(report.issues.map((i) => i.kind));
      expect(kinds.has("empty_cover_slot")).toBe(true);
      expect(kinds.has("cramped_line_height")).toBe(true);
      expect(kinds.has("font_fallback")).toBe(true);

      const tightIssue = report.issues.find((i) => i.kind === "cramped_line_height");
      expect(tightIssue?.pageIndex).toBe(2);
      expect(tightIssue?.severity).toBe("error");

      // 3. 分层采样包含第 2 页主标题，且穿透行内 <span> 拿到 #0F4761（rgb(15, 71, 97)）
      const headingSample = report.computedStylesSample.find(
        (s) => s.selector === "block_dc9c696a",
      );
      expect(headingSample).toBeDefined();
      expect(headingSample?.color).toBe("rgb(15, 71, 97)");
      expect(headingSample?.blockColor).toBe("rgb(31, 35, 40)");
    } finally {
      root.remove();
    }
  });

  it("F3: 连续流 619x1773 请求 page_index=1 时严格按单页 A4 比例裁剪，不再输出 1:2.86 跨页长图", async () => {
    const paper = document.createElement("div");
    paper.className = "editor-paper";
    const pm = document.createElement("div");
    pm.className = "ProseMirror";
    pm.getBoundingClientRect = () =>
      ({ left: 348, top: 99, right: 967, bottom: 1872, width: 619, height: 1773 } as DOMRect);
    const canvas = document.createElement("canvas");
    canvas.width = 619;
    canvas.height = 875;
    vi.spyOn(canvas, "toDataURL").mockReturnValue("data:image/png;base64,iVBORw0KGgo=");
    pm.appendChild(canvas);
    paper.appendChild(pm);
    document.body.appendChild(paper);

    try {
      const res = await captureVisualTarget({
        targetKind: "page",
        pageIndex: 1,
        relPath: "Q3 业务复盘汇报.docx",
        root: paper,
      });
      expect(res.cropRect.width).toBe(619);
      // 619 * 1.41436 ≈ 875，严格处于 A4 单页比例区间，绝不等于全高 1773
      expect(res.cropRect.height).toBeLessThanOrEqual(900);
      expect(res.cropRect.height).toBeGreaterThanOrEqual(800);

      // EMB-1-2（P0-4/P1-4）：4 MiB 预算阶梯降级，禁止超限直接崩溃。
      const bigPng = `data:image/png;base64,${"A".repeat(6000)}`;
      const smallJpeg = `data:image/jpeg;base64,${"A".repeat(200)}`;
      const ladderCanvas = document.createElement("canvas");
      ladderCanvas.width = 40;
      ladderCanvas.height = 30;
      const toDataUrlSpy = vi
        .spyOn(HTMLCanvasElement.prototype, "toDataURL")
        .mockImplementation((type?: string) =>
          type === "image/jpeg" ? smallJpeg : bigPng,
        );
      try {
        const encoded = encodeCanvasWithinBudget(ladderCanvas, 1024, 1);
        expect(encoded.mime).toBe("image/jpeg");
        expect(encoded.byteLen).toBeLessThanOrEqual(1024);
      } finally {
        toDataUrlSpy.mockRestore();
      }

      // 全阶梯仍超限时必须明确失败，且错误信息带真实字节数。
      const allBigSpy = vi
        .spyOn(HTMLCanvasElement.prototype, "toDataURL")
        .mockImplementation(() => `data:image/png;base64,${"A".repeat(6000)}`);
      const ctxSpy = vi
        .spyOn(HTMLCanvasElement.prototype, "getContext")
        .mockReturnValue({ fillStyle: "", fillRect: () => {}, drawImage: () => {} } as never);
      try {
        expect(() => encodeCanvasWithinBudget(ladderCanvas, 1024, 1)).toThrow(/超出 1024 bytes 上限/);
      } finally {
        ctxSpy.mockRestore();
        allBigSpy.mockRestore();
      }
    } finally {
      paper.remove();
    }
  });
});

// SYS-UPG-01: 统一前端 ipcClient 契约与静态架构守卫测试（BR-SYS-DATA-003 / BR-SYS-OBS-002 / X-SEQ-002 / X-FORBID-003）。
describe("SYS-UPG-01: ipcClient 与前端架构红线守卫", () => {
  const invokeMock = vi.mocked(invoke);

  beforeEach(() => {
    invokeMock.mockReset();
  });

  // covers: BR-SYS-DATA-003, BR-SYS-OBS-002
  it("ipcClient 统一封装 dispatch 信封、规范化四字段错误并广播 reauth_required 钩子", async () => {
    invokeMock.mockResolvedValueOnce({
      correlation_id: "sys-1",
      result: { ok: true, count: 3 },
    });
    const okRes = await callCommand<{ ok: boolean; count: number }>(
      "ws.list_docs",
      { includeHidden: false },
      "sys",
    );
    expect(okRes).toEqual({ ok: true, count: 3 });
    expect(invokeMock).toHaveBeenCalledWith("dispatch", {
      request: expect.objectContaining({
        command: "ws.list_docs",
        params: { includeHidden: false },
        correlation_id: expect.stringMatching(/^sys-\d+-\d+$/),
      }),
    });

    // 空结果按统一错误形状抛出 IPC_EMPTY_RESULT
    invokeMock.mockResolvedValueOnce({ correlation_id: "sys-2" });
    await expect(callCommand("ws.active_workspace", {}, "sys")).rejects.toEqual({
      code: "IPC_EMPTY_RESULT",
      message: "ws.active_workspace 无返回",
      retriable: false,
      reauth_required: false,
    });

    // 后端返回 reauth_required=true 时自动通知全局钩子，且不吞原错
    const seen: Array<{ code: string; cmd: string }> = [];
    const unsubscribe = onIpcReauthRequired((err, cmd) => {
      seen.push({ code: err.code, cmd });
    });
    try {
      invokeMock.mockResolvedValueOnce({
        correlation_id: "sys-3",
        error: {
          code: "AUTH_SESSION_EXPIRED",
          message: "登录已失效",
          retriable: false,
          reauth_required: true,
        },
      });
      let caught: unknown;
      try {
        await callCommand("ws.list_docs", {}, "sys");
      } catch (e) {
        caught = e;
      }
      expect(isIpcError(caught)).toBe(true);
      expect(isReauthRequiredError(caught)).toBe(true);
      expect(formatIpcError(caught)).toBe("[AUTH_SESSION_EXPIRED] 登录已失效");
      expect(seen).toEqual([{ code: "AUTH_SESSION_EXPIRED", cmd: "ws.list_docs" }]);
    } finally {
      unsubscribe();
    }
  });

  // covers: BR-SYS-DATA-003
  it("X-SEQ-002 守卫：UI 组件禁止直调 invoke('dispatch')，且直调 invoke 仅限受控调试白名单", () => {
    const repoRoot = path.resolve(__dirname, "../..");
    const componentsRoot = path.join(repoRoot, "src/components");
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walk(full));
        } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    };

    const allowedDirectComponentInvoke = new Set<string>([
      "src/components/ag/AgentVerificationPanel.tsx",
    ]);
    const dispatchViolations: string[] = [];
    const directViolations: string[] = [];

    for (const absPath of walk(componentsRoot)) {
      const rel = path.relative(repoRoot, absPath).split(path.sep).join("/");
      const content = fs.readFileSync(absPath, "utf8");
      if (/\binvoke\s*(?:<[^>]+>)?\s*\(\s*["']dispatch["']/.test(content)) {
        dispatchViolations.push(rel);
      }
      if (/\binvoke\s*(?:<[^>]+>)?\s*\(/.test(content) && !allowedDirectComponentInvoke.has(rel)) {
        directViolations.push(rel);
      }
    }

    expect(dispatchViolations).toEqual([]);
    expect(directViolations).toEqual([]);
  });

  // covers: BR-SYS-DATA-003
  it("X-FORBID-003 前端类型层棘轮守卫：src/types 禁止新增对业务 store/services/components 的反向依赖", () => {
    const repoRoot = path.resolve(__dirname, "../..");
    const typesRoot = path.join(repoRoot, "src/types");
    // Phase B 冻结历史债务清单（只减不增）：
    const frozenLegacyReverseImports = new Set<string>([
      "src/types/smEvents.ts -> ../store/deStore",
      "src/types/smEvents.ts -> ../store/edStore",
      "src/types/diffProjection.ts -> ../diffCore/types",
    ]);
    const forbiddenPrefix = /^\.\.\/(store|services|components|diffCore|docxEngine|docxUde|htmlUde|pptxEngine|xlsxEngine|sheet)\//;
    const unexpected: string[] = [];

    for (const entry of fs.readdirSync(typesRoot, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(ts|tsx)$/.test(entry.name)) continue;
      const absPath = path.join(typesRoot, entry.name);
      const rel = path.relative(repoRoot, absPath).split(path.sep).join("/");
      const content = fs.readFileSync(absPath, "utf8");
      for (const match of content.matchAll(/from\s+["']([^"']+)["']/g)) {
        const spec = match[1];
        if (!forbiddenPrefix.test(spec)) continue;
        const edge = `${rel} -> ${spec}`;
        if (!frozenLegacyReverseImports.has(edge)) {
          unexpected.push(edge);
        }
      }
    }

    expect(unexpected).toEqual([]);
  });
});

// covers: BR-SYS-DATA-009
// covers: BR-SYS-VERIFY-002
describe("SYS-FIX-W2-01: F3 分页物理边界/zoom 视口归一化与 F2/F4 样式回归守卫", () => {
  it("F3-pageGeometry: 锚定 .rm-page-gap-gutter 物理边界，短内容封面页返回完整 A4 页高而非 212px 扁条", () => {
    const editorDom = document.createElement("div");
    editorDom.className = "ProseMirror rm-paginated";
    editorDom.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 1773, width: 619, height: 1773 } as DOMRect);

    const gap = document.createElement("div");
    gap.className = "rm-page-gap rm-page-gap-block";
    gap.setAttribute("data-rm-page-break-id", "brk-cover-1");
    // 封面正文仅占 212px，.rm-page-gap 从 212px 开始包含 663px 留白补足（fill）+ 24px 物理页缝（gutter）
    gap.getBoundingClientRect = () =>
      ({ left: 0, top: 212, right: 619, bottom: 899, width: 619, height: 687 } as DOMRect);
    const fill = document.createElement("div");
    fill.className = "rm-page-gap-fill";
    fill.getBoundingClientRect = () =>
      ({ left: 0, top: 212, right: 619, bottom: 875, width: 619, height: 663 } as DOMRect);
    const gutter = document.createElement("div");
    gutter.className = "rm-page-gap-gutter";
    gutter.getBoundingClientRect = () =>
      ({ left: 0, top: 875, right: 619, bottom: 899, width: 619, height: 24 } as DOMRect);
    gap.appendChild(fill);
    gap.appendChild(gutter);
    editorDom.appendChild(gap);
    document.body.appendChild(editorDom);

    const fakeState = {
      doc: { childCount: 0, child: () => null },
    };
    const pagSpy = vi.spyOn(paginationKey, "getState").mockReturnValue({
      enabled: true,
      error: null,
      plan: {
        breaks: [{ id: "brk-cover-1", pos: 10, kind: "block", fill: 663 }],
        pages: [
          { index: 0, width: 794, height: 1123 },
          { index: 1, width: 794, height: 1123 },
        ],
        lastFill: 0,
      },
    } as unknown as ReturnType<typeof paginationKey.getState>);
    const getActiveEditorMock = vi.mocked(getActiveEditor);
    const getActiveEditorBindingMock = vi.mocked(getActiveEditorBinding);
    getActiveEditorMock.mockReturnValue({
      view: { dom: editorDom },
      state: fakeState,
    } as unknown as ReturnType<typeof getActiveEditor>);
    getActiveEditorBindingMock.mockReturnValue({
      relPath: "Q3 业务复盘汇报.docx",
    } as unknown as ReturnType<typeof getActiveEditorBinding>);

    try {
      const geom = resolveDocumentPageGeometry({
        relPath: "Q3 业务复盘汇报.docx",
        root: editorDom,
      });
      expect(geom.paginationSource).toBe("pagination_plugin");
      expect(geom.pageCount).toBe(2);
      // 第 1 页必须保留完整纸张高度（875px），绝不能退化为 212px 扁条
      expect(geom.slices[0].topOffsetPx).toBe(0);
      expect(geom.slices[0].heightPx).toBe(875);
      expect(geom.slices[0].widthPx).toBe(619);
      // 第 2 页紧跟 gutter 底部（899px），不渗入页缝
      expect(geom.slices[1].topOffsetPx).toBe(899);
    } finally {
      pagSpy.mockRestore();
      getActiveEditorMock.mockReturnValue(null);
      getActiveEditorBindingMock.mockReturnValue(null);
      editorDom.remove();
    }
  });

  it("F3-visualCapture: 78% CSS zoom 下通过 SVG viewBox 归一化消除右偏/裁切，并保留单边边框与 ::after 装饰线", async () => {
    const paper = document.createElement("div");
    paper.className = "editor-paper";
    const pm = document.createElement("div");
    pm.className = "ProseMirror";
    pm.style.margin = "0 auto";
    // 模拟 78% 缩放：布局宽 794px，视觉 rect 宽 619px、单页高 875px
    Object.defineProperty(pm, "offsetWidth", { value: 794, configurable: true });
    pm.getBoundingClientRect = () =>
      ({ left: 100, top: 40, right: 719, bottom: 915, width: 619, height: 875 } as DOMRect);

    const cover = document.createElement("div");
    cover.className = "ed-cover-page ed-cover-style-accent";
    cover.style.borderLeft = "8px solid rgb(15, 71, 97)";
    const subtitle = document.createElement("div");
    subtitle.setAttribute("data-cover-field", "subtitle");
    subtitle.innerHTML = "<p>商业化增长分析</p>";
    cover.appendChild(subtitle);
    pm.appendChild(cover);
    paper.appendChild(pm);
    document.body.appendChild(paper);

    const origGetComputedStyle = window.getComputedStyle.bind(window);
    const csSpy = vi.spyOn(window, "getComputedStyle").mockImplementation((elt, pseudo) => {
      if (elt === subtitle && pseudo === "::after") {
        return {
          content: '""',
          display: "block",
          width: "64px",
          height: "3px",
          backgroundColor: "rgb(15, 71, 97)",
        } as unknown as CSSStyleDeclaration;
      }
      return origGetComputedStyle(elt, pseudo ?? undefined);
    });

    let capturedSvgMarkup = "";
    const origImage = globalThis.Image;
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        if (val.startsWith("data:image/svg+xml;charset=utf-8,")) {
          capturedSvgMarkup = decodeURIComponent(val.slice("data:image/svg+xml;charset=utf-8,".length));
        }
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/png;base64,iVBORw0KGgo=");

    try {
      const res = await captureVisualTarget({
        targetKind: "page",
        pageIndex: 1,
        relPath: "Q3 业务复盘汇报.docx",
        root: paper,
      });
      expect(res.widthPx).toBe(619);
      expect(res.heightPx).toBe(875);
      // 794px 未缩放布局坐标映射到 619px 输出宽，零右偏零裁切
      expect(capturedSvgMarkup).toContain('viewBox="0 0 794 1122"');
      expect(capturedSvgMarkup).toContain('width="619" height="875"');
      expect(capturedSvgMarkup).toContain("width: 794px");
      // 单边 border-left 与 ::after 装饰伪元素均被保留进 SVG
      expect(capturedSvgMarkup).toContain("border-left: 8px solid rgb(15, 71, 97)");
      expect(capturedSvgMarkup).toContain('data-visual-capture-pseudo="after"');
    } finally {
      globalThis.Image = origImage;
      csSpy.mockRestore();
      getCtxSpy.mockRestore();
      toDataUrlSpy.mockRestore();
      paper.remove();
    }
  });

  it("F2/F4-styles: 封面出版级排版不被 font:inherit 覆盖，且聊天底部回到底部按钮留足避让空间", () => {
    const css = readDesktopCss();
    // F2：font: inherit 仅作用于导入封面，不覆盖 Binder 自建封面
    expect(css).toContain(
      '.editor-paper .ProseMirror .ed-cover-page-paper:not([data-cover-source="binder"]) :is(p,h1,h2,h3,h4,h5,h6)',
    );
    expect(css).toContain('.editor-paper .ProseMirror .ed-cover-page[data-cover-source="binder"]');
    expect(css).toContain("min-height: 720px;");
    expect(css).toContain("font-size: 32px;");
    // F4 & SYS-CLEANUP-01：消息列表底部留足 44px 避让空间、回到底部按钮靠右，且已清理僵尸 .project-report 规则
    expect(css).toMatch(/\.msglist\s*\{[^}]*padding:\s*var\(--sp-3\)\s+var\(--sp-3\)\s+44px/);
    expect(css).toMatch(/\.chat-jump-bottom\s*\{[^}]*align-self:\s*flex-end/);
    expect(css).not.toContain(".project-report");
  });
});

// covers: BR-SYS-DATA-009
// covers: BR-SYS-VERIFY-002
describe("AG-EMB-01: 渲染面契约（SurfaceRenderContract）宿主注册与裁决顺序", () => {
  let pagSpy: { mockRestore: () => void } | null = null;

  afterEach(() => {
    document.body.innerHTML = "";
    pagSpy?.mockRestore();
    pagSpy = null;
    vi.mocked(getActiveEditor).mockReturnValue(null);
    vi.mocked(getActiveEditorBinding).mockReturnValue(null);
  });

  it("内置宿主按 dom-pages > docx > flow 优先级注册，且幂等不重复", () => {
    ensureBuiltinSurfaceContracts();
    ensureBuiltinSurfaceContracts();
    const kinds = listSurfaceRenderContracts().map((c) => c.surfaceKind);
    expect(kinds.filter((k) => k === "dom-pages")).toHaveLength(1);
    expect(kinds.filter((k) => k === "docx")).toHaveLength(1);
    expect(kinds.filter((k) => k === "flow")).toHaveLength(1);
    const priorities = listSurfaceRenderContracts().map((c) => c.priority);
    expect(priorities).toEqual([...priorities].sort((a, b) => b - a));
    expect(priorities[0]).toBeGreaterThan(priorities[priorities.length - 1]);
  });

  it("独立页容器优先于 DOCX 分页插件，不因契约化改变既有裁决顺序", () => {
    const page1 = document.createElement("div");
    page1.className = "doc-page";
    page1.setAttribute("data-page-index", "0");
    const page2 = document.createElement("div");
    page2.className = "doc-page";
    page2.setAttribute("data-page-index", "1");
    const editorDom = document.createElement("div");
    editorDom.className = "ProseMirror";
    document.body.append(page1, page2, editorDom);

    const fakeState = { doc: { childCount: 0, child: () => null } };
    pagSpy = vi.spyOn(paginationKey, "getState").mockReturnValue({
      enabled: true,
      error: null,
      plan: {
        breaks: [],
        pages: [
          { index: 0, width: 794, height: 1123 },
          { index: 1, width: 794, height: 1123 },
        ],
        lastFill: 0,
      },
    } as unknown as ReturnType<typeof paginationKey.getState>);
    vi.mocked(getActiveEditor).mockReturnValue({
      view: { dom: editorDom },
      state: fakeState,
    } as unknown as ReturnType<typeof getActiveEditor>);
    vi.mocked(getActiveEditorBinding).mockReturnValue({
      relPath: "Q3 业务复盘汇报.docx",
    } as unknown as ReturnType<typeof getActiveEditorBinding>);

    const geom = resolveDocumentPageGeometry({ relPath: "Q3 业务复盘汇报.docx", root: document });
    expect(geom.paginationSource).toBe("dom_page_nodes");
    expect(geom.pageCount).toBe(2);
    expect(geom.slices[0].element).toBe(page1);
  });

  it("preferDomOnly 时不反向读取活跃编辑器分页插件（离屏隔离铁律）", () => {
    const pm = document.createElement("div");
    pm.className = "ProseMirror";
    document.body.appendChild(pm);

    const fakeState = { doc: { childCount: 0, child: () => null } };
    pagSpy = vi.spyOn(paginationKey, "getState").mockReturnValue({
      enabled: true,
      error: null,
      plan: { breaks: [], pages: [{ index: 0, width: 794, height: 1123 }], lastFill: 0 },
    } as unknown as ReturnType<typeof paginationKey.getState>);
    vi.mocked(getActiveEditor).mockReturnValue({
      view: { dom: pm },
      state: fakeState,
    } as unknown as ReturnType<typeof getActiveEditor>);
    vi.mocked(getActiveEditorBinding).mockReturnValue({
      relPath: "Q3 业务复盘汇报.docx",
    } as unknown as ReturnType<typeof getActiveEditorBinding>);

    // 离屏宿主显式传 root 且 preferDomOnly=true：必须落到连续流切片，绝不读取编辑器
    const domOnly = resolveDocumentPageGeometry({
      relPath: "Q3 业务复盘汇报.docx",
      root: pm,
      preferDomOnly: true,
    });
    expect(domOnly.paginationSource).toBe("virtual_page_slice");

    // 反证：同一 mock 在允许探测编辑器时确实走分页插件契约
    const editorBound = resolveDocumentPageGeometry({
      relPath: "Q3 业务复盘汇报.docx",
      root: pm,
    });
    expect(editorBound.paginationSource).toBe("pagination_plugin");
  });

  it("getCaptureTarget 对独立页返回精确页节点、对连续流返回承载容器", () => {
    const page = document.createElement("div");
    page.className = "docx-page";
    page.setAttribute("data-page-index", "0");
    document.body.appendChild(page);

    const dedicated = resolveSurfaceCaptureTarget({ root: document }, 1);
    expect(dedicated?.dedicatedPage).toBe(true);
    expect(dedicated?.element).toBe(page);

    page.remove();
    const flowEl = document.createElement("div");
    flowEl.className = "ProseMirror";
    document.body.appendChild(flowEl);
    const flow = resolveSurfaceCaptureTarget({ root: document }, 1);
    expect(flow?.dedicatedPage).toBe(false);
    expect(flow?.element).toBe(flowEl);
  });

  it("waitSurfaceRenderSettled 由宿主契约确认就绪，无宿主时仍等一帧并返回 false", async () => {
    const hostConfirmed = await waitSurfaceRenderSettled(
      { root: document.createElement("div") },
      { timeoutMs: 200 },
    );
    expect(hostConfirmed).toBe(true);

    const noHost = await waitSurfaceRenderSettled({ root: null }, { timeoutMs: 120 });
    expect(noHost).toBe(false);
  });

  it("依赖倒置回归守卫：pageGeometry 不再静态依赖 edLocate / Pagination", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "src/services/pageGeometry.ts"), "utf8");
    // 只断言真实的 import / 调用，不把注释中的说明文字算作依赖
    expect(source).not.toMatch(/from\s+["']\.\/edLocate["']/);
    expect(source).not.toMatch(/from\s+["']\.\.\/components\/ed\/extensions\/Pagination["']/);
    expect(source).not.toMatch(/getActiveEditor\s*\(/);
    expect(source).not.toMatch(/paginationKey\s*\.\s*getState\s*\(/);
    // 分页真源改由宿主契约提供
    expect(source).toMatch(/surfaces/);
  });
});

// covers: BR-SYS-DATA-009
// covers: BR-SYS-VERIFY-002
describe("SYS-WAVE3-FIX-01: F1 布局体检表元/Callout 校准与表格防溢出样式兜底", () => {
  it("F1-layoutAudit: 表格单元格 1.08x 紧排不误报 error，压字 (<1.0x) 仍报错；Callout 容器不与子段落双报；学术封面不误报宋体回退且正文宋体按文档去重为 1 条", () => {
    const root = document.createElement("div");
    root.className = "ProseMirror";
    root.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 900, width: 619, height: 900 } as DOMRect);

    // 1. 学术封面刻意使用宋体，不得误报 font_fallback
    const cover = document.createElement("div");
    cover.className = "ed-cover-page ed-cover-style-academic";
    cover.setAttribute("data-block-id", "b_cover_acad");
    const coverTitle = document.createElement("h1");
    coverTitle.style.fontFamily = '"Songti SC", "SimSun", Georgia, serif';
    coverTitle.style.fontSize = "30px";
    coverTitle.style.lineHeight = "38px";
    coverTitle.textContent = "学术报告标题";
    cover.appendChild(coverTitle);
    root.appendChild(cover);

    // 2. 表格单元格 1.08x 正常紧排（不应报 cramped_line_height / font_fallback）+ 压字 0.9x 仍应报 error
    const table = document.createElement("table");
    table.setAttribute("data-block-id", "b_tbl_w3");
    const tr = document.createElement("tr");
    const tdOk = document.createElement("td");
    const pCellOk = document.createElement("p");
    pCellOk.setAttribute("data-block-id", "b_cell_ok");
    pCellOk.style.fontSize = "14.67px";
    pCellOk.style.lineHeight = "15.83px"; // 1.08x
    pCellOk.style.fontFamily = '"宋体", "Songti SC", serif';
    pCellOk.textContent = "1.82 亿元";
    tdOk.appendChild(pCellOk);
    const tdCrush = document.createElement("td");
    const pCellCrush = document.createElement("p");
    pCellCrush.setAttribute("data-block-id", "b_cell_crush");
    pCellCrush.style.fontSize = "14px";
    pCellCrush.style.lineHeight = "12px"; // 0.86x 重叠压字
    pCellCrush.textContent = "压字测试";
    tdCrush.appendChild(pCellCrush);
    tr.appendChild(tdOk);
    tr.appendChild(tdCrush);
    table.appendChild(tr);
    root.appendChild(table);

    // 3. 含子 <p> 的 Callout 容器：仅由子 <p> 汇报，不重复双报容器
    const calloutBox = document.createElement("div");
    calloutBox.className = "ed-callout";
    calloutBox.setAttribute("data-block-id", "b_callout_wrap");
    calloutBox.style.fontSize = "14.67px";
    calloutBox.style.lineHeight = "15.83px";
    const calloutChild = document.createElement("p");
    calloutChild.setAttribute("data-block-id", "b_callout_child");
    calloutChild.style.fontSize = "14.67px";
    calloutChild.style.lineHeight = "15.83px";
    calloutChild.style.fontFamily = '"宋体", "Songti SC", serif';
    calloutChild.textContent = "核心结论要点";
    calloutBox.appendChild(calloutChild);
    root.appendChild(calloutBox);

    // 4. 另增一条同为默认宋体的正文段落，验证文档级去重最多输出 1 条 default_songti_fallback
    const bodyP = document.createElement("p");
    bodyP.setAttribute("data-block-id", "b_body_songti");
    bodyP.style.fontSize = "14.67px";
    bodyP.style.lineHeight = "22px";
    bodyP.style.fontFamily = '"宋体", "Songti SC", serif';
    bodyP.textContent = "正文段落内容";
    root.appendChild(bodyP);

    document.body.appendChild(root);
    try {
      const report = runLayoutAudit({ relPath: "Q3 业务复盘汇报.docx", root });
      const crampedIds = report.issues
        .filter((i) => i.kind === "cramped_line_height")
        .map((i) => i.elementId);
      // 表元 1.08x 不误报；表元 0.86x 仍报错；Callout 只报子段落不双报外层容器
      expect(crampedIds).not.toContain("b_cell_ok");
      expect(crampedIds).toContain("b_cell_crush");
      expect(crampedIds).toContain("b_callout_child");
      expect(crampedIds).not.toContain("b_callout_wrap");

      const songtiWarnings = report.issues.filter(
        (i) => i.kind === "font_fallback" && i.metrics.reason === "default_songti_fallback",
      );
      expect(songtiWarnings).toHaveLength(1);
      expect(songtiWarnings[0].elementId).not.toBe("b_cover_acad");
      expect(songtiWarnings[0].elementId).not.toBe("b_cell_ok");
    } finally {
      root.remove();
    }
  });

  it("F1/F2-styles: 表格具备 max-width 与单元格断词兜底，Callout 具备可读默认行高", () => {
    const css = readDesktopCss();
    expect(css).toMatch(/\.editor-paper\s+\.ProseMirror\s+table\s*\{[^}]*max-width:\s*100%/);
    expect(css).toMatch(/\.editor-paper\s+\.ProseMirror\s+th,\s*\.editor-paper\s+\.ProseMirror\s+td\s*\{[^}]*overflow-wrap:\s*break-word/);
    expect(css).toMatch(/\.editor-paper\s+\.ProseMirror\s+\.ed-callout\s*\{[^}]*line-height:\s*1\.5/);
  });
});

// covers: BR-SYS-STATE-009
// covers: BR-SYS-DATA-009
// covers: BR-SYS-VERIFY-002
describe("SYS-WAVE4-FIX-01: F1 UDE stage docRevision 递增对齐与 F3 封面孤行/字体误报清零", () => {
  it("F1-uiAgentBridge: docx_ude_stage 正式提交回传 postEditRevision=liveRevision+1 与 postEditContentHash 对齐，dryRun 保持 liveRevision", async () => {
    const relPath = "reports/q3-wave4.docx";
    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b]), {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_w4_1" },
          content: [{ type: "text", text: "旧段落内容" }],
        },
      ],
    });
    try {
      const dryResp = await executeUiBridgeRequest({
        callId: "ude-w4-dry",
        turnId: "turn-w4-1",
        op: "ude_stage",
        args: {
          relPath,
          expectedRevision: 1,
          dryRun: true,
          operations: [{ op: "block.replace", blockId: "b_p_w4_1", content: "试算更新内容" }],
        },
        timeoutMs: 3000,
        issuedAt: Date.now(),
      });
      expect(dryResp.ok).toBe(true);
      const dryPayload = dryResp.payload as Record<string, unknown>;
      expect(dryPayload.prevRevision).toBe(1);
      expect(dryPayload.currentRevision).toBe(1);
      expect(dryPayload.nextRevision).toBe(1);
      expect(dryPayload.docRevision).toBe(1);

      const stageResp = await executeUiBridgeRequest({
        callId: "ude-w4-stage",
        turnId: "turn-w4-1",
        op: "ude_stage",
        args: {
          relPath,
          expectedRevision: 1,
          dryRun: false,
          operations: [{ op: "block.replace", blockId: "b_p_w4_1", content: "正式更新内容" }],
        },
        timeoutMs: 3000,
        issuedAt: Date.now(),
      });
      expect(stageResp.ok).toBe(true);
      const stagePayload = stageResp.payload as Record<string, unknown>;
      expect(stagePayload.prevRevision).toBe(1);
      expect(stagePayload.currentRevision).toBe(1);
      // 关键不变量：正式提交后预览落入 v2SessionStore 会原子递增 docRevision（1 -> 2），
      // nextRevision/docRevision 必须与 postEditContentHash 同属 rev=2，杜绝下轮 UDE_STALE_DOCUMENT。
      expect(stagePayload.nextRevision).toBe(2);
      expect(stagePayload.docRevision).toBe(2);
      expect(stagePayload.postEditContentHash).toBeTruthy();
      expect(stagePayload.postEditContentHash).not.toBe(stagePayload.currentContentHash);
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("F3-layoutAudit: 封面页内短日期段落豁免 orphan_line 且封面节点豁免 default_songti_fallback", () => {
    const root = document.createElement("div");
    root.className = "ProseMirror";
    root.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 1600, width: 619, height: 1600 } as DOMRect);

    const cover = document.createElement("div");
    cover.className = "ed-cover-page ed-cover-page-paper ed-cover-style-accent";
    cover.setAttribute("data-type", "cover-page");
    cover.setAttribute("data-block-id", "b_x_389AFD2B");
    cover.style.fontFamily = '"宋体", "Songti SC", serif';
    cover.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 720, width: 619, height: 720 } as DOMRect);
    const titleWrap = document.createElement("div");
    titleWrap.setAttribute("data-cover-field", "title");
    const titleP = document.createElement("p");
    titleP.style.fontSize = "32px";
    titleP.style.lineHeight = "40px";
    titleP.style.fontFamily = '"宋体", "Songti SC", serif';
    titleP.textContent = "Q3 业务复盘汇报";
    titleWrap.appendChild(titleP);
    const dateWrap = document.createElement("div");
    dateWrap.setAttribute("data-cover-field", "date");
    const dateP = document.createElement("p");
    dateP.style.fontSize = "13px";
    dateP.style.lineHeight = "20px";
    dateP.style.fontFamily = '"宋体", "Songti SC", serif';
    dateP.textContent = "2026年10月"; // 8 字短落款行
    dateWrap.appendChild(dateP);
    cover.appendChild(titleWrap);
    cover.appendChild(dateWrap);
    root.appendChild(cover);

    const h1 = document.createElement("h1");
    h1.setAttribute("data-block-id", "b_h1_p2");
    h1.setAttribute("data-page-break", "before");
    h1.style.fontSize = "22px";
    h1.style.lineHeight = "30px";
    h1.style.fontFamily = '"PingFang SC", sans-serif';
    h1.textContent = "一、核心业绩概览与增长分析";
    h1.getBoundingClientRect = () =>
      ({ left: 0, top: 900, right: 619, bottom: 940, width: 619, height: 40 } as DOMRect);
    root.appendChild(h1);

    document.body.appendChild(root);
    try {
      const report = runLayoutAudit({ relPath: "Q3 业务复盘汇报.docx", root });
      expect(report.pageCount).toBe(2);
      expect(report.issues.filter((i) => i.kind === "orphan_line")).toHaveLength(0);
      expect(report.issues.filter((i) => i.kind === "font_fallback")).toHaveLength(0);
      expect(report.totalIssues).toBe(0);
    } finally {
      root.remove();
    }
  });
});

// covers: BR-SYS-STATE-009
// covers: BR-SYS-DATA-009
// covers: BR-SYS-VERIFY-002
describe("SYS-WAVE5-FIX-01: F1 baseContentHash 哈希域对齐、F4 大号行内 span 行高计算与 F5 离屏快照 stylesCss 透传", () => {
  it("F1-uiAgentBridge: 已打开 BDocx 标签执行 ude_stage 时 baseContentHash 返回 edStore 逻辑哈希而非 UDE doc-v1 哈希", async () => {
    const relPath = "reports/q3-wave5-bg.docx";
    edStore.loadDoc(relPath, "<p>旧段落内容</p>", 1, null, "html", "pm_json");
    const expectedLogicalHash = edStore.getSnapshot().sessions[relPath]?.contentHash;
    expect(expectedLogicalHash).toBeTruthy();
    expect(String(expectedLogicalHash).startsWith("doc-v1-")).toBe(false);

    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b]), {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_w5_1" },
          content: [{ type: "text", text: "旧段落内容" }],
        },
        {
          type: "table",
          attrs: { blockId: "b_tbl_w6_diag" },
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: { blockId: "b_c_w6_0_0" },
                  content: [
                    {
                      type: "paragraph",
                      attrs: { blockId: "b_p_w6_0_0" },
                      content: [{ type: "text", text: "指标" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    try {
      const resp = await executeUiBridgeRequest({
        callId: "ude-w5-bg-stage",
        turnId: "turn-w5-1",
        op: "ude_stage",
        args: {
          relPath,
          expectedRevision: 1,
          dryRun: false,
          operations: [{ op: "block.replace", blockId: "b_p_w5_1", content: "跨文档后台更新" }],
        },
        timeoutMs: 3000,
        issuedAt: Date.now(),
      });
      expect(resp.ok).toBe(true);
      const payload = resp.payload as Record<string, unknown>;
      expect(payload.baseSessionVersion).toBe(1);
      expect(payload.baseContentHash).toBe(expectedLogicalHash);
      expect(String(payload.currentContentHash)).toMatch(/^doc-v1-/);
      expect(payload.baseContentHash).not.toBe(payload.currentContentHash);

      // SYS-WAVE6-BRIDGE-DIAG-01（W-2）：ude_stage 失败时透传结构化 staged.diagnostics（如 INVALID_COLWIDTH）
      const invalidResp = await executeUiBridgeRequest({
        callId: "ude-w6-invalid-colwidth",
        turnId: "turn-w6-1",
        op: "ude_stage",
        args: {
          relPath,
          expectedRevision: 1,
          dryRun: true,
          operations: [
            {
              op: "table.set_cell",
              tableId: "b_tbl_w6_diag",
              row: 0,
              col: 0,
              cellStyle: { colwidth: "auto" },
            },
          ],
        },
        timeoutMs: 3000,
        issuedAt: Date.now(),
      });
      expect(invalidResp.ok).toBe(false);
      expect(invalidResp.error?.code).toBe("UDE_INVALID_OPERATION");
      const invalidPayload = invalidResp.payload as {
        diagnostic?: { code?: string };
        diagnostics?: Array<{ code?: string; rejectedFields?: string[]; suggestion?: string }>;
      };
      expect(invalidPayload.diagnostic?.code).toBe("INVALID_OPERATION");
      expect(invalidPayload.diagnostics).toHaveLength(1);
      expect(invalidPayload.diagnostics?.[0]?.code).toBe("INVALID_COLWIDTH");
      expect(invalidPayload.diagnostics?.[0]?.rejectedFields).toContain("colwidth");
      expect(invalidPayload.diagnostics?.[0]?.suggestion).toBeTruthy();
    } finally {
      clearDocxV2Session(relPath);
      edStore.reset();
    }
  });

  it("F5-uiAgentBridge: export_headless_render_snapshot 透传 v2Session.stylesCss 并在 pmDoc 未采样时回退 initialPmDoc", async () => {
    const relPath = "reports/q3-wave5-offscreen.docx";
    const initialPm = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1, blockId: "b_h1_w5" },
          content: [{ type: "text", text: "一、经营业绩总览" }],
        },
      ],
    };
    const expectedCss = '.ProseMirror [data-ooxml-style-id="Heading1"] { color: #0F4761; }';
    setDocxV2BaseSession(relPath, new Uint8Array([0x50, 0x4b]), initialPm, undefined, expectedCss);
    try {
      const resp = await executeUiBridgeRequest({
        callId: "offscreen-snap-w5",
        turnId: "turn-w5-2",
        op: "export_headless_render_snapshot",
        args: { relPath },
        timeoutMs: 3000,
        issuedAt: Date.now(),
      });
      expect(resp.ok).toBe(true);
      const payload = resp.payload as Record<string, unknown>;
      expect(payload.hasInMemoryContent).toBe(true);
      expect(payload.contentFormat).toBe("pm_json");
      expect(payload.stylesCss).toBe(expectedCss);
      expect(String(payload.content)).toContain("一、经营业绩总览");
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("F4-layoutAudit: 外层无单位行高包裹大号行内 span（37.33px/26.67px）不误报 cramped_line_height，真实紧排（15.83px/14.67px）仍报 error", () => {
    const root = document.createElement("div");
    root.className = "ProseMirror";
    root.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 900, width: 619, height: 900 } as DOMRect);

    // 1. 封面大标题：外层 <p> 14.67px * 1.4 = 20.53px，内层 <span> 37.33px 继承无单位 1.4 -> 52.26px
    const coverTitleP = document.createElement("p");
    coverTitleP.setAttribute("data-block-id", "b_cover_title_w5");
    coverTitleP.style.fontSize = "14.67px";
    coverTitleP.style.lineHeight = "20.53px";
    const coverTitleSpan = document.createElement("span");
    coverTitleSpan.style.fontSize = "37.33px";
    coverTitleSpan.style.lineHeight = "52.26px";
    coverTitleSpan.textContent = "2026 Q3 业务复盘汇报";
    coverTitleP.appendChild(coverTitleSpan);
    root.appendChild(coverTitleP);

    // 2. H1 标题：外层 <h1> 17px * 1.5 = 25.5px，内层 <span> 26.67px 继承无单位 1.5 -> 40px
    const h1 = document.createElement("h1");
    h1.setAttribute("data-block-id", "b_h1_w5");
    h1.style.fontSize = "17px";
    h1.style.lineHeight = "25.5px";
    const h1Span = document.createElement("span");
    h1Span.style.fontSize = "26.67px";
    h1Span.style.lineHeight = "40px";
    h1Span.textContent = "一、核心经营指标与增长拆解";
    h1.appendChild(h1Span);
    root.appendChild(h1);

    // 3. 真实紧排段落：14.67px / 15.83px = 1.08x，必须继续报 error
    const crampedP = document.createElement("p");
    crampedP.setAttribute("data-block-id", "b_cramped_w5");
    crampedP.style.fontSize = "14.67px";
    crampedP.style.lineHeight = "15.83px";
    const crampedSpan = document.createElement("span");
    crampedSpan.style.fontSize = "14.67px";
    crampedSpan.style.lineHeight = "15.83px";
    crampedSpan.textContent = "这是一段行距过紧的正文段落";
    crampedP.appendChild(crampedSpan);
    root.appendChild(crampedP);

    document.body.appendChild(root);
    try {
      const report = runLayoutAudit({ relPath: "Q3 业务复盘汇报.docx", root });
      const cramped = report.issues.filter((i) => i.kind === "cramped_line_height");
      const crampedIds = cramped.map((i) => i.elementId);
      expect(crampedIds).not.toContain("b_cover_title_w5");
      expect(crampedIds).not.toContain("b_h1_w5");
      expect(crampedIds).toContain("b_cramped_w5");
      expect(cramped.find((i) => i.elementId === "b_cramped_w5")?.severity).toBe("error");
    } finally {
      root.remove();
    }
  });
});

// covers: BR-SYS-DATA-009
// covers: BR-SYS-VERIFY-002
describe("SYS-WAVE6-AUDIT-FIX-01: F2 表格 8px 微溢出容差、表级去重与表元孤行豁免", () => {
  it("F2-layoutAudit: 表格 6px 微溢出不误报，真塌陷单表仅报 1 条 error 不刷子格，非溢出表内单格超宽仍报，且表元短文豁免 orphan_line", () => {
    const defineScrollBox = (el: HTMLElement, clientWidth: number, scrollWidth: number) => {
      Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
      Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
    };

    const root = document.createElement("div");
    root.className = "ProseMirror";
    root.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 619, bottom: 1600, width: 619, height: 1600 } as DOMRect);

    // 1. 轻微 6px 边框/亚像素溢出的表格：表及 4 个子格均 <=8px，不应误报 horizontal_overflow；
    //    且作为第 1 页末尾块的表元短段落（6 字）应豁免 orphan_line。
    const mildTable = document.createElement("table");
    mildTable.setAttribute("data-block-id", "b_tbl_mild");
    defineScrollBox(mildTable, 602, 608);
    mildTable.getBoundingClientRect = () =>
      ({ left: 0, top: 100, right: 602, bottom: 300, width: 602, height: 200 } as DOMRect);
    const mildRow = document.createElement("tr");
    for (let c = 0; c < 4; c += 1) {
      const td = document.createElement("td");
      td.setAttribute("data-block-id", `b_tbl_mild_c_0_${c}`);
      defineScrollBox(td, 150, 156);
      const p = document.createElement("p");
      p.setAttribute("data-block-id", `b_tbl_mild_p_0_${c}`);
      p.style.fontSize = "14px";
      p.style.lineHeight = "20px";
      p.textContent = "1.82亿元"; // 6 字表元短文本
      p.getBoundingClientRect = () =>
        ({ left: 0, top: 260, right: 150, bottom: 290, width: 150, height: 30 } as DOMRect);
      td.appendChild(p);
      mildRow.appendChild(td);
    }
    mildTable.appendChild(mildRow);
    root.appendChild(mildTable);

    // 第 2 页起页标题（确保 pageCount = 2 以触发多页 orphan_line 检查）
    const p2Heading = document.createElement("h1");
    p2Heading.setAttribute("data-block-id", "b_h1_w6_p2");
    p2Heading.setAttribute("data-page-break", "before");
    p2Heading.style.fontSize = "22px";
    p2Heading.style.lineHeight = "32px";
    p2Heading.textContent = "二、真实溢出与单格超宽检测场景";
    p2Heading.getBoundingClientRect = () =>
      ({ left: 0, top: 900, right: 619, bottom: 940, width: 619, height: 40 } as DOMRect);
    root.appendChild(p2Heading);

    // 2. 真塌陷表格（4px -> 608px）：仅表级报 1 条 error，表内 4 个子格不重复刷屏
    const collapsedTable = document.createElement("table");
    collapsedTable.setAttribute("data-block-id", "b_tbl_collapsed");
    defineScrollBox(collapsedTable, 4, 608);
    collapsedTable.getBoundingClientRect = () =>
      ({ left: 0, top: 960, right: 4, bottom: 1080, width: 4, height: 120 } as DOMRect);
    const colRow = document.createElement("tr");
    for (let c = 0; c < 4; c += 1) {
      const td = document.createElement("td");
      td.setAttribute("data-block-id", `b_tbl_collapsed_c_0_${c}`);
      defineScrollBox(td, 1, 27);
      td.textContent = "数值";
      td.getBoundingClientRect = () =>
        ({ left: 0, top: 960, right: 1, bottom: 1000, width: 1, height: 40 } as DOMRect);
      colRow.appendChild(td);
    }
    collapsedTable.appendChild(colRow);
    root.appendChild(collapsedTable);

    // 3. 父表未溢出，但单个单元格真实超宽（overflowPx=30 > 8）：仍必须精确上报该单元格
    const singleCellOverflowTable = document.createElement("table");
    singleCellOverflowTable.setAttribute("data-block-id", "b_tbl_cell_only");
    defineScrollBox(singleCellOverflowTable, 600, 600);
    singleCellOverflowTable.getBoundingClientRect = () =>
      ({ left: 0, top: 1100, right: 600, bottom: 1180, width: 600, height: 80 } as DOMRect);
    const scRow = document.createElement("tr");
    const scTd = document.createElement("td");
    scTd.setAttribute("data-block-id", "b_tbl_cell_only_c_0_0");
    defineScrollBox(scTd, 120, 150);
    scTd.textContent = "UNBREAKABLE_WIDE_TOKEN";
    scTd.getBoundingClientRect = () =>
      ({ left: 0, top: 1100, right: 120, bottom: 1140, width: 120, height: 40 } as DOMRect);
    scRow.appendChild(scTd);
    singleCellOverflowTable.appendChild(scRow);
    root.appendChild(singleCellOverflowTable);

    // 4. SYS-WAVE7-BROKEN-IMG-FIX-01（F3）：ProseMirror 原子块光标占位符 .ProseMirror-separator、
    //    aria-hidden 及 .katex/.ProseMirror-widget 内占位 <img> 不误报 broken_image；
    //    真实断链内容图（naturalWidth=0）仍必须严格报 error。
    const defineImgState = (img: HTMLImageElement, complete: boolean, naturalWidth: number) => {
      Object.defineProperty(img, "complete", { configurable: true, value: complete });
      Object.defineProperty(img, "naturalWidth", { configurable: true, value: naturalWidth });
    };
    const pmSepImg = document.createElement("img");
    pmSepImg.className = "ProseMirror-separator";
    pmSepImg.alt = "";
    defineImgState(pmSepImg, true, 0);
    pmSepImg.getBoundingClientRect = () =>
      ({ left: 0, top: 1200, right: 0, bottom: 1200, width: 0, height: 0 } as DOMRect);
    root.appendChild(pmSepImg);

    const katexWrap = document.createElement("span");
    katexWrap.className = "katex";
    const katexSpacer = document.createElement("img");
    defineImgState(katexSpacer, true, 0);
    katexSpacer.getBoundingClientRect = () =>
      ({ left: 0, top: 1210, right: 0, bottom: 1210, width: 0, height: 0 } as DOMRect);
    katexWrap.appendChild(katexSpacer);
    root.appendChild(katexWrap);

    const brokenRealImg = document.createElement("img");
    brokenRealImg.setAttribute("data-block-id", "b_img_real_broken_w7");
    brokenRealImg.setAttribute("src", "media/missing-diagram.png");
    defineImgState(brokenRealImg, true, 0);
    brokenRealImg.getBoundingClientRect = () =>
      ({ left: 0, top: 1240, right: 200, bottom: 1340, width: 200, height: 100 } as DOMRect);
    root.appendChild(brokenRealImg);

    // 5. SYS-WAVE8-TABLE-SEAM-FIX-01（F1）：跨页表格内含 PaginationExtension 注入的 tr.ed-table-page-seam
    //    导致 table.scrollWidth = clientWidth + 96px（右页边距出血条）；真实数据行未溢出时不得误报，
    //    克隆的 .ed-table-page-repeat 表头不重复扫描；而真实跨页超宽表格仍必须报 error。
    const seamOkTable = document.createElement("table");
    seamOkTable.setAttribute("data-block-id", "b_tbl_seam_ok_w8");
    defineScrollBox(seamOkTable, 602, 698); // +96px 来自 tr.ed-table-page-seam 出血条
    seamOkTable.getBoundingClientRect = () =>
      ({ left: 0, top: 1360, right: 602, bottom: 1460, width: 602, height: 100 } as DOMRect);
    const seamOkBody = document.createElement("tbody");
    const seamOkDataRow = document.createElement("tr");
    defineScrollBox(seamOkDataRow, 602, 602);
    const seamOkTd = document.createElement("td");
    defineScrollBox(seamOkTd, 120, 120);
    seamOkTd.textContent = "正常跨页数据行";
    seamOkDataRow.appendChild(seamOkTd);
    seamOkBody.appendChild(seamOkDataRow);
    const seamDecorRow = document.createElement("tr");
    seamDecorRow.className = "ed-table-page-seam";
    seamDecorRow.setAttribute("aria-hidden", "true");
    defineScrollBox(seamDecorRow, 602, 698);
    const seamDecorTd = document.createElement("td");
    const repeatHeaderTable = document.createElement("table");
    repeatHeaderTable.className = "ed-table-page-repeat";
    repeatHeaderTable.setAttribute("data-block-id", "b_tbl_seam_repeat_ignored_w8");
    defineScrollBox(repeatHeaderTable, 602, 698);
    seamDecorTd.appendChild(repeatHeaderTable);
    seamDecorRow.appendChild(seamDecorTd);
    seamOkBody.appendChild(seamDecorRow);
    seamOkTable.appendChild(seamOkBody);
    root.appendChild(seamOkTable);

    const seamRealOverflowTable = document.createElement("table");
    seamRealOverflowTable.setAttribute("data-block-id", "b_tbl_seam_overflow_w8");
    defineScrollBox(seamRealOverflowTable, 602, 720);
    seamRealOverflowTable.getBoundingClientRect = () =>
      ({ left: 0, top: 1480, right: 602, bottom: 1560, width: 602, height: 80 } as DOMRect);
    const seamOvBody = document.createElement("tbody");
    const seamOvDataRow = document.createElement("tr");
    defineScrollBox(seamOvDataRow, 602, 720); // 真实数据行超宽 118px
    const seamOvTd = document.createElement("td");
    defineScrollBox(seamOvTd, 120, 120);
    seamOvTd.textContent = "真实超宽跨页行";
    seamOvDataRow.appendChild(seamOvTd);
    seamOvBody.appendChild(seamOvDataRow);
    const seamOvDecorRow = document.createElement("tr");
    seamOvDecorRow.className = "ed-table-page-seam";
    seamOvBody.appendChild(seamOvDecorRow);
    seamRealOverflowTable.appendChild(seamOvBody);
    root.appendChild(seamRealOverflowTable);

    // 6. B1-a（Wave 8 扩展）：跨页 Callout 内含 .rm-page-gap（602->698, +96px）不误报；
    //    真实超宽跨页 Callout（740px）仍报 error。
    const seamCalloutOk = document.createElement("div");
    seamCalloutOk.className = "ed-callout";
    seamCalloutOk.setAttribute("data-block-id", "b_callout_seam_ok_w8");
    defineScrollBox(seamCalloutOk, 602, 698);
    seamCalloutOk.getBoundingClientRect = () =>
      ({ left: 0, top: 1565, right: 602, bottom: 1580, width: 602, height: 15 } as DOMRect);
    const calloutP1 = document.createElement("p");
    calloutP1.setAttribute("data-block-id", "b_callout_seam_p1_w8");
    defineScrollBox(calloutP1, 578, 578);
    calloutP1.style.fontSize = "14px";
    calloutP1.style.lineHeight = "21px";
    calloutP1.textContent = "跨页要点说明文本";
    const calloutGap = document.createElement("div");
    calloutGap.className = "rm-page-gap rm-page-gap-block";
    defineScrollBox(calloutGap, 698, 698);
    seamCalloutOk.appendChild(calloutP1);
    seamCalloutOk.appendChild(calloutGap);
    root.appendChild(seamCalloutOk);

    const seamCalloutOverflow = document.createElement("div");
    seamCalloutOverflow.className = "ed-callout";
    seamCalloutOverflow.setAttribute("data-block-id", "b_callout_seam_overflow_w8");
    defineScrollBox(seamCalloutOverflow, 602, 740);
    seamCalloutOverflow.getBoundingClientRect = () =>
      ({ left: 0, top: 1582, right: 602, bottom: 1598, width: 602, height: 16 } as DOMRect);
    const calloutWideP = document.createElement("p");
    calloutWideP.setAttribute("data-block-id", "b_callout_seam_wide_p_w8");
    defineScrollBox(calloutWideP, 578, 740);
    calloutWideP.style.fontSize = "14px";
    calloutWideP.style.lineHeight = "21px";
    calloutWideP.textContent = "UNBREAKABLE_WIDE_CALLOUT_CONTENT";
    const calloutGap2 = document.createElement("div");
    calloutGap2.className = "rm-page-gap rm-page-gap-block";
    defineScrollBox(calloutGap2, 698, 698);
    seamCalloutOverflow.appendChild(calloutWideP);
    seamCalloutOverflow.appendChild(calloutGap2);
    root.appendChild(seamCalloutOverflow);

    document.body.appendChild(root);
    try {
      const report = runLayoutAudit({ relPath: "Q3 业务复盘汇报.docx", root });
      expect(report.pageCount).toBe(2);

      const overflows = report.issues.filter((i) => i.kind === "horizontal_overflow");
      const overflowIds = overflows.map((i) => i.elementId);

      // 6px 微溢出表及其子格均不误报
      expect(overflowIds).not.toContain("b_tbl_mild");
      expect(overflowIds.some((id) => id.startsWith("b_tbl_mild_"))).toBe(false);

      // 4px 真塌陷表仅报 1 条表级 error，不刷 4 条子格
      expect(overflowIds).toContain("b_tbl_collapsed");
      expect(overflowIds.some((id) => id.startsWith("b_tbl_collapsed_c_"))).toBe(false);
      expect(overflows.find((i) => i.elementId === "b_tbl_collapsed")?.severity).toBe("error");

      // 父表未溢出时的单格真实超宽 (>8px) 仍精确上报
      expect(overflowIds).toContain("b_tbl_cell_only_c_0_0");
      expect(overflows.find((i) => i.elementId === "b_tbl_cell_only_c_0_0")?.severity).toBe("error");

      // F1（Wave 8）：跨页表/Callout 96px 分页缝不误报、缝内克隆表头忽略；真实跨页超宽仍报 error
      expect(overflowIds).not.toContain("b_tbl_seam_ok_w8");
      expect(overflowIds).not.toContain("b_tbl_seam_repeat_ignored_w8");
      expect(overflowIds).toContain("b_tbl_seam_overflow_w8");
      expect(overflows.find((i) => i.elementId === "b_tbl_seam_overflow_w8")?.metrics.overflowPx).toBe(118);
      expect(overflowIds).not.toContain("b_callout_seam_ok_w8");
      expect(overflowIds).toContain("b_callout_seam_overflow_w8");
      expect(overflows.find((i) => i.elementId === "b_callout_seam_overflow_w8")?.metrics.overflowPx).toBe(138);

      // 表元短文本不误报 orphan_line
      expect(report.issues.filter((i) => i.kind === "orphan_line")).toHaveLength(0);

      // F3：仅真实断链内容图报 broken_image，ProseMirror-separator 与 KaTeX 内部占位图均被过滤
      const brokenImgs = report.issues.filter((i) => i.kind === "broken_image");
      expect(brokenImgs).toHaveLength(1);
      expect(brokenImgs[0]?.elementId).toBe("b_img_real_broken_w7");
      expect(brokenImgs[0]?.severity).toBe("error");
      expect(brokenImgs[0]?.metrics.src).toBe("media/missing-diagram.png");
    } finally {
      root.remove();
    }
  });
});

describe("SYS-IC-01: CommandRegistry、快捷键分发、全局右键兜底与自动右键菜单聚合", () => {
  beforeEach(() => {
    resetCommandRegistryForTest();
  });

  afterEach(() => {
    resetCommandRegistryForTest();
  });

  it("命令注册栈支持局部覆盖与卸载还原，并准确检出同 scope 快捷键冲突", async () => {
    const fallbackRun = vi.fn();
    const canvasRun = vi.fn();

    const disposeFallback = registerCommand({
      id: "doc.save",
      label: "保存",
      shortcut: "Mod+S",
      scope: "workbench",
      run: fallbackRun,
    });
    const disposeCanvas = registerCommand({
      id: "doc.save",
      label: "保存表格",
      shortcut: "Mod+S",
      scope: "sheet",
      run: canvasRun,
    });

    expect(getCommand("doc.save")?.label).toBe("保存表格");
    await executeCommand("doc.save");
    expect(canvasRun).toHaveBeenCalledTimes(1);
    expect(fallbackRun).not.toHaveBeenCalled();

    disposeCanvas();
    expect(getCommand("doc.save")?.label).toBe("保存");
    await executeCommand("doc.save");
    expect(fallbackRun).toHaveBeenCalledTimes(1);

    const disposeConflict = registerCommands([
      {
        id: "file.dup_save",
        label: "冲突保存",
        shortcut: "Mod+s",
        scope: "workbench",
        run: vi.fn(),
      },
      {
        id: "sheet.save",
        label: "表格内保存",
        shortcut: "Mod+S",
        scope: "sheet",
        run: vi.fn(),
      },
    ]);
    const conflicts = detectShortcutConflicts();
    expect(conflicts).toEqual([
      { shortcut: "Mod+S", scope: "workbench", commandIds: ["doc.save", "file.dup_save"] },
    ]);
    expect(formatShortcut("Mod+Shift+S", "mac")).toBe("⇧⌘S");
    expect(formatShortcut("Mod+Shift+S", "other")).toBe("Ctrl+Shift+S");
    expect(formatShortcut("Mod+/", "mac")).toBe("⌘/");

    disposeConflict();
    disposeFallback();
  });

  it("resolveSurfaceMenu 自动按组聚合、折叠空分隔线、归拢一级子菜单并派生快捷键/勾选/禁用态", () => {
    const dispose = registerCommands([
      {
        id: "ws.new_doc",
        label: "新建文档",
        shortcut: "Mod+N",
        contextMenus: [{ surface: "fileTree.folder", group: "create", order: 10, submenu: "新建" }],
        run: vi.fn(),
      },
      {
        id: "ws.new_folder",
        label: "新建文件夹",
        contextMenus: [{ surface: "fileTree.folder", group: "create", order: 20, submenu: "新建" }],
        run: vi.fn(),
      },
      {
        id: "ws.hidden_action",
        label: "隐藏项",
        when: () => false,
        contextMenus: [{ surface: "fileTree.folder", group: "hiddenGroup", order: 30 }],
        run: vi.fn(),
      },
      {
        id: "ws.delete_folder",
        label: "删除文件夹",
        danger: true,
        disabled: (ctx) => Boolean(ctx.readOnly),
        contextMenus: [{ surface: "fileTree.folder", group: "danger", order: 90 }],
        run: vi.fn(),
      },
    ]);

    const items = resolveSurfaceMenu("fileTree.folder", { readOnly: true });
    expect(items).toHaveLength(3);
    expect(items[0].type).toBe("item");
    if (items[0].type === "item") {
      expect(items[0].label).toBe("新建");
      expect(items[0].submenu).toHaveLength(2);
    }
    expect(items[1].type).toBe("separator");
    expect(items[2].type).toBe("item");
    if (items[2].type === "item") {
      expect(items[2].label).toBe("删除文件夹");
      expect(items[2].danger).toBe(true);
      expect(items[2].disabled).toBe(true);
    }
    dispose();
  });

  it("全局快捷键分发器守卫 IME 组合态、隔离输入框焦点并拦截生产态 WebView 泄漏键", () => {
    const globalRun = vi.fn();
    const inputAllowedRun = vi.fn();
    const disposeCmds = registerCommands([
      {
        id: "test.alpha",
        label: "Alpha",
        shortcut: "Mod+K",
        scope: "global",
        allowInInput: false,
        run: globalRun,
      },
      {
        id: "test.help",
        label: "Help",
        shortcut: "Mod+/",
        scope: "global",
        allowInInput: true,
        run: inputAllowedRun,
      },
    ]);
    const stopDispatcher = installGlobalKeybindingDispatcher({ isDev: false, platform: "mac" });
    try {
      const imeEv = new KeyboardEvent("keydown", { key: "/", metaKey: true, cancelable: true });
      Object.defineProperty(imeEv, "isComposing", { value: true });
      window.dispatchEvent(imeEv);
      expect(inputAllowedRun).not.toHaveBeenCalled();

      const input = document.createElement("input");
      document.body.appendChild(input);
      input.focus();
      try {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, cancelable: true }));
        expect(globalRun).not.toHaveBeenCalled();

        window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", metaKey: true, cancelable: true }));
        expect(inputAllowedRun).toHaveBeenCalledTimes(1);
      } finally {
        input.remove();
      }

      const reloadEv = new KeyboardEvent("keydown", { key: "r", metaKey: true, cancelable: true });
      window.dispatchEvent(reloadEv);
      expect(reloadEv.defaultPrevented).toBe(true);

      const f5Ev = new KeyboardEvent("keydown", { key: "F5", cancelable: true });
      window.dispatchEvent(f5Ev);
      expect(f5Ev.defaultPrevented).toBe(true);

      const backEv = new KeyboardEvent("keydown", { key: "[", metaKey: true, cancelable: true });
      window.dispatchEvent(backEv);
      expect(backEv.defaultPrevented).toBe(true);
    } finally {
      stopDispatcher();
      disposeCmds();
    }
  });

  it("全局右键兜底屏蔽空白面 WKWebView 原生菜单，仅放行可编辑原生输入控件与开发态 Shift+右键", () => {
    const stopProd = installGlobalContextMenuGuard({ isDev: false });
    const blank = document.createElement("div");
    const input = document.createElement("input");
    input.type = "text";
    document.body.append(blank, input);
    try {
      const blankEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      blank.dispatchEvent(blankEv);
      expect(blankEv.defaultPrevented).toBe(true);

      const inputEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      input.dispatchEvent(inputEv);
      expect(inputEv.defaultPrevented).toBe(false);
    } finally {
      stopProd();
    }

    const stopDev = installGlobalContextMenuGuard({ isDev: true });
    try {
      const devShiftEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, shiftKey: true });
      blank.dispatchEvent(devShiftEv);
      expect(devShiftEv.defaultPrevented).toBe(false);
    } finally {
      stopDev();
      blank.remove();
      input.remove();
    }
  });

  it("SYS-IC-05: scheduleNativeMenuSync 窗口内按 id 合并多次补丁，避免 App 主题与 Workbench 启停同步互冲丢失", async () => {
    vi.useFakeTimers();
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ correlation_id: "ok", result: { requested: 3, updated: 3 } });
    try {
      scheduleNativeMenuSync(() => [
        { id: "view.theme.dark", enabled: true, checked: true },
        { id: "doc.save", enabled: false },
      ]);
      scheduleNativeMenuSync(() => [
        { id: "doc.save", enabled: true },
        { id: "view.toggle_sidebar", enabled: true, checked: true },
      ]);
      await vi.advanceTimersByTimeAsync(80);
      expect(invokeMock).toHaveBeenCalledTimes(1);
      const [, payload] = invokeMock.mock.calls[0] as [string, { request: { command: string; params: { items: Array<{ id: string; enabled?: boolean; checked?: boolean }> } } }];
      expect(payload.request.command).toBe("sys.sync_native_menu");
      expect(payload.request.params.items).toEqual(expect.arrayContaining([
        { id: "view.theme.dark", enabled: true, checked: true },
        { id: "doc.save", enabled: true },
        { id: "view.toggle_sidebar", enabled: true, checked: true },
      ]));
      expect(payload.request.params.items).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("SYS-IC-05: 全局右键兜底在存在非空只读文本选区时回调 onReadOnlySelectionContextMenu", () => {
    const onSelection = vi.fn();
    const stop = installGlobalContextMenuGuard({ isDev: false, onReadOnlySelectionContextMenu: onSelection });
    const para = document.createElement("p");
    para.textContent = "只读说明文字";
    document.body.appendChild(para);
    const selSpy = vi.spyOn(window, "getSelection");
    try {
      selSpy.mockReturnValue({ toString: () => "   " } as unknown as Selection);
      const emptyEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 12, clientY: 34 });
      para.dispatchEvent(emptyEv);
      expect(emptyEv.defaultPrevented).toBe(true);
      expect(onSelection).not.toHaveBeenCalled();

      selSpy.mockReturnValue({ toString: () => "只读说明" } as unknown as Selection);
      const selEv = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 56, clientY: 78 });
      para.dispatchEvent(selEv);
      expect(selEv.defaultPrevented).toBe(true);
      expect(onSelection).toHaveBeenCalledWith({ x: 56, y: 78, text: "只读说明" });
    } finally {
      selSpy.mockRestore();
      stop();
      para.remove();
    }
  });
});
}

describe("SYS-E2E-PREP-01: e2eProbe", () => {
  afterEach(() => {
    const host = globalThis as { __BINDER_E2E_PROBE_UNINSTALL__?: () => void };
    host.__BINDER_E2E_PROBE_UNINSTALL__?.();
  });

  it("captures securitypolicyviolation, error, and unhandledrejection events and clears them", () => {
    const probe = installE2eHarnessProbe();
    expect(probe.installed).toBe(true);

    const cspEvent = new Event("securitypolicyviolation") as SecurityPolicyViolationEvent & {
      violatedDirective: string;
      effectiveDirective: string;
      blockedURI: string;
      sourceFile: string;
      lineNumber: number;
    };
    Object.assign(cspEvent, {
      violatedDirective: "script-src",
      effectiveDirective: "script-src",
      blockedURI: "inline",
      sourceFile: "index.html",
      lineNumber: 12,
    });
    window.dispatchEvent(cspEvent);

    const errEvent = new ErrorEvent("error", {
      message: "boom",
      filename: "app.js",
      lineno: 7,
      colno: 3,
    });
    window.dispatchEvent(errEvent);

    const rejEvent = new Event("unhandledrejection") as PromiseRejectionEvent & { reason: unknown };
    Object.assign(rejEvent, { reason: new Error("async-fail") });
    window.dispatchEvent(rejEvent);

    expect(probe.cspViolations).toHaveLength(1);
    expect(probe.cspViolations[0]).toMatchObject({
      violatedDirective: "script-src",
      blockedURI: "inline",
    });
    expect(probe.errors).toHaveLength(1);
    expect(probe.errors[0]).toMatchObject({ message: "boom", filename: "app.js" });
    expect(probe.rejections).toHaveLength(1);
    expect(probe.rejections[0].reason).toContain("async-fail");

    probe.clear();
    expect(probe.cspViolations).toHaveLength(0);
    expect(probe.errors).toHaveLength(0);
    expect(probe.rejections).toHaveLength(0);
  });

  it("SYS-E2E-BRIDGE-01: wires e2e:command bridge, signals ready, and executes DOM/dialog/probe commands", async () => {
    let commandHandler: ((event: { payload: { id: string; op: string; args?: Record<string, unknown> } }) => Promise<void> | void) | null = null;
    const invoked: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const unlistenSpy = vi.fn();

    const input = document.createElement("input");
    input.id = "e2e-bridge-input";
    const btn = document.createElement("button");
    btn.id = "e2e-bridge-btn";
    btn.textContent = "提交";
    const clicked = vi.fn();
    const dblclicks = vi.fn();
    const keydowns: KeyboardEvent[] = [];
    const windowKeydowns: KeyboardEvent[] = [];
    const onWindowKeydown = (event: KeyboardEvent) => windowKeydowns.push(event);
    btn.addEventListener("click", clicked);
    btn.addEventListener("dblclick", dblclicks);
    input.addEventListener("keydown", (event) => keydowns.push(event));
    window.addEventListener("keydown", onWindowKeydown);
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = "e2e-bridge-checkbox";
    document.body.append(input, btn, checkbox);

    try {
      installE2eHarnessProbe(globalThis as unknown as Parameters<typeof installE2eHarnessProbe>[0], {
        listen: async (_event, handler) => {
          commandHandler = handler;
          return unlistenSpy;
        },
        invoke: async (cmd, args) => {
          invoked.push({ cmd, args });
          return undefined;
        },
      });

      await vi.waitFor(() => {
        expect(invoked.some((c) => c.cmd === "e2e_bridge_ready")).toBe(true);
      });
      expect(commandHandler).not.toBeNull();

      await commandHandler!({ payload: { id: "e2e-1", op: "ping" } });
      await commandHandler!({ payload: { id: "e2e-2", op: "pushDialogPath", args: { path: "/tmp/ws-1" } } });
      await commandHandler!({ payload: { id: "e2e-3", op: "type", args: { selector: "#e2e-bridge-input", text: "hello" } } });
      await commandHandler!({ payload: { id: "e2e-4", op: "click", args: { selector: "#e2e-bridge-btn" } } });
      await commandHandler!({ payload: { id: "e2e-5", op: "query", args: { selector: "#e2e-bridge-btn" } } });
      await commandHandler!({ payload: { id: "e2e-6", op: "unknownOp" } });
      await commandHandler!({
        payload: { id: "e2e-7", op: "insertText", args: { selector: "#e2e-bridge-input", text: "world", clear: true } },
      });
      await commandHandler!({
        payload: { id: "e2e-8", op: "key", args: { selector: "#e2e-bridge-input", key: "s", modifiers: ["meta"] } },
      });
      await commandHandler!({
        payload: { id: "e2e-9", op: "key", args: { key: "Escape", global: true } },
      });
      await commandHandler!({
        payload: { id: "e2e-10", op: "setChecked", args: { selector: "#e2e-bridge-checkbox", checked: true } },
      });
      await commandHandler!({
        payload: { id: "e2e-11", op: "dblclick", args: { selector: "#e2e-bridge-btn" } },
      });
      input.focus();
      input.setSelectionRange(0, 2);
      await commandHandler!({ payload: { id: "e2e-12", op: "selection" } });
      await commandHandler!({
        payload: { id: "e2e-13", op: "key", args: { selector: "#e2e-bridge-input", key: "F2" } },
      });
      await commandHandler!({
        payload: { id: "e2e-14", op: "key", args: { selector: "#e2e-bridge-input", key: "ArrowDown" } },
      });
      const originalElementFromPoint = document.elementFromPoint;
      document.elementFromPoint = () => btn;
      try {
        await commandHandler!({
          payload: { id: "e2e-15", op: "clickAt", args: { x: 12, y: 34 } },
        });
      } finally {
        document.elementFromPoint = originalElementFromPoint;
      }

      const responses = invoked
        .filter((c) => c.cmd === "e2e_bridge_response")
        .map((c) => c.args?.response as { id: string; ok: boolean; result?: Record<string, unknown>; error?: { code: string } });

      expect(responses.find((r) => r.id === "e2e-1")).toMatchObject({ ok: true, result: { pong: true } });
      expect(responses.find((r) => r.id === "e2e-2")).toMatchObject({ ok: true, result: { queueLength: 1 } });
      expect((globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: string[] }).__BINDER_E2E_DIALOG_QUEUE__).toEqual(["/tmp/ws-1"]);
      expect(responses.find((r) => r.id === "e2e-3")).toMatchObject({ ok: true, result: { typed: true, value: "hello" } });
      expect(responses.find((r) => r.id === "e2e-4")).toMatchObject({ ok: true, result: { clicked: true, text: "提交" } });
      expect(clicked).toHaveBeenCalledTimes(2);
      expect(responses.find((r) => r.id === "e2e-5")).toMatchObject({ ok: true, result: { count: 1 } });
      expect((responses.find((r) => r.id === "e2e-5")?.result as {
        elements: Array<{ rect: Record<string, number>; styles: Record<string, string> }>;
      }).elements[0]).toMatchObject({
        rect: expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) }),
        styles: expect.objectContaining({ display: expect.any(String), color: expect.any(String) }),
      });
      expect(responses.find((r) => r.id === "e2e-6")).toMatchObject({ ok: false, error: { code: "E2E_UNSUPPORTED_OP" } });
      expect(responses.find((r) => r.id === "e2e-7")).toMatchObject({
        ok: true,
        result: { inserted: true, method: "native-input", value: "world" },
      });
      expect(responses.find((r) => r.id === "e2e-8")).toMatchObject({
        ok: true,
        result: { dispatched: true, key: "s", code: "KeyS" },
      });
      expect(keydowns).toHaveLength(3);
      expect(keydowns[0]).toMatchObject({ key: "s", metaKey: true, ctrlKey: false });
      expect(keydowns[1]).toMatchObject({ key: "F2" });
      expect(keydowns[2]).toMatchObject({ key: "ArrowDown" });
      expect(responses.find((r) => r.id === "e2e-9")).toMatchObject({
        ok: true,
        result: { dispatched: true, key: "Escape", target: "window" },
      });
      expect(windowKeydowns.some((event) => event.key === "Escape")).toBe(true);
      expect(responses.find((r) => r.id === "e2e-10")).toMatchObject({
        ok: true,
        result: { checked: true },
      });
      expect(checkbox.checked).toBe(true);
      expect(responses.find((r) => r.id === "e2e-11")).toMatchObject({
        ok: true,
        result: { doubleClicked: true, text: "提交" },
      });
      expect(dblclicks).toHaveBeenCalledTimes(1);
      expect(responses.find((r) => r.id === "e2e-12")).toMatchObject({
        ok: true,
        result: { kind: "input", value: "world", start: 0, end: 2, collapsed: false },
      });
      expect(responses.find((r) => r.id === "e2e-13")).toMatchObject({
        ok: true,
        result: { dispatched: true, key: "F2", code: "F2" },
      });
      expect(responses.find((r) => r.id === "e2e-14")).toMatchObject({
        ok: true,
        result: { dispatched: true, key: "ArrowDown", code: "ArrowDown" },
      });
      expect(responses.find((r) => r.id === "e2e-15")).toMatchObject({
        ok: true,
        result: { clickedAt: { x: 12, y: 34 }, tag: "button" },
      });
      expect(clicked).toHaveBeenCalledTimes(2);
      expect(keydowns.map((event) => event.key)).toEqual(expect.arrayContaining(["s", "F2", "ArrowDown"]));
    } finally {
      delete (globalThis as { __BINDER_E2E_DIALOG_QUEUE__?: string[] }).__BINDER_E2E_DIALOG_QUEUE__;
      window.removeEventListener("keydown", onWindowKeydown);
      input.remove();
      btn.remove();
      checkbox.remove();
    }
  });


});
