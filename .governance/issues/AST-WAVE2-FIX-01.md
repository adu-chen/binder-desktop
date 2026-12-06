---
文档编号：AST-WAVE2-FIX-01
文档状态：A
负责模块：AST
文档职责：Wave 2 AST 模块 F6 memory.bundle_assembled traceId 透传与 @GOV 主责对齐 Issue Trace
上游约束：A-AST-M-T-01_记忆协同技术设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/AST-WAVE2-FIX-01.json 与 src-tauri/src/ast/supply.rs
使用边界：仅覆盖 `src-tauri/src/ast/supply.rs` 的 traceId 透传与 `@GOV` 主责修复
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AST-WAVE2-FIX-01

## 1. 用户可见症状
无直接用户可见症状（观测治理修复）：`memory.bundle_assembled` 埋点原先固定传 `None` 导致回合内日志 `traceId: null`；同时新增 `supply_with_trace` 造成 `BR-AST-DATA-002` 重复主责块。

## 2. 入口点
- `src-tauri/src/ast/supply.rs::supply_with_trace`（及薄包装 `supply`）

## 3. 相关规则
- `BR-AST-DATA-002`

## 4. 相关链路
`AST-MEMORY`

## 5. 生产者块
- `BR-AST-DATA-002-QUERY-AST-AST-MEMORY-001` 位于 `src-tauri/src/ast/supply.rs`（收敛到逻辑主体 `supply_with_trace`，`supply` 作为薄包装不重复声明主责）

## 6. 消费者块
- `AG` 回合记忆装配调用方（`src-tauri/src/ag/turn_runtime.rs` 等）

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `supply_with_trace` 只读查询当前 workspace 的 active 记忆条目并按优先级稳定排序，无记忆返回空集；`supply` 为情况二薄包装，由 `supply_with_trace` 的 `@GOV` 覆盖（ADU §4.5）。

## 9. 运行时假设
- `trace_id`/`session_id` 为 `None` 时自动由 `dev_log::with_active_trace` 回填，不改变查询语义与返回排序。

## 10. 疑似不变量破坏
- 审计发现重复主责块（`-001` 与 `-005` 同挂 `BR-AST-DATA-002`），本次治理将 `-001` 收敛至 `supply_with_trace` 并移除重复块 `-005`，恢复单主责不变量。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ast::`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AST-WAVE2-FIX-01.json` 中 `allowed_files`（3 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 AST 模块 Wave 2 独立 Issue Trace |
