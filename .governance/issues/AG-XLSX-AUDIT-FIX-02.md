# Issue Trace: AG-XLSX-AUDIT-FIX-02

> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`78c03101`
> 状态：修复完成，待人类确认后提交（未提交）

## 1. 症状
- DEF-05：`EFFECT-AG-AG-TOOL-324` 在 `xlsx_edit_tools.rs` 出现两个 owner，`governance:audit` 失败（主工作树 `AG-TOOL-324-RULE-ALIGN-01` 已先行删除重复块并把规则改为 `BR-AG-DATA-014`，本单保留并核对）。
- DEF-03：`xlsx_edit` schema 仍写“sheet.* 由后续批次接入”，operations 仅列 cell/style。
- DEF-04：`xlsx_op_catalog` 的 inspect 域漏 `xlsx_lint`。
- DEF-07：style 域 `status=planned`，但 `style.apply_range` 为 ready。

## 2. 入口点
`src-tauri/src/ag/xlsx_edit_tools.rs`、`src-tauri/src/ag/xlsx_ude_tools.rs`。

## 3. 规则
`BR-AG-DATA-014`（XLSX 只读目录/观测）、`BR-AG-DATA-017` 历史映射；无 RULE_MISSING。

## 4. 链路
`AG-TOOL`。

## 5. 生产者块
`BR-AG-DATA-014-EFFECT-AG-AG-TOOL-324`（唯一 owner，`exec_xlsx_edit_with_trace`）。

## 6. 消费者块
模型工具 schema、`xlsx_op_catalog`、`format/xlsx.md`、`A-VAL-X-V-07`。

## 7. 空规则块
无新增。

## 8. boundary 假设
schema/目录只描述真实能力：`sheet.*` 走 `workbook.manage_sheet`，`layout.auto_fit` 属前端；`xlsx_lint` 为 ready。

## 9. 运行时假设
纯 Rust 描述/目录变更，无运行时行为变化；测试断言防止再漂移。

## 10. 不变量
不改变 `xlsx_edit` 执行逻辑；保留主工作树并发 `AG-TOOL-324` 规则对齐修改。

## 11. 范围
- schema description/operations 描述完整算子清单 + sheet/auto_fit 边界；新增回归断言。
- 目录 inspect 域补 `xlsx_lint`；style 域 ready；补 query/domain 回归断言。

## 12. 边界
允许：两文件、本 Issue/Scope。
禁止：PPTX/HTML、核心治理控制文档、`scripts/test_governance.test.mjs`、ADUS。

## 13. 验证
`cargo test --lib -- ag::xlsx_`：14 passed；`governance:audit` 在干净 worktree **0 finding**（DEF-05 清零）。
