---
文档编号：AG-WAVE2-FIX-01
文档状态：A
负责模块：AG
文档职责：Wave 2 AG 模块修复与治理对齐 Issue Trace
上游约束：A-AG-M-T-01_代理技术设计.md、A-AG-M-S-01_代理状态机设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-WAVE2-FIX-01.json 与 AG 模块源码/测试治理对齐
使用边界：仅覆盖 AG 模块（含 SM-AG-05 设计升格、vision_tools 去硬编码、F4/F5/F6 AG 侧修复与 @GOV 对齐），不修改 DE/ED/SYS/AST/ENT/GW/CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-WAVE2-FIX-01

## 1. 用户可见症状
1. `ui_capture_visual` 绕过 `SM-AG-05` 状态机，且 `deepseek-flash`/`deepseek-v4-pro` 视觉能力标定与实测不一致。
2. 多段决策恢复后助手消息耗时冻结在首段挂起时刻，`TaskRunDock` 混算工具调用数与 `update_plan` 计划步骤，回合终态偶发残留 `pendingDecisions` 锁死 `Composer`。
3. BDocx `[RUNTIME CONTEXT UPDATE]` 仍读取旧 `edStore` hash，未统一到 `DocxUde` 单一真值 `docRevision` + `doc-v1-*`。
4. 预执行工具 `tool.lifecycle start` 晚于桥接事件、`auth.target_set_mutated` 缺失 `traceId`。

## 2. 入口点
- `src-tauri/src/ag/turn_loop_batch.rs::TurnToolLoopRunner`（工具预执行与 `ui_capture_visual` 调度）
- `src-tauri/src/ag/visual_self_check.rs::transition`（`SM-AG-05` 转移入口）
- `src-tauri/src/ag/vision_tools.rs::resolve_vision_support`（四层模型视觉能力解析）
- `src-tauri/src/ag/target_set.rs::append_task_run_targets_with_trace` / `ensure_authorized_with_trace`
- `src/services/agService.ts::resolveDecisionAndContinue` / `startTurnWithOptions`
- `src/services/agContextCollector.ts::applyDocxUdeVersionTruth`
- `src/store/agStore.ts`、`src/store/modelStore.ts`、`src/components/ag/{Composer,MessageList,TaskRunDock}.tsx`

## 3. 相关规则
- `BR-AG-STATE-001`、`BR-AG-STATE-002`、`BR-AG-STATE-006`
- `BR-AG-DATA-002`、`BR-AG-DATA-003`、`BR-AG-DATA-008`、`BR-AG-DATA-018`、`BR-AG-DATA-019`、`BR-AG-DATA-020`
- `BR-AG-PERSIST-001`、`BR-AG-OBS-001`、`BR-AG-UI-001`
- `BR-SYS-STATE-007`、`BR-SYS-STATE-008`

## 4. 相关链路
`AG-TURN` → `AG-TOOL` → `AG-VISUAL-WORKBENCH` / `AG-MODEL-CATALOG`

## 5. 生产者块
- `BR-AG-STATE-006-RB-AG-AG-VISUAL-WORKBENCH-004` 位于 `src-tauri/src/ag/visual_self_check.rs`
- `BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-003` 位于 `src-tauri/src/ag/vision_tools.rs`
- `BR-AG-STATE-002-RB-AG-AG-TOOL-078` 位于 `src-tauri/src/ag/turn_loop_batch.rs`
- `BR-AG-STATE-002-RB-AG-AG-TOOL-068` 位于 `src-tauri/src/ag/turn_tool_dispatch.rs`
- `BR-AG-DATA-003-GUARD-AG-AG-TARGETSET-003` 位于 `src-tauri/src/ag/target_set.rs`
- `BR-AG-DATA-018-QUERY-AG-AG-TOOL-320` 位于 `src-tauri/src/ag/skill_registry.rs`

## 6. 消费者块
- `BR-AG-STATE-001-API-AG-AG-TURN-070` 位于 `src-tauri/src/ag/task_runtime.rs`
- `BR-AG-DATA-008` / `BR-SYS-STATE-007` / `BR-SYS-STATE-008` 前端投影块位于 `src/services/agContextCollector.ts`、`src/services/agService.ts`、`src/store/agStore.ts`、`src/components/ag/{Composer,MessageList,TaskRunDock}.tsx`

## 7. 路径上的空规则块
- `src-tauri/src/ag/turn_tool_dispatch.rs::emit_tool_lifecycle_start`（纯观测日志发射函数，按 ADU §5.5 豁免 `@GOV`）
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `vision_tools.rs::resolve_vision_support` 声明 `out=ModalitySupportState(fourLayerResolutionNoHardcodedDisable)`：按人类裁决，**严禁按 provider 名称硬编码禁用**，移除 `if p == "deepseek"` 硬编码分支，由 L3 目录（`model_catalog.mjs` / `modelStore.ts`）与 L2/L4 解析决定能力真值。
- `visual_self_check.rs::transition` 声明 `does_not=bypass_diff_edit_or_mutate_disk_state`：在 `A-AG-M-S-01` 同步升格 `SM-AG-05` 为 `active` 并登记直入/连续 `CapturingVisual` 转移后，假设成立。

## 9. 运行时假设
- `SM-AG-05` 转移仍严格守卫 `vision_enabled == true`、`visual_captures_used < max_visual_captures` 与终态锁定。
- `agContextCollector.ts::applyDocxUdeVersionTruth` 需在非浏览器/测试环境安全回落并记录结构化日志（消除静默 `catch`）。
- `format/docx.md` 必须严守 400 token 红线，不新增 L1 工具。

## 10. 疑似不变量破坏
- 原待提交代码中 `vision_tools.rs` 按 `p == "deepseek"` 硬编码返回 `Unsupported` 破坏了 `BR-AG-DATA-019`；本次治理直接移除该硬编码分支，回归四层解析不变量。
- 原 `SM-AG-05` 设计文档滞后于代码且停留在 `candidate`；本次治理按人类裁决升格为 `active` 并补全转移表。
- 存量 `skill_registry.rs:357` 漏写 `consumer=BR-AG-DATA-002` 触发主责门禁失败；本次治理补齐。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`
- 前端：`npx vitest run src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`
- 链路日志：确认 `tool.lifecycle start` 早于 `ui_bridge.call_lifecycle` 且 `auth.target_set_mutated` 携带 `traceId`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-WAVE2-FIX-01.json` 中 `allowed_files`（22 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 初版（AG Wave 2 修复记录） |
| 2026-12-06 | v1.1 | 按 ADU §2.2/§2.4/§6.2 重构为标准十一项 Issue Trace，纳入人类三项裁决（去 provider 硬编码、升格 SM-AG-05、补齐 @GOV/catch/skill_registry consumer） |
