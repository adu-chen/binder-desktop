---
文档编号：GW-RETRY-DIAG-01
文档状态：A
负责模块：GW
文档职责：Wave 8 GW 模块修复（自 ENT-GW-RETRY-DIAG-01 拆分）：将 ENOTFOUND/UND_ERR_SOCKET 等上游网络故障精确分类为 GW_UPSTREAM_NETWORK_ERR 并透传 causeCode
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/GW-RETRY-DIAG-01.json 与 cloud/dev-gateway/*
使用边界：严格限定于 cloud/dev-gateway/*，严禁触碰 Rust / 前端 / CORE 治理文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：GW-RETRY-DIAG-01

## 1. 用户可见症状
1. **[B5 / GW]** 上游遭遇 `ENOTFOUND` / `UND_ERR_SOCKET` 等 DNS/Socket 网络异常时，网关笼统返回通用流错误且未透传 `causeCode`，不利于客户端准确重试与排障。

## 2. 入口点
- `cloud/dev-gateway/providers.mjs`、`cloud/dev-gateway/server.mjs`

## 3. 相关规则
- `BR-AG-OBS-003`、`BR-ENT-GATEWAY-001`（跨模块可观测协同）

## 4. 相关链路
`GW-PROXY` → `ENT-GATEWAY`

## 5. 生产者块
- `cloud/dev-gateway/providers.mjs`、`cloud/dev-gateway/server.mjs`

## 6. 消费者块
- `cloud/dev-gateway/providers.test.mjs`、`src-tauri/src/ent/gateway.rs`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- `classifyUpstreamStreamFailure` 精确识别 DNS/Socket 网络错误码，映射为 `GW_UPSTREAM_NETWORK_ERR` 并携带 `causeCode`，不影响非网络类上游报错语义。

## 9. 运行时假设
- 网关单测通过 `npm run test:gateway` 验证（新增 1 条用例纳入 AG 前端统计基线 `250 -> 251`）。

## 10. 疑似不变量破坏
- 无破坏。

## 11. 验证计划
- `npm run test:gateway`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/GW-RETRY-DIAG-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 GW 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（从 ENT-GW-RETRY-DIAG-01 按模块拆分出 GW 侧独立 Issue Trace） |
