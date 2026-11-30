//! PI-DOC-* · 纯 Rust 原生 OOXML 编辑链 / 原生预览分流 / 样式子集 · DOC-CONVERT / X-SEQ-004
//!
//! 承接 L2（A-DOC-M-T-01 / A-DOC-M-S-01）：
//! - 编辑链由纯 Rust 原生 OOXML 引擎（`native_docx`）直接解析与手术式 Patch，零外部 Pandoc/LO 子进程；
//! - 原生 `.docx` 走前端 `PRV` 只读预览链，BDocx 走 `DOC` 编辑链，双链严格分离；
//! - 运行期媒体与报告目录统一收敛至 `app_data_dir/doc-runtime/*`。

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static DOC_RUNTIME_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// 初始化 DOC/AG 运行时工作根目录（收敛至 `<app_data_dir>/doc-runtime`，替代散落系统 `temp_dir()`）。
pub fn init_runtime_root(root: &Path) {
    let _ = std::fs::create_dir_all(root);
    let _ = DOC_RUNTIME_ROOT.set(root.to_path_buf());
}

/// 返回 DOC 运行期子目录（`edit-media` / `style-report` / `ag-snapshot`），测试或未初始化时回落到
/// `<temp_dir>/binder-doc-runtime/<kind>`。
pub fn runtime_sub_dir(kind: &str) -> PathBuf {
    let base = DOC_RUNTIME_ROOT
        .get()
        .cloned()
        .unwrap_or_else(|| std::env::temp_dir().join("binder-doc-runtime"));
    base.join(kind)
}

/// 原生 PPTX 候选编辑会话与空白模板生成。
pub mod pptx_session;
pub mod pptx_template;

/// PI-DOC-02 · 样式子集三级执行契约（BR-DOC-DATA-002）。
pub mod style_subset;
pub mod table_preview;

/// PI-DOC-01 · 转换生命周期 SM-DOC-01 + 管线边界（BR-DOC-STATE-001 / BR-DOC-DATA-001）。
pub mod convert;

/// PI-DOC-03 · 转换层 blockId 兜底（BR-DOC-DATA-003）。
pub mod block_backfill;

/// DOCX-NATIVE-ENGINE-01 · 原生 OOXML 创建、解析与手术式块级 Patch 引擎。
pub mod native_docx;

/// W2 · 纯 Rust 原生标准 XLSX 工作簿读写与字节级局部补丁引擎（BR-DOC-DATA-004）。
pub mod native_xlsx;

/// W4 · 标准 XLSX 首版确定性公式求值器（同表引用、四则、SUM，BR-DOC-DATA-004）。
pub mod xlsx_formula;

/// Phase 0 · 标准 XLSX 样式表（styles.xml）与列宽/行高解析器（BR-DOC-DATA-004）。
pub mod xlsx_styles;

/// Phase 0 · 纯 Rust 标准 XLSX OOXML 包级硬校验器（BR-DOC-DATA-004）。
pub mod xlsx_validator;

/// PI-DOC-01 · docx 编辑链 docx↔HTML 与纯 Rust md/txt↔docx（原生 OOXML 引擎承载，BR-DOC-DATA-001/002）。
pub mod edit_chain;

/// BDocx 图片媒体身份、资源校验与往返恢复报告。
pub mod image_media;

/// DOCX `w:color` 与编辑器 HTML `color` 的原生 OOXML 适配层。
pub mod docx_color;

/// DOCX `w:tcPr/w:shd` 与编辑器 TableCellShading 属性的原生 OOXML 适配层。
pub mod docx_cell_shading;

/// 原生 PPTX 包级结构与关系闭环硬校验器（Phase 0 · ED-X-R-13）。
pub mod pptx_validator;

/// 原生 PPTX 会话 Tauri IPC 路由。
pub mod pptx_routes;

/// 原生 PPTX 代理逐批预览、按轮裁决与异常退出重提案运行时（W4/W5）。
pub mod pptx_agent;

/// Tauri command 适配与转换链编排。
pub mod routes;
