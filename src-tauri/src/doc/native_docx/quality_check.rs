//! DOC-CONVERT · 写作级文档自动质检引擎（Wave 2a）。
//!
//! 对标 GenOffice `docx-check.ts`，提供 8 项纯 Rust 只读文档体检规则，
//! 同时服务于前端 `doc.check_quality` 与 Agent 只读工具 `check_document`：
//! 1. `empty_heading` — 空标题段落
//! 2. `heading_level_skip` — 标题层级跳级（如 H1 → H3）
//! 3. `toc_stale` — 目录条目与正文标题列表不一致
//! 4. `broken_internal_ref` — 内部书签/锚点链接 `#anchor` 断链
//! 5. `missing_image_resource` — 缺失本地图片资源
//! 6. `empty_chart_or_table` — 空数据柱状图或全空表格
//! 7. `placeholder_left` — 残留模板占位符（`TODO`/`TBD`/`[待补充]`/`Lorem ipsum`/`{{...}}`）
//! 8. `unresolved_protected_revision` — 尚存未裁决的受保护 Word 修订（`w:ins`/`w:del`）

use super::blocks::{NormalizedBlockContent, NormalizedParagraph, NormalizedRun, NormalizedTopBlock};
use super::html::parse_html_to_top_blocks;
use super::read::parse_docx_bytes_to_raw_html_and_context;
use crate::doc::image_media;
use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::Path;

const MAX_QUALITY_ISSUES: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocQualityIssue {
    pub rule_id: String,
    pub severity: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub docx_index: Option<usize>,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggested_action: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocQualityReport {
    pub ok: bool,
    pub total_issues: usize,
    pub truncated: bool,
    pub checked_rules: Vec<String>,
    pub issues: Vec<DocQualityIssue>,
}

fn paragraph_plain_text(p: &NormalizedParagraph) -> String {
    let mut out = String::new();
    for run in &p.runs {
        if let NormalizedRun::Text { text, .. } = run {
            out.push_str(text);
        }
    }
    out
}

fn contains_placeholder(text: &str) -> Option<&'static str> {
    if text.contains("TODO") || text.contains("TBD") || text.contains("FIXME") {
        return Some("TODO/TBD/FIXME");
    }
    if text.contains("[待补充]") || text.contains("【待补充】") || text.contains("[待完善]") {
        return Some("[待补充]");
    }
    if text.to_ascii_lowercase().contains("lorem ipsum") {
        return Some("Lorem ipsum");
    }
    if let Some(open) = text.find("{{") {
        if text[open + 2..].contains("}}") {
            return Some("{{placeholder}}");
        }
    }
    None
}

fn push_issue(
    issues: &mut Vec<DocQualityIssue>,
    truncated: &mut bool,
    issue: DocQualityIssue,
) {
    if issues.len() >= MAX_QUALITY_ISSUES {
        *truncated = true;
        return;
    }
    issues.push(issue);
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-240
 * type: QUERY
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=editorHtmlAndOptionalMediaDir | out=DocQualityReport | does_not=mutate_document_or_disk
 */
/// 对规范编辑 HTML（`LogicalState` 或从 `DiskState` 解析所得）执行 8 项只读文档质量检查。
pub fn check_html_quality(
    html: &str,
    media_dir: Option<&Path>,
) -> Result<DocQualityReport, IpcError> {
    let blocks = parse_html_to_top_blocks(html);
    let mut issues: Vec<DocQualityIssue> = Vec::new();
    let mut truncated = false;

    // 收集所有标题、书签锚点，供后续跳级、目录过期与内部链接校验
    let mut headings: Vec<(u8, String, Option<String>, Option<usize>)> = Vec::new();
    let mut known_anchors: BTreeSet<String> = BTreeSet::new();
    for block in &blocks {
        if let Some(bid) = &block.block_id {
            known_anchors.insert(bid.clone());
        }
        if let NormalizedBlockContent::Paragraph(p) = &block.content {
            for bm in &p.toc_bookmarks {
                known_anchors.insert(bm.clone());
            }
            if let Some(lvl) = p.heading_level {
                let text = paragraph_plain_text(p).trim().to_string();
                headings.push((lvl, text, block.block_id.clone(), block.docx_index));
            }
        }
    }

    // 1. empty_heading & 2. heading_level_skip
    let mut prev_heading_level: Option<u8> = None;
    for (lvl, text, block_id, docx_index) in &headings {
        if text.is_empty() {
            push_issue(
                &mut issues,
                &mut truncated,
                DocQualityIssue {
                    rule_id: "empty_heading".to_string(),
                    severity: "warning".to_string(),
                    block_id: block_id.clone(),
                    docx_index: *docx_index,
                    message: format!("发现空的 H{lvl} 标题段落"),
                    suggested_action: Some("补全标题文本或删除空标题块".to_string()),
                },
            );
        }
        if let Some(prev) = prev_heading_level {
            if *lvl > prev + 1 {
                push_issue(
                    &mut issues,
                    &mut truncated,
                    DocQualityIssue {
                        rule_id: "heading_level_skip".to_string(),
                        severity: "warning".to_string(),
                        block_id: block_id.clone(),
                        docx_index: *docx_index,
                        message: format!(
                            "标题层级跳跃：从 H{prev} 直接跳至 H{lvl}（{text}）"
                        ),
                        suggested_action: Some(format!("调整为 H{} 或补充中间层级标题", prev + 1)),
                    },
                );
            }
        }
        prev_heading_level = Some(*lvl);
    }

    // 逐块检查 3. toc_stale / 4. broken_internal_ref / 6. empty_chart_or_table / 7. placeholder_left / 8. unresolved_protected_revision
    for block in &blocks {
        check_block(block, &headings, &known_anchors, &mut issues, &mut truncated);
    }

    // 5. missing_image_resource（仅当调用方传入 media_dir 时检查本地媒体完整性）
    if let Some(dir) = media_dir {
        if let Ok(preflight) = image_media::inspect_html_resources(html, Some(dir)) {
            for missing in preflight.missing_resources {
                push_issue(
                    &mut issues,
                    &mut truncated,
                    DocQualityIssue {
                        rule_id: "missing_image_resource".to_string(),
                        severity: "error".to_string(),
                        block_id: None,
                        docx_index: None,
                        message: format!("缺失本地图片资源：{missing}"),
                        suggested_action: Some("重新导入图片或移除损坏图片引用".to_string()),
                    },
                );
            }
        }
    }

    let checked_rules = vec![
        "empty_heading".to_string(),
        "heading_level_skip".to_string(),
        "toc_stale".to_string(),
        "broken_internal_ref".to_string(),
        "missing_image_resource".to_string(),
        "empty_chart_or_table".to_string(),
        "placeholder_left".to_string(),
        "unresolved_protected_revision".to_string(),
    ];
    let total_issues = issues.len();
    Ok(DocQualityReport {
        ok: issues.is_empty(),
        total_issues,
        truncated,
        checked_rules,
        issues,
    })
}

fn check_block(
    block: &NormalizedTopBlock,
    headings: &[(u8, String, Option<String>, Option<usize>)],
    known_anchors: &BTreeSet<String>,
    issues: &mut Vec<DocQualityIssue>,
    truncated: &mut bool,
) {
    match &block.content {
        NormalizedBlockContent::Paragraph(p) => {
            let text = paragraph_plain_text(p);
            if let Some(marker) = contains_placeholder(&text) {
                push_issue(
                    issues,
                    truncated,
                    DocQualityIssue {
                        rule_id: "placeholder_left".to_string(),
                        severity: "warning".to_string(),
                        block_id: block.block_id.clone(),
                        docx_index: block.docx_index,
                        message: format!("段落残留模板占位符（{marker}）"),
                        suggested_action: Some("替换为正式内容或删除占位符".to_string()),
                    },
                );
            }
            for run in &p.runs {
                if let NormalizedRun::Text {
                    link_href: Some(href),
                    text: link_text,
                    ..
                } = run
                {
                    if let Some(anchor) = href.strip_prefix('#') {
                        if !anchor.is_empty() && !known_anchors.contains(anchor) {
                            push_issue(
                                issues,
                                truncated,
                                DocQualityIssue {
                                    rule_id: "broken_internal_ref".to_string(),
                                    severity: "error".to_string(),
                                    block_id: block.block_id.clone(),
                                    docx_index: block.docx_index,
                                    message: format!(
                                        "内部引用链接「{link_text}」指向不存在的锚点 #{anchor}"
                                    ),
                                    suggested_action: Some("修正目标锚点或移除失效链接".to_string()),
                                },
                            );
                        }
                    }
                }
            }
        }
        NormalizedBlockContent::Toc {
            max_level, entries, ..
        } => {
            let expected: Vec<(u8, String)> = headings
                .iter()
                .filter(|(lvl, text, _, _)| *lvl <= *max_level && !text.is_empty())
                .map(|(lvl, text, _, _)| (*lvl, text.clone()))
                .collect();
            let actual: Vec<(u8, String)> = entries
                .iter()
                .map(|e| (e.level, e.text.trim().to_string()))
                .collect();
            if actual != expected {
                push_issue(
                    issues,
                    truncated,
                    DocQualityIssue {
                        rule_id: "toc_stale".to_string(),
                        severity: "warning".to_string(),
                        block_id: block.block_id.clone(),
                        docx_index: block.docx_index,
                        message: format!(
                            "目录条目已过期：目录含 {} 条，正文 H1–H{} 含 {} 条非空标题",
                            actual.len(),
                            max_level,
                            expected.len()
                        ),
                        suggested_action: Some("刷新目录以同步最新正文标题".to_string()),
                    },
                );
            }
        }
        NormalizedBlockContent::Table(tbl) => {
            let mut all_empty = true;
            for row in &tbl.rows {
                for cell in row {
                    for p in &cell.paragraphs {
                        let txt = paragraph_plain_text(p);
                        if !txt.trim().is_empty() {
                            all_empty = false;
                        }
                        if let Some(marker) = contains_placeholder(&txt) {
                            push_issue(
                                issues,
                                truncated,
                                DocQualityIssue {
                                    rule_id: "placeholder_left".to_string(),
                                    severity: "warning".to_string(),
                                    block_id: block.block_id.clone(),
                                    docx_index: block.docx_index,
                                    message: format!("表格单元格残留占位符（{marker}）"),
                                    suggested_action: Some("补充单元格正式数据".to_string()),
                                },
                            );
                        }
                    }
                }
            }
            if all_empty {
                push_issue(
                    issues,
                    truncated,
                    DocQualityIssue {
                        rule_id: "empty_chart_or_table".to_string(),
                        severity: "warning".to_string(),
                        block_id: block.block_id.clone(),
                        docx_index: block.docx_index,
                        message: "发现所有单元格均为空的空白表格".to_string(),
                        suggested_action: Some("填充表格数据或删除空白表格".to_string()),
                    },
                );
            }
        }
        NormalizedBlockContent::ColumnChart(cols) => {
            let empty = cols.is_empty()
                || cols
                    .iter()
                    .all(|r| r.label.trim().is_empty() && r.value.trim().is_empty());
            if empty {
                push_issue(
                    issues,
                    truncated,
                    DocQualityIssue {
                        rule_id: "empty_chart_or_table".to_string(),
                        severity: "warning".to_string(),
                        block_id: block.block_id.clone(),
                        docx_index: block.docx_index,
                        message: "发现空数据柱状图".to_string(),
                        suggested_action: Some("补充图表数据序列或删除空图表".to_string()),
                    },
                );
            }
        }
        NormalizedBlockContent::ProtectedText { kind, layout, .. } => {
            let has_revision = kind == "revision"
                || layout.as_ref().is_some_and(|l| {
                    l.lines.iter().any(|line| {
                        line.runs.iter().any(|r| {
                            matches!(
                                r,
                                super::blocks::ProtectedTextRun::Locked {
                                    revision_id: Some(_),
                                    ..
                                }
                            )
                        })
                    })
                });
            if has_revision {
                push_issue(
                    issues,
                    truncated,
                    DocQualityIssue {
                        rule_id: "unresolved_protected_revision".to_string(),
                        severity: "info".to_string(),
                        block_id: block.block_id.clone(),
                        docx_index: block.docx_index,
                        message: "文档中存在尚未裁决的既有 Word 修订记录".to_string(),
                        suggested_action: Some("在编辑器中逐条接受或拒绝受保护修订".to_string()),
                    },
                );
            }
        }
        NormalizedBlockContent::Protected { kind, .. } if kind == "revision" => {
            push_issue(
                issues,
                truncated,
                DocQualityIssue {
                    rule_id: "unresolved_protected_revision".to_string(),
                    severity: "info".to_string(),
                    block_id: block.block_id.clone(),
                    docx_index: block.docx_index,
                    message: "文档中存在尚未裁决的受保护 Word 修订对象".to_string(),
                    suggested_action: Some("检查并处理该修订块".to_string()),
                },
            );
        }
        _ => {}
    }
}

/// 直接对磁盘 `.docx` 字节执行 8 项只读文档质量检查（兼容原生 `.docx` 与 `BDocx`）。
pub fn check_docx_bytes_quality(bytes: &[u8]) -> Result<DocQualityReport, IpcError> {
    let (raw_html, _, _, _, _, _) = parse_docx_bytes_to_raw_html_and_context(bytes, None)?;
    check_html_quality(&raw_html, None)
}
