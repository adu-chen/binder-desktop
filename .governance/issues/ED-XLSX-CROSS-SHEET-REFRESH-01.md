# Issue Trace: ED-XLSX-CROSS-SHEET-REFRESH-01

> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`949efc6d`
> 状态：修复完成待验收（未提交）

## 1. 症状
- `DEF-R2-P1-01`：修改 `Sheet1!B2`（12→20）后，未保存切到 `Sheet2`，`Sheet2!B2/B3` 仍显示旧缓存 56/207.00，而非 64/243.00；保存重开仍缺最新 `<v>`。
- `DEF-R2-P2-01`：展开 Sheet Ribbon 二级工具栏后，表格第 1–3 行被滚出/遮挡；`standard.xlsx` 只读预览居中容器偏窄，D 列 `Revenue` 被截断。

## 2. 入口点
- `ed::xlsx_session::read_range_with_session`（data_ops.rs）跨表求值。
- `ed::xlsx_session::save_session`（session_core.rs）与 `recalculate_session`（recalc.rs）。
- `SheetEditor` Ribbon 展开后的 scrollTop 补偿；`PrvPanel` 只读 XLSX 宿主宽度。

## 3. 规则
`BR-ED-DATA-011`（会话读取/保存一致性）、`BR-DOC-DATA-004`（OOXML 写回）。无 RULE_MISSING。

## 4. 链路
`ED-EDIT` → `DOC-CONVERT`（保存落盘）。

## 5. 生产者块
既有 ED-EDIT 查询/写入块覆盖；本单不新增 @GOV。

## 6. 消费者块
`SheetEditor` 切表读、`ed.xlsx_save_session`、只读 `PrvPanel`。

## 7. 空规则块
无。

## 8. boundary 假设
- 读取其他工作表时，磁盘基线必须叠加该表未提交 `overlay` 与 `style_overrides`（复用 `action_to_affected` 语义）。
- 保存时对 `dirty_formula_coords` 中的公式用整工作簿求值写回最新 `<v>`；未受影响公式缓存保持不变。
- Ribbon 展开只通过占位块推下固定模块，不再额外改 `scrollTop`，避免顶部行被主动滚出。
- 只读 XLSX 预览宿主占满可用宽度，Canvas 自己承担滚动。

## 9. 运行时假设
纯 Rust/React 布局修复；真实 Release 复验仍需人类在 B6 场景执行。

## 10. 不变量
- 不改公式语法/求值器语义，不改变未受影响公式的缓存。
- 不改 Ribbon 页签/按钮，不改可编辑会话保存协议。
- 保存草稿不得改写原件。

## 11. 范围
- `data_ops.rs`：其他表 overlay/style 合并 + 范围扩展。
- `recalc.rs`：`recalculate_session` 改用整工作簿求值；新增保存前脏公式缓存计算。
- `session_core.rs`：保存时写回最新 `<v>`。
- `xlsx_session/tests.rs`：跨表编辑→切换→保存→重开联合回归；更新旧“剥离缓存”断言为新“写回缓存”。
- `SheetEditor.tsx`：删除 Ribbon 展开 scrollTop 补偿。
- `PrvPanel.tsx` + `preview-toolbar.css`：只读 XLSX 宿主占满宽度。
- 本 Issue/Scope、`active_scope.json`。

## 12. 边界
允许：上述文件。
禁止：其他格式编辑器、`src-tauri/**` 其他模块、`cloud/**`、`.governance/product-capability-registry.json`、PPTX/HTML 文件。

## 13. 验证
`cargo test --lib ed::xlsx_session::tests::` 33 passed；`npx tsc --noEmit` 0；`npx vitest run ...interaction.test.tsx` 39 passed；`npm run governance:audit` 本 Scope 零违规（干净 worktree 复验）。
