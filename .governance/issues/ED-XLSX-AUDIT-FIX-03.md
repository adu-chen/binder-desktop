# Issue Trace: ED-XLSX-AUDIT-FIX-03

> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`78c03101`
> 状态：修复完成，待人类确认后提交（未提交）

## 1. 症状
- DEF-08：WAL 损坏/检查点缺失时静默丢弃未保存事务；`recoveredFromWal` 前端无消费，无丢弃状态可观测。
- DEF-09：工作表重命名/删除后的跨表公式重写失败被 `Err(_) => Ok(snapshot)` 吞掉。
- DEF-06：DiffCard 摘要对“删除最后一个图表/CF/DV、清空筛选、取消隐藏”不显示结构变更。
- DEF-10：选区视觉导出按单元格全量循环，无格数上限，大选区可卡死 UI。

## 2. 入口点
`ed/xlsx_session/wal.rs`、`ed/xlsx_session/recalc.rs`、`XlsxProposalSummary.ts`、`SheetVisualExport.ts`、`SheetEditor.tsx`。

## 3. 规则
`BR-ED-DATA-011`（会话/撤销/WAL）、`BR-DE-DATA-004`（Diff 呈现）；无 RULE_MISSING。

## 4. 链路
`ED-EDIT` / `DE-DIFF`。

## 5. 生产者块
既有 ED-EDIT / DE-DIFF @GOV 块覆盖；本单不新增 @GOV。

## 6. 消费者块
会话快照 UI、DiffCard、选区导出按钮。

## 7. 空规则块
无新增。

## 8. boundary 假设
- WAL 丢弃/恢复在 `XlsxSessionSnapshot.walRecovery` 显式暴露，并打结构化 `[xlsx-wal]` 日志；不改变恢复算法。
- 跨表重写失败返回 `ED_XLSX_CROSS_SHEET_REWRITE_FAILED`（可重试），不再静默返回旧快照。
- 导出上限 20,000 格（可测试参数），超限返回 `{ok:false, reason}`；不遍历全表。
- 摘要对比 before/after 数量，输出 `图表 −N` / `条件格式 −N` / `数据验证 −N` / `筛选已清除` / `取消隐藏`。

## 9. 运行时假设
WAL 测试通过真实会话提交→关闭→重开验证；前端断言并入既有 `it` 块，ED 测试数保持 652。

## 10. 不变量
不改变 WAL 记录格式/恢复顺序；不改变 DiffCard 接受/拒绝语义；不改变导出 SVG 结构。

## 11. 范围
- `wal.rs`/`types.rs`/`session_core.rs`：`wal_recovery` 字段 + 日志 + Rust 单测。
- `recalc.rs`：错误显式上抛。
- `XlsxProposalSummary.ts`：删除/清除/取消隐藏摘要 + 测试。
- `SheetVisualExport.ts`/`SheetEditor.tsx`/`xlsxService.ts`/`sheetCore.test.ts`：导出上限 + 错误提示 + 测试（同一 `it` 内）。

## 12. 边界
允许：上述文件、本 Issue/Scope。
禁止：PPTX/HTML、核心治理控制文档、`scripts/test_governance.test.mjs`、ADUS。

## 13. 验证
`cargo test --lib -- ed::xlsx_session`（含 WAL 测试）；`npx vitest run src/sheet/sheetCore.test.ts` 41/41；最终全量 1011/1011、tsc 0、前端 318/318、治理三门外加 audit 0 finding。
