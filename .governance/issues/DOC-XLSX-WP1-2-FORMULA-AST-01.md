---
文档编号：DOC-XLSX-WP1-2-FORMULA-AST-01
文档状态：A
负责模块：DOC / ED
文档职责：XLSX Phase 1 WP-1.2：升级 xlsx_formula.rs 为跨表一等 AST + WorkbookCellLookup + AST 缓存与 RangeDepWatcher（彻底废弃字符串替换跨表方案、修复 $A$1 依赖丢失与 date1904）、清零 10 处不可达重复死分支、修复 EDATE/CORREL/IRR/NPER/SEARCH 5 大算错函数、补齐 16 个商业财务刚需函数，并支持公式 <v> 缓存写回（文本严格用 t="str" 禁用 inlineStr）
上游约束：A-SYS-I-P-05_标准XLSX工作簿协议.md、A-DOC-M-T-01_文档处理模块技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/DOC-XLSX-WP1-2-FORMULA-AST-01.json 与 src-tauri/src/doc/xlsx_formula.rs、src-tauri/src/doc/native_xlsx/writer_sheet.rs、src-tauri/src/doc/native_xlsx/writer_parts.rs、src-tauri/src/ed/xlsx_session/recalc.rs
使用边界：严格限定于 DOC 公式引擎、公式缓存写回与 ED 重算接线，严禁触碰 WP-1.4 / WP-1.5 归属文件及不可变治理文档
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：DOC-XLSX-WP1-2-FORMULA-AST-01

## 1. 用户可见症状
1. 原 `xlsx_formula.rs` 在 `tokenize` 遇到 `!` 直接返回 `Unsupported("cross_sheet_ref")`，跨表依赖靠 `expand_cross_sheet_refs` 暴力字符串展开，导致跨表 `VLOOKUP`/`INDEX`/`MATCH`/`SUMIFS`/`AVERAGE` 失效或把空格误展开为 `0`；
2. `collect_workbook_refs` 漏检 `$` 前缀（如 `$B$1*10`），且超 5,000 格大区间直接放弃追踪依赖，导致下游增量重算漏算；
3. 存在 10 处不可达重复函数分支（`SIGN`/`PI`/`EXP`/`LN`/`LOG10`/`ISBLANK`/`ISNUMBER`/`ISTEXT`/`ISERROR`/`REPT`），其中 `ISERROR` 与 `REPT` 存在语义冲突；
4. 5 个高频函数算错或崩溃：`EDATE` 月末不钳制（1/31+1月变3/3）、`CORREL`/`SLOPE`/`INTERCEPT`/`FORECAST` 遇空样本错位、`IRR` 不收敛静默返伪值、`NPER` 误拒分子分母同负合法情形、`SEARCH` 用小写字节索引切原串遇变长 Unicode 风险；且全系日期函数硬编码 1900 纪元未支持 `date1904`；
5. Ribbon 下拉已暴露 `SWITCH`/`WEEKDAY`/`ROW`/`COLUMN`/`STDEV`/`HYPERLINK` 等，连同 `SUBTOTAL`/`AVERAGEIFS`/`MAXIFS`/`MINIFS`/`WORKDAY`/`XIRR`/`XNPV`/`RANK.EQ`/`ROWS`/`COLUMNS` 共 16 个高频刚需函数缺失；
6. 公式写盘缺少验证态 `<v>` 缓存回写支持（且文本公式缓存必须使用 `t="str"` 严禁 `t="inlineStr"`）。

## 2. 入口点
- `src-tauri/src/doc/xlsx_formula.rs`
- `src-tauri/src/doc/native_xlsx/writer_sheet.rs`、`src-tauri/src/doc/native_xlsx/writer_parts.rs`
- `src-tauri/src/ed/xlsx_session/recalc.rs`

## 3. 相关规则
- `BR-DOC-DATA-004`、`BR-ED-DATA-011`

## 4. 相关链路
`DOC-CONVERT` → `ED-XLSX-RECALC`

## 5. 生产者块
- `src-tauri/src/doc/xlsx_formula.rs`、`src-tauri/src/doc/native_xlsx/writer_sheet.rs`、`src-tauri/src/doc/native_xlsx/writer_parts.rs`

## 6. 消费者块
- `src-tauri/src/ed/xlsx_session/recalc.rs`、`src-tauri/src/ed/xlsx_session/data_ops.rs`

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `Expr::CellRef` / `Expr::RangeRef` 原生携带 `sheet: Option<String>`，`WorkbookCellLookup` 抽象支持跨表递归求值、`date1904` 纪元与跨表 `#CYCLE!` 检测；
- `ParsedFormula` + `parse_formula_ast` 一次解析同时产出 AST、`point_deps` 与 `range_deps`，`WorkbookDepGraph` / `FormulaDepGraph` 支持 `RangeDepWatcher`（>5,000 格区间不展开也能精准命中变更）；
- 公式 `<v>` 缓存写回严格遵循 ECMA-376：数值直接写 `<v>`、文本写 `t="str"`（严禁 `t="inlineStr"`）、布尔写 `t="b"`、错误写 `t="e"`，且全量通过 `validate_xlsx_bytes_strict`。

## 9. 运行时假设
- 新增 `T-FORMULA-01`（3 表联动跨表 `VLOOKUP`/`SUMIFS`/`AVERAGE` 空格不被当 0、`$B$1` 依赖、大区间 watcher、跨表 `#CYCLE!`、`<v>` 缓存 `t="str"` 落盘严检）与 `T-FORMULA-02`（5 大算错修 + `date1904=true` + 16 刚需函数确定性断言）。

## 10. 疑似不变量破坏
- 无破坏；既有 46+ 个公式单测与全量 Rust 972+ 单测均须 100% 通过且 0 编译器警告。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- doc::xlsx_formula doc::native_xlsx ed::xlsx_session`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`
- `npm run test:governance`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/DOC-XLSX-WP1-2-FORMULA-AST-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及 `WP-1.4 / WP-1.5` 归属文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Phase 1 WP-1.2 跨表一等 AST、RangeDepWatcher、清 10 处死分支、修 5 函数、增 16 函数与公式 `<v>` 缓存写回） |
