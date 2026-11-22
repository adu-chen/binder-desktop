---
文档编号：AG-AUDIT-P0-STABILITY-01
文档状态：A
负责模块：AG
文档职责：Agent 模块全面审计 P0 稳定性、安全性与核心功能缺陷修复 Issue Trace（ADP TRACE_GATE 输入）
上游约束：A-AG-M-T-01_代理技术设计.md、A-AG-M-S-01_代理状态机设计.md、A-AG-M-T-02_提示词架构设计.md、A-WS-M-T-01_工作台技术设计.md、A-WS-M-T-02_工作区资源操作技术设计.md、A-DE-M-T-01_DiffEdit技术设计.md、ADU.md（§6）
直接承接：AG-AUDIT-P0-STABILITY-01 CODE_CHANGE Scope Lock 与实现验证
使用边界：本文件记录 P0 确定性缺陷与安全止血范围的 11 项溯源结论；不覆盖须先经 DESIGN 门禁更新的 P1/P2 架构重构（P1-1 废除控制封套、P1-2 Prompt 缓存布局、P1-3 写工具拆解、P2-1 门禁合并）
变更要求：Scope 扩展须按 ADP §3.3 经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — AG-AUDIT-P0-STABILITY-01（Agent P0 稳定性、安全性与一致性止血）

## 1. 用户可见症状

1. **全应用卡死（死锁）**：同一会话内上一轮生成修改建议后 `TaskRun` 保持非终态，用户直接发起新目标提问时，后端同线程重入 `AppState.db` 互斥锁，导致整个桌面端 SQLite 永久死锁。
2. **工作区越界读盘（安全缺陷）**：工作区存在指向外部的符号链接时，`read_doc` / `list_blocks` 未校验符号链接即 `std::fs::read`，可读取工作区外文件。
3. **重启或取消后会话永久锁死 / 僵尸 `draft`**：
   - 在 `AwaitingDecision` 期间重启，启动清理仅把 `task_runs` 置为 `interrupted`，遗漏 `decision_requests(status='proposed')`，导致会话永久报 `AG_DECISION_PENDING`；
   - 取消与确认执行并发时 `finish_cancelled_parked_turn` 漏检 `effects_in_flight` 破坏单活互斥；
   - `park_clarification` 遭遇取消或写入等待事件失败、`handle_done_round` 忽略已发出取消，导致槽位泄漏或 `draft` 僵尸回合。
4. **编辑与恢复语义失真**：
   - `StyleOps` 提案持久化丢失 `_projection`，历史/刷新回放退化为整篇 `replace_document` 并错填其他类型 `style_ops`；
   - 长文档选区微改 `propose_edit_targets_only_verified_selection` 读取废弃蛇形键名 `block_ops`/`block_id`，导致免读门禁失效；
   - `AgentReadContext` 路径及大小写规范化缺失，导致已打开脏文档可能绕回 `DiskState` 或丢锚点/误判未读；
   - 前端续行清空 `session.toolCalls` 永久抹除库内前置工具卡、崩溃后 `completed` 回合不从 `TurnEvent` 重建、旧 `executing` 卡屏蔽重生成、自动续跑切会话串线、`Autocomplete`/`InlineAssist` 模型缺失异常未捕获导致浮层永久转圈。
5. **待人类裁决并入或拆出的三项边界耦合问题**（默认暂列决策点，不擅自越界改设计）：
   - `P0-2`：全工作区 `AG_EFFECT_PENDING` 永久锁死治理（扩展 `effect_boundary`、收窄阻断域、提供解锁入口）；
   - `P0-5`：恢复协议纠错连续上限（≤ 2 次）与异常循环安全天花板；
   - `P0-6`：`WorkspaceOperation` 禁止单计划混排含初始内容新建与删除，对齐 `content_barrier = false` 与确认卡文案。

## 2. 入口点

- 后端回合入口：`ag_start_turn` / `run_agent_turn`（`src-tauri/src/ag/turn_runtime.rs`）
- 后端工具循环与停放/完成：`run_round_loop` / `park_clarification` / `park_decision_handoff` / `handle_done_round`（`src-tauri/src/ag/turn_tool_loop.rs`）
- 后端单活注册与取消：`register_active_agent_turn` / `finish_cancelled_parked_turn`（`src-tauri/src/ag/turn_control.rs`）
- 后端启动清算与任务裁决：`mark_all_stale_as_interrupted` / `latest_pending_decision_for_session` / `settle_turn`（`src-tauri/src/ag/task.rs`）
- 后端路径边界与快照读取：`resolve_in_workspace`（`src-tauri/src/workspace/mod.rs`）、`AgentReadContext`（`src-tauri/src/ag/blocks.rs`）、`next_read_cursor` / `decode_read_cursor`（`src-tauri/src/ag/tool_exec.rs`）
- 后端提案与回放：`ag_propose_edit_with_effect_boundary`（`src-tauri/src/ag/edit_runtime.rs`）、`route_load_pending_diffs` / `route_get_diff_detail`（`src-tauri/src/de/routes.rs`）
- 后端免读门禁：`current_doc_edit_requires_prior_read` / `propose_edit_targets_only_verified_selection`（`src-tauri/src/ag/prompt_runtime.rs`）
- 前端编排与辅助：`startTurnWithOptions` / `ensureAgentSessionTurns` / `maybeAutoContinueTask`（`src/services/agService.ts`）、`MessageList`（`src/components/ag/MessageList.tsx`）、`openAutocompleteAssist` / `generateInline`（`src/components/ed/Editor.tsx`）

## 3. 相关规则

- `BR-AG-STATE-001`（SM-AG-01 生命周期、唯一终态、取消与澄清/裁决恢复）
- `BR-AG-STATE-002`（SM-AG-02 工具循环与权限守卫）
- `BR-AG-STATE-003`（SM-AG-03 辅助回合静默失败与终态收敛）
- `BR-AG-PERSIST-001`（会话与回合持久化、事件事实重建、重启恢复）
- `BR-AG-DATA-001`（LogicalState 优先、上下文来源与不以 DiskState 覆盖已打开文档）
- `BR-AG-DATA-008` / `BR-SYS-DATA-008`（AgentContextFacts 与选区锚点事实）
- `BR-SYS-STATE-007` / `BR-SYS-STATE-008`（三层隔离、单终态、TaskRun 投影与重启不自动续跑）
- `BR-DE-DATA-001` / `BR-DE-DATA-002`（PendingDiff 与 DiffProjection 载荷完整性）
- `BR-WS-DATA-001` / `X-FORBID-004`（workspace 路径边界防越界）
- 待决边界关联规则（若人类批准同步处置）：`BR-AG-DATA-011` / `BR-WS-STATE-003` / `SM-AG-02`

## 4. 相关链路

- `AG-TURN` → `AG-TOOL` → `DE-DIFF`
- `AG-TURN` → `WS-FS`（路径校验与读取）
- `AG-TURN` → `WS-OPERATION`（决策与重启清算，若并入 P0-2/P0-6）
- `AG-ASSIST` → `ED-EDIT`（仅异常捕获收口，不改 ED 协同逻辑）

## 5. 生产者块

- `BR-AG-OBS-001-API-AG-AG-TURN-018`（等）位于 `src-tauri/src/ag/turn_runtime.rs`
- `BR-SYS-STATE-007-GUARD-AG-AG-TURN-034` 位于 `src-tauri/src/ag/turn_control.rs`
- `BR-WS-DATA-001-GUARD-WS-WS-FS-001` 位于 `src-tauri/src/workspace/mod.rs`
- `BR-AG-DATA-001-GUARD-AG-AG-TOOL-044` 位于 `src-tauri/src/ag/blocks.rs`
- `BR-AG-STATE-002-EFFECT-AG-AG-TOOL-017` 位于 `src-tauri/src/ag/edit_runtime.rs`
- `BR-AG-OBS-001-EFFECT-AG-AG-TURN-035` 位于 `src/services/agService.ts`
- `BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-003` / `BR-AG-STATE-003-RB-AG-AG-ASSIST-002` 位于 `src/components/ed/Editor.tsx`

## 6. 消费者块

- `BR-AG-PERSIST-001-QUERY-AG-AG-TURN-004` 位于 `src-tauri/src/de/routes.rs`
- `BR-AG-UI-001-RB-AG-AG-TURN-014` 位于 `src/components/ag/MessageList.tsx`
- `src-tauri/src/ag/turn_tool_loop.rs`、`src-tauri/src/ag/task.rs`、`src-tauri/src/ag/prompt_runtime.rs`、`src-tauri/src/ag/tool_exec.rs` 内对应 `@GOV` 块

## 7. 路径上的空规则块

- 待实施修改时复核所触及辅助函数是否均为已有 `@GOV` 覆盖或符合 `VALID_EMPTY` / `CALLER_OWNS_RULE`；不新增无解释 `rules: []` 块。

## 8. boundary 假设

- `resolve_in_workspace` 假设工作区内不包含越界符号链接（`src-tauri/src/workspace/mod.rs:6` 标注为未实现债务）：**本次修正该假设，强制执行逐级 symlink 检查与 `canonicalize` 前缀校验**。
- `AgentReadContext` 假设输入路径已与 `open_docs` 字面匹配：**本次修正为统一词法规范化 + 大小写不敏感磁盘文件系统匹配，确保 `LogicalState` 优先不变量不被绕回 `DiskState`**。
- `save_turn_projection` 与 `ag.save_turn` 假设展示缓存可能滞后于 `agent_turn_events`：**本次恢复以 `agent_turn_events` 重建缺损或中断回合的承诺**。

## 9. 运行时假设

- `std::sync::Mutex<Connection>` 不可重入：严禁在持有 `state.db.lock()` 时调用任何接收 `&AppState` 并再次加锁的 `TurnEventEmitter` 方法。
- `ActiveAgentTurn` 执行槽释放必须校验 `effects_in_flight == 0`，停放态转运行态或取消清理不可绕过在途效果检查。

## 10. 疑似不变量破坏

- 若直接修改 `P0-2`（`AG_EFFECT_PENDING` 解锁/降级）、`P0-5`（协议纠错硬上限）或 `P0-6`（禁止新建+删除混排与改确认卡文案），涉及对既有 L2 设计文档（`A-AG-M-T-01` / `A-AG-M-S-01` / `A-WS-M-T-02` / `A-AG-X-L-04 §14.78`）或人类先前期决定的调整，**须在 Scope Lock 确认阶段同时获得人类明确批准并同步设计文档**；纯缺陷修复项（`P0-1/3/4/7/8`）无不变量破坏，均系修复代码对既有不变量的违背。

## 11. 验证计划

- 先以实际 `changed_files` 运行 `npm run test:plan -- --files ...`（预览已确认涉及跨层 Rust + TS，需运行 `npm test`、`npx tsc --noEmit`、`cargo test --manifest-path src-tauri/Cargo.toml`、`npm run governance:audit`）。
- 针对每项修复补充不 mock 真实核心逻辑的回归单测（DB 不重入清理旧 TaskRun、symlink 逃逸拒绝、重启清理 proposed 裁决、Parked cancel + effects_in_flight 并发互斥、StyleOps 持久化回放、选区微改免读 `operations[].blockId`、大小写路径命中 `OpenDocSnapshot`、续行保留前置 `toolCalls`、`completed` 事件重建、`maybeAutoContinueTask` 跨会话隔离、`resolveFor` 抛错不卡死浮层）。
- 最终运行 `npm run test:related -- --files ...`（或因沙箱端口策略限制分列可离线验证与需本机权限的 loopback 用例）与 `npm run governance:audit`、ADUS 刷新（如有文档/标注变化）。

---

## Scope Lock（YES — 2026-11-19 人类回复「确认」，按纯缺陷止血包 P0-1/3/4/7/8 锁定执行）

```yaml
id: AG-AUDIT-P0-STABILITY-01
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
authorization: 2026-11-19 人类对 Scope Lock 确认清单回复「确认」，批准 P0-1/3/4/7/8 止血修复实施（P0-2/P0-5/P0-6 与 P1/P2 留待后续 DESIGN 门禁批次）
scope_reason: 修复全面审计发现的 AG 死锁、安全越界、状态机锁死/泄漏与前后端一致性 P0 缺陷（P0-1/3/4/7/8）。
allowed_files:
  - src-tauri/src/ag/turn_runtime.rs        # P0-1 DB 自死锁修复
  - src-tauri/src/ag/task.rs                # P0-4 重启/Failed 清理 proposed 裁决与状态事件补齐
  - src-tauri/src/ag/turn_control.rs        # P0-4 停放取消 effects_in_flight 检查与释放对齐
  - src-tauri/src/ag/turn_tool_loop.rs      # P0-4 停放/完成取消守卫（及 P0-5 若批准）
  - src-tauri/src/ag/blocks.rs              # P0-7 AgentReadContext 路径与大小写规范化
  - src-tauri/src/ag/tool_exec.rs           # P0-7 cursor 路径规范化（及 P0-2 若批准）
  - src-tauri/src/ag/prompt_runtime.rs      # P0-7 选区免读字段名对齐
  - src-tauri/src/ag/edit_runtime.rs        # P0-7 StyleOps _projection 持久化修复
  - src-tauri/src/de/routes.rs              # P0-7 StyleOps 回放解包与 _projection 隔离
  - src-tauri/src/workspace/mod.rs          # P0-3 resolve_in_workspace symlink 防护
  - src/services/agService.ts               # P0-8 保留 toolCalls、事件重放、自动续跑 sessionId 绑定
  - src/store/agStore.ts                    # P0-8 toolCalls 归属与状态配合
  - src/components/ag/MessageList.tsx       # P0-8 历史 draft 不因旧 executing 卡屏蔽重试
  - src/components/ed/Editor.tsx            # P0-8 M7 resolveFor 异常捕获防浮层卡死
  # 若人类批准同步并入 P0-2 / P0-5 / P0-6，将补充：
  # - src-tauri/src/ag/capability_runtime.rs
  # - src-tauri/src/ag/tool_registry.rs
  # - src-tauri/src/workspace/operation.rs
  # - src-tauri/src/workspace/routes.rs
  # - docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md
  # - docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md
  # - docs/01_modules/WS/A-WS-M-T-02_工作区资源操作技术设计.md
  - .governance/active_scope.json
  - .governance/issues/AG-AUDIT-P0-STABILITY-01.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - governance.config.json
  - docs/00_core/A-CORE-C-P-01_APC.md
```

---

## Task Runtime Report（READY）

```yaml
task_id: AG-AUDIT-P0-STABILITY-01
task_type: CODE_CHANGE
governance_phase: READY
status: READY
changed_files:
  - src-tauri/src/ag/turn_runtime.rs
  - src-tauri/src/ag/task.rs
  - src-tauri/src/ag/turn_control.rs
  - src-tauri/src/ag/turn_tool_loop.rs
  - src-tauri/src/ag/blocks.rs
  - src-tauri/src/ag/tool_exec.rs
  - src-tauri/src/ag/prompt_runtime.rs
  - src-tauri/src/ag/edit_runtime.rs
  - src-tauri/src/de/routes.rs
  - src-tauri/src/workspace/mod.rs
  - src/services/agService.ts
  - src/store/agStore.ts
  - src/components/ag/MessageList.tsx
  - src/components/ed/Editor.tsx
  - .governance/active_scope.json
  - .governance/issues/AG-AUDIT-P0-STABILITY-01.md
fixed_items:
  - P0-1: 解除 turn_runtime::ag_start_turn 中持有 state.db 锁时调用 TurnEventEmitter::record_internal 引发的同线程 Mutex 自死锁，并将 task_superseded 延后至 save_turn(draft)+turn_started 之后发送；同时在 task::interrupt_non_terminal_for_session 补齐被取代任务的 decision_requests(proposed) 取消与 task_status_observed(interrupted) 投影事实。
  - P0-3: 加固 workspace::resolve_in_workspace，逐级拒绝符号链接（含悬空 symlink）并验证最深存在祖先 canonicalize() 前缀位于 workspace canonical root 下。
  - P0-4: 修复 task::mark_all_stale_as_interrupted 与 settle_turn(Failed) 遗留 decision_requests(proposed) 导致会话永久 AG_DECISION_PENDING 的缺陷；latest_pending_decision_for_session 限定 r.status='waiting'；turn_control::finish_cancelled_parked_turn 增加 effects_in_flight == 0 门控；turn_tool_loop 中 park_clarification / park_decision_handoff / handle_done_round 补齐取消守卫与停放失败槽位释放。
  - P0-7: 修复 edit_runtime::StyleOps 将数组当作 object 丢失 _projection 元数据、de::routes::route_list_diff_details 回放 StyleOps 退化且泄露 _projection 至 replace_document.style_ops 的缺陷；对齐 prompt_runtime::propose_edit_targets_only_verified_selection 对 operation=block_ops/operations[].blockId|anchorBlockId 及 style_ops/replace_block 驼峰字段；统一 blocks::AgentReadContext 与 tool_exec 读写游标的路径词法及大小写不敏感文件系统规范化。
  - P0-8: 新增 agStore.clearTurnToolCalls 替换跨回合 clearToolCalls，保留历史/同回合前置工具卡；ensureAgentSessionTurns 对 completed/cancelled/draft 等各状态缺损回合与空 toolSummaries 从 agent_turn_events 重建并修正非活动回合卡态；maybeAutoContinueTask 与流超时续跑锁定来源 workspaceId/sessionId 且标记 internalContinuation；MessageList 避免历史只读 executing 卡阻断 draft 重试；Editor 对 openAutocompleteAssist / generateInline 捕获 modelStore.resolveFor 与请求拒绝异常防浮层卡死。
validation:
  test_plan: passed（覆盖 16 个 changed_files，选择 npm test / npx tsc --noEmit / cargo test / npm run governance:audit）
  tsc_no_emit: passed（0 errors）
  frontend_full_tests: passed（29/29 files, 800/800 tests via npm test）
  rust_full_tests: passed（602/602: binder_lib 593 passed + core_chain 5 passed + sm_broadcast 4 passed; 0 failed; loopback 集成单测经本地端口权限实际执行通过）
  test_governance: passed（29/29 tests + 0 findings / 0 warnings）
  governance_audit: passed（0 findings, 0 warnings）
  live_system_validation: not_run（真实桌面窗口与外部大模型端点对话未在本会话执行；属人工/联调验证阶段）
unresolved_items:
  - 边界耦合与架构演进项仍保持独立未并入本包，待后续经 DESIGN 门禁立项：P0-2（AG_EFFECT_PENDING 全工作区锁死收窄与解锁）、P0-5（协议纠错连续上限与异常循环熔断）、P0-6（WorkspaceOperation 新建含初始内容与删除混排校验及确认文案对齐），以及 P1/P2 架构重构。
  - 真实桌面窗口与实时云网关大模型端到端对话未在本会话运行。
```
