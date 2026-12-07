# Issue Trace: ED-XLSX-WP3-1E-SORT-DEDUPE-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`ceb00b5d`

## 1. 用户可见症状
1. 代理仍不能通过 `xlsx_edit` 排序或去重：`data.sort` / `data.dedupe` 被明确拒绝，
   只能让用户手工点「自定义排序」或「删除重复项」。
2. 排序/去重的补丁构建（行移动、样式跟随、公式引用位移、尾部清空、逆操作）耦在
   `sort_range_in_session` / `remove_duplicates_in_session` 内部；代理路径若另写一份，
   会与手工路径产生两份漂移真源。
3. `xlsx_op_catalog` 的 `data.sort` / `data.dedupe` 仍标 planned。

## 2. 入口点
- `src-tauri/src/ed/xlsx_session/data_ops.rs::sort_range_in_session` / `remove_duplicates_in_session`
- `src-tauri/src/ag/xlsx_edit_tools.rs::compile_structural_operations` / `split_xlsx_edit_operations`
- `src-tauri/src/ag/xlsx_ude_tools.rs`（算子目录）

## 3. 相关规则
`BR-AG-DATA-017`（可编辑 XLSX 代理读写与提案）、`BR-ED-DATA-011`（会话草稿事务）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL → DE-XLSX → ED-EDIT`（排序/去重补丁与单元格/结构算子进入同一草稿事务）。

## 5. 生产者块
- `BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324`（`xlsx_edit` 入口，复用）
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-332`（`remove_duplicates_in_session`，改为调用共享构建）
- 排序函数既有 EFFECT 块（`sort_range_in_session`，改为调用共享构建）

## 6. 消费者块
- `compute_sort_order` / `build_sort_patches` / `plan_sort_for_agent`（新增）
- `plan_dedupe_rows` / `build_dedupe_patches` / `plan_dedupe_for_agent`（新增）

## 7. 路径上的空规则块
新函数为纯/只读工具，由既有 `BR-ED-DATA-011` EFFECT 块覆盖，不新增 @GOV ID。

## 8. boundary 假设
- `compute_sort_order` / `build_sort_patches` 从 `sort_range_in_session` 原样抽取
  （含长操作取消检查回调），手工路径行为与出参不变。
- `plan_dedupe_rows` / `build_dedupe_patches` 从 `remove_duplicates_in_session` 原样抽取；
  手工路径的 `removed`/`kept`/`touched` 语义不变（模块 31 项既有测试通过）。
- 只读 planner 不推进 revision、不写 overlay；校验口径（保护/枢轴/合并区/上限/版本）与手工一致。

## 9. 运行时假设
- 代理路径要求会话已打开（`xlsx_edit` 先按既有提案路径打开）。
- 排序键使用 `colOffset`（相对选区起始列）与 `ascending`，`hasHeader` 默认 false；
  排序/去重展开补丁受 10000 格单批预算约束，超限/无变化整批拒绝（`*_NOOP`）。

## 10. 疑似不变量破坏
- 不破坏「单卡/单事务」：排序/去重补丁与单元格/结构算子进入同一 `stage_agent_proposal_tx`。
- 不破坏「拒绝回滚」：逆补丁（含行移动与尾部清空）随事务入 journal，拒绝单卡后整体回滚。
- 同一 sheet 一次批次只允许一个数据算子，避免两个基于前态的补丁互相覆盖。

## 11. 任务目标与范围（WP-3.1e）
1. 抽出排序共享次序/补丁构建，`sort_range_in_session` 改为调用。
2. 抽出重复行判定/补丁构建，`remove_duplicates_in_session` 改为调用。
3. 新增只读 `plan_sort_for_agent` / `plan_dedupe_for_agent`。
4. `xlsx_edit` 接入 `data.sort` / `data.dedupe`，同一草稿事务（单卡）。
5. `xlsx_op_catalog` data 域全部 ready。
6. 端到端单测：排序降序上移 + 拒绝还原；重复行删除 + 尾部清空 + 拒绝还原。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ed/xlsx_session/data_ops.rs`、`src-tauri/src/ag/xlsx_edit_tools.rs`、
`src-tauri/src/ag/xlsx_ude_tools.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/**`。

## 13. 验证计划
- `cargo test --lib`（基线 993，新增 2 个端到端单测）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
