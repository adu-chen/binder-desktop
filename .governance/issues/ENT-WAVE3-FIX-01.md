---
文档编号：ENT-WAVE3-FIX-01
文档状态：A
负责模块：ENT
文档职责：Wave 3 ENT 模块网关请求选项透传（purpose/disable_thinking）Issue Trace
上游约束：A-SYS-I-P-03_云接口契约.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/ENT-WAVE3-FIX-01.json 与 src-tauri/src/ent/gateway.rs
使用边界：仅覆盖 `src-tauri/src/ent/gateway.rs` 的 `GatewayRoundOptions` / `stream_round_with_options` 及单测
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ENT-WAVE3-FIX-01

## 1. 用户可见症状
L2 压缩调用通过网关发出时未透传 `purpose="compaction"` 与 `disable_thinking=true`，导致上游深度思考模型消耗完压缩输出预算。

## 2. 入口点
- `src-tauri/src/ent/gateway.rs::stream_round_with_options`（薄包装 `stream_round_with_session_and_budget`）

## 3. 相关规则
- `BR-ENT-STATE-001`、`BR-ENT-VERIFY-001`、`BR-AG-OBS-003`

## 4. 相关链路
`CLOUD-INVOKE`

## 5. 生产者块
- `BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-004` 位于 `src-tauri/src/ent/gateway.rs::stream_round_with_options`（本次补齐 `@GOV`）

## 6. 消费者块
- `src-tauri/src/ag/turn_core_adapter.rs`、`cloud/dev-gateway/server.mjs`

## 7. 路径上的空规则块
- `stream_round_with_session_and_budget` 为情况二薄包装，由 `stream_round_with_options` 的 `@GOV` 覆盖（ADU §4.5）。

## 8. boundary 假设
- `stream_round_with_options` 仍严格经过订阅令牌校验与网关代理（不绕过 `CLOUD-GATE`，不落地密钥，遵守 `X-SEQ-001` 与 APC §4.3）。

## 9. 运行时假设
- 仅当 `options.disable_thinking == true` 或 `purpose == "compaction"` 时向请求体写入 `disable_thinking: true`，不影响常规主对话回合。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；已补齐 `stream_round_with_options` `@GOV` 与单测 `// covers: BR-ENT-STATE-001`。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway::`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ENT-WAVE3-FIX-01.json` 中 `allowed_files`（3 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 ENT 模块 Wave 3 独立 Issue Trace |
