# Issue Trace: ED-XLSX-WP2-3-VISUAL-FIDELITY-01

## 1. 用户可见症状
打开真实业务 `.xlsx`（使用 Office 主题色 + tint 的模板）时，单元格字色/填充色与 Excel 明显不一致（主题色被硬编码近似值替代、tint 深浅完全丢失）；
数字格式显示不全（`[h]:mm:ss` 纯时长显示成日期、`(#,##0.00)` 负数丢失括号、会计格式金额不对齐、`[>=10000]0.00,,"万"` 中文万亿缩放显示为原始数、四段式 `pos;neg;zero;text` 的文本段被忽略）；
合并单元格只有锚格样式的外框（真实外框在边缘格上）、居中对齐文字不会向两侧空邻格溢出、`textRotation` 旋转文本完全不渲染；
窗口在 Retina/外接屏之间移动后画布模糊（`devicePixelRatio` 变化无重绘）；打印预览只有纯文本与统一边框，丢失样式/合并格，且不重复 `Print_Titles` 表头行。

## 2. 入口点
- `src-tauri/src/doc/native_xlsx/reader.rs::inspect_workbook_bytes` → `crate::doc::xlsx_styles::parse_styles_xml`（无主题调色板）
- `src-tauri/src/doc/xlsx_styles.rs::extract_color_from_attrs`（`theme` 走硬编码兜底、忽略 `tint`）
- `src/sheet/model/NumFmtEngine.ts::formatCellForCanvas`
- `src/sheet/renderer/GridCanvasRenderer.ts::renderSpreadsheetCanvas` / `paintQuadrant`
- `src/components/ed/SheetEditor.tsx::paintCanvas`（DPR 仅在绘制时读取）与打印预览 JSX（`printMatrix` → 纯文本 `<table>`）

## 3. 相关规则
- `BR-DOC-DATA-004`（OOXML 原生读写与保真）
- `BR-ED-DATA-011`（工作簿会话读取语义；本单只读展示层，不改事务语义）
- 无 RULE_MISSING。

## 4. 相关链路
`DOC-CONVERT → ED-EDIT`；`PRV-VIEW` 经共享 `<SheetCanvasViewport />` 同时受益。

## 5. 生产者块
- `BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-302` 位于 `src-tauri/src/doc/native_xlsx/reader.rs::inspect_workbook_bytes`
- `BR-ED-DATA-011-QUERY-ED-ED-EDIT-302` 位于 `src-tauri/src/ed/xlsx_session/data_ops.rs::read_range_with_session`
- `BR-ED-DATA-011-RB-ED-ED-EDIT-343` 位于 `src/components/ed/sheet/hooks/useSheetViewport.ts`

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx::paintCanvas`（Canvas 主绘制）
- `src/components/prv/PrvPanel.tsx`（只读 `.xlsx` 统一预览，经共享视口）
- 打印预览 JSX（`SheetEditor.tsx` 内 `sheet-print-overlay`）

## 7. 路径上的空规则块
新增 `xlsx_styles.rs` 内的 `parse_theme_palette` / `resolve_theme_color` 为 `BR-DOC-DATA-004` 下的 QUERY 块；
`NumFmtEngine.ts` / `GridCanvasRenderer.ts` 为既有 `BR-ED-DATA-011` 链路上的纯展示 UTIL/QUERY 逻辑，不新增 `@GOV` ID。

## 8. 任务目标与范围
执行总体方案 v1.1 Phase 2 **`WP-2.3`（渲染视觉保真升维）**：

1. **`xl/theme/theme1.xml` 12 主题色 + `tint` 调色板**（`xlsx_styles.rs`、`native_xlsx/reader.rs`）：
   - 解析 `a:clrScheme` 的 lt1/dk1/lt2/dk2/accent1-6/hlink/folHlink（含 `a:sysClr` 的 `lastClr`），得 `XlsxThemePalette`；
   - `parse_styles_xml_with_theme` 用真实调色板解析 `<color theme="N" tint="±x"/>`（ECMA-376 `tint` 为 double：>0 向白插值、<0 向黑插值），保留 `parse_styles_xml` 兼容包装；
   - 无 theme part 时按 Office 默认证书调色板兜底。
2. **重构 `NumFmtEngine.ts`**：纯时间/时长（`[h]:mm:ss`）、括号负数（`(#,##0.00)`）、会计对齐（`_`/`*` 填充）、中文万/亿（缩放逗号 + `[>=…]` 条件段）、四段式 `pos;neg;zero;text`、颜色段（`[Red]`/`[Color N]`）、`?` 空格占位与 `!` 小数点移位。
3. **重构 `GridCanvasRenderer.ts`**：分 Pass 绘制（背景 → 网格线 → 边框（合并格四边取真实边缘格样式）→ 文字/溢出 → 条件格式/选区/蚂蚁线）；三向跨空溢出（左/右/居中双向）；`textRotation` 旋转与竖排文本；`SheetEditor` 补 `devicePixelRatio` 跨屏监听触发重绘。
4. **打印预览保真**：按真实样式（字体/粗斜体/颜色/填充/对齐/数字格式/边框/合并格 rowspan+colspan）渲染，并按 `_xlnm.Print_Titles` 解析结果用 `<thead>` 逐页重复表头行。

## 9. 允许修改与禁止触碰边界
- 允许范围：
  - `.governance/issues/ED-XLSX-WP2-3-VISUAL-FIDELITY-01.md`
  - `.governance/scopes/ED-XLSX-WP2-3-VISUAL-FIDELITY-01.json`
  - `.governance/active_scope.json`（仅 `parallel_scope_ids` 增删本单 ID）
  - `src-tauri/src/doc/xlsx_styles.rs`
  - `src-tauri/src/doc/native_xlsx/reader.rs`
  - `src-tauri/src/doc/native_xlsx/types.rs`
  - `src-tauri/src/ed/xlsx_session/tests.rs`（仅新增 `XlsxPageSetup.print_titles` 后补全两处测试结构体字面量，测试专用、零逻辑改动）
  - `src/sheet/model/NumFmtEngine.ts`
  - `src/sheet/renderer/GridCanvasRenderer.ts`
  - `src/sheet/sheetCore.test.ts`（NumFmt 与渲染保真回归；受 ED 30 个测试文件预算约束，渲染用例并入本文件而非新建测试文件）
  - `src/components/ed/SheetEditor.tsx`
  - `src/services/xlsxService.ts`（仅增量可选字段 `printTitles` 等类型声明）
  - `scripts/test_governance.test.mjs`（仅 ED 前端测试计数）
- 禁止范围：不可变治理控制文档（`ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / `governance.config.json` / `APC` / `ADUS`）、
  其他并行 Scope 的文件、Rust 事务/会话语义（`ed/xlsx_session/**` 本单不改）。

## 10. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（全绿 + 0 warning），新增主题/tint 单测
- `npx tsc --noEmit`
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `npm run test:governance`（计数同步）与 `npm run governance:audit`（0 findings）
