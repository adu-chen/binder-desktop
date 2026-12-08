import JSZip from "jszip";
import { previewMetadata } from "../documentLayout/previewAdapter";
import { parseDocx, readSections } from "../docxEngine/index";
import { defaultPageSetup } from "../store/edViewPrefsStore";

async function buildBlankDocx(): Promise<Uint8Array> {
  const xmlDecl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `${xmlDecl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    "_rels/.rels",
    `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    "word/document.xml",
    `${xmlDecl}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/>` +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>' +
      '</w:body></w:document>',
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "@tiptap/pm/model";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
}));

import { invoke } from "@tauri-apps/api/core";
import {
  DOC_REF_MIME,
  SELECTION_REF_MIME,
  bindActiveEditorDocument,
  clearActiveEditorBinding,
  registerActiveSaveHandler,
  blockTextLength,
  charOffsetInBlock,
  getActiveEditorBinding,
  findTopBlockSnapshotById,
  getTopBlockIdByIndex,
  getTopBlockSnapshotByIndex,
  isActiveEditorBoundTo,
  readDocRefData,
  readSelectionRefData,
  registerEditor,
  resolveSelectionAnchor,
  writeDocRefData,
  writeSelectionRefData,
} from "./edLocate";
import { REFERENCE_MIME } from "./referencePayload";
import {
  openDocument,
  restoreSessionSnapshots,
  saveAllOpenDocuments,
  saveDocxDocument,
  saveDocument,
  saveMarkdownDocument,
} from "./edService";
import { edStore } from "../store/edStore";
import { deStore } from "../store/deStore";
import { wsStore } from "../store/wsStore";
import { tabsStore } from "../store/tabsStore";
import { closeStore } from "../store/closeStore";
import { workspaceShell } from "../store/workspaceShell";
import { serializeMarkdownFromHtml } from "../components/ed/markdown/markdownCodec";

// Migrated intact from src/services/edLocate.test.ts
{
// covers: BR-ED-DATA-004
// 字符锚纯逻辑：偏移定义在块内纯文本平面（textBetween 语义，叶子内联 1 字符占位对齐 PM pos）；
// 单块选区精确区间；跨块选区锚定首块（截首块文本尾）；折叠/无 blockId → null。
// 用 prosemirror-model 最小 schema 构造真实 doc（不依赖 TipTap 运行时/jsdom）。

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { blockId: { default: null } },
    },
    hardBreak: { group: "inline", inline: true }, // 叶子内联（nodeSize=1）
    text: { group: "inline" },
  },
});

beforeEach(() => registerEditor(null));

/** 构造段落（可含 hardBreak 叶子）。 */
function p(blockId: string | null, ...parts: (string | "BR")[]) {
  const content = parts.map((x) => (x === "BR" ? schema.node("hardBreak") : schema.text(x)));
  return schema.node("paragraph", { blockId }, content);
}

function transfer() {
  const values = new Map<string, string>();
  return {
    values,
    getData(type: string) {
      return values.get(type) ?? "";
    },
    setData(type: string, data: string) {
      values.set(type, data);
    },
  };
}

describe("edLocate · 块内纯文本偏移（BR-ED-DATA-004 偏移平面）", () => {
  it("纯文本块：偏移 = 文本位置（含中文）", () => {
    const block = p("b1", "你好 world");
    expect(blockTextLength(block)).toBe(8); // 你好+空格+world
    expect(charOffsetInBlock(block, 0)).toBe(0);
    expect(charOffsetInBlock(block, 2)).toBe(2); // "你好" 后
    expect(charOffsetInBlock(block, 8)).toBe(8);
  });

  it("叶子内联节点（hardBreak）以 1 字符占位对齐 pos", () => {
    const block = p("b1", "ab", "BR", "cd"); // pos: a(0)b(1) BR(2) c(3)d(4)
    expect(blockTextLength(block)).toBe(5); // "ab￼cd"
    expect(charOffsetInBlock(block, 3)).toBe(3); // BR 之后 = 偏移 3
  });

  it("越界钳制（不抛错，安全上界）", () => {
    const block = p("b1", "abc");
    expect(charOffsetInBlock(block, 99)).toBe(3);
    expect(charOffsetInBlock(block, -5)).toBe(0);
  });
});

describe("edLocate · resolveSelectionAnchor", () => {
  // doc: [p1 "第一段落"(4字)] [p2 "第二段"(3字)]；p1 内容 pos 1..5，p2 内容 pos 7..10
  const doc = schema.node("doc", null, [p("b1", "第一段落"), p("b2", "第二段")]);

  it("单块选区 → 精确区间", () => {
    // 选 "一段"（p1 内偏移 1..3）：doc pos 2..4
    expect(resolveSelectionAnchor(doc, 2, 4)).toEqual({ blockId: "b1", start: 1, end: 3 });
  });

  it("整块选区 → 0..文本长", () => {
    expect(resolveSelectionAnchor(doc, 1, 5)).toEqual({ blockId: "b1", start: 0, end: 4 });
  });

  it("跨块选区 → 锚定首块并携带完整 blockIds 与末块 endOffset", () => {
    // 从 p1 偏移 2 跨到 p2 偏移 2（pos 9 = p2 内容起点 7 + 2）
    expect(resolveSelectionAnchor(doc, 3, 9)).toEqual({
      blockId: "b1",
      start: 2,
      end: 4,
      blockIds: ["b1", "b2"],
      endOffset: 2,
    });
  });

  it("折叠选区 → null；无 blockId 块 → null", () => {
    expect(resolveSelectionAnchor(doc, 3, 3)).toBeNull();
    const noId = schema.node("doc", null, [p(null, "无锚段")]);
    expect(resolveSelectionAnchor(noId, 1, 3)).toBeNull();
  });

  it("第二块内选区 → 正确归属 b2 且偏移按块内计", () => {
    // p2 内容 pos 从 7 开始；选 "二段"（p2 偏移 1..3）→ doc pos 8..10
    expect(resolveSelectionAnchor(doc, 8, 10)).toEqual({ blockId: "b2", start: 1, end: 3 });
  });

  // covers: BR-ED-DATA-004
  it("AllSelection（0..doc.content.size）在容器块起始文档上回落到首个内容块并收集全部 blockIds", () => {
    const listSchema = new Schema({
      nodes: {
        doc: { content: "block+" },
        bulletList: { group: "block", content: "listItem+" },
        listItem: {
          content: "paragraph+",
          attrs: { blockId: { default: null } },
        },
        paragraph: {
          group: "block",
          content: "text*",
          attrs: { blockId: { default: null } },
        },
        text: {},
      },
    });
    const listDoc = listSchema.node("doc", null, [
      listSchema.node("bulletList", null, [
        listSchema.node("listItem", { blockId: "li-1" }, [
          listSchema.node("paragraph", { blockId: null }, [listSchema.text("条目一")]),
        ]),
        listSchema.node("listItem", { blockId: "li-2" }, [
          listSchema.node("paragraph", { blockId: null }, [listSchema.text("条目二")]),
        ]),
      ]),
    ]);
    expect(resolveSelectionAnchor(listDoc, 0, listDoc.content.size)).toEqual({
      blockId: "li-1",
      start: 0,
      end: 3,
      blockIds: ["li-1", "li-2"],
      endOffset: 3,
    });
  });
});

describe("edLocate · block_index → blockId", () => {
  const doc = schema.node("doc", null, [p("b1", "第一段落"), p("b2", "第二段"), p(null, "无锚段")]);

  it("按 0 起块号返回对应稳定 blockId", () => {
    expect(getTopBlockIdByIndex(doc, 0)).toBe("b1");
    expect(getTopBlockIdByIndex(doc, 1)).toBe("b2");
  });

  it("越界、负数、无 blockId 块不产生错位锚", () => {
    expect(getTopBlockIdByIndex(doc, -1)).toBeNull();
    expect(getTopBlockIdByIndex(doc, 3)).toBeNull();
    expect(getTopBlockIdByIndex(doc, 2)).toBeNull();
  });

  it("按 block_index / blockId 返回同一目标块快照，before 文本来自该块", () => {
    const byIndex = getTopBlockSnapshotByIndex(doc, 1);
    expect(byIndex).toMatchObject({ blockId: "b2", index: 1, text: "第二段" });
    expect(byIndex?.contentFrom).toBeGreaterThan(byIndex?.pos ?? -1);
    expect(byIndex?.contentTo).toBeGreaterThan(byIndex?.contentFrom ?? -1);

    expect(findTopBlockSnapshotById(doc, "b2")).toEqual(byIndex);
    expect(getTopBlockSnapshotByIndex(doc, 3)).toBeNull();
    expect(findTopBlockSnapshotById(doc, "missing")).toBeNull();
  });
});

describe("edLocate · active editor binding", () => {
  it("记录并校验 ProseMirror 当前承载的文档身份", () => {
    registerEditor(null);
    bindActiveEditorDocument({ relPath: "notes/a.md", loadSeq: 3, editFormat: "text" });

    expect(getActiveEditorBinding()).toEqual({ relPath: "notes/a.md", loadSeq: 3, editFormat: "text" });
    expect(isActiveEditorBoundTo("notes/a.md", 3, "text")).toBe(true);
    expect(isActiveEditorBoundTo("notes/b.md", 3, "text")).toBe(false);
    expect(isActiveEditorBoundTo("notes/a.md", 4, "text")).toBe(false);
    expect(isActiveEditorBoundTo("notes/a.md", 3, "html")).toBe(false);
  });

  it("registerEditor(null) 清空旧绑定，避免卸载后继续信任旧正文", () => {
    bindActiveEditorDocument({ relPath: "notes/a.md", loadSeq: 1, editFormat: "text" });
    registerEditor(null);

    expect(getActiveEditorBinding()).toBeNull();
    expect(isActiveEditorBoundTo("notes/a.md", 1, "text")).toBe(false);
  });
});

describe("edLocate · 引用拖拽/粘贴数据契约", () => {
  it("写入并读取文档引用 MIME，同时提供 text/plain 兜底文本", () => {
    const dt = transfer();

    writeDocRefData(dt, "notes/a.md");

    expect(dt.values.get(DOC_REF_MIME)).toBe(JSON.stringify({ relPath: "notes/a.md" }));
    expect(JSON.parse(dt.values.get(REFERENCE_MIME) ?? "{}")).toEqual({ kind: "doc", relPath: "notes/a.md" });
    expect(dt.values.get("text/plain")).toBe("notes/a.md");
    expect(readDocRefData(dt)).toEqual({ relPath: "notes/a.md" });
  });

  it("忽略空路径或损坏的文档引用 payload", () => {
    const dt = transfer();
    dt.setData(DOC_REF_MIME, JSON.stringify({ relPath: "" }));
    expect(readDocRefData(dt)).toBeNull();

    dt.setData(DOC_REF_MIME, "{");
    expect(readDocRefData(dt)).toBeNull();
  });

  it("写入并读取 SelectionRef MIME，同时提供选区文本兜底", () => {
    const dt = transfer();
    const ref = {
      path: "notes/a.md",
      blockId: "block-1",
      start: 2,
      end: 5,
      text: "选中的内容",
    };

    writeSelectionRefData(dt, ref);

    expect(dt.values.get(SELECTION_REF_MIME)).toBe(JSON.stringify(ref));
    expect(JSON.parse(dt.values.get(REFERENCE_MIME) ?? "{}")).toEqual({
      kind: "selection",
      relPath: "notes/a.md",
      blockId: "block-1",
      start: 2,
      end: 5,
      text: "选中的内容",
    });
    expect(dt.values.get("text/plain")).toBe("选中的内容");
    expect(readSelectionRefData(dt)).toEqual(ref);
  });

  it("忽略字段不完整或损坏的 SelectionRef payload", () => {
    const dt = transfer();
    dt.setData(SELECTION_REF_MIME, JSON.stringify({ path: "notes/a.md", blockId: "b1" }));
    expect(readSelectionRefData(dt)).toBeNull();

    dt.setData(SELECTION_REF_MIME, "{");
    expect(readSelectionRefData(dt)).toBeNull();
  });
});
}
// Migrated intact from src/services/edService.test.ts
{
const invokeMock = vi.mocked(invoke);
const ok = <T>(result: T) => ({ correlation_id: "c", result });
const fail = (code: string) => ({ correlation_id: "c", error: { code, message: "失败", retriable: false, reauth_required: false } });

beforeEach(() => {
  invokeMock.mockReset();
  edStore.reset();
  deStore.reset();
  wsStore.reset();
  edStore.loadDoc("a.md", "content", 100);
});

describe("edService 保存契约", () => {
  function addAppliedPendingDiff(relPath = "a.md", after = "after") {
    deStore.addDiff({
      diffId: "d-save",
      blockId: "b1",
      relPath,
      title: "待保存修改",
      before: "before",
      after,
      state: "pending",
    });
    deStore.markDraftApplied("d-save", "before", "dirty", after);
  }

  function commandNames() {
    return invokeMock.mock.calls.map(([, args]) => (args as { request: { command: string } }).request.command);
  }

  // covers: BR-WS-OBS-001
  it("保存成功 → setBaseline 刷新基线；saved 态由 SM-WS-01 广播投影", async () => {
    invokeMock.mockResolvedValue(ok({ baseline: 200 }));
    edStore.markDirty();
    expect(edStore.getSnapshot().tabState).toBe("dirty");
    const r = await saveDocument("new content");
    expect(r).toEqual({ ok: true });
    expect(edStore.getSnapshot()).toMatchObject({ baseline: 200, tabState: "dirty" });
    edStore.applyWsSaveState("a.md", "Saved");
    expect(edStore.getSnapshot().tabState).toBe("saved");
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({
      request: {
        command: "ws.save_doc",
        params: { relPath: "a.md", content: "new content", baseline: 100, override: false },
      },
    });
    expect(vi.mocked(invoke).mock.calls[1][1]).toMatchObject({
      request: {
        command: "ed.persist_session_snapshot",
        params: {
          snapshot: {
            relPath: "a.md",
            content: "new content",
            editFormat: "text",
            dirty: false,
          },
        },
      },
    });
  });

  // covers: BR-ED-STATE-003
  it("保存冲突 → 保持 dirty 并返回 conflict，等待用户显式覆盖或重载", async () => {
    invokeMock.mockResolvedValue(fail("WS_SAVE_CONFLICT"));
    const r = await saveDocument("content");
    expect(r).toMatchObject({ ok: false, conflict: true });
    expect(edStore.getSnapshot().tabState).toBe("dirty");
  });

  it("保存失败 → dirty 态（不谎称已存）", async () => {
    invokeMock.mockResolvedValue(fail("WS_IO_ERROR"));
    const r = await saveDocument("content");
    expect(r).toMatchObject({ ok: false });
    expect(edStore.getSnapshot().tabState).toBe("dirty");
  });

  // covers: BR-ED-STATE-003, BR-WS-OBS-001
  it("旧文本草稿缺基准且目标存在：先保留内容并要求确认，确认后仍检查读写竞态", async () => {
    // 真正的新建会话不借旧快照恢复分支绕过 WS_EXISTS，即使传入 override 也不读盘冒认基准。
    edStore.openDoc("new.txt");
    edStore.updateContent("new.txt", "新建内容");
    invokeMock.mockResolvedValueOnce(fail("WS_EXISTS"));
    await expect(saveDocument("新建内容", true)).resolves.toMatchObject({ ok: false, conflict: false });
    expect(commandNames()).toEqual(["ws.save_doc"]);
    invokeMock.mockClear();
    edStore.restoreSnapshots([{
      relPath: "legacy.txt", content: "待保存正文", baseline: null, editFormat: "text",
      contentFormat: "text", dirty: true, sessionVersion: 2, contentHash: "legacy", capturedAt: 1,
      source: "open_editor_session",
    }], "legacy.txt");
    invokeMock.mockResolvedValueOnce(fail("WS_EXISTS"));
    await expect(saveDocument("待保存正文")).resolves.toMatchObject({ ok: false, conflict: true });
    expect(commandNames()).toEqual(["ws.save_doc"]);
    expect(edStore.getSnapshot()).toMatchObject({ baseline: null, loadedContent: "待保存正文", tabState: "dirty" });

    invokeMock.mockResolvedValueOnce(ok({ content: "外部版本", baseline: "12345678901234567890" }));
    invokeMock.mockResolvedValueOnce(fail("WS_SAVE_CONFLICT"));
    await expect(saveDocument("待保存正文", true)).resolves.toMatchObject({ ok: false, conflict: true });
    expect(invokeMock.mock.calls[2][1]).toMatchObject({ request: {
      command: "ws.save_doc", params: { baseline: "12345678901234567890", override: false },
    } });
    expect(edStore.getSnapshot().tabState).toBe("dirty");

    invokeMock.mockResolvedValueOnce(ok({ content: "外部版本", baseline: "12345678901234567891" }));
    invokeMock.mockResolvedValueOnce(ok({ baseline: "new-baseline" }));
    invokeMock.mockResolvedValueOnce(ok({}));
    await expect(saveDocument("待保存正文", true)).resolves.toEqual({ ok: true });
    expect(edStore.getSnapshot().baseline).toBe("new-baseline");
  });

  it("旧草稿确认后读盘失败仍保持原始正文和脏态，不尝试写盘", async () => {
    edStore.restoreSnapshots([{
      relPath: "legacy.txt", content: "保留正文", baseline: null, editFormat: "text",
      contentFormat: "text", dirty: true, sessionVersion: 2, contentHash: "legacy", capturedAt: 1,
      source: "open_editor_session",
    }], "legacy.txt");
    invokeMock.mockResolvedValueOnce(fail("WS_READ_FAILED"));
    await expect(saveDocument("保留正文", true)).resolves.toMatchObject({ ok: false });
    expect(commandNames()).toEqual(["ws.read_doc"]);
    expect(edStore.getSnapshot()).toMatchObject({ baseline: null, loadedContent: "保留正文", tabState: "dirty" });
  });

  it("无打开文档 → 不保存", async () => {
    edStore.reset();
    const r = await saveDocument("x");
    expect(r).toMatchObject({ ok: false });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  // covers: BR-CORE-STATE-001
  it("保存即接受：先持久化 accepted，再写盘，成功后才显示已保存", async () => {
    addAppliedPendingDiff();
    invokeMock.mockImplementation((_command, args) => {
      const command = (args as { request: { command: string } }).request.command;
      if (command === "de.accept_draft_diff") return Promise.resolve(ok({ accepted: true }));
      if (command === "ws.save_doc") return Promise.resolve(ok({ baseline: 200 }));
      return Promise.resolve(ok({}));
    });

    await expect(saveDocument("after")).resolves.toEqual({ ok: true });
    expect(commandNames().slice(0, 2)).toEqual(["de.accept_draft_diff", "ws.save_doc"]);
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({ state: "accepted", draftSaved: true });
  });

  it("保存失败后仍保留已接受、待保存，不伪造 draftSaved", async () => {
    addAppliedPendingDiff();
    invokeMock.mockImplementation((_command, args) => {
      const command = (args as { request: { command: string } }).request.command;
      if (command === "de.accept_draft_diff") return Promise.resolve(ok({ accepted: true }));
      if (command === "ws.save_doc") return Promise.resolve(fail("WS_SAVE_CONFLICT"));
      return Promise.resolve(ok({}));
    });

    await expect(saveDocument("after")).resolves.toMatchObject({ ok: false, conflict: true });
    expect(commandNames().slice(0, 2)).toEqual(["de.accept_draft_diff", "ws.save_doc"]);
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({ state: "accepted", draftSaved: false });
  });

  // covers: BR-CORE-STATE-001
  it("保存当前手动编辑时使旧 pending Diff 失效，而非把旧卡误裁决为接受", async () => {
    addAppliedPendingDiff();
    invokeMock.mockImplementation((_command, args) => {
      const command = (args as { request: { command: string } }).request.command;
      if (command === "de.expire_diff") return Promise.resolve(ok({ status: "expired" }));
      if (command === "ws.save_doc") return Promise.resolve(ok({ baseline: 200 }));
      return Promise.resolve(ok({}));
    });

    await expect(saveDocument("用户在预览后继续修改")).resolves.toEqual({ ok: true });

    expect(commandNames().slice(0, 2)).toEqual(["de.expire_diff", "ws.save_doc"]);
    expect(commandNames()).not.toContain("de.accept_draft_diff");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "expired",
      expiredReason: "document_revision_advanced",
    });
  });

  it("Markdown 与 DOCX 保存同样先接受已应用 pending Diff", async () => {
    const JSZip = (await import("jszip")).default;
    const { setDocxV2BaseSession } = await import("../docxEngine/index");
    const reply = (_command: unknown, args: unknown) => {
      const command = (args as { request: { command: string } }).request.command;
      if (command === "de.accept_draft_diff") return Promise.resolve(ok({ accepted: true }));
      if (command === "ws.save_doc" || command === "doc.save_ooxml_package") return Promise.resolve(ok({ baseline: 201 }));
      return Promise.resolve(ok({}));
    };

    addAppliedPendingDiff();
    invokeMock.mockImplementation(reply);
    await expect(saveMarkdownDocument("# disk", "after", "html")).resolves.toEqual({ ok: true });
    expect(commandNames().slice(0, 2)).toEqual(["de.accept_draft_diff", "ws.save_doc"]);

    invokeMock.mockReset();
    edStore.reset();
    deStore.reset();
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>content</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const pmDoc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "saved" }] }] };
    edStore.loadDoc("a.draft.docx", JSON.stringify(pmDoc), 101, null, "html", "html");
    setDocxV2BaseSession("a.draft.docx", baseBytes, pmDoc);
    addAppliedPendingDiff("a.draft.docx", JSON.stringify(pmDoc));
    deStore.attachMeta("d-save", {
      patchKind: "image_ops",
      imageOpsPayload: {
        base: { sessionVersion: 1, contentHash: "h1" },
        operations: [{
          op: "resize_image",
          imageId: "image-stable",
          fingerprint: "fp-current",
          width: 240,
        }],
      },
    });
    invokeMock.mockImplementation(reply);
    await expect(saveDocxDocument(JSON.stringify(pmDoc))).resolves.toEqual({ ok: true });
    expect(commandNames().slice(0, 2)).toEqual(["de.accept_draft_diff", "doc.save_ooxml_package"]);
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      patchKind: "image_ops",
      state: "accepted",
      draftSaved: true,
    });
  });

  // covers: BR-CORE-STATE-001
  it("Wave 4 F2：DOCX 2.0 活跃标签连续预览 2 张 ude_batch（draftAfterContent 为 HTML），Cmd+S 传 PM JSON 时自动接受而非误标过期；手工改写正文后保存仍触发过期", async () => {
    const relPath = "wave4-f2.draft.docx";
    const { setDocxV2BaseSession, updateDocxV2PmDoc } = await import("../docxEngine/v2SessionStore");
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>init</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    const pm1 = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b_p_1" }, content: [{ type: "text", text: "第一张改写" }] }] };
    const pm2 = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b_p_1" }, content: [{ type: "text", text: "第二张改写" }] }] };
    const html1 = `<p data-block-id="b_p_1">第一张改写</p>`;
    const html2 = `<p data-block-id="b_p_1">第二张改写</p>`;

    edStore.loadDoc(relPath, `<p data-block-id="b_p_1">init</p>`, 201, null, "html", "html");
    setDocxV2BaseSession(relPath, baseBytes, pm1);

    // 1. 活跃标签顺序预览 2 张 ude_batch Diff（Editor.tsx:3681 将 draftAfterContent 存为 HTML，并同步 updateContent）
    deStore.addDiff({
      diffId: "d-ude-1",
      blockId: "b_p_1",
      relPath,
      title: "UDE #1",
      before: "init",
      after: "第一张改写",
      state: "pending",
    });
    deStore.attachMeta("d-ude-1", { patchKind: "ude_batch" });
    deStore.markDraftApplied("d-ude-1", `<p data-block-id="b_p_1">init</p>`, "clean", html1, pm1);
    edStore.updateContent(relPath, html1);

    deStore.addDiff({
      diffId: "d-ude-2",
      blockId: "b_p_1",
      relPath,
      title: "UDE #2",
      before: "第一张改写",
      after: "第二张改写",
      state: "pending",
    });
    deStore.attachMeta("d-ude-2", { patchKind: "ude_batch" });
    deStore.markDraftApplied("d-ude-2", html1, "pending_diff", html2, pm1);
    edStore.updateContent(relPath, html2);
    // 模拟 Editor.tsx 惰性更新 v2Session.pmDoc 到最新 pm2
    updateDocxV2PmDoc(relPath, () => pm2);

    const reply = async (_cmd: string, payload?: unknown) => {
      const name = (payload as { request?: { command?: string } })?.request?.command;
      if (name === "de.accept_draft_diff") return ok({ accepted: true });
      if (name === "de.expire_diff") return ok({ expired: true });
      if (name === "doc.save_ooxml_package") return ok({ baseline: 202 });
      return ok({});
    };
    invokeMock.mockImplementation(reply);

    // 不改正文直接 Cmd+S（Editor.tsx:3188 传入 JSON.stringify(pm2) + pm2）
    await expect(saveDocxDocument(JSON.stringify(pm2), undefined, undefined, undefined, pm2)).resolves.toEqual({ ok: true });
    const cmds = commandNames();
    expect(cmds.filter((c) => c === "de.accept_draft_diff")).toHaveLength(2);
    expect(cmds).not.toContain("de.expire_diff");
    expect(deStore.getSnapshot().diffs.every((d) => d.state === "accepted" && d.draftSaved)).toBe(true);

    // 2. 验证用户手工修改正文后保存仍正确触发 ED_DRAFT_BASE_ADVANCED 过期
    invokeMock.mockReset();
    deStore.reset();
    const html3 = `<p data-block-id="b_p_1">第三张预览</p>`;
    const pm3 = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b_p_1" }, content: [{ type: "text", text: "第三张预览" }] }] };
    const htmlManual = `<p data-block-id="b_p_1">用户手工改写正文</p>`;
    const pmManual = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b_p_1" }, content: [{ type: "text", text: "用户手工改写正文" }] }] };

    deStore.addDiff({
      diffId: "d-ude-3",
      blockId: "b_p_1",
      relPath,
      title: "UDE #3",
      before: "第二张改写",
      after: "第三张预览",
      state: "pending",
    });
    deStore.attachMeta("d-ude-3", { patchKind: "ude_batch" });
    deStore.markDraftApplied("d-ude-3", html2, "clean", html3, pm2);
    // 用户随后手工改写了正文，同步更新 session.content 与 v2 pmDoc
    edStore.updateContent(relPath, htmlManual);
    updateDocxV2PmDoc(relPath, () => pmManual);

    invokeMock.mockImplementation(reply);
    await expect(saveDocxDocument(JSON.stringify(pmManual), undefined, undefined, undefined, pmManual)).resolves.toEqual({ ok: true });
    const manualCmds = commandNames();
    expect(manualCmds).toContain("de.expire_diff");
    expect(manualCmds).not.toContain("de.accept_draft_diff");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      diffId: "d-ude-3",
      state: "expired",
      errorCode: "ED_DRAFT_BASE_ADVANCED",
    });
  });
});

describe("edService openDocument 路由（BR-ED-DATA-002 md/docx 统一编辑模型）", () => {
  // covers: BR-ED-DATA-002
  it("md → Markdown Codec 终态模型（editFormat=markdown/contentFormat=html）", async () => {
    edStore.reset();
    invokeMock.mockResolvedValue(ok({ content: "# md", baseline: 11 }));
    await openDocument("notes/x.md");
    const s = edStore.getSnapshot();
    expect(s).toMatchObject({ openPath: "notes/x.md", editFormat: "markdown", contentFormat: "html", baseline: 11 });
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({ request: { command: "ws.read_doc" } });
    expect(vi.mocked(invoke).mock.calls[1][1]).toMatchObject({
      request: {
        command: "ed.persist_session_snapshot",
        params: { snapshot: { relPath: "notes/x.md", editFormat: "markdown", contentFormat: "html", dirty: false } },
      },
    });
  });

  async function makeMinimalDocxBase64(text: string): Promise<string> {
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    );
    zip.file(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`,
    );
    return zip.generateAsync({ type: "base64" });
  }

  it("*.draft.docx → doc.open_ooxml_package DOCX 2.0 零 HTML 装载并写入 v2SessionStore", async () => {
    const { clearDocxV2Session, getDocxV2Session } = await import("../docxEngine/index");
    edStore.reset();
    clearDocxV2Session("notes/y.draft.docx");
    const b64 = await makeMinimalDocxBase64("零HTML段落");
    invokeMock.mockResolvedValue(ok({
      format: "ooxml",
      docx_base64: b64,
      baseline: 22,
      page_setup: null,
    }));
    await openDocument("notes/y.draft.docx");
    const s = edStore.getSnapshot();
    expect(s).toMatchObject({ openPath: "notes/y.draft.docx", editFormat: "html", baseline: 22 });
    const parsedDoc = JSON.parse(s.loadedContent ?? "") as { type: string };
    expect(parsedDoc.type).toBe("doc");
    expect(s.loadedContent).toContain("零HTML段落");
    expect(getDocxV2Session("notes/y.draft.docx")?.baseBytes.byteLength).toBeGreaterThan(0);
    expect(getDocxV2Session("notes/y.draft.docx")?.pmDoc?.type).toBe("doc");
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({ request: { command: "doc.open_ooxml_package" } });
    expect(vi.mocked(invoke).mock.calls[1][1]).toMatchObject({
      request: {
        command: "ed.persist_session_snapshot",
        params: {
          snapshot: {
            relPath: "notes/y.draft.docx",
            baseline: 22,
            editFormat: "html",
            dirty: false,
          },
        },
      },
    });
    clearDocxV2Session("notes/y.draft.docx");
  });

  it("后端登记的 BDocx 普通 .docx → doc.open_ooxml_package 零 HTML 模型", async () => {
    const { clearDocxV2Session } = await import("../docxEngine/index");
    edStore.reset();
    clearDocxV2Session("notes/generated.docx");
    wsStore._projectDocs([{ relPath: "notes/generated.docx", docType: "docx", isDir: false, isBDocx: true }]);
    const b64 = await makeMinimalDocxBase64("生成文档");
    invokeMock.mockResolvedValue(ok({ format: "ooxml", docx_base64: b64, baseline: 23, page_setup: null }));
    await openDocument("notes/generated.docx");
    expect(edStore.getSnapshot()).toMatchObject({
      openPath: "notes/generated.docx",
      editFormat: "html",
      baseline: 23,
    });
    expect(JSON.parse(edStore.getSnapshot().loadedContent ?? "")).toMatchObject({ type: "doc" });
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({ request: { command: "doc.open_ooxml_package" } });
    clearDocxV2Session("notes/generated.docx");
  });

  it("BDocx openDocument 与 saveDocxDocument 保留 pageSetup 并优先走 doc.save_ooxml_package", async () => {
    const { clearDocxV2Session } = await import("../docxEngine/index");
    edStore.reset();
    clearDocxV2Session("notes/layout.draft.docx");
    const initialSetup = {
      paperSize: "A4",
      orientation: "portrait",
      marginTopMm: 25.4,
      marginRightMm: 25.4,
      marginBottomMm: 25.4,
      marginLeftMm: 25.4,
      columns: 1,
      pageColor: null,
      headerText: "初始页眉",
      footerText: null,
      showPageNumber: false,
      watermark: null,
    };
    const b64 = await makeMinimalDocxBase64("正文");
    invokeMock.mockResolvedValueOnce(ok({
      format: "ooxml",
      docx_base64: b64,
      baseline: 30,
      page_setup: initialSetup,
    }));
    invokeMock.mockResolvedValueOnce(ok({}));

    await openDocument("notes/layout.draft.docx");
    expect(edStore.getSnapshot().pageSetup).toEqual(initialSetup);
    expect(invokeMock.mock.calls[1][1]).toMatchObject({
      request: {
        command: "ed.persist_session_snapshot",
        params: {
          snapshot: expect.objectContaining({
            relPath: "notes/layout.draft.docx",
            pageSetup: initialSetup,
          }),
        },
      },
    });

    const updatedSetup = { ...initialSetup, orientation: "landscape", columns: 2, showPageNumber: true };
    edStore.setPageSetup("notes/layout.draft.docx", updatedSetup);
    invokeMock.mockResolvedValueOnce(ok({ baseline: 31 }));
    invokeMock.mockResolvedValueOnce(ok({}));

    const outcome = await saveDocxDocument("<p>正文</p>");
    expect(outcome).toEqual({ ok: true });
    expect(invokeMock.mock.calls[2][1]).toMatchObject({
      request: {
        command: "doc.save_ooxml_package",
        params: expect.objectContaining({
          relPath: "notes/layout.draft.docx",
          baseline: 30,
        }),
      },
    });
    clearDocxV2Session("notes/layout.draft.docx");
  });

  it(".html 独立文件 → ws.read_doc 富文本模型（editFormat=html_file）", async () => {
    edStore.reset();
    invokeMock.mockResolvedValue(ok({ content: '<p data-block-id="b1">页面</p>', baseline: 33 }));
    await openDocument("site/index.html");
    const s = edStore.getSnapshot();
    expect(s).toMatchObject({ openPath: "site/index.html", editFormat: "html_file", baseline: 33 });
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({ request: { command: "ws.read_doc" } });
    expect(vi.mocked(invoke).mock.calls[1][1]).toMatchObject({
      request: {
        command: "ed.persist_session_snapshot",
        params: {
          snapshot: {
            relPath: "site/index.html",
            content: '<p data-block-id="b1">页面</p>',
            editFormat: "html_file",
            dirty: false,
          },
        },
      },
    });
  });

  it("打开失败 → 撤销占位会话（不留假空文档）", async () => {
    edStore.reset();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    invokeMock.mockResolvedValue(fail("WS_NOT_FOUND"));
    await expect(openDocument("gone.md")).rejects.toMatchObject({ code: "WS_NOT_FOUND" });
    expect(edStore.getSnapshot().sessions["gone.md"]).toBeUndefined();
    expect(edStore.getSnapshot().openPath).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith("[ed-document-open]", expect.objectContaining({
      event: "document_open_failed",
      rel_path: "gone.md",
      error_code: "WS_NOT_FOUND",
    }));
    errorSpy.mockRestore();
  });

  it("迟到的打开结果只补全原会话，不能抢回当前编辑器", async () => {
    edStore.reset();
    const pending = new Map<string, (value: unknown) => void>();
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string; params: { relPath?: string } } }).request;
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      if (request.command === "ws.read_doc") {
        return new Promise((resolve) => {
          pending.set(request.params.relPath ?? "", resolve);
        });
      }
      throw new Error(`unexpected command ${request.command}`);
    });

    const first = openDocument("first.md");
    const second = openDocument("second.md");
    pending.get("second.md")?.(ok({ content: "第二份", baseline: 2 }));
    await second;
    pending.get("first.md")?.(ok({ content: "第一份", baseline: 1 }));
    await first;

    const state = edStore.getSnapshot();
    expect(state).toMatchObject({ openPath: "second.md", loadedContent: "<p>第二份</p>" });
    expect(state.sessions["first.md"]).toMatchObject({ content: "<p>第一份</p>", baseline: 1 });
  });
});

// covers: BR-ED-DATA-010
it("独立 HTML 的干净快照重读完整文件，未保存草稿沿用会话内容", async () => {
  const clean = { relPath: "demo.html", editFormat: "html_file", contentFormat: "text", content: "<p>投影</p>", dirty: false, contentHash: "old" };
  const draft = { ...clean, relPath: "draft.html", dirty: true };
  const content = "<!doctype html><canvas></canvas><script>draw()</script>";
  invokeMock.mockResolvedValueOnce(ok({ snapshots: [clean, draft] })).mockResolvedValueOnce(ok({ content, baseline: 2 }));
  const [restored, untouched] = await restoreSessionSnapshots();
  expect(restored).toMatchObject({ content, baseline: 2, contentFormat: "text", dirty: false });
  expect(restored.contentHash).not.toBe("old");
  expect(untouched).toEqual(draft);
});

describe("edService BDocx 持久会话媒体恢复", () => {
  it("先读取规范快照，再按原 baseline 恢复媒体显示地址", async () => {
    edStore.reset();
    const parsedLayout=await parseDocx(await buildBlankDocx());
    const restoredPageSetup={...defaultPageSetup(),layout:previewMetadata(parsedLayout,readSections(parsedLayout))};
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "ed.list_session_snapshots") {
        return Promise.resolve(ok({
          snapshots: [{
            relPath: "notes/image.draft.docx",
            content:
              '<p><img src="media/image1.png" data-binder-media-src="media/image1.png"></p>',
            baseline: "81",
            editFormat: "html",
            contentFormat: "html",
            source: "open_editor_session",
            dirty: true,
            sessionVersion: 3,
            contentHash: "h",
            capturedAt: 1,
          }],
        }));
      }
      if (request.command === "doc.restore_edit_media") {
        return Promise.resolve(ok({ baseline: "81", media_base: "/cache/81", page_setup: restoredPageSetup }));
      }
      throw new Error(`unexpected command ${request.command}`);
    });

    const snapshots = await restoreSessionSnapshots();
    expect(snapshots[0]).toMatchObject({ baseline: "81", dirty: true });
    expect(snapshots[0].content).toContain("asset://localhost//cache/81/media/image1.png");
    expect(snapshots[0].content).not.toContain("binder-docx-media-baseline");
  });

  it("已迁移且无图片的 BDocx 恢复持久 baseline，无需再次读取源文档", async () => {
    const parsedLayout=await parseDocx(await buildBlankDocx());
    const restoredPageSetup={...defaultPageSetup(),layout:previewMetadata(parsedLayout,readSections(parsedLayout))};
    invokeMock.mockResolvedValue(ok({
      snapshots: [{
        relPath: "notes/text-only.draft.docx",
        pageSetup: restoredPageSetup,
        content: "<p>正文</p>",
        baseline: "91",
        editFormat: "html",
        contentFormat: "html",
        source: "open_editor_session",
        dirty: true,
        sessionVersion: 2,
        contentHash: "h2",
        capturedAt: 1,
      }],
    }));
    const snapshots = await restoreSessionSnapshots();
    expect(snapshots[0]).toMatchObject({
      baseline: "91",
      content: "<p>正文</p>",
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("旧 dirty 快照缺 baseline 时不冒用当前磁盘基线恢复图片", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    invokeMock.mockResolvedValue(ok({
      snapshots: [{
        relPath: "notes/legacy.draft.docx",
        content: '<p><img src="media/image1.png"></p>',
        editFormat: "html",
        contentFormat: "html",
        source: "open_editor_session",
        dirty: true,
        sessionVersion: 2,
        contentHash: "legacy",
        capturedAt: 1,
      }],
    }));
    const snapshots = await restoreSessionSnapshots();
    expect(snapshots[0].baseline).toBeNull();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
// covers: BR-ED-DATA-003, BR-DOC-DATA-002
describe("versioned page metadata recovery and saved provenance",()=>{
  const snapshot=()=>({relPath:"layout.draft.docx",content:"<p>未保存文字</p>",baseline:"91",editFormat:"html",contentFormat:"html",source:"open_editor_session",dirty:true,sessionVersion:4,contentHash:"original",capturedAt:1});
  async function setup(){const parsed=await parseDocx(await buildBlankDocx());return {...defaultPageSetup(),layout:previewMetadata(parsed,readSections(parsed))};}
  it("migrates a text-only legacy snapshot from the matching source baseline",async()=>{
    const pageSetup=await setup();
    invokeMock.mockResolvedValueOnce(ok({snapshots:[{...snapshot(),pageSetup:{...defaultPageSetup(),marginTopMm:20}}]})).mockResolvedValueOnce(ok({baseline:"91",media_base:"/cache/91",page_setup:pageSetup}));
    const [restored]=await restoreSessionSnapshots();
    expect(restored.content).toBe("<p>未保存文字</p>");expect(restored.pageSetup?.layout?.sections[0].settings.marginTopMm).toBe(20);
    expect(restored.layoutRecoveryError).toBeUndefined();expect(invokeMock).toHaveBeenCalledTimes(2);
  });
  it("preserves original text on ambiguous multi-section migration and unknown schema",async()=>{
    const pageSetup=await setup();pageSetup.layout.sections.push({...pageSetup.layout.sections[0],id:"section-1",startIndex:1});
    invokeMock.mockResolvedValueOnce(ok({snapshots:[{...snapshot(),pageSetup:defaultPageSetup()}]})).mockResolvedValueOnce(ok({baseline:"91",media_base:"/cache/91",page_setup:pageSetup}));
    const [ambiguous]=await restoreSessionSnapshots();expect(ambiguous.layoutRecoveryError).toContain("DOC_LAYOUT_MIGRATION_CONFLICT");expect(ambiguous.content).toBe(snapshot().content);
    invokeMock.mockReset();
    invokeMock.mockResolvedValueOnce(ok({ snapshots: [snapshot()] }))
      .mockResolvedValueOnce(ok({ baseline: "91", media_base: "/cache/91", page_setup: pageSetup }));
    const [withoutSettings] = await restoreSessionSnapshots();
    expect(withoutSettings).toMatchObject({ content: snapshot().content, pageSetup });
    expect(withoutSettings.layoutRecoveryError).toBeUndefined();
    invokeMock.mockReset();invokeMock.mockResolvedValueOnce(ok({snapshots:[{...snapshot(),pageSetup:{...pageSetup,layout:{...pageSetup.layout,schemaVersion:99}}}]}));
    const [unknown]=await restoreSessionSnapshots();expect(unknown.layoutRecoveryError).toContain("DOC_LAYOUT_INVALID");expect(unknown.content).toBe(snapshot().content);expect(invokeMock).toHaveBeenCalledTimes(1);
  });
  it("settles BDocx save against the submitted session revision", async () => {
    const JSZip = (await import("jszip")).default;
    const { clearDocxV2Session, setDocxV2BaseSession } = await import("../docxEngine/index");
    const { updateDocxV2PmDoc } = await import("../docxEngine/v2SessionStore");
    const path = "layout.draft.docx";
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>提交时的正文</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const pmDoc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "提交时的正文" }] }] };
    const latestPmDoc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "保存期间的输入" }] }] };
    const html = JSON.stringify(pmDoc);
    const latest = JSON.stringify(latestPmDoc);
    edStore.loadDoc(path, html, "91", null, "html");
    setDocxV2BaseSession(path, baseBytes, pmDoc);
    edStore.setTabState(path, "dirty");
    let release!: () => void;
    let started!: () => void;
    const sent = new Promise<void>(resolve => { started = resolve; });
    const complete = new Promise<void>(resolve => { release = resolve; });
    invokeMock.mockImplementation(async (_command, args) => {
      const { request } = args as { request: { command: string; params: { snapshot?: unknown } } };
      if (request.command === "doc.save_ooxml_package") {
        edStore.applyWsSaveState(path, "Saving");
        started();
        await complete;
        edStore.applyWsSaveState(path, "Saved");
        return ok({ baseline: "92" });
      }
      if (request.command === "ed.persist_session_snapshot") {
        expect(request.params.snapshot).toMatchObject({ dirty: true, content: latest });
        return ok({});
      }
      throw new Error(request.command);
    });
    const pending = saveDocxDocument(html);
    await sent;
    updateDocxV2PmDoc(path, latestPmDoc);
    edStore.updateContent(path, latest);
    edStore.markDirty();
    expect(await saveDocxDocument(latest)).toMatchObject({ ok: false });
    release();
    expect(await pending).toEqual({ ok: true });
    edStore.applyWsSaveState(path, "Saved");
    expect(edStore.getSnapshot().sessions[path]).toMatchObject({
      content: latest, baseline: "92", tabState: "dirty",
    });
    clearDocxV2Session(path);

    // SYS-ED-CORE-1（P0-3）：纯文本与 Markdown 保存期间继续输入时，严禁被旧提交快照静默回退并误标 saved。
    for (const [docPath, fmt, contentFmt, invokeSave] of [
      ["notes.txt", "text", "text", () => saveDocument("第一版文本")] as const,
      ["readme.md", "markdown", "html", () => saveMarkdownDocument("# 第一版", "<p>第一版</p>", "html")] as const,
    ]) {
      const submitted = fmt === "markdown" ? "<p>第一版</p>" : "第一版文本";
      const midSaveEdit = fmt === "markdown" ? "<p>第一版 + 保存期新增</p>" : "第一版文本 + 保存期新增";
      edStore.loadDoc(docPath, submitted, "10", null, fmt, contentFmt);
      edStore.setTabState(docPath, "dirty");
      let releaseText!: () => void;
      let startedText!: () => void;
      const sentText = new Promise<void>(resolve => { startedText = resolve; });
      const completeText = new Promise<void>(resolve => { releaseText = resolve; });
      invokeMock.mockImplementation(async (_command, args) => {
        const { request } = args as { request: { command: string; params: { snapshot?: unknown } } };
        if (request.command === "ws.save_doc") {
          startedText();
          await completeText;
          return ok({ baseline: "11" });
        }
        if (request.command === "ed.persist_session_snapshot") {
          expect(request.params.snapshot).toMatchObject({ dirty: true, content: midSaveEdit });
          return ok({});
        }
        throw new Error(request.command);
      });
      const pendingText = invokeSave();
      await sentText;
      edStore.updateContent(docPath, midSaveEdit);
      edStore.markDirty();
      releaseText();
      expect(await pendingText).toMatchObject({ ok: false });
      expect(edStore.getSnapshot().sessions[docPath]).toMatchObject({
        content: midSaveEdit,
        baseline: "11",
        tabState: "dirty",
      });
    }
  });
  it("fails closed without calling legacy doc.save_from_edit when BDocx v2 session is missing", async () => {
    const { clearDocxV2Session } = await import("../docxEngine/index");
    const path = "missing-v2.draft.docx";
    clearDocxV2Session(path);
    edStore.loadDoc(path, "<p>正文</p>", "91", null, "html", "html");
    invokeMock.mockImplementation((_cmd, args) => {
      const request = (args as { request: { command: string } }).request;
      throw new Error(`unexpected command: ${request.command}`);
    });
    const outcome = await saveDocxDocument("<p>正文</p>");
    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining("BDocx 2.0") });
    expect(edStore.getSnapshot().sessions[path].tabState).toBe("dirty");
  });
  it("clean BDocx restore re-reads disk via doc.open_ooxml_package and populates v2SessionStore", async () => {
    const JSZip = (await import("jszip")).default;
    const { clearDocxV2Session, getDocxV2Session } = await import("../docxEngine/index");
    const pageSetup = await setup();
    const path = "notes/color.draft.docx";
    clearDocxV2Session(path);
    async function buildB64(text: string): Promise<string> {
      const zip = new JSZip();
      zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
      zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
      zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
      return zip.generateAsync({ type: "base64" });
    }
    const initialB64 = await buildB64("段落A");
    const updatedB64 = await buildB64("段落B");
    invokeMock.mockImplementation((_cmd, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "doc.open_ooxml_package") {
        return Promise.resolve(ok({ format: "ooxml", docx_base64: initialB64, baseline: "101", page_setup: pageSetup }));
      }
      if (request.command === "doc.save_ooxml_package") {
        return Promise.resolve(ok({ baseline: "102" }));
      }
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      throw new Error(request.command);
    });
    await openDocument(path);
    expect(getDocxV2Session(path)?.baseBytes.byteLength).toBeGreaterThan(0);
    expect(await saveDocxDocument("<p>段落A</p>")).toEqual({ ok: true });

    // Clean (dirty: false) BDocx snapshot re-reads disk via doc.open_ooxml_package on restart and populates v2SessionStore.
    clearDocxV2Session(path);
    invokeMock.mockReset();
    invokeMock.mockImplementation((_cmd, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "ed.list_session_snapshots") {
        return Promise.resolve(ok({
          snapshots: [{
            relPath: path,
            content: '{"type":"doc","content":[]}',
            baseline: "101",
            editFormat: "html",
            contentFormat: "html",
            source: "open_editor_session",
            dirty: false,
            sessionVersion: 2,
            contentHash: "stale",
            pageSetup,
            capturedAt: 1,
          }],
        }));
      }
      if (request.command === "doc.open_ooxml_package") {
        return Promise.resolve(ok({ format: "ooxml", docx_base64: updatedB64, baseline: "102", page_setup: pageSetup }));
      }
      throw new Error(request.command);
    });
    const [restored] = await restoreSessionSnapshots();
    expect(restored).toMatchObject({ baseline: "102", dirty: false, sessionVersion: 1 });
    expect(restored.content).toContain("段落B");
    expect(getDocxV2Session(path)?.baseBytes.byteLength).toBeGreaterThan(0);
    clearDocxV2Session(path);
  });
});

describe("edService 工作区保存全部（REQ-ED-019）", () => {
  beforeEach(() => {
    tabsStore.reset();
    closeStore.reset();
    workspaceShell._projectActive({ workspaceId: "w1", rootPath: "/workspace" });
    edStore.reset();
    tabsStore.reset();
  });

  afterEach(() => {
    registerActiveSaveHandler(null);
    clearActiveEditorBinding();
    tabsStore.reset();
    closeStore.reset();
    workspaceShell._projectActive(null);
  });

  function openDirty(path: string, content: string, baseline: number | string, editFormat: "text" | "markdown" | "html" = "text", contentFormat: "text" | "html" = "text") {
    edStore.loadDoc(path, content, baseline, null, editFormat, contentFormat);
    tabsStore.openDoc(path);
    edStore.updateContent(path, content);
    edStore.markDirty();
  }

  function activateTab(path: string) {
    const tab = tabsStore.getSnapshot().tabs.find((candidate) => candidate.kind === "doc" && candidate.path === path);
    if (!tab) throw new Error(`missing tab ${path}`);
    tabsStore.activate(tab.id);
  }

  function openCleanActive(path = "a.md") {
    edStore.loadDoc(path, "clean", 999);
    tabsStore.openDoc(path);
    edStore.setTabState(path, "saved");
  }

  function commandParams(command: string) {
    return invokeMock.mock.calls
      .filter(([, args]) => (args as { request: { command: string } }).request.command === command)
      .map(([, args]) => (args as { request: { params: Record<string, unknown> } }).request.params);
  }

  it("后台打开的非活动文本文档按 path 保存，不切换活动标签", async () => {
    openDirty("a.md", "A clean", 10);
    edStore.setTabState("a.md", "saved");
    openDirty("b.txt", "B dirty", 20);
    activateTab("a.md");
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "ws.save_doc") return Promise.resolve(ok({ baseline: 21 }));
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      return Promise.resolve(ok({}));
    });

    const result = await saveAllOpenDocuments();

    expect(result).toMatchObject({ saved: ["b.txt"], failed: [] });
    expect(commandParams("ws.save_doc")).toEqual([
      { relPath: "b.txt", content: "B dirty", baseline: 20, override: false },
    ]);
    expect(edStore.getSnapshot().activePath).toBe("a.md");
    expect(tabsStore.getSnapshot().tabs.find((tab) => tab.id === tabsStore.getSnapshot().activeTabId)?.path).toBe("a.md");
  });

  it("活动文档优先走既有编辑器保存处理器，而不是后台路径", async () => {
    openDirty("a.md", "A dirty", 10);
    bindActiveEditorDocument({
      relPath: "a.md",
      loadSeq: edStore.getSnapshot().loadSeq,
      editFormat: "text",
      contentFormat: "text",
    });
    const activeSave = vi.fn(async () => ({ ok: true, message: undefined, conflict: undefined }));
    registerActiveSaveHandler(activeSave);
    invokeMock.mockImplementation(() => Promise.resolve(ok({})));

    const result = await saveAllOpenDocuments();

    expect(activeSave).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ saved: ["a.md"], failed: [] });
    expect(commandParams("ws.save_doc")).toEqual([]);
  });

  it("活动标签为预览时，脏文档仍按后台路径保存", async () => {
    openDirty("b.txt", "B dirty", 20);
    tabsStore.openPreview("preview.html");
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "ws.save_doc") return Promise.resolve(ok({ baseline: 21 }));
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      return Promise.resolve(ok({}));
    });

    const result = await saveAllOpenDocuments();

    expect(result.saved).toEqual(["b.txt"]);
    expect(tabsStore.getSnapshot().tabs.find((tab) => tab.id === tabsStore.getSnapshot().activeTabId)?.kind).toBe("preview");
  });

  it("后台 Markdown 富文本经同一 Codec 序列化，保留 front matter", async () => {
    openDirty("notes.md", "<h1>标题</h1><p>正文</p>", 30, "markdown", "html");
    edStore.setMarkdownSource("notes.md", "---\ntitle: 示例\n---\n\n# 旧标题");
    openCleanActive();
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "ws.save_doc") return Promise.resolve(ok({ baseline: 31 }));
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      return Promise.resolve(ok({}));
    });

    const result = await saveAllOpenDocuments();

    expect(result.saved).toEqual(["notes.md"]);
    const [saved] = commandParams("ws.save_doc");
    expect(saved.relPath).toBe("notes.md");
    expect(saved.content).toMatch(/^---\ntitle: 示例\n---\n\n/);
    expect(saved.content).toContain("# 标题");
  });

  // covers: BR-ED-DATA-006
  it("Wave 5 F2：plan_workspace_operation 新建含 3 行待办表格的 .md 在后台随 saveAllOpenDocuments 成功保存", async () => {
    const { parseMarkdownForEditing } = await import("../components/ed/markdown/markdownCodec");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("../components/ed/extensions");
    const tableMd = [
      "# Q4 启动会议纪要",
      "",
      "| 待办事项 | 负责人 | 截止日期 |",
      "| --- | --- | --- |",
      "| 确定 Q4 OKR | 张三 | 2026-10-15 |",
      "| 完成架构评审 | 李四 | 2026-10-20 |",
      "| 发布客户案例 | 王五 | 2026-10-25 |",
    ].join("\n");
    const parsed = parseMarkdownForEditing(tableMd);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // 模拟 Editor(full) 执行 replace_document 预览后 TrailingNode 自动补尾部空 <p></p>
    const editor = new Editor({ extensions: buildEditorExtensions("full"), content: "<p></p>" });
    let editorHtml = "";
    try {
      editor.commands.setContent(parsed.html, { emitUpdate: true });
      editorHtml = editor.getHTML();
    } finally {
      editor.destroy();
    }
    expect(editorHtml).toMatch(/<\/table><p[^>]*><\/p>$/);

    deStore.reset();
    edStore.loadDoc("会议纪要_Q4启动.md", editorHtml, "100", null, "markdown", "html");
    edStore.setMarkdownSource("会议纪要_Q4启动.md", "");
    tabsStore.openDoc("会议纪要_Q4启动.md");
    edStore.setTabState("会议纪要_Q4启动.md", "pending_diff");
    deStore.addDiff({
      diffId: "diff-create-md-f2",
      relPath: "会议纪要_Q4启动.md",
      blockId: "",
      blockIndex: null,
      locationLabel: "新文档初始内容",
      patchKind: "replace_document",
      title: "AI 建议新建 会议纪要_Q4启动.md",
      before: "",
      after: parsed.html,
      state: "pending",
      draftPreviewState: "applied",
      draftApplied: true,
      draftAfterContent: editorHtml,
      createdAt: Date.now(),
    });

    // 切换到另一个活跃标签（.docx）并注册活动保存处理器
    openDirty("Q3 业务复盘汇报.docx", "<p>docx</p>", "200", "html", "html");
    bindActiveEditorDocument({
      relPath: "Q3 业务复盘汇报.docx",
      loadSeq: edStore.getSnapshot().loadSeq,
      editFormat: "html",
      contentFormat: "html",
    });
    const activeDocxSave = vi.fn(async () => ({ ok: true }));
    registerActiveSaveHandler(activeDocxSave);

    const commands: string[] = [];
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      commands.push(request.command);
      if (request.command === "de.accept_draft_diff") return Promise.resolve(ok({ accepted: true }));
      if (request.command === "ws.save_doc") return Promise.resolve(ok({ baseline: "101" }));
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      return Promise.resolve(ok({}));
    });

    const result = await saveAllOpenDocuments();

    expect(activeDocxSave).toHaveBeenCalledOnce();
    expect(result.failed).toEqual([]);
    expect(result.saved).toEqual(["Q3 业务复盘汇报.docx", "会议纪要_Q4启动.md"]);
    expect(commands).toContain("de.accept_draft_diff");
    expect(commands).toContain("ws.save_doc");
    const [saved] = commandParams("ws.save_doc");
    expect(saved.relPath).toBe("会议纪要_Q4启动.md");
    expect(saved.baseline).toBe("100");
    expect(String(saved.content)).toContain("# Q4 启动会议纪要");
    expect(String(saved.content)).toContain("确定 Q4 OKR");
    expect(String(saved.content)).toContain("发布客户案例");
    deStore.reset();
  });

  it("后台 BDocx 直接按 DOCX 2.0 会话调用 doc.save_ooxml_package（绝不回退 doc.save_from_edit）", async () => {
    const JSZip = (await import("jszip")).default;
    const { clearDocxV2Session, setDocxV2BaseSession } = await import("../docxEngine/index");
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>正文</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await zip.generateAsync({ type: "uint8array" });
    const pmDoc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "正文" }] }] };
    openDirty("draft.draft.docx", JSON.stringify(pmDoc), 40, "html", "html");
    setDocxV2BaseSession("draft.draft.docx", baseBytes, pmDoc);
    openCleanActive();
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "doc.save_ooxml_package") return Promise.resolve(ok({ baseline: 41 }));
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      return Promise.resolve(ok({}));
    });

    try {
      const result = await saveAllOpenDocuments();

      expect(result.saved).toEqual(["draft.draft.docx"]);
      expect(commandParams("doc.save_ooxml_package")).toHaveLength(1);
      expect(commandParams("doc.save_ooxml_package")[0]).toMatchObject({
        relPath: "draft.draft.docx",
        baseline: 40,
      });
      expect(edStore.getSnapshot().sessions["draft.draft.docx"].baseline).toBe(41);
    } finally {
      clearDocxV2Session("draft.draft.docx");
    }
  });

  it("单篇失败不阻塞其余文档，冲突保持 dirty 且不自动覆盖", async () => {
    openDirty("b.txt", "B dirty", 20);
    openDirty("c.txt", "C dirty", 30);
    openCleanActive();
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string; params: { relPath: string } } }).request;
      if (request.command === "ws.save_doc") {
        return Promise.resolve(request.params.relPath === "b.txt" ? fail("WS_SAVE_CONFLICT") : ok({ baseline: 31 }));
      }
      if (request.command === "ed.persist_session_snapshot") return Promise.resolve(ok({}));
      return Promise.resolve(ok({}));
    });

    const result = await saveAllOpenDocuments();

    expect(result.saved).toEqual(["c.txt"]);
    expect(result.failed).toEqual([
      { relPath: "b.txt", message: "失败", conflict: true },
    ]);
    expect(edStore.getSnapshot().sessions["b.txt"].tabState).toBe("dirty");
    expect(commandParams("ws.save_doc").map((params) => params.relPath)).toEqual(["b.txt", "c.txt"]);
  });

  it("应用关闭中不启动保存全部", async () => {
    openDirty("b.txt", "B dirty", 20);
    closeStore.setChecking();
    const result = await saveAllOpenDocuments();
    expect(result.saved).toEqual([]);
    expect(result.skipped).toEqual([{ relPath: "", reason: "应用正在关闭" }]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("没有脏文档时不发保存请求", async () => {
    const result = await saveAllOpenDocuments();
    expect(result).toEqual({ saved: [], failed: [], skipped: [] });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("serializeMarkdownFromHtml（ED 后台 Markdown 序列化）", () => {
  it("以 HTML LogicalState 重建 Markdown 并保留 front matter", () => {
    const result = serializeMarkdownFromHtml(
      "<h1>标题</h1><p><strong>正文</strong></p>",
      "---\ntitle: 示例\n---\n\n# 旧标题",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.markdown).toMatch(/^---\ntitle: 示例\n---\n\n/);
    expect(result.markdown).toContain("# 标题");
    expect(result.markdown).toContain("**正文**");
  });

  // covers: BR-ED-DATA-006
  it("Wave 5 F2：含末尾待办表格/任务列表的 Markdown 经 TipTap TrailingNode 注入尾部空段落后仍可无损往返", async () => {
    const { parseMarkdownForEditing } = await import("../components/ed/markdown/markdownCodec");
    const { Editor } = await import("@tiptap/core");
    const { buildEditorExtensions } = await import("../components/ed/extensions");
    const cases: Array<[string, string, string]> = [
      [
        "table-tail",
        [
          "# Q4 启动会议纪要",
          "",
          "| 待办事项 | 负责人 | 截止日期 |",
          "| --- | --- | --- |",
          "| 确定 Q4 OKR | 张三 | 2026-10-15 |",
          "| 完成架构评审 | 李四 | 2026-10-20 |",
          "| 发布客户案例 | 王五 | 2026-10-25 |",
        ].join("\n"),
        "确定 Q4 OKR",
      ],
      [
        "task-list-tail",
        "# 待办\n\n- [ ] 待办一\n- [x] 已完成二",
        "已完成二",
      ],
      ["empty-doc", "", ""],
    ];
    for (const [, md, expectedSnippet] of cases) {
      const parsed = parseMarkdownForEditing(md);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      const editor = new Editor({ extensions: buildEditorExtensions("full"), content: "<p></p>" });
      try {
        editor.commands.setContent(parsed.html, { emitUpdate: true });
        const editorHtml = editor.getHTML();
        const serialized = serializeMarkdownFromHtml(editorHtml, "");
        expect(serialized).toMatchObject({ ok: true });
        if (serialized.ok && expectedSnippet) {
          expect(serialized.markdown).toContain(expectedSnippet);
        }
      } finally {
        editor.destroy();
      }
    }
  });
});

// covers: BR-ED-DATA-010, BR-CORE-STATE-001
describe("saveDocument（html_file pending_diff 保存策略）", () => {
  it("已应用草稿预览的 html_file 保存时先接受 pending Diff 再写盘", async () => {
    const html = "<!doctype html><html><body><h1>已预览</h1><script>ok()</script></body></html>";
    deStore.reset();
    edStore.loadDoc("riemann.html", html, 1, null, "html_file", "text");
    edStore.setTabState("riemann.html", "pending_diff");
    deStore.addDiff({
      diffId: "diff-html-save",
      relPath: "riemann.html",
      blockId: "",
      blockIndex: null,
      locationLabel: "新文档初始内容",
      patchKind: "replace_document",
      title: "AI 建议新建 riemann.html",
      before: "",
      after: html,
      state: "pending",
      draftPreviewState: "applied",
      draftApplied: true,
      draftAfterContent: html,
      createdAt: Date.now(),
    });
    const commands: string[] = [];
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      commands.push(request.command);
      if (request.command === "de.accept_draft_diff") return Promise.resolve(ok({ accepted: true }));
      if (request.command === "ws.save_doc") return Promise.resolve(ok({ baseline: 2 }));
      return Promise.resolve(ok({}));
    });

    const outcome = await saveDocument(html);
    expect(outcome).toEqual({ ok: true });
    expect(commands).toContain("de.accept_draft_diff");
    expect(commands).toContain("ws.save_doc");
    expect(commands.indexOf("de.accept_draft_diff")).toBeLessThan(commands.indexOf("ws.save_doc"));
    deStore.reset();
  });

  it("未应用旧建议的 html_file pending_diff 仍阻止直接保存", async () => {
    deStore.reset();
    edStore.loadDoc("legacy.html", "<!doctype html><html></html>", 1, null, "html_file", "text");
    edStore.setTabState("legacy.html", "pending_diff");
    const outcome = await saveDocument("<!doctype html><html></html>");
    expect(outcome).toEqual({ ok: false, message: "此 HTML 文档有待处理的旧修改建议，请先处理建议。" });
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-003
describe("DOCX 2.0 Phase 6: saveDocxDocument 零 HTML 外科热路径与冲突透传", () => {
  it("存在 v2 字节基线与 pmJson 时优先走 doc.save_ooxml_package 并刷新基线，遇到 WS_SAVE_CONFLICT 直接透传不静默回退", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      clearDocxV2Session,
      getDocxV2Session,
      peekDocxV2PatchOptions,
      recordDocxV2StyleOverride,
      setDocxV2BaseSession,
    } = await import("../docxEngine/index");

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>旧正文</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    const relPath = "v2-hotpath.draft.docx";
    edStore.loadDoc(relPath, "<p>新正文</p>", 100, null, "html", "html");
    setDocxV2BaseSession(relPath, baseBytes, null);
    recordDocxV2StyleOverride(relPath, "Normal", { fontFamily: "DengXian", fontSizePt: 11 });

    const pmJson = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "新正文" }] }],
    };

    const commands: string[] = [];
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      commands.push(request.command);
      if (request.command === "doc.save_ooxml_package") return Promise.resolve(ok({ baseline: 101 }));
      return Promise.resolve(ok({}));
    });

    try {
      const outcome = await saveDocxDocument("<p>新正文</p>", false, undefined, "<p>新正文</p>", pmJson);
      expect(outcome).toEqual({ ok: true });
      expect(commands).toContain("doc.save_ooxml_package");
      expect(commands).not.toContain("doc.save_from_edit");
      expect(edStore.getSnapshot().sessions[relPath].baseline).toBe(101);
      expect(peekDocxV2PatchOptions(relPath)).toBeUndefined();
      expect(getDocxV2Session(relPath)?.baseBytes.byteLength).toBeGreaterThan(0);

      // 冲突场景：doc.save_ooxml_package 返回 WS_SAVE_CONFLICT，绝不回退 doc.save_from_edit
      commands.length = 0;
      invokeMock.mockImplementation((_command, args) => {
        const request = (args as { request: { command: string } }).request;
        commands.push(request.command);
        if (request.command === "doc.save_ooxml_package") return Promise.resolve(fail("WS_SAVE_CONFLICT"));
        return Promise.resolve(ok({}));
      });

      const conflictOutcome = await saveDocxDocument("<p>冲突正文</p>", false, undefined, "<p>冲突正文</p>", pmJson);
      expect(conflictOutcome).toMatchObject({ ok: false, conflict: true });
      expect(commands).toContain("doc.save_ooxml_package");
      expect(commands).not.toContain("doc.save_from_edit");
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("后台 BDocx 经 saveAllDocuments 保存时消费 v2SessionStore.pmDoc 走 doc.save_ooxml_package", async () => {
    const JSZip = (await import("jszip")).default;
    const { clearDocxV2Session, setDocxV2BaseSession } = await import("../docxEngine/index");
    const { updateDocxV2PmDoc } = await import("../docxEngine/v2SessionStore");

    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>旧后台</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await zip.generateAsync({ type: "uint8array" });

    const relPath = "bg-v2.draft.docx";
    tabsStore.reset();
    closeStore.reset();
    workspaceShell._projectActive({ workspaceId: "w1", rootPath: "/workspace" });
    edStore.reset();
    tabsStore.openDoc(relPath);
    tabsStore.openDoc("other.md");
    edStore.loadDoc(relPath, '{"type":"doc","content":[]}', 200, null, "html", "html", { activate: false });
    edStore.updateContent(relPath, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"新后台"}]}]}');
    edStore.setTabState(relPath, "dirty");
    setDocxV2BaseSession(relPath, baseBytes, null);
    updateDocxV2PmDoc(relPath, {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "新后台" }] }],
    });

    const commands: string[] = [];
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      commands.push(request.command);
      if (request.command === "doc.save_ooxml_package") return Promise.resolve(ok({ baseline: 201 }));
      return Promise.resolve(ok({}));
    });

    try {
      const result = await saveAllOpenDocuments();
      expect(result.failed).toEqual([]);
      expect(commands).toContain("doc.save_ooxml_package");
      expect(commands).not.toContain("doc.save_from_edit");
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("脏态 BDocx 会话快照恢复时同步水合 word/comments.xml 与 footnotes（避免正文有批注高亮但面板显示 0）", async () => {
    const JSZip = (await import("jszip")).default;
    const { clearDocxV2Session, getDocxV2Comments, getDocxV2Session } = await import("../docxEngine/v2SessionStore");
    const { restoreSessionSnapshots } = await import("./edService");

    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:commentRangeStart w:id="1"/><w:r><w:t>关键条款</w:t></w:r><w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r></w:p><w:sectPr/></w:body></w:document>',
    );
    zip.file(
      "word/comments.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1" w:author="法务部" w:date="2026-11-29T09:00:00Z"><w:p><w:r><w:t>请核对交付周期</w:t></w:r></w:p></w:comment></w:comments>',
    );
    zip.file(
      "word/footnotes.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>数据口径截止至年末</w:t></w:r></w:p></w:footnote></w:footnotes>',
    );
    const bytesBase64 = await zip.generateAsync({ type: "base64" });

    const relPath = "dirty-comments-restore.draft.docx";
    const dirtyPmContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_1" },
          content: [
            {
              type: "text",
              text: "关键条款（已编辑未保存）",
              marks: [{ type: "highlight", attrs: { color: "#fef3c7", commentIds: "1" } }],
            },
          ],
        },
      ],
    });

    tabsStore.reset();
    closeStore.reset();
    workspaceShell._projectActive({ workspaceId: "w1", rootPath: "/workspace" });
    edStore.reset();
    clearDocxV2Session(relPath);

    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string } }).request;
      if (request.command === "ed.list_session_snapshots") {
        return Promise.resolve(ok({
          snapshots: [{
            relPath,
            content: dirtyPmContent,
            baseline: 100,
            editFormat: "html",
            contentFormat: "html",
            dirty: true,
            sessionVersion: 2,
          }],
        }));
      }
      if (request.command === "doc.open_ooxml_package") {
        return Promise.resolve(ok({
          format: "ooxml",
          docx_base64: bytesBase64,
          baseline: "100",
          page_setup: null,
        }));
      }
      return Promise.resolve(ok({}));
    });

    try {
      await restoreSessionSnapshots();
      const comments = getDocxV2Comments(relPath);
      expect(comments).toHaveLength(1);
      expect(comments[0]?.author).toBe("法务部");
      expect(comments[0]?.text).toBe("请核对交付周期");
      expect(comments[0]?.quote).toBe("关键条款（已编辑未保存）");
      expect(getDocxV2Session(relPath)?.initialNotes.footnotes["1"]).toBe("数据口径截止至年末");
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("磁盘已删除的干净 BDocx 快照恢复时被自动剔除（不复活幽灵标签页），并清理残留快照", async () => {
    const { restoreSessionSnapshots } = await import("./edService");
    const deleted: string[] = [];
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string; params?: Record<string, unknown> } }).request;
      if (request.command === "ed.list_session_snapshots") {
        return Promise.resolve(ok({
          snapshots: [{
            relPath: "nat_eval/ghost.draft.docx",
            content: '{"type":"doc","content":[]}',
            baseline: "100",
            editFormat: "html",
            contentFormat: "html",
            dirty: false,
            sessionVersion: 1,
          }],
        }));
      }
      if (request.command === "doc.open_ooxml_package") {
        return Promise.resolve({
          correlation_id: "c",
          error: { code: "WS_NOT_FOUND", message: "文件不存在", retriable: false, reauth_required: false },
        });
      }
      if (request.command === "ed.delete_session_snapshot") {
        deleted.push(String(request.params?.relPath ?? ""));
        return Promise.resolve(ok({ ok: true }));
      }
      return Promise.resolve(ok({}));
    });

    const restored = await restoreSessionSnapshots();
    expect(restored).toEqual([]);
    expect(deleted).toEqual(["nat_eval/ghost.draft.docx"]);
  });
});

// covers: BR-DOC-DATA-002, BR-ED-DATA-001, BR-ED-DATA-004
describe("DOCX 2.0 Block ID 跨会话继承（w14:paraId + customXml/binder-anchors.xml）", () => {
  it("段落、标题与表格在修改、插入新段导致 docxIndex 偏移并关闭重开后，全部 blockId 100% 稳定继承", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      BINDER_ANCHORS_PART_PATH,
      docxModelToPmJson,
      parseDocx,
      patchDocxFromPmJson,
    } = await import("../docxEngine/index");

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
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一段原文</w:t></w:r></w:p><w:p><w:r><w:t>第二段原文</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>单元格A</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>',
    );
    const initialBytes = await zip.generateAsync({ type: "uint8array" });

    // 首次打开：生成稳定持久化 ID
    const parsed1 = await parseDocx(initialBytes);
    const pm1 = docxModelToPmJson(parsed1).doc;
    const nodes1 = pm1.content ?? [];
    expect(nodes1.length).toBe(3);
    const p1Id = nodes1[0].attrs?.blockId as string;
    const p2Id = nodes1[1].attrs?.blockId as string;
    const tblId = nodes1[2].attrs?.blockId as string;
    expect(p1Id).toMatch(/^b_p_[0-9A-F]{8}$/);
    expect(p2Id).toMatch(/^b_p_[0-9A-F]{8}$/);
    expect(tblId).toMatch(/^b_x_[0-9A-F]{8}$/);

    // 模拟编辑：改第一段文字，并在表格前插入一个全新段落（令表格 docxIndex 发生偏移）
    const insertedId = "b_p_ABCDEF12";
    const editedPm = {
      type: "doc",
      content: [
        { ...nodes1[0], content: [{ type: "text", text: "第一段已修改" }] },
        nodes1[1],
        { type: "paragraph", attrs: { blockId: insertedId }, content: [{ type: "text", text: "新插入段落" }] },
        nodes1[2],
      ],
    };

    const saved = await patchDocxFromPmJson(initialBytes, editedPm);

    // 验证 OOXML 包内已落盘 w14:paraId 与 customXml/binder-anchors.xml
    const savedZip = await JSZip.loadAsync(saved.bytes);
    const docXml = await savedZip.file("word/document.xml")!.async("string");
    expect(docXml).toContain("xmlns:w14=");
    expect(docXml).toContain(`w14:paraId="${p1Id.slice(4)}"`);
    expect(docXml).toContain(`w14:paraId="${p2Id.slice(4)}"`);
    expect(docXml).toContain('w14:paraId="ABCDEF12"');
    const anchorsXml = await savedZip.file(BINDER_ANCHORS_PART_PATH)!.async("string");
    expect(anchorsXml).toContain(`blockId="${tblId}"`);
    const relsXml = await savedZip.file("word/_rels/document.xml.rels")!.async("string");
    expect(relsXml).toContain(`../${BINDER_ANCHORS_PART_PATH}`);

    // 模拟关闭后重新打开：所有原块与新插入块的 blockId 必须 100% 稳定继承
    const parsed2 = await parseDocx(saved.bytes);
    const pm2 = docxModelToPmJson(parsed2).doc;
    const nodes2 = pm2.content ?? [];
    expect(nodes2.length).toBe(4);
    expect(nodes2[0].attrs?.blockId).toBe(p1Id);
    expect(nodes2[1].attrs?.blockId).toBe(p2Id);
    expect(nodes2[2].attrs?.blockId).toBe(insertedId);
    expect(nodes2[3].attrs?.blockId).toBe(tblId);
  });

  it("jsdom 环境下无头 Markdown 脏会话经 openDocument 无缝升级为 WYSIWYG HTML 且保留脏态", async () => {
    const { ensureHeadlessSession, openDocument } = await import("./edService");
    edStore.reset();
    invokeMock.mockImplementation((_cmd, args) => {
      const req = (args as { request: { command: string } }).request;
      if (req.command === "ws.read_doc") {
        return Promise.resolve(ok({ content: "# Title\n\nlineA\n\nlineB", baseline: 700 }));
      }
      return Promise.resolve(ok({ ok: true }));
    });
    const relPath = "notes/headless-wysiwyg.md";
    const snap = await ensureHeadlessSession(relPath);
    expect(snap?.contentFormat).toBe("text");
    edStore.applySessionContent(relPath, "# Title\n\nlineA_EDITED\n\nlineB", snap!.sessionVersion, snap!.contentHash);
    await openDocument(relPath);
    const promoted = edStore.getSnapshot().sessions[relPath]!;
    expect(promoted.isHeadless).toBe(false);
    expect(promoted.contentFormat).toBe("html");
    expect(promoted.tabState).toBe("dirty");
    expect(promoted.content).toContain("lineA_EDITED");
  });

  // covers: BR-ED-STATE-001, BR-ED-DATA-002
  it("ED-AUDIT-PHASE1B & ED-MULTIFORMAT-FOUNDATION-CLOSURE-01：SessionAdapter 注册表覆盖 6 格式、统一 saveAll 与 tabsStore 脏态关闭保护", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      findExternalAdapterForPath,
      findHeadlessAdapterForPath,
      getSessionAdapter,
      isExternalSessionDirty,
      listExternalDirtyPaths,
      listSessionAdapters,
    } = await import("./edSessionAdapter");
    const {
      clearAllPptxV2Sessions,
      getPptxV2Session,
      openPptxForPreview,
      setPptxV2BaseSession,
      updatePptxElementTextOverride,
    } = await import("../pptxEngine");
    const {
      clearAllXlsxV2Sessions,
      getXlsxV2Session,
      syncXlsxRustSession,
    } = await import("../xlsxEngine");

    const registered = listSessionAdapters();
    expect(registered.map((a) => a.format).sort()).toEqual([
      "bpptx",
      "bxlsx",
      "html",
      "html_file",
      "markdown",
      "text",
    ]);
    for (const adapter of registered) {
      expect(adapter.diffStrategy).toBe("logical_state_preview");
    }
    expect(getSessionAdapter("markdown")).toBeDefined();
    expect(findHeadlessAdapterForPath("notes/a.md")?.format).toBe("markdown");
    expect(findHeadlessAdapterForPath("notes/a.txt")?.format).toBe("text");
    expect(findHeadlessAdapterForPath("pages/index.html")?.format).toBe("html_file");
    expect(findHeadlessAdapterForPath("docs/report.draft.docx")?.format).toBe("html");
    expect(findHeadlessAdapterForPath("slides/deck.draft.pptx")?.format).toBe("bpptx");
    expect(findHeadlessAdapterForPath("sheets/budget.draft.xlsx")?.format).toBe("bxlsx");
    expect(findHeadlessAdapterForPath("slides/native.pptx")).toBeUndefined();
    expect(findExternalAdapterForPath("slides/deck.draft.pptx")?.format).toBe("bpptx");
    expect(findExternalAdapterForPath("sheets/budget.draft.xlsx")?.format).toBe("bxlsx");
    expect(findExternalAdapterForPath("slides/native.pptx")).toBeUndefined();
    expect(findExternalAdapterForPath("sheets/native.xlsx")).toBeUndefined();

    // 构造最小 BPptx 与 BXlsx 包并置脏
    const xmlDecl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const nsA = "http://schemas.openxmlformats.org/drawingml/2006/main";
    const nsR = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const nsP = "http://schemas.openxmlformats.org/presentationml/2006/main";
    const pptxZip = new JSZip();
    pptxZip.file("[Content_Types].xml", `${xmlDecl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`);
    pptxZip.file("_rels/.rels", `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);
    pptxZip.file("ppt/presentation.xml", `${xmlDecl}<p:presentation xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`);
    pptxZip.file("ppt/_rels/presentation.xml.rels", `${xmlDecl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`);
    pptxZip.file("ppt/slides/slide1.xml", `${xmlDecl}<p:sld xmlns:a="${nsA}" xmlns:r="${nsR}" xmlns:p="${nsP}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="标题"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="500000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>旧标题</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
    const pptxBytes = await pptxZip.generateAsync({ type: "uint8array" });

    clearAllPptxV2Sessions();
    clearAllXlsxV2Sessions();
    tabsStore.reset();
    closeStore.reset();
    workspaceShell._projectActive({ workspaceId: "w1", rootPath: "/workspace" });
    edStore.reset();

    const pptxPath = "slides/deck.draft.pptx";
    const xlsxPath = "sheets/budget.draft.xlsx";
    const parsedDeck = await openPptxForPreview(pptxBytes);
    const pptxEntry = setPptxV2BaseSession(pptxPath, pptxBytes, "p1", parsedDeck);
    pptxEntry.rustSessionId = "rust-pptx-1";
    // P2-2：BXlsx 已是权威 Rust 会话，测试不再构造前端解析工作簿。
    const xlsxSnapshot = (dirty: boolean, revision: number) => ({
      sessionId: "rust-xlsx-1",
      generation: 1,
      workspaceId: "w1",
      artifactId: "artifact-xlsx",
      relPath: xlsxPath,
      revision,
      persistedRevision: dirty ? revision - 1 : revision,
      dirty,
      canUndo: true,
      canRedo: false,
      diskBaselineSha256: "x1",
      overview: {
        date1904: false,
        workbookProtected: false,
        sha256: "x1",
        sheets: [
          {
            sheetId: "1",
            name: "Sheet1",
            partPath: "xl/worksheets/sheet1.xml",
            rowCount: 1,
            colCount: 1,
            protected: false,
            merges: [],
          },
        ],
      },
    });
    syncXlsxRustSession(xlsxPath, xlsxSnapshot(true, 1));
    updatePptxElementTextOverride(pptxPath, parsedDeck.deck.slides[0]!.path, parsedDeck.deck.slides[0]!.elements[0]!.id, "新标题");

    tabsStore.openDoc(pptxPath);
    tabsStore.openDoc(xlsxPath);
    expect(isExternalSessionDirty(pptxPath)).toBe(true);
    expect(isExternalSessionDirty(xlsxPath)).toBe(true);
    expect(listExternalDirtyPaths().sort()).toEqual([xlsxPath, pptxPath].sort());

    // 1. tabsStore.close() 拦截脏 BPptx / BXlsx 标签（不静默丢弃修改）
    const pptxTab = tabsStore.getSnapshot().tabs.find((t) => t.path === pptxPath)!;
    expect(tabsStore.close(pptxTab.id)).toBe(false);
    expect(tabsStore.getPendingCloseTabId()).toBe(pptxTab.id);
    tabsStore.cancelPendingClose();

    // 2. saveAllOpenDocuments() 统一保存 BPptx（纯 Rust 会话）、已开标签 BXlsx 与无头后台脏 BXlsx 并清脏
    const headlessXlsxPath = "sheets/headless.draft.xlsx";
    const savedPaths: string[] = [];
    let pptxB64 = "";
    for (let i = 0; i < pptxBytes.length; i += 1) pptxB64 += String.fromCharCode(pptxBytes[i]!);
    pptxB64 = btoa(pptxB64);
    invokeMock.mockImplementation((_command, args) => {
      const request = (args as { request: { command: string; params?: { relPath?: string; sessionId?: string } } }).request;
      if (request.command === "ed.xlsx_list_dirty_sessions") {
        return Promise.resolve(
          ok({
            sessions: [
              { ...xlsxSnapshot(true, 1), sessionId: "rust-xlsx-headless", relPath: headlessXlsxPath },
            ],
          }),
        );
      }
      if (request.command === "ed.xlsx_save_session") {
        const targetRel = String(request.params?.relPath ?? "");
        savedPaths.push(targetRel);
        return Promise.resolve(
          ok({
            session: { ...xlsxSnapshot(false, 1), relPath: targetRel },
            saved: { sha256: "x2", bytesWritten: 1 },
          }),
        );
      }
      if (request.command === "doc.pptx_save_session") {
        savedPaths.push(pptxPath);
        return Promise.resolve(ok({ sessionId: "rust-pptx-1", savedRevision: 1, newBaseSha256: "p2", dirty: false }));
      }
      if (request.command === "doc.pptx_get_render_bytes") {
        return Promise.resolve(ok({ sessionId: "rust-pptx-1", revision: 1, bytesBase64: pptxB64 }));
      }
      return Promise.resolve(ok({}));
    });
    try {
      const saveAllRes = await saveAllOpenDocuments();
      expect(saveAllRes.failed).toEqual([]);
      expect(saveAllRes.saved.sort()).toEqual([headlessXlsxPath, pptxPath, xlsxPath].sort());
      expect(savedPaths.sort()).toEqual([headlessXlsxPath, pptxPath, xlsxPath].sort());
      expect(isExternalSessionDirty(pptxPath)).toBe(false);
      expect(isExternalSessionDirty(xlsxPath)).toBe(false);
      expect(isExternalSessionDirty(headlessXlsxPath)).toBe(false);

      // 3. 保存清脏后直接关闭标签，同步释放外部引擎内存会话
      expect(tabsStore.close(pptxTab.id)).toBe(true);
      expect(getPptxV2Session(pptxPath)).toBeNull();
      const xlsxTab = tabsStore.getSnapshot().tabs.find((t) => t.path === xlsxPath)!;
      expect(tabsStore.close(xlsxTab.id)).toBe(true);
      expect(getXlsxV2Session(xlsxPath)).toBeNull();

      // 4. ED-FOUNDATION-HARDENING-01：外部会话订阅通知、单飞保存去重、干净会话目录清理与 closeService.hasUnsavedOrPendingWork 覆盖
      const {
        clearExternalSessionsUnder,
        getExternalSessionVersion,
        saveExternalSession,
        subscribeExternalSessions,
      } = await import("./edSessionAdapter");
      const { hasUnsavedOrPendingWork } = await import("./closeService");
      let notifications = 0;
      const unsub = subscribeExternalSessions(() => {
        notifications += 1;
      });
      const v0 = getExternalSessionVersion();
      syncXlsxRustSession(xlsxPath, xlsxSnapshot(true, 2));
      expect(getExternalSessionVersion()).toBeGreaterThan(v0);
      // 单次权威会话同步应触发订阅通知（原两个前端 mutator 已随 legacy 引擎删除）。
      expect(notifications).toBeGreaterThanOrEqual(1);
      expect(hasUnsavedOrPendingWork()).toBe(true);

      let saveCalls = 0;
      invokeMock.mockImplementation((_command, args) => {
        const request = (args as { request: { command: string } }).request;
        if (request.command === "ed.xlsx_save_session") {
          saveCalls += 1;
          return new Promise((resolve) =>
            setTimeout(
              () =>
                resolve(
                  ok({
                    session: xlsxSnapshot(false, 2),
                    saved: { sha256: "x3", bytesWritten: 1 },
                  }),
                ),
              20,
            ),
          );
        }
        return Promise.resolve(ok({}));
      });
      // 并发触发两次 saveExternalSession 复用同一单飞 Promise，只写盘 1 次
      const [r1, r2] = await Promise.all([
        saveExternalSession(xlsxPath),
        saveExternalSession(xlsxPath),
      ]);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      expect(saveCalls).toBe(1);
      expect(hasUnsavedOrPendingWork()).toBe(false);
      // 目录删除清理应同时回收已保存（干净）的外部宿主内存缓存
      expect(getXlsxV2Session(xlsxPath)).not.toBeNull();
      clearExternalSessionsUnder("sheets");
      expect(getXlsxV2Session(xlsxPath)).toBeNull();
      unsub();
    } finally {
      clearAllPptxV2Sessions();
      clearAllXlsxV2Sessions();
    }
  });
});

describe("HTML-UDE 独立 HTML 引擎底座（WP-HTML-UDE-FOUNDATION-01）", () => {
  // covers: BR-ED-DATA-010
  it("Vault 大资产折叠/展开 100% 字节级往返无损，并拦截悬空 binder-vault://blob/ 句柄", async () => {
    const { foldHtmlVault, unfoldHtmlVault } = await import("../htmlUde");
    const bigPayload = "A".repeat(2600);
    const dataUrl = `data:image/png;base64,${bigPayload}`;
    const rawHtml = `<!doctype html><html><body><h1>报告</h1><img id="hero" src="${dataUrl}" alt="cover" /></body></html>`;

    const folded = foldHtmlVault(rawHtml);
    expect(folded.entries.size).toBe(1);
    expect(folded.foldedSource).toContain("binder-vault://blob/asset_001");
    expect(folded.foldedSource).not.toContain(bigPayload);

    const unfolded = unfoldHtmlVault(folded.foldedSource, folded);
    expect(unfolded).toBe(rawHtml);

    expect(() => unfoldHtmlVault('<img src="binder-vault://blob/asset_999" />', folded)).toThrow(
      /UNRESOLVED_VAULT_TOKEN/,
    );
  });

  // covers: BR-ED-DATA-010
  it("ParseMap 源码切片定位与原子 HtmlUdeOp 不重写未改动区注释与脚本", async () => {
    const { buildHtmlParseMap, executeHtmlUdeOperations } = await import("../htmlUde");
    const source = [
      "<!doctype html>",
      "<html>",
      "<head>",
      "  <!-- 保留头部注释 -->",
      "  <style>:root { --accent: #2563eb; }</style>",
      "</head>",
      "<body>",
      '  <h1 id="doc-title" data-theme="light">季度经营简报</h1>',
      '  <script id="metrics" type="application/json">{"revenue":120,"growth":"15%"}</script>',
      "  <script>window.__keep = () => 42;</script>",
      "</body>",
      "</html>",
    ].join("\n");

    const map = buildHtmlParseMap(source, 1);
    const titleNode = map.elements.find((n) => n.idAttr === "doc-title");
    const dataNode = map.elements.find((n) => n.idAttr === "metrics");
    expect(titleNode).toBeDefined();
    expect(dataNode).toBeDefined();

    const applied = executeHtmlUdeOperations(source, map, 1, {
      operations: [
        { op: "set_text", sid: titleNode!.sid, text: "年度经营总览" },
        { op: "set_attr", sid: titleNode!.sid, name: "data-theme", value: "dark" },
        { op: "set_css_token", name: "--accent", value: "#0f766e" },
        { op: "patch_json_island", islandId: "metrics", patch: { revenue: 185 } },
      ],
    });
    expect(applied.ok).toBe(true);
    expect(applied.nextSource).toContain("<!-- 保留头部注释 -->");
    expect(applied.nextSource).toContain("window.__keep = () => 42;");
    expect(applied.nextSource).toContain("--accent: #0f766e");
    expect(applied.nextSource).toContain('data-theme="dark">年度经营总览</h1>');
    expect(applied.nextSource).toContain('"revenue": 185');
  });

  // covers: BR-ED-DATA-010, BR-PRV-DATA-004
  it("ED-HTML-1-1B：编辑器探针哈希由编译期常量稳定计算，与 WebCrypto SHA-256 一致（CSP 命中前提）", async () => {
    const { getHtmlInspectorProbeHash, HTML_INSPECTOR_PROBE_SOURCE } = await import("../htmlUde");
    const hash = await getHtmlInspectorProbeHash();
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(HTML_INSPECTOR_PROBE_SOURCE),
    );
    const expected = btoa(String.fromCharCode(...new Uint8Array(digest)));
    expect(hash).toBe(expected);
    expect(hash).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(await getHtmlInspectorProbeHash()).toBe(hash);
  });

  // covers: BR-ED-DATA-010
  it("ED-HTML-1-2：set_text 拒绝静默拍平子元素、set_text_node 精准替换、未知/缺参算子显式报错并保护脚本区", async () => {
    const { buildHtmlParseMap, executeHtmlUdeOperations } = await import("../htmlUde");
    const source = [
      "<!doctype html>",
      "<html>",
      "<head><style>:root { --accent: #2563eb; }</style></head>",
      "<body>",
      '  <p id="lead">Hello <strong>Binder</strong> world</p>',
      '  <script>window.__keep = "Q3 report";</script>',
      '  <section id="plain">Text only</section>',
      "</body>",
      "</html>",
    ].join("\n");
    const map = buildHtmlParseMap(source, 1);
    const lead = map.elements.find((el) => el.idAttr === "lead")!;
    const plain = map.elements.find((el) => el.idAttr === "plain")!;

    const flatten = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "set_text", sid: lead.sid, text: "Hello Binder world" }],
    });
    expect(flatten.ok).toBe(false);
    expect(flatten.errors[0]?.code).toBe("FLATTEN_REJECTED");
    expect(flatten.errors[0]?.message).toContain("set_text_node");

    const flattenExplicit = executeHtmlUdeOperations(source, map, 1, {
      operations: [
        { op: "set_text", sid: lead.sid, text: "Hello Binder world", allowFlattenChildren: true },
      ],
    });
    expect(flattenExplicit.ok).toBe(true);
    expect(flattenExplicit.nextSource).not.toContain("<strong>");

    const precise = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "set_text_node", sid: lead.sid, textNodeIndex: 1, text: " world!" }],
    });
    expect(precise.ok).toBe(true);
    expect(precise.nextSource).toContain("<strong>Binder</strong> world!");
    expect(precise.nextSource).toContain("Hello <strong>");

    const scriptOnly = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "str_replace", oldText: "Q3 report", newText: "Q4 report" }],
    });
    expect(scriptOnly.ok).toBe(false);
    expect(scriptOnly.errors[0]?.code).toBe("PROTECTED_REGION");

    const missingParam = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "insert_html", sid: plain.sid, position: "after" }] as never,
    });
    expect(missingParam.ok).toBe(false);
    expect(missingParam.errors[0]?.code).toBe("INVALID_PARAMETER");
    expect(missingParam.errors[0]?.field).toBe("html");

    const unknownOp = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "set_css_rule", name: "--x", value: "1" }] as never,
    });
    expect(unknownOp.ok).toBe(false);
    expect(unknownOp.errors[0]?.code).toBe("UNSUPPORTED_OPERATION");

    const noStyle = [
      "<!doctype html>",
      "<html><head><title>x</title></head><body><p id=\"t\">a</p></body></html>",
    ].join("\n");
    const noStyleMap = buildHtmlParseMap(noStyle, 1);
    const tokenRes = executeHtmlUdeOperations(noStyle, noStyleMap, 1, {
      operations: [{ op: "set_css_token", name: "--brand", value: "#111" }],
    });
    expect(tokenRes.ok).toBe(true);
    expect(tokenRes.nextSource.startsWith("<!doctype html>")).toBe(true);
    expect(tokenRes.nextSource.indexOf("<style>")).toBeGreaterThan(
      tokenRes.nextSource.indexOf("</title>"),
    );

    const crlf = "<html>\r\n<body>\r\n<p>x</p>\n</body>\r\n</html>";
    const crlfMap = buildHtmlParseMap(crlf, 1);
    const paragraph = crlfMap.elements.find((el) => el.tag === "p")!;
    const warned = executeHtmlUdeOperations(crlf, crlfMap, 1, {
      operations: [{ op: "set_attr", sid: paragraph.sid, name: "data-x", value: "1" }],
    });
    expect(warned.ok).toBe(true);
    expect(warned.warnings?.some((w) => w.code === "ENVELOPE_MIXED_EOL")).toBe(true);
  });

  // covers: BR-ED-DATA-010, BR-AG-STATE-006
  it("ED-HTML-1-3：事务日志确定性重放，拒绝单张 agent 提案保留后续人工算子编辑，撤销/重做与保存压缩同源", async () => {
    const {
      appendHtmlJournalEntry,
      clearHtmlUdeSession,
      compactHtmlUdeSessionOnSave,
      getHtmlUdeSession,
      redoHtmlUdeSession,
      rejectHtmlUdeProposal,
      runHtmlUdeSessionTransaction,
      undoHtmlUdeSession,
      upsertHtmlUdeSession,
    } = await import("../htmlUde");
    const relPath = "journal/report.html";
    const origin =
      '<!doctype html><html><body><h1 id="t">标题</h1><p id="a">甲</p></body></html>';
    clearHtmlUdeSession(relPath);
    upsertHtmlUdeSession(relPath, origin, { revision: 1 });

    const agentAfter = origin.replace(">标题<", ">AI 标题<");
    appendHtmlJournalEntry(relPath, agentAfter, { origin: "agent", diffId: "diff-1" });
    const afterAgent = getHtmlUdeSession(relPath)!;
    const paragraph = afterAgent.parseMap.elements.find((el) => el.idAttr === "a")!;
    const tx = runHtmlUdeSessionTransaction(relPath, {
      operations: [{ op: "set_text", sid: paragraph.sid, text: "乙" }],
    });
    expect(tx.ok).toBe(true);
    expect(getHtmlUdeSession(relPath)!.source).toContain("AI 标题");
    expect(getHtmlUdeSession(relPath)!.source).toContain(">乙<");

    const rejected = rejectHtmlUdeProposal(relPath, "diff-1");
    expect(rejected.ok).toBe(true);
    expect(rejected.preservedUserOps).toBe(1);
    expect(rejected.nextSource).toContain(">标题<");
    expect(rejected.nextSource).not.toContain("AI 标题");
    expect(rejected.nextSource).toContain(">乙<");
    expect(getHtmlUdeSession(relPath)!.source).toBe(rejected.nextSource);

    const undone = undoHtmlUdeSession(relPath);
    expect(undone.ok).toBe(true);
    expect(undone.source).not.toContain(">乙<");
    const redone = redoHtmlUdeSession(relPath);
    expect(redone.ok).toBe(true);
    expect(redone.source).toContain(">乙<");

    const beforeCompact = getHtmlUdeSession(relPath)!;
    expect(beforeCompact.journal.length).toBe(2);
    compactHtmlUdeSessionOnSave(relPath, beforeCompact.source);
    const compacted = getHtmlUdeSession(relPath)!;
    expect(compacted.journal.length).toBe(0);
    expect(compacted.journalCursor).toBe(0);
    expect(compacted.originSource).toBe(beforeCompact.source);
    expect(undoHtmlUdeSession(relPath).ok).toBe(false);
    clearHtmlUdeSession(relPath);
  });

  // covers: BR-ED-DATA-010
  it("ED-HTML-1-3：拒绝依赖已屏蔽条目的整篇人工编辑时显式返回冲突，不静默覆盖", async () => {
    const {
      appendHtmlJournalEntry,
      clearHtmlUdeSession,
      rejectHtmlUdeProposal,
      upsertHtmlUdeSession,
    } = await import("../htmlUde");
    const relPath = "journal/conflict.html";
    const origin = "<!doctype html><html><body><p>原始</p></body></html>";
    clearHtmlUdeSession(relPath);
    upsertHtmlUdeSession(relPath, origin, { revision: 1 });
    const agentAfter = origin.replace("原始", "AI 版本");
    appendHtmlJournalEntry(relPath, agentAfter, { origin: "agent", diffId: "diff-2" });
    // 源码视图整篇编辑：beforeSource 已是 agent 版本，拒绝 agent 条目后无法安全重放。
    appendHtmlJournalEntry(relPath, agentAfter.replace("</body>", "<footer>x</footer></body>"), {
      origin: "user",
    });
    const rejected = rejectHtmlUdeProposal(relPath, "diff-2");
    expect(rejected.ok).toBe(false);
    expect(rejected.fallbackFullRollback).toBe(true);
    expect(rejected.conflict?.reason).toBe("SOURCE_BARRIER_DRIFT");
    clearHtmlUdeSession(relPath);
  });

  // covers: BR-ED-DATA-010, BR-PRV-DATA-004
  it("ED-HTML-3-1：布局探针经 iframe 请求/响应通道返回报告，宿主缺失时优雅失败", async () => {
    const {
      clearHtmlUdeSession,
      registerHtmlPreviewFrame,
      requestActiveHtmlLayoutProbe,
      requestActiveHtmlVisualCapture,
      resolveHtmlProbeRequest,
      upsertHtmlUdeSession,
    } = await import("../htmlUde");
    const relPath = "hook/report.html";
    clearHtmlUdeSession(relPath);
    const session = upsertHtmlUdeSession(
      relPath,
      "<!doctype html><html><body><p>x</p></body></html>",
      { revision: 1 },
    );

    await expect(requestActiveHtmlLayoutProbe(relPath, 50)).resolves.toMatchObject({
      ok: false,
      error: "HOST_UNAVAILABLE",
    });
    await expect(requestActiveHtmlVisualCapture(relPath)).resolves.toMatchObject({
      ok: false,
      error: "HOST_UNAVAILABLE",
    });

    const frame = document.createElement("iframe");
    const posted: Array<{ type: string; v: number; patch?: { kind?: string; requestId?: string } }> = [];
    Object.defineProperty(frame, "contentWindow", {
      value: { postMessage: (message: unknown) => posted.push(message as never) },
    });
    registerHtmlPreviewFrame(relPath, frame);
    const pending = requestActiveHtmlLayoutProbe(relPath, 500);
    const requestId = posted[0]?.patch?.requestId;
    expect(posted[0]?.patch?.kind).toBe("run_probe");
    expect(typeof requestId).toBe("string");
    const report = {
      ok: true,
      mode: "runtime" as const,
      timestamp: Date.now(),
      errors: [],
      runtimeErrors: [],
      overflowSids: [],
      overflowNodes: [],
      brokenAssets: [],
      overlapPairs: [],
      emptyStateDetected: false,
      assertions: [],
      viewport: { width: 800, height: 600 },
      viewportWidth: 800,
      scrollHeight: 600,
      elementCount: 3,
      previewEpoch: session.previewEpoch,
      sourceHash: session.contentHash,
    };
    expect(resolveHtmlProbeRequest(relPath, requestId, report)).toBe(true);
    await expect(pending).resolves.toMatchObject({ ok: true });
    expect(resolveHtmlProbeRequest(relPath, requestId, report)).toBe(false);
    registerHtmlPreviewFrame(relPath, null);
    clearHtmlUdeSession(relPath);
  });

  // covers: BR-ED-DATA-010, BR-AG-DATA-018
  it("ED-HTML-3-2：三端 18 算子 parity，create_scaffold/table_op/insert_image 源码补丁", async () => {
    const { buildHtmlParseMap, executeHtmlUdeOperations } = await import("../htmlUde");
    const { getHtmlOpCatalog } = await import("./edHtmlUdeBridge");
    const catalog = getHtmlOpCatalog("all");
    const names = [...catalog.operations, ...catalog.bridgeOperations]
      .map((entry) => entry.op)
      .sort();
    expect(names).toEqual([
      "set_text",
      "set_text_node",
      "wrap_text",
      "str_replace",
      "replace_element",
      "set_inner_html",
      "insert_html",
      "embed_image",
      "embed_html_asset",
      "remove",
      "move",
      "set_attr",
      "set_style",
      "set_css_token",
      "patch_json_island",
      "create_scaffold",
      "table_op",
      "insert_image",
    ].sort());
    expect(catalog.total).toBe(16);
    expect(catalog.totalWithBridge).toBe(18);

    const source =
      '<!doctype html><html><body><table id="t"><tr><td>a</td><td>b</td></tr></table><p id="p">正文</p></body></html>';
    const map = buildHtmlParseMap(source, 1);
    const table = map.elements.find((el) => el.idAttr === "t")!;
    const paragraph = map.elements.find((el) => el.idAttr === "p")!;

    const added = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "table_op", sid: table.sid, action: "addRow" }],
    });
    expect(added.ok).toBe(true);
    expect((added.nextSource.match(/<tr>/g) ?? []).length).toBe(2);

    const addedCol = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "table_op", sid: table.sid, action: "addCol" }],
    });
    expect(addedCol.ok).toBe(true);
    expect((addedCol.nextSource.match(/<td>/g) ?? []).length).toBe(3);

    const cell = executeHtmlUdeOperations(source, map, 1, {
      operations: [
        { op: "table_op", sid: table.sid, action: "setCell", row: 0, col: 1, html: "<strong>185</strong>" },
      ],
    });
    expect(cell.ok).toBe(true);
    expect(cell.nextSource).toContain("<strong>185</strong>");

    const image = executeHtmlUdeOperations(source, map, 1, {
      operations: [
        {
          op: "insert_image",
          sid: paragraph.sid,
          position: "after",
          sourceRelPath: "./assets/a.png",
          alt: "图",
        },
      ],
    });
    expect(image.ok).toBe(true);
    expect(image.nextSource).toContain('<img src="./assets/a.png" alt="图" />');

    const scaffold = executeHtmlUdeOperations(source, map, 1, {
      operations: [{ op: "create_scaffold", kind: "cards", title: "卡片总览" }],
    });
    expect(scaffold.ok).toBe(true);
    expect(scaffold.nextSource).toContain("卡片总览");
    expect(scaffold.nextSource).toContain('class="cards"');
    expect(scaffold.nextSource.startsWith("<!doctype html>")).toBe(true);
  });

  // covers: BR-ED-DATA-010
  it("ED-HTML-2-3：自包含导出内联图片、CSP 与 binder-integrity sha256 协议，链接/路径校验", async () => {
    const { buildSelfContainedHtml } = await import("../components/ed/html/htmlExport");
    const {
      resolveWorkspaceRelativePath,
      validateLinkHref,
      validateWorkspaceAssetPath,
    } = await import("../components/ed/html/htmlSourceSync");
    const source =
      '<!doctype html><html><head><title>t</title></head><body><img src="./a.png"><script>x()</script></body></html>';
    const exported = await buildSelfContainedHtml(source, {
      resolveAsset: async (relPath) =>
        relPath === "./a.png" ? "data:image/png;base64,AAA" : null,
    });
    expect(exported.inlinedAssets).toBe(1);
    expect(exported.strippedScripts).toBe(1);
    expect(exported.html).toContain('src="data:image/png;base64,AAA"');
    expect(exported.html).toContain('http-equiv="Content-Security-Policy"');
    expect(exported.html).not.toContain("<script>x()</script>");
    const match = /name="binder-integrity" content="sha256:([0-9a-f]{64})"/.exec(exported.html);
    expect(match).not.toBeNull();
    const zeroed = exported.html.replace(match![1]!, "0".repeat(64));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(zeroed));
    const hex = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    expect(match![1]).toBe(hex);

    const keepScripts = await buildSelfContainedHtml(source, {
      allowScripts: true,
      injectCsp: false,
      injectIntegrity: false,
    });
    expect(keepScripts.html).toContain("<script>x()</script>");

    expect(validateLinkHref("https://example.com")).toBeNull();
    expect(validateLinkHref("javascript:alert(1)")).not.toBeNull();
    expect(validateWorkspaceAssetPath("./assets/a.png")).toBeNull();
    expect(validateWorkspaceAssetPath("https://cdn/a.png")).not.toBeNull();
    expect(validateWorkspaceAssetPath("/abs/a.png")).not.toBeNull();
    expect(resolveWorkspaceRelativePath("docs/page.html", "../assets/a.png")).toBe(
      "assets/a.png",
    );
    expect(resolveWorkspaceRelativePath("page.html", "../../a.png")).toBeNull();
  });

  // covers: BR-ED-DATA-010
  it("ED-HTML-2-2：查找/替换/表格/内联样式纯函数（大小写、全词、唯一片段、行列增删）", async () => {
    const {
      buildUniqueReplaceSnippet,
      findHtmlMatches,
      mutateTableHtml,
      readInlineStyleValue,
    } = await import("../components/ed/html/htmlSourceSync");
    const source = "<p>Alpha alpha ALPHA</p>";
    expect(findHtmlMatches(source, "alpha", { caseSensitive: true })).toHaveLength(1);
    expect(findHtmlMatches(source, "alpha")).toHaveLength(3);
    expect(findHtmlMatches("foo foobar foo", "foo", { wholeWord: true })).toHaveLength(2);

    const snippet = buildUniqueReplaceSnippet(source, 3, 5, "Beta");
    expect(snippet).not.toBeNull();
    expect(snippet!.oldText).toContain("Alpha");
    expect(snippet!.newText).toContain("Beta");
    expect(snippet!.newText).not.toBe(snippet!.oldText);
    expect(readInlineStyleValue('<p style="font-style: italic; color: red">', "font-style")).toBe(
      "italic",
    );
    expect(readInlineStyleValue("<p>", "font-style")).toBeNull();

    const table = "<table><tbody><tr><td>a</td></tr></tbody></table>";
    const addedRow = mutateTableHtml(table, "addRow");
    expect(addedRow).not.toBeNull();
    expect((addedRow!.match(/<tr>/g) ?? []).length).toBe(2);
    const addedCol = mutateTableHtml(table, "addCol");
    expect((addedCol!.match(/<td>/g) ?? []).length).toBe(2);
    expect(mutateTableHtml(table, "delRow")).toBeNull();
    const twoRows = mutateTableHtml(addedRow!, "delRow");
    expect((twoRows!.match(/<tr>/g) ?? []).length).toBe(1);
  });

  // covers: BR-ED-DATA-010
  it("ED-HTML-2-1：文本节点差异生成 set_text_node 热补丁，结构/脚本/属性变化回退整页重载", async () => {
    const { buildHtmlParseMap } = await import("../htmlUde");
    const { computeTextNodeHotPatches } = await import("../components/ed/html/htmlSourceSync");
    const prev =
      '<!doctype html><html><body><p id="a">摘要 <strong>Q3</strong> 结束</p><script>window.v=1</script></body></html>';
    const textChanged =
      '<!doctype html><html><body><p id="a">摘要 <strong>Q3</strong> 完成</p><script>window.v=1</script></body></html>';
    const textPatches = computeTextNodeHotPatches(
      prev,
      buildHtmlParseMap(prev, 1),
      textChanged,
      buildHtmlParseMap(textChanged, 2),
    );
    expect(textPatches).not.toBeNull();
    expect(textPatches).toHaveLength(1);
    expect(textPatches![0]!.index).toBe(1);
    expect(textPatches![0]!.text).toBe(" 完成");

    const entityChanged = prev.replace("结束", "A &amp; B");
    const entityPatches = computeTextNodeHotPatches(
      prev,
      buildHtmlParseMap(prev, 1),
      entityChanged,
      buildHtmlParseMap(entityChanged, 2),
    );
    expect(entityPatches![0]!.text).toBe(" A & B");

    const scriptChanged = prev.replace("window.v=1", "window.v=2");
    expect(
      computeTextNodeHotPatches(
        prev,
        buildHtmlParseMap(prev, 1),
        scriptChanged,
        buildHtmlParseMap(scriptChanged, 2),
      ),
    ).toBeNull();

    const attrChanged = prev.replace('id="a"', 'id="a" class="lead"');
    expect(
      computeTextNodeHotPatches(
        prev,
        buildHtmlParseMap(prev, 1),
        attrChanged,
        buildHtmlParseMap(attrChanged, 2),
      ),
    ).toBeNull();

    const nodeAdded = prev.replace("</p>", "<span>新增</span></p>");
    expect(
      computeTextNodeHotPatches(
        prev,
        buildHtmlParseMap(prev, 1),
        nodeAdded,
        buildHtmlParseMap(nodeAdded, 2),
      ),
    ).toBeNull();
  });

  // covers: BR-ED-DATA-010, BR-CORE-STATE-001
  it("openDocument/saveDocument 出站守卫自动剥离检视属性、阻断悬空 Vault 占位符，并在放弃会话时释放内存", async () => {
    const { openDocument, saveDocument, discardDocumentSession } = await import("./edService");
    const { getHtmlUdeSession, unfoldHtmlVault, clearAllHtmlUdeSessions } = await import("../htmlUde");

    try {
      const bigBase64 = "B".repeat(2500);
      const diskHtml = `<!doctype html><html><body><p>正文</p><img src="data:image/webp;base64,${bigBase64}"></body></html>`;
      invokeMock.mockImplementation((_cmd, args) => {
        const req = (args as { request: { command: string; params?: { content?: string } } }).request;
        if (req.command === "ws.read_doc") {
          return Promise.resolve(ok({ content: diskHtml, baseline: "b1" }));
        }
        if (req.command === "ws.save_doc") {
          return Promise.resolve(ok({ baseline: "b2" }));
        }
        return Promise.resolve(ok({}));
      });

      await openDocument("deck/report.html");
      const ude = getHtmlUdeSession("deck/report.html");
      expect(ude).not.toBeNull();
      expect(ude!.vault.entries.size).toBe(1);
      expect(ude!.vault.foldedSource).toContain("binder-vault://blob/asset_001");

      // 在折叠源码上编辑标题后经 unfoldHtmlVault + saveDocument 保存，写盘必须还原完整单文件 HTML 且剥离临时 data-binder-sid
      const editedFolded = ude!.vault.foldedSource.replace("<p>正文</p>", '<p data-binder-sid="4">已更新正文</p>');
      const restoredForSave = unfoldHtmlVault(editedFolded, ude!.vault);
      const saveOk = await saveDocument(restoredForSave);
      expect(saveOk.ok).toBe(true);
      const saveCall = invokeMock.mock.calls.find(
        ([, a]) => (a as { request: { command: string } }).request.command === "ws.save_doc",
      );
      const writtenContent = (saveCall?.[1] as { request: { params: { content: string } } }).request.params.content;
      expect(writtenContent).not.toContain("binder-vault://");
      expect(writtenContent).not.toContain("data-binder-sid=");
      expect(writtenContent).toContain("<p>已更新正文</p>");
      expect(writtenContent).toContain(`data:image/webp;base64,${bigBase64}`);

      // 若混入未展开的 binder-vault://blob/ 句柄，saveDocument 出站守卫必须拒绝写盘
      const saveBad = await saveDocument(`${editedFolded}`);
      expect(saveBad.ok).toBe(false);
      if (!saveBad.ok) {
        expect(saveBad.message).toContain("UNRESOLVED_VAULT_TOKEN");
      }

      await discardDocumentSession("deck/report.html");
      expect(getHtmlUdeSession("deck/report.html")).toBeNull();
    } finally {
      clearAllHtmlUdeSessions();
    }
  });

  // covers: BR-ED-DATA-010, BR-PRV-DATA-004
  it("WP-HTML-UDE-CANVAS-02：预览探针注入仅作用于内存拷贝、postMessage 严格围栏校验、定格打印剥离脚本并冻结动画", async () => {
    const {
      buildHtmlParseMap,
      injectHtmlPreviewProbe,
      parseProbeMessage,
      buildStaticProbeReport,
      buildFrozenPrintHtml,
    } = await import("../htmlUde");
    const source =
      '<!doctype html><html><head><style>@keyframes spin{to{transform:rotate(360deg)}}</style></head><body><h1 id="t">演示标题</h1><script>window.run=1</script></body></html>';
    const map = buildHtmlParseMap(source, 3);

    // 1. 静态未授信模式仅注入样式与 data-binder-sid，严禁注入探针脚本
    const staticCopy = injectHtmlPreviewProbe(source, map, {
      mode: "inspect",
      canvasWidth: 1120,
      includeScript: false,
    });
    expect(staticCopy).toContain('data-binder-sid="');
    expect(staticCopy).not.toContain('data-binder-probe="1"');
    expect(source).not.toContain("data-binder-sid=");

    // 2. 授信沙箱模式注入版本化探针脚本，且 parseProbeMessage 严格拦截错版本/非法类型
    const sandboxCopy = injectHtmlPreviewProbe(source, map, {
      mode: "inspect",
      canvasWidth: 1120,
      includeScript: true,
    });
    expect(sandboxCopy).toContain('data-binder-probe="1"');
    expect(sandboxCopy).toContain('data-v="3"');
    expect(parseProbeMessage({ type: "binder-html:select", v: 3, sid: 4, tag: "h1", text: "演示标题" }, 3)).toEqual({
      type: "binder-html:select",
      v: 3,
      sid: 4,
      tag: "h1",
      text: "演示标题",
    });
    expect(parseProbeMessage({ type: "binder-html:select", v: 2, sid: 4, tag: "h1" }, 3)).toBeNull();
    expect(parseProbeMessage({ type: "binder-html:evil", v: 3, sid: 4 }, 3)).toBeNull();

    // 3. 静态体检识别截断 HTML，完整 HTML 通过
    expect(buildStaticProbeReport(source, map, 1120).ok).toBe(true);
    const truncated = "<!doctype html><html><body><p>未闭合";
    expect(buildStaticProbeReport(truncated, buildHtmlParseMap(truncated, 1), 840).ok).toBe(false);

    // 4. 定格打印快照强制剥离所有 <script> 与临时 data-binder-sid，并注入定宽版心与动画暂停样式
    const frozen = buildFrozenPrintHtml(sandboxCopy, { canvasWidth: 1120, title: "季度简报" });
    expect(frozen).not.toContain("<script");
    expect(frozen).not.toContain("data-binder-sid=");
    expect(frozen).toContain("animation-play-state: paused !important");
    expect(frozen).toContain("max-width: 1120px !important");
  });

  // covers: BR-ED-DATA-010, BR-AG-DATA-018, BR-AG-STATE-006
  it("WP-HTML-UDE-AGENT-03：UiAgentBridge 支持未打开 HTML 无头 html_ude_inspect（Vault 折叠）与 html_ude_stage 原子试算", async () => {
    const { getHtmlOpCatalog } = await import("./edHtmlUdeBridge");
    const { executeUiBridgeRequest } = await import("./uiAgentBridge");
    const { clearAllHtmlUdeSessions } = await import("../htmlUde");
    const { discardDocumentSession } = await import("./edService");

    // 1. 算子目录按域与关键词查询
    expect(getHtmlOpCatalog("all").total).toBe(16);
    expect(getHtmlOpCatalog("data").operations[0]?.op).toBe("patch_json_island");
    expect(getHtmlOpCatalog("all", "css").operations.some((o) => o.op === "set_css_token")).toBe(true);

    const bigImg = "C".repeat(2600);
    const rawHtml = [
      "<!doctype html>",
      "<html>",
      "<head><style>:root { --brand: #1d4ed8; }</style></head>",
      "<body>",
      "  <!-- 保持原注释 -->",
      '  <h1 id="title">原季度报告</h1>',
      `  <img id="cover" src="data:image/png;base64,${bigImg}" />`,
      '  <script id="kpi" type="application/json">{"sales":100}</script>',
      "  <script>window.__untouched = true;</script>",
      "</body>",
      "</html>",
    ].join("\n");

    invokeMock.mockImplementation((_cmd, args) => {
      const req = (args as { request: { command: string } }).request;
      if (req.command === "ws.read_doc") {
        return Promise.resolve(ok({ content: rawHtml, baseline: "h-b1" }));
      }
      return Promise.resolve(ok({}));
    });

    try {
      // 2. 对未打开的 HTML 发起 html_ude_inspect(overview)，自动建立无头会话
      const overviewResp = await executeUiBridgeRequest({
        callId: "c-html-ov",
        turnId: "t-html-1",
        op: "html_ude_inspect",
        args: { relPath: "agent/brief.html", mode: "overview" },
        timeoutMs: 5000,
        issuedAt: Date.now(),
      });
      expect(overviewResp.ok).toBe(true);
      const ov = overviewResp.payload as {
        docRevision: number;
        contentHash: string;
        vaultCount: number;
        jsonIslands: Array<{ islandId: string }>;
        outline: Array<{ sid: number; id?: string }>;
      };
      expect(ov.docRevision).toBe(1);
      expect(ov.vaultCount).toBe(1);
      expect(ov.jsonIslands[0]?.islandId).toBe("kpi");
      const titleSid = ov.outline.find((n) => n.id === "title")!.sid;

      // 3. query / read_node 强制 Vault 折叠，绝不把大体积 Base64 灌入代理上下文
      const queryResp = await executeUiBridgeRequest({
        callId: "c-html-q",
        turnId: "t-html-1",
        op: "html_ude_inspect",
        args: { relPath: "agent/brief.html", mode: "query", options: { tag: "img" } },
        timeoutMs: 5000,
        issuedAt: Date.now(),
      });
      expect(queryResp.ok).toBe(true);
      const imgHit = (queryResp.payload as { hits: Array<{ outerHtml: string }> }).hits[0]!;
      expect(imgHit.outerHtml).toContain("binder-vault://blob/");
      expect(imgHit.outerHtml).not.toContain(bigImg);

      // 4. html_ude_stage 原子复合修改（文本 + CSS 变量 + JSON 数据岛），保留原注释、脚本与大体积 Base64 字节
      const stageResp = await executeUiBridgeRequest({
        callId: "c-html-st",
        turnId: "t-html-1",
        op: "html_ude_stage",
        args: {
          relPath: "agent/brief.html",
          expectedRevision: ov.docRevision,
          expectedContentHash: ov.contentHash,
          operations: [
            { op: "set_text", sid: titleSid, text: "Q4 经营复盘" },
            { op: "set_css_token", name: "--brand", value: "#0f766e" },
            { op: "patch_json_island", islandId: "kpi", patch: { sales: 240 } },
          ],
        },
        timeoutMs: 5000,
        issuedAt: Date.now(),
      });
      expect(stageResp.ok).toBe(true);
      const staged = stageResp.payload as {
        nextSource: string;
        needsSelfHeal: boolean;
        runtimeCheck: { ok: boolean };
      };
      expect(staged.needsSelfHeal).toBe(false);
      expect(staged.runtimeCheck.ok).toBe(true);
      expect(staged.nextSource).toContain("<!-- 保持原注释 -->");
      expect(staged.nextSource).toContain("window.__untouched = true;");
      expect(staged.nextSource).toContain(`data:image/png;base64,${bigImg}`);
      expect(staged.nextSource).toContain('<h1 id="title">Q4 经营复盘</h1>');
      expect(staged.nextSource).toContain("--brand: #0f766e");
      expect(staged.nextSource).toContain('"sales": 240');

      // 5. 乐观锁版本陈旧时拒绝试算并返回 retriable=true
      const staleResp = await executeUiBridgeRequest({
        callId: "c-html-stale",
        turnId: "t-html-1",
        op: "html_ude_stage",
        args: {
          relPath: "agent/brief.html",
          expectedRevision: 99,
          operations: [{ op: "set_text", sid: titleSid, text: "过期写入" }],
        },
        timeoutMs: 5000,
        issuedAt: Date.now(),
      });
      expect(staleResp.ok).toBe(false);
      expect(staleResp.error?.code).toBe("HTML_UDE_STALE_REVISION");
      expect(staleResp.error?.retriable).toBe(true);
    } finally {
      await discardDocumentSession("agent/brief.html");
      clearAllHtmlUdeSessions();
    }
  });

  // covers: BR-ED-DATA-010
  it("WP-HTML-UDE-OFFICE-04：离线单文件骨架、微组件零外部 CDN，演播切片支持显式标记与自由降级并剥离脚本", async () => {
    const {
      HTML_THEME_PRESETS,
      HTML_MICRO_COMPONENTS,
      buildHtmlDocumentSkeleton,
      buildHtmlParseMap,
      extractHtmlSlideSections,
    } = await import("../htmlUde");

    expect(HTML_THEME_PRESETS.length).toBe(3);
    expect(HTML_MICRO_COMPONENTS.length).toBe(4);
    for (const comp of HTML_MICRO_COMPONENTS) {
      expect(comp.html).not.toMatch(/https?:\/\//i);
    }

    const deckHtml = buildHtmlDocumentSkeleton("deck", "年度战略汇报", "studio");
    expect(deckHtml).toContain("<!doctype html>");
    expect(deckHtml).not.toMatch(/https?:\/\//i);
    const deckSlides = extractHtmlSlideSections(deckHtml, buildHtmlParseMap(deckHtml, 1), 1280);
    expect(deckSlides.length).toBe(3);
    expect(deckSlides[0]?.title).toBe("年度战略汇报");
    expect(deckSlides[0]?.safeHtml).not.toContain("<script");

    // 自由编写的 HTML 无 data-binder-slide 标记时，自动按顶层 <section> 降级分页并剥离脚本
    const freeHtml =
      "<!doctype html><html><body><section><h2>第一章</h2><p>内容一</p></section><section><h2>第二章</h2><script>alert(1)</script></section></body></html>";
    const freeSlides = extractHtmlSlideSections(freeHtml, buildHtmlParseMap(freeHtml, 1), 840);
    expect(freeSlides.length).toBe(2);
    expect(freeSlides[1]?.title).toBe("第二章");
    expect(freeSlides[1]?.safeHtml).not.toContain("<script");
  });
});

}
