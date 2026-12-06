# Issue Trace · AG-OBS-FIX-01 — 修复 F7 全栈可观测性与 `dev_log.mjs` 指标失真及关联断裂

| 项 | 内容 |
|---|---|
| 状态 | READY（2026-12-06 F7 全部 7 项观测与统计缺陷已修复，906/906 Rust 单测、7/7 `sm_broadcast`、44/44 网关单测、`eval-trace` 编译与 `governance:audit` 全部通过） |
| 任务类型 / 治理阶段 | `CODE_CHANGE` / `IMPLEMENTATION`（承接正式规则 `BR-AG-OBS-002` / `BR-AG-OBS-003`） |
| 严重级别 | P2（观测与测试日志基建 `OBS` 缺陷修复，零改动 Agent 业务逻辑） |
| 发现来源 | F7 实测审计报告（缓存命中率翻倍、工具计数 3x 膨胀、`ui_capture_visual`/`ui_audit_layout` 耗时 0ms 与 `proposedDiff` 误标、25 条事件 `traceId: null`、`--kv-diff points=0`、`gwRequestId` 缺失、L2 压缩 `roundIndex` 混淆） |
| 影响模块 | AG（`dev_log.rs`、`prompt_runtime.rs`、`turn_runtime.rs`、`turn_loop_provider.rs`、`turn_loop_batch.rs`、`turn_tool_dispatch.rs`）、GW（`cloud/dev-gateway/server.mjs`）、Scripts（`scripts/dev_log.mjs`） |
| 人类确认 | **YES**（2026-12-06 人类明确指令「修复」） |

---

## 1. 根因清单（已代码核实）

1. **`dev_log.mjs` Token 双算（170.2%）**：`buildTurnSummary` 无差别累加 `provider_usage_observed` 与 `meter.anchored`；
2. **`dev_log.mjs` 工具计数 3x 膨胀（63 vs 21）**：未过滤 `tool.lifecycle` 的 `phase === "finish"` 且与 `turn_event.tool_result` 叠加；
3. **`turn_tool_dispatch.rs` `proposedDiff` 误标与异步工具 `durationMs=0`**：`outcome.proposed_diff` 误继承回合累计 `facts.proposed_diff`；`ui_capture_visual` / `ui_audit_layout` 等预执行异步工具耗时未计入 `tool.lifecycle(finish)`；
4. **`traceId: null` 与 `avgDuration` 失真**：6 个底层纯函数埋点传 `None`；`dev_log.mjs` 对整文件首尾 `tsMs` 相减导致跨回合耗时膨胀；
5. **`--kv-diff` `points=0`**：`prompt.prefix_fingerprint` 仅在 `BINDER_PROMPT_AUDIT` 开启时才在 `Drop` 中触发，未在常规 Track A 每轮请求前发射；
6. **`gwRequestId` 在非 200 分支缺失**：`server.mjs` 仅在 200 SSE `writeHead` 写入 `X-Binder-Request-Id`；
7. **`--summary` `status=n/a` / `skills=[]` 与 L2 压缩 `roundIndex` 混淆**：终态事件名/顶层 `status` 兼容不足、未按 `purpose="compaction"` 区分主调用。

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 修复 F7 全栈可观测性与 dev_log.mjs 指标失真及关联断裂（纯 OBS 基建修复，零改动业务逻辑）。
allowed_files:
  - .governance/issues/AG-OBS-FIX-01.md
  - .governance/scopes/AG-OBS-FIX-01.json
  - .governance/active_scope.json
  - src-tauri/src/ag/dev_log.rs
  - src-tauri/src/ag/prompt_runtime.rs
  - src-tauri/src/ag/turn_runtime.rs
  - src-tauri/src/ag/turn_tool_loop.rs
  - src-tauri/src/ag/turn_loop_provider.rs
  - src-tauri/src/ag/turn_loop_batch.rs
  - src-tauri/src/ag/turn_tool_dispatch.rs
  - cloud/dev-gateway/server.mjs
  - scripts/dev_log.mjs
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - governance.config.json
  - docs/00_core/A-CORE-C-P-01_APC.md
  - package-lock.json
```
