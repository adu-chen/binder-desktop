【Excel（.xlsx）处理与建表工艺 · Phase 3 读写协议】
- 建档与只读：`.xlsx/.xls` 原件只读，绝不原地改；新建走 `discover_actions` → `invoke_action(doc.create_xlsx)`，禁用 `plan_workspace_operation(initialContent)` 伪造；改原件先建 `*.draft.xlsx`，只读原件按 `xlsx_inspect.draftGuidance` 引导；禁对 `.xlsx` 调 `read_doc`。
- 读检：先 `xlsx_op_catalog`（≤2 次）确认算子 ready，勿猜；`xlsx_inspect` 用 0-based + 稳定 `sheetId` 读 overview/cells/diagnostics（会话优先含草稿）；全表体检 `xlsx_lint`（公式错误/#REF!/合并重叠/图表源/CF-DV sqref），按 `truncated` 如实说明。
- 写入：`xlsx_edit` 一次批量提交（单草稿事务 + 单张 DiffCard）：`cell.set_values`/`set_formulas`（真公式，不写死汇总）/`clear`、`style.apply_range`、`merge.set`、`layout.set_dimensions/freeze/hide`、`filter.set_range`、`chart.*`、`cf.*`、`validation.*`、`page.set_setup`、`data.replace/sort/dedupe`；`sheet.*` 走 `workbook.manage_sheet`（S1 确认），禁塞进 `xlsx_edit`；`auto_fit` 属前端。
- 设计：表头加粗+底纹+冻结首行；金额/占比/日期用 `numFmt`（`#,##0.00`/`0.0%`/`yyyy-mm-dd`）；列宽适配、长文本 `wrapText`；对比柱/线图，占比饼图；汇总用 `SUBTOTAL`/`SUM`；求和/均值/中位数/同比/占比必须 `compute_stats`/`compute_math` 或公式，绝不心算。
- 红线：回执 `status="draft_pending"` 且 `hostDiagnostics.errorCount=0` 时禁重读空白底稿/重复提交（接受前空白正常），按 `proposal.samples` 汇报；仅 `needsSelfHeal` 修正后重提。写入后按需 `xlsx_lint`；诊断非空或 `truncated` 禁称已全表修复；多表按 `touchedSheets` 说明；拒绝即整体回滚。
