//! M2-WP2.1 · 声明式 Skill 资产注册表与 `load_skill` 一等工具执行器。
//!
//! 职责边界：
//! - 将垂类写作规范、深度排版工艺与多步骤 SOP 从 Rust 代码解耦为独立 Markdown 资产（`resources/skills/`）；
//! - 发布态零 I/O 读取编译期 `include_str!`，开发态支持 `BINDER_SKILL_DIR` 热加载（严格校验路径防穿越）；
//! - `RuntimeControl` 仅注入 ≤220 tok 极薄目录索引，由模型自主调用 `load_skill` 按需拉取正文；
//! - 正文经 `role: "tool"` 尾追加，0% 击穿 L0/L1/CurrentDocument 前缀 KV-Cache，单次 ≤3 个、单回合硬封顶 ≤2,500 tok。

use super::prompt_packs::estimate_cjk_tokens;
use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::BTreeSet;
use std::path::PathBuf;

/// 单次 `load_skill` 允许请求的最大 Skill 数量。
pub const MAX_SKILLS_PER_CALL: usize = 3;
/// 单回合所有已加载 Skill 累计 Token 硬预算上限。
pub const MAX_SKILL_TOKENS_PER_TURN: usize = 2_500;
/// 注入 `RuntimeControl` 的极薄目录索引 Token 预算上限。
pub const SKILL_DIRECTORY_MAX_TOKENS: usize = 260;

#[derive(Debug, Clone, Copy)]
struct EmbeddedSkillAsset {
    id: &'static str,
    rel_path: &'static str,
    embedded: &'static str,
}

const EMBEDDED_SKILLS: &[EmbeddedSkillAsset] = &[
    EmbeddedSkillAsset {
        id: "sop/editorial-docx",
        rel_path: "sop/editorial-docx.md",
        embedded: include_str!("../../resources/skills/sop/editorial-docx.md"),
    },
    EmbeddedSkillAsset {
        id: "sop/project-build",
        rel_path: "sop/project-build.md",
        embedded: include_str!("../../resources/skills/sop/project-build.md"),
    },
    EmbeddedSkillAsset {
        id: "sop/multi-source-research",
        rel_path: "sop/multi-source-research.md",
        embedded: include_str!("../../resources/skills/sop/multi-source-research.md"),
    },
    EmbeddedSkillAsset {
        id: "sop/structural-refactor",
        rel_path: "sop/structural-refactor.md",
        embedded: include_str!("../../resources/skills/sop/structural-refactor.md"),
    },
    EmbeddedSkillAsset {
        id: "sop/visual-self-check",
        rel_path: "sop/visual-self-check.md",
        embedded: include_str!("../../resources/skills/sop/visual-self-check.md"),
    },
    EmbeddedSkillAsset {
        id: "domain/official-doc",
        rel_path: "domain/official-doc.md",
        embedded: include_str!("../../resources/skills/domain/official-doc.md"),
    },
    EmbeddedSkillAsset {
        id: "domain/contract-review",
        rel_path: "domain/contract-review.md",
        embedded: include_str!("../../resources/skills/domain/contract-review.md"),
    },
    EmbeddedSkillAsset {
        id: "domain/academic-paper",
        rel_path: "domain/academic-paper.md",
        embedded: include_str!("../../resources/skills/domain/academic-paper.md"),
    },
    EmbeddedSkillAsset {
        id: "domain/fiction-creative",
        rel_path: "domain/fiction-creative.md",
        embedded: include_str!("../../resources/skills/domain/fiction-creative.md"),
    },
    EmbeddedSkillAsset {
        id: "domain/data-analysis-report",
        rel_path: "domain/data-analysis-report.md",
        embedded: include_str!("../../resources/skills/domain/data-analysis-report.md"),
    },
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillDescriptor {
    pub id: String,
    pub title: String,
    pub dimension: String,
    pub summary: String,
    pub max_tokens: usize,
    pub recommended_tools: Vec<String>,
    pub body: String,
    pub asset_source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadSkillOutcome {
    pub json_receipt: String,
    pub newly_loaded_ids: Vec<String>,
    pub newly_loaded_tokens: usize,
    pub total_loaded_count: usize,
    pub total_loaded_tokens: usize,
    pub asset_source: &'static str,
}

fn is_safe_skill_id(id: &str) -> bool {
    let parts: Vec<&str> = id.split('/').collect();
    if parts.len() != 2 {
        return false;
    }
    parts.iter().all(|seg| {
        !seg.is_empty()
            && seg.len() <= 48
            && seg
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    })
}

fn parse_quoted_str(raw: &str) -> String {
    let trimmed = raw.trim();
    if (trimmed.starts_with('"') && trimmed.ends_with('"'))
        || (trimmed.starts_with('\'') && trimmed.ends_with('\''))
    {
        if trimmed.len() >= 2 {
            return trimmed[1..trimmed.len() - 1].to_string();
        }
    }
    trimmed.to_string()
}

fn parse_inline_list(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(trimmed);
    inner
        .split(',')
        .map(parse_quoted_str)
        .filter(|s| !s.is_empty())
        .collect()
}

fn parse_skill_markdown(
    fallback_id: &str,
    raw: &str,
    asset_source: &str,
) -> Option<SkillDescriptor> {
    let normalized = raw.replace("\r\n", "\n");
    let rest = normalized.strip_prefix("---\n")?;
    let end_idx = rest.find("\n---\n")?;
    let frontmatter = &rest[..end_idx];
    let body = rest[end_idx + 5..].trim().to_string();
    if body.is_empty() {
        return None;
    }

    let mut id = fallback_id.to_string();
    let mut title = String::new();
    let mut dimension = "sop".to_string();
    let mut summary = String::new();
    let mut max_tokens = 600usize;
    let mut recommended_tools = Vec::new();

    for line in frontmatter.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((k, v)) = trimmed.split_once(':') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        match key {
            "id" => id = parse_quoted_str(val),
            "title" => title = parse_quoted_str(val),
            "dimension" => dimension = parse_quoted_str(val),
            "summary" => summary = parse_quoted_str(val),
            "max_tokens" => {
                if let Ok(n) = val.trim().parse::<usize>() {
                    max_tokens = n.clamp(100, 1_500);
                }
            }
            "recommended_tools" => recommended_tools = parse_inline_list(val),
            _ => {}
        }
    }

    if !is_safe_skill_id(&id) || summary.is_empty() {
        return None;
    }
    if title.is_empty() {
        title = id.clone();
    }
    Some(SkillDescriptor {
        id,
        title,
        dimension,
        summary,
        max_tokens,
        recommended_tools,
        body,
        asset_source: asset_source.to_string(),
    })
}

fn load_raw_skill_text(
    skill_id: &str,
    rel_path: &str,
    embedded: Option<&'static str>,
) -> Option<(Cow<'static, str>, &'static str)> {
    if !is_safe_skill_id(skill_id) {
        return None;
    }
    if let Ok(dir) = std::env::var("BINDER_SKILL_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            let base = PathBuf::from(trimmed);
            let candidate = base.join(rel_path);
            if let (Ok(canon_base), Ok(canon_cand)) =
                (std::fs::canonicalize(&base), std::fs::canonicalize(&candidate))
            {
                if canon_cand.starts_with(&canon_base) {
                    if let Ok(text) = std::fs::read_to_string(&canon_cand) {
                        if !text.trim().is_empty() {
                            return Some((Cow::Owned(text), "disk_override"));
                        }
                    }
                }
            }
        }
    }
    embedded.map(|s| (Cow::Borrowed(s), "embedded"))
}

/// 列出全部可用 Skill 描述符（内嵌 10 个核心 Skill，开发态自动应用 `BINDER_SKILL_DIR` 覆盖）。
pub fn list_skills() -> Vec<SkillDescriptor> {
    let mut out = Vec::with_capacity(EMBEDDED_SKILLS.len());
    for asset in EMBEDDED_SKILLS {
        if let Some((raw, source)) =
            load_raw_skill_text(asset.id, asset.rel_path, Some(asset.embedded))
        {
            if let Some(desc) = parse_skill_markdown(asset.id, &raw, source) {
                out.push(desc);
            }
        }
    }
    out
}

/// 按 `skill_id` 查找单个 Skill（优先检查内嵌清单，支持 `BINDER_SKILL_DIR` 覆盖或扩展新文件）。
pub fn lookup_skill(skill_id: &str) -> Option<SkillDescriptor> {
    let id = skill_id.trim();
    if !is_safe_skill_id(id) {
        return None;
    }
    if let Some(asset) = EMBEDDED_SKILLS.iter().find(|item| item.id == id) {
        let (raw, source) = load_raw_skill_text(asset.id, asset.rel_path, Some(asset.embedded))?;
        return parse_skill_markdown(asset.id, &raw, source);
    }
    let rel_path = format!("{id}.md");
    let (raw, source) = load_raw_skill_text(id, &rel_path, None)?;
    parse_skill_markdown(id, &raw, source)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-002-DATA-AG-AG-TURN-120
 * type:     DATA
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-002
 * term_ref: TERM-AG-001
 * boundary: in=EmbeddedOrHotReloadedSkillCatalog | out=CompactSkillDirectoryPromptWithinBudget | effect=none | does_not=injectFullSkillBodyOrMutateL0L1Prefix | consumer=BR-AG-DATA-002
 */
/// 渲染注入 `RuntimeControl` 稳定区的极薄 Skill 目录索引（~180 tokens，只列 ID 与 10–20 字摘要）。
pub fn render_skill_directory_prompt() -> String {
    let skills = list_skills();
    let mut lines = Vec::with_capacity(skills.len() + 1);
    lines.push(
        "【按需专业规范目录（load_skill）】遇到以下润色、专业体裁或复杂流程时，先调用 load_skill(skill_ids=[...]) 按需加载完整规范（单次最多 3 个，不影响前缀缓存）：".to_string(),
    );
    for skill in &skills {
        lines.push(format!("- {}: {}", skill.id, skill.summary));
    }
    lines.join("\n")
}

/// `load_skill` 工具的 OpenAI function-calling Schema（极简，~100 tok，常驻 L1）。
pub fn load_skill_definition_json() -> serde_json::Value {
    serde_json::json!({
        "type": "function",
        "function": {
            "name": "load_skill",
            "description": "按需加载专业体裁或复杂流程 Skill 正文（只读、不破缓存；单次最多 3 个）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "skill_ids": {
                        "type": "array",
                        "items": { "type": "string", "minLength": 3, "maxLength": 80 },
                        "minItems": 1,
                        "maxItems": 3,
                        "description": "Skill ID 列表（1..3 项，见目录）"
                    }
                },
                "required": ["skill_ids"]
            }
        }
    })
}

fn extract_requested_skill_ids(params: &serde_json::Value) -> Option<Vec<String>> {
    let arr = params
        .get("skill_ids")
        .or_else(|| params.get("skillIds"))
        .or_else(|| params.get("ids"))
        .and_then(|v| v.as_array())?;
    let mut ids = Vec::with_capacity(arr.len());
    for item in arr {
        let s = item.as_str()?.trim();
        if s.is_empty() {
            return None;
        }
        ids.push(s.to_string());
    }
    Some(ids)
}

/// 静态参数校验（供 `tool_registry::validate_requested_tool_for_grant` 复核）。
pub fn validate_load_skill_args(params: &serde_json::Value) -> Result<Vec<String>, String> {
    let Some(ids) = extract_requested_skill_ids(params) else {
        return Err("load_skill.skill_ids 必须是非空字符串数组（1..=3 项）".to_string());
    };
    if ids.is_empty() || ids.len() > MAX_SKILLS_PER_CALL {
        return Err(format!(
            "load_skill.skill_ids 数量必须在 1..={MAX_SKILLS_PER_CALL} 之间"
        ));
    }
    for id in &ids {
        if id.len() > 80 {
            return Err("load_skill.skill_ids 中存在超长 ID".to_string());
        }
    }
    Ok(ids)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-320, BR-AG-DATA-002-QUERY-AG-AG-TOOL-320
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018, BR-AG-DATA-002
 * term_ref: TERM-AG-002
 * boundary: in=RequestedSkillIdsAndTurnLoadedSkillState | out=BudgetBoundedSkillGuidanceReceipt | effect=none | does_not=mutateWorkspaceOrGrantNewTools | consumer=BR-AG-DATA-018,BR-AG-DATA-002
 */
/// 执行 `load_skill`：去重、按单回合 2,500 tok 硬预算加载 Skill 正文并返回 `[SKILL LOADED — GUIDANCE]` 载荷。
pub fn exec_load_skill(
    params: &serde_json::Value,
    loaded_skill_ids: &mut Vec<String>,
    loaded_skill_tokens: &mut usize,
) -> Result<LoadSkillOutcome, IpcError> {
    let requested_ids = validate_load_skill_args(params)
        .map_err(|msg| IpcError::new("AG_TOOL_ARG", &msg, false, false))?;

    let mut seen_in_call = BTreeSet::new();
    let mut newly_loaded_ids = Vec::new();
    let mut newly_loaded_tokens = 0usize;
    let mut already_loaded_ids = Vec::new();
    let mut unknown_ids = Vec::new();
    let mut budget_skipped_ids = Vec::new();
    let mut loaded_entries = Vec::new();
    let mut guidance_sections = Vec::new();
    let mut used_disk_override = false;

    for raw_id in requested_ids {
        if !seen_in_call.insert(raw_id.clone()) {
            continue;
        }
        if loaded_skill_ids.iter().any(|existing| existing == &raw_id) {
            already_loaded_ids.push(raw_id);
            continue;
        }
        let Some(skill) = lookup_skill(&raw_id) else {
            unknown_ids.push(raw_id);
            continue;
        };
        let skill_tokens = estimate_cjk_tokens(&skill.body);
        if loaded_skill_tokens.saturating_add(skill_tokens) > MAX_SKILL_TOKENS_PER_TURN {
            budget_skipped_ids.push(skill.id);
            continue;
        }
        if skill.asset_source == "disk_override" {
            used_disk_override = true;
        }
        *loaded_skill_tokens = loaded_skill_tokens.saturating_add(skill_tokens);
        newly_loaded_tokens = newly_loaded_tokens.saturating_add(skill_tokens);
        loaded_skill_ids.push(skill.id.clone());
        newly_loaded_ids.push(skill.id.clone());

        let tools_hint = if skill.recommended_tools.is_empty() {
            String::new()
        } else {
            format!("\n推荐工具：{}", skill.recommended_tools.join(", "))
        };
        guidance_sections.push(format!(
            "[SKILL LOADED — GUIDANCE: {} ({})]{}\n\n{}",
            skill.id, skill.title, tools_hint, skill.body
        ));
        loaded_entries.push(serde_json::json!({
            "id": skill.id,
            "title": skill.title,
            "dimension": skill.dimension,
            "estimatedTokens": skill_tokens,
            "recommendedTools": skill.recommended_tools,
            "assetSource": skill.asset_source,
        }));
    }

    let asset_source = if used_disk_override {
        "disk_override"
    } else {
        "embedded"
    };
    let receipt = serde_json::json!({
        "ok": !newly_loaded_ids.is_empty() || !already_loaded_ids.is_empty(),
        "loaded": loaded_entries,
        "alreadyLoaded": already_loaded_ids,
        "unknownIds": unknown_ids,
        "budgetSkippedIds": budget_skipped_ids,
        "loadedSkillCount": loaded_skill_ids.len(),
        "skillTokensTotal": *loaded_skill_tokens,
        "skillTokensBudget": MAX_SKILL_TOKENS_PER_TURN,
        "assetSource": asset_source,
        "guidance": guidance_sections.join("\n\n---\n\n"),
    });
    let json_receipt = serde_json::to_string(&receipt)
        .map_err(|e| IpcError::new("AG_SKILL_SERIALIZE_FAILED", &format!("{e}"), false, false))?;

    Ok(LoadSkillOutcome {
        json_receipt,
        newly_loaded_ids,
        newly_loaded_tokens,
        total_loaded_count: loaded_skill_ids.len(),
        total_loaded_tokens: *loaded_skill_tokens,
        asset_source,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-002, BR-AG-DATA-018
    #[test]
    fn all_ten_embedded_skills_parse_and_directory_stays_within_budget() {
        let skills = list_skills();
        assert_eq!(skills.len(), 10, "应内置 10 个核心 Skill");
        let ids: BTreeSet<&str> = skills.iter().map(|s| s.id.as_str()).collect();
        for required in [
            "sop/editorial-docx",
            "sop/project-build",
            "sop/multi-source-research",
            "sop/structural-refactor",
            "sop/visual-self-check",
            "domain/official-doc",
            "domain/contract-review",
            "domain/academic-paper",
            "domain/fiction-creative",
            "domain/data-analysis-report",
        ] {
            assert!(ids.contains(required), "缺少内置 Skill: {required}");
        }
        for skill in &skills {
            let tok = estimate_cjk_tokens(&skill.body);
            assert!(
                tok <= skill.max_tokens,
                "Skill {} 正文 {} tok 超出声明上限 {} tok",
                skill.id,
                tok,
                skill.max_tokens
            );
        }
        let dir_prompt = render_skill_directory_prompt();
        let dir_tokens = estimate_cjk_tokens(&dir_prompt);
        assert!(
            dir_tokens <= SKILL_DIRECTORY_MAX_TOKENS,
            "Skill 目录索引应 ≤ {SKILL_DIRECTORY_MAX_TOKENS} tok，实际 {dir_tokens} tok"
        );
    }

    // covers: BR-AG-DATA-018
    #[test]
    fn load_skill_enforces_dedup_max_per_call_budget_and_path_traversal_guard() {
        assert!(validate_load_skill_args(&serde_json::json!({ "skill_ids": [] })).is_err());
        assert!(validate_load_skill_args(&serde_json::json!({
            "skill_ids": ["a/b", "c/d", "e/f", "g/h"]
        }))
        .is_err());

        let mut loaded = Vec::new();
        let mut tokens = 0usize;
        let r1 = exec_load_skill(
            &serde_json::json!({
                "skill_ids": ["domain/official-doc", "../etc/passwd", "domain/official-doc"]
            }),
            &mut loaded,
            &mut tokens,
        )
        .expect("first load");
        assert_eq!(r1.newly_loaded_ids, vec!["domain/official-doc"]);
        let v1: serde_json::Value = serde_json::from_str(&r1.json_receipt).unwrap();
        assert_eq!(v1["unknownIds"], serde_json::json!(["../etc/passwd"]));
        assert!(v1["guidance"]
            .as_str()
            .unwrap()
            .contains("[SKILL LOADED — GUIDANCE: domain/official-doc"));

        // 重复加载同一 Skill 走去重，不重复扣预算
        let before_tok = tokens;
        let r2 = exec_load_skill(
            &serde_json::json!({ "skill_ids": ["domain/official-doc"] }),
            &mut loaded,
            &mut tokens,
        )
        .expect("dedup load");
        assert!(r2.newly_loaded_ids.is_empty());
        assert_eq!(tokens, before_tok);
        let v2: serde_json::Value = serde_json::from_str(&r2.json_receipt).unwrap();
        assert_eq!(v2["alreadyLoaded"], serde_json::json!(["domain/official-doc"]));

        // 触达 2,500 tok 硬预算上限时拒绝继续灌入并显式报告 budgetSkippedIds
        tokens = MAX_SKILL_TOKENS_PER_TURN - 10;
        let r3 = exec_load_skill(
            &serde_json::json!({ "skill_ids": ["sop/project-build"] }),
            &mut loaded,
            &mut tokens,
        )
        .expect("budget cap");
        assert!(r3.newly_loaded_ids.is_empty());
        let v3: serde_json::Value = serde_json::from_str(&r3.json_receipt).unwrap();
        assert_eq!(v3["budgetSkippedIds"], serde_json::json!(["sop/project-build"]));
    }

    #[test]
    fn load_skill_supports_dev_hot_reload_from_env_dir() {
        let dir = std::env::temp_dir().join(format!("binder_skill_hot_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("domain")).unwrap();
        std::fs::write(
            dir.join("domain/custom-test.md"),
            "---\nid: \"domain/custom-test\"\ntitle: \"热加载测试\"\ndimension: \"domain\"\nsummary: \"热加载验证\"\nmax_tokens: 200\nrecommended_tools: [\"read_doc\"]\n---\n热加载正文内容 VERIFIED_HOT_RELOAD",
        )
        .unwrap();
        std::env::set_var("BINDER_SKILL_DIR", &dir);
        let found = lookup_skill("domain/custom-test").expect("hot-reloaded skill");
        assert_eq!(found.asset_source, "disk_override");
        assert!(found.body.contains("VERIFIED_HOT_RELOAD"));
        assert!(lookup_skill("../escape").is_none());
        std::env::remove_var("BINDER_SKILL_DIR");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
