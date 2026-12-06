---
文档编号：ENT-WAVE2-FIX-01
文档状态：A
负责模块：ENT
文档职责：Wave 2 ENT 模块 F6 网关响应头 X-Binder-Request-Id 观测单测 Issue Trace
上游约束：A-SYS-I-P-03_云接口契约.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/ENT-WAVE2-FIX-01.json 与 src-tauri/src/ent/gateway.rs 测试
使用边界：仅覆盖 `src-tauri/src/ent/gateway.rs` 内联单元测试补充，不修改 ENT 生产代码
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ENT-WAVE2-FIX-01

## 1. 用户可见症状
无用户可见症状（观测回归测试补充）：验证 `gw.http_response_received` 在 200 SSE 与 503 错误响应分支均将网关返回的 UUID `X-Binder-Request-Id` 写入 `dev_log`。

## 2. 入口点
- `src-tauri/src/ent/gateway.rs::prod_auth_tests::gateway_http_response_received_records_uuid_gw_request_id_on_sse_and_error`

## 3. 相关规则
- `BR-AG-OBS-003`、`BR-ENT-STATE-001`

## 4. 相关链路
`CLOUD-INVOKE`

## 5. 生产者块
- `BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-001` 位于 `src-tauri/src/ent/gateway.rs`

## 6. 消费者块
- `dev_log` 链路追踪聚合（`scripts/dev_log.mjs`）

## 7. 路径上的空规则块
- 无（纯单元测试新增）。

## 8. boundary 假设
- 测试使用本地回环 `127.0.0.1:0` Mock HTTP 服务，不外连云端、不落地真实密钥（遵守 APC §4.3 / §9）。

## 9. 运行时假设
- 仅在 `#[cfg(test)]` 下运行，不影响生产二进制行为。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway::prod_auth_tests::gateway_http_response_received_records_uuid_gw_request_id_on_sse_and_error`
- 治理：`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ENT-WAVE2-FIX-01.json` 中 `allowed_files`（3 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 ENT 模块 Wave 2 独立 Issue Trace |
