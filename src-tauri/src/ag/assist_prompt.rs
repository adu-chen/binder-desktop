//! AG-ASSIST 的轻量请求消息构造；不执行门禁、网络调用或状态转移。

const ASSIST_ANCHOR_FINGERPRINT_CAP: usize = 600;
const ASSIST_PREFIX_CAP: usize = 2_400;
const ASSIST_SELECTION_CAP: usize = 6_000;
const ASSIST_INSTRUCTION_CAP: usize = 1_000;

fn cap_tail(text: &str, max_chars: usize) -> String {
    let total = text.chars().count();
    if total <= max_chars {
        return text.to_string();
    }
    text.chars().skip(total - max_chars).collect()
}

fn cap_head(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    text.chars().take(max_chars).collect()
}

fn cap_head_tail(text: &str, max_chars: usize) -> String {
    let total = text.chars().count();
    if total <= max_chars {
        return text.to_string();
    }
    let head_len = max_chars * 2 / 3;
    let tail_len = max_chars.saturating_sub(head_len);
    let head: String = text.chars().take(head_len).collect();
    let tail: String = text.chars().skip(total - tail_len).collect();
    let omitted = total.saturating_sub(head_len + tail_len);
    format!("{head}\n…[已省略 {omitted} 字符]…\n{tail}")
}

pub(super) struct AssistPromptInput<'a> {
    pub(super) kind: &'a str,
    pub(super) doc_path: Option<&'a str>,
    pub(super) instruction: Option<&'a str>,
    pub(super) selection: Option<&'a str>,
    pub(super) prefix: Option<&'a str>,
    pub(super) before: Option<&'a str>,
    pub(super) after: Option<&'a str>,
    pub(super) base_text: Option<&'a str>,
}

/**
 * @GOV
 * codes:    BR-AG-DATA-002-DATA-AG-AG-ASSIST-011
 * type:     DATA
 * chain:    AG-ASSIST
 * rules:    BR-AG-DATA-002
 * boundary: in=AssistPromptInput | out=KindSpecificAssistGatewayMessages(noConversationHistory) | consumer=BR-AG-DATA-002
 */
pub(super) fn build_assist_messages(input: AssistPromptInput<'_>) -> serde_json::Value {
    let system_prompt = if input.kind == "autocomplete" {
        super::prompts::SYSTEM_PROMPT_AUTOCOMPLETE
    } else {
        super::prompts::SYSTEM_PROMPT_INLINE_ASSIST
    };
    let before = cap_tail(input.before.unwrap_or(""), ASSIST_ANCHOR_FINGERPRINT_CAP);
    let after = cap_head(input.after.unwrap_or(""), ASSIST_ANCHOR_FINGERPRINT_CAP);
    let raw_context = format!(
        "doc={}\n锚点前文指纹：{}\n锚点后文指纹：{}",
        input.doc_path.unwrap_or(""),
        before,
        after
    );
    let context = format!(
        "【定位上下文】\n{}",
        super::context::fence_data_only("editor_anchor", &raw_context)
    );
    let instruction = cap_head(input.instruction.unwrap_or_default(), ASSIST_INSTRUCTION_CAP);
    let prefix = cap_tail(input.prefix.unwrap_or_default(), ASSIST_PREFIX_CAP);
    let fenced_prefix = super::context::fence_data_only("editor_prefix", &prefix);
    let user = if input.kind == "inline" {
        let base = input
            .base_text
            .filter(|text| !text.trim().is_empty())
            .unwrap_or_else(|| input.selection.unwrap_or_default());
        if input.selection.unwrap_or_default().trim().is_empty() && base.trim().is_empty() {
            format!(
                "{context}\n【插入指令】{instruction}\n【光标前文本】\n{fenced_prefix}\n请只返回要插入到光标处的正文。"
            )
        } else {
            let bounded_base = cap_head_tail(base, ASSIST_SELECTION_CAP);
            let fenced_base = super::context::fence_data_only("editor_selection", &bounded_base);
            format!(
                "{context}\n【修改指令】{instruction}\n【基底文本】\n{fenced_base}\n请只返回修改后的正文。"
            )
        }
    } else {
        format!(
            "{context}\n【续写以下文本，只给续写部分】\n{fenced_prefix}\n请生成 3 个不同候选，每个 50-100 字。只返回 JSON 字符串数组，不要解释。"
        )
    };
    serde_json::json!([
        { "role": "system", "content": system_prompt },
        { "role": "user", "content": user },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-002
    #[test]
    fn inline_message_prefers_refinement_base_text() {
        let messages = build_assist_messages(AssistPromptInput {
            kind: "inline",
            doc_path: Some("a.md"),
            instruction: Some("改写"),
            selection: Some("原选区"),
            prefix: None,
            before: None,
            after: None,
            base_text: Some("上一轮候选"),
        });
        assert!(messages[1]["content"]
            .as_str()
            .unwrap()
            .contains("上一轮候选"));
    }

    // covers: BR-AG-STATE-003
    #[test]
    fn autocomplete_message_keeps_json_candidate_contract() {
        let messages = build_assist_messages(AssistPromptInput {
            kind: "autocomplete",
            doc_path: Some("a.md"),
            instruction: None,
            selection: None,
            prefix: Some("开头"),
            before: None,
            after: None,
            base_text: None,
        });
        let user = messages[1]["content"].as_str().unwrap();
        assert!(user.contains("3 个不同候选"));
        assert!(user.contains("JSON 字符串数组"));
    }

    // covers: BR-AG-DATA-002
    #[test]
    fn assist_messages_omit_host_internal_coordinates() {
        for kind in ["inline", "autocomplete"] {
            let messages = build_assist_messages(AssistPromptInput {
                kind,
                doc_path: Some("notes/a.md"),
                instruction: Some("润色"),
                selection: Some("原句"),
                prefix: Some("前文"),
                before: Some("上一段"),
                after: Some("下一段"),
                base_text: None,
            });
            let user = messages[1]["content"].as_str().unwrap();
            for forbidden in ["load_seq", "block_id", "range="] {
                assert!(
                    !user.contains(forbidden),
                    "assist prompt不应泄漏宿主坐标 {forbidden}"
                );
            }
        }
    }

    // covers: BR-AG-DATA-002
    #[test]
    fn assist_messages_cap_oversized_selection_and_prefix() {
        let huge = "甲".repeat(20_000);
        let messages = build_assist_messages(AssistPromptInput {
            kind: "inline",
            doc_path: Some("notes/a.md"),
            instruction: Some("润色"),
            selection: Some(&huge),
            prefix: Some(&huge),
            before: Some(&huge),
            after: Some(&huge),
            base_text: None,
        });
        let user = messages[1]["content"].as_str().unwrap();
        assert!(user.contains("已省略"));
        assert!(user.chars().count() < 9_000);
    }
}
