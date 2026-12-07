# Issue Trace: ED-XLSX-WP3-1F-CLOSEOUT-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`f30fd9cb`

## 1. 用户可见症状
1. 代理从 `xlsx_op_catalog` 读到的 `sheet.add/rename/delete` 仍标 planned，但实际上
   `invoke_action workbook.manage_sheet` 已能执行这些操作（S1 可撤销）——目录与真实能力不一致，
   代理会误以为无路可走。
2. `xlsx_edit` 对 `sheet.*` 只回笼统的 `AG_XLSX_OP_UNSUPPORTED`，未提示正确路径；
   `layout.auto_fit` 同样未说明它是前端能力。
3. `propose_workbook_ops` 与 `xlsx_edit` 并存但无弃用提示，模型容易继续用旧词汇。

## 2. 入口点
- `src-tauri/src/ag/xlsx_ude_tools.rs`（算子目录）
- `src-tauri/src/ag/xlsx_edit_tools.rs`（`split_xlsx_edit_operations` / 工具 schema）
- `src-tauri/src/ag/tool_registry.rs`（`propose_workbook_ops` 定义）
- `src-tauri/src/ag/action_providers/mod.rs`（既有 `workbook.manage_sheet`，只读确认，不修改）

## 3. 相关规则
`BR-AG-DATA-017`（可编辑 XLSX 代理读写与提案）、`BR-AG-DATA-014`（只读目录/检查）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL`（目录与工具引导）→ 既有 `workbook.manage_sheet` 动作（结构变更走独立 S1 确认）。

## 5. 生产者块
- `BR-AG-DATA-014-QUERY-AG-AG-TOOL-322/323`（目录投影，复用）
- `BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324`（`xlsx_edit` 入口，复用）

## 6. 消费者块
- `src-tauri/src/ag/tool_registry.rs`（模型可见的工具描述）

## 7. 路径上的空规则块
本轮只改目录数据与错误引导，不新增生产函数，不新增 @GOV ID。

## 8. boundary 假设
- `sheet.*` 不进入 `xlsx_edit` 草稿事务：结构变更需重写 workbook 字节并建立
  `StructureCheckpoint`（`mutate_sheet_structure` 自带提交），与「草稿预览 + DiffCard 接受后落盘」
  的模型不同；强行并入会绕过人工审阅或造成半提交。正确路径是既有 S1 动作
  `workbook.manage_sheet`（新增/重命名/删除/复制），本轮只做目录与引导对齐。
- `layout.auto_fit` 依赖画布文本测量，属前端 Ribbon 能力，代理侧不提供。

## 9. 运行时假设
- 代理工具集中 `invoke_action` 可用（tool_registry 已放行），`workbook.manage_sheet`
  以 S1ReversibleLocal 注册并支持 add/rename/delete/duplicate 别名。

## 10. 疑似不变量破坏
- 不破坏既有能力：`workbook.manage_sheet` 行为与确认语义不变（只读引用）。
- 不破坏 `xlsx_edit` 单事务契约：sheet.* 明确拒绝并引导，不静默降级为立即写。
- `propose_workbook_ops` 仅加描述性弃用提示，schema 与行为不变（向后兼容）。

## 11. 任务目标与范围（WP-3.1f）
1. 目录：`sheet.add/rename/delete` 标 ready（implementedBy: `invoke_action:workbook.manage_sheet`），
   补 `sheet.duplicate`；`layout.auto_fit` 标注为前端能力（planned / 代理不可用）。
2. `xlsx_edit`：`sheet.*` 返回 `AG_XLSX_OP_USE_ACTION` 并指向 `workbook.manage_sheet`；
   `layout.auto_fit` 返回 `AG_XLSX_OP_FRONTEND_ONLY`；schema 描述同步。
3. `propose_workbook_ops` 描述标注「兼容别名，推荐改用 xlsx_edit」。
4. 单测：新增错误码断言 + 目录 sheet/auto_fit 断言。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ag/xlsx_ude_tools.rs`、`src-tauri/src/ag/xlsx_edit_tools.rs`、
`src-tauri/src/ag/tool_registry.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/**`、`src-tauri/src/ed/**`、
`src-tauri/src/ag/action_providers/**`。

## 13. 验证计划
- `cargo test --lib`（基线 995，新增断言不增用例数）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
