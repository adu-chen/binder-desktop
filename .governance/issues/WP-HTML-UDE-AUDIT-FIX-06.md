# WP-HTML-UDE-AUDIT-FIX-06 · HTML-UDE 审计 P0/P1 缺陷修复与画布直编精修

状态：A。承接架构审计报告 `html_ude_architecture_audit_report.md` 及人类「按建议修复」指令，集中修复 P0 实机缺陷与 P1 高频体验短板：
1. **P0-1 (`previewEpoch` 围栏解耦)**：探针 `postMessage` 围栏与 `docRevision` 解耦，改为仅在重建 `iframe` 时递增的 `previewEpoch`，彻底修复首次热补丁后第二次画布点选/热补丁被版本围栏静默丢弃的真 Bug；
2. **P0-2 (静态安全态免脚本点选)**：坚守 `BR-PRV-DATA-004` 零信任 `sandbox=""` + `script-src 'none'` 硬边界不动摇，在画布顶部提供轻量「结构面包屑 / 静态快速点选栏」，未授信静态态同样可直接点选节点进入「元素格式」直编；
3. **P0-3 (macOS WKWebView 定格打印守卫)**：增加防重入 `printGuard`，在 Tauri 桌面端经 `printCurrentWindow()`（`prv.print`）+ `@media print` 隐藏 Chrome 壳层，避免 `iframe.contentWindow.print()` 静默无响应；
4. **P1-1 + P1-2 (消灭双滚动条 + 精修元素格式)**：探针内置 `ResizeObserver` 回报 `binder-html:resize` 动态撑高 `iframe` 消灭双滚动条；`HtmlRibbon`「元素格式」上下文页签升级为字号下拉、8 色快捷色板与加粗/对齐快捷按钮。

## Phase Gate Check（ADP §3.1）

1. **当前任务 `governance_phase`**：`IMPLEMENTATION`（承接 `REQ-ED-031`、`REQ-PRV-DATA-004`、`BR-ED-DATA-010`）。
2. **APC 前置门禁**：已满足。
3. **前置门禁是否满足**：满足。
4. **是否存在映射链阻断**：无。
5. **当前 `task_type` 是否允许进入该 phase**：`CODE_CHANGE`，人类于 2026-12-03 明确回复「按建议修复」授权执行。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   热补丁改一次字后第二次画布点选/热补丁失效；外部未授信 HTML 静态态画布上无法点选节点；长文档 `iframe` 出现双滚动条；macOS WKWebView 下 `iframe.contentWindow.print()` 易无响应；「元素格式」页签需手填色值/字号且缺少父级面包屑导航。

2. **入口点**
   `src/htmlUde/{types,inspectorRuntime,sessionStore}.ts` → `src/components/ed/{HtmlCanvasEditor,html/HtmlRibbon}.tsx` → `src/styles.css`。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`。

4. **相关链路**
   `ED-EDIT → PRV-VIEW`。

5. **生产者块**
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167` (`src/htmlUde/inspectorRuntime.ts`)
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164` (`src/htmlUde/sessionStore.ts`)

6. **消费者块**
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170` (`src/components/ed/HtmlCanvasEditor.tsx`)
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171` (`src/components/ed/html/HtmlRibbon.tsx`)

7. **路径上的空规则块**
   无。

8. **boundary 假设**
   - `preview_epoch_fencing=True`：`previewEpoch` 仅在重建 `iframe` 时递增，热补丁不改变 `previewEpoch`，确保连续 N 次热补丁与点选均通过版本围栏。
   - `zero_trust_preserved=True`：未授信外部 HTML 依然严格保持 `sandbox=""` + `includeScript: false` + `script-src 'none'`，绝不弱化安全边界。

9. **运行时假设**
   - `ResizeObserver` 上报高度夹紧在 `[680, 40000]` px 区间，防止异常页面撑爆渲染内存。

10. **疑似不变量破坏**
    - 无；全部改动严格在 HTML 独立宿主与 `src/htmlUde/` 内，不触及 DOCX/PPTX/XLSX。

11. **验证计划**
    - 在 `src/services/edRuntime.test.ts` 与 `src/components/ed/EditorCore.test.tsx` 新增回归断言：
      1. 连续两次热补丁后（`docRevision` 递增、`previewEpoch` 不变），第三次 `binder-html:select` / `binder-html:resize` 仍被正确接收（防 P0-1 回归）；
      2. 静态未授信态通过面包屑/结构快捷点选栏可直接选中节点并修改，同时 `sandbox=""` 零脚本不变；
      3. `HtmlRibbon`「元素格式」快捷色板、字号选择、加粗与对齐按钮热补丁生效。
    - 运行 `npx tsc --noEmit`、`npx vitest run`、`npm run governance:generate`。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-AUDIT-FIX-06.md
  - src/htmlUde/types.ts
  - src/htmlUde/inspectorRuntime.ts
  - src/htmlUde/sessionStore.ts
  - src/components/ed/HtmlCanvasEditor.tsx
  - src/components/ed/html/HtmlRibbon.tsx
  - src/styles.css
  - src/services/edRuntime.test.ts
  - src/components/ed/EditorCore.test.tsx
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
scope_reason: 修复架构审计发现的 P0 实机缺陷（previewEpoch 围栏漂移、静态态点选、WKWebView 打印守卫、双滚动条）与 P1 元素格式色板/字号/面包屑精修。
```

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`
- `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`
- `npm run test:plan -- --files src/htmlUde/types.ts src/htmlUde/inspectorRuntime.ts src/htmlUde/sessionStore.ts src/components/ed/HtmlCanvasEditor.tsx src/components/ed/html/HtmlRibbon.tsx`
- `npm run governance:generate`

## Task Runtime Report

- **task_id**: `WP-HTML-UDE-AUDIT-FIX-06`
- **status**: `BLOCKED`（代码与范围验证已全部通过；受范围外历史 `governance:audit` 债务触发 `SC-04` 阻断，不越界修改）
- **changed_files**:
  - `src/htmlUde/types.ts`
  - `src/htmlUde/inspectorRuntime.ts`
  - `src/htmlUde/sessionStore.ts`
  - `src/components/ed/HtmlCanvasEditor.tsx`
  - `src/components/ed/html/HtmlRibbon.tsx`
  - `src/styles.css`
  - `src/components/ed/EditorCore.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/WP-HTML-UDE-AUDIT-FIX-06.md`
  - `.governance/active_scope.json`
- **validation**:
  - **自动化测试与静态检查**：
    - `npx tsc --noEmit`：通过（0 errors，全仓通过）。
    - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过（12/12，含 P0-1 连续两次热补丁后第三次 `binder-html:select` 仍通过 `previewEpoch` 围栏、P1-1 `binder-html:resize` 高度更新、P1-2 色板/字号下拉与面包屑快捷点选回归断言）。
    - `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`：通过（77/77）。
    - `npm run test:plan -- --files ...`：通过（`direct modules: CORE, ED, PRV`，0 未映射可执行源码）。
    - `npm run governance:generate`：通过（664 `@GOV` blocks，175 test assets，1779 tests indexed）。
  - **需求 / 真机系统验证**：
    - `real_window`：**未验证**（本会话未在真实 Tauri WKWebView 桌面窗口内实测 `prv.print` 打印对话框、`ResizeObserver` 滚动高度与实时双击编排）。
- **stop_conditions**:
  - `SC-04`：全仓 `governance:audit` 存在范围外历史债务（`ag/action_providers/mod.rs`、`BR-AG-DATA-018`、`TEST_FILE_BUDGET_EXCEEDED` 及 4 处 `TEST_SOURCE_OWNER_MISSING`），本切片未越界触碰。
- **unresolved_items**:
  - 需在真实 Tauri macOS WKWebView 桌面窗口下人工核验定格打印（`prv.print`）、长文档无双滚动条与未授信/授信切换的实机观感。
