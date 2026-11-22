---
文档编号：ED-SAVE-ALL-01
文档状态：A
负责模块：ED
文档职责：工作区级保存全部（⌘S）Issue Trace 与 Scope Lock（ADP TRACE_GATE 输入）
上游约束：A-ED-M-D-01_编辑器功能需求描述.md、A-ED-M-T-01_编辑器技术设计.md、A-ED-M-S-01_编辑器状态机设计.md、A-SYS-C-T-02_前端交互架构与流程总图.md、ADU.md（§6）、ADP.md
直接承接：ED-SAVE-ALL-01 CODE_CHANGE Scope Lock 与实现验证
使用边界：本文件只覆盖普通编辑标签的工作区级保存；不覆盖预览 iframe 内部快捷键、跨文档事务/回滚、多目标 Diff 会话的一键保存策略
变更要求：Scope 扩展须按 ADP §3.3 经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-SAVE-ALL-01（工作区级保存全部）

## 1. 用户可见症状

用户只有把正在编辑的文档激活并让编辑器获得焦点时，⌘S 才会保存该文档；焦点在文件树、标签栏或 Agent 面板时 ⌘S 不生效，后台已打开且带未保存修改的文档也不会被保存。工具栏与状态栏保存按钮则一直只保存活动文档，这一粒度需要保留。

## 2. 入口点

- 全局快捷键：`WorkspaceSaveAll`（`src/components/shell/WorkspaceSaveAll.tsx`）在 `window` 捕获阶段监听 ⌘S/Ctrl+S。
- 编排入口：`saveAllOpenDocuments()`（`src/services/edService.ts`）。
- 活动文档保存：`triggerActiveSave()`（`src/services/edLocate.ts`）→ `Editor.tsx::saveCurrent`。
- 后台保存：`saveTextSession` / `saveMarkdownSession` / `saveDocxSession`（`src/services/edService.ts`）→ `ws.save_doc` / `doc.save_from_edit`。
- 工具栏/状态栏保存按钮：`EditorToolbar.tsx::saveCurrent`、`EditorStatusBar.tsx::onSave` → `triggerActiveSave()`（行为不变）。

## 3. 相关规则

- `BR-ED-STATE-003`（保存冲突不得静默覆盖；保持 dirty 并等待显式裁决）
- `BR-ED-DATA-003`（BDocx 统一编辑模型与 docx 写回）
- `BR-ED-DATA-008`（保存基线 / LogicalState 不变量）
- `BR-ED-DATA-010`（独立 HTML 文本写回）
- `BR-ED-VERIFY-001`（Markdown Codec 能力与语义往返校验）
- `BR-DOC-DATA-002`（BDocx OOXML 往返与目录/修订保留）
- `BR-WS-PERSIST-001`（WS 原子落盘）
- `X-FORBID-007`（前端会话状态为投影，不另立权威落盘态）
- `X-FORBID-004`（workspace 边界）

## 4. 相关链路

`ED-EDIT` → `WS-SAVE`；`ED-EDIT` → `DOC-CONVERT`（BDocx 写回）；Workbench 视图层 → `ED-EDIT`。

## 5. 生产者块

- `BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013`、`BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013` 位于 `src/services/edService.ts`（`saveDocument`）
- `BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-016`、`BR-ED-DATA-006-GUARD-ED-ED-EDIT-016` 位于 `src/services/edService.ts`（`saveMarkdownDocument`）
- `BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-044`、`BR-ED-DATA-003-EFFECT-ED-ED-EDIT-044` 位于 `src/services/edService.ts`（`saveDocxDocument`）
- 新增 `BR-ED-STATE-003-EFFECT-ED-ED-EDIT-045`、`BR-ED-DATA-008-EFFECT-ED-ED-EDIT-045` 位于 `src/services/edService.ts`（`saveAllOpenDocuments`）

## 6. 消费者块

- `BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013` 的 UI 消费方：`EditorToolbar.tsx`、`EditorStatusBar.tsx`、`Editor.tsx`
- 新增 `WorkspaceSaveAll`（`src/components/shell/WorkspaceSaveAll.tsx`）消费 `saveAllOpenDocuments` 的 `saved/failed/skipped` 结果并渲染状态浮层
- `binder:doc-saved` 事件消费方（时间轴/树刷新）沿用既有监听，不新增事件契约

## 7. 路径上的空规则块

- 现有保存路径上的 `@GOV` 块均有规则；新增 `saveAllOpenDocuments` 使用上面的复合块。
- 内部按路径 helper（`saveTextSession`/`saveMarkdownSession`/`saveDocxSession`）由对应公开保存入口与 `saveAllOpenDocuments` 的块覆盖；不新增 `rules: []`。若 audit 要求独立块，按 ADU 规则补块而不是空规则。

## 8. boundary 假设

- 活动文档的权威 LogicalState 是已绑定 `activePath/loadSeq/editFormat` 的 ProseMirror doc；后台已打开文档的权威 LogicalState 是 `edStore.sessions[path].content` + `sessionVersion/contentHash`。
- 工作台同一时刻只挂载一个 Editor；保存全部不得通过切换 activeTab/activePath/loadSeq 来“激活”后台文档。
- BDocx 后台保存使用会话内已序列化 HTML，不重新执行 `serializeTocPages`；目录页码缓存保持上一次活动保存的值（本工作包明确接受该限制，下一次激活保存刷新）。

## 9. 运行时假设

- `closeStore.phase === "idle"` 且工作区未切换时才继续逐篇保存；否则中止剩余项。
- 同一 path 的 docx 保存由 `activeDocxSaves` 单飞保护；保存全部自身以 `saveAllInFlight` 防止重入。
- `edStore.sessions[path].content === null`、`converting`、`saving` 的会话不写盘；活动文档编辑器未绑定时不拿旧会话内容冒充当前内容。

## 10. 疑似不变量破坏

- 不引入跨文档事务或整体回滚：每篇文档仍独立原子落盘，失败篇保持 dirty。
- 不改变工具栏/状态栏保存按钮的 active-only 语义；只改变 ⌘S 的工作区级语义。
- `REQ-ED-016` 的“不提供跨文档一键保存”限定于多目标 Diff 会话；普通编辑标签的全局保存由新增 `REQ-ED-019` 承载，避免规则冲突。
- 后台冲突不自动 `override=true`，不违反 `BR-ED-STATE-003`。

## 11. 验证计划

- 以实际 `changed_files` 运行 `npm run test:plan -- --files ...`，再运行同一输入的 `npm run test:related`；选择器应覆盖 frontend full、TypeScript、Rust full、`governance:audit`。
- 新增/更新测试：`edRuntime.test.ts`（后台 text/markdown/docx、活动优先、失败继续、冲突、关闭态、无脏文档、front matter 序列化）、`ShellComponents.test.tsx`（⌘S/Ctrl+S、修饰键、结果浮层、卸载清理）、`EditorControls.test.tsx`/`EditorCore.test.tsx`（保存按钮的 active-only 名称不变）。
- 运行 `npm run test:governance` 并同步 ED/SYS 动态测试计数；运行 `npm run governance:generate` 刷新 ADUS 后执行 `npm run governance:audit`。
- 真实 WKWebView 的 ⌘S 捕获与浮层需人工复验；本工作包的自动化证据不替代该观察。

---

## Scope Lock（YES — 2026-11-20 人类回复「实现」「确认」）

```yaml
id: ED-SAVE-ALL-01
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
authorization: 2026-11-20 人类确认按 B（不切标签的后台保存）实现工作区级保存全部，并接受后台 BDocx 目录页码缓存限制、后台冲突不自动覆盖、同步更新 ED 需求/设计与测试计数
scope_reason: 将 ⌘S 提升为工作区级保存全部，后台文档按 editFormat 走按路径保存；工具栏/状态栏保存按钮保持 active-only。
allowed_files:
  - src/services/edService.ts
  - src/components/ed/markdown/markdownCodec.ts
  - src/components/ed/Editor.tsx
  - src/components/ed/EditorToolbar.tsx
  - src/components/ed/EditorStatusBar.tsx
  - src/components/shell/WorkspaceSaveAll.tsx
  - src/shell/Workbench.tsx
  - src/styles.css
  - src/services/edRuntime.test.ts
  - src/components/ed/EditorControls.test.tsx
  - src/components/ed/EditorCore.test.tsx
  - src/components/shell/ShellComponents.test.tsx
  - scripts/test_governance.test.mjs
  - docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md
  - docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md
  - docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md
  - docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md
  - docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - .governance/issues/ED-SAVE-ALL-01.md
  - .governance/active_scope.json
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - governance.config.json
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src-tauri/**
```

---

## Task Runtime Report — 工作区级保存全部（ED-SAVE-ALL-01）

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/ED-SAVE-ALL-01.md

changed_files:
- src/services/edService.ts # 修改：抽取按路径 text/markdown/docx 保存 core；新增 saveAllOpenDocuments 与结果类型；活动保存保持原签名
- src/components/ed/markdown/markdownCodec.ts # 修改：新增 serializeMarkdownFromHtml（front matter 保留、Codec 失败关闭）
- src/components/ed/Editor.tsx # 修改：移除编辑器内 ⌘S 与 HTML 源码 textarea 的本地保存快捷键及失效 notice
- src/components/ed/EditorToolbar.tsx # 修改：工具栏保存按钮 title/hint 改为保存当前文档 / ⌘S 保存全部
- src/components/ed/EditorStatusBar.tsx # 修改：状态栏保存按钮 title 同步为保存当前文档
- src/components/shell/WorkspaceSaveAll.tsx # 新增：Workbench 级 ⌘S 捕获与保存结果浮层
- src/shell/Workbench.tsx # 修改：挂载 WorkspaceSaveAll
- src/styles.css # 修改：保存结果浮层样式
- src/services/edRuntime.test.ts # 修改：新增后台 text/markdown/BDocx、活动优先、失败继续、冲突、关闭态、无脏文档、front matter 序列化测试
- src/components/ed/EditorControls.test.tsx # 修改：保存按钮名称更新
- src/components/ed/EditorCore.test.tsx # 修改：保存按钮名称更新
- src/components/shell/ShellComponents.test.tsx # 修改：新增快捷键/结果浮层/卸载测试
- scripts/test_governance.test.mjs # 修改：ED 331→339、SYS 59→63 动态计数同步（非放松）
- docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md # 修改：新增 REQ-ED-019；澄清 REQ-ED-016
- docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md # 修改：新增 §5.5、REQ_MAP 与合同
- docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md # 修改：新增工作区保存全部跨模块转移点
- docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md # 修改：登记 ⌘S 工作区级保存与工具按钮粒度
- docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md # 修改：新增 S7 场景卡
- docs/00_core/A-CORE-C-R-01_ADUS.md # 生成：governance:generate 刷新
- .governance/issues/ED-SAVE-ALL-01.md # 新增：Issue Trace、Scope Lock、Runtime Report
- .governance/active_scope.json # 修改：新增 ED-SAVE-ALL-01 工作包与验证证据

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: G1 REQ-ED-019 与 REQ-ED-016 澄清；G2 A-ED-M-T-01 §5.5 / REQ_MAP；G3 Issue Trace + Scope Lock；G4 代码与测试；G5 真实 WKWebView 仍待人工观察。

validation:
  test_plan: passed: exact 21 changed files; selected npm test, npx tsc --noEmit, full cargo test, governance:audit.
  test_related: passed exit 0: frontend 29 files / 824 tests; Rust lib 598/598, core_chain 5/5, sm_broadcast 4/4; governance:audit passed; test_governance 29/29.
  typescript: passed (npx tsc --noEmit, 0 errors).
  production_build: passed (npm run build; vite completed; only pre-existing chunk-size warning).
  governance_generate: passed: ADUS 469 @GOV blocks, 147 requirements, 204 requirement mappings, 1361 discovered tests.
  governance_audit: passed: 0 findings, 0 warnings.
  git_diff_check: passed.
  real_ui: not verified: no WKWebView ⌘S/focus/toast observation in this session.

requirements_verification:
  - Global ⌘S/Ctrl+S is registered at Workbench capture phase and saves all dirty doc tabs without switching active tab/focus.
  - Active doc still uses the existing Editor save handler; background docs dispatch by editFormat from EditSession.content.
  - Toolbar and status-bar save buttons remain active-only; their tooltip now says 保存当前文档.
  - Background conflict does not auto-override; failed docs remain dirty and are reported.
  - Markdown rich saves preserve front matter via markdownSource and reuse the existing Codec guard; unsupported models fail closed.
  - BDocx background save uses full HTML and applies revisionBlocks; it intentionally does not refresh TOC page caches until the next active save.
  - Preview iframe internal focus is outside the parent WebView keydown capture; documented as a known limitation.

unresolved_items:
  - BDocx 后台保存不刷新目录页码缓存，下一次激活保存刷新（已获人类接受）。
  - 预览 iframe 内部焦点不触发父窗口 ⌘S；若需覆盖，另立 postMessage 桥接或原生菜单快捷键范围。
  - 真实 WKWebView 的 ⌘S 捕获、焦点保持、浮层可读性与 BDocx 页码刷新未在本会话人工复验。
  - 既有未提交工作树改动保持原状，本报告只覆盖 ED-SAVE-ALL-01 Scope 内文件。
