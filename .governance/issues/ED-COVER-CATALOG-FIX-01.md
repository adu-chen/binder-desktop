---
文档编号：ED-COVER-CATALOG-FIX-01
文档状态：A
负责模块：ED
文档职责：封面副标题 object.update 画布刷新修复 + 清源 v2（columnChart 目录真源、封面行样式单一真源、object.update 快照清理与 native_docx 死代码清零）Issue Trace
上游约束：A-ED-M-T-01_编辑器技术设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/ED-COVER-CATALOG-FIX-01.json 与 ED/DOC 代码及测试
使用边界：仅覆盖 ED/DOC 自有文件（CoverPage.ts、EditorExtensions.test.ts、docxUde/{blockAndObjectOps,catalogRegistry,ude_op_catalog.json,docxUde.test}、docxEngine/docxToPmJson.ts、src-tauri/src/doc/native_docx.rs），严禁触碰 src-tauri/src/ag/ 与 src/styles.css
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-COVER-CATALOG-FIX-01

## 1. 用户可见症状
1. **[P0 封面副标题未刷新]** 复合 `ude_batch` 对自建 `coverPage` 执行 `object.update(subtitle)` 后，画布 DOM 未刷新且封面行不可编辑（`blockAndObjectOps.ts` 构造 `coverLine` 遗漏 `editable: true` / `presentation` 并误传 `role`/`tag`，`CoverLine.addNodeView` 缺少 `update()`）。
2. **[P1 / W-1]** `ude_op_catalog.json` 中 `columnChart` 缺少 `chartType: "column"` 与 `specNotes.columnChart`（易致模型将 `color` 误放顶层）。
3. **[P1 / W-2]** 封面默认行样式在 `CoverPage.ts`、`blockAndObjectOps.ts`、`docxToPmJson.ts` 三处重复拷贝。
4. **[P1 / W-3]** `object.update` 通用分支（`shape`/`callout`/`tocBlock`）仅清空 `ooxmlOriginalXml` 未清空 `ooxmlNativeSnapshot`。
5. **[P2 / L-5]** `src-tauri/src/doc/native_docx.rs` 存在 4 处编译器 `dead_code` / `unused_imports` 告警。

## 2. 入口点
- `src/components/ed/extensions/CoverPage.ts::COVER_LINE_PRESENTATIONS` / `CoverLine.addNodeView`
- `src/docxUde/blockAndObjectOps.ts::buildBlockNodeFromSpec` / `applySingleBlockOrObjectOperation`
- `src/docxUde/ude_op_catalog.json` / `src/docxUde/catalogRegistry.ts`
- `src/docxEngine/docxToPmJson.ts`
- `src-tauri/src/doc/native_docx.rs`

## 3. 相关规则
- `BR-ED-DATA-001`、`BR-DOC-DATA-002`、`BR-AG-DATA-018`

## 4. 相关链路
`ED-EDIT`、`DOC-CONVERT`

## 5. 生产者块
- `CoverPage.ts::COVER_LINE_PRESENTATIONS`（单一封面行样式真源）与 `CoverLine.addNodeView().update`
- `blockAndObjectOps.ts`（合法 `CoverLine` 属性构造 + `object.update` 清空 `ooxmlNativeSnapshot`）
- `ude_op_catalog.json` / `catalogRegistry.ts`（`columnChart` `chartType` + `specNotes`）

## 6. 消费者块
- `docxToPmJson.ts`、`pmToDocxPatch.ts`、活跃 TipTap `Editor`、`docx_op_catalog`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `COVER_LINE_PRESENTATIONS` 仅导出纯常量数据，不引入任何循环依赖；
- `object.update` 清除 `ooxmlNativeSnapshot = null` 仅在调用方未显式传入 `ooxmlNativeSnapshot` 时生效；
- `native_docx.rs` 清理项均为零引用的 `#[cfg(test)]` 遗留死代码，不影响任何对外接口或既有测试。

## 9. 运行时假设
- 活跃编辑器中 `CoverLine` 的 `NodeView.update` 在 `presentation` 变化时返回 `false` 交由 ProseMirror 重建 DOM，仅文本/可编辑态变化时原地刷新 `contentDOM`。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- 前端：`npx vitest run src/docxUde/docxUde.test.ts src/components/ed/extensions/EditorExtensions.test.ts`、`npx tsc --noEmit`
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib doc::`（确认 0 `dead_code` 告警）
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ED-COVER-CATALOG-FIX-01.json` 中 `allowed_files`（9 个文件）。
- 禁止修改的文件：严禁触碰 `src-tauri/src/ag/`、`src/styles.css` 及任何非 ED/DOC 文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建立 ED/DOC P0 封面副标题修复 + 清源 v2（W-1/W-2/W-3/L-5）独立 Issue Trace |
