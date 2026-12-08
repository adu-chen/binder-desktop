# Issue Trace: UI-1-2-TABSTRIP-LAYOUT-A11Y-01

- **Task ID**: `UI-1-2-TABSTRIP-LAYOUT-A11Y-01`
- **Owner**: UI-DS（设计系统与工作台体验）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「UI Phase 1A — 单 2」；U1–U3；首轮审计 `docs/research/binder-ui-audit-2026-12-08.md` §6/§7
- **Upstream**: `UI-1-1-CSS-SPLIT-TOKENS-01`（本单在拆分后的 `src/styles/shell.css` 上微调 Tab 样式）；`ShellComponents.test.tsx` 在 EMB Phase 2 提交后检查干净再追加断言

## 1. 用户可见症状

1. `TabStrip` 的 `role="tab"` 是普通 div，没有 `tabIndex`/方向键/Enter/Space；键盘用户无法切换文档标签；关闭按钮嵌套在 `role="tab"` 内且命中区约 17px。
2. `CloseConfirmDialog` 是 `aria-modal` 弹窗，但没有 `aria-labelledby`、初始焦点与 Esc；键盘用户在关闭应用时焦点可能仍在背景。
3. 三栏宽度只做单栏 min/max，1080 窗口下把 side/chat 拖到 max 后 `center = -116px`，编辑器被压成 0/三栏互相覆盖。

## 2. 入口点

- `src/components/shell/TabStrip.tsx`：`TabStrip`、`onPointerDown/Move/Up`、`tabsStore.activate/close`
- `src/components/shell/CloseConfirmDialog.tsx`：`CloseConfirmDialog`、`cancelClose/submitDecision`
- `src/store/layoutStore.ts`：`setSideW/setChatW/resetSide/resetChat`、`useLayoutStore`
- 样式：`src/styles/shell.css` 的 `.tab/.tab-main/.tab-close`
- 测试：`src/components/shell/ShellComponents.test.tsx` 既有 `it` 内追加（新增 `it` = 0）

## 3. 相关规则

- `BR-SYS-STATE-004`（APP-CLOSE / SM-SYS-02）：关闭前决策弹窗的投影与用户决策语义；本单只补 a11y，不改决策协议。
- `BR-SYS-VERIFY-002`（SYS-UI-BRIDGE）：UI 可见动作/验证约束；本单不新增 UI 命令。
- `X-FORBID-012`：禁止经 UI 总线/模拟点击绕过 Diff Edit；本单只改视图层导航与布局钳制，不触碰文档内容。
- `RULE_MISSING`：当前规则注册表没有专门约束“工作台 tablist 键盘模式 / 三栏视口钳制”的 BR，建议由 SYS 后续补一条；本单以 Vitest 行为断言兜底。

## 4. 相关链路

- `APP-CLOSE`（`CloseConfirmDialog` 是关闭编排的展示层；不改变 `requestClose/submitDecision` 顺序）。
- `SYS-UI-BRIDGE`（`uiCommandRegistry` 可调用 `layoutStore.setSideW/setChatW`；本单只增加视口钳制，不新增命令）。
- `TabStrip` 属于视图层导航态（X-FORBID-007 允许），不新增业务链路。

## 5. 生产者块

- `BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-003` 位于 `src/shell/App.tsx`：窗口关闭/退出请求进入统一关闭编排。本单不修改该块。

## 6. 消费者块

- `CloseConfirmDialog` 消费 `closeStore` 投影并展示决策；本单只加 `aria-labelledby`/焦点/Esc。
- `Workbench` 消费 `layoutStore` 的三栏宽；本单保持 `LayoutState` 形状不变，只增加 effective 视口钳制。
- `uiCommandRegistry` / `uiSnapshot` 消费 `layoutStore`；返回的 `sideW/chatW` 仍是数值，不改变调用契约。

## 7. 路径上的空规则块

无新增 `rules: []` 块。`TabStrip` / `CloseConfirmDialog` / `layoutStore` 当前均无 `@GOV`。

## 8. boundary 假设

- `in=TabKeyboardIntent(left/right/home/end/enter/space/delete) | out=FocusMoveOrActivateOrClose`：方向键只移动焦点，Enter/Space 激活，Delete 关闭；不改变 tab 的打开/关闭业务语义。
- `in=CloseDecisionDialogState | out=SameDialogSemanticsPlusA11y`：只加 label/focus/Esc；`busy` 时 Esc 不取消，保持原保护。
- `in=PreferredPaneWidthsAndViewport | out=EffectivePaneWidths(center>=MIN_CENTER_W)`：偏好值仍持久化，视口恢复后恢复；不改变默认值/双击复位。
- 这些假设在本单成立；不涉及文档模型/持久化 boundary。

## 9. 运行时假设

- `caller_context=`：`TabStrip` 在 Workbench 的 center 宿主内挂载；`CloseConfirmDialog` 在 App 根部全局挂载；`layoutStore` 在 Workbench/UI command/snapshot 中读取。
- `runtime_guard=`：jsdom 的 `document.documentElement.clientWidth` 为 0，联合钳制跳过，保持既有单栏测试语义；Tauri WebView 中 clientWidth 为真实视口宽，启用 1080 保护。
- 不依赖 Tauri IPC；Esc/焦点为 DOM 行为。

## 10. 疑似不变量破坏

- 若把关闭按钮移出 `role=tab` 时改变 `.tab` 高度/边框，会造成 32/34 顶栏视觉回归；必须保持 `.tab` 外层高度与激活态高度。
- 若方向键直接激活标签（自动激活），会改变“只移动焦点”的预期；本单明确 Enter/Space 才激活。
- 若把 `layoutStore` 的持久值直接改成 effective，会丢失用户在大窗口拖出的宽度；本单用 preferred/effective 双态。
- 若在 `busy` 时允许 Esc，会打断保存/关闭流程；本单 `busy` 时忽略 Esc。
- 若新增 `it` 或修改测试基线，会漂移 SYS 102；本单只追加既有 `it` 内断言。

## 11. 验证计划

- `npx tsc --noEmit`。
- `npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx src/store/systemState.test.ts`。
- 既有 `it` 内断言：TabStrip 方向键/Enter/关闭按钮兄弟节点、CloseConfirmDialog `aria-labelledby` + 初始焦点 + Esc、`clampLayoutToViewport(520,620,1080)` = side 384/chat 280/center 360。
- `npm run test:governance`：30/30、`findings: []`。
- `npm run build`：CSS/JS 打包无错。
- Tauri 真机：键盘 Tab/方向键、关闭弹窗 Esc、1080 窗口拖拽三栏，人工待验。

## Scope Lock

- 允许修改：`.governance/issues/UI-1-2-TABSTRIP-LAYOUT-A11Y-01.md`、`.governance/scopes/UI-1-2-TABSTRIP-LAYOUT-A11Y-01.json`、`src/components/shell/TabStrip.tsx`、`src/components/shell/CloseConfirmDialog.tsx`、`src/components/shell/ShellComponents.test.tsx`、`src/store/layoutStore.ts`、`src/styles/shell.css`。
- 禁止修改：`src/main.tsx`、`src/components/ag/**`、`src/components/settings/**`、`src/components/shell/UiSpotlightOverlay.tsx`、`src/components/ed/**`、`src/components/prv/**`、`src/shell/Workbench.tsx`、`src-tauri/**`、全部治理控制文档与 `scripts/test_governance.test.mjs`。
- 说明：`ShellComponents.test.tsx` 编辑前已确认工作树干净；只追加既有 `it` 内断言，新增 `it` = 0。
