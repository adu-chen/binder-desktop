# Issue Trace — ED-PPTX-PPT2-3-CANVAS-RICHTEXT-01（PPT-2.3 画布富文本与多对象编辑）

1. **任务**：多选对齐/等距分布；Run 级富文本；画布表格单元格直编；多对象剪贴板与格式刷；版式切换 UI；8 场景前端回归。
2. **后端最小契约**：`SetRunTextStyle` 算子（段落/run 级样式）、投影补 `tableCells`（单元格矩形与合并跨度）、session payload 补 `layouts`（母版版式清单）。
3. **范围**：ED 工作台（PptxEditor/SlideCanvasStage/PptxRibbon/SlideInspectorDrawer/textEditMath/canvasMath）、docServicePptx、EditorControls.test.tsx；后端仅 pptx_session/*、pptx_routes.rs、pptx_agent.rs(op_catalog)。
4. **禁止**：lib.rs、ag/*、de/*、workspace/*、Workbench、edService/deService、XLSX/Sheet、核心治理文件。
5. **验收**：`cargo test --lib -- doc::pptx_` 全绿；`npx tsc --noEmit` 0；`npx vitest run src/components/ed/EditorControls.test.tsx -t "ED-BPPTX"` 通过；`npm run test:governance` 通过（仅允许按实际新增用例更新测试基线，不得弱化检查）。
