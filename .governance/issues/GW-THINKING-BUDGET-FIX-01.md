---
文档编号：GW-THINKING-BUDGET-FIX-01
文档状态：A
负责模块：GW
文档职责：Wave 6 GW 模块修复：DeepSeek 思考模式 max_tokens 安全封顶与分级上限（compact/tool/standard/extended）解析及网关请求透传
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/GW-THINKING-BUDGET-FIX-01.json 与 cloud/dev-gateway/* 源码及单测
使用边界：严格限定于 cloud/dev-gateway/*，严禁触碰前端、Rust 业务或 CORE 治理文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：GW-THINKING-BUDGET-FIX-01

## 1. 用户可见症状
1. 客户端对 DeepSeek 思考模型默认透传 `max_tokens: 65536` 时，单轮 CoT 推理可能无限膨胀并阻塞 3 分钟以上。

## 2. 入口点
- `cloud/dev-gateway/model_catalog.mjs`
- `cloud/dev-gateway/providers.mjs`
- `cloud/dev-gateway/server.mjs`

## 3. 相关规则
- `BR-AG-DATA-005`（消费端网关预算封顶协同）

## 4. 相关链路
`GW-PROXY` → `AG-TURN`

## 5. 生产者块
- `cloud/dev-gateway/model_catalog.mjs`、`cloud/dev-gateway/providers.mjs`、`cloud/dev-gateway/server.mjs`

## 6. 消费者块
- `cloud/dev-gateway/providers.test.mjs` 及桌面端代理网关客户端

## 7. 路径上的空规则块
- `cloud/dev-gateway/` 为开发网关独立子包，无未分类 `@GOV` 块。

## 8. boundary 假设
- 仅在 DeepSeek 启用思考模式（`thinkingEnabled === true`）时按 `thinkingMaxOutputTokens` / `thinkingMaxOutputTiers`（或环境变量 `GW_DEEPSEEK_THINKING_MAX_TOKENS`）封顶；关闭思考或非思考模型仍原样透传请求 `max_tokens`；非法 `max_tokens_tier` 抛出 `GW_REQUEST_INVALID`。

## 9. 运行时假设
- 网关单测通过 `npm run test:gateway` 验证。

## 10. 疑似不变量破坏
- 无破坏；不影响非思考模式物理输出上限与模型视觉能力声明。

## 11. 验证计划
- `npm run test:gateway`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/GW-THINKING-BUDGET-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 GW 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 6 GW DeepSeek 思考模式分级 max_tokens 封顶 Issue Trace） |
