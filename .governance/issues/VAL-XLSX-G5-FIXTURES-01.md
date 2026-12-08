# Issue Trace: VAL-XLSX-G5-FIXTURES-01

> task_type: CODE_CHANGE_MINOR（仅验证样本生成器 + 验证文档）· governance_phase: IMPLEMENTATION · 基线：`7cf44053`
> 状态：样本已生成并自检通过；等待人类确认后提交（未提交）

## 1. 症状
`A-VAL-X-V-08` 的 R1–R6 真机验收缺少可开箱即跑的样本：仓库只有 200 行只读 fixture，没有 10k×20 性能样本、没有覆盖跨表公式/合并/CF/DV/图表/筛选/打印的全特性样本，也无 WAL 故障注入与固定 LLM 提示词步骤。

## 2. 入口点
`src-tauri/examples/generate_xlsx_g5_fixtures.rs`（新增生成器）→ `docs/40_validation/A-VAL-X-V-08_XLSX编辑与代理提案验证.md`（操作卡）。

## 3. 规则
仅验证资产，不改业务规则；样本生成后调用 `validate_xlsx_bytes_strict`（ECMA-376 严格校验）与 `inspect_workbook_bytes`（Binder 只读解析），间接覆盖 `BR-DOC-DATA-004` 的 OOXML 往返基线。无 RULE_MISSING。

## 4. 链路
`DOC-CONVERT`（XLSX 读写基线）→ `VAL-EDIT-BXLSX-PHASE3`（G5 系统验证）。

## 5. 生产者块
无新增 @GOV 块；生成器为验证工具，不进入生产链路。

## 6. 消费者块
`A-VAL-X-V-08` 的 R1–R6 操作卡与回填表。

## 7. 空规则块
无。

## 8. boundary 假设
- 生成器只写 `/tmp/binder-xlsx-g5-fixtures/`（可由参数覆盖），不写仓库、不提交 `.xlsx`。
- 两个样本分别覆盖 R2 性能与 R1/R4/R6 全特性；R5 使用同一副本在 `/tmp` 临时工作区注入损坏 WAL。
- header/footer 以 OOXML `<headerFooter>` 注入，位置紧跟 `<pageSetup>`，已通过严格校验器。
- 打印标题 `print_titles` 未写入：Binder 当前页面设置写回不支持该字段，样本改为“打印区域 + 页边距 + 页眉页脚”，避免制造未经验证的假覆盖。

## 9. 运行时假设
生成器运行在开发机，编译期使用 `binder_lib` 的公开 XLSX API；输出文件在真机验收时由 Binder/Excel/WPS 打开，不等于真实环境验证已通过。

## 10. 不变量
- 不改任何业务源码、Cargo 依赖、`scripts/test_governance.test.mjs`、`ADUS.md`、`src-tauri/src/ag/xlsx_edit_tools.rs` 或 PPTX/HTML 文件。
- 不把样本二进制加入 git；文档中不把“生成/自检通过”写成 R1–R6 通过。

## 11. 范围
- 新增 `src-tauri/examples/generate_xlsx_g5_fixtures.rs`。
- 更新 `docs/40_validation/A-VAL-X-V-08_XLSX编辑与代理提案验证.md`：§5 生成命令与样本说明、§6 R1–R6 操作卡、§7 回填表、§4 证据数字、变更记录 v1.1。
- 新增本 Issue 与 Scope。

## 12. 边界
允许：上述 4 个文件。
禁止：全部业务源码、PPTX/HTML、核心治理控制文档、`scripts/test_governance.test.mjs`、ADUS、`src-tauri/src/ag/xlsx_edit_tools.rs`。

## 13. 验证
- 实跑 `cargo run --manifest-path src-tauri/Cargo.toml --example generate_xlsx_g5_fixtures -- /tmp/binder-xlsx-g5-fixtures`：**EXIT 0**，输出 `G5_FIXTURES_OK`；
- 两个样本均通过 `validate_xlsx_bytes_strict` + `inspect_workbook_bytes` 自检（行数/列数/冻结/CF/DV/图表/合并/筛选/页面设置断言）；
- 输出：`g5_perf_10k_20c.xlsx`（1.39 MB）、`g5_full_features.xlsx`（10 KB）；均在 `/tmp`，未入库；
- R1–R6 仍待真机执行，回填表保持“待执行”。
