//! WP-AE-10 · 跨领域宿主能力内置 ActionProvider 集合（零耦合自注册范式）。
//!
//! 覆盖 5 大领域：
//! - A. 视图与导览域（FrontendUi，17 条 UiCommandRegistry 命令 + ui.guide.spotlight）
//! - B. 文档只读与诊断域（doc.check_quality / doc.compare / doc.read_history / doc.check / spreadsheet.* / compute.* / workspace.present_deliverables）
//! - C. 无损派生与输出域（doc.create_draft / prv.export — 目标存在时动态升格 S3）
//! - D. 本地资产域（kb.search / tpl.list / tpl.load / ast.list_entries）
//! - E. 历史、工作区与受保护导览域（ws.list_operations / ws.list_timeline / ws.plan_operation[S3] / system.* [GuideOnly]）
//!
//! 任何并行开发线（如时间轴恢复、PPTX/XLSX 新能力）均可仿照本模块实现 `ActionProvider` 自注册，
//! 无需修改 `ag/` 调度循环或提示词。

use crate::action_engine::registry::{ActionProvider, ActionRegistry};
use crate::action_engine::spec::{ActionDomain, ActionRuntime, AppActionSpec, SideEffectTier};
use crate::ipc::IpcError;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

/**
 * @GOV
 * codes:    BR-AG-STATE-007-API-AG-AG-ACTION-ENGINE-001
 * type:     API
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-STATE-007
 * boundary: in=ActionRegistryAndBuiltinProviders | out=RegisteredHostActionSpecsAndHandlers | effect=memory | does_not=bypass_policy_engine_or_gate
 */
/// 辅助构造器：避免冗长重复样板。
#[allow(clippy::too_many_arguments)]
fn make_spec(
    action_id: &str,
    domain: ActionDomain,
    runtime: ActionRuntime,
    effect_tier: SideEffectTier,
    summary: &str,
    keywords: &[&str],
    params_schema: Value,
    example_args: Option<Value>,
    ui_anchor: Option<&str>,
    timeout_ms: u64,
) -> AppActionSpec {
    AppActionSpec {
        action_id: action_id.to_string(),
        domain,
        runtime,
        summary: summary.to_string(),
        keywords: keywords.iter().map(|s| s.to_string()).collect(),
        effect_tier,
        reversible: matches!(
            effect_tier,
            SideEffectTier::S0PureRead | SideEffectTier::S1ReversibleLocal
        ),
        defer_loading: true,
        params_schema,
        example_args,
        ui_anchor: ui_anchor.map(str::to_string),
        follow_up_action_ids: vec![],
        timeout_ms,
    }
}

/// A. 前端工作台视图与导览域 Provider（与 `src/services/uiCommandRegistry.ts` 17 命令 1:1 对齐 + Spotlight）。
pub struct FrontendUiViewProvider;

/// 与前端 `ALLOWED_UI_VIEW_COMMANDS` 保持 1:1 对应的权威清单（供 CI 一致性单测核验）。
pub const FRONTEND_UI_ACTION_IDS: &[&str] = &[
    "ui.panel.switch",
    "ui.layout.setPaneWidth",
    "ui.layout.toggleEditor",
    "ui.fileTree.expandFolder",
    "ui.fileTree.collapseFolder",
    "ui.fileTree.revealFile",
    "ui.tabs.open",
    "ui.tabs.focus",
    "ui.tabs.closeClean",
    "ui.editor.scrollTo",
    "ui.view.setRuler",
    "ui.view.setGridlines",
    "ui.view.setFormattingMarks",
    "ui.view.setDarkPage",
    "ui.view.setZoom",
    "ui.view.switchMode",
    "ui.modal.open",
    "ui.model.select",
    "ui.guide.spotlight",
];

impl ActionProvider for FrontendUiViewProvider {
    fn provider_id(&self) -> &'static str {
        "sys.frontend_ui_view"
    }

    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String> {
        let items: Vec<(&str, &str, &[&str], Value, Option<Value>, Option<&str>)> = vec![
            (
                "ui.panel.switch",
                "切换左侧工作台面板（文件/大纲/记忆/知识库/模板/时间轴）",
                &["panel", "sidebar", "面板", "侧边栏", "时间轴", "切换面板"],
                json!({
                    "type": "object",
                    "properties": {
                        "panel": { "type": "string", "enum": ["files", "outline", "memory", "knowledge", "templates", "timeline"] }
                    },
                    "required": ["panel"]
                }),
                Some(json!({ "panel": "timeline" })),
                Some("nav-rail"),
            ),
            (
                "ui.layout.setPaneWidth",
                "调整左侧边栏或右侧对话栏宽度",
                &["layout", "width", "pane", "栏宽", "调整宽度", "布局"],
                json!({
                    "type": "object",
                    "properties": {
                        "pane": { "type": "string", "enum": ["side", "chat"] },
                        "width": { "type": "number" }
                    },
                    "required": ["pane", "width"]
                }),
                Some(json!({ "pane": "side", "width": 280 })),
                Some("workbench-root"),
            ),
            (
                "ui.layout.toggleEditor",
                "显示或隐藏中间文档编辑区域",
                &["editor", "toggle", "显示编辑器", "隐藏编辑器", "布局"],
                json!({
                    "type": "object",
                    "properties": { "visible": { "type": "boolean" } }
                }),
                Some(json!({ "visible": true })),
                Some("editor-pane"),
            ),
            (
                "ui.fileTree.expandFolder",
                "在左侧文件树中展开指定文件夹",
                &["filetree", "folder", "expand", "展开文件夹", "文件树", "目录"],
                json!({
                    "type": "object",
                    "properties": { "folderPath": { "type": "string" } },
                    "required": ["folderPath"]
                }),
                Some(json!({ "folderPath": "chapters" })),
                Some("file-tree"),
            ),
            (
                "ui.fileTree.collapseFolder",
                "在左侧文件树中折叠指定文件夹",
                &["filetree", "folder", "collapse", "折叠文件夹", "文件树"],
                json!({
                    "type": "object",
                    "properties": { "folderPath": { "type": "string" } },
                    "required": ["folderPath"]
                }),
                Some(json!({ "folderPath": "chapters" })),
                Some("file-tree"),
            ),
            (
                "ui.fileTree.revealFile",
                "在左侧文件树中展开父目录并高亮定位指定文件",
                &["filetree", "reveal", "locate", "定位文件", "高亮文件", "文件树"],
                json!({
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }),
                Some(json!({ "path": "notes/readme.md" })),
                Some("file-tree"),
            ),
            (
                "ui.tabs.open",
                "在编辑器标签栏打开指定文档或只读预览标签",
                &["tab", "open", "打开文件", "打开文档", "标签页", "预览"],
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "mode": { "type": "string", "enum": ["doc", "preview"] }
                    },
                    "required": ["path"]
                }),
                Some(json!({ "path": "report.docx", "mode": "preview" })),
                Some("editor-tabs"),
            ),
            (
                "ui.tabs.focus",
                "切换到已打开的指定文档标签页",
                &["tab", "focus", "switch", "切换标签", "聚焦文档"],
                json!({
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }),
                Some(json!({ "path": "notes/a.md" })),
                Some("editor-tabs"),
            ),
            (
                "ui.tabs.closeClean",
                "关闭无未保存修改的干净文档标签页（脏标签自动保护拒绝）",
                &["tab", "close", "关闭标签", "关闭文档"],
                json!({
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }),
                Some(json!({ "path": "notes/a.md" })),
                Some("editor-tabs"),
            ),
            (
                "ui.editor.scrollTo",
                "滚动编辑器视口定位到指定页码、块 ID 或标题，并默认触发 3 秒呼吸边框高亮脉冲（支持传 path 自动切换标签页）",
                &["scroll", "jump", "navigate", "highlight", "滚动", "跳转", "定位页码", "定位块", "定位修改", "高亮正文", "闪烁定位"],
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "可选目标文档相对路径，未激活时自动切换标签" },
                        "pageIndex": { "type": "integer" },
                        "blockId": { "type": "string" },
                        "heading": { "type": "string" },
                        "highlight": { "type": "boolean", "description": "是否对定位到的正文块触发呼吸高亮脉冲，默认 true" }
                    }
                }),
                Some(json!({ "blockId": "b_p_12345678", "highlight": true })),
                Some("editor-pane"),
            ),
            (
                "ui.view.setRuler",
                "开启或关闭编辑器标尺显示（纯视图态，不写盘）",
                &["ruler", "标尺", "显示标尺", "隐藏标尺", "视图"],
                json!({
                    "type": "object",
                    "properties": {
                        "enabled": { "type": "boolean" },
                        "path": { "type": "string" }
                    },
                    "required": ["enabled"]
                }),
                Some(json!({ "enabled": true })),
                Some("editor-toolbar"),
            ),
            (
                "ui.view.setGridlines",
                "开启或关闭编辑器网格线显示（纯视图态）",
                &["grid", "gridlines", "网格线", "网格", "视图"],
                json!({
                    "type": "object",
                    "properties": {
                        "enabled": { "type": "boolean" },
                        "path": { "type": "string" }
                    },
                    "required": ["enabled"]
                }),
                Some(json!({ "enabled": true })),
                Some("editor-toolbar"),
            ),
            (
                "ui.view.setFormattingMarks",
                "开启或关闭段落/空格等格式标记显示（纯视图态）",
                &["formatting", "marks", "格式标记", "段落标记", "不可见字符"],
                json!({
                    "type": "object",
                    "properties": {
                        "enabled": { "type": "boolean" },
                        "path": { "type": "string" }
                    },
                    "required": ["enabled"]
                }),
                Some(json!({ "enabled": true })),
                Some("editor-toolbar"),
            ),
            (
                "ui.view.setDarkPage",
                "开启或关闭编辑器深色纸张模式（纯视图态）",
                &["dark", "theme", "深色", "深色纸张", "夜间模式", "护眼"],
                json!({
                    "type": "object",
                    "properties": {
                        "enabled": { "type": "boolean" },
                        "path": { "type": "string" }
                    },
                    "required": ["enabled"]
                }),
                Some(json!({ "enabled": true })),
                Some("editor-toolbar"),
            ),
            (
                "ui.view.setZoom",
                "调整编辑器页面缩放比例（如 1.0 = 100%，纯视图态）",
                &["zoom", "scale", "缩放", "放大", "缩小", "视图比例"],
                json!({
                    "type": "object",
                    "properties": {
                        "zoom": { "type": "number" },
                        "path": { "type": "string" }
                    },
                    "required": ["zoom"]
                }),
                Some(json!({ "zoom": 1.25 })),
                Some("editor-toolbar"),
            ),
            (
                "ui.view.switchMode",
                "切换编辑器显示模式（富文本/源码视图，纯视图态）",
                &["mode", "source", "wysiwyg", "源码模式", "视图模式", "切换模式"],
                json!({
                    "type": "object",
                    "properties": {
                        "mode": { "type": "string", "enum": ["wysiwyg", "source", "page", "flow"] }
                    },
                    "required": ["mode"]
                }),
                Some(json!({ "mode": "source" })),
                Some("editor-toolbar"),
            ),
            (
                "ui.modal.open",
                "打开完整功能弹窗或设置页（model_config=完整模型与密钥管理页、export=导出弹窗、print=打印、page_setup=页面设置、timeline=时间轴；仅在用户需要完整管理界面或无专用轻量动作时使用，绝不代点确认）",
                &["modal", "dialog", "弹窗", "打开设置", "完整设置页", "打开导出", "打开打印", "页面设置", "时间轴"],
                json!({
                    "type": "object",
                    "properties": {
                        "modal": { "type": "string", "enum": ["model_config", "export", "print", "page_setup", "timeline"] }
                    },
                    "required": ["modal"]
                }),
                Some(json!({ "modal": "timeline" })),
                Some("workbench-root"),
            ),
            (
                "ui.guide.spotlight",
                "在界面上用 Spotlight 高亮导览目标控件位置，可选顺带打开完整受控弹窗（仅指路与呈现，存在专用轻量动作时不滥用弹窗）",
                &["spotlight", "highlight", "guide", "高亮", "导览", "指路", "在哪里"],
                json!({
                    "type": "object",
                    "properties": {
                        "targetId": { "type": "string" },
                        "label": { "type": "string" },
                        "openModal": { "type": "string", "enum": ["model_config", "export", "print", "page_setup", "timeline"] }
                    },
                    "required": ["targetId"]
                }),
                Some(json!({ "targetId": "nav-timeline-btn", "label": "点击这里打开工作区时间轴" })),
                Some("workbench-root"),
            ),
            (
                "ui.model.select",
                "切换当前对话使用的已配置 AI 模型（纯前端偏好切换，不涉及密钥；支持按 provider 或 model 名称匹配）",
                &["model", "switch model", "select model", "切换模型", "换个模型", "用claude", "用deepseek", "用openai"],
                json!({
                    "type": "object",
                    "properties": {
                        "provider": { "type": "string", "description": "可选服务商（如 deepseek/openai/anthropic/gemini）" },
                        "model": { "type": "string", "description": "可选模型 ID 或名称关键词（如 deepseek-chat / gpt-4o）" }
                    }
                }),
                Some(json!({ "provider": "deepseek", "model": "deepseek-chat" })),
                Some("workbench-agent"),
            ),
        ];

        for (id, summary, keywords, schema, example, anchor) in items {
            let spec = make_spec(
                id,
                ActionDomain::View,
                ActionRuntime::FrontendUi,
                SideEffectTier::S1ReversibleLocal,
                summary,
                keywords,
                schema,
                example,
                anchor,
                5_000,
            );
            registry.register_frontend_ui(spec, id)?;
        }
        Ok(())
    }
}

/// B. 文档只读、质检、电子表格与确定性计算 Provider（全部 S0_PureRead）。
pub struct DocumentReadAndDiagnosticsProvider;

impl ActionProvider for DocumentReadAndDiagnosticsProvider {
    fn provider_id(&self) -> &'static str {
        "ag.document_read_diagnostics"
    }

    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String> {
        // 1. doc.compare — LCS 块级差异对比
        registry.register_s0(
            make_spec(
                "doc.compare",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "对比工作区内两份文档的块级 LCS 文本差异（只读审稿）",
                &["compare_docs", "compare", "diff", "对比文档", "差异对比", "审稿"],
                json!({
                    "type": "object",
                    "properties": {
                        "pathA": { "type": "string" },
                        "pathB": { "type": "string" }
                    },
                    "required": ["pathA", "pathB"]
                }),
                Some(json!({ "pathA": "v1.md", "pathB": "v2.md" })),
                None,
                20_000,
            ),
            Arc::new(|handle, params| {
                let normalized = json!({
                    "path_a": params.get("pathA").or_else(|| params.get("path_a")),
                    "path_b": params.get("pathB").or_else(|| params.get("path_b")),
                });
                let text = crate::ag::doc_review_tools::exec_compare_docs(
                    handle.read_ctx(),
                    &normalized,
                )?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        // 4. doc.read_history — 文档级时间轴只读列表与版本预览
        registry.register_s0(
            make_spec(
                "doc.read_history",
                ActionDomain::History,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读查询文档的时间轴版本列表与历史快照预览",
                &["read_doc_history", "history", "timeline", "历史版本", "时间轴", "快照"],
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "version_seq": { "type": "integer" }
                    },
                    "required": ["path"]
                }),
                Some(json!({ "path": "report.docx" })),
                Some("nav-timeline-btn"),
                15_000,
            ),
            Arc::new(|handle, params| {
                let text = handle.query_db(|conn| {
                    crate::ag::doc_review_tools::exec_read_doc_history(
                        conn,
                        handle.workspace_id(),
                        handle.ws_root(),
                        params,
                    )
                })?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        // 5. spreadsheet.read_overview
        registry.register_s0(
            make_spec(
                "spreadsheet.read_overview",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读查看 .xlsx/.xls 电子表格的工作表列表、行列规模与表头概览",
                &["read_spreadsheet_overview", "xlsx", "excel", "spreadsheet", "表格概览", "工作表"],
                json!({
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }),
                Some(json!({ "path": "budget.xlsx" })),
                None,
                20_000,
            ),
            Arc::new(|handle, params| {
                let text = crate::ag::spreadsheet_tools::exec_read_spreadsheet_overview(
                    handle.read_ctx(),
                    params,
                )?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        // 6. spreadsheet.read_range
        registry.register_s0(
            make_spec(
                "spreadsheet.read_range",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读读取 .xlsx/.xls 指定工作表与行列范围的单元格值",
                &["read_spreadsheet_range", "xlsx", "excel", "cells", "读取表格", "单元格"],
                json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "sheet": { "type": "string", "description": "工作表名（先调 spreadsheet.overview 获取）" },
                        "start_row": { "type": "integer", "minimum": 1 },
                        "end_row": { "type": "integer", "minimum": 1 },
                        "start_col": { "type": "integer", "minimum": 1 },
                        "end_col": { "type": "integer", "minimum": 1 },
                        "max_rows": { "type": "integer", "minimum": 1 }
                    },
                    "required": ["path", "sheet"]
                }),
                Some(json!({ "path": "budget.xlsx", "sheet": "Sheet1", "start_row": 1, "end_row": 50 })),
                None,
                20_000,
            ),
            Arc::new(|handle, params| {
                let text = crate::ag::spreadsheet_tools::exec_read_spreadsheet_range(
                    handle.read_ctx(),
                    params,
                )?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        // 7. compute.math
        registry.register_s0(
            make_spec(
                "compute.math",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "零 Shell 确定性数学表达式求值（支持 pct_change、cagr 等财务/写作公式）",
                &["compute_math", "math", "calc", "计算", "算术", "增长率", "cagr"],
                json!({
                    "type": "object",
                    "properties": { "expression": { "type": "string" } },
                    "required": ["expression"]
                }),
                Some(json!({ "expression": "pct_change(120, 156)" })),
                None,
                5_000,
            ),
            Arc::new(|_handle, params| {
                let text = crate::ag::compute_tools::exec_compute_math(params)?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        // 8. compute.stats
        registry.register_s0(
            make_spec(
                "compute.stats",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "对数组或工作区 .xlsx 列执行描述性统计（均值/中位数/标准差/分位数/增长率）",
                &["compute_stats", "stats", "statistics", "统计", "均值", "标准差", "数据分析"],
                json!({
                    "type": "object",
                    "properties": {
                        "values": { "type": "array" },
                        "path": { "type": "string" },
                        "sheet": { "type": "string" },
                        "column": { "type": "string" }
                    }
                }),
                Some(json!({ "values": [10, 20, 30, 40] })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let text = crate::ag::compute_tools::exec_compute_stats(handle.read_ctx(), params)?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        // 9. workspace.present_deliverables
        registry.register_s0(
            make_spec(
                "workspace.present_deliverables",
                ActionDomain::Workspace,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "核验并生成工作区真实交付物卡片清单（存在性、大小与来源状态）",
                &["present_deliverables", "deliverables", "交付物", "核验产出", "成果清单"],
                json!({
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "交付物卡片标题" },
                        "summary": { "type": "string", "description": "本次成果简要总结" },
                        "deliverables": {
                            "type": "array",
                            "minItems": 1,
                            "items": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string" },
                                    "label": { "type": "string" },
                                    "note": { "type": "string" }
                                },
                                "required": ["path"]
                            }
                        }
                    },
                    "required": ["title", "summary", "deliverables"]
                }),
                Some(json!({
                    "title": "交付成果清单",
                    "summary": "已完成文档修订并生成可审阅产物",
                    "deliverables": [{ "path": "report.docx", "label": "最终报告" }]
                })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let text = crate::ag::interaction_tools::exec_present_deliverables(
                    handle.read_ctx(),
                    params,
                )?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        Ok(())
    }
}

/// C. 无损派生与输出域 Provider（S1_ReversibleLocal：不覆写原件；目标已存在动态升格 S3）。
pub struct NonDestructiveDerivationProvider;

/// 计算 `doc.create_draft` 的目标草稿相对路径。
pub fn compute_draft_rel_path(rel_path: &str) -> Result<(String, bool), IpcError> {
    let p = Path::new(rel_path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "docx" | "pptx" | "xlsx") {
        return Err(IpcError::new(
            "DOC_UNSUPPORTED_LEGACY_FORMAT",
            "仅支持对 .docx / .pptx / .xlsx 原生文档创建编辑草稿",
            false,
            false,
        ));
    }
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| IpcError::new("DOC_PATH_INVALID", "无法解析文件名", false, false))?;
    let parent = p
        .parent()
        .map(|x| x.to_string_lossy().to_string())
        .filter(|s| !s.is_empty());
    let draft_rel = match parent {
        Some(d) => format!("{d}/{stem}.draft.{ext}"),
        None => format!("{stem}.draft.{ext}"),
    };
    Ok((draft_rel, ext == "docx"))
}

/// 计算 `prv.export` 的目标导出相对路径。
pub fn compute_export_dest_rel_path(rel_path: &str, format: &str) -> String {
    let stem = rel_path
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(rel_path);
    format!("{stem}.{}", format.trim().to_ascii_lowercase())
}

impl ActionProvider for NonDestructiveDerivationProvider {
    fn provider_id(&self) -> &'static str {
        "doc_prv.non_destructive_derivation"
    }

    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String> {
        // 1. doc.create_draft
        registry.register_s1(
            make_spec(
                "doc.create_draft",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "为原生只读 .docx/.pptx/.xlsx 创建同目录可编辑草稿副本（*.draft.*），绝不修改原件；草稿已存在且 overwrite=false 时幂等返回",
                &["create_draft", "draft", "docx", "pptx", "xlsx", "创建草稿", "编辑草稿", "副本"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "原生文档相对路径" },
                        "overwrite": { "type": "boolean", "description": "若草稿已存在是否覆盖（true 将触发 S3 裁决）" }
                    },
                    "required": ["relPath"]
                }),
                Some(json!({ "relPath": "proposal.docx", "overwrite": false })),
                None,
                15_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let (draft_rel, is_docx) = compute_draft_rel_path(rel_path)?;
                if is_docx && crate::workspace::listing::is_bdocx(handle.read().ws_root(), rel_path)
                {
                    return Err(IpcError::new(
                        "DOC_DRAFT_SOURCE_IS_BDOCX",
                        "当前文档已是可编辑 BDocx，无需重复创建编辑草稿",
                        false,
                        false,
                    ));
                }
                let is_xlsx = draft_rel.to_ascii_lowercase().ends_with(".xlsx");
                let overwrite = params
                    .get("overwrite")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let (_, already_exists) = handle.resolve_non_overwriting_target(&draft_rel)?;
                if already_exists && !overwrite {
                    if is_docx {
                        handle.mark_new_bdocx_draft(&draft_rel)?;
                    } else if is_xlsx
                        && crate::workspace::listing::get_editable_xlsx(
                            handle.read().ws_root(),
                            &draft_rel,
                        )
                        .is_none()
                    {
                        let ws_root = handle.read().ws_root();
                        if let Ok(abs_draft) = crate::workspace::resolve_in_workspace(ws_root, &draft_rel) {
                            let bytes = std::fs::read(&abs_draft).unwrap_or_default();
                            let sha = crate::doc::native_xlsx::sha256_hex(&bytes);
                            let _ = crate::workspace::listing::register_editable_xlsx(
                                ws_root,
                                &draft_rel,
                                "copy",
                                Some(rel_path),
                                &sha,
                            );
                        }
                    }
                    return Ok(json!({
                        "relPath": draft_rel,
                        "alreadyExisted": true,
                    }));
                }
                if already_exists && overwrite {
                    let ws_root = handle.read().ws_root();
                    let abs_src = crate::workspace::resolve_in_workspace(ws_root, rel_path)?;
                    let abs_dst = crate::workspace::resolve_in_workspace(ws_root, &draft_rel)?;
                    std::fs::copy(&abs_src, &abs_dst).map_err(|e| {
                        IpcError::new(
                            "DOC_DRAFT_OVERWRITE_FAILED",
                            &format!("覆写草稿文件失败: {e}"),
                            false,
                            false,
                        )
                    })?;
                } else {
                    handle.copy_to_new_target(rel_path, &draft_rel)?;
                }
                if is_docx {
                    handle.mark_new_bdocx_draft(&draft_rel)?;
                } else if is_xlsx {
                    let ws_root = handle.read().ws_root();
                    let abs_draft = crate::workspace::resolve_in_workspace(ws_root, &draft_rel)?;
                    let bytes = std::fs::read(&abs_draft).unwrap_or_default();
                    let sha = crate::doc::native_xlsx::sha256_hex(&bytes);
                    crate::workspace::listing::register_editable_xlsx(
                        ws_root,
                        &draft_rel,
                        "copy",
                        Some(rel_path),
                        &sha,
                    )?;
                }
                Ok(json!({
                    "relPath": draft_rel,
                    "alreadyExisted": false,
                }))
            }),
        )?;

        // 2. prv.export
        let mut export_spec = make_spec(
            "prv.export",
            ActionDomain::Export,
            ActionRuntime::BackendRust,
            SideEffectTier::S1ReversibleLocal,
            "将工作区文档导出为目标格式（docx/md/txt/html；PDF 请走系统打印对话框）到新路径；目标文件若已存在需经用户确认后方可覆盖",
            &["export", "docx", "html", "md", "txt", "导出", "转换导出", "输出文件"],
            json!({
                "type": "object",
                "properties": {
                    "relPath": { "type": "string", "description": "源文档相对路径" },
                    "format": { "type": "string", "enum": ["docx", "md", "txt", "html"] }
                },
                "required": ["relPath", "format"]
            }),
            Some(json!({ "relPath": "notes/summary.md", "format": "docx" })),
            None,
            25_000,
        );
        export_spec.follow_up_action_ids = vec![
            "ui.tabs.open".to_string(),
            "prv.open_external".to_string(),
        ];
        registry.register_s1(
            export_spec,
            Arc::new(|handle, params| {
                let rel_path = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let format = params
                    .get("format")
                    .and_then(Value::as_str)
                    .ok_or_else(|| IpcError::new("PRV_FORMAT_REQUIRED", "缺少 format 参数", false, false))?;
                let src_ext = Path::new(rel_path)
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("");
                let dest_rel = compute_export_dest_rel_path(rel_path, format);
                let abs_src = handle.read().resolve_read_path(rel_path)?;
                let (abs_dest, exists) = handle.resolve_non_overwriting_target(&dest_rel)?;
                if exists && !handle.is_overwrite_confirmed() {
                    return Err(IpcError::new(
                        "ACTION_S1_OVERWRITE_FORBIDDEN",
                        &format!("导出目标 {dest_rel} 已存在，S1 句柄禁止静默覆写"),
                        false,
                        false,
                    ));
                }
                crate::prv::export(&abs_src, src_ext, format, &abs_dest)?;
                Ok(json!({
                    "sourcePath": rel_path,
                    "relPath": dest_rel,
                    "format": format,
                }))
            }),
        )?;

        // 3. prv.list_open_apps (S0_PureRead)
        registry.register_s0(
            make_spec(
                "prv.list_open_apps",
                ActionDomain::Export,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "查询本机可用于打开指定工作区文件的外部应用列表（如 Word / 预览 / 浏览器）",
                &["open apps", "external app", "打开方式", "本地应用", "外部打开"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "工作区文件相对路径" }
                    },
                    "required": ["relPath"]
                }),
                Some(json!({ "relPath": "report.docx" })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let abs = handle.resolve_read_path(rel_path)?;
                let apps = crate::prv::list_open_apps(&abs)?;
                Ok(json!({
                    "relPath": rel_path,
                    "count": apps.len(),
                    "apps": apps,
                }))
            }),
        )?;

        // 4. prv.open_external (S1_ReversibleLocal — 零写盘，调用系统默认应用打开文件)
        registry.register_s1(
            make_spec(
                "prv.open_external",
                ActionDomain::Export,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "使用系统默认本地应用打开指定工作区文件（如在 Word、预览或浏览器中查看已导出文档）",
                &["open external", "open local", "本地打开", "外部打开", "系统打开", "word打开"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "工作区文件相对路径" }
                    },
                    "required": ["relPath"]
                }),
                Some(json!({ "relPath": "00_可视化验证清单.docx" })),
                None,
                10_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let abs = handle.read().resolve_read_path(rel_path)?;
                let outcome = crate::prv::open_external(&abs)?;
                Ok(json!({
                    "relPath": rel_path,
                    "opened": true,
                    "mode": outcome.mode,
                    "app": outcome.app,
                }))
            }),
        )?;

        Ok(())
    }
}

/// D. 本地资产只读域 Provider（KB / TPL / AST，严格当前工作区隔离，全部 S0_PureRead）。
pub struct LocalAssetsReadProvider;

impl ActionProvider for LocalAssetsReadProvider {
    fn provider_id(&self) -> &'static str {
        "assets.local_read"
    }

    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String> {
        registry.register_s0(
            make_spec(
                "kb.search",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "在当前工作区本地知识库中按关键词检索可溯源资料",
                &["kb_search", "knowledge", "知识库", "检索资料", "本地知识"],
                json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string" },
                        "limit": { "type": "integer" }
                    },
                    "required": ["query"]
                }),
                Some(json!({ "query": "架构规范", "limit": 5 })),
                None,
                15_000,
            ),
            Arc::new(|handle, params| {
                let text = handle.query_db(|conn| {
                    crate::ag::local_assets_tools::exec_kb_search(
                        conn,
                        handle.workspace_id(),
                        params,
                    )
                })?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        registry.register_s0(
            make_spec(
                "tpl.list",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "列出当前工作区所有可用的写作模板",
                &["list_templates", "template", "模板列表", "查看模板"],
                json!({ "type": "object", "properties": {} }),
                Some(json!({})),
                None,
                10_000,
            ),
            Arc::new(|handle, _params| {
                let text = handle.query_db(|conn| {
                    crate::ag::local_assets_tools::exec_list_templates(conn, handle.workspace_id())
                })?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        registry.register_s0(
            make_spec(
                "tpl.load",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "读取指定写作模板的正文与占位变量说明",
                &["load_template", "template", "加载模板", "读取模板"],
                json!({
                    "type": "object",
                    "properties": { "template_id": { "type": "string" } },
                    "required": ["template_id"]
                }),
                Some(json!({ "template_id": "tpl-weekly" })),
                None,
                10_000,
            ),
            Arc::new(|handle, params| {
                let text = handle.query_db(|conn| {
                    crate::ag::local_assets_tools::exec_load_template(
                        conn,
                        handle.workspace_id(),
                        params,
                    )
                })?;
                Ok(serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text })))
            }),
        )?;

        registry.register_s0(
            make_spec(
                "ast.list_entries",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读列出当前工作区用户管理的本地项目记忆条目（不自动写入或注入）",
                &["memory", "ast", "项目记忆", "长期记忆", "查看记忆"],
                json!({ "type": "object", "properties": {} }),
                Some(json!({})),
                None,
                10_000,
            ),
            Arc::new(|handle, _params| {
                let entries = handle.query_db(|conn| {
                    crate::ast::store::list_active(conn, handle.workspace_id()).map_err(|e| {
                        IpcError::new("AST_DB_ERROR", &format!("读取项目记忆失败: {e}"), true, false)
                    })
                })?;
                Ok(json!({
                    "count": entries.len(),
                    "entries": entries,
                }))
            }),
        )?;

        // 5. kb.ingest (S1_ReversibleLocal — 主动入库到当前工作区知识库，强校验可溯源 sourceRef)
        registry.register_s1(
            make_spec(
                "kb.ingest",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "将用户指定的文本、摘要或资料主动沉淀入当前工作区本地知识库（需提供可溯源 sourceRef，仅落当前工作区库且随时可删）",
                &["kb", "ingest", "save knowledge", "加入知识库", "沉淀知识", "收录资料", "入库"],
                json!({
                    "type": "object",
                    "properties": {
                        "content": { "type": "string", "description": "要沉淀的知识正文或摘要" },
                        "sourceRef": { "type": "string", "description": "可溯源来源标识（如工作区文档相对路径或明确来源说明）" },
                        "organization": { "type": "string", "description": "可选分类标签或目录归属" }
                    },
                    "required": ["content", "sourceRef"]
                }),
                Some(json!({ "content": "核心验收结论摘要", "sourceRef": "00_可视化验证清单.md" })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let content = params
                    .get("content")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let source_ref = params
                    .get("sourceRef")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let organization = params.get("organization").and_then(Value::as_str);
                let ws_id = handle.read().workspace_id().to_string();
                let entry_id = handle.read().query_db(|conn| {
                    crate::kb::store::ingest(conn, &ws_id, content, source_ref, organization)
                })?;
                Ok(json!({
                    "entryId": entry_id,
                    "sourceRef": source_ref,
                    "organization": organization,
                }))
            }),
        )?;

        // 6. tpl.create (S1_ReversibleLocal — 将文档骨架或常用结构保存为工作区写作模板)
        registry.register_s1(
            make_spec(
                "tpl.create",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "将文档结构或常用内容保存为当前工作区的新写作模板（可随时在模板库查看与复用）",
                &["template", "create template", "保存模板", "新建模板", "沉淀模板"],
                json!({
                    "type": "object",
                    "properties": {
                        "templateKind": { "type": "string", "description": "模板类型或名称（如 周报、方案书、会议纪要）" },
                        "body": { "type": "string", "description": "模板正文内容" },
                        "organization": { "type": "string", "description": "可选分组标签" }
                    },
                    "required": ["templateKind", "body"]
                }),
                Some(json!({ "templateKind": "项目周报", "body": "# 本周进展\n\n## 下周计划\n" })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let kind = params
                    .get("templateKind")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| IpcError::new("TPL_KIND_REQUIRED", "缺少 templateKind 参数", false, false))?;
                let body = params
                    .get("body")
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| IpcError::new("TPL_BODY_REQUIRED", "模板内容 body 不能为空", false, false))?;
                let organization = params.get("organization").and_then(Value::as_str);
                let ws_id = handle.read().workspace_id().to_string();
                let template_id = handle.read().query_db(|conn| {
                    crate::tpl::template::create_template(conn, &ws_id, kind, body, organization)
                })?;
                Ok(json!({
                    "templateId": template_id,
                    "templateKind": kind,
                    "organization": organization,
                }))
            }),
        )?;

        // 7. kb.list (S0_PureRead — 列出当前工作区全部本地知识库条目元信息)
        registry.register_s0(
            make_spec(
                "kb.list",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "列出当前工作区本地知识库中的所有已沉淀条目（返回条目 ID、来源与分类）",
                &["kb list", "knowledge list", "知识库列表", "查看知识库", "已收录知识"],
                json!({ "type": "object", "properties": {} }),
                None,
                None,
                5_000,
            ),
            Arc::new(|handle, _params| {
                let ws_id = handle.workspace_id().to_string();
                let rows = handle.query_db(|conn| {
                    crate::kb::store::list_for_management(conn, &ws_id).map_err(|e| {
                        IpcError::new(
                            "KB_LIST_FAILED",
                            &format!("列出知识库条目失败: {e}"),
                            true,
                            false,
                        )
                    })
                })?;
                let items: Vec<Value> = rows
                    .into_iter()
                    .map(|(entry_id, source_ref, organization)| {
                        json!({
                            "entryId": entry_id,
                            "sourceRef": source_ref,
                            "organization": organization,
                        })
                    })
                    .collect();
                Ok(json!({
                    "count": items.len(),
                    "entries": items,
                }))
            }),
        )?;

        // 8. asset.generate_image (S1_LocalWrite — 经受控 AI 网关生成插图/概念图并安全落盘至工作区 .binder/assets/generated/)
        let mut gen_image_spec = make_spec(
            "asset.generate_image",
            ActionDomain::Asset,
            ActionRuntime::BackendRust,
            SideEffectTier::S1ReversibleLocal,
            "经受控 AI 网关按提示词生成高质量配图/插画/封面主视觉，自动落盘至工作区受控资源目录并返回 relPath（直接作为 block.insert(imageBlock) 的 src 传给 docx_edit 即可插入文档）",
            &[
                "generate_image",
                "image generation",
                "ai生图",
                "生成图片",
                "画图",
                "插画",
                "配图",
                "封面图",
                "概念图",
            ],
            json!({
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "description": "清晰具体的英文或中文画面描述（建议含主体、构图、配色、风格，避免画面内大段文字）" },
                    "aspectRatio": { "type": "string", "enum": ["16:9", "4:3", "1:1", "3:4"], "description": "画幅比例，默认 16:9" },
                    "size": { "type": "string", "enum": ["1024x1024", "1536x1024", "1024x1536"], "description": "可选像素尺寸（OpenAI 兼容）" }
                },
                "required": ["prompt"]
            }),
            Some(json!({
                "prompt": "Minimalist editorial illustration of a modern architectural bridge in deep navy and slate tones, clean white background",
                "aspectRatio": "16:9"
            })),
            None,
            60_000,
        );
        gen_image_spec.follow_up_action_ids = vec![];
        registry.register_s1(
            gen_image_spec,
            Arc::new(|handle, params| {
                use sha2::{Digest, Sha256};

                fn decode_std_base64(input: &str) -> Result<Vec<u8>, String> {
                    let mut out = Vec::with_capacity(input.len() * 3 / 4);
                    let mut buf: u32 = 0;
                    let mut bits: u8 = 0;
                    for &b in input.as_bytes() {
                        if b.is_ascii_whitespace() || b == b'=' {
                            continue;
                        }
                        let val = match b {
                            b'A'..=b'Z' => b - b'A',
                            b'a'..=b'z' => b - b'a' + 26,
                            b'0'..=b'9' => b - b'0' + 52,
                            b'+' => 62,
                            b'/' => 63,
                            _ => return Err(format!("非法 base64 字节: 0x{b:02x}")),
                        };
                        buf = (buf << 6) | (val as u32);
                        bits += 6;
                        if bits >= 8 {
                            bits -= 8;
                            out.push(((buf >> bits) & 0xFF) as u8);
                        }
                    }
                    Ok(out)
                }

                let prompt = params
                    .get("prompt")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        IpcError::new(
                            "AG_IMAGE_PROMPT_REQUIRED",
                            "asset.generate_image 必须提供非空 prompt 描述",
                            false,
                            false,
                        )
                    })?;
                if prompt.chars().count() > 1200 {
                    return Err(IpcError::new(
                        "AG_IMAGE_PROMPT_TOO_LONG",
                        "生图 prompt 长度不能超过 1200 字符",
                        false,
                        false,
                    ));
                }
                let aspect_ratio = params
                    .get("aspectRatio")
                    .or_else(|| params.get("aspect_ratio"))
                    .and_then(Value::as_str)
                    .unwrap_or("16:9");
                let size = params.get("size").and_then(Value::as_str);
                let mut payload = json!({
                    "prompt": prompt,
                    "aspect_ratio": aspect_ratio,
                });
                if let Some(sz) = size {
                    payload["size"] = json!(sz);
                }

                let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
                let gw_resp = tokio::task::block_in_place(|| {
                    tauri::async_runtime::block_on(crate::ent::gateway::invoke_image_generation(
                        payload,
                        std::time::Duration::from_secs(55),
                        cancelled,
                    ))
                })?;

                let b64 = gw_resp
                    .get("image_base64")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        IpcError::new(
                            "AG_IMAGE_EMPTY_RESPONSE",
                            "生图网关未返回有效图像数据",
                            true,
                            false,
                        )
                    })?;
                let raw_bytes = decode_std_base64(b64).map_err(|e| {
                    IpcError::new(
                        "AG_IMAGE_DECODE_FAILED",
                        &format!("生图 Base64 解码失败: {e}"),
                        false,
                        false,
                    )
                })?;
                if raw_bytes.is_empty() || raw_bytes.len() > 10 * 1024 * 1024 {
                    return Err(IpcError::new(
                        "AG_IMAGE_SIZE_INVALID",
                        "生成图像字节大小超出安全范围（上限 10MB）",
                        false,
                        false,
                    ));
                }
                let (ext, mime) = if raw_bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
                    ("png", "image/png")
                } else if raw_bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
                    ("jpg", "image/jpeg")
                } else if raw_bytes.len() >= 12
                    && &raw_bytes[0..4] == b"RIFF"
                    && &raw_bytes[8..12] == b"WEBP"
                {
                    ("webp", "image/webp")
                } else {
                    return Err(IpcError::new(
                        "AG_IMAGE_INVALID_FORMAT",
                        "生图返回了不受支持的非图片二进制格式",
                        false,
                        false,
                    ));
                };

                let digest = Sha256::digest(&raw_bytes);
                let hash_hex = format!(
                    "{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
                    digest[0], digest[1], digest[2], digest[3], digest[4], digest[5]
                );
                let rel_path = format!(".binder/assets/generated/gen_{hash_hex}.{ext}");
                let ws_root = handle.read().ws_root();
                let abs_path = crate::workspace::resolve_in_workspace(ws_root, &rel_path)?;
                if let Some(parent) = abs_path.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        IpcError::new(
                            "WS_WRITE_FAILED",
                            &format!("创建生图资源目录失败: {e}"),
                            true,
                            false,
                        )
                    })?;
                }
                std::fs::write(&abs_path, &raw_bytes).map_err(|e| {
                    IpcError::new(
                        "WS_WRITE_FAILED",
                        &format!("保存生成图像失败: {e}"),
                        true,
                        false,
                    )
                })?;

                // 严禁把数 MB 的 Base64 dataUrl 回注给模型上下文；仅返回工作区 relPath，
                // 由前端 edUdeBridge 在 docx_edit(block.insert(imageBlock, src: relPath)) 时本地解码为内嵌图像字节。
                Ok(json!({
                    "relPath": rel_path,
                    "mimeType": mime,
                    "bytes": raw_bytes.len(),
                    "provider": gw_resp.get("provider").and_then(Value::as_str).unwrap_or("gateway"),
                    "model": gw_resp.get("model").and_then(Value::as_str).unwrap_or("unknown"),
                    "revisedPrompt": gw_resp.get("revised_prompt").and_then(Value::as_str),
                }))
            }),
        )?;

        Ok(())
    }
}

/// E. 工作区历史、受控 S3 资源计划与受保护系统导览域 Provider。
pub struct WorkspaceHistoryAndGuidanceProvider;

impl ActionProvider for WorkspaceHistoryAndGuidanceProvider {
    fn provider_id(&self) -> &'static str {
        "ws_sys.history_and_guidance"
    }

    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String> {
        // 1. ws.list_operations (S0_PureRead)
        registry.register_s0(
            make_spec(
                "ws.list_operations",
                ActionDomain::History,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读列出当前工作区最近的 WorkspaceOperation 资源操作计划与执行记录",
                &["operations", "workspace", "操作记录", "文件操作历史", "资源变更记录"],
                json!({
                    "type": "object",
                    "properties": {
                        "limit": { "type": "integer" }
                    }
                }),
                Some(json!({ "limit": 20 })),
                Some("nav-timeline-btn"),
                10_000,
            ),
            Arc::new(|handle, params| {
                let limit = params
                    .get("limit")
                    .and_then(Value::as_u64)
                    .unwrap_or(20)
                    .clamp(1, 100) as usize;
                let plans = handle.query_db(|conn| {
                    crate::workspace::operation::list_plans(conn, handle.workspace_id(), None)
                        .map_err(|e| {
                            IpcError::new(
                                "WS_OP_LIST_FAILED",
                                &format!("查询工作区操作记录失败: {e}"),
                                true,
                                false,
                            )
                        })
                })?;
                let total = plans.len();
                let sliced: Vec<_> = plans.into_iter().take(limit).collect();
                Ok(json!({
                    "total": total,
                    "operations": sliced,
                }))
            }),
        )?;

        // 2. ws.list_timeline (S0_PureRead)
        registry.register_s0(
            make_spec(
                "ws.list_timeline",
                ActionDomain::History,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读查询指定文档在 WorkspaceTimeline 中的全部历史快照节点（含已保存版本与可追溯记录）",
                &["timeline", "snapshot", "restore", "时间轴", "快照", "恢复", "历史节点", "误删"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "文档相对路径" }
                    },
                    "required": ["relPath"]
                }),
                Some(json!({ "relPath": "report.docx" })),
                Some("nav-timeline-btn"),
                10_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let doc_ref = crate::types::DocRef {
                    workspace_id: handle.workspace_id().to_string(),
                    rel_path: rel_path.to_string(),
                    doc_type: Path::new(rel_path)
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("bin")
                        .to_ascii_lowercase(),
                };
                let nodes = handle.query_db(|conn| {
                    crate::workspace::timeline::list_timeline(conn, &doc_ref)
                        .map_err(|e| {
                            IpcError::new(
                                "WS_TIMELINE_READ_FAILED",
                                &format!("查询时间轴节点失败: {e}"),
                                true,
                                false,
                            )
                        })
                })?;
                Ok(json!({
                    "relPath": rel_path,
                    "count": nodes.len(),
                    "nodes": nodes,
                }))
            }),
        )?;

        // 2b. ws.preview_timeline_node (S0_PureRead — 只读预览指定时间轴节点的历史快照内容)
        registry.register_s0(
            make_spec(
                "ws.preview_timeline_node",
                ActionDomain::History,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读预览文档时间轴上某一历史节点的快照内容（支持纯文本/Markdown 与 DOCX 文本提取，绝不修改当前文档）",
                &["timeline preview", "snapshot preview", "预览历史版本", "查看快照", "时间轴内容"],
                json!({
                    "type": "object",
                    "properties": {
                        "entryId": { "type": "string", "description": "从 ws.list_timeline 获取的节点 entry_id" },
                        "maxChars": { "type": "integer", "description": "可选最大返回字符数，默认 4000" }
                    },
                    "required": ["entryId"]
                }),
                Some(json!({ "entryId": "tl-123" })),
                Some("nav-timeline-btn"),
                8_000,
            ),
            Arc::new(|handle, params| {
                let entry_id = params
                    .get("entryId")
                    .or_else(|| params.get("entry_id"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| IpcError::new("WS_ENTRY_ID_REQUIRED", "缺少 entryId 参数", false, false))?;
                let max_chars = params
                    .get("maxChars")
                    .and_then(Value::as_u64)
                    .map(|n| (n as usize).clamp(200, 16_000))
                    .unwrap_or(4_000);
                let bytes = handle.query_db(|conn| crate::workspace::timeline::preview_node(conn, entry_id))?;
                let raw_text = if bytes.starts_with(b"PK\x03\x04") {
                    crate::doc::native_docx::extract_plain_text_from_bytes(&bytes)
                        .unwrap_or_else(|_| format!("[二进制快照，共 {} 字节]", bytes.len()))
                } else {
                    String::from_utf8_lossy(&bytes).into_owned()
                };
                let total_chars = raw_text.chars().count();
                let preview: String = raw_text.chars().take(max_chars).collect();
                Ok(json!({
                    "entryId": entry_id,
                    "sizeBytes": bytes.len(),
                    "totalChars": total_chars,
                    "truncated": total_chars > max_chars,
                    "preview": preview,
                }))
            }),
        )?;

        // 2c. ws.list_workspaces (S0_PureRead — 查询当前已登记的工作区列表)
        registry.register_s0(
            make_spec(
                "ws.list_workspaces",
                ActionDomain::Workspace,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读列出本机已登记的工作区清单（包含工作区名称与根目录路径）",
                &["workspaces", "list workspaces", "工作区列表", "所有项目", "查看工作区"],
                json!({ "type": "object", "properties": {} }),
                None,
                None,
                5_000,
            ),
            Arc::new(|handle, _params| {
                let workspaces = handle.query_db(|conn| {
                    crate::workspace::lifecycle::list_workspaces(conn).map_err(|e| {
                        IpcError::new(
                            "WS_LIST_FAILED",
                            &format!("列出工作区失败: {e}"),
                            true,
                            false,
                        )
                    })
                })?;
                Ok(json!({
                    "count": workspaces.len(),
                    "workspaces": workspaces,
                }))
            }),
        )?;

        // 3. ws.plan_operation (S3_DestructiveOrExternal — 强制由策略引擎停泊 DecisionRequest)
        registry.register_s3(
            make_spec(
                "ws.plan_operation",
                ActionDomain::Workspace,
                ActionRuntime::BackendRust,
                SideEffectTier::S3DestructiveOrExternal,
                "创建/删除/移动/重命名工作区文件或目录（S3 破坏性资源操作，强制经 DecisionRequest 前置裁决）",
                &["delete", "rename", "move", "create", "删除文件", "重命名", "移动文件", "创建目录"],
                json!({
                    "type": "object",
                    "properties": {
                        "operation": { "type": "string" },
                        "relPath": { "type": "string" }
                    },
                    "required": ["operation"]
                }),
                Some(json!({ "operation": "delete_file", "relPath": "old.md" })),
                None,
                15_000,
            ),
            Arc::new(|_handle, _params| {
                Err(IpcError::new(
                    "ACTION_DECISION_REQUIRED",
                    "S3 资源操作必须经 plan_workspace_operation 停泊于 DecisionRequest，待用户确认后由 WS 执行",
                    false,
                    false,
                ))
            }),
        )?;

        // 4a. 极简 BYOK 信息流安全配置卡（AE-FOLLOWUP-02：零密钥参数，仅预填默认服务商/模型，密钥由前端卡片直通网关）
        let mut byok_setup_spec = make_spec(
            "system.byok_setup_card",
            ActionDomain::System,
            ActionRuntime::BackendRust,
            SideEffectTier::S0PureRead,
            "在聊天信息流中弹出极简 API Key 安全配置卡片（配置/接入/更新自定义模型密钥的默认轻量入口，提交后自动测试连通性）。若不确定目标服务商的最新可用模型 ID，先调用 system.list_models 查询宿主实时模型目录或联网确认官方文档，勿凭记忆猜测。若用户在聊天中误发了明文密钥，严禁读取或代填，须声明已无视并直接递出此卡。",
            &[
                "byok",
                "model",
                "setup",
                "configure",
                "api key",
                "密钥",
                "模型",
                "模型配置",
                "配置模型",
                "设置模型",
                "接入模型",
                "填写密钥",
                "配置byok",
                "自定义模型",
            ],
            json!({
                "type": "object",
                "properties": {
                    "provider": {
                        "type": "string",
                        "enum": ["deepseek", "openai", "anthropic", "gemini"],
                        "description": "可选默认服务商，未指定时默认 deepseek"
                    },
                    "model": {
                        "type": "string",
                        "description": "可选默认模型 ID；请以 system.list_models 返回的实时目录或官方最新文档为准，未指定时使用该服务商实时目录首选项"
                    },
                    "userPastedKeyInChat": {
                        "type": "boolean",
                        "description": "用户是否在聊天消息中粘贴了疑似明文密钥；为 true 时卡片显示安全提醒"
                    }
                }
            }),
            Some(json!({ "provider": "deepseek", "model": "deepseek-flash" })),
            None,
            5_000,
        );
        byok_setup_spec.follow_up_action_ids = vec![
            "system.list_models".to_string(),
            "system.byok_test_connection".to_string(),
        ];
        registry.register_s0(
            byok_setup_spec,
            Arc::new(|_handle, params| {
                let provider = params
                    .get("provider")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| matches!(*s, "deepseek" | "openai" | "anthropic" | "gemini"))
                    .unwrap_or("deepseek");
                let live_catalog = crate::ent::gateway::cached_model_catalog();
                let provider_models: Vec<String> = live_catalog
                    .iter()
                    .filter(|entry| entry.provider.eq_ignore_ascii_case(provider))
                    .map(|entry| entry.model.clone())
                    .collect();
                let fallback_model = match provider {
                    "openai" => "gpt-4o-mini",
                    "anthropic" => "claude-3-5-haiku-latest",
                    "gemini" => "gemini-2.0-flash",
                    _ => "deepseek-flash",
                };
                let default_model = provider_models
                    .first()
                    .map(String::as_str)
                    .unwrap_or(fallback_model);
                let model = params
                    .get("model")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(default_model);
                let pasted_warning = params
                    .get("userPastedKeyInChat")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let catalog_mismatch = !provider_models.is_empty()
                    && !provider_models
                        .iter()
                        .any(|m| m.eq_ignore_ascii_case(model));
                Ok(json!({
                    "interactiveCard": {
                        "kind": "byok_setup",
                        "defaultProvider": provider,
                        "defaultModel": model,
                        "userPastedKeyInChat": pasted_warning,
                        "note": if pasted_warning {
                            "出于安全保护，已忽略聊天记录中的密钥（建议你到服务商后台重置该密钥）；请直接在此安全卡片中粘贴提交，系统会自动验证连通性。"
                        } else {
                            "密钥将直接加密上送至服务端并立即测试连通性，不会进入聊天记录或发给任何对话模型。"
                        }
                    },
                    "availableModels": provider_models,
                    "catalogMismatch": catalog_mismatch,
                    "message": if catalog_mismatch {
                        format!("已在对话中呈现安全配置卡片（默认：{provider} / {model}），但该模型 ID 不在当前宿主实时目录中（可用：{provider_models:?}），请核对后重新选择或确认自定义模型 ID。")
                    } else {
                        format!("已在对话中呈现安全配置卡片（默认：{provider} / {model}），等待用户输入密钥并完成连通性验证。")
                    }
                }))
            }),
        )?;

        // 4a-2. 只读实时模型目录查询（供 Agent 在配置 BYOK 或回答模型能力前查询当前宿主实时支持的模型 ID）
        registry.register_s0(
            make_spec(
                "system.list_models",
                ActionDomain::System,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读查询 Binder 当前网关实时支持的模型目录（含 provider、model ID、label 与能力元数据），在配置模型或确认模型版本号前优先调用。",
                &[
                    "list_models",
                    "models",
                    "catalog",
                    "模型列表",
                    "模型目录",
                    "可用模型",
                    "可选模型",
                    "模型版本",
                    "model id",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "provider": {
                            "type": "string",
                            "enum": ["deepseek", "openai", "anthropic", "gemini"],
                            "description": "可选，仅筛选指定服务商的模型列表"
                        }
                    }
                }),
                Some(json!({ "provider": "deepseek" })),
                None,
                8_000,
            ),
            Arc::new(|_handle, _params| {
                Err(IpcError::new(
                    "ACTION_ASYNC_ROUTE_REQUIRED",
                    "system.list_models 须经异步动作路由器执行",
                    false,
                    false,
                ))
            }),
        )?;

        // 4b. 只读 BYOK 真实连通性探活（AE-FOLLOWUP-02：零密钥入参，仅传 provider 与可选 model）
        registry.register_s0(
            make_spec(
                "system.byok_test_connection",
                ActionDomain::System,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "只读测试当前用户已托管的 BYOK 模型密钥是否真实连通（零密钥入参，由服务端发起 1-token 探活并返回脱敏延迟与失败原因）",
                &[
                    "byok",
                    "test",
                    "ping",
                    "probe",
                    "connectivity",
                    "测试连通性",
                    "检测密钥",
                    "模型能不能用",
                    "验证配置",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "provider": {
                            "type": "string",
                            "enum": ["deepseek", "openai", "anthropic", "gemini"],
                            "description": "要测试连通性的已配置服务商"
                        },
                        "model": {
                            "type": "string",
                            "description": "可选指定测试模型 ID"
                        }
                    },
                    "required": ["provider"]
                }),
                Some(json!({ "provider": "deepseek" })),
                None,
                15_000,
            ),
            Arc::new(|_handle, _params| {
                Err(IpcError::new(
                    "ACTION_ASYNC_ROUTE_REQUIRED",
                    "system.byok_test_connection 须经异步动作路由器执行",
                    false,
                    false,
                ))
            }),
        )?;

        // 4c. 受保护系统域（GuideOnly：仅保留无可执行动作的受保护域，避免与已落地的轻量动作竞争）
        registry.register_guide_only(make_spec(
            "system.account_portal",
            ActionDomain::System,
            ActionRuntime::GuideOnly,
            SideEffectTier::S0PureRead,
            "登录/注销账号、管理设备会话与个人账户信息（用户自主操作）",
            &["account", "login", "logout", "账号", "登录", "退出登录", "账户"],
            json!({ "type": "object", "properties": {} }),
            None,
            Some("nav-settings-btn"),
            5_000,
        ))?;

        registry.register_guide_only(make_spec(
            "system.subscription_billing",
            ActionDomain::System,
            ActionRuntime::GuideOnly,
            SideEffectTier::S0PureRead,
            "查看订阅档位、用量额度或前往官网门户升级订阅（桌面端不内置支付）",
            &["subscription", "billing", "plan", "quota", "订阅", "计费", "额度", "升级会员"],
            json!({ "type": "object", "properties": {} }),
            None,
            Some("nav-settings-btn"),
            5_000,
        ))?;

        Ok(())
    }
}

/// 将全部内置跨领域 `ActionProvider` 注册到统一 `ActionRegistry`。
pub fn register_all_builtin_providers(registry: &mut ActionRegistry) -> Result<(), String> {
    let providers: Vec<Box<dyn ActionProvider>> = vec![
        Box::new(FrontendUiViewProvider),
        Box::new(DocumentReadAndDiagnosticsProvider),
        Box::new(NonDestructiveDerivationProvider),
        Box::new(LocalAssetsReadProvider),
        Box::new(WorkspaceHistoryAndGuidanceProvider),
    ];
    for provider in providers {
        registry.register_provider(provider.as_ref())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::action_engine::registry::ActionRegistryHub;

    // covers: BR-SYS-DATA-010, BR-AG-DATA-018
    #[test]
    fn builtin_providers_register_cleanly_and_support_bilingual_discovery() {
        let hub = ActionRegistryHub::new_with_builtin_providers();
        assert!(
            hub.total_registered() >= 35,
            "内置跨领域动作应 ≥ 35 项，实际 {}",
            hub.total_registered()
        );

        let (export_hits, _) = hub.discover("导出docx", None, true, 5);
        assert!(
            export_hits.iter().any(|e| e.action_id == "prv.export"),
            "查询「导出docx」应命中 prv.export: {:?}",
            export_hits
        );

        let (draft_hits, _) = hub.discover("创建草稿", None, true, 5);
        assert!(
            draft_hits.iter().any(|e| e.action_id == "doc.create_draft"),
            "查询「创建草稿」应命中 doc.create_draft: {:?}",
            draft_hits
        );

        let (timeline_hits, _) = hub.discover("时间轴 误删 恢复", None, true, 5);
        assert!(
            timeline_hits
                .iter()
                .any(|e| e.action_id == "ws.list_timeline" || e.action_id == "doc.read_history"),
            "查询时间轴/恢复应命中只读历史动作: {:?}",
            timeline_hits
        );

        let (guide_hits, _) = hub.discover("登录账号", None, true, 5);
        assert!(
            guide_hits
                .iter()
                .any(|e| e.action_id == "system.account_portal" && e.policy_hint == "guide_only"),
            "查询受保护账号域应如实返回 GuideOnly 条目与锚点: {:?}",
            guide_hits
        );

        // 专用轻量动作优先于通用弹窗容器（保留 ui.modal.open 能力的同时消除路由误导）
        for q in ["模型配置", "配置模型", "修改API密钥"] {
            let (model_hits, _) = hub.discover(q, None, true, 5);
            assert_eq!(
                model_hits.first().map(|e| e.action_id.as_str()),
                Some("system.byok_setup_card"),
                "查询「{q}」应将 system.byok_setup_card 排在首位: {:?}",
                model_hits
            );
        }
        let (modal_hits, _) = hub.discover("打开完整设置页弹窗", None, true, 5);
        assert!(
            modal_hits.iter().any(|e| e.action_id == "ui.modal.open"),
            "明确要求打开完整设置页弹窗时仍应保留 ui.modal.open 能力: {:?}",
            modal_hits
        );
    }
}
