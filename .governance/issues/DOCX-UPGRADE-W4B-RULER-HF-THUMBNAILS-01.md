# Issue Trace: DOCX-UPGRADE-W4B-RULER-HF-THUMBNAILS-01

- **Task ID**: `DOCX-UPGRADE-W4B-RULER-HF-THUMBNAILS-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-upgrade-plan.md` — Wave 4b（交互式水平标尺 + 页眉/页脚双击行内直编 + 页面缩略图导航）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

在保持 Binder `BDocx` / `EditDraft` 双轨架构与分页引擎（`Pagination.ts`）核心算法不变的前提下，补齐三项高频人工排版交互体验：

1. **交互式水平标尺（`src/components/ed/HorizontalRuler.tsx`）**：
   - 替换 `Editor.tsx` 现有的静态 `.ed-paper-ruler` 占位标尺。
   - 渲染真实页宽、左右页边距灰区、厘米刻度尺，以及 3 个可交互滑块：
     - **首行缩进（`textIndent`）**
     - **左缩进（`marginLeft`）**
     - **右缩进（`marginRight`）**
   - 支持指针拖拽（4px 网格吸附，按住 `Alt` 自由微调）与键盘方向键微调（`ArrowLeft` / `ArrowRight`，步长 4px / `Shift` 16px），双击滑块清零；直接读写当前段落节点属性，与 `BlockIdExtension` 及 `BDocx` 写回完全同构。
2. **页眉/页脚双击行内直编（`src/components/ed/HeaderFooterInlineBar.tsx` + `Pagination.ts` `data-hf-kind` 标记 + `Editor.tsx` 双击监听）**：
   - 在 `Pagination.ts` 的 `pageStrip` 上附加 `data-hf-kind="header" | "footer"` 与 `data-hf-page`，并在 `styles.css` 允许页眉/页脚条接收双击事件（不抢占正文编辑选区）。
   - 在 `Editor.tsx` 分页纸张容器上监听 `onDoubleClick`：命中 `[data-hf-kind]` 时，打开非阻塞的 `<HeaderFooterInlineBar />` 行内编辑条，支持直接修改 `headerText` / `footerText` 及页码显示开关 `showPageNumber`，按 `Enter` 或点击「完成」通过既有 `updateActivePageSetup(...)` 写回 `pageSetup` 并触发分页重绘；按 `Esc` 取消。
   - 若当前页眉/页脚属于不可简写直编的复杂富结构（`headerTextEditable === false` / `footerTextEditable === false`），明确提示只读保护状态，绝不静默覆盖或破坏原 OOXML 结构。
3. **页面缩略图导航（`src/components/ed/OutlinePanel.tsx` 增加「大纲 / 页面」子切换）**：
   - 保持默认「大纲」视图与现有 `OutlinePanel` 所有行为、DOM 结构和单测 100% 兼容。
   - 当活动文档为分页 `BDocx`（`editFormat === "html"`）时，在大纲面板内提供轻量化「大纲 | 页面」切换。
   - 「页面」标签基于活动编辑器的 `paginationKey.getState(editor.state)`（`plan.breaks` + `plan.pages`）实时提取每页页码、首个可见块偏移与文本摘要，渲染微缩纸张卡片列表；点击任意缩略图精确跳转到该页首块（`setTextSelection` + `scrollIntoView`）。

**不在本次范围内（留待 Wave 4c）**：
- 表格边框精细编辑 / 数值列宽 / 图片裁剪面板增强与 PDF 内部书签链接导出（Wave 4c）。
- 不新增独立测试文件（遵守 `ED` 模块测试文件预算，单测合入现有 `EditorControls.test.tsx`）。
- 不修改 Rust / Tauri IPC 协议，不修改 `ADU.md` / `ADP.md` / `AGENTS.md` / `APC`。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **相关链路**：`CHAIN-ED-EDIT`（人工编辑与排版链路）
- **关联规则**：
  - `BR-ED-DATA-003`（编辑区受控格式与页面设置操作）
  - `BR-ED-STATE-001`（编辑触发脏态投影与正常 undo/redo 历史一致性）

---

## 3. 术语对齐检查（ADUS 术语注册表）

- 使用正式术语：`BDocx`、`EditDraft`、`LogicalState`、`DisplayState`、`StyleSubset`、`EditorDecoration`。
- 不引入未注册 `term_ref`。

---

## 4. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/components/ed/HorizontalRuler.tsx` | 新增 | 交互式水平标尺组件与缩进解析/吸附/限幅纯函数（含 `@GOV` 标注） |
| `src/components/ed/HeaderFooterInlineBar.tsx` | 新增 | 页眉/页脚双击行内直编浮动条（含 `@GOV` 标注） |
| `src/components/ed/extensions/Pagination.ts` | 修改 | `pageStrip` 补充 `data-hf-kind` / `data-hf-page` 属性 |
| `src/components/ed/Editor.tsx` | 修改 | 用 `<HorizontalRuler />` 替换静态标尺；接入分页区 `onDoubleClick` 与 `<HeaderFooterInlineBar />` |
| `src/components/ed/OutlinePanel.tsx` | 修改 | 增加 `BDocx` 分页文档的「大纲 / 页面」子标签与页面缩略图卡片列表 |
| `src/styles.css` | 修改 | 交互式标尺滑块、页眉/页脚行内编辑条、页面缩略图卡片样式 |
| `src/components/ed/EditorControls.test.tsx` | 修改 | 新增 `HorizontalRuler`、`HeaderFooterInlineBar`、`OutlinePanel` 页面缩略图单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX-UPGRADE-W4B-RULER-HF-THUMBNAILS-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记并更新 `docx_upgrade_w4b_work_package` 状态 |

---

## 5. 关键设计决策与边界

1. **像素单位与 `BlockIdExtension` 段落属性兼容**：
   - `parseCssPx(val)` 支持解析 `px` / `pt` / `em` / `cm`（例如 `2em` → `32px`，`24pt` → `32px`）用于标尺滑块定位；拖拽写回统一采用整数 `Npx`（为 0 时写 `null` 清理冗余属性），保持与 `EditorToolbar.tsx` `adjustParagraphIndent` 和 `native_docx` 写回完全一致。
2. **拖拽防越界约束**：
   - 保证左缩进 + 右缩进留出至少 `72px`（约 0.75 英寸）有效正文宽度；首行缩进限制在 `[-marginLeft, bodyWidth - marginLeft - marginRight - 36]` 区间内。
3. **复杂页眉/页脚保护**：
   - 仅当 `headerTextEditable` / `footerTextEditable` 为 `true` 时允许提交文本修改；否则显示只读提示，保护原有复杂多段/表格/图片页眉页脚不被覆盖。
4. **缩略图零开销**：
   - 仅在用户切换到「页面」子标签时计算页面摘要；默认「大纲」标签不增加额外渲染开销。

---

## 6. 风险与回滚策略

- **风险 1**：`rm-page-header` / `rm-page-footer` 启用 `pointer-events: auto` 后可能干扰普通文本点击。
  - **缓解**：页眉/页脚条仅位于页边距区域（`headerDistance` / `footerDistance`），与正文流不重叠；且保持 `contentEditable="false"`。
- **回滚策略**：独立组件 + 最小化 `Editor.tsx` / `Pagination.ts` / `OutlinePanel.tsx` 改动，可按文件独立回退。

---

## 7. 测试与验证计划

1. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/ed/extensions/PaginationSuite.test.ts`
2. `npx tsc --noEmit`（验证 Wave 4b 文件 0 类型错误）
3. `npm run test:plan -- --files src/components/ed/HorizontalRuler.tsx src/components/ed/HeaderFooterInlineBar.tsx src/components/ed/extensions/Pagination.ts src/components/ed/Editor.tsx src/components/ed/OutlinePanel.tsx src/components/ed/EditorControls.test.tsx`
4. `npm run governance:generate` + `npm run governance:audit`（确认 Wave 4b 文件 0 findings）

---

## 8. `@GOV` 标注规划

- `src/components/ed/HorizontalRuler.tsx`：`BR-ED-DATA-003` (`type: EFFECT`, code `ED-ED-EDIT-099`)
- `src/components/ed/HeaderFooterInlineBar.tsx`：`BR-ED-DATA-003` (`type: EFFECT`, code `ED-ED-EDIT-100`)

---

## 9. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 10. Task Runtime Report

- **actual_changed_files**:
  - `src/components/ed/HorizontalRuler.tsx`（新增：交互式水平标尺 + `parseCssLengthPx`/`snapRulerPx`/`clampRulerIndents` + 首行/左/右缩进拖拽与键盘微调，`@GOV` `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-099`）
  - `src/components/ed/HeaderFooterInlineBar.tsx`（新增：页眉/页脚双击行内直编浮动条与复杂 OOXML 只读保护，`@GOV` `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-100`）
  - `src/components/ed/extensions/Pagination.ts`（`pageStrip` 补充 `data-hf-kind` 与 `data-hf-page` 属性）
  - `src/components/ed/Editor.tsx`（替换静态标尺为 `<HorizontalRuler />`；纸张区双击 `[data-hf-kind]` 弹出 `<HeaderFooterInlineBar />` 并写回 `updateActivePageSetup`）
  - `src/components/ed/OutlinePanel.tsx`（新增分页 `BDocx` 文档「大纲 / 页面」子标签与 `extractPageThumbnails` 微缩纸张导航）
  - `src/styles.css`（`.rm-page-header/.rm-page-footer` 可双击 + 标尺滑块 / 页眉页脚编辑条 / 缩略图卡片样式）
  - `src/components/ed/EditorControls.test.tsx`（合入 Wave 4b 单测，未新增 ED 测试文件）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`（通过 `npm run governance:generate` 自动刷新）
  - `.governance/active_scope.json`
- **automated_tests**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/ed/extensions/PaginationSuite.test.ts`：**3 files / 127 passed (0 failed)**
  - `npx tsc --noEmit`：Wave 4b 文件 **0 类型错误**（全仓仍存在 5 个范围外既有错误：`__green_probe.test.tsx` 1 处 + `agRuntime.test.ts` 4 处）
  - `npm run test:plan -- --files ...`：`status: passed`
  - `npm run governance:generate`：通过（`@GOV` 块 513）
  - `npm run governance:audit`：Wave 4b 文件 **0 findings**（全仓 audit 仍因范围外既有 PPTX/XLSX/AG 未提交债退出 1）
- **manual_system_validation**:
  - **未验证**：真实桌面端 WKWebView 中标尺拖拽跟手度、双击页眉/页脚编辑重绘及长文档页面缩略图跳转滚动的实机交互体验。
- **unresolved_items**:
  - 范围外既有工作区债（PPTX/XLSX/AG 未提交改动与 `__green_probe.test.tsx`）未触碰。
  - Wave 2b + Wave 3b + Wave 4a + Wave 4b 均已完成并验证，尚未 git commit。

