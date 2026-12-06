import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeAssistPlacement, type AssistRect } from "../components/ed/assistPlacement";
import { assistStore, type AssistTarget } from "./assistStore";
import { modelKey, modelStore } from "./modelStore";

const target: AssistTarget = {
  docPath: "notes/a.md",
  loadSeq: 1,
  blockId: "b1",
  start: 0,
  end: 0,
  text: "",
  prefix: "前文",
  before: "前",
  after: "后",
  mode: "cursor",
};

beforeEach(() => {
  assistStore.resetForTest();
});

describe("assistStore latest-wins", () => {
  // covers: BR-AG-STATE-003
  // 默认 450ms 内重复触发应被防抖丢弃，不进入模型调用。
  it("debounces repeated assist triggers", () => {
    expect(assistStore.claimTrigger("autocomplete", 1000)).toBe(true);
    expect(assistStore.claimTrigger("autocomplete", 1200)).toBe(false);
    expect(assistStore.claimTrigger("autocomplete", 1450)).toBe(true);
  });

  // covers: BR-AG-STATE-003
  // 新请求覆盖旧请求：旧 requestId 返回后不能写入候选。
  it("ignores stale autocomplete suggestions after a newer request starts", () => {
    const first = assistStore.openAutocomplete({ x: 1, y: 2 }, target);
    const second = assistStore.startRequest("autocomplete");

    expect(second).toBeTruthy();
    expect(assistStore.isCurrent(first, "autocomplete")).toBe(false);
    assistStore.setSuggestions(first, ["旧候选"]);
    expect(assistStore.getSnapshot().suggestions).toEqual([]);

    assistStore.setSuggestions(second!, ["新候选 1", "新候选 2", "新候选 3", "新候选 4"]);
    expect(assistStore.getSnapshot().suggestions).toEqual(["新候选 1", "新候选 2", "新候选 3"]);
    expect(assistStore.getSnapshot().autocompleteFailureReason).toBeNull();
  });

  // covers: BR-AG-STATE-003
  // 空态必须保留内部 failureReason，不能被统一“暂无可用续写”吞成无原因状态。
  it("keeps autocomplete failure reason for diagnostics", () => {
    const requestId = assistStore.openAutocomplete({ x: 1, y: 2 }, target);

    assistStore.setAutocompleteFailure(requestId, "parse_underflow");

    expect(assistStore.getSnapshot().generating).toBe(false);
    expect(assistStore.getSnapshot().suggestions).toEqual([]);
    expect(assistStore.getSnapshot().autocompleteFailureReason).toBe("parse_underflow");

    assistStore.setSuggestions(requestId, ["候选一", "候选二", "候选三"]);
    expect(assistStore.getSnapshot().autocompleteFailureReason).toBeNull();
  });

  // covers: BR-AG-STATE-003
  // 局部修改 refine 生成新的 requestId，旧预览响应不能覆盖新请求。
  it("replaces inline request id for refine and ignores stale preview", () => {
    const first = assistStore.openInline({ x: 1, y: 2 }, "", target);
    const second = assistStore.startRequest("inline");

    assistStore.setInlinePreview(first, "旧预览");
    expect(assistStore.getSnapshot().inlinePreview).toBeNull();

    assistStore.setInlinePreview(second!, "新预览");
    expect(assistStore.getSnapshot().inlinePreview).toBe("新预览");
  });

  // covers: BR-AG-STATE-003
  // 交互锚失效关闭后，进行中的异步响应不能恢复浮层或写入候选。
  it("drops returned content after the active assist session closes", () => {
    const autocompleteRequest = assistStore.openAutocomplete({ x: 1, y: 2 }, target);
    assistStore.close();
    assistStore.setSuggestions(autocompleteRequest, ["候选一", "候选二", "候选三"]);
    expect(assistStore.getSnapshot().kind).toBe("none");
    expect(assistStore.getSnapshot().suggestions).toEqual([]);

    const inlineRequest = assistStore.openInline({ x: 1, y: 2 }, "", target);
    assistStore.close();
    assistStore.setInlinePreview(inlineRequest, "旧预览");
    expect(assistStore.getSnapshot().kind).toBe("none");
    expect(assistStore.getSnapshot().inlinePreview).toBeNull();
  });

  // covers: BR-AG-STATE-003
  // 滚动/缩放/resize 后只允许当前 requestId 更新视觉锚，不改变逻辑锚或恢复旧请求。
  it("updates only the current visual anchor during reposition", () => {
    const first = assistStore.openAutocomplete({ x: 1, y: 2 }, target);
    const second = assistStore.startRequest("autocomplete");

    assistStore.setAnchor(first, { x: 10, y: 20 });
    expect(assistStore.getSnapshot().anchor).toEqual({ x: 1, y: 2 });

    assistStore.setAnchor(second!, { x: 30, y: 40, width: 420, height: 220 });
    expect(assistStore.getSnapshot().requestId).toBe(second);
    expect(assistStore.getSnapshot().target).toEqual(target);
    expect(assistStore.getSnapshot().anchor).toEqual({ x: 30, y: 40, width: 420, height: 220 });
  });
});

// Migrated intact from assistPlacement.test.ts.
describe("assistPlacement migrated suite", () => {
  const host: AssistRect = { left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 };
  const boundary: AssistRect = { left: 100, top: 80, right: 820, bottom: 640, width: 720, height: 560 };

  describe("computeAssistPlacement", () => {
    // covers: BR-AG-STATE-003
    // 辅助续写优先贴近光标下方，不再只把浮层钳制到编辑器边缘。
    it("places autocomplete below the cursor by default", () => {
      const placed = computeAssistPlacement({
        kind: "autocomplete",
        anchorRect: rect(300, 260, 304, 280),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed).toEqual({ x: 300, y: 286, placement: "bottom-start", width: 420, height: 156 });
    });

    // covers: BR-AG-STATE-003
    // 光标靠近底部时辅助续写翻到上方，保持靠近插入点。
    it("flips autocomplete above the cursor near the lower boundary", () => {
      const placed = computeAssistPlacement({
        kind: "autocomplete",
        anchorRect: rect(300, 600, 304, 620),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed.placement).toBe("top-start");
      expect(placed.y).toBe(438);
    });

    // covers: BR-AG-STATE-003
    // 局部修改有选区时优先在选区上方居中。
    it("places inline assist above and centered on the selection", () => {
      const placed = computeAssistPlacement({
        kind: "inline",
        anchorRect: rect(300, 360, 520, 390),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed).toEqual({ x: 230, y: 240, placement: "top-center", width: 360, height: 112 });
    });

    // covers: BR-AG-STATE-003
    // 局部修改初始态使用贴近真实输入态的稳定高度，避免按过大预估值把弹窗推远。
    it("uses a compact inline height to keep the popover adjacent to the selection", () => {
      const placed = computeAssistPlacement({
        kind: "inline",
        anchorRect: rect(300, 360, 520, 390),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed.placement).toBe("top-center");
      expect(placed.x).toBe(230);
      expect(placed.y + placed.height).toBe(352);
    });

    // covers: BR-AG-STATE-003
    // 定位纯函数仍支持显式尺寸输入；如未来恢复测量，不需要新增第二套定位规则。
    it("can keep the top placement adjacent with an explicit inline height", () => {
      const placed = computeAssistPlacement({
        kind: "inline",
        anchorRect: rect(300, 360, 520, 390),
        boundaryRect: boundary,
        hostRect: host,
        floatingSize: { width: 360, height: 180, minWidth: 300, minHeight: 180 },
      });
      expect(placed.placement).toBe("top-center");
      expect(placed.y + placed.height).toBe(352);
    });

    // covers: BR-AG-STATE-003
    // 横向空间不足时以目标边缘做最小偏移，而不是脱离目标贴到编辑器窗口边缘。
    it("uses end alignment when autocomplete would overflow to the right", () => {
      const placed = computeAssistPlacement({
        kind: "autocomplete",
        anchorRect: rect(760, 260, 780, 280),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed.placement).toBe("bottom-end");
      expect(placed.x).toBe(360);
      expect(placed.x + placed.width).toBeLessThanOrEqual(boundary.right - 12);
    });

    // covers: BR-AG-STATE-003
    // 靠近右侧代理编辑面板时，辅助续写应提前改为 end 对齐，避免右下展开后被裁切。
    it("prefers end alignment for autocomplete when close to the right boundary", () => {
      const placed = computeAssistPlacement({
        kind: "autocomplete",
        anchorRect: rect(350, 260, 354, 280),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed.placement).toBe("bottom-end");
      expect(placed.x + placed.width).toBeLessThanOrEqual(boundary.right - 12);
    });

    // covers: BR-AG-STATE-003
    // center/editor-host 可见区比内容区窄时，以传入 boundary 的右边界为硬约束。
    it("keeps the overlay inside a narrow visible boundary", () => {
      const narrowBoundary = rect(100, 80, 560, 640);
      const placed = computeAssistPlacement({
        kind: "inline",
        anchorRect: rect(500, 360, 540, 390),
        boundaryRect: narrowBoundary,
        hostRect: host,
      });
      expect(placed.x + placed.width).toBeLessThanOrEqual(narrowBoundary.right - 12);
    });

    // covers: BR-AG-STATE-003
    // 编辑器缩放只改变锚点视觉坐标；边界来自未缩放 viewport 时，浮层不应随 50% 正文宽度被压扁。
    it("keeps the preferred control width when the document anchor is visually zoomed", () => {
      const placed = computeAssistPlacement({
        kind: "autocomplete",
        anchorRect: rect(260, 220, 262, 230),
        boundaryRect: boundary,
        hostRect: host,
      });
      expect(placed.width).toBe(420);
      expect(placed.placement).toBe("bottom-start");
    });

    // covers: BR-AG-STATE-003
    // 只有宿主真实可用宽度不足时才压缩；仍尽量保持最小可用宽度。
    it("compresses only when the visible host boundary is genuinely narrow", () => {
      const narrowBoundary = rect(100, 80, 450, 640);
      const placed = computeAssistPlacement({
        kind: "autocomplete",
        anchorRect: rect(260, 220, 262, 230),
        boundaryRect: narrowBoundary,
        hostRect: host,
      });
      expect(placed.width).toBe(326);
      expect(placed.width).toBeGreaterThanOrEqual(320);
      expect(placed.x + placed.width).toBeLessThanOrEqual(narrowBoundary.right - 12);
    });
  });

  function rect(left: number, top: number, right: number, bottom: number): AssistRect {
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
});

// modelStore：能力模型偏好与来源分层（MODEL-CONFIG-01，BR-AG-DATA-006/007）。
describe("modelStore 能力偏好与来源分层", () => {
  beforeEach(() => {
    modelStore.resetForTest();
  });

  // covers: BR-AG-DATA-007
  // 默认所有能力跟随全局默认模型；resolveFor 与 current() 一致。
  it("resolves followGlobal to the global default model", () => {
    const snap = modelStore.getSnapshot();
    modelStore.select(modelKey(snap.models[0]));
    for (const cap of ["autocomplete", "inlineAssist", "agentEdit", "build"] as const) {
      expect(modelStore.resolveFor(cap)).toEqual(modelStore.current());
    }
  });

  // covers: BR-AG-DATA-007
  // 显式偏好命中注册表条目时按显式解析，其他能力仍跟随全局。
  it("resolves explicit capability preference to the specified model", () => {
    const snap = modelStore.getSnapshot();
    const target = snap.models[1];
    modelStore.setCapabilityPref("agentEdit", { mode: "explicit", modelKey: modelKey(target) });

    expect(modelStore.resolveFor("agentEdit")).toEqual(target);
    expect(modelStore.resolveFor("build")).toEqual(modelStore.current());
  });

  // covers: BR-AG-DATA-007
  // 被显式偏好引用的条目删除后，原选择保留且发送失败，不偷偷切换。
  it("keeps an unavailable explicit choice instead of falling back", () => {
    const snap = modelStore.getSnapshot();
    const target = snap.models[1];
    const key = modelKey(target);
    modelStore.setCapabilityPref("inlineAssist", { mode: "explicit", modelKey: key });
    modelStore.removeModel(key);

    expect(modelStore.getSnapshot().capabilityPref.inlineAssist).toEqual({ mode: "explicit", modelKey: key });
    expect(() => modelStore.resolveFor("inlineAssist")).toThrow("AG_MODEL_UNAVAILABLE");
  });

  // covers: BR-AG-DATA-007
  it("does not replace a removed global choice or a preset missing from refreshed catalog", () => {
    const selected = modelStore.getSnapshot().models[1];
    const selectedKey = modelKey(selected);
    modelStore.select(selectedKey);
    modelStore.removeModel(selectedKey);
    expect(modelStore.getSnapshot().selectedKey).toBe(selectedKey);
    expect(() => modelStore.resolveFor("agentEdit")).toThrow("AG_MODEL_UNAVAILABLE");

    modelStore.addModel(selected);
    modelStore.mergePresetModels([{ provider: "deepseek", model: "deepseek-chat", label: "DeepSeek Chat", source: "preset" }]);
    expect(modelStore.getSnapshot().selectedKey).toBe(selectedKey);
    expect(() => modelStore.resolveFor("agentEdit")).toThrow("AG_MODEL_UNAVAILABLE");
  });

  // covers: BR-AG-DATA-006
  // 默认清单为 preset；手动添加的模型为 byok 来源，注册表保留来源标记。
  it("keeps source layering across preset defaults and byok additions", () => {
    expect(modelStore.getSnapshot().models.every((m) => m.source === "preset")).toBe(true);
    const selectedBeforeAdd = modelStore.getSnapshot().selectedKey;

    modelStore.addModel({ provider: "openai", model: "gpt-4o", label: "GPT-4o", source: "byok" });
    const added = modelStore.getSnapshot().models.find((m) => m.model === "gpt-4o");
    expect(added?.source).toBe("byok");
    expect(modelStore.getSnapshot().selectedKey).toBe(selectedBeforeAdd);
  });

  it("excludes unconfigured non-active preset providers from default catalog", () => {
    const presets = modelStore.getSnapshot().models.filter((m) => m.source === "preset");
    expect(presets.map((m) => modelKey(m))).toEqual([
      "deepseek/deepseek-flash",
      "deepseek/deepseek-v4-pro",
    ]);
  });

  // covers: BR-AG-DATA-006
  // 上游只接受 deepseek-flash / deepseek-v4-pro；旧 deepseek-pro 必须迁移到 v4-pro，
  // 不能把用户已保存的选择静默回退到其它模型。
  it("migrates the retired deepseek-pro preset to deepseek-v4-pro", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, String(value)); },
      removeItem: (key: string) => { storage.delete(key); },
      clear: () => { storage.clear(); },
    });
    try {
      storage.set("binder.ag.models", JSON.stringify([
        { provider: "deepseek", model: "deepseek-flash", label: "DeepSeek Flash", source: "preset" },
        { provider: "deepseek", model: "deepseek-pro", label: "DeepSeek Pro", source: "preset" },
      ]));
      storage.set("binder.ag.models.rev", "6");
      storage.set("binder.ag.model.selected", "deepseek/deepseek-pro");
      storage.set("binder.ag.model.capability", JSON.stringify({
        agentEdit: { mode: "explicit", modelKey: "deepseek/deepseek-pro" },
      }));
      modelStore.resetForTest();
      const snap = modelStore.getSnapshot();
      expect(snap.selectedKey).toBe("deepseek/deepseek-v4-pro");
      expect(modelKey(modelStore.resolveFor("agentEdit"))).toBe("deepseek/deepseek-v4-pro");
      expect(snap.models.some((m) => modelKey(m) === "deepseek/deepseek-pro")).toBe(false);
      expect(storage.get("binder.ag.model.selected")).toBe("deepseek/deepseek-v4-pro");
    } finally {
      vi.unstubAllGlobals();
      modelStore.resetForTest();
    }
  });

  // covers: BR-AG-DATA-006
  // 手工添加的同名 BYOK 条目不能继续遮蔽云端预设的容量元数据，否则仍会按未知模型走 8k 预算。
  it("replaces a colliding manual BYOK entry with cloud preset metadata", () => {
    modelStore.addModel({
      provider: "deepseek",
      model: "deepseek-v4-pro",
      label: "手动添加",
      source: "byok",
    });
    const before = modelStore.getSnapshot().models.find((m) => modelKey(m) === "deepseek/deepseek-v4-pro");
    expect(before?.source).toBe("byok");
    expect(before?.limits).toBeUndefined();
    modelStore.mergePresetModels([{
      provider: "deepseek",
      model: "deepseek-v4-pro",
      label: "DeepSeek Pro",
      source: "preset",
      limits: { contextWindow: 147_000, maxOutputTokens: 16_384 },
    }]);
    const after = modelStore.getSnapshot().models.find((m) => modelKey(m) === "deepseek/deepseek-v4-pro");
    expect(after?.source).toBe("preset");
    expect(after?.limits?.maxOutputTokens).toBe(16_384);
  });
});
