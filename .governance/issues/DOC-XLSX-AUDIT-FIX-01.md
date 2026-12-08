# Issue Trace: DOC-XLSX-AUDIT-FIX-01

> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`78c03101`
> 状态：修复完成，待人类确认后提交（未提交）

## 1. 症状
- DEF-01（P0）：`mutate_rows_or_cols_in_bytes` 以 250k 预算读取，忽略 `range.truncated`，超限时用部分单元格重写 `<sheetData>`，造成静默数据丢失。
- DEF-02（P1）：插删行列仅移位单元格与合并区；`<row>` 的 `ht/hidden/customHeight` 丢失，`<cols>`、CF/DV `sqref`、图表 `rangeRef`/锚点、`autoFilter`、打印区域/标题均未位移。

## 2. 入口点
`src-tauri/src/doc/native_xlsx/structure.rs::mutate_rows_or_cols_in_bytes`；测试 `src-tauri/src/doc/native_xlsx/tests.rs`。

## 3. 规则
`BR-DOC-DATA-004`（范围读取保真/写回基线）。无 RULE_MISSING。

## 4. 链路
`DOC-CONVERT`（XLSX OOXML 局部改写）。

## 5. 生产者块
既有 `BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-311/312` 覆盖结构写回；本单不新增 @GOV 块。

## 6. 消费者块
`ed::xlsx_session::mutate_grid_structure_in_session`、Ribbon 插删行列、Save/重开。

## 7. 空规则块
无新增 `rules: []`。

## 8. boundary 假设
- 超预算 fail-closed：`ED_XLSX_OPERATION_TOO_LARGE`，不改写源字节。
- 行属性按行号同步位移；列范围、CF/DV、筛选、图表、打印定义同步位移；无法完全移位的整段删除时安全丢弃。
- 图表同时修补 `<c:f>` 与 `<binderChartMeta>`（Binder JSON 优先被 inspect 读取）。

## 9. 运行时假设
纯内存 OOXML 改写，不依赖真机；测试注入更小预算覆盖 P0。

## 10. 不变量
不改写 `mutate_rows_or_cols_in_bytes` 公共签名/返回语义；不修改其他部件；不新增写盘路径。

## 11. 范围
- `structure.rs`：预算参数化 + `range.truncated` fail-closed；行属性保留；`<cols>`/CF/DV/autoFilter/图表/打印定义位移。
- `tests.rs`：预算截断测试、行插入联合测试、列插入联合测试。

## 12. 边界
允许：上述两文件、本 Issue/Scope。
禁止：PPTX/HTML 域、核心治理控制文档、`scripts/test_governance.test.mjs`、ADUS。

## 13. 验证
`cargo test --lib -- doc::native_xlsx ed::xlsx_session`：48 passed / 0 failed；最终全量 1011/1011，0 warning。
