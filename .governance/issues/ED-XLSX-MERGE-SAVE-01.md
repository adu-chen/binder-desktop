---
文档编号：ED-XLSX-MERGE-SAVE-01
文档状态：A
负责模块：ED
文档职责：修复 XLSX 会话层合并单元格后落盘误报 DOC_XLSX_MERGE_NON_ANCHOR
上游约束：ADU.md（§6）、ADP.md、BR-ED-DATA-011、BR-DOC-DATA-004
直接承接：2026-12-06 人类下达的合并单元格落盘缺陷修复小单
使用边界：只覆盖会话合并事务、保存净补丁折叠与原生非锚格写入白名单
变更要求：Scope 扩展须经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-MERGE-SAVE-01

## 1. 用户可见症状

先向 A1、B1 写入值，再合并 A1:C1 后保存，报 `DOC_XLSX_MERGE_NON_ANCHOR`；撤销合并无法恢复 B1 原值。

## 2. 入口点

- `src-tauri/src/ed/xlsx_session.rs::commit_merge_cells`
- `src-tauri/src/ed/xlsx_session.rs::save_session`
- `src-tauri/src/doc/native_xlsx.rs::apply_workbook_edits_to_bytes`

## 3. 相关规则

`BR-ED-DATA-011`（会话事务/撤销栈）、`BR-DOC-DATA-004`（原生 XLSX 局部补丁）。

## 4. 相关链路

`ED-EDIT` → `DOC-CONVERT` → `WS-SAVE`。

## 5. 生产者块

上述三个入口函数。

## 6. 消费者块

`SheetEditor` 合并操作、保存与结构改写（加表/行列插删）。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

合并后非锚格值在覆盖层中以 Clear 表示；保存时只送每格净有效补丁。

## 9. 运行时假设

合并事务的逆操作能恢复非锚格原值；Clear 不属于破坏性写入。

## 10. 疑似不变量破坏

历史 SetValue/SetFormula 被后续 Clear 覆盖后仍被落盘校验；非锚格 Clear 被误拦。

## 11. 验证计划

合并 A1:C1 后保存/加表/行列插删不报错；撤销恢复 B1；重做后 B1 为空。

## Resolution — RESOLVED

1. `commit_merge_cells` 合并时把矩形内非锚格覆盖层的 SetValue/SetFormula 记为 Clear，并记录原动作到 inverse_patches；覆盖层保留 style_index。
2. `save_session` 使用 `fold_journal_patches` 按 `(sheet_id,row,col)` 折叠净补丁：每格保留最后一次非 SetStyle 动作与最后一次 SetStyle 动作。
3. `apply_workbook_edits_to_bytes` 允许 Clear/SetStyle 写入非锚格，仍拒绝 SetValue/SetFormula。

验证：`cargo test --lib ed::xlsx_session::tests` 21 passed；`doc::native_xlsx::tests` 9 passed；`ag::action_providers::tests` 3 passed；`cargo test --lib xlsx` 46 passed；`npm run governance:audit` exit 0。
