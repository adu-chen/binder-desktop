---
文档编号：SYS-WAVE2-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 2 SYS 模块 F3 分页物理边界/缩放截图归一化与 F2/F4 样式修复 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE2-FIX-01.json 与 SYS 模块源码/测试治理对齐
使用边界：仅覆盖 `pageGeometry.ts`、`visualCapture.ts`、`styles.css` 与 `systemRuntime.test.ts`
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE2-FIX-01

## 1. 用户可见症状
1. 短内容封面页的分页截图因锚定 `.rm-page-gap` 整体而非 `.rm-page-gap-gutter` 物理缝隙，被截成 212px 扁条图。
2. 编辑器 78% CSS `zoom` 下 SVG `foreignObject` 截图出现右偏/裁切，且丢失单边边框与 `::before`/`::after` 装饰线。
3. 封面出版级样式被 `font: inherit` 覆盖，聊天底部回到底部按钮缺少避让空间。

## 2. 入口点
- `src/services/pageGeometry.ts::resolveDocumentPageGeometry`
- `src/services/visualCapture.ts::captureVisual`（内联样式与伪元素克隆、zoom 归一化）
- `src/styles.css`

## 3. 相关规则
- `BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/pageGeometry.ts::resolveDocumentPageGeometry`
- `src/services/visualCapture.ts`

## 6. 消费者块
- `src/services/uiAgentBridge.ts` / `AG` `ui_audit_layout` & `ui_capture_visual`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `pageGeometry.ts` 与 `visualCapture.ts` 为只读 DOM 几何与视觉采集，不修改编辑器文档状态或触发落盘（遵守 `X-FORBID-012`）。

## 9. 运行时假设
- 伪元素 `getComputedStyle(source, pseudo)` 在受限 DOM 环境抛出异常时须记录 debug 日志后安全回退，不得静默吞错（ADU §5.5）。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；已修复 `visualCapture.ts` 静默 `catch` 与 `systemRuntime.test.ts` 逗号拼行 `// covers:`。

## 11. 验证计划
- 前端：`npx vitest run src/services/systemRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE2-FIX-01.json` 中 `allowed_files`（6 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 SYS 模块 Wave 2 独立 Issue Trace |
