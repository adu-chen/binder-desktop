# Issue Trace — ED-XLSX-WP1-5B-PREVIEW-SAVEALL-01

1. **任务编号**：`ED-XLSX-WP1-5B-PREVIEW-SAVEALL-01`（主规划 `WP-1.5b`，前端 `ED` 模块补齐，零触碰 Excel 专组 Rust `WP-1.1`/`WP-1.2`）
2. **归属模块**：`ED`（仅编辑前端 `ED` 源码及对应测试，不修改 `src-tauri/` 任何文件）
3. **触发原因**：
   - `src/services/xlsxService.ts` 的 `XlsxDryRunSample` / `XlsxSessionSnapshot` / `XlsxProposal` / `XlsxAdjudicationResult` DTO 滞后于 `WP-1.3a` 后端契约（缺少 `beforeDisplay`/`afterDisplay`、`beforeValue`/`afterValue`、`readOnly`、`pendingProposalIds`、`affectedCells`、`fullReloadNeeded` 与 `listDirtyXlsxSessions`）；
   - `SheetDiffOverlay.tsx` 与 `SheetEditor.tsx` 仍读已不存在的 `s.before`/`s.after` 字符串，导致工作簿 Diff 裁决条显示 `A1: (空) → (空)`；
   - `SheetEditor.tsx` 未订阅 `binder:xlsx-session-changed` 且拒绝提案后未应用 `res.affectedCells`/`res.fullReloadNeeded`，无法随 `WP-1.3a` 真草稿态实时渲染与精准回滚；
   - `edService.ts` 中 `bxlsx` 适配器 `supportsHeadless: false`，且 `performSaveAll` 未拉取后端 `ed.xlsx_list_dirty_sessions`，导致未打开 UI 标签页的后台脏工作簿被 `Save All` 遗漏。
4. **影响链路**：`ED-EDIT`、`BR-ED-DATA-011`、`BR-DE-DATA-004`
5. **允许修改文件**：
   - `src/services/xlsxService.ts`
   - `src/components/ed/sheet/overlays/SheetDiffOverlay.tsx`
   - `src/components/ed/SheetEditor.tsx`
   - `src/services/edService.ts`
   - `src/services/edRuntime.test.ts`
   - `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
   - `.governance/issues/ED-XLSX-WP1-5B-PREVIEW-SAVEALL-01.md`
   - `.governance/scopes/ED-XLSX-WP1-5B-PREVIEW-SAVEALL-01.json`
6. **禁止修改文件**：所有 Rust `src-tauri/` 文件及核心治理控制文档。
7. **验证计划**：`npx tsc --noEmit`、`npx vitest run src/services/edRuntime.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`npm run test:governance`。
