# Issue Trace：PRV-DOCX-NATIVE-PREVIEW-01（原生 DOCX / PPTX 只读预览落地与产品路径收敛）

## 目标

基于人类架构澄清与方案确认，收敛 Binder 中 DOCX / PPTX 的只读预览与编辑双路径边界，落地前端原生只读预览（零 LibreOffice 调用）：
1. **产品路径唯一性确认（DOCX 双路径边界）**：
   - **原生 `.docx`（`is_bdocx = false`，用户原始 `.docx` 文件）**：文件树点击直接进入 `PRV` 只读预览模式（`PrvPanel` `mode = "docx"` → `DocxPreview`）。这是 Binder 中**唯一的原生 DOCX 预览场景**，绝对不直接修改用户的原生 `.docx` 文件；工具栏完整保留 **`[创建草稿进行编辑]`**、**`[导出 v]`（PDF / Markdown）**、**`[- 100% +]`** 缩放、**`[打印]`** 与 **`[本地打开]`**。点击 **`[创建草稿进行编辑]`** 后创建/打开对应的 `BDocx` 草稿（`*.draft.docx`）并进入 `ED` 编辑器。
   - **BDocx（`is_bdocx = true`，通过原生 `.docx` 创建的编辑草稿或直接通过 Binder 创建的 `.docx` 文件）**：文件树点击直接进入 `ED` 编辑器进行编辑，不再设立额外的“ED 原生只读查看”旁路入口。
2. **原生 DOCX 页面呈现层重构（根治 `PRV-NATIVE-RO-01` 回退根因）**：
   - 采用 `内化 OOXML 引擎/docx-engine` + `docs-renderer`（`measureBlocks` + `sliceWithLineSplit`），在未缩放（`100%`）隐藏基准测量流上采样真实 DOM 行盒与表格行几何，彻底消除 WKWebView 下 `getBoundingClientRect` 除以 `zoom` 导致的分页容量失真与双重缩放。
   - 实现标准 A4/分节纸张画布、**四段式全出血分页缝**（`fill` 当页白底补足 + `footer` 当页页脚与页码 + `gutter` 桌面装订灰缝 + `header` 下页页眉）、跨页段落按精确行盒字符偏移拆行（`sliceRunsByCharOffset`）、跨页表格按 `<tr>` 行边界切分并保留 `w:tblHeader` 重复表头与 `vMerge` 纵向合并（`DocxTableView`），保证正文在可见 DOM 中**仅渲染一次（`1x`）**。
   - 接入跨平台中文字体族映射与字重后缀剥离（`resolveDocxFontStack`）、内嵌字体 `@font-face` 注入、独立滚动视口（`.docx-preview-canvas`）与底部页码导航栏（`上一页` / `第 X / N 页` / `下一页` / `适应页宽` / `100%`）。

## 1. 用户可见症状

1. 旧链路预览原生 `.docx` / `.pptx` 依赖后台启动包内 LibreOffice 转 PDF，冷启动慢且受沙箱/AppKit 信号与字体映射限制。
2. 先前专项分支 `feat/prv-native-ro` 的 `NativeDocxPreviewPages.tsx` 仅做块级原子分页、以内容区灰块冒充页尾留白、缺少 `styles.css` 页面画布样式、且在缩放子树上调用 `measureBlocks(flow, origin, zoom)` 导致分页失真，同时 `PrvToolbar` 遗漏了 `mode === "docx"` 的 `创建草稿进行编辑` 按钮，人工验收未通过并被回退。

## 2. 入口点

- `src/components/prv/PrvPanel.tsx`：`modeOf(path)` 将 `isDocxPreviewFile(path)` 路由至 `mode = "docx"`（渲染 `<DocxPreview />`），将 `isPptxFile(path)` 路由至 `mode = "pptx"`（渲染 `<PptxPreview />`）。
- `src/components/prv/PrvToolbar.tsx`：`PreviewMode` 纳入 `"docx"` 与 `"pptx"`；`canCreate` 对 `"pdf" | "docx"` 且 `canCreateDraft(path)` 为真时显示「创建草稿进行编辑」；`canPrint` 与 `canZoom` 覆盖 `"docx"` 与 `"pptx"`。
- `src/components/prv/docxEngineBridge.ts`：`isDocxPreviewFile`、`resolveDocxFontStack`、`parseDocxBytesForPreview`、`loadDocxForPreview`、`docxPreviewCache`。
- `src/components/prv/DocxPreview.tsx`：A4/分节纸张画布、100% 隐藏基准测量流、`measureBlocks` + `sliceWithLineSplit` 行级/表格行级切分、四段式全出血分页缝 `DocxPageSeam`、底部页码导航栏。

## 3. 相关规则

`BR-PRV-DATA-001`（预览只读硬边界，无编辑交互、不产生脏态）、`BR-PRV-DATA-002`（预览管线归属、离线可用、失败态明确不静默空白、导出落点限 workspace 内 `X-FORBID-004`）。

## 4. 相关链路

`PRV-VIEW`（原生 `.docx` / `.pptx` 经 `prv.media_src` 读取工作区内受控文件字节并在前端原生引擎只读呈现；点击「创建草稿进行编辑」经 `doc.create_draft` → `DOC-CONVERT` / `ED-EDIT` 进入 BDocx 编辑链）。

## 5. 生产者块

- `src-tauri/src/prv/routes.rs`（`route_media_src`）：校验 workspace 边界并授予单文件 `asset://` 读取权限。
- `src/components/prv/docxEngineBridge.ts`：解析 `.docx` OOXML 结构、分节、列表编号、页眉页脚、水印、主题与字体映射。
- `src/components/prv/pptxEngineBridge.ts`：解析 `.pptx` OOXML 幻灯片、母版/版式、图形、表格、图表与字体映射。

## 6. 消费者块

- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-002`（`src/components/prv/PrvToolbar.tsx`）
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003`（`src/components/prv/PrvPanel.tsx`）
- `src/components/prv/DocxPreview.tsx`
- `src/components/prv/PptxPreview.tsx`

## 7. 路径上的空规则块

无新增业务 `rules: []` 块。

## 8. boundary 假设

- 只读硬边界（`BR-PRV-DATA-001`）：`DocxPreview` 与 `PptxPreview` 不挂载任何 `input` / `textarea` / `contenteditable` 编辑控件，不修改用户原 `.docx` / `.pptx` 文件，不产生脏态。
- 文件边界（`X-FORBID-004`）：文件读取经 `prv.media_src` 限 active workspace 内；导出与草稿创建均落 workspace 内。

## 9. 运行时假设

- WKWebView 下 `getBoundingClientRect()` 返回未乘 CSS `zoom` 的布局像素；测量流固定在 `100%` 未缩放隐藏容器并以 `zoomFactor = 1` 调用 `measureBlocks`，外层视觉缩放仅在可见画布 `.docx-paper-zoom-host` 单处施加（`.prv-body` 在 `mode === "docx" | "pptx"` 时固定 `--prv-zoom: 1`）。
- 内存 LRU 缓存（`docxPreviewCache`，上限 8）按路径缓存解析结果，切换标签页瞬时命中。

## 10. 疑似不变量破坏

- 无不变量破坏：`BR-PRV-DATA-001` 与 `BR-PRV-DATA-002` 保持完整覆盖；`ADUS.md` 无需改动且 `governance:audit` 零 findings 通过。

## 11. 验证计划与实测结果

- TypeScript 类型检查：`npx tsc --noEmit` → 0 errors 通过。
- 关联测试计划：`node scripts/test_governance.mjs select --files ...` → 映射并通过。
- 前端单测与全量回归：`vitest run src/components/prv/PrvToolbar.test.tsx`（12 项通过）、`vitest run scripts/test_governance.test.mjs`（29 项通过）、`vitest run`（27 文件 / 689 项全量通过）。
- 治理审计：`node scripts/audit_taskflow_governance.mjs` → `status: passed`（`unmapped_executable_sources: 0`、`unowned_tests: 0`）。
- 桌面端手动验证：2026-11-06 人类在真实 Tauri + WKWebView 桌面窗口验证原生 `.pptx`（含 `商务汇报.pptx` 镜像文字修复与中文字体映射）与原生 `.docx`（`04_原生DOCX跨页排版与表格验证样本.docx` 多页 A4 纸张、4 段式分页缝、跨页表格与长段落拆行、工具栏按钮与缩放滚动），确认手动验证通过。

## 文件范围

### 允许修改

```
.governance/active_scope.json
.governance/issues/PRV-DOCX-NATIVE-PREVIEW-01.md
src/components/prv/docxEngineBridge.ts
src/components/prv/DocxPreview.tsx
src/components/prv/pptxEngineBridge.ts
src/components/prv/PptxPreview.tsx
src/components/prv/PrvToolbar.tsx
src/components/prv/PrvPanel.tsx
src/components/prv/PrvToolbar.test.tsx
src/styles.css
docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md
docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md
docs/01_modules/PRV/A-PRV-I-P-01_预览输出接口协议.md
docs/01_modules/PRV/A-PRV-X-L-01_预览输出开发计划.md
docs/00_core/A-CORE-X-R-05_LO依赖审计与原生替换准备.md
docs/00_core/A-CORE-X-L-05_项目进度跟踪台账.md
原生DOCX预览-情况说明-2026-11-06.md
```

### 禁止修改

```
ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / docs/00_core/A-CORE-C-R-01_ADUS.md
scripts/test_governance.mjs / scripts/generate_adus.mjs / scripts/audit_taskflow_governance.mjs
```

## 状态

confirmation: YES（人类确认方案并完成桌面端手动验证，2026-11-06）
current_state: READY
