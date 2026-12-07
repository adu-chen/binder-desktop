---
文档编号：ED-WAVE4-FIX-01
文档状态：A
负责模块：ED
文档职责：Wave 4 ED/DOC 侧 DOCX 2.0 保存自动接受 PendingDiff 与封面插入 contentHash 一致性修复 Issue Trace
上游约束：A-ED-M-T-01_编辑器技术设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/ED-WAVE4-FIX-01.json 与 ED/DocxUde 代码及测试
使用边界：仅覆盖 `src/services/edService.ts`、`src/services/edRuntime.test.ts`、`src/docxUde/state.ts`、`src/docxUde/docxUde.test.ts`
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-WAVE4-FIX-01

## 1. 用户可见症状
1. **[P1 / F2]** DOCX 2.0 活跃标签连续预览 `ude_batch` Diff 后按 `Cmd+S` 保存，有效 PendingDiff 被误判为 `ED_DRAFT_BASE_ADVANCED` 过期而非自动接受。
2. **[P1 / F1 / 清源第 3 轮 W-1]** `docx_edit` 执行 `block.insert(coverPage)` 返回的 `contentHash` 与紧邻 `docx_inspect` 水合后的 `contentHash` 不一致；且含封面文档在用户显式关闭 `differentFirstPage: false` 后，后续普通正文编辑不得覆写 `differentFirstPage`。

## 2. 入口点
- `src/services/edService.ts::acceptAppliedPendingDiffsForSave`
- `src/docxUde/state.ts::executeUdeTransaction`

## 3. 相关规则
- `BR-CORE-STATE-001`、`BR-ED-DATA-001`、`BR-ED-DATA-003`

## 4. 相关链路
`ED-EDIT`

## 5. 生产者块
- `src/services/edService.ts::acceptAppliedPendingDiffsForSave`（DOCX 2.0 实时 HTML 与 PM JSON 双向一致校验）
- `src/docxUde/state.ts::executeUdeTransaction`（仅在新引入首块独立封面且未显式设置 `differentFirstPage` 时同步开启 `sections[0].differentFirstPage = true` 并写入 `affectedDomainSet.add("section:0")`）

## 6. 消费者块
- `src/services/edService.ts::saveDocxDocument`
- `src/docxUde/adapters.ts::syncSideDomainsToV2Session`、`buildHydratedSideState`
- `src/services/edUdeBridge.ts::projectEditorDocxOverview`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `acceptAppliedPendingDiffsForSave` 仅在保存入口传入 PM JSON 且 `v2Session.pmDoc` 未偏离本次保存 PM JSON 时，使用 `session.content`（实时 HTML）对齐 `draftAfterContent`；用户手工改写正文会同步更新 `session.content` 与 `pmDoc`，仍触发 `ED_DRAFT_BASE_ADVANCED`。
- `executeUdeTransaction` 仅在事务前 `!hasLeadingStandaloneCoverPage(state.editorState.doc)` 且事务后 `hasLeadingStandaloneCoverPage(workingEditorState.doc)` 且 `!explicitFirstPageSet` 时推导 `differentFirstPage: true`，绝不覆写用户对已有封面显式关闭的 `titlePage: false`。

## 9. 运行时假设
- `getDocxV2Session(relPath)` 自动解析 `pendingPmDocGetter`，返回的 `pmDoc` 为最新实时文档树。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；`v2SessionStore` 持久化与 `de.accept_draft_diff` / `de.expire_diff` 控制态契约完全保持一致。

## 11. 验证计划
- 前端：`npx vitest run src/docxUde/docxUde.test.ts src/services/edRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ED-WAVE4-FIX-01.json` 中 `allowed_files`（7 个文件，含 `src/docxUde/adapters.ts` 的 `twipsToMm` 精度修正以消除 `section:0` 同步舍入漂移）。
- 禁止修改的文件：不在允许列表中的文件默认禁止（含 SYS / AG / DE 域文件）。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 按 ADU §6.2 建立 ED 模块 Wave 4 封板与清源第 3 轮 W-1 独立 Issue Trace |
