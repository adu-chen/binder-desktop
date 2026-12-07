# Issue Trace: ED-XLSX-WP3-1B-1-XLSX-EDIT-CORE-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`f5c7c939`

## 1. 用户可见症状
1. 代理没有统一的 `xlsx_edit` 入口，只能用旧名 `propose_workbook_ops` 提交单元格/样式提案，
   与 `docx_edit` / `html_edit` 的 UDE 三原语心智不一致。
2. 旧入口的算子词汇是逐格 `set_value/set_formula/clear/apply_style`，缺少按矩形批量写值
   （`cell.set_values` 矩阵）与按范围批量刷样式（`style.apply_range`）的 0-based 算子。
3. `xlsx_op_catalog` 中 cell/style 域仍标为 planned，代理无法从目录得知它们其实已可执行。

## 2. 入口点
- `src-tauri/src/ag/xlsx_edit_tools.rs`（既有 `propose_workbook_ops` 编译器与 staging）
- `src-tauri/src/ag/turn_tool_dispatch.rs`（写工具宿主派发）
- `src-tauri/src/ag/tool_registry.rs` / `tool_platform.rs`（注册与 schema）
- `src-tauri/src/ag/xlsx_ude_tools.rs`（算子目录）

## 3. 相关规则
`BR-AG-DATA-017`（可编辑 XLSX 代理会话读写与提案）、`BR-ED-DATA-011`（会话草稿事务）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL → DE-XLSX → ED-EDIT`（提案编译 → 草稿事务 → DiffCard）。

## 5. 生产者块
- `BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324`（新增，`exec_xlsx_edit_with_trace`）
- 既有 `propose_workbook_ops` / `stage_agent_proposal_tx` 块（复用，不改语义）

## 6. 消费者块
- `src-tauri/src/ag/turn_tool_dispatch.rs`（`xlsx_edit` 与 `propose_workbook_ops` 共用派发臂）

## 7. 路径上的空规则块
新增算子翻译为纯函数 `translate_xlsx_edit_operations`，由 AG-TOOL-324 EFFECT 块覆盖；
目录投影沿用 `BR-AG-DATA-014-QUERY-AG-AG-TOOL-322/323`。

## 8. boundary 假设
- `xlsx_edit` 不新增写路径：翻译为既有单元格补丁后交 `stage_agent_proposal_tx`，
  单事务落草稿层 + 单张 DiffCard，`effect=memory`、绝不直写磁盘。
- 授权仍只来自 `ExplicitEditTargetSet` 与当前活跃文档，工具参数 `relPath` 不能自授权。

## 9. 运行时假设
- `caller_context=turn_tool_dispatch`：与 `propose_workbook_ops` 同一 facts 上下文
  （workspace_id / 授权目标 / trace meta）。
- 预算：单批 ≤500 算子、展开 ≤10000 格；超限整批拒绝。

## 10. 疑似不变量破坏
- 不破坏旧工具：`propose_workbook_ops` 行为与 schema 不变，`xlsx_edit` 为其统一词汇外观。
- 不破坏「单张 DiffCard / 单事务」：两者最终都走同一个 `stage_agent_proposal_tx`。
- 不提前宣称 merge/layout/chart/cf/dv/page/data 可用：目录仍标 planned。

## 11. 任务目标与范围（WP-3.1b-1）
1. 新增 `xlsx_edit` 工具定义与注册（WriteIntent / document_edit），宿主派发复用既有提案臂。
2. 统一算子词汇（0-based + 稳定 sheetId）：`cell.set_values`、`cell.set_formulas`、
   `cell.clear`、`style.apply_range`；兼容旧 `set_value/set_formula/clear/apply_style/apply_style_range`。
3. 算子翻译纯函数 + 预算校验（500 算子 / 10000 格）+ 单测。
4. `xlsx_op_catalog` 将 cell 域与 `style.apply_range` 标为 ready（implementedBy: xlsx_edit）。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ag/xlsx_edit_tools.rs`、`src-tauri/src/ag/xlsx_ude_tools.rs`、
`src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/tool_platform.rs`、
`src-tauri/src/ag/turn_tool_dispatch.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/**`、`src-tauri/src/ed/**`。

## 13. 验证计划
- `cargo test --lib`（基线 988，新增 2 个翻译单测）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
