# Issue Trace: ED-XLSX-WP2-4B-5-POINT-MODE-FINDALL-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`b508c1e5`

## 1. 用户可见症状
1. 编辑公式时在画布上拖选只能插入「按下那一刻的单格」（`=SUM(` → `=SUM(B2`），松手拖出的
   `B2:C3` 矩形选区被丢弃，与 Excel 的 Point Mode 框选引用不一致。
2. 引用只追加在公式末尾，不从光标处插入；`F4` 只切换 `A1:B3` 中的最后一个端点，无法整体切换。
3. 编辑公式时点击其他工作表标签会直接退出编辑并丢弃草稿，无法跨表点选 `Sheet2!A1`。
4. 查找只扫描已加载 Tile（`findMatchingCells(activeData, ...)`），大表未滚动区域的命中被漏掉，
   命中数随滚动/加载状态变化而「跳项」。

## 2. 入口点
- `src/components/ed/sheet/hooks/useSheetPointerMachine.ts::handlePointerDown / handlePointerMove / handlePointerUp`
  （`editing && draftText.startsWith("=")` 单格插入分支）
- `src/sheet/interaction/SheetInteractionUtils.ts::toggleFormulaRefAbsolute`
- `src/components/ed/SheetEditor.tsx::commitInlineEdit / SheetTabBar.onSelectSheet`
- `src/components/ed/sheet/hooks/useSheetDataActions.ts::handleRunFind`
- `src/sheet/interaction/SheetDataOps.ts::findMatchingCells`

## 3. 相关规则
`BR-ED-DATA-011`（选区/公式编辑语义与会话写入）。查找定位沿用 ED-EDIT 链路的查询语义，
`findMatchingCells` 的只扫已加载 Tile 行为属实现缺陷，不新增规则 ID；无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`（公式输入、选区、跨表点选、查找定位）。

## 5. 生产者块
- `BR-ED-DATA-011-RB-ED-ED-EDIT-341` 位于 `src/components/ed/sheet/hooks/useSheetKeyboard.ts`（编辑态键盘）
- `BR-ED-DATA-011-RB-ED-ED-EDIT-342` 位于 `src/components/ed/sheet/hooks/useSheetDataActions.ts`（查找/替换命令）
- `src/components/ed/sheet/hooks/useSheetPointerMachine.ts`（指针状态机，新增 `point_ref` 状态）

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx`（草稿/编辑目标/光标位/跨表切换/提交）
- `src/components/ed/sheet/FormulaBar.tsx`、`src/components/ed/sheet/overlays/CellInlineEditor.tsx`（光标位回传）
- `src/sheet/interaction/SheetInteractionUtils.ts::toggleFormulaRefAbsolute`（`A1:B3` 整体切换）

## 7. 路径上的空规则块
`SheetInteractionUtils` 与 `SheetDataOps` 中的纯函数（`insertFormulaReference`、
`formatQualifiedFormulaRef`、`findMatchingCellsAuthoritative`）按 UTIL 处理，新增函数不引入 `@GOV` ID。

## 8. boundary 假设（lifecycle_assumption / document_snapshot）
- 查找改读权威会话：`document_snapshot=session`，`readXlsxSessionRange` 读的是草稿层权威值（含未保存修改），
  不再依赖前端 TileCache 的加载状态；不引入新的写路径。
- 公式点选只改 `draftText`（编辑草稿），提交仍走 `commitInlineEdit → commitXlsxTransaction`，`lifecycle_assumption=session_draft` 成立。

## 9. 运行时假设（caller_context / runtime_guard）
- `caller_context=SheetEditor`：编辑目标（sheetId/row/col）在进入编辑态时捕获，切表只改「视图工作表」，
  提交必须回到原目标表原格；`runtime_guard=readOnly` 时画布不进入编辑态，本单所有交互天然禁用。
- 查找在 `findOpen && !readOnly` 下触发；异步分块读取期间重复触发不得写入会话或脏态。
- 光标位只在编辑态有效，非编辑态插入路径不读它。

## 10. 疑似不变量破坏
- 不破坏「切表不丢未提交编辑」：跨表 Point Mode 仅在公式编辑（`draftText` 以 `=` 开头）时保留编辑态，
  非公式编辑仍沿用既有「切表取消编辑」语义。
- 不破坏「提交落回原目标格」：`commitInlineEdit` 显式使用进入编辑态时捕获的目标 sheet/row/col，
  避免切表后写到新表同名坐标。
- 不破坏查找上限：沿用既有 5000 行 / 128 列常量与提示文案。
- 不削弱数据验证拦截：提交换算目标表后仍走 `findDataValidationViolation`。

## 11. 任务目标与范围（WP-2.4B-5）
1. **公式框选引用**：编辑态且 `draftText` 以 `=` 开头时，从单元格按下拖拽形成矩形选区，
   松手在光标处插入 `A1:B3`（单格仍插 `A1`）；拖拽过程中实时更新引用文本。
2. **光标位插入**：公式引用插入位置改由编辑框光标位决定（越界落到末尾），插入后光标停在引用之后。
3. **`F4` 作用于区间整体**：`toggleFormulaRefAbsolute` 把 `A1:B3` 作为一个引用整体循环切换绝对/相对，
   保留 `Sheet2!` 前缀。
4. **跨表 Point Mode**：编辑公式时切表保留 `editing/draftText/光标位`，在另一张表点选插入
   `表名!A1`（必要时给表名加引号）；切回原表恢复草稿与编辑目标，提交落回原目标格。
5. **全表查找防跳项**：查找改为按工作表范围分块读取权威会话（`readXlsxSessionRange`）再匹配，
   结果按行列序稳定、不随 Tile 加载状态变化；上限与提示沿用既有常量。
6. **只读边界**：所有新增交互受 `readOnly`/`editing` 守卫，不引入写入或脏态。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/components/ed/SheetEditor.tsx`、`src/components/ed/sheet/hooks/useSheetPointerMachine.ts`、
`src/components/ed/sheet/hooks/useSheetDataActions.ts`、`src/components/ed/sheet/FormulaBar.tsx`、
`src/components/ed/sheet/overlays/CellInlineEditor.tsx`、`src/sheet/interaction/SheetInteractionUtils.ts`、
`src/sheet/interaction/SheetDataOps.ts`、`src/sheet/sheetCore.test.ts`、
`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src-tauri/**`、`src/sheet/renderer/**`、`FloatingChartLayer.tsx`（WP-2.4B-4 已收口）。

## 13. 验证计划
- `npx tsc --noEmit`（0 error）
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - 纯函数：光标位插入、`A1:B3` 整体 F4（含 `Sheet2!` 前缀）、权威分块查找 1200 行命中数与全表一致
  - 交互：框选插入 + F4；跨表点选保留草稿并提交回原表；1000 行以上工作表查找命中
- `npm run test:governance`（ED 计数同步后 30/30）
- `npm run governance:audit`（与基线失败集合比对，不新增 finding）
- `npm run test:plan -- --files <changed_files>`（结果存档 Runtime Report）
- 链路日志：无新增日志序列要求，不更新 triage 条目。
