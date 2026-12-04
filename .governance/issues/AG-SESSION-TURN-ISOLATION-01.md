# Issue Trace · AG-SESSION-TURN-ISOLATION-01 — 代理会话级回合隔离（跨会话并发）

| 项 | 内容 |
|---|---|
| 状态 | READY（本变更自动化通过；既有仓库债务经人类接受风险留痕） |
| 严重级别 | P1（旧会话运行中，新会话无法发送；核心交互被单槽状态阻断） |
| 发现来源 | 2026-12-04 人类反馈「其他会话正在生成」提示；人类明确选择方案 A「真·按会话隔离（并发回合）」 |
| 影响模块 | AG（前端 store/service/UI）；SYS-UI-BRIDGE（并发 UI 工具风险面） |
| 人类确认 | YES（2026-12-04 人类确认 15 文件 Scope Lock） |

## 1. 用户可见症状

会话 A 正在生成时，新建并切到会话 B，发送按钮置灰；按 Enter 提示「其他会话正在生成，请待其完成或切回原会话后再发送」。
新建会话标签本身可用，但新会话在 A 完成前无法开始任何对话。当前实现把「同会话单活」扩大成了全局单槽。

## 2. 入口点

`Composer.send` → `agStore.getSnapshot().sending` / `activeTurn` → `startTurn`；`AgentPanel` 新建/切换/删除会话；`QueueDock` 队列派发；`DecisionBar` / `DiffCard` 会话门控。

## 3. 相关规则

- BR-AG-STATE-001（代理回合生命周期、唯一终态、等待语义）
- BR-SYS-STATE-007（共享运行时事件真值与隔离）
- BR-AG-OBS-001（TurnEvent 投影与可观测）
- BR-AG-UI-001（信息流/裁决展示）
- BR-SYS-STATE-008（TaskRun/TaskPlan 不是后台调度器）

## 4. 相关链路

AG-TURN（主责）；AG-TOOL 与 SYS-UI-BRIDGE 为并发风险消费面；DE-DIFF 仅在 DiffCard 门控读取会话态。

## 5. 生产者块

- `src/store/agStore.ts`：`setActiveTurn` / `clearActiveTurn` / `acceptTurnEvent` / `setPendingDecision` / `clearPendingDecision` / `setCurrentAction` / `clearTurnAction`。
- `src/services/agService.ts`：`startTurn` / `cancelActiveTurn` / `steerActiveTurn` / `deleteAgentSession` / `resetAgServiceState` / 队列与自动续跑派发。

## 6. 消费者块

- `src/components/ag/Composer.tsx`、`QueueDock.tsx`、`AgentPanel.tsx`、`MessageList.tsx`、`TaskRunDock.tsx`、`DecisionBar.tsx`
- `src/components/de/DiffCard.tsx`
- `src/services/agRuntime.test.ts`、`src/components/ag/AgentUI.test.tsx`

## 7. 路径上的空规则块

无。现有全局单槽是「Chat 面板骨架」以来的实现选择，设计表（A-AG-M-T-01 §2.2）写作
「单执行槽，同会话最多一个活动 AgentTurn」，对「槽」的作用域表述含糊；接口协议已写「单 session 单活回合」。
本任务把设计收敛为「同一会话单活、不同会话可并行」，不新增 RULE，只更新该设计决策行与变更记录。

## 8. boundary 假设

- 回合身份 `(workspaceId, sessionId, turnId)` 不变；TurnEvent 仍按 turn 内 seq 单调追加。
- 后端 `active_agent_turns` 以 `session_id` 为键（[turn_control.rs](../../src-tauri/src/ag/turn_control.rs)），天然允许不同会话并行。
- 每个回合在启动时冻结自己的 active target / open snapshots / history；不因另一会话并行而重新冻结。
- 同一会话仍最多一个活动回合；本任务不改变该后端守卫（`AG_TURN_ACTIVE`）。
- UI 桥请求按 `callId/turnId` 路由，无全局单飞；并发请求可交错，但每个请求自身原子。

## 9. 运行时假设

- 两个不同 session 可同时持有 `ag_start_turn` 流；gateway 允许并发的模型请求。
- 前端 `startTurn` 的流式闭包按 `sessionId/turnId` 局部化，不共享可变的当前回合状态。
- 队列、自动续跑、澄清/裁决等待均按会话定位；删除会话只清理自身映射。
- 两个会话同时触发 UI 工具（截图/切文档）时的抢占未验证，需在报告中列为未验证项。

## 10. 疑似不变量破坏

- 不得让会话 A 的终态事件清掉会话 B 的活动回合（反之亦然）。
- 不得让 B 的待裁决/当前动作覆盖 A；切换会话后只能看到本会话的等待。
- 不得在 `reset` / `hydrate` / `deleteSession` 后遗留 `activeTurns` / `pendingDecisions` / `currentActions` 残留。
- 不得因删除/取消/插话误停另一会话的回合；`cancelActiveTurn` 必须按目标会话定位。
- 不得把「全局单槽」的旧门控继续用于新会话发送、队列、DiffCard 重生成或自动续跑。

## 11. 验证计划

- `npx tsc --noEmit`。
- `npx vitest run src/services/agRuntime.test.ts`：新增两会话并发、终态隔离、裁决/动作隔离、定向取消用例。
- `npx vitest run src/components/ag/AgentUI.test.tsx`：新增「其他会话运行中新会话仍可发送」；保留同会话运行中 Enter 入队用例。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib turn_control::tests`：新增不同 session 可同时注册活动回合的用例（不改生产逻辑）。
- `npm run test:plan -- --files [changed_files]` / `npm run test:related -- --files [changed_files]`；`npm run governance:audit`。
- 真实双会话窗口并发生成/停止/切标签：未验证，交付时单列。

## Expected Behavior

会话 A 的回合运行期间，新建会话 B 并发送消息会立即启动 B 自己的回合；A 的流式消息、停止按钮、队列与裁决只作用于 A，
B 同理。A 完成或失败只释放 A 的活动态，不影响 B；同一会话运行中按 Enter 仍进入该会话待发队列。

## Validation Commands

```bash
npx tsc --noEmit
npx vitest run src/services/agRuntime.test.ts src/components/ag/AgentUI.test.tsx
cargo test --manifest-path src-tauri/Cargo.toml --lib turn_control::tests
npm run test:plan -- --files src/store/agStore.ts src/services/agService.ts src/components/ag/Composer.tsx
npm run test:related -- --files src/store/agStore.ts src/services/agService.ts src/components/ag/Composer.tsx
npm run governance:audit
```

## 范围结论

```text
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json # 登记本任务 Scope Lock
  - .governance/issues/AG-SESSION-TURN-ISOLATION-01.md # 本 Issue Trace
  - src/store/agStore.ts # 会话级 activeTurns/pendingDecisions/currentActions 与派生投影
  - src/services/agService.ts # startTurn/cancel/steer/delete/queue 的会话级门控
  - src/components/ag/Composer.tsx # 移除跨会话硬阻断，按本会话状态发送/入队/停止
  - src/components/ag/QueueDock.tsx # 队列派发不再被其他会话阻断
  - src/components/ag/AgentPanel.tsx # 删除会话只检查该会话活动回合
  - src/components/ag/MessageList.tsx # 重试/停止/状态条按会话读取
  - src/components/ag/TaskRunDock.tsx # 任务坞按会话读取活动回合/动作/裁决
  - src/components/ag/DecisionBar.tsx # 只展示当前会话的待裁决
  - src/components/de/DiffCard.tsx # 重生成门控按 diff 所属会话
  - src/services/agRuntime.test.ts # 并发与隔离回归
  - src/components/ag/AgentUI.test.tsx # Composer/QueueDock 会话隔离回归
  - docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md # §2.2 设计决策与变更记录
  - src-tauri/src/ag/turn_control.rs # 仅新增不同 session 并行注册的测试
forbidden_files:
  - ADU.md # 治理源文档，本任务不修改
  - ADP.md # 同上
  - AGENTS.md # 同上
  - CLAUDE.md # 同上
  - docs/00_core/A-CORE-C-P-01_APC.md # 项目宪章，本任务不修改
  - docs/00_core/A-CORE-C-R-01_ADUS.md # 自动生成索引，不手改
  - governance.config.json # 路径配置，本任务不修改
  - docs/research/** # 研究资料，不在实现范围
  - src-tauri/src/ent/** # 门禁/计费边界，本任务不修改
  - src-tauri/src/acct/** # 账号边界，本任务不修改
confirmation: YES
scope_reason: 把前端全局单槽回合态改为按会话隔离，解除旧会话对新建会话发送/排队/停止的阻断；不改后端同会话单活守卫与门禁。
```


## Stop Condition 与豁免（2026-12-04）

- **SC-04 VALIDATION_BLOCKED**：`governance:audit` 为 failed（11 条既有 governance findings + 6 条既有 test_governance findings，无一条命中本 Scope 文件）；前端全量 1118/1137、Rust 795/803 的失败均为既有债务。按 APC §12，该硬门本应阻断 READY。
- **人类裁决**：2026-12-04 人类明确选择「接受既有债务风险」，按 SC-04 的「接受风险」解除路径记录豁免；既有债务事实不改变，继续留痕，不在本 Scope 内修复。

## 实施与验证（2026-12-04）

实施：

- `agStore`：新增会话级 `activeTurns` / `pendingDecisions` / `currentActions`；`sending` / `activeTurn` / `pendingDecision` / `currentAction` 改为活动会话派生投影；`setActiveTurn` / `acceptTurnEvent` / `clearActiveTurn` / 裁决/动作清理/删除会话全部按会话定位。
- `agService`：`startTurn` 的续跑识别、目标会话解析、队列派发、auto-continue、失败续跑、重试与 `cancelActiveTurn` / `steerActiveTurn` 按目标会话；删除会话只拒删运行中的会话；工作区重置取消全部在途会话。
- UI：Composer 移除“其他会话运行中禁止发送”；QueueDock 不再被其他会话阻断；AgentPanel 删除只检查目标会话；MessageList / TaskRunDock / DecisionBar / DiffCard 按会话读取运行态、待裁决、当前动作与重生成门控。
- 设计：A-AG-M-T-01 §2.2 收敛为“同一会话单活、不同会话可并行”，变更记录 v3.02。
- 后端：生产逻辑未改；新增 `ag::turn_control::ag_execution_kernel_tests::different_sessions_may_hold_active_turns_concurrently`，证明不同 session 可同时注册活动回合且取消只作用于目标会话。

验证：

- `npx tsc --noEmit`：exit 0。
- `npx vitest run src/services/agRuntime.test.ts src/components/ag/AgentUI.test.tsx`：195 passed / 1 failed；唯一失败为既有 `create document confirmation...`（`WS_CREATE_BUNDLE_PROJECTION_FAILED_COMPENSATED` vs `WS_CREATE_BUNDLE_PARTIAL_FAILED`），已在独立 HEAD worktree 复现，非本变更引入。AgentUI 单独 85/85。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib different_sessions_may_hold_active_turns_concurrently`：1 passed。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：795 passed / 8 failed；8 项与既有基线（794/802、8 failed）一致，均为 AG tool registry / verification 既有失败，新增测试已计入通过数。
- `npm run test:plan -- --files ...`：passed；选择器升级为前端全量 + Rust 全量 + audit。
- `npm run test:related -- --files ...`：在前端全量阶段失败；19 failed / 1118 passed，失败集中在既有 ED/PRV/WS/cloud/test_governance 与上述既有 agRuntime 用例，无一命中本变更模块（AG/DE 会话门控相关用例全过）。
- `npm run governance:audit`：status failed（既有 11 条 governance findings + 6 条 test_governance findings），逐条核对无本变更文件；`test_governance` 的 ED/AG/PRV 预算与 owner 缺失均为既有债务。

未验证 / 既有债务：

- 未启动真实双会话窗口做并发生成、停止、切标签、UI 工具（截图/切文档）抢占的人工验证。
- 仓库全量前端/审计门禁仍为红，均为既有债务，未在本 Scope 内修复。
