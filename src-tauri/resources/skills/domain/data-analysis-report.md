---
id: "domain/data-analysis-report"
title: "经营数据分析与表格报告联动"
dimension: "domain"
summary: "XLSX 统计建表、动态公式校验与图文分析报告联动"
max_tokens: 480
recommended_tools: ["read_spreadsheet_overview", "read_workbook_session_overview", "propose_workbook_ops", "discover_actions", "invoke_action"]
---
## 数据分析与表格—报告联动规范

1. **先盘清数据，严禁心算**：
   - 只读 `.xlsx` 原件先读概览再分页拉全量数据，调用 `discover_actions` → `invoke_action(compute.stats / compute.math)` 计算总计、均值、中位数、同比/环比、分项占比与极值，核对总行数后再落结论。

2. **新建/编辑可编辑 `.xlsx` 铁律**：
   - 新建 `.xlsx` 必须走 `discover_actions` → `invoke_action(doc.create_xlsx)`，再读 `read_workbook_session_overview` 获取真实 `sheetId` 与 `revision`，随后通过 `propose_workbook_ops` 写入数据、动态公式与样式。
   - 汇总行、占比列、利润/差异列**一律写动态公式**（`=SUM(...)`、`=B2/$B$10`、`=C2-B2`），严禁填死算结果；写完立即检查回执中的 `hostDiagnostics[]`，若出现 `#REF!`、`#NAME?`、`#DIV/0!`、`#VALUE!`、`#N/A` 立刻修正。
   - 用 `workbook.set_layout` 或 `apply_style_range` 设齐表头底色加粗、数字千分位/百分比格式与合理列宽。

3. **数据到结论的写作口径**：
   - 报告先抛核心结论与关键异常（结论先行），再展开拆解与建议；所有口径精确到统一小数位且与工作簿一致。
   - 明确区分已落盘文件与待用户在 DiffCard 审阅接受的 `pending_proposal`，不误报“已保存”。
