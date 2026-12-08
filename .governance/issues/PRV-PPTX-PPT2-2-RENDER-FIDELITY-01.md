# Issue Trace — PRV-PPTX-PPT2-2-RENDER-FIDELITY-01（PPT-2.2 渲染保真 L3）

1. **任务**：预设形状 ≥120/187；连线起止箭头真实 `marker`；图表数据标签/次轴/轴标题/gapWidth；spAutoFit、图案填充 ≥24、表格 banding 重算。
2. **依据**：审计渲染矩阵（预设 54/187、箭头不画、图表标签/次轴丢弃、spAutoFit 缺失、图案 8 种）。
3. **范围**：`pptxPresetShapes.ts`、`pptxSlideRenderer.tsx`、`pptxChartRenderer.tsx`、`pptxEngineBridge.ts`、`pptxP0.test.ts`（断言并入既有 it）、治理两件。
4. **禁止**：`src-tauri/*`、`Sheet*`、`scripts/test_governance.test.mjs`。
5. **验收**：`npx tsc --noEmit` 0；`npx vitest run src/components/prv/pptxP0.test.ts` 通过；`npm run test:governance` 30/30。
