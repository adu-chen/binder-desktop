//! Phase 2 受控格式转换提案（`propose_format_convert`，承接 REQ-AG-012 / BR-AG-DATA-016）：
//! 仅支持单文件 TXT → Markdown（无损文本保留，不宣称自动语义结构化）与 Markdown → TXT（明示有损）。
//! 转换结果不直接写盘、不改写来源，而是编译为 `CreateDocumentBundle`（`WorkspaceOperationPlan` +
//! `DecisionRequest`）进入前置裁决。

use crate::ag::blocks::AgentReadContext;
use crate::ipc::IpcError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConvertDirection {
    TxtToMarkdown,
    MarkdownToTxt,
}

impl ConvertDirection {
    pub const fn label(self) -> &'static str {
        match self {
            Self::TxtToMarkdown => "TXT → Markdown",
            Self::MarkdownToTxt => "Markdown → TXT",
        }
    }

    pub const fn is_lossy(self) -> bool {
        matches!(self, Self::MarkdownToTxt)
    }

    pub const fn fidelity_note(self) -> &'static str {
        match self {
            Self::TxtToMarkdown => {
                "TXT → Markdown 保留全部纯文本内容与换行结构，不执行自动语义结构化；来源文件不会被改写。"
            }
            Self::MarkdownToTxt => {
                "Markdown → TXT 为有损转换：标题层级、加粗/斜体、代码块、链接样式与列表格式将降级为纯文本，不承诺可逆往返；来源文件不会被改写。"
            }
        }
    }
}

pub fn validate_convert_pair(
    source_path: &str,
    target_path: &str,
) -> Result<ConvertDirection, String> {
    let src = source_path.trim();
    let dst = target_path.trim();
    if src.is_empty() || dst.is_empty() {
        return Err("propose_format_convert 必须同时提供 source_path 与 target_path".to_string());
    }
    if src.eq_ignore_ascii_case(dst) {
        return Err("格式转换必须创建新目标副本，禁止与 source_path 同路径原地覆盖".to_string());
    }
    let ext = |p: &str| {
        p.rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .unwrap_or_default()
    };
    match (ext(src).as_str(), ext(dst).as_str()) {
        ("txt", "md") => Ok(ConvertDirection::TxtToMarkdown),
        ("md", "txt") => Ok(ConvertDirection::MarkdownToTxt),
        _ => Err(
            "Agent 1.0 格式转换仅支持 .txt → .md 与 .md → .txt；HTML、DOCX/BDocx 与批量转换不受支持"
                .to_string(),
        ),
    }
}

pub fn txt_to_markdown(raw: &str) -> String {
    raw.replace("\r\n", "\n").replace('\r', "\n")
}

fn strip_inline_markdown(line: &str) -> String {
    let mut s = line.to_string();
    // 图片 ![alt](url) -> [图片: alt]
    while let Some(start) = s.find("![") {
        let rest = &s[start + 2..];
        let Some(mid) = rest.find("](") else { break };
        let after_mid = &rest[mid + 2..];
        let Some(end) = after_mid.find(')') else { break };
        let alt = rest[..mid].trim();
        let replacement = if alt.is_empty() {
            "[图片]".to_string()
        } else {
            format!("[图片: {alt}]")
        };
        let end_abs = start + 2 + mid + 2 + end + 1;
        s.replace_range(start..end_abs, &replacement);
    }
    // 链接 [label](url) -> label (url)
    while let Some(start) = s.find('[') {
        let rest = &s[start + 1..];
        let Some(mid) = rest.find("](") else { break };
        let after_mid = &rest[mid + 2..];
        let Some(end) = after_mid.find(')') else { break };
        let label = rest[..mid].trim();
        let url = after_mid[..end].trim();
        let replacement = if url.is_empty() {
            label.to_string()
        } else {
            format!("{label} ({url})")
        };
        let end_abs = start + 1 + mid + 2 + end + 1;
        s.replace_range(start..end_abs, &replacement);
    }
    for token in ["**", "__", "~~", "`", "*"] {
        s = s.replace(token, "");
    }
    s
}

pub fn markdown_to_txt(raw: &str) -> String {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in normalized.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            out.push(line.to_string());
            continue;
        }
        let mut body = trimmed;
        // 剥离标题井号前缀
        if body.starts_with('#') {
            let stripped = body.trim_start_matches('#');
            if stripped.starts_with(' ') || stripped.is_empty() {
                body = stripped.trim_start();
            }
        }
        // 剥离引用前缀
        while let Some(rest) = body.strip_prefix('>') {
            body = rest.trim_start();
        }
        out.push(strip_inline_markdown(body));
    }
    out.join("\n")
}

/**
 * @GOV
 * codes:    BR-AG-DATA-016-RB-AG-AG-TOOL-111
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-016
 * term_ref: TERM-AG-002, TERM-WS-007, TERM-CORE-002
 * boundary: in=AgentReadContextAndFormatConvertArgs | out=WorkspaceOperationPlanPayloadForCreateDocumentBundle | effect=memory | does_not=overwriteSourceOrWriteDiskBeforeDecision | consumer=BR-AG-DATA-016
 */
/// 冻结来源并构造 `plan_workspace_operation` 兼容的 `CreateDocumentBundle` 参数载荷。
pub(super) fn compile_format_convert_to_workspace_plan(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<(serde_json::Value, ConvertDirection, String), IpcError> {
    let source_path = args
        .get("source_path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let target_path = args
        .get("target_path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let direction = validate_convert_pair(source_path, target_path)
        .map_err(|msg| IpcError::new("AG_FORMAT_CONVERT_UNSUPPORTED", &msg, false, false))?;

    let snapshot = ctx.snapshot(source_path)?;
    let source_state_label = if snapshot.source == "disk" {
        "DiskState（磁盘快照）"
    } else {
        "LogicalState（当前编辑器实时态）"
    };
    let converted = match direction {
        ConvertDirection::TxtToMarkdown => txt_to_markdown(&snapshot.content),
        ConvertDirection::MarkdownToTxt => markdown_to_txt(&snapshot.content),
    };
    if converted.trim().is_empty() {
        return Err(IpcError::new(
            "AG_FORMAT_CONVERT_EMPTY",
            "来源文档内容为空，无法生成有意义的格式转换副本",
            false,
            false,
        ));
    }
    let hash_short: String = snapshot
        .content_hash
        .as_deref()
        .unwrap_or("unknown")
        .chars()
        .take(12)
        .collect();
    let summary = format!(
        "格式转换提案（{}）：来源 `{}`（{}，版本 {}）→ 目标副本 `{}`。{}",
        direction.label(),
        snapshot.rel_path,
        source_state_label,
        hash_short,
        target_path,
        direction.fidelity_note(),
    );
    let plan_params = serde_json::json!({
        "operations": [
            {
                "kind": "create_document",
                "targetPath": target_path,
                "resourceKind": "file"
            }
        ],
        "initialContent": converted,
        "summary": summary,
    });
    Ok((plan_params, direction, summary))
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-016
    #[test]
    fn format_convert_supports_txt_md_pair_discloses_loss_and_rejects_unsupported_formats() {
        assert_eq!(
            validate_convert_pair("a.txt", "a.md").unwrap(),
            ConvertDirection::TxtToMarkdown
        );
        assert_eq!(
            validate_convert_pair("a.md", "a.txt").unwrap(),
            ConvertDirection::MarkdownToTxt
        );
        assert!(validate_convert_pair("a.md", "a.md").is_err());
        assert!(validate_convert_pair("a.docx", "a.md").is_err());
        assert!(validate_convert_pair("a.html", "a.txt").is_err());

        let md = "# 标题\n\n这是 **加粗** 与 [链接](https://example.com)。\n```rust\nlet x = 1;\n```\n> 引用行";
        let plain = markdown_to_txt(md);
        assert!(plain.contains("标题"));
        assert!(plain.contains("这是 加粗 与 链接 (https://example.com)。"));
        assert!(plain.contains("let x = 1;"));
        assert!(plain.contains("引用行"));
        assert!(!plain.contains("**"));
        assert!(!plain.contains("```"));

        let dir = std::env::temp_dir().join(format!("ag-fmt-conv-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("draft.md"), md).unwrap();
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let (plan, direction, summary) = compile_format_convert_to_workspace_plan(
            &ctx,
            &serde_json::json!({ "source_path": "draft.md", "target_path": "draft.txt" }),
        )
        .unwrap();
        assert_eq!(direction, ConvertDirection::MarkdownToTxt);
        assert!(direction.is_lossy());
        assert!(summary.contains("有损转换"));
        assert_eq!(plan["operations"][0]["kind"], "create_document");
        assert_eq!(plan["operations"][0]["targetPath"], "draft.txt");
        assert!(plan["initialContent"].as_str().unwrap().contains("标题"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
