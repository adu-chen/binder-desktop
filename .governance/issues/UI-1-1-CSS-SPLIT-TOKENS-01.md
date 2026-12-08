# Issue Trace: UI-1-1-CSS-SPLIT-TOKENS-01

- **Task ID**: `UI-1-1-CSS-SPLIT-TOKENS-01`
- **Owner**: UI-DS（设计系统与工作台体验）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「UI Phase 1A — 单 1」；U1–U3 设计/工程决策；首轮审计 `docs/research/binder-ui-audit-2026-12-08.md`
- **Upstream**: 无；并行组 ACCT / ENT / ED-CORE / EMB 的文件不在本单范围

## 1. 用户可见症状

1. 深色主题下 BYOK 卡 / ToolCallCard 仍是白底浅字（实测 1.22:1 / 2.26:1）；浅色主题下 Spotlight toast 文字与背景几乎同色（1.04:1）。
2. 颜色门禁 `npm run check:colors` 当前 exit 1，且只覆盖“白底面板”，无法发现未定义 CSS 变量；`#c2410c`（Tailwind orange-700）在 CSS 中出现 109 次，浅色 `--blue` 未定义导致高饱和 `#2563eb` 泄漏。
3. `src/styles.css` 14,787 行单文件，191 处 `!important`、35 个重复选择器、17 个顶层冲突、86 个裸 `z-index`，任何微调都需要全局搜索且容易互相覆盖。

## 2. 入口点

- `scripts/audit_ui_colors.mjs`：`checkCss` / `checkTsx` / `main`（CLI 入口）
- `site/tools/check-tokens.mjs`、`site/tests/site-contract.test.ts`：token 快照改读 `src/styles/tokens.css`
- `src/styles.css`：`:root`、`html[data-theme="dark"]`、全部样式规则
- 消费方（只读，不修改）：`src/components/**` 通过 class / `var(--token)` 读取样式
- `src/main.tsx` 保持 `import "./styles.css"` 不变；`styles.css` 变为薄 `@import` 入口

## 3. 相关规则

- `BR-SYS-VERIFY-002`（SYS-UI-BRIDGE）：UI 可见动作/视觉验证约束；本单只做静态样式与门禁，不改验证协议。
- `X-FORBID-012`：禁止经 UI 总线/模拟点击绕过 Diff Edit 修改文档；本单只改 CSS/token，不触碰文档内容。
- `TERM-SYS-001`（DesignToken）：token 是前端唯一颜色/尺寸来源；本单补齐缺失 token、收敛色板。
- `RULE_MISSING`：当前规则注册表没有专门约束“UI token 门禁 / 双主题对比度”的 BR，建议后续在 SYS 规则域补一条；本单以门禁脚本与测试兜底。

## 4. 相关链路

- 本任务为静态设计系统底座，不新增业务链路。
- 影响面：`SYS-UI-BRIDGE` 的视觉宿主（Theme / TabStrip / Settings）样式，但不改 IPC 协议、不改 `uiCommandRegistry` 行为。

## 5. 生产者块

无。`src/styles.css` / `scripts/audit_ui_colors.mjs` 当前没有 `@GOV` 块；本单不新增 `@GOV`。

## 6. 消费者块

- `BR-SYS-VERIFY-002` 相关的 UI 验证能力会消费新的 token 与门禁输出，但本单不改该块。
- `src/components/ag/**`、`src/components/settings/**`、`src/components/shell/UiSpotlightOverlay.tsx` 只作为 token 消费方，**本单禁止修改**；P0 通过 `tokens.css` / `themes-dark.css` 定义止血。

## 7. 路径上的空规则块

无新增 `rules: []` 块。`styles.css` 与颜色门禁均无 `@GOV`。

## 8. boundary 假设

- `in=DesignTokenDefinition | out=ResolvedCssCustomProperties(light/dark)`：新增 12 个语义 token 必须同时覆盖浅/深，且不能改变已定义 token 的值。
- `in=ExistingCssRuleSequence | out=SameCascadeOrderAcrossFiles`：拆分按连续行段切片，`@import` 顺序与原文一致，不引入 `@layer`，不改 specificity / `!important`。
- `in=UiColorLiteral | out=ThemeAwareTokenOrLegalDocumentPalette`：只收敛 UI 外壳色；文档内容调色板（DOCX/XLSX/PPTX 内容色）保持不动。
- 这些假设在本单中成立；不涉及文档模型/持久化 boundary。

## 9. 运行时假设

- `caller_context=`：Vite/Tauri WebView 支持 CSS `@import` 并在构建期打包；`src/main.tsx` 不改。
- `runtime_guard=`：运行时 JS 动态注入的 CSS 变量（`--pptx-anim-ms`、`--pptx-tr-ms`、`--rm-*`、`--binder-canvas-max-width` 等）不在静态定义集合内；门禁必须用明确白名单，不得静默放过其他缺失变量。
- 本单不依赖 Tauri IPC；颜色门禁在 Node 环境运行。

## 10. 疑似不变量破坏

- 若拆分时重排规则或改 specificity，会改变 cascade，产生视觉回归；必须用“规则序列等价 + 构建 + 测试”验证。
- 若把文档内容色（DOCX/XLSX/PPTX 调色板）当 UI 硬编码清理，会破坏文档保真；只处理 `styles.css` 的 UI 外壳与 `#c2410c` fallback。
- 若把 `--surface-elevated` 定义成浅色固定值，会继续在深色下白底；必须双主题定义。
- 若把 `--blue` 定义成高饱和 `#2563eb`，仍违反 U1；必须使用克制的墨蓝。

## 11. 验证计划

- `npm run check:colors`：exit 0，缺失 CSS 变量 0 项。
- `npm run site:check`：28/28 token 一致 + 6/6 对比度；`npm run site:test` 44/44。
- `npx tsc --noEmit`；`npm run build`（验证 CSS @import 打包）。
- `npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx`。
- `npx vitest run src/services/systemRuntime.test.ts -t "F2/F4-styles|F1/F2-styles"`（样式断言改读拆分后的 CSS 分片）。
- `npm run test:governance`：30/30、`findings: []`。
- CSS 规则序列等价核验：拆分前后规则选择器/声明序列一致；`z-index` 裸值 ≤ 3。
- Tauri 真机双主题截图走查：人工待验项（本环境无 Tauri WebView 自动化）。

## Scope Lock

- 允许修改：`.governance/issues/UI-1-1-CSS-SPLIT-TOKENS-01.md`、`.governance/scopes/UI-1-1-CSS-SPLIT-TOKENS-01.json`、`scripts/audit_ui_colors.mjs`、`site/tools/check-tokens.mjs`、`site/tests/site-contract.test.ts`、`src/services/systemRuntime.test.ts`、`src/styles.css`、`src/styles/**`。
- 禁止修改：`src/main.tsx`、`src/components/ag/**`、`src/components/settings/**`、`src/components/shell/UiSpotlightOverlay.tsx`、`src/components/ed/**`、`src/components/prv/**`、`src/shell/Workbench.tsx`、`src-tauri/**`、全部治理控制文档与 `scripts/test_governance.test.mjs`。
- 说明：P0 通过 token 定义止血，不抢改并发组组件；`src/styles.css` 保留为薄 `@import` 入口。
