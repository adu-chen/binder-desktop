# Issue Trace: UI-2-1-PRIMITIVES-FOCUS-TRAP-01

- **Task ID**: `UI-2-1-PRIMITIVES-FOCUS-TRAP-01`
- **Owner**: UI-DS（设计系统与工作台体验）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「UI Phase 2 — 单 1」；Phase 1A 审计 D 级短板（共享原语 38/100、a11y 35/100、0 focus trap）
- **Upstream**: `UI-1-1-CSS-SPLIT-TOKENS-01`、`UI-1-2-TABSTRIP-LAYOUT-A11Y-01`（均已验收）

## 1. 用户可见症状

1. 全仓 14 个 `aria-modal` 弹窗 **0 个 focus trap**：Tab 会跑到背景工作台，Esc 关闭后焦点留在 body。
2. 弹窗/菜单/输入框各写一套；按钮高度、圆角、焦点环、禁用态、错误态不统一；`Toast` 与状态提示硬编码色值。
3. 动效只覆盖 1 条 `prefers-reduced-motion`，21 个动画仍有闪烁/位移；`:focus-visible` 仅 11 条而 `outline:none` 32 条，键盘焦点不可见。

## 2. 入口点

- 新建 `src/components/ui/index.ts` 统一出口
- `focusTrap.ts`：`createFocusTrap` / `getFocusableElements`
- `Dialog.tsx` / `ContextMenu.tsx` / `Popover.tsx`：消费 focusTrap
- `src/styles/base.css`：全局 `:focus-visible` 与 reduced-motion 兜底
- `src/styles/ui-primitives.css`：8 原语视觉层
- `src/components/shell/ShellComponents.test.tsx`：既有 `it` 内追加原语断言

## 3. 相关规则

- `BR-SYS-VERIFY-002`（SYS-UI-BRIDGE）：UI 可见动作/验证约束；本单不改验证协议。
- `TERM-SYS-001`（DesignToken）：原语颜色/尺寸必须使用 token。
- `X-FORBID-012`：禁止经 UI 总线/模拟点击绕 Diff；本单只做展示原语。
- `RULE_MISSING`：规则注册表暂无“共享 UI 原语/焦点陷阱”的专门 BR；建议 SYS 后续补一条，本单以既有测试与 a11y 断言兜底。

## 4. 相关链路

- 不新增业务链路；原语为纯展示/交互层，供 SYS/ED/WS/AG 后续消费。
- 影响 `SYS-UI-BRIDGE` 的视觉宿主，但不改 IPC/命令协议。

## 5. 生产者块

无。`src/components/ui/**` 为新增纯前端原语，不新增 `@GOV`。

## 6. 消费者块

- `src/components/shell/**`、`src/components/settings/**`、`src/components/ws/**` 将在 Phase 2 单 2 消费。
- 既有 `BR-SYS-STATE-004` / `BR-WS-DATA-005` 弹窗只替换壳层，不改 boundary。

## 7. 路径上的空规则块

无新增 `rules: []` 块。

## 8. boundary 假设

- `in=FocusTrapContainerAndPreviousFocus | out=LoopedTabFocusAndRestoredFocus`：只操作 DOM 焦点，不读写业务状态。
- `in=DialogOpenAndBusy | out=EscBehavior`：`busy` 时 Esc 不关闭，保持既有保护。
- `in=UiPrimitiveProps | out=ClassNamePassthrough`：原语必须透传 `data-testid` / `data-ui-target` / `aria-*` / `className`，不改变迁移前钩子。
- 这些假设在本单成立。

## 9. 运行时假设

- 浏览器支持 `document.activeElement` / `querySelectorAll` / `HTMLElement.focus()`；jsdom 下同样可用。
- 原语不依赖 Tauri IPC。
- `prefers-reduced-motion` 由 CSS media query 兜底；不引入 JS 动画库。

## 10. 疑似不变量破坏

- 若 focus trap 在嵌套弹窗中错误恢复外层焦点，会把用户焦点丢到背景；必须用栈，仅栈顶处理 Tab。
- 若 Dialog 在 `busy` 时响应 Esc/遮罩关闭，会打断保存/关闭流程；必须阻断。
- 若原语覆盖 `className`/`style` 透传，迁移后视觉/测试钩子漂移；必须保留。
- 若新增测试 `it` 或新测试文件，会漂移 SYS 测试基线；本单只在既有 `it` 内追加断言。
- 若新增 `ui-primitives.css` 未登记，`test:governance` 会失败；本单只加 `src/components/ui/**` 到 SYS.source_globs（1 行授权）。

## 11. 验证计划

- `npm run check:colors`：0 缺失 token、0 旧橙、0 白底。
- `npm run site:check`：28/28 + 6/6。
- `npx tsc --noEmit`；`npm run build`（CSS @import 正常）。
- `npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx`：既有测试全过；新增断言覆盖 Dialog Tab/Shift+Tab 循环、Esc、busy 阻断、焦点归还；ContextMenu 方向键/Home/End；Button/Input/Toast 渲染。
- `npm run test:governance`：当前 HEAD 为 **35/35**（GOV 并行扩项；本单未修改 `scripts/test_governance.test.mjs`）、`findings: []`。

## Scope Lock

- 允许修改：本 Issue/Scope、`.governance/test-governance.json`（仅 SYS.source_globs 1 行）、`src/components/ui/**`、`src/styles/ui-primitives.css`、`src/styles.css`、`src/styles/base.css`、`src/components/shell/ShellComponents.test.tsx`。
- 禁止修改：`src-tauri/**`、`cloud/**`、`scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`、`ADP.md`、`src/components/ag/ModelConfig.tsx`、`src/components/settings/{AccountSettingsView,BillingSettingsView,SettingsPlaceholders}.tsx`、`src/components/ag/AgentPanel.tsx`、`src/components/shell/UiSpotlightOverlay.tsx`、`src/services/agService.ts`、`src/services/deService.ts`。
- 说明：本单不迁移业务弹窗；迁移在 UI-2-2。
