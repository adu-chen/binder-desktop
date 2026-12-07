---
文档编号：ED-XLSX-SESSION-WAVE9-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 9 ED 模块修复：XlsxSession snapshot 概览行列数统计纳入 overlay/style_overrides、commit_transaction 纯 SetStyle 逆操作仅恢复样式索引防误清值，并补齐混合值/公式/样式回归单测
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-ED-M-T-01_编辑器技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/ED-XLSX-SESSION-WAVE9-FIX-01.json 与 src-tauri/src/ed/xlsx_session.rs
使用边界：严格限定于 src-tauri/src/ed/xlsx_session.rs，严禁触碰 AG / SYS / DE / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-XLSX-SESSION-WAVE9-FIX-01

## 1. 用户可见症状
1. 向工作簿超出现有基线行列范围写入 `overlay` / `style_overrides` 后，`XlsxSession::snapshot()` 的 `overview.sheets[*].row_count / col_count` 未同步扩展，导致概览与实际已写数据不一致。
2. 对已有值/公式单元格执行纯 `SetStyle` 事务时，构造的 `inverse_patches` 误生成 `Clear` 或覆盖值语义，撤销时可能误清空单元格内容。

## 2. 入口点
- `src-tauri/src/ed/xlsx_session.rs`（`XlsxSession::snapshot`、`commit_transaction`）

## 3. 相关规则
- `BR-ED-DATA-001`、`BR-ED-DATA-003`

## 4. 相关链路
`ED-XLSX-SESSION` → `ED-SAVE`

## 5. 生产者块
- `src-tauri/src/ed/xlsx_session.rs`

## 6. 消费者块
- `src-tauri/src/ed/xlsx_session.rs` 内联单元测试与 `AG` 工作簿会话工具

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `snapshot()` 对非 `Clear` 的 `overlay` 与 `style_overrides` 坐标动态扩展 `row_count`/`col_count`；`commit_transaction()` 对批内无值变更的纯 `SetStyle` 单元格仅生成 `SetStyle` 逆操作，绝不误生成 `Clear`。

## 9. 运行时假设
- 新增 Rust 内联回归测试 `wave9_mixed_value_formula_and_set_style_preserves_data_overview_dry_run_and_history` 覆盖混合值/公式/样式、概览扩展、dry-run 与撤销重做历史。

## 10. 疑似不变量破坏
- 无破坏；保持工作簿事务幂等、撤销/重做与基线哈希校验语义不变。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ed::xlsx_session`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/ED-XLSX-SESSION-WAVE9-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 ED 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 9 ED XlsxSession 概览扩展与纯 SetStyle 撤销保护 Issue Trace） |
