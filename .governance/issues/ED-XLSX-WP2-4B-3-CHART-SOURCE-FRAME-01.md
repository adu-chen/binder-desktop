# Issue Trace: ED-XLSX-WP2-4B-3-CHART-SOURCE-FRAME-01

## 1. 用户可见症状
选中浮动图表后，画布上看不出它引用的是哪块数据，改数据/改图表时只能凭猜测对照。

## 2. 入口点
`src/components/ed/SheetEditor.tsx::paintCanvas` → `renderSpreadsheetCanvas(state.chartSourceRange)`

## 3. 相关规则
`BR-ED-DATA-011`、`BR-DOC-DATA-004`。无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`。

## 5. 生产者块
`BR-DOC-DATA-004-RB-ED-ED-EDIT-301`（SheetEditor Canvas 宿主）

## 6. 消费者块
`src/sheet/renderer/GridCanvasRenderer.ts::paintQuadrant`（彩框 Pass）

## 7. 路径上的空规则块
`chartSourceRange` 为纯展示字段（无规则块）。

## 8. 任务目标与范围（WP-2.4B-3 第一项）
1. `GridRenderState` 新增 `chartSourceRange`：选中图表的数据源区域；
2. 渲染器在选区叠层之前绘制琥珀金虚线（2px）+ 半透明底彩框，避免压住主选区；
3. SheetEditor 由 `selectedChartId + charts` 派生该区域并接入 `paintCanvas` 依赖；
4. 本单仅此一项；图表随滚、8 向缩放手柄、公式框选/跨表 Point Mode、查找防跳项
   顺延后续单（需改 FloatingChartLayer / 查找扫描器，上下文与回归面较大）。

## 9. 允许修改与禁止触碰边界
允许：本 Issue/Scope、`.governance/active_scope.json`（仅并行 ID）、
`src/components/ed/SheetEditor.tsx`、`src/sheet/renderer/GridCanvasRenderer.ts`、
`src/sheet/sheetCore.test.ts`、`scripts/test_governance.test.mjs`。
禁止：不可变治理控制文档、其他并行 Scope 文件、`src-tauri/**`。

## 10. 验证计划
`npx tsc --noEmit`；`npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`；
`npm run test:governance`；`npm run governance:audit`。
