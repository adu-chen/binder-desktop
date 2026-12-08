# ED-HTML-2-2-RIBBON-L3-01 · Ribbon 高频编辑对标 DOCX L3

状态：A。承接 2026-12-08 Phase 2 派单单 2。

## Issue Trace（压缩）

1. **症状**：HTML 画布 65 个控件中 42 个仅内存态、12 项 DOCX 高频能力缺失；无查找替换/图片/表格/链接/列表/右键菜单/删除键/缩放/A4；无 token 文档切主题只改 DOM 不落盘。
2. **入口**：`HtmlRibbon.tsx`、`HtmlCanvasEditor.tsx`、`ops.ts`。
3. **规则**：`BR-ED-DATA-010`。
4. **链路**：`ED-EDIT`。
5. **生产者**：`BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171`。
6. **消费者**：`HtmlUdeSession` 事务日志（ED-HTML-1-3）。
7. **空规则块**：无。
8. **boundary**：所有新增编辑均走 `runHtmlUdeSessionTransaction`（可撤销）；查找替换走 `str_replace`（受 script/base64 保护区约束）；图片只接受工作区相对路径，不内联远程 URL。
9. **运行时假设**：右键菜单/Delete/缩放均为宿主层交互，不写入文档真值。
10. **不变量**：不触碰 DOCX/XLSX/PPTX 与 SYS 冻结文件。
11. **验证**：`tsc --noEmit`、相关 Vitest、`cargo test --lib -- ag::html_ude_tools`。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files: [components/ed/html/*, HtmlCanvasEditor.tsx, htmlUde/{ops,types,officePresets,inspectorRuntime,codePane}.ts(x), 测试]
forbidden_files: [Workbench.tsx, deService/edService/prvService, prv/routes.rs, ADUS.md, scripts/test_governance.test.mjs, 任意 xlsx/pptx]
```

## Task Runtime Report

- **task_id**: `ED-HTML-2-2-RIBBON-L3-01`
- **status**: `IMPLEMENTED（待审阅）`
- **changed_files**:
  - `src/components/ed/html/HtmlFindReplaceBar.tsx`（新增：⌘F/⌘H 统一浮条、大小写/全词/计数/逐项与全部替换）
  - `src/components/ed/html/htmlSourceSync.ts`（查找匹配、唯一替换片段、内联样式读取、表格增删行列）
  - `src/components/ed/html/HtmlRibbon.tsx`（查找替换组、行内格式组、媒体与表格组、缩放与 A4）
  - `src/components/ed/HtmlCanvasEditor.tsx`（命令面实现、右键菜单、Delete/Backspace、缩放、主题 token 落盘）
  - `src/htmlUde/inspectorRuntime.ts`（contextmenu 探针消息）
  - `src/htmlUde/types.ts`（A4 幅面、context_menu 消息）
  - `src/services/edRuntime.test.ts`（+1）、`src/components/ed/EditorCore.test.tsx`（+1）
- **validation**:
  - `npx tsc --noEmit`：通过（0 error）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过 15/15（含 ⌘F/⌘H 替换落盘、主题 `:root` 注入、A4/缩放、Delete 删除）。
  - `npx vitest run src/services/edRuntime.test.ts`：通过 77/77（含查找/全词/唯一片段/表格行列/内联样式纯函数）。
  - `cargo test --lib -- ag::html_ude_tools`：2/2 通过（Rust 本单未改逻辑）。
- **验收对照**：
  1. 查找替换：`str_replace` 事务（受 script/base64 保护区约束），逐项替换用唯一上下文片段，全部替换按大小写变体分组；可 ⌘Z。
  2. 高频控件：斜体/下划线/删除线（元素级 toggle）、行内代码/链接（整段文本节点 `wrap_text`）、有序/无序列表（`replace_element`）、图片插入/替换（工作区相对路径）、表格增删行列（parse5 结构改写）、Delete/Backspace、右键菜单（编辑/复制/上移下移/删除/复制选择器）、缩放 50%–200%/适应宽度、A4 纸张。
  3. 无 token 主题：自动注入 `<style>:root{...}</style>` 到 `<head>` 并进入事务日志，落盘生效。
- **unresolved_items**:
  - 行内格式为“元素级”toggle，不支持任意选区局部格式化（需后续 text-range 选择模型）。
  - 链接/图片使用 `window.prompt` 输入路径，未接文件选择器（需 SYS/WS 弹窗能力）。
  - 表格操作面向常规单 `tbody` 表格；嵌套表格/复杂 colspan 不做结构推断。
  - A4 与缩放为视图态，不写入文档；A4 仅改画布/打印宽度。
  - `npm run test:governance` 当前 ED 前端用例总数 669（本单 +2、单 1 +2）；基线 652 需 SYS 在全流水线落盘后统一更新（并行 PPTX/Sheet 流也各自 + 用例）。
