# Issue Trace: AG-WAVE8-DISPATCH-AUTONOMOUS-TRUTH-01

1. **问题摘要**：
   - **B3 [P1]**：自主模式（`Autonomous`）调用 `plan_workspace_operation(create_document)` 仍停等人工确认。根因：`src-tauri/src/ag/turn_tool_dispatch.rs:326` 读取 `plan.items`，而 `WorkspaceOperationPlan` 实际序列化字段为 `operation_items`（且操作项路径字段为 `source_rel_path` / `target_rel_path`），导致 `can_auto_execute` 恒为 `false`。
   - **B2 [P1]**：并行只读批次中调用 `read_workbook_session_overview` / `read_workbook_session_range` 报错 `AG_HOST_DISPATCH_REQUIRED`。根因：`tool_registry.rs` 的 `is_parallel_read_prefetch_safe` 漏排了这两个在 `tool_platform.rs` 登记为 `HostedToolDescriptorAdapter` 的工具，使其进入并发预取池走 `tool_exec.rs:1395 → production_tool_platform()`，绕过了 `turn_loop_batch.rs:680` 的宿主 `spawn_blocking` 分支。
   - **B4 [P1]**：
     1. `doc.compare`（`src-tauri/src/ag/action_providers/mod.rs`）通过 `invoke_action` 对比未打开工作区文档时，直接复用带严格 `resource_facts` 门禁的 `handle.read_ctx()`，被 `check_resource_available` 拒止 `AG_CONTEXT_RESOURCE_UNAVAILABLE（AG_CONTEXT_NOT_REQUESTED）` / `AG_CONTEXT_RESOURCE_UNVERIFIED`；
     2. `invoke_action` 内层动作返回 `ok: false` / `outcomeKind: "denied" | "invalid_params" | "unavailable"` 时，`exec_invoke_action` 仍返回 `Ok(json)`，外层 `turn_tool_dispatch.rs:828` 将其一律判为 `success = true`，导致 `tool.lifecycle` 误记 `ok=true` 掩盖内层失败。
   - **A1 [P1]**：`CheckBudgetExhausted`（`src-tauri/src/ag/turn_loop_batch.rs:1995`）注入的 `self_check_note` 未硬性要求终态汇报逐项列出残留 `error`（含 `horizontal_overflow`、`vertical_clip`），且未禁止用 `docx_inspect` 静态检查替代或否定未解决的 `ui_audit_layout` 报错。
2. **所属模块**：AG（`turn_tool_dispatch.rs`、`tool_registry.rs`、`tool_platform.rs`、`blocks.rs`、`action_providers/mod.rs`、`turn_loop_batch.rs`）。
3. **涉及规则与链路**：
   - `AG-TOOL` / `BR-AG-DATA-003` / `BR-AG-DATA-008` / `BR-AG-STATE-006` / `TERM-AG-032`
4. **修复方案**：
   - **B3**：`turn_tool_dispatch.rs` 抽取 `can_auto_execute_workspace_plan`，优先读取 `operation_items` 并兼容 `items`，同时检查 `source_rel_path` / `target_rel_path` / `source_path` / `target_path` / `rel_path` 脏文档保护；补自主模式 `create_document` 免确认及删除保护单测。
   - **B2**：`tool_registry.rs::is_parallel_read_prefetch_safe` 排除 `read_workbook_session_overview` 与 `read_workbook_session_range`，确保其统一路由至 `turn_loop_batch.rs:680` 宿主 `spawn_blocking` 执行器；在 `tool_registry.rs` 与 `tool_platform.rs` 补并行批与全量 `HostedToolDescriptorAdapter` 不变量回归单测。
   - **B4**：`blocks.rs` 新增 `AgentReadContext::with_readonly_disk_fallback`（保留已打开就绪内存快照与工作区路径边界，允许只读读取未打开文档磁盘快照），`action_providers/mod.rs` 的 `doc.compare` 调用之并补回归单测；`turn_tool_dispatch.rs` 新增 `inspect_invoke_action_inner_failure`，在 `invoke_action` 内层返回 `ok: false` 或 `denied`/`invalid_params`/`unavailable` 时保留完整 JSON 引导回执，但同步将 `outcome.success = false`、`execution_failure = Some(inner_err)` 透传至 `tool.lifecycle (ok=false, errorCode=...)` 并补单测。
   - **A1**：`turn_loop_batch.rs` 在 `CheckBudgetExhausted` 分支汇总残留 error 类型（`self_check_residual_error_kinds` / `self_check_error_count`），并在 `self_check_note` 中硬性要求如实逐项列出所有残留 error（含 `horizontal_overflow`、`vertical_clip`），严禁用 `docx_inspect` 静态检查替代或否定未解决的 `ui_audit_layout` 报错；扩展单测覆盖。
5. **边界与不变量**：
   - `with_readonly_disk_fallback` 仅用于纯只读 `doc.compare`，绝不放松编辑/写路径或越出工作区边界（仍经 `resolve_in_workspace` 强校验）。
   - `invoke_action` 失败时仍完整回传结构化 JSON 给模型（不丢 `expectedSchema` / `suggestedTool`），仅修正外层 `outcome.success` 与 `tool.lifecycle` 观测真值。
   - 严守 C0 隔离，不触碰 ED / SYS / IPC / 前端文件。
6. **影响范围**：仅限上述 6 个 `src-tauri/src/ag/` Rust 文件。
7. **回滚策略**：回退本单 6 个文件改动即可无损回滚。
8. **验证计划**：
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1 ag::`
   - `cargo check --manifest-path src-tauri/Cargo.toml`
   - `npm run test:plan -- --files ...`
   - `npm run governance:audit`
9. **未验证项（显式声明）**：G5 真实桌面应用端到端验证（自主模式新建文档免确认、并行批读工作簿会话、`doc.compare` 对比未打开文档与 `trace.jsonl` `tool.lifecycle ok=false`、2 轮预算耗尽后终态如实汇报残留版式 error）待重启桌面端实测。
10. **确认状态**：用户派单 `AG-WAVE8-DISPATCH-AUTONOMOUS-TRUTH-01` 已明确授权实现。
