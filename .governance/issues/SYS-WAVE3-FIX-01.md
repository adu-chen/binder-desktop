---
文档编号：SYS-WAVE3-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 3 SYS 模块 F1 布局体检误报校准与表格/Callout 样式兜底 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE3-FIX-01.json 与 SYS 探针/样式/测试
使用边界：仅覆盖 `layoutAuditProbe.ts`、`styles.css` 与 `systemRuntime.test.ts`
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE3-FIX-01

## 1. 用户可见症状
1. 布局体检将表格单元格正常 1.08x 紧排误报为 27+ 条 `cramped_line_height` error，Callout 容器与子段落重复双报，学术封面误报宋体回退且正文宋体按页刷屏。
2. 表格单元格长词缺少断词兜底，Callout 缺少可读默认行高。

## 2. 入口点
- `src/services/layoutAuditProbe.ts::runLayoutAudit`
- `src/styles.css`

## 3. 相关规则
- `BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/layoutAuditProbe.ts::runLayoutAudit`

## 6. 消费者块
- `src/services/uiAgentBridge.ts` / `AG` `ui_audit_layout`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `runLayoutAudit` 保持纯只读 DOM 检查，不修改编辑器状态（`X-FORBID-012`）。

## 9. 运行时假设
- 表格单元格 `< 1.0x` 压字重叠仍严格报 `error`，不弱化真实溢出/压字检出能力。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- 前端：`npx vitest run src/services/systemRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE3-FIX-01.json` 中 `allowed_files`（5 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 SYS 模块 Wave 3 独立 Issue Trace |
