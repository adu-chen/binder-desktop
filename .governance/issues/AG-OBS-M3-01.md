# Issue Trace · AG-OBS-M3-01 — OBS-M3（本地知识库检索、记忆供给、引用锚校验与前端 Assist/上下文采集埋点）

| 项 | 内容 |
|---|---|
| 状态 | READY（2026-12-06 人类确认选项 A 豁免范围外 `SC-04` 基线失败与并行 Scope `AG-OPT-M1-01` 交叉拦截并归档） |
| 任务类型 / 治理阶段 | `CODE_CHANGE` / `IMPLEMENTATION`（承接已注册正式规则 `BR-AG-OBS-002` / `BR-AG-OBS-003`） |
| 严重级别 | P2（补齐 `AG_KNOWLEDGE` 与 `AG_ASSIST` 前端端到端埋点，全栈 12 域 100% 闭合） |
| 发现来源 | 已冻结全栈监控测试日志方案 v1.1（§4.6、§4.11、§8 OBS-M3） |
| 影响模块 | KB（`kb/store.rs`、`kb/retrieve.rs`）、AST（`ast/supply.rs`）、REF（`reference/inject.rs`）、AG（`src/store/assistStore.ts`、`src/services/agContextCollector.ts`） |
| 人类确认 | **YES**（2026-12-06 人类确认 Scope Lock 并授权登记并行 Scope `AG-WORKTREE-UNCOMMITTED-PARALLEL-03`） |

---

## 1. 工程可观测缺口

M0–M2 已覆盖底座、`AG_PROMPT`、`AG_TOOL`、`AG_ACTION`、`AG_CONTEXT`、`AG_VISUAL` 与 `AG_DE_WS`，尚余 2 个能力域缺少统一轨迹埋点：

1. **`AG_KNOWLEDGE`（KB / 记忆 / 引用）**：`kb/store.rs`、`kb/retrieve.rs`、`ast/supply.rs` 与 `reference/inject.rs` 尚未发射 `kb.store_mutated`、`kb.query_executed`、`memory.bundle_assembled` 与 `ref.anchor_verified`；
2. **`AG_ASSIST` 前端与上下文采集**：`src/store/assistStore.ts` 尚未经 `feDevLog.ts` 补齐 `assist.fe_lifecycle`（触发/候选/采纳/放弃/锚丢失），`src/services/agContextCollector.ts` 缺少前端采集耗时与数量摘要事件。

---

## 2. 入口点

- Rust：`src-tauri/src/kb/store.rs`、`src-tauri/src/kb/retrieve.rs`、`src-tauri/src/ast/supply.rs`、`src-tauri/src/reference/inject.rs`；
- TypeScript：`src/store/assistStore.ts`、`src/services/agContextCollector.ts`（复用 M2 已建成的 `src/services/feDevLog.ts`，不新增可执行文件）。

---

## 3. 相关规则

- 核心承接：`BR-AG-OBS-002`（强制脱敏白名单、零正文/零查询原文/零宿主机路径）、`BR-AG-OBS-003`（全能力留痕与零副作用隔离）；
- 只读观测、绝不改动的既有业务规则：`BR-KB-DATA-001`、`BR-AST-DATA-001`、`BR-REF-VERIFY-001`、`BR-AG-STATE-003`（`SM-AG-03`）。

---

## 4. 相关链路

- `AG-TURN`（P1）、`AG-ASSIST`（P1）、`REF-INJECT`（P1）。

---

## 5. 生产者块

- 上述 4 个 Rust 模块与 2 个前端模块中的只读 `dev_log::emit` / `devTrace` 埋点（零新增导出符号，零 `BLOCK_UNANNOTATED`）。

---

## 6. 消费者块

- `src-tauri/src/ag/dev_log.rs`（`DevLogSink`）与 `scripts/dev_log.mjs`（`--layer AG_KNOWLEDGE` / `--layer AG_ASSIST` / `--summary`）。

---

## 7. 路径上的空规则块

- 全部为既有业务函数内单行日志埋点，按 `ADU §5.5` 链路日志覆盖率管理，不重复滥标 `@GOV`。

---

## 8. boundary 假设

- `kb.query_executed` 严禁写入原始查询字符串，仅记 `queryTokenCount`、`mode`、`hitCount`、`durationMs`；
- `kb.store_mutated`、`memory.bundle_assembled`、`ref.anchor_verified` 与 `assist.fe_lifecycle` 严禁写入文档正文、记忆正文、选区正文或候选正文。

---

## 9. 运行时假设

- 所有 Rust 埋点受 `crate::ag::dev_log::track_a_enabled()` 守卫，所有前端埋点经 `feDevLog.ts` 受 `import.meta.env.DEV && __TAURI_INTERNALS__` 守卫；不新增可执行文件或测试文件。

---

## 10. 疑似不变量破坏排查

- 绝不改变 KB 检索/删除逻辑、AST 记忆供给逻辑、`REF` 锚校验逻辑或 `SM-AG-03` 辅助续写/局部修改状态机。

---

## 11. 验证清单

1. **前端单测**：`npx tsc --noEmit`、`npx vitest run src/store/assistRuntime.test.ts`；
2. **Rust 全量库与集成测试**：`cargo test --manifest-path src-tauri/Cargo.toml --lib`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`、`cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`；
3. **治理审计**：`npm run test:plan -- --files <changed_files>`、`npm run governance:audit`。

---

## 12. 实施与验证记录（2026-12-06）

### 实际修改文件（6 个源码文件，均在 Scope 内）
- `src-tauri/src/kb/store.rs`：`ingest` / `delete_entry` 增加 `kb.store_mutated`（`AG_KNOWLEDGE`，零正文、零宿主机路径，`track_a_enabled()` 守卫）；
- `src-tauri/src/kb/retrieve.rs`：`retrieve` 增加 `kb.query_executed`（`AG_KNOWLEDGE`，`kbMode: "fallback_substr"`、`queryTokenCount`、`hitCount`、`durationMs`，严禁写入查询原文）；
- `src-tauri/src/ast/supply.rs`：`supply` 增加 `memory.bundle_assembled`（`AG_KNOWLEDGE`，`astEntryCount`、`astTokens`、`workspaceIsolated: true`，严禁写入记忆正文）；
- `src-tauri/src/reference/inject.rs`：`verify_anchor` 增加 `ref.anchor_verified`（`AG_KNOWLEDGE`，`refKind`、`verifyResult`、`ok`、`dataOnlyFenced: true`）；
- `src/store/assistStore.ts`：接入 `feDevLog.ts::devTrace`，在 `openInline` / `openAutocomplete` / `startRequest` / `setInlinePreview` / `setInlineFailure` / `setSuggestions` / `setAutocompleteFailure` / `close` 发射 `assist.fe_lifecycle`（`AG_ASSIST`，零选区/预览/候选正文）；
- `src/services/agContextCollector.ts`：`collectAgentContextV2` 接入 `devTrace` 发射 `context.fe_collected`（`AG_KNOWLEDGE`，耗时与文档/选区/预览计数，零文档正文）。

### 自动化验证结果
- `npx tsc --noEmit`：通过（exit 0）；
- `npx vitest run src/store/assistRuntime.test.ts`：24/24 通过；
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：890/890 通过（含 `kb::*`、`ast::*`、`reference::*` 全绿）；
- `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`：7/7 通过（0.18s）；
- `cargo check --manifest-path src-tauri/Cargo.toml --features eval-trace`：通过（exit 0）；
- `npm run test:related -- --files ...`：因既有范围外基线失败退出 1（8 files / 9 tests 失败，1186/1195 通过，与 M0/M1/M2 一致）；
- `npm run governance:audit`：`test_governance: passed`、`product_capability: passed`、`unowned: []`，仅因并行会话登记的 `AG-OPT-M1-01` 将 M2 已改 4 文件（`compaction.rs`、`token_meter.rs`、`de/routes.rs`、`workspace/operation.rs`）列入 `forbidden_files` 触发全局 `worktree diff ownership` 交叉失败。

### 需求/系统验证状态
- 端到端桌面运行态（Tauri 实际触发 `⌘K`/`⌘J`、KB 检索、引用注入并在 `trace.jsonl` 检视事件流）尚未人工执行（标注为未验证）。

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 承接 BR-AG-OBS-002/003，落地 OBS-M3（KB/AST/REF 后端埋点与 Assist/agContextCollector 前端埋点），零改动业务逻辑。
allowed_files:
  - .governance/issues/AG-OBS-M3-01.md # 本 Issue Trace
  - .governance/scopes/AG-OBS-M3-01.json # 本任务 Scope Lock
  - .governance/scopes/AG-WORKTREE-UNCOMMITTED-PARALLEL-03.json # 隔离归属未提交 M0 + M1 + M2 + Eval-32 文件
  - .governance/active_scope.json # 指针文件
  - src-tauri/src/kb/store.rs # kb.store_mutated
  - src-tauri/src/kb/retrieve.rs # kb.query_executed
  - src-tauri/src/ast/supply.rs # memory.bundle_assembled
  - src-tauri/src/reference/inject.rs # ref.anchor_verified
  - src/store/assistStore.ts # assist.fe_lifecycle
  - src/services/agContextCollector.ts # context.fe_collected
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - governance.config.json
  - docs/00_core/A-CORE-C-P-01_APC.md
  - package-lock.json
```
