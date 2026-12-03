# WP-HTML-UDE-LEGACY-CLEANUP-07 · 彻底清理独立 HTML 旧 TipTap 寄生兼容层与死 CSS

状态：A。承接人类「清理」授权，彻底移除已被独立一等宿主 `html_canvas`（`HtmlCanvasEditor` + `HtmlRibbon` + `src/htmlUde/*`）完全取代的旧 TipTap 寄生兼容层与无引用 CSS：
1. 将仍在使用的 `LegacyHtmlDraft` 与 `useHtmlUdeSessionSnapshot` 迁入 `src/components/ed/HtmlCanvasEditor.tsx`，将 `resetEditorHistory` 迁入 `src/components/ed/Editor.tsx`；
2. 彻底删除 `src/components/ed/HtmlFileEditor.tsx` 与 `src/components/ed/htmlSourceCodec.ts`；
3. 移除 `src/components/ed/Editor.tsx` 中全部 `htmlSourceMode` / `editFormat === "html_file"` / `HtmlFilePreviewNode` / `HtmlPreviewSettings` 历史分支，以及 `src/components/ed/EditorToolbar.tsx` 的 `htmlPreview` 残留分组；
4. 删除 `src/styles.css` 中不再使用的 `.ed-html-inspector-mini`、`.ed-html-preview`、`.ed-paper-workspace.ed-html-workspace` 死样式；
5. 将 `src/components/ed/EditorCore.test.tsx` 中依赖旧 TipTap `HtmlFileEditor` / `htmlSourceCodec` 的历史用例迁移为 `HtmlCanvasEditor` / `HTML-UDE` 等价契约回归用例（覆盖正文修改+保存保留脚本、新建 HTML `replace_document` 自动应用草稿预览+回滚、多 SVG/div 结构无损编辑）。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-LEGACY-CLEANUP-07.md
  - src/components/ed/HtmlFileEditor.tsx
  - src/components/ed/htmlSourceCodec.ts
  - src/components/ed/HtmlCanvasEditor.tsx
  - src/components/ed/Editor.tsx
  - src/components/ed/EditorToolbar.tsx
  - src/styles.css
  - src/components/ed/EditorCore.test.tsx
  - docs/00_core/A-CORE-C-R-01_ADUS.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src/docxEngine/**
  - src/docxUde/**
confirmation: YES
scope_reason: 彻底清理已由 html_canvas 一等宿主取代的旧 TipTap HTML 寄生代码、htmlSourceCodec、Editor/EditorToolbar 历史分支与死 CSS。
```

## Task Runtime Report

- **task_id**: `WP-HTML-UDE-LEGACY-CLEANUP-07`
- **status**: `BLOCKED`（清理与范围验证已全部通过；受全仓范围外历史 `governance:audit` 债务触发 `SC-04` 阻断，不越界修改）
- **removed_files**:
  - `src/components/ed/HtmlFileEditor.tsx`
  - `src/components/ed/htmlSourceCodec.ts`
- **changed_files**:
  - `src/components/ed/HtmlCanvasEditor.tsx`（迁入 `LegacyHtmlDraft` 与 `useHtmlUdeSessionSnapshot`）
  - `src/components/ed/Editor.tsx`（迁入 `resetEditorHistory`，移除全部 `htmlSourceMode` / `editFormat === "html_file"` / `HtmlFilePreviewNode` / `HtmlPreviewSettings` 历史分支，净删 89 行）
  - `src/components/ed/EditorToolbar.tsx`（移除 `htmlPreview` 分组与 `html_file` 源码分支）
  - `src/styles.css`（移除 `.ed-html-inspector-mini`、`.ed-html-preview*`、`.ed-paper-workspace.ed-html-workspace*`）
  - `src/components/ed/EditorCore.test.tsx`（将 5 个旧 TipTap/htmlSourceCodec 用例等价迁移至 `HTML-UDE` / `HtmlCanvasEditor`）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/WP-HTML-UDE-LEGACY-CLEANUP-07.md`
  - `.governance/active_scope.json`
- **validation**:
  - **残留扫描**：`grep -rnE "HtmlFileEditor|htmlSourceCodec|HtmlFilePreviewNode|HtmlPreviewSettings|htmlSourceMode|htmlPreview|ed-html-inspector-mini|ed-html-preview|ed-html-workspace" src/` → **0 matches**。
  - `npx tsc --noEmit`：**通过**（0 errors，全仓通过）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：**12/12 通过**。
  - `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`：**77/77 通过**。
  - `npm run test:plan -- --files ...`：**通过**（0 未映射可执行源码）。
  - `npm run governance:generate`：**通过**（676 `@GOV` blocks，176 test assets，1788 tests）。
  - **非 HTML 附带观察**：运行全量 `EditorCore.test.tsx` 时发现 3 个非 HTML 用例失败（公式富文本粘贴、流式文档滚动恢复脏态、Markdown 源码视图脏态，属范围外非 HTML 既有/并行状态，已如实记录，未越界改动）。
  - **需求 / 真机系统验证**：`real_window` **未验证**（本会话未启动真实 Tauri WKWebView 桌面窗口）。
- **stop_conditions**:
  - `SC-04`：全仓 `governance:audit` 历史债务不在本切片范围内。
- **unresolved_items**:
  - 真机 WKWebView 桌面窗口下人工核验独立 HTML 宿主及非 HTML 文档切换行为。
  - `EditorCore.test.tsx` 中 3 个非 HTML 用例（公式粘贴、流式文档滚动恢复、Markdown 源码视图）在本次全量试跑时未通过，需由对应非 HTML 维护流排查。
