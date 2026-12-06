---
文档编号：DE-WAVE2-FIX-01
文档状态：A
负责模块：DE
文档职责：Wave 2 DE 模块 F1 局部重叠保留与 F6 traceId 透传 Issue Trace
上游约束：A-DE-M-T-01_DiffEdit技术设计.md、A-DE-I-P-01_DiffEdit接口协议.md、A-DE-M-S-01_DiffEdit状态机设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/DE-WAVE2-FIX-01.json 与 DE 设计文档/源码/测试对齐
使用边界：仅覆盖 DE 模块设计升格（F1）、F6 traceId 透传及 DE 侧 @GOV/covers 修复
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：DE-WAVE2-FIX-01

## 1. 用户可见症状
1. 同一文档的多操作 `PendingDiff` 被后续单块修改局部重叠时，原先整张前卡被误标为 `superseded_by_diff` 过期，丢失其余非重叠块的裁决与 LIFO 回滚基线。
2. `de.expire_diff` 在旧 diff 未挂 `proposal_batches.turn_id` 时日志落为 `traceId: null`。

## 2. 入口点
- `src/diffCore/coordinator.ts::analyzeDiffOverlap` / `doDiffsOverlap`
- `src/services/deService.ts::expireOverlappingPendingDiffs` / `expireDiff`
- `src/store/deStore.ts::DiffView`、`src/components/de/DiffCard.tsx`
- `src-tauri/src/de/routes.rs::route_expire_diff` / `resolve_expire_trace_context`

## 3. 相关规则
- `BR-DE-DATA-001`、`BR-DE-DATA-002`、`BR-DE-DATA-003`、`BR-DE-STATE-001`、`BR-SYS-STATE-008`

## 4. 相关链路
`DE-DIFF`（联动 `ED-EDIT`）

## 5. 生产者块
- `BR-DE-DATA-001-API-DE-DE-DIFF-023`（增挂 `BR-DE-DATA-003`）位于 `src/diffCore/coordinator.ts`
- `BR-DE-DATA-001-DATA-DE-DE-DIFF-020` 位于 `src/diffCore/types.ts`
- `BR-DE-DATA-001-API-DE-DE-DIFF-030` 位于 `src-tauri/src/de/routes.rs`

## 6. 消费者块
- `BR-DE-DATA-001-RB-DE-DE-DIFF-007` 位于 `src/store/deStore.ts`
- `BR-DE-DATA-002-RB-DE-DE-DIFF-003` 位于 `src/components/de/DiffCard.tsx`
- `src/services/deService.ts::expireOverlappingPendingDiffs`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `coordinator.ts` 声明 `does_not=mutate_document_or_call_ipc`：新增 `analyzeDiffOverlap` 为纯函数，保持不改文档、不调 IPC 的边界假设。
- `SM-DE-01` 升格 F1 后：仅在 `full_superseded`（后卡整篇替换或前卡全部目标已被单次/累计覆盖）时经 `supersededByDiff` 转 `Expired`；`partial` 保持 `Pending` 并记录 `supersededTargetKeys` / `residualTargetKeys` / `partialOverlapByDiffIds`。

## 9. 运行时假设
- 局部重叠保留不破坏 LIFO 完整回滚守卫；同一文档多卡仍遵守逐卡独立终态与三终态不可逆约束。

## 10. 疑似不变量破坏
- 审计发现 F1 局部重叠保留先于设计落地，已由人类裁决确认升格写入 `A-DE-M-T-01`、`A-DE-I-P-01`、`A-DE-M-S-01` 并同步 `coordinator.ts` `@GOV`（补挂 `BR-DE-DATA-003`）及拆行修复 `// covers:`。

## 11. 验证计划
- 前端：`npx vitest run src/services/deRuntime.test.ts src/components/de/DiffReview.test.tsx`、`npx tsc --noEmit`
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib de::`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/DE-WAVE2-FIX-01.json` 中 `allowed_files`（14 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 DE 模块 Wave 2 独立 Issue Trace，承接人类裁决升格 F1 至设计/接口/状态机 |
