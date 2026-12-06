---
文档编号：AG-TURN-HISTORY-VISIBILITY-01
文档状态：A
负责模块：AG（回合提示词历史装配 + 验证夹具）
文档职责：定位并修复两条长期红灯的 AG 历史可见性用例（长历史标记丢失、容量场景 history 层不可见）
上游约束：ADU.md（§4 / §5.6 / §6）、ADP.md、A-AG-M-T-01（§5）、BR-AG-DATA-002、BR-AG-DATA-008、BR-SYS-DATA-008
直接承接：2026-12-05 人类《为两条基线失败单独立项》指令（RUST-GREEN/AG-STREAM/Workbook 全部落地后）
使用边界：只处理历史装配与验证夹具；不改 Gate、授权、DiffCard、写盘语义与云端网关
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — AG-TURN-HISTORY-VISIBILITY-01

| 项 | 内容 |
|---|---|
| 状态 | READY（根因已定位并修复；`cargo test --lib` 878 passed / 0 failed） |
| 严重级别 | P1（回合上下文完整性；无数据损坏，但长历史与容量场景的请求内容可能静默丢失） |
| 发现来源 | 2026-12-05 逐包收口过程中，在可编译基线 `70b98699` 上复现 |
| 影响模块 | AG |
| 人类确认 | YES（2026-12-05 人类选择「先修 S1a 门禁、其余包按序提交，随后单独立项」） |

## 1. 用户可见症状

无直接用户可见报错。间接风险：长对话或接近容量上限的回合中，早期用户请求与中段内容可能未进入
`session_history` 层，模型答复可能答非所问；此类退化当前只由两条 Rust 用例红灯暴露，界面无提示。

## 2. 入口点

- `src-tauri/src/ag/turn_prompt.rs::prepare_history`（历史选择与预算裁剪，决定 `history_selection`）
- `src-tauri/src/ag/turn_runtime.rs::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change`（用例）
- `src-tauri/src/ag/verification.rs::development_scenarios_execute_real_core_and_release_isolated_state`（容量场景夹具，断言 `historyUserVisible/HeadVisible/TailVisible`）

## 3. 相关规则

- `BR-AG-DATA-002`、`BR-AG-DATA-008`、`BR-SYS-DATA-008`（`turn_prompt` 历史装配块 rules）
- `BR-AG-STATE-001`、`BR-AG-VERIFY-001`（`turn_runtime` / `verification` 用例 covers 注释）
- 未发现专用于「历史可见性」的规则 → 记为 **RULE_MISSING 候选**，是否补规则由人类裁决。

## 4. 相关链路

`AG-TURN` → `AG-TOOL`（工具续轮再次装配历史）；旁路消费 `IPC-CALL`（网关请求体）。

## 5. 生产者块

- `BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031` 位于 `src-tauri/src/ag/turn_prompt.rs`
- `turn_runtime` 回合入口块（`delegate=...,prepare_turn_prompt,ent::gateway::check_gate_detailed,...`）位于 `src-tauri/src/ag/turn_runtime.rs`

## 6. 消费者块

- 验证夹具（`src-tauri/src/ag/verification.rs`）与 `turn_runtime` 用例属测试代码，本身不带 `@GOV`；
  历史消费者为网关请求装配块（`turn_core_adapter`），本次不修改其语义。

## 7. 路径上的空规则块

待确认：本次未对 `rules: []` 块做全路径 triage 扫描。若修复触及此类块，须先补 triage 记录再改。

## 8. boundary 假设

- `turn_prompt` 历史装配块假设 `caller_context=async_chain`（回合异步装配）；
- 两条用例假设：在 `PROMPT_INPUT_LIMIT` 内，`PRIOR-REQUEST/PRIOR-HEAD/PRIOR-TAIL` 与
  `CAPACITY-USER/HEAD/TAIL` 必须至少各出现一次。
- 修复前须核对这些 boundary 声明是否仍与实现一致。

## 9. 运行时假设

- 用例通过固定网关夹具注入响应，不依赖真实网络；
- 历史预算来源于 `ag::prompt_runtime::model_capacity()`（模型容量），已由 AG-STREAM 包统一；
  若容量推导变化，会直接影响历史包含/截断计数。

## 10. 疑似不变量破坏

- 不变量：**回合请求的 `session_history` 层必须包含用户原始请求与首尾关键标记**（长历史与容量场景）。
- 现状：**已定位并修复**。根因不是历史被裁剪——长历史 assistant 消息确实进入请求（实测 10020 字符），
  但 `ca9c3e7b` 起 assistant 历史按契约不再套 `[DATA-ONLY session_history]` 围栏，且出站请求会剥离
  `layer` 元数据，两条用例仍按围栏/layer 定位历史 → 提取结果只剩 user 轮，标记自然缺失。
- 修复：用例按 `role == "assistant"` 兜底收集历史（只改测试取数口径，不改装配语义与围栏契约）。
- 已排除：`l0_system.md` 提示词扩容、`ag/prompts.rs` 路由文案、历史预算不足
  （对照实验均无法消除，实验已还原）。

## 11. 验证计划

- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --exact ag::turn_runtime::tests::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --exact ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（期望由 876 passed / 2 failed 变为 878/0）
- `npm run test:governance`（成功修复后确认 inventory 未漂移）
- 链路日志：确认 `/invoke/stream` 请求体的 `messages` 中 `layer=session_history` 内容与
  `history_selection` 计数一致（`historyIncludedCount`/`historyExcerptedCount`）。

## 证据附录（2026-12-05）

环境：HEAD 基线 `70b98699`（build 自洽补丁）与后续全部包落地后的工作树。

精确失败栈（均单跑确定性复现）：

1. `ag::turn_runtime::tests::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change`
   - 基线 `70b98699`：`src-tauri/src/ag/turn_runtime.rs:4667` `assertion failed: history_joined.contains(marker)`
   - 当前工作树：同断言（行号漂移至 4669）
2. `ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state`
   - `src-tauri/src/ag/verification.rs:2551`
     `assertion failed: trace.iter().all(|row| row["historyUserVisible"] == true && row["historyHeadVisible"] == true && row["historyTailVisible"] == true)`

基线对照数据：

| 状态 | `cargo test --lib` |
|---|---|
| 基线 `70b98699`（未含任何包改动） | 854 passed / 6 failed |
| 基线 + S1a（`685c4c0`） | 860 passed / 5 failed |
| 全部包落地（当前 HEAD） | **876 passed / 2 failed**（仅剩本 Issue 两条） |

其他包已修复的 4 条失败（`history_fitting_…`、`fixed_runtime_oversize_read_…`、
`output_length_freezes_…`、`ent::gateway::tests::long_output_deadlines_…`）均因容量对齐而转绿，
不属本 Issue 范围。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN`
- `confirmation`: `YES`（2026-12-05 人类「1、2按顺序，按建议方案推进」授权登记并修复）
- 允许（提案）：`src-tauri/src/ag/turn_prompt.rs`、`src-tauri/src/ag/turn_runtime.rs`（用例与必要实现）、
  `src-tauri/src/ag/verification.rs`（夹具断言）、`.governance/issues/AG-TURN-HISTORY-VISIBILITY-01.md`、
  `.governance/active_scope.json`、ADUS（生成）
- 禁止：`cloud/**`、`src/**`、Gate/授权/DiffCard 语义、写盘链路、`docs/01_modules/**` 规则语义变更

## Runtime Report

### 0. final_state

`READY`。两条红线用例通过，Rust 全量 878 passed / 0 failed。

### 1. changed_files

- `src-tauri/src/ag/turn_runtime.rs`：长历史用例的历史提取增加 `role == "assistant"` 兜底。
- `src-tauri/src/ag/verification.rs`：容量场景历史提取同样按 assistant 角色兜底。
- `.governance/issues/AG-TURN-HISTORY-VISIBILITY-01.md`、`.governance/active_scope.json`：台账。

### 2. validation

- `cargo test --lib -- --exact ag::turn_runtime::tests::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state` → 2/2 passed。
- `cargo test --lib` → **878 passed / 0 failed**（修复前 876/2）。
- `npm run governance:audit` → passed（55 checks / 0 failed / 0 findings）。

### 3. 诚实声明

- 本次未改生产历史装配逻辑；结论基于探针实验（消息序列化后 `layer` 为 `null`、assistant 历史 10020 字符确实在请求内）。
- 未做真实窗口/真实 provider 验收，本项目前仅为自动化证据。
