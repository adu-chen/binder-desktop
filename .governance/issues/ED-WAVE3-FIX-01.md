---
文档编号：ED-WAVE3-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 3 ED 模块表格列宽 DOM 同步与 Callout 行高下传 Issue Trace
上游约束：A-ED-M-T-01_编辑器技术设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/ED-WAVE3-FIX-01.json 与 ED 扩展/DocxUde 代码及测试
使用边界：仅覆盖 `OoxmlNativeAttrsExtension.ts`、`EditorExtensions.test.ts`、`docxUde/{blockAndObjectOps,state,docxUde.test}.ts`
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-WAVE3-FIX-01

## 1. 用户可见症状
1. 缩小多列表格 `colwidth` 后，DOM `<colgroup>` 与 `<table>` 宽度未同步收缩导致表格横向溢出。
2. 对 `callout` 执行 `block.format(lineHeight)` 未下传子段落，对非段落块未给出诚实诊断告警；表格列宽操作未同步全列。

## 2. 入口点
- `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts::applyTableColumnWidthsToDom` / `syncTableWrapperStyles`
- `src/docxUde/blockAndObjectOps.ts`、`src/docxUde/state.ts`

## 3. 相关规则
- `BR-ED-DATA-001`、`BR-ED-DATA-003`

## 4. 相关链路
`ED-EDIT`

## 5. 生产者块
- `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-357` 位于 `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts::applyTableColumnWidthsToDom`（本次补齐 `@GOV`）
- `src/docxUde/blockAndObjectOps.ts`、`src/docxUde/state.ts`

## 6. 消费者块
- `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts::syncTableWrapperStyles`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `applyTableColumnWidthsToDom` 仅依据已写入 DOM 的 `data-ooxml-width-pct` / `data-ooxml-col-widths-px` / `<colgroup>` 同步表格渲染样式，不修改 ProseMirror 文档或触发落盘。

## 9. 运行时假设
- 畸形表格结构计算 `TableMap.get(node)` 抛出异常时记录 debug 日志后安全跳过（消除静默 `catch`，遵守 ADU §5.5）。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；已补齐 `applyTableColumnWidthsToDom` `@GOV`、静默 `catch` 日志及新增测试 `// covers: BR-ED-DATA-003`。

## 11. 验证计划
- 前端：`npx vitest run src/components/ed/extensions/EditorExtensions.test.ts src/docxUde/docxUde.test.ts`、`npx tsc --noEmit`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ED-WAVE3-FIX-01.json` 中 `allowed_files`（7 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 ED 模块 Wave 3 独立 Issue Trace |
