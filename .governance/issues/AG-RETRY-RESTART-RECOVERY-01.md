---
文档编号：AG-RETRY-RESTART-RECOVERY-01
文档状态：A
负责模块：AG
文档职责：Agent 任务/回合跨重启中断与 draft 重试核验/恢复动作绑定修复 Issue Trace（ADP TRACE_GATE 输入）
上游约束：A-AG-M-S-01_代理状态机设计.md、A-AG-M-T-01_代理技术设计.md、A-AG-X-L-04_代理1.0开发与验证计划.md、ADU.md（§6）
直接承接：AG-RETRY-RESTART-RECOVERY-01 CODE_CHANGE Scope Lock 与实现验证
使用边界：本包在既有 L2 契约内修复重启后 `draft` 残留与 `AG_RETRY_EFFECT_UNVERIFIED` 死锁；不改变 `agent_turns.status` 五态枚举，不跨重启自动续跑，不把未知写副作用视为无效果自动重放。
变更要求：Scope 扩展须按 ADP §3.3 经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — AG-RETRY-RESTART-RECOVERY-01（跨重启中断 `draft` 重试与任务恢复接线）

## 1. 用户可见症状

1. Agent 任务/回合在运行中途被中断并重启应用后，历史记录显示：`本回合未完成。 [重新生成]`。
2. 点击 `[重新生成]` 必定报错并卡死：`AG_RETRY_EFFECT_UNVERIFIED：原回合未确认结束或可能已产生操作；请先核对已有结果，未重新执行。`
3. 即使已核对已有执行结果，或关联的 `TaskRun` 已停在 `interrupted`（“已中断 · 需要重新计划”），界面上没有任何可点击的「核对确认重跑」或「继续未完成任务」动作入口，该 `[重新生成]` 按钮永久失效。

## 2. 入口点

- 启动清算入口：`ag::task::mark_all_stale_as_interrupted`（`src-tauri/src/ag/task.rs`，由 `src-tauri/src/lib.rs:489` 调用）
- 回合历史查询入口：`ag::history::list_turns`（`src-tauri/src/ag/history.rs`）
- 前端恢复与重试门控：`ensureAgentSessionTurns` / `startTurn(opts.retryOf)` / `inspectTurnEffects`（`src/services/agService.ts`）
- 会话消息与重试 UI：`MessageList` (`isDraftFailure` / `retryMessage`)（`src/components/ag/MessageList.tsx`）

## 3. 相关规则

- `BR-SYS-STATE-008`（不跨重启自动续跑、启动中断清算、已有效果保留与人工核对后推进）
- `BR-AG-PERSIST-001`（`completed/error/cancelled/gate_rejected/draft` 恢复、同消息重试新建 `turn_id` 保留旧 `draft`）
- `BR-AG-STATE-001`（`SM-AG-01` 生命周期与唯一终态约束）
- `BR-AG-UI-001`（消息流重试反馈与只读执行证据呈现）

## 4. 相关链路

- `AG-TURN` → `AG-TASK`（启动中断投影、重启恢复核验、显式 `continuation.taskRunId` 续接）

## 5. 生产者块

- `BR-SYS-STATE-008-EFFECT-AG-AG-TURN-033` 位于 `src-tauri/src/ag/task.rs`（`mark_all_stale_as_interrupted`）
- `BR-AG-PERSIST-001-QUERY-AG-AG-TURN-001` / `list_turns` 位于 `src-tauri/src/ag/history.rs`
- `BR-AG-PERSIST-001-QUERY-AG-AG-TURN-067` / `068` 位于 `src/services/agService.ts`

## 6. 消费者块

- `ensureAgentSessionTurns` / `startTurn`（`opts.retryOf`）位于 `src/services/agService.ts`
- `ChatMessage` 位于 `src/store/agStore.ts`
- `MessageList` 位于 `src/components/ag/MessageList.tsx`

## 7. 路径上的空规则块

- 实施时不新增无归属 `rules: []`；启动清算法复用既有 `@GOV` 块 `BR-SYS-STATE-008-EFFECT-AG-AG-TURN-033` 边界内逻辑。

## 8. boundary 假设

- `agService.ts`（P13 `opts.retryOf`）假设可重试 `draft` 的 `agent_turn_events` 必以唯一 `error(retriable)` / `done(cancelled)` 结尾；但真实后端落写该类终态时会同步改 `agent_turns.status` 离开 `draft`，且跨进程重启中断的 `draft` 天然缺少尾事件：
  - **本次修正**：区分“同进程断开”与“启动已清算的跨进程中断（`restart_interrupted`）/未进入后端（`frontend_start`）”，并联合核查 `execution_facts`、`events` 与当前 `diffs`。

## 9. 运行时假设

- 启动清算 `mark_all_stale_as_interrupted` 仅在应用启动 `active_agent_turns` 为空时执行；对 stale `draft` 只追加内部投影事实 `"turn_restart_interrupted"` 并保留 `agent_turns.status = 'draft'`，绝不将其改写为 `completed` 或自动启动续跑。

## 10. 疑似不变量破坏

- 无设计不变量破坏。保持 `agent_turns.status` 五态枚举与 `BR-SYS-STATE-008` 不自动重放原则；仅当后端明确证明“无副作用中断”或用户查看真实效果摘要并显式确认后才允许新开回合。

## 11. 验证计划

- 修改后以实际 `changed_files` 运行 `npm run test:plan -- --files ...`、`npx tsc --noEmit`、`npm test`（含新增无副作用/有副作用重启中断重试、前端装配中断重试、`TaskRun(interrupted)` 继续任务按钮与二次核对确认 UI 单测）、`cargo test --manifest-path src-tauri/Cargo.toml`（含 `mark_all_stale_as_interrupted` 与 `list_turns` `restart_interrupted`/`task_run_id` 单测）与 `npm run governance:audit`。

---

## Scope Lock（YES — 2026-11-21 人类回复「确认」锁定范围）

```yaml
id: AG-RETRY-RESTART-RECOVERY-01
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
authorization: 2026-11-21 人类回复「确认」，批准 AG-RETRY-RESTART-RECOVERY-01 修复范围与实现验证
scope_reason: 修复跨重启中断后 draft 回合点击「重新生成」必报 AG_RETRY_EFFECT_UNVERIFIED 死锁，补齐无副作用直接重试、有副作用先核对再确认重跑及关联 TaskRun(interrupted) 继续入口绑定。
allowed_files:
  - src-tauri/src/ag/task.rs                 # 启动清算同时为残留 draft 记录 turn_restart_interrupted
  - src-tauri/src/ag/history.rs              # AgentTurnRecord 增加只读 task_run_id 与 restart_interrupted 投影
  - src/store/agStore.ts                     # ChatMessage 增加 restartInterrupted / taskRunId 只读元数据
  - src/services/agService.ts                # retryOf 联合核验 restart_interrupted / execution_facts / frontend_start 与 effectVerified 二次确认
  - src/components/ag/MessageList.tsx        # AG_RETRY_EFFECT_UNVERIFIED 后展开真实效果摘要、提供「继续未完成任务」与「确认已核对，仍重新生成」
  - src/services/agRuntime.test.ts           # 新增跨重启中断无副作用/有副作用/frontend_start 重试回归单测
  - src/components/ag/AgentUI.test.tsx       # 新增中断后核对摘要、继续任务与确认重跑 UI 回归单测
  - .governance/active_scope.json
  - .governance/issues/AG-RETRY-RESTART-RECOVERY-01.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - governance.config.json
  - docs/00_core/A-CORE-C-P-01_APC.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
```

---

## Task Runtime Report（PATCHING — 待补充同步 test_governance 基线或裁决范围外基线）

```yaml
task_id: AG-RETRY-RESTART-RECOVERY-01
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
status: PATCHING
changed_files:
  - src-tauri/src/ag/task.rs
  - src-tauri/src/ag/history.rs
  - src/store/agStore.ts
  - src/services/agService.ts
  - src/components/ag/MessageList.tsx
  - src/services/agRuntime.test.ts
  - src/components/ag/AgentUI.test.tsx
  - .governance/active_scope.json
  - .governance/issues/AG-RETRY-RESTART-RECOVERY-01.md
validation:
  test_plan: passed
  tsc_no_emit: passed（0 errors）
  binder_frontend_tests: passed（28/28 files, 797/797 tests via npx vitest run src/ cloud/dev-gateway/；注：工作区新出现外部目录 deepseek-harness/ 导致无过滤 npm test 扫入 2961 个外部测试文件）
  rust_lib_tests: partial（600 passed, 1 failed；目标模块 ag::task 18/18、ag::history 8/8 全通过；唯一失败为工作区既有范围外文件 tool_registry.rs::common_parameter_contract_rejects_shape_without_consuming_effects [list_blocks]）
  governance_audit: passed（0 findings, 0 warnings）
  test_governance: failed（28/29；因新增 2 条 AG 前端回归测试使 AG 测试计数 183→185，scripts/test_governance.test.mjs:224 需人类确认扩展 Scope Lock 后同步更新）
```
