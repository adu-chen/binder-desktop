# Issue Trace: ED-XLSX-DYNAMIC-CAPACITY-01

> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`4536bb31`
> 状态：修复完成待验收（未提交）

## 1. 症状
- `DEF-R2-P1-04`（P1）：`LayoutIndex` 容量在构造时固定为 `max(200, rows+80)` / `max(30, cols+16)`，滚动到底/右、键盘导航、编辑/粘贴/填充或快照增长越过边界后无法继续扩展，必须关闭重开。
- `DEF-R3-P2-01`（P2）：名称框按 Enter 跳转后焦点停留在已 blur 的输入框/body，无法直接打字录入。

## 2. 入口点
`src/sheet/model/LayoutIndex.ts`、`useSheetViewport.ts`、`useSheetKeyboard.ts`、`SheetEditor.tsx`、`FormulaBar.tsx`。

## 3. 规则
`BR-ED-DATA-011`（表格编辑会话与视口一致性）；无 RULE_MISSING。

## 4. 链路
`ED-EDIT`。

## 5. 生产者块
既有 `BR-ED-DATA-011-RB-ED-ED-EDIT-341/343` 覆盖；本单不新增 @GOV。

## 6. 消费者块
Canvas 视口、键盘导航、名称框、粘贴/填充/事务提交。

## 7. 空规则块
无。

## 8. boundary 假设
- `ensureCapacity(minRows,minCols)` 在需求达到当前容量时按 +100 行 / +20 列扩展，保留行高、列宽、隐藏行列、冻结与缩放，重建前缀和。
- 触底/触右滚动、键盘导航、提交补丁、快照增长四个入口均调用扩容；扩容后触发一次重渲染更新滚动撑开层。
- 名称框 Enter 跳转完成并在 FormulaBar blur 后，通过 `onAfterJump` 把焦点交还网格容器。

## 9. 运行时假设
纯前端布局/焦点行为；真实滚动体感仍需 Release 人工复验。

## 10. 不变量
- 不改变已有行列几何、冻结边界与选区语义。
- 不改变后端会话容量/保存协议；扩容仅影响前端布局。
- 不改变名称框解析与跳转地址语义。

## 11. 范围
- `LayoutIndex.ts`：可变容量 + `ensureCapacity`。
- `useSheetViewport.ts`：触底/触右扩容并 bumpRender。
- `useSheetKeyboard.ts`：PageDown/方向键导航前扩容。
- `SheetEditor.tsx`：`selectSingleCell`、`commitPatches`、快照增长扩容；名称框跳转后焦点归还。
- `FormulaBar.tsx`：`onAfterJump` 回调。
- `sheetCore.test.ts` / `SheetEditor.interaction.test.tsx`：容量与名称框焦点回归（并入既有 `it`）。
- 本 Issue/Scope、`active_scope.json`。

## 12. 边界
允许：上述文件。
禁止：后端 `src-tauri/**`、其他格式编辑器、`cloud/**`、产品能力注册表、PPTX/HTML 文件。

## 13. 验证
`npx tsc --noEmit` 0；`npx vitest run sheetCore + interaction` 80 passed（41+39）；干净 worktree `governance:audit` passed，0 finding。
