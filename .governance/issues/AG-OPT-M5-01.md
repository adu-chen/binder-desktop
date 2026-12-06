---
文档编号：AG-OPT-M5-01
文档状态：A
负责模块：AG
文档职责：AG 侧联合契约修复（承接跨模块联合修复声明 v1 契约一 #2/#4、契约二 #2、契约四 #1 与实测问题 A1–A6，严守本侧边界不越界修改 DOC/ED、DE/WS、OBS/ENT 模块）修改前溯源（Issue Trace）
关联基线：2026-12-06 真实桌面端《Q3 业务复盘汇报.docx》建档与排版实测问题 A1–A6；Wave 0（AG-OBS-FIX-01 / 2d056091）与 DE/WS（5f42ecce）已合入
---

# Issue Trace — AG-OPT-M5-01（AG 侧跨模块契约修复：A1–A6 根治）

## 1. 用户可见症状（仅限 AG 侧责任边界）
1. **A1 [P0] L2 上下文压缩丢失 Plan/Skill/锚点、击穿 KV Cache 前缀且耗时 53.5s**：
   - `working_plan`、`loaded_skill_ids`、`pinned_anchors` 仅存在单段 `RoundLoopState` 内存中，跨 `decision_resume`（建档确认恢复）清零；`pinned_anchors` 又仅从 `read_doc` 采集，DOCX 链路永远为 0；
   - `compaction.rs:384-389` 将 `compaction_checkpoint` 插在 `runtime_controls` 之前，击穿 `[1] AG RUNTIME CONTROL` 缓存前缀；
   - `run_llm_compaction` 复用主模型且 `max_tokens: None`，单次摘要耗 53.5s，且缺少宿主确定的已完成编辑账本导致摘要失真。
2. **A2 [P0] 自检后再次 `docx_edit` 未重置 `SM-AG-05` 脏态，且回执异常/幻觉无护栏**：
   - `visual_self_check.rs` 处于 `CheckPassed` 后执行新 `docx_edit` 未触发脏态重置，允许带着旧 `CheckPassed` 收尾；
   - `docx_ude_tools.rs` 未合并透传前端 `staged.hostDiagnostics`/`rejectedFields` 与 `object.update` 空回执告警；
   - `format/docx.md` 与 `sop/editorial-docx.md` 缺少修改后复检与终态字面真值约束。
3. **A3 [P1] 单回合调用 10 次 `docx_op_catalog`（33KB 膨胀直接触发 L2 压缩）**：
   - `docx_op_catalog` 不支持批量 `domains[]`、关键词匹配返回整块冗余 `visualExamples`、同回合无去重缓存；`sop/editorial-docx.md` 未内置高频 6 算子速查。
4. **A4 [P1] 动态文档快照与 `AG RUNTIME CONTROL` 位置破坏 KV Cache 前缀**：
   - `runtime_control_insert_index` 将 `AG RUNTIME CONTROL` 放在 `History` 之后而非固定 `[1]`；
   - `decision_resume` 恢复时重建 `frozen_base_messages` 并在 `USER_PROMPT` 前插入建档后的 `current_document`，击穿整个 Segment 1 缓存前缀。
5. **A5 [P1] `TokenMeter` 本地估算低估 51%–65% 与遥测口径失真**：
   - `token_meter.rs:41-45` 在 `record_provider_usage` 中冷启动用粗糙 `chars/4`，已锚定时错拿上一轮 `last_prompt_tokens` 当本轮预测值；未锚定 BPE 系数偏乐观，重置锚点后丢失本会话实测密度比。
6. **A6 [P2] `update_plan` 创建后未推进、单次 15 ops `docx_edit` 过慢**：
   - 跨段丢失 `working_plan` 后缺乏进度回显与并发推进提示；`sop/editorial-docx.md` 未约定 DOCX 分 2 批（每批 ≤ 6–8 ops）构建节奏。

## 2. 入口点（严格限定 AG 模块边界）
- `src-tauri/src/ag/compaction.rs`（`[0] SYSTEM -> [1..k] runtime_controls -> [k+1] compaction_checkpoint`、`PinnedRuntimeState.completed_edits`、`PINNED_STATE_DEFAULT_MAX_CHARS = 1_600`）
- `src-tauri/src/ag/turn_control.rs`（`AgentTurnRuntimeCheckpoint` 跨段携带 `working_plan`、`loaded_skill_ids`、`loaded_skill_tokens`、`pinned_anchors`、`completed_edits`、`frozen_base_messages`、`tool_manifest_hash`、`observed_tokens_per_kchars`、`visual_self_check`）
- `src-tauri/src/ag/turn_runtime.rs` & `src-tauri/src/ag/turn_prompt.rs` & `src-tauri/src/ag/prompt_runtime.rs`（`runtime_control_insert_index` 永久固定在 `[1]`；`decision_resume` 前缀保活尾追加新文档快照与刷新事实，不破坏 Segment 1 缓存）
- `src-tauri/src/ag/turn_tool_loop.rs`、`src-tauri/src/ag/turn_loop_budget.rs`、`src-tauri/src/ag/turn_loop_batch.rs`、`src-tauri/src/ag/turn_loop_provider.rs`、`src-tauri/src/ag/task_runtime.rs`（跨段恢复/保存状态；全格式 `docx_inspect`/`docx_edit`/`html_*`/`propose_edit` 锚点与编辑事实采集；压缩限额 `max_tokens: Some(1_500)` + 快档路由；`docx_op_catalog` 同回合去重与 ≤3 收敛提示；写工具后 `SM-AG-05` 脏态重置与 `activePlanProgress` 轻提示；传递真实发送前 `pre_send_est` 给 `TokenMeter`）
- `src-tauri/src/ag/visual_self_check.rs`（新增 `VisualSelfCheckEvent::DocumentMutated` 与 `recheck_required` 脏态重置铁律，允许 `CheckPassed` 在文档新修改后重置为 `Idle` 待复检，保持 `Cancelled`/错误终态锁定）
- `src-tauri/src/ag/docx_ude_tools.rs`（`docx_op_catalog` 支持 `domains: string[]` 与精准 `query` 裁剪；`extract_docx_host_diagnostics` 合并透传前端 `hostDiagnostics`/`warnings`/`rejectedFields` 并对 `object.update` 空回执补 `DOCX_EDIT_UNVERIFIED_FIELD` 警告）
- `src-tauri/src/ag/token_meter.rs`（修复 `record_provider_usage` 接收真实 `pre_send_estimated_tokens`；校准未锚定中英/JSON 估算系数；保留跨 `reset_anchor` 与跨段实测密度比 `observed_tokens_per_kchars`）
- `src-tauri/src/ag/plan_tools.rs`（微调描述提示可与其他工具同批并发推进步骤，确保 L1 `slim_tok <= 6,500`）
- `src-tauri/resources/prompts/format/docx.md` & `src-tauri/resources/skills/sop/editorial-docx.md`（内置高频 6 算子速查、2 批建档节奏、写后复检与字面真值约束）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（由 `npm run governance:generate` 自动刷新）

## 3. 相关规则
- `BR-AG-DATA-002`（Prompt 分层装配、预算计量与前缀缓存）
- `BR-AG-DATA-004` / `BR-AG-DATA-005`（当前轮次原则与数据隔离）
- `BR-AG-DATA-018`（DOCX UDE 三原语能力目录与诊断）
- `BR-AG-STATE-006`（`SM-AG-05` 排版视觉自检状态机与脏态重置）
- `BR-AG-OBS-002` / `BR-AG-OBS-003`（保留 Wave 0 观测真值链路不退化）

## 4. 相关链路
- `AG-TURN`、`AG-TOOL`、`AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `[BR-AG-DATA-002-RB-AG-AG-TURN-092]` `src-tauri/src/ag/compaction.rs`
- `[BR-AG-DATA-002-DATA-AG-AG-TURN-091]` `src-tauri/src/ag/token_meter.rs`
- `[BR-AG-STATE-006-RB-AG-AG-VISUAL-WORKBENCH-004]` `src-tauri/src/ag/visual_self_check.rs`
- `[BR-AG-DATA-018-QUERY-AG-AG-TOOL-310]` `src-tauri/src/ag/docx_ude_tools.rs`
- `[BR-AG-DATA-002-DATA-AG-AG-TURN-031]` `src-tauri/src/ag/turn_prompt.rs`

## 6. 消费者块
- `src-tauri/src/ag/turn_loop_budget.rs`、`turn_loop_batch.rs`、`turn_loop_provider.rs`、`turn_tool_loop.rs`、`turn_runtime.rs`

## 7. 路径上的空规则块
- `src-tauri/resources/prompts/format/docx.md`、`src-tauri/resources/skills/sop/editorial-docx.md`（运营配置与声明式 Skill 资产）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（机器生成索引）

## 8. boundary 假设（跨模块契约 v1 严格边界）
- **严守 AG 边界，绝不越界修改**：不触碰 `src/docxUde/*`、`src/components/ed/*`、`src/services/layoutAuditProbe.ts`（DOC/ED 责任），不触碰 `src-tauri/src/de/*`、`src-tauri/src/workspace/*`（DE/WS 责任），不触碰 `scripts/dev_log.mjs`、`cloud/dev-gateway/*`（OBS/ENT Wave 0 已完结）。
- **契约 Mock 单测**：所有跨模块输入（如 DOC/ED 返回的 `staged.hostDiagnostics`、`rejectedFields`、空 `afterText`）均按契约一/契约二编写 AG 侧确定性单测验证。
- **L1 Schema 硬预算**：保持 `sm_broadcast.rs` 门禁不动（`slim_tools = 28`, `slim_tok <= 6,500`, `total_red >= 45%`）。

## 9. 运行时假设
- 同一会话的 `decision_resume` 在 `AgentTurnRuntimeCheckpoint` 携带 `frozen_base_messages` 且 `tool_manifest_hash` 一致时，安全复用 Segment 1 前缀并将新文档快照与刷新事实尾追加；若哈希变更或无检查点（如冷重启），自动回退标准全量装配路径。
- L2 压缩仅在同供应商存在已声明快档（如 `deepseek-v4-pro` → `deepseek-flash`）时切轻快档，并统一设 `max_tokens: Some(1_500)`。

## 10. 疑似不变量破坏
- **风险 1（修改 `runtime_control_insert_index` 为固定 `[1]` 与旧测试断言冲突）**：**对策**：`prompt_runtime.rs:1886` 与 `compaction.rs:643/688` 的旧测试原断言的是旧布局（`SYSTEM -> History -> RC` 与 `SYSTEM -> Checkpoint -> RC`），需按契约四 #1 同步更新断言验证新不变量（`[0] SYSTEM -> [1] RC -> History/Checkpoint`），不得降低测试强度。
- **风险 2（`docx_op_catalog` 新增 `domains[]` 撑爆 `sm_broadcast.rs` 6,500 token 墙）**：**对策**：同步精简 `docx_op_catalog` 与 `update_plan` 冗余措辞，确保实测 `slim_tok <= 6,450`。
- **风险 3（`VisualSelfCheckState::CheckPassed` 收到 `DocumentMutated` 破坏终态锁定单测）**：**对策**：保持 `CheckPassed.is_terminal() == true` 且拒绝迟到 `UiBridge*` 事件，仅显式放行 `DocumentMutated` 合法重开为 `Idle`（`recheck_required = true`），`Cancelled`/`BridgeTimedOut`/`BridgeFailed`/`CheckBudgetExhausted` 仍永久锁死。

## 11. 验证计划
1. `cargo test --manifest-path src-tauri/Cargo.toml --lib`（全量 906+ 单测及本次新增的 A1–A6 契约单测全绿）
2. `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`（确认 `slim_tools = 28`, `slim_tok <= 6,500`, `total_red >= 45%`）
3. `npm run test:plan`、`npm run governance:generate`、归档后 `npm run governance:audit`（56/56 全绿）
4. 如需复跑 `Binder-Eval-32` 回归（确认无任何退化），执行快速冒烟回归。
