---
文档编号：ED-WAVE5-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 5 收口派单（ED 侧）：修复 ColumnChart 静态 HTML 尺寸保留、DocxUde 图表与目录块摘要投影（含异常可观测日志）、Markdown 表格保存/往返修复与前端回归测试
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-ED-M-T-01_编辑器技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ED-WAVE5-FIX-01.json 与 ED 源码及单测
使用边界：严格限定于 ED 管辖文件，严禁触碰 AG / DE / SYS / WS / DOC / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-WAVE5-FIX-01

## 1. 用户可见症状
1. **[P1 / F5]** `ColumnChart` 节点在导出/渲染静态 HTML 时丢失宽度/高度或样式尺寸，导致离屏与快照对比出现图表尺寸坍塌。
2. **[P1 / F3]** `DocxUde` 投影器对 `columnChart` / `toc` 块缺少摘要文本投影，且解析畸形 `entriesJson` 时存在静默 `catch`，影响模型审阅与可观测性。
3. **[P1 / F2]** Markdown 表格保存与编解码往返存在格式丢失/异常边界，缺少回归单测覆盖。

## 2. 入口点
- `src/components/ed/extensions/ColumnChart.ts`
- `src/docxUde/projector.ts`
- `src/components/ed/markdown/markdownCodec.ts`

## 3. 相关规则
- `BR-ED-DATA-003`、`BR-ED-DATA-006`

## 4. 相关链路
`ED-EDIT` → `ED-SAVE` / `ED-DOCX-UDE`

## 5. 生产者块
- `src/components/ed/extensions/ColumnChart.ts`、`src/docxUde/projector.ts`、`src/components/ed/markdown/markdownCodec.ts`

## 6. 消费者块
- `src/components/ed/extensions/EditorExtensions.test.ts`、`src/docxUde/docxUde.test.ts`、`src/services/edRuntime.test.ts`

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块；畸形 `entriesJson` 解析分支已补充 `console.debug` 可观测日志（ADU §5.5）。

## 8. boundary 假设
- `ColumnChart` 静态 HTML 序列化保持现有属性契约，仅补齐外层容器尺寸保留。
- `projectTocBlock` 在 `entriesJson` 解析失败时记录 `[ED-ED-EDIT]` 调试日志并安全回退，不阻断整篇文档投影。

## 9. 运行时假设
- 所有新增前端单测均标注单行 `// covers: BR-ED-DATA-003` 或 `// covers: BR-ED-DATA-006`，纳入测试治理基线（ED: `580 -> 584`）。

## 10. 疑似不变量破坏
- 无破坏；保持编辑器文档结构与保存路径向后兼容。

## 11. 验证计划
- `npx vitest run src/docxUde/docxUde.test.ts src/services/edRuntime.test.ts`
- `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts -t "ColumnChart"`
- `npx tsc --noEmit`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ED-WAVE5-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 ED 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 5 ED 独立 Issue Trace，含 projector.ts 静默 catch 治理与 4 处 covers 补齐） |
