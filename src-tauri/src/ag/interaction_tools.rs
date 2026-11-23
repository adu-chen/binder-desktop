//! Phase 2 Wave 8 · 结构化澄清与交付物真值声明工具组：
//! 1. `ask_user_question` — 将结构化多选澄清问题编译为既有 `DecisionRequest`（`kind = "plan_choice"`），
//!    复用 `AwaitingDecision` 与确认回执链路，绝不发明第二套状态机或直接写盘。
//! 2. `present_deliverables` — 只读交付物真值核验清单：逐项核对声明的工作区路径在 `AgentReadContext`
//!    与磁盘上的真实存在性、体积与来源（`active_editor` / `disk` / `missing`），防止总结虚构不存在的产出文件。

use crate::ag::blocks::AgentReadContext;
use crate::ipc::IpcError;

const MAX_QUESTION_CHARS: usize = 400;
const MAX_CONTEXT_CHARS: usize = 1000;
const MAX_OPTION_LABEL_CHARS: usize = 120;
const MAX_OPTION_DESC_CHARS: usize = 300;
const MIN_OPTIONS: usize = 2;
const MAX_OPTIONS: usize = 6;

const MAX_DELIVERABLE_TITLE_CHARS: usize = 200;
const MAX_DELIVERABLE_SUMMARY_CHARS: usize = 1000;
const MAX_DELIVERABLES: usize = 20;

fn arg_err(msg: impl AsRef<str>) -> IpcError {
    IpcError::new("AG_TOOL_ARG", msg.as_ref(), false, false)
}

/// 校验 `ask_user_question` 参数（供 `tool_registry` 静态入口复核）。
pub(crate) fn validate_ask_user_question_args(params: &serde_json::Value) -> Result<(), String> {
    let question = params
        .get("question")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if question.is_empty() || question.chars().count() > MAX_QUESTION_CHARS {
        return Err(format!(
            "ask_user_question.question 必须为 1..{MAX_QUESTION_CHARS} 字符的非空字符串"
        ));
    }
    if let Some(ctx) = params.get("context") {
        let Some(s) = ctx.as_str() else {
            return Err("ask_user_question.context 必须是字符串".to_string());
        };
        if s.chars().count() > MAX_CONTEXT_CHARS {
            return Err(format!(
                "ask_user_question.context 超过 {MAX_CONTEXT_CHARS} 字符上限"
            ));
        }
    }
    let Some(options) = params.get("options").and_then(|v| v.as_array()) else {
        return Err("ask_user_question.options 必须是 2..6 项的结构化选项数组".to_string());
    };
    if options.len() < MIN_OPTIONS || options.len() > MAX_OPTIONS {
        return Err(format!(
            "ask_user_question.options 数量必须在 {MIN_OPTIONS}..={MAX_OPTIONS} 之间"
        ));
    }
    for (idx, opt) in options.iter().enumerate() {
        let label = opt
            .get("label")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if label.is_empty() || label.chars().count() > MAX_OPTION_LABEL_CHARS {
            return Err(format!(
                "ask_user_question.options[{idx}].label 必须为 1..{MAX_OPTION_LABEL_CHARS} 字符的非空字符串"
            ));
        }
        if let Some(desc) = opt.get("description") {
            let Some(s) = desc.as_str() else {
                return Err(format!(
                    "ask_user_question.options[{idx}].description 必须是字符串"
                ));
            };
            if s.chars().count() > MAX_OPTION_DESC_CHARS {
                return Err(format!(
                    "ask_user_question.options[{idx}].description 超过 {MAX_OPTION_DESC_CHARS} 字符上限"
                ));
            }
        }
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-008-DATA-AG-AG-TOOL-114
 * type:     DATA
 * chain:    AG-TOOL
 * rules:    BR-SYS-STATE-008
 * term_ref: TERM-AG-002, TERM-AG-015
 * boundary: in=StructuredClarifyingQuestionAndOptions | out=PlanChoiceDecisionRequestPayload | does_not=bypassDecisionRequestOrMutateWorkspace | consumer=BR-SYS-STATE-008
 */
/// 将 `ask_user_question` 参数编译为 `ag::task::propose_decision(..., "plan_choice", payload)` 载荷。
pub(crate) fn compile_ask_user_question_to_decision_payload(
    params: &serde_json::Value,
) -> Result<serde_json::Value, IpcError> {
    if let Err(reason) = validate_ask_user_question_args(params) {
        return Err(arg_err(reason));
    }
    let question = params["question"].as_str().unwrap_or("").trim();
    let context = params
        .get("context")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let allow_freeform = params
        .get("allow_freeform")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let raw_options = params["options"].as_array().expect("validated options array");

    let mut option_labels = Vec::with_capacity(raw_options.len());
    let mut detail_lines = Vec::new();
    if let Some(ctx) = context {
        detail_lines.push(ctx.to_string());
    }
    let mut structured_options = Vec::with_capacity(raw_options.len());
    for (idx, opt) in raw_options.iter().enumerate() {
        let label = opt["label"].as_str().unwrap_or("").trim();
        let recommended = opt
            .get("recommended")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let description = opt
            .get("description")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let display_label = if recommended && !label.contains("推荐") {
            format!("{label}（推荐）")
        } else {
            label.to_string()
        };
        option_labels.push(display_label.clone());
        if let Some(desc) = description {
            detail_lines.push(format!("{}. {}：{}", idx + 1, display_label, desc));
        }
        structured_options.push(serde_json::json!({
            "label": label,
            "displayLabel": display_label,
            "description": description,
            "recommended": recommended,
        }));
    }
    if allow_freeform {
        detail_lines.push("（也可直接补充其他要求）".to_string());
    }

    let detail = if detail_lines.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::Value::String(detail_lines.join("\n"))
    };

    Ok(serde_json::json!({
        "summary": question,
        "detail": detail,
        "options": option_labels,
        "targetPaths": serde_json::Value::Null,
        "questionPayload": {
            "question": question,
            "context": context,
            "allowFreeform": allow_freeform,
            "options": structured_options,
        }
    }))
}

/// 校验 `present_deliverables` 参数（供 `tool_registry` 静态入口复核）。
pub(crate) fn validate_present_deliverables_args(params: &serde_json::Value) -> Result<(), String> {
    let title = params
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if title.is_empty() || title.chars().count() > MAX_DELIVERABLE_TITLE_CHARS {
        return Err(format!(
            "present_deliverables.title 必须为 1..{MAX_DELIVERABLE_TITLE_CHARS} 字符的非空字符串"
        ));
    }
    let summary = params
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if summary.is_empty() || summary.chars().count() > MAX_DELIVERABLE_SUMMARY_CHARS {
        return Err(format!(
            "present_deliverables.summary 必须为 1..{MAX_DELIVERABLE_SUMMARY_CHARS} 字符的非空字符串"
        ));
    }
    let Some(items) = params.get("deliverables").and_then(|v| v.as_array()) else {
        return Err("present_deliverables.deliverables 必须是非空数组".to_string());
    };
    if items.is_empty() || items.len() > MAX_DELIVERABLES {
        return Err(format!(
            "present_deliverables.deliverables 数量必须在 1..={MAX_DELIVERABLES} 之间"
        ));
    }
    for (idx, item) in items.iter().enumerate() {
        let path = item
            .get("path")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if path.is_empty() {
            return Err(format!(
                "present_deliverables.deliverables[{idx}].path 必须是非空工作区相对路径"
            ));
        }
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-QUERY-AG-AG-TOOL-115
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-003
 * term_ref: TERM-AG-002
 * boundary: in=DeclaredDeliverablesListAndAgentReadContext | out=TruthVerifiedDeliverableManifestJson | effect=fs | does_not=modifyFilesOrFabricateMissingDeliverables | consumer=BR-AG-DATA-003
 */
/// 执行 `present_deliverables`：逐项核对声明交付物在当前工作区的真实状态（只读、零副作用）。
pub(super) fn exec_present_deliverables(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    if let Err(reason) = validate_present_deliverables_args(args) {
        return Err(arg_err(reason));
    }
    let title = args["title"].as_str().unwrap_or("").trim();
    let summary = args["summary"].as_str().unwrap_or("").trim();
    let items = args["deliverables"]
        .as_array()
        .expect("validated deliverables");

    let mut verified_items = Vec::with_capacity(items.len());
    let mut verified_count = 0usize;
    let mut missing_paths = Vec::new();

    for item in items {
        let raw_path = item["path"].as_str().unwrap_or("").trim();
        let kind = item
            .get("kind")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("document");
        let description = item
            .get("description")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let declared_status = item
            .get("status")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("ready");

        let abs = crate::workspace::resolve_in_workspace(ctx.root(), raw_path)?;
        let rel = abs
            .strip_prefix(ctx.root())
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .map_err(|_| {
                IpcError::new("WS_PATH_OUT_OF_BOUNDS", "路径越出工作区边界", false, false)
            })?;

        let open_in_editor = ctx.open_snapshot(&rel).is_some();
        let disk_meta = std::fs::metadata(&abs).ok().filter(|m| m.is_file());
        let exists = open_in_editor || disk_meta.is_some();
        let source = if open_in_editor {
            "active_editor"
        } else if disk_meta.is_some() {
            "disk"
        } else {
            "missing"
        };
        let size_bytes = disk_meta.as_ref().map(|m| m.len());

        if exists {
            verified_count += 1;
        } else {
            missing_paths.push(rel.clone());
        }

        verified_items.push(serde_json::json!({
            "rel_path": rel,
            "kind": kind,
            "description": description,
            "declared_status": declared_status,
            "exists": exists,
            "source": source,
            "size_bytes": size_bytes,
        }));
    }

    let out = serde_json::json!({
        "source": "present_deliverables",
        "title": title,
        "summary": summary,
        "total_declared": verified_items.len(),
        "verified_count": verified_count,
        "missing_count": missing_paths.len(),
        "all_verified": missing_paths.is_empty(),
        "missing_paths": missing_paths,
        "deliverables": verified_items,
    });
    Ok(out.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "binder_interact_{label}_{}_{}",
            std::process::id(),
            nanos
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ask_user_question_compiles_to_plan_choice_decision_payload() {
        let payload = compile_ask_user_question_to_decision_payload(&serde_json::json!({
            "question": "请确认本次报告的目标受众与语气风格",
            "context": "不同受众会影响财务指标的展开深度。",
            "options": [
                { "label": "高管摘要版", "description": "聚焦结论与核心 KPI", "recommended": true },
                { "label": "完整分析版", "description": "保留全部明细与附表" }
            ],
            "allow_freeform": true
        }))
        .expect("compile question");

        assert_eq!(payload["summary"], "请确认本次报告的目标受众与语气风格");
        assert_eq!(
            payload["options"],
            serde_json::json!(["高管摘要版（推荐）", "完整分析版"])
        );
        assert!(payload["detail"]
            .as_str()
            .unwrap()
            .contains("聚焦结论与核心 KPI"));
        assert!(payload["targetPaths"].is_null());

        // Fewer than 2 options must be rejected
        assert!(compile_ask_user_question_to_decision_payload(&serde_json::json!({
            "question": "只有一个选项",
            "options": [{ "label": "唯一选项" }]
        }))
        .is_err());
    }

    #[test]
    fn present_deliverables_verifies_real_disk_files_and_flags_missing() {
        let dir = make_temp_dir("deliverables");
        let existing = dir.join("final_report.md");
        std::fs::write(&existing, "# 2026 年度总结\n\n核心内容").unwrap();
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let out = exec_present_deliverables(
            &ctx,
            &serde_json::json!({
                "title": "年度报告交付清单",
                "summary": "已完成主报告撰写，附表尚待生成。",
                "deliverables": [
                    { "path": "final_report.md", "kind": "report", "description": "主报告" },
                    { "path": "missing_appendix.md", "kind": "appendix", "description": "未生成的附表" }
                ]
            }),
        )
        .expect("present deliverables");
        let _ = std::fs::remove_dir_all(&dir);

        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["total_declared"], 2);
        assert_eq!(parsed["verified_count"], 1);
        assert_eq!(parsed["missing_count"], 1);
        assert_eq!(parsed["all_verified"], false);
        assert_eq!(
            parsed["missing_paths"],
            serde_json::json!(["missing_appendix.md"])
        );
        assert_eq!(parsed["deliverables"][0]["exists"], true);
        assert_eq!(parsed["deliverables"][0]["source"], "disk");
        assert!(parsed["deliverables"][0]["size_bytes"].as_u64().unwrap() > 0);
        assert_eq!(parsed["deliverables"][1]["exists"], false);
        assert_eq!(parsed["deliverables"][1]["source"], "missing");
    }
}
