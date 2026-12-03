# WP-HTML-UDE-OFFICE-04 · 先放后收高阶办公增强（主题包、离线微组件与演播模式）

状态：A。承接 `REQ-ED-031`、`docs/research/binder-html-foundation-plan-2026-12.md`（`WP-HTML-4`）与「先放再收、绝不强制锁定用户页面结构」原则，落地第四工作包：
1. `src/htmlUde/officePresets.ts`：3 套可选 CSS 令牌主题包（`editorial / executive / studio`）、4 个零外链单文件离线微组件片段（KPI 卡 / 测算表 / 摘要框 / 演播章节）、3 套可选标准单文件骨架（报告 / 数据测算驾驶舱 / 章节演播简报）与自由文档章节提取器（`extractHtmlSlideSections`）；
2. `HtmlCanvasWorkbenchBar` 接入轻量「插入组件」「主题切换」与「演播模式（Present Mode）」浮层（支持键盘 `←/→/Esc` 翻页与退出），不破坏 `.ed-html-preview` 纯净性与默认 `.docx` 新建策略。

## Phase Gate Check（ADP §3.1）

1. **当前任务 `governance_phase`**：`IMPLEMENTATION`（`WP-HTML-1 / 2 / 3` 已完成落地并通过自动化测试与本包治理）。
2. **APC 前置门禁**：`REQ-ED-031`、`BR-ED-DATA-010` 已注册入库 ADUS。
3. **前置门禁是否满足**：满足。
4. **是否存在映射链阻断**：无。
5. **当前 `task_type` 是否允许进入该 phase**：`CODE_CHANGE`，人类于 2026-12-02 明确回复「继续推进下一步」授权启动 `WP-HTML-4`。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   基础引擎、画布直编与代理 3 原语就绪后，日常办公用户在单文件 HTML 中插入高频模块（KPI 卡、测算表、结论摘要框）、一键统一切换视觉风格或将长文档切入逐页演播视图仍需手写 HTML/CSS。

2. **入口点**
   - 预设与演播内核：`src/htmlUde/officePresets.ts` → `src/htmlUde/index.ts`；
   - 工作台增强交互：`src/components/ed/HtmlFileEditor.tsx`（`HtmlCanvasWorkbenchBar` + `HtmlPresentOverlay`）+ `src/styles.css`。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-PRV-DATA-004`、`BR-CORE-STATE-001`。

4. **相关链路**
   `ED-EDIT`。

5. **生产者块**
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-163` (`src/htmlUde/ops.ts`)
   - `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164` (`src/htmlUde/sessionStore.ts`)

6. **消费者块**
   - `src/components/ed/HtmlFileEditor.tsx`

7. **路径上的空规则块**
   无；新增 `src/htmlUde/officePresets.ts` 绑定 `BR-ED-DATA-010-DATA-ED-ED-EDIT-169`。

8. **boundary 假设**
   - `zero_external_cdn=True`：所有主题包、微组件与骨架均 100% 离线自包含（零外部 CDN/字体/脚本引用），在系统浏览器离线双击与定格打印均完整可用。
   - `non_coercive_schema=True`：不强制要求用户文档遵循固定 Schema；`extractHtmlSlideSections` 兼容显式 `data-binder-slide` 与任意自由 `<section>`/`<article>`/`<body>`。

9. **运行时假设**
   - 组件插入与主题切换均通过 `runHtmlUdeSessionTransaction`（`insert_html` / `set_css_token`）原子执行并同步标脏，未改区间逐字节不变；
   - 演播模式采用安全静态切片预览，绝不绕过外部 HTML 零信任安全边界。

10. **疑似不变量破坏**
    - 风险 1：演播浮层若直接把未净化 `<script>` 渲染进主应用 DOM 会破坏安全隔离 → 演播视图强制经 `buildFrozenPrintHtml` 剥离 `<script>` 并在 `sandbox=""` 隔离 `iframe` 内呈现每一页，零主窗 XSS 风险。

11. **验证计划**
    - 在 `src/services/edRuntime.test.ts` 新增 `WP-HTML-UDE-OFFICE-04` 单测（验证 3 套主题包、4 个微组件零外链自包含、3 套单文件骨架完整性与 `extractHtmlSlideSections` 显式/自由降级分页）；
    - 在 `src/components/ed/EditorCore.test.tsx` 新增 `WP-HTML-UDE-OFFICE-04` 交互测试（验证一键插入 KPI 组件、主题热切与演播模式翻页/退出）；
    - 运行 `npx vitest run`、`npx tsc --noEmit`、`npm run test:plan`、`npm run governance:generate` 与 issue 审计。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-OFFICE-04.md
  - src/htmlUde/**
  - src/components/ed/HtmlFileEditor.tsx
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
scope_reason: 落地 WP-HTML-4（可选单文件主题包、离线微组件预设库、自由骨架生成器与安全隔离演播模式 Present Mode）。
```

## Expected Behavior

1. 用户可在控制栏一键插入零外链微组件（KPI 指标卡 / 测算对比表 / 执行摘要框 / 演播章节），改动经 `HtmlUdeOp` 原子落入单文件源码并保持未改区不变。
2. 用户可一键热切换主题令牌（暖纸人文 / 商务汇报 / 深色演播）并进入章节演播模式（`← / →` 翻页、`Esc` 退出，采用剥离脚本的隔离安全切片呈现）。

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`
- `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`
- `npm run test:plan -- --files [actual_changed_files]`
- `npm run governance:generate && node scripts/audit_taskflow_governance.mjs --issue .governance/issues/WP-HTML-UDE-OFFICE-04.md`

## Task Runtime Report（ADP §6）

- **status**: `BLOCKED`（`WP-HTML-4` 全部交付物、自动化单测、TS 类型检查与 `@GOV`/ADUS 治理项均已通过；因工作区并行 DOCX 会话遗留的范围外 `edUdeBridge.ts:214` / `lib.rs:621-639` 与既有全仓审计债务，按 `ADP SC-04` 如实记为 `BLOCKED`）
- **changed_files（WP-HTML-4 实际改动）**:
  - `.governance/issues/WP-HTML-UDE-OFFICE-04.md`, `.governance/active_scope.json`, `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `src/htmlUde/officePresets.ts`, `src/htmlUde/index.ts`, `src/components/ed/HtmlFileEditor.tsx`, `src/styles.css`
  - `src/services/edRuntime.test.ts`, `src/components/ed/EditorCore.test.tsx`
- **automated_tests（已实际运行）**:
  - `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`: **passed (77/77)**（含 `WP-HTML-UDE-OFFICE-04` 离线主题包/微组件零 CDN、骨架完整性与演播切片提取测试）
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`: **passed (12/12)**（含 `WP-HTML-UDE-OFFICE-04` 一键插入微组件、热切主题令牌与安全隔离 `sandbox=""` 演播模式翻页/退出测试）
  - `npx tsc --noEmit`: `WP-HTML-1 / 2 / 3 / 4` 全部范围文件 **0 errors**（已修复 `HtmlFileEditor.tsx:520` ES target 兼容并复测通过；仅范围外 `src/services/edUdeBridge.ts:214` 存在 1 处并行会话报错）
  - `npm run test:plan -- --files [...]`: **passed**（`src/htmlUde/officePresets.ts` 归属 `ED`，0 未映射源码）
  - `npm run governance:generate` & issue 审计：`WP-HTML-4` 全部文件 **0 条** `@GOV`/`TERM`/`BOUNDARY_ABSTRACT` 违规（662 `@GOV` 块、175 测试资产、1778 测试用例）
- **system_validation（真实桌面窗口验证）**: **not verified**（本会话未在真实 Tauri WKWebView 桌面窗口目视验证全屏演播与视觉主题切换）
- **stop_conditions**:
  - `SC-04`: 范围外并行会话遗留 `src/services/edUdeBridge.ts:214`、`src-tauri/src/lib.rs:621-639` 与全仓既有审计债务。
- **unresolved_items**:
  - 真实桌面端全屏演播键盘交互、主题渲染效果与系统打印预览待人工实操验证。
