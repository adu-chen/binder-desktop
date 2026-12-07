---
文档编号：SYS-XLSX-WP1-5A-FORMATS-01
文档状态：A
负责模块：SYS
文档职责：XLSX Phase 1 零冲突前置单（WP-1.5a-SYS）——fileFormats.ts 补齐 .xlsm/.xlsb 只读表格预览登记，杜绝误路由为 UTF-8 文本报错
上游约束：BR-SYS-DATA-012、A-SYS-I-P-05、XLSX 全栈升级总方案 v1.2
直接承接：.governance/scopes/SYS-XLSX-WP1-5A-FORMATS-01.json 与 src/types/fileFormats.ts、src/services/systemRuntime.test.ts
使用边界：仅修改上述 2 个 SYS 文件与本单 2 个治理文件，保持 SYS 前端测试基线 96 条不变
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-XLSX-WP1-5A-FORMATS-01

## 1. 用户可见症状
工作区内打开 `.xlsm`（含宏 Excel）或 `.xlsb`（二进制 Excel）时，因 `FORMAT_SPECS` 遗漏该扩展名，前端误路由为纯文本编辑器并报 `WS_NOT_UTF8`。

## 2. 入口点
- `src/types/fileFormats.ts::FORMAT_SPECS`

## 3. 相关规则
- `BR-SYS-DATA-012`

## 4. 相关链路
`PRV-VIEW` / `ED-EDIT`

## 5. 生产者块
- `src/types/fileFormats.ts`

## 6. 消费者块
- `FileTree.tsx`、`FileTreeNode.tsx`、`PrvPanel.tsx`、`editorHostRegistry.ts`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- `.xlsm` 与 `.xlsb` 登记为 `kind: "spreadsheet", open: "preview", preview: "table", exportTargets: [], diffAnchor: "none"`（严格只读预览，不赋予可编辑宿主与草稿后缀，绝不执行宏）。

## 9. 运行时假设
- 后端 `prv.table_data` 使用 `calamine::open_workbook_auto`，原生支持 `.xlsm` / `.xlsb` 只读值投影。

## 10. 疑似不变量破坏
- 无。

## 11. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/services/systemRuntime.test.ts src/store/systemState.test.ts src/components/shell/ShellComponents.test.tsx`
- `npm run test:governance`、`npm run governance:audit`

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单启动 WP-1.5a-SYS：登记 .xlsm/.xlsb 只读表格预览格式 |
