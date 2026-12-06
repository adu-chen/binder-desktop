# Issue Trace · AG-OBS-M0-01 — G2 观测规则升级（BR-AG-OBS-002/003）与 OBS-M0 全栈监控测试日志底座

| 项 | 内容 |
|---|---|
| 状态 | READY（2026-12-06 人类确认选项 A 解除 `SC-04` 并批准归档；Scope 已移入 `.governance/scopes/archive/AG-OBS-M0-01.json`） |
| 任务类型 / 治理阶段 | `CODE_CHANGE` / `DESIGN + IMPLEMENTATION`（G2 规则登记与 M0 生产承接同包闭环，避免 `orphan_rules`） |
| 严重级别 | P1（支撑 `Master Optimization Plan v1.0` 全链路监控与 `Binder-Eval-32` / 全能力回归可观测底座） |
| 发现来源 | 2026-12-06 实证源码审计 + 人类拍板冻结三项工程决策（Track D 生产默认关闭 Opt-in、`--features eval-trace` 隔离压测特征、升级正式 `BR-AG-OBS-002/003` 规则） |
| 影响模块 | AG（`dev_log.rs`、`turn_events.rs`）、ENT（`gateway.rs`）、GW（`cloud/dev-gateway/server.mjs`、`admin_traces.mjs`）、CORE（`scripts/dev_log.mjs`、`scripts/release_macos.mjs`、`src-tauri/Cargo.toml`、`A-AG-M-T-01`、`ADUS`） |
| 人类确认 | **YES**（2026-12-06 人类确认 Scope Lock 并授权登记并行 Scope `AG-EVAL-32-PARALLEL-01`） |

---

## 1. 用户可见 / 工程可观测症状

当前仓库虽已有 `dev_log.rs`（`trace.jsonl` + `model-io.jsonl`）、`turn_events.rs` 内部事件桥接与 `cloud/dev-gateway/server.mjs` 的 `gateway.log`，但在支撑完整 Agent 能力监控与优化方案（M0–M4）验收时存在四处结构性缺口：

1. **规则层缺口**：`A-AG-M-T-01` 仅登记 `BR-AG-OBS-001`（`ProjectReport` 证据派生与日志固定字段），尚未把四轨脱敏隔离、`model-io` 编译期禁入 Release、生产态遥测默认关闭（Opt-in）及全能力审计留痕升级为正式规则与可测试边界；
2. **协议与结构缺口**：`DevLogEnvelope` 缺少 `schemaVersion`、`spanId`/`parentSpanId`、`feTsMs`、`durationMs`、`status`、`errorCode`、`evalRunId`/`evalCaseId` 与 `SpanGuard` RAII 计时器，环形缓冲仅 500 条、文件无大小轮转；`Cargo.toml` 尚无面向非签名 Release 基准压测的默认关闭隔离特征 `eval-trace`（及发布脚本防误编硬门禁）；
3. **白名单静默丢弃与跨端半断裂**：`turn_events.rs::audit_metadata()` 硬编码白名单未包含 `cacheReadTokens`、`cacheWriteTokens`、`hostDiagnostics*`、`loadedSkillIds`、`compactionShrinkRatio`、`pinnedAnchorsCount`、`sideEffectTier`、`policyBranch` 等关键指标；桌面 `ent/gateway.rs` 发出的 `gw.*` 缺少 `gwRequestId`/`attempt`/`purpose`/`evalCaseId` 关联，服务端也未将 `requestId` 通过 `x-binder-request-id` 响应头稳定回传；
4. **CLI 诊断能力不足**：`scripts/dev_log.mjs` 仅支持按回合/错误过滤，缺少单回合全景摘要（`--summary`）、KV-Cache 前缀漂移比对（`--kv-diff`）、桌面+网关跨进程瀑布合并（`--join-gw`）与离线 G1–G5 硬门禁自检（`--check-gates`）。

---

## 2. 入口点

- **规则真源**：`docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md`（登记 `BR-AG-OBS-002`、`BR-AG-OBS-003` 及 `REQ_MAP`）→ `npm run governance:generate` → `docs/00_core/A-CORE-C-R-01_ADUS.md`；
- **桌面双轨日志底座**：`src-tauri/src/ag/dev_log.rs`（`DevLogEnvelope` v2、`DevLogSink` 轮转与 2,000 环形缓冲、`SpanGuard`、脱敏守卫、`eval-trace` 隔离编译门禁）；
- **内部事件脱敏投影**：`src-tauri/src/ag/turn_events.rs::audit_metadata`（白名单扩容，零正文放行）；
- **桌面 ↔ 网关跨进程关联**：`src-tauri/src/ent/gateway.rs`（请求头 `x-binder-attempt` / `x-binder-purpose` / `x-binder-eval-case`，读取响应头 `x-binder-request-id`）↔ `cloud/dev-gateway/server.mjs`（回传 `X-Binder-Request-Id`、`Access-Control-Expose-Headers`、记录 `attempt`/`purpose`/`evalCaseId`）↔ `cloud/dev-gateway/admin_traces.mjs`（白名单透传新安全标量键）；
- **发布门禁守卫**：`src-tauri/Cargo.toml`（声明默认关闭的 `eval-trace = []` feature）+ `scripts/release_macos.mjs`（正式签名打包前强校验 `eval-trace` 未启用）；
- **离线检索与断言工具**：`scripts/dev_log.mjs`（新增 `--summary`、`--kv-diff`、`--join-gw`、`--check-gates`）。

---

## 3. 相关规则

- 既有规则：`BR-AG-OBS-001`（`ProjectReport` 与诊断固定字段）、`BR-AG-STATE-001`（`AgentTurn` 生命周期，本任务只读观测不改状态转移）、`BR-SYS-OBS-002`（IPC 统一错误形状）、`X-FORBID-001`（客户端零密钥）；
- 本包新增登记（同步落生产 `@GOV` 与 `// covers:`）：
  - **`BR-AG-OBS-002`**（`AG-TURN, AG-ACTION-ENGINE, AG-ASSIST` / `OBS`）：四轨观测隔离、强制脱敏白名单、Track B 仅限 `debug_assertions`/`test`、`eval-trace` 默认关闭且禁入正式签名 DMG、生产态 Track D 遥测默认关闭须用户显式 Opt-in；
  - **`BR-AG-OBS-003`**（`AG-TURN, AG-TOOL, AG-ACTION-ENGINE, AG-VISUAL-WORKBENCH` / `OBS`）：全能力审计留痕、跨端 `trace_id` 关联与观测零副作用契约（日志异常隔离、绝不阻断或改写状态机）。

---

## 4. 相关链路

- `AG-TURN`（P1，主责）、`AG-TOOL`（P1）、`AG-ACTION-ENGINE`（P0）、`AG-ASSIST`（P1）、`AG-VISUAL-WORKBENCH`（P0）。

---

## 5. 生产者块

- `[新增 @GOV · BR-AG-OBS-002 / BR-AG-OBS-003]` `src-tauri/src/ag/dev_log.rs`（`track_a_enabled` / `track_b_enabled` 隔离门控、`sanitize_meta_value` 脱敏守卫、`DevLogSink::emit_envelope` 轮转与异常隔离、`SpanGuard`）；
- `[扩展 @GOV · BR-AG-OBS-002 / BR-AG-OBS-003]` `src-tauri/src/ag/turn_events.rs::audit_metadata`（严格白名单扩容，拒绝自由文本与敏感键）；
- `src-tauri/src/ent/gateway.rs`（跨进程关联头发送与 `x-binder-request-id` 回读记录）；
- `cloud/dev-gateway/server.mjs`（`invokeTrace` 解析 `x-binder-attempt`/`x-binder-purpose`/`x-binder-eval-case` 并下发 `X-Binder-Request-Id` 响应头）。

---

## 6. 消费者块

- `scripts/dev_log.mjs`（解析 `DevLogEnvelope` v1/v2 向后兼容，提供 `--summary`、`--kv-diff`、`--join-gw`、`--check-gates`）；
- `cloud/dev-gateway/admin_traces.mjs`（流式解析 `gateway.log` 并通过 `SAFE_STRING_KEYS`/`SAFE_NUMBER_KEYS` 白名单透传 `attempt`/`purpose`）；
- `scripts/release_macos.mjs`（消费 `Cargo.toml` 与发布构建参数，硬拦截 `eval-trace` 进入正式签名 DMG）；
- 现有 `src/components/ag/AgentVerificationPanel.tsx` 与 `src-tauri/src/ag/core/replay.rs`（本次不修改，通过向后兼容 JSON 字段保持零回归）。

---

## 7. 路径上的空规则块

- `scripts/dev_log.mjs`、`scripts/release_macos.mjs` 与 `cloud/dev-gateway/**` 不在前端/Rust `@GOV` 扫描目录内；
- `dev_log.rs` 内部纯格式化/时间/路径辅助函数无业务规则所有权；仅在轨道门控、脱敏过滤与异常隔离入口挂接正式 `@GOV`（引用 `BR-AG-OBS-002` / `BR-AG-OBS-003`），避免对常规 `dev_log::emit` 调用点过度标注。

---

## 8. boundary 假设

- `DevLogEnvelope v2` 新增字段全部为可选（`skip_serializing_if = "Option::is_none"`）或具备默认值，旧版前端 `AgentVerificationPanel` 与旧版 `trace.jsonl` 100% 兼容反序列化；
- `model-io.jsonl` 保持原有行格式兼容，确保 `ag/core/replay.rs::JsonlReplayLlmAdapter` 既有单测零破坏；
- `gateway.rs` 新增请求头均为可选脱敏 ASCII 标识符（`/^[A-Za-z0-9._:-]{1,128}$/`），旧网关或测试桩忽略未知请求头时行为不变；
- `audit_metadata` 白名单只放行固定标量/短枚举/哈希字段，绝不放行自由正文、路径原文或任意嵌套用户对象。

---

## 9. 运行时假设

- `DevLogSink` 文件滚动轮转（16 MiB × 3 份）与环形缓冲扩容（2,000 条）在锁内仅做轻量顺序写；I/O 失败时静默降级，不 panic、不向上抛错；
- `#[cfg(any(debug_assertions, test, feature = "eval-trace"))]` 仅控制 Track A（无正文 `trace.jsonl`），Track B（`model-io.jsonl`）仍严格绑定 `#[cfg(any(debug_assertions, test))]`，即使开启 `eval-trace` 也绝不编译或写出任何明文 Prompt/响应；
- `eval-trace` 在 `src-tauri/Cargo.toml` 中不列入 `default` features；`release_macos.mjs` 在构建计划与环境变量/参数检查阶段对 `eval-trace` 执行 fail-closed 拦截。

---

## 10. 疑似不变量破坏排查

- **绝不破坏**：`SubscriptionGate` 门禁顺序（`X-SEQ-001`）、客户端零密钥（`X-FORBID-001`）、三态文档流与 `Diff Edit`（`X-FORBID-006`）、`SM-AG-01/02/03/04/05` 状态转移、现有 `ag_dev_log_ingest` / `ag_dev_log_snapshot` 命令签名；
- **绝不触碰并行工作树**：当前工作树存在未提交的并行评测套件改动（`src-tauri/src/ag/verification.rs` 与 `evals/binder-eval-32/**`），本 Scope 明确将其列为 `forbidden_files`，零修改、零覆写；
- **TERM 前置门禁（ADP §3.1）**：本次 `@GOV` 仅引用已注册术语（`TERM-AG-001/002/022`、`TERM-CLOUD-002/003`），不引入未注册 `term_ref`（零 `TERM_UNREGISTERED` 风险）。

---

## 11. 验证计划

1. **治理与索引生成**：`npm run governance:generate` → `npm run test:governance` → `npm run governance:audit`（确认 `BR-AG-OBS-002`/`003` 已登记、零 `orphan_rules`、零 `OWNER_MISSING`）；
2. **Rust 单元与不变量测试**（`covers: BR-AG-OBS-002` / `BR-AG-OBS-003`）：
   - `dev_log.rs`：验证 v2 信封字段、16 MiB 轮转、2,000 环形缓冲、`SpanGuard` 耗时闭合、敏感键脱敏剔除、`eval-trace` 隔离与 Track B 门控、写入失败零 panic；
   - `turn_events.rs`：验证扩容白名单放行安全优化指标且拒绝 `prompt`/`content`/`apiKey`/`authorization` 与超长非标识字符串；
   - `ent/gateway.rs`：验证 `x-binder-attempt` / `x-binder-purpose` 请求头发送与 `x-binder-request-id` 响应头读取；
3. **网关与脚本测试**：
   - `node --test cloud/dev-gateway/admin_traces.test.mjs`（验证 `attempt`/`purpose` 安全透传与敏感字段拒绝）；
   - `node --test scripts/release_macos.test.mjs`（验证正式签名构建阻断 `eval-trace` feature）；
   - `scripts/dev_log.mjs` 针对构造的 v2 `trace.jsonl` + `model-io.jsonl` + `gateway.log` 夹具实测 `--summary`、`--kv-diff`、`--join-gw`、`--check-gates` 正反用例；
4. **影响回归**：按 `ADP §5` 运行 `npm run test:plan -- --files <changed_files>` 与 `npm run test:related -- --files <changed_files>`（注意改动 `src-tauri/Cargo.toml` 将自动触发 Rust 全量测试回归）。

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 同步登记 BR-AG-OBS-002/003 正式观测规则并落地 OBS-M0 全栈监控测试日志底座（v2 信封、白名单扩容、跨端关联头、eval-trace 发布守卫、dev_log CLI 诊断命令），与并行 evals/binder-eval-32 改动零重叠。
allowed_files:
  - .governance/issues/AG-OBS-M0-01.md # 本 Issue Trace
  - .governance/scopes/AG-OBS-M0-01.json # 本任务 Scope Lock
  - .governance/scopes/AG-EVAL-32-PARALLEL-01.json # 并行 Binder-Eval-32 工作树隔离归属 Scope
  - .governance/active_scope.json # 指针文件（激活与归档复位）
  - docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md # 登记 BR-AG-OBS-002/003 与 REQ_MAP
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 自动刷新
  - src-tauri/Cargo.toml # 声明默认关闭隔离 feature eval-trace
  - src-tauri/src/ag/dev_log.rs # DevLogEnvelope v2、SpanGuard、脱敏、轮转、eval-trace 门控、@GOV 与单测
  - src-tauri/src/ag/turn_events.rs # audit_metadata 白名单扩容、@GOV 与单测
  - src-tauri/src/ent/gateway.rs # 跨进程关联请求/响应头与单测
  - cloud/dev-gateway/server.mjs # 解析关联头并回传 X-Binder-Request-Id
  - cloud/dev-gateway/admin_traces.mjs # 白名单透传 attempt / purpose / evalCaseId
  - cloud/dev-gateway/admin_traces.test.mjs # 网关 Trace 关联字段单测
  - scripts/dev_log.mjs # 新增 --summary / --kv-diff / --join-gw / --check-gates
  - scripts/release_macos.mjs # 正式签名构建禁携 eval-trace 硬门禁
  - scripts/release_macos.test.mjs # eval-trace 拦截单测
forbidden_files:
  - ADU.md # 治理控制文档禁改
  - ADP.md # 治理控制文档禁改
  - AGENTS.md # 治理控制文档禁改
  - CLAUDE.md # 治理控制文档禁改
  - governance.config.json # 治理配置禁改
  - docs/00_core/A-CORE-C-P-01_APC.md # 宪章禁改
  - .governance/test-governance.json # M0 不新增可执行文件，不改注册表
  - src/** # 前端 feDevLog / 面板属 OBS-M2/M4，本包不改
  - src-tauri/src/de/** # 不改 Diff Edit 业务状态机
  - src-tauri/src/workspace/** # 不改工作区业务状态机
  - src-tauri/src/doc/** # 不改文档引擎
  - package-lock.json # 不改依赖锁
```

> **并行工作树风险提示（ADP §3.1 `WORKTREE_CHANGE_UNOWNED` 门禁）**：当前工作树已存在未提交的并行改动（`src-tauri/src/ag/verification.rs` 与 `evals/binder-eval-32/**`）。已按人类确认登记并行 Scope `AG-EVAL-32-PARALLEL-01`（`parallel_scope_ids: ["AG-EVAL-32-PARALLEL-01"]`），`npm run governance:audit` 的 `WORKTREE_CHANGE_UNOWNED` 门禁已通过。

---

## 12. 实施与验证记录（2026-12-06）

### 自动化测试与治理审计结果
- `npm run governance:generate`：**passed**（`ADUS` 已更新：`@GOV 块 755`、`规则标注 141`、`测试资产 204`、`测试用例 2042`，`BR-AG-OBS-002`/`BR-AG-OBS-003` 已注册并绑定生产 `@GOV` 与 `// covers:`）。
- `npm run governance:audit`：**passed**（exit 0；`orphan_rules: 0`、`WORKTREE_CHANGE_UNOWNED: 0`、`test_governance: passed`、`product_capability: passed`）。
- `node scripts/test_governance.mjs audit`：**passed**（0 findings, 0 warnings）。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（开启回环套接字）：**passed（885 passed; 0 failed）**，含 `ag::dev_log::tests`（5/5）、`ag::turn_events::tests::audit_metadata_preserves_obs_m0_metrics_and_strips_content_or_secrets`（1/1）、`ent::gateway::prod_auth_tests::gateway_sends_correlation_headers_and_observes_request_id`（1/1）。
- `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`：**passed（7 passed; 0 failed）**。
- `cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`：**passed（exit 0）**。
- `cargo test --manifest-path src-tauri/Cargo.toml --features eval-trace --lib ag::dev_log::tests`：**passed（5 passed; 0 failed）**。
- `node --test cloud/dev-gateway/admin_traces.test.mjs`：**passed（9/9）**。
- `node --test scripts/release_macos.test.mjs`：**passed（25/25）**。
- `scripts/dev_log.mjs` 构造夹具离线验证（`--check-gaps` / `--summary` / `--kv-diff` / `--join-gw` / `--check-gates` 正反用例）：**passed**。
- AI 语义审计（ADU §5.7，覆盖 `BR-AG-OBS-002-GUARD-AG-AG-TURN-104`、`BR-AG-OBS-002/003-EFFECT-AG-AG-TURN-105`、`BR-AG-OBS-002/003-GUARD-AG-AG-TURN-106`）：**passed（0 术语漂移发现）**。

### 阻断项（`SC-04 VALIDATION_BLOCKED` — 均属范围外既有/并行基线漂移）
- `npm run test:related -- --files <changed_files>` 升级执行 `npm test`：**failed**（`8 failed | 45 passed (53)`，`9 failed | 1184 passed (1193)`），失败全部位于未触碰的并行/既有文件：
  1. `evals/binder-eval-32/scorers/scorers.test.mjs`（并行 `node:test` 套件被 Vitest 收集报 `No test suite found`）；
  2. `scripts/test_governance.test.mjs:220`（ED 前端测试数 `571 vs 570`，源自前序提交 `7de3ab96` 未同步更新硬编码基线断言；同因导致 `npm run test:governance` 中 Vitest 段 29/30 失败）；
  3. `src/services/agRuntime.test.ts:3791`、`src/services/edProjection.test.ts:101`、`src/services/workspaceRuntime.test.ts:204`、`src/components/ed/EditorControls.test.tsx:1654,2740`、`src/components/ed/EditorCore.test.tsx:942,1020`、`src/components/ed/extensions/EditorExtensions.test.ts:3286`（均为既有前端漂移，`AG-OBS-M0-01` 未改动 `src/**`）。
- `cargo test --manifest-path src-tauri/Cargo.toml` 中 `tests/core_chain.rs`：**5 passed / 1 failed**（`pptx_review_rounds_and_restart_follow_workspace_lifecycle` 因本地缺失 `pptx-preview-samples/商务汇报.pptx` 报 `Os { code: 2, kind: NotFound }`）。

### 系统/手工验证状态（与自动化证据分离）
- **未验证（待后续真实环境验收）**：真实 `--release --features eval-trace` 二进制运行时零 Track B 落盘验证、真实 macOS 签名打包链路对 `eval-trace` 的端到端拦截、桌面客户端 + `dev-gateway` 真实会话流联调 `dev_log.mjs --join-gw --check-gates`。

---

## 13. SC-04 解除与归档记录（2026-12-06）

- **解除裁决**：人类于 2026-12-06 选择**选项 A**，确认上述 `npm test`（8 文件/9 用例）与 `tests/core_chain.rs:234` 失败均属当前 Scope 范围外既有/并行基线漂移，接受该基线风险以解除 `SC-04 VALIDATION_BLOCKED`，批准 `AG-OBS-M0-01` 置为 `READY` 并归档。
- **归档动作**：Scope 文件已移入 `.governance/scopes/archive/AG-OBS-M0-01.json`（补 `_archived_at: "2026-12-06"`），临时并行占位 `.governance/scopes/AG-EVAL-32-PARALLEL-01.json` 已清理，`.governance/active_scope.json` 已复位为空闲态（`active_scope_id: null`、`parallel_scope_ids: []`），归档后 `npm run scope:show` 与 `npm run governance:audit` 已复验通过。
