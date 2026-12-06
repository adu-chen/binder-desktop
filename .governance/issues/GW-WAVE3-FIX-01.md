---
文档编号：GW-WAVE3-FIX-01
文档状态：A
负责模块：GW
文档职责：Wave 3 GW（dev-gateway）A1 压缩禁用思考参数透传 Issue Trace
上游约束：A-SYS-I-P-03_云接口契约.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/GW-WAVE3-FIX-01.json 与 cloud/dev-gateway 服务端及测试
使用边界：仅覆盖 `cloud/dev-gateway/{server,providers,providers.test}.mjs`（`EXEMPTION-GW-DEV-01`）
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：GW-WAVE3-FIX-01

## 1. 用户可见症状
`dev-gateway` 未将 `X-Binder-Purpose: compaction` / `disable_thinking` 传给 `streamProvider`，且对 `deepseek-flash` 无条件发送 `thinking: { type: 'enabled' }`，导致压缩请求思考耗尽正文输出。

## 2. 入口点
- `cloud/dev-gateway/server.mjs`（`/invoke/stream` 路由）
- `cloud/dev-gateway/providers.mjs::streamProvider`

## 3. 相关规则
- `BR-ENT-STATE-001`、`BR-AG-OBS-003`

## 4. 相关链路
`CLOUD-INVOKE`

## 5. 生产者块
- `cloud/dev-gateway/server.mjs` / `providers.mjs`（Node 服务端，`EXEMPTION-GW-DEV-01` 登记豁免桌面 `@GOV` 扫描）

## 6. 消费者块
- `src-tauri/src/ent/gateway.rs`

## 7. 路径上的空规则块
- 无（`EXEMPTION-GW-DEV-01`）。

## 8. boundary 假设
- 仅在 `disable_thinking === true` 或 `purpose === 'compaction'` 时发送 `thinking: { type: 'disabled' }`，主回合推理配置不受影响。

## 9. 运行时假设
- 订阅门禁、请求校验与 `X-Binder-Request-Id` 响应头逻辑保持不变。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- Gateway：`npm run test:gateway`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/GW-WAVE3-FIX-01.json` 中 `allowed_files`（5 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 GW 模块 Wave 3 独立 Issue Trace |
