# Issue Trace — ED-PPTX-PPT2-4-EXPORT-SLIDESHOW-01（真导出与放映动效）

1. **任务**：以既有单页渲染出口实现当前页/全部页 PNG 与多页 PDF 导出（零 window.print/prompt/alert）；放映器消费对象入场动画与切页过渡、受控全屏回退、激光笔/画笔批注层。
2. **依据**：审计 P1「输出 PDF = window.print()」「切换/动画只落盘不播放」「无全屏 API」。
3. **范围**：`PptxEditor.tsx`、`src/components/ed/pptx/*`（含新增导出管线）、`prv/pptxSlideRenderer.tsx`、`prv/PptxPreview.tsx`、`docServicePptx.ts`、`pptxP0.test.ts` / `EditorControls.test.tsx`。
4. **禁止**：Workbench、edService/deService/prvService/layoutAuditProbe/visualCapture、scripts/test_governance.test.mjs、ADUS、active_scope.json 提交、任何 xlsx/sheet/html/ag 文件。
5. **验收**：tsc 0；相关 Vitest 通过；覆盖导出纯函数、隐藏页过滤、动画步进、画笔清除；全流程无 window.print/alert/prompt。
