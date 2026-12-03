# WP-HTML-UDE-CANVAS-02 · 画布直编交互、热补丁通道与 Runtime Probe 定格打印

状态：A。承接 `REQ-ED-031`、`REQ-PRV-008` 与 `A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md`，落地第二工作包（`WP-HTML-2`）：预览拷贝临时 `data-binder-sid` 与版本化 `Runtime Probe` 注入器、画布 `inspect / browse` 模式切换与节点直编（点选/内联改字/样式微调/调序删除/JSON 数据岛更新）、DOM/CSS/JSON 零重载热补丁信道、运行态脚本异常与横向溢出体检探针，以及定宽动画冻结静态打印出口。

## Phase Gate Check（ADP §3.1）

1. **当前任务 `governance_phase`**：`IMPLEMENTATION`（G1/G2 需求与协议已于 `WP-HTML-1` 完成登记并入库 ADUS）。
2. **APC 前置门禁**：`REQ-ED-031`、`REQ-PRV-008`、`BR-ED-DATA-010`、`BR-PRV-DATA-004`、`A-SYS-I-P-07` 已就绪。
3. **前置门禁是否满足**：满足。
4. **是否存在映射链阻断**：无（全部生产代码块绑定 `BR-ED-DATA-010` / `BR-PRV-DATA-004` / `BR-CORE-STATE-001`）。
5. **当前 `task_type` 是否允许进入该 phase**：`CODE_CHANGE`，人类于 2026-12-02 明确回复「继续进入下一阶段」授权启动 `WP-HTML-2`。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   `WP-HTML-1` 已完成定宽画布、零信任沙箱与分屏源码，但用户在画布上还不能直接点选节点、双击内联改字/改样式/调序或实时热补丁更新（改动仍依赖源码编辑），也缺少运行态脚本错误/溢出体检与动态画面定格打印出口。

2. **入口点**
   - 预览注入与探针协议：`src/htmlUde/inspectorRuntime.ts`（新）→ `src/components/ed/HtmlFileEditor.tsx`（`HtmlPreview`、`HtmlCanvasWorkbenchBar`、`HtmlCanvasInspectorBar`）；
   - 会话状态与热补丁：`src/htmlUde/sessionStore.ts` → `src/components/ed/Editor.tsx`；
   - 静态定格打印：`src/htmlUde/inspectorRuntime.ts::buildFrozenPrintHtml` → `HtmlCanvasWorkbenchBar`。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`、`BR-ED-STATE-003`、`X-FORBID-004`。

4. **相关链路**
   `ED-EDIT → PRV-VIEW`，保存走 `ED-EDIT → WS-SAVE`。

5. **生产者块**
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-162` (`src/htmlUde/parseMap.ts`)
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-163` (`src/htmlUde/ops.ts`)
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164` (`src/htmlUde/sessionStore.ts`)

6. **消费者块**
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-166` (`src/htmlUde/codePane.tsx`)
   - `BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013, BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013` (`src/services/edService.ts`)

7. **路径上的空规则块**
   无未分类 `rules: []` 块；新增 `src/htmlUde/inspectorRuntime.ts` 绑定 `BR-ED-DATA-010` 与 `BR-PRV-DATA-004`。

8. **boundary 假设**
   - `preview_only_instrumentation=True`：`data-binder-sid` 与探针 `<script data-binder-probe="1">` 仅注入预览临时拷贝，绝不写入 `HtmlUdeSession.source` 或磁盘；`serializeHtmlUdeForDisk` 与 `buildFrozenPrintHtml` 均强制剥离临时标记。
   - `version_fenced_postmessage=True`：`parseProbeMessage` 严格校验消息类型白名单与 `v === parseMap.version`，丢弃陈旧或非白名单消息。

9. **运行时假设**
   - 外部未授信 HTML（`trustState === "untrusted"`）保持零脚本静态安全态，不执行探针脚本，但 `HtmlCanvasInspectorBar`（基于 `ParseMap` + `HtmlUdeOp`）与 `buildFrozenPrintHtml` 静态定格打印完全可用。
   - 已授信 HTML（`trustState === "trusted"` / `scriptStatus === "enabled"`）支持 `postMessage` 双向画布点选、热补丁（`set_text / set_style / set_css_token / patch_json_island`）与 `Runtime Probe` 异常/溢出/断言采集。

10. **疑似不变量破坏**
    - 风险 1：热补丁后若意外重置 `openHtmlPreview` 会破坏既有 `iframe` 复用不变量（`EditorCore.test.tsx:775`）→ 通过模块级 `iframe` 注册表 + `postMessage` 原地热更新，绝不重触发 `openHtmlPreview`。
    - 风险 2：打印快照若残留 `<script>` 或未暂停动画会导致打印输出不确定 → `buildFrozenPrintHtml` 剥离全部 `<script>` 与探针注入并强制注入 `@media print` 定宽版心与 `animation-play-state: paused !important`。

11. **验证计划**
    - 在既有测试文件 `src/services/edRuntime.test.ts` 与 `src/components/ed/EditorCore.test.tsx` 中新增覆盖（不新增测试文件，不增加测试文件预算压力）：
      1. `injectHtmlPreviewProbe` 仅在预览拷贝注入 `data-binder-sid` 与版本化探针，不污染源码真值；
      2. `parseProbeMessage` 白名单校验与版本过期消息丢弃；
      3. `buildFrozenPrintHtml` 剥离脚本与探针标记并注入定宽版心与动画定格样式；
      4. `HtmlCanvasWorkbenchBar` / `HtmlCanvasInspectorBar` 支持 `inspect/browse` 切换、选中节点文本/样式/调序热补丁、`Runtime Probe` 报告展示与定格打印触发。
    - 运行 `npx tsc --noEmit`、`npx vitest run`、`npm run test:plan`、`npm run governance:generate` 与 issue 审计。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-CANVAS-02.md
  - src/htmlUde/**
  - src/components/ed/HtmlFileEditor.tsx
  - src/components/ed/Editor.tsx
  - src/styles.css
  - src/components/ed/EditorCore.test.tsx
  - src/services/edRuntime.test.ts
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
scope_reason: 落地 WP-HTML-2（画布点选直编、DOM/CSS/JSON 零重载热补丁信道、Runtime Probe 运行态体检与定宽定格打印快照）。
```

## Expected Behavior

1. 用户可在控制栏切换 `编辑画布 / 交互浏览`，选中任意节点后在紧凑检视栏直接改字、调色/字号、上下移或删除，改动走 `HtmlUdeOp` 原子落入真值源码并同步热补丁更新预览 `iframe`，不整页重载。
2. 点击「运行态体检」可获取脚本错误、未捕获 Promise 异常、横向溢出元素与可选断言回执；点击「定格打印」可生成剥离脚本、暂停动画、锁定当前版心宽度的静态打印快照。

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`
- `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`
- `npm run test:plan -- --files [actual_changed_files]`
- `npm run governance:generate && node scripts/audit_taskflow_governance.mjs --issue .governance/issues/WP-HTML-UDE-CANVAS-02.md`

## Task Runtime Report（ADP §6）

- **status**: `BLOCKED`（`WP-HTML-2` 自身全部交付物、自动化单测、类型检查与 `@GOV`/ADUS 治理项均已通过；因工作区并行 DOCX 会话遗留的范围外 `edUdeBridge.ts:214` / `lib.rs:621-639` 与既有全仓审计债务，按 `ADP SC-04` 如实记为 `BLOCKED`）
- **changed_files（WP-HTML-2 实际改动）**:
  - `.governance/issues/WP-HTML-UDE-CANVAS-02.md`, `.governance/active_scope.json`, `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `src/htmlUde/types.ts`, `src/htmlUde/inspectorRuntime.ts`, `src/htmlUde/sessionStore.ts`, `src/htmlUde/index.ts`
  - `src/components/ed/HtmlFileEditor.tsx`, `src/components/ed/Editor.tsx`, `src/styles.css`
  - `src/services/edService.ts`（修复 `latest?.content != null` TS 窄化）
  - `src/services/edRuntime.test.ts`, `src/components/ed/EditorCore.test.tsx`
- **automated_tests（已实际运行）**:
  - `npx vitest run src/services/prvRuntime.test.ts src/services/edRuntime.test.ts`: **passed (75/75)**（含 `WP-HTML-UDE-CANVAS-02` 预览探针注入、白名单/版本围栏、静态体检与定格打印快照验证）
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`: **passed (11/11)**（含 `WP-HTML-UDE-CANVAS-02` 画布点选直编、零重载热补丁、模式切换与定格打印测试）
  - `npx tsc --noEmit`: `WP-HTML-1` & `WP-HTML-2` 全部范围文件 **0 errors**（仅范围外 `src/services/edUdeBridge.ts:214` 存在 1 处并行会话报错）
  - `npm run test:plan -- --files [...]`: **passed**（`src/htmlUde/inspectorRuntime.ts` 自动映射至 `ED` 模块）
  - `npm run governance:generate` & issue 审计：`WP-HTML-2` 全部文件 **0 条** `@GOV`/`TERM`/`BOUNDARY_ABSTRACT` 违规（659 `@GOV` 块、174 测试资产、1774 测试用例）
- **system_validation（真实桌面窗口验证）**: **not verified**（本会话未在真实 Tauri WKWebView 桌面窗口目视验证实时双击编辑与系统打印对话窗）
- **stop_conditions**:
  - `SC-04`: 范围外并行会话遗留 `src/services/edUdeBridge.ts:214`、`src-tauri/src/lib.rs:621-639` 与全仓既有审计债务。
- **unresolved_items**:
  - 真实 WKWebView 桌面端交互与系统打印输出验证待人工实操或联调。
