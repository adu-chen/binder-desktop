//! DOCX 文本颜色的纯 Rust OOXML 恢复统计模型。
//!
//! 记录直接从 `word/document.xml` 的 `w:color` 读取文本颜色并在打开侧恢复时的统计数量，
//! 供样式报告明示未恢复运行片段。

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct ColorRecovery {
    pub detected_colored_runs: usize,
    pub restored_runs: usize,
    pub unrecovered_runs: usize,
}
