# WP-HTML-UDE-HOST-REFACTOR-05 · 独立 HTML 一等宿主（html_canvas）前端架构重构

状态：A。解决 `.html/.htm` 寄生在 DOCX `Editor.tsx` 导致的双层工具栏重复/矛盾、旧 TipTap 切碎投影与 HTML-UDE 并存打架、三份源码状态源保存覆盖风险以及探针脚本未真正注入真实预览 `iframe` 四大问题。将独立 HTML 升格为 `editorHostRegistry.ts` 中的 `html_canvas` 一等宿主（对齐 `PptxEditor` / `SheetEditor`）。

## Phase Gate Check（ADP §3.1）

1. **当前任务 `governance_phase`**：`IMPLEMENTATION`（承接 `REQ-ED-031`、`REQ-PRV-008`、`BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`）。
2. **APC 前置门禁**：已满足。
3. **前置门禁是否满足**：满足。
4. **是否存在映射链阻断**：无。
5. **当前 `task_type` 是否允许进入该 phase**：`CODE_CHANGE`，人类于 2026-12-02 明确回复「同意」批准前端独立宿主重构。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   打开 `.html` 时顶部同时显示 DOCX Ribbon 与 `HtmlCanvasWorkbenchBar` 两套重叠工具栏（宽度、源码编辑、预览开关重复且互相矛盾）；含 `<script>` 复杂页面被旧 TipTap 锁死；热补丁改字存在被旧 TipTap `serializeHtmlProjection` 覆盖风险；探针未真正注入真实预览 `iframe`。

2. **入口点**
   - 宿主路由：`src/components/ed/editorHostRegistry.ts` → `src/shell/Workbench.tsx`；
   - 唯一 HTML 宿主：`src/components/ed/HtmlCanvasEditor.tsx`（新）；
   - 清理寄生挂载：`src/components/ed/Editor.tsx`。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`、`BR-ED-STATE-003`、`BR-DE-STATE-001`。

4. **相关链路**
   `ED-EDIT → PRV-VIEW`，`ED-EDIT → WS-SAVE`，`DE-DIFF → ED-EDIT`。

5. **生产者块**
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164` (`src/htmlUde/sessionStore.ts`)
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167` (`src/htmlUde/inspectorRuntime.ts`)
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-169` (`src/htmlUde/officePresets.ts`)

6. **消费者块**
   - `src/shell/Workbench.tsx`
   - `src/services/edService.ts`

7. **路径上的空规则块**
   无；新增 `src/components/ed/HtmlCanvasEditor.tsx` 绑定 `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-170`。

8. **boundary 假设**
   - `single_html_truth=HtmlUdeSession`：`HtmlCanvasEditor` 直接以 `HtmlUdeSession.source` 为唯一编辑真值并同步 `edStore`，保存直走 `saveDocument(serializeHtmlUdeForDisk(source))`，不再经过 TipTap `serializeHtmlProjection`。
   - `instrumented_preview_copy=True`：传给 `openHtmlPreview` 的始终是 `injectHtmlPreviewProbe` 产出的内存投影拷贝（未授信静态态 `includeScript: false`），绝不写回真值或磁盘。

9. **运行时假设**
   - `Workbench` 根据 `resolveEditorHostKind` 将 `.html/.htm` 文档标签路由至 `HtmlCanvasEditor` 并隐藏 DOCX `Editor`。
   - `HtmlCanvasEditor` 挂载期间注册 `registerActiveSaveHandler`（支持顶部工具栏与 `WorkspaceSaveAll`），监听 `deStore` pending `replace_document` 提案自动应用预览与回滚。

10. **疑似不变量破坏**
    - 风险 1：既有 `EditorCore.test.tsx` 中有直接 `render(<Editor />)` 测试旧 `html_file` 投影的回归用例 → 保持 `HtmlFileEditor.tsx` 既有导出兼容，仅移除 DOCX `Editor.tsx` 中造成双工具栏冲突的 `HtmlCanvasWorkbenchBar / HtmlCanvasInspectorBar / HtmlCanvasSplitPaneHost` 重复挂载，同时在 `EditorCore.test.tsx` 中新增 `HtmlCanvasEditor` 独立宿主全链路测试。

11. **验证计划**
    - 验证 `resolveEditorHostKind("doc", undefined, "report.html") === "html_canvas"`；
    - 验证 `HtmlCanvasEditor` 单层工具栏（无 DOCX Ribbon）、探针注入 `openHtmlPreview`、零重载热补丁、保存直写最新真值（不回滚覆盖）、三态视图（画布 / 分屏 / 纯源码 CodeMirror 6）与撤销/重做；
    - 运行 `npx tsc --noEmit`、`npx vitest run`、`npm run test:plan`、`npm run governance:generate` 与 issue 审计。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-HOST-REFACTOR-05.md
  - src/components/ed/editorHostRegistry.ts
  - src/components/ed/HtmlCanvasEditor.tsx
  - src/components/ed/html/HtmlRibbon.tsx
  - src/components/ed/Editor.tsx
  - src/shell/Workbench.tsx
  - src/styles.css
  - src/components/ed/EditorCore.test.tsx
  - src/components/ed/EditorControls.test.tsx
  - docs/00_core/A-CORE-C-R-01_ADUS.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src/docxEngine/**
  - src/docxUde/**
confirmation: YES
scope_reason: 将独立 HTML 升格为 html_canvas 一等宿主，消除双工具栏重复冲突与旧 TipTap 寄生矛盾，打通真实 iframe 探针直连与单一真值保存。
```

## Expected Behavior

1. 打开工作区任意 `.html/.htm` 文件时，由独立一等宿主 `HtmlCanvasEditor` 渲染：顶部仅有一套简洁统一的 HTML 工具栏（无 DOCX Ribbon），提供画布/分屏/纯源码三态（全部基于 CodeMirror 6 + Vault）、单一定宽画布档位、组件/主题快捷入口、零信任安全状态、体检、演播与定格打印。
2. 预览 `iframe` 接收经 `injectHtmlPreviewProbe` 注入的内存拷贝（未授信态禁脚本、授信态可点选/双击直编/热补丁/体检），所有热补丁修改直接写入单一真值 `HtmlUdeSession` + `edStore` 并支持 `⌘S` 无损保存与撤销/重做。

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`
- `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`
- `npm run test:plan -- --files [actual_changed_files]`
- `npm run governance:generate && node scripts/audit_taskflow_governance.mjs --issue .governance/issues/WP-HTML-UDE-HOST-REFACTOR-05.md`

## Task Runtime Report（ADP §6）

- **status**: `BLOCKED`（`WP-HTML-UDE-HOST-REFACTOR-05` 全部交付物、自动化测试、本包类型检查与 ADUS 治理项均已通过；因范围外 `src/docxUde/adapters.ts:367,383` 并行会话类型报错与既有全仓审计债务，按 `ADP SC-04` 如实记为 `BLOCKED`）
- **changed_files**:
  - `.governance/issues/WP-HTML-UDE-HOST-REFACTOR-05.md`, `.governance/active_scope.json`, `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `src/components/ed/editorHostRegistry.ts`, `src/components/ed/HtmlCanvasEditor.tsx`, `src/components/ed/Editor.tsx`, `src/shell/Workbench.tsx`, `src/styles.css`, `src/components/ed/EditorCore.test.tsx`
- **automated_tests（已实际运行）**:
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`: **passed (12/12)**（含独立宿主 `HtmlCanvasEditor` 单层工具栏无 DOCX Ribbon、真实 `injectHtmlPreviewProbe` 注入、三态 CodeMirror 6 视图、零重载热补丁、单真值保存不覆盖、撤销/重做、微组件/主题/演播模式验证）
  - `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`: **passed (77/77)**
  - `npx tsc --noEmit`: `WP-HTML-1 ~ 5` 全部范围文件 **0 errors**（仅范围外并行会话 `src/docxUde/adapters.ts:367,383` 存在 2 处报错）
  - `npm run test:plan` & `npm run governance:generate`: **passed**（`HtmlCanvasEditor.tsx` 映射至 `ED`，663 `@GOV` 块、175 测试资产、1778 测试用例）
- **system_validation（真实桌面窗口验证）**: **not verified**（本会话未在真实 Tauri WKWebView 桌面窗口目视验证）
- **stop_conditions**:
  - `SC-04`: 范围外 `src/docxUde/adapters.ts:367,383` 与既有全仓审计债务。
