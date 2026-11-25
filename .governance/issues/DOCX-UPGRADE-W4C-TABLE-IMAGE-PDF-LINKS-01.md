# Issue Trace: DOCX-UPGRADE-W4C-TABLE-IMAGE-PDF-LINKS-01

- **Task ID**: `DOCX-UPGRADE-W4C-TABLE-IMAGE-PDF-LINKS-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-upgrade-plan.md` — Wave 4c（表格数值列宽/边框预设 + 图片非破坏性裁剪 + PDF 内部目录/书签链接导出）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

作为 Wave 4 的收官切片，补齐三项高频对象属性与 PDF 交付能力，保持 Binder `BDocx` / `EditDraft` 双轨架构与既有单测 100% 兼容：

1. **表格数值列宽与边框预设（`TableIdExtension.ts` + `ObjectPropertiesPanel.tsx` + `styles.css`）**：
   - 在 `TableIdExtension` 上为 `table` 节点新增 `borderStyle` 属性（`"grid" | "horizontal" | "none" | null`，渲染 `data-binder-table-border`；默认 `null` 不影响既有表格样式），配套 CSS 支持标准网格、学术三线表（仅横线）与无边框。
   - 在 `ObjectPropertiesPanel.tsx` 中将原只读表格面板升级为可编辑面板：
     - 读取并展示每列当前 `colwidth`（px），支持逐列精确数值输入并一键同步写回整列所有单元格的 `colwidth` 属性（与 `TableResizeAffordance` 完全同构）；
     - 提供表格边框预设选择器（默认网格 / 学术三线表 / 无边框）。
2. **图片非破坏性裁剪（`ResizableImage.ts` + `ObjectPropertiesPanel.tsx`）**：
   - 在 `ResizableImage` 上新增 `cropTop` / `cropRight` / `cropBottom` / `cropLeft` 百分比属性（钳制在 `0..45`，渲染 `data-crop-*` 与 `clip-path: inset(T% R% B% L%)`），并在 NodeView `syncImg()` 中实时同步 `img.style.clipPath`。
   - 在 `ObjectPropertiesPanel.tsx` 的图片属性表单中新增「裁剪 (%)：上 / 右 / 下 / 左」输入与「重置裁剪」按钮。
3. **PDF 打印导出可点击内部目录与标题锚点（`src/components/ed/printLinks.ts` + `Editor.tsx`）**：
   - 新增 `preparePrintInternalLinks(root: HTMLElement): () => void`（无痕装饰 + 恢复函数）：
     - 在 `Editor.tsx` 的 `exportCurrent("pdf")` 调用 `window.print()` 前，为编辑器 DOM 中的 `h1`–`h6` 标题补写标准锚点 `id="binder-anchor-<blockId>"`，并将 `.ed-toc-entry` 目录行临时关联 `<a class="ed-print-toc-link" href="#binder-anchor-<blockId>">`，使 macOS WKWebView 原生打印生成的 PDF 自动包含可点击内部目录跳转链接；
     - 在 `window.print()` 结束后立即无痕恢复原 DOM，绝不修改 ProseMirror `LogicalState`。

**不在本次范围内**：
- 不修改 Rust / Tauri IPC 协议，不引入外部 PDF 渲染进程（保持零 LibreOffice/Pandoc 约束）。
- 不新增独立测试文件（遵守 `ED` 模块测试文件预算，单测合入现有 `EditorControls.test.tsx`）。
- 不修改 `ADU.md` / `ADP.md` / `AGENTS.md` / `APC`。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **相关链路**：`CHAIN-ED-EDIT`（人工编辑与导出链路）
- **关联规则**：
  - `BR-ED-DATA-003`（编辑区受控对象属性与渲染）
  - `BR-ED-DATA-007`（表格结构与单元格属性一致性）
  - `BR-ED-STATE-001`（对象属性修改经事务提交并正确投影脏态）

---

## 3. 术语对齐检查（ADUS 术语注册表）

- 使用正式术语：`BDocx`、`EditDraft`、`LogicalState`、`DisplayState`、`TableCellShading`。
- 不引入未注册 `term_ref`。

---

## 4. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/components/ed/printLinks.ts` | 新增 | PDF 打印前无痕注入标题锚点 `id` 与目录 `<a href="#...">` 内部链接及打印后恢复（含 `@GOV` 标注） |
| `src/components/ed/extensions/TableIdExtension.ts` | 修改 | 新增 `borderStyle`（`data-binder-table-border`）表格边框预设属性 |
| `src/components/ed/extensions/ResizableImage.ts` | 修改 | 新增 `cropTop`/`cropRight`/`cropBottom`/`cropLeft` 裁剪百分比属性及 `clip-path` 同步 |
| `src/components/ed/ObjectPropertiesPanel.tsx` | 修改 | 升级表格面板（每列数值列宽 + 边框预设）与图片面板（四边裁剪百分比 + 重置） |
| `src/components/ed/Editor.tsx` | 修改 | `exportCurrent("pdf")` 在 `window.print()` 前后接入 `preparePrintInternalLinks` |
| `src/styles.css` | 修改 | 表格 `data-binder-table-border` 预设样式、属性面板裁剪/列宽网格样式、`.ed-print-toc-link` 打印态样式 |
| `src/components/ed/EditorControls.test.tsx` | 修改 | 合入 Wave 4c 表格列宽/边框、图片裁剪、`preparePrintInternalLinks` 单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX-UPGRADE-W4C-TABLE-IMAGE-PDF-LINKS-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记并更新 `docx_upgrade_w4c_work_package` 状态 |

---

## 5. 关键设计决策与边界

1. **列宽写入合法性**：列宽数值钳制在 `[25, 2000]` px，避免非法/极小列宽破坏表格布局；未填写或非法值保持原列宽不变。
2. **裁剪钳制安全**：单边裁剪钳制在 `0..45`%，保证 `top + bottom <= 90%` 且 `left + right <= 90%`，绝不会把图片裁成不可见的 0 面积区域。
3. **打印 DOM 零污染**：`preparePrintInternalLinks` 仅操作 DOM，且使用 `try / finally` 保证即使 `window.print()` 抛错也能完整还原 DOM，不触碰 ProseMirror 状态。

---

## 6. 测试与验证计划

1. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`
2. `npx tsc --noEmit`（验证 Wave 4c 文件 0 类型错误）
3. `npm run test:plan -- --files src/components/ed/printLinks.ts src/components/ed/extensions/TableIdExtension.ts src/components/ed/extensions/ResizableImage.ts src/components/ed/ObjectPropertiesPanel.tsx src/components/ed/Editor.tsx src/components/ed/EditorControls.test.tsx`
4. `npm run governance:generate` + `npm run governance:audit`（确认 Wave 4c 文件 0 findings）

---

## 7. `@GOV` 标注规划

- `src/components/ed/printLinks.ts`：`BR-ED-DATA-003` (`type: EFFECT`, code `ED-ED-EDIT-101`)

---

## 8. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 9. Task Runtime Report

- **actual_changed_files**:
  - `src/components/ed/printLinks.ts`（新增：`preparePrintInternalLinks` 打印前无痕注入标题 `id` 与 `.ed-toc-entry` `<a href="#...">` 内部链接并打印后恢复，`@GOV` `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-101`）
  - `src/components/ed/extensions/TableIdExtension.ts`（新增 `borderStyle` / `data-binder-table-border` 表格边框预设属性）
  - `src/components/ed/extensions/ResizableImage.ts`（新增 `cropTop`/`cropRight`/`cropBottom`/`cropLeft` 裁剪百分比属性、`clampImageCropPercent`、`imageClipPathFromCrop` 与 NodeView `clip-path` 同步）
  - `src/components/ed/ObjectPropertiesPanel.tsx`（表格面板升级为可编辑边框预设 + 逐列数值列宽；图片面板新增四边裁剪百分比与重置）
  - `src/components/ed/Editor.tsx`（`exportCurrent("pdf")` 在 `window.print()` 前后接入 `preparePrintInternalLinks`）
  - `src/styles.css`（表格 `data-binder-table-border` 预设样式、属性面板网格/按钮样式、`.ed-print-toc-link` 打印样式）
  - `src/components/ed/EditorControls.test.tsx`（合入 Wave 4c 单测，未新增 ED 测试文件）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`（通过 `npm run governance:generate` 自动刷新）
  - `.governance/active_scope.json`
- **automated_tests**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`：**3 files / 96 passed (0 failed)**
  - `npx tsc --noEmit`：Wave 4c 文件 **0 类型错误**（全仓仍存在 5 个范围外既有错误：`__green_probe.test.tsx` 1 处 + `agRuntime.test.ts` 4 处）
  - `npm run test:plan -- --files ...`：`status: passed`
  - `npm run governance:generate`：通过（`@GOV` 块 514）
  - `npm run governance:audit`：Wave 4c 文件 **0 findings**（全仓 audit 仍因范围外既有 PPTX/XLSX/AG 未提交债退出 1）
- **manual_system_validation**:
  - **未验证**：真实桌面端 WKWebView 打印「存储为 PDF」在 Preview.app 中点击目录跳转锚点，以及三线表/图片裁剪在真实长文档中的视觉验证。
- **unresolved_items**:
  - 范围外既有工作区债（PPTX/XLSX/AG 未提交改动与 `__green_probe.test.tsx`）未触碰。
  - Wave 2b + Wave 3b + Wave 4a + Wave 4b + Wave 4c 均已在工作区完成并验证，待统一提交。

