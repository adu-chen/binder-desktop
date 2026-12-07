---
文档编号：ENT-RETRY-DIAG-01
文档状态：A
负责模块：ENT
文档职责：Wave 8 ENT 模块修复（自 ENT-GW-RETRY-DIAG-01 拆分）：按 (turn_id, round_index, purpose) 真实递增 X-Binder-Attempt 并在 gw.provider_error 透传 causeCode 与 category=network
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ENT-RETRY-DIAG-01.json 与 src-tauri/src/ent/gateway.rs
使用边界：严格限定于 src-tauri/src/ent/gateway.rs，严禁触碰 GW / AG / SYS / ED / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ENT-RETRY-DIAG-01

## 1. 用户可见症状
1. **[B5 / ENT]** 同一 `(turn_id, round_index, purpose)` 重试时 `X-Binder-Attempt` 未真实递增，且 `gw.provider_error` 未透传上游网络故障的 `causeCode` 与 `category=network`。

## 2. 入口点
- `src-tauri/src/ent/gateway.rs`

## 3. 相关规则
- `BR-AG-OBS-003`

## 4. 相关链路
`ENT-GATEWAY` → `AG-TURN`

## 5. 生产者块
- `src-tauri/src/ent/gateway.rs`

## 6. 消费者块
- `src-tauri/src/ent/gateway.rs` 内联单元测试与观测日志消费者

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `X-Binder-Attempt` 按 `(turn_id, round_index, purpose)` 维度严格递增；`gw.provider_error` 在网络错误场景透传 `causeCode` 与 `category=network`。

## 9. 运行时假设
- 通过 `cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway` 验证。

## 10. 疑似不变量破坏
- 无破坏；保持现有鉴权、重试与观测事件结构向后兼容。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ENT-RETRY-DIAG-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 ENT 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（从 ENT-GW-RETRY-DIAG-01 按模块拆分出 ENT 侧独立 Issue Trace） |
