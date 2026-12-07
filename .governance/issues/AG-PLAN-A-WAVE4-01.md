---
文档编号：AG-PLAN-A-WAVE4-01
文档状态：A
负责模块：AG
文档职责：方案 A + Wave 4 收口派单（AG 侧）：createEmpty:true 五后缀白名单放开、operations[0].initialContent 自动提升、DOCX 建档与计划收口 Prompt/SOP 更新、空建 .docx 恢复后直调 docx_edit 就绪闭环 Issue Trace
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-AG-M-T-01_代理技术设计.md、A-AG-I-P-01_代理接口协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-PLAN-A-WAVE4-01.json 与 AG 前后端源码、提示词与单测
使用边界：严格限定于 AG 管辖文件，与 WS 侧方案 A 协同，严禁触碰 SYS / ED / DE / WS / DOC / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-PLAN-A-WAVE4-01

## 1. 用户可见症状
1. **[方案 A]** `plan_workspace_operation(createEmpty: true)` 在 AG 侧仍仅放行 `.txt`，导致新建空白 `.md/.html/.htm/.docx` 或复杂排版 `.docx` 报告被迫先编造临时 HTML 骨架再删除。
2. **[P1 / A1]** 模型调用单 `create_document` 时偶发将非空 `initialContent` 写在 `operations[0].initialContent` 而非顶层，被硬拒 `AG_TOOL_ARG` 白耗一整轮（~30s）。
3. **[P2 / A3]** DOCX 提示词与 SOP 缺少方案 A 空建直排规范及末步“版式体检与交付”收口置 `done` 指引，导致进度停在 `3/4`。
4. **[方案 A 联调闭环]** `createEmpty: true` 建档确认后无 `CreateDocumentBundle`：后端 `task_runtime.rs` 未将该路径写入 `TaskRun` 的 `ExplicitEditTargetSet`，且前端 `agService.ts` 仅在 `createDocumentDiffId` 存在时刷新 `decisionTurn.activeTarget`，导致恢复回合未自动瞄准新建 `.docx`。

## 2. 入口点
- `src-tauri/src/ag/tool_registry.rs`（`createEmpty` 五后缀白名单、Schema 描述、`normalize_tool_call_params`）
- `src-tauri/src/ag/turn_tool_loop.rs` / `turn_tool_dispatch.rs`（参数预处理归一化入口）
- `src-tauri/src/ag/task_runtime.rs` / `turn_loop_batch.rs`（空建 `.docx` 确认/自主执行后写入 `ExplicitEditTargetSet`）
- `src-tauri/src/ag/prompts.rs`、`src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`
- `src/services/agService.ts`（`resolveDecision` / `resolveDecisionAndContinue` 刷新 `decisionTurn.activeTarget`）

## 3. 相关规则
- `BR-AG-STATE-002`、`BR-SYS-STATE-007`、`BR-SYS-STATE-008`、`BR-AG-DATA-003`、`BR-AG-DATA-018`
- 跨模块契约：`A-SYS-I-P-08` C0 / C1 / C3 / C4

## 4. 相关链路
`AG-TURN` → `AG-TOOL` / `WS-OPERATION`

## 5. 生产者块
- `src-tauri/src/ag/tool_registry.rs`、`turn_tool_loop.rs`、`turn_tool_dispatch.rs`、`task_runtime.rs`、`turn_loop_batch.rs`

## 6. 消费者块
- `src/services/agService.ts`、`src-tauri/src/ag/prompts.rs`、`src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`

## 7. 路径上的空规则块
- 新增私有/crate 级辅助函数 `is_supported_empty_doc_path` 与 `normalize_tool_call_params` 归既有 `BR-AG-STATE-002` / `BR-SYS-STATE-007` `@GOV` 覆盖，不引入未分类 `rules: []` 块。

## 8. boundary 假设
- `createEmpty: true` 白名单（`.txt` / `.md` / `.html` / `.htm` / `.docx`，大小写不敏感）与 WS 侧 `is_supported_empty_doc_path` 100% 同源；二进制 `.xlsx`/`.pptx`/`.pdf` 仍严格拒绝。
- `operations[0].initialContent` 仅在顶层未传 `initialContent`、未传 `createEmpty`、单一 `create_document` 且嵌套值为非空字符串时自动提升并删除嵌套键；空白值、多 `create_document` 或与 `createEmpty: true` 冲突仍按原规则严格拒绝。
- `createEmpty: true` 建档确认成功后将真实落盘文件经 `normalize_existing_target` 追加至 `TaskRun` 的 `ExplicitEditTargetSet`（复用 `SOURCE_CREATE_DOCUMENT_BUNDLE`），保持单调授权与工作区边界守卫不变。

## 9. 运行时假设
- WS 侧方案 A 已同步支持 `.txt/.md/.html/.htm/.docx` 的 `createEmpty: true` 创建（本单已只读核实 `src-tauri/src/workspace/routes.rs:1943`）。
- 前端 `reconcileWorkspaceOperationTabs` 在 `!hasCreateBundle` 时打开新建文档并经 `openDocument` 建立 `LogicalState` 会话；刷新 `decisionTurn.activeTarget` 后，自动续跑即携带新文档 `OpenDocSnapshot`。

## 10. 疑似不变量破坏
- 无破坏；保留所有确认前不写盘、单建校验、禁止与 `initialContent` 混用、及非白名单格式拒绝守卫。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag:: -- --test-threads=1`、`cargo check --manifest-path src-tauri/Cargo.toml`
- 前端：`npx vitest run src/services/agRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run test:plan -- --files ...`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-PLAN-A-WAVE4-01.json` 中 `allowed_files`。
- 禁止修改的文件：所有 SYS / ED / DE / WS / DOC / CORE 管辖文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 初版（方案 A + Wave 4 AG 侧收口派单 Issue Trace） |
