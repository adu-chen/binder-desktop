# Issue Trace — ED-PPTX-PPT3-1-PROBE-OUTLINE-PCG-01（DOM 探针 + 大纲收编 + PCG）

1. **任务**：每页/每对象稳定输出 data-slide-index / data-slide-part / data-pptx-object / data-pptx-kind 与容器 data-pptx-stage；PptxAiOutlineDialog 收编进 DE 审阅流；PPTX 能力登记 PCG 并过 product:audit。
2. **依据**：审计 P1-5「ui_audit_layout 的 PPTX 属性生产端缺失」；AI 大纲 Markdown 直出旁路 DE。
3. **范围**：`PptxEditor.tsx`、`src/components/ed/pptx/*`、`prv/pptxSlideRenderer.tsx`、`prv/PptxPreview.tsx`、`src-tauri/resources/prompts/format/pptx.md`、PCG 注册表（仅 PPTX 条目）。
4. **禁止**：layoutAuditProbe/visualCapture、ag/*、ADUS、scripts、任何 xlsx/html 文件。
5. **验收**：tsc 0；Vitest 通过；`npm run product:audit` passed（0 finding/warning）；报告列出选择器契约。
