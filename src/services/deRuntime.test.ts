import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { deStore, resolveProposalBatchCohort, toGreenReview, EXPIRED_REASON_TEXT, type DiffView } from "../store/deStore";
import { edStore } from "../store/edStore";
import {
  acceptDiff,
  applyOpenSessionDiff,
  expireOverlappingPendingDiffs,
  expireStalePendingForPath,
  extractDiffTargetBlockIds,
  generateSampleDiff,
  loadPersistedDiffs,
  persistImageDiffSnapshots,
  promotePendingDiffOnOpen,
  rejectAllDiffs,
  rejectDiff,
} from "./deService";
import type { DocumentImageSnapshot } from "./edImageOps";

// covers: BR-DE-DATA-001, BR-DE-STATE-001, BR-ED-STATE-001
describe("ProposalBatch cohort 校验", () => {
  const grouped = (id: string, groupIndex: number, groupCount = 2): DiffView => ({
    diffId: id,
    blockId: `p-${groupIndex}`,
    relPath: "notes/a.docx",
    title: id,
    before: `before-${groupIndex}`,
    after: `after-${groupIndex}`,
    state: "pending",
    patchKind: "block_ops",
    draftMode: "current_editor",
    baseSessionVersion: 7,
    baseContentHash: "base-hash",
    proposalBatch: { id: "proposal-1", groupIndex, groupCount },
    blockOpsPayload: {
      payloadVersion: 1,
      base: { sessionVersion: 7, contentHash: "base-hash" },
      operations: [{
        op: "replace_node",
        blockId: `p-${groupIndex}`,
        fingerprint: `fp-${groupIndex}`,
        expectedNodeType: "paragraph",
        beforeNode: { type: "paragraph", attrs: { blockId: `p-${groupIndex}` } },
        afterNode: { type: "paragraph", attrs: { blockId: `p-${groupIndex}` } },
      }],
    },
  });

  it("缺组时等待，乱序到达后按 group_index 形成完整 cohort", () => {
    const first = grouped("d-1", 1);
    const second = grouped("d-2", 2);
    expect(resolveProposalBatchCohort([second], second).status).toBe("waiting");
    const result = resolveProposalBatchCohort([second, first], second);
    expect(result.status).toBe("ready");
    expect(result.diffs.map((diff) => diff.diffId)).toEqual(["d-1", "d-2"]);
  });

  it("重复组序、基线漂移或目标重叠均失败关闭", () => {
    const first = grouped("d-1", 1);
    const duplicate = grouped("d-2", 1);
    expect(resolveProposalBatchCohort([first, duplicate], first)).toMatchObject({ status: "invalid" });

    const stale = { ...grouped("d-2", 2), baseContentHash: "other" };
    expect(resolveProposalBatchCohort([first, stale], first)).toMatchObject({ status: "invalid" });

    const overlap = grouped("d-2", 2);
    overlap.blockOpsPayload = {
      ...overlap.blockOpsPayload!,
      operations: [{ ...overlap.blockOpsPayload!.operations[0], blockId: "p-1" }],
    };
    expect(resolveProposalBatchCohort([first, overlap], first)).toMatchObject({
      status: "invalid",
      reason: "DE_PROPOSAL_BATCH_TARGET_OVERLAP",
    });
  });

  it("一张卡进入终态不改变同批兄弟卡", () => {
    deStore.reset();
    deStore.addDiff(grouped("d-1", 1));
    deStore.addDiff(grouped("d-2", 2));
    deStore.applyBackendState("d-1", "Rejected", true);
    expect(deStore.getSnapshot().diffs.map((diff) => [diff.diffId, diff.state])).toEqual([
      ["d-1", "rejected"],
      ["d-2", "pending"],
    ]);
  });
});

// Migrated intact from src/services/deService.test.ts.
{
const tauriMock = vi.hoisted(() => ({ invoke: vi.fn() }));
const edServiceMock = vi.hoisted(() => ({
  openDocument: vi.fn(),
  persistSessionSnapshot: vi.fn(),
  reclaimHeadlessSessionIfClean: vi.fn(),
}));
const edLocateMock = vi.hoisted(() => ({
  applyEditOps: vi.fn(),
  getActiveDocumentContent: vi.fn(),
  getActiveEditor: vi.fn(),
  getActiveEditorBinding: vi.fn(() => null),
}));
const edBlockOpsMock = vi.hoisted(() => ({
  applyStructuredBlockOperations: vi.fn(),
  validateStructuredBlockOperations: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMock.invoke }));
vi.mock("./edService", () => edServiceMock);
vi.mock("./edLocate", () => edLocateMock);
vi.mock("./edBlockOps", () => edBlockOpsMock);


const invokeMock = vi.mocked(invoke);

beforeEach(() => {
  invokeMock.mockReset();
  edServiceMock.openDocument.mockReset();
  edServiceMock.persistSessionSnapshot.mockReset();
  edServiceMock.persistSessionSnapshot.mockResolvedValue(undefined);
  edLocateMock.applyEditOps.mockReset();
  edLocateMock.applyEditOps.mockReturnValue({ ok: true });
  edLocateMock.getActiveDocumentContent.mockReset();
  edLocateMock.getActiveDocumentContent.mockReturnValue(null);
  edLocateMock.getActiveEditor.mockReset();
  edLocateMock.getActiveEditor.mockReturnValue(null);
  edBlockOpsMock.validateStructuredBlockOperations.mockReset();
  edBlockOpsMock.validateStructuredBlockOperations.mockReturnValue({ ok: true, affectedBlockIds: ["p-1"] });
  edBlockOpsMock.applyStructuredBlockOperations.mockReset();
  edBlockOpsMock.applyStructuredBlockOperations.mockReturnValue({ ok: true, affectedBlockIds: ["p-1"] });
  deStore.reset();
  edStore.reset();
});

function lastCommand(): string {
  const calls = invokeMock.mock.calls;
  const [, arg] = calls[calls.length - 1] as [string, { request: { command: string } }];
  return arg.request.command;
}

describe("deService 草稿 diff 裁决", () => {
  // covers: BR-DE-DATA-001, BR-DE-STATE-001
  it("loadPersistedDiffs：只恢复批次元数据完整的可裁决卡，损坏批次失败关闭", async () => {
    invokeMock.mockResolvedValue({
      result: [
        {
          diff_id: "d-valid",
          target: { rel_path: "notes/a.md" },
          status: "pending",
          created_at: 1,
          projection: {
            proposal_batch_id: "batch-1",
            group_index: 1,
            group_count: 2,
            patch_kind: "replace_document",
            before_text: "旧",
            after_text: "新",
          },
        },
        {
          diff_id: "d-invalid",
          target: { rel_path: "notes/b.md" },
          status: "pending",
          created_at: 2,
          projection: {
            proposal_batch_id: "batch-broken",
            group_index: 3,
            group_count: 2,
            patch_kind: "replace_document",
          },
        },
      ],
    });

    await loadPersistedDiffs();

    expect(deStore.getSnapshot().diffs).toEqual([
      expect.objectContaining({
        diffId: "d-valid",
        state: "pending",
        proposalBatch: { id: "batch-1", groupIndex: 1, groupCount: 2 },
      }),
      expect.objectContaining({
        diffId: "d-invalid",
        state: "error",
        readonly: true,
        errorCode: "DE_PROPOSAL_BATCH_INVALID",
        proposalBatch: undefined,
      }),
    ]);
  });

  // covers: BR-DE-DATA-002
  it("persistImageDiffSnapshots：经受控 command 持久化完整前后图片快照", async () => {
    const before: DocumentImageSnapshot[] = [{
      imageId: "image_0_abcd",
      fingerprint: "abcd",
      ordinal: 0,
      blockId: "b-img",
      imagePos: 2,
      standalone: true,
      alt: "项目图",
      width: "240",
      height: null,
      mediaRef: "media/image.png",
      projectSourcePath: "images/image.png",
      projectSourceHash: "a".repeat(64),
      alignment: "left" as const,
      capabilities: ["delete_image", "resize_image", "move_image", "set_image_layout"],
      resizeBounds: { min: 40, max: 800 },
      moveDirections: ["up", "down"],
    }];
    invokeMock.mockResolvedValue({ result: { persisted: true } });

    await persistImageDiffSnapshots("d-image", before, [], ["b-img"]);

    expect(invokeMock).toHaveBeenCalledWith("dispatch", {
      request: expect.objectContaining({
        command: "de.update_image_diff_snapshots",
        params: {
          diffId: "d-image",
          before,
          after: [],
          affectedBlockIds: ["b-img"],
        },
      }),
    });
  });

  // covers: BR-DE-DATA-002, BR-ED-DATA-001
  it("rejectDiff：BlockOperation 先做反向冲突预检，再精确恢复节点而不整篇覆盖", async () => {
    const before = '<ul><li><p data-block-id="p-1">原第一条</p></li><li><p data-block-id="p-2">第二条</p></li></ul>';
    edStore.loadDoc("a.docx", before, 1, null, "html");
    const fakeEditor = { state: {} };
    edLocateMock.getActiveEditor.mockReturnValue(fakeEditor);
    edLocateMock.getActiveDocumentContent.mockReturnValue(before);
    invokeMock.mockResolvedValue({ result: { rejected: true } });
    const blockOpsPayload = {
      payloadVersion: 1 as const,
      base: { sessionVersion: 1, contentHash: "base-hash" },
      operations: [{
        op: "replace_node" as const,
        blockId: "p-1",
        fingerprint: "block-v1-old",
        expectedNodeType: "paragraph",
        beforeNode: {
          type: "paragraph",
          attrs: { blockId: "p-1" },
          content: [{ type: "text", text: "原第一条" }],
        },
        afterNode: {
          type: "paragraph",
          attrs: { blockId: "p-1" },
          content: [{ type: "text", text: "新第一条" }],
        },
      }],
    };
    deStore.addDiff({
      diffId: "d-block",
      blockId: "p-1",
      relPath: "a.docx",
      title: "结构化块修改",
      before: "原第一条",
      after: "新第一条",
      state: "pending",
      patchKind: "block_ops",
      blockOpsPayload,
      draftApplied: true,
      draftBaseContent: before,
      draftBaseTabState: "normal",
    });

    await rejectDiff("d-block");

    expect(edBlockOpsMock.validateStructuredBlockOperations).toHaveBeenCalledWith(
      fakeEditor,
      blockOpsPayload,
      "reverse",
    );
    expect(lastCommand()).toBe("de.reject_diff");
    expect(edBlockOpsMock.applyStructuredBlockOperations).toHaveBeenCalledWith(
      fakeEditor,
      blockOpsPayload,
      "reverse",
    );
    expect(edLocateMock.applyEditOps).not.toHaveBeenCalled();
    expect(edStore.getSnapshot().loadedContent).toBe(before);
  });

  it("rejectDiff：BlockOperation fingerprint 已变化时进入冲突且不提交后端拒绝", async () => {
    edStore.loadDoc("a.docx", '<p data-block-id="p-1">用户后改</p>', 1, null, "html");
    edLocateMock.getActiveEditor.mockReturnValue({ state: {} });
    edBlockOpsMock.validateStructuredBlockOperations.mockReturnValue({
      ok: false,
      reason: "ED_BLOCK_OPERATION_FINGERPRINT_CHANGED",
    });
    deStore.addDiff({
      diffId: "d-block-conflict",
      blockId: "p-1",
      relPath: "a.docx",
      title: "结构化块修改",
      before: "原文",
      after: "候选",
      state: "pending",
      patchKind: "block_ops",
      blockOpsPayload: {
        payloadVersion: 1,
        base: { sessionVersion: 1, contentHash: "base-hash" },
        operations: [{
          op: "replace_node",
          blockId: "p-1",
          fingerprint: "block-v1-old",
          expectedNodeType: "paragraph",
          beforeNode: { type: "paragraph", attrs: { blockId: "p-1" } },
          afterNode: { type: "paragraph", attrs: { blockId: "p-1" } },
        }],
      },
      draftApplied: true,
    });

    await rejectDiff("d-block-conflict");

    expect(invokeMock).not.toHaveBeenCalled();
    expect(edBlockOpsMock.applyStructuredBlockOperations).not.toHaveBeenCalled();
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "conflict",
      errorCode: "ED_BLOCK_OPERATION_FINGERPRINT_CHANGED",
    });
  });

  // covers: BR-ED-STATE-001
  it("generateSampleDiff：以当前编辑器 LogicalState 为 before，不退回 stale 缓存", async () => {
    edStore.loadDoc("a.md", "缓存内容", 1);
    edLocateMock.getActiveDocumentContent.mockReturnValue("当前编辑器内容");
    invokeMock.mockResolvedValue({ result: { diff_id: "d-sample" } });

    await generateSampleDiff();

    const [, arg] = invokeMock.mock.calls[0] as [string, { request: { command: string; params: { afterContent: string } } }];
    expect(arg.request.command).toBe("de.generate_diff");
    expect(arg.request.params.afterContent).toContain("当前编辑器内容");
    expect(arg.request.params.afterContent).not.toContain("缓存内容");
  });

  // covers: BR-CORE-STATE-001
  // 有 LogicalState：接受卡片只推进生命周期，内容已在预览时进入会话，绝不重复落盘。
  it("acceptDiff：当前编辑器草稿 diff 只确认 accepted，不调用旧落盘重开路径", async () => {
    edStore.loadDoc("a.md", "旧", 1);
    deStore.addDiff({
      diffId: "d1",
      blockId: "b1",
      relPath: "a.md",
      title: "改第二段",
      before: "旧",
      after: "新",
      state: "pending",
      draftApplied: true,
    });
    invokeMock.mockResolvedValue({ result: { accepted: true } });

    await acceptDiff("d1");

    expect(lastCommand()).toBe("de.accept_draft_diff");
    expect(edServiceMock.openDocument).not.toHaveBeenCalled();
  });

  it("acceptDiff：当前编辑器预览尚在排队时不允许绕过预览直接写盘", async () => {
    edStore.loadDoc("a.md", "旧", 1);
    deStore.addDiff({
      diffId: "d-preview-queued",
      blockId: "b1",
      relPath: "a.md",
      title: "等待预览",
      before: "旧",
      after: "新",
      state: "pending",
      draftMode: "current_editor",
      draftPreviewState: "queued",
    });

    await acceptDiff("d-preview-queued");

    expect(invokeMock).not.toHaveBeenCalled();
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "pending",
      draftPreviewState: "queued",
    });
  });

  it("acceptDiff：BlockOperation 被后置编辑时进入冲突且不确认 accepted", async () => {
    edStore.loadDoc("a.docx", '<p data-block-id="p-1">用户后改</p>', 1, null, "html");
    const fakeEditor = { state: {} };
    edLocateMock.getActiveEditor.mockReturnValue(fakeEditor);
    edBlockOpsMock.validateStructuredBlockOperations.mockReturnValue({
      ok: false,
      reason: "ED_BLOCK_OPERATION_FINGERPRINT_CHANGED",
    });
    const blockOpsPayload = {
      payloadVersion: 1 as const,
      base: { sessionVersion: 1, contentHash: "base-hash" },
      operations: [{
        op: "replace_node" as const,
        blockId: "p-1",
        fingerprint: "block-v1-old",
        expectedNodeType: "paragraph",
        beforeNode: { type: "paragraph", attrs: { blockId: "p-1" } },
        afterNode: { type: "paragraph", attrs: { blockId: "p-1" } },
      }],
    };
    deStore.addDiff({
      diffId: "d-block-accept-conflict",
      blockId: "p-1",
      relPath: "a.docx",
      title: "结构化块修改",
      before: "原文",
      after: "候选",
      state: "pending",
      patchKind: "block_ops",
      blockOpsPayload,
      draftApplied: true,
    });

    await acceptDiff("d-block-accept-conflict");

    expect(edBlockOpsMock.validateStructuredBlockOperations).toHaveBeenCalledWith(
      fakeEditor,
      blockOpsPayload,
      "reverse",
    );
    expect(invokeMock).not.toHaveBeenCalled();
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "conflict",
      errorCode: "ED_BLOCK_OPERATION_FINGERPRINT_CHANGED",
    });
  });

  it("acceptDiff：整篇草稿 diff 也只确认 accepted，不走旧落盘重开路径", async () => {
    edStore.loadDoc("a.docx", "<p>新</p>", 1, null, "html");
    deStore.addDiff({
      diffId: "d-whole",
      blockId: "",
      relPath: "a.docx",
      title: "整篇改写",
      before: "<p>旧</p>",
      after: "<p>新</p>",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "<p>旧</p>",
      draftBaseTabState: "saved",
    });
    invokeMock.mockResolvedValue({ result: { accepted: true } });

    await acceptDiff("d-whole");

    expect(lastCommand()).toBe("de.accept_draft_diff");
    expect(edServiceMock.openDocument).not.toHaveBeenCalled();
  });

  // covers: BR-CORE-STATE-002
  it("acceptDiff：未打开文档保留 de.accept_diff 后台路径", async () => {
    deStore.addDiff({
      diffId: "d2",
      blockId: "",
      relPath: "a.md",
      title: "整篇",
      before: "旧",
      after: "新",
      state: "pending",
    });
    invokeMock.mockResolvedValue({ result: { entry_id: "e1", version_seq: 3 } });

    await acceptDiff("d2");

    expect(lastCommand()).toBe("de.accept_diff");
    expect(edServiceMock.openDocument).not.toHaveBeenCalled();
  });

  it("acceptDiff：已打开文档非草稿路径不走后台 accept_diff", async () => {
    edStore.loadDoc("a.docx", "<p>旧</p>", 1, null, "html");
    deStore.addDiff({
      diffId: "d-bdocx-bg",
      blockId: "b1",
      relPath: "a.docx",
      title: "后台 bdocx 修改",
      before: "旧",
      after: "新",
      state: "pending",
    });

    await acceptDiff("d-bdocx-bg");

    expect(invokeMock).not.toHaveBeenCalled();
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "error",
      errorCode: "DE_OPEN_DOC_REQUIRES_LOGICAL_STATE",
    });
  });

  it("acceptDiff：未应用错误态不再次接受，也不覆盖首要错误码", async () => {
    edStore.loadDoc("a.docx", "<p>当前</p>", 1, null, "html");
    deStore.addDiff({
      diffId: "d-image-stale",
      blockId: "b1",
      relPath: "a.docx",
      title: "图片居中",
      before: "当前图片",
      after: "图片操作：对齐 1",
      state: "error",
      errorCode: "ED_IMAGE_SNAPSHOT_STALE",
      patchKind: "image_ops",
    });

    await acceptDiff("d-image-stale");

    expect(invokeMock).not.toHaveBeenCalled();
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "error",
      errorCode: "ED_IMAGE_SNAPSHOT_STALE",
    });
  });

  it("applyOpenSessionDiff：已打开非激活文档应用 LogicalState，但保持 pending 等待用户裁决", async () => {
    edStore.loadDoc("target.md", "一\n旧", 1);
    edStore.loadDoc("active.md", "当前", 2);
    const target = edStore.getSnapshot().sessions["target.md"];
    deStore.addDiff({
      diffId: "d-open",
      blockId: "",
      blockIndex: 1,
      relPath: "target.md",
      title: "修改非激活文档",
      before: "旧",
      after: "新",
      state: "pending",
      patchKind: "replace_block",
      draftMode: "open_session",
      snapshotSource: "open_editor_session",
      baseSessionVersion: target.sessionVersion,
      baseContentHash: target.contentHash,
    });
    await applyOpenSessionDiff("d-open");

    expect(edStore.getSnapshot().sessions["target.md"]).toMatchObject({
      content: "一\n新",
      tabState: "dirty",
      sessionVersion: target.sessionVersion + 1,
    });
    expect(edServiceMock.persistSessionSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      relPath: "target.md",
      content: "一\n新",
      source: "open_editor_session",
      dirty: true,
    }));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "pending",
      draftApplied: true,
    });
  });

  // covers: BR-CORE-STATE-001
  it("acceptDiff：非活动 LogicalState 预览后仍可由用户显式接受", async () => {
    edStore.loadDoc("target.md", "一\n旧", 1);
    edStore.loadDoc("active.md", "当前", 2);
    const target = edStore.getSnapshot().sessions["target.md"];
    deStore.addDiff({
      diffId: "d-open-accept",
      blockId: "",
      blockIndex: 1,
      relPath: "target.md",
      title: "修改非激活文档",
      before: "旧",
      after: "新",
      state: "pending",
      patchKind: "replace_block",
      draftMode: "open_session",
      snapshotSource: "open_editor_session",
      baseSessionVersion: target.sessionVersion,
      baseContentHash: target.contentHash,
    });
    await applyOpenSessionDiff("d-open-accept");
    invokeMock.mockResolvedValue({ result: { accepted: true } });

    await acceptDiff("d-open-accept");

    expect(lastCommand()).toBe("de.accept_draft_diff");
    expect(invokeMock).toHaveBeenLastCalledWith("dispatch", expect.objectContaining({
      request: expect.objectContaining({
        params: expect.objectContaining({ applyContext: "open_session" }),
      }),
    }));
    expect(edStore.getSnapshot().sessions["target.md"]?.content).toBe("一\n新");
  });

  // covers: BR-CORE-STATE-003
  it("promotePendingDiffOnOpen：目标打开后只迁移到 LogicalState 路径，保持 pending", async () => {
    deStore.addDiff({
      diffId: "d-promote",
      blockId: "block-2",
      relPath: "target.md",
      title: "后台建议",
      before: "旧",
      after: "新",
      state: "pending",
      draftMode: "background",
      snapshotSource: "disk_snapshot",
    });
    invokeMock.mockResolvedValue({ result: { diff_id: "d-promote", pending: true } });

    await promotePendingDiffOnOpen("d-promote", "block-live");

    expect(lastCommand()).toBe("de.promote_pending_diff_on_open");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "pending",
      blockId: "block-live",
      draftMode: "current_editor",
    });
  });

  // covers: BR-CORE-STATE-003
  it("rejectDiff：打开后迁移的非活动 LogicalState 可回滚且卡片仍可拒绝", async () => {
    edStore.loadDoc("target.md", "旧", 1);
    edStore.loadDoc("active.md", "当前", 2);
    edStore.updateContent("target.md", "新");
    deStore.addDiff({
      diffId: "d-promote-reject",
      blockId: "",
      relPath: "target.md",
      title: "迁移建议",
      before: "旧",
      after: "新",
      state: "pending",
      draftMode: "current_editor",
      draftApplied: true,
      draftBaseContent: "旧",
      draftBaseTabState: "normal",
      draftAfterContent: "新",
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });

    await rejectDiff("d-promote-reject");

    expect(lastCommand()).toBe("de.reject_diff");
    expect(edStore.getSnapshot().sessions["target.md"]).toMatchObject({
      content: "旧",
      tabState: "normal",
    });
    expect(edServiceMock.persistSessionSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      relPath: "target.md",
      content: "旧",
    }));
  });

  it("applyOpenSessionDiff：目标 LogicalState 已推进时过期，不覆盖新内容", async () => {
    edStore.loadDoc("target.md", "一\n旧", 1);
    edStore.loadDoc("active.md", "当前", 2);
    const target = edStore.getSnapshot().sessions["target.md"];
    edStore.updateContent("target.md", "一\n用户新改");
    deStore.addDiff({
      diffId: "d-open-stale",
      blockId: "",
      blockIndex: 1,
      relPath: "target.md",
      title: "修改非激活文档",
      before: "旧",
      after: "新",
      state: "pending",
      patchKind: "replace_block",
      draftMode: "open_session",
      snapshotSource: "open_editor_session",
      baseSessionVersion: target.sessionVersion,
      baseContentHash: target.contentHash,
      readonly: true,
    });
    invokeMock.mockResolvedValue({ result: { diff_id: "d-open-stale", status: "expired" } });

    await applyOpenSessionDiff("d-open-stale");

    expect(edStore.getSnapshot().sessions["target.md"]?.content).toBe("一\n用户新改");
    expect(edServiceMock.persistSessionSnapshot).not.toHaveBeenCalled();
    expect(lastCommand()).toBe("de.expire_diff");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "expired",
      errorCode: "ED_OPEN_SESSION_BASE_MISMATCH",
    });
  });

  it("rejectDiff：当前编辑器草稿 diff 后端拒绝后回滚目标块 before", async () => {
    edStore.loadDoc("a.md", "新", 1);
    edStore.markDirty();
    deStore.addDiff({
      diffId: "d3",
      blockId: "b1",
      relPath: "a.md",
      title: "改第二段",
      before: "旧",
      after: "新",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "旧",
      draftBaseTabState: "saved",
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });
    edLocateMock.getActiveDocumentContent.mockReturnValue("旧");

    await rejectDiff("d3");

    expect(lastCommand()).toBe("de.reject_diff");
    expect(edLocateMock.applyEditOps).toHaveBeenCalledWith([{ op: "replace_block", blockId: "b1", text: "旧" }]);
    expect(edStore.getSnapshot()).toMatchObject({ loadedContent: "旧", tabState: "saved" });

    // text_line 块级回滚（ED-TXT-2）：deService 必须优先 rollbackDiffDraft/宿主局部回滚，
    // 仅当返回 scope=block 且 ok 时保留区间外用户编辑，不再整篇 replace_document。
    // covers: BR-DE-DATA-005
    const { registerDiffHostAdapter } = await import("../diffCore");
    const rollbackBlockDraft = vi.fn(() => ({ ok: true }));
    const unregisterHost = registerDiffHostAdapter({
      hostKind: "plain_text",
      previewMode: "in_place_draft",
      isReady: () => true,
      onReady: () => () => {},
      locate: async () => ({ status: "located" }),
      rollbackBlockDraft,
    });
    try {
      edStore.loadDoc("a.txt", "新\n保留", 1, null, "text", "text");
      edStore.markDirty();
      deStore.addDiff({
        diffId: "d3-plain",
        blockId: "",
        relPath: "a.txt",
        title: "改第一行",
        before: "旧",
        after: "新",
        state: "pending",
        patchKind: "replace_block",
        draftApplied: true,
        draftBaseContent: "旧\n保留",
        draftBaseTabState: "saved",
        anchor: { kind: "text_line", startLine: 1, endLine: 1 },
      });
      invokeMock.mockResolvedValue({ result: { rejected: true } });
      edLocateMock.applyEditOps.mockClear();
      edLocateMock.getActiveDocumentContent.mockReturnValue("旧\n用户编辑");
      await rejectDiff("d3-plain");
      expect(rollbackBlockDraft).toHaveBeenCalledWith("a.txt", "旧\n保留", { kind: "text_line", startLine: 1, endLine: 1 });
      expect(edLocateMock.applyEditOps).not.toHaveBeenCalled();
      expect(edStore.getSnapshot()).toMatchObject({ loadedContent: "旧\n用户编辑", tabState: "dirty" });
    } finally {
      unregisterHost();
    }
  });

  it("rejectDiff：回滚后若完整内容仍不同于草稿前快照，则保留 dirty", async () => {
    edStore.loadDoc("a.md", "新", 1);
    edStore.markDirty();
    deStore.addDiff({
      diffId: "d4",
      blockId: "b1",
      relPath: "a.md",
      title: "改第二段",
      before: "旧",
      after: "新",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "旧",
      draftBaseTabState: "saved",
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });
    edLocateMock.getActiveDocumentContent.mockReturnValue("旧\n用户额外编辑");

    await rejectDiff("d4");

    expect(edStore.getSnapshot().loadedContent).toBe("旧\n用户额外编辑");
    expect(edStore.getSnapshot().tabState).toBe("dirty");
  });

  it("rejectDiff：样式草稿 diff 用草稿前全文恢复，而不是只回滚单块文本", async () => {
    edStore.loadDoc("a.docx", "<p><strong>新</strong></p>", 1, null, "html");
    edStore.markDirty();
    deStore.addDiff({
      diffId: "d5",
      blockId: "b1",
      relPath: "a.docx",
      title: "加粗",
      before: "旧",
      after: "（样式修改）",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "<p>旧</p>",
      draftBaseTabState: "saved",
      styleOpsPayload: [{ op: "set_mark", blockId: "b1", start: 0, end: 1, mark: { type: "bold" } }],
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });

    await rejectDiff("d5");

    expect(edLocateMock.applyEditOps).toHaveBeenCalledWith([{ op: "replace_document", content: "<p>旧</p>", format: "html", contentFormat: "html" }]);
    expect(edStore.getSnapshot()).toMatchObject({ loadedContent: "<p>旧</p>", tabState: "saved" });
  });

  // covers: BR-DE-STATE-001, BR-ED-DATA-003
  it("rejectDiff：BDocx 携带内存 draftBasePmDoc 时走无损 PM JSON 回滚，终态后自动释放", async () => {
    const pmDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: {
            blockId: "b1",
            ooxmlOriginalXml: "<w:p><w:r><w:t>旧</w:t></w:r></w:p>",
            ooxmlRawPPr: "<w:pPr><w:jc w:val=\"center\"/></w:pPr>",
          },
          content: [{ type: "text", text: "旧" }],
        },
      ],
    };
    edStore.loadDoc("doc.draft.docx", "<p>新</p>", 1, null, "html", "html");
    deStore.addDiff({
      diffId: "diff-pm-rollback",
      blockId: "b1",
      relPath: "doc.draft.docx",
      title: "BDocx 样式修改",
      before: "旧",
      after: "新",
      state: "pending",
      patchKind: "style_ops",
      styleOpsPayload: [{ op: "set_mark", blockId: "b1", start: 0, end: 1, mark: { type: "bold" } }],
    });
    deStore.markDraftApplied("diff-pm-rollback", "<p>旧</p>", "saved", "<p>新</p>", pmDoc);
    expect(deStore.getSnapshot().diffs[0]?.draftBasePmDoc).toEqual(pmDoc);

    invokeMock.mockResolvedValue({ result: { rejected: true } });
    edLocateMock.getActiveDocumentContent.mockReturnValueOnce("<p>新</p>");
    edLocateMock.applyEditOps.mockClear();

    await rejectDiff("diff-pm-rollback");

    expect(edLocateMock.applyEditOps).toHaveBeenCalledWith([
      {
        op: "replace_document",
        content: "<p>旧</p>",
        format: "html",
        contentFormat: "html",
        pmDoc,
      },
    ]);
    deStore.applyBackendState("diff-pm-rollback", "Rejected", true);
    expect(deStore.getSnapshot().diffs[0]?.draftBasePmDoc).toBeUndefined();
  });

  // covers: BR-DE-DATA-002, BR-ED-DATA-003
  it("rejectDiff：ImageOperation 即使有 anchor blockId 也按草稿前全文恢复", async () => {
    edStore.loadDoc("a.docx", '<p data-block-id="b1">旧</p><p><img src="media/new.png"></p>', 1, null, "html");
    edStore.markDirty();
    deStore.addDiff({
      diffId: "d-image",
      blockId: "b1",
      relPath: "a.docx",
      title: "插入图片",
      before: "当前图片 0 张",
      after: "图片操作：插入 1 张，删除 0 张",
      state: "pending",
      patchKind: "image_ops",
      draftApplied: true,
      draftBaseContent: '<p data-block-id="b1">旧</p>',
      draftBaseTabState: "saved",
      imageOpsPayload: {
        base: { sessionVersion: 1, contentHash: "h1" },
        operations: [{
          op: "insert_image",
          anchorBlockId: "b1",
          position: "after",
          assetId: "asset_new",
          sourcePath: "images/new.png",
          sourceHash: "a".repeat(64),
          mediaRef: `media/binder-project-${"a".repeat(64)}.png`,
        }],
      },
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });

    await rejectDiff("d-image");

    expect(edLocateMock.applyEditOps).toHaveBeenCalledWith([{
      op: "replace_document",
      content: '<p data-block-id="b1">旧</p>',
      format: "html",
      contentFormat: "html",
    }]);
    expect(edStore.getSnapshot()).toMatchObject({
      loadedContent: '<p data-block-id="b1">旧</p>',
      tabState: "saved",
    });
  });

  it("rejectDiff：多图片组合 Diff 后有人工编辑时完整回滚且保留 dirty", async () => {
    const before = '<p data-block-id="a"><img src="media/a.png"></p><p data-block-id="b"><img src="media/b.png"></p>';
    const after = '<p data-block-id="a" style="text-align:center"><img src="media/a.png" width="240"></p><p data-block-id="b"><img src="media/b.png"></p>';
    edStore.loadDoc("a.docx", after, 1, null, "html");
    deStore.addDiff({
      diffId: "d-image-composite",
      blockId: "",
      relPath: "a.docx",
      title: "调整多张图片",
      before: "当前图片 2 张",
      after: "图片操作 3 项",
      state: "pending",
      patchKind: "image_ops",
      draftApplied: true,
      draftBaseContent: before,
      draftAfterContent: after,
      draftBaseTabState: "saved",
      imageOpsPayload: {
        base: { sessionVersion: 1, contentHash: "h1" },
        operations: [
          { op: "resize_image", imageId: "image-a", fingerprint: "fp-a", width: 240 },
          { op: "set_image_layout", imageId: "image-a", fingerprint: "fp-a", alignment: "center" },
          { op: "move_image", imageId: "image-b", fingerprint: "fp-b", direction: "up" },
        ],
      },
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });
    edLocateMock.getActiveDocumentContent.mockReturnValue(`${after}<p>用户后置编辑</p>`);

    await rejectDiff("d-image-composite");

    expect(edLocateMock.applyEditOps).toHaveBeenCalledWith([{
      op: "replace_document",
      content: before,
      format: "html",
      contentFormat: "html",
    }]);
    expect(edStore.getSnapshot()).toMatchObject({
      loadedContent: before,
      tabState: "dirty",
    });
  });

  it("rejectDiff：整篇草稿 diff 用草稿前全文恢复", async () => {
    edStore.loadDoc("a.docx", "<p>新</p>", 1, null, "html");
    edStore.markDirty();
    deStore.addDiff({
      diffId: "d6",
      blockId: "",
      relPath: "a.docx",
      title: "整篇改写",
      before: "<p>旧</p>",
      after: "<p>新</p>",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "<p>旧</p>",
      draftBaseTabState: "saved",
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });

    await rejectDiff("d6");

    expect(edLocateMock.applyEditOps).toHaveBeenCalledWith([{ op: "replace_document", content: "<p>旧</p>", format: "html", contentFormat: "html" }]);
    expect(edStore.getSnapshot()).toMatchObject({ loadedContent: "<p>旧</p>", tabState: "saved" });
  });

  // covers: A-CORE-C-T-01 §5.4（D4 后置编辑检测 — 无后置编辑不应产生虚假 dirty）
  it("rejectDiff：整篇草稿，diff 生效后无用户编辑 → 不产生 false dirty", async () => {
    edStore.loadDoc("a.md", "旧", 1);
    deStore.addDiff({
      diffId: "d7",
      blockId: "",
      relPath: "a.md",
      title: "整篇改写",
      before: "旧",
      after: "新内容",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "旧",
      draftAfterContent: "新内容",
      draftBaseTabState: "saved",
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });
    // 当前内容 = diff 应用后的内容，无后续编辑
    edLocateMock.getActiveDocumentContent.mockReturnValue("新内容");

    await rejectDiff("d7");

    expect(lastCommand()).toBe("de.reject_diff");
    expect(edStore.getSnapshot()).toMatchObject({ loadedContent: "旧", tabState: "saved" });
  });

  // covers: A-CORE-C-T-01 §5.4（D4 后置编辑检测 — 有后置编辑应产生 dirty）
  it("rejectDiff：整篇草稿，diff 生效后用户又编辑 → 产生 dirty", async () => {
    edStore.loadDoc("a.md", "旧", 1);
    deStore.addDiff({
      diffId: "d8",
      blockId: "",
      relPath: "a.md",
      title: "整篇改写",
      before: "旧",
      after: "新内容",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "旧",
      draftAfterContent: "新内容",
      draftBaseTabState: "saved",
    });
    invokeMock.mockResolvedValue({ result: { rejected: true } });
    // 当前内容 ≠ draftAfterContent，用户在后置编辑
    edLocateMock.getActiveDocumentContent.mockReturnValue("新内容 + 用户后置编辑");

    await rejectDiff("d8");

    expect(lastCommand()).toBe("de.reject_diff");
    expect(edStore.getSnapshot()).toMatchObject({ loadedContent: "旧", tabState: "dirty" });

    // SYS-HTML-1-3（P0-3）：HTML 可屏蔽事务日志拒绝 AI 提案时经 tombstone+replay 保留后置手工编辑。
    const {
      clearHtmlUdeSession,
      getHtmlUdeSession,
      runHtmlUdeSessionTransaction,
      upsertHtmlUdeSession,
    } = await import("../htmlUde");
    clearHtmlUdeSession("report.html");
    const originHtml = "<!DOCTYPE html><html><body><h1>标题</h1><p>正文</p></body></html>";
    const s0 = upsertHtmlUdeSession("report.html", originHtml, { revision: 1, resetJournal: true });
    const h1Sid = s0.parseMap.elements.find((el) => el.tag === "h1")!.sid;
    const pSid = s0.parseMap.elements.find((el) => el.tag === "p")!.sid;
    const aiRes = runHtmlUdeSessionTransaction(
      "report.html",
      { operations: [{ op: "set_text", sid: h1Sid, text: "AI标题" }] },
      { origin: "agent", diffId: "d-html-1" },
    );
    expect(aiRes.ok).toBe(true);
    const userRes = runHtmlUdeSessionTransaction(
      "report.html",
      { operations: [{ op: "set_text", sid: pSid, text: "人工后置正文" }] },
      { origin: "user" },
    );
    expect(userRes.ok).toBe(true);
    edStore.loadDoc("report.html", userRes.nextSource, 1, null, "html_file", "text");
    deStore.addDiff({
      diffId: "d-html-1",
      blockId: "",
      relPath: "report.html",
      title: "修改 HTML 标题",
      before: originHtml,
      after: aiRes.nextSource,
      state: "pending",
      draftApplied: true,
      draftBaseContent: originHtml,
      draftAfterContent: aiRes.nextSource,
      draftBaseTabState: "saved",
    });
    edLocateMock.getActiveDocumentContent.mockReturnValue(userRes.nextSource);
    await rejectDiff("d-html-1");
    expect(edStore.getSnapshot().loadedContent).toContain("<h1>标题</h1>");
    expect(edStore.getSnapshot().loadedContent).toContain("<p>人工后置正文</p>");
    expect(getHtmlUdeSession("report.html")?.source).toContain("<p>人工后置正文</p>");
    clearHtmlUdeSession("report.html");
  });
});
}

// Migrated intact from src/store/deStore.test.ts.
{
const mk = (id: string, state: DiffView["state"]): DiffView => ({
  diffId: id,
  blockId: "",
  title: "t",
  before: "a",
  after: "b",
  state,
});

beforeEach(() => deStore.reset());

describe("deStore 状态投影（SM-DE-01）", () => {
  // covers: BR-DE-STATE-001
  it("addDiff 追加；reset 清空", () => {
    deStore.addDiff(mk("d1", "pending"));
    expect(deStore.getSnapshot().diffs.map((d) => d.diffId)).toEqual(["d1"]);
    deStore.reset();
    expect(deStore.getSnapshot().diffs).toEqual([]);
  });

  // covers: BR-DE-STATE-001
  // 后端 SM-DE-01 广播投影：Rust DiffState → 视觉态；三终态不被本地呈现/再次广播覆盖。
  it("applyBackendState 投影后端态：Pending→pending，Accepted→accepted；终态不回退", () => {
    deStore.addDiff(mk("d", "pending"));
    deStore.applyBackendState("d", "Accepted", true);
    expect(deStore.getSnapshot().diffs[0].state).toBe("accepted");
    // 已终态：再投影 Pending 不回退（与后端 transition 守护一致）
    deStore.applyBackendState("d", "Pending", false);
    expect(deStore.getSnapshot().diffs[0].state).toBe("accepted");
  });

  // covers: BR-DE-STATE-001
  it("三终态互斥不可逆：本地呈现 setLocalView 不覆盖后端终态", () => {
    for (const terminal of ["accepted", "rejected", "expired"] as const) {
      deStore.reset();
      deStore.addDiff(mk("d", terminal));
      deStore.setLocalView("d", "applying");
      expect(deStore.getSnapshot().diffs[0].state).toBe(terminal);
    }
  });

  // covers: BR-WS-STATE-001
  // SM-WS-02 落盘机广播投影：Applying→applying 过渡；Applied→accepted；Discarded 不投影（终态归 SM-DE-01）。
  it("applyWsApplyState 投影落盘机：Applying→applying，Applied→accepted，Discarded 不覆盖", () => {
    deStore.addDiff(mk("d", "pending"));
    deStore.applyWsApplyState("d", "Applying");
    expect(deStore.getSnapshot().diffs[0].state).toBe("applying");
    deStore.applyWsApplyState("d", "Applied");
    expect(deStore.getSnapshot().diffs[0].state).toBe("accepted");
    // Discarded 不投影（不回退已 accepted）
    deStore.reset();
    deStore.addDiff(mk("d2", "pending"));
    deStore.applyWsApplyState("d2", "Discarded");
    expect(deStore.getSnapshot().diffs[0].state).toBe("pending");
  });

  // covers: BR-DE-STATE-001
  it("setLocalView 推进非终态过渡呈现；attachMeta 回填元数据不改状态", () => {
    deStore.addDiff(mk("d", "pending"));
    deStore.setLocalView("d", "applying");
    expect(deStore.getSnapshot().diffs[0].state).toBe("applying");
    deStore.attachMeta("d", { timelineSeq: 7 });
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({ state: "applying", timelineSeq: 7 });
  });

  // covers: A-CORE-C-T-01 §5.4（D4 缺陷修复）
  it("D4 修复：markDraftApplied 记录 draftBaseDirty 和 draftAfterContent", () => {
    deStore.addDiff({ ...mk("d", "pending"), relPath: "a.md", blockId: "b1", draftPreviewState: "queued" });
    deStore.markDraftApplied("d", "base", "dirty", "afterContent");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      draftPreviewState: "applied",
      draftApplied: true,
      draftBaseContent: "base",
      draftBaseTabState: "dirty",
      draftBaseDirty: true,
      draftAfterContent: "afterContent",
    });
    deStore.reset();
    deStore.addDiff({ ...mk("d2", "pending"), relPath: "b.md", blockId: "b2" });
    deStore.markDraftApplied("d2", "clean", "normal", "cleanAfter");
    expect(deStore.getSnapshot().diffs[0].draftBaseDirty).toBe(false);
    expect(deStore.getSnapshot().diffs[0].draftAfterContent).toBe("cleanAfter");
  });

  it("编辑器预览失败保留 pending proposal 的未应用事实和错误码", () => {
    deStore.addDiff({ ...mk("d-preview-failed", "pending"), draftPreviewState: "queued" });
    deStore.markDraftPreviewFailed("d-preview-failed", "ED_BLOCK_OPERATION_RESULT_MISMATCH");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "error",
      draftPreviewState: "failed",
      errorCode: "ED_BLOCK_OPERATION_RESULT_MISMATCH",
    });
    expect(deStore.getSnapshot().diffs[0].draftApplied).toBeUndefined();
  });

  it("编辑器预览结果写入可检索的最小运行日志，不记录建议正文", () => {
    const trace = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      deStore.addDiff({ ...mk("d-preview-trace", "pending"), draftPreviewState: "queued", after: "不应出现在日志中" });
      deStore.markDraftPreviewFailed("d-preview-trace", "ED_BLOCK_OPERATION_RESULT_MISMATCH");

      expect(trace).toHaveBeenCalledWith(expect.stringContaining('"diff_id":"d-preview-trace"'));
      expect(trace).toHaveBeenCalledWith(expect.stringContaining('"preview_state":"failed"'));
      expect(trace).toHaveBeenCalledWith(expect.not.stringContaining("不应出现在日志中"));
    } finally {
      trace.mockRestore();
    }
  });

  it("草稿 diff：应用后保留草稿标记；accepted 立即无 GreenReview，保存只标记落盘", () => {
    deStore.addDiff({ ...mk("d", "pending"), relPath: "a.md", blockId: "b1" });
    deStore.markDraftApplied("d", "base", "saved");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      draftApplied: true,
      draftBaseContent: "base",
      draftBaseTabState: "saved",
      draftSaved: false,
    });
    expect(toGreenReview("pending")).toBe("pending");
    deStore.applyBackendState("d", "Accepted", true);
    expect(toGreenReview("accepted")).toBeNull();
    deStore.markDraftSaved("a.md");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({ state: "accepted", draftSaved: true });
  });

  it("保存投影不得把 pending 草稿伪造成 accepted", () => {
    deStore.addDiff({ ...mk("d-pending", "pending"), relPath: "a.md", blockId: "b1" });
    deStore.markDraftApplied("d-pending", "base", "saved");
    deStore.markDraftSaved("a.md");
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({ state: "pending", draftSaved: false });
  });

  // covers: BR-DE-DATA-002
  it("ImageOperation 前后实例和受影响 Block 与同一 DiffView 绑定", () => {
    const image: DocumentImageSnapshot = {
      imageId: "image_0_fp",
      fingerprint: "fp",
      ordinal: 0,
      blockId: "b-image",
      imagePos: 1,
      standalone: true,
      alt: null,
      width: null,
      height: null,
      mediaRef: "media/image.png",
      projectSourcePath: null,
      projectSourceHash: null,
      alignment: "left" as const,
      capabilities: ["delete_image", "resize_image", "move_image", "set_image_layout"],
      resizeBounds: { min: 40, max: 800 },
      moveDirections: [],
    };
    deStore.addDiff({ ...mk("d-image", "pending"), patchKind: "image_ops" });
    deStore.setImageSnapshots("d-image", [], [image], ["b1", "b-image"]);
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      imageBefore: [],
      imageAfter: [image],
      imageAffectedBlockIds: ["b1", "b-image"],
    });
  });

  it("toGreenReview 映射：仅未裁决卡有装饰；accepted/rejected/expired/error→null", () => {
    expect(toGreenReview("pending")).toBe("pending");
    expect(toGreenReview("conflict")).toBe("pending");
    expect(toGreenReview("validating")).toBe("applying");
    expect(toGreenReview("applying")).toBe("applying");
    expect(toGreenReview("accepted")).toBeNull();
    expect(toGreenReview("rejected")).toBeNull();
    expect(toGreenReview("expired")).toBeNull();
    expect(toGreenReview("error")).toBeNull();
  });

  it("expired 5 种细分原因均有引导文案", () => {
    const reasons = [
      "document_revision_advanced",
      "block_resolve_failed",
      "overlapping_range",
      "external_file_changed",
      "apply_replace_failed",
    ] as const;
    for (const r of reasons) expect(EXPIRED_REASON_TEXT[r]).toBeTruthy();
  });
});

describe("连续 Proposal 前卡失效（BR-SYS-STATE-008 · REQ-DE-009）", () => {
  function pendingDiff(id: string, relPath: string, opts: { version?: number; hash?: string; mode?: string }) {
    deStore.addDiff({
      diffId: id,
      blockId: "",
      relPath,
      title: id,
      before: "",
      after: "",
      state: "pending",
      draftMode: opts.mode as DiffView["draftMode"],
      baseSessionVersion: opts.version,
      baseContentHash: opts.hash,
    });
  }

  // covers: BR-SYS-STATE-008
  it("后续 Proposal 基准推进使同文档旧 pending 卡失效（document_revision_advanced）", async () => {
    vi.mocked(invoke).mockResolvedValue({ correlation_id: "c1", result: { expired: true } });
    pendingDiff("diff-1", "notes/a.md", { version: 1, hash: "h1", mode: "open_session" });
    pendingDiff("diff-2", "notes/a.md", { version: 3, hash: "h3", mode: "open_session" });

    await expireStalePendingForPath("notes/a.md", "diff-2", { sessionVersion: 3, contentHash: "h3" });

    const diffs = deStore.getSnapshot().diffs;
    expect(diffs.find((d) => d.diffId === "diff-1")).toMatchObject({ state: "expired", readonly: true });
    expect(diffs.find((d) => d.diffId === "diff-2")?.state).toBe("pending"); // 新卡不被误失效
    // 保留历史不可裁决：本地未覆盖为 accepted/rejected
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "diff-1")?.expiredReason).toBe("document_revision_advanced");
  });

  // covers: BR-SYS-STATE-008
  it("并行同基准 pending 卡不失效（不构成基准推进）", async () => {
    vi.mocked(invoke).mockResolvedValue({ correlation_id: "c1", result: { expired: true } });
    pendingDiff("diff-1", "notes/a.md", { version: 2, hash: "h2", mode: "open_session" });
    pendingDiff("diff-2", "notes/a.md", { version: 2, hash: "h2", mode: "open_session" });

    await expireStalePendingForPath("notes/a.md", "diff-2", { sessionVersion: 2, contentHash: "h2" });

    const diffs = deStore.getSnapshot().diffs;
    expect(diffs.find((d) => d.diffId === "diff-1")?.state).toBe("pending");
    expect(diffs.find((d) => d.diffId === "diff-2")?.state).toBe("pending");
  });

  // covers: BR-SYS-STATE-008
  it("background pending 卡（无 LogicalState 基准）不参与失效", async () => {
    vi.mocked(invoke).mockResolvedValue({ correlation_id: "c1", result: { expired: true } });
    pendingDiff("diff-bg", "notes/a.md", { mode: "background" }); // 无 base 版本/哈希
    pendingDiff("diff-2", "notes/a.md", { version: 3, hash: "h3", mode: "open_session" });

    await expireStalePendingForPath("notes/a.md", "diff-2", { sessionVersion: 3, contentHash: "h3" });

    const diffs = deStore.getSnapshot().diffs;
    expect(diffs.find((d) => d.diffId === "diff-bg")?.state).toBe("pending");
    expect(diffs.find((d) => d.diffId === "diff-2")?.state).toBe("pending");
  });

  // covers: BR-SYS-STATE-008
  it("不同文档的 pending 卡互不影响", async () => {
    vi.mocked(invoke).mockResolvedValue({ correlation_id: "c1", result: { expired: true } });
    pendingDiff("diff-a", "notes/a.md", { version: 1, hash: "h1", mode: "open_session" });
    pendingDiff("diff-b", "notes/b.md", { version: 1, hash: "h1", mode: "open_session" });

    await expireStalePendingForPath("notes/a.md", "diff-b", { sessionVersion: 5, contentHash: "h5" });

    const diffs = deStore.getSnapshot().diffs;
    expect(diffs.find((d) => d.diffId === "diff-a")?.state).toBe("expired");
    expect(diffs.find((d) => d.diffId === "diff-b")?.state).toBe("pending");
  });

  // covers: BR-DE-STATE-001, BR-SYS-STATE-008
  it("同块重叠后卡应用时立即淘汰前序重叠 pending 卡，非重叠块 pending 卡保持并存", async () => {
    vi.mocked(invoke).mockResolvedValue({ correlation_id: "c1", result: { expired: true } });
    deStore.addDiff({
      diffId: "diff-b1-first",
      blockId: "b1",
      relPath: "notes/a.md",
      title: "修改块 b1（第一次）",
      before: "old",
      after: "mid",
      state: "pending",
    });
    deStore.addDiff({
      diffId: "diff-b2-independent",
      blockId: "b2",
      relPath: "notes/a.md",
      title: "修改块 b2（独立块）",
      before: "b2-old",
      after: "b2-new",
      state: "pending",
    });
    const secondCard: DiffView = {
      diffId: "diff-b1-second",
      blockId: "b1",
      relPath: "notes/a.md",
      title: "修改块 b1（第二次）",
      before: "mid",
      after: "final",
      state: "pending",
    };
    deStore.addDiff(secondCard);

    await expireOverlappingPendingDiffs(
      "notes/a.md",
      [secondCard.diffId],
      extractDiffTargetBlockIds(secondCard),
    );

    const diffs = deStore.getSnapshot().diffs;
    expect(diffs.find((d) => d.diffId === "diff-b1-first")?.state).toBe("expired");
    expect(diffs.find((d) => d.diffId === "diff-b1-first")?.errorCode).toBe("DE_OVERLAPPING_BLOCK_SUPERSEDED");
    expect(diffs.find((d) => d.diffId === "diff-b2-independent")?.state).toBe("pending");
    expect(diffs.find((d) => d.diffId === "diff-b1-second")?.state).toBe("pending");
  });
});

// covers: BR-CORE-STATE-001, BR-CORE-STATE-003, BR-DE-DATA-003
describe("未打开文档无头 LogicalState（Headless LogicalSession）多 Diff 叠加与独立裁决", () => {
  it("未打开文本/MD 多 Diff（a→a+b→a+b+c）：双接受得 a+b+c，拒卡1接卡2得 a+c（绝不覆盖或偷渡）", async () => {
    const { ensureHeadlessSession } = await vi.importActual<typeof import("./edService")>("./edService");
    edStore.reset();
    deStore.reset();
    vi.mocked(invoke).mockImplementation((_cmd, args) => {
      const req = (args as { request: { command: string } }).request;
      if (req.command === "ws.read_doc") {
        return Promise.resolve({ correlation_id: "c", result: { content: "line0\nline1\nline2", baseline: 100 } });
      }
      if (req.command === "de.accept_draft_diff") {
        return Promise.resolve({ correlation_id: "c", result: { accepted: true } });
      }
      if (req.command === "de.reject_diff") {
        return Promise.resolve({ correlation_id: "c", result: { status: "rejected" } });
      }
      return Promise.resolve({ correlation_id: "c", result: { ok: true } });
    });

    // 1. 后台建立无头逻辑态（不激活 Tab）
    const snap1 = await ensureHeadlessSession("notes/unopened.txt");
    expect(snap1).not.toBeNull();
    expect(edStore.getSnapshot().openPath).toBeNull();
    expect(edStore.getSnapshot().sessions["notes/unopened.txt"]?.isHeadless).toBe(true);

    // 2. 卡 1 改块 1（line1 -> B）
    deStore.addDiff({
      diffId: "hl-1",
      blockId: "b1",
      blockIndex: 1,
      relPath: "notes/unopened.txt",
      patchKind: "replace_block",
      draftMode: "headless_session",
      snapshotSource: "headless_editor_session",
      baseSessionVersion: snap1!.sessionVersion,
      baseContentHash: snap1!.contentHash,
      title: "卡 1",
      before: "line1",
      after: "B",
      state: "pending",
    });
    await applyOpenSessionDiff("hl-1");
    const afterCard1 = edStore.getSnapshot().sessions["notes/unopened.txt"]!;
    expect(afterCard1.content).toBe("line0\nB\nline2");

    // 3. 卡 2 基于最新无头逻辑态改块 2（line2 -> C）
    deStore.addDiff({
      diffId: "hl-2",
      blockId: "b2",
      blockIndex: 2,
      relPath: "notes/unopened.txt",
      patchKind: "replace_block",
      draftMode: "headless_session",
      snapshotSource: "headless_editor_session",
      baseSessionVersion: afterCard1.sessionVersion,
      baseContentHash: afterCard1.contentHash,
      title: "卡 2",
      before: "line2",
      after: "C",
      state: "pending",
    });
    await applyOpenSessionDiff("hl-2");
    expect(edStore.getSnapshot().sessions["notes/unopened.txt"]?.content).toBe("line0\nB\nC");

    // 4. 拒绝卡 1 + 接受卡 2 → 精准回滚块 1，保留块 2（a+c），绝不偷渡 B
    await rejectDiff("hl-1");
    await acceptDiff("hl-2");
    expect(edStore.getSnapshot().sessions["notes/unopened.txt"]?.content).toBe("line0\nline1\nC");
  }, 15000);

  it("未打开 BDocx 经无头 LogicalState 执行多卡 block_ops 叠加、单卡精准回滚，并在打开时无缝升级为 UI Tab", async () => {
    const JSZip = (await import("jszip")).default;
    const { ensureHeadlessSession, openDocument } = await vi.importActual<typeof import("./edService")>("./edService");
    const { clearDocxV2Session, getDocxV2Session } = await import("../docxEngine/index");
    edStore.reset();
    deStore.reset();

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
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body><w:p w14:paraId="11111111"><w:r><w:t>P1</w:t></w:r></w:p><w:p w14:paraId="22222222"><w:r><w:t>P2</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
    );
    const bytesBase64 = await zip.generateAsync({ type: "base64" });
    const relPath = "notes/unopened.draft.docx";
    let openPkgCalls = 0;

    vi.mocked(invoke).mockImplementation((_cmd, args) => {
      const req = (args as { request: { command: string } }).request;
      if (req.command === "doc.open_ooxml_package") {
        openPkgCalls += 1;
        return Promise.resolve({
          correlation_id: "c",
          result: { format: "docx", docx_base64: bytesBase64, baseline: 300, page_setup: null },
        });
      }
      if (req.command === "de.accept_draft_diff") return Promise.resolve({ correlation_id: "c", result: { accepted: true } });
      if (req.command === "de.reject_diff") return Promise.resolve({ correlation_id: "c", result: { status: "rejected" } });
      return Promise.resolve({ correlation_id: "c", result: { ok: true } });
    });

    try {
      const snap1 = await ensureHeadlessSession(relPath);
      expect(snap1?.blockSnapshots?.map((b) => b.blockId)).toEqual(["b_p_11111111", "b_p_22222222"]);
      expect(edStore.getSnapshot().sessions[relPath]?.isHeadless).toBe(true);

      // 卡 1（block_ops 改 P1 -> P1_B）
      deStore.addDiff({
        diffId: "bd-1",
        blockId: "b_p_11111111",
        relPath,
        patchKind: "block_ops",
        draftMode: "headless_session",
        snapshotSource: "headless_editor_session",
        baseSessionVersion: snap1!.sessionVersion,
        baseContentHash: snap1!.contentHash,
        title: "改 P1",
        before: "P1",
        after: "P1_B",
        state: "pending",
        blockOpsPayload: {
          payloadVersion: 1,
          base: { sessionVersion: snap1!.sessionVersion, contentHash: snap1!.contentHash },
          operations: [{
            op: "replace_node",
            blockId: "b_p_11111111",
            fingerprint: "fp1",
            expectedNodeType: "paragraph",
            beforeNode: { type: "paragraph", attrs: { blockId: "b_p_11111111" }, content: [{ type: "text", text: "P1" }] },
            afterNode: { type: "paragraph", attrs: { blockId: "b_p_11111111" }, content: [{ type: "text", text: "P1_B" }] },
          }],
        },
      });
      await applyOpenSessionDiff("bd-1");

      const after1 = edStore.getSnapshot().sessions[relPath]!;
      // 卡 2（block_ops 改 P2 -> P2_C）
      deStore.addDiff({
        diffId: "bd-2",
        blockId: "b_p_22222222",
        relPath,
        patchKind: "block_ops",
        draftMode: "headless_session",
        snapshotSource: "headless_editor_session",
        baseSessionVersion: after1.sessionVersion,
        baseContentHash: after1.contentHash,
        title: "改 P2",
        before: "P2",
        after: "P2_C",
        state: "pending",
        blockOpsPayload: {
          payloadVersion: 1,
          base: { sessionVersion: after1.sessionVersion, contentHash: after1.contentHash },
          operations: [{
            op: "replace_node",
            blockId: "b_p_22222222",
            fingerprint: "fp2",
            expectedNodeType: "paragraph",
            beforeNode: { type: "paragraph", attrs: { blockId: "b_p_22222222" }, content: [{ type: "text", text: "P2" }] },
            afterNode: { type: "paragraph", attrs: { blockId: "b_p_22222222" }, content: [{ type: "text", text: "P2_C" }] },
          }],
        },
      });
      await applyOpenSessionDiff("bd-2");

      const pmBoth = getDocxV2Session(relPath)?.pmDoc;
      expect(pmBoth?.content?.map((n) => n.content?.[0]?.text)).toEqual(["P1_B", "P2_C"]);

      // 拒绝卡 1 → P1 回滚，P2 保留 P2_C
      await rejectDiff("bd-1");
      const pmAfterReject1 = getDocxV2Session(relPath)?.pmDoc;
      expect(pmAfterReject1?.content?.map((n) => n.content?.[0]?.text)).toEqual(["P1", "P2_C"]);

      // 用户点击打开该文档 → 无缝升级为 UI Tab，绝不重新读盘覆盖（openPkgCalls 仍为 1）
      await openDocument(relPath);
      expect(openPkgCalls).toBe(1);
      expect(edStore.getSnapshot().openPath).toBe(relPath);
      expect(edStore.getSnapshot().sessions[relPath]?.isHeadless).toBe(false);
      expect(getDocxV2Session(relPath)?.pmDoc?.content?.map((n) => n.content?.[0]?.text)).toEqual(["P1", "P2_C"]);
    } finally {
      clearDocxV2Session(relPath);
    }
  });

  it("自检端到端：未打开 Markdown 无头多卡叠加保存后自动回收、打开升 WYSIWYG、collectAgentContextV2 识别无头 BDocx 且切工作区清空 v2SessionStore", async () => {
    const JSZip = (await import("jszip")).default;
    const {
      ensureHeadlessSession,
      openDocument,
      saveHeadlessSession,
    } = await vi.importActual<typeof import("./edService")>("./edService");
    const { collectAgentContextV2 } = await import("./agContextCollector");
    const { workspaceShell } = await import("../store/workspaceShell");
    const { clearAllDocxV2Sessions, getDocxV2Session } = await import("../docxEngine/index");

    edStore.reset();
    deStore.reset();
    clearAllDocxV2Sessions();
    workspaceShell._projectActive({
      workspaceId: "ws-verify",
      rootPath: "/tmp/ws-verify",
    });

    let lastSavedMdContent = "";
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
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body><w:p w14:paraId="AAAA1111"><w:r><w:t>Hello</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
    );
    const docxB64 = await zip.generateAsync({ type: "base64" });

    vi.mocked(invoke).mockImplementation((_cmd, args) => {
      const req = (args as { request: { command: string; params?: Record<string, unknown> } }).request;
      if (req.command === "ws.read_doc") {
        return Promise.resolve({ correlation_id: "c", result: { content: "# Title\n\nlineA\n\nlineB", baseline: 500 } });
      }
      if (req.command === "ws.save_doc") {
        lastSavedMdContent = String(req.params?.content ?? "");
        return Promise.resolve({ correlation_id: "c", result: { baseline: 501 } });
      }
      if (req.command === "doc.open_ooxml_package") {
        return Promise.resolve({
          correlation_id: "c",
          result: { format: "docx", docx_base64: docxB64, baseline: 600, page_setup: null },
        });
      }
      if (req.command === "de.accept_draft_diff") return Promise.resolve({ correlation_id: "c", result: { accepted: true } });
      return Promise.resolve({ correlation_id: "c", result: { ok: true } });
    });

    // Journey 1: 未打开 Markdown 无头加载 → 双卡叠加 → 双接受 → 后台保存写盘 a+b+c → 自动回收内存
    const mdPath = "notes/readme.md";
    const mdSnap1 = await ensureHeadlessSession(mdPath);
    expect(mdSnap1?.editFormat).toBe("markdown");
    expect(mdSnap1?.contentFormat).toBe("text");

    deStore.addDiff({
      diffId: "md-1",
      blockId: "b2",
      blockIndex: 2,
      relPath: mdPath,
      patchKind: "replace_block",
      draftMode: "headless_session",
      snapshotSource: "headless_editor_session",
      baseSessionVersion: mdSnap1!.sessionVersion,
      baseContentHash: mdSnap1!.contentHash,
      title: "改 lineA",
      before: "lineA",
      after: "lineA_B",
      state: "pending",
    });
    await applyOpenSessionDiff("md-1");
    const mdAfter1 = edStore.getSnapshot().sessions[mdPath]!;

    deStore.addDiff({
      diffId: "md-2",
      blockId: "b4",
      blockIndex: 4,
      relPath: mdPath,
      patchKind: "replace_block",
      draftMode: "headless_session",
      snapshotSource: "headless_editor_session",
      baseSessionVersion: mdAfter1.sessionVersion,
      baseContentHash: mdAfter1.contentHash,
      title: "改 lineB",
      before: "lineB",
      after: "lineB_C",
      state: "pending",
    });
    await applyOpenSessionDiff("md-2");
    await acceptDiff("md-1");
    await acceptDiff("md-2");
    deStore.applyBackendState("md-1", "Accepted", true);
    deStore.applyBackendState("md-2", "Accepted", true);

    const saved = await saveHeadlessSession(mdPath);
    expect(saved.ok).toBe(true);
    expect(lastSavedMdContent).toBe("# Title\n\nlineA_B\n\nlineB_C");
    // 保存干净且 0 pending → 自动回收无头会话，不占内存
    expect(edStore.getSnapshot().sessions[mdPath]).toBeUndefined();

    // Journey 2: 未打开 Markdown 改后点击打开 → 就地升 WYSIWYG HTML 且保留脏态
    const mdPath2 = "notes/upgrade.md";
    const md2Snap = await ensureHeadlessSession(mdPath2);
    deStore.addDiff({
      diffId: "md-up-1",
      blockId: "b2",
      blockIndex: 2,
      relPath: mdPath2,
      patchKind: "replace_block",
      draftMode: "headless_session",
      snapshotSource: "headless_editor_session",
      baseSessionVersion: md2Snap!.sessionVersion,
      baseContentHash: md2Snap!.contentHash,
      title: "改 lineA",
      before: "lineA",
      after: "lineA_NEW",
      state: "pending",
    });
    await applyOpenSessionDiff("md-up-1");
    await openDocument(mdPath2);
    const promotedMd = edStore.getSnapshot().sessions[mdPath2]!;
    expect(promotedMd.isHeadless).toBe(false);
    // Node 无 DOM 环境下 parseMarkdownForEditing 自动降级为源码视图（不丢脏态与修改），真实 WKWebView/jsdom 升为 html
    expect(["html", "text"]).toContain(promotedMd.contentFormat);
    expect(promotedMd.tabState).toBe("dirty");
    expect(promotedMd.content).toContain("lineA_NEW");

    // Journey 3: collectAgentContextV2 正确识别无头 BDocx（不报 AG_CONTEXT_RESOURCE_CLOSED）且自带 blockSnapshots
    const docxPath = "notes/ctx.draft.docx";
    await ensureHeadlessSession(docxPath);
    const ctx = collectAgentContextV2(
      "turn-1",
      "sess-1",
      { relPath: null, loadSeq: 0, editFormat: "text", contentFormat: "text" },
      1,
      [],
      [],
      undefined,
      [docxPath],
    );
    const res = ctx.facts.openResources.find((r) => r.relPath === docxPath);
    expect(res?.availability).toBe("ready");
    expect(res?.reasonCode).toBeNull();
    const ctxSnap = ctx.snapshots.find((s) => s.relPath === docxPath);
    expect(ctxSnap?.source).toBe("headless_editor_session");
    expect(ctxSnap?.blockSnapshots?.map((b) => b.blockId)).toEqual(["b_p_AAAA1111"]);

    // Journey 4: 切换工作区清理 v2SessionStore，防止跨项目串档
    expect(getDocxV2Session(docxPath)).not.toBeNull();
    clearAllDocxV2Sessions();
    expect(getDocxV2Session(docxPath)).toBeNull();
  }, 15000);

  // covers: BR-CORE-STATE-001, BR-DE-DATA-001, BR-ED-DATA-002
  it("ED-FORMAT-TEXT-MD-HTML-01：非激活 Markdown WYSIWYG 会话支持 replace_document Diff 投影", async () => {
    const jsdomModule = "jsdom";
    const { JSDOM } = (await import(/* @vite-ignore */ jsdomModule)) as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
    const dom = new JSDOM("<!doctype html><html><body></body></html>");
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
    Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
    try {
      edStore.reset();
      deStore.reset();
      // 1. 打开两个文档：notes/bg.md（非激活 WYSIWYG Markdown）与 notes/active.txt（激活）
      edStore.loadDoc("notes/bg.md", "<p>旧标题</p>", 10, null, "markdown", "html", {
        markdownSource: "旧标题",
      });
      edStore.loadDoc("notes/active.txt", "活动文档", 11, null, "text", "text");
      const bgSession = edStore.getSnapshot().sessions["notes/bg.md"]!;

      const diffId = "d-bg-md-replace";
      deStore.addDiff({
        diffId,
        blockId: "",
        title: "替换 Markdown",
        relPath: "notes/bg.md",
        before: "旧标题",
        after: "# 新标题\n\n**加粗段落**",
        state: "pending",
        patchKind: "replace_document",
        draftMode: "open_session",
        snapshotSource: "open_editor_session",
        baseSessionVersion: bgSession.sessionVersion,
        baseContentHash: bgSession.contentHash,
      });

      vi.mocked(invoke).mockResolvedValue({ correlation_id: "c", result: {} });
      await applyOpenSessionDiff(diffId);

      const updated = edStore.getSnapshot().sessions["notes/bg.md"]!;
      expect(updated.tabState).toBe("dirty");
      expect(updated.content).toContain("<h1>新标题</h1>");
      expect(updated.content).toContain("<strong>加粗段落</strong>");
      expect(deStore.getSnapshot().diffs.find((d) => d.diffId === diffId)?.draftApplied).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true });
      Object.defineProperty(globalThis, "document", { value: prevDocument, configurable: true });
    }
  });

  it("Wave 3 回归（G-1 / G-4 / G-5）：rejectAllDiffs 按 LIFO 倒序回滚防复活、活跃多卡乱序 Reject 拦截、无头 ude_batch 完整回滚含非内容域", async () => {
    const {
      clearDocxV2Session,
      peekDocxV2PatchOptions,
      getDocxV2Session,
      setDocxV2BaseSession,
    } = await import("../docxEngine/v2SessionStore");
    edStore.reset();
    deStore.reset();

    // 1. G-4: rejectAllDiffs 按 LIFO 倒序执行（卡2先拒→卡1后拒），避免卡2恢复 D1 覆盖卡1恢复的 D0
    const order: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: { diffId?: string } } })?.request;
      if (req?.command === "de.reject_diff") {
        const diffId = req.params?.diffId ?? "";
        order.push(diffId);
        deStore.applyBackendState(diffId, "Rejected", true);
        return { correlation_id: "c", result: { status: "rejected" } };
      }
      return { correlation_id: "c", result: {} };
    });
    edStore.loadDoc("notes/lifo.txt", "D2", 1, null, "text", "text");
    deStore.addDiff({
      diffId: "d-lifo-1",
      blockId: "",
      title: "卡1",
      relPath: "notes/lifo.txt",
      before: "D0",
      after: "D1",
      state: "pending",
      patchKind: "replace_document",
      draftApplied: true,
      draftBaseContent: "D0",
      draftAfterContent: "D1",
    });
    deStore.addDiff({
      diffId: "d-lifo-2",
      blockId: "",
      title: "卡2",
      relPath: "notes/lifo.txt",
      before: "D1",
      after: "D2",
      state: "pending",
      patchKind: "replace_document",
      draftApplied: true,
      draftBaseContent: "D1",
      draftAfterContent: "D2",
    });
    await rejectAllDiffs();
    expect(order).toEqual(["d-lifo-2", "d-lifo-1"]);

    // 2. G-5: 活跃文档双 ude_batch 卡乱序单独拒绝卡1时，返回 ED_DRAFT_ROLLBACK_OUT_OF_ORDER 冲突且不抹掉卡2
    edStore.reset();
    deStore.reset();
    edStore.loadDoc("docs/multi.draft.docx", "{\"type\":\"doc\",\"content\":[]}", 1, null, "html", "html");
    deStore.addDiff({
      diffId: "d-ude-1",
      blockId: "b1",
      title: "UDE卡1",
      relPath: "docs/multi.draft.docx",
      before: "A",
      after: "B",
      state: "pending",
      patchKind: "ude_batch",
      draftApplied: true,
      draftBaseContent: "BASE0",
      draftAfterContent: "AFTER1",
    });
    deStore.addDiff({
      diffId: "d-ude-2",
      blockId: "b2",
      title: "UDE卡2",
      relPath: "docs/multi.draft.docx",
      before: "C",
      after: "D",
      state: "pending",
      patchKind: "ude_batch",
      draftApplied: true,
      draftBaseContent: "AFTER1",
      draftAfterContent: "AFTER2",
    });
    await rejectDiff("d-ude-1");
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "d-ude-1")?.state).toBe("conflict");
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "d-ude-1")?.errorCode).toBe("ED_DRAFT_ROLLBACK_OUT_OF_ORDER");

    // 3. G-1: 无头/非激活 ude_batch 应用后拒绝，同步回滚 v2SessionStore.pmDoc 与页眉非内容域，并清理 udeInverseSnapshot
    edStore.reset();
    deStore.reset();
    const relPath = "docs/headless_ude.draft.docx";
    const basePm = {
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "p_hl_1" }, content: [{ type: "text", text: "无头原文" }] }],
    };
    const baseJson = JSON.stringify(basePm);
    setDocxV2BaseSession(relPath, new Uint8Array([1, 2, 3]), basePm, []);
    edStore.loadHeadlessDoc(relPath, baseJson, 1, "html", "html");
    edStore.loadDoc("notes/other.txt", "其他激活文档", 2, null, "text", "text");
    const hlSess = edStore.getSnapshot().sessions[relPath]!;
    deStore.addDiff({
      diffId: "d-hl-ude",
      blockId: "p_hl_1",
      title: "无头 UDE 复合修改",
      relPath,
      before: "无头原文",
      after: "无头新文",
      state: "pending",
      patchKind: "ude_batch",
      draftMode: "headless_session",
      snapshotSource: "headless_editor_session",
      baseSessionVersion: hlSess.sessionVersion,
      baseContentHash: hlSess.contentHash,
      udeBatchPayload: {
        operations: [
          {
            op: "span.replace",
            blockId: "p_hl_1",
            selector: { mode: "quote", exact: "无头原文" },
            replacement: "无头新文",
          },
          {
            op: "headerFooter.set",
            kind: "header",
            sectionIndex: 0,
            slot: "default",
            paragraphs: ["无头新增页眉"],
          },
        ],
        affectedBlockIds: ["p_hl_1"],
        affectedDomains: ["header:0:default"],
      },
    });
    await applyOpenSessionDiff("d-hl-ude");
    const appliedDiff = deStore.getSnapshot().diffs.find((d) => d.diffId === "d-hl-ude")!;
    expect(appliedDiff.draftApplied).toBe(true);
    expect(appliedDiff.udeInverseSnapshot).toBeDefined();
    expect(JSON.stringify(getDocxV2Session(relPath)?.pmDoc)).toContain("无头新文");
    expect(peekDocxV2PatchOptions(relPath)?.headerFooterOverrides?.["word/header1.xml"]).toBeDefined();

    await rejectDiff("d-hl-ude");
    expect(JSON.stringify(getDocxV2Session(relPath)?.pmDoc)).toContain("无头原文");
    expect(JSON.stringify(getDocxV2Session(relPath)?.pmDoc)).not.toContain("无头新文");
    expect(peekDocxV2PatchOptions(relPath)?.headerFooterOverrides?.["word/header1.xml"]).toBeUndefined();
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "d-hl-ude")?.udeInverseSnapshot).toBeUndefined();
    clearDocxV2Session(relPath);
  });

  it("AG-TBL-06: 已有未落盘无头草稿会话时 openNativeDocxDraft 就地升级为编辑标签，严禁调用 createDocxDraft 写盘引发 WS_EXISTS", async () => {
    edStore.reset();
    const { tabsStore } = await import("../store/tabsStore");
    tabsStore.reset();
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockImplementation(async () => ({ correlation_id: "c-ag06", result: { ok: true } }));
    const docService = await import("./docService");
    const createDraftSpy = vi.spyOn(docService, "createDocxDraft");
    createDraftSpy.mockClear();

    const nativePath = "cases/04_nested.docx";
    const draftPath = "cases/04_nested.draft.docx";
    const headlessPm = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "p_ag06" }, content: [{ type: "text", text: "无头行1" }] }],
    });
    // 模拟方案 B：Agent 无头编辑原生 .docx 后在内存建立 baseline=null 的未落盘无头草稿会话，且已产生脏内容
    edStore.loadHeadlessDoc(draftPath, headlessPm, null, "html", "html");
    edStore.setTabState(draftPath, "dirty");

    const { openNativeDocxDraft } = await import("./edDraft");
    const res = await openNativeDocxDraft(nativePath);

    expect(res.draftPath).toBe(draftPath);
    expect(res.alreadyExisted).toBe(false);
    // 核心断言：绝不提前调 createDocxDraft 把原件落盘成 *.draft.docx（否则保存时 baseline=null 撞 WS_EXISTS）
    expect(createDraftSpy).not.toHaveBeenCalled();
    const promoted = edStore.getSnapshot().sessions[draftPath]!;
    expect(promoted.isHeadless).toBe(false);
    expect(promoted.baseline).toBeNull();
    expect(promoted.tabState).toBe("dirty");
    expect(promoted.content).toContain("无头行1");
    expect(edStore.getSnapshot().openPath).toBe(draftPath);
    expect(tabsStore.getSnapshot().tabs.some((t) => t.kind === "doc" && t.path === draftPath)).toBe(true);

    createDraftSpy.mockRestore();
    edStore.reset();
    tabsStore.reset();
  });

  it("DiffCore P1: DiffPreviewCoordinator 跨宿主重叠检测与 LIFO 乱序回滚守卫", async () => {
    const {
      analyzeDiffOverlap,
      checkActiveWholeDocLifoGuard,
      computeDiffOverlapDescriptor,
    } = await import("../diffCore");

    const htmlCard: DiffView = {
      diffId: "html-1",
      blockId: "",
      relPath: "deck.html",
      hostKind: "html_canvas",
      anchor: { kind: "html_dom", primarySid: 7, fallbackSids: [3] },
      title: "修改标题",
      before: "旧",
      after: "新",
      state: "pending",
    };
    expect(computeDiffOverlapDescriptor(htmlCard)).toEqual({
      targetKeys: ["html:sid:7", "html:sid:3"],
      isFullDocument: false,
    });
    expect(analyzeDiffOverlap(htmlCard, ["html:sid:7"], false)).toEqual({
      relation: "partial",
      overlappingKeys: ["html:sid:7"],
      residualKeys: ["html:sid:3"],
    });
    expect(analyzeDiffOverlap(htmlCard, ["html:sid:7", "html:sid:3"], false)).toEqual({
      relation: "full_superseded",
      overlappingKeys: ["html:sid:7", "html:sid:3"],
      residualKeys: [],
    });
    expect(analyzeDiffOverlap(htmlCard, ["html:sid:99"], false)).toEqual({
      relation: "disjoint",
      overlappingKeys: [],
      residualKeys: ["html:sid:7", "html:sid:3"],
    });

    const card1: DiffView = {
      diffId: "ude-1",
      blockId: "b1",
      relPath: "doc.draft.docx",
      patchKind: "ude_batch",
      draftApplied: true,
      title: "卡1",
      before: "",
      after: "",
      state: "pending",
    };
    const card2: DiffView = {
      ...card1,
      diffId: "ude-2",
      blockId: "b2",
      title: "卡2",
    };
    expect(checkActiveWholeDocLifoGuard([card1, card2], card1, "doc.draft.docx")).toEqual({
      ok: false,
      errorCode: "ED_DRAFT_ROLLBACK_OUT_OF_ORDER",
    });
    expect(checkActiveWholeDocLifoGuard([card1, card2], card2, "doc.draft.docx")).toEqual({ ok: true });
  });

  it("DiffCore P1: RichDocDiffAdapter GreenReview 映射与已插入块收集（含非内容域不整篇标绿）", async () => {
    const {
      buildRichDocGreenReviewMap,
      collectDiffInsertedBlockIds,
    } = await import("../components/ed/richDocDiffAdapter");

    const udeInsert: DiffView = {
      diffId: "ude-ins",
      blockId: "b_new_1",
      relPath: "a.draft.docx",
      patchKind: "ude_batch",
      draftApplied: true,
      title: "插入段落",
      before: "",
      after: "新增",
      state: "pending",
      udeBatchPayload: {
        operations: [
          {
            op: "block.insert",
            position: "append",
            spec: { nodeType: "paragraph", blockId: "b_new_1", content: "新增" },
          },
        ],
        affectedBlockIds: ["b_new_1"],
        affectedDomains: ["body"],
      },
    };
    const udeHeaderOnly: DiffView = {
      diffId: "ude-hdr",
      blockId: "",
      relPath: "a.draft.docx",
      patchKind: "ude_batch",
      draftApplied: true,
      title: "仅改页眉",
      before: "",
      after: "",
      state: "pending",
      udeBatchPayload: {
        operations: [],
        affectedBlockIds: [],
        affectedDomains: ["header:0:default"],
      },
    };

    expect(collectDiffInsertedBlockIds(udeInsert)).toEqual(["b_new_1"]);
    const map = buildRichDocGreenReviewMap([udeInsert, udeHeaderOnly], "a.draft.docx", () => ["b_old_1", "b_new_1"]);
    expect(map.get("b_new_1")).toBe("pending");
    expect(map.has("b_old_1")).toBe(false);
  });

  it("DiffCore Awareness: 统一投影 ude_batch 与 html_canvas 的变更目标、新建块与短摘要，并建立反向目标索引", async () => {
    const {
      buildPendingDiffTargetIndex,
      projectAgentDiffAwareness,
    } = await import("../diffCore");
    deStore.reset();
    deStore.addDiff({
      diffId: "d-ude-aw",
      sessionId: "sess-aw",
      blockId: "b_p_NEW1",
      relPath: "sample.draft.docx",
      patchKind: "ude_batch",
      locationLabel: "UDE 复合修改（1 项操作）",
      draftApplied: true,
      title: "追加段落",
      before: "",
      after: "DiffCore 真机定位验证段落",
      state: "pending",
      udeBatchPayload: {
        operations: [
          {
            op: "block.insert",
            position: "append",
            spec: { nodeType: "paragraph", blockId: "b_p_NEW1", content: "DiffCore 真机定位验证段落" },
          },
        ],
        affectedBlockIds: ["b_p_NEW1"],
        affectedDomains: ["body"],
      },
    });
    deStore.addDiff({
      diffId: "d-html-aw",
      sessionId: "sess-aw",
      blockId: "",
      relPath: "deck.html",
      hostKind: "html_canvas",
      anchor: { kind: "html_dom", primarySid: 5, fallbackSids: [1], line: 12 },
      locationLabel: "HTML-UDE 原子修改（1 项操作）",
      draftApplied: true,
      title: "改标题",
      before: "<h1>旧标题</h1>",
      after: "<h1>新标题</h1>",
      state: "pending",
    });

    const docxItems = projectAgentDiffAwareness({ relPath: "sample.draft.docx", onlyPending: true });
    expect(docxItems).toHaveLength(1);
    expect(docxItems[0].createdBlockIds).toEqual(["b_p_NEW1"]);
    expect(docxItems[0].affectedTargets).toContain("b_p_NEW1");
    expect(docxItems[0].afterSummary).toBe("DiffCore 真机定位验证段落");

    const docxIdx = buildPendingDiffTargetIndex("sample.draft.docx");
    expect(docxIdx.get("b_p_NEW1")).toEqual(["d-ude-aw"]);

    const htmlItems = projectAgentDiffAwareness({ relPath: "deck.html", onlyPending: true });
    expect(htmlItems).toHaveLength(1);
    expect(htmlItems[0].affectedTargets).toEqual(["sid:5", "sid:1"]);
    expect(htmlItems[0].beforeSummary).toBe("旧标题");
    expect(htmlItems[0].afterSummary).toBe("新标题");

    const htmlIdx = buildPendingDiffTargetIndex("deck.html");
    expect(htmlIdx.get("sid:5")).toEqual(["d-html-aw"]);

    // F6 / 契约三 §2：空文档 ProseMirror JSON 归一化为空串，纯样式 Diff 保证 beforeSummary !== afterSummary
    deStore.addDiff({
      diffId: "d-create-empty-pm",
      blockId: "",
      relPath: "Q3.docx",
      patchKind: "replace_document",
      draftApplied: true,
      title: "新文档初始内容",
      before: JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", attrs: { blockId: "b_p_E5B3EAF1", docxIndex: "0", ooxmlOriginalXml: " " } }],
      }),
      after: "<h1>Q3 业务复盘</h1><p>摘要内容</p>",
      state: "pending",
    });
    deStore.addDiff({
      diffId: "d-style-only",
      blockId: "b_p_1",
      relPath: "Q3.docx",
      patchKind: "style_ops",
      draftApplied: true,
      title: "修改标题样式",
      before: "Q3 业务复盘",
      after: "Q3 业务复盘",
      styleOps: ["字体加粗", "字号 18pt"],
      state: "pending",
    });
    const q3Items = projectAgentDiffAwareness({ relPath: "Q3.docx", onlyPending: true });
    const createItem = q3Items.find((i) => i.diffId === "d-create-empty-pm")!;
    expect(createItem.beforeSummary).toBe("");
    expect(createItem.afterSummary).toBe("Q3 业务复盘 摘要内容");
    const styleItem = q3Items.find((i) => i.diffId === "d-style-only")!;
    expect(styleItem.beforeSummary).toBe("Q3 业务复盘");
    expect(styleItem.afterSummary).toContain("样式变更");
    expect(styleItem.afterSummary).not.toBe(styleItem.beforeSummary);

    deStore.reset();
  });

  // covers: BR-DE-STATE-001
  it("DIFF-P0-04：rejectDiff 活跃回滚失败时不提交后端 de.reject_diff，杜绝僵尸改稿", async () => {
    const { applyEditOps } = await import("./edLocate");
    const invokeSpy = vi.mocked(invoke);
    edStore.reset();
    deStore.reset();
    edStore.loadDoc("a.md", "新内容", 1, "h1", "markdown", "text");
    deStore.addDiff({
      diffId: "d-rb-fail",
      blockId: "b1",
      relPath: "a.md",
      patchKind: "replace_block",
      title: "修改段落",
      before: "旧内容",
      after: "新内容",
      state: "pending",
      draftApplied: true,
      draftBaseContent: "旧内容",
    });
    vi.mocked(applyEditOps).mockReturnValueOnce({ ok: false, reason: "anchor_lost" });
    invokeSpy.mockReset();

    await rejectDiff("d-rb-fail");

    expect(invokeSpy).not.toHaveBeenCalled();
    const card = deStore.getSnapshot().diffs.find((d) => d.diffId === "d-rb-fail")!;
    expect(card.state).toBe("error");
    expect(card.errorCode).toBe("ED_DRAFT_ROLLBACK_ANCHOR_LOST");
  });

  // covers: BR-DE-STATE-001
  it("DIFF-P0-07：切离标签页后接受已应用草稿自动补传 open_session 基线参数", async () => {
    const invokeSpy = vi.mocked(invoke);
    edStore.reset();
    deStore.reset();
    edStore.loadDoc("doc1.md", "改后内容", 2, null, "markdown", "text");
    const doc1Session = edStore.getSnapshot().sessions["doc1.md"]!;
    edStore.loadDoc("doc2.md", "其他文档", 1, null, "markdown", "text");
    deStore.addDiff({
      diffId: "d-switched-tab",
      blockId: "b1",
      relPath: "doc1.md",
      patchKind: "replace_block",
      draftMode: "current_editor",
      baseSessionVersion: 1,
      baseContentHash: "h-base-doc1",
      title: "修改 doc1",
      before: "旧",
      after: "新",
      state: "pending",
      draftApplied: true,
      proposalBatch: { id: "batch-sw", groupIndex: 1, groupCount: 1 },
    });
    invokeSpy.mockReset();
    invokeSpy.mockResolvedValueOnce({ result: { accepted: true } });

    await acceptDiff("d-switched-tab");

    expect(invokeSpy).toHaveBeenCalledWith(
      "dispatch",
      expect.objectContaining({
        request: expect.objectContaining({
          command: "de.accept_draft_diff",
          params: expect.objectContaining({
            diffId: "d-switched-tab",
            applyContext: "open_session",
            baseSessionVersion: 1,
            baseContentHash: "h-base-doc1",
            logicalSessionVersion: doc1Session.sessionVersion,
            logicalContentHash: doc1Session.contentHash,
          }),
        }),
      }),
    );
  });

  // covers: BR-DE-DATA-001, BR-DE-DATA-002, BR-DE-STATE-001
  it("F4（DIFF-P1-13 & DIFF-P1-14）：连续重叠暂存标记 superseded_by_diff 因果链且纯样式 ude_batch 产出可读摘要", async () => {
    const invokeSpy = vi.mocked(invoke);
    const {
      projectAgentDiffAwareness,
      projectSupersededDiffLinks,
      summarizeUdeBatch,
    } = await import("../diffCore");

    deStore.reset();
    // 1) 建档初始内容（replace_document）
    deStore.addDiff({
      diffId: "diff_create",
      blockId: "",
      relPath: "Q3.draft.docx",
      patchKind: "replace_document",
      draftApplied: true,
      title: "新建文档初始内容",
      before: "",
      after: "初始正文",
      state: "pending",
      sessionId: "s-f4",
      turnId: "t-f4",
    });
    // 2) docx_edit #1 命中 b_p_1
    deStore.addDiff({
      diffId: "diff_edit_1",
      blockId: "b_p_1",
      relPath: "Q3.draft.docx",
      patchKind: "ude_batch",
      draftApplied: true,
      title: "正文撰写",
      before: "初始正文",
      after: "Q3 复盘核心数据",
      state: "pending",
      sessionId: "s-f4",
      turnId: "t-f4",
      udeBatchPayload: {
        operations: [{ op: "block.replace", blockId: "b_p_1", text: "Q3 复盘核心数据" } as never],
        affectedBlockIds: ["b_p_1"],
        affectedDomains: ["body"],
      },
    });
    invokeSpy.mockReset();
    invokeSpy.mockResolvedValue({ result: { diff_id: "diff_create", status: "expired", reason: "superseded_by_diff:diff_edit_1" } });
    await expireOverlappingPendingDiffs("Q3.draft.docx", ["diff_edit_1"], ["b_p_1"], false);

    // 3) docx_edit #2（纯样式 + 页眉页脚修改，命中同一 b_p_1）
    const styleUdePayload = {
      operations: [
        { op: "block.format", blockId: "b_p_1", patch: { alignment: "center", lineHeight: 1.5, spaceAfter: 12 } } as never,
        { op: "span.format", blockId: "b_p_1", marks: { fontFamily: "微软雅黑", fontSize: 14, bold: true, color: "#0F4761" } } as never,
        { op: "headerFooter.set", kind: "header", sectionIndex: 0, slot: "default", paragraphs: ["Q3 业务复盘汇报"], borderRule: "bottom" } as never,
        { op: "section.update", sectionIndex: 0, patch: { orientation: "portrait", paperSize: "A4" } } as never,
      ],
      affectedBlockIds: ["b_p_1"],
      affectedDomains: ["body", "headersFooters", "sections"],
    };
    deStore.addDiff({
      diffId: "diff_edit_2",
      blockId: "b_p_1",
      relPath: "Q3.draft.docx",
      patchKind: "ude_batch",
      draftApplied: true,
      title: "样式与页眉页脚修改",
      before: "Q3 复盘核心数据",
      after: "Q3 复盘核心数据",
      state: "pending",
      sessionId: "s-f4",
      turnId: "t-f4",
      udeBatchPayload: styleUdePayload,
    });
    await expireOverlappingPendingDiffs("Q3.draft.docx", ["diff_edit_2"], ["b_p_1"], false);

    // 4) docx_edit #3（命中不重叠块 b_p_2）
    deStore.addDiff({
      diffId: "diff_edit_3",
      blockId: "b_p_2",
      relPath: "Q3.draft.docx",
      patchKind: "ude_batch",
      draftApplied: true,
      title: "补充结论段",
      before: "",
      after: "下季度行动项",
      state: "pending",
      sessionId: "s-f4",
      turnId: "t-f4",
      udeBatchPayload: {
        operations: [{ op: "block.insert", spec: { blockId: "b_p_2" } } as never],
        affectedBlockIds: ["b_p_2"],
        affectedDomains: ["body"],
      },
    });
    await expireOverlappingPendingDiffs("Q3.draft.docx", ["diff_edit_3"], ["b_p_2"], false);

    // 账实相符：4 张卡 = 2 张待裁决 + 2 张已合并覆盖（带明确 supersededByDiffId）
    const pending = projectAgentDiffAwareness({ relPath: "Q3.draft.docx", onlyPending: true });
    const superseded = projectSupersededDiffLinks("Q3.draft.docx");
    expect(pending.map((p) => p.diffId)).toEqual(["diff_edit_2", "diff_edit_3"]);
    expect(superseded).toEqual([
      expect.objectContaining({ diffId: "diff_create", supersededByDiffId: "diff_edit_1" }),
      expect.objectContaining({ diffId: "diff_edit_1", supersededByDiffId: "diff_edit_2" }),
    ]);

    const edit1Card = deStore.getSnapshot().diffs.find((d) => d.diffId === "diff_edit_1")!;
    expect(edit1Card.state).toBe("expired");
    expect(edit1Card.expiredReason).toBe("superseded_by_diff");
    expect(edit1Card.supersededByDiffId).toBe("diff_edit_2");
    expect(invokeSpy).toHaveBeenCalledWith(
      "dispatch",
      expect.objectContaining({
        request: expect.objectContaining({
          command: "de.expire_diff",
          params: expect.objectContaining({
            diffId: "diff_edit_1",
            reason: "superseded_by_diff",
            supersededByDiffId: "diff_edit_2",
          }),
        }),
      }),
    );

    // 纯样式 ude_batch 摘要可辨识且 beforeSummary !== afterSummary
    const udeSum = summarizeUdeBatch(styleUdePayload);
    expect(udeSum.isPureStyleOrDomain).toBe(true);
    expect(udeSum.compactHeadline).toContain("样式与版式修改（4 项）");
    expect(udeSum.compactTags).toContain("居中对齐");
    expect(udeSum.compactTags).toContain("页眉(默认)");

    const edit2Awareness = pending.find((p) => p.diffId === "diff_edit_2")!;
    expect(edit2Awareness.beforeSummary).toBe("Q3 复盘核心数据");
    expect(edit2Awareness.afterSummary).not.toBe(edit2Awareness.beforeSummary);
    expect(edit2Awareness.afterSummary).toContain("样式与版式修改");

    deStore.reset();
  });

  // covers: BR-DE-STATE-001, BR-SYS-STATE-008
  it("W1.2（DIFF-P1-03）：LIFO 乱序回滚守卫覆盖 replace_document，禁止乱序回滚抹掉后序草稿", async () => {
    const { checkActiveWholeDocLifoGuard } = await import("../diffCore");
    const first: DiffView = {
      diffId: "rd-1",
      blockId: "",
      relPath: "page.html",
      patchKind: "replace_document",
      title: "首轮 HTML 修改",
      before: "<p>v0</p>",
      after: "<p>v1</p>",
      state: "pending",
      draftApplied: true,
    };
    const second: DiffView = {
      diffId: "rd-2",
      blockId: "",
      relPath: "page.html",
      patchKind: "replace_document",
      title: "次轮 HTML 修改",
      before: "<p>v1</p>",
      after: "<p>v2</p>",
      state: "pending",
      draftApplied: true,
    };
    expect(checkActiveWholeDocLifoGuard([first, second], first, "page.html")).toEqual({
      ok: false,
      errorCode: "ED_DRAFT_ROLLBACK_OUT_OF_ORDER",
    });
    expect(checkActiveWholeDocLifoGuard([first, second], second, "page.html")).toEqual({
      ok: true,
    });
  });

  // covers: BR-DE-DATA-001, BR-DE-DATA-003
  it("W2.3（DIFF-P1-01 / DIFF-P2-06）：plain_text replace_block 自动派生 text_line 锚点与行级重叠键", async () => {
    const {
      computeDiffOverlapDescriptor,
      deriveDiffAnchor,
      resolveDiffHostKindForDiff,
    } = await import("../diffCore");
    const txtDiff: DiffView = {
      diffId: "txt-line-1",
      blockId: "",
      blockIndex: 4,
      relPath: "notes/script.py",
      patchKind: "replace_block",
      title: "修改第 5 行",
      before: "old_line()",
      after: "new_line_a()\nnew_line_b()",
      state: "pending",
    };
    const anchor = deriveDiffAnchor(txtDiff);
    expect(anchor).toEqual({ kind: "text_line", startLine: 5, endLine: 6 });
    expect(resolveDiffHostKindForDiff({ ...txtDiff, anchor })).toBe("plain_text");
    expect(computeDiffOverlapDescriptor(txtDiff)).toEqual({
      targetKeys: ["plain:L5", "plain:L6"],
      isFullDocument: false,
    });
  });

  // covers: BR-CORE-STATE-002
  it("W3（DIFF-P2-03）：后台 ApplyError 重试带 retry=true 调 de.accept_diff，WS_SAVE_CONFLICT 落为 conflict", async () => {
    edStore.reset();
    deStore.reset();
    const calls: Array<{ command?: string; params?: Record<string, unknown> }> = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: Record<string, unknown> } })?.request;
      if (req) calls.push(req);
      if (req?.command === "de.accept_diff" && req.params?.diffId === "bg-retry-ok") {
        return { correlation_id: "c", result: { entry_id: "e1", version_seq: 9 } };
      }
      if (req?.command === "de.accept_diff" && req.params?.diffId === "bg-conflict") {
        return {
          correlation_id: "c",
          error: { code: "WS_SAVE_CONFLICT", message: "disk changed", retryable: false, user_recoverable: false },
        };
      }
      return { correlation_id: "c", result: {} };
    });

    deStore.addDiff({
      diffId: "bg-retry-ok",
      blockId: "",
      relPath: "notes/bg.txt",
      title: "后台落盘重试",
      before: "old",
      after: "new",
      draftMode: "background",
      draftApplied: false,
      state: "error",
      errorCode: "WS_DB_ERROR",
    });
    await acceptDiff("bg-retry-ok");
    expect(calls.some((c) => c.command === "de.accept_diff" && c.params?.diffId === "bg-retry-ok" && c.params?.retry === true)).toBe(true);
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "bg-retry-ok")?.timelineSeq).toBe(9);

    deStore.addDiff({
      diffId: "bg-conflict",
      blockId: "",
      relPath: "notes/bg2.txt",
      title: "后台落盘冲突",
      before: "old",
      after: "new",
      draftMode: "background",
      draftApplied: false,
      state: "pending",
    });
    await acceptDiff("bg-conflict");
    const conflictCard = deStore.getSnapshot().diffs.find((d) => d.diffId === "bg-conflict");
    expect(conflictCard?.state).toBe("conflict");
    expect(conflictCard?.errorCode).toBe("WS_SAVE_CONFLICT");
  });

  // covers: BR-DE-STATE-001
  it("W3：非激活纯文本 replace_block 拒绝前校验目标行匹配，行已漂移时报 conflict 且不误覆盖", async () => {
    edStore.reset();
    deStore.reset();
    const rejectCalls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: { diffId?: string } } })?.request;
      if (req?.command === "de.reject_diff" && req.params?.diffId) {
        rejectCalls.push(req.params.diffId);
        deStore.applyBackendState(req.params.diffId, "Rejected", true);
        return { correlation_id: "c", result: { status: "rejected" } };
      }
      return { correlation_id: "c", result: {} };
    });

    edStore.loadDoc("notes/inactive.txt", "line0\nDRIFTED_LINE\nline2", 1, null, "text", "text");
    edStore.loadDoc("notes/active.txt", "active", 1, null, "text", "text");

    deStore.addDiff({
      diffId: "d-inactive-drift",
      blockId: "",
      blockIndex: 1,
      relPath: "notes/inactive.txt",
      patchKind: "replace_block",
      title: "改第 2 行",
      before: "orig_line1",
      after: "ai_line1",
      state: "pending",
      draftApplied: true,
    });

    await rejectDiff("d-inactive-drift");
    expect(rejectCalls).toEqual([]);
    expect(edStore.getSnapshot().sessions["notes/inactive.txt"]?.content).toBe("line0\nDRIFTED_LINE\nline2");
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "d-inactive-drift")?.state).toBe("conflict");
  });

  // covers: BR-DE-DATA-004, BR-DE-STATE-001, BR-DE-STATE-002
  it("D2/D3/D4：BXlsx 与 BPptx 单源投影进 deStore 并经统一 accept/reject 路由，de.check_expiry 事件驱动过期生效", async () => {
    const {
      checkPendingDiffExpiry,
      syncPptxReviewCardsToDeStore,
      syncXlsxProposalsToDeStore,
    } = await import("./deService");
    deStore.reset();
    edStore.reset();
    const calls: Array<{ command?: string; params?: Record<string, unknown> }> = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: Record<string, unknown> } })?.request;
      if (req) calls.push(req);
      if (req?.command === "de.xlsx_accept_proposal") {
        return { correlation_id: "c", result: { proposal: { planId: req.params?.planId, state: "accepted" }, idempotentHit: false } };
      }
      if (req?.command === "doc.pptx_agent_resolve_card") {
        return { correlation_id: "c", result: { diffId: req.params?.diffId, state: "rejected", mode: "active_session" } };
      }
      if (req?.command === "de.check_expiry") {
        return {
          correlation_id: "c",
          result: {
            checked: 1,
            expiredDiffIds: ["bg-ext-1"],
            reasons: { "bg-ext-1": "external_file_changed" },
          },
        };
      }
      return { correlation_id: "c", result: {} };
    });

    // D2: BXlsx 投影 + Rust {kind,value} 枚举与 beforeDisplay/afterDisplay 契约校验 + 统一 acceptDiff 路由
    syncXlsxProposalsToDeStore("budget.draft.xlsx", [
      {
        planId: "xplan-1",
        workspaceId: "ws1",
        relPath: "budget.draft.xlsx",
        sessionId: "s1",
        generation: 1,
        baseRevision: 1,
        summary: "更新 D7 金额公式",
        sheetId: "1",
        sheetName: "销售",
        targetRangeA1: "D7",
        affectedCount: 2,
        patches: [],
        samples: [
          {
            sheetId: "1",
            row: 0,
            col: 0,
            address: "A1",
            beforeValue: { kind: "empty" },
            afterValue: { kind: "text", value: "华东" },
          } as unknown as never,
          {
            sheetId: "1",
            row: 6,
            col: 3,
            address: "D7",
            beforeDisplay: "0",
            afterDisplay: "=B7*C7",
          } as unknown as never,
        ],
        state: "pending",
        stage: "pending_proposal",
      },
    ]);
    const sheetCard = deStore.getSnapshot().diffs.find((d) => d.diffId === "xplan-1");
    expect(sheetCard?.hostKind).toBe("sheet");
    expect(sheetCard?.locationLabel).toBe("销售!D7");
    expect(sheetCard?.before).toBe("A1: （空）；D7: 0");
    expect(sheetCard?.after).toBe("A1: 华东；D7: =B7*C7");
    await acceptDiff("xplan-1");
    expect(calls.some((c) => c.command === "de.xlsx_accept_proposal" && c.params?.planId === "xplan-1")).toBe(true);
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "xplan-1")?.state).toBe("accepted");

    // D3: BPptx 投影 + 统一 rejectDiff 路由
    syncPptxReviewCardsToDeStore("deck.draft.pptx", [
      {
        diffId: "pptx-card-1",
        turnId: "turn-1",
        status: "pending",
        summary: { batchCount: 1, opCount: 2, affectedSlideParts: ["ppt/slides/slide2.xml"], affectedObjectKeys: ["sp-2"] },
      },
    ]);
    const pptxCard = deStore.getSnapshot().diffs.find((d) => d.diffId === "pptx-card-1");
    expect(pptxCard?.hostKind).toBe("pptx");
    expect(pptxCard?.locationLabel).toBe("第 2 页");
    await rejectDiff("pptx-card-1");
    expect(calls.some((c) => c.command === "doc.pptx_agent_resolve_card" && c.params?.diffId === "pptx-card-1" && c.params?.decision === "reject")).toBe(true);
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "pptx-card-1")?.state).toBe("rejected");

    // D4: 事件驱动 de.check_expiry
    deStore.addDiff({
      diffId: "bg-ext-1",
      blockId: "",
      relPath: "notes/bg.txt",
      title: "后台待审",
      before: "a",
      after: "b",
      state: "pending",
    });
    const expRes = await checkPendingDiffExpiry("notes/bg.txt");
    expect(expRes.expiredDiffIds).toEqual(["bg-ext-1"]);
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "bg-ext-1")?.state).toBe("expired");
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "bg-ext-1")?.expiredReason).toBe("external_file_changed");
  });

  // covers: BR-DE-DATA-001
  // covers: BR-DE-DATA-003
  // covers: BR-DE-STATE-001
  it("Wave 2（F1 / F6）：7-op 与 1-op 单块重叠保留 6 处非重叠残余，全部接受/LIFO 全部拒绝完整闭环且累计覆盖后透传 turnId", async () => {
    const { acceptAllDiffs } = await import("./deService");
    const edLocate = await import("./edLocate");
    const relPath = "report.draft.docx";
    const sevenTargets = [
      "b_cover",
      "b_callout",
      "b_x_B96B5899",
      "b_del1",
      "b_del2",
      "b_del3",
      "b_del4",
    ];
    const residualSix = ["b_cover", "b_callout", "b_del1", "b_del2", "b_del3", "b_del4"];

    const seedSevenAndOne = () => {
      deStore.reset();
      edStore.reset();
      edStore.loadDoc(relPath, "D2", 1, null, "html", "html");
      deStore.addDiff({
        diffId: "diff_2603684c",
        blockId: "b_cover",
        relPath,
        patchKind: "ude_batch",
        title: "7 项复合文档编辑",
        before: "D0",
        after: "D1",
        state: "pending",
        draftApplied: true,
        draftBaseContent: "D0",
        draftAfterContent: "D1",
        sessionId: "sess-52752",
        turnId: "turn-52752",
        udeBatchPayload: {
          operations: sevenTargets.map((id) => ({ op: "block.update", blockId: id } as never)),
          affectedBlockIds: sevenTargets,
          affectedDomains: ["body"],
        },
      });
      deStore.addDiff({
        diffId: "diff_4ee28501",
        blockId: "b_x_B96B5899",
        relPath,
        patchKind: "ude_batch",
        title: "表格样式修改",
        before: "D1",
        after: "D2",
        state: "pending",
        draftApplied: true,
        draftBaseContent: "D1",
        draftAfterContent: "D2",
        sessionId: "sess-52752",
        turnId: "turn-52752",
        udeBatchPayload: {
          operations: [{ op: "table.style", blockId: "b_x_B96B5899" } as never],
          affectedBlockIds: ["b_x_B96B5899"],
          affectedDomains: ["body"],
        },
      });
    };

    // 1) 单块局部重叠：不得将 7-op 卡整张标为 superseded；其余 6 处非重叠修改必须保持 pending
    seedSevenAndOne();
    const expireCalls: Array<Record<string, unknown>> = [];
    const acceptCalls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: Record<string, unknown> } })?.request;
      if (req?.command === "de.expire_diff") {
        expireCalls.push(req.params ?? {});
        return { correlation_id: "c", result: { status: "expired" } };
      }
      if (req?.command === "de.accept_draft_diff") {
        const id = String(req.params?.diffId ?? "");
        acceptCalls.push(id);
        deStore.applyBackendState(id, "Accepted", true);
        return { correlation_id: "c", result: { accepted: true } };
      }
      return { correlation_id: "c", result: {} };
    });

    await expireOverlappingPendingDiffs(relPath, ["diff_4ee28501"], ["b_x_B96B5899"], false);
    expect(expireCalls).toHaveLength(0);
    const retained = deStore.getSnapshot().diffs.find((d) => d.diffId === "diff_2603684c");
    expect(retained?.state).toBe("pending");
    expect(retained?.supersededTargetKeys).toEqual(["b_x_B96B5899"]);
    expect(retained?.residualTargetKeys).toEqual(residualSix);
    expect(retained?.partialOverlapByDiffIds).toEqual(["diff_4ee28501"]);

    // 2) 全部接受（倒序）：覆盖 7-op 与 1-op 两张活跃卡
    await acceptAllDiffs();
    expect(acceptCalls).toEqual(["diff_4ee28501", "diff_2603684c"]);
    expect(deStore.getSnapshot().diffs.every((d) => d.state === "accepted")).toBe(true);

    // 3) 全部拒绝（LIFO）：先拒 diff_4ee28501 (D2->D1)，再拒 diff_2603684c (D1->D0)，完整回滚全部 7+1 处修改
    seedSevenAndOne();
    await expireOverlappingPendingDiffs(relPath, ["diff_4ee28501"], ["b_x_B96B5899"], false);
    const restoredContents: string[] = [];
    vi.mocked(edLocate.applyEditOps).mockImplementation((ops) => {
      const first = ops[0] as { op?: string; content?: string } | undefined;
      if (first?.op === "replace_document" && typeof first.content === "string") {
        restoredContents.push(first.content);
        edStore.updateContent(relPath, first.content);
      }
      return { ok: true, applied: 1 };
    });
    const rejectOrder: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: Record<string, unknown> } })?.request;
      if (req?.command === "de.reject_diff") {
        const id = String(req.params?.diffId ?? "");
        rejectOrder.push(id);
        deStore.applyBackendState(id, "Rejected", true);
        return { correlation_id: "c", result: { status: "rejected" } };
      }
      return { correlation_id: "c", result: {} };
    });
    await rejectAllDiffs();
    expect(rejectOrder).toEqual(["diff_4ee28501", "diff_2603684c"]);
    expect(restoredContents).toEqual(["D1", "D0"]);
    expect(deStore.getSnapshot().diffs.every((d) => d.state === "rejected")).toBe(true);

    // 4) 累计完全覆盖 + F6 turnId/sessionId 透传：当后续卡覆盖剩余全部 6 个目标后，才转 superseded 且带 turnId
    seedSevenAndOne();
    expireCalls.length = 0;
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const req = (args as { request?: { command?: string; params?: Record<string, unknown> } })?.request;
      if (req?.command === "de.expire_diff") {
        expireCalls.push(req.params ?? {});
        return { correlation_id: "c", result: { status: "expired" } };
      }
      return { correlation_id: "c", result: {} };
    });
    await expireOverlappingPendingDiffs(relPath, ["diff_4ee28501"], ["b_x_B96B5899"], false);
    expect(expireCalls).toHaveLength(0);
    deStore.addDiff({
      diffId: "diff_cover_rest",
      blockId: "b_cover",
      relPath,
      patchKind: "ude_batch",
      title: "覆盖其余 6 块",
      before: "D2",
      after: "D3",
      state: "pending",
      draftApplied: true,
      sessionId: "sess-52752",
      turnId: "turn-52752",
      udeBatchPayload: {
        operations: residualSix.map((id) => ({ op: "block.update", blockId: id } as never)),
        affectedBlockIds: residualSix,
        affectedDomains: ["body"],
      },
    });
    await expireOverlappingPendingDiffs(relPath, ["diff_cover_rest"], residualSix, false);
    expect(expireCalls).toHaveLength(1);
    expect(expireCalls[0]).toEqual(
      expect.objectContaining({
        diffId: "diff_2603684c",
        supersededByDiffId: "diff_cover_rest",
        turnId: "turn-52752",
        sessionId: "sess-52752",
      }),
    );
    expect(deStore.getSnapshot().diffs.find((d) => d.diffId === "diff_2603684c")?.state).toBe("expired");
  });
});
}
