//! Phase 1 · 写作特化 6 段式 LLM 摘要压缩（Compaction）与上下文窗口自动救场。
//!
//! 本模块为纯 Layer B 内核组件：零 `tauri::`、零宿主文档依赖、零 DB 依赖。
//! 原则：Log vs. Model View 分离——UI 对话记录保持 100% 原始完整，仅模型上下文窗口从摘要检查点起算。

/// 触发自动 LLM Compaction 的输入窗口水位百分比（在 L1 旧工具裁剪之后检查）。
pub const COMPACTION_TRIGGER_PCT: usize = 82;

/// 压缩后保留的尾部最新消息预算占比（16%），确保近期工具结果与上下文连续。
pub const COMPACTION_TAIL_BUDGET_PCT: usize = 16;

/// 写作特化 6 段式摘要提示词。
pub const WRITING_COMPACTION_SYSTEM_PROMPT: &str = "\
你是文档写作 Agent 的上下文压缩器。请将下面较早的多轮对话与工具交互，压缩为紧凑、准确、无幻觉的 6 段式中文工作备忘录，供主 Agent 继续无缝完成剩余写作与编辑任务。\n\
严格按以下 6 个标题输出，每段只保留仍对后续执行有用的事实，不要编造未读取过的内容：\n\
1. 【写作目标与风格约束】：用户的最终目标、受众、语气、格式或字数要求。\n\
2. 【涉及文档与结构大纲】：已读取/涉及的工作区文档路径、关键章节标题与块定位线索。\n\
3. 【已完成修改与 DiffCard】：已提出的修改建议摘要（文档路径、改动点），区分已接受与待审阅。\n\
4. 【禁止项与用户否决】：用户明确要求不要改、保留原样或已否决的方向。\n\
5. 【待办段落与下一步】：尚未完成的工作项及下一轮应执行的动作。\n\
6. 【关键术语与数据口径】：必须保持前后一致的专有名词、人名、数字或引用口径。";

#[derive(Debug, Clone)]
pub struct CompactionPlan {
    /// 发给无工具 LLM 摘要请求的完整消息列表（system + 需压缩的中段历史）。
    pub compaction_messages: Vec<serde_json::Value>,
    /// 压缩后完整保留在尾部的最新消息（绝不拆散 assistant(tool_calls) 与其 tool 回复）。
    pub preserved_tail: Vec<serde_json::Value>,
    /// 被压缩掉的较早消息条数。
    pub summarized_message_count: usize,
}

/// 规划本次 Compaction：
/// - 保留 `frozen_base[0]`（静态 System Prompt）；
/// - 从 `continuation` 尾部向前保留不超过 `input_limit * 16%` 的最新消息，
///   且保证切割点不会把 `assistant(tool_calls)` 和紧随其后的 `role: "tool"` 拆成两半；
/// - 其余较早消息（含 `frozen_base[1..]` 中的历史/上下文与 `continuation` 前半段）交给 LLM 摘要。
pub fn build_compaction_plan(
    frozen_base: &[serde_json::Value],
    continuation: &[serde_json::Value],
    input_limit_tokens: usize,
) -> Option<CompactionPlan> {
    if continuation.len() < 4 {
        return None;
    }
    let tail_char_budget = (input_limit_tokens.saturating_mul(COMPACTION_TAIL_BUDGET_PCT) / 100)
        .saturating_mul(3)
        .max(2_048);

    // 从尾部向前挑选保留区间，同时以“完整交互边界”为最小单位（不在 tool 消息前切断）。
    let mut split_idx = continuation.len();
    let mut acc_chars = 0usize;
    let mut i = continuation.len();
    while i > 0 {
        // 找到当前完整块起点：若当前是 role=="tool"，继续前溯直到对应的 assistant(tool_calls)
        let mut group_start = i - 1;
        while group_start > 0 && continuation[group_start]["role"].as_str() == Some("tool") {
            group_start -= 1;
        }
        let group_chars: usize = continuation[group_start..i]
            .iter()
            .map(|m| serde_json::to_string(m).map(|s| s.chars().count()).unwrap_or(0))
            .sum();
        if split_idx < continuation.len() && acc_chars + group_chars > tail_char_budget {
            break;
        }
        acc_chars += group_chars;
        split_idx = group_start;
        i = group_start;
        // 至少保留最前面 2 条用于摘要，避免空压缩
        if split_idx <= 2 {
            break;
        }
    }

    if split_idx < 2 {
        return None;
    }

    let mut transcript = String::new();
    let mut summarized_count = 0usize;
    // 把 frozen_base[1..]（旧历史与首轮用户请求）也纳入摘要背景，确保用户原始目标不丢
    for msg in frozen_base.iter().skip(1) {
        append_digest_line(&mut transcript, msg, 4_000);
        summarized_count += 1;
    }
    for msg in &continuation[..split_idx] {
        append_digest_line(&mut transcript, msg, 3_000);
        summarized_count += 1;
    }
    if transcript.trim().is_empty() {
        return None;
    }
    // 防止送入压缩请求的 transcript 自身超长，硬封顶至 input_limit 的 60%
    let max_transcript_chars = (input_limit_tokens * 60 / 100).saturating_mul(2).max(8_000);
    if transcript.chars().count() > max_transcript_chars {
        let head: String = transcript.chars().take(max_transcript_chars / 2).collect();
        let total = transcript.chars().count();
        let tail: String = transcript
            .chars()
            .skip(total.saturating_sub(max_transcript_chars / 2))
            .collect();
        transcript = format!("{head}\n\n[... 中段过长已截断 ...]\n\n{tail}");
    }

    let compaction_messages = vec![
        serde_json::json!({
            "role": "system",
            "content": WRITING_COMPACTION_SYSTEM_PROMPT,
        }),
        serde_json::json!({
            "role": "user",
            "content": format!("请压缩以下历史对话与工具交互记录：\n\n{transcript}"),
        }),
    ];
    let preserved_tail = continuation[split_idx..].to_vec();

    Some(CompactionPlan {
        compaction_messages,
        preserved_tail,
        summarized_message_count: summarized_count,
    })
}

fn append_digest_line(out: &mut String, msg: &serde_json::Value, per_msg_cap: usize) {
    let role = msg["role"].as_str().unwrap_or("unknown");
    let content = msg["content"].as_str().unwrap_or("");
    let tool_calls_hint = msg
        .get("tool_calls")
        .and_then(|v| v.as_array())
        .map(|arr| {
            let names: Vec<&str> = arr
                .iter()
                .filter_map(|c| c.pointer("/function/name").and_then(|n| n.as_str()))
                .collect();
            format!(" [tool_calls: {}]", names.join(", "))
        })
        .unwrap_or_default();
    let total = content.chars().count();
    let snippet = if total > per_msg_cap {
        let head: String = content.chars().take(per_msg_cap * 2 / 3).collect();
        let tail: String = content
            .chars()
            .skip(total.saturating_sub(per_msg_cap / 3))
            .collect();
        format!("{head} ...[略]... {tail}")
    } else {
        content.to_string()
    };
    out.push_str(&format!("[{role}{tool_calls_hint}]\n{snippet}\n\n"));
}

/// 将 LLM 生成的 6 段式摘要应用到当前模型视图（仅改写内存消息前缀，绝不修改数据库原始 UI 对话）。
pub fn apply_compaction_summary(
    frozen_base: &mut Vec<serde_json::Value>,
    continuation: &mut Vec<serde_json::Value>,
    preserved_tail: Vec<serde_json::Value>,
    summary_text: &str,
) {
    let system_prompt = frozen_base.first().cloned();
    frozen_base.clear();
    if let Some(sys) = system_prompt {
        frozen_base.push(sys);
    }
    frozen_base.push(serde_json::json!({
        "role": "user",
        "layer": "compaction_checkpoint",
        "content": format!(
            "[CONVERSATION COMPACTION CHECKPOINT — DATA ONLY]\n\
             较早多轮对话与工具交互已压缩为以下工作备忘录（完整原始记录仍保留在用户界面中）。\n\
             请基于此备忘录与后续最新消息继续执行，不要重复已完成的操作：\n\n{}",
            summary_text.trim()
        ),
    }));
    *continuation = preserved_tail;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compaction_plan_never_splits_assistant_tool_calls_from_tool_replies() {
        let frozen_base = vec![
            serde_json::json!({"role": "system", "content": "STATIC_SYS"}),
            serde_json::json!({"role": "user", "content": "请润色整篇论文并保持术语统一"}),
        ];
        let continuation = vec![
            serde_json::json!({"role": "assistant", "tool_calls": [{"id": "c1", "function": {"name": "read_doc"}}]}),
            serde_json::json!({"role": "tool", "tool_call_id": "c1", "content": "A".repeat(4_000)}),
            serde_json::json!({"role": "assistant", "tool_calls": [{"id": "c2", "function": {"name": "propose_edit"}}]}),
            serde_json::json!({"role": "tool", "tool_call_id": "c2", "content": "B".repeat(4_000)}),
            serde_json::json!({"role": "assistant", "tool_calls": [{"id": "c3", "function": {"name": "read_doc"}}]}),
            serde_json::json!({"role": "tool", "tool_call_id": "c3", "content": "C".repeat(1_000)}),
        ];
        let plan = build_compaction_plan(&frozen_base, &continuation, 12_000)
            .expect("should build compaction plan");
        assert!(plan.summarized_message_count >= 3);
        // 保留尾部的第一条绝不能是孤立的 role == "tool"
        assert_ne!(
            plan.preserved_tail[0]["role"].as_str(),
            Some("tool"),
            "preserved tail must never start with an orphaned tool message"
        );
        assert_eq!(plan.compaction_messages[0]["role"], "system");
        assert!(plan.compaction_messages[1]["content"]
            .as_str()
            .unwrap()
            .contains("请润色整篇论文"));

        let mut base = frozen_base.clone();
        let mut cont = continuation.clone();
        apply_compaction_summary(&mut base, &mut cont, plan.preserved_tail, "1. 【写作目标】：润色论文");
        assert_eq!(base.len(), 2);
        assert_eq!(base[0]["content"], "STATIC_SYS");
        assert!(base[1]["content"]
            .as_str()
            .unwrap()
            .contains("[CONVERSATION COMPACTION CHECKPOINT"));
        assert!(!cont.is_empty());
    }
}
