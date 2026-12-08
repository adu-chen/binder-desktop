# Issue Trace: ED-XLSX-WP3-3-DIFFCARD-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`b9add725`

## 1. 用户可见症状
1. `xlsx_edit` 已能一次提交单元格 + 合并 + 布局 + 图表 + 条件格式 + 数据验证 + 页面设置 +
   替换/排序/去重，但画布上的 AI 裁决条只显示标题、摘要与最多 3 个单元格样本；
   结构/版式/对象类变更看不出来，用户不知道这条提案动了哪些表、哪些对象。
2. 多个待审提案只能逐条接受/拒绝，缺少批量裁决入口。
3. 跨表提案只显示主表名，未提示涉及多张表。

## 2. 入口点
- `src/components/ed/sheet/overlays/SheetDiffOverlay.tsx`（画布 AI 裁决条）
- `src/components/ed/SheetEditor.tsx`（提案状态、批量裁决）
- `src/services/xlsxService.ts`（`XlsxProposal` 契约）
- `src/sheet/sheetCore.test.ts` / `SheetEditor.interaction.test.tsx`

## 3. 相关规则
`BR-DE-DATA-004`（DiffCard / 裁决）、`BR-ED-DATA-011`（会话草稿事务）。
无 RULE_MISSING。

## 4. 相关链路
`DE-DIFF`（提案呈现与裁决）→ `ED-EDIT`（接受后落逻辑状态）。

## 5. 生产者块
- `XlsxProposal.ops`（后端 `de::xlsx_diff::XlsxProposal` 已序列化 `opKind` 算子）
- `summarizeXlsxProposalChanges`（新增纯函数，`src/sheet/interaction/XlsxProposalSummary.ts`）

## 6. 消费者块
- `SheetDiffOverlay`（标签行 / 明细 / 跨表提示 / 批量按钮）
- `SheetEditor`（顺序批量接受/拒绝与 busy 态）

## 7. 路径上的空规则块
纯前端呈现层，不新增 Rust 规则块；前端未强制 @GOV，摘要函数以 `// covers: BR-DE-DATA-004` 测试覆盖。

## 8. boundary 假设
- 摘要只读 `ops`（`opKind` + 字段）与 `patches` 回退，不改提案、不发 IPC。
- 未知算子忽略但不影响其他算子；ops 缺失时回退 `patches`，保持旧提案兼容。
- 批量裁决顺序提交，复用既有单条 `handleAcceptProposal` / `handleRejectProposal`，
  不新增并发写路径；任一失败由单条处理器捕获并保留其余待审。

## 9. 运行时假设
- 后端 `XlsxJournalOp` 序列化为 `{opKind: "cellPatches"|"mergeDelta"|"layoutDelta"|"structureCheckpoint"}`。
- `XlsxProposal` 的 `ops` 为可选字段；旧版回执无 `ops` 时走 `patches`。

## 10. 疑似不变量破坏
- 不破坏单条裁决语义：接受/拒绝按钮与 IPC 调用不变。
- 不破坏只读预览：裁决条仍在 `!readOnly` 时渲染。
- 不改变后端契约：仅给 `XlsxProposal` 增加可选 `ops` 视图类型（后端已输出）。

## 11. 任务目标与范围（WP-3.3）
1. `summarizeXlsxProposalChanges`：单元格/样式计数、合并增减、布局字段（列宽/行高/冻结/隐藏/
   筛选/图表/条件格式/数据验证/页面设置/标签色）、结构检查点，输出标签与明细项。
2. `SheetDiffOverlay`：标签行、跨表提示、明细折叠、多项待审批量接受/拒绝（busy 态）。
3. `SheetEditor`：批量裁决顺序执行并复用单条处理器。
4. 测试：sheetCore 纯函数 4 例 + 交互层结构标签/批量接受/批量拒绝 1 例。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/services/xlsxService.ts`、`src/sheet/interaction/XlsxProposalSummary.ts`、
`src/components/ed/sheet/overlays/SheetDiffOverlay.tsx`、`src/components/ed/SheetEditor.tsx`、
`src/sheet/sheetCore.test.ts`、`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、
`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src-tauri/**`、新增前端测试文件（预算 30 个已满）。

## 13. 验证计划
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `npx tsc --noEmit`
- `npm run test:governance`（ED 计数 639→644）与 `npm run governance:audit`
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
