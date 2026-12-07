# Issue Trace: ED-XLSX-WP3-1C-PAGESETUP-ACCEPT-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`70b0e694`

## 1. 用户可见症状
1. 代理无法通过 `xlsx_edit` 设置打印页面（方向/纸张/页边距/缩放/打印区域）：
   `page.set_setup` 被明确拒绝，只能让用户手工在 Ribbon 里改。
2. 页面设置的 OOXML 归一化（页边距标准值、纸张代码、scale/fit 继承）只存在于
   `commit_layout_update` 内部；若在工具层另写一份，会与手工路径产生两份漂移真源。
3. 结构类提案缺一条「接受 → 保存 → 磁盘 OOXML 生效」的端到端自动化证据。

## 2. 入口点
- `src-tauri/src/ag/xlsx_edit_tools.rs::compile_structural_operations`
- `src-tauri/src/ed/xlsx_session/layout_structure.rs::commit_layout_update`
- `src-tauri/src/doc/native_xlsx/types.rs::XlsxPageSetup`

## 3. 相关规则
`BR-AG-DATA-017`（可编辑 XLSX 代理读写与提案）、`BR-ED-DATA-011`（会话草稿事务）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL → DE-XLSX → ED-EDIT`（页面设置随同一草稿事务进入 LayoutDelta；接受后保存写回 OOXML）。

## 5. 生产者块
- `BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324`（`xlsx_edit` 入口，复用）
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306/307` 相邻的 `commit_layout_update`（消费，改为调用共享归一化）

## 6. 消费者块
- `src-tauri/src/doc/native_xlsx/types.rs::XlsxPageSetup::normalized_with_base`（新增共享真源）

## 7. 路径上的空规则块
`normalized_with_base` 为纯函数，由既有页面设置 EFFECT/QUERY 块覆盖，不新增 @GOV ID。

## 8. boundary 假设
- 归一化语义从 `commit_layout_update` 原样抽取：手工路径与代理路径共用同一函数，
  `does_not=divergeFromManualLayoutSemantics`。
- `page.set_setup` 通过 `LayoutDelta.page_setup`（before/after）进入同一草稿事务，
  拒绝单卡后页面设置回滚；接受后保存才写盘。

## 9. 运行时假设
- `caller_context=xlsx_edit`：before 取会话权威快照；无会话时按既有提案路径打开。
- 纸张代码/页边距标准值由 `xlsx_styles::{page_setup_paper_code, default_page_margins}` 提供。

## 10. 疑似不变量破坏
- 不破坏手工页面设置：`commit_layout_update` 行为与归一出参完全一致（代码原样搬移）。
- 不破坏「单卡/单事务」：页面设置与单元格补丁共用同一 `stage_agent_proposal_tx`。
- `data.*` / `sheet.*` / `layout.auto_fit` 仍拒绝并标 planned，不提前宣称可用。

## 11. 任务目标与范围（WP-3.1c）
1. 抽出 `XlsxPageSetup::normalized_with_base` 共享归一化，`commit_layout_update` 改为调用。
2. `xlsx_edit` 支持 `page.set_setup`（同一草稿事务 + 单卡）。
3. `xlsx_op_catalog` 的 page 域标 ready（implementedBy: xlsx_edit）；data/sheet/auto_fit 仍 planned。
4. 端到端单测：`xlsx_edit`（数据 + 页面设置）→ 草稿生效 → 接受 → 保存 → 磁盘 OOXML 页面设置生效。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/doc/native_xlsx/types.rs`、`src-tauri/src/ed/xlsx_session/layout_structure.rs`、
`src-tauri/src/ag/xlsx_edit_tools.rs`、`src-tauri/src/ag/xlsx_ude_tools.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/native_xlsx/` 其余文件。

## 13. 验证计划
- `cargo test --lib`（基线 991，新增 1 个页面设置接受保存端到端单测）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
