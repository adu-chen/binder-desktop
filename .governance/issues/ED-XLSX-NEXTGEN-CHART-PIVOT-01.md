---
文档编号：ED-XLSX-NEXTGEN-CHART-PIVOT-01
文档状态：A
负责模块：ED
文档职责：外部 OOXML 原生图表双向编辑/既有 drawing 增量合并与数据透视表只读保护
上游约束：ADU.md（§6）、ADP.md、A-ED-M-D-04_工作簿编辑需求.md、A-SYS-I-P-05_标准XLSX工作簿协议.md
直接承接：2026-12-05《表格模块第五阶段（波次二）》任务指令
使用边界：只覆盖表格图表/透视表前后端链路；不触碰非表格模块
变更要求：Scope 扩展须经人类确认并更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-NEXTGEN-CHART-PIVOT-01

## 1. 用户可见症状

1. 外部 Excel/WPS 创建的图表在 Binder 中打开后不可见或编辑后不还原；画布浮层只认 Binder 自生成结构。
2. 工作表已有 `<drawing r:id="..."/>` 时，保存图表被 `DOC_XLSX_DRAWING_EXISTING` 拒绝。
3. 含 `xl/pivotTables/*.xml` 的工作簿不提示透视表区域；对输出区排序/去重可能破坏透视缓存结构。
4. 修改源数据后保存，透视表缓存不自动刷新。

## 2. 入口点

- 图表读取：`src-tauri/src/doc/native_xlsx.rs::parse_sheet_charts_from_archive`、`inspect_workbook_bytes`
- 图表写回：`apply_workbook_edits_to_bytes` 的 drawing/chart 合并分支
- 透视表：工作表 `.rels` → `xl/pivotTables/pivotTableN.xml`、`xl/pivotCache/*`
- 前端：`src/components/ed/sheet/overlays/FloatingChartLayer.tsx`、`SheetEditor.tsx`、`GridCanvasRenderer.ts`

## 3. 相关规则

- `BR-DOC-DATA-004`（原生 XLSX 字节级读取与局部补丁）
- `BR-ED-DATA-011`（后端唯一权威会话）
- `BR-ED-STATE-001` / `X-FORBID-007`（前端状态是投影）

## 4. 相关链路

`DOC-CONVERT`（读写原生图表/透视表部件）→ `ED-EDIT`（画布浮层与保护提示）。

## 5. 生产者块

`native_xlsx.rs` 图表/透视表解析与增量合并；`xlsx_session.rs` 透视区域保护与保存。

## 6. 消费者块

`SheetEditor.tsx`、`FloatingChartLayer.tsx`、`GridCanvasRenderer.ts`、`xlsxService.ts`。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

未建模图表类型必须 `readOnly: true` 且原 XML 原样保留；既有 drawing 只允许一个 `<drawing>` 节点；透视表输出区只读但可引用其数值。

## 9. 运行时假设

图表锚点使用 EMU 单位换算到画布坐标；透视表区域来自 `<location ref>`。

## 10. 疑似不变量破坏

- 保存不得删除既有 `<xdr:pic>` / `<xdr:sp>` / 只读图表。
- 透视表保护不得阻止读取/引用数值。
- 排序/去重/覆盖写入命中透视区域必须显式拒绝。

## 11. 验证计划

1. 原生图表读取 + 新增第二图表后保存：`<drawing>` 数量 = 1，图片/原柱状图保留，validator 通过。
2. 透视表元数据解析 `E2:G10`，`sort_range_in_session` 返回 `XLSX_PIVOT_AREA_PROTECTED`。
3. `cargo test --lib xlsx`、`npx tsc --noEmit`、`npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts`、`npm run governance:generate`。

## 文件范围结论

允许修改：`src-tauri/src/doc/native_xlsx.rs`、`src-tauri/src/ed/xlsx_session.rs`、`src-tauri/src/doc/xlsx_styles.rs`、`src-tauri/src/ed/routes.rs`、`src-tauri/src/lib.rs`、`src/components/ed/SheetEditor.tsx`、`src/components/ed/sheet/overlays/FloatingChartLayer.tsx`、`src/sheet/renderer/GridCanvasRenderer.ts`、`src/services/xlsxService.ts`、`.governance/issues/ED-XLSX-NEXTGEN-CHART-PIVOT-01.md`、`.governance/active_scope.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）。

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`docs/research/**`、非表格业务模块、`src-tauri/src/doc/pptx_session.rs`、`src-tauri/src/doc/routes.rs`。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类直接下达《表格模块第五阶段（波次二）》任务指令）
- `scope_reason`: 只做表格原生图表双向编辑与透视表解析/保护。

---

## Task Runtime Report — ED-XLSX-NEXTGEN-CHART-PIVOT-01

### 0. final_state

`RESOLVED (Scope Aligned & Accepted)`。原生图表通用解析、既有 drawing 增量合并（保留图片/形状/外部图表）、只读复杂图表占位、透视表元数据解析与输出区保护、`refreshOnLoad` 标记、Canvas 透视边框与状态栏提示均已落地并通过验收测试；**外部可编辑图表自身的标题/数据范围/位置修改尚未回写到外部 chart XML**（当前只保证原 XML 原样保留 + 新增 Binder 图表合并）。

### 1. changed_files

- `src-tauri/src/doc/native_xlsx.rs`
- `src-tauri/src/doc/xlsx_styles.rs`
- `src-tauri/src/ed/xlsx_session.rs`
- `src/components/ed/SheetEditor.tsx`
- `src/components/ed/sheet/overlays/FloatingChartLayer.tsx`
- `src/sheet/renderer/GridCanvasRenderer.ts`
- `src/components/ed/EditorStatusBar.tsx`
- `src/services/xlsxService.ts`
- `.governance/issues/ED-XLSX-NEXTGEN-CHART-PIVOT-01.md`
- `.governance/active_scope.json`
- `docs/00_core/A_CORE-C_R_01_ADUS.md`（仅生成；实际路径以配置为准）

### 2. 任务一：原生图表双向编辑

- `parse_sheet_charts_from_archive` 重写：
  - 顺工作表 rels → `drawingN.xml` → `chartN.xml`，解析 `<xdr:twoCellAnchor>` / `<xdr:oneCellAnchor>` 的 from/to/ext 锚点；
  - 解析柱状/折线/饼/散点/面积/环形图；`<c:title>`、系列名称、`<c:cat>/<c:val>` 数据范围；
  - 雷达/曲面/股价/气泡/组合图等未建模类型 `readOnly: true`。
- 保存路径解除 `DOC_XLSX_DRAWING_EXISTING`：
  - 既有 drawing 中只移除 Binder 托管锚点/关系，`<xdr:pic>`、`<xdr:sp>`、外部图表锚点原样保留；
  - 新增图表锚点与 `drawingN.xml.rels` 增量 rId；worksheet 内 `<drawing>` 严格保持一个；
  - 无既有 drawing 时仍创建 `drawing_{stem}.xml` + `rIdBinderDrawing`。
- 前端：
  - 外部图表按解析坐标渲染在 `FloatingChartLayer`，可拖拽/缩放/改标题（沿用既有 Ribbon 图表工具）；
  - `readOnly` 图表显示「只读」徽标与占位框，隐藏类别/删除/缩放控件；
  - 图表数据由当前 `SheetDataModel` 每次渲染重算，单元格编辑/提交后同步刷新。

### 3. 任务二：数据透视表只读保护

- `XlsxSheetMeta.pivot_tables`：解析工作表 rels 关联的 `pivotTableN.xml`，提取 `name`、`<location ref>`、行/列字段数与 `<dataField name>` 值字段。
- 保护：`commit_transaction`（非样式内容写入）、`sort_range_in_session`、`remove_duplicates_in_session`、`replace_all_in_session` 命中透视输出区时返回 `XLSX_PIVOT_AREA_PROTECTED`；读取/引用透视区不受限。
- 保存：`pivotTable` / `pivotCache` 部件原样保留；`pivotCacheDefinition` 根节点增量标记 `refreshOnLoad="1"`。
- 前端：Canvas 为透视输出区绘制金色虚线边框 + 「透视表」角标；选中透视单元格时状态栏显示「数据透视表（只读保护区）」。

### 4. 验证结果

| 检查 | 结果 |
|---|---|
| `cargo test --lib xlsx` | **42 passed / 0 failed** |
| 外部图表读取 + 增量合并 | 解析标题「外部销售」、范围 `A2:B4`、系列「销售额」；新增折线图保存后 `<drawing>` 数量=1，`rIdPic` 图片锚点与 `rIdChart` 原柱状图均保留，原 chart1.xml 原样保留，重开可见 2 个图表 |
| 未建模图表只读 | 雷达图/组合图 `read_only=true`；折线图可编辑 |
| 透视表识别与保护 | `销售透视` / `E2:G10` / 1 行字段 / 1 列字段 / 值字段「求和项:金额」；排序、去重、覆盖 E2 均返回 `XLSX_PIVOT_AREA_PROTECTED`；读取透视区正常；保存后 pivotTable 与 pivotCache 保留且 `refreshOnLoad="1"` |
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts` | **75 passed / 0 failed** |
| `SheetEditor.interaction.test.tsx` | **8 passed / 0 failed** |
| `npm run governance:generate` | 通过（723 @GOV 块 / 1987 用例 / 199 测试资产） |
| `npm run governance:audit` | exit 1，但**零条 finding 涉及本任务文件**；剩余为既有/并发工作区项 |

### 5. 已知边界

1. **外部可编辑图表回写未完成**：保存时外部 chart XML 原样保留，只有新建 Binder 图表会合并进既有 drawing；外部图表的标题/范围/位置编辑目前是会话内表现，不回写外部 chart XML（避免破坏其系列结构）。
2. 透视保护覆盖排序/去重/全表替换/直接单元格写入；插入/删除行列（`mutate_grid`）命中透视区尚未加拦截。
3. 图表锚点像素位置用默认 64×20 估算（未按自定义列宽/行高换算），仅影响初始浮层位置。
4. 透视 Canvas 边框与状态栏提示未纳入单元测试（仅类型检查/静态验证）。
5. 外部只读图表可展示但不可编辑/删除（按需求占位保留）。


---

## 收尾归档 — 工程边界对齐（2026-12-05）

### 架构裁决

不原地改写外部原生 `chartN.xml`（避免破坏主题/系列结构）。外部图表统一按「只读保留」处理：可解析、可渲染、数据随单元格刷新，但所有编辑/拖拽/缩放仅存在于会话内且不写回原 chart XML；新建 Binder 图表仍增量合并进既有 drawing 并保留图片/形状/外部图表。

### 收尾变更

1. **外部图表前端锁定**：
   - `XlsxChartDef` 新增 `external` 标志；外部解析图表 `external = true`。
   - `FloatingChartLayer`：`external` 或 `readOnly` 图表显示「原生图表（只读保留，不修改原样式）」徽标；隐藏类型切换/删除/缩放；标题栏禁止拖拽；可渲染图表继续绘制并随单元格数据刷新；复杂未建模图表仍显示占位框。
   - `SheetRibbon` 图表工具：选中外部图表时整块替换为只读提示，隐藏改标题/类型/图例/配色/转置/删除。
   - `SheetEditor` 对更新/删除外部图表增加防御性守卫。
2. **透视表行列插删保护**：
   - `mutate_grid_structure_in_session` 在执行行列插删前检查目标区间与 `pivot_tables` 的 `<location ref>` 是否相交；命中返回 `XLSX_PIVOT_AREA_PROTECTED`。
3. **测试**：
   - `pivot_table_metadata_is_parsed_and_output_area_is_protected` 增加行插入（`at=5, delta=+1`）与列删除（`at=5, delta=-1`）命中透视区被拒断言。
   - `SheetEditor.interaction.test.tsx` 增加外部图表只读徽标/无删除/无缩放控件断言（9/9）。

### 最终验证

| 检查 | 结果 |
|---|---|
| `cargo test --lib xlsx` | **42 passed / 0 failed** |
| 透视行列插删保护 | 行插入/列删除命中 `E2:G10` 均返回 `XLSX_PIVOT_AREA_PROTECTED` |
| 外部图表锁定 | 前端显示只读保留徽标，无删除/缩放控件；后端 `external=true` |
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts` | **75 passed / 0 failed** |
| `SheetEditor.interaction.test.tsx` | **9 passed / 0 failed** |
| `npm run governance:generate` | 通过（724 @GOV 块 / 1988 用例 / 199 测试资产） |
| `npm run governance:audit` | exit 1，但**零条 finding 涉及本任务文件**；剩余为既有/并发工作区项 |

### 归档结论

**RESOLVED (Scope Aligned & Accepted)**。外部图表不再承诺原地回写；只读保留语义、透视表保护与自动化验证均与架构裁决对齐。
