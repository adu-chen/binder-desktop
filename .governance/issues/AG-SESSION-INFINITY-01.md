---
文档编号：AG-SESSION-INFINITY-01
文档状态：A
负责模块：AG
文档职责：单 1（无限会话内核闭环）——持久化滚动检查点、TokenMeter 密度落库、前缀拓扑统一、解除前端 .slice(-30) 截断与确定性任务续跑包
上游约束：SYS-AG-SESSION-FOUNDATION-01（v31 Schema 与 A-SYS-I-P-01 §3/§4）、BR-SYS-STATE-008（重启不自动续跑）、BR-AG-PERSIST-001、BR-AG-DATA-002/004/005、C4（KV-Cache 前缀稳定性）
直接承接：AG 组执行；完成后支撑 AG-SESSION-UX-FORK-01（单 2）
使用边界：仅覆盖无限会话后端内核与 agService.ts 历史截断解除；不涉及 UI 组件（归单 2）、不改 DB Schema（已由 Wave 0 冻结）、不触碰 AST 记忆库
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-SESSION-INFINITY-01（派发给 AG 工作组 · 单 1）

## 1. 任务目标与产品铁律

承接 Wave 0 底座 `SYS-AG-SESSION-FOUNDATION-01`（`workspace.db` v31 已建好 `agent_session_checkpoints` 表与 `agent_sessions.parent_session_id / forked_from_turn_id` 列），完成 **无限会话内核闭环**：
- 单会话支持无限轮次交互，前端 UI 保留 100% 完整对话流，后端 Model View 仅加载「最新检查点 + 增量热对话」。
- 高频关闭重开零断片：L2 压缩摘要、`PinnedRuntimeState`、`observed_tokens_per_kchars` 全部持久化并开局热重载。
- 中断任务确定性续跑：严格维持 `BR-SYS-STATE-008`（重启只标 `interrupted`，绝不自动偷跑）；用户手动点击「继续任务」时，续跑包完整携带检查点 + 计划步骤 + 未决 Diff 状态。

## 2. 六项必做改造清单（精确到文件）

### 2.1 检查点与密度持久化接口（`src-tauri/src/ag/history.rs`）
- 定义 `AgentSessionCheckpointRecord`（字段严格对齐 `A-SYS-I-P-01 §3/§4`：`session_id`, `workspace_id`, `summary_md`, `pinned_state_json`, `covered_through_turn_id`, `observed_tokens_per_kchars`, `compaction_count`, `updated_at`）。
- 补齐 `AgentSessionRecord` 读取 `parent_session_id` / `forked_from_turn_id`（向后兼容旧记录为 `None`）。
- 新增 CRUD 函数（带 `@GOV` 标注，归 `BR-AG-PERSIST-001`）：
  - `load_session_checkpoint(conn, workspace_id, session_id) -> rusqlite::Result<Option<AgentSessionCheckpointRecord>>`
  - `upsert_session_checkpoint(conn, &record) -> rusqlite::Result<()>`
  - `update_session_token_density(conn, workspace_id, session_id, density: usize) -> rusqlite::Result<()>`（允许未发生 L2 压缩前也落库实测密度）
- 在 `delete_session()` 事务内同步 `DELETE FROM agent_session_checkpoints WHERE workspace_id = ?1 AND session_id = ?2`，防止删除会话留下孤儿检查点。

### 2.2 L2 静默压缩落库 + TokenMeter 密度闭环（`compaction.rs` / `token_meter.rs` / `turn_loop_budget.rs` / `turn_runtime.rs`）
- **开局热加载**：`run_agent_turn_inner` 启动时调用 `history::load_session_checkpoint`，将 `observed_tokens_per_kchars` 注入 `TokenMeter::seed_observed_tokens_per_kchars(...)`。
- **L2 压缩落库**：每当 `apply_compaction_summary_with_pinned()` 生效（无论自动 82% 触发还是溢出救场），立即将最新 `summary_md`、`pinned_state_json`、当前已覆盖的最后 `covered_through_turn_id`、`compaction_count + 1` 与当前 `TokenMeter` 实测密度写入 `agent_session_checkpoints`。
- **回合结束回写密度**：回合收到真实 provider `promptTokens` 并更新 `observed_tokens_per_kchars` 后，回合收尾写回密度（若尚未有检查点行，仅在有有效密度时做轻量化更新或延迟至首条记录，避免空摘要污染）。

### 2.3 统一前缀拓扑保 KV-Cache（`context.rs` / `prompt_runtime.rs` / `turn_prompt.rs` / `compaction.rs`）
- 核对并统一「有检查点冷启动重载」与「回合内刚触发 L2 压缩」两种状态下的消息前缀顺序，确保两者生成一致的稳定前缀：`[0] SYSTEM -> [1] RUNTIME CONTROL -> [2] compaction_checkpoint（如有）-> 增量热对话 -> 当前动态层 -> User`。
- 若调整 `context.rs::layer_order()`，同步更新对应单测断言并确保 `C4` 前缀哈希稳定。

### 2.4 解除前端 `.slice(-30)` 硬截断 + 增量热历史装配（`src/services/agService.ts` / `turn_prompt.rs`）
- 移除 `src/services/agService.ts` 中 `startTurnWithOptions` 构造 `history` 时的 `.slice(-30)` 硬截断（避免聊到第 16 轮就把早期对话从前端抹掉、后端 L2 永远看不到）。
- 后端 `turn_prompt.rs` 在存在 `AgentSessionCheckpoint` 且 `covered_through_turn_id` 非空时，自动过滤掉 `<= covered_through_turn_id` 的历史轮次，仅将检查点之后的增量轮次送入 Model View（无检查点时按现有 `select_recent_history` 预算兜底），UI 日志层 100% 不动。

### 2.5 确定性中断续跑包（`src-tauri/src/ag/task.rs` / `turn_runtime.rs`）
- 在 `turn_runtime.rs` 的 `begin_resume_task_run` 续跑路径（仅用户显式点击「继续任务」触发，严守 `BR-SYS-STATE-008`），升级 `preview_continuation_note` 为结构化 `[TASK RESUME — DATA ONLY]` 组装包，确定性拼入：
  1. 当前会话最新 `AgentSessionCheckpoint` 摘要与 `PinnedRuntimeState`（如有）；
  2. 该 `task_run_id` 在 `task_plans` / `task_plan_steps` 中的步骤清单与各步状态（已完成 / 进行中 / 待执行）；
  3. 当前 `pending_diffs` 中归属该会话/任务的未裁决或已接受未保存卡片摘要；
  4. 原有已完成预览块数与下一块序号。

### 2.6 严格红线（绝对不做）
- 不新增冷历史 FTS 索引，不新增 `recall_session_history` 工具。
- 不将任何检查点内容写入 `AST` `memory_entries` / `user_memory_entries`。
- 不在前端增加任何 50% / 70% “即将到达上限”弹窗。
- 不修改 `Composer.tsx` / `TaskRunDock.tsx`（留给单 2 并行/接续）。

## 2.7 执行记录（2026-12-09 实跑，未提交）

**落点与设计**

- 检查点消息渲染唯一真源：`compaction::render_compaction_checkpoint_message`（回合内 L2 与冷启动热重载共用，逐字一致）。
- 冷启动注入点：`turn_prompt::prepare_turn_prompt` 在 `[0] SYSTEM -> [1] RUNTIME CONTROL` 之后插入 `compaction_checkpoint`，
  与回合内压缩后的 `frozen_base` 前缀拓扑一致（C4）。
- 增量过滤：按 `covered_through_turn_id` 在历史中定位并裁剪；**定位失败保留完整历史**，禁止半截丢上下文。
- 续跑包：`task::build_resume_sections` 只读拼装「检查点摘要 + PinnedRuntimeState + task_plan_steps + 未决/已接受 pending_diffs」，
  仅在用户显式点击「继续任务」的 `begin_resume_task_run` 路径注入；组装本身不改任务状态（BR-SYS-STATE-008）。

**门禁结果**

| 门禁 | 结果 |
|---|---|
| `cargo check --lib` | **0 warning** |
| `cargo test --lib -- ag::history ag::compaction ag::token_meter ag::context ag::turn_prompt ag::task` | **75 passed / 0 failed**（新增：检查点 CRUD/级联、冷启动注入+过滤、前缀拓扑一致性、续跑包） |
| `npx tsc --noEmit` | **0 error** |
| AG 前端：`agRuntime.test.ts` + `AgentUI.test.tsx` + `assistRuntime.test.ts` | **241 passed / 241** |
| `npm run test:governance` | **35 passed / 35，findings: []** |
| `npm run governance:generate` + `npm run governance:audit` | **audit passed** |

**SYS 复核必修（2026-12-09，已修）**

1. 续跑包 Diff 查询改为 v27 会话/任务隔离：
   `WHERE workspace_id=?1 AND (task_run_id=?2 OR chat_session_id=?3) AND status IN ('pending','accepted')`；
   单测补 `chat_session_id='s-other'` 的他会话 Diff，断言不泄露进 `s1` 续跑包。
2. 增量历史过滤改用 `rposition`（同 `turn_id` 的 user + assistant 成对截断），
   单测补同回合成对消息，断言 assistant 不残留为孤儿回复。

**HEAD 既有失败（非本单，未越界修改）**：全量 `npm test` 6 failed / 1358——
`evals/binder-eval-32/scorers/scorers.test.mjs`、`src/services/edProjection.test.ts`、
`src/services/referencePayload.test.ts`、`src/services/workspaceRuntime.test.ts`、
`src/components/ed/EditorControls.test.tsx`（2 例）、`src/components/ed/extensions/EditorExtensions.test.ts`。

## 3. 验收与自检门禁

- Rust 测试：`cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::history ag::compaction ag::token_meter ag::context ag::turn_prompt ag::task`
  - 必含新增单测：
    1. 检查点落库 + 模拟关闭重开热加载 + 删除会话级联清理；
    2. `covered_through_turn_id` 增量历史过滤（已压缩轮次不再重复注入，新轮次保留）；
    3. 有检查点重启后的前缀拓扑与回合内刚压缩后的前缀拓扑一致；
    4. `begin_resume_task_run` 续跑包包含 `task_plan_steps`、未决 `pending_diffs` 与检查点摘要，且重启本身仍保持 `interrupted` 不自动执行。
- 前端测试：`npm run test:related -- --files src/services/agService.ts`
- 治理审计：`npm run governance:audit` + `npm run test:governance`
- 完成后保持未提交状态，汇报 Runtime Report 等待 SYS 复核。
