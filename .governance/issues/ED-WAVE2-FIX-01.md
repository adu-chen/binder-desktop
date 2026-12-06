---
文档编号：ED-WAVE2-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 2 ED 模块 F2 封面首页不同与 F5 表格单 ID 归一 Issue Trace
上游约束：A-ED-M-T-01_编辑器技术设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/ED-WAVE2-FIX-01.json 与 ED 模块源码/测试治理对齐
使用边界：仅覆盖 ED 分页、DOCX 补丁导出与 DocxUde 适配/块操作文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-WAVE2-FIX-01

## 1. 用户可见症状
1. 文档首块为独立 `coverPage` 且未显式设置首页页眉页脚时，分页预览与 DOCX 导出仍把正文 `default` 页眉/页脚/页码渲染到封面页上。
2. 新建表格同时生成不同的 `blockId`（`b_x_*`）与 `tableId`（`b_tbl_*`），导致 `docx_edit` 回执与 `docx_inspect` 标识双轨漂移；部分表格格式/列操作高亮摘要为空。

## 2. 入口点
- `src/components/ed/extensions/Pagination.ts::hasStandaloneCoverPage` / `resolveEffectiveLayoutMetadataForDoc`
- `src/docxEngine/pmToDocxPatch.ts::patchDocxFromPmJson`
- `src/docxUde/adapters.ts::buildHydratedSideState`
- `src/docxUde/blockAndObjectOps.ts::pinUdeOperationIds` / `buildBlockNodeFromSpec` / `applySingleBlockOrObjectOperation`

## 3. 相关规则
- `BR-ED-DATA-001`、`BR-ED-DATA-003`

## 4. 相关链路
`ED-EDIT`

## 5. 生产者块
- `src/components/ed/extensions/Pagination.ts::hasStandaloneCoverPage` / `resolveEffectiveLayoutMetadataForDoc`（本次补齐 `@GOV`）
- `src/docxEngine/pmToDocxPatch.ts::patchDocxFromPmJson`
- `src/docxUde/blockAndObjectOps.ts::pinUdeOperationIds`

## 6. 消费者块
- `src/components/ed/extensions/Pagination.ts::measurePaginationPlan` / `measureVerticalPaginationPlan`
- `src/docxUde/adapters.ts::buildHydratedSideState`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- 仅在首块为独立 `coverPage`（`breakAfter !== false`）且未显式关闭 `titlePage` 时推导 `titlePage: true`，不改写用户显式设置的 `slot="first"` 内容。
- 表格新建统一 `blockId === tableId === b_tbl_*`，兼容调用方已显式传入 ID 的场景并保持池内唯一性。

## 9. 运行时假设
- 分页元数据推导为纯函数，无 DOM 副作用，不破坏 `Pagination.ts` 既有的测量防抖与稳定收敛机制。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；已补齐新增导出函数 `@GOV` 与 `docxUde.test.ts` 的 `// covers: BR-ED-DATA-003`。

## 11. 验证计划
- 前端：`npx vitest run src/components/ed/extensions/PaginationSuite.test.ts src/docxUde/docxUde.test.ts`、`npx tsc --noEmit`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ED-WAVE2-FIX-01.json` 中 `allowed_files`（8 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 ED 模块 Wave 2 独立 Issue Trace |
