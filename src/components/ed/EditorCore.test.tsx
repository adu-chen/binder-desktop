/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import type { Editor as TiptapEditor } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import {
  applyPendingImageDiffToEditor,
  clipboardImageDataSourcesFromHtml,
  clipboardImageFiles,
  copyEditorSelection,
  imageDropAnchorAtClientPoint,
  imageDropTransferKind,
  imagePasteAnchorAtSelection,
  isEditorContentReady,
  isManagedImageClipboardHtml,
  pasteFormulaClipboard,
  selectionContainsImage,
} from "./Editor";
import {
  applyAssistAdoption,
  type AssistAdoptionDeps,
  type AssistAdoptionTarget,
} from "./assistAdoption";
import {
  DOC_REF_MIME,
  SELECTION_REF_MIME,
  clearActiveEditorBinding,
  getActiveEditorBinding,
  registerEditor,
} from "../../services/edLocate";
import { buildEditorExtensions } from "./extensions";
import { resetEditorHistory } from "./Editor";
import { MATH_CLIPBOARD_MIME } from "./extensions/MathNode";
import { projectDocumentImages } from "../../services/edImageOps";
import { deStore, type DiffView } from "../../store/deStore";
import { edStore } from "../../store/edStore";

// covers: BR-ED-DATA-003, BR-ED-DATA-004
it("公式富文本粘贴保留显示模式，选区引用同时可用", () => {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildEditorExtensions(),
    content: '<p data-block-id="source" data-docx-index="7" data-layout-section="source-section"><span data-type="math" data-latex="x^2" data-display="block"></span></p><p>目标</p>',
  });
  registerEditor(editor);
  try {
    // 首次 dispatch 触发 BlockId 补齐（appendTransaction）会改写段落 attrs 并映射选区，
    // 把 NodeSelection 打回落点；先跑一次空事务让结构修复结算，再选中公式节点。
    editor.view.dispatch(editor.state.tr);
    editor.commands.setNodeSelection(1);
    const formats = new Map<string, string>();
    const event = { clipboardData: { setData: formats.set.bind(formats) }, preventDefault: vi.fn() };
    expect(copyEditorSelection(editor.view, event as unknown as ClipboardEvent)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(JSON.parse(formats.get(SELECTION_REF_MIME)!).blockId).toBe("source");
    expect(formats.get("text/plain")).toBe("\\[ x^2 \\]");

    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.view.pasteHTML(formats.get("text/html")!, {} as ClipboardEvent);
    expect(editor.state.doc.lastChild?.lastChild?.attrs).toMatchObject({ latex: "x^2", display: "block" });
    expect(editor.state.doc.lastChild?.textContent).toBe("目标");

    editor.commands.setNodeSelection(0);
    expect(copyEditorSelection(editor.view, event as unknown as ClipboardEvent)).toBe(true);
    expect(formats.get("text/html")).toContain('<p data-pm-slice');
    expect(formats.get("text/html")).toContain('data-type="math"');
    expect(formats.get("text/html")).not.toMatch(/data-(block-id|docx-index|layout-section)/);
  } finally {
    registerEditor(null);
    editor.destroy();
  }
});

it("复制含软换行（hardBreak）正文时不向剪贴板泄露 U+FFFC（[OBJ]）占位符且保留富文本结构", () => {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildEditorExtensions(),
    content: '<p data-block-id="b1">第一行内容<br>第二行内容</p><p>目标段落</p>',
  });
  registerEditor(editor);
  try {
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.firstChild!.nodeSize - 1 });
    const formats = new Map<string, string>();
    const event = { clipboardData: { setData: formats.set.bind(formats) }, preventDefault: vi.fn() };
    expect(copyEditorSelection(editor.view, event as unknown as ClipboardEvent)).toBe(true);
    const plain = formats.get("text/plain") ?? "";
    const html = formats.get("text/html") ?? "";
    expect(plain).toBe("第一行内容\n第二行内容");
    expect(plain).not.toContain("\uFFFC");
    expect(html).not.toContain("\uFFFC");
    expect(html).toContain("<br");
    expect(JSON.parse(formats.get(SELECTION_REF_MIME)!).text).toBe("第一行内容\n第二行内容");
  } finally {
    registerEditor(null);
    editor.destroy();
  }
});

// covers: BR-ED-DATA-003
it("正文粘贴 MathLive 剪贴板片段为可编辑行内公式", () => {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildEditorExtensions(),
    content: "<p>目标</p>",
  });
  try {
    const latex = "\\frac{1}{2}";
    editor.commands.setTextSelection(3);
    const getData = (type: string) => type === MATH_CLIPBOARD_MIME ? latex : "";
    expect(pasteFormulaClipboard(editor.view, { getData })).toBe(true);
    expect(editor.state.doc.firstChild?.lastChild?.attrs).toMatchObject({ latex, display: "inline" });
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.firstChild?.childCount).toBe(1);
    expect(pasteFormulaClipboard(editor.view, {
      getData: (type) => type === "text/plain" ? "\\[ x^2 \\]" : "",
    })).toBe(true);
    expect(editor.state.doc.firstChild?.lastChild?.attrs).toMatchObject({ latex: "x^2", display: "block" });
    expect(pasteFormulaClipboard(editor.view, {
      getData: (type) => type === "text/plain" ? "价格 $15" : "",
    })).toBe(false);
  } finally {
    editor.destroy();
  }
});

// covers: BR-ED-DATA-003
it("切文档重置撤销栈且装载不入历史，Cmd+Z 不会撤销出上一文档内容", () => {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildEditorExtensions(),
    content: "<p>文档一内容</p>",
  });
  try {
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, "已编辑");
    expect(editor.getText()).toContain("文档一内容已编辑");

    resetEditorHistory(editor);
    editor.chain().setMeta("allowProtectedMutation", true).setMeta("addToHistory", false)
      .setContent("<p>文档二内容</p>", { emitUpdate: false }).run();

    expect(editor.commands.undo()).toBe(false);
    expect(editor.getText()).toBe("文档二内容");
  } finally {
    editor.destroy();
  }
});

// Migrated intact from src/components/ed/Editor.imageDrop.test.tsx
{
// covers: BR-ED-DATA-001, BR-ED-DATA-003
describe("Editor · BDocx local image drop anchor", () => {
  it("按命中顶层 Block 的视觉中线生成 before/after 稳定锚", () => {
    const block = document.createElement("p");
    block.getBoundingClientRect = () => ({
      left: 20,
      right: 420,
      top: 100,
      bottom: 200,
      width: 400,
      height: 100,
      x: 20,
      y: 100,
      toJSON: () => ({}),
    });
    const node = { nodeSize: 10, attrs: { blockId: "b1" } };
    const editor = {
      view: {
        posAtCoords: vi.fn(() => ({ pos: 5, inside: 0 })),
        nodeDOM: vi.fn(() => block),
      },
      state: {
        doc: {
          forEach: (callback: (value: unknown, offset: number) => void) => callback(node, 0),
        },
      },
    } as unknown as Editor;

    expect(imageDropAnchorAtClientPoint(editor, 100, 120)).toEqual({
      anchorBlockId: "b1",
      position: "before",
    });
    expect(imageDropAnchorAtClientPoint(editor, 100, 180)).toEqual({
      anchorBlockId: "b1",
      position: "after",
    });
  });

  it("无坐标命中或命中块缺稳定 blockId 时拒绝插入", () => {
    const editor = {
      view: { posAtCoords: () => null, nodeDOM: () => null },
      state: { doc: { forEach: vi.fn() } },
    } as unknown as Editor;
    expect(imageDropAnchorAtClientPoint(editor, 0, 0)).toBeNull();
  });

  it("纸张空白或分页间隙按纵向距离降级到最近稳定 Block", () => {
    const first = document.createElement("p");
    const second = document.createElement("p");
    first.getBoundingClientRect = () => ({
      left: 20, right: 420, top: 100, bottom: 140, width: 400, height: 40, x: 20, y: 100,
      toJSON: () => ({}),
    });
    second.getBoundingClientRect = () => ({
      left: 20, right: 420, top: 300, bottom: 340, width: 400, height: 40, x: 20, y: 300,
      toJSON: () => ({}),
    });
    const nodes = [
      { nodeSize: 10, attrs: { blockId: "b1" } },
      { nodeSize: 10, attrs: { blockId: "b2" } },
    ];
    const editor = {
      view: {
        posAtCoords: () => null,
        nodeDOM: (offset: number) => (offset === 0 ? first : second),
      },
      state: {
        doc: {
          forEach: (callback: (node: unknown, offset: number) => void) => {
            callback(nodes[0], 0);
            callback(nodes[1], 10);
          },
        },
      },
    } as unknown as Editor;

    expect(imageDropAnchorAtClientPoint(editor, 600, 260)).toEqual({
      anchorBlockId: "b2",
      position: "before",
    });
    expect(imageDropAnchorAtClientPoint(editor, 600, 500)).toEqual({
      anchorBlockId: "b2",
      position: "after",
    });
  });

  it("只接管项目 DocRef 与 Finder Files，富文本/文档内图片拖动交给 ProseMirror", () => {
    const transfer = (types: string[], files: File[] = []) => ({
      types,
      files,
      items: [],
    } as unknown as DataTransfer);

    expect(imageDropTransferKind(transfer([DOC_REF_MIME]))).toBe("project_image");
    expect(imageDropTransferKind(transfer(["Files"], [
      new File(["png"], "shot.png", { type: "image/png" }),
    ]))).toBe("local_files");
    expect(imageDropTransferKind(transfer(["text/html", "text/plain"]))).toBeNull();
  });

  it("剪贴板锚使用当前光标所在顶层 Block 之后", () => {
    const editor = {
      state: {
        selection: { head: 5 },
        doc: {
          forEach: (callback: (node: unknown, offset: number) => void) => {
            callback({ nodeSize: 10, attrs: { blockId: "b-current" } }, 0);
          },
        },
      },
    } as unknown as Editor;
    expect(imagePasteAnchorAtSelection(editor)).toEqual({
      anchorBlockId: "b-current",
      position: "after",
    });
  });

  it("只提取 PNG/JPEG 剪贴板文件并识别 Binder 自身图片 HTML", () => {
    const png = new File(["png"], "shot.png", { type: "image/png" });
    const jpeg = new File(["jpg"], "photo", { type: "image/jpeg" });
    const webp = new File(["webp"], "other.webp", { type: "image/webp" });
    const transfer = {
      files: [png, jpeg, webp],
      items: [],
    } as unknown as DataTransfer;
    expect(clipboardImageFiles(transfer)).toEqual([png, jpeg]);
    expect(isManagedImageClipboardHtml(
      '<p><img src="asset://localhost/a" data-binder-media-src="media/a.png"></p>',
    )).toBe(true);
    expect(isManagedImageClipboardHtml('<img src="https://example.com/a.png">')).toBe(false);
    expect(clipboardImageDataSourcesFromHtml(
      '<p><img src="data:image/png;base64,iVBORw0KGgo="></p>',
    )).toEqual([{
      sourceName: "clipboard-1.png",
      sourceDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    }]);
    expect(clipboardImageDataSourcesFromHtml(
      '<p>说明<img src="data:image/png;base64,iVBORw0KGgo="></p>',
    )).toEqual([]);
    expect(clipboardImageDataSourcesFromHtml('<img src="https://example.com/a.png">')).toEqual([]);
  });

  it("含图片的选区由原生富剪贴板处理，不降级成 SelectionRef", () => {
    const doc = {
      nodesBetween: (_from: number, _to: number, callback: (node: unknown) => boolean | void) => {
        callback({ type: { name: "paragraph" } });
        callback({ type: { name: "image" } });
      },
    } as unknown as Parameters<typeof selectionContainsImage>[0];
    expect(selectionContainsImage(doc, 1, 2)).toBe(true);
  });
});
}
// Migrated intact from src/components/ed/Editor.imageOps.test.tsx
{
// covers: BR-DE-DATA-002
// covers: BR-ED-DATA-001
// covers: BR-ED-DATA-003
// covers: BR-ED-STATE-001
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { blockId: { default: null }, textAlign: { default: null } },
    },
    text: { group: "inline" },
    image: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: {
        src: {},
        alt: { default: null },
        width: { default: null },
        height: { default: null },
        binderMediaSrc: { default: null },
        binderProjectSrc: { default: null },
        binderProjectHash: { default: null },
        binderImageId: { default: null },
        display: { default: "inline" },
      },
    },
  },
});

function paragraph(
  blockId: string,
  ...content: Array<ReturnType<typeof schema.text> | ReturnType<typeof schema.nodes.image.create>>
) {
  return schema.nodes.paragraph.create({ blockId, textAlign: null }, content);
}

function image(imageId: string, mediaName: string) {
  return schema.nodes.image.create({
    src: `asset://localhost/media/${mediaName}.png`,
    alt: mediaName,
    width: "160",
    height: null,
    binderMediaSrc: `media/${mediaName}.png`,
    binderImageId: imageId,
  });
}

function fakeEditor(
  initial: EditorState,
  onDispatch?: (state: EditorState) => void,
): { editor: TiptapEditor; state: () => EditorState } {
  let current = initial;
  const editor = {
    get state() {
      return current;
    },
    view: {
      dispatch(transaction: Transaction) {
        current = current.apply(transaction);
        onDispatch?.(current);
      },
    },
  } as unknown as TiptapEditor;
  return { editor, state: () => current };
}

function pendingImageDiff(
  sessionVersion: number,
  contentHash: string,
  operations: NonNullable<DiffView["imageOpsPayload"]>["operations"],
): DiffView {
  return {
    diffId: "diff-image-combined",
    blockId: "",
    relPath: "notes/current.draft.docx",
    title: "组合调整图片",
    before: "图片操作前",
    after: "图片操作后",
    state: "pending",
    patchKind: "image_ops",
    imageOpsPayload: {
      base: { sessionVersion, contentHash },
      operations,
    },
  };
}

beforeEach(() => {
  deStore.reset();
  edStore.reset();
});

describe("Editor pending ImageOperation 闭环", () => {
  it("同一图片组合缩放、对齐、移动只应用一次原始快照并生成一张完整 Diff 快照", () => {
    const relPath = "notes/current.draft.docx";
    const baseContent = "<p>原始图片状态</p>";
    edStore.loadDoc(relPath, baseContent, 101, null, "html", "html");
    const session = edStore.getSnapshot().sessions[relPath];
    const runtime = fakeEditor(EditorState.create({
      schema,
      doc: schema.nodes.doc.create(null, [
        paragraph("intro", schema.text("第一条")),
        paragraph("image-block", image("image-one", "one")),
        paragraph("outro", schema.text("第二条")),
      ]),
    }), () => edStore.markDirty());
    const target = projectDocumentImages(runtime.editor)[0];
    const diff = pendingImageDiff(session.sessionVersion, session.contentHash, [
      { op: "move_image", imageId: target.imageId, fingerprint: target.fingerprint, direction: "down" },
      { op: "set_image_layout", imageId: target.imageId, fingerprint: target.fingerprint, alignment: "center" },
      { op: "resize_image", imageId: target.imageId, fingerprint: target.fingerprint, width: 240 },
    ]);
    deStore.addDiff(diff);
    const persistSnapshots = vi.fn().mockResolvedValue(undefined);

    const applied = applyPendingImageDiffToEditor(
      runtime.editor,
      diff,
      session,
      baseContent,
      "saved",
      () => "<p>组合操作后</p>",
      persistSnapshots,
    );

    expect(applied?.after[0]).toMatchObject({
      imageId: "image-one",
      width: "240",
      alignment: "center",
      moveDirections: ["up"],
    });
    expect(runtime.state().doc.child(2).attrs).toMatchObject({
      blockId: "image-block",
      textAlign: "center",
    });
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "pending",
      draftApplied: true,
    });
    expect(persistSnapshots).toHaveBeenCalledOnce();
  });

  it("按当前 session 应用组合操作，建立拒绝基线并持久化精确前后快照", () => {
    const relPath = "notes/current.draft.docx";
    const baseContent = "<p>图片组合操作前</p>";
    const afterContent = "<p>图片组合操作后</p>";
    edStore.loadDoc(relPath, baseContent, 101, null, "html", "html");
    const baseSession = edStore.getSnapshot().sessions[relPath];
    const runtime = fakeEditor(EditorState.create({
      schema,
      doc: schema.nodes.doc.create(null, [
        paragraph("intro", schema.text("前文")),
        paragraph("resize-block", image("image-resize", "resize")),
        paragraph("move-block", image("image-move", "move")),
        paragraph("spacer", schema.text("间隔")),
        paragraph("align-block", image("image-align", "align")),
        paragraph("outro", schema.text("后文")),
      ]),
    }), () => edStore.markDirty());
    const initialImages = projectDocumentImages(runtime.editor);
    const resizeTarget = initialImages.find((entry) => entry.imageId === "image-resize")!;
    const moveTarget = initialImages.find((entry) => entry.imageId === "image-move")!;
    const alignTarget = initialImages.find((entry) => entry.imageId === "image-align")!;
    const diff = pendingImageDiff(baseSession.sessionVersion, baseSession.contentHash, [
      {
        op: "resize_image",
        imageId: resizeTarget.imageId,
        fingerprint: resizeTarget.fingerprint,
        width: 240,
      },
      {
        op: "move_image",
        imageId: moveTarget.imageId,
        fingerprint: moveTarget.fingerprint,
        direction: "down",
      },
      {
        op: "set_image_layout",
        imageId: alignTarget.imageId,
        fingerprint: alignTarget.fingerprint,
        alignment: "right",
      },
    ]);
    deStore.addDiff(diff);
    const persistSnapshots = vi.fn().mockResolvedValue(undefined);

    const applied = applyPendingImageDiffToEditor(
      runtime.editor,
      diff,
      baseSession,
      baseContent,
      "saved",
      () => afterContent,
      persistSnapshots,
    );

    expect(applied).not.toBeNull();
    expect(runtime.state().doc.child(1).firstChild?.attrs.width).toBe("240");
    expect(runtime.state().doc.child(2).attrs.blockId).toBe("spacer");
    expect(runtime.state().doc.child(3).attrs.blockId).toBe("move-block");
    expect(runtime.state().doc.child(4).attrs).toMatchObject({ blockId: "align-block", textAlign: "right" });
    expect(projectDocumentImages(runtime.editor).map((entry) => entry.imageId)).toEqual([
      "image-resize",
      "image-move",
      "image-align",
    ]);
    expect(edStore.getSnapshot().tabState).toBe("dirty");

    const stored = deStore.getSnapshot().diffs[0];
    expect(stored).toMatchObject({
      state: "pending",
      draftApplied: true,
      draftBaseContent: baseContent,
      draftBaseTabState: "saved",
      draftBaseDirty: false,
      draftAfterContent: afterContent,
    });
    expect(stored.imageBefore).toHaveLength(3);
    expect(stored.imageAfter).toHaveLength(3);
    expect(stored.imageAfter?.find((entry) => entry.imageId === "image-resize")?.width).toBe("240");
    expect(stored.imageAfter?.find((entry) => entry.imageId === "image-align")?.alignment).toBe("right");
    expect(stored.imageAffectedBlockIds).toEqual(expect.arrayContaining([
      "resize-block",
      "move-block",
      "spacer",
      "align-block",
    ]));
    expect(persistSnapshots).toHaveBeenCalledOnce();
    expect(persistSnapshots).toHaveBeenCalledWith(
      diff.diffId,
      stored.imageBefore,
      stored.imageAfter,
      stored.imageAffectedBlockIds,
    );
  });

  it("sessionVersion/contentHash 过期时拒绝且不改变编辑器或持久化快照", () => {
    const relPath = "notes/current.draft.docx";
    edStore.loadDoc(relPath, "<p>当前内容</p>", 101, null, "html", "html");
    const session = edStore.getSnapshot().sessions[relPath];
    const runtime = fakeEditor(EditorState.create({
      schema,
      doc: schema.nodes.doc.create(null, [
        paragraph("image-block", image("image-stable", "stable")),
        paragraph("after", schema.text("后文")),
      ]),
    }));
    const originalDoc = runtime.state().doc;
    const target = projectDocumentImages(runtime.editor)[0];
    const diff = pendingImageDiff(session.sessionVersion + 1, session.contentHash, [{
      op: "resize_image",
      imageId: target.imageId,
      fingerprint: target.fingerprint,
      width: 240,
    }]);
    deStore.addDiff(diff);
    const persistSnapshots = vi.fn();

    expect(applyPendingImageDiffToEditor(
      runtime.editor,
      diff,
      session,
      "<p>当前内容</p>",
      "saved",
      () => "<p>不应生成</p>",
      persistSnapshots,
    )).toBeNull();

    expect(runtime.state().doc.eq(originalDoc)).toBe(true);
    expect(deStore.getSnapshot().diffs[0]).toMatchObject({
      state: "error",
      errorCode: "ED_IMAGE_SNAPSHOT_STALE",
    });
    expect(deStore.getSnapshot().diffs[0].draftApplied).not.toBe(true);
    expect(persistSnapshots).not.toHaveBeenCalled();
  });
});
}

// Migrated intact from src/components/ed/Editor.lifecycle.test.tsx
{
describe("Editor BDocx 首轮揭示门禁", () => {
  it("内容尚未到达时保持加载遮罩", () => {
    expect(isEditorContentReady(null, 7, 7)).toBe(false);
  });

  it("setContent 已完成但当前 loadSeq 尚未分页 settled 时不揭示", () => {
    expect(isEditorContentReady("<p>合同</p>", 8, 7)).toBe(false);
  });

  it("只有当前 loadSeq settled 后才揭示；0 不是有效载入", () => {
    expect(isEditorContentReady("<p>合同</p>", 8, 8)).toBe(true);
    expect(isEditorContentReady("<p>合同</p>", 0, 0)).toBe(false);
  });
});
}

// AG-ASSIST 采纳落地；拆到纯函数 seam，避免 Tiptap DOM 渲染。
{
// covers: BR-AG-STATE-003
describe("AG-ASSIST 采纳落地", () => {
  const target: AssistAdoptionTarget = { blockId: "block-1", start: 2, end: 5 };

  function adoptionDependencies(overrides: Partial<AssistAdoptionDeps> = {}): AssistAdoptionDeps {
    return {
      editorReady: true,
      targetCurrent: true,
      snapshot: { kind: "inline", requestId: "assist-1", target },
      close: vi.fn(),
      apply: vi.fn(() => ({ ok: true })),
      finishRequest: vi.fn(),
      finishCurrent: vi.fn(),
      ...overrides,
    };
  }

  it("成功时经 ED apply 恰好一次并回写 accept", () => {
    const deps = adoptionDependencies();
    expect(applyAssistAdoption("新文本", deps)).toBe("accepted");
    expect(deps.close).toHaveBeenCalledTimes(1);
    expect(deps.apply).toHaveBeenCalledTimes(1);
    expect(deps.apply).toHaveBeenCalledWith(target, "新文本");
    expect(deps.finishRequest).toHaveBeenCalledTimes(1);
    expect(deps.finishRequest).toHaveBeenCalledWith("assist-1", "accept");
    expect(deps.finishCurrent).not.toHaveBeenCalled();
  });

  it("ED apply 失败时回写 anchor_lost，不伪装 accept", () => {
    const deps = adoptionDependencies({ apply: vi.fn(() => ({ ok: false })) });
    expect(applyAssistAdoption("新文本", deps)).toBe("anchor_lost");
    expect(deps.apply).toHaveBeenCalledTimes(1);
    expect(deps.finishRequest).toHaveBeenCalledWith("assist-1", "anchor_lost");
    expect(deps.finishRequest).not.toHaveBeenCalledWith("assist-1", "accept");
  });

  it("锚失效时关闭当前 assist，不执行 ED apply", () => {
    const deps = adoptionDependencies({ targetCurrent: false });
    expect(applyAssistAdoption("新文本", deps)).toBe("anchor_lost");
    expect(deps.finishCurrent).toHaveBeenCalledWith("anchor_lost");
    expect(deps.close).not.toHaveBeenCalled();
    expect(deps.apply).not.toHaveBeenCalled();
    expect(deps.finishRequest).not.toHaveBeenCalled();
  });

  it("编辑器缺失时同样不执行 ED apply", () => {
    const deps = adoptionDependencies({ editorReady: false });
    expect(applyAssistAdoption("新文本", deps)).toBe("anchor_lost");
    expect(deps.finishCurrent).toHaveBeenCalledWith("anchor_lost");
    expect(deps.apply).not.toHaveBeenCalled();
  });
});
}

// covers: BR-ED-DATA-009
it("工作区 HTML 嵌入块可经 Markdown、编辑器 HTML 快照和 Markdown 重开往返", async () => {
  const { parseMarkdownForEditing, serializeMarkdownDocument } = await import("./markdown/markdownCodec");
  const source = '正文\n\n[小球运动](../组件/motion.html "binder:embed:v1")\n\n[普通链接](./motion.html)';
  const parsed = parseMarkdownForEditing(source);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error("Markdown parse failed");
  const editor = new Editor({ extensions: buildEditorExtensions(), content: parsed.html });
  try {
    expect(editor.state.doc.child(1).type.name).toBe("embeddedComponent");
    expect(editor.state.doc.child(1).attrs).toMatchObject({ reference: "../组件/motion.html", title: "小球运动" });
    expect(editor.state.doc.child(2).type.name).toBe("paragraph");
    const candidate = serializeMarkdownDocument(editor.getJSON());
    expect(candidate).toMatchObject({ ok: true });
    if (!candidate.ok) throw new Error(candidate.message);
    expect(parseMarkdownForEditing(candidate.markdown)).toMatchObject({ ok: true, json: parsed.json });

    const { moveObject } = await import("../../services/edObjectCommands");
    const componentPosition = editor.state.doc.firstChild!.nodeSize;
    expect(editor.commands.command(({ tr }) => moveObject(tr, componentPosition, -1))).toBe(true);
    const moved = serializeMarkdownDocument(editor.getJSON());
    expect(moved).toMatchObject({ ok: true });
    if (!moved.ok) throw new Error(moved.message);
    expect(parseMarkdownForEditing(moved.markdown)).toMatchObject({
      ok: true,
      json: { content: [{ type: "embeddedComponent" }, { type: "paragraph" }, { type: "paragraph" }] },
    });
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.child(1).type.name).toBe("embeddedComponent");
  } finally {
    editor.destroy();
  }
});

// covers: BR-ED-DATA-009
it("组件路径按文档位置编码，普通链接或非工作区引用不升级为嵌入块", async () => {
  const { componentReferenceFromPaths } = await import("./extensions/EmbeddedComponent");
  const { parseMarkdownForEditing } = await import("./markdown/markdownCodec");
  expect(componentReferenceFromPaths("notes/a.md", "图表/小球 (1).html"))
    .toBe("../%E5%9B%BE%E8%A1%A8/%E5%B0%8F%E7%90%83%20%281%29.html");
  const parsed = parseMarkdownForEditing('[外部](https://example.com/a.html "binder:embed:v1")');
  expect(parsed).toMatchObject({ ok: true, json: { content: [{ type: "paragraph" }] } });
});

// covers: BR-ED-DATA-010
it("独立 HTML 经 HTML-UDE ParseMap 定位正文并只写回目标区间，保留 Canvas 与脚本原样", async () => {
  const { buildHtmlParseMap, executeHtmlUdeOperations } = await import("../../htmlUde");
  const source = '<!doctype html>\r\n<html><head><title>原始页面</title><style>canvas{color:red}</style></head><body><h1>原题 &amp; ☀</h1><canvas id="game"></canvas><button>重来</button><small>请用 <strong>方向键</strong>。</small><script>const s="<h1>脚本</h1>";</script></body></html>';
  const parseMap = buildHtmlParseMap(source, 1);
  const h1 = parseMap.elements.find((el) => el.tag === "h1")!;
  const small = parseMap.elements.find((el) => el.tag === "small")!;
  expect(h1).toBeTruthy();
  expect(small).toBeTruthy();
  expect(parseMap.elements.filter((el) => el.tag === "h1")).toHaveLength(1);
  const res = executeHtmlUdeOperations(source, parseMap, 1, {
    operations: [{ op: "set_text", sid: h1.sid, text: "夜间 <迷宫>" }],
  });
  expect(res.ok).toBe(true);
  expect(res.nextSource).toContain("<h1>夜间 &lt;迷宫&gt;</h1>");
  expect(res.nextSource).toContain('<canvas id="game"></canvas><button>重来</button>');
  expect(res.nextSource).toContain("<small>请用 <strong>方向键</strong>。</small>");
  expect(res.nextSource).toContain('<script>const s="<h1>脚本</h1>";</script>');
});

// covers: BR-ED-DATA-010
it("复杂的交互页面与简单静态 HTML 均经 ParseMap 无损索引", async () => {
  const { buildHtmlParseMap } = await import("../../htmlUde");
  const complex = '<header><h1>应用</h1></header><section><canvas></canvas></section><script>init()</script>';
  const complexMap = buildHtmlParseMap(complex, 1);
  expect(complexMap.elements.some((el) => el.tag === "h1")).toBe(true);
  expect(complexMap.elements.some((el) => el.tag === "canvas")).toBe(true);
  const simple = "<p>第一段</p><p>第二段</p>";
  const simpleMap = buildHtmlParseMap(simple, 1);
  expect(simpleMap.elements.filter((el) => el.tag === "p").map((el) => simple.slice(el.inner[0], el.inner[1]))).toEqual(["第一段", "第二段"]);
});

// covers: BR-ED-DATA-010, BR-PRV-DATA-004
it("HTML 画布直编和保存沿用正在运行的 iframe，写回完整 HTML", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession, getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const ed = await import("../../services/edService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "preview-id",
    scriptStatus: "enabled",
    trustState: "trusted",
    url: "binder-preview://localhost/preview-id/index.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const save = vi.spyOn(ed, "saveDocument").mockResolvedValue({ ok: true });
  const source = '<!doctype html><html><head><title>验收</title></head><body><h1>原题</h1><canvas></canvas><small>玩法说明</small><script>animate()</script></body></html>';
  clearHtmlUdeSession("index.html");
  edStore.reset();
  edStore.loadDoc("index.html", source, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="index.html" />);
  try {
    await waitFor(() => expect(view.getByTitle("HTML 交互预览")).toBeTruthy());
    await waitFor(() => expect(getHtmlUdeSession("index.html")?.trustState).toBe("trusted"));
    const frame = view.getByTitle("HTML 交互预览") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    const openCallsBeforeHotPatch = open.mock.calls.length;
    const sess = getHtmlUdeSession("index.html")!;
    const h1 = sess.parseMap.elements.find((el) => el.tag === "h1")!;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "binder-html:select", v: sess.previewEpoch, sid: h1.sid, tag: "h1", text: "原题" },
      }));
    });
    const textInput = await view.findByLabelText("节点直编文本");
    fireEvent.change(textInput, { target: { value: "夜间 <迷宫>" } });
    fireEvent.click(view.getByRole("button", { name: "应用文本" }));
    await waitFor(() => {
      expect(edStore.getSnapshot().sessions["index.html"]?.content).toContain("<h1>夜间 &lt;迷宫&gt;</h1>");
    });
    expect(view.getByTitle("HTML 交互预览")).toBe(frame);
    expect(open).toHaveBeenCalledTimes(openCallsBeforeHotPatch);
    fireEvent.click(view.getByLabelText("保存当前 HTML 文档 (⌘S)"));
    const saved = edStore.getSnapshot().sessions["index.html"]?.content ?? "";
    await waitFor(() => expect(save).toHaveBeenCalledWith(saved, false));
    expect(saved).toContain("<script>animate()</script>");
    expect(saved).toContain("<small>玩法说明</small>");
  } finally {
    view.unmount();
    clearHtmlUdeSession("index.html");
    save.mockRestore();
    open.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-ED-DATA-010, BR-CORE-STATE-001, BR-DE-STATE-001
it("新建 HTML 文档的 replace_document 初始内容自动完成草稿预览并支持回滚，不卡在 queued", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession } = await import("../../htmlUde");
  const { getDiffHostAdapter } = await import("../../diffCore");
  const { deStore } = await import("../../store/deStore");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "preview-create-id",
    scriptStatus: "enabled",
    trustState: "trusted",
    url: "binder-preview://localhost/preview-create-id/new.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const initialHtml = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>body{color:#111}</style></head><body><h1>黎曼猜想</h1><canvas></canvas><script>draw()</script></body></html>';
  deStore.reset();
  clearHtmlUdeSession("new.html");
  edStore.reset();
  edStore.loadDoc("new.html", "", 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="new.html" />);
  try {
    act(() => {
      deStore.addDiff({
        diffId: "diff-html-init",
        sessionId: "s-1",
        turnId: "t-1",
        createdAt: Date.now(),
        blockId: "",
        blockIndex: null,
        relPath: "new.html",
        locationLabel: "新文档初始内容",
        patchKind: "replace_document",
        draftMode: "current_editor",
        snapshotSource: "active_editor_session",
        baseSessionVersion: 1,
        baseContentHash: edStore.getSnapshot().sessions["new.html"]?.contentHash,
        previewContinuationRequired: false,
        title: "AI 建议新建 new.html",
        before: "",
        after: initialHtml,
        state: "pending",
        draftPreviewState: "queued",
        readonly: false,
      });
    });
    await waitFor(() => {
      const card = deStore.getSnapshot().diffs.find((item) => item.diffId === "diff-html-init");
      expect(card?.draftPreviewState).toBe("applied");
      expect(card?.draftApplied).toBe(true);
    });
    expect(edStore.getSnapshot().sessions["new.html"]?.content).toBe(initialHtml);
    await waitFor(() => expect(view.getByTitle("HTML 交互预览")).toBeTruthy());

    // 拒绝回滚经 html_canvas DiffHostAdapter 恢复空源码
    const adapter = getDiffHostAdapter("html_canvas");
    expect(adapter?.rollbackDocumentDraft).toBeTruthy();
    act(() => {
      const rolled = adapter!.rollbackDocumentDraft!("new.html", "");
      expect(rolled).toEqual({ ok: true });
    });
    expect(edStore.getSnapshot().sessions["new.html"]?.content).toBe("");
  } finally {
    view.unmount();
    clearHtmlUdeSession("new.html");
    deStore.reset();
    open.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-ED-DATA-010, BR-PRV-DATA-004
it("含外层 div 包装与多张穿插 SVG 图块的独立 HTML 可经 HTML-UDE 无损写回", async () => {
  const { buildHtmlParseMap, executeHtmlUdeOperations } = await import("../../htmlUde");
  const source = [
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>.wrap{max-width:860px}</style></head><body><div class="wrap">',
    '<h1>黎曼猜想</h1>',
    '<p>第一段导语</p>',
    '<figure><svg viewBox="0 0 100 50"><rect width="100" height="50"/></svg><figcaption>图一</figcaption></figure>',
    '<h2>第二节</h2>',
    '<p>中间正文</p>',
    '<figure><svg viewBox="0 0 100 50"><circle cx="25" cy="25" r="20"/></svg><figcaption>图二</figcaption></figure>',
    '<blockquote>结语引用</blockquote>',
    '</div></body></html>',
  ].join("\n");

  const parseMap = buildHtmlParseMap(source, 1);
  const midP = parseMap.elements.find((el) => el.tag === "p" && source.slice(el.inner[0], el.inner[1]) === "中间正文")!;
  expect(midP).toBeTruthy();
  const res = executeHtmlUdeOperations(source, parseMap, 1, {
    operations: [{ op: "set_text", sid: midP.sid, text: "修改后的中间正文" }],
  });
  expect(res.ok).toBe(true);
  expect(res.nextSource).toContain("<p>修改后的中间正文</p>");
  expect(res.nextSource).toContain('<div class="wrap">');
  expect(res.nextSource).toContain("<figcaption>图一</figcaption>");
  expect(res.nextSource).toContain("<figcaption>图二</figcaption>");
  expect(res.nextSource).toContain('<rect width="100" height="50"/>');
  expect(res.nextSource).toContain('<circle cx="25" cy="25" r="20"/>');
});

// covers: BR-ED-DATA-012
it("新打开的流式文档首次取编辑区宽度并固定，编辑区 resize 不会再次改宽", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  localStorage.clear();
  edStore.reset();
  edStore.loadDoc("auto-fit.md", "第一行\n第二行", 1, null, "text", "text");
  let editorWidth = 960;
  const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains("editor-paper")) return editorWidth;
      return originalClientWidth?.get?.call(this) ?? originalClientWidth?.value ?? 0;
    },
  });
  const view = render(<DocumentEditor />);
  try {
    await waitFor(() => {
      const prefs = JSON.parse(localStorage.getItem("binder.ed.viewprefs.auto-fit.md") ?? "null");
      expect(prefs).toMatchObject({ contentWidth: 960, fitInitialized: true });
    });
    editorWidth = 1180;
    act(() => window.dispatchEvent(new Event("resize")));
    expect(JSON.parse(localStorage.getItem("binder.ed.viewprefs.auto-fit.md")!)).toMatchObject({
      contentWidth: 960,
      fitInitialized: true,
    });
  } finally {
    view.unmount();
    if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalClientWidth);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  }
});

// covers: BR-ED-DATA-012
it("重新打开文档时恢复已保存的缩放与滚动位置，且不产生脏态", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  const { edViewPrefsStore } = await import("../../store/edViewPrefsStore");
  const path = `restore-${Math.random()}.md`;
  localStorage.clear();
  edViewPrefsStore.setZoom(path, 1.15);
  edViewPrefsStore.setScrollTop(path, 8400);
  const { detectShortcutConflicts, getCommand, resetCommandRegistryForTest } = await import("../../services/commandRegistry");
  resetCommandRegistryForTest();
  edStore.reset();
  edStore.loadDoc(path, "恢复阅读位置", 1, null, "text", "text");
  const view = render(<DocumentEditor />);
  try {
    await waitFor(() => {
      expect(view.container.querySelector(".editor-paper")?.scrollTop).toBe(8400);
    });
    expect(edStore.getSnapshot().tabState).toBe("saved");
    expect(edViewPrefsStore.getPrefs(path).zoom).toBe(1.15);
    // SYS-IC-01：富文本宿主注册 scope=editor 命令栈，且无同 scope 快捷键冲突。
    expect(getCommand("doc.save")?.scope).toBe("editor");
    expect(detectShortcutConflicts().filter((item) => item.scope === "editor")).toEqual([]);
    // P0-2：装载完成后会话 LogicalState 必须仍是磁盘原文，不得被 SEED 覆写。
    expect(edStore.getSnapshot().sessions[path]?.content).toBe("恢复阅读位置");
    expect(view.container.textContent).not.toContain("开始写作");
  } finally {
    view.unmount();
    expect(getCommand("doc.save")).toBeUndefined();
  }

  // P0-2 重挂载：带已载入的脏会话重新挂载时，正文与脏态都必须保留，不能被 SEED 覆盖。
  edStore.setTabState(path, "dirty");
  const remount = render(<DocumentEditor />);
  try {
    await waitFor(() => {
      expect(remount.container.querySelector(".editor-paper")?.textContent).toContain("恢复阅读位置");
    });
    expect(edStore.getSnapshot().sessions[path]?.content).toBe("恢复阅读位置");
    expect(edStore.getSnapshot().tabState).toBe("dirty");
    expect(remount.container.textContent).not.toContain("开始写作");
  } finally {
    remount.unmount();
  }
});

// covers: BR-ED-DATA-003, BR-ED-STATE-001
it("BDocx 拒绝回滚经 pmDoc 无损写回时完整保留 ooxmlOriginalXml / ooxmlRawPPr / ooxmlTabs", async () => {
  const { Editor: TiptapEditor } = await import("@tiptap/core");
  const { buildEditorExtensions } = await import("./extensions");
  const { registerEditor, applyEditOps } = await import("../../services/edLocate");

  const origXml = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>原段落</w:t></w:r></w:p>';
  const rawPPr = '<w:pPr><w:jc w:val="center"/></w:pPr>';
  const tabs = [{ pos: 720, val: "left" }];
  const initialDoc = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: {
          blockId: "p-ooxml-1",
          ooxmlStyleId: "Normal",
          ooxmlRawPPr: rawPPr,
          ooxmlOriginalXml: origXml,
          ooxmlTabs: tabs,
        },
        content: [{ type: "text", text: "原段落" }],
      },
    ],
  };

  const editor = new TiptapEditor({
    extensions: buildEditorExtensions(),
    content: initialDoc,
  });
  try {
    registerEditor(editor);
    const capturedPmDoc = editor.getJSON() as Record<string, unknown>;
    const capturedHtml = editor.getHTML();

    // 模拟 Diff 预览修改了正文
    editor.commands.setContent({
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "p-ooxml-1" }, content: [{ type: "text", text: "预览改写" }] }],
    });
    expect(editor.getJSON().content?.[0]?.attrs?.ooxmlOriginalXml).toBeNull();

    // 模拟 rejectDiff 携带 pmDoc 无损回滚
    const result = applyEditOps([
      { op: "replace_document", content: capturedHtml, format: "html", contentFormat: "html", pmDoc: capturedPmDoc },
    ]);
    expect(result).toEqual({ ok: true });
    const restoredAttrs = editor.getJSON().content?.[0]?.attrs;
    expect(restoredAttrs?.ooxmlOriginalXml).toBe(origXml);
    expect(restoredAttrs?.ooxmlRawPPr).toBe(rawPPr);
    expect(restoredAttrs?.ooxmlTabs).toEqual(tabs);
  } finally {
    registerEditor(null);
    editor.destroy();
  }
});

// covers: BR-ED-STATE-001, BR-ED-DATA-010
it("Markdown 源码视图修改必须标脏且源码保护态保存不得丢弃源码编辑", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  const { EditorView } = await import("@codemirror/view");
  edStore.reset();
  // 1. 常规 Markdown（contentFormat=html）：切源码修改后 tabState 必须转 dirty
  edStore.loadDoc("notes.md", "<p>初始正文</p>", 1, null, "markdown", "html", {
    markdownSource: "初始正文",
  });
  edStore.setSourceView("notes.md", true);
  const view = render(<DocumentEditor />);
  try {
    const source = await waitFor(() => view.getByLabelText("Markdown 源码编辑区") as HTMLElement);
    expect(source.getAttribute("aria-label")).toBe("Markdown 源码编辑区");
    expect(view.container.querySelector(".cm-lineNumbers")).toBeTruthy();
    expect(edStore.getSnapshot().tabState).toBe("saved");
    // P0-2：源码视图首次挂载也不得把 SEED 写回结构化 Markdown 会话。
    expect(edStore.getSnapshot().sessions["notes.md"]?.content).toBe("<p>初始正文</p>");
    expect(view.container.textContent).not.toContain("开始写作");
    const cm = EditorView.findFromDOM(view.container.querySelector(".cm-editor") as HTMLElement);
    expect(cm).not.toBeNull();
    act(() => {
      cm!.dispatch({ changes: { from: 0, to: cm!.state.doc.length, insert: "初始正文\n\n新增源码段落" } });
    });
    expect(edStore.getSnapshot().tabState).toBe("dirty");
    // CM6 searchKeymap：⌘F 查找替换绑定必须真实装配（源码视图不再依赖裸 textarea）。
    const { keymap } = await import("@codemirror/view");
    expect(cm!.state.facet(keymap).some((bindings) => bindings.some((binding) => binding.key === "Mod-f"))).toBe(true);
  } finally {
    view.unmount();
  }

  // 2. 源码保护型 Markdown（contentFormat=text）：源码视图修改后同样标脏
  edStore.reset();
  const protectedMd = "正文\n\n<!-- binder:comment -->\n";
  edStore.loadDoc("protected.md", protectedMd, 2, null, "markdown", "text", {
    markdownSource: protectedMd,
  });
  edStore.setSourceView("protected.md", true);
  const view2 = render(<DocumentEditor />);
  try {
    await waitFor(() => view2.getByLabelText("Markdown 源码编辑区"));
    const cm2 = EditorView.findFromDOM(view2.container.querySelector(".cm-editor") as HTMLElement);
    expect(cm2).not.toBeNull();
    act(() => {
      cm2!.dispatch({ changes: { from: cm2!.state.doc.length, insert: "\n追加源码" } });
    });
    expect(edStore.getSnapshot().tabState).toBe("dirty");
    expect(cm2!.state.doc.toString()).toContain("追加源码");
  } finally {
    view2.unmount();
  }
});

// covers: BR-ED-DATA-002, BR-ED-DATA-010
it("ED-FORMAT-TEXT-MD-HTML-01：Markdown 粘贴自动净化不支持样式后可无损保存，HTML 剥离 OOXML 残留属性", async () => {
  const { Editor: TiptapEditor } = await import("@tiptap/core");
  const { Slice } = await import("@tiptap/pm/model");
  const { sanitizeSliceForFormat } = await import("./pasteOptions");
  const { serializeMarkdownDocument } = await import("./markdown/markdownCodec");

  const editor = new TiptapEditor({
    extensions: buildEditorExtensions(),
    content: '<p style="text-align:center" data-ooxml-style-id="Heading1"><span style="color:#ff0000"><u><mark>加粗红字</mark></u></span><strong>保留加粗</strong></p>',
  });
  try {
    const rawSlice = new Slice(editor.state.doc.content, 0, 0);

    // 1. Markdown 净化：剥离 color/underline/highlight/textAlign/ooxml*，保留 bold，序列化不再触发 ED_MARKDOWN_UNSUPPORTED_MODEL
    const mdSlice = sanitizeSliceForFormat(rawSlice, "markdown");
    const mdDoc = editor.state.schema.topNodeType.create(null, mdSlice.content);
    const mdSerialized = serializeMarkdownDocument(mdDoc.toJSON());
    expect(mdSerialized.ok).toBe(true);
    if (mdSerialized.ok) {
      expect(mdSerialized.markdown).toContain("加粗红字");
      expect(mdSerialized.markdown).toContain("**保留加粗**");
    }

    // 2. html_file 净化：剥离 ooxmlStyleId
    const htmlSlice = sanitizeSliceForFormat(rawSlice, "html_file");
    const firstPara = htmlSlice.content.firstChild;
    expect(firstPara?.attrs.ooxmlStyleId).toBeNull();

    // 3. Codec 确定性矩阵（ED-MD-2）：18 样本 = 14 可结构化 + 4 源码保护；EOL/尾换行/表格空行/setext 规则可复核。
    const { parseMarkdownForEditing, inspectMarkdownSource } = await import("./markdown/markdownCodec");
    const supportedSamples = [
      "# 标题\n\n正文\n",
      "**粗体** *斜体* ~~删除~~ `code` [链接](https://e.com)\n",
      "- 无序\n  - 嵌套\n1. 有序\n2. 第二\n",
      "- [x] 完成\n- [ ] 未完成\n",
      "> 引用\n\n```ts\nconst v = 1\n```\n",
      "| a | b |\n| --- | --- |\n| 1 | 2 |\n",
      "---\ntitle: 测试\n---\n\n正文\n",
      "质能方程 $E=mc^2$ 成立。\n",
      "$$\nE=mc^2\n$$\n",
      "[组件](../comp.html \"binder:embed:v1\")\n",
      "第一行  \n第二行\n",
      "# 标题\r\n\r\n正文\r\n",
      "标题\n===\n\n正文\n",
      "3. three\n4. four\n",
    ];
    const protectedSamples = [
      "正文[^1]\n\n[^1]: 注释\n",
      "正文\n\n<!-- 隐藏注释 -->\n",
      "<div class=\"x\">html</div>\n\n正文\n",
      "::: tip\n提示\n:::\n",
    ];
    let supportedCount = 0;
    for (const sample of supportedSamples) {
      const parsed = parseMarkdownForEditing(sample);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      const serialized = serializeMarkdownDocument(parsed.json);
      expect(serialized.ok).toBe(true);
      supportedCount += 1;
    }
    let protectedCount = 0;
    for (const sample of protectedSamples) {
      const parsed = parseMarkdownForEditing(sample);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.sourceProtected).toBe(true);
        protectedCount += 1;
      }
    }
    expect(supportedCount + protectedCount).toBe(18);
    expect(protectedCount).toBe(4);
    expect(inspectMarkdownSource("$x$")).toEqual([]);

    // EOL / 尾换行：CRLF 与文件尾换行逐字还原；无尾换行不擅自补。
    const crlfParsed = parseMarkdownForEditing("# 标题\r\n\r\n正文\r\n");
    expect(crlfParsed.ok).toBe(true);
    if (crlfParsed.ok) {
      const crlfOut = serializeMarkdownDocument(crlfParsed.json);
      expect(crlfOut.ok).toBe(true);
      if (crlfOut.ok) expect(crlfOut.markdown).toBe("# 标题\r\n\r\n正文\r\n");
    }
    const noTrailingParsed = parseMarkdownForEditing("正文");
    expect(noTrailingParsed.ok).toBe(true);
    if (noTrailingParsed.ok) {
      const noTrailingOut = serializeMarkdownDocument(noTrailingParsed.json);
      expect(noTrailingOut.ok).toBe(true);
      if (noTrailingOut.ok) expect(noTrailingOut.markdown).toBe("正文");
    }
    // 表格前的多余空行收敛为一个；代码围栏内空行原样保留；setext 归一为 ATX。
    const tableParsed = parseMarkdownForEditing("| a | b |\n| --- | --- |\n| 1 | 2 |\n");
    expect(tableParsed.ok).toBe(true);
    if (tableParsed.ok) {
      const tableOut = serializeMarkdownDocument(tableParsed.json);
      expect(tableOut.ok).toBe(true);
      if (tableOut.ok) {
        expect(tableOut.markdown.startsWith("|")).toBe(true);
        expect(tableOut.markdown).not.toContain("\n\n\n|");
      }
    }
    const setextParsed = parseMarkdownForEditing("标题\n===\n\n正文\n");
    expect(setextParsed.ok).toBe(true);
    if (setextParsed.ok) {
      const setextOut = serializeMarkdownDocument(setextParsed.json);
      expect(setextOut.ok).toBe(true);
      if (setextOut.ok) {
        expect(setextOut.markdown).toContain("# 标题");
        expect(setextOut.markdown).not.toContain("===");
      }
    }
    // 不可无损表达的图片宽度必须被 Codec 拒绝；Editor 据此阻断进入源码视图，不再静默回退旧 markdownSource。
    const widthJson = (await import("./markdown/markdownCodec")).parseMarkdownToJSON("![a](x.png)");
    const findImageNode = (node: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] }): { attrs?: Record<string, unknown> } | null => {
      if (node.type === "image") return node;
      for (const child of (node.content ?? []) as Array<{ type?: string; attrs?: Record<string, unknown>; content?: unknown[] }>) {
        const hit = findImageNode(child);
        if (hit) return hit;
      }
      return null;
    };
    const imageNode = findImageNode(widthJson);
    expect(imageNode).not.toBeNull();
    imageNode!.attrs = { ...(imageNode!.attrs ?? {}), width: 120 };
    expect(serializeMarkdownDocument(widthJson)).toMatchObject({ ok: false, code: "ED_MARKDOWN_UNSUPPORTED_MODEL" });

    const fencedParsed = parseMarkdownForEditing("```\n\na\n\n\nb\n```\n");
    expect(fencedParsed.ok).toBe(true);
    if (fencedParsed.ok) {
      const fencedOut = serializeMarkdownDocument(fencedParsed.json);
      expect(fencedOut.ok).toBe(true);
      if (fencedOut.ok) expect(fencedOut.markdown).toContain("a\n\n\nb");
    }
  } finally {
    editor.destroy();
  }
});


// covers: BR-ED-DATA-010, BR-CORE-STATE-001
it("WP-HTML-UDE-FOUNDATION-01：ParseMap 跨重建稳定保留 sid，HtmlUdeOp 原子事务支持 CSS 令牌与 JSON 数据岛且阻断重叠/陈旧锁", async () => {
  const {
    buildHtmlParseMap,
    executeHtmlUdeOperations,
    foldHtmlVault,
    unfoldHtmlVault,
    serializeHtmlUdeForDisk,
    inspectHtmlSourceIntegrity,
  } = await import("../../htmlUde");

  const bigBase64 = `data:image/png;base64,${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=".repeat(12)}`;
  const bigJson = JSON.stringify({
    unit: "万元",
    rows: Array.from({ length: 18 }, (_, i) => ({ region: `区域${i + 1}`, q4: 1000 + i * 50 })),
  });
  const raw = [
    "<!DOCTYPE html>",
    '<html lang="zh-CN">',
    "<head>",
    "<style>:root { --brand: #2f4b66; }</style>",
    `<script type="application/json" id="rev-sheet" data-binder-data="rev-sheet">${bigJson}</script>`,
    "</head>",
    "<body>",
    '<main><h1 data-block-id="blk-title">Q4 报告 &amp; 总结</h1>',
    `<img src="${bigBase64}" alt="封面" />`,
    '<section class="card">初始卡片</section></main>',
    "</body>",
    "</html>",
  ].join("\n");

  // 1. Vault 折叠与无损还原 + 出站守卫
  const vault = foldHtmlVault(raw);
  expect(vault.list.length).toBe(2);
  expect(vault.foldedSource).toContain("binder-vault://blob/asset_001");
  expect(vault.foldedSource).toContain("binder-vault://blob/json_002");
  expect(unfoldHtmlVault(vault.foldedSource, vault)).toBe(raw);
  expect(() => serializeHtmlUdeForDisk(vault.foldedSource)).toThrow(/UNRESOLVED_VAULT_TOKEN/);

  // 2. 截断核验
  expect(inspectHtmlSourceIntegrity(raw).ok).toBe(true);
  expect(inspectHtmlSourceIntegrity("<html><body><h1>截断未闭合").truncated).toBe(true);

  // 3. ParseMap 稳定 sid 与复合原子算子
  const map1 = buildHtmlParseMap(raw, 1);
  const h1 = map1.elements.find((e) => e.tag === "h1")!;
  const section = map1.elements.find((e) => e.tag === "section")!;
  expect(h1.blockId).toBe("blk-title");

  // 乐观锁失配立即拒绝
  const stale = executeHtmlUdeOperations(raw, map1, 1, {
    expectedRevision: 99,
    operations: [{ op: "set_text", sid: h1.sid, text: "不应写入" }],
  });
  expect(stale.ok).toBe(false);
  expect(stale.errors[0]?.code).toBe("STALE_REVISION");

  // 区间重叠立即拒绝
  const overlap = executeHtmlUdeOperations(raw, map1, 1, {
    operations: [
      { op: "set_text", sid: h1.sid, text: "A" },
      { op: "replace_element", sid: h1.sid, html: "<h1>B</h1>" },
    ],
  });
  expect(overlap.ok).toBe(false);
  expect(overlap.errors[0]?.code).toBe("OVERLAPPING_PATCHES");

  // 单批次混排：改标题文本 + 改卡片内联样式 + 改全局 CSS 变量 + 补丁 JSON 数据岛
  const committed = executeHtmlUdeOperations(raw, map1, 1, {
    expectedRevision: 1,
    operations: [
      { op: "set_text", sid: h1.sid, text: "2027 战略 <定稿>" },
      { op: "set_style", sid: section.sid, styles: { padding: "20px", borderRadius: "12px" } },
      { op: "set_css_token", name: "--brand", value: "#1d5c63" },
      { op: "patch_json_island", islandId: "rev-sheet", patch: { approved: true } },
    ],
  });
  expect(committed.ok).toBe(true);
  expect(committed.nextRevision).toBe(2);
  expect(committed.nextSource).toContain("2027 战略 &lt;定稿&gt;");
  expect(committed.nextSource).toContain("padding: 20px; border-radius: 12px");
  expect(committed.nextSource).toContain("--brand: #1d5c63;");
  expect(committed.nextSource).toContain('"approved": true');
  // Base64 资产丝毫无损
  expect(committed.nextSource).toContain(bigBase64);

  // 重建 ParseMap 后，未删节点的 sid 严格保持不变
  const map2 = buildHtmlParseMap(committed.nextSource, 2, map1);
  expect(map2.elements.find((e) => e.tag === "h1")?.sid).toBe(h1.sid);
  expect(map2.elements.find((e) => e.tag === "section")?.sid).toBe(section.sid);
});

// covers: BR-ED-DATA-010, BR-PRV-DATA-004
it("WP-HTML-UDE-FOUNDATION-01：定宽纵向画布支持幅面切换、外部零信任静态态提示、显式授信及 CodeMirror 6 分屏折叠", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { resolveEditorHostKind } = await import("./editorHostRegistry");
  const prv = await import("../../services/prvService");

  expect(resolveEditorHostKind("doc", undefined, "external.html")).toBe("html_canvas");
  expect(resolveEditorHostKind("doc", "html_file", "page.htm")).toBe("html_canvas");

  let trustedFlag = false;
  const open = vi.spyOn(prv, "openHtmlPreview").mockImplementation(async () => ({
    id: trustedFlag ? "preview-trusted" : "preview-static",
    scriptStatus: trustedFlag ? "enabled" : "static",
    trustState: trustedFlag ? "trusted" : "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false, diskSha256: "b".repeat(64) },
    url: "binder-preview://localhost/preview/external.html",
  }));
  const trustSpy = vi.spyOn(prv, "setHtmlTrust").mockImplementation(async (_relPath, trusted) => {
    trustedFlag = trusted;
    return {
      relPath: "external.html",
      trustState: trusted ? "trusted" : "untrusted",
      integrity: { ok: true, truncated: false, digestMismatch: false, diskSha256: "b".repeat(64) },
    };
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();

  const inlineAsset = `data:image/svg+xml;base64,${"PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==".repeat(6)}`;
  const externalHtml = `<!DOCTYPE html><html><head><title>外部看板</title></head><body><header><h1>外部看板</h1></header><img src="${inlineAsset}" /><script>boot()</script></body></html>`;
  edStore.loadDoc("external.html", externalHtml, 1, null, "html_file", "text");

  const view = render(<HtmlCanvasEditor path="external.html" />);
  try {
    // 1. 独立宿主复用 Binder 原生 .ed-toolbar.ed-rb 风格（快速访问栏不含撤销/重做），外部含脚本 HTML 默认零脚本静态态且预览拷贝不含探针脚本
    const toolbar = view.getByRole("toolbar", { name: "HTML 功能区工具栏" });
    expect(toolbar.classList.contains("ed-rb")).toBe(true);
    const quickBar = view.getByRole("group", { name: "快速访问" });
    expect(quickBar.querySelector('[aria-label="撤销"]')).toBeNull();
    expect(quickBar.querySelector('[aria-label="重做"]')).toBeNull();
    const frame = await view.findByTitle("HTML 交互预览");
    // ED-HTML-1-1B：未授信静态 HTML 也注入编辑器探针（仅 probeHash 放行），画布直编默认可用；
    // 文档级 <script> 仍由零信任 CSP 阻断，故保留「静态零脚本安全态」徽章并给出可授信横幅。
    await waitFor(() => expect(frame.getAttribute("sandbox")).toBe("allow-scripts"));
    expect(view.getByText("静态零脚本安全态")).toBeTruthy();
    expect(view.getByText(/文档脚本已由零信任沙箱拦截/)).toBeTruthy();
    const firstPreviewArg = String(open.mock.calls[0]?.[1] ?? "");
    expect(firstPreviewArg).toContain('data-binder-sid="');
    expect(firstPreviewArg).toContain('data-binder-probe="1"');
    const firstPreviewOptions = open.mock.calls[0]?.[2] as { probeHash?: string } | undefined;
    expect(firstPreviewOptions?.probeHash).toMatch(/^[A-Za-z0-9+/]{43}=$/);

    // 2. 定宽纵向画布档位切换（宽幅 1120 -> 更新 .ed-html-stage-frame maxWidth）
    fireEvent.click(view.getByRole("button", { name: "宽幅 1120" }));
    const stageFrame = view.container.querySelector(".ed-html-stage-frame") as HTMLElement;
    expect(stageFrame.style.maxWidth).toBe("1120px");

    // 3. 三态视图切换：分屏源码 & 纯源码均使用 CodeMirror 6 + Vault 折叠（无裸 textarea）
    fireEvent.click(view.getByRole("button", { name: "分屏源码" }));
    expect(view.getByLabelText("HTML 分屏源码与结构定位")).toBeTruthy();
    expect(view.getByText(/Vault: 1 项/)).toBeTruthy();
    expect(view.getByLabelText("HTML 结构锚点导航")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "纯源码" }));
    expect(view.queryByTitle("HTML 交互预览")).toBeNull();
    expect(view.getByLabelText("HTML 分屏源码与结构定位")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "画布" }));
    await view.findByTitle("HTML 交互预览");

    // 4. 点击「信任并运行沙箱脚本」登记信任并重载为受控沙箱（sandbox="allow-scripts" 且预览拷贝真正注入探针脚本）
    fireEvent.click(view.getByRole("button", { name: "信任并运行沙箱脚本" }));
    await waitFor(() => expect(trustSpy).toHaveBeenCalledWith("external.html", true));
    await waitFor(() =>
      expect(view.getByTitle("HTML 交互预览").getAttribute("sandbox")).toBe("allow-scripts"),
    );
    expect(view.getByText("隔离沙箱运行中")).toBeTruthy();
    const lastPreviewArg = String(open.mock.calls[open.mock.calls.length - 1]?.[1] ?? "");
    expect(lastPreviewArg).toContain('data-binder-probe="1"');
  } finally {
    view.unmount();
    open.mockRestore();
    trustSpy.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-ED-DATA-010, BR-PRV-DATA-004
it("ED-HTML-1-1B：静态 HTML 默认进入 inspect 可编辑层，textNodeIndex 精准提交且伪源消息被丢弃", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession, getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "inspect-preview",
    scriptStatus: "static",
    inspectMode: "inspect",
    trustState: "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/inspect-preview/report.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const source =
    '<!doctype html><html><head><title>静态报告</title></head><body><p id="lead">Hello <strong>Binder</strong> world</p></body></html>';
  clearHtmlUdeSession("static-report.html");
  edStore.reset();
  edStore.loadDoc("static-report.html", source, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="static-report.html" />);
  try {
    const frame = await view.findByTitle("HTML 交互预览");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    const sess = getHtmlUdeSession("static-report.html")!;

    // 1) 伪造来源（父窗口自身）的消息必须被 event.source 校验丢弃
    const beforeSource = sess.source;
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "binder-html:commit_text", v: sess.previewEpoch, sid: 3, text: "hacked" },
          source: window as unknown as MessageEventSource,
        }),
      ),
    );
    expect(getHtmlUdeSession("static-report.html")!.source).toBe(beforeSource);

    // 2) 精准文本节点提交：只改第二个直接文本节点，保留 <strong>
    const leadSid = sess.parseMap.elements.find((el) => el.idAttr === "lead")!.sid;
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:commit_text",
            v: sess.previewEpoch,
            sid: leadSid,
            textNodeIndex: 1,
            text: " world!",
          },
        }),
      ),
    );
    await waitFor(() =>
      expect(getHtmlUdeSession("static-report.html")!.source).toContain(
        "<strong>Binder</strong> world!",
      ),
    );

    // 3) 探针报告绑定当前内容指纹，供 html_inspect(runtime_probe) 判定新鲜度
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:probe_report",
            v: sess.previewEpoch,
            report: {
              ok: false,
              mode: "runtime",
              timestamp: Date.now(),
              errors: [{ kind: "error", message: "boom" }],
              runtimeErrors: [{ kind: "error", message: "boom" }],
              overflowSids: [],
              overflowNodes: [],
              brokenAssets: [],
              overlapPairs: [],
              emptyStateDetected: false,
              assertions: [],
              viewport: { width: 900, height: 700 },
              viewportWidth: 900,
              scrollHeight: 1200,
              elementCount: 3,
              previewEpoch: sess.previewEpoch,
            },
          },
        }),
      ),
    );
    await waitFor(() => {
      const latest = getHtmlUdeSession("static-report.html")!;
      const report = latest.lastProbeReport as
        | { sourceHash?: string; runtimeErrors?: unknown[] }
        | null;
      expect(report?.sourceHash).toBe(latest.contentHash);
      expect(report?.runtimeErrors?.length).toBe(1);
    });
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
  }
});

it("DEF-R3-P1-02：切换工作区后同名 HTML 重建预览身份，不复用上一工作区 iframe", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearAllHtmlUdeSessions } = await import("../../htmlUde");
  const { workspaceShell } = await import("../../store/workspaceShell");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "same-preview-id",
    scriptStatus: "static",
    inspectMode: "inspect",
    trustState: "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/same-preview-id/self-contained.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const sourceA =
    '<!doctype html><html><head><title>A</title></head><body><h1>WS-A OLD</h1></body></html>';
  const sourceB =
    '<!doctype html><html><head><title>B</title></head><body><h1>WS-B NEW</h1></body></html>';
  workspaceShell._projectActive({ workspaceId: "ws-a", rootPath: "/tmp/ws-a" });
  clearAllHtmlUdeSessions();
  edStore.reset();
  edStore.loadDoc("self-contained.html", sourceA, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="self-contained.html" />);
  try {
    const firstFrame = await view.findByTitle("HTML 交互预览");
    expect(String(open.mock.calls[0]?.[1] ?? "")).toContain("WS-A OLD");

    act(() => {
      workspaceShell._projectActive({ workspaceId: "ws-b", rootPath: "/tmp/ws-b" });
      edStore.reset();
      edStore.loadDoc("self-contained.html", sourceB, 1, null, "html_file", "text");
    });

    await waitFor(() => expect(open.mock.calls.length).toBeGreaterThan(1));
    const lastPreview = String(open.mock.calls[open.mock.calls.length - 1]?.[1] ?? "");
    expect(lastPreview).toContain("WS-B NEW");
    expect(lastPreview).not.toContain("WS-A OLD");
    const secondFrame = view.getByTitle("HTML 交互预览");
    expect(secondFrame).not.toBe(firstFrame);
  } finally {
    view.unmount();
    workspaceShell._projectActive(null);
    clearAllHtmlUdeSessions();
    open.mockRestore();
    close.mockRestore();
  }
});

it("DEF-R2-P1-03：canvas→split 不重建预览会话，并先 flush iframe 内联编辑", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession, getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "split-preview",
    scriptStatus: "static",
    inspectMode: "inspect",
    trustState: "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/split-preview/split.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const source =
    '<!doctype html><html><head><title>split</title></head><body><h1 id="h">原标题</h1></body></html>';
  clearHtmlUdeSession("split.html");
  edStore.reset();
  edStore.loadDoc("split.html", source, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="split.html" />);
  try {
    const frame = (await view.findByTitle("HTML 交互预览")) as HTMLIFrameElement;
    const sess = getHtmlUdeSession("split.html")!;
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", { data: { type: "binder-html:ready", v: sess.previewEpoch } }),
      ),
    );
    // 模拟画布内联直编提交（未被失焦强制触发，等待切视图 flush 保序）
    const heading = sess.parseMap.elements.find((el) => el.idAttr === "h")!;
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:commit_text",
            v: sess.previewEpoch,
            sid: heading.sid,
            textNodeIndex: 0,
            text: "[R2-HTML] 切换后保留",
          },
        }),
      ),
    );
    await waitFor(() =>
      expect(getHtmlUdeSession("split.html")!.source).toContain("[R2-HTML] 切换后保留"),
    );
    const postSpy = vi.spyOn(frame.contentWindow!, "postMessage");
    const openCallsBefore = open.mock.calls.length;

    fireEvent.click(view.getByRole("button", { name: "分屏源码" }));
    await waitFor(() => {
      const flush = postSpy.mock.calls
        .map((call) => call[0] as { patch?: { kind?: string; requestId?: string } })
        .find((message) => message?.patch?.kind === "flush_inline_edit");
      expect(flush).toBeTruthy();
    });
    const flushMessage = postSpy.mock.calls
      .map((call) => call[0] as { patch?: { kind?: string; requestId?: string } })
      .find((message) => message?.patch?.kind === "flush_inline_edit");
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:flush_ack",
            v: sess.previewEpoch,
            requestId: flushMessage?.patch?.requestId,
          },
        }),
      ),
    );
    await waitFor(() => expect(view.getByLabelText("HTML 分屏源码与结构定位")).toBeTruthy());
    expect(open.mock.calls.length).toBe(openCallsBefore);
    expect(view.getByTitle("HTML 交互预览")).toBe(frame);
    // 画布与 CodeMirror 6 同步保留新文本，预览会话未被重建
    expect(getHtmlUdeSession("split.html")!.source).toContain("[R2-HTML] 切换后保留");
    expect(String(view.container.querySelector(".cm-content")?.textContent ?? "")).toContain(
      "[R2-HTML] 切换后保留",
    );
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
  }
});

it("ED-HTML-2-1：热补丁同步推进预览基线，热补丁后切换视图重建使用最新真值", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession, getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "sync-preview",
    scriptStatus: "enabled",
    inspectMode: "run",
    trustState: "trusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/sync-preview/sync.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const source =
    '<!doctype html><html><head><title>同步</title></head><body><p id="lead">旧文案占位</p></body></html>';
  clearHtmlUdeSession("sync.html");
  edStore.reset();
  edStore.loadDoc("sync.html", source, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="sync.html" />);
  try {
    await view.findByTitle("HTML 交互预览");
    const sess = getHtmlUdeSession("sync.html")!;
    const lead = sess.parseMap.elements.find((el) => el.idAttr === "lead")!;
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:commit_text",
            v: sess.previewEpoch,
            sid: lead.sid,
            textNodeIndex: 0,
            text: "全新文案内容",
          },
        }),
      ),
    );
    await waitFor(() =>
      expect(getHtmlUdeSession("sync.html")!.source).toContain("全新文案内容"),
    );
    const opensAfterHotPatch = open.mock.calls.length;

    fireEvent.click(view.getByRole("button", { name: "纯源码" }));
    fireEvent.click(view.getByRole("button", { name: "画布" }));
    await waitFor(() => expect(open.mock.calls.length).toBeGreaterThan(opensAfterHotPatch));
    const lastPreview = String(open.mock.calls[open.mock.calls.length - 1]?.[1] ?? "");
    expect(lastPreview).toContain("全新文案内容");
    expect(lastPreview).not.toContain("旧文案占位");
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
  }
});

it("WP-HTML-UDE-CANVAS-02：独立宿主画布点选自动激活元素格式上下文页签、零重载热补丁、单真值保存与撤销重做及定格打印", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const ed = await import("../../services/edService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "preview-canvas-02",
    scriptStatus: "enabled",
    trustState: "trusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/preview-canvas-02/canvas.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const saveSpy = vi.spyOn(ed, "saveDocument").mockResolvedValue({ ok: true });

  const html =
    '<!DOCTYPE html><html><head><title>经营简报</title></head><body><h1 id="headline">Q3 经营简报</h1><p>核心指标稳步增长</p><script>window.__demo=1;</script></body></html>';
  edStore.loadDoc("canvas.html", html, 1, null, "html_file", "text");

  const view = render(<HtmlCanvasEditor path="canvas.html" />);
  try {
    const frame = await view.findByTitle("HTML 交互预览");
    await waitFor(() => expect(getHtmlUdeSession("canvas.html")?.trustState).toBe("trusted"));
    const openCallsBeforeHotPatch = open.mock.calls.length;

    // 1. 模拟沙箱画布点选消息（基于 previewEpoch 围栏），自动激活「元素格式」上下文页签并显示层级面包屑
    const session0 = getHtmlUdeSession("canvas.html")!;
    const h1 = session0.parseMap.elements.find((e) => e.idAttr === "headline")!;
    const pNode = session0.parseMap.elements.find((e) => e.tag === "p")!;
    const initialEpoch = session0.previewEpoch;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:select",
            v: initialEpoch,
            sid: h1.sid,
            tag: "h1",
            text: "Q3 经营简报",
          },
        }),
      );
    });
    expect(view.getByRole("tab", { name: "元素格式" }).getAttribute("aria-selected")).toBe("true");
    expect(view.getByRole("navigation", { name: "HTML 元素层级导航" })).toBeTruthy();

    // 2. 在「元素格式」页签改字 + 点选色板/字号预设，真值源码更新且不重载 iframe
    const textInput = view.getByLabelText("节点直编文本") as HTMLInputElement;
    fireEvent.change(textInput, { target: { value: "Q4 年度总览" } });
    fireEvent.click(view.getByRole("button", { name: "应用文本" }));
    fireEvent.click(view.getByRole("button", { name: "字色 翡翠绿" }));
    fireEvent.change(view.getByLabelText("字号预设"), { target: { value: "24px" } });
    expect(edStore.getSnapshot().loadedContent).toContain("Q4 年度总览");
    expect(edStore.getSnapshot().loadedContent).toContain("color: #0f766e");
    expect(edStore.getSnapshot().loadedContent).toContain("font-size: 24px");
    expect(edStore.getSnapshot().loadedContent).toContain("window.__demo=1;");
    expect(view.getByTitle("HTML 交互预览")).toBe(frame);
    expect(open).toHaveBeenCalledTimes(openCallsBeforeHotPatch);

    // 2.1 P0-1 回归验证：热补丁已使 docRevision 递增，但 previewEpoch 不变；二次点选与 ResizeObserver 高度上报仍必须生效
    expect(getHtmlUdeSession("canvas.html")!.docRevision).toBeGreaterThan(session0.docRevision);
    expect(getHtmlUdeSession("canvas.html")!.previewEpoch).toBe(initialEpoch);
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "binder-html:select", v: initialEpoch, sid: pNode.sid, tag: "p", text: "核心指标稳步增长" },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "binder-html:resize", v: initialEpoch, height: 1420 },
        }),
      );
    });
    expect(getHtmlUdeSession("canvas.html")?.selectedSid).toBe(pNode.sid);
    expect((view.getByTitle("HTML 交互预览") as HTMLIFrameElement).style.height).toBe("1452px");

    // PRV-IC-08：HTML 活动态注册 scope=html 命令；右键菜单迁移到统一 SurfaceContextMenu。
    const htmlCommands = await import("../../services/commandRegistry");
    expect(htmlCommands.getCommand("doc.save")?.scope).toBe("html");
    expect(htmlCommands.getCommand("edit.undo")?.scope).toBe("html");
    expect(htmlCommands.getCommand("editor.find")?.scope).toBe("html");
    // 保活不可见态：activePath 切到别的文档后，本实例的窗口级快捷键不得继续响应。
    edStore.loadDoc("other-canvas.html", "<html><body>other</body></html>", 2, null, "html_file", "text", { activate: false });
    act(() => {
      edStore.setActivePath("other-canvas.html");
    });
    await waitFor(() => {
      expect(edStore.getSnapshot().activePath).toBe("other-canvas.html");
    });
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    expect(saveSpy).not.toHaveBeenCalled();
    act(() => {
      edStore.setActivePath("canvas.html");
    });
    await waitFor(() => {
      expect(edStore.getSnapshot().activePath).toBe("canvas.html");
    });
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:context_menu",
            v: getHtmlUdeSession("canvas.html")!.previewEpoch,
            sid: pNode.sid,
            x: 30,
            y: 40,
          },
        }),
      );
    });
    expect(view.getByRole("menu", { name: "HTML 元素上下文菜单" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "编辑元素" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "复制节点" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "删除节点" })).toBeTruthy();
    fireEvent.mouseDown(view.getByRole("menuitem", { name: "复制选择器" }));
    await waitFor(() => {
      expect(view.queryByRole("menu", { name: "HTML 元素上下文菜单" })).toBeNull();
      expect(view.getByText(/已复制选择器：/)).toBeTruthy();
    });

    // IME 组合态下 ⌘S 不得触发保存。
    fireEvent.keyDown(window, { key: "s", metaKey: true, isComposing: true });
    expect(saveSpy).not.toHaveBeenCalled();

    // 3. 点击快速访问栏「保存」，确认直接写入更新后的唯一真值（不再被旧 TipTap 覆盖）
    fireEvent.click(view.getByTitle("保存当前 HTML 文档 (⌘S)"));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy.mock.calls[0]?.[0]).toContain("Q4 年度总览");

    // 4. 切回「开始」页签验证撤销/重做（撤销最后一次字号变更）、交互浏览与定格打印
    fireEvent.click(view.getByRole("tab", { name: "开始" }));
    fireEvent.click(view.getByRole("button", { name: "撤销" }));
    expect(edStore.getSnapshot().loadedContent).not.toContain("font-size: 24px");
    fireEvent.click(view.getByRole("button", { name: "重做" }));
    expect(edStore.getSnapshot().loadedContent).toContain("font-size: 24px");

    fireEvent.click(view.getByRole("button", { name: "交互浏览" }));
    expect(getHtmlUdeSession("canvas.html")?.interactionMode).toBe("browse");

    fireEvent.click(view.getByTitle("生成定宽动画定格打印快照"));
    const frozen = getHtmlUdeSession("canvas.html")?.lastFrozenPrintHtml ?? "";
    expect(frozen).toContain("animation-play-state: paused !important");
    expect(frozen).not.toContain("<script");
    expect(frozen).toContain("Q4 年度总览");
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
    saveSpy.mockRestore();
  }
});

// covers: BR-ED-DATA-010
it("ED-HTML-2-2：⌘F/⌘H 查找替换、无 token 主题注入 :root、A4/缩放与 Delete 删除", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession, getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "l3-preview",
    scriptStatus: "static",
    inspectMode: "inspect",
    trustState: "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/l3-preview/l3.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const source =
    '<!doctype html><html><head><title>L3</title></head><body><p id="a">旧词 与 旧词</p><p id="b">保留段落</p></body></html>';
  clearHtmlUdeSession("l3.html");
  edStore.reset();
  edStore.loadDoc("l3.html", source, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="l3.html" />);
  try {
    await view.findByTitle("HTML 交互预览");

    // A4 纸张与缩放
    fireEvent.click(view.getByRole("button", { name: "A4 纸张" }));
    const stage = view.container.querySelector(".ed-html-stage-frame") as HTMLElement;
    expect(stage.style.maxWidth).toBe("794px");
    fireEvent.click(view.getByRole("tab", { name: "视图" }));
    fireEvent.click(view.getByRole("button", { name: /放大/ }));
    expect(stage.style.zoom).toBe("1.1");
    fireEvent.click(view.getByRole("button", { name: /适应宽度/ }));
    expect(stage.style.zoom).toBe("1");

    // 查找 / 替换
    fireEvent.keyDown(window, { key: "f", metaKey: true });
    const findInput = view.getByLabelText("查找内容") as HTMLInputElement;
    fireEvent.change(findInput, { target: { value: "旧词" } });
    expect(view.getByLabelText("查找结果计数").textContent).toBe("1/2");
    fireEvent.keyDown(window, { key: "h", metaKey: true });
    fireEvent.change(view.getByLabelText("替换为"), { target: { value: "新词" } });
    fireEvent.click(view.getByLabelText("替换当前"));
    await waitFor(() => {
      const next = getHtmlUdeSession("l3.html")!.source;
      expect(next).toContain("新词");
      expect((next.match(/旧词/g) ?? []).length).toBe(1);
    });
    fireEvent.click(view.getByLabelText("关闭查找"));

    // 无 token 主题 → 注入 :root 并落盘
    fireEvent.click(view.getByRole("tab", { name: "设计" }));
    fireEvent.click(view.getByTitle("应用主题：暖纸人文"));
    await waitFor(() =>
      expect(getHtmlUdeSession("l3.html")!.source).toContain(":root { --bg:"),
    );

    // Delete 删除选中节点
    const sessionNow = getHtmlUdeSession("l3.html")!;
    const secondParagraph = sessionNow.parseMap.elements.find((el) => el.idAttr === "b");
    expect(secondParagraph).toBeDefined();
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "binder-html:select",
            v: sessionNow.previewEpoch,
            sid: secondParagraph!.sid,
            tag: "p",
            text: "保留段落",
          },
        }),
      ),
    );
    fireEvent.keyDown(window, { key: "Delete" });
    await waitFor(() =>
      expect(getHtmlUdeSession("l3.html")!.source).not.toContain("保留段落"),
    );
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
  }
});

it("ED-HTML-2-3：图片/链接走内联 Popover（零原生弹窗），定格打印渲染真实冻结快照", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { clearHtmlUdeSession, getHtmlUdeSession } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "export-preview",
    scriptStatus: "static",
    inspectMode: "inspect",
    trustState: "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/export-preview/export.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const source =
    '<!doctype html><html><head><title>导出</title></head><body><p id="lead">正文</p></body></html>';
  clearHtmlUdeSession("export.html");
  edStore.reset();
  edStore.loadDoc("export.html", source, 1, null, "html_file", "text");
  const view = render(<HtmlCanvasEditor path="export.html" />);
  try {
    await view.findByTitle("HTML 交互预览");

    fireEvent.click(view.getByRole("tab", { name: "插入" }));
    fireEvent.click(view.getByRole("button", { name: /插入图片/ }));
    const pathInput = view.getByLabelText("工作区相对路径") as HTMLInputElement;
    fireEvent.change(pathInput, { target: { value: "https://cdn.example.com/a.png" } });
    fireEvent.click(view.getByRole("button", { name: "应用图片" }));
    expect(view.getByRole("alert").textContent).toContain("相对路径");
    fireEvent.change(view.getByLabelText("工作区相对路径"), { target: { value: "./assets/a.png" } });
    fireEvent.click(view.getByRole("button", { name: "应用图片" }));
    await waitFor(() =>
      expect(getHtmlUdeSession("export.html")!.source).toContain('src="./assets/a.png"'),
    );

    fireEvent.click(view.getByRole("tab", { name: "开始" }));
    fireEvent.click(view.getByTitle("生成定宽动画定格打印快照"));
    const printFrame = view.getByTitle("HTML 定格打印快照") as HTMLIFrameElement;
    expect(String(printFrame.getAttribute("srcdoc") ?? "")).toContain(
      "animation-play-state: paused",
    );
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
  }
});

it("WP-HTML-UDE-OFFICE-04：独立宿主原生 Ribbon 支持设计切主题、插入微组件与安全隔离演播模式翻页", async () => {
  const { HtmlCanvasEditor } = await import("./HtmlCanvasEditor");
  const { buildHtmlDocumentSkeleton } = await import("../../htmlUde");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "preview-office-04",
    scriptStatus: "static",
    trustState: "untrusted",
    integrity: { ok: true, truncated: false, digestMismatch: false },
    url: "binder-preview://localhost/preview-office-04/deck.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();

  const deckHtml = buildHtmlDocumentSkeleton("deck", "季度述职", "executive");
  edStore.loadDoc("deck.html", deckHtml, 1, null, "html_file", "text");

  const view = render(<HtmlCanvasEditor path="deck.html" />);
  try {
    await view.findByRole("toolbar", { name: "HTML 功能区工具栏" });

    // 1. 切至「设计」页签，热切主题风格（商务汇报 -> 暖纸人文）
    fireEvent.click(view.getByRole("tab", { name: "设计" }));
    fireEvent.click(view.getByTitle("应用主题：暖纸人文"));
    expect(edStore.getSnapshot().loadedContent).toContain("--accent: #b45309");

    // 2. 切至「插入」页签，插入离线微组件（测算对比表）
    fireEvent.click(view.getByRole("tab", { name: "插入" }));
    fireEvent.click(view.getByTitle(/插入 测算对比表/));
    expect(edStore.getSnapshot().loadedContent).toContain('data-binder-component="calc-table"');

    // 3. 切回「开始」页签打开演播模式，验证隔离 sandbox="" 切片渲染与翻页/退出
    fireEvent.click(view.getByRole("tab", { name: "开始" }));
    fireEvent.click(view.getByTitle("进入章节演播模式"));
    expect(view.getByRole("dialog", { name: "HTML 章节演播模式" })).toBeTruthy();
    expect(view.getByText(/季度述职（1 \/ 3）/)).toBeTruthy();
    expect(view.getByTitle("演播页 1").getAttribute("sandbox")).toBe("");
    fireEvent.click(view.getByRole("button", { name: "下一页" }));
    expect(view.getByText(/核心经营指标（2 \/ 3）/)).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "退出演播" }));
    expect(view.queryByRole("dialog", { name: "HTML 章节演播模式" })).toBeNull();
  } finally {
    view.unmount();
    open.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-SYS-DATA-012
it("FORMAT-CATALOG-01：html_file 会话不被隐藏的 TipTap 装载（无第二份投影），rich_doc 会话正常装载", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  edStore.reset();
  clearActiveEditorBinding();
  edStore.loadDoc("page.html", "<p>HTML 源码标记</p>", 1, null, "html_file", "text");
  const view = render(<DocumentEditor />);
  try {
    const surface = await waitFor(() => {
      const el = view.container.querySelector(".ProseMirror");
      expect(el).toBeTruthy();
      return el as HTMLElement;
    });
    // 非 rich_doc 会话不得被装载：既不加内容，也不建立编辑器绑定。
    expect(surface.textContent ?? "").not.toContain("HTML 源码标记");
    expect(getActiveEditorBinding()).toBeNull();

    // 正向对照：rich_doc 会话仍由本编辑器装载（同一编辑器实例切换会话）。
    act(() => {
      edStore.loadDoc("notes.md", "<p>Markdown 正文标记</p>", 2, null, "markdown", "html");
    });
    await waitFor(() => {
      expect(view.container.querySelector(".ProseMirror")?.textContent ?? "").toContain("Markdown 正文标记");
    });
  } finally {
    view.unmount();
    edStore.reset();
    clearActiveEditorBinding();
  }
});

// covers: BR-ED-DATA-013
it("PLAIN-TEXT-HOST-01：纯文本换行/制表符/行尾在磁盘与编辑视图往返中逐字保持", async () => {
  const { detectLineEnding, toDiskText, toEditorText } = await import("./PlainTextEditor");
  const disk = "\uFEFF{\r\n\t\"a\": 1\r\n}\r\n";
  expect(detectLineEnding(disk)).toBe("\r\n");
  expect(toEditorText(disk)).toBe("\uFEFF{\n\t\"a\": 1\n}\n");
  expect(toDiskText(toEditorText(disk), "\r\n")).toBe(disk);
  expect(toDiskText("a\nb\n", "\n")).toBe("a\nb\n");
  expect(detectLineEnding("a\nb\n")).toBe("\n");
  expect(detectLineEnding("a\rb\r")).toBe("\r");
  // 无换行文本默认 LF；空文本不产生额外换行
  expect(detectLineEnding("single")).toBe("\n");
  expect(toDiskText("", "\r\n")).toBe("");
});

// covers: BR-ED-DATA-013
it("PLAIN-TEXT-HOST-01：.txt 由 CodeMirror 宿主装载，编辑写回保持 CRLF 并置脏", async () => {
  const { PlainTextEditor, isPlainTextTooLarge, PLAIN_TEXT_MAX_CHARS } = await import("./PlainTextEditor");
  const { EditorView } = await import("@codemirror/view");
  const { undo } = await import("@codemirror/commands");
  expect(isPlainTextTooLarge(PLAIN_TEXT_MAX_CHARS)).toBe(false);
  expect(isPlainTextTooLarge(PLAIN_TEXT_MAX_CHARS + 1)).toBe(true);
  expect(isPlainTextTooLarge("")).toBe(false);
  // jsdom 未实现 Range.getClientRects；CodeMirror 的异步 measure 会因此抛出未处理错误。
  const rangeProto = document.createRange().constructor.prototype as { getClientRects?: () => unknown };
  const originalGetClientRects = rangeProto.getClientRects;
  rangeProto.getClientRects = () => [] as unknown;
  edStore.reset();
  const path = "notes/plain.txt";
  edStore.loadDoc(path, "第一行\r\n\t第二行\r\n", 1, null, "text", "text");
  let firstUnmounted = false;
  const view = render(
    <div data-plain-text-keepalive={path}>
      <PlainTextEditor path={path} />
    </div>,
  );
  try {
    const content = await waitFor(() => {
      const el = view.container.querySelector(".cm-content") as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    expect(content.textContent).toContain("第一行");
    const cm = EditorView.findFromDOM(view.container.querySelector(".cm-editor") as HTMLElement);
    expect(cm).not.toBeNull();

    // PRV-IC-08：纯文本活动态注册 scope=plaintext 命令，右键通过 SurfaceContextMenu 暴露真实动作。
    const commandRegistry = await import("../../services/commandRegistry");
    expect(commandRegistry.getCommand("doc.save")?.scope).toBe("plaintext");
    expect(commandRegistry.getCommand("edit.undo")?.scope).toBe("plaintext");
    expect(commandRegistry.getCommand("editor.find")?.scope).toBe("plaintext");
    const pte = view.container.querySelector(".pte-editor") as HTMLElement;
    fireEvent.contextMenu(pte, { clientX: 5, clientY: 6 });
    expect(view.getByRole("menuitem", { name: "保存" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "撤销" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "重做" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "全选" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "查找" })).toBeTruthy();
    fireEvent.mouseDown(view.getByRole("menuitem", { name: "全选" }));
    await waitFor(() => {
      expect(cm!.state.selection.main.from).toBe(0);
      expect(cm!.state.selection.main.to).toBe(cm!.state.doc.length);
    });
    fireEvent.contextMenu(pte, { clientX: 5, clientY: 6 });
    expect(view.getByRole("menuitem", { name: "剪切" })).toBeTruthy();
    expect(view.getByRole("menuitem", { name: "复制" })).toBeTruthy();
    fireEvent.mouseDown(view.getByRole("menuitem", { name: "查找" }));
    await waitFor(() => {
      expect(view.container.querySelector(".cm-search")).toBeTruthy();
    });
    const edService = await import("../../services/edService");
    const saveSpy = vi.spyOn(edService, "saveDocument").mockResolvedValue({ ok: true });
    fireEvent.contextMenu(pte, { clientX: 5, clientY: 6 });
    fireEvent.mouseDown(view.getByRole("menuitem", { name: "保存" }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith("第一行\r\n\t第二行\r\n", false);
    });
    saveSpy.mockRestore();
    act(() => {
      cm!.dispatch({ selection: { anchor: 0 } });
    });

    // 组合态生命周期：compositionstart/update/end 不丢文本；组合中 dispatch 仍逐字写回且保持 CRLF。
    act(() => {
      cm!.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "拼" }));
      cm!.contentDOM.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "拼" }));
    });
    const composingBase = cm!.state.doc.toString();
    act(() => {
      cm!.dispatch({ changes: { from: 0, insert: "X" } });
    });
    await waitFor(() => {
      expect(edStore.getSnapshot().sessions[path]?.tabState).toBe("dirty");
    });
    expect(cm!.state.doc.toString()).toBe("X第一行\n\t第二行\n");
    await waitFor(() => {
      expect(edStore.getSnapshot().sessions[path]?.content).toBe("X第一行\r\n\t第二行\r\n");
    });
    act(() => {
      cm!.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "X" }));
    });
    expect(cm!.composing).toBe(false);
    expect(cm!.state.doc.toString()).not.toBe(composingBase);

    // 撤销栈：undo 回退到磁盘原文，并按原 CRLF 写回会话。
    act(() => {
      undo(cm!);
    });
    await waitFor(() => {
      expect(edStore.getSnapshot().sessions[path]?.content).toBe("第一行\r\n\t第二行\r\n");
    });
    expect(cm!.state.doc.toString()).toBe("第一行\n\t第二行\n");

    // 行级定位：plain_text Diff 适配器按 text_line 精确选中第 2 行。
    const { getDiffHostAdapter } = await import("../../diffCore/hostRegistry");
    const adapter = getDiffHostAdapter("plain_text");
    expect(adapter).not.toBeNull();
    const located = await adapter!.locate(path, { kind: "text_line", startLine: 2, endLine: 2 });
    expect(located.status).toBe("located");
    expect(cm!.state.doc.lineAt(cm!.state.selection.main.from).number).toBe(2);

    // 保活容器隐藏（不卸载）不销毁 CodeMirror 实例，撤销栈与文档保持。
    const before = cm!.state.doc.toString();
    view.rerender(
      <div data-plain-text-keepalive={path} style={{ display: "none" }}>
        <PlainTextEditor path={path} />
      </div>,
    );
    expect(EditorView.findFromDOM(view.container.querySelector(".cm-editor") as HTMLElement)).toBe(cm);
    expect(cm!.state.doc.toString()).toBe(before);

    // diffCore 块级回滚：只恢复 text_line 目标行，保留目标区间之外的当前编辑。
    act(() => {
      cm!.dispatch({ changes: { from: 0, to: cm!.state.doc.length, insert: "USER1\nUSER2\n" } });
    });
    const { getDiffHostAdapter: getPlainDiffHostAdapter } = await import("../../diffCore/hostRegistry");
    const plainAdapter = getPlainDiffHostAdapter("plain_text");
    expect(plainAdapter?.rollbackBlockDraft).toBeTruthy();
    expect(plainAdapter!.rollbackBlockDraft!(path, "BASE1\r\nBASE2\r\n", {
      kind: "text_line",
      startLine: 1,
      endLine: 1,
    })).toEqual({ ok: true });
    expect(cm!.state.doc.toString()).toBe("BASE1\nUSER2\n");
    await waitFor(() => {
      expect(edStore.getSnapshot().sessions[path]?.content).toBe("BASE1\r\nUSER2\r\n");
    });
    const { rollbackDiffDraft } = await import("../../diffCore");
    const blockDiff = {
      diffId: "diff-block-1",
      relPath: path,
      patchKind: "replace_block",
      state: "pending",
      draftApplied: true,
      anchor: { kind: "text_line", startLine: 1, endLine: 1 },
    } as never;
    expect(rollbackDiffDraft(blockDiff, "BASE1\r\nBASE2\r\n")).toMatchObject({ ok: true, scope: "block" });

    // 多实例保活：同一时刻挂载 A（活动）与 B（隐藏）时，全局保存/绑定/Diff 句柄必须只归活动实例，
    // 否则隐藏 Tab 会以自身正文覆盖活动文档，或让 Diff 定位落到错误实例。
    view.unmount();
    firstUnmounted = true;
    edStore.reset();
    const keepA = "notes/keepalive-a.txt";
    const keepB = "notes/keepalive-b.txt";
    edStore.loadDoc(keepA, "AAA\r\n", 1, null, "text", "text");
    edStore.loadDoc(keepB, "BBB\r\n", 2, null, "text", "text", { activate: false });
    const pair = render(
      <div>
        <div data-plain-text-keepalive={keepA}>
          <PlainTextEditor path={keepA} />
        </div>
        <div data-plain-text-keepalive={keepB} style={{ display: "none" }}>
          <PlainTextEditor path={keepB} />
        </div>
      </div>,
    );
    try {
      await waitFor(() => {
        expect(pair.container.querySelectorAll(".cm-content").length).toBe(2);
      });
      const { getActiveEditorBinding, triggerActiveSave } = await import("../../services/edLocate");
      const edService = await import("../../services/edService");
      const saveSpy = vi.spyOn(edService, "saveDocument").mockResolvedValue({ ok: true });
      await waitFor(() => {
        expect(getActiveEditorBinding()?.relPath).toBe(keepA);
      });
      await triggerActiveSave();
      expect(saveSpy).toHaveBeenCalledWith("AAA\r\n", false);
      saveSpy.mockClear();
      act(() => {
        edStore.setActivePath(keepB);
      });
      await waitFor(() => {
        expect(getActiveEditorBinding()?.relPath).toBe(keepB);
      });
      await triggerActiveSave();
      expect(saveSpy).toHaveBeenCalledWith("BBB\r\n", false);
      const { getDiffHostAdapter } = await import("../../diffCore/hostRegistry");
      const located = await getDiffHostAdapter("plain_text")!.locate(keepB, {
        kind: "text_line",
        startLine: 1,
        endLine: 1,
      });
      expect(located.status).toBe("located");
      saveSpy.mockRestore();
    } finally {
      pair.unmount();
    }
  } finally {
    if (!firstUnmounted) view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 80));
    if (originalGetClientRects) rangeProto.getClientRects = originalGetClientRects;
    else delete rangeProto.getClientRects;
    edStore.reset();
  }
});

// covers: BR-ED-DATA-013
it("PLAIN-TEXT-HOST-01：代码/配置文件按扩展名懒加载语法高亮，纯文本保持无语言包", async () => {
  const { loadPlainTextLanguage } = await import("./PlainTextEditor");
  for (const path of ["a.json", "a.yaml", "a.yml", "a.xml", "a.css", "a.js", "a.ts", "a.py", "a.sql"]) {
    expect(await loadPlainTextLanguage(path), path).toBeTruthy();
  }
  expect(await loadPlainTextLanguage("a.txt")).toBeNull();
  expect(await loadPlainTextLanguage("a.unknown")).toBeNull();
});
