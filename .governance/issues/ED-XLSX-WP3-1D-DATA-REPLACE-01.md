# Issue Trace: ED-XLSX-WP3-1D-DATA-REPLACE-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`aaec0069`

## 1. 用户可见症状
1. 代理无法通过 `xlsx_edit` 做全表替换：`data.replace` 被明确拒绝，只能让用户手工用 ⌘H。
2. 全表替换的补丁构建与提交逻辑耦在 `replace_all_in_session` 内部，代理路径若重写一份
   会与手工路径语义漂移（大小写不敏感、纯小数/前导零、公式与空值逆操作）。
3. `xlsx_op_catalog` 的 data 域全部 planned，代理不知道替换已可用、排序/去重仍不可用。

## 2. 入口点
- `src-tauri/src/ed/xlsx_session/data_ops.rs::replace_all_in_session`
- `src-tauri/src/ag/xlsx_edit_tools.rs::compile_structural_operations` / `split_xlsx_edit_operations`
- `src-tauri/src/ag/xlsx_ude_tools.rs`（算子目录）

## 3. 相关规则
`BR-AG-DATA-017`（可编辑 XLSX 代理读写与提案）、`BR-ED-DATA-011`（会话草稿事务）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL → DE-XLSX → ED-EDIT`（`data.replace` 与单元格批次进入同一草稿事务）。

## 5. 生产者块
- `BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324`（`xlsx_edit` 入口，复用）
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-…`（`replace_all_in_session` 既有块，改为调用共享补丁构建）

## 6. 消费者块
- `data_ops::build_replace_patches`（新增纯函数，手工与代理共用）
- `data_ops::plan_replace_all_for_agent`（只读规划，不提交）

## 7. 路径上的空规则块
两个新函数为纯/只读工具，由既有 `BR-ED-DATA-011` EFFECT 块覆盖，不新增 @GOV ID。

## 8. boundary 假设
- `build_replace_patches` 从 `replace_all_in_session` 原样抽取（含长操作取消检查回调），
  手工路径行为与出参不变（模块 31 项既有测试通过）。
- `plan_replace_all_for_agent` 只读：不推进 revision、不写 overlay，仅返回正/逆补丁与受影响格。

## 9. 运行时假设
- 代理路径要求会话已打开（`xlsx_edit` 先按既有提案路径打开）；工作表保护与枢轴保护区沿用
  与手工替换一致的拒绝语义。
- 命中补丁数受 `XLSX_EDIT_MAX_CELLS`(10000) 单批预算约束，超限整批拒绝。

## 10. 疑似不变量破坏
- 不破坏「单卡/单事务」：替换补丁与单元格/结构算子一起进入 `stage_agent_proposal_tx`。
- 不破坏「拒绝回滚」：逆补丁随事务入 journal，拒绝单卡后替换整体回滚。
- `data.sort` / `data.dedupe` 仍拒绝并标 planned，不提前宣称可用。

## 11. 任务目标与范围（WP-3.1d）
1. 抽出 `build_replace_patches` 共享补丁构建，`replace_all_in_session` 改为调用。
2. 新增只读 `plan_replace_all_for_agent`（含工作表保护/枢轴保护区/预算校验）。
3. `xlsx_edit` 接入 `data.replace`，并与单元格/结构算子同一草稿事务（单卡）。
4. `xlsx_op_catalog` data 域：`data.replace` ready，`data.sort/dedupe` planned。
5. 端到端单测：`cell.set_values` + `data.replace` 同批 → 草稿生效 → 拒绝整体回滚。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ed/xlsx_session/data_ops.rs`、`src-tauri/src/ag/xlsx_edit_tools.rs`、
`src-tauri/src/ag/xlsx_ude_tools.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/**`。

## 13. 验证计划
- `cargo test --lib`（基线 992，新增 1 个 data.replace 端到端单测；模块重复 5 次稳定）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
