---
文档编号：ED-PPTX-BATCH3-01
文档状态：A
负责模块：ED / DOC / PRV / AG
文档职责：PPTX AI 创作闭环（⌘K 内联改写、AI/Markdown 大纲、Ribbon 样式回显收口）的溯源与 Scope Lock 依据
上游约束：ADU.md §6、ADP.md §3.1/§5
直接承接：PptxEditor / PptxRibbon / OutlinePanel / SlideCanvasStage / agService / tool_registry / bdocx_capabilities
使用边界：仅约束 Batch 3；不修复历史测试债，不触碰并行 WEB/site 工作包
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — ED-PPTX-BATCH3-01

## 1. 用户可见症状

1. PPTX 编辑器没有 ⌘K 内联改写入口，也没有 AI/Markdown 大纲生成入口；用户只能手写每条 op。
2. Batch 2 新增的 slide_ops 能力在 AG Schema 中不可见、缺参数说明，模型难以可靠产出。
3. 加粗/斜体/下划线/对齐按钮不回显当前对象状态，且加粗等只能置真无法取消。
4. 图片上传不接受 svg/emf/wmf；能力清单仍写 png/jpg/webp/gif。

## 2. 入口点

- `PptxEditor` 的 ⌘K 键盘监听、浮动工具栏与 AI 大纲弹窗。
- `agService.startTurn` → `propose_edit(operation="slide_ops")` → `pptx_agent.rs` PendingDiff。
- `PptxRibbon` 文本样式按钮、图片 `<input accept>`。
- `OutlinePanel` 侧栏入口。
- `tool_registry.rs` 的 `propose_edit` 校验与 `bdocx_capabilities.rs` 的 JSON Schema。

## 3. 相关规则

- `BR-DE-DATA-001`（DE-DIFF，registered）：op 批次原子性与目标定位。
- `BR-DOC-DATA-002`、`BR-ED-DATA-003`（ED-EDIT，registered）：编辑会话保存与状态一致。
- `BR-AG-STATE-002/003`（AG，registered）：回合与内联辅助状态。
- 不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

`AG-TOOL`（propose_edit/slide_ops）→ `DE-DIFF`（PendingDiff）→ `ED-EDIT`（审阅卡裁决/画布）
以及 `ED-EDIT`（Markdown 直出 → generate_outline_slides）。

## 5. 生产者块

- `[BR-AG-STATE-002-*]` 位于 `src/components/ed/PptxEditor.tsx`（回合与编辑状态）。
- `[BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031]` 位于 `src-tauri/src/doc/pptx_session.rs`。
- `[BR-AG-TOOL / BR-SYS-STATE-008]` 位于 `src-tauri/src/ag/tool_registry.rs`。

## 6. 消费者块

- `PptxRibbon`、`SlideCanvasStage`、`OutlinePanel`（无独立 @GOV）。
- AG 模型消费：`propose_edit` Schema 与工具描述。
- 审阅卡消费：`pptx-review-updated` → `refreshReviewCards`。

## 7. 路径上的空规则块

新增 `PptxInlineAiPopover`、`PptxAiOutlineDialog`、`outlineMarkdown`、`aiPrompts` 均无 @GOV；
不新增/删除任何既有 @GOV 块。

## 8. boundary 假设

路径上未声明 `lifecycle_assumption=` / `document_snapshot=`；本次不改变既有 @GOV boundary 语义。

## 9. 运行时假设

- AG 回合必须已配置模型与权限；提交失败要如实回显错误，不本地伪造提案。
- ⌘K 仅在非输入焦点、非放映态触发。
- Markdown 直出只提交 `generate_outline_slides`，仍走 `apply_ops` 原子批次（可撤销）。
- 大纲弹窗的 AI 模式不直接写盘，只产生 PendingDiff。

## 10. 疑似不变量破坏

- 不新增旁路写盘通道：AI 路径只调用 `startTurn`，结果仍由 `pptx_agent.rs` 生成 PendingDiff。
- 文本样式 toggle 以投影值为基准，保持 `set_text_style` 只传被切换字段。
- Markdown 解析为纯函数，不触碰 Session。
- 未发现其他不变量破坏风险。

## 11. 验证计划

- Rust：`cargo test --manifest-path src-tauri/Cargo.toml doc::pptx`；新增 `tool_registry` 的 slide_ops 载荷与 Schema 可见性单测。
- 前端：`npx tsc --noEmit`；指定 vitest 过滤；新增 Ribbon 样式回显/toggle、⌘K 浮窗作用域/Esc/预设、Markdown 大纲解析单测。
- 治理：`test:plan` / `test:related` / `governance:audit`。

## 文件范围结论

允许修改：

- `src-tauri/resources/bpptx-agent-capabilities.json`
- `src-tauri/src/ag/tool_registry.rs`
- `src-tauri/src/ag/bdocx_capabilities.rs`
- `src/components/ed/pptx/PptxRibbon.tsx`
- `src/components/ed/pptx/PptxInlineAiPopover.tsx`（新增）
- `src/components/ed/pptx/PptxAiOutlineDialog.tsx`（新增）
- `src/components/ed/pptx/outlineMarkdown.ts`（新增）
- `src/components/ed/pptx/aiPrompts.ts`（新增）
- `src/components/ed/pptx/SlideCanvasStage.tsx`
- `src/components/ed/OutlinePanel.tsx`
- `src/components/ed/PptxEditor.tsx`
- `src/components/ed/EditorControls.test.tsx`
- `.governance/issues/ED-PPTX-BATCH3-01.md`、`.governance/active_scope.json`

禁止修改：

- `ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / APC / ADUS / `governance.config.json`
- `pptx-preview-samples/**`、`site/**`、`cloud/**`、`src/components/ed/SheetEditor.tsx`
- 既有历史测试债文件

## 变更记录

| 日期 | 版本 | 变更内容 |
|-----|------|---------|
| 2026-12-05 | v1.0 | 初始 Issue Trace，Batch 3 范围锁定 |
