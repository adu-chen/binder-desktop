# Issue Trace · AG-OBS-M4-01 — OBS-M4（Track D 默认关闭 Strict Opt-in 遥测、桌面观测面板、Admin Portal 聚合与 CLI `--eval-report`）

| 项 | 内容 |
|---|---|
| 状态 | READY（2026-12-06 人类确认选项 A 豁免范围外 `SC-04` 阻断并归档；OBS-M0 → OBS-M4 全栈监控测试日志工程收官） |
| 任务类型 / 治理阶段 | `CODE_CHANGE` / `IMPLEMENTATION`（承接正式规则 `BR-AG-OBS-002` / `BR-AG-OBS-003`） |
| 严重级别 | P2（收官阶段：补齐 Track D 生产态默认关闭遥测、桌面观测面板、云端 Admin Portal 聚合视图与多模型 `--eval-report`） |
| 发现来源 | 已冻结全栈监控测试日志方案 v1.1（§7.4、§7.5、§8 OBS-M4、§10.2 决策 #1） |
| 影响模块 | ENT（`ent/telemetry.rs`、`ent/mod.rs`、`ent/commands.rs`、`lib.rs`）、AG（`AgentVerificationPanel.tsx`）、SYS/Settings（`SettingsPlaceholders.tsx`）、Cloud Admin Portal（`TracesPage.tsx`、`TelemetryPage.tsx`）、Scripts（`scripts/dev_log.mjs`） |
| 人类确认 | **YES**（2026-12-06 人类确认 Scope Lock） |

---

## 1. 工程可观测缺口

M0–M3 已完成全栈 12 个能力域的本地双轨埋点与网关关联头，尚余 4 项收官能力未落地：

1. **Track D 客户端 Strict Opt-in 遥测**：客户端尚无 `ent/telemetry.rs` 与设置页开关，无法在用户显式 Opt-in 后向 `POST /telemetry/events` 发送脱敏聚合事件（生产态必须严格默认关闭，未显式开启零网络请求）；
2. **桌面观测面板升级**：`AgentVerificationPanel.tsx` 仍停留在旧的 6 层过滤列表，缺少 14 层完整过滤、`traceId` 下拉、顶部实时 KPI 条与一键复制脱敏摘要；
3. **Admin Portal 聚合视图**：`TracesPage.tsx` 缺少按 `turnId` 折叠聚合多步模型调用的视图，`TelemetryPage.tsx` 缺少 Agent 专项事件快捷筛选；
4. **CLI `--eval-report`**：`scripts/dev_log.mjs` 尚不支持对评测运行目录聚合多维指标与基线对比。

---

## 2. 入口点

- Rust 后端：`src-tauri/src/ent/telemetry.rs`（新增）、`src-tauri/src/ent/mod.rs`、`src-tauri/src/ent/commands.rs`、`src-tauri/src/lib.rs`；
- 桌面端 UI：`src/components/settings/SettingsPlaceholders.tsx`（`WorkspaceSystemSettingsView`）、`src/components/ag/AgentVerificationPanel.tsx`；
- 云端 Admin Portal：`cloud/admin-portal/src/pages/TracesPage.tsx`、`cloud/admin-portal/src/pages/TelemetryPage.tsx`；
- 诊断 CLI：`scripts/dev_log.mjs`；
- 治理注册表与派生索引：`.governance/test-governance.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`。

---

## 3. 相关规则

- 核心承接：`BR-AG-OBS-002`（Strict Opt-in 默认关闭、强制脱敏白名单、断网静默降级、严禁外泄正文/密钥/宿主机路径）、`BR-AG-OBS-003`（零副作用隔离与跨端观测）；
- 只读消费既有边界：`BR-AG-UI-001`（`AgentVerificationPanel` 只读开发验证面板）、`BR-ENT-DATA-002`。

---

## 4. 相关链路

- `AG-TURN`（P1）、`CLOUD-GATE`（P1）。

---

## 5. 生产者块

- `src-tauri/src/ent/telemetry.rs`：带 `@GOV`（`BR-AG-OBS-002`）的 Opt-in 闸门、脱敏白名单与异步上报器 + `// covers: BR-AG-OBS-002` 单元测试。

---

## 6. 消费者块

- `cloud/dev-gateway/server.mjs`（`POST /telemetry/events`）、`cloud/admin-portal/src/pages/{TracesPage,TelemetryPage}.tsx`、`src/components/ag/AgentVerificationPanel.tsx`、`scripts/dev_log.mjs`。

---

## 7. 路径上的空规则块

- UI 展示组件与 CLI 聚合函数不滥标 `@GOV`，仅在 `ent/telemetry.rs` 边界函数标注 `@GOV`。

---

## 8. boundary 假设

- `ent/telemetry.rs` 默认 `enabled = false`；未显式调用 `set_opt_in(true)` 前绝不发起任何 HTTP 请求；
- 所有上报事件经 `sanitize_telemetry_event` 强制脱敏（仅放行白名单标量与计数字段，剔除 `prompt`/`content`/`text`/`token`/`secret`/`authorization` 与宿主机绝对路径）；
- 上报超时或断网静默丢弃，绝不向业务调用方抛错或阻塞主流程。

---

## 9. 运行时假设

- `src-tauri/src/ent/telemetry.rs` 新增可执行源码同步登记至 `.governance/test-governance.json` 的 `ENT.source_globs`，确保 `unmapped_executable_sources == 0`；
- 所有改动与并行会话 `AG-OPT-M1-01` 涉及文件 100% 物理隔离（零重叠）。

---

## 10. 疑似不变量破坏排查

- 不改变任何 Agent 业务规则、模型路由、Prompt 装配或网关鉴权逻辑；纯可观测与遥测工程收官。

---

## 11. 验证清单

1. **Rust 单测与特性编译**：`cargo test --manifest-path src-tauri/Cargo.toml --lib ent::telemetry`、`cargo test --manifest-path src-tauri/Cargo.toml --lib`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`、`cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`；
2. **前端与 Admin Portal 类型检查与单测**：`npx tsc --noEmit`、`npx vitest run src/components/settings/SettingsModal.test.tsx`、`cd cloud/admin-portal && npx tsc --noEmit && npm test`；
3. **CLI `--eval-report` 验证**：对示例/测试 trace 目录运行 `node scripts/dev_log.mjs --eval-report ...`；
4. **治理与测试注册表**：`npm run governance:generate`、`npm run test:plan -- --files <changed_files>`、`npm run test:related -- --files <changed_files>`、`npm run governance:audit`。

---

## 12. 实施与验证记录（2026-12-06）

### 实际修改文件（全部在 Scope 内，零改动 Agent 业务逻辑）
1. `src-tauri/src/ent/telemetry.rs`（新增）：Track D 生产态默认关闭（`OPT_IN_STATE = false`）Strict Opt-in 脱敏遥测，`sanitize_telemetry_event`（`@GOV` `BR-AG-OBS-002-GUARD-ENT-CLOUD-GATE-111`）与 `emit_event_if_opted_in`（`@GOV` `BR-AG-OBS-002/003-EFFECT-ENT-CLOUD-GATE-112`），断网静默降级，附 3 项 `// covers: BR-AG-OBS-002/003` 单测；
2. `src-tauri/src/ent/mod.rs`、`src-tauri/src/ent/commands.rs`、`src-tauri/src/lib.rs`：注册 `ent_telemetry_get_opt_in` / `ent_telemetry_set_opt_in` / `ent_telemetry_emit`；
3. `src/components/settings/SettingsPlaceholders.tsx`：`WorkspaceSystemSettingsView` 新增「匿名诊断遥测（Strict Opt-in）」默认关闭真实开关；
4. `src/components/ag/AgentVerificationPanel.tsx`：升级为全 14 层过滤、`traceId` 快速下拉、顶部实时 KPI 条（`L1 Tools` / `Cache Hit %` / `Compactions` / `HostDiag` / `Active Skills`）与一键复制脱敏摘要；
5. `cloud/admin-portal/src/pages/TracesPage.tsx`：新增「按 `turnId` 折叠聚合」视图与关联请求瀑布跳转；
6. `cloud/admin-portal/src/pages/TelemetryPage.tsx`：新增 Agent 专项事件快捷筛选（`ag.turn.completed` / `ag.diag.summary` / `ag.compaction.done` / `ag.visual.check`）；
7. `scripts/dev_log.mjs`：新增 `--eval-report <run_dir> [--compare <baseline.json>] [--json]` 批次指标聚合、Top-5 错误码与基线差值对比；
8. `docs/00_core/A-CORE-C-R-01_ADUS.md`：经 `npm run governance:generate` 自动刷新（`@GOV 761`、`tests 2051`）。

### 自动化验证结果
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ent::telemetry`：**3/3 通过**；
- `npx tsc --noEmit`：**通过（exit 0）**；
- `npx vitest run src/components/settings/SettingsModal.test.tsx`：**9/9 通过**；
- `cd cloud/admin-portal && npx tsc --noEmit && npm test`：**9/9 文件，40/40 用例通过**；
- `node scripts/dev_log.mjs --eval-report ... --compare ...`：**通过（exit 0）**；
- `cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`：**通过（exit 0）**；
- `npm run governance:generate` & `npm run test:plan`：**通过（exit 0，`unmapped_executable_sources: 0`）**；
- `cargo test --lib`：**893/894 通过**，1 项失败（`ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state`）系并行会话 `AG-OPT-M1-01` 同步编辑 `tool_registry.rs`/`turn_prompt.rs` 引起；
- `cargo test --test sm_broadcast`：**6/7 通过**，1 项失败（`tests/sm_broadcast.rs:562`：`L1 常驻工具数应 ≤ 21（实际 full=44, slim=25）`）系并行会话 `AG-OPT-M1-01` 调整 `tool_registry.rs` 引起；
- `npm run test:related -- --files ...`：因 8 个既有范围外前端基线文件失败退出 1（1186/1195 通过）；
- `npm run governance:audit`：`test_governance: passed`、`product_capability: passed`、`unowned: []`，仅因并行会话 `AG-OPT-M1-01.json` 对 M2 4 文件的 `forbidden_files` 交叉拦截退出 1。

### 需求/系统验证状态
- 真实 Tauri 桌面端设置页切换遥测开关并连本地网关 `POST /telemetry/events`、真实打开 Admin Portal 浏览器页面查看折叠聚合尚未人工端到端验证（标注为未验证）。

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 承接 BR-AG-OBS-002/003，落地 OBS-M4（Track D Strict Opt-in 遥测、Settings 开关、AgentVerificationPanel 升级、Admin Portal 聚合视图与 dev_log --eval-report），零改动 Agent 业务逻辑。
allowed_files:
  - .governance/issues/AG-OBS-M4-01.md
  - .governance/scopes/AG-OBS-M4-01.json
  - .governance/scopes/AG-WORKTREE-UNCOMMITTED-PARALLEL-04.json
  - .governance/active_scope.json
  - .governance/test-governance.json
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - src-tauri/src/ent/telemetry.rs
  - src-tauri/src/ent/mod.rs
  - src-tauri/src/ent/commands.rs
  - src-tauri/src/lib.rs
  - src/components/settings/SettingsPlaceholders.tsx
  - src/components/ag/AgentVerificationPanel.tsx
  - cloud/admin-portal/src/pages/TracesPage.tsx
  - cloud/admin-portal/src/pages/TelemetryPage.tsx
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
