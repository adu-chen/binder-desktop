---
文档编号：SYS-WAVE6-AUDIT-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 6 SYS 布局审计探针 F2 表格 8px 微溢出容差、表级溢出子格去重与表元短文本孤行豁免 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE6-AUDIT-FIX-01.json 与 `layoutAuditProbe.ts` / `systemRuntime.test.ts`
使用边界：仅覆盖 `src/services/layoutAuditProbe.ts`、`src/services/systemRuntime.test.ts` 及本单 2 个治理文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE6-AUDIT-FIX-01

## 1. 用户可见症状
1. 表格因边框/亚像素舍入产生的 `6px` 微小差异（`clientWidth=602, scrollWidth=608`）超过原 `2px` 阈值，且 `table` 与表内 16 个 `[data-block-id]` 单元格同时上报，被放大为 17 条 `horizontal_overflow` 警告，诱发 Agent 强行修改 `colwidth`。
2. 位于页尾表格单元格内的 6 字短文本段落（如 `b_tbl_E6D5E3F1_p_3_3_0`）被误报为 `orphan_line`。

## 2. 入口点
- `src/services/layoutAuditProbe.ts::runLayoutAudit`

## 3. 相关规则
- `BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/layoutAuditProbe.ts`

## 6. 消费者块
- `AG` `ui_audit_layout`（L2 布局体检）与 `SM-AG-05` 视觉自检状态机

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- 探针仍保持纯只读 DOM 采集（`X-FORBID-012`）；普通块级元素 `horizontal_overflow` 容差仍保持 `2px`；父表未溢出时的单格真实超宽（`>8px`）仍精确上报；非封面、非表格单元格内的正文页尾孤行检测不弱化。

## 9. 运行时假设
- `querySelectorAll` 按 DOM 前序遍历，父 `<table>` 必先于表内 `<td>`/`<th>`/`<p>` 扫描，故 `overflowingTables` 集合可确定性去重同表子单元格的同源溢出。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- TypeScript：`npx tsc --noEmit`
- 前端 `SYS` 全套：`npx vitest run src/services/systemRuntime.test.ts src/store/systemState.test.ts src/components/shell/ShellComponents.test.tsx`
- 治理审计：`npm run governance:audit`、`node scripts/test_governance.mjs audit`
- 共享基线收口：`scripts/test_governance.test.mjs` 的 `SYS` 用例基线（+1）留待 `CORE/GOV` 随各模块拆分提交后统一校准。

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE6-AUDIT-FIX-01.json`（4 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止（含 `scripts/test_governance.test.mjs` 与 `ED/DOC/AG/DE/GW` 业务文件）。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单并完成 Wave 6 SYS 布局探针 F2 表格容差/去重与表元孤行豁免 |
