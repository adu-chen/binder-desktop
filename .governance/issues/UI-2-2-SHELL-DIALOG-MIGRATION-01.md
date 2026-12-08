# Issue Trace: UI-2-2-SHELL-DIALOG-MIGRATION-01

- **Task ID**: `UI-2-2-SHELL-DIALOG-MIGRATION-01`
- **Owner**: UI-DS（设计系统与工作台体验）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「UI Phase 2 — 单 2」；首轮审计 §5/§7（弹窗重复、0 focus trap）
- **Upstream**: `UI-2-1-PRIMITIVES-FOCUS-TRAP-01`（本单消费其 `Dialog` 原语）

## 1. 用户可见症状

1. `Welcome` 与 `WorkspaceMenu` 各复制一份约 100 行“移除工作区”弹窗，JSX/文案/行为容易漂移。
2. `CloseConfirmDialog`、`SettingsModal`、`BookExportDialog`、`SheetPromptDialog`、`SortDialog` 均为手写遮罩/panel，Tab 可跑到背景、Esc 关闭后焦点不归还。
3. 弹窗遮罩层级/背景/卡片圆角各自硬编码，`SheetPromptDialog` / `SortDialog` 使用内联样式；双主题与键盘行为不统一。

## 2. 入口点

- `src/components/shell/CloseConfirmDialog.tsx`：`CloseConfirmDialog`
- `src/components/settings/SettingsModal.tsx`：`SettingsModal` 外层壳（内部内容组件不动）
- `src/shell/Welcome.tsx`：最近列表移除按钮
- `src/components/shell/WorkspaceMenu.tsx`：最近列表移除按钮
- `src/components/ws/WorkspaceRemoveDialog.tsx`：新建共享组件
- `src/components/ws/BookExportDialog.tsx`、`src/components/ed/sheet/SheetPromptDialog.tsx`、`src/components/ed/sheet/overlays/SortDialog.tsx`
- 测试：`ShellComponents.test.tsx` / `SettingsModal.test.tsx` 既有 `it` 内追加

## 3. 相关规则

- `BR-SYS-STATE-004`（APP-CLOSE / SM-SYS-02）：关闭前决策弹窗的投影与用户决策；只换壳，不改变决策协议。
- `BR-WS-DATA-005`（WS-FS）：BookExportDialog 的章节顺序/导出请求；只换壳，不改变持久化与导出边界。
- `BR-PRV-DATA-005`（PRV-EPUB-BOOK）：EPUB 导出编排；只换壳。
- `X-FORBID-012`：不得经 UI 总线/模拟点击绕过 Diff Edit；本单只改展示层。
- `TERM-SYS-001`（DesignToken）：Dialog/遮罩必须使用 token。
- `RULE_MISSING`：暂无“工作区移除弹窗/共享 Dialog”的专门 BR；本单以既有测试与双入口复用兜底。

## 4. 相关链路

- `APP-CLOSE`（CloseConfirmDialog 展示层；不改变 `requestClose/submitDecision` 顺序）。
- `WS-FS`（WorkspaceRemoveDialog 当前仍为 UI 占位；不调用 hide/purge 后端）。
- `PRV-EPUB-BOOK`（BookExportDialog 导出编排）。

## 5. 生产者块

- `BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-003` 位于 `src/shell/App.tsx`（不修改）。
- `BR-WS-DATA-005-RB-WS-WS-FS-027` 位于 `src/components/ws/BookExportDialog.tsx`（保留块与 boundary，不修改语义）。

## 6. 消费者块

- CloseConfirmDialog / SettingsModal / WorkspaceRemoveDialog / BookExportDialog / SheetPromptDialog / SortDialog 消费 `ui/Dialog`。
- `ui/Dialog` 是纯行为壳层，不新增 @GOV；不改变任何业务 store/service 协议。

## 7. 路径上的空规则块

无新增 `rules: []` 块。迁移组件保留既有 `@GOV`（BookExportDialog）不新增。

## 8. boundary 假设

- `in=CloseDialogDecisionState | out=SameDecisionActions`：只改变 modal 壳；`cancelClose/submitDecision/forceQuit` 调用不变。
- `in=WorkspaceRefViewAndRemoveIntent | out=PlaceholderNotice`：仍为 UI 占位，不写 localStorage/workspace.db/.binder。
- `in=BookManifestAndExportIntent | out=PersistedManifestAndExportRequest`：只换 Dialog 壳；manifest 自动保存/导出调用不变。
- `in=SheetPromptSpec | out=ValidatedValuesOrError`：只换壳；表单提交/校验语义不变。
- `in=SortKeysIntent | out=ApplySort`：只换壳；排序键/表头状态不变。

## 9. 运行时假设

- `ui/Dialog` 的 focusTrap 在 panel 挂载后同步落焦；`busy` 时 Esc/遮罩不关闭。
- Dialog 默认不 portal；BookExport/Settings/Close 保持原 DOM 位置；SheetPrompt/Sort 使用 `portal` 保留原 body portal 语义。
- 迁移不依赖 Tauri IPC。

## 10. 疑似不变量破坏

- 若 SettingsModal 只换壳但保留自己的 `window` Esc 监听，会与 Dialog 双重关闭；必须删除旧监听。
- 若 CloseConfirmDialog 的 `busy` 未传给 Dialog，Esc/遮罩会打断保存/关闭；必须传 `busy`。
- 若 WorkspaceRemoveDialog 复制 Welcome/WorkspaceMenu 的 state 但未重置，切换目标会残留 purgeAck；共享组件内部 state 随 target 重挂/重置。
- 若迁移改变 `role`/`aria-label`，既有 `getByRole("dialog", {name})` 测试会失败；必须保留可访问名。

## 11. 验证计划

- `npm run check:colors`、`npm run site:check`、`npx tsc --noEmit`、`npm run build`。
- `npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx src/components/ws/WorkspaceUI.test.tsx src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`。
- 既有 `it` 内断言：SettingsModal focus trap + 焦点归还；WorkspaceRemoveDialog 双入口复用；ShellComponents 的 Dialog/ContextMenu/Button/Input/Toast。
- `npm run test:governance`：当前 HEAD 为 **35/35**（GOV 并行扩项；本单未修改 `scripts/test_governance.test.mjs`）、`findings: []`。

## Scope Lock

- 允许修改：本 Issue/Scope、`src/components/ui/**`（如迁移需要微调）、`src/styles/ui-primitives.css`、`src/components/shell/{CloseConfirmDialog,WorkspaceMenu,ShellComponents.test}.tsx`、`src/components/settings/{SettingsModal,SettingsModal.test}.tsx`、`src/shell/Welcome.tsx`、`src/components/ws/{WorkspaceRemoveDialog,BookExportDialog}.tsx`、`src/components/ed/sheet/SheetPromptDialog.tsx`、`src/components/ed/sheet/overlays/SortDialog.tsx`。
- 禁止修改：`src-tauri/**`、`cloud/**`、`scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`、`ADP.md`、`src/components/ag/ModelConfig.tsx`、`src/components/settings/{AccountSettingsView,BillingSettingsView,SettingsPlaceholders}.tsx`、`src/components/ag/AgentPanel.tsx`、`src/components/shell/UiSpotlightOverlay.tsx`、`src/services/agService.ts`、`src/services/deService.ts`。
- 说明：SettingsModal 内部 tab 内容组件不动；SheetPrompt/Sort 保留现有业务表单/排序逻辑。
