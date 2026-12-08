//! @GOV-EXEMPT: 模块声明与再导出，无执行分支；行为由各子模块的 @GOV 块承接。
//! Agent 1.0 回合、工具、Prompt、历史与辅助运行时。
//!
//! 唯一主回合 Profile 为 `agent-edit-1.0`。SM-AG-01/02/03/04、显式编辑目标集、受控 Proposal 与
//! WorkspaceOperationPlan 分别承接 Active Agent 设计；本模块不激活 Build/CBT 接管或自动项目记忆。

/// PI-AG-01/03/06 · 代理回合机 SM-AG-01 + 门禁前置 + 回合持久化。
pub mod turn;

/// PI-AG-12 · 代理编辑历史持久化（会话标签 + 回合内容）。
pub mod history;

/// PI-AG-01（B-1/B-4）· 上下文组装 / 提示词骨架 / 单文档边界。
pub mod context;

/// PI-AG-02 · 工具调用循环机 SM-AG-02。
pub mod tool;

/// PI-AG-04 · 局部修改/辅助续写机 SM-AG-03。
pub mod assist;

/// AG-1.0-IMP-TASKRUN-01 · 受限任务实例编排机 SM-AG-04（TERM-AG-015/016 · BR-SYS-STATE-008）。
pub mod task;

/// AG Prompt Runtime · 动态消息装配、当前文档投影、provider 投影与最终请求审计。
pub mod prompt_runtime;

/// 模型可见意图/路线/下一动作的结构化控制封套。
pub mod model_output;

/// 系统提示词正文（编辑回合 + 两类 Assist，文本属实现期运营配置）。
pub mod prompts;

/// 声明式渐进 Prompt Pack 注册表（格式包 / 粒度包 / 领域心智包 + 预算与 KV-Cache 护栏）。
pub mod prompt_packs;

/// PI-SYS-06 · BDocxCapabilityManifest 加载、投影与 Diff 前校验。
pub mod bdocx_capabilities;

/// PI-AG-08A · 工具注册表（工具元数据 + 权限分级，喂 SM-AG-02 validate_tool）。
pub mod tool_registry;

/// Phase 1 Wave 1B · 自描述工具 Trait、UI 视图投影分类与单调守卫中间件管线。
pub mod tool_platform;

/// Phase 2 · 受控网络研究工具（web_search / web_fetch，BR-AG-DATA-015）。
pub mod web_research;

/// Phase 2 · 高频写作/审稿只读工具（增强 search_text / compare_docs / read_doc_history）。
pub mod doc_review_tools;

/// Phase 2 · 本地智能资产按需只读工具（kb_search / list_templates / load_template）。
pub mod local_assets_tools;

/// Phase 2 · 标准 XLSX 代理只读工具（read_spreadsheet_overview / read_spreadsheet_range，BR-AG-DATA-014）。
pub mod spreadsheet_tools;

/// 标准 XLSX 可编辑工作簿会话读与提案工具（BR-AG-DATA-014）。
pub mod xlsx_edit_tools;

/// Phase 2 · 多模态视觉读取工具（read_image）。
pub mod vision_tools;
/// 通用多模态暂存附件仓库与首轮消息装配（BR-REF-DATA-005 / BR-AG-DATA-020）。
pub mod attachments;
pub mod screen_capture;

/// AGENT-VISUAL-WORKBENCH Slice 1/2 · 视觉感知与工作台具身协同工具（ui_get_snapshot / ui_audit_layout / ui_capture_visual）。
pub mod ui_tools;

/// AGENT-VISUAL-WORKBENCH Slice 2 · SM-AG-05 排版视觉自检与反向 UI 桥接子状态机。
pub mod visual_self_check;

/// AG-VISION-OBSERVER-BRIDGE-01 · 纯文本主模型的同 Key 视觉观察桥（TERM-AG-037）。
pub mod vision_observer;

/// AGENT-ACTION-ENGINE-V2 · 统一应用动作策略裁决引擎（3 条硬门禁 × S0–S3 分级裁决）。
pub mod policy_engine;

/// AGENT-ACTION-ENGINE-V2 · `discover_actions` / `invoke_action` 按需发现与统一执行元工具。
pub mod action_meta_tools;

/// AGENT-ACTION-ENGINE-V2 · 跨领域宿主能力内置 ActionProvider 自注册集合。
pub mod action_providers;

/// UDE-AGENT-BRIDGE · DOCX 2.0 通用文档引擎极简 3 原语工具（docx_inspect / docx_edit / docx_op_catalog）。
pub mod docx_ude_tools;
pub mod xlsx_ude_tools;
/// PPT-1.3 · 演示文稿一等 3 原语工具（pptx_op_catalog / pptx_inspect / pptx_edit）。
pub mod pptx_ude_tools;
/// HTML-UDE-AGENT-BRIDGE · 独立单文件 HTML 原生代理 3 原语工具（html_op_catalog / html_inspect / html_edit）。
pub mod html_ude_tools;

/// Phase 2 · 受控格式转换提案工具（propose_format_convert，BR-AG-DATA-016）。
pub mod format_convert_tools;

/// Phase 2 · 写作域精确计算与统计工具组（compute_math / compute_stats）。
pub mod compute_tools;

/// Phase 2 · 结构化澄清与交付物真值声明工具组（ask_user_question / present_deliverables）。
pub mod interaction_tools;

/// M2-WP2.1 · 声明式 Skill 资产注册表与 `load_skill` 一等工具执行器。
pub mod skill_registry;

/// M2-WP2.2 · `update_plan` 一等工作计划工具与共享口径（sharedFacts）投影。
pub mod plan_tools;

/// M3-WP3.2 · 透明可控的三源轻量记忆装配（`.binder/rules.md` + `ast::supply` + DiffCard 裁决回流）。
pub mod memory_assembly;

/// PI-AG-08B · 工具执行（只读：list_docs/read_doc/search_text，经 WS 限 workspace）。
pub mod tool_exec;

/// Owned capability execution, bounded waiting and separately queryable effect facts.
pub mod capability_runtime;

/// PI-AG-08E/08F · 文档分块（text 段落 + docx/html 块），块列表注入 + 块级 propose_edit 重建。
pub mod blocks;

/// 富文档结构化 BlockOperation 校验与 Diff 规范化。
pub mod block_ops;

/// AgentTurn command、流式回合与状态事件编排。
pub mod turn_runtime;

/// AgentTurn 单活注册、取消控制与预览回执。
pub mod turn_control;

/// AgentTurn 和 ToolLoop 的状态事件输出。
pub mod turn_events;

/// 取消终态的唯一结算入口（TaskRun 收束 + Cancelled 事件）。
pub mod cancel_settlement;

/// AgentTurn 显式目标集合与引用上下文装配。
pub mod turn_reference;

/// ExplicitEditTargetSet 的内存集合、TaskRun 持久化与授权守卫。
pub mod target_set;

/// AgentTurn PromptPackage、消息和 CapabilityGrant 装配。
pub mod turn_prompt;

/// AgentTurn 模型续轮、工具执行与终态结算。
pub mod turn_tool_loop;

/// AgentTurn 编辑提案结果投影、新建块锚点提取与健康度自检。
pub mod turn_proposal_projection;

/// AgentTurn 单个已授权 ToolCall 的执行分派。
pub mod turn_tool_dispatch;

/// Phase 1 · 真实 TokenUsage 锚定计量器、Retry-After 退避与上下文溢出检测。
pub mod token_meter;

/// Phase 1 · 写作特化 6 段式 LLM 摘要压缩（Compaction）。
pub mod compaction;

/// Phase 2/3 · 六边形纯 Agent 内核（4 大 Trait Port + 调度/韧性/纠偏/无密钥回放网）。
pub mod core;

/// Agent 内容修改操作解析、结构校验与 PendingDiff 投影。
pub mod edit_runtime;

/// Agent 编辑操作的纯逻辑解析与结构保护。
pub mod edit_support;

/// ImageOperation 运行时校验与物化。
pub mod edit_image_runtime;

/// TableOperation 运行时校验。
pub mod edit_table_runtime;

/// Agent 编辑运行时内部类型。
pub mod edit_types;

/// 已校验编辑操作的内容与 DiffCard 展示投影构造。
pub mod edit_projection;

#[cfg(test)]
mod edit_runtime_tests;

#[cfg(test)]
mod attachments_adversarial_tests;

/// TaskRun、DecisionRequest 与 TaskPlan 运行时编排。
pub mod task_runtime;

/// Agent 会话和回合历史 command 路由。
pub mod history_routes;

/// Agent block 查询与显式引用上下文适配。
pub mod reference_runtime;

/// AG-ASSIST command 与终态编排。
pub mod assist_runtime;

/// AG-ASSIST 轻量请求消息构造。
pub mod assist_prompt;

/// Agent runtime 兼容门面；实现由上述 owner 模块承载。
pub mod runtime;

#[cfg(debug_assertions)]
pub mod verification;

/// 开发期双轨统一日志基础设施（trace.jsonl + model-io.jsonl）。
pub mod dev_log;
