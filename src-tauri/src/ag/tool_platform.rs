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

    fn execute(
        &self,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
    ) -> Result<String, IpcError>;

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
    fn before_execute(
        &self,
        ctx: &ToolHookContext,
        args: &serde_json::Value,
    ) -> ToolPreDecision;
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
        // 1. PreToolHooks：任一 Deny 立即终止，后续钩子不可翻转。
        for hook in &self.pre_hooks {
            if let ToolPreDecision::Deny { code, reason } = hook.before_execute(ctx, args) {
                return Err(IpcError::new(&code, &reason, false, false));
            }
        }
        // 2. MonotonicGuards：永远在 PreToolHooks 之后执行，确保安全策略单调不可逆。
        for guard in &self.guards {
            if let Err((code, reason)) = guard.check(ctx, args) {
                return Err(IpcError::new(&code, &reason, false, false));
            }
        }
        // 3. 执行工具主体。
        let mut output = tool.execute(ctx, args)?;
        // 4. PostToolHooks：按注册顺序做后处理（裁剪/脱敏/校验）。
        for hook in &self.post_hooks {
            output = hook.after_execute(ctx, args, output)?;
        }
        Ok(output)
    }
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
}
