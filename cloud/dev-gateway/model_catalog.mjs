// 统一模型目录（Adapter V2 SSOT）：集中声明全部预设模型的驱动类型、容量上限、超时与能力位，
// 供 GET /models 下发至 Rust 客户端与前端缓存，消除多端硬编码漂移。

export const MODEL_CATALOG = [
  {
    provider: 'deepseek',
    model: 'deepseek-flash',
    label: 'DeepSeek Flash',
    source: 'preset',
    driver: 'deepseek-messages',
    limits: {
      contextWindow: 147_000,
      maxOutputTokens: 16_384,
      thinkingMaxOutputTokens: 16_384,
      thinkingMaxOutputTiers: {
        compact: 8_192,
        tool: 8_192,
        standard: 16_384,
        extended: 16_384,
      },
      maxTokensParam: 'max_tokens',
      roundDeadlineSecs: 180,
      streamIdleDeadlineSecs: 60,
    },
    capabilities: {
      tools: true,
      parallelTools: true,
      // 2026-12-08 实测核验：上游 /models 声明 input_modalities 含 image；同一 Key 下
      // OpenAI image_url 与 Anthropic Messages image 两条渠道均能准确读图，故恢复原生视觉。
      vision: true,
      visionSupport: 'supported',
      pdf: false,
      promptCache: 'auto_prefix',
      reasoning: 'deepseek_cot',
      requiresReasoningReplay: true,
      supportsStreamIncludeUsage: true,
    },
  },
  {
    provider: 'deepseek',
    // 上游（api.deepseek.com）只接受 deepseek-flash 与 deepseek-v4-pro 两个模型名；
    // 旧值 deepseek-pro 会被上游以 invalid_request_error 拒绝，禁止再写回。
    model: 'deepseek-v4-pro',
    label: 'DeepSeek Pro',
    source: 'preset',
    driver: 'deepseek-messages',
    limits: {
      contextWindow: 147_000,
      // 非思考模式或显式关闭思考时的物理输出上限；思考模式启用时由网关按 thinkingMaxOutputTokens / 分级上限封顶，
      // 防止客户端默认透传 65536 导致单轮 CoT 推理无限膨胀阻塞 3 分钟以上。
      maxOutputTokens: 65_536,
      thinkingMaxOutputTokens: 16_384,
      thinkingMaxOutputTiers: {
        compact: 8_192,
        tool: 8_192,
        standard: 16_384,
        extended: 32_768,
      },
      maxTokensParam: 'max_tokens',
      roundDeadlineSecs: 1_200,
      streamIdleDeadlineSecs: 300,
    },
    capabilities: {
      tools: true,
      parallelTools: true,
      // 2026-12-08 实测核验：上游 /models 声明 input_modalities 仅含 text；
      // 且收到图片时返回 HTTP 200 并静默丢弃（prompt token 增量仅 +5），必须如实标为不支持。
      vision: false,
      visionSupport: 'unsupported',
      // 方案 B：不伪装原生视觉，改由同 Key 的原生视觉模型做只读观察转译（AG-VISION-OBSERVER-BRIDGE-01）。
      observerBridge: {
        provider: 'deepseek',
        model: 'deepseek-flash',
        maxImages: 3,
        maxImageBytes: 4 * 1024 * 1024,
        maxTotalBytes: 8 * 1024 * 1024,
        maxOutputTokens: 1200,
        timeoutMs: 30000,
      },
      pdf: false,
      promptCache: 'auto_prefix',
      reasoning: 'deepseek_cot',
      requiresReasoningReplay: true,
      supportsStreamIncludeUsage: true,
    },
  },
  {
    provider: 'openai',
    model: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    source: 'preset',
    driver: 'openai-chat',
    limits: {
      contextWindow: 112_000,
      maxOutputTokens: 16_384,
      maxTokensParam: 'max_tokens',
      roundDeadlineSecs: 150,
      streamIdleDeadlineSecs: 45,
    },
    capabilities: {
      tools: true,
      parallelTools: true,
      vision: true,
      visionSupport: 'supported',
      pdf: false,
      promptCache: 'openai_key',
      reasoning: 'none',
      requiresReasoningReplay: false,
      supportsStreamIncludeUsage: true,
    },
  },
  {
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
    label: 'Claude Sonnet',
    source: 'preset',
    driver: 'anthropic',
    limits: {
      contextWindow: 160_000,
      maxOutputTokens: 16_384,
      maxTokensParam: 'max_tokens',
      roundDeadlineSecs: 180,
      streamIdleDeadlineSecs: 60,
    },
    capabilities: {
      tools: true,
      parallelTools: true,
      vision: true,
      visionSupport: 'supported',
      pdf: true,
      promptCache: 'anthropic_ephemeral',
      reasoning: 'anthropic_thinking',
      requiresReasoningReplay: true,
      supportsStreamIncludeUsage: false,
    },
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    source: 'preset',
    driver: 'gemini',
    limits: {
      contextWindow: 160_000,
      maxOutputTokens: 16_384,
      maxTokensParam: 'max_tokens',
      roundDeadlineSecs: 180,
      streamIdleDeadlineSecs: 60,
    },
    capabilities: {
      tools: true,
      parallelTools: true,
      vision: true,
      visionSupport: 'supported',
      pdf: true,
      promptCache: 'gemini_cached',
      reasoning: 'gemini_thinking',
      requiresReasoningReplay: true,
      supportsStreamIncludeUsage: false,
    },
  },
];

export function getModelDescriptor(provider, model) {
  if (!model) return null;
  return MODEL_CATALOG.find(
    (entry) => (!provider || entry.provider === provider) && entry.model === model,
  ) ?? null;
}
