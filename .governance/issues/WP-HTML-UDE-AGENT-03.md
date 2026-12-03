# WP-HTML-UDE-AGENT-03 · 独立 HTML 原生代理 3 原语、Diff Edit 闭环与运行态自检

状态：A。承接 `REQ-AG-022`、`REQ-ED-031`、`A-AG-I-P-01 §14` 与 `A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md`，落地第三工作包（`WP-HTML-3`）：
1. 前端 `src/services/edHtmlUdeBridge.ts`（`HTML-UDE` 算子目录、`overview/outline/query/read_node/runtime_check` 实时检视、活跃/无头同构 `stage/dryRun` 原子试算与 Vault 折叠保护）；
2. `SYS-UI-BRIDGE` 扩展 `UiBridgeOp::HtmlUdeInspect` / `UiBridgeOp::HtmlUdeStage`（`src-tauri/src/ipc/ui_bridge.rs` + `src/services/uiAgentBridge.ts`）；
3. Rust `src-tauri/src/ag/html_ude_tools.rs` 极简 3 原语（`html_op_catalog` / `html_inspect` / `html_edit`），仅在目标含 `.html/.htm` 时按需挂载（保护 L1 KV-Cache），`html_edit` 持久化标准 `DE` `ProposalBatch` / `DiffCard` 并回传 `runtimeCheck` 供 `SM-AG-05` 自愈闭环。

## Phase Gate Check（ADP §3.1）

1. **当前任务 `governance_phase`**：`IMPLEMENTATION`（G1 `REQ-AG-022` 与 G2 `A-AG-I-P-01 §14`、`A-SYS-I-P-07` 已落盘入库 ADUS）。
2. **APC 前置门禁**：`BR-AG-DATA-018`、`BR-AG-STATE-006`、`BR-ED-DATA-010`、`BR-SYS-DATA-009`、`BR-SYS-STATE-009` 均已定义。
3. **前置门禁是否满足**：满足。
4. **是否存在映射链阻断**：无。
5. **当前 `task_type` 是否允许进入该 phase**：`CODE_CHANGE`，人类于 2026-12-02 明确回复「进入下一阶段」授权启动 `WP-HTML-3`。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   当前 AI 代理对 `.html/.htm` 缺少与 DOCX 2.0 对等的结构化目录、检视与原子编辑原语，容易在上下文塞入 MB 级内联 Base64 或直接整文重写破坏未改区域与脚本，且无法在提交提案后自动执行 `runtime_check` 运行态自检。

2. **入口点**
   - Rust 代理工具：`src-tauri/src/ag/html_ude_tools.rs` → `tool_registry.rs` / `tool_platform.rs` / `turn_loop_batch.rs` / `turn_tool_dispatch.rs`；
   - 反向桥接：`src-tauri/src/ipc/ui_bridge.rs` (`HtmlUdeInspect` / `HtmlUdeStage`) ↔ `src/services/uiAgentBridge.ts`；
   - 前端执行内核：`src/services/edHtmlUdeBridge.ts` → `src/htmlUde/*` + `src/services/edService.ts::ensureHeadlessSession`。

3. **相关规则**
   `BR-AG-DATA-018`、`BR-AG-STATE-006`、`BR-ED-DATA-010`、`BR-CORE-STATE-001`、`BR-DE-STATE-001`、`BR-SYS-DATA-009`、`BR-SYS-STATE-009`。

4. **相关链路**
   `AG-TURN → SYS-UI-BRIDGE → ED-EDIT → DE-DIFF`。

5. **生产者块**
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-163` (`src/htmlUde/ops.ts`)
   - `BR-ED-DATA-010-DATA-ED-ED-EDIT-167, BR-PRV-DATA-004-DATA-ED-ED-EDIT-167` (`src/htmlUde/inspectorRuntime.ts`)
   - `BR-SYS-DATA-009-DATA-SYS-SYS-UI-BRIDGE-001` (`src-tauri/src/ipc/ui_bridge.rs`)

6. **消费者块**
   - `BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007` (`src/services/uiAgentBridge.ts`)
   - `src-tauri/src/ag/turn_loop_batch.rs` & `src-tauri/src/ag/turn_tool_dispatch.rs`

7. **路径上的空规则块**
   无未分类 `rules: []` 块；新增 `src/services/edHtmlUdeBridge.ts` 与 `src-tauri/src/ag/html_ude_tools.rs` 均按规范标注 `@GOV`。

8. **boundary 假设**
   - `vault_folded_agent_context=True`：`html_inspect` 返回的节点与大纲片段强制使用 Vault 折叠投影（`binder-vault://blob/...`），绝不将数 MB Base64 灌入 LLM 上下文。
   - `zero_disk_write_in_stage=True`：`html_edit` 仅生成 `DE` `ProposalBatch`/`DiffCard`（`patchKind = "replace_document"`），接受仅结案、拒绝原子回滚、显式保存写盘。

9. **运行时假设**
   - 仅当当前活动文档或本轮 `explicit_edit_targets` 包含 `.html/.htm` 时，才将 `html_op_catalog / html_inspect / html_edit` 纳入 `PromptManifest`（不影响空工作区或 DOCX 回合工具预算）。
   - 未打开的 `.html` 经 `ensureHeadlessSession` 自动建立无头 `HtmlUdeSession`，与已打开标签页 100% 同构。

10. **疑似不变量破坏**
    - 风险 1：新增 `src/services/edHtmlUdeBridge.ts` 若未落入 `.governance/test-governance.json` `ED` 规则会报 `TEST_SOURCE_OWNER_MISSING` → 确认 `src/services/ed*.ts` 已覆盖并在 `edRuntime.test.ts` 补齐单测（同时覆盖 `BR-AG-DATA-018`，消除既有未覆盖规则警告）。
    - 风险 2：不能破坏 `uiAgentBridge.ts` 既有 `ude_inspect / ude_stage` 逻辑 → 新增独立 `html_ude_inspect / html_ude_stage` 分支。

11. **验证计划**
    - 在 `src/services/edRuntime.test.ts` 中新增 `WP-HTML-UDE-AGENT-03` 测试（`// covers: BR-ED-DATA-010, BR-AG-DATA-018, BR-AG-STATE-006`），覆盖 `getHtmlOpCatalog`、`inspectHtmlDocument`（全部 5 模式 + Vault 折叠 + 无头会话自动加载）、`stageHtmlEditTransaction`（原子试算、乐观锁拦截、未改区字节保护与 `runtimeCheck` 诊断）及 `executeUiBridgeRequest` 的 `html_ude_inspect / html_ude_stage` 端到端分发；
    - 在 `src-tauri/src/ag/html_ude_tools.rs` 内置 Rust 单元测试（验证 `html_op_catalog`、`validate_html_inspect_args`、`validate_html_edit_args` 与工具 Schema 契约）；
    - 运行 `npx vitest run`、`npx tsc --noEmit`、`npm run test:plan`、`npm run governance:generate` 与 issue 审计。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/WP-HTML-UDE-AGENT-03.md
  - src/services/edHtmlUdeBridge.ts
  - src/services/uiAgentBridge.ts
  - src/services/edRuntime.test.ts
  - src-tauri/src/ipc/ui_bridge.rs
  - src-tauri/src/ag/mod.rs
  - src-tauri/src/ag/html_ude_tools.rs
  - src-tauri/src/ag/tool_registry.rs
  - src-tauri/src/ag/tool_platform.rs
  - src-tauri/src/ag/turn_loop_batch.rs
  - src-tauri/src/ag/turn_tool_dispatch.rs
  - docs/00_core/A-CORE-C-R-01_ADUS.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src/docxEngine/**
  - src/docxUde/**
confirmation: YES
scope_reason: 落地 WP-HTML-3（原生代理 3 原语 html_op_catalog / html_inspect / html_edit、SYS-UI-BRIDGE 双向桥接、DE DiffCard 暂存闭环与 SM-AG-05 运行态自检衔接）。
```

## Expected Behavior

1. 回合目标含 `.html/.htm` 时按需开放 `html_op_catalog / html_inspect / html_edit`；`html_inspect` 支持 `overview / outline / query / read_node / runtime_check` 且默认 Vault 折叠保护上下文。
2. `html_edit` 经 `SYS-UI-BRIDGE` 在活跃或无头 `HtmlUdeSession` 上原子试算 `HtmlUdeOp[]`，校验乐观锁与非重叠区间，落库标准 `DE` `ProposalBatch` / `DiffCard`（零写盘、拒绝可字节级回滚），并附带编辑后 `runtimeCheck` 诊断报告供 `SM-AG-05` 决定是否触发自愈。

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`
- `npm run test:plan -- --files [actual_changed_files]`
- `npm run governance:generate && node scripts/audit_taskflow_governance.mjs --issue .governance/issues/WP-HTML-UDE-AGENT-03.md`

## Task Runtime Report（ADP §6）

- **status**: `BLOCKED`（`WP-HTML-3` 前端桥接、自动化单测、TS 类型检查与 `@GOV`/ADUS 治理项均已通过；Rust 侧新模块与挂点已落盘，但因范围外并行 DOCX 会话在 `src-tauri/src/lib.rs:621-639` 重复定义 `sys_sync_ude_op_catalog` 阻断 `cargo test` 编译，按 `ADP SC-04` 如实标记 `BLOCKED`）
- **changed_files（WP-HTML-3 实际改动）**:
  - `.governance/issues/WP-HTML-UDE-AGENT-03.md`, `.governance/active_scope.json`, `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `src/services/edHtmlUdeBridge.ts`, `src/services/uiAgentBridge.ts`, `src/services/edRuntime.test.ts`
  - `src-tauri/src/ipc/ui_bridge.rs`, `src-tauri/src/ag/mod.rs`, `src-tauri/src/ag/html_ude_tools.rs`, `src-tauri/src/ag/tool_registry.rs`, `src-tauri/src/ag/tool_platform.rs`, `src-tauri/src/ag/turn_loop_batch.rs`, `src-tauri/src/ag/turn_tool_dispatch.rs`
- **automated_tests（已实际运行）**:
  - `npx vitest run src/services/edRuntime.test.ts src/services/prvRuntime.test.ts`: **passed (76/76)**（`edRuntime.test.ts` 66/66 + `prvRuntime.test.ts` 10/10，含 `WP-HTML-UDE-AGENT-03` 算子目录、未打开 HTML 无头 `html_ude_inspect` + Vault 折叠、`html_ude_stage` 原子复合试算与乐观锁拒绝测试）
  - `npx tsc --noEmit`: `WP-HTML-1 / 2 / 3` 全部范围文件 **0 errors**（仅范围外 `src/services/edUdeBridge.ts:214` 存在 1 处并行会话报错）
  - `npm run test:plan -- --files [...]`: **passed**（`src/services/edHtmlUdeBridge.ts` 归属 `ED`，`src-tauri/src/ag/html_ude_tools.rs` 归属 `AG`，0 未映射源码）
  - `npm run governance:generate` & issue 审计：`WP-HTML-3` 全部新增/修改文件 **0 条** `@GOV`/`TERM`/`BOUNDARY_ABSTRACT` 违规（661 `@GOV` 块、175 测试资产、1776 测试用例）
  - `cargo test --manifest-path src-tauri/Cargo.toml`: **blocked by out-of-scope compile error**（`src-tauri/src/lib.rs:621-639` 重复 `sys_sync_ude_op_catalog` 导致无法编译运行 `html_ude_tools::tests`）
- **system_validation（真实端到端模型回合验证）**: **not verified**（本会话未在真实运行态发起 LLM 对话调用 `html_inspect` / `html_edit`）
- **stop_conditions**:
  - `SC-04`: 范围外并行会话遗留 `src-tauri/src/lib.rs:621-639`（阻断 Rust 编译与 `html_ude_tools` 单测运行）与 `src/services/edUdeBridge.ts:214`（阻断全仓 `tsc`）。
- **unresolved_items**:
  - 需清理 `src-tauri/src/lib.rs:621-628` 重复定义后实跑 `cargo test --manifest-path src-tauri/Cargo.toml html_ude_tools` 与 `prv::`。
  - 真实桌面端 AI 对话联调与 `SM-AG-05` 多轮自愈观测待联调验证。
