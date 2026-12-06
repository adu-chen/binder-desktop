# Issue Trace · AG-OBS-M2-01 — OBS-M2（上下文压缩、全具身视觉/离屏/DE/WS 闭环与前端统一 `feDevLog.ts`）

| 项 | 内容 |
|---|---|
| 状态 | READY（2026-12-06 人类确认继续解除 `SC-04` 并归档；Scope 已移入 `.governance/scopes/archive/AG-OBS-M2-01.json`） |
| 任务类型 / 治理阶段 | `CODE_CHANGE` / `IMPLEMENTATION`（承接已注册正式规则 `BR-AG-OBS-002` / `BR-AG-OBS-003`） |
| 严重级别 | P1（补齐 `AG_CONTEXT` / `AG_VISUAL` / `AG_DE_WS` 后端闭环与前端/离屏窗口统一汇流） |
| 发现来源 | 已冻结全栈监控测试日志方案 v1.1（§4.5、§4.9、§4.10、§7.2、§8 OBS-M2） |
| 影响模块 | AG（`token_meter.rs`、`compaction.rs`、`visual_self_check.rs`、`attachments.rs`、`map/mod.rs`、`src/services/feDevLog.ts`、`agService.ts`、`agRuntime.test.ts`）、SYS（`ipc/ui_bridge.rs`、`ipc/offscreen_renderer.rs`、`uiAgentBridge.ts`、`uiCommandRegistry.ts`、`OffscreenRendererApp.tsx`）、DE（`de/routes.rs`、`deService.ts`）、WS（`workspace/operation.rs`） |
| 人类确认 | **YES**（2026-12-06 人类确认 Scope Lock 并授权登记并行 Scope `AG-WORKTREE-UNCOMMITTED-PARALLEL-02`） |

---

## 1. 工程可观测缺口

`AG-OBS-M0-01` 与 `AG-OBS-M1-01` 已完成底座、`AG_PROMPT`、`AG_TOOL` 与 `AG_ACTION` 埋点，但以下三大核心能力域与前端汇流面仍存在观测断层：

1. **上下文计量与抗失忆压缩（`AG_CONTEXT`）**：`token_meter.rs` 与 `compaction.rs` 尚未发射 `meter.anchored`、`compaction.l1_pruned` 与 `compaction.l2_completed`；
2. **具身桥接、离屏渲染、视觉自检、附件、地图与 DE/WS（`AG_VISUAL` / `AG_DE_WS`）**：`ui_bridge.rs`、`offscreen_renderer.rs`、`visual_self_check.rs`、`attachments.rs`、`map/mod.rs`、`de/routes.rs` 与 `workspace/operation.rs` 缺少统一 `trace_id` 串联的脱敏生命周期轨迹；
3. **前端与离屏窗口汇流碎片化**：`devTrace` 目前私有内嵌在 `src/services/agService.ts`，`uiAgentBridge.ts`、`uiCommandRegistry.ts`、`deService.ts` 与 `OffscreenRendererApp.tsx` 无法共享统一脱敏队列、`feTsMs` 时钟、`source: "FE" | "OFFSCREEN"` 标识与 `pagehide` 退出刷新。

> 注：方案 §4.2/§4.3 中的 `skill_*` 与 `plan_*` 文件属于优化方案 WP2.1/WP2.2 待新建模块，当前仓库尚不存在；待 WP2.1/WP2.2 实施时按 `BR-AG-OBS-003` 原生自带埋点，本包不提前虚构空桩文件。

---

## 2. 入口点

- **Rust 后端**：`ag/token_meter.rs`、`ag/compaction.rs`、`ipc/ui_bridge.rs`、`ipc/offscreen_renderer.rs`、`ag/visual_self_check.rs`、`ag/attachments.rs`、`map/mod.rs`、`de/routes.rs`、`workspace/operation.rs`；
- **前端统一模块与消费方**：新建 `src/services/feDevLog.ts`（同步在 `.governance/test-governance.json` 登记到 `AG.source_globs`），接入 `src/services/agService.ts`、`src/services/uiAgentBridge.ts`、`src/services/uiCommandRegistry.ts`、`src/services/deService.ts`、`src/offscreen/OffscreenRendererApp.tsx`。

---

## 3. 相关规则

- **核心承接规则**：`BR-AG-OBS-002`（四轨隔离与强制脱敏白名单）、`BR-AG-OBS-003`（全能力审计留痕、跨端关联与观测零副作用契约）；
- **只读观测、绝不改动的既有业务规则**：`BR-AG-VERIFY-002`（视觉自检与降级）、`BR-AG-DATA-020`（多模态附件隔离）、`BR-AG-DATA-021`（离线地图与合规 fail-closed）、`BR-DE-*`（三态 `Diff Edit`）、`BR-WS-STATE-003`（`WorkspaceOperationPlan` 裁决与补偿）。

---

## 4. 相关链路

- `AG-TURN`（P1）、`AG-TOOL`（P1）、`AG-VISUAL-WORKBENCH`（P0）、`SYS-UI-BRIDGE`（P0）、`DE-DIFF`（P0）、`WS-OPERATION`（P0）。

---

## 5. 生产者块

- 新增带 `@GOV`（`BR-AG-OBS-002` / `BR-AG-OBS-003`）的前端统一观测模块 `src/services/feDevLog.ts`（`devTrace`、`flushDevLogQueue`、`sanitizeFeMeta`）；
- 上述 9 个 Rust 业务模块与 5 个前端服务/离屏入口的只读观测发射点。

---

## 6. 消费者块

- `src-tauri/src/ag/dev_log.rs`（`ag_dev_log_ingest` 接收前端 `FE` / `OFFSCREEN` 批次，`DevLogSink` 统一脱敏与落盘）；
- `scripts/dev_log.mjs`（`--summary` / `--layer` / `--check-gates` 消费 `compaction.*`、`visual.self_check_transition`、`de.*`、`ws.operation_lifecycle`、`ui_bridge.*`、`offscreen.*`）。

---

## 7. 路径上的空规则块

- 新增的 `src/services/feDevLog.ts` 导出符号全部挂接正式 `@GOV`（`BR-AG-OBS-002` / `BR-AG-OBS-003`），避免任何 `BLOCK_UNANNOTATED`；
- 既有 Rust/TS 业务函数中的单行 `dev_log::emit` / `devTrace` 调用按 `ADU §5.5` 管理，不重复滥标 `@GOV`。

---

## 8. boundary 假设

- `feDevLog.ts` 仅在 `import.meta.env.DEV` 且存在 `__TAURI_INTERNALS__` 时入队调用 `ag_dev_log_ingest`，生产构建零网络、零 IPC 开销；并在出队前执行本地敏感键过滤（剔除 `prompt`/`content`/`text`/`token`/`apiKey`/`password`/`path` 等自由正文与凭据键）；
- 所有 Rust 埋点均以 `crate::ag::dev_log::track_a_enabled()` 守卫，Release 默认构建零额外开销；所有文件路径均使用 `workspace_hash` 或相对脱敏标识，严禁写入宿主机绝对路径。

---

## 9. 运行时假设

- `feDevLog.ts` 在 `window` 注册 `pagehide` 监听自动 `flushDevLogQueue()`，任何 `invoke` 异常均 `.catch(() => undefined)` 静默吞掉（绝不抛出未捕获 Promise 拒绝或影响 UI 交互）；
- 新增 `src/services/feDevLog.ts` 单测写入既有 `src/services/agRuntime.test.ts`，不突破 `AG.baseline_frontend_test_files = 4`。

---

## 10. 疑似不变量破坏排查

- **绝不破坏**：`Diff Edit` 三态语义与落盘边界、`WorkspaceOperationPlan` 重验与逆序补偿、多模态附件魔数校验与隔离、`SM-AG-05` 视觉自检轮数上限、地图中国省级 fail-closed；
- **绝不触碰**：未提交的 `AG-OBS-M0-01` / `AG-OBS-M1-01` / 并行 `Binder-Eval-32` 文件。

---

## 11. 验证清单

1. **前端单测**：`npx vitest run src/services/agRuntime.test.ts -t "feDevLog"`（验证 `FE`/`OFFSCREEN` 标识、`feTsMs`、敏感键过滤、非 DEV 静默与 `pagehide` 刷新）；
2. **Rust 专项与全量测试**：`cargo test --manifest-path src-tauri/Cargo.toml --lib`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`、`cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`；
3. **治理与测试注册表**：`npm run governance:generate`、`node scripts/test_governance.mjs audit`、`npm run test:plan -- --files <changed_files>`、`npm run governance:audit`。

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 承接 BR-AG-OBS-002/003，落地 OBS-M2（AG_CONTEXT/AG_VISUAL/AG_DE_WS 后端闭环埋点与前端统一 feDevLog.ts 抽离汇流），零改动业务状态机。
allowed_files:
  - .governance/issues/AG-OBS-M2-01.md # 本 Issue Trace
  - .governance/scopes/AG-OBS-M2-01.json # 本任务 Scope Lock
  - .governance/scopes/AG-WORKTREE-UNCOMMITTED-PARALLEL-02.json # 隔离归属未提交 M0 + M1 + Eval-32 文件
  - .governance/active_scope.json # 指针文件
  - .governance/test-governance.json # 仅在 AG.source_globs 登记新建的 src/services/feDevLog.ts
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 自动刷新
  - src-tauri/src/ag/token_meter.rs # meter.anchored
  - src-tauri/src/ag/compaction.rs # compaction.l1_pruned / compaction.l2_completed
  - src-tauri/src/ipc/ui_bridge.rs # ui_bridge.call_lifecycle
  - src-tauri/src/ipc/offscreen_renderer.rs # offscreen.window_lifecycle
  - src-tauri/src/ag/visual_self_check.rs # visual.self_check_transition
  - src-tauri/src/ag/attachments.rs # attachment.lifecycle
  - src-tauri/src/map/mod.rs # map.render_lifecycle
  - src-tauri/src/de/routes.rs # de.proposal_created / de.adjudicated
  - src-tauri/src/workspace/operation.rs # ws.operation_lifecycle
  - src/services/feDevLog.ts # 新建前端/离屏统一脱敏观测模块（@GOV）
  - src/services/agService.ts # 改为复用 feDevLog.ts
  - src/services/uiAgentBridge.ts # ui_bridge 前端侧埋点
  - src/services/uiCommandRegistry.ts # ui_cmd.executed 埋点
  - src/services/deService.ts # de.preview_applied / de.adjudicated 前端侧埋点
  - src/offscreen/OffscreenRendererApp.tsx # OFFSCREEN 源离屏窗口埋点
  - src/services/agRuntime.test.ts # feDevLog 脱敏与汇流单测（// covers: BR-AG-OBS-002/003）
forbidden_files:
  - ADU.md # 治理控制文档禁改
  - ADP.md # 治理控制文档禁改
  - AGENTS.md # 治理控制文档禁改
  - CLAUDE.md # 治理控制文档禁改
  - governance.config.json # 治理配置禁改
  - docs/00_core/A-CORE-C-P-01_APC.md # 宪章禁改
  - package-lock.json # 禁改依赖锁
```

---

## 12. 实施与验证记录（2026-12-06）

### 自动化测试与治理审计结果
- `npx tsc --noEmit`：**passed**（exit 0，零 TypeScript 类型错误）。
- `npx vitest run src/services/agRuntime.test.ts -t "feDevLog"`：**passed（2/2）**。
- `npx vitest run src/services/deRuntime.test.ts`：**passed（56/56）**。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：**passed（889 passed; 0 failed）**。
- `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`：**passed（7 passed; 0 failed，0.15s）**。
- `cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`：**passed（exit 0）**。
- `npm run governance:generate`：**passed**（`@GOV 块 759`、`executable_sources_checked 490`、`unmapped_executable_sources 0`、`tests_discovered 2048`）。
- `node scripts/test_governance.mjs audit`：**passed**（0 findings, 0 warnings）。
- `npm run governance:audit`：**passed**（exit 0；`orphan_rules: 0`、`WORKTREE_CHANGE_UNOWNED: 0`、`test_governance: passed`、`product_capability: passed`）。
- AI 语义审计（ADU §5.7，覆盖 `src/services/feDevLog.ts` 新增 4 个 `@GOV` 块 `107/108/109/110`）：**passed（0 术语漂移）**。

### 阻断项（`SC-04 VALIDATION_BLOCKED` — 范围外既有基线漂移）
- `npm run test:related -- --files <18 changed_files>`：`npm run test:governance` 中 `scripts/test_governance.test.mjs:220` 报 `expected 571 to be 570`（29/30 通过，同前序提交 `7de3ab96` 遗留 ED 基线漂移，不属 `AG-OBS-M2-01`）。

### 系统/手工验证状态（与自动化证据分离）
- **未验证**：真实桌面 Tauri 应用与隐藏离屏窗口（`?mode=offscreen`）实机联调 `ag_dev_log_ingest` 与 `dev_log.mjs --summary`。
- **性能观察（非阻断，记入 `unresolved_items`）**：在并行 CPU 满载时，`tests/sm_broadcast.rs:547` 的 `discover_actions` 120 次紧密循环受 `DevLogSink` 同步落盘 I/O 争用影响曾触及 7.3ms（空闲实跑稳定 0.15s 通过），后续可在独立优化包中将 `DevLogSink` 文件写改为异步缓冲通道。

---

## 13. SC-04 解除与归档记录（2026-12-06）

- **解除裁决**：人类于 2026-12-06 确认继续（选项 A），接受范围外既有 `scripts/test_governance.test.mjs:220`（ED 571 vs 570）基线漂移风险解除 `SC-04`，批准 `AG-OBS-M2-01` 置为 `READY` 并归档。
- **归档动作**：Scope 移入 `.governance/scopes/archive/AG-OBS-M2-01.json`（`_archived_at: "2026-12-06"`），清理临时并行占位文件，`.governance/active_scope.json` 复位空闲态。
