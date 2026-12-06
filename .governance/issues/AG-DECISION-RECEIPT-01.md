# Issue Trace · AG-DECISION-RECEIPT-01 — 决策回执进入信息流并随回合持久化

| 项 | 内容 |
|---|---|
| 状态 | READY（定向 AG/Rust 验证通过；全量套件存在既有基线失败，见 Runtime Report） |
| 严重级别 | P2（交互可追溯性与审计缺口，不阻断生成） |
| 发现来源 | 2026-12-05 人类检查：DecisionBar 选项卡提交后，信息流不呈现用户实际选择 |
| 影响模块 | AG（前端 store/service/UI + Rust turn payload 序列化） |
| 人类确认 | YES（2026-12-05 人类《实现修复根据建议补全》指令；同日选择「系统回执」形态） |

## 1. 用户可见症状

模型通过 `ask_user_question` / `propose_decision` 发起选项卡后，用户点选或在补充框输入并确认，卡片消失，
但信息流里没有「你选择了什么」的任何记录；自由输入文本同样不可见。取消/拒绝也无痕迹。刷新应用后更无法
从回合历史还原该决策。

## 2. 入口点

`src/components/ag/DecisionBar.tsx::DecisionRequestControls.act` →
`src/services/agService.ts::resolveDecisionAndContinue` → IPC `ag.resolve_decision`（答案持久化在
`decision_requests.payload_json.resolvedAnswer`）→ 原回合 auto-continue；
`src/components/ag/MessageFlow.tsx` 按 `assistantMessage.segments` 渲染回合内时序。

## 3. 相关规则

- BR-AG-UI-001（信息流渲染与回合内时序）
- BR-AG-PERSIST-001（回合历史可恢复；payload 只保存展示缓存）
- BR-SYS-STATE-007 / BR-SYS-STATE-008（等待态与真实状态转移；本任务只读消费裁决结果，不改状态机）

## 4. 相关链路

AG-TURN（主责，决策等待 → 恢复 → 信息流呈现）。

## 5. 生产者块

- `[BR-AG-UI-001-RB-AG-AG-TURN-013]` `src/components/ag/MessageFlow.tsx`（渲染入口，boundary 扩展 decision 段）
- `[BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-003]` `src-tauri/src/ag/history.rs::save_turn`（payload 落库）
- `src/services/agService.ts::resolveDecisionAndContinue`（裁决成功后写入 store 片段；该函数无独立 @GOV，沿用既有裁决链标注）
- `src/store/agStore.ts::addDecisionSegment`（新增 memory 副作用；沿用 `addToolSegment` / `addDiffSegment` 无独立 @GOV 的既有约定）

## 6. 消费者块

- `[BR-AG-UI-001-RB-AG-AG-TURN-013]` `src/components/ag/MessageFlow.tsx`（决策回执内联呈现）
- `src/services/agTurnProjector.ts::hydrateSessionMessages`（恢复 `assistantMessage.segments`，含 decision 段）
- `src-tauri/src/ag/history.rs::TurnSegment`（序列化/反序列化 decision 变体）

## 7. 路径上的空规则块

- 新增 `DecisionReceipt` 为纯展示组件（依据 props 渲染，无业务判断、无副作用），按 ADU §4.3 免 @GOV。
- `addDecisionSegment` 与既有片段追加方法一致，不新增独立 @GOV 块；不产生新的空规则块。

## 8. boundary 假设

- `MessageFlow` 的 `caller_context=messageFlowRender` 成立：只有 `MessageList` 以 assistant 消息片段调用。
- `segments` 为 additive 展示缓存：旧 payload 无 decision 段时保持既有降级布局，不丢失数据。
- `assistantMessage` 锚点存在：实时裁决由 `decisionTurns` 保留原 `assistantMessageId`；锚点缺失时跳过回执，不伪造记录。
- 决策回执不进入 `content`，不被当作模型正文或用户消息。

## 9. 运行时假设

- `resolveDecisionAndContinue` 在裁决成功后、清除 pendingDecision / auto-continue 之前写入回执，保证时序在
  被暂停的 assistant 正文之后、恢复续写之前。
- 同一 `requestId` 只写一次（store 幂等），迟到重放/重复点击不产生重复回执。
- `save_turn` 在本回合后续事件与终态时序列化 `assistantMessage.segments`；Rust 枚举接受 decision 变体。
- 取消/拒绝同样恢复原回合并由模型据实收束；回执显示结果但不改写裁决/权限语义。

## 10. 疑似不变量破坏

- 不新增 `role=user` 消息，不伪造用户回合、标题或历史气泡。
- 不改变 `DecisionRequest` 的 proposed/resolved 生命周期、权限判定、auto-continue 上限与失败处理。
- 不把决策回执写入 prompt/history（history 只读 `content`），避免模型上下文出现第二份互相矛盾的选择。
- 持久化仍只写展示缓存，不写 diff 快照、不写裁决答案副本（答案权威源仍是 `decision_requests`）。

## 11. 验证计划

- Rust：`TurnSegment::Decision` JSON 往返测试（`src-tauri/src/ag/history.rs`，covers BR-AG-PERSIST-001 / BR-AG-UI-001）。
- 组件/状态：`AgentUI.test.tsx` 覆盖回执内联渲染、确认/取消文案与 requestId 幂等（covers BR-AG-UI-001）。
- 运行时：`agRuntime.test.ts` 覆盖真实 `resolveDecisionAndContinue` 写入片段（含 question/选项/自由输入）
  与 `ag.save_turn` payload 携带 decision 段。
- `npm run governance:generate`；`npm run test:plan` / `test:related -- --files <changed_files>`；
  `npm run governance:audit`；TypeScript 类型检查。
- 链路日志序列：AG-TURN 现有 `decision_request_proposed` / `decision_request_resolved` 顺序不变，不新增事件。

## Scope Lock

允许修改的文件：

```
.governance/issues/AG-DECISION-RECEIPT-01.md
.governance/active_scope.json
docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md
docs/00_core/A-CORE-C-R-01_ADUS.md
src-tauri/src/ag/history.rs
src/store/agStore.ts
src/services/agService.ts
src/components/ag/MessageFlow.tsx
src/components/ag/AgentUI.test.tsx
src/services/agRuntime.test.ts
src/styles.css
scripts/test_governance.test.mjs
```

禁止修改的文件：ADU.md、ADP.md、AGENTS.md、CLAUDE.md、APC、
`governance.config.json`、`.governance/test-governance.json`、`cloud/**`、
`src-tauri/src/ag/task.rs`、`src-tauri/src/ag/task_runtime.rs`、`src-tauri/src/ag/turn_runtime.rs`、
`src-tauri/src/ipc/**`，以及未列入允许清单的文件。

> 说明：`.governance/active_scope.json` 顶层当前仍镜像并行工作包 ED-PPTX-BATCH4-01；
> 按 `.governance/issues/PI-FE-29.md` 的先例，本任务不覆写该共享顶层锁，范围以本 Issue 为准，
> 并仅向该文件追加本工作包记录。


## Runtime Report

```text
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/AG-DECISION-RECEIPT-01.md

changed_files:
  - src-tauri/src/ag/history.rs                 # TurnSegment::Decision + JSON 往返测试
  - src/store/agStore.ts                        # TurnSegment decision 类型 + addDecisionSegment（幂等）
  - src/services/agService.ts                   # 裁决成功后投影 decision 段（confirm/cancel）
  - src/components/ag/MessageFlow.tsx           # decision 段内联渲染 + @GOV boundary 扩展
  - src/styles.css                              # 决策回执样式
  - src/components/ag/AgentUI.test.tsx          # 回执渲染/取消文案/requestId 幂等
  - src/services/agRuntime.test.ts              # 真实 resolve 投影、save_turn 载荷、重启恢复
  - scripts/test_governance.test.mjs            # AG 前端用例基线 234→239
  - docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md  # TERM-AG-011 / BR-AG-UI-001 / §3.1 / 变更记录
  - docs/00_core/A-CORE-C-R-01_ADUS.md          # governance:generate 生成
  - .governance/active_scope.json               # 本工作包 Scope 镜像
  - .governance/issues/AG-DECISION-RECEIPT-01.md

scope:
  mode: explicit
  status: confirmed

test_impact:
  selection: frontend-full + rust-full（选择器判定 AG critical + 广泛模块影响）

validation:
  - npm run governance:generate                 # passed（752 @GOV / 139 rules / 2033 cases）
  - npx vitest run src/components/ag/AgentUI.test.tsx -t 决策回执   # passed 2/2
  - npx vitest run src/services/agRuntime.test.ts -t decision       # passed 13/13（含新增 3 项）
  - cargo test --manifest-path src-tauri/Cargo.toml decision_segment_roundtrips  # passed 1/1
  - npm run test:governance                     # passed 30/30
  - npm run governance:audit                    # passed（0 failed checks / 0 findings）
  - npx tsc --noEmit                            # passed
  - npm run build                               # passed（tsc + vite，24.74s）
  - npm run check:colors                        # passed
  - npm run test:related -- --files <changed>   # failed：选择器升级为 npm test，阻断于下列既有基线失败
  - npm test（全量前端）                         # 8 failed / 1184 passed；失败集合是 clean HEAD(af2029d1) 12 项基线失败的子集
  - cargo test（全量 Rust）                      # 876 passed / 2 failed；失败位于既有未提交 AG runtime/verification 改动

semantic_review:
  - BR-AG-UI-001 / MessageFlow boundary: rule 文本已含 decision 回执，boundary 的
    AssistantMessageWithSegments(textToolDiffDecisionRefs) / orderedTextToolDiffDecisionFlow 与
    TERM-AG-011 更新一致，无术语漂移。
  - BR-AG-PERSIST-001 / save_turn boundary: decision 段仍是展示缓存，未复制答案权威源或运行态事实。

stop_conditions:
  - 无（全量套件失败均不在本 Scope，且当前失败集合未超出 clean HEAD 基线失败集合）

unresolved_items:
  - 全量前端 8 项既有失败（ED 编辑器 5、edProjection 1、workspaceRuntime 1、agRuntime 既有 1）；
    clean HEAD af2029d1 同文件复现 12 项失败，本任务未新增失败。
  - 全量 Rust 2 项失败：
    ag::turn_runtime::tests::fixed_runtime_long_history_survives_initial_and_tool_continuation_without_authority_change、
    ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state；
    失败源码位于既有未提交的 AG runtime/verification 改动，本任务未触碰。
  - 决策回执只做展示缓存；后续新回合的模型历史仍不包含该选择（与修改前一致），是否进入模型上下文
    需另立产品/提示词任务。
```
