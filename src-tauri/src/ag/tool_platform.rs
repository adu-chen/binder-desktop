//! Agent 工具平台抽象（Phase 1 Wave 1B）：自描述工具 Trait、UI 视图投影分类与单调守卫中间件管线。
//!
//! 为后续新增工具（网络研究、XLSX/PPTX、多模态视觉、知识资产等）提供单文件自注册接入点，
//! 与 `tool_registry` 保持同一套 `ToolPermission` / `CapabilityGrantV2` 授权真值。

use crate::ag::tool_registry::{CapabilityGrantV2, ToolPermission};
use crate::ipc::IpcError;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

/// 统一的工具前端展示视图分类（对齐 dsh `ToolResultView` 投影协议，避免前端按工具名硬编码分支）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolPresentationKind {
    Read,
    Search,
    EditDiff,
    WorkspacePlan,
    Web,
    Table,
    Slide,
    Asset,
    Decision,
    Generic,
}

impl ToolPresentationKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Search => "search",
            Self::EditDiff => "edit_diff",
            Self::WorkspacePlan => "workspace_plan",
            Self::Web => "web",
            Self::Table => "table",
            Self::Slide => "slide",
            Self::Asset => "asset",
            Self::Decision => "decision",
            Self::Generic => "generic",
        }
    }
}

/// 单个工具的自描述静态元信息。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ToolDescriptor {
    pub name: &'static str,
    pub permission: ToolPermission,
    pub capability_id: &'static str,
    pub requires_fresh_host_context: bool,
    pub timeout_ms: u64,
    pub ui_view_kind: ToolPresentationKind,
    /// 是否支持按需延迟披露（默认 false；工具规模扩大后用于保护 KV-Cache 与 Prompt 预算）。
    pub defer_loading: bool,
}

impl ToolDescriptor {
    /// Fail-Closed 并发安全判定：仅 ReadOnly 工具默认允许并发预取。
    pub const fn is_concurrency_safe(&self) -> bool {
        matches!(self.permission, ToolPermission::ReadOnly)
    }
}

/// 工具执行上下文（传给 `AgentTool` 与中间件钩子）。
#[derive(Debug, Clone)]
pub struct ToolHookContext {
    pub turn_id: String,
    pub tool_call_id: String,
    pub tool_name: String,
    pub permission: ToolPermission,
    pub capability_id: &'static str,
    pub timeout_ms: u64,
    /// 可选只读工作区快照上下文（供通过 `ToolPlatformRegistry` 执行的只读工具读取）。
    pub read_ctx: Option<crate::ag::blocks::AgentReadContext>,
    /// 本回合冻结的代理权限级别（TERM-AG-032）。
    pub permission_level: crate::ag::tool_registry::AgentPermissionLevel,
}

/// 前置钩子裁决。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolPreDecision {
    Allow,
    Deny { code: String, reason: String },
}

/// 可插拔工具自描述 Trait：新工具实现本 Trait 即可自包含 Schema、提示词段、超时、UI 视图与执行逻辑。
pub trait AgentTool: Send + Sync {
    fn descriptor(&self) -> ToolDescriptor;
    fn description(&self) -> &'static str;
    fn parameters_schema(&self) -> serde_json::Value;

    /// 可选的模块化工具提示词段；工具未激活时不注入主 System Prompt。
    fn prompt_section(&self) -> Option<&'static str> {
        None
    }

    fn is_concurrency_safe(&self, _args: &serde_json::Value) -> bool {
        self.descriptor().is_concurrency_safe()
    }

    fn execute(&self, ctx: &ToolHookContext, args: &serde_json::Value) -> Result<String, IpcError>;

    fn to_openai_definition(&self) -> serde_json::Value {
        let desc = self.descriptor();
        let mut func = serde_json::json!({
            "name": desc.name,
            "description": self.description(),
            "parameters": self.parameters_schema(),
        });
        if desc.defer_loading {
            func["defer_loading"] = serde_json::Value::Bool(true);
        }
        serde_json::json!({
            "type": "function",
            "function": func,
        })
    }
}

/// 前置钩子（如参数预检查、审批/限流）。
pub trait PreToolHook: Send + Sync {
    fn before_execute(&self, ctx: &ToolHookContext, args: &serde_json::Value) -> ToolPreDecision;
}

/// 单调不可逆守卫（在全部 PreToolHook 之后执行，只可拒绝、永不可将拒绝翻转为放行）。
pub trait MonotonicGuard: Send + Sync {
    fn check(
        &self,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
    ) -> Result<(), (String, String)>;
}

/// 后置钩子（统一承载结构化裁剪、落盘、脱敏或证据提取）。
pub trait PostToolHook: Send + Sync {
    fn after_execute(
        &self,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
        output: String,
    ) -> Result<String, IpcError>;
}

/// 动态工具注册表（按名索引，按 `CapabilityGrantV2` 过滤导出 Schema 与提示词段）。
#[derive(Default)]
pub struct ToolPlatformRegistry {
    tools: BTreeMap<String, Arc<dyn AgentTool>>,
}

impl ToolPlatformRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&mut self, tool: Arc<dyn AgentTool>) -> Result<(), String> {
        let name = tool.descriptor().name;
        if name.trim().is_empty() {
            return Err("工具名称不能为空".to_string());
        }
        if self.tools.contains_key(name) {
            return Err(format!("工具 `{name}` 已注册，禁止重复覆盖"));
        }
        self.tools.insert(name.to_string(), tool);
        Ok(())
    }

    pub fn get(&self, name: &str) -> Option<Arc<dyn AgentTool>> {
        self.tools.get(name).cloned()
    }

    pub fn names(&self) -> Vec<&str> {
        self.tools.keys().map(String::as_str).collect()
    }

    /**
     * @GOV
     * codes:    BR-AG-DATA-003-QUERY-AG-AG-TOOL-097
     * type:     QUERY
     * chain:    AG-TOOL
     * rules:    BR-AG-DATA-003
     * term_ref: TERM-AG-002, TERM-AG-014
     * boundary: in=RegisteredAgentToolsAndCapabilityGrantV2 | out=AuthorizedOpenAiToolDefinitionsAndPromptSections | effect=memory | does_not=exposeUnauthorizedToolsOrGrantExecution | consumer=BR-AG-DATA-003
     */
    pub fn definitions_for_grant(&self, grant: &CapabilityGrantV2) -> Vec<serde_json::Value> {
        self.tools
            .values()
            .filter(|tool| grant.allows(tool.descriptor().name))
            .map(|tool| tool.to_openai_definition())
            .collect()
    }

    pub fn prompt_sections_for_grant(&self, grant: &CapabilityGrantV2) -> Vec<&'static str> {
        self.tools
            .values()
            .filter(|tool| grant.allows(tool.descriptor().name))
            .filter_map(|tool| tool.prompt_section())
            .collect()
    }
}

/// 统一工具执行中间件管线：`PreToolHook` → 单调不可逆 `MonotonicGuard` → `AgentTool::execute` → `PostToolHook`。
#[derive(Default)]
pub struct ToolPipeline {
    pre_hooks: Vec<Arc<dyn PreToolHook>>,
    guards: Vec<Arc<dyn MonotonicGuard>>,
    post_hooks: Vec<Arc<dyn PostToolHook>>,
}

impl ToolPipeline {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add_pre_hook(&mut self, hook: Arc<dyn PreToolHook>) {
        self.pre_hooks.push(hook);
    }

    pub fn add_monotonic_guard(&mut self, guard: Arc<dyn MonotonicGuard>) {
        self.guards.push(guard);
    }

    pub fn add_post_hook(&mut self, hook: Arc<dyn PostToolHook>) {
        self.post_hooks.push(hook);
    }

    pub fn check_guards_only(
        &self,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
    ) -> Result<(), IpcError> {
        for hook in &self.pre_hooks {
            if let ToolPreDecision::Deny { code, reason } = hook.before_execute(ctx, args) {
                return Err(IpcError::new(&code, &reason, false, false));
            }
        }
        for guard in &self.guards {
            if let Err((code, reason)) = guard.check(ctx, args) {
                return Err(IpcError::new(&code, &reason, false, false));
            }
        }
        Ok(())
    }

    /**
     * @GOV
     * codes:    BR-AG-STATE-002-GUARD-AG-AG-TOOL-098
     * type:     GUARD
     * chain:    AG-TOOL
     * rules:    BR-AG-STATE-002
     * term_ref: TERM-AG-002
     * boundary: in=AgentToolAndHookContextAndArguments | out=GuardedPostProcessedToolOutputOrDenialError | effect=memory | does_not=flipDeniedDecisionBackToAllowOrBypassMonotonicGuards | consumer=BR-AG-STATE-002
     */
    pub fn run(
        &self,
        tool: &dyn AgentTool,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
    ) -> Result<String, IpcError> {
        // 1. PreToolHooks + 2. MonotonicGuards（单调不可逆，任一拒绝即中止）。
        self.check_guards_only(ctx, args)?;
        // 3. 执行工具主体。
        let mut output = tool.execute(ctx, args)?;
        // 4. PostToolHooks：按注册顺序做后处理（裁剪/脱敏/校验）。
        for hook in &self.post_hooks {
            output = hook.after_execute(ctx, args, output)?;
        }
        Ok(output)
    }
}

/// 生产只读工具适配器（W4-2）：以 `tool_registry::tool_descriptor` 为唯一元数据真相源，
/// 将 Phase 2 独立只读工具统一接入 `ToolPlatformRegistry` + `ToolPipeline`。
struct ProductionReadTool {
    name: &'static str,
    description: &'static str,
    exec: fn(&crate::ag::blocks::AgentReadContext, &serde_json::Value) -> Result<String, IpcError>,
}

impl AgentTool for ProductionReadTool {
    fn descriptor(&self) -> ToolDescriptor {
        crate::ag::tool_registry::tool_descriptor(self.name)
            .expect("registered production read tool must exist in tool_registry")
    }

    fn description(&self) -> &'static str {
        self.description
    }

    fn parameters_schema(&self) -> serde_json::Value {
        crate::ag::tool_registry::common_tool_definitions_json()
            .as_array()
            .and_then(|defs| {
                defs.iter().find_map(|def| {
                    (def.pointer("/function/name").and_then(|v| v.as_str()) == Some(self.name))
                        .then(|| def.pointer("/function/parameters").cloned())
                        .flatten()
                })
            })
            .unwrap_or_else(|| serde_json::json!({ "type": "object" }))
    }

    fn execute(&self, ctx: &ToolHookContext, args: &serde_json::Value) -> Result<String, IpcError> {
        let read_ctx = ctx.read_ctx.as_ref().ok_or_else(|| {
            IpcError::new(
                "AG_READ_CONTEXT_MISSING",
                "只读工具缺少工作区快照上下文",
                false,
                false,
            )
        })?;
        (self.exec)(read_ctx, args)
    }
}

fn exec_compute_math_adapter(
    _ctx: &crate::ag::blocks::AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    super::compute_tools::exec_compute_math(args)
}

fn exec_list_docs_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "list_docs", args)
}
fn exec_workspace_glob_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "workspace_glob", args)
}
fn exec_read_doc_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "read_doc", args)
}
fn exec_list_blocks_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "list_blocks", args)
}
fn exec_list_tables_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "list_tables", args)
}
fn exec_list_images_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "list_images", args)
}
fn exec_check_document_adapter(ctx: &crate::ag::blocks::AgentReadContext, args: &serde_json::Value) -> Result<String, IpcError> {
    super::tool_exec::exec_core_workspace_read_tool(ctx, "check_document", args)
}

/// 宿主异步/数据库/写意图工具的平台注册适配器（Phase 2 Cutover）：
/// 复用 `tool_registry` 唯一元数据与 Schema 真值，确保全部 28 个工具进入统一 `ToolPlatformRegistry` 与 `ToolPipeline` 守卫。
struct HostedToolDescriptorAdapter {
    name: &'static str,
    description: &'static str,
}

impl AgentTool for HostedToolDescriptorAdapter {
    fn descriptor(&self) -> ToolDescriptor {
        crate::ag::tool_registry::tool_descriptor(self.name)
            .expect("registered hosted tool must exist in tool_registry")
    }

    fn description(&self) -> &'static str {
        self.description
    }

    fn parameters_schema(&self) -> serde_json::Value {
        crate::ag::tool_registry::common_tool_definitions_json()
            .as_array()
            .and_then(|defs| {
                defs.iter().find_map(|def| {
                    (def.pointer("/function/name").and_then(|v| v.as_str()) == Some(self.name))
                        .then(|| def.pointer("/function/parameters").cloned())
                        .flatten()
                })
            })
            .unwrap_or_else(|| serde_json::json!({ "type": "object" }))
    }

    fn execute(&self, _ctx: &ToolHookContext, args: &serde_json::Value) -> Result<String, IpcError> {
        if self.name == "edit_blocked" {
            return super::tool_exec::exec_edit_blocked(args);
        }
        Err(IpcError::new(
            "AG_HOST_DISPATCH_REQUIRED",
            &format!("工具 `{}` 需由宿主异步执行器派发，不可直接走同步只读入口", self.name),
            false,
            false,
        ))
    }
}

/// 生产级统一工具平台单例（`OnceLock`）：承载全部 28/28 工具的统一注册表、真实 Schema 与单调守卫管线。
pub fn production_tool_platform() -> &'static (ToolPlatformRegistry, ToolPipeline) {
    static PLATFORM: std::sync::OnceLock<(ToolPlatformRegistry, ToolPipeline)> =
        std::sync::OnceLock::new();
    PLATFORM.get_or_init(|| {
        let mut registry = ToolPlatformRegistry::new();
        let sync_read_tools: &[(&'static str, &'static str, fn(&crate::ag::blocks::AgentReadContext, &serde_json::Value) -> Result<String, IpcError>)] = &[
            ("list_docs", "枚举工作区目录与文档索引", exec_list_docs_adapter),
            ("workspace_glob", "按通配模式检索工作区文件", exec_workspace_glob_adapter),
            ("read_doc", "分页读取文档正文或块视图", exec_read_doc_adapter),
            ("list_blocks", "读取文档结构化块目录", exec_list_blocks_adapter),
            ("list_tables", "读取文档表格结构快照", exec_list_tables_adapter),
            ("list_images", "读取文档图片锚点快照", exec_list_images_adapter),
            ("check_document", "只读检查文档结构与排版问题", exec_check_document_adapter),
            ("search_text", "工作区文本与正则检索", super::doc_review_tools::exec_enhanced_search_text),
            ("compare_docs", "双文档结构化差异比对", super::doc_review_tools::exec_compare_docs),
            ("read_spreadsheet_overview", "读取 XLSX 工作簿概览", super::spreadsheet_tools::exec_read_spreadsheet_overview),
            ("read_spreadsheet_range", "读取 XLSX 单元格范围", super::spreadsheet_tools::exec_read_spreadsheet_range),
            ("compute_math", "确定性数学计算", exec_compute_math_adapter),
            ("compute_stats", "确定性统计与表格聚合计算", super::compute_tools::exec_compute_stats),
            ("xlsx_op_catalog", "查询 XLSX UDE 算子目录", super::xlsx_ude_tools::exec_xlsx_op_catalog),
            ("xlsx_inspect", "只读观测 XLSX 工作簿/工作表/范围与 L1 诊断", super::xlsx_ude_tools::exec_xlsx_inspect),
            ("xlsx_lint", "只读全表体检 XLSX 工作簿（公式错误/合并重叠/图表源/CF-DV sqref）", super::xlsx_ude_tools::exec_xlsx_lint),
            ("pptx_op_catalog", "查询 PPTX 演示文稿全量一等算子目录与示例", super::pptx_ude_tools::exec_pptx_op_catalog),
            ("present_deliverables", "核验并整理交付物真值清单", super::interaction_tools::exec_present_deliverables),
        ];
        for &(name, description, exec) in sync_read_tools {
            registry
                .register(Arc::new(ProductionReadTool {
                    name,
                    description,
                    exec,
                }))
                .expect("production sync read tool registration must not collide");
        }
        let hosted_tools: &[(&'static str, &'static str)] = &[
            ("web_search", "受控网络研究搜索"),
            ("web_fetch", "受控网络页面抓取"),
            ("read_image", "多模态视觉图片读取"),
            ("ui_get_snapshot", "只读获取工作台结构化状态快照（L1）"),
            ("ui_audit_layout", "只读运行渲染布局与样式体检探针（L2）"),
            ("ui_capture_visual", "按需捕获应用内局部真实渲染视觉截图（L3）"),
            ("ui_exec_command", "经统一命令总线执行白名单纯视图/导航命令"),
            ("ui_highlight_target", "执行 Spotlight 交互导览与受控弹窗调起"),
            ("read_doc_history", "读取文档版本与历史记录"),
            ("kb_search", "检索工作区本地知识库"),
            ("list_templates", "列举工作区文档模板"),
            ("load_template", "读取指定文档模板内容"),
            ("propose_edit", "生成受控文档修改提案（经 DE PendingDiff）"),
            ("read_workbook_session_overview", "读取可编辑 XLSX 工作簿会话概览"),
            ("read_workbook_session_range", "读取可编辑 XLSX 工作簿会话范围"),
            ("propose_workbook_ops", "向可编辑 XLSX 工作簿生成范围级 Diff 提案"),
            ("xlsx_edit", "对可编辑 XLSX 工作簿提交统一算子编辑批次（单事务草稿 + DiffCard）"),
            ("pptx_inspect", "只读观测 PPTX 演示文稿概览/逐页精确结构/母版版式目录"),
            ("pptx_edit", "对可编辑 PPTX 演示文稿提交原子算子编辑批次（多批累加草稿 + DiffCard + L1 诊断）"),
            ("edit_blocked", "声明无法安全编辑的阻断报告"),
            ("import_image_asset", "受控导入工作区图片资源"),
            ("propose_decision", "发起任务级人工裁决确认卡"),
            ("plan_workspace_operation", "生成工作区资源操作确认计划"),
            ("propose_format_convert", "生成受控格式转换提案"),
            ("ask_user_question", "向用户发起结构化澄清确认卡"),
            ("discover_actions", "本地检索 Binder 统一应用动作注册表"),
            ("invoke_action", "按策略分级执行已发现的应用动作"),
            ("docx_op_catalog", "查询 DOCX 2.0 UDE 全域算子目录（按域按需展开）"),
            ("docx_inspect", "经 SYS-DOC-BRIDGE 只读观测 DOCX 2.0 实时文档结构、字符区间与 15 规则 Linter"),
            ("docx_edit", "经 SYS-DOC-BRIDGE 执行 DOCX 2.0 UDE 复合原子编辑并生成 GreenReview PendingDiff"),
            ("html_op_catalog", "查询独立单文件 HTML（HTML-UDE）原子算子目录（按域/关键词按需展开）"),
            ("html_inspect", "经 SYS-UI-BRIDGE 只读观测独立 HTML 大纲、Vault 折叠节点片段与运行态体检"),
            ("html_edit", "经 SYS-UI-BRIDGE 执行独立 HTML 原子编辑批次并生成 DE PendingDiff 与自检报告"),
            ("load_skill", "按需加载声明式专业体裁规范与流程 SOP（尾追加不破 KV-Cache）"),
            ("update_plan", "创建或更新结构化工作计划与跨文件共享口径 sharedFacts"),
        ];
        for &(name, description) in hosted_tools {
            registry
                .register(Arc::new(HostedToolDescriptorAdapter { name, description }))
                .expect("production hosted tool registration must not collide");
        }
        let mut pipeline = ToolPipeline::new();
        let obs_hook = Arc::new(ObservabilityToolHook);
        pipeline.add_pre_hook(Arc::clone(&obs_hook) as Arc<dyn PreToolHook>);
        pipeline.add_monotonic_guard(Arc::new(PermissionLevelGuard));
        pipeline.add_monotonic_guard(Arc::new(super::web_research::WebResearchUrlGuard));
        pipeline.add_post_hook(obs_hook as Arc<dyn PostToolHook>);
        (registry, pipeline)
    })
}

/// 统一工具平台可观测钩子（AG-OBS-M1-01 / BR-AG-OBS-002 / BR-AG-OBS-003）：
/// 仅在 `track_a_enabled()` 时发射脱敏元数据，绝不翻转守卫裁决、绝不修改工具输出。
pub struct ObservabilityToolHook;

impl PreToolHook for ObservabilityToolHook {
    fn before_execute(&self, ctx: &ToolHookContext, _args: &serde_json::Value) -> ToolPreDecision {
        if super::dev_log::track_a_enabled() {
            super::dev_log::emit(
                "AG_TOOL",
                "DEBUG",
                Some(&ctx.turn_id),
                None,
                None,
                "tool.pipeline_pre",
                &format!("tool={} cap={}", ctx.tool_name, ctx.capability_id),
                None,
                Some(serde_json::json!({
                    "toolCallId": ctx.tool_call_id,
                    "toolName": ctx.tool_name,
                    "capabilityId": ctx.capability_id,
                    "permission": format!("{:?}", ctx.permission),
                    "timeoutMs": ctx.timeout_ms,
                })),
            );
        }
        ToolPreDecision::Allow
    }
}

impl PostToolHook for ObservabilityToolHook {
    fn after_execute(
        &self,
        ctx: &ToolHookContext,
        _args: &serde_json::Value,
        output: String,
    ) -> Result<String, IpcError> {
        if super::dev_log::track_a_enabled() {
            let result_chars = output.chars().count();
            super::dev_log::emit(
                "AG_TOOL",
                "DEBUG",
                Some(&ctx.turn_id),
                None,
                None,
                "tool.pipeline_post",
                &format!("tool={} chars={result_chars}", ctx.tool_name),
                None,
                Some(serde_json::json!({
                    "toolCallId": ctx.tool_call_id,
                    "toolName": ctx.tool_name,
                    "capabilityId": ctx.capability_id,
                    "resultChars": result_chars,
                })),
            );
        }
        Ok(output)
    }
}

/// 单调不可逆守卫（TERM-AG-032）：`readonly` 权限级别下硬拦截一切非只读写入/资源变更工具。
pub struct PermissionLevelGuard;

impl MonotonicGuard for PermissionLevelGuard {
    fn check(
        &self,
        ctx: &ToolHookContext,
        _args: &serde_json::Value,
    ) -> Result<(), (String, String)> {
        if ctx.permission_level == crate::ag::tool_registry::AgentPermissionLevel::Readonly
            && ctx.permission != ToolPermission::ReadOnly
            && ctx.tool_name != "ask_user_question"
        {
            if super::dev_log::track_a_enabled() {
                super::dev_log::emit(
                    "AG_ACTION",
                    "WARN",
                    Some(&ctx.turn_id),
                    None,
                    None,
                    "auth.boundary_violation_blocked",
                    &format!("gate=G2_READONLY tool={}", ctx.tool_name),
                    None,
                    Some(serde_json::json!({
                        "gateRule": "G2_READONLY",
                        "toolOrAction": ctx.tool_name,
                        "errorCode": "AG_PERMISSION_READONLY_BLOCKED",
                        "permissionLevel": "readonly",
                    })),
                );
            }
            return Err((
                "AG_PERMISSION_READONLY_BLOCKED".to_string(),
                format!(
                    "当前会话处于只读（readonly）权限级别，禁止执行写入或资源变更工具 `{}`",
                    ctx.tool_name
                ),
            ));
        }
        Ok(())
    }
}

/// 兼容别名：返回包含全部 28/28 工具的统一生产工具平台。
pub fn production_read_platform() -> &'static (ToolPlatformRegistry, ToolPipeline) {
    production_tool_platform()
}

/// 对任意工具调用执行生产级 `ToolPipeline` 前置钩子与单调守卫（携带真实 `turn_id`、`tool_call_id` 与 `permission_level`）。
pub fn run_production_guards_with_level(
    turn_id: &str,
    tool_call_id: &str,
    tool_name: &str,
    args: &serde_json::Value,
    permission_level: crate::ag::tool_registry::AgentPermissionLevel,
) -> Result<(), IpcError> {
    let (registry, pipeline) = production_tool_platform();
    let Some(tool) = registry.get(tool_name) else {
        return Err(IpcError::new(
            "AG_TOOL_UNKNOWN",
            &format!("工具 `{tool_name}` 未在统一工具平台登记，拒绝放行"),
            false,
            false,
        ));
    };
    let desc = tool.descriptor();
    let ctx = ToolHookContext {
        turn_id: turn_id.to_string(),
        tool_call_id: tool_call_id.to_string(),
        tool_name: tool_name.to_string(),
        permission: desc.permission,
        capability_id: desc.capability_id,
        timeout_ms: desc.timeout_ms,
        read_ctx: None,
        permission_level,
    };
    pipeline.check_guards_only(&ctx, args)
}

/// 兼容入口（默认 `Standard` 权限级别）。
pub fn run_production_guards(
    turn_id: &str,
    tool_call_id: &str,
    tool_name: &str,
    args: &serde_json::Value,
) -> Result<(), IpcError> {
    run_production_guards_with_level(
        turn_id,
        tool_call_id,
        tool_name,
        args,
        crate::ag::tool_registry::AgentPermissionLevel::Standard,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::tool_registry::{
        resolve_capability_grant_v2, CapabilityFactorsV2, CapabilityGrantPurposeV2,
    };

    struct DummyReadTool;
    impl AgentTool for DummyReadTool {
        fn descriptor(&self) -> ToolDescriptor {
            ToolDescriptor {
                name: "read_doc",
                permission: ToolPermission::ReadOnly,
                capability_id: "document_read",
                requires_fresh_host_context: true,
                timeout_ms: 15_000,
                ui_view_kind: ToolPresentationKind::Read,
                defer_loading: false,
            }
        }
        fn description(&self) -> &'static str {
            "dummy read"
        }
        fn parameters_schema(&self) -> serde_json::Value {
            serde_json::json!({"type": "object", "properties": {"path": {"type": "string"}}})
        }
        fn prompt_section(&self) -> Option<&'static str> {
            Some("use read_doc for reading")
        }
        fn execute(
            &self,
            _ctx: &ToolHookContext,
            args: &serde_json::Value,
        ) -> Result<String, IpcError> {
            Ok(serde_json::json!({ "echo": args["path"] }).to_string())
        }
    }

    struct AllowAllPre;
    impl PreToolHook for AllowAllPre {
        fn before_execute(
            &self,
            _ctx: &ToolHookContext,
            _args: &serde_json::Value,
        ) -> ToolPreDecision {
            ToolPreDecision::Allow
        }
    }

    struct DenySecretPathGuard;
    impl MonotonicGuard for DenySecretPathGuard {
        fn check(
            &self,
            _ctx: &ToolHookContext,
            args: &serde_json::Value,
        ) -> Result<(), (String, String)> {
            if args["path"].as_str().is_some_and(|p| p.contains("..")) {
                return Err((
                    "AG_GUARD_PATH_ESCAPED".to_string(),
                    "禁止越出工作区路径".to_string(),
                ));
            }
            Ok(())
        }
    }

    struct AppendTagPost;
    impl PostToolHook for AppendTagPost {
        fn after_execute(
            &self,
            _ctx: &ToolHookContext,
            _args: &serde_json::Value,
            output: String,
        ) -> Result<String, IpcError> {
            Ok(format!("{output}|post"))
        }
    }

    // covers: BR-AG-STATE-002
    #[test]
    fn pipeline_enforces_monotonic_guard_even_after_allow_pre_hook() {
        let tool = DummyReadTool;
        let desc = tool.descriptor();
        let ctx = ToolHookContext {
            turn_id: "t1".into(),
            tool_call_id: "c1".into(),
            tool_name: desc.name.into(),
            permission: desc.permission,
            capability_id: desc.capability_id,
            timeout_ms: desc.timeout_ms,
            read_ctx: None,
            permission_level: crate::ag::tool_registry::AgentPermissionLevel::Standard,
        };
        let mut pipeline = ToolPipeline::new();
        pipeline.add_pre_hook(Arc::new(AllowAllPre));
        pipeline.add_monotonic_guard(Arc::new(DenySecretPathGuard));
        pipeline.add_post_hook(Arc::new(AppendTagPost));

        let err = pipeline
            .run(&tool, &ctx, &serde_json::json!({"path": "../secret.md"}))
            .expect_err("单调守卫必须在 Allow 前置钩子后依然生效");
        assert_eq!(err.code, "AG_GUARD_PATH_ESCAPED");

        let ok = pipeline
            .run(&tool, &ctx, &serde_json::json!({"path": "notes.md"}))
            .expect("合法路径应通过守卫并执行后置钩子");
        assert!(ok.ends_with("|post"));
        assert!(ok.contains("notes.md"));
    }

    // covers: BR-AG-DATA-003
    #[test]
    fn platform_registry_filters_definitions_and_prompts_by_grant() {
        let mut reg = ToolPlatformRegistry::new();
        reg.register(Arc::new(DummyReadTool)).unwrap();
        assert!(reg.register(Arc::new(DummyReadTool)).is_err());

        let grant = resolve_capability_grant_v2(
            "agent-edit-1.0",
            "turn-1",
            &[],
            CapabilityFactorsV2 {
                gate_passed: true,
                ..CapabilityFactorsV2::default()
            },
            CapabilityGrantPurposeV2::PromptManifest,
        );
        let defs = reg.definitions_for_grant(&grant);
        assert_eq!(defs.len(), 1);
        assert_eq!(defs[0]["function"]["name"], "read_doc");
        assert_eq!(
            reg.prompt_sections_for_grant(&grant),
            vec!["use read_doc for reading"]
        );
    }

    // covers: BR-AG-DATA-003, BR-AG-STATE-002
    #[test]
    fn production_read_platform_registers_phase2_tools_and_enforces_pipeline_guards() {
        let (registry, pipeline) = production_read_platform();
        let names = registry.names();
        for expected in [
            "search_text",
            "compare_docs",
            "read_spreadsheet_overview",
            "read_spreadsheet_range",
            "read_workbook_session_overview",
            "read_workbook_session_range",
            "propose_workbook_ops",
            "compute_math",
            "compute_stats",
            "present_deliverables",
        ] {
            assert!(
                names.contains(&expected),
                "生产只读平台应已注册 {expected}"
            );
        }
        let math_tool = registry.get("compute_math").expect("compute_math registered");
        let desc = math_tool.descriptor();
        let dir = std::env::temp_dir().join(format!("ag-platform-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let read_ctx = crate::ag::blocks::AgentReadContext::new(&dir, vec![]).unwrap();
        let ctx = ToolHookContext {
            turn_id: "t-prod".into(),
            tool_call_id: "c-prod".into(),
            tool_name: desc.name.into(),
            permission: desc.permission,
            capability_id: desc.capability_id,
            timeout_ms: desc.timeout_ms,
            read_ctx: Some(read_ctx),
            permission_level: crate::ag::tool_registry::AgentPermissionLevel::Standard,
        };
        let out = pipeline
            .run(
                math_tool.as_ref(),
                &ctx,
                &serde_json::json!({"expression": "12 * 8 + 4"}),
            )
            .expect("compute_math 经 ToolPipeline 执行应成功");
        assert!(out.contains("100"), "{out}");

        let web_ctx = ToolHookContext {
            turn_id: "t-web".into(),
            tool_call_id: "c-web".into(),
            tool_name: "web_fetch".into(),
            permission: ToolPermission::ReadOnly,
            capability_id: "web_research",
            timeout_ms: 15_000,
            read_ctx: None,
            permission_level: crate::ag::tool_registry::AgentPermissionLevel::Standard,
        };
        let blocked = pipeline
            .check_guards_only(&web_ctx, &serde_json::json!({"url": "http://127.0.0.1/secret"}))
            .expect_err("生产管线必须阻断内网 URL");
        assert_eq!(blocked.code, "AG_WEB_URL_BLOCKED");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-003, BR-AG-STATE-002
    #[test]
    fn production_tool_platform_covers_all_registered_tools() {
        let (registry, _pipeline) = production_tool_platform();
        let names = registry.names();
        // 期望集合直接派生自生产工具注册表（TOOLS），不再硬编码数量：
        // 新增/下线工具时由注册表驱动，避免断言与实际注册表漂移。
        let expected_all: Vec<&str> = crate::ag::tool_registry::TOOLS
            .iter()
            .map(|tool| tool.name)
            .collect();
        assert_eq!(
            names.len(),
            expected_all.len(),
            "ToolPlatformRegistry 必须完整覆盖全部生产工具，实际: {:?}",
            names
        );
        for name in expected_all {
            assert!(
                registry.get(name).is_some(),
                "ToolPlatformRegistry 缺少工具 {name}"
            );
        }
        let guard_err = run_production_guards(
            "turn-28",
            "call-28",
            "web_fetch",
            &serde_json::json!({"url": "http://169.254.169.254/latest/meta-data"}),
        )
        .expect_err("run_production_guards 必须拦截内网元数据 URL");
        assert_eq!(guard_err.code, "AG_WEB_URL_BLOCKED");
    }

    // covers: BR-AG-VERIFY-003, BR-AG-STATE-002
    #[test]
    fn permission_level_guard_blocks_writes_only_in_readonly_mode() {
        use crate::ag::tool_registry::AgentPermissionLevel;
        let blocked = run_production_guards_with_level(
            "t-ro",
            "c-1",
            "propose_edit",
            &serde_json::json!({}),
            AgentPermissionLevel::Readonly,
        )
        .expect_err("readonly 模式下 PermissionLevelGuard 必须拦截 propose_edit");
        assert_eq!(blocked.code, "AG_PERMISSION_READONLY_BLOCKED");

        let blocked_wop = run_production_guards_with_level(
            "t-ro",
            "c-2",
            "plan_workspace_operation",
            &serde_json::json!({}),
            AgentPermissionLevel::Readonly,
        )
        .expect_err("readonly 模式下 PermissionLevelGuard 必须拦截 plan_workspace_operation");
        assert_eq!(blocked_wop.code, "AG_PERMISSION_READONLY_BLOCKED");

        assert!(run_production_guards_with_level(
            "t-ro",
            "c-3",
            "read_doc",
            &serde_json::json!({"path": "a.md"}),
            AgentPermissionLevel::Readonly,
        )
        .is_ok());
        assert!(run_production_guards_with_level(
            "t-ro",
            "c-4",
            "ask_user_question",
            &serde_json::json!({}),
            AgentPermissionLevel::Readonly,
        )
        .is_ok());
        assert!(run_production_guards_with_level(
            "t-auto",
            "c-5",
            "propose_edit",
            &serde_json::json!({}),
            AgentPermissionLevel::Autonomous,
        )
        .is_ok());
    }

    // covers: BR-AG-OBS-002
    // covers: BR-AG-OBS-003
    #[test]
    fn observability_tool_hook_preserves_pipeline_outcome_and_emits_sanitized_trace() {
        let mut pipeline = ToolPipeline::new();
        let hook = Arc::new(ObservabilityToolHook);
        pipeline.add_pre_hook(Arc::clone(&hook) as Arc<dyn PreToolHook>);
        pipeline.add_monotonic_guard(Arc::new(DenySecretPathGuard));
        pipeline.add_post_hook(hook as Arc<dyn PostToolHook>);

        let tool = DummyReadTool;
        let desc = tool.descriptor();
        let ctx = ToolHookContext {
            turn_id: "t-obs-hook".into(),
            tool_call_id: "c-obs-1".into(),
            tool_name: desc.name.into(),
            permission: desc.permission,
            capability_id: desc.capability_id,
            timeout_ms: desc.timeout_ms,
            read_ctx: None,
            permission_level: crate::ag::tool_registry::AgentPermissionLevel::Standard,
        };
        let ok_out = pipeline
            .run(&tool, &ctx, &serde_json::json!({"path": "docs/a.md"}))
            .expect("ObservabilityToolHook must not alter allowed tool output");
        assert_eq!(ok_out, serde_json::json!({ "echo": "docs/a.md" }).to_string());

        let denied = pipeline
            .run(&tool, &ctx, &serde_json::json!({"path": "../secret.txt"}))
            .expect_err("ObservabilityToolHook must not flip MonotonicGuard denial");
        assert_eq!(denied.code, "AG_GUARD_PATH_ESCAPED");
    }

    // covers: BR-AG-STATE-002
    #[test]
    fn hosted_tools_never_enter_sync_parallel_read_prefetch_pool() {
        let (registry, pipeline) = production_tool_platform();
        let dir = std::env::temp_dir().join(format!("ag-prefetch-inv-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let read_ctx = crate::ag::blocks::AgentReadContext::new(&dir, vec![]).unwrap();

        for name in registry.names() {
            if matches!(name, "web_search" | "web_fetch") {
                continue;
            }
            if !super::super::tool_registry::is_parallel_read_prefetch_safe(name) {
                continue;
            }
            let tool = registry.get(name).expect("registered tool");
            let desc = tool.descriptor();
            let ctx = ToolHookContext {
                turn_id: "t-prefetch-inv".into(),
                tool_call_id: format!("c-{name}"),
                tool_name: name.into(),
                permission: desc.permission,
                capability_id: desc.capability_id,
                timeout_ms: desc.timeout_ms,
                read_ctx: Some(read_ctx.clone()),
                permission_level: crate::ag::tool_registry::AgentPermissionLevel::Standard,
            };
            if let Err(err) = pipeline.run(tool.as_ref(), &ctx, &serde_json::json!({})) {
                assert_ne!(
                    err.code, "AG_HOST_DISPATCH_REQUIRED",
                    "工具 {name} 标记为 is_parallel_read_prefetch_safe=true 但同步执行器返回 AG_HOST_DISPATCH_REQUIRED"
                );
            }
        }

        // B2 并行只读批回归：批次含 [list_docs, read_workbook_session_overview, read_workbook_session_range] 时，
        // 仅同步只读工具 list_docs 可入并发预取池，工作簿会话工具必须交由 turn_loop_batch 宿主 spawn_blocking 分发。
        let batch = [
            "list_docs",
            "read_workbook_session_overview",
            "read_workbook_session_range",
        ];
        let prefetchable: Vec<&str> = batch
            .into_iter()
            .filter(|name| super::super::tool_registry::is_parallel_read_prefetch_safe(name))
            .collect();
        assert_eq!(prefetchable, vec!["list_docs"]);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
