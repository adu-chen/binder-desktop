# Issue Trace: ED-XLSX-WP3-2-LINTER-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`bf57c4f2`

## 1. 用户可见症状
1. 代理只能通过 `xlsx_inspect` 的 `diagnostics` 看到**当前请求范围**内的公式错误/图表源/合并重叠，
   无法一次体检整本工作簿；用户问「这个表哪里有错」时容易漏检视口外的错误。
2. `PAGE`/`DATA` 之外的健康问题（条件格式/数据验证 sqref 非法、图表数据源越界）没有代理可读输出。
3. `xlsx_op_catalog` 与 `xlsx_inspect` 未出现在 PromptManifest 的允许工具清单中，模型可能看不到
   Phase 3 的只读原语（可用性缺口）。

## 2. 入口点
- `src-tauri/src/ag/xlsx_ude_tools.rs`（新增 `exec_xlsx_lint` + schema）
- `src-tauri/src/ag/tool_registry.rs`（ToolDef / schema / allow-list）
- `src-tauri/src/ag/tool_platform.rs`（同步只读工具注册）

## 3. 相关规则
`BR-AG-DATA-014`（XLSX 只读观测与目录）。无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL`（只读 QUERY → 诊断 JSON），不进入 `ED-EDIT` 写链路。

## 5. 生产者块
- `BR-AG-DATA-014-QUERY-AG-AG-TOOL-325`（新增，`exec_xlsx_lint`）
- `BR-AG-DATA-014-QUERY-AG-AG-TOOL-322/323`（目录/观测，复用）

## 6. 消费者块
- `src-tauri/src/ag/tool_registry.rs` / `tool_platform.rs`（注册与清单）

## 7. 路径上的空规则块
新增 lint 主入口由 AG-TOOL-325 覆盖；辅助函数（`push_lint_diagnostic`）为纯 JSON 组装，
不单独新增规则块。

## 8. boundary 假设
- `effect=fs`：会话优先读取权威草稿，无会话回退磁盘只读解析；`does_not=advanceSessionRevisionOrWriteWorkbook`。
- 扫描上限：单次总格数默认 200000、最高 500000；诊断列表上限 500 条；
  超限时 `truncated=true` / `diagnosticsTruncated=true`，只报告已扫描部分，不静默假装完整。

## 9. 运行时假设
- `caller_context=turn_tool_dispatch` 同步只读平台；工具 ReadOnly / `document_read`，超时 30s。
- 工作表选择支持稳定 sheetId 或表名；`sheetIds` 省略时扫描全部工作表。

## 10. 疑似不变量破坏
- 不写盘、不推进 revision、不改变会话脏态（与 `xlsx_inspect` 同约束）。
- 不改变既有 `xlsx_inspect` 行为；`xlsx_lint` 为新增只读工具。
- 诊断计数与列表均为「已扫描部分」的真值，截断时显式标记。

## 11. 任务目标与范围（WP-3.2）
1. 新增 `xlsx_lint` 只读工具：公式错误值/错误文本/公式内 `#REF!`、合并区重叠、
   图表源空/不可解析/越界、条件格式与数据验证 sqref 非法。
2. 输出 `scanned` / `summary.byCode` / `diagnostics[]`（含 sheetId、address、severity、suggestion）。
3. 注册 ToolDef、schema、同步只读平台；`xlsx_op_catalog` / `xlsx_inspect` / `xlsx_lint`
   加入 PromptManifest 允许清单。
4. 端到端单测：会话内制造 6 类问题 → 断言全部命中且 truncated=false。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ag/xlsx_ude_tools.rs`、`src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/tool_platform.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/` 前端源码、`src-tauri/src/doc/**`、`src-tauri/src/ed/**`。

## 13. 验证计划
- `cargo test --lib`（基线 995，新增 1 个 lint 端到端单测）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`（不新增 finding；新 @GOV ID 进入 ADUS 未刷新清单）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
