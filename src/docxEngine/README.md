# `src/docxEngine/` — Binder DOCX 2.0 统一 OOXML 文档引擎

本目录是 Binder DOCX 2.0（路线 B）的公共 OOXML 解析与文档模型内核，同时服务于：
- **PRV 只读预览**（`src/components/prv/DocxPreview.tsx`、`docxEngineBridge.ts`、`docxParseWorker.ts`）
- **ED 分页排版与 OOXML-Native 编辑态**（`src/documentLayout/` 与后续 Phase 2/3 `BDocx v2` 装载/写回链路）

## 架构边界
- 纯数据、无 UI 依赖：不得依赖 React 或 Tauri IPC；可在浏览器主线程与 ES Web Worker 中无缝执行。
- 磁盘落盘、路径安全、媒体校验、`WS_SAVE_CONFLICT` 与 `ooxml_validator` 硬门禁仍统一归属 Rust 后端（`src-tauri/src/doc/`）。
- 来源归属与 Apache-2.0 声明见 `src/components/prv/GENOFFICE-NOTICE`。
