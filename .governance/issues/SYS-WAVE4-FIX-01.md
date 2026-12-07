---
文档编号：SYS-WAVE4-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 4 SYS 模块 F1 UDE stage 版本递增对齐与 F3 封面孤行/字体误报清零 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE4-FIX-01.json 与 SYS 桥接/探针/单测
使用边界：仅覆盖 `src/services/uiAgentBridge.ts`、`src/services/layoutAuditProbe.ts`、`src/services/systemRuntime.test.ts`
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE4-FIX-01

## 1. 用户可见症状
1. `docx_ude_stage` 正式提交后回传的 `postEditRevision` 与 `liveRevision + 1` 未严格对齐。
2. 封面页内短日期段落被误报 `orphan_line`，封面节点被误报 `default_songti_fallback`。

## 2. 入口点
- `src/services/uiAgentBridge.ts`（`docx_ude_stage` 桥接回执）
- `src/services/layoutAuditProbe.ts::runLayoutAudit`

## 3. 相关规则
- `BR-SYS-STATE-009`、`BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/uiAgentBridge.ts`、`src/services/layoutAuditProbe.ts`

## 6. 消费者块
- `AG` `docx_edit` 与 `ui_audit_layout`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `dryRun=true` 保持 `liveRevision` 不递增；`layoutAuditProbe` 仍为纯只读 DOM 检查（`X-FORBID-012`）。

## 9. 运行时假设
- 豁免仅作用于封面页（`.ed-cover-page`），正文孤行与宋体回退检测不弱化。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- 前端：`npx vitest run src/services/systemRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE4-FIX-01.json`（5 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 按 ADU §6.2 补建 SYS 模块 Wave 4 独立 Issue Trace |
