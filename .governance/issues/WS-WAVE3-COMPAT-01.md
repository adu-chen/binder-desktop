---
文档编号：WS-WAVE3-COMPAT-01
文档状态：A
负责模块：WS
文档职责：配合 AG PersistedChatMessage 新增持久化字段同步 WS 测试夹具 Issue Trace
上游约束：A-AG-M-T-01_代理技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/WS-WAVE3-COMPAT-01.json 与 src-tauri/src/workspace/routes.rs 测试夹具
使用边界：仅补全 `src-tauri/src/workspace/routes.rs` 内联单元测试中的 `PersistedChatMessage` 字面量默认值，不修改 WS 生产代码
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：WS-WAVE3-COMPAT-01

## 1. 用户可见症状
无用户可见症状（编译兼容）：`ag::history::PersistedChatMessage` 补齐 `usage`/`started_at`/`completed_at`/`internal_continuation` 四个可选字段后，`workspace/routes.rs` 内联单测字面量需同步补全默认值。

## 2. 入口点
- `src-tauri/src/workspace/routes.rs`（`#[cfg(test)]` 构造 `AgentTurnPayload` 处）

## 3. 相关规则
- `BR-AG-PERSIST-001`

## 4. 相关链路
`AG-TURN`

## 5. 生产者块
- `src-tauri/src/ag/history.rs::PersistedChatMessage`

## 6. 消费者块
- `src-tauri/src/workspace/routes.rs`（测试夹具）

## 7. 路径上的空规则块
- 无（测试代码）。

## 8. boundary 假设
- 仅修改 `#[cfg(test)]` 测试夹具，不改变任何 WS 生产行为。

## 9. 运行时假设
- 无运行时影响。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib workspace::routes::`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/WS-WAVE3-COMPAT-01.json` 中 `allowed_files`（3 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 WS 测试夹具兼容 Issue Trace |
