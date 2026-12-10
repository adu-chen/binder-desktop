---
文档编号：ED-IC-03
文档状态：A
负责模块：ED
文档职责：Issue Trace —— 编辑器快捷键接入 CommandRegistry、IME/焦点守卫与右键菜单统一
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01、AUD-INTERACTION-CHROME-01（P0-1/P0-2/P0-8/P0-9/P0-10）
直接承接：2026-12-10 人类派单 ED-IC-03
使用边界：不改 commandRegistry / shell / ws / src-tauri；不删弱断言；新增导出须 @GOV 并 generate
变更要求：仅改 Scope allowed_files；未新增前端测试文件，不改 ED 基线计数
---

# Issue Trace — ED-IC-03

## 1. 用户可见症状

- 原生 Edit 菜单与画布编辑器的撤销/剪切/复制/粘贴快捷键曾竞争；单文档 ⌘S 被 Save All 捕获，画布单文档保存无法独立执行。
- 中文输入法选词时 ⌘J/⌘K/⌘U 可能误触；表格重命名/搜索输入框内仍会触发画布快捷键；PPTX ⌘K 不校验焦点是否在画布。
- 表格网格/工作表标签右键菜单是独立内联实现，无四边翻转/键盘导航/焦点恢复；快捷键文案硬编码 ⌘；DOCX 工具栏标注 ⌘P 但无绑定。

## 2. 入口点

- `Editor.tsx` 保存处理器/assist 快捷键/⌘U 监听。
- `sheet/hooks/useSheetKeyboard.ts` 窗口级快捷键。
- `PptxEditor.tsx` 保存/编辑/⌘K 监听。
- `GridContextMenu.tsx`、`SheetTabBar.tsx` 右键菜单。
- `EditorToolbar.tsx` 打印快捷键文案。

## 3. 相关规则

- `BR-SYS-DATA-017`（CommandRegistry / 交互 Chrome，只消费不修改）
- `BR-ED-STATE-003`（保存冲突/脏态）
- `BR-ED-DATA-011`（表格交互）
- `BR-DOC-DATA-002`（PPTX 编辑）
- 未新增规则；无 RULE_MISSING。

## 4. 相关链路

`ED-EDIT`、`SYS-UI-BRIDGE`（命令注册/分发）、`DE-DIFF`（保存裁决）。

## 5. 生产者块

- `BR-ED-STATE-003` 保存块（Editor/Sheet/Pptx 既有）。
- `BR-ED-DATA-011` 表格键盘块（useSheetKeyboard）。
- `BR-DOC-DATA-002` PPTX 编辑块。
- 不修改 `commandRegistry` 的 `BR-SYS-DATA-017` 生产者块。

## 6. 消费者块

- 三个编辑宿主注册的 `doc.save` / `edit.*` 命令由全局 dispatcher、macOS `sys:menu-command` 与右键菜单消费。
- `ContextMenu` / `resolveSurfaceMenu` 消费网格与工作表标签菜单项。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；前端组件为纯交互层。
- 不新增导出符号，无需 governance:generate。

## 8. boundary 假设

- 命令注册只增加内存注册栈，`run` 调用既有保存/编辑函数，不改变保存 boundary → 成立。
- 右键菜单迁移只替换呈现原语，保留原回调与动作集合 → 成立。
- 捕获阶段 ⌘S 仅在对应宿主可见/激活时拦截，用于绕过 SaveAll capture；⇧⌘S 不拦截 → 成立。

## 9. 运行时假设

- `registerCommands` 后挂载覆盖已有同名命令，卸载 disposer 精准还原（registry 既有契约）。
- `isImeComposing` / `isEditableElement` 对 WKWebView 的 `keyCode 229` 与 input/textarea/select/contenteditable 成立。
- 表格窗口监听在网格隐藏输入框聚焦时允许跳过（editing 态由内联编辑器承接）。

## 10. 疑似不变量破坏

- 若 Pptx 本地 keydown 与全局 dispatcher 同时执行 → 在本地 handler 增加 `defaultPrevented` 早退，避免双重保存/撤销。
- 若捕获 ⌘S 无条件拦截 → 仅在对应宿主可见/聚焦时拦截，且不拦截 Shift/Alt；⇧⌘S 留给全局 Save All。
- 若迁移菜单丢失动作 → 逐项保留原回调与子菜单。

## 11. 验证计划

- `npx tsc --noEmit`。
- ED Vitest：CommandRegistry 注册/还原、IME/输入框隔离、`detectShortcutConflicts` 无同 scope 冲突。
- `npm run test:governance`（计数不变）与 `npm run governance:audit`。
- 不新增测试文件/用例数；断言并入既有 it。
