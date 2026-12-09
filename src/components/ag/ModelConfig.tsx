import { acctStore } from "../../store/acctStore";
import { useEffect, useState } from "react";
import {
  modelKey,
  modelStore,
  resolveVisionSupport,
  useModelStore,
  type AgentCapability,
  type VisionOverridePref,
} from "../../store/modelStore";
import { uploadByok, listPresetModels, byokListProviders, byokDeleteKey, type ByokProviderStatus } from "../../services/agService";
import { byokTestConnection } from "../../services/agAssistService";
import { emitTelemetryEvent, entSubscriptionStatus } from "../../services/entService";
import { probeModelCapabilities } from "../../services/referencePayloadAttachments";

const PROVIDERS = ["deepseek", "openai", "anthropic", "gemini"];

function providerBadgeCode(provider: string): string {
  const p = provider.trim().toLowerCase();
  if (p === "deepseek") return "DS";
  if (p === "openai") return "OA";
  if (p === "anthropic") return "AN";
  if (p === "gemini") return "GM";
  return (provider.trim().slice(0, 2) || "AI").toUpperCase();
}

/** 四类 agent 能力展示项（REQ-AG-006 / BR-AG-DATA-007）。 */
const CAPABILITY_ITEMS: { cap: AgentCapability; label: string }[] = [
  { cap: "autocomplete", label: "辅助续写" },
  { cap: "inlineAssist", label: "局部修改" },
  { cap: "agentEdit", label: "代理编辑" },
  { cap: "build", label: "代理构建" },
];

const FOLLOW_GLOBAL = "__follow_global__";

/**
 * 模型配置界面（MODEL-CONFIG-01 演进，PI-AG-UI-01 入口）。
 * 五块：预设模型（仅显示后台已实际配置 API 的模型）、我的自定义模型（BYOK，立即同步至输入框选择列表）、
 * 添加模型（BYOK 来源）、Provider 密钥（BYOK 上送）、能力模型偏好（BR-AG-DATA-007）。
 * 密钥零残留：仅一次性经后端 byok_upload 送网关代持，客户端不保存不回显（X-FORBID-001）。
 */
/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-027
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=ModelConfigProps | out=ModelConfigSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function ModelConfig({ onClose, embedded = false }: { onClose: () => void; embedded?: boolean }) {
  const { models, selectedKey, capabilityPref, visionResolutions } = useModelStore();
  const [probingKey, setProbingKey] = useState<string | null>(null);
  const [probeMessage, setProbeMessage] = useState<string>("");
  const [provider, setProvider] = useState(PROVIDERS[0]);
  const [modelName, setModelName] = useState("");
  const [label, setLabel] = useState("");
  const [addStatus, setAddStatus] = useState("");
  const [byokProvider, setByokProvider] = useState(PROVIDERS[0]);
  const [byokKey, setByokKey] = useState("");
  const [byokStatus, setByokStatus] = useState("");
  const [presetStatus, setPresetStatus] = useState("");
  const [presetRefreshing, setPresetRefreshing] = useState(false);
  const [byokProviders, setByokProviders] = useState<ByokProviderStatus[]>([]);
  const [byokAllowed, setByokAllowed] = useState<boolean | null>(null);
  const [byokTesting, setByokTesting] = useState<string | null>(null);
  const [byokTestResults, setByokTestResults] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  const syncPresetFromGateway = (isCancelled?: () => boolean, forceRefresh = false) => {
    if (forceRefresh) setPresetRefreshing(true);
    return listPresetModels(forceRefresh)
      .then((list) => {
        if (isCancelled?.()) return;
        if (list.length) {
          modelStore.mergePresetModels(
            list.map((m) => ({
              provider: m.provider,
              model: m.model,
              label: m.label,
              source: "preset" as const,
              ...(m.driver ? { driver: m.driver } : {}),
              ...(m.limits ? { limits: m.limits } : {}),
              ...(m.capabilities ? { capabilities: m.capabilities } : {}),
            })),
          );
          setPresetStatus(`已同步 ${list.length} 个后台可用预设模型`);
        } else {
          setPresetStatus(
            forceRefresh
              ? "目录已刷新：后台当前无可用预设模型（已保留本地已启用模型）"
              : "当前仅显示本地已启用的默认模型（dev GW 未配置额外预设）",
          );
        }
      })
      .catch(() => {
        if (!isCancelled?.()) setPresetStatus("使用本地可用预设清单（目录网关暂不可用）");
      })
      .finally(() => {
        if (!isCancelled?.() && forceRefresh) setPresetRefreshing(false);
      });
  };

  const refreshPresets = () => {
    setPresetStatus("刷新模型目录…");
    void syncPresetFromGateway(undefined, true);
  };

  // 挂载时拉取云端预设清单并入注册表（TERM-AG-010 / BR-AG-DATA-006）与已配置 BYOK 状态（脱敏）。
  useEffect(() => {
    let cancelled = false;
    void emitTelemetryEvent("model_config_opened", { meta: { route: "model_config" } });
    void syncPresetFromGateway(() => cancelled);
    void entSubscriptionStatus()
      .then((snapshot) => {
        if (!cancelled) setByokAllowed(snapshot.byok_allowed);
      })
      .catch((e) => {
        if (cancelled) return;
        const err = e as { reauth_required?: boolean };
        if (err?.reauth_required) acctStore.markReauthRequired();
        setByokAllowed(null);
      });
    void byokListProviders()
      .then((providers) => {
        if (!cancelled) setByokProviders(providers);
      })
      .catch((e) => {
        if (cancelled) return;
        const err = e as { code?: string; message?: string; reauth_required?: boolean };
        if (err?.reauth_required) {
          acctStore.markReauthRequired();
          setByokStatus("✗ 登录态已失效，请重新登录后管理 BYOK 密钥");
        } else if (err?.code === "ENT_BYOK_NOT_ALLOWED") {
          setByokAllowed(false);
          setByokStatus("当前订阅档位未开放 BYOK");
        } else if (err?.message) {
          setByokStatus(`✗ BYOK 状态拉取失败：${err.message}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const presetModels = models.filter((m) => m.source === "preset");
  const byokModels = models.filter((m) => m.source === "byok");
  const configuredByokSet = new Set(byokProviders.map((p) => p.provider.toLowerCase()));
  const configuredPresetProviderSet = new Set(presetModels.map((m) => m.provider.toLowerCase()));

  const add = () => {
    const m = modelName.trim();
    if (!m) return;
    const displayLabel = label.trim() || m;
    // 手动添加默认为 BYOK 来源（用户自带密钥模型；预设清单由云端下发，BR-AG-DATA-006）。
    modelStore.addModel({ provider, model: m, label: displayLabel, source: "byok" });
    setModelName("");
    setLabel("");
    setAddStatus(`✓ 已添加「${displayLabel}」，并同步到输入框选择列表`);
  };

  const saveByok = async () => {
    if (!byokKey.trim()) return;
    if (byokAllowed === false) {
      setByokStatus("当前订阅档位未开放 BYOK，无法保存密钥");
      return;
    }
    setByokStatus("上送中…");
    try {
      await uploadByok(byokProvider, byokKey);
      setByokKey(""); // 客户端不保留密钥
      setByokStatus(`✓ ${byokProvider} 密钥已送网关`);
      try {
        setByokProviders(await byokListProviders());
      } catch {
        // 刷新列表失败时保留已有视图，不清空已配置状态。
      }
      void syncPresetFromGateway();
    } catch (e) {
      const err = e as { code?: string; message?: string; reauth_required?: boolean };
      if (err?.reauth_required) {
        acctStore.markReauthRequired();
        setByokStatus("✗ 登录态已失效，请重新登录后再上送密钥");
      } else if (err?.code === "ENT_BYOK_NOT_ALLOWED") {
        setByokAllowed(false);
        setByokStatus("当前订阅档位未开放 BYOK，无法保存密钥");
      } else {
        setByokStatus(`✗ ${err?.message ?? "上送失败"}`);
      }
    }
  };

  const testByok = async (targetProvider: string) => {
    setByokTesting(targetProvider);
    setByokStatus("");
    try {
      const result = await byokTestConnection(targetProvider);
      if (result.reachable) {
        const latency = typeof result.latencyMs === "number" ? `（${result.latencyMs} ms）` : "";
        setByokTestResults((prev) => ({
          ...prev,
          [targetProvider]: { ok: true, message: `连通正常${latency}` },
        }));
      } else {
        setByokTestResults((prev) => ({
          ...prev,
          [targetProvider]: {
            ok: false,
            message: result.message || result.errorCode || "连通性测试未通过",
          },
        }));
      }
    } catch (e) {
      const err = e as { code?: string; message?: string; reauth_required?: boolean };
      if (err?.reauth_required) {
        acctStore.markReauthRequired();
        setByokTestResults((prev) => ({
          ...prev,
          [targetProvider]: { ok: false, message: "登录已失效，请重新登录" },
        }));
      } else if (err?.code === "ENT_BYOK_NOT_ALLOWED") {
        setByokAllowed(false);
        setByokTestResults((prev) => ({
          ...prev,
          [targetProvider]: { ok: false, message: "当前订阅档位未开放 BYOK" },
        }));
      } else {
        setByokTestResults((prev) => ({
          ...prev,
          [targetProvider]: { ok: false, message: err?.message ?? "连通性测试失败" },
        }));
      }
    } finally {
      setByokTesting((prev) => (prev === targetProvider ? null : prev));
    }
  };

  const removeByok = async (targetProvider: string) => {
    try {
      await byokDeleteKey(targetProvider);
      setByokProviders((prev) => prev.filter((p) => p.provider !== targetProvider));
      setByokTestResults((prev) => {
        const next = { ...prev };
        delete next[targetProvider];
        return next;
      });
      setByokStatus(`✓ ${targetProvider} 密钥已删除`);
      void syncPresetFromGateway();
    } catch (e) {
      const err = e as { code?: string; message?: string; reauth_required?: boolean };
      setByokStatus(
        err?.reauth_required
          ? "✗ 登录态已失效，请重新登录后再删除密钥"
          : `✗ ${err?.message ?? "删除失败"}`,
      );
    }
  };

  const renderModelRow = (m: (typeof models)[number]) => {
    const key = modelKey(m);
    const isSelected = selectedKey === key;
    const ctxWindow = typeof m.limits?.contextWindow === "number" ? m.limits.contextWindow : null;
    const hasVision = m.capabilities?.vision === true;
    const hasReasoning = typeof m.capabilities?.reasoning === "string" && m.capabilities.reasoning !== "none";
    const capBadges = [
      ctxWindow ? `${Math.round(ctxWindow / 1000)}K` : null,
      hasVision ? "视觉" : null,
      hasReasoning ? "推理" : null,
    ].filter(Boolean) as string[];
    const needsByokKey =
      m.source === "byok"
      && !configuredByokSet.has(m.provider.toLowerCase())
      && !configuredPresetProviderSet.has(m.provider.toLowerCase());
    return (
      <div key={key} className={`modelcfg-row${isSelected ? " is-selected" : ""}`}>
        <button
          type="button"
          className={`modelcfg-pick${isSelected ? " selected" : ""}`}
          onClick={() => modelStore.select(key)}
        >
          <span className="modelcfg-provider-tag" aria-hidden="true">
            {providerBadgeCode(m.provider)}
          </span>
          <span className="modelcfg-pick-main">
            <span className="modelcfg-pick-top">
              <span className="modelcfg-pick-label">{m.label}</span>
              {m.source === "byok" && <span className="modelcfg-src">BYOK</span>}
              {capBadges.map((b) => (
                <span key={b} className="modelcfg-cap">{b}</span>
              ))}
              {needsByokKey && (
                <span className="modelcfg-warn-pill" title={`请在下方配置 ${m.provider} 密钥后使用`}>
                  待配密钥
                </span>
              )}
            </span>
            <span className="modelcfg-key">{key}</span>
          </span>
          {isSelected && (
            <span className="modelcfg-default-tag">全局默认</span>
          )}
        </button>
        <div className="modelcfg-vision-ctrl">
          <select
            className="modelcfg-vision-select"
            aria-label={`${m.label} 视觉能力`}
            value={m.visionOverride ?? "auto"}
            onChange={(e) => modelStore.setVisionOverride(key, e.target.value as VisionOverridePref)}
            title={`当前解析结果：${resolveVisionSupport(m, visionResolutions)}`}
          >
            <option value="auto">
              视觉: 自动（{resolveVisionSupport(m, visionResolutions) === "supported" ? "支持" : resolveVisionSupport(m, visionResolutions) === "unsupported" ? "仅文本" : "未知"}）
            </option>
            <option value="supported">视觉: 支持</option>
            <option value="unsupported">视觉: 仅文本</option>
          </select>
          <button
            type="button"
            className="ghost modelcfg-probe-btn"
            disabled={probingKey === key}
            onClick={() => {
              setProbingKey(key);
              setProbeMessage("");
              void probeModelCapabilities(m.provider, m.model)
                .then((res) => {
                  modelStore.recordVisionResolution(key, res);
                  setProbeMessage(`${m.label}：${res.message || res.vision}`);
                })
                .catch((err: unknown) => {
                  const failure = err as { reauth_required?: boolean; message?: string };
                  if (failure?.reauth_required) {
                    acctStore.markReauthRequired();
                    setProbeMessage(`${m.label}：登录已失效，请重新登录后重试`);
                  } else {
                    setProbeMessage(
                      `${m.label} 探测失败：${failure?.message ?? (err instanceof Error ? err.message : "网络错误")}`,
                    );
                  }
                })
                .finally(() => setProbingKey((prev) => (prev === key ? null : prev)));
            }}
          >
            {probingKey === key ? "检测中…" : "检测视觉"}
          </button>
        </div>
        <button
          type="button"
          className="ghost modelcfg-del"
          onClick={() => modelStore.removeModel(key)}
          disabled={models.length <= 1}
          title={models.length <= 1 ? "至少保留一个模型" : "删除此模型"}
        >
          删除
        </button>
      </div>
    );
  };

  const renderCapabilityRow = (item: (typeof CAPABILITY_ITEMS)[number]) => {
    const pref = capabilityPref[item.cap];
    const currentValue = pref.mode === "explicit" ? pref.modelKey : FOLLOW_GLOBAL;
    const unavailable = pref.mode === "explicit" && !models.some((model) => modelKey(model) === pref.modelKey);
    const readonly = item.cap === "build";
    return (
      <div key={item.cap} className="modelcfg-cap-row">
        <span className="label modelcfg-cap-label">{item.label}</span>
        <select
          className="modelcfg-cap-select"
          aria-label={`${item.label} 模型`}
          value={currentValue}
          disabled={readonly}
          title={readonly ? "当前版本未接入代理构建模型选择；配置保留但不参与实际调用" : undefined}
          onChange={(e) => {
            const value = e.target.value;
            modelStore.setCapabilityPref(
              item.cap,
              value === FOLLOW_GLOBAL
                ? { mode: "followGlobal" }
                : { mode: "explicit", modelKey: value },
            );
          }}
        >
          <option value={FOLLOW_GLOBAL}>跟随全局（{models.find((model) => modelKey(model) === selectedKey)?.label ?? "当前模型不可用"}）</option>
          {unavailable && <option value={pref.modelKey}>不可用：{pref.modelKey}（请重新选择）</option>}
          {models.map((m) => {
            const key = modelKey(m);
            return (
              <option key={key} value={key}>
                {m.label}{m.source === "byok" ? "（BYOK）" : ""}
              </option>
            );
          })}
        </select>
        {unavailable && <span role="alert">所选模型已不在清单中，调用已暂停。</span>}
        {readonly && (
          <span className="muted modelcfg-note">
            当前版本未接入代理构建的模型选择；配置保留但不参与实际调用。
          </span>
        )}
      </div>
    );
  };

  const body = (
    <div className="modelcfg-stack">
      {!models.some((model) => modelKey(model) === selectedKey) && (
        <p className="modelcfg-alert" role="alert">
          全局所选模型 {selectedKey} 不可用；依赖全局的能力不会自动切换模型。
        </p>
      )}

      <section className="modelcfg-card">
        <div className="modelcfg-card-hd">
          <div>
            <h3 className="modelcfg-card-title">可用预设模型</h3>
            <p className="modelcfg-card-desc">
              仅显示后台已实际配置 API 密钥的预设模型；后续后台接入其他厂商密钥后将自动下发并显示。
            </p>
          </div>
          <div className="modelcfg-form">
            {presetStatus && <span className="modelcfg-status-pill">{presetStatus}</span>}
            {probeMessage && <span className="modelcfg-status-pill" role="status">{probeMessage}</span>}
            <button
              type="button"
              className="ghost modelcfg-probe-btn"
              onClick={refreshPresets}
              disabled={presetRefreshing}
              title="从网关强制刷新模型目录"
            >
              {presetRefreshing ? "刷新中…" : "刷新模型目录"}
            </button>
          </div>
        </div>
        <div className="modelcfg-card-body">
          {presetModels.length ? (
            presetModels.map(renderModelRow)
          ) : (
            <p className="muted modelcfg-note">暂无可用预设模型，请检查网关密钥配置或添加下方 BYOK 模型。</p>
          )}
        </div>
      </section>

      <section className="modelcfg-card">
        <div className="modelcfg-card-hd">
          <div>
            <h3 className="modelcfg-card-title">我的自定义模型（BYOK）</h3>
            <p className="modelcfg-card-desc">
              此处添加的模型会直接同步至对话框底部的模型选择列表。
            </p>
          </div>
          <span className="modelcfg-count-pill">{byokModels.length} 项</span>
        </div>
        <div className="modelcfg-card-body">
          {byokModels.length ? (
            byokModels.map(renderModelRow)
          ) : (
            <p className="muted modelcfg-note">尚未添加自定义模型，可在下方添加并配置 Provider 密钥。</p>
          )}

          <div className="modelcfg-subbox">
            <span className="modelcfg-subbox-title">添加模型</span>
            <div className="modelcfg-form">
              <select
                className="byok-provider"
                aria-label="自定义模型提供商"
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value);
                  setAddStatus("");
                }}
              >
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <input
                className="byok-input"
                placeholder="模型 ID（如 gpt-4o / claude-sonnet-4-6）"
                value={modelName}
                onChange={(e) => {
                  setModelName(e.target.value);
                  setAddStatus("");
                }}
              />
              <input
                className="byok-input modelcfg-label-input"
                placeholder="显示名（可选）"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
              <button type="button" className="modelcfg-primary-btn" onClick={add} disabled={!modelName.trim()}>
                添加
              </button>
            </div>
            {addStatus && <p className="modelcfg-ok-note">{addStatus}</p>}
          </div>
        </div>
      </section>

      <section className="modelcfg-card">
        <div className="modelcfg-card-hd">
          <div>
            <h3 className="modelcfg-card-title">Provider API 密钥（BYOK）</h3>
            <p className="modelcfg-card-desc">
              密钥仅一次性送网关安全代持，不在本地保存、不回显（X-FORBID-001）。
            </p>
          </div>
        </div>
        <div className="modelcfg-card-body">
          {byokAllowed === false && (
            <p className="modelcfg-alert" role="alert">
              当前订阅档位未开放 BYOK；服务端拒绝配置，已有密钥仍可删除。
            </p>
          )}
          <div className="modelcfg-form">
            <select
              className="byok-provider"
              value={byokProvider}
              disabled={byokAllowed === false}
              onChange={(e) => setByokProvider(e.target.value)}
            >
              {PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <input
              className="byok-input"
              type="password"
              placeholder="粘贴 provider 密钥"
              value={byokKey}
              disabled={byokAllowed === false}
              onChange={(e) => setByokKey(e.target.value)}
            />
            <button
              type="button"
              className="modelcfg-primary-btn"
              onClick={() => void saveByok()}
              disabled={!byokKey.trim() || byokAllowed === false}
            >
              保存密钥
            </button>
            {byokStatus && <span className="byok-status">{byokStatus}</span>}
          </div>

          {byokProviders.length > 0 && (
            <div className="modelcfg-byok-list">
              <span className="label">已配置 BYOK Provider</span>
              {byokProviders.map((p) => (
                <div key={p.provider} className="modelcfg-row">
                  <span className="modelcfg-pick-readonly">
                    <span>{p.provider}</span>
                    <span className="label modelcfg-key">{p.key_preview}</span>
                  </span>
                  <button
                    type="button"
                    className="ghost modelcfg-probe-btn"
                    onClick={() => void testByok(p.provider)}
                    disabled={byokTesting === p.provider || byokAllowed === false}
                  >
                    {byokTesting === p.provider ? "测试中…" : "测试连通性"}
                  </button>
                  {byokTestResults[p.provider] && (
                    <span
                      className={byokTestResults[p.provider].ok ? "modelcfg-ok-note" : "modelcfg-alert"}
                      role="status"
                    >
                      {byokTestResults[p.provider].ok ? "✓ " : "✗ "}
                      {byokTestResults[p.provider].message}
                    </span>
                  )}
                  <button type="button" className="ghost modelcfg-del" onClick={() => void removeByok(p.provider)}>
                    删除
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="modelcfg-card">
        <div className="modelcfg-card-hd">
          <div>
            <h3 className="modelcfg-card-title">能力模型偏好（BR-AG-DATA-007）</h3>
            <p className="modelcfg-card-desc">
              各项默认跟随全局默认模型；可单独指定后独立生效（辅助续写 / 局部修改 / 代理编辑 / 代理构建）。
            </p>
          </div>
        </div>
        <div className="modelcfg-card-body">
          {CAPABILITY_ITEMS.map(renderCapabilityRow)}
        </div>
      </section>
    </div>
  );

  if (embedded) {
    return <div className="modelcfg-embedded">{body}</div>;
  }

  return (
    <div className="modelcfg-overlay" onClick={onClose}>
      <div className="modelcfg" role="dialog" aria-label="模型配置" onClick={(e) => e.stopPropagation()}>
        <div className="modelcfg-head">
          <span className="modelcfg-title">模型配置</span>
          <button className="ghost modelcfg-close" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>
        {body}
      </div>
    </div>
  );
}
