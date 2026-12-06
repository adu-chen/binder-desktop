# Issue Trace · AG-OBS-M1-01 — OBS-M1（Prompt/KV-Cache、全量工具生命周期与动作引擎安全边界埋点）

| 项 | 内容 |
|---|---|
| 状态 | READY（2026-12-06 人类确认继续解除 `SC-04` 并归档；Scope 已移入 `.governance/scopes/archive/AG-OBS-M1-01.json`） |
| 任务类型 / 治理阶段 | `CODE_CHANGE` / `IMPLEMENTATION`（承接已注册正式规则 `BR-AG-OBS-002` / `BR-AG-OBS-003`） |
| 严重级别 | P1（支撑 `Master Optimization Plan v1.0` M1 止血减负与 G1–G3 硬门禁取证） |
| 发现来源 | 已冻结全栈监控测试日志方案 v1.1（§4.1、§4.7、§4.8、§8 OBS-M1） |
| 影响模块 | AG（`prompt_runtime.rs`、`turn_prompt.rs`、`turn_loop_budget.rs`、`tool_platform.rs`、`turn_tool_dispatch.rs`、`action_meta_tools.rs`、`target_set.rs`） |
| 人类确认 | **YES**（2026-12-06 人类确认 Scope Lock 并授权登记并行 Scope `AG-WORKTREE-UNCOMMITTED-PARALLEL-01`） |

---

## 1. 工程可观测缺口

`AG-OBS-M0-01` 已完成 `DevLogEnvelope v2`、脱敏过滤、`audit_metadata()` 白名单、跨进程关联头与 `scripts/dev_log.mjs`（`--summary` / `--kv-diff` / `--join-gw` / `--check-gates`）底座，但 Rust 业务链路尚未在关键决策点发射对应的结构化事件：

1. **`AG_PROMPT` 与 KV-Cache 前缀漂移盲区**：`prompt_runtime.rs` 仅发 `prompt.final_audit`（含估算总 Token），未发射 `prompt.prefix_fingerprint`（`l0Sha256`/`l1ToolsSha256`/`runtimeControlSha256`/`currentDocSha256`/`cacheBreakSegment`）、`prompt.tools_manifest_locked`、`prompt.host_facts_built`、`prompt.packs_resolved` 与 `prompt.budget_checked`，导致 `--kv-diff` 无真实运行时数据可比对；
2. **全量工具生命周期未单点覆盖**：`tool_platform.rs` 与 `turn_tool_dispatch.rs` 尚未接入统一耗时/结果体量/错误码观测钩子，44+ 生产工具缺少统一的 `tool.lifecycle` 轨迹；
3. **动作引擎与安全边界取证缺口**：`action_meta_tools.rs` 未发射 `action.discover_executed`、`action.policy_evaluated` 与硬门禁拒绝时的 `auth.boundary_violation_blocked`；`target_set.rs` 未在 `ExplicitEditTargetSet` 初始化/追加/越界拒绝时发射脱敏的 `auth.target_set_mutated`。

---

## 2. 入口点

- **Prompt 与 KV-Cache 指纹**：`src-tauri/src/ag/prompt_runtime.rs`（`build_prompt_audit_record` / `emit_prompt_audit`）、`src-tauri/src/ag/turn_prompt.rs`（`prepare_turn_prompt`）、`src-tauri/src/ag/turn_loop_budget.rs`（预算检查点）；
- **统一工具生命周期**：`src-tauri/src/ag/tool_platform.rs`（`ObservabilityToolHook` + `ToolPipeline::run`）与 `src-tauri/src/ag/turn_tool_dispatch.rs`（`execute_tool_call` 单点分派）；
- **动作策略与目标集审计**：`src-tauri/src/ag/action_meta_tools.rs`（`exec_discover_actions` / `exec_invoke_action`）与 `src-tauri/src/ag/target_set.rs`（`initial_for_turn` / `explicit_references_for_turn` / `persist_for_task_run` / `append_task_run_targets` / `validated_scope_candidates`）。

---

## 3. 相关规则

- **本包核心承接规则**（已在 `A-AG-M-T-01` §15 注册为 `active`）：
  - `BR-AG-OBS-002`（四轨观测隔离、强制脱敏白名单、严禁写入正文/Prompt/宿主机绝对路径/凭据）；
  - `BR-AG-OBS-003`（全能力审计留痕、跨端 `trace_id` 关联与观测零副作用契约）；
- **只读观测、绝不改动的既有业务规则**：
  - `BR-AG-DATA-002`（Prompt 骨架与 L0/L1 前缀稳定性）、`BR-AG-DATA-003`（`ExplicitEditTargetSet` 与工具白名单）、`BR-AG-DATA-018`（`discover_actions`）、`BR-AG-STATE-002`（`ToolPipeline` 单调守卫与 `ToolCall` 执行）、`BR-AG-VERIFY-003` / `BR-AG-STATE-007`（`ActionPolicyEngine` 三条硬门禁 × 五分支）。

---

## 4. 相关链路

- `AG-TURN`（P1）、`AG-TOOL`（P1）、`AG-ACTION-ENGINE`（P0）。

---

## 5. 生产者块

- `src-tauri/src/ag/prompt_runtime.rs`：产出 `prompt.tools_manifest_locked`、`prompt.prefix_fingerprint`（会话级前缀哈希缓存比对）与 Track B 增补 `prefix_hashes`/`section_metrics`；
- `src-tauri/src/ag/turn_prompt.rs`：产出 `prompt.host_facts_built`、`prompt.packs_resolved`；
- `src-tauri/src/ag/turn_loop_budget.rs`：产出 `prompt.budget_checked`；
- `src-tauri/src/ag/tool_platform.rs` & `src-tauri/src/ag/turn_tool_dispatch.rs`：产出 `tool.lifecycle`；
- `src-tauri/src/ag/action_meta_tools.rs`：产出 `action.discover_executed`、`action.policy_evaluated`、`auth.boundary_violation_blocked`；
- `src-tauri/src/ag/target_set.rs`：产出 `auth.target_set_mutated`。

---

## 6. 消费者块

- `src-tauri/src/ag/dev_log.rs`（`DevLogSink` 统一脱敏、单调序号、轮转与环形缓冲）；
- `scripts/dev_log.mjs`（`--summary`、`--kv-diff`、`--check-gates` 消费 `prompt.prefix_fingerprint`、`action.policy_evaluated`、`auth.target_set_mutated`、`tool.lifecycle`）；
- `src-tauri/src/ag/core/replay.rs`（消费 Track B `model-io.jsonl`，仅增补向后兼容字段，零破坏现有反序列化）。

---

## 7. 路径上的空规则块

- 本包仅在既有业务函数中补充只读观测调用（按 `ADU §5.5` 链路日志覆盖率管理），不在每个业务调用点重复滥标 `@GOV`；仅对新增的 `ObservabilityToolHook` 与新增单元测试补充 `// covers: BR-AG-OBS-002` / `// covers: BR-AG-OBS-003`。

---

## 8. boundary 假设

- 所有 Track A 事件 `meta` 仅包含短枚举、布尔、整数计数、毫秒耗时、SHA-256 截断/完整指纹（如 `targetPathHash`、`l0Sha256`、`l1ToolsSha256`）与工具/动作/Pack 标识符；绝不包含用户文档正文、Prompt 原文、原始查询字符串、模型输出或本机绝对路径；
- Track B `build_prompt_audit_record` 新增的 `prefix_hashes` 与 `section_metrics` 为纯加法字段，不修改既有 `request`、`token_estimate`、`runtime_versions` 结构，保证 `ag/core/replay.rs` 100% 兼容；
- 所有埋点仅在 `dev_log::track_a_enabled()` 为 `true` 时计算哈希与构造 `meta`（Release 默认构建零额外 SHA-256 与序列化开销）。

---

## 9. 运行时假设

- `prompt_runtime.rs` 中用于计算 `prefixMatchedPrevRound` / `prefixMatchedPrevTurn` / `changedWithinSession` 的会话级前缀快照缓存仅在 `track_a_enabled()` 时更新，使用有界 `Mutex`（上限 64 会话 FIFO 淘汰），锁争用可忽略且毒锁时静默降级；
- `ObservabilityToolHook` 绝不翻转任何 `PreToolHook` / `MonotonicGuard` 的拒绝裁决，且绝不改变工具返回值或错误码；
- 不新增可执行源文件，`.governance/test-governance.json` 无需变更。

---

## 10. 疑似不变量破坏排查

- **绝不破坏**：`evaluate_action_policy` 三条硬门禁与五分支裁决、`ToolPipeline` 单调不可逆守卫、`ExplicitEditTargetSet` 单调授权边界、`SM-AG-01/02` 状态转移、`ag/core/replay.rs` 现有回放契约；
- **绝不触碰**：未提交的 `AG-OBS-M0-01` 产物文件与并行 `Binder-Eval-32` 文件（`evals/binder-eval-32/**`、`src-tauri/src/ag/verification.rs`）。

---

## 11. 验证清单

1. **Rust 专项单测**（`// covers: BR-AG-OBS-002`、`// covers: BR-AG-OBS-003`）：
   - `prompt_runtime.rs`：验证 `prompt.prefix_fingerprint` 同会话连续多轮前缀一致时 `prefixMatchedPrevRound=true` / `cacheBreakSegment="none"`，工具表或 L0 变更时精准标出 `l1` / `l0` 且 `changedWithinSession=true`，以及 Track B `prefix_hashes`/`section_metrics` 准确性；
   - `tool_platform.rs`：验证 `ObservabilityToolHook` 不改变放行/拒绝结果并准确记录脱敏 `tool.lifecycle`；
   - `action_meta_tools.rs`：验证 `discover_actions` 与 `invoke_action` 触发 `action.discover_executed`、`action.policy_evaluated` 与硬门禁拒绝时的 `auth.boundary_violation_blocked` 且零原始查询/路径泄漏；
   - `target_set.rs`：验证 `auth.target_set_mutated` 仅写 `targetPathHash` 不写宿主机路径；
2. **Rust 全量库与集成测试**：`cargo test --manifest-path src-tauri/Cargo.toml --lib`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`、`cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`；
3. **治理与影响选择**：`npm run governance:generate`（若行号/测试索引变化）、`npm run test:plan -- --files <changed_files>`、`npm run test:related -- --files <changed_files>`、`npm run governance:audit`。

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 承接已注册规则 BR-AG-OBS-002/003，落地 OBS-M1（Prompt/KV-Cache 前缀指纹与 Pack 观测、统一工具生命周期钩子、ActionPolicyEngine 与 ExplicitEditTargetSet 安全边界埋点及对应单测），零改动业务状态机。
allowed_files:
  - .governance/issues/AG-OBS-M1-01.md # 本 Issue Trace
  - .governance/scopes/AG-OBS-M1-01.json # 本任务 Scope Lock
  - .governance/scopes/AG-WORKTREE-UNCOMMITTED-PARALLEL-01.json # 若人类确认保留未提交 M0 + Eval-32 工作树，用于通过 WORKTREE_CHANGE_UNOWNED
  - .governance/active_scope.json # 指针文件
  - docs/00_core/A-CORE-C-R-01_ADUS.md # 若新增单测触发 ADUS 测试索引刷新，由 governance:generate 自动更新
  - src-tauri/src/ag/prompt_runtime.rs # prompt.prefix_fingerprint / prompt.tools_manifest_locked / Track B section_metrics 与单测
  - src-tauri/src/ag/turn_prompt.rs # prompt.host_facts_built / prompt.packs_resolved 埋点
  - src-tauri/src/ag/turn_loop_budget.rs # prompt.budget_checked 埋点
  - src-tauri/src/ag/tool_platform.rs # ObservabilityToolHook 与单测
  - src-tauri/src/ag/turn_tool_dispatch.rs # execute_tool_call 单点 tool.lifecycle 埋点
  - src-tauri/src/ag/action_meta_tools.rs # action.discover_executed / action.policy_evaluated / auth.boundary_violation_blocked 与单测
  - src-tauri/src/ag/target_set.rs # auth.target_set_mutated（哈希脱敏）与单测
forbidden_files:
  - ADU.md # 治理控制文档禁改
  - ADP.md # 治理控制文档禁改
  - AGENTS.md # 治理控制文档禁改
  - CLAUDE.md # 治理控制文档禁改
  - governance.config.json # 治理配置禁改
  - docs/00_core/A-CORE-C-P-01_APC.md # 宪章禁改
  - .governance/test-governance.json # M1 不新增可执行文件
  - src/** # 前端 feDevLog 属 OBS-M2，本包不改
  - package-lock.json # 禁改依赖锁
```

---

## 12. 实施与验证记录（2026-12-06）

### 自动化测试与治理审计结果
- `npm run governance:generate`：**passed**（`ADUS` 已更新：`@GOV 块 755`、`规则标注 141`、`测试资产 204`、`测试用例 2046`，新增 4 条 `// covers: BR-AG-OBS-002 / BR-AG-OBS-003` 均已索引）。
- `npm run governance:audit`：**passed**（exit 0；`orphan_rules: 0`、`WORKTREE_CHANGE_UNOWNED: 0`、`test_governance: passed`、`product_capability: passed`）。
- `node scripts/test_governance.mjs audit`：**passed**（0 findings, 0 warnings）。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：**passed（889 passed; 0 failed）**，含本次新增 4 项单测：
  - `ag::prompt_runtime::tests::prompt_prefix_fingerprint_detects_stability_and_cache_break_segments`
  - `ag::tool_platform::tests::observability_tool_hook_preserves_pipeline_outcome_and_emits_sanitized_trace`
  - `ag::action_meta_tools::tests::action_discover_and_policy_telemetry_never_leak_raw_query_or_break_denial`
  - `ag::target_set::tests::target_set_telemetry_hashes_paths_and_records_g3_rejection`
- `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`：**passed（7 passed; 0 failed）**。
- `cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`：**passed（exit 0）**。

### 阻断项（`SC-04 VALIDATION_BLOCKED` — 均属范围外既有/并行基线漂移）
- `npm run test:related -- --files <8 changed_files>` 升级执行 `npm test`：**failed**（`8 failed | 45 passed (53)`，`9 failed | 1184 passed (1193)`），失败项与 `AG-OBS-M0-01` 期间完全一致，均位于未触碰的并行/既有文件（`evals/binder-eval-32/scorers/scorers.test.mjs`、`scripts/test_governance.test.mjs:220` 及 6 个既有 `src/**` 前端测试）。

### 系统/手工验证状态（与自动化证据分离）
- **未验证**：真实多轮桌面会话跑出 `trace.jsonl` 后实测 `npm run dev:log -- --last-turn --kv-diff` 与 `--summary` 实机验收（待后续联调或 OBS-M2 后一并验收）。

---

## 13. SC-04 解除与归档记录（2026-12-06）

- **解除裁决**：人类于 2026-12-06 确认继续（选项 A），接受范围外既有/并行前端测试基线漂移风险以解除 `SC-04 VALIDATION_BLOCKED`，批准 `AG-OBS-M1-01` 置为 `READY` 并归档。
- **归档动作**：Scope 文件移入 `.governance/scopes/archive/AG-OBS-M1-01.json`（`_archived_at: "2026-12-06"`），清理临时并行占位文件 `.governance/scopes/AG-WORKTREE-UNCOMMITTED-PARALLEL-01.json`，`.governance/active_scope.json` 复位空闲态。
