//! Phase 1 · 真实 TokenUsage 锚定计量器、Retry-After 退避计算与上下文溢出检测。
//!
//! 本模块为纯 Layer B 内核组件：零 `tauri::`、零宿主文档依赖、零网络/DB 依赖。

use crate::ipc::IpcError;

/// 真实 Provider Usage 锚定计量器：
/// - 首轮未收到 Provider 真实回执前，退回字符估算（兼容既有测试）；
/// - 一旦收到上一轮真实 `promptTokens`，即以真实值为锚点，仅对新增字符做 CJK 敏感增量估算，
///   消除中文场景下 `chars/4` 低估 2~3 倍的失真。
/**
 * @GOV
 * codes:    BR-AG-DATA-002-DATA-AG-AG-TURN-091
 * type:     DATA
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-002
 * term_ref: TERM-AG-001
 * boundary: in=ProviderUsagePromptTokensAndSerializedMessages | out=AnchoredTokenEstimateAndRetryAfterDelay | effect=memory | does_not=callProviderOrMutateMessages | consumer=BR-AG-DATA-002
 */
#[derive(Debug, Default, Clone)]
pub struct TokenMeter {
    last_prompt_tokens: Option<usize>,
    last_anchored_chars: usize,
    last_anchored_images: usize,
    last_cache_read_tokens: Option<usize>,
    last_cache_write_tokens: Option<usize>,
}

/// 单张多模态图片的保守视觉 Token 预算（对齐 DeepSeek v41 MAX_IMAGE_TOKENS = 1024），
/// 避免将 base64 data URI 误按纯文本 chars/4 高估 50 倍或将短 URL 严重低估。
pub const IMAGE_TOKEN_ESTIMATE: usize = 1_024;

impl TokenMeter {
    pub fn record_provider_usage(
        &mut self,
        prompt_tokens: usize,
        cache_read_tokens: Option<usize>,
        cache_write_tokens: Option<usize>,
        sent_serialized_chars: usize,
    ) {
        let prev_est = if self.last_anchored_chars > 0 {
            self.last_prompt_tokens
        } else {
            Some(sent_serialized_chars.div_ceil(4))
        };
        self.last_prompt_tokens = Some(prompt_tokens);
        self.last_anchored_chars = sent_serialized_chars;
        self.last_anchored_images = 0;
        self.last_cache_read_tokens = cache_read_tokens;
        self.last_cache_write_tokens = cache_write_tokens;
        if super::dev_log::track_a_enabled() {
            let cache_read = cache_read_tokens.unwrap_or(0);
            let cache_write = cache_write_tokens.unwrap_or(0);
            let cache_hit_ratio_bps = if prompt_tokens > 0 {
                cache_read.saturating_mul(10_000) / prompt_tokens
            } else {
                0
            };
            let drift_pct = prev_est
                .filter(|&est| est > 0)
                .map(|est| {
                    let diff = prompt_tokens.abs_diff(est);
                    (diff.saturating_mul(100) / est) as u64
                })
                .unwrap_or(0);
            super::dev_log::emit(
                "AG_CONTEXT",
                "INFO",
                None,
                None,
                None,
                "meter.anchored",
                &format!(
                    "prompt_tok={prompt_tokens} cache_read={cache_read} hit_bps={cache_hit_ratio_bps} drift={drift_pct}%"
                ),
                None,
                Some(serde_json::json!({
                    "actualPromptTokens": prompt_tokens,
                    "prevEstimatedTokens": prev_est.unwrap_or(0),
                    "driftPct": drift_pct,
                    "cacheReadTokens": cache_read,
                    "cacheWriteTokens": cache_write,
                    "cacheHitRatioBps": cache_hit_ratio_bps,
                    "meterAnchored": true,
                })),
            );
        }
    }

    pub fn record_anchored_images(&mut self, image_count: usize) {
        self.last_anchored_images = image_count;
    }

    /// 压缩或大幅重构前缀后清空锚点，下一轮重新锚定。
    pub fn reset_anchor(&mut self) {
        self.last_prompt_tokens = None;
        self.last_anchored_chars = 0;
        self.last_anchored_images = 0;
    }

    pub fn last_prompt_tokens(&self) -> Option<usize> {
        self.last_prompt_tokens
    }

    pub fn last_cache_read_tokens(&self) -> Option<usize> {
        self.last_cache_read_tokens
    }

    pub fn last_cache_write_tokens(&self) -> Option<usize> {
        self.last_cache_write_tokens
    }

    /// 计算当前消息与工具表的估算 Token（优先用真实 Provider promptTokens 锚定，图片按视觉预算计价）。
    pub fn estimate_tokens(
        &self,
        messages: &[serde_json::Value],
        tools: &serde_json::Value,
    ) -> usize {
        let (cur_chars, non_ascii_chars, image_count) = count_serialized_chars_and_images(messages, tools);
        let image_tokens = image_count.saturating_mul(IMAGE_TOKEN_ESTIMATE);
        match self.last_prompt_tokens {
            Some(base_tokens) if self.last_anchored_chars > 0 => {
                // 先剥离锚定时已计入的图片固定预算，避免文本缩容按比例缩放时错误压缩图片 token。
                let anchored_image_tokens =
                    self.last_anchored_images.saturating_mul(IMAGE_TOKEN_ESTIMATE);
                let base_text_tokens = base_tokens.saturating_sub(anchored_image_tokens);
                let text_est = if cur_chars >= self.last_anchored_chars {
                    let delta_chars = cur_chars - self.last_anchored_chars;
                    // 保守估算新增部分（兼顾中英文混合，约 2.5 chars/token，即 delta * 2 / 5）
                    let delta_tokens = (delta_chars.saturating_mul(2)).div_ceil(5);
                    base_text_tokens.saturating_add(delta_tokens)
                } else {
                    // 裁剪/压缩后字符数下降：仅对纯文本部分按锚定时的真实密度等比缩减
                    let scaled = (base_text_tokens as u128)
                        .saturating_mul(cur_chars as u128)
                        .div_ceil(self.last_anchored_chars as u128);
                    usize::try_from(scaled).unwrap_or(usize::MAX)
                };
                text_est.saturating_add(image_tokens)
            }
            _ => {
                // 未锚定时：若未出现大量非 ASCII，保持 chars/4 兼容；否则按 ASCII/4 + 非ASCII/2 估算
                let text_tokens = if non_ascii_chars == 0 {
                    cur_chars.div_ceil(4)
                } else {
                    let ascii = cur_chars.saturating_sub(non_ascii_chars);
                    ascii.div_ceil(4).saturating_add(non_ascii_chars.div_ceil(2))
                };
                text_tokens.saturating_add(image_tokens)
            }
        }
    }
}

pub fn count_images(messages: &[serde_json::Value]) -> usize {
    count_serialized_chars_and_images(messages, &serde_json::Value::Null).2
}

pub fn serialized_chars_len(messages: &[serde_json::Value], tools: &serde_json::Value) -> usize {
    count_serialized_chars_and_images(messages, tools).0
}

fn count_serialized_chars_and_images(
    messages: &[serde_json::Value],
    tools: &serde_json::Value,
) -> (usize, usize, usize) {
    let mut total = 0usize;
    let mut non_ascii = 0usize;
    let mut images = 0usize;
    let mut count_str = |s: &str| {
        for ch in s.chars() {
            total += 1;
            if !ch.is_ascii() {
                non_ascii += 1;
            }
        }
    };
    for msg in messages {
        if let Some(parts) = msg.get("content").and_then(|v| v.as_array()) {
            // 多模态消息：剥离 image_url 的巨大 base64 载荷，改由 image_count 按视觉 Token 计价。
            let mut stripped = msg.clone();
            let mut text_parts = Vec::with_capacity(parts.len());
            for part in parts {
                if part.get("type").and_then(|v| v.as_str()) == Some("image_url") {
                    images += 1;
                } else {
                    text_parts.push(part.clone());
                }
            }
            stripped["content"] = serde_json::Value::Array(text_parts);
            if let Ok(s) = serde_json::to_string(&stripped) {
                count_str(&s);
            }
        } else if let Ok(s) = serde_json::to_string(msg) {
            count_str(&s);
        }
    }
    if let Ok(s) = serde_json::to_string(tools) {
        count_str(&s);
    }
    (total, non_ascii, images)
}

/// 合并本地指数退避与服务端 `Retry-After`，上限 30 秒，防止限流风暴（并轨至 `ag::core::resilience` 单一真相源）。
pub fn compute_effective_retry_delay_ms(
    base_backoff_ms: u64,
    retry_after_ms: Option<u64>,
) -> u64 {
    crate::ag::core::resilience::compute_effective_retry_delay_ms(base_backoff_ms, retry_after_ms)
}

/// 识别上游模型返回的上下文窗口溢出错误，供自动 Compaction 救场使用（并轨至 `ag::core::resilience` 单一真相源）。
pub fn is_context_window_exceeded(error: &IpcError) -> bool {
    crate::ag::core::resilience::is_context_window_exceeded_code_msg(&error.code, &error.message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_meter_anchors_on_real_provider_usage_and_tracks_deltas() {
        let mut meter = TokenMeter::default();
        let tools = serde_json::json!([]);
        let base_msgs = vec![
            serde_json::json!({"role": "system", "content": "sys"}),
            serde_json::json!({"role": "user", "content": "请帮我润色这篇万字中文报告"}),
        ];
        let sent_chars = serialized_chars_len(&base_msgs, &tools);
        // 假设真实上游回报 12,000 promptTokens
        meter.record_provider_usage(12_000, Some(9_600), Some(2_400), sent_chars);
        assert_eq!(meter.last_prompt_tokens(), Some(12_000));
        assert_eq!(meter.last_cache_read_tokens(), Some(9_600));
        assert_eq!(meter.estimate_tokens(&base_msgs, &tools), 12_000);

        // 追加 1000 字符新消息，应按锚点 + 增量（约 +400 tokens）递增
        let mut extended = base_msgs.clone();
        extended.push(serde_json::json!({"role": "tool", "content": "中".repeat(1_000)}));
        let est_after_add = meter.estimate_tokens(&extended, &tools);
        assert!(est_after_add > 12_350 && est_after_add < 12_500);

        // 压缩后字符数减半，按真实密度等比下降
        let shrunk = vec![serde_json::json!({"role": "system", "content": "s"})];
        assert!(meter.estimate_tokens(&shrunk, &tools) < 12_000);
    }

    #[test]
    fn effective_retry_delay_respects_retry_after_and_caps_at_30s() {
        assert_eq!(compute_effective_retry_delay_ms(500, None), 500);
        assert_eq!(compute_effective_retry_delay_ms(500, Some(3_000)), 3_000);
        assert_eq!(compute_effective_retry_delay_ms(2_000, Some(1_000)), 2_000);
        assert_eq!(compute_effective_retry_delay_ms(500, Some(90_000)), 30_000);
    }

    #[test]
    fn detects_upstream_context_window_overflow_errors() {
        let openai = IpcError::new(
            "HTTP_400",
            "This model's maximum context length is 65536 tokens. context_length_exceeded",
            false,
            false,
        );
        assert!(is_context_window_exceeded(&openai));
        let anthropic = IpcError::new("HTTP_400", "prompt is too long: 150000 tokens", false, false);
        assert!(is_context_window_exceeded(&anthropic));
        let unrelated = IpcError::new("HTTP_400", "invalid json schema", false, false);
        assert!(!is_context_window_exceeded(&unrelated));
    }

    #[test]
    fn multimodal_base64_images_use_fixed_vision_token_budget_instead_of_base64_length() {
        let meter = TokenMeter::default();
        let tools = serde_json::json!([]);
        let huge_base64 = format!("data:image/png;base64,{}", "A".repeat(200_000));
        let msgs = vec![serde_json::json!({
            "role": "user",
            "content": [
                {"type": "text", "text": "请分析这张图表"},
                {"type": "image_url", "image_url": {"url": huge_base64}}
            ]
        })];
        let est = meter.estimate_tokens(&msgs, &tools);
        // 应按 1024 视觉 token + 少量文本估算，绝不应把 200KB base64 算成 50,000 tokens
        assert!(est >= IMAGE_TOKEN_ESTIMATE && est < IMAGE_TOKEN_ESTIMATE + 100);
    }
}
