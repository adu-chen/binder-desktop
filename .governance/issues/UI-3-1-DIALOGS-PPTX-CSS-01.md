# Issue Trace: UI-3-1-DIALOGS-PPTX-CSS-01

- **Task ID**: `UI-3-1-DIALOGS-PPTX-CSS-01`
- **Owner**: UI-DS
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单 UI Phase 3 单 1；Phase 2 收官 `b1ea997e`
- **Upstream**: `UI-2-1-PRIMITIVES-FOCUS-TRAP-01`（消费 `focusTrap` / `useFocusTrap`）

## 1. 用户可见症状

1. 全仓仍有 9 个手写 `aria-modal` 弹窗未接入 Focus Trap：Tab 可逃到背景，初始焦点与关闭归还缺失。
2. `DocLockOverlay` 只读锁定弹窗无统一焦点边界；AG 图片灯箱/长文本查看器/引用浮层同样无 trap。
3. PPTX Ribbon 把 93 处视觉样式写在 JSX 内联 `style`，无法主题化、无法随 token 统一，且 `ribbon-pptx.css` 长期为空占位。
4. PPTX AI 大纲弹窗与部分 PPTX 外壳仍含非法 UI 硬编码色（`#475569` / `#64748b` / `#b91c1c`）。

## 2. 入口点

- ED：`VisualDiagramDialog`、`FunctionPlotDialog`、`ChartDataModal`、`pptx/ChartDataModal`、`MusicScoreDialog`、`DocLockOverlay`
- AG：`ToolCallCard`（全屏视觉截图）、`MessageList`（图片灯箱 + 长文本查看器，2 处）、`Composer`（附件灯箱 + 长文本查看器，2 处）
- PPTX：`PptxRibbon`、`PptxAiOutlineDialog`、`SlideCanvasStage`（仅纯 UI 外壳静态样式）
- 样式：`src/styles/ribbon-pptx.css`

## 3. 相关规则

- `BR-SYS-STATE-004`：关闭前决策弹窗；本单不改决策协议。
- `BR-ED-DATA-012` / `TERM-ED-014`：`DocLockOverlay` 的本地访问锁语义；保持只读/解锁边界。
- `BR-AG-STATE-003`（Autocomplete/附件投影）与 AG 视觉捕获：只加焦点边界，不改 store/service 协议。
- `BR-PRV-DATA-001`：预览只读；本单不新增编辑入口。
- `TERM-SYS-001`：UI 外壳颜色必须 token 化；内容调色板/动态业务样式保持内联。
- `RULE_MISSING`：无“PPTX Ribbon 内联样式”专门 BR；以 `ribbon-pptx.css` 分片与现有测试兜底。

## 4. 相关链路

- `ED-EDIT`（可视化/图表/乐谱/文档锁）
- `AG-EDIT`（附件查看与视觉捕获灯箱）
- `PRV-VIEW`（PPTX 预览宿主，只读）

## 5. 生产者块

- `BR-ED-DATA-012-EFFECT-ED-ED-EDIT-319` 位于 `DocLockOverlay.tsx`（保留 @GOV，不改 boundary）。
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003` 位于 `PrvPanel.tsx`（UI-3-2 只加状态栏，不加编辑入口）。
- 其余弹窗为展示层，无新增 @GOV。

## 6. 消费者块

- 9 个弹窗消费 `useFocusTrap`；`Dialog.tsx` 保持唯一集中 `aria-modal` 语义。
- `PptxRibbon` / `PptxAiOutlineDialog` 消费 `ribbon-pptx.css` 的 `.pptx-i*` / `.pptx-ai-i*` 类。
- `ShellComponents.test.tsx` 的既有 `it` 增加 Popover 断言（UI-3-2 同文件）。

## 7. 路径上的空规则块

无新增 `rules: []`；`DocLockOverlay` 保留既有 @GOV block。

## 8. boundary 假设

- `in=DialogOpenState | out=FocusTrappedModal`：只改变焦点边界，不改业务提交/关闭结果。
- `in=PptxRibbonInlineStyle | out=StaticCssClass`：只抽静态视觉；动态坐标/缩放/旋转/填充色/主题色保持内联。
- `in=PptxAiOutlineUiColor | out=TokenColor`：不改内容调色板与生成结果。

## 9. 运行时假设

- `useFocusTrap` 在面板挂载后同步落焦，卸载/关闭归还 `previousActiveElement`。
- 各弹窗面板保留既有 `role="dialog"` / `aria-modal` / `aria-label`，仅增加 `ref` 与 `tabIndex={-1}`。
- `ribbon-pptx.css` 在 `styles.css` 中位于 `ribbon-sheet.css` 之后，双 class 规则保持高于单 class 的优先级。

## 10. 疑似不变量破坏

- 若 `DocLockOverlay` 允许 Esc 关闭，会绕过本地锁；本单不添加关闭回调。
- 若把动态幻灯片内容样式误抽为静态类，会破坏画布呈现；只抽无 JS 表达式的静态对象。
- 若删除 `aria-modal` 的既有可访问名，现有测试/辅助技术会退化；全部保留。
- 若 `PptxRibbon` 类抽取值带 JS 条件，会改变禁用/选中态；保留 10 处动态内联。

## 11. 验证计划

- `npm run check:colors`、`npm run site:check`、`npx tsc --noEmit`、`npm run build`。
- `npx vitest run ShellComponents AgentUI PrvToolbar EditorCore`；PPTX 抽测 `EditorControls -t "ED-BPPTX-FOUNDATION-01"`。
- `npm run test:governance` 35/35、`findings: []`。
- 全仓 `aria-modal` 文件逐个人工确认 `useFocusTrap`/`Dialog`；`PptxRibbon` `style={{` ≤ 10。
