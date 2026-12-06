---
文档编号：AG-WORKBOOK-TOOLCHAIN-02
文档状态：A
负责模块：AG（统一应用动作引擎 · 工作簿与演示文稿工具链）
文档职责：Agent 工作簿/演示文稿工具链第二批——工作簿会话能力挂载、提示词路由引导与回归验证
上游约束：ADU.md（§4 / §5.6 / §6）、ADP.md、A-AG-M-T-01、A-ED-M-T-01
直接承接：2026-12-05 人类《继续完成 Binder Agent 工作簿与演示文稿工具链的后续工作》任务指令
使用边界：只新增动作注册与提示词/工具描述路由引导；复用 `ed::xlsx_session` 既有方法，不改 ED 会话语义、Gate 与授权语义
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — AG-WORKBOOK-TOOLCHAIN-02

## 1. 用户可见症状

1. Agent 无法通过统一动作创建空白 `.xlsx` / `.pptx`；模型只能把文本 `initialContent` 交给
   `plan_workspace_operation(create_document)` 并落到二进制扩展名，产出损坏的表格/演示文稿。
2. 工作簿的合并单元格、行列插删、工作表增删改复制、排序/替换/去重/重算、CSV 导出只在 ED 前端路由
   可用，Agent 侧缺少可发现、可调用的动作入口。
3. 第一批已注册 `doc.create_xlsx` / `doc.create_pptx` / `workbook.set_layout`，但缺少第二批会话能力，
   且提示词与工具描述没有把新建二进制文档从 `plan_workspace_operation` 分流到统一动作。

## 2. 入口点

- `src-tauri/src/ag/action_providers/mod.rs`：`NonDestructiveDerivationProvider` 动作注册与处理器。
- `src-tauri/src/ag/prompts.rs`：`WORKSPACE_OPERATION_INSTRUCTIONS` 工作区操作边界引导。
- `src-tauri/src/ag/tool_registry.rs`：`plan_workspace_operation` L1 描述与 Schema。
- `src-tauri/src/ag/action_meta_tools.rs`：`discover_actions` 检索描述。
- `src-tauri/src/ag/xlsx_edit_tools.rs`：第一批 `apply_style_range` 矩形批量样式（沿用）。

## 3. 相关规则

- `BR-AG-DATA-018`（统一动作发现与执行：`discover_actions` / `invoke_action` 与副作用分级）。
- `BR-AG-DATA-017`（可编辑工作簿会话读取与提案；只读原件不得建写会话）。
- `BR-ED-DATA-011`（工作簿会话事务、journal、revision 与显式保存）。
- `BR-AG-DATA-002`（提示词分层与预算：L0/L1 不因新增动作改变前缀）。

## 4. 相关链路

`AG-ACTION-ENGINE`（动作注册、发现与执行）、`AG-TOOL`（工作簿工具）、`ED-EDIT`（工作簿会话）。
不新增链路。

## 5. 生产者块

不新增 `@GOV` 块。新动作沿用 `NonDestructiveDerivationProvider` 既有注册入口，
处理器为零业务逻辑的薄委托（委托目标 `ed::xlsx_session` 的既有 `@GOV` EFFECT/QUERY 块）。

## 6. 消费者块

- `discover_actions` / `invoke_action` 元工具（`src-tauri/src/ag/action_meta_tools.rs`）。
- `capability_instructions` 提示词装配（`src-tauri/src/ag/prompt_runtime.rs`）。
- `plan_workspace_operation` L1 工具描述消费方（模型侧路由）。

## 7. 路径上的空规则块

无新增空规则块；本单不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 8. boundary 假设

- 新动作不复制任何会话逻辑：`workbook.set_merge` / `workbook.mutate_grid` / `workbook.manage_sheet` /
  `workbook.data_ops` / `workbook.export_csv` 全部委托 `ed::xlsx_session` 既有函数。
- 每个新动作先 `open_or_get_session` 校验可编辑身份；未在 `.binder/xlsx_manifest.json` 登记的原件
  一律返回 `WS_XLSX_READONLY_ORIGINAL`。
- 合并与数据操作为会话内事务（不推进落盘）；行列与工作表结构改写沿用底层即时落盘语义，回执标注
  `persisted: true`。
- 提示词与工具描述只补路由引导，不改变 `plan_workspace_operation` 的计划/确认语义。

## 9. 运行时假设

- 动作在 `ActionRegistryHub::new_with_builtin_providers()` 构建期注册完成，`discover_actions` 可命中。
- 工作簿操作需要已存在的可编辑工作簿与会话；`sheetId` 取自 `read_workbook_session_overview`。
- `baseRevision` 取自会话 `revision`，不一致时拒绝合并（`ED_XLSX_REVISION_CONFLICT`）。

## 10. 疑似不变量破坏

- 既有 ED 会话层缺陷（不在本单范围）：`commit_merge_cells` 只追加 `merge_overrides` 与 journal，
  不清除合并区非锚格上尚未保存的 overlay 增量；此后任何触发会话落盘的操作（`add_sheet_in_session`
  / `mutate_grid_structure_in_session` / 显式保存）会因 `DOC_XLSX_MERGE_NON_ANCHOR` 失败。
  本单未修改 `src-tauri/src/ed/**`，已记入 `unresolved_items`。

## 11. 验证计划

1. `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::`：动作注册、提示词与工作簿工具用例。
2. `cargo test --manifest-path src-tauri/Cargo.toml --lib`：全量单测。
3. `npm run governance:audit`：记录既有 findings（本单不新增 `@GOV` 块）。

## Task Runtime Report

- scope: `AG-WORKBOOK-TOOLCHAIN-02`
- status: `READY (Scope Accepted)`
- changed_files:
  - `src-tauri/src/ag/action_providers/mod.rs`
  - `src-tauri/src/ag/prompts.rs`
  - `src-tauri/src/ag/tool_registry.rs`
  - `src-tauri/src/ag/xlsx_edit_tools.rs`
  - `src-tauri/src/ag/action_meta_tools.rs`
  - `.governance/issues/AG-WORKBOOK-TOOLCHAIN-02.md`
  - `.governance/active_scope.json`
- validation:
  - `cargo test --lib ag::`（主工作树，`cargo clean -p binder` 后重建）：428 passed / 2 failed / 442 filtered。
  - `ag::action_providers::tests`：3/3 通过，含新增
    `workbook_batch2_merge_grid_sheets_data_ops_and_csv_are_invocable`。
  - `cargo test --lib`（全量）：870 passed / 2 failed / 0 filtered（872）。
  - 失败隔离：以 HEAD + 本单 5 个文件单独构建，`ag::turn_runtime` 门禁用例通过、
    `ag::action_providers` 3 条用例通过，证明两条失败来自其它未提交工作包。
  - `real_webview`：未验证（未在实机 WKWebView 走真实模型回合）。
- unresolved_items:
  - ED 会话层：合并区非锚格的未保存增量未清除，后续结构性保存报 `DOC_XLSX_MERGE_NON_ANCHOR`
    （`src-tauri/src/ed/**` 不在本单范围）。
  - `ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state`
    与 `ag::turn_runtime::tests::fixed_runtime_gate_transport_failures_close_without_model_or_tool_replay`
    是并行工作包（RUST-GREEN-CLOSE-01 / PROD-AUTH-CUTOVER-01 / AG-STREAM-BUDGET-REPAIR-01）
    的未完成红项，本单未修复。

