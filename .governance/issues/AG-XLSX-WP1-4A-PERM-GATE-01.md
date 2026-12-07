---
文档编号：AG-XLSX-WP1-4A-PERM-GATE-01
文档状态：A
负责模块：AG
文档职责：XLSX Phase 1 零冲突前置单（WP-1.4a）——ActionPolicyEngine 补齐 Collaborative/Autonomous 权限档位门禁与 workbook.* ExplicitEditTargetSet 校验
上游约束：A-AG-M-T-01、A-AG-M-S-01、A-SYS-I-P-05、XLSX 全栈升级总方案 v1.2
直接承接：.governance/scopes/AG-XLSX-WP1-4A-PERM-GATE-01.json 与 policy_engine.rs、action_meta_tools.rs、turn_loop_batch.rs
使用边界：仅触碰上述 3 个 AG Rust 文件与本单 2 个治理文件，与 Excel 专项组 WP-1.1/1.2/1.3a 零文件重叠
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-XLSX-WP1-4A-PERM-GATE-01

## 1. 用户可见症状
1. 处于 `协作 (Collaborative)` 权限档位时，新建 `.docx` 通过 `plan_workspace_operation` 会弹出独立权限确认卡，但新建 `.xlsx` / `.pptx` 经 `invoke_action("doc.create_xlsx" / "doc.create_pptx")` 直接落盘，无任何权限申请卡。
2. `workbook.set_layout` / `workbook.set_merge` / `workbook.mutate_grid` / `workbook.manage_sheet` / `workbook.data_ops` 经 `invoke_action` 执行时未校验 `ExplicitEditTargetSet`，且 `Readonly` 档位下 `ActionPolicyEngine` 未显式拦截非 `S0` 动作。

## 2. 入口点
- `src-tauri/src/ag/policy_engine.rs::evaluate_action_policy`
- `src-tauri/src/ag/action_meta_tools.rs::exec_invoke_action`
- `src-tauri/src/ag/turn_loop_batch.rs`（`InvokeActionRuntime` 构造）

## 3. 相关规则
- `BR-AG-VERIFY-003`、`BR-AG-STATE-007`、`BR-AG-DATA-018`、`BR-AG-DATA-014`

## 4. 相关链路
`AG-ACTION-ENGINE` → `AG-TOOL`

## 5. 生产者块
- `src-tauri/src/ag/policy_engine.rs`、`src-tauri/src/ag/action_meta_tools.rs`、`src-tauri/src/ag/turn_loop_batch.rs`

## 6. 消费者块
- `AG` 回合循环 `invoke_action` 调度、`SM-AG-02` 策略分支、`DecisionRequest` 确认卡流转

## 7. 路径上的空规则块
- 无未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- 仅对文件创建类 S1 动作（`doc.create_xlsx` / `doc.create_pptx`）在 `Collaborative` 档位升格停泊 `ParkedForDecision { escalation_from_s1: true }`，用户确认后经同回合 `decision_receipt_ids` 放行；`Autonomous` 档位非冲突新建保持直通；`Readonly` 档位拒绝全部非 `S0` 动作；`workbook.*` 写动作须命中 `ExplicitEditTargetSet` 或活跃文档。

## 9. 运行时假设
- `doc.create_xlsx` 成功创建后仍由 `turn_loop_batch.rs` 自动纳入本回合 `ExplicitEditTargetSet`，保证后续合法编辑授权连贯。

## 10. 疑似不变量破坏
- 无。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::policy_engine::`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::action_meta_tools::`
- `npm run governance:audit`

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单启动 WP-1.4a 零冲突前置项：协作权限确认门禁与 workbook 写动作目标集校验 |
