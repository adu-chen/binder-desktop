---
文档编号：ED-PPTX-BATCH4-01
文档状态：A
负责模块：ED / DOC / PRV / AG
文档职责：PPTX 工具栏投影全量回显与图表/编组/表格高级 UI 入口补齐的溯源与 Scope Lock 依据
上游约束：ADU.md §6、ADP.md §3.1/§5
直接承接：pptx_session / pptx_routes / pptx_agent / docServicePptx / PptxRibbon / SlideCanvasStage / SlideInspectorDrawer / PptxEditor
使用边界：仅约束 Batch 4；复用 Batch 2 原语，不新增平行后端 op
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — ED-PPTX-BATCH4-01

## 1. 用户可见症状

1. 删除线、页面背景色、描边宽度、切换速度在 Ribbon 仍显示固定默认值，不随文档回显。
2. 插入图表、组合/取消组合、表格合并/拆分/单元格底纹与边框只有后端 op，没有手工入口。

## 2. 入口点

- `PptxRibbon` 文本样式/背景/描边/切换按钮、表格上下文 Tab、插入 Tab。
- `SlideCanvasStage` 浮动工具栏与多选状态。
- `SlideInspectorDrawer` 的 `TableCellQuickEditor`。
- `PptxEditor` 的投影与 commitOps。
- 后端 `Session::project()` 与 `pptx_agent` 投影 JSON。

## 3. 相关规则

- `BR-DE-DATA-001`（DE-DIFF，registered）：op 批次原子性与定位。
- `BR-DOC-DATA-002`、`BR-ED-DATA-003`（ED-EDIT，registered）：编辑会话保存与状态一致。
- `BR-PRV-DATA-001/002`（PRV-VIEW）：只读投影与预览一致。
- 不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

`ED-EDIT`（投影回显 + op 提交）→ `DE-DIFF`（apply_ops 原子批次）→ `PRV-VIEW`（预览）。

## 5. 生产者块

- `[BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031]` 位于 `src-tauri/src/doc/pptx_session.rs`。
- `[BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122]` 位于 `src/components/ed/PptxEditor.tsx`。

## 6. 消费者块

- `PptxRibbon`、`SlideCanvasStage`、`SlideInspectorDrawer`（无独立 @GOV）。
- Agent 消费：`projection_object_json` / `projection_slide_json`。

## 7. 路径上的空规则块

本次不给新 UI 组件新增 @GOV；不删除既有 @GOV。

## 8. boundary 假设

未声明 `lifecycle_assumption=` / `document_snapshot=`；不改变既有 @GOV boundary。

## 9. 运行时假设

- 新增投影字段全部 `Option`，旧客户端忽略后行为不变。
- 多选状态由画布同步给编辑器，组合仅接受同页顶层、未旋转、非组内对象。
- 表格单元格操作坐标来自 Ribbon/Inspector 的输入，不新增单元格选择模型。

## 10. 疑似不变量破坏

- 不新增后端 op：图表/编组/表格全部复用 Batch 2 原语。
- `SlideObjectRef` 身份不变；新字段不参与 identity。
- apply_ops 原子性、revision 单调、undo/redo 对称不变。

## 11. 验证计划

- Rust：`cargo test doc::pptx`，新增 4 字段提取与 agent JSON 对齐单测。
- 前端：`tsc`、指定 vitest；新增删除线/背景/描边/速度回显、图表插入、组合/解组、表格合并/拆分/底纹/边框单测。
- 治理：`test:plan` / `test:related` / `governance:audit`。

## 文件范围结论

允许修改：
- `src-tauri/src/doc/pptx_session.rs`
- `src-tauri/src/doc/pptx_routes.rs`
- `src-tauri/src/doc/pptx_agent.rs`
- `src/services/docServicePptx.ts`
- `src/components/ed/pptx/PptxRibbon.tsx`
- `src/components/ed/pptx/SlideCanvasStage.tsx`
- `src/components/ed/pptx/SlideInspectorDrawer.tsx`
- `src/components/ed/PptxEditor.tsx`
- `src/components/ed/EditorControls.test.tsx`
- `.governance/issues/ED-PPTX-BATCH4-01.md`、`.governance/active_scope.json`

禁止修改：
- `ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / APC / ADUS / `governance.config.json`
- `pptx-preview-samples/**`、`site/**`、`cloud/**`、`src/components/ed/SheetEditor.tsx`
- 既有历史测试债文件

## 变更记录

| 日期 | 版本 | 变更内容 |
|-----|------|---------|
| 2026-12-05 | v1.0 | 初始 Issue Trace，Batch 4 范围锁定 |
