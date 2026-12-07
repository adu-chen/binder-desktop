# Issue Trace: ED-XLSX-WP3-1B-2-STRUCT-OPS-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`0445a797`

## 1. 用户可见症状
1. `xlsx_edit` 只能改单元格与样式；合并单元格、冻结/隐藏/列宽行高、筛选区、图表、条件格式、
   数据验证仍无法由代理一次提交，只能分别找旧动作或让用户手工做。
2. `xlsx_op_catalog` 中 merge/layout/filter/chart/cf/dv 仍标 planned，代理无从得知这些能力
   已可执行（或即将可执行）。
3. 结构类修改无法与同一次数据修改合并为同一张 DiffCard / 同一事务，用户审阅与撤销被拆碎。

## 2. 入口点
- `src-tauri/src/ag/xlsx_edit_tools.rs::exec_xlsx_edit_with_trace` / `split_xlsx_edit_operations`
- `src-tauri/src/ed/xlsx_session/tx_journal.rs::stage_draft_transaction`（支持 MergeDelta/LayoutDelta）
- `src-tauri/src/ag/xlsx_ude_tools.rs`（算子目录）

## 3. 相关规则
`BR-AG-DATA-017`（可编辑 XLSX 代理读写与提案）、`BR-ED-DATA-011`（会话草稿事务）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL → DE-XLSX → ED-EDIT`（同一提案事务内混排单元格、合并与布局增量）。

## 5. 生产者块
- `BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324`（`xlsx_edit` 入口，复用并扩展）
- `src-tauri/src/ed/xlsx_session/tx_journal.rs` 既有 `stage_draft_transaction` 块（消费，不改语义）

## 6. 消费者块
- `src-tauri/src/ag/turn_tool_dispatch.rs`（既有 `xlsx_edit` 派发臂不变）

## 7. 路径上的空规则块
结构算子编译为纯逻辑（`compile_structural_operations`），由 AG-TOOL-324 覆盖；
目录投影沿用 `BR-AG-DATA-014-QUERY-AG-AG-TOOL-322/323`。

## 8. boundary 假设
- 结构算子编译只读会话快照生成 `before`，`after` 为算子叠加结果，交
  `stage_draft_transaction` 在同一事务内物化；`effect=memory`，不写盘。
- `merge.set` 与既有 `commit_merge_cells` 同语义：先移除与目标矩形重叠的既有合并区。
- `layout.*` / `filter.set_range` 与 `commit_layout_update` 同语义：只写增量字段。

## 9. 运行时假设
- 结构类算子需要读取当前权威快照；无会话时按既有提案路径 `open_or_get_session`（不写盘）。
- 预算沿用单批 ≤500 算子；图表/条件格式/数据验证按对象整体替换，不按格展开。

## 10. 疑似不变量破坏
- 不破坏单卡/单事务：单元格补丁 + MergeDelta + LayoutDelta 一起进入同一 `stage_agent_proposal_tx`。
- 不破坏拒绝语义：拒绝单卡后结构/对象/布局整体回滚（由 journal 的 before 恢复）。
- `page.set_setup` 与 `data.*` 明确拒绝（`AG_XLSX_OP_UNSUPPORTED`），目录仍标 planned。

## 11. 任务目标与范围（WP-3.1b-2）
1. `xlsx_edit` 支持 `merge.set`、`layout.set_dimensions`、`layout.freeze`、`layout.hide`、
   `filter.set_range`、`chart.upsert/delete`、`cf.upsert/delete`、`validation.upsert/delete`，
   与单元格/样式算子同一草稿事务、同一张 DiffCard。
2. 编译 `MergeDelta` / `LayoutDelta`（before 取会话快照，after 为算子叠加）。
3. `xlsx_op_catalog` 对应域标 ready（implementedBy: xlsx_edit）；sheet.* / layout.auto_fit /
   page.set_setup / data.* 仍 planned。
4. 端到端单测：一次 `xlsx_edit` 混合 8 类算子 → 草稿态生效 → 拒绝后结构/对象整体回滚。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ag/xlsx_edit_tools.rs`、`src-tauri/src/ag/xlsx_ude_tools.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/**`、`src-tauri/src/ed/**`。

## 13. 验证计划
- `cargo test --lib`（基线 990，新增 1 个结构算子端到端单测）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
