---
文档编号：ED-PPTX-BATCH2-01
文档状态：A
负责模块：ED / DOC / PRV
文档职责：PPTX 高频能力补齐（投影回显、Agent 协议对齐、备注创建、媒体格式、图表/表格/编组、剪贴板）的溯源与 Scope Lock 依据
上游约束：ADU.md §6、ADP.md §3.1/§5
直接承接：pptx_session / pptx_routes / pptx_agent / bpptx-agent-capabilities / PptxRibbon / PptxEditor / docServicePptx
使用边界：仅约束 Batch 2；不覆盖并行 WEB/site 工作包与既有历史测试债
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — ED-PPTX-BATCH2-01

## 1. 用户可见症状

1. 选中对象后 Ribbon 字号/字族/颜色/填充/表格标志/隐藏页显示的是“上一次点击值”，切换对象不回显文档真实状态。
2. Agent 两条读接口各自少传 `textDirection` 与样式回显字段，能力清单与实现漂移（`animation_edit` 标为不可用但已实现）。
3. 无备注页的幻灯片无法添加备注；图片只能插 png/jpg/webp/gif；表格不能合并单元格/改底纹；无法编组/解组；无内联图表插入。
4. 对象复制粘贴仅限文本；属性检查器每次 revision 增长都会清空正在输入的文本。

## 2. 入口点

- `Session::apply_ops`（`src-tauri/src/doc/pptx_session.rs`）与 `project()`。
- `route_pptx_agent_read` / `read_pptx_for_ag`（`src-tauri/src/doc/pptx_agent.rs`）。
- `PptxOpDto` 转换（`src-tauri/src/doc/pptx_routes.rs`）。
- `PptxRibbon` 控件、`PptxEditor` 的 commitOps / 剪贴板 / 选中收敛、`SlideInspectorDrawer` 输入框。

## 3. 相关规则

- `BR-DE-DATA-001`（DE-DIFF，registered）：op 批次原子性与目标定位。
- `BR-DOC-DATA-002`、`BR-ED-DATA-003`（ED-EDIT，registered）：编辑会话保存与状态一致。
- `BR-PRV-DATA-001`、`BR-PRV-DATA-002`（PRV-VIEW，registered）：只读预览与字节锚点。
- 不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

`DE-DIFF`（apply_ops）→ `ED-EDIT`（投影/会话/保存/剪贴板）→ `PRV-VIEW`（预览解析与增量）。

## 5. 生产者块

- `[BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031]` 位于 `src-tauri/src/doc/pptx_session.rs`。
- `[BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122]` 位于 `src/components/ed/PptxEditor.tsx`。
- `[BR-PRV-DATA-001-RB-PRV-PRV-VIEW-043, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-043]` 位于 `src/components/prv/pptx-parser/parse.ts`。

## 6. 消费者块

- `PptxRibbon` / `SlideInspectorDrawer` / `SlideCanvasStage`（无独立 @GOV）。
- Agent 消费：能力清单（`bpptx-agent-capabilities.json`）与两条读接口。
- 预览消费：`pptxEngineBridge` / `PptxPreview`。

## 7. 路径上的空规则块

`pptx_routes.rs`、`pptx_agent.rs`、`pptxEngineBridge.ts`、`syncGuards.ts` 无 @GOV 标注块；本次不新增、不删除 @GOV。

## 8. boundary 假设

路径上 @GOV 块未声明 `lifecycle_assumption=` / `document_snapshot=`；本次不改变任何 @GOV 块 boundary 语义。

## 9. 运行时假设

- `apply_ops` 仍要求 `expected == revision` 且失败整批回滚。
- 新投影字段全部为 `Option`，旧客户端忽略后行为不变。
- 编组仅接受同页顶层、未旋转对象；解组拒绝旋转组与缩放组内的嵌套组。
- 内联图表（numLit/strLit）不生成内嵌 workbook，`set_chart_point` 只改缓存。

## 10. 疑似不变量破坏

- `SlideObjectRef` 身份（slidePart/shapeId/groupPath/kind）生成规则不变；新增字段不参与 identity。
- 包内关系闭环与 `[Content_Types].xml` 覆盖：新增媒体格式/备注/图表均补注册。
- 修订号单调、批次原子、undo/redo 快照对称不变。
- 未发现其他不变量破坏风险。

## 11. 验证计划

- Rust：`cargo test --manifest-path src-tauri/Cargo.toml doc::pptx`（覆盖备注新建、图表插入与 numLit、表格合并/拆分/底纹、编组/解组、svg/emf/wmf、Agent 投影对齐）。
- 前端：`npx tsc --noEmit`；指定 vitest 过滤命令；新增三条回归（增量快路径连续命中、同步栅栏、Ribbon 回显）。
- 治理：`test:plan` / `test:related` / `governance:audit`。

## 文件范围结论

允许修改：

- `src-tauri/src/doc/pptx_session.rs`
- `src-tauri/src/doc/pptx_routes.rs`
- `src-tauri/src/doc/pptx_agent.rs`
- `src-tauri/resources/bpptx-agent-capabilities.json`
- `src/services/docServicePptx.ts`
- `src/components/ed/pptx/PptxRibbon.tsx`
- `src/components/ed/pptx/SlideInspectorDrawer.tsx`
- `src/components/ed/pptx/syncGuards.ts`（新增，纯函数栅栏）
- `src/components/ed/PptxEditor.tsx`
- `src/components/ed/EditorControls.test.tsx`
- `src/components/prv/pptxP0.test.ts`
- `.governance/issues/ED-PPTX-BATCH2-01.md`、`.governance/active_scope.json`

禁止修改：

- `ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / APC / ADUS / `governance.config.json`
- `pptx-preview-samples/**`（保持删除态，夹具自包含）
- `site/**`、`cloud/**`、`src/components/ed/SheetEditor.tsx`（并行工作包）
- 既有历史测试债文件

## 变更记录

| 日期 | 版本 | 变更内容 |
|-----|------|---------|
| 2026-12-05 | v1.0 | 初始 Issue Trace，Batch 2 范围锁定 |
