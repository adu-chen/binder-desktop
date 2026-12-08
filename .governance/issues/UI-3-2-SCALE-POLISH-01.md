# Issue Trace: UI-3-2-SCALE-POLISH-01

- **Task ID**: `UI-3-2-SCALE-POLISH-01`
- **Owner**: UI-DS
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单 UI Phase 3 单 2；Phase 2 收官 `b1ea997e`
- **Upstream**: `UI-2-1-PRIMITIVES-FOCUS-TRAP-01` / `UI-2-2-SHELL-DIALOG-MIGRATION-01`

## 1. 用户可见症状

1. 四宿主顶栏高度存在 32px vs 34px 漂移：标题栏/侧栏起点、TabStrip、AG tabs、Ribbon、PRV 顶栏不齐。
2. 控件高度、字体字号、圆角、图标描边各自硬编码；高危及 UI 外壳硬编码色散落在 Top 文件。
3. Phase 2 交付的 `Popover` 没有回归断言。
4. PRV 预览缺少与编辑宿主节奏一致的底部只读状态栏；1080–1199 窄桌面窗宽下三栏缺少明确溢出兜底。

## 2. 入口点

- `src/styles/tokens.css`（尺度 token / topbar）
- `src/styles/{shell,base,ui-primitives,preview-toolbar,settings-center,ribbon-docx}.css`
- `src/components/prv/PrvPanel.tsx`（只读底部状态栏）
- `src/components/shell/ShellComponents.test.tsx`（既有 `it` 内 Popover 断言）
- `src/components/ed/{RibbonContextualTabs,EditorToolbar}.tsx`（UI 外壳色 token 化）

## 3. 相关规则

- `TERM-SYS-001`：DesignToken；UI 外壳颜色/尺度必须可追溯。
- `BR-PRV-DATA-001`：预览只读硬边界；状态栏不得出现编辑入口。
- `X-FORBID-012`：不得经 UI 总线/模拟点击绕过 Diff Edit；本单无业务写路径。
- `RULE_MISSING`：无“跨宿主尺度”专门 BR；以 token 与既有布局测试兜底。

## 4. 相关链路

- `PRV-VIEW`（只读状态栏；不新增编辑入口）
- `APP-SHELL`（三栏布局、TabStrip/标题栏）
- `ED-EDIT`（Ribbon/工具条尺度）

## 5. 生产者块

- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003` 位于 `PrvPanel.tsx`，本单只加只读 footer。
- 不新增 @GOV；不改任何业务 store/service 协议。

## 6. 消费者块

- `PrvPanel`、`PrvToolbar`、`Shell`、`RibbonContextualTabs`、`EditorToolbar` 消费新 token。
- `ShellComponents.test.tsx` 既有 Dialog/ContextMenu/Popover 测试块。

## 7. 路径上的空规则块

无新增 `rules: []`。

## 8. boundary 假设

- `in=LayoutViewportWidth | out=ThreeColumnLayout`：1080 clamp 保持，仅加窄桌面溢出兜底。
- `in=PreviewPathAndStatus | out=ReadOnlyStatusFooter`：只展示格式/页数/缩放/只读，无编辑入口。
- `in=UiShellColor | out=TokenColor`：只替换边框/状态/分隔等 UI 外壳色，内容调色板保持原值。

## 9. 运行时假设

- `--topbar-h: 32px` 与 `--rb-top-h: var(--topbar-h)` 使四宿主顶栏一致；`layoutStore` 1080 clamp 不变。
- 新 token 不删除旧 `--r-1/2/3`，避免存量视觉回归。
- Popover 关闭后归还 `previousActiveElement`；外部 pointerdown 与 Esc 均只触发一次 `onClose`。

## 10. 疑似不变量破坏

- 若把 topbar 统一到 34px，会推高标题栏/TabStrip/AG 并挤压工作区；本单统一到 32px。
- 若把内容调色板（PPTX/HTML 色板）当 UI 色替换，会破坏文档内容；只替换 UI 外壳。
- 若 PRV 状态栏引入按钮/编辑入口，违反 `BR-PRV-DATA-001`；本单仅只读文本。
- 若 Popover 测试新增 `it`，会漂移 `test:governance` 基线；断言并入既有 `it`。

## 11. 验证计划

- `npm run check:colors`、`npm run site:check`、`npx tsc --noEmit`、`npm run build`。
- `npx vitest run ShellComponents AgentUI PrvToolbar EditorCore`（新增 `it` = 0）。
- `npm run test:governance` 35/35、`findings: []`。
- 1080/1199/1440 三档手工走查（Tauri 真机）。
