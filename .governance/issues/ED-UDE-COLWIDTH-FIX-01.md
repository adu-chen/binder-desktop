---
文档编号：ED-UDE-COLWIDTH-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 6 ED 模块修复：table.set_cell colwidth 归一化、非法值阻断诊断拒写、null 整列清除与 ooxmlColWidthsTwips 同步及目录说明更新
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-ED-M-T-01_编辑器技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ED-UDE-COLWIDTH-FIX-01.json 与 src/docxUde 源码、目录及单测
使用边界：严格限定于 ED 管辖的 src/docxUde/* 文件，严禁触碰 AG / SYS / GW / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-UDE-COLWIDTH-FIX-01

## 1. 用户可见症状
1. Agent 调 `table.set_cell` 传入 `"148px"` / 单数字 / 非法字符串 `"auto"` 或 `0` 时，未做严格归一化与阻断校验，可能将整列宽塌陷为 `1px` 或写入脏属性。
2. 传入 `colwidth: null` 时未能同步清理整列单元格与表级 `ooxmlColWidthsTwips`。

## 2. 入口点
- `src/docxUde/blockAndObjectOps.ts`
- `src/docxUde/state.ts`
- `src/docxUde/ude_op_catalog.json`

## 3. 相关规则
- `BR-ED-DATA-003`

## 4. 相关链路
`ED-DOCX-UDE` → `ED-EDIT`

## 5. 生产者块
- `src/docxUde/blockAndObjectOps.ts`、`src/docxUde/state.ts`、`src/docxUde/ude_op_catalog.json`

## 6. 消费者块
- `src/docxUde/docxUde.test.ts` 及 `AG` `docx_edit` 调用方

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `"148px"` / `["10px"]` 归一化为正整数数组（下限钳制 `>= 24`）并整列同步 `ooxmlColWidthsTwips`；非法值（`"auto"`/`0`/`-10`/`{}`/`[]`）返回 `reason: "invalid_colwidth"` 与 `level: "error"` 阻断诊断并拒绝写入；`null` 清除整列 `colwidth` 与表级 `ooxmlColWidthsTwips`。

## 9. 运行时假设
- 新增单测已标注 `// covers: BR-ED-DATA-003`，纳入前端测试治理基线（ED: `584 -> 585`）。

## 10. 疑似不变量破坏
- 无破坏；保持现有表格列宽与 OOXML 写回契约向后兼容。

## 11. 验证计划
- `npx vitest run src/docxUde/docxUde.test.ts`
- `npx tsc --noEmit`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ED-UDE-COLWIDTH-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 ED 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 6 ED table.set_cell colwidth 归一化与阻断校验 Issue Trace） |
