---
文档编号：ED-XLSX-NEXTGEN-FORMULA-PAGESETUP-01
文档状态：A
负责模块：ED
文档职责：工作簿级跨表公式依赖图/重算联动与原生 OOXML 页面设置读写
上游约束：ADU.md（§6）、ADP.md、A-ED-M-D-04_工作簿编辑需求.md、A-SYS-I-P-05_标准XLSX工作簿协议.md
直接承接：2026-12-05《表格模块第五阶段（波次一）》任务指令
使用边界：只覆盖表格公式引擎/会话/原生 XLSX 样式与页面设置、表格前端缓存；不触碰非表格模块
变更要求：Scope 扩展须经人类确认并更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-NEXTGEN-FORMULA-PAGESETUP-01

## 1. 用户可见症状

1. `Sheet2!A1 = SUM(Sheet1!B1:B10)` 时，修改 `Sheet1!B2` 后 `Sheet2!A1` 不重算；保存后文件里仍是旧 `<v>` 缓存，外部 Excel/PRV 看到旧值。
2. 跨表循环引用（`Sheet1!A1 -> Sheet2!A1 -> Sheet1!A1`）可能触发递归/重复求值，缺少显式错误标记。
3. 重命名/删除被引用工作表后，下游公式不更新或仍指向旧表名。
4. 页面设置只存在会话内存；重新打开文件或外部 Excel 打开时纸张/方向/边距/打印区域全部丢失。
5. 前端只把 `affectedCells` 应用到当前表；其他表已加载 tile 不刷新，切表后看到旧值。

## 2. 入口点

- 公式引擎：`src-tauri/src/doc/xlsx_formula.rs`
- 会话重算/事务：`src-tauri/src/ed/xlsx_session.rs`（`commit_transaction`、`step_history`、`sort_range_in_session`、`replace_all_in_session`、`remove_duplicates_in_session`）
- 原生 XML：`src-tauri/src/doc/native_xlsx.rs`、`src-tauri/src/doc/xlsx_styles.rs`
- 前端缓存：`src/sheet/model/TileCache.ts`、`src/components/ed/SheetEditor.tsx`

## 3. 相关规则

- `BR-ED-DATA-011`（后端唯一权威会话、事务日志、唯一撤销栈）
- `BR-DOC-DATA-004`（原生 XLSX 字节级读取与局部补丁）
- `BR-ED-STATE-001` / `X-FORBID-007`（前端状态是投影）
- 页面设置写回须保持 ECMA-376 `<worksheet>` 子元素顺序与未知属性。

## 4. 相关链路

`ED-EDIT` → `DOC-CONVERT`（公式重算 → 原生 XLSX 补丁 → 保存校验）。

## 5. 生产者块

- `xlsx_formula.rs` 工作簿级依赖图/求值
- `xlsx_session.rs` 全工作簿重算编排与脏公式坐标
- `native_xlsx.rs` 页面设置 XML 增量补丁
- `xlsx_styles.rs` 页面设置解析

## 6. 消费者块

`SheetEditor.tsx`（跨表 affectedCells 应用）、`TileCache.ts`（按 sheetId 更新/失效）、保存/导出链路。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

跨表依赖图与页面设置解析是派生缓存，真值仍是各工作表 XML；循环引用必须返回确定错误态而不是递归。

## 9. 运行时假设

- 工作簿级坐标 `(sheet_id, row, col)` 为唯一公式节点标识。
- Sheet 名称匹配大小写不敏感；重命名后依赖图名称映射同步更新。
- 页面设置写回只允许增量补丁，不重写整个 `<worksheet>`。

## 10. 疑似不变量破坏

- 未受影响的公式 `<v>` 缓存不得被剥离。
- 既有 `<tabColor>`、`<headerFooter>`、`<drawing>`、未知属性必须保留。
- 跨表重算结果必须与一次全量求值一致。

## 11. 验证计划

1. Rust：跨表链式重算（Sheet1→Sheet2→Sheet3）、循环保护、页面设置往返 + `<tabColor>`/`<headerFooter>` 保留。
2. `cargo test --lib xlsx`、`npx tsc --noEmit`、`npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts`、`npm run governance:generate`。

## 文件范围结论

允许修改：`src-tauri/src/doc/xlsx_formula.rs`、`src-tauri/src/ed/xlsx_session.rs`、`src-tauri/src/doc/xlsx_styles.rs`、`src-tauri/src/doc/native_xlsx.rs`、`src-tauri/src/doc/xlsx_validator.rs`、`src-tauri/src/ed/routes.rs`、`src-tauri/src/lib.rs`、`src/sheet/model/TileCache.ts`、`src/components/ed/SheetEditor.tsx`、`src/services/xlsxService.ts`、`.governance/issues/ED-XLSX-NEXTGEN-FORMULA-PAGESETUP-01.md`、`.governance/active_scope.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）。

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`docs/research/**`、非表格业务模块。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类直接下达《表格模块第五阶段》任务指令）
- `scope_reason`: 只做表格跨表公式实时联动与页面设置原生 OOXML 读写。

---

## Task Runtime Report — ED-XLSX-NEXTGEN-FORMULA-PAGESETUP-01

### 0. final_state

`RESOLVED`。2026-12-05 人类验收放行。跨表公式依赖图/实时联动、工作表改名/删除引用处理、前端跨表 TileCache 更新、页面设置原生 OOXML 读写均已实现并通过定向验证；无本任务相关 audit finding。

### 1. changed_files

- `src-tauri/src/doc/xlsx_formula.rs`
- `src-tauri/src/doc/xlsx_styles.rs`
- `src-tauri/src/doc/native_xlsx.rs`
- `src-tauri/src/ed/xlsx_session.rs`
- `src/sheet/model/TileCache.ts`
- `src/components/ed/SheetEditor.tsx`
- `src/components/ed/sheet/hooks/useSheetDataActions.ts`
- `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `.governance/issues/ED-XLSX-NEXTGEN-FORMULA-PAGESETUP-01.md`
- `.governance/active_scope.json`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）

### 2. 任务一：工作簿级跨表公式联动

- `xlsx_formula.rs` 新增 `WorkbookCellCoord`、`collect_workbook_refs`、`WorkbookDepGraph`：
  - 支持 `Sheet2!A1`、`'带 空格'!$B$2:$C$3`、大小写不敏感表名、同表 `A1:B2`；
  - 跨表引用按 `sheet_id` 建边，`downstream_topo_order` 返回可求值顺序与环/环下游集合；
  - 未解析表名进入 `broken`，用于删除工作表后的 `#REF!`。
- 会话层新增 `recalculate_requests_workbook`：加载全工作簿 → 建图 → 多轮跨表展开求值（最多「工作表数 + 1」轮）→ 环节点/失效引用标 `#REF!`；结果按 `sheetId` 合并进 `affectedCells` 与 `dirty_formula_coords`。
- 已接入 `commit_transaction`、`step_history`（undo/redo）、`sort_range_in_session`、`replace_all_in_session`、`remove_duplicates_in_session`（均由 `recalculate_and_record` 统一走工作簿级重算）。
- 工作表改名：先记录旧名，结构改写后用单条事务把所有公式中的旧表名改写为新名（保留引用后缀），并触发重算。
- 工作表删除：删除后把引用旧表名的公式改写为 `#REF!A1`，显式标错并纳入 affected/dirty；同时修复 `delete_sheet_from_bytes` 把 `<Relationships>` 误当成 `<Relationship>` 导致 workbook rels 被破坏的既有 bug。
- 前端：`TileCache.ts` 新增 `applyAffectedAcrossModels`；`SheetEditor` 用 `applyAffectedCells` 按 `sheetId` 分发，切换工作表即可看到跨表最新值；未加载表不写缓存，切表时从权威会话重读。

### 3. 任务二：页面设置原生 OOXML 读写

- `xlsx_styles.rs` 新增 `XlsxPageMargins`、`parse_sheet_page_setup`：解析 `<pageMargins>`、`<pageSetup>`、`<sheetPr><pageSetUpPr fitToPage>`，并派生 `orientation/paperSize/margin/fitToPage`。
- `native_xlsx.rs`：
  - `parse_workbook_print_areas` 解析 `xl/workbook.xml` 的 `_xlnm.Print_Area`（`localSheetId` → sheet_id，归一化为 `A1:C10`）；
  - `inspect_workbook_bytes` 将页面设置 + 打印区域写入 `XlsxSheetMeta.page_setup`；
  - `patch_worksheet_page_setup` 增量更新/插入 `<pageMargins>`、`<pageSetup>`、`<sheetPr><pageSetUpPr>`，保留未知属性与 `<headerFooter>`/`<tabColor>`；
  - `patch_workbook_print_areas` 增量增删改 `_xlnm.Print_Area`，保留用户自定义命名区域；
  - `apply_workbook_edits_to_bytes` 在保存时应用上述补丁；页面设置变更现在推进 `revision` 进入脏态。
- 页面设置写回顺序：`<pageMargins>` → `<pageSetup>` → `<headerFooter>`（插入锚点保证 Schema 顺序）。

### 4. 验证结果

| 检查 | 结果 |
|---|---|
| `cargo test --lib xlsx` | **40 passed / 0 failed** |
| 跨表链式重算 `cross_sheet_chain_recalculates_downstream_and_strips_stale_cache` | Sheet1!A1 10→20 后 Sheet2!B1=40、Sheet3!C1=45；undo 回 20/25、redo 回 40/45；保存后 calamine 读到两表缓存均为 Empty 且公式仍在 |
| 跨表循环保护 `cross_sheet_cycle_is_marked_ref_and_never_hangs` | 两表互引返回双方 `Error("#REF!")`，无死循环/panic |
| 页面设置往返 `page_setup_roundtrips_through_native_ooxml_and_preserves_tab_color_and_header_footer` | 重开解析 orientation/paperSize/margin/fit/printArea 一致；`tabColor` 与 `headerFooter` 原文保留；`_xlnm.Print_Area` 落盘 |
| 改名/删除 `rename_and_delete_sheet_rewrite_cross_sheet_refs` | 改名后公式变 `数据!A1` 且值保持；删除后公式变 `#REF!A1`、值为 `#REF!`、旧缓存剥离 |
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts` | **75 passed / 0 failed** |
| `SheetEditor.interaction.test.tsx` | **8 passed / 0 failed**（新增跨表 affectedCells 缓存更新用例） |
| `npm run governance:generate` | 通过（709 @GOV 块 / 1975 用例） |
| `npm run governance:audit` | exit 1，但**零条 finding 涉及本任务文件**；剩余为既有/并发工作区项 |

### 5. 已知边界

1. 工作簿级重算会加载全部工作表并对所有公式做多轮展开；总单元格超过 20 万时回退单表快路径，超大工作簿的跨表联动可能不完整（显式规模上限）。
2. 改名/删除的公式改写是结构保存后的第二条可撤销事务，会使会话进入未保存脏态；若目标公式位于受保护表/合并非锚格导致改写事务被拒，函数返回结构快照，旧引用保留。
3. 打印区域仅支持单矩形（`A1:C10`）；多区域打印区域未建模。
4. 前端只更新已建立的内存模型；未加载表在切表时从会话重读（不缓存旧值）。
5. `#REF!` 检测基于公式文本子串，极端字符串字面量包含 `#REF!` 时会误标错误。


### 6. 验收归档

2026-12-05 人类验收放行，波次二转入 `ED-XLSX-NEXTGEN-CHART-PIVOT-01`。
