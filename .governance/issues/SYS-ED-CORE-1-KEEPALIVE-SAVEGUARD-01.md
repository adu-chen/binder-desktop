# Issue Trace — SYS-ED-CORE-1-KEEPALIVE-SAVEGUARD-01

- **task_id**: `SYS-ED-CORE-1-KEEPALIVE-SAVEGUARD-01`
- **task_type**: `CODE_CHANGE`
- **owner_module**: `SYS`
- **related_audits**: `docs/research/binder-ed-core-audit-2026-12-08.md`、`docs/research/binder-emb-audit-2026-12-08.md`

## 变更摘要

1. 归档两份全栈只读审计报告：
   - `docs/research/binder-emb-audit-2026-12-08.md`
   - `docs/research/binder-ed-core-audit-2026-12-08.md`
2. `src/shell/Workbench.tsx`（修复通用 ED 审计 P1：纯文本保活名不副实）
   - 新增 `openPlainTextTabs` / `keptPlainTextTabs`（活动标签 + 脏会话固定保活，其余 LRU=3）与 `data-plain-text-keepalive` 容器，切页不再卸载重建 `PlainTextEditor`，保住 CodeMirror 撤销栈与滚动位，兑现 `editorHostRegistry` 契约。
3. `src/services/edService.ts`（修复通用 ED 审计 P0-3：文本/Markdown 保存期编辑被静默回退）
   - `saveTextSession` 将 `changedDuringSave` 守卫从仅限 `html_file` 扩展到全部文本会话（含 `text` / `plain_text`），保存期间有新输入时不再回写旧提交内容，保持 `dirty` 并持久化最新脏快照。
   - `saveMarkdownSession` 新增对称 `changedDuringSave`（比对 `sessionVersion` 与最新内容）守卫，防止 Markdown 保存窗口内的新输入被旧 `logicalContent` 静默覆盖。
4. `src/services/edRuntime.test.ts`
   - 在既有保存并发保护用例内补充纯文本与 Markdown 保存期并发输入不回退、保持 `dirty` 断言（不漂移 ED 测试计数基线 677）。

## 与并行组零冲突确认

未触碰 EMB Phase 1 文件（`layoutAuditProbe.ts` / `uiInteractionLock.ts` / `uiSnapshot.ts` / `uiAgentBridge.ts` / `visualCapture.ts` / `craft_visual_workbench.md` / `prompts.rs` / `systemRuntime.test.ts`）及通用 ED 组阶段 0/1 文件（`Editor.tsx` / `BlockIdExtension.ts` / `PrvPanel.tsx` / `TablePreview.tsx` / `PlainTextEditor.tsx` / `EditorCore.test.tsx` / `PrvToolbar.test.tsx`）。
