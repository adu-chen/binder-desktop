---
文档编号：AG-ISSUE-BASELINE-CONVERGENCE-01
文档状态：A
负责模块：AG
文档职责：Agent 1.0 极简基线架构收敛（协议零封套化、工具正交单一化、Diff 块级局部基线与重叠即失效、单 Turn 内置预览同步握手、提示词同相净化）Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-CORE-C-T-01_三态模型.md、A-AG-M-T-01_代理技术设计.md、A-AG-M-T-02_提示词架构设计.md、A-AG-I-P-01_代理接口协议.md、A-AG-M-S-01_代理状态机设计.md、A-DE-M-T-01_DiffEdit技术设计.md
直接承接：Phase 0–4 Agent 1.0 极简基线架构收敛实施工作包
使用边界：定义本次工作包的问题溯源、规则链路、@GOV 守恒、预期行为、验证命令与 Scope Lock；严格固守「模型返回 Diff -> 立即修改前端 LogicalState（受控预览直接进入 LogicalState）」，不引入影子层
变更要求：同步 AG/DE 接口协议与技术设计变更记录、生成派生索引、按阶段执行测试与治理审计
---

# Issue Trace — AG-BASELINE-CONVERGENCE-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `AG-BASELINE-CONVERGENCE-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `IMPLEMENTATION` |
| `status` | `SCOPED` |
| `scope_mode` | `explicit` |
| `confirmation` | `YES`（2026-11-13 人类明确确认「制定精简基线计划」并回复「确认」） |

---

## Expected Behavior

在不引入影子层、严格固守 **「模型返回 Diff -> 立即修改前端 `LogicalState`（受控预览直接进入 `LogicalState`）」**（`BR-CORE-STATE-001`、`A-CORE-C-T-01`）的前提下，分四阶段完成 Agent 1.0 极简基线架构收敛，且每阶段代码重构与系统提示词（System Prompts）清洗 100% 同步：

1. **Phase 0（L1/L2 设计文档与协议规范先行对齐）**：
   - 更新 `A-AG-I-P-01_代理接口协议.md`、`A-AG-M-T-01_代理技术设计.md`、`A-AG-M-T-02_提示词架构设计.md`、`A-AG-M-S-01_代理状态机设计.md`、`A-DE-M-T-01_DiffEdit技术设计.md`，确立：
     - 仅保留 `native-business-tool-v1` 单一原生工具传输协议，新回合免除业务工具 `_binderTurn` Schema 必填负担与纯文本 `<binder-turn-control>` XML 封套强制校验（保留旧历史冻结回合只读兼容解析）；
     - `write_content` 合并入 `propose_edit` 块写入模式，富文档移除 `replace_block` 遗留枚举；
     - Diff 卡采用块级局部指纹基线（Block-Scoped Baseline），后卡写入 `LogicalState` 与前卡目标 `blockId` 重叠时前卡立即进入 `expired` 终态并锁定，废除 `replace_document` 全文覆盖回滚与表格/图片 `tr.replace(0, size)` 全文替换，受控预览事务强制 `addToHistory: false`；
     - `propose_edit` 采用单 Turn 内置预览同步握手（In-Loop Preview Handshake）：工具执行内等待或接收前端 `LogicalState` 预览应用回执，原地刷新后端 `read_ctx` 的 `sessionVersion`/`contentHash`/`blocks` 快照，不再把 Agent 自身提案触发的版本演进误判为 `AG_CONTEXT_RESOURCE_STALE`，并在同一 `AgentTurn` 内无缝继续下一批修改，下线前端 `maybeAutoContinueTask` 伪造 Prompt 开启新 Turn 续跑。
2. **Phase 1（模型协议与意图识别减负 + 提示词首轮瘦身）**：
   - `model_output.rs` / `turn_tool_loop.rs` / `agService.ts`：新回合不再向模型可见工具 Schema 强制注入必填 `_binderTurn`，纯文本直接回复无需包裹 `<binder-turn-control>` XML 封套即可识别为合法 `final` 回复（若模型可选携带仍兼容解析），消除无意义的 `AG_MODEL_CONTROL_MISSING` 协议重审死循环；清理前端流式输出对 `<binder-turn-control>` 的截留延迟。
   - `prompts.rs` / `turn_prompt.rs`：同步删除 `<binder-turn-control>`、`_binderTurn`、`binder_tool_batch`、`executionReceipt` 等控制封套八股指令。
3. **Phase 2（工具集正交收敛 + 提示词工具层同步）**：
   - `tool_registry.rs` / `edit_runtime.rs` / `Editor.tsx`：从新回合模型可见工具清单下线独立的 `write_content`（并入 `propose_edit` 参数归一化支持），清理富文档 `replace_block` 分支，统一单批块操作口径。
   - `prompts.rs` / `bdocx_capabilities.rs`：同步收敛为单一 `propose_edit` 工具说明。
4. **Phase 3（Diff 局部基线、重叠即时失效与局部精准回退）**：
   - `deService.ts` / `Editor.tsx` / `edBlockOps.ts` / `edTableOps.ts` / `edImageOps.ts` / `de/routes.rs` / `de/lifecycle.rs`：
     - 将 `expireStalePendingForPath` 的全文档 `baseSessionVersion` 一刀切失效改为按目标 `blockId` 集合与局部块指纹判定；
     - 后卡写入 `LogicalState`（或用户编辑）与前序 `pending` 卡的 `targetBlockIds` 重叠时，立即将前卡置为 `expired` 终态并移除过期装饰、锁死按钮；
     - 移除 `deService.ts::rejectDiff` 中 `replace_document` 全文快照回滚，改为局部块快照还原；将 `edTableOps.ts` 与 `edImageOps.ts` 中的 `tr.replace(0, doc.content.size, ...)` 改为目标节点局部 `tr.replaceWith`；所有受控预览事务设置 `tr.setMeta("addToHistory", false)`。
5. **Phase 4（单 Turn 内置预览同步握手与自动执行合一 + 提示词终极精简）**：
   - `turn_tool_loop.rs` / `turn_runtime.rs` / `task.rs` / `turn_control.rs` / `agService.ts`：
     - 在 `propose_edit` 执行链内完成预览回执同步与后端 `read_ctx` 原地刷新（将最新 `sessionVersion`、`contentHash`、`createdBlockIds` 回注 `propose_edit` ToolResult），允许模型在同一 `AgentTurn` 内连续发起下一批 `propose_edit`；
     - 下线前端 `maybeAutoContinueTask` 伪造用户消息 `"继续完成当前任务..."` 开启新 Turn 的脆弱轮询机制；
     - `prompts.rs` / `turn_prompt.rs`：更新为单 Turn 基于 `propose_edit` 返回的最新 `blockId` 与 `sessionVersion` 连续执行的精简指令。

---

## 1. 用户可见症状

1. **控制封套负担重、误判率高**：模型每次调用工具必须在参数顶层填写完整 `_binderTurn`，每次自然语言回复必须拼接 `<binder-turn-control>` XML，一旦漏写即触发 `AG_MODEL_CONTROL_MISSING` 重试甚至 `AG_MODEL_CORRECTION_LIMIT` 报错中断，且前端流式输出因拦截 XML 封套出现明显卡顿。
2. **工具语义重叠与多批自动续写割裂**：`write_content` 与 `propose_edit` 并存导致模型选型混乱；长文档分批编辑在第一批 `propose_edit` 后强制中断当前 Turn（`waiting_preview`），依靠前端轮询 DOM 并伪造用户 Prompt 开启新 Turn 续跑，且同 Turn 内版本推进会触发 `AG_CONTEXT_RESOURCE_STALE` 自杀。
3. **多 Diff 卡基线与回退互相踩踏**：Diff 卡绑定全文档 `baseSessionVersion`，导致修改第二段会误杀第一段的卡；或者后卡覆盖前卡同一段落时前卡未立即 `expired`，用户对前卡点「拒绝」要么报指纹错误，要么触发 `replace_document` 全文覆盖把后续修改全部抹除；表格/图片操作采用 `tr.replace(0, size)` 全文替换破坏未触碰块的稳定状态。

---

## 2. 入口点

| # | 入口 | 位置 | 说明 |
|---|---|---|---|
| E1 | 模型输出解析与工具 Schema 装饰 | `src-tauri/src/ag/model_output.rs`（`decorate_tool_definitions` / `finalize_round_output` / `extract_turn_control`） | 移除 `_binderTurn` 必填注入与 `<binder-turn-control>` 强制阻断，直接工具调用与纯文本回复原生直通 |
| E2 | 回合工具循环与内置预览握手 | `src-tauri/src/ag/turn_tool_loop.rs`（`run_round_loop` / `execute_tool_call` / `validate_round_response`）、`src-tauri/src/ag/turn_runtime.rs`（`refresh_agent_context`） | `propose_edit` 执行后原地同步预览回执并刷新 `read_ctx`，同 Turn 连续执行，消除 `AG_CONTEXT_RESOURCE_STALE` 与跨 Turn 伪造续跑 |
| E3 | 工具注册表与编辑提案编译 | `src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/edit_runtime.rs`、`src-tauri/src/ag/edit_support.rs`、`src-tauri/src/ag/bdocx_capabilities.rs` | 将 `write_content` 合并入 `propose_edit`，清理富文档 `replace_block` 枚举，统一批次上限 |
| E4 | 系统提示词与回合动态提示词装配 | `src-tauri/src/ag/prompts.rs`、`src-tauri/src/ag/turn_prompt.rs`、`src-tauri/src/ag/prompt_runtime.rs` | 随 Phase 1–4 同步剥离封套八股、冗余工具说明与跨 Turn 补丁指令 |
| E5 | 前端 Agent 流式消费与预览回执 | `src/services/agService.ts`、`src/store/agStore.ts` | 简化流式文本缓冲，升级 `acknowledgePreview` 内置握手，下线 `maybeAutoContinueTask` 伪造 Prompt 续跑 |
| E6 | Diff 局部基线、重叠即失效与局部回退 | `src/services/deService.ts`、`src/components/ed/Editor.tsx`、`src/services/edBlockOps.ts`、`src/services/edTableOps.ts`、`src/services/edImageOps.ts`、`src-tauri/src/de/{routes.rs,lifecycle.rs}` | 块级局部指纹基线、后卡重叠前卡立即 `expired`、废除 `replace_document` 全文回退与表格/图片全文 `tr.replace(0, size)`、预览事务 `addToHistory: false` |

---

## 3. 相关规则

| 规则 / 约束 | 约束内容 | 本次影响 |
|---|---|---|
| `BR-CORE-STATE-001` / `002` / `003` | 三态模型：已有 `LogicalState` 时受控预览直接进入 `LogicalState` 并渲染绿框，接受仅确认、拒绝局部回滚、保存落盘 | **核心铁律固守**：不引入影子层；强化局部块基线、重叠即失效、局部回滚与 Undo 栈隔离 |
| `BR-AG-STATE-001` / `002` / `005` | 代理回合生命周期、逐工具 `CapabilityGrant` 硬事实算权、终态如实结算 | 保持并强化：单 Turn 内连续完成多批 `propose_edit`，每次工具请求仍按最新事实重算 `CapabilityGrant` |
| `BR-AG-DATA-001` / `002` / `004` / `005` / `008` | 上下文组装、四层提示词骨架、当前轮优先与 `IntentResult`、版本化 `AgentContextFacts` | 保持：简化 `IntentResult` 从原生工具调用/回答派生，后端在自身提案预览后合法演进 `read_ctx` |
| `BR-AG-DATA-009` / `010` / `011` / `012` / `013` | `propose_edit` 载荷互斥、块操作预算、回执同源、提案结果投影、响应前置校验 | 合并 `write_content` 入 `propose_edit`；`BR-AG-DATA-012` 升级支持同 Turn 预览同步回执；`BR-AG-DATA-013` 免除新回合 XML 控制封套强制要求 |
| `BR-DE-DATA-001` / `002` / `003`、`BR-DE-STATE-001` / `002` | Diff 生成、载荷、多卡并存冲突、终态裁决与外部变更过期 | 强化块级局部指纹基线（非重叠块修改不误杀）、后卡覆盖前卡目标块立即置前卡 `expired`、禁止 `replace_document` 全文覆盖回滚后置修改 |
| `BR-ED-DATA-001` / `003` / `007`、`BR-ED-STATE-001` | `blockId` 稳定锚定、图片与表格结构化编辑、编辑事务状态 | 表格/图片操作改为节点级局部 `tr.replaceWith`，受控预览事务强制 `addToHistory: false` |
| `X-SEQ-001`、`X-FORBID-004` / `005` / `006` | 门禁前置、workspace 限界、不绕过 ED、AI 写内容必经 DE Diff | 100% 严格保持 |

---

## 4. 相关链路

```
AG-TURN（回合组装 / Gate / 原生流式输出 / 单 Turn 多批连续编排）
  ──▶ AG-TOOL（CapabilityGrant 硬事实算权 / propose_edit 单一写入口 / 内置预览同步握手）
  ──▶ DE-DIFF（ProposalBatch 生成 / 块级局部指纹基线 / 前后卡重叠立即 expired / 局部精准回退）
  ──▶ ED-EDIT & ED-DECOR（受控预览直接写入 LogicalState / addToHistory:false / 节点级局部替换 / 绿框装饰）
```

---

## 5. 生产者块

| `@GOV` codes | 位置 |
|---|---|
| `BR-AG-DATA-004-DATA-AG-AG-TOOL-061`、`BR-AG-DATA-004-GUARD-AG-AG-TURN-047`、`BR-AG-STATE-001-GUARD-AG-AG-TURN-047` | `src-tauri/src/ag/model_output.rs` |
| `BR-AG-DATA-004-DATA-AG-AG-TURN-062`、`BR-AG-STATE-002-EFFECT-AG-AG-TOOL-038`、`BR-AG-DATA-011-DATA-AG-AG-TOOL-062`、`BR-AG-DATA-012-DATA-AG-AG-TOOL-063`、`BR-AG-STATE-005-EFFECT-AG-AG-TURN-071`、`BR-AG-DATA-013-RB-AG-AG-TOOL-065`、`BR-AG-STATE-002-RB-AG-AG-TOOL-067/068/069/072/078/085/018` | `src-tauri/src/ag/turn_tool_loop.rs` |
| `BR-AG-DATA-008-GUARD-AG-AG-TURN-042/052/053`、`BR-AG-STATE-001-API-AG-AG-TURN-018` | `src-tauri/src/ag/turn_runtime.rs` |
| `BR-AG-DATA-002-DATA-AG-AG-TURN-031`、`BR-AG-DATA-008-DATA-AG-AG-TURN-031` | `src-tauri/src/ag/turn_prompt.rs` |
| `BR-AG-STATE-002-DATA-AG-AG-TOOL-039`、`BR-AG-STATE-002-GUARD-AG-AG-TOOL-033/035`、`BR-AG-DATA-009-*`、`BR-AG-DATA-010-*` | `src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/edit_runtime.rs`、`src-tauri/src/ag/edit_support.rs` |
| `BR-CORE-STATE-001-EFFECT-DE-DE-DIFF-005`、`BR-DE-STATE-002-GUARD-DE-DE-DIFF-002`、`BR-DE-DATA-003-GUARD-DE-DE-DIFF-006` | `src-tauri/src/de/routes.rs`、`src-tauri/src/de/lifecycle.rs` |
| `BR-ED-DATA-007-RB-ED-ED-EDIT-018`、`BR-ED-DATA-007-EFFECT-ED-ED-EDIT-014` | `src/services/edTableOps.ts` |
| `BR-ED-DATA-001-EFFECT-ED-ED-EDIT-022/023/025`、`BR-ED-DATA-003-EFFECT-ED-ED-EDIT-022/023/025` | `src/services/edImageOps.ts` |

---

## 6. 消费者块

| `@GOV` codes / 消费者位置 | 消费内容 |
|---|---|
| `BR-AG-DATA-008-DATA-AG-AG-TURN-041/054`、`BR-AG-DATA-001-EFFECT-AG-AG-TURN-005/006`、`BR-SYS-STATE-007-EFFECT-AG-AG-TURN-060/035`（`src/services/agService.ts`） | 消费后端 `AgTurnEvent` 流、执行预览回执握手、更新 `agStore` |
| `BR-CORE-STATE-001-EFFECT-DE-ED-EDIT-010`、`BR-CORE-STATE-003-EFFECT-DE-ED-EDIT-011`、`BR-CORE-STATE-001-API-DE-DE-DIFF-001`（`src/services/deService.ts`） | 消费 `DiffProjection`、管理局部块指纹基线、执行重叠即 `expired` 与局部回滚 |
| `BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001`（`src/components/ed/Editor.tsx`、`src/services/edBlockOps.ts`） | 将 `propose_edit` 产出立即写入 `LogicalState`（`addToHistory: false`）、挂载绿框装饰并向后端发送预览已应用回执 |

---

## 7. 路径上的空规则块

路径上不存在未分类或新增的 `rules: []` 块，无需新增 `triage` 记录；本次修改保持既有 `@GOV` 块与规则映射完整守恒。

---

## 8. boundary 假设

路径涉及的 `@GOV` 块未声明显式 `lifecycle_assumption=` 或 `document_snapshot=` 键值对；按各 `boundary:` 声明的等价边界核验如下：

| 相关 `@GOV` boundary 声明 | 边界语义 | 本次修改后是否成立 |
|---|---|---|
| `model_output.rs` / `turn_tool_loop.rs`（`BR-AG-DATA-004` / `013`） | 解析模型输出为结构化控制与工具请求，拒绝空回答或未完成结构计划 | **成立**：免除冗余 XML/JSON 封套后，由原生工具调用与文本回复直接派生默认 `IntentResult` 与 `ModelTurnControl`，守卫语义不变 |
| `turn_runtime.rs`（`BR-AG-DATA-008`） | 校验并刷新已打开文档 `LogicalState` 快照，防止外部未知漂移 | **成立**：区分外部未知修改与同 Turn 内 Agent 自身 `propose_edit` 预览握手演进，后者经版本/哈希核对后合法推进 `read_ctx` |
| `deService.ts` / `Editor.tsx`（`BR-CORE-STATE-001` / `BR-DE-STATE-001` / `BR-DE-DATA-003`） | 已有 `LogicalState` 时预览直接写入 `LogicalState`；拒绝时只回滚本卡目标；重叠冲突卡转 `expired` | **强化成立**：彻底消除全文 `replace_document` 误回滚与全文档版本号一刀切误杀 |
| `edTableOps.ts` / `edImageOps.ts`（`BR-ED-DATA-007` / `003`） | 表格与图片结构化编辑事务 | **强化成立**：由 `tr.replace(0, size)` 全文替换收敛为目标节点局部 `tr.replaceWith`，保护其余块 `blockId` 与装饰 |

---

## 9. 运行时假设

路径 `@GOV` 块未声明显式 `caller_context=` 或 `runtime_guard=` 字段；按实际运行时前条件与不变量核验如下：

| 运行时前条件 / 守卫 | 约束要求 | 本次修改影响 |
|---|---|---|
| **门禁前置（`X-SEQ-001` / `BR-AG-VERIFY-001`）** | 每次 provider 流式调用前必经 `SM-SYS-01 GatePassed` | **100% 保持**：单 Turn 内工具续调同样每次经过 `await_round_gate` |
| **硬事实算权（`BR-AG-STATE-002`）** | 每个工具调用前重新计算 `CapabilityGrant` | **100% 保持**：不因协议去封套而放宽任何工具权限或路径限界 |
| **三态铁律（`BR-CORE-STATE-001`）** | 模型返回 Diff 立即进入 `LogicalState`，接受仅确认、保存才落盘 | **100% 保持并加固**：预览事务隔离 Undo 栈，后卡覆盖前卡块立即令前卡 `expired` 锁定 |

---

## 10. 疑似不变量破坏

1. **历史已持久化回合兼容风险**：
   - 旧历史或测试中可能存在 `binder-tool-batch-v1` 或带 `<binder-turn-control>` / `_binderTurn` 的消息。
   - **对策**：`model_output.rs` 保留对可选 `<binder-turn-control>` 与可选 `_binderTurn` 的静默兼容提取（若出现则剥离不污染可见正文，若不出现则按原生调用/文本自动构建默认 `ModelTurnControl`），且保留 `write_content` 在后端执行入口的参数归一别名兼容，确保历史恢复与既有契约测试平滑过渡。
2. **`@GOV` 与测试覆盖守恒风险**：
   - 修改 `model_output.rs`、`turn_tool_loop.rs`、`tool_registry.rs`、`deService.ts` 时若误删 `@GOV` 块会导致 `governance:audit` 报错。
   - **对策**：所有既有 `@GOV` 块完整保留并对齐更新后的函数实现；每个阶段完成后执行 `npm run governance:generate && npm run governance:audit`。

---

## 11. 验证计划

- 运行 `npm run governance:generate` 与 `npm run governance:audit -- --issue .governance/issues/AG-BASELINE-CONVERGENCE-01.md` 验证文档、规则映射与 `@GOV` 零违规；
- 运行 `npm run test:governance` 验证测试治理注册表与资产完整性；
- 运行 `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::` 与 `cargo test --manifest-path src-tauri/Cargo.toml --lib de::` 验证后端协议解析、工具正交、单 Turn 预览握手与 Diff 生命周期；
- 运行 `npx vitest run src/services/agRuntime.test.ts src/services/deRuntime.test.ts src/services/edOperations.test.ts src/services/edRuntime.test.ts src/components/ag/AgentUI.test.tsx` 验证前端流式展示、块级局部基线、前后卡重叠即失效、局部回退与节点级表格/图片替换；
- 按实际 `changed_files` 运行 `npm run test:plan -- --files ...` 与 `npm run test:related -- --files ...`。

---

## Validation Commands

```bash
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
npm run governance:generate
npm run governance:audit -- --issue .governance/issues/AG-BASELINE-CONVERGENCE-01.md
npm run test:governance
cargo test --manifest-path src-tauri/Cargo.toml --lib ag::
cargo test --manifest-path src-tauri/Cargo.toml --lib de::
npx vitest run src/services/agRuntime.test.ts src/services/deRuntime.test.ts src/services/edOperations.test.ts src/services/edRuntime.test.ts src/components/ag/AgentUI.test.tsx
```

---

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
confirmation: YES
scope_reason: 人类已确认 Agent 1.0 极简基线架构收敛计划（Phase 0 ~ Phase 4），授权同步 L1/L2 设计协议并实施 AG/DE/ED 协议减负、工具正交、局部基线重叠即失效、单 Turn 内置预览同步握手与提示词同相净化。
allowed_files:
  - .governance/active_scope.json # 更新活跃工作包与允许范围
  - .governance/issues/AG-BASELINE-CONVERGENCE-01.md # 本次任务 Issue Trace 与 Scope Lock
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 自动刷新派生索引
  - docs/00_core/generated/** # 自动生成产物
  - docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md # Phase 0 协议收敛同步
  - docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md # Phase 0 技术设计收敛同步
  - docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md # Phase 0 提示词架构同步
  - docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md # Phase 0 状态机设计同步
  - docs/01_modules/AG/A-AG-X-L-04_代理1.0开发与验证计划.md # 开发与验证计划记录同步
  - docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md # Phase 0 Diff 局部基线与重叠即失效同步
  - shared/bdocx-agent-capabilities.json # BDocx 能力清单批次口径对齐
  - src-tauri/resources/bdocx-agent-capabilities.json # BDocx 资源能力清单对齐
  - src-tauri/src/ag/** # AG 模块后端实现与内联单测
  - src-tauri/src/de/** # DE 模块后端实现与内联单测
  - src-tauri/src/ipc/mod.rs # IPC 命令与事件契约
  - src-tauri/src/ipc/system_tests.rs # IPC 集成测试
  - src/services/agService.ts # 前端 AG 服务与内置预览握手
  - src/services/agRuntime.test.ts # 前端 AG 运行时测试
  - src/services/deService.ts # 前端 DE 局部基线、重叠即失效与局部回滚
  - src/services/deRuntime.test.ts # 前端 DE 运行时测试
  - src/services/edService.ts # 前端 ED 服务
  - src/services/edBlockOps.ts # 结构化块操作与局部逆向回退
  - src/services/edTableOps.ts # 表格节点级局部替换
  - src/services/edImageOps.ts # 图片节点级局部替换
  - src/services/edStyleOps.ts # 样式局部应用与回退
  - src/services/edOperations.test.ts # ED 结构化操作单测
  - src/services/edRuntime.test.ts # ED 运行时单测
  - src/store/agStore.ts # AG 状态存储
  - src/store/deStore.ts # DE 状态存储
  - src/components/ed/Editor.tsx # 编辑器受控预览写入 LogicalState 与回执
  - src/components/ag/** # AG 面板组件与测试
  - scripts/test_governance.test.mjs # 测试治理基线计数同步
  - src-tauri/src/doc/native_docx.rs # 既有工作树未提交改动保留（本次不触碰）
  - src-tauri/src/doc/routes.rs # 既有工作树未提交改动保留（本次不触碰）
  - src-tauri/src/lib.rs # 既有工作树未提交改动保留（本次不触碰）
  - src/services/docService.ts # 既有工作树未提交改动保留（本次不触碰）
forbidden_files:
  - ADU.md # L0 治理文档禁止修改
  - ADP.md # L0 治理文档禁止修改
  - AGENTS.md # L0 治理文档禁止修改
  - docs/00_core/A-CORE-C-P-01_APC.md # APC 宪章禁止修改
  - governance.config.json # 治理配置禁止修改
```
