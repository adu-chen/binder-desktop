---
文档编号：ED-PPTX-BATCH1-01
文档状态：A
负责模块：ED / DOC / PRV
文档职责：PPTX 全链路审计（Batch 1）修复的修改前溯源记录与 Scope Lock 依据
上游约束：ADU.md §6、ADP.md §3.1/§5
直接承接：pptx_session.rs / pptx_validator.rs / pptx-parser / PptxEditor / SlideCanvasStage 修复
使用边界：仅约束本次 Batch 1 施工范围，不替代技术设计文档
变更要求：任务完成后作为执行记录保留，状态不得改为 R/X
---

# Issue Trace — ED-PPTX-BATCH1-01（PPTX Batch 1：修绿 + 阻断级 Bug + 缓存/同步）

## 1. 用户可见症状

1. 隐藏幻灯片（`SetSlideHidden`）后同一会话内投影失败、保存文件被 PowerPoint 判定损坏；删除幻灯片后包内遗留悬空 presentation 关系与孤儿 notesSlide。
2. 复制幻灯片后修改副本备注/图表会污染原页；重复插入或替换图片导致包体持续膨胀。
3. 组合图（bar+line）数据点编辑可能改错系列；给单个对象设置动画会清空同页其他对象动画。
4. 编辑器 Ribbon 默认折叠导致 3 条 PPTX 基线用例红灯；画布空白区框选无反应；单页畸形 XML 会让整份文稿预览白屏。

## 2. 入口点

- 后端：`Session::apply_ops`（`src-tauri/src/doc/pptx_session.rs`）← `route_pptx_apply_ops` / `route_pptx_agent_submit_batch`（`pptx_routes.rs` / `pptx_agent.rs`）。
- 前端编辑链：`PptxEditor.commitOps` → `applyPptxOps` → `syncRustRenderToV2Store` → `pptxEngineBridge` 增量刷新。
- 前端预览链：`openPptxForPreview` → `parseSlide`（`src/components/prv/pptx-parser/parse.ts`）。
- 交互入口：`SlideCanvasStage` 的 `onMouseDown`（框选/拖拽/缩放）。

## 3. 相关规则

- `BR-DE-DATA-001`（DE-DIFF，registered）— Diff/Op 数据的原子性与定位约束。
- `BR-DOC-DATA-002`、`BR-ED-DATA-003`（ED-EDIT，registered）— PPTX 编辑会话的保存与状态一致性。
- `BR-PRV-DATA-001`、`BR-PRV-DATA-002`（PRV-VIEW，registered）— 预览解析只读、字节锚点保留。
- 无新增规则需求：本次均为既有规则覆盖范围内的缺陷修复，不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

`DE-DIFF`（apply_ops 原子批次）→ `ED-EDIT`（会话/投影/保存）→ `PRV-VIEW`（预览解析与增量刷新）。

## 5. 生产者块

- `[BR-DE-DATA-001-GUARD-DOC-DE-DIFF-031]` 位于 `src-tauri/src/doc/pptx_session.rs`（`Session::apply`）。
- `[BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122]` 位于 `src/components/ed/PptxEditor.tsx`。
- `[BR-PRV-DATA-001-RB-PRV-PRV-VIEW-043, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-043]` 位于 `src/components/prv/pptx-parser/parse.ts`（`parseSlide`）。

## 6. 消费者块

- 前端预览消费：`PptxPreview.tsx` / `pptxSlideRenderer.tsx`（无 @GOV，读取 `parseSlide` 输出）。
- 编辑消费：`PptxEditor.tsx` 内的 `commitOps` / `syncRustRenderToV2Store`（@GOV 见第 5 项）。
- Agent 消费：`pptx_agent.rs` 的 `route_pptx_agent_read` / `read_pptx_for_ag`（无独立 @GOV，链路归 DE-DIFF）。

## 7. 路径上的空规则块

未发现 `rules: []` 块位于本次修改路径上；`pptx_routes.rs`、`pptx_agent.rs`、`pptxEngineBridge.ts` 无 @GOV 标注块，按既有状态维持，不新增、不删除。

## 8. boundary 假设

路径上各 @GOV 块未声明 `lifecycle_assumption=` / `document_snapshot=`。
本次修改不改变任何 @GOV 块的 `boundary`（in/out/effect/does_not）语义，仅修正实现缺陷。

## 9. 运行时假设

路径上未声明 `caller_context=` / `runtime_guard=`。
本次修改新增的运行时前提：
- `apply_ops` 仍要求 `expected == revision`，批次失败仍整体回滚（保持不变）。
- 新增的媒体哈希去重只读扫描 `ppt/media/*`，不改变部件命名单调性保证。
- 新增的 `presentation.xml.rels` 悬空校验只在 `validate_pptx_bytes` 内附加，不改变既有错误码语义。

## 10. 疑似不变量破坏

- 修订号单调递增（undo/redo 亦递增）：保持不变。
- 批次原子性：保持不变。
- 包内关系闭环 + `[Content_Types].xml` 覆盖：本次**加强**（删除/复制/替换图片路径）。
- `SlideObjectRef` 身份稳定（slidePart/shapeId/groupPath/kind）：不得因本次修复改变投影 refId 生成规则。风险点：`op_duplicate_slide` 改为深拷贝后新页 shapeId 与原页相同（PPTX 允许跨页同 id），不改变 refId 语义。
- 未发现其他不变量破坏风险。

## 11. 验证计划

- Rust：新增/更新 `doc::pptx_session` 单测（B1/B2/B3/B5/B6 + `DeleteObject`/`SetChartPoint`/`DeleteSlide`/`SetSlideNotes` 零覆盖补齐）；`pptx_validator` 新增悬空 presentation 关系用例；命令 `cargo test --manifest-path src-tauri/Cargo.toml doc::pptx`。
- 前端：`src/components/prv/pptxP0.test.ts` 自包含 fixture；`EditorControls.test.tsx` 两条用例补展开动作；`npx tsc --noEmit`；指定 vitest 过滤命令。
- 链路验证：`commitOps → affectedSlideParts → pptx_get_slide_parts → patch/刷新` 顺序正确、`reorder_slides` 不再走顺序无关快路径。
- 治理：`npm run test:plan -- --files ...` / `npm run test:related -- --files ...` / `npm run governance:audit` 结果写入 Runtime Report。

## 文件范围结论

允许修改：

- `src-tauri/src/doc/pptx_session.rs`（B1–B6、B9 与单测）
- `src-tauri/src/doc/pptx_validator.rs`（B2 悬空关系校验）
- `src/components/prv/pptx-parser/parse.ts`（B7 逐对象容错）
- `src/components/prv/pptxEngineBridge.ts`（S1 缓存字段透传）
- `src/components/prv/pptxP0.test.ts`（F1 自包含 fixture）
- `src/components/ed/PptxEditor.tsx`（S3/S4/S5/S6）
- `src/components/ed/EditorControls.test.tsx`（F2/F3 展开动作）
- `src/components/ed/SlideNotesDrawer.tsx`（S7 重置边界）
- `src/components/ed/pptx/SlideshowOverlay.tsx`（S6 独立放映页码）
- `src/components/ed/pptx/SlideCanvasStage.tsx`（B8 框选）
- `src/components/ed/EditorControls.test.tsx` 内新增框选用例（最终未新增独立测试文件，避免 ED 测试文件预算债务）
- `.governance/issues/ED-PPTX-BATCH1-01.md`、`.governance/active_scope.json`（治理留痕）

禁止修改：

- `ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / APC / ADUS / `governance.config.json`
- `pptx-preview-samples/**`（人类明确要求不得擅自还原）
- `docs/research/**`
- Batch 2 范围的投影协议新增字段、新原语、`bpptx-agent-capabilities.json`

## 变更记录

| 日期 | 版本 | 变更内容 |
|-----|------|---------|
| 2026-12-05 | v1.0 | 初始 Issue Trace，Batch 1 范围锁定 |
| 2026-12-05 | v1.1 | 框选测试并入既有 EditorControls.test.tsx；allowed_files 移除独立测试文件 |
