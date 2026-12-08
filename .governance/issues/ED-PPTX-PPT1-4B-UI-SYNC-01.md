# Issue Trace — ED-PPTX-PPT1-4B-UI-SYNC-01（PPT-1.4b 前端消费局部刷新 + 放映 P0-9）

1. **任务**：前端对齐冻结 DTO、消费 `binder:pptx-session-changed` / `binder:pptx-proposals-changed` 做按页增量刷新、拒绝单卡不再从磁盘重建、精准定位锚点、放映过滤隐藏页。
2. **依据**：审计 P0-1（切标签丢编辑）、P0-2（拒绝重载毁 undo）、P1-7（定位锚）、P0-9（隐藏页放映）。
3. **范围**：`docServicePptx.ts`、`PptxEditor.tsx`、`SlideshowOverlay.tsx`、`pptxP0.test.ts`（断言并入既有 it）与治理两件。
4. **禁止**：`Workbench.tsx`、`edService.ts`、`deService.ts`、任何 XLSX/Sheet、`scripts/test_governance.test.mjs`。
5. **验收**：`npx tsc --noEmit` 0 错误；`npx vitest run src/components/prv/pptxP0.test.ts` 通过；`npm run test:governance` 无新增漂移。
