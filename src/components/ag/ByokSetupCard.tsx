import { memo, useState } from "react";
import type { InteractiveCardView } from "../../store/agStore";
import { modelKey, modelStore } from "../../store/modelStore";
import {
  byokDeleteKey,
  byokTestConnection,
  uploadByok,
  type ByokConnectionTestResult,
} from "../../services/agAssistService";

const PROVIDER_DEFAULTS: Record<string, { label: string; model: string }> = {
  deepseek: { label: "DeepSeek", model: "deepseek-flash" },
  openai: { label: "OpenAI", model: "gpt-4o-mini" },
  anthropic: { label: "Anthropic", model: "claude-3-5-haiku-latest" },
  gemini: { label: "Gemini", model: "gemini-2.0-flash" },
};

function liveModelsForProvider(provider: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of modelStore.getSnapshot().models) {
    if (entry.provider === provider && entry.model && !seen.has(entry.model)) {
      seen.add(entry.model);
      out.push(entry.model);
    }
  }
  return out;
}

function defaultModelForProvider(provider: string): string {
  const live = liveModelsForProvider(provider);
  return live[0] ?? PROVIDER_DEFAULTS[provider]?.model ?? "deepseek-flash";
}

const PROVIDER_OPTIONS = Object.keys(PROVIDER_DEFAULTS);

/** 解析后端 `invoke_action` 返回的 `interactiveCard` 载荷；非标准结构返回 null。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-024
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=InteractiveCardPayload | out=ParsedCardResult | does_not=own_decision
 */
export function parseInteractiveCardResult(raw: string): InteractiveCardView | null {
  if (!raw || !raw.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const payload =
      parsed.payload && typeof parsed.payload === "object"
        ? (parsed.payload as Record<string, unknown>)
        : parsed;
    const card =
      payload.interactiveCard && typeof payload.interactiveCard === "object"
        ? (payload.interactiveCard as Record<string, unknown>)
        : null;
    if (!card || card.kind !== "byok_setup") return null;
    const defaultProvider =
      typeof card.defaultProvider === "string" && PROVIDER_DEFAULTS[card.defaultProvider]
        ? card.defaultProvider
        : "deepseek";
    const defaultModel =
      typeof card.defaultModel === "string" && card.defaultModel.trim()
        ? card.defaultModel.trim()
        : PROVIDER_DEFAULTS[defaultProvider].model;
    return {
      kind: "byok_setup",
      defaultProvider,
      defaultModel,
      userPastedKeyInChat: Boolean(card.userPastedKeyInChat),
      note:
        typeof card.note === "string" && card.note.trim()
          ? card.note.trim()
          : "密钥将直接加密上送至服务端并立即测试连通性，不会进入聊天记录或发给任何对话模型。",
    };
  } catch {
    return null;
  }
}

/** 根据明显唯一前缀（仅 sk-ant- / AIza）自动切换默认服务商；多厂商共用的 sk- 保持当前默认。 */
function inferUniqueProviderFromKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith("sk-ant-")) return "anthropic";
  if (trimmed.startsWith("AIza")) return "gemini";
  return null;
}

type CardPhase = "idle" | "testing" | "verified" | "failed";

/**
 * AE-FOLLOWUP-02 · 聊天流极简 BYOK 安全配置卡：
 * - 必填项仅 1 个 API Key（原生 password 输入框，直通 byok_upload 后立即清空内存状态，LLM 永不接触明文）；
 * - 未选服务商/模型时按默认预设配置并清晰明示（可折叠展开修改）；
 * - 强制真实连通性探活（byok_test_connection），仅探活通过才打绿勾并切换模型，失败则停留错误态并回滚失效密钥。
 */
export const ByokSetupCard = memo(function ByokSetupCard({
  card,
  onUpload = uploadByok,
  onTest = byokTestConnection,
  onDelete = byokDeleteKey,
}: {
  card: InteractiveCardView;
  onUpload?: (provider: string, key: string) => Promise<void>;
  onTest?: (provider: string, model?: string) => Promise<ByokConnectionTestResult>;
  onDelete?: (provider: string) => Promise<void>;
}) {
  const [provider, setProvider] = useState(card.defaultProvider || "deepseek");
  const [model, setModel] = useState(
    card.defaultModel || defaultModelForProvider(card.defaultProvider || "deepseek"),
  );
  const [apiKey, setApiKey] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [phase, setPhase] = useState<CardPhase>("idle");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const providerMeta = PROVIDER_DEFAULTS[provider] ?? PROVIDER_DEFAULTS.deepseek;
  const liveProviderModels = liveModelsForProvider(provider);

  const handleKeyChange = (val: string) => {
    setApiKey(val);
    if (!advancedOpen) {
      const inferred = inferUniqueProviderFromKey(val);
      if (inferred && inferred !== provider) {
        setProvider(inferred);
        setModel(defaultModelForProvider(inferred));
      }
    }
  };

  const handleProviderChange = (nextProvider: string) => {
    setProvider(nextProvider);
    setModel(defaultModelForProvider(nextProvider));
  };

  const handleSubmit = async () => {
    const keyToSend = apiKey.trim();
    if (!keyToSend || phase === "testing") return;
    setPhase("testing");
    setStatusMessage("正在加密上送并测试模型连通性…");
    setLatencyMs(null);
    // 立即清空输入框，防止明文残留在组件状态中（X-FORBID-001）
    setApiKey("");

    try {
      await onUpload(provider, keyToSend);
    } catch (err) {
      setPhase("failed");
      setStatusMessage(err instanceof Error ? err.message : "密钥上送失败，请检查网络连接后重试");
      return;
    }

    try {
      const probe = await onTest(provider, model.trim() || undefined);
      if (probe.reachable) {
        const verifiedModel = probe.model?.trim() || model.trim() || providerMeta.model;
        const opt = {
          provider,
          model: verifiedModel,
          label: `${providerMeta.label} (${verifiedModel})`,
          source: "byok" as const,
        };
        modelStore.addModel(opt);
        modelStore.select(modelKey(opt));
        setLatencyMs(probe.latencyMs ?? null);
        setPhase("verified");
        setStatusMessage(
          `已连通并切换至 ${providerMeta.label}（${verifiedModel}）`,
        );
      } else {
        // 探活未通过：绝不打绿勾，同时清理刚上送的无效密钥避免后续调用报 401
        await onDelete(provider).catch(() => {});
        setPhase("failed");
        setStatusMessage(
          probe.message || "连通性验证未通过，请核对密钥或展开修改服务商与模型后重试",
        );
      }
    } catch (err) {
      await onDelete(provider).catch(() => {});
      setPhase("failed");
      setStatusMessage(
        err instanceof Error ? err.message : "连通性测试异常，未能验证密钥可用性",
      );
    }
  };

  return (
    <div
      className={`byok-card byok-card-${phase}`}
      role="region"
      aria-label="BYOK 安全模型配置"
      style={{
        marginTop: 8,
        padding: "10px 12px",
        borderRadius: 8,
        border: "1px solid var(--border-subtle, #e2e8f0)",
        background: "var(--surface-elevated, #ffffff)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <strong style={{ fontSize: 13 }}>
          {phase === "verified" ? "✓ 模型已连通就绪" : "安全配置自定义模型（BYOK）"}
        </strong>
        <span style={{ fontSize: 11, opacity: 0.72 }}>
          默认：{providerMeta.label} · {model}
        </span>
      </div>

      <div
        style={{
          fontSize: 11,
          lineHeight: 1.45,
          color: card.userPastedKeyInChat ? "var(--status-warn, #b45309)" : "var(--text-secondary, #64748b)",
        }}
      >
        {card.note}
      </div>

      {phase !== "verified" && (
        <>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label="API Key"
              placeholder={`粘贴 ${providerMeta.label} API Key（必填）`}
              value={apiKey}
              disabled={phase === "testing"}
              onChange={(e) => handleKeyChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && apiKey.trim()) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              style={{
                flex: 1,
                minWidth: 0,
                padding: "6px 8px",
                borderRadius: 6,
                border: "1px solid var(--border-default, #cbd5e1)",
                fontSize: 12,
              }}
            />
            <button
              type="button"
              disabled={!apiKey.trim() || phase === "testing"}
              onClick={() => void handleSubmit()}
              style={{
                padding: "6px 10px",
                borderRadius: 6,
                border: "none",
                background: "var(--accent, #2563eb)",
                color: "#ffffff",
                fontSize: 12,
                cursor: !apiKey.trim() || phase === "testing" ? "not-allowed" : "pointer",
                opacity: !apiKey.trim() || phase === "testing" ? 0.55 : 1,
                whiteSpace: "nowrap",
              }}
            >
              {phase === "testing" ? "测试连通中…" : "确认并测试连通"}
            </button>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              style={{
                background: "transparent",
                border: "none",
                padding: 0,
                fontSize: 11,
                color: "var(--accent, #2563eb)",
                cursor: "pointer",
              }}
            >
              {advancedOpen ? "收起服务商与模型选项 ▴" : "修改默认服务商 / 模型 ▾"}
            </button>
          </div>

          {advancedOpen && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <select
                aria-label="服务商"
                value={provider}
                disabled={phase === "testing"}
                onChange={(e) => handleProviderChange(e.target.value)}
                style={{
                  padding: "4px 6px",
                  borderRadius: 6,
                  border: "1px solid var(--border-default, #cbd5e1)",
                  fontSize: 12,
                }}
              >
                {PROVIDER_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_DEFAULTS[p].label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="模型名称"
                list={`byok-models-${provider}`}
                value={model}
                disabled={phase === "testing"}
                onChange={(e) => setModel(e.target.value)}
                placeholder={`模型 ID（如 ${defaultModelForProvider(provider)}）`}
                style={{
                  flex: 1,
                  minWidth: 140,
                  padding: "4px 8px",
                  borderRadius: 6,
                  border: "1px solid var(--border-default, #cbd5e1)",
                  fontSize: 12,
                }}
              />
              {liveProviderModels.length > 0 && (
                <datalist id={`byok-models-${provider}`}>
                  {liveProviderModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              )}
            </div>
          )}
        </>
      )}

      {statusMessage && (
        <div
          role="status"
          style={{
            fontSize: 11,
            color:
              phase === "verified"
                ? "var(--status-ok, #15803d)"
                : phase === "failed"
                  ? "var(--status-error, #b91c1c)"
                  : "var(--text-secondary, #64748b)",
          }}
        >
          {statusMessage}
          {phase === "verified" && latencyMs !== null ? ` · 延迟 ${latencyMs}ms` : ""}
        </div>
      )}
    </div>
  );
});
