# DeepSeekHarness (DSH) vs. Binder — Agent 能力三层划分与技术对比审计

- **文档定位**：L4 外部参考与技术审计文档（只读对比原料，不替代 Binder 设计文档或治理规则）
- **审计日期**：2026-11-21
- **审计对象**：
  - `deepseek-harness/`（DSH 参考仓库）
  - `src-tauri/src/` + `src/` + `cloud/`（Binder 仓库，不含 `deepseek-harness/`）
- **状态标注约定**：文中严格区分 **已接线运行态（Wired）**、**可选启用（Opt-in）**、**实验态（Experimental）** 与 **休眠/未接线态（Dormant）**。

---

## 1. 独立对比的边界划分逻辑（三层切分模型）

DSH 是纯粹的通用 Agent 引擎（将 Agent 能力拆分为极细的插件包），而 Binder 是一个完整的垂直桌面写作应用（编辑器、原生文档引擎、流式分页预览、工作台与 Agent 共处同一仓库）。直接按整仓或按业务模块数量横向对比会造成口径失真。

为确保两个项目的 Agent 能够**完全独立、同口径对比**并直接服务后续架构演进，统一采用 **「三层切分模型」**：将「纯 Agent 内核」与「宿主应用环境」彻底拆开，中间显式保留「宿主适配层（Host Seam）」。

| 层级 | 判别标准 | Binder 归属 | DeepSeekHarness 归属 | 对比策略 |
|---|---|---|---|---|
| **层 A：宿主产品层**<br>*(Host App)* | 即使**彻底移除 AI/Agent**，产品依然需要存在的基础能力 | `ED`（TipTap 富文本编辑器）、`DOC`（纯 Rust 原生 OOXML 引擎）、`PRV` + `documentLayout`（原生 DOCX/PPTX 预览与分页）、`WS`（常规文件树/文件 I/O/时间轴 UI）、`ACCT` | `packages/client`（Web UI 壳）、`apps/*`（CLI/Desktop/Web 壳）、`packages/{host,api,typert,boot,bundle,sdk,acp}`（通信与启动壳）、OS 本身 | **剔除出 Agent 能力对比**（仅在全仓体量对比中计入） |
| **层 B：纯 Agent 内核层**<br>*(Agent Harness Core)* | **与具体宿主业务无关**的通用 Agent 运行机制（只关心回合、循环、模型、上下文/压缩、工具调度协议、授权策略、任务编排、持久化与回放） | `src-tauri/src/ag/` 通用运行时部分、`src-tauri/src/ent/` + `cloud/dev-gateway/`、`src-tauri/src/ag/history.rs` + `db/mod.rs`（Agent 表）、`src-tauri/src/cbt/`（规划中的多步构建状态机，当前未接线） | `packages/core/*`、`packages/llm/*`、`packages/preset/*`、`packages/context/*`、`packages/compaction/*`、`packages/session-query/*`、`packages/{plan,todo,goal,schedule,subagent,team,workflow,jobs,guard}/*`、`packages/{interaction,credentials}/*`、`packages/{session,attachment,telemetry}/*`、`packages/test-support/llm-replay` | **核心 1:1 独立对比区**（6 大对称子模块逐项对齐） |
| **层 C：宿主适配层**<br>*(Domain Tool & UI Seam)* | 回答**「Agent 如何感知宿主世界、如何受控修改宿主世界」**的领域工具与交互胶水 | `ag/blocks.rs`（`LogicalState` 优先读取）、`ag/edit_*_runtime.rs` + `bdocx_capabilities.rs`（BDocx 块/表/图操作）、`DE`（`ChangeProposal`/`PendingDiff`/`DiffCard`）、`workspace/operation.rs`（`WorkspaceOperationPlan`/`CreateDocumentBundle`）、`REF`（`@mention` 冻结引用注入）、`ag/assist*`（`Autocomplete`/`InlineAssist`）、`ast/`（用户显式记忆引用） | `packages/{fs,shell,subprocess,ssh,terminal,ptc-runtime,lsp,web,document,deliverables,skill,mcp,extensions,connector,spill,sandbox,computer-use,browser-use}/*`、`native/system`（Landlock）、`packages/experimental/*`（`auto-review`, `hook-protocol`, `worktree`, `timeline`, `cua*`, `browser-use-*` 等） | **不比工具数量，只比“抽象与解耦方式”** |

> **关键结构观察**：DSH 在代码组织上已将层 B 与层 C 通过 Cordis Capability Seam 显式隔离；Binder 目前的 `src-tauri/src/ag/` 同时承载了层 B（通用回合/循环/授权/预算内核）与层 C（BDocx/DE/WorkspaceOperation 领域工具适配）。按三层模型审视后，两者的对比口径与未来解耦边界都非常清晰。

---

## 2. 体量大小对比（全仓口径 vs. Agent 子系统口径）

> **统计口径**：剔除 `.git`、`node_modules`、`target`、`dist`、`vendor`、`snapshots` 等外部依赖与产物目录。针对 Binder 的 Rust 代码，已将 `#[cfg(test)]` 内联单元测试从生产代码中精确拆分。

### 2.1 全仓体量对比

| 指标 | DeepSeekHarness (`deepseek-harness`) | Binder (`binder`，不含 `deepseek-harness`) | 体量比 (DSH : Binder) |
|---|---:|---:|---:|
| **代码文件总数** | 8,244 个 | 413 个 | **20.0 : 1** |
| **生产代码行数 (Prod LOC)** | 744,691 行 | ~150,293 行 | **5.0 : 1** |
| **测试代码行数 (Test LOC)** | 996,665 行 | ~62,672 行（含 Rust `#[cfg(test)]` 41,822 行） | **15.9 : 1** |
| **代码总行数 (Prod + Test)** | **1,741,356 行** | **212,965 行** | **8.2 : 1** |
| **测试 / 生产代码比** | **1.34 : 1**（仓库强制 100% 单测覆盖门禁） | **0.42 : 1** | — |
| **Markdown 文档体量** | 5,039 篇 / 461,782 行 | 405 篇 / 74,135 行 | **6.2 : 1** |
| **主力技术栈** | TypeScript (95%+) + Python SDK + 少量 C++/Rust Native | Rust (46%, 97K 行) + TypeScript/React (53%, 113K 行) + Node Gateway | TS Monorepo vs. Rust/React 桌面端 |

### 2.2 Agent 子系统（层 B + 层 C）体量拆分

#### DeepSeekHarness Agent 子系统

| 分类 | 对应层级 | 生产文件 / 行数 | 测试文件 / 行数 | 合计行数 |
|---|---|---:|---:|---:|
| 1. 核心运行时 + LLM + Preset (`core`, `llm`, `preset`) | 层 B | 153f / 31,286 行 | 194f / 65,196 行 | 96,482 行 |
| 2. 上下文、压缩、会话检索 (`context`, `compaction`, `session-query`) | 层 B | 73f / 13,841 行 | 52f / 25,984 行 | 39,825 行 |
| 3. 规划、多 Agent、工作流、守护 (`plan`, `todo`, `goal`, `schedule`, `subagent`, `team`, `workflow`, `jobs`, `guard`) | 层 B | 117f / 23,977 行 | 165f / 53,251 行 | 77,228 行 |
| 4. 会话持久化、附件、遥测 (`session`, `attachment`, `telemetry`) | 层 B | 145f / 24,103 行 | 166f / 41,334 行 | 65,437 行 |
| 5. 沙箱、审批、凭据 (`sandbox`, `interaction`, `credentials`) | 层 B/C | 45f / 9,193 行 | 56f / 14,578 行 | 23,771 行 |
| 6. 工具、执行器、MCP、Skill、Extensions、Spill | 层 C | 311f / 77,489 行 | 342f / 89,498 行 | 166,987 行 |
| **DSH Agent 稳定核心小计 (1–6)** | 层 B+C | **844f / 179,889 行** | **975f / 289,841 行** | **469,730 行** |
| 7. 实验态 Agent 能力 (`packages/experimental/*`) | 层 B/C (Exp) | 908f / 148,345 行 | 709f / 162,663 行 | 311,008 行 |
| **DSH Agent 全量小计 (1–7)** | 层 B+C | **1,752f / 328,234 行** | **1,684f / 452,504 行** | **780,738 行** |

#### Binder Agent 子系统

| 模块 | 对应层级 | 文件数 | 生产行数 | 测试行数 | 合计行数 | 接线状态 |
|---|---|---:|---:|---:|---:|---|
| `AG` 核心（Rust `src-tauri/src/ag/`） | 层 B+C | 41f | 21,049 行 | 27,036 行 | 48,085 行 | 已接线运行 |
| `AG` 前端（`components/ag`, `agService`, `ag/assist/modelStore`） | 层 B/C UI | 22f | 8,039 行 | 6,126 行 | 14,165 行 | 已接线运行 |
| **Binder AG 核心小计 (Rust + TS)** | — | **63f** | **29,088 行** | **33,162 行** | **62,250 行** | — |
| `DE` DiffEdit（Rust + TS） | 层 C | 13f | 3,393 行 | 2,763 行 | 6,156 行 | 已接线运行 |
| `REF` 引用注入（Rust + TS） | 层 C | 8f | 1,354 行 | 892 行 | 2,246 行 | 已接线运行 |
| `ENT` + `cloud/dev-gateway` | 层 B | 16f | 1,529 行 | 3,124 行 | 4,653 行 | 已接线运行 |
| `WS` 资源操作计划 (`workspace/operation.rs`) | 层 C | 1f | 3,555 行 | 1,044 行 | 4,599 行 | 已接线运行 |
| 休眠/部分接线模块 (`ast`, `cbt`, `kb`, `tpl`) | 层 B/C | 15f | 1,136 行 | 810 行 | 1,946 行 | 仅 `ast.list_entries` 接线 |
| **Binder Agent 强耦合全量小计** | 层 B+C | **116f** | **40,055 行** | **41,795 行** | **81,850 行** | — |

### 2.3 体量对比的核心结论

1. **全仓结构占比完全不同**：Binder 约 **62%** 的代码在层 A（`ED` / `DOC` / `PRV` / `WS`），Agent 相关（层 B+C）占 **38%**；DSH 没有富文本编辑器和 OOXML 引擎，Agent 相关包占全仓 **45%**，其余为多端壳层与 BFF。
2. **单 Agent 核心循环体量接近 1 : 1**：DSH `core + llm + preset` 生产代码 **31.3K 行**，Binder `AG` 核心（Rust+TS）生产代码 **29.1K 行**（其中 Rust 后端 21.0K 行）。
3. **4.5× ~ 8.2×（生产代码）的体量差来自横向能力广度**：DSH 在多 Agent/Subagent/Team/Workflow、三层 Compaction、PTC 执行器、MCP/Skills、跨平台 OS 沙箱、Shell/LSP/SSH/Browser/CUA 等平台上投入了大量独立包；且 DSH 仓库执行 **100% 单元测试覆盖率门禁**，测试代码量接近生产代码的 1.34 倍。

---

## 3. 层 B（纯 Agent 内核）6 大对称子模块 1:1 对比

剥离宿主产品（层 A）与具体领域工具（层 C）后，两个项目的 Agent 内核在以下 **6 个对称子模块**上可直接逐项对比：

### 3.1 循环与回合引擎（Turn & Loop Runtime）

| 对比维度 | DeepSeekHarness | Binder |
|---|---|---|
| **核心实现** | `ReactLoopAgent` (`packages/core/agent-loop/src/agent.ts`) + Per-Agent `Scope` (`packages/core/scope`) | `SM-AG-01` + `SM-AG-02` (`src-tauri/src/ag/{turn.rs,tool.rs,turn_tool_loop.rs,turn_control.rs}`) |
| **运行态与准入** | `idle` / `maintenance` / `running` 三态；每个 Agent 拥有独立 `agent.ctx`，销毁时自动卸载局部工具与监听 | 仅允许 `agent-edit-1.0` `RuntimeProfile`（未知 profile 失败关闭）；单会话单活跃 `AgentTurn`；`TerminalLatch` CAS 保证单终态 |
| **输入调度** | **双队列持久化 Inbox**（`next-turn` / `next-step`）：支持运行中实时 `steer()` 插队、`followup()` 排队、`inject()` 静默注入 | **挂起/恢复模型**：无运行中 `steer`；`AwaitingClarification` / `AwaitingDecision` 挂起内存 `AgentTurnRuntimeCheckpoint`，确认后恢复同一 `turn_id` |
| **循环边界** | 无硬编码步数上限；依赖 `max-tokens`、工具主动 `concludeTurn()`、`repeat-tool-reminder`、`timeout-policy` | 无固定数字轮次上限；依赖每轮前置完整 Prompt Token 预算门检（默认 48K / `deepseek-flash` 147K）、单轮/空闲超时、协议纠偏收敛 (`tools_frozen`) 与 `end_after_diff` 单段收束 |
| **重试与取消** | `agent/request-error` 驱动 `llm-retry`（指数退避+抖动）；流崩溃时 `ToolCallRecovery` 自动补写合成 `tool/result`；4 种取消原因 (`user`/`parent`/`disposed`/`hook`) | 无自动透明重试；`CapabilityExecutionFactV1` 持久化 `Started`/`Settled`，未决写效应以 `AG_EFFECT_PENDING` 阻断防重放；`ag_cancel_turn` 经 `cancel_settlement.rs` 统一结算 |

### 3.2 上下文、预算与压缩（Context, Budget & Compaction）

| 对比维度 | DeepSeekHarness | Binder |
|---|---|---|
| **Prompt 组织与 KV-Cache** | **KV-Cache 一等公民**：固定 `SECTION_ORDERS` 静态 System Prompt；易变状态（cwd/sandbox/时间）写入独立 `runtime-context` 用户消息仅在变化时更新；Plan Mode 不隐藏工具定义防击穿缓存 | **信任分层封装（`PromptPackageV2`）**：用 `PromptDataEnvelopeV1` 标注 `trust_level` 与 `content_hash`，严格区分指令与数据；工具表随 `EditGranularityV1`（如 `MicroEdit`）动态收窄，未做显式 KV-Cache 前缀追踪 |
| **Token 计量** | 独立 `TokenMeter` 单例（4 个投影：`measurement`/`tokenUsage`/`contextPressure`/`contextBreakdown`），追踪 `cacheReadTokens`/`cacheWriteTokens` 与图像视觉 token | 基于实际序列化 `messages + tools` 按 `ceil(chars / 4)` 估算，每轮调用前硬校验 `PROMPT_TOKEN_BUDGET - output_reserve` |
| **长上下文与压缩** | **三层自动压缩管线**：① `compaction-tool-result-pruner`（无模型确定性头尾裁剪+影子价格）→ ② `compaction-image-offload`（图片超限卸载重试）→ ③ `compaction-basic`（LLM 摘要压缩 + `startsRequestSeries` + `/compact`） | **无 LLM 摘要压缩**：确定性反向滑窗 `select_recent_history`（按 `turn_id` 分组，单轮超限时优先保留用户约束原文）；当前长文档采用 **Outline-First**（≤ 16K 全量，超长注入 ≤ 80 标题大纲并强制先 `read_doc`/`list_blocks`） |
| **证据与记忆** | 无长期向量记忆；提供 SQLite 全文检索历史会话 (`session-query-sqlite`，默认 `openAt: never`) | 内置 **`EvidenceLedgerV1` / `ProjectReportV2`** 验证只读工具证据；`AST` 仅支持用户手工勾选作为 data-only `MemorySelectionRef` 注入；`KB` 未接线 |

### 3.3 工具调度与输出治理（Tool Pipeline）

| 对比维度 | DeepSeekHarness | Binder |
|---|---|---|
| **执行器架构** | **双执行器可插拔**：`tool-executor-native`（标准 JSON Schema）+ **`tool-executor-ptc`**（将全部工具生成 TS SDK，模型调 `run_code` 在沙箱 Node VM 中编程批量编排工具，嵌套调用走同一管线） | 单协议业务工具执行器（支持 `native-business-tool-v1` 与 `binder-tool-batch-v1` + `<binder-turn-control>` 结构化控制信封） |
| **并行与屏障** | **Fail-Closed 并行池**（默认 `maxParallelToolCalls = 10`）：仅显式标记 `isConcurrencySafe(args) === true` 的工具并行，其余形成独占屏障；`prepare`/`complete` 按模型顺序提交 | 顺序校验与执行（逐项消耗单次 `CapabilityGrantV2`），读/写工具均无并发执行池 |
| **输出溢出治理** | `spill-policy` + `spill-local`：超 12,500 tokens 自动落盘溢出存储，仅保留首尾摘要与恢复指针 | 硬截断保护：`TOOL_RESULT_MAX_SERIALIZED_CHARS = 12,000` 字符 + 工具自身强制游标分页 |

### 3.4 授权与安全协议（Authorization & Policy）

| 对比维度 | DeepSeekHarness | Binder |
|---|---|---|
| **策略模型** | `SandboxMode` (`read-only`/`workspace-write`/`danger-full-access`) × `ApprovalPolicy` (`ask`/`never`) 双正交旋钮 + Permission Presets + 实验态 LLM `auto-review` 三级风险审阅 + 外部 Command Hooks | **三层强门禁**：`IntentResultV2`（严禁授权）+ `ExplicitEditTargetSet`（单调白名单，搜索/阅读结果绝不入集）+ **`CapabilityGrantV2`**（区分 `prompt_manifest` / 单次即焚 `tool_call` / 绑定确认裁决的 `runtime_effect`） |
| **人工介入点** | 危险操作触发 `user-approval`（Fail-Closed）与 `ask_user_question` | 内容修改走 `DE` 后置审阅（`DiffCard`）；目录/文件资源操作走 `DecisionRequest` 前置裁决（`permission`/`plan_choice`/`scope`/`manual_confirm`） |

### 3.5 任务规划与多代理编排（Planning & Orchestration）

| 对比维度 | DeepSeekHarness | Binder |
|---|---|---|
| **规划与长程任务** | `plan-mode`（持久状态 + `exit_plan_mode` 审批）、`todo_write`、`goal` + `goal-round-driver`（跨轮目标驱动）、`schedule`（定时续跑）、实验态 `timeline` 任务树 | `TaskRun` (`SM-AG-04`) 与只读事件投影 `TaskPlan`（严禁静态计划反向调度模型）；通过 `task_preview_checkpoints`（`ag_ack_preview`）支持分段编辑续跑 |
| **多 Agent / 工作流** | **完整多形态体系**：同进程 `spawn` / `fork`（复用父 KV-Cache）+ 跨进程/外部代理（`dsh-sdk`/`acp`/`claude-code`/`codex`/`oar`）+ `agent-team`（CAS 共享任务板）+ `workflow-ptc`（`agent`/`parallel`/`pipeline`）+ 实验态 Git `worktree` | **无多 Agent / 无 Subagent**：`CBT`（多文件构建）仅完成库级 `SM-CBT-01` 状态机、提案序列与交接协议单测，零 IPC 接线，前端锁死 `EditMode`；`TPL` 工作流未接线 |

### 3.6 模型抽象、持久化与回放（Model, Session & Replay）

| 对比维度 | DeepSeekHarness | Binder |
|---|---|---|
| **模型与网关** | 插件化 `LlmAdapter`：原生 `llm-deepseek`（Files API、账号/API Key 双认证）+ `llm-pi-ai`（多厂商 + 自定义路由）；一等公民支持 `reasoningEffort` 与 `replayState` | **云薄端强制网关**：客户端零 Provider SDK、零密钥留存；每次调用实时 `POST /gate/check`（`SubscriptionGate`）；`cloud/dev-gateway` 适配 `openai`/`deepseek`/`anthropic` 并经 `kms.mjs` 代持 BYOK；向用户隐藏内部推理 |
| **会话持久化** | Zstd 压缩 JSONL（可选 SQLite），完整 `v0→v4` 不可变代际迁移链、写租约、写前 `session-checkpoint-policy` 刷盘、`buildForkSeed` 无损分叉 | SQLite `workspace.db`（`agent_sessions`/`agent_turns`/`agent_turn_events`/`agent_turn_payloads`/`task_runs`/`decision_requests`/`pending_diffs`/`workspace_operation_*`），启动自动执行崩溃恢复扫描 |
| **可观测与回放** | OTel (`FEEDBACK_ONLY` 默认隐私模式) + **`llm-replay` 无密钥录制会话回放**（内嵌定时流支持父子会话回放与 `chunks`/`throw`/`hang` 故障注入）+ 100% 单测覆盖门禁 | Debug 双轨 JSONL（`trace.jsonl` + 显式开关 `model-io.jsonl`）+ 网关脱敏日志 + `AgentFailureDiagnostic` 归因分类；强状态机单测（`ag` Rust 测试 27K 行 > 生产 21K 行），尚缺全链路录制回放 |

---

## 4. 层 C（宿主适配层）对比：解耦方式与领域护城河

层 C 不比较“谁的工具数量多”，而比较**领域深度**与**架构解耦度**：

1. **Binder 的领域护城河（DSH 不具备）**：
   - **三态文档协同**：已打开文档穿透至编辑器内存 `LogicalState`，未打开文档才读 `DiskState`；修改通过 `DE` 生成 `PendingDiff` / `DiffCard` 就地预览，保存有效 pending 预览即等同接受。
   - **BDocx 外科手术级编辑**：基于 `BDocxCapabilityManifest` 的 `block_ops`/`style_ops`/`table_ops`/`image_ops`，保护原生 DOCX 不被直接写坏。
   - **轻量写作辅助（`AG-ASSIST`）**：独立于主对话的 `Autocomplete`（⌘J 严格 3 候选 50–100 字）与 `InlineAssist`（⌘K 选区/光标两态 + 弹窗多轮），失败静默降级不打断写作。
   - **工作区资源前置裁决**：`plan_workspace_operation` 冻结 `WorkspaceOperationPlan` / `CreateDocumentBundle`，确认后二次核验落盘并支持反向补偿与 `WorkspaceTimeline`。
2. **DSH 的解耦与扩展优势（Binder 当前弱项）**：
   - DSH 通过 Cordis **Capability Seam**（Service Definition / Provider / Consumer）将 `fs`/`shell`/`lsp`/`web`/`mcp`/`skill`/`sandbox` 完全插件化，内核零硬编码具体宿主工具。
   - Binder 的 13 个工具目前静态编译注册在 `src-tauri/src/ag/tool_registry.rs` 与 `tool_exec.rs` 中，**层 B 内核与层 C 写作适配耦合较紧**。

---

## 5. 面向后续工作的行动指引

### 5.1 优先从 DSH 借鉴的能力（全部落在层 B：纯 Agent 内核）

1. **两级/三层上下文压缩 + 工具输出溢出（Spill）**：在 Binder 现有反向滑窗与 12K 截断基础上，引入“确定性旧工具结果裁剪 → 按需 LLM 摘要压缩”，解决长文档多轮作业撞上 `AG_PROMPT_BUDGET_EXCEEDED` 的瓶颈。
2. **KV-Cache 稳定前缀设计**：分离静态 System Prompt 与易变 `AgentContextFacts`，审慎评估工具表动态增删对缓存命中的影响，直接降低 `AiGateway` 成本与首字延迟。
3. **只读工具 Fail-Closed 并行调度**：为 `read_doc` / `list_blocks` / `list_docs` / `search_text` / `workspace_glob` 引入受控并发池，保持 `propose_edit` / `plan_workspace_operation` / `propose_decision` 为独占屏障，加速项目分析。
4. **无密钥录制会话回放测试**：借鉴 `llm-replay`，将真实模型流内嵌于测试夹具，实现多轮编辑、协议纠偏与取消场景的确定性 CI 回归。
5. **未来 `BuildMode`（`CBT`）的多代理/工作流 Seam**：重启多文件构建时，参考 DSH `SubagentRuntime`（尤其是 `fork` 复用父前缀）与 `TeamTaskBoard`，避免在单 `AgentTurn` 内硬塞复杂长程编排。

### 5.2 Binder 必须坚守的护城河与自身演进方向（层 C）

- **坚守安全与产品边界**：绝不引入通用 Shell 或无审阅直写盘；坚持 `LogicalState` 优先、`ExplicitEditTargetSet`、`CapabilityGrantV2` 单次消耗、`DE` 后置审阅、`WS` 前置裁决以及云薄端 `SubscriptionGate` / 服务端代持 BYOK。
- **内部边界清晰化**：后续演进 `src-tauri/src/ag/` 时，可按本报告的 **层 B（通用运行时）vs. 层 C（写作领域工具适配）** 边界逐步解耦，使内核更易复用（例如服务未来的 `BuildMode`）。
