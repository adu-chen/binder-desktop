---
文档编号：DOC-XLSX-WP1-1-OOXML-HARDEN-01
文档状态：A
负责模块：DOC
文档职责：XLSX Phase 1 WP-1.1：拆分 native_xlsx.rs 巨石、引入 ZIP 炸弹/宏/加密/签名预检与受限流解压（zip_safety.rs）、落地 ECMA-376 严格有序写回器（WorksheetOrderedPatcher）、修复 7 处致命 OOXML 损坏（<xdr:wsDr> 多根、styles.xml <dxfs> 计错、缺失行高/隐藏行无序追加、calcChain 残留、duplicate_sheet 关系冲突、delete_sheet activeTab/localSheetId 越界、散点图双 valAx），并升级 8 项规则严检 validate_xlsx_bytes_strict
上游约束：A-SYS-I-P-05_标准XLSX工作簿协议.md、A-DOC-M-T-01_文档处理模块技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/DOC-XLSX-WP1-1-OOXML-HARDEN-01.json 与 src-tauri/src/doc/native_xlsx/*、src-tauri/src/doc/xlsx_validator.rs、src-tauri/src/doc/xlsx_styles.rs
使用边界：严格限定于 DOC 模块（native_xlsx、xlsx_validator、xlsx_styles），严禁触碰 WP-1.4 / WP-1.5 归属文件及不可变治理文档
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：DOC-XLSX-WP1-1-OOXML-HARDEN-01

## 1. 用户可见症状
1. 含外部图片/图表的 `.xlsx` 追加 Binder 图表保存时，`merge_binder_charts_into_drawing` 把 `<xdr:twoCellAnchor>` 追加到 `</xdr:wsDr>` 之后导致多根 XML 坏包，Excel/WPS 弹修复窗口；
2. 含 `<dxfs>` 条件格式样式的 `.xlsx` 修改样式时，`count_existing_style_parts` 把 `<dxfs>` 内 `<font>/<fill>/<border>` 计入全局计数，导致新 `<xf>` 的 `fontId/fillId/borderId` 越界；
3. 对非末行空白行设置行高或隐藏行时，`patch_worksheet_row_heights`/`patch_worksheet_hidden_rows` 将 `<row r>` 追加到 `</sheetData>` 末尾破坏严格升序；工作表顶层子节点（`autoFilter`/`mergeCells`/`conditionalFormatting`/`dataValidations`/`pageMargins`/`pageSetup`/`drawing`）以硬编码锚点插入，易违反 ECMA-376 严格元素序；
4. 散点图错误生成 `<c:catAx>+<c:valAx>` 而非双 `<c:valAx>`；`duplicate_sheet_in_bytes` 未清理不可共享部件引用与 `calcChain.xml`；`delete_sheet_from_bytes` 未清理被删表 `_rels`、`calcChain.xml` 及越界 `activeTab`/`definedName/@localSheetId`；`mutate_rows_or_cols_in_bytes` 未清理 `calcChain.xml`；
5. 打开 `.xlsx` 缺少 ZIP 炸弹中央目录预检与流式解压封顶，以及 VBA 宏（`xl/vbaProject.bin`）拦截；
6. `validate_xlsx_bytes` 未检单根 XML、全包 `_rels`、`[Content_Types].xml` 一致性、`styles.xml` 区块计数与引用边界、`<row r>`/`<c r>` 升序、公式格禁 `t="inlineStr"` 及 `<worksheet>` 子元素序；
7. `src-tauri/src/doc/native_xlsx.rs` 达 6,984 行巨石单文件，维护成本高。

## 2. 入口点
- `src-tauri/src/doc/native_xlsx/`（拆分原 `src-tauri/src/doc/native_xlsx.rs` 并 100% 兼容 re-export）
- `src-tauri/src/doc/xlsx_styles.rs`
- `src-tauri/src/doc/xlsx_validator.rs`

## 3. 相关规则
- `BR-DOC-DATA-004`

## 4. 相关链路
`DOC-CONVERT` → `DOC-XLSX-VALIDATE`

## 5. 生产者块
- `src-tauri/src/doc/native_xlsx/*`、`src-tauri/src/doc/xlsx_styles.rs`、`src-tauri/src/doc/xlsx_validator.rs`

## 6. 消费者块
- `src-tauri/src/ed/xlsx_session/*`、`src-tauri/src/doc/table_preview.rs`、`src-tauri/src/workspace/listing.rs`

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `native_xlsx/mod.rs` 100% 兼容 re-export 全部原有公开符号与常量，下游零破坏；
- `preflight_validate_zip` 在解压任何条目入内存前仅凭中央目录完成炸弹/条目数/压缩比/加密/签名/VBA 宏预检；`read_zip_part_bounded` 以 `take(limit + 1)` 二次封顶防御伪造 `uncompressed_size`；
- `WorksheetOrderedPatcher` 严格按 ECMA-376 §18.3.1.99 22 槽位维护 `<worksheet>` 顶层直接子节点序并按 `<row r>` 升序补插行属性；
- `validate_xlsx_bytes_strict` 覆盖全 8 项硬校验规则，`validate_xlsx_bytes` 保持签名不变并直接委托严检门禁。

## 9. 运行时假设
- 新增 `T-OOXML-01`（多根/外部图/散点双 valAx/`<dxfs>` 样式越界）、`T-OOXML-02`（非末行行高/隐藏行升序/插行/复制表/删表 `activeTab` & `calcChain` 清理）与 `T-OOXML-03`（ZIP 炸弹/超 10,000 条目/VBA 宏预检零飙内存）端到端单测。

## 10. 疑似不变量破坏
- 无破坏；既有 `doc::native_xlsx`、`doc::xlsx_validator`、`doc::xlsx_styles` 及全量 Rust 库测试须 100% 通过且 0 编译器警告。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- doc::native_xlsx doc::xlsx_validator doc::xlsx_styles ed::xlsx_session`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`
- `npm run test:governance`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/DOC-XLSX-WP1-1-OOXML-HARDEN-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及 `WP-1.4 / WP-1.5` 归属文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Phase 1 WP-1.1 拆模块、ZIP 安全预检、ECMA-376 有序写回器、7 处 OOXML 修复与 8 项严检门禁） |
| 2026-12-07 | v1.1 | 严检门禁暴露既有用例夹具 `src-tauri/src/ed/xlsx_session/tests.rs::inject_sheet_pr_and_header_footer` 在 `<?xml ...?>` 后误插 `<sheetPr>` 造成多根 XML 坏夹具，按 ADP §3.3 纳入范围并修正插入点至 `<worksheet ...>` 内部 |
