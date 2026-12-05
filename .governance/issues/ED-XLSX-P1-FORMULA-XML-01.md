---
文档编号：ED-XLSX-P1-FORMULA-XML-01
文档状态：A
负责模块：ED
文档职责：BXlsx 增量公式重算、局部公式缓存失效与 XML 子区块无损补丁的 Issue Trace 与 Scope Lock
上游约束：docs/01_modules/SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md、docs/01_modules/ED/xlsx/A-ED-M-D-04_工作簿编辑需求.md、ADU.md（§6）、ADP.md
直接承接：2026-12-05《表格模块全链条审计报告》P1-1 / P1-2 / P1-4 / P1-5 / P1-6 / P1-9
使用边界：只覆盖公式增量重算、保存时公式 `<v>` 缓存精准失效、`<cols>`/`<sheetPr>`/`<autoFilter>`/`<dataValidations>`/`<conditionalFormatting>`/`<drawing>` 的节点级补丁；不改 AI 提案、排序语义、渲染底座与预览
变更要求：Scope 扩展须按 ADP §3.3 经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-P1-FORMULA-XML-01

## 1. 用户可见症状

1. 输入 `=SUM(...)` 或修改上游单元格后，公式格长期显示公式原文（灰字 `=SUM(...)`），必须切表/重载才出结果。
2. 保存后，未被修改的公式在 PRV 只读预览与 AI（calamine）读取中变成空白：保存时整表公式 `<v>` 缓存被无差别剥离。
3. 调整列宽/隐藏列、改标签色、改筛选范围、增删数据验证或条件格式后，原表自带的列级样式、`pageSetUpPr`、`filterColumn`、图标集/公式条件格式、非 list 验证规则被整段删除。
4. 给已有原生绘图（图片/形状/图表）的工作表插入 Binder 图表时，会写出两个 `<drawing>` 节点（违反 ECMA-376 单 `<drawing>` 约束）。

## 2. 入口点

- 公式输入：`src/components/ed/SheetEditor.tsx::commitInlineEdit` → `commitXlsxTransaction` → `ed.xlsx_commit_tx` → `src-tauri/src/ed/xlsx_session.rs::commit_transaction`。
- 撤销/重做：`SheetEditor::handleUndo/handleRedo` → `ed.xlsx_undo/redo` → `step_history`。
- 排序：`SheetEditor::handleSort` → `ed.xlsx_sort_range` → `sort_range_in_session`。
- 保存：`SheetEditor::handleSave` → `edService::saveExternalInBackground` → `ed.xlsx_save_session` → `save_session` → `src-tauri/src/doc/native_xlsx.rs::apply_workbook_edits_to_bytes` / `patch_worksheet_xml`。
- 元数据写回：`ed.xlsx_set_layout` → `commit_layout_update` → 保存侧 `patch_worksheet_cols_with_hidden` / `patch_worksheet_tab_color` / `patch_worksheet_auto_filter` / `patch_worksheet_data_validations` / `patch_worksheet_conditional_formats` / `patch_worksheet_drawing_ref`。

## 3. 相关规则

- `BR-ED-DATA-011`（工作簿后端唯一权威会话、事务日志、唯一撤销栈、按范围读取合并磁盘基线与未保存增量）
- `BR-DOC-DATA-004`（原生 XLSX 字节级局部补丁、公式缓存失效、ECMA-376 写后校验）
- `BR-WS-PERSIST-001`（WS 原子落盘）
- `X-FORBID-007`（前端会话状态是投影，不另立权威落盘态）
- `X-FORBID-004`（工作区边界）

## 4. 相关链路

`ED-EDIT` → `WS-SAVE`；`ED-EDIT` → `DOC-CONVERT`（保存时的字节级子区块补丁与校验）。

## 5. 生产者块

- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-301` / `-302` / `-303` / `-304` / `-305` / `-321` 位于 `src-tauri/src/ed/xlsx_session.rs`
- `BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303`、`-EFFECT-DOC-DOC-CONVERT-304` 位于 `src-tauri/src/doc/native_xlsx.rs`
- `BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-308` 位于 `src-tauri/src/doc/xlsx_formula.rs`
- `BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-310` 位于 `src-tauri/src/doc/xlsx_styles.rs`
- 本次不新增 `@GOV` 代码块 ID；复用上述已登记块，仅扩展其实现边界（boundary 语义不变：仍是「磁盘基线 + 会话增量」「字节级局部补丁」）。

## 6. 消费者块

- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-305`（保存，消费 journal 与本次新增的 dirty formula 坐标）
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-304`（撤销/重做，消费增量重算结果）
- `src/components/ed/SheetEditor.tsx` 消费 `affectedCells`（直接更新 TileCache 并重绘 Canvas）

## 7. 路径上的空规则块

无。路径上的 `@GOV` 块均已有非空 `rules:`。

## 8. boundary 假设

路径上的块未声明 `lifecycle_assumption=` / `document_snapshot=` 字段；本次改动不改变「磁盘基线 + 会话增量」与「保存时字节级局部补丁」的边界语义。新增的 `dirty_formula_coords` 是会话内存派生状态，不进入磁盘格式、不改变公开快照字段。

## 9. 运行时假设

- `read_range_with_session` / `collect_session_range_cells` 每次从磁盘读基线再叠加 `overlay`；增量重算必须使用同一真值来源。
- `FormulaDepGraph` 为工作表级依赖图；跨表引用仍由读取路径的 `evaluate_sheet_cells_with_workbook` 兜底，提交时不做跨表下游重算（已知边界）。
- 保存路径的 `apply_workbook_edits_to_bytes` 必须保持纯函数：不写盘、不读会话注册表。

## 10. 疑似不变量破坏

- 未受影响公式的 `<v>` 缓存必须逐字节保留（P1-1）。
- 增量重算不得改变 `revision` 之外的会话状态；不得把未受影响的公式标脏。
- XML 子区块补丁后必须保持 XML 良构并通过 `xlsx_validator::validate_xlsx_bytes`；不得丢弃未建模属性/规则。
- 工作表内 `<drawing>` 数量必须 ≤ 1；无法合并时返回保护性错误而非写出非法 XML。
- 未发现其他不变量破坏风险。

## 11. 验证计划

1. Rust 定向单测：
   - 增量重算：A1=10、B1=SUM(A1,5)、C1=B1*2 → 改 A1=20 后 `affectedCells` 同时包含 A1/B1=25/C1=50；
   - 局部缓存保真：Z1=100+200（原缓存 300）与 B1=A1+1；改 A1 保存后用 calamine 重开，Z1 仍为 300；
   - XML 无损：含 `<col style="3">`、`pageSetUpPr`、`iconSet` 条件格式、既有 `<drawing r:id="rId1"/>` 的工作表，执行列宽 + 标签色 + 新增序列验证后，上述节点保留且 `<drawing>` 计数 ≤ 1；
   - `<autoFilter>` 改范围时保留范围内 `filterColumn`；外部绘图 + 新增 Binder 图表返回保护性错误。
2. 前端：`npx tsc --noEmit`、`npx vitest run src/sheet/sheetCore.test.ts`；更新过时的 `ED-BXLSX-FOUNDATION-01` 断言。
3. 治理：`npm run governance:generate`；`npm run governance:audit` 不得新增本任务相关 finding。
4. `cargo test --lib ed::xlsx_session::tests` 与 `cargo test --lib doc::native_xlsx::tests` 定向通过。

## 文件范围结论

允许修改：

- `src-tauri/src/ed/xlsx_session.rs` — `dirty_formula_coords`、增量下游重算接入 commit/undo/redo/sort、保存传参
- `src-tauri/src/doc/native_xlsx.rs` — `patch_worksheet_xml` 精准缓存失效、5 处子区块补丁、drawing 保护
- `src-tauri/src/doc/xlsx_formula.rs` — 单坐标公式求值辅助（供直接修改的公式格）
- `src-tauri/src/doc/xlsx_styles.rs` — 未建模 DV/CF 原始 XML 透传字段
- `src/components/ed/EditorControls.test.tsx` — 更新过时的 Canvas 断言
- `.governance/issues/ED-XLSX-P1-FORMULA-XML-01.md` — 本文件
- `.governance/active_scope.json` — Scope Lock 记录
- `docs/00_core/A-CORE-C-R-01_ADUS.md` — 仅由 `governance:generate` 刷新

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`docs/00_core/A-CORE-C-P-01_APC.md`、`governance.config.json`、`docs/research/**` 与非表格模块代码。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（授权来源：2026-12-05 人类直接下达《表格模块第二阶段》任务指令）
- `scope_reason`: 仅修复审计确认的 P1 公式联动/缓存保真与 XML 子区块重写问题，不跨模块。

---

## Task Runtime Report — ED-XLSX-P1-FORMULA-XML-01

### 0. final_state

`READY`。实现与定向验证完成；全量仓库的 AG/PPTX/Cloud 既有失败与治理审计既有 findings 按人类明确裁决（2026-12-05「另案处理」）不纳入本工作包，已记入 `unresolved_items`。

### 1. changed_files

- `src-tauri/src/ed/xlsx_session.rs`
- `src-tauri/src/doc/native_xlsx.rs`
- `src-tauri/src/doc/xlsx_formula.rs`
- `src-tauri/src/doc/xlsx_styles.rs`
- `src/sheet/sheetCore.test.ts`
- `src/components/ed/EditorControls.test.tsx`
- `.governance/issues/ED-XLSX-P1-FORMULA-XML-01.md`
- `.governance/active_scope.json`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅 `governance:generate` 刷新）

### 2. 实现摘要

1. **增量重算**：`XlsxSession` 新增 `dirty_formula_coords`；`commit_transaction` / `step_history` / `sort_range_in_session` 在锁外调用 `recalculate_dependents` + `evaluate_cells_at`，把直接修改格与其拓扑下游公式格合并进 `affectedCells`。公式依赖图在每次变更时从「磁盘基线 + overlay」按需构建，天然同步增删改三种边。
2. **局部缓存失效**：`apply_workbook_edits_to_bytes` 新增 `dirty_formula_coords` 入参；`patch_worksheet_xml` 只对命中坐标的公式格剥离 `<v>`，未命中行保持字节级原样拷贝；`report.invalidated_formula_caches` 为实际剥离数。保存成功后按坐标差集清理，不误删并发提交新增的脏坐标。
3. **XML 子区块**：
   - `<cols>` 逐列展开原 `<col>` 属性并按列合并/拆分连续区间，保留 `style/bestFit/outlineLevel/...`；
   - `<sheetPr>` 仅增删改 `<tabColor>` 子节点，保留 `pageSetUpPr/outlinePr/codeName`；
   - `<autoFilter>` 同 ref 保留全部 `filterColumn`，ref 收窄时按绝对列过滤并重写 `colId`；
   - `<dataValidations>` 保留非 list 原始规则并合并 app list 规则；`<conditionalFormatting>` 保留 iconSet/expression 等未建模规则原始片段；
   - `<drawing>` 检测任意既有引用；原表已有原生绘图且要写 Binder 图表时返回 `DOC_XLSX_DRAWING_EXISTING`，杜绝双 `<drawing>`。
4. **读取期透传**：`XlsxSheetExtras` 新增 `raw_data_validations` / `raw_conditional_formats`，单次遍历收集原始片段（不影响打开性能基准）。
5. **前端**：`applyAffected` 已能直接写入下游公式格最新值（新增回归断言）；`ED-BXLSX-FOUNDATION-01` 旧断言改为 Canvas 宿主断言。

### 3. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| Rust 定向（全部 xlsx） | `cargo test --lib xlsx` | **30 passed / 0 failed** |
| Rust 定向（ED 模块） | `cargo test --lib ed::` | **13 passed / 0 failed** |
| Rust 定向（native_xlsx） | `cargo test --lib doc::native_xlsx::tests` | **7 passed / 0 failed** |
| 增量重算用例 | `commit_recalculates_downstream_formulas_in_affected_cells` | A1/B1(25)/C1(50) 同时在 affected，cache_state=Verified |
| 局部缓存保真用例 | `save_strips_only_dirty_formula_cache_and_keeps_unrelated_cached_value` | 保存后 `invalidated_formula_caches == 1`；原始 XML 保留 `<c r="Z1"><f>100+200</f><v>300</v></c>`；calamine 重开读到 Z1=300，B1 为空 |
| XML 无损用例 | `xml_sub_block_patches_preserve_unknown_attributes_and_unmodeled_rules` | `style="3"`/`bestFit`/`pageSetUpPr`/`outlinePr`/`iconSet`/`type="whole"` 保留；旧 list 规则移除；`filterColumn colId=2` 移除；`<drawing` 计数 == 1；通过 `validate_xlsx_bytes` |
| 绘图保护用例 | `adding_binder_chart_to_sheet_with_existing_drawing_is_rejected` | 返回 `DOC_XLSX_DRAWING_EXISTING` |
| 新增图表用例 | `adding_chart_to_sheet_without_drawing_writes_single_drawing_node` | `<drawing` 计数 == 1 |
| 前端类型 | `npx tsc --noEmit` | **passed（0 errors）** |
| 表格内核 | `npx vitest run src/sheet/sheetCore.test.ts` | **7 passed / 0 failed** |
| BXLSX 组件 | `npx vitest run src/components/ed/EditorControls.test.tsx -t "ED-BXLSX-FOUNDATION-01"` | **1 passed** |
| 治理生成 | `npm run governance:generate` | passed（693 @GOV 块，1911 用例） |
| 治理审计 | `npm run governance:audit` | failed（exit 1）；**无任何涉及本任务文件的 finding**，剩余为既有/并发工作区项（CHAIN integration_test、AG 重复 code、AG 规则覆盖、测试文件预算、未登记 owner） |

### 4. 已知边界与未验证项

1. **真实 WKWebView 未手测**：输入公式即时出值、改上游下游秒变、保存后 Excel 重开、含原生绘图工作表插图表均只经自动化与代码走查。
2. **跨表下游重算未纳入提交路径**：`FormulaDepGraph` 为工作表级；跨表引用仍由读取路径的 `evaluate_sheet_cells_with_workbook` 兜底，提交时的增量重算只覆盖同表下游。
3. **每次提交重读工作簿**：增量重算按需读取磁盘基线（大文件会增加单次提交延迟）；后续可考虑会话级字节/解析缓存。
4. **低层辅助函数语义**：`apply_cell_patches_to_bytes` 无法得知下游依赖，只把直接补丁坐标视为脏；完整依赖失效需走权威会话保存路径。
5. **绘图合并策略**：按任务允许的「保护性错误」路径实现，不做既有 drawing 锚点合并；原表有绘图时插入 Binder 图表会被明确拒绝。
6. **全量仓库/审计既有红**：按人类裁决不纳入本工作包。
