---
文档编号：PRV-IC-06
文档状态：A
负责模块：PRV
文档职责：Issue Trace —— 只读预览区（DOCX/PDF/图片/表格/PPTX）接入统一右键菜单
上游约束：ADU.md §6、ADP.md §3.1、A-PRV-M-T-01、AUD-INTERACTION-CHROME-01（P0-3 / W4 IC-09）
直接承接：2026-12-10 人类派单 PRV-IC-06
使用边界：只改 PrvPanel 与既有 PrvToolbar 测试；仅挂 PrvToolbar 既有回调，不做占位；不改 commandRegistry/ui/shell/src-tauri
变更要求：仅改 Scope allowed_files；未新增 it()，不改 PRV 基线
---

# Issue Trace — PRV-IC-06

## 1. 用户可见症状

只读预览区（DOCX / PDF / 图片 / 表格 / PPTX）此前没有右键菜单；用户无法在预览上下文快速复制所选内容、缩放/旋转/放映、创建或打开编辑草稿、重载、导出、打印或本地打开。全局右键兜底虽已屏蔽 WKWebView 原生菜单，但预览区仍是 0 挂载。

## 2. 入口点

- `src/components/prv/PrvPanel.tsx`：`.prv-body` 预览内容容器与 PrvToolbar 既有回调。
- `src/components/prv/PrvToolbar.test.tsx`：PrvPanel 图片 / PDF / DOCX 既有用例。

## 3. 相关规则

- `BR-PRV-DATA-001`（预览只读，不产生文档模型变更/脏态）
- `BR-PRV-DATA-002`（加载/失败/不支持明确态）
- `BR-SYS-DATA-017`（CommandRegistry / 统一右键，只消费不修改）
- 未新增规则；无 RULE_MISSING。

## 4. 相关链路

`PRV-VIEW`、`SYS-UI-BRIDGE`。

## 5. 生产者块

- `BR-PRV-DATA-001` 只读预览块（PrvPanel，既有）。
- 菜单动作全部复用 PrvToolbar 既有 `onZoomChange` / `onFitView` / `onRotate` / `onPlaySlideshow` / `onEnterEdit` / `onReload` / `onExport` / `onPrint` / `onOpenExternal`。

## 6. 消费者块

- `SurfaceContextMenu` 消费 `prv.preview.*` 命令；`CommandRegistry` 全局 dispatcher 消费菜单项。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；不新增导出符号，无需 governance:generate。

## 8. boundary 假设

- 命令只调用既有回调，不改变预览只读 boundary → 成立。
- 菜单项按 `getPreviewToolbarCapabilities` 与实际回调显隐，无回调不渲染 → 成立。

## 9. 运行时假设

- `SurfaceContextMenu` 在无命令时返回 null → 成立。
- `.prv-body` 上的右键不会穿透 iframe（iframe 内事件不冒泡）→ 成立。
- 嵌入的 SheetEditor 网格右键先 `preventDefault`，PrvPanel 检测 `defaultPrevented` 后不重复弹菜单 → 成立。

## 10. 疑似不变量破坏

- 若在输入框/contenteditable 上接管右键 → 本单对这些目标直接放行。
- 若复制项在无选区时出现 → `selectionText` 为空时 `when` 为 false。
- 若导出/草稿无回调仍显示 → `canCreateDraft` / `exportFormats` / `canPrint` 均来自实际能力与回调。

## 11. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/components/prv/PrvToolbar.test.tsx`
- `npm run test:governance`（PRV 基线不变）
- `npm run governance:audit`（0 findings）
- 不新增 `it()`，不修改 scripts/test_governance.test.mjs。
