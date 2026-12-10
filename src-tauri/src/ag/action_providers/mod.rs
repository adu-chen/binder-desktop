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

/// 三层记忆：按 (workspace_id, turn_id) 反查当前会话；查不到即显式报错，绝不静默回退 workspace。
fn resolve_turn_session_id(
    handle: &crate::action_engine::handles::S0ReadHandle<'_>,
    workspace_id: &str,
) -> Result<String, IpcError> {
    let turn_id = handle.turn_id().to_string();
    let workspace_id = workspace_id.to_string();
    let session: Option<String> = handle.query_db(|conn| {
        use rusqlite::OptionalExtension;
        conn.query_row(
            "SELECT session_id FROM agent_turns WHERE turn_id=?1 AND workspace_id=?2",
            rusqlite::params![turn_id, workspace_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| {
            IpcError::new(
                "AST_DB_ERROR",
                &format!("读取当前会话失败: {error}"),
                true,
                false,
            )
        })
    })?;
    session
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            IpcError::new(
                "AST_SESSION_ID_UNAVAILABLE",
                "无法确定当前会话，已拒绝写入以避免误落项目级记忆",
                false,
                false,
            )
        })
}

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
                "切换左侧工作台面板（文件/Agent会话/大纲/记忆/知识库/效率库/拓展/时间轴）",
                &["panel", "sidebar", "面板", "侧边栏", "会话", "效率库", "拓展", "时间轴", "切换面板"],
                json!({
                    "type": "object",
                    "properties": {
                        "panel": { "type": "string", "enum": ["files", "agent", "outline", "memory", "knowledge", "efficiency", "templates", "extensions", "timeline"] }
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
                // B4（AG-WAVE8-DISPATCH-AUTONOMOUS-TRUTH-01）：doc.compare 为纯只读比对，
                // 优先读取已就绪内存快照，对未打开的工作区文档允许回退只读磁盘快照（仍受工作区边界校验）。
                let compare_ctx = handle.read_ctx().with_readonly_disk_fallback();
                let text = crate::ag::doc_review_tools::exec_compare_docs(
                    &compare_ctx,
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

/// 读取首个命中的非空字符串参数（camelCase / snake_case 别名共用，薄包装）。
fn param_str<'a>(params: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| {
        params
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
    })
}

/// 读取首个命中的无符号整数参数（薄包装）。
fn param_u32(params: &Value, keys: &[&str]) -> Option<u32> {
    keys.iter()
        .find_map(|key| params.get(*key).and_then(Value::as_u64))
        .and_then(|value| u32::try_from(value).ok())
}

/// 读取首个命中的布尔参数（薄包装）。
fn param_bool(params: &Value, keys: &[&str]) -> Option<bool> {
    keys.iter()
        .find_map(|key| params.get(*key).and_then(Value::as_bool))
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

        // 5. doc.create_xlsx (S1_ReversibleLocal — 排他创建空白可编辑标准 .xlsx 并登记)
        registry.register_s1(
            make_spec(
                "doc.create_xlsx",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "在工作区内排他创建空白可编辑标准 .xlsx 工作簿（自动登记为可编辑产物，绝不覆写既有文件）",
                &["create_xlsx", "new_xlsx", "xlsx", "excel", "新建表格", "创建工作簿", "空白表格"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "新建 .xlsx 工作区相对路径（如 pixel_art.xlsx）" },
                        "sheetName": { "type": "string", "description": "可选首个工作表名称，默认 Sheet1" }
                    },
                    "required": ["relPath"]
                }),
                Some(json!({ "relPath": "pixel_art.xlsx", "sheetName": "Canvas" })),
                None,
                10_000,
            ),
            Arc::new(|handle, params| {
                let raw_rel = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let rel_path = if raw_rel.to_ascii_lowercase().ends_with(".xlsx") {
                    raw_rel.to_string()
                } else {
                    format!("{raw_rel}.xlsx")
                };
                let sheet_name = params
                    .get("sheetName")
                    .or_else(|| params.get("sheet_name"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let (abs_target, exists) = handle.resolve_non_overwriting_target(&rel_path)?;
                if exists && !handle.is_overwrite_confirmed() {
                    return Err(IpcError::new(
                        "ACTION_S1_OVERWRITE_FORBIDDEN",
                        &format!("目标工作簿 {rel_path} 已存在，S1 句柄禁止静默覆写"),
                        false,
                        false,
                    ));
                }
                let bytes = crate::doc::native_xlsx::create_blank_xlsx_bytes(sheet_name)?;
                let saved = if exists && handle.is_overwrite_confirmed() {
                    crate::workspace::save::save_atomic_checked(&abs_target, None, &bytes, true, None)?
                } else {
                    crate::workspace::save::create_exclusive_atomic(&abs_target, &bytes)?
                };
                let record = crate::workspace::listing::register_editable_xlsx(
                    handle.read().ws_root(),
                    &rel_path,
                    "new",
                    None,
                    &saved.sha256,
                )?;
                let overview = crate::doc::native_xlsx::inspect_workbook_bytes(&bytes)?;
                Ok(json!({
                    "relPath": record.rel_path,
                    "artifactId": record.artifact_id,
                    "kind": record.kind,
                    "baselineSha256": saved.sha256,
                    "overview": overview,
                }))
            }),
        )?;

        // 6. doc.create_pptx (S1_ReversibleLocal — 排他创建空白标准 .pptx 演示文稿)
        registry.register_s1(
            make_spec(
                "doc.create_pptx",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "在工作区内排他创建空白标准 .pptx 演示文稿（绝不覆写既有文件），创建后可用 propose_edit(slide_ops) 填充幻灯片",
                &["create_pptx", "new_pptx", "pptx", "ppt", "新建演示文稿", "创建PPT", "空白幻灯片"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "新建 .pptx 工作区相对路径（如 deck.pptx）" }
                    },
                    "required": ["relPath"]
                }),
                Some(json!({ "relPath": "deck.pptx" })),
                None,
                10_000,
            ),
            Arc::new(|handle, params| {
                let raw_rel = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let rel_path = if raw_rel.to_ascii_lowercase().ends_with(".pptx") {
                    raw_rel.to_string()
                } else {
                    format!("{raw_rel}.pptx")
                };
                let (abs_target, exists) = handle.resolve_non_overwriting_target(&rel_path)?;
                if exists && !handle.is_overwrite_confirmed() {
                    return Err(IpcError::new(
                        "ACTION_S1_OVERWRITE_FORBIDDEN",
                        &format!("目标演示文稿 {rel_path} 已存在，S1 句柄禁止静默覆写"),
                        false,
                        false,
                    ));
                }
                let bytes = crate::doc::pptx_session::create_blank_pptx_bytes().map_err(|e| {
                    IpcError::new("DOC_PPTX_ERROR", &e.to_string(), false, false)
                })?;
                crate::doc::pptx_validator::validate_pptx_bytes(&bytes)
                    .into_result()
                    .map_err(|e| {
                        IpcError::new(
                            "DOC_PPTX_VALIDATION_FAILED",
                            &format!("新建演示文稿包校验未通过: {e}"),
                            false,
                            false,
                        )
                    })?;
                let saved = if exists && handle.is_overwrite_confirmed() {
                    crate::workspace::save::save_atomic_checked(&abs_target, None, &bytes, true, None)?
                } else {
                    crate::workspace::save::create_exclusive_atomic(&abs_target, &bytes)?
                };
                let rec = crate::workspace::listing::register_editable_pptx(
                    handle.read().ws_root(),
                    &rel_path,
                    "new",
                    None,
                    &saved.sha256,
                )?;
                Ok(json!({
                    "relPath": rel_path,
                    "artifactId": rec.artifact_id,
                    "isEditablePptx": true,
                    "baselineSha256": saved.sha256,
                }))
            }),
        )?;

        // 7. workbook.set_layout (S1_ReversibleLocal — 设置可编辑 XLSX 工作表列宽/行高/冻结窗格/隐藏行列/标签色/筛选)
        registry.register_s1(
            make_spec(
                "workbook.set_layout",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "设置可编辑 .xlsx 工作表的列宽、行高、冻结窗格、隐藏行列、标签颜色或自动筛选（写入内存会话并在用户保存时落盘，拒绝只读原件）",
                &["set_layout", "col_widths", "row_heights", "freeze", "xlsx", "列宽", "行高", "冻结窗格", "工作表布局"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "可编辑 .xlsx 工作区相对路径" },
                        "sheetId": { "type": "string", "description": "稳定工作表 sheetId（来自 read_workbook_session_overview 或 doc.create_xlsx）" },
                        "colWidths": { "type": "object", "description": "0-based 列号字符串到列宽(字符数)的映射，如 {\"0\": 3.0, \"1\": 3.0}" },
                        "rowHeights": { "type": "object", "description": "0-based 行号字符串到行高(pt)的映射，如 {\"0\": 18.0, \"1\": 18.0}" },
                        "freezeRow": { "type": "integer", "minimum": 0, "description": "冻结前 N 行" },
                        "freezeCol": { "type": "integer", "minimum": 0, "description": "冻结前 N 列" },
                        "hiddenRows": { "type": "array", "items": { "type": "integer", "minimum": 0 } },
                        "hiddenCols": { "type": "array", "items": { "type": "integer", "minimum": 0 } },
                        "tabColor": { "type": ["string", "null"], "description": "工作表标签颜色 #RRGGBB 或 null 清除" },
                        "autoFilterRef": { "type": ["string", "null"], "description": "自动筛选 A1 区域，如 A1:D10" }
                    },
                    "required": ["relPath", "sheetId"]
                }),
                Some(json!({
                    "relPath": "pixel_art.xlsx",
                    "sheetId": "1",
                    "colWidths": { "0": 3.0, "1": 3.0 },
                    "rowHeights": { "0": 18.0, "1": 18.0 }
                })),
                None,
                10_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = params
                    .get("relPath")
                    .or_else(|| params.get("path"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let sheet_id = params
                    .get("sheetId")
                    .or_else(|| params.get("sheet_id"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "缺少 sheetId 参数", false, false))?;
                let parse_u32_f64_map = |val: Option<&Value>, field: &str| -> Result<std::collections::HashMap<u32, f64>, IpcError> {
                    let mut out = std::collections::HashMap::new();
                    let Some(v) = val else { return Ok(out); };
                    let obj = v.as_object().ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", &format!("{field} 必须是 JSON 对象"), false, false)
                    })?;
                    for (k, num_val) in obj {
                        let idx = k.trim().parse::<u32>().map_err(|_| {
                            IpcError::new("AG_TOOL_ARG", &format!("{field} 键必须是 0-based 整数: {k}"), false, false)
                        })?;
                        let num = num_val.as_f64().ok_or_else(|| {
                            IpcError::new("AG_TOOL_ARG", &format!("{field}[{k}] 必须是数值"), false, false)
                        })?;
                        out.insert(idx, num);
                    }
                    Ok(out)
                };
                let col_widths = parse_u32_f64_map(
                    params.get("colWidths").or_else(|| params.get("col_widths")),
                    "colWidths",
                )?;
                let row_heights = parse_u32_f64_map(
                    params.get("rowHeights").or_else(|| params.get("row_heights")),
                    "rowHeights",
                )?;
                let freeze_row = params
                    .get("freezeRow")
                    .or_else(|| params.get("freeze_row"))
                    .and_then(Value::as_u64)
                    .map(|v| v as u32);
                let freeze_col = params
                    .get("freezeCol")
                    .or_else(|| params.get("freeze_col"))
                    .and_then(Value::as_u64)
                    .map(|v| v as u32);
                let hidden_rows = params
                    .get("hiddenRows")
                    .or_else(|| params.get("hidden_rows"))
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(|v| v.as_u64().map(|n| n as u32)).collect());
                let hidden_cols = params
                    .get("hiddenCols")
                    .or_else(|| params.get("hidden_cols"))
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(|v| v.as_u64().map(|n| n as u32)).collect());
                let tab_color = params
                    .get("tabColor")
                    .or_else(|| params.get("tab_color"))
                    .map(|v| v.as_str().map(str::to_string));
                let auto_filter_ref = params
                    .get("autoFilterRef")
                    .or_else(|| params.get("auto_filter_ref"))
                    .map(|v| v.as_str().map(str::to_string));

                let ws_root = handle.read().ws_root();
                let ws_id = handle.read().workspace_id();
                let snap_before = crate::ed::xlsx_session::open_or_get_session(
                    ws_root, ws_id, rel_path, false, false,
                )?;
                if snap_before.read_only {
                    return Err(IpcError::new(
                        "ED_XLSX_READONLY_SESSION",
                        "当前工作簿处于原件只读会话，禁止修改行列布局",
                        false,
                        false,
                    ));
                }
                let sheet_meta = snap_before
                    .overview
                    .sheets
                    .iter()
                    .find(|s| s.sheet_id == sheet_id)
                    .ok_or_else(|| {
                        IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false)
                    })?;
                if sheet_meta.protected {
                    return Err(IpcError::new(
                        "DOC_XLSX_SHEET_PROTECTED",
                        &format!("工作表「{}」处于保护状态，拒绝修改行列布局", sheet_meta.name),
                        false,
                        false,
                    ));
                }
                let before = crate::doc::native_xlsx::XlsxSheetLayoutOverride {
                    col_widths: sheet_meta.col_widths.clone(),
                    row_heights: sheet_meta.row_heights.clone(),
                    freeze_row: Some(sheet_meta.freeze_row),
                    freeze_col: Some(sheet_meta.freeze_col),
                    hidden_rows: Some(sheet_meta.hidden_rows.clone()),
                    hidden_cols: Some(sheet_meta.hidden_cols.clone()),
                    tab_color: Some(sheet_meta.tab_color.clone()),
                    auto_filter_ref: Some(sheet_meta.auto_filter_ref.clone()),
                    data_validations: Some(sheet_meta.data_validations.clone()),
                    conditional_formats: Some(sheet_meta.conditional_formats.clone()),
                    charts: Some(sheet_meta.charts.clone()),
                    page_setup: sheet_meta.page_setup.clone(),
                };
                let after = crate::doc::native_xlsx::XlsxSheetLayoutOverride {
                    col_widths,
                    row_heights,
                    freeze_row,
                    freeze_col,
                    hidden_rows,
                    hidden_cols,
                    tab_color,
                    auto_filter_ref,
                    data_validations: None,
                    conditional_formats: None,
                    charts: None,
                    page_setup: None,
                };
                let part_path = sheet_meta.part_path.clone();
                let sheet_name = sheet_meta.name.clone();
                let (_proposal, receipt, _) = crate::de::xlsx_diff::stage_agent_proposal_tx(
                    ws_root,
                    ws_id,
                    rel_path,
                    None,
                    vec![crate::ed::xlsx_session::XlsxJournalOp::LayoutDelta {
                        sheet_id: sheet_id.to_string(),
                        part_path,
                        before,
                        after,
                    }],
                    crate::ed::xlsx_session::ProposalTraceMeta {
                        turn_id: Some(handle.read().turn_id().to_string()),
                        summary: format!("调整工作表「{sheet_name}」行列布局与视图属性"),
                        ..Default::default()
                    },
                )?;
                let snap = crate::ed::xlsx_session::open_or_get_session(
                    ws_root, ws_id, rel_path, false, false,
                )?;
                Ok(json!({
                    "relPath": rel_path,
                    "sheetId": sheet_id,
                    "persisted": false,
                    "draftApplied": true,
                    "fullReloadNeeded": true,
                    "receipt": receipt,
                    "session": snap,
                }))
            }),
        )?;

        // 8. workbook.set_merge (S1_ReversibleLocal — 合并/取消合并工作表矩形选区)
        registry.register_s1(
            make_spec(
                "workbook.set_merge",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "合并或取消合并可编辑 .xlsx 工作表的矩形单元格区域（写入内存会话，随用户保存落盘；拒绝只读原件）",
                &["set_merge", "merge_cells", "unmerge", "xlsx", "合并单元格", "取消合并", "合并选区"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "可编辑 .xlsx 工作区相对路径" },
                        "sheetId": { "type": "string", "description": "稳定工作表 sheetId（来自 read_workbook_session_overview）" },
                        "baseRevision": { "type": "integer", "minimum": 0, "description": "读取概览时的会话 revision；与当前 revision 不一致会被拒绝" },
                        "startRow": { "type": "integer", "minimum": 0, "description": "区域起始行（0-based）" },
                        "endRow": { "type": "integer", "minimum": 0, "description": "区域结束行（0-based，闭区间）" },
                        "startCol": { "type": "integer", "minimum": 0, "description": "区域起始列（0-based）" },
                        "endCol": { "type": "integer", "minimum": 0, "description": "区域结束列（0-based，闭区间）" },
                        "merge": { "type": "boolean", "description": "true 合并（默认），false 取消合并" }
                    },
                    "required": ["relPath", "sheetId", "baseRevision", "startRow", "endRow", "startCol", "endCol"]
                }),
                Some(json!({
                    "relPath": "pixel_art.xlsx",
                    "sheetId": "1",
                    "baseRevision": 1,
                    "startRow": 0,
                    "endRow": 0,
                    "startCol": 0,
                    "endCol": 3,
                    "merge": true
                })),
                None,
                10_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = param_str(params, &["relPath", "rel_path", "path"])
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let sheet_id = param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                    IpcError::new(
                        "AG_TOOL_ARG",
                        "缺少 sheetId 参数（请先调用 read_workbook_session_overview 获取稳定工作表标识）",
                        false,
                        false,
                    )
                })?;
                let base_revision = params
                    .get("baseRevision")
                    .or_else(|| params.get("base_revision"))
                    .and_then(Value::as_u64)
                    .ok_or_else(|| {
                        IpcError::new(
                            "ED_XLSX_BASE_REVISION_REQUIRED",
                            "缺少 baseRevision（请先调用 read_workbook_session_overview 取得当前 revision）",
                            false,
                            false,
                        )
                    })?;
                let start_row = param_u32(params, &["startRow", "start_row"]).unwrap_or(0);
                let end_row = param_u32(params, &["endRow", "end_row"]).unwrap_or(start_row);
                let start_col = param_u32(params, &["startCol", "start_col"]).unwrap_or(0);
                let end_col = param_u32(params, &["endCol", "end_col"]).unwrap_or(start_col);
                let merge = param_bool(params, &["merge"]).unwrap_or(true);

                let ws_root = handle.read().ws_root();
                let ws_id = handle.read().workspace_id();
                let snap_before = crate::ed::xlsx_session::open_or_get_session(
                    ws_root, ws_id, rel_path, false, false,
                )?;
                if snap_before.read_only {
                    return Err(IpcError::new(
                        "ED_XLSX_READONLY_SESSION",
                        "当前工作簿处于原件只读会话，禁止合并或取消合并",
                        false,
                        false,
                    ));
                }
                if snap_before.revision != base_revision {
                    return Err(IpcError::new(
                        "ED_XLSX_REVISION_CONFLICT",
                        "会话版本已推进，请重试合并操作",
                        true,
                        false,
                    ));
                }
                let sheet_meta = snap_before
                    .overview
                    .sheets
                    .iter()
                    .find(|s| s.sheet_id == sheet_id)
                    .ok_or_else(|| {
                        IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false)
                    })?;
                if sheet_meta.protected {
                    return Err(IpcError::new(
                        "DOC_XLSX_SHEET_PROTECTED",
                        &format!("工作表「{}」处于保护状态，拒绝修改合并区域", sheet_meta.name),
                        false,
                        false,
                    ));
                }
                let r0 = start_row.min(end_row);
                let r1 = start_row.max(end_row);
                let c0 = start_col.min(end_col);
                let c1 = start_col.max(end_col);
                let before_merges = sheet_meta.merges.clone();
                let mut after_merges = before_merges.clone();
                after_merges.retain(|m| {
                    m.end_row < r0 || m.start_row > r1 || m.end_col < c0 || m.start_col > c1
                });
                if merge && (r1 > r0 || c1 > c0) {
                    let ref_a1 = format!(
                        "{}:{}",
                        crate::doc::native_xlsx::format_a1(r0, c0),
                        crate::doc::native_xlsx::format_a1(r1, c1)
                    );
                    after_merges.push(crate::doc::native_xlsx::XlsxMergeRange {
                        start_row: r0,
                        start_col: c0,
                        end_row: r1,
                        end_col: c1,
                        ref_a1,
                    });
                }
                let part_path = sheet_meta.part_path.clone();
                let sheet_name = sheet_meta.name.clone();
                let action_label = if merge { "合并" } else { "取消合并" };
                let range_label = format!(
                    "{}:{}",
                    crate::doc::native_xlsx::format_a1(r0, c0),
                    crate::doc::native_xlsx::format_a1(r1, c1)
                );
                let (_proposal, receipt, _) = crate::de::xlsx_diff::stage_agent_proposal_tx(
                    ws_root,
                    ws_id,
                    rel_path,
                    None,
                    vec![crate::ed::xlsx_session::XlsxJournalOp::MergeDelta(
                        crate::ed::xlsx_session::XlsxMergeDelta {
                            sheet_id: sheet_id.to_string(),
                            part_path,
                            before_merges,
                            after_merges,
                        },
                    )],
                    crate::ed::xlsx_session::ProposalTraceMeta {
                        turn_id: Some(handle.read().turn_id().to_string()),
                        summary: format!("{action_label}工作表「{sheet_name}」区域 {range_label}"),
                        ..Default::default()
                    },
                )?;
                let snap = crate::ed::xlsx_session::open_or_get_session(
                    ws_root, ws_id, rel_path, false, false,
                )?;
                Ok(json!({
                    "relPath": rel_path,
                    "sheetId": sheet_id,
                    "merge": merge,
                    "persisted": false,
                    "draftApplied": true,
                    "fullReloadNeeded": true,
                    "receipt": receipt,
                    "session": snap,
                }))
            }),
        )?;

        // 9. workbook.mutate_grid (S1_ReversibleLocal — 插入/删除行列，自动移位公式与合并区)
        registry.register_s1(
            make_spec(
                "workbook.mutate_grid",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "在可编辑 .xlsx 工作表的指定位置插入或删除行/列（delta>0 插入、delta<0 删除），自动移位单元格、公式引用与合并区并立即落盘；拒绝只读原件",
                &[
                    "mutate_grid", "insert_row", "delete_row", "insert_col", "delete_col", "xlsx",
                    "插入行", "删除行", "插入列", "删除列", "新增一行", "删除一列",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "可编辑 .xlsx 工作区相对路径" },
                        "sheetId": { "type": "string", "description": "稳定工作表 sheetId（来自 read_workbook_session_overview）" },
                        "isRow": { "type": "boolean", "description": "true 操作行（默认），false 操作列；也可用 axis=row/col" },
                        "atIndex": { "type": "integer", "minimum": 0, "description": "插入/删除的起始行号或列号（0-based）" },
                        "delta": { "type": "integer", "description": ">0 插入对应数量，<0 删除对应数量，不得为 0" }
                    },
                    "required": ["relPath", "sheetId", "isRow", "atIndex", "delta"]
                }),
                Some(json!({
                    "relPath": "pixel_art.xlsx",
                    "sheetId": "1",
                    "isRow": true,
                    "atIndex": 2,
                    "delta": 1
                })),
                None,
                15_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = param_str(params, &["relPath", "rel_path", "path"])
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let sheet_id = param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                    IpcError::new(
                        "AG_TOOL_ARG",
                        "缺少 sheetId 参数（请先调用 read_workbook_session_overview 获取稳定工作表标识）",
                        false,
                        false,
                    )
                })?;
                let is_row = match param_str(params, &["axis"]) {
                    Some("row") => true,
                    Some("col") => false,
                    Some(other) => {
                        return Err(IpcError::new(
                            "ED_XLSX_INVALID_AXIS",
                            &format!("axis 必须为 row 或 col: {other}"),
                            false,
                            false,
                        ));
                    }
                    None => param_bool(params, &["isRow", "is_row"]).unwrap_or(true),
                };
                let at_index = param_u32(params, &["atIndex", "at_index"])
                    .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "缺少 atIndex 参数", false, false))?;
                let delta = params
                    .get("delta")
                    .and_then(Value::as_i64)
                    .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "缺少 delta 参数", false, false))?;
                let delta = i32::try_from(delta).map_err(|_| {
                    IpcError::new("ED_XLSX_GRID_DELTA_INVALID", "delta 超出可处理范围", false, false)
                })?;
                if delta == 0 {
                    return Err(IpcError::new(
                        "ED_XLSX_GRID_DELTA_INVALID",
                        "delta 不能为 0；插入传正数，删除传负数",
                        false,
                        false,
                    ));
                }

                let ws_root = handle.read().ws_root();
                let ws_id = handle.read().workspace_id();
                let _ = crate::ed::xlsx_session::open_or_get_session(ws_root, ws_id, rel_path, false, false)?;
                let snap = crate::ed::xlsx_session::mutate_grid_structure_in_session(
                    ws_root, ws_id, rel_path, sheet_id, is_row, at_index, delta,
                )?;
                Ok(json!({
                    "relPath": rel_path,
                    "sheetId": sheet_id,
                    "isRow": is_row,
                    "atIndex": at_index,
                    "delta": delta,
                    "persisted": false,
                    "session": snap,
                }))
            }),
        )?;

        // 10. workbook.manage_sheet (S1_ReversibleLocal — 新增/重命名/删除/复制工作表)
        registry.register_s1(
            make_spec(
                "workbook.manage_sheet",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "管理可编辑 .xlsx 的工作表：add 新增空白表、rename 重命名、delete 删除（至少保留一张）、duplicate 复制内容与样式；重命名/删除会同步改写跨表公式引用；拒绝只读原件",
                &[
                    "manage_sheet", "add_sheet", "rename_sheet", "delete_sheet", "duplicate_sheet", "xlsx",
                    "新增工作表", "重命名工作表", "删除工作表", "复制工作表",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "可编辑 .xlsx 工作区相对路径" },
                        "op": { "type": "string", "enum": ["add", "rename", "delete", "duplicate"], "description": "工作表操作" },
                        "sheetId": { "type": "string", "description": "rename / delete / duplicate 必填：稳定工作表 sheetId" },
                        "sheetName": { "type": "string", "description": "add 必填：新工作表名称" },
                        "newName": { "type": "string", "description": "rename / duplicate 必填：新工作表名称" }
                    },
                    "required": ["relPath", "op"]
                }),
                Some(json!({
                    "relPath": "pixel_art.xlsx",
                    "op": "add",
                    "sheetName": "Palette"
                })),
                None,
                15_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = param_str(params, &["relPath", "rel_path", "path"])
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let op = param_str(params, &["op", "operation"])
                    .map(|value| value.to_ascii_lowercase())
                    .ok_or_else(|| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            "缺少 op 参数（add / rename / delete / duplicate）",
                            false,
                            false,
                        )
                    })?;

                let ws_root = handle.read().ws_root();
                let ws_id = handle.read().workspace_id();
                let _ = crate::ed::xlsx_session::open_or_get_session(ws_root, ws_id, rel_path, false, false)?;
                let snap = match op.as_str() {
                    "add" => {
                        let sheet_name = param_str(params, &["sheetName", "sheet_name", "name"]).ok_or_else(|| {
                            IpcError::new(
                                "DOC_XLSX_SHEET_NAME_REQUIRED",
                                "add 操作需要 sheetName",
                                false,
                                false,
                            )
                        })?;
                        crate::ed::xlsx_session::add_sheet_in_session(ws_root, ws_id, rel_path, sheet_name)?
                    }
                    "rename" => {
                        let sheet_id = param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                            IpcError::new("DOC_XLSX_SHEET_ID_REQUIRED", "rename 操作需要 sheetId", false, false)
                        })?;
                        let new_name = param_str(params, &["newName", "new_name", "name"]).ok_or_else(|| {
                            IpcError::new(
                                "DOC_XLSX_SHEET_NAME_REQUIRED",
                                "rename 操作需要 newName",
                                false,
                                false,
                            )
                        })?;
                        crate::ed::xlsx_session::rename_sheet_in_session(
                            ws_root, ws_id, rel_path, sheet_id, new_name,
                        )?
                    }
                    "delete" => {
                        let sheet_id = param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                            IpcError::new("DOC_XLSX_SHEET_ID_REQUIRED", "delete 操作需要 sheetId", false, false)
                        })?;
                        crate::ed::xlsx_session::delete_sheet_in_session(ws_root, ws_id, rel_path, sheet_id)?
                    }
                    "duplicate" => {
                        let sheet_id = param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                            IpcError::new(
                                "DOC_XLSX_SHEET_ID_REQUIRED",
                                "duplicate 操作需要 sheetId",
                                false,
                                false,
                            )
                        })?;
                        let new_name = param_str(params, &["newName", "new_name", "name"]).ok_or_else(|| {
                            IpcError::new(
                                "DOC_XLSX_SHEET_NAME_REQUIRED",
                                "duplicate 操作需要 newName",
                                false,
                                false,
                            )
                        })?;
                        crate::ed::xlsx_session::duplicate_sheet_in_session(
                            ws_root, ws_id, rel_path, sheet_id, new_name,
                        )?
                    }
                    other => {
                        return Err(IpcError::new(
                            "AG_TOOL_ARG",
                            &format!("不支持的工作表操作 op={other}（add / rename / delete / duplicate）"),
                            false,
                            false,
                        ));
                    }
                };
                Ok(json!({
                    "relPath": rel_path,
                    "op": op,
                    "persisted": false,
                    "session": snap,
                }))
            }),
        )?;

        // 11. workbook.data_ops (S1_ReversibleLocal — 排序/替换/去重/重算)
        registry.register_s1(
            make_spec(
                "workbook.data_ops",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "对可编辑 .xlsx 执行数据操作：sort 按列排序选区、replace 全表大小写不敏感替换、dedupe 去除选区重复行（上移后续行）、recalculate 内存级重算公式；排序/替换/去重为单事务可撤销且不落盘，拒绝只读原件",
                &[
                    "data_ops", "sort_range", "replace_all", "remove_duplicates", "recalculate", "xlsx",
                    "排序", "替换", "去重", "重算公式", "全表替换",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "可编辑 .xlsx 工作区相对路径" },
                        "sheetId": { "type": "string", "description": "sort / replace / dedupe 必填：稳定工作表 sheetId" },
                        "op": { "type": "string", "enum": ["sort", "replace", "dedupe", "recalculate"], "description": "数据操作类型" },
                        "range": {
                            "type": "object",
                            "description": "sort / dedupe 的 0-based 闭区间；也可直接用同级 startRow/endRow/startCol/endCol",
                            "properties": {
                                "startRow": { "type": "integer", "minimum": 0 },
                                "endRow": { "type": "integer", "minimum": 0 },
                                "startCol": { "type": "integer", "minimum": 0 },
                                "endCol": { "type": "integer", "minimum": 0 }
                            },
                            "required": ["startRow", "endRow", "startCol", "endCol"]
                        },
                        "startRow": { "type": "integer", "minimum": 0 },
                        "endRow": { "type": "integer", "minimum": 0 },
                        "startCol": { "type": "integer", "minimum": 0 },
                        "endCol": { "type": "integer", "minimum": 0 },
                        "keys": {
                            "type": "array",
                            "description": "sort 必填：排序列与方向（colOffset 为选区内的 0-based 偏移）",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "colOffset": { "type": "integer", "minimum": 0 },
                                    "ascending": { "type": "boolean" }
                                },
                                "required": ["colOffset"]
                            }
                        },
                        "hasHeader": { "type": "boolean", "description": "sort / dedupe 是否跳过首行表头" },
                        "query": { "type": "string", "description": "replace 必填：被替换的文本" },
                        "replacement": { "type": "string", "description": "replace 的替换文本，可为空字符串" }
                    },
                    "required": ["relPath", "op"]
                }),
                Some(json!({
                    "relPath": "pixel_art.xlsx",
                    "sheetId": "1",
                    "op": "sort",
                    "range": { "startRow": 0, "endRow": 20, "startCol": 0, "endCol": 1 },
                    "keys": [{ "colOffset": 0, "ascending": true }],
                    "hasHeader": true
                })),
                None,
                25_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = param_str(params, &["relPath", "rel_path", "path"])
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let op = param_str(params, &["op", "operation"])
                    .map(|value| value.to_ascii_lowercase())
                    .ok_or_else(|| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            "缺少 op 参数（sort / replace / dedupe / recalculate）",
                            false,
                            false,
                        )
                    })?;
                let require_sheet_id = || {
                    param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            &format!("{op} 操作需要 sheetId（请先调用 read_workbook_session_overview）"),
                            false,
                            false,
                        )
                    })
                };
                let parse_range = || -> Result<crate::ed::xlsx_session::XlsxSortRange, IpcError> {
                    if let Some(raw) = params.get("range") {
                        return serde_json::from_value(raw.clone()).map_err(|error| {
                            IpcError::new(
                                "ED_XLSX_SORT_RANGE_INVALID",
                                &format!("range 解析失败: {error}"),
                                false,
                                false,
                            )
                        });
                    }
                    let start_row = param_u32(params, &["startRow", "start_row"]).unwrap_or(0);
                    let end_row = param_u32(params, &["endRow", "end_row"]).unwrap_or(start_row);
                    let start_col = param_u32(params, &["startCol", "start_col"]).unwrap_or(0);
                    let end_col = param_u32(params, &["endCol", "end_col"]).unwrap_or(start_col);
                    Ok(crate::ed::xlsx_session::XlsxSortRange {
                        start_row,
                        end_row,
                        start_col,
                        end_col,
                    })
                };
                let has_header = param_bool(params, &["hasHeader", "has_header"]).unwrap_or(false);

                let ws_root = handle.read().ws_root();
                let ws_id = handle.read().workspace_id();
                let _ = crate::ed::xlsx_session::open_or_get_session(ws_root, ws_id, rel_path, false, false)?;
                let result = match op.as_str() {
                    "sort" => {
                        let sheet_id = require_sheet_id()?;
                        let range = parse_range()?;
                        let keys: Vec<crate::ed::xlsx_session::XlsxSortKey> = params
                            .get("keys")
                            .cloned()
                            .map(serde_json::from_value)
                            .transpose()
                            .map_err(|error| {
                                IpcError::new(
                                    "ED_XLSX_SORT_KEYS_INVALID",
                                    &format!("keys 解析失败: {error}"),
                                    false,
                                    false,
                                )
                            })?
                            .unwrap_or_default();
                        let res = crate::ed::xlsx_session::sort_range_in_session(
                            ws_root, ws_id, rel_path, sheet_id, range, &keys, has_header,
                        )?;
                        json!(res)
                    }
                    "replace" => {
                        let sheet_id = require_sheet_id()?;
                        let query = param_str(params, &["query"]).ok_or_else(|| {
                            IpcError::new(
                                "ED_XLSX_REPLACE_QUERY_REQUIRED",
                                "replace 操作需要非空 query",
                                false,
                                false,
                            )
                        })?;
                        let replacement = params
                            .get("replacement")
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let res = crate::ed::xlsx_session::replace_all_in_session(
                            ws_root, ws_id, rel_path, sheet_id, query, replacement,
                        )?;
                        json!(res)
                    }
                    "dedupe" => {
                        let sheet_id = require_sheet_id()?;
                        let range = parse_range()?;
                        let res = crate::ed::xlsx_session::remove_duplicates_in_session(
                            ws_root,
                            ws_id,
                            rel_path,
                            sheet_id,
                            range.start_row,
                            range.end_row,
                            range.start_col,
                            range.end_col,
                            has_header,
                        )?;
                        json!(res)
                    }
                    "recalculate" => {
                        let res = crate::ed::xlsx_session::recalculate_session(ws_root, ws_id, rel_path)?;
                        json!(res)
                    }
                    other => {
                        return Err(IpcError::new(
                            "AG_TOOL_ARG",
                            &format!("不支持的数据操作 op={other}（sort / replace / dedupe / recalculate）"),
                            false,
                            false,
                        ));
                    }
                };
                Ok(json!({
                    "relPath": rel_path,
                    "op": op,
                    "result": result,
                }))
            }),
        )?;

        // 12. workbook.export_csv (S0_PureRead — 导出整张工作表为 CSV 文本)
        registry.register_s0(
            make_spec(
                "workbook.export_csv",
                ActionDomain::Document,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "把可编辑 .xlsx 指定工作表的权威会话数据（含未保存编辑）导出为 CSV 文本，返回内容与行列规模；只读不写盘，拒绝只读原件",
                &["export_csv", "csv", "xlsx", "导出表格", "导出CSV", "表格转CSV"],
                json!({
                    "type": "object",
                    "properties": {
                        "relPath": { "type": "string", "description": "可编辑 .xlsx 工作区相对路径" },
                        "sheetId": { "type": "string", "description": "稳定工作表 sheetId（来自 read_workbook_session_overview）" }
                    },
                    "required": ["relPath", "sheetId"]
                }),
                Some(json!({
                    "relPath": "pixel_art.xlsx",
                    "sheetId": "1"
                })),
                None,
                20_000,
            ),
            Arc::new(|handle, params| {
                let rel_path = param_str(params, &["relPath", "rel_path", "path"])
                    .ok_or_else(|| IpcError::new("WS_REL_PATH_REQUIRED", "缺少 relPath 参数", false, false))?;
                let sheet_id = param_str(params, &["sheetId", "sheet_id"]).ok_or_else(|| {
                    IpcError::new(
                        "AG_TOOL_ARG",
                        "缺少 sheetId 参数（请先调用 read_workbook_session_overview 获取稳定工作表标识）",
                        false,
                        false,
                    )
                })?;
                let ws_root = handle.ws_root();
                let ws_id = handle.workspace_id();
                let _ = crate::ed::xlsx_session::open_or_get_session(ws_root, ws_id, rel_path, false, false)?;
                let res = crate::ed::xlsx_session::export_sheet_csv(ws_root, ws_id, rel_path, sheet_id)?;
                Ok(json!({
                    "relPath": rel_path,
                    "sheetId": sheet_id,
                    "csv": res.csv,
                    "rows": res.rows,
                    "cols": res.cols,
                    "truncated": res.truncated,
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
                "只读列出当前工作区用户管理的本地项目记忆条目（不自动写入）",
                &["memory", "ast", "项目记忆", "长期记忆", "查看记忆"],
                json!({ "type": "object", "properties": {} }),
                Some(json!({})),
                None,
                10_000,
            ),
            Arc::new(|handle, _params| {
                let entries = handle.query_db(|conn| {
                    let mut out: Vec<Value> = Vec::new();
                    for e in crate::ast::user::list_manageable(conn, false).map_err(|e| {
                        IpcError::new("AST_DB_ERROR", &format!("读取用户级记忆失败: {e}"), true, false)
                    })? {
                        out.push(json!({
                            "entryId": e.entry_id,
                            "memoryKind": e.memory_kind,
                            "content": e.content,
                            "status": e.status,
                            "enabled": e.enabled,
                            "originTurn": e.origin_turn,
                            "sourceTier": e.source_tier,
                            "scope": "user",
                        }));
                    }
                    for e in crate::ast::store::list_manageable(conn, handle.workspace_id()).map_err(|e| {
                        IpcError::new("AST_DB_ERROR", &format!("读取项目记忆失败: {e}"), true, false)
                    })? {
                        out.push(json!({
                            "entryId": e.entry_id,
                            "memoryKind": e.memory_kind,
                            "content": e.content,
                            "status": e.status,
                            "enabled": e.enabled,
                            "originTurn": e.origin_turn,
                            "sourceTier": e.source_tier,
                            "scope": "workspace",
                        }));
                    }
                    if let Some(session_id) = resolve_turn_session_id(handle, handle.workspace_id()).ok() {
                        for e in crate::ast::session::list_active(conn, handle.workspace_id(), &session_id)
                            .map_err(|e| {
                                IpcError::new("AST_DB_ERROR", &format!("读取会话记忆失败: {e}"), true, false)
                            })?
                        {
                            out.push(json!({
                                "entryId": e.entry_id,
                                "memoryKind": e.memory_kind,
                                "content": e.content,
                                "status": "active",
                                "enabled": e.enabled,
                                "originTurn": e.origin_turn,
                                "sourceTier": e.source_tier,
                                "scope": "session",
                            }));
                        }
                    }
                    Ok(out)
                })?;
                Ok(json!({
                    "count": entries.len(),
                    "entries": entries,
                }))
            }),
        )?;

        registry.register_s1(
            make_spec(
                "ast.save_preference",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "保存记忆（默认仅当前会话）。三问判定 scope：① 临时测试代号/本次任务口径/当前稿件限定 → session；② 本项目长期术语、人设规范、跨会话纠偏教训 → workspace；③ 换个无关项目也成立的个人文风禁令且用户明说长期生效 → 仅 explicit 可选 user。scopeReason 必填，说明判定依据；source=auto 仅可写 session/workspace。",
                &[
                    "memory",
                    "preference",
                    "lesson",
                    "记住偏好",
                    "保存写作习惯",
                    "记录风格要求",
                    "自动记忆",
                    "沉淀经验",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "kind": {
                            "type": "string",
                            "enum": ["preference", "style", "fact", "lesson"],
                            "description": "记忆类型：preference=交付/写作偏好，style=文风/用词禁令，fact=项目关键共识（仅项目级），lesson=协作纠偏经验（仅项目级）；用户级仅允许 preference/style"
                        },
                        "content": { "type": "string", "minLength": 1, "maxLength": 400, "description": "精炼的一句话长期规则、共识或协作经验（勿写一次性任务）" },
                        "scope": {
                            "type": "string",
                            "enum": ["session", "workspace", "user"],
                            "default": "session",
                            "description": "session=仅当前会话（临时代号/本次任务口径/当前稿件限定）；workspace=本项目跨会话长期生效；user=本机全局（仅 explicit 且仅 preference/style）"
                        },
                        "scopeReason": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 120,
                            "description": "必填：说明为何选择该 scope（按三问判定树），如「临时测试代号，仅本次会话」"
                        },
                        "source": {
                            "type": "string",
                            "enum": ["explicit", "auto"],
                            "default": "explicit",
                            "description": "explicit=用户明确要求记住（高优先）；auto=Agent 回合内自主沉淀的高价值长期偏好/经验（低优先，仅限 workspace）"
                        }
                    },
                    "required": ["kind", "content", "scopeReason"]
                }),
                Some(json!({
                    "kind": "style",
                    "content": "全文禁用感叹号与空洞套话",
                    "scope": "workspace",
                    "scopeReason": "本项目长期文风禁令",
                    "source": "explicit"
                })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let kind = params.get("kind").and_then(Value::as_str).unwrap_or("").trim();
                let content = params.get("content").and_then(Value::as_str).unwrap_or("").trim();
                let source = params
                    .get("source")
                    .and_then(Value::as_str)
                    .unwrap_or("explicit")
                    .trim();
                let requested_scope = params
                    .get("scope")
                    .and_then(Value::as_str)
                    .unwrap_or("session")
                    .trim();
                let scope_reason = params
                    .get("scopeReason")
                    .or_else(|| params.get("scope_reason"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if scope_reason.is_empty() || scope_reason.chars().count() > 120 {
                    return Err(IpcError::new(
                        "AST_INVALID_SCOPE_REASON",
                        "scopeReason 必填且不超过 120 字符：请说明临时会话/项目长期/全局长期判定依据",
                        false,
                        false,
                    ));
                }
                if content.is_empty() || content.chars().count() > 400 {
                    return Err(IpcError::new(
                        "AST_INVALID_CONTENT",
                        "偏好内容必须为 1..=400 字符的非空字符串",
                        false,
                        false,
                    ));
                }
                let resolved = crate::ast::tier_guard::resolve_memory_tier(
                    &crate::ast::tier_guard::MemoryTierInput {
                        requested_scope,
                        kind,
                        content,
                        source,
                        scope_reason,
                    },
                )?;
                let effective_scope = resolved.effective_scope;
                let workspace_id = handle.read().workspace_id().to_string();
                let session_id = if effective_scope == "session" {
                    Some(resolve_turn_session_id(handle.read(), &workspace_id)?)
                } else {
                    None
                };
                let tier = if source.eq_ignore_ascii_case("auto") {
                    "auto"
                } else {
                    "explicit"
                };
                let origin = format!("{tier}-action:{}", handle.read().turn_id());
                let outcome = match effective_scope {
                    "session" => {
                        let session_id = session_id.clone().unwrap_or_default();
                        handle.mutate_local_assets_db(|conn| {
                            crate::ast::session::capture_session_memory(
                                conn,
                                &workspace_id,
                                &session_id,
                                kind,
                                content,
                                &origin,
                                tier,
                            )
                        })?
                    }
                    "user" => handle.mutate_local_assets_db(|conn| {
                        crate::ast::user::create_memory_detailed(conn, kind, content, &origin)
                    })?,
                    _ => handle.mutate_local_assets_db(|conn| {
                        crate::ast::capture::capture_memory_with_source(
                            conn,
                            &workspace_id,
                            kind,
                            content,
                            &origin,
                            tier,
                        )
                    })?,
                };
                Ok(json!({
                    "ok": true,
                    "entryId": outcome.entry_id,
                    "kind": kind,
                    "requestedScope": requested_scope,
                    "effectiveScope": effective_scope,
                    "scope": effective_scope,
                    "downgraded": resolved.downgraded,
                    "downgradeReason": resolved.downgrade_reason,
                    "sourceTier": outcome.source_tier,
                    "deduped": outcome.deduped,
                    "suppressed": outcome.suppressed,
                    "reversibleBy": "ast.revoke_memory",
                }))
            }),
        )?;

        registry.register_s0(
            make_spec(
                "ast.search_memory",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S0PureRead,
                "按关键词检索当前工作区项目记忆与用户级全局偏好（用于超出常驻直注预算后的按需召回）",
                &["memory", "search", "检索记忆", "查记忆", "回忆"],
                json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "空格分隔的关键词（留空则返回前 limit 条）" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 30, "default": 10 }
                    }
                }),
                Some(json!({ "query": "报价表", "limit": 10 })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let query = params.get("query").and_then(Value::as_str).unwrap_or("");
                let limit = params
                    .get("limit")
                    .and_then(Value::as_u64)
                    .map(|n| n.clamp(1, 30) as usize)
                    .unwrap_or(10);
                let hits = handle.query_db(|conn| {
                    let mut out = Vec::new();
                    for item in crate::ast::user::search_active(conn, query, limit).map_err(|e| {
                        IpcError::new("AST_DB_ERROR", &format!("检索用户级记忆失败: {e}"), true, false)
                    })? {
                        out.push(json!({
                            "entryId": item.entry_id,
                            "scope": item.scope,
                            "memoryKind": item.memory_kind,
                            "sourceTier": item.source_tier,
                            "content": item.content,
                        }));
                    }
                    let remain = limit.saturating_sub(out.len()).max(1);
                    for item in crate::ast::store::search_active(conn, handle.workspace_id(), query, remain)
                        .map_err(|e| {
                            IpcError::new("AST_DB_ERROR", &format!("检索项目记忆失败: {e}"), true, false)
                        })?
                    {
                        if out.len() >= limit {
                            break;
                        }
                        out.push(json!({
                            "entryId": item.entry_id,
                            "scope": item.scope,
                            "memoryKind": item.memory_kind,
                            "sourceTier": item.source_tier,
                            "content": item.content,
                        }));
                    }
                    if let Some(session_id) = resolve_turn_session_id(handle, handle.workspace_id()).ok() {
                        let lowered = query.to_lowercase();
                        for item in crate::ast::session::list_active(conn, handle.workspace_id(), &session_id)
                            .map_err(|e| {
                                IpcError::new("AST_DB_ERROR", &format!("检索会话记忆失败: {e}"), true, false)
                            })?
                        {
                            if out.len() >= limit {
                                break;
                            }
                            if !lowered.is_empty()
                                && !item.content.to_lowercase().contains(&lowered)
                            {
                                continue;
                            }
                            out.push(json!({
                                "entryId": item.entry_id,
                                "scope": "session",
                                "memoryKind": item.memory_kind,
                                "sourceTier": item.source_tier,
                                "content": item.content,
                            }));
                        }
                    }
                    Ok(out)
                })?;
                Ok(json!({
                    "count": hits.len(),
                    "entries": hits,
                }))
            }),
        )?;

        registry.register_s1(
            make_spec(
                "ast.revoke_memory",
                ActionDomain::Asset,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "按 entryId 撤销当前工作区项目记忆或本机用户级偏好（撤销后即刻停止供给且不可复活）",
                &["memory", "revoke", "忘掉偏好", "删除记忆", "撤销记忆"],
                json!({
                    "type": "object",
                    "properties": {
                        "entryId": { "type": "string", "minLength": 1, "description": "从 ast.list_entries 获取的 entryId" }
                    },
                    "required": ["entryId"]
                }),
                Some(json!({ "entryId": "mem_123" })),
                None,
                5_000,
            ),
            Arc::new(|handle, params| {
                let entry_id = params
                    .get("entryId")
                    .or_else(|| params.get("entry_id"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                if entry_id.is_empty() {
                    return Err(IpcError::new(
                        "AST_INVALID_ID",
                        "缺少 entryId",
                        false,
                        false,
                    ));
                }
                let is_user = entry_id.starts_with("umem_");
                let is_session = entry_id.starts_with("smem_");
                let ws_id = handle.read().workspace_id().to_string();
                let session_id = if is_session {
                    Some(resolve_turn_session_id(handle.read(), &ws_id)?)
                } else {
                    None
                };
                let revoked = handle.mutate_local_assets_db(|conn| {
                    if is_session {
                        crate::ast::session::revoke_memory(
                            conn,
                            &ws_id,
                            session_id.as_deref().unwrap_or_default(),
                            entry_id,
                        )
                        .map_err(|e| {
                            IpcError::new("AST_DB_ERROR", &format!("撤销会话记忆失败: {e}"), true, false)
                        })
                    } else if is_user {
                        crate::ast::user::revoke_memory(conn, entry_id).map_err(|e| {
                            IpcError::new("AST_DB_ERROR", &format!("撤销用户级记忆失败: {e}"), true, false)
                        })
                    } else {
                        crate::ast::capture::revoke_memory_scoped(conn, &ws_id, entry_id).map_err(|e| {
                            IpcError::new("AST_DB_ERROR", &format!("撤销项目记忆失败: {e}"), true, false)
                        })
                    }
                })?;
                Ok(json!({
                    "ok": true,
                    "entryId": entry_id,
                    "scope": if is_user { "user" } else { "workspace" },
                    "revoked": revoked,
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
                let entry_id = handle.mutate_local_assets_db(|conn| {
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
                "将文档结构或常用内容保存为当前工作区的新写作模板（可随时在效率库查看与复用）",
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
                let template_id = handle.mutate_local_assets_db(|conn| {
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

/**
 * @GOV
 * codes:    BR-AG-DATA-021-API-AG-AG-MAP-002
 * type:     API
 * chain:    AG-ACTION-ENGINE
 * rules:    BR-AG-DATA-021
 * boundary: in=MapSpecParamsAndWorkspaceHandle | out=WorkspaceRelativePngAssetPathAndLegendSummary | effect=workspace-write | does_not=fetch_network_read_document_body_or_embed_china_boundaries
 */
/// F. 内置离线地图渲染域 Provider（REQ-AG-025）：渲染资产写入工作区，模型仅拿到 relPath。
pub struct VisualMapProvider;

impl ActionProvider for VisualMapProvider {
    fn provider_id(&self) -> &'static str {
        "visual.map"
    }

    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String> {
        registry.register_s1(
            make_spec(
                "visual.render_map",
                ActionDomain::Visual,
                ActionRuntime::BackendRust,
                SideEffectTier::S1ReversibleLocal,
                "离线渲染出版级数据地图（Natural Earth 50m/10m 海岸线，支持按数值分级设色、图例、气泡、路线、比例尺；中国省级边界因合规原因不内置）。返回工作区 relPath 与三格式插入提示：DOCX 用 docx_edit(block.insert(imageBlock))，PPTX 用 propose_edit(slide_ops insertPicture.sourceRelPath)，HTML 用 html_edit(embed_image)",
                &[
                    "地图",
                    "世界地图",
                    "数据地图",
                    "分级设色",
                    "choropleth",
                    "map",
                    "geoMap",
                    "分布图",
                    "区域分布",
                ],
                json!({
                    "type": "object",
                    "properties": {
                        "scope": { "type": "string", "enum": ["world", "asia", "europe", "north_america", "south_america", "africa", "oceania"], "description": "预置视口，默认 world" },
                        "bbox": { "type": "array", "items": { "type": "number" }, "minItems": 4, "maxItems": 4, "description": "自定义视口 [minLon, maxLon, minLat, maxLat]，优先于 scope" },
                        "title": { "type": "string" },
                        "subtitle": { "type": "string" },
                        "width": { "type": "integer", "description": "输出宽度像素（320–2048，默认 960）" },
                        "height": { "type": "integer", "description": "输出高度像素（200–1400，默认 540）" },
                        "resolution": { "type": "string", "enum": ["auto", "110m", "50m", "10m"], "description": "底图精度，默认按视口自动选择" },
                        "values": { "type": "object", "additionalProperties": { "type": "number" }, "description": "区域→数值，用于分级设色；区域用英文国名（如 China / Japan）或 ISO 数字/两位代码" },
                        "colorScale": { "type": "array", "items": { "type": "string" }, "description": "低→高色带（#RRGGBB），默认深蓝顺序色带" },
                        "breaks": { "type": "array", "items": { "type": "number" }, "description": "自定义分级断点（严格递增）；缺省按分位数自动分级" },
                        "noDataColor": { "type": "string" },
                        "highlight": { "description": "高亮国家/区域：字符串数组，或 {区域: 颜色} 对象", "oneOf": [{ "type": "array", "items": { "type": "string" } }, { "type": "object" }] },
                        "highlightColor": { "type": "string" },
                        "markers": { "type": "array", "items": { "type": "object", "properties": { "name": { "type": "string" }, "lon": { "type": "number" }, "lat": { "type": "number" }, "value": { "type": "number" }, "color": { "type": "string" }, "size": { "type": "number" } }, "required": ["name", "lon", "lat"] } },
                        "routes": { "type": "array", "items": { "type": "object", "properties": { "from": { "type": "array", "items": { "type": "number" } }, "to": { "type": "array", "items": { "type": "number" } }, "label": { "type": "string" }, "color": { "type": "string" }, "width": { "type": "number" } }, "required": ["from", "to"] } },
                        "labels": { "type": "boolean" },
                        "graticule": { "type": "boolean" },
                        "legend": { "type": "boolean" },
                        "scaleBar": { "type": "boolean" },
                        "interactive": { "type": "boolean", "description": "为 true 时额外产出可内联到 HTML 的自包含交互片段（tooltip/缩放/图例筛选），返回 htmlRelPath" },
                        "northArrow": { "type": "boolean" },
                        "themeColor": { "type": "string" },
                        "landColor": { "type": "string" },
                        "oceanColor": { "type": "string" },
                        "borderColor": { "type": "string" }
                    }
                }),
                Some(json!({
                    "scope": "world",
                    "title": "全球示例分布",
                    "values": { "China": 12.5, "United States of America": 8.2, "Brazil": 3.1 },
                    "markers": [{ "name": "上海", "lon": 121.47, "lat": 31.23 }]
                })),
                None,
                120_000,
            ),
            Arc::new(|handle, params| {
                let rendered = crate::map::render(params)?;
                let (png_rel, svg_rel, html_rel) =
                    crate::map::persist_assets(handle.read().ws_root(), &rendered)?;
                let mut result = json!({
                    "relPath": png_rel,
                    "svgRelPath": svg_rel,
                    "width": rendered.width,
                    "height": rendered.height,
                    "legend": rendered.legend,
                    "warnings": rendered.warnings,
                    "insertHints": {
                        "docx": "docx_edit(block.insert(imageBlock, src=relPath))",
                        "pptx": "propose_edit(path=*.pptx, operation=\"slide_ops\", ops=[{kind:\"insertPicture\", slidePart:\"ppt/slides/slideN.xml\", sourceRelPath:relPath, x, y, cx, cy}])（EMU 坐标，先用演示文稿读取工具确认 slidePart）",
                        "html": "html_edit(operations=[{op:\"embed_image\", sid, position:\"after\", sourceRelPath:relPath, alt}])",
                    },
                });
                if let Some(html_rel) = html_rel.as_deref() {
                    result["htmlRelPath"] = json!(html_rel);
                    result["insertHints"]["htmlInteractive"] = json!(format!(
                        "html_edit(operations=[{{op:\"embed_html_asset\", sid, position:\"after\", sourceRelPath:\"{html_rel}\"}}])（自包含交互片段：tooltip/缩放/图例筛选）"
                    ));
                }
                Ok(result)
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
        Box::new(VisualMapProvider),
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

        let (map_hits, _) = hub.discover("数据地图 分级设色", None, true, 5);
        assert!(
            map_hits.iter().any(|entry| entry.action_id == "visual.render_map"),
            "查询「数据地图」应命中 visual.render_map: {:?}",
            map_hits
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

    #[test]
    fn create_xlsx_create_pptx_and_set_layout_work_end_to_end() {
        let dir = std::env::temp_dir().join(format!("binder_ae_batch1_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        let db = std::sync::Arc::new(std::sync::Mutex::new(conn));
        let read_ctx = crate::ag::blocks::AgentReadContext::new(&dir, vec![]).unwrap();
        let hub = ActionRegistryHub::new_with_builtin_providers();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());

        // 1. 发现测试
        let (xlsx_hits, _) = hub.discover("新建表格 创建工作簿", None, true, 5);
        assert!(xlsx_hits.iter().any(|e| e.action_id == "doc.create_xlsx"));
        let (pptx_hits, _) = hub.discover("新建演示文稿 创建PPT", None, true, 5);
        assert!(pptx_hits.iter().any(|e| e.action_id == "doc.create_pptx"));
        let (layout_hits, _) = hub.discover("设置列宽 行高 冻结窗格", None, true, 5);
        assert!(layout_hits.iter().any(|e| e.action_id == "workbook.set_layout"));

        let invoke_s1 = |action_id: &str,
                         handle: &crate::action_engine::handles::S1ReversibleHandle<'_>,
                         args: &serde_json::Value| {
            let (action, _) = hub.get_action(action_id).unwrap();
            match action.handler {
                crate::action_engine::handles::ActionHandler::S1Reversible(f) => {
                    f(handle, args).unwrap()
                }
                _ => panic!("expected S1Reversible for {action_id}"),
            }
        };

        // 2. 创建空白可编辑 .xlsx
        let s0_xlsx = crate::action_engine::handles::S0ReadHandle::new(
            &read_ctx, &ws_id, &dir, &db, "t1", "c1", None,
        );
        let s1_xlsx = crate::action_engine::handles::S1ReversibleHandle::new(s0_xlsx);
        let created_xlsx = invoke_s1(
            "doc.create_xlsx",
            &s1_xlsx,
            &serde_json::json!({ "relPath": "pixel_art.xlsx", "sheetName": "Canvas" }),
        );
        assert_eq!(created_xlsx["relPath"], "pixel_art.xlsx");
        assert!(dir.join("pixel_art.xlsx").exists());

        // 3. 设置列宽/行高并保存验证
        let s0_layout = crate::action_engine::handles::S0ReadHandle::new(
            &read_ctx, &ws_id, &dir, &db, "t1", "c2", None,
        );
        let s1_layout = crate::action_engine::handles::S1ReversibleHandle::new(s0_layout);
        let layout_res = invoke_s1(
            "workbook.set_layout",
            &s1_layout,
            &serde_json::json!({
                "relPath": "pixel_art.xlsx",
                "sheetId": "1",
                "colWidths": { "0": 3.0, "1": 3.0 },
                "rowHeights": { "0": 18.0, "1": 18.0 },
                "freezeRow": 1
            }),
        );
        assert_eq!(layout_res["session"]["overview"]["sheets"][0]["freezeRow"], 1);
        assert_eq!(layout_res["session"]["overview"]["sheets"][0]["colWidths"]["0"], 3.0);
        crate::ed::xlsx_session::save_session(&dir, &ws_id, "pixel_art.xlsx", false).unwrap();
        let _ = crate::ed::xlsx_session::close_session(&ws_id, "pixel_art.xlsx");

        // 4. 创建空白 .pptx
        let s0_pptx = crate::action_engine::handles::S0ReadHandle::new(
            &read_ctx, &ws_id, &dir, &db, "t1", "c3", None,
        );
        let s1_pptx = crate::action_engine::handles::S1ReversibleHandle::new(s0_pptx);
        let created_pptx = invoke_s1(
            "doc.create_pptx",
            &s1_pptx,
            &serde_json::json!({ "relPath": "deck.pptx" }),
        );
        assert_eq!(created_pptx["relPath"], "deck.pptx");
        assert_eq!(created_pptx["isEditablePptx"], true);
        assert!(created_pptx["artifactId"].as_str().unwrap().starts_with("pptx-"));
        assert!(crate::workspace::listing::is_editable_pptx(&dir, "deck.pptx"));
        assert!(!crate::workspace::listing::is_editable_pptx(&dir, "unregistered.pptx"));
        assert!(dir.join("deck.pptx").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 构造指向同一工作区会话的 S1 句柄（测试用薄包装）。
    fn workbook_session_handle<'a>(
        read_ctx: &'a crate::ag::blocks::AgentReadContext,
        workspace_id: &'a str,
        ws_root: &'a std::path::Path,
        db: &'a std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>,
        call_id: &'a str,
    ) -> crate::action_engine::handles::S1ReversibleHandle<'a> {
        crate::action_engine::handles::S1ReversibleHandle::new(
            crate::action_engine::handles::S0ReadHandle::new(
                read_ctx, workspace_id, ws_root, db, "t1", call_id, None,
            ),
        )
    }

    #[test]
    fn workbook_batch2_merge_grid_sheets_data_ops_and_csv_are_invocable() {
        let dir = std::env::temp_dir().join(format!("binder_ae_batch2_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        let db = std::sync::Arc::new(std::sync::Mutex::new(conn));
        let read_ctx = crate::ag::blocks::AgentReadContext::new(&dir, vec![]).unwrap();
        let hub = ActionRegistryHub::new_with_builtin_providers();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());

        let invoke_s1 = |action_id: &str,
                         handle: &crate::action_engine::handles::S1ReversibleHandle<'_>,
                         args: &serde_json::Value| {
            let (action, _) = hub.get_action(action_id).unwrap();
            match action.handler {
                crate::action_engine::handles::ActionHandler::S1Reversible(f) => {
                    f(handle, args).unwrap()
                }
                _ => panic!("expected S1Reversible for {action_id}"),
            }
        };
        let invoke_s1_err = |action_id: &str,
                             handle: &crate::action_engine::handles::S1ReversibleHandle<'_>,
                             args: &serde_json::Value| {
            let (action, _) = hub.get_action(action_id).unwrap();
            match action.handler {
                crate::action_engine::handles::ActionHandler::S1Reversible(f) => {
                    f(handle, args).unwrap_err()
                }
                _ => panic!("expected S1Reversible for {action_id}"),
            }
        };
        let invoke_s0 = |action_id: &str,
                         handle: &crate::action_engine::handles::S0ReadHandle<'_>,
                         args: &serde_json::Value| {
            let (action, _) = hub.get_action(action_id).unwrap();
            match action.handler {
                crate::action_engine::handles::ActionHandler::S0Read(f) => f(handle, args).unwrap(),
                _ => panic!("expected S0Read for {action_id}"),
            }
        };
        let invoke_s0_err = |action_id: &str,
                             handle: &crate::action_engine::handles::S0ReadHandle<'_>,
                             args: &serde_json::Value| {
            let (action, _) = hub.get_action(action_id).unwrap();
            match action.handler {
                crate::action_engine::handles::ActionHandler::S0Read(f) => {
                    f(handle, args).unwrap_err()
                }
                _ => panic!("expected S0Read for {action_id}"),
            }
        };

        // 1. 五个新动作均可被 discover_actions 命中
        for (query, action_id) in [
            ("合并单元格", "workbook.set_merge"),
            ("插入行 删除列", "workbook.mutate_grid"),
            ("新增工作表 重命名工作表", "workbook.manage_sheet"),
            ("排序 去重 替换", "workbook.data_ops"),
            ("导出CSV 表格", "workbook.export_csv"),
        ] {
            let (hits, _) = hub.discover(query, None, true, 5);
            assert!(
                hits.iter().any(|entry| entry.action_id == action_id),
                "查询「{query}」应命中 {action_id}: {:?}",
                hits.iter()
                    .map(|entry| entry.action_id.as_str())
                    .collect::<Vec<_>>()
            );
        }

        // 2. 创建可编辑工作簿并写入两列示例数据
        let created = invoke_s1(
            "doc.create_xlsx",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c1"),
            &serde_json::json!({ "relPath": "batch2.xlsx", "sheetName": "Data" }),
        );
        assert_eq!(created["relPath"], "batch2.xlsx");

        let opened = crate::ed::xlsx_session::open_or_get_session(
            &dir, &ws_id, "batch2.xlsx", false, false,
        )
        .unwrap();
        let sheet_id = opened.overview.sheets[0].sheet_id.clone();
        let cell_patch = |row: u32, col: u32, text: &str| crate::doc::native_xlsx::XlsxCellPatch {
            sheet_id: sheet_id.clone(),
            row,
            col,
            action: crate::doc::native_xlsx::XlsxCellPatchOp::SetValue {
                value: crate::doc::native_xlsx::XlsxCellValue::Text(text.to_string()),
            },
        };
        let seeded = crate::ed::xlsx_session::commit_transaction(
            &dir,
            &ws_id,
            "batch2.xlsx",
            "seed-batch2",
            opened.revision,
            "test",
            vec![
                cell_patch(0, 0, "beta"),
                cell_patch(0, 1, "10"),
                cell_patch(1, 0, "alpha"),
                cell_patch(1, 1, "20"),
            ],
        )
        .unwrap();
        assert_eq!(seeded.session.revision, opened.revision + 1);

        // 3. workbook.data_ops：排序 → 替换 → 去重 → 重算
        let sorted = invoke_s1(
            "workbook.data_ops",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c2"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "op": "sort",
                "range": { "startRow": 0, "endRow": 1, "startCol": 0, "endCol": 1 },
                "keys": [{ "colOffset": 0, "ascending": true }],
                "hasHeader": false
            }),
        );
        assert_eq!(sorted["op"], "sort");
        assert_eq!(sorted["result"]["idempotentHit"], false);
        assert!(
            !sorted["result"]["affectedCells"]
                .as_array()
                .unwrap()
                .is_empty(),
            "排序应回传受影响单元格: {sorted}"
        );

        let replaced = invoke_s1(
            "workbook.data_ops",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c3"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "op": "replace",
                "query": "alpha",
                "replacement": "gamma"
            }),
        );
        assert!(
            !replaced["result"]["affectedCells"]
                .as_array()
                .unwrap()
                .is_empty(),
            "替换应回传受影响单元格: {replaced}"
        );

        let deduped = invoke_s1(
            "workbook.data_ops",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c4"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "op": "dedupe",
                "range": { "startRow": 0, "endRow": 1, "startCol": 0, "endCol": 1 },
                "hasHeader": false
            }),
        );
        assert_eq!(deduped["op"], "dedupe");
        assert_eq!(deduped["result"]["removed"], 0);
        assert_eq!(deduped["result"]["kept"], 2);

        let recalculated = invoke_s1(
            "workbook.data_ops",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c5"),
            &serde_json::json!({ "relPath": "batch2.xlsx", "op": "recalculate" }),
        );
        assert_eq!(recalculated["op"], "recalculate");
        assert!(recalculated["result"]["scannedSheets"].as_u64().unwrap() >= 1);

        // 4. workbook.export_csv（S0）：读取会话权威数据
        let exported = invoke_s0(
            "workbook.export_csv",
            &crate::action_engine::handles::S0ReadHandle::new(
                &read_ctx, &ws_id, &dir, &db, "t1", "c6", None,
            ),
            &serde_json::json!({ "relPath": "batch2.xlsx", "sheetId": sheet_id.as_str() }),
        );
        assert!(exported["rows"].as_u64().unwrap() >= 2, "CSV 行数不足: {exported}");
        let csv = exported["csv"].as_str().unwrap();
        assert!(csv.contains("gamma"), "替换后的值应出现在 CSV: {csv}");
        assert!(csv.contains("beta"), "未替换的值应保留在 CSV: {csv}");

        // 5. workbook.manage_sheet：新增 → 重命名 → 复制 → 删除
        let added = invoke_s1(
            "workbook.manage_sheet",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c9"),
            &serde_json::json!({ "relPath": "batch2.xlsx", "op": "add", "sheetName": "Palette" }),
        );
        let sheets = added["session"]["overview"]["sheets"].as_array().unwrap();
        assert_eq!(sheets.len(), 2, "新增后应有两张工作表: {added}");
        let palette_id = sheets
            .iter()
            .find(|sheet| sheet["name"] == "Palette")
            .unwrap()["sheetId"]
            .as_str()
            .unwrap()
            .to_string();

        let renamed = invoke_s1(
            "workbook.manage_sheet",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c10"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "op": "rename",
                "sheetId": palette_id.as_str(),
                "newName": "Palette2"
            }),
        );
        assert!(renamed["session"]["overview"]["sheets"]
            .as_array()
            .unwrap()
            .iter()
            .any(|sheet| sheet["name"] == "Palette2"));

        let duplicated = invoke_s1(
            "workbook.manage_sheet",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c11"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "op": "duplicate",
                "sheetId": palette_id.as_str(),
                "newName": "PaletteCopy"
            }),
        );
        let sheets = duplicated["session"]["overview"]["sheets"].as_array().unwrap();
        assert_eq!(sheets.len(), 3, "复制后应有三张工作表: {duplicated}");
        let copy_id = sheets
            .iter()
            .find(|sheet| sheet["name"] == "PaletteCopy")
            .unwrap()["sheetId"]
            .as_str()
            .unwrap()
            .to_string();

        let deleted = invoke_s1(
            "workbook.manage_sheet",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c12"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "op": "delete",
                "sheetId": copy_id.as_str()
            }),
        );
        assert_eq!(
            deleted["session"]["overview"]["sheets"]
                .as_array()
                .unwrap()
                .len(),
            2
        );

        // 6. workbook.mutate_grid：插入行落盘 + delta=0 拒绝
        let rows_before = crate::ed::xlsx_session::open_or_get_session(
            &dir, &ws_id, "batch2.xlsx", false, false,
        )
        .unwrap()
        .overview
        .sheets
        .iter()
        .find(|sheet| sheet.sheet_id == sheet_id)
        .unwrap()
        .row_count;
        let inserted = invoke_s1(
            "workbook.mutate_grid",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c13"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "isRow": true,
                "atIndex": 0,
                "delta": 1
            }),
        );
        assert_eq!(inserted["isRow"], true);
        assert_eq!(
            inserted["session"]["overview"]["sheets"][0]["rowCount"]
                .as_u64()
                .unwrap(),
            rows_before as u64 + 1,
            "插入一行后行数应 +1: {inserted}"
        );
        assert_eq!(inserted["persisted"], false, "行列结构改写由 StructureCheckpoint 暂存内存，显式保存前不落盘");
        assert_eq!(
            inserted["session"]["dirty"], true,
            "行列结构改写后会话应处于未保存脏态"
        );
        assert_eq!(
            inserted["session"]["canUndo"], true,
            "行列结构改写应纳入统一撤销栈"
        );
        let zero_delta = invoke_s1_err(
            "workbook.mutate_grid",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c14"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "isRow": true,
                "atIndex": 0,
                "delta": 0
            }),
        );
        assert_eq!(zero_delta.code, "ED_XLSX_GRID_DELTA_INVALID");

        // 7. workbook.set_merge：合并成功 + 过期 baseRevision 拒绝
        // 合并区非锚格若残留未保存增量，后续结构性保存会被 ED 会话层拒绝
        // （`commit_merge_cells` 不清 overlay），因此把合并放在最后验证。
        let revision_before_merge = crate::ed::xlsx_session::open_or_get_session(
            &dir, &ws_id, "batch2.xlsx", false, false,
        )
        .unwrap()
        .revision;
        let merged = invoke_s1(
            "workbook.set_merge",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c16"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "baseRevision": revision_before_merge,
                "startRow": 0,
                "endRow": 0,
                "startCol": 0,
                "endCol": 1,
                "merge": true
            }),
        );
        assert_eq!(merged["draftApplied"], true, "合并操作应走真草稿审阅层: {merged}");
        let merge_plan_id = merged["receipt"]["diffId"].as_str().unwrap().to_string();
        assert_eq!(
            merged["session"]["overview"]["sheets"][0]["merges"]
                .as_array()
                .unwrap()
                .len(),
            1,
            "应写入一条合并区: {merged}"
        );
        let stale_revision = invoke_s1_err(
            "workbook.set_merge",
            &workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c17"),
            &serde_json::json!({
                "relPath": "batch2.xlsx",
                "sheetId": sheet_id.as_str(),
                "baseRevision": revision_before_merge,
                "startRow": 0,
                "endRow": 0,
                "startCol": 0,
                "endCol": 1,
                "merge": false
            }),
        );
        assert_eq!(stale_revision.code, "ED_XLSX_REVISION_CONFLICT");
        // WP-1.4b：拒绝合并草稿提案后，合并区必须精准回滚至空
        let rej_merge = crate::de::xlsx_diff::reject_xlsx_proposal(&ws_id, &merge_plan_id).unwrap();
        assert!(rej_merge.full_reload_needed);
        assert_eq!(
            rej_merge
                .session
                .as_ref()
                .unwrap()
                .overview
                .sheets[0]
                .merges
                .len(),
            0,
            "拒绝合并提案后合并区应精准回滚"
        );

        // 8. 只读原件（未登记为可编辑产物）一律拒绝
        std::fs::write(
            dir.join("original.xlsx"),
            crate::doc::native_xlsx::create_blank_xlsx_bytes(None).unwrap(),
        )
        .unwrap();
        let readonly = invoke_s0_err(
            "workbook.export_csv",
            &crate::action_engine::handles::S0ReadHandle::new(
                &read_ctx, &ws_id, &dir, &db, "t1", "c15", None,
            ),
            &serde_json::json!({ "relPath": "original.xlsx", "sheetId": "1" }),
        );
        assert_eq!(readonly.code, "WS_XLSX_READONLY_ORIGINAL");

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "batch2.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-003, BR-AG-DATA-008
    #[test]
    fn doc_compare_allows_readonly_disk_snapshot_for_unopened_workspace_docs() {
        let dir = std::env::temp_dir().join(format!(
            "binder_doc_compare_unopened_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v1.md"), "# 报告\n\n第一版正文\n").unwrap();
        std::fs::write(dir.join("v2.md"), "# 报告\n\n第二版正文\n").unwrap();

        let facts = crate::types::AgentContextFactsV2 {
            version: "2.0".to_string(),
            workspace_id: "ws-compare".to_string(),
            session_id: "s-compare".to_string(),
            turn_id: "t-compare".to_string(),
            context_revision: 1,
            active_target: None,
            open_resources: vec![crate::types::AgentContextResourceV2 {
                rel_path: "v1.md".to_string(),
                availability: crate::types::AgentResourceAvailabilityV2::NotRequested,
                reason_code: None,
                snapshot: None,
            }],
            selections: vec![],
            proposal_facts: vec![],
            current_document: None,
            pending_previews: vec![],
            adjudication_feedback: vec![],
        };
        // 严格上下文门禁下：v1.md 处于未请求状态（会触发 AG_CONTEXT_NOT_REQUESTED），v2.md 未打开（会触发 UNVERIFIED）
        let strict_ctx = crate::ag::blocks::AgentReadContext::with_resources(
            &dir,
            vec![],
            &facts,
            &[],
            false,
        )
        .unwrap();
        assert!(strict_ctx.snapshot("v1.md").is_err());
        assert!(strict_ctx.snapshot("v2.md").is_err());

        let hub = ActionRegistryHub::new_with_builtin_providers();
        let db = std::sync::Arc::new(std::sync::Mutex::new(
            rusqlite::Connection::open_in_memory().unwrap(),
        ));
        let handle = crate::action_engine::handles::S0ReadHandle::new(
            &strict_ctx,
            "ws-compare",
            &dir,
            &db,
            "t-compare",
            "c-compare",
            None,
        );
        let (registered, _) = hub.get_action("doc.compare").expect("doc.compare registered");
        let crate::action_engine::handles::ActionHandler::S0Read(handler) = &registered.handler else {
            panic!("doc.compare must be S0Read");
        };
        let out = handler(
            &handle,
            &serde_json::json!({ "pathA": "v1.md", "pathB": "v2.md" }),
        )
        .expect("doc.compare 应允许对未打开工作区文档读取只读磁盘快照");
        assert!(out["hunks"].as_array().is_some_and(|h| !h.is_empty()));

        // 工作区越界路径仍必须被严厉拒绝
        let escape_err = handler(
            &handle,
            &serde_json::json!({ "pathA": "../outside.md", "pathB": "v2.md" }),
        )
        .unwrap_err();
        assert!(
            escape_err.code.contains("PATH") || escape_err.code.contains("OUT_OF_BOUNDS"),
            "越界路径必须被工作区边界拒绝: {escape_err:?}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AST-DATA-001, BR-AG-STATE-007
    #[test]
    fn save_preference_session_scope_rejects_unavailable_session_without_workspace_fallback() {
        let dir = std::env::temp_dir().join(format!(
            "binder_ast_session_unavailable_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn).unwrap();
        let db = std::sync::Arc::new(std::sync::Mutex::new(conn));
        let read_ctx = crate::ag::blocks::AgentReadContext::new(&dir, vec![]).unwrap();
        let hub = ActionRegistryHub::new_with_builtin_providers();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());

        let (registered, _) = hub
            .get_action("ast.save_preference")
            .expect("ast.save_preference registered");
        let crate::action_engine::handles::ActionHandler::S1Reversible(handler) =
            &registered.handler
        else {
            panic!("ast.save_preference must be S1Reversible");
        };

        // agent_turns 表中刻意不写入 (turn_id="t1", workspace_id=ws_id) 行，触发会话反查失败
        let handle = workbook_session_handle(&read_ctx, &ws_id, &dir, &db, "c-mem-1");
        let err = handler(
            &handle,
            &serde_json::json!({
                "kind": "fact",
                "content": "仅当前测试会话有效的临时约定",
                "scope": "session",
                "scopeReason": "临时测试代号，仅本次会话",
                "source": "explicit"
            }),
        )
        .expect_err("查不到会话时必须返回 AST_SESSION_ID_UNAVAILABLE，绝不静默回退 workspace");
        assert_eq!(err.code, "AST_SESSION_ID_UNAVAILABLE");

        let conn_guard = db.lock().unwrap();
        let workspace_mem_count: i64 = conn_guard
            .query_row("SELECT COUNT(*) FROM memory_entries", [], |r| r.get(0))
            .unwrap();
        let session_mem_count: i64 = conn_guard
            .query_row("SELECT COUNT(*) FROM session_memory_entries", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(workspace_mem_count, 0, "不得静默回退写入 memory_entries");
        assert_eq!(session_mem_count, 0, "失败后不得残留 session_memory_entries");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
