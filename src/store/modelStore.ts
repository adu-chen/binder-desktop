import { useSyncExternalStore } from "react";
import type { ModalitySupportState, ModelCapabilityResolution } from "../services/referencePayload";

/**
 * 模型配置偏好 store（PI-AG-UI-01 演进 · MODEL-CONFIG-01）。
 * 模型注册表（来源分层：preset/byok，BR-AG-DATA-006）+ 能力模型偏好（BR-AG-DATA-007）
 * + 四层模态能力解析缓存（BR-AG-DATA-019 / TERM-AG-031）。
 * 客户端用户偏好（localStorage 持久化），非后端权威业务态（不属 X-FORBID-007 投影范围）；
 * 仅保存 provider/model 标识符与偏好，**不含任何密钥**（X-FORBID-001，密钥经 BYOK 送网关代持）。
 * 债务（A 类）：偏好存储并入统一设置体系延后续批。
 */

export type VisionOverridePref = "auto" | "supported" | "unsupported";

export interface ModelOption {
  provider: string;
  model: string;
  label: string;
  /** 来源分层（BR-AG-DATA-006）：preset=预设模型（云端下发/订阅可调用，TERM-AG-010）；byok=BYOK 模型（用户自带密钥、网关代持）。注册表不保存密钥（X-FORBID-001）。 */
  source: "preset" | "byok";
  driver?: string;
  limits?: Record<string, unknown>;
  capabilities?: Record<string, unknown>;
  /** L1 用户显式视觉能力覆写（BR-AG-DATA-019）：auto=自动按 L2/L3/L4 解析；supported/unsupported=强制覆写。 */
  visionOverride?: VisionOverridePref;
}

/** 四类 agent 能力（REQ-AG-006）：辅助续写 / 局部修改 / 代理编辑 / 代理构建。 */
export type AgentCapability = "autocomplete" | "inlineAssist" | "agentEdit" | "build";

/** 单项能力模型偏好（BR-AG-DATA-007）：跟随全局默认，或显式指定 modelKey。 */
export type ModelPrefValue = { mode: "followGlobal" } | { mode: "explicit"; modelKey: string };

export interface CapabilityPref {
  autocomplete: ModelPrefValue;
  inlineAssist: ModelPrefValue;
  agentEdit: ModelPrefValue;
  build: ModelPrefValue;
}

const DEFAULT_CAPABILITY_PREF: CapabilityPref = {
  autocomplete: { mode: "followGlobal" },
  inlineAssist: { mode: "followGlobal" },
  agentEdit: { mode: "followGlobal" },
  build: { mode: "followGlobal" },
};

/** 本地兜底预设清单（BR-AG-DATA-006：source=preset）；仅保留默认已生效的 DeepSeek 预设模型，
 *  其余云端模型由网关 GET /models 按实际可用密钥动态下发，避免展示无法调用的失效预设项。 */
const DEFAULT_MODELS: ModelOption[] = [
  {
    provider: "deepseek",
    model: "deepseek-flash",
    label: "DeepSeek Flash",
    source: "preset",
    limits: { contextWindow: 147_000 },
    // EMB-SCREEN-CAPTURE-02：与后端 cloud/dev-gateway/model_catalog.mjs 对齐
    // （2026-12-08 实测：上游 input_modalities 含 image，两条渠道均可读图）。
    capabilities: { reasoning: "none", vision: true, visionSupport: "supported" },
  },
  {
    provider: "deepseek",
    // 上游只接受 deepseek-flash / deepseek-v4-pro；旧的 deepseek-pro 会被 400 拒绝。
    model: "deepseek-v4-pro",
    label: "DeepSeek Pro",
    source: "preset",
    limits: { contextWindow: 147_000, maxOutputTokens: 65_536 },
    capabilities: {
      reasoning: "deepseek_cot",
      vision: false,
      visionSupport: "unsupported",
      // 与 cloud/dev-gateway/model_catalog.mjs 一致：方案 B 不伪装原生视觉，
      // 改由同 Key 的原生视觉模型做只读观察转译（AG-VISION-OBSERVER-BRIDGE-01）。
      observerBridge: {
        provider: "deepseek",
        model: "deepseek-flash",
        maxImages: 3,
        maxImageBytes: 4 * 1024 * 1024,
        maxTotalBytes: 8 * 1024 * 1024,
        maxOutputTokens: 1200,
        timeoutMs: 30000,
      },
    },
  },
];

const UNCONFIGURED_LEGACY_PRESET_KEYS = new Set([
  "openai/gpt-4o-mini",
  "anthropic/claude-sonnet-4-6",
  "gemini/gemini-2.5-pro",
  "deepseek/deepseek-chat",
  "deepseek/deepseek-reasoner",
  "deepseek/deepseek-pro",
]);

/** 目录改名迁移：旧 preset key → 现行 key。只迁移同一模型，不跨模型回退。 */
const LEGACY_PRESET_RENAMES: Record<string, string> = {
  "deepseek/deepseek-pro": "deepseek/deepseek-v4-pro",
};

const LS_MODELS = "binder.ag.models";
const LS_MODELS_REV = "binder.ag.models.rev";
const MODELS_CATALOG_REV = "9";
const LS_SELECTED = "binder.ag.model.selected";
const LS_CAPABILITY_PREF = "binder.ag.model.capability";
const LS_VISION_RESOLUTIONS = "binder.ag.model.visionResolutions";

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-028
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=ProviderAndModel | out=ModelKey | does_not=own_decision
 */
export const modelKey = (m: ModelOption) => `${m.provider}/${m.model}`;

const DEFAULT_MODELS_BY_KEY = new Map(DEFAULT_MODELS.map((m) => [modelKey(m), m]));

const canPersist = () => typeof localStorage !== "undefined";

function loadModels(): { models: ModelOption[]; migratedLegacy: boolean } {
  if (!canPersist()) return { models: DEFAULT_MODELS, migratedLegacy: false };
  try {
    const raw = localStorage.getItem(LS_MODELS);
    if (!raw) return { models: DEFAULT_MODELS, migratedLegacy: false };
    const arr = JSON.parse(raw) as ModelOption[];
    if (!Array.isArray(arr) || arr.length === 0) return { models: DEFAULT_MODELS, migratedLegacy: false };
    const rev = localStorage.getItem(LS_MODELS_REV);
    const shouldPruneLegacy = rev !== MODELS_CATALOG_REV;
    // 旧数据无 source 字段 → 归一为 preset（BR-AG-DATA-006 向后兼容读取）。
    const normalized = arr
      .filter((m) => m && typeof m.provider === "string" && typeof m.model === "string")
      .map((m) => ({ ...m, source: (m.source === "byok" ? "byok" : "preset") as ModelOption["source"] }))
      .filter((m) => {
        if (!shouldPruneLegacy) return true;
        // 清理历代版本缓存下来的未配置 API 预设项（含曾经从旧版 /models 拉取并带 driver 落盘的缓存）。
        if (m.source === "preset" && UNCONFIGURED_LEGACY_PRESET_KEYS.has(modelKey(m))) {
          return false;
        }
        return true;
      })
      .map((m) => {
        if (!shouldPruneLegacy || m.source !== "preset") return m;
        // 目录升级迁移时，用最新内置预设元数据刷新同名缓存项的 limits/capabilities，避免残留旧 vision: false。
        const defaults = DEFAULT_MODELS_BY_KEY.get(modelKey(m));
        if (!defaults) return m;
        return {
          ...m,
          label: defaults.label,
          limits: { ...(m.limits ?? {}), ...(defaults.limits ?? {}) },
          capabilities: { ...(m.capabilities ?? {}), ...(defaults.capabilities ?? {}) },
        };
      });
    // 目录改名后旧预设被清理，必须同时补回内置预设，否则新 key 不在 validKeys 中，
    // 已保存的旧选择会被误判为失效并静默回退到第一个模型。
    const withDefaults = shouldPruneLegacy
      ? [
          ...normalized,
          ...DEFAULT_MODELS.filter(
            (fallback) => !normalized.some((m) => modelKey(m) === modelKey(fallback)),
          ),
        ]
      : normalized;
    return {
      models: withDefaults.length ? withDefaults : DEFAULT_MODELS,
      migratedLegacy: shouldPruneLegacy,
    };
  } catch {
    return { models: DEFAULT_MODELS, migratedLegacy: false };
  }
}

function loadCapabilityPref(validKeys: Set<string>, migratedLegacy: boolean): CapabilityPref {
  if (!canPersist()) return DEFAULT_CAPABILITY_PREF;
  try {
    const raw = localStorage.getItem(LS_CAPABILITY_PREF);
    if (!raw) return DEFAULT_CAPABILITY_PREF;
    const parsed = JSON.parse(raw) as Partial<CapabilityPref>;
    const sanitize = (pref?: ModelPrefValue): ModelPrefValue => {
      if (!pref) return { mode: "followGlobal" };
      if (pref.mode === "explicit") {
        // 目录改名迁移先于失效判断：只把同一模型迁移到新 key，避免把旧选择误判为不可用。
        const renamed = LEGACY_PRESET_RENAMES[pref.modelKey];
        if (renamed && validKeys.has(renamed)) return { mode: "explicit", modelKey: renamed };
      }
      if (
        migratedLegacy
        && pref.mode === "explicit"
        && UNCONFIGURED_LEGACY_PRESET_KEYS.has(pref.modelKey)
        && !validKeys.has(pref.modelKey)
      ) {
        return { mode: "followGlobal" };
      }
      return pref;
    };
    return {
      autocomplete: sanitize(parsed.autocomplete),
      inlineAssist: sanitize(parsed.inlineAssist),
      agentEdit: sanitize(parsed.agentEdit),
      build: sanitize(parsed.build),
    };
  } catch {
    return DEFAULT_CAPABILITY_PREF;
  }
}

interface ModelState {
  models: ModelOption[];
  selectedKey: string;
  capabilityPref: CapabilityPref;
  visionResolutions: Record<string, ModelCapabilityResolution>;
}

/** 目录 rev<9 迁移时需作废的陈旧自学习结论：此前 DeepSeek 预设被误判为不支持视觉。 */
const STALE_VISION_CACHE_KEYS = new Set([
  "deepseek/deepseek-flash",
  "deepseek/deepseek-v4-pro",
]);

function loadVisionResolutions(
  migratedLegacy = false,
): Record<string, ModelCapabilityResolution> {
  if (!canPersist()) return {};
  try {
    const raw = localStorage.getItem(LS_VISION_RESOLUTIONS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    // 目录改名时同步迁移探测/自学习缓存键，避免同一模型丢失已有视觉结论。
    const migrated: Record<string, ModelCapabilityResolution> = {};
    let droppedStale = 0;
    for (const [key, value] of Object.entries(parsed as Record<string, ModelCapabilityResolution>)) {
      const target = LEGACY_PRESET_RENAMES[key] ?? key;
      // 目录升级：作废旧版把 DeepSeek 预设判成 unsupported 的自学习/探测缓存。
      if (migratedLegacy && STALE_VISION_CACHE_KEYS.has(target) && value?.vision === "unsupported") {
        droppedStale += 1;
        continue;
      }
      migrated[target] = value;
    }
    if (migratedLegacy && droppedStale > 0) {
      try {
        localStorage.setItem(LS_VISION_RESOLUTIONS, JSON.stringify(migrated));
      } catch {
        /* 忽略只读存储 */
      }
    }
    return migrated;
  } catch {
    return {};
  }
}

function isVisionResolutionExpired(cached: ModelCapabilityResolution, nowMs = Date.now()): boolean {
  if (!cached.verifiedAt || typeof cached.ttlSecs !== "number" || !Number.isFinite(cached.ttlSecs) || cached.ttlSecs <= 0) {
    return false;
  }
  const raw = cached.verifiedAt.trim();
  const verifiedMs = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw);
  if (!Number.isFinite(verifiedMs)) return false;
  return nowMs > verifiedMs + cached.ttlSecs * 1000;
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-005
 * type:     QUERY
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=ModelOptionAndVisionResolutionCache | out=ModalitySupportState(fourLayerPriority)
 */
/** 四层模型视觉能力三态解析（L1 用户覆写 > L2 探针/L4 自学习 > L3 云端目录 > unknown）。 */
export function resolveVisionSupport(
  model: ModelOption | null | undefined,
  resolutions?: Record<string, ModelCapabilityResolution>,
): ModalitySupportState {
  if (!model) return "unknown";
  // L1 用户显式覆写
  if (model.visionOverride === "supported" || model.visionOverride === "unsupported") {
    return model.visionOverride;
  }
  // L2 主动探针 / L4 运行时自学习缓存（校验 TTL 过期）
  const key = modelKey(model);
  const cached = (resolutions ?? state.visionResolutions)[key];
  if (cached && cached.vision !== "unknown" && !isVisionResolutionExpired(cached)) {
    return cached.vision;
  }
  // L3 云端动态目录
  const caps = model.capabilities;
  if (caps) {
    if (caps.visionSupport === "supported" || caps.visionSupport === "unsupported" || caps.visionSupport === "unknown") {
      return caps.visionSupport;
    }
    if (typeof caps.vision === "boolean") {
      return caps.vision ? "supported" : "unsupported";
    }
  }
  return "unknown";
}

function init(): ModelState {
  const { models, migratedLegacy } = loadModels();
  const validKeys = new Set(models.map((m) => modelKey(m)));
  // Only a never-configured installation receives the initial default. A saved but now
  // unavailable choice remains visible and must not silently switch to another model.
  const savedKey = canPersist() ? localStorage.getItem(LS_SELECTED) : null;
  const renamedSelection =
    savedKey !== null && LEGACY_PRESET_RENAMES[savedKey] && validKeys.has(LEGACY_PRESET_RENAMES[savedKey])
      ? LEGACY_PRESET_RENAMES[savedKey]
      : null;
  const resetLegacySelection =
    renamedSelection === null
    && migratedLegacy
    && savedKey !== null
    && UNCONFIGURED_LEGACY_PRESET_KEYS.has(savedKey)
    && !validKeys.has(savedKey);
  const selectedKey =
    savedKey === null || resetLegacySelection
      ? modelKey(models[0])
      : renamedSelection ?? savedKey;
  if (canPersist() && migratedLegacy) {
    try {
      localStorage.setItem(LS_MODELS, JSON.stringify(models));
      localStorage.setItem(LS_MODELS_REV, MODELS_CATALOG_REV);
      if (resetLegacySelection || renamedSelection) localStorage.setItem(LS_SELECTED, selectedKey);
    } catch {
      /* 忽略只读存储 */
    }
  }
  return {
    models,
    selectedKey,
    capabilityPref: loadCapabilityPref(validKeys, migratedLegacy),
    visionResolutions: loadVisionResolutions(migratedLegacy),
  };
}

let state: ModelState = init();
const listeners = new Set<() => void>();

function persist() {
  if (!canPersist()) return;
  try {
    localStorage.setItem(LS_MODELS, JSON.stringify(state.models));
    localStorage.setItem(LS_SELECTED, state.selectedKey);
    localStorage.setItem(LS_CAPABILITY_PREF, JSON.stringify(state.capabilityPref));
    localStorage.setItem(LS_VISION_RESOLUTIONS, JSON.stringify(state.visionResolutions));
  } catch {
    /* 存储不可用时静默（偏好非关键路径） */
  }
}
function setState(next: ModelState) {
  state = next;
  persist();
  for (const l of listeners) l();
}

export const modelStore = {
  subscribe(cb: () => void) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  getSnapshot(): ModelState {
    return state;
  },
  /** 全局默认模型；已选项失效时显式失败，不回退第一项。 */
  current(): ModelOption {
    const selected = state.models.find((m) => modelKey(m) === state.selectedKey);
    if (!selected) throw new Error(`AG_MODEL_UNAVAILABLE：所选模型 ${state.selectedKey || "（空）"} 不可用，请重新选择。`);
    return selected;
  },
  /** 设置全局默认模型。 */
  select(key: string) {
    if (state.models.some((m) => modelKey(m) === key)) setState({ ...state, selectedKey: key });
  },
  /** 添加到目录但不改变已选模型；同 provider/model 去重（更新 label）。 */
  addModel(m: ModelOption) {
    const key = modelKey(m);
    const models = state.models.some((x) => modelKey(x) === key)
      ? state.models.map((x) => (modelKey(x) === key ? m : x))
      : [...state.models, m];
    setState({ ...state, models });
  },
  /** 删除注册表条目，但保留用户选择的键以便显式提示不可用。 */
  removeModel(key: string) {
    if (state.models.length <= 1) return;
    const models = state.models.filter((m) => modelKey(m) !== key);
    setState({ ...state, models });
  },
  /** 设置单项能力模型偏好（BR-AG-DATA-007）。 */
  setCapabilityPref(cap: AgentCapability, pref: ModelPrefValue) {
    setState({ ...state, capabilityPref: { ...state.capabilityPref, [cap]: pref } });
  },
  /** L1 设置指定模型的显式视觉覆写（BR-AG-DATA-019）。 */
  setVisionOverride(key: string, visionOverride: VisionOverridePref) {
    const models = state.models.map((m) =>
      modelKey(m) === key ? { ...m, visionOverride } : m,
    );
    setState({ ...state, models });
  },
  /** L2/L4 写入模型视觉能力实测或运行时自学习结论（BR-AG-DATA-019）。 */
  recordVisionResolution(key: string, resolution: ModelCapabilityResolution) {
    setState({
      ...state,
      visionResolutions: {
        ...state.visionResolutions,
        [key]: resolution,
      },
    });
  },
  /**
   * @GOV
   * codes:    BR-AG-DATA-007-QUERY-AG-AG-MODEL-CATALOG-013
   * type:     QUERY
   * chain:    AG-MODEL-CATALOG, AG-ASSIST, AG-TURN
   * rules:    BR-AG-DATA-007
   * term_ref: TERM-AG-010
   * boundary: in=AgentCapabilityAndCapabilityPrefAndModelRegistry | out=ModelOptionOrExplicitUnavailableError(noSilentModelFallback)
   */
  resolveFor(cap: AgentCapability): ModelOption {
    const pref = state.capabilityPref[cap];
    if (pref.mode === "explicit") {
      const explicit = state.models.find((m) => modelKey(m) === pref.modelKey);
      if (explicit) return explicit;
      throw new Error(`AG_MODEL_UNAVAILABLE：${cap} 所选模型 ${pref.modelKey} 不可用，请重新选择。`);
    }
    return this.current();
  },
  /** 仅用于展示失效偏好；发送路径必须调用严格的 resolveFor。 */
  availableFor(cap: AgentCapability): ModelOption | null {
    try {
      return this.resolveFor(cap);
    } catch {
      return null;
    }
  },
  /**
   * @GOV
   * codes:    BR-AG-DATA-006-EFFECT-AG-AG-MODEL-CATALOG-006
   * type:     EFFECT
   * chain:    AG-MODEL-CATALOG
   * rules:    BR-AG-DATA-006
   * term_ref: TERM-AG-010
   * boundary: in=PresetModelOptionListFromCloud | out=models(presetEntriesReplacedCollidingByokEntriesReplacedByPresetMetadataSelectedKeyRetainedEvenWhenUnavailable)
   *           | effect=memory
   *           | does_not=persist_api_key
   *           | does_not=touchNonColliding_byok_entries
   */
  /** 合并云端预设清单；选中项消失时保留其键，发送显式失败；保留已有 L1 visionOverride。 */
  mergePresetModels(presetModels: ModelOption[]) {
    if (!presetModels.length) return;
    const existingOverrides = new Map<string, VisionOverridePref>();
    for (const m of state.models) {
      if (m.visionOverride) {
        existingOverrides.set(modelKey(m), m.visionOverride);
      }
    }
    // 云端预设是模型元数据（limits/capabilities/driver）的权威源：同 key 的手工 BYOK 条目
    // 由预设替换并保留用户视觉覆写，避免旧手工条目缺少 limits 而继续走保守容量。
    const presetKeys = new Set(presetModels.map((m) => modelKey(m)));
    const merged: ModelOption[] = state.models.filter(
      (m) => m.source === "byok" && !presetKeys.has(modelKey(m)),
    );
    const seen = new Set<string>(merged.map((m) => modelKey(m)));
    for (const m of presetModels) {
      const key = modelKey(m);
      if (seen.has(key)) continue;
      seen.add(key);
      const savedOverride = m.visionOverride ?? existingOverrides.get(key);
      merged.push({
        provider: m.provider,
        model: m.model,
        label: m.label,
        source: "preset",
        ...(m.driver ? { driver: m.driver } : {}),
        ...(m.limits ? { limits: m.limits } : {}),
        ...(m.capabilities ? { capabilities: m.capabilities } : {}),
        ...(savedOverride ? { visionOverride: savedOverride } : {}),
      });
    }
    if (!merged.length) return;
    setState({ ...state, models: merged });
  },
  /** 独立悬浮 Agent 窗口状态镜像注水（不重复写 localStorage，避免双窗竞争）。 */
  hydrateFloatMirror(mirror: ModelState) {
    state = mirror;
    for (const l of listeners) l();
  },
  /** 测试辅助：恢复到默认注册表与偏好（仅测试使用）。 */
  resetForTest() {
    state = init();
    for (const l of listeners) l();
  },
};

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-031
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=NoInput | out=ModelStoreProjection | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function useModelStore(): ModelState {
  return useSyncExternalStore(modelStore.subscribe, modelStore.getSnapshot);
}
