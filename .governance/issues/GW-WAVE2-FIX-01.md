---
文档编号：GW-WAVE2-FIX-01
文档状态：A
负责模块：GW
文档职责：Wave 2 GW（dev-gateway）模型视觉目录校准与请求头契约测试 Issue Trace
上游约束：A-AG-M-T-01_代理技术设计.md（BR-AG-DATA-019）、A-SYS-I-P-03_云接口契约.md、ADU.md、ADP.md
直接承接：.governance/scopes/GW-WAVE2-FIX-01.json 与 cloud/dev-gateway 目录及测试
使用边界：仅覆盖 `cloud/dev-gateway/model_catalog.mjs`、`providers.test.mjs`、`subscription.test.mjs`（`EXEMPTION-GW-DEV-01`）
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：GW-WAVE2-FIX-01

## 1. 用户可见症状
`dev-gateway` 目录原先将 `deepseek-flash` 与 `deepseek-v4-pro` 声明为 `vision: true / visionSupport: 'supported'`，但实测上游不解析 `image_url`，导致客户端误发图片附件或误触发视觉自检。

## 2. 入口点
- `cloud/dev-gateway/model_catalog.mjs::MODEL_CATALOG`
- `cloud/dev-gateway/providers.test.mjs`、`cloud/dev-gateway/subscription.test.mjs`

## 3. 相关规则
- `BR-AG-DATA-019`、`BR-AG-OBS-003`

## 4. 相关链路
`AG-MODEL-CATALOG`、`CLOUD-INVOKE`

## 5. 生产者块
- `cloud/dev-gateway/model_catalog.mjs`（L3 云端动态目录真值源，通过 `GET /models` 下发）

## 6. 消费者块
- `BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-001` 位于 `src-tauri/src/ent/gateway.rs`
- `BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-003` 位于 `src-tauri/src/ag/vision_tools.rs`

## 7. 路径上的空规则块
- 无（`cloud/dev-gateway/**` 经 `EXEMPTION-GW-DEV-01` 登记豁免桌面运行时 `@GOV` 扫描，测试由 `npm run test:gateway` 覆盖）。

## 8. boundary 假设
- L3 目录作为初始能力真值源诚实声明 `vision: false / visionSupport: 'unsupported'`，不阻碍 L1 用户覆写与 L2 主动探针覆盖，符合 `BR-AG-DATA-019`。

## 9. 运行时假设
- 所有 `/invoke/stream` 响应分支（含 400/401/503）均返回唯一 UUID `X-Binder-Request-Id` 与 CORS 暴露头。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；将视觉不支持收敛至 L3 目录真值，正配合 AG 侧移除 `vision_tools.rs` 的 provider 硬编码。

## 11. 验证计划
- Gateway：`npm run test:gateway`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/GW-WAVE2-FIX-01.json` 中 `allowed_files`（5 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 GW 模块 Wave 2 独立 Issue Trace |
