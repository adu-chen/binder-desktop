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
import { DOC_REF_MIME, SELECTION_REF_MIME, registerEditor } from "../../services/edLocate";
import { buildEditorExtensions } from "./extensions";
import { resetEditorHistory } from "./HtmlFileEditor";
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
it("独立 HTML 分出 Canvas 外的正文，并只写回原始文本区间", async () => {
  const { inspectHtmlSource, patchHtmlSource } = await import("./htmlSourceCodec");
  const source = '<!doctype html>\r\n<html><head><title>原始页面</title><style>canvas{color:red}</style></head><body><h1>原题 &amp; ☀</h1><canvas id="game"></canvas><button>重来</button><small>请用 <strong>方向键</strong>。</small><script>const s="<h1>脚本</h1>";</script></body></html>';
  const model = inspectHtmlSource(source);
  expect(model.before.map(block => block.tag)).toEqual(["h1"]);
  expect(model.after.map(block => block.tag)).toEqual(["small"]);
  expect(model.after[0].fields.map(field => [field.value, field.styles])).toEqual([
    ["请用 ", []], ["方向键", ["strong"]], ["。", []],
  ]);
  expect(model.preview).toContain("<template data-binder-preview-prose></template>");
  expect(model.preview).not.toContain("原题");
  expect(model.preview).not.toContain("请用");
  expect(model.preview).toContain('<canvas id="game"></canvas><button>重来</button>');
  const title = model.before[0].fields[0];
  const instructions = model.after[0].fields[0];
  const saved = patchHtmlSource(source, [title, instructions], {
    [title.start]: "夜间 <迷宫>",
    [instructions.start]: "操作 ",
  });
  expect(saved).toBe(source.replace("原题 &amp; ☀", "夜间 &lt;迷宫&gt;").replace("请用 ", "操作 "));
  const reopened = inspectHtmlSource(saved);
  expect(reopened.before[0].fields[0].value).toBe("夜间 <迷宫>");
  expect(reopened.after[0].fields[1].styles).toEqual(["strong"]);
});

// covers: BR-ED-DATA-010
it("复杂的交互页面保持全页运行，简单静态 HTML 仍提供可编辑正文", async () => {
  const { inspectHtmlSource } = await import("./htmlSourceCodec");
  const complex = '<header><h1>应用</h1></header><section><canvas></canvas></section><script>init()</script>';
  expect(inspectHtmlSource(complex)).toEqual({ before: [], after: [], preview: complex });
  const simple = inspectHtmlSource("<p>第一段</p><p>第二段</p>");
  expect(simple.before.map(block => block.fields[0].value)).toEqual(["第一段", "第二段"]);
  expect(simple.preview).toBeNull();
});

// covers: BR-ED-DATA-010, BR-PRV-DATA-004
it("HTML 正文输入和保存沿用正在运行的 iframe，写回完整 HTML", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  const { getActiveEditor, getActiveDocumentContent } = await import("../../services/edLocate");
  const prv = await import("../../services/prvService");
  const ed = await import("../../services/edService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({ id: "preview-id", scriptStatus: "enabled", url: "binder-preview://localhost/preview-id/index.html" });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const save = vi.spyOn(ed, "saveDocument").mockResolvedValue({ ok: true });
  const source = '<!doctype html><html><head><title>验收</title></head><body><h1>原题</h1><canvas></canvas><small>玩法说明</small><script>animate()</script></body></html>';
  edStore.loadDoc("index.html", source, 1, null, "html_file", "text");
  // WebKit exposes caret range geometry. JSDOM omits both layout APIs.
  const rangeRects = Range.prototype.getClientRects;
  const rangeBounds = Range.prototype.getBoundingClientRect;
  Range.prototype.getClientRects = () => document.body.getClientRects();
  Range.prototype.getBoundingClientRect = () => document.body.getBoundingClientRect();
  const view = render(<DocumentEditor />);
  try {
    await waitFor(() => expect(view.getByTitle("HTML 交互预览")).toBeTruthy());
    const block = view.getByTitle("HTML 交互预览").closest(".ed-html-preview")!;
    expect(block.querySelector("header, button")).toBeNull();
    fireEvent.click(view.getByText("视图", { selector: '[role="tab"]' }));
    expect(view.getByTitle("停止预览")).toBeTruthy();
    await waitFor(() => expect(view.getByTitle("HTML 交互预览").getAttribute("sandbox")).toBe("allow-scripts"));
    const frame = view.getByTitle("HTML 交互预览");
    const editor = getActiveEditor()!;
    const atomPos = editor.state.doc.firstChild!.nodeSize;
    act(() => { editor.commands.deleteRange({ from: atomPos, to: atomPos + 1 }); });
    expect(editor.state.doc.nodeAt(atomPos)?.type.name).toBe("htmlFilePreview");
    act(() => { editor.chain().setTextSelection({ from: 1, to: 3 }).insertContent("夜间 <迷宫>").run(); });
    expect(edStore.getSnapshot().loadedContent).toBe(source.replace("原题", "夜间 &lt;迷宫&gt;"));
    act(() => { editor.commands.setTextSelection({ from: 1, to: 3 }); });
    fireEvent.click(view.getByText("开始", { exact: true }));
    fireEvent.click(view.getByTitle("加粗 ⌘B"));
    act(() => { editor.chain().setTextSelection(editor.state.doc.content.size - 1).splitBlock().insertContent("新增一段").run(); });
    fireEvent.click(view.getByTitle("保存当前文档"));
    const saved = edStore.getSnapshot().loadedContent!;
    await waitFor(() => expect(save).toHaveBeenCalledWith(saved, false));
    expect(saved).toContain("<strong>夜间</strong>");
    expect(saved).toContain("<small>玩法说明</small><p>新增一段</p>");
    expect(saved).toContain("<script>animate()</script>");
    expect(view.getByTitle("HTML 交互预览")).toBe(frame);
    expect(open).toHaveBeenCalledTimes(1);
    expect(getActiveDocumentContent("html_file", "text")).toBe(saved);
    act(() => { edStore.loadDoc("index.html", saved, 2, null, "html_file", "text"); });
    await waitFor(() => expect(editor.getHTML()).toContain("<strong>夜间</strong>"));
    expect(editor.state.doc.lastChild?.textContent).toBe("新增一段");
    await waitFor(() => expect(view.getByTitle("HTML 交互预览").getAttribute("sandbox")).toBe("allow-scripts"));
    fireEvent.click(view.getByText("视图", { selector: '[role="tab"]' }));
    fireEvent.click(view.getByTitle("停止预览"));
    await waitFor(() => expect(view.queryByTitle("HTML 交互预览")).toBeNull());
    expect(close).toHaveBeenCalledWith("preview-id");
    fireEvent.click(view.getByTitle("恢复预览"));
    const resumed = await view.findByTitle("HTML 交互预览");
    fireEvent.click(view.getByTitle("重新加载 HTML 预览"));
    await waitFor(() => expect(view.getByTitle("HTML 交互预览")).not.toBe(resumed));
    fireEvent.click(view.getByTitle("切换到 HTML 源码视图"));
    const textarea = view.getByRole("textbox", { name: "HTML 源码" });
    expect((textarea as HTMLTextAreaElement).value).toBe(saved);
    const edited = saved.replace("新增一段", "源码修改");
    fireEvent.change(textarea, { target: { value: edited } });
    fireEvent.click(view.getByTitle("保存当前文档"));
    await waitFor(() => expect(save).toHaveBeenCalledWith(edited));
    fireEvent.click(view.getByTitle("切换到富文本视图"));
    await waitFor(() => expect(view.getByTitle("HTML 交互预览")).toBeTruthy());
    expect(editor.state.doc.lastChild?.textContent).toBe("源码修改");
    expect(editor.getHTML()).toContain("<strong>夜间</strong>");
    expect(view.getByTitle("HTML 交互预览").getAttribute("sandbox")).toBe("allow-scripts");
  } finally {
    view.unmount();
    Range.prototype.getClientRects = rangeRects;
    Range.prototype.getBoundingClientRect = rangeBounds;
    save.mockRestore();
    open.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-ED-DATA-010, BR-CORE-STATE-001, BR-DE-STATE-001
it("新建 HTML 文档的 replace_document 初始内容自动完成草稿预览并支持回滚，不卡在 queued", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  const { applyEditOps, getActiveDocumentContent } = await import("../../services/edLocate");
  const { deStore } = await import("../../store/deStore");
  const prv = await import("../../services/prvService");
  const open = vi.spyOn(prv, "openHtmlPreview").mockResolvedValue({
    id: "preview-create-id",
    scriptStatus: "enabled",
    url: "binder-preview://localhost/preview-create-id/new.html",
  });
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
  const initialHtml = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>body{color:#111}</style></head><body><h1>黎曼猜想</h1><canvas></canvas><script>draw()</script></body></html>';
  deStore.reset();
  edStore.loadDoc("new.html", "", 1, null, "html_file", "text");
  const rangeRects = Range.prototype.getClientRects;
  const rangeBounds = Range.prototype.getBoundingClientRect;
  Range.prototype.getClientRects = () => document.body.getClientRects();
  Range.prototype.getBoundingClientRect = () => document.body.getBoundingClientRect();
  const view = render(<DocumentEditor />);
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
    expect(edStore.getSnapshot().loadedContent).toBe(initialHtml);
    expect(getActiveDocumentContent("html_file", "text")).toBe(initialHtml);
    await waitFor(() => expect(view.getByTitle("HTML 交互预览")).toBeTruthy());

    // 拒绝回滚同样经 replace_document 恢复空源码投影，不破坏 html_file 绑定
    act(() => {
      const rolled = applyEditOps([{ op: "replace_document", content: "", format: "html_file", contentFormat: "text" }]);
      expect(rolled).toEqual({ ok: true });
    });
    expect(edStore.getSnapshot().loadedContent).toBe("");
    expect(getActiveDocumentContent("html_file", "text")).toBe("");
  } finally {
    view.unmount();
    deStore.reset();
    Range.prototype.getClientRects = rangeRects;
    Range.prototype.getBoundingClientRect = rangeBounds;
    open.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-ED-DATA-010, BR-PRV-DATA-004
it("含外层 div 包装与多张穿插 SVG 图块的独立 HTML 可分段混排编辑并无损写回", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  const { getActiveEditor, getActiveDocumentContent } = await import("../../services/edLocate");
  const { inspectHtmlSource } = await import("./htmlSourceCodec");
  const prv = await import("../../services/prvService");
  let seq = 0;
  const open = vi.spyOn(prv, "openHtmlPreview").mockImplementation(async () => ({
    id: `preview-multi-${++seq}`,
    scriptStatus: "enabled",
    url: `binder-preview://localhost/preview-multi-${seq}/article.html`,
  }));
  const close = vi.spyOn(prv, "closeEmbeddedComponent").mockResolvedValue();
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

  const inspected = inspectHtmlSource(source);
  expect("islands" in inspected && inspected.islands?.length).toBe(2);
  expect("proseGroups" in inspected && inspected.proseGroups?.map((g) => g.map((b) => b.tag))).toEqual([
    ["h1", "p"],
    ["h2", "p"],
    ["blockquote"],
  ]);

  edStore.loadDoc("article.html", source, 1, null, "html_file", "text");
  const rangeRects = Range.prototype.getClientRects;
  const rangeBounds = Range.prototype.getBoundingClientRect;
  Range.prototype.getClientRects = () => document.body.getClientRects();
  Range.prototype.getBoundingClientRect = () => document.body.getBoundingClientRect();
  const view = render(<DocumentEditor />);
  try {
    await waitFor(() => expect(view.getAllByTitle("HTML 交互预览")).toHaveLength(2));
    expect(view.queryByText(/此页面整体运行/)).toBeNull();
    const editor = getActiveEditor()!;
    // 修改两张图之间夹着的正文段落
    let midPos = -1;
    let midSize = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent === "中间正文") {
        midPos = pos;
        midSize = node.nodeSize;
      }
    });
    expect(midPos).toBeGreaterThan(0);
    act(() => {
      editor.chain().setTextSelection({ from: midPos + 1, to: midPos + midSize - 1 }).insertContent("修改后的中间正文").run();
    });
    const updated = getActiveDocumentContent("html_file", "text")!;
    expect(updated).toContain("<p>修改后的中间正文</p>");
    expect(updated).toContain('<div class="wrap">');
    expect(updated).toContain("<figcaption>图一</figcaption>");
    expect(updated).toContain("<figcaption>图二</figcaption>");
  } finally {
    view.unmount();
    Range.prototype.getClientRects = rangeRects;
    Range.prototype.getBoundingClientRect = rangeBounds;
    open.mockRestore();
    close.mockRestore();
  }
});

// covers: BR-ED-DATA-012
it("新打开的流式文档首次取编辑区宽度并固定，编辑区 resize 不会再次改宽", async () => {
  const { Editor: DocumentEditor } = await import("./Editor");
  localStorage.clear();
  edStore.reset();
  edStore.loadDoc("auto-fit.txt", "第一行\n第二行", 1, null, "text", "text");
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
      const prefs = JSON.parse(localStorage.getItem("binder.ed.viewprefs.auto-fit.txt") ?? "null");
      expect(prefs).toMatchObject({ contentWidth: 960, fitInitialized: true });
    });
    editorWidth = 1180;
    act(() => window.dispatchEvent(new Event("resize")));
    expect(JSON.parse(localStorage.getItem("binder.ed.viewprefs.auto-fit.txt")!)).toMatchObject({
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
  const path = `restore-${Math.random()}.txt`;
  localStorage.clear();
  edViewPrefsStore.setZoom(path, 1.15);
  edViewPrefsStore.setScrollTop(path, 8400);
  edStore.reset();
  edStore.loadDoc(path, "恢复阅读位置", 1, null, "text", "text");
  const view = render(<DocumentEditor />);
  try {
    await waitFor(() => {
      expect(view.container.querySelector(".editor-paper")?.scrollTop).toBe(8400);
    });
    expect(edStore.getSnapshot().tabState).toBe("saved");
    expect(edViewPrefsStore.getPrefs(path).zoom).toBe(1.15);
  } finally {
    view.unmount();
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
  edStore.reset();
  // 1. 常规 Markdown（contentFormat=html）：切源码修改后 tabState 必须转 dirty
  edStore.loadDoc("notes.md", "<p>初始正文</p>", 1, null, "markdown", "html", {
    markdownSource: "初始正文",
  });
  edStore.setSourceView("notes.md", true);
  const view = render(<DocumentEditor />);
  try {
    const textarea = await waitFor(() =>
      view.getByLabelText("Markdown 源码编辑区") as HTMLTextAreaElement,
    );
    expect(edStore.getSnapshot().tabState).toBe("saved");
    fireEvent.change(textarea, { target: { value: "初始正文\n\n新增源码段落" } });
    expect(edStore.getSnapshot().tabState).toBe("dirty");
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
    const textarea2 = await waitFor(() =>
      view2.getByLabelText("Markdown 源码编辑区") as HTMLTextAreaElement,
    );
    fireEvent.change(textarea2, { target: { value: `${protectedMd}\n追加源码` } });
    expect(edStore.getSnapshot().tabState).toBe("dirty");
    expect(textarea2.value).toContain("追加源码");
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
  } finally {
    editor.destroy();
  }
});
