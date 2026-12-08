# Issue Trace — SYS-HTML-1-1-FOUNDATION-01

- **task_id**: `SYS-HTML-1-1-FOUNDATION-01`
- **task_type**: `CODE_CHANGE`
- **owner_module**: `SYS`
- **related_audit**: `docs/research/binder-html-fullstack-audit-2026-12-07.md`
- **decisions_locked**: D1（`inspect`/`run` 双层 CSP + 显式保存自动续签信任）、D2（HTML 切页 Keep-Alive LRU=3 + 无头应用同步 `htmlUde`）、D3（UI Bridge 超时放宽至 12s 以容纳探针回传）、D4（审计报告归档）

## 变更摘要

1. `src-tauri/src/prv/routes.rs`
   - 为独立 HTML 预览增加 `probeHash`（44 字符 base64 SHA-256 强校验）与 `inspectMode`（`inspect | run | static`）：`inspect` 态下 CSP 仅放行单条 `'sha256-<probeHash>'`，文档脚本与外部 `.js/.mjs` 100% 阻断。
   - 独立 HTML 会话按工作区相对路径挂载 `binder-preview://localhost/{id}/{rel_path}`，解决 `../assets/*` 相对资源被浏览器 URL 规范化截断 `{id}` 的问题，同时严格维持工作区边界与隐藏目录/跨目录逃逸/符号链接拦截。
   - 新增 `retrust_html_if_already_trusted`，供显式保存路径仅对已授信 HTML 续签工作区 SHA-256（未授信文件不自动授信；完整性异常自动撤销）。
2. `src-tauri/src/workspace/routes.rs`
   - `route_save_doc` 在 `.html/.htm` 原子写盘成功后调用 `retrust_html_if_already_trusted`。
3. `src-tauri/src/ipc/ui_bridge.rs`
   - `DEFAULT_UI_BRIDGE_TIMEOUT_MS` 从 `5_000` 调整至 `12_000`（≤ `MAX_UI_BRIDGE_TIMEOUT_MS = 15_000`），避免 `html_edit` 复合试算+探针回传误超时。
4. `src/services/prvService.ts` + `src/services/prvRuntime.test.ts`
   - `openHtmlPreview` 新增可选 `options?: { probeHash?: string }`，仅当内联脚本 SHA-256 精确命中调用方显式传入的 `probeHash` 时排除在文档脚本统计之外，防止文档伪造 `data-binder-html-inspector` 属性绕过 `inspect` 零脚本边界。
5. `src/shell/Workbench.tsx`
   - 新增 `data-html-keepalive`（LRU=3，活动标签与脏会话固定保活），消除切页卸载导致撤销栈/视图模式/滚动/iframe 运行态丢失（P0-2）。
6. `src/services/deService.ts`
   - `applyOpenSessionDiff` 在 `html_file` 写入 `edStore` 后同步 `upsertHtmlUdeSession(diff.relPath, nextContent)`，消除无头/非活动态连续 `html_edit` 复用旧 base 的缺陷（P0-4）。

## 与并行组零冲突确认

未触碰 Excel 组（`xlsx_edit_tools.rs` / `native_xlsx/*`）、PPTX 组（`PptxEditor.tsx` / `pptx*`）、HTML 专组待开工文件（`src/htmlUde/*` / `HtmlCanvasEditor.tsx` / `HtmlRibbon.tsx` / `edHtmlUdeBridge.ts` / `html_ude_tools.rs`）。
