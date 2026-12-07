# Issue Trace: ED-XLSX-WP2-4B-INTERACTION-P1-01

## 1. 用户可见症状
- 公式编辑时按 `F4` 无反应，无法把 `A1` 循环切成 `$A$1 / A$1 / $A1`（Excel 高频输入习惯）；
- 设有下拉列表验证的单元格可以输入任意文本，选项约束形同虚设；
- 双击行号缝没有「自动适配行高」，多行/换行内容被裁切，只能手工拖行高。

## 2. 入口点
- `src/components/ed/sheet/hooks/useSheetKeyboard.ts` 全局 keydown（编辑态）
- `src/components/ed/SheetEditor.tsx::commitInlineEdit`
- `src/components/ed/SheetEditor.tsx::handleDoubleClick`（行号缝）

## 3. 相关规则
`BR-ED-DATA-011`（写入与选区语义）、`BR-DOC-DATA-004`（保真展示几何）。无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`。

## 5. 生产者块
- `BR-ED-DATA-011-RB-ED-ED-EDIT-341` 位于 `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
- 新增 `toggleFormulaRefAbsolute` / `findDataValidationViolation` 为 `ED-EDIT` 链路 UTIL（`rules: []`）

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx`（提交拦截、双击自适应、持久化）

## 7. 路径上的空规则块
`SheetInteractionUtils` 中的两个新纯函数按 UTIL 登记，不新增 `@GOV` ID。

## 8. 任务目标与范围（WP-2.4b 第一批）
1. **公式 Point Mode · `F4` 绝对/相对切换**：编辑态下对公式中最后一个 A1 引用按
   `A1 → $A$1 → A$1 → $A1 → A1` 循环；非公式文本与无引用公式不处理。
2. **数据验证输入拦截**：提交内联编辑时，若目标格命中下拉规则且值非空且不在选项内，
   拒绝写入、保持编辑态并提示可选项（空值与规则外单元格放行）。
3. **双击行号缝自动适配行高**：按该行已加载单元格内容（显式换行 + 自动换行按列宽折行）
   计算所需行高（24–360px），写回布局并持久化到工作簿。
4. **明确顺延到 `ED-XLSX-WP2-4B-2`**：浮动图表随滚 + 8 向缩放手柄 + 数据源彩框、
   拖拽边缘 Auto-scroll、公式框选/跨表 Point Mode、全表查找防跳项
   （均需改 FloatingChartLayer / 指针状态机循环 / 查找扫描器，单独立单评审更安全）。

## 9. 允许修改与禁止触碰边界
允许：本 Issue/Scope、`.governance/active_scope.json`（仅并行 ID）、
`src/components/ed/SheetEditor.tsx`、`src/components/ed/sheet/hooks/useSheetKeyboard.ts`、
`src/sheet/interaction/SheetInteractionUtils.ts`、
`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`src/sheet/sheetCore.test.ts`、
`scripts/test_governance.test.mjs`。
禁止：不可变治理控制文档、其他并行 Scope 文件、`src-tauri/**`、`src/sheet/renderer/**`、
`NumFmtEngine`、`useSheetPointerMachine`（WP-2.4a-2 已收口）。

## 10. 验证计划
`npx tsc --noEmit`；`npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`；
`npm run test:governance`（计数同步）；`npm run governance:audit`（0 findings）。
