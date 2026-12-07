---
文档编号：ENT-WAVE6-TIER-CONTRACT-01
文档状态：A
负责模块：ENT
文档职责：Wave 6 清源审计 W-3 闭合——`ent/gateway.rs` 显式透传 `max_tokens_tier` 与 `X-Binder-Max-Tokens-Tier` 对齐 GW/AG 16384/8192 双层封顶契约 Issue Trace
上游约束：A-ENT-I-P-01_商业化与网关客户端契约.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ENT-WAVE6-TIER-CONTRACT-01.json 与 `src-tauri/src/ent/gateway.rs`
使用边界：仅覆盖 `src-tauri/src/ent/gateway.rs` 与本单 2 个治理文件，不触及 `ag/` 或 `cloud/dev-gateway/`
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ENT-WAVE6-TIER-CONTRACT-01

## 1. 用户可见症状
1. 清源审计 [W-3]：`GW-THINKING-BUDGET-FIX-01`（`f828b3f5`）在网关侧新增 `max_tokens_tier`（`compact`/`tool`/`standard`/`extended`），但 `src-tauri/` 侧为 0 生产调用方，导致客户端与网关的预算分层契约处于隐式回退状态。

## 2. 入口点
- `src-tauri/src/ent/gateway.rs::stream_round_with_options`

## 3. 相关规则
- `BR-ENT-STATE-001`

## 4. 相关链路
`AG-TURN` → `ENT` Gateway Client → `GW` `/invoke/stream`

## 5. 生产者块
- `src-tauri/src/ent/gateway.rs`

## 6. 消费者块
- `cloud/dev-gateway/server.mjs`、`cloud/dev-gateway/providers.mjs`（`resolveUpstreamMaxTokens`）

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `infer_gateway_max_tokens_tier` 将 `compaction` 或 `output_limit <= 8_192` 映射为 `"compact"`，其余主回合映射为 `"standard"`，与 `AG`（`2734bd38` `16384/8192`）和 `GW`（`f828b3f5`）严格对齐，永不隐式升级为 `"extended"` 绕过思考模式封顶护栏。
- 不修改 `GatewayRoundOptions` 字段签名，零破坏 `ag/` 调用方。

## 9. 运行时假设
- 同时通过 JSON 请求体字段 `max_tokens_tier` 与 HTTP 头 `X-Binder-Max-Tokens-Tier` 透传，网关两端均可读取且校验通过。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway::`
- `npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ENT-WAVE6-TIER-CONTRACT-01.json`（3 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 闭合 W-3：`ent/gateway.rs` 显式透传 `max_tokens_tier` 与 `X-Binder-Max-Tokens-Tier` 并补单测 |
