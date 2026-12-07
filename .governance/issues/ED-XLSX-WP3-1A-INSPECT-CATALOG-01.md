# Issue Trace: ED-XLSX-WP3-1A-INSPECT-CATALOG-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`21660e11`

## 1. 用户可见症状
1. 代理读取 XLSX 只有 `read_spreadsheet_overview` / `read_spreadsheet_range`：1-based 行号、
   按表名选择、只返回纯文本矩阵，**拿不到**稳定 `sheetId`、公式、样式、合并区、图表、条件格式、
   数据验证与页面设置，无法支撑「改样式/改合并/加图表」类任务。
2. 代理不知道 XLSX 当前有哪些可用算子，也没有可查询的算子目录，只能猜参数或拒答。
3. 用户已在编辑器中改过（会话脏态）时，代理读到的仍是磁盘旧值，与用户眼前内容不一致。
4. 只读原件没有「请先创建可编辑副本」的明确引导，代理容易尝试直接改写原件。

## 2. 入口点
- `src-tauri/src/ag/spreadsheet_tools.rs`（现有只读 XLSX 工具）
- `src-tauri/src/ag/tool_platform.rs`（同步只读工具注册）
- `src-tauri/src/ag/tool_registry.rs`（ToolDef 与 function schema）
- `src-tauri/src/ed/xlsx_session/data_ops.rs`（会话范围读取）

## 3. 相关规则
`BR-AG-DATA-014`（代理读取电子表格的数据契约）、`BR-ED-DATA-011`（会话范围读取不推进 revision）。
无 RULE_MISSING；本单只新增只读工具，不新增写规则。

## 4. 相关链路
`AG-TOOL`（工具注册与派发）、`ED-EDIT`（会话范围读取）。

## 5. 生产者块
- `BR-AG-DATA-014-QUERY-AG-AG-TOOL-108/109` 位于 `src-tauri/src/ag/spreadsheet_tools.rs`
- `BR-ED-DATA-011-QUERY-ED-ED-EDIT-302` 位于 `src-tauri/src/ed/xlsx_session/data_ops.rs`

## 6. 消费者块
- `src-tauri/src/ag/xlsx_ude_tools.rs`（新增 `xlsx_op_catalog` / `xlsx_inspect`）
- `src-tauri/src/ag/tool_registry.rs` / `tool_platform.rs`（注册与 schema）

## 7. 路径上的空规则块
新增工具实现走 `@GOV` QUERY 块（AG-TOOL 链路，BR-AG-DATA-014）；目录为静态数据投影。

## 8. boundary 假设
- `xlsx_inspect` 只读：会话优先（`inspect_open_session_snapshot` + `inspect_session_for_agent`），
  无会话回退 `read_range_from_bytes`/`inspect_workbook_bytes`；`does_not=advanceSessionRevisionOrWriteDisk`。
- 稳定 `sheetId`：与 `ed::xlsx_session` 快照同源（`sheet_id`），不再依赖表名/1-based 序号。

## 9. 运行时假设
- `caller_context=AgentReadContext`：工具仅能读取工作区内路径（复用 normalize/边界校验）。
- 无打开的会话时不隐式创建会话（避免副作用），只读磁盘。
- 单次范围读取受 `maxCells`（默认 2000 / 上限 5000）约束。

## 10. 疑似不变量破坏
- 不破坏「只读工具零副作用」：不打开会话、不推进 revision、不写盘。
- 不破坏既有 `read_spreadsheet_*` 工具：保持 1-based 旧契约，新工具独立 0-based。
- 不引入与 DE 的写路径耦合：`xlsx_edit` 由 WP-3.1b 单独承接。

## 11. 任务目标与范围（WP-3.1a）
1. **`xlsx_op_catalog`**：按 `domain`/`query` 返回 XLSX UDE 域与算子（参数、示例、可用性）；
   `ready` 为当前可执行，`planned` 标注由 WP-3.1b `xlsx_edit` 承接。
2. **`xlsx_inspect`**：0-based + 稳定 `sheetId`，`include` 可选 overview/cells/diagnostics；
   返回工作簿/工作表摘要、单元格值/公式/样式摘要、合并区、图表、条件格式、数据验证、
   页面设置；L1 基础诊断（公式错误值、无效图表数据源、合并区重叠计数）；
   会话优先读取未保存草稿，无会话读磁盘；只读原件返回 `draftGuidance`。
3. **注册**：两个工具进入 ToolDef、function schema、同步只读工具平台；权限 ReadOnly。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ag/xlsx_ude_tools.rs`、`src-tauri/src/ag/mod.rs`、`src-tauri/src/ag/spreadsheet_tools.rs`、
`src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/tool_platform.rs`、
`src-tauri/src/ed/xlsx_session/data_ops.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、前端源码与测试（本单纯 Rust 只读工具）、`src-tauri/src/doc/**`。

## 13. 验证计划
- `cargo test --lib`（基线 986，新增 catalog/inspect 2 个单测）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
