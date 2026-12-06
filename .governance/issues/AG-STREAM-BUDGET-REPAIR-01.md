# Issue Trace · AG-STREAM-BUDGET-REPAIR-01 — 长度截断、模型目录与裁决回传修复

| 项 | 内容 |
|---|---|
| 状态 | BLOCKED（代码与定向自动化完成；仓库既有验证债务未清，见 §验证结果） |
| 严重级别 | P1（模型目录含上游拒绝的模型名；长度截断后重试无扩容；裁决选项不回传） |
| 发现来源 | 2026-12-03 18:43–18:48 用户窗口回合 `t-1796345031787-9` 失败（`AG_GW_STREAM_INCOMPLETE`） |
| 影响模块 | AG / ENT_GW / AG-MODEL-CATALOG / AG-TURN |
| 人类确认 | YES（2026-12-03 19:10「按顺序修复，每一次修复都对修复内容进行拓展审计，保证功能完整，逻辑通畅，无残留」） |

## 1. 用户可见症状

用户请求「生成一个鹈鹕骑自行车的演示」。同一请求的前一回合在 18:43:40 以 `HTTP_400` 失败；换用
`deepseek-v4-pro` 后，回合在第 7 轮以 `AG_GW_STREAM_INCOMPLETE` 失败（错误卡：诊断阶段 runtime；
分类 model_protocol；根因未确认），界面只显示错误，没有正文或修改建议。

## 2. 入口点

- `src/components/ag/DecisionBar.tsx::act` → `src/services/agService.ts::resolveDecisionAndContinue` →
  `ag.resolve_decision` → `src-tauri/src/ag/task_runtime.rs::resolve_decision_with_executor`
- 回合恢复：`src-tauri/src/ag/turn_runtime.rs`（`decision_resume` 分支，构造 `[DECISION RESULT — DATA ONLY]`）
- 模型调用：`src-tauri/src/ag/turn_tool_loop.rs::run_round_loop` →
  `src-tauri/src/ag/turn_core_adapter.rs::execute_round` →
  `src-tauri/src/ag/turn_loop_provider.rs::run_provider_round_with_gate` →
  `src-tauri/src/ent/gateway.rs::stream_round_with_session`
- 模型目录：`cloud/dev-gateway/server.mjs`（`GET /models`）→ `src-tauri/src/ent/gateway.rs::fetch_models`
  → `src-tauri/src/ag/prompt_runtime.rs::model_capacity`

## 3. 相关规则

- BR-AG-VERIFY-001（模型调用门禁与轮次校验）
- BR-AG-STATE-001 / BR-AG-STATE-002（AgentTurn 状态与终态）
- BR-AG-DATA-006（模型注册表来源分层：preset / byok）
- BR-AG-DATA-007（能力模型偏好解析）
- BR-AG-DATA-019（四层模态能力解析）
- BR-ENT-STATE-001（网关流式调用边界）
- BR-ENT-VERIFY-001（门禁裁决）
- BR-SYS-STATE-008 / BR-AG-DATA-003（决策请求与确认语义）

## 4. 相关链路

CLOUD-GATE → AG-TURN → AG-MODEL-CATALOG → AG-DECISION（裁决回传）→ AG-TURN（恢复续跑）

## 5. 生产者块

- `BR-AG-VERIFY-001-EFFECT-AG-AG-TURN-077` 位于 `src-tauri/src/ag/turn_loop_provider.rs`
- `BR-ENT-STATE-001-RB-ENT-CLOUD-INVOKE-002` 位于 `src-tauri/src/ent/gateway.rs`
- `BR-AG-DATA-006-EFFECT-AG-AG-MODEL-CATALOG-006` 位于 `src/store/modelStore.ts`
- `BR-SYS-STATE-008-EFFECT-AG-AG-DECISION-002` / `BR-AG-DATA-003-EFFECT-AG-AG-DECISION-002` 位于 `src-tauri/src/ag/task.rs`
- `BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-005` / `-013` 位于 `src/store/modelStore.ts`

## 6. 消费者块

- `BR-AG-STATE-001-IO-AG-AG-TURN-100` 位于 `src-tauri/src/ag/turn_core_adapter.rs`
- `BR-AG-VERIFY-001-RB-AG-AG-TURN-076`（`await_round_gate`）、`BR-AG-STATE-001-RB-AG-AG-TURN-095`
  （`is_retryable_failure`）位于 `src-tauri/src/ag/turn_loop_provider.rs` / `src-tauri/src/ag/core/resilience.rs`
- `BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-003` 位于 `src-tauri/src/ent/gateway.rs`

## 7. 路径上的空规则块

无新增 `rules: []` 块。既有 `turn_loop_provider` 纯重试策略块由 `BR-AG-STATE-001` 覆盖。

## 8. boundary 假设

- `turn_loop_provider::run_provider_round_with_gate`：`lifecycle_assumption` 未声明；
  `document_snapshot` 不适用（不读写文档）。
- `gateway::stream_round_with_session`：只负责单轮传输与完整性问题归因，不产生授权或终态。
- `task::resolved_decision_receipt`：只回传后端原身份核验的事实，不构成新授权。
- 本次修改不改变上述边界；新增字段只扩展「同一轮次的预算与诊断数据」「同一裁决的事实载荷」。

## 9. 运行时假设

- `caller_context`：`run_provider_round_with_gate` 只在 `ModelStreaming` 状态下调用。
- `runtime_guard`：长度截断重试仅允许 `visible_output_chars == 0` 且 `attempt < 2`。
- 本次修改保持上述守卫；重试仍最多一次，不新增隐式副作用重放。

## 10. 疑似不变量破坏

- 不破坏「长度截断不执行半截参数」：重试仍重新发起完整请求，旧参数不落库、不执行。
- 不破坏「Gate 与 CapabilityGrant 每条调用仍裁决」：预算覆盖只改 `max_tokens` 字段。
- 不破坏「confirm 不等于资源已执行」：裁决回执只增加 `answer` 事实字段。
- 需要确认：模型目录改名后，已保存的旧选择 `deepseek/deepseek-pro` 必须迁移到新键，
  否则用户会在 UI 看到不可用模型（迁移测试覆盖）。
- 需要确认：未知模型仍保持保守容量，只有目录/静态表声明的模型才提升输出预算。

## 11. 验证计划

- `npm run test:plan -- --files <changed_files>` / `npm run test:related -- --files <changed_files>`
- 定向：`src/store/assistRuntime.test.ts`（目录默认项与迁移）、`src/components/ag/AgentUI.test.tsx`
  （模型选择）、`src/services/agRuntime.test.ts`（裁决回传）、`cloud/dev-gateway/providers.test.mjs`
  （目录与截断观测）、Rust `prompt_runtime` / `gateway` / `task` / `task_runtime` / `turn_loop_provider` 单测。
- 链路日志：`turn_event.attempt_failed` 增加 reasoning/completion 占比与重试预算；
  `turn_event.attempt_retry` 增加重试原因；`gw.model_io.*` 增加截断时待定工具名。
- triage：无新增空规则块，不更新 triage 报告。

## 范围结论（Scope Lock 输入）

允许修改的文件：

```
.governance/active_scope.json                 # 本工作包登记
.governance/issues/AG-STREAM-BUDGET-REPAIR-01.md
cloud/dev-gateway/model_catalog.mjs           # 校正 deepseek 预设模型 id 与容量
cloud/dev-gateway/providers.mjs               # 截断时待定工具名/有界预览
cloud/dev-gateway/server.mjs                  # 显式审计开关透传 partialArgumentAudit
cloud/dev-gateway/providers.test.mjs
scripts/test_governance.test.mjs              # 测试基线计数同步
src/store/modelStore.ts                       # 默认预设、旧键迁移、预设覆盖同名 BYOK
src/store/assistRuntime.test.ts
src/services/referencePayload.test.ts         # 目录 rev 6→7 迁移断言
src/components/settings/SettingsModal.test.tsx # 预设模型清单断言（deepseek-chat 已退场）
src/components/ag/AgentUI.test.tsx
src/services/agService.ts                     # 裁决回传 answer
src/services/agRuntime.test.ts
src-tauri/src/ag/prompt_runtime.rs            # deepseek-v4-pro 静态容量
src-tauri/src/ag/core/resilience.rs           # 长度截断/预算拒绝的重试判定
src-tauri/src/ag/turn_loop_provider.rs        # 重试预算与推理占比
src-tauri/src/ag/turn_prompt.rs               # 预算断言跟随真实模型容量（测试）
src-tauri/src/ag/turn_runtime.rs              # 预算/期限断言跟随真实模型容量（测试）
src-tauri/src/ag/turn_events.rs               # trace 白名单
src-tauri/src/ag/task.rs                      # 裁决 answer 落库与回执
src-tauri/src/ag/task_runtime.rs              # IPC answer 解析
src-tauri/src/ag/core/ports.rs                # CoreLlmRequest.max_tokens
src-tauri/src/ag/core/engine.rs               # 构造点补字段
src-tauri/src/ag/turn_core_adapter.rs         # 预算覆盖透传
src-tauri/src/ag/turn_loop_budget.rs          # 构造点补字段
src-tauri/src/ent/gateway.rs                  # 预算覆盖与截断观测透传
```

禁止修改的文件：

```
ADU.md / ADP.md / AGENTS.md / CLAUDE.md
docs/00_core/A-CORE-C-P-01_APC.md
governance.config.json
docs/research/**
src-tauri/src/acct/**  src-tauri/src/ast/**  src-tauri/src/kb/**  src-tauri/src/tpl/**  src-tauri/src/cbt/**
用户文档与用户数据库（workspace.db 只读查询）
```

## 实施与逐项审计记录

### F1 模型目录校正（deepseek-pro → deepseek-v4-pro）

- 现场证据：18:43:40 回合 `t-1796345019791-8` 的持久化错误正文为
  `The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-pro.`
  ——目录里的 `deepseek-pro` 是上游拒绝的模型名，而唯一可用的高档模型 `deepseek-v4-pro`
  不在目录中，于是落到未知模型的 8,192 输出预算，最终触发长度截断。
- 修改：`cloud/dev-gateway/model_catalog.mjs`、`src/store/modelStore.ts`、`src-tauri/src/ag/prompt_runtime.rs`
  统一 `deepseek-v4-pro`（16,384 输出 / 147,456 上下文）；`modelStore` 增加旧键
  `deepseek/deepseek-pro → deepseek/deepseek-v4-pro` 迁移与目录 rev 6→7，并让云端预设覆盖同名
  手工 BYOK 条目（否则旧 BYOK 条目继续无 `limits`，仍走 8k）。
- 审计：`cloud/dev-gateway/providers.test.mjs` 新增目录白名单测试；`assistRuntime.test.ts`
  覆盖旧选择迁移与 BYOK/预设同名覆盖；`SettingsModal.test.tsx`、`referencePayload.test.ts`
  修正退场模型名与 rev 断言；Rust `prompt_runtime::tests` 增加 v4-pro 静态容量断言。

### F2 长度截断重试预算与推理归因（2026-12-03 20:40 按人类要求改为「拆限」策略）

- 20:40 人类指示「限制该拆的就拆掉，不要总是到处撞墙；如没有非常必要，限制直接拆掉」。
  据此移除全部本端预置的输出墙：删除 `MAX_OUTPUT_TOKENS_CEILING`（32,768 钳制）与
  `RETRY_OUTPUT_CEILING_TOKENS`（16,384 重试上限）；DeepSeek 家族（含 v4-pro 与历史
  deepseek-chat）统一 147,000 上下文 / 65,536 输出、回合期限 1,200s、静默 300s；
  未知 BYOK 模型输出由 8,192 抬到 16,384。
- 不再用猜测值当硬限制：新增「先给足、被拒再学」——上游 400/422 明确拒绝 `max_tokens` 时，
  `record_output_limit_rejection` 向下学习一半预算（不低于 1,024）并立即用更小值重试
  （最多两次回退），学习值供后续请求直接使用，绝不抬高。
- 推理占比 ≥60% 仍使用「禁止长篇推理」专用指令；长度截断不再做预算翻倍（无墙可翻）。

- 修改：`CoreLlmRequest` 增加 `max_tokens` 覆盖；`turn_core_adapter` → `stream_round_with_session_and_budget`
  透传（网关不再钳制）；`turn_loop_provider` 长度截断时按推理占比选择纠正指令，输出预算被上游
  拒绝时向下学习并重试；`completionTokens`/`reasoningTokens`/`retryMaxTokens` 写入 trace
  （`turn_events` 白名单同步）。
- 审计：Rust `length_retry_directive_switches_on_reasoning_share`、`rejected_output_budget_is_detected_from_upstream_400`、
  `rejected_output_budget_is_learned_downward_only`；`retry_budget_override_reaches_the_actual_gateway_request_without_local_cap`
  用本地 HTTP 夹具证明覆盖值原样出站且不再被本端钳制；`long_output_deadlines_are_model_scoped_and_still_bounded`
  与 `turn_prompt`/`turn_runtime` 的预算断言改为跟随真实模型容量（不再写死 8,192/39,808）。

### F3 裁决澄清答案回传

- 修改：`ag.resolve_decision` 接受可选 `answer{selectedLabel,freeformText}`（各裁剪 500 字符）；
  `task::persist_decision_answer` 以 `json_set` 写入 `decision_requests.payload_json.resolvedAnswer`，
  只写一次、仅 confirm；`resolved_decision_receipt` 将 `answer` 投影进 `decision-result-v2`。
  前端 `resolveDecision` 透传；删除只在兜底重启路径使用的 prompt 后缀，避免与回执重复且可矛盾。
- 审计：Rust `decision_answer_is_persisted_once_and_projected_into_receipt` 覆盖写入、重放不覆盖、
  cancel 不写；`decision_answer_param_trims_bounds_and_ignores_empty` 覆盖裁剪/上限/空值；
  `agRuntime.test.ts` 覆盖 confirm 携带 answer、cancel 不携带。

### F4 截断时的待定工具可诊断性

- 修改：网关 `pendingArguments` 增加 `toolName`；仅在显式 `partial_argument_audit`（客户端 model-io
  开关）时于 `done` 帧附带 ≤400 字符/条、≤8 条的参数预览；客户端把它从常开观测中剥离，
  只在 model-io 记录 `partial_tool_arguments`。
- 审计：`providers.test.mjs` 验证默认不携带预览、开启后携带且 stage 日志无正文；
  Rust `truncated_capacity_is_observed_without_promoting_pending_arguments_to_tools` 验证工具名
  进入观测、预览不进入常开 trace。

### F5 大交付物单次生成（仅设计留痕，未实现）

本案例的交付物是「一份完整 HTML 幻灯片 + 内联 SVG」，本端没有从零建 PPT 的动作，
模型只能把整个成品塞进一次工具调用。彻底修复需要产品级方案（分段写盘/专用演示生成动作/
明确的单次交付物上限），属于新能力设计，不在本次「不新增产品能力」的修复范围内，
留待独立 Issue Trace。

## 验证结果（2026-12-03）

已通过（与本次改动直接相关；2026-12-03 20:40 拆限调整后复核）：

- `cloud/dev-gateway/providers.test.mjs` 39/39（含目录白名单、截断预览默认关闭/显式开启）。
- `src/store/assistRuntime.test.ts` 24/24（含旧键迁移、BYOK/预设同名覆盖）。
- `src/components/ag/AgentUI.test.tsx` 80/80。
- `src/services/referencePayload.test.ts` 16/16、`src/components/settings/SettingsModal.test.tsx` 4/4。
- `npx tsc --noEmit` exit 0。
- Rust 定向：`prompt_runtime` 17/17、`ag::task::tests` 19/19、`ent::gateway::tests` 28/28，
  以及新增/改造 `length_retry_directive_switches_on_reasoning_share`、`rejected_output_budget_is_detected_from_upstream_400`、
  `rejected_output_budget_is_learned_downward_only`、`retry_budget_override_reaches_the_actual_gateway_request_without_local_cap`、
  `decision_answer_is_persisted_once_and_projected_into_receipt`、`decision_answer_param_trims_bounds_and_ignores_empty`、
  `truncated_capacity_...`、按真实容量改写的 `history_fitting...`/`fixed_runtime_oversize_read...`/`output_length_freezes...` 全部通过。

未通过（均为本次改动之前已存在的仓库债务，未在本 Scope 内修复）：

- `cargo test --lib`：776 passed / 8 failed —— tool_registry、tool_platform、turn_tool_loop、
  verification ×2、doc::routes、ipc::system_tests；其中 verification 的失败断言
  (`estimatedTokens == serializedChars.div_ceil(4)`) 在把用户未提交的 bdocx/model_output 改动
  stash 后仍然复现，证明与本工作包无关。
- `npm test`：20 failed / 1105 passed —— ED 工具条与编辑器、edProjection、workspaceRuntime、
  pptxP0、agRuntime「create document confirmation…」、governance 自测、web_research；
  其中 agRuntime 该项在临时还原 `agService.ts` 后仍失败，证明为基线失败。
- `npm run governance:audit`：exit 1 —— 既有 TEST_FILE_BUDGET_EXCEEDED（ED 29/26、AG 4/3、PRV 3/2）
  与 TEST_SOURCE_OWNER_MISSING（SettingsModal.tsx / SettingsPlaceholders.tsx / sheetNavStore.ts）。
- `npm run test:governance`：2 failed —— ED frontend_owned 29 vs 25、活动 REQ 19 条断言；
  均为既有基线漂移。

结论：`test:related` 在 `npm test` 步骤因上述既有失败退出 1，未继续 Rust 与 audit 步骤；
ADP 判定 SC-04 VALIDATION_BLOCKED，final_state = BLOCKED。
