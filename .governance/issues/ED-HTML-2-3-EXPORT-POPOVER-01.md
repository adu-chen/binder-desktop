# ED-HTML-2-3-EXPORT-POPOVER-01 · 内联 Popover 与真定格打印/自包含导出

状态：A。承接 2026-12-08 Phase 2.3 派单。

## Issue Trace（压缩）

1. **症状**：链接/图片仍用 `window.prompt`（WKWebView 红线）；定格打印在 Tauri 主路径打印实时外壳而非冻结快照；无画布内导出（自包含 HTML/PDF/PNG）。
2. **入口**：`HtmlCanvasEditor.tsx` 命令面、`HtmlRibbon.tsx` 导出入口、`htmlExport.ts` 纯管线。
3. **规则**：`BR-ED-DATA-010`、`BR-PRV-DATA-004`。
4. **链路**：`ED-EDIT → PRV-VIEW`。
5. **生产者**：`BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171`。
6. **消费者**：系统打印对话框 / 浏览器下载。
7. **空规则块**：无。
8. **boundary**：打印快照 = 剥离脚本/探针/sid + 冻结动画 + 定宽；自包含导出默认禁脚本并注入 `CSP` 与 `binder-integrity`（sha256 协议与 `inspect_html_integrity` 一致）。
9. **运行时假设**：工作表图片通过 `prv.media_src` + fetch 转 data URL；不可解析资源保留原相对路径并回传 warning。
10. **不变量**：导出不改文档真值；打印不改 source。
11. **验证**：`tsc`、Vitest、`cargo test ag::html_ude_tools`。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files: [HtmlCanvasEditor.tsx, components/ed/html/*, htmlUde/*, 测试]
forbidden_files: [Workbench.tsx, deService/edService, prvService, prv/routes.rs, ADUS.md, scripts/test_governance.test.mjs, active_scope.json]
```

## Task Runtime Report

- **task_id**: `ED-HTML-2-3-EXPORT-POPOVER-01`
- **status**: `IMPLEMENTED（待审阅）`
- **changed_files**:
  - `src/components/ed/html/HtmlInlinePrompt.tsx`（新增：内联 Popover 表单，Enter 提交/Esc 取消）
  - `src/components/ed/html/htmlExport.ts`（新增：自包含导出 + CSP + binder-integrity + PNG 栅格化）
  - `src/components/ed/html/htmlSourceSync.ts`（新增：链接/路径校验、属性读取、工作区路径解析）
  - `src/components/ed/html/HtmlRibbon.tsx`（导出 HTML/PDF/PNG 入口）
  - `src/components/ed/HtmlCanvasEditor.tsx`（删除原生 prompt/confirm、真定格打印图层、导出命令、打印样式）
  - `src/services/edRuntime.test.ts`（+1）、`src/components/ed/EditorCore.test.tsx`（+1）
- **validation**:
  - `npx tsc --noEmit`：通过（0 error）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过 16/16（含 Popover 校验/落盘、定格打印 `srcdoc` 冻结快照）。
  - `npx vitest run src/services/edRuntime.test.ts`：通过 79/79（含自包含导出：图片内联、脚本剥离、CSP、sha256 协议复算一致）。
  - `cargo test --lib -- ag::html_ude_tools`：2/2。
  - `grep window.prompt|alert|confirm`（`Html*` / `html/*`）：0 残留。
- **验收对照**：
  1. 链接/图片/旧草稿确认全部改为内联 Popover 与内联确认，URL/路径校验错误就地展示。
  2. 定格打印：先渲染 `#binder-html-print-root` 的冻结快照 iframe，再打印主窗口，`@media print` 仅保留快照层（含 500ms 兜底触发与清理）。
  3. 自包含导出：相对图片经 `prv.media_src` + fetch 转 data URL；注入 CSP 与 `binder-integrity`，摘要协议与 `inspect_html_integrity` 一致（64 位零占位后重算，已单测复算）。
  4. PDF 入口走系统打印对话框（可存为 PDF）；PNG 入口用 SVG foreignObject → canvas 栅格化，失败时显式提示。
- **unresolved_items**:
  - PDF 未接后端 PDF 生成器，依赖系统打印对话框“存储为 PDF”。
  - PNG 栅格化对复杂外部字体/极长页面的保真度有限；离屏渲染失败时仅提示，不阻断。
  - 图片内联依赖 `prv.media_src` 授权与前端 fetch，跨域/权限失败时保留原相对路径并回传 warning。
  - `npm run test:governance` 当前 672（本单 +2），基线 669 待 SYS 统一更新。
