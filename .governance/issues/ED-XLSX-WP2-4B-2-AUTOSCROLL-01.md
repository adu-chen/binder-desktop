# Issue Trace: ED-XLSX-WP2-4B-2-AUTOSCROLL-01

## 1. 用户可见症状
拖选区域或拖动填充柄到视口边缘时不会自动滚动，超出可视区的数据无法一次性框选，只能反复松手滚屏再拖。

## 2. 入口点
`src/components/ed/sheet/hooks/useSheetPointerMachine.ts::handlePointerMove / handlePointerUp`

## 3. 相关规则
`BR-ED-DATA-011`（选区语义）。无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`。

## 5. 生产者块
`BR-ED-DATA-011-EFFECT-ED-ED-EDIT-345`（指针状态机 RB/Effect 块，本单扩展其 rAF 循环）

## 6. 消费者块
`src/components/ed/SheetEditor.tsx`（选区/填充预览重绘）

## 7. 路径上的空规则块
`computeAutoScrollDelta` 为纯几何 UTIL（`rules: []`）。

## 8. 任务目标与范围（WP-2.4b 第二批第一项）
1. 新增纯函数 `computeAutoScrollDelta`：指针进入视口 24px 边缘阈值区时按距离线性给出每帧 ±14px 以内的 `dx/dy`，离开阈值区返回 0。
2. 指针状态机接入 rAF 循环：拖拽中靠近边缘即启动（对同一指针事件续算选区）、离开则停帧、`handlePointerUp` 必停（不泄漏 rAF）。
3. 本单仅此一项；图表随滚/8 向手柄/彩框、框选与跨表 Point Mode、查找防跳项留在 WP-2.4B-3。

## 9. 允许修改与禁止触碰边界
允许：本 Issue/Scope、`.governance/active_scope.json`（仅并行 ID）、
`src/components/ed/sheet/hooks/useSheetPointerMachine.ts`、`src/sheet/interaction/SheetInteractionUtils.ts`、
`src/sheet/sheetCore.test.ts`、`scripts/test_governance.test.mjs`。
禁止：不可变治理控制文档、其他并行 Scope 文件、`src-tauri/**`、`src/sheet/renderer/**`、`SheetEditor.tsx`（本单不改组件）。

## 10. 验证计划
`npx tsc --noEmit`；`npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`；
`npm run test:governance`；`npm run governance:audit`。
