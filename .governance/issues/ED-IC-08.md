---
文档编号：ED-IC-08
文档状态：A
负责模块：ED
文档职责：Issue Trace —— PlainText/HtmlCanvas 交互闭环（CommandRegistry、IME/保活守卫、右键迁移）与 ED 残余旧右键菜单收口
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01、AUD-INTERACTION-CHROME-01
直接承接：2026-12-10 人类派单 ED-IC-08
使用边界：仅改 ED 两宿主、3 处旧菜单引用与既有 ED 测试；不新增测试文件；不改 commandRegistry/ui/shell/src-tauri
变更要求：仅改 Scope allowed_files；断言并入既有 it()，不改 ED 基线
---

# Issue Trace — ED-IC-08

## 1. 用户可见症状

- 纯文本宿主没有 CommandRegistry 命令与右键菜单，⌘S 落回工作台级 saveAll，右键被全局兜底拦截。
- HTML 画布宿主没有命令注册；窗口 keydown 缺 IME/保活可见性守卫，隐藏保活标签会误抢快捷键；右键仍是手写 div 浮层。
- ED 仍有 Editor / TableMoveControls / ImageMoveControls 三处 `../shell/ContextMenu` 兼容壳引用，未统一到 `ui/ContextMenu`。

## 2. 入口点

- `PlainTextEditor.tsx`：CodeMirror 视图、saveRef、handlePrint/handleExport、编辑器容器。
- `HtmlCanvasEditor.tsx`：宿主 keydown、handleSave/Undo/Redo、findMode、iframe `binder-html:context_menu` 与内联菜单。
- `Editor.tsx`、`TableMoveControls.tsx`、`ImageMoveControls.tsx`：旧菜单 import 与渲染。

## 3. 相关规则

- `BR-ED-DATA-013`（纯文本逐字保存）
- `BR-ED-DATA-010`（HTML 单真值 UDE）
- `BR-ED-DATA-001/003/007`（富文本/分页/表格图片控制）
- `BR-SYS-DATA-017`（CommandRegistry / 统一右键，只消费不修改）
- 未新增规则；无 RULE_MISSING。

## 4. 相关链路

`ED-EDIT`、`SYS-UI-BRIDGE`。

## 5. 生产者块

- `BR-ED-DATA-013` 纯文本宿主块（PlainTextEditor）。
- `BR-ED-DATA-010` HTML 宿主块（HtmlCanvasEditor）。
- 3 处旧菜单仅呈现层，无业务生产者变更。

## 6. 消费者块

- `SurfaceContextMenu` 消费 `editor.plaintext` / `editor.html` 命令；`CommandRegistry` 全局 dispatcher 消费保存/撤销/查找命令。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；不新增导出符号，无需 governance:generate。

## 8. boundary 假设

- 命令与菜单只调用既有 save/undo/redo/find/export/print/节点操作，不改变宿主 boundary → 成立。
- 保活实例仅在 `activePath === path` 时注册/响应，隐藏实例不覆盖命令 → 成立。

## 9. 运行时假设

- `isImeComposing` 对 WKWebView keyCode 229 / isComposing 成立。
- `SurfaceContextMenu` 空命令不渲染；`ContextMenu` 提供键盘导航/四边翻转/焦点恢复。
- iframe 右键菜单仍由既有 `binder-html:context_menu` 消息驱动，迁移只替换浮层原语。

## 10. 疑似不变量破坏

- 若隐藏保活实例仍注册命令 → 会覆盖活动实例；注册 effect 以 activePath 为门。
- 若 HTML 本地 keydown 与全局 dispatcher 双重执行 → 增加 `defaultPrevented` 早退。
- 若右键冒泡到编辑器/全局兜底 → 菜单容器 `preventDefault + stopPropagation`。
- 若旧 ContextMenu 迁移丢失 onSelect/disabled/danger → 逐项保留原菜单定义。

## 11. 验证计划

- `npx tsc --noEmit`
- ED Vitest：`EditorCore.test.tsx`（PlainText/HtmlCanvas）与 `EditorControls.test.tsx`（Table/Image 菜单）
- `rg "shell/ContextMenu" src/components/ed/` 为 0
- `npm run test:governance`、`npm run governance:audit`
- 不新增测试文件/用例数，不修改 scripts/test_governance.test.mjs。
