//! PI-DE-02 · diff 终态机 SM-DE-01 · DE-DIFF / BR-DE-STATE-001
//!
//! 承接 A-DE-M-S-01 SM-DE-01：单条待裁决修改自生成到终态闭合。三终态（Accepted/Rejected/Expired）
//! 互斥不可逆；无 LogicalState 的后台分支中 accepted 触发 WS 落盘，已有 LogicalState 的分支中
//! accepted 只确认卡片生命周期、写盘仍等待 save；显式接受或保存有效 pending 预览均可进入 Accepted
//! （BR-CORE-STATE-001/002）；ApplyError 不回退终态。
//! 过期的保守判定（超时/外部变更检测，BR-DE-STATE-002）与冲突重检（BR-DE-DATA-003）归 PI-DE-03；
//! 本机 transition 仅承接 timeout/externalChange 的终态转移（判定是否触发由 PI-DE-03 决定）。

/// PI-DE-01 · diff 生成与载荷（BR-DE-DATA-001 / BR-DE-DATA-002）；ChangeProposal 单一拥有方。
pub mod generate;

/// PI-DE-03 · 过期保守判定与多 diff 冲突重检（BR-DE-STATE-002 / BR-DE-DATA-003）。
pub mod expiry;

/// PI-DE-03（实现期续接）· diff 生命周期编排：在真实 pending_diffs 上扫描过期/冲突并落终态。
pub mod lifecycle;

/// PI-BE-02 · DiffPayload 持久化（diff_payloads，BR-DE-DATA-002）；accepted 落盘取回内容。
pub mod store;

/// Tauri command 适配与 Diff 生命周期编排。
pub mod routes;

/// 标准 XLSX 工作簿独立提案预览层与裁决生命周期（BR-DE-DATA-004）。
pub mod xlsx_diff;

/// SM-DE-01 状态（A-DE-M-S-01 §2）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiffState {
    Generating,
    Pending,
    Accepted,
    Rejected,
    Expired,
    GenFailed,
}

/// SM-DE-01 事件。userAccept 是唯一可进入 Accepted 的状态机事件；已有 LogicalState 中显式接受或保存
/// 有效 pending 预览都会发出它。仅无 LogicalState 的后台分支再由它驱动落盘；appliedOk/applyFail 为 WS 回执。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiffEvent {
    GenOk,
    GenFail,
    UserAccept,
    UserReject,
    Timeout,
    ExternalChange,
    AppliedOk,
    ApplyFail,
}

/// 终态判定（三终态 + GenFailed 均为 SM-DE-01 terminal_states）。
pub fn is_terminal(state: DiffState) -> bool {
    matches!(
        state,
        DiffState::Accepted | DiffState::Rejected | DiffState::Expired | DiffState::GenFailed
    )
}

/// DB 持久态（DiffStatus，A-SYS-I-P-01 四裁决态）→ SM-DE-01 运行态（DiffState）。
/// 过程态 Generating/GenFailed 不持久于 status 列，故不在此映射范围。
pub fn state_from_status(status: crate::types::DiffStatus) -> DiffState {
    use crate::types::DiffStatus;
    match status {
        DiffStatus::Pending => DiffState::Pending,
        DiffStatus::Accepted => DiffState::Accepted,
        DiffStatus::Rejected => DiffState::Rejected,
        DiffStatus::Expired => DiffState::Expired,
    }
}

fn collect_pm_node_text(node: &serde_json::Value, blocks: &mut Vec<String>, current: &mut String) {
    if let Some(text) = node.get("text").and_then(|v| v.as_str()) {
        current.push_str(text);
        return;
    }
    let node_type = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let is_block = matches!(
        node_type,
        "paragraph" | "heading" | "blockquote" | "codeBlock" | "listItem" | "tableRow" | "coverPage"
    );
    if let Some(children) = node.get("content").and_then(|v| v.as_array()) {
        for child in children {
            collect_pm_node_text(child, blocks, current);
        }
    }
    if is_block {
        let trimmed = current.trim();
        if !trimmed.is_empty() {
            blocks.push(trimmed.to_string());
        }
        current.clear();
    }
}

/// 将 Diff 展示/摘要字段从内部 ProseMirror JSON 归一化为人类与 Agent 可读纯文本（契约三 §2）。
/// - 若输入为 `{"type":"doc",...}` 结构化文档 JSON：提取各块纯文本；空段落树归一化为 `""`（空文档语义），
///   避免向 `DiffProjection`、`DiffCard` 或 `[EDIT RESUME]` 泄漏原始内部 JSON 与 `ooxmlOriginalXml`。
/// - 非 ProseMirror JSON 输入原样返回（不破坏纯文本、Markdown 或 HTML 载荷）。
pub fn normalize_diff_summary_text(raw: &str) -> String {
    let trimmed = raw.trim_start();
    if !trimmed.starts_with('{') {
        return raw.to_string();
    }
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return raw.to_string();
    };
    if parsed.get("type").and_then(|v| v.as_str()) != Some("doc") {
        return raw.to_string();
    }
    let mut blocks = Vec::new();
    let mut current = String::new();
    collect_pm_node_text(&parsed, &mut blocks, &mut current);
    let tail = current.trim();
    if !tail.is_empty() {
        blocks.push(tail.to_string());
    }
    blocks.join("\n")
}

/**
 * @GOV
 * codes:    BR-DE-STATE-001-RB-DE-DE-DIFF-001
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-STATE-001
 * boundary: in=DiffEvent | out=DiffState(threeExclusiveIrreversibleTerminals,acceptOnlyToApply)
 */
/// SM-DE-01 转移引擎（BR-DE-STATE-001）：三终态互斥不可逆——Accepted/Rejected/Expired 间不互转、
/// 不复活；userAccept 是唯一通往落盘（Accepted）的路径；ApplyError 回执不回退终态（Accepted 保持）。
/// 返回 `None` = 无合法转移（含全部 forbidden_transitions）。
pub fn transition(state: DiffState, event: DiffEvent) -> Option<DiffState> {
    use DiffEvent::*;
    use DiffState::*;
    let next = match (state, event) {
        (Generating, GenOk) => Pending,
        (Generating, GenFail) => GenFailed,
        (Pending, UserAccept) => Accepted, // 唯一可进入 Accepted 的裁决；是否落盘由三分流决定
        (Pending, UserReject) => Rejected,
        (Pending, Timeout) => Expired,
        (Pending, ExternalChange) => Expired,
        // 落盘回执：Accepted 终态保持（applyFail 不回退，落盘重试归 WS）。
        (Accepted, AppliedOk) => Accepted,
        (Accepted, ApplyFail) => Accepted,
        // 其余：无合法转移（三终态互斥不可逆、未呈现不得裁决、无 accept 不通往落盘）。
        _ => return None,
    };
    Some(next)
}

#[cfg(test)]
mod tests {
    use super::DiffEvent::*;
    use super::DiffState::*;
    use super::*;

    // covers: BR-DE-STATE-001
    // 正路（生成→裁决→落盘回执）+ 各裁决终态 + accepted 唯一通往落盘。
    #[test]
    fn lifecycle_and_accept_is_only_path_to_apply() {
        assert_eq!(transition(Generating, GenOk), Some(Pending));
        assert_eq!(transition(Generating, GenFail), Some(GenFailed));
        assert_eq!(transition(Pending, UserAccept), Some(Accepted));
        assert_eq!(transition(Pending, UserReject), Some(Rejected));
        assert_eq!(transition(Pending, Timeout), Some(Expired));
        assert_eq!(transition(Pending, ExternalChange), Some(Expired));
        // 落盘回执不改终态；applyFail 不回退（落盘重试归 WS SM-WS-02）
        assert_eq!(transition(Accepted, AppliedOk), Some(Accepted));
        assert_eq!(transition(Accepted, ApplyFail), Some(Accepted));
        // 唯一通往 Accepted（落盘）的路径是 Pending+UserAccept
        for from in [Generating, Rejected, Expired, GenFailed] {
            assert_eq!(
                transition(from, UserAccept),
                None,
                "{from:?} 不应可达 Accepted"
            );
        }
    }

    // covers: BR-DE-STATE-001
    // 运行时集成守护（A-CORE-X-L-04 Task 2-B）：DB 持久态映射 SM-DE-01 运行态后，已终态的
    // diff 经 transition 守护拒绝再次裁决——即 route_accept_diff/route_reject_diff 的 ① 集成保证。
    #[test]
    fn status_mapping_drives_terminal_guard() {
        use crate::types::DiffStatus;
        // 四裁决态映射
        assert_eq!(state_from_status(DiffStatus::Pending), Pending);
        assert_eq!(state_from_status(DiffStatus::Accepted), Accepted);
        assert_eq!(state_from_status(DiffStatus::Rejected), Rejected);
        assert_eq!(state_from_status(DiffStatus::Expired), Expired);
        // Pending 可裁决（守护放行）
        assert_eq!(
            transition(state_from_status(DiffStatus::Pending), UserAccept),
            Some(Accepted)
        );
        assert_eq!(
            transition(state_from_status(DiffStatus::Pending), UserReject),
            Some(Rejected)
        );
        // 已终态不可再裁决（守护拒绝 → 处理器回 DE_ILLEGAL_TRANSITION）
        for st in [
            DiffStatus::Accepted,
            DiffStatus::Rejected,
            DiffStatus::Expired,
        ] {
            assert_eq!(
                transition(state_from_status(st), UserAccept),
                None,
                "{st:?} 不应可再接受"
            );
            assert_eq!(
                transition(state_from_status(st), UserReject),
                None,
                "{st:?} 不应可再拒绝"
            );
        }
    }

    // covers: BR-DE-STATE-001
    // 三终态互斥不可逆：终态间不互转、不复活；未呈现态（Generating）不得裁决；Accepted 不回退 Pending。
    #[test]
    fn terminals_are_exclusive_and_irreversible() {
        // 三终态 + GenFailed 对任何事件不再转移（自闭，除 Accepted 落盘回执保持自身）
        for ev in [UserAccept, UserReject, Timeout, ExternalChange, GenOk] {
            assert_eq!(transition(Rejected, ev), None);
            assert_eq!(transition(Expired, ev), None);
            assert_eq!(transition(GenFailed, ev), None);
        }
        // Accepted 不可转其他终态、不回退 Pending
        for ev in [UserReject, Timeout, ExternalChange, GenOk] {
            assert_eq!(
                transition(Accepted, ev),
                None,
                "Accepted 不可逆/不可转其他终态"
            );
        }
        // 未呈现态不得裁决
        assert_eq!(transition(Generating, UserAccept), None);
        assert_eq!(transition(Generating, UserReject), None);
        // 终态判定
        assert!(
            is_terminal(Accepted)
                && is_terminal(Rejected)
                && is_terminal(Expired)
                && is_terminal(GenFailed)
        );
        assert!(!is_terminal(Generating) && !is_terminal(Pending));
    }

    // covers: BR-DE-DATA-002
    #[test]
    fn normalize_diff_summary_text_strips_prosemirror_json_and_normalizes_empty_doc() {
        let empty_pm = r#"{"type":"doc","content":[{"type":"paragraph","attrs":{"blockId":"b_p_E5B3EAF1","docxIndex":"0","ooxmlOriginalXml":" "}}]}"#;
        assert_eq!(normalize_diff_summary_text(empty_pm), "");

        let filled_pm = r#"{"type":"doc","content":[{"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"Q3 业务复盘"}]},{"type":"paragraph","content":[{"type":"text","text":"核心结论"}]}]}"#;
        assert_eq!(normalize_diff_summary_text(filled_pm), "Q3 业务复盘\n核心结论");

        assert_eq!(normalize_diff_summary_text("普通文本"), "普通文本");
        assert_eq!(normalize_diff_summary_text("<p>正文</p>"), "<p>正文</p>");
    }
}
