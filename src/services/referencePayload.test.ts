import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modelStore, resolveVisionSupport, type ModelOption } from "../store/modelStore";
import {
  DRAG_SESSION_MIME,
  TEXT_MARKER,
  clearDragSessions,
  resolveReferenceDrag,
  startReferenceDrag,
} from "./referenceDrag";
import {
  LONG_TEXT_REF_THRESHOLD,
  REFERENCE_MIME,
  coerceReferencePayload,
  dataTransferHasAnyType,
  dataTransferHasType,
  fileNameFromFileUrl,
  isImageFile,
  isImageFileName,
  makeMemoryReference,
  makeReferenceToken,
  promptTextFromParts,
  readReferencePayloadData,
  referenceFromPlainTextPaste,
  referenceKey,
  referenceLabel,
  registerReferenceInsertHandler,
  requestReferenceInsert,
  writeReferencePayloadData,
  type ReferencePayload,
} from "./referencePayload";

function dataTransfer(values: Record<string, string> = {}) {
  const types = Object.keys(values);
  return {
    types,
    getData(type: string) {
      return values[type] ?? "";
    },
    setData(type: string, value: string) {
      values[type] = value;
      if (!types.includes(type)) types.push(type);
    },
  };
}

describe("referencePayload", () => {
  // covers: BR-REF-DATA-003
  // ReferencePayload 八类输入来源必须归一并可校验。
  it("validates all supported payload kinds", () => {
    const payloads: ReferencePayload[] = [
      { kind: "doc", relPath: "notes/a.md" },
      { kind: "selection", relPath: "notes/a.md", blockId: "block-1", start: 1, end: 4, text: "abcd" },
      { kind: "session", sessionId: "s1", title: "会话", messages: [{ role: "user", content: "hello" }] },
      { kind: "memory", entryId: "m1", content: "remember this" },
      { kind: "knowledge", entryId: "k1", content: "fact", sourceRef: "src" },
      { kind: "template", templateId: "t1", name: "周报", content: "template body" },
      { kind: "url", url: "https://example.com/a" },
      { kind: "long_text", text: "x".repeat(600), charCount: 600 },
    ];

    for (const payload of payloads) {
      expect(coerceReferencePayload(payload)).toEqual(payload);
      expect(referenceKey(payload)).toContain(payload.kind);
    }
  });

  // covers: BR-REF-DATA-003
  // DataTransfer 使用统一 MIME 在拖拽/粘贴边界传递 ReferencePayload。
  it("round-trips payloads through DataTransfer MIME", () => {
    const dt = dataTransfer();
    const payload: ReferencePayload = { kind: "doc", relPath: "docs/a.md" };

    writeReferencePayloadData(dt, payload);

    expect(dt.getData(REFERENCE_MIME)).toContain("docs/a.md");
    expect(readReferencePayloadData(dt)).toEqual(payload);
  });

  // covers: BR-REF-DATA-003
  // WebView 可能以 DOMStringList/array-like 暴露 DataTransfer.types，识别逻辑不得只依赖数组 includes。
  it("detects transfer MIME types across array and DOMStringList-like shapes", () => {
    expect(dataTransferHasType(dataTransfer({ [REFERENCE_MIME]: "x" }), REFERENCE_MIME)).toBe(true);
    expect(
      dataTransferHasType(
        {
          types: {
            contains: (value: string) => value === REFERENCE_MIME,
          },
        },
        REFERENCE_MIME,
      ),
    ).toBe(true);
    expect(
      dataTransferHasAnyType(
        {
          types: {
            length: 2,
            item: (index: number) => (index === 1 ? "text/uri-list" : "text/plain"),
          },
        },
        [REFERENCE_MIME, "text/uri-list"],
      ),
    ).toBe(true);
  });

  // covers: BR-REF-DATA-003
  // URL 与超过阈值的外部纯文本进入引用通道；普通短文本仍作为正文输入。
  it("classifies URL and long external paste without catching short text", () => {
    expect(referenceFromPlainTextPaste("https://example.com/page")).toEqual({
      kind: "url",
      url: "https://example.com/page",
    });
    expect(referenceFromPlainTextPaste("short plain text")).toBeNull();

    const long = "a".repeat(LONG_TEXT_REF_THRESHOLD + 1);
    expect(referenceFromPlainTextPaste(long)).toEqual({
      kind: "long_text",
      text: long,
      charCount: long.length,
    });

    const multiLineLong = `产品需求评审纪要\n${"详细内容说明段落。".repeat(80)}`;
    const token = makeReferenceToken({
      kind: "long_text",
      text: multiLineLong,
      charCount: multiLineLong.length,
    });
    expect(token.label).toContain("长文本「产品需求评审纪要」");
    expect(token.label).toContain(`${multiLineLong.length}字`);
    expect(token.label).toContain("2行");
  });

  // covers: BR-REF-DATA-004
  // ReferenceToken 在发送序列化时保留输入流内标签位置。
  it("serializes reference tokens as inline prompt markers", () => {
    const token = makeReferenceToken({ kind: "doc", relPath: "notes/a.md" });

    expect(
      promptTextFromParts([
        { type: "text", text: "请总结 " },
        { type: "reference", ...token },
      ]),
    ).toBe("请总结 [引用:notes/a.md]");
  });

  // covers: BR-REF-DATA-003
  // file 类型（F5）：coerce/label/key 归一，MIME roundtrip；file:// 文本识别且普通文本不误判。
  it("normalizes file reference payloads and file:// plain text", () => {
    const file: ReferencePayload = { kind: "file", name: "report.pdf", size: 1024 };
    expect(coerceReferencePayload(file)).toEqual(file);
    expect(referenceLabel(file)).toBe("文件 report.pdf");
    expect(referenceKey(file)).toContain("file:report.pdf");

    const dt = dataTransfer();
    writeReferencePayloadData(dt, file);
    expect(readReferencePayloadData(dt)).toEqual(file);

    expect(referenceFromPlainTextPaste("file:///Users/a/b/report.pdf")).toEqual({
      kind: "file",
      name: "report.pdf",
    });
    expect(fileNameFromFileUrl("https://example.com/x.pdf")).toBeNull();
    expect(referenceFromPlainTextPaste("plain text")).toBeNull();
  });

  // covers: BR-SYS-DATA-007
  // ExternalContentRef（TERM-REF-005）：可读内容随 file 引用保留（data-only）；无内容保持元数据。
  it("keeps external read content on file reference (data-only)", () => {
    const read: ReferencePayload = { kind: "file", name: "notes.txt", size: 9, readContent: "外部内容" };
    expect(coerceReferencePayload(read)).toEqual(read);
    expect(referenceKey(read)).toContain("file:notes.txt");
    // 无 readContent：保持元数据、未读取（coerce 不伪造内容）
    const meta: ReferencePayload = { kind: "file", name: "photo.png", size: 1024 };
    expect(coerceReferencePayload(meta)).toEqual(meta);
    // MIME roundtrip 保留 readContent（发送后一次性命中当前回合）
    const dt = dataTransfer();
    writeReferencePayloadData(dt, read);
    expect(readReferencePayloadData(dt)).toEqual(read);
  });

  // covers: BR-SYS-DATA-007
  // MemorySelectionRef（TERM-AST-002）：显式选择构造 memory 引用（data-only 快照）；注入总线直达 handler。
  it("constructs memory reference and routes through insert bus", () => {
    const mem = makeMemoryReference("entry-1", "preference", "用户偏好简洁");
    expect(mem).toEqual({
      kind: "memory",
      entryId: "entry-1",
      title: "preference",
      content: "用户偏好简洁",
    });
    expect(coerceReferencePayload(mem)).toEqual(mem);

    // 注入总线：requestReferenceInsert 直达 Composer 注册的 handler（无全局 store 槽）。
    const received: ReferencePayload[] = [];
    registerReferenceInsertHandler((p) => received.push(p));
    requestReferenceInsert(mem);
    expect(received).toEqual([mem]);
    registerReferenceInsertHandler(() => {});
  });

  // covers: BR-SYS-DATA-011, BR-AG-DATA-019
  it("recognizes image file names and resolves 4-layer model vision support priority", () => {
    expect(isImageFileName("arch.png")).toBe(true);
    expect(isImageFileName("photo.JPEG")).toBe(true);
    expect(isImageFileName("cover.webp")).toBe(true);
    expect(isImageFileName("notes.md")).toBe(false);
    expect(isImageFile({ name: "clip", type: "image/png" })).toBe(true);

    const baseModel: ModelOption = {
      provider: "custom",
      model: "my-model",
      label: "My Model",
      source: "byok",
    };
    // 无目录与缓存 → unknown（不武断拦死）
    expect(resolveVisionSupport(baseModel, {})).toBe("unknown");
    // L3 目录声明
    expect(
      resolveVisionSupport({ ...baseModel, capabilities: { visionSupport: "supported" } }, {}),
    ).toBe("supported");
    // L2/L4 探针/运行时自学习优先于 L3 目录
    expect(
      resolveVisionSupport(
        { ...baseModel, capabilities: { visionSupport: "supported" } },
        { "custom/my-model": { vision: "unsupported", source: "runtime_learned" } },
      ),
    ).toBe("unsupported");
    // L1 用户显式覆写最高优先级
    expect(
      resolveVisionSupport(
        { ...baseModel, visionOverride: "supported" },
        { "custom/my-model": { vision: "unsupported", source: "active_probe" } },
      ),
    ).toBe("supported");
    // L2/L4 缓存过期后自动回退到 L3 目录声明（兼容 ISO 与 Unix 秒时间戳）
    const expiredIso = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
    expect(
      resolveVisionSupport(
        { ...baseModel, capabilities: { visionSupport: "supported" } },
        {
          "custom/my-model": {
            vision: "unsupported",
            source: "runtime_learned",
            verifiedAt: expiredIso,
            ttlSecs: 7 * 24 * 3600,
          },
        },
      ),
    ).toBe("supported");
    const expiredUnixSec = String(Math.floor(Date.now() / 1000) - 600);
    expect(
      resolveVisionSupport(
        { ...baseModel, capabilities: { visionSupport: "supported" } },
        {
          "custom/my-model": {
            vision: "unsupported",
            source: "active_probe",
            verifiedAt: expiredUnixSec,
            ttlSecs: 300,
          },
        },
      ),
    ).toBe("supported");
    // 未过期的 L2/L4 缓存继续生效
    expect(
      resolveVisionSupport(
        { ...baseModel, capabilities: { visionSupport: "supported" } },
        {
          "custom/my-model": {
            vision: "unsupported",
            source: "runtime_learned",
            verifiedAt: new Date().toISOString(),
            ttlSecs: 7 * 24 * 3600,
          },
        },
      ),
    ).toBe("unsupported");
  });

  // covers: BR-AG-DATA-006, BR-AG-DATA-019
  it("refreshes stale preset vision capabilities on catalog migration and preserves visionOverride on merge", () => {
    const storage = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
        clear: () => { storage.clear(); },
      },
    });
    try {
      // 模拟旧版 rev=5 残留错误 vision: true 的 deepseek-v4-pro 缓存；升级至 rev=9 后
      // 按内置目录真值刷新为 unsupported（deepseek-flash 自 EMB-SCREEN-CAPTURE-02 起已真实支持视觉）。
      storage.set("binder.ag.models.rev", "5");
      storage.set(
        "binder.ag.models",
        JSON.stringify([
          {
            provider: "deepseek",
            model: "deepseek-v4-pro",
            label: "DeepSeek Pro",
            source: "preset",
            capabilities: { reasoning: "none", vision: true },
          },
        ]),
      );
      modelStore.resetForTest();
      expect(storage.get("binder.ag.models.rev")).toBe("9");
      const migrated = modelStore.getSnapshot().models.find((m) => m.model === "deepseek-v4-pro");
      expect(migrated?.capabilities?.vision).toBe(false);
      expect(migrated?.capabilities?.visionSupport).toBe("unsupported");
      expect(resolveVisionSupport(migrated, {})).toBe("unsupported");

      // L1 用户覆写在后续 mergePresetModels 同步（含视觉支持预设模型）时不得丢失
      modelStore.mergePresetModels([
        {
          provider: "openai",
          model: "gpt-4o",
          label: "GPT-4o",
          source: "preset",
          capabilities: { reasoning: "none", vision: true, visionSupport: "supported" },
        },
      ]);
      const visionPreset = modelStore.getSnapshot().models.find((m) => m.model === "gpt-4o");
      expect(resolveVisionSupport(visionPreset, {})).toBe("supported");
      modelStore.setVisionOverride("openai/gpt-4o", "unsupported");
      modelStore.mergePresetModels([
        {
          provider: "openai",
          model: "gpt-4o",
          label: "GPT-4o",
          source: "preset",
          capabilities: { reasoning: "none", vision: true, visionSupport: "supported" },
        },
      ]);
      const afterMerge = modelStore.getSnapshot().models.find((m) => m.model === "gpt-4o");
      expect(afterMerge?.visionOverride).toBe("unsupported");
      expect(resolveVisionSupport(afterMerge, {})).toBe("unsupported");
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
      modelStore.resetForTest();
    }
  });
});

describe("referenceDrag · drag session store", () => {
  const dragPayload: ReferencePayload = { kind: "doc", relPath: "notes/a.md" };

  beforeEach(() => {
    clearDragSessions();
  });

  afterEach(() => {
    clearDragSessions();
  });

  // covers: BR-REF-DATA-003
  // startReferenceDrag 写入三通道（REFERENCE_MIME / DRAG_SESSION_MIME / text/plain marker）。
  it("startReferenceDrag writes all three transfer channels", () => {
    const dt = dataTransfer();
    const id = startReferenceDrag(dt, dragPayload);

    expect(dt.getData(DRAG_SESSION_MIME)).toBe(id);
    expect(dt.getData(REFERENCE_MIME)).toContain("notes/a.md");
    expect(dt.getData("text/plain")).toBe(`${TEXT_MARKER}${id}`);
  });

  // covers: BR-REF-DATA-003
  // 三通道任一可用即可解析；custom MIME 全丢时 text/plain marker 保底。
  it("resolves via REFERENCE_MIME fast path", () => {
    const dt = dataTransfer();
    startReferenceDrag(dt, dragPayload);
    expect(resolveReferenceDrag(dt)).toEqual(dragPayload);
  });

  it("resolves via DRAG_SESSION_MIME when REFERENCE_MIME is cleared (PM clearData 场景)", () => {
    const dt = dataTransfer();
    const id = startReferenceDrag(dt, dragPayload);
    // 模拟 ProseMirror 内置 dragstart clearData() 后仅保留 session MIME。
    const fallback = dataTransfer({ [DRAG_SESSION_MIME]: id });
    expect(resolveReferenceDrag(fallback)).toEqual(dragPayload);
  });

  it("resolves via text/plain marker as last-resort (custom MIME invisible in WebKit)", () => {
    const dt = dataTransfer();
    const id = startReferenceDrag(dt, dragPayload);
    const fallback = dataTransfer({ "text/plain": `${TEXT_MARKER}${id}` });
    expect(resolveReferenceDrag(fallback)).toEqual(dragPayload);
  });

  // covers: BR-REF-DATA-003
  // drop 命中即消费清理（含快路径），防 session store 泄漏；TTL 兜底 dragend 未 drop 场景。
  it("consumes and clears the session entry after resolve via any channel", () => {
    const dt = dataTransfer();
    const id = startReferenceDrag(dt, dragPayload);
    expect(resolveReferenceDrag(dt)).toEqual(dragPayload); // 快路径命中
    const again = dataTransfer({ "text/plain": `${TEXT_MARKER}${id}` });
    expect(resolveReferenceDrag(again)).toBeNull(); // 消费后同一 sessionId 不再命中
  });

  // covers: BR-REF-DATA-003
  // 非引用拖拽（无任何引用通道）不误识别。
  it("returns null for unrelated drag payloads", () => {
    const dt = dataTransfer({ "text/plain": "hello" });
    expect(resolveReferenceDrag(dt)).toBeNull();
  });
});
