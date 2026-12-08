# Issue Trace — SYS-HTML-1-3-WIRE-01

- **task_id**: `SYS-HTML-1-3-WIRE-01`
- **task_type**: `CODE_CHANGE`
- **owner_module**: `SYS`
- **depends_on**: `cadd038f`（HTML Phase 1 `sessionStore` 可屏蔽事务日志）与 `60e73705`（`AG-PPTX-PPT1-3-FIRSTCLASS-01`）

## 变更摘要

1. `src/services/deService.ts`
   - `acceptDiff` 对 `html_file` 接受成功后调用 `acceptHtmlUdeProposal(diff.relPath, diffId)` 封存日志条目。
   - `rejectDiff` 对存在可屏蔽日志条目的 `html_file`（含活跃与非活动/无头会话）优先经 `replayHtmlJournal` 预演 + `rejectHtmlUdeProposal` 精准 tombstone 重放，保留用户在 AI 提案之后的手动编辑与兄弟提案，不再误触整篇回滚或 `ED_OPEN_SESSION_AFTER_MISMATCH`；若 `de.reject_diff` 失败或返回 `expired`，自动补偿恢复编辑器内容与 `htmlUde` 日志快照；重放冲突时显式报冲突而非静默吞编辑。
2. `src/services/edService.ts`
   - `acceptAppliedPendingDiffsForSave` 对 `html_file` 已接受提案同步调用 `acceptHtmlUdeProposal`。
   - `saveTextSession` 在 `.html/.htm` 显式保存落盘且无保存期并发修改后调用 `compactHtmlUdeSessionOnSave` 压缩日志（会话缺失时回落 `upsertHtmlUdeSession`）。
3. `src/services/deRuntime.test.ts`
   - 在既有 `rejectDiff` 后置编辑用例内补充 HTML 可屏蔽日志精准回滚保留后置人工编辑断言（不漂移 DE 测试用例数基线）。
4. `src-tauri/src/ag/pptx_ude_tools.rs`
   - 为 `exec_pptx_op_catalog` / `exec_pptx_inspect` 补齐 `@GOV` 标注块（`BR-AG-DATA-018-QUERY-AG-AG-TOOL-326/327`），清零 `governance:audit` 未标注告警。
5. `scripts/test_governance.test.mjs`
   - 同步 ED 前端测试总数基线 `652 → 669`（`+8` PPTX `0c784789`、`+5` HTML Phase 1 `cadd038f`、`+4` HTML Phase 2）。

## 与并行组零冲突确认

未触碰 HTML Phase 2 未提交文件（`HtmlCanvasEditor.tsx` / `HtmlRibbon.tsx` / `HtmlFindReplaceBar.tsx` / `htmlSourceSync.ts` / `codePane.tsx` / `inspectorRuntime.ts` / `types.ts` / `edRuntime.test.ts` / `EditorCore.test.tsx`）或任何 Excel / PPTX 专组文件。
