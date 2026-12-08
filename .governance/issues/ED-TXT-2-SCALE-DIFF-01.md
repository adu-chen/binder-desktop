---
文档编号：ED-TXT-2-SCALE-DIFF-01
文档状态：A
负责模块：ED / DE
文档职责：Issue Trace —— 纯文本大文件性能与上限保护、diffCore 块级回滚协议、EPUB 导出回归
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01、A-PRV-M-T-01、docs/research/binder-ed-core-audit-2026-12-08.md
直接承接：2026-12-08 人类阶段 2 单 2 开工单
使用边界：不改 EPUB 阅读器/预览；不改 PCG 注册表；不改 DE 调用方（deService）；不触碰并行组在飞文件
变更要求：仅改 Scope allowed_files；新增断言并入既有 it；完成后不 commit
---

# Issue Trace — ED-TXT-2-SCALE-DIFF-01

## 1. 用户可见症状

纯文本大文档每次按键都对全文做 `toString()` + FNV + store 写回，并逐光标重算全文字数，10 MiB 级文件易卡顿；超大文件无明确拒绝/降级提示；`diffCore` 仅支持整文档回滚，单张文本 DiffCard 拒绝会回滚整篇；EPUB 只有多章节导出测试，单源 `md → epub` 缺回归。

## 2. 入口点

- `src/components/ed/PlainTextEditor.tsx`：CodeMirror `updateListener`、`updateStatus`、加载 effect、Diff 宿主适配器。
- `src/diffCore/types.ts::DiffHostAdapter`、`src/diffCore/coordinator.ts`。
- `src-tauri/src/prv/mod.rs::export` 测试模块。

## 3. 相关规则

- `BR-ED-DATA-013`（纯文本逐字/EOL 保真）
- `BR-ED-STATE-003`（保存冲突/脏态）
- `BR-DE-DATA-001`（跨宿主 Diff 锚点）
- `BR-DE-DATA-003`（重叠/回滚顺序）
- `BR-PRV-DATA-002`（预览/转换/导出）
- 未发现 RULE_MISSING。

## 4. 相关链路

`ED-EDIT` → `DE-DIFF`；`PRV-VIEW`（EPUB 导出）。

## 5. 生产者块

- `BR-ED-DATA-013-RB-ED-ED-EDIT-348` 等位于 `PlainTextEditor.tsx`。
- `BR-DE-DATA-001-DATA-DE-DE-DIFF-020` / `BR-DE-STATE-001-DATA-DE-DE-DIFF-020` 位于 `src/diffCore/types.ts`。
- `BR-DE-DATA-001/003-API-DE-DE-DIFF-023` 位于 `src/diffCore/coordinator.ts`。
- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001` 位于 `src-tauri/src/prv/mod.rs`。

## 6. 消费者块

- `deService` reject/rollback 调用方（当前仍调用 `rollbackDocumentDraft`，见 §10）。
- `EditorCore.test.tsx` 纯文本宿主/Diff 回归。
- `src/services/prvRuntime.test.ts` EPUB 只读/导出边界。
- Rust `prv::tests::export_pipeline_format_matrix`。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；`MarkdownSourceView` 之外无新视图块。无需 triage。

## 8. boundary 假设

- PlainText 块 `does_not=normalizeLineEndingsOrWriteDiskWithoutSave`：节流只延后 store 投影，保存仍读视图最新正文；flush 在保存/切页/卸载前执行 → 成立。
- Diff 块 `does_not=mutate_document`：新增 `rollbackBlockDraft` 由宿主执行局部恢复，diffCore 只编排 → 成立。
- PRV 导出 `out=exportedFile`：EPUB 测试只读产物，不改预览入口 → 成立。

## 9. 运行时假设

- CodeMirror doc 是最新真值；`edStore.updateContent` 可节流 150ms，保存/切页/卸载前强制 flush。
- `deStore` 在 reject 时仍会将 `baseContent` 传给宿主；`rollbackBlockDraft` 通过 `DiffAnchor.text_line` 定位目标行。
- 工作单写的 `src/components/ed/diffCore/**` 实际不存在；真实目录为 `src/diffCore/**`（Scope 已按真实目录登记并在报告标注）。

## 10. 疑似不变量破坏

- 节流期间 `setTabState` 触发的 store 订阅若回灌旧内容会覆盖视图 → 已用 pending timer + `lastFlushedRef` 守卫，并加测试。
- 超大文件若仍挂载 CM 可能卡死 → 超过 10 MiB 拒绝加载 CM、只读预览前 200k 字符，禁用保存/导出/打印。
- 块级回滚若直接改整篇字符串会吞掉区间外编辑 → 使用 `text_line` 区间 patch，区间外当前行保留。
- **集成已闭环**（人类 2026-12-08 批准扩展 Scope）：`deService.ts` 活跃文档 reject 分支优先 `rollbackDiffDraft`；仅 `scope === "block" && ok` 时保留区间外编辑，否则无缝回退原 `rollbackDocumentDraft` / `replace_document`；HTML UDE journal 分支未改动。

## 11. 验证计划

- `npx tsc --noEmit`；`npx vitest run src/services/deRuntime.test.ts src/components/ed/EditorCore.test.tsx src/components/prv/PrvToolbar.test.tsx src/services/prvRuntime.test.ts`；`npm run test:governance`（30/30）。
- 断言并入既有 `it`：plain text 节流/撤销/上限；deRuntime 既有 reject `it` 内追加 text_line 块级回滚保留区间外编辑（新增 it=0）。
- Rust：`cargo test --lib -- prv::tests::export_pipeline_format_matrix`（新增 md→epub 产物/能力表断言）。
- 不改 PCG 注册表；不新增阅读器。
